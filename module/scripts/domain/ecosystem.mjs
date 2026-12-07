// @ts-check

import { sourceSpellLevel, sourceLabel } from "./source-facts.mjs";

import {
  BOOK_LABEL_MAP,
  DEFAULT_MONSTER_IMG,
  DEFAULT_SPELL_IMG,
  SPELL_SCHOOL_MAP,
  deterministicFoundryId,
  formatDisplayName,
} from "./conversion-utils.mjs";
import { mapFeatSubtype, mapOptionalFeatureSubtype } from "./class-converter.mjs";
import {
  resolveSpellDefaultIcon,
  resolveVirtualEntityPreviewMeta,
} from "./core-icon-resolver.mjs";
import { lookupCuratedCoreIcon } from "./curated-core-icons.mjs";
import { sanitizeIconPath } from "./dnd5e/dnd5e-rules.mjs";
import { getEntityDocumentName } from "./entity-index.mjs";
import { fnv1a32, normalizeKeyPart } from "./identity.mjs";
import { normalizeItemRarity } from "./item-converter.mjs";
import { RESERVED_MONSTER_IDENTIFIERS } from "./monster-converter.mjs";
import { resolveSourceDisplay } from "./source-catalog.mjs";
import { physicalItemIndexIdentity, virtualIndexIdentifier, virtualIndexSource } from "./virtual-index-evidence.mjs";

/** @typedef {import('../../../types/fiveetools.d.ts').EntityType} EntityType */
/** @typedef {import('../../../types/fiveetools.d.ts').LibraryKind} LibraryKind */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').NeptuniumGlobalSearchEntities} NeptuniumGlobalSearchEntities */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').NeptuniumGlobalSearchLibraries} NeptuniumGlobalSearchLibraries */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellDescriptionLanguage} SpellDescriptionLanguage */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellDisplayNameMode} SpellDisplayNameMode */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').VirtualGenericIndexDocument} VirtualGenericIndexDocument */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').VirtualMonsterIndexDocument} VirtualMonsterIndexDocument */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').VirtualSpellIndexDocument} VirtualSpellIndexDocument */
/** @typedef {import('../../../types/shared/bifrost.d.ts').TruesightPublicationInputLike} TruesightPublicationInputLike */
/** @typedef {import('../../../types/snapshot.d.ts').GenericEntityIndexEntry} GenericEntityIndexEntry */
/** @typedef {import('../../../types/snapshot.d.ts').PhysicalItemIndexIdentity} PhysicalItemIndexIdentity */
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
  TINY: "tiny",
  SMALL: "sm",
  MEDIUM: "med",
  LARGE: "lg",
  HUGE: "huge",
  GARGANTUAN: "grg",
  SM: "sm",
  MED: "med",
  LG: "lg",
  GRG: "grg",
});

const BOOK_LABEL_RESERVED_KEYS = new Set(
  Object.entries(BOOK_LABEL_MAP).flatMap(([k, v]) => [normalizeKeyPart(k), normalizeKeyPart(v)]),
);
const NATIVE_SCHOOLS = new Set(Object.values(SPELL_SCHOOL_MAP));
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
 * Keep all direct original-name evidence identical, independently of display language.
 * @param {EntityType} prop
 * @param {SpellIndexEntry | MonsterIndexEntry | GenericEntityIndexEntry} entry
 */
function virtualIndexNames(prop, entry) {
  const originalName = entry.englishName?.trim() || null;
  return {
    ...(originalName ? { originalName } : {}),
    flags: {
      ...(originalName ? { babele: { originalName } } : {}),
      neptunium: {
        prop,
        key: entry.key,
        source: entry.source,
        rulesEdition: entry.rulesEdition,
        library: entry.library,
        pairingStatus: entry.pairingStatus,
        englishName: originalName,
        chineseName: entry.chineseName,
      },
    },
  };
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
  });
  const identifier = virtualIndexIdentifier(entry.englishName);
  const source = virtualIndexSource(entry);
  const level = sourceSpellLevel(entry);
  const code = String(entry.school ?? "").trim();
  const school = SPELL_SCHOOL_MAP[code.toUpperCase()]
    ?? SPELL_SCHOOL_MAP[code.toLowerCase()]
    ?? (NATIVE_SCHOOLS.has(code.toLowerCase()) ? code.toLowerCase() : "");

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
    ...(level !== null ? { level } : {}),
    school,
  };
  if (identifier) system.identifier = identifier;
  if (properties) system.properties = properties;
  if (typeof entry.activationType === "string" && entry.activationType.trim()) {
    system.activation = { type: entry.activationType.trim() };
  }
  if (entry.materialCost !== undefined || entry.materialConsumed !== undefined) {
    system.materials = {
      ...(typeof entry.materialCost === "number" && Number.isFinite(entry.materialCost) ? { cost: entry.materialCost } : {}),
      ...(typeof entry.materialConsumed === "boolean" ? { consumed: entry.materialConsumed } : {}),
    };
  }

  return {
    _id: id,
    uuid,
    name,
    type: "spell",
    img,
    ...virtualIndexNames("spell", entry),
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
  });
  const identifier = virtualIndexIdentifier(entry.englishName, RESERVED_MONSTER_IDENTIFIERS);
  const source = virtualIndexSource(entry);
  const size = SIZE_5ETOOLS_TO_DND5E[String(entry.size ?? "").trim().toUpperCase()] ?? "";
  const creatureType = sourceLabel(entry.type).toLowerCase();
  const cr = typeof entry.crNumeric === "number" && Number.isFinite(entry.crNumeric) ? entry.crNumeric : null;

  /** @type {VirtualMonsterIndexDocument["system"]} */
  const system = {
    source,
    details: {
      cr,
      type: { value: creatureType },
    },
    traits: { size },
    ...(typeof entry.legendaryActions === "number" ? { resources: { legact: { max: entry.legendaryActions } } } : {}),
  };
  if (identifier) system.identifier = identifier;

  return {
    _id: id,
    uuid,
    name,
    type: "npc",
    img,
    ...virtualIndexNames("monster", entry),
    system,
  };
}

