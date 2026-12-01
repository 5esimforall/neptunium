import test from "node:test";
import assert from "node:assert/strict";

import { convertItemRecord } from "../module/scripts/domain/item-converter.mjs";
import { convertMonsterRecord } from "../module/scripts/domain/monster-converter.mjs";
import { convertSpellRecord } from "../module/scripts/domain/spell-converter.mjs";
import { convertTableRecord } from "../module/scripts/domain/table-journal-converter.mjs";
import {
  applyGenericSrdReuse,
  applyMonsterSrdPortraitReuse,
  applySrdReuse,
  applyTableSrdReuse,
  resolvePackEntryOriginalName,
  selectCandidateEntityPackIds,
  selectCandidateMonsterPackIds,
  selectCandidatePackIds,
} from "../module/scripts/domain/srd-reuse.mjs";

test("resolvePackEntryOriginalName reads Babele originalName without depending on Babele", () => {
  assert.equal(
    resolvePackEntryOriginalName({ name: "火球术", flags: { babele: { originalName: "Fireball" } } }),
    "Fireball",
  );
  assert.equal(resolvePackEntryOriginalName({ name: "火球术", originalName: "Fireball" }), "Fireball");
  assert.equal(resolvePackEntryOriginalName({ name: "Fireball" }), "Fireball");
  assert.equal(resolvePackEntryOriginalName(null), "");
});

test("selectCandidatePackIds strictly isolates 2014 vs 2024 official packs", () => {
  const packs = ["dnd5e.spells", "dnd5e.spells24", "dnd-players-handbook.spells", "custom.pack"];
  assert.deepEqual(selectCandidatePackIds("2014", packs), ["dnd5e.spells"]);
  assert.deepEqual(selectCandidatePackIds("2024", packs), ["dnd-players-handbook.spells", "dnd5e.spells24"]);
  assert.deepEqual(selectCandidatePackIds("unknown", packs), []);
});

