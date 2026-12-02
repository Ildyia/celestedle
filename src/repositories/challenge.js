const db = require("../db");

// Daily Challenge : jour (variante et ordre des éléments), parties, essais
const stmts = {
  day: db.prepare("SELECT * FROM challenge_days WHERE date = ?"),
  insertDay: db.prepare(`
    INSERT OR IGNORE INTO challenge_days (date, variant, element_ids, rounds, created_at)
    VALUES (@date, @variant, @elementIds, @rounds, @now)
  `),
  firstDay: db.prepare("SELECT MIN(date) AS date FROM challenge_days"),

  game: db.prepare("SELECT * FROM challenge_summaries WHERE date = ? AND player_id = ?"),
  gameById: db.prepare("SELECT * FROM challenge_summaries WHERE id = ?"),
  insertGame: db.prepare(`
    INSERT INTO challenge_games (date, player_id, variant, version, started_at)
    VALUES (@date, @playerId, @variant, @version, @startedAt)
  `),
  guesses: db.prepare(`
    SELECT position, item, element_id AS elementId, correct, inconsistent, answer, created_at AS createdAt
    FROM challenge_guesses WHERE game_id = ? ORDER BY position
  `),
  addGuess: db.prepare(`
    INSERT INTO challenge_guesses (game_id, position, item, element_id, correct, inconsistent, answer, created_at)
    VALUES (@gameId, (SELECT COUNT(*) FROM challenge_guesses WHERE game_id = @gameId), @item, @elementId, @correct, @inconsistent, @answer, @at)
  `),
  finish: db.prepare(`
    UPDATE challenge_games SET status = @status, finished_at = @finishedAt
    WHERE id = @id AND status = 'playing'
  `),

  // Classement du jour : victoires des joueurs visibles, au coût puis au temps
  board: db.prepare(`
    SELECT p.id, p.name, p.avatar, p.color, s.found, s.tries, s.seconds,
           ROW_NUMBER() OVER (ORDER BY s.cost, s.seconds, s.finished_at) AS rank
    FROM challenge_summaries s JOIN players p ON p.id = s.player_id
    WHERE s.date = ? AND s.status = 'won' AND p.is_hidden = 0 AND p.is_anonymous = 0
    ORDER BY rank LIMIT 50
  `),
  dayStats: db.prepare(`
    SELECT COUNT(*) AS finished,
           COALESCE(SUM(status = 'won'), 0) AS wins,
           ROUND(AVG(found), 1) AS avgFound,
           MAX(found) AS bestFound
    FROM challenge_summaries WHERE date = ? AND status <> 'playing'
  `),
  playerGames: db.prepare(`
    SELECT date, variant, status, found, tries, seconds, finished_at AS finishedAt
    FROM challenge_summaries WHERE player_id = ? AND status <> 'playing' ORDER BY date
  `)
};

function findDay(date) {
  const row = stmts.day.get(date);
  return row ? { ...row, elementIds: JSON.parse(row.element_ids), rounds: row.rounds ? JSON.parse(row.rounds) : null } : null;
}

// INSERT OR IGNORE : deux requêtes simultanées lisent le même jour
function createDayIfMissing(date, variant, elementIds, now, rounds = null) {
  stmts.insertDay.run({ date, variant, elementIds: JSON.stringify(elementIds), rounds: rounds ? JSON.stringify(rounds) : null, now });
  return findDay(date);
}

function firstDay() {
  return stmts.firstDay.get().date ?? null;
}

function findGame(date, playerId) {
  return stmts.game.get(date, playerId) ?? null;
}

function findGameById(id) {
  return stmts.gameById.get(id) ?? null;
}

function createGame({ date, playerId, variant, version, startedAt }) {
  return findGameById(stmts.insertGame.run({ date, playerId, variant, version, startedAt }).lastInsertRowid);
}

function guesses(gameId) {
  return stmts.guesses
    .all(gameId)
    .map((g) => ({ ...g, correct: g.correct === 1, inconsistent: g.inconsistent === 1, answer: g.answer ? JSON.parse(g.answer) : null }));
}

function addGuess(gameId, { item, elementId, correct = false, inconsistent = false, answer = null }, at) {
  stmts.addGuess.run({
    gameId,
    item,
    elementId,
    correct: correct ? 1 : 0,
    inconsistent: inconsistent ? 1 : 0,
    answer: answer ? JSON.stringify(answer) : null,
    at
  });
}

function finish(id, status, finishedAt) {
  stmts.finish.run({ id, status, finishedAt });
}

function dailyBoard(date) {
  return stmts.board.all(date);
}

function dayStats(date) {
  return stmts.dayStats.get(date);
}

function playerGames(playerId) {
  return stmts.playerGames.all(playerId);
}

module.exports = {
  findDay,
  createDayIfMissing,
  firstDay,
  findGame,
  findGameById,
  createGame,
  guesses,
  addGuess,
  finish,
  dailyBoard,
  dayStats,
  playerGames
};
