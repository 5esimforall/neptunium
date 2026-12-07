// @ts-check

import { buildAsciiIdentifier } from "./conversion-utils.mjs";
import { normalizeKeyPart } from "./identity.mjs";
import { OFFICIAL_SOURCE_ENTRIES, inferOfficialSourceEdition } from "./official-sources.mjs";

/** @typedef {import('../../../types/babele.d.ts').BabeleSourceDocument} BabeleSourceDocument */
/** @typedef {import('../../../types/correspondence.d.ts').CorrespondenceCategoryBucket} CorrespondenceCategoryBucket */
/** @template TCandidate @typedef {import('../../../types/correspondence.d.ts').CorrespondenceMatchResult<TCandidate>} CorrespondenceMatchResult */
/** @typedef {import('../../../types/correspondence.d.ts').CorrespondenceTier} CorrespondenceTier */
/** @typedef {import('../../../types/correspondence.d.ts').DescribeSnapshotOptions} DescribeSnapshotOptions */
/** @typedef {import('../../../types/correspondence.d.ts').EmbeddedFeatureLike} EmbeddedFeatureLike */
/** @typedef {import('../../../types/correspondence.d.ts').EntryInvariants} EntryInvariants */
/** @typedef {import('../../../types/correspondence.d.ts').EntryOwnerContext} EntryOwnerContext */
/** @typedef {import('../../../types/correspondence.d.ts').ReadonlySourceAliasLookup} ReadonlySourceAliasLookup */
/** @typedef {import('../../../types/correspondence.d.ts').ResolveSourceCodesOptions} ResolveSourceCodesOptions */
/** @typedef {import('../../../types/correspondence.d.ts').SnapshotCorrespondenceIndex} SnapshotCorrespondenceIndex */
/** @typedef {import('../../../types/correspondence.d.ts').SnapshotCorrespondenceIndexInput} SnapshotCorrespondenceIndexInput */
/** @typedef {import('../../../types/correspondence.d.ts').SnapshotCorrespondenceIndexOptions} SnapshotCorrespondenceIndexOptions */
/** @template [TRaw=unknown] @typedef {import('../../../types/correspondence.d.ts').SnapshotEntryDescriptor<TRaw>} SnapshotEntryDescriptor */
/** @typedef {import('../../../types/correspondence.d.ts').SnapshotEntryInput} SnapshotEntryInput */
/** @typedef {import('../../../types/correspondence.d.ts').SnapshotReference} SnapshotReference */
/** @typedef {import('../../../types/correspondence.d.ts').SourceAliasLookup} SourceAliasLookup */
/** @typedef {import('../../../types/fiveetools.d.ts').EntityType} EntityType */
/** @typedef {import('../../../types/fiveetools.d.ts').LibraryKind} LibraryKind */
/** @typedef {import('../../../types/fiveetools.d.ts').RulesEdition} RulesEdition */
/** @typedef {import('../../../types/snapshot.d.ts').SourceCatalogEntry} SourceCatalogEntry */

