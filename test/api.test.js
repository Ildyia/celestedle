const { writeLegacyFiles } = require("./support/env");

writeLegacyFiles({
  reports: {
    "BUG-OLD1": {
      votes: { "web-abc": 1, "123456789": 1 },
      elementName: "spring",
      bugType: "Error in hints",
      description: "The spring colour looks wrong to me",
      status: "🟡 Working on it",
      publicMessageId: "111"
    }
  },
  history: [
    { date: "2026-10-01", secretWord: "spring", victories: 12, avgTries: 4.5, avgHints: 0.5, avgTimeInSeconds: 90 }
  ]
});

const test = require("node:test");
const assert = require("node:assert/strict");
const db = require("../src/db");
const daily = require("../src/services/daily");
const elementsRepo = require("../src/repositories/elements");
const { MODES, findInconsistency } = require("../src/services/modes");
const { verdictFor } = require("../src/services/compare");
const { startServer } = require("./support/http");

let api;
test.before(async () => {
  api = await startServer();
});
test.after(() => api.close());

// Profil propriétaire, créé une fois avec le mot de passe admin de test
let owner = null;
async function ownerHeaders() {
  if (!owner) {
    owner = await api.newPlayer();
    const claim = await api.request("POST", "/api/admin/claim-owner", {
      token: owner.token,
      body: { password: "test-admin-password" }
    });
    assert.equal(claim.status, 200, JSON.stringify(claim.data));
  }
  return { "X-Player-Token": owner.token };
}

function wrongGuessFor(secretName, exclude = []) {
  const all = db.prepare("SELECT name FROM elements WHERE is_active = 1 ORDER BY name").all();
  return all.map((r) => r.name).find((n) => n !== secretName && !exclude.includes(n));
}

test("version et santé", async () => {
  const { status, data } = await api.request("GET", "/api/health");
  assert.equal(status, 200);
  assert.equal(data.status, "ok");
  const { version } = require("../package.json");
  assert.equal(data.version, version);
  assert.equal((await api.request("GET", "/api/version")).data.version, version);
});

test("une partie normale : essai, doublon, victoire, puis partie terminée", async () => {
  const { token } = await api.newPlayer();
  const secret = daily.getTodaySecret("normal").element.nom;
  const wrong = wrongGuessFor(secret);

  const empty = await api.request("GET", "/api/game?mode=normal", { token });
  assert.equal(empty.data.guesses.length, 0);
  assert.equal(empty.data.solution, null);

  const noToken = await api.request("POST", "/api/game/guess", { body: { mode: "normal", guess: wrong } });
  assert.equal(noToken.status, 401);

  const first = await api.request("POST", "/api/game/guess", { token, body: { mode: "normal", guess: wrong } });
  assert.equal(first.status, 200);
  assert.equal(first.data.state.tries, 1);
  assert.equal(first.data.state.solution, null, "la réponse n'est pas envoyée pendant la partie");

  const duplicate = await api.request("POST", "/api/game/guess", { token, body: { mode: "normal", guess: wrong.toUpperCase() } });
  assert.equal(duplicate.status, 409);

  const unknown = await api.request("POST", "/api/game/guess", { token, body: { mode: "normal", guess: "not a celeste thing" } });
  assert.equal(unknown.status, 400);

  const win = await api.request("POST", "/api/game/guess", { token, body: { mode: "normal", guess: secret } });
  assert.equal(win.data.state.status, "won");
  assert.equal(win.data.state.solution.nom, secret);

  const after = await api.request("POST", "/api/game/guess", { token, body: { mode: "normal", guess: wrongGuessFor(secret, [wrong]) } });
  assert.equal(after.status, 409);

  const stats = await api.request("GET", "/api/stats/today?mode=normal");
  assert.equal(stats.data.wins, 1);
  assert.equal(stats.data.avgTries, 2);
  assert.equal(stats.data.winRate, 100);
});

test("achievements : rien au départ, tampons gagnés par les victoires", async () => {
  const { token } = await api.newPlayer();
  const earned = async () => {
    const res = await api.request("GET", "/api/players/me/achievements", { token });
    assert.equal(res.status, 200);
    return Object.fromEntries(res.data.achievements.map((a) => [a.id, a]));
  };
  let list = await earned();
  assert.equal(Object.keys(list).length, 10);
  assert.ok(Object.values(list).every((a) => !a.earned && a.current === 0));
  // Pas encore gagné : le nom comme indice, pas la description
  assert.ok(Object.values(list).every((a) => a.name && a.description === null));

  // Victoire en Normal au premier essai : première fraise seulement
  const secret = daily.getTodaySecret("normal").element.nom;
  await api.request("POST", "/api/game/guess", { token, body: { mode: "normal", guess: secret } });
  list = await earned();
  assert.equal(list.strawberry.earned, true);
  assert.equal(list.lucky.earned, false, "Lucky Guess demande un B-Side");
  assert.equal(list.perfect.earned, false);
  assert.deepEqual([list.hundred.current, list.hundred.goal], [1, 175]);
  assert.deepEqual([list.max.current, list.max.goal], [1, 202]);
  assert.deepEqual([list.summit.current, list.summit.goal], [1, 7]);

  // B-Side au premier essai, sans indice : Lucky Guess, Golden, et les deux
  // modes publics de Celestedle gagnés le même jour : Perfectionist
  const hard = daily.getTodaySecret("hard").element.nom;
  await api.request("POST", "/api/game/guess", { token, body: { mode: "hard", guess: hard } });
  list = await earned();
  assert.equal(list.lucky.earned, true);
  assert.equal(list.golden.earned, true);
  assert.equal(list.perfect.earned, true);
  assert.equal(list.badday.earned, false);
  assert.equal(list.assist.earned, false);
});

test("les synonymes officiels sont acceptés", async () => {
  const { token } = await api.newPlayer();
  const res = await api.request("POST", "/api/game/guess", { token, body: { mode: "normal", guess: "Red Bubble" } });
  assert.equal(res.status, 200);
  assert.equal(res.data.guess.nom, "red booster");
});

test("indices : un de chaque type en normal, un seul en Hard", async () => {
  const { token } = await api.newPlayer();
  const opposite = await api.request("POST", "/api/game/hint", { token, body: { mode: "normal", type: "opposite" } });
  assert.equal(opposite.status, 200);
  assert.equal(opposite.data.hints[0].type, "opposite");
  const again = await api.request("POST", "/api/game/hint", { token, body: { mode: "normal", type: "opposite" } });
  assert.equal(again.status, 409);
  const other = await api.request("POST", "/api/game/hint", { token, body: { mode: "normal", type: "secret_info" } });
  assert.equal(other.status, 200);

  const hard1 = await api.request("POST", "/api/game/hint", { token, body: { mode: "hard", type: "secret_info" } });
  assert.equal(hard1.status, 200);
  const hard2 = await api.request("POST", "/api/game/hint", { token, body: { mode: "hard", type: "opposite" } });
  assert.equal(hard2.status, 409);
  assert.match(hard2.data.error, /No hints left/);
});

