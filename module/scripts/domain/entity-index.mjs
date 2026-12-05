// @ts-check

import { GENERIC_ENTITY_TYPES, normalizeKeyPart } from "./identity.mjs";
import {
  compareCodePoints,
  compareLocalizedText,
  createSourceSortResolver,
  editionSortRank,
  getEntryDisplayName,
  rankEntriesByRelevance,
} from "./index-sort.mjs";
import { resolveSourceDisplay } from "./source-catalog.mjs";

/** @typedef {import('../../../types/fiveetools.d.ts').EntityType} EntityType */
/** @typedef {import('../../../types/fiveetools.d.ts').GenericEntityType} GenericEntityType */
/** @typedef {import('../../../types/fiveetools.d.ts').LibraryKind} LibraryKind */
/** @typedef {import('../../../types/fiveetools.d.ts').PairingStatus} PairingStatus */
/** @typedef {import('../../../types/fiveetools.d.ts').RulesEdition} RulesEdition */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').GenericEntitySortMode} GenericEntitySortMode */
/** @typedef {import('../../../types/snapshot.d.ts').GenericEntityIndexEntry} GenericEntityIndexEntry */
/** @typedef {import('../../../types/snapshot.d.ts').SourceCatalogEntry} SourceCatalogEntry */

/** @type {readonly GenericEntitySortMode[]} */
export const GENERIC_ENTITY_SORT_MODES = Object.freeze([
  "default",
  "name-asc",
  "name-desc",
  "source-asc",
  "edition-desc",
]);

/** @type {ReadonlySet<string>} */
const GENERIC_ENTITY_SORT_MODE_SET = new Set(GENERIC_ENTITY_SORT_MODES);

/**
 * Type guard verifying whether `value` is a supported `GenericEntitySortMode`.
 * @param {unknown} value
 * @returns {value is GenericEntitySortMode}
 */
export function isGenericEntitySortMode(value) {
  return typeof value === "string" && GENERIC_ENTITY_SORT_MODE_SET.has(value);
}

/**
 * Ordered list of M5 & M6 generic entity types supported by the config-driven browser, importer, and ecosystem bridge.
 * @type {readonly GenericEntityType[]}
 */
export const DELIVERABLE_GENERIC_ENTITY_TYPES = Object.freeze([
  "item",
  "class",
  "subclass",
  "classFeature",
  "subclassFeature",
  "feat",
  "optionalfeature",
  "race",
  "background",
  "action",
  "condition",
  "table",
]);

export const BROWSABLE_GENERIC_ENTITY_TYPES = Object.freeze([
  ...DELIVERABLE_GENERIC_ENTITY_TYPES,
  ...GENERIC_ENTITY_TYPES.filter(prop => !DELIVERABLE_GENERIC_ENTITY_TYPES.includes(prop)),
]);

/** @param {GenericEntityType} prop */
export const isCatalogOnly = prop => !DELIVERABLE_GENERIC_ENTITY_TYPES.includes(prop);

/** @type {ReadonlySet<string>} */
export const BROWSABLE_GENERIC_ENTITY_SET = Object.freeze(new Set(BROWSABLE_GENERIC_ENTITY_TYPES));

/**
 * Map a Neptunium entity type to its canonical Foundry V13 top-level Document class name.
 * @param {EntityType} entityType
 * @returns {"Item" | "Actor" | "RollTable" | "JournalEntry"}
 */
export function getEntityDocumentName(entityType) {
  if (entityType === "monster") return "Actor";
  if (entityType === "table") return "RollTable";
  if (entityType === "action" || entityType === "condition") return "JournalEntry";
  return "Item";
}

/**
 * @typedef {{
 *   text?: string,
 *   source?: string | null,
 *   rulesEdition?: RulesEdition | null,
 *   library?: LibraryKind | null,
 *   pairingStatus?: PairingStatus | null,
 *   rarity?: string | null,
 *   itemType?: string | null,
 *   level?: number | null,
 *   className?: string | null,
 *   subclassShortName?: string | null,
 *   featureType?: string | null,
 *   subprop?: string | null,
 * }} GenericEntityIndexFilter
 */

