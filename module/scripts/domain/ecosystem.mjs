// @ts-check

import {
  BOOK_LABEL_MAP,
  DEFAULT_MONSTER_IMG,
  DEFAULT_SPELL_IMG,
  SPELL_SCHOOL_MAP,
  buildAsciiIdentifier,
  convertSourceMeta,
  deterministicFoundryId,
  formatDisplayName,
  resolveToolInfo,
} from "./conversion-utils.mjs";
import { mapOptionalFeatureSubtype } from "./class-converter.mjs";
import {
  resolveSpellDefaultIcon,
  resolveVirtualEntityPreviewMeta,
} from "./core-icon-resolver.mjs";
import { lookupCuratedCoreIcon } from "./curated-core-icons.mjs";
import { sanitizeIconPath } from "./dnd5e/dnd5e-rules.mjs";
import { getEntityDocumentName } from "./entity-index.mjs";
import { fnv1a32, normalizeKeyPart } from "./identity.mjs";
import { inferAmmoSubtype, normalizeItemRarity } from "./item-converter.mjs";
import { buildMonsterIdentifier } from "./monster-converter.mjs";
import { resolveSourceDisplay } from "./source-catalog.mjs";
import { buildSpellIdentifier } from "./spell-converter.mjs";

/** @typedef {import('../../../types/fiveetools.d.ts').EntityType} EntityType */
/** @typedef {import('../../../types/fiveetools.d.ts').LibraryKind} LibraryKind */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').NeptuniumGlobalSearchEntities} NeptuniumGlobalSearchEntities */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').NeptuniumGlobalSearchLibraries} NeptuniumGlobalSearchLibraries */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellDisplayNameMode} SpellDisplayNameMode */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').VirtualGenericIndexDocument} VirtualGenericIndexDocument */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').VirtualMonsterIndexDocument} VirtualMonsterIndexDocument */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').VirtualSpellIndexDocument} VirtualSpellIndexDocument */
/** @typedef {import('../../../types/shared/bifrost.d.ts').TruesightPublicationInputLike} TruesightPublicationInputLike */
/** @typedef {import('../../../types/snapshot.d.ts').GenericEntityIndexEntry} GenericEntityIndexEntry */
/** @typedef {import('../../../types/snapshot.d.ts').MonsterIndexEntry} MonsterIndexEntry */
/** @typedef {import('../../../types/snapshot.d.ts').SourceCatalogEntry} SourceCatalogEntry */
/** @typedef {import('../../../types/snapshot.d.ts').SpellIndexEntry} SpellIndexEntry */

export const NEPTUNIUM_SPELL_PACK_ID = "neptunium.spells";
export const NEPTUNIUM_MONSTER_PACK_ID = "neptunium.monsters";
export const NEPTUNIUM_ITEM_PACK_ID = "neptunium.items";
export const NEPTUNIUM_CLASS_PACK_ID = "neptunium.classes";
export const NEPTUNIUM_FEATURE_PACK_ID = "neptunium.features";
export const NEPTUNIUM_ORIGIN_PACK_ID = "neptunium.origins";
export const NEPTUNIUM_TABLE_PACK_ID = "neptunium.tables";
export const NEPTUNIUM_RULE_PACK_ID = "neptunium.rules";

/**
 * Virtual compendium pack descriptor per entity type.
 * @type {Readonly<Record<string, { collection: string, packName: string, docType: "Item" | "Actor" | "RollTable" | "JournalEntry", labelKey: string, defaultProp: EntityType }>>}
 */
