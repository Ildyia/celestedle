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
// - Marathon : 3 éléments à la suite, le moins d'essais possible ;
// - Speedrun : le plus d'éléments possible en 2 minutes, ou avec 15 essais ;
// - Streak : le plus d'éléments d'affilée, 6 essais au plus chacun ; comme en
//   B-Side, un essai incohérent est refusé (sans verdict) et coûte un essai ;
// - Reverse : 4 manches à l'envers, en alternance. « Trouver » : des lignes
//   d'essais avec leurs couleurs, il faut un élément qui donne exactement ces
//   couleurs (3 essais). « Couleurs » : l'élément cherché et un essai, par
//   leurs noms, il faut dire la couleur de chaque case (un seul essai).
// La fraise du jour : finir le Marathon, ou réussir au moins 2 éléments (3
// manches en Reverse). La golden berry : un palier de plus (voir goldenOf).
// Pas d'indice : la liste des éléments reste disponible.
const VARIANTS = {
  marathon: {
    id: "marathon",
    name: "Marathon",
    count: 3,
    goal: 3,
    goldenMaxTries: 12,
    summary: "Find 3 elements in a row. Golden berry if you need 12 tries or fewer in total."
  },
  "speedrun-time": {
    id: "speedrun-time",
    name: "Speedrun · 2 min",
    count: 60,
    goal: 2,
    golden: 4,
    timeLimitSeconds: 2 * 60,
    summary: "Find as many elements as you can in 2 minutes. The clock starts with your first guess."
  },
  "speedrun-tries": {
    id: "speedrun-tries",
    name: "Speedrun · 15 tries",
    count: 60,
    goal: 2,
    golden: 4,
    totalTries: 15,
    summary: "Find as many elements as you can with 15 tries in total."
  },
  streak: {
    id: "streak",
    name: "Streak",
    count: 60,
    goal: 2,
    golden: 4,
    itemTries: 6,
    consistent: true,
    summary: "Find as many elements in a row as you can: 6 tries each. Like the B-Side, a guess that doesn't fit your clues is refused and costs a try."
  },
  reverse: {
    id: "reverse",
    name: "Reverse",
    count: 4,
    goal: 3,
    golden: 4,
    findTries: 3,
    summary: "Celestedle upside down, in 4 rounds: find an element that gets exactly the colours shown (3 tries), then give the colours a guess would get (one try). Clear 3 rounds for the strawberry, all 4 for the golden berry."
  }
};

// Golden berry : un second palier, pour qu'il vaille la peine de continuer
// après la fraise. Marathon : finir en peu d'essais ; les autres : trouver
// plus d'éléments (manches).
function goldenOf(rules, { status, found, totalTries }) {
  if (status !== "won") return false;
  if (rules.goldenMaxTries) return totalTries <= rules.goldenMaxTries;
  return found >= rules.golden;
}

// Reverse : les cases d'une ligne, et les couleurs possibles
const REVERSE_COLOURS = ["correct", "partial", "notTotallyWrong", "wrong"];
const REVERSE_ROUNDS = ["find", "colours", "find", "colours"];
const MAX_CLUES = 6;

// Ordre des variantes, un jour après l'autre ; le Speedrun alterne temps et essais
// (7 jours : chaque variante revient le même jour de la semaine)
const CYCLE = ["marathon", "speedrun-time", "streak", "reverse", "marathon", "speedrun-tries", "streak"];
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

// Mêmes couleurs sur chaque case (sans tenir compte de isCorrect)
function sameColours(a, b) {
  return elementsComparator.categories.every((c) => a[c] === b[c]);
}

// Reverse, manche « trouver » : x donne-t-il, pour chaque ligne, les mêmes
// couleurs que l'élément caché ? Les éléments des lignes ne comptent pas.
function fitsClues(x, clues, target) {
  return clues.every(
    (c) => x.id !== c.id && sameColours(elementsComparator.verdictFor(c, x), elementsComparator.verdictFor(c, target))
  );
}

