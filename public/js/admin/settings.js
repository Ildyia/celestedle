import { byId } from "../dom.js";
import { admin } from "./client.js";

// Champs du formulaire ↔ réglages du mode Hard. Le temps est saisi en
// minutes et enregistré en secondes.
const HARD_FIELDS = [
  { input: "hard-max-hints", field: "maxHints" },
  { input: "hard-max-tries", field: "maxTries", unlimited: true },
  { input: "hard-time-limit", field: "timeLimitSeconds", unlimited: true, minutes: true },
  { input: "hard-suggestion-chars", field: "suggestionMinChars" }
];

function fill({ repeatDelayDays, modes }) {
  byId("repeat-delay-input").value = repeatDelayDays;
  for (const { input, field, minutes } of HARD_FIELDS) {
    const value = modes.hard[field];
    byId(input).value = value === null ? 0 : minutes ? value / 60 : value;
  }
}

function readHardRules() {
  return Object.fromEntries(
    HARD_FIELDS.map(({ input, field, minutes }) => {
      const value = Number(byId(input).value);
      return [field, minutes ? Math.round(value * 60) : value];
    })
  );
}

// Onglet Réglages : renvoie la fonction qui recharge les valeurs actuelles
export function bindSettings({ notify }) {
  byId("settings-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      const saved = await admin.saveSettings({
        repeatDelayDays: Number(byId("repeat-delay-input").value),
        modes: { hard: readHardRules() }
      });
      fill(saved);
      notify("Settings saved.");
    } catch (err) {
      notify(err.message, true);
    }
  });

  // Accès au Daily Challenge : enregistré dès qu'on change la liste
  const labels = { staff: "admin team only", playtest: "open to playtesters", public: "open to everyone", closed: "closed" };
  const accessSelect = byId("challenge-access");
  accessSelect.addEventListener("change", async () => {
    try {
      const { access } = await admin.setChallengeAccess(accessSelect.value);
      notify(`The Daily Challenge is now ${labels[access]}.`);
    } catch (err) {
      notify(err.message, true);
      accessSelect.value = (await admin.challengeAccess()).access;
    }
  });

  return async () => {
    fill(await admin.settings());
    accessSelect.value = (await admin.challengeAccess()).access;
  };
}
