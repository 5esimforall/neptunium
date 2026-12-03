// @ts-check

/** @typedef {import('../../../types/fiveetools.d.ts').EntityType} EntityType */
/** @typedef {import('../../../types/fiveetools.d.ts').GenericEntityType} GenericEntityType */
/** @typedef {import('../../../types/fiveetools.d.ts').RulesEdition} RulesEdition */
/** @typedef {import('../../../types/fiveetools.d.ts').Raw5etoolsBookMeta} Raw5etoolsBookMeta */
/** @typedef {import('../../../types/fiveetools.d.ts').Raw5etoolsSourceMeta} Raw5etoolsSourceMeta */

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

const EDITION_2024_CUTOFF = "2024-09-17";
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
 * Matches `KuroNeko-local-5etools` shard bucketing byte-for-byte.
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
 * Defaults to 256 buckets to match legacy spell/monster snapshots byte-for-byte.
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
 * Resolve rules edition (`"2014" | "2024" | "unknown"`) deterministically from metadata.
 * Never guesses from display names.
 * @param {{
 *   entry?: Record<string, unknown> | null,
 *   sourceMeta?: Raw5etoolsSourceMeta | null,
 *   bookMeta?: Raw5etoolsBookMeta | null,
 * }} [options]
 * @returns {RulesEdition}
 */
export function resolveRulesEdition({ entry = null, sourceMeta = null, bookMeta = null } = {}) {
  const entryEdition = normalizeKeyPart(entry?.edition);
  if (entryEdition === "one" || entryEdition === "2024") return "2024";
  if (entryEdition === "classic" || entryEdition === "2014") return "2014";

  if (entry?.srd52 !== undefined && entry?.srd52 !== null && entry?.srd52 !== false) {
    return "2024";
  }
  if (entry?.basicRules2024 === true) {
    return "2024";
  }

  const sourceEdition = normalizeKeyPart(sourceMeta?.edition);
  if (sourceEdition === "one" || sourceEdition === "2024") return "2024";
  if (sourceEdition === "classic" || sourceEdition === "2014") return "2014";

  const sourceNorm = normalizeKeyPart(entry?.source ?? sourceMeta?.json ?? bookMeta?.source);
  if (isKnown2024Source(sourceNorm)) {
    return "2024";
  }

  const published = typeof bookMeta?.published === "string" ? bookMeta.published.trim() : "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(published)) {
    return published >= EDITION_2024_CUTOFF ? "2024" : "2014";
  }

  return "unknown";
}

/**
 * Build a stable canonical identity key for a spell record.
 * Uses English name when known; falls back to `zh:`-prefixed Chinese name for zh-only homebrew,
 * or `<englishName>~zh:<chineseName>` when disambiguating multi-version homebrew sharing `ENG_name`.
 * @param {{
 *   source: string,
 *   englishName?: string | null,
 *   chineseName?: string | null,
 *   disambiguateWithChinese?: boolean,
 * }} params
 * @returns {string}
 */
export function buildSpellCanonicalKey({
  source,
  englishName = null,
  chineseName = null,
  disambiguateWithChinese = false,
}) {
  return buildEntityCanonicalKey("spell", {
    source,
    englishName,
    chineseName,
    disambiguateWithChinese,
  });
}

/**
 * Build a stable canonical identity key for a monster record.
 * Uses English name when known; falls back to `zh:`-prefixed Chinese name for zh-only homebrew,
 * or `<englishName>~zh:<chineseName>` when disambiguating multi-version homebrew sharing `ENG_name`.
 * @param {{
 *   source: string,
 *   englishName?: string | null,
 *   chineseName?: string | null,
 *   disambiguateWithChinese?: boolean,
 * }} params
 * @returns {string}
 */
export function buildMonsterCanonicalKey({
  source,
  englishName = null,
  chineseName = null,
  disambiguateWithChinese = false,
}) {
  return buildEntityCanonicalKey("monster", {
    source,
    englishName,
    chineseName,
    disambiguateWithChinese,
  });
}

/**
 * Build a stable canonical key `<prop>|<source>|<name>` (or `<prop>|<source>|<qualifier>|<name>`)
 * for any supported 5etools rule entity.
 * Uses English name when known; falls back to `zh:`-prefixed Chinese name for zh-only homebrew.
 * When `disambiguateWithChinese` is true and both names exist, encodes `<enNorm>~zh:<zhNorm>`
 * so distinct Chinese revisions sharing `ENG_name` retain unique, pipe-safe canonical keys.
 * @param {EntityType} prop
 * @param {{
 *   source: string,
 *   englishName?: string | null,
 *   chineseName?: string | null,
 *   qualifier?: string | null,
 *   disambiguateWithChinese?: boolean,
 * }} params
 * @returns {string}
 */
export function buildEntityCanonicalKey(
  prop,
  {
    source,
    englishName = null,
    chineseName = null,
    qualifier = null,
    disambiguateWithChinese = false,
  },
) {
  const sourceNorm = normalizeKeyPart(source);
  if (!sourceNorm) {
    throw new Error(`${prop} source is required to build a canonical key.`);
  }

  const qualifierNorm = normalizeKeyPart(qualifier);
  const enNorm = normalizeKeyPart(englishName);
  const zhNorm = normalizeKeyPart(chineseName);
  const namePart = disambiguateWithChinese && enNorm && zhNorm
    ? `${enNorm}~zh:${zhNorm}`
    : (enNorm || (zhNorm ? `zh:${zhNorm}` : ""));

  if (!namePart) {
    throw new Error(`${prop} from source "${source}" is missing both englishName and chineseName.`);
  }

  return qualifierNorm
    ? `${prop}|${sourceNorm}|${qualifierNorm}|${namePart}`
    : `${prop}|${sourceNorm}|${namePart}`;
}