/**
 * Filter a generic entity index client-side using multi-token bilingual search and category facets.
 * @param {readonly GenericEntityIndexEntry[]} entries
 * @param {GenericEntityIndexFilter} [filter]
 * @param {{ sourceCatalog?: ReadonlyMap<string, SourceCatalogEntry> | null }} [options]
 * @returns {GenericEntityIndexEntry[]}
 */
export function filterGenericEntityIndex(entries, filter = {}, options = {}) {
  const tokens = typeof filter.text === "string"
    ? filter.text
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean)
    : [];

  const sourceNorm = filter.source ? normalizeKeyPart(filter.source) : null;
  const rarityNorm = filter.rarity ? filter.rarity.trim().toLowerCase() : null;
  const itemTypeNorm = filter.itemType ? filter.itemType.trim().toUpperCase() : null;
  const classNorm = filter.className ? normalizeKeyPart(filter.className) : null;
  const subclassNorm = filter.subclassShortName ? normalizeKeyPart(filter.subclassShortName) : null;
  const featTypeNorm = filter.featureType ? filter.featureType.trim().toUpperCase() : null;
  const subpropNorm = filter.subprop ? filter.subprop.trim().toLowerCase() : null;
  const sourceCatalog = options.sourceCatalog ?? null;

  return entries.filter(entry => {
    if (filter.rulesEdition && entry.rulesEdition !== filter.rulesEdition) return false;
    if (filter.library && entry.library !== filter.library) return false;
    if (filter.pairingStatus && entry.pairingStatus !== filter.pairingStatus) return false;
    if (sourceNorm && normalizeKeyPart(entry.source) !== sourceNorm) return false;
    if (rarityNorm && (entry.rarity ?? "").toLowerCase() !== rarityNorm) return false;
    if (itemTypeNorm) {
      const code = (entry.itemType ?? "").split("|")[0]?.trim().toUpperCase() ?? "";
      if (code !== itemTypeNorm) return false;
    }
    if (typeof filter.level === "number" && entry.level !== filter.level) return false;
    if (classNorm && normalizeKeyPart(entry.className) !== classNorm) return false;
    if (subclassNorm && normalizeKeyPart(entry.subclassShortName) !== subclassNorm) return false;
    if (featTypeNorm) {
      const ftList = Array.isArray(entry.featureType) ? entry.featureType : [];
      if (!ftList.some(ft => ft.trim().toUpperCase() === featTypeNorm)) return false;
    }
    if (subpropNorm) {
      const actualSub = (entry.subprop ?? entry.prop).toLowerCase();
      if (actualSub !== subpropNorm) return false;
    }

    if (tokens.length > 0) {
      const srcInfo = sourceCatalog ? resolveSourceDisplay(entry.source, sourceCatalog) : null;
      const haystack = [
        entry.chineseName ?? "",
        entry.englishName ?? "",
        entry.source,
        srcInfo?.abbreviation ?? "",
        srcInfo?.chineseName ?? "",
        srcInfo?.englishName ?? "",
        entry.className ?? "",
        entry.subclassShortName ?? "",
        entry.rarity ?? "",
        entry.key,
      ]
        .join(" ")
        .toLowerCase();
      for (const tok of tokens) {
        if (!haystack.includes(tok)) return false;
      }
    }

    return true;
  });
}

const RARITY_SORT_ORDER = Object.freeze([
  "none",
  "common",
  "uncommon",
  "rare",
  "very rare",
  "legendary",
  "artifact",
  "varies",
  "unknown",
  "unknown (magic)",
]);

/**
 * Extract deterministic sorted facet values from a generic entity index list.
 * @param {readonly GenericEntityIndexEntry[]} entries
 */
