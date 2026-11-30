// @ts-check

import { normalizeKeyPart } from "./identity.mjs";
import { sourceSearchTokens } from "./source-catalog.mjs";
import { SPELL_SCHOOL_MAP } from "./spell-converter.mjs";

/** @typedef {import('../../../types/fiveetools.d.ts').LibraryKind} LibraryKind */
/** @typedef {import('../../../types/fiveetools.d.ts').PairingStatus} PairingStatus */
/** @typedef {import('../../../types/fiveetools.d.ts').RulesEdition} RulesEdition */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellIndexFacets} SpellIndexFacets */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellIndexFilter} SpellIndexFilter */
/** @typedef {import('../../../types/snapshot.d.ts').SourceCatalogEntry} SourceCatalogEntry */
/** @typedef {import('../../../types/snapshot.d.ts').SpellIndexEntry} SpellIndexEntry */

export const DEFAULT_SNAPSHOT_STORE_PATH = "neptunium-snapshots";

/** @type {Map<string, string>} */
const SCHOOL_CODE_NORMALIZATION = new Map();
for (const [shortCode, dndCode] of Object.entries(SPELL_SCHOOL_MAP)) {
  SCHOOL_CODE_NORMALIZATION.set(shortCode.toLowerCase(), shortCode.toUpperCase());
  SCHOOL_CODE_NORMALIZATION.set(dndCode.toLowerCase(), shortCode.toUpperCase());
}

/**
 * Validate and normalize a snapshot store base path relative to Foundry `Data/`.
 * Rejects absolute schemes, backslashes, empty values, and dot segments (`..`).
 * @param {unknown} rawPath
 * @returns {string}
 */
export function normalizeStoreBasePath(rawPath = DEFAULT_SNAPSHOT_STORE_PATH) {
  if (rawPath === undefined || rawPath === null) {
    return DEFAULT_SNAPSHOT_STORE_PATH;
  }
  if (typeof rawPath !== "string") {
    throw new Error("Snapshot store path must be a string.");
  }
  const trimmed = rawPath.trim();
  if (!trimmed || trimmed.includes("\\") || trimmed.includes(":") || trimmed.includes("//") || /[?#\0]/.test(trimmed)) {
    throw new Error(`Invalid snapshot store path "${rawPath}".`);
  }

  const stripped = trimmed.replace(/^\/+|\/+$/g, "");
  if (!stripped) {
    throw new Error(`Invalid snapshot store path "${rawPath}".`);
  }

  const segments = stripped.split("/");
  if (segments.some(seg => !seg || seg === "." || seg === "..")) {
    throw new Error(`Unsafe snapshot store path "${rawPath}".`);
  }

  return segments.join("/");
}

/**
 * Normalize a 5etools or dnd5e school code (`"V"` or `"evo"` -> `"V"`).
 * @param {unknown} rawSchool
 * @returns {string}
 */
function normalizeSchoolFilter(rawSchool) {
  if (typeof rawSchool !== "string") return "";
  const cleaned = rawSchool.trim();
  if (!cleaned) return "";
  return SCHOOL_CODE_NORMALIZATION.get(cleaned.toLowerCase()) ?? cleaned.toUpperCase();
}

/**
 * Filter spell index entries by text search and exact facets.
 * Pure, deterministic, zero global state.
 * @param {readonly SpellIndexEntry[]} entries
 * @param {SpellIndexFilter} [filter]
 * @param {{ sourceCatalog?: ReadonlyMap<string, SourceCatalogEntry> | null }} [options]
 * @returns {SpellIndexEntry[]}
 */
export function filterSpellIndex(entries, filter = {}, options = {}) {
  const query = normalizeKeyPart(filter.text ?? "");
  const tokens = query ? query.split(/\s+/).filter(Boolean) : [];
  const levelFilter = typeof filter.level === "number" && Number.isInteger(filter.level)
    ? filter.level
    : null;
  const schoolFilter = normalizeSchoolFilter(filter.school);
  const sourceFilter = normalizeKeyPart(filter.source ?? "");
  const editionFilter = filter.rulesEdition ?? null;
  const libraryFilter = filter.library ?? null;
  const pairingFilter = filter.pairingStatus ?? null;
  const ritualOnly = filter.ritualOnly === true;
  const concentrationOnly = filter.concentrationOnly === true;

  /** @type {SpellIndexEntry[]} */
  const out = [];

  for (const entry of entries) {
    if (levelFilter !== null && entry.level !== levelFilter) continue;
    if (schoolFilter && normalizeSchoolFilter(entry.school) !== schoolFilter) continue;
    if (sourceFilter && normalizeKeyPart(entry.source) !== sourceFilter) continue;
    if (editionFilter && entry.rulesEdition !== editionFilter) continue;
    if (libraryFilter && entry.library !== libraryFilter) continue;
    if (pairingFilter && entry.pairingStatus !== pairingFilter) continue;
    if (ritualOnly && !entry.ritual) continue;
    if (concentrationOnly && !entry.concentration) continue;

    if (tokens.length > 0) {
      const haystack = [
        normalizeKeyPart(entry.chineseName ?? ""),
        normalizeKeyPart(entry.englishName ?? ""),
        normalizeKeyPart(entry.source),
        normalizeKeyPart(entry.key),
        ...sourceSearchTokens(entry.source, options.sourceCatalog),
      ].join(" ");
      if (!tokens.every(tok => haystack.includes(tok))) continue;
    }

    out.push(entry);
  }

  return out;
}

/**
 * Collect sorted unique filter facets from a spell index array.
 * @param {readonly SpellIndexEntry[]} entries
 * @returns {SpellIndexFacets}
 */
export function extractSpellFacets(entries) {
  /** @type {Set<number>} */
  const levels = new Set();
  /** @type {Set<string>} */
  const schools = new Set();
  /** @type {Set<string>} */
  const sources = new Set();
  /** @type {Set<RulesEdition>} */
  const editions = new Set();
  /** @type {Set<LibraryKind>} */
  const libraries = new Set();
  /** @type {Set<PairingStatus>} */
  const pairingStatuses = new Set();

  for (const entry of entries) {
    if (typeof entry.level === "number") levels.add(entry.level);
    if (entry.school) schools.add(entry.school);
    if (entry.source) sources.add(entry.source);
    if (entry.rulesEdition) editions.add(entry.rulesEdition);
    if (entry.library) libraries.add(entry.library);
    if (entry.pairingStatus) pairingStatuses.add(entry.pairingStatus);
  }

  return {
    levels: [...levels].sort((a, b) => a - b),
    schools: [...schools].sort(),
    sources: [...sources].sort(),
    editions: [...editions].sort(),
    libraries: [...libraries].sort(),
    pairingStatuses: [...pairingStatuses].sort(),
  };
}
