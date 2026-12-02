const crypto = require("crypto");
const config = require("../config");
const db = require("../db");
const elementsRepo = require("../repositories/elements");
const repo = require("../repositories/challenge");
const daily = require("./daily");
const { elementsComparator } = require("./compare");
const { findInconsistency } = require("./modes");
const { HttpError } = require("../utils/http-error");
const { todayParis, nowIso, secondsBetween } = require("../utils/dates");
const { seededRandom } = require("./connections-generator");

// Daily Challenge : troisième mode de Celestedle. La variante change chaque
// jour, et tout le monde cherche les mêmes éléments, dans le même ordre :
// - Marathon : 5 éléments à la suite, le moins d'essais possible ;
// - Speedrun : le plus d'éléments possible en 5 minutes, ou avec 30 essais ;
// - Streak : le plus d'éléments d'affilée, 8 essais au plus chacun, sans essai
//   incohérent (comme la B-Side).
// La fraise du jour : finir le Marathon, ou trouver au moins 3 éléments.
// Pas d'indice : la liste des éléments reste disponible.
const VARIANTS = {
  marathon: {
    id: "marathon",
    name: "Marathon",
    count: 5,
    goal: 5,
    summary: "Find 5 elements in a row, in as few tries as possible."
  },
  "speedrun-time": {
    id: "speedrun-time",
    name: "Speedrun · 5 min",
    count: 60,
    goal: 3,
    timeLimitSeconds: 5 * 60,
    summary: "Find as many elements as you can in 5 minutes. The clock starts with your first guess."
  },
  "speedrun-tries": {
    id: "speedrun-tries",
    name: "Speedrun · 30 tries",
    count: 60,
    goal: 3,
    totalTries: 30,
    summary: "Find as many elements as you can with 30 tries in total."
  },
  streak: {
    id: "streak",
    name: "Streak",
    count: 60,
    goal: 3,
    itemTries: 8,
    consistent: true,
    summary: "Find as many elements in a row as you can: 8 tries each, and every guess must fit what you already know. One slip ends the streak."
  }
};

// Ordre des variantes, un jour après l'autre ; le Speedrun alterne temps et essais
const CYCLE = ["marathon", "speedrun-time", "streak", "marathon", "speedrun-tries", "streak"];
const CYCLE_START = "2026-01-05";

function variantFor(date) {
  const days = Math.round((Date.parse(date) - Date.parse(CYCLE_START)) / 86400000);
  return CYCLE[((days % CYCLE.length) + CYCLE.length) % CYCLE.length];
}

function seedFor(date) {
  return crypto.createHash("sha256").update(`challenge|${date}|${config.randomSeed ?? ""}`).digest().readUInt32LE(0);
}

// Éléments du jour, mélangés avec la graine du jour. Les mots de l'A-Side et
// de la B-Side du jour sont écartés : le Challenge ne les dévoile pas.
function drawElements(date, count) {
  const excluded = new Set(["normal", "hard"].map((mode) => daily.getSecretRow(date, mode).element_id));
  const pool = elementsRepo.listActive().filter((e) => !excluded.has(e.id));
  const random = seededRandom(seedFor(date));
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, count).map((e) => e.id);
}

function getDay(date = todayParis()) {
  const existing = repo.findDay(date);
  if (existing) return existing;
  const variant = variantFor(date);
  return repo.createDayIfMissing(date, variant, drawElements(date, VARIANTS[variant].count), nowIso());
}

function rulesOf(variant) {
  return VARIANTS[variant];
}

// Éléments à trouver ce jour-là (la liste du jour, au plus `count` de la variante)
function itemsOf(day) {
  return Math.min(rulesOf(day.variant).count, day.elementIds.length);
}

function deadlineOf(game, rules) {
  if (!game || !rules.timeLimitSeconds) return null;
  return new Date(Date.parse(game.started_at) + rules.timeLimitSeconds * 1000).toISOString();
}

// Fin de partie : la fraise si le palier est atteint
function endStatus(found, rules) {
  return found >= rules.goal ? "won" : "lost";
}

