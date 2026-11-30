// @ts-check

import {
  buildMonsterCanonicalKey,
  chooseShardBucketCount,
  normalizeKeyPart,
  resolveRulesEdition,
  shardBucket,
} from "../identity.mjs";
import { expandMonsterCopies } from "./copy-expander.mjs";

/** @typedef {import('../../../../types/fiveetools.d.ts').LibraryKind} LibraryKind */
/** @typedef {import('../../../../types/fiveetools.d.ts').LoadedMonsterRecord} LoadedMonsterRecord */
/** @typedef {import('../../../../types/fiveetools.d.ts').PairingStatus} PairingStatus */
/** @typedef {import('../../../../types/fiveetools.d.ts').Raw5etoolsBookMeta} Raw5etoolsBookMeta */
/** @typedef {import('../../../../types/fiveetools.d.ts').Raw5etoolsLegendaryGroup} Raw5etoolsLegendaryGroup */
/** @typedef {import('../../../../types/fiveetools.d.ts').Raw5etoolsMonster} Raw5etoolsMonster */
/** @typedef {import('../../../../types/fiveetools.d.ts').Raw5etoolsMonsterTemplate} Raw5etoolsMonsterTemplate */
/** @typedef {import('../../../../types/fiveetools.d.ts').Raw5etoolsSideDataMonster} Raw5etoolsSideDataMonster */
/** @typedef {import('../../../../types/snapshot.d.ts').MonsterIndexEntry} MonsterIndexEntry */
/** @typedef {import('../../../../types/snapshot.d.ts').MonsterShardRecord} MonsterShardRecord */
/** @typedef {import('../../../../types/snapshot.d.ts').PairedMonsterDataset} PairedMonsterDataset */
/** @typedef {import('../../../../types/snapshot.d.ts').PairingAuditRow} PairingAuditRow */

/**
 * Deterministic code-point comparator (locale-independent across platforms).
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
function compareCodePoints(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Build lookup key `(norm(source), norm(name))`.
 * @param {string} source
 * @param {string} name
 * @returns {string}
 */
function buildLookupPairKey(source, name) {
  return `${normalizeKeyPart(source)}|${normalizeKeyPart(name)}`;
}

/**
 * Normalize 5etools CR value (`string` or `{ cr }`) into display string and numeric value.
 * @param {unknown} rawCr
 * @returns {{ label: string, numeric: number | null }}
 */
function extractCrSummary(rawCr) {
  const str = typeof rawCr === "string"
    ? rawCr.trim()
    : (rawCr && typeof rawCr === "object" && typeof (/** @type {Record<string, unknown>} */ (rawCr)).cr === "string"
      ? String((/** @type {Record<string, unknown>} */ (rawCr)).cr).trim()
      : "");
  if (!str) return { label: "", numeric: null };
  if (str.includes("/")) {
    const [numStr, denStr] = str.split("/");
    const num = Number(numStr);
    const den = Number(denStr);
    if (Number.isFinite(num) && Number.isFinite(den) && den > 0) {
      return { label: str, numeric: num / den };
    }
  }
  const n = Number(str);
  return { label: str, numeric: Number.isFinite(n) ? n : null };
}

/**
 * Normalize 5etools creature `type` (`string` or `{ type, ... }`) into primary lowercase string.
 * @param {unknown} rawType
 * @returns {string}
 */
function extractCreatureType(rawType) {
  if (typeof rawType === "string") return normalizeKeyPart(rawType);
  if (rawType && typeof rawType === "object") {
    const t = (/** @type {Record<string, unknown>} */ (rawType)).type;
    if (typeof t === "string") return normalizeKeyPart(t);
    if (t && typeof t === "object" && Array.isArray((/** @type {Record<string, unknown>} */ (t)).choose)) {
      const choices = /** @type {unknown[]} */ ((/** @type {Record<string, unknown>} */ (t)).choose);
      return normalizeKeyPart(choices[0]);
    }
  }
  return "";
}

/**
 * Check whether two numeric `page` values disagree when both are positive integers.
 * @param {Raw5etoolsMonster} cn
 * @param {Raw5etoolsMonster} en
 * @returns {boolean}
 */