// Lignes données, comme une vraie partie : des essais au hasard, chacun
// écartant des éléments ; après 3 lignes, le plus utile parmi 40. On s'arrête
// à 2 éléments possibles au plus (l'élément caché compris), ou à MAX_CLUES.
function pickClues(target, all, random) {
  const clues = [];
  let candidates = all.length;
  while (clues.length < MAX_CLUES && candidates > 2) {
    let pick = null;
    for (let i = 0; i < 40; i++) {
      const c = all[Math.floor(random() * all.length)];
      if (c.id === target.id || clues.includes(c)) continue;
      const left = all.filter((x) => fitsClues(x, [...clues, c], target)).length;
      if (left >= candidates) continue;
      // Les premières lignes : la première qui aide, mais pas déjà la dernière
      if (clues.length < 2 && left <= 2 && i < 39) continue;
      if (clues.length < 3) {
        pick = { c, left };
        break;
      }
      if (!pick || left < pick.left) pick = { c, left };
    }
    if (!pick) break;
    clues.push(pick.c);
    candidates = pick.left;
  }
  return clues.map((c) => c.id);
}

// Manche « couleurs » : un essai qui a au moins 2 cases non rouges (sinon 1),
// et pas toutes vertes
function pickColoursGuess(target, all, random) {
  const order = all.filter((e) => e.id !== target.id).sort(() => random() - 0.5);
  const score = (e) => {
    const v = elementsComparator.verdictFor(e, target);
    const coloured = elementsComparator.categories.filter((c) => v[c] !== "wrong").length;
    return coloured === elementsComparator.categories.length ? -1 : coloured;
  };
  return (order.find((e) => score(e) >= 2) ?? order.find((e) => score(e) >= 1) ?? order[0]).id;
}

function buildRounds(date, targets) {
  const all = elementsRepo.listActive();
  const random = seededRandom(seedFor(date) ^ 0x5eed);
  return REVERSE_ROUNDS.map((kind, i) => {
    const target = elementsRepo.findById(targets[i]);
    return kind === "find"
      ? { kind, target: target.id, clues: pickClues(target, all, random) }
      : { kind, target: target.id, guess: pickColoursGuess(target, all, random) };
  });
}

