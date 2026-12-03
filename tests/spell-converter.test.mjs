import test from "node:test";
import assert from "node:assert/strict";

import {
  buildSpellIdentifier,
  convertSpellRecord,
  formatSpellDisplayName,
} from "../module/scripts/domain/spell-converter.mjs";

function makeRecord({
  source = "PHB",
  rulesEdition = "2014",
  library = "official",
  pairingStatus = "bilingual",
  englishName = "Test Spell",
  chineseName = "测试法术",
  english = null,
  chinese = null,
  sideData = null,
}) {
  const enPart = englishName ? englishName.toLowerCase() : `zh:${chineseName}`;
  return {
    identity: {
      key: `spell|${source.toLowerCase()}|${enPart}`,
      prop: "spell",
      source,
      rulesEdition,
      englishName,
      chineseName,
      library,
    },
    pairingStatus,
    english,
    chinese,
    sideData,
    auditNotes: [],
  };
}

test("display name formatting and Truesight-compatible identifiers work cleanly", () => {
  assert.equal(formatSpellDisplayName({ englishName: "Fireball", chineseName: "火球术", nameMode: "zh" }), "火球术");
  assert.equal(formatSpellDisplayName({ englishName: "Fireball", chineseName: "火球术", nameMode: "en" }), "Fireball");
  assert.equal(formatSpellDisplayName({ englishName: "Fireball", chineseName: "火球术", nameMode: "bilingual" }), "火球术 Fireball");
  assert.equal(formatSpellDisplayName({ englishName: "Fireball", chineseName: null, nameMode: "bilingual" }), "Fireball");

  assert.equal(buildSpellIdentifier("Melf's Acid Arrow"), "melfs-acid-arrow");
  assert.equal(buildSpellIdentifier("Hunter’s Mark"), "hunters-mark");
  assert.equal(buildSpellIdentifier("Spell"), "");
  assert.equal(buildSpellIdentifier("构造体法术"), "");
});

test("isolates 2014 vs 2024 same-name spells and converts save/half AoE/upcast accurately", () => {
  const fireballRecord = makeRecord({
    source: "PHB",
    rulesEdition: "2014",
    englishName: "Fireball",
    chineseName: "火球术",
    english: {
      name: "Fireball",
      source: "PHB",
      page: 241,
      level: 3,
      school: "V",
      time: [{ number: 1, unit: "action" }],
      range: { type: "point", distance: { type: "feet", amount: 150 } },
      components: { v: true, s: true, m: "a tiny ball of bat guano and sulfur" },
      duration: [{ type: "instant" }],
      damageInflict: ["fire"],
      savingThrow: ["dexterity"],
      areaTags: ["S"],
      entries: [
        "A target takes {@damage 8d6} fire damage on a failed save in a 20-foot-radius sphere centered on that point, or half as much damage on a successful one.",
      ],
      entriesHigherLevel: [
        { type: "entries", name: "At Higher Levels", entries: ["The damage increases by {@scaledamage 8d6|3-9|1d6}."] },
      ],
    },
    chinese: {
      name: "火球术",
      ENG_name: "Fireball",
      source: "PHB",
      level: 3,
      school: "V",
      components: { v: true, s: true, m: "一小球蝙蝠粪及硫磺" },
      entries: ["目标点周围半径 20 尺球状区域内的每个生物造成 {@damage 8d6} 点火焰伤害。"],
      entriesHigherLevel: [{ type: "entries", name: "升环施法", entries: ["增加 {@scaledamage 8d6|3-9|1d6}。"] }],
    },
  });

  const fireball = convertSpellRecord(fireballRecord, { snapshotId: "snap-v1" }).document;
  assert.equal(fireball.name, "火球术");
  assert.equal(fireball.type, "spell");
  assert.equal(fireball.system.identifier, "fireball");
  assert.equal(fireball.system.level, 3);
  assert.equal(fireball.system.school, "evo");
  assert.equal(fireball.system.source.book, "PHB 2014");
  assert.equal(fireball.system.source.rules, "2014");
  assert.equal(fireball.system.range.value, "150");
  assert.equal(fireball.system.range.units, "ft");
  assert.deepEqual(fireball.system.target.template, {
    count: "",
    contiguous: false,
    type: "sphere",
    size: "20",
    width: "",
    height: "",
    units: "ft",
  });
  assert.equal(fireball.system.materials.value, "一小球蝙蝠粪及硫磺");
  assert.deepEqual(fireball.system.properties, ["vocal", "somatic", "material"]);

  const acts = Object.values(fireball.system.activities);
  assert.equal(acts.length, 1);
  assert.match(acts[0]._id, /^[A-Za-z0-9]{16}$/);
  assert.equal(acts[0].type, "save");
  assert.deepEqual(acts[0].save?.ability, ["dex"]);
  assert.equal(acts[0].damage?.onSave, "half");
  assert.equal(acts[0].damage?.parts[0].number, 8);
  assert.equal(acts[0].damage?.parts[0].denomination, 6);
  assert.deepEqual(acts[0].damage?.parts[0].types, ["fire"]);
  assert.deepEqual(acts[0].damage?.parts[0].scaling, { mode: "whole", number: 1, formula: "" });
  assert.equal(acts[0].consumption.spellSlot, true);

  // PHB 2014 vs XPHB 2024 Cure Wounds remain distinct
  const cure2014 = convertSpellRecord(makeRecord({
    source: "PHB",
    rulesEdition: "2014",
    englishName: "Cure Wounds",
    chineseName: "疗伤术",
    english: {
      name: "Cure Wounds",
      source: "PHB",
      level: 1,
      school: "V",
      time: [{ number: 1, unit: "action" }],
      range: { type: "point", distance: { type: "touch" } },
      components: { v: true, s: true },
      duration: [{ type: "instant" }],
      miscTags: ["HL"],
      areaTags: ["ST"],
      entries: ["A creature you touch regains a number of hit points equal to {@dice 1d8} + your spellcasting ability modifier."],
      entriesHigherLevel: [{ type: "entries", name: "At Higher Levels", entries: ["Increases by {@scaledice 1d8|1-9|1d8}."] }],
    },
    chinese: { name: "疗伤术", source: "PHB", level: 1, school: "V", entries: ["恢复 {@dice 1d8} + 施法调整值。"] },
  }), { snapshotId: "snap-v1" }).document;

  const cure2024 = convertSpellRecord(makeRecord({
    source: "XPHB",
    rulesEdition: "2024",
    englishName: "Cure Wounds",
    chineseName: "疗伤术",
    english: {
      name: "Cure Wounds",
      source: "XPHB",
      level: 1,
      school: "A",
      edition: "one",
      time: [{ number: 1, unit: "action" }],
      range: { type: "point", distance: { type: "touch" } },
      components: { v: true, s: true },
      duration: [{ type: "instant" }],
      miscTags: ["HL"],
      areaTags: ["ST"],
      entries: ["A creature you touch regains Hit Points equal to {@dice 2d8} plus your spellcasting ability modifier."],
      entriesHigherLevel: [{ type: "entries", name: "Using a Higher-Level Spell Slot", entries: ["Increases by {@scaledice 2d8|1-9|2d8}."] }],
    },
    chinese: { name: "疗伤术", source: "XPHB", level: 1, school: "A", entries: ["恢复 {@dice 2d8} + 施法调整值。"] },
  }), { snapshotId: "snap-v1" }).document;

  assert.equal(cure2014.system.school, "evo");
  assert.equal(cure2014.system.source.rules, "2014");
  assert.equal(Object.values(cure2014.system.activities)[0].healing?.number, 1);
  assert.equal(Object.values(cure2014.system.activities)[0].healing?.bonus, "@mod");
  assert.equal(Object.values(cure2014.system.activities)[0].healing?.scaling.number, 1);

  assert.equal(cure2024.system.school, "abj");
  assert.equal(cure2024.system.source.rules, "2024");
  assert.equal(cure2024.system.source.book, "PHB 2024");
  assert.equal(Object.values(cure2024.system.activities)[0].healing?.number, 2);
  assert.equal(Object.values(cure2024.system.activities)[0].healing?.scaling.number, 2);
  assert.notEqual(cure2014.flags.neptunium.key, cure2024.flags.neptunium.key);
});

test("handles self-origin cone, cantrip attack scaling, multi-variant cantrip, temp HP, and materials", () => {
  // Self-origin cone: Burning Hands
  const burning = convertSpellRecord(makeRecord({
    source: "PHB",
    englishName: "Burning Hands",
    chineseName: "燃烧之手",
    english: {
      name: "Burning Hands",
      source: "PHB",
      level: 1,
      school: "V",
      time: [{ number: 1, unit: "action" }],
      range: { type: "cone", distance: { type: "feet", amount: 15 } },
      components: { v: true, s: true },
      duration: [{ type: "instant" }],
      damageInflict: ["fire"],
      savingThrow: ["dexterity"],
      areaTags: ["N"],
      entries: ["Each creature in a 15-foot cone makes a Dexterity save, taking {@damage 3d6} fire damage on a failed save, or half as much damage on a successful one."],
    },
    chinese: { name: "燃烧之手", source: "PHB", level: 1, school: "V", entries: ["15尺锥状火焰。"] },
  }), { snapshotId: "snap-v1" }).document;
  assert.equal(burning.system.range.units, "self");
  assert.equal(burning.system.target.template.type, "cone");
  assert.equal(burning.system.target.template.size, "15");

  // Cantrip ranged attack: Fire Bolt (must NOT duplicate 2d10/3d10/4d10 from 2014 scaling sentence)
  const fireBolt = convertSpellRecord(makeRecord({
    source: "PHB",
    englishName: "Fire Bolt",
    chineseName: "火焰箭",
    english: {
      name: "Fire Bolt",
      source: "PHB",
      level: 0,
      school: "V",
      time: [{ number: 1, unit: "action" }],
      range: { type: "point", distance: { type: "feet", amount: 120 } },
      components: { v: true, s: true },
      duration: [{ type: "instant" }],
      damageInflict: ["fire"],
      spellAttack: ["R"],
      areaTags: ["ST"],
      scalingLevelDice: { label: "fire damage", scaling: { 1: "1d10", 5: "2d10", 11: "3d10", 17: "4d10" } },
      entries: [
        "Make a ranged spell attack. On a hit, the target takes {@damage 1d10} fire damage.",
        "This spell's damage increases by {@damage 1d10} when you reach 5th level ({@damage 2d10}), 11th level ({@damage 3d10}), and 17th level ({@damage 4d10}).",
      ],
    },
    chinese: { name: "火焰箭", source: "PHB", level: 0, school: "V", entries: ["造成 {@damage 1d10} 点火焰伤害。"] },
  }), { snapshotId: "snap-v1" }).document;
  assert.equal(fireBolt.system.prepared, 2);
  const fbAct = Object.values(fireBolt.system.activities)[0];
  assert.equal(fbAct.type, "attack");
  assert.equal(fbAct.consumption.spellSlot, false);
  assert.equal(fbAct.damage?.parts.length, 1);
  assert.equal(fbAct.damage?.parts[0].number, 1);
  assert.equal(fbAct.damage?.parts[0].denomination, 10);
  assert.deepEqual(fbAct.damage?.parts[0].scaling, { mode: "whole", number: 1, formula: "" });

  // Multi-variant cantrip: Toll the Dead
  const toll = convertSpellRecord(makeRecord({
    source: "PHB",
    englishName: "Toll the Dead",
    chineseName: "亡者丧钟",
    english: {
      name: "Toll the Dead",
      source: "PHB",
      level: 0,
      school: "N",
      time: [{ number: 1, unit: "action" }],
      range: { type: "point", distance: { type: "feet", amount: 60 } },
      components: { v: true, s: true },
      duration: [{ type: "instant" }],
      damageInflict: ["necrotic"],
      savingThrow: ["wisdom"],
      scalingLevelDice: [
        { label: "Necrotic damage", scaling: { 1: "1d8", 5: "2d8", 11: "3d8", 17: "4d8" } },
        { label: "Wounded creature", scaling: { 1: "1d12", 5: "2d12", 11: "3d12", 17: "4d12" } },
      ],
      entries: ["Takes {@damage 1d8} necrotic damage, or {@damage 1d12} if wounded."],
    },
    chinese: { name: "亡者丧钟", source: "PHB", level: 0, school: "N", entries: ["{@damage 1d8} 或 {@damage 1d12}。"] },
  }), { snapshotId: "snap-v1" }).document;
  const tollActs = Object.values(toll.system.activities);
  assert.equal(tollActs.length, 2);
  assert.equal(tollActs[0].damage?.parts[0].denomination, 8);
  assert.equal(tollActs[1].damage?.parts[0].denomination, 12);

  // Temp HP + material cost cp->gp + consumed
  const falseLife = convertSpellRecord(makeRecord({
    source: "PHB",
    englishName: "False Life",
    chineseName: "虚假生命",
    english: {
      name: "False Life",
      source: "PHB",
      level: 1,
      school: "N",
      time: [{ number: 1, unit: "action" }],
      range: { type: "point", distance: { type: "self" } },
      components: { v: true, s: true, m: { text: "a diamond worth 50 gp", cost: 5000, consume: true } },
      duration: [{ type: "timed", duration: { type: "hour", amount: 1 } }],
      miscTags: ["THP"],
      entries: ["You gain {@dice 1d4 + 4} temporary hit points for the duration."],
    },
    chinese: { name: "虚假生命", source: "PHB", level: 1, school: "N", components: { v: true, s: true, m: "一颗价值50gp的钻石" }, entries: ["获得临时生命值。"] },
  }), { snapshotId: "snap-v1" }).document;
  assert.equal(falseLife.system.materials.cost, 50);
  assert.equal(falseLife.system.materials.consumed, true);
  assert.equal(falseLife.system.materials.value, "一颗价值50gp的钻石");
  const flAct = Object.values(falseLife.system.activities)[0];
  assert.equal(flAct.type, "heal");
  assert.deepEqual(flAct.healing?.types, ["temphp"]);
  assert.equal(flAct.healing?.number, 1);
  assert.equal(flAct.healing?.denomination, 4);
  assert.equal(flAct.healing?.bonus, "4");
});