export const VIRTUAL_PACK_BY_PROP = Object.freeze({
  spell: { collection: NEPTUNIUM_SPELL_PACK_ID, packName: "spells", docType: "Item", labelKey: "NEPTUNIUM.Ecosystem.SpellPack", defaultProp: "spell" },
  monster: { collection: NEPTUNIUM_MONSTER_PACK_ID, packName: "monsters", docType: "Actor", labelKey: "NEPTUNIUM.Ecosystem.MonsterPack", defaultProp: "monster" },
  item: { collection: NEPTUNIUM_ITEM_PACK_ID, packName: "items", docType: "Item", labelKey: "NEPTUNIUM.Ecosystem.ItemPack", defaultProp: "item" },
  class: { collection: NEPTUNIUM_CLASS_PACK_ID, packName: "classes", docType: "Item", labelKey: "NEPTUNIUM.Ecosystem.ClassPack", defaultProp: "class" },
  subclass: { collection: NEPTUNIUM_CLASS_PACK_ID, packName: "classes", docType: "Item", labelKey: "NEPTUNIUM.Ecosystem.ClassPack", defaultProp: "class" },
  classFeature: { collection: NEPTUNIUM_FEATURE_PACK_ID, packName: "features", docType: "Item", labelKey: "NEPTUNIUM.Ecosystem.FeaturePack", defaultProp: "feat" },
  subclassFeature: { collection: NEPTUNIUM_FEATURE_PACK_ID, packName: "features", docType: "Item", labelKey: "NEPTUNIUM.Ecosystem.FeaturePack", defaultProp: "feat" },
  feat: { collection: NEPTUNIUM_FEATURE_PACK_ID, packName: "features", docType: "Item", labelKey: "NEPTUNIUM.Ecosystem.FeaturePack", defaultProp: "feat" },
  optionalfeature: { collection: NEPTUNIUM_FEATURE_PACK_ID, packName: "features", docType: "Item", labelKey: "NEPTUNIUM.Ecosystem.FeaturePack", defaultProp: "feat" },
  race: { collection: NEPTUNIUM_ORIGIN_PACK_ID, packName: "origins", docType: "Item", labelKey: "NEPTUNIUM.Ecosystem.OriginPack", defaultProp: "race" },
  background: { collection: NEPTUNIUM_ORIGIN_PACK_ID, packName: "origins", docType: "Item", labelKey: "NEPTUNIUM.Ecosystem.OriginPack", defaultProp: "race" },
  table: { collection: NEPTUNIUM_TABLE_PACK_ID, packName: "tables", docType: "RollTable", labelKey: "NEPTUNIUM.Ecosystem.TablePack", defaultProp: "table" },
  action: { collection: NEPTUNIUM_RULE_PACK_ID, packName: "rules", docType: "JournalEntry", labelKey: "NEPTUNIUM.Ecosystem.RulePack", defaultProp: "action" },
  condition: { collection: NEPTUNIUM_RULE_PACK_ID, packName: "rules", docType: "JournalEntry", labelKey: "NEPTUNIUM.Ecosystem.RulePack", defaultProp: "condition" },
});

const VIRTUAL_PACK_BY_NAME = Object.freeze(
  Object.fromEntries(Object.values(VIRTUAL_PACK_BY_PROP).map(meta => [meta.packName, meta])),
);

export const NEPTUNIUM_VIRTUAL_COLLECTIONS = Object.freeze(
  new Set(Object.values(VIRTUAL_PACK_BY_PROP).map(meta => meta.collection)),
);

/** @type {Readonly<Record<string, string>>} */
export const SIZE_5ETOOLS_TO_DND5E = Object.freeze({
  T: "tiny",
  S: "sm",
  M: "med",
  L: "lg",
  H: "huge",
  G: "grg",
});

const BOOK_LABEL_RESERVED_KEYS = new Set(
  Object.entries(BOOK_LABEL_MAP).flatMap(([k, v]) => [normalizeKeyPart(k), normalizeKeyPart(v)]),
);
const VERSION_LIKE_RE = /^(?:v\s*)?\d+\.\d+\.\d+(?:[-+][\w.-]+)?$/i;

/**
 * Parse world settings controlling which Neptunium entities and libraries enter global search.
 * @param {unknown} entitiesMode
 * @param {unknown} librariesMode
 * @returns {{
 *   entitiesMode: NeptuniumGlobalSearchEntities,
 *   librariesMode: NeptuniumGlobalSearchLibraries,
 *   enabled: boolean,
 *   includeSpells: boolean,
 *   includeMonsters: boolean,
 *   libraries: Set<LibraryKind>,
 * }}
 */