function getDay(date = todayParis()) {
  const existing = repo.findDay(date);
  if (existing) return existing;
  const variant = variantFor(date);
  const elementIds = drawElements(date, VARIANTS[variant].count);
  const rounds = variant === "reverse" ? buildRounds(date, elementIds) : null;
  return repo.createDayIfMissing(date, variant, elementIds, nowIso(), rounds);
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

// Reverse : manches jouées, manche en cours
function reverseProgress(day, game) {
  const rules = rulesOf(day.variant);
  const guesses = game ? repo.guesses(game.id) : [];
  const results = day.rounds.map((round, i) => {
    const tries = guesses.filter((g) => g.item === i);
    const success = tries.some((g) => g.correct);
    const done = success || tries.length >= (round.kind === "find" ? rules.findTries : 1);
    return { round, tries, success, done };
  });
  const item = results.findIndex((r) => !r.done);
  return { guesses, results, item: item === -1 ? results.length : item };
}

const showName = (id) => ({ nom: elementsRepo.findById(id).nom });
const showFull = (element) => ({ nom: element.nom, valeurs: elementsComparator.displayValues(element) });

function reverseState(day, game, base) {
  const rules = rulesOf(day.variant);
  const { guesses, results, item } = reverseProgress(day, game);
  const playing = base.status === "playing";
  const current = playing && item < results.length ? results[item] : null;
  const colours = (round) =>
    Object.fromEntries(
      elementsComparator.categories.map((c) => [c, elementsComparator.verdictFor(elementsRepo.findById(round.guess), elementsRepo.findById(round.target))[c]])
    );
  // Une manche finie se dévoile : l'élément caché, ou les bonnes couleurs
  const done = results
    .filter((r) => r.done)
    .map(({ round, tries, success }) =>
      round.kind === "find"
        ? {
            kind: "find",
            success,
            tries: tries.length,
            target: showName(round.target),
            answer: success ? showName(tries.find((t) => t.correct).elementId) : null
          }
        : {
            kind: "colours",
            success,
            tries: tries.length,
            target: showName(round.target),
            guess: showName(round.guess),
            colours: colours(round),
            answer: tries[0]?.answer ?? null
          }
    );
  let round = null;
  if (current) {
    const target = elementsRepo.findById(current.round.target);
    round =
      current.round.kind === "find"
        ? {
            kind: "find",
            index: item,
            triesLeft: rules.findTries - current.tries.length,
            missed: current.tries.map((t) => showName(t.elementId)),
            clues: current.round.clues.map((id) => {
              const clue = elementsRepo.findById(id);
              return { ...showFull(clue), verdict: elementsComparator.verdictFor(clue, target) };
            })
          }
        : { kind: "colours", index: item, triesLeft: 1, target: showName(target.id), guess: showName(current.round.guess) };
  }
  return {
    ...base,
    rules: { ...base.rules, maxTries: null, count: rules.count, findTries: rules.findTries, colours: REVERSE_COLOURS },
    item,
    found: results.filter((r) => r.success).length,
    foundElements: [],
    rounds: done,
    round,
    // Manche « trouver » : ses lignes s'affichent dans le tableau des essais
    guesses: round?.kind === "find" ? round.clues : [],
    tries: current ? current.tries.length : 0,
    totalTries: guesses.length,
    triesLeft: round ? round.triesLeft : null,
    solution: null
  };
}

function buildState(day, game) {
  const rules = rulesOf(day.variant);
  const state = day.variant === "reverse" ? reverseState(day, game, baseState(day, game)) : { ...baseState(day, game), ...regularState(day, game) };
  return {
    ...state,
    rules: { ...state.rules, golden: rules.golden ?? null, goldenMaxTries: rules.goldenMaxTries ?? null },
    golden: goldenOf(rules, state)
  };
}

// Commun à toutes les variantes
function baseState(day, game) {
  const rules = rulesOf(day.variant);
  const status = game?.status ?? "playing";
  const now = status !== "playing" && game.finished_at ? game.finished_at : nowIso();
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
    hints: [],
    wastedTries: 0,
    startedAt: game?.started_at ?? null,
    finishedAt: game?.finished_at ?? null,
    deadline: deadlineOf(game, rules),
    elapsedSeconds: game ? secondsBetween(game.started_at, now) : 0
  };
}

