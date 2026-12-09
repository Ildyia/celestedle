import { api, ApiError, spriteUrl } from "./api.js";
import { el, byId, clear, bindModalClosing, openModal, closeModal } from "./dom.js";
import { capitalize, formatDuration } from "./format.js";
import { player } from "./player.js";
import { initOptions } from "./options.js";
import { storage, KEYS } from "./storage.js";
import { initGameTabs } from "./game-tabs.js";
import { showToast } from "./toast.js";
import { avatarUrl } from "./profile.js";
import { announceEnd } from "./game-end.js";

// Connections : 16 éléments à ranger en 4 groupes de 4. Le serveur garde la
// grille et ne révèle un groupe qu'une fois trouvé.
const SHARE_EMOJI = ["🟨", "🟩", "🟦", "🟪"];
const KIND_LABELS = { type: "Type", colour: "Colour", shape: "Shape", chapter: "Chapter", tag: "Tag" };
const SITE_URL = "https://celestedle.mizkyosia.fr/connections.html";
const SHARE_LEGEND = "One row per guess, one colour per group";
// Marques de couleur du mode Hard : { [gridId]: { [nom]: 0..3 } }, dans ce navigateur seulement
const MARKS_KEY = "celestedle_cx_marks";
const MARK_COUNT = 4;
const FEEDBACK_MS = 4000;
const HINT_NAMES = { kinds: "Kinds", category: "Category", pair: "Pair", split: "Split" };
// Un indice compte comme une erreur au classement : deuxième clic pour confirmer
const CONFIRM_MS = 3000;
const MODE_NOTES = {
  normal: "Normal: every group is clear-cut, no decoy groups.",
  hard: "Hard: decoy groups are allowed (4 tiles can look like a group and not be one). Mark tiles with colours to plan ahead.",
  custom: "C-Side (playtest): every group is a custom category, no type, colour, shape or chapter. 2 hints (Split shows one tile from each group). Not counted in rankings yet."
};
// Nom du mode dans le partage et les statistiques
const MODE_NAMES = { normal: "", hard: "Hard", custom: "C-Side" };
// Maintenir une case : on voit les couleurs de l'élément sans la sélectionner
const HOLD_MS = 450;
const PEEK_MS = 2500;

// « Sat, Nov 29 » pour un jour de l'archive (AAAA-MM-JJ)
function archiveDayLabel(date) {
  return new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
}

function hintsText(count) {
  return count ? ` and ${count} hint${count === 1 ? "" : "s"}` : "";
}

class ConnectionsGame {
  constructor() {
    this.state = null;
    this.order = []; // ordre d'affichage des cases restantes (mélange local)
    this.colors = {}; // nom -> couleurs de l'élément (mode daltonien, ou case maintenue)
    this.peek = null; // case dont on montre les couleurs après un appui long
    this.holdTimer = null;
    this.peekTimer = null;
    this.skipClick = false; // le clic qui suit un appui long ne sélectionne pas
    this.selected = new Set();
    this.busy = false;
    this.grid = "daily"; // daily (grille du jour), archive (jour passé) ou practice
    this.archive = null; // jour choisi dans l'archive (AAAA-MM-JJ)
    this.archiveDays = [];
    // Même mode que Celestedle : on le garde en passant d'un jeu à l'autre
    this.mode = storage.get(KEYS.mode) === "hard" ? "hard" : "normal";
    this.paint = null; // couleur de marque active (mode Hard), null = sélection
    this.marks = {};

    document.querySelectorAll("[data-cx-mode]").forEach((btn) =>
      btn.addEventListener("click", () => this.setMode(btn.dataset.cxMode))
    );
    document.querySelectorAll("[data-cx-mark]").forEach((btn) =>
      btn.addEventListener("click", () => {
        const mark = Number(btn.dataset.cxMark);
        this.paint = this.paint === mark ? null : mark;
        this.renderGrid();
      })
    );
    byId("cx-unmark-btn").addEventListener("click", () => {
      this.marks = {};
      this.saveMarks();
      this.renderGrid();
    });
    document.querySelectorAll("[data-cx-grid]").forEach((btn) =>
      btn.addEventListener("click", () => this.setGrid(btn.dataset.cxGrid))
    );
    byId("cx-archive-day").addEventListener("change", (e) => this.setArchiveDay(e.target.value));
    byId("cx-new-btn").addEventListener("click", () => this.newPractice());
    byId("cx-shuffle-btn").addEventListener("click", () => this.shuffle());
    byId("cx-clear-btn").addEventListener("click", () => {
      this.selected.clear();
      this.renderGrid();
    });
    byId("cx-submit-btn").addEventListener("click", () => this.submit());
    this.confirming = null;
    document.querySelectorAll("[data-cx-hint]").forEach((btn) =>
      btn.addEventListener("click", () => this.askHint(btn.dataset.cxHint))
    );
    byId("cx-share-btn").addEventListener("click", () => this.share());
  }

