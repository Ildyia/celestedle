import { el } from "../dom.js";

// Reports ouverts d'un élément ou d'un tag, dans les listes de l'admin
const OPEN = ["new", "working"];

/** { clé: nombre de reports ouverts }, clé = keyOf(report) (null : ignoré) */
export function openReportsBy(reports, keyOf) {
  const counts = {};
  for (const report of reports) {
    const key = OPEN.includes(report.status) ? keyOf(report) : null;
    if (key !== null && key !== undefined) counts[key] = (counts[key] ?? 0) + 1;
  }
  return counts;
}

/** Badge « 🐞 2 » cliquable, qui mène aux reports ; rien sans report ouvert */
export function reportBadge(count, onClick) {
  if (!count) return null;
  return el("button", {
    className: "badge report-flag",
    text: `🐞 ${count}`,
    attrs: { type: "button", title: `${count} open report${count > 1 ? "s" : ""}: see ${count > 1 ? "them" : "it"}` },
    on: {
      click: (e) => {
        e.stopPropagation();
        onClick();
      }
    }
  });
}

/** Ligne au-dessus d'un formulaire : « 2 open reports on it · See them » */
export function showReportNote(node, count, onClick) {
  node.hidden = !count;
  if (!count) return node.replaceChildren();
  node.replaceChildren(
    `🐞 ${count} open report${count > 1 ? "s" : ""} on this one. `,
    el("button", { className: "btn-secondary btn-small", text: count > 1 ? "See them" : "See it", attrs: { type: "button" }, on: { click: onClick } })
  );
}
