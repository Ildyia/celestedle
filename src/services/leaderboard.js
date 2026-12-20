const statsRepo = require("../repositories/stats");
const { HttpError } = require("../utils/http-error");
const { todayParis, weekStart, addDays } = require("../utils/dates");
const { getMode } = require("./modes");
const ranking = require("./ranking");
const connections = require("./connections");
const staff = require("./staff");
const trophies = require("./trophies");
const challenge = require("./challenge");

const PERIODS = ["daily", "weekly", "global"];
const LIMIT = 50;
// Classements du jour : un par mode ; « cx-… » pour Connections
const CONNECTIONS_BOARDS = { "cx-normal": "normal", "cx-hard": "hard", "cx-custom": "custom" };

// Classements aux points, filtrés par jeu et par difficulté (« all » : tout).
// Les modes (board de ranking.scoreGames) de chaque jeu, par côté ; les techs
// sont une variante de Celestedle. Le Daily Challenge n'a pas de côté.
const GAME_BOARDS = {
  celestedle: { normal: ["normal", "tech"], hard: ["hard", "tech-hard"] },
  connections: { normal: ["cx-normal"], hard: ["cx-hard"], custom: ["cx-custom"] },
  challenge: { all: ["challenge"] }
};
const SIDES = ["all", "normal", "hard", "custom"];

// Les modes retenus par le filtre (null : tous), ou une erreur 400 / 403
function filterBoards(game, side, player) {
  if (game !== "all" && !GAME_BOARDS[game]) throw new HttpError(400, `Unknown game "${game}"`);
  if (!SIDES.includes(side)) throw new HttpError(400, `Unknown difficulty "${side}"`);
  if (game === "challenge" && !staff.canPlay("challenge", player))
    throw new HttpError(403, "The Daily Challenge isn't open yet.");
  if (game === "connections" && !staff.canPlaytest(player)) throw new HttpError(403, "Connections isn't open yet.");
  if (side === "custom" && !staff.canPlayCside(player)) throw new HttpError(403, "The C-Side isn't open yet.");
  if (game === "all" && side === "all") return null;
  const games = game === "all" ? Object.values(GAME_BOARDS) : [GAME_BOARDS[game]];
  // Une difficulté précise : seulement les jeux qui l'ont (pas le Daily Challenge)
  return new Set(games.flatMap((sides) => (side === "all" ? Object.values(sides).flat() : sides[side] ?? [])));
}

function toEntry(row, playerId) {
  return {
    rank: row.rank ?? null,
    player: { id: row.id, name: row.name, avatar: row.avatar, color: row.color },
    isMe: row.id === playerId,
    tries: row.tries ?? null,
    hints: row.hints ?? null,
    seconds: row.seconds ?? null
  };
}

function dailyBoard(board, player) {
  const playerId = player?.id ?? null;
  const today = todayParis();
  const range = { from: today, to: today };
  if (CONNECTIONS_BOARDS[board]) {
    if (!staff.canPlaytest(player)) throw new HttpError(403, "Connections isn't open yet.");
    if (board === "cx-custom" && !staff.canPlayCside(player)) throw new HttpError(403, "The C-Side isn't open yet.");
    const top = connections.leaderboard(playerId, CONNECTIONS_BOARDS[board]);
    return { period: "daily", mode: board, range, top, me: top.find((e) => e.isMe) ?? null, oneShots: [] };
  }
  // Daily Challenge : victoires classées au score de la variante du jour
  if (board === "challenge") {
    if (!staff.canPlay("challenge", player)) throw new HttpError(403, "The Daily Challenge isn't open yet.");
    const top = challenge.leaderboard(playerId);
    return { period: "daily", mode: board, variant: challenge.getDay().variant, range, top, me: top.find((e) => e.isMe) ?? null, oneShots: [] };
  }
  const mode = getMode(board);
  const entries = statsRepo.dailyLeaderboard(today, mode.id, playerId).map((row) => toEntry(row, playerId));
  return {
    period: "daily",
    mode: mode.id,
    range,
    top: entries.filter((e) => e.rank <= LIMIT),
    me: entries.find((e) => e.isMe) ?? null,
    // Victoires au premier essai du jour, hors classement
    oneShots: statsRepo.dailyOneShots(today, mode.id).map((row) => toEntry(row, playerId))
  };
}

// Jour et semaine : somme des scores (l'assiduité compte) ; global : moyenne
// lissée (le niveau compte). boards : les modes comptés (null : tous).
function combinedBoard(period, playerId, boards = null) {
  const today = todayParis();
  const range =
    period === "daily"
      ? { from: today, to: today }
      : period === "weekly"
        ? { from: weekStart(today), to: addDays(weekStart(today), 6) }
        : { from: "0000-01-01", to: "9999-12-31" };
  const listed = new Map(statsRepo.listedPlayers().map((p) => [p.id, p]));
  // Chaque mode est noté à part (par jour) : filtrer avant ou après revient au même
  const results = statsRepo.rankedResults(range.from, range.to).filter((r) => !boards || boards.has(r.board));
  const totals = ranking
    .playerTotals(ranking.scoreGames(results))
    .filter((t) => listed.has(t.playerId));
  const value = period === "weekly" ? (t) => t.points : (t) => t.rating;
  totals.sort((a, b) => value(b) - value(a) || b.wins - a.wins || b.games - a.games);

  const entries = totals.map((t, i) => {
    const p = listed.get(t.playerId);
    return {
      rank: i + 1,
      player: { id: p.id, name: p.name, avatar: p.avatar, color: p.color },
      isMe: p.id === playerId,
      score: Math.round(value(t) * 10) / 10,
      games: t.games,
      wins: t.wins
    };
  });
  return {
    period,
    mode: null,
    range: period === "global" ? null : range,
    top: entries.slice(0, LIMIT),
    me: entries.find((e) => e.isMe) ?? null,
    oneShots: []
  };
}

// Trophées à côté des noms (services/trophies.js) : champion en titre, et
// record de trophées du mode (du jour) ou de tous les modes (semaine, général)
function withTrophies(board) {
  const marks = trophies.boardMarks(board.period === "daily" ? board.mode : null);
  const mark = (entry) =>
    entry && {
      ...entry,
      champion: entry.player.id === marks.champion,
      record: entry.player.id === marks.record ? marks.recordCount : 0
    };
  return { ...board, top: board.top.map(mark), me: mark(board.me), oneShots: board.oneShots.map(mark) };
}

// mode : celui du classement du jour détaillé (essais, temps), ignoré pour la
// semaine et le global. filter { game, side } : un classement aux points,
// même pour le jour, limité à un jeu et / ou une difficulté.
function getLeaderboard(period, mode, player = null, filter = null) {
  if (!PERIODS.includes(period)) throw new HttpError(400, `Unknown period "${period}"`);
  if (filter) {
    const game = filter.game ?? "all";
    const side = filter.side ?? "all";
    const board = combinedBoard(period, player?.id ?? null, filterBoards(game, side, player));
    return withTrophies({ ...board, game, side });
  }
  return withTrophies(period === "daily" ? dailyBoard(mode, player) : combinedBoard(period, player?.id ?? null));
}

module.exports = { PERIODS, getLeaderboard };
