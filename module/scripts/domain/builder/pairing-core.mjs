// @ts-check

import { compareAuditRows } from "./audit-csv.mjs";
import {
  chooseShardBucketCount,
  compareCodePoints,
  normalizeKeyPart,
  shardBucket,
} from "../identity.mjs";
import { extractInlineSideData, mergeSideDataDefinitions } from "../side-data.mjs";

/** @typedef {import('../../../../types/fiveetools.d.ts').LibraryKind} LibraryKind */
/** @typedef {import('../../../../types/fiveetools.d.ts').PairingStatus} PairingStatus */
/** @typedef {import('../../../../types/fiveetools.d.ts').Raw5etoolsBookMeta} Raw5etoolsBookMeta */
/** @typedef {import('../../../../types/snapshot.d.ts').PairingAuditRow} PairingAuditRow */
/** @typedef {import('../../../../types/snapshot.d.ts').SnapshotCounts} SnapshotCounts */

/**
 * Build a lookup key `(norm(source), norm(name))` for exact zero-guess pairing.
 * @param {string} source
 * @param {string} name
 * @returns {string}
 */
export function buildLookupPairKey(source, name) {
  return `${normalizeKeyPart(source)}|${normalizeKeyPart(name)}`;
}

/**
 * Check whether two numeric `page` values disagree when both are positive integers.
 * @param {{ page?: unknown } | null | undefined} cn
 * @param {{ page?: unknown } | null | undefined} en
 * @returns {boolean}
 */
export function hasPageMismatch(cn, en) {
  return (
    typeof cn?.page === "number"
    && cn.page > 0
    && typeof en?.page === "number"
    && en.page > 0
    && cn.page !== en.page
  );
}

/**
 * Index records by lookup key and separate unique entries from duplicate keys.
 * @template T
 * @param {readonly T[]} items
 * @param {(item: T) => string | null} getKey
 * @returns {{ unique: Map<string, T>, duplicates: Map<string, T[]> }}
 */
export function partitionByUniqueKey(items, getKey) {
  /** @type {Map<string, T[]>} */
  const grouped = new Map();
  for (const item of items) {
    const key = getKey(item);
    if (!key) continue;
    const list = grouped.get(key) ?? [];
    list.push(item);
    grouped.set(key, list);
  }
  /** @type {Map<string, T>} */
  const unique = new Map();
  /** @type {Map<string, T[]>} */
  const duplicates = new Map();
  for (const [key, list] of grouped.entries()) {
    if (list.length === 1) {
      unique.set(key, list[0]);
    } else {
      duplicates.set(key, list);
    }
  }
  return { unique, duplicates };
}

/**
 * Partition Chinese records for one library by primary lookup key, rescuing same-`ENG_name`
 * homebrew entries (`ours`, or `zh-only` `third-party` with no English upstream match) whose
 * normalized Chinese names uniquely distinguish each version (e.g. `糖分冲刺` vs `糖分冲刺（2）`).
 * @template T
 * @param {{
 *   records: readonly T[],
 *   library: LibraryKind,
 *   getPrimaryKey: (item: T) => string | null,
 *   getChineseDisambiguationKey: (item: T) => string | null,
 *   hasEnglishUpstreamMatch?: (primaryKey: string) => boolean,
 * }} params
 * @returns {{
 *   resolved: Array<{ primaryKey: string, item: T, disambiguated: boolean }>,
 *   conflicts: T[],
 * }}
 */
export function partitionChineseRecordsWithDisambiguation({
  records,
  library,
  getPrimaryKey,
  getChineseDisambiguationKey,
  hasEnglishUpstreamMatch,
}) {
  const { unique, duplicates } = partitionByUniqueKey(records, getPrimaryKey);
  /** @type {Array<{ primaryKey: string, item: T, disambiguated: boolean }>} */
  const resolved = [];
  /** @type {T[]} */
  const conflicts = [];

  for (const [primaryKey, item] of unique.entries()) {
    resolved.push({ primaryKey, item, disambiguated: false });
  }

  for (const [primaryKey, group] of duplicates.entries()) {
    const canDisambiguate = library === "ours"
      || (library === "third-party" && !hasEnglishUpstreamMatch?.(primaryKey));

    if (!canDisambiguate) {
      conflicts.push(...group);
      continue;
    }

    const { unique: zhUnique, duplicates: zhDuplicates } = partitionByUniqueKey(
      group,
      getChineseDisambiguationKey,
    );
    for (const item of zhUnique.values()) {
      resolved.push({ primaryKey, item, disambiguated: true });
    }
    for (const dupGroup of zhDuplicates.values()) {
      conflicts.push(...dupGroup);
    }
  }

  return { resolved, conflicts };
}