test("generates native status ActiveEffects and merges all side-data edge cases cleanly", () => {
  // Condition without side-data -> Paralyzed ActiveEffect
  const holdPerson = convertSpellRecord(makeRecord({
    source: "PHB",
    englishName: "Hold Person",
    chineseName: "定身类人",
    english: {
      name: "Hold Person",
      source: "PHB",
      level: 2,
      school: "E",
      time: [{ number: 1, unit: "action" }],
      range: { type: "point", distance: { type: "feet", amount: 60 } },
      components: { v: true, s: true },
      duration: [{ type: "timed", duration: { type: "minute", amount: 1 }, concentration: true }],
      savingThrow: ["wisdom"],
      conditionInflict: ["paralyzed"],
      entries: ["Target is {@condition paralyzed} on a failed Wisdom save."],
    },
    chinese: { name: "定身类人", source: "PHB", level: 2, school: "E", entries: ["目标陷入{@condition 麻痹}。"] },
  }), { snapshotId: "snap-v1" }).document;
  assert.equal(holdPerson.effects.length, 1);
  assert.deepEqual(holdPerson.effects[0].statuses, ["paralyzed"]);
  assert.equal(holdPerson.effects[0].duration.seconds, 60);
  const hpAct = Object.values(holdPerson.system.activities)[0];
  assert.equal(hpAct.effects[0]._id, holdPerson.effects[0]._id);

  // Side-data Shield (reaction preserved + descriptionEntries rendered + ADD -> 2)
  const shield = convertSpellRecord(makeRecord({
    source: "XPHB",
    rulesEdition: "2024",
    englishName: "Shield",
    chineseName: "护盾术",
    english: {
      name: "Shield",
      source: "XPHB",
      level: 1,
      school: "A",
      time: [{ number: 1, unit: "reaction", condition: "when hit" }],
      range: { type: "point", distance: { type: "self" } },
      components: { v: true, s: true },
      duration: [{ type: "timed", duration: { type: "round", amount: 1 } }],
      entries: ["+5 AC."],
    },
    chinese: {
      name: "护盾术",
      source: "XPHB",
      level: 1,
      school: "A",
      time: [{ number: 1, unit: "reaction", condition: "当你被攻击命中时" }],
      entries: ["+5 AC。"],
    },
    sideData: {
      name: "Shield",
      source: "XPHB",
      activities: [{ type: "utility", activation: { type: "action" }, effects: [{ foundryId: "shield" }] }],
      effects: [{
        foundryId: "shield",
        name: "Imperceptible Barrier",
        disabled: true,
        duration: { rounds: 1 },
        changes: [{ key: "system.attributes.ac.bonus", mode: "ADD", value: 5 }],
        descriptionEntries: ["+5 bonus to AC and immune to {@i Magic Missile}."],
      }],
    },
  }), { snapshotId: "snap-v1" }).document;
  assert.equal(shield.flags.neptunium.automationSource, "side-data");
  assert.equal(shield.system.activation.condition, "当你被攻击命中时");
  const shAct = Object.values(shield.system.activities)[0];
  assert.equal(shAct.activation.type, "reaction");
  assert.equal(shAct.activation.override, false);
  assert.equal(shield.effects[0].changes[0].mode, 2);
  assert.equal(shield.effects[0].changes[0].value, "5");
  assert.match(shield.effects[0].description, /<em>Magic Missile<\/em>/);

  // Hex rider + Spirit Guardians MULTIPLY + Bless system override + Elemental Weapon array change value
  const hex = convertSpellRecord(makeRecord({
    source: "XPHB",
    rulesEdition: "2024",
    englishName: "Hex",
    chineseName: "脆弱诅咒",
    english: {
      name: "Hex",
      source: "XPHB",
      level: 1,
      school: "E",
      time: [{ number: 1, unit: "bonus" }],
      range: { type: "point", distance: { type: "feet", amount: 90 } },
      components: { v: true, s: true },
      duration: [{ type: "timed", duration: { type: "hour", amount: 1 }, concentration: true }],
      entries: ["Extra necrotic damage."],
    },
    chinese: { name: "脆弱诅咒", source: "XPHB", level: 1, school: "E", entries: ["额外黯蚀伤害。"] },
    sideData: {
      name: "Hex",
      source: "XPHB",
      activities: [
        { name: "Bonus Hex Damage", type: "damage", activation: { type: "", condition: "when you hit" }, range: { units: "any" }, damage: { parts: [{ number: 1, denomination: 6, types: ["necrotic"], scaling: { number: 1 } }] } },
        { name: "Place Curse", type: "utility", activation: { type: "action" }, effects: [{ foundryId: "hex" }] },
      ],
      effects: [{ foundryId: "hex", name: "Hexed Strength", statuses: ["cursed"], changes: [{ key: "system.abilities.str.check.roll.mode", mode: "ADD", value: -1 }] }],
    },
  }), { snapshotId: "snap-v1" }).document;
  const hexActs = Object.values(hex.system.activities);
  assert.equal(hexActs[0].activation.override, true);
  assert.equal(hexActs[0].activation.type, "");
  assert.equal(hexActs[0].consumption.spellSlot, false);
  assert.equal(hexActs[0].range.override, true);
  assert.equal(hexActs[0].damage?.parts[0].scaling.mode, "");

  // Effects-only side-data (Blade Ward) + system-only side-data (Lightning Lure) + unresolved foundryId (Witch Bolt)
  const bladeWard = convertSpellRecord(makeRecord({
    source: "PHB",
    englishName: "Blade Ward",
    chineseName: "剑刃防护",
    english: {
      name: "Blade Ward",
      source: "PHB",
      level: 0,
      school: "A",
      time: [{ number: 1, unit: "action" }],
      range: { type: "point", distance: { type: "self" } },
      components: { v: true, s: true },
      duration: [{ type: "timed", duration: { type: "round", amount: 1 } }],
      entries: ["Resistance to weapon damage."],
    },
    chinese: { name: "剑刃防护", source: "PHB", level: 0, school: "A", entries: ["抗性。"] },
    sideData: {
      name: "Blade Ward",
      source: "PHB",
      effects: [{ changes: [{ key: "system.traits.dr.value", mode: "CUSTOM", value: "slashing" }] }],
    },
  }), { snapshotId: "snap-v1" }).document;
  assert.equal(bladeWard.flags.neptunium.automationSource, "side-data");
  assert.equal(bladeWard.effects.length, 1);
  assert.equal(bladeWard.effects[0].changes[0].mode, 0);
  assert.equal(Object.values(bladeWard.system.activities)[0].effects[0]._id, bladeWard.effects[0]._id);

  const lightningLure = convertSpellRecord(makeRecord({
    source: "TCE",
    englishName: "Lightning Lure",
    chineseName: "闪电牵引",
    english: {
      name: "Lightning Lure",
      source: "TCE",
      level: 0,
      school: "V",
      time: [{ number: 1, unit: "action" }],
      range: { type: "radius", distance: { type: "feet", amount: 15 } },
      components: { v: true },
      duration: [{ type: "instant" }],
      savingThrow: ["strength"],
      damageInflict: ["lightning"],
      entries: ["Must succeed on a Strength saving throw or take {@damage 1d8} lightning damage."],
    },
    chinese: { name: "闪电牵引", source: "TCE", level: 0, school: "V", entries: ["闪电伤害。"] },
    sideData: {
      name: "Lightning Lure",
      source: "TCE",
      system: { "range.value": 15, "range.units": "ft", "target.template.type": "" },
    },
  }), { snapshotId: "snap-v1" }).document;
  assert.equal(lightningLure.flags.neptunium.automationSource, "english-structured");
  assert.equal(lightningLure.system.range.value, "15");
  assert.equal(lightningLure.system.range.units, "ft");
  assert.equal(lightningLure.system.target.template.type, "");
  assert.equal(lightningLure.system.target.template.size, "");

  const witchBoltRes = convertSpellRecord(makeRecord({
    source: "PHB",
    englishName: "Witch Bolt",
    chineseName: "巫术箭",
    english: {
      name: "Witch Bolt",
      source: "PHB",
      level: 1,
      school: "V",
      time: [{ number: 1, unit: "action" }],
      range: { type: "point", distance: { type: "feet", amount: 30 } },
      components: { v: true, s: true },
      duration: [{ type: "timed", duration: { type: "minute", amount: 1 }, concentration: true }],
      entries: ["Sustained lightning."],
    },
    chinese: { name: "巫术箭", source: "PHB", level: 1, school: "V", entries: ["闪电。"] },
    sideData: {
      name: "Witch Bolt",
      source: "PHB",
      activities: [{ type: "attack", effects: [{ foundryId: "missingId" }] }],
    },
  }), { snapshotId: "snap-v1" });
  assert.equal(Object.values(witchBoltRes.document.system.activities)[0].effects.length, 0);
  assert.ok(witchBoltRes.warnings.some(w => w.includes("missingId")));

  const guardians = convertSpellRecord(makeRecord({
    source: "XPHB",
    rulesEdition: "2024",
    englishName: "Spirit Guardians",
    chineseName: "灵体卫士",
    english: {
      name: "Spirit Guardians",
      source: "XPHB",
      level: 3,
      school: "C",
      time: [{ number: 1, unit: "action" }],
      range: { type: "emanation", distance: { type: "feet", amount: 15 } },
      components: { v: true, s: true },
      duration: [{ type: "timed", duration: { type: "minute", amount: 10 }, concentration: true }],
      entries: ["Speed halved."],
    },
    chinese: { name: "灵体卫士", source: "XPHB", level: 3, school: "C", entries: ["速度减半。"] },
    sideData: {
      name: "Spirit Guardians",
      source: "XPHB",
      system: { "target.affects.count": "1", "target.affects.type": "creature" },
      activities: [{ type: "save", effects: [{ foundryId: "sg" }] }],
      effects: [{ foundryId: "sg", name: "Half Speed", changes: [{ key: "system.attributes.movement.walk", mode: "MULTIPLY", value: 0.5 }, { key: "system.damage.parts", mode: "ADD", value: [["1d4", "acid"]] }] }],
    },
  }), { snapshotId: "snap-v1" }).document;
  assert.equal(guardians.effects[0].changes[0].mode, 1);
  assert.equal(guardians.effects[0].changes[0].value, "0.5");
  assert.equal(guardians.effects[0].changes[1].value, '[["1d4","acid"]]');
});

