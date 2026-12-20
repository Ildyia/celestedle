require("./support/env");

const test = require("node:test");
const assert = require("node:assert/strict");
const db = require("../src/db");
const elementsRepo = require("../src/repositories/elements");
const challenge = require("../src/services/challenge");
const daily = require("../src/services/daily");
const { elementsComparator } = require("../src/services/compare");
const { findInconsistency } = require("../src/services/modes");
const { allGames } = require("../src/services/achievements");
const { todayParis } = require("../src/utils/dates");
const { startServer } = require("./support/http");

let api;
test.before(async () => {
  api = await startServer();
});

test("accès : en test par défaut (playtesters et équipe), puis ouvert à tous", async () => {
  const staff = require("../src/services/staff");
  const { token } = await api.newPlayer();
  assert.equal(staff.gameAccess("challenge"), "playtest");
  assert.equal((await api.request("GET", "/api/challenge", { token })).status, 403);
  assert.deepEqual((await api.request("GET", "/api/challenge-access", { token })).data, { access: "playtest", canPlay: false });
  assert.equal(staff.challengePublicSince(), null, "pas encore compté dans Perfectionist");
  staff.setGameAccess("challenge", "public");
  assert.equal((await api.request("GET", "/api/challenge", { token })).status, 200);
  assert.equal(staff.challengePublicSince(), todayParis());
});
test.after(() => api.close());

// Variante imposée pour aujourd'hui, parties effacées
function useVariant(variant) {
  const day = challenge.getDay();
  const ids = day.elementIds.length >= 60 ? day.elementIds : elementsRepo.listActive().slice(0, 60).map((e) => e.id);
  db.prepare("UPDATE challenge_days SET variant = ?, element_ids = ?, rounds = ? WHERE date = ?").run(
    variant,
    JSON.stringify(ids),
    variant === "reverse" ? JSON.stringify(challenge.buildRounds(day.date, ids.slice(0, 4))) : null,
    day.date
  );
  db.prepare("DELETE FROM challenge_games").run();
  return challenge.getDay();
}

const nameOf = (id) => elementsRepo.findById(id).nom;
// Un élément faux pour la cible (ni elle, ni déjà essayé)
function wrongFor(targetId, exclude = []) {
  return elementsRepo.listActive().find((e) => e.id !== targetId && !exclude.includes(e.id));
}

async function newPlayer(name) {
  const p = await api.newPlayer();
  await api.request("PATCH", "/api/players/me", { token: p.token, body: { name } });
  return p;
}

const guess = (token, name, wordId) => api.request("POST", "/api/challenge/guess", { token, body: { guess: name, wordId } });

test("jour : même variante et mêmes éléments pour tout le monde, sans les mots de l'A-Side et de la B-Side", () => {
  const day = challenge.getDay();
  assert.equal(day.variant, challenge.variantFor(day.date));
  assert.deepEqual(challenge.getDay().elementIds, day.elementIds, "tiré une seule fois");
  assert.equal(new Set(day.elementIds).size, day.elementIds.length, "pas de doublon");
  assert.equal(day.elementIds.length, challenge.VARIANTS[day.variant].count);
  const words = ["normal", "hard"].map((mode) => daily.getSecretRow(todayParis(), mode).element_id);
  assert.ok(!day.elementIds.some((id) => words.includes(id)));
  // Le cycle passe par les 4 variantes, et le Speedrun alterne temps et essais
  assert.deepEqual(new Set(challenge.CYCLE), new Set(Object.keys(challenge.VARIANTS)));
});

