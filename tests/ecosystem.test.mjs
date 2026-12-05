import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { register as registerLoader } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { root } from "../tools/workspace.mjs";
import {
  NEPTUNIUM_CLASS_PACK_ID,
  NEPTUNIUM_FEATURE_PACK_ID,
  NEPTUNIUM_ITEM_PACK_ID,
  NEPTUNIUM_MONSTER_PACK_ID,
  NEPTUNIUM_SPELL_PACK_ID,
  buildNeptuniumDragData,
  buildNeptuniumTruesightPublications,
  buildVirtualCompendiumUuid,
  buildVirtualEntryId,
  parseGlobalSearchScope,
  parseNeptuniumDropPayload,
  parseVirtualCompendiumUuid,
  reconstructGenericEntityIndexShape,
  reconstructMonsterIndexShape,
  reconstructSpellIndexShape,
} from "../module/scripts/domain/ecosystem.mjs";
import { createSourceCatalogLookup } from "../module/scripts/domain/source-catalog.mjs";
import { convertSpellRecord } from "../module/scripts/domain/spell-converter.mjs";
import { shardBucket } from "../module/scripts/domain/identity.mjs";
import { createNeptuniumEcosystemBridge } from "../module/scripts/runtime/ecosystem-bridge.mjs";
import { createSpellImporter } from "../module/scripts/runtime/importer.mjs";
import { createSnapshotClient } from "../module/scripts/runtime/snapshot-client.mjs";
import { installDocumentDropInterceptor } from "../module/scripts/shared/drop-interceptor.mjs";

const SIBLING_TRUESIGHT_PUBLICATIONS = join(root, "../truesight/module/scripts/catalog/publications.mjs");
const SIBLING_TRUESIGHT_IDENTITY = join(root, "../truesight/module/scripts/catalog/identity.mjs");
const SIBLING_TRUESIGHT_NAME_REVIEW = join(root, "../truesight/module/scripts/catalog/name-review.mjs");
const SIBLING_TRUESIGHT_NAMES_API = join(root, "../truesight/module/scripts/names/api.mjs");
const SIBLING_SLOW_INSERT_FILTERS = join(root, "../slow-insert/module/scripts/filters.mjs");
const SIBLING_SLOW_INSERT_GROUPING = join(root, "../slow-insert/module/scripts/grouping.mjs");
const SIBLING_SLOW_INSERT_LOADER = join(root, "../slow-insert/tools/dependency-loader.mjs");
const SIBLING_ZH_ALIASES_MEDKIT = join(root, "../fvtt-zh-aliases/shared/medkit-lookup.mjs");
const HAS_SIBLINGS =
  existsSync(SIBLING_TRUESIGHT_PUBLICATIONS)
  && existsSync(SIBLING_TRUESIGHT_IDENTITY)
  && existsSync(SIBLING_SLOW_INSERT_FILTERS)
  && existsSync(SIBLING_SLOW_INSERT_GROUPING)
  && existsSync(SIBLING_SLOW_INSERT_LOADER);
const HAS_ALIAS_SIBLINGS =
  HAS_SIBLINGS
  && existsSync(SIBLING_TRUESIGHT_NAME_REVIEW)
  && existsSync(SIBLING_TRUESIGHT_NAMES_API)
  && existsSync(SIBLING_ZH_ALIASES_MEDKIT);

class CompendiumSearchItem {
  constructor(pack, item) {
    this.package = pack?.collection ?? "";
    this.packageId = pack?.metadata?.name ?? "";
    this.packageName = pack?.title ?? pack?.metadata?.label ?? "";
    this.id = item?._id ?? "";
    this.uuid = pack?.collection ? `Compendium.${pack.collection}.${item?._id ?? ""}` : "";
    this.name = item?.name ?? "";
    this.img = item?.img;
    this.documentType = pack?.metadata?.type ?? "Item";
    this.subType = item?.type ?? "";
    this.system = item?.system;
  }
}

function createFakeQuickInsert(seedForeignItems = []) {
  const byUuid = new Map();
  const everything = [];
  for (const item of seedForeignItems) {
    if (item?.uuid) byUuid.set(item.uuid, item);
    everything.push({ item });
  }
  const searchLib = {
    index: { everything },
    addItem(item) {
      byUuid.set(item.uuid, item);
      everything.push({ item });
    },
    removeItem(uuid) {
      byUuid.delete(uuid);
      for (let i = everything.length - 1; i >= 0; i -= 1) {
        if (everything[i]?.item?.uuid === uuid) {
          everything.splice(i, 1);
        }
      }
    },
  };
  return {
    api: { searchLib },
    byUuid,
    rebuild(newSeedForeign = []) {
      byUuid.clear();
      const freshEverything = [];
      for (const item of newSeedForeign) {
        if (item?.uuid) byUuid.set(item.uuid, item);
        freshEverything.push({ item });
      }
      searchLib.index = { everything: freshEverything };
    },
  };
}

function createFakeTruesightApi() {
  const packs = new Map();
  const publications = new Map();
  return {
    api: {
      sources: {
        DEFAULT_PUBLICATION_CATALOG: {
          lookup(term) {
            const norm = String(term ?? "").trim().toUpperCase();
            if (norm === "PHB" || norm === "XPHB" || norm === "TCE" || norm === "MM" || norm === "XMM") {
              return [{ id: norm.toLowerCase(), label: norm, title: norm }];
            }
            return [];
          },
        },
      },
      catalog: {
        registerPublications(id, records) {
          publications.set(id, records);
          return () => publications.delete(id);
        },
        unregisterPublications(id) {
          return publications.delete(id);
        },
        registerPackProvider(id, specs) {
          packs.set(id, specs);
          return () => packs.delete(id);
        },
        unregisterPackProvider(id) {
          return packs.delete(id);
        },
      },
    },
    packs,
    publications,
  };
}

function makeFixtureData() {
  const fireballEntry = {
    key: "spell|phb|fireball",
    bucket: "0a",
    source: "PHB",
    rulesEdition: "2014",
    library: "official",
    pairingStatus: "bilingual",
    englishName: "Fireball",
    chineseName: "火球术",
    level: 3,
    school: "V",
    ritual: false,
    concentration: false,
    activationType: "action",
    components: ["vocal", "somatic", "material"],
    materialCost: 0,
    materialConsumed: false,
    hasSideData: false,
  };
  const customSpellEntry = {
    key: "spell|kccc|clockwork-bolt",
    bucket: "0b",
    source: "KCCC",
    rulesEdition: "2014",
    library: "third-party",
    pairingStatus: "bilingual",
    englishName: "Clockwork Bolt",
    chineseName: "发条箭",
    level: 1,
    school: "T",
    ritual: true,
    concentration: true,
    activationType: "bonus",
    components: ["vocal", "material"],
    materialCost: 50,
    materialConsumed: true,
    hasSideData: false,
  };
  const goblinEntry = {
    key: "monster|xmm|goblin",
    bucket: "1a",
    source: "XMM",
    rulesEdition: "2024",
    library: "official",
    pairingStatus: "bilingual",
    englishName: "Goblin",
    chineseName: "地精",
    cr: "1/4",
    crNumeric: 0.25,
    type: "humanoid",
    size: "S",
    hasSpellcasting: false,
    hasLegendary: false, legendaryActions: 0,
    hasSideData: false,
  };
  const dragonEntry = {
    key: "monster|kccc|clockwork-wyrm",
    bucket: "1b",
    source: "KCCC",
    rulesEdition: "2014",
    library: "third-party",
    pairingStatus: "bilingual",
    englishName: "Clockwork Wyrm",
    chineseName: "发条亚龙",
    cr: "10",
    crNumeric: 10,
    type: "construct",
    size: "H",
    hasSpellcasting: true,
    hasLegendary: true, legendaryActions: 3,
    hasSideData: false,
  };
  const sourceCatalogEntries = [
    {
      source: "KCCC",
      abbreviation: "KCCC",
      chineseName: "基布勒工艺法典",
      englishName: "Kibbles' Compendium of Craft and Creation",
      library: "third-party",
    },
  ];
  return {
    fireballEntry,
    customSpellEntry,
    goblinEntry,
    dragonEntry,
    spellEntries: [fireballEntry, customSpellEntry],
    monsterEntries: [goblinEntry, dragonEntry],
    sourceCatalogEntries,
  };
}

