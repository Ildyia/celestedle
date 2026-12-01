-- Compte Discord lié au profil (identifiant fixe, donné par Discord) : posé
-- au premier /passcode. Ensuite seul ce compte reçoit un code pour ce profil,
-- même si un autre compte reprend le pseudo Discord libéré.
ALTER TABLE players ADD COLUMN discord_id TEXT;

-- Suppression des profils anonymes inactifs (6 mois sans visite)
CREATE INDEX players_by_last_seen ON players (is_anonymous, last_seen_at);
