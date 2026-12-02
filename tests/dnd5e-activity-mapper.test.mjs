import test from "node:test";
import assert from "node:assert/strict";

import {
  resolveCreatureAttack,
  resolveSavingThrow,
} from "../module/scripts/domain/dnd5e/creature-math.mjs";
import {
  mapClausesToDamageBlocks,
  mapTermToDamagePart,
} from "../module/scripts/domain/dnd5e/damage-parts.mjs";
import {
  assignClausesToRoles,
  buildBuffEffects,
  buildConditionEffects,
  mapSemanticsToActivities,
} from "../module/scripts/domain/dnd5e/activity-mapper.mjs";
import {
  formatActivationConditionLabel,
  formatBuffEffectDisplayName,
  formatConditionLabel,
  formatDamageTypeLabel,
  formatOngoingRepeatActivityName,
  localizeDocumentAutomationLabels,
  localizeSideDataActivityName,
  localizeSideDataEffectName,
  resolveAutomationLocale,
} from "../module/scripts/domain/dnd5e/automation-labels.mjs";

function baseTarget() {
  return {
    template: { type: "", size: "", width: "", height: "", count: "", contiguous: false, units: "ft" },
    affects: { count: "", type: "", choice: false, special: "" },
  };
}

function makeIr(overrides = {}) {
  return {
    sourceKind: "spell",
    attack: null,
    save: null,
    clauses: [],
    cantripScaling: null,
    upcastScaling: [],
    allowRelaxedUpcastClause: true,
    defaultOnSave: "none",
    entityDamageTypes: [],
    target: baseTarget(),
    conditions: [],
    isSummon: false,
    ...overrides,
  };
}

test("resolveCreatureAttack infers offensive ability, offsets, non-proficiency flat fallbacks, flat damage, and spell attacks", () => {
  const javelinHeader = {
    delivery: "melee",
    classification: "weapon",
    rangeShort: 30,
    rangeLong: 120,
    rangeUnits: "ft",
    hasReach: true,
    hit: { kind: "numeric", bonus: 9 },
    nameEnchantmentBonus: null,
  };
  const javelinClauses = [{
    role: "attack",
    onSave: "none",
    allowCritical: true,
    isFlatDamage: false,
    terms: [{ kind: "dice", diceCount: 1, diceFace: 6, inlineBonus: "3", symbolicBonuses: [], types: ["piercing"] }],
  }];
  const offsetAtk = resolveCreatureAttack(javelinHeader, javelinClauses, {
    abilities: { str: 16, dex: 12 },
    pb: 3,
    section: "action",
  });
  assert.equal(offsetAtk?.isWeaponItem, true);
  assert.equal(offsetAtk?.proficient, 1);
  assert.equal(offsetAtk?.offensiveAbility, "str");
  assert.equal(offsetAtk?.offensiveAbilityModifier, 3);
  assert.equal(offsetAtk?.attackBonus, "3");
  assert.equal(offsetAtk?.attackFlat, false);

  // Non-proficient attack on legendary/non-weapon action uses flat hit bonus
  const nonProfHeader = {
    delivery: "melee",
    classification: "weapon",
    rangeShort: 5,
    rangeLong: null,
    rangeUnits: "ft",
    hasReach: true,
    hit: { kind: "numeric", bonus: 3 },
    nameEnchantmentBonus: null,
  };
  const nonProfLegend = resolveCreatureAttack(nonProfHeader, javelinClauses, {
    abilities: { str: 16, dex: 10 },
    pb: 2,
    section: "legendary",
  });
  assert.equal(nonProfLegend?.isWeaponItem, false);
  assert.equal(nonProfLegend?.proficient, 0);
  assert.equal(nonProfLegend?.attackFlat, true);
  assert.equal(nonProfLegend?.offensiveAbility, "none");
  assert.equal(nonProfLegend?.attackBonus, "3");

  // Enchantment subtraction: +2 longsword (+8 hit = +4 str + 2 pb + 2 ench, 1d8 + 6 = +4 str + 2 ench)
  const magicHeader = {
    delivery: "melee",
    classification: "weapon",
    rangeShort: 5,
    rangeLong: null,
    rangeUnits: "ft",
    hasReach: true,
    hit: { kind: "numeric", bonus: 8 },
    nameEnchantmentBonus: 2,
  };
  const magicClauses = [{
    role: "attack",
    onSave: "none",
    allowCritical: true,
    isFlatDamage: false,
    terms: [{ kind: "dice", diceCount: 1, diceFace: 8, inlineBonus: "6", symbolicBonuses: [], types: ["slashing"] }],
  }];
  const magicAtk = resolveCreatureAttack(magicHeader, magicClauses, {
    abilities: { str: 18 },
    pb: 2,
    section: "action",
  });
  assert.equal(magicAtk?.offensiveAbility, "str");
  assert.equal(magicAtk?.offensiveAbilityModifier, 4);
  assert.equal(magicAtk?.enchantmentBonus, 2);
  assert.equal(magicAtk?.attackBonus, "");

  // Flat Crab attack keeps attackFlat: true so Foundry avoids forcing @mod
  const crabAtk = resolveCreatureAttack(
    {
      delivery: "melee",
      classification: "weapon",
      rangeShort: 5,
      rangeLong: null,
      rangeUnits: "ft",
      hasReach: true,
      hit: { kind: "numeric", bonus: 0 },
      nameEnchantmentBonus: null,
    },
    [{
      role: "attack",
      onSave: "none",
      allowCritical: true,
      isFlatDamage: true,
      terms: [{ kind: "flat", amount: 1, symbolicBonuses: [], types: ["bludgeoning"] }],
    }],
    { abilities: { str: 2 }, pb: 2, section: "action" },
  );
  assert.equal(crabAtk?.attackFlat, true);
  assert.equal(crabAtk?.offensiveAbility, "none");
  assert.equal(crabAtk?.attackBonus, "0");

  // Auto hit & spell attack
  const autoAtk = resolveCreatureAttack(
    {
      delivery: "melee",
      classification: "weapon",
      rangeShort: 5,
      rangeLong: null,
      rangeUnits: "ft",
      hasReach: true,
      hit: { kind: "auto-hit" },
      nameEnchantmentBonus: null,
    },
    [],
    { abilities: { str: 16 }, pb: 2, section: "action" },
  );
  assert.equal(autoAtk?.attackFlat, true);
  assert.equal(autoAtk?.attackBonus, "+ 99");

  const spellAtk = resolveCreatureAttack(
    {
      delivery: "melee",
      classification: "spell",
      rangeShort: 5,
      rangeLong: null,
      rangeUnits: "ft",
      hasReach: true,
      hit: { kind: "spell-attack" },
      nameEnchantmentBonus: null,
    },
    [],
    { abilities: { str: 16 }, pb: 2, section: "action" },
  );
  assert.equal(spellAtk?.isWeaponItem, false);
  assert.equal(spellAtk?.attackTypeClassification, "spell");
});