function regularState(day, game) {
  const rules = rulesOf(day.variant);
  const { guesses, found, item, current } = progressOf(day, game);
  const target = elementsRepo.findById(day.elementIds[item]);
  const finished = (game?.status ?? "playing") !== "playing";
  const allFound = found.length >= itemsOf(day);
  // Essais par élément trouvé, pour le récapitulatif
  const triesPerItem = found.map((f) => guesses.filter((g) => g.item === f.item).length);

  return {
    item,
    found: found.length,
    foundElements: found.map((f, i) => ({ ...showFull(elementsRepo.findById(f.elementId)), tries: triesPerItem[i] })),
    // Streak : un essai refusé compte, mais ne montre pas ses couleurs
    guesses: verdictsOf(current.filter((g) => !g.inconsistent), target).map(({ element, verdict }) => ({
      ...showFull(element),
      verdict
    })),
    wastedTries: current.filter((g) => g.inconsistent).length,
    // Essais sur l'élément en cours ; totalTries : sur toute la partie
    tries: current.length,
    totalTries: guesses.length,
    triesLeft: rules.totalTries
      ? Math.max(0, rules.totalTries - guesses.length)
      : rules.itemTries
        ? Math.max(0, rules.itemTries - current.length)
        : null,
    // Fin de partie : l'élément qu'on cherchait encore
    solution: finished && !allFound ? showFull(target) : null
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

// Reverse : un nom d'élément (manche « trouver ») ou des couleurs (manche
// « couleurs » : { type, lieu, couleur, shape })
function guessReverse(day, player, input) {
  const rules = rulesOf(day.variant);
  let game = loadGame(player.id, day);
  ensurePlaying(game);
  const at = nowIso();
  game ??= repo.createGame({ date: day.date, playerId: player.id, variant: day.variant, version: day.version, startedAt: at });

  const { results, item } = reverseProgress(day, game);
  const { round, tries } = results[item];
  const target = elementsRepo.findById(round.target);
  let correct;
  if (round.kind === "find") {
    if (typeof input !== "string") throw new HttpError(400, "This round needs an element.");
    const element = elementsRepo.findByNameOrAlias(input);
    if (!element || !element.isActive) throw new HttpError(400, "Unknown element. Check the spelling.");
    if (round.clues.includes(element.id)) throw new HttpError(409, "That one is already on the board!");
    if (tries.some((t) => t.elementId === element.id)) throw new HttpError(409, "You already tried this one!");
    correct = fitsClues(element, round.clues.map((id) => elementsRepo.findById(id)), target);
    repo.addGuess(game.id, { item, elementId: element.id, correct }, at);
  } else {
    const categories = elementsComparator.categories;
    if (!input || typeof input !== "object" || !categories.every((c) => REVERSE_COLOURS.includes(input[c]))) {
      throw new HttpError(400, "Pick a colour for every column.");
    }
    const answer = Object.fromEntries(categories.map((c) => [c, input[c]]));
    correct = sameColours(answer, elementsComparator.verdictFor(elementsRepo.findById(round.guess), target));
    repo.addGuess(game.id, { item, elementId: round.guess, correct, answer }, at);
  }

  const after = reverseProgress(day, repo.findGameById(game.id));
  if (after.item >= after.results.length) {
    repo.finish(game.id, endStatus(after.results.filter((r) => r.success).length, rules), at);
  }
  return { state: buildState(day, repo.findGameById(game.id)), guess: null, correct, roundOver: after.item !== item };
}

const guess = db.transaction((player, input, wordId) => {
  const day = getDay();
  ensureSameDay(day, wordId);
  if (day.variant === "reverse") return guessReverse(day, player, input);
  const rules = rulesOf(day.variant);
  const element = elementsRepo.findByNameOrAlias(String(input ?? ""));
  if (!element || !element.isActive) throw new HttpError(400, "Unknown element. Check the spelling.");

  let game = loadGame(player.id, day);
  ensurePlaying(game);
  const at = nowIso();
  game ??= repo.createGame({ date: day.date, playerId: player.id, variant: day.variant, version: day.version, startedAt: at });

  const { found, item, current } = progressOf(day, game);
  const target = elementsRepo.findById(day.elementIds[item]);
  if (current.some((g) => g.elementId === element.id)) throw new HttpError(409, "You already tried this one!");
  // Les essais refusés n'ont pas de verdict : ils ne comptent pas comme indices
  const history = verdictsOf(current.filter((g) => !g.inconsistent), target);

  // Streak : un essai incohérent est refusé (sans dévoiler son verdict) et
  // coûte un essai ; le dernier essai de l'élément arrête la série
  const problem = rules.consistent ? findInconsistency(element, history, elementsComparator) : null;
  if (problem) {
    repo.addGuess(game.id, { item, elementId: element.id, inconsistent: true }, at);
    if (current.length + 1 >= rules.itemTries) repo.finish(game.id, endStatus(found.length, rules), at);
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
// atteint), comme Reverse ; un Marathon pas fini est un abandon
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
  const rules = rulesOf(day.variant);
  return repo.dailyBoard(day.date).map((row) => ({
    golden: goldenOf(rules, { status: "won", found: row.found, totalTries: row.tries }),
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
    variants: Object.values(VARIANTS).map(({ id, name, summary, goal, golden, goldenMaxTries }) => ({ id, name, summary, goal, golden: golden ?? null, goldenMaxTries: goldenMaxTries ?? null }))
  };
}

module.exports = { VARIANTS, CYCLE, variantFor, buildRounds, getDay, getState, guess, stop, leaderboard, communityStats, overview };
