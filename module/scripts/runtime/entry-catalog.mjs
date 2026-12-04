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
import { classifyCompendiumPack, normalizeLocalMechanicsReuseMode } from "../domain/source-tier.mjs";
import { isGenericSystemSvgIcon } from "../domain/srd-reuse.mjs";
import { collectionValues, findWorldNeptuniumDocument } from "./runtime-utils.mjs";

/** @typedef {import('../../../types/correspondence.d.ts').CorrespondenceBundle} CorrespondenceBundle */
/** @typedef {import('../../../types/correspondence.d.ts').CorrespondenceMatchCandidate} CorrespondenceMatchCandidate */
/** @typedef {import('../../../types/correspondence.d.ts').CorrespondenceTier} CorrespondenceTier */
/** @template [TRaw=unknown] @typedef {import('../../../types/correspondence.d.ts').FoundryCorrespondenceIndex<TRaw>} FoundryCorrespondenceIndex */
/** @template [TRaw=unknown] @typedef {import('../../../types/correspondence.d.ts').FoundryEntryDescriptor<TRaw>} FoundryEntryDescriptor */
/** @typedef {import('../../../types/correspondence.d.ts').LocalMechanicsReuseMode} LocalMechanicsReuseMode */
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
 * Store `key -> value` inside a bounded LRU-like Map, evicting oldest entries once `maxSize` is exceeded.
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
    const oldestKey = map.keys().next().value;
    if (oldestKey === undefined) break;
    map.delete(oldestKey);
  }
}

/**
 * @typedef {{
 *   pack: FoundryPackLike,
 *   classification: PackClassification,
 *   descriptors: FoundryEntryDescriptor<SrdSpellLike>[],
 *   packSourceCodes: ReadonlySet<string>,
 * }} IndexedPackEntry
 */

/**
 * Cached unified correspondence index for one Foundry `documentName` (`"Item"`, `"Actor"`, `"RollTable"`).
 * @typedef {{
 *   documentName: string,
 *   packEntries: Map<string, IndexedPackEntry>,
 *   orderedEntries: IndexedPackEntry[],
 *   orderedPackIds: string[],
 *   hasOfficialPacks: boolean,
 *   index: FoundryCorrespondenceIndex<SrdSpellLike> | null,
 *   byUuid: Map<string, { entry: IndexedPackEntry, descriptor: FoundryEntryDescriptor<SrdSpellLike> }>,
 * }} DocumentEntryPool
 */