test("resolveSavingThrow maps creature ability DCs, flat DCs, preferFlatDc, and spellcasting DCs", () => {
  assert.deepEqual(
    resolveSavingThrow(
      { abilities: ["dex"], dc: { kind: "numeric", dc: 21 } },
      { isSpell: false, abilities: { con: 25 }, pb: 6 },
    ),
    { ability: ["dex"], dc: { calculation: "con", formula: "" } },
  );

  assert.deepEqual(
    resolveSavingThrow(
      { abilities: ["con"], dc: { kind: "numeric", dc: 19 } },
      { isSpell: false, abilities: { str: 18, con: 16 }, pb: 3 },
    ),
    { ability: ["con"], dc: { calculation: "", formula: "19" } },
  );

  assert.deepEqual(
    resolveSavingThrow(
      { abilities: ["dex"], dc: { kind: "numeric", dc: 21 } },
      { isSpell: false, abilities: { con: 25 }, pb: 6, preferFlatDc: true },
    ),
    { ability: ["dex"], dc: { calculation: "", formula: "21" } },
  );

  assert.deepEqual(
    resolveSavingThrow(
      { abilities: ["wis"], dc: { kind: "spell-save" } },
      { isSpell: true },
    ),
    { ability: ["wis"], dc: { calculation: "spellcasting", formula: "" } },
  );

  assert.deepEqual(
    resolveSavingThrow(
      { abilities: ["con"], dc: { kind: "formula", raw: "8 + PB" } },
      { isSpell: false },
    ),
    { ability: ["con"], dc: { calculation: "", formula: "8 + @prof" } },
  );
});

