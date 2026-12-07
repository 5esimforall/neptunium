import test from "node:test";
import assert from "node:assert/strict";

import { lintConvertedCorpus } from "../tools/lib/corpus-linter.mjs";
import { convertItemRecord } from "../module/scripts/domain/item-converter.mjs";
import { convertBackgroundRecord, convertRaceRecord } from "../module/scripts/domain/origin-converter.mjs";
import { convertJournalRecord, convertTableRecord } from "../module/scripts/domain/table-journal-converter.mjs";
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

test("convertItemRecord handles containers, tools, poisons, magicvariant fallback, foci, and attachedSpells cast safety", () => {
  // 1. Container: Bag of Holding (weightlessContents + capacity + quantity 1)
  const bag = convertItemRecord(
    rec({
      identity: {
        key: "item|xdmg|bag of holding",
        prop: "item",
        subprop: "item",
        source: "XDMG",
        rulesEdition: "2024",
        englishName: "Bag of Holding",
        chineseName: "次元袋",
        library: "official",
      },
      pairingStatus: "bilingual",
      english: {
        name: "Bag of Holding",
        source: "XDMG",
        wondrous: true,
        rarity: "uncommon",
        weight: 15,
        containerCapacity: { weight: [500], item: [{ "64 cubic feet": 1 }] },
        weightless: true,
        entries: ["This bag has an interior space considerably larger than its outside dimensions."],
      },
      chinese: {
        name: "次元袋",
        ENG_name: "Bag of Holding",
        source: "XDMG",
        entries: ["这个袋子的内部空间远大于其外部尺寸。"],
      },
      auditNotes: [],
    }),
    { snapshotId: "snap-m5" },
  ).document;
  assert.equal(bag.type, "container");
  assert.equal(bag.system.quantity, 1);
  assert.equal(bag.system.capacity.weight.value, 500);
  assert.ok(bag.system.properties.includes("weightlessContents"));

  // 2. Tool: Thieves' Tools (baseItem + ability)
  const thievesTools = convertItemRecord(
    rec({
      identity: {
        key: "item|xphb|thieves' tools",
        prop: "item",
        subprop: "baseitem",
        source: "XPHB",
        rulesEdition: "2024",
        englishName: "Thieves' Tools",
        chineseName: "盗贼工具",
        library: "official",
      },
      pairingStatus: "bilingual",
      english: {
        name: "Thieves' Tools",
        source: "XPHB",
        type: "T|XPHB",
        weight: 1,
        value: 2500,
        entries: ["Utilize: Pick a lock (DC 15), or disarm a trap (DC 15)."],
      },
      chinese: { name: "盗贼工具", ENG_name: "Thieves' Tools", source: "XPHB", entries: ["撬锁或解除陷阱。"] },
      auditNotes: [],
    }),
    { snapshotId: "snap-m5" },
  ).document;
  assert.equal(thievesTools.type, "tool");
  assert.equal(thievesTools.system.type.baseItem, "thief");
  assert.equal(thievesTools.system.ability, "dex");

  // 3. Poison consumable subtype + SCF focus property + Armor strength/stealthDisadvantage
  const poison = convertItemRecord(
    rec({
      identity: {
        key: "item|dmg|wyvern poison",
        prop: "item",
        subprop: "item",
        source: "DMG",
        rulesEdition: "2014",
        englishName: "Wyvern Poison",
        chineseName: "双足飞龙毒药",
        library: "official",
      },
      pairingStatus: "bilingual",
      english: {
        name: "Wyvern Poison",
        source: "DMG",
        type: "G",
        poison: true,
        poisonTypes: ["injury"],
        value: 120000,
        entries: ["A creature subjected to this poison must make a DC 15 Constitution saving throw, taking {@damage 7d6} poison damage on a failed save, or half as much damage on a successful one."],
      },
      chinese: { name: "双足飞龙毒药", ENG_name: "Wyvern Poison", source: "DMG", entries: ["DC 15 体质豁免，失败受 {@damage 7d6} 毒素伤害，成功减半。"] },
      auditNotes: [],
    }),
    { snapshotId: "snap-m5" },
  ).document;
  assert.equal(poison.type, "consumable");
  assert.deepEqual(poison.system.type, { value: "poison", subtype: "injury" });

  const focus = convertItemRecord(
    rec({
      identity: {
        key: "item|xphb|crystal",
        prop: "item",
        subprop: "item",
        source: "XPHB",
        rulesEdition: "2024",
        englishName: "Crystal",
        chineseName: "水晶",
        library: "official",
      },
      pairingStatus: "bilingual",
      english: { name: "Crystal", source: "XPHB", type: "SCF|XPHB", scfType: "arcane", value: 1000, weight: 1 },
      chinese: { name: "水晶", ENG_name: "Crystal", source: "XPHB" },
      auditNotes: [],
    }),
    { snapshotId: "snap-m5" },
  ).document;
  assert.equal(focus.type, "equipment");
  assert.ok(focus.system.properties.includes("foc"));

  const plate = convertItemRecord(
    rec({
      identity: {
        key: "item|xphb|plate armor",
        prop: "item",
        subprop: "baseitem",
        source: "XPHB",
        rulesEdition: "2024",
        englishName: "Plate Armor",
        chineseName: "板甲",
        library: "official",
      },
      pairingStatus: "bilingual",
      english: { name: "Plate Armor", source: "XPHB", type: "HA|XPHB", ac: 18, strength: "15", stealth: true, weight: 65, value: 150000 },
      chinese: { name: "板甲", ENG_name: "Plate Armor", source: "XPHB" },
      auditNotes: [],
    }),
    { snapshotId: "snap-m5" },
  ).document;
  assert.equal(plate.type, "equipment");
  assert.equal(plate.system.armor.value, 18);
  assert.equal(plate.system.strength, 15);
  assert.ok(plate.system.properties.includes("stealthDisadvantage"));

  // 4. Magicvariant fallback merges inherits.entries
  const genericVariant = convertItemRecord(
    rec({
      identity: {
        key: "item|dmg|variant|vicious weapon",
        prop: "item",
        subprop: "magicvariant",
        qualifier: "variant",
        source: "DMG",
        rulesEdition: "2014",
        englishName: "Vicious Weapon",
        chineseName: "凶残武器",
        library: "official",
      },
      pairingStatus: "bilingual",
      english: {
        name: "Vicious Weapon",
        source: "DMG",
        inherits: {
          rarity: "rare",
          entries: ["When you roll a 20 on your attack roll with this magic weapon, the target takes an extra 7 damage."],
        },
      },
      chinese: {
        name: "凶残武器",
        ENG_name: "Vicious Weapon",
        source: "DMG",
        inherits: {
          entries: ["当你用这把魔法武器掷出 20 时，额外造成 7 点伤害。"],
        },
      },
      auditNotes: [],
    }),
    { snapshotId: "snap-m5" },
  ).document;
  assert.match(genericVariant.system.description.value, /额外造成 7 点伤害/);

  // 5. Magic Staff with attachedSpells -> native cast activities (rejecting virtual UUIDs!)
  const staff = convertItemRecord(
    rec({
      identity: {
        key: "item|xdmg|staff of fire",
        prop: "item",
        subprop: "item",
        source: "XDMG",
        rulesEdition: "2024",
        englishName: "Staff of Fire",
        chineseName: "火焰法杖",
        library: "official",
      },
      pairingStatus: "bilingual",
      english: {
        name: "Staff of Fire",
        source: "XDMG",
        staff: true,
        type: "M|XPHB",
        weaponCategory: "simple",
        dmg1: "1d6",
        dmgType: "B",
        rarity: "very rare",
        reqAttune: "by a Druid, Sorcerer, Warlock, or Wizard",
        charges: 10,
        recharge: "dawn",
        rechargeAmount: "{@dice 1d6 + 4}",
        attachedSpells: {
          charges: {
            "1": ["burning hands|xphb"],
            "3": ["fireball|xphb"],
            "4": ["wall of fire|xphb"],
          },
        },
        entries: ["You have Resistance to Fire damage while you hold this staff."],
      },
      chinese: {
        name: "火焰法杖",
        ENG_name: "Staff of Fire",
        source: "XDMG",
        entries: ["握持此法杖期间你具有火焰伤害抗性。"],
      },
      auditNotes: [],
    }),
    {
      snapshotId: "snap-m5",
      resolveSpellUuid: ({ name }) => {
        if (name.toLowerCase() === "burning hands") return "Compendium.dnd5e.spells24.Item.phbsplBurnHand00";
        if (name.toLowerCase() === "fireball") return "Compendium.neptunium.spells.Item.0123456789abcdef"; // MUST be rejected!
        return null;
      },
    },
  ).document;
  assert.equal(staff.system.attunement, "required");
  const castActs = Object.values(staff.system.activities).filter(a => a.type === "cast");
  assert.equal(castActs.length, 1, "Only valid non-Neptunium spell UUIDs should create cast activities");
  assert.equal(castActs[0].spell.uuid, "Compendium.dnd5e.spells24.Item.phbsplBurnHand00");
  assert.equal(castActs[0].consumption.targets[0].value, "1");

  const lint = lintConvertedCorpus([
    { document: bag },
    { document: thievesTools },
    { document: poison },
    { document: focus },
    { document: plate },
    { document: genericVariant },
    { document: staff },
  ]);
  assert.equal(lint.errorCount, 0);
});

