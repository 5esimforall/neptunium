// @ts-check

import { normalizeKeyPart } from "../identity.mjs";
import { fixTranslatedName } from "./name-sanitizer.mjs";

/** @typedef {import('../../../../types/babele.d.ts').BabeleEntryPayload} BabeleEntryPayload */
/** @typedef {import('../../../../types/babele.d.ts').BabeleCollectionFile} BabeleCollectionFile */
/** @typedef {import('../../../../types/babele.d.ts').BabeleSourceDocument} BabeleSourceDocument */
/** @typedef {import('../../../../types/babele.d.ts').SnapshotTranslationCandidate} SnapshotTranslationCandidate */
/** @typedef {import('../../../../types/fiveetools.d.ts').EntityType} EntityType */
/** @typedef {import('../../../../types/snapshot.d.ts').GenericEntityIndexEntry} GenericEntityIndexEntry */
/** @typedef {import('../../../../types/snapshot.d.ts').MonsterIndexEntry} MonsterIndexEntry */
/** @typedef {import('../../../../types/snapshot.d.ts').SourceCatalogEntry} SourceCatalogEntry */
/** @typedef {import('../../../../types/snapshot.d.ts').SpellIndexEntry} SpellIndexEntry */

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

const CJK_RE = /[\u4e00-\u9fff]/;
const FOUNDRY_ID_RE = /^[A-Za-z0-9]{16}$/;
const EQUIPMENT_SUBTYPES = new Set([
  "weapon",
  "equipment",
  "consumable",
  "tool",
  "loot",
  "container",
  "backpack",
]);

/** @type {Readonly<Record<string, readonly string[]>>} */
const BUILTIN_BOOK_SOURCE_ALIASES = Object.freeze({
  phb: ["phb"],
  "phb '14": ["phb"],
  "player's handbook": ["phb", "xphb"],
  "phb '24": ["xphb"],
  xphb: ["xphb"],
  "free basic rules (2024)": ["xphb", "xdmg", "xmm"],
  "srd 5.2": ["xphb", "xdmg", "xmm"],
  "srd 5.1": ["phb", "dmg", "mm"],
  dmg: ["dmg"],
  "dmg '14": ["dmg"],
  "dmg '24": ["xdmg"],
  xdmg: ["xdmg"],
  mm: ["mm"],
  "mm '14": ["mm"],
  "mm '24": ["xmm"],
  xmm: ["xmm"],
  xgte: ["xge"],
  xge: ["xge"],
  tcoe: ["tce"],
  tce: ["tce"],
  ftod: ["ftd"],
  ftd: ["ftd"],
  vgtm: ["vgm"],
  vgm: ["vgm"],
  mtof: ["mtf"],
  mtf: ["mtf"],
  mpmm: ["mpmm"],
  scag: ["scag"],
  erlw: ["erlw"],
  egw: ["egw"],
  vrgr: ["vrgr"],
  scc: ["scc"],
  bgg: ["bgg"],
  bmt: ["bmt"],
  efa: ["efa"],
  frhof: ["frhof"],
  fraif: ["fraif"],
  rhw: ["rhw"],
  au: ["au"],
});

/**
 * Test whether text contains CJK Unified Ideographs.
 * @param {unknown} value
 * @returns {boolean}
 */
export function hasCjk(value) {
  return typeof value === "string" && CJK_RE.test(value);
}

/**
 * Recursively check whether any nested string value inside a Babele payload contains CJK characters.
 * Avoids throwing or allocating large JSON strings.
 * @param {unknown} value
 * @returns {boolean}
 */
export function objHasCjk(value) {
  if (typeof value === "string") return CJK_RE.test(value);
  if (!value || typeof value !== "object") return false;
  if (Array.isArray(value)) {
    for (const item of value) {
      if (objHasCjk(item)) return true;
    }
    return false;
  }
  for (const val of Object.values(value)) {
    if (objHasCjk(val)) return true;
  }
  return false;
}