export function parseGlobalSearchScope(entitiesMode, librariesMode) {
  /** @type {NeptuniumGlobalSearchEntities} */
  const normalizedEntities = entitiesMode === "spells" || entitiesMode === "monsters" || entitiesMode === "none"
    ? entitiesMode
    : "all";
  /** @type {NeptuniumGlobalSearchLibraries} */
  const normalizedLibraries = librariesMode === "official" || librariesMode === "official+ours"
    ? librariesMode
    : "all";

  const includeSpells = normalizedEntities === "all" || normalizedEntities === "spells";
  const includeMonsters = normalizedEntities === "all" || normalizedEntities === "monsters";
  /** @type {Set<LibraryKind>} */
  const libraries = new Set(["official"]);
  if (normalizedLibraries === "official+ours" || normalizedLibraries === "all") {
    libraries.add("ours");
  }
  if (normalizedLibraries === "all") {
    libraries.add("third-party");
  }

  return {
    entitiesMode: normalizedEntities,
    librariesMode: normalizedLibraries,
    enabled: includeSpells || includeMonsters,
    includeSpells,
    includeMonsters,
    libraries,
  };
}

/**
 * Derive a stable 16-char Foundry-safe virtual document ID from a canonical Neptunium key.
 * @param {string} key
 * @returns {string}
 */
export function buildVirtualEntryId(key) {
  return deterministicFoundryId(key);
}

/**
 * Build the canonical virtual compendium UUID for an unimported Neptunium snapshot entry.
 * Used strictly in memory by Quick Insert / Truesight / Slow Insert; never persisted on documents.
 * @param {EntityType} prop
 * @param {string} key
 * @returns {string}
 */
export function buildVirtualCompendiumUuid(prop, key) {
  const docId = buildVirtualEntryId(key);
  const meta = VIRTUAL_PACK_BY_PROP[prop] ?? VIRTUAL_PACK_BY_PROP.item;
  return `Compendium.${meta.collection}.${meta.docType}.${docId}`;
}

/**
 * Parse a virtual Neptunium compendium UUID (5-segment canonical or 4-segment legacy format).
 * @param {unknown} rawUuid
 * @returns {{ collection: string, prop: EntityType, docType: "Item" | "Actor" | "RollTable" | "JournalEntry", docId: string } | null}
 */
export function parseVirtualCompendiumUuid(rawUuid) {
  if (typeof rawUuid !== "string") return null;
  const trimmed = rawUuid.trim();
  if (!trimmed.startsWith("Compendium.neptunium.")) return null;

  const segments = trimmed.split(".");
  if (segments.length === 5) {
    const [, modId, packName, docType, docId] = segments;
    if (modId !== "neptunium" || !docId) return null;
    const meta = VIRTUAL_PACK_BY_NAME[packName];
    if (meta && meta.docType === docType) {
      return { collection: meta.collection, prop: meta.defaultProp, docType: meta.docType, docId };
    }
    return null;
  }

  if (segments.length === 4) {
    const [, modId, packName, docId] = segments;
    if (modId !== "neptunium" || !docId) return null;
    const meta = VIRTUAL_PACK_BY_NAME[packName];
    if (meta) {
      return { collection: meta.collection, prop: meta.defaultProp, docType: meta.docType, docId };
    }
  }

  return null;
}

/**
 * Reconstruct a lightweight index-level `dnd5e` Spell shape from `SpellIndexEntry`
 * without loading any shard JSON.
 * @param {SpellIndexEntry} entry
 * @param {{ nameMode?: SpellDisplayNameMode, defaultImg?: string }} [options]
 * @returns {VirtualSpellIndexDocument}
 */