function hasPageMismatch(cn, en) {
  return (
    typeof cn.page === "number"
    && cn.page > 0
    && typeof en.page === "number"
    && en.page > 0
    && cn.page !== en.page
  );
}

/**
 * Index records by lookup key and partition unique keys vs duplicates.
 * @template T
 * @param {readonly T[]} items
 * @param {(item: T) => string | null} getKey
 * @returns {{ unique: Map<string, T>, duplicates: Map<string, T[]> }}
 */
function partitionByUniqueKey(items, getKey) {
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
 * Index legendaryGroup records by `(norm(source), norm(name))` and `(norm(source), norm(ENG_name))`.
 * @param {readonly Raw5etoolsLegendaryGroup[]} groups
 * @returns {Map<string, Raw5etoolsLegendaryGroup>}
 */
function indexLegendaryGroups(groups) {
  /** @type {Map<string, Raw5etoolsLegendaryGroup>} */
  const map = new Map();
  for (const group of groups) {
    if (!group?.source || !group?.name) continue;
    map.set(buildLookupPairKey(group.source, group.name), group);
    if (group.ENG_name) {
      map.set(buildLookupPairKey(group.source, group.ENG_name), group);
    }
  }
  return map;
}

/**
 * Resolve optional paired `legendaryGroup` object attached to a monster shard.
 * @param {Raw5etoolsMonster | null} english
 * @param {Raw5etoolsMonster | null} chinese
 * @param {Map<string, Raw5etoolsLegendaryGroup>} enLegMap
 * @param {Map<string, Raw5etoolsLegendaryGroup>} cnLegMap
 * @returns {MonsterShardRecord["legendaryGroup"]}
 */
function resolveMonsterLegendaryGroup(english, chinese, enLegMap, cnLegMap) {
  const ref = english?.legendaryGroup ?? chinese?.legendaryGroup;
  if (!ref?.source || !ref?.name) return null;

  const enLookup = buildLookupPairKey(ref.source, ref.name);
  const enGroup = enLegMap.get(enLookup) ?? null;

  const cnRef = chinese?.legendaryGroup ?? ref;
  const cnLookup = cnRef?.source && cnRef?.name ? buildLookupPairKey(cnRef.source, cnRef.name) : enLookup;
  const cnGroup = cnLegMap.get(cnLookup) ?? cnLegMap.get(enLookup) ?? null;

  if (!enGroup && !cnGroup) return null;
  return { english: enGroup, chinese: cnGroup };
}

/**
 * Expand `_copy`/`_mod` independently and strictly pair English and Chinese bestiary entries
 * without fuzzy similarity guessing.
 * @param {{
 *   englishEntries: LoadedMonsterRecord[],
 *   chineseEntries: LoadedMonsterRecord[],
 *   englishTemplates?: Raw5etoolsMonsterTemplate[],
 *   chineseTemplates?: Raw5etoolsMonsterTemplate[],
 *   englishLegendaryGroups?: Raw5etoolsLegendaryGroup[],
 *   chineseLegendaryGroups?: Raw5etoolsLegendaryGroup[],
 *   sideDataEntries?: Raw5etoolsSideDataMonster[],
 *   books?: Raw5etoolsBookMeta[],
 *   bucketCount?: number | "adaptive",
 * }} params
 * @returns {PairedMonsterDataset}
 */
export function pairMonsterDataset({
  englishEntries,
  chineseEntries,
  englishTemplates = [],
  chineseTemplates = [],
  englishLegendaryGroups = [],
  chineseLegendaryGroups = [],
  sideDataEntries = [],
  books = [],
  bucketCount = 256,
}) {
  /** @type {Map<string, Raw5etoolsBookMeta>} */
  const bookMap = new Map();
  for (const book of books) {
    const code = normalizeKeyPart(book?.source);
    if (code && !bookMap.has(code)) {
      bookMap.set(code, book);
    }
  }

  /** @type {PairingAuditRow[]} */
  const audit = [];
  let conflictCount = 0;

  /** @param {PairingAuditRow} row */
  function pushAudit(row) {
    if (row.status === "conflict") conflictCount += 1;
    audit.push(row);
  }

  const enExpandedRes = expandMonsterCopies(englishEntries, englishTemplates);
  const cnExpandedRes = expandMonsterCopies(chineseEntries, chineseTemplates);
  for (const row of enExpandedRes.skipped) pushAudit(row);
  for (const row of cnExpandedRes.skipped) pushAudit(row);

  /** @type {Map<string, Raw5etoolsSideDataMonster>} */
  const sideDataMap = new Map();
  for (const sd of sideDataEntries) {
    if (!sd?.name || !sd?.source) continue;
    sideDataMap.set(buildLookupPairKey(sd.source, sd.name), sd);
  }

  const enLegMap = indexLegendaryGroups(englishLegendaryGroups);
  const cnLegMap = indexLegendaryGroups(chineseLegendaryGroups);

  /** @type {LoadedMonsterRecord[]} */
  const validEnglish = [];
  for (const rec of enExpandedRes.expanded) {
    const raw = rec?.raw;
    if (!raw?.name || !raw?.source) {
      pushAudit({
        library: "english",
        source: String(raw?.source ?? ""),
        prop: "monster",
        chineseName: "",
        englishName: String(raw?.name ?? ""),
        status: "skipped",
        reason: "missing-name-or-source",
      });
      continue;
    }
    validEnglish.push(rec);
  }

  const { unique: englishUnique, duplicates: englishDuplicates } = partitionByUniqueKey(
    validEnglish,
    rec => buildLookupPairKey(rec.raw.source, rec.raw.name),
  );

  for (const dups of englishDuplicates.values()) {
    for (const rec of dups) {
      pushAudit({
        library: "english",
        source: rec.raw.source,
        prop: "monster",
        chineseName: "",
        englishName: rec.raw.name,
        status: "conflict",
        reason: "english-identity-not-unique",
      });
    }
  }

  /** @type {Map<LibraryKind, LoadedMonsterRecord[]>} */
  const chineseByLib = new Map([
    ["official", []],
    ["third-party", []],
    ["ours", []],
  ]);

  for (const rec of cnExpandedRes.expanded) {
    const raw = rec?.raw;
    const lib = rec.library === "english" ? "official" : rec.library;
    if (!raw?.name || !raw?.source) {
      pushAudit({
        library: lib,
        source: String(raw?.source ?? ""),
        prop: "monster",
        chineseName: String(raw?.name ?? ""),
        englishName: String(raw?.ENG_name ?? ""),
        status: "skipped",
        reason: "missing-name-or-source",
      });
      continue;
    }
    chineseByLib.get(lib)?.push(rec);
  }

  /** @type {Map<string, { index: MonsterIndexEntry, record: MonsterShardRecord }>} */
  const emitted = new Map();
  /** @type {Set<string>} */
  const matchedEnglishKeys = new Set();
  /** @type {Map<string, string[]>} */
  const englishAuditNotes = new Map();

  /**
   * Emit one canonical monster record into the output maps.
   * @param {{
   *   key: string,
   *   library: LibraryKind,
   *   pairingStatus: PairingStatus,
   *   english: Raw5etoolsMonster | null,
   *   chinese: Raw5etoolsMonster | null,
   *   sourceMeta: import('../../../../types/fiveetools.d.ts').Raw5etoolsSourceMeta | null,
   *   auditNotes?: string[],
   * }} params
   */
  function emitMonster({ key, library, pairingStatus, english, chinese, sourceMeta, auditNotes = [] }) {
    if (emitted.has(key)) {
      pushAudit({
        library,
        source: (chinese ?? english)?.source ?? "",
        prop: "monster",
        chineseName: chinese?.name ?? "",
        englishName: english?.name ?? chinese?.ENG_name ?? "",
        status: "conflict",
        reason: "duplicate-canonical-key",
      });
      return false;
    }

    const primary = english ?? chinese;
    if (!primary) return false;

    const source = primary.source;
    const bookMeta = bookMap.get(normalizeKeyPart(source)) ?? null;
    const rulesEdition = resolveRulesEdition({
      entry: english ?? chinese,
      sourceMeta,
      bookMeta,
    });
    const englishName = english?.name ?? (chinese?.ENG_name?.trim() || null);
    const chineseName = chinese?.name ?? null;
    const sideLookup = englishName ? buildLookupPairKey(source, englishName) : null;
    const sideData = sideLookup && pairingStatus !== "zh-only"
      ? (sideDataMap.get(sideLookup) ?? null)
      : null;

    const cr = extractCrSummary(primary.cr);
    const legendaryGroup = resolveMonsterLegendaryGroup(english, chinese, enLegMap, cnLegMap);
    const bucket = "";

    /** @type {MonsterIndexEntry} */
    const indexEntry = {
      key,
      bucket,
      source,
      rulesEdition,
      library,
      pairingStatus,
      englishName,
      chineseName,
      cr: cr.label,
      crNumeric: cr.numeric,
      type: extractCreatureType(primary.type),
      size: Array.isArray(primary.size) && typeof primary.size[0] === "string" ? primary.size[0] : "M",
      hasSpellcasting: Array.isArray(primary.spellcasting) && primary.spellcasting.length > 0,
      hasLegendary: (Array.isArray(primary.legendary) && primary.legendary.length > 0)
        || (Array.isArray(primary.mythic) && primary.mythic.length > 0)
        || Boolean(legendaryGroup),
      hasSideData: sideData !== null,
    };

    /** @type {MonsterShardRecord} */
    const shardRecord = {
      identity: {
        key,
        prop: "monster",
        source,
        rulesEdition,
        englishName,
        chineseName,
        library,
      },
      pairingStatus,
      english,
      chinese,
      legendaryGroup,
      sideData,
      auditNotes,
    };

    emitted.set(key, { index: indexEntry, record: shardRecord });
    return true;
  }

  for (const lib of /** @type {const} */ (["official", "third-party", "ours"])) {
    const records = chineseByLib.get(lib) ?? [];
    const { unique: cnUnique, duplicates: cnDuplicates } = partitionByUniqueKey(
      records,
      rec => buildLookupPairKey(rec.raw.source, rec.raw.ENG_name || rec.raw.name),
    );

    for (const dups of cnDuplicates.values()) {
      for (const rec of dups) {
        pushAudit({
          library: lib,
          source: rec.raw.source,
          prop: "monster",
          chineseName: rec.raw.name,
          englishName: String(rec.raw.ENG_name ?? ""),
          status: "conflict",
          reason: "chinese-identity-not-unique",
        });
      }
    }

    for (const [pKey, cnRec] of cnUnique.entries()) {
      const cn = cnRec.raw;
      const engNameCandidate = cn.ENG_name?.trim() || null;

      if (lib === "ours") {
        const key = buildMonsterCanonicalKey({
          source: cn.source,
          englishName: engNameCandidate,
          chineseName: cn.name,
        });
        const note = "local-homebrew-no-english-upstream";
        if (emitMonster({
          key,
          library: "ours",
          pairingStatus: "zh-only",
          english: null,
          chinese: cn,
          sourceMeta: cnRec.sourceMeta ?? null,
          auditNotes: [note],
        })) {
          pushAudit({
            library: "ours",
            source: cn.source,
            prop: "monster",
            chineseName: cn.name,
            englishName: engNameCandidate ?? "",
            status: "zh-only",
            reason: note,
          });
        }
        continue;
      }

      if (englishDuplicates.has(pKey)) {
        pushAudit({
          library: lib,
          source: cn.source,
          prop: "monster",
          chineseName: cn.name,
          englishName: engNameCandidate ?? cn.name,
          status: "conflict",
          reason: "english-identity-not-unique",
        });
        continue;
      }

      const enRec = englishUnique.get(pKey);
      if (!enRec) {
        const key = buildMonsterCanonicalKey({
          source: cn.source,
          englishName: engNameCandidate,
          chineseName: cn.name,
        });
        const reason = "no-english-upstream-match";
        if (emitMonster({
          key,
          library: lib,
          pairingStatus: "zh-only",
          english: null,
          chinese: cn,
          sourceMeta: cnRec.sourceMeta ?? null,
          auditNotes: [reason],
        })) {
          pushAudit({
            library: lib,
            source: cn.source,
            prop: "monster",
            chineseName: cn.name,
            englishName: engNameCandidate ?? "",
            status: "zh-only",
            reason,
          });
        }
        continue;
      }

      const en = enRec.raw;
      const cnCr = extractCrSummary(cn.cr).label;
      const enCr = extractCrSummary(en.cr).label;
      if (cnCr && enCr && cnCr !== enCr) {
        const reason = "cr-mismatch";
        pushAudit({
          library: lib,
          source: cn.source,
          prop: "monster",
          chineseName: cn.name,
          englishName: en.name,
          status: "conflict",
          reason,
        });
        const notes = englishAuditNotes.get(pKey) ?? [];
        notes.push(`pairing-conflict:${reason}`);
        englishAuditNotes.set(pKey, notes);
        continue;
      }

      if (lib === "official" && hasPageMismatch(cn, en)) {
        const reason = "page-mismatch";
        pushAudit({
          library: lib,
          source: cn.source,
          prop: "monster",
          chineseName: cn.name,
          englishName: en.name,
          status: "conflict",
          reason,
        });
        const notes = englishAuditNotes.get(pKey) ?? [];
        notes.push(`pairing-conflict:${reason}`);
        englishAuditNotes.set(pKey, notes);
        continue;
      }

      const key = buildMonsterCanonicalKey({
        source: en.source,
        englishName: en.name,
        chineseName: cn.name,
      });
      if (emitMonster({
        key,
        library: lib,
        pairingStatus: "bilingual",
        english: en,
        chinese: cn,
        sourceMeta: cnRec.sourceMeta ?? null,
      })) {
        matchedEnglishKeys.add(pKey);
      }
    }
  }

  for (const [pKey, enRec] of englishUnique.entries()) {
    if (matchedEnglishKeys.has(pKey)) continue;
    const en = enRec.raw;
    const key = buildMonsterCanonicalKey({
      source: en.source,
      englishName: en.name,
      chineseName: null,
    });
    const notes = englishAuditNotes.get(pKey) ?? ["no-chinese-translation"];
    if (emitMonster({
      key,
      library: "official",
      pairingStatus: "en-only",
      english: en,
      chinese: null,
      sourceMeta: enRec.sourceMeta ?? null,
      auditNotes: notes,
    })) {
      pushAudit({
        library: "official",
        source: en.source,
        prop: "monster",
        chineseName: "",
        englishName: en.name,
        status: "en-only",
        reason: notes[0],
      });
    }
  }

  const resolvedBucketCount = bucketCount === "adaptive"
    ? chooseShardBucketCount(emitted.size)
    : bucketCount;

  const sortedItems = [...emitted.values()].sort((a, b) => compareCodePoints(a.index.key, b.index.key));
  /** @type {MonsterIndexEntry[]} */
  const index = [];
  /** @type {Map<string, Record<string, MonsterShardRecord>>} */
  const shards = new Map();

  let bilingual = 0;
  let enOnly = 0;
  let zhOnly = 0;
  let withSideData = 0;

  for (const { index: rawIndexEntry, record } of sortedItems) {
    const indexEntry = {
      ...rawIndexEntry,
      bucket: shardBucket(rawIndexEntry.key, resolvedBucketCount),
    };
    index.push(indexEntry);
    const bucketMap = shards.get(indexEntry.bucket) ?? {};
    bucketMap[indexEntry.key] = record;
    shards.set(indexEntry.bucket, bucketMap);

    if (indexEntry.pairingStatus === "bilingual") bilingual += 1;
    else if (indexEntry.pairingStatus === "en-only") enOnly += 1;
    else zhOnly += 1;
    if (indexEntry.hasSideData) withSideData += 1;
  }

  audit.sort((a, b) =>
    compareCodePoints(a.library, b.library)
    || compareCodePoints(a.source, b.source)
    || compareCodePoints(a.prop, b.prop)
    || compareCodePoints(a.status, b.status)
    || compareCodePoints(a.englishName, b.englishName)
    || compareCodePoints(a.chineseName, b.chineseName),
  );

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
