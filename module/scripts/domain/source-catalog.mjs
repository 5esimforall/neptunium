// @ts-check

import { compareCodePoints, mapUniOriginToLibrary, normalizeKeyPart } from "./identity.mjs";
import { OFFICIAL_SOURCE_ENTRIES } from "./official-sources.mjs";

/** @typedef {import('../../../types/fiveetools.d.ts').LibraryKind} LibraryKind */
/** @typedef {import('../../../types/fiveetools.d.ts').UniCatalogSource} UniCatalogSource */
/** @typedef {import('../../../types/fiveetools.d.ts').UniVocabularies} UniVocabularies */
/** @typedef {import('../../../types/snapshot.d.ts').BrewSpellSchools} BrewSpellSchools */
/** @typedef {import('../../../types/snapshot.d.ts').ResolvedSourceDisplay} ResolvedSourceDisplay */
/** @typedef {import('../../../types/snapshot.d.ts').SourceCatalogEntry} SourceCatalogEntry */

const ZH_LOCALE_RE = /^(?:zh|cn)(?:$|[-_])/i;

const STANDARD_SCHOOL_IDS = new Set([
  "abjuration",
  "conjuration",
  "divination",
  "enchantment",
  "evocation",
  "illusion",
  "necromancy",
  "transmutation",
  "a",
  "c",
  "d",
  "e",
  "v",
  "i",
  "n",
  "t",
]);

/**
 * Pick a deterministic non-empty string when two values collide across input ordering.
 * @param {string | null | undefined} current
 * @param {string | null | undefined} candidate
 * @returns {string | null}
 */
function pickDeterministicText(current, candidate) {
  const a = typeof current === "string" ? current.trim() : "";
  const b = typeof candidate === "string" ? candidate.trim() : "";
  if (!a) return b || null;
  if (!b) return a;
  return compareCodePoints(a, b) <= 0 ? a : b;
}

/**
 * Normalize a brew `spellSchools` map (`{ key: { full, short } }`) to its named entries, sorted by key.
 * Entries without a key or a full name are dropped; `null` when nothing remains.
 * @param {unknown} raw
 * @returns {BrewSpellSchools | null}
 */
export function normalizeBrewSpellSchools(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  /** @type {Record<string, { full: string, short: string | null }>} */
  const schools = {};
  const entries = Object.entries(/** @type {Record<string, unknown>} */ (raw))
    .map(([code, def]) => [code.trim(), def])
    .sort(([a], [b]) => compareCodePoints(String(a), String(b)));
  for (const [code, def] of entries) {
    if (!code || !def || typeof def !== "object") continue;
    const record = /** @type {Record<string, unknown>} */ (def);
    const full = typeof record.full === "string" ? record.full.trim() : "";
    if (!full) continue;
    const short = typeof record.short === "string" && record.short.trim() ? record.short.trim() : null;
    schools[String(code)] = { full, short };
  }
  return Object.keys(schools).length > 0 ? Object.freeze(schools) : null;
}

/**
 * Name a homebrew spell school declared for `source`, or `null` when absent.
 * @param {ReadonlyMap<string, SourceCatalogEntry> | null | undefined} lookup
 * @param {string | null | undefined} source
 * @param {string} code
 * @returns {string | null}
 */
export function lookupBrewSpellSchoolName(lookup, source, code) {
  const key = normalizeKeyPart(source);
  if (!lookup || !key || !code) return null;
  const schools = lookup.get(key)?.spellSchools;
  if (!schools) return null;
  return schools[code]?.full ?? schools[code.toLowerCase()]?.full ?? null;
}

/**
 * Determine whether a Foundry language code represents a Chinese locale.
 * @param {unknown} lang
 * @returns {boolean}
 */
export function isChineseLocale(lang) {
  return typeof lang === "string" && ZH_LOCALE_RE.test(lang.trim());
}

/**
 * Normalize a library kind literal if valid.
 * @param {unknown} value
 * @returns {LibraryKind | undefined}
 */
function normalizeLibraryKind(value) {
  return value === "official" || value === "third-party" || value === "ours"
    ? value
    : undefined;
}

/**
 * Build a case-insensitive lookup map from built-in official 5etools books
 * overlaid with snapshot-specific `index/sources.json` entries.
 * @param {readonly SourceCatalogEntry[] | null | undefined} [snapshotEntries]
 * @returns {Map<string, SourceCatalogEntry>}
 */
