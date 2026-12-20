// Page d'accueil façon menus de Celeste : titre → fichier (profil) → modes → jeu.
// Ce fichier AFFICHE et ne réinvente rien : les appels au serveur passent par
// api.js, le profil par player.js, les préférences par storage.js.

import { api, setUnavailableHandler } from "./api.js";
import { player } from "./player.js";
import { avatarFit, avatarUrl } from "./profile.js";
import { storage, KEYS } from "./storage.js";
import { byId, el, clear } from "./dom.js";
import { formatDuration } from "./format.js";
import { rulesSentence } from "./rules-text.js";
import { CELESTEDLE } from "./catalogs.js";
import { showToast } from "./toast.js";
import { keySound, playSound } from "./sound.js";
import { createDuel, duelUrl, openRooms } from "./duel.js";
import { CHAPTERS, aimAtMoon, chapterProgress, previewChapter, trailSvg } from "./chapters.js";
import { initNextWordTimer } from "./timer.js";
import { openPanel, panelOpen } from "./menu-panels.js";
import { openContact } from "./contact.js";
import { createJournal } from "./journal.js";
import { SKY_CHOICES, applySky, skySetting, startSky } from "./sky.js";
import { STAMPS, TICKET_SLOTS, earnedStamps, stampSvg, setAchievements } from "./stamps.js";
import { freshNews, loadMailbox, mailboxKey, mailboxOpen, openMailbox } from "./mailbox.js";

const LAST_GAME_KEY = "celestedle_menu_game";

// ===== Écrans =====
// L'écran affiché est donné par body[data-screen] ; le CSS fait le reste,
// y compris les mouvements de la montagne et de la lune.
let screen = "title";
let optionsReturn = "modes";

function go(next) {
  if (next !== screen) watchTransition();
  if (next !== "modes") stopRooms();
  screen = next;
  document.body.dataset.screen = next;
  render();
  updateTitle();
  announceChapter();
}

// Titre de l'onglet : dit où on est dans le menu
function updateTitle() {
  const where = { title: null, files: "Files", modes: current().title, options: "Options" }[screen];
  const name = journalOpen() ? "Journal" : where;
  document.title = name && name !== "Celestedle" ? `${name} · Celestedle` : "Celestedle";
}

function render() {
  if (screen === "files") renderFiles();
  if (screen === "modes") renderModes();
  if (screen === "options") renderOptions();
  renderHints();
}

// ===== Fichier (profil) =====
// Comme l'écran de fichiers du jeu : on parcourt les tickets (↑↓), Entrée
// ouvre le ticket choisi, qui monte seul à l'écran avec ses actions dessous.
// Avec un profil : [profil, restaurer]. Sans : [nouveau, restaurer].
// On ne propose pas « New file » à côté d'un profil : le nouveau jeton
// remplacerait l'ancien dans ce navigateur.
let slotIndex = 0;
let actionIndex = 0;
// Ticket ouvert (ses actions sont affichées)
let fileOpen = false;
// Saisie en cours dans un ticket : "rename", "code" ou "restore"
let editing = null;
let profileStats = null;
// Partie du jour pour chaque jeu, affichée en bas du ticket comme les
// chapitres terminés du jeu : { celestedle: "won" | "lost" | null, … }
let todayMarks = {};

function slotList() {
  return player.profile ? ["profile", "restore"] : ["new", "restore"];
}

function slotActions() {
  // Suppression : on confirme, comme dans le jeu (« Keep » choisi d'office)
  if (editing === "delete") {
    return [
      { label: "Keep my file", run: () => startEditing(null) },
      { label: "Delete forever", danger: true, run: deleteFile }
    ];
  }
  return [
    { label: "Begin", run: () => go("modes") },
    { label: "Rename", run: () => startEditing("rename") },
    // Avatar, couleur, Discord, visibilité : la fenêtre de profil complète
    { label: "Edit profile", run: () => openPanel("profile").catch((err) => showToast(err.message)) },
    { label: editing === "code" ? "Hide recovery code" : "Recovery code", run: () => startEditing(editing === "code" ? null : "code") },
    ...(isStaff() ? [{ label: "Admin", run: () => (location.href = "admin.html") }] : []),
    {
      label: "Delete",
      run: () => {
        actionIndex = 0;
        startEditing("delete");
      }
    }
  ];
}

async function deleteFile() {
  try {
    await player.remove();
    fileOpen = false;
    editing = null;
    slotIndex = 0;
    actionIndex = 0;
    showToast("Your file has been deleted.");
    renderFiles();
  } catch (err) {
    showToast(err.message);
  }
}

function openSlot() {
  const kind = slotList()[slotIndex];
  if (kind === "new") return createFile();
  fileOpen = true;
  actionIndex = 0;
  if (kind === "restore") return startEditing("restore");
  renderFiles();
}

function closeSlot() {
  fileOpen = false;
  editing = null;
  renderFiles();
}

function startEditing(mode) {
  editing = mode;
  renderFiles();
  // Champ de saisie : focus direct pour taper tout de suite
  const input = byId("slot-input");
  input?.focus();
  input?.select();
}

async function createFile() {
  try {
    await player.ensure();
    slotIndex = 0;
    showToast("New file created.");
    go("modes");
  } catch (err) {
    showToast(err.message);
  }
}

// Achievements : posent les tampons sur le ticket ; un tampon gagné depuis
// la dernière visite est annoncé (liste vue gardée dans ce navigateur)
// Tampons gagnés depuis la dernière visite : animés une fois sur le ticket
const freshStamps = new Set();
// Progression en chapitres (serveur) : ses fraises et ses morts sont celles
// du ticket, sur tous les jeux
let climbState = null;

async function loadAchievements() {
  if (!player.profile) {
    setAchievements([]);
    climbState = null;
    showClimb(null);
    return;
  }
  try {
    const { achievements, climb } = await api.myAchievements();
    setAchievements(achievements);
    climbState = climb;
    noteChapter(climb);
    showClimb(climb, pendingChapter?.from);
    const key = `${KEYS.seenStamps}_${player.profile.id}`;
    const seen = storage.getJson(key, null);
    const now = achievements.filter((a) => a.earned).map((a) => a.id);
    // Première fois sur ce navigateur : on ne fête pas les anciens tampons
    if (seen) {
      const fresh = achievements.filter((a) => a.earned && !seen.includes(a.id));
      // Ils seront posés d'un coup de tampon à la prochaine vue du ticket
      for (const a of fresh) freshStamps.add(a.id);
      if (fresh.length) showToast(`New stamp${fresh.length > 1 ? "s" : ""}: ${fresh.map((a) => a.name).join(", ")}!`, 4000);
    }
    storage.setJson(key, now);
  } catch {
    // Pas de tampons : le ticket reste vierge
  }
  if (screen === "files") renderFiles();
}

async function loadProfileStats() {
  loadAchievements();
  if (!player.profile) {
    profileStats = null;
    return;
  }
  try {
    const [normal, hard] = await Promise.all([api.myStats("normal"), api.myStats("hard")]);
    const times = [normal.bestSeconds, hard.bestSeconds].filter((t) => t !== null && t !== undefined);
    profileStats = {
      bestTime: times.length ? Math.min(...times) : null,
      streak: Math.max(normal.streak.current, hard.streak.current)
    };
  } catch {
    profileStats = null;
  }
  if (screen === "files") renderFiles();
}

// Partie du jour de chaque jeu et de chaque côté : { celestedle: { a, b }, connections: { a, b, c } }
async function loadTodayMarks() {
  if (!player.profile) {
    todayMarks = {};
    return;
  }
  const entries = await Promise.all(
    games.map(async (game) => {
      const sides = sidesOf(game);
      const states = await Promise.all(sides.map((k) => (game.modes[k] ? game.state(game.modes[k]).catch(() => null) : null)));
      return [game.id, Object.fromEntries(sides.map((k, i) => [k, states[i]?.status ?? null]))];
    })
  );
  todayMarks = Object.fromEntries(entries);
  if (screen === "files") renderFiles();
}

const ICON = "assets/illustration";
const img = (src, className = "") => el("img", { className, attrs: { src, alt: "", draggable: "false" } });
// « × 176 » en chiffres blancs à contour, comme les compteurs du jeu
const deathsOf = (climb) => climb.chapters.reduce((sum, c) => sum + c.deaths, 0);
const counter = (icon, value, title) =>
  el("span", { className: "counter", attrs: { title } }, [img(icon), el("span", { className: "times", text: "×" }), String(value)]);