test("convertRaceRecord handles subrace parent merging, speeds, senses.ranges, traits, ASI, and bonus feats", () => {
  const baseDwarf = rec({
    identity: {
      key: "race|phb|dwarf",
      prop: "race",
      subprop: "race",
      source: "PHB",
      rulesEdition: "2014",
      englishName: "Dwarf",
      chineseName: "矮人",
      library: "official",
    },
    pairingStatus: "bilingual",
    english: {
      name: "Dwarf",
      source: "PHB",
      size: ["M"],
      speed: { walk: 25, fly: true },
      darkvision: 60,
      ability: [{ con: 2 }],
      languageProficiencies: [{ common: true, dwarvish: true }],
      resist: ["poison"],
      entries: [{ type: "entries", name: "Dwarven Resilience", entries: ["Resistance to poison damage."] }],
    },
    chinese: {
      name: "矮人",
      ENG_name: "Dwarf",
      source: "PHB",
      entries: [{ type: "entries", name: "矮人韧性", entries: ["对毒素伤害具有抗性。"] }],
    },
    auditNotes: [],
  });

  const hillDwarf = convertRaceRecord(
    rec({
      identity: {
        key: "race|phb|subrace:dwarf:phb|hill",
        prop: "race",
        subprop: "subrace",
        source: "PHB",
        rulesEdition: "2014",
        englishName: "Hill",
        chineseName: "丘陵",
        library: "official",
      },
      subprop: "subrace",
      pairingStatus: "bilingual",
      english: {
        name: "Hill",
        raceName: "Dwarf",
        raceSource: "PHB",
        source: "PHB",
        ability: [{ wis: 1 }],
        entries: [{ type: "entries", name: "Dwarven Toughness", entries: ["Your hit point maximum increases by 1."] }],
      },
      chinese: {
        name: "丘陵",
        raceName: "矮人",
        source: "PHB",
        entries: [{ type: "entries", name: "矮人坚韧", entries: ["你的生命值上限加 1。"] }],
      },
      auditNotes: [],
    }),
    { snapshotId: "snap-m5", parentRace: baseDwarf },
  ).document;

  assert.equal(hillDwarf.type, "race");
  assert.equal(hillDwarf.name, "丘陵");
  assert.equal(hillDwarf.system.movement.walk, 25);
  assert.equal(hillDwarf.system.movement.fly, 25, "fly: true must inherit walk speed");
  assert.equal(hillDwarf.system.senses.ranges.darkvision, 60);
  assert.match(hillDwarf.system.description.value, /矮人韧性/);
  assert.match(hillDwarf.system.description.value, /矮人坚韧/);
  const sizeAdv = hillDwarf.system.advancement.find(a => a.type === "Size");
  assert.deepEqual(sizeAdv.configuration.sizes, ["med"]);
  const langAdv = hillDwarf.system.advancement.find(a => a.type === "Trait" && a.title === "语言");
  assert.ok(langAdv.configuration.grants.includes("languages:standard:common"));
  assert.ok(langAdv.configuration.grants.includes("languages:standard:dwarvish"));
  const resistAdv = hillDwarf.system.advancement.find(a => a.type === "Trait" && a.title === "伤害抗性");
  assert.ok(resistAdv.configuration.grants.includes("dr:poison"));

  const lint = lintConvertedCorpus([{ document: hillDwarf }]);
  assert.equal(lint.errorCount, 0);
});

