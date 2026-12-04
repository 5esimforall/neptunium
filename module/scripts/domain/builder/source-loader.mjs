// @ts-check

import { ALL_ENTITY_TYPES, GENERIC_ENTITY_TYPES, mapWithConcurrency, normalizeKeyPart } from "../identity.mjs";
import { validateRecipeList } from "../recipes/validator.mjs";
import { normalizeBrewSpellSchools } from "../source-catalog.mjs";
import { sha256Hex } from "./hash-utils.mjs";
import { sourceWarning } from "./source-warning.mjs";
import { parseZipBytes } from "./zip-core.mjs";

/** @typedef {import('../../../../types/fiveetools.d.ts').EntityType} EntityType */
/** @typedef {import('../../../../types/fiveetools.d.ts').GenericEntityType} GenericEntityType */
/** @typedef {import('../../../../types/fiveetools.d.ts').LibraryKind} LibraryKind */
/** @typedef {import('../../../../types/snapshot.d.ts').SourceMetaRecord} SourceMetaRecord */
/** @typedef {import('../../../../types/snapshot.d.ts').BrewSpellSchools} BrewSpellSchools */
/** @typedef {import('../../../../types/fiveetools.d.ts').LoadedEntityRecord} LoadedEntityRecord */
/** @typedef {import('../../../../types/fiveetools.d.ts').LoadedMonsterRecord} LoadedMonsterRecord */
/** @typedef {import('../../../../types/fiveetools.d.ts').LoadedSpellRecord} LoadedSpellRecord */
/** @typedef {import('../../../../types/fiveetools.d.ts').Raw5etoolsBookMeta} Raw5etoolsBookMeta */
/** @typedef {import('../../../../types/fiveetools.d.ts').Raw5etoolsLegendaryGroup} Raw5etoolsLegendaryGroup */
/** @typedef {import('../../../../types/fiveetools.d.ts').Raw5etoolsMonster} Raw5etoolsMonster */
/** @typedef {import('../../../../types/fiveetools.d.ts').Raw5etoolsMonsterTemplate} Raw5etoolsMonsterTemplate */
/** @typedef {import('../../../../types/fiveetools.d.ts').Raw5etoolsSideDataGeneric} Raw5etoolsSideDataGeneric */
/** @typedef {import('../../../../types/fiveetools.d.ts').Raw5etoolsSideDataMonster} Raw5etoolsSideDataMonster */
/** @typedef {import('../../../../types/fiveetools.d.ts').Raw5etoolsSideDataSpell} Raw5etoolsSideDataSpell */
/** @typedef {import('../../../../types/fiveetools.d.ts').Raw5etoolsSourceMeta} Raw5etoolsSourceMeta */
/** @typedef {import('../../../../types/fiveetools.d.ts').Raw5etoolsSpell} Raw5etoolsSpell */
/** @typedef {import('../../../../types/snapshot.d.ts').LoadedChineseDataset} LoadedChineseDataset */
/** @typedef {import('../../../../types/snapshot.d.ts').LoadedEnglishDataset} LoadedEnglishDataset */
/** @typedef {import('../../../../types/snapshot.d.ts').SnapshotBuildProgress} SnapshotBuildProgress */
/** @typedef {import('../../../../types/snapshot.d.ts').SnapshotSourceInfo} SnapshotSourceInfo */
/** @typedef {import('../../../../types/snapshot.d.ts').SourceWarning} SourceWarning */
/** @typedef {import('../../../../types/snapshot.d.ts').VirtualSourceFS} VirtualSourceFS */
/** @typedef {import('../../../../types/snapshot.d.ts').ZipArchiveReader} ZipArchiveReader */

export const DEFAULT_ENGLISH_REPO = "5etools-mirror-3/5etools-src";
export const DEFAULT_ENGLISH_REV = "b9061583536101068b3a59d27e886d1fa664e366";

const VALID_REPO_RE = /^[^/\s]+\/[^/\s]+$/;
const VALID_REV_RE = /^[a-zA-Z0-9._-]+$/;

/** @type {Readonly<Record<string, readonly { key: string, prop: GenericEntityType, subprop: string | null }[]>>} */
const SINGLE_FILE_ENTITY_SPECS = Object.freeze({
  "data/items.json": [{ key: "item", prop: "item", subprop: "item" }],
  "data/items-base.json": [{ key: "baseitem", prop: "item", subprop: "baseitem" }],
  "data/magicvariants.json": [{ key: "magicvariant", prop: "item", subprop: "magicvariant" }],
  "data/feats.json": [{ key: "feat", prop: "feat", subprop: null }],
  "data/races.json": [
    { key: "race", prop: "race", subprop: "race" },
    { key: "subrace", prop: "race", subprop: "subrace" },
  ],
  "data/backgrounds.json": [{ key: "background", prop: "background", subprop: null }],
  "data/optionalfeatures.json": [{ key: "optionalfeature", prop: "optionalfeature", subprop: null }],
  "data/actions.json": [{ key: "action", prop: "action", subprop: null }],
  "data/conditionsdiseases.json": [
    { key: "condition", prop: "condition", subprop: "condition" },
    { key: "disease", prop: "condition", subprop: "disease" },
    { key: "status", prop: "condition", subprop: "status" },
  ],
  "data/rewards.json": [{ key: "reward", prop: "reward", subprop: null }],
  "data/objects.json": [{ key: "object", prop: "object", subprop: null }],
  "data/vehicles.json": [
    { key: "vehicle", prop: "vehicle", subprop: "vehicle" },
    { key: "vehicleUpgrade", prop: "vehicle", subprop: "vehicleUpgrade" },
  ],
  "data/bastions.json": [{ key: "facility", prop: "bastion", subprop: null }],
  "data/decks.json": [
    { key: "deck", prop: "deck", subprop: "deck" },
    { key: "card", prop: "deck", subprop: "card" },
  ],
  "data/tables.json": [{ key: "table", prop: "table", subprop: null }],
});

/** @type {Readonly<Record<EntityType, string>>} */
const BREW_GROUP_FOR_ENTITY = Object.freeze({
  spell: "spell",
  monster: "monster",
  item: "item",
  feat: "feat",
  class: "class",
  subclass: "class",
  classFeature: "class",
  subclassFeature: "class",
  race: "race",
  background: "background",
  optionalfeature: "optfeat",
  action: "core",
  condition: "core",
  reward: "core",
  object: "core",
  vehicle: "core",
  bastion: "core",
  deck: "core",
  table: "core",
});

/** @type {Readonly<Record<string, { prop: GenericEntityType, subprop: string | null }>>} */
const JSON_ARRAY_PROP_TO_ENTITY = Object.freeze({
  item: { prop: "item", subprop: "item" },
  baseitem: { prop: "item", subprop: "baseitem" },
  magicvariant: { prop: "item", subprop: "magicvariant" },
  feat: { prop: "feat", subprop: null },
  class: { prop: "class", subprop: null },
  subclass: { prop: "subclass", subprop: null },
  classFeature: { prop: "classFeature", subprop: null },
  subclassFeature: { prop: "subclassFeature", subprop: null },
  race: { prop: "race", subprop: "race" },
  subrace: { prop: "race", subprop: "subrace" },
  background: { prop: "background", subprop: null },
  optionalfeature: { prop: "optionalfeature", subprop: null },
  action: { prop: "action", subprop: null },
  condition: { prop: "condition", subprop: "condition" },
  disease: { prop: "condition", subprop: "disease" },
  status: { prop: "condition", subprop: "status" },
  reward: { prop: "reward", subprop: null },
  object: { prop: "object", subprop: null },
  vehicle: { prop: "vehicle", subprop: "vehicle" },
  vehicleUpgrade: { prop: "vehicle", subprop: "vehicleUpgrade" },
  facility: { prop: "bastion", subprop: null },
  deck: { prop: "deck", subprop: "deck" },
  card: { prop: "deck", subprop: "card" },
  table: { prop: "table", subprop: null },
});