/**
 * Normalize an English document name into a canonical lookup key (NFC, straight quotes, collapsed whitespace, lowercase).
 * @param {unknown} value
 * @returns {string}
 */
export function normalizeEnglishKey(value) {
  if (typeof value !== "string") return "";
  return value
    .normalize("NFC")
    .replace(/[\u2018\u2019\u02bc]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/**
 * Normalize Chinese display title for agreement checks across duplicate-name sources.
 * @param {unknown} value
 * @returns {string}
 */
function normalizeChineseAgreementKey(value) {
  if (typeof value !== "string") return "";
  return value
    .normalize("NFKC")
    .replace(/\s+/g, "")
    .trim()
    .toLowerCase();
}

/**
 * Build compact ASCII slug for cross-pack Babele comparison.
 * @param {unknown} value
 * @returns {string}
 */
export function slugifyEnglishIdentifier(value) {
  return normalizeEnglishKey(value)
    .replace(/[^a-z0-9]+/g, "");
}

/**
 * Return true when package is an automation module whose English document `name` must never be overwritten.
 * @param {string | null | undefined} packageId
 * @returns {boolean}
 */
export function isAutomationProtectedPackage(packageId) {
  return typeof packageId === "string" && AUTOMATION_PROTECTED_NAME_MODULES.has(packageId);
}

/**
 * Classify a Foundry document into a fine-grained subtype bucket to prevent cross-category collisions
 * (e.g., `Shield` spell vs `Shield` armor).
 * @param {Pick<BabeleSourceDocument, "docType" | "subtype">} doc
 * @returns {string}
 */
export function getDocumentSubtypeBucket(doc) {
  if (doc.docType !== "Item") return doc.docType;
  const sub = doc.subtype ?? "";
  if (sub === "spell") return "Item:spell";
  if (sub === "class") return "Item:class";
  if (sub === "subclass") return "Item:subclass";
  if (sub === "race") return "Item:race";
  if (sub === "background") return "Item:background";
  if (sub === "facility") return "Item:facility";
  if (sub === "feat") return "Item:feat";
  if (EQUIPMENT_SUBTYPES.has(sub)) return "Item:equipment";
  return `Item:${sub || "other"}`;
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
 * Map a Foundry compendium document shape to ordered Neptunium `EntityType` candidates.
 * @param {Pick<BabeleSourceDocument, "docType" | "subtype" | "featSubType">} doc
 * @returns {EntityType[]}
 */
export function resolveDocumentCandidateEntityTypes(doc) {
  if (doc.docType === "Item") {
    const sub = doc.subtype ?? "";
    if (sub === "spell") return ["spell"];
    if (sub === "class") return ["class"];
    if (sub === "subclass") return ["subclass"];
    if (sub === "race") return ["race"];
    if (sub === "background") return ["background"];
    if (sub === "facility") return ["bastion"];
    if (sub === "feat") {
      if (doc.featSubType === "class") {
        return ["classFeature", "subclassFeature", "optionalfeature", "feat", "reward", "action"];
      }
      if (doc.featSubType === "eldritchInvocation" || doc.featSubType === "metamagic" || doc.featSubType === "fightingStyle") {
        return ["optionalfeature", "classFeature", "subclassFeature", "feat", "reward"];
      }
      if (doc.featSubType === "supernaturalGift") {
        return ["reward", "feat", "optionalfeature"];
      }
      if (doc.featSubType === "race" || doc.featSubType === "background") {
        return ["feat", "classFeature", "subclassFeature", "optionalfeature", "reward"];
      }
      return ["feat", "classFeature", "subclassFeature", "optionalfeature", "reward", "action"];
    }
    if (EQUIPMENT_SUBTYPES.has(sub)) return ["item"];
    return ["item", "feat", "reward", "optionalfeature", "action"];
  }
  if (doc.docType === "Actor") {
    if (doc.subtype === "vehicle") return ["vehicle"];
    if (doc.subtype === "group") return [];
    return ["monster", "object"];
  }
  if (doc.docType === "RollTable") return ["table"];
  if (doc.docType === "Cards") return ["deck"];
  if (doc.docType === "JournalEntry") return ["condition", "action", "reward"];
  return [];
}

/**
 * Build normalized source alias map (`Map<normalizedLabelOrCode, Set<normalized5etoolsSource>>`)
 * combining built-in abbreviations with a snapshot's `index/sources.json` catalog.
 * @param {readonly SourceCatalogEntry[]} [sourceCatalog]
 * @returns {Map<string, Set<string>>}
 */
export function buildSourceAliasLookup(sourceCatalog = []) {
  /** @type {Map<string, Set<string>>} */
  const aliasMap = new Map();

  /** @param {unknown} rawAlias @param {unknown} targetSource */
  function addAlias(rawAlias, targetSource) {
    const alias = normalizeEnglishKey(rawAlias);
    const target = normalizeKeyPart(targetSource);
    if (!alias || !target) return;
    let set = aliasMap.get(alias);
    if (!set) {
      set = new Set();
      aliasMap.set(alias, set);
    }
    set.add(target);
  }

  for (const [alias, targets] of Object.entries(BUILTIN_BOOK_SOURCE_ALIASES)) {
    for (const target of targets) {
      addAlias(alias, target);
    }
  }

  for (const entry of sourceCatalog) {
    if (!entry?.source) continue;
    addAlias(entry.source, entry.source);
    addAlias(entry.abbreviation, entry.source);
    addAlias(entry.englishName, entry.source);
    addAlias(entry.chineseName, entry.source);
  }

  return aliasMap;
}

/**
 * @param {Map<string, SnapshotTranslationCandidate[]>} map
 * @param {string} key
 * @param {SnapshotTranslationCandidate} candidate
 */
function pushCandidate(map, key, candidate) {
  let list = map.get(key);
  if (!list) {
    list = [];
    map.set(key, list);
  }
  list.push(candidate);
}

/**
 * Build an in-memory multi-entity lookup index from a Neptunium snapshot's lightweight `index/*.json` arrays.
 * Only indexes records that already have both a non-CJK English name and a CJK Chinese name.
 * @param {{
 *   spells?: readonly SpellIndexEntry[],
 *   monsters?: readonly MonsterIndexEntry[],
 *   entitiesByType?: Partial<Record<EntityType, readonly GenericEntityIndexEntry[]>>,
 * }} indexes
 * @returns {{
 *   strictBySource: Map<string, SnapshotTranslationCandidate[]>,
 *   byName: Map<string, SnapshotTranslationCandidate[]>,
 *   totalIndexed: number,
 * }}
 */
export function buildSnapshotTranslationIndex({
  spells = [],
  monsters = [],
  entitiesByType = {},
} = {}) {
  /** @type {Map<string, SnapshotTranslationCandidate[]>} */
  const strictBySource = new Map();
  /** @type {Map<string, SnapshotTranslationCandidate[]>} */
  const byName = new Map();
  let totalIndexed = 0;

  /** @param {SnapshotTranslationCandidate} candidate */
  function add(candidate) {
    const engKey = normalizeEnglishKey(candidate.englishName);
    if (!engKey || hasCjk(engKey) || !hasCjk(candidate.chineseName)) return;
    const srcNorm = normalizeKeyPart(candidate.source);
    totalIndexed += 1;
    if (srcNorm) {
      pushCandidate(strictBySource, `${candidate.prop}|${srcNorm}|${engKey}`, candidate);
    }
    pushCandidate(byName, `${candidate.prop}|${engKey}`, candidate);
  }

  for (const s of spells) {
    if (!s?.englishName || !s?.chineseName) continue;
    add({
      prop: "spell",
      key: s.key,
      bucket: s.bucket,
      source: s.source,
      rulesEdition: s.rulesEdition,
      englishName: s.englishName,
      chineseName: s.chineseName,
      level: s.level,
    });
  }

  for (const m of monsters) {
    if (!m?.englishName || !m?.chineseName) continue;
    add({
      prop: "monster",
      key: m.key,
      bucket: m.bucket,
      source: m.source,
      rulesEdition: m.rulesEdition,
      englishName: m.englishName,
      chineseName: m.chineseName,
      crNumeric: m.crNumeric,
    });
  }

  for (const [propKey, entries] of Object.entries(entitiesByType)) {
    if (!Array.isArray(entries) || propKey === "spell" || propKey === "monster") continue;
    for (const e of entries) {
      if (!e?.englishName || !e?.chineseName) continue;
      add({
        prop: /** @type {EntityType} */ (propKey),
        key: e.key,
        bucket: e.bucket,
        source: e.source,
        rulesEdition: e.rulesEdition,
        englishName: e.englishName,
        chineseName: e.chineseName,
        ...(e.qualifier ? { qualifier: e.qualifier } : {}),
      });
    }
  }

  return { strictBySource, byName, totalIndexed };
}

/**
 * Filter candidate pool by invariant sanity checks (spell level match, NPC CR match).
 * @param {readonly SnapshotTranslationCandidate[]} pool
 * @param {BabeleSourceDocument} doc
 * @returns {SnapshotTranslationCandidate[]}
 */
function applySanityFilters(pool, doc) {
  return pool.filter(c => {
    if (
      doc.docType === "Item"
      && doc.subtype === "spell"
      && c.prop === "spell"
      && Number.isInteger(doc.spellLevel)
      && Number.isInteger(c.level)
      && doc.spellLevel !== c.level
    ) {
      return false;
    }
    if (
      doc.docType === "Actor"
      && doc.subtype !== "vehicle"
      && c.prop === "monster"
      && typeof doc.crNumeric === "number"
      && typeof c.crNumeric === "number"
      && doc.crNumeric !== c.crNumeric
    ) {
      return false;
    }
    return true;
  });
}

/**
 * Choose highest-confidence candidate when a pool agrees on Chinese identity.
 * @param {readonly SnapshotTranslationCandidate[]} pool
 * @param {"2014" | "2024" | "unknown" | undefined} edition
 * @returns {SnapshotTranslationCandidate}
 */
function pickRepresentativeCandidate(pool, edition) {
  if (edition === "2014" || edition === "2024") {
    const edMatch = pool.find(c => c.rulesEdition === edition);
    if (edMatch) return edMatch;
  }
  return pool[0];
}

/**
 * Test whether all candidates in `pool` agree on one sanitized Chinese title.
 * Returns empty string arrays cleanly when unanimous, else returns distinct candidates for audit logging.
 * @param {readonly SnapshotTranslationCandidate[]} pool
 * @param {BabeleSourceDocument} doc
 * @returns {{ unanimous: boolean, distinctNames: string[] }}
 */
function checkChineseAgreement(pool, doc) {
  /** @type {Set<string>} */
  const normSet = new Set();
  /** @type {string[]} */
  const distinctDisplay = [];

  for (const cand of pool) {
    const cleaned = fixTranslatedName(cand.chineseName, doc.name, doc.itemSubType ?? null);
    const norm = normalizeChineseAgreementKey(cleaned);
    if (!norm) continue;
    if (!normSet.has(norm)) {
      normSet.add(norm);
      distinctDisplay.push(`${cleaned} (${cand.source})`);
    }
  }
  return {
    unanimous: normSet.size === 1,
    distinctNames: distinctDisplay,
  };
}

/**
 * Deterministically match a Foundry compendium document against a Neptunium snapshot index.
 * Never guesses when candidates from multiple editions/sources disagree on Chinese translation.
 * @param {BabeleSourceDocument} doc
 * @param {ReturnType<typeof buildSnapshotTranslationIndex>} snapshotIndex
 * @param {Map<string, Set<string>>} [sourceAliasMap]
 * @returns {{ matched: true, tier: "5etools-strict" | "5etools-name-unique-same-edition" | "5etools-name-unique-cross-source", candidate: SnapshotTranslationCandidate } | { matched: false, reason: "ambiguous" | "unmatched", candidates?: string[] }}
 */
export function matchDocumentToSnapshotIndex(doc, snapshotIndex, sourceAliasMap = buildSourceAliasLookup()) {
  const engKey = normalizeEnglishKey(doc.name);
  if (!engKey || hasCjk(engKey)) {
    return { matched: false, reason: "unmatched" };
  }

  const propOrder = resolveDocumentCandidateEntityTypes(doc);
  if (propOrder.length === 0) {
    return { matched: false, reason: "unmatched" };
  }

  /** @type {Set<string>} */
  const resolvedSourceCodes = new Set();
  if (doc.sourceBook) {
    const direct = normalizeKeyPart(doc.sourceBook);
    if (direct) resolvedSourceCodes.add(direct);
    const aliased = sourceAliasMap.get(normalizeEnglishKey(doc.sourceBook));
    if (aliased) {
      for (const code of aliased) resolvedSourceCodes.add(code);
    }
  }

  /** @type {string[]} */
  const ambiguousNotes = [];

  for (const prop of propOrder) {
    // Tier 1: strict source match
    if (resolvedSourceCodes.size > 0) {
      /** @type {SnapshotTranslationCandidate[]} */
      const strictPool = [];
      for (const srcCode of resolvedSourceCodes) {
        const hits = snapshotIndex.strictBySource.get(`${prop}|${srcCode}|${engKey}`);
        if (hits) strictPool.push(...hits);
      }
      const filteredStrict = applySanityFilters(strictPool, doc);
      if (filteredStrict.length > 0) {
        const agreement = checkChineseAgreement(filteredStrict, doc);
        if (agreement.unanimous) {
          return {
            matched: true,
            tier: "5etools-strict",
            candidate: pickRepresentativeCandidate(filteredStrict, doc.rulesEdition),
          };
        }
        ambiguousNotes.push(...agreement.distinctNames);
        continue;
      }
    }

    // Tier 2 & 3: name lookup
    const nameHits = applySanityFilters(snapshotIndex.byName.get(`${prop}|${engKey}`) ?? [], doc);
    if (nameHits.length === 0) continue;

    if (doc.rulesEdition === "2014" || doc.rulesEdition === "2024") {
      const sameEd = nameHits.filter(c => c.rulesEdition === doc.rulesEdition);
      if (sameEd.length > 0) {
        const sameEdAgreement = checkChineseAgreement(sameEd, doc);
        if (sameEdAgreement.unanimous) {
          return {
            matched: true,
            tier: "5etools-name-unique-same-edition",
            candidate: pickRepresentativeCandidate(sameEd, doc.rulesEdition),
          };
        }
        ambiguousNotes.push(...sameEdAgreement.distinctNames);
        continue;
      }
    }

    const crossAgreement = checkChineseAgreement(nameHits, doc);
    if (crossAgreement.unanimous) {
      return {
        matched: true,
        tier: "5etools-name-unique-cross-source",
        candidate: pickRepresentativeCandidate(nameHits, doc.rulesEdition),
      };
    }
    ambiguousNotes.push(...crossAgreement.distinctNames);
  }

  if (ambiguousNotes.length > 0) {
    return {
      matched: false,
      reason: "ambiguous",
      candidates: [...new Set(ambiguousNotes)],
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
    const norm = normalizeChineseAgreementKey(cleaned);
    if (norm) zhNames.add(norm);
  }
  if (zhNames.size > 1) return null;

  const withDesc = pool.find(item => typeof item.entry.description === "string" && hasCjk(item.entry.description));
  if (withDesc) return withDesc;
  const withName = pool.find(item => Boolean(item.zhName) && hasCjk(item.zhName));
  return withName ?? pool[0];
}
