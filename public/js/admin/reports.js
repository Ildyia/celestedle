import { el, byId } from "../dom.js";
import { admin } from "./client.js";
import { openReply, repliesNote } from "./reply.js";

const STATUS_LABELS = {
  new: "New",
  working: "In progress",
  fixed: "Fixed",
  cant_reproduce: "Can't reproduce",
  wrong: "Wrong report"
};

// Boutons d'action d'une carte, avec leur raccourci clavier
const ACTIONS = [
  { status: "working", label: "In progress", key: "w" },
  { status: "fixed", label: "Fixed", key: "f" },
  { status: "cant_reproduce", label: "Can't reproduce", key: "c" },
  { status: "wrong", label: "Wrong", key: "x" },
  { status: "new", label: "Back to new", key: "n" }
];

const OPEN = ["new", "working"];

// Filtres en haut : « Open » par défaut, avec le nombre de reports de chacun
const FILTERS = [
  { id: "open", label: "Open", test: (r) => OPEN.includes(r.status) },
  { id: "new", label: "New", test: (r) => r.status === "new" },
  { id: "working", label: "In progress", test: (r) => r.status === "working" },
  { id: "fixed", label: "Fixed", test: (r) => r.status === "fixed" },
  { id: "cant_reproduce", label: "Can't reproduce", test: (r) => r.status === "cant_reproduce" },
  { id: "wrong", label: "Wrong", test: (r) => r.status === "wrong" },
  { id: "all", label: "All", test: () => true }
];

const SORTS = {
  votes: (a, b) => b.score - a.score || (b.createdAt ?? "").localeCompare(a.createdAt ?? ""),
  newest: (a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""),
  oldest: (a, b) => (a.createdAt ?? "").localeCompare(b.createdAt ?? ""),
  element: (a, b) => (a.elementName ?? "~").localeCompare(b.elementName ?? "~") || b.score - a.score
};