/** @type {Readonly<Record<string, readonly { key: string, prop: GenericEntityType, subprop: string | null }[]>>} */
const ENGLISH_FOUNDRY_SIDE_DATA_SPECS = Object.freeze({
  "data/class/foundry.json": [
    { key: "class", prop: "class", subprop: null },
    { key: "subclass", prop: "subclass", subprop: null },
    { key: "classFeature", prop: "classFeature", subprop: null },
    { key: "subclassFeature", prop: "subclassFeature", subprop: null },
  ],
  "data/foundry-items.json": [
    { key: "item", prop: "item", subprop: "item" },
    { key: "baseitem", prop: "item", subprop: "baseitem" },
    { key: "magicvariant", prop: "item", subprop: "magicvariant" },
  ],
  "data/foundry-feats.json": [{ key: "feat", prop: "feat", subprop: null }],
  "data/foundry-optionalfeatures.json": [{ key: "optionalfeature", prop: "optionalfeature", subprop: null }],
  "data/foundry-races.json": [
    { key: "race", prop: "race", subprop: "race" },
    { key: "subrace", prop: "race", subprop: "subrace" },
  ],
  "data/foundry-backgrounds.json": [{ key: "background", prop: "background", subprop: null }],
  "data/foundry-actions.json": [{ key: "action", prop: "action", subprop: null }],
  "data/foundry-rewards.json": [{ key: "reward", prop: "reward", subprop: null }],
  "data/foundry-vehicles.json": [
    { key: "vehicle", prop: "vehicle", subprop: "vehicle" },
    { key: "vehicleUpgrade", prop: "vehicle", subprop: "vehicleUpgrade" },
  ],
});

/** @type {Readonly<Record<string, { prop: GenericEntityType, subprop: string | null }>>} */
const BREW_FOUNDRY_PROP_TO_ENTITY = Object.freeze({
  foundryItem: { prop: "item", subprop: "item" },
  foundryBaseitem: { prop: "item", subprop: "baseitem" },
  foundryMagicvariant: { prop: "item", subprop: "magicvariant" },
  foundryFeat: { prop: "feat", subprop: null },
  foundryClass: { prop: "class", subprop: null },
  foundrySubclass: { prop: "subclass", subprop: null },
  foundryClassFeature: { prop: "classFeature", subprop: null },
  foundrySubclassFeature: { prop: "subclassFeature", subprop: null },
  foundryRace: { prop: "race", subprop: "race" },
  foundrySubrace: { prop: "race", subprop: "subrace" },
  foundryBackground: { prop: "background", subprop: null },
  foundryOptionalfeature: { prop: "optionalfeature", subprop: null },
  foundryAction: { prop: "action", subprop: null },
  foundryCondition: { prop: "condition", subprop: "condition" },
  foundryDisease: { prop: "condition", subprop: "disease" },
  foundryStatus: { prop: "condition", subprop: "status" },
  foundryReward: { prop: "reward", subprop: null },
  foundryObject: { prop: "object", subprop: null },
  foundryVehicle: { prop: "vehicle", subprop: "vehicle" },
  foundryVehicleUpgrade: { prop: "vehicle", subprop: "vehicleUpgrade" },
  foundryFacility: { prop: "bastion", subprop: null },
  foundryBastion: { prop: "bastion", subprop: null },
  foundryDeck: { prop: "deck", subprop: "deck" },
  foundryCard: { prop: "deck", subprop: "card" },
  foundryTable: { prop: "table", subprop: null },
});

/** @type {Readonly<Record<string, { prop: GenericEntityType, subprop: string | null }>>} */
const STANDALONE_SIDE_DATA_ENTITY_PROP_MAP = Object.freeze({
  ...JSON_ARRAY_PROP_TO_ENTITY,
  bastion: { prop: "bastion", subprop: null },
});

const BREW_MONSTER_FEATURE_SIDE_KEYS = Object.freeze([
  "foundryMonsterAction",
  "foundryMonsterTrait",
  "foundryMonsterBonus",
  "foundryMonsterReaction",
  "foundryMonsterLegendary",
  "foundryMonsterMythic",
]);

const STANDALONE_MONSTER_FEATURE_SIDE_KEYS = Object.freeze([
  "monsterAction",
  "monsterTrait",
  "monsterBonus",
  "monsterReaction",
  "monsterLegendary",
  "monsterMythic",
]);

/** @type {readonly string[]} */
export const LOCAL_CHINESE_SIDE_DATA_DIRS = Object.freeze([
  "ours/foundry",
  "ours/sidedata",
  "ours/side-data",
]);

/** @type {readonly string[]} */
export const LOCAL_CHINESE_SIDE_DATA_FILES = Object.freeze([
  "ours/foundry.json",
  "ours/sidedata.json",
  "ours/side-data.json",
]);

/** @type {readonly string[]} */
export const LOCAL_CHINESE_RECIPE_DIRS = Object.freeze([
  "ours/recipes",
]);

/** @type {readonly string[]} */
export const LOCAL_CHINESE_RECIPE_FILES = Object.freeze([
  "ours/recipes.json",
]);

/**
 * Strip UTF-8 BOM and parse JSON.
 * @param {string} rawText
 * @returns {any}
 */
function parseJsonText(rawText) {
  return JSON.parse(rawText.replace(/^\uFEFF/, ""));
}

/**
 * Resolve desired entity types Set cleanly from optional parameter.
 * @param {readonly EntityType[] | "all" | null | undefined} entityTypes
 * @returns {Set<EntityType>}
 */
export function resolveEntityTypeSet(entityTypes) {
  if (!entityTypes || entityTypes === "all") {
    return new Set(ALL_ENTITY_TYPES);
  }
  /** @type {Set<EntityType>} */
  const out = new Set();
  for (const item of entityTypes) {
    if (ALL_ENTITY_TYPES.includes(item)) {
      out.add(item);
    }
  }
  return out;
}

/**
 * Detect logical prefix inside a ZIP archive containing one of the standard 5etools marker paths.
 * Supports flat 5etools archives, GitHub archive roots (`5etools-src-<rev>/`), or `plutonium/`.
 * @param {readonly string[]} entryNames
 * @param {string} [relMarkerPath]
 * @param {boolean} [required]
 * @returns {string | null}
 */
export function detectDataZipPrefix(entryNames, relMarkerPath = "data/spells/index.json", required = true) {
  const markers = [
    relMarkerPath,
    "data/books.json",
    "data/adventures.json",
    "data/spells/index.json",
    "data/bestiary/index.json",
    "data/class/index.json",
    ...Object.keys(SINGLE_FILE_ENTITY_SPECS),
  ];
  for (const marker of markers) {
    const suffix = `/${marker}`;
    const candidates = entryNames
      .filter(name => name === marker || name.endsWith(suffix))
      .sort((a, b) => a.length - b.length);
    if (candidates.length) {
      const match = candidates[0];
      return match.slice(0, match.length - marker.length);
    }
    if (marker === relMarkerPath && required) {
      break;
    }
  }
  if (required) {
    throw new Error(`Could not locate "${relMarkerPath}" inside ZIP archive.`);
  }
  return null;
}

