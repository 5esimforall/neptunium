// @ts-check

import { compareCodePoints } from "./identity.mjs";
import { isChineseLocale, resolveSourceDisplay } from "./source-catalog.mjs";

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