test("mode Hard : un essai incohérent est refusé, sans verdict, mais coûte un essai", async () => {
  const { token } = await api.newPlayer();
  const secret = daily.getTodaySecret("hard").element;
  const first = elementsRepo.findByName(wrongGuessFor(secret.nom));
  await api.request("POST", "/api/game/guess", { token, body: { mode: "hard", guess: first.nom } });

  // Un élément qui ne peut pas être la réponse au vu du premier essai
  const history = [{ element: first, verdict: verdictFor(first, secret) }];
  const inconsistent = elementsRepo
    .listActive()
    .find((el) => el.id !== first.id && findInconsistency(el, history));
  const res = await api.request("POST", "/api/game/guess", { token, body: { mode: "hard", guess: inconsistent.nom } });
  assert.equal(res.status, 200);
  assert.ok(res.data.rejected.message.length > 0);
  assert.equal(res.data.guess, null);

  const state = await api.request("GET", "/api/game?mode=hard", { token });
  assert.equal(state.data.tries, 2);
  assert.equal(state.data.wastedTries, 1);
  assert.equal(state.data.guesses.length, 1, "l'essai refusé n'apparaît pas au tableau");
  assert.equal(state.data.triesLeft, MODES.hard.maxTries - 2);
});

test("mode Hard : la partie est perdue au 8e essai faux", async () => {
  const { token } = await api.newPlayer();
  const secret = daily.getTodaySecret("hard").element;
  // La règle de cohérence est testée à part : on la coupe pour enchaîner 8 essais
  MODES.hard.consistentGuesses = false;
  try {
    let state;
    const names = elementsRepo.listActive().map((e) => e.nom).filter((n) => n !== secret.nom);
    for (const name of names.slice(0, 8)) {
      ({ data: { state } } = await api.request("POST", "/api/game/guess", { token, body: { mode: "hard", guess: name } }));
    }
    assert.equal(state.status, "lost");
    assert.equal(state.tries, 8);
    assert.equal(state.triesLeft, 0);
    assert.equal(state.solution.nom, secret.nom);
  } finally {
    MODES.hard.consistentGuesses = true;
  }
});

test("mode Hard : la partie est perdue quand le temps est écoulé", async () => {
  const { token, player } = await api.newPlayer();
  const secret = daily.getTodaySecret("hard").element;
  await api.request("POST", "/api/game/guess", { token, body: { mode: "hard", guess: wrongGuessFor(secret.nom) } });

  db.prepare("UPDATE games SET started_at = ? WHERE player_id = ? AND mode = 'hard'")
    .run(new Date(Date.now() - 6 * 60 * 1000).toISOString(), player.id);
  const state = await api.request("GET", "/api/game?mode=hard", { token });
  assert.equal(state.data.status, "lost");
  assert.equal(state.data.solution.nom, secret.nom);
});

test("mode Hard : une partie expirée compte comme perdue sans que le joueur revienne", async () => {
  const { token, player } = await api.newPlayer();
  const secret = daily.getTodaySecret("hard").element;
  await api.request("POST", "/api/game/guess", { token, body: { mode: "hard", guess: wrongGuessFor(secret.nom) } });
  const started = new Date(Date.now() - 10 * 60 * 1000);
  db.prepare("UPDATE games SET started_at = ? WHERE player_id = ? AND mode = 'hard'")
    .run(started.toISOString(), player.id);

  require("../src/services/games").expireOverdueGames();
  const game = db.prepare("SELECT * FROM game_summaries WHERE player_id = ? AND mode = 'hard'").get(player.id);
  assert.equal(game.status, "lost");
  assert.equal(game.seconds, 300);
});

test("abandon : la réponse est révélée et la partie est close", async () => {
  const { token } = await api.newPlayer();
  const res = await api.request("POST", "/api/game/forfeit", { token, body: { mode: "normal" } });
  assert.equal(res.data.status, "forfeit");
  assert.equal(res.data.solution.nom, daily.getTodaySecret("normal").element.nom);
  const again = await api.request("POST", "/api/game/forfeit", { token, body: { mode: "normal" } });
  assert.equal(again.status, 409);
});

test("changement de mot par l'admin : la partie repart de zéro", async () => {
  const { token } = await api.newPlayer();
  const secret = daily.getTodaySecret("normal").element.nom;
  await api.request("POST", "/api/game/guess", { token, body: { mode: "normal", guess: wrongGuessFor(secret) } });
  daily.drawRandomSecret("normal");
  const state = await api.request("GET", "/api/game?mode=normal", { token });
  assert.equal(state.data.reset, true);
  assert.equal(state.data.guesses.length, 0);
});

test("profil : modification, validation et masquage du classement", async () => {
  const { token } = await api.newPlayer();
  const bad = await api.request("PATCH", "/api/players/me", { token, body: { name: "<b>x</b>" } });
  assert.equal(bad.status, 400);

  const ok = await api.request("PATCH", "/api/players/me", { token, body: { name: "Madeline Main", avatar: "badeline" } });
  assert.equal(ok.data.player.name, "Madeline Main");

  const secret = daily.getTodaySecret("normal").element.nom;
  await api.request("POST", "/api/game/guess", { token, body: { mode: "normal", guess: wrongGuessFor(secret) } });
  await api.request("POST", "/api/game/guess", { token, body: { mode: "normal", guess: secret } });

  let board = await api.request("GET", "/api/leaderboard?period=daily&mode=normal", { token });
  assert.ok(board.data.top.some((e) => e.player.name === "Madeline Main"));
  assert.equal(board.data.me.isMe, true);

  const weekly = await api.request("GET", "/api/leaderboard?period=weekly", { token });
  assert.equal(weekly.data.mode, null);
  assert.equal(weekly.data.me.games, 1);
  assert.ok(weekly.data.me.score > 0 && weekly.data.me.score <= 100);
  const global = await api.request("GET", "/api/leaderboard?period=global", { token });
  assert.equal(global.data.me.wins, 1);

  await api.request("PATCH", "/api/players/me", { token, body: { isHidden: true } });
  board = await api.request("GET", "/api/leaderboard?period=daily&mode=normal", { token });
  assert.ok(!board.data.top.some((e) => e.player.name === "Madeline Main"));

  const stats = await api.request("GET", "/api/players/me/stats?mode=normal", { token });
  assert.equal(stats.data.wins, 1);
  assert.equal(stats.data.streak.current, 1);
  assert.equal(stats.data.distribution[1].count, 1);
});