test("handles zh-only structured conversion, epic level clamping, validation errors, and deterministic output", () => {
  // zh-only parses Chinese 5etools structure & conservative prose without blanket degradation
  const zhOnly = convertSpellRecord(makeRecord({
    source: "OursCotO",
    rulesEdition: "unknown",
    library: "ours",
    pairingStatus: "zh-only",
    englishName: null,
    chineseName: "构装体瘫痪术",
    chinese: {
      name: "构装体瘫痪术",
      source: "OursCotO",
      level: 4,
      school: "T",
      time: [{ number: 1, unit: "Bonus" }],
      range: { type: "point", distance: { type: "squares", amount: 6 } },
      components: { v: true },
      duration: [{ type: "timed", duration: { type: "week", amount: 1 } }],
      entries: ["目标必须进行敏捷豁免，豁免失败受 {@damage 8d6} 点伤害，成功减半。"],
    },
  }), { snapshotId: "snap-v1" });

  assert.equal(zhOnly.degraded, false);
  assert.equal(zhOnly.document.flags.neptunium.automationSource, "chinese-structured");
  assert.deepEqual(zhOnly.document.flags.neptunium.degradationReasons, []);
  assert.equal(zhOnly.document.system.activation.type, "bonus");
  assert.equal(zhOnly.document.system.duration.units, "day");
  assert.equal(zhOnly.document.system.duration.value, "7");
  assert.equal(zhOnly.document.system.range.units, "spec");
  assert.equal(zhOnly.document.system.source.custom, "OursCotO");
  const zhAct = Object.values(zhOnly.document.system.activities)[0];
  assert.equal(zhAct.type, "save");
  assert.deepEqual(zhAct.save.ability, ["dex"]);
  assert.equal(zhAct.damage.onSave, "half");
  assert.equal(zhAct.damage.parts[0].number, 8);
  assert.equal(zhAct.damage.parts[0].denomination, 6);

  // Epic level > 9 still sets degraded flag with epic-level-clamped reason
  const epic = convertSpellRecord(makeRecord({
    source: "EmperrorsNewGroove",
    rulesEdition: "unknown",
    library: "third-party",
    pairingStatus: "zh-only",
    englishName: "Karsus's Avatar",
    chineseName: "卡尔萨斯化身",
    chinese: {
      name: "卡尔萨斯化身",
      ENG_name: "Karsus's Avatar",
      source: "EmperrorsNewGroove",
      level: 12,
      school: "A",
      time: [{ number: 1, unit: "action" }],
      range: { type: "point", distance: { type: "self" } },
      components: { v: true },
      duration: [{ type: "instant" }],
      entries: ["十一环以上奥术。"],
    },
  }), { snapshotId: "snap-v1" });
  assert.equal(epic.document.system.level, 9);
  assert.equal(epic.degraded, true);
  assert.equal(epic.document.flags.neptunium.automationSource, "chinese-structured");
  assert.deepEqual(epic.document.flags.neptunium.degradationReasons, ["epic-level-clamped"]);

  // Deterministic across repeated conversions
  const second = convertSpellRecord(makeRecord({
    source: "OursCotO",
    rulesEdition: "unknown",
    library: "ours",
    pairingStatus: "zh-only",
    englishName: null,
    chineseName: "构装体瘫痪术",
    chinese: {
      name: "构装体瘫痪术",
      source: "OursCotO",
      level: 4,
      school: "T",
      time: [{ number: 1, unit: "Bonus" }],
      range: { type: "point", distance: { type: "squares", amount: 6 } },
      components: { v: true },
      duration: [{ type: "timed", duration: { type: "week", amount: 1 } }],
      entries: ["目标必须进行敏捷豁免，豁免失败受 {@damage 8d6} 点伤害，成功减半。"],
    },
  }), { snapshotId: "snap-v1" });
  assert.equal(JSON.stringify(zhOnly.document), JSON.stringify(second.document));

  // Reject invalid snapshotId, negative/float level, and prototype pollution paths
  assert.throws(() => convertSpellRecord(zhOnly.document, { snapshotId: "" }), /requires a valid SpellShardRecord/i);
  const validRec = makeRecord({
    source: "PHB",
    englishName: "Invalid",
    chineseName: "无效",
    english: { name: "Invalid", source: "PHB", level: -1, school: "V", entries: [] },
  });
  assert.throws(() => convertSpellRecord(validRec, { snapshotId: "" }), /snapshotId/i);
  assert.throws(() => convertSpellRecord(validRec, { snapshotId: "snap-v1" }), /invalid spell level/i);
  assert.throws(() => convertSpellRecord(makeRecord({
    source: "PHB",
    englishName: "Pollute",
    chineseName: "污染",
    english: { name: "Pollute", source: "PHB", level: 1, school: "V", entries: ["Hi"] },
    sideData: { name: "Pollute", source: "PHB", system: { "__proto__.polluted": true } },
  }), { snapshotId: "snap-v1" }), /Unsafe sideData\.system/i);
});

test("zh-only spell Chinese semantics handle formatted attack/cantrip scaling, bare-dice AoE + embedded upcast, healing, negative guards, and bilingual English invariant", () => {
  // 1. Formatted Chinese ranged spell attack + cantrip scaling with extra distance inside parens
  const flash = convertSpellRecord(makeRecord({
    source: "OursLLTT",
    library: "ours",
    rulesEdition: "unknown",
    pairingStatus: "zh-only",
    englishName: null,
    chineseName: "闪光术",
    chinese: {
      name: "闪光术",
      source: "OursLLTT",
      level: 0,
      school: "V",
      time: [{ number: 1, unit: "action" }],
      range: { type: "point", distance: { type: "feet", amount: 60 } },
      components: { v: true, s: true },
      duration: [{ type: "instant" }],
      entries: [
        "你向射程内的一个目标发射一道光耀能量脉冲。对目标进行一次{@b 远程法术攻击}。命中时，目标受到{@b {@dice 1d8}}光耀伤害。",
        "此法术的伤害在5级（{@b {@dice 2d8}, 30尺}）、11级（{@b {@dice 3d8}, 40尺}）和17级（{@b {@dice 4d8}, 50尺}）时提升{@dice 1d8}。",
      ],
    },
  }), { snapshotId: "snap-zh-1" }).document;
  const flashAct = Object.values(flash.system.activities)[0];
  assert.equal(flash.flags.neptunium.automationSource, "chinese-structured");
  assert.equal(flashAct.type, "attack");
  assert.equal(flashAct.attack.type.value, "ranged");
  assert.equal(flashAct.attack.type.classification, "spell");
  assert.equal(flashAct.damage.parts[0].number, 1);
  assert.equal(flashAct.damage.parts[0].denomination, 8);
  assert.deepEqual(flashAct.damage.parts[0].types, ["radiant"]);
  assert.deepEqual(flashAct.damage.parts[0].scaling, { mode: "whole", number: 1, formula: "" });

  // 2. Bare-dice Chinese damage + sphere AoE + embedded 升环施法 block (must NOT duplicate damage clauses)
  const lungRot = convertSpellRecord(makeRecord({
    source: "OursCotO",
    library: "ours",
    rulesEdition: "unknown",
    pairingStatus: "zh-only",
    englishName: null,
    chineseName: "肺腐蒸汽",
    chinese: {
      name: "肺腐蒸汽",
      source: "OursCotO",
      level: 6,
      school: "N",
      time: [{ number: 1, unit: "action" }],
      range: { type: "point", distance: { type: "feet", amount: 90 } },
      components: { v: true, s: true },
      duration: [{ type: "timed", duration: { type: "minute", amount: 1 }, concentration: true }],
      entries: [
        "在施法距离内你选定的一点涌出形成半径20尺的球体。区域内生物必须进行一次体质豁免，豁免失败者受到4d8点暗蚀伤害，成功则伤害减半。",
        {
          type: "entries",
          name: "升环施法",
          entries: ["使用七环或更高环阶法术位施展此法术时，法术位每比六环高一环，伤害就增加1d8。"],
        },
      ],
    },
  }), { snapshotId: "snap-zh-2" }).document;
  assert.equal(lungRot.system.target.template.type, "sphere");
  assert.equal(lungRot.system.target.template.size, "20");
  const lungActs = Object.values(lungRot.system.activities);
  assert.equal(lungActs.length, 1);
  assert.equal(lungActs[0].type, "save");
  assert.deepEqual(lungActs[0].save.ability, ["con"]);
  assert.equal(lungActs[0].damage.onSave, "half");
  assert.equal(lungActs[0].damage.parts.length, 1);
  assert.equal(lungActs[0].damage.parts[0].number, 4);
  assert.equal(lungActs[0].damage.parts[0].denomination, 8);
  assert.deepEqual(lungActs[0].damage.parts[0].types, ["necrotic"]);
  assert.deepEqual(lungActs[0].damage.parts[0].scaling, { mode: "whole", number: 1, formula: "" });

  // 3. Chinese healing & tempHP + flat upcast scaling
  const auraHeal = convertSpellRecord(makeRecord({
    source: "OursHB",
    library: "ours",
    rulesEdition: "unknown",
    pairingStatus: "zh-only",
    englishName: null,
    chineseName: "生命复苏",
    chinese: {
      name: "生命复苏",
      source: "OursHB",
      level: 2,
      school: "V",
      time: [{ number: 1, unit: "action" }],
      range: { type: "point", distance: { type: "touch" } },
      components: { v: true },
      duration: [{ type: "instant" }],
      entries: [
        "目标恢复等于{@dice 3d10} + 你的施法属性调整值的生命值，并获得3d10临时生命值。",
      ],
      entriesHigherLevel: [
        { type: "entries", name: "升环施法", entries: ["当你使用 3 环或更高的法术位施展此法术时，每比 2 环高一环，临时生命值增加 3。"] },
      ],
    },
  }), { snapshotId: "snap-zh-3" }).document;
  const healActs = Object.values(auraHeal.system.activities).filter(a => a.type === "heal");
  assert.equal(healActs.length, 2);
  assert.equal(healActs[0].healing.number, 3);
  assert.equal(healActs[0].healing.denomination, 10);
  assert.equal(healActs[0].healing.bonus, "@mod");
  assert.deepEqual(healActs[0].healing.types, ["healing"]);
  assert.deepEqual(healActs[0].healing.scaling, { mode: "whole", number: null, formula: "3" });
  assert.deepEqual(healActs[1].healing.types, ["temphp"]);

  // 4. Negative guards: passive attack mention, self save proficiency, distance upcast, and #$prompt_number$#
  const guarded = convertSpellRecord(makeRecord({
    source: "OursPsion",
    library: "ours",
    rulesEdition: "unknown",
    pairingStatus: "zh-only",
    englishName: null,
    chineseName: "护盾折射",
    chinese: {
      name: "护盾折射",
      source: "OursPsion",
      level: 1,
      school: "A",
      time: [{ number: 1, unit: "reaction", condition: "当你受到{@damage 1d8}点火焰伤害时" }],
      range: { type: "point", distance: { type: "self" } },
      components: { v: true },
      duration: [{ type: "timed", duration: { type: "minute", amount: 1 } }],
      entries: [
        "你在力量和体质豁免检定上具有熟练。若该法术涉及远程法术攻击，你可以将其偏转。",
        "如果使用灵能点，造成 {@damage 2d4 + (#$prompt_number:min=1,max=16,default=1$#*2)d4} 点力场伤害。",
      ],
      entriesHigherLevel: [
        { type: "entries", name: "升环施法", entries: ["每提升一环，法术距离增加 10 尺。"] },
      ],
    },
  }), { snapshotId: "snap-zh-4" }).document;
  const guardedActs = Object.values(guarded.system.activities);
  assert.equal(guardedActs.length, 1);
  assert.equal(guardedActs[0].type, "utility");
  assert.equal(JSON.stringify(guarded.system.activities).includes("#$"), false);

  // 5. Bilingual invariant: paired spell always derives mechanics from English structure
  const bilingual = convertSpellRecord(makeRecord({
    source: "PHB",
    library: "official",
    rulesEdition: "2014",
    pairingStatus: "bilingual",
    englishName: "Fire Test",
    chineseName: "火焰测试",
    english: {
      name: "Fire Test",
      source: "PHB",
      level: 1,
      school: "V",
      time: [{ number: 1, unit: "action" }],
      range: { type: "point", distance: { type: "feet", amount: 60 } },
      components: { v: true },
      duration: [{ type: "instant" }],
      savingThrow: ["dexterity"],
      entries: ["Each creature must make a Dexterity saving throw, taking {@damage 2d6} fire damage on a failed save."],
    },
    chinese: {
      name: "火焰测试",
      ENG_name: "Fire Test",
      source: "PHB",
      level: 1,
      school: "V",
      time: [{ number: 1, unit: "action" }],
      range: { type: "point", distance: { type: "feet", amount: 60 } },
      components: { v: true },
      duration: [{ type: "instant" }],
      entries: ["目标必须进行体质豁免，豁免失败受到 8d8 点寒冷伤害。"],
    },
  }), { snapshotId: "snap-bi" }).document;
  assert.equal(bilingual.flags.neptunium.automationSource, "english-structured");
  const biAct = Object.values(bilingual.system.activities)[0];
  assert.deepEqual(biAct.save.ability, ["dex"]);
  assert.equal(biAct.damage.parts[0].number, 2);
  assert.equal(biAct.damage.parts[0].denomination, 6);
  assert.deepEqual(biAct.damage.parts[0].types, ["fire"]);
});

