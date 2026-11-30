// @ts-check

import { normalizeKeyPart } from "./identity.mjs";
import { sourceSearchTokens } from "./source-catalog.mjs";

/** @typedef {import('../../../types/fiveetools.d.ts').LibraryKind} LibraryKind */
/** @typedef {import('../../../types/fiveetools.d.ts').PairingStatus} PairingStatus */
/** @typedef {import('../../../types/fiveetools.d.ts').RulesEdition} RulesEdition */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').MonsterIndexFacets} MonsterIndexFacets */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').MonsterIndexFilter} MonsterIndexFilter */
/** @typedef {import('../../../types/snapshot.d.ts').MonsterIndexEntry} MonsterIndexEntry */
/** @typedef {import('../../../types/snapshot.d.ts').SourceCatalogEntry} SourceCatalogEntry */

const CANONICAL_SIZE_ORDER = ["T", "S", "M", "L", "H", "G"];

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
  const sizeFilter = filter.size ? filter.size.trim().toUpperCase() : null;
  const sourceFilter = filter.source ? filter.source.trim().toUpperCase() : null;
  const editionFilter = filter.rulesEdition ?? null;
  const libraryFilter = filter.library ?? null;
  const pairingFilter = filter.pairingStatus ?? null;
  const spellcasterOnly = Boolean(filter.spellcasterOnly);
  const legendaryOnly = Boolean(filter.legendaryOnly);

  return entries.filter(entry => {
    if (crFilter !== null && (entry.cr ?? "") !== crFilter) return false;
    if (minCr !== null && (entry.crNumeric === null || entry.crNumeric < minCr)) return false;
    if (maxCr !== null && (entry.crNumeric === null || entry.crNumeric > maxCr)) return false;
    if (typeFilter !== null && entry.type.toLowerCase() !== typeFilter) return false;
    if (sizeFilter !== null && entry.size.toUpperCase() !== sizeFilter) return false;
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
    if (entry.cr) crs.add(entry.cr);
    if (entry.type) types.add(entry.type);
    if (entry.size) sizes.add(entry.size);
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
      const ia = CANONICAL_SIZE_ORDER.indexOf(a.toUpperCase());
      const ib = CANONICAL_SIZE_ORDER.indexOf(b.toUpperCase());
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
