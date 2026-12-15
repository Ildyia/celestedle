import { api } from "./api.js";
import { el, byId, clear, openModal, closeModal, debounce } from "./dom.js";
import { capitalize } from "./format.js";
import { player } from "./player.js";
import { showToast } from "./toast.js";
import { renderLetter } from "./letter-format.js";

const STATUS_LABELS = {
  new: "🔴 New",
  working: "🟡 Working on it",
  fixed: "🟢 Fixed",
  cant_reproduce: "⚪ Can't reproduce",
  wrong: "🔴 Wrong report"
};

const OPEN_STATUSES = ["new", "working"];

// Fenêtre « Report a bug » : on montre les reports proches pendant la saisie
// pour encourager à voter plutôt qu'à reposter
export class ReportsPanel {
  constructor({ getElements }) {
    this.getElements = getElements;
    this.reports = [];
    this.answered = [];
    this.tab = "open"; // open (en cours) ou answered (réponse de l'équipe)
    this.similar = [];
    this.confirmDuplicate = false;

    this.nodes = {
      form: byId("bug-form"),
      element: byId("bug-element-select"),
      type: byId("bug-type-select"),
      description: byId("bug-description-input"),
      spoiler: byId("bug-spoiler-checkbox"),
      similar: byId("similar-reports"),
      similarList: byId("similar-reports-list"),
      duplicate: byId("duplicate-warning"),
      submit: byId("submit-bug-btn"),
      list: byId("reports-list"),
      filter: byId("reports-filter")
    };

    byId("report-bug-btn")?.addEventListener("click", () => this.open());
    this.nodes.form.addEventListener("submit", (e) => {
      e.preventDefault();
      this.submit();
    });
    const refreshSimilar = debounce(() => this.refreshSimilar(), 350);
    this.nodes.element.addEventListener("change", refreshSimilar);
    this.nodes.description.addEventListener("input", refreshSimilar);
    this.nodes.filter.addEventListener("change", () => this.renderList());
    this.tabs = [...document.querySelectorAll("[data-reports-tab]")];
    for (const tab of this.tabs) {
      tab.addEventListener("click", () => {
        this.tab = tab.dataset.reportsTab;
        this.renderList();
      });
    }
    byId("send-anyway-btn")?.addEventListener("click", () => this.submit(true));
  }

  async open() {
    this.fillElementSelects();
    this.reset();
    openModal("bug-modal");
    await this.loadReports();
  }

  reset() {
    this.nodes.form.reset();
    this.similar = [];
    this.confirmDuplicate = false;
    this.renderSimilar();
  }

  fillElementSelects() {
    const elements = [...this.getElements()].sort((a, b) => a.nom.localeCompare(b.nom));
    const options = (first) => [
      el("option", { text: first, attrs: { value: "" } }),
      ...elements.map((e) => el("option", { text: capitalize(e.nom), attrs: { value: e.nom } }))
    ];
    this.nodes.element.replaceChildren(...options("-- None / General bug --"));
    const current = this.nodes.filter.value;
    this.nodes.filter.replaceChildren(...options("All elements"));
    this.nodes.filter.value = current;
  }

  async loadReports() {
    try {
      const { reports, answered = [], bugTypes } = await api.reports();
      this.reports = reports;
      this.answered = answered;
      if (this.nodes.type.options.length === 0) {
        this.nodes.type.replaceChildren(...bugTypes.map((t) => el("option", { text: t, attrs: { value: t } })));
      }
      this.renderList();
    } catch (err) {
      clear(this.nodes.list);
      this.nodes.list.append(el("p", { className: "small-subtext", text: err.message }));
    }
  }

  async refreshSimilar() {
    const elementName = this.nodes.element.value;
    const description = this.nodes.description.value;
    if (!elementName && description.trim().length < 8) {
      this.similar = [];
    } else {
      try {
        this.similar = await api.similarReports(elementName, description);
      } catch {
        this.similar = [];
      }
    }
    this.confirmDuplicate = false;
    this.renderSimilar();
  }

  renderSimilar() {
    const { similar, similarList, duplicate, submit } = this.nodes;
    similar.hidden = this.similar.length === 0;
    clear(similarList);
    similarList.append(...this.similar.map((r) => this.reportItem(r, { compact: true })));
    duplicate.hidden = !this.confirmDuplicate;
    submit.hidden = this.confirmDuplicate;
  }