// Talon qui sort de derrière le ticket : un cœur par partie gagnée
// aujourd'hui (bleu = A-Side, rouge = B-Side, or = C-Side), un point sinon.
// Une colonne par jeu, une ligne par côté (sidesOf).
function profileStub() {
  if (editing === "delete") {
    return [
      el("div", { className: "stub-note warn" }, [
        el("strong", { text: "Delete this file?" }),
        el("br"),
        "Your games, stats, rankings and recovery code will be erased for good."
      ])
    ];
  }
  if (editing === "code") {
    return [
      el("div", { className: "stub-note", text: "Recovery code: keep it private, it opens your file on another device." }),
      el("span", { className: "code", text: player.token })
    ];
  }
  const s = profileStats;
  const c = climbState;
  const rows = Math.max(2, ...games.map((g) => sidesOf(g).length));
  const gems = el(
    "div",
    { className: `gems rows-${rows}` },
    games.flatMap((g) =>
      sidesOf(g).map((k, row) => {
        const won = todayMarks[g.id]?.[k] === "won";
        const side = g.id === "challenge" ? "today" : `${k.toUpperCase()}-Side`;
        return el("span", {
          className: "gem",
          attrs: { title: `${g.title} ${side}: ${won ? "won today" : "not won today"}`, style: `grid-row: ${row + 1}` }
        }, [el("span", { className: won ? `heart ${k}` : "dot" })]);
      })
    )
  );
  return [
    gems,
    el("div", { className: "streak", attrs: { title: "Current streak" } }, [img("assets/illustration/goldflag.png"), s ? String(s.streak) : "…"]),
    el("div", { className: "stub-bottom" }, [
      counter(`${ICON}/skull.png`, c ? deathsOf(c) : "…", "Deaths: lost or abandoned games, on every game"),
      el("span", { className: "best", attrs: { title: "Best time" }, text: s && s.bestTime !== null ? formatDuration(s.bestTime) : "--:--" })
    ])
  ];
}

function profileSlot() {
  const profile = player.profile;
  const lastGame = GAMES.find((g) => g.id === storage.get(LAST_GAME_KEY)) ?? GAMES[0];
  const body = [el("div", { className: "name", text: profile.name })];
  if (editing === "rename") {
    body.push(el("input", { attrs: { id: "slot-input", value: profile.name, maxlength: "24", "aria-label": "New name" } }));
  } else {
    body.push(el("div", { className: "sub", text: lastGame.title }), counter(`${ICON}/strawberry.png`, climbState ? climbState.berries : "…", "Strawberries: one per win, on every game"));
  }
  return {
    color: profile.color,
    portrait: avatarUrl(profile.avatar),
    portraitStyle: avatarFit(profile.avatar),
    // Les plus rares d'abord, autant que d'emplacements sur le ticket
    stamps: earnedStamps().slice(0, TICKET_SLOTS.length),
    body,
    stub: profileStub()
  };
}

function emptySlot(kind) {
  if (kind === "new") {
    return {
      portrait: "assets/illustration/start.png",
      body: [el("div", { className: "name", text: "New file" }), el("div", { className: "sub small", text: "Your profile is created on this device." })]
    };
  }
  const body = [el("div", { className: "name", text: "Restore" })];
  if (editing === "restore") {
    body.push(el("input", { attrs: { id: "slot-input", placeholder: "Paste your recovery code", "aria-label": "Recovery code", autocomplete: "off" } }));
  } else {
    body.push(el("div", { className: "sub small", text: "Climbing on another device? Use your recovery code." }));
  }
  return { portrait: "assets/illustration/backpack.png", body };
}

function stampElement(stamp, i) {
  const slot = TICKET_SLOTS[i];
  const style = `left: ${slot.x}%; top: ${slot.y}%; width: ${slot.size}%; rotate: ${slot.rotate}deg`;
  // Version compacte sur le ticket ; la complète (avec le nom) au survol
  const fresh = this?.fresh?.has(stamp.id);
  const order = fresh ? [...this.fresh].indexOf(stamp.id) : 0;
  const node = el("span", { className: `stamp${fresh ? " fresh" : ""}`, attrs: { style: `${style}${fresh ? `; --stamp-delay: ${0.25 + order * 0.35}s` : ""}`, title: stamp.label } });
  node.innerHTML = `<span class="stamp-small">${stampSvg(stamp, { full: false })}</span><span class="stamp-full">${stampSvg(stamp)}</span>`;
  return node;
}

// Un ticket, à partir de sa description : { portrait, color, stamps, body, stub }
function slotElement(kind, selected) {
  const t = kind === "profile" ? profileSlot() : emptySlot(kind);
  const golden = kind === "profile" && earnedStamps().length === STAMPS.length;
  return ticketElement(t, { selected, empty: kind !== "profile", golden, fresh: kind === "profile" ? freshStamps : null });
}

function ticketElement(t, { selected = false, empty = false, golden = false, fresh = null } = {}) {
  const card = el("div", { className: "card" }, [
    el("div", { className: "shape" }),
    el("div", { className: "stamps" }, (t.stamps ?? []).map(stampElement, { fresh })),
    el("div", { className: "portrait", attrs: { style: `--player-color: ${t.color ?? "#cfd8ef"}` } }, [el("img", { attrs: { src: t.portrait, alt: "", style: t.portraitStyle ?? "" } })]),
    el("span", { className: "tape tl" }),
    el("span", { className: "tape br" }),
    el("div", { className: "body" }, t.body)
  ]);
  const children = t.stub ? [el("div", { className: "stub" }, [el("div", { className: "shape" }), ...t.stub]), card] : [card];
  // Tous les tampons : le ticket devient doré, comme une sauvegarde à 100 % dans le jeu
  return el("div", { className: `slot${selected ? " selected" : ""}${t.stub ? " has-stub" : ""}${empty ? " empty" : ""}${golden ? " golden" : ""}` }, children);
}

// Chapitre atteint, sous le nom ; au sommet, le drapeau du sommet ; sur la
// Lune (Farewell), une baie lunaire
function chapterLine(chapter) {
  const name = chapter ? CHAPTERS[chapter - 1].name : "Prologue";
  const moon = chapter === CHAPTERS.length;
  const summit = chapter >= CHAPTERS.length - 1;
  return el("div", { className: `sub chapter-line${summit ? " summit" : ""}`, attrs: { title: chapter ? `Chapter ${chapter} · ${name}` : name } }, [
    moon ? img("assets/entities/moon-berry.png", "moon-mark") : summit ? el("span", { className: "summit-flag", attrs: { "aria-hidden": "true" } }) : null,
    chapter ? `Ch. ${chapter} · ${name}` : name
  ]);
}

// ===== Fiche d'un autre joueur (clic dans un classement du journal) =====
// Son ticket, comme le nôtre : fraises, tampons, série, chutes, meilleur temps.
let playerCard = null;
const playerCardOpen = () => Boolean(playerCard && !playerCard.hidden);

function closePlayerCard() {
  if (playerCard) playerCard.hidden = true;
}

async function openPlayerCard(id) {
  let card;
  try {
    card = await api.playerCard(id);
  } catch {
    showToast("This climber's file is private.");
    return;
  }
  if (!playerCard) {
    playerCard = el("div", { attrs: { id: "player-card", role: "dialog", "aria-modal": "true", "aria-label": "Climber's file" } });
    playerCard.addEventListener("click", closePlayerCard);
    document.body.append(playerCard);
  }
  const stamps = STAMPS.filter((s) => card.stamps.includes(s.id));
  const ticket = ticketElement(
    {
      color: card.player.color,
      portrait: avatarUrl(card.player.avatar),
      portraitStyle: avatarFit(card.player.avatar),
      stamps: stamps.slice(0, TICKET_SLOTS.length),
      body: [
        el("div", { className: "name", text: card.player.name }),
        chapterLine(card.chapter),
        counter(`${ICON}/strawberry.png`, card.wins, "Strawberries: one per win, on every game")
      ],
      stub: [
        el("div", { className: "stub-stamps" }, [
          `${stamps.length} / ${STAMPS.length} stamps`,
          // Trophées : semaines et jours finis premier
          card.trophies?.champion ? el("span", { className: "trophy", attrs: { title: card.trophies.isChampion ? "Reigning champion" : "Weeks finished first" } }, [`🏆×${card.trophies.champion}`]) : null,
          card.trophies?.winner
            ? el("span", { className: "trophy", attrs: { title: "Days finished first in a mode" } }, [img("assets/entities/moon-berry.png", "trophy-icon"), `×${card.trophies.winner}`])
            : null
        ]),
        el("div", { className: "streak", attrs: { title: "Current streak" } }, [img("assets/illustration/goldflag.png"), String(card.streak)]),
        el("div", { className: "stub-bottom" }, [
          counter(`${ICON}/skull.png`, card.falls, "Deaths: lost or abandoned games, on every game"),
          el("span", { className: "best", attrs: { title: "Best time" }, text: card.bestTime !== null ? formatDuration(card.bestTime) : "--:--" })
        ])
      ]
    },
    { selected: true, golden: stamps.length === STAMPS.length }
  );
  clear(playerCard);
  playerCard.append(el("div", { className: "slots" }, [ticket]), el("p", { className: "player-card-hint", text: "Click anywhere to close" }));
  playerCard.hidden = false;
}

