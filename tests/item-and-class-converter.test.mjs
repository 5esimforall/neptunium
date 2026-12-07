import test from "node:test";
import assert from "node:assert/strict";

import {
  convertClassRecord,
  convertFeatureRecord,
  convertSubclassRecord,
} from "../module/scripts/domain/class-converter.mjs";
import { lintConvertedCorpus } from "../tools/lib/corpus-linter.mjs";
import { convertItemRecord } from "../module/scripts/domain/item-converter.mjs";
import { makeGenericRecordFromShorthand } from "./helpers/uni-fixture.mjs";

const rec = r => makeGenericRecordFromShorthand(r.identity.prop, {
  id: r.identity.key,
  subprop: r.subprop ?? r.identity.subprop ?? null,
  source: r.identity.source,
  rulesEdition: r.identity.rulesEdition,
  englishName: r.identity.englishName,
  chineseName: r.identity.chineseName,
  library: r.identity.library,
  pairingStatus: r.pairingStatus,
  english: r.english,
  chinese: r.chinese,
  sideData: r.sideData ?? null,
});

test("convertItemRecord handles ammunition subtypes (Rule 32), weapon range/reach/versatile (Rule 16), attunement prerequisites (Rule 26), and Torch errata", () => {
  // 1. Ammunition A -> consumable ammo with arrow/crossbowBolt/firearmBullet subtype
  const arrows = convertItemRecord(
    rec({
      identity: {
        key: "item|xphb|arrows",
        prop: "item",
        subprop: "item",
        source: "XPHB",
        rulesEdition: "2024",
        englishName: "Arrows",
        chineseName: "箭矢",
        library: "official",
      },
      pairingStatus: "bilingual",
      english: { name: "Arrows", source: "XPHB", type: "A|XPHB", value: 100, weight: 1 },
      chinese: { name: "箭矢", ENG_name: "Arrows", source: "XPHB", type: "A|XPHB" },
      auditNotes: [],
    }),
    { snapshotId: "snap-items" },
  ).document;
  assert.equal(arrows.type, "consumable");
  assert.deepEqual(arrows.system.type, { value: "ammo", subtype: "arrow" });

  const bullets = convertItemRecord(
    rec({
      identity: {
        key: "item|xphb|firearm bullets",
        prop: "item",
        subprop: "item",
        source: "XPHB",
        rulesEdition: "2024",
        englishName: "Firearm Bullets",
        chineseName: "火器弹丸",
        library: "official",
      },
      pairingStatus: "bilingual",
      english: { name: "Firearm Bullets", source: "XPHB", type: "AF|XPHB", value: 300 },
      chinese: { name: "火器弹丸", ENG_name: "Firearm Bullets", source: "XPHB", type: "AF|XPHB" },
      auditNotes: [],
    }),
    { snapshotId: "snap-items" },
  ).document;
  assert.equal(bullets.type, "consumable");
  assert.deepEqual(bullets.system.type, { value: "ammo", subtype: "firearmBullet" });

  // 2. Ranged martial weapon with range "150/600" and mastery
  const longbow = convertItemRecord(
    rec({
      identity: {
        key: "item|xphb|longbow",
        prop: "item",
        subprop: "baseitem",
        source: "XPHB",
        rulesEdition: "2024",
        englishName: "Longbow",
        chineseName: "长弓",
        library: "official",
      },
      pairingStatus: "bilingual",
      english: {
        name: "Longbow",
        source: "XPHB",
        type: "R|XPHB",
        weaponCategory: "martial",
        range: "150/600",
        dmg1: "1d8",
        dmgType: "P",
        property: ["A|XPHB", "H|XPHB", "2H|XPHB"],
        mastery: ["Slow|XPHB"],
      },
      chinese: { name: "长弓", ENG_name: "Longbow", source: "XPHB" },
      auditNotes: [],
    }),
    { snapshotId: "snap-items" },
  ).document;
  assert.equal(longbow.type, "weapon");
  assert.deepEqual(longbow.system.range, { value: 150, long: 600, units: "ft", reach: null });
  assert.deepEqual(longbow.system.damage.base.types, ["piercing"]);
  assert.equal(longbow.system.mastery, "slow");
  const bowAttack = Object.values(longbow.system.activities)[0];
  assert.equal(bowAttack.otherActivityId, "none");
  assert.equal(bowAttack.damage.includeBase, true);

  // 3. Torch curated errata: attack targets 1 creature at 5-ft reach, never a 40-ft radius illumination template
  const torch = convertItemRecord(
    rec({
      identity: {
        key: "item|xphb|torch",
        prop: "item",
        subprop: "item",
        source: "XPHB",
        rulesEdition: "2024",
        englishName: "Torch",
        chineseName: "火把",
        library: "official",
      },
      pairingStatus: "bilingual",
      english: { name: "Torch", source: "XPHB", type: "G|XPHB", value: 1, entries: ["Burns for 1 hour, 20/20 light, 1 fire damage on melee hit."] },
      chinese: { name: "火把", ENG_name: "Torch", source: "XPHB", entries: ["燃烧1小时，近战造成1点火焰伤害。"] },
      sideData: {
        // Simulate upstream broken 40-ft radius attack template
        name: "Torch",
        source: "XPHB",
        activities: [
          {
            type: "attack",
            range: { units: "self" },
            target: { template: { type: "radius", size: "40", units: "ft" } },
            damage: { parts: [{ custom: { enabled: true, formula: "1" }, types: ["fire"] }] },
          },
        ],
      },
      auditNotes: [],
    }),
    { snapshotId: "snap-items" },
  ).document;
  const torchActs = Object.values(torch.system.activities);
  const torchAtk = torchActs.find(a => a.type === "attack");
  assert.ok(torchAtk);
  assert.equal(torchAtk.target.template.type, undefined, "Torch attack must not carry illumination AoE template");
  assert.equal(torchAtk.target.affects.type, "creature");
  assert.equal(torchAtk.range.value, "5");

  // 4. Magic staff with cast activity resolved via resolveSpellUuid & human-readable attunement requirements
  const wand = convertItemRecord(
    rec({
      identity: {
        key: "item|xdmg|wand of fireballs",
        prop: "item",
        subprop: "item",
        source: "XDMG",
        rulesEdition: "2024",
        englishName: "Wand of Fireballs",
        chineseName: "火球魔杖",
        library: "official",
      },
      pairingStatus: "bilingual",
      english: {
        name: "Wand of Fireballs",
        source: "XDMG",
        type: "WD|XDMG",
        rarity: "rare",
        reqAttune: "by a Spellcaster",
        charges: 7,
        recharge: "dawn",
        rechargeAmount: "{@dice 1d6 + 1}",
        entries: ["This wand has 7 charges."],
      },
      chinese: {
        name: "火球魔杖",
        ENG_name: "Wand of Fireballs",
        source: "XDMG",
        reqAttune: "需施法者同调",
        entries: ["此魔杖有 7 发充能。"],
      },
      sideData: {
        name: "Wand of Fireballs",
        source: "XDMG",
        activities: [
          {
            type: "cast",
            name: "Cast Fireball",
            activation: { type: "action", value: 1 },
            consumption: { targets: [{ type: "itemUses", value: "1" }] },
            spell: { uuid: "@spell[fireball|xphb]", level: 3, challenge: { save: 15, override: true } },
          },
        ],
      },
      auditNotes: [],
    }),
    {
      snapshotId: "snap-items",
      resolveSpellUuid: ({ name, rulesEdition }) =>
        name.toLowerCase() === "fireball" && rulesEdition === "2024"
          ? "Compendium.dnd5e.spells24.Item.ztgWZpF235m8P9xL"
          : null,
    },
  ).document;
  assert.equal(wand.system.uses.max, "7");
  assert.equal(wand.system.uses.recovery[0].formula, "1d6 + 1");
  assert.equal(wand.system.requirements, "by a Spellcaster");
  const castAct = Object.values(wand.system.activities)[0];
  assert.equal(castAct.type, "cast");
  assert.equal(castAct.spell.uuid, "Compendium.dnd5e.spells24.Item.ztgWZpF235m8P9xL");

  const lintSummary = lintConvertedCorpus([
    { document: arrows, sourceRow: { type: "A|XPHB" } },
    { document: bullets, sourceRow: { type: "AF|XPHB" } },
    { document: longbow, sourceRow: { range: "150/600" } },
    { document: torch },
    { document: wand },
  ]);
  assert.equal(lintSummary.errorCount, 0);
});