test("classements : un profil jamais enregistré reste anonyme et absent", async () => {
  const { token, player } = await api.newPlayer();
  assert.equal(player.isAnonymous, true);
  const secret = daily.getTodaySecret("hard").element.nom;
  await api.request("POST", "/api/game/guess", { token, body: { mode: "hard", guess: wrongGuessFor(secret) } });
  await api.request("POST", "/api/game/guess", { token, body: { mode: "hard", guess: secret } });

  let board = await api.request("GET", "/api/leaderboard?period=daily&mode=hard", { token });
  assert.equal(board.data.me, null);
  assert.ok(!board.data.top.some((e) => e.player.id === player.id));

  const saved = await api.request("PATCH", "/api/players/me", { token, body: { avatar: "theo" } });
  assert.equal(saved.data.player.isAnonymous, false);
  board = await api.request("GET", "/api/leaderboard?period=daily&mode=hard", { token });
  assert.equal(board.data.me.player.id, player.id);
});

test("classements : une victoire au premier essai est à part le jour même, mais rapporte ses points", async () => {
  const { token, player } = await api.newPlayer();
  await api.request("PATCH", "/api/players/me", { token, body: { name: "Lucky Theo" } });
  const secret = daily.getTodaySecret("normal").element.nom;
  const win = await api.request("POST", "/api/game/guess", { token, body: { mode: "normal", guess: secret } });
  assert.equal(win.data.state.status, "won");

  const board = await api.request("GET", "/api/leaderboard?period=daily&mode=normal", { token });
  assert.ok(!board.data.top.some((e) => e.player.id === player.id));
  assert.ok(board.data.oneShots.some((e) => e.player.id === player.id && e.isMe));

  const weekly = await api.request("GET", "/api/leaderboard?period=weekly", { token });
  assert.ok(weekly.data.me.score > 0);
  assert.equal(weekly.data.me.wins, 1);
});

test("classements : filtre par jeu et difficulté, aux points, même aujourd'hui", async () => {
  const { token, player } = await api.newPlayer();
  await api.request("PATCH", "/api/players/me", { token, body: { name: "Filter Theo" } });
  const secret = daily.getTodaySecret("hard").element.nom;
  await api.request("POST", "/api/game/guess", { token, body: { mode: "hard", guess: wrongGuessFor(secret) } });
  await api.request("POST", "/api/game/guess", { token, body: { mode: "hard", guess: secret } });

  const find = (board) => board.data.top.find((e) => e.player.id === player.id);
  const hard = await api.request("GET", "/api/leaderboard?period=weekly&game=celestedle&side=hard", { token });
  assert.equal(hard.status, 200);
  assert.equal(hard.data.game, "celestedle");
  assert.equal(find(hard).games, 1);
  const normal = await api.request("GET", "/api/leaderboard?period=weekly&game=celestedle&side=normal", { token });
  assert.equal(find(normal), undefined);
  const allNormal = await api.request("GET", "/api/leaderboard?period=global&game=all&side=normal", { token });
  assert.equal(find(allNormal), undefined);
  const allHard = await api.request("GET", "/api/leaderboard?period=global&game=all&side=hard", { token });
  assert.equal(find(allHard).wins, 1);
  // Aujourd'hui, tous jeux : aux points, pas de mode ni de 🍀
  const today = await api.request("GET", "/api/leaderboard?period=daily&game=all&side=all", { token });
  assert.equal(today.data.period, "daily");
  assert.equal(today.data.mode, null);
  assert.equal(find(today).wins, 1);
  assert.deepEqual(today.data.oneShots, []);

  const unknown = await api.request("GET", "/api/leaderboard?period=weekly&game=nope&side=all", { token });
  assert.equal(unknown.status, 400);
  const badSide = await api.request("GET", "/api/leaderboard?period=weekly&game=all&side=c", { token });
  assert.equal(badSide.status, 400);
  // Daily Challenge en test : fermé à qui n'est pas testeur
  const challenge = await api.request("GET", "/api/leaderboard?period=weekly&game=challenge&side=all", { token });
  assert.equal(challenge.status, 403);
});

test("mode Hard : une partie en cours bloque le mode normal", async () => {
  const { token } = await api.newPlayer();
  const hardSecret = daily.getTodaySecret("hard").element.nom;
  const normalSecret = daily.getTodaySecret("normal").element.nom;
  await api.request("POST", "/api/game/guess", { token, body: { mode: "hard", guess: wrongGuessFor(hardSecret) } });

  const state = await api.request("GET", "/api/game?mode=normal", { token });
  assert.equal(state.data.lockedBy, "hard");
  const guess = await api.request("POST", "/api/game/guess", { token, body: { mode: "normal", guess: wrongGuessFor(normalSecret) } });
  assert.equal(guess.status, 409);
  assert.equal(guess.data.details.lockedBy, "hard");
  const hint = await api.request("POST", "/api/game/hint", { token, body: { mode: "normal", type: "opposite" } });
  assert.equal(hint.status, 409);

  await api.request("POST", "/api/game/forfeit", { token, body: { mode: "hard" } });
  const hardStats = await api.request("GET", "/api/stats/today?mode=hard");
  assert.ok(hardStats.data.winRate < 100, "un abandon fait baisser le taux de victoire");
  const after = await api.request("GET", "/api/game?mode=normal", { token });
  assert.equal(after.data.lockedBy, null);
  const ok = await api.request("POST", "/api/game/guess", { token, body: { mode: "normal", guess: wrongGuessFor(normalSecret) } });
  assert.equal(ok.status, 200);
});

test("reports : import v1, doublons, création et votes", async () => {
  const { token } = await api.newPlayer();

  const list = await api.request("GET", "/api/reports", { token });
  const old = list.data.reports.find((r) => r.id === "BUG-OLD1");
  assert.equal(old.status, "working");
  assert.equal(old.score, 2);

  const similar = await api.request("POST", "/api/reports/similar", {
    body: { elementName: "spring", description: "spring has the wrong colour" }
  });
  assert.equal(similar.data[0].id, "BUG-OLD1");

  const tooLong = await api.request("POST", "/api/reports", { body: { description: "x".repeat(1001) } });
  assert.equal(tooLong.status, 400);

  const created = await api.request("POST", "/api/reports", {
    body: { elementName: "spring", bugType: "Technical Bug", description: "<img src=x onerror=alert(1)>" }
  });
  assert.equal(created.status, 201);
  assert.match(created.data.id, /^BUG-[0-9A-F]{6}$/);

  const up = await api.request("POST", `/api/reports/${created.data.id}/vote`, { token, body: { isUp: true } });
  assert.equal(up.data.score, 1);
  assert.equal(up.data.userVote, 1);
  const cancel = await api.request("POST", `/api/reports/${created.data.id}/vote`, { token, body: { isUp: true } });
  assert.equal(cancel.data.score, 0);
  const down = await api.request("POST", `/api/reports/${created.data.id}/vote`, { token, body: { isUp: false } });
  assert.equal(down.data.score, -1);
});

