import test from "node:test";
import assert from "node:assert/strict";

import {
  convertClassRecord,
  convertFeatureRecord,
  convertSubclassRecord,
} from "../module/scripts/domain/class-converter.mjs";
import { lintConvertedCorpus } from "../tools/lib/corpus-linter.mjs";
import { createSpellImporter } from "../module/scripts/runtime/importer.mjs";

test("M6 class & subclass converter generates complete 2014/2024 1-20 advancements, proficiencies, ScaleValues, and ItemChoices", () => {
  // 1. 2014 Cleric (Subclass Lv 1) & 2014 Wizard (Subclass Lv 2) & 2014 Sorcerer (specific weapons + Metamagic ItemChoice)
  const cleric14 = convertClassRecord(
    {
      identity: {
        key: "class|phb|cleric",
        prop: "class",
        source: "PHB",
        rulesEdition: "2014",
        englishName: "Cleric",
        chineseName: "牧师",
        library: "official",
      },
      pairingStatus: "bilingual",
      english: {
        name: "Cleric",
        source: "PHB",
        hd: { number: 1, faces: 8 },
        proficiency: ["wis", "cha"],
        casterProgression: "full",
        spellcastingAbility: "wis",
        classFeatures: [
          "Spellcasting|Cleric||1",
          { classFeature: "Divine Domain|Cleric||1", gainSubclassFeature: true },
          "Ability Score Improvement|Cleric||4",
          "Ability Score Improvement|Cleric||8",
          "Ability Score Improvement|Cleric||12",
          "Ability Score Improvement|Cleric||16",
          "Ability Score Improvement|Cleric||19",
        ],
      },
      chinese: { name: "牧师", ENG_name: "Cleric", source: "PHB" },
      auditNotes: [],
    },
    { snapshotId: "snap-m6" },
  ).document;
  assert.equal(cleric14.system.advancement.find(a => a.type === "Subclass").level, 1);

  const wizard14 = convertClassRecord(
    {
      identity: {
        key: "class|phb|wizard",
        prop: "class",
        source: "PHB",
        rulesEdition: "2014",
        englishName: "Wizard",
        chineseName: "法师",
        library: "official",
      },
      pairingStatus: "bilingual",
      english: {
        name: "Wizard",
        source: "PHB",
        hd: { number: 1, faces: 6 },
        proficiency: ["int", "wis"],
        casterProgression: "full",
        spellcastingAbility: "int",
        startingProficiencies: {
          weapons: [
            "{@item dagger|phb|daggers}",
            "{@item dart|phb|darts}",
            "{@item sling|phb|slings}",
            "{@item quarterstaff|phb|quarterstaffs}",
            "{@item light crossbow|phb|light crossbows}",
          ],
          skills: [{ choose: { from: ["arcana", "history", "investigation"], count: 2 } }],
        },
        classFeatures: [
          "Spellcasting|Wizard||1",
          { classFeature: "Arcane Tradition|Wizard||2", gainSubclassFeature: true },
          "Ability Score Improvement|Wizard||4",
        ],
      },
      chinese: { name: "法师", ENG_name: "Wizard", source: "PHB" },
      auditNotes: [],
    },
    { snapshotId: "snap-m6" },
  ).document;
  assert.equal(wizard14.system.advancement.find(a => a.type === "Subclass").level, 2);
  const wizProf = wizard14.system.advancement.find(a => a.type === "Trait" && a.title === "Class Proficiencies");
  assert.ok(wizProf.configuration.grants.includes("weapon:sim:dagger"));
  assert.ok(wizProf.configuration.grants.includes("weapon:sim:lightcrossbow"));
  assert.ok(wizProf.configuration.grants.includes("weapon:sim:quarterstaff"));

  // 2. 2024 Fighter (Subclass Lv 3, extra ASI 4/6/8/12/14/16 + Lv 19 Epic Boon, Weapon Mastery -> mastery scale, Second Wind -> second-wind scale)
  const fighter24 = convertClassRecord(
    {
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
        classTableGroups: [
          {
            colLabels: ["Second Wind", "Weapon Mastery"],
            rows: [
              [2, 3], [2, 3], [2, 3], [3, 4], [3, 4],
              [3, 4], [3, 4], [3, 4], [3, 4], [4, 5],
              [4, 5], [4, 5], [4, 5], [4, 5], [4, 5],
              [4, 6], [4, 6], [4, 6], [4, 6], [4, 6],
            ],
          },
        ],
        classFeatures: [
          "Second Wind|Fighter|XPHB|1",
          { classFeature: "Fighter Subclass|Fighter|XPHB|3", gainSubclassFeature: true },
          "Ability Score Improvement|Fighter|XPHB|4",
          "Ability Score Improvement|Fighter|XPHB|6",
          "Ability Score Improvement|Fighter|XPHB|8",
          "Ability Score Improvement|Fighter|XPHB|12",
          "Ability Score Improvement|Fighter|XPHB|14",
          "Ability Score Improvement|Fighter|XPHB|16",
          "Epic Boon|Fighter|XPHB|19",
        ],
      },
      chinese: { name: "战士", ENG_name: "Fighter", source: "XPHB" },
      auditNotes: [],
    },
    {
      snapshotId: "snap-m6",
      resolveFeatureUuid: ({ name }) =>
        name === "Second Wind"
          ? "Item.secWindFeat00001"
          : "Compendium.neptunium.features.Item.0123456789abcdef", // MUST be rejected!
    },
  ).document;
  const asiLevels = fighter24.system.advancement
    .filter(a => a.type === "AbilityScoreImprovement")
    .map(a => ({ lv: a.level, title: a.title }));
  assert.deepEqual(asiLevels, [
    { lv: 4, title: "Ability Score Improvement" },
    { lv: 6, title: "Ability Score Improvement" },
    { lv: 8, title: "Ability Score Improvement" },
    { lv: 12, title: "Ability Score Improvement" },
    { lv: 14, title: "Ability Score Improvement" },
    { lv: 16, title: "Ability Score Improvement" },
    { lv: 19, title: "Epic Boon" },
  ]);
  const scaleIds = fighter24.system.advancement
    .filter(a => a.type === "ScaleValue")
    .map(a => a.configuration.identifier);
  assert.ok(scaleIds.includes("second-wind"));
  assert.ok(scaleIds.includes("mastery"));
  const serializedFighter = JSON.stringify(fighter24);
  assert.ok(!serializedFighter.includes("Compendium.neptunium."), "Virtual UUID must never enter class advancements");

  // 3. 2024 Bard toolProficiencies + Bardic Die -> inspiration scale + Rogue extra ASI Lv 10 + Sorcerer Metamagic delta ItemChoice
  const bard24 = convertClassRecord(
    {
      identity: {
        key: "class|xphb|bard",
        prop: "class",
        source: "XPHB",
        rulesEdition: "2024",
        englishName: "Bard",
        chineseName: "吟游诗人",
        library: "official",
      },
      pairingStatus: "bilingual",
      english: {
        name: "Bard",
        source: "XPHB",
        hd: { number: 1, faces: 8 },
        proficiency: ["dex", "cha"],
        startingProficiencies: {
          armor: ["light"],
          weapons: ["simple"],
          toolProficiencies: [{ anyMusicalInstrument: 3 }],
          skills: [{ any: 3 }],
        },
        classTableGroups: [
          {
            colLabels: ["Bardic Die"],
            rows: [
              ["1d6"], ["1d6"], ["1d6"], ["1d6"], ["1d8"],
              ["1d8"], ["1d8"], ["1d8"], ["1d8"], ["1d10"],
              ["1d10"], ["1d10"], ["1d10"], ["1d10"], ["1d12"],
            ],
          },
        ],
        optionalfeatureProgression: [
          { name: "Metamagic", featureType: ["MM"], progression: { "2": 2, "10": 4, "17": 6 } },
        ],
        classFeatures: [
          { classFeature: "Bard Subclass|Bard|XPHB|3", gainSubclassFeature: true },
          "Ability Score Improvement|Bard|XPHB|4",
          "Epic Boon|Bard|XPHB|19",
        ],
      },
      chinese: { name: "吟游诗人", ENG_name: "Bard", source: "XPHB" },
      auditNotes: [],
    },
    { snapshotId: "snap-m6" },
  ).document;
  const bardProf = bard24.system.advancement.find(a => a.type === "Trait" && a.title === "Class Proficiencies");
  assert.ok(bardProf.configuration.choices.some(c => c.count === 3 && c.pool.includes("tool:music:*")));
  const bardScale = bard24.system.advancement.find(a => a.type === "ScaleValue");
  assert.equal(bardScale.configuration.identifier, "inspiration");
  const mmChoice = bard24.system.advancement.find(a => a.type === "ItemChoice");
  assert.equal(mmChoice.configuration.restriction.subtype, "metamagic");
  assert.deepEqual(mmChoice.configuration.choices, {
    "2": { count: 2, replacement: false },
    "10": { count: 2, replacement: false },
    "17": { count: 2, replacement: false },
  });

  // 4. Subclass with subclassTableGroups ScaleValue + optionalfeatureProgression ItemChoice + optionalfeature subtype mapping
  const bm = convertSubclassRecord(
    {
      identity: {
        key: "subclass|phb|fighter:phb|battle master",
        prop: "subclass",
        source: "PHB",
        rulesEdition: "2014",
        englishName: "Battle Master",
        chineseName: "战斗大师",
        library: "official",
        qualifier: "fighter:phb",
      },
      pairingStatus: "bilingual",
      english: {
        name: "Battle Master",
        shortName: "Battle Master",
        source: "PHB",
        className: "Fighter",
        classSource: "PHB",
        subclassTableGroups: [
          {
            colLabels: ["Superiority"],
            rows: [
              ["—"], ["—"], ["1d8"], ["1d8"], ["1d8"], ["1d8"], ["1d8"], ["1d8"], ["1d8"], ["1d10"],
            ],
          },
        ],
        optionalfeatureProgression: [
          { name: "Maneuvers", featureType: ["MV:B"], progression: { "3": 3, "7": 5, "10": 7, "15": 9 } },
        ],
        subclassFeatures: ["Combat Superiority|Fighter|PHB|Battle Master|PHB|3"],
      },
      chinese: { name: "战斗大师", ENG_name: "Battle Master", source: "PHB", className: "战士" },
      auditNotes: [],
    },
    { snapshotId: "snap-m6", resolveFeatureUuid: () => "Item.bmCombatSup00001" },
  ).document;
  assert.ok(bm.system.advancement.some(a => a.type === "ScaleValue" && a.configuration.identifier === "superiority"));
  const mvChoice = bm.system.advancement.find(a => a.type === "ItemChoice");
  assert.equal(mvChoice.configuration.restriction.subtype, "maneuver");
  assert.deepEqual(mvChoice.configuration.choices["3"], { count: 3, replacement: false });
  assert.deepEqual(mvChoice.configuration.choices["7"], { count: 2, replacement: false });

  const invocation = convertFeatureRecord(
    {
      identity: {
        key: "optionalfeature|xphb|agonizing blast",
        prop: "optionalfeature",
        source: "XPHB",
        rulesEdition: "2024",
        englishName: "Agonizing Blast",
        chineseName: "苦痛魔爆",
        library: "official",
      },
      pairingStatus: "bilingual",
      english: { name: "Agonizing Blast", source: "XPHB", featureType: ["EI"], entries: ["Add your Charisma modifier to the damage."] },
      chinese: { name: "苦痛魔爆", ENG_name: "Agonizing Blast", source: "XPHB", entries: ["将你的魅力调整值加到伤害上。"] },
      auditNotes: [],
    },
    { snapshotId: "snap-m6" },
  ).document;
  assert.deepEqual(invocation.system.type, { value: "class", subtype: "eldritchInvocation" });

  // 5. Rule 11 check: classFeature never emits cast activity even if sideData asks for one
  const featureWithCast = convertFeatureRecord(
    {
      identity: {
        key: "classFeature|hb|chronomancer:hb@1|time slip",
        prop: "classFeature",
        source: "HB",
        rulesEdition: "2024",
        englishName: "Time Slip",
        chineseName: "时间滑步",
        library: "ours",
        qualifier: "chronomancer:hb@1",
      },
      pairingStatus: "bilingual",
      english: { name: "Time Slip", source: "HB", className: "Chronomancer", level: 1, entries: ["Step through time."] },
      chinese: { name: "时间滑步", ENG_name: "Time Slip", source: "HB", entries: ["穿越时间。"] },
      sideData: {
        name: "Time Slip",
        source: "HB",
        activities: [
          { type: "cast", name: "Cast Misty Step", spell: { uuid: "Compendium.dnd5e.spells24.Item.phbsplMistyStep0" } },
        ],
      },
      auditNotes: [],
    },
    { snapshotId: "snap-m6" },
  ).document;
  assert.ok(
    Object.values(featureWithCast.system.activities).every(a => a.type !== "cast"),
    "Rule 11: classFeature must never retain cast activities",
  );

  const lint = lintConvertedCorpus([
    { document: cleric14 },
    { document: wizard14 },
    { document: fighter24 },
    { document: bard24 },
    { document: bm },
    { document: invocation },
    { document: featureWithCast },
  ]);
  assert.equal(lint.errorCount, 0);
});