/**
 * Fetch and parse a JSON file over HTTP(S). Returns null if `optional` and status is 404.
 * @param {string} url
 * @param {typeof fetch} fetchImpl
 * @param {boolean} optional
 * @param {number} timeoutMs
 * @returns {Promise<any>}
 */
async function fetchJson(url, fetchImpl, optional = false, timeoutMs = 45000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, { signal: controller.signal });
    if (optional && response.status === 404) {
      return null;
    }
    if (!response.ok) {
      throw new Error(`Failed to fetch "${url}": HTTP ${response.status}`);
    }
    return parseJsonText(await response.text());
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Merge optional `books.json` and `adventures.json` payloads into `Raw5etoolsBookMeta[]`.
 * @param {any} booksDoc
 * @param {any} advsDoc
 * @returns {Raw5etoolsBookMeta[]}
 */
function combineBookAndAdventureMeta(booksDoc, advsDoc) {
  return /** @type {Raw5etoolsBookMeta[]} */ ([
    ...(Array.isArray(booksDoc?.book) ? booksDoc.book : []),
    ...(Array.isArray(advsDoc?.adventure) ? advsDoc.adventure : []),
  ]);
}

/**
 * Read optional `data/books.json` and `data/adventures.json` from an opened ZIP archive.
 * @param {ZipArchiveReader} archive
 * @param {string} prefix
 * @returns {Promise<Raw5etoolsBookMeta[]>}
 */
async function readBooksAndAdventuresFromZip(archive, prefix) {
  const booksDoc = archive.has(`${prefix}data/books.json`)
    ? await archive.readJson(`${prefix}data/books.json`)
    : null;
  const advsDoc = archive.has(`${prefix}data/adventures.json`)
    ? await archive.readJson(`${prefix}data/adventures.json`)
    : null;
  return combineBookAndAdventureMeta(booksDoc, advsDoc);
}

/**
 * Collect valid brew `_meta.sources` entries into `target` with their library kind. A brew file's
 * `_meta.spellSchools` belong to every source the file declares, so each collected source carries them.
 * @param {SourceMetaRecord[]} target
 * @param {unknown} sourcesList
 * @param {LibraryKind} library
 * @param {BrewSpellSchools | null} [spellSchools]
 */
function collectSourceMetas(target, sourcesList, library, spellSchools = null) {
  if (!Array.isArray(sourcesList)) return;
  for (const meta of sourcesList) {
    if (meta && typeof meta === "object") {
      target.push({
        sourceMeta: /** @type {Raw5etoolsSourceMeta} */ (meta),
        library,
        ...(spellSchools ? { spellSchools } : {}),
      });
    }
  }
}

/**
 * Find matching `_meta.sources` record for a brew entry's `source` code.
 * @param {unknown} sourcesList
 * @param {unknown} sourceCode
 * @param {string | null} [fallbackEdition]
 * @returns {Raw5etoolsSourceMeta | null}
 */
function findSourceMeta(sourcesList, sourceCode, fallbackEdition = null) {
  const normCode = normalizeKeyPart(sourceCode);
  if (Array.isArray(sourcesList)) {
    for (const candidate of sourcesList) {
      if (candidate && typeof candidate === "object") {
        const jsonCode = normalizeKeyPart(candidate.json);
        if (jsonCode && jsonCode === normCode) {
          return fallbackEdition && !candidate.edition
            ? { ...candidate, edition: fallbackEdition }
            : candidate;
        }
      }
    }
  }
  return fallbackEdition ? { edition: fallbackEdition } : null;
}

/**
 * Create an empty entity map initialized for generic entity types.
 * @returns {Partial<Record<GenericEntityType, LoadedEntityRecord[]>>}
 */
function createEmptyEntitiesMap() {
  /** @type {Partial<Record<GenericEntityType, LoadedEntityRecord[]>>} */
  const out = {};
  for (const prop of GENERIC_ENTITY_TYPES) {
    out[prop] = [];
  }
  return out;
}

/**
 * Create an empty generic sideData map initialized for generic entity types.
 * @returns {Partial<Record<GenericEntityType, Array<{ raw: Raw5etoolsSideDataGeneric, subprop?: string | null }>>>}
 */
function createEmptyEntitySideDataMap() {
  /** @type {Partial<Record<GenericEntityType, Array<{ raw: Raw5etoolsSideDataGeneric, subprop?: string | null }>>>} */
  const out = {};
  for (const prop of GENERIC_ENTITY_TYPES) {
    out[prop] = [];
  }
  return out;
}

/**
 * Collect generic `foundry*` sideData arrays from a brew or `foundry-*.json` document.
 * @param {{
 *   doc: Record<string, unknown> | null | undefined,
 *   entitySideDataByType: Partial<Record<GenericEntityType, Array<{ raw: Raw5etoolsSideDataGeneric, subprop?: string | null }>>>,
 *   wantTypes: Set<EntityType>,
 *   specs?: readonly { key: string, prop: GenericEntityType, subprop: string | null }[],
 * }} params
 */
function collectGenericSideDataFromDoc({ doc, entitySideDataByType, wantTypes, specs }) {
  if (!doc || typeof doc !== "object") return;
  const effectiveSpecs = specs
    ?? Object.entries(BREW_FOUNDRY_PROP_TO_ENTITY).map(([key, val]) => ({
      key,
      prop: val.prop,
      subprop: val.subprop,
    }));

  for (const spec of effectiveSpecs) {
    if (!wantTypes.has(spec.prop)) continue;
    const list = doc[spec.key];
    if (!Array.isArray(list) || list.length === 0) continue;
    let target = entitySideDataByType[spec.prop];
    if (!target) {
      target = [];
      entitySideDataByType[spec.prop] = target;
    }
    for (const raw of list) {
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
      target.push({
        raw: /** @type {Raw5etoolsSideDataGeneric} */ (raw),
        subprop: spec.subprop,
      });
    }
  }
}

/**
 * Normalize a standalone `foundryMonsterAction` / `Trait` / `Bonus` / `Reaction` / `Legendary` / `Mythic`
 * record into a `Raw5etoolsSideDataMonster` wrapper (`{ name, source, items: [...] }`).
 * @param {Record<string, unknown>} rawFeature
 * @returns {Raw5etoolsSideDataMonster | null}
 */
function normalizeMonsterFeatureSideData(rawFeature) {
  const monsterSource = typeof rawFeature.monsterSource === "string" && rawFeature.monsterSource.trim()
    ? rawFeature.monsterSource.trim()
    : (typeof rawFeature.source === "string" ? rawFeature.source.trim() : "");
  const monsterZhName = typeof rawFeature.monsterName === "string" ? rawFeature.monsterName.trim() : "";
  const monsterEnName = typeof rawFeature.monsterENG_name === "string" ? rawFeature.monsterENG_name.trim() : "";
  const primaryMonsterName = monsterZhName || monsterEnName;
  if (!monsterSource || !primaryMonsterName) return null;

  const featureName = typeof rawFeature.ENG_name === "string" && rawFeature.ENG_name.trim()
    ? rawFeature.ENG_name.trim()
    : (typeof rawFeature.name === "string" ? rawFeature.name.trim() : "");
  if (!featureName) return null;

  const {
    monsterName: _dropMn,
    monsterENG_name: _dropMe,
    monsterSource: _dropMs,
    ...rest
  } = rawFeature;

  return {
    name: primaryMonsterName,
    ...(monsterEnName ? { ENG_name: monsterEnName } : {}),
    source: monsterSource,
    items: [
      {
        ...rest,
        name: featureName,
      },
    ],
  };
}