test("Batch 1 systemic spell fixes: conditions, ranges, formulas, multi-activity scaling, AoE templates, and multi-save", () => {
  // 1. False condition suppression (English authoritative metadata + zh-only immunity/cure/object)
  const hastePhb = convertSpellRecord(makeRecord({
    source: "PHB",
    englishName: "Haste",
    chineseName: "加速术",
    english: {
      name: "Haste",
      source: "PHB",
      level: 3,
      school: "T",
      time: [{ number: 1, unit: "action" }],
      range: { type: "point", distance: { type: "feet", amount: 30 } },
      duration: [{ type: "timed", duration: { type: "minute", amount: 1 }, concentration: true }],
      entries: ["When the spell ends, the target can't move or take actions until after its next turn, and suffers {@condition incapacitated}-like lethargy."],
    },
  }), { snapshotId: "snap-b1" });
  assert.equal(hastePhb.document.effects.length, 0);

  const sleepPhb = convertSpellRecord(makeRecord({
    source: "PHB",
    englishName: "Sleep",
    chineseName: "睡眠术",
    english: {
      name: "Sleep",
      source: "PHB",
      level: 1,
      school: "E",
      time: [{ number: 1, unit: "action" }],
      range: { type: "point", distance: { type: "feet", amount: 90 } },
      duration: [{ type: "timed", duration: { type: "minute", amount: 1 } }],
      conditionInflict: ["unconscious"],
      entries: ["Affected creatures fall {@condition unconscious}. {@condition Charmed}-immune creatures aren't affected."],
    },
  }), { snapshotId: "snap-b1" });
  assert.deepEqual(sleepPhb.document.effects.flatMap(e => e.statuses), ["unconscious"]);

  const zhProtect = convertSpellRecord(makeRecord({
    source: "HB",
    library: "third-party",
    rulesEdition: "unknown",
    pairingStatus: "zh-only",
    englishName: null,
    chineseName: "纯洁灵光",
    chinese: {
      name: "纯洁灵光",
      source: "HB",
      level: 4,
      school: "A",
      time: [{ number: 1, unit: "action" }],
      range: { type: "point", distance: { type: "feet", amount: 30 } },
      duration: [{ type: "timed", duration: { type: "minute", amount: 10 }, concentration: true }],
      entries: ["盟友无法陷入{@condition 魅惑}或{@condition 恐慌}状态，也不会被{@condition 震慑}。被法术附着的物体视作{@condition 隐形}。"],
    },
  }), { snapshotId: "snap-b1" });
  assert.equal(zhProtect.document.effects.length, 0);

  // 2. Range unit normalization ("ft", "mile", "plane", embedded "5 feet") without spec fallback warnings
  const rangeFt = convertSpellRecord(makeRecord({
    source: "HB",
    library: "third-party",
    pairingStatus: "zh-only",
    englishName: null,
    chineseName: "简写距离术",
    chinese: {
      name: "简写距离术",
      source: "HB",
      level: 1,
      school: "V",
      time: [{ number: 1, unit: "action" }],
      range: { type: "point", distance: { type: "ft", amount: 60 } },
      duration: [{ type: "instant" }],
      entries: ["闪光。"],
    },
  }), { snapshotId: "snap-b1" });
  assert.deepEqual(rangeFt.document.system.range, { value: "60", units: "ft", special: "" });
  assert.equal(rangeFt.warnings.some(w => w.includes("Unrecognized")), false);

  const rangeMile = convertSpellRecord(makeRecord({
    source: "PHB",
    englishName: "Distant Whisper",
    chineseName: "千里传音",
    english: {
      name: "Distant Whisper",
      source: "PHB",
      level: 3,
      school: "T",
      time: [{ number: 1, unit: "action" }],
      range: { type: "point", distance: { type: "mile", amount: 5 } },
      duration: [{ type: "instant" }],
      entries: ["Send a message."],
    },
  }), { snapshotId: "snap-b1" });
  assert.deepEqual(rangeMile.document.system.range, { value: "5", units: "mi", special: "" });

  // Also verify standard point distance object with "5 feet" type string
  const rangeFeetStr = convertSpellRecord(makeRecord({
    source: "TCE",
    englishName: "Melee Cantrip",
    chineseName: "近战戏法",
    english: {
      name: "Melee Cantrip",
      source: "TCE",
      level: 0,
      school: "V",
      time: [{ number: 1, unit: "action" }],
      range: { type: "point", distance: { type: "5 feet" } },
      duration: [{ type: "instant" }],
      entries: ["Test."],
    },
  }), { snapshotId: "snap-b1" });
  assert.equal(rangeFeetStr.document.system.range.units, "ft");
  assert.equal(rangeFeetStr.document.system.range.value, "5");

  const rangePlane = convertSpellRecord(makeRecord({
    source: "PHB",
    englishName: "Planar Message",
    chineseName: "位面传讯",
    english: {
      name: "Planar Message",
      source: "PHB",
      level: 3,
      school: "D",
      time: [{ number: 1, unit: "action" }],
      range: { type: "point", distance: { type: "plane" } },
      duration: [{ type: "instant" }],
      entries: ["Send across planes."],
    },
  }), { snapshotId: "snap-b1" });
  assert.deepEqual(rangePlane.document.system.range, { value: "", units: "spec", special: "Same plane" });
  assert.equal(rangePlane.warnings.some(w => w.includes("Unrecognized")), false);

  // 3. L0 fixes: Booming Blade double-level rewrite & PHB Witch Bolt curated sideData fallback
  const booming = convertSpellRecord(makeRecord({
    source: "TCE",
    englishName: "Booming Blade",
    chineseName: "轰雷剑",
    english: {
      name: "Booming Blade",
      source: "TCE",
      level: 0,
      school: "V",
      time: [{ number: 1, unit: "action" }],
      range: { type: "point", distance: { type: "self" } },
      duration: [{ type: "timed", duration: { type: "round", amount: 1 } }],
      entries: ["Make a melee attack."],
    },
    sideData: {
      name: "Booming Blade",
      source: "TCE",
      activities: [
        {
          type: "damage",
          damage: {
            parts: [
              { custom: { enabled: true, formula: "(floor(((@details.level + @attributes.spell.level) + 1) / 6))d8" }, types: ["thunder"] },
            ],
          },
        },
      ],
    },
  }), { snapshotId: "snap-b1" });
  assert.equal(
    JSON.stringify(booming.document.system.activities).includes("@attributes.spell.level"),
    false,
  );
  assert.equal(
    Object.values(booming.document.system.activities)[0].damage.parts[0].custom.formula,
    "(floor((@details.level + 1) / 6))d8",
  );

  const witchBolt = convertSpellRecord(makeRecord({
    source: "PHB",
    englishName: "Witch Bolt",
    chineseName: "巫术箭",
    english: {
      name: "Witch Bolt",
      source: "PHB",
      level: 1,
      school: "V",
      time: [{ number: 1, unit: "action" }],
      range: { type: "point", distance: { type: "feet", amount: 30 } },
      duration: [{ type: "timed", duration: { type: "minute", amount: 1 }, concentration: true }],
      spellAttack: ["R"],
      damageInflict: ["lightning"],
      entries: ["Make a ranged spell attack dealing {@damage 1d12} lightning damage."],
    },
    sideData: {
      name: "Witch Bolt",
      source: "PHB",
      activities: [
        { type: "attack", effects: [{ foundryId: "witchBolt" }] },
      ],
    },
  }), { snapshotId: "snap-b1" });
  assert.equal(witchBolt.warnings.some(w => w.includes("Unresolved sideData effect foundryId")), false);
  assert.ok(witchBolt.document.effects.some(e => e.name === "Witch Bolt" || e.name === "巫术箭"));

  // 4. Multi-activity scaling (Spirit Guardians scales both; Wall of Fire initial-only stays selective)
  const sg = convertSpellRecord(makeRecord({
    source: "XPHB",
    rulesEdition: "2024",
    englishName: "Spirit Guardians",
    chineseName: "灵体卫士",
    english: {
      name: "Spirit Guardians",
      source: "XPHB",
      level: 3,
      school: "C",
      time: [{ number: 1, unit: "action" }],
      range: { type: "emanation", distance: { type: "feet", amount: 15 } },
      duration: [{ type: "timed", duration: { type: "minute", amount: 10 }, concentration: true }],
      savingThrow: ["wisdom"],
      damageInflict: ["radiant", "necrotic"],
      entries: [
        "Each creature makes a Wisdom saving throw. On a failed save, it takes {@damage 3d8} radiant damage (if you are good or neutral) or {@damage 3d8} necrotic damage (if you are evil), and half as much on a success.",
      ],
      entriesHigherLevel: [
        { type: "entries", name: "Using a Higher-Level Spell Slot", entries: ["The damage increases by {@scaledamage 3d8|3-9|1d8} for each slot level above 3."] },
      ],
    },
  }), { snapshotId: "snap-b1" });
  const sgActs = Object.values(sg.document.system.activities).filter(a => a.damage?.parts?.length > 0);
  assert.equal(sgActs.length, 2);
  assert.equal(sgActs.every(a => a.damage.parts[0].scaling.mode === "whole"), true);

  const wallOfFire = convertSpellRecord(makeRecord({
    source: "PHB",
    englishName: "Wall of Fire",
    chineseName: "火墙术",
    english: {
      name: "Wall of Fire",
      source: "PHB",
      level: 4,
      school: "V",
      time: [{ number: 1, unit: "action" }],
      range: { type: "point", distance: { type: "feet", amount: 120 } },
      duration: [{ type: "timed", duration: { type: "minute", amount: 1 }, concentration: true }],
      savingThrow: ["dexterity"],
      damageInflict: ["fire"],
      areaTags: ["W"],
      entries: [
        "You create a wall 60 feet long, 20 feet high, and 1 foot thick. Each creature makes a Dexterity saving throw, taking {@damage 5d8} fire damage on a failed save, or half on a success.",
        "One side deals {@damage 5d8} fire damage to creatures ending their turn near it.",
      ],
      entriesHigherLevel: [
        { type: "entries", name: "At Higher Levels", entries: ["The initial damage increases by {@scaledamage 5d8|4-9|1d8} for each slot level above 4."] },
      ],
    },
  }), { snapshotId: "snap-b1" });
  assert.equal(wallOfFire.document.system.target.template.type, "wall");
  assert.equal(wallOfFire.document.system.target.template.size, "60");
  assert.equal(wallOfFire.document.system.target.template.height, "20");
  const wofParts = Object.values(wallOfFire.document.system.activities).flatMap(a => a.damage?.parts ?? []);
  assert.equal(wofParts.length, 2);
  assert.equal(wofParts[0].scaling.mode, "whole");
  assert.equal(wofParts[1].scaling.mode, "");

  // 5. AoE templates & multi-save (Sleet Storm XPHB, Blade Barrier, Storm Sphere, Thunderclap)
  const sleetStormXphb = convertSpellRecord(makeRecord({
    source: "XPHB",
    rulesEdition: "2024",
    englishName: "Sleet Storm",
    chineseName: "冰风暴",
    english: {
      name: "Sleet Storm",
      source: "XPHB",
      level: 3,
      school: "C",
      time: [{ number: 1, unit: "action" }],
      range: { type: "point", distance: { type: "feet", amount: 150 } },
      duration: [{ type: "timed", duration: { type: "minute", amount: 1 }, concentration: true }],
      savingThrow: ["dexterity", "constitution"],
      areaTags: ["Y"],
      entries: [
        "Until the spell ends, freezing rain falls in a 40-foot-tall, 20-foot-radius Cylinder. Each creature makes a Dexterity saving throw or falls prone, and concentration checks trigger a Constitution saving throw.",
      ],
    },
  }), { snapshotId: "snap-b1" });
  assert.equal(sleetStormXphb.document.system.target.template.type, "cylinder");
  assert.equal(sleetStormXphb.document.system.target.template.size, "20");
  assert.equal(sleetStormXphb.document.system.target.template.height, "40");
  assert.deepEqual(
    Object.values(sleetStormXphb.document.system.activities)[0].save.ability,
    ["dex", "con"],
  );

  const thunderclap = convertSpellRecord(makeRecord({
    source: "XGE",
    englishName: "Thunderclap",
    chineseName: "雷鸣掌",
    english: {
      name: "Thunderclap",
      source: "XGE",
      level: 0,
      school: "V",
      time: [{ number: 1, unit: "action" }],
      range: { type: "emanation", distance: { type: "feet", amount: 5 } },
      duration: [{ type: "instant" }],
      savingThrow: ["constitution"],
      damageInflict: ["thunder"],
      areaTags: ["R"],
      entries: ["Each creature within range other than you must succeed on a Constitution saving throw or take {@damage 1d6} thunder damage."],
    },
  }), { snapshotId: "snap-b1" });
  assert.equal(thunderclap.document.system.target.template.type, "radius");
  assert.equal(thunderclap.document.system.target.template.size, "5");
});