test("M6 importer resolves official SRD classes/spells first with strict edition isolation and idempotently materializes homebrew dependencies into managed World Folders", async () => {
  // Mock official 2024 packs (classes24 + spells24 + feats24)
  const officialPacks = [
    {
      collection: "dnd5e.classes24",
      documentName: "Item",
      locked: true,
      async getIndex() {
        return new Map([
          ["phbclsFighter000", { _id: "phbclsFighter000", uuid: "Compendium.dnd5e.classes24.Item.phbclsFighter000", name: "Fighter", type: "class", system: { identifier: "fighter" } }],
        ]);
      },
      async getDocument(id) {
        if (id !== "phbclsFighter000") return null;
        return {
          uuid: "Compendium.dnd5e.classes24.Item.phbclsFighter000",
          name: "Fighter",
          img: "icons/skills/melee/weapons-crossed-swords-yellow.webp",
          system: {
            advancement: [
              { _id: "srdAdv0000000001", type: "HitPoints", level: 0, configuration: {} },
              {
                _id: "srdAdv0000000002",
                type: "ItemGrant",
                level: 1,
                title: "Features",
                configuration: { items: [{ uuid: "Compendium.dnd5e.classes24.Item.phbftSecondWind0", optional: false }] },
              },
            ],
          },
          effects: [],
        };
      },
    },
    {
      collection: "dnd5e.spells24",
      documentName: "Item",
      locked: true,
      async getIndex() {
        return new Map([
          ["phbsplFireball00", { _id: "phbsplFireball00", uuid: "Compendium.dnd5e.spells24.Item.phbsplFireball00", name: "火球术", type: "spell", flags: { babele: { originalName: "Fireball" } } }],
        ]);
      },
      async getDocument() { return null; },
    },
    {
      collection: "dnd5e.feats24",
      documentName: "Item",
      locked: true,
      async getIndex() {
        return new Map([
          ["phbftAlert000000", { _id: "phbftAlert000000", uuid: "Compendium.dnd5e.feats24.Item.phbftAlert000000", name: "Alert", type: "feat" }],
        ]);
      },
      async getDocument() { return null; },
    },
  ];

  // Snapshot records:
  // 1) Official 2024 Fighter (reuses official SRD pack -> 0 World Item materializations)
  // 2) Official 2014 Fighter (strict edition isolation -> must NOT touch classes24!)
  // 3) Homebrew ("ours") 2024 Chronomancer class + custom classFeature + custom subclass + custom spell + SRD Fireball spell
  const recordsByType = {
    class: {
      "class|xphb|fighter": {
        identity: { key: "class|xphb|fighter", prop: "class", source: "XPHB", rulesEdition: "2024", englishName: "Fighter", chineseName: "战士", library: "official" },
        pairingStatus: "bilingual",
        english: { name: "Fighter", source: "XPHB", hd: { number: 1, faces: 10 }, classFeatures: ["Second Wind|Fighter|XPHB|1"] },
        chinese: { name: "战士", ENG_name: "Fighter", source: "XPHB", entries: ["2024 中文战士描述。"] },
        auditNotes: [],
      },
      "class|phb|fighter": {
        identity: { key: "class|phb|fighter", prop: "class", source: "PHB", rulesEdition: "2014", englishName: "Fighter", chineseName: "战士", library: "official" },
        pairingStatus: "bilingual",
        english: { name: "Fighter", source: "PHB", hd: { number: 1, faces: 10 }, classFeatures: ["Second Wind|Fighter|PHB|1"] },
        chinese: { name: "战士", ENG_name: "Fighter", source: "PHB", entries: ["2014 中文战士描述。"] },
        auditNotes: [],
      },
      "class|ours|chronomancer": {
        identity: { key: "class|ours|chronomancer", prop: "class", source: "OURS", rulesEdition: "2024", englishName: "Chronomancer", chineseName: "时魔法师", library: "ours" },
        pairingStatus: "bilingual",
        english: {
          name: "Chronomancer",
          source: "OURS",
          hd: { number: 1, faces: 6 },
          proficiency: ["int", "wis"],
          casterProgression: "full",
          spellcastingAbility: "int",
          classFeatures: [
            "Chronal Shift|Chronomancer|OURS|1",
            { classFeature: "Chronomancer Subclass|Chronomancer|OURS|3", gainSubclassFeature: true },
            "Ability Score Improvement|Chronomancer|OURS|4",
            "Epic Boon|Chronomancer|OURS|19",
          ],
          additionalSpells: [
            { prepared: { "1": ["fireball|xphb", "chrono bolt|ours"] } },
          ],
        },
        chinese: { name: "时魔法师", ENG_name: "Chronomancer", source: "OURS", entries: ["掌控时间流转的原创职业。"] },
        auditNotes: [],
      },
    },
    classFeature: {
      "classFeature|ours|chronomancer:ours@1|chronal shift": {
        identity: { key: "classFeature|ours|chronomancer:ours@1|chronal shift", prop: "classFeature", source: "OURS", rulesEdition: "2024", englishName: "Chronal Shift", chineseName: "时序偏移", library: "ours", qualifier: "chronomancer:ours@1" },
        pairingStatus: "bilingual",
        english: { name: "Chronal Shift", source: "OURS", className: "Chronomancer", classSource: "OURS", level: 1, entries: ["Force a reroll once per long rest."] },
        chinese: { name: "时序偏移", ENG_name: "Chronal Shift", source: "OURS", className: "时魔法师", level: 1, entries: ["迫使目标重掷一次。"] },
        auditNotes: [],
      },
    },
    background: {
      "background|ours|timekeeper": {
        identity: { key: "background|ours|timekeeper", prop: "background", source: "OURS", rulesEdition: "2024", englishName: "Timekeeper", chineseName: "守时者", library: "ours" },
        pairingStatus: "bilingual",
        english: {
          name: "Timekeeper",
          source: "OURS",
          feats: [{ "alert|xphb": true }, { "temporal insight|ours": true }],
          skillProficiencies: [{ arcana: true, history: true }],
          entries: ["You kept the great clocks running."],
        },
        chinese: { name: "守时者", ENG_name: "Timekeeper", source: "OURS", entries: ["你守护着巨钟运转。"] },
        auditNotes: [],
      },
    },
    feat: {
      "feat|ours|temporal insight": {
        identity: { key: "feat|ours|temporal insight", prop: "feat", source: "OURS", rulesEdition: "2024", englishName: "Temporal Insight", chineseName: "时间洞察", library: "ours" },
        pairingStatus: "bilingual",
        english: { name: "Temporal Insight", source: "OURS", category: "O", entries: ["Glimpse a second ahead."] },
        chinese: { name: "时间洞察", ENG_name: "Temporal Insight", source: "OURS", entries: ["预见下一秒的未来。"] },
        auditNotes: [],
      },
    },
    spell: {
      "spell|ours|chrono bolt": {
        identity: { key: "spell|ours|chrono bolt", prop: "spell", source: "OURS", rulesEdition: "2024", englishName: "Chrono Bolt", chineseName: "时流箭", library: "ours" },
        pairingStatus: "bilingual",
        english: {
          name: "Chrono Bolt",
          source: "OURS",
          level: 1,
          school: "T",
          time: [{ number: 1, unit: "action" }],
          range: { type: "point", distance: { type: "feet", amount: 60 } },
          components: { v: true, s: true },
          duration: [{ type: "instant" }],
          entries: ["Deal {@damage 2d6} force damage."],
        },
        chinese: { name: "时流箭", ENG_name: "Chrono Bolt", source: "OURS", entries: ["造成 {@damage 2d6} 点力场伤害。"] },
        auditNotes: [],
      },
    },
  };

  const worldItems = [];
  const worldFolders = [];
  let itemSeq = 0;
  let folderSeq = 0;

  const importer = createSpellImporter({
    snapshotClient: /** @type {any} */ ({
      async fetchEntityIndex(_store, _snap, prop) {
        return Object.values(recordsByType[prop] ?? {}).map(r => ({
          key: r.identity.key,
          prop: r.identity.prop,
          bucket: "00",
          source: r.identity.source,
          rulesEdition: r.identity.rulesEdition,
          library: r.identity.library,
          pairingStatus: r.pairingStatus,
          englishName: r.identity.englishName,
          chineseName: r.identity.chineseName,
          className: r.english?.className ?? null,
          level: r.english?.level ?? null,
          hasSideData: false,
        }));
      },
      async fetchEntityRecord(_store, _snap, prop, key) {
        return recordsByType[prop]?.[key] ?? null;
      },
      async fetchSpellIndex() {
        return [
          {
            key: "spell|ours|chrono bolt",
            bucket: "00",
            source: "OURS",
            rulesEdition: "2024",
            library: "ours",
            pairingStatus: "bilingual",
            englishName: "Chrono Bolt",
            chineseName: "时流箭",
            level: 1,
            school: "T",
            ritual: false,
            concentration: false,
            hasSideData: false,
          },
        ];
      },
      async fetchSpellRecord(_store, _snap, key) {
        return recordsByType.spell[key] ?? null;
      },
    }),
    getSettings: () => ({
      activeSnapshotId: "snap-m6",
      snapshotStorePath: "neptunium-snapshots",
      defaultNameMode: "zh",
      defaultDescriptionLanguage: "zh",
      localMechanicsReuseMode: "all",
    }),
    getPacks: () => officialPacks,
    getItems: () => worldItems,
    getFolders: () => worldFolders,
    getUser: () => ({ id: "gm1", isGM: true }),
    canCreateWorldItem: () => true,
    createFolder: async data => {
      folderSeq += 1;
      const folder = { id: `fld${String(folderSeq).padStart(13, "0")}`, ...data };
      worldFolders.push(folder);
      return folder;
    },
    createItem: async data => {
      itemSeq += 1;
      const id = `npItem${String(itemSeq).padStart(10, "0")}`;
      const doc = { id, _id: id, uuid: `Item.${id}`, ...data };
      worldItems.push(doc);
      return doc;
    },
    localize: k => k,
  });

  // 1. Official 2024 Fighter reuses official SRD Advancement & icon, creating 0 World Items on preview AND 0 extra dependency Items on import
  const fighter24Import = /** @type {any} */ (await importer.importEntityByKey("class", "class|xphb|fighter", "world"));
  assert.equal(fighter24Import.name, "战士");
  assert.equal(fighter24Import.flags.neptunium.srdSourceUuid, "Compendium.dnd5e.classes24.Item.phbclsFighter000");
  assert.equal(fighter24Import.system.advancement[1].configuration.items[0].uuid, "Compendium.dnd5e.classes24.Item.phbftSecondWind0");
  assert.equal(worldItems.length, 1, "SRD class import must not materialize unnecessary dependency World Items");
  assert.equal(worldFolders.length, 0);

  // 2. Official 2014 Fighter must NOT reuse 2024 classes24 pack (strict edition isolation)
  const fighter14Preview = await importer.prepareEntityDocument("class", recordsByType.class["class|phb|fighter"], {
    snapshotId: "snap-m6",
    materializeDependencies: false,
  });
  assert.equal(fighter14Preview.srdReused, false);
  assert.equal(fighter14Preview.srdSourceUuid, null);

  // 3. Previewing homebrew Chronomancer creates ZERO World Items & ZERO Folders
  const chronoPreview = await importer.prepareEntityDocument("class", recordsByType.class["class|ours|chronomancer"], {
    snapshotId: "snap-m6",
    materializeDependencies: false,
  });
  assert.equal(worldItems.length, 1);
  assert.equal(worldFolders.length, 0);
  // SRD Fireball spell UUID is STILL resolved even on preview (zero writes!)
  const previewSpellGrant = chronoPreview.document.system.advancement.find(a => a.type === "ItemGrant" && a.title === "Spells");
  assert.ok(previewSpellGrant.configuration.items.some(i => i.uuid === "Compendium.dnd5e.spells24.Item.phbsplFireball00"));

  // 4. Importing homebrew Chronomancer materializes Chronal Shift (Features folder) + Chrono Bolt (Spells folder),
  // binds SRD Fireball + persisted Item.<id> UUIDs, and NEVER leaks Compendium.neptunium.* or @spell[...]
  const chronoImport1 = /** @type {any} */ (await importer.importEntityByKey("class", "class|ours|chronomancer", "world"));
  assert.equal(worldFolders.length, 2, "Should create managed Features and Spells folders");
  const featFolder = worldFolders.find(f => f.flags?.neptunium?.managedFolder === "neptunium-features");
  const spellFolder = worldFolders.find(f => f.flags?.neptunium?.managedFolder === "neptunium-spells");
  assert.ok(featFolder && spellFolder);

  const createdFeature = worldItems.find(it => it.flags?.neptunium?.key === "classFeature|ours|chronomancer:ours@1|chronal shift");
  const createdSpell = worldItems.find(it => it.flags?.neptunium?.key === "spell|ours|chrono bolt");
  assert.ok(createdFeature, "Missing homebrew classFeature must be materialized into World Items");
  assert.equal(createdFeature.folder, featFolder.id);
  assert.ok(createdSpell, "Missing homebrew spell must be materialized into World Items");
  assert.equal(createdSpell.folder, spellFolder.id);

  const lv1Grant = chronoImport1.system.advancement.find(a => a.type === "ItemGrant" && a.level === 1 && a.title === "Class Features");
  assert.deepEqual(lv1Grant.configuration.items, [{ uuid: createdFeature.uuid, optional: false }]);
  const spGrant = chronoImport1.system.advancement.find(a => a.type === "ItemGrant" && a.title === "Spells");
  const grantedSpellUuids = spGrant.configuration.items.map(i => i.uuid);
  assert.ok(grantedSpellUuids.includes("Compendium.dnd5e.spells24.Item.phbsplFireball00"), "Official SRD spell must bind real Compendium UUID");
  assert.ok(grantedSpellUuids.includes(createdSpell.uuid), "Custom spell must bind real persisted World Item UUID");

  // 5. Re-importing Chronomancer reuses existing materialized dependencies with ZERO duplicate Features/Spells/Folders!
  const itemsBeforeReimport = worldItems.length;
  const chronoImport2 = /** @type {any} */ (await importer.importEntityByKey("class", "class|ours|chronomancer", "world"));
  assert.equal(worldFolders.length, 2, "Re-import must reuse existing managed folders");
  assert.equal(worldItems.length, itemsBeforeReimport + 1, "Re-import must create only the parent class, reusing all materialized dependencies");
  const lv1Grant2 = chronoImport2.system.advancement.find(a => a.type === "ItemGrant" && a.level === 1 && a.title === "Class Features");
  assert.deepEqual(lv1Grant2.configuration.items, [{ uuid: createdFeature.uuid, optional: false }]);

  // 6. Importing 2024 Homebrew Background binds SRD Alert + materializes custom Origin Feat Temporal Insight
  const bgImport = /** @type {any} */ (await importer.importEntityByKey("background", "background|ours|timekeeper", "world"));
  const originFeatGrant = bgImport.system.advancement.find(a => a.type === "ItemGrant" && a.title === "Origin Feat");
  const createdFeat = worldItems.find(it => it.flags?.neptunium?.key === "feat|ours|temporal insight");
  assert.ok(createdFeat);
  assert.equal(createdFeat.folder, featFolder.id);
  const bgFeatUuids = originFeatGrant.configuration.items.map(i => i.uuid);
  assert.ok(bgFeatUuids.includes("Compendium.dnd5e.feats24.Item.phbftAlert000000"));
  assert.ok(bgFeatUuids.includes(createdFeat.uuid));

  // 7. Global zero-fake-UUID assertion across every created World Item
  const allSerialized = JSON.stringify(worldItems);
  assert.ok(!allSerialized.includes("Compendium.neptunium."), "No persisted World Item may contain Compendium.neptunium.*");
  assert.ok(!allSerialized.includes("@spell["), "No persisted World Item may contain @spell[...] pseudo-UUIDs");

  const lint = lintConvertedCorpus(worldItems.map(doc => ({ document: doc })));
  assert.equal(lint.errorCount, 0);
});