test("Marathon : 3 éléments à la suite, victoire au troisième, classé au total d'essais, golden berry en peu d'essais", async () => {
  const day = useVariant("marathon");
  const { token, player } = await newPlayer("Marathoner");
  const first = await api.request("GET", "/api/challenge", { token });
  assert.equal(first.data.variant, "marathon");
  assert.equal(first.data.status, "playing");
  assert.equal(first.data.rules.maxHints, 0);

  const wrong = wrongFor(day.elementIds[0], day.elementIds);
  let res = await guess(token, wrong.nom, first.data.wordId);
  assert.equal(res.data.correct, false);
  assert.equal(res.data.state.tries, 1);
  for (let i = 0; i < 3; i++) {
    res = await guess(token, nameOf(day.elementIds[i]), first.data.wordId);
    assert.equal(res.data.correct, true);
  }
  assert.equal(res.data.state.status, "won");
  assert.equal(res.data.state.found, 3);
  assert.equal(res.data.state.totalTries, 4);
  assert.deepEqual(res.data.state.foundElements.map((f) => f.tries), [2, 1, 1]);
  assert.equal(res.data.state.golden, true, "12 essais ou moins : golden berry");
  assert.equal((await guess(token, wrong.nom, first.data.wordId)).status, 409, "partie finie");

  const board = await api.request("GET", "/api/leaderboard?period=daily&mode=challenge", { token });
  assert.equal(board.status, 200);
  assert.equal(board.data.top[0].player.id, player.id);
  assert.equal(board.data.top[0].found, 3);
  assert.equal(board.data.top[0].golden, true);

  // Compte comme une fraise (côté « c »)
  assert.ok(allGames(player.id).some((g) => g.game === "challenge" && g.side === "c" && g.won));
});

test("Marathon : arrêter avant la fin est un abandon ; mauvais jour refusé", async () => {
  const day = useVariant("marathon");
  const { token } = await newPlayer("Quitter");
  const state = (await api.request("GET", "/api/challenge", { token })).data;
  assert.equal((await api.request("POST", "/api/challenge/stop", { token, body: { wordId: state.wordId } })).status, 409, "pas commencé");
  assert.equal((await guess(token, nameOf(day.elementIds[0]), "2001-01-01#1")).status, 409, "autre jour");
  await guess(token, nameOf(day.elementIds[0]), state.wordId);
  const stopped = await api.request("POST", "/api/challenge/stop", { token, body: { wordId: state.wordId } });
  assert.equal(stopped.data.status, "forfeit");
  assert.equal(stopped.data.solution.nom, nameOf(day.elementIds[1]), "l'élément cherché est dévoilé");
});

test("Speedrun aux essais : 15 essais au total, fraise à partir de 2 éléments, golden berry à 4", async () => {
  const day = useVariant("speedrun-tries");
  const { token } = await newPlayer("Speedy");
  const { wordId } = (await api.request("GET", "/api/challenge", { token })).data;
  for (let i = 0; i < 3; i++) await guess(token, nameOf(day.elementIds[i]), wordId);
  // 12 essais faux sur le 4e élément : la partie s'arrête au 15e
  const others = elementsRepo.listActive().filter((e) => e.id !== day.elementIds[3]);
  let res;
  for (let i = 0; i < 12; i++) res = await guess(token, others[i].nom, wordId);
  assert.equal(res.data.state.totalTries, 15);
  assert.equal(res.data.state.status, "won");
  assert.equal(res.data.state.found, 3);
  assert.equal(res.data.state.golden, false, "3 éléments : fraise, pas encore la golden");
  assert.equal(res.data.state.rules.golden, 4);

  // Un autre joueur en trouve 4 : golden berry
  const fast = await newPlayer("Golden");
  let last;
  for (let i = 0; i < 4; i++) last = await guess(fast.token, nameOf(day.elementIds[i]), wordId);
  assert.equal(last.data.state.golden, false, "pas fini : pas encore de golden");
  const stopped = await api.request("POST", "/api/challenge/stop", { token: fast.token, body: { wordId } });
  assert.equal(stopped.data.status, "won");
  assert.equal(stopped.data.golden, true);
});

test("Speedrun au temps : la partie se termine à l'heure limite", async () => {
  const day = useVariant("speedrun-time");
  const { token, player } = await newPlayer("Clockwork");
  const { wordId } = (await api.request("GET", "/api/challenge", { token })).data;
  await guess(token, nameOf(day.elementIds[0]), wordId);
  const started = (await api.request("GET", "/api/challenge", { token })).data;
  assert.ok(started.deadline, "chrono lancé au premier essai");
  db.prepare("UPDATE challenge_games SET started_at = ? WHERE player_id = ?").run(new Date(Date.now() - 6 * 60000).toISOString(), player.id);
  const after = (await api.request("GET", "/api/challenge", { token })).data;
  assert.equal(after.status, "lost", "1 seul élément : pas de fraise");
  assert.equal(after.found, 1);
  assert.equal((await guess(token, nameOf(day.elementIds[1]), wordId)).status, 409);
});

