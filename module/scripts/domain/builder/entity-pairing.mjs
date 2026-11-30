// @ts-check

import {
  buildEntityCanonicalKey,
  chooseShardBucketCount,
  normalizeKeyPart,
  resolveRulesEdition,
  shardBucket,
} from "../identity.mjs";

/** @typedef {import('../../../../types/fiveetools.d.ts').GenericEntityType} GenericEntityType */
/** @typedef {import('../../../../types/fiveetools.d.ts').LibraryKind} LibraryKind */
/** @typedef {import('../../../../types/fiveetools.d.ts').LoadedEntityRecord} LoadedEntityRecord */
/** @typedef {import('../../../../types/fiveetools.d.ts').PairingStatus} PairingStatus */
/** @typedef {import('../../../../types/fiveetools.d.ts').Raw5etoolsBookMeta} Raw5etoolsBookMeta */
/** @typedef {import('../../../../types/fiveetools.d.ts').Raw5etoolsSourceMeta} Raw5etoolsSourceMeta */
/** @typedef {import('../../../../types/snapshot.d.ts').GenericEntityIndexEntry} GenericEntityIndexEntry */
/** @typedef {import('../../../../types/snapshot.d.ts').GenericEntityShardRecord} GenericEntityShardRecord */
/** @typedef {import('../../../../types/snapshot.d.ts').PairedGenericEntityDataset} PairedGenericEntityDataset */
/** @typedef {import('../../../../types/snapshot.d.ts').PairingAuditRow} PairingAuditRow */

const DEFAULT_CLASS_ZH_TO_EN = Object.freeze({
  "野蛮人": "barbarian",
  "吟游诗人": "bard",
  "牧师": "cleric",
  "德鲁伊": "druid",
  "战士": "fighter",
  "武僧": "monk",
  "圣武士": "paladin",
  "游侠": "ranger",
  "游荡者": "rogue",
  "术士": "sorcerer",
  "邪术师": "warlock",
  "法师": "wizard",
  "奇械师": "artificer",
});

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
 * Resolve effective source code for a raw 5etools entity (`inherits.source` fallback for `magicvariant`).
 * @param {Record<string, unknown> | null | undefined} raw
 * @param {string | null | undefined} subprop
 * @returns {string}
 */
