import { ApiError } from "./api.js";
import { el, byId, clear, openModal, closeModal } from "./dom.js";
import { capitalize, formatDuration } from "./format.js";
import { storage, KEYS } from "./storage.js";
import { player } from "./player.js";
import { renderBoard } from "./board.js";
import { renderHints, updateHintButtons } from "./hints.js";
import { GameTimer } from "./game-timer.js";
import { copyShareText } from "./share.js";
import { showToast } from "./toast.js";
import { fillRulesText } from "./rules-text.js";
import { CELESTEDLE, modeKind } from "./catalogs.js";
import { api } from "./api.js";
import { announceEnd } from "./game-end.js";

const SYNONYMS_USED_KEY = "celestedle_synonyms_used";

// Le mémorial du jeu rend hommage à celles et ceux qui ne sont pas revenus de
// la montagne : quand c'est le mot du jour, la fin de partie rappelle le
// Transgender Day of Remembrance (20 novembre)
const MEMORIAL_NAMES = ["memorial"];
const TDOR_URL = "https://tdor.translivesmatter.info/";
const DONATE_URL =
  "https://www.helloasso.com/associations/acceptess-t/formulaires/2/";

function memorialMessage() {
  const link = (href, text) =>
    el("a", { text, attrs: { href, target: "_blank", rel: "noopener" } });
  return el("div", { className: "memorial-message" }, [
    el("h3", { text: "In memory" }),
    el("p", {
      text:
        "This memorial dedicated to our siblings who perished on the climb. " +
        "Never forget all trans people who left us along the way. " +
        "Every 20 November, we commemorate the Trans Day Of Remembrance. " +
        "Please, take a moment to think of our siblings. You can see the reports of this year on the first link."
    }),
    el("div", { className: "memorial-links" }, [
      link(TDOR_URL, "Transgender Day of Remembrance reports"),
      link(
        DONATE_URL,
        "Support FAST (Trans Social Action Fund, french organization)"
      )
    ])
  ]);
}

// Reverse : noms des couleurs, comme dans les règles
const COLOUR_NAMES = { correct: "Correct", partial: "Partial", notTotallyWrong: "Not wrong", wrong: "Wrong" };

// Le Daily Challenge : la même page, avec ?challenge dans l'adresse
export function isChallengePage() {
  return new URLSearchParams(location.search).has("challenge");
}

// Partie du jour : l'état vient du serveur, la page ne fait que l'afficher.
// catalog : Celestedle, ou Celestedle branché sur un duel (voir catalogs.js, duel.js)
export class Game {
  constructor({ synonyms, suggestions, hintPicker, onFinished, catalog = CELESTEDLE }) {
    this.catalog = catalog;
    this.synonyms = synonyms;
    this.suggestions = suggestions;
    this.hintPicker = hintPicker;
    this.pickingHint = null; // indice en attente du choix d'un élément
    this.onFinished = onFinished;
    // Choix Normal / Hard partagé entre les jeux. Le Daily Challenge est un
    // jeu à part, joué sur cette page : celestedle.html?challenge
    this.mode = storage.get(KEYS.mode) === "hard" ? catalog.modes.hard : catalog.modes.normal;
    if (!catalog.duel && isChallengePage()) {
      this.mode = "challenge";
      const title = document.querySelector("#main-content-column h1");
      if (title) title.textContent = "Daily Challenge";
      document.title = "Daily Challenge - Celestedle";
    }
    this.state = null;
    this.busy = false;

    this.nodes = {
      form: byId("guess-form"),
      input: byId("element-input"),
      board: byId("guesses-body"),
      tries: byId("try-count"),
      hints: byId("active-hints-container"),
      message: byId("message-container"),
      hintBtn: byId("hint-btn"),
      giveupBtn: byId("giveup-btn"),
      shareBtn: byId("share-btn"),
      hardRules: byId("hard-rules")
    };
    this.timer = new GameTimer(byId("game-timer-display"));
    this.timer.onExpire = () => this.load();

    this.bindEvents();
  }

