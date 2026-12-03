// @ts-check

import { DEFAULT_SKIP_ASSET_MODULES } from "../domain/babele/gap-matcher.mjs";
import {
  convertClassRecord,
  convertFeatureRecord,
  convertSubclassRecord,
  extractClassDependencyRefs,
  resolveParentClassIdentifier,
} from "../domain/class-converter.mjs";
import { buildAsciiIdentifier, deterministicFoundryId } from "../domain/conversion-utils.mjs";
import { normalizePreferExternalMode, shouldHandoverOnImport } from "../domain/cpr-medkit.mjs";
import {
  applyAttackOtherActivityPolicy,
  isValidFoundryIconPath,
  repairUpstreamIconPath,
  sanitizeInnateSpellActivities,
} from "../domain/dnd5e/dnd5e-rules.mjs";
import {
  NEPTUNIUM_VIRTUAL_COLLECTIONS,
  buildVirtualCompendiumUuid,
  parseVirtualCompendiumUuid,
} from "../domain/ecosystem.mjs";
import { getEntityDocumentName } from "../domain/entity-index.mjs";
import {
  buildFoundryCorrespondenceIndex,
  buildSnapshotCorrespondenceIndex,
  buildSourceAliasLookup,
  describeFoundryEntry,
  describeSnapshotEntry,
  hasCjk,
  matchFoundryToSnapshotIndex,
  matchSnapshotToFoundryIndex,
  normalizeChineseKey,
  resolveSourceCodes,
} from "../domain/entry-correspondence.mjs";
import { normalizeKeyPart, shardBucket } from "../domain/identity.mjs";
import { convertItemRecord, extractItemAttachedSpellRefs } from "../domain/item-converter.mjs";
import { convertMonsterRecord } from "../domain/monster-converter.mjs";
import { OFFICIAL_SOURCE_CODE_SET } from "../domain/official-sources.mjs";
import {
  convertBackgroundRecord,
  convertRaceRecord,
  extractAdditionalSpellRefs,
  extractFeatGrantRefs,
} from "../domain/origin-converter.mjs";
import { convertSpellRecord } from "../domain/spell-converter.mjs";
import {
  ALL_OFFICIAL_PACK_IDS,
  applyGenericSrdReuse,
  applyMonsterSrdPortraitReuse,
  applySrdReuse,
  applyTableSrdReuse,
  getOfficialPackEdition,
  isGenericSystemSvgIcon,
  isNonSpecificReuseIcon,
  selectCandidateEntityPackIds,
  selectVisualFallbackEntityPackIds,
} from "../domain/srd-reuse.mjs";
import { convertJournalRecord, convertTableRecord } from "../domain/table-journal-converter.mjs";
import { collectionValues } from "./runtime-utils.mjs";

/** @typedef {import('../../../types/correspondence.d.ts').CorrespondenceTier} CorrespondenceTier */
/** @template [TRaw=unknown] @typedef {import('../../../types/correspondence.d.ts').FoundryEntryDescriptor<TRaw>} FoundryEntryDescriptor */
/** @typedef {import('../../../types/correspondence.d.ts').ReadonlySourceAliasLookup} ReadonlySourceAliasLookup */
/** @typedef {import('../../../types/correspondence.d.ts').SnapshotCorrespondenceIndex} SnapshotCorrespondenceIndex */
/** @typedef {import('../../../types/correspondence.d.ts').SnapshotDependencyQuery} SnapshotDependencyQuery */
/** @typedef {import('../../../types/correspondence.d.ts').SnapshotEntryDescriptor} SnapshotEntryDescriptor */
/** @typedef {import('../../../types/fiveetools.d.ts').EntityType} EntityType */
/** @typedef {import('../../../types/fiveetools.d.ts').RulesEdition} RulesEdition */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eActivity} Dnd5eActivity */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eGenericItemDocumentData} Dnd5eGenericItemDocumentData */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eJournalDocumentData} Dnd5eJournalDocumentData */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eNpcDocumentData} Dnd5eNpcDocumentData */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eRollTableDocumentData} Dnd5eRollTableDocumentData */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eSpellDocumentData} Dnd5eSpellDocumentData */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').FoundryActorLike} FoundryActorLike */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').FoundryPackLike} FoundryPackLike */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').GenericEntityDocumentData} GenericEntityDocumentData */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').GenericEntityPreviewResult} GenericEntityPreviewResult */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').GenericItemConversionOptions} GenericItemConversionOptions */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').ImportTargetDescriptor} ImportTargetDescriptor */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').ItemImportOptions} ItemImportOptions */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').MonsterConversionOptions} MonsterConversionOptions */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').MonsterPreviewResult} MonsterPreviewResult */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').MonsterSpellReference} MonsterSpellReference */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').PreferExternalAutomationMode} PreferExternalAutomationMode */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SnapshotClient} SnapshotClient */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellConversionOptions} SpellConversionOptions */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellDescriptionLanguage} SpellDescriptionLanguage */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellDisplayNameMode} SpellDisplayNameMode */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellPreviewResult} SpellPreviewResult */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SrdSpellLike} SrdSpellLike */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').WorldDocumentSnapshotMatchOptions} WorldDocumentSnapshotMatchOptions */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').WorldDocumentSnapshotMatchResult} WorldDocumentSnapshotMatchResult */
/** @typedef {import('../../../types/snapshot.d.ts').GenericEntityIndexEntry} GenericEntityIndexEntry */
/** @typedef {import('../../../types/snapshot.d.ts').GenericEntityShardRecord} GenericEntityShardRecord */
/** @typedef {import('../../../types/snapshot.d.ts').MonsterIndexEntry} MonsterIndexEntry */
/** @typedef {import('../../../types/snapshot.d.ts').MonsterShardRecord} MonsterShardRecord */
/** @typedef {import('../../../types/snapshot.d.ts').SpellIndexEntry} SpellIndexEntry */
/** @typedef {import('../../../types/snapshot.d.ts').SpellShardRecord} SpellShardRecord */

const SPELL_TAG_RE = /@spell\[([^|\]]+)(?:\|([^\]]+))?\]/gi;
const THUMB_MAP_REL_PATH = "modules/512-zh-fix/thumbs/map.json";

const PACK_INDEX_FIELDS = [
  "img",
  "type",
  "flags.babele.originalName",
  "flags.neptunium.englishName",
  "flags.neptunium.key",
  "system.identifier",
  "system.classIdentifier",
  "system.requirements",
  "system.prerequisites",
  "system.source",
  "system.type",
  "system.level",
  "system.details.cr",
];

/**
 * Check whether a 5etools source abbreviation or book alias belongs to the official catalog.
 * @param {string | null | undefined} rawSource
 * @returns {boolean}
 */
function isOfficialSourceRef(rawSource) {
  if (!rawSource) return false;
  if (OFFICIAL_SOURCE_CODE_SET.has(normalizeKeyPart(rawSource))) return true;
  const resolved = resolveSourceCodes(rawSource, { allowUnknownDirect: false });
  for (const code of resolved) {
    if (OFFICIAL_SOURCE_CODE_SET.has(code)) return true;
  }
  return false;
}

/**
 * Determine whether a Foundry Document `system.advancement` container (Array, `AdvancementCollection`/`Map`,
 * DataModel with `.toObject()`, or plain object) has at least one advancement entry.
 * @param {unknown} rawAdv
 * @returns {boolean}
 */
function hasNonEmptyAdvancement(rawAdv) {
  if (!rawAdv || typeof rawAdv !== "object") return false;
  if (Array.isArray(rawAdv)) return rawAdv.length > 0;
  const coll = /** @type {{ size?: unknown, toObject?: () => unknown }} */ (rawAdv);
  if (typeof coll.size === "number") return coll.size > 0;
  if (typeof coll.toObject === "function") {
    const plain = coll.toObject();
    if (Array.isArray(plain)) return plain.length > 0;
    if (plain && typeof plain === "object") return Object.keys(plain).length > 0;
  }
  return Object.keys(rawAdv).length > 0;
}

/**
 * Strip any defensive `Compendium.neptunium.*` source pointer so imported documents never persist virtual UUIDs.
 * @param {object} docData
 */
function stripVirtualCompendiumSource(docData) {
  if (!docData || typeof docData !== "object") return;
  const obj = /** @type {{ _stats?: Record<string, unknown> }} */ (docData);
  const src = obj._stats?.compendiumSource;
  if (typeof src === "string" && src.startsWith("Compendium.neptunium.")) {
    delete obj._stats?.compendiumSource;
    if (obj._stats && Object.keys(obj._stats).length === 0) {
      delete obj._stats;
    }
  }
}

/**
 * Extract `@spell[name|source]` references embedded inside `sideData` activities/advancements.
 * @param {unknown} sideData
 * @param {RulesEdition} rulesEdition
 * @returns {Array<{ name: string, source: string, rulesEdition: RulesEdition }>}
 */