function extractEntitySource(raw, subprop) {
  if (!raw || typeof raw !== "object") return "";
  if (typeof raw.source === "string" && raw.source.trim()) {
    return raw.source.trim();
  }
  if (subprop === "magicvariant" && raw.inherits && typeof raw.inherits === "object") {
    const inh = /** @type {Record<string, unknown>} */ (raw.inherits);
    if (typeof inh.source === "string" && inh.source.trim()) {
      return inh.source.trim();
    }
  }
  return "";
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
 * Store `(key -> targetName)` cleanly; sets `"__AMBIGUOUS__"` only if genuinely conflicting non-empty targets exist.
 * @param {Map<string, string>} map
 * @param {string} key
 * @param {string} target
 */
function setUniqueMapping(map, key, target) {
  if (!key || !target) return;
  const prev = map.get(key);
  if (!prev) {
    map.set(key, target);
  } else if (prev !== target) {
    map.set(key, "__AMBIGUOUS__");
  }
}

/**
 * Build cross-language canonical parent-name lookup tables (`class`, `subclass`, `race`, `deck`)
 * so Chinese localized `className`, `subclassShortName`, `raceName`, and card `set` fields
 * resolve deterministically to the same English canonical names used in English 5etools files.
 * @param {{
 *   classes?: readonly LoadedEntityRecord[],
 *   subclasses?: readonly LoadedEntityRecord[],
 *   races?: readonly LoadedEntityRecord[],
 *   decks?: readonly LoadedEntityRecord[],
 * }} [datasets]
 */
export function buildEntityQualifierLookup({
  classes = [],
  subclasses = [],
  races = [],
  decks = [],
} = {}) {
  /** @type {Map<string, string>} */
  const classBySourceName = new Map();
  /** @type {Map<string, string>} */
  const classByNameOnly = new Map();

  for (const rec of classes) {
    const raw = rec?.raw;
    const src = normalizeKeyPart(raw?.source);
    const name = normalizeKeyPart(raw?.name);
    const eng = normalizeKeyPart(raw?.ENG_name || raw?.name);
    if (!eng) continue;
    if (src && name) classBySourceName.set(`${src}|${name}`, eng);
    if (name) setUniqueMapping(classByNameOnly, name, eng);
    if (src) classBySourceName.set(`${src}|${eng}`, eng);
  }

  /** @type {Map<string, string>} */
  const raceBySourceName = new Map();
  /** @type {Map<string, string>} */
  const raceByNameOnly = new Map();
  for (const rec of races) {
    if (rec?.subprop === "subrace") continue;
    const raw = rec?.raw;
    const src = normalizeKeyPart(raw?.source);
    const name = normalizeKeyPart(raw?.name);
    const eng = normalizeKeyPart(raw?.ENG_name || raw?.name);
    if (!eng) continue;
    if (src && name) raceBySourceName.set(`${src}|${name}`, eng);
    if (name) setUniqueMapping(raceByNameOnly, name, eng);
    if (src) raceBySourceName.set(`${src}|${eng}`, eng);
  }

  /** @type {Map<string, string>} */
  const deckBySourceName = new Map();
  for (const rec of decks) {
    if (rec?.subprop === "card") continue;
    const raw = rec?.raw;
    const src = normalizeKeyPart(raw?.source);
    const name = normalizeKeyPart(raw?.name);
    const eng = normalizeKeyPart(raw?.ENG_name || raw?.name);
    if (!eng) continue;
    if (src && name) deckBySourceName.set(`${src}|${name}`, eng);
    if (src) deckBySourceName.set(`${src}|${eng}`, eng);
  }

  /** @param {unknown} classSource @param {unknown} rawClassName */
  function resolveClassName(classSource, rawClassName) {
    const clsNorm = normalizeKeyPart(rawClassName);
    if (!clsNorm) return "";
    const srcNorm = normalizeKeyPart(classSource);
    const bySrc = srcNorm ? classBySourceName.get(`${srcNorm}|${clsNorm}`) : undefined;
    if (bySrc) return bySrc;
    const byName = classByNameOnly.get(clsNorm);
    if (byName && byName !== "__AMBIGUOUS__") return byName;
    const fallback = DEFAULT_CLASS_ZH_TO_EN[/** @type {keyof typeof DEFAULT_CLASS_ZH_TO_EN} */ (clsNorm)];
    return fallback || clsNorm;
  }

  /** @type {Map<string, string>} */
  const subclassByFullKeyWithClassSrc = new Map();
  /** @type {Map<string, string>} */
  const subclassByFullKey = new Map();
  /** @type {Map<string, string>} */
  const subclassBySourceShort = new Map();
  for (const rec of subclasses) {
    const raw = rec?.raw;
    const src = normalizeKeyPart(raw?.source);
    const eng = normalizeKeyPart(raw?.ENG_name || raw?.name);
    if (!src || !eng) continue;
    const classSrcNorm = normalizeKeyPart(raw?.classSource);
    const resolvedClass = resolveClassName(raw?.classSource, raw?.className);
    for (const alias of [normalizeKeyPart(raw?.shortName), normalizeKeyPart(raw?.name), eng]) {
      if (!alias) continue;
      if (resolvedClass) {
        if (classSrcNorm) {
          subclassByFullKeyWithClassSrc.set(`${src}|${classSrcNorm}|${resolvedClass}|${alias}`, eng);
        }
        setUniqueMapping(subclassByFullKey, `${src}|${resolvedClass}|${alias}`, eng);
      }
      setUniqueMapping(subclassBySourceShort, `${src}|${alias}`, eng);
    }
  }

  /**
   * @param {unknown} subclassSource
   * @param {string} resolvedClass
   * @param {unknown} rawShortOrFull
   * @param {unknown} [classSource]
   */
  function resolveSubclassName(subclassSource, resolvedClass, rawShortOrFull, classSource = "") {
    const shortNorm = normalizeKeyPart(rawShortOrFull);
    if (!shortNorm) return "";
    const srcNorm = normalizeKeyPart(subclassSource);
    const classSrcNorm = normalizeKeyPart(classSource);
    if (srcNorm && classSrcNorm && resolvedClass) {
      const exactWithClassSrc = subclassByFullKeyWithClassSrc.get(
        `${srcNorm}|${classSrcNorm}|${resolvedClass}|${shortNorm}`,
      );
      if (exactWithClassSrc) return exactWithClassSrc;
    }
    if (srcNorm && resolvedClass) {
      const exact = subclassByFullKey.get(`${srcNorm}|${resolvedClass}|${shortNorm}`);
      if (exact && exact !== "__AMBIGUOUS__") return exact;
    }
    if (srcNorm) {
      const bySrc = subclassBySourceShort.get(`${srcNorm}|${shortNorm}`);
      if (bySrc && bySrc !== "__AMBIGUOUS__") return bySrc;
    }
    return shortNorm;
  }

  /** @param {unknown} raceSource @param {unknown} rawRaceName */
  function resolveRaceName(raceSource, rawRaceName) {
    const raceNorm = normalizeKeyPart(rawRaceName);
    if (!raceNorm) return "";
    const srcNorm = normalizeKeyPart(raceSource);
    const bySrc = srcNorm ? raceBySourceName.get(`${srcNorm}|${raceNorm}`) : undefined;
    if (bySrc) return bySrc;
    const byName = raceByNameOnly.get(raceNorm);
    if (byName && byName !== "__AMBIGUOUS__") return byName;
    return raceNorm;
  }

  /** @param {unknown} deckSource @param {unknown} rawSet */
  function resolveDeckName(deckSource, rawSet) {
    const setNorm = normalizeKeyPart(rawSet);
    if (!setNorm) return "";
    const srcNorm = normalizeKeyPart(deckSource);
    const bySrc = srcNorm ? deckBySourceName.get(`${srcNorm}|${setNorm}`) : undefined;
    return bySrc || setNorm;
  }

  return {
    resolveClassName,
    resolveSubclassName,
    resolveRaceName,
    resolveDeckName,
  };
}

/**
 * Derive normalized qualifier and lookup key parts for one entity record.
 * @param {GenericEntityType} prop
 * @param {Record<string, unknown>} raw
 * @param {string | null | undefined} subprop
 * @param {string} source
 * @param {string} namePart
 * @param {ReturnType<typeof buildEntityQualifierLookup>} qualifierLookup
 * @returns {{ qualifier: string | null, lookupKey: string }}
 */
function buildQualifierAndLookup(prop, raw, subprop, source, namePart, qualifierLookup) {
  const srcNorm = normalizeKeyPart(source);

  switch (prop) {
    case "subclass": {
      const classSrcNorm = normalizeKeyPart(raw.classSource);
      const resolvedClass = qualifierLookup.resolveClassName(raw.classSource, raw.className);
      const classPart = resolvedClass
        ? (classSrcNorm ? `${resolvedClass}:${classSrcNorm}` : resolvedClass)
        : (classSrcNorm ? `:${classSrcNorm}` : "");
      const qualifier = classPart || null;
      return {
        qualifier,
        lookupKey: `${srcNorm}|${classSrcNorm}|${resolvedClass}|${namePart}`,
      };
    }

    case "classFeature": {
      const classSrcNorm = normalizeKeyPart(raw.classSource);
      const resolvedClass = qualifierLookup.resolveClassName(raw.classSource, raw.className);
      const classPart = resolvedClass
        ? (classSrcNorm ? `${resolvedClass}:${classSrcNorm}` : resolvedClass)
        : (classSrcNorm ? `:${classSrcNorm}` : "");
      const level = raw.level === 0 || (typeof raw.level === "number" && Number.isFinite(raw.level))
        ? String(raw.level)
        : "";
      const qualifier = classPart
        ? (level ? `${classPart}@${level}` : classPart)
        : (level ? `@${level}` : null);
      return {
        qualifier,
        lookupKey: `${srcNorm}|${classSrcNorm}|${resolvedClass}|${level}|${namePart}`,
      };
    }

    case "subclassFeature": {
      const classSrcNorm = normalizeKeyPart(raw.classSource);
      const subSrcNorm = normalizeKeyPart(raw.subclassSource);
      const resolvedClass = qualifierLookup.resolveClassName(raw.classSource, raw.className);
      const resolvedSub = qualifierLookup.resolveSubclassName(
        raw.subclassSource ?? source,
        resolvedClass,
        raw.subclassShortName,
        raw.classSource,
      );
      const level = raw.level === 0 || (typeof raw.level === "number" && Number.isFinite(raw.level))
        ? String(raw.level)
        : "";
      const classPart = resolvedClass
        ? (classSrcNorm ? `${resolvedClass}:${classSrcNorm}` : resolvedClass)
        : (classSrcNorm ? `:${classSrcNorm}` : "");
      const subPart = resolvedSub
        ? (subSrcNorm ? `${resolvedSub}:${subSrcNorm}` : resolvedSub)
        : (subSrcNorm ? `:${subSrcNorm}` : "");
      const qualifier = `${classPart}/${subPart}@${level}`;
      return {
        qualifier,
        lookupKey: `${srcNorm}|${classSrcNorm}|${resolvedClass}|${subSrcNorm}|${resolvedSub}|${level}|${namePart}`,
      };
    }

    case "race": {
      if (subprop === "subrace") {
        const raceSrcNorm = normalizeKeyPart(raw.raceSource);
        const resolvedRace = qualifierLookup.resolveRaceName(raw.raceSource ?? source, raw.raceName);
        const qualifier = resolvedRace
          ? (raceSrcNorm ? `${resolvedRace}:${raceSrcNorm}` : resolvedRace)
          : (raceSrcNorm ? `subrace:${raceSrcNorm}` : "subrace");
        return {
          qualifier,
          lookupKey: `${srcNorm}|subrace|${raceSrcNorm}|${resolvedRace}|${namePart}`,
        };
      }
      return {
        qualifier: null,
        lookupKey: `${srcNorm}|race|${namePart}`,
      };
    }

    case "deck": {
      if (subprop === "card") {
        const resolvedSet = qualifierLookup.resolveDeckName(source, raw.set);
        const qualifier = resolvedSet || "card";
        return {
          qualifier,
          lookupKey: `${srcNorm}|card|${resolvedSet}|${namePart}`,
        };
      }
      return {
        qualifier: null,
        lookupKey: `${srcNorm}|deck|${namePart}`,
      };
    }

    case "item": {
      const qualifier = subprop === "magicvariant"
        ? "variant"
        : subprop === "baseitem"
          ? "base"
          : null;
      return {
        qualifier,
        lookupKey: `${srcNorm}|${qualifier ?? "item"}|${namePart}`,
      };
    }

    case "condition": {
      const qualifier = subprop === "disease"
        ? "disease"
        : subprop === "status"
          ? "status"
          : null;
      return {
        qualifier,
        lookupKey: `${srcNorm}|${qualifier ?? "condition"}|${namePart}`,
      };
    }

    case "vehicle": {
      const qualifier = subprop === "vehicleUpgrade" ? "upgrade" : null;
      return {
        qualifier,
        lookupKey: `${srcNorm}|${qualifier ?? "vehicle"}|${namePart}`,
      };
    }

    default:
      return {
        qualifier: null,
        lookupKey: `${srcNorm}|${namePart}`,
      };
  }
}

/**
 * Strictly pair English and Chinese records for any generic 5etools entity category
 * (`item`, `feat`, `class`, `subclass`, `classFeature`, `subclassFeature`, `race`, `background`,
 * `optionalfeature`, `action`, `condition`, `reward`, `object`, `vehicle`, `bastion`, `deck`, `table`).
 * Never guesses by fuzzy name similarity; preserves `bilingual | en-only | zh-only` tri-state and
 * writes duplicates/skips into `audit`.
 * @param {{
 *   prop: GenericEntityType,
 *   englishEntries: readonly LoadedEntityRecord[],
 *   chineseEntries: readonly LoadedEntityRecord[],
 *   books?: readonly Raw5etoolsBookMeta[],
 *   bucketCount?: number | "adaptive",
 *   qualifierLookup?: ReturnType<typeof buildEntityQualifierLookup> | null,
 * }} params
 * @returns {PairedGenericEntityDataset}
 */
export function pairGenericEntityDataset({
  prop,
  englishEntries,
  chineseEntries,
  books = [],
  bucketCount = "adaptive",
  qualifierLookup = null,
}) {
  const effectiveLookup = qualifierLookup ?? buildEntityQualifierLookup();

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

  /** @type {Array<{ rec: LoadedEntityRecord, source: string, subprop: string | null, lookupKey: string, qualifier: string | null }>} */
  const validEnglish = [];
  for (const rec of englishEntries) {
    const raw = rec?.raw;
    const subprop = rec?.subprop ?? null;
    const source = extractEntitySource(raw, subprop);
    const name = typeof raw?.name === "string" ? raw.name.trim() : "";

    if (!name || !source) {
      pushAudit({
        library: "english",
        source,
        prop,
        chineseName: "",
        englishName: name,
        status: "skipped",
        reason: "missing-name-or-source",
      });
      continue;
    }

    if (raw?._copy || raw?._mod) {
      pushAudit({
        library: "english",
        source,
        prop,
        chineseName: "",
        englishName: name,
        status: "skipped",
        reason: "inherited-copy-not-expanded",
      });
      continue;
    }

    const { qualifier, lookupKey } = buildQualifierAndLookup(
      prop,
      raw,
      subprop,
      source,
      normalizeKeyPart(name),
      effectiveLookup,
    );
    validEnglish.push({ rec, source, subprop, lookupKey, qualifier });
  }

  const { unique: englishUnique, duplicates: englishDuplicates } = partitionByUniqueKey(
    validEnglish,
    item => item.lookupKey,
  );

  for (const dups of englishDuplicates.values()) {
    for (const item of dups) {
      pushAudit({
        library: "english",
        source: item.source,
        prop,
        chineseName: "",
        englishName: String(item.rec.raw?.name ?? ""),
        status: "conflict",
        reason: "english-identity-not-unique",
      });
    }
  }

  /** @type {Map<LibraryKind, Array<{ rec: LoadedEntityRecord, source: string, subprop: string | null, lookupKey: string, qualifier: string | null }>>} */
  const chineseByLib = new Map([
    ["official", []],
    ["third-party", []],
    ["ours", []],
  ]);

  for (const rec of chineseEntries) {
    const raw = rec?.raw;
    const subprop = rec?.subprop ?? null;
    const lib = rec.library === "official" || rec.library === "third-party" || rec.library === "ours"
      ? rec.library
      : "third-party";
    const source = extractEntitySource(raw, subprop);
    const chineseName = typeof raw?.name === "string" ? raw.name.trim() : "";
    const englishName = typeof raw?.ENG_name === "string" ? raw.ENG_name.trim() : "";

    if (!chineseName || !source) {
      pushAudit({
        library: lib,
        source,
        prop,
        chineseName,
        englishName,
        status: "skipped",
        reason: "missing-name-or-source",
      });
      continue;
    }

    if (raw?._copy || raw?._mod) {
      pushAudit({
        library: lib,
        source,
        prop,
        chineseName,
        englishName,
        status: "skipped",
        reason: "inherited-copy-not-expanded",
      });
      continue;
    }

    const matchNamePart = normalizeKeyPart(englishName || chineseName);
    const { qualifier, lookupKey } = buildQualifierAndLookup(
      prop,
      raw,
      subprop,
      source,
      matchNamePart,
      effectiveLookup,
    );
    chineseByLib.get(lib)?.push({ rec, source, subprop, lookupKey, qualifier });
  }

  /** @type {Map<string, { index: GenericEntityIndexEntry, record: GenericEntityShardRecord }>} */
  const emitted = new Map();
  /** @type {Set<string>} */
  const matchedEnglishKeys = new Set();

  /**
   * Store an emitted generic entity record, flagging any canonical key collision.
   * @param {{
   *   key: string,
   *   source: string,
   *   subprop: string | null,
   *   qualifier: string | null,
   *   library: LibraryKind,
   *   pairingStatus: PairingStatus,
   *   english: Record<string, unknown> | null,
   *   chinese: Record<string, unknown> | null,
   *   sourceMeta: Raw5etoolsSourceMeta | null,
   *   auditNotes?: string[],
   * }} params
   */
  function emitEntity({
    key,
    source,
    subprop,
    qualifier,
    library,
    pairingStatus,
    english,
    chinese,
    sourceMeta,
    auditNotes = [],
  }) {
    if (emitted.has(key)) {
      pushAudit({
        library,
        source,
        prop,
        chineseName: String(chinese?.name ?? ""),
        englishName: String(english?.name ?? chinese?.ENG_name ?? ""),
        status: "conflict",
        reason: "duplicate-canonical-key",
      });
      return false;
    }

    const primary = english ?? chinese;
    if (!primary) return false;

    const bookMeta = bookMap.get(normalizeKeyPart(source)) ?? null;
    const rulesEdition = resolveRulesEdition({
      entry: primary,
      sourceMeta,
      bookMeta,
    });
    const englishName = typeof english?.name === "string"
      ? english.name.trim()
      : (typeof chinese?.ENG_name === "string" && chinese.ENG_name.trim() ? chinese.ENG_name.trim() : null);
    const chineseName = typeof chinese?.name === "string" && chinese.name.trim() ? chinese.name.trim() : null;

    const rarity = typeof primary.rarity === "string" && primary.rarity.trim()
      ? primary.rarity.trim().toLowerCase()
      : undefined;
    const itemType = typeof primary.type === "string" && primary.type.trim()
      ? primary.type.trim()
      : undefined;
    const level = typeof primary.level === "number" && Number.isInteger(primary.level)
      ? primary.level
      : undefined;
    const className = typeof primary.className === "string" && primary.className.trim()
      ? primary.className.trim()
      : undefined;
    const subclassShortName = typeof primary.subclassShortName === "string" && primary.subclassShortName.trim()
      ? primary.subclassShortName.trim()
      : undefined;
    const featureType = Array.isArray(primary.featureType)
      ? primary.featureType.map(val => String(val).trim()).filter(Boolean)
      : undefined;

    /** @type {GenericEntityIndexEntry} */
    const indexEntry = {
      key,
      prop,
      ...(subprop && subprop !== prop ? { subprop } : {}),
      bucket: "",
      source,
      rulesEdition,
      library,
      pairingStatus,
      englishName,
      chineseName,
      ...(qualifier ? { qualifier } : {}),
      ...(rarity ? { rarity } : {}),
      ...(itemType ? { itemType } : {}),
      ...(level !== undefined ? { level } : {}),
      ...(className ? { className } : {}),
      ...(subclassShortName ? { subclassShortName } : {}),
      ...(featureType && featureType.length > 0 ? { featureType } : {}),
    };

    /** @type {GenericEntityShardRecord} */
    const shardRecord = {
      identity: {
        key,
        prop,
        source,
        rulesEdition,
        englishName,
        chineseName,
        library,
        ...(qualifier ? { qualifier } : {}),
        ...(subprop && subprop !== prop ? { subprop } : {}),
      },
      ...(subprop && subprop !== prop ? { subprop } : {}),
      pairingStatus,
      english,
      chinese,
      auditNotes,
    };

    emitted.set(key, { index: indexEntry, record: shardRecord });
    return true;
  }

  for (const lib of /** @type {const} */ (["official", "third-party", "ours"])) {
    const records = chineseByLib.get(lib) ?? [];
    const { unique: cnUnique, duplicates: cnDuplicates } = partitionByUniqueKey(
      records,
      item => item.lookupKey,
    );

    for (const dups of cnDuplicates.values()) {
      for (const item of dups) {
        pushAudit({
          library: lib,
          source: item.source,
          prop,
          chineseName: String(item.rec.raw?.name ?? ""),
          englishName: String(item.rec.raw?.ENG_name ?? ""),
          status: "conflict",
          reason: "chinese-identity-not-unique",
        });
      }
    }

    for (const [lookupKey, cnItem] of cnUnique.entries()) {
      const cn = cnItem.rec.raw;
      const engNameCandidate = typeof cn.ENG_name === "string" && cn.ENG_name.trim() ? cn.ENG_name.trim() : null;

      if (lib === "ours") {
        const key = buildEntityCanonicalKey(prop, {
          source: cnItem.source,
          englishName: engNameCandidate,
          chineseName: String(cn.name),
          qualifier: cnItem.qualifier,
        });
        const note = "local-homebrew-no-english-upstream";
        if (emitEntity({
          key,
          source: cnItem.source,
          subprop: cnItem.subprop,
          qualifier: cnItem.qualifier,
          library: "ours",
          pairingStatus: "zh-only",
          english: null,
          chinese: cn,
          sourceMeta: cnItem.rec.sourceMeta ?? null,
          auditNotes: [note],
        })) {
          pushAudit({
            library: "ours",
            source: cnItem.source,
            prop,
            chineseName: String(cn.name),
            englishName: engNameCandidate ?? "",
            status: "zh-only",
            reason: note,
          });
        }
        continue;
      }

      if (englishDuplicates.has(lookupKey)) {
        pushAudit({
          library: lib,
          source: cnItem.source,
          prop,
          chineseName: String(cn.name),
          englishName: engNameCandidate ?? String(cn.name),
          status: "conflict",
          reason: "english-identity-not-unique",
        });
        continue;
      }

      const enItem = englishUnique.get(lookupKey);
      if (!enItem) {
        const key = buildEntityCanonicalKey(prop, {
          source: cnItem.source,
          englishName: engNameCandidate,
          chineseName: String(cn.name),
          qualifier: cnItem.qualifier,
        });
        const reason = "no-english-upstream-match";
        if (emitEntity({
          key,
          source: cnItem.source,
          subprop: cnItem.subprop,
          qualifier: cnItem.qualifier,
          library: lib,
          pairingStatus: "zh-only",
          english: null,
          chinese: cn,
          sourceMeta: cnItem.rec.sourceMeta ?? null,
          auditNotes: [reason],
        })) {
          pushAudit({
            library: lib,
            source: cnItem.source,
            prop,
            chineseName: String(cn.name),
            englishName: engNameCandidate ?? "",
            status: "zh-only",
            reason,
          });
        }
        continue;
      }

      const en = enItem.rec.raw;
      const key = buildEntityCanonicalKey(prop, {
        source: enItem.source,
        englishName: String(en.name),
        chineseName: String(cn.name),
        qualifier: enItem.qualifier ?? cnItem.qualifier,
      });

      if (emitEntity({
        key,
        source: enItem.source,
        subprop: enItem.subprop ?? cnItem.subprop,
        qualifier: enItem.qualifier ?? cnItem.qualifier,
        library: lib,
        pairingStatus: "bilingual",
        english: en,
        chinese: cn,
        sourceMeta: cnItem.rec.sourceMeta ?? enItem.rec.sourceMeta ?? null,
      })) {
        matchedEnglishKeys.add(lookupKey);
      }
    }
  }

  for (const [lookupKey, enItem] of englishUnique.entries()) {
    if (matchedEnglishKeys.has(lookupKey)) continue;
    const en = enItem.rec.raw;
    const key = buildEntityCanonicalKey(prop, {
      source: enItem.source,
      englishName: String(en.name),
      qualifier: enItem.qualifier,
    });
    const reason = "no-chinese-match";
    if (emitEntity({
      key,
      source: enItem.source,
      subprop: enItem.subprop,
      qualifier: enItem.qualifier,
      library: "official",
      pairingStatus: "en-only",
      english: en,
      chinese: null,
      sourceMeta: enItem.rec.sourceMeta ?? null,
      auditNotes: [reason],
    })) {
      pushAudit({
        library: "english",
        source: enItem.source,
        prop,
        chineseName: "",
        englishName: String(en.name),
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

  /** @type {Map<string, Record<string, GenericEntityShardRecord>>} */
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
  for (const item of index) {
    if (item.pairingStatus === "bilingual") bilingual += 1;
    else if (item.pairingStatus === "en-only") enOnly += 1;
    else zhOnly += 1;
  }

  return {
    prop,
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
      withSideData: 0,
    },
  };
}