test("mapClausesToDamageBlocks transforms tokens, rewrites @mod without mutating IR, and aligns upcast scaling", () => {
  const posPart = mapTermToDamagePart(
    { kind: "dice", diceCount: 2, diceFace: 8, inlineBonus: "4", symbolicBonuses: [], types: ["piercing"] },
    { mode: "nonplayer", clauseRole: "attack", offensiveAbilityModifier: 4 },
  );
  assert.equal(posPart.bonus, "@mod");

  const negPart = mapTermToDamagePart(
    { kind: "dice", diceCount: 1, diceFace: 4, inlineBonus: "- 1", symbolicBonuses: [], types: ["bludgeoning"] },
    { mode: "nonplayer", clauseRole: "attack", offensiveAbilityModifier: -1 },
  );
  assert.equal(negPart.bonus, "@mod");

  const summonPart = mapTermToDamagePart(
    { kind: "dice", diceCount: 1, diceFace: 8, inlineBonus: "summonSpellLevel + PB", symbolicBonuses: ["spell-mod"], types: ["radiant"] },
    { mode: "nonplayer", clauseRole: "attack", offensiveAbilityModifier: null, summonSpellLevel: null },
  );
  assert.equal(summonPart.bonus, "@flags.dnd5e.summon.level + @prof + @mod");

  const iceKnifeIr = makeIr({
    sourceKind: "spell",
    attack: { delivery: "ranged", classification: "spell", rangeShort: null, rangeLong: null, rangeUnits: null, hasReach: false, hit: { kind: "spell-attack" }, nameEnchantmentBonus: null },
    save: { abilities: ["dex"], dc: { kind: "spell-save" } },
    clauses: [
      { role: null, onSave: "none", allowCritical: true, isFlatDamage: false, terms: [{ kind: "dice", diceCount: 1, diceFace: 10, inlineBonus: "", symbolicBonuses: [], types: ["piercing"] }] },
      { role: null, onSave: "none", allowCritical: false, isFlatDamage: false, terms: [{ kind: "dice", diceCount: 2, diceFace: 6, inlineBonus: "", symbolicBonuses: [], types: ["cold"] }] },
    ],
    upcastScaling: [{ kind: "dice", mode: "whole", diceCount: 1, diceFace: 6, baseExpr: "2d6", damageTypes: ["cold"] }],
  });
  const irSnapshot = structuredClone(iceKnifeIr);

  const blocks = mapClausesToDamageBlocks(iceKnifeIr, { mode: "player" });
  assert.equal(blocks[0].parts[0].scaling.mode, "");
  assert.deepEqual(blocks[1].parts[0].scaling, { mode: "whole", number: 1, formula: "" });
  assert.deepEqual(iceKnifeIr, irSnapshot, "Stage-2 mapping must not mutate Stage-1 IR");

  // Multi-variant same-dice blocks (Spirit Guardians style) share single upcast scaling rule unless initialOnly
  const sgIr = makeIr({
    sourceKind: "spell",
    clauses: [
      { role: null, onSave: "half", allowCritical: false, isFlatDamage: false, terms: [{ kind: "dice", diceCount: 3, diceFace: 8, inlineBonus: "", symbolicBonuses: [], types: ["radiant"] }] },
      { role: null, onSave: "half", allowCritical: false, isFlatDamage: false, terms: [{ kind: "dice", diceCount: 3, diceFace: 8, inlineBonus: "", symbolicBonuses: [], types: ["necrotic"] }] },
    ],
    upcastScaling: [{ kind: "dice", mode: "whole", diceCount: 1, diceFace: 8, baseExpr: "3d8", damageTypes: [] }],
  });
  const sgBlocks = mapClausesToDamageBlocks(sgIr, { mode: "player" });
  assert.deepEqual(sgBlocks[0].parts[0].scaling, { mode: "whole", number: 1, formula: "" });
  assert.deepEqual(sgBlocks[1].parts[0].scaling, { mode: "whole", number: 1, formula: "" });

  // initialOnly restricts scaling to the initial matching block (Wall of Fire initial-only phrasing)
  const initialOnlyIr = makeIr({
    sourceKind: "spell",
    clauses: [
      { role: null, onSave: "half", allowCritical: false, isFlatDamage: false, terms: [{ kind: "dice", diceCount: 5, diceFace: 8, inlineBonus: "", symbolicBonuses: [], types: ["fire"] }] },
      { role: null, onSave: "none", allowCritical: false, isFlatDamage: false, terms: [{ kind: "dice", diceCount: 5, diceFace: 8, inlineBonus: "", symbolicBonuses: [], types: ["fire"] }] },
    ],
    upcastScaling: [{ kind: "dice", mode: "whole", diceCount: 1, diceFace: 8, baseExpr: "5d8", damageTypes: ["fire"], initialOnly: true }],
  });
  const initBlocks = mapClausesToDamageBlocks(initialOnlyIr, { mode: "player" });
  assert.deepEqual(initBlocks[0].parts[0].scaling, { mode: "whole", number: 1, formula: "" });
  assert.equal(initBlocks[1].parts[0].scaling.mode, "");

  // Relaxed upcast synthesis when no damage blocks were found in main prose
  const relaxedIr = makeIr({
    sourceKind: "spell",
    allowRelaxedUpcastClause: true,
    defaultOnSave: "half",
    entityDamageTypes: ["force"],
    upcastScaling: [{ kind: "flat", mode: "whole", amount: "10", damageTypes: [] }],
  });
  const relaxedBlocks = mapClausesToDamageBlocks(relaxedIr, { mode: "player" });
  assert.equal(relaxedBlocks.length, 1);
  assert.equal(relaxedBlocks[0].onSave, "half");
  assert.equal(relaxedBlocks[0].parts[0].custom.enabled, true);
  assert.equal(relaxedBlocks[0].parts[0].custom.formula, "10");
});