let freshTimer = null;
function renderFiles() {
  // Tampons neufs : un coup de tampon chacun, puis on n'y revient plus
  if (screen === "files" && freshStamps.size && !freshTimer) {
    [...freshStamps].forEach((_, i) => setTimeout(() => playSound("stamp"), 250 + i * 350 + 180));
    freshTimer = setTimeout(() => {
      freshStamps.clear();
      freshTimer = null;
    }, 600 + freshStamps.size * 350);
  }
  const list = slotList();
  slotIndex = Math.min(slotIndex, list.length - 1);
  byId("files").classList.toggle("open", fileOpen);
  const slots = byId("slots");
  clear(slots);
  list.forEach((kind, i) => {
    // Ticket ouvert : il reste seul à l'écran
    if (fileOpen && i !== slotIndex) return;
    const slot = slotElement(kind, i === slotIndex);
    slot.addEventListener("click", () => {
      if (fileOpen) return;
      if (i === slotIndex) return openSlot();
      slotIndex = i;
      renderFiles();
    });
    slots.append(slot);
  });

  // Actions du ticket ouvert, en texte blanc comme dans le jeu
  const actions = byId("file-actions");
  clear(actions);
  if (fileOpen && list[slotIndex] === "profile" && !isTyping()) {
    slotActions().forEach((action, a) => {
      const li = el("li", { className: `${a === actionIndex ? "selected hl" : ""}${action.danger ? " danger" : ""}`, text: action.label });
      li.addEventListener("click", () => {
        actionIndex = a;
        action.run();
      });
      actions.append(li);
    });
  }
  const input = byId("slot-input");
  input?.addEventListener("keydown", onSlotInputKey);
}

function isTyping() {
  return editing === "rename" || editing === "restore";
}

async function onSlotInputKey(event) {
  event.stopPropagation();
  if (event.key === "Escape") {
    if (editing === "restore") fileOpen = false;
    editing = null;
    renderFiles();
    return;
  }
  if (event.key !== "Enter") return;
  const value = event.target.value.trim();
  if (!value) return;
  try {
    if (editing === "rename") {
      await player.update({ name: value });
      showToast("Name saved.");
    } else {
      await player.restore(value);
      slotIndex = 0;
      actionIndex = 0;
      showToast(`Welcome back, ${player.profile.name}!`);
      loadProfileStats();
    }
    editing = null;
    renderFiles();
  } catch (err) {
    showToast(err.message);
  }
}

// ===== Modes (sélection de chapitre) =====
// Un jeu = une icône et un endroit sur la montagne ; A-Side = Normal, B-Side = Hard.
const GAMES = [
  {
    id: "celestedle",
    title: "Celestedle",
    icon: "assets/entities/winged-strawberry.png",
    page: "celestedle.html",
    modes: { a: "normal", b: "hard" },
    desc: {
      a: "Guess today's Celeste entity. Each guess shows which details match.",
      b: "Same entity hunt, steeper climb: every guess must fit your clues."
    },
    state: (mode) => api.game(mode),
    rules: () => api.modes(),
    hintNames: CELESTEDLE.hintNames,
    stats: (mode) => api.myStats(mode),
    community: (mode) => api.communityStats(mode)
  },
  {
    id: "connections",
    title: "Connections",
    icon: "assets/entities/summit-gems.png",
    page: "connections.html",
    // c : la C-Side, seulement pour qui y a accès (csideAllowed)
    modes: { a: "normal", b: "hard", c: "custom" },
    desc: {
      a: "Sort 16 entities into 4 hidden groups. 4 mistakes allowed, 3 hints.",
      b: "Decoys everywhere and a single hint. 4 mistakes allowed.",
      c: "Only custom categories: no types, colours, shapes or chapters. 2 hints."
    },
    access: () => api.connectionsAccess(),
    state: (mode) => api.connections(mode),
    community: (mode) => api.connectionsStats(mode)
  },
  {
    // Jeu à part, sur la page de Celestedle : un seul côté, dont les règles
    // changent chaque jour (variante du jour : voir challengeToday)
    id: "challenge",
    title: "Daily Challenge",
    icon: "assets/illustration/time.png",
    page: "celestedle.html?challenge",
    modes: { a: "challenge" },
    desc: { a: "New rules every day: Marathon, Speedrun, Streak or Reverse. Short runs, same elements for everyone, no hints." },
    sideLabel: () => (challengeToday ? challengeToday.name : "Today"),
    access: () => api.challengeAccess(),
    state: () => api.challenge(),
    community: () => api.challengeStats()
  }
];

// Après les jeux, deux icônes qui n'en sont pas : Duel (la chasse à
// l'élément, à deux) et Camp (tout le reste : journal, carte, courrier,
// options…), pour ne pas couvrir l'écran de boutons
const DUEL = {
  id: "duel",
  kind: "duel",
  title: "Duel",
  icon: "assets/entities/badeline.png",
  desc: "Two climbers, one random element, the same rules. Fewest tries wins (a hint counts as a try), then the fastest. Duels don't count for strawberries or rankings."
};
const CAMP = {
  id: "camp",
  kind: "camp",
  title: "Camp",
  icon: "assets/illustration/backpack.png",
  desc: "Catch your breath by the fire: your journal, the map, your mail and everything else."
};

// Jeux visibles : Celestedle, plus ceux auxquels le joueur a accès
let games = [GAMES[0]];
// Dernier jeu choisi (la caméra reste sur son drapeau au Duel et au Camp)
let gameIndex = 0;
// Icône choisie dans la rangée : un jeu, Duel ou Camp
let selected = 0;
const entries = () => [...games, DUEL, CAMP];
const current = () => entries()[selected] ?? games[0];
// C-Side choisie la dernière fois (Connections seulement, voir sidesOf)
let side = storage.get(KEYS.cxCside) === "1" ? "c" : storage.get(KEYS.mode) === "hard" ? "b" : "a";
let csideAllowed = false;
// Variante du Daily Challenge aujourd'hui ({ name, summary }), pour son onglet
let challengeToday = null;
const SIDE_LABELS = { a: "A-SIDE", b: "B-SIDE", c: "C-SIDE" };
// Daily Challenge : un seul côté, nommé d'après la variante du jour
const sideLabel = (entry, s) => (entry?.id === "challenge" ? "TODAY'S RULES" : SIDE_LABELS[s]);
// Côtés proposés pour une entrée : le Daily Challenge n'en a qu'un ; la C-Side
// n'existe que pour Connections, et pour qui y a accès
const sidesOf = (entry) => {
  if (entry?.id === "challenge") return ["a"];
  return entry?.modes?.c && csideAllowed ? ["a", "b", "c"] : ["a", "b"];
};
// Côté affiché : la C-Side retombe sur l'A-Side ailleurs
const shownSide = (entry = current()) => (sidesOf(entry).includes(side) ? side : "a");
const rulesCache = new Map();
// Évite qu'une réponse lente écrase l'affichage d'un autre jeu
let bookRequest = 0;

async function loadGames() {
  const checks = await Promise.all(
    GAMES.map(async (game) => {
      if (!game.access) return { game, canPlay: true, access: "public" };
      try {
        const access = await game.access();
        if (game.id === "connections") csideAllowed = Boolean(access.cside?.canPlay);
        return { game, ...access };
      } catch {
        return { game, canPlay: false };
      }
    })
  );
  games = checks.filter((c) => c.canPlay).map((c) => ({ ...c.game, playtest: c.access !== "public" }));
  api
    .challengeOverview()
    .then(({ today }) => {
      challengeToday = today;
      if (screen === "modes") renderModes();
    })
    .catch(() => {});
  // Drapeaux sur la montagne : seulement pour les jeux accessibles
  document.body.dataset.games = games.map((g) => g.id).join(" ");
  const last = games.findIndex((g) => g.id === storage.get(LAST_GAME_KEY));
  gameIndex = last >= 0 ? last : 0;
  selected = gameIndex;
  if (screen === "modes") renderModes();
  loadTodayMarks();
}

function selectGame(index) {
  const list = entries();
  selected = (index + list.length) % list.length;
  const entry = list[selected];
  if (!entry.kind) {
    gameIndex = selected;
    storage.set(LAST_GAME_KEY, entry.id);
  }
  campIndex = 0;
  renderModes();
  renderHints();
  updateTitle();
}

function selectSide(next) {
  side = next;
  renderModes();
}

// ↑ ↓ et Tab : côté précédent ou suivant parmi ceux du jeu
function stepSide(step) {
  const list = sidesOf(current());
  // Un seul côté (Daily Challenge) : rien à changer, ni à retenir
  if (list.length < 2) return;
  const i = list.indexOf(shownSide());
  selectSide(list[(i + step + list.length) % list.length]);
}

