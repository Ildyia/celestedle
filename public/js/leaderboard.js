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
  // Aux points : aujourd'hui (filtré) et cette semaine
  weekly: [
    { label: "Points", value: (e) => Math.round(e.score) },
    { label: "Wins", value: (e) => `${e.wins}/${e.games}` }
  ],
  global: [
    { label: "Score", value: (e) => e.score.toFixed(1) },
    { label: "Wins", value: (e) => `${e.wins}/${e.games}` }
  ]
};

// Les trois menus. access : jeux en test, seulement pour qui peut y jouer
const GAMES = [
  { value: "all", label: "All games" },
  { value: "celestedle", label: "Celestedle" },
  { value: "connections", label: "Connections", access: () => api.connectionsAccess() },
  { value: "challenge", label: "Daily Challenge", access: () => api.challengeAccess() }
];
const SIDES = [
  { value: "all", label: "All" },
  { value: "normal", label: "A-Side" },
  { value: "hard", label: "B-Side" }
];
// La C-Side n'existe que pour Connections (et tous les jeux), pour qui y a accès
const CSIDE = { value: "custom", label: "C-Side" };
const PERIODS = [
  { value: "daily", label: "Today" },
  { value: "weekly", label: "This week" },
  { value: "global", label: "All time" }
];

// Un jeu et une difficulté précis, aujourd'hui : le classement détaillé
// (essais, temps) de ce mode. Sinon : un classement aux points.
function detailedMode(game, side) {
  if (game === "challenge") return "challenge";
  if (side === "all") return null;
  if (game === "celestedle") return side;
  if (game === "connections") return `cx-${side}`;
  return null;
}

// Mode du jeu en cours → jeu et difficulté des menus
function filterOf(mode) {
  if (mode === "challenge") return { game: "challenge", side: "all" };
  if (mode?.startsWith("cx-")) return { game: "connections", side: mode.slice(3) };
  return { game: "celestedle", side: mode === "hard" ? "hard" : "normal" };
}

const EMPTY_TEXT = {
  daily: "Nobody has found today's word yet. Be the first!",
  dailyGrid: "Nobody has solved today's grid yet. Be the first!",
  dailyChallenge: "Nobody has earned today's Daily Challenge strawberry yet. Be the first!",
  today: "No games today yet.",
  weekly: "No games this week yet.",
  global: "No games yet."
};

// Une ligne : le détail du calcul est dans les règles
const NOTES = {
  daily: "Fewest tries, then fastest. 🍀 first-try wins are shown, not ranked.",
  dailyGrid: "Fewest mistakes, then fastest.",
  dailyChallenge: "Strawberries only, best score of the day first.",
  today: "Points from every game today, added up.",
  weekly: "Points from every game this week, added up.",
  global: "Average game score."
};

function fillSelect(select, options) {
  select.replaceChildren(...options.map((o) => el("option", { text: o.label, attrs: { value: o.value } })));
}

function isGrid(mode) {
  return mode?.startsWith("cx-");
}

export class LeaderboardPanel {
  constructor({ getMode }) {
    this.getMode = getMode;
    this.period = "daily";
    this.game = "celestedle";
    this.side = "normal";
    this.table = byId("leaderboard-body");
    this.head = byId("leaderboard-head");
    this.note = byId("leaderboard-note");
    this.anonymousNote = byId("leaderboard-anonymous-note");
    this.gameSelect = byId("leaderboard-game");
    this.sideSelect = byId("leaderboard-side");
    this.periodSelect = byId("leaderboard-period");
    this.request = 0;

    byId("leaderboard-btn")?.addEventListener("click", () => this.open());
    // « You're not listed » : le mot « profile » ouvre la fenêtre du profil
    byId("leaderboard-open-profile")?.addEventListener("click", () => {
      closeModal("leaderboard-modal");
      byId("profile-btn")?.click();
    });
    this.csideAllowed = false;
    fillSelect(this.periodSelect, PERIODS);
    this.fillGames(GAMES.filter((g) => !g.access));
    for (const [select, key] of [[this.gameSelect, "game"], [this.sideSelect, "side"], [this.periodSelect, "period"]]) {
      select.addEventListener("change", () => {
        this[key] = select.value;
        this.load();
      });
    }
  }

  open() {
    ({ game: this.game, side: this.side } = filterOf(this.getMode()));
    this.showTestGames();
    openModal("leaderboard-modal");
    this.load();
  }

  // Le menu des jeux. Les options sont ajoutées ou retirées (une option
  // cachée reste visible sur certains navigateurs mobiles).
  fillGames(games) {
    fillSelect(this.gameSelect, games);
    if (!games.some((g) => g.value === this.game)) ({ game: this.game, side: this.side } = filterOf("normal"));
  }

  // Jeux en test : seulement pour qui peut y jouer
  async showTestGames() {
    const allowed = await Promise.all(
      GAMES.map(async (g) => {
        if (!g.access) return true;
        try {
          const access = await g.access();
          if (g.value === "connections") this.csideAllowed = Boolean(access.cside?.canPlay);
          return access.canPlay;
        } catch {
          return false;
        }
      })
    );
    const before = this.game;
    this.fillGames(GAMES.filter((_, i) => allowed[i]));
    if (this.game !== before) this.load();
    else this.syncSelects();
  }

  syncSelects() {
    this.gameSelect.value = this.game;
    const sides = this.csideAllowed && ["all", "connections"].includes(this.game) ? [...SIDES, CSIDE] : SIDES;
    if (!sides.some((o) => o.value === this.side)) this.side = "all";
    fillSelect(this.sideSelect, sides);
    // Le Daily Challenge n'a pas de difficulté
    this.sideSelect.disabled = this.game === "challenge";
    this.sideSelect.value = this.game === "challenge" ? "all" : this.side;
    this.periodSelect.value = this.period;
  }

  async load() {
    this.syncSelects();
    const request = ++this.request;
    clear(this.table);
    this.anonymousNote.hidden = !player.profile?.isAnonymous;
    const mode = detailedMode(this.game, this.side);
    try {
      const board =
        this.period === "daily" && mode
          ? await api.leaderboard("daily", mode)
          : await api.leaderboard(this.period, null, { game: this.game, side: this.game === "challenge" ? "all" : this.side });
      // Une réponse arrivée après un autre choix est ignorée
      if (request === this.request) this.render(board);
    } catch (err) {
      if (request === this.request) this.note.textContent = err.message;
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
      board.period !== "daily"
        ? board.period
        : !board.mode
          ? "today"
          : isGrid(board.mode)
            ? "dailyGrid"
            : board.mode === "challenge"
              ? "dailyChallenge"
              : "daily";
    const columns = COLUMNS[kind === "today" ? "weekly" : kind];
    clear(this.table);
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