  bindEvents() {
    const { form, hintBtn, giveupBtn, shareBtn } = this.nodes;
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      this.submitGuess(this.nodes.input.value);
    });
    hintBtn.addEventListener("click", () => openModal("hint-modal"));
    document
      .querySelectorAll("[data-hint-type]")
      .forEach((btn) =>
        btn.addEventListener("click", () =>
          btn.dataset.hintChoose !== undefined
            ? this.chooseForHint(btn.dataset.hintType)
            : this.useHint(btn.dataset.hintType)
        )
      );
    byId("hint-pick-input").addEventListener("input", () => (byId("hint-pick-error").hidden = true));
    byId("hint-pick-form").addEventListener("submit", (e) => {
      e.preventDefault();
      this.confirmHintChoice();
    });
    giveupBtn.addEventListener("click", () => {
      this.fillForfeitModal();
      openModal("forfeit-modal");
    });
    byId("confirm-forfeit-btn")?.addEventListener("click", () =>
      this.forfeit()
    );
    shareBtn.addEventListener("click", () => this.share());
    document
      .querySelectorAll("[data-mode]")
      .forEach((btn) =>
        btn.addEventListener("click", () => this.setMode(this.catalog.modes[btn.dataset.mode]))
      );
    // Une partie Hard a pu commencer dans un autre onglet : on revérifie
    // au retour sur la page, pour ne pas laisser le mode normal ouvert à côté
    const recheck = () => {
      if (this.mode !== this.catalog.modes.hard && player.token && !document.hidden) this.load();
    };
    window.addEventListener("focus", recheck);
    document.addEventListener("visibilitychange", recheck);
  }

  async setMode(mode) {
    if (mode === this.mode || this.busy) return;
    this.mode = mode;
    storage.set(KEYS.mode, modeKind(this.catalog, mode));
    await this.load();
  }

  get isChallenge() {
    return this.mode === "challenge";
  }

  async load() {
    try {
      const state = this.isChallenge ? await api.challenge() : await this.catalog.api.game(this.mode);
      if (state.lockedBy && state.lockedBy !== this.mode) {
        showToast(
          "Your Hard game is still running: finish it (or give up) before going back to Normal.",
          4000
        );
        this.mode = state.lockedBy;
        storage.set(KEYS.mode, modeKind(this.catalog, this.mode));
        return this.load();
      }
      this.render(state);
      if (state.reset) {
        showToast(
          `The secret ${this.catalog.noun} has been changed by an admin! Your game has been reset.`,
          4000
        );
      }
    } catch (err) {
      showToast(err.message);
    }
  }

  // Synonymes tapés par le joueur, pour l'étiquette « Used synonym »
  synonymsUsed() {
    const all = storage.getJson(SYNONYMS_USED_KEY, {});
    return all[`${this.state?.date}:${this.mode}`] || {};
  }

  rememberSynonym(name, typed) {
    const key = `${this.state.date}:${this.mode}`;
    const all = storage.getJson(SYNONYMS_USED_KEY, {});
    const kept = Object.fromEntries(
      Object.entries(all).filter(([k]) => k.startsWith(this.state.date))
    );
    kept[key] = { ...(kept[key] || {}), [name]: typed };
    storage.setJson(SYNONYMS_USED_KEY, kept);
  }

  render(state) {
    this.state = state;
    const { nodes } = this;
    const playing = state.status === "playing";
    const hard = state.mode === this.catalog.modes.hard;
    const challenge = state.mode === "challenge";
    const kind = modeKind(this.catalog, state.mode);

    document.body.classList.toggle("hard-mode", hard);
    document.body.classList.toggle("challenge-mode", challenge);
    if (!this.catalog.duel) document.documentElement.dataset.side = hard ? "b" : "a";
    // Interface Modern : la variante du jour sous le titre (interface.js)
    if (challenge) document.body.dataset.challengeVariant = state.variantName;
    // Partie Hard commencée : pas de retour au mode normal avant la fin (le
    // Daily Challenge reste ouvert : il ne dévoile pas le mot Hard)
    const locked = hard && playing && Boolean(state.startedAt);
    document.querySelectorAll("[data-mode]").forEach((btn) => {
      btn.setAttribute("aria-pressed", String(btn.dataset.mode === kind));
      btn.disabled = locked && btn.dataset.mode === "normal";
      btn.title = btn.disabled ? "Finish your Hard game first" : "";
    });
    nodes.hardRules.hidden = !hard;
    this.renderChallenge(state);

    // Speedrun aux essais : le compteur porte sur toute la partie
    nodes.tries.textContent =
      challenge && state.variant === "reverse"
        ? state.round?.kind === "find"
          ? `${state.tries}/${state.rules.findTries}`
          : state.totalTries
        : challenge && state.rules.totalTries
        ? `${state.totalTries}/${state.rules.totalTries}`
        : state.rules.maxTries
          ? `${state.tries}/${state.rules.maxTries}`
          : state.tries;
    renderBoard(nodes.board, state, this.synonymsUsed(), this.catalog);
    renderHints(nodes.hints, state.hints, this.catalog);
    updateHintButtons(state);
    this.timer.update(state);
    this.suggestions.setRules({
      enabled: playing,
      minChars: state.rules.suggestionMinChars,
      showAll: state.rules.showAllList
    });
    if (!challenge) fillRulesText(state.mode, state.rules, this.catalog.hintNames);

    // Reverse, manche « couleurs » : pas de nom à taper
    nodes.form.hidden = !playing || (challenge && state.round?.kind === "colours");
    document.body.classList.toggle("reverse-colours", challenge && playing && state.round?.kind === "colours");
    nodes.hintBtn.hidden = !playing || challenge;
    nodes.giveupBtn.hidden = !playing;
    // Speedrun et Streak : on s'arrête en gardant son score
    nodes.giveupBtn.querySelector("span").textContent = challenge && state.variant !== "marathon" ? "Stop" : "Give Up";
    nodes.shareBtn.hidden = playing || Boolean(this.catalog.duel);
    // Duel : la fin est annoncée par son panneau (js/duel.js)
    if (this.catalog.duel) return;
    if (challenge) return this.announceChallengeEnd(state);
    this.renderEndMessage(state);
    announceEnd(state.mode, state.status, () => ({
      side: hard ? "b" : "a",
      stats: [
        { icon: "normalflag", value: state.tries, label: state.tries === 1 ? "Try" : "Tries" },
        { icon: "assist", value: state.hints.length, label: state.hints.length === 1 ? "Hint" : "Hints" },
        { icon: "time", value: formatDuration(state.elapsedSeconds), label: "Time" }
      ],
      answer: state.solution?.nom && { name: capitalize(state.solution.nom), image: this.catalog.imageUrl(state.solution.nom) },
      noun: this.catalog.noun,
      share: () => nodes.shareBtn.click()
    }));
  }

  // Daily Challenge : variante du jour, progression et éléments trouvés
  renderChallenge(state) {
    const panel = byId("challenge-panel");
    if (!panel) return;
    panel.hidden = state.mode !== "challenge";
    if (panel.hidden) return;
    const { rules, found } = state;
    byId("challenge-name").textContent = state.variantName;
    byId("challenge-summary").textContent = state.summary;
    // Paliers : la fraise, puis la golden berry. Fraise en poche (hors
    // Marathon) : on dit qu'on peut continuer, ou s'arrêter
    const goldenGoal = rules.goldenMaxTries ? `🌟 in ${rules.goldenMaxTries} tries or fewer` : rules.golden ? `🌟 at ${rules.golden}` : "";
    const playing = state.status === "playing";
    const goal =
      playing && state.variant !== "marathon" && found >= rules.goal
        ? rules.golden && found < rules.golden
          ? `🍓 earned! Keep going for the golden berry (${rules.golden}), or Stop to keep it`
          : `🍓 earned${rules.golden && found >= rules.golden ? ", golden berry reached 🌟" : ""}! Stop whenever you like`
        : `🍓 at ${rules.goal}${goldenGoal ? ` · ${goldenGoal}` : ""}`;
    const progress = {
      marathon: () => `Element ${Math.min(found + 1, rules.count)} of ${rules.count} · ${state.totalTries} ${state.totalTries === 1 ? "try" : "tries"} so far · ${goldenGoal}`,
      "speedrun-time": () => `Found: ${found} · ${goal}`,
      "speedrun-tries": () => `Found: ${found} · ${state.triesLeft} ${state.triesLeft === 1 ? "try" : "tries"} left · ${goal}`,
      streak: () => `Streak: ${found} · ${state.triesLeft} ${state.triesLeft === 1 ? "try" : "tries"} left for this one · ${goal}`,
      reverse: () => {
        const round = state.round;
        const head = `Round ${Math.min(state.item + 1, rules.count)} of ${rules.count} · ${found} cleared · ${goal}`;
        if (!round) return head;
        return round.kind === "find"
          ? `${head}. Name an element that would get exactly these colours on the board below (${round.triesLeft} ${round.triesLeft === 1 ? "try" : "tries"} left).`
          : `${head}. Which colours would this guess get? One try.`;
      }
    }[state.variant];
    byId("challenge-progress").textContent = progress ? progress() : "";
    this.renderChallengeBoard(state);
    const list = byId("challenge-found");
    clear(list);
    this.renderColoursRound(state);
    if (state.variant === "reverse") {
      list.append(...state.rounds.map((r, i) => this.reverseChip(r, i)));
      return;
    }
    list.append(
      ...state.foundElements.map((f) =>
        el("span", { className: "challenge-chip", attrs: { title: `${capitalize(f.nom)}: ${f.tries} ${f.tries === 1 ? "try" : "tries"}` } }, [
          el("img", { attrs: { src: this.catalog.imageUrl(f.nom), alt: "" } }),
          el("span", { text: capitalize(f.nom) })
        ])
      )
    );
  }

  // Fin de partie : le classement du jour, sous le récapitulatif (top 5 et
  // sa place). Chargé une fois par partie finie.
  async renderChallengeBoard(state) {
    const box = byId("challenge-board");
    if (!box) return;
    if (state.status === "playing") {
      box.hidden = true;
      this.boardFor = null;
      return;
    }
    const key = `${state.wordId}:${state.status}`;
    if (this.boardFor === key) return;
    this.boardFor = key;
    let board;
    try {
      board = await api.leaderboard("daily", "challenge");
    } catch {
      box.hidden = true;
      return;
    }
    const top = board.top.slice(0, 5);
    const me = board.me && !top.some((e) => e.isMe) ? board.me : null;
    const line = (e) =>
      el("li", { className: e.isMe ? "is-me" : "" }, [
        el("span", { className: "board-rank", text: `#${e.rank}` }),
        el("span", { className: "board-name", text: e.isMe ? `${e.player.name} (you)` : e.player.name }),
        el("span", { className: "board-score", text: `${e.found}${e.golden ? " 🌟" : " 🍓"} · ${e.tries} ${e.tries === 1 ? "try" : "tries"} · ${formatDuration(e.seconds)}` })
      ]);
    box.replaceChildren(
      el("strong", { text: "Today's ranking" }),
      top.length
        ? el("ol", {}, [...top.map(line), me ? el("li", { className: "board-gap", text: "…" }) : null, me ? line(me) : null])
        : el("p", { className: "small-subtext", text: "Nobody has the strawberry yet today." }),
      el("p", { className: "small-subtext", text: "Only strawberries are ranked. Full ranking in the Leaderboard." })
    );
    box.hidden = false;
  }

  // Reverse : une manche jouée (réussie ou non), avec ce qu'elle cachait
  reverseChip(round, index) {
    const name = capitalize(round.target.nom);
    const title =
      round.kind === "find"
        ? round.success
          ? `Round ${index + 1}: ${capitalize(round.answer.nom)} fits${round.answer.nom === round.target.nom ? "" : ` (the hidden one was ${name})`}`
          : `Round ${index + 1}: the hidden element was ${name}`
        : `Round ${index + 1}: ${capitalize(round.guess.nom)} against ${name} gets ${this.catalog.categories
            .map((c) => `${this.catalog.labels[c]} ${COLOUR_NAMES[round.colours[c]]}`)
            .join(", ")}`;
    return el("span", { className: `challenge-chip ${round.success ? "cleared" : "missed"}`, attrs: { title } }, [
      el("span", { text: round.success ? "✓" : "✕" }),
      el("img", { attrs: { src: this.catalog.imageUrl(round.target.nom), alt: "" } }),
      el("span", { text: name }),
      round.kind === "colours"
        ? el(
            "span",
            { className: "colour-dots" },
            this.catalog.categories.map((c) => el("span", { className: `color-box ${round.colours[c]}` }))
          )
        : null
    ]);
  }

  // Reverse, manche « couleurs » : l'élément cherché, l'essai, et une case à
  // choisir par catégorie (un clic fait tourner les couleurs)
  renderColoursRound(state) {
    const form = byId("challenge-colours");
    if (!form) return;
    const round = state.status === "playing" && state.round?.kind === "colours" ? state.round : null;
    form.hidden = !round;
    clear(form);
    if (!round) return;
    const key = `${state.wordId}:${round.index}`;
    if (this.coloursKey !== key) {
      this.coloursKey = key;
      this.colourPicks = {};
    }
    const thumb = (nom) => el("img", { attrs: { src: this.catalog.imageUrl(nom), alt: "" } });
    const cells = this.catalog.categories.map((category) => {
      const pick = this.colourPicks[category];
      return el(
        "button",
        {
          className: `colour-pick ${pick ?? "unset"}`,
          attrs: { type: "button", "aria-label": `${this.catalog.labels[category]}: ${pick ? COLOUR_NAMES[pick] : "not chosen"}` },
          on: {
            click: () => {
              const list = state.rules.colours;
              this.colourPicks[category] = list[(list.indexOf(pick) + 1) % list.length];
              this.renderColoursRound(state);
            }
          }
        },
        [el("small", { text: this.catalog.labels[category] }), el("span", { text: pick ? COLOUR_NAMES[pick] : "?" })]
      );
    });
    const ready = this.catalog.categories.every((c) => this.colourPicks[c]);
    form.append(
      el("p", { className: "colours-pair" }, [
        el("span", {}, ["Hidden element: ", thumb(round.target.nom), el("strong", { text: capitalize(round.target.nom) })]),
        el("span", {}, ["Guess: ", thumb(round.guess.nom), el("strong", { text: capitalize(round.guess.nom) })])
      ]),
      el("div", { className: "colours-row" }, cells),
      el("button", { className: "colours-check", attrs: { type: "submit", disabled: ready ? null : "" }, text: ready ? "Check" : "Tap each box to pick its colour" })
    );
    form.onsubmit = (e) => {
      e.preventDefault();
      if (ready) this.submitColours({ ...this.colourPicks });
    };
  }

  async submitColours(colours) {
    if (this.busy) return;
    this.busy = true;
    try {
      await player.ensure();
      const { state, correct } = await api.challengeColours(colours, this.state?.wordId);
      const done = state.rounds[state.rounds.length - 1];
      if (correct) {
        showToast("Right colours! Round cleared.");
        window.confetti?.({ particleCount: 40, spread: 50, origin: { y: 0.7 } });
      } else {
        showToast(`Not quite: ${this.catalog.categories.map((c) => `${this.catalog.labels[c]} ${COLOUR_NAMES[done.colours[c]]}`).join(", ")}.`, 5000);
      }
      this.render(state);
      if (state.status !== "playing") this.finished(state);
    } catch (err) {
      if (err instanceof ApiError && (err.status === 409 || err.details?.wordChanged)) await this.load();
      showToast(err.message);
    } finally {
      this.busy = false;
    }
  }

  // Fin du Daily Challenge : message, écran de fin (Modern)
  announceChallengeEnd(state) {
    clear(this.nodes.message);
    const won = state.status === "won";
    // Appelé à chaque rendu : l'écran de fin (Modern) ne s'affiche qu'au
    // passage de « playing » à la fin
    announceEnd(`challenge-${state.variant}`, state.status, () => ({
      side: "challenge",
      sideLabel: `Daily Challenge · ${state.variantName}`,
      stats: [
        { icon: "strawberry", value: state.found, label: state.variant === "reverse" ? "Rounds" : "Found" },
        { icon: "normalflag", value: state.totalTries, label: state.totalTries === 1 ? "Try" : "Tries" },
        { icon: "time", value: formatDuration(state.elapsedSeconds), label: "Time" }
      ],
      answer: !won && state.solution && { name: capitalize(state.solution.nom), image: this.catalog.imageUrl(state.solution.nom) },
      noun: this.catalog.noun,
      share: () => this.nodes.shareBtn.click()
    }));
    if (state.status === "playing") return;
    const tries = `${state.totalTries} ${state.totalTries === 1 ? "try" : "tries"}`;
    const score =
      state.variant === "reverse"
        ? `${state.found} of ${state.rules.count} rounds cleared (${formatDuration(state.elapsedSeconds)}).`
        : state.variant === "marathon"
        ? won
          ? `All ${state.found} elements found in ${tries} and ${formatDuration(state.elapsedSeconds)}.`
          : `${state.found} of ${state.rules.count} elements found.`
        : `${state.found} element${state.found === 1 ? "" : "s"} found (${tries}, ${formatDuration(state.elapsedSeconds)}).`;
    const missed = state.solution ? [" You were looking for ", el("strong", { text: capitalize(state.solution.nom) }), "."] : [];
    this.nodes.message.append(
      el("div", { className: won ? "win-message" : "lose-message" }, [
        el("h2", { text: state.golden ? `${state.variantName}: golden berry! 🌟` : won ? `${state.variantName} cleared! 🍓` : `${state.variantName} over` }),
        el("div", {}, [
          score,
          ...missed,
          won ? "" : ` The strawberry needs ${state.rules.goal}${state.variant === "marathon" ? " (all of them)" : ""}.`,
          won && !state.golden
            ? state.rules.goldenMaxTries
              ? ` The golden berry needs ${state.rules.goldenMaxTries} tries or fewer.`
              : state.rules.golden
              ? ` The golden berry needs ${state.rules.golden}.`
              : ""
            : ""
        ])
      ])
    );
  }

  // Fenêtre « Give up » : arrêter le Daily Challenge garde le score
  fillForfeitModal() {
    const challenge = this.isChallenge;
    const marathon = this.state?.variant === "marathon";
    byId("forfeit-title").textContent = challenge && !marathon ? "Stop here?" : "Give up?";
    byId("forfeit-text").textContent = !challenge
      ? "Are you sure you want to forfeit today's Celestedle and reveal the secret answer?"
      : marathon
        ? "Give up today's Marathon? It ends here and counts as a loss."
        : this.state?.variant === "reverse"
          ? `End today's Reverse with ${this.state.found} round(s) cleared? You can't play it again today.`
          : `End today's ${this.state?.variantName ?? "challenge"} with ${this.state?.found ?? 0} element(s) found? You can't play it again today.`;
    byId("confirm-forfeit-label").textContent = challenge && !marathon ? "Yes, stop" : "Yes, Forfeit";
  }

  renderEndMessage(state) {
    clear(this.nodes.message);
    if (state.status === "playing") return;

    const time = formatDuration(state.elapsedSeconds);
    const hints = `${state.hints.length} hint${state.hints.length === 1 ? "" : "s"}`;
    const answer = el("strong", { text: capitalize(state.solution?.nom) });
    const content = {
      won: {
        className: "win-message",
        title: "GG! Victory! 🎉",
        body: [
          `You found the secret ${this.catalog.noun} in `,
          el("strong", { text: String(state.tries) }),
          ` ${state.tries === 1 ? "try" : "tries"} and `,
          el("strong", { text: time }),
          `, with ${hints}.`
        ]
      },
      forfeit: {
        className: "lose-message",
        title: "Nice try... Aba(n)ddon! ❌",
        body: [
          `You didn't find today's ${this.catalog.title}! The answer was `,
          answer,
          ` (time: ${time}, ${hints}).`
        ]
      },
      lost: {
        className: "lose-message",
        title:
          state.tries >= (state.rules.maxTries ?? Infinity)
            ? "Out of tries! ❌"
            : "Time's up! ⏳",
        body: [
          "The answer was ",
          answer,
          `. Come back tomorrow for a new Hard ${this.catalog.noun === "element" ? "word" : this.catalog.noun}.`
        ]
      }
    }[state.status];

    this.nodes.message.append(
      el("div", { className: content.className }, [
        el("h2", { text: content.title }),
        el("div", {}, content.body)
      ])
    );
    if (MEMORIAL_NAMES.includes(state.solution?.nom?.toLowerCase()))
      this.nodes.message.append(memorialMessage());
  }

  shake() {
    this.nodes.input.classList.add("shake");
    setTimeout(() => this.nodes.input.classList.remove("shake"), 400);
  }

  async submitGuess(rawInput) {
    if (this.busy || !rawInput.trim()) return;
    this.busy = true;
    const { guess, synonymOf } = this.synonyms.resolve(rawInput);
    try {
      await player.ensure();
      const { state, guess: result, rejected, correct } = this.isChallenge
        ? await api.challengeGuess(guess, this.state?.wordId)
        : await this.catalog.api.guess(this.mode, guess, this.state?.wordId);
      this.suggestions.hide();
      if (rejected && this.isChallenge) {
        // Streak : un essai incohérent est refusé et coûte un essai
        this.shake();
        showToast(`${state.status === "playing" ? "" : "Streak over: "}${rejected.message} (-1 try)`, 4000);
      } else if (state.variant === "reverse") {
        // Reverse, manche « trouver » : l'élément colle au tableau, ou pas
        this.nodes.input.value = "";
        const last = state.rounds[state.rounds.length - 1];
        const typed = capitalize(guess.trim());
        if (correct) {
          showToast(`${typed} fits! Round cleared.`);
          window.confetti?.({ particleCount: 40, spread: 50, origin: { y: 0.7 } });
        } else if (state.round?.kind === "find" && state.round.index === this.state?.round?.index) {
          this.shake();
          showToast(`${typed} wouldn't get these colours. ${state.round.triesLeft} ${state.round.triesLeft === 1 ? "try" : "tries"} left.`, 3000);
        } else {
          showToast(`Round lost: the hidden element was ${capitalize(last.target.nom)}.`, 4000);
        }
      } else if (rejected) {
        // Hard : essai incohérent, refusé mais compté
        this.shake();
        showToast(`${rejected.message} (-1 try)`, 4000);
      } else {
        if (synonymOf) this.rememberSynonym(result.nom, synonymOf);
        this.nodes.input.value = "";
        // Daily Challenge : élément trouvé, on passe au suivant
        if (correct && state.status === "playing") {
          showToast(`${capitalize(result.nom)} found! Next one…`);
          window.confetti?.({ particleCount: 40, spread: 50, origin: { y: 0.7 } });
        }
      }
      this.render(state);
      if (state.status !== "playing") this.finished(state);
    } catch (err) {
      this.shake();
      if (
        err instanceof ApiError &&
        err.status === 409 &&
        (/over/.test(err.message) || err.details?.lockedBy || err.details?.wordChanged)
      ) {
        await this.load();
      }
      showToast(err.message, err.status === 422 ? 4000 : 2400);
    } finally {
      this.busy = false;
    }
  }

  // Indice qui demande un élément : fenêtre de choix avec suggestions
  chooseForHint(type) {
    closeModal("hint-modal");
    this.pickingHint = type;
    const input = byId("hint-pick-input");
    input.value = "";
    byId("hint-pick-error").hidden = true;
    openModal("hint-pick-modal");
    input.focus();
  }

  async confirmHintChoice() {
    const input = byId("hint-pick-input");
    const error = byId("hint-pick-error");
    // Synonymes acceptés, comme pour un essai
    const { guess } = this.synonyms.resolve(input.value);
    if (!this.hintPicker.elements.some((e) => e.nom.toLowerCase() === guess.trim().toLowerCase())) {
      error.textContent = `Unknown ${this.catalog.noun}. Pick one from the list.`;
      error.hidden = false;
      return;
    }
    closeModal("hint-pick-modal");
    this.hintPicker.hide();
    await this.useHint(this.pickingHint, guess.trim());
  }

  async useHint(type, choice) {
    closeModal("hint-modal");
    try {
      await player.ensure();
      this.render(await this.catalog.api.hint(this.mode, type, this.state?.wordId, choice));
    } catch (err) {
      if (err instanceof ApiError && (err.details?.lockedBy || err.details?.wordChanged)) await this.load();
      showToast(err.message);
    }
  }

  async forfeit() {
    closeModal("forfeit-modal");
    try {
      await player.ensure();
      const state = this.isChallenge
        ? await api.challengeStop(this.state?.wordId)
        : await this.catalog.api.forfeit(this.mode, this.state?.wordId);
      this.render(state);
      this.finished(state);
    } catch (err) {
      if (err instanceof ApiError && err.details?.wordChanged) await this.load();
      showToast(err.message);
    }
  }

  finished(state) {
    if (state.status === "won" && window.confetti) {
      window.confetti({ particleCount: 150, spread: 80, origin: { y: 0.6 } });
    }
    this.onFinished?.(state);
  }

  // Daily Challenge : le score, sans dévoiler les éléments
  async shareChallenge() {
    const s = this.state;
    if (s.variant === "reverse") {
      const marks = s.rounds.map((r) => (r.success ? "🟩" : "🟥")).join("");
      const text = `Celestedle Daily Challenge · Reverse ${s.date}\n${s.golden ? "🌟" : s.status === "won" ? "🍓" : "💀"} ${s.found}/${s.rules.count} rounds · ⏱️ ${formatDuration(s.elapsedSeconds)}\n${marks}\n\n${this.catalog.siteUrl}`;
      await navigator.clipboard.writeText(text);
      return;
    }
    const line =
      s.variant === "marathon"
        ? `${s.found}/${s.rules.count} in ${s.totalTries} tries`
        : `${s.found} element${s.found === 1 ? "" : "s"} found in ${s.totalTries} tries`;
    const tries = s.foundElements.map((f) => (f.tries === 1 ? "🟩" : f.tries <= 3 ? "🟨" : "🟧")).join("");
    const text = `Celestedle Daily Challenge · ${s.variantName} ${s.date}\n${s.golden ? "🌟" : s.status === "won" ? "🍓" : "💀"} ${line} · ⏱️ ${formatDuration(s.elapsedSeconds)}\n${tries}\n\n${this.catalog.siteUrl}`;
    await navigator.clipboard.writeText(text);
  }

  async share() {
    try {
      if (this.isChallenge) await this.shareChallenge();
      else await copyShareText(this.state, this.catalog);
      this.nodes.shareBtn.textContent = "Copied!";
    } catch {
      this.nodes.shareBtn.textContent = "Copy failed";
    }
    setTimeout(() => (this.nodes.shareBtn.textContent = "Share"), 2000);
  }
}