  renderList() {
    for (const tab of this.tabs) tab.setAttribute("aria-pressed", String(tab.dataset.reportsTab === this.tab));
    const filter = this.nodes.filter.value;
    const source = this.tab === "answered" ? this.answered : this.reports;
    const shown = filter ? source.filter((r) => r.elementName === filter) : source;
    clear(this.nodes.list);
    if (shown.length === 0) {
      const empty = this.tab === "answered" ? "No answered reports here yet." : "No open reports here. 🎉";
      this.nodes.list.append(el("p", { className: "small-subtext", text: empty }));
      return;
    }
    this.nodes.list.append(...shown.map((r) => this.reportItem(r)));
  }

  reportItem(report, { compact = false } = {}) {
    const voteButton = (isUp) =>
      el("button", {
        className: `vote-btn${report.userVote === (isUp ? 1 : -1) ? " vote-active" : ""}`,
        text: isUp ? "👍" : "👎",
        attrs: {
          type: "button",
          "aria-label": isUp ? "Same problem for me" : "Not a problem",
          "aria-pressed": String(report.userVote === (isUp ? 1 : -1))
        },
        on: { click: () => this.vote(report.id, isUp) }
      });

    const description = el("p", {
      className: `report-description${report.isSpoiler ? " spoiler" : ""}`,
      text: report.description,
      attrs: report.isSpoiler ? { title: "Spoiler: click to reveal", tabindex: "0" } : {}
    });
    if (report.isSpoiler) {
      description.addEventListener("click", () => description.classList.remove("spoiler"));
    }
    // Réponse publique de l'équipe (cachée comme le report si c'est un spoiler)
    let answer = null;
    if (report.publicAnswer) {
      const text = el(
        "div",
        {
          className: `report-answer-text${report.isSpoiler ? " spoiler" : ""}`,
          attrs: report.isSpoiler ? { title: "Spoiler: click to reveal", tabindex: "0" } : {}
        },
        renderLetter(report.publicAnswer)
      );
      if (report.isSpoiler) text.addEventListener("click", () => text.classList.remove("spoiler"));
      answer = el("div", { className: "report-answer" }, [el("strong", { text: "💬 Answer from the team" }), text]);
    }
    // Fermé : plus de vote, la réponse suffit
    const open = OPEN_STATUSES.includes(report.status);

    return el("div", { className: `report-item${compact ? " compact" : ""}` }, [
      el("div", { className: "report-head" }, [
        el("strong", {
          text: report.elementName ? capitalize(report.elementName) : report.isSpoiler ? "Hidden (today's word)" : "General"
        }),
        el("span", { className: "report-type", text: report.bugType }),
        el("span", { className: "report-status", text: STATUS_LABELS[report.status] ?? report.status })
      ]),
      description,
      answer,
      open
        ? el("div", { className: "report-votes" }, [
            el("span", { className: "report-score", text: `Score: ${report.score}` }),
            voteButton(true),
            voteButton(false),
            compact ? el("span", { className: "small-subtext", text: "Same issue? Vote instead of posting." }) : null
          ])
        : null
    ]);
  }

  async vote(id, isUp) {
    try {
      await player.ensure();
      const updated = await api.voteReport(id, isUp);
      const replace = (list) => list.map((r) => (r.id === id ? updated : r));
      this.reports = replace(this.reports);
      this.answered = replace(this.answered);
      this.similar = replace(this.similar);
      this.renderList();
      this.renderSimilar();
      showToast(updated.userVote ? "Thanks, your vote counts!" : "Vote removed.");
    } catch (err) {
      showToast(err.message);
    }
  }

  async submit(force = false) {
    if (!force && this.similar.length > 0 && !this.confirmDuplicate) {
      this.confirmDuplicate = true;
      this.renderSimilar();
      return;
    }
    try {
      // Rattache le report au profil (l'admin peut ainsi recontacter l'auteur)
      await player.ensure();
      const report = await api.sendReport({
        elementName: this.nodes.element.value || null,
        bugType: this.nodes.type.value,
        description: this.nodes.description.value,
        isSpoiler: this.nodes.spoiler.checked
      });
      showToast(`Report ${report.id} sent, thank you!`);
      closeModal("bug-modal");
    } catch (err) {
      showToast(err.message);
    }
  }
}