test("applySrdReuse adopts SRD icon/activities while preserving Chinese display, source, and identity", () => {
  const baseDoc = convertSpellRecord({
    identity: {
      key: "spell|phb|fireball",
      prop: "spell",
      source: "PHB",
      rulesEdition: "2014",
      englishName: "Fireball",
      chineseName: "火球术",
      library: "official",
    },
    pairingStatus: "bilingual",
    english: {
      name: "Fireball",
      source: "PHB",
      level: 3,
      school: "V",
      time: [{ number: 1, unit: "action" }],
      range: { type: "point", distance: { type: "feet", amount: 150 } },
      components: { v: true, s: true, m: "guano" },
      duration: [{ type: "instant" }],
      damageInflict: ["fire"],
      savingThrow: ["dexterity"],
      entries: ["Deals {@damage 8d6} fire damage, or half as much damage on a successful save."],
    },
    chinese: {
      name: "火球术",
      source: "PHB",
      level: 3,
      school: "V",
      components: { v: true, s: true, m: "蝙蝠粪" },
      entries: ["爆发 {@damage 8d6} 点火焰伤害。"],
    },
    sideData: null,
    auditNotes: [],
  }, { snapshotId: "snap-v1" }).document;

  const srdDoc = {
    uuid: "Compendium.dnd5e.spells.Item.ztgWZpF235m8P9xL",
    name: "火球术",
    img: "icons/magic/fire/explosion-fireball-large-red-orange.webp",
    flags: { babele: { originalName: "Fireball" } },
    system: {
      activities: {
        srdAct0000000001: {
          _id: "srdAct0000000001",
          type: "save",
          name: "SRD Fireball",
        },
      },
    },
    effects: [
      {
        _id: "srdEff0000000001",
        name: "Burning",
        origin: "Compendium.dnd5e.spells.Item.ztgWZpF235m8P9xL",
      },
    ],
  };

  const reused = applySrdReuse(baseDoc, srdDoc);
  assert.equal(reused.reusedIcon, true);
  assert.equal(reused.reusedActivities, true);
  assert.equal(reused.srdSourceUuid, srdDoc.uuid);
  assert.equal(reused.document.img, srdDoc.img);
  assert.equal(reused.document.name, "火球术");
  assert.match(reused.document.system.description.value, /爆发/);
  assert.equal(reused.document.system.identifier, "fireball");
  assert.equal(reused.document.flags.neptunium.automationSource, "srd-reuse");
  assert.equal(reused.document.flags.neptunium.srdSourceUuid, srdDoc.uuid);
  assert.ok(Object.hasOwn(reused.document.system.activities, "srdAct0000000001"));
  assert.equal(reused.document.effects[0].origin, null);
  assert.notEqual(reused.document.flags.neptunium.conversionHash, baseDoc.flags.neptunium.conversionHash);

  // Foundry V13 ActivityCollection.toObject() and EmbeddedCollection.toObject() return Arrays;
  // applySrdReuse must convert activities to keyed MappingField Object and unwrap embedded effects cleanly.
  const foundryCollectionLike = {
    toObject() {
      return [
        {
          _id: "dnd5eactivity000",
          type: "save",
          name: "SRD Fireball Array",
          effects: [{ _id: "srdEmbeddedEff01" }],
        },
      ];
    },
  };
  const foundryEffectsCollectionLike = {
    toObject() {
      return [
        {
          _id: "srdEmbeddedEff01",
          name: "SRD Embedded Effect",
          origin: "Compendium.dnd5e.spells.Item.ztgWZpF235m8P9xL",
          statuses: ["paralyzed"],
        },
      ];
    },
  };
  const fromCollection = applySrdReuse(baseDoc, {
    ...srdDoc,
    system: { activities: foundryCollectionLike },
    effects: foundryEffectsCollectionLike,
  });
  assert.equal(fromCollection.reusedActivities, true);
  assert.equal(Array.isArray(fromCollection.document.system.activities), false);
  assert.equal(fromCollection.document.system.activities.dnd5eactivity000.type, "save");
  assert.equal(fromCollection.document.effects.length, 1);
  assert.equal(fromCollection.document.effects[0]._id, "srdEmbeddedEff01");
  assert.equal(fromCollection.document.effects[0].origin, null);

  // ignoreSrdActivities leaves activities & effects untouched even if icon is reused
  const iconOnly = applySrdReuse(baseDoc, srdDoc, { ignoreSrdActivities: true });
  assert.equal(iconOnly.reusedIcon, true);
  assert.equal(iconOnly.reusedActivities, false);
  assert.equal(iconOnly.document.flags.neptunium.automationSource, "english-structured");
  assert.ok(!Object.hasOwn(iconOnly.document.system.activities, "srdAct0000000001"));
});