/**
 * Collect declarative `sideData` from any Chinese brew or dedicated local sideData JSON document.
 * Supports `foundry*` keys inside mixed brew documents (`allowEntityKeys = false`) and both `foundry*`
 * and plain `foundry.json`-style keys (`spell`, `monster`, `item`, `feat`, ...) inside standalone
 * local sideData files such as `ours/foundry/*.json` (`allowEntityKeys = true`).
 * @param {{
 *   doc: Record<string, unknown> | null | undefined,
 *   wantTypes: Set<EntityType>,
 *   spellSideData: Raw5etoolsSideDataSpell[],
 *   monsterSideData: Raw5etoolsSideDataMonster[],
 *   entitySideDataByType: Partial<Record<GenericEntityType, Array<{ raw: Raw5etoolsSideDataGeneric, subprop?: string | null }>>>,
 *   allowEntityKeys?: boolean,
 * }} params
 */
export function collectChineseSideDataFromDoc({
  doc,
  wantTypes,
  spellSideData,
  monsterSideData,
  entitySideDataByType,
  allowEntityKeys = false,
}) {
  if (!doc || typeof doc !== "object") return;

  if (wantTypes.has("spell")) {
    const spellKeys = allowEntityKeys ? ["foundrySpell", "spell"] : ["foundrySpell"];
    for (const k of spellKeys) {
      const list = doc[k];
      if (!Array.isArray(list)) continue;
      for (const sd of list) {
        if (sd && typeof sd === "object" && !Array.isArray(sd)) {
          spellSideData.push(/** @type {Raw5etoolsSideDataSpell} */ (sd));
        }
      }
    }
  }

  if (wantTypes.has("monster")) {
    const monsterKeys = allowEntityKeys ? ["foundryMonster", "monster"] : ["foundryMonster"];
    for (const k of monsterKeys) {
      const list = doc[k];
      if (!Array.isArray(list)) continue;
      for (const sd of list) {
        if (sd && typeof sd === "object" && !Array.isArray(sd)) {
          monsterSideData.push(/** @type {Raw5etoolsSideDataMonster} */ (sd));
        }
      }
    }

    const featureKeys = allowEntityKeys
      ? [...BREW_MONSTER_FEATURE_SIDE_KEYS, ...STANDALONE_MONSTER_FEATURE_SIDE_KEYS]
      : BREW_MONSTER_FEATURE_SIDE_KEYS;
    for (const k of featureKeys) {
      const list = doc[k];
      if (!Array.isArray(list)) continue;
      for (const rawFeat of list) {
        if (!rawFeat || typeof rawFeat !== "object" || Array.isArray(rawFeat)) continue;
        const wrapped = normalizeMonsterFeatureSideData(/** @type {Record<string, unknown>} */ (rawFeat));
        if (wrapped) monsterSideData.push(wrapped);
      }
    }
  }

  collectGenericSideDataFromDoc({ doc, entitySideDataByType, wantTypes });
  if (allowEntityKeys) {
    const plainSpecs = Object.entries(STANDALONE_SIDE_DATA_ENTITY_PROP_MAP).map(([key, val]) => ({
      key,
      prop: val.prop,
      subprop: val.subprop,
    }));
    collectGenericSideDataFromDoc({ doc, entitySideDataByType, wantTypes, specs: plainSpecs });
  }
}

/**
 * Push generic entities from a parsed JSON document into `entitiesByType` for requested types.
 * Handles qualifier seed types (`class`, `subclass`, `race`, `deck`) when dependent child types
 * (`classFeature`, `subclassFeature`) need cross-language name mapping.
 * @param {{
 *   doc: Record<string, unknown> | null | undefined,
 *   entitiesByType: Partial<Record<GenericEntityType, LoadedEntityRecord[]>>,
 *   wantTypes: Set<EntityType>,
 *   seedTypes: Set<EntityType>,
 *   library: LibraryKind | "english",
 *   sourcesList?: unknown,
 *   fallbackEdition?: string | null,
 * }} params
 */
function collectGenericEntitiesFromDoc({
  doc,
  entitiesByType,
  wantTypes,
  seedTypes,
  library,
  sourcesList = null,
  fallbackEdition = null,
}) {
  if (!doc || typeof doc !== "object") return;

  for (const [arrayKey, mapping] of Object.entries(JSON_ARRAY_PROP_TO_ENTITY)) {
    if (!wantTypes.has(mapping.prop) && !seedTypes.has(mapping.prop)) continue;
    const list = doc[arrayKey];
    if (!Array.isArray(list) || list.length === 0) continue;

    let target = entitiesByType[mapping.prop];
    if (!target) {
      target = [];
      entitiesByType[mapping.prop] = target;
    }

    for (const raw of list) {
      if (!raw || typeof raw !== "object") continue;
      const obj = /** @type {Record<string, unknown>} */ (raw);
      const effectiveSource = obj.source
        ?? (mapping.subprop === "magicvariant" && obj.inherits && typeof obj.inherits === "object"
          ? (/** @type {Record<string, unknown>} */ (obj.inherits)).source
          : undefined);
      const sourceMeta = sourcesList
        ? findSourceMeta(sourcesList, effectiveSource, fallbackEdition)
        : (fallbackEdition ? { edition: fallbackEdition } : null);
      target.push({
        raw: obj,
        prop: mapping.prop,
        subprop: mapping.subprop,
        library,
        sourceMeta,
      });
    }
  }
}

/**
 * Determine auxiliary entity types needed purely to resolve cross-language parent qualifiers
 * even if the caller only requested child entities (e.g. `subclassFeature` without `class`/`subclass`).
 * @param {Set<EntityType>} wantTypes
 * @returns {Set<EntityType>}
 */
function resolveQualifierSeedTypes(wantTypes) {
  /** @type {Set<EntityType>} */
  const seeds = new Set();
  if (wantTypes.has("subclass") || wantTypes.has("classFeature") || wantTypes.has("subclassFeature")) {
    seeds.add("class");
  }
  if (wantTypes.has("subclassFeature")) {
    seeds.add("subclass");
  }
  return seeds;
}

/**
 * Report progress safely.
 * @param {((p: SnapshotBuildProgress) => void) | undefined} onProgress
 * @param {string} stage
 * @param {number} current
 * @param {number} total
 * @param {string} [message]
 */
function reportProgress(onProgress, stage, current, total, message) {
  if (typeof onProgress === "function") {
    onProgress({ stage, current, total, ...(message ? { message } : {}) });
  }
}

/**
 * Read entities from an opened 5etools ZIP archive (`site.zip` or `english-src.zip`).
 * Single-pass ZIP handle ensures fast execution in both Node and browser environments.
 * @param {{
 *   archive: ZipArchiveReader,
 *   wantTypes: Set<EntityType>,
 *   seedTypes: Set<EntityType>,
 *   library: LibraryKind | "english",
 *   stageLabel: string,
 *   onProgress?: (progress: SnapshotBuildProgress) => void,
 * }} params
 */