test("Batch 2 systemic spell fixes: orphaned riders, ongoing repeat triggers, scaling patterns, heals, and AoE templates", () => {
  // 1. Orphaned attack-role rider damage (Divine Favor XPHB style) emits standalone damage activity instead of utility
  const divineFavor = convertSpellRecord(makeRecord({
    source: "XPHB",
    rulesEdition: "2024",
    englishName: "Divine Favor",
    chineseName: "神恩",
    english: {
      name: "Divine Favor",
      source: "XPHB",
      level: 1,
      school: "T",
      time: [{ number: 1, unit: "bonus" }],
      range: { type: "point", distance: { type: "self" } },
      duration: [{ type: "timed", duration: { type: "minute", amount: 1 } }],
      damageInflict: ["radiant"],
      entries: ["Until the spell ends, your attacks with weapons deal an extra {@damage 1d4} Radiant damage on a hit."],
    },
  }), { snapshotId: "snap-b2" });
  const dfActs = Object.values(divineFavor.document.system.activities);
  assert.equal(dfActs.length, 1);
  assert.equal(dfActs[0].type, "damage");
  assert.equal(dfActs[0].damage.parts[0].number, 1);
  assert.equal(dfActs[0].damage.parts[0].denomination, 4);
  assert.deepEqual(dfActs[0].damage.parts[0].types, ["radiant"]);

  // 2. Ongoing repeat triggers across bonus, action, and zone/turn saves
  const vampTouch = convertSpellRecord(makeRecord({
    source: "PHB",
    englishName: "Vampiric Touch",
    chineseName: "吸血鬼之触",
    english: {
      name: "Vampiric Touch",
      source: "PHB",
      level: 3,
      school: "N",
      time: [{ number: 1, unit: "action" }],
      range: { type: "point", distance: { type: "self" } },
      duration: [{ type: "timed", duration: { type: "minute", amount: 1 }, concentration: true }],
      spellAttack: ["M"],
      damageInflict: ["necrotic"],
      entries: [
        "Make a melee spell attack against a creature within your reach. On a hit, the target takes {@damage 3d6} necrotic damage, and you regain hit points equal to half the amount of necrotic damage dealt. Until the spell ends, you can make the attack again on each of your turns as an action.",
      ],
    },
  }), { snapshotId: "snap-b2" });
  const vtActs = Object.values(vampTouch.document.system.activities);
  assert.equal(vtActs.length, 2);
  assert.equal(vtActs[0].type, "attack");
  assert.equal(vtActs[0].consumption.spellSlot, true);
  assert.equal(vtActs[1].type, "attack");
  assert.equal(vtActs[1].consumption.spellSlot, false);
  assert.equal(vtActs[1].activation.type, "action");

  const heatMetal = convertSpellRecord(makeRecord({
    source: "PHB",
    englishName: "Heat Metal",
    chineseName: "灼热金属",
    english: {
      name: "Heat Metal",
      source: "PHB",
      level: 2,
      school: "T",
      time: [{ number: 1, unit: "action" }],
      range: { type: "point", distance: { type: "feet", amount: 60 } },
      duration: [{ type: "timed", duration: { type: "minute", amount: 1 }, concentration: true }],
      damageInflict: ["fire"],
      savingThrow: ["constitution"],
      entries: [
        "Any creature in physical contact with the object takes {@damage 2d8} fire damage when you cast the spell. Until the spell ends, you can use a bonus action on each of your subsequent turns to cause this damage again.",
      ],
    },
  }), { snapshotId: "snap-b2" });
  const hmActs = Object.values(heatMetal.document.system.activities);
  assert.equal(hmActs.length, 2);
  assert.equal(hmActs[0].consumption.spellSlot, true);
  assert.equal(hmActs[1].consumption.spellSlot, false);
  assert.equal(hmActs[1].activation.type, "bonus");

  // 3. Upcast scaling: English {@damage} increase, dual initial+ongoing Chinese phrasing, flat temphp+damage broadcast, and "每比2环高一级"
  const frostFingers = convertSpellRecord(makeRecord({
    source: "IDRotF",
    englishName: "Frost Fingers",
    chineseName: "霜冻指",
    english: {
      name: "Frost Fingers",
      source: "IDRotF",
      level: 1,
      school: "V",
      time: [{ number: 1, unit: "action" }],
      range: { type: "cone", distance: { type: "feet", amount: 15 } },
      duration: [{ type: "instant" }],
      savingThrow: ["constitution"],
      damageInflict: ["cold"],
      entries: ["Each creature in that area must make a Constitution saving throw, taking {@damage 2d8} cold damage on a failed save, or half as much damage on a successful one."],
      entriesHigherLevel: [{ type: "entries", name: "At Higher Levels", entries: ["When you cast this spell using a spell slot of 2nd level or higher, the damage increases by {@damage 1d8} for each slot level above 1st."] }],
    },
  }), { snapshotId: "snap-b2" });
  assert.deepEqual(
    Object.values(frostFingers.document.system.activities)[0].damage.parts[0].scaling,
    { mode: "whole", number: 1, formula: "" },
  );

  const moonfire = convertSpellRecord(makeRecord({
    source: "OursWoW",
    library: "ours",
    pairingStatus: "zh-only",
    englishName: null,
    chineseName: "月火术",
    chinese: {
      name: "月火术",
      source: "OursWoW",
      level: 1,
      school: "V",
      time: [{ number: 1, unit: "action" }],
      range: { type: "point", distance: { type: "feet", amount: 60 } },
      duration: [{ type: "timed", duration: { type: "minute", amount: 1 }, concentration: true }],
      savingThrow: ["dexterity"],
      damageInflict: ["radiant"],
      entries: [
        "一道月光灼烧目标。目标进行一次敏捷豁免检定。豁免失败时，它受到{@damage 2d8}点光耀伤害。",
        "此外，在目标的每个回合结束时，它必须再进行一次敏捷豁免检定，失败则受到{@damage 2d8}点光耀伤害。",
      ],
      entriesHigherLevel: [
        { type: "entries", name: "升环施法", entries: ["法术位每高于1环，初始伤害和后续伤害均增加{@dice 1d8}。"] },
      ],
    },
  }), { snapshotId: "snap-b2" });
  const mfSaveActs = Object.values(moonfire.document.system.activities).filter(a => a.damage?.parts?.length > 0);
  assert.equal(mfSaveActs.length >= 2, true);
  assert.equal(mfSaveActs.every(a => a.damage.parts[0].scaling.mode === "whole"), true);

  const armorOfAshes = convertSpellRecord(makeRecord({
    source: "TEB:SV",
    library: "third-party",
    pairingStatus: "zh-only",
    englishName: null,
    chineseName: "灰烬护甲",
    chinese: {
      name: "灰烬护甲",
      source: "TEB:SV",
      level: 1,
      school: "A",
      time: [{ number: 1, unit: "action" }],
      range: { type: "point", distance: { type: "self" } },
      duration: [{ type: "timed", duration: { type: "hour", amount: 1 } }],
      damageInflict: ["fire"],
      entries: ["你获得5点临时生命值。若一个生物以近战攻击命中你，它受到5点火焰伤害。"],
      entriesHigherLevel: [
        { type: "entries", name: "升环施法", entries: ["当你使用2环或更高法术位施放此法术时，你使用的法术位每比1环高一环，临时生命值与火焰伤害就都提高5点。"] },
      ],
    },
  }), { snapshotId: "snap-b2" });
  const aoaActs = Object.values(armorOfAshes.document.system.activities);
  const aoaHeal = aoaActs.find(a => a.type === "heal");
  const aoaDmg = aoaActs.find(a => a.type === "damage");
  assert.ok(aoaHeal);
  assert.ok(aoaDmg);
  assert.deepEqual(aoaHeal.healing.scaling, { mode: "whole", number: null, formula: "5" });
  assert.deepEqual(aoaDmg.damage.parts[0].scaling, { mode: "whole", number: null, formula: "5" });

  // 4. Healing & mixed damage+heal extraction (Mass Heal, Raise Dead, Leeching Strike, Feverskin)
  const massHeal = convertSpellRecord(makeRecord({
    source: "PHB",
    englishName: "Mass Heal",
    chineseName: "群体医疗术",
    english: {
      name: "Mass Heal",
      source: "PHB",
      level: 9,
      school: "A",
      time: [{ number: 1, unit: "action" }],
      range: { type: "point", distance: { type: "feet", amount: 60 } },
      duration: [{ type: "instant" }],
      miscTags: ["HL"],
      entries: ["You restore up to 700 hit points, divided as you choose among any number of creatures that you can see within range."],
    },
  }), { snapshotId: "snap-b2" });
  const mhAct = Object.values(massHeal.document.system.activities)[0];
  assert.equal(mhAct.type, "heal");
  assert.equal(mhAct.healing.bonus, "700");

  const raiseDead = convertSpellRecord(makeRecord({
    source: "XPHB",
    rulesEdition: "2024",
    englishName: "Raise Dead",
    chineseName: "死者复活",
    english: {
      name: "Raise Dead",
      source: "XPHB",
      level: 5,
      school: "N",
      time: [{ number: 1, unit: "hour" }],
      range: { type: "point", distance: { type: "touch" } },
      duration: [{ type: "instant" }],
      miscTags: ["HL"],
      entries: ["The creature returns to life with 1 {@variantrule Hit Points|XPHB|Hit Point}."],
    },
  }), { snapshotId: "snap-b2" });
  const rdAct = Object.values(raiseDead.document.system.activities)[0];
  assert.equal(rdAct.type, "heal");
  assert.equal(rdAct.healing.bonus, "1");

  const leechingStrike = convertSpellRecord(makeRecord({
    source: "OursWoW",
    library: "ours",
    pairingStatus: "zh-only",
    englishName: null,
    chineseName: "汲取打击",
    chinese: {
      name: "汲取打击",
      source: "OursWoW",
      level: 3,
      school: "N",
      time: [{ number: 1, unit: "bonus" }],
      range: { type: "point", distance: { type: "self" } },
      duration: [{ type: "instant" }],
      damageInflict: ["necrotic"],
      entries: ["被该次打击命中的目标额外受到{@damage 3d8}点来自该攻击的暗蚀伤害，并且你恢复{@dice 3d4}点生命值。"],
      entriesHigherLevel: [{ type: "entries", name: "升环施法", entries: ["法术位每比3环高一环，伤害增加{@dice 1d8}，你恢复的生命值增加{@dice 1d4}。"] }],
    },
  }), { snapshotId: "snap-b2" });
  const lsActs = Object.values(leechingStrike.document.system.activities);
  const lsDmgAct = lsActs.find(a => a.type === "damage");
  const lsHealAct = lsActs.find(a => a.type === "heal");
  assert.ok(lsDmgAct);
  assert.ok(lsHealAct);
  assert.equal(lsDmgAct.damage.parts[0].types.includes("necrotic"), true);
  assert.equal(lsDmgAct.damage.parts[0].scaling.mode, "whole");
  assert.equal(lsHealAct.healing.denomination, 4);
  assert.equal(lsHealAct.healing.scaling.mode, "whole");

  const feverskin = convertSpellRecord(makeRecord({
    source: "HB",
    library: "third-party",
    pairingStatus: "zh-only",
    englishName: null,
    chineseName: "热疫肤",
    chinese: {
      name: "热疫肤",
      source: "HB",
      level: 5,
      school: "T",
      time: [{ number: 1, unit: "action" }],
      range: { type: "point", distance: { type: "self" } },
      duration: [{ type: "timed", duration: { type: "minute", amount: 1 }, concentration: true }],
      spellAttack: ["M"],
      damageInflict: ["fire"],
      entries: [
        "你对触及范围内的一个生物进行一次近战法术攻击。命中时，目标受到{@damage 6d6}点火焰伤害。",
        "持续时间内，且在你的每个回合开始时获得{@damage 2d6}点临时生命值。",
      ],
    },
  }), { snapshotId: "snap-b2" });
  const fsActs = Object.values(feverskin.document.system.activities);
  assert.equal(fsActs.some(a => a.type === "attack" && a.damage.parts[0].types.includes("fire")), true);
  const fsHeal = fsActs.find(a => a.type === "heal");
  assert.ok(fsHeal);
  assert.deepEqual(fsHeal.healing.types, ["temphp"]);
  assert.equal(fsHeal.healing.denomination, 6);

  // 5. Remaining AoE templates (Ice Knife XPHB, Cloud of Daggers PHB, Forcecage XPHB, Storm of Vengeance XPHB, Eldritch Tentacles)
  const iceKnifeXphb = convertSpellRecord(makeRecord({
    source: "XPHB",
    rulesEdition: "2024",
    englishName: "Ice Knife",
    chineseName: "冰刃术",
    english: {
      name: "Ice Knife",
      source: "XPHB",
      level: 1,
      school: "C",
      time: [{ number: 1, unit: "action" }],
      range: { type: "point", distance: { type: "feet", amount: 60 } },
      duration: [{ type: "instant" }],
      spellAttack: ["R"],
      savingThrow: ["dexterity"],
      damageInflict: ["piercing", "cold"],
      areaTags: ["S"],
      entries: ["Make a ranged spell attack. On a hit, the target takes {@damage 1d10} Piercing damage. Hit or miss, the shard then explodes. The target and each creature within 5 feet of it must succeed on a Dexterity saving throw or take {@damage 2d6} Cold damage."],
    },
  }), { snapshotId: "snap-b2" });
  assert.equal(iceKnifeXphb.document.system.target.template.type, "sphere");
  assert.equal(iceKnifeXphb.document.system.target.template.size, "5");

  const cloudOfDaggers = convertSpellRecord(makeRecord({
    source: "PHB",
    englishName: "Cloud of Daggers",
    chineseName: "匕首之云",
    english: {
      name: "Cloud of Daggers",
      source: "PHB",
      level: 2,
      school: "C",
      time: [{ number: 1, unit: "action" }],
      range: { type: "point", distance: { type: "feet", amount: 60 } },
      duration: [{ type: "timed", duration: { type: "minute", amount: 1 }, concentration: true }],
      damageInflict: ["slashing"],
      areaTags: ["C"],
      entries: ["You fill the air with spinning daggers in a cube 5 feet on each side, centered on a point you choose within range. A creature takes {@damage 4d4} slashing damage when it enters the spell's area for the first time on a turn."],
    },
  }), { snapshotId: "snap-b2" });
  assert.equal(cloudOfDaggers.document.system.target.template.type, "cube");
  assert.equal(cloudOfDaggers.document.system.target.template.size, "5");
  const codActs = Object.values(cloudOfDaggers.document.system.activities);
  assert.equal(codActs.length, 2);
  assert.equal(codActs[1].consumption.spellSlot, false);

  const forcecage = convertSpellRecord(makeRecord({
    source: "XPHB",
    rulesEdition: "2024",
    englishName: "Forcecage",
    chineseName: "力场槛",
    english: {
      name: "Forcecage",
      source: "XPHB",
      level: 7,
      school: "V",
      time: [{ number: 1, unit: "action" }],
      range: { type: "point", distance: { type: "feet", amount: 100 } },
      duration: [{ type: "timed", duration: { type: "hour", amount: 1 }, concentration: true }],
      areaTags: ["C"],
      entries: [
        "An immobile, {@condition Invisible|XPHB}, {@variantrule Cube [Area of Effect]|XPHB|Cube}-shaped prison composed of magical force springs into existence around an area you choose within range.",
        "A prison in the shape of a cage can be up to 20 feet on a side and is made from 1/2-inch diameter bars spaced 1/2 inch apart.",
      ],
    },
  }), { snapshotId: "snap-b2" });
  assert.equal(forcecage.document.system.target.template.type, "cube");
  assert.equal(forcecage.document.system.target.template.size, "20");

  const stormVengeance = convertSpellRecord(makeRecord({
    source: "XPHB",
    rulesEdition: "2024",
    englishName: "Storm of Vengeance",
    chineseName: "复仇风暴",
    english: {
      name: "Storm of Vengeance",
      source: "XPHB",
      level: 9,
      school: "C",
      time: [{ number: 1, unit: "action" }],
      range: { type: "point", distance: { type: "miles", amount: 1 } },
      duration: [{ type: "timed", duration: { type: "minute", amount: 1 }, concentration: true }],
      savingThrow: ["constitution"],
      areaTags: ["Y"],
      entries: ["A churning storm cloud forms for the duration, centered on a point within range and spreading to a radius of 300 feet."],
    },
  }), { snapshotId: "snap-b2" });
  assert.equal(stormVengeance.document.system.target.template.type, "cylinder");
  assert.equal(stormVengeance.document.system.target.template.size, "300");

  const eldritchTentacles = convertSpellRecord(makeRecord({
    source: "llspell",
    library: "third-party",
    pairingStatus: "zh-only",
    englishName: null,
    chineseName: "异界触须",
    chinese: {
      name: "异界触须",
      source: "llspell",
      level: 4,
      school: "C",
      time: [{ number: 1, unit: "action" }],
      range: { type: "point", distance: { type: "feet", amount: 90 } },
      duration: [{ type: "timed", duration: { type: "minute", amount: 1 }, concentration: true }],
      savingThrow: ["dexterity"],
      areaTags: ["Q"],
      entries: ["异界触须填满射程内你可见地面上一个20尺见方的区域。"],
    },
  }), { snapshotId: "snap-b2" });
  assert.equal(eldritchTentacles.document.system.target.template.type, "square");
  assert.equal(eldritchTentacles.document.system.target.template.size, "20");
});