/**
 * Index `sideData` records by `(norm(source), norm(name))` and optional `ENG_name`,
 * preserving separate generic-English vs Chinese-specific maps so both `bilingual`, `en-only`,
 * and `zh-only` (including disambiguated `ours` revisions) resolve cleanly without cross-bleeding.
 * @template {{ source?: string, name?: string, ENG_name?: string }} TSide
 * @param {readonly TSide[]} sideDataEntries
 * @returns {{
 *   resolve: (params: {
 *     source: string,
 *     englishName?: string | null,
 *     chineseName?: string | null,
 *     englishRaw?: Record<string, unknown> | null,
 *     chineseRaw?: Record<string, unknown> | null,
 *     disambiguated?: boolean,
 *   }) => TSide | null,
 * }}
 */
export function createPairKeySideDataResolver(sideDataEntries) {
  /** @type {Map<string, Record<string, unknown>>} */
  const byExactName = new Map();
  /** @type {Map<string, Record<string, unknown>>} */
  const byUnqualifiedEng = new Map();

  for (const sd of sideDataEntries) {
    if (!sd || typeof sd !== "object") continue;
    const src = typeof sd.source === "string" ? sd.source.trim() : "";
    if (!src) continue;
    const rawName = typeof sd.name === "string" ? sd.name.trim() : "";
    const engName = typeof sd.ENG_name === "string" ? sd.ENG_name.trim() : "";
    if (!rawName && !engName) continue;

    const sdRec = /** @type {Record<string, unknown>} */ (sd);
    if (rawName) {
      const k = buildLookupPairKey(src, rawName);
      byExactName.set(k, mergeSideDataDefinitions(byExactName.get(k), sdRec) ?? sdRec);
    }
    if (engName) {
      const enKey = buildLookupPairKey(src, engName);
      if (!rawName || normalizeKeyPart(rawName) === normalizeKeyPart(engName)) {
        byExactName.set(enKey, mergeSideDataDefinitions(byExactName.get(enKey), sdRec) ?? sdRec);
      } else {
        byUnqualifiedEng.set(enKey, mergeSideDataDefinitions(byUnqualifiedEng.get(enKey), sdRec) ?? sdRec);
      }
    }
  }

  return {
    resolve({
      source,
      englishName = null,
      chineseName = null,
      englishRaw = null,
      chineseRaw = null,
      disambiguated = false,
    }) {
      const enKey = englishName ? buildLookupPairKey(source, englishName) : null;
      const zhKey = chineseName ? buildLookupPairKey(source, chineseName) : null;

      /** @type {Record<string, unknown> | null} */
      let external = null;
      if (enKey) {
        external = byExactName.get(enKey) ?? null;
        if (!disambiguated) {
          external = mergeSideDataDefinitions(external, byUnqualifiedEng.get(enKey) ?? null);
        }
      }
      if (zhKey && zhKey !== enKey) {
        external = mergeSideDataDefinitions(external, byExactName.get(zhKey) ?? null);
      }

      const inline = mergeSideDataDefinitions(
        extractInlineSideData(englishRaw),
        extractInlineSideData(chineseRaw),
      );
      return /** @type {TSide | null} */ (mergeSideDataDefinitions(external, inline));
    },
  };
}

/**
 * Build `(norm(source) -> Raw5etoolsBookMeta)` lookup map preserving first-seen entries.
 * @param {readonly Raw5etoolsBookMeta[]} books
 * @returns {Map<string, Raw5etoolsBookMeta>}
 */
export function buildBookLookupMap(books) {
  /** @type {Map<string, Raw5etoolsBookMeta>} */
  const bookMap = new Map();
  for (const book of books) {
    const code = normalizeKeyPart(book?.source);
    if (code && !bookMap.has(code)) {
      bookMap.set(code, book);
    }
  }
  return bookMap;
}

/**
 * Create an audit row accumulator that tracks total conflict rows.
 * @returns {{
 *   audit: PairingAuditRow[],
 *   pushAudit: (row: PairingAuditRow) => void,
 *   getConflictCount: () => number,
 * }}
 */
export function createAuditCollector() {
  /** @type {PairingAuditRow[]} */
  const audit = [];
  let conflictCount = 0;
  return {
    audit,
    pushAudit(row) {
      if (row.status === "conflict") conflictCount += 1;
      audit.push(row);
    },
    getConflictCount: () => conflictCount,
  };
}

/**
 * Create pre-seeded Chinese library partition buckets (`official`, `third-party`, `ours`).
 * @template T
 * @returns {Map<LibraryKind, T[]>}
 */
export function createChineseLibraryBuckets() {
  return new Map([
    ["official", []],
    ["third-party", []],
    ["ours", []],
  ]);
}

