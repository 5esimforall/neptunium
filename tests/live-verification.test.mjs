import test from "node:test";
import assert from "node:assert/strict";
import { sep } from "node:path";

import {
  DEFAULT_LIVE_FIXTURE_URL,
  assertSafeVerificationWorld,
  canonicalizeDocumentForDiff,
  patchAdvancementAutomaticApplication,
} from "../tools/probes/live-verification.mjs";
import { DEFAULT_FIXTURE_OUT, runVerifyFoundryCli } from "../tools/verify-foundry.mjs";

function withGlobals(overrides, fn) {
  const keys = Object.keys(overrides);
  const saved = new Map(keys.map(k => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
  for (const [k, v] of Object.entries(overrides)) {
    Object.defineProperty(globalThis, k, { configurable: true, writable: true, value: v });
  }
  try {
    return fn();
  } finally {
    for (const [k, desc] of saved.entries()) {
      if (desc) Object.defineProperty(globalThis, k, desc);
      else delete globalThis[k];
    }
  }
}

test("live verification probe enforces safe test world + GM guards", () => {
  assert.throws(
    () => withGlobals({ game: { world: { id: "prod-campaign" }, user: { isGM: true } } }, () => assertSafeVerificationWorld()),
    /Refusing to run/,
  );
  assert.throws(
    () => withGlobals({ game: { world: { id: "5r-test" }, user: { isGM: false } } }, () => assertSafeVerificationWorld()),
    /GM permissions/,
  );
  assert.equal(
    withGlobals({ game: { world: { id: "5r-test" }, user: { isGM: true } } }, () => assertSafeVerificationWorld()),
    "5r-test",
  );
  assert.equal(
    withGlobals({ game: { world: { id: "arenae" }, user: { isGM: true } } }, () => assertSafeVerificationWorld({ allowWorldId: "arenae" })),
    "arenae",
  );
});

test("canonicalizeDocumentForDiff strips transient metadata, converts _id arrays to maps, and normalizes HTML", () => {
  const a = canonicalizeDocumentForDiff({
    _id: "DocId00000000001",
    name: "Fireball",
    type: "spell",
    folder: "Fld0000000000001",
    sort: 100000,
    ownership: { default: 0 },
    _stats: { coreVersion: "13.351" },
    system: {
      level: 3,
      description: { value: "<p>Deals   <b>8d6</b>\n  fire damage.</p>", chat: "" },
      properties: ["somatic", "vocal"],
    },
    effects: [
      { _id: "Eff0000000000002", name: "Burn", statuses: ["burning"] },
      { _id: "Eff0000000000001", name: "Ash", statuses: [] },
    ],
  });

  const b = canonicalizeDocumentForDiff({
    _id: "DocId00000000001",
    type: "spell",
    name: "Fireball",
    effects: [
      { _id: "Eff0000000000001", name: "Ash", statuses: [] },
      { _id: "Eff0000000000002", name: "Burn", statuses: ["burning"] },
    ],
    system: {
      properties: ["somatic", "vocal"],
      description: { chat: "", value: "<p>Deals <b>8d6</b> fire damage.</p>" },
      level: 3,
    },
  });

  assert.deepEqual(a, b);
  assert.equal(a.folder, undefined);
  assert.equal(a._stats, undefined);
  assert.equal(a.ownership, undefined);
  assert.equal(a.sort, undefined);
  assert.equal(a.effects.Eff0000000000002.name, "Burn");
});

test("patchAdvancementAutomaticApplication patches cleanly and restores prototypes idempotently", async () => {
  class SubclassAdv {}
  class TraitAdv {
    automaticApplicationValue() {
      return "original-trait";
    }
  }
  class HitPointsAdv {}
  class ItemGrantAdv {}
  class ItemChoiceAdv {}
  class AsiAdv {}
  class ScaleValueAdv {}
  class SizeAdv {}

  const origTrait = TraitAdv.prototype.automaticApplicationValue;
  const advTypes = {
    HitPoints: { documentClass: HitPointsAdv },
    ItemGrant: { documentClass: ItemGrantAdv },
    ItemChoice: { documentClass: ItemChoiceAdv },
    Subclass: { documentClass: SubclassAdv },
    AbilityScoreImprovement: { documentClass: AsiAdv },
    Trait: { documentClass: TraitAdv },
    ScaleValue: { documentClass: ScaleValueAdv },
    Size: { documentClass: SizeAdv },
  };

  await withGlobals({ CONFIG: { DND5E: { advancementTypes: advTypes } } }, async () => {
    const restore = patchAdvancementAutomaticApplication(() => "Item.subUuid000000001");
    assert.equal(typeof SubclassAdv.prototype.automaticApplicationValue, "function");
    assert.deepEqual(
      await SubclassAdv.prototype.automaticApplicationValue.call({ level: 3 }, 3),
      { uuid: "Item.subUuid000000001" },
    );
    assert.deepEqual(
      await HitPointsAdv.prototype.automaticApplicationValue.call({ item: { isOriginalClass: true } }, 1),
      { 1: "max" },
    );
    assert.deepEqual(
      await ItemGrantAdv.prototype.automaticApplicationValue.call({ configuration: { items: [{ uuid: "Item.a" }] } }),
      { selected: ["Item.a"] },
    );

    restore();
    restore(); // idempotent second call
    assert.equal(Object.prototype.hasOwnProperty.call(SubclassAdv.prototype, "automaticApplicationValue"), false);
    assert.equal(TraitAdv.prototype.automaticApplicationValue, origTrait);
  });
});

test("verify-foundry stages fixtures under output/ (never module/) and handles CLI help cleanly", async () => {
  assert.ok(DEFAULT_FIXTURE_OUT.endsWith(`${sep}output${sep}live-verify-fixture.json`));
  assert.ok(!DEFAULT_FIXTURE_OUT.includes(`${sep}module${sep}`));
  assert.equal(DEFAULT_LIVE_FIXTURE_URL, "/output/live-verify-fixture.json");

  const helpCode = await runVerifyFoundryCli(["--help"]);
  assert.equal(helpCode, 0);
});
