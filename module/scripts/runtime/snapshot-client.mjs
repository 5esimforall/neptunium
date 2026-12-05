// @ts-check

import { collectGenericIndexEvidence } from "../domain/virtual-index-evidence.mjs";

import { sourceSpellLevel, sourceMonsterCr, sourceMonsterSize, sourceMaterialFacts } from "../domain/source-facts.mjs";

import { parseAuditCsv } from "../domain/builder/audit-csv.mjs";
import { ALL_ENTITY_TYPES, mapWithConcurrency } from "../domain/identity.mjs";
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
 * are ever transferred to the Foundry client; all 19 entity types share a single bounded LRU shard cache.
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
  /** @type {Map<string, unknown[]>} */
  const indexCache = new Map();
  const shardCache = /** @type {import('../../../types/shared/bifrost.d.ts').LruShardCache<Record<string, unknown>>} */ (
    createLruShardCache(resolvedShardOptions)
  );
  /** @type {Map<string, SourceCatalogEntry[]>} */
  const sourceCatalogCache = new Map();
  /** @type {Map<string, Promise<unknown>>} */
  const inflight = new Map();

  /**
   * Validate store base path and snapshot ID once at entry boundaries.
   * @param {string} storePath
   * @param {string} snapshotId
   * @returns {string}
   */
  function validateStoreAndSnapshot(storePath, snapshotId) {
    const base = normalizeStoreBasePath(storePath);
    if (!isValidSnapshotId(snapshotId)) {
      throw new Error(`Invalid snapshot ID "${snapshotId}".`);
    }
    return base;
  }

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
    const base = validateStoreAndSnapshot(storePath, snapshotId);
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
   * Old v1 writers stored an unmarked 0 or M for two different facts. The raw
   * side in the same immutable snapshot is authoritative; never rewrite it.
   * @param {string} base @param {string} id @param {EntityType} prop
   * @param {Record<string, any>[]} rows
   */
  async function recoverLegacyFacts(base, id, prop, rows) {
    const ambiguous = rows.filter(row => prop === "spell" ? (row.level === 0 && !row.levelUnknown) || row.materialCost === 0 || row.materialConsumed === false
      : prop === "monster" ? row.size === "M" || row.cr === "" : prop === "race" && row.speciesType?.value === "humanoid");
    if (!ambiguous.length || (await fetchManifest(base, id).catch(() => null))?.indexFactsVersion === 1) return;
    /** @type {Map<string, typeof rows>} */
    const buckets = new Map();
    for (const row of ambiguous) {
      if (!buckets.has(row.bucket)) buckets.set(row.bucket, []);
      buckets.get(row.bucket)?.push(row);
    }
    await mapWithConcurrency([...buckets], 3, async ([bucket, group]) => {
      const shard = await fetchShard(base, id, prop, bucket).catch(() => null);
      for (const row of group) {
        const record = /** @type {SpellShardRecord | MonsterShardRecord | undefined} */ (shard?.[row.key]);
        const raw = record?.english ?? record?.chinese;
        if (prop === "spell") {
          if (row.level === 0 && !row.levelUnknown) row.level = sourceSpellLevel({ level: raw?.level });
          if (row.materialCost === 0 || row.materialConsumed === false) {
            const facts = sourceMaterialFacts(/** @type {{m?: unknown}|undefined} */ (raw?.components)?.m);
            if (row.materialCost === 0) delete row.materialCost;
            if (row.materialConsumed === false) delete row.materialConsumed;
            Object.assign(row, facts);
          }
        } else if (prop === "race") {
          delete row.speciesType;
          if (raw) Object.assign(row, collectGenericIndexEvidence(/** @type {GenericEntityIndexEntry} */ (row), raw));
        } else {
          if (row.size === "M") row.size = sourceMonsterSize(raw?.size);
          if (!row.cr) Object.assign(row, sourceMonsterCr(raw?.cr));
        }
      }
    });
  }

  /**
   * Shared index fetcher across all 19 `EntityType`s (`[]` on HTTP 404).
   * @param {string} storePath
   * @param {string} snapshotId
   * @param {EntityType} entityType
   * @param {string} errorLabel
   * @returns {Promise<unknown[]>}
   */
  async function fetchIndexByEntityType(storePath, snapshotId, entityType, errorLabel) {
    const base = validateStoreAndSnapshot(storePath, snapshotId);
    const cacheKey = `${base}|${snapshotId}|${entityType}`;
    const cached = indexCache.get(cacheKey);
    if (cached) return cached;

    const res = await getJson(`${base}/${snapshotId}/index/${entityType}.json`, { cache: "default" });
    if (!res.ok) {
      if (res.status === 404 && !manifestCache.get(`${base}|${snapshotId}`)?.entityTypes.includes(entityType)) {
        indexCache.set(cacheKey, []);
        return [];
      }
      throw new Error(res.error);
    }
    if (!Array.isArray(res.data)) {
      throw new Error(`${errorLabel} for "${snapshotId}" must be a JSON array.`);
    }
    const entries = /** @type {unknown[]} */ (res.data);
    await recoverLegacyFacts(base, snapshotId, entityType, /** @type {Record<string, any>[]} */ (entries));
    indexCache.set(cacheKey, entries);
    return entries;
  }

  /**
   * Shared shard bucket fetcher across all 19 `EntityType`s backed by the single LRU shard cache.
   * @param {string} storePath
   * @param {string} snapshotId
   * @param {EntityType} entityType
   * @param {string} key
   * @param {string} bucket
   * @returns {Promise<unknown | null>}
   */
  async function fetchRecordByEntityType(storePath, snapshotId, entityType, key, bucket) {
    const base = validateStoreAndSnapshot(storePath, snapshotId);
    return (await fetchShard(base, snapshotId, entityType, bucket))[key] ?? null;
  }

  /** @param {string} base @param {string} snapshotId @param {EntityType} entityType @param {string} bucket */
  async function fetchShard(base, snapshotId, entityType, bucket) {
    if (!BUCKET_RE.test(bucket)) {
      throw new Error(`Invalid shard bucket "${bucket}".`);
    }
    const shardKey = `${base}|${snapshotId}|${entityType}|${bucket}`;
    let shardMap = shardCache.get(shardKey);
    if (!shardMap) {
      const res = await getJson(`${base}/${snapshotId}/shards/${entityType}/${bucket}.json`, { cache: "default" });
      if (!res.ok) {
        throw new Error(res.error);
      }
      if (!res.data || typeof res.data !== "object" || Array.isArray(res.data)) {
        throw new Error(`Invalid shard object at "${base}/${snapshotId}/shards/${entityType}/${bucket}.json".`);
      }
      shardMap = /** @type {Record<string, unknown>} */ (res.data);
      shardCache.set(shardKey, shardMap, estimatePayloadBytes(shardMap));
    }
    return shardMap;
  }

  /**
   * Fetch lightweight spell index (`index/spell.json`) for a snapshot (cached).
   * Returns `[]` cleanly when a monster-only or partial snapshot returns HTTP 404.
   * @param {string} storePath
   * @param {string} snapshotId
   * @returns {Promise<SpellIndexEntry[]>}
   */
  async function fetchSpellIndex(storePath, snapshotId) {
    return /** @type {Promise<SpellIndexEntry[]>} */ (
      fetchIndexByEntityType(storePath, snapshotId, "spell", "Spell index")
    );
  }

  /**
   * Fetch a single spell shard on demand and return the record matching `key`.
   * @param {string} storePath
   * @param {string} snapshotId
   * @param {string} key
   * @param {string} bucket
   * @returns {Promise<SpellShardRecord | null>}
   */
  async function fetchSpellRecord(storePath, snapshotId, key, bucket) {
    return /** @type {Promise<SpellShardRecord | null>} */ (
      fetchRecordByEntityType(storePath, snapshotId, "spell", key, bucket)
    );
  }

  /**
   * Fetch lightweight monster index (`index/monster.json`) for a snapshot (cached).
   * Returns `[]` cleanly when a legacy spell-only snapshot returns HTTP 404.
   * @param {string} storePath
   * @param {string} snapshotId
   * @returns {Promise<MonsterIndexEntry[]>}
   */
  async function fetchMonsterIndex(storePath, snapshotId) {
    return /** @type {Promise<MonsterIndexEntry[]>} */ (
      fetchIndexByEntityType(storePath, snapshotId, "monster", "Monster index")
    );
  }

  /**
   * Fetch a single monster shard on demand and return the record matching `key`.
   * @param {string} storePath
   * @param {string} snapshotId
   * @param {string} key
   * @param {string} bucket
   * @returns {Promise<MonsterShardRecord | null>}
   */
  async function fetchMonsterRecord(storePath, snapshotId, key, bucket) {
    return /** @type {Promise<MonsterShardRecord | null>} */ (
      fetchRecordByEntityType(storePath, snapshotId, "monster", key, bucket)
    );
  }

  /**
   * Fetch source catalog (`index/sources.json`) for a snapshot (cached).
   * Returns `[]` cleanly when a legacy snapshot without `index/sources.json` returns HTTP 404.
   * @param {string} storePath
   * @param {string} snapshotId
   * @returns {Promise<SourceCatalogEntry[]>}
   */
  async function fetchSourceCatalog(storePath, snapshotId) {
    const base = validateStoreAndSnapshot(storePath, snapshotId);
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
    if (!ALL_ENTITY_TYPES.includes(entityType)) {
      validateStoreAndSnapshot(storePath, snapshotId);
      throw new Error(`Unsupported entity type "${String(entityType)}".`);
    }
    return /** @type {Promise<GenericEntityIndexEntry[]>} */ (
      fetchIndexByEntityType(storePath, snapshotId, entityType, `Entity index "${entityType}"`)
    );
  }

  /**
   * Fetch a single entity shard on demand via shared bounded LRU cache and return the record for `key`.
   * @param {string} storePath
   * @param {string} snapshotId
   * @param {EntityType} entityType
   * @param {string} key
   * @param {string} bucket
   * @returns {Promise<GenericEntityShardRecord | null>}
   */
  async function fetchEntityRecord(storePath, snapshotId, entityType, key, bucket) {
    if (!ALL_ENTITY_TYPES.includes(entityType)) {
      validateStoreAndSnapshot(storePath, snapshotId);
      throw new Error(`Unsupported entity type "${String(entityType)}".`);
    }
    return /** @type {Promise<GenericEntityShardRecord | null>} */ (
      fetchRecordByEntityType(storePath, snapshotId, entityType, key, bucket)
    );
  }

  /**
   * Fetch and parse `audit/skipped.csv` for a snapshot. Returns `[]` on HTTP 404.
   * @param {string} storePath
   * @param {string} snapshotId
   * @returns {Promise<PairingAuditRow[]>}
   */
  async function fetchAuditCsv(storePath, snapshotId) {
    const base = validateStoreAndSnapshot(storePath, snapshotId);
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
   * Return current shared LRU shard cache telemetry across all entity categories.
   * @returns {LruCacheStats}
   */
  function getShardCacheStats() {
    return shardCache.getStats();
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
