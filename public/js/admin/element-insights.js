// Fiche Insights d'un élément : dans l'éditeur d'éléments (vue « Insights »)
// et dans l'onglet Insights (recherche d'un élément).
import { el } from "../dom.js";

const SIDES = { normal: "A-Side", hard: "B-Side", custom: "C-Side" };
const KIND_NAMES = { type: "Type", colour: "Colour", shape: "Shape", chapter: "Chapter", tag: "Tag" };
const pct = (part, total) => (total ? `${Math.round((part / total) * 100)}%` : "-");

// Les lignes les plus récentes d'abord (la première cellule commence par la
// date) ; au-delà de `limit`, un bouton « Show all » déplie le reste
function table(head, rows, limit = 5) {
  const sorted = [...rows].sort((a, b) => String(b[0]).localeCompare(String(a[0])));
  const body = el("tbody");
  const wrap = el("div", { className: "insights-table" });
  const fill = (all) => {
    body.replaceChildren(...(all ? sorted : sorted.slice(0, limit)).map((cells) => el("tr", {}, cells.map((c) => el("td", { text: String(c) })))));
    const more = sorted.length > limit
      ? el("button", {
          className: "btn-secondary btn-small",
          text: all ? "Show less" : `Show all ${sorted.length}`,
          attrs: { type: "button" },
          on: { click: () => fill(!all) }
        })
      : null;
    wrap.replaceChildren(el("table", { className: "admin-table compact" }, [el("thead", {}, [el("tr", {}, head.map((t) => el("th", { text: t })))]), body]), more);
  };
  fill(false);
  return wrap;
}

const note = (text) => el("p", { className: "small-subtext", text });
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

/**
 * Fiche d'un élément (src/repositories/insights.js, elementInsights) :
 * Celestedle (jours où il était la réponse, essais, duels) puis Connections
 * (grilles, pièges, tags). Toutes périodes, ou depuis `since`.
 */
export function renderElementInsights({ since, secrets, guesses, duels, connections, tags }) {
  const all = !since || since === "0000-01-01";
  const cx = connections.grids;
  return [
    el("h4", { text: "Celestedle" }),
    note(
      `Guessed ${plural(guesses.times, "time")} in ${plural(guesses.games, "game")}, ${guesses.openers ?? 0} as the first guess. ` +
        `Answer of ${duels} duel${duels === 1 ? "" : "s"}.`
    ),
    secrets.length
      ? table(
          ["Answer of", "Players", "Won", "Avg. tries"],
          secrets.map((s) => [`${s.date} · ${SIDES[s.mode]}`, s.players, pct(s.wins, s.players), s.avgCost ?? "-"])
        )
      : note(all ? "Never the answer of the day yet." : "Not the answer of the day in this period."),
    el("h4", { text: "Connections" }),
    note(
      `In ${cx.length} daily grid${cx.length === 1 ? "" : "s"}; put in a wrong group of 4 ${plural(connections.decoys, "time")}. ` +
        (tags.length ? `Tags: ${tags.join(", ")}.` : "No tag.")
    ),
    cx.length
      ? table(
          ["Grid", "Group", "Found"],
          cx.map((g) => [`${g.date} · ${SIDES[g.mode]}`, `${g.label} (${KIND_NAMES[g.kind] ?? g.kind})`, g.players ? `${pct(g.found, g.players)} (${g.found}/${g.players})` : "-"])
        )
      : note(all ? "Never in a daily grid yet." : "Not in a daily grid in this period.")
  ];
}
