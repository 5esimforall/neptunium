import test from "node:test";
import assert from "node:assert/strict";

import { convertItemRecord } from "../module/scripts/domain/item-converter.mjs";
import { convertMonsterRecord } from "../module/scripts/domain/monster-converter.mjs";
import { convertSpellRecord } from "../module/scripts/domain/spell-converter.mjs";
import { convertTableRecord } from "../module/scripts/domain/table-journal-converter.mjs";
import {
  ALL_OFFICIAL_PACK_IDS,
  OFFICIAL_MONSTER_PACKS_BY_EDITION,
  OFFICIAL_PACKS_BY_ENTITY,
  OFFICIAL_SPELL_PACKS_BY_EDITION,
  applyGenericSrdReuse,
  applyMonsterSrdPortraitReuse,
  applySrdReuse,
  applyTableSrdReuse,
  getOfficialPackEdition,
  isGenericSystemSvgIcon,
  isNonSpecificReuseIcon,
  resolvePackEntryOriginalName,
  selectCandidateEntityPackIds,
  selectVisualFallbackEntityPackIds,
  shouldAdoptReuseIcon,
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

test("selectCandidateEntityPackIds strictly isolates 2014 vs 2024 official spell packs", () => {
  const packs = ["dnd5e.spells", "dnd5e.spells24", "dnd-players-handbook.spells", "custom.pack"];
  assert.deepEqual(selectCandidateEntityPackIds("spell", "2014", packs), ["dnd5e.spells"]);
  assert.deepEqual(selectCandidateEntityPackIds("spell", "2024", packs), ["dnd-players-handbook.spells", "dnd5e.spells24"]);
  assert.deepEqual(selectCandidateEntityPackIds("spell", "unknown", packs), []);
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

test("selectCandidateEntityPackIds and applyMonsterSrdPortraitReuse enforce edition isolation and preserve converted stats", () => {
  const packs = ["dnd5e.monsters", "dnd5e.actors24", "dnd-monster-manual.actors", "custom.actors"];
  assert.deepEqual(selectCandidateEntityPackIds("monster", "2014", packs), ["dnd5e.monsters"]);
  assert.deepEqual(selectCandidateEntityPackIds("monster", "2024", packs), ["dnd-monster-manual.actors", "dnd5e.actors24"]);
  assert.deepEqual(selectCandidateEntityPackIds("monster", "unknown", packs), []);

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

test("expanded OFFICIAL_PACKS_BY_ENTITY covers TCE 2014, Bastions 2024, and all 2024 official supplements with zero cross-edition overlap", () => {
  assert.equal(OFFICIAL_SPELL_PACKS_BY_EDITION, OFFICIAL_PACKS_BY_ENTITY.spell);
  assert.equal(OFFICIAL_MONSTER_PACKS_BY_EDITION, OFFICIAL_PACKS_BY_ENTITY.monster);

  // Bilingual & pure-CJK delegation to entry-correspondence.resolveFoundryOriginalEnglishName
  assert.equal(resolvePackEntryOriginalName({ name: "火球术 Fireball" }), "Fireball");
  assert.equal(resolvePackEntryOriginalName({ name: "纯中文无原名" }), "");

  const packs2014 = new Set();
  const packs2024 = new Set();
  for (const [entityType, table] of Object.entries(OFFICIAL_PACKS_BY_ENTITY)) {
    for (const pid of table["2014"]) {
      packs2014.add(pid);
      assert.equal(getOfficialPackEdition(pid), "2014", `${entityType} 2014 pack ${pid} must report 2014`);
      assert.ok(ALL_OFFICIAL_PACK_IDS.has(pid));
    }
    for (const pid of table["2024"]) {
      packs2024.add(pid);
      assert.equal(getOfficialPackEdition(pid), "2024", `${entityType} 2024 pack ${pid} must report 2024`);
      assert.ok(ALL_OFFICIAL_PACK_IDS.has(pid));
    }
  }
  for (const pid of packs2014) {
    assert.equal(packs2024.has(pid), false, `Pack ${pid} must never appear in both 2014 and 2024`);
  }

  const installedSupplementPacks = [
    "dnd-tashas-cauldron.tcoe-character-options",
    "dnd-tashas-cauldron.tcoe-magic-items",
    "dnd-tashas-cauldron.tcoe-actors",
    "dnd-tashas-cauldron.tcoe-tables",
    "dnd-tashas-cauldron.tcoe-content",
    "dnd-dungeon-masters-guide.bastions",
    "dnd-dungeon-masters-guide.features",
    "dnd-dungeon-masters-guide.actors",
    "dnd-players-handbook.actors",
    "dnd-monster-manual.features",
    "dnd-monster-manual.tables",
    "dnd-heroes-faerun.options",
    "dnd-heroes-faerun.items",
    "dnd-heroes-faerun.actors",
    "dnd-heroes-faerun.tables",
    "dnd-adventures-faerun.items",
    "dnd-forge-artificer.options",
    "dnd-forge-artificer.bastions",
    "dnd-ravenloft-horrors-within.options",
    "dnd-ravenloft-horrors-within.fallback-actors",
    "dnd-ravenloft-horrors-within.bastions",
    "dnd-arcana-unleashed.spells",
    "dnd-arcana-unleashed.subclasses",
    "dnd-arcana-unleashed.backgrounds",
    "dnd-arcana-unleashed.feats",
    "dnd-arcana-unleashed.bastions",
    "dnd-deadfall.items",
    "dnd-deadfall.actors",
    "dnd-deadfall.tables",
  ];

  assert.deepEqual(selectCandidateEntityPackIds("bastion", "2014", installedSupplementPacks), []);
  assert.deepEqual(selectCandidateEntityPackIds("bastion", "2024", installedSupplementPacks), [
    "dnd-dungeon-masters-guide.bastions",
    "dnd-forge-artificer.bastions",
    "dnd-ravenloft-horrors-within.bastions",
    "dnd-arcana-unleashed.bastions",
  ]);
  assert.deepEqual(selectCandidateEntityPackIds("spell", "2014", installedSupplementPacks), [
    "dnd-tashas-cauldron.tcoe-character-options",
  ]);
  assert.deepEqual(selectCandidateEntityPackIds("spell", "2024", installedSupplementPacks), [
    "dnd-heroes-faerun.options",
    "dnd-forge-artificer.options",
    "dnd-ravenloft-horrors-within.options",
    "dnd-arcana-unleashed.spells",
  ]);
  assert.deepEqual(selectCandidateEntityPackIds("item", "2014", installedSupplementPacks), [
    "dnd-tashas-cauldron.tcoe-magic-items",
  ]);
  assert.ok(selectCandidateEntityPackIds("item", "2024", installedSupplementPacks).includes("dnd-heroes-faerun.items"));
  assert.ok(selectCandidateEntityPackIds("item", "2024", installedSupplementPacks).includes("dnd-deadfall.items"));
  assert.ok(selectCandidateEntityPackIds("monster", "2024", installedSupplementPacks).includes("dnd-ravenloft-horrors-within.fallback-actors"));
  assert.ok(selectCandidateEntityPackIds("monster", "2014", installedSupplementPacks).includes("dnd-tashas-cauldron.tcoe-actors"));

  const fallbackOrder14 = selectVisualFallbackEntityPackIds("spell", "2014", installedSupplementPacks);
  assert.equal(fallbackOrder14[0], "dnd-tashas-cauldron.tcoe-character-options");
  assert.ok(fallbackOrder14.includes("dnd-arcana-unleashed.spells"));
});

test("matchTier visual-sibling borrows ONLY non-placeholder icons and generic item SVGs never clobber specific converted icons", () => {
  assert.equal(isNonSpecificReuseIcon("icons/svg/mystery-man.svg"), true);
  assert.equal(isNonSpecificReuseIcon("icons/svg/blank.svg"), true);
  assert.equal(isNonSpecificReuseIcon("icons/svg/dice-target.svg"), true);
  assert.equal(isNonSpecificReuseIcon("tokens/placeholder.webp"), true);
  assert.equal(isNonSpecificReuseIcon("systems/dnd5e/icons/svg/items/weapon.svg"), true);
  assert.equal(isNonSpecificReuseIcon("systems/dnd5e/icons/svg/items/spell.svg"), true);
  assert.equal(isNonSpecificReuseIcon("icons/weapons/swords/sword-broad-steel.webp"), false);
  assert.equal(isGenericSystemSvgIcon("systems/dnd5e/icons/svg/schools/evocation.svg"), true);
  assert.equal(isGenericSystemSvgIcon("icons/weapons/swords/sword-broad-steel.webp"), false);
  assert.equal(
    shouldAdoptReuseIcon("systems/dnd5e/icons/svg/schools/evocation.svg", "systems/dnd5e/icons/svg/schools/evocation.svg"),
    false,
    "Generic school SVG must not clobber #4 school SVG or report reusedIcon: true",
  );
  assert.equal(
    shouldAdoptReuseIcon("icons/svg/dice-target.svg", "systems/dnd5e/icons/svg/dice/d12.svg"),
    false,
    "Wireframe icons/svg/*.svg must never clobber #4 die-size SVG",
  );

  const spell14 = convertSpellRecord({
    identity: {
      key: "spell|phb|counterspell",
      prop: "spell",
      source: "PHB",
      rulesEdition: "2014",
      englishName: "Counterspell",
      chineseName: "法术反制",
      library: "official",
    },
    pairingStatus: "bilingual",
    english: {
      name: "Counterspell",
      source: "PHB",
      level: 3,
      school: "A",
      time: [{ number: 1, unit: "reaction" }],
      range: { type: "point", distance: { type: "feet", amount: 60 } },
      components: { s: true },
      duration: [{ type: "instant" }],
      entries: ["Attempt to interrupt a creature in the process of casting a spell."],
    },
    chinese: { name: "法术反制", ENG_name: "Counterspell", source: "PHB", entries: ["尝试打断施法。"] },
    sideData: null,
    auditNotes: [],
  }, { snapshotId: "snap-tier" }).document;

  const spell24Srd = {
    uuid: "Compendium.dnd5e.spells24.Item.phbsplCountersp0",
    name: "Counterspell",
    img: "icons/magic/defensive/shield-barrier-deflect-teal.webp",
    system: {
      activities: {
        srd24SaveAct0001: { _id: "srd24SaveAct0001", type: "save", name: "2024 CON Save" },
      },
    },
    effects: [{ _id: "srd24Eff00000001", name: "2024 Effect" }],
  };

  // Visual sibling borrows icon ONLY — never 2024 CON save activity, never effects, never automationSource/srdSourceUuid
  const visSpell = applySrdReuse(spell14, spell24Srd, { matchTier: "visual-sibling" });
  assert.equal(visSpell.reusedIcon, true);
  assert.equal(visSpell.reusedActivities, false);
  assert.equal(visSpell.srdSourceUuid, null);
  assert.equal(visSpell.document.img, "icons/magic/defensive/shield-barrier-deflect-teal.webp");
  assert.equal(Object.hasOwn(visSpell.document.system.activities, "srd24SaveAct0001"), false);
  assert.equal(visSpell.document.effects.length, spell14.effects.length);
  assert.equal(visSpell.document.flags.neptunium.automationSource, "english-structured");
  assert.equal(visSpell.document.flags.neptunium.srdSourceUuid ?? null, null);

  // Even on strict-identity, generic systems/dnd5e/icons/svg/items/*.svg must NOT clobber #4's structural weapon icon
  const flameSword = convertItemRecord({
    identity: {
      key: "item|dmg|+1 flame tongue longsword",
      prop: "item",
      source: "DMG",
      rulesEdition: "2014",
      englishName: "+1 Flame Tongue Longsword",
      chineseName: "+1 焰舌长剑",
      library: "official",
    },
    pairingStatus: "bilingual",
    english: {
      name: "+1 Flame Tongue Longsword",
      source: "DMG",
      type: "M",
      rarity: "rare",
      baseItem: "longsword|phb",
      weaponCategory: "martial",
      bonusWeapon: "+1",
      dmg1: "1d8",
      dmgType: "S",
      entries: ["Deals an extra {@damage 2d6} fire damage on hit."],
    },
    chinese: { name: "+1 焰舌长剑", ENG_name: "+1 Flame Tongue Longsword", source: "DMG", entries: ["额外造成 2d6 火焰伤害。"] },
    auditNotes: [],
  }, { snapshotId: "snap-tier" }).document;

  assert.equal(isNonSpecificReuseIcon(flameSword.img), false, "Converter structural weapon icon is already specific");

  const clobberAttempt = applyGenericSrdReuse(flameSword, {
    uuid: "Compendium.dnd5e.items.Item.genericWepSvg001",
    name: "+1 Flame Tongue Longsword",
    img: "systems/dnd5e/icons/svg/items/weapon.svg",
    system: { activities: { strictAct0000001: { _id: "strictAct0000001", type: "attack", name: "Slash" } } },
  }, { matchTier: "strict-identity" });
  assert.equal(clobberAttempt.reusedIcon, false, "Generic weapon.svg must never clobber specific converted sword icon");
  assert.equal(clobberAttempt.document.img, flameSword.img);
  assert.equal(clobberAttempt.reusedActivities, true);

  // Visual sibling from base Longsword borrows real sword icon without overwriting +1 Flame Tongue mechanics
  const baseSwordBorrow = applyGenericSrdReuse(flameSword, {
    uuid: "Compendium.dnd5e.items.Item.srdLongsword0001",
    name: "Longsword",
    img: "icons/weapons/swords/sword-broad-steel.webp",
    system: { activities: { mundaneAtk000001: { _id: "mundaneAtk000001", type: "attack", name: "Mundane" } } },
  }, { matchTier: "visual-sibling" });
  assert.equal(baseSwordBorrow.reusedIcon, true);
  assert.equal(baseSwordBorrow.reusedActivities, false);
  assert.equal(baseSwordBorrow.srdSourceUuid, null);
  assert.equal(baseSwordBorrow.document.img, "icons/weapons/swords/sword-broad-steel.webp");
  assert.equal(Object.hasOwn(baseSwordBorrow.document.system.activities, "mundaneAtk000001"), false);
  assert.equal(baseSwordBorrow.document.flags.neptunium.automationSource, "english-structured");
});

test("applyMonsterSrdPortraitReuse inherits embedded action icons via matchEmbeddedFeatureByName without touching damage or stats", () => {
  const dragonDoc = convertMonsterRecord({
    identity: {
      key: "monster|mm|en:young red dragon",
      prop: "monster",
      source: "MM",
      rulesEdition: "2014",
      englishName: "Young Red Dragon",
      chineseName: "青年红龙",
      library: "official",
    },
    pairingStatus: "bilingual",
    english: {
      name: "Young Red Dragon",
      source: "MM",
      cr: "10",
      ac: [18],
      hp: { average: 178, formula: "17d10 + 85" },
      str: 23,
      dex: 10,
      con: 21,
      action: [
        { name: "Bite", entries: ["{@atk mw} {@hit 10} to hit, reach 10 ft., one target. {@h}17 ({@damage 2d10 + 6}) piercing damage."] },
        { name: "Fire Breath {@recharge 5}", entries: ["Each creature in a 30-foot cone must make a DC 17 Dexterity saving throw, taking 56 ({@damage 16d6}) fire damage on a failed save, or half as much damage on a successful one."] },
      ],
    },
    chinese: {
      name: "青年红龙",
      ENG_name: "Young Red Dragon",
      source: "MM",
      action: [
        { name: "啮咬", entries: ["近战武器攻击：命中+10，伤害 17（2d10+6）穿刺伤害。"] },
        { name: "火焰吐息（充能 5–6）", entries: ["30尺锥状区域敏捷豁免 DC 17，失败受 56（16d6）火焰伤害，成功减半。"] },
      ],
    },
    legendaryGroup: null,
    sideData: null,
    auditNotes: [],
  }, { snapshotId: "snap-dragon" }).document;

  const origBite = structuredClone(dragonDoc.items.find(i => i.name === "啮咬"));
  const origBreath = structuredClone(dragonDoc.items.find(i => i.name.startsWith("火焰吐息")));
  assert.ok(origBite && origBreath);

  const srdItemsMap = new Map([
    [
      "srdBite000000001",
      {
        name: "Bite",
        img: "icons/creatures/abilities/fang-tooth-blood-red.webp",
        system: { damage: { base: { number: 99, denomination: 12 } } },
      },
    ],
    [
      "srdBreath0000002",
      {
        name: "火焰吐息",
        flags: { babele: { originalName: "Fire Breath (Recharge 5-6)" } },
        img: "icons/magic/fire/beam-jet-stream-embers.webp",
        system: { activities: { fakeSrdSave: { _id: "fakeSrdSave", type: "save" } } },
      },
    ],
  ]);

  const reused = applyMonsterSrdPortraitReuse(dragonDoc, {
    uuid: "Compendium.dnd5e.monsters.Actor.youngRedDragon01",
    name: "Young Red Dragon",
    img: "tokens/monsters/young-red-dragon.webp",
    prototypeToken: { texture: { src: "icons/svg/mystery-man.svg" } },
    items: srdItemsMap,
  });

  assert.equal(reused.reusedPortrait, true);
  assert.equal(reused.reusedItemIcons, 2);
  assert.equal(reused.document.img, "tokens/monsters/young-red-dragon.webp");
  assert.equal(reused.document.prototypeToken.texture.src, "tokens/monsters/young-red-dragon.webp");

  const nextBite = reused.document.items.find(i => i.name === "啮咬");
  const nextBreath = reused.document.items.find(i => i.name.startsWith("火焰吐息"));
  assert.equal(nextBite.img, "icons/creatures/abilities/fang-tooth-blood-red.webp");
  assert.equal(nextBreath.img, "icons/magic/fire/beam-jet-stream-embers.webp");
  // Converted damage formulas and activities MUST remain 100% untouched
  assert.deepEqual(nextBite.system, origBite.system);
  assert.deepEqual(nextBreath.system, origBreath.system);
  assert.equal(reused.document.system.attributes.hp.max, 178);

  // When reuseIcon: false (explicit sideData portrait), top-level img/token stay intact while srdSourceUuid AND embedded action icons still apply!
  const explicitPortraitDoc = {
    ...structuredClone(dragonDoc),
    img: "icons/creatures/reptiles/dragon-horned-flame-red.webp",
    prototypeToken: {
      ...structuredClone(dragonDoc.prototypeToken),
      texture: { src: "icons/creatures/reptiles/dragon-horned-flame-red.webp" },
    },
  };
  const explicitPortraitReused = applyMonsterSrdPortraitReuse(
    explicitPortraitDoc,
    {
      uuid: "Compendium.dnd5e.monsters.Actor.youngRedDragon01",
      name: "Young Red Dragon",
      img: "tokens/monsters/young-red-dragon.webp",
      prototypeToken: { texture: { src: "tokens/monsters/young-red-dragon-token.webp" } },
      items: srdItemsMap,
    },
    { matchTier: "strict-identity", reuseIcon: false },
  );
  assert.equal(explicitPortraitReused.reusedPortrait, false);
  assert.equal(explicitPortraitReused.reusedItemIcons, 2);
  assert.equal(explicitPortraitReused.srdSourceUuid, "Compendium.dnd5e.monsters.Actor.youngRedDragon01");
  assert.equal(explicitPortraitReused.document.flags.neptunium.srdSourceUuid, "Compendium.dnd5e.monsters.Actor.youngRedDragon01");
  assert.equal(explicitPortraitReused.document.img, "icons/creatures/reptiles/dragon-horned-flame-red.webp");
  assert.equal(explicitPortraitReused.document.prototypeToken.texture.src, "icons/creatures/reptiles/dragon-horned-flame-red.webp");
  assert.equal(explicitPortraitReused.document.items.find(i => i.name === "啮咬").img, "icons/creatures/abilities/fang-tooth-blood-red.webp");
});

test("applySrdReuse and applyGenericSrdReuse localize SRD labels when nameMode is zh or bilingual and preserve English for en", () => {
  const spellDoc = convertSpellRecord({
    identity: {
      key: "spell|phb|protection from energy",
      prop: "spell",
      source: "PHB",
      rulesEdition: "2014",
      library: "official",
      englishName: "Protection from Energy",
      chineseName: "防护能量",
    },
    pairingStatus: "bilingual",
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
    chinese: {
      name: "防护能量",
      source: "PHB",
      level: 3,
      school: "A",
      entries: ["持续时间内，你触碰的一个自愿生物对由你选择的下列一种伤害类型具有抗性：强酸、寒冷、火焰、闪电或雷鸣。"],
    },
    sideData: null,
    auditNotes: [],
  }, { snapshotId: "snap-srd-loc", nameMode: "zh" }).document;

  const srdSpell = {
    uuid: "Compendium.dnd5e.spells24.Item.phbsplProtEnergy",
    img: "icons/magic/defensive/barrier-shield-dome-blue-purple.webp",
    system: {
      activities: {
        srdActCast000001: {
          _id: "srdActCast000001",
          type: "utility",
          name: "Cast Spell",
          activation: { type: "action", value: 1, condition: "on a hit" },
        },
        srdActBespoke001: {
          _id: "srdActBespoke001",
          type: "utility",
          name: "Prismatic Arcane Surge",
          activation: { type: "action", value: 1, condition: "" },
        },
      },
    },
    effects: [
      { _id: "srdEffAcid000001", name: "Acid Resistance", statuses: [] },
      { _id: "srdEffSelf000001", name: "Protection from Energy", statuses: [] },
      { _id: "srdEffCond000001", name: "Blinded", statuses: ["blinded"] },
    ],
  };

  const zhReused = applySrdReuse(spellDoc, srdSpell, { nameMode: "zh" });
  assert.equal(zhReused.document.system.activities.srdActCast000001.name, "施展法术");
  assert.equal(zhReused.document.system.activities.srdActCast000001.activation.condition, "命中时");
  assert.equal(zhReused.document.system.activities.srdActBespoke001.name, "Prismatic Arcane Surge");
  assert.equal(zhReused.document.effects[0].name, "强酸抗性");
  assert.equal(zhReused.document.effects[1].name, "防护能量");
  assert.equal(zhReused.document.effects[2].name, "目盲");
  assert.ok(zhReused.document.flags.neptunium.conversionHash);

  const enDoc = structuredClone(spellDoc);
  enDoc.name = "Protection from Energy";
  const enReused = applySrdReuse(enDoc, srdSpell, { nameMode: "en" });
  assert.equal(enReused.document.system.activities.srdActCast000001.name, "Cast Spell");
  assert.equal(enReused.document.system.activities.srdActCast000001.activation.condition, "on a hit");
  assert.equal(enReused.document.effects[0].name, "Acid Resistance");

  const baseGeneric = convertItemRecord({
    identity: {
      key: "item|phb|torch",
      prop: "item",
      source: "PHB",
      rulesEdition: "2014",
      library: "official",
      englishName: "Torch",
      chineseName: "火把",
    },
    pairingStatus: "bilingual",
    english: { name: "Torch", source: "PHB", type: "G" },
    chinese: { name: "火把", source: "PHB", type: "G" },
    sideData: null,
    auditNotes: [],
  }, { snapshotId: "snap-srd-loc", nameMode: "zh" }).document;
  const genericReused = applyGenericSrdReuse(baseGeneric, {
    uuid: "Compendium.dnd5e.items.Item.torch00000000001",
    system: {
      activities: {
        srdTorchAtk00001: { _id: "srdTorchAtk00001", type: "attack", name: "Attack" },
        srdTorchLit00001: { _id: "srdTorchLit00001", type: "utility", name: "Illuminate" },
      },
    },
    effects: [{ _id: "srdTorchEff00001", name: "Burning Damage", statuses: [] }],
  }, { nameMode: "bilingual" });
  assert.equal(genericReused.document.system.activities.srdTorchAtk00001.name, "攻击");
  assert.equal(genericReused.document.system.activities.srdTorchLit00001.name, "照明");
  assert.equal(genericReused.document.effects[0].name, "燃烧伤害");
});
