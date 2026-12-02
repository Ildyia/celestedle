const express = require("express");
const challenge = require("../../services/challenge");
const { requirePlayer } = require("../../middleware/player");
const { requireAccess, requireStaff, limitedAction } = require("../../middleware/admin-auth");
const staff = require("../../services/staff");
const { msUntilNextDay } = require("../../utils/dates");

const router = express.Router();

// Qui peut jouer : pour afficher ou non l'onglet, l'icône du menu et le classement
router.get("/challenge-access", (req, res) => {
  res.json({ access: staff.gameAccess("challenge"), canPlay: staff.canPlay("challenge", req.player) });
});

// Ouvert selon le réglage d'accès (équipe, playtest, tous, fermé)
router.use("/challenge", requireAccess("challenge"));

router.put("/admin/challenge/access", requireStaff, limitedAction("challenge_access", (req) => req.body?.access), (req, res) => {
  res.json({ access: staff.setGameAccess("challenge", req.body?.access) });
});

// Daily Challenge : troisième mode de Celestedle (services/challenge.js)
router.get("/challenge", (req, res) => {
  res.json({ ...challenge.getState(req.player), nextWordInMs: msUntilNextDay() });
});

const wordIdOf = (req) => (typeof req.body?.wordId === "string" ? req.body.wordId : undefined);

router.post("/challenge/guess", requirePlayer, (req, res) => {
  // Un nom d'élément, ou (Reverse, manche « couleurs ») les couleurs choisies
  const { guess, colours } = req.body || {};
  if (colours && typeof colours === "object") return res.json(challenge.guess(req.player, colours, wordIdOf(req)));
  if (typeof guess !== "string" || !guess.trim()) return res.status(400).json({ error: "Missing guess." });
  res.json(challenge.guess(req.player, guess, wordIdOf(req)));
});

router.post("/challenge/stop", requirePlayer, (req, res) => {
  res.json(challenge.stop(req.player, wordIdOf(req)));
});

// Variante du jour et de demain, pour le menu et les règles
router.get("/challenge/overview", (req, res) => {
  res.json(challenge.overview());
});

router.get("/challenge/stats", (req, res) => {
  res.json(challenge.communityStats());
});

module.exports = router;