test("selectCandidateMonsterPackIds and applyMonsterSrdPortraitReuse enforce edition isolation and preserve converted stats", () => {
  const packs = ["dnd5e.monsters", "dnd5e.actors24", "dnd-monster-manual.actors", "custom.actors"];
  assert.deepEqual(selectCandidateMonsterPackIds("2014", packs), ["dnd5e.monsters"]);
  assert.deepEqual(selectCandidateMonsterPackIds("2024", packs), ["dnd-monster-manual.actors", "dnd5e.actors24"]);
  assert.deepEqual(selectCandidateMonsterPackIds("unknown", packs), []);

  const npcDoc = convertMonsterRecord({
    identity: {
      key: "monster|mm|en:goblin",
      prop: "monster",
      source: "MM",
      rulesEdition: "2014",
      englishName: "Goblin",
      chineseName: "地精",
      library: "official",
    },
    pairingStatus: "bilingual",
    english: {
      name: "Goblin",
      source: "MM",
      cr: "1/4",
      ac: [15],
      hp: { average: 7, formula: "2d6" },
      action: [{ name: "Scimitar", entries: ["{@atk mw} {@hit 4}, {@h}5 ({@damage 1d6 + 2}) slashing damage."] }],
    },
    chinese: { name: "地精", ENG_name: "Goblin", source: "MM" },
    legendaryGroup: null,
    sideData: null,
    auditNotes: [],
  }, { snapshotId: "snap-m4" }).document;

  const reused = applyMonsterSrdPortraitReuse(npcDoc, {
    uuid: "Compendium.dnd5e.monsters.Actor.goblin123",
    name: "地精",
    img: "tokens/monsters/goblin.webp",
    prototypeToken: { texture: { src: "tokens/monsters/goblin-token.webp" } },
    system: { attributes: { hp: { max: 999 } } },
  });

  assert.equal(reused.reusedPortrait, true);
  assert.equal(reused.srdSourceUuid, "Compendium.dnd5e.monsters.Actor.goblin123");
  assert.equal(reused.document.img, "tokens/monsters/goblin.webp");
  assert.equal(reused.document.prototypeToken.texture.src, "tokens/monsters/goblin-token.webp");
  // Converted stats & items must never be overwritten by SRD doc
  assert.equal(reused.document.system.attributes.hp.max, 7);
  assert.equal(reused.document.items.length, 1);
  assert.notEqual(reused.document.flags.neptunium.conversionHash, npcDoc.flags.neptunium.conversionHash);
});

