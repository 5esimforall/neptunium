import test from "node:test";
import assert from "node:assert/strict";

import {
  buildMonsterIdentifier,
  computeProficiencyBonus,
  convertMonsterRecord,
  parseChallengeRating,
} from "../module/scripts/domain/monster-converter.mjs";
import { parseCreatureFeatureUses } from "../module/scripts/domain/monster-features.mjs";
import { makeMonsterRecordFromShorthand } from "./helpers/uni-fixture.mjs";

const mon = r => makeMonsterRecordFromShorthand({
  id: r.identity.key,
  source: r.identity.source,
  rulesEdition: r.identity.rulesEdition,
  englishName: r.identity.englishName,
  chineseName: r.identity.chineseName,
  library: r.identity.library,
  pairingStatus: r.pairingStatus,
  english: r.english,
  chinese: r.chinese,
  legendaryGroup: r.legendaryGroup ?? null,
  sideData: r.sideData ?? null,
});

test("parseChallengeRating and computeProficiencyBonus handle fractions, objects, and brew fallbacks", () => {
  assert.equal(parseChallengeRating(17), 17);
  assert.equal(parseChallengeRating("1/8"), 0.125);
  assert.equal(parseChallengeRating("1/4"), 0.25);
  assert.equal(parseChallengeRating("1/2"), 0.5);
  assert.equal(parseChallengeRating({ cr: "21", lair: "22" }), 21);

  const warnings = [];
  assert.equal(parseChallengeRating("—", warnings), null);
  assert.equal(warnings.length, 1);

  assert.equal(computeProficiencyBonus(null), 2);
  assert.equal(computeProficiencyBonus(0.25), 2);
  assert.equal(computeProficiencyBonus(12), 4);
  assert.equal(computeProficiencyBonus(17), 6);
  assert.equal(buildMonsterIdentifier("Adult Red Dragon"), "adult-red-dragon");
});

