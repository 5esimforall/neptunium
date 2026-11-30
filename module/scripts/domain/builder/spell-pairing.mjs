// @ts-check

import { TIME_UNIT_MAP } from "../conversion-utils.mjs";
import {
  buildSpellCanonicalKey,
  chooseShardBucketCount,
  normalizeKeyPart,
  resolveRulesEdition,
  shardBucket,
} from "../identity.mjs";

/** @typedef {import('../../../../types/fiveetools.d.ts').LibraryKind} LibraryKind */
/** @typedef {import('../../../../types/fiveetools.d.ts').LoadedSpellRecord} LoadedSpellRecord */
/** @typedef {import('../../../../types/fiveetools.d.ts').PairingStatus} PairingStatus */
/** @typedef {import('../../../../types/fiveetools.d.ts').Raw5etoolsBookMeta} Raw5etoolsBookMeta */
/** @typedef {import('../../../../types/fiveetools.d.ts').Raw5etoolsSideDataSpell} Raw5etoolsSideDataSpell */
/** @typedef {import('../../../../types/fiveetools.d.ts').Raw5etoolsSpell} Raw5etoolsSpell */
/** @typedef {import('../../../../types/snapshot.d.ts').PairedSpellDataset} PairedSpellDataset */
/** @typedef {import('../../../../types/snapshot.d.ts').PairingAuditRow} PairingAuditRow */
/** @typedef {import('../../../../types/snapshot.d.ts').SpellIndexEntry} SpellIndexEntry */
/** @typedef {import('../../../../types/snapshot.d.ts').SpellShardRecord} SpellShardRecord */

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
 * Build a lookup key `(norm(source), norm(name))` for exact zero-guess pairing.
 * @param {string} source
 * @param {string} name
 * @returns {string}
 */
function buildLookupPairKey(source, name) {
  return `${normalizeKeyPart(source)}|${normalizeKeyPart(name)}`;
}

/**
 * Detect whether a spell entry requires copy/mod inheritance expansion before safe use.
 * @param {Raw5etoolsSpell} raw
 * @returns {boolean}
 */
function isInheritedEntry(raw) {
  return Boolean(raw?._copy || raw?._mod);
}

/**
 * Detect concentration flag from 5etools spell `duration` array.
 * @param {Raw5etoolsSpell | null} raw
 * @returns {boolean}
 */
function hasConcentration(raw) {
  if (!Array.isArray(raw?.duration)) return false;
  return raw.duration.some(
    part => Boolean(part && typeof part === "object" && /** @type {Record<string, unknown>} */ (part).concentration === true),
  );
}

/**
 * Detect ritual flag from 5etools spell `meta` object.
 * @param {Raw5etoolsSpell | null} raw
 * @returns {boolean}
 */
function isRitual(raw) {
  const meta = raw?.meta;
  return Boolean(meta && typeof meta === "object" && /** @type {Record<string, unknown>} */ (meta).ritual === true);
}

/**
 * Check whether two numeric `page` values disagree when both are positive integers.
 * @param {Raw5etoolsSpell} cn
 * @param {Raw5etoolsSpell} en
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
 * Index records by lookup key and separate unique entries from duplicate keys.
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
 * Strictly pair English 5etools spells with local Chinese spells and optional Foundry side-data.
 * Never guesses by fuzzy similarity; preserves bilingual / en-only / zh-only tri-state and
 * logs every skipped or conflicting entry into `audit`.
 * @param {{
 *   englishEntries: LoadedSpellRecord[],
 *   chineseEntries: LoadedSpellRecord[],
 *   sideDataEntries?: Raw5etoolsSideDataSpell[],
 *   books?: Raw5etoolsBookMeta[],
 *   bucketCount?: number | "adaptive",
 * }} params
 * @returns {PairedSpellDataset}
 */
