// @ts-check

import {
  BUILTIN_BOOK_SOURCE_ALIASES,
  buildSnapshotCorrespondenceIndex,
  buildSourceAliasLookup,
  getDocumentSubtypeBucket,
  hasCjk,
  matchFoundryToSnapshotIndex,
  normalizeChineseKey,
  normalizeEnglishKey,
  objHasCjk,
  resolveDocumentCandidateEntityTypes,
  slugifyEnglishIdentifier,
} from "../entry-correspondence.mjs";
import { fixTranslatedName } from "./name-sanitizer.mjs";

/** @typedef {import('../../../../types/babele.d.ts').BabeleCollectionFile} BabeleCollectionFile */
/** @typedef {import('../../../../types/babele.d.ts').BabeleEntryPayload} BabeleEntryPayload */
/** @typedef {import('../../../../types/babele.d.ts').BabeleSourceDocument} BabeleSourceDocument */
/** @typedef {import('../../../../types/babele.d.ts').SnapshotTranslationCandidate} SnapshotTranslationCandidate */
/** @typedef {import('../../../../types/correspondence.d.ts').SnapshotCorrespondenceIndex} SnapshotCorrespondenceIndex */
/** @typedef {import('../../../../types/correspondence.d.ts').SnapshotEntryDescriptor} SnapshotEntryDescriptor */
/** @typedef {import('../../../../types/fiveetools.d.ts').EntityType} EntityType */
/** @typedef {import('../../../../types/snapshot.d.ts').GenericEntityIndexEntry} GenericEntityIndexEntry */
/** @typedef {import('../../../../types/snapshot.d.ts').MonsterIndexEntry} MonsterIndexEntry */
/** @typedef {import('../../../../types/snapshot.d.ts').SpellIndexEntry} SpellIndexEntry */

export {
  BUILTIN_BOOK_SOURCE_ALIASES,
  buildSourceAliasLookup,
  getDocumentSubtypeBucket,
  hasCjk,
  normalizeEnglishKey,
  objHasCjk,
  resolveDocumentCandidateEntityTypes,
  slugifyEnglishIdentifier,
};

export const AUTOMATION_PROTECTED_NAME_MODULES = Object.freeze(new Set([
  "chris-premades",
  "gambits-premades",
  "midi-item-showcase-community",
]));

export const CONTENT_RULE_DOC_TYPES = Object.freeze(new Set([
  "Item",
  "Actor",
  "JournalEntry",
  "RollTable",
  "Adventure",
  "Cards",
]));

export const DEFAULT_SKIP_ASSET_MODULES = Object.freeze(new Set([
  "jb2a_patreon",
  "psfx",
  "auraeffects",
  "boss-loot-assets-premium",
  "blfx-assets-pack01",
  "dnd5e-animations",
  "tokenmagic",
  "hexcrawl-hex-tiles",
  "boss-splash",
  "df-architect",
  "tile-arsenal",
  "512-map-library",
  "local-asset-library",
  "rutz-diorama",
  "autoanimations",
  "sequencer",
  "canvas3dtokencompendium",
]));

const FOUNDRY_ID_RE = /^[A-Za-z0-9]{16}$/;

/**
 * Return true when package is an automation module whose English document `name` must never be overwritten.
 * @param {string | null | undefined} packageId
 * @returns {boolean}
 */
export function isAutomationProtectedPackage(packageId) {
  return typeof packageId === "string" && AUTOMATION_PROTECTED_NAME_MODULES.has(packageId);
}

/**
 * Classify existing Babele coverage state for one document.
 * @param {Pick<BabeleSourceDocument, "name">} doc
 * @param {BabeleEntryPayload | null | undefined} existingEntry
 * @returns {"native-zh" | "babele-valid" | "babele-stub" | "untranslated"}
 */
export function classifyBabeleEntryCoverage(doc, existingEntry) {
  if (hasCjk(doc.name)) return "native-zh";
  if (existingEntry && typeof existingEntry === "object") {
    return objHasCjk(existingEntry) ? "babele-valid" : "babele-stub";
  }
  return "untranslated";
}

