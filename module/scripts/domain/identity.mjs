// @ts-check

/** @typedef {import('../../../types/fiveetools.d.ts').EntityType} EntityType */
/** @typedef {import('../../../types/fiveetools.d.ts').GenericEntityType} GenericEntityType */
/** @typedef {import('../../../types/fiveetools.d.ts').LibraryKind} LibraryKind */
/** @typedef {import('../../../types/fiveetools.d.ts').RulesEdition} RulesEdition */
/** @typedef {import('../../../types/fiveetools.d.ts').UniCatalogSource} UniCatalogSource */
/** @typedef {import('../../../types/fiveetools.d.ts').UniMeta} UniMeta */

/** @type {readonly EntityType[]} */
export const ALL_ENTITY_TYPES = Object.freeze([
  "spell",
  "monster",
  "item",
  "feat",
  "class",
  "subclass",
  "classFeature",
  "subclassFeature",
  "race",
  "background",
  "optionalfeature",
  "action",
  "condition",
  "reward",
  "object",
  "vehicle",
  "bastion",
  "deck",
  "table",
]);

/** @type {readonly GenericEntityType[]} */
export const GENERIC_ENTITY_TYPES = Object.freeze([
  "item",
  "feat",
  "class",
  "subclass",
  "classFeature",
  "subclassFeature",
  "race",
  "background",
  "optionalfeature",
  "action",
  "condition",
  "reward",
  "object",
  "vehicle",
  "bastion",
  "deck",
  "table",
]);

/** @type {ReadonlySet<string>} */
export const KNOWN_2024_SOURCES = Object.freeze(new Set([
  "xphb",
  "xdmg",
  "xmm",
  "xsac",
  "xscreen",
  "efa",
  "frhof",
  "fraif",
  "au",
  "aud",
  "abh",
  "lfl",
  "rhw",
  "xscreenrhw",
  "nf",
  "hotb",
  "drde",
  "uthftlh",
  "hfdomm",
  "scoee",
  "hbtd",
  "bqgt",
  "wtthc",
  "ffotr",
  "cabomp",
  "bqdd",
]));

/**
 * Determine whether `rawSource` belongs to the authoritative 2024 5e source set (including `DrDe-*` chapters).
 * @param {unknown} rawSource
 * @returns {boolean}
 */
export function isKnown2024Source(rawSource) {
  const norm = normalizeKeyPart(rawSource);
  return Boolean(norm && (KNOWN_2024_SOURCES.has(norm) || norm.startsWith("drde-")));
}

const FNV1A_OFFSET_BASIS = 2166136261;
const FNV1A_PRIME = 16777619;
const UTF8_ENCODER = new TextEncoder();

/**
 * Deterministic code-point comparator (locale-independent across platforms).
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
export function compareCodePoints(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Execute async `worker` over `items` with bounded concurrency while preserving output order.
 * @template T, R
 * @param {readonly T[]} items
 * @param {number} concurrency
 * @param {(item: T, index: number) => Promise<R>} worker
 * @returns {Promise<R[]>}
 */
export async function mapWithConcurrency(items, concurrency, worker) {
  /** @type {R[]} */
  const results = new Array(items.length);
  let cursor = 0;
  const limit = Math.max(1, Math.min(concurrency, items.length || 1));

  async function next() {
    while (cursor < items.length) {
      const idx = cursor;
      cursor += 1;
      results[idx] = await worker(items[idx], idx);
    }
  }

  await Promise.all(Array.from({ length: limit }, () => next()));
  return results;
}

/**
 * Normalize an identifier component using NFC, trimming, and ASCII/Unicode lowercase.
 * @param {unknown} value
 * @returns {string}
 */
export function normalizeKeyPart(value) {
  if (typeof value !== "string") return "";
  return value.normalize("NFC").trim().toLowerCase();
}

/**
 * Compute 32-bit FNV-1a hash over UTF-8 bytes of `text`.
 * @param {string} text
 * @returns {number}
 */
export function fnv1a32(text) {
  let hash = FNV1A_OFFSET_BASIS;
  const bytes = UTF8_ENCODER.encode(text);
  for (const byte of bytes) {
    hash = Math.imul(hash ^ byte, FNV1A_PRIME);
  }
  return hash >>> 0;
}

/**
 * Choose an adaptive shard bucket count based on entity dataset size so
 * small categories avoid excessive tiny files while large categories stay fast to lazy-fetch.
 * @param {number} itemCount
 * @returns {number}
 */
export function chooseShardBucketCount(itemCount) {
  if (!Number.isFinite(itemCount) || itemCount <= 80) return 1;
  if (itemCount <= 300) return 4;
  if (itemCount <= 1000) return 8;
  if (itemCount <= 3000) return 16;
  if (itemCount <= 8000) return 32;
  return 64;
}

/**
 * Map a canonical key to one of `bucketCount` deterministic shard buckets (`00`..`ff`).
 * @param {string} key
 * @param {number} [bucketCount]
 * @returns {string}
 */
export function shardBucket(key, bucketCount = 256) {
  if (!Number.isInteger(bucketCount) || bucketCount < 1 || bucketCount > 256) {
    throw new Error(`Invalid shard bucketCount "${String(bucketCount)}". Expected an integer in 1..256.`);
  }
  const idx = bucketCount === 256 ? (fnv1a32(key) & 255) : (fnv1a32(key) % bucketCount);
  return idx.toString(16).padStart(2, "0");
}

/**
 * Map `5etools-uni` `origin` and source metadata onto Neptunium's 3-tier `LibraryKind`.
 * @param {Partial<UniMeta> | null | undefined} meta
 * @param {UniCatalogSource | null | undefined} [sourceEntry]
 * @returns {LibraryKind}
 */
export function mapUniOriginToLibrary(meta, sourceEntry = null) {
  const origin = normalizeKeyPart(meta?.origin ?? sourceEntry?.origin);
  const oursSource = typeof meta?.oursSource === "string" ? meta.oursSource.trim() : "";
  const zhSource = typeof meta?.zhSource === "string" ? meta.zhSource.trim() : "";

  if (origin === "custom" || Boolean(oursSource) || /^ours/i.test(zhSource)) {
    return "ours";
  }
  if (origin === "official" || origin === "ua" || origin === "stream") {
    return "official";
  }
  if (origin === "partnered" && normalizeKeyPart(sourceEntry?.upstreamTrack) === "official") {
    return "official";
  }
  return "third-party";
}

/**
 * Resolve rules edition (`"2014" | "2024" | "unknown"`) deterministically from `5etools-uni` metadata.
 * @param {Partial<UniMeta> | null | undefined} meta
 * @param {UniCatalogSource | null | undefined} [sourceEntry]
 * @returns {RulesEdition}
 */
export function resolveRulesEdition(meta, sourceEntry = null) {
  const rawEdition = normalizeKeyPart(meta?.edition ?? sourceEntry?.edition);
  if (rawEdition === "2024" || rawEdition === "one") return "2024";
  if (rawEdition === "2014" || rawEdition === "classic") return "2014";
  if (meta?.srd52 !== undefined && meta.srd52 !== null && meta.srd52 !== false) return "2024";
  if (meta?.basicRules2024 === true) return "2024";
  if (isKnown2024Source(meta?.source ?? sourceEntry?.id)) return "2024";
  return "unknown";
}