test("convertBackgroundRecord handles 2024 weighted ASI, Origin Feat ItemGrant, traits, and equipment prose", () => {
  const acolyte24 = convertBackgroundRecord(
    rec({
      identity: {
        key: "background|xphb|acolyte",
        prop: "background",
        source: "XPHB",
        rulesEdition: "2024",
        englishName: "Acolyte",
        chineseName: "侍僧",
        library: "official",
      },
      pairingStatus: "bilingual",
      english: {
        name: "Acolyte",
        source: "XPHB",
        ability: [{ choose: { weighted: { from: ["int", "wis", "cha"], weights: [2, 1] } } }],
        feats: [{ "magic initiate; cleric|xphb": true }],
        skillProficiencies: [{ insight: true, religion: true }],
        toolProficiencies: [{ "calligrapher's supplies": true }],
        languageProficiencies: [{ anyStandard: 2 }],
        startingEquipment: [
          {
            a: [
              { item: "calligrapher's supplies|xphb" },
              { item: "book|xphb", displayName: "Book (prayers)" },
              { value: 800 },
            ],
            b: [{ value: 5000 }],
          },
        ],
        entries: ["You devoted yourself to service in a temple."],
      },
      chinese: {
        name: "侍僧",
        ENG_name: "Acolyte",
        source: "XPHB",
        entries: ["你曾投身于神殿的侍奉工作。"],
      },
      auditNotes: [],
    }),
    {
      snapshotId: "snap-m5",
      resolveFeatureUuid: ({ name }) =>
        name.toLowerCase() === "magic initiate" ? "Compendium.dnd5e.feats24.Item.phbftMagicInit00" : null,
    },
  ).document;

  assert.equal(acolyte24.type, "background");
  assert.equal(acolyte24.name, "侍僧");
  assert.match(acolyte24.system.description.value, /起始装备/);
  assert.match(acolyte24.system.description.value, /50 GP/);
  const skillAdv = acolyte24.system.advancement.find(a => a.title === "技能熟练项");
  assert.deepEqual(skillAdv.configuration.grants, ["skills:ins", "skills:rel"]);
  const toolAdv = acolyte24.system.advancement.find(a => a.title === "工具熟练项");
  assert.deepEqual(toolAdv.configuration.grants, ["tool:art:calligrapher"]);
  const asiAdv = acolyte24.system.advancement.find(a => a.type === "AbilityScoreImprovement");
  assert.equal(asiAdv.configuration.points, 3);
  assert.equal(asiAdv.configuration.cap, 2);
  assert.deepEqual(asiAdv.configuration.locked, ["str", "dex", "con"]);
  const featAdv = acolyte24.system.advancement.find(a => a.type === "ItemGrant" && a.title === "起源专长");
  assert.equal(featAdv.configuration.items[0].uuid, "Compendium.dnd5e.feats24.Item.phbftMagicInit00");

  const lint = lintConvertedCorpus([{ document: acolyte24 }]);
  assert.equal(lint.errorCount, 0);
});