  async setMode(mode) {
    if (mode === this.mode || this.busy) return;
    this.mode = mode;
    // La C-Side n'existe que dans Connections : le mode commun aux jeux reste
    // normal ou hard
    if (mode === "custom") storage.set(KEYS.cxCside, "1");
    else {
      storage.set(KEYS.mode, mode);
      storage.remove(KEYS.cxCside);
    }
    this.resetLocal();
    // Archive : les jours passés de l'autre côté
    if (this.grid === "archive" && !(await this.loadArchive())) this.grid = "daily";
    await this.load();
  }

  get practice() {
    return this.grid === "practice";
  }

  // Ce qui distingue la grille affichée, pour l'API
  source() {
    if (this.grid === "practice") return { practice: true };
    if (this.grid === "archive") return { archive: this.archive };
    return {};
  }

  async setGrid(grid) {
    if (grid === this.grid || this.busy) return;
    // Archive sans jour passé (côté tout neuf) : on reste où on est
    if (grid === "archive" && !(await this.loadArchive())) return;
    this.grid = grid;
    this.resetLocal();
    // Grille perso : il faut un profil (accès ouvert à tous sans profil)
    if (grid === "practice") await player.ensure();
    await this.load();
  }

  async setArchiveDay(date) {
    if (date === this.archive || this.busy) return;
    this.archive = date;
    this.resetLocal();
    await this.load();
  }

  // Jours passés du côté affiché. Par défaut, le plus récent pas encore joué
  // (ni le jour même, ni dans l'archive). Faux s'il n'y en a aucun.
  async loadArchive() {
    let days;
    try {
      ({ days } = await api.connectionsArchive(this.mode));
    } catch (err) {
      showToast(err.message, FEEDBACK_MS);
      return false;
    }
    if (!days.length) {
      showToast("No past grids on this side yet.", FEEDBACK_MS);
      return false;
    }
    this.archiveDays = days;
    if (!days.some((d) => d.date === this.archive)) {
      this.archive = (days.find((d) => !["won", "lost"].includes(d.day) && !d.replay) ?? days[0]).date;
    }
    this.renderArchivePicker();
    return true;
  }

  renderArchivePicker() {
    const select = byId("cx-archive-day");
    clear(select);
    select.append(
      ...this.archiveDays.map((d) => {
        const notes = [];
        if (d.day === "won" || d.day === "lost") notes.push(`${d.day === "won" ? "✓" : "✗"} on the day`);
        if (d.replay === "won" || d.replay === "lost") notes.push(`${d.replay === "won" ? "✓" : "✗"} replayed`);
        const label = [archiveDayLabel(d.date), ...notes].join(" · ");
        return el("option", { text: label, attrs: { value: d.date } });
      })
    );
    select.value = this.archive;
  }

  // Ordre, sélection et pinceau propres à la grille affichée
  resetLocal() {
    this.order = [];
    this.selected.clear();
    this.paint = null;
  }

  loadMarks() {
    this.marks = storage.getJson(MARKS_KEY, {})[this.state.gridId] ?? {};
  }

  // Une seule grille par mode et par type gardée : les anciennes marques partent
  saveMarks() {
    const all = storage.getJson(MARKS_KEY, {});
    const prefix = this.state.gridId.split("#")[0];
    const kept = Object.fromEntries(Object.entries(all).filter(([id]) => id.split("#")[0] !== prefix));
    if (Object.keys(this.marks).length) kept[this.state.gridId] = this.marks;
    storage.setJson(MARKS_KEY, kept);
  }