test("reports spoiler : élément masqué tant qu'il est le mot du jour", async () => {
  const { token } = await api.newPlayer();
  const secret = daily.getTodaySecret("normal").element.nom;
  const created = await api.request("POST", "/api/reports", {
    token,
    body: { elementName: secret, description: "Spoiler about the answer", isSpoiler: true }
  });
  const general = await api.request("POST", "/api/reports", {
    body: { description: "General spoiler posted today", isSpoiler: true }
  });

  const find = async (id) => (await api.request("GET", "/api/reports", { token })).data.reports.find((r) => r.id === id);
  const hidden = await find(created.data.id);
  assert.equal(hidden.isSpoiler, true);
  assert.equal(hidden.elementName, null);
  assert.equal(hidden.elementId, null);
  assert.equal((await find(general.data.id)).isSpoiler, true);

  // La recherche de doublons ne doit pas trahir la réponse par l'élément
  const similar = await api.request("POST", "/api/reports/similar", { body: { elementName: secret, description: "" } });
  assert.ok(similar.data.every((r) => r.id !== created.data.id));

  const vote = await api.request("POST", `/api/reports/${created.data.id}/vote`, { token, body: { isUp: true } });
  assert.equal(vote.data.elementName, null);

  // Le mot du jour change : le spoiler est levé
  daily.setSecret("normal", elementsRepo.findByName(wrongGuessFor(secret)));
  const hard = daily.getTodaySecret("hard").element.nom;
  if (hard === secret) daily.setSecret("hard", elementsRepo.findByName(wrongGuessFor(secret, [secret])));
  const revealed = await find(created.data.id);
  assert.equal(revealed.isSpoiler, false);
  assert.equal(revealed.elementName, secret);
});

test("admin : accès par le profil, propriétaire désigné une seule fois", async () => {
  const noToken = await api.request("GET", "/api/admin/overview");
  assert.equal(noToken.status, 401);

  const { token } = await api.newPlayer();
  const noRights = await api.request("GET", "/api/admin/overview", { token });
  assert.equal(noRights.status, 403);
  const me = await api.request("GET", "/api/admin/me", { token });
  assert.deepEqual([me.data.role, me.data.quota], ["player", null]);

  const wrong = await api.request("POST", "/api/admin/claim-owner", { token, body: { password: "nope" } });
  assert.equal(wrong.status, 401);

  await ownerHeaders();
  const second = await api.request("POST", "/api/admin/claim-owner", { token, body: { password: "test-admin-password" } });
  assert.equal(second.status, 409);
  const ownerMe = await api.request("GET", "/api/admin/me", { token: owner.token });
  assert.equal(ownerMe.data.role, "owner");
  assert.equal(ownerMe.data.quota.limit, null);
  assert.equal(ownerMe.data.ownerClaimable, false);
});

test("admin : tableau de bord, éditeur et réglages", async () => {
  const headers = await ownerHeaders();

  const overview = await api.request("GET", "/api/admin/overview", { headers });
  assert.ok(overview.data.modes.normal.secret.nom);
  assert.ok(overview.data.modes.hard.stats.players >= 1);
  // Profils : total, enregistrés, actifs sur 30 jours (les profils de ce test viennent d'être vus)
  const { data: counts } = await api.request("GET", "/api/admin/players/counts", { headers });
  assert.equal(counts.total, overview.data.totalPlayers);
  assert.ok(counts.registered <= counts.total && counts.activeRegistered <= counts.active);
  assert.ok(counts.active >= 1);
  assert.equal(counts.activeDays, 30);

  const history = await api.request("GET", "/api/admin/history", { headers });
  assert.equal(history.data.legacy[0].word, "spring");

  const words = await api.request("GET", "/api/admin/words", { headers });
  assert.ok(words.data.find((w) => w.name === "spring").legacyWins >= 12);

  const set = await api.request("POST", "/api/admin/secret", { headers, body: { mode: "hard", action: "set", elementName: "feather" } });
  assert.equal(set.data.nom, "feather");

  const { data: { elements } } = await api.request("GET", "/api/admin/elements", { headers });
  const spring = elements.find((e) => e.nom === "spring");
  const edited = await api.request("PATCH", `/api/admin/elements/${spring.id}`, {
    headers,
    body: { couleur: ["brown", "grey"] }
  });
  assert.deepEqual(edited.data.couleur, ["brown", "grey"]);
  assert.equal(edited.data.managedBy, "admin");

  const invalid = await api.request("PATCH", `/api/admin/elements/${spring.id}`, { headers, body: { couleur: ["plaid"] } });
  assert.equal(invalid.status, 400);

  const exported = await api.request("GET", "/api/admin/export/db.json", { headers });
  assert.deepEqual(exported.data.spring.couleur, ["brown", "grey"]);

  const settings = await api.request("PUT", "/api/admin/settings", { headers, body: { repeatDelayDays: 0 } });
  assert.equal(settings.data.repeatDelayDays, 0);
});

test("admin : les règles du mode Hard sont réglables et appliquées", async () => {
  const headers = await ownerHeaders();

  const invalid = await api.request("PUT", "/api/admin/settings", { headers, body: { modes: { hard: { maxHints: 9 } } } });
  assert.equal(invalid.status, 400);
  const notAdjustable = await api.request("PUT", "/api/admin/settings", { headers, body: { modes: { normal: { maxTries: 3 } } } });
  assert.equal(notAdjustable.status, 400);
  // Tout ou rien : une requête refusée ne garde aucune de ses valeurs
  const before = (await api.request("GET", "/api/admin/settings", { headers })).data.repeatDelayDays;
  const mixed = await api.request("PUT", "/api/admin/settings", { headers, body: { repeatDelayDays: before + 1, modes: { hard: { maxHints: 9 } } } });
  assert.equal(mixed.status, 400);
  assert.equal((await api.request("GET", "/api/admin/settings", { headers })).data.repeatDelayDays, before);

  const saved = await api.request("PUT", "/api/admin/settings", {
    headers,
    body: { modes: { hard: { maxHints: 2, maxTries: 0, timeLimitSeconds: 600, suggestionMinChars: 5 } } }
  });
  assert.deepEqual(
    [saved.data.modes.hard.maxHints, saved.data.modes.hard.maxTries, saved.data.modes.hard.timeLimitSeconds],
    [2, null, 600]
  );

  const publicRules = await api.request("GET", "/api/modes");
  assert.equal(publicRules.data.hard.suggestionMinChars, 5);

  const { token } = await api.newPlayer();
  const state = await api.request("GET", "/api/game?mode=hard", { token });
  assert.equal(state.data.rules.maxHints, 2);
  assert.equal(state.data.triesLeft, null);
  const first = await api.request("POST", "/api/game/hint", { token, body: { mode: "hard", type: "opposite" } });
  const second = await api.request("POST", "/api/game/hint", { token, body: { mode: "hard", type: "secret_info" } });
  assert.equal(first.status, 200);
  assert.equal(second.status, 200);

  // Retour aux valeurs par défaut pour les autres tests
  await api.request("PUT", "/api/admin/settings", {
    headers,
    body: { modes: { hard: { maxHints: 1, maxTries: 8, timeLimitSeconds: 300, suggestionMinChars: 4 } } }
  });
});