async function readEntitiesFromZipArchive({ archive, wantTypes, seedTypes, library, stageLabel, onProgress }) {
  /** @type {LoadedSpellRecord[]} */
  const spells = [];
  /** @type {Raw5etoolsSideDataSpell[]} */
  const spellSideData = [];
  /** @type {LoadedMonsterRecord[]} */
  const monsters = [];
  /** @type {Raw5etoolsMonsterTemplate[]} */
  const monsterTemplates = [];
  /** @type {Raw5etoolsLegendaryGroup[]} */
  const legendaryGroups = [];
  /** @type {Raw5etoolsSideDataMonster[]} */
  const monsterSideData = [];
  const entitiesByType = createEmptyEntitiesMap();
  const entitySideDataByType = createEmptyEntitySideDataMap();

  const entryList = archive.listEntries();
  const detectedPrefix = detectDataZipPrefix(entryList, "data/books.json", false);
  if (detectedPrefix === null) {
    const isFlattenedShardZip = entryList.includes("meta.json")
      && entryList.some(entry => /^[0-9a-f]{2}\.json$/i.test(entry));
    const err = new Error(
      isFlattenedShardZip
        ? 'Archive is a flattened lookup shard bundle (such as "english-originals.zip"), not a 5etools-src archive containing "data/...".'
        : 'ZIP archive does not contain 5etools "data/..." JSON files (expected e.g. "data/spells/index.json" or "data/bestiary/index.json").',
    );
    err.name = "Invalid5etoolsZipError";
    throw err;
  }
  const prefix = detectedPrefix;
  const books = await readBooksAndAdventuresFromZip(archive, prefix);

  const wantSpell = wantTypes.has("spell");
  const wantMonster = wantTypes.has("monster");
  const wantClassFamily = wantTypes.has("class")
    || wantTypes.has("subclass")
    || wantTypes.has("classFeature")
    || wantTypes.has("subclassFeature")
    || seedTypes.has("class")
    || seedTypes.has("subclass");

  const activeSingleFiles = Object.entries(SINGLE_FILE_ENTITY_SPECS).filter(([relPath, specs]) =>
    archive.has(`${prefix}${relPath}`) && specs.some(s => wantTypes.has(s.prop) || seedTypes.has(s.prop)),
  );

  let completed = 0;
  const approxTotal = (wantSpell ? 1 : 0) + (wantMonster ? 1 : 0) + (wantClassFamily ? 1 : 0) + activeSingleFiles.length;

  if (wantSpell && archive.has(`${prefix}data/spells/index.json`)) {
    const spellIndex = /** @type {Record<string, string>} */ (
      await archive.readJson(`${prefix}data/spells/index.json`)
    );
    const fileNames = [...new Set(Object.values(spellIndex))].sort();
    for (const fileName of fileNames) {
      const doc = await archive.readJson(`${prefix}data/spells/${fileName}`);
      for (const raw of doc?.spell ?? []) {
        spells.push({ raw, library, sourceMeta: null });
      }
    }
    if (library === "english" && archive.has(`${prefix}data/spells/foundry.json`)) {
      const sideDoc = await archive.readJson(`${prefix}data/spells/foundry.json`);
      spellSideData.push(...(/** @type {Raw5etoolsSideDataSpell[]} */ (sideDoc?.spell ?? [])));
    }
    completed += 1;
    reportProgress(onProgress, stageLabel, completed, Math.max(1, approxTotal), "spells");
  }

  if (wantMonster && archive.has(`${prefix}data/bestiary/index.json`)) {
    const bestiaryIndex = /** @type {Record<string, string>} */ (
      await archive.readJson(`${prefix}data/bestiary/index.json`)
    );
    const fileNames = [...new Set(Object.values(bestiaryIndex))].sort();
    for (const fileName of fileNames) {
      const doc = await archive.readJson(`${prefix}data/bestiary/${fileName}`);
      for (const raw of doc?.monster ?? []) {
        monsters.push({ raw, library, sourceMeta: null });
      }
    }
    if (archive.has(`${prefix}data/bestiary/template.json`)) {
      const tplDoc = await archive.readJson(`${prefix}data/bestiary/template.json`);
      monsterTemplates.push(...(/** @type {Raw5etoolsMonsterTemplate[]} */ (tplDoc?.monsterTemplate ?? [])));
    }
    if (archive.has(`${prefix}data/bestiary/legendarygroups.json`)) {
      const legDoc = await archive.readJson(`${prefix}data/bestiary/legendarygroups.json`);
      legendaryGroups.push(...(/** @type {Raw5etoolsLegendaryGroup[]} */ (legDoc?.legendaryGroup ?? [])));
    }
    if (library === "english" && archive.has(`${prefix}data/bestiary/foundry.json`)) {
      const sideDoc = await archive.readJson(`${prefix}data/bestiary/foundry.json`);
      monsterSideData.push(...(/** @type {Raw5etoolsSideDataMonster[]} */ (sideDoc?.monster ?? [])));
    }
    completed += 1;
    reportProgress(onProgress, stageLabel, completed, Math.max(1, approxTotal), "bestiary");
  }

  if (wantClassFamily && archive.has(`${prefix}data/class/index.json`)) {
    const classIndex = /** @type {Record<string, string>} */ (
      await archive.readJson(`${prefix}data/class/index.json`)
    );
    const fileNames = [...new Set(Object.values(classIndex))].sort();
    for (const fileName of fileNames) {
      const rel = `${prefix}data/class/${fileName}`;
      if (!archive.has(rel)) continue;
      const doc = await archive.readJson(rel);
      collectGenericEntitiesFromDoc({ doc, entitiesByType, wantTypes, seedTypes, library });
    }
    completed += 1;
    reportProgress(onProgress, stageLabel, completed, Math.max(1, approxTotal), "classes");
  }

  for (const [relPath] of activeSingleFiles) {
    const doc = await archive.readJson(`${prefix}${relPath}`);
    collectGenericEntitiesFromDoc({ doc, entitiesByType, wantTypes, seedTypes, library });
    completed += 1;
    reportProgress(onProgress, stageLabel, completed, Math.max(1, approxTotal), relPath);
  }

  if (library === "english") {
    for (const [relPath, specs] of Object.entries(ENGLISH_FOUNDRY_SIDE_DATA_SPECS)) {
      if (!specs.some(s => wantTypes.has(s.prop))) continue;
      if (!archive.has(`${prefix}${relPath}`)) continue;
      const sideDoc = await archive.readJson(`${prefix}${relPath}`);
      collectGenericSideDataFromDoc({ doc: sideDoc, entitySideDataByType, wantTypes, specs });
    }
  }

  return {
    books,
    spells,
    spellSideData,
    monsters,
    monsterTemplates,
    legendaryGroups,
    monsterSideData,
    entitiesByType,
    entitySideDataByType,
  };
}

/**
 * Load all requested local Chinese 5etools entity datasets from any `VirtualSourceFS`
 * (Node disk directory or browser `File[]` / DirectoryHandle).
 * @param {{
 *   fs: VirtualSourceFS,
 *   entityTypes?: readonly EntityType[] | "all",
 *   sideDataDirs?: readonly string[],
 *   sideDataFiles?: readonly string[],
 *   recipeDirs?: readonly string[],
 *   recipeFiles?: readonly string[],
 *   onProgress?: (progress: SnapshotBuildProgress) => void,
 * }} options
 * @returns {Promise<LoadedChineseDataset>}
 */