export function reconstructSpellIndexShape(entry, options = {}) {
  const nameMode = options.nameMode ?? "zh";
  const img = (typeof options.defaultImg === "string" && options.defaultImg.trim())
    ? sanitizeIconPath(options.defaultImg.trim(), DEFAULT_SPELL_IMG)
    : resolveSpellDefaultIcon({
        school: entry.school,
        englishName: entry.englishName,
        chineseName: entry.chineseName,
      });
  const id = buildVirtualEntryId(entry.key);
  const uuid = buildVirtualCompendiumUuid("spell", entry.key);
  const name = formatDisplayName({
    englishName: entry.englishName,
    chineseName: entry.chineseName,
    nameMode,
  }) || entry.key;
  const originalName = typeof entry.englishName === "string" && entry.englishName.trim()
    ? entry.englishName.trim()
    : null;
  const identifier = buildSpellIdentifier(entry.englishName);
  const source = convertSourceMeta(
    {
      source: entry.source,
      rulesEdition: entry.rulesEdition,
      library: entry.library,
    },
    null,
  );
  const school = SPELL_SCHOOL_MAP[String(entry.school ?? "").trim().toUpperCase()] ?? "";

  /** @type {string[] | undefined} */
  let properties;
  if (Array.isArray(entry.components)) {
    /** @type {Set<string>} */
    const set = new Set(entry.components);
    if (entry.concentration) set.add("concentration");
    if (entry.ritual) set.add("ritual");
    properties = [...set];
  } else if (entry.concentration || entry.ritual) {
    properties = [
      ...(entry.concentration ? ["concentration"] : []),
      ...(entry.ritual ? ["ritual"] : []),
    ];
  }

  /** @type {VirtualSpellIndexDocument["system"]} */
  const system = {
    source,
    level: entry.level,
    school,
  };
  if (identifier) system.identifier = identifier;
  if (properties) system.properties = properties;
  if (typeof entry.activationType === "string" && entry.activationType.trim()) {
    system.activation = { type: entry.activationType.trim() };
  }
  if (entry.materialCost !== undefined || entry.materialConsumed !== undefined) {
    system.materials = {
      cost: typeof entry.materialCost === "number" && Number.isFinite(entry.materialCost) ? entry.materialCost : 0,
      consumed: Boolean(entry.materialConsumed),
    };
  }

  /** @type {VirtualSpellIndexDocument["flags"]} */
  const flags = {
    ...(originalName ? { babele: { originalName } } : {}),
    neptunium: {
      key: entry.key,
      prop: "spell",
      source: entry.source,
      rulesEdition: entry.rulesEdition,
      library: entry.library,
      pairingStatus: entry.pairingStatus,
      englishName: entry.englishName,
      chineseName: entry.chineseName,
    },
  };

  return {
    _id: id,
    uuid,
    name,
    type: "spell",
    img,
    ...(originalName ? { originalName } : {}),
    flags,
    system,
  };
}

/**
 * Reconstruct a lightweight index-level `dnd5e` NPC Actor shape from `MonsterIndexEntry`
 * without loading any shard JSON.
 * @param {MonsterIndexEntry} entry
 * @param {{ nameMode?: SpellDisplayNameMode, defaultImg?: string }} [options]
 * @returns {VirtualMonsterIndexDocument}
 */
export function reconstructMonsterIndexShape(entry, options = {}) {
  const nameMode = options.nameMode ?? "zh";
  const img = (typeof options.defaultImg === "string" && options.defaultImg.trim())
    ? sanitizeIconPath(options.defaultImg.trim(), DEFAULT_MONSTER_IMG)
    : (lookupCuratedCoreIcon("monster", entry.englishName, entry.chineseName) || DEFAULT_MONSTER_IMG);
  const id = buildVirtualEntryId(entry.key);
  const uuid = buildVirtualCompendiumUuid("monster", entry.key);
  const name = formatDisplayName({
    englishName: entry.englishName,
    chineseName: entry.chineseName,
    nameMode,
  }) || entry.key;
  const originalName = typeof entry.englishName === "string" && entry.englishName.trim()
    ? entry.englishName.trim()
    : null;
  const identifier = buildMonsterIdentifier(entry.englishName);
  const source = convertSourceMeta(
    {
      source: entry.source,
      rulesEdition: entry.rulesEdition,
      library: entry.library,
    },
    null,
  );
  const size = SIZE_5ETOOLS_TO_DND5E[String(entry.size ?? "").trim().toUpperCase()] ?? "";
  const creatureType = typeof entry.type === "string" ? entry.type.trim().toLowerCase() : "";
  const cr = typeof entry.crNumeric === "number" && Number.isFinite(entry.crNumeric) ? entry.crNumeric : null;

  /** @type {VirtualMonsterIndexDocument["system"]} */
  const system = {
    source,
    details: {
      cr,
      type: { value: creatureType },
    },
    traits: { size },
    resources: {
      legact: { max: entry.hasLegendary ? 3 : 0 },
    },
  };
  if (identifier) system.identifier = identifier;

  /** @type {VirtualMonsterIndexDocument["flags"]} */
  const flags = {
    ...(originalName ? { babele: { originalName } } : {}),
    neptunium: {
      key: entry.key,
      prop: "monster",
      source: entry.source,
      rulesEdition: entry.rulesEdition,
      library: entry.library,
      pairingStatus: entry.pairingStatus,
      englishName: entry.englishName,
      chineseName: entry.chineseName,
    },
  };

  return {
    _id: id,
    uuid,
    name,
    type: "npc",
    img,
    ...(originalName ? { originalName } : {}),
    flags,
    system,
  };
}