test("convertMonsterRecord converts Adult Red Dragon with exact saves, skills, multi-damage weapon, recharge breath, legendary resources, and lair bio", () => {
  const dragonRecord = mon({
    identity: {
      key: "monster|mm|en:adult-red-dragon",
      prop: "monster",
      source: "MM",
      rulesEdition: "2014",
      englishName: "Adult Red Dragon",
      chineseName: "成年红龙",
      library: "official",
    },
    pairingStatus: "bilingual",
    english: {
      name: "Adult Red Dragon",
      source: "MM",
      page: 98,
      size: ["H"],
      type: "dragon",
      alignment: ["C", "E"],
      ac: [{ ac: 19, from: ["natural armor"] }],
      hp: { average: 256, formula: "19d12 + 133" },
      speed: { walk: 40, climb: 40, fly: 80 },
      str: 27,
      dex: 10,
      con: 25,
      int: 16,
      wis: 13,
      cha: 21,
      save: { dex: "+6", con: "+13", wis: "+7", cha: "+11" },
      skill: { perception: "+13", stealth: "+6" },
      passive: 23,
      senses: ["blindsight 60 ft.", "darkvision 120 ft."],
      immune: ["fire"],
      languages: ["Common", "Draconic"],
      cr: "17",
      trait: [
        { name: "Legendary Resistance (3/Day)", entries: ["If the dragon fails a saving throw, it can choose to succeed instead."] },
      ],
      action: [
        { name: "Bite", entries: ["{@atk mw} {@hit 14} to hit, reach 10 ft., one target. {@h}19 ({@damage 2d10 + 8}) piercing damage plus 7 ({@damage 2d6}) fire damage."] },
        { name: "Fire Breath {@recharge 5}", entries: ["The dragon exhales fire in a 60-foot cone. Each creature in that area must make a {@dc 21} Dexterity saving throw, taking 63 ({@damage 18d6}) fire damage on a failed save, or half as much damage on a successful one."] },
      ],
      legendaryActions: 3,
      legendary: [
        { name: "Tail Attack", entries: ["{@atk mw} {@hit 14} to hit, reach 15 ft., one target. {@h}17 ({@damage 2d8 + 8}) bludgeoning damage."] },
        { name: "Wing Attack (Costs 2 Actions)", entries: ["The dragon beats its wings. Each creature within 10 feet must succeed on a {@dc 22} Dexterity saving throw or take 15 ({@damage 2d6 + 8}) bludgeoning damage and be knocked {@condition prone}."] },
      ],
    },
    chinese: {
      name: "成年红龙",
      ENG_name: "Adult Red Dragon",
      source: "MM",
      alignment: ["C", "E"],
      trait: [
        { name: "传奇抗性（3/日）", ENG_name: "Legendary Resistance (3/Day)", entries: ["若红龙豁免失败，可选择改为成功。"] },
      ],
      action: [
        { name: "啃咬", ENG_name: "Bite", entries: ["{@atk mw} 命中{@hit 14}，触及10尺。{@h}19（{@damage 2d10 + 8}）点穿刺伤害加7（{@damage 2d6}）点火焰伤害。"] },
        { name: "火焰吐息 {@recharge 5}", ENG_name: "Fire Breath", entries: ["60尺锥形。{@dc 21}敏捷豁免。"] },
      ],
      legendary: [
        { name: "尾击", ENG_name: "Tail Attack", entries: ["{@atk mw} 命中{@hit 14}。"] },
        { name: "翼击（消耗2动作）", ENG_name: "Wing Attack (Costs 2 Actions)", entries: ["DC 22敏捷豁免并陷入{@condition 倒地}。"] },
      ],
    },
    legendaryGroup: {
      english: { name: "Red Dragon", source: "MM", lairActions: ["Magma erupts from a point."] },
      chinese: { name: "红龙", ENG_name: "Red Dragon", source: "MM", lairActions: ["岩浆自一点喷发。"] },
    },
    sideData: null,
    auditNotes: [],
  });

  const res = convertMonsterRecord(dragonRecord, { snapshotId: "snap-m4", nameMode: "bilingual", descriptionLanguage: "zh" });
  assert.equal(res.degraded, false);
  const doc = res.document;
  assert.equal(doc.type, "npc");
  assert.equal(doc.name, "成年红龙 Adult Red Dragon");
  assert.equal(doc.system.details.cr, 17);
  assert.equal(doc.system.details.alignment, "混乱邪恶");
  assert.equal(doc.system.attributes.ac.flat, 19);
  assert.equal(doc.system.attributes.hp.max, 256);
  assert.equal(doc.system.traits.size, "huge");
  assert.equal(doc.prototypeToken.width, 3);
  assert.deepEqual(doc.system.attributes.senses.ranges, { blindsight: 60, darkvision: 120 });
  assert.deepEqual(doc.system.traits.di.value, ["fire"]);
  assert.deepEqual(doc.system.traits.languages.value, ["common", "draconic"]);

  // Saves & Skills math vs CR 17 (PB = +6)
  assert.equal(doc.system.abilities.dex.proficient, 1);
  assert.equal(doc.system.abilities.dex.bonuses.save, "");
  assert.equal(doc.system.abilities.con.proficient, 1);
  assert.equal(doc.system.skills.prc.value, 2); // +13 = +1 wis + 2*6
  assert.equal(doc.system.skills.ste.value, 1); // +6 = +0 dex + 6

  // Resources
  assert.equal(doc.system.resources.legact.max, 3);
  assert.equal(doc.system.resources.legres.max, 3);
  assert.equal(doc.system.resources.lair.value, true);
  assert.match(doc.system.details.biography.value, /岩浆自一点喷发/);

  // Items: Legendary Resistance (feat), Bite (weapon), Fire Breath (feat recharge), Tail Attack (feat legendary), Wing Attack (feat legendary cost 2 + prone effect)
  const bite = doc.items.find(i => i.name.includes("Bite"));
  assert.equal(bite?.type, "weapon");
  assert.equal(bite?.system.identifier, "bite");
  assert.equal(bite?.flags.neptunium.englishName, "Bite");
  assert.equal(bite?.system.type.value, "natural");
  assert.equal(bite?.system.proficient, 1);
  const biteActs = Object.values(bite.system.activities);
  assert.equal(Array.isArray(bite.system.activities), false);
  assert.equal(biteActs[0].type, "attack");
  assert.equal(biteActs[0].attack.ability, "str");
  assert.equal(biteActs[0].attack.flat, false);
  assert.equal(biteActs[0].attack.bonus, "");
  assert.equal(biteActs[0].damage.parts.length, 2);
  assert.equal(biteActs[0].damage.parts[0].bonus, "@mod");
  assert.deepEqual(biteActs[0].damage.parts[0].types, ["piercing"]);
  assert.deepEqual(biteActs[0].damage.parts[1].types, ["fire"]);

  const legResItem = doc.items.find(i => i.system.identifier === "legendary-resistance");
  assert.equal(legResItem?.flags.neptunium.englishName, "Legendary Resistance");
  assert.equal(legResItem?.flags.neptunium.rawEnglishName, "Legendary Resistance (3/Day)");

  const breath = doc.items.find(i => i.name.includes("Fire Breath"));
  assert.equal(breath?.type, "feat");
  assert.equal(breath?.system.identifier, "fire-breath");
  assert.equal(breath?.flags.neptunium.englishName, "Fire Breath");
  assert.equal(breath?.flags.neptunium.rawEnglishName, "Fire Breath (Recharge 5–6)");
  assert.equal(breath?.system.uses.max, "1");
  assert.equal(breath?.system.uses.recovery[0].period, "recharge");
  assert.equal(breath?.system.uses.recovery[0].formula, "5");
  const breathAct = Object.values(breath.system.activities)[0];
  assert.equal(breathAct.type, "save");
  assert.deepEqual(breathAct.save.ability, ["dex"]);
  assert.equal(breathAct.save.dc.calculation, "con");
  assert.equal(breathAct.save.dc.formula, "");
  assert.equal(breathAct.damage.onSave, "half");
  assert.equal(breathAct.target.template.type, "cone");
  assert.equal(breathAct.target.template.size, "60");

  const lairItem = doc.items.find(i => i.flags?.neptunium?.section === "lair");
  assert.equal(lairItem?.type, "feat");
  assert.equal(Object.values(lairItem.system.activities)[0].activation.type, "lair");

  const wing = doc.items.find(i => i.name.includes("Wing Attack"));
  assert.equal(wing?.type, "feat");
  const wingAct = Object.values(wing.system.activities)[0];
  assert.equal(wingAct.activation.type, "legendary");
  assert.equal(wingAct.activation.value, 2);
  assert.equal(wingAct.consumption.targets[0].target, "resources.legact.value");
  assert.equal(wingAct.consumption.targets[0].value, "2");
  assert.ok(wing.effects.some(e => e.statuses.includes("prone")));
});