/**
 * Prefer the scoped, unambiguous names saved by the builder. Older indexes have
 * only direct className / subclassShortName; never parse a composite key as a name.
 * @param {GenericEntityIndexEntry} entry
 */
function featureOwnerSystem(entry) {
  const className = entry.featureOwner ? entry.featureOwner.className : entry.className;
  const classIdentifier = virtualIndexIdentifier(className);
  if (entry.prop === "subclass") return classIdentifier ? { classIdentifier } : {};

  const level = entry.level;
  const type = { value: "class", subtype: "" };
  if (!Number.isInteger(level) || !classIdentifier) return { type };
  if (entry.prop === "classFeature") {
    return { type, classIdentifier, requirements: `${className} ${level}`, prerequisites: { level, items: [] } };
  }
  const subclass = entry.featureOwner ? entry.featureOwner.subclassName : entry.subclassShortName;
  const subclassId = virtualIndexIdentifier(subclass);
  if (!subclassId) return { type };
  // Both visible parents must corroborate the *subclass*. A class alone, or a namesake
  // subclass of an unrelated class, must never satisfy this prerequisite.
  return { type, classIdentifier, requirements: `${subclass} ${level}`,
    prerequisites: { level, items: [`subclass:${subclassId}`] } };
}

/**
 * @param {GenericEntityIndexEntry} entry
 * @param {PhysicalItemIndexIdentity | undefined} physical
 * @returns {Record<string, unknown>}
 */
function genericIndexContext(entry, physical) {
  if (physical) {
    const rarity = normalizeItemRarity(entry.rarity);
    return {
      ...(physical.classification ? { type: physical.classification } : {}),
      ...(physical.magicalBonus != null ? { magicalBonus: physical.magicalBonus } : {}),
      ...(rarity ? { rarity } : {}),
    };
  }
  if (["subclass", "classFeature", "subclassFeature"].includes(entry.prop)) return featureOwnerSystem(entry);
  if (entry.prop === "race" && entry.speciesType) return { type: entry.speciesType };
  if (entry.prop === "feat" || entry.prop === "optionalfeature") {
    const feat = entry.prop === "feat";
    const gate = entry.featurePrerequisite;
    const subtype = feat ? mapFeatSubtype(entry.featCategory) : mapOptionalFeatureSubtype(entry.featureType?.[0] ?? "");
    if (feat && (gate === null || (entry.featCategory && !subtype))) return {};
    const type = { value: feat ? "feat" : "class", subtype };
    if (!feat && (gate === null || entry.featureType?.some(code => mapOptionalFeatureSubtype(code) !== subtype))) {
      return { type: { value: "class", subtype: "" } }; // No unique owner / constraint set.
    }
    const level = gate?.level ?? entry.level;
    return {
      type,
      ...(gate?.classIdentifier ? { classIdentifier: gate.classIdentifier } : {}),
      ...(gate?.requirements ? { requirements: gate.requirements } : {}),
      ...(level != null || gate?.items ? { prerequisites: { ...(level != null ? { level } : {}), items: gate?.items ?? [] } } : {}),
    };
  }
  return {};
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
  const physical = entry.prop === "item" ? entry.itemIdentity ?? physicalItemIndexIdentity(
    { typeCode: entry.itemType, rarity: entry.rarity }, entry,
  ) : undefined;
  const { subType, img: heuristicImg } = resolveVirtualEntityPreviewMeta(entry, physical?.type);
  const img = (typeof options.defaultImg === "string" && options.defaultImg.trim())
    ? sanitizeIconPath(options.defaultImg.trim(), heuristicImg)
    : heuristicImg;
  const id = buildVirtualEntryId(entry.key);
  const uuid = buildVirtualCompendiumUuid(entry.prop, entry.key);
  const name = formatDisplayName({
    englishName: entry.englishName,
    chineseName: entry.chineseName,
    nameMode,
  });
  const identifier = virtualIndexIdentifier(entry.englishName);

  return {
    _id: id,
    uuid,
    name,
    type: subType,
    img,
    ...virtualIndexNames(entry.prop, entry),
    system: {
      source: virtualIndexSource(entry),
      ...(getEntityDocumentName(entry.prop) === "Item" && identifier ? { identifier } : {}),
      ...genericIndexContext(entry, physical),
    },
  };
}

