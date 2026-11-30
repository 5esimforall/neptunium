// @ts-check

import { parseAuditCsv } from "../domain/builder/audit-csv.mjs";
import { ALL_ENTITY_TYPES } from "../domain/identity.mjs";
import { isValidSnapshotId, validateSnapshotManifest } from "../domain/snapshot-contract.mjs";
import { DEFAULT_SNAPSHOT_STORE_PATH, normalizeStoreBasePath } from "../domain/spell-index.mjs";
import { createLruShardCache } from "../shared/lru-cache.mjs";

/** @typedef {import('../../../types/fiveetools.d.ts').EntityType} EntityType */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').RegistryFetchResult} RegistryFetchResult */
/** @typedef {import('../../../types/shared/bifrost.d.ts').LruCacheOptions} LruCacheOptions */
/** @typedef {import('../../../types/shared/bifrost.d.ts').LruCacheStats} LruCacheStats */
/** @typedef {import('../../../types/snapshot.d.ts').GenericEntityIndexEntry} GenericEntityIndexEntry */
/** @typedef {import('../../../types/snapshot.d.ts').GenericEntityShardRecord} GenericEntityShardRecord */
/** @typedef {import('../../../types/snapshot.d.ts').MonsterIndexEntry} MonsterIndexEntry */
/** @typedef {import('../../../types/snapshot.d.ts').MonsterShardRecord} MonsterShardRecord */
/** @typedef {import('../../../types/snapshot.d.ts').PairingAuditRow} PairingAuditRow */
/** @typedef {import('../../../types/snapshot.d.ts').SnapshotManifest} SnapshotManifest */
/** @typedef {import('../../../types/snapshot.d.ts').SnapshotStoreRegistry} SnapshotStoreRegistry */
/** @typedef {import('../../../types/snapshot.d.ts').SourceCatalogEntry} SourceCatalogEntry */
/** @typedef {import('../../../types/snapshot.d.ts').SpellIndexEntry} SpellIndexEntry */
/** @typedef {import('../../../types/snapshot.d.ts').SpellShardRecord} SpellShardRecord */

const BUCKET_RE = /^[0-9a-f]{2}$/;
const DEFAULT_SHARD_CACHE_MAX_ENTRIES = 64;
const DEFAULT_SHARD_CACHE_MAX_BYTES = 16 * 1024 * 1024;
const DEFAULT_SHARD_CACHE_IDLE_TTL_MS = 10 * 60_000;
const UTF8_ENCODER = new TextEncoder();

/**
 * Estimate UTF-8 byte footprint of a JSON payload without requiring `Response.text()`.
 * @param {unknown} payload
 * @returns {number}
 */
function estimatePayloadBytes(payload) {
  try {
    return UTF8_ENCODER.encode(JSON.stringify(payload)).byteLength;
  } catch {
    return 1024;
  }
}

/**
 * Resolve a relative Foundry Data URL respecting any server route prefix when available.
 * @param {string} relPath
 * @returns {string}
 */
function resolveDataUrl(relPath) {
  const cleaned = relPath.replace(/^\/+/, "");
  if (typeof foundry !== "undefined" && typeof foundry?.utils?.getRoute === "function") {
    return foundry.utils.getRoute(cleaned);
  }
  return `/${cleaned}`;
}

/**
 * Create a lazy, cached HTTP client for immutable local snapshot JSON artifacts.
 * Only `registry.json`, active `manifest.json`, lightweight indexes, and requested shard buckets
 * are ever transferred to the Foundry client; shard maps use bounded LRU caches.
 * @param {{ fetchImpl?: typeof fetch, shardCacheOptions?: Partial<LruCacheOptions> }} [options]
 */