// Rangée d'icônes : les jeux, Duel, puis Camp (avec les lettres non lues)
function renderIcons() {
  const icons = byId("icons");
  clear(icons);
  entries().forEach((g, i) => {
    const count = g.kind === "camp" && unreadMail ? el("span", { className: "icon-count", text: String(unreadMail) }) : null;
    icons.append(
      el(
        "button",
        {
          className: `icon${i === selected ? " selected" : ""}${g.kind ? ` icon-${g.kind}` : ""}`,
          attrs: { type: "button", "aria-label": count ? `${g.title}, ${unreadMail} unread letters` : g.title, "aria-pressed": String(i === selected) },
          on: { click: () => selectGame(i) }
        },
        [el("img", { attrs: { src: g.icon, alt: "" } }), g.playtest ? el("span", { className: "badge", text: "🧪" }) : null, count]
      )
    );
  });
}

function renderModes() {
  const entry = current();
  const kind = entry.kind ?? "game";
  // La caméra reste sur le dernier jeu choisi
  document.body.dataset.game = (games[gameIndex] ?? games[0]).id;
  document.body.dataset.page = kind;
  renderIcons();
  placeFlagHits();

  const book = document.querySelector("#modes .book");
  book.dataset.page = kind;
  byId("book-duel").hidden = kind !== "duel";
  byId("book-rooms").hidden = kind !== "duel";
  byId("book-camp").hidden = kind !== "camp";
  if (kind !== "duel") stopRooms();

  byId("mode-label").textContent = entry.playtest ? `${entry.title} · playtest` : entry.title;
  byId("book-title").textContent = entry.title;
  const sides = entry.kind ? ["a", "b"] : sidesOf(entry);
  const shown = sides.includes(side) ? side : "a";
  for (const tab of byId("tabs").children) {
    tab.hidden = !sides.includes(tab.dataset.side);
    tab.classList.toggle("active", tab.dataset.side === shown);
    // Onglet « a » du Daily Challenge : la variante du jour ; sinon le libellé d'origine
    tab.dataset.label ??= tab.textContent;
    tab.textContent = entry.id === "challenge" && tab.dataset.side === "a" ? entry.sideLabel() : tab.dataset.label;
  }
  byId("climb").className = `climb ${shown}`;
  const today = byId("book-today");
  today.textContent = "";
  today.className = "today";
  clear(byId("book-record"));
  bookRequest++;

  if (kind === "duel") {
    byId("book-chapter").textContent = `DUEL · ${SIDE_LABELS[shown]}`;
    byId("book-desc").textContent = entry.desc;
    byId("climb").textContent = "Create a duel";
    renderDuelChoice();
    loadRooms();
    return;
  }
  if (kind === "camp") {
    byId("book-chapter").textContent = "BETWEEN TWO CLIMBS";
    byId("book-desc").textContent = entry.desc;
    renderCamp();
    return;
  }
  byId("book-chapter").textContent = `GAME ${selected + 1} · ${sideLabel(entry, shown)}`;
  byId("book-desc").textContent =
    entry.id === "challenge" && challengeToday ? `Today: ${challengeToday.name}. ${challengeToday.summary}` : entry.desc[shown];
  byId("climb").textContent = "Climb";
  fillBook(entry, entry.modes[shown]);
}

// ===== Camp =====
// Tout ce qui n'est pas un jeu, en gros boutons dans le livre. ↑↓ choisit,
// Entrée ouvre ; les raccourcis (J, M, L, O, B) marchent de partout.
const CAMP_ITEMS = [
  { id: "journal", label: "Journal", icon: "assets/illustration/journal.png", key: "J", run: () => openJournal() },
  { id: "map", label: "Map", icon: "assets/menu/marker.png", key: "M", run: () => openMap() },
  { id: "mail", label: "Mailbox", icon: "assets/illustration/feather.png", key: "L", run: () => openMail(), count: () => unreadMail },
  { id: "options", label: "Options", icon: "assets/illustration/options.png", key: "O", run: () => openOptions() },
  { id: "report", label: "Report a bug", icon: "assets/illustration/wtf.png", key: "B", run: () => openReport() },
  { id: "contact", label: "Contact the team", icon: "assets/illustration/love.png", run: () => openContact() },
  { id: "admin", label: "Admin", icon: "assets/illustration/pico8.png", run: () => (location.href = "admin.html"), visible: () => isStaff() }
];
let campIndex = 0;
const campItems = () => CAMP_ITEMS.filter((item) => !item.visible || item.visible());

function renderCamp() {
  const items = campItems();
  campIndex = Math.min(campIndex, items.length - 1);
  byId("book-camp").replaceChildren(
    ...items.map((item, i) => {
      const count = item.count?.() ?? 0;
      return el(
        "button",
        {
          className: `camp-item${i === campIndex ? " selected" : ""}`,
          attrs: { type: "button", "data-camp": item.id, "aria-label": count ? `${item.label}, ${count} unread` : item.label },
          on: { click: () => { campIndex = i; item.run(); } }
        },
        [
          el("img", { attrs: { src: item.icon, alt: "" } }),
          el("span", { className: "camp-label", text: item.label }),
          count ? el("span", { className: "mail-badge", text: String(count) }) : null,
          item.key ? el("kbd", { text: item.key }) : null
        ]
      );
    })
  );
}

function moveCamp(step) {
  const count = campItems().length;
  campIndex = (campIndex + step + count) % count;
  renderCamp();
}

// Partie du jour, règles et record : chargés à part, l'écran s'affiche avant
async function fillBook(game, mode) {
  const request = ++bookRequest;
  const [state, rules, records] = await Promise.all([
    game.state(mode).catch(() => null),
    loadRules(game, mode),
    loadRecords(game, mode)
  ]);
  if (request !== bookRequest) return;

  if (rules) byId("book-desc").textContent = `${game.desc[shownSide(game)]} ${rulesSentence(rules, game.hintNames)}`;

  const today = byId("book-today");
  const status = state?.status;
  // Partie du jour finie : le bouton mène au résultat
  byId("climb").textContent = ["won", "lost", "forfeit"].includes(status) ? "View result" : state?.startedAt ? "Continue" : "Climb";
  if (status === "won") {
    today.textContent = "✓ Summit reached today";
    today.classList.add("won");
  } else if (status === "lost" || status === "forfeit") {
    today.textContent = "✗ Fell today. Try again tomorrow!";
    today.classList.add("lost");
  } else if (state?.lockedBy) {
    today.textContent = "🔒 Finish your B-Side climb first (or give up)";
    today.classList.add("lost");
  } else if (state?.startedAt) {
    today.textContent = "⛺ Climb in progress";
  } else if (state) {
    today.textContent = "Today's climb is waiting";
  }

  const box = byId("book-record");
  clear(box);
  for (const record of records) box.append(el("div", { className: "record-title", text: record.title }), ...record.tiles);
}

async function loadRules(game, mode) {
  if (!game.rules) return null;
  const key = game.id;
  if (!rulesCache.has(key)) rulesCache.set(key, game.rules().catch(() => null));
  const all = await rulesCache.get(key);
  return all?.[mode] ?? null;
}

const tile = (value, label) => el("div", {}, [el("strong", { text: String(value) }), label]);

// Record perso (si le jeu le fournit) puis les chiffres du jour de tous
async function loadRecords(game, mode) {
  const [mine, community] = await Promise.all([
    game.stats && player.profile ? game.stats(mode).catch(() => null) : null,
    game.community ? game.community(mode).catch(() => null) : null
  ]);
  const records = [];
  if (mine) {
    records.push({ title: "YOUR RECORD", tiles: [tile(mine.wins, "Wins"), tile(mine.streak.current, "Streak"), tile(formatDuration(mine.bestSeconds), "Best time")] });
  }
  // Daily Challenge : le record du jour en éléments trouvés
  if (community && community.bestFound !== undefined) {
    records.push({
      title: "TODAY ON THE MOUNTAIN",
      tiles: [
        tile(community.wins ?? 0, "Climbers"),
        tile(community.winRate === null || community.winRate === undefined ? "–" : `${community.winRate}%`, "Success"),
        tile(community.bestFound ?? "–", "Best")
      ]
    });
  } else if (community) {
    records.push({
      title: "TODAY ON THE MOUNTAIN",
      tiles: [
        tile(community.wins ?? 0, "Climbers"),
        tile(community.winRate === null || community.winRate === undefined ? "–" : `${community.winRate}%`, "Success"),
        tile(community.wins ? formatDuration(community.avgSeconds) : "–", "Avg. time")
      ]
    });
  }
  return records;
}