test("Batch 3 high-confidence buff ActiveEffect synthesis: single compound buffs, choice variants, Chinese buffs, and exclusions", () => {
  const timedSpell = (base) => ({
    level: 1,
    school: "A",
    time: [{ number: 1, unit: "action" }],
    range: { type: "point", distance: { type: "touch" } },
    duration: [{ type: "timed", duration: { type: "hour", amount: 1 } }],
    ...base,
  });

  // 1. Shield (+5 AC, reaction, 1 round)
  const shield = convertSpellRecord(makeRecord({
    source: "PHB",
    englishName: "Shield",
    chineseName: "护盾术",
    english: timedSpell({
      name: "Shield",
      source: "PHB",
      time: [{ number: 1, unit: "reaction" }],
      range: { type: "point", distance: { type: "self" } },
      duration: [{ type: "timed", duration: { type: "round", amount: 1 } }],
      entries: ["An invisible barrier of magical force appears and protects you. Until the start of your next turn, you have a +5 bonus to AC, including against the triggering attack, and you take no damage from magic missile."],
    }),
  }), { snapshotId: "snap-b3" });
  assert.equal(shield.document.effects.length, 1);
  assert.deepEqual(shield.document.effects[0].changes, [
    { key: "system.attributes.ac.bonus", mode: 2, value: "5" },
  ]);
  assert.deepEqual(shield.document.effects[0].statuses, []);

  // 2. Shield of Faith (+2 AC)
  const shieldOfFaith = convertSpellRecord(makeRecord({
    source: "PHB",
    englishName: "Shield of Faith",
    chineseName: "虔诚护盾",
    english: timedSpell({
      name: "Shield of Faith",
      source: "PHB",
      time: [{ number: 1, unit: "bonus" }],
      duration: [{ type: "timed", duration: { type: "minute", amount: 10 }, concentration: true }],
      entries: ["A shimmering field appears and surrounds a creature of your choice within range, granting it a +2 bonus to AC for the duration."],
    }),
  }), { snapshotId: "snap-b3" });
  assert.deepEqual(shieldOfFaith.document.effects[0].changes, [
    { key: "system.attributes.ac.bonus", mode: 2, value: "2" },
  ]);

  // 3. Mage Armor & Barkskin (XPHB 2024)
  const mageArmor = convertSpellRecord(makeRecord({
    source: "PHB",
    englishName: "Mage Armor",
    chineseName: "法师护甲",
    english: timedSpell({
      name: "Mage Armor",
      source: "PHB",
      duration: [{ type: "timed", duration: { type: "hour", amount: 8 } }],
      entries: ["You touch a willing creature who isn't wearing armor, and a protective magical force surrounds it until the spell ends. The target's base AC becomes 13 + its Dexterity modifier."],
    }),
  }), { snapshotId: "snap-b3" });
  assert.deepEqual(mageArmor.document.effects[0].changes, [
    { key: "system.attributes.ac.calc", mode: 5, value: "mage" },
  ]);

  const barkskin = convertSpellRecord(makeRecord({
    source: "XPHB",
    rulesEdition: "2024",
    englishName: "Barkskin",
    chineseName: "树肤术",
    english: timedSpell({
      name: "Barkskin",
      source: "XPHB",
      level: 2,
      time: [{ number: 1, unit: "bonus" }],
      entries: ["Until the spell ends, the target's skin assumes a bark-like appearance, and the target has an Armor Class of 17 if its AC is lower than that."],
    }),
  }), { snapshotId: "snap-b3" });
  assert.deepEqual(barkskin.document.effects[0].changes, [
    { key: "system.attributes.ac.min", mode: 4, value: "17" },
  ]);

  // 4. Haste compound buff -> single ActiveEffect with multiple changes, bound to activity
  const haste = convertSpellRecord(makeRecord({
    source: "XPHB",
    rulesEdition: "2024",
    englishName: "Haste",
    chineseName: "加速术",
    english: timedSpell({
      name: "Haste",
      source: "XPHB",
      level: 3,
      school: "T",
      duration: [{ type: "timed", duration: { type: "minute", amount: 1 }, concentration: true }],
      entries: ["Choose a willing creature that you can see within range. Until the spell ends, the target's speed is doubled, it gains a +2 bonus to AC, it has advantage on Dexterity saving throws, and it gains an additional action on each of its turns."],
    }),
  }), { snapshotId: "snap-b3" });
  assert.equal(haste.document.effects.length, 1);
  assert.deepEqual(haste.document.effects[0].changes, [
    { key: "system.attributes.ac.bonus", mode: 2, value: "2" },
    { key: "system.attributes.movement.walk", mode: 1, value: "2" },
  ]);
  const hasteAct = Object.values(haste.document.system.activities)[0];
  assert.deepEqual(hasteAct.effects, [{ _id: haste.document.effects[0]._id }]);

  // 5. Longstrider & Fly
  const longstrider = convertSpellRecord(makeRecord({
    source: "PHB",
    englishName: "Longstrider",
    chineseName: "大步奔行",
    english: timedSpell({
      name: "Longstrider",
      source: "PHB",
      school: "T",
      entries: ["You touch a creature. The target's speed increases by 10 feet until the spell ends."],
    }),
  }), { snapshotId: "snap-b3" });
  assert.deepEqual(longstrider.document.effects[0].changes, [
    { key: "system.attributes.movement.walk", mode: 2, value: "10" },
  ]);

  const fly = convertSpellRecord(makeRecord({
    source: "PHB",
    englishName: "Fly",
    chineseName: "飞行术",
    english: timedSpell({
      name: "Fly",
      source: "PHB",
      level: 3,
      school: "T",
      duration: [{ type: "timed", duration: { type: "minute", amount: 10 }, concentration: true }],
      entries: ["You touch a willing creature. The target gains a flying speed of 60 feet for the duration."],
    }),
  }), { snapshotId: "snap-b3" });
  assert.deepEqual(fly.document.effects[0].changes, [
    { key: "system.attributes.movement.fly", mode: 4, value: "60" },
  ]);

  // 6. Protection from Energy -> 5 mutually exclusive selectable effects
  const protEnergy = convertSpellRecord(makeRecord({
    source: "PHB",
    englishName: "Protection from Energy",
    chineseName: "防护能量伤害",
    english: timedSpell({
      name: "Protection from Energy",
      source: "PHB",
      level: 3,
      entries: ["For the duration, the willing creature you touch has resistance to one damage type of your choice: acid, cold, fire, lightning, or thunder."],
    }),
  }), { snapshotId: "snap-b3" });
  assert.equal(protEnergy.document.effects.length, 5);
  assert.deepEqual(
    protEnergy.document.effects.map(e => e.changes[0].value),
    ["acid", "cold", "fire", "lightning", "thunder"],
  );
  const protAct = Object.values(protEnergy.document.system.activities)[0];
  assert.equal(protAct.effects.length, 5);

  // 7. Stoneskin PHB (nonmagical bypass) vs XPHB (all BPS)
  const stoneskinPhb = convertSpellRecord(makeRecord({
    source: "PHB",
    englishName: "Stoneskin",
    chineseName: "石肤术",
    english: timedSpell({
      name: "Stoneskin",
      source: "PHB",
      level: 4,
      entries: ["This spell turns the flesh of a willing creature you touch as hard as stone. Until the spell ends, the target has resistance to nonmagical bludgeoning, piercing, and slashing damage."],
    }),
  }), { snapshotId: "snap-b3" });
  assert.equal(stoneskinPhb.document.effects.length, 1);
  assert.equal(stoneskinPhb.document.effects[0].changes.some(c => c.key === "system.traits.dr.bypasses" && c.value === "mgc"), true);

  const stoneskinXphb = convertSpellRecord(makeRecord({
    source: "XPHB",
    rulesEdition: "2024",
    englishName: "Stoneskin",
    chineseName: "石肤术",
    english: timedSpell({
      name: "Stoneskin",
      source: "XPHB",
      level: 4,
      entries: ["Until the spell ends, one willing creature you touch has resistance to bludgeoning, piercing, and slashing damage."],
    }),
  }), { snapshotId: "snap-b3" });
  assert.equal(stoneskinXphb.document.effects.length, 1);
  assert.equal(stoneskinXphb.document.effects[0].changes.some(c => c.key === "system.traits.dr.bypasses"), false);

  // 8. Warding Bond, Mind Blank, Aura of Purity, Darkvision
  const wardingBond = convertSpellRecord(makeRecord({
    source: "PHB",
    englishName: "Warding Bond",
    chineseName: "守护之链",
    english: timedSpell({
      name: "Warding Bond",
      source: "PHB",
      level: 2,
      entries: ["While the target is within 60 feet of you, it gains a +1 bonus to AC and saving throws, and it has resistance to all damage."],
    }),
  }), { snapshotId: "snap-b3" });
  assert.deepEqual(wardingBond.document.effects[0].changes, [
    { key: "system.attributes.ac.bonus", mode: 2, value: "1" },
    { key: "system.bonuses.abilities.save", mode: 2, value: "1" },
    { key: "system.traits.dr.value", mode: 2, value: "ALL" },
  ]);

  const mindBlank = convertSpellRecord(makeRecord({
    source: "PHB",
    englishName: "Mind Blank",
    chineseName: "心灵屏障",
    english: timedSpell({
      name: "Mind Blank",
      source: "PHB",
      level: 8,
      duration: [{ type: "timed", duration: { type: "hour", amount: 24 } }],
      entries: ["Until the spell ends, one willing creature you touch is immune to psychic damage, any effect that would sense its emotions or read its thoughts, divination spells, and the {@condition charmed} condition."],
    }),
  }), { snapshotId: "snap-b3" });
  assert.deepEqual(mindBlank.document.effects[0].changes, [
    { key: "system.traits.di.value", mode: 2, value: "psychic" },
    { key: "system.traits.ci.value", mode: 2, value: "charmed" },
  ]);

  const auraOfPurity = convertSpellRecord(makeRecord({
    source: "PHB",
    englishName: "Aura of Purity",
    chineseName: "净化灵光",
    english: timedSpell({
      name: "Aura of Purity",
      source: "PHB",
      level: 4,
      entries: ["Until the spell ends, the aura moves with you, centered on you. Each nonhostile creature in the aura (including you) can't become diseased, has resistance to poison damage, and has advantage on saving throws against effects that cause any of the following conditions: {@condition blinded}, {@condition charmed}, {@condition deafened}, {@condition frightened}, {@condition paralyzed}, {@condition poisoned}, and {@condition stunned}."],
    }),
  }), { snapshotId: "snap-b3" });
  assert.deepEqual(auraOfPurity.document.effects[0].changes, [
    { key: "system.traits.dr.value", mode: 2, value: "poison" },
  ]);

  const darkvision = convertSpellRecord(makeRecord({
    source: "PHB",
    englishName: "Darkvision",
    chineseName: "黑暗视觉",
    english: timedSpell({
      name: "Darkvision",
      source: "PHB",
      level: 2,
      school: "T",
      duration: [{ type: "timed", duration: { type: "hour", amount: 8 } }],
      entries: ["You touch a willing creature to grant it the ability to see in the dark. For the duration, that creature has darkvision out to a range of 60 feet."],
    }),
  }), { snapshotId: "snap-b3" });
  assert.deepEqual(darkvision.document.effects[0].changes, [
    { key: "system.attributes.senses.ranges.darkvision", mode: 4, value: "60" },
  ]);

  // 9. Chinese zh-only buffs
  const zhStride = convertSpellRecord(makeRecord({
    source: "HB",
    library: "third-party",
    pairingStatus: "zh-only",
    englishName: null,
    chineseName: "疾行",
    chinese: timedSpell({
      name: "疾行",
      source: "HB",
      entries: ["在法术持续期间，目标的移动速度增加10英尺。"],
    }),
  }), { snapshotId: "snap-b3" });
  assert.deepEqual(zhStride.document.effects[0].changes, [
    { key: "system.attributes.movement.walk", mode: 2, value: "10" },
  ]);

  const zhFrostArmor = convertSpellRecord(makeRecord({
    source: "HB",
    library: "third-party",
    pairingStatus: "zh-only",
    englishName: null,
    chineseName: "霜甲",
    chinese: timedSpell({
      name: "霜甲",
      source: "HB",
      entries: ["在法术持续时间内，目标的基础护甲等级变为 14 加上其体质调整值。"],
    }),
  }), { snapshotId: "snap-b3" });
  assert.deepEqual(zhFrostArmor.document.effects[0].changes, [
    { key: "system.attributes.ac.calc", mode: 5, value: "custom" },
    { key: "system.attributes.ac.formula", mode: 5, value: "14 + @abilities.con.mod" },
  ]);

  const zhSynesthesia = convertSpellRecord(makeRecord({
    source: "HB",
    library: "third-party",
    pairingStatus: "zh-only",
    englishName: null,
    chineseName: "通感术",
    chinese: timedSpell({
      name: "通感术",
      source: "HB",
      entries: [
        "从以下效应中选择一项：",
        { type: "entries", name: "视觉共鸣", entries: ["目标获得60英尺黑暗视觉。"] },
        { type: "entries", name: "灵能护壁", entries: ["目标对心灵伤害具有抗性。"] },
      ],
    }),
  }), { snapshotId: "snap-b3" });
  assert.equal(zhSynesthesia.document.effects.length, 2);
  assert.equal(zhSynesthesia.document.effects[0].name, "通感术（视觉共鸣）");
  assert.deepEqual(zhSynesthesia.document.effects[0].changes, [
    { key: "system.attributes.senses.ranges.darkvision", mode: 4, value: "60" },
  ]);
  assert.equal(zhSynesthesia.document.effects[1].name, "通感术（灵能护壁）");
  assert.deepEqual(zhSynesthesia.document.effects[1].changes, [
    { key: "system.traits.dr.value", mode: 2, value: "psychic" },
  ]);

  // 10. Negative controls -> 0 effects
  const instantBuff = convertSpellRecord(makeRecord({
    source: "PHB",
    englishName: "Instant Guard",
    chineseName: "瞬时护卫",
    english: {
      name: "Instant Guard",
      source: "PHB",
      level: 1,
      school: "A",
      time: [{ number: 1, unit: "reaction" }],
      range: { type: "point", distance: { type: "self" } },
      duration: [{ type: "instant" }],
      entries: ["You gain a +2 bonus to AC."],
    },
  }), { snapshotId: "snap-b3" });
  assert.equal(instantBuff.document.effects.length, 0);

  const summonSpell = convertSpellRecord(makeRecord({
    source: "TCE",
    englishName: "Summon Air",
    chineseName: "召唤气元素",
    english: timedSpell({
      name: "Summon Air",
      source: "TCE",
      miscTags: ["SMN"],
      entries: ["It gains a flying speed of 60 feet."],
    }),
  }), { snapshotId: "snap-b3" });
  assert.equal(summonSpell.document.effects.length, 0);

  const weaponEnchant = convertSpellRecord(makeRecord({
    source: "PHB",
    englishName: "Magic Weapon",
    chineseName: "魔化武器",
    english: timedSpell({
      name: "Magic Weapon",
      source: "PHB",
      level: 2,
      entries: ["You touch a nonmagical weapon. Until the spell ends, that weapon becomes a magic weapon with a +1 bonus to attack rolls and damage rolls."],
    }),
  }), { snapshotId: "snap-b3" });
  assert.equal(weaponEnchant.document.effects.length, 0);

  const slowDebuff = convertSpellRecord(makeRecord({
    source: "PHB",
    englishName: "Chill Bind",
    chineseName: "寒霜迟滞",
    english: timedSpell({
      name: "Chill Bind",
      source: "PHB",
      entries: ["The target's speed is reduced by 10 feet."],
    }),
  }), { snapshotId: "snap-b3" });
  assert.equal(slowDebuff.document.effects.length, 0);
});

