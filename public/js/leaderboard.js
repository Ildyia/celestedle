import { api } from "./api.js";
import { trophyMarks } from "./trophies.js";
import { el, byId, clear, openModal, closeModal } from "./dom.js";
import { formatDuration } from "./format.js";
import { avatarUrl } from "./profile.js";
import { player } from "./player.js";

// Deux chiffres au plus par ligne : lisible sur téléphone
const hintsOf = (e) => (e.hints ? ` +${e.hints} 💡` : "");
const COLUMNS = {
  daily: [
    { label: "Tries", value: (e) => `${e.tries}${hintsOf(e)}` },
    { label: "Time", value: (e) => formatDuration(e.seconds) }
  ],
  // Connections : erreurs au lieu d'essais
  dailyGrid: [
    { label: "Mistakes", value: (e) => `${e.mistakes}${hintsOf(e)}` },
    { label: "Time", value: (e) => formatDuration(e.seconds) }
  ],
  // Daily Challenge : éléments trouvés (🌟 : golden berry), puis essais
  dailyChallenge: [
    { label: "Found", value: (e) => `${e.found}${e.golden ? " 🌟" : ""} · ${e.tries} ${e.tries === 1 ? "try" : "tries"}` },
    { label: "Time", value: (e) => formatDuration(e.seconds) }
  ],
  weekly: [
    { label: "Points", value: (e) => Math.round(e.score) },
    { label: "Wins", value: (e) => `${e.wins}/${e.games}` }
  ],
  global: [
    { label: "Score", value: (e) => e.score.toFixed(1) },
    { label: "Wins", value: (e) => `${e.wins}/${e.games}` }
  ]
};

// Classements du jour, dans le menu « Game ». access : jeux en test
const GAMES = [
  { mode: "normal", label: "A-Side · Normal" },
  { mode: "hard", label: "B-Side · Hard" },
  { mode: "challenge", label: "Daily Challenge", access: () => api.challengeAccess() },
  { mode: "cx-normal", label: "Connections · A-Side", access: () => api.connectionsAccess() },
  { mode: "cx-hard", label: "Connections · B-Side", access: () => api.connectionsAccess() }
];

const EMPTY_TEXT = {
  daily: "Nobody has found today's word yet. Be the first!",
  dailyGrid: "Nobody has solved today's grid yet. Be the first!",
  dailyChallenge: "Nobody has earned today's Daily Challenge strawberry yet. Be the first!",
  weekly: "No games this week yet.",
  global: "No games yet."
};

// Une ligne : le détail du calcul est dans les règles
const NOTES = {
  daily: "Fewest tries, then fastest. 🍀 first-try wins are shown, not ranked.",
  dailyGrid: "Fewest mistakes, then fastest.",
  dailyChallenge: "Strawberries only, best score of the day first.",
  weekly: "Points from every game this week, all modes.",
  global: "Average game score, all modes."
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
    this.anonymousNote = byId("leaderboard-anonymous-note");
    this.gameSelect = byId("leaderboard-game");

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
    this.gameSelect.addEventListener("change", () => {
      this.mode = this.gameSelect.value;
      this.load();
    });
    this.fillGames(GAMES.filter((g) => !g.access));
  }

  open() {
    this.mode = this.getMode();
    this.showTestGames();
    openModal("leaderboard-modal");
    this.load();
  }

  // Le menu « Game ». Les options sont ajoutées ou retirées (une option
  // cachée reste visible sur certains navigateurs mobiles).
  fillGames(games) {
    this.gameSelect.replaceChildren(...games.map((g) => el("option", { text: g.label, attrs: { value: g.mode } })));
    if (!games.some((g) => g.mode === this.mode)) this.mode = "normal";
    this.gameSelect.value = this.mode;
  }

  // Jeux en test : seulement pour qui peut y jouer
  async showTestGames() {
    const allowed = await Promise.all(
      GAMES.map(async (g) => {
        if (!g.access) return true;
        try {
          return (await g.access()).canPlay;
        } catch {
          return false;
        }
      })
    );
    const before = this.mode;
    this.fillGames(GAMES.filter((_, i) => allowed[i]));
    if (this.mode !== before) this.load();
  }

  async load() {
    document.querySelectorAll("[data-board-period]").forEach((btn) =>
      btn.setAttribute("aria-pressed", String(btn.dataset.boardPeriod === this.period))
    );
    if ([...this.gameSelect.options].some((o) => o.value === this.mode)) this.gameSelect.value = this.mode;
    // Semaine et global : tous les modes ensemble
    byId("leaderboard-modes").hidden = this.period !== "daily";
    clear(this.table);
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
      el("td", { className: "board-rank", text: entry.rank ? `#${entry.rank}` : "🍀", attrs: entry.rank ? {} : { title: "First try, no hint: shown but not ranked" } }),
      el("td", { className: "board-player-cell" }, [this.playerBadge(entry)]),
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
    const oneShots = board.oneShots ?? [];
    if (board.top.length === 0 && oneShots.length === 0) {
      this.table.append(el("tr", {}, [el("td", { text: EMPTY_TEXT[kind], attrs: { colspan: 2 + columns.length } })]));
    } else {
      this.table.append(...board.top.map((entry) => this.row(entry, columns)));
      if (board.me && board.me.rank > 50) this.table.append(this.row(board.me, columns));
      // Victoires au premier essai : à la suite, marquées 🍀, sans rang
      this.table.append(...oneShots.map((entry) => this.row({ ...entry, rank: null }, columns)));
    }
    this.note.textContent = NOTES[kind];
  }
}
