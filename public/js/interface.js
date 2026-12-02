// Interface « Modern » des pages de jeu (voir REDESIGN.md).
// En Modern, la page ne garde que le jeu : tout le reste (profil,
// classements, options, communauté) vit dans le menu (index.html). On garde
// sous la main, via un menu pause façon Celeste (Échap ou ❚❚) : les règles,
// les options, le changement de côté et le retour au menu.
//
// Tout le style est rangé sous html.ui-modern (modern.css) : sans la classe,
// la page reste exactement la Classic. La classe est posée dès le <head> par
// un petit script (pas d'éclair au chargement) ; ce module l'ajoute ou la
// retire quand l'option change et construit le décor et le menu pause.
import { el, clear } from "./dom.js";
import { storage, KEYS } from "./storage.js";
import { SKY_CHOICES, applySky, skySetting, startSky } from "./sky.js";
import { player } from "./player.js";
import { initNextWordTimer } from "./timer.js";
import { keySound, playSound } from "./sound.js";

const SIDES = { normal: "A-Side · Normal", hard: "B-Side · Hard", custom: "C-Side · Playtest", challenge: "Daily Challenge" };
const SIDE_NAMES = { normal: "A-Side", hard: "B-Side", custom: "C-Side", challenge: "Daily Challenge" };

// Actions de la page, selon ce qu'elle propose (Celestedle et Techs ont des
// fenêtres Rankings et Options ; Connections a son classement dans la page)
function findAction(name) {
  const byIds = (...ids) => ids.map((id) => document.getElementById(id)).find(Boolean);
  if (name === "rules") {
    const btn = byIds("rules-btn", "cx-rules-btn");
    return btn && (() => btn.click());
  }
  if (name === "rankings") {
    const btn = byIds("leaderboard-btn");
    if (btn) return () => btn.click();
    const panel = byIds("cx-board-panel");
    return panel && (() => panel.scrollIntoView({ behavior: "smooth", block: "start" }));
  }
  if (name === "options") {
    const btn = byIds("options-btn");
    return btn && (() => btn.click());
  }
  return null;
}

// Nom du jeu de la page : l'onglet courant (« Celestedle », « Connections »…)
function gameName() {
  // Daily Challenge : sur la page de Celestedle (celestedle.html?challenge)
  if (new URLSearchParams(location.search).has("challenge")) return "Daily Challenge";
  return document.querySelector(".game-tab[aria-current='page'] span")?.textContent.trim() ?? "Celestedle";
}

const isAdmin = (profile) => ["owner", "administrator"].includes(profile?.role);
let pause = null;

function currentMode() {
  // Daily Challenge : jeu à part sur la page de Celestedle (game.js)
  if (document.body.classList.contains("challenge-mode")) return "challenge";
  return document.querySelector("#mode-switch [aria-pressed='true']")?.dataset.mode ?? "normal";
}

// Montagne du menu avec son drapeau au sommet (mêmes coordonnées que
// index.html : viewBox du dessin 1600 × 700)
function mountain() {
  const wrap = el("div", { className: "m-mountain" }, [
    el("img", { attrs: { src: "assets/menu/mountain.png", alt: "", decoding: "async" } })
  ]);
  wrap.insertAdjacentHTML(
    "beforeend",
    `<svg class="m-flag" viewBox="896 164 58 92"><line x1="900" y1="252" x2="900" y2="168" stroke="#16142f" stroke-width="4" stroke-linecap="round" /><rect class="m-cloth" x="902" y="170" width="46" height="28" /></svg>`
  );
  return wrap;
}

// Règles : en Modern, chaque rubrique (un h4 et ce qui le suit) devient une
// fiche avec son icône. Les nœuds sont déplacés, pas recréés : le texte
// rempli par rules-text.js (data-rules-*) reste à jour.
const RULE_ICONS = {
  type: "backpack",
  chapter: "normalflag",
  colour: "paint",
  shape: "variant",
  "colour indicators": "eye",
  hints: "assist",
  "hard mode": "skull",
  "daily challenge": "time",
  rankings: "goldflag",
  columns: "backpack",
  "normal and hard": "skull",
  "normal or hard": "skull",
  "what makes a group": "pico8",
  "when it's not a group": "wtf"
};

