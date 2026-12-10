// Non-régression : un élément `hidden` ne doit jamais s'afficher,
// même face à une règle `display` plus spécifique. Sans garde, le
// calque spotlight (display:flex, z-index 80) recouvre le bureau en
// permanence et avale tous les clics — icônes, dock, fenêtres.
// node --test apps/web/test/css.test.mjs
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const css = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "..", "css", "desktop.css"),
  "utf8"
);

describe("calques masqués", () => {
  it("le CSS force display:none sur [hidden], avec !important", () => {
    const guard = css.match(/\[hidden\][^{]*\{([^}]*)\}/);
    assert.ok(guard, "aucune règle [hidden] dans desktop.css");
    assert.match(guard[1], /display\s*:\s*none/, "la règle [hidden] doit mettre display:none");
    assert.match(guard[1], /!important/, "la règle [hidden] doit porter !important pour battre #spotlight");
  });

  it("le projecteur reste piloté par hidden (pas d'affichage forcé ailleurs)", () => {
    assert.ok(css.includes("#spotlight"), "règle #spotlight introuvable");
    // Aucune autre règle ne doit ré-afficher [hidden].
    for (const m of css.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
      const selectors = m[1];
      const body = m[2];
      if (/\[hidden\]/.test(selectors)) continue;
      if (/display\s*:\s*none\s*!important/.test(body)) continue;
      assert.ok(
        !/\[hidden\]/.test(body),
        `règle suspecte qui touche hidden : ${selectors.trim().slice(0, 60)}`
      );
    }
  });
});
