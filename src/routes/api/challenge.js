const express = require("express");
const challenge = require("../../services/challenge");
const { requirePlayer } = require("../../middleware/player");
const { msUntilNextDay } = require("../../utils/dates");

const router = express.Router();

// Daily Challenge : troisième mode de Celestedle (services/challenge.js)
router.get("/challenge", (req, res) => {
  res.json({ ...challenge.getState(req.player), nextWordInMs: msUntilNextDay() });
});

const wordIdOf = (req) => (typeof req.body?.wordId === "string" ? req.body.wordId : undefined);

router.post("/challenge/guess", requirePlayer, (req, res) => {
  const { guess } = req.body || {};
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