export function extractGenericEntityFacets(entries) {
  /** @type {Set<string>} */
  const sources = new Set();
  /** @type {Set<RulesEdition>} */
  const editions = new Set();
  /** @type {Set<LibraryKind>} */
  const libraries = new Set();
  /** @type {Set<PairingStatus>} */
  const pairingStatuses = new Set();
  /** @type {Set<string>} */
  const rarities = new Set();
  /** @type {Set<string>} */
  const itemTypes = new Set();
  /** @type {Set<number>} */
  const levels = new Set();
  /** @type {Set<string>} */
  const classNames = new Set();
  /** @type {Set<string>} */
  const subclassShortNames = new Set();
  /** @type {Set<string>} */
  const featureTypes = new Set();
  /** @type {Set<string>} */
  const subprops = new Set();

  for (const e of entries) {
    if (e.source) sources.add(e.source);
    if (e.rulesEdition) editions.add(e.rulesEdition);
    if (e.library) libraries.add(e.library);
    if (e.pairingStatus) pairingStatuses.add(e.pairingStatus);
    if (e.rarity) rarities.add(e.rarity.toLowerCase());
    if (e.itemType) {
      const code = e.itemType.split("|")[0]?.trim().toUpperCase();
      if (code) itemTypes.add(code);
    }
    if (typeof e.level === "number" && Number.isInteger(e.level)) levels.add(e.level);
    if (e.className) classNames.add(e.className);
    if (e.subclassShortName) subclassShortNames.add(e.subclassShortName);
    if (Array.isArray(e.featureType)) {
      for (const ft of e.featureType) {
        if (ft) featureTypes.add(ft.trim().toUpperCase());
      }
    }
    subprops.add((e.subprop ?? e.prop).toLowerCase());
  }

  return {
    sources: [...sources].sort((a, b) => a.localeCompare(b, "en")),
    editions: [...editions].sort(),
    libraries: [...libraries].sort(),
    pairingStatuses: [...pairingStatuses].sort(),
    rarities: [...rarities].sort((a, b) => {
      const ia = RARITY_SORT_ORDER.indexOf(a);
      const ib = RARITY_SORT_ORDER.indexOf(b);
      if (ia !== -1 || ib !== -1) return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
      return a.localeCompare(b, "en");
    }),
    itemTypes: [...itemTypes].sort((a, b) => a.localeCompare(b, "en")),
    levels: [...levels].sort((a, b) => a - b),
    classNames: [...classNames].sort((a, b) => a.localeCompare(b, "en")),
    subclassShortNames: [...subclassShortNames].sort((a, b) => a.localeCompare(b, "en")),
    featureTypes: [...featureTypes].sort((a, b) => a.localeCompare(b, "en")),
    subprops: [...subprops].sort((a, b) => a.localeCompare(b, "en")),
  };
}

/**
 * Map English names to Chinese display names through one index: an entry contributes when it has both names,
 * and a name whose entries disagree on the Chinese name stays unmapped.
 * @param {readonly GenericEntityIndexEntry[]} entries
 * @returns {Map<string, string>} Keys are trimmed lowercase English names.
 */
function buildChineseNameMap(entries) {
  /** @type {Map<string, string | null>} */
  const byEnglish = new Map();
  for (const entry of entries) {
    const english = entry.englishName?.trim().toLowerCase();
    const chinese = entry.chineseName?.trim();
    if (!english || !chinese) continue;
    const previous = byEnglish.get(english);
    byEnglish.set(english, previous === undefined || previous === chinese ? chinese : null);
  }
  /** @type {Map<string, string>} */
  const names = new Map();
  for (const [english, chinese] of byEnglish) {
    if (chinese) names.set(english, chinese);
  }
  return names;
}