export function createSnapshotClient({ fetchImpl = globalThis.fetch, shardCacheOptions = {} } = {}) {
  const resolvedShardOptions = {
    maxEntries: shardCacheOptions.maxEntries ?? DEFAULT_SHARD_CACHE_MAX_ENTRIES,
    maxBytes: shardCacheOptions.maxBytes ?? DEFAULT_SHARD_CACHE_MAX_BYTES,
    idleTtlMs: shardCacheOptions.idleTtlMs ?? DEFAULT_SHARD_CACHE_IDLE_TTL_MS,
    ...(typeof shardCacheOptions.now === "function" ? { now: shardCacheOptions.now } : {}),
  };

  /** @type {Map<string, SnapshotManifest>} */
  const manifestCache = new Map();
  /** @type {Map<string, SpellIndexEntry[]>} */
  const indexCache = new Map();
  const shardCache = /** @type {import('../../../types/shared/bifrost.d.ts').LruShardCache<Record<string, SpellShardRecord>>} */ (
    createLruShardCache(resolvedShardOptions)
  );
  /** @type {Map<string, MonsterIndexEntry[]>} */
  const monsterIndexCache = new Map();
  const monsterShardCache = /** @type {import('../../../types/shared/bifrost.d.ts').LruShardCache<Record<string, MonsterShardRecord>>} */ (
    createLruShardCache(resolvedShardOptions)
  );
  /** @type {Map<string, SourceCatalogEntry[]>} */
  const sourceCatalogCache = new Map();
  /** @type {Map<string, GenericEntityIndexEntry[]>} */
  const entityIndexCache = new Map();
  const entityShardCache = /** @type {import('../../../types/shared/bifrost.d.ts').LruShardCache<Record<string, GenericEntityShardRecord>>} */ (
    createLruShardCache(resolvedShardOptions)
  );
  /** @type {Map<string, Promise<unknown>>} */
  const inflight = new Map();

  /**
   * Fetch and decode a snapshot resource once (deduplicating concurrent identical requests).
   * @template T
   * @param {string} relPath
   * @param {"json" | "text"} mode
   * @param {RequestInit} [init]
   * @returns {Promise<{ ok: true, data: T } | { ok: false, status: number, error: string }>}
   */
  async function getResource(relPath, mode, init = {}) {
    if (typeof fetchImpl !== "function") {
      return { ok: false, status: 0, error: "Fetch API is unavailable in this environment." };
    }
    const url = resolveDataUrl(relPath);
    const cacheKey = `${mode}|${init.cache ?? "default"}|${url}`;
    let pending = inflight.get(cacheKey);
    if (!pending) {
      pending = (async () => {
        try {
          const response = await fetchImpl(url, init);
          if (!response.ok) {
            return {
              ok: false,
              status: response.status,
              error: `HTTP ${response.status} loading ${url}`,
            };
          }
          const data = mode === "text" ? await response.text() : await response.json();
          return { ok: true, data };
        } catch (error) {
          return {
            ok: false,
            status: 0,
            error: error instanceof Error ? error.message : String(error),
          };
        } finally {
          inflight.delete(cacheKey);
        }
      })();
      inflight.set(cacheKey, pending);
    }
    return /** @type {Promise<{ ok: true, data: T } | { ok: false, status: number, error: string }>} */ (pending);
  }

  /**
   * Fetch and parse JSON once (with optional de-duplication for concurrent identical reads).
   * @param {string} relPath
   * @param {RequestInit} [init]
   * @returns {Promise<{ ok: true, data: unknown } | { ok: false, status: number, error: string }>}
   */
  async function getJson(relPath, init = {}) {
    return getResource(relPath, "json", init);
  }

  /**
   * Wipe all in-memory snapshot caches (invoked after snapshot switch or store path change).
   */
  function clearCache() {
    manifestCache.clear();
    indexCache.clear();
    shardCache.clear();
    monsterIndexCache.clear();
    monsterShardCache.clear();
    entityIndexCache.clear();
    entityShardCache.clear();
    sourceCatalogCache.clear();
    inflight.clear();
  }

  /**
   * Fetch uncached `registry.json` from the snapshot store so newly created snapshots are visible immediately.
   * @param {string} [storePath]
   * @returns {Promise<RegistryFetchResult>}
   */
  async function fetchRegistry(storePath = DEFAULT_SNAPSHOT_STORE_PATH) {
    let base;
    try {
      base = normalizeStoreBasePath(storePath);
    } catch (error) {
      return {
        ok: false,
        storePath: String(storePath ?? ""),
        registry: null,
        error: error instanceof Error ? error.message : String(error),
      };
    }

    const res = await getJson(`${base}/registry.json`, { cache: "no-store" });
    if (!res.ok) {
      return {
        ok: false,
        storePath: base,
        registry: null,
        notFound: res.status === 404,
        error: res.error,
      };
    }

    const raw = res.data;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return {
        ok: false,
        storePath: base,
        registry: null,
        error: "Invalid snapshot registry JSON payload.",
      };
    }
    const reg = /** @type {SnapshotStoreRegistry} */ (raw);
    if (reg.schemaVersion !== 1 || !Array.isArray(reg.snapshots)) {
      return {
        ok: false,
        storePath: base,
        registry: null,
        error: "Snapshot registry schemaVersion or snapshots list is invalid.",
      };
    }
    return {
      ok: true,
      storePath: base,
      registry: reg,
    };
  }

  /**
   * Fetch and validate `manifest.json` for a specific immutable snapshot (cached).
   * @param {string} storePath
   * @param {string} snapshotId
   * @returns {Promise<SnapshotManifest>}
   */
  async function fetchManifest(storePath, snapshotId) {
    const base = normalizeStoreBasePath(storePath);
    if (!isValidSnapshotId(snapshotId)) {
      throw new Error(`Invalid snapshot ID "${snapshotId}".`);
    }
    const cacheKey = `${base}|${snapshotId}`;
    const cached = manifestCache.get(cacheKey);
    if (cached) return cached;

    const res = await getJson(`${base}/${snapshotId}/manifest.json`, { cache: "no-store" });
    if (!res.ok) {
      throw new Error(res.error);
    }
    const validation = validateSnapshotManifest(res.data);
    if (!validation.ok) {
      throw new Error(`Invalid manifest for "${snapshotId}": ${validation.errors.join("; ")}`);
    }
    const manifest = /** @type {SnapshotManifest} */ (res.data);
    manifestCache.set(cacheKey, manifest);
    return manifest;
  }

  /**
   * Fetch lightweight spell index (`index/spell.json`) for a snapshot (cached).
   * Returns `[]` cleanly when a monster-only or partial snapshot returns HTTP 404.
   * @param {string} storePath
   * @param {string} snapshotId
   * @returns {Promise<SpellIndexEntry[]>}
   */
  async function fetchSpellIndex(storePath, snapshotId) {
    const base = normalizeStoreBasePath(storePath);
    if (!isValidSnapshotId(snapshotId)) {
      throw new Error(`Invalid snapshot ID "${snapshotId}".`);
    }
    const cacheKey = `${base}|${snapshotId}`;
    const cached = indexCache.get(cacheKey);
    if (cached) return cached;

    const res = await getJson(`${base}/${snapshotId}/index/spell.json`, { cache: "default" });
    if (!res.ok) {
      if (res.status === 404) {
        indexCache.set(cacheKey, []);
        return [];
      }
      throw new Error(res.error);
    }
    if (!Array.isArray(res.data)) {
      throw new Error(`Spell index for "${snapshotId}" must be a JSON array.`);
    }
    const entries = /** @type {SpellIndexEntry[]} */ (res.data);
    indexCache.set(cacheKey, entries);
    return entries;
  }

  /**
   * Fetch a single 256-bucket spell shard on demand and return the record matching `key`.
   * @param {string} storePath
   * @param {string} snapshotId
   * @param {string} key
   * @param {string} bucket
   * @returns {Promise<SpellShardRecord | null>}
   */
  async function fetchSpellRecord(storePath, snapshotId, key, bucket) {
    const base = normalizeStoreBasePath(storePath);
    if (!isValidSnapshotId(snapshotId)) {
      throw new Error(`Invalid snapshot ID "${snapshotId}".`);
    }
    if (!BUCKET_RE.test(bucket)) {
      throw new Error(`Invalid shard bucket "${bucket}".`);
    }
    const shardKey = `${base}|${snapshotId}|${bucket}`;
    let shardMap = shardCache.get(shardKey);
    if (!shardMap) {
      const res = await getJson(`${base}/${snapshotId}/shards/spell/${bucket}.json`, { cache: "default" });
      if (!res.ok) {
        throw new Error(res.error);
      }
      if (!res.data || typeof res.data !== "object" || Array.isArray(res.data)) {
        throw new Error(`Invalid shard object at "${base}/${snapshotId}/shards/spell/${bucket}.json".`);
      }
      shardMap = /** @type {Record<string, SpellShardRecord>} */ (res.data);
      shardCache.set(shardKey, shardMap, estimatePayloadBytes(shardMap));
    }
    return shardMap[key] ?? null;
  }

  /**
   * Fetch lightweight monster index (`index/monster.json`) for a snapshot (cached).
   * Returns `[]` cleanly when a legacy spell-only snapshot returns HTTP 404.
   * @param {string} storePath
   * @param {string} snapshotId
   * @returns {Promise<MonsterIndexEntry[]>}
   */
  async function fetchMonsterIndex(storePath, snapshotId) {
    const base = normalizeStoreBasePath(storePath);
    if (!isValidSnapshotId(snapshotId)) {
      throw new Error(`Invalid snapshot ID "${snapshotId}".`);
    }
    const cacheKey = `${base}|${snapshotId}`;
    const cached = monsterIndexCache.get(cacheKey);
    if (cached) return cached;

    const res = await getJson(`${base}/${snapshotId}/index/monster.json`, { cache: "default" });
    if (!res.ok) {
      if (res.status === 404) {
        monsterIndexCache.set(cacheKey, []);
        return [];
      }
      throw new Error(res.error);
    }
    if (!Array.isArray(res.data)) {
      throw new Error(`Monster index for "${snapshotId}" must be a JSON array.`);
    }
    const entries = /** @type {MonsterIndexEntry[]} */ (res.data);
    monsterIndexCache.set(cacheKey, entries);
    return entries;
  }

  /**
   * Fetch a single 256-bucket monster shard on demand and return the record matching `key`.
   * @param {string} storePath
   * @param {string} snapshotId
   * @param {string} key
   * @param {string} bucket
   * @returns {Promise<MonsterShardRecord | null>}
   */
  async function fetchMonsterRecord(storePath, snapshotId, key, bucket) {
    const base = normalizeStoreBasePath(storePath);
    if (!isValidSnapshotId(snapshotId)) {
      throw new Error(`Invalid snapshot ID "${snapshotId}".`);
    }
    if (!BUCKET_RE.test(bucket)) {
      throw new Error(`Invalid shard bucket "${bucket}".`);
    }
    const shardKey = `${base}|${snapshotId}|${bucket}`;
    let shardMap = monsterShardCache.get(shardKey);
    if (!shardMap) {
      const res = await getJson(`${base}/${snapshotId}/shards/monster/${bucket}.json`, { cache: "default" });
      if (!res.ok) {
        throw new Error(res.error);
      }
      if (!res.data || typeof res.data !== "object" || Array.isArray(res.data)) {
        throw new Error(`Invalid shard object at "${base}/${snapshotId}/shards/monster/${bucket}.json".`);
      }
      shardMap = /** @type {Record<string, MonsterShardRecord>} */ (res.data);
      monsterShardCache.set(shardKey, shardMap, estimatePayloadBytes(shardMap));
    }
    return shardMap[key] ?? null;
  }

  /**
   * Fetch source catalog (`index/sources.json`) for a snapshot (cached).
   * Returns `[]` cleanly when a legacy snapshot without `index/sources.json` returns HTTP 404.
   * @param {string} storePath
   * @param {string} snapshotId
   * @returns {Promise<SourceCatalogEntry[]>}
   */
  async function fetchSourceCatalog(storePath, snapshotId) {
    const base = normalizeStoreBasePath(storePath);
    if (!isValidSnapshotId(snapshotId)) {
      throw new Error(`Invalid snapshot ID "${snapshotId}".`);
    }
    const cacheKey = `${base}|${snapshotId}`;
    const cached = sourceCatalogCache.get(cacheKey);
    if (cached) return cached;

    const res = await getJson(`${base}/${snapshotId}/index/sources.json`, { cache: "default" });
    if (!res.ok) {
      if (res.status === 404) {
        sourceCatalogCache.set(cacheKey, []);
        return [];
      }
      throw new Error(res.error);
    }
    if (!Array.isArray(res.data)) {
      throw new Error(`Source catalog for "${snapshotId}" must be a JSON array.`);
    }
    const entries = /** @type {SourceCatalogEntry[]} */ (res.data);
    sourceCatalogCache.set(cacheKey, entries);
    return entries;
  }

  /**
   * Fetch lightweight entity index (`index/<entityType>.json`) for any snapshot entity category.
   * Returns `[]` cleanly when the snapshot omits that entity type (HTTP 404).
   * @param {string} storePath
   * @param {string} snapshotId
   * @param {EntityType} entityType
   * @returns {Promise<GenericEntityIndexEntry[]>}
   */
  async function fetchEntityIndex(storePath, snapshotId, entityType) {
    const base = normalizeStoreBasePath(storePath);
    if (!isValidSnapshotId(snapshotId)) {
      throw new Error(`Invalid snapshot ID "${snapshotId}".`);
    }
    if (!ALL_ENTITY_TYPES.includes(entityType)) {
      throw new Error(`Unsupported entity type "${String(entityType)}".`);
    }
    const cacheKey = `${base}|${snapshotId}|${entityType}`;
    const cached = entityIndexCache.get(cacheKey);
    if (cached) return cached;

    const res = await getJson(`${base}/${snapshotId}/index/${entityType}.json`, { cache: "default" });
    if (!res.ok) {
      if (res.status === 404) {
        entityIndexCache.set(cacheKey, []);
        return [];
      }
      throw new Error(res.error);
    }
    if (!Array.isArray(res.data)) {
      throw new Error(`Entity index "${entityType}" for "${snapshotId}" must be a JSON array.`);
    }
    const entries = /** @type {GenericEntityIndexEntry[]} */ (res.data);
    entityIndexCache.set(cacheKey, entries);
    return entries;
  }

  /**
   * Fetch a single entity shard on demand via bounded LRU cache and return the record for `key`.
   * @param {string} storePath
   * @param {string} snapshotId
   * @param {EntityType} entityType
   * @param {string} key
   * @param {string} bucket
   * @returns {Promise<GenericEntityShardRecord | null>}
   */
  async function fetchEntityRecord(storePath, snapshotId, entityType, key, bucket) {
    const base = normalizeStoreBasePath(storePath);
    if (!isValidSnapshotId(snapshotId)) {
      throw new Error(`Invalid snapshot ID "${snapshotId}".`);
    }
    if (!ALL_ENTITY_TYPES.includes(entityType)) {
      throw new Error(`Unsupported entity type "${String(entityType)}".`);
    }
    if (!BUCKET_RE.test(bucket)) {
      throw new Error(`Invalid shard bucket "${bucket}".`);
    }
    const shardKey = `${base}|${snapshotId}|${entityType}|${bucket}`;
    let shardMap = entityShardCache.get(shardKey);
    if (!shardMap) {
      const res = await getJson(`${base}/${snapshotId}/shards/${entityType}/${bucket}.json`, { cache: "default" });
      if (!res.ok) {
        throw new Error(res.error);
      }
      if (!res.data || typeof res.data !== "object" || Array.isArray(res.data)) {
        throw new Error(`Invalid shard object at "${base}/${snapshotId}/shards/${entityType}/${bucket}.json".`);
      }
      shardMap = /** @type {Record<string, GenericEntityShardRecord>} */ (res.data);
      entityShardCache.set(shardKey, shardMap, estimatePayloadBytes(shardMap));
    }
    return shardMap[key] ?? null;
  }

  /**
   * Fetch and parse `audit/skipped.csv` for a snapshot. Returns `[]` on HTTP 404.
   * @param {string} storePath
   * @param {string} snapshotId
   * @returns {Promise<PairingAuditRow[]>}
   */
  async function fetchAuditCsv(storePath, snapshotId) {
    const base = normalizeStoreBasePath(storePath);
    if (!isValidSnapshotId(snapshotId)) {
      throw new Error(`Invalid snapshot ID "${snapshotId}".`);
    }
    const res = await getResource(`${base}/${snapshotId}/audit/skipped.csv`, "text", { cache: "no-store" });
    if (!res.ok) {
      if (res.status === 404) {
        return [];
      }
      throw new Error(res.error);
    }
    return parseAuditCsv(String(res.data ?? ""));
  }

  /**
   * Return current LRU shard cache telemetry for spell, monster, and generic entity buckets.
   * @returns {{ spell: LruCacheStats, monster: LruCacheStats, entity: LruCacheStats }}
   */
  function getShardCacheStats() {
    return {
      spell: shardCache.getStats(),
      monster: monsterShardCache.getStats(),
      entity: entityShardCache.getStats(),
    };
  }

  return {
    clearCache,
    fetchRegistry,
    fetchManifest,
    fetchSourceCatalog,
    fetchSpellIndex,
    fetchSpellRecord,
    fetchMonsterIndex,
    fetchMonsterRecord,
    fetchEntityIndex,
    fetchEntityRecord,
    fetchAuditCsv,
    getShardCacheStats,
  };
}