export async function loadChineseDatasetFromFS({
  fs,
  entityTypes = ALL_ENTITY_TYPES,
  sideDataDirs = LOCAL_CHINESE_SIDE_DATA_DIRS,
  sideDataFiles = LOCAL_CHINESE_SIDE_DATA_FILES,
  recipeDirs = LOCAL_CHINESE_RECIPE_DIRS,
  recipeFiles = LOCAL_CHINESE_RECIPE_FILES,
  onProgress,
}) {
  const wantTypes = resolveEntityTypeSet(entityTypes);
  const seedTypes = resolveQualifierSeedTypes(wantTypes);

  if (!(await fs.hasFile("site.zip"))) {
    throw new Error(`Missing Chinese site archive "site.zip" in "${fs.label}".`);
  }

  /** @type {Array<{ label: string, sha256: string }>} */
  const signatureParts = [];
  /** @type {SourceWarning[]} */
  const warnings = [];

  reportProgress(onProgress, "read-chinese-site", 0, 1, "Reading site.zip");
  const siteBytes = await fs.readBytes("site.zip");
  signatureParts.push({ label: "site.zip", sha256: await sha256Hex(siteBytes) });

  const siteArchive = fs.openZip
    ? await fs.openZip("site.zip")
    : await parseZipBytes(siteBytes);

  /** @type {LoadedSpellRecord[]} */
  let spells = [];
  /** @type {Raw5etoolsSideDataSpell[]} */
  let spellSideData = [];
  /** @type {LoadedMonsterRecord[]} */
  let monsters = [];
  /** @type {Raw5etoolsMonsterTemplate[]} */
  let monsterTemplates = [];
  /** @type {Raw5etoolsLegendaryGroup[]} */
  let legendaryGroups = [];
  /** @type {Raw5etoolsSideDataMonster[]} */
  let monsterSideData = [];
  /** @type {Partial<Record<GenericEntityType, LoadedEntityRecord[]>>} */
  let entitiesByType = createEmptyEntitiesMap();
  const entitySideDataByType = createEmptyEntitySideDataMap();
  /** @type {Raw5etoolsBookMeta[]} */
  let books = [];
  /** @type {SourceMetaRecord[]} */
  const sourceMetas = [];
  /** @type {import('../../../../types/recipes.d.ts').RuleRecipe[]} */
  const recipes = [];

  try {
    const zipData = await readEntitiesFromZipArchive({
      archive: siteArchive,
      wantTypes,
      seedTypes,
      library: "official",
      stageLabel: "read-chinese-site",
      onProgress,
    });
    spells = zipData.spells;
    monsters = zipData.monsters;
    monsterTemplates = zipData.monsterTemplates;
    legendaryGroups = zipData.legendaryGroups;
    entitiesByType = zipData.entitiesByType;
    books = zipData.books;
  } finally {
    await siteArchive.close();
  }

  // Brew fragments (`brew/manifest.json` -> `brew/<group>/<id>` without outer `{}`)
  if (await fs.hasFile("brew/manifest.json")) {
    const manifestText = await fs.readText("brew/manifest.json");
    signatureParts.push({
      label: "brew/manifest.json",
      sha256: await sha256Hex(manifestText.replace(/^\uFEFF/, "")),
    });
    const manifest = parseJsonText(manifestText);
    const neededGroups = new Set();
    for (const prop of [...wantTypes, ...seedTypes]) {
      neededGroups.add(BREW_GROUP_FOR_ENTITY[prop]);
    }
    if (wantTypes.has("monster")) {
      neededGroups.add("core");
    }

    const files = Array.isArray(manifest?.files) ? manifest.files : [];
    const candidateReads = [];
    for (const fileMeta of files) {
      if (fileMeta?.ours) continue;
      if (!Array.isArray(fileMeta?.groups)) continue;
      for (const group of fileMeta.groups) {
        if (neededGroups.has(group)) {
          candidateReads.push({ fileMeta, group });
        }
      }
    }

    /**
     * Spell schools a third-party brew declares in its `brew/meta/<id>` document, read once per file. Unlike the
     * brace-less `brew/<group>/<id>` fragments, the meta file is a complete JSON object.
     * @type {Map<string, BrewSpellSchools | null>}
     */
    const brewSpellSchoolsByFile = new Map();
    /**
     * @param {{ id?: unknown }} fileMeta
     * @returns {Promise<BrewSpellSchools | null>}
     */
    const readBrewSpellSchools = async fileMeta => {
      const fileId = String(fileMeta.id);
      const cached = brewSpellSchoolsByFile.get(fileId);
      if (cached !== undefined) return cached;
      const metaPath = `brew/meta/${fileId}`;
      /** @type {BrewSpellSchools | null} */
      let schools = null;
      if (await fs.hasFile(metaPath)) {
        const metaText = (await fs.readText(metaPath)).replace(/^\uFEFF/, "");
        signatureParts.push({ label: metaPath, sha256: await sha256Hex(metaText) });
        try {
          schools = normalizeBrewSpellSchools(JSON.parse(metaText)?.spellSchools);
        } catch (error) {
          warnings.push(sourceWarning("brew-fragment-malformed", metaPath, error));
        }
      }
      brewSpellSchoolsByFile.set(fileId, schools);
      return schools;
    };

    let brewDone = 0;
    for (const { fileMeta, group } of candidateReads) {
      const relPath = `brew/${group}/${String(fileMeta.id)}`;
      brewDone += 1;
      if (!(await fs.hasFile(relPath))) continue;

      const chunkText = (await fs.readText(relPath)).replace(/^\uFEFF/, "");
      signatureParts.push({
        label: relPath,
        sha256: await sha256Hex(chunkText),
      });
      collectSourceMetas(
        sourceMetas,
        fileMeta.sources,
        "third-party",
        group === "spell" ? await readBrewSpellSchools(fileMeta) : null,
      );

      let doc;
      try {
        doc = JSON.parse(`{${chunkText}}`);
      } catch (error) {
        warnings.push(sourceWarning("brew-fragment-malformed", relPath, error));
        continue;
      }

      if (group === "spell" && wantTypes.has("spell")) {
        for (const raw of /** @type {Raw5etoolsSpell[]} */ (doc?.spell ?? [])) {
          spells.push({
            raw,
            library: "third-party",
            sourceMeta: findSourceMeta(fileMeta.sources, raw?.source, fileMeta.edition ?? null),
          });
        }
      } else if (group === "monster" && wantTypes.has("monster")) {
        for (const raw of /** @type {Raw5etoolsMonster[]} */ (doc?.monster ?? [])) {
          monsters.push({
            raw,
            library: "third-party",
            sourceMeta: findSourceMeta(fileMeta.sources, raw?.source, fileMeta.edition ?? null),
          });
        }
        for (const tpl of /** @type {Raw5etoolsMonsterTemplate[]} */ (doc?.monsterTemplate ?? [])) {
          monsterTemplates.push(tpl);
        }
        for (const lg of /** @type {Raw5etoolsLegendaryGroup[]} */ (doc?.legendaryGroup ?? [])) {
          legendaryGroups.push(lg);
        }
      } else {
        collectGenericEntitiesFromDoc({
          doc,
          entitiesByType,
          wantTypes,
          seedTypes,
          library: "third-party",
          sourcesList: fileMeta.sources,
          fallbackEdition: fileMeta.edition ?? null,
        });
      }
      collectChineseSideDataFromDoc({
        doc,
        wantTypes,
        spellSideData,
        monsterSideData,
        entitySideDataByType,
        allowEntityKeys: false,
      });

      if (brewDone % 50 === 0 || brewDone === candidateReads.length) {
        reportProgress(onProgress, "read-chinese-brew", brewDone, candidateReads.length, relPath);
        await new Promise(resolve => setTimeout(resolve, 0));
      }
    }
  }

  // Local `ours/brew/*.json` full JSON files
  const oursFiles = (await fs.listJsonFiles("ours/brew")).sort();
  let oursDone = 0;
  for (const relPath of oursFiles) {
    oursDone += 1;
    const rawText = (await fs.readText(relPath)).replace(/^\uFEFF/, "");
    signatureParts.push({
      label: relPath,
      sha256: await sha256Hex(rawText),
    });

    let doc;
    try {
      doc = JSON.parse(rawText);
    } catch (error) {
      warnings.push(sourceWarning("ours-brew-malformed", relPath, error));
      continue;
    }

    const sourcesList = doc?._meta?.sources;
    collectSourceMetas(sourceMetas, sourcesList, "ours", normalizeBrewSpellSchools(doc?._meta?.spellSchools));

    if (wantTypes.has("spell")) {
      for (const raw of /** @type {Raw5etoolsSpell[]} */ (doc?.spell ?? [])) {
        spells.push({
          raw,
          library: "ours",
          sourceMeta: findSourceMeta(sourcesList, raw?.source, null),
        });
      }
    }
    if (wantTypes.has("monster")) {
      for (const raw of /** @type {Raw5etoolsMonster[]} */ (doc?.monster ?? [])) {
        monsters.push({
          raw,
          library: "ours",
          sourceMeta: findSourceMeta(sourcesList, raw?.source, null),
        });
      }
      for (const tpl of /** @type {Raw5etoolsMonsterTemplate[]} */ (doc?.monsterTemplate ?? [])) {
        monsterTemplates.push(tpl);
      }
      for (const lg of /** @type {Raw5etoolsLegendaryGroup[]} */ (doc?.legendaryGroup ?? [])) {
        legendaryGroups.push(lg);
      }
    }
    collectGenericEntitiesFromDoc({
      doc,
      entitiesByType,
      wantTypes,
      seedTypes,
      library: "ours",
      sourcesList,
    });
    collectChineseSideDataFromDoc({
      doc,
      wantTypes,
      spellSideData,
      monsterSideData,
      entitySideDataByType,
      allowEntityKeys: false,
    });

    reportProgress(onProgress, "read-chinese-ours", oursDone, oursFiles.length, relPath);
    await new Promise(resolve => setTimeout(resolve, 0));
  }

  // Dedicated local declarative sideData files (`ours/foundry/*.json`, `ours/sidedata/*.json`, `ours/foundry.json`, ...)
  /** @type {Set<string>} */
  const localSideDataPathSet = new Set();
  for (const relFile of sideDataFiles) {
    if (relFile && await fs.hasFile(relFile)) {
      localSideDataPathSet.add(relFile);
    }
  }
  for (const relDir of sideDataDirs) {
    if (!relDir) continue;
    for (const relFile of await fs.listJsonFiles(relDir)) {
      localSideDataPathSet.add(relFile);
    }
  }

  const localSideDataPaths = [...localSideDataPathSet].sort();
  let sideDone = 0;
  for (const relPath of localSideDataPaths) {
    sideDone += 1;
    const rawText = (await fs.readText(relPath)).replace(/^\uFEFF/, "");
    signatureParts.push({
      label: relPath,
      sha256: await sha256Hex(rawText),
    });

    let doc;
    try {
      doc = JSON.parse(rawText);
    } catch (error) {
      warnings.push(sourceWarning("side-data-malformed", relPath, error));
      continue;
    }

    collectSourceMetas(sourceMetas, doc?._meta?.sources, "ours");
    collectChineseSideDataFromDoc({
      doc,
      wantTypes,
      spellSideData,
      monsterSideData,
      entitySideDataByType,
      allowEntityKeys: true,
    });

    reportProgress(onProgress, "read-chinese-sidedata", sideDone, localSideDataPaths.length, relPath);
    await new Promise(resolve => setTimeout(resolve, 0));
  }

  /** @type {Set<string>} */
  const recipePaths = new Set();
  for (const relFile of recipeFiles) {
    if (relFile && await fs.hasFile(relFile)) recipePaths.add(relFile);
  }
  for (const relDir of recipeDirs) {
    for (const relFile of await fs.listJsonFiles(relDir)) {
      recipePaths.add(relFile);
    }
  }
  const sortedRecipePaths = [...recipePaths].sort();
  for (const relPath of sortedRecipePaths) {
    const rawText = (await fs.readText(relPath)).replace(/^\uFEFF/, "");
    signatureParts.push({
      label: relPath,
      sha256: await sha256Hex(rawText),
    });
    let parsedDoc;
    try {
      parsedDoc = JSON.parse(rawText);
    } catch (error) {
      warnings.push(sourceWarning("recipe-file-malformed", relPath, error));
      continue;
    }
    const validation = validateRecipeList(parsedDoc, { requireBilingual: false });
    recipes.push(...validation.validRecipes);
    for (const err of validation.errors) {
      warnings.push(sourceWarning("recipe-invalid", relPath, err));
    }
  }

  signatureParts.sort((a, b) => (a.label < b.label ? -1 : a.label > b.label ? 1 : 0));
  const sigInput = signatureParts.map(part => `${part.label}:${part.sha256}\n`).join("");
  const inputSignature = await sha256Hex(sigInput);

  return {
    spells,
    spellSideData,
    monsters,
    monsterTemplates,
    legendaryGroups,
    monsterSideData,
    entitiesByType,
    entitySideDataByType,
    recipes,
    books,
    sourceMetas,
    warnings,
    meta: {
      kind: "local-5etools-zh",
      dirPath: fs.label,
      inputSignature,
    },
  };
}

