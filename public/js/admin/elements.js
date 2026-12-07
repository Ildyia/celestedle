import { spriteUrl } from "../api.js";
import { el, byId } from "../dom.js";
import { admin } from "./client.js";
import { renderElementInsights } from "./element-insights.js";
import { openReportsBy, reportBadge, showReportNote } from "./report-links.js";

// Éditeur d'éléments : la liste à gauche, le formulaire à droite
export class ElementsTab {
  constructor({ notify, showReports }) {
    this.notify = notify;
    this.showReports = showReports;
    this.elements = [];
    this.openReports = {}; // nom de l'élément → reports ouverts
    this.vocabulary = null;
    this.editing = null; // null = création
    this.view = "insights"; // panneau d'un élément ouvert : « insights » ou « edit »

    this.form = byId("element-form");
    byId("elements-search").addEventListener("input", () => this.renderList());
    byId("elements-reported-only").addEventListener("change", () => this.renderList());
    byId("new-element-btn").addEventListener("click", () => this.edit(null));
    byId("element-cancel-btn").addEventListener("click", () => this.closeForm());
    byId("export-db-btn").addEventListener("click", () => this.exportDb());
    byId("element-sprite-file").addEventListener("change", () => this.previewFile());
    document.querySelectorAll("[data-element-view]").forEach((b) =>
      b.addEventListener("click", () => {
        this.view = b.dataset.elementView;
        this.showPanel();
      })
    );
    this.form.addEventListener("submit", (e) => {
      e.preventDefault();
      this.save();
    });
  }

  async load() {
    const [{ elements, vocabulary }, reports] = await Promise.all([admin.elements(), admin.reports().catch(() => ({ reports: [] }))]);
    this.elements = elements;
    this.vocabulary = vocabulary;
    this.openReports = openReportsBy(reports.reports, (r) => r.elementName?.toLowerCase());
    this.renderList();
  }

  reportsOf(element) {
    return this.openReports[element.nom.toLowerCase()] ?? 0;
  }

  // Depuis un report : l'élément ouvert, sa ligne à l'écran
  openByName(name) {
    const element = this.elements.find((e) => e.nom.toLowerCase() === String(name).toLowerCase());
    if (!element) return this.notify(`No element named "${name}".`, true);
    byId("elements-search").value = "";
    byId("elements-reported-only").checked = false;
    this.edit(element);
    byId("elements-body").querySelector("tr.selected")?.scrollIntoView({ block: "center" });
  }

  renderList() {
    const query = byId("elements-search").value.trim().toLowerCase();
    const reportedOnly = byId("elements-reported-only").checked;
    const reported = this.elements.filter((e) => this.reportsOf(e)).length;
    byId("elements-reported-count").textContent = `(${reported})`;
    const rows = this.elements.filter((e) => e.nom.toLowerCase().includes(query) && (!reportedOnly || this.reportsOf(e)));
    byId("elements-body").replaceChildren(
      ...rows.map((element) =>
        el(
          "tr",
          {
            className: [
              "clickable",
              element.isActive ? "" : "inactive",
              this.editing?.id === element.id ? "selected" : ""
            ].join(" "),
            on: { click: () => this.edit(element) }
          },
          [
            el("td", {}, [el("img", { className: "word-thumb", attrs: { src: spriteUrl(element.nom), alt: "", loading: "lazy" } })]),
            el("td", {}, [element.nom, reportBadge(this.reportsOf(element), () => this.showReports(element.nom))]),
            el("td", { text: element.type }),
            el("td", { text: element.shape }),
            el("td", { text: element.couleur.join(", ") }),
            el("td", { text: element.lieu.join(", ") }),
            el("td", {}, [
              el("span", {
                className: `badge${element.managedBy === "admin" ? " admin" : ""}`,
                text: element.managedBy === "admin" ? "admin" : "db.json"
              })
            ])
          ]
        )
      )
    );
  }

  options(select, values, current) {
    select.replaceChildren(...values.map((v) => el("option", { text: v, attrs: { value: v } })));
    select.value = current ?? values[0];
  }

  // Les valeurs cochées sont enregistrées dans l'ordre des cases
  checkboxes(container, name, values, selected) {
    container.replaceChildren(
      ...values.map((value) =>
        el("label", {}, [
          el("input", { attrs: { type: "checkbox", name, value, checked: selected.includes(value) } }),
          value
        ])
      )
    );
  }

