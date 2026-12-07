// @ts-check

import { sourceSpellLevel, UNKNOWN_FACET } from "./source-facts.mjs";

import { normalizeKeyPart } from "./identity.mjs";
import {
  compareCodePoints,
  compareLocalizedText,
  createSourceSortResolver,
  editionSortRank,
  getEntryDisplayName,
  rankEntriesByRelevance,
} from "./index-sort.mjs";
import { lookupBrewSpellSchoolName, sourceSearchTokens } from "./source-catalog.mjs";
import { SPELL_SCHOOL_MAP } from "./spell-converter.mjs";

/** @typedef {import('../../../types/fiveetools.d.ts').LibraryKind} LibraryKind */
/** @typedef {import('../../../types/fiveetools.d.ts').PairingStatus} PairingStatus */
/** @typedef {import('../../../types/fiveetools.d.ts').RulesEdition} RulesEdition */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellIndexFacets} SpellIndexFacets */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellIndexFilter} SpellIndexFilter */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellSortMode} SpellSortMode */
/** @typedef {import('../../../types/snapshot.d.ts').SourceCatalogEntry} SourceCatalogEntry */
/** @typedef {import('../../../types/snapshot.d.ts').SpellIndexEntry} SpellIndexEntry */

export const DEFAULT_SNAPSHOT_STORE_PATH = "neptunium-snapshots";

/** @type {readonly SpellSortMode[]} */
export const SPELL_SORT_MODES = Object.freeze([
  "default",
  "level-asc",
  "level-desc",
  "name-asc",
  "name-desc",
  "school-asc",
  "source-asc",
  "edition-desc",
]);

/** @type {ReadonlySet<string>} */
const SPELL_SORT_MODE_SET = new Set(SPELL_SORT_MODES);

/**
 * Type guard verifying whether `value` is a supported general `SpellSortMode`.
 * @param {unknown} value
 * @returns {value is SpellSortMode}
 */
export function isSpellSortMode(value) {
  return typeof value === "string" && SPELL_SORT_MODE_SET.has(value);
}

/** @type {Map<string, string>} */
const SCHOOL_CODE_NORMALIZATION = new Map();
for (const [key, dndCode] of Object.entries(SPELL_SCHOOL_MAP)) {
  SCHOOL_CODE_NORMALIZATION.set(key.toLowerCase(), dndCode.toLowerCase());
  SCHOOL_CODE_NORMALIZATION.set(dndCode.toLowerCase(), dndCode.toLowerCase());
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
 * Normalize a 5etools, `5etools-uni`, or dnd5e school code (`"V"`, `"evocation"`, or `"evo"` -> `"evo"`).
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
    : filter.level === UNKNOWN_FACET ? UNKNOWN_FACET : null;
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
    if (levelFilter !== null && (sourceSpellLevel(entry) ?? UNKNOWN_FACET) !== levelFilter) continue;
    if (schoolFilter && (normalizeSchoolFilter(entry.school) || UNKNOWN_FACET.toUpperCase()) !== schoolFilter) continue;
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
 * Name the homebrew spell schools that `entries` use, for labels that carry only a code (filter options, sorting).
 * Each code takes the name declared by the source of the first entry, in index order, whose source declares it;
 * codes `dnd5e` knows and undeclared codes are left out.
 * @param {readonly SpellIndexEntry[]} entries
 * @param {ReadonlyMap<string, SourceCatalogEntry> | null | undefined} sourceCatalog
 * @returns {Map<string, string>}
 */
export function collectBrewSpellSchoolNames(entries, sourceCatalog) {
  /** @type {Map<string, string>} */
  const names = new Map();
  for (const entry of entries) {
    const code = typeof entry.school === "string" ? entry.school.trim() : "";
    if (!code || names.has(code) || SPELL_SCHOOL_MAP[code.toUpperCase()] || SPELL_SCHOOL_MAP[code.toLowerCase()]) continue;
    const name = lookupBrewSpellSchoolName(sourceCatalog, entry.source, code);
    if (name) names.set(code, name);
  }
  return names;
}

/**
 * Collect sorted unique filter facets from a spell index array.
 * @param {readonly SpellIndexEntry[]} entries
 * @returns {SpellIndexFacets}
 */
export function extractSpellFacets(entries) {
  /** @type {Set<number>} */
  const levels = new Set();
  let unknownLevel = false;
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
    const level = sourceSpellLevel(entry);
    if (level === null) unknownLevel = true;
    else levels.add(level);
    schools.add(entry.school || UNKNOWN_FACET);
    if (entry.source) sources.add(entry.source);
    if (entry.rulesEdition) editions.add(entry.rulesEdition);
    if (entry.library) libraries.add(entry.library);
    if (entry.pairingStatus) pairingStatuses.add(entry.pairingStatus);
  }

  return {
    levels: [...[...levels].sort((a, b) => a - b), ...(unknownLevel ? /** @type {const} */ ([UNKNOWN_FACET]) : [])],
    schools: [...schools].sort(),
    sources: [...sources].sort(),
    editions: [...editions].sort(),
    libraries: [...libraries].sort(),
    pairingStatuses: [...pairingStatuses].sort(),
  };
}