test("domain ecosystem helpers construct deterministic virtual IDs, index shapes, drop payloads, and collision-safe publications", () => {
  assert.deepEqual(
    {
      ...parseGlobalSearchScope("spells", "official+ours"),
      libraries: [...parseGlobalSearchScope("spells", "official+ours").libraries],
    },
    {
      entitiesMode: "spells",
      librariesMode: "official+ours",
      enabled: true,
      includeSpells: true,
      includeMonsters: false,
      libraries: ["official", "ours"],
    },
  );
  assert.equal(parseGlobalSearchScope("none", "all").enabled, false);

  const spellId = buildVirtualEntryId("spell|phb|fireball");
  assert.equal(spellId.length, 16);
  assert.equal(buildVirtualCompendiumUuid("spell", "spell|phb|fireball"), `Compendium.${NEPTUNIUM_SPELL_PACK_ID}.Item.${spellId}`);
  assert.deepEqual(parseVirtualCompendiumUuid(`Compendium.${NEPTUNIUM_SPELL_PACK_ID}.Item.${spellId}`), {
    collection: NEPTUNIUM_SPELL_PACK_ID,
    prop: "spell",
    docType: "Item",
    docId: spellId,
  });
  assert.deepEqual(parseVirtualCompendiumUuid(`Compendium.${NEPTUNIUM_MONSTER_PACK_ID}.${spellId}`), {
    collection: NEPTUNIUM_MONSTER_PACK_ID,
    prop: "monster",
    docType: "Actor",
    docId: spellId,
  });

  const { fireballEntry, customSpellEntry, goblinEntry, dragonEntry, sourceCatalogEntries } = makeFixtureData();

  // Rich spell index entry
  const fireballShape = reconstructSpellIndexShape(fireballEntry, { nameMode: "zh" });
  assert.equal(fireballShape.name, "火球术");
  assert.equal(fireballShape.system.identifier, "fireball");
  assert.equal(fireballShape.system.level, 3);
  assert.equal(fireballShape.system.school, "evo");
  assert.equal(fireballShape.system.activation.type, "action");
  assert.deepEqual(fireballShape.system.properties, ["vocal", "somatic", "material"]);
  assert.deepEqual(fireballShape.system.materials, { cost: 0, consumed: false });
  assert.equal(fireballShape.system.source.rules, "2014");

  const customSpellShape = reconstructSpellIndexShape(customSpellEntry, { nameMode: "bilingual" });
  assert.equal(customSpellShape.name, "发条箭 Clockwork Bolt");
  assert.ok(customSpellShape.system.properties.includes("concentration"));
  assert.ok(customSpellShape.system.properties.includes("ritual"));
  assert.equal(customSpellShape.system.materials.cost, 50);
  assert.equal(customSpellShape.system.materials.consumed, true);

  // Legacy spell index entry without components / activationType / materialCost
  const legacySpellShape = reconstructSpellIndexShape({
    key: "spell|phb|alarm",
    bucket: "0c",
    source: "PHB",
    rulesEdition: "2014",
    library: "official",
    pairingStatus: "en-only",
    englishName: "Alarm",
    chineseName: null,
    level: 1,
    school: "A",
    ritual: true,
    concentration: false,
    hasSideData: false,
  }, { nameMode: "zh" });
  assert.equal(legacySpellShape.name, "Alarm");
  assert.deepEqual(legacySpellShape.system.properties, ["ritual"]);
  assert.equal(legacySpellShape.system.activation, undefined);

  // Monster index shapes
  const goblinShape = reconstructMonsterIndexShape(goblinEntry, { nameMode: "zh" });
  assert.equal(goblinShape.name, "地精");
  assert.equal(goblinShape.type, "npc");
  assert.equal(goblinShape.system.details.cr, 0.25);
  assert.equal(goblinShape.system.details.type.value, "humanoid");
  assert.equal(goblinShape.system.traits.size, "sm");
  assert.equal(goblinShape.system.resources.legact.max, 0);

  const dragonShape = reconstructMonsterIndexShape(dragonEntry, { nameMode: "en" });
  assert.equal(dragonShape.name, "Clockwork Wyrm");
  assert.equal(dragonShape.system.traits.size, "huge");
  assert.equal(dragonShape.system.resources.legact.max, 3);

  // Drag payload & drop parsing (explicit + stripped)
  const spellDrag = buildNeptuniumDragData({
    prop: "spell",
    key: fireballEntry.key,
    uuid: fireballShape.uuid,
    snapshotId: "snap-1",
  });
  assert.equal(spellDrag.neptunium, true);
  assert.deepEqual(parseNeptuniumDropPayload(spellDrag, null), {
    prop: "spell",
    key: fireballEntry.key,
    uuid: fireballShape.uuid,
    snapshotId: "snap-1",
    nameMode: null,
    descriptionLanguage: null,
  });

  // Browser drags carry the previewed text choices; unknown values are dropped on both ends
  const choiceDrag = buildNeptuniumDragData({
    prop: "spell",
    key: fireballEntry.key,
    uuid: fireballShape.uuid,
    nameMode: "en",
    descriptionLanguage: "bilingual",
  });
  assert.equal(choiceDrag.nameMode, "en");
  assert.equal(choiceDrag.descriptionLanguage, "bilingual");
  assert.deepEqual(
    (({ nameMode, descriptionLanguage }) => ({ nameMode, descriptionLanguage }))(parseNeptuniumDropPayload(choiceDrag, null) ?? {}),
    { nameMode: "en", descriptionLanguage: "bilingual" },
  );
  assert.equal(
    "nameMode" in buildNeptuniumDragData({
      prop: "spell", key: fireballEntry.key, uuid: fireballShape.uuid, nameMode: /** @type {any} */ ("fr"),
    }),
    false,
  );
  assert.deepEqual(
    (({ nameMode, descriptionLanguage }) => ({ nameMode, descriptionLanguage }))(
      parseNeptuniumDropPayload({ ...choiceDrag, nameMode: "fr", descriptionLanguage: 3 }, null) ?? {},
    ),
    { nameMode: null, descriptionLanguage: null },
  );

  const uuidMap = new Map([[fireballShape.uuid, { prop: /** @type {const} */ ("spell"), key: fireballEntry.key }]]);
  assert.deepEqual(
    parseNeptuniumDropPayload({ type: "Item", uuid: fireballShape.uuid }, uuidMap),
    { prop: "spell", key: fireballEntry.key, uuid: fireballShape.uuid, snapshotId: null, nameMode: null, descriptionLanguage: null },
  );
  assert.deepEqual(
    buildNeptuniumDragData({
      prop: "monster",
      key: goblinEntry.key,
      uuid: goblinShape.uuid,
      snapshotId: "snap-1",
      existingWorldActorUuid: "Actor.existingGoblin1",
    }),
    { type: "Actor", uuid: "Actor.existingGoblin1" },
  );

  // Publication filtering avoids built-ins and collisions
  const pubs = buildNeptuniumTruesightPublications(
    [
      { source: "PHB", library: "official" },
      { source: "TCE", library: "official" },
      { source: "KCCC", library: "third-party" },
      { source: "KCCC", library: "third-party" },
      { source: "OursVer", library: "ours" },
    ],
    createSourceCatalogLookup([
      ...sourceCatalogEntries,
      { source: "OursVer", abbreviation: "1.0.0", chineseName: "v1.0.0", englishName: null, library: "ours" },
    ]),
    {
      lang: "cn",
      isKnownTerm: term => term === "PHB" || term === "TCE",
    },
  );
  assert.equal(pubs.length, 2);
  const kcccPub = pubs.find(p => p.aliases.includes("KCCC"));
  assert.ok(kcccPub);
  assert.equal(kcccPub.family, kcccPub.id);
  assert.equal(kcccPub.category, "third-party");
  const verPub = pubs.find(p => p.aliases.includes("OursVer"));
  assert.ok(verPub);
  assert.equal(verPub.label, "OursVer");

  // Generic virtual entity metadata reconstruction for Truesight clustering
  const classFeatureVirt = reconstructGenericEntityIndexShape({
    key: "classFeature|phb|fighter:phb:2|action surge",
    prop: "classFeature",
    bucket: "01",
    source: "PHB",
    rulesEdition: "2014",
    library: "official",
    pairingStatus: "bilingual",
    englishName: "Action Surge",
    chineseName: "动作如潮",
    className: "Fighter",
    level: 2,
  });
  assert.equal(classFeatureVirt.type, "feat");
  assert.deepEqual(classFeatureVirt.system.type, { value: "class", subtype: "" });
  assert.equal(classFeatureVirt.system.classIdentifier, "fighter");
  assert.equal(classFeatureVirt.system.requirements, "Fighter 2");
  assert.deepEqual(classFeatureVirt.system.prerequisites, { level: 2, items: [] });

  const subclassFeatureVirt = reconstructGenericEntityIndexShape({
    key: "subclassFeature|phb|fighter:phb:champion:phb:3|improved critical",
    prop: "subclassFeature",
    bucket: "02",
    source: "PHB",
    rulesEdition: "2014",
    library: "official",
    pairingStatus: "bilingual",
    englishName: "Improved Critical",
    chineseName: "精通重击",
    className: "Fighter",
    subclassShortName: "Champion",
    level: 3,
  });
  assert.equal(subclassFeatureVirt.type, "feat");
  assert.deepEqual(subclassFeatureVirt.system.type, { value: "class", subtype: "" });
  assert.equal(subclassFeatureVirt.system.classIdentifier, "fighter");
  assert.equal(subclassFeatureVirt.system.requirements, "Champion 3");
  assert.deepEqual(subclassFeatureVirt.system.prerequisites, { level: 3, items: ["subclass:champion"] });

  const featVirt = reconstructGenericEntityIndexShape({
    key: "feat|xphb|alert",
    prop: "feat",
    bucket: "03",
    source: "XPHB",
    rulesEdition: "2024",
    library: "official",
    pairingStatus: "bilingual",
    englishName: "Alert",
    chineseName: "警觉",
  });
  assert.deepEqual(featVirt.system.type, { value: "feat", subtype: "" });

  const optVirt = reconstructGenericEntityIndexShape({
    key: "optionalfeature|phb|agonizing blast",
    prop: "optionalfeature",
    bucket: "04",
    source: "PHB",
    rulesEdition: "2014",
    library: "official",
    pairingStatus: "bilingual",
    englishName: "Agonizing Blast",
    chineseName: "苦痛魔爆",
    featureType: ["EI"],
  });
  assert.deepEqual(optVirt.system.type, { value: "class", subtype: "eldritchInvocation" });

  const leatherVirt = reconstructGenericEntityIndexShape({
    key: "item|phb|leather armor",
    prop: "item",
    bucket: "05",
    source: "PHB",
    rulesEdition: "2014",
    library: "official",
    pairingStatus: "bilingual",
    englishName: "Leather Armor",
    chineseName: "皮甲",
    itemType: "LA|PHB",
    rarity: "none",
  });
  assert.equal(leatherVirt.type, "equipment");
  assert.deepEqual(leatherVirt.system.type, { value: "light", baseItem: "" });
  assert.equal(Object.hasOwn(leatherVirt.system, "rarity"), false);

  const shieldVirt = reconstructGenericEntityIndexShape({
    key: "item|phb|shield",
    prop: "item",
    bucket: "06",
    source: "PHB",
    rulesEdition: "2014",
    library: "official",
    pairingStatus: "bilingual",
    englishName: "Shield",
    chineseName: "盾牌",
    itemType: "S",
  });
  assert.equal(shieldVirt.type, "equipment");
  assert.deepEqual(shieldVirt.system.type, { value: "shield", baseItem: "" });

  const cloakVirt = reconstructGenericEntityIndexShape({
    key: "item|dmg|cloak of invisibility",
    prop: "item",
    bucket: "07",
    source: "DMG",
    rulesEdition: "2014",
    library: "official",
    pairingStatus: "bilingual",
    englishName: "Cloak of Invisibility",
    chineseName: "隐形斗篷",
    itemType: "W",
    rarity: "legendary",
  });
  assert.equal(cloakVirt.type, "equipment");
  assert.deepEqual(cloakVirt.system.type, { value: "trinket", baseItem: "" });
  assert.equal(cloakVirt.system.rarity, "legendary");

  const potionVirt = reconstructGenericEntityIndexShape({
    key: "item|dmg|potion of healing",
    prop: "item",
    bucket: "08",
    source: "DMG",
    rulesEdition: "2014",
    library: "official",
    pairingStatus: "bilingual",
    englishName: "Potion of Healing",
    chineseName: "治疗药水",
    itemType: "P",
    rarity: "very rare",
  });
  assert.equal(potionVirt.type, "consumable");
  assert.deepEqual(potionVirt.system.type, { value: "potion", subtype: "" });
  assert.equal(potionVirt.system.rarity, "veryRare");

  const arrowVirt = reconstructGenericEntityIndexShape({
    key: "item|phb|arrow",
    prop: "item",
    bucket: "09",
    source: "PHB",
    rulesEdition: "2014",
    library: "official",
    pairingStatus: "bilingual",
    englishName: "Arrows (20)",
    chineseName: "箭矢",
    itemType: "A",
    rarity: "none",
  });
  assert.equal(arrowVirt.type, "consumable");
  assert.deepEqual(arrowVirt.system.type, { value: "ammo", subtype: "arrow" });

  const smithVirt = reconstructGenericEntityIndexShape({
    key: "item|phb|smiths tools",
    prop: "item",
    bucket: "10",
    source: "PHB",
    rulesEdition: "2014",
    library: "official",
    pairingStatus: "bilingual",
    englishName: "Smith's Tools",
    chineseName: "铁匠工具",
    itemType: "AT",
  });
  assert.equal(smithVirt.type, "tool");
  assert.deepEqual(smithVirt.system.type, { value: "art", baseItem: "smith" });

  const thievesVirt = reconstructGenericEntityIndexShape({
    key: "item|phb|thieves tools",
    prop: "item",
    bucket: "11",
    source: "PHB",
    rulesEdition: "2014",
    library: "official",
    pairingStatus: "bilingual",
    englishName: "Thieves' Tools",
    chineseName: "盗贼工具",
    itemType: "T",
  });
  assert.equal(thievesVirt.type, "tool");
  assert.deepEqual(thievesVirt.system.type, { value: "", baseItem: "thief" });

  const lootVirt = reconstructGenericEntityIndexShape({
    key: "item|phb|backpack",
    prop: "item",
    bucket: "12",
    source: "PHB",
    rulesEdition: "2014",
    library: "official",
    pairingStatus: "bilingual",
    englishName: "Rope, Hempen",
    chineseName: "麻绳",
    itemType: "G",
  });
  assert.equal(lootVirt.type, "loot");
  assert.deepEqual(lootVirt.system.type, { value: "gear", subtype: "" });

  const swordVirt = reconstructGenericEntityIndexShape({
    key: "item|phb|longsword",
    prop: "item",
    bucket: "13",
    source: "PHB",
    rulesEdition: "2014",
    library: "official",
    pairingStatus: "bilingual",
    englishName: "Longsword",
    chineseName: "长剑",
    itemType: "M",
    rarity: "none",
  });
  assert.equal(swordVirt.type, "weapon");
  assert.equal(Object.hasOwn(swordVirt.system, "type"), false);
  assert.equal(Object.hasOwn(swordVirt.system, "rarity"), false);
});

