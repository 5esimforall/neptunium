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

test("Stage 1 side-data hydration fixes no-damage onSave, entityDamageTypes fallback, and secondary spellSlot", () => {
  // 1. No-damage save normalizes boilerplate onSave="half" to "none", while damaging save keeps "half",
  // and entityDamageTypes populates untyped damage parts instead of all 13 types.
  const warnings = [];
  const noDmgMerged = mergeSideData({
    system: { uses: { spent: 0, max: "", recovery: [] } },
    generatedActivities: {},
    sideData: {
      activities: [
        { type: "save", activation: { type: "action" }, damage: { onSave: "half" }, save: { ability: ["cha"] } },
        {
          type: "save",
          name: "Cast and Fire",
          activation: { type: "action" },
          damage: { onSave: "half", parts: [{ number: 10, denomination: 6 }] },
          save: { ability: ["con"] },
        },
      ],
    },
    canonicalKey: "spell|xphb|stage1-save-types",
    level: 6,
    activation: { type: "action", value: 1, condition: "" },
    warnings,
    isSpell: true,
    entityDamageTypes: ["cold"],
  });
  const noDmgActs = Object.values(noDmgMerged.activities);
  assert.equal(noDmgActs[0].damage.onSave, "none");
  assert.equal(noDmgActs[1].damage.onSave, "half");
  assert.deepEqual(noDmgActs[1].damage.parts[0].types, ["cold"]);

  // 2. Multi-activity ongoing/follow-up spells clear spellSlot using structural rules (blank activation,
  // distinct trigger condition, or non-action secondary activation), without guessing from English activity names
  const hexMerged = mergeSideData({
    system: {},
    generatedActivities: {},
    sideData: {
      activities: [
        { type: "damage", name: "Bonus Hex Damage", activation: { type: "" }, damage: { parts: [{ number: 1, denomination: 6, types: ["necrotic"] }] } },
        { type: "utility", name: "Place Curse", activation: { type: "action" } },
        { type: "utility", name: "Curse New Creature", activation: { type: "action" } },
        { type: "utility", name: "Transfer Mark", activation: { type: "action", condition: "when the marked target drops to 0 HP" } },
      ],
    },
    canonicalKey: "spell|xphb|hex",
    level: 1,
    activation: { type: "bonus", value: 1, condition: "" },
    warnings,
    isSpell: true,
    isOngoingDuration: true,
  });
  const hexActs = Object.values(hexMerged.activities);
  assert.equal(hexActs[0].consumption.spellSlot, false);
  assert.equal(hexActs[1].consumption.spellSlot, true);
  assert.equal(hexActs[2].consumption.spellSlot, true);
  assert.equal(hexActs[3].consumption.spellSlot, false);

  const heatMerged = mergeSideData({
    system: {},
    generatedActivities: {},
    sideData: {
      activities: [
        { type: "damage", name: "Cast and Heat", activation: { type: "action" }, damage: { parts: [{ number: 2, denomination: 8, types: ["fire"] }] } },
        {
          type: "damage",
          name: "Reheat",
          img: "systems/dnd5e/icons/svg/statuses/concentrating.svg",
          activation: { type: "bonus" },
          damage: { parts: [{ number: 2, denomination: 8, types: ["fire"] }] },
        },
      ],
    },
    canonicalKey: "spell|xphb|heat-metal",
    level: 2,
    activation: { type: "action", value: 1, condition: "" },
    warnings,
    isSpell: true,
    isOngoingDuration: true,
  });
  const heatActs = Object.values(heatMerged.activities);
  assert.equal(heatActs[0].consumption.spellSlot, true);
  assert.equal(heatActs[1].consumption.spellSlot, false);

  const feastMerged = mergeSideData({
    system: { uses: { spent: 0, max: "", recovery: [] } },
    generatedActivities: {},
    sideData: {
      activities: [
        {
          type: "utility",
          name: "Conjure Feast",
          activation: { type: "hour", value: 1 },
          consumption: { targets: [{ type: "itemUses", value: "-12" }] },
        },
        {
          type: "heal",
          name: "Consume Feast",
          activation: { type: "hour", value: 1 },
          consumption: { targets: [{ type: "itemUses", value: "1" }] },
          healing: { number: 2, denomination: 10, types: ["healing"] },
        },
      ],
    },
    canonicalKey: "spell|xphb|heroes-feast",
    level: 6,
    activation: { type: "hour", value: 1, condition: "" },
    warnings,
    isSpell: true,
  });
  const feastActs = Object.values(feastMerged.activities);
  assert.equal(feastActs[0].consumption.spellSlot, true);
  assert.equal(feastActs[1].consumption.spellSlot, false);

  const hmMerged = mergeSideData({
    system: {},
    generatedActivities: {},
    sideData: {
      activities: [
        { type: "utility", name: "Mark Creature", activation: { type: "action" } },
        {
          type: "utility",
          name: "Move Mark",
          activation: { type: "bonus", condition: "when the currently marked target drops to 0 Hit Points" },
        },
      ],
    },
    canonicalKey: "spell|xphb|hunters-mark",
    level: 1,
    activation: { type: "bonus", value: 1, condition: "" },
    warnings,
    isSpell: true,
    isOngoingDuration: true,
  });
  const hmActs = Object.values(hmMerged.activities);
  assert.equal(hmActs[0].consumption.spellSlot, true);
  assert.equal(hmActs[1].consumption.spellSlot, false);

  const fsMerged = mergeSideData({
    system: {},
    generatedActivities: {},
    sideData: {
      activities: [
        { type: "summon", activation: { type: "action" } },
        { type: "save", activation: { type: "action" }, save: { ability: ["dex"] }, damage: { onSave: "half", parts: [{ number: 2, denomination: 6, types: ["fire"] }] } },
      ],
    },
    canonicalKey: "spell|xphb|flaming-sphere",
    level: 2,
    activation: { type: "action", value: 1, condition: "" },
    warnings,
    isSpell: true,
    isOngoingDuration: true,
  });
  const fsActs = Object.values(fsMerged.activities);
  assert.equal(fsActs[0].consumption.spellSlot, true);
  assert.equal(fsActs[1].consumption.spellSlot, false);

  // 3. Mutually exclusive cast modes MUST retain spellSlot: true on every option
  const wofMerged = mergeSideData({
    system: {},
    generatedActivities: {},
    sideData: {
      activities: [
        { type: "save", name: "Create Wall", activation: { type: "action" }, save: { ability: ["dex"] }, damage: { onSave: "half", parts: [{ number: 5, denomination: 8, types: ["fire"] }] } },
        { type: "save", name: "Create Ring", activation: { type: "action" }, save: { ability: ["dex"] }, damage: { onSave: "half", parts: [{ number: 5, denomination: 8, types: ["fire"] }] } },
      ],
    },
    canonicalKey: "spell|xphb|wall-of-fire",
    level: 4,
    activation: { type: "action", value: 1, condition: "" },
    warnings,
    isSpell: true,
    isOngoingDuration: true,
  });
  assert.equal(Object.values(wofMerged.activities).every(a => a.consumption.spellSlot === true), true);

  const pgMerged = mergeSideData({
    system: {},
    generatedActivities: {},
    sideData: {
      activities: [
        { type: "utility", name: "Overgrowth", activation: { type: "action" } },
        { type: "utility", name: "Enrichment", activation: { type: "hour", value: 8 } },
      ],
    },
    canonicalKey: "spell|xphb|plant-growth",
    level: 3,
    activation: { type: "action", value: 1, condition: "" },
    warnings,
    isSpell: true,
    hasMultipleCastingTimes: true,
  });
  assert.equal(Object.values(pgMerged.activities).every(a => a.consumption.spellSlot === true), true);

  const bcMerged = mergeSideData({
    system: {},
    generatedActivities: {},
    sideData: {
      activities: [
        { type: "save", name: "Curse Ability", activation: { type: "action" }, save: { ability: ["wis"] } },
        { type: "save", name: "Curse Attacks", activation: { type: "action" }, save: { ability: ["wis"] } },
      ],
    },
    canonicalKey: "spell|xphb|bestow-curse",
    level: 3,
    activation: { type: "action", value: 1, condition: "" },
    warnings,
    isSpell: true,
    isOngoingDuration: true,
  });
  assert.equal(Object.values(bcMerged.activities).every(a => a.consumption.spellSlot === true), true);
});
