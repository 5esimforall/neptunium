// @ts-check

import { NEPTUNIUM_VIRTUAL_COLLECTIONS, buildVirtualCompendiumUuid, parseVirtualCompendiumUuid } from "../domain/ecosystem.mjs";
import { getEntityDocumentName } from "../domain/entity-index.mjs";
import {
  buildFoundryCorrespondenceIndex,
  buildSnapshotCorrespondenceIndex,
  buildSourceAliasLookup,
  describeFoundryEntry,
  describeSnapshotEntry,
  matchFoundryToSnapshotIndex,
  matchSnapshotToFoundryIndex,
  resolveSourceCodes,
} from "../domain/entry-correspondence.mjs";
import { normalizeKeyPart } from "../domain/identity.mjs";
import {
  classifyCompendiumPack,
} from "../domain/source-tier.mjs";
import {
  isGenericSystemSvgIcon,
  selectCandidateEntityPackIds,
  selectVisualFallbackEntityPackIds,
} from "../domain/srd-reuse.mjs";
import { collectionValues } from "./runtime-utils.mjs";

/** @typedef {import('../../../types/correspondence.d.ts').ColdVaultCorrespondenceMatch} ColdVaultCorrespondenceMatch */
/** @typedef {import('../../../types/correspondence.d.ts').CorrespondenceBundle} CorrespondenceBundle */
/** @typedef {import('../../../types/correspondence.d.ts').CorrespondenceMatchCandidate} CorrespondenceMatchCandidate */
/** @typedef {import('../../../types/correspondence.d.ts').CorrespondenceTier} CorrespondenceTier */
/** @template [TRaw=unknown] @typedef {import('../../../types/correspondence.d.ts').FoundryCorrespondenceIndex<TRaw>} FoundryCorrespondenceIndex */
/** @template [TRaw=unknown] @typedef {import('../../../types/correspondence.d.ts').FoundryEntryDescriptor<TRaw>} FoundryEntryDescriptor */
/** @typedef {import('../../../types/correspondence.d.ts').PackClassification} PackClassification */
/** @typedef {import('../../../types/correspondence.d.ts').ReadonlySourceAliasLookup} ReadonlySourceAliasLookup */
/** @typedef {import('../../../types/correspondence.d.ts').SnapshotCorrespondenceIndex} SnapshotCorrespondenceIndex */
/** @typedef {import('../../../types/correspondence.d.ts').SnapshotDependencyQuery} SnapshotDependencyQuery */
/** @typedef {import('../../../types/correspondence.d.ts').SnapshotEntryDescriptor} SnapshotEntryDescriptor */
/** @typedef {import('../../../types/fiveetools.d.ts').EntityType} EntityType */
/** @typedef {import('../../../types/fiveetools.d.ts').RulesEdition} RulesEdition */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').FoundryPackLike} FoundryPackLike */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SnapshotClient} SnapshotClient */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SrdSpellLike} SrdSpellLike */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').WorldDocumentSnapshotMatchOptions} WorldDocumentSnapshotMatchOptions */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').WorldDocumentSnapshotMatchResult} WorldDocumentSnapshotMatchResult */
/** @typedef {import('../../../types/snapshot.d.ts').GenericEntityIndexEntry} GenericEntityIndexEntry */
/** @typedef {import('../../../types/snapshot.d.ts').MonsterIndexEntry} MonsterIndexEntry */
/** @typedef {import('../../../types/snapshot.d.ts').SpellIndexEntry} SpellIndexEntry */

const THUMB_MAP_REL_PATH = "modules/512-zh-fix/thumbs/map.json";
const MAX_SNAPSHOT_CACHE = 4;
const MAX_DOC_POOL_CACHE = 16;