function climb() {
  const entry = current();
  if (entry.kind === "duel") {
    createDuel({ mode: shownSide() === "b" ? "hard" : "normal", isPublic: duelChoice.isPublic }).catch((err) => showToast(err.message));
    return;
  }
  if (entry.kind === "camp") {
    campItems()[campIndex]?.run();
    return;
  }
  // Les trois pages de jeu lisent le même réglage KEYS.mode ("normal" ou
  // "hard") au chargement : il suffit de l'écrire avant d'y aller.
  // La C-Side (Connections) a son propre réglage : le mode commun aux jeux
  // reste normal ou hard
  // Le Daily Challenge n'a qu'un côté : son adresse suffit
  if (entry.id === "challenge") {
    location.href = entry.page;
    return;
  }
  const chosen = shownSide(entry);
  if (chosen === "c") storage.set(KEYS.cxCside, "1");
  else {
    storage.set(KEYS.mode, chosen === "a" ? "normal" : "hard");
    storage.remove(KEYS.cxCside);
  }
  location.href = entry.page;
}

// Au survol (ou au focus) de Climb, le navigateur va déjà chercher la page
// du jeu : le passage est plus rapide.
const prefetched = new Set();
function prefetchGame() {
  const page = current().page;
  if (!page || prefetched.has(page)) return;
  prefetched.add(page);
  document.head.append(el("link", { attrs: { rel: "prefetch", href: page } }));
}

// ===== Boîte aux lettres (js/mailbox.js) =====
// En quittant l'écran titre, une annonce récente pas encore lue s'ouvre seule,
// comme les cartes postales qui ouvrent les chapitres du jeu ; on arrive
// ensuite sur les fichiers.
function leaveTitle() {
  const news = freshNews();
  if (!news) return go("files");
  playSound("confirm");
  openMailbox(news, { closed: () => go("files") });
}

function openMail() {
  playSound("confirm");
  openMailbox();
}

// Nombre de lettres non lues : sur l'icône du Camp et sur son bouton Mailbox
let unreadMail = 0;
function showUnread(count) {
  unreadMail = count;
  if (screen !== "modes") return;
  renderIcons();
  if (current().kind === "camp") renderCamp();
}

// API injoignable : même carte postale, avec un bouton pour réessayer
setUnavailableHandler(() => {
  byId("api-down").hidden = false;
  byId("api-down-retry").focus();
});

// ===== Signalement de bug (fenêtre de la page de jeu, ouverte ici) =====
function openReport() {
  openPanel("reports").catch((err) => showToast(err.message));
}

// ===== Journal (js/journal.js) =====
// Le journal ne connaît que l'A-Side et la B-Side (la C-Side est hors classements)
const journal = createJournal({ getContext: () => ({ games, gameIndex, side: side === "c" ? "a" : side }), onPlayer: openPlayerCard });
const journalOpen = () => journal.isOpen();
function openJournal() {
  journal.open();
  updateTitle();
}
function closeJournal() {
  journal.close();
  updateTitle();
  // Le focus revient au bouton du Camp qui a ouvert le carnet
  document.querySelector("[data-camp='journal']")?.focus({ preventScroll: true });
}

// ===== Options =====
// Chaque préférence : un libellé et une valeur qu'on fait défiler avec ◂ ▸.
// Mêmes clés que options.js : le choix fait ici vaut aussi dans les jeux.
const OPTION_ROWS = [
  { label: "Modern game pages", key: KEYS.modernUi, fallback: true },
  { label: "Celeste theme", key: KEYS.celesteTheme, fallback: true },
  { label: "Show timer", key: KEYS.showTimer, fallback: true },
  { label: "Bird cursor", key: KEYS.customCursor, fallback: true, apply: applyCursor },
  { label: "Colorblind mode", key: KEYS.colorblind, fallback: false },
  // Coupe les animations de décor et raccourcit les mouvements (celeste-ui.css)
  // Ciel : suit l'heure (Auto) ou reste fixe
  { label: "Sky", key: KEYS.timeSky, choices: SKY_CHOICES, current: skySetting, apply: applySky },
  { label: "Keyboard hints", key: KEYS.keyHints, fallback: true, apply: renderHints },
  // Petits sons de menu (js/sound.js), coupés par défaut
  { label: "Sounds", key: KEYS.sounds, fallback: false, apply: (on) => on && playSound("confirm") },
  { label: "Performance mode", key: KEYS.performance, fallback: false, apply: applyPerformance },
  { sep: true },
  { label: "Report a bug", run: () => openReport() },
  { label: "Discord", link: "https://discord.gg/3yqgMbuMbX", external: true },
  { label: "GitHub", link: "https://github.com/Ildyia/celestedle", external: true },
  { label: "Support on Ko-fi", link: "https://ko-fi.com/ildyia", external: true },
  { sep: true },
  // Accès à l'administration : visible de l'équipe seulement
  { label: "Admin", link: "admin.html", visible: () => ["owner", "administrator"].includes(player.profile?.role) },
  { label: "Credits", link: "credits.html" },
  { label: "Legal notice", link: "legal-notice.html" },
  { label: "Privacy", link: "privacy.html" },
  { label: "Back", back: true }
];
let optionIndex = 0;
// Lignes affichées (certaines dépendent du profil) ; optionIndex s'y réfère
const optionRows = () => OPTION_ROWS.filter((row) => !row.visible || row.visible());

function renderOptions() {
  const menu = byId("menu");
  clear(menu);
  optionRows().forEach((row, i) => {
    if (row.sep) {
      menu.append(el("li", { className: "sep" }));
      return;
    }
    const children = [el("span", { text: row.label })];
    if (row.choices) children.push(el("span", { className: "value", text: row.choices.find(([id]) => id === row.current())[1] }));
    else if (row.key) children.push(el("span", { className: "value", text: storage.getBool(row.key, row.fallback) ? "On" : "Off" }));
    const li = el("li", { className: i === optionIndex ? "selected hl" : "" }, children);
    li.addEventListener("click", () => {
      optionIndex = i;
      activateOption();
    });
    menu.append(li);
  });
  // Petit écran : la ligne choisie reste visible quand la liste défile
  menu.querySelector(".selected")?.scrollIntoView({ block: "nearest" });
}

function moveOption(step) {
  do {
    optionIndex = (optionIndex + step + optionRows().length) % optionRows().length;
  } while (optionRows()[optionIndex].sep);
  renderOptions();
}

function activateOption(step = 1) {
  const row = optionRows()[optionIndex];
  if (row.back) return go(optionsReturn);
  if (row.run) return row.run();
  if (row.external) {
    window.open(row.link, "_blank", "noopener");
    return;
  }
  if (row.link) {
    location.href = row.link;
    return;
  }
  if (row.choices) {
    // Liste de valeurs : on passe à la suivante (ou la précédente avec ←)
    const at = row.choices.findIndex(([id]) => id === row.current());
    storage.set(row.key, row.choices[(at + step + row.choices.length) % row.choices.length][0]);
    row.apply?.();
  } else {
    const on = !storage.getBool(row.key, row.fallback);
    storage.set(row.key, String(on));
    row.apply?.(on);
  }
  renderOptions();
}

function openOptions() {
  optionsReturn = screen;
  optionIndex = 0;
  go("options");
}

// ===== Aide clavier en bas à droite =====
const HINTS = {
  // Écran titre : le rond « C » remplace la touche, et clignote
  title: [[null, "Start"]],
  files: [["↑↓", "Move"], ["Enter", "Confirm"], ["Esc", "Back"]],
  // Entrée et ↑↓ changent de sens au Duel et au Camp (modesHints)
  modes: [["←→", "Game"], ["↑↓", "Side"], ["Enter", "Climb"], ["J", "Journal"], ["M", "Map"], ["D", "Duel"], ["L", "Mail"], ["O", "Options"], ["B", "Bug"], ["Esc", "Back"]],
  options: [["↑↓", "Move"], ["Enter", "Change"], ["Esc", "Back"]]
};

function modesHints() {
  const kind = current().kind;
  const rename = { "↑↓": kind === "camp" ? "Move" : "Side", Enter: kind === "camp" ? "Open" : kind === "duel" ? "Create" : "Climb" };
  return HINTS.modes.map(([key, label]) => [key, rename[key] ?? label]);
}

function renderHints() {
  const box = byId("hints");
  clear(box);
  // Option « Keyboard hints » : l'écran titre garde son « Start », seule
  // invitation à entrer dans le menu
  if (screen !== "title" && !storage.getBool(KEYS.keyHints, true)) return;
  for (const [key, label] of screen === "modes" ? modesHints() : HINTS[screen]) {
    box.append(key ? el("span", {}, [el("b", { text: key }), label]) : el("span", { className: "blink" }, [el("span", { className: "press-disc" }), label]));
  }
}