function structureRules() {
  const box = document.querySelector("#rules-modal .rules-content-static, #cx-rules-modal .rules-content-static");
  if (!box || box.dataset.structured) return;
  box.dataset.structured = "true";
  const grid = el("div", { className: "m-rules-grid" });
  let section = null;
  for (const node of [...box.children]) {
    if (node.tagName === "H4") {
      const icon = RULE_ICONS[node.textContent.trim().toLowerCase()];
      section = el("section", { className: "m-rule" });
      if (icon) node.prepend(el("img", { attrs: { src: `assets/illustration/${icon}.png`, alt: "" } }));
      grid.append(section);
    }
    if (section) section.append(node);
  }
  box.append(grid);
}

function buildDecor() {
  const scene = el("div", { attrs: { id: "modern-scene", "aria-hidden": "true" } }, [
    el("div", { className: "m-stars" }),
    el("div", { className: "m-moon" }, [el("span", { className: "m-moon-glow" }), el("span", { className: "m-moon-body" })]),
    mountain()
  ]);
  // Règles et classement restent à un clic : ils ouvrent les fenêtres de la
  // page (boutons Classic masqués, mais toujours là)
  const shortcut = (action, icon, label) => {
    const run = findAction(action);
    if (!run) return null;
    return el("button", { attrs: { type: "button", "aria-label": label }, on: { click: run } }, [
      el("img", { attrs: { src: `assets/illustration/${icon}.png`, alt: "" } }),
      el("span", { className: "m-label", text: label })
    ]);
  };
  // Lien Admin, visible de l'équipe seulement
  const admin = el("a", { attrs: { href: "admin.html", hidden: "" } }, [el("span", { text: "🛠" }), el("span", { className: "m-label", text: "Admin" })]);
  const showAdmin = (profile) => (admin.hidden = !isAdmin(profile));
  showAdmin(player.profile);
  player.onChange(showAdmin);
  const nav = el("nav", { attrs: { id: "modern-nav", "aria-label": "Menu" } }, [
    el("a", { attrs: { href: "index.html#modes" } }, [el("span", { text: "◂" }), el("span", { className: "m-label", text: "Menu" })]),
    el("button", { attrs: { type: "button", "aria-label": "Pause" }, on: { click: openPause } }, [
      el("span", { className: "m-pause-icon", text: "❚❚" }),
      el("span", { className: "m-label", text: "Pause" })
    ]),
    el("span", { className: "m-gap" }),
    admin,
    shortcut("rules", "journal", "Rules"),
    shortcut("rankings", "goldflag", "Rankings")
  ].filter(Boolean));
  const hint = el("div", { attrs: { id: "modern-hint", "aria-hidden": "true" } }, [el("b", { text: "Esc" }), "Pause"]);
  document.body.prepend(scene, nav);
  document.body.append(hint);

  // Côté joué (A-Side / B-Side) sous le titre, tenu à jour
  const title = document.querySelector("#main-content-column h1");
  if (title) {
    // Le titre devient le nom du jeu (le Classic affiche « Celestedle » partout)
    title.dataset.classicTitle = title.textContent;
    title.textContent = gameName();
    const side = el("p", { attrs: { id: "modern-side" } });
    title.after(side);
    const update = () => {
      const mode = currentMode();
      side.textContent = mode === "challenge" ? (document.body.dataset.challengeVariant ?? SIDES.challenge) : SIDES[mode] ?? mode;
      side.dataset.mode = mode;
      updateTabTitle();
    };
    update();
    const switcher = document.getElementById("mode-switch");
    if (switcher) new MutationObserver(update).observe(switcher, { attributes: true, subtree: true, attributeFilter: ["aria-pressed"] });
    new MutationObserver(update).observe(document.body, { attributes: true, attributeFilter: ["class", "data-challenge-variant"] });
  }
  document.addEventListener("keydown", onKey, true);
}