const CJK_RE = /[\u4e00-\u9fff]/;
const BILINGUAL_TAIL_RE = /^(.*[\u3400-\u9fff\uff09》」』】])\s+((?:\+\d+\s+)?[A-Z][A-Za-z0-9'’".,:;!?\-\u2013\u2014()/&+ ]*)$/u;
const BILINGUAL_HEAD_JOINER_RE = /[和与及或、]$/u;
const ROMAN_NUMERAL_ONLY_RE = /^[IVXLCDM]+$/i;
const PAGE_CITATION_SUFFIX_RE = /(?:[\s,;:—–-]+(?:pp?\.?|pgs?\.?|pages?|ch\.?|chapters?)\s*\d+(?:\s*[-–—]\s*\d+)?|\s+p\.?\d+|[\s,，;；]*第\s*\d+\s*[页頁章节]).*$/i;

const EQUIPMENT_SUBTYPES = new Set([
  "weapon",
  "equipment",
  "consumable",
  "tool",
  "loot",
  "container",
  "backpack",
]);

const ARMOR_SYSTEM_SUBTYPES = new Set([
  "light",
  "medium",
  "heavy",
  "natural",
  "shield",
]);

const OPTION_FEAT_SUBTYPES = new Set([
  "eldritchinvocation",
  "metamagic",
  "fightingstyle",
  "maneuver",
  "artificerinfusion",
  "arcaneshot",
  "elementaldiscipline",
  "rune",
  "pact",
  "huntersprey",
]);

const PHYSICAL_ITEM_BUCKETS = new Set([
  "weapon",
  "armor",
  "equipment",
  "consumable",
  "tool",
  "container",
  "loot",
]);

/** @type {Readonly<Record<string, readonly string[]>>} */
export const BUILTIN_BOOK_SOURCE_ALIASES = Object.freeze({
  phb: Object.freeze(["phb"]),
  "phb '14": Object.freeze(["phb"]),
  "phb'14": Object.freeze(["phb"]),
  "phb 2014": Object.freeze(["phb"]),
  "player's handbook (2014)": Object.freeze(["phb"]),
  "player's handbook": Object.freeze(["phb", "xphb"]),
  "phb '24": Object.freeze(["xphb"]),
  "phb'24": Object.freeze(["xphb"]),
  "phb 2024": Object.freeze(["xphb"]),
  "player's handbook (2024)": Object.freeze(["xphb"]),
  xphb: Object.freeze(["xphb"]),
  "free basic rules (2024)": Object.freeze(["xphb", "xdmg", "xmm"]),
  "free rules (2024)": Object.freeze(["xphb", "xdmg", "xmm"]),
  "d&d free rules (2024)": Object.freeze(["xphb", "xdmg", "xmm"]),
  "dnd free rules (2024)": Object.freeze(["xphb", "xdmg", "xmm"]),
  "srd 5.2": Object.freeze(["xphb", "xdmg", "xmm"]),
  "srd5.2": Object.freeze(["xphb", "xdmg", "xmm"]),
  "system reference document 5.2": Object.freeze(["xphb", "xdmg", "xmm"]),
  "free basic rules (2014)": Object.freeze(["phb", "dmg", "mm"]),
  "basic rules (2014)": Object.freeze(["phb", "dmg", "mm"]),
  "basic rules": Object.freeze(["phb", "dmg", "mm"]),
  "srd 5.1": Object.freeze(["phb", "dmg", "mm"]),
  "srd5.1": Object.freeze(["phb", "dmg", "mm"]),
  "system reference document 5.1": Object.freeze(["phb", "dmg", "mm"]),
  srd: Object.freeze(["phb", "dmg", "mm", "xphb", "xdmg", "xmm"]),
  "system reference document": Object.freeze(["phb", "dmg", "mm", "xphb", "xdmg", "xmm"]),
  "free basic rules": Object.freeze(["phb", "dmg", "mm", "xphb", "xdmg", "xmm"]),
  "free rules": Object.freeze(["phb", "dmg", "mm", "xphb", "xdmg", "xmm"]),
  dmg: Object.freeze(["dmg"]),
  "dmg '14": Object.freeze(["dmg"]),
  "dmg'14": Object.freeze(["dmg"]),
  "dmg 2014": Object.freeze(["dmg"]),
  "dungeon master's guide (2014)": Object.freeze(["dmg"]),
  "dungeon master's guide": Object.freeze(["dmg", "xdmg"]),
  "dmg '24": Object.freeze(["xdmg"]),
  "dmg'24": Object.freeze(["xdmg"]),
  "dmg 2024": Object.freeze(["xdmg"]),
  "dungeon master's guide (2024)": Object.freeze(["xdmg"]),
  xdmg: Object.freeze(["xdmg"]),
  mm: Object.freeze(["mm"]),
  "mm '14": Object.freeze(["mm"]),
  "mm'14": Object.freeze(["mm"]),
  "mm 2014": Object.freeze(["mm"]),
  "monster manual (2014)": Object.freeze(["mm"]),
  "monster manual": Object.freeze(["mm", "xmm"]),
  "mm '24": Object.freeze(["xmm"]),
  "mm'24": Object.freeze(["xmm"]),
  "mm 2024": Object.freeze(["xmm"]),
  "mm '25": Object.freeze(["xmm"]),
  "mm'25": Object.freeze(["xmm"]),
  "mm 2025": Object.freeze(["xmm"]),
  "monster manual (2024)": Object.freeze(["xmm"]),
  "monster manual (2025)": Object.freeze(["xmm"]),
  xmm: Object.freeze(["xmm"]),
  tce: Object.freeze(["tce"]),
  tcoe: Object.freeze(["tce"]),
  "tasha's cauldron of everything": Object.freeze(["tce"]),
  xge: Object.freeze(["xge"]),
  xgte: Object.freeze(["xge"]),
  "xanathar's guide to everything": Object.freeze(["xge"]),
  ftd: Object.freeze(["ftd"]),
  ftod: Object.freeze(["ftd"]),
  "fizban's treasury of dragons": Object.freeze(["ftd"]),
  vgm: Object.freeze(["vgm"]),
  vgtm: Object.freeze(["vgm"]),
  "volo's guide to monsters": Object.freeze(["vgm"]),
  mtf: Object.freeze(["mtf"]),
  mtof: Object.freeze(["mtf"]),
  "mordenkainen's tome of foes": Object.freeze(["mtf"]),
  mpmm: Object.freeze(["mpmm"]),
  motm: Object.freeze(["mpmm"]),
  "monsters of the multiverse": Object.freeze(["mpmm"]),
  "mordenkainen presents: monsters of the multiverse": Object.freeze(["mpmm"]),
  scag: Object.freeze(["scag"]),
  "sword coast adventurer's guide": Object.freeze(["scag"]),
  erlw: Object.freeze(["erlw"]),
  "eberron: rising from the last war": Object.freeze(["erlw"]),
  egw: Object.freeze(["egw"]),
  egtw: Object.freeze(["egw"]),
  "explorer's guide to wildemount": Object.freeze(["egw"]),
  vrgr: Object.freeze(["vrgr"]),
  "van richten's guide to ravenloft": Object.freeze(["vrgr"]),
  scc: Object.freeze(["scc"]),
  "strixhaven: a curriculum of chaos": Object.freeze(["scc"]),
  bgg: Object.freeze(["bgg"]),
  gotg: Object.freeze(["bgg"]),
  "bigby presents: glory of the giants": Object.freeze(["bgg"]),
  bmt: Object.freeze(["bmt"]),
  tbomt: Object.freeze(["bmt"]),
  "the book of many things": Object.freeze(["bmt"]),
  "book of many things": Object.freeze(["bmt"]),
  efa: Object.freeze(["efa"]),
  "eberron: forge of the artificer": Object.freeze(["efa"]),
  frhof: Object.freeze(["frhof"]),
  "forgotten realms: heroes of faerun": Object.freeze(["frhof"]),
  "forgotten realms: heroes of faerûn": Object.freeze(["frhof"]),
  "heroes of faerun": Object.freeze(["frhof"]),
  "heroes of faerûn": Object.freeze(["frhof"]),
  fraif: Object.freeze(["fraif"]),
  "forgotten realms: adventures in faerun": Object.freeze(["fraif"]),
  "forgotten realms: adventures in faerûn": Object.freeze(["fraif"]),
  "adventures in faerun": Object.freeze(["fraif"]),
  "adventures in faerûn": Object.freeze(["fraif"]),
  rhw: Object.freeze(["rhw"]),
  "ravenloft: the horrors within": Object.freeze(["rhw"]),
  au: Object.freeze(["au"]),
  "arcana unleashed": Object.freeze(["au"]),
});

const STANDARD_BASE_WEAPON_NAMES = Object.freeze([
  "double-bladed scimitar",
  "hoopak",
  "heavy crossbow",
  "light crossbow",
  "hand crossbow",
  "light hammer",
  "war pick",
  "greatclub",
  "greataxe",
  "greatsword",
  "longsword",
  "shortsword",
  "quarterstaff",
  "battleaxe",
  "handaxe",
  "warhammer",
  "morningstar",
  "scimitar",
  "rapier",
  "halberd",
  "glaive",
  "trident",
  "longbow",
  "shortbow",
  "javelin",
  "dagger",
  "blowgun",
  "musket",
  "pistol",
  "sickle",
  "flail",
  "lance",
  "spear",
  "sling",
  "maul",
  "mace",
  "pike",
  "whip",
  "club",
  "dart",
  "net",
]);

const STANDARD_BASE_ARMOR_NAMES = Object.freeze([
  "studded leather armor",
  "studded leather",
  "half plate armor",
  "half plate",
  "padded armor",
  "leather armor",
  "hide armor",
  "chain shirt",
  "scale mail",
  "breastplate",
  "ring mail",
  "chain mail",
  "splint armor",
  "plate armor",
  "splint",
  "plate",
  "shield",
]);

/** @param {readonly string[]} names */
const equipmentPatterns = names => names.map(name => new RegExp(`(?:^|[^a-z])${name.replace(/[- ]+/g, "[- ]+")}(?:$|[^a-z])`, "i"));
const STANDARD_WEAPON_REGEXES = equipmentPatterns(STANDARD_BASE_WEAPON_NAMES);
const STANDARD_ARMOR_REGEXES = equipmentPatterns(STANDARD_BASE_ARMOR_NAMES);

/**
 * Test whether text contains CJK Unified Ideographs.
 * @param {unknown} value
 * @returns {boolean}
 */
export function hasCjk(value) {
  return typeof value === "string" && CJK_RE.test(value);
}

/**
 * Recursively check whether any nested string value inside an object or array contains CJK characters.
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
 * Normalize an English document or entity name into a canonical lookup key
 * (NFC, straight quotes, collapsed whitespace, lowercase).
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
 * Normalize a Chinese title into a compact comparison key (NFKC, whitespace stripped, lowercase).
 * @param {unknown} value
 * @returns {string}
 */
export function normalizeChineseKey(value) {
  if (typeof value !== "string") return "";
  return value
    .normalize("NFKC")
    .replace(/\s+/g, "")
    .trim()
    .toLowerCase();
}

/**
 * Build a compact lowercase ASCII alphanumeric slug (`[a-z0-9]+`).
 * @param {unknown} value
 * @returns {string}
 */
export function slugifyEnglishIdentifier(value) {
  if (typeof value !== "string") return "";
  return normalizeEnglishKey(value)
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/[^a-z0-9]+/g, "");
}

/**
 * Test whether a single clause inside `(...)` or `（...）` is a creature/feature usage, recharge, or action-cost badge.
 * Preserves semantic qualifiers like `(Fire)`, `(Bite)`, or `(2-Handed)`.
 * @param {string} rawClause
 * @returns {boolean}
 */
function isFeatureUsageBadgeClause(rawClause) {
  const clause = rawClause.trim();
  if (!clause) return true;
  if (/^recharges?\b/i.test(clause)) return true;
  if (/^\d+\s*\/\s*(?:turn|round|day|night|week|rest|short\s+rest|long\s+rest|sr|lr)\b/i.test(clause)) return true;
  if (/^(?:at\s+will|once\s+per\s+(?:turn|round|day|short\s+rest|long\s+rest))\b/i.test(clause)) return true;
  if (/^costs?\s+\d+\s+(?:legendary\s+|mythic\s+|lair\s+)?actions?\b/i.test(clause)) return true;
  if (/^\d+\s+charges?\b/i.test(clause)) return true;
  if (/^(?:充能\s*\d*(?:\s*[-–—~～]\s*\d+)?|(?:短休|长休|短或长休)后充能)$/u.test(clause)) return true;
  if (/^\d+\s*(?:次\s*)?\/\s*(?:回合|轮|日|天|短休|长休|短或长休)(?:[,，]\s*或.*)?$/u.test(clause)) return true;
  if (/^每(?:回合|轮|日|天|次短休|次长休)\s*\d+\s*次$/u.test(clause)) return true;
  if (/^(?:消耗|花费)\s*\d+\s*(?:点|个)?(?:传奇|神话|巢穴)?动作$/u.test(clause)) return true;
  if (/^\d+\s*(?:点|发)?充能$/u.test(clause)) return true;
  return false;
}

/**
 * Strip 5etools `{@recharge ...}` tags and English/Chinese parenthesized recharge, per-day/rest/turn,
 * charge, or legendary-action-cost badges while preserving non-usage qualifiers.
 * @param {unknown} name
 * @returns {string}
 */
export function stripFeatureUsageSuffix(name) {
  if (typeof name !== "string") return "";
  const withoutTag = name
    .replace(/\{@recharge\b[^}]*\}/gi, "")
    .replace(/\(\s*\)|（\s*）/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!withoutTag) return "";

  const parts = withoutTag.split(/(\([^()]+\)|（[^（）]+）)/g).filter(Boolean);
  /** @type {string[]} */
  const kept = [];

  for (const part of parts) {
    const isAsciiParen = part.startsWith("(") && part.endsWith(")");
    const isFullParen = part.startsWith("（") && part.endsWith("）");
    if (!isAsciiParen && !isFullParen) {
      kept.push(part);
      continue;
    }
    const inner = part.slice(1, -1).trim();
    const clauses = inner.split(/\s*[;；]\s*/).filter(Boolean);
    const remaining = clauses.filter(c => !isFeatureUsageBadgeClause(c));
    if (remaining.length === 0) {
      continue;
    }
    if (remaining.length === clauses.length) {
      kept.push(part);
    } else {
      kept.push(isFullParen ? `（${remaining.join("；")}）` : `(${remaining.join("; ")})`);
    }
  }

  return kept
    .join("")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Split an unambiguous bilingual display title (`"火球术 Fireball"`, `"+1 焰舌长剑 +1 Flame Tongue Longsword"`)
 * into `{ chineseHead, englishTail }`, returning `null` when ambiguous or single-language.
 * @param {string} rawTitle
 * @returns {{ chineseHead: string, englishTail: string } | null}
 */
function splitBilingualDisplayTitle(rawTitle) {
  const trimmed = rawTitle.trim();
  if (!trimmed || !hasCjk(trimmed)) return null;
  const match = BILINGUAL_TAIL_RE.exec(trimmed);
  if (!match) return null;
  const head = match[1]?.trim() ?? "";
  const tail = match[2]?.trim() ?? "";
  if (!head || !tail || !hasCjk(head) || hasCjk(tail)) return null;
  if (BILINGUAL_HEAD_JOINER_RE.test(head)) return null;
  if (ROMAN_NUMERAL_ONLY_RE.test(tail)) return null;
  if (!/[A-Za-z].*[A-Za-z]/.test(tail)) return null;
  return { chineseHead: head, englishTail: tail };
}

/**
 * Unwrap a plain object or Foundry Document/DataModel shallowly so metadata fields can be inspected safely.
 * @param {unknown} docOrRow
 * @returns {Record<string, unknown> | null}
 */
function asInspectableRecord(docOrRow) {
  if (!docOrRow || typeof docOrRow !== "object") return null;
  return /** @type {Record<string, unknown>} */ (docOrRow);
}

/**
 * Build normalized source alias map (`Map<normalizedLabelOrCode, Set<normalized5etoolsSource>>`)
 * combining built-in abbreviations, official 5etools book metadata, and a snapshot's `index/sources.json` catalog.
 * @param {readonly SourceCatalogEntry[]} [sourceCatalog]
 * @returns {SourceAliasLookup}
 */
export function buildSourceAliasLookup(sourceCatalog = []) {
  /** @type {SourceAliasLookup} */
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

  for (const entry of OFFICIAL_SOURCE_ENTRIES) {
    addAlias(entry.source, entry.source);
    addAlias(entry.abbreviation, entry.source);
    addAlias(entry.englishName, entry.source);
    addAlias(entry.chineseName, entry.source);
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

const DEFAULT_SOURCE_ALIAS_MAP = buildSourceAliasLookup();

/**
 * Strip trailing page/chapter markers (`"PHB pg. 241"` -> `"PHB"`, `"TCoE, p. 108"` -> `"TCoE"`).
 * @param {string} raw
 * @returns {string}
 */
function stripSourceCitationSuffix(raw) {
  return raw
    .replace(PAGE_CITATION_SUFFIX_RE, "")
    .replace(/[\s,;:—–-]+$/, "")
    .trim();
}

/**
 * Resolve one or more raw book/citation strings (`"PHB pg. 241"`, `"TCoE"`, `"SRD 5.2"`) into canonical
 * lowercase 5etools source codes using `sourceAliasMap` and optional package `sourceBooks` mappings.
 * @param {string | readonly (string | null | undefined)[] | null | undefined} rawSource
 * @param {ResolveSourceCodesOptions} [options]
 * @returns {Set<string>}
 */
export function resolveSourceCodes(rawSource, options = {}) {
  /** @type {Set<string>} */
  const codes = new Set();
  if (!rawSource) return codes;

  const aliasMap = options.sourceAliasMap ?? DEFAULT_SOURCE_ALIAS_MAP;
  const allowUnknownDirect = options.allowUnknownDirect !== false;

  /** @type {Map<string, string> | null} */
  let normalizedSourceBooks = null;
  if (options.sourceBooks && typeof options.sourceBooks === "object") {
    normalizedSourceBooks = new Map();
    for (const [k, v] of Object.entries(options.sourceBooks)) {
      const nk = normalizeEnglishKey(k);
      if (nk && typeof v === "string" && v.trim()) {
        normalizedSourceBooks.set(nk, v.trim());
      }
    }
  }

  /**
   * @param {string} segment
   * @returns {boolean}
   */
  function matchKnownAliases(segment) {
    let matched = false;
    const normFull = normalizeEnglishKey(segment);
    const stripped = stripSourceCitationSuffix(segment);
    const normStripped = normalizeEnglishKey(stripped);

    for (const key of [normFull, normStripped]) {
      if (!key) continue;
      const directSet = aliasMap.get(key);
      if (directSet && directSet.size > 0) {
        for (const c of directSet) codes.add(c);
        matched = true;
      }
      const bookTitle = normalizedSourceBooks?.get(key);
      if (bookTitle) {
        const mappedTitleNorm = normalizeEnglishKey(bookTitle);
        const mappedStrippedNorm = normalizeEnglishKey(stripSourceCitationSuffix(bookTitle));
        for (const bk of [mappedTitleNorm, mappedStrippedNorm]) {
          if (!bk) continue;
          const mappedSet = aliasMap.get(bk);
          if (mappedSet && mappedSet.size > 0) {
            for (const c of mappedSet) codes.add(c);
            matched = true;
          }
        }
        if (!matched) {
          const fallbackCode = normalizeKeyPart(stripSourceCitationSuffix(bookTitle));
          if (fallbackCode) {
            codes.add(fallbackCode);
            matched = true;
          }
        }
      }
    }
    return matched;
  }

  const inputs = Array.isArray(rawSource) ? rawSource : [rawSource];
  for (const item of inputs) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (!trimmed) continue;

    if (matchKnownAliases(trimmed)) {
      continue;
    }

    if (/[;/|]/.test(trimmed)) {
      const parts = trimmed.split(/\s*[;/|]\s*/).filter(Boolean);
      let anySplitMatched = false;
      for (const part of parts) {
        if (matchKnownAliases(part)) {
          anySplitMatched = true;
        }
      }
      if (anySplitMatched) continue;
    }

    if (allowUnknownDirect) {
      const stripped = stripSourceCitationSuffix(trimmed);
      const directCode = normalizeKeyPart(stripped);
      if (directCode) {
        codes.add(directCode);
      }
    }
  }

  return codes;
}

/**
 * Infer `"2014" | "2024" | "unknown"` rules edition unambiguously from resolved 5etools source codes.
 * Returns `"unknown"` when codes are empty, homebrew/unrecognized, or span both 2014 and 2024.
 * @param {ReadonlySet<string>} sourceCodes
 * @returns {RulesEdition}
 */
function inferEditionFromSourceCodes(sourceCodes) {
  if (sourceCodes.size === 0) return "unknown";
  let saw2014 = false;
  let saw2024 = false;
  for (const code of sourceCodes) {
    const ed = inferOfficialSourceEdition(code);
    if (ed === "2024") {
      saw2024 = true;
    } else if (ed === "2014") {
      saw2014 = true;
    } else {
      return "unknown";
    }
  }
  if (saw2024 && !saw2014) return "2024";
  if (saw2014 && !saw2024) return "2014";
  return "unknown";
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
      const featSubNorm = (doc.featSubType ?? "").trim().toLowerCase();
      if (OPTION_FEAT_SUBTYPES.has(featSubNorm)) {
        return ["optionalfeature", "classFeature", "subclassFeature", "feat", "reward"];
      }
      if (featSubNorm === "class") {
        return ["classFeature", "subclassFeature", "optionalfeature", "feat", "reward", "action", "bastion"];
      }
      if (featSubNorm === "supernaturalgift") {
        return ["reward", "feat", "optionalfeature", "bastion"];
      }
      if (featSubNorm === "race" || featSubNorm === "background") {
        return ["feat", "classFeature", "subclassFeature", "optionalfeature", "reward", "bastion"];
      }
      return ["feat", "classFeature", "subclassFeature", "optionalfeature", "reward", "action", "bastion"];
    }
    if (EQUIPMENT_SUBTYPES.has(sub)) return ["item"];
    return ["item", "feat", "reward", "optionalfeature", "action", "bastion"];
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
 * Parse numeric Challenge Rating safely (`"1/4"` -> `0.25`, `"2"` -> `2`, `{ cr: "1/2" }` -> `0.5`).
 * @param {unknown} crVal
 * @returns {number | null}
 */
function parseNumericCr(crVal) {
  if (typeof crVal === "number" && Number.isFinite(crVal)) return crVal;
  if (crVal && typeof crVal === "object") {
    const obj = /** @type {{ value?: unknown, cr?: unknown }} */ (crVal);
    return parseNumericCr(obj.value ?? obj.cr);
  }
  if (typeof crVal === "string") {
    const trimmed = crVal.trim();
    if (!trimmed) return null;
    if (trimmed.includes("/")) {
      const [num, den] = trimmed.split("/").map(Number);
      if (Number.isFinite(num) && Number.isFinite(den) && den !== 0) return num / den;
    }
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/**
 * Normalize a supplied Latin-script class name into an ASCII class identifier (`"fighter"`, `"paladin"`).
 * @param {unknown} rawClass
 * @returns {string | null}
 */
function normalizeClassIdentifier(rawClass) {
  if (typeof rawClass !== "string") return null;
  const trimmed = rawClass.trim();
  if (!trimmed) return null;
  if (hasCjk(trimmed)) return null;
  const ident = buildAsciiIdentifier(trimmed);
  return ident || null;
}

/**
 * Normalize a subclass short or full name (`"Life Domain"` -> `"life"`, `"College of Lore"` -> `"lore"`).
 * @param {unknown} rawSubclass
 * @returns {string | null}
 */
function normalizeSubclassShortKey(rawSubclass) {
  if (typeof rawSubclass !== "string") return null;
  let norm = normalizeEnglishKey(rawSubclass);
  if (!norm) return null;
  norm = norm
    .replace(/^(?:path of (?:the )?|college of (?:the )?|way of (?:the )?|circle of (?:the )?|oath of (?:the )?|school of |order of (?:the )?|the )/, "")
    .replace(/(?:\s+domain|\s+patron|\s+conclave|\s+archetype|\s+origin|\s+bloodline)$/, "")
    .trim();
  return norm || null;
}

/**
 * Parse a 5etools snapshot `qualifier` string (`"fighter:phb@5"`, `"fighter:phb/battle master:phb@3"`)
 * into partial owner context fields.
 * @param {EntityType} prop
 * @param {string | null | undefined} qualifier
 * @returns {EntryOwnerContext}
 */
function parseSnapshotQualifierContext(prop, qualifier) {
  if (!qualifier || (prop !== "subclass" && prop !== "classFeature" && prop !== "subclassFeature")) {
    return { classIdentifier: null, subclassShortName: null, level: null };
  }
  const [ownerPart = "", lvPart = ""] = qualifier.split("@");
  const parsedLv = lvPart ? Number.parseInt(lvPart, 10) : Number.NaN;
  const level = Number.isInteger(parsedLv) && parsedLv >= 0 ? parsedLv : null;

  const [classSegment = "", subSegment = ""] = ownerPart.split("/");
  const rawClass = classSegment.split(":")[0]?.trim() ?? "";
  const rawSub = subSegment.split(":")[0]?.trim() ?? "";

  return {
    classIdentifier: normalizeClassIdentifier(rawClass),
    subclassShortName: prop === "subclassFeature" ? normalizeSubclassShortKey(rawSub) : null,
    level: prop === "subclass" ? null : level,
  };
}

/** For offline category comparison when the source has no finer item type.
 * @param {string | null} name @param {"weapon" | "armor"} category
 */
function hasEquipmentName(name, category) {
  const norm = normalizeEnglishKey(name);
  return (category === "weapon" ? STANDARD_WEAPON_REGEXES : STANDARD_ARMOR_REGEXES).some(re => re.test(norm));
}

/** Map `5etools-uni` ID prefixes (`spell:...`, `base-item:...`, etc.) to Neptunium `EntityType`. */
const UNI_KEY_PREFIX_TO_ENTITY_TYPE = Object.freeze({
  spell: "spell",
  monster: "monster",
  item: "item",
  "base-item": "item",
  "magic-variant": "item",
  feat: "feat",
  class: "class",
  subclass: "subclass",
  "class-feature": "classFeature",
  "subclass-feature": "subclassFeature",
  species: "race",
  subspecies: "race",
  race: "race",
  subrace: "race",
  background: "background",
  optfeature: "optionalfeature",
  "optional-feature": "optionalfeature",
  optionalfeature: "optionalfeature",
  action: "action",
  condition: "condition",
  disease: "condition",
  status: "condition",
  reward: "reward",
  boon: "reward",
  cult: "reward",
  object: "object",
  vehicle: "vehicle",
  "vehicle-upgrade": "vehicle",
  bastion: "bastion",
  facility: "bastion",
  deck: "deck",
  card: "deck",
  table: "table",
});

/**
 * Classify a Snapshot `item` entry into a `CorrespondenceCategoryBucket` and indicate whether subtype metadata was explicit.
 * @param {string | null} itemTypeRaw
 * @param {Record<string, unknown> | null} statsObj
 * @param {string | null} englishName
 * @returns {{ categoryBucket: CorrespondenceCategoryBucket, hasExplicitSubtype: boolean }}
 */
function classifySnapshotItemBucket(itemTypeRaw, statsObj, englishName) {
  const typeCode = typeof itemTypeRaw === "string"
    ? itemTypeRaw.split("|")[0]?.trim().toUpperCase() ?? ""
    : "";
  const weaponObj = asInspectableRecord(statsObj?.weapon);
  const armorObj = asInspectableRecord(statsObj?.armor);
  const extraObj = asInspectableRecord(statsObj?.extra);

  const isWeapon = typeCode === "M"
    || typeCode === "R"
    || Boolean(weaponObj && (weaponObj.category || weaponObj.dmg1))
    || statsObj?.weapon === true
    || typeof statsObj?.weaponCategory === "string"
    || typeof statsObj?.dmg1 === "string";
  if (isWeapon) return { categoryBucket: "weapon", hasExplicitSubtype: true };

  if (
    typeCode === "LA"
    || typeCode === "MA"
    || typeCode === "HA"
    || typeCode === "S"
    || Boolean(armorObj && (armorObj.ac != null || armorObj.shield))
    || statsObj?.armor === true
  ) {
    return { categoryBucket: "armor", hasExplicitSubtype: true };
  }

  if (
    typeCode === "A"
    || typeCode === "AF"
    || typeCode === "P"
    || typeCode === "SC"
    || typeCode === "WD"
    || typeCode === "FD"
    || typeCode === "EXP"
    || extraObj?.poison === true
    || statsObj?.poison === true
  ) {
    return { categoryBucket: "consumable", hasExplicitSubtype: true };
  }

  if (typeCode === "AT" || typeCode === "INS" || typeCode === "GS" || typeCode === "T") {
    return { categoryBucket: "tool", hasExplicitSubtype: true };
  }

  if (typeCode === "CONT" || (statsObj?.containerCapacity && typeof statsObj.containerCapacity === "object")) {
    return { categoryBucket: "container", hasExplicitSubtype: true };
  }

  if (
    typeCode === "W"
    || typeCode === "RG"
    || typeCode === "RD"
    || typeCode === "SCF"
    || Boolean(statsObj?.wondrous || statsObj?.reqAttune || extraObj?.staff || statsObj?.staff)
  ) {
    return { categoryBucket: "equipment", hasExplicitSubtype: true };
  }

  if (typeCode) {
    return { categoryBucket: "loot", hasExplicitSubtype: true };
  }

  // Fallback when only bare `prop: "item"` is provided without `itemType`
  if (englishName) {
    const inferredWeapon = hasEquipmentName(englishName, "weapon");
    if (inferredWeapon) return { categoryBucket: "weapon", hasExplicitSubtype: false };
    const inferredArmor = hasEquipmentName(englishName, "armor");
    if (inferredArmor) return { categoryBucket: "armor", hasExplicitSubtype: false };
  }

  return { categoryBucket: "equipment", hasExplicitSubtype: false };
}

/**
 * Map a Snapshot `EntityType` (and item metadata) to `CorrespondenceCategoryBucket`.
 * @param {EntityType} prop
 * @param {string | null} itemTypeRaw
 * @param {Record<string, unknown> | null} statsObj
 * @param {string | null} englishName
 * @returns {{ categoryBucket: CorrespondenceCategoryBucket, hasExplicitSubtype: boolean }}
 */
function resolveSnapshotCategory(prop, itemTypeRaw, statsObj, englishName) {
  switch (prop) {
    case "spell":
      return { categoryBucket: "spell", hasExplicitSubtype: true };
    case "monster":
      return { categoryBucket: "npc", hasExplicitSubtype: true };
    case "vehicle":
      return { categoryBucket: "vehicle", hasExplicitSubtype: true };
    case "object":
      return { categoryBucket: "object", hasExplicitSubtype: true };
    case "class":
      return { categoryBucket: "class", hasExplicitSubtype: true };
    case "subclass":
      return { categoryBucket: "subclass", hasExplicitSubtype: true };
    case "race":
      return { categoryBucket: "race", hasExplicitSubtype: true };
    case "background":
      return { categoryBucket: "background", hasExplicitSubtype: true };
    case "bastion":
      return { categoryBucket: "facility", hasExplicitSubtype: true };
    case "classFeature":
    case "subclassFeature":
      return { categoryBucket: "feat:class", hasExplicitSubtype: true };
    case "optionalfeature":
      return { categoryBucket: "feat:option", hasExplicitSubtype: true };
    case "feat":
    case "reward":
      return { categoryBucket: "feat:general", hasExplicitSubtype: true };
    case "table":
      return { categoryBucket: "table", hasExplicitSubtype: true };
    case "action":
    case "condition":
      return { categoryBucket: "journal", hasExplicitSubtype: true };
    case "deck":
      return { categoryBucket: "deck", hasExplicitSubtype: true };
    case "item":
      return classifySnapshotItemBucket(itemTypeRaw, statsObj, englishName);
    default:
      return { categoryBucket: "unknown", hasExplicitSubtype: false };
  }
}

/**
 * Normalize any Neptunium snapshot index row (`SpellIndexEntry`, `MonsterIndexEntry`, `GenericEntityIndexEntry`),
 * full shard record (`SpellShardRecord`, `MonsterShardRecord`, `GenericEntityShardRecord`), or dependency query
 * into a unified `SnapshotEntryDescriptor`.
 * @template {SnapshotEntryInput} T
 * @param {T} input
 * @param {DescribeSnapshotOptions} [options]
 * @returns {SnapshotEntryDescriptor<T>}
 */
export function describeSnapshotEntry(input, options = {}) {
  const rec = /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (input));
  const identity = asInspectableRecord(rec.identity);
  const uni = asInspectableRecord(rec.uni);
  const uniMeta = asInspectableRecord(uni?.meta);
  const uniStats = asInspectableRecord(uni?.stats);
  const uniText = asInspectableRecord(uni?.text);
  const enText = asInspectableRecord(uniText?.en);
  const zhText = asInspectableRecord(uniText?.zh);
  const uniOwner = asInspectableRecord(uniMeta?.owner);

  const key = typeof identity?.key === "string"
    ? identity.key
    : (typeof rec.key === "string" ? rec.key : (typeof uni?.id === "string" ? uni.id : null));

  /** @type {EntityType} */
  let prop = "item";
  if (typeof identity?.prop === "string") {
    prop = /** @type {EntityType} */ (identity.prop);
  } else if (typeof rec.prop === "string") {
    prop = /** @type {EntityType} */ (rec.prop);
  } else if (key?.includes(":")) {
    const prefix = key.split(":")[0].toLowerCase();
    const mapped = UNI_KEY_PREFIX_TO_ENTITY_TYPE[/** @type {keyof typeof UNI_KEY_PREFIX_TO_ENTITY_TYPE} */ (prefix)];
    if (mapped) prop = mapped;
  } else if (key?.startsWith("spell|") || (typeof rec.school === "string" && typeof rec.level === "number")) {
    prop = "spell";
  } else if (key?.startsWith("monster|") || ("crNumeric" in rec && "cr" in rec)) {
    prop = "monster";
  } else if (key?.includes("|")) {
    prop = /** @type {EntityType} */ (key.split("|")[0]);
  }

  const bucket = typeof rec.bucket === "string" && rec.bucket ? rec.bucket : null;
  const rawSource = typeof identity?.source === "string"
    ? identity.source
    : (typeof rec.source === "string" ? rec.source : (typeof uniMeta?.source === "string" ? uniMeta.source : null));

  const sourceCodes = resolveSourceCodes(rawSource, {
    sourceAliasMap: options.sourceAliasMap,
    allowUnknownDirect: true,
  });

  const hasExplicitEdition = (identity && typeof identity.rulesEdition === "string")
    || typeof rec.rulesEdition === "string";
  const rawEdition = /** @type {RulesEdition | undefined} */ (identity?.rulesEdition ?? rec.rulesEdition ?? uniMeta?.edition);
  /** @type {RulesEdition} */
  const rulesEdition = rawEdition === "2014" || rawEdition === "2024"
    ? rawEdition
    : (hasExplicitEdition && rawEdition === "unknown" ? "unknown" : inferEditionFromSourceCodes(sourceCodes));

  const rawLibrary = identity?.library ?? rec.library;
  /** @type {LibraryKind | "unknown"} */
  const library = rawLibrary === "official" || rawLibrary === "third-party" || rawLibrary === "ours"
    ? rawLibrary
    : "unknown";

  const englishNameCandidate = identity?.englishName
    ?? rec.englishName
    ?? (rec.pairingStatus !== "zh-only" && !(zhText && !enText) && typeof rec.name === "string" && !hasCjk(rec.name) ? rec.name : null)
    ?? (typeof enText?.name === "string" ? enText.name : null);
  const englishName = typeof englishNameCandidate === "string" && englishNameCandidate.trim()
    ? englishNameCandidate.trim()
    : null;

  const chineseNameCandidate = identity?.chineseName
    ?? rec.chineseName
    ?? (typeof rec.name === "string" && hasCjk(rec.name) ? rec.name : null)
    ?? (typeof zhText?.name === "string" ? zhText.name : null);
  const chineseName = typeof chineseNameCandidate === "string" && chineseNameCandidate.trim()
    ? chineseNameCandidate.trim()
    : null;

  const englishNameNorm = normalizeEnglishKey(englishName);
  const chineseNameNorm = normalizeChineseKey(chineseName);

  const qualifier = typeof identity?.qualifier === "string"
    ? identity.qualifier
    : (typeof rec.qualifier === "string" ? rec.qualifier : null);

  const itemTypeRaw = typeof rec.itemType === "string"
    ? rec.itemType
    : (typeof uniStats?.typeCode === "string" ? uniStats.typeCode : null);

  const { categoryBucket, hasExplicitSubtype } = resolveSnapshotCategory(
    prop,
    itemTypeRaw,
    uniStats,
    englishName,
  );

  // Owner context (`classIdentifier`, `subclassShortName`, `level`)
  const qualCtx = parseSnapshotQualifierContext(prop, qualifier);
  const owner = rec.featureOwner && typeof rec.featureOwner === "object" ? /** @type {Record<string,unknown>} */ (rec.featureOwner) : null;
  const directClass = normalizeClassIdentifier(owner ? owner.className : rec.classIdentifier ?? rec.className ?? uniOwner?.classSlug);
  const allowQualifierName = !owner && rec.pairingStatus !== "zh-only" && !(zhText && !enText);
  const directSub = prop === "subclassFeature"
    ? normalizeSubclassShortKey(owner?.subclassName ?? rec.subclassShortName ?? uniOwner?.subclassSlug)
    : null;
  const rawFeatLevel = prop !== "spell"
    ? (typeof rec.level === "number" ? rec.level : (typeof uniStats?.level === "number" ? uniStats.level : null))
    : null;
  const featLevel = typeof rawFeatLevel === "number" && Number.isInteger(rawFeatLevel) && rawFeatLevel >= 0
    ? rawFeatLevel
    : qualCtx.level;

  /** @type {EntryOwnerContext} */
  const ownerContext = {
    classIdentifier: directClass ?? (allowQualifierName ? qualCtx.classIdentifier : null),
    subclassShortName: directSub ?? (allowQualifierName ? qualCtx.subclassShortName : null),
    level: featLevel,
  };

  // Invariants for spell and monster references.
  const rawSpellLevel = prop === "spell"
    ? (typeof rec.spellLevel === "number"
      ? rec.spellLevel
      : (typeof rec.level === "number" ? rec.level : (typeof uniStats?.level === "number" ? uniStats.level : null)))
    : null;
  const spellLevel = typeof rawSpellLevel === "number" && Number.isInteger(rawSpellLevel) && rawSpellLevel >= 0 ? rawSpellLevel : null;

  const crNumeric = prop === "monster"
    ? (typeof rec.crNumeric === "number" && Number.isFinite(rec.crNumeric)
      ? rec.crNumeric
      : parseNumericCr(rec.cr ?? uniStats?.cr))
    : null;

  /** @type {EntryInvariants} */
  const invariants = {
    spellLevel,
    crNumeric,
  };

  return {
    prop,
    candidateEntityTypes: [prop],
    key,
    bucket,
    categoryBucket,
    hasExplicitSubtype,
    englishName,
    englishNameNorm,
    chineseName,
    chineseNameNorm,
    source: rawSource,
    sourceCodes,
    rulesEdition,
    library,
    qualifier,
    ownerContext,
    invariants,
    raw: input,
  };
}

/**
 * Classify a Foundry document into a `CorrespondenceCategoryBucket`.
 * @param {{
 *   docType: string,
 *   subtype: string | null,
 *   featSubType: string | null,
 *   itemSubType: string | null,
 *   englishName: string | null,
 * }} params
 * @returns {{ categoryBucket: CorrespondenceCategoryBucket, hasExplicitSubtype: boolean }}
 */
function classifyFoundryCategoryBucket({
  docType,
  subtype,
  featSubType,
  itemSubType,
  englishName,
}) {
  if (docType === "Actor") {
    if (subtype === "vehicle") return { categoryBucket: "vehicle", hasExplicitSubtype: true };
    if (subtype === "object") return { categoryBucket: "object", hasExplicitSubtype: true };
    return { categoryBucket: "npc", hasExplicitSubtype: true };
  }
  if (docType === "RollTable") {
    return { categoryBucket: "table", hasExplicitSubtype: true };
  }
  if (docType === "JournalEntry") {
    return { categoryBucket: "journal", hasExplicitSubtype: true };
  }
  if (docType === "Cards") {
    return { categoryBucket: "deck", hasExplicitSubtype: true };
  }
  if (docType === "Item") {
    const sub = (subtype ?? "").trim();
    if (sub === "spell") return { categoryBucket: "spell", hasExplicitSubtype: true };
    if (sub === "weapon") return { categoryBucket: "weapon", hasExplicitSubtype: true };
    if (sub === "consumable") return { categoryBucket: "consumable", hasExplicitSubtype: true };
    if (sub === "tool") return { categoryBucket: "tool", hasExplicitSubtype: true };
    if (sub === "container" || sub === "backpack") return { categoryBucket: "container", hasExplicitSubtype: true };
    if (sub === "loot") return { categoryBucket: "loot", hasExplicitSubtype: true };
    if (sub === "class") return { categoryBucket: "class", hasExplicitSubtype: true };
    if (sub === "subclass") return { categoryBucket: "subclass", hasExplicitSubtype: true };
    if (sub === "race") return { categoryBucket: "race", hasExplicitSubtype: true };
    if (sub === "background") return { categoryBucket: "background", hasExplicitSubtype: true };
    if (sub === "facility") return { categoryBucket: "facility", hasExplicitSubtype: true };
    if (sub === "equipment") {
      const eqSub = (itemSubType ?? "").trim().toLowerCase();
      if (ARMOR_SYSTEM_SUBTYPES.has(eqSub)) {
        return { categoryBucket: "armor", hasExplicitSubtype: true };
      }
      if (eqSub) {
        return { categoryBucket: "equipment", hasExplicitSubtype: true };
      }
      if (englishName && hasEquipmentName(englishName, "armor")) {
        return { categoryBucket: "armor", hasExplicitSubtype: false };
      }
      return { categoryBucket: "equipment", hasExplicitSubtype: false };
    }
    if (sub === "feat") {
      const fSub = (featSubType ?? "").trim().toLowerCase();
      if (OPTION_FEAT_SUBTYPES.has(fSub)) {
        return { categoryBucket: "feat:option", hasExplicitSubtype: true };
      }
      if (fSub === "class") {
        return { categoryBucket: "feat:class", hasExplicitSubtype: true };
      }
      return { categoryBucket: "feat:general", hasExplicitSubtype: Boolean(fSub) };
    }
  }
  return { categoryBucket: "unknown", hasExplicitSubtype: false };
}

/** Normalize the flattened source row supplied by the offline Babele CLI.
 * @param {BabeleSourceDocument} row
 * @param {ReadonlySourceAliasLookup} sourceAliasMap
 * @returns {SnapshotReference}
 */
export function describeBabeleReference(row, sourceAliasMap) {
  const englishName = hasCjk(row.name) ? splitBilingualDisplayTitle(row.name)?.englishTail ?? null : row.name;
  const sourceCodes = resolveSourceCodes(row.sourceBook, { sourceAliasMap, allowUnknownDirect: true });
  return {
    candidateEntityTypes: resolveDocumentCandidateEntityTypes(row),
    englishNameNorm: normalizeEnglishKey(englishName),
    sourceCodes,
    rulesEdition: readDeclaredRulesEdition(row) ?? inferEditionFromSourceCodes(sourceCodes),
    ...classifyFoundryCategoryBucket({ docType: row.docType, subtype: row.subtype ?? null,
      featSubType: row.featSubType ?? null, itemSubType: row.itemSubType ?? null, englishName }),
    ownerContext: { classIdentifier: null, subclassShortName: null, level: null },
    invariants: { spellLevel: row.spellLevel ?? null, crNumeric: row.crNumeric ?? null },
  };
}

/** Read only declared rules, without inferring an edition from a UUID or publication.
 * @param {unknown} doc @returns {"2014" | "2024" | null}
 */
export function readDeclaredRulesEdition(doc) {
  const rec = asInspectableRecord(doc);
  if (!rec) return null;
  const npEd = asInspectableRecord(asInspectableRecord(rec.flags)?.neptunium)?.rulesEdition;
  if (npEd === "2014" || npEd === "2024") return npEd;
  if (rec.rulesEdition === "2014" || rec.rulesEdition === "2024") return rec.rulesEdition;
  const raw = asInspectableRecord(asInspectableRecord(rec.system)?.source)?.rules;
  const rules = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  return rules === "2014" || rules === "classic" ? "2014" : rules === "2024" || rules === "one" ? "2024" : null;
}

/**
 * @template T
 * @param {Map<string, T[]>} map
 * @param {string} key
 * @param {T} item
 */
function pushBucketList(map, key, item) {
  let list = map.get(key);
  if (!list) {
    list = [];
    map.set(key, list);
  }
  list.push(item);
}

/**
 * Check category and entity type before comparing a reference with a snapshot entry.
 * Prevents cross-category leaks (`Shield` spell vs `Shield` armor, `Weapon` vs `Armor`, `NPC` vs `Item`).
 * @param {SnapshotEntryDescriptor} snapDesc
 * @param {SnapshotReference} query
 * @returns {boolean}
 */
function areDescriptorsCategoryCompatible(snapDesc, query) {
  if (!query.candidateEntityTypes.includes(snapDesc.prop)) {
    return false;
  }

  const sCat = snapDesc.categoryBucket;
  const fCat = query.categoryBucket;
  if (sCat === fCat) return true;

  if (PHYSICAL_ITEM_BUCKETS.has(sCat) && PHYSICAL_ITEM_BUCKETS.has(fCat)) {
    if (!snapDesc.hasExplicitSubtype || !query.hasExplicitSubtype) {
      return true;
    }
    const incompatiblePairs = (
      (sCat === "weapon" && (fCat === "armor" || fCat === "tool" || fCat === "container"))
      || (fCat === "weapon" && (sCat === "armor" || sCat === "tool" || sCat === "container"))
      || (sCat === "armor" && (fCat === "consumable" || fCat === "tool" || fCat === "container"))
      || (fCat === "armor" && (sCat === "consumable" || sCat === "tool" || sCat === "container"))
    );
    return !incompatiblePairs;
  }

  if (sCat.startsWith("feat:") && fCat.startsWith("feat:")) {
    return true;
  }

  if ((sCat === "npc" || sCat === "object") && (fCat === "npc" || fCat === "object")) {
    return true;
  }

  // `action` / `reward` / `bastion` in Foundry packs or converted docs can appear as `Item:feat`
  if ((snapDesc.prop === "action" || snapDesc.prop === "reward" || snapDesc.prop === "bastion") && fCat.startsWith("feat:")) {
    return true;
  }

  return false;
}

/**
 * Check rule invariants (`spellLevel` for spells, `crNumeric` for monsters).
 * @param {SnapshotEntryDescriptor} snapDesc
 * @param {SnapshotReference} query
 * @returns {boolean}
 */
function areInvariantsCompatible(snapDesc, query) {
  if (
    snapDesc.invariants.spellLevel !== null
    && query.invariants.spellLevel !== null
    && snapDesc.invariants.spellLevel !== query.invariants.spellLevel
  ) {
    return false;
  }
  if (
    snapDesc.invariants.crNumeric !== null
    && query.invariants.crNumeric !== null
    && snapDesc.invariants.crNumeric !== query.invariants.crNumeric
  ) {
    return false;
  }
  return true;
}

/**
 * Check whether two sets of normalized embedded feature names share a key.
 * @param {ReadonlySet<string>} a
 * @param {ReadonlySet<string>} b
 * @returns {boolean}
 */
function haveOverlappingKeys(a, b) {
  if (a.size === 0 || b.size === 0) return false;
  const [smaller, larger] = a.size <= b.size ? [a, b] : [b, a];
  for (const key of smaller) {
    if (larger.has(key)) return true;
  }
  return false;
}

/**
 * Check owner context (`classIdentifier`, `subclassShortName`, `level`) compatibility.
 * @param {SnapshotEntryDescriptor} snapDesc
 * @param {SnapshotReference} query
 * @returns {boolean}
 */
function areOwnerContextsCompatible(snapDesc, query) {
  const sOwn = snapDesc.ownerContext;
  const fOwn = query.ownerContext;

  if (sOwn.classIdentifier && fOwn.classIdentifier && sOwn.classIdentifier !== fOwn.classIdentifier) {
    return false;
  }

  if (sOwn.subclassShortName && fOwn.subclassShortName) {
    if (sOwn.subclassShortName !== fOwn.subclassShortName) return false;
  }

  if (sOwn.level !== null && fOwn.level !== null) {
    if (sOwn.level !== fOwn.level) return false;
  }

  return true;
}

/**
 * Record which evidence resolved the snapshot reference.
 * @template TCandidate
 * @param {CorrespondenceTier} tier
 * @param {TCandidate} candidate
 * @returns {CorrespondenceMatchResult<TCandidate>}
 */
function makeMatchHit(tier, candidate) {
  return {
    matched: true,
    tier,
    candidate,
  };
}

/**
 * Build an in-memory multi-entity lookup index over a Neptunium snapshot's index arrays or shard records.
 * @param {SnapshotCorrespondenceIndexInput} [indexes]
 * @param {SnapshotCorrespondenceIndexOptions} [options]
 * @returns {SnapshotCorrespondenceIndex}
 */
export function buildSnapshotCorrespondenceIndex(indexes = {}, options = {}) {
  const {
    spells = [],
    monsters = [],
    entitiesByType = {},
    records,
  } = indexes;
  const requireBilingualCjk = options.requireBilingualCjk ?? false;

  /** @type {SnapshotEntryDescriptor[]} */
  const entries = [];
  /** @type {Map<string, SnapshotEntryDescriptor[]>} */
  const byPropSourceName = new Map();
  /** @type {Map<string, SnapshotEntryDescriptor[]>} */
  const byPropName = new Map();
  /** @param {SnapshotEntryInput} rawInput */
  function addInput(rawInput) {
    if (!rawInput || typeof rawInput !== "object") return;
    const desc = describeSnapshotEntry(rawInput, { sourceAliasMap: options.sourceAliasMap });
    if (requireBilingualCjk) {
      if ((!("pairingStatus" in rawInput) || rawInput.pairingStatus !== "bilingual") || !desc.englishNameNorm || hasCjk(desc.englishNameNorm) || !hasCjk(desc.chineseName)) {
        return;
      }
    }
    entries.push(desc);
    if (desc.englishNameNorm && !hasCjk(desc.englishNameNorm)) {
      pushBucketList(byPropName, `${desc.prop}|${desc.englishNameNorm}`, desc);
      for (const srcCode of desc.sourceCodes) {
        pushBucketList(byPropSourceName, `${desc.prop}|${srcCode}|${desc.englishNameNorm}`, desc);
      }
    }
  }

  for (const sp of spells) addInput(sp);
  for (const mon of monsters) addInput(mon);
  for (const [propKey, list] of Object.entries(entitiesByType)) {
    if (!Array.isArray(list) || propKey === "spell" || propKey === "monster") continue;
    for (const item of list) {
      if (!item || typeof item !== "object") continue;
      addInput(item.prop ? item : { ...item, prop: /** @type {any} */ (propKey) });
    }
  }
  if (records) {
    for (const rec of records) addInput(rec);
  }

  return {
    entries,
    byPropSourceName,
    byPropName,
    totalIndexed: entries.length,
  };
}

/**
 * Resolve a surviving Snapshot candidate pool into a single deterministic winner or report ambiguity.
 * Supports optional Babele translation agreement (`agreementKeyFn`) when requested explicitly.
 * @param {SnapshotEntryDescriptor[]} pool
 * @param {"2014" | "2024" | "unknown"} preferredEdition
 * @param {((candidate: SnapshotEntryDescriptor) => string) | null | undefined} agreementKeyFn
 * @returns {{ unique: SnapshotEntryDescriptor } | { ambiguous: SnapshotEntryDescriptor[] }}
 */
function selectUniqueSnapshotCandidate(pool, preferredEdition, agreementKeyFn) {
  /** @type {SnapshotEntryDescriptor[]} */
  const deduped = [];
  /** @type {Set<string>} */
  const seenKey = new Set();
  /** @type {Set<SnapshotEntryDescriptor>} */
  const seenRef = new Set();

  for (const c of pool) {
    if (seenRef.has(c)) continue;
    if (c.key && seenKey.has(c.key)) continue;
    seenRef.add(c);
    if (c.key) seenKey.add(c.key);
    deduped.push(c);
  }

  if (deduped.length === 1) {
    return { unique: deduped[0] };
  }

  if (typeof agreementKeyFn === "function") {
    /** @type {Set<string>} */
    const agreementKeys = new Set();
    for (const c of deduped) {
      const ak = agreementKeyFn(c);
      if (ak) agreementKeys.add(ak);
    }
    if (agreementKeys.size === 1) {
      if (preferredEdition === "2014" || preferredEdition === "2024") {
        const edMatch = deduped.find(c => c.rulesEdition === preferredEdition);
        if (edMatch) return { unique: edMatch };
      }
      const official = deduped.find(c => c.library === "official");
      return { unique: official ?? deduped[0] };
    }
  }

  return { ambiguous: deduped };
}

/**
 * Resolve a normalized reference within snapshot data. Used for 5etools dependencies
 * and offline translation agreement, never for recognizing a live world document.
 * @param {SnapshotReference} query
 * @param {SnapshotCorrespondenceIndex} snapshotPool
 * @param {{ allowOtherEditions?: boolean, agreementKeyFn?: (candidate: SnapshotEntryDescriptor) => string }} [options]
 * @returns {CorrespondenceMatchResult<SnapshotEntryDescriptor>}
 */
export function matchSnapshotReference(query, snapshotPool, { allowOtherEditions = false, agreementKeyFn } = {}) {
  if (!query.englishNameNorm || hasCjk(query.englishNameNorm) || query.candidateEntityTypes.length === 0) {
    return { matched: false, reason: "unmatched", candidates: [] };
  }

  /** @type {EntityType[][]} */
  const propStages = [];
  for (let idx = 0; idx < query.candidateEntityTypes.length; idx += 1) {
    const p = query.candidateEntityTypes[idx];
    const next = query.candidateEntityTypes[idx + 1];
    if (
      (p === "classFeature" && next === "subclassFeature")
      || (p === "subclassFeature" && next === "classFeature")
    ) {
      propStages.push([p, next]);
      idx += 1;
    } else {
      propStages.push([p]);
    }
  }

  /** @type {SnapshotEntryDescriptor[]} */
  const accumulatedAmbiguous = [];
  /** @type {SnapshotEntryDescriptor[]} */
  const unknownEditionCandidates = [];

  for (const stageProps of propStages) {
    // Tier 1: Strict identity (overlapping `sourceCodes` + compatible edition + owner + invariants)
    if (query.sourceCodes.size > 0) {
      /** @type {SnapshotEntryDescriptor[]} */
      const strictRaw = [];
      for (const prop of stageProps) {
        for (const srcCode of query.sourceCodes) {
          const hits = snapshotPool.byPropSourceName.get(`${prop}|${srcCode}|${query.englishNameNorm}`);
          if (hits) strictRaw.push(...hits);
        }
      }
      const strictFiltered = strictRaw.filter(s =>
        areDescriptorsCategoryCompatible(s, query)
        && areInvariantsCompatible(s, query)
        && areOwnerContextsCompatible(s, query)
        && (agreementKeyFn || s.rulesEdition === query.rulesEdition || s.rulesEdition === "unknown" || query.rulesEdition === "unknown"),
      );
      if (strictFiltered.length > 0) {
        const chosenStrict = selectUniqueSnapshotCandidate(strictFiltered, query.rulesEdition, agreementKeyFn);
        if ("unique" in chosenStrict) {
          return makeMatchHit("strict-identity", chosenStrict.unique);
        }
        accumulatedAmbiguous.push(...chosenStrict.ambiguous);
        continue;
      }
    }

    // Name pool for Tier 2 (and optional translation agreement)
    /** @type {SnapshotEntryDescriptor[]} */
    const rawStageNameHits = [];
    for (const prop of stageProps) {
      const hits = snapshotPool.byPropName.get(`${prop}|${query.englishNameNorm}`);
      if (hits) rawStageNameHits.push(...hits);
    }
    const nameHits = rawStageNameHits.filter(s =>
      areDescriptorsCategoryCompatible(s, query)
      && areInvariantsCompatible(s, query)
      && areOwnerContextsCompatible(s, query),
    );
    if (nameHits.length === 0) continue;

    // Tier 2: Same-edition reprint (same concrete `2014` or `2024` edition)
    if (query.rulesEdition === "2014" || query.rulesEdition === "2024") {
      const sameEd = nameHits.filter(s => s.rulesEdition === query.rulesEdition);
      if (sameEd.length > 0) {
        const chosenSameEd = selectUniqueSnapshotCandidate(sameEd, query.rulesEdition, agreementKeyFn);
        if ("unique" in chosenSameEd) {
          return makeMatchHit("same-edition-reprint", chosenSameEd.unique);
        }
        accumulatedAmbiguous.push(...chosenSameEd.ambiguous);
        continue;
      }
    }

    if (agreementKeyFn) {
      const chosenAgreement = selectUniqueSnapshotCandidate(nameHits, query.rulesEdition, agreementKeyFn);
      if ("unique" in chosenAgreement) {
        return makeMatchHit("cross-source", chosenAgreement.unique);
      }
      accumulatedAmbiguous.push(...chosenAgreement.ambiguous);
      continue;
    }

    if (query.rulesEdition === "unknown") {
      unknownEditionCandidates.push(...nameHits);
    }
  }

  // A reference without an edition must have a unique remaining candidate across all props.
  if (
    accumulatedAmbiguous.length === 0
    && !agreementKeyFn
    && query.rulesEdition === "unknown"
    && unknownEditionCandidates.length > 0
  ) {
    const chosenUnknown = selectUniqueSnapshotCandidate(unknownEditionCandidates, "unknown", null);
    if ("unique" in chosenUnknown) {
      return makeMatchHit("same-edition-reprint", chosenUnknown.unique);
    }
    accumulatedAmbiguous.push(...chosenUnknown.ambiguous);
  }

  if (accumulatedAmbiguous.length > 0) {
    /** @type {SnapshotEntryDescriptor[]} */
    const uniqueAmb = [];
    /** @type {Set<string>} */
    const seenAmbKey = new Set();
    for (const c of accumulatedAmbiguous) {
      const k = c.key ?? `${c.prop}|${c.source}|${c.englishNameNorm}`;
      if (seenAmbKey.has(k)) continue;
      seenAmbKey.add(k);
      uniqueAmb.push(c);
    }
    return { matched: false, reason: "ambiguous", candidates: uniqueAmb };
  }

  // Only explicitly cross-edition snapshot references may fall back to a sibling.
  if (allowOtherEditions && query.rulesEdition !== "unknown") {
    for (const edition of [query.rulesEdition === "2014" ? "2024" : "2014", "unknown"]) {
      for (const prop of query.candidateEntityTypes) {
        const hits = (snapshotPool.byPropName.get(`${prop}|${query.englishNameNorm}`) ?? []).filter(s =>
          s.rulesEdition === edition && areDescriptorsCategoryCompatible(s, query)
          && areOwnerContextsCompatible(s, query) && areInvariantsCompatible(s, query));
        if (hits.length) {
          const chosen = selectUniqueSnapshotCandidate(hits, hits[0].rulesEdition, null);
          return "unique" in chosen ? makeMatchHit("cross-source", chosen.unique)
            : { matched: false, reason: "ambiguous", candidates: chosen.ambiguous };
        }
      }
    }
  }

  return { matched: false, reason: "unmatched", candidates: [] };
}

/**
 * Normalize an embedded monster/actor feature name for cross-edition and bilingual alignment
 * (normalizes quotes, en/em dashes, full-width parens, and whitespace).
 * @param {string} raw
 * @returns {string}
 */
function normalizeEmbeddedFeatureKey(raw) {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (hasCjk(trimmed)) {
    return normalizeChineseKey(trimmed);
  }
  return normalizeEnglishKey(trimmed)
    .replace(/[\u2013\u2014]/g, "-");
}

/**
 * Collect exact and usage-stripped lookup keys across English, Chinese, and bilingual names of an embedded item.
 * @param {EmbeddedFeatureLike | null | undefined} itemOrName
 * @returns {{ exactKeys: Set<string>, strippedKeys: Set<string> }}
 */
function extractEmbeddedFeatureKeySets(itemOrName) {
  /** @type {Set<string>} */
  const exactKeys = new Set();
  /** @type {Set<string>} */
  const strippedKeys = new Set();

  /** @param {unknown} rawVal */
  function addRawName(rawVal) {
    if (typeof rawVal !== "string") return;
    const trimmed = rawVal.trim();
    if (!trimmed) return;

    const bilingual = splitBilingualDisplayTitle(trimmed);
    const segments = bilingual
      ? [trimmed, bilingual.chineseHead, bilingual.englishTail]
      : [trimmed];

    for (const seg of segments) {
      const exactNorm = normalizeEmbeddedFeatureKey(seg);
      if (exactNorm) exactKeys.add(exactNorm);
      const stripped = stripFeatureUsageSuffix(seg);
      const strippedNorm = normalizeEmbeddedFeatureKey(stripped);
      if (strippedNorm) strippedKeys.add(strippedNorm);
    }
  }

  if (typeof itemOrName === "string") {
    addRawName(itemOrName);
    return { exactKeys, strippedKeys };
  }

  const rec = asInspectableRecord(itemOrName);
  if (!rec) return { exactKeys, strippedKeys };

  const flags = asInspectableRecord(rec.flags);
  const np = asInspectableRecord(flags?.neptunium);
  const babele = asInspectableRecord(flags?.babele);

  addRawName(np?.englishName);
  addRawName(np?.rawEnglishName);
  addRawName(babele?.originalName);
  addRawName(rec.originalName);
  addRawName(rec.ENG_name);
  addRawName(rec.englishName);
  addRawName(np?.chineseName);
  addRawName(rec.chineseName);
  addRawName(rec.name);

  return { exactKeys, strippedKeys };
}

/**
 * Align a target embedded monster/actor action or trait (`sideData.items` entry, `Dnd5eNpcEmbeddedItem`, or name string)
 * against `candidateItems`, stripping `(Recharge 5-6)` / `（充能 5–6）` / `(3/Day)` / `（3/日）` / `{@recharge}` badges
 * across both English and Chinese titles while preferring exact matches over usage-stripped matches.
 * @template {object} TCandidate
 * @param {EmbeddedFeatureLike | null | undefined} targetItemOrSideItem
 * @param {Iterable<TCandidate> | null | undefined} candidateItems
 * @returns {TCandidate | null}
 */
export function matchEmbeddedFeatureByName(targetItemOrSideItem, candidateItems) {
  if (!targetItemOrSideItem || !candidateItems) return null;
  const target = extractEmbeddedFeatureKeySets(targetItemOrSideItem);
  if (target.exactKeys.size === 0 && target.strippedKeys.size === 0) {
    return null;
  }

  /** @type {Array<{ item: TCandidate, exactKeys: Set<string>, strippedKeys: Set<string> }>} */
  const indexedCandidates = [];
  for (const candidate of candidateItems) {
    if (!candidate || typeof candidate !== "object") continue;
    const sets = extractEmbeddedFeatureKeySets(/** @type {EmbeddedFeatureLike} */ (/** @type {unknown} */ (candidate)));
    if (sets.exactKeys.size === 0 && sets.strippedKeys.size === 0) continue;
    indexedCandidates.push({ item: candidate, ...sets });
  }

  // Pass 1: Exact normalized match
  for (const cand of indexedCandidates) {
    if (haveOverlappingKeys(target.exactKeys, cand.exactKeys)) {
      return cand.item;
    }
  }

  // Pass 2: Usage-stripped match (`Fire Breath (Recharge 5-6)` <-> `Fire Breath` / `火焰吐息（充能 5–6）` <-> `火焰吐息`)
  for (const cand of indexedCandidates) {
    if (
      haveOverlappingKeys(target.strippedKeys, cand.strippedKeys)
      || haveOverlappingKeys(target.strippedKeys, cand.exactKeys)
      || haveOverlappingKeys(target.exactKeys, cand.strippedKeys)
    ) {
      return cand.item;
    }
  }

  return null;
}