test("M6 regressions: AdvancementCollection SRD detection, zh-only class/subclass identifier parity, and third-party/cross-class SRD isolation", async () => {
  // 1. Pure-Chinese (zh-only) class & subclass share identical classIdentifier
  const vampireClass = convertClassRecord(
    {
      identity: {
        key: "class|oursvtmbb|zh:血族",
        prop: "class",
        source: "OURSVTMBB",
        rulesEdition: "2014",
        englishName: null,
        chineseName: "血族",
        library: "ours",
      },
      pairingStatus: "zh-only",
      english: null,
      chinese: {
        name: "血族",
        source: "OURSVTMBB",
        hd: { number: 1, faces: 8 },
        classFeatures: [{ classFeature: "血族氏族|血族|OURSVTMBB|1", gainSubclassFeature: true }],
      },
      auditNotes: [],
    },
    { snapshotId: "snap-m6-reg" },
  ).document;

  const gangrelSub = convertSubclassRecord(
    {
      identity: {
        key: "subclass|oursvtmbb|血族:oursvtmbb|zh:冈格罗",
        prop: "subclass",
        source: "OURSVTMBB",
        rulesEdition: "2014",
        englishName: null,
        chineseName: "冈格罗",
        library: "ours",
        qualifier: "血族:oursvtmbb",
      },
      pairingStatus: "zh-only",
      english: null,
      chinese: {
        name: "冈格罗",
        shortName: "冈格罗",
        source: "OURSVTMBB",
        className: "血族",
        classSource: "OURSVTMBB",
        subclassFeatures: [],
      },
      auditNotes: [],
    },
    { snapshotId: "snap-m6-reg" },
  ).document;

  assert.match(vampireClass.system.identifier, /^class-[0-9a-f]{8}$/);
  assert.equal(
    gangrelSub.system.classIdentifier,
    vampireClass.system.identifier,
    "zh-only subclass.system.classIdentifier must equal parent class.system.identifier",
  );

  // 2. Foundry V13 / dnd5e 5.3.3 AdvancementCollection (Map subclass) is detected as non-empty -> 0 orphaned World Items
  class FakeAdvancementCollection extends Map {
    toObject() {
      return [...this.values()];
    }
  }
  const clericSrdAdv = new FakeAdvancementCollection([
    ["srdHp00000000001", { _id: "srdHp00000000001", type: "HitPoints", level: 0, configuration: {} }],
    [
      "srdGr00000000002",
      {
        _id: "srdGr00000000002",
        type: "ItemGrant",
        level: 2,
        title: "Features",
        configuration: { items: [{ uuid: "Compendium.dnd5e.classfeatures.Item.srdChannelDiv001", optional: false }] },
      },
    ],
  ]);
  assert.equal(Array.isArray(clericSrdAdv), false);
  assert.equal(Object.keys(clericSrdAdv).length, 0);
  assert.equal(clericSrdAdv.size, 2);

  const officialPacks = [
    {
      collection: "dnd5e.classes",
      documentName: "Item",
      locked: true,
      async getIndex() {
        return new Map([
          ["srdCleric0000001", { _id: "srdCleric0000001", uuid: "Compendium.dnd5e.classes.Item.srdCleric0000001", name: "Cleric", type: "class", system: { identifier: "cleric" } }],
        ]);
      },
      async getDocument(id) {
        if (id !== "srdCleric0000001") return null;
        return {
          uuid: "Compendium.dnd5e.classes.Item.srdCleric0000001",
          name: "Cleric",
          img: "icons/magic/holy/chalice-glowing-gold.webp",
          system: { advancement: clericSrdAdv },
          effects: [],
        };
      },
    },
    {
      collection: "dnd5e.classfeatures",
      documentName: "Item",
      locked: true,
      async getIndex() {
        return new Map([
          [
            "Ho7dVxBlOYFlfBHk",
            {
              _id: "Ho7dVxBlOYFlfBHk",
              uuid: "Compendium.dnd5e.classfeatures.Item.Ho7dVxBlOYFlfBHk",
              name: "Fighting Style",
              type: "feat",
              system: { identifier: "fighting-style", requirements: "Paladin 2" },
            },
          ],
          [
            "srdExtraAtkFtr01",
            {
              _id: "srdExtraAtkFtr01",
              uuid: "Compendium.dnd5e.classfeatures.Item.srdExtraAtkFtr01",
              name: "Extra Attack",
              type: "feat",
              system: { identifier: "extra-attack", requirements: "Fighter 5" },
            },
          ],
        ]);
      },
      async getDocument(id) {
        if (id === "Ho7dVxBlOYFlfBHk") {
          return {
            uuid: "Compendium.dnd5e.classfeatures.Item.Ho7dVxBlOYFlfBHk",
            name: "Fighting Style",
            img: "icons/skills/melee/sword-shield-stylized-white.webp",
            system: { requirements: "Paladin 2" },
          };
        }
        return null;
      },
    },
    {
      collection: "dnd5e.items",
      documentName: "Item",
      locked: true,
      async getIndex() {
        return new Map([
          ["srdLongsword0001", { _id: "srdLongsword0001", uuid: "Compendium.dnd5e.items.Item.srdLongsword0001", name: "Longsword", type: "weapon" }],
        ]);
      },
      async getDocument(id) {
        if (id !== "srdLongsword0001") return null;
        return {
          uuid: "Compendium.dnd5e.items.Item.srdLongsword0001",
          name: "Longsword",
          img: "icons/weapons/swords/sword-broad-steel.webp",
          system: { activities: { srdAtk0000000001: { _id: "srdAtk0000000001", type: "attack" } } },
        };
      },
    },
  ];

  const recordsByType = {
    class: {
      "class|phb|cleric": {
        identity: { key: "class|phb|cleric", prop: "class", source: "PHB", rulesEdition: "2014", englishName: "Cleric", chineseName: "牧师", library: "official" },
        pairingStatus: "bilingual",
        english: { name: "Cleric", source: "PHB", hd: { number: 1, faces: 8 }, classFeatures: ["Harness Divine Power|Cleric|PHB|2"] },
        chinese: { name: "牧师", ENG_name: "Cleric", source: "PHB" },
        auditNotes: [],
      },
      "class|bh2022|blood hunter": {
        identity: { key: "class|bh2022|blood hunter", prop: "class", source: "BH2022", rulesEdition: "2014", englishName: "Blood Hunter", chineseName: "血猎人", library: "third-party" },
        pairingStatus: "bilingual",
        english: {
          name: "Blood Hunter",
          source: "BH2022",
          hd: { number: 1, faces: 10 },
          classFeatures: [
            "Fighting Style|Blood Hunter|BH2022|2",
            "Extra Attack|Blood Hunter|BH2022|5",
          ],
        },
        chinese: { name: "血猎人", ENG_name: "Blood Hunter", source: "BH2022" },
        auditNotes: [],
      },
    },
    classFeature: {
      "classFeature|phb|cleric:phb@2|harness divine power": {
        identity: { key: "classFeature|phb|cleric:phb@2|harness divine power", prop: "classFeature", source: "PHB", rulesEdition: "2014", englishName: "Harness Divine Power", chineseName: "神力掌控", library: "official", qualifier: "cleric:phb@2" },
        pairingStatus: "bilingual",
        english: { name: "Harness Divine Power", source: "PHB", className: "Cleric", level: 2, entries: ["Regain a spell slot."] },
        chinese: { name: "神力掌控", ENG_name: "Harness Divine Power", source: "PHB", className: "牧师", level: 2 },
        auditNotes: [],
      },
      "classFeature|bh2022|blood hunter:bh2022@2|fighting style": {
        identity: { key: "classFeature|bh2022|blood hunter:bh2022@2|fighting style", prop: "classFeature", source: "BH2022", rulesEdition: "2014", englishName: "Fighting Style", chineseName: "战斗风格", library: "third-party", qualifier: "blood hunter:bh2022@2" },
        pairingStatus: "bilingual",
        english: { name: "Fighting Style", source: "BH2022", className: "Blood Hunter", level: 2, entries: ["Adopt a Blood Hunter fighting style."] },
        chinese: { name: "战斗风格", ENG_name: "Fighting Style", source: "BH2022", className: "血猎人", level: 2 },
        auditNotes: [],
      },
      "classFeature|bh2022|blood hunter:bh2022@5|extra attack": {
        identity: { key: "classFeature|bh2022|blood hunter:bh2022@5|extra attack", prop: "classFeature", source: "BH2022", rulesEdition: "2014", englishName: "Extra Attack", chineseName: "额外攻击", library: "third-party", qualifier: "blood hunter:bh2022@5" },
        pairingStatus: "bilingual",
        english: { name: "Extra Attack", source: "BH2022", className: "Blood Hunter", level: 5, entries: ["Attack twice."] },
        chinese: { name: "额外攻击", ENG_name: "Extra Attack", source: "BH2022", className: "血猎人", level: 5 },
        auditNotes: [],
      },
    },
    item: {
      "item|hb|longsword": {
        identity: { key: "item|hb|longsword", prop: "item", source: "HB", rulesEdition: "2014", englishName: "Longsword", chineseName: "自制长剑", library: "third-party" },
        pairingStatus: "bilingual",
        english: { name: "Longsword", source: "HB", type: "M", weaponCategory: "martial", dmg1: "2d6", dmgType: "S" },
        chinese: { name: "自制长剑", ENG_name: "Longsword", source: "HB" },
        auditNotes: [],
      },
    },
  };

  const worldItems = [];
  const worldFolders = [];
  let seq = 0;

  const importer = createSpellImporter({
    snapshotClient: /** @type {any} */ ({
      async fetchEntityIndex(_store, _snap, prop) {
        return Object.values(recordsByType[prop] ?? {}).map(r => ({
          key: r.identity.key,
          prop: r.identity.prop,
          bucket: "00",
          source: r.identity.source,
          rulesEdition: r.identity.rulesEdition,
          library: r.identity.library,
          pairingStatus: r.pairingStatus,
          englishName: r.identity.englishName,
          chineseName: r.identity.chineseName,
          qualifier: r.identity.qualifier ?? null,
          className: r.english?.className ?? null,
          level: r.english?.level ?? null,
          hasSideData: false,
        }));
      },
      async fetchEntityRecord(_store, _snap, prop, key) {
        return recordsByType[prop]?.[key] ?? null;
      },
      async fetchSpellIndex() { return []; },
      async fetchSpellRecord() { return null; },
    }),
    getSettings: () => ({
      activeSnapshotId: "snap-m6-reg",
      snapshotStorePath: "neptunium-snapshots",
      defaultNameMode: "zh",
      defaultDescriptionLanguage: "zh",
      localMechanicsReuseMode: "all",
    }),
    getPacks: () => officialPacks,
    getItems: () => worldItems,
    getFolders: () => worldFolders,
    getUser: () => ({ id: "gm1", isGM: true }),
    canCreateWorldItem: () => true,
    createFolder: async data => {
      const f = { id: "fldReg0000000001", ...data };
      worldFolders.push(f);
      return f;
    },
    createItem: async data => {
      seq += 1;
      const id = `regItm${String(seq).padStart(10, "0")}`;
      const doc = { id, _id: id, uuid: `Item.${id}`, ...data };
      worldItems.push(doc);
      return doc;
    },
    localize: k => k,
  });

  // A. Official Cleric with Map-based AdvancementCollection creates 0 orphaned World Feature Items
  const clericImport = /** @type {any} */ (await importer.importEntityByKey("class", "class|phb|cleric", "world"));
  assert.equal(clericImport.flags.neptunium.srdSourceUuid, "Compendium.dnd5e.classes.Item.srdCleric0000001");
  assert.equal(worldItems.length, 1, "AdvancementCollection SRD class must create 0 orphaned World feature items");
  assert.equal(worldFolders.length, 0);

  // The same SRD member is present but its advancement is explicitly excluded:
  // the base grant needs a real UUID, and only the import may materialize it.
  const keepGrants = { ...recordsByType.class["class|phb|cleric"], sideData: { ignoreSrdAdvancement: true } };
  const grantPreview = await importer.prepareEntityDocument("class", keepGrants);
  assert.equal(worldItems.length, 1);
  assert.equal(grantPreview.provenance.mechanics.reusedAdvancement, undefined);
  assert.equal(grantPreview.provenance.visual.uuid, clericImport.flags.neptunium.srdSourceUuid);
  const bound = await importer.prepareEntityDocument("class", keepGrants, { materializeDependencies: true });
  const feature = worldItems.find(item => item.flags.neptunium.englishName === "Harness Divine Power");
  assert.ok(feature?.uuid);
  assert.equal(worldItems.length, 2);
  assert.equal(bound.document.flags.neptunium.srdSourceUuid, null);
  assert.deepEqual(bound.document.system.advancement.find(a => a.type === "ItemGrant").configuration.items, [
    { uuid: feature.uuid, optional: false },
  ]);

  // B. Third-party Blood Hunter materializes its own Fighting Style & Extra Attack, NEVER hijacked by Paladin 2 / Fighter 5 SRD
  const bhImport = /** @type {any} */ (await importer.importEntityByKey("class", "class|bh2022|blood hunter", "world"));
  const bhFs = worldItems.find(it => it.flags?.neptunium?.key === "classFeature|bh2022|blood hunter:bh2022@2|fighting style");
  const bhEa = worldItems.find(it => it.flags?.neptunium?.key === "classFeature|bh2022|blood hunter:bh2022@5|extra attack");
  assert.ok(bhFs, "Third-party Blood Hunter Fighting Style must materialize as its own World Item");
  assert.ok(bhEa, "Third-party Blood Hunter Extra Attack must materialize as its own World Item");
  assert.equal(bhFs.flags.neptunium.srdSourceUuid, null, "Third-party classFeature must never reuse official SRD");
  assert.equal(bhEa.flags.neptunium.srdSourceUuid, null, "Third-party classFeature must never reuse official SRD");
  const bhLv2Grant = bhImport.system.advancement.find(a => a.type === "ItemGrant" && a.level === 2);
  const bhLv5Grant = bhImport.system.advancement.find(a => a.type === "ItemGrant" && a.level === 5);
  assert.deepEqual(bhLv2Grant.configuration.items, [{ uuid: bhFs.uuid, optional: false }]);
  assert.deepEqual(bhLv5Grant.configuration.items, [{ uuid: bhEa.uuid, optional: false }]);

  // C. Direct cross-class SRD check: single-match Paladin 2 Fighting Style must NOT match Fighter or Blood Hunter, only Paladin
  const wrongClassHit = await importer.findOfficialSrdEntityDocument("classFeature", "2014", "Fighting Style", {
    expectedType: "feat",
    classIdentifier: "fighter",
  });
  assert.equal(wrongClassHit, null, "Cross-class SRD feature must be rejected even when matches.length === 1");
  const rightClassHit = await importer.findOfficialSrdEntityDocument("classFeature", "2014", "Fighting Style", {
    expectedType: "feat",
    classIdentifier: "paladin",
  });
  assert.equal(rightClassHit?.uuid, "Compendium.dnd5e.classfeatures.Item.Ho7dVxBlOYFlfBHk");

  // D. Third-party item sharing official SRD name is immune to official SRD overwrite
  const customSword = await importer.prepareEntityDocument("item", recordsByType.item["item|hb|longsword"], {
    snapshotId: "snap-m6-reg",
  });
  assert.equal(customSword.srdReused, false);
  assert.equal(customSword.srdSourceUuid, null);
  assert.equal(customSword.document.system.damage.base.number, 2);
});

