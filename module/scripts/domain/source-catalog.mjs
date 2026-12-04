// @ts-check

import { compareCodePoints, normalizeKeyPart } from "./identity.mjs";
import { OFFICIAL_SOURCE_ENTRIES } from "./official-sources.mjs";

/** @typedef {import('../../../types/fiveetools.d.ts').LibraryKind} LibraryKind */
/** @typedef {import('../../../types/fiveetools.d.ts').Raw5etoolsBookMeta} Raw5etoolsBookMeta */
/** @typedef {import('../../../types/fiveetools.d.ts').Raw5etoolsSourceMeta} Raw5etoolsSourceMeta */
/** @typedef {import('../../../types/snapshot.d.ts').ResolvedSourceDisplay} ResolvedSourceDisplay */
/** @typedef {import('../../../types/snapshot.d.ts').SourceCatalogEntry} SourceCatalogEntry */
/** @typedef {import('../../../types/snapshot.d.ts').BrewSpellSchools} BrewSpellSchools */

const HAN_SCRIPT_RE = /\p{Script=Han}/u;
const ZH_LOCALE_RE = /^(?:zh|cn)(?:$|[-_])/i;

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
 * Normalize a brew `_meta.spellSchools` map (`{ TP: { full, short, color } }`) to its named codes, sorted by code.
 * Entries without a code or a full name are dropped; `null` when nothing remains.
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
 * Name a homebrew spell school as declared by the brew file of `source`, or `null` when it declares none.
 * @param {ReadonlyMap<string, SourceCatalogEntry> | null | undefined} lookup
 * @param {string | null | undefined} source
 * @param {string} code
 * @returns {string | null}
 */
export function lookupBrewSpellSchoolName(lookup, source, code) {
  const key = normalizeKeyPart(source);
  if (!lookup || !key || !code) return null;
  return lookup.get(key)?.spellSchools?.[code]?.full ?? null;
}

/**
 * Merge brew spell school maps, keeping the code-point-first full name per code so builds are deterministic.
 * @param {BrewSpellSchools | null | undefined} current
 * @param {BrewSpellSchools | null | undefined} candidate
 * @returns {BrewSpellSchools | null}
 */
function mergeBrewSpellSchools(current, candidate) {
  if (!current) return candidate ?? null;
  if (!candidate) return current;
  /** @type {Record<string, { full: string, short: string | null }>} */
  const merged = { ...current };
  for (const [code, def] of Object.entries(candidate)) {
    const prev = merged[code];
    if (!prev || compareCodePoints(def.full, prev.full) < 0) merged[code] = def;
  }
  return normalizeBrewSpellSchools(merged);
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
 * Build a deterministic, snapshot-scoped `index/sources.json` catalog covering all sources
 * referenced by the snapshot's spell and monster indexes.
 * @param {{
 *   usedSources: Iterable<{ source: string, library?: LibraryKind }>,
 *   englishBooks?: readonly Raw5etoolsBookMeta[],
 *   chineseBooks?: readonly Raw5etoolsBookMeta[],
 *   sourceMetas?: readonly { sourceMeta: Raw5etoolsSourceMeta, library?: LibraryKind, spellSchools?: BrewSpellSchools | null }[],
 * }} params
 * @returns {SourceCatalogEntry[]}
 */
export function buildSnapshotSourceCatalog({
  usedSources,
  englishBooks = [],
  chineseBooks = [],
  sourceMetas = [],
}) {
  /** @type {Map<string, SourceCatalogEntry>} */
  const officialMap = new Map();
  for (const entry of OFFICIAL_SOURCE_ENTRIES) {
    const key = normalizeKeyPart(entry.source);
    if (key) officialMap.set(key, entry);
  }

  /** @type {Map<string, { name: string | null, engName: string | null }>} */
  const enBookMap = new Map();
  for (const book of englishBooks) {
    const key = normalizeKeyPart(book?.source);
    if (!key) continue;
    const prev = enBookMap.get(key);
    enBookMap.set(key, {
      name: pickDeterministicText(prev?.name, book?.name),
      engName: pickDeterministicText(prev?.engName, book?.ENG_name),
    });
  }

  /** @type {Map<string, { name: string | null, engName: string | null }>} */
  const zhBookMap = new Map();
  for (const book of chineseBooks) {
    const key = normalizeKeyPart(book?.source);
    if (!key) continue;
    const prev = zhBookMap.get(key);
    zhBookMap.set(key, {
      name: pickDeterministicText(prev?.name, book?.name),
      engName: pickDeterministicText(prev?.engName, book?.ENG_name),
    });
  }

  /** @type {Map<string, { abbreviation: string | null, full: string | null, library?: LibraryKind, spellSchools: BrewSpellSchools | null }>} */
  const metaMap = new Map();
  for (const item of sourceMetas) {
    const meta = item?.sourceMeta;
    const key = normalizeKeyPart(meta?.json);
    if (!key) continue;
    const prev = metaMap.get(key);
    const lib = normalizeLibraryKind(item?.library);
    metaMap.set(key, {
      abbreviation: pickDeterministicText(prev?.abbreviation, meta?.abbreviation),
      full: pickDeterministicText(prev?.full, meta?.full),
      library: normalizeLibraryKind(pickDeterministicText(prev?.library, lib)),
      spellSchools: mergeBrewSpellSchools(prev?.spellSchools, item?.spellSchools),
    });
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
    const official = officialMap.get(key);
    const enBook = enBookMap.get(key);
    const zhBook = zhBookMap.get(key);
    const meta = metaMap.get(key);

    const metaFull = meta?.full?.trim() || "";
    const brewChineseName = metaFull && HAN_SCRIPT_RE.test(metaFull) ? metaFull : null;
    const brewEnglishName = metaFull && !HAN_SCRIPT_RE.test(metaFull) ? metaFull : null;

    const abbreviation = meta?.abbreviation?.trim()
      || official?.abbreviation
      || used.source;
    const chineseName = brewChineseName
      || zhBook?.name
      || official?.chineseName
      || null;
    const englishName = enBook?.name
      || zhBook?.engName
      || brewEnglishName
      || official?.englishName
      || null;
    const library = used.library ?? meta?.library ?? official?.library;

    catalog.push({
      source: used.source,
      abbreviation,
      chineseName,
      englishName,
      ...(library ? { library } : {}),
      ...(meta?.spellSchools ? { spellSchools: meta.spellSchools } : {}),
    });
  }

  catalog.sort((a, b) => compareCodePoints(a.source, b.source));
  return catalog;
}
