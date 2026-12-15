-- Réponse publique de l'équipe à un report : visible par tous les joueurs
-- (fenêtre « Report a bug », onglet « Answered »), pour éviter que le même
-- report revienne sans cesse. Un report qui en a une n'est pas purgé.
ALTER TABLE reports ADD COLUMN public_answer TEXT;
ALTER TABLE reports ADD COLUMN answered_at TEXT;
