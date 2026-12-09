const crypto = require("crypto");
const playersRepo = require("../repositories/players");
const settingsRepo = require("../repositories/settings");
const statsRepo = require("../repositories/stats");
const { HttpError } = require("../utils/http-error");
const { todayParis, addDays } = require("../utils/dates");
const { getMode } = require("./modes");
const { unlockedRewards } = require("./chapters");

// Avatars ouverts à tous ; ceux des chapitres sont dans services/avatars.js
const { AVATARS } = require("./avatars");

const COLORS = ["#f472b6", "#a855f7", "#6366f1", "#38bdf8", "#10b981", "#facc15", "#f97316", "#ef4444"];

const NAME_PATTERN = /^[\p{L}\p{N} _-]{3,20}$/u;

// Nom d'utilisateur Discord actuel (2 à 32 caractères : a-z, 0-9, _ et .)
// ou ancien format « Nom#1234 »
const DISCORD_PATTERN = /^(?:[a-z0-9_.]{2,32}|[^#@:]{2,32}#\d{4})$/;

// "" ou null efface le tag ; un @ au début est ignoré
function normalizeDiscordTag(value) {
  const tag = String(value ?? "").trim().replace(/^@/, "");
  if (!tag) return null;
  const normalized = tag.includes("#") ? tag : tag.toLowerCase();
  if (!DISCORD_PATTERN.test(normalized)) {
    throw new HttpError(400, "Discord username must be 2 to 32 letters, digits, _ or . (or the old name#1234 format).");
  }
  return normalized;
}

function hashToken(token) {
  return crypto.createHash("sha256").update(token).digest("hex");
}

function randomItem(list) {
  return list[crypto.randomInt(list.length)];
}

function newToken() {
  return crypto.randomBytes(24).toString("base64url");
}

// Le jeton n'est renvoyé qu'ici : il sert aussi de code de récupération
function createPlayer() {
  const token = newToken();
  const player = playersRepo.create({
    id: crypto.randomBytes(8).toString("base64url"),
    tokenHash: hashToken(token),
    name: `Climber ${crypto.randomInt(1000, 10000)}`,
    avatar: randomItem(AVATARS),
    color: randomItem(COLORS)
  });
  return { player, token };
}

// Nouveau code de récupération : l'ancien cesse de fonctionner partout
function resetToken(playerId) {
  const token = newToken();
  playersRepo.setTokenHash(playerId, hashToken(token));
  return token;
}

// Profils dont le tag Discord correspond à un utilisateur Discord. Les
// anciens tags « Nom#1234 » ne correspondent qu'avec le discriminant.
// id : identifiant fixe du compte Discord. Un profil déjà lié à un autre
// compte est écarté (pseudo libéré puis repris par quelqu'un d'autre). link :
// un profil pas encore lié l'est à ce compte (seulement /passcode, qui donne
// le code du profil à ce compte : le tag seul ne prouve rien).
function findByDiscordUser({ id, username, discriminator }, { link = false } = {}) {
  const tags = [username.toLowerCase()];
  if (discriminator && discriminator !== "0") tags.push(`${username}#${discriminator}`);
  const seen = new Map();
  for (const tag of tags) {
    for (const player of playersRepo.findByDiscordTag(tag)) seen.set(player.id, player);
  }
  const mine = [...seen.values()].filter((player) => !player.discordId || player.discordId === id);
  if (link && id) for (const player of mine) if (!player.discordId) playersRepo.setDiscordId(player.id, id);
  // verifiedDiscordId : compte Discord lié par /passcode (lui seul reçoit le
  // code du profil), à ne pas confondre avec le tag que le joueur a écrit
  return mine.map(({ discordId, ...player }) => ({ ...player, verifiedDiscordId: discordId ?? (link && id ? id : null) }));
}

// Profils anonymes (jamais enregistrés) sans visite depuis 6 mois : supprimés
// avec leurs parties. Le total supprimé est gardé pour l'admin.
const STALE_ANONYMOUS_DAYS = 183;
const PURGED_KEY = "purged_anonymous_profiles";
function purgeStaleAnonymous(now = Date.now()) {
  const before = new Date(now - STALE_ANONYMOUS_DAYS * 86400000).toISOString();
  const ids = playersRepo.staleAnonymousIds(before);
  for (const id of ids) playersRepo.remove(id);
  if (ids.length) settingsRepo.set(PURGED_KEY, purgedCount() + ids.length);
  return ids.length;
}

function purgedCount() {
  return settingsRepo.getNumber(PURGED_KEY, 0);
}

// Le propriétaire ne peut pas être supprimé (il resterait un site sans propriétaire)
function deletePlayer(playerId) {
  const player = playersRepo.findById(playerId);
  if (!player) throw new HttpError(404, "No profile with this player ID.");
  if (player.role === "owner") throw new HttpError(409, "The owner's profile can't be deleted.");
  playersRepo.remove(player.id);
  return player;
}

function findByToken(token) {
  if (typeof token !== "string" || token.length < 16 || token.length > 128) return null;
  return playersRepo.findByTokenHash(hashToken(token));
}

// chapter : chapitre atteint (services/achievements.js#playerClimb), qui
// débloque des portraits et des couleurs en plus. On garde toujours ceux
// qu'on porte déjà.
function updateProfile(player, input, chapter = 0) {
  const unlocked = unlockedRewards(chapter);
  const name = input.name === undefined ? player.name : String(input.name).trim();
  if (!NAME_PATTERN.test(name)) {
    throw new HttpError(400, "Name must be 3 to 20 letters, digits, spaces, _ or -.");
  }
  const avatar = input.avatar ?? player.avatar;
  if (avatar !== player.avatar && !AVATARS.includes(avatar)) {
    if (!unlocked.avatars.includes(avatar)) throw new HttpError(400, "This avatar is still locked.");
  }
  const color = input.color ?? player.color;
  if (color !== player.color && !COLORS.includes(color)) {
    if (!unlocked.colors.includes(color)) throw new HttpError(400, "This colour is still locked.");
  }
  const isHidden = input.isHidden === undefined ? player.isHidden : Boolean(input.isHidden);
  const discordTag =
    input.discordTag === undefined ? player.discordTag : normalizeDiscordTag(input.discordTag);

  return playersRepo.update(player.id, { name, avatar, color, isHidden, discordTag });
}

// Séries de jours consécutifs gagnés. La série en cours compte encore si le
// dernier jour gagné est aujourd'hui ou hier.
function streaks(winDates) {
  let best = 0;
  let run = 0;
  let previous = null;
  for (const date of winDates) {
    run = previous && addDays(previous, 1) === date ? run + 1 : 1;
    best = Math.max(best, run);
    previous = date;
  }
  const today = todayParis();
  const current = previous === today || previous === addDays(today, -1) ? run : 0;
  return { current, best };
}

function playerStats(player, modeId) {
  const mode = getMode(modeId);
  return { mode: mode.id, ...summarizeGames(statsRepo.playerGames(player.id, mode.id)) };
}

// Bilan d'une liste de parties terminées ({ date, status, tries, seconds }),
// commun aux trois jeux (pour Connections, « tries » = erreurs)
function summarizeGames(games) {
  const wins = games.filter((g) => g.status === "won");

  const distribution = Array.from({ length: 10 }, (_, i) => ({
    label: i === 9 ? "10+" : String(i + 1),
    count: 0
  }));
  for (const win of wins) distribution[Math.max(1, Math.min(win.tries, 10)) - 1].count++;

  const average = (values) =>
    values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;

  return {
    played: games.length,
    wins: wins.length,
    forfeits: games.filter((g) => g.status === "forfeit").length,
    losses: games.filter((g) => g.status === "lost").length,
    winRate: games.length ? Math.round((wins.length / games.length) * 100) : 0,
    avgTries: average(wins.map((w) => w.tries)),
    avgSeconds: average(wins.map((w) => w.seconds)),
    bestSeconds: wins.length ? Math.min(...wins.map((w) => w.seconds)) : null,
    streak: streaks(wins.map((w) => w.date)),
    distribution
  };
}

module.exports = {
  AVATARS,
  COLORS,
  createPlayer,
  resetToken,
  findByDiscordUser,
  purgeStaleAnonymous,
  purgedCount,
  STALE_ANONYMOUS_DAYS,
  deletePlayer,
  search: (query, options) => playersRepo.search(query, options),
  findByToken,
  updateProfile,
  playerStats,
  summarizeGames,
  streaks
};