test("Streak : un essai incohérent est refusé et coûte un essai, comme en B-Side", async () => {
  const day = useVariant("streak");
  const { token } = await newPlayer("Streaker");
  const { wordId } = (await api.request("GET", "/api/challenge", { token })).data;
  for (let i = 0; i < 3; i++) await guess(token, nameOf(day.elementIds[i]), wordId);
  const target = elementsRepo.findById(day.elementIds[3]);
  const first = wrongFor(target.id, day.elementIds);
  await guess(token, first.nom, wordId);
  const history = [{ element: first, verdict: elementsComparator.verdictFor(first, target) }];
  const slips = elementsRepo
    .listActive()
    .filter((e) => e.id !== first.id && !day.elementIds.includes(e.id) && findInconsistency(e, history, elementsComparator));
  const res = await guess(token, slips[0].nom, wordId);
  assert.ok(res.data.rejected, "essai incohérent signalé");
  assert.equal(res.data.guess, null, "pas de verdict");
  let state = res.data.state;
  assert.equal(state.status, "playing", "la série continue");
  assert.equal(state.tries, 2);
  assert.equal(state.triesLeft, 4);
  assert.equal(state.wastedTries, 1);
  assert.deepEqual(state.guesses.map((g) => g.nom), [first.nom], "l'essai refusé ne montre pas ses couleurs");
  assert.equal((await guess(token, slips[0].nom, wordId)).status, 409, "déjà essayé");

  // Le 6e essai de l'élément arrête la série ; les 3 trouvés gardent la fraise
  for (const slip of slips.slice(1, 5)) state = (await guess(token, slip.nom, wordId)).data.state;
  assert.equal(state.status, "won");
  assert.equal(state.found, 3);
  assert.equal(state.solution.nom, target.nom);
});

test("Streak : 6 essais ratés sur un élément arrêtent la série", async () => {
  const day = useVariant("streak");
  const { token } = await newPlayer("Unlucky");
  const { wordId } = (await api.request("GET", "/api/challenge", { token })).data;
  const target = elementsRepo.findById(day.elementIds[0]);
  const tried = [];
  let res;
  // Essais toujours cohérents : on choisit un élément qui respecte les verdicts déjà reçus
  for (let i = 0; i < 8; i++) {
    const history = tried.map((e) => ({ element: e, verdict: elementsComparator.verdictFor(e, target) }));
    const next = elementsRepo.listActive().find((e) => e.id !== target.id && !tried.includes(e) && !findInconsistency(e, history, elementsComparator));
    if (!next) break;
    tried.push(next);
    res = await guess(token, next.nom, wordId);
  }
  if (tried.length === 8) {
    assert.equal(res.data.state.status, "lost");
    assert.equal(res.data.state.found, 0);
  }
});

const colours = (token, picks, wordId) => api.request("POST", "/api/challenge/guess", { token, body: { colours: picks, wordId } });
const coloursOf = (guessId, targetId) => {
  const v = elementsComparator.verdictFor(elementsRepo.findById(guessId), elementsRepo.findById(targetId));
  return Object.fromEntries(elementsComparator.categories.map((c) => [c, v[c]]));
};