// ===== Clavier =====
const KEY_HANDLERS = {
  title: { Enter: leaveTitle, " ": leaveTitle },
  files: {
    ArrowUp: () => (fileOpen ? moveAction(-1) : moveSlot(-1)),
    ArrowDown: () => (fileOpen ? moveAction(1) : moveSlot(1)),
    Enter: () => (fileOpen ? slotActions()[actionIndex]?.run() : openSlot()),
    Escape: () => {
      if (editing) return startEditing(null);
      if (fileOpen) return closeSlot();
      go("title");
    }
  },
  modes: {
    ArrowLeft: () => selectGame(selected - 1),
    ArrowRight: () => selectGame(selected + 1),
    ArrowUp: () => (current().kind === "camp" ? moveCamp(-1) : stepSide(-1)),
    ArrowDown: () => (current().kind === "camp" ? moveCamp(1) : stepSide(1)),
    Tab: () => current().kind !== "camp" && stepSide(1),
    Enter: climb,
    j: openJournal,
    m: openMap,
    d: () => selectGame(entries().indexOf(DUEL)),
    o: openOptions,
    b: openReport,
    l: openMail,
    Escape: () => go("files")
  },
  options: {
    ArrowUp: () => moveOption(-1),
    ArrowDown: () => moveOption(1),
    ArrowLeft: () => optionRows()[optionIndex].key && activateOption(-1),
    ArrowRight: () => optionRows()[optionIndex].key && activateOption(),
    Enter: () => activateOption(),
    Escape: () => go(optionsReturn)
  }
};

function moveSlot(step) {
  const count = slotList().length;
  slotIndex = (slotIndex + step + count) % count;
  renderFiles();
}

function moveAction(step) {
  const count = slotActions().length;
  actionIndex = (actionIndex + step + count) % count;
  renderFiles();
}

document.addEventListener("keydown", (event) => {
  if (event.target.matches("input, textarea, select")) return;
  // Fenêtre ouverte (profil, classements, bug) : elle gère son clavier
  if (panelOpen()) return;
  if (!byId("api-down").hidden) return;
  if (mailboxOpen()) {
    if (["Escape", "ArrowUp", "ArrowDown", "l", "L"].includes(event.key)) {
      event.preventDefault();
      keySound(event.key);
      mailboxKey(event.key);
    }
    return;
  }
  if (mapOpen()) {
    keySound(event.key);
    if (event.key === "Escape" || event.key === "m" || event.key === "M") closeMap();
    if (event.key === "ArrowLeft") moveMap(-1);
    if (event.key === "ArrowRight") moveMap(1);
    event.preventDefault();
    return;
  }
  if (chapterCardOpen()) {
    if (["Enter", " ", "Escape"].includes(event.key)) {
      event.preventDefault();
      playSound("confirm");
      closeChapterCard();
    }
    return;
  }
  if (playerCardOpen()) {
    if (event.key === "Escape" || event.key === "Enter") {
      event.preventDefault();
      playSound("back");
      closePlayerCard();
    }
    return;
  }
  if (journalOpen()) {
    keySound(event.key);
    if (event.key === "Escape" || event.key === "j") closeJournal();
    if (event.key === "ArrowLeft") journal.flip(-1);
    if (event.key === "ArrowRight") journal.flip(1);
    return;
  }
  const handler = KEY_HANDLERS[screen][event.key.length === 1 ? event.key.toLowerCase() : event.key];
  if (!handler) return;
  // Laisse Enter activer normalement un bouton qui a le focus (souris, Tab)
  if (event.key === "Enter" && event.target.matches("button:focus-visible")) return;
  event.preventDefault();
  keySound(event.key);
  handler();
});

// ===== Souris et toucher =====
byId("title").addEventListener("click", leaveTitle);
byId("api-down-retry").addEventListener("click", () => location.reload());
byId("climb").addEventListener("click", climb);
for (const type of ["pointerenter", "focus", "touchstart"]) byId("climb").addEventListener(type, prefetchGame, { passive: true });

// Glisser du doigt : ← → change de jeu, ou tourne les pages du carnet
function onSwipe(node, handler) {
  let from = null;
  node.addEventListener("touchstart", (e) => (from = e.touches.length === 1 ? e.touches[0] : null), { passive: true });
  node.addEventListener("touchend", (e) => {
    if (!from) return;
    const dx = e.changedTouches[0].clientX - from.clientX;
    const dy = e.changedTouches[0].clientY - from.clientY;
    from = null;
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) handler(dx < 0 ? 1 : -1);
  });
}
onSwipe(byId("modes"), (step) => selectGame(selected + step));
onSwipe(byId("journal"), (step) => journal.flip(step));
// Retour aux fichiers, comme Échap
byId("to-files").addEventListener("click", () => {
  playSound("back");
  go("files");
});
byId("journal-close").addEventListener("click", closeJournal);
byId("journal-prev").addEventListener("click", () => journal.flip(-1));
byId("journal-next").addEventListener("click", () => journal.flip(1));
byId("journal").addEventListener("click", (e) => {
  if (e.target === e.currentTarget) closeJournal();
});
for (const tab of byId("tabs").children) tab.addEventListener("click", () => selectSide(tab.dataset.side));

// ===== Décor : neige =====
function letItSnow(count = 40) {
  const scene = byId("scene");
  for (let i = 0; i < count; i++) {
    const flake = el("div", { className: "snow" });
    const size = 2 + Math.random() * 3;
    Object.assign(flake.style, {
      left: `${Math.random() * 110}%`,
      width: `${size}px`,
      height: `${size}px`,
      opacity: String(0.4 + Math.random() * 0.5),
      animationDuration: `${8 + Math.random() * 10}s`,
      animationDelay: `${-Math.random() * 18}s`
    });
    scene.append(flake);
  }
}

// Curseur repère (style.css) : coupé si l'option est désactivée
function applyCursor(on) {
  document.body.classList.toggle("no-custom-cursor", !on);
}

// ===== Mode performance =====
function applyPerformance(on) {
  document.body.classList.toggle("perf", on);
}

// Tant que le joueur n'a pas choisi lui-même dans les options, on mesure la
// fluidité des premiers changements d'écran (le zoom de la montagne). Si le
// navigateur tombe sous ~30 images/s (souvent : accélération graphique
// coupée), on passe en mode performance et on s'en souvient.
const SLOW_FPS = 30;
let transitionChecks = 0;

function watchTransition() {
  if (storage.get(KEYS.performance) !== null || transitionChecks >= 3 || document.hidden) return;
  transitionChecks++;
  const startedAt = performance.now();
  let frames = 0;
  const tick = (now) => {
    frames++;
    if (now - startedAt < 1000) return requestAnimationFrame(tick);
    const fps = (frames * 1000) / (now - startedAt);
    if (fps >= SLOW_FPS || document.hidden || storage.get(KEYS.performance) !== null) return;
    storage.set(KEYS.performance, "true");
    applyPerformance(true);
    if (screen === "options") renderOptions();
    showToast("Slow animations detected: performance mode is on (see Options).");
  };
  requestAnimationFrame(tick);
}

// ===== Chapitres (js/chapters.js) =====
// Sentier sur la montagne et avancée dans le livre, d'après la progression
// envoyée par le serveur avec les achievements.
// from : chapitre d'où l'on vient, tant que le nouveau n'est pas annoncé
// (le sentier s'arrête là) ; animate : on trace le bout de from au chapitre.
function showClimb(climb, from = null, { animate = false } = {}) {
  // L'aperçu par l'adresse passe devant la vraie progression
  const shown = previewChapter() ?? climb;
  document.querySelector(".mountain-art .trail")?.remove();
  byId("book-climb").hidden = !shown;
  if (!shown) return;
  const drawn = from !== null && !animate ? from : shown.chapter;
  document.querySelector(".mountain-art").insertAdjacentHTML("beforeend", trailSvg(drawn, { from: animate ? from : null }));
  showMoonCamp(drawn, animate && from < drawn);
  followMoon();
  const progress = chapterProgress(from !== null && !animate ? { ...shown, chapter: from } : shown);
  byId("book-climb-title").textContent = progress.title;
  byId("book-climb-text").textContent = progress.text;
  byId("book-climb-bar").style.width = `${progress.ratio * 100}%`;
}

// Dernier chapitre, Farewell, sur la Lune : son repère est posé sur la lune
// (elle bouge à part de la montagne), avec le repère une fois atteint
function showMoonCamp(chapter, arriving = false) {
  const moon = byId("moon");
  let camp = moon.querySelector(".moon-camp");
  if (!camp) {
    camp = el("span", { className: "moon-camp", attrs: { "aria-hidden": "true" } }, [
      el("span", { className: "marker-sprite" }),
      el("i", { text: String(CHAPTERS.length) })
    ]);
    moon.append(camp);
  }
  const reached = chapter >= CHAPTERS.length;
  camp.className = `moon-camp ${reached ? "here" : chapter === CHAPTERS.length - 1 ? "next" : "ahead"}${reached && arriving ? " arriving" : ""}`;
}