/**
 * Infer a lightweight preview icon and Foundry subtype for a generic entity index row without fetching shard JSON.
 * @param {GenericEntityIndexEntry} entry
 * @returns {{ subType: string, img: string }}
 */
function inferGenericVirtualMeta(entry) {
  return resolveVirtualEntityPreviewMeta(entry);
}

const EQUIPMENT_SYSTEM_TYPE_MAP = Object.freeze({
  LA: "light",
  MA: "medium",
  HA: "heavy",
  S: "shield",
  RG: "ring",
  RD: "rod",
  SCF: "trinket",
  W: "trinket",
});

const CONSUMABLE_SYSTEM_TYPE_MAP = Object.freeze({
  P: "potion",
  SC: "scroll",
  WD: "wand",
  FD: "food",
  EXP: "trinket",
});

/**
 * Build lightweight `dnd5e` Item index metadata for a generic snapshot entry so Truesight can cluster it cleanly.
 * @param {GenericEntityIndexEntry} entry
 * @param {string} subType
 * @param {ReturnType<typeof convertSourceMeta>} source
 * @param {string} identifier
 * @returns {Record<string, unknown>}
 */
function buildVirtualGenericItemSystem(entry, subType, source, identifier) {
  /** @type {Record<string, unknown>} */
  const system = {
    source,
    ...(identifier ? { identifier } : {}),
  };

  const rarity = normalizeItemRarity(entry.rarity);
  if (rarity) {
    system.rarity = rarity;
  }

  const level = typeof entry.level === "number" && Number.isInteger(entry.level) ? entry.level : null;
  if (entry.prop === "subclass") {
    const clsId = buildAsciiIdentifier(entry.className);
    if (clsId) system.classIdentifier = clsId;
    return system;
  }

  if (entry.prop === "classFeature") {
    system.type = { value: "class", subtype: "" };
    const clsName = typeof entry.className === "string" ? entry.className.trim() : "";
    if (clsName) {
      const clsId = buildAsciiIdentifier(clsName);
      if (clsId) system.classIdentifier = clsId;
      system.requirements = level !== null ? `${clsName} ${level}` : clsName;
    }
    if (level !== null) {
      system.prerequisites = { level, items: [] };
    }
    return system;
  }

  if (entry.prop === "subclassFeature") {
    // Omit classIdentifier here: without subclassShortName, Truesight could collapse subclasses into parent class.
    system.type = { value: "class", subtype: "" };
    const subName = typeof entry.subclassShortName === "string" ? entry.subclassShortName.trim() : "";
    if (subName) {
      system.requirements = level !== null ? `${subName} ${level}` : subName;
    }
    if (level !== null) {
      system.prerequisites = { level, items: [] };
    }
    return system;
  }

  if (entry.prop === "feat") {
    system.type = { value: "feat", subtype: "" };
    return system;
  }

  if (entry.prop === "optionalfeature") {
    const firstFt = Array.isArray(entry.featureType) && typeof entry.featureType[0] === "string"
      ? entry.featureType[0]
      : "";
    system.type = { value: "class", subtype: firstFt ? mapOptionalFeatureSubtype(firstFt) : "" };
    return system;
  }

  if (entry.prop !== "item") {
    return system;
  }

  const code = (entry.itemType ?? "").split("|")[0]?.trim().toUpperCase() ?? "";
  if (subType === "equipment") {
    const eqType = EQUIPMENT_SYSTEM_TYPE_MAP[/** @type {keyof typeof EQUIPMENT_SYSTEM_TYPE_MAP} */ (code)];
    if (eqType) {
      system.type = { value: eqType, baseItem: "" };
    } else if (!code && rarity) {
      system.type = { value: "trinket", baseItem: "" };
    }
  } else if (subType === "consumable") {
    if (code === "A" || code === "AF") {
      system.type = {
        value: "ammo",
        subtype: inferAmmoSubtype(entry.englishName ?? null, entry.chineseName ?? null, code),
      };
    } else {
      const consType = CONSUMABLE_SYSTEM_TYPE_MAP[/** @type {keyof typeof CONSUMABLE_SYSTEM_TYPE_MAP} */ (code)];
      if (consType) {
        system.type = { value: consType, subtype: "" };
      }
    }
  } else if (subType === "tool") {
    const toolInfo = resolveToolInfo(entry.englishName ?? "");
    const defaultCat = code === "AT" ? "art" : (code === "INS" ? "music" : (code === "GS" ? "game" : ""));
    const val = toolInfo?.category || defaultCat;
    if (val) {
      system.type = { value: val, baseItem: toolInfo?.id ?? "" };
    }
  } else if (subType === "loot") {
    system.type = { value: "gear", subtype: "" };
  }

  return system;
}