export function createSourceCatalogLookup(snapshotEntries = []) {
  /** @type {Map<string, SourceCatalogEntry>} */
  const lookup = new Map();

  for (const entry of OFFICIAL_SOURCE_ENTRIES) {
    const key = normalizeKeyPart(entry.source);
    if (key) {
      lookup.set(key, entry);
    }
  }

  if (!Array.isArray(snapshotEntries)) {
    return lookup;
  }

  for (const raw of snapshotEntries) {
    if (!raw || typeof raw !== "object") continue;
    const key = normalizeKeyPart(raw.source);
    if (!key) continue;

    const source = typeof raw.source === "string" ? raw.source.trim() : "";
    const abbreviation = typeof raw.abbreviation === "string" ? raw.abbreviation.trim() : "";
    const chineseName = typeof raw.chineseName === "string" && raw.chineseName.trim() ? raw.chineseName.trim() : null;
    const englishName = typeof raw.englishName === "string" && raw.englishName.trim() ? raw.englishName.trim() : null;
    const library = normalizeLibraryKind(raw.library);
    const spellSchools = normalizeBrewSpellSchools(raw.spellSchools);

    const existing = lookup.get(key);
    if (existing) {
      lookup.set(key, {
        source: source || existing.source,
        abbreviation: abbreviation || existing.abbreviation || existing.source,
        chineseName: chineseName ?? existing.chineseName,
        englishName: englishName ?? existing.englishName,
        ...(library ?? existing.library ? { library: library ?? existing.library } : {}),
        ...(spellSchools ?? existing.spellSchools ? { spellSchools: spellSchools ?? existing.spellSchools } : {}),
      });
    } else {
      lookup.set(key, {
        source,
        abbreviation: abbreviation || source,
        chineseName,
        englishName,
        ...(library ? { library } : {}),
        ...(spellSchools ? { spellSchools } : {}),
      });
    }
  }

  return lookup;
}

/**
 * Normalize an optional book page reference to a clean display string.
 * @param {string | number | null | undefined} page
 * @returns {string}
 */
function normalizePageLabel(page) {
  if (typeof page === "number") {
    return Number.isFinite(page) && page > 0 ? String(page) : "";
  }
  if (typeof page === "string") {
    return page.trim();
  }
  return "";
}

/**
 * Resolve display abbreviation, localized full title, and hover tooltip for a 5etools `source` code.
 * @param {unknown} rawSource
 * @param {ReadonlyMap<string, SourceCatalogEntry> | null | undefined} lookup
 * @param {{
 *   lang?: string,
 *   page?: string | number | null,
 *   formatPage?: (page: string) => string,
 * }} [options]
 * @returns {ResolvedSourceDisplay}
 */
export function resolveSourceDisplay(rawSource, lookup, options = {}) {
  const source = typeof rawSource === "string" ? rawSource.trim() : "";
  const entry = source ? lookup?.get(normalizeKeyPart(source)) : undefined;

  const abbreviation = entry?.abbreviation?.trim() || source || "-";
  const chineseName = entry?.chineseName?.trim() || null;
  const englishName = entry?.englishName?.trim() || null;
  const known = Boolean(entry && (chineseName || englishName || abbreviation !== source));

  const zhMode = isChineseLocale(options.lang ?? "en");
  const fullName = zhMode
    ? (chineseName || englishName || source || "-")
    : (englishName || chineseName || source || "-");

  let tooltip;
  if (zhMode) {
    if (chineseName && englishName && normalizeKeyPart(chineseName) !== normalizeKeyPart(englishName)) {
      tooltip = `${chineseName} · ${englishName}`;
    } else {
      tooltip = chineseName || englishName || source || "-";
    }
  } else {
    tooltip = englishName || chineseName || source || "-";
  }

  const pageStr = normalizePageLabel(options.page);
  if (pageStr) {
    const pageText = typeof options.formatPage === "function"
      ? options.formatPage(pageStr)
      : `p. ${pageStr}`;
    if (pageText) {
      tooltip = `${tooltip} · ${pageText}`;
    }
  }

  return {
    source,
    abbreviation,
    chineseName,
    englishName,
    fullName,
    tooltip,
    known,
  };
}

/**
 * Format a compact `<option>` label combining abbreviation and full title.
 * @param {ResolvedSourceDisplay} display
 * @returns {string}
 */
export function formatSourceFilterOptionLabel(display) {
  if (display.fullName && normalizeKeyPart(display.fullName) !== normalizeKeyPart(display.abbreviation)) {
    return `${display.abbreviation} · ${display.fullName}`;
  }
  return display.abbreviation;
}

/**
 * Collect normalized searchable tokens (abbreviation, Chinese title, English title) for a source code.
 * @param {unknown} rawSource
 * @param {ReadonlyMap<string, SourceCatalogEntry> | null | undefined} lookup
 * @returns {string[]}
 */
export function sourceSearchTokens(rawSource, lookup) {
  const key = normalizeKeyPart(rawSource);
  if (!key || !lookup) return [];
  const entry = lookup.get(key);
  if (!entry) return [];

  /** @type {Set<string>} */
  const tokens = new Set();
  for (const value of [entry.abbreviation, entry.chineseName, entry.englishName]) {
    const normalized = normalizeKeyPart(value);
    if (normalized) {
      tokens.add(normalized);
    }
  }
  return [...tokens];
}