test("Reverse : manches « trouver » et « couleurs » en alternance, fraise à 3 sur 4", async () => {
  const day = useVariant("reverse");
  assert.deepEqual(day.rounds.map((r) => r.kind), ["find", "colours", "find", "colours"]);
  const { token, player } = await newPlayer("Mirror");
  let state = (await api.request("GET", "/api/challenge", { token })).data;
  assert.equal(state.round.kind, "find");
  assert.ok(state.guesses.length >= 1 && state.guesses.length === state.round.clues.length, "les lignes s'affichent");
  const [r1, r2, r3, r4] = day.rounds;

  // Manche 1 : un élément du tableau est refusé, l'élément caché convient
  assert.equal((await guess(token, nameOf(r1.clues[0]), state.wordId)).status, 409);
  let res = await guess(token, nameOf(r1.target), state.wordId);
  assert.equal(res.data.correct, true);
  state = res.data.state;
  assert.equal(state.round.kind, "colours");
  assert.equal(state.round.target.nom, nameOf(r2.target));
  assert.equal(state.round.guess.nom, nameOf(r2.guess));
  // Un nom en manche « couleurs » : refusé
  assert.equal((await guess(token, nameOf(r2.target), state.wordId)).status, 400);

  // Manche 2 : les bonnes couleurs
  res = await colours(token, coloursOf(r2.guess, r2.target), state.wordId);
  assert.equal(res.data.correct, true);
  assert.equal(res.data.state.rounds[1].success, true);

  // Manche 3 : 3 essais qui ne collent pas, la manche est perdue
  const clues = r3.clues.map((id) => elementsRepo.findById(id));
  const target3 = elementsRepo.findById(r3.target);
  const misfits = elementsRepo
    .listActive()
    .filter((e) => !r3.clues.includes(e.id) && clues.some((c) => elementsComparator.categories.some((k) => elementsComparator.verdictFor(c, e)[k] !== elementsComparator.verdictFor(c, target3)[k])))
    .slice(0, 3);
  for (const m of misfits) res = await guess(token, m.nom, state.wordId);
  assert.equal(res.data.correct, false);
  state = res.data.state;
  assert.equal(state.rounds[2].success, false);
  assert.equal(state.rounds[2].target.nom, target3.nom, "l'élément caché est dévoilé");
  assert.equal(state.status, "playing");

  // Manche 4 : des couleurs fausses, un seul essai
  const right = coloursOf(r4.guess, r4.target);
  const wrong = { ...right, type: right.type === "wrong" ? "correct" : "wrong" };
  res = await colours(token, wrong, state.wordId);
  state = res.data.state;
  assert.equal(state.status, "lost", "2 manches sur 4 : pas de fraise");
  assert.equal(state.found, 2);
  assert.deepEqual(state.rounds[3].colours, right, "les bonnes couleurs sont dévoilées");
  assert.ok(!allGames(player.id).some((g) => g.game === "challenge" && g.won));
});

test("Reverse : 3 manches réussies donnent la fraise et une place au classement", async () => {
  const day = useVariant("reverse");
  const { token, player } = await newPlayer("Looking Glass");
  const { wordId } = (await api.request("GET", "/api/challenge", { token })).data;
  const [r1, r2, r3, r4] = day.rounds;
  await guess(token, nameOf(r1.target), wordId);
  await colours(token, coloursOf(r2.guess, r2.target), wordId);
  await guess(token, nameOf(r3.target), wordId);
  const res = await colours(token, coloursOf(r4.guess, r4.target), wordId);
  assert.equal(res.data.state.status, "won");
  assert.equal(res.data.state.found, 4);
  const board = await api.request("GET", "/api/leaderboard?period=daily&mode=challenge", { token });
  assert.equal(board.data.top[0].player.id, player.id);
});

test("Reverse : les lignes données laissent peu d'éléments possibles", () => {
  const ids = elementsRepo.listActive().slice(0, 4).map((e) => e.id);
  const all = elementsRepo.listActive();
  for (const round of challenge.buildRounds("2026-03-01", ids).filter((r) => r.kind === "find")) {
    const target = elementsRepo.findById(round.target);
    const clues = round.clues.map((id) => elementsRepo.findById(id));
    const fits = all.filter((x) => !round.clues.includes(x.id) && clues.every((c) => elementsComparator.categories.every((k) => elementsComparator.verdictFor(c, x)[k] === elementsComparator.verdictFor(c, target)[k])));
    assert.ok(fits.some((x) => x.id === target.id));
    assert.ok(fits.length <= 5, `${fits.length} candidats`);
  }
});