/**
 * Reconstruct a lightweight index-level virtual document shape from a `GenericEntityIndexEntry`
 * without loading any shard JSON.
 * @param {GenericEntityIndexEntry} entry
 * @param {{ nameMode?: SpellDisplayNameMode, defaultImg?: string }} [options]
 * @returns {VirtualGenericIndexDocument}
 */
export function reconstructGenericEntityIndexShape(entry, options = {}) {
  const nameMode = options.nameMode ?? "zh";
  const { subType, img: heuristicImg } = inferGenericVirtualMeta(entry);
  const img = (typeof options.defaultImg === "string" && options.defaultImg.trim())
    ? sanitizeIconPath(options.defaultImg.trim(), heuristicImg)
    : heuristicImg;
  const id = buildVirtualEntryId(entry.key);
  const uuid = buildVirtualCompendiumUuid(entry.prop, entry.key);
  const name = formatDisplayName({
    englishName: entry.englishName,
    chineseName: entry.chineseName,
    nameMode,
  }) || entry.key;
  const originalName = typeof entry.englishName === "string" && entry.englishName.trim()
    ? entry.englishName.trim()
    : null;
  const identifier = buildAsciiIdentifier(entry.englishName);
  const source = convertSourceMeta(
    {
      source: entry.source,
      rulesEdition: entry.rulesEdition,
      library: entry.library,
    },
    null,
  );
  const docName = getEntityDocumentName(entry.prop);

  /** @type {Record<string, unknown> | undefined} */
  const system = docName === "Item"
    ? buildVirtualGenericItemSystem(entry, subType, source, identifier)
    : undefined;

  return {
    _id: id,
    uuid,
    name,
    type: subType,
    img,
    ...(originalName ? { originalName } : {}),
    flags: {
      ...(originalName ? { babele: { originalName } } : {}),
      neptunium: {
        key: entry.key,
        prop: entry.prop,
        source: entry.source,
        rulesEdition: entry.rulesEdition,
        library: entry.library,
        pairingStatus: entry.pairingStatus,
        englishName: entry.englishName,
        chineseName: entry.chineseName,
      },
    },
    ...(system ? { system } : {}),
  };
}

/**
 * Build drag/drop payload for a virtual Neptunium search item.
 * Reuses an existing visible world Actor directly for monsters when available.
 * @param {{
 *   prop: EntityType,
 *   key: string,
 *   uuid: string,
 *   snapshotId?: string | null,
 *   existingWorldActorUuid?: string | null,
 * }} params
 * @returns {Record<string, unknown>}
 */