test("createNeptuniumEcosystemBridge syncs Quick Insert & Truesight cleanly and keeps zero overhead when disabled", async () => {
  const { spellEntries, monsterEntries, sourceCatalogEntries } = makeFixtureData();
  const fakeQi = createFakeQuickInsert([
    { __bifrost: true, coldFish: true, uuid: "Compendium.cold-fish.spells.Item.foreign", name: "Cold Fish Foreign" },
    new CompendiumSearchItem(
      { collection: "dnd5e.spells24", title: "SRD Spells", metadata: { id: "dnd5e.spells24", name: "spells24", type: "Item" } },
      { _id: "native1", name: "Magic Missile", type: "spell", system: {} },
    ),
  ]);
  const fakeTs = createFakeTruesightApi();

  let fetchCalls = 0;
  let browseAllowed = true;
  let nameMode = "zh";
  let entitiesMode = "all";
  let librariesMode = "all";
  let activeSnapshotId = null;
  const openedBrowsers = [];
  const worldActors = [];

  const bridge = createNeptuniumEcosystemBridge({
    snapshotClient: /** @type {any} */ ({
      async fetchSpellIndex() { fetchCalls += 1; return spellEntries; },
      async fetchMonsterIndex() { fetchCalls += 1; return monsterEntries; },
      async fetchSourceCatalog() { fetchCalls += 1; return sourceCatalogEntries; },
    }),
    importer: /** @type {any} */ ({
      async resolveActiveContext() {
        return { snapshotId: activeSnapshotId, storePath: "neptunium-snapshots" };
      },
      async loadRecordForKey(key) {
        return { record: { key }, snapshotId: activeSnapshotId };
      },
      async prepareSpellDocument(record) {
        return {
          document: {
            _id: "tmpSpell1",
            name: "火球术",
            type: "spell",
            img: "icons/fireball.webp",
            _stats: { compendiumSource: buildVirtualCompendiumUuid("spell", record.key) },
            system: { identifier: "fireball", source: { book: "PHB", rules: "2014" } },
            flags: { neptunium: { key: record.key, prop: "spell" } },
          },
        };
      },
      async loadMonsterRecordForKey(key) {
        return { record: { key }, snapshotId: activeSnapshotId };
      },
      async prepareMonsterDocument(record) {
        return {
          document: {
            name: "地精",
            type: "npc",
            img: "icons/goblin.webp",
            _stats: { compendiumSource: buildVirtualCompendiumUuid("monster", record.key) },
            system: { identifier: "goblin", source: { book: "MM", rules: "2024" } },
            flags: { neptunium: { key: record.key, prop: "monster" } },
          },
          spellReferences: [],
        };
      },
    }),
    getSettings: () => ({
      activeSnapshotId,
      snapshotStorePath: "neptunium-snapshots",
      defaultNameMode: /** @type {any} */ (nameMode),
      defaultDescriptionLanguage: "zh",
      localMechanicsReuseMode: "all",
      allowPlayerBrowse: true,
      globalSearchEntities: /** @type {any} */ (entitiesMode),
      globalSearchLibraries: /** @type {any} */ (librariesMode),
    }),
    canBrowse: () => browseAllowed,
    canCreateWorldActor: () => true,
    openBrowser: async opts => { openedBrowsers.push(opts); },
    localize: key => key,
    getQuickInsert: () => /** @type {any} */ (fakeQi.api),
    getTruesightApi: () => fakeTs.api,
    getWorldCollection: docType => (docType === "Actor" ? worldActors : []),
    getLang: () => "cn",
  });

  // 1. No active snapshot -> 0 fetches, 0 injections
  const emptySummary = await bridge.syncEcosystem();
  assert.equal(fetchCalls, 0);
  assert.equal(emptySummary.quickInsertCount, 0);
  assert.equal(emptySummary.truesightRegistered, false);

  // 2. Activate snapshot -> fetches indexes once and injects 4 items (2 spells + 2 monsters)
  activeSnapshotId = "snap-eco";
  const readySummary = await bridge.syncEcosystem();
  assert.equal(fetchCalls, 3);
  assert.equal(readySummary.quickInsertCount, 4);
  assert.equal(readySummary.truesightRegistered, true);
  assert.equal(readySummary.publicationCount, 1);

  const fireballQiUuid = buildVirtualCompendiumUuid("spell", "spell|phb|fireball");
  assert.deepEqual(bridge.lookupVirtualEntry(fireballQiUuid), { prop: "spell", key: "spell|phb|fireball" });
  const fireballQiItem = fakeQi.byUuid.get(fireballQiUuid);
  assert.ok(fireballQiItem);
  assert.equal(fireballQiItem instanceof CompendiumSearchItem, true);
  assert.equal(fireballQiItem.neptunium, true);
  assert.equal(fireballQiItem.__bifrost, true);
  assert.equal(fireballQiItem.name, "火球术");
  // Unimported entry never leaks dangling virtual UUID in journalLink
  assert.equal(fireballQiItem.journalLink, "火球术");
  assert.ok(fireballQiItem.tagline.includes("PHB'14"));
  assert.ok(fireballQiItem.tagline.includes("Fireball"));
  assert.ok(fireballQiItem.tagline.includes("bilingual") || fireballQiItem.tagline.includes("双语"));
  await fireballQiItem.show();
  assert.deepEqual(openedBrowsers.pop(), { tab: "spells", key: "spell|phb|fireball" });

  // Monster journalLink & dragData reuse visible world actor once imported
  const goblinQiUuid = buildVirtualCompendiumUuid("monster", "monster|xmm|goblin");
  const goblinQiItem = fakeQi.byUuid.get(goblinQiUuid);
  assert.equal(goblinQiItem.journalLink, "地精");
  assert.equal(goblinQiItem.dragData.neptunium, true);
  worldActors.push({
    id: "worldGoblin1",
    uuid: "Actor.worldGoblin1",
    name: "地精",
    visible: true,
    flags: { neptunium: { prop: "monster", key: "monster|xmm|goblin", snapshotId: "snap-eco" } },
  });
  assert.equal(goblinQiItem.journalLink, "@UUID[Actor.worldGoblin1]{地精}");
  assert.deepEqual(goblinQiItem.dragData, { type: "Actor", uuid: "Actor.worldGoblin1" });
  await goblinQiItem.show();
  assert.deepEqual(openedBrowsers.pop(), { tab: "monsters", key: "monster|xmm|goblin" });

  // Truesight pack specs & getDocument strips virtual provenance
  const tsPacks = fakeTs.packs.get("neptunium");
  assert.equal(tsPacks.size, 2);
  const tsSpellPack = tsPacks.get(NEPTUNIUM_SPELL_PACK_ID);
  assert.ok(tsSpellPack);
  assert.equal(tsSpellPack.metadata.flags.truesight.delivery, "fallback");
  assert.equal(tsPacks.get(NEPTUNIUM_MONSTER_PACK_ID)?.metadata?.flags?.truesight?.delivery, "fallback");
  assert.equal(tsSpellPack.visible, true);
  browseAllowed = false;
  assert.equal(tsSpellPack.visible, false);
  browseAllowed = true;
  const fireballDoc = await tsSpellPack.getDocument(buildVirtualEntryId("spell|phb|fireball"));
  assert.equal(fireballDoc._stats?.compendiumSource, undefined);

  // 3. Name mode change triggers revisionKey update without refetching if cached or updates QI item name
  nameMode = "bilingual";
  await bridge.syncEcosystem();
  assert.equal(fakeQi.byUuid.get(fireballQiUuid).name, "火球术 Fireball");

  // 4. Quick Insert index rebuild -> onQuickInsertIndexCompleted re-injects synchronously
  fakeQi.rebuild([
    new CompendiumSearchItem(
      { collection: "dnd5e.spells24", title: "SRD Spells", metadata: { id: "dnd5e.spells24", name: "spells24", type: "Item" } },
      { _id: "native1", name: "Magic Missile", type: "spell", system: {} },
    ),
  ]);
  assert.equal(fakeQi.byUuid.has(fireballQiUuid), false);
  const reInjected = bridge.onQuickInsertIndexCompleted(/** @type {any} */ (fakeQi.api));
  assert.equal(reInjected, 4);
  assert.equal(fakeQi.byUuid.get(fireballQiUuid)?.name, "火球术 Fireball");

  // 5. Scope narrowing to spells+official filters out monsters and KCCC, removes stale Truesight pub
  entitiesMode = "spells";
  librariesMode = "official";
  const narrowed = await bridge.syncEcosystem();
  assert.equal(narrowed.quickInsertCount, 1);
  assert.equal(bridge.lookupVirtualEntry(goblinQiUuid), null);
  assert.equal(fakeTs.packs.get("neptunium").size, 1);
  assert.equal(narrowed.publicationCount, 0);

  // 6. Disabling clears Quick Insert & unregisters Truesight cleanly
  entitiesMode = "none";
  const disabled = await bridge.syncEcosystem();
  assert.equal(disabled.quickInsertCount, 0);
  assert.equal(disabled.truesightRegistered, false);
  assert.equal(fakeTs.packs.has("neptunium"), false);
  assert.equal(fakeTs.publications.has("neptunium"), false);
});

test("Quick Insert and virtual packs use the snapshot icon without consulting installed indexes or compose members", async () => {
  const { spellEntries } = makeFixtureData();
  const entry = spellEntries[0];
  const pack = { collection: "dnd5e.spells", documentName: "Item", metadata: { type: "Item" }, getIndex: () => assert.fail("pack scan") };
  const namesake = new CompendiumSearchItem(pack, { _id: "srdFireball", name: entry.englishName, type: "spell", img: "icons/other.webp" });
  const qi = createFakeQuickInsert([namesake]);
  const ts = createFakeTruesightApi();
  const snapshotClient = { fetchSpellIndex: async () => [entry] };
  const getSettings = () => ({ activeSnapshotId: "icons", snapshotStorePath: "store", defaultNameMode: "en",
    globalSearchEntities: "spells", globalSearchLibraries: "all", localMechanicsReuseMode: "all" });
  const importer = createSpellImporter({ snapshotClient, getSettings,
    getPacks: () => assert.fail("no pack enumeration for search rows"), getTruesightCatalog: () => assert.fail("no circular catalog read") });
  const bridge = createNeptuniumEcosystemBridge({ snapshotClient, importer, getSettings, canBrowse: () => true,
    getQuickInsert: () => qi.api, getTruesightApi: () => ts.api });
  assert.equal((await bridge.syncEcosystem()).quickInsertCount, 1);
  const virtual = reconstructSpellIndexShape(entry);
  assert.equal(qi.byUuid.get(virtual.uuid).img, virtual.img);
  assert.equal(ts.packs.get("neptunium").get("neptunium.spells").index.get(virtual._id).img, virtual.img);
  assert.notEqual(virtual.img, namesake.img);
});