/**
 * Create the unified Entry Collection Layer (`entry-catalog.mjs`) that centralizes:
 * - Compendium pack role classification & once-per-epoch unified correspondence indexing
 * - World document lookup across Items, Actors, RollTables, and JournalEntries
 * - Single & batched Truesight reviewed peer discovery
 * - Snapshot correspondence pools for reverse World/Pack -> Snapshot matching and dependency binding
 * @param {{
 *   snapshotClient: SnapshotClient,
 *   getPacks?: () => unknown,
 *   getItems?: () => unknown,
 *   getActors?: () => unknown,
 *   getTables?: () => unknown,
 *   getJournals?: () => unknown,
 *   getTruesightCatalog?: () => unknown,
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
    resolveActiveSnapshotContext = async () => ({ snapshotId: null, storePath: "" }),
  } = deps;

  const defaultSourceAliasMap = buildSourceAliasLookup();
  let nextAliasId = 1;
  /** @type {WeakMap<object, number>} */
  const aliasIdMap = new WeakMap([[defaultSourceAliasMap, 1]]);

  /**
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

  /**
   * Clear all or targeted correspondence caches.
   * @param {{
   *   snapshots?: boolean,
   *   packs?: boolean,
   *   packId?: string | null,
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
    } else if (typeof options.packId === "string" && options.packId.trim()) {
      const target = options.packId.trim();
      for (const key of [...packEntryCache.keys()]) {
        if (key.startsWith(`${target}::`)) {
          packEntryCache.delete(key);
        }
      }
      docPoolCache.clear();
    }
  }

  /**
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
   * Locate an existing Neptunium-owned World document matching `(prop, key)`.
   * @param {EntityType} prop
   * @param {string} key
   * @param {string | null} [preferredSnapshotId]
   * @param {{ includeHidden?: boolean }} [options]
   * @returns {{ uuid: string, id: string, document: Record<string, unknown> } | null}
   */
  function findExistingWorldDocument(prop, key, preferredSnapshotId = null, options = {}) {
    return findWorldNeptuniumDocument(getWorldCollection, prop, key, preferredSnapshotId, options);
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
      // Truesight peer resolution is optional.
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
      const doc = /** @type {{ id?: string, _id?: string, uuid?: string, flags?: { neptunium?: { prop?: string, key?: string } } }} */ (
        rawItem
      );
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
          for (const list of lists) combined.push(...list);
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
   * Extract `flags.dnd5e.sourceBooks` dictionary from a compendium pack or its owning module.
   * @param {FoundryPackLike} pack
   * @returns {Readonly<Record<string, string>> | null}
   */
  function resolvePackSourceBooks(pack) {
    const meta = /** @type {{ packageName?: string, flags?: { dnd5e?: { sourceBooks?: Record<string, string> } } } | undefined} */ (
      pack.metadata
    );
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
            const rows = [...index.values()];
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

              descriptors.push(describeFoundryEntry(normalizedRow, {
                packId: pack.collection,
                documentName: pack.documentName,
                sourceAliasMap,
                sourceBooks,
              }));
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
   * Collect pack collection IDs referenced by explicit Truesight peer UUIDs.
   * @param {ReadonlySet<string> | null} peerSet
   * @param {Map<string, unknown>} eligiblePacks
   * @returns {Set<string> | null}
   */
  function extractExplicitPackIds(peerSet, eligiblePacks) {
    if (!peerSet || peerSet.size === 0) return null;
    /** @type {Set<string>} */
    const packIds = new Set();
    for (const peerUuid of peerSet) {
      for (const packId of eligiblePacks.keys()) {
        if (peerUuid.startsWith(`Compendium.${packId}.`)) {
          packIds.add(packId);
          break;
        }
      }
    }
    return packIds.size > 0 ? packIds : null;
  }

  /**
   * Build and cache ONE unified `DocumentEntryPool` per `(documentName, aliasId, scope, packSignature)`.
   * @param {string} documentName
   * @param {ReadonlySourceAliasLookup} [sourceAliasMap]
   * @param {{ includeHotPacks?: boolean, explicitPackIds?: ReadonlySet<string> | null }} [options]
   * @returns {Promise<DocumentEntryPool>}
   */
  function getDocumentEntryPool(documentName, sourceAliasMap = defaultSourceAliasMap, options = {}) {
    const aliasId = getAliasId(sourceAliasMap);
    const includeHotPacks = options.includeHotPacks ?? true;
    const explicitPackIds = options.explicitPackIds ?? null;
    const eligiblePacks = getEligiblePacksForDocName(documentName);

    /** @type {string[]} */
    const includedPackKeys = [];
    for (const [collection, item] of eligiblePacks.entries()) {
      const role = item.classification.role;
      const isOfficial = role === "official-book" || role === "official-srd";
      if (isOfficial || includeHotPacks || explicitPackIds?.has(collection)) {
        includedPackKeys.push(collection);
      }
    }
    includedPackKeys.sort();

    const poolKey = `${documentName}::${aliasId}::${includeHotPacks ? "all" : "official"}::${includedPackKeys.join("\n")}`;
    let pending = docPoolCache.get(poolKey);
    if (!pending) {
      pending = Promise.resolve()
        .then(async () => {
          const builtEntries = await Promise.all(
            includedPackKeys.map(collection => {
              const item = eligiblePacks.get(collection);
              return item ? getOrBuildPackEntry(item.pack, item.classification, sourceAliasMap, aliasId) : Promise.resolve(null);
            }),
          );

          /** @type {Map<string, IndexedPackEntry>} */
          const packEntries = new Map();
          /** @type {IndexedPackEntry[]} */
          const orderedEntries = [];
          let hasOfficialPacks = false;

          for (const entry of builtEntries) {
            if (!entry) continue;
            packEntries.set(entry.pack.collection, entry);
            orderedEntries.push(entry);
            if (entry.classification.role === "official-book" || entry.classification.role === "official-srd") {
              hasOfficialPacks = true;
            }
          }

          orderedEntries.sort((a, b) =>
            (a.classification.priorityRank - b.classification.priorityRank)
            || a.pack.collection.localeCompare(b.pack.collection));

          const orderedPackIds = orderedEntries.map(e => e.pack.collection);
          /** @type {FoundryEntryDescriptor<SrdSpellLike>[]} */
          const descriptors = [];
          /** @type {Map<string, { entry: IndexedPackEntry, descriptor: FoundryEntryDescriptor<SrdSpellLike> }>} */
          const byUuid = new Map();

          for (const entry of orderedEntries) {
            for (const d of entry.descriptors) {
              descriptors.push(d);
              if (d.uuid && !byUuid.has(d.uuid)) {
                byUuid.set(d.uuid, { entry, descriptor: d });
              }
            }
          }

          const index = descriptors.length > 0
            ? buildFoundryCorrespondenceIndex(descriptors, { packPriority: orderedPackIds, sourceAliasMap })
            : null;

          return {
            documentName,
            packEntries,
            orderedEntries,
            orderedPackIds,
            hasOfficialPacks,
            index,
            byUuid,
          };
        });
      setBoundedMapEntry(docPoolCache, poolKey, pending, MAX_DOC_POOL_CACHE);
    }
    return pending;
  }

  /**
   * Sort packs inside a unified pool by:
   * non-conflicting edition > role (with `official-book > official-srd > hot-pack` when `allowOfficial`,
   * or `hot-pack > official` for third-party entries) > publisher-pack (300) > community-pack (400).
   * @param {DocumentEntryPool} pool
   * @param {RulesEdition} rulesEdition
   * @param {ReadonlySet<string>} snapSourceCodes
   * @param {boolean} [allowOfficial]
   * @returns {string[]}
   */
  function computeUnifiedPackPriority(pool, rulesEdition, snapSourceCodes, allowOfficial = true) {
    if (pool.orderedEntries.length <= 1) return pool.orderedPackIds;
    const concreteEd = rulesEdition === "2014" || rulesEdition === "2024";

    /**
     * @param {IndexedPackEntry} entry
     * @returns {{ mismatch: number, bucket: number, edOrder: number, rank: number, id: string }}
     */
    const rankKey = entry => {
      const role = entry.classification.role;
      const entryEd = entry.classification.officialEdition;
      const mismatch = concreteEd && entryEd && entryEd !== rulesEdition ? 1 : 0;
      let hasAffinity = false;
      for (const code of snapSourceCodes) {
        if (entry.packSourceCodes.has(code)) {
          hasAffinity = true;
          break;
        }
      }
      let bucket = 3;
      if (allowOfficial) {
        if (role === "official-book") bucket = 0;
        else if (role === "official-srd") bucket = 1;
        else bucket = hasAffinity ? 2 : 3;
      } else {
        if (role === "hot-pack") bucket = hasAffinity ? 0 : 1;
        else if (role === "official-book") bucket = 2;
        else bucket = 3;
      }
      const edOrder = concreteEd && (role === "official-book" || role === "official-srd")
        ? (entryEd === rulesEdition ? 0 : 1)
        : 0;
      return {
        mismatch,
        bucket,
        edOrder,
        rank: entry.classification.priorityRank,
        id: entry.pack.collection,
      };
    };

    return [...pool.orderedEntries]
      .sort((a, b) => {
        const ka = rankKey(a);
        const kb = rankKey(b);
        return (ka.mismatch - kb.mismatch)
          || (ka.bucket - kb.bucket)
          || (ka.edOrder - kb.edOrder)
          || (ka.rank - kb.rank)
          || ka.id.localeCompare(kb.id);
      })
      .map(e => e.pack.collection);
  }

  /**
   * @param {FoundryEntryDescriptor<SrdSpellLike>} descriptor
   * @param {CorrespondenceTier} tier
   * @param {boolean} canReuseMechanics
   * @param {DocumentEntryPool} pool
   * @returns {CorrespondenceMatchCandidate | null}
   */
  function buildMatchCandidate(descriptor, tier, canReuseMechanics, pool) {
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
      rulesEdition: descriptor.rulesEdition,
      img: rawImg,
      descriptor,
    };
  }

  /**
   * Filter `explicitPeerSet` to UUIDs present in `pool.byUuid`.
   * @param {ReadonlySet<string> | null} explicitPeerSet
   * @param {DocumentEntryPool} pool
   * @returns {Set<string> | null}
   */
  function filterPeersInPool(explicitPeerSet, pool) {
    if (!explicitPeerSet || explicitPeerSet.size === 0) return null;
    /** @type {Set<string>} */
    const peers = new Set();
    for (const uuid of explicitPeerSet) {
      if (pool.byUuid.has(uuid)) peers.add(uuid);
    }
    return peers.size > 0 ? peers : null;
  }

  /**
   * Resolve L3 local correspondence (`Truesight explicit > official-book > official-srd > hot-pack`)
   * plus world identity and Truesight explicit peer links in a single unified pool lookup.
   * @param {SnapshotEntryDescriptor} snapDesc
   * @param {{
   *   entityType: EntityType,
   *   documentName: "Item" | "Actor" | "RollTable",
   *   rulesEdition: RulesEdition,
   *   snapshotId?: string | null,
   *   sourceAliasMap?: ReadonlySourceAliasLookup,
   *   mode?: LocalMechanicsReuseMode,
   *   allowOfficial?: boolean,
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
      mode = "all",
      allowOfficial = true,
    } = options;

    const effectiveMode = normalizeLocalMechanicsReuseMode(mode);
    const existingWorldUuid = snapDesc.key
      ? (findExistingWorldDocument(entityType, snapDesc.key, snapshotId, { includeHidden: true })?.uuid ?? null)
      : null;

    const explicitPeerSet = snapDesc.key ? resolveTruesightPeers(entityType, snapDesc.key) : null;
    const explicitPeerUuids = explicitPeerSet ? [...explicitPeerSet] : [];

    if (effectiveMode === "off") {
      return {
        match: null,
        existingWorldUuid,
        explicitPeerUuids,
        externalAutomation: null,
        rejectedReason: null,
      };
    }

    const eligiblePacks = getEligiblePacksForDocName(documentName);
    const explicitPackIds = extractExplicitPackIds(explicitPeerSet, eligiblePacks);
    const includeHotPacks = effectiveMode === "all";
    const pool = await getDocumentEntryPool(documentName, sourceAliasMap, {
      includeHotPacks,
      explicitPackIds,
    });

    /** @type {CorrespondenceMatchCandidate | null} */
    let match = null;
    if (pool.index) {
      const inPoolPeers = filterPeersInPool(explicitPeerSet, pool);
      const packPriority = computeUnifiedPackPriority(pool, rulesEdition, snapDesc.sourceCodes, allowOfficial);
      const hit = matchSnapshotToFoundryIndex(snapDesc, pool.index, {
        allowVisualSibling: false,
        requireConcreteEdition: false,
        explicitPeerUuids: inPoolPeers,
        packPriority,
        sourceAliasMap,
      });
      if (hit.matched) {
        const cand = buildMatchCandidate(hit.candidate, hit.tier, hit.canReuseMechanics, pool);
        if (cand) {
          const rejectHotUnderOfficialOnly = cand.role === "hot-pack" && effectiveMode !== "all" && cand.tier !== "explicit";
          const rejectUnlinkedOfficial = !allowOfficial
            && (cand.role === "official-book" || cand.role === "official-srd")
            && cand.tier !== "explicit";
          if (!rejectHotUnderOfficialOnly && !rejectUnlinkedOfficial) {
            match = cand;
          }
        }
      }

      // Guard strict L3 ordering: an official entry matching a non-explicit hot-pack by source tag
      // must not shadow an installed official book / SRD match of the same edition.
      if (
        match
        && match.role === "hot-pack"
        && match.tier !== "explicit"
        && allowOfficial
        && pool.hasOfficialPacks
        && (rulesEdition === "2014" || rulesEdition === "2024")
      ) {
        const officialPool = await getDocumentEntryPool(documentName, sourceAliasMap, {
          includeHotPacks: false,
          explicitPackIds: null,
        });
        if (officialPool.index) {
          const officialHit = matchSnapshotToFoundryIndex(snapDesc, officialPool.index, {
            allowVisualSibling: false,
            requireConcreteEdition: true,
            explicitPeerUuids: filterPeersInPool(explicitPeerSet, officialPool),
            packPriority: computeUnifiedPackPriority(officialPool, rulesEdition, snapDesc.sourceCodes),
            sourceAliasMap,
          });
          if (officialHit.matched && officialHit.canReuseMechanics) {
            const officialCand = buildMatchCandidate(
              officialHit.candidate,
              officialHit.tier,
              officialHit.canReuseMechanics,
              officialPool,
            );
            if (officialCand) match = officialCand;
          }
        }
      }
    }

    return {
      match,
      existingWorldUuid,
      explicitPeerUuids,
      externalAutomation: null,
      rejectedReason: null,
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
   * from the unified correspondence pool.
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
    const pool = await getDocumentEntryPool("Item", sourceAliasMap, {
      includeHotPacks: allowHotPackMechanics,
    });
    if (!pool.index) return null;

    const snapDesc = describeSnapshotEntry(query, { sourceAliasMap });
    const rulesEdition = snapDesc.rulesEdition;
    if (!allowHotPackMechanics && rulesEdition !== "2014" && rulesEdition !== "2024") {
      return null;
    }

    const hit = matchSnapshotToFoundryIndex(snapDesc, pool.index, {
      allowVisualSibling: false,
      requireConcreteEdition: !allowHotPackMechanics && (rulesEdition === "2014" || rulesEdition === "2024"),
      packPriority: computeUnifiedPackPriority(pool, rulesEdition, snapDesc.sourceCodes),
      sourceAliasMap,
    });
    if (!hit.matched || !hit.canReuseMechanics) return null;

    const cand = buildMatchCandidate(hit.candidate, hit.tier, hit.canReuseMechanics, pool);
    if (!cand) return null;
    if (expectedType) {
      const rawType = typeof cand.descriptor.raw?.type === "string" ? cand.descriptor.raw.type.trim() : "";
      if (rawType && rawType !== expectedType) return null;
    }
    if ((cand.role === "official-book" || cand.role === "official-srd") && !allowOfficialMechanics) {
      return null;
    }
    if (cand.role === "hot-pack") {
      if (!allowHotPackMechanics) return null;
      if ((rulesEdition === "2014" || rulesEdition === "2024") && cand.rulesEdition === "unknown" && cand.tier !== "strict-identity") {
        return null;
      }
    }
    return cand;
  }

  /**
   * Resolve virtual search icons in one O(N) pass across the unified `DocumentEntryPool` per `documentName`
   * using strict correspondence without full-document loads.
   * @param {{
   *   spells?: readonly SpellIndexEntry[],
   *   monsters?: readonly MonsterIndexEntry[],
   *   generics?: readonly GenericEntityIndexEntry[],
   *   snapshotId: string | null,
   *   storePath: string,
   *   mode?: LocalMechanicsReuseMode,
   * }} params
   * @returns {Promise<Map<string, string>>}
   */
  async function resolveBatchVisuals({
    spells = [],
    monsters = [],
    generics = [],
    snapshotId,
    storePath,
    mode = "all",
  }) {
    /** @type {Map<string, string>} */
    const out = new Map();
    const effectiveMode = normalizeLocalMechanicsReuseMode(mode);
    if (effectiveMode === "off") return out;
    if (spells.length === 0 && monsters.length === 0 && generics.length === 0) return out;

    const sourceAliasMap = await getSnapshotSourceAliasMap(storePath, snapshotId);
    const hasItems = spells.length > 0 || generics.some(e => getEntityDocumentName(e.prop) === "Item");
    const hasActors = monsters.length > 0;
    const hasTables = generics.some(e => e.prop === "table");
    const includeHotPacks = effectiveMode === "all";

    const [itemPool, actorPool, tablePool] = await Promise.all([
      hasItems ? getDocumentEntryPool("Item", sourceAliasMap, { includeHotPacks }) : Promise.resolve(null),
      hasActors ? getDocumentEntryPool("Actor", sourceAliasMap, { includeHotPacks }) : Promise.resolve(null),
      hasTables ? getDocumentEntryPool("RollTable", sourceAliasMap, { includeHotPacks }) : Promise.resolve(null),
    ]);

    /** @type {Array<{ entryKey: string, prop: EntityType }>} */
    const seedEntries = [
      ...spells.map(s => ({ entryKey: s.key, prop: /** @type {EntityType} */ ("spell") })),
      ...monsters.map(m => ({ entryKey: m.key, prop: /** @type {EntityType} */ ("monster") })),
      ...generics.map(g => ({ entryKey: g.key, prop: g.prop })),
    ];
    const batchExplicitPeers = resolveTruesightPeersBatch(seedEntries);

    /**
     * @param {string} key
     * @param {SnapshotEntryDescriptor} snapDesc
     * @param {DocumentEntryPool | null} pool
     * @param {boolean} isOfficialEntry
     */
    const matchOne = (key, snapDesc, pool, isOfficialEntry) => {
      if (!pool?.index) return;
      const peerSet = filterPeersInPool(batchExplicitPeers.get(key) ?? null, pool);
      const hit = matchSnapshotToFoundryIndex(snapDesc, pool.index, {
        allowVisualSibling: false,
        requireConcreteEdition: false,
        explicitPeerUuids: peerSet,
        packPriority: computeUnifiedPackPriority(pool, snapDesc.rulesEdition, snapDesc.sourceCodes, isOfficialEntry),
        sourceAliasMap,
      });
      if (!hit.matched || !hit.candidate.uuid) return;
      const info = pool.byUuid.get(hit.candidate.uuid);
      const role = info?.entry.classification.role;
      if (!isOfficialEntry && (role === "official-book" || role === "official-srd") && hit.tier !== "explicit") {
        return;
      }
      if (effectiveMode !== "all" && role === "hot-pack" && hit.tier !== "explicit") {
        return;
      }
      const img = hit.candidate.raw?.img;
      if (typeof img === "string" && !isGenericSystemSvgIcon(img)) {
        out.set(key, img.trim());
      }
    };

    if (itemPool?.index) {
      for (const entry of spells) {
        matchOne(entry.key, describeSnapshotEntry(entry, { sourceAliasMap }), itemPool, entry.library === "official");
      }
      for (const entry of generics) {
        if (getEntityDocumentName(entry.prop) !== "Item") continue;
        matchOne(
          entry.key,
          describeSnapshotEntry(entry.prop ? entry : { ...entry, prop: "item" }, { sourceAliasMap }),
          itemPool,
          entry.library === "official",
        );
      }
    }

    if (actorPool?.index) {
      for (const entry of monsters) {
        matchOne(entry.key, describeSnapshotEntry(entry, { sourceAliasMap }), actorPool, entry.library === "official");
      }
    }

    if (tablePool?.index) {
      for (const entry of generics) {
        if (entry.prop !== "table") continue;
        matchOne(entry.key, describeSnapshotEntry(entry, { sourceAliasMap }), tablePool, entry.library === "official");
      }
    }

    return out;
  }

  /**
   * Fetch an official compendium document matching `entityType`, strict `rulesEdition`, and `englishName`.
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
