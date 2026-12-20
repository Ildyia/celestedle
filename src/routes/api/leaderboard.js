const express = require("express");
const { getLeaderboard } = require("../../services/leaderboard");

const router = express.Router();

router.get("/leaderboard", (req, res) => {
  const { period = "daily", mode = "normal", game, side } = req.query;
  // game / side : classement aux points filtré (voir services/leaderboard.js)
  const filter = game || side ? { game: String(game ?? "all"), side: String(side ?? "all") } : null;
  res.json(getLeaderboard(period, mode, req.player ?? null, filter));
});

module.exports = router;