export function buildNeptuniumDragData({
  prop,
  key,
  uuid,
  snapshotId = null,
  existingWorldActorUuid = null,
}) {
  if (prop === "monster" && typeof existingWorldActorUuid === "string" && existingWorldActorUuid.trim()) {
    return {
      type: "Actor",
      uuid: existingWorldActorUuid.trim(),
    };
  }
  return {
    type: getEntityDocumentName(prop),
    uuid,
    neptunium: true,
    prop,
    key,
    ...(snapshotId ? { snapshotId } : {}),
  };
}

/**
 * Parse and validate an incoming Foundry `fromDropData` payload for any virtual Neptunium document.
 * Supports both explicit `{ neptunium: true, prop, key }` payloads and stripped `{ type, uuid }` payloads.
 * @param {unknown} data
 * @param {ReadonlyMap<string, { prop: EntityType, key: string }> | ((uuid: string) => { prop: EntityType, key: string } | null | undefined) | null | undefined} uuidLookup
 * @returns {{ prop: EntityType, key: string, uuid: string, snapshotId: string | null } | null}
 */
export function parseNeptuniumDropPayload(data, uuidLookup) {
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const obj = /** @type {Record<string, unknown>} */ (data);
  const snapshotId = typeof obj.snapshotId === "string" && obj.snapshotId.trim() ? obj.snapshotId.trim() : null;

  if (obj.neptunium === true && typeof obj.prop === "string" && obj.prop in VIRTUAL_PACK_BY_PROP) {
    const prop = /** @type {EntityType} */ (obj.prop);
    const key = typeof obj.key === "string" ? obj.key.trim() : "";
    if (!key) return null;
    const expectedType = getEntityDocumentName(prop);
    if (typeof obj.type === "string" && obj.type && obj.type !== expectedType) return null;
    const uuid = typeof obj.uuid === "string" && obj.uuid.trim()
      ? obj.uuid.trim()
      : buildVirtualCompendiumUuid(prop, key);
    return { prop, key, uuid, snapshotId };
  }

  const parsed = parseVirtualCompendiumUuid(obj.uuid);
  if (!parsed) return null;
  if (typeof obj.type === "string" && obj.type && obj.type !== parsed.docType) return null;

  const canonical = `Compendium.${parsed.collection}.${parsed.docType}.${parsed.docId}`;
  const rawUuid = String(obj.uuid).trim();
  const resolve = typeof uuidLookup === "function"
    ? uuidLookup
    : uuidLookup && typeof uuidLookup.get === "function"
      ? (/** @type {string} */ u) => uuidLookup.get(u)
      : null;
  const entry = resolve ? (resolve(canonical) ?? resolve(rawUuid)) : null;
  if (!entry || typeof entry.key !== "string" || !entry.key) return null;

  return {
    prop: entry.prop ?? parsed.prop,
    key: entry.key,
    uuid: canonical,
    snapshotId,
  };
}

/**
 * Compute an ASCII-safe publication ID suffix that cannot collide across punctuation or non-ASCII titles.
 * @param {string} raw
 * @returns {string}
 */
function buildPublicationId(raw) {
  const slug = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const hash = fnv1a32(normalizeKeyPart(raw)).toString(16).padStart(8, "0");
  return slug ? `neptunium:${slug}-${hash}` : `neptunium:${hash}`;
}

/**
 * Normalize a publication alias using Truesight's `publicationKey` folding semantics.
 * @param {string} value
 * @returns {string}
 */
function foldPublicationTerm(value) {
  return value
    .trim()
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");
}

/**
 * Derive supplementary Truesight `PublicationInput` records ONLY for Neptunium sources
 * not already known by Truesight's publication catalog, guarding against alias collisions.
 * @param {Iterable<{ source: string, library?: LibraryKind }>} usedSources
 * @param {ReadonlyMap<string, SourceCatalogEntry>} sourceCatalog
 * @param {{ lang?: string, isKnownTerm?: ((term: string) => boolean) | null }} [options]
 * @returns {TruesightPublicationInputLike[]}
 */
