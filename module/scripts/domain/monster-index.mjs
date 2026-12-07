// @ts-check

import { UNKNOWN_FACET, sourceLabel } from "./source-facts.mjs";

import { normalizeKeyPart } from "./identity.mjs";
import {
  compareCodePoints,
  compareLocalizedText,
  createSourceSortResolver,
  editionSortRank,
  getEntryDisplayName,
  rankEntriesByRelevance,
} from "./index-sort.mjs";
import { sourceSearchTokens } from "./source-catalog.mjs";

/** @typedef {import('../../../types/fiveetools.d.ts').LibraryKind} LibraryKind */
/** @typedef {import('../../../types/fiveetools.d.ts').PairingStatus} PairingStatus */
/** @typedef {import('../../../types/fiveetools.d.ts').RulesEdition} RulesEdition */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').MonsterIndexFacets} MonsterIndexFacets */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').MonsterIndexFilter} MonsterIndexFilter */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').MonsterSortMode} MonsterSortMode */
/** @typedef {import('../../../types/snapshot.d.ts').MonsterIndexEntry} MonsterIndexEntry */
/** @typedef {import('../../../types/snapshot.d.ts').SourceCatalogEntry} SourceCatalogEntry */

/** @type {readonly MonsterSortMode[]} */
export const MONSTER_SORT_MODES = Object.freeze([
  "default",
  "cr-asc",
  "cr-desc",
  "name-asc",
  "name-desc",
  "source-asc",
  "edition-desc",
]);

/** @type {ReadonlySet<string>} */
const MONSTER_SORT_MODE_SET = new Set(MONSTER_SORT_MODES);

/**
 * Type guard verifying whether `value` is a supported `MonsterSortMode`.
 * @param {unknown} value
 * @returns {value is MonsterSortMode}
 */
export function isMonsterSortMode(value) {
  return typeof value === "string" && MONSTER_SORT_MODE_SET.has(value);
}

const CANONICAL_SIZE_ORDER = ["T", "S", "M", "L", "H", "G"];
/** @type {Readonly<Record<string, string>>} */
const SIZE_TO_SHORT_CODE = Object.freeze({
  T: "T",
  TINY: "T",
  S: "S",
  SM: "S",
  SMALL: "S",
  M: "M",
  MED: "M",
  MEDIUM: "M",
  L: "L",
  LG: "L",
  LARGE: "L",
  H: "H",
  HUGE: "H",
  G: "G",
  GRG: "G",
  GARGANTUAN: "G",
});

/** @param {string} raw */
function normalizeSizeFacet(raw) {
  const upper = raw.trim().toUpperCase();
  return SIZE_TO_SHORT_CODE[upper] ?? upper;
}

/**
 * Parse a CR label (`"1/8"`, `"1/4"`, `"1/2"`, `"17"`) for numeric comparison and sorting.
 * @param {string | null | undefined} crLabel
 * @returns {number | null}
 */
function parseCrNumericValue(crLabel) {
  if (!crLabel) return null;
  const trimmed = crLabel.trim();
  if (!trimmed) return null;
  const frac = /^(\d+)\s*\/\s*(\d+)$/.exec(trimmed);
  if (frac) {
    const den = Number(frac[2]);
    return den > 0 ? Number(frac[1]) / den : null;
  }
  const num = Number(trimmed);
  return Number.isFinite(num) ? num : null;
}

/**
 * Filter a lightweight `MonsterIndexEntry[]` using multi-token search and structural facets.
 * Pure in-memory filter operating only on `index/monster.json`.
 * @param {readonly MonsterIndexEntry[]} entries
 * @param {MonsterIndexFilter} [filter]
 * @param {{ sourceCatalog?: ReadonlyMap<string, SourceCatalogEntry> | null }} [options]
 * @returns {MonsterIndexEntry[]}
 */