test("profil : tag Discord facultatif, validé et privé", async () => {
  const { token } = await api.newPlayer();
  const bad = await api.request("PATCH", "/api/players/me", { token, body: { discordTag: "no spaces allowed" } });
  assert.equal(bad.status, 400);

  const ok = await api.request("PATCH", "/api/players/me", { token, body: { discordTag: "@Madeline_Climbs" } });
  assert.equal(ok.data.player.discordTag, "madeline_climbs");
  const legacy = await api.request("PATCH", "/api/players/me", { token, body: { discordTag: "Madeline#1234" } });
  assert.equal(legacy.data.player.discordTag, "Madeline#1234");

  const unchanged = await api.request("PATCH", "/api/players/me", { token, body: { name: "Tag Keeper" } });
  assert.equal(unchanged.data.player.discordTag, "Madeline#1234");
  const cleared = await api.request("PATCH", "/api/players/me", { token, body: { discordTag: "" } });
  assert.equal(cleared.data.player.discordTag, null);
});

test("admin : auteur des reports, tri, suppression et purge des reports clos", async () => {
  const headers = await ownerHeaders();

  const { token } = await api.newPlayer();
  await api.request("PATCH", "/api/players/me", { token, body: { name: "Reporter", discordTag: "reporter_one" } });
  const mine = await api.request("POST", "/api/reports", { token, body: { description: "Report with an author" } });
  const anonymous = await api.request("POST", "/api/reports", { body: { description: "Report without author" } });

  // L'auteur n'apparaît jamais côté joueurs
  const publicList = await api.request("GET", "/api/reports");
  const publicMine = publicList.data.reports.find((r) => r.id === mine.data.id);
  assert.equal(publicMine.reporter, undefined);
  assert.equal(JSON.stringify(publicList.data).includes("reporter_one"), false);

  const adminList = await api.request("GET", "/api/admin/reports", { headers });
  const adminMine = adminList.data.reports.find((r) => r.id === mine.data.id);
  assert.deepEqual([adminMine.reporter.name, adminMine.reporter.discordTag], ["Reporter", "reporter_one"]);
  assert.equal(adminList.data.reports.find((r) => r.id === anonymous.data.id).reporter, null);

  const deleted = await api.request("DELETE", `/api/admin/reports/${anonymous.data.id}`, { headers });
  assert.equal(deleted.status, 204);
  const missing = await api.request("DELETE", `/api/admin/reports/${anonymous.data.id}`, { headers });
  assert.equal(missing.status, 404);

  await api.request("PATCH", `/api/admin/reports/${mine.data.id}`, { headers, body: { status: "fixed" } });
  const purge = await api.request("POST", "/api/admin/reports/purge-closed", { headers });
  assert.ok(purge.data.deleted >= 1);
  const after = await api.request("GET", "/api/admin/reports", { headers });
  assert.ok(after.data.reports.every((r) => ["new", "working"].includes(r.status)));
});

test("reports : réponse publique visible par tous, proposée pendant la saisie, gardée à la purge", async () => {
  const headers = await ownerHeaders();
  const reportsService = require("../src/services/reports");
  const author = await api.newPlayer();
  const report = reportsService.create({ elementName: "spring", bugType: "Wrong element data", description: "golden berry should be in this chapter" }, author.player);

  // Réponse privée + publique d'un coup, depuis la fenêtre Reply
  const tooLong = await api.request("POST", `/api/admin/reports/${report.id}/reply`, { headers, body: { title: "Hi", body: "x".repeat(1001), isPublic: true } });
  assert.equal(tooLong.status, 400);
  const replied = await api.request("POST", `/api/admin/reports/${report.id}/reply`, {
    headers,
    body: { title: "About it", body: "It only counts where you can collect it.", isPublic: true }
  });
  assert.equal(replied.status, 201);
  assert.equal(replied.data.report.publicAnswer, "It only counts where you can collect it.");
  await api.request("PATCH", `/api/admin/reports/${report.id}`, { headers, body: { status: "wrong" } });

  // Fermé, mais visible dans « Answered », sans son auteur
  const list = (await api.request("GET", "/api/reports")).data;
  assert.ok(!list.reports.some((r) => r.id === report.id));
  const shown = list.answered.find((r) => r.id === report.id);
  assert.equal(shown.publicAnswer, "It only counts where you can collect it.");
  assert.equal(shown.reporter, undefined);

  // Proposé pendant qu'un autre joueur écrit le même report
  const similar = await api.request("POST", "/api/reports/similar", { body: { elementName: "spring", description: "golden berry missing" } });
  assert.ok(similar.data.some((r) => r.id === report.id && r.publicAnswer));

  // La purge des reports fermés garde ceux qui ont une réponse publique
  await api.request("POST", "/api/admin/reports/purge-closed", { headers });
  assert.ok((await api.request("GET", "/api/admin/reports", { headers })).data.reports.some((r) => r.id === report.id));

  // Modifiée puis retirée depuis le triage
  const edited = await api.request("PUT", `/api/admin/reports/${report.id}/answer`, { headers, body: { answer: "  Edited answer  " } });
  assert.equal(edited.data.publicAnswer, "Edited answer");
  const removed = await api.request("PUT", `/api/admin/reports/${report.id}/answer`, { headers, body: { answer: "" } });
  assert.equal(removed.data.publicAnswer, null);
  assert.ok(!(await api.request("GET", "/api/reports")).data.answered.some((r) => r.id === report.id));
  assert.equal((await api.request("PUT", "/api/admin/reports/BUG-NOPE/answer", { headers, body: { answer: "x" } })).status, 404);
  const player = await api.newPlayer();
  assert.equal((await api.request("PUT", `/api/admin/reports/${report.id}/answer`, { token: player.token, body: { answer: "hack" } })).status, 403);
});

