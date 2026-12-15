const express = require("express");
const elementsRepo = require("../../repositories/elements");
const playersRepo = require("../../repositories/players");
const statsRepo = require("../../repositories/stats");
const insightsRepo = require("../../repositories/insights");
const { progression } = require("../../services/progression");
const daily = require("../../services/daily");
const reports = require("../../services/reports");
const { expireOverdueGames } = require("../../services/games");
const { allModeRules, updateModeRules } = require("../../services/mode-rules");
const { MODE_IDS } = require("../../services/modes");
const staff = require("../../services/staff");
const connections = require("../../services/connections");
const players = require("../../services/players");
const mail = require("../../services/mail");
const sprites = require("../../services/sprites");
const { requireStaff, requireOwner, limitedAction } = require("../../middleware/admin-auth");
const { requirePlayer } = require("../../middleware/player");
const { rateLimit } = require("../../middleware/rate-limit");
const { HttpError } = require("../../utils/http-error");
const { todayParis, addDays } = require("../../utils/dates");
const db = require("../../db");

const router = express.Router();

const claimLimit = rateLimit({ name: "admin-claim", windowMs: 15 * 60 * 1000, max: 10 });

// Rôle du profil connecté et quota de modifications du jour
router.get("/admin/me", requirePlayer, (req, res) => {
  const isStaff = staff.isStaff(req.player);
  res.json({
    player: req.player,
    role: req.player.role,
    quota: isStaff ? staff.quota(req.player) : null,
    ownerClaimable: !staff.ownerExists()
  });
});

// Premier propriétaire : un profil connecté qui donne le mot de passe admin
router.post("/admin/claim-owner", requirePlayer, claimLimit, async (req, res) => {
  const player = await staff.claimOwnership(req.player, req.body?.password);
  res.json({ player, role: player.role });
});

router.use("/admin", requireStaff);

// Les chiffres de l'admin comptent comme perdues les parties Hard expirées
router.use("/admin", (req, res, next) => {
  expireOverdueGames();
  next();
});

function secretSummary(mode) {
  const secret = daily.getTodaySecret(mode);
  return {
    nom: secret.element.nom,
    sprite: secret.element.sprite,
    source: secret.source,
    version: secret.version
  };
}

// Aujourd'hui : mot et chiffres de chaque mode
router.get("/admin/overview", (req, res) => {
  const date = todayParis();
  const byMode = Object.fromEntries(statsRepo.dayOverview(date).map((row) => [row.mode, row]));
  res.json({
    date,
    totalPlayers: playersRepo.count(),
    repeatDelayDays: daily.getRepeatDelay(),
    modes: Object.fromEntries(
      MODE_IDS.map((mode) => [
        mode,
        {
          secret: secretSummary(mode),
          stats: byMode[mode] ?? { players: 0, wins: 0, forfeits: 0, losses: 0, playing: 0 }
        }
      ])
    ),
    connections: connections.todayOverview()
  });
});

router.get("/admin/history", (req, res) => {
  res.json(statsRepo.history());
});

// Ce que jouent les gens : openers, mots les plus essayés, essais, indices,
// heures, activité par jour. days : 7, 30 ou tout (absent)
router.get("/admin/insights", (req, res) => {
  const days = Number(req.query.days);
  const since = Number.isInteger(days) && days > 0 ? addDays(todayParis(), -(days - 1)) : "0000-01-01";
  res.json(insightsRepo.insights(since));
});

// Progression : chapitres, fraises, tampons. days : joueurs actifs sur
// les 7 ou 30 derniers jours, ou tous (absent)
router.get("/admin/progression", (req, res) => {
  const days = Number(req.query.days);
  const since = Number.isInteger(days) && days > 0 ? addDays(todayParis(), -(days - 1)) : "0000-01-01";
  res.json(progression(since));
});

// Fiche d'un élément (éditeur et onglet Insights) ; days : 7, 30 ou tout (absent)
router.get("/admin/elements/:id/insights", (req, res) => {
  const element = elementsRepo.findById(Number(req.params.id));
  if (!element) throw new HttpError(404, "Element not found");
  const days = Number(req.query.days);
  const since = Number.isInteger(days) && days > 0 ? addDays(todayParis(), -(days - 1)) : "0000-01-01";
  res.json(insightsRepo.elementInsights(element.id, todayParis(), since));
});

router.get("/admin/words", (req, res) => {
  res.json(statsRepo.wordStats());
});