test("convertMonsterRecord handles 2024 XMM spellcasting, sideData, and zh-only safe degradation", () => {
  const archmageRecord = mon({
    identity: {
      key: "monster|mm|en:archmage",
      prop: "monster",
      source: "MM",
      rulesEdition: "2014",
      englishName: "Archmage",
      chineseName: "大法师",
      library: "official",
    },
    pairingStatus: "bilingual",
    english: {
      name: "Archmage",
      source: "MM",
      cr: "12",
      ac: [12],
      hp: { average: 99, formula: "18d8 + 18" },
      int: 20,
      resist: [{ resist: ["bludgeoning", "piercing", "slashing"], note: "(from stoneskin)", cond: true, preNote: "nonmagical" }],
      spellcasting: [
        {
          name: "Spellcasting",
          ability: "int",
          headerEntries: ["The archmage is an 18th-level spellcaster."],
          will: ["{@spell disguise self}", "{@spell invisibility}"],
          daily: { "1e": ["{@spell fly}"] },
          spells: {
            "0": { spells: ["{@spell fire bolt}"] },
            "1": { slots: 4, spells: ["{@spell mage armor}"] },
            "9": { slots: 1, spells: ["{@spell time stop}"] },
          },
        },
      ],
    },
    chinese: {
      name: "大法师",
      ENG_name: "Archmage",
      source: "MM",
      spellcasting: [{ name: "施法", ENG_name: "Spellcasting", headerEntries: ["大法师是18级施法者。"] }],
    },
    legendaryGroup: null,
    sideData: {
      name: "Archmage",
      source: "MM",
      system: { "details.type.subtype": "any race" },
      effects: [{ foundryId: "eff1", name: "Shielded", mode: "ADD", changes: [] }],
    },
    auditNotes: [],
  });

  const converted = convertMonsterRecord(archmageRecord, { snapshotId: "snap-m4" });
  assert.equal(converted.document.system.attributes.spellcasting, "int");
  assert.equal(converted.document.system.details.spellLevel, 18);
  assert.equal(converted.document.system.spells.spell1.max, 4);
  assert.equal(converted.document.system.spells.spell9.max, 1);
  assert.equal(converted.document.system.details.type.subtype, "any race");
  assert.equal(converted.document.flags.neptunium.automationSource, "side-data");
  assert.equal(converted.document.effects.length, 1);
  assert.equal(converted.document.system.traits.dr.value.length, 0); // cond:true placed in custom
  assert.match(converted.document.system.traits.dr.custom, /stoneskin/);
  assert.ok(converted.spellReferences.some(r => r.englishName === "fire bolt" && r.method === "atwill"));
  assert.ok(converted.spellReferences.some(r => r.englishName === "time stop" && r.method === "spell"));
  const frequencyOf = name => converted.spellReferences.find(r => r.englishName === name)?.frequency;
  assert.deepEqual(frequencyOf("disguise self"), { kind: "atWill" });
  assert.deepEqual(frequencyOf("fly"), { kind: "uses", count: 1, per: "day" });
  assert.deepEqual(frequencyOf("fire bolt"), { kind: "cantrip" });
  assert.deepEqual(frequencyOf("time stop"), { kind: "level", level: 9 });

  const zhOnly = convertMonsterRecord(mon({
    identity: {
      key: "monster|hb|zh:自制首领",
      prop: "monster",
      source: "HB",
      rulesEdition: "unknown",
      englishName: null,
      chineseName: "自制首领",
      library: "ours",
    },
    pairingStatus: "zh-only",
    english: null,
    chinese: {
      name: "自制首领",
      source: "HB",
      cr: "不详",
      ac: [16],
      hp: { average: 80 },
      action: [
        { name: "烈焰重击（2/日）", entries: ["命中后造成 {@damage 3d8} 火焰伤害并附加效果，豁免成功减半伤害。"] },
      ],
    },
    legendaryGroup: null,
    sideData: null,
    auditNotes: [],
  }), { snapshotId: "snap-m4" });

  assert.equal(zhOnly.degraded, false);
  assert.equal(zhOnly.document.flags.neptunium.automationSource, "chinese-structured");
  assert.deepEqual(zhOnly.document.flags.neptunium.degradationReasons, []);
  assert.equal(zhOnly.document.system.details.cr, null);
  const strike = zhOnly.document.items[0];
  assert.equal(strike.system.uses.max, "2");
  assert.equal(strike.system.uses.recovery[0].period, "day");
});