/**
 * Build a deterministic, snapshot-scoped `index/sources.json` directly from `5etools-uni`'s
 * `catalog/sources.json` and `catalog/vocabularies.json`.
 * @param {{
 *   usedSources: Iterable<{ source: string, library?: LibraryKind }>,
 *   catalogSources?: readonly UniCatalogSource[],
 *   vocabularies?: UniVocabularies | null,
 *   customSchoolsBySource?: ReadonlyMap<string, ReadonlySet<string>> | null,
 * }} params
 * @returns {SourceCatalogEntry[]}
 */
export function buildSnapshotSourceCatalog({
  usedSources,
  catalogSources = [],
  vocabularies = null,
  customSchoolsBySource = null,
}) {
  /** @type {Map<string, SourceCatalogEntry>} */
  const officialMap = new Map();
  for (const entry of OFFICIAL_SOURCE_ENTRIES) {
    const key = normalizeKeyPart(entry.source);
    if (key) officialMap.set(key, entry);
  }

  /** @type {Map<string, UniCatalogSource>} */
  const uniSourceMap = new Map();
  for (const entry of catalogSources) {
    const key = normalizeKeyPart(entry?.id);
    if (key && !uniSourceMap.has(key)) {
      uniSourceMap.set(key, entry);
    }
  }

  /** @type {Map<string, { full: string, short: string | null }>} */
  const customSchoolDefs = new Map();
  const rawSchools = vocabularies?.spellSchools;
  if (rawSchools && typeof rawSchools === "object") {
    for (const [schoolId, def] of Object.entries(rawSchools)) {
      if (!def || typeof def !== "object") continue;
      if (STANDARD_SCHOOL_IDS.has(schoolId.toLowerCase())) continue;
      const full = (typeof def.zh === "string" && def.zh.trim())
        || (typeof def.en === "string" && def.en.trim())
        || schoolId.trim();
      if (!full) continue;
      const short = (typeof def.short_zh === "string" && def.short_zh.trim())
        || (typeof def.short_en === "string" && def.short_en.trim())
        || (typeof def.code === "string" && def.code.trim())
        || null;
      customSchoolDefs.set(schoolId, { full, short });
      customSchoolDefs.set(schoolId.toLowerCase(), { full, short });
      if (typeof def.code === "string" && def.code.trim()) {
        customSchoolDefs.set(def.code.trim(), { full, short });
      }
    }
  }

  /** @type {Map<string, { source: string, library?: LibraryKind }>} */
  const uniqueUsed = new Map();
  for (const item of usedSources) {
    const raw = typeof item?.source === "string" ? item.source.trim() : "";
    const key = normalizeKeyPart(raw);
    if (!key) continue;
    const prev = uniqueUsed.get(key);
    const lib = normalizeLibraryKind(item?.library);
    if (!prev) {
      uniqueUsed.set(key, { source: raw, library: lib });
    } else {
      const nextSource = pickDeterministicText(prev.source, raw) ?? raw;
      const nextLib = prev.library === "official" || lib === "official"
        ? "official"
        : normalizeLibraryKind(pickDeterministicText(prev.library, lib));
      uniqueUsed.set(key, { source: nextSource, library: nextLib });
    }
  }

  /** @type {SourceCatalogEntry[]} */
  const catalog = [];
  for (const [key, used] of uniqueUsed.entries()) {
    const uniSource = uniSourceMap.get(key);
    const official = officialMap.get(key);

    const source = uniSource?.id?.trim() || used.source;
    const abbreviation = uniSource?.abbreviation?.trim()
      || official?.abbreviation
      || source;
    const chineseName = (typeof uniSource?.title?.zh === "string" && uniSource.title.zh.trim())
      || official?.chineseName
      || null;
    const englishName = (typeof uniSource?.title?.en === "string" && uniSource.title.en.trim())
      || official?.englishName
      || null;
    const library = used.library
      ?? (uniSource ? mapUniOriginToLibrary(null, uniSource) : undefined)
      ?? official?.library;

    /** @type {Record<string, { full: string, short: string | null }>} */
    const sourceSchools = {};
    const usedSchoolCodes = customSchoolsBySource?.get(key);
    if (usedSchoolCodes) {
      for (const code of usedSchoolCodes) {
        const def = customSchoolDefs.get(code) ?? customSchoolDefs.get(code.toLowerCase());
        if (def) sourceSchools[code] = def;
      }
    }
    const normalizedSchools = normalizeBrewSpellSchools(sourceSchools);

    catalog.push({
      source,
      abbreviation,
      chineseName,
      englishName,
      ...(library ? { library } : {}),
      ...(normalizedSchools ? { spellSchools: normalizedSchools } : {}),
    });
  }

  catalog.sort((a, b) => compareCodePoints(a.source, b.source));
  return catalog;
}