  // Grille d'entraînement : nouvelle grille, la partie repart de zéro
  async newPractice() {
    if (this.busy) return;
    this.busy = true;
    try {
      const state = await api.connectionsNewPractice(this.mode);
      this.resetLocal();
      this.busy = false;
      this.render(state);
    } catch (err) {
      this.busy = false;
      showToast(err.message);
    }
  }

  async load() {
    try {
      this.render(await api.connections(this.mode, this.source()));
      byId("cx-game").hidden = false;
      byId("cx-suggest-btn").hidden = false;
      this.loadBoard();
    } catch (err) {
      // C-Side sans grille possible (pas assez de tags) : retour à l'A-Side
      if (this.mode === "custom" && err instanceof ApiError && err.status === 503) {
        showToast(err.message, FEEDBACK_MS);
        await this.setMode("normal");
        return;
      }
      if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
        byId("cx-locked").hidden = false;
        byId("mode-switch").hidden = true;
        byId("left-sidebar-column").hidden = true;
        return;
      }
      showToast(err.message);
    }
  }

  render(state) {
    this.state = state;
    // Couleur du côté (jaune en C-Side : voir style.css et modern.css)
    document.documentElement.dataset.side = { normal: "a", hard: "b", custom: "c" }[this.mode];
    this.loadMarks();
    document.querySelectorAll("[data-cx-mode]").forEach((btn) =>
      btn.setAttribute("aria-pressed", String(btn.dataset.cxMode === this.mode))
    );
    byId("cx-mode-note").textContent = MODE_NOTES[this.mode];
    document.querySelectorAll("[data-cx-grid]").forEach((btn) =>
      btn.setAttribute("aria-pressed", String(btn.dataset.cxGrid === this.grid))
    );
    byId("cx-new-btn").hidden = !this.practice;
    byId("cx-practice-note").hidden = !this.practice;
    byId("cx-archive-day").hidden = this.grid !== "archive";
    byId("cx-archive-note").hidden = this.grid !== "archive";
    byId("cx-board-panel").hidden = this.grid !== "daily";
    const names = state.tiles.map((t) => t.nom);
    // Couleurs des éléments, montrées sous le nom en mode daltonien
    for (const t of state.tiles) this.colors[t.nom] = t.couleur || [];
    // On garde l'ordre choisi par le joueur pour les cases encore en jeu
    this.order = [...this.order.filter((n) => names.includes(n)), ...names.filter((n) => !this.order.includes(n))];
    for (const name of this.selected) if (!names.includes(name)) this.selected.delete(name);

    this.renderGroups(byId("cx-found"), state.found);
    this.renderGrid();
    this.renderMistakes();
    this.renderHints();
    this.renderEnd();
  }

  renderGroups(container, groups) {
    clear(container);
    container.append(
      ...groups.map((group) =>
        el("div", { className: `cx-group level-${group.level}` }, [
          // Groupe vu (trouvé ou révélé) : on peut y signaler une erreur
          group.index === undefined
            ? null
            : el("button", {
                className: "cx-group-report",
                text: "⚑",
                attrs: { type: "button", title: "Report a mistake in this group", "aria-label": `Report a mistake in "${group.label}"` },
                on: { click: () => this.openReport(group) }
              }),
          el("p", { className: "cx-group-label" }, [
            el("strong", { text: group.label }),
            el("span", { className: "cx-group-kind", text: KIND_LABELS[group.kind] ?? "" })
          ]),
          el("p", { className: "cx-group-members", text: group.members.map((m) => capitalize(m.nom)).join(", ") })
        ])
      )
    );
  }

  // Fenêtre « Report a mistake » pour un groupe vu
  openReport(group) {
    this.reporting = group;
    byId("cx-report-group").textContent = `"${group.label}": ${group.members.map((m) => capitalize(m.nom)).join(", ")}`;
    byId("cx-report-extra").replaceChildren(...group.members.map((m) => el("option", { text: capitalize(m.nom), attrs: { value: m.nom } })));
    byId("cx-report-form").reset();
    syncReportIssue();
    openModal("cx-report-modal");
  }

  async sendReport(e) {
    e.preventDefault();
    const group = this.reporting;
    if (!group) return;
    const issue = document.querySelector("[name='cx-report-issue']:checked").value;
    const element = issue === "extra" ? byId("cx-report-extra").value : byId("cx-report-missing").value.trim();
    if (!element) return showToast("Which element?", FEEDBACK_MS);
    const button = byId("cx-report-submit");
    button.disabled = true;
    try {
      await api.connectionsReportGroup({
        mode: this.mode,
        ...this.source(),
        groupIndex: group.index,
        issue,
        element,
        note: byId("cx-report-note").value.trim()
      });
      closeModal("cx-report-modal");
      showToast("Thanks! The team will check this group.", FEEDBACK_MS);
    } catch (err) {
      showToast(err.message, FEEDBACK_MS);
    } finally {
      button.disabled = false;
    }
  }

  renderGrid() {
    const grid = byId("cx-grid");
    const playing = this.state.status === "playing";
    const canPaint = playing && this.mode === "hard";
    if (!canPaint) this.paint = null;
    clear(grid);
    grid.hidden = !playing;
    grid.classList.toggle("painting", this.paint !== null);
    const hinted = new Set(this.state.hints.filter((h) => h.type === "pair").flatMap((h) => h.tiles.map((t) => t.nom)));
    grid.append(
      ...this.order.map((name) =>
        el(
          "button",
          {
            className: `cx-tile${this.marks[name] !== undefined ? ` mark-${this.marks[name]}` : ""}${
              hinted.has(name) ? " hinted" : ""
            }${this.peek === name ? " peek" : ""}`,
            attrs: { type: "button", "aria-pressed": String(this.selected.has(name)) },
            on: {
              click: (e) => {
                // detail 0 : clic au clavier, jamais précédé d'un appui long
                if (this.skipClick && e.detail !== 0) return void (this.skipClick = false);
                this.paint === null ? this.toggle(name) : this.mark(name);
              },
              pointerdown: (e) => this.startHold(name, e),
              pointerup: () => this.cancelHold(),
              pointerleave: () => this.cancelHold(),
              pointercancel: () => this.cancelHold(),
              contextmenu: (e) => e.preventDefault()
            }
          },
          [
            el("img", { className: "pixelated", attrs: { src: spriteUrl(name), alt: "" } }),
            el("span", { text: capitalize(name) }),
            el("span", { className: "cx-tile-colors", text: (this.colors[name] || []).map(capitalize).join(", ") })
          ]
        )
      )
    );
    byId("cx-controls").hidden = !playing;
    byId("cx-submit-btn").disabled = this.selected.size !== 4 || this.busy;

    byId("cx-paint").hidden = !canPaint;
    byId("cx-paint-help").hidden = !canPaint;
    const counts = Array.from({ length: MARK_COUNT }, (_, i) => this.order.filter((n) => this.marks[n] === i).length);
    document.querySelectorAll("[data-cx-mark]").forEach((btn) => {
      const mark = Number(btn.dataset.cxMark);
      btn.setAttribute("aria-pressed", String(this.paint === mark));
      btn.textContent = counts[mark] ? String(counts[mark]) : "";
    });
  }

  // Appui long sur une case : montre ses couleurs quelques secondes
  startHold(name, event) {
    if (event.button !== 0) return;
    this.cancelHold();
    this.skipClick = false;
    const tile = event.currentTarget;
    this.holdTimer = setTimeout(() => {
      this.holdTimer = null;
      this.skipClick = true;
      this.peek = name;
      // Pas de nouveau rendu ici : le clic qui suit doit tomber sur la même case
      tile.classList.add("peek");
      clearTimeout(this.peekTimer);
      this.peekTimer = setTimeout(() => {
        this.peek = null;
        this.renderGrid();
      }, PEEK_MS);
    }, HOLD_MS);
  }

  cancelHold() {
    clearTimeout(this.holdTimer);
    this.holdTimer = null;
  }

  // Mode Hard : la marque ne part pas au serveur, elle aide seulement à prévoir
  mark(name) {
    if (this.marks[name] === this.paint) delete this.marks[name];
    else this.marks[name] = this.paint;
    this.saveMarks();
    this.renderGrid();
  }

  renderMistakes() {
    const { mistakes, maxMistakes, status } = this.state;
    const left = Math.max(0, maxMistakes - mistakes);
    byId("cx-mistake-dots").replaceChildren(
      ...Array.from({ length: maxMistakes }, (_, i) => el("span", { className: `cx-dot${i < left ? "" : " used"}` })),
      el("span", { className: "visually-hidden", text: `${left} of ${maxMistakes}` })
    );
    byId("cx-mistake-dots").parentElement.hidden = status !== "playing";
  }

  renderHints() {
    const { hints, maxHints, status, hintTypes } = this.state;
    const playing = status === "playing";
    const left = Math.max(0, maxHints - hints.length);
    byId("cx-hints").hidden = !playing;
    byId("cx-hints-left").textContent = left ? `Hints left: ${left}` : "No hints left";
    document.querySelectorAll("[data-cx-hint]").forEach((btn) => {
      const type = btn.dataset.cxHint;
      // Indices du mode : Kinds en A/B-Side, Split en C-Side
      btn.hidden = hintTypes ? !hintTypes.includes(type) : type === "split";
      const used = hints.some((h) => h.type === type);
      btn.disabled = used || left === 0 || this.busy;
      btn.classList.toggle("confirming", this.confirming === type);
      btn.textContent = this.confirming === type ? "Sure? Counts as a mistake" : `💡 ${HINT_NAMES[type]}`;
    });

    const list = byId("cx-hint-list");
    list.hidden = !playing || hints.length === 0;
    list.replaceChildren(...hints.map((hint) => el("li", { text: `💡 ${this.hintText(hint)}` })));
  }

  hintText(hint) {
    if (hint.type === "kinds") return `Kinds: ${hint.kinds.map((k) => KIND_LABELS[k] ?? k).join(" · ")}`;
    if (hint.type === "category") return `Category: ${hint.label} (${KIND_LABELS[hint.kind] ?? hint.kind})`;
    if (hint.type === "split") return `Split: ${hint.tiles.map((t) => capitalize(t.nom)).join(", ")} are all in different groups`;
    return `Pair: ${hint.tiles.map((t) => capitalize(t.nom)).join(" + ")} go together`;
  }

  // Premier clic : demande confirmation ; deuxième clic : utilise l'indice
  async askHint(type) {
    if (this.busy) return;
    if (this.confirming !== type) {
      this.confirming = type;
      clearTimeout(this.confirmTimer);
      this.confirmTimer = setTimeout(() => {
        this.confirming = null;
        this.renderHints();
      }, CONFIRM_MS);
      this.renderHints();
      return;
    }
    clearTimeout(this.confirmTimer);
    this.confirming = null;
    this.busy = true;
    try {
      await player.ensure();
      const { state } = await api.connectionsHint(type, this.mode, this.source(), this.state.gridId);
      this.busy = false;
      this.render(state);
    } catch (err) {
      this.busy = false;
      showToast(err.message, FEEDBACK_MS);
      if (err instanceof ApiError && err.details?.gridChanged) {
        this.resetLocal();
        await this.load();
        return;
      }
      this.renderHints();
    }
  }

  renderEnd() {
    const { status, solution, mistakes, hints, elapsedSeconds } = this.state;
    byId("cx-end").hidden = status === "playing";
    const key = this.grid === "archive" ? `archive-${this.archive}` : this.grid;
    announceEnd(`${this.mode}-${key}`, status, () => ({
      side: { normal: "a", hard: "b", custom: "c" }[this.mode],
      // Archive comme entraînement : pas de « prochaine grille » ni de bilan du jour
      practice: this.grid !== "daily",
      practiceLabel: this.grid === "archive" ? `Archive · ${archiveDayLabel(this.archive)}` : undefined,
      stats: [
        { icon: "skull", value: mistakes, label: mistakes === 1 ? "Mistake" : "Mistakes" },
        { icon: "assist", value: hints.length, label: hints.length === 1 ? "Hint" : "Hints" },
        { icon: "time", value: formatDuration(elapsedSeconds), label: "Time" }
      ],
      noun: "grid",
      share: () => byId("cx-share-btn").click()
    }));
    if (status === "playing") return;
    byId("cx-end-title").textContent = status === "won" ? "Well done! 🍓" : "Out of mistakes! ❌";
    byId("cx-end-text").textContent =
      status === "won"
        ? `All 4 groups found with ${mistakes} mistake${mistakes === 1 ? "" : "s"}${hintsText(hints.length)}, in ${formatDuration(elapsedSeconds)}.`
        : this.practice
          ? "Here were the groups. Draw a new grid to try again."
          : this.grid === "archive"
            ? "Here were that day's groups."
            : "Here were today's groups. A new grid comes at midnight (Paris time).";
    this.renderGroups(byId("cx-solution"), status === "won" ? [] : solution);
  }

  toggle(name) {
    if (this.selected.has(name)) this.selected.delete(name);
    else if (this.selected.size < 4) this.selected.add(name);
    this.renderGrid();
  }

  shuffle() {
    const order = [...this.order];
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
    this.order = order;
    this.renderGrid();
  }

  async submit() {
    if (this.selected.size !== 4 || this.busy) return;
    this.busy = true;
    try {
      await player.ensure();
      const { result, state, sharedBy } = await api.connectionsGuess([...this.selected], this.mode, this.source(), this.state.gridId);
      if (result === "correct") this.selected.clear();
      // Plus long que les messages par défaut (2,4 s) : on a le temps de le lire
      if (result === "one_away") showToast("One away…", FEEDBACK_MS);
      if (result === "decoy") showToast("These 4 do share something, but this group doesn't let you finish the grid.", FEEDBACK_MS);
      if (result === "too_many") showToast(`These 4 do share something, but ${sharedBy} tiles fit it: one of yours belongs to another group.`, FEEDBACK_MS);
      if (result === "wrong") showToast("Not a group.", FEEDBACK_MS);
      if (result !== "correct") byId("cx-grid").classList.add("shake");
      setTimeout(() => byId("cx-grid").classList.remove("shake"), 400);
      this.busy = false;
      this.render(state);
      if (state.status !== "playing" && this.grid === "daily") this.loadBoard();
      // Archive : le jour passe en « rejoué » dans la liste
      if (state.status !== "playing" && this.grid === "archive") {
        const day = this.archiveDays.find((d) => d.date === this.archive);
        if (day) day.replay = state.status;
        this.renderArchivePicker();
      }
    } catch (err) {
      this.busy = false;
      showToast(err.message, FEEDBACK_MS);
      // Nouvelle grille (minuit passé, grille régénérée) : on l'affiche
      if (err instanceof ApiError && err.details?.gridChanged) {
        this.resetLocal();
        await this.load();
        return;
      }
      this.renderGrid();
    }
  }

  // Chiffres du jour de la grille commune, dans la colonne de gauche
  async loadStats() {
    try {
      const stats = await api.connectionsStats(this.mode);
      byId("cx-stats-mode").textContent = MODE_NAMES[this.mode] ? `(${MODE_NAMES[this.mode]})` : "";
      byId("cx-stats-wins").textContent = stats.wins ?? 0;
      byId("cx-stats-rate").textContent = stats.winRate === null ? "-" : `${stats.winRate}%`;
      byId("cx-stats-mistakes").textContent = stats.avgMistakes ?? "-";
      byId("cx-stats-hints").textContent = stats.avgHints ?? "-";
      byId("cx-stats-time").textContent = stats.avgSeconds === null ? "-" : formatDuration(stats.avgSeconds);
    } catch {
      // chiffres secondaires
    }
  }

  async loadBoard() {
    this.loadStats();
    try {
      const { top } = await api.connectionsBoard(this.mode);
      const body = byId("cx-board");
      clear(body);
      if (top.length === 0) {
        body.append(el("tr", {}, [el("td", { text: "Nobody has solved today's grid yet.", attrs: { colspan: 5 } })]));
        return;
      }
      body.append(
        ...top.map((entry) =>
          el("tr", { className: entry.isMe ? "is-me" : "" }, [
            el("td", { className: "board-rank", text: `#${entry.rank}` }),
            el("td", {}, [
              el("span", { className: "board-player", attrs: { style: `--player-color: ${entry.player.color}` } }, [
                el("img", { attrs: { src: avatarUrl(entry.player.avatar), alt: "" } }),
                el("span", { text: entry.player.name })
              ])
            ]),
            el("td", { className: "board-num", text: String(entry.mistakes) }),
            el("td", { className: "board-num", text: String(entry.hints) }),
            el("td", { className: "board-num", text: formatDuration(entry.seconds) })
          ])
        )
      );
    } catch {
      // classement secondaire
    }
  }

  async share() {
    const { status, attempts, mistakes, hints, date } = this.state;
    const outcome =
      status === "won" ? `solved with ${mistakes} mistake${mistakes === 1 ? "" : "s"}${hintsText(hints.length)}` : "not solved";
    const grid = attempts.map((levels) => levels.map((level) => SHARE_EMOJI[level]).join("")).join("\n");
    const name = `Celestedle Connections${MODE_NAMES[this.mode] ? ` ${MODE_NAMES[this.mode]}` : ""}`;
    const title = this.state.practice ? `${name} (practice)` : this.state.archive ? `${name} ${date} (archive)` : `${name} ${date}`;
    const bulbs = hints.length ? `\n${"💡".repeat(hints.length)}` : "";
    const legend = hints.length ? `${SHARE_LEGEND}, 💡 per hint` : SHARE_LEGEND;
    const text = `${title}: ${outcome}\n\n${grid}${bulbs}\n${legend}\n\n${SITE_URL}`;
    try {
      await navigator.clipboard.writeText(text);
      byId("cx-share-btn").textContent = "Copied!";
    } catch {
      byId("cx-share-btn").textContent = "Copy failed";
    }
    setTimeout(() => (byId("cx-share-btn").textContent = "Share"), 2000);
  }
}

