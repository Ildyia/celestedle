import { api } from "./api.js";
import { trophyMarks } from "./trophies.js";
import { el, byId, clear, openModal, closeModal } from "./dom.js";
import { formatDuration } from "./format.js";
import { avatarUrl } from "./profile.js";
import { player } from "./player.js";

const COLUMNS = {
  daily: [
    { label: "Tries", value: (e) => e.tries },
    { label: "Hints", value: (e) => e.hints },
    { label: "Time", value: (e) => formatDuration(e.seconds) }
  ],
  // Connections : erreurs au lieu d'essais
  dailyGrid: [
    { label: "Mistakes", value: (e) => e.mistakes },
    { label: "Hints", value: (e) => e.hints },
    { label: "Time", value: (e) => formatDuration(e.seconds) }
  ],
  // Daily Challenge : éléments trouvés d'abord
  dailyChallenge: [
    { label: "Found", value: (e) => `${e.found}${e.golden ? " 🌟" : ""}` },
    { label: "Tries", value: (e) => e.tries },
    { label: "Time", value: (e) => formatDuration(e.seconds) }
  ],
  weekly: [
    { label: "Points", value: (e) => Math.round(e.score) },
    { label: "Games", value: (e) => e.games },
    { label: "Wins", value: (e) => e.wins }
  ],
  global: [
    { label: "Score", value: (e) => e.score.toFixed(1) },
    { label: "Games", value: (e) => e.games },
    { label: "Wins", value: (e) => e.wins }
  ]
};

const EMPTY_TEXT = {
  daily: "Nobody has found today's word yet. Be the first!",
  dailyGrid: "Nobody has solved today's grid yet. Be the first!",
  dailyChallenge: "Nobody has earned today's Daily Challenge strawberry yet. Be the first!",
  weekly: "No games this week yet.",
  global: "No games yet."
};

// Notes courtes : le détail est dans les règles
const NOTES = {
  daily: "Fewest tries first, then fastest time. 🍀 First-try wins without hints are listed apart.",
  dailyGrid: "Fewest mistakes first, then fastest time.",
  dailyChallenge: "Players who earned the strawberry (🌟: golden berry). Marathon: fewest tries. Speedrun, Streak and Reverse: most elements (rounds) found, then fewest tries (or fastest, in Speedrun by tries).",
  weekly: "All modes: every game scores 0 to 100 against that day's players, and the week adds them up.",
  global: "All modes: your average game score. See the rules for details."
};

function isGrid(mode) {
  return mode.startsWith("cx-");
}

export class LeaderboardPanel {
  constructor({ getMode }) {
    this.getMode = getMode;
    this.period = "daily";
    this.mode = "normal";
    this.table = byId("leaderboard-body");
    this.head = byId("leaderboard-head");
    this.note = byId("leaderboard-note");
    this.oneShots = byId("leaderboard-one-shots");
    this.anonymousNote = byId("leaderboard-anonymous-note");

    byId("leaderboard-btn")?.addEventListener("click", () => this.open());
    // « You're not listed » : le mot « profile » ouvre la fenêtre du profil
    byId("leaderboard-open-profile")?.addEventListener("click", () => {
      closeModal("leaderboard-modal");
      byId("profile-btn")?.click();
    });
    document.querySelectorAll("[data-board-period]").forEach((btn) =>
      btn.addEventListener("click", () => {
        this.period = btn.dataset.boardPeriod;
        this.load();
      })
    );
    document.querySelectorAll("[data-board-mode]").forEach((btn) =>
      btn.addEventListener("click", () => {
        this.mode = btn.dataset.boardMode;
        this.load();
      })
    );
  }

  open() {
    this.mode = this.getMode();
    this.showGridModes();
    openModal("leaderboard-modal");
    this.load();
  }