// ===== Menu pause =====
// ===== Options du menu pause : les mêmes que dans le menu (menu.js) =====
// Chaque réglage s'applique tout de suite à la page et se retient dans le
// navigateur. Les cases de la fenêtre Options du Classic suivent.
function syncCheckbox(id, on) {
  const box = document.getElementById(id);
  if (box) box.checked = on;
}
const GAME_OPTIONS = [
  { label: "Modern game pages", key: KEYS.modernUi, fallback: true, apply: (on) => (syncCheckbox("toggle-modern-checkbox", on), applyInterface(on)) },
  { label: "Celeste theme", key: KEYS.celesteTheme, fallback: true, apply: (on) => (syncCheckbox("toggle-theme-checkbox", on), document.body.classList.toggle("theme-celeste", on)) },
  {
    label: "Show timer",
    key: KEYS.showTimer,
    fallback: true,
    apply: (on) => (syncCheckbox("toggle-timer-checkbox", on), document.getElementById("game-timer-badge")?.toggleAttribute("hidden", !on))
  },
  {
    label: "Bird cursor",
    key: KEYS.customCursor,
    fallback: true,
    apply: (on) => {
      syncCheckbox("toggle-cursor-checkbox", on);
      document.body.classList.toggle("no-custom-cursor", !on);
      const cursor = document.getElementById("custom-cursor");
      if (cursor) cursor.style.display = on ? "block" : "none";
    }
  },
  { label: "Colorblind mode", key: KEYS.colorblind, fallback: false, apply: (on) => (syncCheckbox("toggle-colorblind-checkbox", on), document.body.classList.toggle("colorblind", on)) },
  { label: "Sky", key: KEYS.timeSky, choices: SKY_CHOICES, current: skySetting, apply: applySky },
  { label: "Keyboard hints", key: KEYS.keyHints, fallback: true, apply: (on) => document.documentElement.classList.toggle("no-key-hints", !on) },
  { label: "Sounds", key: KEYS.sounds, fallback: false, apply: (on) => on && playSound("confirm") },
  { label: "Performance mode", key: KEYS.performance, fallback: false, apply: (on) => document.documentElement.classList.toggle("perf", on) }
];

function optionItems() {
  const rows = GAME_OPTIONS.map((row) => {
    if (row.choices) {
      return {
        label: row.label,
        value: row.choices.find(([id]) => id === row.current())[1],
        run: (step = 1) => {
          const at = row.choices.findIndex(([id]) => id === row.current());
          storage.set(row.key, row.choices[(at + step + row.choices.length) % row.choices.length][0]);
          row.apply();
        }
      };
    }
    const on = storage.getBool(row.key, row.fallback);
    return {
      label: row.label,
      value: on ? "On" : "Off",
      run: () => {
        storage.set(row.key, String(!on));
        row.apply(!on);
      }
    };
  });
  return [...rows, { label: "Back", run: () => showPauseView("main") }];
}

function showPauseView(view) {
  pause.view = view;
  pause.index = 0;
  pause.querySelector("h2").textContent = view === "options" ? "Options" : "Paused";
  renderPause();
}

function pauseItems() {
  if (pause?.view === "options") return optionItems();
  // Les autres côtés proposés par la page (la C-Side de Connections seulement
  // si le joueur y a accès : son bouton est alors visible)
  // Daily Challenge : pas d'autre côté (son sélecteur est caché)
  const others = [...document.querySelectorAll("#mode-switch [data-mode]")]
    .filter((btn) => currentMode() !== "challenge" && !btn.hidden && btn.dataset.mode !== currentMode())
    .map((btn) => btn.dataset.mode);
  const item = (label, action) => {
    const run = findAction(action);
    return run && { label, run: () => (closePause(), run()) };
  };
  return [
    { label: "Resume", run: closePause },
    item("Rules", "rules"),
    item("Rankings", "rankings"),
    { label: "Options", run: () => showPauseView("options") },
    ...others.map((other) => ({
      label: `Switch to ${SIDE_NAMES[other] ?? other}`,
      run: () => {
        closePause();
        document.querySelector(`#mode-switch [data-mode='${other}']`)?.click();
      }
    })),
    { label: "Return to menu", run: () => (location.href = "index.html#modes") }
  ].filter(Boolean);
}

function renderPause() {
  const list = pause.querySelector("ul");
  clear(list);
  pauseItems().forEach((item, i) => {
    const li = el("li", { className: i === pause.index ? "selected" : "" }, [
      el("span", { text: item.label }),
      item.value === undefined ? null : el("span", { className: "value", text: item.value })
    ]);
    li.addEventListener("click", () => {
      pause.index = i;
      item.run();
      // Un réglage vient de changer : on réaffiche sa valeur
      if (isOpen()) renderPause();
    });
    // Survol : on déplace seulement la sélection (reconstruire la liste ici
    // ferait rater le clic en cours)
    li.addEventListener("mouseenter", () => {
      pause.index = i;
      [...list.children].forEach((node, at) => node.classList.toggle("selected", at === i));
    });
    list.append(li);
  });
}