test("createNeptuniumEcosystemBridge performs atomic in-place snapshot switch and tears down on fetch failure", async () => {
  const { spellEntries, monsterEntries, sourceCatalogEntries } = makeFixtureData();
  const fakeQi = createFakeQuickInsert();
  const fakeTs = createFakeTruesightApi();
  let registerPackCalls = 0;
  let unregisterPackCalls = 0;
  const origRegister = fakeTs.api.catalog.registerPackProvider;
  const origUnregister = fakeTs.api.catalog.unregisterPackProvider;
  fakeTs.api.catalog.registerPackProvider = (id, specs) => {
    registerPackCalls += 1;
    return origRegister(id, specs);
  };
  fakeTs.api.catalog.unregisterPackProvider = id => {
    unregisterPackCalls += 1;
    return origUnregister(id);
  };

  let activeSnapshotId = "snap-v1";
  let shouldFailFetch = false;
  let failAll = false;
  const bridge = createNeptuniumEcosystemBridge({
    snapshotClient: /** @type {any} */ ({
      async fetchSpellIndex(_store, id) {
        if (shouldFailFetch) throw new Error(`fetch failed for ${id}`);
        return id === "snap-v1" ? [spellEntries[0]] : spellEntries;
      },
      async fetchMonsterIndex() { if (failAll) throw new Error("monster unavailable"); return monsterEntries; },
      async fetchSourceCatalog() { return sourceCatalogEntries; },
    }),
    importer: /** @type {any} */ ({
      async resolveActiveContext() {
        return { snapshotId: activeSnapshotId, storePath: "neptunium-snapshots" };
      },
    }),
    getSettings: () => ({
      activeSnapshotId,
      snapshotStorePath: "neptunium-snapshots",
      defaultNameMode: "zh",
      defaultDescriptionLanguage: "zh",
      localMechanicsReuseMode: "all",
      allowPlayerBrowse: true,
      globalSearchEntities: "all",
      globalSearchLibraries: "all",
    }),
    canBrowse: () => true,
    canCreateWorldActor: () => true,
    openBrowser: async () => {},
    localize: key => key,
    getQuickInsert: () => /** @type {any} */ (fakeQi.api),
    getTruesightApi: () => fakeTs.api,
  });

  const first = await bridge.syncEcosystem();
  assert.equal(first.quickInsertCount, 3);
  assert.equal(first.truesightRegistered, true);
  assert.equal(registerPackCalls, 1);
  assert.equal(unregisterPackCalls, 0);

  // Switch snapshot atomically via invalidateCache + syncEcosystem: no unregisterPackProvider churn!
  bridge.invalidateCache();
  activeSnapshotId = "snap-v2";
  const second = await bridge.syncEcosystem();
  assert.equal(second.quickInsertCount, 4);
  assert.equal(second.truesightRegistered, true);
  assert.equal(registerPackCalls, 2);
  assert.equal(unregisterPackCalls, 0);

  // Failed sync after invalidation tears down stale provider registrations cleanly
  bridge.invalidateCache();
  activeSnapshotId = "snap-broken";
  shouldFailFetch = true;
  const partial = await bridge.syncEcosystem();
  assert.deepEqual(partial.failedIndexes, ["spell"]);
  assert.equal(partial.quickInsertCount, monsterEntries.length);
  failAll = true;
  await assert.rejects(() => bridge.syncEcosystem(), /fetch failed for snap-broken/);
  assert.equal(unregisterPackCalls, 1);
  assert.equal(fakeTs.packs.has("neptunium"), false);
  assert.equal(bridge.getStatusSummary().truesightRegistered, false);
});

test("drop interceptors handle transient spells, monster world reuse + concurrency dedupe, permissions, and Cold Fish coexistence", async () => {
  const { spellEntries, monsterEntries } = makeFixtureData();

  class MockItem {
    constructor(data) {
      this.data = data;
      this.name = data.name;
      this.type = data.type;
    }
    static async fromDropData(data) {
      return { fallbackItem: true, data };
    }
  }

  class MockActor {
    constructor(data) {
      this.data = data;
      this.name = data.name;
      this.type = data.type;
    }
    static async fromDropData(data) {
      return { fallbackActor: true, data };
    }
  }

  // Install a Cold Fish-like drop interceptor first to prove coexistence on the same Document classes
  installDocumentDropInterceptor({
    symbolKey: "coldFish.wrappedFromDropData",
    packageId: "cold-fish",
    documentTypes: ["Item", "Actor"],
    getTargets: docType => (docType === "Item" ? [MockItem] : [MockActor]),
    match: data => (data && data.coldFish === true ? data : null),
    handle: async ({ matched }) => ({ coldFishHandled: true, id: matched.id }),
  });

  const worldActors = [];
  const notifications = [];
  let canCreateActor = true;
  let monsterImportCalls = 0;

  const bridge = createNeptuniumEcosystemBridge({
    snapshotClient: /** @type {any} */ ({
      async fetchSpellIndex() { return spellEntries; },
      async fetchMonsterIndex() { return monsterEntries; },
      async fetchSourceCatalog() { return []; },
    }),
    importer: /** @type {any} */ ({
      async resolveActiveContext() {
        return { snapshotId: "snap-drop", storePath: "neptunium-snapshots" };
      },
      async loadRecordForKey(key) {
        return { record: { key }, snapshotId: "snap-drop" };
      },
      async prepareSpellDocument(record, { snapshotId }) {
        return {
          document: {
            name: "火球术",
            type: "spell",
            img: "icons/fireball.webp",
            _stats: { compendiumSource: buildVirtualCompendiumUuid("spell", record.key) },
            system: { identifier: "fireball", source: { book: "PHB", rules: "2014" } },
            flags: { neptunium: { prop: "spell", key: record.key, snapshotId } },
          },
        };
      },
      async loadMonsterRecordForKey(key) {
        await new Promise(resolve => setTimeout(resolve, 15));
        return { record: { key }, snapshotId: "snap-drop" };
      },
      async prepareMonsterDocument(record, { snapshotId }) {
        return {
          document: {
            name: "地精",
            type: "npc",
            img: "icons/goblin.webp",
            _stats: { compendiumSource: buildVirtualCompendiumUuid("monster", record.key) },
            system: { identifier: "goblin", source: { book: "XMM", rules: "2024" } },
            flags: { neptunium: { prop: "monster", key: record.key, snapshotId } },
          },
          spellReferences: ["spell|xphb|fireball"],
        };
      },
      async importMonsterData(doc, targetId, spellRefs, { snapshotId }) {
        assert.equal(targetId, "world");
        assert.deepEqual(spellRefs, ["spell|xphb|fireball"]);
        assert.equal(doc._stats?.compendiumSource, undefined);
        monsterImportCalls += 1;
        const created = {
          id: `actor-${monsterImportCalls}`,
          uuid: `Actor.actor-${monsterImportCalls}`,
          visible: true,
          ...doc,
          flags: {
            neptunium: { prop: "monster", key: doc.flags.neptunium.key, snapshotId },
          },
        };
        worldActors.push(created);
        return created;
      },
    }),
    getSettings: () => ({
      activeSnapshotId: "snap-drop",
      snapshotStorePath: "neptunium-snapshots",
      defaultNameMode: "zh",
      defaultDescriptionLanguage: "zh",
      localMechanicsReuseMode: "all",
      allowPlayerBrowse: true,
      globalSearchEntities: "all",
      globalSearchLibraries: "all",
    }),
    canBrowse: () => true,
    canCreateWorldActor: () => canCreateActor,
    openBrowser: async () => {},
    localize: key => key,
    notify: (level, msg) => notifications.push({ level, msg }),
    getQuickInsert: () => /** @type {any} */ ({ searchLib: { index: { everything: [] }, addItem() {}, removeItem() {} } }),
    getTruesightApi: () => undefined,
    getWorldCollection: docType => (docType === "Actor" ? worldActors : []),
    getDocumentDropTargets: docType => (docType === "Item" ? [MockItem] : [MockActor]),
  });

  await bridge.syncEcosystem();
  bridge.installDropInterceptors();

  // 1. Player without world Actor creation permission can STILL drop a spell cleanly onto their sheet (transient Item)
  canCreateActor = false;
  const transientSpell = await MockItem.fromDropData({
    type: "Item",
    uuid: buildVirtualCompendiumUuid("spell", "spell|phb|fireball"),
  });
  assert.ok(transientSpell instanceof MockItem);
  assert.equal(transientSpell.name, "火球术");
  assert.equal(transientSpell.data._stats?.compendiumSource, undefined);

  // 2. Dropping a monster without permission warns & returns null
  const deniedActor = await MockActor.fromDropData(buildNeptuniumDragData({
    prop: "monster",
    key: "monster|xmm|goblin",
    uuid: buildVirtualCompendiumUuid("monster", "monster|xmm|goblin"),
    snapshotId: "snap-drop",
  }));
  assert.equal(deniedActor, null);
  assert.equal(notifications[0]?.level, "warn");
  assert.equal(notifications[0]?.msg, "NEPTUNIUM.Error.ActorCreateDenied");

  // 3. Concurrent monster drops deduplicate into a SINGLE world Actor creation
  canCreateActor = true;
  const monsterPayload = buildNeptuniumDragData({
    prop: "monster",
    key: "monster|xmm|goblin",
    uuid: buildVirtualCompendiumUuid("monster", "monster|xmm|goblin"),
    snapshotId: "snap-drop",
  });
  const [dropA, dropB] = await Promise.all([
    MockActor.fromDropData(monsterPayload),
    MockActor.fromDropData(monsterPayload),
  ]);
  assert.equal(monsterImportCalls, 1);
  assert.equal(dropA.uuid, "Actor.actor-1");
  assert.equal(dropB.uuid, "Actor.actor-1");

  // 4. Subsequent drop reuses existing visible world Actor without re-importing
  const dropC = await MockActor.fromDropData(monsterPayload);
  assert.equal(monsterImportCalls, 1);
  assert.equal(dropC.uuid, "Actor.actor-1");

  // 5. Cold Fish and normal Foundry payloads still pass cleanly through the shared chain
  const cfRes = await MockItem.fromDropData({ coldFish: true, type: "Item", id: "cf-1" });
  assert.deepEqual(cfRes, { coldFishHandled: true, id: "cf-1" });
  const foundryRes = await MockItem.fromDropData({ type: "Item", uuid: "Compendium.dnd5e.spells24.Item.native1" });
  assert.equal(foundryRes.fallbackItem, true);
});