export function filterMonsterIndex(entries, filter = {}, options = {}) {
  if (!Array.isArray(entries) || entries.length === 0) {
    return [];
  }

  const rawText = typeof filter.text === "string" ? normalizeKeyPart(filter.text) : "";
  const tokens = rawText ? rawText.split(/\s+/).filter(Boolean) : [];
  const crFilter = filter.cr ? filter.cr.trim() : null;
  const minCr = typeof filter.minCr === "number" && Number.isFinite(filter.minCr) ? filter.minCr : null;
  const maxCr = typeof filter.maxCr === "number" && Number.isFinite(filter.maxCr) ? filter.maxCr : null;
  const typeFilter = filter.type ? filter.type.trim().toLowerCase() : null;
  const sizeFilter = filter.size ? normalizeSizeFacet(filter.size) : null;
  const sourceFilter = filter.source ? filter.source.trim().toUpperCase() : null;
  const editionFilter = filter.rulesEdition ?? null;
  const libraryFilter = filter.library ?? null;
  const pairingFilter = filter.pairingStatus ?? null;
  const spellcasterOnly = Boolean(filter.spellcasterOnly);
  const legendaryOnly = Boolean(filter.legendaryOnly);

  return entries.filter(entry => {
    if (crFilter !== null && (sourceLabel(entry.cr) || UNKNOWN_FACET) !== crFilter) return false;
    if (minCr !== null && (entry.crNumeric == null || entry.crNumeric < minCr)) return false;
    if (maxCr !== null && (entry.crNumeric == null || entry.crNumeric > maxCr)) return false;
    if (typeFilter !== null && (sourceLabel(entry.type) || UNKNOWN_FACET).toLowerCase() !== typeFilter) return false;
    if (sizeFilter !== null && normalizeSizeFacet(sourceLabel(entry.size) || UNKNOWN_FACET) !== sizeFilter) return false;
    if (sourceFilter !== null && entry.source.toUpperCase() !== sourceFilter) return false;
    if (editionFilter !== null && entry.rulesEdition !== editionFilter) return false;
    if (libraryFilter !== null && entry.library !== libraryFilter) return false;
    if (pairingFilter !== null && entry.pairingStatus !== pairingFilter) return false;
    if (spellcasterOnly && !entry.hasSpellcasting) return false;
    if (legendaryOnly && !entry.hasLegendary) return false;

    if (tokens.length > 0) {
      const haystack = normalizeKeyPart(
        [
          entry.chineseName ?? "",
          entry.englishName ?? "",
          entry.source,
          entry.type,
          entry.cr ?? "",
          entry.key,
          ...sourceSearchTokens(entry.source, options.sourceCatalog),
        ].join(" "),
      );
      for (const token of tokens) {
        if (!haystack.includes(token)) {
          return false;
        }
      }
    }

    return true;
  });
}

/**
 * Extract unique sorted facet lists from `MonsterIndexEntry[]` for filter dropdown controls.
 * @param {readonly MonsterIndexEntry[]} entries
 * @returns {MonsterIndexFacets}
 */
export function extractMonsterFacets(entries) {
  /** @type {Set<string>} */
  const crs = new Set();
  /** @type {Set<string>} */
  const types = new Set();
  /** @type {Set<string>} */
  const sizes = new Set();
  /** @type {Set<string>} */
  const sources = new Set();
  /** @type {Set<RulesEdition>} */
  const editions = new Set();
  /** @type {Set<LibraryKind>} */
  const libraries = new Set();
  /** @type {Set<PairingStatus>} */
  const pairingStatuses = new Set();

  for (const entry of entries) {
    crs.add(sourceLabel(entry.cr) || UNKNOWN_FACET);
    types.add(sourceLabel(entry.type) || UNKNOWN_FACET);
    sizes.add(sourceLabel(entry.size) || UNKNOWN_FACET);
    if (entry.source) sources.add(entry.source);
    editions.add(entry.rulesEdition);
    libraries.add(entry.library);
    pairingStatuses.add(entry.pairingStatus);
  }

  return {
    crs: [...crs].sort((a, b) => {
      const na = parseCrNumericValue(a);
      const nb = parseCrNumericValue(b);
      if (na !== null && nb !== null && na !== nb) return na - nb;
      if (na !== null && nb === null) return -1;
      if (na === null && nb !== null) return 1;
      return a.localeCompare(b, "en");
    }),
    types: [...types].sort((a, b) => a.localeCompare(b, "en")),
    sizes: [...sizes].sort((a, b) => {
      const ia = CANONICAL_SIZE_ORDER.indexOf(normalizeSizeFacet(a));
      const ib = CANONICAL_SIZE_ORDER.indexOf(normalizeSizeFacet(b));
      if (ia !== -1 && ib !== -1 && ia !== ib) return ia - ib;
      if (ia !== -1) return -1;
      if (ib !== -1) return 1;
      return a.localeCompare(b, "en");
    }),
    sources: [...sources].sort((a, b) => a.localeCompare(b, "en")),
    editions: [...editions].sort(),
    libraries: [...libraries].sort(),
    pairingStatuses: [...pairingStatuses].sort(),
  };
}