function openPause() {
  if (!pause) {
    pause = el("div", { attrs: { id: "modern-pause", role: "dialog", "aria-modal": "true", "aria-label": "Pause" } }, [
      el("h2", { text: "Paused" }),
      el("ul")
    ]);
    pause.addEventListener("click", (e) => {
      if (e.target === pause) closePause();
    });
    document.body.append(pause);
  }
  document.activeElement?.blur?.();
  pause.hidden = false;
  showPauseView("main");
}

function closePause() {
  if (pause) pause.hidden = true;
}

const isOpen = () => pause && !pause.hidden;

function onKey(event) {
  if (!document.documentElement.classList.contains("ui-modern")) return;
  if (isOpen()) {
    const items = pauseItems();
    keySound(event.key);
    const moves = { ArrowUp: -1, ArrowDown: 1 };
    if (event.key in moves) pause.index = (pause.index + moves[event.key] + items.length) % items.length;
    else if (event.key === "Enter") items[pause.index].run();
    else if ((event.key === "ArrowLeft" || event.key === "ArrowRight") && items[pause.index].value !== undefined) items[pause.index].run(event.key === "ArrowLeft" ? -1 : 1);
    else if (event.key === "Escape") pause.view === "options" ? showPauseView("main") : closePause();
    else return;
    event.preventDefault();
    event.stopPropagation();
    if (isOpen()) renderPause();
    return;
  }
  if (event.key !== "Escape") return;
  if (endScreen && !endScreen.hidden) {
    event.preventDefault();
    closeEnd();
    return;
  }
  // Échap ferme d'abord une fenêtre ouverte ou la liste de suggestions
  if (document.querySelector(".rules-modal:not(.hidden)")) return;
  if ([...document.querySelectorAll(".suggestions-box")].some((box) => box.style.display === "block")) return;
  event.preventDefault();
  openPause();
}

// ===== Écran de fin, façon « chapitre terminé » =====
// Les jeux annoncent la fin d'une partie (js/game-end.js) ; en Modern, on
// affiche un écran de bilan par-dessus la page : titre, réponse, essais /
// indices / temps qui défilent, prochaine partie, et de quoi partager.
let endScreen = null;

const END_TITLES = { won: "Summit reached!", lost: "Fell short…", forfeit: "Gave up…" };

function countUp(node, target) {
  const end = Number(target);
  if (!Number.isFinite(end) || end <= 0 || matchMedia("(prefers-reduced-motion: reduce)").matches) {
    node.textContent = String(target);
    return;
  }
  const started = performance.now();
  const step = (now) => {
    const t = Math.min(1, (now - started) / 700);
    node.textContent = String(Math.round(end * (1 - (1 - t) ** 3)));
    if (t < 1) requestAnimationFrame(step);
  };
  node.textContent = "0";
  setTimeout(() => requestAnimationFrame(step), 450);
}

// Titre de l'onglet : le jeu et le côté, avec une coche (ou une croix) quand
// la partie vient de se finir, pour le voir depuis un autre onglet
const endedModes = new Map();
function updateTabTitle() {
  if (!document.documentElement.classList.contains("ui-modern")) return;
  const mode = currentMode();
  const side = mode === "challenge" ? (document.body.dataset.challengeVariant ?? "Today") : SIDE_NAMES[mode] ?? "A-Side";
  const mark = endedModes.has(mode) ? (endedModes.get(mode) ? "✓ " : "✗ ") : "";
  document.title = `${mark}${gameName()} · ${side}`;
}