test("Systematic nameMode localization covers condition effects, damage variants, repeat triggers, bilingual choices, and sideData with stable IDs", () => {
  // 1. Condition effects + on-hit save trigger + ongoing repeat trigger
  const stormRecord = makeRecord({
    source: "HB",
    library: "third-party",
    pairingStatus: "bilingual",
    englishName: "Storm Lash",
    chineseName: "风暴鞭笞",
    english: {
      name: "Storm Lash",
      source: "HB",
      level: 3,
      school: "V",
      time: [{ number: 1, unit: "action" }],
      range: { type: "point", distance: { type: "feet", amount: 60 } },
      duration: [{ type: "timed", duration: { type: "minute", amount: 1 }, concentration: true }],
      spellAttack: ["R"],
      savingThrow: ["constitution"],
      conditionInflict: ["paralyzed"],
      entries: [
        "Make a ranged spell attack. On a hit, the target takes {@damage 3d8} lightning damage and must make a Constitution saving throw or become {@condition paralyzed}.",
        "Until the spell ends, you can use a bonus action on each of your subsequent turns to force the save again.",
      ],
    },
    chinese: {
      name: "风暴鞭笞",
      source: "HB",
      level: 3,
      school: "V",
      entries: ["进行远程法术攻击，命中造成闪电伤害并可能使目标陷入麻痹，每回合可以用附赠动作再次触发。"],
    },
  });

  const stormZh = convertSpellRecord(stormRecord, { snapshotId: "snap-loc", nameMode: "zh" }).document;
  const stormEn = convertSpellRecord(stormRecord, { snapshotId: "snap-loc", nameMode: "en" }).document;
  const stormBi = convertSpellRecord(stormRecord, { snapshotId: "snap-loc", nameMode: "bilingual" }).document;

  assert.equal(stormZh.effects[0].name, "麻痹");
  assert.equal(stormEn.effects[0].name, "Paralyzed");
  assert.equal(stormBi.effects[0].name, "麻痹");
  // Deterministic _id must remain invariant across locales
  assert.equal(stormZh.effects[0]._id, stormEn.effects[0]._id);

  // 2. Multi-variant save + ongoing repeat trigger ("ongoing turn trigger" & "Repeat (Bonus Action)")
  const multiVariantRecord = makeRecord({
    source: "HB",
    library: "third-party",
    pairingStatus: "zh-only",
    englishName: null,
    chineseName: "烈焰风雪",
    chinese: {
      name: "烈焰风雪",
      source: "HB",
      level: 4,
      school: "V",
      time: [{ number: 1, unit: "action" }],
      range: { type: "point", distance: { type: "feet", amount: 90 } },
      duration: [{ type: "timed", duration: { type: "minute", amount: 1 }, concentration: true }],
      savingThrow: ["dexterity"],
      entries: [
        "区域内生物必须进行敏捷豁免，失败受到 {@damage 4d6} 火焰伤害并处于 {@condition 目盲} 状态。",
        "在法术持续时间内，每个回合你可以用一个附赠动作再次激发该效应。",
      ],
    },
  });
  const mvZh = convertSpellRecord(multiVariantRecord, { snapshotId: "snap-loc", nameMode: "zh" }).document;
  const mvEn = convertSpellRecord(multiVariantRecord, { snapshotId: "snap-loc", nameMode: "en" }).document;
  const mvZhActs = Object.values(mvZh.system.activities);
  const mvEnActs = Object.values(mvEn.system.activities);
  assert.equal(mvZhActs[1].name, "重复触发（附赠动作）");
  assert.equal(mvEnActs[1].name, "Repeat (Bonus Action)");
  assert.equal(mvZh.effects[0].name, "目盲");
  assert.equal(mvEn.effects[0].name, "Blinded");
  assert.equal(mvZhActs[0]._id, mvEnActs[0]._id);

  // Multi-variant damage block names + conditional damage block label localization
  const multiDmgRecord = makeRecord({
    source: "HB",
    library: "third-party",
    pairingStatus: "zh-only",
    englishName: null,
    chineseName: "元素连击",
    chinese: {
      name: "元素连击",
      source: "HB",
      level: 3,
      school: "V",
      time: [{ number: 1, unit: "action" }],
      range: { type: "point", distance: { type: "feet", amount: 60 } },
      duration: [{ type: "instant" }],
      savingThrow: ["dexterity"],
      entries: [
        "目标必须进行敏捷豁免，失败受到 {@damage 4d6} 火焰伤害，或受到 {@damage 2d8} 寒冷伤害。",
      ],
    },
  });
  const mdZhActs = Object.values(convertSpellRecord(multiDmgRecord, { snapshotId: "snap-loc", nameMode: "zh" }).document.system.activities);
  const mdEnActs = Object.values(convertSpellRecord(multiDmgRecord, { snapshotId: "snap-loc", nameMode: "en" }).document.system.activities);
  assert.equal(mdZhActs[0].name, "4d6 火焰");
  assert.equal(mdEnActs[0].name, "4d6 fire");
  assert.equal(mdZhActs[1].name, "2d8 寒冷");
  assert.equal(mdEnActs[1].name, "2d8 cold");

  // 3. Ongoing turn trigger condition localization
  const cloudRecord = makeRecord({
    source: "PHB",
    englishName: "Toxic Mist",
    chineseName: "剧毒薄雾",
    english: {
      name: "Toxic Mist",
      source: "PHB",
      level: 2,
      school: "C",
      time: [{ number: 1, unit: "action" }],
      range: { type: "point", distance: { type: "feet", amount: 60 } },
      duration: [{ type: "timed", duration: { type: "minute", amount: 1 }, concentration: true }],
      savingThrow: ["constitution"],
      entries: [
        "Creatures take {@damage 2d8} poison damage on a failed save.",
        "Whenever a creature enters the area for the first time on a turn or starts its turn there, it must make this save.",
      ],
    },
  });
  const cloudZhActs = Object.values(convertSpellRecord(cloudRecord, { snapshotId: "snap-loc", nameMode: "zh" }).document.system.activities);
  const cloudEnActs = Object.values(convertSpellRecord(cloudRecord, { snapshotId: "snap-loc", nameMode: "en" }).document.system.activities);
  assert.equal(cloudZhActs[1].name, "重复豁免");
  assert.equal(cloudZhActs[1].activation.condition, "持续回合触发");
  assert.equal(cloudEnActs[1].name, "Repeat Save");
  assert.equal(cloudEnActs[1].activation.condition, "ongoing turn trigger");

  // 4. Choice resistance & bilingual aligned options (*Protection from Energy*, *Tasha*, *Guardian of Nature*)
  const protRec = makeRecord({
    source: "PHB",
    englishName: "Protection from Energy",
    chineseName: "防护能量",
    english: {
      name: "Protection from Energy",
      source: "PHB",
      level: 3,
      school: "A",
      time: [{ number: 1, unit: "action" }],
      range: { type: "point", distance: { type: "touch" } },
      duration: [{ type: "timed", duration: { type: "hour", amount: 1 }, concentration: true }],
      entries: ["For the duration, the willing creature you touch has resistance to one damage type of your choice: acid, cold, fire, lightning, or thunder."],
    },
  });
  const protZh = convertSpellRecord(protRec, { snapshotId: "snap-loc", nameMode: "zh" }).document;
  const protEn = convertSpellRecord(protRec, { snapshotId: "snap-loc", nameMode: "en" }).document;
  const protBi = convertSpellRecord(protRec, { snapshotId: "snap-loc", nameMode: "bilingual" }).document;
  assert.equal(protZh.effects[0].name, "防护能量（强酸抗性）");
  assert.equal(protEn.effects[0].name, "Protection from Energy (Acid Resistance)");
  assert.equal(protBi.effects[0].name, "防护能量 Protection from Energy（强酸抗性）");

  const guardianRec = makeRecord({
    source: "XGE",
    englishName: "Guardian of Nature",
    chineseName: "自然守卫",
    english: {
      name: "Guardian of Nature",
      source: "XGE",
      level: 4,
      school: "T",
      time: [{ number: 1, unit: "bonus" }],
      range: { type: "point", distance: { type: "self" } },
      duration: [{ type: "timed", duration: { type: "minute", amount: 1 }, concentration: true }],
      entries: [
        "Choose one of the following forms to assume: Primal Beast or Great Tree.",
        { type: "entries", name: "Primal Beast", entries: [] },
        { type: "list", items: ["Your walking speed increases by 10 feet."] },
        { type: "entries", name: "Great Tree", entries: [] },
        { type: "list", items: ["You gain resistance to poison damage."] },
      ],
    },
    chinese: {
      name: "自然守卫",
      source: "XGE",
      level: 4,
      school: "T",
      entries: [
        "选择以下形态之一取得：",
        { ENG_name: "Primal Beast", name: "原始猛兽", type: "entries", entries: ["形态增益"] },
      ],
    },
  });
  assert.equal(convertSpellRecord(guardianRec, { snapshotId: "snap-loc", nameMode: "zh" }).document.effects[0].name, "自然守卫（原始猛兽）");
  assert.equal(convertSpellRecord(guardianRec, { snapshotId: "snap-loc", nameMode: "en" }).document.effects[0].name, "Guardian of Nature (Primal Beast)");

  const tashaRec = makeRecord({
    source: "TCE",
    englishName: "Tasha's Otherworldly Guise",
    chineseName: "塔莎超凡形态",
    english: {
      name: "Tasha's Otherworldly Guise",
      source: "TCE",
      level: 6,
      school: "T",
      time: [{ number: 1, unit: "bonus" }],
      range: { type: "point", distance: { type: "self" } },
      duration: [{ type: "timed", duration: { type: "minute", amount: 1 }, concentration: true }],
      entries: [
        "Uttering an incantation, you draw on the magic of the Lower Planes or Upper Planes (your choice) to transform yourself.",
        { type: "list", items: ["You are immune to fire and poison damage (Lower Planes) or radiant and necrotic damage (Upper Planes)."] },
      ],
    },
    chinese: {
      name: "塔莎超凡形态",
      source: "TCE",
      level: 6,
      school: "T",
      entries: [
        "你免疫火焰和毒素伤害（下层位面）或光耀和暗蚀伤害（上层位面）。",
      ],
    },
  });
  const tashaZh = convertSpellRecord(tashaRec, { snapshotId: "snap-loc", nameMode: "zh" }).document;
  assert.equal(tashaZh.effects[0].name, "塔莎超凡形态（下层位面）");
  assert.equal(tashaZh.effects[1].name, "塔莎超凡形态（上层位面）");

  // 5. sideData localization + invariant _id across locales
  const sideRec = makeRecord({
    source: "PHB",
    englishName: "Witch Bolt",
    chineseName: "巫术箭",
    english: {
      name: "Witch Bolt",
      source: "PHB",
      level: 1,
      school: "V",
      time: [{ number: 1, unit: "action" }],
      range: { type: "point", distance: { type: "feet", amount: 30 } },
      duration: [{ type: "timed", duration: { type: "minute", amount: 1 }, concentration: true }],
      spellAttack: ["R"],
      entries: ["A beam of lightning lances out."],
    },
    chinese: { name: "巫术箭", source: "PHB", level: 1, school: "V", entries: ["闪电光束射向目标。"] },
    sideData: {
      activities: [
        { type: "attack", name: "Cast & Attack" },
        { type: "damage", name: "Bonus Action Damage", activation: { type: "bonus", condition: "start of your turn" } },
      ],
      effects: [
        { name: "Witch Bolt", duration: { seconds: 60 }, transfer: false },
        { name: "Effect", transfer: false },
      ],
    },
  });
  const sideZh = convertSpellRecord(sideRec, { snapshotId: "snap-loc", nameMode: "zh" }).document;
  const sideEn = convertSpellRecord(sideRec, { snapshotId: "snap-loc", nameMode: "en" }).document;
  const sideZhActs = Object.values(sideZh.system.activities);
  const sideEnActs = Object.values(sideEn.system.activities);
  assert.equal(sideZhActs[0].name, "施法与攻击");
  assert.equal(sideZhActs[1].name, "附赠动作伤害");
  assert.equal(sideZhActs[1].activation.condition, "你的回合开始时");
  assert.equal(sideEnActs[0].name, "Cast & Attack");
  assert.equal(sideZh.effects[0].name, "巫术箭");
  assert.equal(sideZh.effects[1].name, "效应");
  assert.equal(sideEn.effects[0].name, "Witch Bolt");
  assert.equal(sideZhActs[0]._id, sideEnActs[0]._id);
  assert.equal(sideZh.effects[0]._id, sideEn.effects[0]._id);
});