// ===== Équipe admin =====
// Accès à l'administration dès que le profil chargé est de l'équipe : bouton
// de l'écran des jeux, action du ticket, et, pour rire, un drapeau planté sur
// la lune de l'écran titre. Rien de tout ça pour les autres joueurs.
const isStaff = () => ["owner", "administrator"].includes(player.profile?.role);

function showStaffLinks() {
  if (screen === "modes" && current().kind === "camp") renderCamp();
  byId("moon-flag").hidden = !isStaff();
  placeMoonFlag();
}

// Le pied du mât sur le bord éclairé du croissant, en haut à gauche ; même
// opacité que la lune (elle s'efface sur certains écrans)
function placeMoonFlag() {
  const flag = byId("moon-flag");
  if (flag.hidden) return;
  const moon = byId("moon");
  const box = moon.getBoundingClientRect();
  flag.style.setProperty("--x", `${box.left + box.width * 0.2}px`);
  flag.style.setProperty("--y", `${box.top + box.height * 0.2}px`);
  flag.style.setProperty("--h", `${box.height * 0.34}px`);
  const opacity = Number(getComputedStyle(moon).opacity);
  flag.style.opacity = String(opacity);
  flag.style.pointerEvents = opacity < 0.2 ? "none" : "";
}

// Drapeaux de la montagne : un clic mène droit au jeu (au côté retenu pour
// Celestedle). Ils sont derrière l'écran des jeux : une zone de clic, un peu
// plus grande que le drapeau, est recalée dessus quand la caméra bouge.
function placeFlagHits() {
  const box = byId("flag-hits");
  for (const flag of document.querySelectorAll(".mountain-art [data-game]")) {
    const game = games.find((g) => g.id === flag.dataset.game);
    let hit = box.querySelector(`[data-game="${flag.dataset.game}"]`);
    if (!hit) {
      hit = el("button", { className: "flag-hit", attrs: { type: "button", "data-game": flag.dataset.game }, on: { click: () => climbFlag(flag.dataset.game) } });
      box.append(hit);
    }
    const r = flag.getBoundingClientRect();
    hit.hidden = !game || !r.width;
    if (hit.hidden) continue;
    hit.title = hit.ariaLabel = `Play ${game.title}`;
    const w = Math.max(r.width, 36), h = Math.max(r.height, 44);
    hit.style.setProperty("--x", `${r.left + r.width / 2 - w / 2}px`);
    hit.style.setProperty("--y", `${r.top + r.height / 2 - h / 2}px`);
    hit.style.setProperty("--w", `${w}px`);
    hit.style.setProperty("--h", `${h}px`);
  }
}

function climbFlag(id) {
  const index = entries().findIndex((e) => !e.kind && e.id === id);
  if (index < 0) return;
  selectGame(index);
  climb();
}

// Le sentier du ciel suit la lune : elle et la montagne bougent chacune de
// leur côté (écrans, caméra, taille de la fenêtre). On revise pendant leurs
// transitions, image par image, puis on s'arrête.
let followUntil = 0;
function aimMoonNow() {
  placeMoonFlag();
  placeFlagHits();
  // Le sentier finit sur le numéro du repère, sous la pointe de l'épingle
  const label = document.querySelector("#moon .moon-camp i");
  const svg = document.querySelector(".mountain-art .trail");
  if (!label || !svg) return;
  const box = label.getBoundingClientRect();
  aimAtMoon(svg, { x: box.left + box.width / 2, y: box.top });
}
function followMoon(ms = 1700) {
  const running = performance.now() < followUntil;
  followUntil = Math.max(followUntil, performance.now() + ms);
  if (running) return;
  const tick = () => {
    aimMoonNow();
    if (performance.now() < followUntil) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}
window.addEventListener("resize", () => followMoon(300));
for (const id of ["mountain", "moon"]) byId(id).addEventListener("transitionrun", () => followMoon());

// ===== Duels (js/duel.js) =====
// Icône Duel de la rangée des jeux : le côté (onglets A/B du livre), salon
// public ou privé, « Create a duel », puis les salons publics ouverts, relus
// toutes les 5 s tant que le Duel est choisi.
const duelChoice = { isPublic: true };
let duelTimer = null;
const duelShown = () => screen === "modes" && current().kind === "duel";

function renderDuelChoice() {
  document.querySelectorAll("[data-duel-public]").forEach((b) => b.setAttribute("aria-pressed", String((b.dataset.duelPublic === "true") === duelChoice.isPublic)));
}

function stopRooms() {
  clearTimeout(duelTimer);
  duelTimer = null;
}

const ago = (iso) => {
  const minutes = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));
  return minutes < 1 ? "just now" : `${minutes} min ago`;
};

async function loadRooms() {
  stopRooms();
  const list = byId("duel-rooms");
  let rooms;
  try {
    rooms = await openRooms();
  } catch (err) {
    clear(list);
    list.append(el("li", { className: "duel-empty", text: err.message }));
    return;
  }
  if (!duelShown()) return;
  clear(list);
  const mine = player.profile?.id;
  if (!rooms.length) list.append(el("li", { className: "duel-empty", text: "No open duel right now: create one!" }));
  for (const room of rooms) {
    const own = room.host?.id === mine;
    list.append(
      el("li", { className: "duel-room" }, [
        el("span", { className: "avatar", attrs: { style: `--player-color: ${room.host?.color ?? "#ccc"}` } }, [
          el("img", { attrs: { src: avatarUrl(room.host?.avatar ?? "strawberry"), alt: "", style: avatarFit(room.host?.avatar ?? "") } })
        ]),
        el("span", { className: "duel-room-who" }, [el("strong", { text: room.host?.name ?? "?" }), el("small", { text: `${room.mode === "hard" ? "B-Side · Hard" : "A-Side · Normal"} · ${ago(room.createdAt)}` })]),
        el("a", { className: "duel-join", text: own ? "Your duel" : "Join", attrs: { href: duelUrl(room.id, { join: !own }) } })
      ])
    );
  }
  duelTimer = setTimeout(loadRooms, 5000);
}

document.querySelectorAll("[data-duel-public]").forEach((b) =>
  b.addEventListener("click", () => {
    duelChoice.isPublic = b.dataset.duelPublic === "true";
    renderDuelChoice();
  })
);

// ===== Carte =====
// Toute la montagne (la caméra recule comme pour l'annonce d'un chapitre),
// les noms des chapitres, et la fiche du chapitre choisi (←→) : fraises,
// morts, date d'arrivée ou fraises manquantes, ce qu'il débloque.
let mapIndex = null;
let mapRewards = null;
const mapOpen = () => mapIndex !== null;

function camOn(x) {
  document.body.style.setProperty("--cam-x", `${((0.5 - x / 1600) * 171.43).toFixed(2)}vh`);
}

async function openMap() {
  if (mapOpen()) return;
  const shown = previewChapter() ?? climbState;
  mapIndex = shown?.chapter ?? 0;
  document.body.classList.add("chapter-cam", "map-open");
  renderMap();
  playSound("confirm");
  mapRewards ??= (await api.profileOptions().catch(() => null))?.rewards ?? [];
  if (mapOpen()) renderMap();
}

function closeMap() {
  if (!mapOpen()) return;
  mapIndex = null;
  document.body.classList.remove("chapter-cam", "map-open");
  document.querySelectorAll(".trail-mark.focus").forEach((m) => m.classList.remove("focus"));
  byId("map-panel").hidden = true;
}

function moveMap(step) {
  mapIndex = Math.max(0, Math.min(CHAPTERS.length, mapIndex + step));
  renderMap();
}

