// @ts-check

/** @typedef {import('../../../types/fiveetools.d.ts').RulesEdition} RulesEdition */
/** @typedef {import('../../../types/fiveetools.d.ts').Raw5etoolsBookMeta} Raw5etoolsBookMeta */
/** @typedef {import('../../../types/fiveetools.d.ts').Raw5etoolsSourceMeta} Raw5etoolsSourceMeta */

export const KNOWN_2024_SOURCES = new Set([
  "xphb",
  "xdmg",
  "xmm",
  "efa",
  "frhof",
  "fraif",
  "au",
  "abh",
  "lfl",
]);

const EDITION_2024_CUTOFF = "2024-09-17";
const FNV1A_OFFSET_BASIS = 2166136261;
const FNV1A_PRIME = 16777619;
const UTF8_ENCODER = new TextEncoder();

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
 * Map a canonical key to one of 256 deterministic shard buckets (`00`..`ff`).
 * @param {string} key
 * @returns {string}
 */
export function shardBucket(key) {
  return (fnv1a32(key) & 255).toString(16).padStart(2, "0");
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
  if (KNOWN_2024_SOURCES.has(sourceNorm)) {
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
 * Uses English name when known; falls back to `zh:`-prefixed Chinese name for zh-only homebrew.
 * @param {{
 *   source: string,
 *   englishName?: string | null,
 *   chineseName?: string | null,
 * }} params
 * @returns {string}
 */
export function buildSpellCanonicalKey({ source, englishName = null, chineseName = null }) {
  return buildEntityCanonicalKey("spell", { source, englishName, chineseName });
}

/**
 * Build a stable canonical identity key for a monster record.
 * Uses English name when known; falls back to `zh:`-prefixed Chinese name for zh-only homebrew.
 * @param {{
 *   source: string,
 *   englishName?: string | null,
 *   chineseName?: string | null,
 * }} params
 * @returns {string}
 */
export function buildMonsterCanonicalKey({ source, englishName = null, chineseName = null }) {
  return buildEntityCanonicalKey("monster", { source, englishName, chineseName });
}

/**
 * Build a stable canonical key `<prop>|<source>|<name>` for a rule entity.
 * @param {"spell" | "monster"} prop
 * @param {{
 *   source: string,
 *   englishName?: string | null,
 *   chineseName?: string | null,
 * }} params
 * @returns {string}
 */
function buildEntityCanonicalKey(prop, { source, englishName = null, chineseName = null }) {
  const sourceNorm = normalizeKeyPart(source);
  if (!sourceNorm) {
    throw new Error(`${prop} source is required to build a canonical key.`);
  }

  const enNorm = normalizeKeyPart(englishName);
  if (enNorm) {
    return `${prop}|${sourceNorm}|${enNorm}`;
  }

  const zhNorm = normalizeKeyPart(chineseName);
  if (zhNorm) {
    return `${prop}|${sourceNorm}|zh:${zhNorm}`;
  }

  throw new Error(`${prop} from source "${source}" is missing both englishName and chineseName.`);
}