test("convertMonsterRecord handles Plutonium AC formulas, flat damage attacks, non-proficient attacks, bypasses, telepathy, Magic Weapons, and Pact slots", () => {
  const beast = convertMonsterRecord(mon({
    identity: {
      key: "monster|xphb|en:beast-of-the-land",
      prop: "monster",
      source: "XPHB",
      rulesEdition: "2024",
      englishName: "Beast of the Land",
      chineseName: "大地野兽",
      library: "official",
    },
    pairingStatus: "bilingual",
    english: {
      name: "Beast of the Land",
      source: "XPHB",
      size: ["M"],
      type: "beast",
      ac: [{ special: "13 + PB (natural armor)" }],
      hp: { average: 25 },
      speed: { walk: 40, climb: true },
      str: 14,
      dex: 14,
      con: 15,
      int: 8,
      wis: 14,
      cha: 11,
      senses: ["darkvision 60 ft."],
      languages: ["Telepathy 120 ft.", "Common"],
      resist: [{ resist: ["bludgeoning", "piercing", "slashing"], note: "from nonmagical attacks that aren't silvered", cond: true }],
      trait: [
        { name: "Magic Weapons", entries: ["The beast's weapon attacks are magical."] },
      ],
      action: [
        { name: "Pinch", entries: ["{@atk mw} {@hit 0} to hit, reach 5 ft., one target. {@h}1 bludgeoning damage."] },
        { name: "Ghast Bite", entries: ["{@atk mw} {@hit 2} to hit, reach 5 ft., one target. {@h}12 ({@damage 2d8 + 2}) piercing damage."] },
        { name: "Bestial Strike", entries: ["{@atk mw} {@hitYourSpellAttack} to hit, reach 5 ft., one target. {@h}{@damage 1d8} + your Wisdom modifier slashing damage."] },
      ],
      spellcasting: [
        {
          name: "Pact Magic",
          ability: "cha",
          spells: { "3": { slots: 2, lower: 1, spells: ["{@spell fireball}"] } },
        },
      ],
    },
    chinese: null,
    legendaryGroup: null,
    sideData: null,
    auditNotes: [],
  }), { snapshotId: "snap-m4" }).document;

  assert.equal(beast.system.attributes.ac.calc, "custom");
  assert.equal(beast.system.attributes.ac.formula, "13 + @attributes.prof");
  assert.equal(beast.system.attributes.movement.climb, 40);
  assert.deepEqual(beast.system.traits.dr.value, ["bludgeoning", "piercing", "slashing"]);
  assert.deepEqual(beast.system.traits.dr.bypasses, ["mgc", "sil"]);
  assert.equal(beast.system.traits.languages.communication?.telepathy?.value, 120);
  assert.equal(beast.system.spells.pact.max, 2);
  assert.equal(beast.system.spells.pact.level, 3);

  const pinch = beast.items.find(i => i.name.includes("Pinch"));
  assert.ok(pinch?.system.properties.includes("mgc"));
  const pinchAct = Object.values(pinch.system.activities)[0];
  assert.equal(pinchAct.attack.flat, true);
  assert.equal(pinchAct.attack.ability, "none");
  assert.equal(pinchAct.attack.bonus, "0");

  const ghastBite = beast.items.find(i => i.name.includes("Ghast Bite"));
  assert.equal(ghastBite?.system.proficient, 0);
  const ghastAct = Object.values(ghastBite.system.activities)[0];
  assert.equal(ghastAct.attack.ability, "str");
  assert.equal(ghastAct.attack.flat, false);

  const zhLair = parseCreatureFeatureUses("传奇抗性（3/日，或巢穴内4/日）", true);
  assert.equal(zhLair.cleanName, "传奇抗性");
  assert.equal(zhLair.uses.max, "");
});