test("convertTableRecord emits compliant Foundry V13 RollTables and convertJournalRecord emits JournalEntries (never fake Items)", () => {
  const wildMagic = convertTableRecord(
    rec({
      identity: {
        key: "table|xphb|wild magic surge",
        prop: "table",
        source: "XPHB",
        rulesEdition: "2024",
        englishName: "Wild Magic Surge",
        chineseName: "狂野魔法浪涌",
        library: "official",
      },
      pairingStatus: "bilingual",
      english: {
        name: "Wild Magic Surge",
        source: "XPHB",
        colLabels: ["1d100", "Effect"],
        rows: [
          ["01–04", "Roll on this table at the start of each of your turns for the next minute."],
          [{ type: "cell", roll: { min: 5, max: 90 } }, "You cast {@spell fireball|xphb} centered on yourself."],
          ["91–00", "Regain {@dice 2d10} Hit Points."],
        ],
      },
      chinese: {
        name: "狂野魔法浪涌",
        ENG_name: "Wild Magic Surge",
        source: "XPHB",
        colLabels: ["1d100", "效果"],
        rows: [
          ["01–04", "接下来 1 分钟内每回合开始重掷此表。"],
          [{ type: "cell", roll: { min: 5, max: 90 } }, "以自身为中心施展{@spell fireball|xphb|火球术}。"],
          ["91–00", "回复 {@dice 2d10} 点生命值。"],
        ],
      },
      auditNotes: [],
    }),
    { snapshotId: "snap-m5" },
  ).document;

  assert.equal(wildMagic.formula, "1d100");
  assert.equal(wildMagic.replacement, true);
  assert.equal(wildMagic.displayRoll, true);
  assert.equal(wildMagic.results.length, 3);
  assert.deepEqual(wildMagic.results[0].range, [1, 4]);
  assert.deepEqual(wildMagic.results[1].range, [5, 90]);
  assert.deepEqual(wildMagic.results[2].range, [91, 100]);
  assert.equal(wildMagic.results[0].type, "text");
  assert.ok(!wildMagic.results[1].name.includes("{@spell"));
  assert.equal(wildMagic.flags.neptunium.prop, "table");

  const dashAction = convertJournalRecord(
    rec({
      identity: {
        key: "action|xphb|dash",
        prop: "action",
        source: "XPHB",
        rulesEdition: "2024",
        englishName: "Dash",
        chineseName: "疾走",
        library: "official",
      },
      pairingStatus: "bilingual",
      english: {
        name: "Dash",
        source: "XPHB",
        time: [{ number: 1, unit: "action" }],
        entries: ["When you take the Dash action, you gain extra movement for the current turn."],
      },
      chinese: {
        name: "疾走",
        ENG_name: "Dash",
        source: "XPHB",
        time: [{ number: 1, unit: "action" }],
        entries: ["执行疾走动作时，你在本回合获得额外的移动力。"],
      },
      auditNotes: [],
    }),
    { snapshotId: "snap-m5" },
  ).document;
  assert.equal(dashAction.type, undefined, "JournalEntry must never carry fake Item type");
  assert.equal(dashAction.pages.length, 1);
  assert.equal(dashAction.pages[0].type, "text");
  assert.match(dashAction.pages[0].text.content, /疾走/);
  assert.equal(dashAction.flags.neptunium.prop, "action");

  const blinded = convertJournalRecord(
    rec({
      identity: {
        key: "condition|xphb|blinded",
        prop: "condition",
        subprop: "condition",
        source: "XPHB",
        rulesEdition: "2024",
        englishName: "Blinded",
        chineseName: "目盲",
        library: "official",
      },
      pairingStatus: "bilingual",
      english: { name: "Blinded", source: "XPHB", entries: ["You can't see and automatically fail any ability check that requires sight."] },
      chinese: { name: "目盲", ENG_name: "Blinded", source: "XPHB", entries: ["你无法视物，自动失败所有需要视觉的属性检定。"] },
      auditNotes: [],
    }),
    { snapshotId: "snap-m5" },
  ).document;
  assert.equal(blinded.type, undefined);
  assert.equal(blinded.pages.length, 1);
  assert.equal(blinded.flags.neptunium.prop, "condition");

  const lint = lintConvertedCorpus([
    { document: wildMagic },
    { document: dashAction },
    { document: blinded },
  ]);
  assert.equal(lint.errorCount, 0);

  // Linter must catch any leaked virtual Compendium.neptunium.* UUID inside converted documents
  const leakedDoc = structuredClone(blinded);
  leakedDoc.pages[0].text.content = "<p>@UUID[Compendium.neptunium.items.Item.0123456789abcdef]{Bad}</p>";
  const leakedLint = lintConvertedCorpus([{ document: leakedDoc }]);
  assert.ok(leakedLint.errorCount > 0, "Corpus linter must flag leaked Compendium.neptunium.* virtual UUIDs");
});

