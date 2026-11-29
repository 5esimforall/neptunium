import test from "node:test";
import assert from "node:assert/strict";

import {
  collectItemActivityRiders,
  mergeSideData,
} from "../module/scripts/domain/side-data.mjs";

test("mergeSideData enforces Plutonium precedence, expands dot-keys, skips transfer effects, and collects riders", () => {
  const warnings = [];
  const generatedActivities = {
    genAct0000000001: {
      _id: "genAct0000000001",
      type: "save",
      sort: 100000,
      name: "",
      img: "",
      activation: { type: "action", value: 1, condition: "", override: false },
      consumption: { scaling: { allowed: false, max: "" }, spellSlot: true, targets: [] },
      description: { chatFlavor: "" },
      duration: { units: "inst", concentration: false, override: false },
      effects: [],
      range: { override: false },
      target: { template: { contiguous: false, units: "ft" }, affects: { choice: false }, override: false, prompt: true },
      uses: { spent: 0, max: "", recovery: [] },
    },
  };

  // Case 1: sideData.system.activities (keyed object with 16-char ID + nested dot key) overrides generatedActivities
  const system = { range: { value: "60", units: "ft", special: "" } };
  const keyedMerged = mergeSideData({
    system,
    generatedActivities,
    sideData: {
      system: {
        "range.value": 120,
        activities: {
          dnd5eCustomAct01: {
            type: "attack",
            "attack.bonus": "+2",
            effects: [{ foundryId: "burn", riders: { effect: ["effRider00000001"], activity: ["actRider00000001"] } }],
          },
        },
      },
      effects: [{ foundryId: "burn", name: "Burning" }],
    },
    canonicalKey: "spell|phb|en:test-keyed",
    level: 1,
    activation: { type: "action", value: 1, condition: "" },
    warnings,
  });

  assert.equal(keyedMerged.usedSideDataAutomation, true);
  assert.equal(system.range.value, "120");
  assert.ok(keyedMerged.activities.dnd5eCustomAct01);
  assert.equal(keyedMerged.activities.dnd5eCustomAct01.attack?.bonus, "+2");
  assert.deepEqual(keyedMerged.riders, {
    activity: ["actRider00000001"],
    effect: ["effRider00000001"],
  });
  assert.deepEqual(collectItemActivityRiders(keyedMerged.activities), keyedMerged.riders);

  // Case 2: effects-only sideData links non-transfer effects onto generated activities and skips transfer:true effects
  const effOnly = mergeSideData({
    system: {},
    generatedActivities,
    sideData: {
      effects: [
        { foundryId: "passiveEff", name: "Passive Aura", transfer: true },
        { foundryId: "applyEff", name: "Applied Debuff", transfer: false },
      ],
    },
    canonicalKey: "spell|phb|en:test-effects-only",
    level: 1,
    activation: { type: "action", value: 1, condition: "" },
    warnings,
  });

  assert.equal(effOnly.usedSideDataAutomation, true);
  assert.equal(effOnly.effects.length, 2);
  const linkedIds = effOnly.activities.genAct0000000001.effects.map(e => e._id);
  assert.equal(linkedIds.length, 1);
  assert.equal(linkedIds[0], effOnly.effects[1]._id);
});
