import { storage, KEYS } from "./storage.js";

const hostname = window.location.hostname;

// Hors Vercel (local, Render, serveur de prod), le site est servi par l'API
// elle-même. Sur Vercel, le front appelle l'API de prod, ou celle de la bêta
// (Render) pour les déploiements bêta et les prévisualisations.
export const API_BASE_URL = !hostname.endsWith(".vercel.app")
  ? window.location.origin
  : hostname.includes("beta") || hostname.includes("-projects.vercel.app")
    ? "https://celestedle-api.onrender.com"
    : "https://celestedle-api.mizkyosia.fr";

export class ApiError extends Error {
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

// Appelé quand l'API ne répond pas du tout (réseau, serveur arrêté)
let onUnavailable = () => {};
export function setUnavailableHandler(handler) {
  onUnavailable = handler;
}

export function spriteUrl(name) {
  return `${API_BASE_URL}/sprite/${encodeURIComponent(name)}`;
}

async function request(method, path, { body, auth = true, headers = {} } = {}) {
  const token = storage.get(KEYS.playerToken);
  let res;
  try {
    res = await fetch(`${API_BASE_URL}/api${path}`, {
      method,
      headers: {
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
        ...(auth && token ? { "X-Player-Token": token } : {}),
        ...headers
      },
      body: body !== undefined ? JSON.stringify(body) : undefined
    });
  } catch (err) {
    onUnavailable();
    throw new ApiError(0, "The server can't be reached right now.");
  }

  const data = await res.json().catch(() => null);
  if (!res.ok) {
    // Panne : le tunnel ou le proxy répond à la place de l'API (sans son JSON).
    // Un 503 de l'API elle-même (ex. pas de grille C-Side) n'en est pas une.
    if (res.status >= 502 && !data?.error) onUnavailable();
    throw new ApiError(res.status, data?.error || `Server error (${res.status})`, data?.details);
  }
  return data;
}

export const api = {
  version: () => request("GET", "/version", { auth: false }),
  exportMe: () => request("GET", "/players/me/export"),

  game: (mode) => request("GET", `/game?mode=${mode}`),
  guess: (mode, guess, wordId) => request("POST", "/game/guess", { body: { mode, guess, wordId } }),
  // choice : élément choisi par le joueur, pour les indices qui en demandent un
  hint: (mode, type, wordId, choice) => request("POST", "/game/hint", { body: { mode, type, wordId, choice } }),
  forfeit: (mode, wordId) => request("POST", "/game/forfeit", { body: { mode, wordId } }),
  modes: () => request("GET", "/modes", { auth: false }),
  // Daily Challenge : troisième mode de Celestedle (variante du jour)
  challenge: () => request("GET", "/challenge"),
  challengeGuess: (guess, wordId) => request("POST", "/challenge/guess", { body: { guess, wordId } }),
  challengeColours: (colours, wordId) => request("POST", "/challenge/guess", { body: { colours, wordId } }),
  challengeStop: (wordId) => request("POST", "/challenge/stop", { body: { wordId } }),
  challengeAccess: () => request("GET", "/challenge-access"),
  challengeOverview: () => request("GET", "/challenge/overview"),
  challengeStats: () => request("GET", "/challenge/stats"),
  communityStats: (mode) => request("GET", `/stats/today?mode=${mode}`, { auth: false }),

  elements: () => request("GET", "/elements", { auth: false }),
  aliases: () => request("GET", "/aliases", { auth: false }),

  // Boîte aux lettres (js/mailbox.js)
  mail: () => request("GET", "/mail"),
  readMail: (id) => request("POST", `/mail/${id}/read`),
  votePoll: (id, choices, texts = {}) => request("POST", `/mail/${id}/vote`, { body: { choices, ...texts } }),

  createPlayer: () => request("POST", "/players", { auth: false }),
  me: (token) =>
    request("GET", "/players/me", token ? { auth: false, headers: { "X-Player-Token": token } } : {}),
  updateMe: (changes) => request("PATCH", "/players/me", { body: changes }),
  deleteMe: () => request("DELETE", "/players/me"),
  myStats: (mode) => request("GET", `/players/me/stats?mode=${mode}`),
  myAchievements: () => request("GET", "/players/me/achievements"),
  playerCard: (id) => request("GET", `/players/${encodeURIComponent(id)}/card`),
  myConnectionsStats: (mode) => request("GET", `/connections/me/stats?mode=${mode}`),
  profileOptions: () => request("GET", "/players/options", { auth: false }),

  // filter { game, side } : classement aux points filtré (mode ignoré)
  leaderboard: (period, mode, filter = null) =>
    request(
      "GET",
      filter
        ? `/leaderboard?period=${period}&game=${filter.game}&side=${filter.side}`
        : `/leaderboard?period=${period}&mode=${mode}`
    ),


  // source : { practice: true } (entraînement) ou { archive: "AAAA-MM-JJ" } (jour passé)
  connections: (mode = "normal", source = {}) =>
    request(
      "GET",
      `/connections?mode=${mode}${source.practice ? "&practice=1" : ""}${source.archive ? `&archive=${encodeURIComponent(source.archive)}` : ""}`
    ),
  connectionsArchive: (mode = "normal") => request("GET", `/connections/archive?mode=${mode}`),
  connectionsReportGroup: (report) => request("POST", "/connections/report-group", { body: report }),
  connectionsGuess: (names, mode = "normal", source = {}, gridId) =>
    request("POST", "/connections/guess", { body: { names, mode, ...source, gridId } }),
  connectionsHint: (type, mode = "normal", source = {}, gridId) =>
    request("POST", "/connections/hint", { body: { type, mode, ...source, gridId } }),
  connectionsNewPractice: (mode = "normal") => request("POST", "/connections/practice", { body: { mode } }),
  connectionsAccess: () => request("GET", "/connections-access"),
  connectionsSuggestTag: (suggestion) => request("POST", "/connections/tag-suggestions", { body: suggestion }),
  connectionsStats: (mode = "normal") => request("GET", `/connections/stats?mode=${mode}`),
  connectionsBoard: (mode = "normal") => request("GET", `/connections/leaderboard?mode=${mode}`),

  duels: () => request("GET", "/duels", { auth: false }),
  duel: (id) => request("GET", `/duels/${encodeURIComponent(id)}`),
  duelCreate: (mode, isPublic) => request("POST", "/duels", { body: { mode, isPublic } }),
  duelJoin: (id) => request("POST", `/duels/${encodeURIComponent(id)}/join`),
  duelClose: (id) => request("POST", `/duels/${encodeURIComponent(id)}/close`),
  duelGuess: (id, guess) => request("POST", `/duels/${encodeURIComponent(id)}/guess`, { body: { guess } }),
  duelHint: (id, type, choice) => request("POST", `/duels/${encodeURIComponent(id)}/hint`, { body: { type, choice } }),
  duelForfeit: (id) => request("POST", `/duels/${encodeURIComponent(id)}/forfeit`),
  duelRematch: (id) => request("POST", `/duels/${encodeURIComponent(id)}/rematch`),

  reports: () => request("GET", "/reports"),
  similarReports: (elementName, description) =>
    request("POST", "/reports/similar", { body: { elementName, description } }),
  sendReport: (report) => request("POST", "/reports", { body: report }),
  contactTeam: (message) => request("POST", "/contact", { body: message }),
  voteReport: (id, isUp) => request("POST", `/reports/${encodeURIComponent(id)}/vote`, { body: { isUp } })
};
