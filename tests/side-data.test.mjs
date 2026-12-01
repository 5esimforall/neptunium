import test from "node:test";
import assert from "node:assert/strict";

import { collectItemActivityRiders } from "../module/scripts/domain/side-data/activities.mjs";
import {
  extractInlineSideData,
  mergeSideData,
  mergeSideDataDefinitions,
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

test("extractInlineSideData, mergeSideDataDefinitions, turnDuration, chooseDamageTypes, check, and cast downgrade work declaratively", () => {
  const inline = extractInlineSideData({
    name: "雷霆圣徽",
    source: "Ours",
    foundryImg: "icons/weapons/wands/wand-carved-fire.webp",
    foundrySystem: { "uses.max": "3" },
    foundryEffects: [
      {
        foundryId: "deafEff",
        name: "耳聋（直到你的下回合结束）",
        statuses: ["deafened"],
      },
    ],
    foundryActivities: [
      {
        type: "damage",
        name: "元素迸发",
        chooseDamageTypes: ["闪电", "雷鸣"],
        chooseDamageInstruction: "选择闪电或雷鸣伤害。",
        damage: { parts: [{ number: 2, denomination: 8, types: [] }] },
      },
      {
        type: "check",
        name: "挣脱检定",
        check: { ability: "str", associated: "ath", dc: { formula: "@attributes.spelldc" } },
      },
      {
        type: "cast",
        name: "施放护盾术",
        spell: { uuid: "@spell[shield|xphb]" },
      },
    ],
  });
  assert.ok(inline);

  const combined = mergeSideDataDefinitions(
    { system: { rarity: "rare" }, flags: { dae: { activeEquipped: true } } },
    inline,
  );
  const warnings = [];
  const sys = { uses: { spent: 0, max: "", recovery: [] } };
  const merged = mergeSideData({
    system: sys,
    generatedActivities: {},
    sideData: combined,
    canonicalKey: "classFeature|ours|thunder-emblem",
    activation: { type: "action", value: 1, condition: "" },
    warnings,
    rulesEdition: "2024",
    isSpell: false,
    isClassOrSubclassFeature: true,
  });

  assert.equal(sys.rarity, "rare");
  assert.equal(sys.uses.max, "3");
  assert.deepEqual(merged.effects[0].flags.dae, { specialDuration: ["turnEndSource"] });
  assert.equal(merged.effects[0].duration.rounds, null);

  const acts = Object.values(merged.activities);
  const dmgAct = acts.find(a => a.name === "元素迸发");
  assert.deepEqual(dmgAct?.damage?.parts[0].types, ["lightning", "thunder"]);
  assert.match(dmgAct?.description.chatFlavor ?? "", /选择闪电或雷鸣伤害/);

  const chkAct = acts.find(a => a.type === "check");
  assert.equal(chkAct?.check?.dc?.formula, "@attributes.spell.dc");
  assert.deepEqual(chkAct?.check?.associated, ["ath"]);

  // Rule 11: cast on classFeature downgraded cleanly to utility
  const downgradedCast = acts.find(a => a.name === "施放护盾术");
  assert.equal(downgradedCast?.type, "utility");
  assert.equal(downgradedCast?.spell, undefined);
});