test("mapSemanticsToActivities builds attack+save, multi-variant fork, heal, summon, effects, and optional empty trait", () => {
  const iceIr = makeIr({
    sourceKind: "spell",
    attack: { delivery: "ranged", classification: "spell", rangeShort: null, rangeLong: null, rangeUnits: null, hasReach: false, hit: { kind: "spell-attack" }, nameEnchantmentBonus: null },
    save: { abilities: ["dex"], dc: { kind: "spell-save" } },
    clauses: [
      { role: null, onSave: "none", allowCritical: true, isFlatDamage: false, terms: [{ kind: "dice", diceCount: 1, diceFace: 10, inlineBonus: "", symbolicBonuses: [], types: ["piercing"] }] },
      { role: null, onSave: "none", allowCritical: false, isFlatDamage: false, terms: [{ kind: "dice", diceCount: 2, diceFace: 6, inlineBonus: "", symbolicBonuses: [], types: ["cold"] }] },
    ],
    upcastScaling: [{ kind: "dice", mode: "whole", diceCount: 1, diceFace: 6, baseExpr: "2d6", damageTypes: ["cold"] }],
    conditions: ["prone"],
  });

  const mapped = mapSemanticsToActivities(iceIr, {
    canonicalSeed: "test|ice-knife",
    activation: { type: "action", value: 1, condition: "" },
    spellSlot: true,
  });
  const acts = Object.values(mapped.activities);
  assert.equal(acts.length, 2);
  assert.equal(acts[0].type, "attack");
  assert.equal(acts[1].type, "save");
  assert.equal(acts[1].effects.length, 1);
  assert.equal(mapped.effects.length, 1);
  assert.deepEqual(mapped.effects[0].statuses, ["prone"]);

  // Multi-variant fork & utility suppression
  const passiveIr = makeIr({ sourceKind: "creature-feature" });
  const passiveMapped = mapSemanticsToActivities(passiveIr, {
    canonicalSeed: "test|passive-trait",
    activation: { type: "", value: null, condition: "" },
    spellSlot: false,
    creature: { abilities: { str: 10 }, pb: 2, section: "trait" },
    emitUtilityFallback: false,
  });
  assert.deepEqual(passiveMapped.activities, {});

  // Summon spell without attack/save/heal emits summon activity
  const summonMapped = mapSemanticsToActivities(makeIr({ sourceKind: "spell", isSummon: true }), {
    canonicalSeed: "test|summon",
    activation: { type: "action", value: 1, condition: "" },
    spellSlot: true,
  });
  const summonActs = Object.values(summonMapped.activities);
  assert.equal(summonActs.length, 1);
  assert.equal(summonActs[0].type, "summon");

  const split = assignClausesToRoles(
    [
      { role: "attack", onSave: "none", allowCritical: true, isFlatDamage: false, parts: [] },
      { role: null, onSave: "half", allowCritical: false, isFlatDamage: false, parts: [] },
    ],
    { hasAttack: true, hasSave: true },
  );
  assert.equal(split.attackBlocks.length, 1);
  assert.equal(split.saveBlocks.length, 1);

  // Orphaned attack/save clauses route to leftoverDamageBlocks instead of dropping
  const orphanedSplit = assignClausesToRoles(
    [
      { role: "attack", onSave: "none", allowCritical: true, isFlatDamage: false, parts: [] },
      { role: "save", onSave: "half", allowCritical: false, isFlatDamage: false, parts: [] },
    ],
    { hasAttack: false, hasSave: false },
  );
  assert.equal(orphanedSplit.attackBlocks.length, 0);
  assert.equal(orphanedSplit.saveBlocks.length, 0);
  assert.equal(orphanedSplit.leftoverDamageBlocks.length, 2);

  // Ongoing duration spell generates a non-slot repeat activity when all activities consume slots,
  // and avoids duplicating when duration is instant or a non-slot follow-up already exists.
  const ongoingMapped = mapSemanticsToActivities(
    makeIr({
      sourceKind: "spell",
      save: { abilities: ["con"], dc: { kind: "spell-save" } },
      clauses: [
        { role: "save", onSave: "half", allowCritical: false, isFlatDamage: false, terms: [{ kind: "dice", diceCount: 2, diceFace: 10, inlineBonus: "", symbolicBonuses: [], types: ["radiant"] }] },
      ],
      upcastScaling: [{ kind: "dice", mode: "whole", diceCount: 1, diceFace: 10, baseExpr: "2d10", damageTypes: ["radiant"] }],
      ongoingRepeat: { activationType: "bonus", condition: "" },
    }),
    {
      canonicalSeed: "test|ongoing-repeat",
      activation: { type: "action", value: 1, condition: "" },
      spellSlot: true,
      isOngoingDuration: true,
    },
  );
  const ongoingActs = Object.values(ongoingMapped.activities);
  assert.equal(ongoingActs.length, 2);
  assert.equal(ongoingActs[0].consumption?.spellSlot, true);
  assert.equal(ongoingActs[1].consumption?.spellSlot, false);
  assert.equal(ongoingActs[1].activation.type, "bonus");
  assert.equal(ongoingActs[1].damage?.parts?.[0]?.scaling?.mode, "whole");

  const instantMapped = mapSemanticsToActivities(
    makeIr({
      sourceKind: "spell",
      save: { abilities: ["dex"], dc: { kind: "spell-save" } },
      clauses: [
        { role: "save", onSave: "half", allowCritical: false, isFlatDamage: false, terms: [{ kind: "dice", diceCount: 8, diceFace: 6, inlineBonus: "", symbolicBonuses: [], types: ["fire"] }] },
      ],
      ongoingRepeat: { activationType: "bonus", condition: "" },
    }),
    {
      canonicalSeed: "test|instant-no-repeat",
      activation: { type: "action", value: 1, condition: "" },
      spellSlot: true,
      isOngoingDuration: false,
    },
  );
  assert.equal(Object.values(instantMapped.activities).length, 1);

  const alreadyHasFreeMapped = mapSemanticsToActivities(
    makeIr({
      sourceKind: "spell",
      attack: { delivery: "ranged", classification: "spell", rangeShort: null, rangeLong: null, rangeUnits: null, hasReach: false, hit: { kind: "spell-attack" }, nameEnchantmentBonus: null },
      save: { abilities: ["str"], dc: { kind: "spell-save" } },
      clauses: [
        { role: "attack", onSave: "none", allowCritical: true, isFlatDamage: false, terms: [{ kind: "dice", diceCount: 4, diceFace: 6, inlineBonus: "", symbolicBonuses: [], types: ["lightning"] }] },
        { role: "save", onSave: "half", allowCritical: false, isFlatDamage: false, terms: [{ kind: "dice", diceCount: 2, diceFace: 6, inlineBonus: "", symbolicBonuses: [], types: ["bludgeoning"] }] },
      ],
      ongoingRepeat: { activationType: "bonus", condition: "" },
    }),
    {
      canonicalSeed: "test|already-has-free",
      activation: { type: "action", value: 1, condition: "" },
      spellSlot: true,
      isOngoingDuration: true,
    },
  );
  assert.equal(Object.values(alreadyHasFreeMapped.activities).length, 2);

  const effs = buildConditionEffects({ conditions: ["blinded"], canonicalKey: "test|eff" });
  assert.equal(effs[0].img, "systems/dnd5e/icons/svg/statuses/blinded.svg");

  // Fallback heal with PB substitutes to @prof
  const repairMapped = mapSemanticsToActivities(
    makeIr({
      sourceKind: "creature-feature",
      clauses: [{
        role: "heal",
        onSave: "none",
        allowCritical: false,
        isFlatDamage: false,
        terms: [{ kind: "dice", diceCount: 2, diceFace: 8, inlineBonus: "PB", symbolicBonuses: [], types: ["healing"] }],
      }],
    }),
    {
      canonicalSeed: "test|repair",
      activation: { type: "action", value: 1, condition: "" },
      spellSlot: false,
      creature: { abilities: { str: 14 }, pb: 2, section: "action" },
    },
  );
  const repairAct = Object.values(repairMapped.activities)[0];
  assert.equal(repairAct.type, "heal");
  assert.equal(repairAct.healing?.bonus, "@prof");
});