export function buildNeptuniumTruesightPublications(usedSources, sourceCatalog, options = {}) {
  const lang = options.lang ?? "en";
  const externalKnown = typeof options.isKnownTerm === "function" ? options.isKnownTerm : null;
  const isKnownTerm = (/** @type {string} */ term) => {
    const trimmed = term.trim();
    if (!trimmed) return true;
    if (BOOK_LABEL_RESERVED_KEYS.has(normalizeKeyPart(trimmed))) return true;
    return externalKnown ? Boolean(externalKnown(trimmed)) : false;
  };

  /** @type {Map<string, { source: string, library?: LibraryKind }>} */
  const uniqueSources = new Map();
  for (const item of usedSources) {
    const source = typeof item?.source === "string" ? item.source.trim() : "";
    const norm = normalizeKeyPart(source);
    if (!norm) continue;
    const prev = uniqueSources.get(norm);
    if (!prev || (prev.library !== "official" && item.library === "official")) {
      uniqueSources.set(norm, { source, library: item.library });
    }
  }

  /** @type {TruesightPublicationInputLike[]} */
  const publications = [];
  /** @type {Set<string>} */
  const emittedFoldedTerms = new Set();

  const sortedSources = [...uniqueSources.values()].sort((a, b) => a.source.localeCompare(b.source, "en"));

  for (const { source, library } of sortedSources) {
    const isOfficial = library === "official";
    const documentToken = isOfficial ? (BOOK_LABEL_MAP[source] ?? source) : source;
    if (isKnownTerm(source) || isKnownTerm(documentToken)) {
      continue;
    }

    const display = resolveSourceDisplay(source, sourceCatalog, { lang });
    let label = display.abbreviation?.trim() || source;
    if (VERSION_LIKE_RE.test(label) || isKnownTerm(label) || emittedFoldedTerms.has(foldPublicationTerm(label))) {
      label = source;
    }
    if (VERSION_LIKE_RE.test(label)) {
      continue;
    }

    let title = display.fullName?.trim() || label;
    if (VERSION_LIKE_RE.test(title) || isKnownTerm(title) || emittedFoldedTerms.has(foldPublicationTerm(title))) {
      title = `${label} (${source})`;
    }
    if (VERSION_LIKE_RE.test(title)) {
      continue;
    }

    const candidateAliases = [
      documentToken,
      source,
      display.abbreviation,
      display.chineseName,
      display.englishName,
    ];
    /** @type {string[]} */
    const aliases = [];
    const seenLocal = new Set();
    for (const rawAlias of candidateAliases) {
      const alias = typeof rawAlias === "string" ? rawAlias.trim() : "";
      if (!alias || VERSION_LIKE_RE.test(alias)) continue;
      const folded = foldPublicationTerm(alias);
      if (!folded || seenLocal.has(folded) || emittedFoldedTerms.has(folded)) continue;
      if (isKnownTerm(alias)) continue;
      seenLocal.add(folded);
      aliases.push(alias);
    }

    if (!aliases.some(a => foldPublicationTerm(a) === foldPublicationTerm(documentToken))) {
      const foldedDoc = foldPublicationTerm(documentToken);
      if (!foldedDoc || emittedFoldedTerms.has(foldedDoc) || isKnownTerm(documentToken)) {
        continue;
      }
      aliases.unshift(documentToken);
    }

    const id = buildPublicationId(source);
    const labelFolded = foldPublicationTerm(label);
    const titleFolded = foldPublicationTerm(title);
    if (labelFolded) emittedFoldedTerms.add(labelFolded);
    if (titleFolded) emittedFoldedTerms.add(titleFolded);
    for (const a of aliases) {
      const f = foldPublicationTerm(a);
      if (f) emittedFoldedTerms.add(f);
    }

    publications.push({
      id,
      family: id,
      familyLabel: label,
      label,
      title,
      category: isOfficial ? "publication" : "third-party",
      aliases,
    });
  }

  return publications;
}