/**
 * Normalize a dataset record's `library` tag into one of the three Chinese pairing tracks (`official`, `third-party`, `ours`).
 * @param {unknown} rawLibrary
 * @returns {LibraryKind}
 */
export function normalizeChineseLibrary(rawLibrary) {
  if (rawLibrary === "official" || rawLibrary === "third-party" || rawLibrary === "ours") {
    return rawLibrary;
  }
  if (rawLibrary === "english") {
    return "official";
  }
  return "third-party";
}

/**
 * Execute the standardized zero-guess 3-track pairing pipeline (`official` -> `third-party` -> `ours`)
 * with disambiguated Chinese homebrews, English uniqueness/conflict tracking, and audit emission.
 * @template TEn, TCn
 * @param {{
 *   prop: string,
 *   validEnglish: readonly TEn[],
 *   chineseByLib: ReadonlyMap<LibraryKind, readonly TCn[]>,
 *   getEnglishKey: (item: TEn) => string | null,
 *   getChinesePrimaryKey: (item: TCn) => string | null,
 *   getChineseDisambiguationKey: (item: TCn) => string | null,
 *   getEnglishMeta: (item: TEn) => { source: string, englishName: string },
 *   getChineseMeta: (item: TCn) => { source: string, chineseName: string, englishNameFallback: string },
 *   pushAudit: (row: PairingAuditRow) => void,
 *   checkConflict?: (cnItem: TCn, enItem: TEn, lib: LibraryKind) => string | null,
 *   emitBilingual: (params: { lookupKey: string, library: LibraryKind, englishItem: TEn, chineseItem: TCn }) => boolean,
 *   emitZhOnly: (params: { lookupKey: string, library: LibraryKind, chineseItem: TCn, disambiguated: boolean, reason: string }) => boolean,
 *   emitEnOnly: (params: { lookupKey: string, englishItem: TEn, auditNotes: string[] }) => boolean,
 *   enOnlyDefaultReason?: string,
 *   enOnlyAuditLibrary?: LibraryKind | "english",
 *   enOnlyAuditUsesFirstNote?: boolean,
 * }} params
 */
export function runThreeTrackPairing({
  prop,
  validEnglish,
  chineseByLib,
  getEnglishKey,
  getChinesePrimaryKey,
  getChineseDisambiguationKey,
  getEnglishMeta,
  getChineseMeta,
  pushAudit,
  checkConflict,
  emitBilingual,
  emitZhOnly,
  emitEnOnly,
  enOnlyDefaultReason = "no-chinese-match",
  enOnlyAuditLibrary = "english",
  enOnlyAuditUsesFirstNote = false,
}) {
  const { unique: englishUnique, duplicates: englishDuplicates } = partitionByUniqueKey(
    validEnglish,
    getEnglishKey,
  );

  for (const dups of englishDuplicates.values()) {
    for (const enItem of dups) {
      const enMeta = getEnglishMeta(enItem);
      pushAudit({
        library: "english",
        source: enMeta.source,
        prop,
        chineseName: "",
        englishName: enMeta.englishName,
        status: "conflict",
        reason: "english-identity-not-unique",
      });
    }
  }

  /** @type {Set<string>} */
  const matchedEnglishKeys = new Set();
  /** @type {Map<string, string[]>} */
  const englishAuditNotes = new Map();

  for (const lib of /** @type {const} */ (["official", "third-party", "ours"])) {
    const records = chineseByLib.get(lib) ?? [];
    const { resolved: cnResolved, conflicts: cnConflicts } = partitionChineseRecordsWithDisambiguation({
      records,
      library: lib,
      getPrimaryKey: getChinesePrimaryKey,
      getChineseDisambiguationKey,
      hasEnglishUpstreamMatch: lookupKey => englishUnique.has(lookupKey) || englishDuplicates.has(lookupKey),
    });

    for (const cnItem of cnConflicts) {
      const cnMeta = getChineseMeta(cnItem);
      pushAudit({
        library: lib,
        source: cnMeta.source,
        prop,
        chineseName: cnMeta.chineseName,
        englishName: cnMeta.englishNameFallback,
        status: "conflict",
        reason: "chinese-identity-not-unique",
      });
    }

    for (const { primaryKey: lookupKey, item: cnItem, disambiguated } of cnResolved) {
      const cnMeta = getChineseMeta(cnItem);

      if (lib === "ours") {
        const reason = "local-homebrew-no-english-upstream";
        if (emitZhOnly({ lookupKey, library: "ours", chineseItem: cnItem, disambiguated, reason })) {
          pushAudit({
            library: "ours",
            source: cnMeta.source,
            prop,
            chineseName: cnMeta.chineseName,
            englishName: cnMeta.englishNameFallback,
            status: "zh-only",
            reason,
          });
        }
        continue;
      }

      if (englishDuplicates.has(lookupKey)) {
        pushAudit({
          library: lib,
          source: cnMeta.source,
          prop,
          chineseName: cnMeta.chineseName,
          englishName: cnMeta.englishNameFallback,
          status: "conflict",
          reason: "english-identity-not-unique",
        });
        continue;
      }

      const enItem = englishUnique.get(lookupKey);
      if (!enItem) {
        const reason = "no-english-upstream-match";
        if (emitZhOnly({ lookupKey, library: lib, chineseItem: cnItem, disambiguated, reason })) {
          pushAudit({
            library: lib,
            source: cnMeta.source,
            prop,
            chineseName: cnMeta.chineseName,
            englishName: cnMeta.englishNameFallback,
            status: "zh-only",
            reason,
          });
        }
        continue;
      }

      const conflictReason = checkConflict ? checkConflict(cnItem, enItem, lib) : null;
      if (conflictReason) {
        const enMeta = getEnglishMeta(enItem);
        pushAudit({
          library: lib,
          source: cnMeta.source,
          prop,
          chineseName: cnMeta.chineseName,
          englishName: enMeta.englishName,
          status: "conflict",
          reason: conflictReason,
        });
        const notes = englishAuditNotes.get(lookupKey) ?? [];
        notes.push(`pairing-conflict:${conflictReason}`);
        englishAuditNotes.set(lookupKey, notes);
        continue;
      }

      if (emitBilingual({ lookupKey, library: lib, englishItem: enItem, chineseItem: cnItem })) {
        matchedEnglishKeys.add(lookupKey);
      }
    }
  }

  for (const [lookupKey, enItem] of englishUnique.entries()) {
    if (matchedEnglishKeys.has(lookupKey)) continue;
    const enMeta = getEnglishMeta(enItem);
    const notes = englishAuditNotes.get(lookupKey) ?? [];
    const auditNotes = notes.length > 0 ? notes : [enOnlyDefaultReason];
    if (emitEnOnly({ lookupKey, englishItem: enItem, auditNotes })) {
      pushAudit({
        library: enOnlyAuditLibrary,
        source: enMeta.source,
        prop,
        chineseName: "",
        englishName: enMeta.englishName,
        status: "en-only",
        reason: enOnlyAuditUsesFirstNote ? auditNotes[0] : enOnlyDefaultReason,
      });
    }
  }
}