export function pairSpellDataset({
  englishEntries,
  chineseEntries,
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

  const { unique: sideDataMap } = partitionByUniqueKey(sideDataEntries, sd => {
    const src = normalizeKeyPart(sd?.source);
    const name = normalizeKeyPart(sd?.name);
    return src && name ? buildLookupPairKey(src, name) : null;
  });

  /** @type {LoadedSpellRecord[]} */
  const directEnglish = [];
  for (const rec of englishEntries) {
    const raw = rec.raw;
    if (!raw?.name || !raw?.source) {
      pushAudit({
        library: "english",
        source: String(raw?.source ?? ""),
        prop: "spell",
        chineseName: "",
        englishName: String(raw?.name ?? ""),
        status: "skipped",
        reason: "missing-name-or-source",
      });
      continue;
    }
    if (isInheritedEntry(raw)) {
      pushAudit({
        library: "english",
        source: raw.source,
        prop: "spell",
        chineseName: "",
        englishName: raw.name,
        status: "skipped",
        reason: "inherited-copy-not-expanded",
      });
      continue;
    }
    directEnglish.push(rec);
  }

  const { unique: englishUnique, duplicates: englishDuplicates } = partitionByUniqueKey(
    directEnglish,
    rec => buildLookupPairKey(rec.raw.source, rec.raw.name),
  );

  for (const dups of englishDuplicates.values()) {
    for (const rec of dups) {
      pushAudit({
        library: "english",
        source: rec.raw.source,
        prop: "spell",
        chineseName: "",
        englishName: rec.raw.name,
        status: "conflict",
        reason: "english-identity-not-unique",
      });
    }
  }

  /** @type {Map<string, LoadedSpellRecord[]>} */
  const chineseByLib = new Map([
    ["official", []],
    ["third-party", []],
    ["ours", []],
  ]);

  for (const rec of chineseEntries) {
    const raw = rec.raw;
    const lib = rec.library === "official" || rec.library === "third-party" || rec.library === "ours"
      ? rec.library
      : "third-party";
    if (!raw?.name || !raw?.source) {
      pushAudit({
        library: lib,
        source: String(raw?.source ?? ""),
        prop: "spell",
        chineseName: String(raw?.name ?? ""),
        englishName: String(raw?.ENG_name ?? ""),
        status: "skipped",
        reason: "missing-name-or-source",
      });
      continue;
    }
    if (isInheritedEntry(raw)) {
      pushAudit({
        library: lib,
        source: raw.source,
        prop: "spell",
        chineseName: raw.name,
        englishName: String(raw.ENG_name ?? ""),
        status: "skipped",
        reason: "inherited-copy-not-expanded",
      });
      continue;
    }
    chineseByLib.get(lib)?.push(rec);
  }

  /** @type {Map<string, { index: SpellIndexEntry, record: SpellShardRecord }>} */
  const emitted = new Map();
  /** @type {Set<string>} */
  const matchedEnglishKeys = new Set();
  /** @type {Map<string, string[]>} */
  const englishAuditNotes = new Map();

  /**
   * Store an emitted spell record, checking for cross-library canonical key collisions.
   * @param {{
   *   key: string,
   *   library: LibraryKind,
   *   pairingStatus: PairingStatus,
   *   english: Raw5etoolsSpell | null,
   *   chinese: Raw5etoolsSpell | null,
   *   sourceMeta: import('../../../../types/fiveetools.d.ts').Raw5etoolsSourceMeta | null,
   *   auditNotes?: string[],
   * }} params
   */
  function emitSpell({ key, library, pairingStatus, english, chinese, sourceMeta, auditNotes = [] }) {
    if (emitted.has(key)) {
      pushAudit({
        library,
        source: (chinese ?? english)?.source ?? "",
        prop: "spell",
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

    const bucket = "";
    const rawTime0 = Array.isArray(primary.time) && primary.time[0] && typeof primary.time[0] === "object"
      ? /** @type {Record<string, unknown>} */ (primary.time[0])
      : null;
    const rawUnit = typeof rawTime0?.unit === "string" ? rawTime0.unit.trim().toLowerCase() : "";
    const activationType = TIME_UNIT_MAP[rawUnit];

    /** @type {("vocal" | "somatic" | "material")[] | undefined} */
    let components;
    /** @type {number | undefined} */
    let materialCost;
    /** @type {boolean | undefined} */
    let materialConsumed;
    if (primary.components && typeof primary.components === "object" && !Array.isArray(primary.components)) {
      components = [];
      if (primary.components.v) components.push("vocal");
      if (primary.components.s) components.push("somatic");
      if (primary.components.m) components.push("material");
      const rawMat = primary.components.m;
      if (rawMat && typeof rawMat === "object" && !Array.isArray(rawMat)) {
        const matObj = /** @type {Record<string, unknown>} */ (rawMat);
        materialConsumed = Boolean(matObj.consume);
        materialCost = typeof matObj.cost === "number" && Number.isFinite(matObj.cost) && matObj.cost > 0
          ? Number((matObj.cost / 100).toFixed(2))
          : 0;
      } else {
        materialCost = 0;
        materialConsumed = false;
      }
    }

    /** @type {SpellIndexEntry} */
    const indexEntry = {
      key,
      bucket,
      source,
      rulesEdition,
      library,
      pairingStatus,
      englishName,
      chineseName,
      level: typeof primary.level === "number" ? primary.level : 0,
      school: typeof primary.school === "string" ? primary.school : "",
      ritual: isRitual(primary),
      concentration: hasConcentration(primary),
      hasSideData: sideData !== null,
      ...(activationType ? { activationType } : {}),
      ...(components !== undefined ? { components } : {}),
      ...(materialCost !== undefined ? { materialCost } : {}),
      ...(materialConsumed !== undefined ? { materialConsumed } : {}),
    };

    /** @type {SpellShardRecord} */
    const shardRecord = {
      identity: {
        key,
        prop: "spell",
        source,
        rulesEdition,
        englishName,
        chineseName,
        library,
      },
      pairingStatus,
      english,
      chinese,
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
          prop: "spell",
          chineseName: rec.raw.name,
          englishName: String(rec.raw.ENG_name ?? ""),
          status: "conflict",
          reason: "chinese-identity-not-unique",
        });
      }
    }

    for (const [pairKey, cnRec] of cnUnique.entries()) {
      const cn = cnRec.raw;
      const engNameCandidate = cn.ENG_name?.trim() || null;

      if (lib === "ours") {
        const key = buildSpellCanonicalKey({
          source: cn.source,
          englishName: engNameCandidate,
          chineseName: cn.name,
        });
        const note = "local-homebrew-no-english-upstream";
        if (emitSpell({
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
            prop: "spell",
            chineseName: cn.name,
            englishName: engNameCandidate ?? "",
            status: "zh-only",
            reason: note,
          });
        }
        continue;
      }

      if (englishDuplicates.has(pairKey)) {
        pushAudit({
          library: lib,
          source: cn.source,
          prop: "spell",
          chineseName: cn.name,
          englishName: engNameCandidate ?? cn.name,
          status: "conflict",
          reason: "english-identity-not-unique",
        });
        continue;
      }

      const enRec = englishUnique.get(pairKey);
      if (!enRec) {
        const key = buildSpellCanonicalKey({
          source: cn.source,
          englishName: engNameCandidate,
          chineseName: cn.name,
        });
        const reason = "no-english-upstream-match";
        if (emitSpell({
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
            prop: "spell",
            chineseName: cn.name,
            englishName: engNameCandidate ?? "",
            status: "zh-only",
            reason,
          });
        }
        continue;
      }

      const en = enRec.raw;
      if (cn.level !== en.level) {
        const reason = "level-mismatch";
        pushAudit({
          library: lib,
          source: cn.source,
          prop: "spell",
          chineseName: cn.name,
          englishName: en.name,
          status: "conflict",
          reason,
        });
        const notes = englishAuditNotes.get(pairKey) ?? [];
        notes.push(`pairing-conflict:${reason}`);
        englishAuditNotes.set(pairKey, notes);
        continue;
      }

      if (lib === "official" && hasPageMismatch(cn, en)) {
        const reason = "page-mismatch";
        pushAudit({
          library: lib,
          source: cn.source,
          prop: "spell",
          chineseName: cn.name,
          englishName: en.name,
          status: "conflict",
          reason,
        });
        const notes = englishAuditNotes.get(pairKey) ?? [];
        notes.push(`pairing-conflict:${reason}`);
        englishAuditNotes.set(pairKey, notes);
        continue;
      }

      const key = buildSpellCanonicalKey({
        source: en.source,
        englishName: en.name,
        chineseName: cn.name,
      });

      if (emitSpell({
        key,
        library: lib,
        pairingStatus: "bilingual",
        english: en,
        chinese: cn,
        sourceMeta: cnRec.sourceMeta ?? enRec.sourceMeta ?? null,
      })) {
        matchedEnglishKeys.add(pairKey);
      }
    }
  }

  for (const [pairKey, enRec] of englishUnique.entries()) {
    if (matchedEnglishKeys.has(pairKey)) continue;
    const en = enRec.raw;
    const key = buildSpellCanonicalKey({
      source: en.source,
      englishName: en.name,
    });
    const notes = englishAuditNotes.get(pairKey) ?? [];
    const reason = "no-chinese-match";
    if (emitSpell({
      key,
      library: "official",
      pairingStatus: "en-only",
      english: en,
      chinese: null,
      sourceMeta: enRec.sourceMeta ?? null,
      auditNotes: notes.length ? notes : [reason],
    })) {
      pushAudit({
        library: "english",
        source: en.source,
        prop: "spell",
        chineseName: "",
        englishName: en.name,
        status: "en-only",
        reason,
      });
    }
  }

  const resolvedBucketCount = bucketCount === "adaptive"
    ? chooseShardBucketCount(emitted.size)
    : bucketCount;

  const index = [...emitted.values()]
    .map(item => ({
      ...item.index,
      bucket: shardBucket(item.index.key, resolvedBucketCount),
    }))
    .sort((a, b) => compareCodePoints(a.key, b.key));

  /** @type {Map<string, Record<string, SpellShardRecord>>} */
  const shards = new Map();
  for (const item of index) {
    const full = emitted.get(item.key);
    if (!full) continue;
    let bucketObj = shards.get(item.bucket);
    if (!bucketObj) {
      bucketObj = {};
      shards.set(item.bucket, bucketObj);
    }
    bucketObj[item.key] = full.record;
  }

  audit.sort((a, b) => (
    compareCodePoints(a.status, b.status)
    || compareCodePoints(a.library, b.library)
    || compareCodePoints(a.source, b.source)
    || compareCodePoints(a.chineseName, b.chineseName)
    || compareCodePoints(a.englishName, b.englishName)
    || compareCodePoints(a.reason, b.reason)
  ));

  let bilingual = 0;
  let enOnly = 0;
  let zhOnly = 0;
  let withSideData = 0;
  for (const item of index) {
    if (item.pairingStatus === "bilingual") bilingual += 1;
    else if (item.pairingStatus === "en-only") enOnly += 1;
    else if (item.pairingStatus === "zh-only") zhOnly += 1;
    if (item.hasSideData) withSideData += 1;
  }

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
