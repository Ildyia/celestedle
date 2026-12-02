-- Daily Challenge : troisième mode de Celestedle, dont la variante change
-- chaque jour (Marathon, Speedrun au temps ou aux essais, Streak, Reverse).
-- Le même enchaînement d'éléments pour tout le monde dans la journée.
CREATE TABLE challenge_days (
  date        TEXT PRIMARY KEY,
  variant     TEXT NOT NULL CHECK (variant IN ('marathon', 'speedrun-time', 'speedrun-tries', 'streak', 'reverse')),
  element_ids TEXT NOT NULL,                 -- JSON : l'ordre des éléments du jour
  rounds      TEXT,                          -- JSON, Reverse : les manches (lignes données, essai à colorier)
  version     INTEGER NOT NULL DEFAULT 1,
  created_at  TEXT NOT NULL
);

CREATE TABLE challenge_games (
  id          INTEGER PRIMARY KEY,
  date        TEXT NOT NULL,
  player_id   TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  variant     TEXT NOT NULL,
  version     INTEGER NOT NULL,
  status      TEXT NOT NULL DEFAULT 'playing' CHECK (status IN ('playing', 'won', 'lost', 'forfeit')),
  started_at  TEXT NOT NULL,
  finished_at TEXT,
  UNIQUE (date, player_id)
);
CREATE INDEX challenge_games_by_day ON challenge_games (date, status);

-- item : rang de l'élément cherché dans la liste du jour ; correct : trouvé ;
-- inconsistent : essai incohérent (Streak), qui arrête la série ; answer :
-- Reverse, les couleurs proposées (JSON) pour une manche « couleurs »
CREATE TABLE challenge_guesses (
  game_id      INTEGER NOT NULL REFERENCES challenge_games(id) ON DELETE CASCADE,
  position     INTEGER NOT NULL,
  item         INTEGER NOT NULL,
  element_id   INTEGER NOT NULL REFERENCES elements(id),
  correct      INTEGER NOT NULL DEFAULT 0,
  inconsistent INTEGER NOT NULL DEFAULT 0,
  answer       TEXT,
  created_at   TEXT NOT NULL,
  PRIMARY KEY (game_id, position)
);

-- Score d'une partie. cost : plus petit = meilleur, comparable dans une même
-- variante (classements) :
-- - Marathon : essais au total ;
-- - Speedrun au temps, Streak et Reverse : éléments (manches) trouvés, puis
--   le moins d'essais ;
-- - Speedrun aux essais : éléments trouvés, puis le plus rapide.
CREATE VIEW challenge_summaries AS
SELECT g.id, g.date, g.player_id, g.variant, g.status, g.started_at, g.finished_at,
       s.found, s.tries,
       CAST(ROUND((julianday(COALESCE(g.finished_at, g.started_at)) - julianday(g.started_at)) * 86400) AS INTEGER) AS seconds,
       CASE g.variant
         WHEN 'marathon' THEN s.tries
         WHEN 'speedrun-tries' THEN CAST(ROUND((julianday(COALESCE(g.finished_at, g.started_at)) - julianday(g.started_at)) * 86400) AS INTEGER) - s.found * 1000000
         ELSE s.tries - s.found * 1000
       END AS cost
FROM challenge_games g
JOIN (
  SELECT g2.id,
         (SELECT COUNT(*) FROM challenge_guesses c WHERE c.game_id = g2.id AND c.correct = 1) AS found,
         (SELECT COUNT(*) FROM challenge_guesses c WHERE c.game_id = g2.id) AS tries
  FROM challenge_games g2
) s ON s.id = g.id;