test("convertMonsterRecord merges sideData.img, sideData.flags, and sideData.items (both matched feature overrides and standalone items)", () => {
  const converted = convertMonsterRecord(mon({
    identity: {
      key: "monster|mm|en:hell-hound",
      prop: "monster",
      source: "MM",
      rulesEdition: "2014",
      englishName: "Hell Hound",
      chineseName: "地狱犬",
      library: "official",
    },
    pairingStatus: "bilingual",
    english: {
      name: "Hell Hound",
      source: "MM",
      size: ["M"],
      type: "fiend",
      ac: [15],
      hp: { average: 45, formula: "7d8 + 14" },
      cr: "3",
      action: [
        {
          name: "Fire Breath {@recharge 5}",
          entries: ["The hound exhales fire in a 15-foot cone. {@dc 12} Dexterity saving throw, taking 21 ({@damage 6d6}) fire damage."],
        },
      ],
    },
    chinese: {
      name: "地狱犬",
      ENG_name: "Hell Hound",
      source: "MM",
      action: [
        { name: "火焰吐息 {@recharge 5}", ENG_name: "Fire Breath {@recharge 5}", entries: ["15尺锥形火焰。"] },
      ],
    },
    legendaryGroup: null,
    sideData: {
      name: "Hell Hound",
      source: "MM",
      img: "icons/creatures/magical/construct-gargoyle-stone-gray.webp",
      flags: { "midi-qol": { fumbles: false } },
      items: [
        {
          name: "Fire Breath",
          img: "icons/magic/fire/beam-jet-stream-embers.webp",
          system: { "uses.max": "2" },
          effects: [
            {
              foundryId: "burn1",
              name: "Singed",
              statuses: ["burning"],
              changes: [{ key: "system.attributes.movement.walk", mode: "ADD", value: -10 }],
            },
          ],
          flags: { "chris-premades": { info: { identifier: "fire-breath" } } },
        },
        {
          name: "Infernal Collar",
          type: "equipment",
          img: "icons/equipment/neck/collar-carved-bone-ring.webp",
          system: { equipped: true },
          effects: [{ foundryId: "collar1", name: "Collar Ward", transfer: true, changes: [] }],
        },
      ],
    },
    auditNotes: [],
  }), { snapshotId: "snap-side" });

  const doc = converted.document;
  assert.equal(doc.img, "icons/creatures/magical/construct-gargoyle-stone-gray.webp");
  assert.equal(doc.prototypeToken.texture.src, "icons/creatures/magical/construct-gargoyle-stone-gray.webp");
  assert.equal(doc.flags.neptunium.automationSource, "side-data");
  assert.deepEqual(doc.flags["midi-qol"], { fumbles: false });

  const breath = doc.items.find(i => i.system.identifier === "fire-breath");
  assert.ok(breath);
  assert.equal(breath.name, "火焰吐息");
  assert.equal(breath.img, "icons/magic/fire/beam-jet-stream-embers.webp");
  assert.equal(breath.system.uses.max, "2");
  assert.equal(breath.effects.length, 1);
  assert.equal(breath.effects[0].name, "Singed");
  assert.deepEqual(breath.flags["chris-premades"], { info: { identifier: "fire-breath" } });
  const breathAct = Object.values(breath.system.activities)[0];
  assert.ok(breathAct.effects.some(ref => ref._id === breath.effects[0]._id));

  const collar = doc.items.find(i => i.system.identifier === "infernal-collar");
  assert.ok(collar);
  assert.equal(collar.type, "equipment");
  assert.equal(collar.img, "icons/equipment/neck/collar-carved-bone-ring.webp");
  assert.equal(collar.system.equipped, true);
  assert.equal(collar.effects.length, 1);
});

