// @ts-check

import {
  buildEntityCanonicalKey,
  normalizeKeyPart,
  resolveRulesEdition,
} from "../identity.mjs";
import { pickBestMatchingRecipe } from "../recipes/registry.mjs";
import { expandEntityCopies } from "./copy-expander.mjs";
import {
  buildSpecificVariantRaw,
  canCombineMagicVariant,
} from "./magic-variant-expander.mjs";
import {
  buildBookLookupMap,
  createAuditCollector,
  createChineseLibraryBuckets,
  finalizePairedDataset,
  partitionByUniqueKey,
  partitionChineseRecordsWithDisambiguation,
} from "./pairing-core.mjs";
import { extractInlineRecipe, extractInlineSideData, mergeSideDataDefinitions } from "../side-data.mjs";

/** @typedef {import('../../../../types/fiveetools.d.ts').GenericEntityType} GenericEntityType */
/** @typedef {import('../../../../types/fiveetools.d.ts').LibraryKind} LibraryKind */
/** @typedef {import('../../../../types/fiveetools.d.ts').LoadedEntityRecord} LoadedEntityRecord */
/** @typedef {import('../../../../types/fiveetools.d.ts').PairingStatus} PairingStatus */
/** @typedef {import('../../../../types/fiveetools.d.ts').Raw5etoolsBookMeta} Raw5etoolsBookMeta */
/** @typedef {import('../../../../types/fiveetools.d.ts').Raw5etoolsSideDataGeneric} Raw5etoolsSideDataGeneric */
/** @typedef {import('../../../../types/fiveetools.d.ts').Raw5etoolsSourceMeta} Raw5etoolsSourceMeta */
/** @typedef {import('../../../../types/recipes.d.ts').RuleRecipe} RuleRecipe */
/** @typedef {import('../../../../types/snapshot.d.ts').GenericEntityIndexEntry} GenericEntityIndexEntry */
/** @typedef {import('../../../../types/snapshot.d.ts').GenericEntityShardRecord} GenericEntityShardRecord */
/** @typedef {import('../../../../types/snapshot.d.ts').PairedGenericEntityDataset} PairedGenericEntityDataset */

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
  const expandedClasses = expandEntityCopies(classes, { prop: "class" }).expanded;
  const expandedSubclasses = expandEntityCopies(subclasses, { prop: "subclass" }).expanded;
  const expandedRaces = expandEntityCopies(races, { prop: "race" }).expanded;
  const expandedDecks = expandEntityCopies(decks, { prop: "deck" }).expanded;

  /** @type {Map<string, string>} */
  const classBySourceName = new Map();
  /** @type {Map<string, string>} */
  const classByNameOnly = new Map();

  for (const rec of expandedClasses) {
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
  for (const rec of expandedRaces) {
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
  for (const rec of expandedDecks) {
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
  for (const rec of expandedSubclasses) {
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
 *   sideDataEntries?: ReadonlyArray<{ raw: Raw5etoolsSideDataGeneric, subprop?: string | null }>,
 *   recipes?: readonly RuleRecipe[],
 *   books?: readonly Raw5etoolsBookMeta[],
 *   bucketCount?: number | "adaptive",
 *   qualifierLookup?: ReturnType<typeof buildEntityQualifierLookup> | null,
 *   expandMagicVariants?: boolean,
 * }} params
 * @returns {PairedGenericEntityDataset}
 */
export function pairGenericEntityDataset({
  prop,
  englishEntries,
  chineseEntries,
  sideDataEntries = [],
  recipes = [],
  books = [],
  bucketCount = "adaptive",
  qualifierLookup = null,
  expandMagicVariants = true,
}) {
  const effectiveLookup = qualifierLookup ?? buildEntityQualifierLookup();
  const propRecipes = Array.isArray(recipes) ? recipes.filter(r => r?.match?.prop === prop) : [];

  const bookMap = buildBookLookupMap(books);
  const { audit, pushAudit, getConflictCount } = createAuditCollector();

  const enExpandedRes = expandEntityCopies(englishEntries, { prop });
  const cnExpandedRes = expandEntityCopies(chineseEntries, { prop });
  for (const row of enExpandedRes.skipped) pushAudit(row);
  for (const row of cnExpandedRes.skipped) pushAudit(row);

  /** @type {Map<string, Raw5etoolsSideDataGeneric>} */
  const sideDataExactMap = new Map();
  /** @type {Map<string, Raw5etoolsSideDataGeneric>} */
  const sideDataUnqualifiedEngMap = new Map();

  for (const sdItem of sideDataEntries) {
    const sd = sdItem?.raw;
    if (!sd || typeof sd !== "object") continue;
    const sdSubprop = sdItem.subprop ?? null;
    const sdSrc = extractEntitySource(sd, sdSubprop);
    const rawName = typeof sd.name === "string" ? sd.name.trim() : "";
    const engName = typeof sd.ENG_name === "string" ? sd.ENG_name.trim() : "";
    if (!sdSrc || (!rawName && !engName)) continue;

    if (rawName) {
      const { lookupKey } = buildQualifierAndLookup(
        prop,
        sd,
        sdSubprop,
        sdSrc,
        normalizeKeyPart(rawName),
        effectiveLookup,
      );
      const prev = sideDataExactMap.get(lookupKey);
      sideDataExactMap.set(
        lookupKey,
        /** @type {Raw5etoolsSideDataGeneric} */ (mergeSideDataDefinitions(prev, sd) ?? sd),
      );
    }
    if (engName) {
      const { lookupKey: engLookupKey } = buildQualifierAndLookup(
        prop,
        sd,
        sdSubprop,
        sdSrc,
        normalizeKeyPart(engName),
        effectiveLookup,
      );
      if (!rawName || normalizeKeyPart(rawName) === normalizeKeyPart(engName)) {
        const prev = sideDataExactMap.get(engLookupKey);
        sideDataExactMap.set(
          engLookupKey,
          /** @type {Raw5etoolsSideDataGeneric} */ (mergeSideDataDefinitions(prev, sd) ?? sd),
        );
      } else {
        const prev = sideDataUnqualifiedEngMap.get(engLookupKey);
        sideDataUnqualifiedEngMap.set(
          engLookupKey,
          /** @type {Raw5etoolsSideDataGeneric} */ (mergeSideDataDefinitions(prev, sd) ?? sd),
        );
      }
    }
  }

  /** @type {Array<{ rec: LoadedEntityRecord, source: string, subprop: string | null, lookupKey: string, qualifier: string | null }>} */
  const validEnglish = [];
  for (const rec of enExpandedRes.expanded) {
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

  const chineseByLib = /** @type {Map<LibraryKind, Array<{ rec: LoadedEntityRecord, source: string, subprop: string | null, lookupKey: string, qualifier: string | null }>>} */ (
    createChineseLibraryBuckets()
  );

  for (const rec of cnExpandedRes.expanded) {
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
  /** @type {Array<{ record: GenericEntityShardRecord, sourceMeta: Raw5etoolsSourceMeta | null }>} */
  const emittedBaseItems = [];
  /** @type {Array<{ record: GenericEntityShardRecord, sourceMeta: Raw5etoolsSourceMeta | null }>} */
  const emittedMagicVariants = [];

  /**
   * Store an emitted generic entity record, flagging any canonical key collision.
   * @param {{
   *   key: string,
   *   lookupKey: string,
   *   source: string,
   *   subprop: string | null,
   *   qualifier: string | null,
   *   library: LibraryKind,
   *   pairingStatus: PairingStatus,
   *   english: Record<string, unknown> | null,
   *   chinese: Record<string, unknown> | null,
   *   sourceMeta: Raw5etoolsSourceMeta | null,
   *   auditNotes?: string[],
   *   disambiguated?: boolean,
   *   inheritedSideData?: Raw5etoolsSideDataGeneric | null,
   *   inheritedRecipe?: RuleRecipe | null,
   * }} params
   */
  function emitEntity({
    key,
    lookupKey,
    source,
    subprop,
    qualifier,
    library,
    pairingStatus,
    english,
    chinese,
    sourceMeta,
    auditNotes = [],
    disambiguated = false,
    inheritedSideData = null,
    inheritedRecipe = null,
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

    /** @type {Record<string, unknown> | null} */
    let externalSideData = sideDataExactMap.get(lookupKey) ?? null;
    if (!disambiguated) {
      externalSideData = mergeSideDataDefinitions(
        externalSideData,
        sideDataUnqualifiedEngMap.get(lookupKey) ?? null,
      );
    }
    if (chinese && chineseName) {
      const zhLookup = buildQualifierAndLookup(
        prop,
        chinese,
        subprop === "specificVariant" ? "item" : subprop,
        source,
        normalizeKeyPart(chineseName),
        effectiveLookup,
      ).lookupKey;
      if (zhLookup !== lookupKey) {
        externalSideData = mergeSideDataDefinitions(
          externalSideData,
          sideDataExactMap.get(zhLookup) ?? null,
        );
      }
    }

    const inlineSideData = mergeSideDataDefinitions(
      extractInlineSideData(english),
      extractInlineSideData(chinese),
    );
    const sideData = /** @type {Raw5etoolsSideDataGeneric | null} */ (
      mergeSideDataDefinitions(
        mergeSideDataDefinitions(inheritedSideData, externalSideData),
        inlineSideData,
      )
    );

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
    const recipe = pickBestMatchingRecipe(propRecipes, {
      prop,
      source,
      englishName,
      chineseName,
      className: className ?? null,
      subclassName: typeof primary.subclassName === "string" && primary.subclassName.trim()
        ? primary.subclassName.trim()
        : (subclassShortName ?? null),
    }) ?? inheritedRecipe;
    const hasRecipe = Boolean(recipe || extractInlineRecipe(english) || extractInlineRecipe(chinese));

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
      ...(sideData ? { hasSideData: true } : {}),
      ...(hasRecipe ? { hasRecipe: true } : {}),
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
      ...(sideData ? { sideData } : {}),
      ...(recipe ? { recipe } : {}),
      auditNotes,
    };

    emitted.set(key, { index: indexEntry, record: shardRecord });
    if (prop === "item") {
      if (subprop === "baseitem") {
        emittedBaseItems.push({ record: shardRecord, sourceMeta });
      } else if (subprop === "magicvariant") {
        emittedMagicVariants.push({ record: shardRecord, sourceMeta });
      }
    }
    return true;
  }

  for (const lib of /** @type {const} */ (["official", "third-party", "ours"])) {
    const records = chineseByLib.get(lib) ?? [];
    const { resolved: cnResolved, conflicts: cnConflicts } = partitionChineseRecordsWithDisambiguation({
      records,
      library: lib,
      getPrimaryKey: item => item.lookupKey,
      getChineseDisambiguationKey: item => buildQualifierAndLookup(
        prop,
        item.rec.raw,
        item.subprop,
        item.source,
        normalizeKeyPart(String(item.rec.raw?.name ?? "")),
        effectiveLookup,
      ).lookupKey,
      hasEnglishUpstreamMatch: lookupKey => englishUnique.has(lookupKey) || englishDuplicates.has(lookupKey),
    });

    for (const item of cnConflicts) {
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

    for (const { primaryKey: lookupKey, item: cnItem, disambiguated } of cnResolved) {
      const cn = cnItem.rec.raw;
      const engNameCandidate = typeof cn.ENG_name === "string" && cn.ENG_name.trim() ? cn.ENG_name.trim() : null;

      if (lib === "ours") {
        const key = buildEntityCanonicalKey(prop, {
          source: cnItem.source,
          englishName: engNameCandidate,
          chineseName: String(cn.name),
          qualifier: cnItem.qualifier,
          disambiguateWithChinese: disambiguated,
        });
        const note = "local-homebrew-no-english-upstream";
        if (emitEntity({
          key,
          lookupKey,
          source: cnItem.source,
          subprop: cnItem.subprop,
          qualifier: cnItem.qualifier,
          library: "ours",
          pairingStatus: "zh-only",
          english: null,
          chinese: cn,
          sourceMeta: cnItem.rec.sourceMeta ?? null,
          auditNotes: [note],
          disambiguated,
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
          disambiguateWithChinese: disambiguated,
        });
        const reason = "no-english-upstream-match";
        if (emitEntity({
          key,
          lookupKey,
          source: cnItem.source,
          subprop: cnItem.subprop,
          qualifier: cnItem.qualifier,
          library: lib,
          pairingStatus: "zh-only",
          english: null,
          chinese: cn,
          sourceMeta: cnItem.rec.sourceMeta ?? null,
          auditNotes: [reason],
          disambiguated,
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
        lookupKey,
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
      lookupKey,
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

  if (prop === "item" && expandMagicVariants && emittedBaseItems.length > 0 && emittedMagicVariants.length > 0) {
    for (const { record: varRec, sourceMeta: varSourceMeta } of emittedMagicVariants) {
      const varLib = varRec.identity.library;
      const varSrcNorm = normalizeKeyPart(varRec.identity.source);

      for (const { record: baseRec, sourceMeta: baseSourceMeta } of emittedBaseItems) {
        const baseLib = baseRec.identity.library;
        if (varLib === "official") {
          if (baseLib !== "official") continue;
        } else if (baseLib !== "official" && normalizeKeyPart(baseRec.identity.source) !== varSrcNorm) {
          continue;
        }

        const compatible = varRec.english && baseRec.english
          ? canCombineMagicVariant(baseRec.english, varRec.english)
          : canCombineMagicVariant(baseRec.chinese ?? baseRec.english, varRec.chinese ?? varRec.english);
        if (!compatible) continue;

        const enSpec = varRec.english && baseRec.english
          ? buildSpecificVariantRaw(baseRec.english, varRec.english, { lang: "en" })
          : null;
        const zhSpec = varRec.chinese && baseRec.chinese
          ? buildSpecificVariantRaw(baseRec.chinese, varRec.chinese, { lang: "zh" })
          : null;
        if (!enSpec && !zhSpec) continue;

        const enSpecName = typeof enSpec?.name === "string" && enSpec.name.trim() ? enSpec.name.trim() : null;
        const zhSpecName = typeof zhSpec?.name === "string" && zhSpec.name.trim() ? zhSpec.name.trim() : null;
        if (!enSpecName && !zhSpecName) continue;

        if (zhSpec && enSpecName) {
          zhSpec.ENG_name = enSpecName;
        }

        const specPrimary = enSpec ?? zhSpec;
        const specSource = extractEntitySource(specPrimary, "item") || varRec.identity.source;
        if (!specSource) continue;

        /** @type {PairingStatus} */
        const specStatus = enSpec && zhSpec ? "bilingual" : (enSpec ? "en-only" : "zh-only");
        /** @type {LibraryKind} */
        const specLibrary = varLib === "ours" || baseLib === "ours"
          ? "ours"
          : (varLib === "third-party" || baseLib === "third-party" ? "third-party" : "official");

        const specKey = buildEntityCanonicalKey("item", {
          source: specSource,
          englishName: enSpecName,
          chineseName: zhSpecName,
          qualifier: null,
        });
        if (emitted.has(specKey)) continue;

        const { lookupKey: specLookupKey } = buildQualifierAndLookup(
          "item",
          /** @type {Record<string, unknown>} */ (specPrimary),
          "item",
          specSource,
          normalizeKeyPart(enSpecName || zhSpecName),
          effectiveLookup,
        );
        const inheritedSideData = /** @type {Raw5etoolsSideDataGeneric | null} */ (
          mergeSideDataDefinitions(baseRec.sideData, varRec.sideData)
        );
        const inheritedRecipe = varRec.recipe ?? baseRec.recipe ?? null;
        const specNotes = specStatus === "en-only"
          ? ["no-chinese-match"]
          : (specStatus === "zh-only"
            ? [specLibrary === "ours" ? "local-homebrew-no-english-upstream" : "no-english-upstream-match"]
            : []);

        emitEntity({
          key: specKey,
          lookupKey: specLookupKey,
          source: specSource,
          subprop: "specificVariant",
          qualifier: null,
          library: specLibrary,
          pairingStatus: specStatus,
          english: enSpec,
          chinese: zhSpec,
          sourceMeta: varSourceMeta ?? baseSourceMeta ?? null,
          auditNotes: specNotes,
          inheritedSideData,
          inheritedRecipe,
        });
      }
    }
  }

  return {
    prop,
    ...finalizePairedDataset({
      emitted,
      audit,
      conflictCount: getConflictCount(),
      bucketCount,
    }),
  };
}