// Fenêtre de signalement : seul le champ de l'option choisie est actif
function syncReportIssue() {
  const issue = document.querySelector("[name='cx-report-issue']:checked")?.value ?? "extra";
  byId("cx-report-extra").disabled = issue !== "extra";
  byId("cx-report-missing").disabled = issue !== "missing";
}

// Noms des éléments, pour le champ « missing »
function fillReportNames() {
  api
    .elements()
    .then((data) => {
      const list = Array.isArray(data) ? data : (data.elements ?? []);
      byId("cx-report-names").replaceChildren(...list.map((e) => el("option", { attrs: { value: e.nom } })));
    })
    .catch(() => {});
}

// Idée de tag envoyée à l'équipe admin
async function sendSuggestion(e) {
  e.preventDefault();
  const button = byId("cx-suggest-submit");
  button.disabled = true;
  try {
    await api.connectionsSuggestTag({
      label: byId("cx-suggest-label").value.trim(),
      elements: byId("cx-suggest-elements").value.trim(),
      note: byId("cx-suggest-note").value.trim()
    });
    byId("cx-suggest-form").reset();
    closeModal("cx-suggest-modal");
    showToast("Thanks! The team will look at your idea.", FEEDBACK_MS);
  } catch (err) {
    showToast(err.message, FEEDBACK_MS);
  } finally {
    button.disabled = false;
  }
}

async function init() {
  bindModalClosing();
  byId("cx-rules-btn").addEventListener("click", () => openModal("cx-rules-modal"));
  byId("cx-suggest-btn").addEventListener("click", () => {
    openModal("cx-suggest-modal");
    byId("cx-suggest-label").focus();
  });
  byId("cx-suggest-form").addEventListener("submit", sendSuggestion);
  initOptions();
  await player.load();
  initGameTabs("connections");
  // Archive : tout le monde ; entraînement : playtesters et équipe admin ;
  // C-Side : selon son accès
  const access = await api.connectionsAccess().catch(() => null);
  document.querySelector("[data-cx-grid='practice']").hidden = !access?.canPractice;
  const cside = Boolean(access?.cside?.canPlay);
  document.querySelector("[data-cx-mode='custom']").hidden = !cside;
  const game = new ConnectionsGame();
  document.querySelectorAll("[name='cx-report-issue']").forEach((r) => r.addEventListener("change", syncReportIssue));
  byId("cx-report-form").addEventListener("submit", (e) => game.sendReport(e));
  fillReportNames();
  if (cside && storage.get(KEYS.cxCside) === "1") game.mode = "custom";
  await game.load();
}

document.addEventListener("DOMContentLoaded", init);