  edit(element) {
    this.editing = element;
    const v = this.vocabulary;
    byId("element-form-title").textContent = element ? `Edit "${element.nom}"` : "New element";
    byId("element-name").value = element?.nom ?? "";
    this.options(byId("element-type"), v.types, element?.type);
    this.options(byId("element-shape"), v.shapes, element?.shape);
    this.checkboxes(byId("element-colors"), "couleur", v.colors, element?.couleur ?? []);
    this.checkboxes(byId("element-locations"), "lieu", v.locations, element?.lieu ?? []);
    byId("element-sprite").value = element?.sprite ?? "";
    byId("element-sprite-file").value = "";
    this.showPreview(element ? `${spriteUrl(element.nom)}?v=${encodeURIComponent(element.sprite ?? "")}` : null);
    byId("element-active").checked = element?.isActive ?? true;
    this.renderList();
    this.showPanel();
    // Le panneau repart du haut (boutons Insights / Edit visibles) ; sur un
    // écran étroit, il passe au-dessus de la liste : on y remonte
    const side = document.querySelector(".element-side");
    side.scrollTop = 0;
    if (window.matchMedia("(max-width: 900px)").matches) side.scrollIntoView({ block: "start" });
    showReportNote(byId("element-reports-note"), element ? this.reportsOf(element) : 0, () => this.showReports(element.nom));
    if (element) this.showInsights(element);
  }

  showPreview(src) {
    const preview = byId("element-sprite-preview");
    URL.revokeObjectURL(this.previewUrl ?? "");
    preview.hidden = !src;
    if (src) preview.src = src;
  }

  // Image choisie : aperçu local avant l'envoi
  previewFile() {
    const file = byId("element-sprite-file").files[0];
    if (!file) return;
    if (file.size > 1024 * 1024) {
      this.notify("The image must be 1 MB at most.", true);
      byId("element-sprite-file").value = "";
      return;
    }
    const url = URL.createObjectURL(file);
    this.showPreview(url);
    this.previewUrl = url;
  }

  // Un élément existant : insights ou formulaire, au choix ; un nouvel
  // élément : le formulaire seul
  showPanel() {
    const existing = Boolean(this.editing);
    const view = existing ? this.view : "edit";
    byId("element-view").hidden = !existing;
    document.querySelectorAll("[data-element-view]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.elementView === view)));
    this.form.hidden = view !== "edit";
    byId("element-insights").hidden = view !== "insights";
    if (view === "edit") byId("element-name").focus();
  }

  // Fiche de l'élément ouvert : réponses du jour, essais, Connections
  async showInsights(element) {
    const box = byId("element-insights");
    box.replaceChildren(el("h3", { text: "Insights" }), el("p", { className: "small-subtext", text: "Loading…" }));
    try {
      const data = await admin.elementInsights(element.id);
      if (this.editing?.id !== element.id) return; // un autre élément a été ouvert entre-temps
      box.replaceChildren(el("h3", { text: `${element.nom} · all time` }), ...renderElementInsights(data));
    } catch (err) {
      box.replaceChildren(el("h3", { text: "Insights" }), el("p", { className: "small-subtext", text: err.message }));
    }
  }

  closeForm() {
    this.editing = null;
    this.form.hidden = true;
    byId("element-insights").hidden = true;
    byId("element-view").hidden = true;
    this.renderList();
  }

  checked(name) {
    return [...this.form.querySelectorAll(`input[name="${name}"]:checked`)].map((input) => input.value);
  }

  async save() {
    const payload = {
      name: byId("element-name").value.trim(),
      type: byId("element-type").value,
      shape: byId("element-shape").value,
      couleur: this.checked("couleur"),
      lieu: this.checked("lieu"),
      sprite: byId("element-sprite").value.trim() || null,
      isActive: byId("element-active").checked
    };
    try {
      let saved = this.editing
        ? await admin.updateElement(this.editing.id, payload)
        : await admin.createElement(payload);
      // L'image part après l'élément : il faut son identifiant
      const file = byId("element-sprite-file").files[0];
      if (file) saved = await admin.uploadSprite(saved.id, file);
      this.notify(`"${saved.nom}" saved.`);
      await this.load();
      this.edit(this.elements.find((e) => e.id === saved.id));
    } catch (err) {
      this.notify(err.message, true);
    }
  }

  async exportDb() {
    try {
      const data = await admin.exportDbJson();
      const blob = new Blob([JSON.stringify(data, null, 2) + "\n"], { type: "application/json" });
      const link = el("a", { attrs: { href: URL.createObjectURL(blob), download: "db.json" } });
      link.click();
      URL.revokeObjectURL(link.href);
    } catch (err) {
      this.notify(err.message, true);
    }
  }
}