/**
 * A Neptunium drop payload: the dropped entry, the snapshot it came from, and the text choices it was previewed with.
 * @typedef {{
 *   prop: EntityType,
 *   key: string,
 *   uuid: string,
 *   snapshotId: string | null,
 *   nameMode: SpellDisplayNameMode | null,
 *   descriptionLanguage: SpellDescriptionLanguage | null,
 * }} NeptuniumDropPayload
 */

/** Name display modes a drag payload may request. */
const DRAG_NAME_MODES = /** @type {ReadonlySet<string>} */ (new Set(["zh", "bilingual", "en"]));
/** Description languages a drag payload may request. */
const DRAG_DESCRIPTION_LANGUAGES = /** @type {ReadonlySet<string>} */ (new Set(["zh", "en", "bilingual"]));

/**
 * Build drag/drop payload for a virtual Neptunium search item.
 * Reuses an existing visible world Actor directly for monsters when available.
 * `nameMode` and `descriptionLanguage` carry the text choices the browser previewed, so the dropped document
 * matches the preview; payloads without them convert with the user's default settings.
 * @param {{
 *   prop: EntityType,
 *   key: string,
 *   uuid: string,
 *   snapshotId?: string | null,
 *   existingWorldActorUuid?: string | null,
 *   nameMode?: SpellDisplayNameMode | null,
 *   descriptionLanguage?: SpellDescriptionLanguage | null,
 * }} params
 * @returns {Record<string, unknown>}
 */
export function buildNeptuniumDragData({
  prop,
  key,
  uuid,
  snapshotId = null,
  existingWorldActorUuid = null,
  nameMode = null,
  descriptionLanguage = null,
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
    ...(nameMode && DRAG_NAME_MODES.has(nameMode) ? { nameMode } : {}),
    ...(descriptionLanguage && DRAG_DESCRIPTION_LANGUAGES.has(descriptionLanguage) ? { descriptionLanguage } : {}),
  };
}

/**
 * Parse and validate an incoming Foundry `fromDropData` payload for any virtual Neptunium document.
 * Supports both explicit `{ neptunium: true, prop, key }` payloads and stripped `{ type, uuid }` payloads.
 * Payloads may also carry the previewed `nameMode` and `descriptionLanguage`; missing or unknown values read as `null`.
 * @param {unknown} data
 * @param {ReadonlyMap<string, { prop: EntityType, key: string }> | ((uuid: string) => { prop: EntityType, key: string } | null | undefined) | null | undefined} uuidLookup
 * @returns {NeptuniumDropPayload | null}
 */
export function parseNeptuniumDropPayload(data, uuidLookup) {
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const obj = /** @type {Record<string, unknown>} */ (data);
  const snapshotId = typeof obj.snapshotId === "string" && obj.snapshotId.trim() ? obj.snapshotId.trim() : null;
  const nameMode = typeof obj.nameMode === "string" && DRAG_NAME_MODES.has(obj.nameMode)
    ? /** @type {SpellDisplayNameMode} */ (obj.nameMode)
    : null;
  const descriptionLanguage = typeof obj.descriptionLanguage === "string" && DRAG_DESCRIPTION_LANGUAGES.has(obj.descriptionLanguage)
    ? /** @type {SpellDescriptionLanguage} */ (obj.descriptionLanguage)
    : null;

  if (obj.neptunium === true && typeof obj.prop === "string" && obj.prop in VIRTUAL_PACK_BY_PROP) {
    const prop = /** @type {EntityType} */ (obj.prop);
    const key = typeof obj.key === "string" ? obj.key.trim() : "";
    if (!key) return null;
    const expectedType = getEntityDocumentName(prop);
    if (typeof obj.type === "string" && obj.type && obj.type !== expectedType) return null;
    const uuid = typeof obj.uuid === "string" && obj.uuid.trim()
      ? obj.uuid.trim()
      : buildVirtualCompendiumUuid(prop, key);
    return { prop, key, uuid, snapshotId, nameMode, descriptionLanguage };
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
    nameMode,
    descriptionLanguage,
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
    // A token repeated on index rows is not a bibliographic declaration. Do not
    // manufacture a common book for two otherwise unrelated implementations.
    if (!display.known) continue;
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