// Speedrun au temps : une partie dont le temps est écoulé se termine à l'heure limite
function expireIfNeeded(game, rules) {
  const deadline = deadlineOf(game, rules);
  if (game?.status === "playing" && deadline && Date.now() > Date.parse(deadline)) {
    repo.finish(game.id, endStatus(game.found, rules), deadline);
    return repo.findGameById(game.id);
  }
  return game;
}

// Où en est la partie : élément cherché (rang), ses essais, éléments trouvés
function progressOf(day, game) {
  const guesses = game ? repo.guesses(game.id) : [];
  const found = guesses.filter((g) => g.correct);
  const item = Math.min(found.length, itemsOf(day) - 1);
  const current = guesses.filter((g) => g.item === found.length && !g.correct);
  return { guesses, found, item, current };
}

function verdictsOf(guesses, target) {
  return guesses.map((g) => {
    const element = elementsRepo.findById(g.elementId);
    return { element, verdict: elementsComparator.verdictFor(element, target), inconsistent: g.inconsistent };
  });
}

function buildState(day, game) {
  const rules = rulesOf(day.variant);
  const { guesses, found, item, current } = progressOf(day, game);
  const target = elementsRepo.findById(day.elementIds[item]);
  const status = game?.status ?? "playing";
  const finished = status !== "playing";
  const now = finished && game.finished_at ? game.finished_at : nowIso();
  const allFound = found.length >= itemsOf(day);
  const show = (element) => ({ nom: element.nom, valeurs: elementsComparator.displayValues(element) });
  // Essais par élément trouvé, pour le récapitulatif
  const triesPerItem = found.map((f) => guesses.filter((g) => g.item === f.item).length);

  return {
    mode: "challenge",
    variant: rules.id,
    variantName: rules.name,
    summary: rules.summary,
    date: day.date,
    wordId: `${day.date}#${day.version}`,
    status,
    rules: {
      maxHints: 0,
      maxTries: rules.itemTries ?? rules.totalTries ?? null,
      timeLimitSeconds: rules.timeLimitSeconds ?? null,
      suggestionMinChars: 3,
      showAllList: true,
      consistentGuesses: Boolean(rules.consistent),
      bonusHints: [],
      goal: rules.goal,
      count: rules.id === "marathon" ? rules.count : null,
      totalTries: rules.totalTries ?? null,
      itemTries: rules.itemTries ?? null
    },
    item,
    found: found.length,
    foundElements: found.map((f, i) => ({ ...show(elementsRepo.findById(f.elementId)), tries: triesPerItem[i] })),
    guesses: verdictsOf(current, target).map(({ element, verdict, inconsistent }) => ({
      ...show(element),
      verdict,
      inconsistent
    })),
    hints: [],
    // Essais sur l'élément en cours ; totalTries : sur toute la partie
    tries: current.length,
    totalTries: guesses.length,
    triesLeft: rules.totalTries
      ? Math.max(0, rules.totalTries - guesses.length)
      : rules.itemTries
        ? Math.max(0, rules.itemTries - current.length)
        : null,
    wastedTries: 0,
    startedAt: game?.started_at ?? null,
    finishedAt: game?.finished_at ?? null,
    deadline: deadlineOf(game, rules),
    elapsedSeconds: game ? secondsBetween(game.started_at, now) : 0,
    // Fin de partie : l'élément qu'on cherchait encore
    solution: finished && !allFound ? show(target) : null
  };
}

function loadGame(playerId, day) {
  const game = playerId ? repo.findGame(day.date, playerId) : null;
  return expireIfNeeded(game, rulesOf(day.variant));
}

function getState(player) {
  const day = getDay();
  return buildState(day, loadGame(player?.id, day));
}

function ensureSameDay(day, wordId) {
  if (wordId !== undefined && wordId !== `${day.date}#${day.version}`) {
    throw new HttpError(409, "A new Daily Challenge is out! Here it is.", { wordChanged: true });
  }
}

function ensurePlaying(game) {
  if (game && game.status !== "playing") throw new HttpError(409, "Today's Daily Challenge is already over.");
}