test("selectCandidateEntityPackIds, applyGenericSrdReuse, and applyTableSrdReuse isolate 2014 vs 2024 across M5/M6 entities", () => {
  const allPacks = [
    "dnd5e.items",
    "dnd5e.tradegoods",
    "dnd5e.equipment24",
    "dnd-players-handbook.equipment",
    "dnd-dungeon-masters-guide.equipment",
    "dnd5e.feats",
    "dnd5e.feats24",
    "dnd-players-handbook.feats",
    "dnd5e.races",
    "dnd5e.backgrounds",
    "dnd5e.origins24",
    "dnd-players-handbook.origins",
    "dnd5e.classes",
    "dnd5e.subclasses",
    "dnd5e.classfeatures",
    "dnd5e.classes24",
    "dnd5e.classfeatures24",
    "dnd-players-handbook.classes",
    "dnd5e.tables",
    "dnd5e.tables24",
    "dnd-dungeon-masters-guide.tables",
  ];

  assert.deepEqual(selectCandidateEntityPackIds("item", "2014", allPacks), ["dnd5e.items", "dnd5e.tradegoods"]);
  assert.deepEqual(selectCandidateEntityPackIds("item", "2024", allPacks), [
    "dnd-players-handbook.equipment",
    "dnd-dungeon-masters-guide.equipment",
    "dnd5e.equipment24",
  ]);
  assert.deepEqual(selectCandidateEntityPackIds("race", "2014", allPacks), ["dnd5e.races"]);
  assert.deepEqual(selectCandidateEntityPackIds("race", "2024", allPacks), ["dnd-players-handbook.origins", "dnd5e.origins24"]);
  assert.deepEqual(selectCandidateEntityPackIds("background", "2014", allPacks), ["dnd5e.backgrounds"]);
  assert.deepEqual(selectCandidateEntityPackIds("background", "2024", allPacks), ["dnd-players-handbook.origins", "dnd5e.origins24"]);
  assert.deepEqual(selectCandidateEntityPackIds("class", "2014", allPacks), ["dnd5e.classes"]);
  assert.deepEqual(selectCandidateEntityPackIds("class", "2024", allPacks), ["dnd-players-handbook.classes", "dnd5e.classes24"]);
  assert.deepEqual(selectCandidateEntityPackIds("subclass", "2014", allPacks), ["dnd5e.subclasses"]);
  assert.deepEqual(selectCandidateEntityPackIds("subclass", "2024", allPacks), ["dnd-players-handbook.classes", "dnd5e.classes24"]);
  assert.deepEqual(selectCandidateEntityPackIds("table", "2014", allPacks), ["dnd5e.tables"]);
  assert.deepEqual(selectCandidateEntityPackIds("table", "2024", allPacks), ["dnd-dungeon-masters-guide.tables", "dnd5e.tables24"]);
  assert.deepEqual(selectCandidateEntityPackIds("item", "unknown", allPacks), []);

  const itemDoc = convertItemRecord(
    {
      identity: {
        key: "item|xphb|longsword",
        prop: "item",
        source: "XPHB",
        rulesEdition: "2024",
        englishName: "Longsword",
        chineseName: "长剑",
        library: "official",
      },
      pairingStatus: "bilingual",
      english: { name: "Longsword", source: "XPHB", type: "M|XPHB", weaponCategory: "martial", dmg1: "1d8", dmgType: "S" },
      chinese: { name: "长剑", ENG_name: "Longsword", source: "XPHB", entries: ["一把标准长剑。"] },
      auditNotes: [],
    },
    { snapshotId: "snap-m5" },
  ).document;

  const reusedItem = applyGenericSrdReuse(itemDoc, {
    uuid: "Compendium.dnd5e.equipment24.Item.phbwepLongsword0",
    name: "Longsword",
    img: "icons/weapons/swords/sword-broad-steel.webp",
    system: {
      activities: {
        srdAtk0000000001: { _id: "srdAtk0000000001", type: "attack", name: "SRD Slash" },
      },
    },
    effects: [{ _id: "srdEff0000000001", name: "SRD Aura", origin: "Compendium.dnd5e.equipment24.Item.phbwepLongsword0" }],
  });

  assert.equal(reusedItem.reusedIcon, true);
  assert.equal(reusedItem.reusedActivities, true);
  assert.equal(reusedItem.reusedEffects, true);
  assert.equal(reusedItem.document.name, "长剑");
  assert.match(reusedItem.document.system.description.value, /一把标准长剑/);
  assert.equal(reusedItem.document.img, "icons/weapons/swords/sword-broad-steel.webp");
  assert.equal(reusedItem.document.effects[0].origin, null);
  assert.equal(reusedItem.document.flags.neptunium.automationSource, "srd-reuse");
  assert.equal(reusedItem.document.flags.neptunium.srdSourceUuid, "Compendium.dnd5e.equipment24.Item.phbwepLongsword0");

  const tableDoc = convertTableRecord(
    {
      identity: {
        key: "table|xdmg|trinkets",
        prop: "table",
        source: "XDMG",
        rulesEdition: "2024",
        englishName: "Trinkets",
        chineseName: "饰品表",
        library: "official",
      },
      pairingStatus: "bilingual",
      english: { name: "Trinkets", source: "XDMG", colLabels: ["1d4", "Trinket"], rows: [["1-2", "Coin"], ["3-4", "Ring"]] },
      chinese: { name: "饰品表", ENG_name: "Trinkets", source: "XDMG", colLabels: ["1d4", "饰品"], rows: [["1-2", "硬币"], ["3-4", "戒指"]] },
      auditNotes: [],
    },
    { snapshotId: "snap-m5" },
  ).document;

  const reusedTable = applyTableSrdReuse(tableDoc, {
    uuid: "Compendium.dnd5e.tables24.RollTable.phbtblTrinkets00",
    name: "Trinkets",
    img: "icons/sundries/misc/key-ornate-gold.webp",
  });
  assert.equal(reusedTable.reusedIcon, true);
  assert.equal(reusedTable.document.name, "饰品表");
  assert.equal(reusedTable.document.img, "icons/sundries/misc/key-ornate-gold.webp");
  assert.equal(reusedTable.document.results[0].name, "硬币");
  assert.equal(reusedTable.document.flags.neptunium.srdSourceUuid, "Compendium.dnd5e.tables24.RollTable.phbtblTrinkets00");
});