test("rôles : le propriétaire gère l'équipe, l'administrateur a un quota", async () => {
  const headers = await ownerHeaders();
  const helper = await api.newPlayer();
  const adminHeaders = { "X-Player-Token": helper.token };

  const unknown = await api.request("POST", "/api/admin/team", { headers, body: { playerId: "nobody" } });
  assert.equal(unknown.status, 404);
  const granted = await api.request("POST", "/api/admin/team", { headers, body: { playerId: helper.player.id } });
  assert.equal(granted.data.role, "administrator");

  // L'administrateur consulte, mais ne gère pas l'équipe
  assert.equal((await api.request("GET", "/api/admin/overview", { headers: adminHeaders })).status, 200);
  assert.equal((await api.request("GET", "/api/admin/team", { headers: adminHeaders })).status, 403);
  const selfGrant = await api.request("POST", "/api/admin/team", { headers: adminHeaders, body: { playerId: helper.player.id } });
  assert.equal(selfGrant.status, 403);
  const limitChange = await api.request("PUT", "/api/admin/settings", { headers: adminHeaders, body: { adminDailyLimit: 999 } });
  assert.equal(limitChange.status, 403);

  // Quota de 2 modifications : une requête refusée ne compte pas
  await api.request("PUT", "/api/admin/settings", { headers, body: { adminDailyLimit: 2 } });
  const report = await api.request("POST", "/api/reports", { body: { description: "Quota test report" } });
  const statusOf = (status) =>
    api.request("PATCH", `/api/admin/reports/${report.data.id}`, { headers: adminHeaders, body: { status } });
  assert.equal((await statusOf("not-a-status")).status, 400);
  assert.equal((await statusOf("working")).status, 200);
  assert.equal((await statusOf("new")).status, 200);
  const blocked = await statusOf("working");
  assert.equal(blocked.status, 429);
  const quota = await api.request("GET", "/api/admin/me", { headers: adminHeaders });
  assert.deepEqual([quota.data.quota.used, quota.data.quota.remaining], [2, 0]);

  // Le propriétaire n'a pas de limite
  assert.equal((await api.request("PATCH", `/api/admin/reports/${report.data.id}`, { headers, body: { status: "fixed" } })).status, 200);

  const audit = await api.request("GET", "/api/admin/audit", { headers });
  const actions = audit.data.map((a) => a.action);
  assert.ok(actions.includes("grant_admin") && actions.includes("report_status") && actions.includes("claim_owner"));

  const revoked = await api.request("DELETE", `/api/admin/team/${helper.player.id}`, { headers });
  assert.equal(revoked.data.role, "player");
  assert.equal((await api.request("GET", "/api/admin/overview", { headers: adminHeaders })).status, 403);
});

test("/passcode : nouveau code pour les profils au tag Discord de l'utilisateur", async () => {
  const players = require("../src/services/players");
  const lost = await api.newPlayer();
  await api.request("PATCH", "/api/players/me", { token: lost.token, body: { discordTag: "lost_climber" } });

  assert.deepEqual(players.findByDiscordUser({ id: "111", username: "someone_else", discriminator: "0" }), []);
  const [match] = players.findByDiscordUser({ id: "111", username: "Lost_Climber", discriminator: "0" });
  assert.equal(match.id, lost.player.id);
  assert.equal(match.discordId, undefined, "l'identifiant Discord ne sort pas du service");

  // Le profil est maintenant lié au compte 111 : un autre compte qui reprend
  // le pseudo libéré ne reçoit rien
  assert.deepEqual(players.findByDiscordUser({ id: "222", username: "lost_climber", discriminator: "0" }), []);
  assert.equal(players.findByDiscordUser({ id: "111", username: "lost_climber", discriminator: "0" }).length, 1);
  // Pseudo changé dans le profil : le lien est oublié, le prochain compte le reprend
  await api.request("PATCH", "/api/players/me", { token: lost.token, body: { discordTag: "lost_climber2" } });
  assert.equal(players.findByDiscordUser({ id: "333", username: "lost_climber2", discriminator: "0" }).length, 1);
  // Même pseudo renvoyé tel quel (autre champ modifié) : le lien reste
  await api.request("PATCH", "/api/players/me", { token: lost.token, body: { name: "Lost again", discordTag: "lost_climber2" } });
  assert.deepEqual(players.findByDiscordUser({ id: "444", username: "lost_climber2", discriminator: "0" }), []);

  const newCode = players.resetToken(match.id);
  assert.equal((await api.request("GET", "/api/players/me", { token: lost.token })).status, 401, "l'ancien code ne marche plus");
  const restored = await api.request("GET", "/api/players/me", { token: newCode });
  assert.equal(restored.data.player.id, lost.player.id);
});

test("RGPD : profils anonymes inactifs depuis 6 mois supprimés et comptés ; export des données", async () => {
  const players = require("../src/services/players");
  const idle = await api.newPlayer();
  await api.request("POST", "/api/game/forfeit", { token: idle.token, body: { mode: "normal" } });
  const saved = await api.newPlayer();
  await api.request("PATCH", "/api/players/me", { token: saved.token, body: { name: "Kept Climber" } });
  const old = new Date(Date.now() - 200 * 86400000).toISOString();
  db.prepare("UPDATE players SET last_seen_at = ? WHERE id IN (?, ?)").run(old, idle.player.id, saved.player.id);

  const before = players.purgedCount();
  assert.ok(players.purgeStaleAnonymous() >= 1);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM players WHERE id = ?").get(idle.player.id).n, 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM games WHERE player_id = ?").get(idle.player.id).n, 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM players WHERE id = ?").get(saved.player.id).n, 1, "un profil enregistré reste");
  assert.ok(players.purgedCount() > before);
  const counts = await api.request("GET", "/api/admin/players/counts", { headers: await ownerHeaders() });
  assert.equal(counts.data.purged, players.purgedCount());

  // Export : profil et parties, sans le jeton
  await api.request("POST", "/api/game/forfeit", { token: saved.token, body: { mode: "normal" } });
  const exported = await api.request("GET", "/api/players/me/export", { token: saved.token });
  assert.equal(exported.status, 200);
  assert.equal(exported.data.profile.id, saved.player.id);
  assert.equal(exported.data.celestedle.games.length, 1);
  assert.ok(!JSON.stringify(exported.data).includes(saved.token));
  assert.ok(!("tokenHash" in exported.data.profile) && !("token_hash" in exported.data.profile));
  assert.equal((await api.request("GET", "/api/players/me/export")).status, 401);
});