const norm = (text) =>
  String(text ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();

// Reports, en mode tri : une carte par report, ses actions en un clic, une
// sélection pour agir sur plusieurs à la fois, et le clavier pour enchaîner.
// Les changements de statut sont répercutés sur Discord.
export class ReportsTab {
  constructor({ notify, open = {} }) {
    this.notify = notify;
    this.open = open;
    this.reports = [];
    this.filter = "open";
    this.focusId = null;
    this.selected = new Set();
    this.pendingDelete = null;
    this.busy = false;

    byId("reports-search").addEventListener("input", () => this.render());
    byId("reports-type-filter").addEventListener("change", () => this.render());
    byId("reports-sort").addEventListener("change", () => this.render());
    byId("purge-closed-btn").addEventListener("click", () => this.purgeClosed());
    document.addEventListener("keydown", (e) => this.onKey(e));
  }

  async load() {
    const { reports } = await admin.reports();
    this.reports = reports;
    const types = byId("reports-type-filter");
    const chosen = types.value;
    const names = [...new Set(reports.map((r) => r.bugType))].sort();
    types.replaceChildren(el("option", { text: "All types", attrs: { value: "" } }), ...names.map((t) => el("option", { text: t, attrs: { value: t } })));
    types.value = names.includes(chosen) ? chosen : "";
    this.render();
  }

  // Reports affichés : filtre de statut, type, recherche, tri
  shown() {
    const filter = FILTERS.find((f) => f.id === this.filter);
    const type = byId("reports-type-filter").value;
    const words = norm(byId("reports-search").value).split(/\s+/).filter(Boolean);
    return this.reports
      .filter((r) => filter.test(r) && (!type || r.bugType === type))
      .filter((r) => {
        if (!words.length) return true;
        const text = norm([r.id, r.elementName, r.bugType, r.description, r.reporter?.name, r.reporter?.discordTag].join(" "));
        return words.every((w) => text.includes(w));
      })
      .sort(SORTS[byId("reports-sort").value] ?? SORTS.votes);
  }

  renderFilters() {
    byId("reports-filters").replaceChildren(
      ...FILTERS.map((f) => {
        const count = this.reports.filter(f.test).length;
        return el(
          "button",
          {
            className: `report-filter${f.id === this.filter ? " active" : ""}`,
            attrs: { type: "button", "aria-pressed": String(f.id === this.filter) },
            on: {
              click: () => {
                this.filter = f.id;
                this.selected.clear();
                this.render();
              }
            }
          },
          [f.label, el("span", { className: "count", text: String(count) })]
        );
      })
    );
  }

  // Depuis un élément ou un tag : ses reports ouverts
  showSearch(search) {
    this.filter = "open";
    this.selected.clear();
    byId("reports-search").value = search;
    this.render();
  }

  // Barre d'actions groupées, quand des reports sont cochés
  renderBulk(list) {
    const bar = byId("reports-bulk");
    // Ne garder cochés que ceux encore affichés
    for (const id of this.selected) if (!list.some((r) => r.id === id)) this.selected.delete(id);
    bar.hidden = !this.selected.size;
    if (bar.hidden) return bar.replaceChildren();
    const ids = [...this.selected];
    bar.replaceChildren(
      el("strong", { text: `${ids.length} selected` }),
      ...ACTIONS.map((a) =>
        el("button", {
          className: `btn-small status-btn ${a.status}`,
          text: a.label,
          attrs: { type: "button" },
          on: { click: () => this.setStatus(ids, a.status) }
        })
      ),
      el("button", {
        className: "btn-secondary btn-small",
        text: "Select all shown",
        attrs: { type: "button" },
        on: {
          click: () => {
            list.forEach((r) => this.selected.add(r.id));
            this.render();
          }
        }
      }),
      el("button", {
        className: "btn-secondary btn-small",
        text: "Clear",
        attrs: { type: "button" },
        on: {
          click: () => {
            this.selected.clear();
            this.render();
          }
        }
      })
    );
  }

  render() {
    const list = this.shown();
    this.renderFilters();
    this.renderBulk(list);
    if (!list.some((r) => r.id === this.focusId)) this.focusId = list[0]?.id ?? null;
    // Autres reports ouverts sur le même élément : souvent des doublons
    const openByElement = {};
    for (const r of this.reports) if (r.elementName && OPEN.includes(r.status)) openByElement[r.elementName] = (openByElement[r.elementName] ?? 0) + 1;

    byId("reports-list").replaceChildren(
      ...(list.length
        ? list.map((report) => this.card(report, openByElement[report.elementName] ?? 0))
        : [el("p", { className: "small-subtext report-empty", text: this.filter === "open" ? "No open report. All clear! 🎉" : "No report here." })])
    );
  }

  card(report, sameElement) {
    const focused = report.id === this.focusId;
    const others = OPEN.includes(report.status) ? sameElement - 1 : sameElement;
    const check = el("input", {
      attrs: { type: "checkbox", "aria-label": `Select ${report.id}` },
      on: {
        change: (e) => {
          if (e.target.checked) this.selected.add(report.id);
          else this.selected.delete(report.id);
          this.render();
        }
      }
    });
    check.checked = this.selected.has(report.id);

    const meta = [
      el("strong", { text: report.elementName ?? "No element" }),
      el("span", { className: "badge", text: report.bugType }),
      el("span", { className: `badge status-${report.status}`, text: STATUS_LABELS[report.status] ?? report.status }),
      el("span", { className: "small-subtext", text: `${report.id} · ${report.createdAt?.slice(0, 10) ?? "-"}` }),
      el("span", { className: "report-votes", attrs: { title: "Votes" }, text: `▲ ${report.score}` }),
      others > 0
        ? el("button", {
            className: "badge report-same",
            text: `+${others} open on this element`,
            attrs: { type: "button", title: "Show the reports on this element" },
            on: {
              click: () => {
                byId("reports-search").value = report.elementName;
                this.filter = "all";
                this.render();
              }
            }
          })
        : null
    ];

    const reporter = report.reporter
      ? el("div", { className: "report-reporter small-subtext" }, [
          `From ${report.reporter.name}`,
          report.reporter.discordTag ? ` · Discord: ${report.reporter.discordTag}` : " · no Discord",
          repliesNote(report.replies)
        ])
      : el("div", { className: "report-reporter small-subtext", text: "Anonymous" });

    const actions = el("div", { className: "report-actions" }, [
      ...ACTIONS.filter((a) => a.status !== report.status && !(a.status === "new" && report.status === "working")).map((a) =>
        el("button", {
          className: `btn-small status-btn ${a.status}`,
          attrs: { type: "button", title: `${a.label} (${a.key.toUpperCase()})` },
          text: a.label,
          on: { click: () => this.setStatus([report.id], a.status) }
        })
      ),
      report.elementName && this.open.element
        ? el("button", {
            className: "btn-secondary btn-small",
            text: "Open element",
            attrs: { type: "button", title: `Edit ${report.elementName} (E)` },
            on: { click: () => this.open.element(report.elementName) }
          })
        : null,
      report.tagId && this.open.tag
        ? el("button", {
            className: "btn-secondary btn-small",
            text: "Open tag",
            attrs: { type: "button", title: `Edit the tag "${report.tagLabel ?? report.tagId}" (T)` },
            on: { click: () => this.open.tag(report.tagId) }
          })
        : null,
      el("button", {
        className: "btn-secondary btn-small",
        text: report.publicAnswer ? "Edit public answer" : "Answer publicly",
        attrs: { type: "button", title: "An answer every player sees (P)" },
        on: { click: () => this.editAnswer(report) }
      }),
      report.reporter
        ? el("button", {
            className: "btn-secondary btn-small",
            text: "Reply",
            attrs: { type: "button", title: `Write to ${report.reporter.name} in their mailbox (R)` },
            on: { click: () => this.reply(report) }
          })
        : null,
      this.deleteButton(report)
    ]);

    return el(
      "article",
      {
        className: `report-card${focused ? " focused" : ""}${OPEN.includes(report.status) ? "" : " closed"}`,
        attrs: { "data-id": report.id, tabindex: "-1" },
        on: {
          click: (e) => {
            if (e.target.closest("button, input, a")) return;
            this.focusId = report.id;
            this.render();
          }
        }
      },
      [
        el("div", { className: "report-head" }, [check, ...meta]),
        el("p", { className: "report-text" }, [report.isSpoiler ? el("span", { className: "badge", text: "spoiler" }) : null, ` ${report.description}`]),
        reporter,
        report.publicAnswer
          ? el("div", { className: "report-public-answer small-subtext" }, [el("strong", { text: "💬 Public answer: " }), report.publicAnswer])
          : null,
        actions
      ]
    );
  }

  // Un ou plusieurs reports changent de statut. Dans la liste « Open », un
  // report fermé disparaît : le suivant prend le focus.
  async setStatus(ids, status) {
    if (this.busy) return;
    this.busy = true;
    const list = this.shown();
    const index = list.findIndex((r) => r.id === this.focusId);
    let done = 0;
    let letters = 0;
    try {
      for (const id of ids) {
        const report = this.reports.find((r) => r.id === id);
        if (!report || report.status === status) continue;
        const before = report.status;
        await admin.setReportStatus(id, status);
        report.status = status;
        done++;
        // Corrigé : le serveur écrit à son auteur (une seule fois)
        if (status === "fixed" && before !== "fixed" && report.reporter && !(report.replies ?? []).some((r) => r.auto)) {
          report.replies = [...(report.replies ?? []), { auto: true, read: false }];
          letters++;
        }
      }
      const what = ids.length === 1 ? ids[0] : `${done} report(s)`;
      this.notify(`${what}: ${STATUS_LABELS[status]}.${letters ? ` ${letters} "fixed" letter(s) sent to the mailbox.` : ""}`);
    } catch (err) {
      this.notify(err.message, true);
    } finally {
      this.busy = false;
    }
    this.selected.clear();
    const after = this.shown();
    if (!after.some((r) => r.id === this.focusId)) this.focusId = after[Math.min(Math.max(index, 0), after.length - 1)]?.id ?? null;
    this.render();
    this.scrollToFocus();
  }

  // Lettre personnelle à l'auteur, dans sa boîte aux lettres du jeu
  reply(report) {
    openReply({
      heading: `Reply to ${report.reporter.name}`,
      context: `${report.id}${report.elementName ? ` · ${report.elementName}` : ""}: ${report.description}`,
      title: `About your bug report${report.elementName ? ` on ${report.elementName}` : ""}`,
      publicOption: true,
      send: async (letter) => {
        const sent = await admin.replyToReport(report.id, letter);
        report.replies = [...(report.replies ?? []), { auto: false, read: false, title: letter.title, body: letter.body, createdAt: new Date().toISOString() }];
        if (sent.report) report.publicAnswer = sent.report.publicAnswer;
        this.notify(`Letter sent to ${report.reporter.name}.${sent.report ? " It's also the public answer now." : ""}`);
        this.render();
      }
    });
  }

  // Réponse publique : vue par tous les joueurs (fenêtre « Report a bug »)
  editAnswer(report) {
    const input = el("textarea", { className: "bug-input", attrs: { id: "answer-body", rows: "5", maxlength: "1000" } });
    input.value = report.publicAnswer ?? "";
    const error = el("p", { className: "form-error" });
    const close = () => {
      overlay.remove();
      document.removeEventListener("keydown", onKey);
    };
    const onKey = (e) => e.key === "Escape" && close();
    const save = async (answer) => {
      try {
        const updated = await admin.setReportAnswer(report.id, answer);
        report.publicAnswer = updated.publicAnswer;
        this.notify(updated.publicAnswer ? `${report.id}: public answer saved.` : `${report.id}: public answer removed.`);
        close();
        this.render();
      } catch (err) {
        error.textContent = err.message;
      }
    };
    const form = el("form", { className: "rules-content bug-modal-content reply-dialog", attrs: { role: "dialog", "aria-modal": "true", "aria-labelledby": "answer-heading" } }, [
      el("h2", { attrs: { id: "answer-heading" }, text: "Public answer" }),
      el("p", { className: "small-subtext reply-context", text: `${report.id}${report.elementName ? ` · ${report.elementName}` : ""}: ${report.description}` }),
      el("div", { className: "form-group" }, [
        el("label", { text: "Answer", attrs: { for: "answer-body" } }),
        input,
        el("p", {
          className: "small-subtext",
          text: "Everyone sees it under this report, even once it's closed, and while writing a similar report. The reporter's name stays hidden. Same formatting as the mailbox, up to 1000 characters."
        })
      ]),
      error,
      el("div", { className: "modal-actions" }, [
        el("button", { className: "btn-secondary", text: "Cancel", attrs: { type: "button" }, on: { click: close } }),
        report.publicAnswer
          ? el("button", { className: "btn-secondary", text: "Remove", attrs: { type: "button" }, on: { click: () => save("") } })
          : null,
        el("button", { className: "btn-primary", text: "Save", attrs: { type: "submit" } })
      ])
    ]);
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      save(input.value);
    });
    const overlay = el("div", { className: "rules-modal" }, [form]);
    overlay.addEventListener("click", (e) => e.target === overlay && close());
    document.addEventListener("keydown", onKey);
    document.body.append(overlay);
    input.focus();
  }

  // Premier clic : demande confirmation ; second clic dans les 4 s : supprime
  deleteButton(report) {
    const confirming = this.pendingDelete === report.id;
    return el("button", {
      className: confirming ? "btn-danger btn-small" : "btn-secondary btn-small",
      text: confirming ? "Confirm delete" : "Delete",
      attrs: { type: "button" },
      on: {
        click: async () => {
          if (!confirming) {
            this.pendingDelete = report.id;
            this.render();
            setTimeout(() => {
              if (this.pendingDelete === report.id) {
                this.pendingDelete = null;
                this.render();
              }
            }, 4000);
            return;
          }
          try {
            await admin.deleteReport(report.id);
            this.reports = this.reports.filter((r) => r.id !== report.id);
            this.pendingDelete = null;
            this.notify(`${report.id} deleted.`);
            this.render();
          } catch (err) {
            this.notify(err.message, true);
          }
        }
      }
    });
  }

  scrollToFocus() {
    byId("reports-list").querySelector(".report-card.focused")?.scrollIntoView({ block: "nearest" });
  }

  // Clavier, seulement sur l'onglet Reports, hors champ de saisie et hors fenêtre
  onKey(e) {
    if (byId("tab-reports").hidden || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.target.closest?.("input, textarea, select, [contenteditable]") || document.querySelector(".rules-modal")) return;
    const list = this.shown();
    if (!list.length) return;
    const index = Math.max(0, list.findIndex((r) => r.id === this.focusId));
    const report = list[index];
    const key = e.key.toLowerCase();
    const move = { j: 1, arrowdown: 1, k: -1, arrowup: -1 }[key];
    if (move) {
      this.focusId = list[Math.min(Math.max(index + move, 0), list.length - 1)].id;
      this.render();
      this.scrollToFocus();
    } else if (key === " ") {
      if (this.selected.has(report.id)) this.selected.delete(report.id);
      else this.selected.add(report.id);
      this.render();
    } else if (key === "p") {
      this.editAnswer(report);
    } else if (key === "r" && report.reporter) {
      this.reply(report);
    } else if (key === "e" && report.elementName && this.open.element) {
      this.open.element(report.elementName);
    } else if (key === "t" && report.tagId && this.open.tag) {
      this.open.tag(report.tagId);
    } else {
      const action = ACTIONS.find((a) => a.key === key);
      if (!action) return;
      this.setStatus(this.selected.size ? [...this.selected] : [report.id], action.status);
    }
    e.preventDefault();
  }

  async purgeClosed() {
    const button = byId("purge-closed-btn");
    if (button.dataset.confirm !== "true") {
      // Ceux qui ont une réponse publique restent (les joueurs la lisent)
      const count = this.reports.filter((r) => !OPEN.includes(r.status) && !r.publicAnswer).length;
      button.dataset.confirm = "true";
      button.textContent = `Confirm deleting ${count} closed report(s) without a public answer`;
      button.className = "btn-danger";
      setTimeout(() => this.resetPurgeButton(), 5000);
      return;
    }
    try {
      const { deleted } = await admin.purgeClosedReports();
      this.notify(`${deleted} closed report(s) deleted.`);
      await this.load();
    } catch (err) {
      this.notify(err.message, true);
    }
    this.resetPurgeButton();
  }

  resetPurgeButton() {
    const button = byId("purge-closed-btn");
    button.dataset.confirm = "false";
    button.textContent = "Delete closed reports";
    button.className = "btn-secondary";
  }
}
