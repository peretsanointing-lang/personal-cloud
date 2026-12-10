// node --test apps/web/test/
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { loadPrefs, savePrefs, DEFAULT_PREFS } from "../js/store.mjs";

function memStore(initial = {}) {
  const data = { ...initial };
  return {
    getItem: (k) => (k in data ? data[k] : null),
    setItem: (k, v) => {
      data[k] = String(v);
    },
  };
}

describe("preferences", () => {
  it("retourne les défauts sans stockage", () => {
    assert.deepEqual(loadPrefs(memStore()), DEFAULT_PREFS);
  });

  it("relit des préférences valides", () => {
    const store = memStore({ "pc.prefs": JSON.stringify({ wall: "sable", theme: "light" }) });
    assert.deepEqual(loadPrefs(store), { wall: "sable", theme: "light" });
  });

  it("répare les valeurs inconnues ou corrompues", () => {
    const bad = memStore({ "pc.prefs": JSON.stringify({ wall: "nope", theme: "nope" }) });
    assert.deepEqual(loadPrefs(bad), DEFAULT_PREFS);
    const corrupt = memStore({ "pc.prefs": "{oups" });
    assert.deepEqual(loadPrefs(corrupt), DEFAULT_PREFS);
  });

  it("sauvegarde et relit", () => {
    const store = memStore();
    assert.equal(savePrefs(store, { wall: "aurore", theme: "dark" }), true);
    assert.deepEqual(loadPrefs(store), { wall: "aurore", theme: "dark" });
  });

  it("signale une écriture refusée au lieu de se taire", () => {
    const failing = {
      getItem: () => null,
      setItem: () => {
        throw new DOMException("quota exceeded", "QuotaExceededError");
      },
    };
    let seen = null;
    assert.equal(savePrefs(failing, { wall: "sable", theme: "light" }, (err) => {
      seen = err;
    }), false);
    assert.ok(seen instanceof Error);
  });
});