test("suppression : par le joueur, ou par le propriétaire seulement", async () => {
  const headers = await ownerHeaders();

  // Le joueur supprime son profil : parties et votes partent, ses reports restent
  const leaving = await api.newPlayer();
  await api.request("POST", "/api/game/forfeit", { token: leaving.token, body: { mode: "normal" } });
  const report = await api.request("POST", "/api/reports", { token: leaving.token, body: { description: "Report from a leaving player" } });
  await api.request("POST", `/api/reports/${report.data.id}/vote`, { token: leaving.token, body: { isUp: true } });
  assert.equal((await api.request("DELETE", "/api/players/me", { token: leaving.token })).status, 204);
  assert.equal((await api.request("GET", "/api/players/me", { token: leaving.token })).status, 401);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM games WHERE player_id = ?").get(leaving.player.id).n, 0);
  const kept = (await api.request("GET", "/api/admin/reports", { headers })).data.reports.find((r) => r.id === report.data.id);
  assert.equal(kept.reporter, null);
  assert.equal(kept.score, 0);

  // Le propriétaire ne peut pas supprimer son propre profil
  assert.equal((await api.request("DELETE", "/api/players/me", { headers })).status, 409);

  // Recherche par tag Discord, puis suppression réservée au propriétaire
  const target = await api.newPlayer();
  await api.request("PATCH", "/api/players/me", { token: target.token, body: { discordTag: "to_delete" } });
  const found = await api.request("GET", "/api/admin/players?q=to_delete", { headers });
  assert.equal(found.data[0].id, target.player.id);

  // Sans recherche : tous les profils enregistrés, sans limite ; les anonymes avec all=1
  const anonymous = await api.newPlayer();
  const registered = (await api.request("GET", "/api/admin/players?q=", { headers })).data;
  assert.ok(registered.some((p) => p.id === target.player.id));
  assert.ok(registered.every((p) => !p.isAnonymous));
  const everyone = (await api.request("GET", "/api/admin/players?q=&all=1", { headers })).data;
  assert.ok(everyone.some((p) => p.id === anonymous.player.id));
  assert.ok(everyone.length > registered.length);
  assert.equal((await api.request("GET", `/api/admin/players?q=${anonymous.player.id}`, { headers })).data[0].id, anonymous.player.id, "la recherche trouve aussi les anonymes");

  const helper = await api.newPlayer();
  await api.request("POST", "/api/admin/team", { headers, body: { playerId: helper.player.id } });
  const byAdmin = await api.request("DELETE", `/api/admin/players/${target.player.id}`, { headers: { "X-Player-Token": helper.token } });
  assert.equal(byAdmin.status, 403);

  assert.equal((await api.request("DELETE", `/api/admin/players/${target.player.id}`, { headers })).status, 204);
  assert.equal((await api.request("GET", "/api/players/me", { token: target.token })).status, 401);
  const audit = await api.request("GET", "/api/admin/audit", { headers });
  assert.ok(audit.data.some((a) => a.action === "delete_player"));
});

test("sprites : image de l'élément, ou image par défaut", async () => {
  const sprite = await api.request("GET", "/sprite/summit%20gems");
  assert.equal(sprite.headers.get("content-type"), "image/png");
  const missing = await api.request("GET", "/sprite/nothing");
  assert.equal(missing.status, 200);
  assert.match(missing.headers.get("content-type"), /svg/);
});

test("CORS : domaines Celestedle acceptés, autres refusés", async () => {
  const ok = await api.request("GET", "/api/version", { headers: { Origin: "https://celestedle-beta.vercel.app" } });
  assert.equal(ok.headers.get("access-control-allow-origin"), "https://celestedle-beta.vercel.app");
  const ko = await api.request("GET", "/api/version", { headers: { Origin: "https://evil.vercel.app" } });
  assert.equal(ko.headers.get("access-control-allow-origin"), null);
});

test("sprites : image envoyée depuis l'admin, servie puis remplacée", async () => {
  const headers = await ownerHeaders();
  const fs = require("fs");
  const sprites = require("../src/services/sprites");
  const created = await api.request("POST", "/api/admin/elements", {
    headers,
    body: { name: "upload test", type: "mechanics", shape: "square", lieu: ["core"], couleur: ["red"] }
  });
  assert.equal(created.status, 201, JSON.stringify(created.data));

  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from("fake image data")]);
  const send = (body, extra = headers) =>
    fetch(`${api.base}/api/admin/elements/${created.data.id}/sprite`, {
      method: "POST",
      headers: { ...extra, "Content-Type": "image/png" },
      body
    });

  const notImage = await send(Buffer.from("<svg onload=alert(1)>"));
  assert.equal(notImage.status, 400, "seuls PNG, GIF, JPEG et WebP sont acceptés, d'après leur contenu");

  const { token } = await api.newPlayer();
  assert.equal((await send(png, { "X-Player-Token": token })).status, 403);

  const uploaded = await send(png);
  assert.equal(uploaded.status, 200);
  const element = await uploaded.json();
  assert.match(element.sprite, /^uploads\/upload-test-[0-9a-f]{8}\.png$/);

  const served = await fetch(`${api.base}/sprite/upload%20test`);
  assert.deepEqual(Buffer.from(await served.arrayBuffer()), png);

  // Le chemin uploads/ reste accepté quand on réenregistre le formulaire
  const resaved = await api.request("PATCH", `/api/admin/elements/${created.data.id}`, { headers, body: { sprite: element.sprite } });
  assert.equal(resaved.status, 200);

  // Remplacée par un fichier du dépôt : l'ancienne image est supprimée
  const file = sprites.uploadFile(element.sprite);
  assert.ok(fs.existsSync(file));
  await api.request("PATCH", `/api/admin/elements/${created.data.id}`, { headers, body: { sprite: "assets/entities/spring.png" } });
  assert.ok(!fs.existsSync(file));

  assert.equal(sprites.uploadFile("uploads/../../etc/passwd"), null);
});

test("mot changé pendant la partie : essai, indice et abandon refusés avec le nouveau mot à charger", async () => {
  const headers = await ownerHeaders();
  const { token } = await api.newPlayer();
  const before = (await api.request("GET", "/api/game?mode=normal", { token })).data;
  assert.ok(before.wordId);

  const changed = await api.request("POST", "/api/admin/secret", { headers, body: { mode: "normal", action: "set", elementName: "kevin" } });
  assert.equal(changed.status, 200, JSON.stringify(changed.data));

  const wordId = before.wordId;
  for (const [path, body] of [
    ["/api/game/guess", { mode: "normal", guess: "theo", wordId }],
    ["/api/game/hint", { mode: "normal", type: "opposite", wordId }],
    ["/api/game/forfeit", { mode: "normal", wordId }]
  ]) {
    const res = await api.request("POST", path, { token, body });
    assert.equal(res.status, 409, path);
    assert.equal(res.data.details.wordChanged, true, path);
  }
  const after = (await api.request("GET", "/api/game?mode=normal", { token })).data;
  assert.equal(after.status, "playing", "aucune action n'a touché le nouveau mot");
  assert.equal(after.tries, 0);
  const ok = await api.request("POST", "/api/game/guess", { token, body: { mode: "normal", guess: "theo", wordId: after.wordId } });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
});