test("convertClassRecord, convertSubclassRecord, and convertFeatureRecord isolate 2014 vs 2024 mechanics and pass corpus linter", () => {
  // 1. Stunning Strike: 2014 ("ki" + turnEndSource) vs 2024 ("monks-focus" + turnStartSource)
  const stun2014 = convertFeatureRecord(
    rec({
      identity: {
        key: "classFeature|phb|monk:phb@5|stunning strike",
        prop: "classFeature",
        source: "PHB",
        rulesEdition: "2014",
        englishName: "Stunning Strike",
        chineseName: "震慑拳",
        library: "official",
        qualifier: "monk:phb@5",
      },
      pairingStatus: "bilingual",
      english: { name: "Stunning Strike", source: "PHB", className: "Monk", classSource: "PHB", level: 5, entries: ["Spend 1 ki point."] },
      chinese: { name: "震慑拳", ENG_name: "Stunning Strike", source: "PHB", className: "武僧", classSource: "PHB", level: 5, entries: ["消耗1点气。"] },
      auditNotes: [],
    }),
    { snapshotId: "snap-class" },
  ).document;

  const stun2024 = convertFeatureRecord(
    rec({
      identity: {
        key: "classFeature|xphb|monk:xphb@5|stunning strike",
        prop: "classFeature",
        source: "XPHB",
        rulesEdition: "2024",
        englishName: "Stunning Strike",
        chineseName: "震慑拳",
        library: "official",
        qualifier: "monk:xphb@5",
      },
      pairingStatus: "bilingual",
      english: { name: "Stunning Strike", source: "XPHB", className: "Monk", classSource: "XPHB", level: 5, entries: ["Spend 1 Focus Point."] },
      chinese: { name: "震慑拳", ENG_name: "Stunning Strike", source: "XPHB", className: "武僧", classSource: "XPHB", level: 5, entries: ["消耗1点专注点。"] },
      auditNotes: [],
    }),
    { snapshotId: "snap-class" },
  ).document;

  const act14 = Object.values(stun2014.system.activities)[0];
  const act24 = Object.values(stun2024.system.activities)[0];
  assert.equal(act14.consumption.targets[0].target, "ki");
  assert.equal(act24.consumption.targets[0].target, "monks-focus");
  assert.deepEqual(stun2014.effects[0].flags.dae.specialDuration, ["turnEndSource"]);
  assert.deepEqual(stun2024.effects[0].flags.dae.specialDuration, ["turnStartSource"]);

  // 2. Primal Champion ASI max cap > 20 (Rule 14: 24 in 2014 vs 25 in 2024)
  const pc24 = convertFeatureRecord(
    rec({
      identity: {
        key: "classFeature|xphb|barbarian:xphb@20|primal champion",
        prop: "classFeature",
        source: "XPHB",
        rulesEdition: "2024",
        englishName: "Primal Champion",
        chineseName: "原初斗士",
        library: "official",
        qualifier: "barbarian:xphb@20",
      },
      pairingStatus: "bilingual",
      english: { name: "Primal Champion", source: "XPHB", className: "Barbarian", classSource: "XPHB", level: 20, entries: ["STR and CON +4 up to 25."] },
      chinese: { name: "原初斗士", ENG_name: "Primal Champion", source: "XPHB", className: "野蛮人", classSource: "XPHB", level: 20, entries: ["力量与体质+4，上限25。"] },
      auditNotes: [],
    }),
    { snapshotId: "snap-class" },
  ).document;
  assert.equal(pc24.system.advancement[0].type, "AbilityScoreImprovement");
  assert.equal(pc24.system.advancement[0].configuration.max, 25);

  // 3. Lay On Hands single-button variable scaling (Rule 48) + Rule 11 cast downgrade on classFeature
  const loh = convertFeatureRecord(
    rec({
      identity: {
        key: "classFeature|xphb|paladin:xphb@1|lay on hands",
        prop: "classFeature",
        source: "XPHB",
        rulesEdition: "2024",
        englishName: "Lay On Hands",
        chineseName: "圣疗",
        library: "official",
        qualifier: "paladin:xphb@1",
      },
      pairingStatus: "bilingual",
      english: { name: "Lay On Hands", source: "XPHB", className: "Paladin", classSource: "XPHB", level: 1, entries: ["Pool of healing."] },
      chinese: { name: "圣疗", ENG_name: "Lay On Hands", source: "XPHB", className: "圣武士", classSource: "XPHB", level: 1, entries: ["治疗池。"] },
      auditNotes: [],
    }),
    { snapshotId: "snap-class" },
  ).document;
  const lohHeal = Object.values(loh.system.activities).find(a => a.type === "heal");
  assert.ok(lohHeal);
  assert.equal(lohHeal.consumption.scaling.allowed, true);
  assert.equal(lohHeal.consumption.targets[0].scaling.mode, "amount");
  assert.equal(lohHeal.healing.custom.formula, "@scaling");

  // 4. Class & Subclass 1-20 Advancement generation + ScaleValue merge
  const fighter = convertClassRecord(
    rec({
      identity: {
        key: "class|xphb|fighter",
        prop: "class",
        source: "XPHB",
        rulesEdition: "2024",
        englishName: "Fighter",
        chineseName: "战士",
        library: "official",
      },
      pairingStatus: "bilingual",
      english: {
        name: "Fighter",
        source: "XPHB",
        hd: { number: 1, faces: 10 },
        proficiency: ["str", "con"],
        startingProficiencies: {
          armor: ["light", "medium", "heavy", "shields"],
          weapons: ["simple", "martial"],
          skills: [{ choose: { from: ["acrobatics", "athletics", "perception"], count: 2 } }],
        },
        classFeatures: [
          "Second Wind|Fighter|XPHB|1",
          { classFeature: "Fighter Subclass|Fighter|XPHB|3", gainSubclassFeature: true },
          "Ability Score Improvement|Fighter|XPHB|4",
          "Extra Attack|Fighter|XPHB|5",
        ],
      },
      chinese: { name: "战士", ENG_name: "Fighter", source: "XPHB" },
      sideData: {
        name: "Fighter",
        source: "XPHB",
        advancement: [
          {
            type: "ScaleValue",
            configuration: { identifier: "second-wind", type: "number", scale: { 1: 2, 4: 3, 10: 4 } },
          },
        ],
      },
      auditNotes: [],
    }),
    {
      snapshotId: "snap-class",
      resolveFeatureUuid: ({ name, level }) => `Item.feat${String(level).padStart(2, "0")}${name.replace(/\W+/g, "").padEnd(10, "0").slice(0, 10)}`,
    },
  ).document;
  assert.equal(fighter.system.identifier, "fighter");
  const advTypes = fighter.system.advancement.map(a => a.type);
  assert.ok(advTypes.includes("HitPoints"));
  assert.ok(advTypes.includes("Trait"));
  assert.ok(advTypes.includes("Subclass"));
  assert.ok(advTypes.includes("AbilityScoreImprovement"));
  assert.ok(advTypes.includes("ItemGrant"));
  assert.ok(advTypes.includes("ScaleValue"), "Merged ScaleValue must coexist with generated class advancements");

  const battleMaster = convertSubclassRecord(
    rec({
      identity: {
        key: "subclass|xphb|fighter:xphb|battle master",
        prop: "subclass",
        source: "XPHB",
        rulesEdition: "2024",
        englishName: "Battle Master",
        chineseName: "战斗大师",
        library: "official",
        qualifier: "fighter:xphb",
      },
      pairingStatus: "bilingual",
      english: {
        name: "Battle Master",
        shortName: "Battle Master",
        source: "XPHB",
        className: "Fighter",
        classSource: "XPHB",
        subclassFeatures: ["Combat Superiority|Fighter|XPHB|Battle Master|XPHB|3"],
      },
      chinese: { name: "战斗大师", ENG_name: "Battle Master", source: "XPHB", className: "战士", classSource: "XPHB" },
      sideData: {
        name: "Battle Master",
        source: "XPHB",
        advancement: [
          {
            type: "ScaleValue",
            configuration: { identifier: "superiority", type: "dice", scale: { 3: { n: 4, d: 8 }, 7: "5d8" } },
          },
        ],
      },
      auditNotes: [],
    }),
    {
      snapshotId: "snap-class",
      resolveFeatureUuid: () => "Item.combatSuperior01",
    },
  ).document;
  assert.equal(battleMaster.system.identifier, "battle-master");
  assert.equal(battleMaster.system.classIdentifier, "fighter");
  const bmScale = battleMaster.system.advancement.find(a => a.type === "ScaleValue");
  assert.deepEqual(bmScale.configuration.scale["3"], { number: 4, faces: 8, modifiers: [] });
  assert.deepEqual(bmScale.configuration.scale["7"], { number: 5, faces: 8, modifiers: [] });

  const lintSummary = lintConvertedCorpus([
    { document: stun2014 },
    { document: stun2024 },
    { document: pc24 },
    { document: loh },
    { document: fighter },
    { document: battleMaster },
  ]);
  assert.equal(lintSummary.errorCount, 0);

  // 5. zh-only class, subclass, and feature emit chinese-structured without degradation
  const zhClass = convertClassRecord(
    rec({
      identity: {
        key: "class|ours|zh:织法者",
        prop: "class",
        source: "OursTest",
        rulesEdition: "2024",
        englishName: null,
        chineseName: "织法者",
        library: "ours",
      },
      pairingStatus: "zh-only",
      english: null,
      chinese: { name: "织法者", source: "OursTest", hd: { number: 1, faces: 8 }, proficiency: ["int", "wis"] },
      auditNotes: [],
    }),
    { snapshotId: "snap-zh-cls" },
  );
  assert.equal(zhClass.degraded, false);
  assert.equal(zhClass.document.flags.neptunium.automationSource, "chinese-structured");
  assert.deepEqual(zhClass.document.flags.neptunium.degradationReasons, []);

  const zhSubclass = convertSubclassRecord(
    rec({
      identity: {
        key: "subclass|ours|zh:织法者:ourstest|星界学派",
        prop: "subclass",
        source: "OursTest",
        rulesEdition: "2024",
        englishName: null,
        chineseName: "星界学派",
        library: "ours",
        qualifier: "zh:织法者:ourstest",
      },
      pairingStatus: "zh-only",
      english: null,
      chinese: { name: "星界学派", shortName: "星界", source: "OursTest", className: "织法者", classSource: "OursTest" },
      auditNotes: [],
    }),
    { snapshotId: "snap-zh-cls" },
  );
  assert.equal(zhSubclass.degraded, false);
  assert.equal(zhSubclass.document.flags.neptunium.automationSource, "chinese-structured");
  assert.deepEqual(zhSubclass.document.flags.neptunium.degradationReasons, []);

  const zhFeat = convertFeatureRecord(
    rec({
      identity: {
        key: "feat|ours|zh:星辰共鸣",
        prop: "feat",
        source: "OursTest",
        rulesEdition: "2024",
        englishName: null,
        chineseName: "星辰共鸣",
        library: "ours",
      },
      pairingStatus: "zh-only",
      english: null,
      chinese: { name: "星辰共鸣", source: "OursTest", entries: ["你可以进行一次感知豁免。"] },
      auditNotes: [],
    }),
    { snapshotId: "snap-zh-cls" },
  );
  assert.equal(zhFeat.degraded, false);
  assert.equal(zhFeat.document.flags.neptunium.automationSource, "chinese-structured");
  assert.deepEqual(zhFeat.document.flags.neptunium.degradationReasons, []);

  const zhLint = lintConvertedCorpus([
    { document: zhClass.document },
    { document: zhSubclass.document },
    { document: zhFeat.document },
  ]);
  assert.equal(zhLint.errorCount, 0);
});