/**
 * Build an in-memory multi-entity lookup index over a Neptunium snapshot's lightweight `index/*.json` arrays.
 * Delegates to `buildSnapshotCorrespondenceIndex` filtering to bilingual CJK records.
 * @param {{
 *   spells?: readonly SpellIndexEntry[],
 *   monsters?: readonly MonsterIndexEntry[],
 *   entitiesByType?: Partial<Record<EntityType, readonly GenericEntityIndexEntry[]>>,
 * }} [indexes]
 * @returns {SnapshotCorrespondenceIndex}
 */
export function buildSnapshotTranslationIndex({
  spells = [],
  monsters = [],
  entitiesByType = {},
} = {}) {
  return buildSnapshotCorrespondenceIndex(
    { spells, monsters, entitiesByType },
    { requireBilingualCjk: true },
  );
}

/**
 * Project a matched `SnapshotEntryDescriptor` into a `SnapshotTranslationCandidate`.
 * @param {SnapshotEntryDescriptor} desc
 * @returns {SnapshotTranslationCandidate}
 */
function toSnapshotTranslationCandidate(desc) {
  return {
    prop: desc.prop,
    key: desc.key ?? "",
    bucket: desc.bucket ?? "",
    source: desc.source ?? "",
    rulesEdition: desc.rulesEdition,
    englishName: desc.englishName ?? "",
    chineseName: desc.chineseName ?? "",
    ...(desc.invariants.spellLevel !== null ? { level: desc.invariants.spellLevel } : {}),
    ...(desc.invariants.crNumeric !== null ? { crNumeric: desc.invariants.crNumeric } : {}),
    ...(desc.qualifier ? { qualifier: desc.qualifier } : {}),
  };
}

/**
 * Deterministically match a Foundry compendium document against a Neptunium snapshot index.
 * Delegates canonical correspondence to `entry-correspondence.mjs` and never guesses when candidates disagree.
 * @param {BabeleSourceDocument} doc
 * @param {SnapshotCorrespondenceIndex} snapshotIndex
 * @param {Map<string, Set<string>>} [sourceAliasMap]
 * @returns {{ matched: true, tier: "5etools-strict" | "5etools-name-unique-same-edition" | "5etools-name-unique-cross-source", candidate: SnapshotTranslationCandidate } | { matched: false, reason: "ambiguous" | "unmatched", candidates?: string[] }}
 */
export function matchDocumentToSnapshotIndex(doc, snapshotIndex, sourceAliasMap = buildSourceAliasLookup()) {
  /** @param {SnapshotEntryDescriptor} cand */
  const agreementKeyFn = cand => {
    const cleaned = fixTranslatedName(cand.chineseName ?? "", doc.name, doc.itemSubType ?? null);
    return normalizeChineseKey(cleaned);
  };

  const res = matchFoundryToSnapshotIndex(doc, snapshotIndex, {
    sourceAliasMap,
    allowTranslationAgreement: true,
    agreementKeyFn,
  });

  if (res.matched) {
    const tier = res.tier === "strict-identity" || res.tier === "explicit"
      ? "5etools-strict"
      : (res.tier === "same-edition-reprint"
        ? "5etools-name-unique-same-edition"
        : "5etools-name-unique-cross-source");
    return {
      matched: true,
      tier,
      candidate: toSnapshotTranslationCandidate(res.candidate),
    };
  }

  if (res.reason === "ambiguous") {
    /** @type {Set<string>} */
    const seenNorm = new Set();
    /** @type {string[]} */
    const distinctDisplay = [];
    for (const cand of res.candidates) {
      const cleaned = fixTranslatedName(cand.chineseName ?? "", doc.name, doc.itemSubType ?? null);
      const norm = normalizeChineseKey(cleaned);
      if (!norm || seenNorm.has(norm)) continue;
      seenNorm.add(norm);
      distinctDisplay.push(`${cleaned} (${cand.source ?? ""})`);
    }
    return {
      matched: false,
      reason: "ambiguous",
      candidates: distinctDisplay,
    };
  }

  return { matched: false, reason: "unmatched" };
}

/**
 * @typedef {{
 *   collection: string,
 *   engName: string,
 *   zhName: string,
 *   entry: BabeleEntryPayload,
 *   subtypeBucket: string,
 *   rulesEdition: "2014" | "2024" | "unknown",
 * }} CrossPackBabeleRecord
 */

/**
 * Build cross-pack Babele lookup tables across already-loaded valid CJK collections.
 * @param {ReadonlyMap<string, BabeleCollectionFile>} babeleMap
 * @param {ReadonlyMap<string, { docType: string, docsById: ReadonlyMap<string, BabeleSourceDocument> }>} [packDocsByCollection]
 */