export const PACK_INDEX_FIELDS = Object.freeze([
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
]);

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
export function lookupThumbPath(rawImg, thumbMap) {
  if (typeof rawImg !== "string") return undefined;
  const trimmed = rawImg.trim();
  if (!trimmed || !thumbMap || thumbMap.size === 0) return trimmed || undefined;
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
export function rewriteVisualDocWithThumbMap(visualDoc, thumbMap) {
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
 * Resolve `DocumentEntryPool` entry structures for a single `documentName`.
 * @typedef {{
 *   pack: FoundryPackLike,
 *   classification: PackClassification,
 *   descriptors: FoundryEntryDescriptor<SrdSpellLike>[],
 *   packSourceCodes: ReadonlySet<string>,
 * }} IndexedPackEntry
 */

/**
 * Cached unified correspondence indexes for one Foundry `documentName` (`"Item"`, `"Actor"`, `"RollTable"`).
 * Built once per `(documentName, aliasId, packSignature)` across all correspondence queries.
 * @typedef {{
 *   documentName: string,
 *   packMap: Map<string, FoundryPackLike>,
 *   packEntries: Map<string, IndexedPackEntry>,
 *   officialPackIds: string[],
 *   hotPackIds: string[],
 *   officialIndex: FoundryCorrespondenceIndex<SrdSpellLike> | null,
 *   officialVisualIndex: FoundryCorrespondenceIndex<SrdSpellLike> | null,
 *   hotPackIndex: FoundryCorrespondenceIndex<SrdSpellLike> | null,
 *   hotPackVisualIndex: FoundryCorrespondenceIndex<SrdSpellLike> | null,
 *   allByUuid: Map<string, { entry: IndexedPackEntry, descriptor: FoundryEntryDescriptor<SrdSpellLike> }>,
 * }} DocumentEntryPool
 */

/**
 * Create the unified Entry Collection Layer (`entry-catalog.mjs`) that centralizes:
 * - Compendium pack role classification & once-per-epoch correspondence indexing (never scanning virtual/asset/external packs)
 * - World document lookup across Items, Actors, RollTables, and JournalEntries
 * - Single & batched Truesight reviewed peer discovery
 * - Read-only Cold Fish light-index correspondence discovery (`searchCatalog` + cached manifest metadata)
 * - Snapshot correspondence pools for reverse World/Pack -> Snapshot matching and dependency binding
 * @param {{
 *   snapshotClient: SnapshotClient,
 *   getPacks?: () => unknown,
 *   getItems?: () => unknown,
 *   getActors?: () => unknown,
 *   getTables?: () => unknown,
 *   getJournals?: () => unknown,
 *   getTruesightCatalog?: () => unknown,
 *   getColdFishApi?: () => Record<string, unknown> | null | undefined,
 *   fetchThumbMap?: () => Promise<Readonly<Record<string, string>> | null | undefined>,
 *   resolveActiveSnapshotContext?: () => Promise<{ snapshotId: string | null, storePath: string }>,
 * }} deps
 */
export function createEntryCatalog(deps) {
  const {
    snapshotClient,
    getPacks = () => (typeof game !== "undefined" ? game.packs : undefined),
    getItems = () => (typeof game !== "undefined" ? game.items : undefined),
    getActors = () => (typeof game !== "undefined" ? game.actors : undefined),
    getTables = () => (typeof game !== "undefined" ? game.tables : undefined),
    getJournals = () => (typeof game !== "undefined" ? game.journal : undefined),
    getTruesightCatalog = () => {
      if (typeof game === "undefined") return null;
      const mod = game.modules?.get?.("truesight");
      if (!mod || mod.active === false) return null;
      return mod.api?.catalog ?? null;
    },
    getColdFishApi = () => {
      if (typeof game === "undefined") return null;
      const mod = game.modules?.get?.("cold-fish");
      if (!mod || mod.active === false) return null;
      return /** @type {Record<string, unknown> | null} */ (mod.api ?? null);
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
    resolveActiveSnapshotContext = async () => ({ snapshotId: null, storePath: "" }),
  } = deps;

  const defaultSourceAliasMap = buildSourceAliasLookup();
  let nextAliasId = 1;
  /** @type {WeakMap<object, number>} */
  const aliasIdMap = new WeakMap([[defaultSourceAliasMap, 1]]);

  /**
   * Assign a stable numeric ID to each `ReadonlySourceAliasLookup` instance for pool cache keying.
   * @param {ReadonlySourceAliasLookup} map
   * @returns {number}
   */
  function getAliasId(map) {
    const existing = aliasIdMap.get(map);
    if (existing) return existing;
    nextAliasId += 1;
    aliasIdMap.set(map, nextAliasId);
    return nextAliasId;
  }

  /** @type {Map<string, Promise<IndexedPackEntry>>} */
  const packEntryCache = new Map();

  /** @type {Map<string, Promise<DocumentEntryPool>>} */
  const docPoolCache = new Map();

  /** @type {Map<string, Promise<ReadonlySourceAliasLookup>>} */
  const snapshotSourceAliasCache = new Map();

  /** @type {Map<string, Map<EntityType, Promise<SnapshotEntryDescriptor[]>>>} */
  const snapshotEntityDescriptorsCache = new Map();

  /** @type {Map<string, Map<EntityType, Promise<Map<string, SpellIndexEntry | MonsterIndexEntry | GenericEntityIndexEntry>>>>} */
  const snapshotIndexLookupCache = new Map();

  /** @type {Map<string, Promise<SnapshotCorrespondenceIndex>>} */
  const snapshotPoolIndexCache = new Map();

  /** @type {Map<string, Promise<{ packsByCollection: Map<string, { label: string, sourceBook: string | null }> }>>} */
  const coldManifestCache = new Map();

  /** @type {Promise<ReadonlyMap<string, string>> | null} */
  let thumbLookupPromise = null;

  /**
   * Clear all or targeted correspondence caches.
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
      snapshotPoolIndexCache.clear();
    }
    if (clearAll || options.packs) {
      packEntryCache.clear();
      docPoolCache.clear();
      coldManifestCache.clear();
    } else if (typeof options.packId === "string" && options.packId.trim()) {
      const target = options.packId.trim();
      for (const key of [...packEntryCache.keys()]) {
        if (key.startsWith(`${target}::`)) {
          packEntryCache.delete(key);
        }
      }
      docPoolCache.clear();
    }
    if (clearAll || options.thumbs) {
      thumbLookupPromise = null;
    }
  }

  /**
   * Lazily fetch `/modules/512-zh-fix/thumbs/map.json` once and index normalized/URI-encoded/URI-decoded keys.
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
   * Resolve world collection corresponding to a top-level Foundry `documentName`.
   * @param {"Item" | "Actor" | "RollTable" | "JournalEntry"} docType
   * @returns {unknown}
   */
  function getWorldCollection(docType) {
    if (docType === "Actor") return getActors();
    if (docType === "RollTable") return getTables();
    if (docType === "JournalEntry") return getJournals();
    return getItems();
  }

  /**
   * Locate an existing World Document matching `flags.neptunium` `(prop, key)`.
   * @param {EntityType} prop
   * @param {string | null | undefined} key
   * @param {string | null} [preferredSnapshotId]
   * @param {{ includeHidden?: boolean }} [options]
   * @returns {{ uuid: string, id: string, document: Record<string, unknown> } | null}
   */
  function findExistingWorldDocument(prop, key, preferredSnapshotId = null, options = {}) {
    if (!key) return null;
    const includeHidden = Boolean(options.includeHidden);
    const docType = getEntityDocumentName(prop);
    const docs = collectionValues(getWorldCollection(docType));
    /** @type {{ uuid: string, id: string, document: Record<string, unknown> } | null} */
    let fallback = null;

    for (const rawDoc of docs) {
      if (!rawDoc || typeof rawDoc !== "object") continue;
      const doc = /** @type {Record<string, unknown> & { id?: string, _id?: string, uuid?: string, visible?: boolean, flags?: { neptunium?: { prop?: string, key?: string, snapshotId?: string } } }} */ (rawDoc);
      if (!includeHidden && doc.visible === false) continue;
      const npFlags = doc.flags?.neptunium;
      if (!npFlags || npFlags.prop !== prop || npFlags.key !== key) continue;
      const id = String(doc.id ?? doc._id ?? "").trim();
      const uuid = typeof doc.uuid === "string" && doc.uuid.trim()
        ? doc.uuid.trim()
        : (id ? `${docType}.${id}` : "");
      if (!uuid) continue;
      const match = { uuid, id, document: doc };
      if (preferredSnapshotId && npFlags.snapshotId === preferredSnapshotId) {
        return match;
      }
      if (!fallback) fallback = match;
    }

    return fallback;
  }

  /**
   * Read Truesight reviewed group peers for `seedGroups` in one shared `catalog.read(allSeeds)` call.
   * @param {readonly { key: string, seeds: readonly string[] }[]} seedGroups
   * @param {{ includeVirtual?: boolean }} [options]
   * @returns {Map<string, Set<string>>}
   */
  function collectTruesightPeersBatchInternal(seedGroups, options = {}) {
    /** @type {Map<string, Set<string>>} */
    const result = new Map();
    if (seedGroups.length === 0) return result;
    const includeVirtual = Boolean(options.includeVirtual);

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
      if (!catalog) return result;

      if (typeof catalog.getStatus === "function") {
        const statusObj = catalog.getStatus();
        if (statusObj?.status && statusObj.status !== "ready") return result;
      }
      if (typeof catalog.read !== "function") return result;

      /** @type {string[]} */
      const allSeeds = [];
      for (const grp of seedGroups) {
        for (const seed of grp.seeds) {
          if (typeof seed === "string" && seed.trim()) allSeeds.push(seed.trim());
        }
      }
      if (allSeeds.length === 0) return result;

      const readRes = catalog.read(allSeeds);
      if (!readRes || (readRes.status && readRes.status !== "ready")) return result;

      for (const grp of seedGroups) {
        const seedSet = new Set(grp.seeds.map(s => s.trim()).filter(Boolean));
        /** @type {Set<string>} */
        const peers = new Set();
        for (const seed of seedSet) {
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
          for (const rawPeer of group.members) {
            const peer = typeof rawPeer === "string" ? rawPeer.trim() : "";
            if (!peer || seedSet.has(peer)) continue;
            if (!includeVirtual && peer.startsWith("Compendium.neptunium.")) continue;
            peers.add(peer);
          }
        }
        if (peers.size > 0) {
          result.set(grp.key, peers);
        }
      }
    } catch {
      // Truesight peer resolution is strictly optional.
    }

    return result;
  }

  /**
   * Read non-virtual Foundry peer UUIDs confirmed by Truesight for one snapshot entry.
   * @param {EntityType} prop
   * @param {string | null | undefined} key
   * @param {string | null} [targetUuid]
   * @returns {Set<string> | null}
   */
  function resolveTruesightPeers(prop, key, targetUuid = null) {
    /** @type {string[]} */
    const seeds = [];
    if (key) {
      seeds.push(buildVirtualCompendiumUuid(prop, key));
      if (prop !== "monster") {
        const existingWorld = findExistingWorldDocument(prop, key, null, { includeHidden: true });
        if (existingWorld?.uuid) seeds.push(existingWorld.uuid);
      }
    }
    if (targetUuid) seeds.push(targetUuid);
    if (seeds.length === 0) return null;
    const peers = collectTruesightPeersBatchInternal([{ key: key ?? seeds[0], seeds }], { includeVirtual: false });
    return peers.get(key ?? seeds[0]) ?? null;
  }

  /**
   * Precompute Truesight non-virtual peer sets across a batch of snapshot entries in one `catalog.read()` call.
   * @param {readonly { entryKey: string, prop: EntityType }[]} entries
   * @returns {Map<string, Set<string>>}
   */
  function resolveTruesightPeersBatch(entries) {
    if (entries.length === 0) return new Map();
    /** @type {Map<string, string>} */
    const worldItemUuidByPropKey = new Map();
    for (const rawItem of collectionValues(getItems())) {
      if (!rawItem || typeof rawItem !== "object") continue;
      const doc = /** @type {{ id?: string, _id?: string, uuid?: string, flags?: { neptunium?: { prop?: string, key?: string } } }} */ (rawItem);
      const np = doc.flags?.neptunium;
      if (!np?.prop || !np?.key) continue;
      const id = String(doc.id ?? doc._id ?? "").trim();
      const uuid = typeof doc.uuid === "string" && doc.uuid.trim() ? doc.uuid.trim() : (id ? `Item.${id}` : "");
      if (uuid && !worldItemUuidByPropKey.has(`${np.prop}|${np.key}`)) {
        worldItemUuidByPropKey.set(`${np.prop}|${np.key}`, uuid);
      }
    }

    const seedGroups = entries.map(({ entryKey, prop }) => {
      const vUuid = buildVirtualCompendiumUuid(prop, entryKey);
      const wUuid = prop !== "monster" ? worldItemUuidByPropKey.get(`${prop}|${entryKey}`) : undefined;
      return {
        key: entryKey,
        seeds: wUuid ? [vUuid, wUuid] : [vUuid],
      };
    });
    return collectTruesightPeersBatchInternal(seedGroups, { includeVirtual: false });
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
      setBoundedMapEntry(snapshotSourceAliasCache, cacheKey, pending, MAX_SNAPSHOT_CACHE);
    }
    return pending;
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
    setBoundedMapEntry(snapshotIndexLookupCache, snapCacheKey, byProp, MAX_SNAPSHOT_CACHE);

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
   * Build and cache normalized `SnapshotEntryDescriptor[]` for `(storePath, snapshotId, prop)`.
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
    setBoundedMapEntry(snapshotEntityDescriptorsCache, snapCacheKey, byProp, MAX_SNAPSHOT_CACHE);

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
   * Build and cache a `SnapshotCorrespondenceIndex` covering `entityTypes` in `(storePath, snapshotId)`.
   * @param {string} storePath
   * @param {string} snapshotId
   * @param {readonly EntityType[]} entityTypes
   * @param {ReadonlySourceAliasLookup} sourceAliasMap
   * @returns {Promise<SnapshotCorrespondenceIndex>}
   */
  function getSnapshotCorrespondencePool(storePath, snapshotId, entityTypes, sourceAliasMap) {
    const uniqueTypes = [...new Set(entityTypes)].sort();
    const aliasId = getAliasId(sourceAliasMap);
    const cacheKey = `${storePath}::${snapshotId}::${aliasId}::${uniqueTypes.join(",")}`;
    let pending = snapshotPoolIndexCache.get(cacheKey);
    if (!pending) {
      pending = Promise.resolve()
        .then(async () => {
          const lists = await Promise.all(
            uniqueTypes.map(prop => getSnapshotDescriptorsForProp(storePath, snapshotId, prop, sourceAliasMap)),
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
        });
      setBoundedMapEntry(snapshotPoolIndexCache, cacheKey, pending, 12);
    }
    return pending;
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
   * Build and cache `IndexedPackEntry` for one compendium pack.
   * @param {FoundryPackLike} pack
   * @param {PackClassification} classification
   * @param {ReadonlySourceAliasLookup} sourceAliasMap
   * @param {number} aliasId
   * @returns {Promise<IndexedPackEntry>}
   */
  function getOrBuildPackEntry(pack, classification, sourceAliasMap, aliasId) {
    const cacheKey = `${pack.collection}::${aliasId}`;
    let pending = packEntryCache.get(cacheKey);
    if (!pending) {
      pending = Promise.resolve()
        .then(async () => {
          /** @type {FoundryEntryDescriptor<SrdSpellLike>[]} */
          const descriptors = [];
          const sourceBooks = resolvePackSourceBooks(pack);
          /** @type {Set<string>} */
          const packSourceCodes = new Set();

          const packSourceBook = pack.metadata?.flags?.dnd5e?.sourceBook;
          if (typeof packSourceBook === "string" && packSourceBook.trim()) {
            for (const c of resolveSourceCodes(packSourceBook, { sourceAliasMap, sourceBooks, allowUnknownDirect: true })) {
              packSourceCodes.add(c);
            }
          }
          if (classification.packageName) {
            for (const c of resolveSourceCodes(classification.packageName, { sourceAliasMap, sourceBooks, allowUnknownDirect: false })) {
              packSourceCodes.add(c);
            }
          }
          if (sourceBooks) {
            for (const k of Object.keys(sourceBooks)) {
              if (k.trim()) packSourceCodes.add(normalizeKeyPart(k));
            }
          }

          if (typeof pack.getIndex === "function") {
            const index = await pack.getIndex({ fields: [...PACK_INDEX_FIELDS] });
            const rows = index instanceof Map ? [...index.values()] : [...index.values()];
            const officialEdition = classification.officialEdition;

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
                ...(typeof packSourceBook === "string" && packSourceBook.trim() && !sysSrc?.book
                  ? { sourceBook: packSourceBook.trim() }
                  : {}),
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

          return {
            pack,
            classification,
            descriptors,
            packSourceCodes,
          };
        });
      packEntryCache.set(cacheKey, pending);
    }
    return pending;
  }

  /**
   * Collect installed compendium packs matching `documentName`, excluding virtual/asset/external-automation packs.
   * @param {string} documentName
   * @returns {Map<string, { pack: FoundryPackLike, classification: PackClassification }>}
   */
  function getEligiblePacksForDocName(documentName) {
    const packs = collectionValues(/** @type {unknown} */ (getPacks()));
    /** @type {Map<string, { pack: FoundryPackLike, classification: PackClassification }>} */
    const packMap = new Map();
    for (const rawPack of packs) {
      const pack = /** @type {FoundryPackLike | null | undefined} */ (rawPack);
      if (!pack?.collection || pack.documentName !== documentName) continue;
      if (NEPTUNIUM_VIRTUAL_COLLECTIONS.has(pack.collection)) continue;
      const classification = classifyCompendiumPack(pack);
      if (
        classification.role === "virtual-self"
        || classification.role === "skip-asset"
        || classification.role === "external-automation"
      ) {
        continue;
      }
      packMap.set(pack.collection, { pack, classification });
    }
    return packMap;
  }

  /**
   * Build and cache `DocumentEntryPool` once per `(documentName, aliasId, packSignature)`.
   * @param {string} documentName
   * @param {ReadonlySourceAliasLookup} [sourceAliasMap]
   * @returns {Promise<DocumentEntryPool>}
   */
  function getDocumentEntryPool(documentName, sourceAliasMap = defaultSourceAliasMap) {
    const aliasId = getAliasId(sourceAliasMap);
    const eligiblePacks = getEligiblePacksForDocName(documentName);
    const sortedPackKeys = [...eligiblePacks.keys()].sort();
    const poolKey = `${documentName}::${aliasId}::${sortedPackKeys.join("\n")}`;

    let pending = docPoolCache.get(poolKey);
    if (!pending) {
      pending = Promise.resolve()
        .then(async () => {
          const builtEntries = await Promise.all(
            sortedPackKeys.map(collection => {
              const item = eligiblePacks.get(collection);
              return item ? getOrBuildPackEntry(item.pack, item.classification, sourceAliasMap, aliasId) : Promise.resolve(null);
            }),
          );

          /** @type {Map<string, FoundryPackLike>} */
          const packMap = new Map();
          /** @type {Map<string, IndexedPackEntry>} */
          const packEntries = new Map();
          /** @type {IndexedPackEntry[]} */
          const officialEntries = [];
          /** @type {IndexedPackEntry[]} */
          const hotEntries = [];

          for (const entry of builtEntries) {
            if (!entry) continue;
            packMap.set(entry.pack.collection, entry.pack);
            packEntries.set(entry.pack.collection, entry);
            if (entry.classification.role === "official-book" || entry.classification.role === "official-srd") {
              officialEntries.push(entry);
            } else {
              hotEntries.push(entry);
            }
          }

          officialEntries.sort((a, b) =>
            (a.classification.priorityRank - b.classification.priorityRank)
            || a.pack.collection.localeCompare(b.pack.collection));
          hotEntries.sort((a, b) =>
            (a.classification.priorityRank - b.classification.priorityRank)
            || a.pack.collection.localeCompare(b.pack.collection));

          const officialPackIds = officialEntries.map(e => e.pack.collection);
          const hotPackIds = hotEntries.map(e => e.pack.collection);

          /** @type {FoundryEntryDescriptor<SrdSpellLike>[]} */
          const officialDescriptors = [];
          /** @type {FoundryEntryDescriptor<SrdSpellLike>[]} */
          const officialVisualDescriptors = [];
          /** @type {FoundryEntryDescriptor<SrdSpellLike>[]} */
          const hotDescriptors = [];
          /** @type {FoundryEntryDescriptor<SrdSpellLike>[]} */
          const hotVisualDescriptors = [];
          /** @type {Map<string, { entry: IndexedPackEntry, descriptor: FoundryEntryDescriptor<SrdSpellLike> }>} */
          const allByUuid = new Map();

          for (const entry of officialEntries) {
            for (const d of entry.descriptors) {
              officialDescriptors.push(d);
              if (d.uuid && !allByUuid.has(d.uuid)) {
                allByUuid.set(d.uuid, { entry, descriptor: d });
              }
              const rawImg = d.raw?.img;
              if (typeof rawImg === "string" && !isGenericSystemSvgIcon(rawImg)) {
                officialVisualDescriptors.push(d);
              }
            }
          }

          for (const entry of hotEntries) {
            for (const d of entry.descriptors) {
              hotDescriptors.push(d);
              if (d.uuid && !allByUuid.has(d.uuid)) {
                allByUuid.set(d.uuid, { entry, descriptor: d });
              }
              const rawImg = d.raw?.img;
              if (typeof rawImg === "string" && !isGenericSystemSvgIcon(rawImg)) {
                hotVisualDescriptors.push(d);
              }
            }
          }

          const officialIndex = officialDescriptors.length > 0
            ? buildFoundryCorrespondenceIndex(officialDescriptors, { packPriority: officialPackIds, sourceAliasMap })
            : null;
          const officialVisualIndex = officialVisualDescriptors.length > 0
            ? buildFoundryCorrespondenceIndex(officialVisualDescriptors, { packPriority: officialPackIds, sourceAliasMap })
            : null;
          const hotPackIndex = hotDescriptors.length > 0
            ? buildFoundryCorrespondenceIndex(hotDescriptors, { packPriority: hotPackIds, sourceAliasMap })
            : null;
          const hotPackVisualIndex = hotVisualDescriptors.length > 0
            ? buildFoundryCorrespondenceIndex(hotVisualDescriptors, { packPriority: hotPackIds, sourceAliasMap })
            : null;

          return {
            documentName,
            packMap,
            packEntries,
            officialPackIds,
            hotPackIds,
            officialIndex,
            officialVisualIndex,
            hotPackIndex,
            hotPackVisualIndex,
            allByUuid,
          };
        });
      setBoundedMapEntry(docPoolCache, poolKey, pending, MAX_DOC_POOL_CACHE);
    }
    return pending;
  }

  /**
   * Compute dynamic priority list over official packs for a specific `(entityType, rulesEdition)`.
   * Official books always precede official SRD within the target edition.
   * @param {DocumentEntryPool} pool
   * @param {EntityType} entityType
   * @param {RulesEdition} rulesEdition
   * @param {{ crossEditionVisual?: boolean, includeAllFallback?: boolean }} [options]
   * @returns {string[]}
   */
  function computeOfficialPackPriority(pool, entityType, rulesEdition, options = {}) {
    /** @type {string[]} */
    const ordered = [];
    /** @type {Set<string>} */
    const seen = new Set();
    const pushId = (/** @type {string} */ pid) => {
      if (!seen.has(pid) && pool.packEntries.has(pid)) {
        seen.add(pid);
        ordered.push(pid);
      }
    };

    const preferredIds = options.crossEditionVisual
      ? selectVisualFallbackEntityPackIds(entityType, rulesEdition, pool.officialPackIds)
      : selectCandidateEntityPackIds(entityType, rulesEdition, pool.officialPackIds);

    for (const pid of preferredIds) pushId(pid);

    /** @type {IndexedPackEntry[]} */
    const remainingOfficial = [];
    for (const pid of pool.officialPackIds) {
      const entry = pool.packEntries.get(pid);
      if (entry) remainingOfficial.push(entry);
    }
    remainingOfficial.sort((a, b) => {
      const aSameEd = rulesEdition === "2014" || rulesEdition === "2024"
        ? (a.classification.officialEdition === rulesEdition ? 0 : (a.classification.officialEdition === null ? 1 : 2))
        : 0;
      const bSameEd = rulesEdition === "2014" || rulesEdition === "2024"
        ? (b.classification.officialEdition === rulesEdition ? 0 : (b.classification.officialEdition === null ? 1 : 2))
        : 0;
      return (aSameEd - bSameEd)
        || (a.classification.priorityRank - b.classification.priorityRank)
        || a.pack.collection.localeCompare(b.pack.collection);
    });

    for (const entry of remainingOfficial) {
      const ed = entry.classification.officialEdition;
      if (!options.crossEditionVisual && !options.includeAllFallback && (rulesEdition === "2014" || rulesEdition === "2024")) {
        if (ed && ed !== rulesEdition) continue;
      }
      pushId(entry.pack.collection);
    }

    return ordered;
  }

  /**
   * Compute dynamic priority list over hot packs boosting source-book affinity ahead of generic publisher/community packs.
   * @param {DocumentEntryPool} pool
   * @param {ReadonlySet<string>} snapSourceCodes
   * @returns {string[]}
   */
  function computeHotPackPriority(pool, snapSourceCodes) {
    if (pool.hotPackIds.length <= 1) return pool.hotPackIds;
    return [...pool.hotPackIds].sort((aId, bId) => {
      const a = pool.packEntries.get(aId);
      const b = pool.packEntries.get(bId);
      if (!a || !b) return aId.localeCompare(bId);
      let aAffinity = 1;
      let bAffinity = 1;
      for (const code of snapSourceCodes) {
        if (a.packSourceCodes.has(code)) aAffinity = 0;
        if (b.packSourceCodes.has(code)) bAffinity = 0;
      }
      return (aAffinity - bAffinity)
        || (a.classification.priorityRank - b.classification.priorityRank)
        || aId.localeCompare(bId);
    });
  }

  /**
   * Convert a Foundry correspondence match into a structured `CorrespondenceMatchCandidate`.
   * @param {FoundryEntryDescriptor<SrdSpellLike>} descriptor
   * @param {CorrespondenceTier} tier
   * @param {boolean} canReuseMechanics
   * @param {boolean} canReuseVisuals
   * @param {DocumentEntryPool} pool
   * @returns {CorrespondenceMatchCandidate | null}
   */
  function buildMatchCandidate(descriptor, tier, canReuseMechanics, canReuseVisuals, pool) {
    if (!descriptor.packId || !descriptor.id || !descriptor.uuid) return null;
    const packEntry = pool.packEntries.get(descriptor.packId);
    if (!packEntry) return null;
    const role = packEntry.classification.role;
    if (role !== "official-book" && role !== "official-srd" && role !== "hot-pack") return null;
    const rawImg = typeof descriptor.raw?.img === "string" && descriptor.raw.img.trim()
      ? descriptor.raw.img.trim()
      : null;
    return {
      role,
      packId: packEntry.pack.collection,
      packLabel: packEntry.classification.packLabel,
      packageName: packEntry.classification.packageName,
      uuid: descriptor.uuid,
      id: descriptor.id,
      tier,
      canReuseMechanics,
      canReuseVisuals,
      rulesEdition: descriptor.rulesEdition,
      img: rawImg,
      descriptor,
    };
  }

  /**
   * Read and cache Cold Fish vault manifest pack titles & `sourceBook` metadata without touching shard files.
   * @param {Record<string, unknown>} coldApi
   * @returns {Promise<{ packsByCollection: Map<string, { label: string, sourceBook: string | null }> }>}
   */
  async function getColdManifestLookup(coldApi) {
    let activeId = "active";
    try {
      const statusFn = /** @type {(() => { activeSnapshotId?: string | null }) | undefined} */ (coldApi.getStatus);
      const status = typeof statusFn === "function" ? statusFn.call(coldApi) : null;
      if (status && status.activeSnapshotId === null) {
        return { packsByCollection: new Map() };
      }
      if (typeof status?.activeSnapshotId === "string" && status.activeSnapshotId.trim()) {
        activeId = status.activeSnapshotId.trim();
      }
    } catch {
      // Ignore getStatus errors and attempt manifest lookup cleanly.
    }

    let pending = coldManifestCache.get(activeId);
    if (!pending) {
      pending = Promise.resolve()
        .then(async () => {
          /** @type {Map<string, { label: string, sourceBook: string | null }>} */
          const packsByCollection = new Map();
          const getManifestFn = /** @type {((id?: string | null) => Promise<{ packs?: Array<{ collection?: string, label?: string, sourceBook?: string }> } | null>) | undefined} */ (
            coldApi.getManifest
          );
          if (typeof getManifestFn === "function") {
            const manifest = await getManifestFn.call(coldApi, activeId === "active" ? null : activeId);
            if (Array.isArray(manifest?.packs)) {
              for (const p of manifest.packs) {
                if (typeof p?.collection !== "string" || !p.collection.trim()) continue;
                packsByCollection.set(p.collection.trim(), {
                  label: (typeof p.label === "string" && p.label.trim()) ? p.label.trim() : p.collection.trim(),
                  sourceBook: (typeof p.sourceBook === "string" && p.sourceBook.trim()) ? p.sourceBook.trim() : null,
                });
              }
            }
          }
          return { packsByCollection };
        })
        .catch(() => ({ packsByCollection: new Map() }));
      setBoundedMapEntry(coldManifestCache, activeId, pending, MAX_SNAPSHOT_CACHE);
    }
    return pending;
  }

  /**
   * Perform a read-only light-index lookup in Cold Fish (`searchCatalog`) for a single snapshot entry.
   * Never reads Cold Fish shard payloads or triggers thaws.
   * @param {SnapshotEntryDescriptor} snapDesc
   * @param {string} documentName
   * @param {ReadonlySourceAliasLookup} sourceAliasMap
   * @param {{ allowVisualSibling?: boolean }} [options]
   * @returns {Promise<ColdVaultCorrespondenceMatch | null>}
   */
  async function lookupColdVaultCorrespondence(snapDesc, documentName, sourceAliasMap, options = {}) {
    const coldApi = getColdFishApi();
    if (!coldApi || typeof coldApi.searchCatalog !== "function") return null;

    const searchQuery = (snapDesc.englishName || snapDesc.chineseName || "").trim();
    if (!searchQuery) return null;

    try {
      const statusFn = /** @type {(() => { activeSnapshotId?: string | null, ready?: boolean }) | undefined} */ (coldApi.getStatus);
      const status = typeof statusFn === "function" ? statusFn.call(coldApi) : null;
      if (status && (status.ready === false || status.activeSnapshotId === null)) {
        return null;
      }

      const [manifestLookup, searchRes] = await Promise.all([
        getColdManifestLookup(coldApi),
        /** @type {(filter: Record<string, unknown>) => Promise<{ entries?: Array<Record<string, unknown>> } | null>} */ (
          coldApi.searchCatalog
        ).call(coldApi, {
          text: searchQuery,
          documentType: documentName,
          limit: 25,
        }),
      ]);

      const rawEntries = Array.isArray(searchRes?.entries) ? searchRes.entries : [];
      if (rawEntries.length === 0) return null;

      /** @type {Map<string, Record<string, unknown>>} */
      const coldByUuid = new Map();
      /** @type {FoundryEntryDescriptor<SrdSpellLike>[]} */
      const descriptors = [];

      for (const cEntry of rawEntries) {
        const uuid = typeof cEntry.uuid === "string" && cEntry.uuid.trim() ? cEntry.uuid.trim() : "";
        const collection = typeof cEntry.collection === "string" && cEntry.collection.trim() ? cEntry.collection.trim() : "";
        const id = typeof cEntry.id === "string" && cEntry.id.trim() ? cEntry.id.trim() : "";
        if (!uuid || !id) continue;

        const meta = cEntry.meta && typeof cEntry.meta === "object" ? /** @type {Record<string, unknown>} */ (cEntry.meta) : {};
        const packInfo = manifestLookup.packsByCollection.get(collection);
        const defaultType = snapDesc.prop === "monster"
          ? "npc"
          : (snapDesc.prop === "spell" ? "spell" : undefined);

        const syntheticRow = /** @type {SrdSpellLike} */ ({
          _id: id,
          uuid,
          name: typeof cEntry.name === "string" ? cEntry.name : "",
          originalName: typeof cEntry.originalName === "string" ? cEntry.originalName : undefined,
          type: typeof meta.subType === "string" && meta.subType.trim() ? meta.subType.trim() : defaultType,
          img: typeof cEntry.img === "string" ? cEntry.img : undefined,
          pack: collection || undefined,
          documentName: typeof cEntry.documentType === "string" ? cEntry.documentType : documentName,
          ...(packInfo?.sourceBook ? { sourceBook: packInfo.sourceBook } : {}),
          ...(typeof cEntry.originalName === "string" && cEntry.originalName.trim()
            ? { flags: { babele: { originalName: cEntry.originalName.trim() } } }
            : {}),
          system: {
            ...(typeof meta.identifier === "string" ? { identifier: meta.identifier } : {}),
            ...(meta.source && typeof meta.source === "object" ? { source: meta.source } : {}),
            ...(typeof meta.level === "number" ? { level: meta.level } : {}),
            ...(typeof meta.classIdentifier === "string" ? { classIdentifier: meta.classIdentifier } : {}),
            ...(typeof meta.requirements === "string" ? { requirements: meta.requirements } : {}),
            ...(meta.prerequisites && typeof meta.prerequisites === "object" ? { prerequisites: meta.prerequisites } : {}),
            ...(typeof meta.cr === "number" ? { details: { cr: meta.cr } } : {}),
            ...(meta.itemType && typeof meta.itemType === "object" ? { type: meta.itemType } : {}),
            ...(typeof meta.rarity === "string" ? { rarity: meta.rarity } : {}),
          },
        });

        coldByUuid.set(uuid, cEntry);
        descriptors.push(describeFoundryEntry(syntheticRow, {
          packId: collection || null,
          documentName,
          sourceAliasMap,
        }));
      }

      if (descriptors.length === 0) return null;
      const coldIdx = buildFoundryCorrespondenceIndex(descriptors, { sourceAliasMap });
      let hit = matchSnapshotToFoundryIndex(snapDesc, coldIdx, {
        allowVisualSibling: false,
        requireConcreteEdition: false,
        sourceAliasMap,
      });
      if (!hit.matched && options.allowVisualSibling !== false) {
        hit = matchSnapshotToFoundryIndex(snapDesc, coldIdx, {
          allowVisualSibling: true,
          requireConcreteEdition: false,
          sourceAliasMap,
        });
      }
      if (!hit.matched || !hit.candidate.uuid) return null;

      const rawCold = coldByUuid.get(hit.candidate.uuid);
      if (!rawCold) return null;
      const collection = typeof rawCold.collection === "string" ? rawCold.collection : (hit.candidate.packId ?? "");
      const packInfo = manifestLookup.packsByCollection.get(collection);
      const rawImg = typeof rawCold.img === "string" && rawCold.img.trim() && !isGenericSystemSvgIcon(rawCold.img)
        ? rawCold.img.trim()
        : null;

      return {
        uuid: hit.candidate.uuid,
        collection,
        moduleId: typeof rawCold.moduleId === "string" ? rawCold.moduleId : (collection.split(".")[0] || ""),
        packLabel: packInfo?.label || collection || String(rawCold.moduleId ?? ""),
        name: typeof rawCold.name === "string" ? rawCold.name : "",
        originalName: typeof rawCold.originalName === "string" ? rawCold.originalName : null,
        img: rawImg,
        tier: hit.tier,
        rulesEdition: hit.candidate.rulesEdition,
      };
    } catch {
      return null;
    }
  }

  /**
   * Resolve the complete `CorrespondenceBundle` for one snapshot entry from the cached EntryCatalog.
   * Queries official books/SRD, hot compendium packs, Truesight peer groups, world docs, and Cold Fish cold catalog in one call.
   * @param {SnapshotEntryDescriptor} snapDesc
   * @param {{
   *   entityType: EntityType,
   *   documentName: "Item" | "Actor" | "RollTable",
   *   rulesEdition: RulesEdition,
   *   snapshotId?: string | null,
   *   sourceAliasMap?: ReadonlySourceAliasLookup,
   *   allowOfficialMechanics?: boolean,
   *   allowHotPackMechanics?: boolean,
   *   reuseLocalVisuals?: boolean,
   *   includeColdVault?: boolean,
   * }} options
   * @returns {Promise<CorrespondenceBundle>}
   */
  async function resolveSnapshotCorrespondence(snapDesc, options) {
    const {
      entityType,
      documentName,
      rulesEdition,
      snapshotId = null,
      sourceAliasMap = defaultSourceAliasMap,
      allowOfficialMechanics = true,
      allowHotPackMechanics = true,
      reuseLocalVisuals = true,
      includeColdVault = true,
    } = options;

    const existingWorldUuid = snapDesc.key
      ? (findExistingWorldDocument(entityType, snapDesc.key, snapshotId, { includeHidden: true })?.uuid ?? null)
      : null;

    const explicitPeerSet = snapDesc.key ? resolveTruesightPeers(entityType, snapDesc.key) : null;
    const explicitPeerUuids = explicitPeerSet ? [...explicitPeerSet] : [];

    const coldVaultMatch = includeColdVault
      ? await lookupColdVaultCorrespondence(snapDesc, documentName, sourceAliasMap, {
          allowVisualSibling: true,
        })
      : null;

    if (!allowOfficialMechanics && !allowHotPackMechanics && !reuseLocalVisuals) {
      return {
        officialMatch: null,
        officialVisualMatch: null,
        hotPackMatch: null,
        hotPackVisualMatch: null,
        coldVaultMatch,
        existingWorldUuid,
        explicitPeerUuids,
        externalAutomation: null,
        hotPackRejectedReason: null,
      };
    }

    const pool = await getDocumentEntryPool(documentName, sourceAliasMap);

    /** @type {Set<string>} */
    const officialPeers = new Set();
    /** @type {Set<string>} */
    const hotPeers = new Set();
    if (explicitPeerSet) {
      for (const peerUuid of explicitPeerSet) {
        const hit = pool.allByUuid.get(peerUuid);
        if (!hit) continue;
        const role = hit.entry.classification.role;
        if (role === "official-book" || role === "official-srd") officialPeers.add(peerUuid);
        else if (role === "hot-pack") hotPeers.add(peerUuid);
      }
    }

    const officialSameEdPriority = computeOfficialPackPriority(pool, entityType, rulesEdition, {
      includeAllFallback: officialPeers.size > 0,
    });
    const officialVisualPriority = computeOfficialPackPriority(pool, entityType, rulesEdition, {
      crossEditionVisual: true,
    });
    const hotPackPriority = computeHotPackPriority(pool, snapDesc.sourceCodes);

    /** @type {CorrespondenceMatchCandidate | null} */
    let officialMatch = null;
    if (pool.officialIndex && (allowOfficialMechanics || (reuseLocalVisuals && documentName === "Actor"))) {
      const hit = matchSnapshotToFoundryIndex(snapDesc, pool.officialIndex, {
        allowVisualSibling: false,
        requireConcreteEdition: officialPeers.size === 0,
        explicitPeerUuids: officialPeers.size > 0 ? officialPeers : null,
        packPriority: officialSameEdPriority,
        sourceAliasMap,
      });
      if (hit.matched) {
        officialMatch = buildMatchCandidate(hit.candidate, hit.tier, hit.canReuseMechanics, hit.canReuseVisuals, pool);
      }
    }

    /** @type {CorrespondenceMatchCandidate | null} */
    let officialVisualMatch = null;
    if (reuseLocalVisuals) {
      const visIndex = documentName === "Actor" ? pool.officialIndex : pool.officialVisualIndex;
      if (visIndex) {
        const hit = matchSnapshotToFoundryIndex(snapDesc, visIndex, {
          allowVisualSibling: true,
          requireConcreteEdition: false,
          explicitPeerUuids: officialPeers.size > 0 ? officialPeers : null,
          packPriority: officialVisualPriority,
          sourceAliasMap,
        });
        if (hit.matched) {
          officialVisualMatch = buildMatchCandidate(hit.candidate, hit.tier, hit.canReuseMechanics, hit.canReuseVisuals, pool);
        }
      }
    }

    /** @type {CorrespondenceMatchCandidate | null} */
    let hotPackMatch = null;
    if (
      pool.hotPackIndex
      && (allowHotPackMechanics || (allowOfficialMechanics && hotPeers.size > 0) || (reuseLocalVisuals && documentName === "Actor"))
    ) {
      const hit = matchSnapshotToFoundryIndex(snapDesc, pool.hotPackIndex, {
        allowVisualSibling: false,
        requireConcreteEdition: false,
        explicitPeerUuids: hotPeers.size > 0 ? hotPeers : null,
        packPriority: hotPackPriority,
        sourceAliasMap,
      });
      if (hit.matched && (allowHotPackMechanics || hit.tier === "explicit" || (reuseLocalVisuals && documentName === "Actor"))) {
        hotPackMatch = buildMatchCandidate(hit.candidate, hit.tier, hit.canReuseMechanics, hit.canReuseVisuals, pool);
      }
    }

    /** @type {CorrespondenceMatchCandidate | null} */
    let hotPackVisualMatch = null;
    if (reuseLocalVisuals) {
      const visIndex = documentName === "Actor" ? pool.hotPackIndex : pool.hotPackVisualIndex;
      if (visIndex) {
        const hit = matchSnapshotToFoundryIndex(snapDesc, visIndex, {
          allowVisualSibling: true,
          requireConcreteEdition: false,
          explicitPeerUuids: hotPeers.size > 0 ? hotPeers : null,
          packPriority: hotPackPriority,
          sourceAliasMap,
        });
        if (hit.matched) {
          hotPackVisualMatch = buildMatchCandidate(hit.candidate, hit.tier, hit.canReuseMechanics, hit.canReuseVisuals, pool);
        }
      }
    }

    return {
      officialMatch,
      officialVisualMatch,
      hotPackMatch,
      hotPackVisualMatch,
      coldVaultMatch,
      existingWorldUuid,
      explicitPeerUuids,
      externalAutomation: null,
      hotPackRejectedReason: null,
    };
  }

  /**
   * Load either a lightweight visual stub directly from the index row (when `fullDocumentRequired` is `false`
   * and `row.img` is already specific) or the full document via `pack.getDocument(id)`.
   * @param {CorrespondenceMatchCandidate} candidate
   * @param {{ fullDocumentRequired: boolean }} options
   * @returns {Promise<SrdSpellLike | null>}
   */
  async function loadCandidateDocument(candidate, { fullDocumentRequired }) {
    const rawImg = candidate.descriptor.raw?.img;
    if (!fullDocumentRequired && typeof rawImg === "string" && !isGenericSystemSvgIcon(rawImg)) {
      return {
        _id: candidate.id,
        uuid: candidate.uuid,
        name: candidate.descriptor.englishName ?? candidate.descriptor.raw?.name ?? "",
        img: rawImg,
      };
    }

    const rawPacks = collectionValues(/** @type {unknown} */ (getPacks()));
    const pack = rawPacks
      .map(entry => /** @type {FoundryPackLike | null | undefined} */ (entry))
      .find(entry => entry?.collection === candidate.packId);
    if (pack && typeof pack.getDocument === "function" && candidate.id) {
      const doc = await pack.getDocument(candidate.id);
      if (doc) {
        return doc.uuid ? doc : { ...doc, uuid: candidate.uuid };
      }
    }

    if (!fullDocumentRequired && typeof rawImg === "string" && rawImg.trim()) {
      return {
        _id: candidate.id,
        uuid: candidate.uuid,
        name: candidate.descriptor.englishName ?? candidate.descriptor.raw?.name ?? "",
        img: rawImg,
      };
    }

    return null;
  }

  /**
   * Resolve a referenced dependency Item (`spell`, `feat`, `classFeature`, `subclassFeature`)
   * from cached official or hot-pack correspondence indexes using P2 -> P3 rules.
   * @param {SnapshotDependencyQuery} query
   * @param {{
   *   expectedType?: string | null,
   *   allowOfficialMechanics?: boolean,
   *   allowHotPackMechanics?: boolean,
   *   sourceAliasMap?: ReadonlySourceAliasLookup,
   * }} [options]
   * @returns {Promise<CorrespondenceMatchCandidate | null>}
   */
  async function resolveDependencyTarget(query, options = {}) {
    const {
      expectedType = null,
      allowOfficialMechanics = true,
      allowHotPackMechanics = false,
      sourceAliasMap = defaultSourceAliasMap,
    } = options;

    if (!allowOfficialMechanics && !allowHotPackMechanics) return null;
    const pool = await getDocumentEntryPool("Item", sourceAliasMap);
    const snapDesc = describeSnapshotEntry(query, { sourceAliasMap });
    const rulesEdition = snapDesc.rulesEdition;

    /**
     * @param {CorrespondenceMatchCandidate | null} cand
     * @returns {CorrespondenceMatchCandidate | null}
     */
    const checkExpectedType = cand => {
      if (!cand) return null;
      if (expectedType) {
        const rawType = typeof cand.descriptor.raw?.type === "string" ? cand.descriptor.raw.type.trim() : "";
        if (rawType && rawType !== expectedType) return null;
      }
      return cand;
    };

    if (allowOfficialMechanics && pool.officialIndex && (rulesEdition === "2014" || rulesEdition === "2024")) {
      const packPriority = computeOfficialPackPriority(pool, query.prop, rulesEdition);
      const hit = matchSnapshotToFoundryIndex(snapDesc, pool.officialIndex, {
        allowVisualSibling: false,
        requireConcreteEdition: true,
        packPriority,
        sourceAliasMap,
      });
      if (hit.matched && hit.canReuseMechanics) {
        const cand = checkExpectedType(
          buildMatchCandidate(hit.candidate, hit.tier, hit.canReuseMechanics, hit.canReuseVisuals, pool),
        );
        if (cand) return cand;
      }
    }

    if (allowHotPackMechanics && pool.hotPackIndex) {
      const hotPriority = computeHotPackPriority(pool, snapDesc.sourceCodes);
      const hit = matchSnapshotToFoundryIndex(snapDesc, pool.hotPackIndex, {
        allowVisualSibling: false,
        requireConcreteEdition: false,
        packPriority: hotPriority,
        sourceAliasMap,
      });
      if (hit.matched && hit.canReuseMechanics) {
        const cand = checkExpectedType(
          buildMatchCandidate(hit.candidate, hit.tier, hit.canReuseMechanics, hit.canReuseVisuals, pool),
        );
        if (cand) {
          if (
            (rulesEdition === "2014" || rulesEdition === "2024")
            && cand.rulesEdition === "unknown"
            && cand.tier !== "strict-identity"
          ) {
            return null;
          }
          return cand;
        }
      }
    }

    return null;
  }

  /**
   * Resolve visual icons in a single O(N) pass across cached `DocumentEntryPool` indexes
   * for virtual search registration (`Slow Insert` / `Quick Insert` / `Truesight`) without fetching full documents
   * and without scanning Cold Fish shards.
   * @param {{
   *   spells?: readonly SpellIndexEntry[],
   *   monsters?: readonly MonsterIndexEntry[],
   *   generics?: readonly GenericEntityIndexEntry[],
   *   snapshotId: string | null,
   *   storePath: string,
   *   allowOfficialVisuals?: boolean,
   *   reuseLocalVisuals?: boolean,
   * }} params
   * @returns {Promise<Map<string, string>>}
   */
  async function resolveBatchVisuals({
    spells = [],
    monsters = [],
    generics = [],
    snapshotId,
    storePath,
    reuseLocalVisuals = true,
    allowOfficialVisuals = reuseLocalVisuals,
  }) {
    /** @type {Map<string, string>} */
    const out = new Map();
    if (!reuseLocalVisuals && !allowOfficialVisuals) return out;
    if (spells.length === 0 && monsters.length === 0 && generics.length === 0) return out;

    const [sourceAliasMap, thumbMap] = await Promise.all([
      getSnapshotSourceAliasMap(storePath, snapshotId),
      reuseLocalVisuals ? getThumbLookupMap() : Promise.resolve(new Map()),
    ]);

    const hasItems = spells.length > 0 || generics.some(e => getEntityDocumentName(e.prop) === "Item");
    const hasActors = monsters.length > 0;
    const hasTables = generics.some(e => e.prop === "table");

    const [itemPool, actorPool, tablePool] = await Promise.all([
      hasItems ? getDocumentEntryPool("Item", sourceAliasMap) : Promise.resolve(null),
      hasActors ? getDocumentEntryPool("Actor", sourceAliasMap) : Promise.resolve(null),
      hasTables ? getDocumentEntryPool("RollTable", sourceAliasMap) : Promise.resolve(null),
    ]);

    /** @type {Array<{ entryKey: string, prop: EntityType }>} */
    const seedEntries = [
      ...spells.map(s => ({ entryKey: s.key, prop: /** @type {EntityType} */ ("spell") })),
      ...monsters.map(m => ({ entryKey: m.key, prop: /** @type {EntityType} */ ("monster") })),
      ...generics.map(g => ({ entryKey: g.key, prop: g.prop })),
    ];
    const batchExplicitPeers = resolveTruesightPeersBatch(seedEntries);

    /**
     * Match a single `SnapshotEntryDescriptor` against `pool` and store any non-generic icon into `out`.
     * @param {string} key
     * @param {SnapshotEntryDescriptor} snapDesc
     * @param {DocumentEntryPool | null} pool
     */
    const matchOne = (key, snapDesc, pool) => {
      if (!pool) return;
      const explicitPeerUuids = batchExplicitPeers.get(key) ?? null;

      if (allowOfficialVisuals && pool.officialVisualIndex) {
        const hit = matchSnapshotToFoundryIndex(snapDesc, pool.officialVisualIndex, {
          allowVisualSibling: true,
          requireConcreteEdition: false,
          explicitPeerUuids,
          packPriority: pool.officialPackIds,
          sourceAliasMap,
        });
        const img = hit.matched ? hit.candidate.raw?.img : undefined;
        if (typeof img === "string" && !isGenericSystemSvgIcon(img)) {
          out.set(key, img.trim());
          return;
        }
      }

      if (reuseLocalVisuals && pool.hotPackVisualIndex) {
        const hit = matchSnapshotToFoundryIndex(snapDesc, pool.hotPackVisualIndex, {
          allowVisualSibling: true,
          requireConcreteEdition: false,
          explicitPeerUuids,
          packPriority: computeHotPackPriority(pool, snapDesc.sourceCodes),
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

    if (itemPool && (itemPool.officialVisualIndex || itemPool.hotPackVisualIndex)) {
      for (const entry of spells) {
        matchOne(entry.key, describeSnapshotEntry(entry, { sourceAliasMap }), itemPool);
      }
      for (const entry of generics) {
        if (getEntityDocumentName(entry.prop) !== "Item") continue;
        matchOne(
          entry.key,
          describeSnapshotEntry(entry.prop ? entry : { ...entry, prop: "item" }, { sourceAliasMap }),
          itemPool,
        );
      }
    }

    if (actorPool && (actorPool.officialVisualIndex || actorPool.hotPackVisualIndex)) {
      for (const entry of monsters) {
        matchOne(entry.key, describeSnapshotEntry(entry, { sourceAliasMap }), actorPool);
      }
    }

    if (tablePool && (tablePool.officialVisualIndex || tablePool.hotPackVisualIndex)) {
      for (const entry of generics) {
        if (entry.prop !== "table") continue;
        matchOne(entry.key, describeSnapshotEntry(entry, { sourceAliasMap }), tablePool);
      }
    }

    return out;
  }

  /**
   * Fetch an official compendium document matching `entityType`, strict `rulesEdition`, and `englishName`.
   * Kept for explicit official-doc callers while delegating to the unified pool.
   * @param {EntityType} entityType
   * @param {RulesEdition} rulesEdition
   * @param {string | null} rawEnglishName
   * @param {{ expectedType?: string | null, classIdentifier?: string | null, source?: string | null }} [options]
   * @returns {Promise<SrdSpellLike | null>}
   */
  async function findOfficialEntityDocument(entityType, rulesEdition, rawEnglishName, options = {}) {
    if (!rawEnglishName || !rawEnglishName.trim() || rulesEdition === "unknown") {
      return null;
    }
    const documentName = getEntityDocumentName(entityType);
    if (documentName === "JournalEntry") return null;
    const cand = await resolveDependencyTarget(
      {
        prop: entityType,
        englishName: rawEnglishName,
        rulesEdition,
        ...(options.source ? { source: options.source } : {}),
        ...(options.classIdentifier ? { classIdentifier: options.classIdentifier } : {}),
      },
      {
        expectedType: options.expectedType,
        allowOfficialMechanics: true,
        allowHotPackMechanics: false,
      },
    );
    if (!cand) return null;
    return loadCandidateDocument(cand, { fullDocumentRequired: true });
  }

  /**
   * Deterministically claim or match a persisted World Document back to an entry in the active snapshot.
   * @param {unknown} worldDoc
   * @param {WorldDocumentSnapshotMatchOptions} [options]
   * @returns {Promise<WorldDocumentSnapshotMatchResult>}
   */
  async function matchWorldDocumentToSnapshot(worldDoc, options = {}) {
    const ctx = await resolveActiveSnapshotContext();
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
    if (foundryDescriptor.prop) candidateProps.add(foundryDescriptor.prop);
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

    /** @type {Set<string>} */
    const explicitKeys = new Set();
    if (options.explicitSnapshotKeys) {
      for (const k of options.explicitSnapshotKeys) {
        if (typeof k === "string" && k.trim()) explicitKeys.add(k.trim());
      }
    }
    if (foundryDescriptor.uuid) {
      const peersMap = collectTruesightPeersBatchInternal(
        [{ key: foundryDescriptor.uuid, seeds: [foundryDescriptor.uuid] }],
        { includeVirtual: true },
      );
      const peers = peersMap.get(foundryDescriptor.uuid);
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

  return {
    invalidateCache,
    getThumbLookupMap,
    findExistingWorldDocument,
    resolveTruesightPeers,
    resolveTruesightPeersBatch,
    getSnapshotSourceAliasMap,
    getSnapshotIndexLookup,
    getSnapshotDescriptorsForProp,
    getSnapshotCorrespondencePool,
    getDocumentEntryPool,
    resolveSnapshotCorrespondence,
    loadCandidateDocument,
    resolveDependencyTarget,
    resolveBatchVisuals,
    findOfficialEntityDocument,
    matchWorldDocumentToSnapshot,
  };
}