test("buildBuffEffects and mapSemanticsToActivities synthesize native dnd5e 5.3.x buff changes", () => {
  const allBuffEffects = buildBuffEffects({
    buffEffects: [
      {
        slug: "compound",
        label: "",
        changes: [
          { kind: "ac-bonus", value: "2" },
          { kind: "ac-bonus", value: "2" },
          { kind: "ac-calc-mage", value: "mage" },
          { kind: "ac-formula", value: "14 + @abilities.con.mod" },
          { kind: "ac-min", value: "17" },
          { kind: "save-bonus", value: "1" },
          { kind: "speed-add", value: "10" },
          { kind: "speed-multiply", value: "2" },
          { kind: "speed-grant", target: "fly", value: "60" },
          { kind: "speed-grant", target: "hover", value: "true" },
          { kind: "damage-resist", value: "bludgeoning", bypasses: ["mgc"] },
          { kind: "damage-immune", value: "psychic" },
          { kind: "condition-immune", value: "charmed" },
          { kind: "sense-grant", target: "darkvision", value: "60" },
        ],
      },
      {
        slug: "opt-a",
        label: "Fire",
        changes: [{ kind: "damage-resist", value: "fire" }],
      },
    ],
    baseName: "Ward Test",
    canonicalKey: "spell|phb|ward-test",
    durationSeconds: 600,
    sortOffset: 10,
  });

  assert.equal(allBuffEffects.length, 2);
  assert.equal(allBuffEffects[0].name, "Ward Test");
  assert.equal(allBuffEffects[0].sort, 10);
  assert.equal(allBuffEffects[0].duration.seconds, 600);
  assert.deepEqual(allBuffEffects[0].statuses, []);
  assert.equal(allBuffEffects[0].description, "");
  assert.deepEqual(allBuffEffects[0].changes, [
    { key: "system.attributes.ac.bonus", mode: 2, value: "2" },
    { key: "system.attributes.ac.calc", mode: 5, value: "mage" },
    { key: "system.attributes.ac.calc", mode: 5, value: "custom" },
    { key: "system.attributes.ac.formula", mode: 5, value: "14 + @abilities.con.mod" },
    { key: "system.attributes.ac.min", mode: 4, value: "17" },
    { key: "system.bonuses.abilities.save", mode: 2, value: "1" },
    { key: "system.attributes.movement.walk", mode: 2, value: "10" },
    { key: "system.attributes.movement.walk", mode: 1, value: "2" },
    { key: "system.attributes.movement.fly", mode: 4, value: "60" },
    { key: "system.attributes.movement.hover", mode: 5, value: "true" },
    { key: "system.traits.dr.value", mode: 2, value: "bludgeoning" },
    { key: "system.traits.dr.bypasses", mode: 2, value: "mgc" },
    { key: "system.traits.di.value", mode: 2, value: "psychic" },
    { key: "system.traits.ci.value", mode: 2, value: "charmed" },
    { key: "system.attributes.senses.ranges.darkvision", mode: 4, value: "60" },
  ]);

  assert.equal(allBuffEffects[1].name, "Ward Test (Fire)");
  assert.equal(allBuffEffects[1].sort, 20);
  assert.deepEqual(allBuffEffects[1].changes, [
    { key: "system.traits.dr.value", mode: 2, value: "fire" },
  ]);

  // mapSemanticsToActivities combines condition and buff effects and attaches all refs to the primary activity
  const combined = mapSemanticsToActivities(
    makeIr({
      sourceKind: "spell",
      conditions: ["charmed"],
      buffEffects: [{ slug: "buff", label: "", changes: [{ kind: "ac-bonus", value: "2" }] }],
    }),
    {
      canonicalSeed: "test|combined-buff",
      activation: { type: "action", value: 1, condition: "" },
      spellSlot: true,
      buffEffectBaseName: "Combined Ward",
      durationSeconds: 60,
    },
  );
  assert.equal(combined.effects.length, 2);
  assert.equal(combined.effects[0].statuses[0], "charmed");
  assert.equal(combined.effects[1].name, "Combined Ward");
  assert.equal(combined.effects[1].sort, 10);
  const act = Object.values(combined.activities)[0];
  assert.equal(act.effects.length, 2);
});