test("drop interceptors register Neptunium-owned MIXED libWrapper wrappers when lib-wrapper is active", async () => {
  class MockItem {
    static async fromDropData(data) {
      return { fallbackItem: true, data };
    }
  }
  class MockActor {
    static async fromDropData(data) {
      return { fallbackActor: true, data };
    }
  }

  const registrations = [];
  const directAssignments = [];
  const libWrapper = {
    register(packageId, target, fn, type) {
      registrations.push({ packageId, target, type });
      const owner = target.split(".").slice(0, -1).reduce((scope, key) => scope?.[key], globalThis);
      const original = owner.fromDropData;
      const dispatch = function (...args) {
        return fn.call(this, (...next) => original.apply(this, next), ...args);
      };
      Object.defineProperty(owner, "fromDropData", {
        configurable: true,
        get: () => dispatch,
        set: value => directAssignments.push(value),
      });
    },
  };
  const providersKey = Symbol.for("bifrost.dropInterceptor.libWrapperProviders");
  const globals = {
    game: { modules: new Map([["lib-wrapper", { active: true }]]) },
    libWrapper,
    CONFIG: { Item: { documentClass: MockItem }, Actor: { documentClass: MockActor } },
    [providersKey]: undefined,
  };
  const previous = new Map(Reflect.ownKeys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const key of Reflect.ownKeys(globals)) {
    Object.defineProperty(globalThis, key, { value: globals[key], configurable: true, writable: true });
  }

  try {
    const notifications = [];
    const bridge = createNeptuniumEcosystemBridge({
      snapshotClient: /** @type {any} */ ({}),
      importer: /** @type {any} */ ({}),
      getSettings: () => ({
        activeSnapshotId: "snap-lw",
        snapshotStorePath: "neptunium-snapshots",
        defaultNameMode: "zh",
        defaultDescriptionLanguage: "zh",
        localMechanicsReuseMode: "off",
        allowPlayerBrowse: true,
        globalSearchEntities: "none",
        globalSearchLibraries: "all",
      }),
      canBrowse: () => false,
      canCreateWorldActor: () => true,
      openBrowser: async () => {},
      localize: key => key,
      notify: (level, msg) => notifications.push({ level, msg }),
      getQuickInsert: () => undefined,
      getTruesightApi: () => undefined,
    });

    assert.equal(bridge.installDropInterceptors(), 2);
    assert.equal(bridge.installDropInterceptors(), 0);
    assert.deepEqual(registrations, [
      { packageId: "neptunium", target: "CONFIG.Item.documentClass.fromDropData", type: "MIXED" },
      { packageId: "neptunium", target: "CONFIG.Actor.documentClass.fromDropData", type: "MIXED" },
    ]);
    assert.deepEqual(directAssignments, []);

    // A Neptunium payload reaches the Neptunium handler (here denied by permissions) without chaining further.
    const denied = await MockItem.fromDropData(buildNeptuniumDragData({
      prop: "spell",
      key: "spell|phb|fireball",
      uuid: buildVirtualCompendiumUuid("spell", "spell|phb|fireball"),
      snapshotId: "snap-lw",
    }));
    assert.equal(denied, null);
    assert.deepEqual(notifications, [{ level: "warn", msg: "NEPTUNIUM.Error.Forbidden" }]);

    // Native payloads pass through to the wrapped implementation.
    const native = await MockActor.fromDropData({ type: "Actor", uuid: "Actor.native" });
    assert.equal(native.fallbackActor, true);
  } finally {
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  }
});

test("drop interceptors resolve adaptive (<256) shard buckets via manifest when global search cache is empty", async () => {
  const spellKey = "spell|phb|en:fireball";
  const monsterKey = "monster|mm|en:goblin";
  // Adaptive bucket counts (1 for spell -> always "00"; 4 for monster -> 00..03, distinct from 256-bucket!)
  assert.notEqual(shardBucket(spellKey, 256), "00");
  const adaptiveMonsterBucket = shardBucket(monsterKey, 4);

  const manifest = {
    schemaVersion: 1,
    id: "snap-adaptive",
    createdAt: "2026-11-30T00:00:00.000Z",
    entityTypes: ["spell", "monster"],
    shardingMode: "adaptive",
    shardBucketsByType: { spell: 1, monster: 4 },
    contentHash: "c".repeat(64),
    sources: { english: { kind: "local-zip" }, chinese: { kind: "local-5etools-zh" } },
    counts: { total: 2, bilingual: 2, enOnly: 0, zhOnly: 0, conflicts: 0, withSideData: 0 },
  };

  const spellRecord = {
    identity: {
      key: spellKey,
      prop: "spell",
      source: "PHB",
      rulesEdition: "2014",
      library: "official",
      pairingStatus: "bilingual",
      englishName: "Fireball",
      chineseName: "火球术",
    },
    english: {
      name: "Fireball",
      source: "PHB",
      level: 3,
      school: "V",
      time: [{ number: 1, unit: "action" }],
      range: { type: "point", distance: { type: "feet", amount: 150 } },
      components: { v: true, s: true, m: "bat guano" },
      duration: [{ type: "instant" }],
      entries: ["A bright streak flashes."],
    },
    chinese: {
      name: "火球术",
      ENG_name: "Fireball",
      source: "PHB",
      level: 3,
      school: "V",
      entries: ["一道明亮的闪光飞射而出。"],
    },
    sideData: null,
    conflicts: [],
  };

  const monsterRecord = {
    identity: {
      key: monsterKey,
      prop: "monster",
      source: "MM",
      rulesEdition: "2014",
      library: "official",
      pairingStatus: "bilingual",
      englishName: "Goblin",
      chineseName: "地精",
    },
    english: {
      name: "Goblin",
      source: "MM",
      size: ["S"],
      type: { type: "humanoid", tags: ["goblinoid"] },
      alignment: ["N", "E"],
      ac: [15],
      hp: { average: 7, formula: "2d6" },
      speed: { walk: 30 },
      str: 8, dex: 14, con: 10, int: 10, wis: 8, cha: 8,
      cr: "1/4",
      action: [{ name: "Scimitar", entries: ["{@atk mw} {@hit 4} to hit, reach 5 ft., one target. {@h}5 ({@damage 1d6 + 2}) slashing damage."] }],
    },
    chinese: {
      name: "地精",
      ENG_name: "Goblin",
      source: "MM",
      action: [{ name: "弯刀", ENG_name: "Scimitar", entries: ["{@atk mw} 命中{@hit 4}，触及5尺，单一目标。{@h}5（{@damage 1d6 + 2}）挥砍伤害。"] }],
    },
    sideData: null,
    conflicts: [],
  };

  const fetchedUrls = [];
  const snapshotClient = createSnapshotClient({
    fetchImpl: /** @type {typeof fetch} */ (async url => {
      fetchedUrls.push(url);
      if (url === "/neptunium-snapshots/snap-adaptive/manifest.json") {
        return { ok: true, status: 200, async json() { return manifest; } };
      }
      if (url === "/neptunium-snapshots/snap-adaptive/shards/spell/00.json") {
        return { ok: true, status: 200, async json() { return { [spellKey]: spellRecord }; } };
      }
      if (url === `/neptunium-snapshots/snap-adaptive/shards/monster/${adaptiveMonsterBucket}.json`) {
        return { ok: true, status: 200, async json() { return { [monsterKey]: monsterRecord }; } };
      }
      return { ok: false, status: 404, async json() { return {}; } };
    }),
  });

  const createdActors = [];
  const importer = createSpellImporter({
    snapshotClient,
    getSettings: () => ({
      activeSnapshotId: "snap-other",
      snapshotStorePath: "neptunium-snapshots",
      defaultNameMode: "zh",
      defaultDescriptionLanguage: "zh",
      localMechanicsReuseMode: "off",
    }),
    canCreateWorldActor: () => true,
    createActor: async doc => {
      const actor = { id: "actor-adaptive-1", uuid: "Actor.actor-adaptive-1", visible: true, ...doc };
      createdActors.push(actor);
      return actor;
    },
  });

  class AdaptiveItem {
    constructor(data) { this.data = data; this.name = data.name; }
    static async fromDropData(data) { return data; }
  }
  class AdaptiveActor {
    constructor(data) { this.data = data; this.name = data.name; }
    static async fromDropData(data) { return data; }
  }

  // Note: syncEcosystem is NOT called (simulating Quick Insert/Truesight disabled or globalSearchEntities="none")
  const bridge = createNeptuniumEcosystemBridge({
    snapshotClient,
    importer,
    getSettings: () => ({
      activeSnapshotId: "snap-other",
      snapshotStorePath: "neptunium-snapshots",
      defaultNameMode: "zh",
      defaultDescriptionLanguage: "zh",
      localMechanicsReuseMode: "off",
      allowPlayerBrowse: true,
      globalSearchEntities: "none",
      globalSearchLibraries: "all",
    }),
    canBrowse: () => true,
    canCreateWorldActor: () => true,
    openBrowser: async () => {},
    localize: key => key,
    notify: () => {},
    getQuickInsert: () => undefined,
    getTruesightApi: () => undefined,
    getWorldCollection: docType => (docType === "Actor" ? createdActors : []),
    getDocumentDropTargets: docType => (docType === "Item" ? [AdaptiveItem] : [AdaptiveActor]),
  });

  bridge.installDropInterceptors();

  // Payload carries explicit snapshotId="snap-adaptive" (different from activeSnapshotId="snap-other")
  const droppedSpell = await AdaptiveItem.fromDropData(buildNeptuniumDragData({
    prop: "spell",
    key: spellKey,
    uuid: buildVirtualCompendiumUuid("spell", spellKey),
    snapshotId: "snap-adaptive",
  }));
  assert.ok(droppedSpell instanceof AdaptiveItem);
  assert.equal(droppedSpell.name, "火球术");
  assert.equal(droppedSpell.data.flags.neptunium.snapshotId, "snap-adaptive");
  assert.ok(fetchedUrls.includes("/neptunium-snapshots/snap-adaptive/shards/spell/00.json"));

  // A drag from the browser converts with the name mode its preview showed instead of the default setting
  const droppedEnglishSpell = await AdaptiveItem.fromDropData(buildNeptuniumDragData({
    prop: "spell",
    key: spellKey,
    uuid: buildVirtualCompendiumUuid("spell", spellKey),
    snapshotId: "snap-adaptive",
    nameMode: "en",
  }));
  assert.equal(droppedEnglishSpell.name, "Fireball");

  const droppedMonster = await AdaptiveActor.fromDropData(buildNeptuniumDragData({
    prop: "monster",
    key: monsterKey,
    uuid: buildVirtualCompendiumUuid("monster", monsterKey),
    snapshotId: "snap-adaptive",
  }));
  assert.equal(droppedMonster.uuid, "Actor.actor-adaptive-1");
  assert.equal(droppedMonster.name, "地精");
  assert.ok(fetchedUrls.includes(`/neptunium-snapshots/snap-adaptive/shards/monster/${adaptiveMonsterBucket}.json`));
});

