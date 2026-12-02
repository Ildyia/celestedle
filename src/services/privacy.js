const db = require("../db");
const playersRepo = require("../repositories/players");

// Export des données d'un joueur (RGPD, droit d'accès) : tout ce qui est
// rangé sous son identifiant, tel qu'en base, sans le jeton (haché).
// Les parties sont accompagnées de leurs essais et indices.
const q = (sql) => db.prepare(sql);
const stmts = {
  games: q("SELECT id, date, mode, status, started_at, finished_at, wasted_tries FROM games WHERE player_id = ? ORDER BY started_at"),
  guesses: q(`SELECT g.game_id, g.position, e.name AS element, g.created_at FROM guesses g
    JOIN games p ON p.id = g.game_id LEFT JOIN elements e ON e.id = g.element_id WHERE p.player_id = ? ORDER BY g.game_id, g.position`),
  hints: q("SELECT h.game_id, h.type, h.created_at FROM game_hints h JOIN games p ON p.id = h.game_id WHERE p.player_id = ?"),
  techGames: q("SELECT id, date, mode, status, started_at, finished_at, wasted_tries FROM tech_games WHERE player_id = ? ORDER BY started_at"),
  challengeGames: q("SELECT id, date, variant, status, started_at, finished_at FROM challenge_games WHERE player_id = ? ORDER BY started_at"),
  challengeGuesses: q(`SELECT c.game_id, c.position, c.item, e.name AS element, c.correct, c.inconsistent, c.created_at FROM challenge_guesses c
    JOIN challenge_games g ON g.id = c.game_id LEFT JOIN elements e ON e.id = c.element_id WHERE g.player_id = ? ORDER BY c.game_id, c.position`),
  duelGames: q("SELECT id, date, mode, status, started_at, finished_at, wasted_tries FROM duel_games WHERE player_id = ? ORDER BY started_at"),
  duelRooms: q("SELECT id, mode, is_public, created_at, started_at, closed_at FROM duel_rooms WHERE host_id = @id OR guest_id = @id"),
  connectionGames: q("SELECT id, date, status, started_at, finished_at FROM connection_games WHERE player_id = ? ORDER BY started_at"),
  connectionAttempts: q(`SELECT a.game_id, a.position, a.element_ids, a.group_index, a.created_at FROM connection_attempts a
    JOIN connection_games g ON g.id = a.game_id WHERE g.player_id = ? ORDER BY a.game_id, a.position`),
  connectionHints: q(`SELECT h.game_id, h.type, h.created_at FROM connection_hints h
    JOIN connection_games g ON g.id = h.game_id WHERE g.player_id = ?`),
  reports: q("SELECT id, element_name, bug_type, description, status, created_at FROM reports WHERE player_id = ?"),
  reportVotes: q("SELECT report_id, value FROM report_votes WHERE voter_id = ?"),
  contact: q("SELECT id, topic, body, status, created_at FROM contact_messages WHERE player_id = ?"),
  tagSuggestions: q("SELECT id, label, elements, note, created_at FROM connection_tag_suggestions WHERE player_id = ?"),
  letters: q("SELECT id, title, body, created_at FROM mail WHERE player_id = ?"),
  reads: q("SELECT mail_id, read_at FROM mail_reads WHERE player_id = ?"),
  pollVotes: q("SELECT mail_id, position, created_at FROM poll_votes WHERE voter = ?"),
  pollTexts: q("SELECT mail_id, kind, text, updated_at FROM poll_texts WHERE voter = ?"),
  seen: q("SELECT created_at, last_seen_at FROM players WHERE id = ?")
};

function exportData(player) {
  const id = player.id;
  const voter = `player:${id}`;
  const fresh = playersRepo.findById(id);
  const { created_at: createdAt, last_seen_at: lastSeenAt } = stmts.seen.get(id);
  return {
    exportedAt: new Date().toISOString(),
    note: "Everything Celestedle stores under your player ID. Your recovery code is only stored hashed, so it isn't included.",
    profile: { ...fresh, createdAt, lastSeenAt },
    celestedle: { games: stmts.games.all(id), guesses: stmts.guesses.all(id), hints: stmts.hints.all(id) },
    connections: {
      games: stmts.connectionGames.all(id),
      attempts: stmts.connectionAttempts.all(id).map((a) => ({ ...a, element_ids: JSON.parse(a.element_ids) })),
      hints: stmts.connectionHints.all(id),
      tagSuggestions: stmts.tagSuggestions.all(id)
    },
    techs: { games: stmts.techGames.all(id) },
    dailyChallenge: { games: stmts.challengeGames.all(id), guesses: stmts.challengeGuesses.all(id) },
    duels: { rooms: stmts.duelRooms.all({ id }), games: stmts.duelGames.all(id) },
    reports: { sent: stmts.reports.all(id), votes: stmts.reportVotes.all(voter) },
    contactMessages: stmts.contact.all(id),
    mailbox: { personalLetters: stmts.letters.all(id), read: stmts.reads.all(id) },
    polls: { votes: stmts.pollVotes.all(voter), texts: stmts.pollTexts.all(voter) }
  };
}

module.exports = { exportData };
