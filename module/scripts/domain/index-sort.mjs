// @ts-check

import { compareCodePoints, normalizeKeyPart } from "./identity.mjs";
import { isChineseLocale, resolveSourceDisplay } from "./source-catalog.mjs";

/** @typedef {import('../../../types/fiveetools.d.ts').LibraryKind} LibraryKind */
/** @typedef {import('../../../types/fiveetools.d.ts').RulesEdition} RulesEdition */
/** @typedef {import('../../../types/snapshot.d.ts').SourceCatalogEntry} SourceCatalogEntry */

export { compareCodePoints, isChineseLocale };

/**
 * Compare two display strings deterministically using the active UI locale with code-point tie-breaking.
 * @param {string | null | undefined} a
 * @param {string | null | undefined} b
 * @param {string | null | undefined} [lang]
 * @returns {number}
 */
export function compareLocalizedText(a, b, lang = "en") {
  const left = typeof a === "string" ? a.trim() : "";
  const right = typeof b === "string" ? b.trim() : "";
  const locale = isChineseLocale(lang) ? "zh-Hans-CN" : "en";
  const cmp = left.localeCompare(right, locale, { sensitivity: "base", numeric: true });
  return cmp !== 0 ? cmp : compareCodePoints(left, right);
}

/**
 * Rank rules editions with modern 2024 rules first, 2014 second, and unclassified last.
 * @param {RulesEdition | string | null | undefined} edition
 * @returns {number}
 */
export function editionSortRank(edition) {
  if (edition === "2024") return 0;
  if (edition === "2014") return 1;
  return 2;
}

/**
 * Choose the localized display name for an index entry matching browser row rendering.
 * @param {{ key: string, chineseName?: string | null, englishName?: string | null }} entry
 * @param {string | null | undefined} [lang]
 * @returns {string}
 */
export function getEntryDisplayName(entry, lang = "en") {
  if (isChineseLocale(lang)) {
    return entry.chineseName || entry.englishName || entry.key;
  }
  return entry.englishName || entry.chineseName || entry.key;
}

/**
 * Split an index entry's name into the row title parts every browser list shows: the Chinese name (or the
 * English name, or the key, when names are missing) followed by the English name when it differs.
 * @param {{ key: string, chineseName?: string | null, englishName?: string | null }} entry
 * @returns {{ name: string, englishName: string | null }}
 */
export function getEntryRowTitle(entry) {
  const chinese = entry.chineseName?.trim() ?? "";
  const english = entry.englishName?.trim() ?? "";
  if (!chinese) return { name: english || entry.key, englishName: null };
  return { name: chinese, englishName: english && english !== chinese ? english : null };
}

/**
 * How well a search query matches an entry's names, best first. `other` entries matched the filter through
 * another field (source, key, type, …) only.
 * @typedef {"exact" | "prefix" | "substring" | "other"} SearchMatchTier
 */

/** @type {readonly SearchMatchTier[]} */
export const SEARCH_MATCH_TIERS = Object.freeze(["exact", "prefix", "substring", "other"]);

/**
 * Library order among entries in the same match tier: official books first, then the local `ours`
 * library, then third-party books.
 * @type {ReadonlyMap<string, number>}
 */
const LIBRARY_RELEVANCE_RANK = new Map([["official", 0], ["ours", 1], ["third-party", 2]]);

/**
 * Normalize search text the way the relevance ranker compares it: NFC, lowercase, single spaces.
 * @param {string | null | undefined} text
 * @returns {string}
 */
export function normalizeSearchText(text) {
  return normalizeKeyPart(text ?? "").split(/\s+/).filter(Boolean).join(" ");
}

/**
 * Classify how a normalized search query matches an entry's Chinese and English names, taking the better name.
 * A name holding every query token counts as a substring match.
 * @param {{ chineseName?: string | null, englishName?: string | null }} entry
 * @param {string} query Normalized by `normalizeSearchText`; must be non-empty.
 * @returns {SearchMatchTier}
 */
export function classifySearchMatch(entry, query) {
  const tokens = query.split(" ");
  let best = SEARCH_MATCH_TIERS.length - 1;
  for (const rawName of [entry.chineseName, entry.englishName]) {
    const name = normalizeSearchText(rawName);
    if (!name) continue;
    const tier = name === query
      ? 0
      : name.startsWith(query)
        ? 1
        : name.includes(query) || tokens.every(token => name.includes(token)) ? 2 : 3;
    best = Math.min(best, tier);
  }
  return SEARCH_MATCH_TIERS[best];
}

/**
 * Order filtered index entries by search relevance without mutating the input: name match tier
 * (exact > prefix > substring > other fields), then library (official > ours > third-party), then the
 * preferred rules edition, then the incoming order. An empty query keeps the incoming order.
 * @template {{ chineseName?: string | null, englishName?: string | null, library?: LibraryKind | string | null, rulesEdition?: RulesEdition | string | null }} TEntry
 * @param {readonly TEntry[]} entries
 * @param {string | null | undefined} query Raw search text.
 * @param {{ preferredEdition?: RulesEdition | null }} [options]
 * @returns {TEntry[]}
 */
export function rankEntriesByRelevance(entries, query, options = {}) {
  const normalized = normalizeSearchText(query);
  if (!normalized || entries.length <= 1) return [...entries];
  const preferredEdition = options.preferredEdition ?? null;
  return entries
    .map((entry, index) => ({
      entry,
      index,
      tier: SEARCH_MATCH_TIERS.indexOf(classifySearchMatch(entry, normalized)),
      library: LIBRARY_RELEVANCE_RANK.get(entry.library ?? "") ?? LIBRARY_RELEVANCE_RANK.size,
      edition: preferredEdition && entry.rulesEdition !== preferredEdition ? 1 : 0,
    }))
    .sort((a, b) => a.tier - b.tier || a.library - b.library || a.edition - b.edition || a.index - b.index)
    .map(ranked => ranked.entry);
}

/**
 * Build a memoized source-abbreviation lookup for fast index sorting.
 * @param {ReadonlyMap<string, SourceCatalogEntry> | null | undefined} [sourceCatalog]
 * @param {string | null | undefined} [lang]
 * @returns {(rawSource: string | null | undefined) => string}
 */
export function createSourceSortResolver(sourceCatalog = null, lang = "en") {
  const safeLang = typeof lang === "string" && lang ? lang : undefined;
  /** @type {Map<string, string>} */
  const cache = new Map();
  return rawSource => {
    const key = typeof rawSource === "string" ? rawSource : "";
    const cached = cache.get(key);
    if (cached !== undefined) return cached;
    const resolved = sourceCatalog
      ? resolveSourceDisplay(key, sourceCatalog, { lang: safeLang }).abbreviation
      : resolveSourceDisplay(key, null, { lang: safeLang }).abbreviation;
    const value = resolved || key;
    cache.set(key, value);
    return value;
  };
}