/**
 * Resolve numeric CR from precomputed `crNumeric` or string `cr`.
 * @param {MonsterIndexEntry} entry
 * @returns {number | null}
 */
function resolveMonsterCrNumeric(entry) {
  if (typeof entry.crNumeric === "number" && Number.isFinite(entry.crNumeric)) {
    return entry.crNumeric;
  }
  return parseCrNumericValue(entry.cr);
}

/**
 * Sort monster index entries deterministically without mutating the input array.
 * `"default"` ranks by search relevance while `query` is non-empty and otherwise preserves snapshot index order;
 * explicit modes keep their own order whatever the query. Null/missing CRs always sort last.
 * @param {readonly MonsterIndexEntry[]} entries
 * @param {MonsterSortMode | string | null | undefined} [sortMode]
 * @param {{
 *   lang?: string,
 *   sourceCatalog?: ReadonlyMap<string, SourceCatalogEntry> | null,
 *   query?: string | null,
 *   preferredEdition?: RulesEdition | null,
 * }} [options]
 * @returns {MonsterIndexEntry[]}
 */
export function sortMonsterIndex(entries, sortMode = "default", options = {}) {
  if (!Array.isArray(entries)) return [];
  if (!isMonsterSortMode(sortMode) || sortMode === "default") {
    return rankEntriesByRelevance(entries, options.query, { preferredEdition: options.preferredEdition ?? null });
  }
  if (entries.length <= 1) return [...entries];

  const lang = options.lang ?? "en";
  const getSourceLabel = createSourceSortResolver(options.sourceCatalog ?? null, lang);

  /** @param {MonsterIndexEntry} a @param {MonsterIndexEntry} b @param {"asc" | "desc"} dir */
  const compareCr = (a, b, dir) => {
    const na = resolveMonsterCrNumeric(a);
    const nb = resolveMonsterCrNumeric(b);
    if (na === null && nb === null) return 0;
    if (na === null) return 1;
    if (nb === null) return -1;
    return dir === "desc" ? nb - na : na - nb;
  };
  /** @param {MonsterIndexEntry} a @param {MonsterIndexEntry} b */
  const compareNameAsc = (a, b) => compareLocalizedText(getEntryDisplayName(a, lang), getEntryDisplayName(b, lang), lang);
  /** @param {MonsterIndexEntry} a @param {MonsterIndexEntry} b */
  const compareEditionDesc = (a, b) => editionSortRank(a.rulesEdition) - editionSortRank(b.rulesEdition);
  /** @param {MonsterIndexEntry} a @param {MonsterIndexEntry} b */
  const compareSourceAsc = (a, b) => compareLocalizedText(getSourceLabel(a.source), getSourceLabel(b.source), lang);

  return [...entries].sort((a, b) => {
    switch (sortMode) {
      case "cr-asc":
        return (
          compareCr(a, b, "asc")
          || compareNameAsc(a, b)
          || compareEditionDesc(a, b)
          || compareSourceAsc(a, b)
          || compareCodePoints(a.key, b.key)
        );
      case "cr-desc":
        return (
          compareCr(a, b, "desc")
          || compareNameAsc(a, b)
          || compareEditionDesc(a, b)
          || compareSourceAsc(a, b)
          || compareCodePoints(a.key, b.key)
        );
      case "name-asc":
        return (
          compareNameAsc(a, b)
          || compareCr(a, b, "asc")
          || compareEditionDesc(a, b)
          || compareSourceAsc(a, b)
          || compareCodePoints(a.key, b.key)
        );
      case "name-desc":
        return (
          -compareNameAsc(a, b)
          || compareCr(a, b, "asc")
          || compareEditionDesc(a, b)
          || compareSourceAsc(a, b)
          || compareCodePoints(a.key, b.key)
        );
      case "source-asc":
        return (
          compareSourceAsc(a, b)
          || compareCr(a, b, "asc")
          || compareNameAsc(a, b)
          || compareEditionDesc(a, b)
          || compareCodePoints(a.key, b.key)
        );
      case "edition-desc":
        return (
          compareEditionDesc(a, b)
          || compareCr(a, b, "asc")
          || compareNameAsc(a, b)
          || compareSourceAsc(a, b)
          || compareCodePoints(a.key, b.key)
        );
      default:
        return compareCodePoints(a.key, b.key);
    }
  });
}