export function buildCrossPackBabeleIndex(babeleMap, packDocsByCollection = new Map()) {
  /** @type {Map<string, CrossPackBabeleRecord[]>} */
  const bySubtypeAndName = new Map();
  /** @type {Map<string, CrossPackBabeleRecord[]>} */
  const byDocTypeAndName = new Map();
  let indexedEntries = 0;

  /** @param {Map<string, CrossPackBabeleRecord[]>} map @param {string} k @param {CrossPackBabeleRecord} rec */
  function push(map, k, rec) {
    if (!k) return;
    let list = map.get(k);
    if (!list) {
      list = [];
      map.set(k, list);
    }
    list.push(rec);
  }

  for (const [collection, payload] of babeleMap.entries()) {
    const packMeta = packDocsByCollection.get(collection);
    const docType = packMeta?.docType ?? "";
    const entries = payload?.entries;
    if (!entries || typeof entries !== "object") continue;

    for (const [rawKey, entry] of Object.entries(entries)) {
      if (!entry || typeof entry !== "object" || !objHasCjk(entry)) continue;
      let engName = rawKey;
      let subtypeBucket = docType;
      /** @type {"2014" | "2024" | "unknown"} */
      let rulesEdition = "unknown";

      const matchedDoc = packMeta?.docsById.get(rawKey);
      if (matchedDoc) {
        engName = matchedDoc.name;
        subtypeBucket = getDocumentSubtypeBucket(matchedDoc);
        rulesEdition = matchedDoc.rulesEdition ?? "unknown";
      } else if (FOUNDRY_ID_RE.test(rawKey)) {
        continue;
      }

      const normName = normalizeEnglishKey(engName);
      if (!normName || hasCjk(normName)) continue;

      const zhName = typeof entry.name === "string" ? entry.name.trim() : "";
      const rec = {
        collection,
        engName,
        zhName,
        entry,
        subtypeBucket,
        rulesEdition,
      };
      indexedEntries += 1;

      if (subtypeBucket) {
        push(bySubtypeAndName, `${subtypeBucket}|${normName}`, rec);
      }
      if (docType) {
        push(byDocTypeAndName, `${docType}|${normName}`, rec);
      }
    }
  }

  return { bySubtypeAndName, byDocTypeAndName, indexedEntries };
}

/**
 * Pick an unambiguous cross-pack Babele match for `doc`.
 * @param {BabeleSourceDocument} doc
 * @param {ReturnType<typeof buildCrossPackBabeleIndex>} crossPackIndex
 * @returns {CrossPackBabeleRecord | null}
 */
export function matchDocumentToCrossPackBabele(doc, crossPackIndex) {
  const normName = normalizeEnglishKey(doc.name);
  if (!normName || hasCjk(normName)) return null;

  const subtypeBucket = getDocumentSubtypeBucket(doc);
  let candidates = crossPackIndex.bySubtypeAndName.get(`${subtypeBucket}|${normName}`) ?? [];
  if (candidates.length === 0) {
    const fallback = crossPackIndex.byDocTypeAndName.get(`${doc.docType}|${normName}`) ?? [];
    if (fallback.length > 0 && doc.docType !== "Item") {
      candidates = fallback;
    }
  }
  if (candidates.length === 0) return null;

  let pool = candidates;
  if (doc.rulesEdition === "2014" || doc.rulesEdition === "2024") {
    const edMatch = pool.filter(c => c.rulesEdition === doc.rulesEdition);
    if (edMatch.length > 0) pool = edMatch;
  }

  /** @type {Set<string>} */
  const zhNames = new Set();
  for (const item of pool) {
    if (!item.zhName) continue;
    const cleaned = fixTranslatedName(item.zhName, doc.name, doc.itemSubType ?? null);
    const norm = normalizeChineseKey(cleaned);
    if (norm) zhNames.add(norm);
  }
  if (zhNames.size > 1) return null;

  const withDesc = pool.find(item => typeof item.entry.description === "string" && hasCjk(item.entry.description));
  if (withDesc) return withDesc;
  const withName = pool.find(item => Boolean(item.zhName) && hasCjk(item.zhName));
  return withName ?? pool[0];
}