/**
 * Assign deterministic shard buckets, build sorted index & shard maps, sort audit rows,
 * and tally pairing counts for any emitted dataset.
 * @template {{ key: string, bucket: string, pairingStatus: PairingStatus, hasSideData?: boolean }} TIndex
 * @template TRecord
 * @param {{
 *   emitted: ReadonlyMap<string, { index: TIndex, record: TRecord }>,
 *   audit: PairingAuditRow[],
 *   conflictCount: number,
 *   bucketCount: number | "adaptive",
 * }} params
 * @returns {{
 *   bucketCount: number,
 *   index: TIndex[],
 *   shards: Map<string, Record<string, TRecord>>,
 *   audit: PairingAuditRow[],
 *   counts: SnapshotCounts,
 * }}
 */
export function finalizePairedDataset({
  emitted,
  audit,
  conflictCount,
  bucketCount,
}) {
  const resolvedBucketCount = bucketCount === "adaptive"
    ? chooseShardBucketCount(emitted.size)
    : bucketCount;

  const index = [...emitted.values()]
    .map(item => (/** @type {TIndex} */ ({
      ...item.index,
      bucket: shardBucket(item.index.key, resolvedBucketCount),
    })))
    .sort((a, b) => compareCodePoints(a.key, b.key));

  /** @type {Map<string, Record<string, TRecord>>} */
  const shards = new Map();
  let bilingual = 0;
  let enOnly = 0;
  let zhOnly = 0;
  let withSideData = 0;

  for (const item of index) {
    const full = emitted.get(item.key);
    if (full) {
      let bucketObj = shards.get(item.bucket);
      if (!bucketObj) {
        bucketObj = {};
        shards.set(item.bucket, bucketObj);
      }
      bucketObj[item.key] = full.record;
    }

    if (item.pairingStatus === "bilingual") bilingual += 1;
    else if (item.pairingStatus === "en-only") enOnly += 1;
    else if (item.pairingStatus === "zh-only") zhOnly += 1;
    if (item.hasSideData) withSideData += 1;
  }

  audit.sort(compareAuditRows);
  const skipped = audit.filter(row => row.status === "skipped").length;

  return {
    bucketCount: resolvedBucketCount,
    index,
    shards,
    audit,
    counts: {
      total: index.length,
      bilingual,
      enOnly,
      zhOnly,
      conflicts: conflictCount,
      ...(skipped ? { skipped } : {}),
      withSideData,
    },
  };
}