const guess = db.transaction((player, input, wordId) => {
  const day = getDay();
  ensureSameDay(day, wordId);
  const rules = rulesOf(day.variant);
  const element = elementsRepo.findByNameOrAlias(String(input ?? ""));
  if (!element || !element.isActive) throw new HttpError(400, "Unknown element. Check the spelling.");

  let game = loadGame(player.id, day);
  ensurePlaying(game);
  const at = nowIso();
  game ??= repo.createGame({ date: day.date, playerId: player.id, variant: day.variant, version: day.version, startedAt: at });

  const { found, item, current } = progressOf(day, game);
  const target = elementsRepo.findById(day.elementIds[item]);
  const history = verdictsOf(current, target);
  if (history.some((h) => h.element.id === element.id)) throw new HttpError(409, "You already tried this one!");

  // Streak : un essai incohérent arrête la série (sans dévoiler son verdict)
  const problem = rules.consistent ? findInconsistency(element, history, elementsComparator) : null;
  if (problem) {
    repo.addGuess(game.id, { item, elementId: element.id, inconsistent: true }, at);
    repo.finish(game.id, endStatus(found.length, rules), at);
    return {
      state: buildState(day, repo.findGameById(game.id)),
      guess: null,
      rejected: { message: problem.message, category: problem.category }
    };
  }

  const correct = element.id === target.id;
  repo.addGuess(game.id, { item, elementId: element.id, correct }, at);
  const foundNow = found.length + (correct ? 1 : 0);
  const totalTries = repo.guesses(game.id).length;
  const outOfItemTries = rules.itemTries && !correct && current.length + 1 >= rules.itemTries;
  const outOfTotalTries = rules.totalTries && totalTries >= rules.totalTries;
  if (foundNow >= itemsOf(day) || outOfItemTries || outOfTotalTries) {
    repo.finish(game.id, endStatus(foundNow, rules), at);
  }

  return {
    state: buildState(day, repo.findGameById(game.id)),
    guess: {
      nom: element.nom,
      valeurs: elementsComparator.displayValues(element),
      verdict: elementsComparator.verdictFor(element, target)
    },
    correct
  };
});

// Arrêter : Speedrun et Streak gardent leur score (fraise si le palier est
// atteint) ; un Marathon pas fini est un abandon
const stop = db.transaction((player, wordId) => {
  const day = getDay();
  ensureSameDay(day, wordId);
  const rules = rulesOf(day.variant);
  const game = loadGame(player.id, day);
  if (!game) throw new HttpError(409, "You haven't started today's Daily Challenge yet.");
  ensurePlaying(game);
  const status = game.found >= rules.goal ? "won" : day.variant === "marathon" ? "forfeit" : "lost";
  repo.finish(game.id, status, nowIso());
  return buildState(day, repo.findGameById(game.id));
});

function leaderboard(playerId) {
  const day = getDay();
  return repo.dailyBoard(day.date).map((row) => ({
    rank: row.rank,
    player: { id: row.id, name: row.name, avatar: row.avatar, color: row.color },
    isMe: row.id === playerId,
    found: row.found,
    tries: row.tries,
    seconds: row.seconds
  }));
}

function communityStats() {
  const day = getDay();
  const { finished, wins, avgFound, bestFound } = repo.dayStats(day.date);
  return {
    variant: day.variant,
    wins,
    winRate: finished ? Math.round((wins / finished) * 100) : null,
    avgFound,
    bestFound
  };
}

// Pour la page des règles et le menu : variante du jour et de demain
function overview() {
  const today = getDay();
  const tomorrow = variantFor(require("../utils/dates").addDays(today.date, 1));
  return {
    today: { variant: today.variant, name: VARIANTS[today.variant].name, summary: VARIANTS[today.variant].summary },
    tomorrow: { variant: tomorrow, name: VARIANTS[tomorrow].name },
    variants: Object.values(VARIANTS).map(({ id, name, summary, goal }) => ({ id, name, summary, goal }))
  };
}

module.exports = { VARIANTS, CYCLE, variantFor, getDay, getState, guess, stop, leaderboard, communityStats, overview };