function extractSideDataSpellTagRefs(sideData, rulesEdition) {
  if (!sideData || typeof sideData !== "object") return [];
  const text = JSON.stringify(sideData);
  if (!text.includes("@spell[")) return [];
  const defaultSrc = rulesEdition === "2024" ? "XPHB" : "PHB";
  /** @type {Array<{ name: string, source: string, rulesEdition: RulesEdition }>} */
  const out = [];
  /** @type {Set<string>} */
  const seen = new Set();
  SPELL_TAG_RE.lastIndex = 0;
  for (const m of text.matchAll(SPELL_TAG_RE)) {
    const name = (m[1] ?? "").trim();
    const src = (m[2] || defaultSrc).trim();
    if (!name) continue;
    const key = `${name.toLowerCase()}|${src.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ name, source: src, rulesEdition });
  }
  return out;
}

/**
 * Safe URI decode helper.
 * @param {string} value
 * @returns {string}
 */
function safeDecodeUri(value) {
  try {
    return decodeURI(value);
  } catch {
    return value;
  }
}

/**
 * Safe URI encode helper.
 * @param {string} value
 * @returns {string}
 */
function safeEncodeUri(value) {
  try {
    return encodeURI(value);
  } catch {
    return value;
  }
}

/**
 * Rewrite an image path using a loaded `512-zh-fix` thumbnail map when mapped.
 * @param {unknown} rawImg
 * @param {ReadonlyMap<string, string>} thumbMap
 * @returns {string | undefined}
 */
function lookupThumbPath(rawImg, thumbMap) {
  if (typeof rawImg !== "string") return undefined;
  const trimmed = rawImg.trim();
  if (!trimmed || thumbMap.size === 0) return trimmed || undefined;
  const clean = trimmed.replace(/^\/+/, "");
  return (
    thumbMap.get(clean)
    ?? thumbMap.get(safeDecodeUri(clean))
    ?? thumbMap.get(safeEncodeUri(clean))
    ?? trimmed
  );
}

/**
 * Shallow-clone a visual candidate document rewriting its `img`, `prototypeToken.texture.src`, and embedded `items[].img`
 * to lightweight thumbnail paths when mapped in `thumbMap`.
 * @param {SrdSpellLike} visualDoc
 * @param {ReadonlyMap<string, string>} thumbMap
 * @returns {SrdSpellLike}
 */
function rewriteVisualDocWithThumbMap(visualDoc, thumbMap) {
  if (!thumbMap || thumbMap.size === 0) return visualDoc;
  /** @type {SrdSpellLike} */
  const cloned = { ...visualDoc };
  if (typeof cloned.img === "string") {
    cloned.img = lookupThumbPath(cloned.img, thumbMap);
  }
  if (cloned.prototypeToken?.texture && typeof cloned.prototypeToken.texture.src === "string") {
    cloned.prototypeToken = {
      ...cloned.prototypeToken,
      texture: {
        ...cloned.prototypeToken.texture,
        src: lookupThumbPath(cloned.prototypeToken.texture.src, thumbMap),
      },
    };
  }
  if (cloned.items && typeof cloned.items === "object") {
    const rawItems = /** @type {{ toObject?: () => unknown, contents?: unknown[], [Symbol.iterator]?: () => Iterator<unknown> }} */ (cloned.items);
    /** @type {unknown[] | null} */
    let list = null;
    if (Array.isArray(cloned.items)) {
      list = cloned.items;
    } else if (cloned.items instanceof Map) {
      list = [...cloned.items.values()];
    } else if (typeof rawItems.toObject === "function") {
      const plain = rawItems.toObject();
      if (Array.isArray(plain)) list = plain;
    } else if (Array.isArray(rawItems.contents)) {
      list = rawItems.contents;
    } else if (typeof rawItems[Symbol.iterator] === "function") {
      list = [.../** @type {Iterable<unknown>} */ (cloned.items)];
    }
    if (list) {
      cloned.items = list.map(entry => {
        if (!entry || typeof entry !== "object") return entry;
        const rec = /** @type {Record<string, unknown>} */ (entry);
        if (typeof rec.img !== "string") return rec;
        return { ...rec, img: lookupThumbPath(rec.img, thumbMap) };
      });
    }
  }
  return cloned;
}

/**
 * Check whether a shard record or caller options explicitly specified a valid Foundry icon override
 * (`sideData.img`, inline `foundryImg`, or `overrides.defaultImg`) that survives `repairUpstreamIconPath` + `isValidFoundryIconPath`.
 * Rejected/external paths discarded by `sanitizeIconPath` return `false` so SRD and installed-pack icons are not blocked.
 * @param {{
 *   sideData?: { img?: unknown } | null,
 *   english?: Record<string, unknown> | null,
 *   chinese?: Record<string, unknown> | null,
 * }} record
 * @param {{ defaultImg?: unknown } | undefined} overrides
 * @returns {boolean}
 */
function hasExplicitIconOverride(record, overrides) {
  if (typeof overrides?.defaultImg === "string" && overrides.defaultImg.trim()) {
    const repairedOverride = repairUpstreamIconPath(overrides.defaultImg.trim());
    if (isValidFoundryIconPath(repairedOverride)) return true;
  }

  const recordCandidates = [
    record.sideData?.img,
    record.english?.foundryImg,
    record.chinese?.foundryImg,
    /** @type {Record<string, unknown> | undefined} */ (record.english?.sideData)?.img,
    /** @type {Record<string, unknown> | undefined} */ (record.chinese?.sideData)?.img,
  ];
  for (const rawCandidate of recordCandidates) {
    if (typeof rawCandidate !== "string" || !rawCandidate.trim()) continue;
    const repaired = repairUpstreamIconPath(rawCandidate.trim());
    if (isValidFoundryIconPath(repaired) && !isNonSpecificReuseIcon(repaired)) {
      return true;
    }
  }
  return false;
}

/**
 * Extract `flags.dnd5e.sourceBooks` dictionary from a compendium pack or its owning Foundry module when available.
 * @param {FoundryPackLike} pack
 * @returns {Readonly<Record<string, string>> | null}
 */
function resolvePackSourceBooks(pack) {
  const meta = /** @type {{ packageName?: string, flags?: { dnd5e?: { sourceBooks?: Record<string, string> } } } | undefined} */ (pack.metadata);
  if (meta?.flags?.dnd5e?.sourceBooks && typeof meta.flags.dnd5e.sourceBooks === "object") {
    return meta.flags.dnd5e.sourceBooks;
  }
  const pkgName = meta?.packageName || pack.collection.split(".")[0] || "";
  if (pkgName && typeof game !== "undefined") {
    const mod = /** @type {{ flags?: { dnd5e?: { sourceBooks?: Record<string, string> } } } | undefined} */ (
      game.modules?.get?.(pkgName)
    );
    if (mod?.flags?.dnd5e?.sourceBooks && typeof mod.flags.dnd5e.sourceBooks === "object") {
      return mod.flags.dnd5e.sourceBooks;
    }
  }
  return null;
}

/**
 * Create an on-demand entity loader, tiered correspondence resolver, M6 dependency materializer, and Foundry Document importer.
 * @param {{
 *   snapshotClient: SnapshotClient,
 *   getSettings: () => {
 *     activeSnapshotId: string | null,
 *     snapshotStorePath: string,
 *     defaultNameMode: SpellDisplayNameMode,
 *     defaultDescriptionLanguage: SpellDescriptionLanguage,
 *     reuseOfficialSrd: boolean,
 *     reuseInstalledPackIcons?: boolean,
 *     preferExternalAutomationOnImport?: PreferExternalAutomationMode,
 *   },
 *   getCprMedkitBridge?: () => ({
 *     withSuppressedCreateHook?: <T>(fn: () => Promise<T>, suppressKey?: string | null) => Promise<T>,
 *     applyPreferredExternalAutomation?: (item: unknown, options?: Record<string, unknown>) => Promise<unknown>,
 *   } | null | undefined),
 *   getPacks?: () => unknown,
 *   getActors?: () => unknown,
 *   getItems?: () => unknown,
 *   getFolders?: () => unknown,
 *   getUser?: () => { id?: string, isGM?: boolean } | null | undefined,
 *   getTruesightCatalog?: () => unknown,
 *   fetchThumbMap?: () => Promise<Readonly<Record<string, string>> | null | undefined>,
 *   canCreateWorldItem?: () => boolean,
 *   createItem?: (data: Record<string, unknown>, context?: Record<string, unknown>) => Promise<unknown>,
 *   canCreateWorldActor?: () => boolean,
 *   createActor?: (data: Record<string, unknown>, context?: Record<string, unknown>) => Promise<unknown>,
 *   canCreateWorldTable?: () => boolean,
 *   createTable?: (data: Record<string, unknown>, context?: Record<string, unknown>) => Promise<unknown>,
 *   canCreateWorldJournal?: () => boolean,
 *   createJournal?: (data: Record<string, unknown>, context?: Record<string, unknown>) => Promise<unknown>,
 *   createFolder?: (data: Record<string, unknown>) => Promise<unknown>,
 *   localize?: (key: string) => string,
 * }} deps
 */
export function createSpellImporter(deps) {
  const {
    snapshotClient,
    getSettings,
    getCprMedkitBridge = () => null,
    getPacks = () => (typeof game !== "undefined" ? game.packs : undefined),
    getActors = () => (typeof game !== "undefined" ? game.actors : undefined),
    getItems = () => (typeof game !== "undefined" ? game.items : undefined),
    getFolders = () => (typeof game !== "undefined" ? game.folders : undefined),
    getUser = () => (typeof game !== "undefined" ? game.user : undefined),
    getTruesightCatalog = () => {
      if (typeof game === "undefined") return null;
      const mod = game.modules?.get?.("truesight");
      if (!mod || mod.active === false) return null;
      return mod.api?.catalog ?? null;
    },
    fetchThumbMap = async () => {
      if (typeof fetch !== "function") return null;
      const url = typeof foundry !== "undefined" && typeof foundry?.utils?.getRoute === "function"
        ? foundry.utils.getRoute(THUMB_MAP_REL_PATH)
        : `/${THUMB_MAP_REL_PATH}`;
      try {
        const res = await fetch(url);
        if (!res || !res.ok) return null;
        const parsed = await res.json();
        return parsed && typeof parsed === "object" && !Array.isArray(parsed)
          ? /** @type {Record<string, string>} */ (parsed)
          : null;
      } catch {
        return null;
      }
    },
    canCreateWorldItem = () => {
      const user = getUser();
      if (user?.isGM) return true;
      return Boolean(
        typeof Item !== "undefined"
        && user
        && Item.canUserCreate?.(/** @type {User.Internal.Implementation} */ (user)),
      );
    },
    createItem = (data, context) => {
      if (typeof Item === "undefined" || typeof Item.create !== "function") {
        throw new Error("Foundry Item.create API is unavailable.");
      }
      return Item.create(
        /** @type {Item.CreateData} */ (/** @type {unknown} */ (data)),
        /** @type {Item.Database.CreateDocumentsOperation | undefined} */ (context),
      );
    },
    canCreateWorldActor = () => {
      const user = getUser();
      if (user?.isGM) return true;
      return Boolean(
        typeof Actor !== "undefined"
        && user
        && Actor.canUserCreate?.(/** @type {User.Internal.Implementation} */ (user)),
      );
    },
    createActor = (data, context) => {
      if (typeof Actor === "undefined" || typeof Actor.create !== "function") {
        throw new Error("Foundry Actor.create API is unavailable.");
      }
      return Actor.create(
        /** @type {Actor.CreateData} */ (/** @type {unknown} */ (data)),
        /** @type {Actor.Database.CreateDocumentsOperation | undefined} */ (context),
      );
    },
    canCreateWorldTable = () => {
      const user = getUser();
      if (user?.isGM) return true;
      return Boolean(
        typeof RollTable !== "undefined"
        && user
        && RollTable.canUserCreate?.(/** @type {User.Internal.Implementation} */ (user)),
      );
    },
    createTable = (data, context) => {
      if (typeof RollTable === "undefined" || typeof RollTable.create !== "function") {
        throw new Error("Foundry RollTable.create API is unavailable.");
      }
      return RollTable.create(
        /** @type {RollTable.CreateData} */ (/** @type {unknown} */ (data)),
        /** @type {RollTable.Database.CreateDocumentsOperation | undefined} */ (context),
      );
    },
    canCreateWorldJournal = () => {
      const user = getUser();
      if (user?.isGM) return true;
      return Boolean(
        typeof JournalEntry !== "undefined"
        && user
        && JournalEntry.canUserCreate?.(/** @type {User.Internal.Implementation} */ (user)),
      );
    },
    createJournal = (data, context) => {
      if (typeof JournalEntry === "undefined" || typeof JournalEntry.create !== "function") {
        throw new Error("Foundry JournalEntry.create API is unavailable.");
      }
      return JournalEntry.create(
        /** @type {JournalEntry.CreateData} */ (/** @type {unknown} */ (data)),
        /** @type {JournalEntry.Database.CreateDocumentsOperation | undefined} */ (context),
      );
    },
    createFolder = data => {
      if (typeof Folder === "undefined" || typeof Folder.create !== "function") {
        return Promise.resolve(null);
      }
      return Folder.create(/** @type {Folder.CreateData} */ (/** @type {unknown} */ (data)));
    },
    localize = key => (typeof game !== "undefined" ? game.i18n?.localize?.(key) : undefined) ?? key,
  } = deps;

  const defaultSourceAliasMap = buildSourceAliasLookup();

  /** @type {Map<string, FoundryEntryDescriptor<SrdSpellLike>[]>} */
  const packDescriptorsCache = new Map();

  /** @type {Map<string, Promise<ReadonlySourceAliasLookup>>} */
  const snapshotSourceAliasCache = new Map();

  /** @type {Map<string, Map<EntityType, Promise<SnapshotEntryDescriptor[]>>>} */
  const snapshotEntityDescriptorsCache = new Map();

  /** @type {Map<string, Map<EntityType, Promise<Map<string, SpellIndexEntry | MonsterIndexEntry | GenericEntityIndexEntry>>>>} */
  const snapshotIndexLookupCache = new Map();

  /** @type {Promise<ReadonlyMap<string, string>> | null} */
  let thumbLookupPromise = null;

  /**
   * Insert into a bounded insertion-ordered `Map`, refreshing position and evicting oldest entries beyond `maxSize`.
   * @template K, V
   * @param {Map<K, V>} map
   * @param {K} key
   * @param {V} value
   * @param {number} [maxSize]
   */
  function setBoundedMapEntry(map, key, value, maxSize = 4) {
    if (map.has(key)) map.delete(key);
    map.set(key, value);
    while (map.size > maxSize) {
      const oldest = map.keys().next().value;
      if (oldest === undefined) break;
      map.delete(oldest);
    }
  }

  /**
   * Invalidate cached snapshot descriptors/indexes, compendium pack descriptors, and/or thumbnail mappings.
   * @param {{
   *   snapshots?: boolean,
   *   packs?: boolean,
   *   packId?: string | null,
   *   thumbs?: boolean,
   * }} [options]
   */
  function invalidateCache(options) {
    const clearAll = !options || Object.keys(options).length === 0;
    if (clearAll || options.snapshots) {
      snapshotSourceAliasCache.clear();
      snapshotEntityDescriptorsCache.clear();
      snapshotIndexLookupCache.clear();
    }
    if (clearAll || options.packs) {
      packDescriptorsCache.clear();
    } else if (typeof options.packId === "string" && options.packId.trim()) {
      packDescriptorsCache.delete(options.packId.trim());
    }
    if (clearAll || options.thumbs) {
      thumbLookupPromise = null;
    }
  }

  /**
   * Resolve effective active snapshot ID (world setting takes precedence; falls back to store registry active ID).
   * @returns {Promise<{ snapshotId: string | null, storePath: string }>}
   */
  async function resolveActiveContext() {
    const settings = getSettings();
    const storePath = settings.snapshotStorePath;
    if (settings.activeSnapshotId) {
      return { snapshotId: settings.activeSnapshotId, storePath };
    }
    const regRes = await snapshotClient.fetchRegistry(storePath);
    if (regRes.ok && regRes.registry?.activeSnapshotId) {
      return { snapshotId: regRes.registry.activeSnapshotId, storePath };
    }
    return { snapshotId: null, storePath };
  }

  /**
   * Lazily fetch `/modules/512-zh-fix/thumbs/map.json` once and index normalized/URI-encoded/URI-decoded keys.
   * Safe fallback to an empty map in Node or when `512-zh-fix` is not installed.
   * @returns {Promise<ReadonlyMap<string, string>>}
   */
  function getThumbLookupMap() {
    if (!thumbLookupPromise) {
      thumbLookupPromise = Promise.resolve()
        .then(() => fetchThumbMap())
        .then(raw => {
          /** @type {Map<string, string>} */
          const map = new Map();
          if (!raw || typeof raw !== "object") return map;
          for (const [origKey, thumbVal] of Object.entries(raw)) {
            if (typeof origKey !== "string" || typeof thumbVal !== "string") continue;
            const cleanOrig = origKey.trim().replace(/^\/+/, "");
            const cleanThumb = thumbVal.trim().replace(/^\/+/, "");
            if (!cleanOrig || !cleanThumb) continue;
            map.set(cleanOrig, cleanThumb);
            map.set(safeDecodeUri(cleanOrig), cleanThumb);
            map.set(safeEncodeUri(cleanOrig), cleanThumb);
          }
          return map;
        })
        .catch(() => new Map());
    }
    return thumbLookupPromise;
  }

  /**
   * Resolve `SourceAliasLookup` enriched with the snapshot's `index/sources.json` when available.
   * @param {string} storePath
   * @param {string | null} snapshotId
   * @returns {Promise<ReadonlySourceAliasLookup>}
   */
  function getSnapshotSourceAliasMap(storePath, snapshotId) {
    if (!snapshotId || typeof snapshotClient.fetchSourceCatalog !== "function") {
      return Promise.resolve(defaultSourceAliasMap);
    }
    const cacheKey = `${storePath}::${snapshotId}`;
    let pending = snapshotSourceAliasCache.get(cacheKey);
    if (!pending) {
      pending = Promise.resolve()
        .then(() => snapshotClient.fetchSourceCatalog(storePath, snapshotId))
        .then(entries => (Array.isArray(entries) && entries.length > 0 ? buildSourceAliasLookup(entries) : defaultSourceAliasMap))
        .catch(() => defaultSourceAliasMap);
      setBoundedMapEntry(snapshotSourceAliasCache, cacheKey, pending, 4);
    }
    return pending;
  }

  /**
   * Read confirmed Truesight reviewed group peers for `seedUuids` when Truesight is active and `status === "ready"`.
   * @param {Iterable<string>} seedUuids
   * @returns {Set<string> | null}
   */
  function collectTruesightReviewedPeers(seedUuids) {
    /** @type {string[]} */
    const seeds = [];
    for (const raw of seedUuids) {
      if (typeof raw === "string" && raw.trim()) seeds.push(raw.trim());
    }
    if (seeds.length === 0) return null;

    try {
      const catalog = /** @type {{
        getStatus?: () => { status?: string } | null | undefined,
        read?: (uuids?: readonly string[]) => {
          status?: string,
          entries?: Map<string, { key?: string | null, status?: string }> | Record<string, { key?: string | null, status?: string }>,
          groups?: Map<string, { members?: string[] }> | Record<string, { members?: string[] }>,
        } | null | undefined,
        getMember?: (uuid: string) => { key?: string | null, status?: string } | undefined,
      } | null} */ (getTruesightCatalog());
      if (!catalog) return null;

      if (typeof catalog.getStatus === "function") {
        const statusObj = catalog.getStatus();
        if (statusObj?.status && statusObj.status !== "ready") return null;
      }
      if (typeof catalog.read !== "function") return null;

      const readRes = catalog.read(seeds);
      if (!readRes || (readRes.status && readRes.status !== "ready")) return null;

      const seedSet = new Set(seeds);
      /** @type {Set<string>} */
      const peers = new Set();

      for (const seed of seeds) {
        const member = readRes.entries instanceof Map
          ? readRes.entries.get(seed)
          : (readRes.entries && typeof readRes.entries === "object"
            ? readRes.entries[seed]
            : catalog.getMember?.(seed));
        if (!member || member.status !== "member" || typeof member.key !== "string" || !member.key) {
          continue;
        }
        const group = readRes.groups instanceof Map
          ? readRes.groups.get(member.key)
          : (readRes.groups && typeof readRes.groups === "object" ? readRes.groups[member.key] : undefined);
        if (!Array.isArray(group?.members)) continue;
        for (const peerUuid of group.members) {
          if (typeof peerUuid === "string" && peerUuid.trim() && !seedSet.has(peerUuid.trim())) {
            peers.add(peerUuid.trim());
          }
        }
      }

      return peers.size > 0 ? peers : null;
    } catch {
      return null;
    }
  }

  /**
   * Resolve non-virtual Foundry peer UUIDs confirmed by Truesight for a Neptunium snapshot entry.
   * @param {EntityType} prop
   * @param {string | null | undefined} key
   * @param {string | null} [targetUuid]
   * @returns {Set<string> | null}
   */
  function resolveTruesightFoundryPeersForSnapshot(prop, key, targetUuid = null) {
    /** @type {string[]} */
    const seeds = [];
    if (key) {
      seeds.push(buildVirtualCompendiumUuid(prop, key));
      const existingWorld = prop !== "monster" ? findExistingWorldItemUuid(prop, key) : null;
      if (existingWorld) seeds.push(existingWorld);
    }
    if (targetUuid) seeds.push(targetUuid);

    const peers = collectTruesightReviewedPeers(seeds);
    if (!peers) return null;

    /** @type {Set<string>} */
    const realPeers = new Set();
    for (const uuid of peers) {
      if (!uuid.startsWith("Compendium.neptunium.")) {
        realPeers.add(uuid);
      }
    }
    return realPeers.size > 0 ? realPeers : null;
  }

  /**
   * Collect installed compendium packs matching `documentName` keyed by `pack.collection`.
   * @param {string} documentName
   * @returns {Map<string, FoundryPackLike>}
   */
  function getPacksByDocumentName(documentName) {
    const packs = collectionValues(/** @type {unknown} */ (getPacks()));
    /** @type {Map<string, FoundryPackLike>} */
    const packMap = new Map();
    for (const rawPack of packs) {
      const pack = /** @type {FoundryPackLike | null | undefined} */ (rawPack);
      if (pack?.collection && pack.documentName === documentName) {
        packMap.set(pack.collection, pack);
      }
    }
    return packMap;
  }

  /**
   * Select installed third-party / non-virtual content pack IDs for `reuseInstalledPackIcons`,
   * excluding `neptunium.*` virtual packs, `DEFAULT_SKIP_ASSET_MODULES`, and packs already searched.
   * @param {string} documentName
   * @param {ReadonlyMap<string, FoundryPackLike>} packMap
   * @param {ReadonlySet<string>} excludePackIds
   * @returns {string[]}
   */
  function selectInstalledVisualFallbackPackIds(documentName, packMap, excludePackIds) {
    /** @type {string[]} */
    const out = [];
    for (const [collection, pack] of packMap.entries()) {
      if (excludePackIds.has(collection)) continue;
      if (collection.startsWith("neptunium.") || NEPTUNIUM_VIRTUAL_COLLECTIONS.has(collection)) continue;
      const pkgId = pack.metadata?.packageName || collection.split(".")[0] || "";
      if (!pkgId || pkgId === "neptunium" || DEFAULT_SKIP_ASSET_MODULES.has(pkgId)) continue;
      if (pack.documentName !== documentName) continue;
      out.push(collection);
    }
    return out;
  }

  /**
   * Build and cache `FoundryEntryDescriptor` entries for a single compendium pack using rich index fields.
   * @param {FoundryPackLike} pack
   * @param {ReadonlySourceAliasLookup} sourceAliasMap
   * @returns {Promise<FoundryEntryDescriptor<SrdSpellLike>[]>}
   */
  async function getPackCorrespondenceDescriptors(pack, sourceAliasMap) {
    const cached = packDescriptorsCache.get(pack.collection);
    if (cached) return cached;

    /** @type {FoundryEntryDescriptor<SrdSpellLike>[]} */
    const descriptors = [];
    if (typeof pack.getIndex === "function") {
      const index = await pack.getIndex({ fields: PACK_INDEX_FIELDS });
      const rows = index instanceof Map ? [...index.values()] : [...index.values()];
      const sourceBooks = resolvePackSourceBooks(pack);
      const officialEdition = getOfficialPackEdition(pack.collection);

      for (const row of rows) {
        if (!row || typeof row !== "object" || !row._id) continue;
        const rowRec = /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (row));
        const uuid = typeof row.uuid === "string" && row.uuid.trim()
          ? row.uuid.trim()
          : `Compendium.${pack.collection}.${pack.documentName}.${row._id}`;
        const sys = rowRec.system && typeof rowRec.system === "object"
          ? /** @type {Record<string, unknown>} */ (rowRec.system)
          : null;
        const sysSrc = sys?.source && typeof sys.source === "object"
          ? /** @type {Record<string, unknown>} */ (sys.source)
          : null;
        const npFlags = row.flags?.neptunium && typeof row.flags.neptunium === "object"
          ? row.flags.neptunium
          : null;
        const hasRowEdition = typeof rowRec.rulesEdition === "string"
          || (typeof sysSrc?.rules === "string" && sysSrc.rules.trim() !== "")
          || typeof npFlags?.rulesEdition === "string";

        const normalizedRow = /** @type {SrdSpellLike} */ ({
          ...row,
          uuid,
          ...(officialEdition && !hasRowEdition ? { rulesEdition: officialEdition } : {}),
        });

        const desc = describeFoundryEntry(normalizedRow, {
          packId: pack.collection,
          documentName: pack.documentName,
          sourceAliasMap,
          sourceBooks,
        });
        descriptors.push(desc);
      }
    }

    packDescriptorsCache.set(pack.collection, descriptors);
    return descriptors;
  }

  /**
   * Match a snapshot descriptor/input against an ordered list of candidate packs via `entry-correspondence.mjs`.
   * @param {SnapshotEntryDescriptor | SnapshotDependencyQuery | SpellShardRecord | MonsterShardRecord | GenericEntityShardRecord} snapInput
   * @param {string} documentName
   * @param {readonly string[]} candidatePackIds
   * @param {ReadonlyMap<string, FoundryPackLike>} packMap
   * @param {{
   *   allowVisualSibling: boolean,
   *   requireConcreteEdition?: boolean,
   *   explicitPeerUuids?: ReadonlySet<string> | null,
   *   expectedType?: string | null,
   *   filterUnusableIndexIcons?: boolean,
   *   sourceAliasMap?: ReadonlySourceAliasLookup,
   * }} options
   * @returns {Promise<{
   *   tier: CorrespondenceTier,
   *   canReuseMechanics: boolean,
   *   canReuseVisuals: boolean,
   *   descriptor: FoundryEntryDescriptor<SrdSpellLike>,
   *   pack: FoundryPackLike,
   * } | null>}
   */
  async function matchPacksByCorrespondence(snapInput, documentName, candidatePackIds, packMap, options) {
    if (candidatePackIds.length === 0) return null;
    const sourceAliasMap = options.sourceAliasMap ?? defaultSourceAliasMap;

    /** @type {FoundryEntryDescriptor<SrdSpellLike>[]} */
    const poolDescriptors = [];
    for (const packId of candidatePackIds) {
      const pack = packMap.get(packId);
      if (!pack) continue;
      const packDescs = await getPackCorrespondenceDescriptors(pack, sourceAliasMap);
      for (const desc of packDescs) {
        if (options.expectedType) {
          const rawType = typeof desc.raw?.type === "string" ? desc.raw.type.trim() : "";
          if (rawType && rawType !== options.expectedType) continue;
        }
        if (options.filterUnusableIndexIcons && documentName !== "Actor") {
          if (typeof desc.raw?.img === "string" && isGenericSystemSvgIcon(desc.raw.img)) {
            continue;
          }
        }
        poolDescriptors.push(desc);
      }
    }

    if (poolDescriptors.length === 0) return null;

    const poolIndex = buildFoundryCorrespondenceIndex(poolDescriptors, {
      packPriority: candidatePackIds,
      sourceAliasMap,
    });
    const matchRes = matchSnapshotToFoundryIndex(snapInput, poolIndex, {
      allowVisualSibling: options.allowVisualSibling,
      requireConcreteEdition: options.requireConcreteEdition ?? false,
      explicitPeerUuids: options.explicitPeerUuids ?? null,
      packPriority: candidatePackIds,
      sourceAliasMap,
    });

    if (!matchRes.matched || !matchRes.candidate.packId || !matchRes.candidate.id) {
      return null;
    }
    const winningPack = packMap.get(matchRes.candidate.packId);
    if (!winningPack) return null;

    return {
      tier: matchRes.tier,
      canReuseMechanics: matchRes.canReuseMechanics,
      canReuseVisuals: matchRes.canReuseVisuals,
      descriptor: matchRes.candidate,
      pack: winningPack,
    };
  }

  /**
   * Load either a lightweight visual stub directly from the index row (when `fullDocumentRequired` is `false`
   * and `row.img` is already specific) or the full document via `pack.getDocument(id)`.
   * @param {{ descriptor: FoundryEntryDescriptor<SrdSpellLike>, pack: FoundryPackLike }} hit
   * @param {{ fullDocumentRequired: boolean }} options
   * @returns {Promise<SrdSpellLike | null>}
   */
  async function loadMatchedPackDocument(hit, { fullDocumentRequired }) {
    const rawImg = hit.descriptor.raw?.img;
    if (!fullDocumentRequired && typeof rawImg === "string" && !isGenericSystemSvgIcon(rawImg)) {
      return {
        _id: hit.descriptor.id ?? undefined,
        uuid: hit.descriptor.uuid ?? undefined,
        name: hit.descriptor.englishName ?? hit.descriptor.raw?.name ?? "",
        img: rawImg,
      };
    }

    if (typeof hit.pack.getDocument === "function" && hit.descriptor.id) {
      const doc = await hit.pack.getDocument(hit.descriptor.id);
      if (doc) {
        return doc.uuid
          ? doc
          : { ...doc, uuid: hit.descriptor.uuid ?? undefined };
      }
    }

    if (!fullDocumentRequired && typeof rawImg === "string" && rawImg.trim()) {
      return {
        _id: hit.descriptor.id ?? undefined,
        uuid: hit.descriptor.uuid ?? undefined,
        name: hit.descriptor.englishName ?? hit.descriptor.raw?.name ?? "",
        img: rawImg,
      };
    }

    return null;
  }

  /**
   * Fetch an official SRD compendium document matching `entityType`, strict `rulesEdition`, and `englishName`.
   * @param {EntityType} entityType
   * @param {RulesEdition} rulesEdition
   * @param {string | null} rawEnglishName
   * @param {{ expectedType?: string | null, classIdentifier?: string | null, source?: string | null }} [options]
   * @returns {Promise<SrdSpellLike | null>}
   */
  async function findOfficialSrdEntityDocument(entityType, rulesEdition, rawEnglishName, options = {}) {
    if (!rawEnglishName || !rawEnglishName.trim() || rulesEdition === "unknown") {
      return null;
    }
    const documentName = getEntityDocumentName(entityType);
    const packMap = getPacksByDocumentName(documentName);
    const candidatePackIds = selectCandidateEntityPackIds(entityType, rulesEdition, packMap.keys());
    if (candidatePackIds.length === 0) return null;

    /** @type {SnapshotDependencyQuery} */
    const query = {
      prop: entityType,
      englishName: rawEnglishName,
      rulesEdition,
      ...(options.source ? { source: options.source } : {}),
      ...(options.classIdentifier ? { classIdentifier: options.classIdentifier } : {}),
    };

    const hit = await matchPacksByCorrespondence(query, documentName, candidatePackIds, packMap, {
      allowVisualSibling: false,
      requireConcreteEdition: true,
      expectedType: options.expectedType,
    });
    if (!hit) return null;
    return loadMatchedPackDocument(hit, { fullDocumentRequired: true });
  }

  /**
   * Find an official SRD compendium spell matching `record` strictly within the same rules edition.
   * @param {SpellShardRecord} record
   * @returns {Promise<SrdSpellLike | null>}
   */
  async function findOfficialSrdSpell(record) {
    if (record.identity.rulesEdition === "unknown") return null;
    const packMap = getPacksByDocumentName("Item");
    const candidatePackIds = selectCandidateEntityPackIds("spell", record.identity.rulesEdition, packMap.keys());
    if (candidatePackIds.length === 0) return null;

    const hit = await matchPacksByCorrespondence(record, "Item", candidatePackIds, packMap, {
      allowVisualSibling: false,
      requireConcreteEdition: true,
    });
    if (!hit) return null;
    return loadMatchedPackDocument(hit, { fullDocumentRequired: true });
  }

  /**
   * Find an official SRD compendium monster matching `record` strictly within the same rules edition.
   * @param {MonsterShardRecord} record
   * @returns {Promise<SrdSpellLike | null>}
   */
  async function findOfficialSrdMonster(record) {
    if (record.identity.rulesEdition === "unknown") return null;
    const packMap = getPacksByDocumentName("Actor");
    const candidatePackIds = selectCandidateEntityPackIds("monster", record.identity.rulesEdition, packMap.keys());
    if (candidatePackIds.length === 0) return null;

    const hit = await matchPacksByCorrespondence(record, "Actor", candidatePackIds, packMap, {
      allowVisualSibling: false,
      requireConcreteEdition: true,
    });
    if (!hit) return null;
    return loadMatchedPackDocument(hit, { fullDocumentRequired: true });
  }

  /**
   * Load and cache `SnapshotEntryDescriptor` list for one `EntityType` in `(storePath, snapshotId)`.
   * @param {string} storePath
   * @param {string} snapshotId
   * @param {EntityType} prop
   * @param {ReadonlySourceAliasLookup} sourceAliasMap
   * @returns {Promise<SnapshotEntryDescriptor[]>}
   */
  function getSnapshotDescriptorsForProp(storePath, snapshotId, prop, sourceAliasMap) {
    const snapCacheKey = `${storePath}::${snapshotId}`;
    let byProp = snapshotEntityDescriptorsCache.get(snapCacheKey);
    if (!byProp) {
      byProp = new Map();
    }
    setBoundedMapEntry(snapshotEntityDescriptorsCache, snapCacheKey, byProp, 4);
    let pending = byProp.get(prop);
    if (!pending) {
      pending = Promise.resolve()
        .then(async () => {
          if (prop === "spell") {
            if (typeof snapshotClient.fetchSpellIndex !== "function") return [];
            const spells = await snapshotClient.fetchSpellIndex(storePath, snapshotId);
            return spells.map(s => describeSnapshotEntry(s, { sourceAliasMap }));
          }
          if (prop === "monster") {
            if (typeof snapshotClient.fetchMonsterIndex !== "function") return [];
            const monsters = await snapshotClient.fetchMonsterIndex(storePath, snapshotId);
            return monsters.map(m => describeSnapshotEntry(m, { sourceAliasMap }));
          }
          if (typeof snapshotClient.fetchEntityIndex !== "function") return [];
          const entities = await snapshotClient.fetchEntityIndex(storePath, snapshotId, prop);
          return entities.map(e => describeSnapshotEntry(e.prop ? e : { ...e, prop }, { sourceAliasMap }));
        })
        .catch(() => []);
      byProp.set(prop, pending);
    }
    return pending;
  }

  /**
   * Build a `SnapshotCorrespondenceIndex` covering `entityTypes` in `(storePath, snapshotId)`.
   * @param {string} storePath
   * @param {string} snapshotId
   * @param {readonly EntityType[]} entityTypes
   * @param {ReadonlySourceAliasLookup} sourceAliasMap
   * @returns {Promise<SnapshotCorrespondenceIndex>}
   */
  async function getSnapshotCorrespondencePool(storePath, snapshotId, entityTypes, sourceAliasMap) {
    /** @type {Set<EntityType>} */
    const uniqueTypes = new Set(entityTypes);
    const lists = await Promise.all(
      [...uniqueTypes].map(prop => getSnapshotDescriptorsForProp(storePath, snapshotId, prop, sourceAliasMap)),
    );
    /** @type {SnapshotEntryDescriptor[]} */
    const combined = [];
    for (const list of lists) {
      combined.push(...list);
    }
    return buildSnapshotCorrespondenceIndex(
      { records: /** @type {any} */ (combined.map(d => d.raw)) },
      { sourceAliasMap },
    );
  }

  /**
   * Resolve a referenced spell in `spellIndex` via `buildSnapshotCorrespondenceIndex` + `matchFoundryToSnapshotIndex`
   * (with CJK fallback when a `zh-only` spell is referenced by Chinese name).
   * @param {{ englishName: string, source?: string | null }} ref
   * @param {SnapshotCorrespondenceIndex} spellPool
   * @param {RulesEdition} edition
   * @param {ReadonlySourceAliasLookup} sourceAliasMap
   * @returns {SpellIndexEntry | null}
   */
  function matchSpellRefInSnapshotPool(ref, spellPool, edition, sourceAliasMap) {
    const rawName = (ref.englishName ?? "").trim();
    if (!rawName) return null;

    if (!hasCjk(rawName)) {
      const effectiveSource = ref.source?.trim()
        || (edition === "2024" ? "XPHB" : edition === "2014" ? "PHB" : undefined);
      const res = matchFoundryToSnapshotIndex(
        {
          docType: "Item",
          subtype: "spell",
          name: rawName,
          ...(effectiveSource ? { sourceBook: effectiveSource } : {}),
          ...(edition === "2014" || edition === "2024" ? { rulesEdition: edition } : {}),
        },
        spellPool,
        { allowVisualSibling: false, sourceAliasMap },
      );
      if (res.matched) {
        return /** @type {SpellIndexEntry} */ (res.candidate.raw);
      }
      if (res.reason === "ambiguous" && res.candidates.length > 0) {
        const sameEdOfficial = (edition === "2014" || edition === "2024")
          ? res.candidates.find(c => c.rulesEdition === edition && c.library === "official")
          : null;
        const chosen = sameEdOfficial
          ?? ((edition === "2014" || edition === "2024") ? res.candidates.find(c => c.rulesEdition === edition) : null)
          ?? res.candidates.find(c => c.library === "official")
          ?? res.candidates[0];
        return chosen ? /** @type {SpellIndexEntry} */ (chosen.raw) : null;
      }
      if (edition !== "unknown") {
        // Fallback when parent monster/entity edition differs from a non-reprinted official spell (e.g. XGE spell on 2024 brew)
        const crossRes = matchFoundryToSnapshotIndex(
          {
            docType: "Item",
            subtype: "spell",
            name: rawName,
            ...(ref.source?.trim() ? { sourceBook: ref.source.trim() } : {}),
          },
          spellPool,
          { allowVisualSibling: true, sourceAliasMap },
        );
        if (crossRes.matched) {
          return /** @type {SpellIndexEntry} */ (crossRes.candidate.raw);
        }
      }
    }

    const zhNorm = normalizeChineseKey(rawName);
    if (!zhNorm) return null;
    const zhHits = spellPool.entries.filter(c => c.chineseNameNorm === zhNorm);
    if (zhHits.length === 0) return null;
    if (ref.source) {
      const reqCodes = resolveSourceCodes(ref.source, { sourceAliasMap, allowUnknownDirect: true });
      const exactSrc = zhHits.find(c => [...reqCodes].some(code => c.sourceCodes.has(code)));
      if (exactSrc) return /** @type {SpellIndexEntry} */ (exactSrc.raw);
    }
    if (edition === "2014" || edition === "2024") {
      const sameEd = zhHits.find(c => c.rulesEdition === edition);
      if (sameEd) return /** @type {SpellIndexEntry} */ (sameEd.raw);
    }
    return /** @type {SpellIndexEntry} */ (zhHits[0].raw);
  }

  /**
   * Resolve a referenced `classFeature`, `subclassFeature`, or `feat` in `featurePool` via `entry-correspondence.mjs`
   * (with CJK fallback for `zh-only` homebrew features).
   * @param {{
   *   prop: "classFeature" | "subclassFeature" | "feat",
   *   name: string,
   *   source?: string | null,
   *   className?: string,
   *   subclassShortName?: string,
   *   level?: number,
   *   rulesEdition: RulesEdition,
   * }} ref
   * @param {SnapshotCorrespondenceIndex} featurePool
   * @param {ReadonlySourceAliasLookup} sourceAliasMap
   * @returns {GenericEntityIndexEntry | null}
   */
  function matchFeatureRefInSnapshotPool(ref, featurePool, sourceAliasMap) {
    const rawName = (ref.name ?? "").trim();
    if (!rawName) return null;

    const queryDesc = describeSnapshotEntry(
      {
        prop: ref.prop,
        name: rawName,
        source: ref.source ?? null,
        rulesEdition: ref.rulesEdition,
        className: ref.className ?? null,
        subclassShortName: ref.subclassShortName ?? null,
        level: ref.level ?? null,
      },
      { sourceAliasMap },
    );

    if (!hasCjk(rawName)) {
      const res = matchFoundryToSnapshotIndex(
        {
          docType: "Item",
          subtype: "feat",
          ...(ref.prop !== "feat" ? { featSubType: "class" } : {}),
          name: rawName,
          ...(ref.source ? { sourceBook: ref.source } : {}),
          ...(ref.rulesEdition !== "unknown" ? { rulesEdition: ref.rulesEdition } : {}),
          system: {
            ...(queryDesc.ownerContext.classIdentifier ? { classIdentifier: queryDesc.ownerContext.classIdentifier } : {}),
            ...(typeof ref.level === "number" ? { prerequisites: { level: ref.level } } : {}),
            ...(ref.subclassShortName ? { requirements: `(${ref.subclassShortName})` } : {}),
          },
        },
        featurePool,
        { allowVisualSibling: false, sourceAliasMap },
      );
      if (res.matched) {
        return /** @type {GenericEntityIndexEntry} */ (res.candidate.raw);
      }
      if (res.reason === "ambiguous" && res.candidates.length > 0) {
        const sameEd = ref.rulesEdition === "2014" || ref.rulesEdition === "2024"
          ? res.candidates.find(c => c.rulesEdition === ref.rulesEdition)
          : null;
        return /** @type {GenericEntityIndexEntry} */ ((sameEd ?? res.candidates[0]).raw);
      }
    }

    const zhNorm = queryDesc.chineseNameNorm || normalizeChineseKey(rawName);
    if (!zhNorm) return null;
    let candidates = featurePool.entries.filter(c => c.prop === ref.prop && c.chineseNameNorm === zhNorm);
    if (candidates.length === 0) return null;
    if (typeof ref.level === "number") {
      const lvMatches = candidates.filter(c => c.ownerContext.level === ref.level);
      if (lvMatches.length > 0) candidates = lvMatches;
    }
    if (queryDesc.ownerContext.classIdentifier) {
      const clsMatches = candidates.filter(c => c.ownerContext.classIdentifier === queryDesc.ownerContext.classIdentifier);
      if (clsMatches.length > 0) candidates = clsMatches;
    }
    if (queryDesc.ownerContext.subclassShortName) {
      const subMatches = candidates.filter(c => c.ownerContext.subclassShortName === queryDesc.ownerContext.subclassShortName);
      if (subMatches.length > 0) candidates = subMatches;
    }
    if (queryDesc.sourceCodes.size > 0) {
      const exactSrc = candidates.find(c => [...queryDesc.sourceCodes].some(code => c.sourceCodes.has(code)));
      if (exactSrc) return /** @type {GenericEntityIndexEntry} */ (exactSrc.raw);
    }
    if (ref.rulesEdition === "2014" || ref.rulesEdition === "2024") {
      const sameEd = candidates.find(c => c.rulesEdition === ref.rulesEdition);
      if (sameEd) return /** @type {GenericEntityIndexEntry} */ (sameEd.raw);
    }
    return /** @type {GenericEntityIndexEntry} */ (candidates[0].raw);
  }

  /**
   * Build and cache a `(key -> indexEntry)` lookup Map for `(storePath, snapshotId, prop)` without loading shards.
   * @param {string} storePath
   * @param {string} snapshotId
   * @param {EntityType} prop
   * @returns {Promise<Map<string, SpellIndexEntry | MonsterIndexEntry | GenericEntityIndexEntry>>}
   */
  function getSnapshotIndexLookup(storePath, snapshotId, prop) {
    const snapCacheKey = `${storePath}::${snapshotId}`;
    let byProp = snapshotIndexLookupCache.get(snapCacheKey);
    if (!byProp) {
      byProp = new Map();
    }
    setBoundedMapEntry(snapshotIndexLookupCache, snapCacheKey, byProp, 4);

    let pending = byProp.get(prop);
    if (!pending) {
      pending = Promise.resolve()
        .then(async () => {
          /** @type {Map<string, SpellIndexEntry | MonsterIndexEntry | GenericEntityIndexEntry>} */
          const map = new Map();
          if (prop === "spell") {
            if (typeof snapshotClient.fetchSpellIndex !== "function") return map;
            const entries = await snapshotClient.fetchSpellIndex(storePath, snapshotId);
            for (const entry of entries) if (entry?.key) map.set(entry.key, entry);
            return map;
          }
          if (prop === "monster") {
            if (typeof snapshotClient.fetchMonsterIndex !== "function") return map;
            const entries = await snapshotClient.fetchMonsterIndex(storePath, snapshotId);
            for (const entry of entries) if (entry?.key) map.set(entry.key, entry);
            return map;
          }
          if (typeof snapshotClient.fetchEntityIndex !== "function") return map;
          const entries = await snapshotClient.fetchEntityIndex(storePath, snapshotId, prop);
          for (const entry of entries) if (entry?.key) map.set(entry.key, entry);
          return map;
        })
        .catch(() => new Map());
      byProp.set(prop, pending);
    }
    return pending;
  }

  /**
   * Inspect lightweight manifest & index-level recipe metadata for `recipes-only` short-circuiting without loading shards.
   * @param {{ prop?: EntityType | null, key?: string | null, snapshotId?: string | null }} [options]
   * @returns {Promise<{
   *   indexTracksRecipes: boolean,
   *   snapshotHasAnyRecipes: boolean,
   *   indexEntry: SpellIndexEntry | MonsterIndexEntry | GenericEntityIndexEntry | null,
   * }>}
   */
  async function inspectSnapshotRecipeHint(options = {}) {
    const ctx = await resolveActiveContext();
    const targetSnapshotId = typeof options?.snapshotId === "string" && options.snapshotId.trim()
      ? options.snapshotId.trim()
      : ctx.snapshotId;
    if (!targetSnapshotId) {
      return { indexTracksRecipes: false, snapshotHasAnyRecipes: false, indexEntry: null };
    }

    /** @type {import('../../../types/snapshot.d.ts').SnapshotManifest | null} */
    let manifest = null;
    if (typeof snapshotClient.fetchManifest === "function") {
      try {
        manifest = await snapshotClient.fetchManifest(ctx.storePath, targetSnapshotId);
      } catch {
        manifest = null;
      }
    }

    const recipeCount = manifest?.recipeIndexCount;
    const indexTracksRecipes = typeof recipeCount === "number" && Number.isFinite(recipeCount);
    const snapshotHasAnyRecipes = indexTracksRecipes ? recipeCount > 0 : true;

    let indexEntry = null;
    if (options?.prop && options?.key) {
      const byKey = await getSnapshotIndexLookup(ctx.storePath, targetSnapshotId, options.prop);
      indexEntry = byKey.get(options.key) ?? null;
    }

    return {
      indexTracksRecipes,
      snapshotHasAnyRecipes,
      indexEntry,
    };
  }

  /**
   * Resolve shard bucket for `key`, respecting adaptive `manifest.shardBucketsByType` when `indexEntry.bucket` is absent.
   * @param {EntityType} entityType
   * @param {string} storePath
   * @param {string} snapshotId
   * @param {string} key
   * @param {string | null | undefined} explicitBucket
   * @returns {Promise<string>}
   */
  async function resolveEntityBucket(entityType, storePath, snapshotId, key, explicitBucket) {
    if (explicitBucket) return explicitBucket;
    if (typeof snapshotClient.fetchManifest === "function") {
      const manifest = await snapshotClient.fetchManifest(storePath, snapshotId);
      const bucketCount = manifest?.shardBucketsByType?.[entityType] ?? 256;
      return shardBucket(key, bucketCount);
    }
    return shardBucket(key);
  }

  /**
   * Load the shard record for `key` from the target or active snapshot on demand.
   * @param {string} key
   * @param {SpellIndexEntry | null} [indexEntry]
   * @param {{ snapshotId?: string | null }} [options]
   * @returns {Promise<{ record: SpellShardRecord, snapshotId: string }>}
   */
  async function loadRecordForKey(key, indexEntry = null, options = {}) {
    const ctx = await resolveActiveContext();
    const snapshotId = typeof options?.snapshotId === "string" && options.snapshotId.trim()
      ? options.snapshotId.trim()
      : ctx.snapshotId;
    if (!snapshotId) {
      throw new Error("No active Neptunium snapshot is configured.");
    }
    const bucket = await resolveEntityBucket("spell", ctx.storePath, snapshotId, key, indexEntry?.bucket);
    const record = await snapshotClient.fetchSpellRecord(ctx.storePath, snapshotId, key, bucket);
    if (!record) {
      throw new Error(`Spell "${key}" was not found in snapshot "${snapshotId}" (bucket ${bucket}).`);
    }
    return { record, snapshotId };
  }

  /**
   * Convert a shard record and enrich mechanics/icons across Two-Stage Official Reuse + optional Installed Pack Visual Fallback.
   * @param {SpellShardRecord} record
   * @param {Partial<SpellConversionOptions>} [overrides]
   * @returns {Promise<SpellPreviewResult>}
   */
  async function prepareSpellDocument(record, overrides = {}) {
    const settings = getSettings();
    const ctx = await resolveActiveContext();
    const snapshotId = overrides.snapshotId ?? ctx.snapshotId;
    if (!snapshotId) {
      throw new Error("No active Neptunium snapshot is configured.");
    }

    const nameMode = overrides.nameMode ?? settings.defaultNameMode;
    const converted = convertSpellRecord(record, {
      snapshotId,
      nameMode,
      descriptionLanguage: overrides.descriptionLanguage ?? settings.defaultDescriptionLanguage,
      defaultImg: overrides.defaultImg,
      extraRecipes: overrides.extraRecipes,
      useUpstreamSpellSideData: overrides.useUpstreamSpellSideData,
    });

    if (!settings.reuseOfficialSrd && !settings.reuseInstalledPackIcons) {
      return {
        ...converted,
        srdReused: false,
        srdSourceUuid: null,
      };
    }

    const sourceAliasMap = await getSnapshotSourceAliasMap(ctx.storePath, snapshotId);
    const snapDesc = describeSnapshotEntry(record, { sourceAliasMap });
    const explicitPeerUuids = resolveTruesightFoundryPeersForSnapshot("spell", record.identity.key);
    const explicitIcon = hasExplicitIconOverride(record, overrides);
    const packMap = getPacksByDocumentName("Item");

    let currentDoc = converted.document;
    let srdReused = false;
    /** @type {string | null} */
    let srdSourceUuid = null;
    let visualObtained = explicitIcon;
    /** @type {Set<string>} */
    const searchedPacks = new Set();

    // Stage 1: Same-edition official candidate packs (mechanics + visuals)
    if (settings.reuseOfficialSrd && (record.identity.library === "official" || Boolean(explicitPeerUuids?.size))) {
      const sameEdPacks = selectCandidateEntityPackIds("spell", record.identity.rulesEdition, packMap.keys());
      for (const pid of sameEdPacks) searchedPacks.add(pid);

      const stage1Packs = explicitPeerUuids?.size
        ? [...new Set([...sameEdPacks, ...packMap.keys()])]
        : sameEdPacks;

      const stage1Hit = await matchPacksByCorrespondence(snapDesc, "Item", stage1Packs, packMap, {
        allowVisualSibling: false,
        requireConcreteEdition: !explicitPeerUuids?.size,
        explicitPeerUuids,
        sourceAliasMap,
      });

      if (stage1Hit && stage1Hit.canReuseMechanics) {
        const srdDoc = await loadMatchedPackDocument(stage1Hit, { fullDocumentRequired: true });
        if (srdDoc) {
          const skipUpstreamSpellSideData = record.identity.library !== "ours" && !overrides.useUpstreamSpellSideData;
          const reused = applySrdReuse(currentDoc, srdDoc, {
            matchTier: stage1Hit.tier,
            reuseIcon: !explicitIcon,
            ignoreSrdActivities: Boolean(converted.overrideSrd || (!skipUpstreamSpellSideData && record.sideData?.ignoreSrdActivities)),
            ignoreSrdEffects: Boolean(converted.overrideSrd || (!skipUpstreamSpellSideData && record.sideData?.ignoreSrdEffects)),
            nameMode,
          });
          if (reused.reusedActivities) {
            applyAttackOtherActivityPolicy(reused.document.system.activities);
          }
          currentDoc = reused.document;
          srdReused = reused.reusedActivities || reused.reusedIcon;
          srdSourceUuid = reused.srdSourceUuid;
          if (reused.reusedIcon && !isGenericSystemSvgIcon(currentDoc.img)) visualObtained = true;
        }
      }
    }

    // Stage 2: Official visual-sibling fallback across both editions (icons ONLY, never cross-edition mechanics)
    if (settings.reuseOfficialSrd && !visualObtained) {
      const visualOfficialPacks = selectVisualFallbackEntityPackIds("spell", record.identity.rulesEdition, packMap.keys());
      for (const pid of visualOfficialPacks) searchedPacks.add(pid);

      const stage2Hit = await matchPacksByCorrespondence(snapDesc, "Item", visualOfficialPacks, packMap, {
        allowVisualSibling: true,
        requireConcreteEdition: false,
        explicitPeerUuids,
        filterUnusableIndexIcons: true,
        sourceAliasMap,
      });

      if (stage2Hit) {
        const visDoc = await loadMatchedPackDocument(stage2Hit, { fullDocumentRequired: false });
        if (visDoc) {
          const visReused = applySrdReuse(currentDoc, visDoc, { matchTier: "visual-sibling" });
          currentDoc = visReused.document;
          if (visReused.reusedIcon && !isGenericSystemSvgIcon(currentDoc.img)) visualObtained = true;
        }
      }
    }

    // Stage 3: Optional installed content packs visual fallback + thumbnail rewrite (icons ONLY, never third-party mechanics)
    if (settings.reuseInstalledPackIcons && !visualObtained) {
      const installedPacks = selectInstalledVisualFallbackPackIds("Item", packMap, searchedPacks);
      const stage3Hit = await matchPacksByCorrespondence(snapDesc, "Item", installedPacks, packMap, {
        allowVisualSibling: true,
        requireConcreteEdition: false,
        explicitPeerUuids,
        filterUnusableIndexIcons: true,
        sourceAliasMap,
      });

      if (stage3Hit) {
        const visDoc = await loadMatchedPackDocument(stage3Hit, { fullDocumentRequired: false });
        if (visDoc) {
          const thumbMap = await getThumbLookupMap();
          const rewritten = rewriteVisualDocWithThumbMap(visDoc, thumbMap);
          const instReused = applySrdReuse(currentDoc, rewritten, { matchTier: "visual-sibling" });
          currentDoc = instReused.document;
          if (instReused.reusedIcon) visualObtained = true;
        }
      }
    }

    return {
      document: currentDoc,
      warnings: converted.warnings,
      degraded: converted.degraded,
      srdReused,
      srdSourceUuid,
    };
  }

  /**
   * Enumerate unlocked GM compendium pack targets for a given Foundry `documentName`.
   * @param {"Item" | "Actor" | "RollTable" | "JournalEntry"} documentName
   * @returns {ImportTargetDescriptor[]}
   */
  function listUnlockedPackTargets(documentName) {
    if (!getUser()?.isGM) return [];
    const packs = /** @type {FoundryPackLike[]} */ (collectionValues(getPacks()));
    return packs
      .filter(pack => pack?.collection && pack.documentName === documentName && !pack.locked)
      .sort((a, b) => String(a.metadata?.label ?? a.title ?? a.collection)
        .localeCompare(String(b.metadata?.label ?? b.title ?? b.collection)))
      .map(pack => {
        const packLabel = pack.metadata?.label ?? pack.title ?? pack.collection;
        return {
          id: `pack:${pack.collection}`,
          kind: "pack",
          packId: pack.collection,
          label: `${localize("NEPTUNIUM.Target.PackPrefix")}: ${packLabel}`,
        };
      });
  }

  /**
   * Enumerate available Item import destinations (`world`, owned Actors, unlocked GM Item packs).
   * @returns {ImportTargetDescriptor[]}
   */
  function listImportTargets() {
    /** @type {ImportTargetDescriptor[]} */
    const targets = [];

    if (canCreateWorldItem()) {
      targets.push({
        id: "world",
        kind: "world",
        label: localize("NEPTUNIUM.Target.WorldItems"),
      });
    }

    const actors = /** @type {FoundryActorLike[]} */ (collectionValues(getActors()));
    const sortedActors = [...actors]
      .filter(actor => actor?.id && actor.isOwner)
      .sort((a, b) => String(a.name ?? "").localeCompare(String(b.name ?? "")));
    for (const actor of sortedActors) {
      targets.push({
        id: `actor:${actor.id}`,
        kind: "actor",
        documentId: actor.id,
        label: `${localize("NEPTUNIUM.Target.ActorPrefix")}: ${actor.name}`,
      });
    }

    targets.push(...listUnlockedPackTargets("Item"));
    return targets;
  }

  /**
   * Wrap DB creation calls cleanly when `cprMedkitBridge` is active to suppress duplicate `createItem` hooks.
   * @template T
   * @param {() => Promise<T>} fn
   * @param {string | null} [suppressKey]
   * @returns {Promise<T>}
   */
  function runWithCreateSuppression(fn, suppressKey = null) {
    const bridge = getCprMedkitBridge?.();
    if (bridge && typeof bridge.withSuppressedCreateHook === "function") {
      return bridge.withSuppressedCreateHook(fn, suppressKey);
    }
    return fn();
  }

  /**
   * Materialize converted Item document data into a World Item, owned Actor, or unlocked Compendium.
   * @param {Dnd5eSpellDocumentData | Dnd5eGenericItemDocumentData} documentData
   * @param {string} [targetId]
   * @param {ItemImportOptions} [importOptions]
   * @returns {Promise<unknown>}
   */
  async function importSpellData(documentData, targetId = "world", importOptions = {}) {
    const payload = /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (structuredClone(documentData)));
    stripVirtualCompendiumSource(payload);
    const bridge = getCprMedkitBridge?.() ?? null;
    const payloadNp = payload.flags && typeof payload.flags === "object"
      ? (/** @type {Record<string, unknown>} */ (payload.flags)).neptunium
      : null;
    const suppressKey = payloadNp && typeof payloadNp === "object" && typeof (/** @type {Record<string, unknown>} */ (payloadNp)).key === "string"
      ? String((/** @type {Record<string, unknown>} */ (payloadNp)).key)
      : null;

    if (!targetId || targetId === "world") {
      if (!canCreateWorldItem()) {
        throw new Error("Current user does not have permission to create world Items.");
      }
      const created = await runWithCreateSuppression(() =>
        createItem(payload, { keepEmbeddedIds: true, neptuniumSkipExternalHandover: true }),
      suppressKey);
      if (bridge && typeof bridge.applyPreferredExternalAutomation === "function" && created) {
        await bridge.applyPreferredExternalAutomation(created, {
          targetKind: "world",
          preferExternalAutomation: importOptions?.preferExternalAutomation,
        });
      }
      return created;
    }

    if (targetId.startsWith("actor:")) {
      const actorId = targetId.slice("actor:".length);
      const actors = /** @type {FoundryActorLike[]} */ (collectionValues(getActors()));
      const actor = actors.find(entry => entry?.id === actorId);
      if (!actor || !actor.isOwner) {
        throw new Error(`Owned actor "${actorId}" not found.`);
      }
      const created = await runWithCreateSuppression(() =>
        actor.createEmbeddedDocuments("Item", [payload], {
          keepEmbeddedIds: true,
          neptuniumSkipExternalHandover: true,
        }),
      suppressKey);
      const itemDoc = Array.isArray(created) ? (created[0] ?? created) : created;
      if (bridge && typeof bridge.applyPreferredExternalAutomation === "function" && itemDoc) {
        const actorRec = /** @type {{ type?: string, items?: unknown }} */ (/** @type {unknown} */ (actor));
        const hasClassItem = collectionValues(actorRec.items).some(
          entry => entry && typeof entry === "object" && (/** @type {{ type?: unknown }} */ (entry)).type === "class",
        );
        await bridge.applyPreferredExternalAutomation(itemDoc, {
          targetKind: "actor",
          actorType: actorRec.type ?? null,
          hasClassItem,
          preferExternalAutomation: importOptions?.preferExternalAutomation,
        });
      }
      return itemDoc;
    }

    if (targetId.startsWith("pack:")) {
      if (!getUser()?.isGM) {
        throw new Error("Only GMs may import items into a compendium pack.");
      }
      const packId = targetId.slice("pack:".length);
      const packs = /** @type {FoundryPackLike[]} */ (collectionValues(getPacks()));
      const pack = packs.find(entry => entry?.collection === packId);
      if (!pack || pack.documentName !== "Item" || pack.locked) {
        throw new Error(`Unlocked Item compendium "${packId}" is unavailable.`);
      }
      return createItem(payload, { pack: packId, keepEmbeddedIds: true });
    }

    throw new Error(`Unsupported import target "${targetId}".`);
  }

  /**
   * Load the monster shard record for `key` from the target or active snapshot on demand.
   * @param {string} key
   * @param {MonsterIndexEntry | null} [indexEntry]
   * @param {{ snapshotId?: string | null }} [options]
   * @returns {Promise<{ record: MonsterShardRecord, snapshotId: string }>}
   */
  async function loadMonsterRecordForKey(key, indexEntry = null, options = {}) {
    const ctx = await resolveActiveContext();
    const snapshotId = typeof options?.snapshotId === "string" && options.snapshotId.trim()
      ? options.snapshotId.trim()
      : ctx.snapshotId;
    if (!snapshotId) {
      throw new Error("No active Neptunium snapshot is configured.");
    }
    const bucket = await resolveEntityBucket("monster", ctx.storePath, snapshotId, key, indexEntry?.bucket);
    const record = await snapshotClient.fetchMonsterRecord(ctx.storePath, snapshotId, key, bucket);
    if (!record) {
      throw new Error(`Monster "${key}" was not found in snapshot "${snapshotId}" (bucket ${bucket}).`);
    }
    return { record, snapshotId };
  }

  /**
   * Convert a monster shard record and enrich portrait, token, and embedded action icons ONLY
   * (never overwriting converted stats, damage, or activities).
   * @param {MonsterShardRecord} record
   * @param {Partial<MonsterConversionOptions>} [overrides]
   * @returns {Promise<MonsterPreviewResult>}
   */
  async function prepareMonsterDocument(record, overrides = {}) {
    const settings = getSettings();
    const ctx = await resolveActiveContext();
    const snapshotId = overrides.snapshotId ?? ctx.snapshotId;
    if (!snapshotId) {
      throw new Error("No active Neptunium snapshot is configured.");
    }

    const converted = convertMonsterRecord(record, {
      snapshotId,
      nameMode: overrides.nameMode ?? settings.defaultNameMode,
      descriptionLanguage: overrides.descriptionLanguage ?? settings.defaultDescriptionLanguage,
      defaultImg: overrides.defaultImg,
      extraRecipes: overrides.extraRecipes,
    });

    if (!settings.reuseOfficialSrd && !settings.reuseInstalledPackIcons) {
      return {
        ...converted,
        srdReused: false,
        srdSourceUuid: null,
      };
    }

    const sourceAliasMap = await getSnapshotSourceAliasMap(ctx.storePath, snapshotId);
    const snapDesc = describeSnapshotEntry(record, { sourceAliasMap });
    const explicitPeerUuids = resolveTruesightFoundryPeersForSnapshot("monster", record.identity.key);
    const explicitIcon = hasExplicitIconOverride(record, overrides);
    const packMap = getPacksByDocumentName("Actor");

    let currentDoc = converted.document;
    let srdReused = false;
    /** @type {string | null} */
    let srdSourceUuid = null;
    let visualObtained = explicitIcon;
    /** @type {Set<string>} */
    const searchedPacks = new Set();

    // Stage 1: Same-edition official monster packs (portrait + token + embedded action icons + SRD provenance)
    if (settings.reuseOfficialSrd && (record.identity.library === "official" || Boolean(explicitPeerUuids?.size))) {
      const sameEdPacks = selectCandidateEntityPackIds("monster", record.identity.rulesEdition, packMap.keys());
      for (const pid of sameEdPacks) searchedPacks.add(pid);

      const stage1Packs = explicitPeerUuids?.size
        ? [...new Set([...sameEdPacks, ...packMap.keys()])]
        : sameEdPacks;

      const stage1Hit = await matchPacksByCorrespondence(snapDesc, "Actor", stage1Packs, packMap, {
        allowVisualSibling: false,
        requireConcreteEdition: !explicitPeerUuids?.size,
        explicitPeerUuids,
        sourceAliasMap,
      });

      if (stage1Hit && stage1Hit.canReuseMechanics) {
        const srdDoc = await loadMatchedPackDocument(stage1Hit, { fullDocumentRequired: true });
        if (srdDoc) {
          const reused = applyMonsterSrdPortraitReuse(currentDoc, srdDoc, {
            matchTier: stage1Hit.tier,
            reuseIcon: !explicitIcon,
          });
          currentDoc = reused.document;
          srdReused = reused.reusedPortrait || reused.reusedItemIcons > 0;
          srdSourceUuid = reused.srdSourceUuid;
          if (reused.reusedPortrait && !isGenericSystemSvgIcon(currentDoc.img)) visualObtained = true;
        }
      }
    }

    // Stage 2: Cross-edition official visual-sibling fallback
    if (settings.reuseOfficialSrd && !visualObtained) {
      const visualOfficialPacks = selectVisualFallbackEntityPackIds("monster", record.identity.rulesEdition, packMap.keys());
      for (const pid of visualOfficialPacks) searchedPacks.add(pid);

      const stage2Hit = await matchPacksByCorrespondence(snapDesc, "Actor", visualOfficialPacks, packMap, {
        allowVisualSibling: true,
        requireConcreteEdition: false,
        explicitPeerUuids,
        sourceAliasMap,
      });

      if (stage2Hit) {
        const visDoc = await loadMatchedPackDocument(stage2Hit, { fullDocumentRequired: true });
        if (visDoc) {
          const visReused = applyMonsterSrdPortraitReuse(currentDoc, visDoc, { matchTier: "visual-sibling" });
          currentDoc = visReused.document;
          if (visReused.reusedPortrait && !isGenericSystemSvgIcon(currentDoc.img)) visualObtained = true;
        }
      }
    }

    // Stage 3: Optional installed Actor packs visual fallback + thumbnail rewrite
    if (settings.reuseInstalledPackIcons && !visualObtained) {
      const installedPacks = selectInstalledVisualFallbackPackIds("Actor", packMap, searchedPacks);
      const stage3Hit = await matchPacksByCorrespondence(snapDesc, "Actor", installedPacks, packMap, {
        allowVisualSibling: true,
        requireConcreteEdition: false,
        explicitPeerUuids,
        sourceAliasMap,
      });

      if (stage3Hit) {
        const instDoc = await loadMatchedPackDocument(stage3Hit, { fullDocumentRequired: true });
        if (instDoc) {
          const thumbMap = await getThumbLookupMap();
          const rewritten = rewriteVisualDocWithThumbMap(instDoc, thumbMap);
          const instReused = applyMonsterSrdPortraitReuse(currentDoc, rewritten, { matchTier: "visual-sibling" });
          currentDoc = instReused.document;
          if (instReused.reusedPortrait) visualObtained = true;
        }
      }
    }

    return {
      document: currentDoc,
      spellReferences: converted.spellReferences,
      warnings: converted.warnings,
      degraded: converted.degraded,
      srdReused,
      srdSourceUuid,
    };
  }

  /**
   * Enumerate available monster Actor import destinations (`world` Actors and unlocked GM Actor packs).
   * @returns {ImportTargetDescriptor[]}
   */
  function listMonsterImportTargets() {
    /** @type {ImportTargetDescriptor[]} */
    const targets = [];

    if (canCreateWorldActor()) {
      targets.push({
        id: "world",
        kind: "world",
        label: localize("NEPTUNIUM.Target.WorldActors"),
      });
    }

    targets.push(...listUnlockedPackTargets("Actor"));
    return targets;
  }

  /**
   * Locate an existing persisted World `Item` matching `flags.neptunium.key` and `prop`.
   * @param {EntityType} prop
   * @param {string} key
   * @returns {string | null}
   */
  function findExistingWorldItemUuid(prop, key) {
    const items = collectionValues(getItems());
    for (const raw of items) {
      if (!raw || typeof raw !== "object") continue;
      const item = /** @type {{ id?: string, _id?: string, uuid?: string, flags?: { neptunium?: { prop?: string, key?: string } } }} */ (raw);
      const np = item.flags?.neptunium;
      if (np?.key !== key || np?.prop !== prop) continue;
      if (typeof item.uuid === "string" && item.uuid.trim()) return item.uuid.trim();
      const id = String(item.id ?? item._id ?? "").trim();
      if (id) return `Item.${id}`;
    }
    return null;
  }

  /** @type {Map<string, string>} */
  const managedFolderIdCache = new Map();

  /**
   * Find or idempotently create a managed World `Item` folder for materialized dependencies.
   * @param {"features" | "spells"} kind
   * @returns {Promise<string | null>}
   */
  async function ensureManagedDependencyFolder(kind) {
    const folderTag = `neptunium-${kind}`;
    const folders = collectionValues(getFolders());
    for (const raw of folders) {
      if (!raw || typeof raw !== "object") continue;
      const f = /** @type {{ id?: string, _id?: string, type?: string, flags?: { neptunium?: { managedFolder?: string } } }} */ (raw);
      if (f.type === "Item" && f.flags?.neptunium?.managedFolder === folderTag) {
        const fid = String(f.id ?? f._id ?? "").trim();
        if (fid) {
          managedFolderIdCache.set(folderTag, fid);
          return fid;
        }
      }
    }
    const cached = managedFolderIdCache.get(folderTag);
    if (cached && folders.some(raw => {
      const f = /** @type {{ id?: string, _id?: string } | null} */ (raw);
      return String(f?.id ?? f?._id ?? "") === cached;
    })) {
      return cached;
    }
    const folderName = kind === "spells"
      ? localize("NEPTUNIUM.Folder.Spells")
      : localize("NEPTUNIUM.Folder.Features");
    try {
      const created = /** @type {{ id?: string, _id?: string } | null} */ (
        await createFolder({
          name: folderName && folderName !== `NEPTUNIUM.Folder.${kind === "spells" ? "Spells" : "Features"}`
            ? folderName
            : (kind === "spells" ? "Neptunium · Spells" : "Neptunium · Features"),
          type: "Item",
          flags: { neptunium: { managedFolder: folderTag } },
        })
      );
      const fid = String(created?.id ?? created?._id ?? "").trim();
      if (fid) {
        managedFolderIdCache.set(folderTag, fid);
        return fid;
      }
    } catch (err) {
      console.warn(`neptunium | Failed to create managed folder "${folderTag}":`, err);
    }
    return null;
  }

  /**
   * Resolve and optionally materialize referenced feature & spell UUIDs for `class`, `subclass`, `background`, `race`, or `item`.
   * Priority:
   * 1. Edition-matching official compendium UUID (`Compendium.<pkg>.<pack>.Item.<id>`) when `reuseOfficialSrd` is enabled;
   * 2. Existing World `Item` matching `flags.neptunium.key` (`Item.<id>`);
   * 3. When `materializeDependencies` is true, idempotently create the dependency `Item` inside a managed World Folder
   *    and bind its real persisted `Item.<id>` UUID. Never returns `Compendium.neptunium.*` or `@spell[...]`.
   * @param {EntityType} entityType
   * @param {GenericEntityShardRecord} record
   * @param {{
   *   snapshotId: string,
   *   storePath: string,
   *   materializeDependencies: boolean,
   *   nameMode: SpellDisplayNameMode,
   *   descriptionLanguage: SpellDescriptionLanguage,
   *   sourceAliasMap: ReadonlySourceAliasLookup,
   * }} ctx
   * @returns {Promise<{
   *   resolveFeatureUuid: NonNullable<GenericItemConversionOptions["resolveFeatureUuid"]>,
   *   resolveSpellUuid: NonNullable<GenericItemConversionOptions["resolveSpellUuid"]>,
   * }>}
   */
  async function resolveEntityDependencies(entityType, record, ctx) {
    const settings = getSettings();
    const rulesEdition = record.identity.rulesEdition;
    const structural = record.english ?? record.chinese ?? {};
    const packMap = getPacksByDocumentName("Item");

    /** @type {Array<{ prop: "classFeature" | "subclassFeature" | "feat", name: string, baseName?: string, source: string, className?: string, subclassShortName?: string, level?: number, rulesEdition: RulesEdition }>} */
    const featureRefs = [];
    /** @type {Array<{ name: string, source: string, rulesEdition: RulesEdition }>} */
    const spellRefs = [];

    if (entityType === "class" || entityType === "subclass") {
      const extracted = extractClassDependencyRefs(entityType, record);
      featureRefs.push(...extracted.features);
      spellRefs.push(...extracted.spells);
    } else if (entityType === "background") {
      for (const f of extractFeatGrantRefs(structural.feats, rulesEdition)) {
        featureRefs.push({ prop: "feat", name: f.name, baseName: f.baseName, source: f.source, rulesEdition: f.rulesEdition });
      }
      spellRefs.push(...extractAdditionalSpellRefs(structural.additionalSpells, rulesEdition));
    } else if (entityType === "race") {
      for (const f of extractFeatGrantRefs(structural.feats, rulesEdition)) {
        featureRefs.push({ prop: "feat", name: f.name, baseName: f.baseName, source: f.source, rulesEdition: f.rulesEdition });
      }
      spellRefs.push(...extractAdditionalSpellRefs(structural.additionalSpells, rulesEdition));
    } else if (entityType === "item") {
      for (const sp of extractItemAttachedSpellRefs(structural)) {
        spellRefs.push({
          name: sp.name,
          source: sp.source || (rulesEdition === "2024" ? "XPHB" : "PHB"),
          rulesEdition,
        });
      }
    }
    spellRefs.push(...extractSideDataSpellTagRefs(record.sideData, rulesEdition));

    /** @type {Map<string, string>} */
    const featureUuidMap = new Map();
    /** @type {Map<string, string>} */
    const spellUuidMap = new Map();
    /** @type {Map<string, string>} */
    const materializedByKey = new Map();
    /** @type {Map<string, SnapshotCorrespondenceIndex>} */
    const featurePoolCache = new Map();

    const makeFeatureLookupKey = (/** @type {{ prop: string, name: string, className?: string, subclassShortName?: string, level?: number }} */ r) =>
      `${r.prop}|${normalizeKeyPart(r.name)}|${buildAsciiIdentifier(r.className) || normalizeKeyPart(r.className)}|${normalizeKeyPart(r.subclassShortName)}|${r.level ?? ""}`;

    const makeSpellLookupKey = (/** @type {{ name: string, source?: string }} */ r) =>
      `${normalizeKeyPart(r.name)}|${normalizeKeyPart(r.source)}`;

    // 1. Resolve feature dependencies
    const parentIsOfficial = record.identity.library === "official";
    for (const fRef of featureRefs) {
      const fKey = makeFeatureLookupKey(fRef);
      if (featureUuidMap.has(fKey)) continue;

      /** @type {string | null} */
      let resolvedUuid = null;
      const clsIdent = fRef.className ? resolveParentClassIdentifier(fRef.className, null, fRef.className) : null;
      const allowFeatureSrd = fRef.prop === "feat"
        ? (parentIsOfficial || isOfficialSourceRef(fRef.source))
        : parentIsOfficial;

      if (settings.reuseOfficialSrd && allowFeatureSrd && fRef.rulesEdition !== "unknown") {
        const candPacks = selectCandidateEntityPackIds(fRef.prop, fRef.rulesEdition, packMap.keys());
        const tryOfficialFeature = async (/** @type {string} */ featName) => {
          /** @type {SnapshotDependencyQuery} */
          const q = {
            prop: fRef.prop,
            englishName: featName,
            source: fRef.source,
            rulesEdition: fRef.rulesEdition,
            classIdentifier: clsIdent,
            subclassShortName: fRef.subclassShortName ?? null,
            level: fRef.level ?? null,
          };
          return matchPacksByCorrespondence(q, "Item", candPacks, packMap, {
            allowVisualSibling: false,
            requireConcreteEdition: true,
            expectedType: "feat",
            sourceAliasMap: ctx.sourceAliasMap,
          });
        };
        const srdHit = (await tryOfficialFeature(fRef.name))
          ?? (fRef.baseName && fRef.baseName !== fRef.name ? await tryOfficialFeature(fRef.baseName) : null);
        if (srdHit?.descriptor.uuid) {
          resolvedUuid = srdHit.descriptor.uuid;
        }
      }

      if (!resolvedUuid && typeof snapshotClient.fetchEntityIndex === "function") {
        let pool = featurePoolCache.get(fRef.prop);
        if (!pool) {
          pool = await getSnapshotCorrespondencePool(ctx.storePath, ctx.snapshotId, [fRef.prop], ctx.sourceAliasMap);
          featurePoolCache.set(fRef.prop, pool);
        }
        const matched = matchFeatureRefInSnapshotPool(fRef, pool, ctx.sourceAliasMap)
          ?? (fRef.baseName && fRef.baseName !== fRef.name
            ? matchFeatureRefInSnapshotPool({ ...fRef, name: fRef.baseName }, pool, ctx.sourceAliasMap)
            : null);

        if (matched) {
          resolvedUuid = materializedByKey.get(`${fRef.prop}|${matched.key}`)
            ?? findExistingWorldItemUuid(fRef.prop, matched.key);
          if (!resolvedUuid && ctx.materializeDependencies && canCreateWorldItem()) {
            try {
              const { record: depRecord } = await loadEntityRecordForKey(fRef.prop, matched.key, matched, {
                snapshotId: ctx.snapshotId,
              });
              const depPrepared = await prepareEntityDocument(fRef.prop, depRecord, {
                snapshotId: ctx.snapshotId,
                nameMode: ctx.nameMode,
                descriptionLanguage: ctx.descriptionLanguage,
                materializeDependencies: false,
              });
              const folderId = await ensureManagedDependencyFolder("features");
              const payload = /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (structuredClone(depPrepared.document)));
              stripVirtualCompendiumSource(payload);
              if (folderId) payload.folder = folderId;
              const created = /** @type {{ id?: string, _id?: string, uuid?: string } | null} */ (
                await runWithCreateSuppression(
                  () => createItem(payload, { keepEmbeddedIds: true, neptuniumSkipExternalHandover: true }),
                  matched.key,
                )
              );
              const createdUuid = typeof created?.uuid === "string" && created.uuid.trim()
                ? created.uuid.trim()
                : (created?.id || created?._id ? `Item.${created.id ?? created._id}` : null);
              if (createdUuid && !createdUuid.startsWith("Compendium.neptunium.")) {
                resolvedUuid = createdUuid;
                materializedByKey.set(`${fRef.prop}|${matched.key}`, createdUuid);
              }
            } catch (depErr) {
              console.warn(`neptunium | Failed to materialize dependency ${fRef.prop} "${fRef.name}":`, depErr);
            }
          }
        }
      }

      if (resolvedUuid && !resolvedUuid.startsWith("Compendium.neptunium.")) {
        featureUuidMap.set(fKey, resolvedUuid);
        if (fRef.baseName && fRef.baseName !== fRef.name) {
          const baseKey = makeFeatureLookupKey({ ...fRef, name: fRef.baseName });
          if (!featureUuidMap.has(baseKey)) featureUuidMap.set(baseKey, resolvedUuid);
        }
      }
    }

    // 2. Resolve spell dependencies
    /** @type {SnapshotCorrespondenceIndex | null} */
    let spellPoolCache = null;
    for (const sRef of spellRefs) {
      const sKey = makeSpellLookupKey(sRef);
      const nameOnlyKey = makeSpellLookupKey({ name: sRef.name, source: "" });
      if (spellUuidMap.has(sKey)) continue;

      /** @type {string | null} */
      let resolvedUuid = null;
      const allowSpellSrd = !sRef.source || isOfficialSourceRef(sRef.source);
      if (settings.reuseOfficialSrd && allowSpellSrd && sRef.rulesEdition !== "unknown") {
        const candPacks = selectCandidateEntityPackIds("spell", sRef.rulesEdition, packMap.keys());
        const srdHit = await matchPacksByCorrespondence(
          { prop: "spell", englishName: sRef.name, source: sRef.source, rulesEdition: sRef.rulesEdition },
          "Item",
          candPacks,
          packMap,
          {
            allowVisualSibling: false,
            requireConcreteEdition: true,
            expectedType: "spell",
            sourceAliasMap: ctx.sourceAliasMap,
          },
        );
        if (srdHit?.descriptor.uuid) {
          resolvedUuid = srdHit.descriptor.uuid;
        }
      }

      if (!resolvedUuid) {
        if (!spellPoolCache) {
          spellPoolCache = await getSnapshotCorrespondencePool(ctx.storePath, ctx.snapshotId, ["spell"], ctx.sourceAliasMap);
        }
        const matched = matchSpellRefInSnapshotPool(
          { englishName: sRef.name, source: sRef.source },
          spellPoolCache,
          sRef.rulesEdition,
          ctx.sourceAliasMap,
        );
        if (matched) {
          resolvedUuid = materializedByKey.get(`spell|${matched.key}`)
            ?? findExistingWorldItemUuid("spell", matched.key);
          if (!resolvedUuid && ctx.materializeDependencies && canCreateWorldItem()) {
            try {
              const { record: spRecord } = await loadRecordForKey(matched.key, matched, { snapshotId: ctx.snapshotId });
              const spPrepared = await prepareSpellDocument(spRecord, {
                snapshotId: ctx.snapshotId,
                nameMode: ctx.nameMode,
                descriptionLanguage: ctx.descriptionLanguage,
              });
              const folderId = await ensureManagedDependencyFolder("spells");
              const payload = /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (structuredClone(spPrepared.document)));
              stripVirtualCompendiumSource(payload);
              if (folderId) payload.folder = folderId;
              const created = /** @type {{ id?: string, _id?: string, uuid?: string } | null} */ (
                await runWithCreateSuppression(
                  () => createItem(payload, { keepEmbeddedIds: true, neptuniumSkipExternalHandover: true }),
                  matched.key,
                )
              );
              const createdUuid = typeof created?.uuid === "string" && created.uuid.trim()
                ? created.uuid.trim()
                : (created?.id || created?._id ? `Item.${created.id ?? created._id}` : null);
              if (createdUuid && !createdUuid.startsWith("Compendium.neptunium.")) {
                resolvedUuid = createdUuid;
                materializedByKey.set(`spell|${matched.key}`, createdUuid);
              }
            } catch (spErr) {
              console.warn(`neptunium | Failed to materialize dependency spell "${sRef.name}":`, spErr);
            }
          }
        }
      }

      if (resolvedUuid && !resolvedUuid.startsWith("Compendium.neptunium.")) {
        spellUuidMap.set(sKey, resolvedUuid);
        if (!spellUuidMap.has(nameOnlyKey)) spellUuidMap.set(nameOnlyKey, resolvedUuid);
      }
    }

    return {
      resolveFeatureUuid: ref => featureUuidMap.get(makeFeatureLookupKey(ref)) ?? null,
      resolveSpellUuid: ref =>
        spellUuidMap.get(makeSpellLookupKey(ref))
        ?? spellUuidMap.get(makeSpellLookupKey({ name: ref.name, source: "" }))
        ?? null,
    };
  }

  /**
   * Load a generic M5/M6 entity shard record for `key` on demand.
   * @param {EntityType} entityType
   * @param {string} key
   * @param {GenericEntityIndexEntry | null} [indexEntry]
   * @param {{ snapshotId?: string | null }} [options]
   * @returns {Promise<{ record: GenericEntityShardRecord, snapshotId: string }>}
   */
  async function loadEntityRecordForKey(entityType, key, indexEntry = null, options = {}) {
    const ctx = await resolveActiveContext();
    const snapshotId = typeof options?.snapshotId === "string" && options.snapshotId.trim()
      ? options.snapshotId.trim()
      : ctx.snapshotId;
    if (!snapshotId) {
      throw new Error("No active Neptunium snapshot is configured.");
    }
    if (typeof snapshotClient.fetchEntityRecord !== "function") {
      throw new Error("SnapshotClient does not support generic entity shard loading.");
    }
    const bucket = await resolveEntityBucket(entityType, ctx.storePath, snapshotId, key, indexEntry?.bucket);
    const record = await snapshotClient.fetchEntityRecord(ctx.storePath, snapshotId, entityType, key, bucket);
    if (!record) {
      throw new Error(`Entity "${entityType}" key "${key}" was not found in snapshot "${snapshotId}" (bucket ${bucket}).`);
    }
    return { record, snapshotId };
  }

  /**
   * Resolve parent base race record for a `subprop === "subrace"` record if available in the active snapshot.
   * @param {GenericEntityShardRecord} record
   * @param {string} storePath
   * @param {string} snapshotId
   * @param {ReadonlySourceAliasLookup} sourceAliasMap
   * @returns {Promise<GenericEntityShardRecord | null>}
   */
  async function loadParentRaceIfNeeded(record, storePath, snapshotId, sourceAliasMap) {
    if (record.subprop !== "subrace" && record.identity.subprop !== "subrace") return null;
    if (typeof snapshotClient.fetchEntityIndex !== "function" || typeof snapshotClient.fetchEntityRecord !== "function") {
      return null;
    }
    const raw = record.english ?? record.chinese;
    const raceName = typeof raw?.raceName === "string" ? raw.raceName.trim() : "";
    if (!raceName) return null;
    try {
      const raceDescs = await getSnapshotDescriptorsForProp(storePath, snapshotId, "race", sourceAliasMap);
      const baseRaceEntries = raceDescs
        .map(d => /** @type {GenericEntityIndexEntry} */ (d.raw))
        .filter(e => e.subprop !== "subrace");
      const basePool = buildSnapshotCorrespondenceIndex({ entitiesByType: { race: baseRaceEntries } }, { sourceAliasMap });

      if (!hasCjk(raceName)) {
        const res = matchFoundryToSnapshotIndex(
          {
            docType: "Item",
            subtype: "race",
            name: raceName,
            sourceBook: String(raw?.raceSource ?? record.identity.source ?? ""),
            rulesEdition: record.identity.rulesEdition,
          },
          basePool,
          { allowVisualSibling: true, sourceAliasMap },
        );
        if (res.matched) {
          const parentEntry = /** @type {GenericEntityIndexEntry} */ (res.candidate.raw);
          return snapshotClient.fetchEntityRecord(storePath, snapshotId, "race", parentEntry.key, parentEntry.bucket);
        }
      }

      const normRace = normalizeKeyPart(raceName);
      const normSrc = normalizeKeyPart(raw?.raceSource ?? record.identity.source);
      const fallbackEntry = baseRaceEntries.find(e =>
        (normalizeKeyPart(e.englishName) === normRace || normalizeKeyPart(e.chineseName) === normRace)
        && (!normSrc || normalizeKeyPart(e.source) === normSrc),
      ) ?? baseRaceEntries.find(e =>
        normalizeKeyPart(e.englishName) === normRace || normalizeKeyPart(e.chineseName) === normRace,
      );
      if (!fallbackEntry) return null;
      return snapshotClient.fetchEntityRecord(storePath, snapshotId, "race", fallbackEntry.key, fallbackEntry.bucket);
    } catch {
      return null;
    }
  }

  /**
   * Convert a generic M5/M6 entity shard record, resolving dependencies (SRD-first + idempotent World materialization
   * when `overrides.materializeDependencies === true`) and applying Two-Stage Official Reuse + Installed Pack Visual Fallback.
   * @param {EntityType} entityType
   * @param {GenericEntityShardRecord} record
   * @param {Partial<GenericItemConversionOptions> & { materializeDependencies?: boolean }} [overrides]
   * @returns {Promise<GenericEntityPreviewResult>}
   */
  async function prepareEntityDocument(entityType, record, overrides = {}) {
    const settings = getSettings();
    const ctx = await resolveActiveContext();
    const snapshotId = overrides.snapshotId ?? ctx.snapshotId;
    if (!snapshotId) {
      throw new Error("No active Neptunium snapshot is configured.");
    }
    const nameMode = overrides.nameMode ?? settings.defaultNameMode;
    const descriptionLanguage = overrides.descriptionLanguage ?? settings.defaultDescriptionLanguage;

    // 1. Action / Condition -> Foundry V13 JournalEntry (never fake Items)
    if (entityType === "action" || entityType === "condition") {
      const converted = convertJournalRecord(record, { snapshotId, nameMode, descriptionLanguage });
      return {
        prop: entityType,
        documentName: "JournalEntry",
        document: converted.document,
        warnings: converted.warnings,
        degraded: converted.degraded,
        srdReused: false,
        srdSourceUuid: null,
      };
    }

    const sourceAliasMap = await getSnapshotSourceAliasMap(ctx.storePath, snapshotId);
    const explicitPeerUuids = resolveTruesightFoundryPeersForSnapshot(entityType, record.identity.key);
    const explicitIcon = hasExplicitIconOverride(record, overrides);
    const allowOfficialMechanics = settings.reuseOfficialSrd
      && (record.identity.library === "official" || Boolean(explicitPeerUuids?.size));

    // 2. Table -> Foundry V13 RollTable
    if (entityType === "table") {
      const converted = convertTableRecord(record, { snapshotId, nameMode, descriptionLanguage, defaultImg: overrides.defaultImg });
      if (!settings.reuseOfficialSrd && !settings.reuseInstalledPackIcons) {
        return {
          prop: "table",
          documentName: "RollTable",
          document: converted.document,
          warnings: converted.warnings,
          degraded: converted.degraded,
          srdReused: false,
          srdSourceUuid: null,
        };
      }

      const snapDesc = describeSnapshotEntry(record, { sourceAliasMap });
      const packMap = getPacksByDocumentName("RollTable");
      let currentDoc = converted.document;
      let srdReused = false;
      /** @type {string | null} */
      let srdSourceUuid = null;
      let visualObtained = explicitIcon;
      /** @type {Set<string>} */
      const searchedPacks = new Set();

      if (allowOfficialMechanics) {
        const sameEdPacks = selectCandidateEntityPackIds("table", record.identity.rulesEdition, packMap.keys());
        for (const pid of sameEdPacks) searchedPacks.add(pid);
        const stage1Packs = explicitPeerUuids?.size ? [...new Set([...sameEdPacks, ...packMap.keys()])] : sameEdPacks;
        const hit1 = await matchPacksByCorrespondence(snapDesc, "RollTable", stage1Packs, packMap, {
          allowVisualSibling: false,
          requireConcreteEdition: !explicitPeerUuids?.size,
          explicitPeerUuids,
          sourceAliasMap,
        });
        if (hit1 && hit1.canReuseMechanics) {
          const srdDoc = await loadMatchedPackDocument(hit1, { fullDocumentRequired: true });
          if (srdDoc) {
            const reused = applyTableSrdReuse(currentDoc, srdDoc, { matchTier: hit1.tier, reuseIcon: !explicitIcon });
            currentDoc = reused.document;
            srdReused = reused.reusedIcon;
            srdSourceUuid = reused.srdSourceUuid;
            if (reused.reusedIcon && !isGenericSystemSvgIcon(currentDoc.img)) visualObtained = true;
          }
        }
      }

      if (settings.reuseOfficialSrd && !visualObtained) {
        const visPacks = selectVisualFallbackEntityPackIds("table", record.identity.rulesEdition, packMap.keys());
        for (const pid of visPacks) searchedPacks.add(pid);
        const hit2 = await matchPacksByCorrespondence(snapDesc, "RollTable", visPacks, packMap, {
          allowVisualSibling: true,
          requireConcreteEdition: false,
          explicitPeerUuids,
          filterUnusableIndexIcons: true,
          sourceAliasMap,
        });
        if (hit2) {
          const visDoc = await loadMatchedPackDocument(hit2, { fullDocumentRequired: false });
          if (visDoc) {
            const visReused = applyTableSrdReuse(currentDoc, visDoc, { matchTier: "visual-sibling" });
            currentDoc = visReused.document;
            if (visReused.reusedIcon && !isGenericSystemSvgIcon(currentDoc.img)) visualObtained = true;
          }
        }
      }

      if (settings.reuseInstalledPackIcons && !visualObtained) {
        const instPacks = selectInstalledVisualFallbackPackIds("RollTable", packMap, searchedPacks);
        const hit3 = await matchPacksByCorrespondence(snapDesc, "RollTable", instPacks, packMap, {
          allowVisualSibling: true,
          requireConcreteEdition: false,
          explicitPeerUuids,
          filterUnusableIndexIcons: true,
          sourceAliasMap,
        });
        if (hit3) {
          const instDoc = await loadMatchedPackDocument(hit3, { fullDocumentRequired: false });
          if (instDoc) {
            const thumbMap = await getThumbLookupMap();
            const rewritten = rewriteVisualDocWithThumbMap(instDoc, thumbMap);
            const instReused = applyTableSrdReuse(currentDoc, rewritten, { matchTier: "visual-sibling" });
            currentDoc = instReused.document;
            if (instReused.reusedIcon) visualObtained = true;
          }
        }
      }

      return {
        prop: "table",
        documentName: "RollTable",
        document: currentDoc,
        warnings: converted.warnings,
        degraded: converted.degraded,
        srdReused,
        srdSourceUuid,
      };
    }

    // 3. Item entities: probe Stage 1 Official SRD first so classes/subclasses/origins with SRD Advancements
    //    do not materialize redundant World dependency Items.
    const parentClsIdent = entityType === "classFeature" || entityType === "subclassFeature" || entityType === "subclass"
      ? resolveParentClassIdentifier(
          (record.english ?? record.chinese)?.className,
          record.identity.qualifier,
          record.identity.key,
        )
      : null;

    const snapDesc = describeSnapshotEntry(
      parentClsIdent ? { ...record, classIdentifier: parentClsIdent } : record,
      { sourceAliasMap },
    );
    const packMap = getPacksByDocumentName("Item");
    /** @type {Set<string>} */
    const searchedPacks = new Set();

    /** @type {Awaited<ReturnType<typeof matchPacksByCorrespondence>>} */
    let stage1Hit = null;
    /** @type {SrdSpellLike | null} */
    let stage1SrdDoc = null;

    if (allowOfficialMechanics) {
      const sameEdPacks = selectCandidateEntityPackIds(entityType, record.identity.rulesEdition, packMap.keys());
      for (const pid of sameEdPacks) searchedPacks.add(pid);
      const stage1Packs = explicitPeerUuids?.size ? [...new Set([...sameEdPacks, ...packMap.keys()])] : sameEdPacks;
      stage1Hit = await matchPacksByCorrespondence(snapDesc, "Item", stage1Packs, packMap, {
        allowVisualSibling: false,
        requireConcreteEdition: !explicitPeerUuids?.size,
        explicitPeerUuids,
        sourceAliasMap,
      });
      if (stage1Hit && stage1Hit.canReuseMechanics) {
        stage1SrdDoc = await loadMatchedPackDocument(stage1Hit, { fullDocumentRequired: true });
      }
    }

    const srdHasAdvancement = hasNonEmptyAdvancement(stage1SrdDoc?.system?.advancement);
    const needsDependencies = ["class", "subclass", "background", "race", "item"].includes(entityType);
    const shouldMaterialize = Boolean(overrides.materializeDependencies)
      && !(srdHasAdvancement && ["class", "subclass", "background", "race"].includes(entityType));

    const depResolvers = needsDependencies
      ? await resolveEntityDependencies(entityType, record, {
          snapshotId,
          storePath: ctx.storePath,
          materializeDependencies: shouldMaterialize,
          nameMode,
          descriptionLanguage,
          sourceAliasMap,
        })
      : null;

    const parentRace = entityType === "race"
      ? (overrides.parentRace ?? await loadParentRaceIfNeeded(record, ctx.storePath, snapshotId, sourceAliasMap))
      : null;

    /** @type {GenericItemConversionOptions} */
    const convOpts = {
      snapshotId,
      nameMode,
      descriptionLanguage,
      defaultImg: overrides.defaultImg,
      extraRecipes: overrides.extraRecipes,
      parentRace,
      resolveFeatureUuid: overrides.resolveFeatureUuid ?? depResolvers?.resolveFeatureUuid,
      resolveSpellUuid: overrides.resolveSpellUuid ?? depResolvers?.resolveSpellUuid,
    };

    const converted = entityType === "item"
      ? convertItemRecord(record, convOpts)
      : entityType === "class"
        ? convertClassRecord(record, convOpts)
        : entityType === "subclass"
          ? convertSubclassRecord(record, convOpts)
          : entityType === "race"
            ? convertRaceRecord(record, convOpts)
            : entityType === "background"
              ? convertBackgroundRecord(record, convOpts)
              : convertFeatureRecord(record, convOpts);

    let currentDoc = converted.document;
    let srdReused = false;
    /** @type {string | null} */
    let srdSourceUuid = null;
    let visualObtained = explicitIcon;

    if (stage1Hit && stage1SrdDoc) {
      const reused = applyGenericSrdReuse(currentDoc, stage1SrdDoc, {
        matchTier: stage1Hit.tier,
        reuseIcon: !explicitIcon,
        ignoreSrdActivities: Boolean(converted.overrideSrd || record.sideData?.ignoreSrdActivities),
        ignoreSrdEffects: Boolean(converted.overrideSrd || record.sideData?.ignoreSrdEffects),
        ignoreSrdAdvancement: Boolean(converted.overrideSrd || record.sideData?.ignoreSrdAdvancement),
        nameMode,
      });
      if (reused.reusedActivities && reused.document.system.activities && typeof reused.document.system.activities === "object") {
        applyAttackOtherActivityPolicy(/** @type {Record<string, Dnd5eActivity>} */ (reused.document.system.activities));
      }
      currentDoc = reused.document;
      srdReused = reused.reusedActivities || reused.reusedAdvancement || reused.reusedEffects || reused.reusedIcon;
      srdSourceUuid = reused.srdSourceUuid;
      if (reused.reusedIcon && !isGenericSystemSvgIcon(currentDoc.img)) visualObtained = true;
    }

    // Stage 2: Official visual-sibling fallback (cross-edition same-name art OR magic variant -> mundane base weapon/armor art)
    if (settings.reuseOfficialSrd && !visualObtained) {
      const visOfficialPacks = selectVisualFallbackEntityPackIds(entityType, record.identity.rulesEdition, packMap.keys());
      for (const pid of visOfficialPacks) searchedPacks.add(pid);
      const stage2Hit = await matchPacksByCorrespondence(snapDesc, "Item", visOfficialPacks, packMap, {
        allowVisualSibling: true,
        requireConcreteEdition: false,
        explicitPeerUuids,
        filterUnusableIndexIcons: true,
        sourceAliasMap,
      });
      if (stage2Hit) {
        const visDoc = await loadMatchedPackDocument(stage2Hit, { fullDocumentRequired: false });
        if (visDoc) {
          const visReused = applyGenericSrdReuse(currentDoc, visDoc, { matchTier: "visual-sibling" });
          currentDoc = visReused.document;
          if (visReused.reusedIcon && !isGenericSystemSvgIcon(currentDoc.img)) visualObtained = true;
        }
      }
    }

    // Stage 3: Optional installed content packs visual fallback + thumbnail rewrite
    if (settings.reuseInstalledPackIcons && !visualObtained) {
      const instPacks = selectInstalledVisualFallbackPackIds("Item", packMap, searchedPacks);
      const stage3Hit = await matchPacksByCorrespondence(snapDesc, "Item", instPacks, packMap, {
        allowVisualSibling: true,
        requireConcreteEdition: false,
        explicitPeerUuids,
        filterUnusableIndexIcons: true,
        sourceAliasMap,
      });
      if (stage3Hit) {
        const instDoc = await loadMatchedPackDocument(stage3Hit, { fullDocumentRequired: false });
        if (instDoc) {
          const thumbMap = await getThumbLookupMap();
          const rewritten = rewriteVisualDocWithThumbMap(instDoc, thumbMap);
          const instReused = applyGenericSrdReuse(currentDoc, rewritten, { matchTier: "visual-sibling" });
          currentDoc = instReused.document;
          if (instReused.reusedIcon) visualObtained = true;
        }
      }
    }

    return {
      prop: entityType,
      documentName: "Item",
      document: currentDoc,
      warnings: converted.warnings,
      degraded: converted.degraded,
      srdReused,
      srdSourceUuid,
    };
  }

  /**
   * Deterministically claim or match a persisted World Document (either carrying `flags.neptunium` or a legacy
   * non-Neptunium `Item` / `Actor` / `RollTable` / `JournalEntry`) back to an entry in the active snapshot.
   * Defaults `allowVisualSibling` to `false` so only `"explicit"`, `"strict-identity"`, and `"same-edition-reprint"`
   * claim world documents unless explicitly requested otherwise.
   * @param {unknown} worldDoc
   * @param {WorldDocumentSnapshotMatchOptions} [options]
   * @returns {Promise<WorldDocumentSnapshotMatchResult>}
   */
  async function matchWorldDocumentToSnapshot(worldDoc, options = {}) {
    const ctx = await resolveActiveContext();
    const snapshotId = typeof options.snapshotId === "string" && options.snapshotId.trim()
      ? options.snapshotId.trim()
      : ctx.snapshotId;
    const sourceAliasMap = options.sourceAliasMap ?? (await getSnapshotSourceAliasMap(ctx.storePath, snapshotId));
    const foundryDescriptor = describeFoundryEntry(
      /** @type {Record<string, unknown>} */ (worldDoc && typeof worldDoc === "object" ? worldDoc : {}),
      {
        packId: options.packId,
        documentName: options.documentName,
        sourceAliasMap,
        sourceBooks: options.sourceBooks,
      },
    );

    if (!snapshotId) {
      return {
        matched: false,
        reason: "unmatched",
        candidates: [],
        snapshotId: null,
        foundryDescriptor,
      };
    }

    /** @type {Set<EntityType>} */
    const candidateProps = new Set(foundryDescriptor.candidateEntityTypes);
    if (foundryDescriptor.prop) {
      candidateProps.add(foundryDescriptor.prop);
    }
    if (candidateProps.size === 0) {
      return {
        matched: false,
        reason: "unmatched",
        candidates: [],
        snapshotId,
        foundryDescriptor,
      };
    }

    const snapshotPool = await getSnapshotCorrespondencePool(
      ctx.storePath,
      snapshotId,
      [...candidateProps],
      sourceAliasMap,
    );

    // Optional Truesight reviewed group bridge: if `worldDoc.uuid` is grouped with a Neptunium virtual UUID,
    // resolve that virtual UUID to its snapshot `key` as an explicit claim!
    /** @type {Set<string>} */
    const explicitKeys = new Set();
    if (options.explicitSnapshotKeys) {
      for (const k of options.explicitSnapshotKeys) {
        if (typeof k === "string" && k.trim()) explicitKeys.add(k.trim());
      }
    }
    if (foundryDescriptor.uuid) {
      const peers = collectTruesightReviewedPeers([foundryDescriptor.uuid]);
      if (peers) {
        const virtualPeerIds = new Set();
        for (const pUuid of peers) {
          const parsed = parseVirtualCompendiumUuid(pUuid);
          if (parsed?.docId) virtualPeerIds.add(`${parsed.collection}|${parsed.docId}`);
        }
        if (virtualPeerIds.size > 0) {
          for (const entryDesc of snapshotPool.entries) {
            if (!entryDesc.key) continue;
            const vUuid = buildVirtualCompendiumUuid(entryDesc.prop, entryDesc.key);
            const parsedV = parseVirtualCompendiumUuid(vUuid);
            if (parsedV && virtualPeerIds.has(`${parsedV.collection}|${parsedV.docId}`)) {
              explicitKeys.add(entryDesc.key);
            }
          }
        }
      }
    }

    const matchRes = matchFoundryToSnapshotIndex(foundryDescriptor, snapshotPool, {
      allowVisualSibling: options.allowVisualSibling ?? false,
      requireConcreteEdition: options.requireConcreteEdition ?? false,
      explicitSnapshotKeys: explicitKeys.size > 0 ? explicitKeys : null,
      sourceAliasMap,
      sourceBooks: options.sourceBooks,
      packId: options.packId,
      documentName: options.documentName,
    });

    return {
      ...matchRes,
      snapshotId,
      foundryDescriptor,
    };
  }

  /**
   * Enumerate available import targets for any M5/M6 entity type (`Item`, `RollTable`, or `JournalEntry`).
   * @param {EntityType} entityType
   * @returns {ImportTargetDescriptor[]}
   */
  function listEntityImportTargets(entityType) {
    const docName = getEntityDocumentName(entityType);
    if (docName === "Actor") return listMonsterImportTargets();
    if (docName === "Item") return listImportTargets();

    /** @type {ImportTargetDescriptor[]} */
    const targets = [];
    if (docName === "RollTable") {
      if (canCreateWorldTable()) {
        targets.push({ id: "world", kind: "world", label: localize("NEPTUNIUM.Target.WorldTables") });
      }
      targets.push(...listUnlockedPackTargets("RollTable"));
      return targets;
    }

    if (canCreateWorldJournal()) {
      targets.push({ id: "world", kind: "world", label: localize("NEPTUNIUM.Target.WorldJournals") });
    }
    targets.push(...listUnlockedPackTargets("JournalEntry"));
    return targets;
  }

  /**
   * Materialize converted generic entity data into World Directory, owned Actor (Item only), or unlocked Compendium.
   * @param {EntityType} entityType
   * @param {GenericEntityDocumentData} documentData
   * @param {string} [targetId]
   * @param {ItemImportOptions} [importOptions]
   * @returns {Promise<unknown>}
   */
  async function importEntityData(entityType, documentData, targetId = "world", importOptions = {}) {
    const docName = getEntityDocumentName(entityType);
    if (docName === "Item") {
      return importSpellData(/** @type {Dnd5eGenericItemDocumentData} */ (documentData), targetId, importOptions);
    }

    const payload = /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (structuredClone(documentData)));
    stripVirtualCompendiumSource(payload);

    if (docName === "RollTable") {
      if (!targetId || targetId === "world") {
        if (!canCreateWorldTable()) {
          throw new Error("Current user does not have permission to create world RollTables.");
        }
        return createTable(payload, { keepEmbeddedIds: true });
      }
      if (targetId.startsWith("pack:")) {
        if (!getUser()?.isGM) throw new Error("Only GMs may import roll tables into a compendium pack.");
        const packId = targetId.slice("pack:".length);
        const packs = /** @type {FoundryPackLike[]} */ (collectionValues(getPacks()));
        const pack = packs.find(entry => entry?.collection === packId);
        if (!pack || pack.documentName !== "RollTable" || pack.locked) {
          throw new Error(`Unlocked RollTable compendium "${packId}" is unavailable.`);
        }
        return createTable(payload, { pack: packId, keepEmbeddedIds: true });
      }
      throw new Error(`Unsupported RollTable import target "${targetId}".`);
    }

    if (docName === "JournalEntry") {
      if (!targetId || targetId === "world") {
        if (!canCreateWorldJournal()) {
          throw new Error("Current user does not have permission to create world JournalEntries.");
        }
        return createJournal(payload, { keepEmbeddedIds: true });
      }
      if (targetId.startsWith("pack:")) {
        if (!getUser()?.isGM) throw new Error("Only GMs may import journals into a compendium pack.");
        const packId = targetId.slice("pack:".length);
        const packs = /** @type {FoundryPackLike[]} */ (collectionValues(getPacks()));
        const pack = packs.find(entry => entry?.collection === packId);
        if (!pack || pack.documentName !== "JournalEntry" || pack.locked) {
          throw new Error(`Unlocked JournalEntry compendium "${packId}" is unavailable.`);
        }
        return createJournal(payload, { pack: packId, keepEmbeddedIds: true });
      }
      throw new Error(`Unsupported JournalEntry import target "${targetId}".`);
    }

    throw new Error(`Unsupported entity type "${entityType}" for importEntityData.`);
  }

  /**
   * Load, prepare with dependency materialization, and import a single M5/M6 entity by canonical key.
   * @param {EntityType} entityType
   * @param {string} key
   * @param {string} [targetId]
   * @param {Partial<GenericItemConversionOptions> & ItemImportOptions} [overrides]
   * @returns {Promise<unknown>}
   */
  async function importEntityByKey(entityType, key, targetId = "world", overrides = {}) {
    const { record, snapshotId } = await loadEntityRecordForKey(entityType, key, null, {
      snapshotId: overrides.snapshotId ?? null,
    });
    const prepared = await prepareEntityDocument(entityType, record, {
      ...overrides,
      snapshotId,
      materializeDependencies: true,
    });
    return importEntityData(entityType, prepared.document, targetId, {
      preferExternalAutomation: overrides.preferExternalAutomation,
    });
  }

  /**
   * Lazily fetch and embed referenced spells onto a cloned NPC Actor document without creating a World Actor yet.
   * Shared by `importMonsterData` and the M7 World Refresh service so NPC spell lists stay consistent.
   * @param {Dnd5eNpcDocumentData} documentData
   * @param {readonly MonsterSpellReference[]} [spellReferences]
   * @param {Partial<MonsterConversionOptions>} [options]
   * @returns {Promise<Dnd5eNpcDocumentData>}
   */
  async function resolveMonsterSpellItems(documentData, spellReferences = [], options = {}) {
    const finalDoc = structuredClone(documentData);

    if (Array.isArray(spellReferences) && spellReferences.length > 0) {
      const ctx = await resolveActiveContext();
      const effectiveSnapshotId = options.snapshotId ?? finalDoc.flags?.neptunium?.snapshotId ?? ctx.snapshotId;
      if (effectiveSnapshotId && ctx.storePath) {
        try {
          const sourceAliasMap = await getSnapshotSourceAliasMap(ctx.storePath, effectiveSnapshotId);
          const spellPool = await getSnapshotCorrespondencePool(ctx.storePath, effectiveSnapshotId, ["spell"], sourceAliasMap);
          const monsterEdition = finalDoc.flags?.neptunium?.rulesEdition ?? "unknown";
          const monsterKey = finalDoc.flags?.neptunium?.key ?? finalDoc.name;

          for (const ref of spellReferences) {
            const matchedEntry = matchSpellRefInSnapshotPool(ref, spellPool, monsterEdition, sourceAliasMap);
            if (!matchedEntry) {
              console.warn(`neptunium | Could not resolve monster spell "${ref.englishName}" in snapshot "${effectiveSnapshotId}".`);
              continue;
            }
            try {
              const { record } = await loadRecordForKey(matchedEntry.key, matchedEntry, {
                snapshotId: effectiveSnapshotId,
              });
              const prepared = await prepareSpellDocument(record, {
                snapshotId: effectiveSnapshotId,
                nameMode: options.nameMode,
                descriptionLanguage: options.descriptionLanguage,
              });
              const spellDoc = prepared.document;
              spellDoc.system.method = ref.method;
              spellDoc.system.prepared = ref.prepared;
              if (ref.usesMax) {
                spellDoc.system.uses = {
                  spent: 0,
                  max: ref.usesMax,
                  recovery: ref.recoveryPeriod ? [{ period: ref.recoveryPeriod, type: "recoverAll" }] : [],
                };
              }
              sanitizeInnateSpellActivities(spellDoc.system);
              finalDoc.items.push({
                _id: deterministicFoundryId(`${monsterKey}|spell|${ref.method}|${matchedEntry.key}`),
                name: spellDoc.name,
                type: "spell",
                img: spellDoc.img,
                system: spellDoc.system,
                effects: spellDoc.effects,
                flags: spellDoc.flags,
              });
            } catch (spellError) {
              console.warn(`neptunium | Failed to embed spell "${ref.englishName}" on monster:`, spellError);
            }
          }
        } catch (indexError) {
          console.warn("neptunium | Failed to load spell index while resolving NPC spellcasting:", indexError);
        }
      }
    }

    return finalDoc;
  }

  /**
   * Materialize converted NPC Actor data into World Actors or unlocked Actor Compendium,
   * lazily fetching and embedding referenced spells from the active snapshot.
   * @param {Dnd5eNpcDocumentData} documentData
   * @param {string} [targetId]
   * @param {readonly MonsterSpellReference[]} [spellReferences]
   * @param {Partial<MonsterConversionOptions> & ItemImportOptions} [options]
   * @returns {Promise<unknown>}
   */
  async function importMonsterData(
    documentData,
    targetId = "world",
    spellReferences = [],
    options = {},
  ) {
    const finalDoc = await resolveMonsterSpellItems(documentData, spellReferences, options);

    const payload = /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (finalDoc));
    stripVirtualCompendiumSource(payload);

    if (!targetId || targetId === "world") {
      if (!canCreateWorldActor()) {
        throw new Error("Current user does not have permission to create world Actors.");
      }
      const createdActor = await runWithCreateSuppression(() =>
        createActor(payload, { keepEmbeddedIds: true, neptuniumSkipExternalHandover: true }),
      );
      const bridge = getCprMedkitBridge?.() ?? null;
      if (bridge && typeof bridge.applyPreferredExternalAutomation === "function" && createdActor) {
        const settings = getSettings();
        if (shouldHandoverOnImport({
          mode: normalizePreferExternalMode(settings.preferExternalAutomationOnImport),
          targetKind: "npc-embedded",
          actorType: "npc",
          hasClassItem: false,
          itemType: "spell",
          explicitOverride: options.preferExternalAutomation,
        })) {
          const actorObj = /** @type {{ items?: unknown }} */ (createdActor);
          for (const embItem of collectionValues(actorObj.items)) {
            const embObj = /** @type {{ type?: string, flags?: { neptunium?: { schemaVersion?: unknown } } } | null | undefined} */ (embItem);
            if (!embObj || embObj.type !== "spell" || embObj.flags?.neptunium?.schemaVersion !== 1) continue;
            await bridge.applyPreferredExternalAutomation(embObj, {
              targetKind: "npc-embedded",
              actorType: "npc",
              hasClassItem: false,
              preferExternalAutomation: options.preferExternalAutomation,
            });
          }
        }
      }
      return createdActor;
    }

    if (targetId.startsWith("pack:")) {
      if (!getUser()?.isGM) {
        throw new Error("Only GMs may import monsters into a compendium pack.");
      }
      const packId = targetId.slice("pack:".length);
      const packs = /** @type {FoundryPackLike[]} */ (collectionValues(getPacks()));
      const pack = packs.find(entry => entry?.collection === packId);
      if (!pack || pack.documentName !== "Actor" || pack.locked) {
        throw new Error(`Unlocked Actor compendium "${packId}" is unavailable.`);
      }
      return createActor(payload, { pack: packId, keepEmbeddedIds: true });
    }

    throw new Error(`Unsupported monster import target "${targetId}".`);
  }

  /**
   * Resolve visual icons in a single O(N) pass across official and installed compendium pack indexes
   * for virtual search registration (`Slow Insert` / `Quick Insert` / `Truesight`) without fetching full documents.
   * Builds at most one `FoundryCorrespondenceIndex` per `(documentName, pool)` across the entire batch.
   * @param {{
   *   spells?: readonly SpellIndexEntry[],
   *   monsters?: readonly MonsterIndexEntry[],
   *   generics?: readonly GenericEntityIndexEntry[],
   *   snapshotId: string | null,
   *   storePath: string,
   * }} params
   * @returns {Promise<Map<string, string>>}
   */
  async function resolveBatchIndexIcons({
    spells = [],
    monsters = [],
    generics = [],
    snapshotId,
    storePath,
  }) {
    /** @type {Map<string, string>} */
    const out = new Map();
    const settings = getSettings();
    if (!settings.reuseOfficialSrd && !settings.reuseInstalledPackIcons) {
      return out;
    }
    if (spells.length === 0 && monsters.length === 0 && generics.length === 0) {
      return out;
    }

    const [sourceAliasMap, thumbMap] = await Promise.all([
      getSnapshotSourceAliasMap(storePath, snapshotId),
      settings.reuseInstalledPackIcons ? getThumbLookupMap() : Promise.resolve(new Map()),
    ]);

    /**
     * Build cached `{ officialIndex, officialPackIds, installedIndex, installedPackIds }` for one Foundry `documentName`.
     * @param {"Item" | "Actor" | "RollTable"} documentName
     */
    const buildVisualPoolsForDocName = async documentName => {
      const packMap = getPacksByDocumentName(documentName);
      if (packMap.size === 0) {
        return {
          officialIndex: null,
          /** @type {string[]} */ officialPackIds: [],
          installedIndex: null,
          /** @type {string[]} */ installedPackIds: [],
        };
      }

      /** @type {string[]} */
      const officialPackIds = [];
      for (const pid of ALL_OFFICIAL_PACK_IDS) {
        if (packMap.has(pid)) officialPackIds.push(pid);
      }
      const officialSet = new Set(officialPackIds);

      let officialIndex = null;
      if (settings.reuseOfficialSrd && officialPackIds.length > 0) {
        const descLists = await Promise.all(
          officialPackIds.map(pid => {
            const p = packMap.get(pid);
            return p ? getPackCorrespondenceDescriptors(p, sourceAliasMap).catch(() => []) : Promise.resolve([]);
          }),
        );
        /** @type {FoundryEntryDescriptor<SrdSpellLike>[]} */
        const filtered = [];
        for (const list of descLists) {
          for (const d of list) {
            const rawImg = d.raw?.img;
            if (typeof rawImg !== "string" || isGenericSystemSvgIcon(rawImg)) continue;
            filtered.push(d);
          }
        }
        if (filtered.length > 0) {
          officialIndex = buildFoundryCorrespondenceIndex(filtered, {
            packPriority: officialPackIds,
            sourceAliasMap,
          });
        }
      }

      const installedPackIds = settings.reuseInstalledPackIcons
        ? selectInstalledVisualFallbackPackIds(documentName, packMap, officialSet)
        : [];
      let installedIndex = null;
      if (installedPackIds.length > 0) {
        const descLists = await Promise.all(
          installedPackIds.map(pid => {
            const p = packMap.get(pid);
            return p ? getPackCorrespondenceDescriptors(p, sourceAliasMap).catch(() => []) : Promise.resolve([]);
          }),
        );
        /** @type {FoundryEntryDescriptor<SrdSpellLike>[]} */
        const filtered = [];
        for (const list of descLists) {
          for (const d of list) {
            const rawImg = d.raw?.img;
            if (typeof rawImg !== "string" || isGenericSystemSvgIcon(rawImg)) continue;
            filtered.push(d);
          }
        }
        if (filtered.length > 0) {
          installedIndex = buildFoundryCorrespondenceIndex(filtered, {
            packPriority: installedPackIds,
            sourceAliasMap,
          });
        }
      }

      return { officialIndex, officialPackIds, installedIndex, installedPackIds };
    };

    const hasItems = spells.length > 0 || generics.some(e => getEntityDocumentName(e.prop) === "Item");
    const hasActors = monsters.length > 0;
    const hasTables = generics.some(e => e.prop === "table");

    const [itemPools, actorPools, tablePools] = await Promise.all([
      hasItems ? buildVisualPoolsForDocName("Item") : Promise.resolve(null),
      hasActors ? buildVisualPoolsForDocName("Actor") : Promise.resolve(null),
      hasTables ? buildVisualPoolsForDocName("RollTable") : Promise.resolve(null),
    ]);

    /**
     * Precompute confirmed Truesight non-virtual peer sets in a single catalog read across the batch
     * so `matchOne` never scans `game.items` or invokes `catalog.read()` 60k times.
     * @type {Map<string, Set<string>>}
     */
    const batchExplicitPeers = new Map();
    try {
      const catalog = /** @type {{
        getStatus?: () => { status?: string } | null | undefined,
        read?: (uuids?: readonly string[]) => {
          status?: string,
          entries?: Map<string, { key?: string | null, status?: string }> | Record<string, { key?: string | null, status?: string }>,
          groups?: Map<string, { members?: string[] }> | Record<string, { members?: string[] }>,
        } | null | undefined,
      } | null} */ (getTruesightCatalog());
      if (catalog && typeof catalog.read === "function") {
        const statusObj = typeof catalog.getStatus === "function" ? catalog.getStatus() : null;
        if (!statusObj?.status || statusObj.status === "ready") {
          /** @type {Map<string, string>} */
          const worldItemUuidByPropKey = new Map();
          for (const rawItem of collectionValues(getItems())) {
            if (!rawItem || typeof rawItem !== "object") continue;
            const doc = /** @type {{ id?: string, _id?: string, uuid?: string, flags?: { neptunium?: { prop?: string, key?: string } } }} */ (rawItem);
            const np = doc.flags?.neptunium;
            if (!np?.prop || !np?.key) continue;
            const id = String(doc.id ?? doc._id ?? "");
            const uuid = typeof doc.uuid === "string" && doc.uuid ? doc.uuid : (id ? `Item.${id}` : "");
            if (uuid && !worldItemUuidByPropKey.has(`${np.prop}|${np.key}`)) {
              worldItemUuidByPropKey.set(`${np.prop}|${np.key}`, uuid);
            }
          }

          /** @type {Array<{ entryKey: string, seeds: string[] }>} */
          const seedRecords = [];
          /** @type {string[]} */
          const allSeeds = [];
          /**
           * @param {EntityType} prop
           * @param {string} entryKey
           */
          const pushEntrySeeds = (prop, entryKey) => {
            const vUuid = buildVirtualCompendiumUuid(prop, entryKey);
            const wUuid = prop !== "monster" ? worldItemUuidByPropKey.get(`${prop}|${entryKey}`) : undefined;
            const seeds = wUuid ? [vUuid, wUuid] : [vUuid];
            seedRecords.push({ entryKey, seeds });
            allSeeds.push(...seeds);
          };

          for (const s of spells) pushEntrySeeds("spell", s.key);
          for (const m of monsters) pushEntrySeeds("monster", m.key);
          for (const g of generics) pushEntrySeeds(g.prop, g.key);

          const readRes = allSeeds.length > 0 ? catalog.read(allSeeds) : null;
          if (readRes && (!readRes.status || readRes.status === "ready") && readRes.entries && readRes.groups) {
            for (const { entryKey, seeds } of seedRecords) {
              /** @type {Set<string> | null} */
              let realPeers = null;
              for (const seed of seeds) {
                const member = readRes.entries instanceof Map ? readRes.entries.get(seed) : readRes.entries[seed];
                if (!member || member.status !== "member" || typeof member.key !== "string" || !member.key) continue;
                const grp = readRes.groups instanceof Map ? readRes.groups.get(member.key) : readRes.groups[member.key];
                if (!Array.isArray(grp?.members)) continue;
                for (const pUuid of grp.members) {
                  if (typeof pUuid === "string" && pUuid.trim() && !pUuid.trim().startsWith("Compendium.neptunium.")) {
                    if (!realPeers) realPeers = new Set();
                    realPeers.add(pUuid.trim());
                  }
                }
              }
              if (realPeers && realPeers.size > 0) {
                batchExplicitPeers.set(entryKey, realPeers);
              }
            }
          }
        }
      }
    } catch {
      // Truesight peer enrichment is optional; continue cleanly with correspondence index matching.
    }

    /**
     * Match a single `SnapshotEntryDescriptor` against `pools` and store any non-generic icon into `out`.
     * @param {string} key
     * @param {SnapshotEntryDescriptor} snapDesc
     * @param {Awaited<ReturnType<typeof buildVisualPoolsForDocName>> | null} pools
     */
    const matchOne = (key, snapDesc, pools) => {
      if (!pools) return;
      const explicitPeerUuids = batchExplicitPeers.get(key) ?? null;

      if (pools.officialIndex) {
        const hit = matchSnapshotToFoundryIndex(snapDesc, pools.officialIndex, {
          allowVisualSibling: true,
          requireConcreteEdition: false,
          explicitPeerUuids,
          packPriority: pools.officialPackIds,
          sourceAliasMap,
        });
        const img = hit.matched ? hit.candidate.raw?.img : undefined;
        if (typeof img === "string" && !isGenericSystemSvgIcon(img)) {
          out.set(key, img.trim());
          return;
        }
      }

      if (pools.installedIndex) {
        const hit = matchSnapshotToFoundryIndex(snapDesc, pools.installedIndex, {
          allowVisualSibling: true,
          requireConcreteEdition: false,
          explicitPeerUuids,
          packPriority: pools.installedPackIds,
          sourceAliasMap,
        });
        const img = hit.matched ? hit.candidate.raw?.img : undefined;
        if (typeof img === "string" && !isGenericSystemSvgIcon(img)) {
          const rewritten = lookupThumbPath(img.trim(), thumbMap);
          if (typeof rewritten === "string" && rewritten.trim()) {
            out.set(key, rewritten.trim());
          }
        }
      }
    };

    if (itemPools && (itemPools.officialIndex || itemPools.installedIndex)) {
      for (const entry of spells) {
        matchOne(entry.key, describeSnapshotEntry(entry, { sourceAliasMap }), itemPools);
      }
      for (const entry of generics) {
        if (getEntityDocumentName(entry.prop) !== "Item") continue;
        matchOne(
          entry.key,
          describeSnapshotEntry(entry.prop ? entry : { ...entry, prop: "item" }, { sourceAliasMap }),
          itemPools,
        );
      }
    }

    if (actorPools && (actorPools.officialIndex || actorPools.installedIndex)) {
      for (const entry of monsters) {
        matchOne(entry.key, describeSnapshotEntry(entry, { sourceAliasMap }), actorPools);
      }
    }

    if (tablePools && (tablePools.officialIndex || tablePools.installedIndex)) {
      for (const entry of generics) {
        if (entry.prop !== "table") continue;
        matchOne(entry.key, describeSnapshotEntry(entry, { sourceAliasMap }), tablePools);
      }
    }

    return out;
  }

  return {
    resolveActiveContext,
    resolveBatchIndexIcons,
    findOfficialSrdSpell,
    findOfficialSrdEntityDocument,
    loadRecordForKey,
    prepareSpellDocument,
    listImportTargets,
    importSpellData,
    findOfficialSrdMonster,
    loadMonsterRecordForKey,
    prepareMonsterDocument,
    listMonsterImportTargets,
    resolveMonsterSpellItems,
    importMonsterData,
    loadEntityRecordForKey,
    prepareEntityDocument,
    listEntityImportTargets,
    importEntityData,
    importEntityByKey,
    matchWorldDocumentToSnapshot,
    inspectSnapshotRecipeHint,
    invalidateCache,
  };
}