/**
 * Sort spell index entries deterministically without mutating the input array.
 * `"default"` ranks by search relevance while `query` is non-empty and otherwise preserves snapshot index order;
 * explicit modes keep their own order whatever the query, applying domain tie-breakers and canonical key order.
 * @param {readonly SpellIndexEntry[]} entries
 * @param {SpellSortMode | string | null | undefined} [sortMode]
 * @param {{
 *   lang?: string,
 *   sourceCatalog?: ReadonlyMap<string, SourceCatalogEntry> | null,
 *   schoolLabel?: ((code: string) => string) | null,
 *   query?: string | null,
 *   preferredEdition?: RulesEdition | null,
 * }} [options]
 * @returns {SpellIndexEntry[]}
 */
export function sortSpellIndex(entries, sortMode = "default", options = {}) {
  if (!Array.isArray(entries)) return [];
  if (!isSpellSortMode(sortMode) || sortMode === "default") {
    return rankEntriesByRelevance(entries, options.query, { preferredEdition: options.preferredEdition ?? null });
  }
  if (entries.length <= 1) return [...entries];

  const lang = options.lang ?? "en";
  const getSourceLabel = createSourceSortResolver(options.sourceCatalog ?? null, lang);
  const schoolLabelFn = typeof options.schoolLabel === "function"
    ? options.schoolLabel
    : (/** @type {string} */ code) => code;

  /** @type {(e: SpellIndexEntry) => string} */
  const resolveSchool = entry => {
    const raw = typeof entry.school === "string" ? entry.school : "";
    return schoolLabelFn(raw) || raw;
  };

  /** @param {SpellIndexEntry} a @param {SpellIndexEntry} b @param {number} [direction] */
  const compareLevelAsc = (a, b, direction = 1) => {
    const x = sourceSpellLevel(a), y = sourceSpellLevel(b);
    return x === null || y === null ? Number(x === null) - Number(y === null) : direction * (x - y);
  };
  /** @param {SpellIndexEntry} a @param {SpellIndexEntry} b */
  const compareNameAsc = (a, b) => compareLocalizedText(getEntryDisplayName(a, lang), getEntryDisplayName(b, lang), lang);
  /** @param {SpellIndexEntry} a @param {SpellIndexEntry} b */
  const compareEditionDesc = (a, b) => editionSortRank(a.rulesEdition) - editionSortRank(b.rulesEdition);
  /** @param {SpellIndexEntry} a @param {SpellIndexEntry} b */
  const compareSourceAsc = (a, b) => compareLocalizedText(getSourceLabel(a.source), getSourceLabel(b.source), lang);

  return [...entries].sort((a, b) => {
    switch (sortMode) {
      case "level-asc":
        return (
          compareLevelAsc(a, b)
          || compareNameAsc(a, b)
          || compareEditionDesc(a, b)
          || compareSourceAsc(a, b)
          || compareCodePoints(a.key, b.key)
        );
      case "level-desc":
        return (
          compareLevelAsc(a, b, -1)
          || compareNameAsc(a, b)
          || compareEditionDesc(a, b)
          || compareSourceAsc(a, b)
          || compareCodePoints(a.key, b.key)
        );
      case "name-asc":
        return (
          compareNameAsc(a, b)
          || compareLevelAsc(a, b)
          || compareEditionDesc(a, b)
          || compareSourceAsc(a, b)
          || compareCodePoints(a.key, b.key)
        );
      case "name-desc":
        return (
          -compareNameAsc(a, b)
          || compareLevelAsc(a, b)
          || compareEditionDesc(a, b)
          || compareSourceAsc(a, b)
          || compareCodePoints(a.key, b.key)
        );
      case "school-asc":
        return (
          compareLocalizedText(resolveSchool(a), resolveSchool(b), lang)
          || compareLevelAsc(a, b)
          || compareNameAsc(a, b)
          || compareEditionDesc(a, b)
          || compareSourceAsc(a, b)
          || compareCodePoints(a.key, b.key)
        );
      case "source-asc":
        return (
          compareSourceAsc(a, b)
          || compareLevelAsc(a, b)
          || compareNameAsc(a, b)
          || compareEditionDesc(a, b)
          || compareCodePoints(a.key, b.key)
        );
      case "edition-desc":
        return (
          compareEditionDesc(a, b)
          || compareLevelAsc(a, b)
          || compareNameAsc(a, b)
          || compareSourceAsc(a, b)
          || compareCodePoints(a.key, b.key)
        );
      default:
        return compareCodePoints(a.key, b.key);
    }
  });
}
