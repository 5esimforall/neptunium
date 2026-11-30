// @ts-check

import { compareAuditRows } from "./audit-csv.mjs";
import {
  chooseShardBucketCount,
  compareCodePoints,
  normalizeKeyPart,
  shardBucket,
} from "../identity.mjs";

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
      withSideData,
    },
  };
}