test("M6 dependency resolver binds installed official 2024 & 2014 supplement Compendium UUIDs with strict edition isolation", async () => {
  const supplementPacks = [
    {
      collection: "dnd-heroes-faerun.options",
      documentName: "Item",
      locked: true,
      async getIndex() {
        return new Map([
          [
            "frhofFeatSpellf0",
            {
              _id: "frhofFeatSpellf0",
              uuid: "Compendium.dnd-heroes-faerun.options.Item.frhofFeatSpellf0",
              name: "Spellfire Spark",
              type: "feat",
              system: { source: { book: "FRHoF", rules: "2024" } },
            },
          ],
        ]);
      },
      async getDocument() { return null; },
    },
    {
      collection: "dnd-arcana-unleashed.spells",
      documentName: "Item",
      locked: true,
      async getIndex() {
        return new Map([
          [
            "auSpellArcSurge0",
            {
              _id: "auSpellArcSurge0",
              uuid: "Compendium.dnd-arcana-unleashed.spells.Item.auSpellArcSurge0",
              name: "奥术奔涌",
              type: "spell",
              flags: { babele: { originalName: "Arcane Surge" } },
              system: { level: 2, source: { book: "AU", rules: "2024" } },
            },
          ],
        ]);
      },
      async getDocument() { return null; },
    },
    {
      collection: "dnd-tashas-cauldron.tcoe-character-options",
      documentName: "Item",
      locked: true,
      async getIndex() {
        return new Map([
          [
            "tcoeMindWhip0001",
            {
              _id: "tcoeMindWhip0001",
              uuid: "Compendium.dnd-tashas-cauldron.tcoe-character-options.Item.tcoeMindWhip0001",
              name: "Tasha's Mind Whip",
              type: "spell",
              system: { level: 2, source: { book: "TCoE", rules: "2014" } },
            },
          ],
        ]);
      },
      async getDocument() { return null; },
    },
  ];

  const records = {
    background: {
      "background|ours|spellfire-acolyte": {
        identity: {
          key: "background|ours|spellfire-acolyte",
          prop: "background",
          source: "OURS",
          rulesEdition: "2024",
          englishName: "Spellfire Acolyte",
          chineseName: "咒火侍僧",
          library: "ours",
        },
        pairingStatus: "bilingual",
        english: {
          name: "Spellfire Acolyte",
          source: "OURS",
          feats: [{ "spellfire spark|frhof": true }],
          additionalSpells: [{ prepared: { "1": ["arcane surge|au"] } }],
          entries: ["Touched by Faerun spellfire."],
        },
        chinese: { name: "咒火侍僧", ENG_name: "Spellfire Acolyte", source: "OURS", entries: ["受咒火眷顾。"] },
        auditNotes: [],
      },
    },
    subclass: {
      "subclass|ours|wizard:xphb|mindbender24": {
        identity: {
          key: "subclass|ours|wizard:xphb|mindbender24",
          prop: "subclass",
          source: "OURS",
          rulesEdition: "2024",
          englishName: "Mindbender",
          chineseName: "心灵塑师",
          library: "ours",
          qualifier: "wizard:xphb",
        },
        pairingStatus: "bilingual",
        english: {
          name: "Mindbender",
          shortName: "Mindbender",
          source: "OURS",
          className: "Wizard",
          classSource: "XPHB",
          additionalSpells: [{ prepared: { "3": ["tasha's mind whip|tce"] } }],
          subclassFeatures: [],
        },
        chinese: { name: "心灵塑师", ENG_name: "Mindbender", source: "OURS", className: "法师" },
        auditNotes: [],
      },
      "subclass|ours|wizard:phb|mindbender14": {
        identity: {
          key: "subclass|ours|wizard:phb|mindbender14",
          prop: "subclass",
          source: "OURS",
          rulesEdition: "2014",
          englishName: "Mindbender",
          chineseName: "心灵塑师",
          library: "ours",
          qualifier: "wizard:phb",
        },
        pairingStatus: "bilingual",
        english: {
          name: "Mindbender",
          shortName: "Mindbender",
          source: "OURS",
          className: "Wizard",
          classSource: "PHB",
          additionalSpells: [{ prepared: { "3": ["tasha's mind whip|tce"] } }],
          subclassFeatures: [],
        },
        chinese: { name: "心灵塑师", ENG_name: "Mindbender", source: "OURS", className: "法师" },
        auditNotes: [],
      },
    },
  };

  const worldItems = [];
  const importer = createSpellImporter({
    snapshotClient: /** @type {any} */ ({
      async fetchEntityIndex() { return []; },
      async fetchEntityRecord(_s, _id, prop, key) { return records[prop]?.[key] ?? null; },
      async fetchSpellIndex() { return []; },
      async fetchSpellRecord() { return null; },
    }),
    getSettings: () => ({
      activeSnapshotId: "snap-m6-supp",
      snapshotStorePath: "neptunium-snapshots",
      defaultNameMode: "zh",
      defaultDescriptionLanguage: "zh",
      localMechanicsReuseMode: "all",
    }),
    getPacks: () => supplementPacks,
    getItems: () => worldItems,
    getFolders: () => [],
    getUser: () => ({ id: "gm1", isGM: true }),
    canCreateWorldItem: () => true,
    createItem: async data => {
      const doc = { id: `suppItm${worldItems.length + 1}`, uuid: `Item.suppItm${worldItems.length + 1}`, ...data };
      worldItems.push(doc);
      return doc;
    },
    localize: k => k,
  });

  // 2024 Background binds FRHoF Origin Feat & Arcana Unleashed Spell directly from official supplement packs
  const bg = /** @type {any} */ (await importer.importEntityByKey("background", "background|ours|spellfire-acolyte", "world"));
  const featGrant = bg.system.advancement.find(a => a.type === "ItemGrant" && a.title === "Origin Feat");
  const spellGrant = bg.system.advancement.find(a => a.type === "ItemGrant" && a.title === "Spells");
  assert.deepEqual(featGrant.configuration.items, [
    { uuid: "Compendium.dnd-heroes-faerun.options.Item.frhofFeatSpellf0", optional: false },
  ]);
  assert.deepEqual(spellGrant.configuration.items, [
    { uuid: "Compendium.dnd-arcana-unleashed.spells.Item.auSpellArcSurge0", optional: false },
  ]);
  assert.equal(worldItems.length, 1, "Supplement UUID binding must not create extra World Items");

  // 2014 Subclass binds 2014 TCE spell UUID, whereas 2024 Subclass strictly isolates and refuses 2014 TCE pack
  const sub14 = await importer.prepareEntityDocument("subclass", records.subclass["subclass|ours|wizard:phb|mindbender14"], {
    snapshotId: "snap-m6-supp",
  });
  const sub14Spells = sub14.document.system.advancement.find(a => a.type === "ItemGrant" && a.title === "Spells");
  assert.deepEqual(sub14Spells.configuration.items, [
    { uuid: "Compendium.dnd-tashas-cauldron.tcoe-character-options.Item.tcoeMindWhip0001", optional: false },
  ]);

  const sub24 = await importer.prepareEntityDocument("subclass", records.subclass["subclass|ours|wizard:xphb|mindbender24"], {
    snapshotId: "snap-m6-supp",
  });
  const sub24Spells = sub24.document.system.advancement.find(a => a.type === "ItemGrant" && a.title === "Spells");
  assert.equal(sub24Spells, undefined, "2024 subclass must never bind 2014 TCE compendium spell UUID");
});