  // Classements du jour des jeux en test : pour qui peut y jouer
  async showGridModes() {
    const games = [
      { prefix: "cx-", access: api.connectionsAccess },
      { prefix: "challenge", access: api.challengeAccess }
    ];
    await Promise.all(
      games.map(async ({ prefix, access }) => {
        let canPlay = false;
        try {
          ({ canPlay } = await access());
        } catch {
          // Onglet caché par défaut
        }
        document.querySelectorAll(`[data-board-mode^='${prefix}']`).forEach((btn) => (btn.hidden = !canPlay));
        if (!canPlay && this.mode.startsWith(prefix)) {
          this.mode = "normal";
          this.load();
        }
      })
    );
  }

  async load() {
    document.querySelectorAll("[data-board-period]").forEach((btn) =>
      btn.setAttribute("aria-pressed", String(btn.dataset.boardPeriod === this.period))
    );
    document.querySelectorAll("[data-board-mode]").forEach((btn) =>
      btn.setAttribute("aria-pressed", String(btn.dataset.boardMode === this.mode))
    );
    // Semaine et global : tous les modes ensemble
    byId("leaderboard-modes").hidden = this.period !== "daily";
    clear(this.table);
    this.oneShots.hidden = true;
    this.anonymousNote.hidden = !player.profile?.isAnonymous;
    try {
      this.render(await api.leaderboard(this.period, this.mode));
    } catch (err) {
      this.note.textContent = err.message;
    }
  }

  playerBadge(entry) {
    return el("span", { className: "board-player", attrs: { style: `--player-color: ${entry.player.color}` } }, [
      el("img", { attrs: { src: avatarUrl(entry.player.avatar), alt: "" } }),
      // Le nom mène à la fiche du joueur (son ticket), dans le menu
      el("a", { className: "board-player-link", text: entry.player.name, attrs: { href: `index.html?player=${encodeURIComponent(entry.player.id)}#modes`, title: `See ${entry.player.name}'s file` } }),
      ...trophyMarks(entry, this.period === "daily")
    ]);
  }

  row(entry, columns) {
    return el("tr", { className: entry.isMe ? "is-me" : "" }, [
      el("td", { className: "board-rank", text: `#${entry.rank}` }),
      el("td", {}, [this.playerBadge(entry)]),
      ...columns.map((c) => el("td", { className: "board-num", text: String(c.value(entry) ?? "-") }))
    ]);
  }

  render(board) {
    const kind =
      board.period !== "daily" ? board.period : isGrid(board.mode) ? "dailyGrid" : board.mode === "challenge" ? "dailyChallenge" : "daily";
    const columns = COLUMNS[kind];
    this.head.replaceChildren(
      el("tr", {}, [el("th", { text: "#" }), el("th", { text: "Player" }), ...columns.map((c) => el("th", { text: c.label }))])
    );
    if (board.top.length === 0) {
      const text = board.oneShots?.length ? "No ranked win yet today (first-try wins are listed below)." : EMPTY_TEXT[kind];
      this.table.append(el("tr", {}, [el("td", { text, attrs: { colspan: 2 + columns.length } })]));
    } else {
      this.table.append(...board.top.map((entry) => this.row(entry, columns)));
      if (board.me && board.me.rank > 50) this.table.append(this.row(board.me, columns));
    }
    this.renderOneShots(board.oneShots ?? []);
    const range = board.period === "weekly" ? ` (${board.range.from} → ${board.range.to})` : "";
    this.note.textContent = `${NOTES[kind]}${range} Hidden profiles are not listed.`;
  }

  // Victoires du jour au premier essai : mentionnées à part, sans rang
  renderOneShots(entries) {
    clear(this.oneShots);
    this.oneShots.hidden = entries.length === 0;
    if (!entries.length) return;
    this.oneShots.append(
      el("p", { className: "one-shots-title", text: "🍀 Lucky one-shots" }),
      el("div", { className: "one-shots-list" }, entries.map((entry) => this.playerBadge(entry)))
    );
  }
}