function renderMap() {
  const shown = previewChapter() ?? climbState;
  const reached = shown?.chapter ?? 0;
  const berries = shown?.berries ?? 0;
  const chapter = mapIndex ? CHAPTERS[mapIndex - 1] : { name: "Prologue", berries: 0, x: 150 };
  const stats = climbState?.chapters?.[mapIndex];
  // Téléphone : la lune reste en haut à droite de l'écran, on cadre à sa gauche
  camOn(chapter.moon ? 1150 : chapter.x);
  document.querySelectorAll(".trail-mark").forEach((m) => m.classList.toggle("focus", Number(m.dataset.chapter) === mapIndex));
  byId("moon").classList.toggle("map-focus", Boolean(chapter.moon));

  const lines = [];
  if (mapIndex <= reached) {
    if (stats) {
      lines.push(
        el("p", { className: "map-stats" }, [
          img(`${ICON}/strawberry.png`, "map-icon"),
          `${stats.strawberries} strawberr${stats.strawberries === 1 ? "y" : "ies"}`,
          img(`${ICON}/skull.png`, "map-icon"),
          `${stats.deaths} death${stats.deaths === 1 ? "" : "s"}`
        ])
      );
      if (stats.reachedOn) lines.push(el("p", { text: `Reached on ${stats.reachedOn}` }));
    }
    if (mapIndex === reached) lines.push(el("p", { className: "map-here", text: "You are here." }));
  } else {
    lines.push(el("p", { text: `${chapter.berries} strawberries needed: ${Math.max(0, chapter.berries - berries)} to go.` }));
  }
  const reward = mapRewards?.find((r) => r.chapter === mapIndex);
  if (reward) {
    lines.push(
      el("p", { className: "map-reward" }, [
        el("span", { className: "unlock-avatar" }, [el("img", { attrs: { src: avatarUrl(reward.avatars[0]), alt: "", style: avatarFit(reward.avatars[0]) } })]),
        el("span", { className: "unlock-swatch", attrs: { style: `--swatch: ${reward.color}` } }),
        `${mapIndex <= reached ? "Unlocked" : "Unlocks"}: ${reward.familyName} (${reward.avatars.length} picture${reward.avatars.length > 1 ? "s" : ""}) and a colour`
      ])
    );
  }
  const panel = byId("map-panel");
  clear(panel);
  panel.append(
    el("button", { className: "map-arrow", attrs: { type: "button", "aria-label": "Previous chapter", disabled: mapIndex === 0 }, on: { click: () => moveMap(-1) } }, ["‹"]),
    el("div", { className: "map-body" }, [
      el("p", { className: "chapter-kicker", text: mapIndex ? `Chapter ${mapIndex}${chapter.moon ? " · on the moon" : ""}` : "Start" }),
      el("h2", { text: chapter.name }),
      ...lines
    ]),
    el("button", { className: "map-arrow", attrs: { type: "button", "aria-label": "Next chapter", disabled: mapIndex === CHAPTERS.length }, on: { click: () => moveMap(1) } }, ["›"]),
    el("button", { className: "map-close", attrs: { type: "button", "aria-label": "Close the map" }, on: { click: closeMap } }, ["×"])
  );
  panel.hidden = false;
}

// ===== Annonce d'un nouveau chapitre =====
// Comme la carte postale qui ouvre chaque chapitre du jeu : on retient le
// dernier chapitre vu dans ce navigateur ; au-delà, carte postale avec le
// portrait et la couleur débloqués, puis la caméra recule et le repère
// monte jusqu'au nouveau repère.
// Pour la voir sans jouer : index.html?chapter=3&from=2
let pendingChapter = null;

function noteChapter(climb) {
  const params = new URLSearchParams(location.search);
  const preview = previewChapter();
  if (preview) {
    if (params.has("from")) pendingChapter = { from: Math.max(0, Math.min(preview.chapter - 1, Number(params.get("from")) || 0)), to: preview.chapter, berries: preview.berries };
    announceChapter();
    return;
  }
  const key = `${KEYS.seenChapter}_${player.profile.id}`;
  const seen = storage.get(key);
  // Première fois sur ce navigateur : rien à fêter
  if (seen === null || climb.chapter < Number(seen)) storage.set(key, String(climb.chapter));
  else if (climb.chapter > Number(seen)) pendingChapter = { from: Number(seen), to: climb.chapter, berries: climb.berries };
  announceChapter();
}

let chapterCard = null;
const chapterCardOpen = () => Boolean(chapterCard && !chapterCard.hidden);

async function announceChapter() {
  if (!pendingChapter || chapterCardOpen() || screen === "title" || mailboxOpen() || !byId("api-down").hidden) return;
  const { from, to, berries } = pendingChapter;
  const chapter = CHAPTERS[to - 1];
  const rewards = ((await api.profileOptions().catch(() => null))?.rewards ?? []).filter((r) => r.chapter > from && r.chapter <= to);
  if (!pendingChapter || chapterCardOpen()) return;
  const reward = rewards.at(-1);
  const next = CHAPTERS[to];
  chapterCard ??= el("div", { className: "postcard-wrap chapter-postcard", attrs: { hidden: true } });
  if (!chapterCard.isConnected) document.body.append(chapterCard);
  clear(chapterCard);
  const unlocks = rewards.map((r) =>
    el("li", {}, [
      el("span", { className: "unlock-avatar" }, [el("img", { attrs: { src: avatarUrl(r.avatars[0]), alt: "", style: avatarFit(r.avatars[0]) } })]),
      el("span", { className: "unlock-swatch", attrs: { style: `--swatch: ${r.color}` } }),
      el("span", { text: `${r.familyName}: ${r.avatars.length} new picture${r.avatars.length > 1 ? "s" : ""}, and a new colour` })
    ])
  );
  const button = el("button", { className: "postcard-btn", attrs: { type: "button" }, on: { click: closeChapterCard } }, [el("span", { className: "press-disc" }), "Keep climbing"]);
  chapterCard.append(
    el("div", { className: "postcard", attrs: { role: "dialog", "aria-modal": "true", "aria-labelledby": "chapter-postcard-title" } }, [
      el("div", { className: "postcard-stamp", attrs: { style: reward ? `background: ${reward.color}` : "" } }, [
        el("img", { attrs: { src: reward ? avatarUrl(reward.avatars[0]) : "assets/entities/bonfire.png", alt: "", style: reward ? avatarFit(reward.avatars[0]) : "" } })
      ]),
      el("div", { className: "postcard-postmark", attrs: { "aria-hidden": "true" } }),
      el("div", { className: "postcard-text" }, [
        el("p", { className: "chapter-kicker", text: `Chapter ${to}` }),
        el("h2", { attrs: { id: "chapter-postcard-title" }, text: chapter.name }),
        el("p", {
          text: to === CHAPTERS.length
            ? `You made it all the way to the moon with ${berries} strawberries. Farewell, and thank you for climbing!`
            : to === CHAPTERS.length - 1
            ? `You made it to the summit with ${berries} strawberries! One last climb waits, up on the moon.`
            : `You reached ${chapter.name} with ${berries} strawberries.${to - from > 1 ? ` That's ${to - from} chapters climbed since your last visit!` : ""}`
        }),
        unlocks.length ? el("p", { text: "Unlocked for your file:" }) : null,
        unlocks.length ? el("ul", { className: "chapter-unlocks" }, unlocks) : null,
        unlocks.length ? el("p", { text: "Wear them from your file: Edit profile." }) : null,
        el("p", { className: "postcard-sign", text: next ? `Next stop: ${next.name}, at ${next.berries} strawberries.` : "Thanks for climbing all the way!" })
      ]),
      button
    ])
  );
  chapterCard.hidden = false;
  button.focus();
  playSound("chapter");
}

// La carte se ferme : la caméra recule pour montrer la montagne, le sentier
// se trace jusqu'au nouveau repère, puis la caméra revient.
function closeChapterCard() {
  if (!chapterCardOpen()) return;
  chapterCard.hidden = true;
  const { from, to } = pendingChapter;
  pendingChapter = null;
  if (!previewChapter()) storage.set(`${KEYS.seenChapter}_${player.profile.id}`, String(to));
  const body = document.body;
  // Milieu du trajet, en part du dessin (1600 de large, 171vh sur téléphone)
  const x = (n) => (n ? CHAPTERS[n - 1].x : 150);
  body.style.setProperty("--cam-x", `${((0.5 - (x(from) + x(to)) / 2 / 1600) * 171.43).toFixed(2)}vh`);
  body.classList.add("chapter-cam");
  setTimeout(() => showClimb(climbState, from, { animate: true }), 700);
  setTimeout(() => !mapOpen() && body.classList.remove("chapter-cam"), 3600);
}

// ===== Démarrage =====
async function start() {
  applyPerformance(storage.getBool(KEYS.performance, false));
  applyCursor(storage.getBool(KEYS.customCursor, true));
  startSky();
  letItSnow();
  renderHints();
  // Prochaine partie : compte à rebours dans le livre ; à minuit, on recharge
  initNextWordTimer(byId("book-next-time"), () => {
    showToast("A new day on the mountain: today's climbs are ready!");
    loadTodayMarks();
    if (screen === "modes") renderModes();
  });
  api.version().then(({ version }) => (byId("version").textContent = `v${version}`)).catch(() => {});
  player.onChange(() => {
    loadProfileStats();
    loadGames();
    showStaffLinks();
    loadMailbox();
  });
  loadMailbox(showUnread);
  showClimb(null);
  await player.load();
  showStaffLinks();
  // Sans jeton, player.load ne prévient pas : on charge quand même les jeux
  if (!player.profile) loadGames();
  // Retour d'une page de jeu (index.html#modes) : droit au choix du jeu, sans
  // repasser par l'écran titre
  // Lien « index.html?player=… » des classements des pages de jeu
  const wanted = new URLSearchParams(location.search).get("player");
  if (wanted) openPlayerCard(wanted);
  if (location.hash === "#modes" && player.profile && screen === "title") {
    history.replaceState(null, "", location.pathname + location.search);
    go("modes");
  }
}

start();