test("convertMonsterRecord normalizes Chinese senses, languages, natural AC, nonmagical bypasses, conditions, Magic Weapons, and concentration", () => {
  const zhBoss = convertMonsterRecord(mon({
    identity: {
      key: "monster|ours|zh:深渊古龙",
      prop: "monster",
      source: "OursTest",
      rulesEdition: "2024",
      englishName: null,
      chineseName: "深渊古龙",
      library: "ours",
    },
    pairingStatus: "zh-only",
    english: null,
    chinese: {
      name: "深渊古龙",
      source: "OursTest",
      size: ["H"],
      type: "dragon",
      ac: [{ ac: 20, from: ["天生护甲"] }],
      hp: { average: 250, formula: "20d12 + 120" },
      str: 24,
      dex: 12,
      con: 22,
      int: 16,
      wis: 16,
      cha: 20,
      cr: "17",
      senses: ["黑暗视觉 120 尺", "盲视 30 尺（盲视外瞎眼）", "颤动感知 60 尺", "真实视觉 60 尺"],
      languages: ["通用语", "木族语", "深潜语", "心灵感应 120 尺", "所有"],
      immune: [
        "火焰",
        { immune: ["钝击", "穿刺", "挥砍"], note: "非银质武器且非魔法攻击的", cond: true },
      ],
      resist: [
        { special: "钝击、穿刺、挥砍（来自非魔法攻击）" },
        { resist: ["钝击", "穿刺", "挥砍"], note: "来自非魔法攻击，且不是用冷铁武器造成的", cond: true },
        { resist: ["钝击", "穿刺", "挥砍"], note: "来自魔法攻击", cond: true },
        { resist: ["钝击", "穿刺", "挥砍"], note: "（来自石肤术）", cond: true },
      ],
      conditionImmune: ["魅惑", "受擒", "中毒", "晕眩|FleeMortals"],
      trait: [
        { name: "魔法武器", entries: ["深渊古龙的武器攻击视为魔法攻击。"] },
        { name: "专注心智", entries: ["深渊古龙为维持专注而进行的体质豁免具有优势，并且可以同时专注至多两个效应。"] },
        { name: "干扰灵光", entries: ["当其他生物位于30尺范围内时，该生物在维持专注的体质豁免检定中处于劣势。"] },
      ],
      action: [
        {
          name: "裂爪",
          entries: ["{@atk mw} 命中{@hit 13}，触及10尺，单一目标。{@h}18（{@damage 2d10 + 7}）点挥砍伤害。"],
        },
      ],
    },
    legendaryGroup: null,
    sideData: null,
    auditNotes: [],
  }), { snapshotId: "snap-zh-m" }).document;

  assert.equal(zhBoss.flags.neptunium.degraded, false);
  assert.equal(zhBoss.flags.neptunium.automationSource, "chinese-structured");
  assert.equal(zhBoss.system.attributes.ac.calc, "natural");
  assert.equal(zhBoss.system.attributes.ac.flat, 20);
  assert.deepEqual(zhBoss.system.attributes.senses.ranges, {
    darkvision: 120,
    blindsight: 30,
    tremorsense: 60,
    truesight: 60,
  });
  assert.match(zhBoss.system.attributes.senses.special, /blindsight: 盲视外瞎眼/);
  assert.ok(zhBoss.system.traits.languages.value.includes("common"));
  assert.ok(zhBoss.system.traits.languages.value.includes("sylvan"));
  assert.ok(zhBoss.system.traits.languages.value.includes("deep"));
  assert.equal(zhBoss.system.traits.languages.communication?.telepathy?.value, 120);

  assert.ok(zhBoss.system.traits.di.value.includes("fire"));
  assert.ok(zhBoss.system.traits.di.value.includes("bludgeoning"));
  assert.deepEqual(zhBoss.system.traits.di.bypasses.sort(), ["mgc", "sil"]);

  assert.deepEqual(zhBoss.system.traits.dr.value.sort(), ["bludgeoning", "piercing", "slashing"]);
  assert.deepEqual(zhBoss.system.traits.dr.bypasses, ["mgc"]);
  assert.match(zhBoss.system.traits.dr.custom, /冷铁/);
  assert.match(zhBoss.system.traits.dr.custom, /来自魔法攻击/);
  assert.match(zhBoss.system.traits.dr.custom, /石肤术/);

  assert.deepEqual(zhBoss.system.traits.ci.value.sort(), ["charmed", "grappled", "poisoned"]);
  assert.equal(zhBoss.system.traits.ci.custom, "晕眩|FleeMortals");

  assert.deepEqual(zhBoss.system.attributes.concentration, { limit: 2, roll: { mode: 1 } });

  const claw = zhBoss.items.find(i => i.name === "裂爪");
  assert.ok(claw?.system.properties.includes("mgc"));

  // Ensure enemy-debuff concentration trait alone does NOT set concentration attributes on self
  const debuffOnly = convertMonsterRecord(mon({
    identity: {
      key: "monster|ours|zh:干扰怪",
      prop: "monster",
      source: "OursTest",
      rulesEdition: "2024",
      englishName: null,
      chineseName: "干扰怪",
      library: "ours",
    },
    pairingStatus: "zh-only",
    english: null,
    chinese: {
      name: "干扰怪",
      source: "OursTest",
      ac: [12],
      hp: { average: 30 },
      cr: "1",
      trait: [
        { name: "干扰", entries: ["施法者在40尺范围内进行维持专注的体质豁免检定时具有优势或劣势，该生物在维持专注的体质豁免检定中处于劣势。"] },
      ],
    },
    legendaryGroup: null,
    sideData: null,
    auditNotes: [],
  }), { snapshotId: "snap-zh-m" }).document;
  assert.equal(debuffOnly.system.attributes.concentration, undefined);
});