// Tirer un autre mot ou imposer un élément, pour un mode
router.post("/admin/secret", limitedAction("set_secret", (req) => `${req.body?.mode ?? "normal"}:${req.body?.action}`), (req, res) => {
  const { mode = "normal", action, elementName } = req.body || {};
  if (action === "random") {
    daily.drawRandomSecret(mode);
  } else if (action === "set") {
    const element = elementsRepo.findByName(elementName);
    if (!element || !element.isActive) throw new HttpError(404, "Unknown element.");
    daily.setSecret(mode, element);
  } else {
    throw new HttpError(400, 'action must be "random" or "set"');
  }
  res.json(secretSummary(mode));
});

// Éditeur d'éléments
router.get("/admin/elements", (req, res) => {
  res.json({ elements: elementsRepo.listAll(), vocabulary: elementsRepo.vocabulary() });
});

function validateElementInput(input, { partial }) {
  const vocab = elementsRepo.vocabulary();
  const out = {};

  if (input.name !== undefined || !partial) {
    const name = String(input.name ?? "").trim();
    if (name.length < 1 || name.length > 60) throw new HttpError(400, "Name must be 1 to 60 characters.");
    out.name = name;
  }
  const single = (field, list) => {
    if (input[field] === undefined && partial) return;
    if (!list.includes(input[field])) throw new HttpError(400, `Unknown ${field} "${input[field]}".`);
    out[field] = input[field];
  };
  const multiple = (field, list) => {
    if (input[field] === undefined && partial) return;
    const values = Array.isArray(input[field]) ? input[field] : [];
    if (values.length === 0) throw new HttpError(400, `${field} needs at least one value.`);
    const unknown = values.find((v) => !list.includes(v));
    if (unknown) throw new HttpError(400, `Unknown ${field} "${unknown}".`);
    out[field] = values;
  };
  single("type", vocab.types);
  single("shape", vocab.shapes);
  multiple("lieu", vocab.locations);
  multiple("couleur", vocab.colors);

  if (input.sprite !== undefined) {
    const sprite = input.sprite ? String(input.sprite).trim() : null;
    if (sprite && !/^assets\/[\w./-]+$/.test(sprite) && !/^uploads\/[\w.-]+$/.test(sprite)) {
      throw new HttpError(400, 'Sprite must be a path like "assets/entities/name.png", or an uploaded image.');
    }
    out.sprite = sprite;
  }
  if (input.isActive !== undefined) out.isActive = Boolean(input.isActive);
  return out;
}

function saveElement(fn) {
  try {
    return fn();
  } catch (err) {
    if (err.code === "SQLITE_CONSTRAINT_UNIQUE") {
      throw new HttpError(409, "An element with this name already exists.");
    }
    throw err;
  }
}

router.post("/admin/elements", limitedAction("create_element", (req) => req.body?.name), (req, res) => {
  const input = validateElementInput(req.body || {}, { partial: false });
  res.status(201).json(saveElement(() => elementsRepo.create(input)));
});

router.patch("/admin/elements/:id", limitedAction("edit_element", (req) => req.params.id), (req, res) => {
  const input = validateElementInput(req.body || {}, { partial: true });
  const before = elementsRepo.findById(Number(req.params.id));
  const element = saveElement(() => elementsRepo.update(Number(req.params.id), input));
  if (!element) throw new HttpError(404, "Unknown element.");
  // Image envoyée remplacée par un autre chemin : le fichier ne sert plus
  if (before.sprite !== element.sprite) sprites.removeUpload(before.sprite);
  res.json(element);
});

// Image envoyée depuis l'admin : corps brut (image/png…), 1 Mo au plus
router.post(
  "/admin/elements/:id/sprite",
  limitedAction("upload_sprite", (req) => req.params.id),
  express.raw({ type: () => true, limit: sprites.MAX_BYTES }),
  (req, res) => {
    const element = elementsRepo.findById(Number(req.params.id));
    if (!element) throw new HttpError(404, "Unknown element.");
    const sprite = sprites.saveUpload(element, req.body);
    const updated = elementsRepo.update(element.id, { sprite });
    sprites.removeUpload(element.sprite);
    res.json(updated);
  }
);

// Base actuelle au format db.json, à recopier dans le dépôt
router.get("/admin/export/db.json", (req, res) => {
  res.set("Content-Disposition", 'attachment; filename="db.json"');
  res.json(elementsRepo.exportAsDbJson());
});

// Avec les lettres déjà envoyées à son auteur (réponses, lettre « fixed »)
router.get("/admin/reports", (req, res) => {
  const replies = mail.repliesTo("report");
  res.json({ statuses: reports.STATUSES, reports: reports.listForAdmin().map((r) => ({ ...r, replies: replies[r.id] ?? [] })) });
});