test(
  "real Truesight and Slow Insert sibling modules resolve Neptunium publications, grouping, and filters cleanly",
  { skip: !HAS_SIBLINGS },
  async () => {
    registerLoader(pathToFileURL(SIBLING_SLOW_INSERT_LOADER).href);
    const { buildPublicationCatalog } = await import(pathToFileURL(SIBLING_TRUESIGHT_PUBLICATIONS).href);
    const { buildGroupingCatalog, calculateGrouping } = await import(pathToFileURL(SIBLING_TRUESIGHT_IDENTITY).href);
    const { filterItemData } = await import(pathToFileURL(SIBLING_SLOW_INSERT_FILTERS).href);
    const { groupSearchResults, matchingMembers, groupMembers, normalizeGrouping } = await import(pathToFileURL(SIBLING_SLOW_INSERT_GROUPING).href);

    const { fireballEntry, customSpellEntry, goblinEntry, dragonEntry, sourceCatalogEntries } = makeFixtureData();
    const xphbFireballEntry = {
      ...fireballEntry,
      key: "spell|xphb|fireball",
      source: "XPHB",
      rulesEdition: "2024",
    };

    const fireballVirt = reconstructSpellIndexShape(fireballEntry, { nameMode: "zh" });
    const xphbFireballVirt = reconstructSpellIndexShape(xphbFireballEntry, { nameMode: "zh" });
    const kcccSpellVirt = reconstructSpellIndexShape(customSpellEntry, { nameMode: "zh" });
    const goblinVirt = reconstructMonsterIndexShape(goblinEntry, { nameMode: "zh" });
    const dragonVirt = reconstructMonsterIndexShape(dragonEntry, { nameMode: "zh" });

    // Baseline catalog (excluding Neptunium provider) used for collision guard
    const baselineCatalog = buildPublicationCatalog({});
    const neptuniumPubs = buildNeptuniumTruesightPublications(
      [
        { source: "PHB", library: "official" },
        { source: "XPHB", library: "official" },
        { source: "KCCC", library: "third-party" },
      ],
      createSourceCatalogLookup(sourceCatalogEntries),
      { lang: "cn", isKnownTerm: term => baselineCatalog.lookup(term).length > 0 },
    );

    const packs = new Map([
      [NEPTUNIUM_SPELL_PACK_ID, {
        collection: NEPTUNIUM_SPELL_PACK_ID,
        title: "Neptunium Spells",
        visible: true,
        metadata: { id: NEPTUNIUM_SPELL_PACK_ID, name: "spells", label: "Neptunium Spells", type: "Item", packageType: "module", packageName: "neptunium", flags: { truesight: { delivery: "fallback" } } },
      }],
      [NEPTUNIUM_MONSTER_PACK_ID, {
        collection: NEPTUNIUM_MONSTER_PACK_ID,
        title: "Neptunium Monsters",
        visible: true,
        metadata: { id: NEPTUNIUM_MONSTER_PACK_ID, name: "monsters", label: "Neptunium Monsters", type: "Actor", packageType: "module", packageName: "neptunium", flags: { truesight: { delivery: "fallback" } } },
      }],
      ["cold-fish.phb-spells", {
        collection: "cold-fish.phb-spells",
        title: "Cold PHB Spells",
        visible: true,
        metadata: { id: "cold-fish.phb-spells", name: "phb-spells", label: "Cold PHB Spells", type: "Item", packageType: "module", packageName: "cold-mod", flags: { truesight: { delivery: "cold" } } },
      }],
      ["dnd5e.spells", {
        collection: "dnd5e.spells",
        title: "SRD Spells",
        visible: true,
        metadata: { id: "dnd5e.spells", name: "spells", label: "SRD Spells", type: "Item", packageType: "system", packageName: "dnd5e", flags: { dnd5e: { sourceBook: "SRD 5.1" } } },
      }],
    ]);

    const env = {
      system: { id: "dnd5e" },
      packs,
      publicationProviders: new Map([["neptunium", neptuniumPubs]]),
    };

    const fullCatalog = buildPublicationCatalog(env);
    // Built-in core books MUST remain cleanly resolvable without turning ambiguous
    assert.equal(fullCatalog.lookup("PHB 2014").length, 1);
    assert.equal(fullCatalog.lookup("TCE").length, 1);
    assert.equal(fullCatalog.lookup("XGE").length, 1);
    assert.equal(fullCatalog.lookup("MM 2024").length, 1);
    assert.equal(fullCatalog.lookup("KCCC").length, 1);

    // 1. Truesight grouping: Neptunium PHB'14 Fireball groups with SRD PHB'14 Fireball, isolated from XPHB 2024 Fireball
    const results = [
      {
        item: {
          ...fireballVirt,
          documentType: "Item",
          subType: "spell",
          package: NEPTUNIUM_SPELL_PACK_ID,
        },
      },
      {
        item: {
          uuid: "Compendium.dnd5e.spells.Item.srdFireball14",
          name: "火球术",
          originalName: "Fireball",
          documentType: "Item",
          subType: "spell",
          package: "dnd5e.spells",
          system: {
            identifier: "fireball",
            level: 3,
            school: "evo",
            source: { book: "PHB", rules: "2014" },
          },
        },
      },
      {
        item: {
          ...xphbFireballVirt,
          documentType: "Item",
          subType: "spell",
          package: NEPTUNIUM_SPELL_PACK_ID,
        },
      },
    ];
    const snapshot = calculateGrouping(results, env);
    assert.equal(snapshot.records[fireballVirt.uuid]?.key !== null, true);
    assert.equal(
      snapshot.records[fireballVirt.uuid]?.key,
      snapshot.records["Compendium.dnd5e.spells.Item.srdFireball14"]?.key,
    );
    assert.notEqual(
      snapshot.records[fireballVirt.uuid]?.key,
      snapshot.records[xphbFireballVirt.uuid]?.key,
    );

    // 2. Slow Insert filter classification on Neptunium spell & monster shapes
    const slowEnv = {
      packs,
      publicationProviders: new Map([["neptunium", neptuniumPubs]]),
      sourceCatalog: fullCatalog,
      // Current Slow Insert consumes spell-list membership by exact UUID, not a reference-name join.
      spellClasses: uuid => uuid === fireballVirt.uuid ? ["wizard"] : [],
    };

    const spellData = filterItemData({
      ...kcccSpellVirt,
      documentType: "Item",
      subType: "spell",
      package: NEPTUNIUM_SPELL_PACK_ID,
    }, slowEnv);
    assert.equal(spellData.spell, true);
    assert.deepEqual(spellData.values.level, ["1"]);
    assert.deepEqual(spellData.values.school, ["trs"]);
    assert.deepEqual(spellData.values.casting, ["bonus"]);
    assert.ok(spellData.values.special.includes("concentration"));
    assert.ok(spellData.values.special.includes("ritual"));
    assert.ok(spellData.values.special.includes("costly"));
    assert.ok(spellData.source.keys[0]?.startsWith("book:neptunium:"));

    const fireballSlowData = filterItemData({
      ...fireballVirt,
      documentType: "Item",
      subType: "spell",
      package: NEPTUNIUM_SPELL_PACK_ID,
    }, slowEnv);
    if ("referenceMatched" in fireballSlowData) assert.equal(fireballSlowData.referenceMatched, true);
    else assert.deepEqual(spellData.values.classes, ["unknown"]);
    assert.ok(fireballSlowData.values.classes.includes("wizard"));
    assert.ok(fireballSlowData.values.mundane.includes("concentration"));
    assert.ok(fireballSlowData.values.mundane.includes("costly"));

    const goblinSlowData = filterItemData({
      ...goblinVirt,
      documentType: "Actor",
      subType: "npc",
      package: NEPTUNIUM_MONSTER_PACK_ID,
    }, slowEnv);
    assert.equal(goblinSlowData.monster, true);
    assert.equal(goblinSlowData.cr, 0.25);
    assert.deepEqual(goblinSlowData.values.size, ["sm"]);
    assert.deepEqual(goblinSlowData.values.creatureType, ["humanoid"]);
    assert.deepEqual(goblinSlowData.values.legendary, ["no"]);
    assert.deepEqual(goblinSlowData.values.source, ["book:mm25"]);

    const dragonSlowData = filterItemData({
      ...dragonVirt,
      documentType: "Actor",
      subType: "npc",
      package: NEPTUNIUM_MONSTER_PACK_ID,
    }, slowEnv);
    assert.equal(dragonSlowData.cr, 10);
    assert.deepEqual(dragonSlowData.values.size, ["huge"]);
    assert.deepEqual(dragonSlowData.values.creatureType, ["construct"]);
    assert.deepEqual(dragonSlowData.values.legendary, ["yes"]);

    // 3. End-to-end delivery-tier prioritization in Slow Insert across Hot SRD (EN) > Cold Fish (ZH) > Neptunium Fallback (ZH)
    const rankedRows = [
      {
        item: {
          ...fireballVirt,
          documentType: "Item",
          subType: "spell",
          package: NEPTUNIUM_SPELL_PACK_ID,
        },
      },
      {
        item: {
          uuid: "Compendium.cold-fish.phb-spells.Item.aaaColdFireball",
          name: "冷库火球术",
          originalName: "Fireball",
          documentType: "Item",
          subType: "spell",
          package: "cold-fish.phb-spells",
          system: {
            identifier: "fireball",
            level: 3,
            school: "evo",
            source: { book: "PHB", rules: "2014" },
          },
        },
      },
      {
        item: {
          uuid: "Compendium.dnd5e.spells.Item.zzzHotSrdFireball",
          name: "Fireball",
          originalName: "Fireball",
          documentType: "Item",
          subType: "spell",
          package: "dnd5e.spells",
          system: {
            identifier: "fireball",
            level: 3,
            school: "evo",
            source: { book: "SRD 5.1", rules: "2014" },
          },
        },
      },
      {
        item: {
          ...kcccSpellVirt,
          documentType: "Item",
          subType: "spell",
          package: NEPTUNIUM_SPELL_PACK_ID,
        },
      },
    ];
    const rankedSnap = calculateGrouping(rankedRows, env);
    const rankedCat = buildGroupingCatalog(rankedRows, env, rankedSnap);
    assert.deepEqual(rankedCat.entries.get(fireballVirt.uuid)?.tags, ["fallback"]);
    assert.deepEqual(rankedCat.entries.get("Compendium.cold-fish.phb-spells.Item.aaaColdFireball")?.tags, ["cold"]);
    assert.deepEqual(rankedCat.entries.get("Compendium.dnd5e.spells.Item.zzzHotSrdFireball")?.tags, []);

    // Exercise the same group/pin boundary on either side of Slow Insert's query/group split.
    const group = (preferences = normalizeGrouping()) => groupMembers
      ? groupMembers(matchingMembers(rankedRows, rankedCat, ""), preferences)
      : groupSearchResults(rankedRows, rankedCat, { preferences });
    const grouped = group();
    const fbGroup = grouped.groups.find(g => g.members.length === 3);
    assert.ok(fbGroup);
    assert.deepEqual(fbGroup.members.map(m => m.uuid), [
      "Compendium.dnd5e.spells.Item.zzzHotSrdFireball",
      "Compendium.cold-fish.phb-spells.Item.aaaColdFireball",
      fireballVirt.uuid,
    ]);
    assert.equal(fbGroup.representative.uuid, "Compendium.dnd5e.spells.Item.zzzHotSrdFireball");

    // Standalone Neptunium entry (not present in hot/cold packs) surfaces naturally
    const kcccGroup = grouped.groups.find(g => g.representative.uuid === kcccSpellVirt.uuid);
    assert.ok(kcccGroup);

    // Explicit pin promotes Neptunium fallback to representative cleanly
    const pinnedGrouped = group(normalizeGrouping({ version: 2, pins: { [fbGroup.key]: fireballVirt.uuid } }));
    const pinnedFb = pinnedGrouped.groups.find(g => g.key === fbGroup.key);
    assert.equal(pinnedFb?.representative.uuid, fireballVirt.uuid);
    assert.equal(pinnedFb?.pinned, true);
  },
);

