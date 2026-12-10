// Préférences du bureau, persistées en local (fond, thème).
// Le stockage est injecté pour rester testable hors navigateur.

export const PREF_KEY = "pc.prefs";

export const DEFAULT_PREFS = Object.freeze({ wall: "nuit", theme: "dark" });

const WALLS = new Set(["nuit", "aurore", "sable"]);
const THEMES = new Set(["dark", "light"]);

export function loadPrefs(storage) {
  try {
    const raw = storage.getItem(PREF_KEY);
    if (!raw) return { ...DEFAULT_PREFS };
    const parsed = JSON.parse(raw);
    return {
      wall: WALLS.has(parsed.wall) ? parsed.wall : DEFAULT_PREFS.wall,
      theme: THEMES.has(parsed.theme) ? parsed.theme : DEFAULT_PREFS.theme,
    };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

// savePrefs retourne false (et appelle onError) quand le stockage
// refuse l'écriture : l'appelant affiche alors un avertissement
// visible au lieu de croire la préférence sauvegardée.
export function savePrefs(storage, prefs, onError) {
  try {
    storage.setItem(PREF_KEY, JSON.stringify(prefs));
    return true;
  } catch (err) {
    if (typeof onError === "function") onError(err);
    return false;
  }
}