// Lettre personnelle à l'auteur du report, dans sa boîte aux lettres.
// isPublic : le texte devient aussi la réponse publique du report.
router.post("/admin/reports/:id/reply", limitedAction("reply_report", (req) => req.params.id), (req, res) => {
  const { isPublic, ...letter } = req.body || {};
  if (isPublic && String(letter.body ?? "").trim().length > reports.MAX_ANSWER) {
    throw new HttpError(400, `A public answer must be at most ${reports.MAX_ANSWER} characters.`);
  }
  const sent = mail.replyToReport(req.player, req.params.id, letter);
  const report = isPublic ? reports.setAnswer(req.params.id, letter.body) : undefined;
  res.status(201).json({ ...sent, report });
});

// Réponse publique (vue par tous les joueurs) ; vide : retirée
router.put("/admin/reports/:id/answer", limitedAction("answer_report", (req) => req.params.id), (req, res) => {
  res.json(reports.setAnswer(req.params.id, req.body?.answer));
});

router.patch("/admin/reports/:id", limitedAction("report_status", (req) => req.params.id), (req, res) => {
  res.json(reports.setStatus(req.params.id, req.body?.status));
});

router.delete("/admin/reports/:id", limitedAction("delete_report", (req) => req.params.id), (req, res) => {
  reports.remove(req.params.id);
  res.status(204).end();
});

// Supprime tous les reports clos (corrigés, non reproductibles, erronés)
router.post("/admin/reports/purge-closed", limitedAction("purge_reports"), (req, res) => {
  res.json({ deleted: reports.removeClosed() });
});

function currentSettings() {
  return {
    repeatDelayDays: daily.getRepeatDelay(),
    modes: allModeRules(),
    adminDailyLimit: staff.dailyLimit()
  };
}

router.get("/admin/settings", (req, res) => {
  res.json(currentSettings());
});

// { repeatDelayDays?, modes?: { hard: { maxTries: 10, ... } }, adminDailyLimit? }
// Tout ou rien : une valeur refusée annule aussi celles qui la précèdent
// (sinon la requête, en échec, ne compterait pas dans le quota du jour)
const saveSettings = db.transaction((player, { repeatDelayDays, modes = {}, adminDailyLimit } = {}) => {
  if (adminDailyLimit !== undefined) {
    if (player.role !== "owner") throw new HttpError(403, "Only the owner can change the admin limit.");
    staff.setDailyLimit(Number(adminDailyLimit));
  }
  if (repeatDelayDays !== undefined) {
    const days = Number(repeatDelayDays);
    if (!Number.isInteger(days) || days < 0 || days > 60) {
      throw new HttpError(400, "repeatDelayDays must be an integer between 0 and 60.");
    }
    daily.setRepeatDelay(days);
  }
  for (const [modeId, changes] of Object.entries(modes || {})) {
    updateModeRules(modeId, changes || {});
  }
});

router.put("/admin/settings", limitedAction("settings"), (req, res) => {
  saveSettings(req.player, req.body || {});
  res.json(currentSettings());
});

// Équipe : réservé au propriétaire
router.get("/admin/team", requireOwner, (req, res) => {
  res.json({ team: staff.team(), dailyLimit: staff.dailyLimit() });
});

router.post("/admin/team", requireOwner, (req, res) => {
  res.status(201).json(staff.grantAdministrator(req.player, req.body?.playerId));
});

router.delete("/admin/team/:playerId", requireOwner, (req, res) => {
  res.json(staff.revokeAdministrator(req.player, req.params.playerId));
});

// Profils : total, enregistrés, actifs (vus sur le site ces 30 derniers jours)
router.get("/admin/players/counts", (req, res) => {
  res.json({
    ...playersRepo.breakdown(new Date(Date.now() - 30 * 86400000).toISOString()),
    activeDays: 30,
    // Profils anonymes supprimés après STALE_ANONYMOUS_DAYS jours sans visite
    purged: players.purgedCount(),
    purgeDays: players.STALE_ANONYMOUS_DAYS
  });
});

// Joueurs : recherche par identifiant, pseudo ou tag Discord (tout le monde) ;
// sans recherche, les profils enregistrés, et les anonymes avec all=1
router.get("/admin/players", (req, res) => {
  res.json(players.search(req.query.q, { all: req.query.all === "1" }));
});

// Donne ou retire l'accès aux modes en test
router.put(
  "/admin/players/:id/playtester",
  limitedAction("playtester", (req) => `${req.params.id} ${req.body?.enabled === true ? "ajouté" : "retiré"}`),
  (req, res) => {
    res.json(staff.setPlaytester(req.params.id, req.body?.enabled === true));
  }
);

router.delete("/admin/players/:id", requireOwner, (req, res) => {
  const removed = players.deletePlayer(req.params.id);
  staff.recordAction(req.player, "delete_player", `${removed.name} (${removed.id})`);
  res.status(204).end();
});

router.get("/admin/audit", requireOwner, (req, res) => {
  res.json(staff.recentActions(200));
});

module.exports = router;