/**
 * Chinese display names for the parent `className` / `subclassShortName` values that subclass and
 * class-feature index entries carry in English. Class names match `class` index English names exactly.
 * `subclass` index entries carry their full English name, so a subclass short name maps only where it
 * equals that name (e.g. "Champion"); other values have no entry and callers show them raw.
 * @param {readonly GenericEntityIndexEntry[]} classEntries
 * @param {readonly GenericEntityIndexEntry[]} subclassEntries
 * @returns {{ className: ReadonlyMap<string, string>, subclassShortName: ReadonlyMap<string, string> }}
 */
export function buildParentDisplayNames(classEntries, subclassEntries) {
  return {
    className: buildChineseNameMap(classEntries),
    subclassShortName: buildChineseNameMap(subclassEntries),
  };
}

/**
 * Look up the Chinese display name of a parent class or subclass value from `buildParentDisplayNames`.
 * @param {ReadonlyMap<string, string>} names
 * @param {string | null | undefined} value
 * @returns {string | null}
 */
export function lookupParentDisplayName(names, value) {
  const key = typeof value === "string" ? value.trim().toLowerCase() : "";
  return key ? names.get(key) ?? null : null;
}

/**
 * Sort generic entity index entries deterministically without mutating the input array.
 * `"default"` ranks by search relevance while `query` is non-empty and otherwise preserves snapshot index order;
 * explicit modes keep their own order whatever the query.
 * @param {readonly GenericEntityIndexEntry[]} entries
 * @param {GenericEntitySortMode | string | null | undefined} [sortMode]
 * @param {{
 *   lang?: string,
 *   sourceCatalog?: ReadonlyMap<string, SourceCatalogEntry> | null,
 *   query?: string | null,
 *   preferredEdition?: RulesEdition | null,
 * }} [options]
 * @returns {GenericEntityIndexEntry[]}
 */
export function sortGenericEntityIndex(entries, sortMode = "default", options = {}) {
  if (!Array.isArray(entries)) return [];
  if (!isGenericEntitySortMode(sortMode) || sortMode === "default") {
    return rankEntriesByRelevance(entries, options.query, { preferredEdition: options.preferredEdition ?? null });
  }
  if (entries.length <= 1) return [...entries];

  const lang = options.lang ?? "en";
  const getSourceLabel = createSourceSortResolver(options.sourceCatalog ?? null, lang);

  /** @param {GenericEntityIndexEntry} a @param {GenericEntityIndexEntry} b */
  const compareNameAsc = (a, b) => compareLocalizedText(getEntryDisplayName(a, lang), getEntryDisplayName(b, lang), lang);
  /** @param {GenericEntityIndexEntry} a @param {GenericEntityIndexEntry} b */
  const compareEditionDesc = (a, b) => editionSortRank(a.rulesEdition) - editionSortRank(b.rulesEdition);
  /** @param {GenericEntityIndexEntry} a @param {GenericEntityIndexEntry} b */
  const compareSourceAsc = (a, b) => compareLocalizedText(getSourceLabel(a.source), getSourceLabel(b.source), lang);

  return [...entries].sort((a, b) => {
    switch (sortMode) {
      case "name-asc":
        return (
          compareNameAsc(a, b)
          || compareEditionDesc(a, b)
          || compareSourceAsc(a, b)
          || compareCodePoints(a.key, b.key)
        );
      case "name-desc":
        return (
          -compareNameAsc(a, b)
          || compareEditionDesc(a, b)
          || compareSourceAsc(a, b)
          || compareCodePoints(a.key, b.key)
        );
      case "source-asc":
        return (
          compareSourceAsc(a, b)
          || compareNameAsc(a, b)
          || compareEditionDesc(a, b)
          || compareCodePoints(a.key, b.key)
        );
      case "edition-desc":
        return (
          compareEditionDesc(a, b)
          || compareNameAsc(a, b)
          || compareSourceAsc(a, b)
          || compareCodePoints(a.key, b.key)
        );
      default:
        return compareCodePoints(a.key, b.key);
    }
  });
}