function showEnd(detail) {
  const SIDE_MODES = { a: "normal", b: "hard", c: "custom", challenge: "challenge" };
  if (!detail.practice) endedModes.set(SIDE_MODES[detail.side] ?? "normal", detail.status === "won");
  updateTabTitle();
  if (!document.documentElement.classList.contains("ui-modern")) return;
  closePause();
  const won = detail.status === "won";
  const side = { a: "A-Side", b: "B-Side", c: "C-Side", challenge: detail.sideLabel ?? "Daily Challenge" }[detail.side] ?? "A-Side";
  const kicker = `${gameName()} · ${side}${detail.practice ? ` · ${detail.practiceLabel ?? "Practice"}` : ""}`;

  const stats = detail.stats.map((stat, i) => {
    const value = el("strong", { text: String(stat.value) });
    countUp(value, stat.value);
    return el("div", { className: "m-end-stat", attrs: { style: `--i: ${i}` } }, [
      el("img", { attrs: { src: `assets/illustration/${stat.icon}.png`, alt: "" } }),
      value,
      el("span", { text: stat.label })
    ]);
  });

  const answer = detail.answer
    ? el("div", { className: "m-end-answer" }, [
        el("span", { className: "m-end-label", text: won ? `Today's ${detail.noun}` : "The answer was" }),
        el("div", { className: "m-end-frame" }, [el("img", { attrs: { src: detail.answer.image, alt: "" } })]),
        el("b", { text: detail.answer.name })
      ])
    : null;

  const share = el("button", { className: "m-end-btn primary", text: "Share", attrs: { type: "button" } });
  share.addEventListener("click", () => {
    detail.share?.();
    share.textContent = "Copied!";
    setTimeout(() => (share.textContent = "Share"), 2000);
  });
  const rankings = findAction("rankings");
  // L'autre côté du même jeu, en un clic (pas depuis une partie d'entraînement)
  // Depuis la B-Side ou la C-Side, on propose l'A-Side ; depuis l'A-Side, la B-Side
  const otherMode = detail.side === "a" ? "hard" : "normal";
  const otherSwitch = detail.practice || detail.side === "challenge" ? null : document.querySelector(`#mode-switch [data-mode='${otherMode}']`);
  const actions = [
    share,
    otherSwitch &&
      el("button", { className: "m-end-btn", text: `Go to ${SIDE_NAMES[otherMode]}`, attrs: { type: "button" }, on: { click: () => (closeEnd(), otherSwitch.click()) } }),
    rankings && el("button", { className: "m-end-btn", text: "Rankings", attrs: { type: "button" }, on: { click: () => (closeEnd(), rankings()) } }),
    el("a", { className: "m-end-btn", text: "Menu", attrs: { href: "index.html#modes" } }),
    el("button", { className: "m-end-btn", text: "Close", attrs: { type: "button" }, on: { click: closeEnd } })
  ].filter(Boolean);

  const next = el("span", { className: "m-end-next-time" });
  const card = el("div", { className: `m-end-card ${won ? "won" : "lost"}` }, [
    el("p", { className: "m-end-kicker", text: kicker }),
    el("div", { className: "m-end-emblem" }, [el("img", { attrs: { src: `assets/illustration/${won ? "strawberry" : "skull"}.png`, alt: "" } })]),
    el("h2", { text: END_TITLES[detail.status] ?? "Climb over" }),
    answer,
    el("div", { className: "m-end-stats" }, stats),
    detail.practice ? null : el("p", { className: "m-end-next" }, ["Next climb in ", next]),
    el("div", { className: "m-end-actions" }, actions)
  ].filter(Boolean));

  endScreen?.remove();
  endScreen = el("div", { attrs: { id: "modern-end", role: "dialog", "aria-modal": "true", "aria-label": END_TITLES[detail.status] ?? "Climb over" } }, [card]);
  endScreen.addEventListener("click", (e) => {
    if (e.target === endScreen) closeEnd();
  });
  document.body.append(endScreen);
  if (!detail.practice) {
    initNextWordTimer(next, () => {});
  }
  share.focus();
}

function closeEnd() {
  if (endScreen) endScreen.hidden = true;
}

document.addEventListener("game-end", (event) => showEnd(event.detail));

export function applyInterface(on) {
  document.documentElement.classList.toggle("ui-modern", on);
  document.documentElement.classList.toggle("no-key-hints", !storage.getBool(KEYS.keyHints, true));
  // Mode performance (option du menu) : décor sans flou ni animation
  document.documentElement.classList.toggle("perf", storage.getBool(KEYS.performance, false));
  if (on && !document.getElementById("modern-scene")) buildDecor();
  if (on) structureRules();
  if (on) startSky();
  if (!on) {
    closePause();
    closeEnd();
  }
  const title = document.querySelector("#main-content-column h1");
  if (title?.dataset.classicTitle) title.textContent = on ? gameName() : title.dataset.classicTitle;
}