test("indice info : compte en normal, bonus en plus de l'indice en Hard", async () => {
  const { token } = await api.newPlayer();
  const hint = (mode, type, choice) => api.request("POST", "/api/game/hint", { token, body: { mode, type, choice } });

  const normal = await hint("normal", "info", "red booster");
  assert.equal(normal.status, 200);
  assert.equal(normal.data.hints[0].type, "info");
  assert.equal(normal.data.hints[0].element, "red booster");
  assert.deepEqual(normal.data.rules.bonusHints, []);

  const unknown = await hint("hard", "info", "nope");
  assert.equal(unknown.status, 400);
  assert.equal((await hint("hard", "opposite")).status, 200);
  const bonus = await hint("hard", "info", "red booster");
  assert.equal(bonus.status, 200);
  assert.equal(bonus.data.hints.length, 2);
  assert.equal((await hint("hard", "info", "red booster")).status, 409);
  const third = await hint("hard", "secret_info");
  assert.equal(third.status, 409);
  assert.match(third.data.error, /No hints left/);
});

test("classements : en Celestedle, un indice compte comme un essai", async () => {
  const { token, player } = await api.newPlayer();
  await api.request("PATCH", "/api/players/me", { token, body: { name: "Hinted Theo" } });
  const secret = daily.getTodaySecret("normal").element.nom;
  await api.request("POST", "/api/game/guess", { token, body: { mode: "normal", guess: wrongGuessFor(secret) } });
  const hint = await api.request("POST", "/api/game/hint", { token, body: { mode: "normal", type: "opposite" } });
  assert.equal(hint.status, 200, JSON.stringify(hint.data));
  await api.request("POST", "/api/game/guess", { token, body: { mode: "normal", guess: secret } });

  const board = await api.request("GET", "/api/leaderboard?period=daily&mode=normal", { token });
  const me = board.data.top.find((e) => e.player.id === player.id);
  assert.equal(me.tries, 2);
  assert.equal(me.hints, 1);
  // Classé comme 3 essais : derrière toute victoire en 2 essais sans indice
  const twoTries = board.data.top.filter((e) => e.tries + e.hints === 2);
  assert.ok(twoTries.every((e) => e.rank < me.rank));
});

test("admin : insights (openers, mots les plus essayés, heures)", async () => {
  const headers = await ownerHeaders();
  const { token } = await api.newPlayer();
  const secret = daily.getTodaySecret("normal").element.nom;
  const opener = wrongGuessFor(secret);
  await api.request("POST", "/api/game/guess", { token, body: { mode: "normal", guess: opener } });
  await api.request("POST", "/api/game/guess", { token, body: { mode: "normal", guess: secret } });

  const res = await api.request("GET", "/api/admin/insights?days=7", { headers });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.ok(res.data.openers.normal.some((o) => o.name === opener.toLowerCase() || o.name === opener));
  assert.ok(res.data.mostGuessed.length > 0);
  assert.equal(res.data.hours.length, 24);
  assert.ok(res.data.days[0].players >= 1);
  assert.equal((await api.request("GET", "/api/admin/insights")).status, 401);
});

test("techs : mode retiré, ses parties passées comptent encore", async () => {
  const { token, player } = await api.newPlayer();
  const before = (await api.request("GET", "/api/players/me/achievements", { token })).data.climb.berries;
  // Une victoire jouée du temps des techs
  const at = new Date().toISOString();
  db.prepare("INSERT INTO tech_games (date, mode, player_id, status, secret_version, started_at, finished_at) VALUES ('2026-01-05', 'tech', ?, 'won', 1, ?, ?)").run(player.id, at, at);
  const after = (await api.request("GET", "/api/players/me/achievements", { token })).data.climb.berries;
  assert.equal(after, before + 1);

  assert.equal((await api.request("GET", "/api/techs/game", { token })).status, 404);
  assert.equal((await api.request("GET", "/api/leaderboard?period=daily&mode=tech", { token })).status, 400);
  // L'ancienne page renvoie au choix des jeux
  assert.match((await api.request("GET", "/techs.html")).data, /location\.replace\("index\.html#modes"\)/);
});

test("fiche publique d'un joueur : cachée tant que le profil est anonyme ou caché", async () => {
  const { token, player } = await api.newPlayer();
  assert.equal((await api.request("GET", `/api/players/${player.id}/card`)).status, 404);

  await api.request("PATCH", "/api/players/me", { token, body: { name: "Card Holder" } });
  const card = await api.request("GET", `/api/players/${player.id}/card`);
  assert.equal(card.status, 200);
  assert.equal(card.data.player.name, "Card Holder");
  assert.equal(card.data.wins, 0);
  assert.deepEqual(card.data.stamps, []);
  assert.equal(card.data.player.token, undefined);

  assert.equal(card.data.chapter, 0);

  await api.request("PATCH", "/api/players/me", { token, body: { isHidden: true } });
  assert.equal((await api.request("GET", `/api/players/${player.id}/card`)).status, 404);
  assert.equal((await api.request("GET", "/api/players/nobody/card")).status, 404);
});

test("profil : les portraits et couleurs des chapitres restent verrouillés avant d'y arriver", async () => {
  const { token } = await api.newPlayer();
  const options = await api.request("GET", "/api/players/options");
  assert.equal(options.data.rewards[0].chapter, 1);
  const { avatars: [avatar], color } = options.data.rewards[0];
  assert.equal((await api.request("PATCH", "/api/players/me", { token, body: { avatar } })).status, 400);
  assert.equal((await api.request("PATCH", "/api/players/me", { token, body: { color } })).status, 400);

  // Une victoire : chapitre 1, son portrait et sa couleur se débloquent
  await api.request("POST", "/api/game/guess", { token, body: { mode: "normal", guess: daily.getTodaySecret("normal").element.nom } });
  const saved = await api.request("PATCH", "/api/players/me", { token, body: { avatar, color } });
  assert.equal(saved.status, 200, JSON.stringify(saved.data));
  assert.equal(saved.data.player.avatar, avatar);
  const locked = options.data.rewards[1].avatars[0];
  assert.equal((await api.request("PATCH", "/api/players/me", { token, body: { avatar: locked } })).status, 400);
});

test("pages : /admin mène à l'administration", async () => {
  const res = await fetch(`${api.base}/admin`, { redirect: "manual" });
  assert.equal(res.status, 302);
  assert.equal(res.headers.get("location"), "/admin.html");
});

test("pages : l'image d'aperçu de lien suit l'adresse demandée", async () => {
  for (const page of ["/", "/celestedle.html"]) {
    const res = await api.request("GET", page, { headers: { Host: "example.test" } });
    assert.equal(res.status, 200);
    assert.match(res.data, /<meta property="og:image" content="http:\/\/[^"]+\/assets\/og\.png" \/>/);
  }
  // L'accueil est le menu ; l'ancienne adresse du menu y renvoie
  assert.match((await api.request("GET", "/")).data, /id="journal-wrap"|data-screen="title"/);
  assert.match((await api.request("GET", "/menu.html")).data, /location\.replace\("index\.html"/);
});