test("Stage 1 spell-converter regressions: 1-round spells skip repeat activity and Wish/Synaptic Static convert cleanly", () => {
  const commandPhb = convertSpellRecord(makeRecord({
    source: "PHB",
    englishName: "Command",
    chineseName: "命令术",
    english: {
      name: "Command",
      source: "PHB",
      level: 1,
      school: "E",
      time: [{ number: 1, unit: "action" }],
      range: { type: "point", distance: { type: "feet", amount: 60 } },
      duration: [{ type: "timed", duration: { type: "round", amount: 1 } }],
      savingThrow: ["wisdom"],
      conditionInflict: ["prone"],
      entries: ["The target must succeed on a Wisdom saving throw or follow the command on its next turn. Grovel: The target falls {@condition prone} and then ends its turn."],
    },
  }), { snapshotId: "snap-s1" }).document;
  const cmdActs = Object.values(commandPhb.system.activities);
  assert.equal(cmdActs.length, 1);
  assert.equal(cmdActs[0].type, "save");

  const holdPersonPhb = convertSpellRecord(makeRecord({
    source: "PHB",
    englishName: "Hold Person",
    chineseName: "定身类人",
    english: {
      name: "Hold Person",
      source: "PHB",
      level: 2,
      school: "E",
      time: [{ number: 1, unit: "action" }],
      range: { type: "point", distance: { type: "feet", amount: 60 } },
      duration: [{ type: "timed", duration: { type: "minute", amount: 1 }, concentration: true }],
      savingThrow: ["wisdom"],
      conditionInflict: ["paralyzed"],
      entries: ["The target must succeed on a Wisdom saving throw or be {@condition paralyzed}. At the end of each of its turns, the target can make another Wisdom saving throw."],
    },
  }), { snapshotId: "snap-s1" }).document;
  const hpActs = Object.values(holdPersonPhb.system.activities);
  assert.equal(hpActs.length, 2);
  assert.equal(hpActs[1].consumption.spellSlot, false);

  const wishPhb = convertSpellRecord(makeRecord({
    source: "PHB",
    englishName: "Wish",
    chineseName: "祈愿术",
    english: {
      name: "Wish",
      source: "PHB",
      level: 9,
      school: "C",
      time: [{ number: 1, unit: "action" }],
      range: { type: "point", distance: { type: "self" } },
      duration: [{ type: "instant" }],
      damageInflict: ["necrotic"],
      entries: [
        "Wish is the mightiest spell a mortal creature can cast.",
        "Each time you cast a spell until you finish a long rest, you take {@damage 1d10} necrotic damage per level of that spell.",
      ],
    },
  }), { snapshotId: "snap-s1" }).document;
  const wishActs = Object.values(wishPhb.system.activities);
  assert.equal(wishActs.length, 1);
  assert.equal(wishActs[0].type, "utility");

  const synXge = convertSpellRecord(makeRecord({
    source: "XGE",
    englishName: "Synaptic Static",
    chineseName: "突触静滞",
    english: {
      name: "Synaptic Static",
      source: "XGE",
      level: 5,
      school: "E",
      time: [{ number: 1, unit: "action" }],
      range: { type: "point", distance: { type: "feet", amount: 120 } },
      duration: [{ type: "instant" }],
      damageInflict: ["psychic"],
      savingThrow: ["intelligence", "constitution"],
      areaTags: ["S"],
      entries: [
        "Each creature in a 20-foot-radius sphere centered on that point must make an Intelligence saving throw. A target takes {@damage 8d6} psychic damage on a failed save, or half as much damage on a successful one.",
        "During that time, it rolls a {@dice d6} and subtracts the number rolled from its attack rolls and ability checks, as well as its Constitution saving throws to maintain {@status concentration}.",
      ],
    },
  }), { snapshotId: "snap-s1" }).document;
  const synActs = Object.values(synXge.system.activities);
  assert.deepEqual(synActs[0].save.ability, ["int"]);
});