test("zh-only items, races (with Chinese languages), backgrounds, tables, and journals emit chinese-structured without degradation", () => {
  const zhItem = convertItemRecord(
    rec({
      identity: {
        key: "item|ours|zh:炎阳剑",
        prop: "item",
        subprop: "item",
        source: "OursTest",
        rulesEdition: "2024",
        englishName: null,
        chineseName: "炎阳剑",
        library: "ours",
      },
      pairingStatus: "zh-only",
      english: null,
      chinese: {
        name: "炎阳剑",
        source: "OursTest",
        type: "M|XPHB",
        weaponCategory: "martial",
        dmg1: "1d8",
        dmgType: "S",
        rarity: "rare",
        entries: ["命中时额外造成 1d6 点火焰伤害。"],
      },
      auditNotes: [],
    }),
    { snapshotId: "snap-zh-m5" },
  );
  assert.equal(zhItem.degraded, false);
  assert.equal(zhItem.document.flags.neptunium.automationSource, "chinese-structured");
  assert.deepEqual(zhItem.document.flags.neptunium.degradationReasons, []);

  const zhRace = convertRaceRecord(
    rec({
      identity: {
        key: "race|ours|zh:星界精灵",
        prop: "race",
        subprop: "race",
        source: "OursTest",
        rulesEdition: "2024",
        englishName: null,
        chineseName: "星界精灵",
        library: "ours",
      },
      pairingStatus: "zh-only",
      english: null,
      chinese: {
        name: "星界精灵",
        source: "OursTest",
        size: ["M"],
        speed: 30,
        languageProficiencies: [{ 通用语: true, 精灵语: true }],
        entries: ["你来自星海。"],
      },
      auditNotes: [],
    }),
    { snapshotId: "snap-zh-m5" },
  );
  assert.equal(zhRace.degraded, false);
  assert.equal(zhRace.document.flags.neptunium.automationSource, "chinese-structured");
  assert.deepEqual(zhRace.document.flags.neptunium.degradationReasons, []);
  const zhLangAdv = zhRace.document.system.advancement.find(a => a.title === "语言");
  assert.deepEqual(zhLangAdv.configuration.grants, ["languages:standard:common", "languages:standard:elvish"]);

  const zhBg = convertBackgroundRecord(
    rec({
      identity: {
        key: "background|ours|zh:星海旅者",
        prop: "background",
        source: "OursTest",
        rulesEdition: "2024",
        englishName: null,
        chineseName: "星海旅者",
        library: "ours",
      },
      pairingStatus: "zh-only",
      english: null,
      chinese: {
        name: "星海旅者",
        source: "OursTest",
        skillProficiencies: [{ 奥秘: true, 察觉: true }],
        entries: ["你游历于位面之间。"],
      },
      auditNotes: [],
    }),
    { snapshotId: "snap-zh-m5" },
  );
  assert.equal(zhBg.degraded, false);
  assert.equal(zhBg.document.flags.neptunium.automationSource, "chinese-structured");
  assert.deepEqual(zhBg.document.flags.neptunium.degradationReasons, []);

  const zhTable = convertTableRecord(
    rec({
      identity: {
        key: "table|ours|zh:位面奇遇",
        prop: "table",
        source: "OursTest",
        rulesEdition: "unknown",
        englishName: null,
        chineseName: "位面奇遇",
        library: "ours",
      },
      pairingStatus: "zh-only",
      english: null,
      chinese: {
        name: "位面奇遇",
        source: "OursTest",
        colLabels: ["1d4", "事件"],
        rows: [["1", "遇见星界旅商"], ["2-4", "安全通过"]],
      },
      auditNotes: [],
    }),
    { snapshotId: "snap-zh-m5" },
  );
  assert.equal(zhTable.degraded, false);
  assert.equal(zhTable.document.flags.neptunium.automationSource, "chinese-structured");
  assert.deepEqual(zhTable.document.flags.neptunium.degradationReasons, []);

  const zhJournal = convertJournalRecord(
    rec({
      identity: {
        key: "condition|ours|zh:虚空侵蚀",
        prop: "condition",
        subprop: "condition",
        source: "OursTest",
        rulesEdition: "unknown",
        englishName: null,
        chineseName: "虚空侵蚀",
        library: "ours",
      },
      pairingStatus: "zh-only",
      english: null,
      chinese: { name: "虚空侵蚀", source: "OursTest", entries: ["你在回合结束时受到寒冷。"] },
      auditNotes: [],
    }),
    { snapshotId: "snap-zh-m5" },
  );
  assert.equal(zhJournal.degraded, false);
  assert.equal(zhJournal.document.flags.neptunium.automationSource, "chinese-structured");
  assert.deepEqual(zhJournal.document.flags.neptunium.degradationReasons, []);

  const lint = lintConvertedCorpus([
    { document: zhItem.document },
    { document: zhRace.document },
    { document: zhBg.document },
    { document: zhTable.document },
    { document: zhJournal.document },
  ]);
  assert.equal(lint.errorCount, 0);
});
