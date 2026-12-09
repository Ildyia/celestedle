// Accès au localStorage, qui peut être indisponible (navigation privée…).
// La partie elle-même est gardée par le serveur : on ne stocke ici que le
// jeton du joueur et ses préférences.
export const KEYS = {
  playerToken: "celestedle_player_token",
  mode: "celestedle_mode",
  // C-Side de Connections (playtest) choisie : "1" ; le mode commun reste
  // normal ou hard pour les autres jeux
  cxCside: "celestedle_cx_cside",
  synonyms: "celestedle_synonyms",
  disclaimerSeen: "celestedle_disclaimer_seen_v3",
  colorblind: "celestedle_colorblind",
  customCursor: "celestedle_custom_cursor",
  celesteTheme: "celestedle_celeste_theme",
  showTimer: "celestedle_show_timer",
  performance: "celestedle_performance",
  modernUi: "celestedle_modern_ui",
  keyHints: "celestedle_key_hints",
  timeSky: "celestedle_time_sky",
  sounds: "celestedle_sounds",
  welcomeSeen: "celestedle_welcome_v4",
  seenStamps: "celestedle_seen_stamps",
  seenChapter: "celestedle_seen_chapter",
  // Lettres lues sans profil (avec un profil, c'est le serveur qui sait)
  mailRead: "celestedle_mail_read"
};

// Clés de la v1, supprimées au premier chargement de la 2.0
const LEGACY_KEYS = [
  "celestedle_date",
  "celestedle_tries",
  "celestedle_gameover",
  "celestedle_status",
  "celestedle_history",
  "celestedle_version",
  "celestedle_solution",
  "celestedle_solution_attributes",
  "celestedle_saved_hints",
  "celestedle_used_hint_types",
  "celestedle_elapsed_time",
  "celestedle_disclaimer_seen_v2",
  "celestedle_admin_token",
  "userId"
];

export const storage = {
  get(key, fallback = null) {
    try {
      return localStorage.getItem(key) ?? fallback;
    } catch {
      return fallback;
    }
  },

  set(key, value) {
    try {
      localStorage.setItem(key, String(value));
    } catch {
      // Préférence non conservée : sans conséquence pour la partie
    }
  },

  remove(key) {
    try {
      localStorage.removeItem(key);
    } catch {
      // ignoré
    }
  },

  getJson(key, fallback) {
    try {
      return JSON.parse(this.get(key)) ?? fallback;
    } catch {
      return fallback;
    }
  },

  setJson(key, value) {
    this.set(key, JSON.stringify(value));
  },

  getBool(key, fallback) {
    const value = this.get(key);
    return value === null ? fallback : value === "true";
  },

  clearLegacy() {
    LEGACY_KEYS.forEach((key) => this.remove(key));
  }
};

// Déménagement depuis celestedle.vercel.app (public/moving.html) : le profil
// et les réglages arrivent dans le fragment de l'adresse (#move=…). Au premier
// déménagement, ils remplacent ce qui est déjà là (un profil créé ici entre-
// temps serait tout neuf) ; ensuite, ils ne font que compléter. Seulement en
// arrivant de l'ancienne adresse : un lien #move=… fabriqué et envoyé ailleurs
// pourrait sinon faire jouer quelqu'un sur le profil d'un autre.
const MOVED_KEY = "celestedle_moved_from_vercel";
const MOVED_FROM = /^https:\/\/celestedle(-beta)?\.vercel\.app\//;
function importMove() {
  try {
    const match = location.hash.match(/^#move=([A-Za-z0-9_-]+)$/);
    if (!match || !MOVED_FROM.test(document.referrer)) return;
    const b64 = match[1].replace(/-/g, "+").replace(/_/g, "/");
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const data = JSON.parse(new TextDecoder().decode(bytes));
    const first = localStorage.getItem(MOVED_KEY) === null;
    for (const [key, value] of Object.entries(data)) {
      if (!key.startsWith("celestedle_") || typeof value !== "string") continue;
      if (first || localStorage.getItem(key) === null) localStorage.setItem(key, value);
    }
    localStorage.setItem(MOVED_KEY, new Date().toISOString());
  } catch {
    // Données illisibles : le joueur peut restaurer son profil avec son code
  } finally {
    if (location.hash.startsWith("#move=")) history.replaceState(null, "", location.pathname + location.search);
  }
}
importMove();