test(
  "pure-Chinese imported Neptunium documents connect cleanly to Truesight identity/name-review and fvtt-zh-aliases Medkit lookup even when Neptunium is inactive",
  { skip: !HAS_ALIAS_SIBLINGS },
  async () => {
    registerLoader(pathToFileURL(SIBLING_SLOW_INSERT_LOADER).href);
    const { buildPublicationCatalog } = await import(pathToFileURL(SIBLING_TRUESIGHT_PUBLICATIONS).href);
    const { calculateGrouping } = await import(pathToFileURL(SIBLING_TRUESIGHT_IDENTITY).href);
    const { nameEvidence: reviewNameEvidence } = await import(pathToFileURL(SIBLING_TRUESIGHT_NAME_REVIEW).href);
    const { core: namesCore } = await import(pathToFileURL(SIBLING_TRUESIGHT_NAMES_API).href);
    const { installLookupFallback } = await import(pathToFileURL(SIBLING_ZH_ALIASES_MEDKIT).href);

    // 1. Convert a pure-Chinese spell via real convertSpellRecord (nameMode: "zh" -> no Babele flags, no English in name!)
    const { document: importedFireball } = convertSpellRecord({
      identity: {
        key: "spell|phb|en:fireball",
        prop: "spell",
        source: "PHB",
        rulesEdition: "2014",
        library: "official",
        pairingStatus: "bilingual",
        englishName: "Fireball",
        chineseName: "火球术",
      },
      pairingStatus: "bilingual",
      english: {
        name: "Fireball",
        source: "PHB",
        level: 3,
        school: "V",
        time: [{ number: 1, unit: "action" }],
        range: { type: "point", distance: { type: "feet", amount: 150 } },
        components: { v: true, s: true, m: "bat guano" },
        duration: [{ type: "instant" }],
        entries: ["A bright streak flashes."],
      },
      chinese: {
        name: "火球术",
        ENG_name: "Fireball",
        source: "PHB",
        level: 3,
        school: "V",
        entries: ["一道明亮的闪光飞射而出。"],
      },
      sideData: null,
      conflicts: [],
    }, { snapshotId: "snap-closed-loop", nameMode: "zh", descriptionLanguage: "zh" });

    assert.equal(importedFireball.name, "火球术");
    assert.equal(importedFireball.flags.babele, undefined);
    assert.equal(importedFireball.flags.neptunium.englishName, "Fireball");

    // 2. Simulate world state AFTER Neptunium is deactivated (no virtual pack providers registered)
    const worldItem = {
      ...importedFireball,
      _id: "worldFb1",
      id: "worldFb1",
      uuid: "Item.worldFb1",
      visible: true,
    };
    const packs = new Map([
      ["dnd5e.spells", {
        collection: "dnd5e.spells",
        title: "SRD Spells",
        visible: true,
        documentName: "Item",
        metadata: { id: "dnd5e.spells", name: "spells", label: "SRD Spells", type: "Item", packageType: "system", packageName: "dnd5e", flags: { dnd5e: { sourceBook: "SRD 5.1" } } },
        async getIndex() {
          return new Map([[
            "srdFb1",
            {
              _id: "srdFb1",
              name: "Fireball",
              type: "spell",
              system: { identifier: "fireball", level: 3, school: "evo", source: { book: "SRD 5.1", rules: "2014" } },
            },
          ]]);
        },
      }],
    ]);
    const env = {
      system: { id: "dnd5e" },
      packs,
      items: new Map([["worldFb1", worldItem]]),
      sourceCatalog: buildPublicationCatalog({ system: { id: "dnd5e" }, packs }),
    };

    // Truesight catalog clusters the pure-Chinese World Item with English SRD Fireball!
    const qiRows = [
      {
        item: {
          uuid: "Item.worldFb1",
          name: worldItem.name,
          documentType: "Item",
          subType: "spell",
          flags: worldItem.flags,
          system: worldItem.system,
        },
      },
      {
        item: {
          uuid: "Compendium.dnd5e.spells.Item.srdFb1",
          name: "Fireball",
          documentType: "Item",
          subType: "spell",
          package: "dnd5e.spells",
          system: { identifier: "fireball", level: 3, school: "evo", source: { book: "SRD 5.1", rules: "2014" } },
        },
      },
    ];
    const grouping = calculateGrouping(qiRows, env);
    assert.ok(grouping.records["Item.worldFb1"]?.key);
    assert.equal(grouping.records["Item.worldFb1"]?.key, grouping.records["Compendium.dnd5e.spells.Item.srdFb1"]?.key);

    // Name review extracts flags.neptunium.englishName as original-name evidence
    const reviewEv = reviewNameEvidence(worldItem, worldItem, "Fireball", "fireball");
    assert.ok(reviewEv.some(e => e.source === "original" && e.key === "fireball"));

    // 3. Truesight names + fvtt-zh-aliases Medkit lookup resolve both unambiguous pure-Chinese items and ambiguous collisions
    const corpus = await namesCore.readCorpus({
      packs,
      loadTitleIndex: async () => null,
      loadGrouping: async () => items => new Map(items.map(it => [it.uuid, { key: grouping.records[it.uuid]?.key ?? null, rules: "2014" }])),
      localItems: [
        worldItem,
        // Ambiguous Chinese name "狂暴" on a PC actor where system.identifier was customized/opaque, resolved via flags.neptunium.englishName!
        {
          uuid: "Actor.pc1.Item.rage1",
          name: "狂暴",
          type: "feat",
          actorType: "character",
          flags: { neptunium: { englishName: "Rage" } },
          system: { identifier: "custom-barbarian-feature", source: { rules: "2014" }, type: { value: "class" } },
        },
      ],
    });
    const nameGroups = namesCore.itemGroups(corpus.indexes, corpus.catalogFor, corpus.localItems);
    const plan = namesCore.planAliases({
      pairs: [
        { translatedName: "狂暴", englishName: "Rage", source: "phb#Rage", type: "feat", rules: "2014" },
        { translatedName: "狂暴", englishName: "Berserk", source: "mm#Berserk", type: "feat", rules: "2014" },
      ],
      lookupNames: new Set(["Fireball", "Rage"]),
      groups: nameGroups,
    });

    assert.equal(plan.aliases.get("火球术"), "Fireball");
    assert.equal(plan.aliases.has("狂暴"), false); // blocked globally due to Rage vs Berserk

    // Wire real fvtt-zh-aliases Medkit lookup router
    const compendiumUtils = {
      async getAllAutomations(item) {
        if (item.name === "Fireball") return [{ source: "chris-premades", name: "Fireball" }];
        if (item.name === "Rage") return [{ source: "chris-premades", name: "Rage" }];
        return [];
      },
    };
    const dispose = installLookupFallback({
      compendiumUtils,
      source: "chris-premades",
      getSourceOrder: () => ["chris-premades"],
      resolve: item => namesCore.resolveItemAlias(plan, item),
    });
    try {
      const fbAutos = await compendiumUtils.getAllAutomations(worldItem);
      assert.deepEqual(fbAutos, [{ source: "chris-premades", name: "Fireball" }]);

      const rageAutos = await compendiumUtils.getAllAutomations({
        uuid: "Actor.pc1.Item.rage1",
        name: "狂暴",
        flags: { neptunium: { englishName: "Rage" } },
        system: { identifier: "custom-barbarian-feature" },
      });
      assert.deepEqual(rageAutos, [{ source: "chris-premades", name: "Rage" }]);
    } finally {
      dispose?.();
    }
  },
);