/**
 * Load English upstream 5etools data for requested entity types from either a local ZIP archive,
 * raw ZIP bytes, a pinned GitHub repo/rev, or offline-empty mode (`offline: true`).
 * @param {{
 *   zipArchive?: ZipArchiveReader | null,
 *   zipBytes?: Uint8Array | null,
 *   zipMeta?: { archivePath?: string | null, archiveSha256?: string | null } | null,
 *   repo?: string,
 *   rev?: string,
 *   fetchImpl?: typeof fetch,
 *   concurrency?: number,
 *   entityTypes?: readonly EntityType[] | "all",
 *   offline?: boolean,
 *   onProgress?: (progress: SnapshotBuildProgress) => void,
 * }} [options]
 * @returns {Promise<LoadedEnglishDataset>}
 */
export async function loadEnglishDataset({
  zipArchive = null,
  zipBytes = null,
  zipMeta = null,
  repo = DEFAULT_ENGLISH_REPO,
  rev = DEFAULT_ENGLISH_REV,
  fetchImpl = globalThis.fetch,
  concurrency = 6,
  entityTypes = ALL_ENTITY_TYPES,
  offline = false,
  onProgress,
} = {}) {
  const wantTypes = resolveEntityTypeSet(entityTypes);
  const seedTypes = resolveQualifierSeedTypes(wantTypes);

  if (zipArchive || zipBytes) {
    const ownedArchive = zipArchive ? null : await parseZipBytes(/** @type {Uint8Array} */ (zipBytes));
    const archive = zipArchive ?? /** @type {ZipArchiveReader} */ (ownedArchive);
    try {
      const archiveSha256 = zipMeta?.archiveSha256 ?? (zipBytes ? await sha256Hex(zipBytes) : null);
      const zipData = await readEntitiesFromZipArchive({
        archive,
        wantTypes,
        seedTypes,
        library: "english",
        stageLabel: "read-english-zip",
        onProgress,
      });
      return {
        ...zipData,
        warnings: [],
        meta: {
          kind: "local-zip",
          archivePath: zipMeta?.archivePath ?? null,
          archiveSha256,
        },
      };
    } finally {
      if (ownedArchive) {
        await ownedArchive.close();
      }
    }
  }

  if (offline) {
    return {
      spells: [],
      spellSideData: [],
      monsters: [],
      monsterTemplates: [],
      legendaryGroups: [],
      monsterSideData: [],
      entitiesByType: createEmptyEntitiesMap(),
      entitySideDataByType: createEmptyEntitySideDataMap(),
      books: [],
      warnings: [],
      meta: { kind: "offline-none" },
    };
  }

  if (!VALID_REPO_RE.test(repo)) {
    throw new Error(`Invalid GitHub repository "${repo}". Expected "owner/repo".`);
  }
  if (!VALID_REV_RE.test(rev)) {
    throw new Error(`Invalid GitHub revision "${rev}".`);
  }
  if (typeof fetchImpl !== "function") {
    throw new Error("Fetch API is unavailable to fetch remote English 5etools data.");
  }

  const baseUrl = `https://raw.githubusercontent.com/${repo}/${rev}`;
  const wantSpell = wantTypes.has("spell");
  const wantMonster = wantTypes.has("monster");
  const wantClassFamily = wantTypes.has("class")
    || wantTypes.has("subclass")
    || wantTypes.has("classFeature")
    || wantTypes.has("subclassFeature")
    || seedTypes.has("class")
    || seedTypes.has("subclass");

  const [booksDoc, advsDoc, spellIndex, spellSideDoc, bestiaryIndex, tplDoc, legDoc, monsterSideDoc, classIndex] = await Promise.all([
    fetchJson(`${baseUrl}/data/books.json`, fetchImpl, true),
    fetchJson(`${baseUrl}/data/adventures.json`, fetchImpl, true),
    wantSpell ? fetchJson(`${baseUrl}/data/spells/index.json`, fetchImpl, false) : Promise.resolve(null),
    wantSpell ? fetchJson(`${baseUrl}/data/spells/foundry.json`, fetchImpl, true) : Promise.resolve(null),
    wantMonster ? fetchJson(`${baseUrl}/data/bestiary/index.json`, fetchImpl, true) : Promise.resolve(null),
    wantMonster ? fetchJson(`${baseUrl}/data/bestiary/template.json`, fetchImpl, true) : Promise.resolve(null),
    wantMonster ? fetchJson(`${baseUrl}/data/bestiary/legendarygroups.json`, fetchImpl, true) : Promise.resolve(null),
    wantMonster ? fetchJson(`${baseUrl}/data/bestiary/foundry.json`, fetchImpl, true) : Promise.resolve(null),
    wantClassFamily ? fetchJson(`${baseUrl}/data/class/index.json`, fetchImpl, true) : Promise.resolve(null),
  ]);

  /** @type {LoadedSpellRecord[]} */
  const spells = [];
  if (wantSpell && spellIndex && typeof spellIndex === "object") {
    const fileNames = [...new Set(Object.values(/** @type {Record<string, string>} */ (spellIndex)))].sort();
    const docs = await mapWithConcurrency(fileNames, concurrency, fileName =>
      fetchJson(`${baseUrl}/data/spells/${fileName}`, fetchImpl, false),
    );
    for (const doc of docs) {
      for (const raw of doc?.spell ?? []) {
        spells.push({ raw, library: "english", sourceMeta: null });
      }
    }
  }

  /** @type {LoadedMonsterRecord[]} */
  const monsters = [];
  if (wantMonster && bestiaryIndex && typeof bestiaryIndex === "object") {
    const fileNames = [...new Set(Object.values(/** @type {Record<string, string>} */ (bestiaryIndex)))].sort();
    const docs = await mapWithConcurrency(fileNames, concurrency, fileName =>
      fetchJson(`${baseUrl}/data/bestiary/${fileName}`, fetchImpl, false),
    );
    for (const doc of docs) {
      for (const raw of doc?.monster ?? []) {
        monsters.push({ raw, library: "english", sourceMeta: null });
      }
    }
  }

  const entitiesByType = createEmptyEntitiesMap();
  if (wantClassFamily && classIndex && typeof classIndex === "object") {
    const fileNames = [...new Set(Object.values(/** @type {Record<string, string>} */ (classIndex)))].sort();
    const docs = await mapWithConcurrency(fileNames, concurrency, fileName =>
      fetchJson(`${baseUrl}/data/class/${fileName}`, fetchImpl, true),
    );
    for (const doc of docs) {
      if (doc) {
        collectGenericEntitiesFromDoc({ doc, entitiesByType, wantTypes, seedTypes, library: "english" });
      }
    }
  }

  const singleFiles = Object.entries(SINGLE_FILE_ENTITY_SPECS).filter(([, specs]) =>
    specs.some(s => wantTypes.has(s.prop) || seedTypes.has(s.prop)),
  );
  if (singleFiles.length > 0) {
    const docs = await mapWithConcurrency(singleFiles, concurrency, async ([relPath]) =>
      fetchJson(`${baseUrl}/${relPath}`, fetchImpl, true),
    );
    for (const doc of docs) {
      if (doc) {
        collectGenericEntitiesFromDoc({ doc, entitiesByType, wantTypes, seedTypes, library: "english" });
      }
    }
  }

  const entitySideDataByType = createEmptyEntitySideDataMap();
  const activeSideDataSpecs = Object.entries(ENGLISH_FOUNDRY_SIDE_DATA_SPECS).filter(([, specs]) =>
    specs.some(s => wantTypes.has(s.prop)),
  );
  if (activeSideDataSpecs.length > 0) {
    const sideDocs = await mapWithConcurrency(activeSideDataSpecs, concurrency, async ([relPath, specs]) => ({
      specs,
      doc: await fetchJson(`${baseUrl}/${relPath}`, fetchImpl, true),
    }));
    for (const { specs, doc } of sideDocs) {
      if (doc) {
        collectGenericSideDataFromDoc({ doc, entitySideDataByType, wantTypes, specs });
      }
    }
  }

  return {
    spells,
    spellSideData: /** @type {Raw5etoolsSideDataSpell[]} */ (spellSideDoc?.spell ?? []),
    monsters,
    monsterTemplates: /** @type {Raw5etoolsMonsterTemplate[]} */ (tplDoc?.monsterTemplate ?? []),
    legendaryGroups: /** @type {Raw5etoolsLegendaryGroup[]} */ (legDoc?.legendaryGroup ?? []),
    monsterSideData: /** @type {Raw5etoolsSideDataMonster[]} */ (monsterSideDoc?.monster ?? []),
    entitiesByType,
    entitySideDataByType,
    books: combineBookAndAdventureMeta(booksDoc, advsDoc),
    warnings: [],
    meta: {
      kind: "github-pinned",
      repo,
      rev,
    },
  };
}