test("automation-labels localizers and locale='zh' mapper outputs are systematic and preserve bespoke names", () => {
  assert.equal(resolveAutomationLocale("zh"), "zh");
  assert.equal(resolveAutomationLocale("bilingual"), "zh");
  assert.equal(resolveAutomationLocale("en"), "en");

  assert.equal(formatConditionLabel("paralyzed", "zh"), "麻痹");
  assert.equal(formatConditionLabel("paralyzed", "en"), "Paralyzed");
  assert.equal(formatDamageTypeLabel("lightning", "zh"), "闪电");
  assert.equal(formatDamageTypeLabel("lightning", "en"), "lightning");
  assert.equal(formatOngoingRepeatActivityName("bonus", "save", "zh"), "重复触发（附赠动作）");
  assert.equal(formatOngoingRepeatActivityName("", "save", "zh"), "重复豁免");
  assert.equal(formatOngoingRepeatActivityName("", "attack", "zh"), "重复攻击");
  assert.equal(formatOngoingRepeatActivityName("", "damage", "zh"), "持续伤害");
  assert.equal(formatActivationConditionLabel("ongoing turn trigger", "zh"), "持续回合触发");
  assert.equal(formatActivationConditionLabel("on a hit", "zh"), "命中时");
  assert.equal(formatActivationConditionLabel("Some custom trigger clause", "zh"), "Some custom trigger clause");

  // Compositional sideData grammar + Parent Self + Phrase Tables
  assert.equal(localizeSideDataEffectName("Acid Resistance", { locale: "zh" }), "强酸抗性");
  assert.equal(localizeSideDataEffectName("Frost Damage", { locale: "zh" }), "寒冷伤害");
  assert.equal(localizeSideDataEffectName("Elemental Lightning +2", { locale: "zh" }), "元素闪电 +2");
  assert.equal(localizeSideDataEffectName("Resistant to All Damage", { locale: "zh" }), "全伤害抗性");
  assert.equal(localizeSideDataEffectName("Immunity: All Damage", { locale: "zh" }), "全伤害免疫");
  assert.equal(localizeSideDataEffectName("Physical Damage Resistances", { locale: "zh" }), "物理伤害抗性");
  assert.equal(localizeSideDataEffectName("Speed Reduced 10 Ft.", { locale: "zh" }), "移动速度 -10 尺");
  assert.equal(localizeSideDataEffectName("Speed -10 Ft. (Save Success)", { locale: "zh" }), "移动速度 -10 尺（豁免成功）");
  assert.equal(localizeSideDataEffectName("Restrained (Save Failure)", { locale: "zh" }), "束缚（豁免失败）");
  assert.equal(localizeSideDataEffectName("Charmed & Incapacitated", { locale: "zh" }), "魅惑与失能");
  assert.equal(localizeSideDataEffectName("Poisoned and Unconscious", { locale: "zh" }), "中毒与昏迷");
  assert.equal(localizeSideDataEffectName("Disadv. D20 Tests", { locale: "zh" }), "D20 检定劣势");
  assert.equal(localizeSideDataEffectName("Disadv. CON Saves", { locale: "zh" }), "体质豁免劣势");
  assert.equal(localizeSideDataEffectName("Stealth Advantage", { locale: "zh" }), "隐匿优势");
  assert.equal(localizeSideDataEffectName("Transferred AC Bonus: 2", { locale: "zh" }), "转移 AC 加值：+2");
  assert.equal(localizeSideDataEffectName("-1d6 Damage Penalty", { locale: "zh" }), "-1d6 伤害减值");
  assert.equal(localizeSideDataEffectName("Fly Speed 60 Ft.", { locale: "zh" }), "飞行速度 60 尺");
  assert.equal(localizeSideDataEffectName("Acrobatics Advantage", { locale: "zh" }), "特技优势");
  assert.equal(localizeSideDataEffectName("Survival Disadvantage", { locale: "zh" }), "求生劣势");
  assert.equal(localizeSideDataEffectName("Effect", { locale: "zh" }), "效应");
  assert.equal(formatDamageTypeLabel("temphp", "zh"), "临时生命值");
  assert.equal(
    localizeSideDataEffectName("Sigil of Flame Marker", {
      locale: "zh",
      parentEnglishName: "Sigil of Flame",
      parentDisplayName: "烈焰符印",
    }),
    "烈焰符印（标记）",
  );
  // Bespoke unknown proper noun remains untouched
  assert.equal(localizeSideDataEffectName("Emberstorm Burning", { locale: "zh" }), "Emberstorm Burning");

  assert.equal(localizeSideDataActivityName("Cast Spell", { locale: "zh" }), "施展法术");
  assert.equal(localizeSideDataActivityName("Cast a Spell", { locale: "zh" }), "施展法术");
  assert.equal(localizeSideDataActivityName("Cast", { locale: "zh" }), "施法");
  assert.equal(localizeSideDataActivityName("Utilize", { locale: "zh" }), "操作");
  assert.equal(localizeSideDataActivityName("Study Illusion", { locale: "zh" }), "研究幻象");
  assert.equal(localizeSideDataActivityName("Spirit Damage", { locale: "zh" }), "灵体伤害");
  assert.equal(formatActivationConditionLabel("after casting the spell", "zh"), "施展法术后");
  assert.equal(localizeSideDataActivityName("Cast & Save", { locale: "zh" }), "施法与豁免");
  assert.equal(localizeSideDataActivityName("Recover 2nd-Level Slot", { locale: "zh" }), "恢复 2 环法术位");
  assert.equal(localizeSideDataActivityName("Drink Potion (Recover 1st Level Slot)", { locale: "zh" }), "饮用药水（恢复 1 环法术位）");
  assert.equal(localizeSideDataActivityName("Expend d12 Hit Dice", { locale: "zh" }), "消耗 d12 生命骰");
  assert.equal(localizeSideDataActivityName("Breath Weapon (Cone)", { locale: "zh" }), "吐息武器（锥状）");
  assert.equal(localizeSideDataActivityName("Save (1d8)", { locale: "zh" }), "豁免（1d8）");
  assert.equal(localizeSideDataActivityName("Cast Spell", { locale: "en" }), "Cast Spell");

  // Stage-2 mappers default to "en" when locale is omitted, and localize cleanly when locale="zh"
  assert.equal(buildConditionEffects({ conditions: ["blinded"], canonicalKey: "k" })[0].name, "Blinded");
  assert.equal(buildConditionEffects({ conditions: ["blinded"], canonicalKey: "k", locale: "zh" })[0].name, "目盲");
  assert.equal(
    formatBuffEffectDisplayName({ baseName: "", buff: { slug: "b", changes: [] }, locale: "zh" }),
    "增益效应",
  );
  assert.equal(
    formatBuffEffectDisplayName({
      baseName: "防护能量",
      buff: { slug: "resist-fire", label: "Fire Resistance", labelChoice: { kind: "damage-resist", damageType: "fire" }, changes: [] },
      locale: "zh",
    }),
    "防护能量（火焰抗性）",
  );

  const doc = {
    system: {
      activities: {
        a1: { name: "Cast & Damage", activation: { condition: "on a hit" } },
      },
    },
    effects: [{ name: "Acid Resistance" }, { name: "Bespoke Shadow Mark" }],
  };
  localizeDocumentAutomationLabels(doc, { locale: "zh" });
  assert.equal(doc.system.activities.a1.name, "施法与伤害");
  assert.equal(doc.system.activities.a1.activation.condition, "命中时");
  assert.equal(doc.effects[0].name, "强酸抗性");
  assert.equal(doc.effects[1].name, "Bespoke Shadow Mark");
});