test(
  "Neptunium virtual generic shapes cluster with SRD, fresh provenance resolves before alias rebuilds, and fallback packs stay isolated from names corpus",
  { skip: !HAS_ALIAS_SIBLINGS },
  async () => {
    registerLoader(pathToFileURL(SIBLING_SLOW_INSERT_LOADER).href);
    const { buildPublicationCatalog } = await import(pathToFileURL(SIBLING_TRUESIGHT_PUBLICATIONS).href);
    const { calculateGrouping } = await import(pathToFileURL(SIBLING_TRUESIGHT_IDENTITY).href);
    const { core: namesCore } = await import(pathToFileURL(SIBLING_TRUESIGHT_NAMES_API).href);
    const { installLookupFallback } = await import(pathToFileURL(SIBLING_ZH_ALIASES_MEDKIT).href);

    // 1. Virtual generic shapes: classFeature, subclassFeature, feat, equipment (LA, S), consumable (P)
    const fighterVirt = reconstructGenericEntityIndexShape({
      key: "class|phb|fighter",
      prop: "class",
      bucket: "00",
      source: "PHB",
      rulesEdition: "2014",
      library: "official",
      pairingStatus: "bilingual",
      englishName: "Fighter",
      chineseName: "战士",
    });
    const championSubVirt = reconstructGenericEntityIndexShape({
      key: "subclass|phb|fighter:phb|champion",
      prop: "subclass",
      bucket: "00",
      source: "PHB",
      rulesEdition: "2014",
      library: "official",
      pairingStatus: "bilingual",
      englishName: "Champion",
      chineseName: "勇士",
      className: "Fighter",
    });
    const actionSurgeVirt = reconstructGenericEntityIndexShape({
      key: "classFeature|phb|fighter:phb:2|action surge",
      prop: "classFeature",
      bucket: "01",
      source: "PHB",
      rulesEdition: "2014",
      library: "official",
      pairingStatus: "bilingual",
      englishName: "Action Surge",
      chineseName: "动作如潮",
      className: "Fighter",
      level: 2,
    });
    const improvedCriticalVirt = reconstructGenericEntityIndexShape({
      key: "subclassFeature|phb|fighter:phb:champion:phb:3|improved critical",
      prop: "subclassFeature",
      bucket: "02",
      source: "PHB",
      rulesEdition: "2014",
      library: "official",
      pairingStatus: "bilingual",
      englishName: "Improved Critical",
      chineseName: "精通重击",
      className: "Fighter",
      subclassShortName: "Champion",
      level: 3,
    });
    // Edge case: subclassFeature missing subclassShortName must NOT collapse into parent Fighter class!
    const opaqueSubclassFeatVirt = reconstructGenericEntityIndexShape({
      key: "subclassFeature|phb|fighter:phb:battlemaster:phb:3|combat superiority",
      prop: "subclassFeature",
      bucket: "02",
      source: "PHB",
      rulesEdition: "2014",
      library: "official",
      pairingStatus: "bilingual",
      englishName: "Combat Superiority",
      chineseName: "战斗优势",
      className: "Fighter",
      level: 3,
    });
    const toughVirt = reconstructGenericEntityIndexShape({
      key: "feat|phb|tough",
      prop: "feat",
      bucket: "03",
      source: "PHB",
      rulesEdition: "2014",
      library: "official",
      pairingStatus: "bilingual",
      englishName: "Tough",
      chineseName: "健壮",
    });
    const leatherVirt = reconstructGenericEntityIndexShape({
      key: "item|phb|leather armor",
      prop: "item",
      bucket: "04",
      source: "PHB",
      rulesEdition: "2014",
      library: "official",
      pairingStatus: "bilingual",
      englishName: "Leather Armor",
      chineseName: "皮甲",
      itemType: "LA",
      rarity: "none",
    });
    const shieldVirt = reconstructGenericEntityIndexShape({
      key: "item|phb|shield",
      prop: "item",
      bucket: "05",
      source: "PHB",
      rulesEdition: "2014",
      library: "official",
      pairingStatus: "bilingual",
      englishName: "Shield",
      chineseName: "盾牌",
      itemType: "S",
      rarity: "none",
    });
    const potionVirt = reconstructGenericEntityIndexShape({
      key: "item|dmg|potion of healing",
      prop: "item",
      bucket: "06",
      source: "DMG",
      rulesEdition: "2014",
      library: "official",
      pairingStatus: "bilingual",
      englishName: "Potion of Healing",
      chineseName: "治疗药水",
      itemType: "P",
      rarity: "common",
    });

    const fallbackPackMeta = (collection, name) => ({
      collection,
      title: name,
      visible: true,
      documentName: "Item",
      metadata: {
        id: collection,
        name,
        label: name,
        type: "Item",
        packageType: "module",
        packageName: "neptunium",
        flags: { truesight: { delivery: "fallback" } },
      },
      async getIndex() {
        throw new Error(`namesCore.readCorpus should skip fallback pack ${collection}`);
      },
    });
    const packs = new Map([
      [NEPTUNIUM_CLASS_PACK_ID, fallbackPackMeta(NEPTUNIUM_CLASS_PACK_ID, "classes")],
      [NEPTUNIUM_FEATURE_PACK_ID, fallbackPackMeta(NEPTUNIUM_FEATURE_PACK_ID, "features")],
      [NEPTUNIUM_ITEM_PACK_ID, fallbackPackMeta(NEPTUNIUM_ITEM_PACK_ID, "items")],
      [NEPTUNIUM_SPELL_PACK_ID, fallbackPackMeta(NEPTUNIUM_SPELL_PACK_ID, "spells")],
      ["dnd5e.classes", {
        collection: "dnd5e.classes",
        title: "SRD Classes",
        visible: true,
        documentName: "Item",
        metadata: { id: "dnd5e.classes", name: "classes", label: "SRD Classes", type: "Item", packageType: "system", packageName: "dnd5e", flags: { dnd5e: { sourceBook: "SRD 5.1" } } },
        async getIndex() { return new Map(); },
      }],
      ["dnd5e.classfeatures", {
        collection: "dnd5e.classfeatures",
        title: "SRD Class Features",
        visible: true,
        documentName: "Item",
        metadata: { id: "dnd5e.classfeatures", name: "classfeatures", label: "SRD Class Features", type: "Item", packageType: "system", packageName: "dnd5e", flags: { dnd5e: { sourceBook: "SRD 5.1" } } },
        async getIndex() { return new Map(); },
      }],
      ["dnd5e.items", {
        collection: "dnd5e.items",
        title: "SRD Items",
        visible: true,
        documentName: "Item",
        metadata: { id: "dnd5e.items", name: "items", label: "SRD Items", type: "Item", packageType: "system", packageName: "dnd5e", flags: { dnd5e: { sourceBook: "SRD 5.1" } } },
        async getIndex() {
          return new Map([
            ["srdShield", {
              _id: "srdShield",
              name: "盾牌",
              type: "equipment",
              flags: { babele: { originalName: "Shield" } },
              system: { identifier: "shield", type: { value: "shield", baseItem: "" }, source: { book: "SRD 5.1", rules: "2014" } },
            }],
          ]);
        },
      }],
    ]);
    const env = {
      system: { id: "dnd5e" },
      packs,
      sourceCatalog: buildPublicationCatalog({ system: { id: "dnd5e" }, packs }),
    };

    const srdFighter = {
      uuid: "Compendium.dnd5e.classes.Item.srdFighter",
      name: "Fighter",
      documentType: "Item",
      subType: "class",
      package: "dnd5e.classes",
      system: { identifier: "fighter", source: { book: "SRD 5.1", rules: "2014" } },
    };
    const srdChampion = {
      uuid: "Compendium.dnd5e.classes.Item.srdChampion",
      name: "Champion",
      documentType: "Item",
      subType: "subclass",
      package: "dnd5e.classes",
      system: { identifier: "champion", classIdentifier: "fighter", source: { book: "SRD 5.1", rules: "2014" } },
    };
    const srdBattleMaster = {
      uuid: "Compendium.dnd5e.classes.Item.srdBattleMaster",
      name: "Battle Master",
      documentType: "Item",
      subType: "subclass",
      package: "dnd5e.classes",
      system: { identifier: "battle-master", classIdentifier: "fighter", source: { book: "PHB", rules: "2014" } },
    };
    const srdActionSurge = {
      uuid: "Compendium.dnd5e.classfeatures.Item.srdActionSurge",
      name: "Action Surge",
      documentType: "Item",
      subType: "feat",
      package: "dnd5e.classfeatures",
      system: { identifier: "action-surge", type: { value: "class", subtype: "" }, classIdentifier: "fighter", requirements: "Fighter 2", prerequisites: { level: 2, items: [] }, source: { book: "SRD 5.1", rules: "2014" } },
    };
    const srdImprovedCritical = {
      uuid: "Compendium.dnd5e.classfeatures.Item.srdImprovedCrit",
      name: "Improved Critical",
      documentType: "Item",
      subType: "feat",
      package: "dnd5e.classfeatures",
      system: { identifier: "improved-critical", type: { value: "class", subtype: "" }, requirements: "Champion 3", prerequisites: { level: 3, items: [] }, source: { book: "SRD 5.1", rules: "2014" } },
    };
    const srdCombatSuperiority = {
      uuid: "Compendium.dnd5e.classfeatures.Item.srdCombatSup",
      name: "Combat Superiority",
      documentType: "Item",
      subType: "feat",
      package: "dnd5e.classfeatures",
      system: { identifier: "combat-superiority", type: { value: "class", subtype: "" }, classIdentifier: "fighter", requirements: "Battle Master 3", prerequisites: { level: 3, items: [] }, source: { book: "PHB", rules: "2014" } },
    };
    const srdTough = {
      uuid: "Compendium.dnd5e.classfeatures.Item.srdTough",
      name: "Tough",
      documentType: "Item",
      subType: "feat",
      package: "dnd5e.classfeatures",
      system: { identifier: "tough", type: { value: "feat", subtype: "" }, source: { book: "PHB", rules: "2014" } },
    };
    const srdLeather = {
      uuid: "Compendium.dnd5e.items.Item.srdLeather",
      name: "Leather Armor",
      documentType: "Item",
      subType: "equipment",
      package: "dnd5e.items",
      system: { identifier: "leather-armor", type: { value: "light", baseItem: "" }, source: { book: "SRD 5.1", rules: "2014" } },
    };
    const srdShield = {
      uuid: "Compendium.dnd5e.items.Item.srdShield",
      name: "Shield",
      documentType: "Item",
      subType: "equipment",
      package: "dnd5e.items",
      system: { identifier: "shield", type: { value: "shield", baseItem: "" }, source: { book: "SRD 5.1", rules: "2014" } },
    };
    const srdPotion = {
      uuid: "Compendium.dnd5e.items.Item.srdPotion",
      name: "Potion of Healing",
      documentType: "Item",
      subType: "consumable",
      package: "dnd5e.items",
      system: { identifier: "potion-of-healing", type: { value: "potion", subtype: "" }, rarity: "common", source: { book: "DMG", rules: "2014" } },
    };

    const grouping = calculateGrouping([
      { item: { ...fighterVirt, documentType: "Item", subType: "class", package: NEPTUNIUM_CLASS_PACK_ID } },
      { item: { ...championSubVirt, documentType: "Item", subType: "subclass", package: NEPTUNIUM_CLASS_PACK_ID } },
      { item: { ...actionSurgeVirt, documentType: "Item", subType: "feat", package: NEPTUNIUM_FEATURE_PACK_ID } },
      { item: { ...improvedCriticalVirt, documentType: "Item", subType: "feat", package: NEPTUNIUM_FEATURE_PACK_ID } },
      { item: { ...opaqueSubclassFeatVirt, documentType: "Item", subType: "feat", package: NEPTUNIUM_FEATURE_PACK_ID } },
      { item: { ...toughVirt, documentType: "Item", subType: "feat", package: NEPTUNIUM_FEATURE_PACK_ID } },
      { item: { ...leatherVirt, documentType: "Item", subType: "equipment", package: NEPTUNIUM_ITEM_PACK_ID } },
      { item: { ...shieldVirt, documentType: "Item", subType: "equipment", package: NEPTUNIUM_ITEM_PACK_ID } },
      { item: { ...potionVirt, documentType: "Item", subType: "consumable", package: NEPTUNIUM_ITEM_PACK_ID } },
      { item: srdFighter },
      { item: srdChampion },
      { item: srdBattleMaster },
      { item: srdActionSurge },
      { item: srdImprovedCritical },
      { item: srdCombatSuperiority },
      { item: srdTough },
      { item: srdLeather },
      { item: srdShield },
      { item: srdPotion },
    ], env);

    for (const [virt, srd] of [
      [actionSurgeVirt, srdActionSurge],
      [improvedCriticalVirt, srdImprovedCritical],
      [toughVirt, srdTough],
      [leatherVirt, srdLeather],
      [shieldVirt, srdShield],
      [potionVirt, srdPotion],
    ]) {
      assert.ok(grouping.records[virt.uuid]?.key, `Expected non-null group key for ${virt.name}`);
      assert.notEqual(grouping.records[virt.uuid]?.reason, "type-context", `Unexpected type-context warning on ${virt.name}`);
      assert.equal(grouping.records[virt.uuid]?.key, grouping.records[srd.uuid]?.key);
    }
    // subclassFeature missing subclassShortName does NOT merge with Battle Master or Fighter classFeature
    assert.equal(grouping.records[opaqueSubclassFeatVirt.uuid]?.key, null);
    assert.equal(grouping.records[opaqueSubclassFeatVirt.uuid]?.reason, "owner-context");

    // 2. Fallback packs stay isolated from names corpus; fresh imported & colliding Neptunium items resolve directly via resolveItemAlias
    const corpus = await namesCore.readCorpus({
      packs,
      loadTitleIndex: async () => null,
      loadGrouping: async () => items => new Map(items.map(it => [it.uuid, { key: null, rules: "2014" }])),
      localItems: [], // Freshly imported Neptunium items NOT in localItems yet!
    });
    assert.equal(corpus.indexes.has(NEPTUNIUM_SPELL_PACK_ID), false);
    assert.equal(corpus.indexes.has(NEPTUNIUM_ITEM_PACK_ID), false);
    const nameGroups = namesCore.itemGroups(corpus.indexes, corpus.catalogFor, corpus.localItems);
    const plan = namesCore.planAliases({
      pairs: [],
      lookupNames: new Set(["Shield", "Spell Shield"]),
      groups: nameGroups,
    });
    assert.equal(plan.aliases.get("盾牌"), "Shield");

    const compendiumUtils = {
      async getAllAutomations(item) {
        if (item.name === "Spell Shield") return [{ source: "chris-premades", name: "Spell Shield" }];
        if (item.name === "Shield") return [{ source: "chris-premades", name: "Shield" }];
        return [];
      },
    };
    const dispose = installLookupFallback({
      compendiumUtils,
      source: "chris-premades",
      getSourceOrder: () => ["chris-premades"],
      resolve: item => namesCore.resolveItemAlias(plan, item),
    });
    try {
      // Fresh item NOT in localItems / plan.aliases resolves immediately
      const freshRes = await compendiumUtils.getAllAutomations({
        name: "法术护盾",
        type: "spell",
        flags: { neptunium: { englishName: "Spell Shield" } },
      });
      assert.deepEqual(freshRes, [{ source: "chris-premades", name: "Spell Shield" }]);

      // Item whose display name collides with a different plan.aliases target ("盾牌" -> "Shield")
      // overrides display-name mapping using authoritative flags.neptunium.englishName
      const collidingSupportedRes = await compendiumUtils.getAllAutomations({
        name: "盾牌",
        type: "spell",
        flags: { neptunium: { englishName: "Spell Shield" } },
      });
      assert.deepEqual(collidingSupportedRes, [{ source: "chris-premades", name: "Spell Shield" }]);

      // Unsupported flags.neptunium.englishName fails closed (never falls through to colliding "盾牌" -> "Shield")
      const unsupportedRes = await compendiumUtils.getAllAutomations({
        name: "盾牌",
        type: "spell",
        flags: { neptunium: { englishName: "Homebrew Spell Shield" } },
      });
      assert.deepEqual(unsupportedRes, []);
    } finally {
      dispose?.();
    }
  },
);
