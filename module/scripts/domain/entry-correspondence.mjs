// @ts-check

import { buildAsciiIdentifier } from "./conversion-utils.mjs";
import { normalizeKeyPart } from "./identity.mjs";
import { OFFICIAL_SOURCE_ENTRIES, inferOfficialSourceEdition } from "./official-sources.mjs";

/** @typedef {import('../../../types/babele.d.ts').BabeleSourceDocument} BabeleSourceDocument */
/** @typedef {import('../../../types/correspondence.d.ts').CorrespondenceCategoryBucket} CorrespondenceCategoryBucket */
/** @template TCandidate @typedef {import('../../../types/correspondence.d.ts').CorrespondenceMatchResult<TCandidate>} CorrespondenceMatchResult */
/** @typedef {import('../../../types/correspondence.d.ts').CorrespondenceTier} CorrespondenceTier */
/** @typedef {import('../../../types/correspondence.d.ts').DescribeFoundryOptions} DescribeFoundryOptions */
/** @typedef {import('../../../types/correspondence.d.ts').DescribeSnapshotOptions} DescribeSnapshotOptions */
/** @typedef {import('../../../types/correspondence.d.ts').EmbeddedFeatureLike} EmbeddedFeatureLike */
/** @typedef {import('../../../types/correspondence.d.ts').EntryInvariants} EntryInvariants */
/** @typedef {import('../../../types/correspondence.d.ts').EntryOwnerContext} EntryOwnerContext */
/** @template [TRaw=unknown] @typedef {import('../../../types/correspondence.d.ts').FoundryCorrespondenceIndex<TRaw>} FoundryCorrespondenceIndex */
/** @typedef {import('../../../types/correspondence.d.ts').FoundryCorrespondenceIndexOptions} FoundryCorrespondenceIndexOptions */
/** @template [TRaw=unknown] @typedef {import('../../../types/correspondence.d.ts').FoundryEntryDescriptor<TRaw>} FoundryEntryDescriptor */
/** @typedef {import('../../../types/correspondence.d.ts').FoundryEntryInput} FoundryEntryInput */
/** @typedef {import('../../../types/correspondence.d.ts').MatchFoundryToSnapshotOptions} MatchFoundryToSnapshotOptions */
/** @typedef {import('../../../types/correspondence.d.ts').MatchSnapshotToFoundryOptions} MatchSnapshotToFoundryOptions */
/** @typedef {import('../../../types/correspondence.d.ts').ReadonlySourceAliasLookup} ReadonlySourceAliasLookup */
/** @typedef {import('../../../types/correspondence.d.ts').ResolveSourceCodesOptions} ResolveSourceCodesOptions */
/** @typedef {import('../../../types/correspondence.d.ts').SnapshotCorrespondenceIndex} SnapshotCorrespondenceIndex */
/** @typedef {import('../../../types/correspondence.d.ts').SnapshotCorrespondenceIndexInput} SnapshotCorrespondenceIndexInput */
/** @typedef {import('../../../types/correspondence.d.ts').SnapshotCorrespondenceIndexOptions} SnapshotCorrespondenceIndexOptions */
/** @template [TRaw=unknown] @typedef {import('../../../types/correspondence.d.ts').SnapshotEntryDescriptor<TRaw>} SnapshotEntryDescriptor */
/** @typedef {import('../../../types/correspondence.d.ts').SnapshotEntryInput} SnapshotEntryInput */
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

/** @type {Readonly<Record<string, { edition: "2014" | "2024", sourceCode?: string }>>} */
const KNOWN_PACK_PACKAGE_METADATA = Object.freeze({
  "dnd-players-handbook": { edition: "2024", sourceCode: "xphb" },
  "dnd-dungeon-masters-guide": { edition: "2024", sourceCode: "xdmg" },
  "dnd-monster-manual": { edition: "2024", sourceCode: "xmm" },
  "dnd-forge-artificer": { edition: "2024", sourceCode: "efa" },
  "dnd-heroes-faerun": { edition: "2024", sourceCode: "frhof" },
  "dnd-adventures-faerun": { edition: "2024", sourceCode: "fraif" },
  "dnd-ravenloft-horrors-within": { edition: "2024", sourceCode: "rhw" },
  "dnd-arcana-unleashed": { edition: "2024", sourceCode: "au" },
  "dnd-deadfall": { edition: "2024" },
  "dnd-tashas-cauldron": { edition: "2014", sourceCode: "tce" },
  "dnd-xanathars-guide": { edition: "2014", sourceCode: "xge" },
  "dnd-fizbans-treasury": { edition: "2014", sourceCode: "ftd" },
  "dnd-monsters-multiverse": { edition: "2014", sourceCode: "mpmm" },
});

const DND5E_2014_SRD_PACKS = new Set([
  "dnd5e.spells",
  "dnd5e.monsters",
  "dnd5e.items",
  "dnd5e.tradegoods",
  "dnd5e.feats",
  "dnd5e.classfeatures",
  "dnd5e.races",
  "dnd5e.backgrounds",
  "dnd5e.classes",
  "dnd5e.subclasses",
  "dnd5e.tables",
  "dnd5e.rules",
  "dnd5e.heroes",
]);

const BASE_ITEM_CANONICAL_ALIASES = Object.freeze({
  padded: "paddedarmor",
  paddedarmor: "paddedarmor",
  leather: "leatherarmor",
  leatherarmor: "leatherarmor",
  studded: "studdedleather",
  studdedleather: "studdedleather",
  studdedleatherarmor: "studdedleather",
  hide: "hidearmor",
  hidearmor: "hidearmor",
  chainshirt: "chainshirt",
  scale: "scalemail",
  scalemail: "scalemail",
  breastplate: "breastplate",
  halfplate: "halfplate",
  halfplatearmor: "halfplate",
  ringmail: "ringmail",
  chainmail: "chainmail",
  splint: "splintarmor",
  splintarmor: "splintarmor",
  plate: "platearmor",
  platearmor: "platearmor",
  shield: "shield",
});

/** Ordered longest-first so compound weapons (`heavy crossbow`, `greatsword`, `longsword`) win over substrings. */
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

const STANDARD_WEAPON_REGEXES = Object.freeze(
  STANDARD_BASE_WEAPON_NAMES.map(name => ({
    baseKey: normalizeBaseItemKeyInternal(name),
    regex: new RegExp(`(?:^|[^a-z])${name.replace(/[- ]+/g, "[- ]+")}(?:$|[^a-z])`, "i"),
  })),
);

const STANDARD_ARMOR_REGEXES = Object.freeze(
  STANDARD_BASE_ARMOR_NAMES.map(name => ({
    baseKey: normalizeBaseItemKeyInternal(name),
    regex: new RegExp(`(?:^|[^a-z])${name.replace(/[- ]+/g, "[- ]+")}(?:$|[^a-z])`, "i"),
  })),
);

/** @type {Readonly<Record<string, string>>} */
const ZH_CLASS_TO_SLUG = Object.freeze({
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
  "血猎手": "blood-hunter",
  "拳师": "pugilist",
});

const KNOWN_EN_CLASS_NAMES = Object.freeze([
  "blood hunter",
  "barbarian",
  "bard",
  "cleric",
  "druid",
  "fighter",
  "monk",
  "paladin",
  "ranger",
  "rogue",
  "sorcerer",
  "warlock",
  "wizard",
  "artificer",
  "pugilist",
  "mystic",
]);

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
 * Internal helper normalizing base weapon/armor keys before module initialization completes.
 * @param {unknown} value
 * @returns {string}
 */
function normalizeBaseItemKeyInternal(value) {
  if (typeof value !== "string") return "";
  const head = value.split("|")[0]?.trim() ?? "";
  const slug = slugifyEnglishIdentifier(head);
  if (!slug) return "";
  return BASE_ITEM_CANONICAL_ALIASES[/** @type {keyof typeof BASE_ITEM_CANONICAL_ALIASES} */ (slug)] ?? slug;
}

/**
 * Normalize a 5etools `baseItem` UID (`"longsword|phb"`, `"plate armor|phb"`) or `dnd5e` `system.type.baseItem`
 * (`"longsword"`, `"plate"`, `"studded"`, `"lightcrossbow"`) into a unified base-equipment key.
 * @param {unknown} value
 * @returns {string}
 */
export function normalizeBaseItemKey(value) {
  return normalizeBaseItemKeyInternal(value);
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
 * Resolve the canonical original English name of a Foundry document, compendium index row, or Babele source doc.
 * Checks `flags.neptunium.englishName`, `flags.babele.originalName`, `originalName`, unambiguous bilingual
 * `"中文名 English Name"` tail extraction, or pure non-CJK `name`. Returns `""` when only CJK text is available.
 * @param {FoundryEntryInput | null | undefined} docOrRow
 * @returns {string}
 */
export function resolveFoundryOriginalEnglishName(docOrRow) {
  const rec = asInspectableRecord(docOrRow);
  if (!rec) return "";

  const flags = asInspectableRecord(rec.flags);
  const npFlags = asInspectableRecord(flags?.neptunium);
  const babeleFlags = asInspectableRecord(flags?.babele);

  const explicitCandidates = [
    babeleFlags?.originalName,
    npFlags?.englishName,
    rec.originalName,
  ];

  for (const candidate of explicitCandidates) {
    if (typeof candidate === "string") {
      const trimmed = candidate.trim();
      if (trimmed && !hasCjk(trimmed)) {
        return trimmed;
      }
    }
  }

  if (typeof rec.name === "string") {
    const trimmedName = rec.name.trim();
    if (!trimmedName) return "";
    if (!hasCjk(trimmedName)) {
      return trimmedName;
    }
    const bilingual = splitBilingualDisplayTitle(trimmedName);
    if (bilingual) {
      return bilingual.englishTail;
    }
  }

  return "";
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
 * Normalize a class name (English or Chinese) into a canonical ASCII class identifier (`"fighter"`, `"paladin"`).
 * @param {unknown} rawClass
 * @returns {string | null}
 */
function normalizeClassIdentifier(rawClass) {
  if (typeof rawClass !== "string") return null;
  const trimmed = rawClass.trim();
  if (!trimmed) return null;
  const zhMapped = ZH_CLASS_TO_SLUG[trimmed];
  if (zhMapped) return zhMapped;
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

/**
 * Extract owner context (`classIdentifier`, `subclassShortName`, `level`) from Foundry `system.classIdentifier`,
 * `system.requirements` (`"Fighter 5"`, `"Fighter 3 (Battle Master)"`, `"Cleric 2"`), and `system.prerequisites.level`.
 * @param {Record<string, unknown> | null} sys
 * @param {Record<string, unknown> | null} npFlags
 * @returns {EntryOwnerContext}
 */
function extractFoundryOwnerContext(sys, npFlags) {
  let classIdentifier = normalizeClassIdentifier(sys?.classIdentifier);
  /** @type {string | null} */
  let subclassShortName = null;
  /** @type {number | null} */
  let level = null;

  const prereq = asInspectableRecord(sys?.prerequisites);
  if (typeof prereq?.level === "number" && Number.isInteger(prereq.level) && prereq.level > 0) {
    level = prereq.level;
  }

  if (npFlags && typeof npFlags.prop === "string" && typeof npFlags.key === "string") {
    const parts = npFlags.key.split("|");
    if (parts.length >= 4 && (npFlags.prop === "subclass" || npFlags.prop === "classFeature" || npFlags.prop === "subclassFeature")) {
      const fromKey = parseSnapshotQualifierContext(/** @type {EntityType} */ (npFlags.prop), parts[2]);
      if (!classIdentifier && fromKey.classIdentifier) classIdentifier = fromKey.classIdentifier;
      if (!subclassShortName && fromKey.subclassShortName) subclassShortName = fromKey.subclassShortName;
      if (level === null && fromKey.level !== null) level = fromKey.level;
    }
  }

  const req = typeof sys?.requirements === "string" ? sys.requirements.trim() : "";
  if (req) {
    if (!classIdentifier) {
      /** @type {Set<string>} */
      const matchedClasses = new Set();
      for (const enCls of KNOWN_EN_CLASS_NAMES) {
        const re = new RegExp(`(?:^|[^a-z])${enCls.replace(/\s+/g, "\\s+")}(?:$|[^a-z])`, "i");
        if (re.test(req)) {
          matchedClasses.add(enCls.replace(/\s+/g, "-"));
        }
      }
      for (const [zhCls, slug] of Object.entries(ZH_CLASS_TO_SLUG)) {
        if (req.includes(zhCls)) {
          matchedClasses.add(slug);
        }
      }
      if (matchedClasses.size === 1) {
        classIdentifier = [...matchedClasses][0] ?? null;
      }
    }

    if (level === null) {
      const lvMatch = /(?:^|[^0-9])(\d{1,2})(?:st|nd|rd|th)?(?:\s*(?:level|级))?(?:$|[^0-9])/i.exec(req);
      if (lvMatch) {
        const parsed = Number.parseInt(lvMatch[1], 10);
        if (parsed >= 1 && parsed <= 20) {
          level = parsed;
        }
      }
    }

    if (!subclassShortName) {
      const parenMatch = /\(([^()]+)\)/.exec(req);
      if (parenMatch && parenMatch[1] && !isFeatureUsageBadgeClause(parenMatch[1])) {
        subclassShortName = normalizeSubclassShortKey(parenMatch[1]);
      } else if (!classIdentifier && !/,|\bor\b|或/.test(req)) {
        const strippedLv = req
          .replace(/\b\d{1,2}(?:st|nd|rd|th)?(?:\s*level)?\b/gi, "")
          .replace(/\d{1,2}\s*级/g, "")
          .trim();
        if (strippedLv && !hasCjk(strippedLv)) {
          subclassShortName = normalizeSubclassShortKey(strippedLv);
        }
      }
    }
  }

  return { classIdentifier, subclassShortName, level };
}

/**
 * Infer canonical base weapon or armor key from an English item name (`"+1 Flame Tongue Longsword"` -> `"longsword"`).
 * @param {string | null} englishName
 * @param {CorrespondenceCategoryBucket} categoryBucket
 * @returns {string | null}
 */
function inferBaseEquipmentFromEnglishName(englishName, categoryBucket) {
  if (!englishName) return null;
  const norm = normalizeEnglishKey(englishName);
  if (!norm) return null;

  if (categoryBucket === "weapon") {
    for (const { baseKey, regex } of STANDARD_WEAPON_REGEXES) {
      if (regex.test(norm)) return baseKey;
    }
  }
  if (categoryBucket === "armor") {
    for (const { baseKey, regex } of STANDARD_ARMOR_REGEXES) {
      if (regex.test(norm)) return baseKey;
    }
  }
  return null;
}

/**
 * Determine whether a weapon/armor entry is itself the mundane base item (e.g., `Longsword`, `Plate Armor`, `Shield`)
 * rather than a magic item or named variant (`+1 Flame Tongue Longsword`, `Sentinel Shield`).
 * @param {{
 *   englishName: string | null,
 *   baseItemNorm: string | null,
 *   rarity: string | null,
 *   subprop?: string | null,
 *   qualifier?: string | null,
 *   isMagical?: boolean,
 * }} params
 * @returns {boolean}
 */
function checkIsBaseEquipment({
  englishName,
  baseItemNorm,
  rarity,
  subprop = null,
  qualifier = null,
  isMagical = false,
}) {
  if (!baseItemNorm || !englishName) return false;
  if (subprop === "magicvariant" || subprop === "specificVariant" || qualifier === "variant") {
    return false;
  }
  if (isMagical) return false;
  const cleanRarity = (rarity ?? "").trim().toLowerCase();
  if (cleanRarity && cleanRarity !== "none") {
    return false;
  }
  if (/(?:^|\s)\+\d+\b|\b\+\d+(?:$|\s)/.test(englishName)) {
    return false;
  }
  return normalizeBaseItemKeyInternal(englishName) === baseItemNorm;
}

/**
 * Classify a Snapshot `item` entry into a `CorrespondenceCategoryBucket` and indicate whether subtype metadata was explicit.
 * @param {string | null} itemTypeRaw
 * @param {Record<string, unknown> | null} rawObj
 * @param {string | null} englishName
 * @returns {{ categoryBucket: CorrespondenceCategoryBucket, hasExplicitSubtype: boolean }}
 */
function classifySnapshotItemBucket(itemTypeRaw, rawObj, englishName) {
  const typeCode = typeof itemTypeRaw === "string"
    ? itemTypeRaw.split("|")[0]?.trim().toUpperCase() ?? ""
    : "";

  const isWeapon = typeCode === "M"
    || typeCode === "R"
    || rawObj?.weapon === true
    || typeof rawObj?.weaponCategory === "string"
    || typeof rawObj?.dmg1 === "string";
  if (isWeapon) return { categoryBucket: "weapon", hasExplicitSubtype: true };

  if (typeCode === "LA" || typeCode === "MA" || typeCode === "HA" || typeCode === "S" || rawObj?.armor === true) {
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
    || rawObj?.poison === true
  ) {
    return { categoryBucket: "consumable", hasExplicitSubtype: true };
  }

  if (typeCode === "AT" || typeCode === "INS" || typeCode === "GS" || typeCode === "T") {
    return { categoryBucket: "tool", hasExplicitSubtype: true };
  }

  if (typeCode === "CONT" || (rawObj?.containerCapacity && typeof rawObj.containerCapacity === "object")) {
    return { categoryBucket: "container", hasExplicitSubtype: true };
  }

  if (
    typeCode === "W"
    || typeCode === "RG"
    || typeCode === "RD"
    || typeCode === "SCF"
    || Boolean(rawObj?.wondrous || rawObj?.reqAttune || rawObj?.staff)
  ) {
    return { categoryBucket: "equipment", hasExplicitSubtype: true };
  }

  if (typeCode) {
    return { categoryBucket: "loot", hasExplicitSubtype: true };
  }

  // Fallback when only bare `prop: "item"` is provided without `itemType`
  if (englishName) {
    const inferredWeapon = inferBaseEquipmentFromEnglishName(englishName, "weapon");
    if (inferredWeapon) return { categoryBucket: "weapon", hasExplicitSubtype: false };
    const inferredArmor = inferBaseEquipmentFromEnglishName(englishName, "armor");
    if (inferredArmor) return { categoryBucket: "armor", hasExplicitSubtype: false };
  }

  return { categoryBucket: "equipment", hasExplicitSubtype: false };
}

/**
 * Map a Snapshot `EntityType` (and item metadata) to `CorrespondenceCategoryBucket` + Foundry `subtypeBucket`.
 * @param {EntityType} prop
 * @param {string | null} itemTypeRaw
 * @param {Record<string, unknown> | null} rawObj
 * @param {string | null} englishName
 * @returns {{ categoryBucket: CorrespondenceCategoryBucket, subtypeBucket: string, docType: string, hasExplicitSubtype: boolean }}
 */
function resolveSnapshotCategory(prop, itemTypeRaw, rawObj, englishName) {
  switch (prop) {
    case "spell":
      return { categoryBucket: "spell", subtypeBucket: "Item:spell", docType: "Item", hasExplicitSubtype: true };
    case "monster":
      return { categoryBucket: "npc", subtypeBucket: "Actor", docType: "Actor", hasExplicitSubtype: true };
    case "vehicle":
      return { categoryBucket: "vehicle", subtypeBucket: "Actor", docType: "Actor", hasExplicitSubtype: true };
    case "object":
      return { categoryBucket: "object", subtypeBucket: "Actor", docType: "Actor", hasExplicitSubtype: true };
    case "class":
      return { categoryBucket: "class", subtypeBucket: "Item:class", docType: "Item", hasExplicitSubtype: true };
    case "subclass":
      return { categoryBucket: "subclass", subtypeBucket: "Item:subclass", docType: "Item", hasExplicitSubtype: true };
    case "race":
      return { categoryBucket: "race", subtypeBucket: "Item:race", docType: "Item", hasExplicitSubtype: true };
    case "background":
      return { categoryBucket: "background", subtypeBucket: "Item:background", docType: "Item", hasExplicitSubtype: true };
    case "bastion":
      return { categoryBucket: "facility", subtypeBucket: "Item:facility", docType: "Item", hasExplicitSubtype: true };
    case "classFeature":
    case "subclassFeature":
      return { categoryBucket: "feat:class", subtypeBucket: "Item:feat", docType: "Item", hasExplicitSubtype: true };
    case "optionalfeature":
      return { categoryBucket: "feat:option", subtypeBucket: "Item:feat", docType: "Item", hasExplicitSubtype: true };
    case "feat":
    case "reward":
      return { categoryBucket: "feat:general", subtypeBucket: "Item:feat", docType: "Item", hasExplicitSubtype: true };
    case "table":
      return { categoryBucket: "table", subtypeBucket: "RollTable", docType: "RollTable", hasExplicitSubtype: true };
    case "action":
    case "condition":
      return { categoryBucket: "journal", subtypeBucket: "JournalEntry", docType: "JournalEntry", hasExplicitSubtype: true };
    case "deck":
      return { categoryBucket: "deck", subtypeBucket: "Cards", docType: "Cards", hasExplicitSubtype: true };
    case "item": {
      const { categoryBucket, hasExplicitSubtype } = classifySnapshotItemBucket(itemTypeRaw, rawObj, englishName);
      return { categoryBucket, subtypeBucket: "Item:equipment", docType: "Item", hasExplicitSubtype };
    }
    default:
      return { categoryBucket: "unknown", subtypeBucket: "other", docType: "Item", hasExplicitSubtype: false };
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
  const englishRaw = asInspectableRecord(rec.english);
  const chineseRaw = asInspectableRecord(rec.chinese);
  const structuralRaw = englishRaw ?? chineseRaw;
  const inheritsRaw = asInspectableRecord(structuralRaw?.inherits);

  const key = typeof identity?.key === "string"
    ? identity.key
    : (typeof rec.key === "string" ? rec.key : null);

  /** @type {EntityType} */
  let prop = "item";
  if (typeof identity?.prop === "string") {
    prop = /** @type {EntityType} */ (identity.prop);
  } else if (typeof rec.prop === "string") {
    prop = /** @type {EntityType} */ (rec.prop);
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
    : (typeof rec.source === "string" ? rec.source : (typeof structuralRaw?.source === "string" ? structuralRaw.source : null));

  const sourceCodes = resolveSourceCodes(rawSource, {
    sourceAliasMap: options.sourceAliasMap,
    allowUnknownDirect: true,
  });

  const hasExplicitEdition = (identity && typeof identity.rulesEdition === "string")
    || typeof rec.rulesEdition === "string";
  const rawEdition = /** @type {RulesEdition | undefined} */ (identity?.rulesEdition ?? rec.rulesEdition);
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
    ?? (typeof rec.name === "string" && !hasCjk(rec.name) ? rec.name : null)
    ?? (typeof englishRaw?.name === "string" ? englishRaw.name : null)
    ?? (typeof chineseRaw?.ENG_name === "string" ? chineseRaw.ENG_name : null);
  const englishName = typeof englishNameCandidate === "string" && englishNameCandidate.trim()
    ? englishNameCandidate.trim()
    : null;

  const chineseNameCandidate = identity?.chineseName
    ?? rec.chineseName
    ?? (typeof rec.name === "string" && hasCjk(rec.name) ? rec.name : null)
    ?? (typeof chineseRaw?.name === "string" ? chineseRaw.name : null);
  const chineseName = typeof chineseNameCandidate === "string" && chineseNameCandidate.trim()
    ? chineseNameCandidate.trim()
    : null;

  const englishNameNorm = normalizeEnglishKey(englishName);
  const cleanFeatureNameNorm = normalizeEnglishKey(stripFeatureUsageSuffix(englishName));
  const chineseNameNorm = normalizeChineseKey(chineseName);
  const identifier = buildAsciiIdentifier(englishName) || "";

  const subprop = typeof identity?.subprop === "string"
    ? identity.subprop
    : (typeof rec.subprop === "string" ? rec.subprop : null);
  const qualifier = typeof identity?.qualifier === "string"
    ? identity.qualifier
    : (typeof rec.qualifier === "string" ? rec.qualifier : null);

  const itemTypeRaw = typeof rec.itemType === "string"
    ? rec.itemType
    : (typeof structuralRaw?.type === "string"
      ? structuralRaw.type
      : (typeof inheritsRaw?.type === "string" ? inheritsRaw.type : null));

  const { categoryBucket, subtypeBucket, docType, hasExplicitSubtype } = resolveSnapshotCategory(
    prop,
    itemTypeRaw,
    structuralRaw,
    englishName,
  );

  // Base item extraction (`baseItem` or `englishName` for weapons & armor)
  const explicitBaseRaw = typeof rec.baseItem === "string"
    ? rec.baseItem
    : (typeof structuralRaw?.baseItem === "string"
      ? structuralRaw.baseItem
      : (typeof inheritsRaw?.baseItem === "string" ? inheritsRaw.baseItem : null));
  const explicitBaseHead = explicitBaseRaw ? (explicitBaseRaw.split("|")[0]?.trim() || null) : null;

  /** @type {string | null} */
  let baseItemNorm = explicitBaseHead ? normalizeBaseItemKeyInternal(explicitBaseHead) || null : null;
  if (!baseItemNorm && prop === "item" && (categoryBucket === "weapon" || categoryBucket === "armor")) {
    baseItemNorm = inferBaseEquipmentFromEnglishName(englishName, categoryBucket)
      ?? (englishName && !/(?:^|\s)\+\d+\b/.test(englishName) && !rec.rarity && !structuralRaw?.rarity
        ? normalizeBaseItemKeyInternal(englishName) || null
        : null);
  }

  const rawRarity = typeof rec.rarity === "string"
    ? rec.rarity
    : (typeof structuralRaw?.rarity === "string"
      ? structuralRaw.rarity
      : (typeof inheritsRaw?.rarity === "string" ? inheritsRaw.rarity : null));
  const isMagical = Boolean(
    structuralRaw?.wondrous
    || structuralRaw?.reqAttune
    || structuralRaw?.bonusWeapon
    || structuralRaw?.bonusAc
    || structuralRaw?.bonusShield
    || inheritsRaw?.reqAttune
    || inheritsRaw?.bonusWeapon
    || inheritsRaw?.bonusAc,
  );

  const isBaseEquipment = prop === "item"
    && (categoryBucket === "weapon" || categoryBucket === "armor")
    && checkIsBaseEquipment({
      englishName,
      baseItemNorm,
      rarity: rawRarity,
      subprop,
      qualifier,
      isMagical,
    });

  // Owner context (`classIdentifier`, `subclassShortName`, `level`)
  const qualCtx = parseSnapshotQualifierContext(prop, qualifier);
  const directClass = normalizeClassIdentifier(rec.classIdentifier ?? rec.className ?? structuralRaw?.className);
  const directSub = prop === "subclassFeature"
    ? normalizeSubclassShortKey(rec.subclassShortName ?? structuralRaw?.subclassShortName)
    : null;
  const rawFeatLevel = prop !== "spell"
    ? (typeof rec.level === "number" ? rec.level : (typeof structuralRaw?.level === "number" ? structuralRaw.level : null))
    : null;
  const featLevel = typeof rawFeatLevel === "number" && Number.isInteger(rawFeatLevel) && rawFeatLevel >= 0
    ? rawFeatLevel
    : qualCtx.level;

  /** @type {EntryOwnerContext} */
  const ownerContext = {
    classIdentifier: directClass ?? qualCtx.classIdentifier,
    subclassShortName: directSub ?? qualCtx.subclassShortName,
    level: featLevel,
  };

  // Invariants (`spellLevel`, `crNumeric`, `baseItem`)
  const rawSpellLevel = prop === "spell"
    ? (typeof rec.spellLevel === "number"
      ? rec.spellLevel
      : (typeof rec.level === "number" ? rec.level : (typeof structuralRaw?.level === "number" ? structuralRaw.level : null)))
    : null;
  const spellLevel = typeof rawSpellLevel === "number" && Number.isInteger(rawSpellLevel) ? rawSpellLevel : null;

  const crNumeric = prop === "monster"
    ? (typeof rec.crNumeric === "number" && Number.isFinite(rec.crNumeric)
      ? rec.crNumeric
      : parseNumericCr(rec.cr ?? structuralRaw?.cr))
    : null;

  /** @type {EntryInvariants} */
  const invariants = {
    spellLevel,
    crNumeric,
    baseItem: explicitBaseHead,
  };

  const srdSourceUuid = typeof rec.srdSourceUuid === "string" && rec.srdSourceUuid.trim()
    ? rec.srdSourceUuid.trim()
    : null;

  return {
    kind: "snapshot",
    prop,
    candidateEntityTypes: [prop],
    key,
    bucket,
    uuid: srdSourceUuid,
    id: null,
    packId: null,
    srdSourceUuid,
    docType,
    subtypeBucket,
    categoryBucket,
    hasExplicitSubtype,
    englishName,
    englishNameNorm,
    cleanFeatureNameNorm,
    chineseName,
    chineseNameNorm,
    identifier,
    baseItemNorm,
    isBaseEquipment,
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
 * Parse Foundry `uuid` (`Compendium.<pkg>.<pack>.<DocType>.<id>`, `Compendium.<pkg>.<pack>.<id>`, or `<DocType>.<id>`).
 * @param {string | null} uuid
 * @returns {{ packId: string | null, docType: string | null, id: string | null }}
 */
function parseFoundryUuidParts(uuid) {
  if (!uuid) return { packId: null, docType: null, id: null };
  const parts = uuid.split(".");
  if (parts[0] === "Compendium" && parts.length >= 4) {
    const packId = `${parts[1]}.${parts[2]}`;
    if (parts.length >= 5) {
      return { packId, docType: parts[3] || null, id: parts[4] || null };
    }
    return { packId, docType: null, id: parts[3] || null };
  }
  if (parts.length === 2 && /^(?:Item|Actor|RollTable|JournalEntry|Cards|Adventure)$/.test(parts[0])) {
    return { packId: null, docType: parts[0], id: parts[1] || null };
  }
  return { packId: null, docType: null, id: null };
}

/**
 * Infer edition and single-book source code from a Foundry compendium `packId` (`"<packageId>.<packName>"`).
 * @param {string | null} packId
 * @returns {{ edition: RulesEdition, sourceCode: string | null }}
 */
function inferMetadataFromPackId(packId) {
  if (!packId) return { edition: "unknown", sourceCode: null };
  const clean = packId.trim();
  if (!clean) return { edition: "unknown", sourceCode: null };

  if (DND5E_2014_SRD_PACKS.has(clean)) {
    return { edition: "2014", sourceCode: null };
  }
  if (clean.startsWith("dnd5e.") && clean.endsWith("24")) {
    return { edition: "2024", sourceCode: null };
  }

  const pkgId = clean.split(".")[0] ?? "";
  const knownPkg = KNOWN_PACK_PACKAGE_METADATA[pkgId];
  if (knownPkg) {
    return { edition: knownPkg.edition, sourceCode: knownPkg.sourceCode ?? null };
  }
  if (pkgId.endsWith("2024") || pkgId.endsWith("-24")) {
    return { edition: "2024", sourceCode: null };
  }
  return { edition: "unknown", sourceCode: null };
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
      if (englishName && inferBaseEquipmentFromEnglishName(englishName, "armor")) {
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
 * Normalize a Foundry compendium index row, full Document, `BabeleSourceDocument`, or World Item/Actor
 * into a unified `FoundryEntryDescriptor`.
 * @template {FoundryEntryInput} T
 * @param {T} docOrRow
 * @param {DescribeFoundryOptions} [options]
 * @returns {FoundryEntryDescriptor<T>}
 */
export function describeFoundryEntry(docOrRow, options = {}) {
  const rec = asInspectableRecord(docOrRow) ?? {};
  const sys = asInspectableRecord(rec.system);
  const sysSource = asInspectableRecord(sys?.source);
  const sysType = asInspectableRecord(sys?.type);
  const sysArmor = asInspectableRecord(sys?.armor);
  const sysDetails = asInspectableRecord(sys?.details);
  const flags = asInspectableRecord(rec.flags);
  const npFlags = asInspectableRecord(flags?.neptunium);
  const dnd5eFlags = asInspectableRecord(flags?.dnd5e);
  const stats = asInspectableRecord(rec._stats);

  const rawUuid = typeof rec.uuid === "string" && rec.uuid.trim() ? rec.uuid.trim() : null;
  const parsedUuid = parseFoundryUuidParts(rawUuid);
  const compendiumSourceParts = typeof stats?.compendiumSource === "string"
    ? parseFoundryUuidParts(stats.compendiumSource)
    : { packId: null, docType: null, id: null };

  const packId = (
    options.packId
    ?? options.collection
    ?? (typeof rec.pack === "string" && rec.pack.trim() ? rec.pack.trim() : null)
    ?? (typeof rec.packId === "string" && rec.packId.trim() ? rec.packId.trim() : null)
    ?? (typeof rec.collection === "string" && rec.collection.trim() ? rec.collection.trim() : null)
    ?? parsedUuid.packId
    ?? compendiumSourceParts.packId
  ) || null;

  const rawId = typeof rec._id === "string" && rec._id.trim()
    ? rec._id.trim()
    : (typeof rec.id === "string" && rec.id.trim() ? rec.id.trim() : parsedUuid.id);
  const id = rawId || null;

  // Infer top-level Foundry `docType`
  let docType = (
    (typeof rec.docType === "string" && rec.docType.trim())
    || (typeof rec.documentName === "string" && rec.documentName.trim())
    || options.documentName
    || options.docType
    || parsedUuid.docType
    || ""
  ).trim();

  const rawTypeField = typeof rec.type === "string" ? rec.type.trim() : "";
  if (!docType) {
    if (rawTypeField === "npc" || rawTypeField === "character" || rawTypeField === "vehicle" || rawTypeField === "group" || rec.prototypeToken) {
      docType = "Actor";
    } else if (Array.isArray(rec.results) && typeof rec.formula === "string") {
      docType = "RollTable";
    } else if (Array.isArray(rec.pages)) {
      docType = "JournalEntry";
    } else if (rawTypeField) {
      docType = "Item";
    }
  }

  const subtype = typeof rec.subtype === "string" && rec.subtype.trim()
    ? rec.subtype.trim()
    : ((docType === "Item" || docType === "Actor") && rawTypeField ? rawTypeField : null);

  const uuid = rawUuid
    ?? (packId && docType && id
      ? `Compendium.${packId}.${docType}.${id}`
      : (docType && id ? `${docType}.${id}` : null));

  const featSubTypeRaw = typeof rec.featSubType === "string" && rec.featSubType.trim()
    ? rec.featSubType.trim()
    : (subtype === "feat"
      ? (typeof sysType?.subtype === "string" && sysType.subtype.trim()
        ? sysType.subtype.trim()
        : (typeof sysType?.value === "string" && sysType.value.trim() ? sysType.value.trim() : null))
      : null);

  const itemSubTypeRaw = typeof rec.itemSubType === "string" && rec.itemSubType.trim()
    ? rec.itemSubType.trim()
    : (typeof sysType?.value === "string" && sysType.value.trim()
      ? sysType.value.trim()
      : (typeof sysArmor?.type === "string" && sysArmor.type.trim() ? sysArmor.type.trim() : null));

  const englishNameResolved = resolveFoundryOriginalEnglishName(docOrRow);
  const englishName = englishNameResolved || null;
  const englishNameNorm = normalizeEnglishKey(englishName);
  const cleanFeatureNameNorm = normalizeEnglishKey(stripFeatureUsageSuffix(englishName));

  // Extract Chinese display name if available
  const rawNameStr = typeof rec.name === "string" ? rec.name.trim() : "";
  const bilingualSplit = rawNameStr ? splitBilingualDisplayTitle(rawNameStr) : null;
  const chineseNameCandidate = typeof npFlags?.chineseName === "string" && npFlags.chineseName.trim()
    ? npFlags.chineseName.trim()
    : (bilingualSplit
      ? bilingualSplit.chineseHead
      : (hasCjk(rawNameStr) ? rawNameStr : null));
  const chineseName = chineseNameCandidate || null;
  const chineseNameNorm = normalizeChineseKey(chineseName);

  const identifier = typeof sys?.identifier === "string" && sys.identifier.trim()
    ? sys.identifier.trim().toLowerCase()
    : (buildAsciiIdentifier(englishName) || "");

  const subtypeBucket = docType ? getDocumentSubtypeBucket({ docType, subtype }) : "other";
  const baseCandidateEntityTypes = docType
    ? resolveDocumentCandidateEntityTypes({ docType, subtype, featSubType: featSubTypeRaw })
    : [];

  const npProp = typeof npFlags?.prop === "string" && npFlags.prop.trim()
    ? /** @type {EntityType} */ (npFlags.prop.trim())
    : null;
  const candidateEntityTypes = npProp
    ? [npProp, ...baseCandidateEntityTypes.filter(p => p !== npProp)]
    : baseCandidateEntityTypes;
  const prop = npProp ?? candidateEntityTypes[0] ?? null;

  const { categoryBucket, hasExplicitSubtype } = classifyFoundryCategoryBucket({
    docType,
    subtype,
    featSubType: featSubTypeRaw,
    itemSubType: itemSubTypeRaw,
    englishName,
  });

  // Source codes resolution (`sourceBook`, `system.source.book`, `system.source.custom`, `flags.neptunium.source`, pack metadata)
  const docSourceBooks = asInspectableRecord(dnd5eFlags?.sourceBooks);
  const effectiveSourceBooks = /** @type {Readonly<Record<string, string>> | null} */ (
    options.sourceBooks ?? docSourceBooks ?? null
  );

  /** @type {string[]} */
  const rawSourceStrings = [];
  if (typeof rec.sourceBook === "string" && rec.sourceBook.trim()) {
    rawSourceStrings.push(rec.sourceBook.trim());
  }
  if (typeof sysSource?.book === "string" && sysSource.book.trim()) {
    rawSourceStrings.push(sysSource.book.trim());
  }
  if (typeof npFlags?.source === "string" && npFlags.source.trim()) {
    rawSourceStrings.push(npFlags.source.trim());
  }

  const sourceCodes = resolveSourceCodes(rawSourceStrings, {
    sourceAliasMap: options.sourceAliasMap,
    sourceBooks: effectiveSourceBooks,
    allowUnknownDirect: true,
  });

  if (typeof sysSource?.custom === "string" && sysSource.custom.trim()) {
    const customCodes = resolveSourceCodes(sysSource.custom.trim(), {
      sourceAliasMap: options.sourceAliasMap,
      sourceBooks: effectiveSourceBooks,
      allowUnknownDirect: sourceCodes.size === 0,
    });
    for (const c of customCodes) sourceCodes.add(c);
  }

  const packMeta = inferMetadataFromPackId(packId ?? compendiumSourceParts.packId);
  if (sourceCodes.size === 0 && packMeta.sourceCode) {
    sourceCodes.add(packMeta.sourceCode);
  }

  const primarySource = rawSourceStrings[0]
    ?? (typeof sysSource?.custom === "string" && sysSource.custom.trim() ? sysSource.custom.trim() : null)
    ?? packMeta.sourceCode;

  const rulesEdition = readDeclaredRulesEdition(rec)
    ?? (packMeta.edition === "2014" || packMeta.edition === "2024" ? packMeta.edition : inferEditionFromSourceCodes(sourceCodes));

  const npLib = npFlags?.library;
  /** @type {LibraryKind | "unknown"} */
  const library = npLib === "official" || npLib === "third-party" || npLib === "ours"
    ? npLib
    : (packMeta.edition !== "unknown" ? "official" : "unknown");

  // Base item & invariants
  const rawBaseItem = typeof sysType?.baseItem === "string" && sysType.baseItem.trim()
    ? sysType.baseItem.trim()
    : (typeof rec.baseItem === "string" && rec.baseItem.trim() ? rec.baseItem.trim() : null);

  /** @type {string | null} */
  let baseItemNorm = rawBaseItem ? normalizeBaseItemKeyInternal(rawBaseItem) || null : null;
  if (!baseItemNorm && (categoryBucket === "weapon" || categoryBucket === "armor")) {
    baseItemNorm = inferBaseEquipmentFromEnglishName(englishName, categoryBucket)
      ?? (englishName && !/(?:^|\s)\+\d+\b/.test(englishName) && !sys?.rarity
        ? normalizeBaseItemKeyInternal(englishName) || null
        : null);
  }

  const sysProps = Array.isArray(sys?.properties)
    ? sys.properties
    : (sys?.properties instanceof Set ? [...sys.properties] : []);
  const isMagical = sysProps.includes("mgc");
  const rawRarity = typeof sys?.rarity === "string" ? sys.rarity : null;

  const isBaseEquipment = (categoryBucket === "weapon" || categoryBucket === "armor")
    && checkIsBaseEquipment({
      englishName,
      baseItemNorm,
      rarity: rawRarity,
      isMagical,
    });

  const ownerContext = extractFoundryOwnerContext(sys, npFlags);

  const rawSpellLv = typeof rec.spellLevel === "number" && Number.isInteger(rec.spellLevel)
    ? rec.spellLevel
    : (categoryBucket === "spell" && typeof sys?.level === "number" && Number.isInteger(sys.level)
      ? sys.level
      : null);

  const crNumeric = typeof rec.crNumeric === "number" && Number.isFinite(rec.crNumeric)
    ? rec.crNumeric
    : (categoryBucket === "npc" ? parseNumericCr(sysDetails?.cr) : null);

  /** @type {EntryInvariants} */
  const invariants = {
    spellLevel: rawSpellLv,
    crNumeric,
    baseItem: rawBaseItem,
  };

  const npKey = typeof npFlags?.key === "string" && npFlags.key.trim() ? npFlags.key.trim() : null;
  const srdSourceUuid = typeof npFlags?.srdSourceUuid === "string" && npFlags.srdSourceUuid.trim()
    ? npFlags.srdSourceUuid.trim()
    : null;

  return {
    kind: "foundry",
    prop,
    candidateEntityTypes,
    key: npKey,
    bucket: null,
    uuid,
    id,
    packId,
    srdSourceUuid,
    docType: docType || null,
    subtypeBucket,
    categoryBucket,
    hasExplicitSubtype,
    englishName,
    englishNameNorm,
    cleanFeatureNameNorm,
    chineseName,
    chineseNameNorm,
    identifier,
    baseItemNorm,
    isBaseEquipment,
    source: primarySource ?? null,
    sourceCodes,
    rulesEdition,
    library,
    qualifier: null,
    ownerContext,
    invariants,
    raw: docOrRow,
  };
}

/**
 * Return `true` ONLY for `"explicit"`, `"strict-identity"`, and `"same-edition-reprint"`.
 * Strictly forbids `"visual-sibling"` so cross-edition (`2014` vs `2024`) and base-weapon mechanics never leak.
 * @param {CorrespondenceTier | null | undefined} tier
 * @returns {boolean}
 */
export function canReuseMechanicsForTier(tier) {
  return tier === "explicit" || tier === "strict-identity" || tier === "same-edition-reprint";
}

/**
 * Return `true` for all four correspondence tiers including `"visual-sibling"`.
 * @param {CorrespondenceTier | null | undefined} tier
 * @returns {boolean}
 */
export function canReuseVisualsForTier(tier) {
  return (
    tier === "explicit"
    || tier === "strict-identity"
    || tier === "same-edition-reprint"
    || tier === "visual-sibling"
  );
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
 * Check category & `EntityType` compatibility between a Snapshot descriptor and a Foundry descriptor.
 * Prevents cross-category leaks (`Shield` spell vs `Shield` armor, `Weapon` vs `Armor`, `NPC` vs `Item`).
 * @param {SnapshotEntryDescriptor} snapDesc
 * @param {FoundryEntryDescriptor} foundryDesc
 * @returns {boolean}
 */
export function areDescriptorsCategoryCompatible(snapDesc, foundryDesc) {
  if (!foundryDesc.candidateEntityTypes.includes(snapDesc.prop)) {
    return false;
  }

  const sCat = snapDesc.categoryBucket;
  const fCat = foundryDesc.categoryBucket;
  if (sCat === fCat) return true;

  if (PHYSICAL_ITEM_BUCKETS.has(sCat) && PHYSICAL_ITEM_BUCKETS.has(fCat)) {
    if (!snapDesc.hasExplicitSubtype || !foundryDesc.hasExplicitSubtype) {
      // Even when subtype is broad, `armor` and `weapon` with explicit mismatch never cross
      if (snapDesc.hasExplicitSubtype && foundryDesc.hasExplicitSubtype) return false;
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
 * @param {FoundryEntryDescriptor} foundryDesc
 * @returns {boolean}
 */
function areInvariantsCompatible(snapDesc, foundryDesc) {
  if (
    snapDesc.invariants.spellLevel !== null
    && foundryDesc.invariants.spellLevel !== null
    && snapDesc.invariants.spellLevel !== foundryDesc.invariants.spellLevel
  ) {
    return false;
  }
  if (
    snapDesc.invariants.crNumeric !== null
    && foundryDesc.invariants.crNumeric !== null
    && snapDesc.invariants.crNumeric !== foundryDesc.invariants.crNumeric
  ) {
    return false;
  }
  return true;
}

/**
 * Check whether two `sourceCodes` sets share at least one normalized 5etools source code.
 * @param {ReadonlySet<string>} a
 * @param {ReadonlySet<string>} b
 * @returns {boolean}
 */
function haveOverlappingSources(a, b) {
  if (a.size === 0 || b.size === 0) return false;
  const [smaller, larger] = a.size <= b.size ? [a, b] : [b, a];
  for (const code of smaller) {
    if (larger.has(code)) return true;
  }
  return false;
}

/**
 * Check whether two `rulesEdition` values are non-conflicting (`2014` never matches `2024`).
 * @param {RulesEdition} a
 * @param {RulesEdition} b
 * @param {boolean} requireConcreteEdition
 * @returns {boolean}
 */
function areEditionsCompatible(a, b, requireConcreteEdition) {
  if ((a === "2014" && b === "2024") || (a === "2024" && b === "2014")) {
    return false;
  }
  if (requireConcreteEdition) {
    const effective = a !== "unknown" ? a : b;
    if (effective !== "2014" && effective !== "2024") return false;
    if (a === "unknown" || b === "unknown") return false;
  }
  return true;
}

/**
 * Check whether a Foundry `identifier` confirms a class slug word boundary (e.g. `paladin-channel-divinity`).
 * @param {string} identifier
 * @param {string} classSlug
 * @returns {boolean}
 */
function identifierMentionsClass(identifier, classSlug) {
  if (!identifier || !classSlug) return false;
  const escaped = classSlug.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?:^|-)${escaped}(?:$|-)`).test(identifier);
}

/**
 * Check owner context (`classIdentifier`, `subclassShortName`, `level`) compatibility.
 * @param {SnapshotEntryDescriptor} snapDesc
 * @param {FoundryEntryDescriptor} foundryDesc
 * @param {{ requireCandidateClassConfirmation?: boolean }} [options]
 * @returns {boolean}
 */
function areOwnerContextsCompatible(snapDesc, foundryDesc, options = {}) {
  const sOwn = snapDesc.ownerContext;
  const fOwn = foundryDesc.ownerContext;

  if (sOwn.classIdentifier && fOwn.classIdentifier) {
    if (sOwn.classIdentifier !== fOwn.classIdentifier) return false;
  } else if (
    sOwn.classIdentifier
    && !fOwn.classIdentifier
    && options.requireCandidateClassConfirmation
    && !identifierMentionsClass(foundryDesc.identifier, sOwn.classIdentifier)
  ) {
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
 * Construct a correspondence hit object with tier policy flags attached.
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
    canReuseMechanics: canReuseMechanicsForTier(tier),
    canReuseVisuals: canReuseVisualsForTier(tier),
  };
}

/**
 * Type guard checking whether `value` is already a normalized `FoundryEntryDescriptor`.
 * @param {unknown} value
 * @returns {value is FoundryEntryDescriptor}
 */
function isFoundryDescriptor(value) {
  return Boolean(
    value
    && typeof value === "object"
    && /** @type {{ kind?: unknown }} */ (value).kind === "foundry"
    && /** @type {{ sourceCodes?: unknown }} */ (value).sourceCodes instanceof Set,
  );
}

/**
 * Type guard checking whether `value` is already a normalized `SnapshotEntryDescriptor`.
 * @param {unknown} value
 * @returns {value is SnapshotEntryDescriptor}
 */
function isSnapshotDescriptor(value) {
  return Boolean(
    value
    && typeof value === "object"
    && /** @type {{ kind?: unknown }} */ (value).kind === "snapshot"
    && /** @type {{ sourceCodes?: unknown }} */ (value).sourceCodes instanceof Set,
  );
}

/**
 * Build an indexed lookup pool over installed Foundry compendium index rows or World documents.
 * @template {FoundryEntryInput | FoundryEntryDescriptor} TInput
 * @param {Iterable<TInput>} entries
 * @param {FoundryCorrespondenceIndexOptions} [options]
 * @returns {FoundryCorrespondenceIndex<TInput extends FoundryEntryDescriptor<infer R> ? R : TInput>}
 */
export function buildFoundryCorrespondenceIndex(entries, options = {}) {
  /** @typedef {TInput extends FoundryEntryDescriptor<infer R> ? R : TInput} TRaw */
  /** @type {FoundryEntryDescriptor<TRaw>[]} */
  const descriptors = [];
  /** @type {Map<string, FoundryEntryDescriptor<TRaw>>} */
  const byUuid = new Map();
  /** @type {Map<string, FoundryEntryDescriptor<TRaw>[]>} */
  const byNeptuniumKey = new Map();
  /** @type {Map<string, FoundryEntryDescriptor<TRaw>[]>} */
  const byPropSourceName = new Map();
  /** @type {Map<string, FoundryEntryDescriptor<TRaw>[]>} */
  const byPropName = new Map();
  /** @type {Map<string, FoundryEntryDescriptor<TRaw>[]>} */
  const byBaseItem = new Map();
  /** @type {Map<string, number>} */
  const packRank = new Map();

  if (Array.isArray(options.packPriority)) {
    for (let i = 0; i < options.packPriority.length; i += 1) {
      const pid = options.packPriority[i]?.trim();
      if (pid && !packRank.has(pid)) {
        packRank.set(pid, i);
      }
    }
  }

  /**
   * @param {string | null} packId
   * @returns {Readonly<Record<string, string>> | null}
   */
  function resolvePackSourceBooks(packId) {
    if (packId && options.sourceBooksByPack) {
      if (options.sourceBooksByPack instanceof Map) {
        return options.sourceBooksByPack.get(packId) ?? options.sourceBooks ?? null;
      }
      const mapObj = /** @type {Readonly<Record<string, Readonly<Record<string, string>>>>} */ (options.sourceBooksByPack);
      if (Object.hasOwn(mapObj, packId)) {
        return mapObj[packId] ?? options.sourceBooks ?? null;
      }
    }
    return options.sourceBooks ?? null;
  }

  for (const item of entries) {
    if (!item || typeof item !== "object") continue;
    const desc = /** @type {FoundryEntryDescriptor<TRaw>} */ (
      isFoundryDescriptor(item)
        ? item
        : describeFoundryEntry(/** @type {FoundryEntryInput} */ (item), {
            packId: options.packId,
            documentName: options.documentName,
            sourceAliasMap: options.sourceAliasMap,
            sourceBooks: resolvePackSourceBooks(
              typeof (/** @type {Record<string, unknown>} */ (item)).pack === "string"
                ? /** @type {string} */ ((/** @type {Record<string, unknown>} */ (item)).pack)
                : (typeof (/** @type {Record<string, unknown>} */ (item)).packId === "string"
                  ? /** @type {string} */ ((/** @type {Record<string, unknown>} */ (item)).packId)
                  : options.packId ?? null),
            ),
          })
    );

    descriptors.push(desc);
    if (desc.uuid && !byUuid.has(desc.uuid)) {
      byUuid.set(desc.uuid, desc);
    }
    if (desc.key) {
      pushBucketList(byNeptuniumKey, desc.key, desc);
    }

    if (desc.englishNameNorm && !hasCjk(desc.englishNameNorm)) {
      for (const candidateProp of desc.candidateEntityTypes) {
        pushBucketList(byPropName, `${candidateProp}|${desc.englishNameNorm}`, desc);
        for (const srcCode of desc.sourceCodes) {
          pushBucketList(byPropSourceName, `${candidateProp}|${srcCode}|${desc.englishNameNorm}`, desc);
        }
      }
    }

    if (desc.isBaseEquipment && desc.baseItemNorm && (desc.categoryBucket === "weapon" || desc.categoryBucket === "armor")) {
      pushBucketList(byBaseItem, `${desc.categoryBucket}|${desc.baseItemNorm}`, desc);
    }
  }

  return {
    entries: descriptors,
    byUuid,
    byNeptuniumKey,
    byPropSourceName,
    byPropName,
    byBaseItem,
    packRank,
    totalIndexed: descriptors.length,
  };
}

/**
 * Resolve a surviving Foundry candidate list into a single deterministic winner or report genuine ambiguity.
 * Allows pack-priority deduplication across distinct official packs representing the same rule identity,
 * while strictly reporting ambiguity for same-pack collisions, cross-edition splits, cross-owner splits,
 * or conflicting source books without priority ranking.
 * @template TRaw
 * @param {FoundryEntryDescriptor<TRaw>[]} pool
 * @param {ReadonlyMap<string, number>} packRank
 * @returns {{ unique: FoundryEntryDescriptor<TRaw> } | { ambiguous: FoundryEntryDescriptor<TRaw>[] }}
 */
function selectUniqueFoundryCandidate(pool, packRank) {
  if (pool.length === 1) {
    return { unique: pool[0] };
  }

  // Deduplicate identical descriptor references
  /** @type {FoundryEntryDescriptor<TRaw>[]} */
  const deduped = [];
  /** @type {Set<FoundryEntryDescriptor<TRaw>>} */
  const seenRef = new Set();
  /** @type {Set<string>} */
  const seenUuid = new Set();
  for (const c of pool) {
    if (seenRef.has(c)) continue;
    if (c.uuid && seenUuid.has(c.uuid)) continue;
    seenRef.add(c);
    if (c.uuid) seenUuid.add(c.uuid);
    deduped.push(c);
  }
  if (deduped.length === 1) {
    return { unique: deduped[0] };
  }

  // Concrete edition conflict (`2014` vs `2024`) is always ambiguous
  const concreteEds = new Set(
    deduped.map(c => c.rulesEdition).filter(ed => ed === "2014" || ed === "2024"),
  );
  if (concreteEds.size > 1) {
    return { ambiguous: deduped };
  }

  // Distinct non-null class/subclass/level owner contexts are always ambiguous
  const classOwners = new Set(deduped.map(c => c.ownerContext.classIdentifier).filter(Boolean));
  if (classOwners.size > 1) return { ambiguous: deduped };
  const subOwners = new Set(deduped.map(c => c.ownerContext.subclassShortName).filter(Boolean));
  if (subOwners.size > 1) return { ambiguous: deduped };
  const lvOwners = new Set(deduped.map(c => c.ownerContext.level).filter(v => v !== null));
  if (lvOwners.size > 1) return { ambiguous: deduped };

  // Multiple candidates inside the SAME pack (including `null` world pool) are always ambiguous
  /** @type {Set<string>} */
  const packsSeen = new Set();
  for (const c of deduped) {
    const pk = c.packId ?? "__world__";
    if (packsSeen.has(pk)) {
      return { ambiguous: deduped };
    }
    packsSeen.add(pk);
  }

  // If caller provided `packPriority`, pick highest-ranked pack deterministically
  if (packRank.size > 0) {
    const ranked = [...deduped].sort((a, b) => {
      const ra = a.packId && packRank.has(a.packId) ? /** @type {number} */ (packRank.get(a.packId)) : Number.MAX_SAFE_INTEGER;
      const rb = b.packId && packRank.has(b.packId) ? /** @type {number} */ (packRank.get(b.packId)) : Number.MAX_SAFE_INTEGER;
      return ra - rb;
    });
    const bestRank = ranked[0].packId && packRank.has(ranked[0].packId)
      ? /** @type {number} */ (packRank.get(ranked[0].packId))
      : Number.MAX_SAFE_INTEGER;
    const secondRank = ranked[1].packId && packRank.has(ranked[1].packId)
      ? /** @type {number} */ (packRank.get(ranked[1].packId))
      : Number.MAX_SAFE_INTEGER;
    if (bestRank < secondRank) {
      return { unique: ranked[0] };
    }
  }

  return { ambiguous: deduped };
}

/**
 * Transitional local group discovery. Run the existing single-hit matcher on the small
 * same-edition shortlist for each pack, not once on the ranked pool. Never turn a
 * same-pack collision or incompatible owners into group membership.
 * @template TRaw
 * @param {SnapshotEntryDescriptor} snap
 * @param {FoundryCorrespondenceIndex<TRaw>} index
 */
export function collectSameEditionPackMatches(snap, index) {
  if (snap.rulesEdition === "unknown") return [];
  const candidates = new Set([
    ...(index.byPropName.get(`${snap.prop}|${snap.englishNameNorm}`) ?? []),
    ...(snap.key ? index.byNeptuniumKey.get(snap.key) ?? [] : []),
    snap.srdSourceUuid ? index.byUuid.get(snap.srdSourceUuid) : null,
  ]);
  /** @type {Map<string, FoundryEntryDescriptor<TRaw>[]>} */
  const byPack = new Map();
  for (const row of candidates) {
    if (row?.packId && row.rulesEdition === snap.rulesEdition) pushBucketList(byPack, row.packId, row);
  }
  const hits = [];
  for (const rows of byPack.values()) {
    const hit = matchSnapshotToFoundryIndex(snap, buildFoundryCorrespondenceIndex(rows), {
      allowVisualSibling: false, requireConcreteEdition: true,
    });
    if (hit.matched) hits.push(hit);
  }
  return hits.length > 1 && "ambiguous" in selectUniqueFoundryCandidate(hits.map(hit => hit.candidate), index.packRank)
    ? [] : hits;
}

/**
 * Match a Neptunium snapshot descriptor, shard record, index entry, or dependency query against a
 * `FoundryCorrespondenceIndex` across tiers (`explicit` > `strict-identity` > `same-edition-reprint` > `visual-sibling`).
 * @template TRaw
 * @param {SnapshotEntryInput | SnapshotEntryDescriptor} snapshotDescOrInput
 * @param {FoundryCorrespondenceIndex<TRaw>} poolIndex
 * @param {MatchSnapshotToFoundryOptions} [options]
 * @returns {CorrespondenceMatchResult<FoundryEntryDescriptor<TRaw>>}
 */
export function matchSnapshotToFoundryIndex(snapshotDescOrInput, poolIndex, options = {}) {
  const snapDesc = isSnapshotDescriptor(snapshotDescOrInput)
    ? snapshotDescOrInput
    : describeSnapshotEntry(snapshotDescOrInput, { sourceAliasMap: options.sourceAliasMap });

  const allowVisualSibling = options.allowVisualSibling ?? true;
  const requireConcreteEdition = options.requireConcreteEdition ?? false;
  const requireCandidateClassConfirmation = Boolean(
    snapDesc.ownerContext.classIdentifier
    && (snapDesc.prop === "subclass" || snapDesc.prop === "classFeature" || snapDesc.prop === "subclassFeature")
    && !options.allowMissingCandidateOwner,
  );

  /** @type {ReadonlyMap<string, number>} */
  let effectivePackRank = poolIndex.packRank;
  if (Array.isArray(options.packPriority) && options.packPriority.length > 0) {
    const customRank = new Map();
    for (let i = 0; i < options.packPriority.length; i += 1) {
      const pid = options.packPriority[i]?.trim();
      if (pid && !customRank.has(pid)) customRank.set(pid, i);
    }
    effectivePackRank = customRank;
  }

  // Tier 0: Explicit binding (`explicitPeerUuids`, `srdSourceUuid`, `flags.neptunium.key`)
  if (options.explicitPeerUuids) {
    /** @type {FoundryEntryDescriptor<TRaw>[]} */
    const peerHits = [];
    for (const rawUuid of options.explicitPeerUuids) {
      if (typeof rawUuid !== "string" || !rawUuid.trim()) continue;
      const found = poolIndex.byUuid.get(rawUuid.trim());
      if (found && areDescriptorsCategoryCompatible(snapDesc, found)) {
        peerHits.push(found);
      }
    }
    if (peerHits.length > 0) {
      let narrowedPeers = peerHits;
      if (snapDesc.rulesEdition === "2014" || snapDesc.rulesEdition === "2024") {
        const sameEdPeers = peerHits.filter(p => p.rulesEdition === snapDesc.rulesEdition);
        if (sameEdPeers.length > 0) narrowedPeers = sameEdPeers;
      }
      const chosenPeer = selectUniqueFoundryCandidate(narrowedPeers, effectivePackRank);
      if ("unique" in chosenPeer) {
        return makeMatchHit("explicit", chosenPeer.unique);
      }
      return { matched: false, reason: "ambiguous", candidates: chosenPeer.ambiguous };
    }
  }

  if (snapDesc.srdSourceUuid) {
    const srdHit = poolIndex.byUuid.get(snapDesc.srdSourceUuid);
    if (srdHit && areDescriptorsCategoryCompatible(snapDesc, srdHit)) {
      return makeMatchHit("explicit", srdHit);
    }
  }

  if (snapDesc.key) {
    const keyHits = (poolIndex.byNeptuniumKey.get(snapDesc.key) ?? []).filter(
      c => (!c.prop || c.prop === snapDesc.prop) && areDescriptorsCategoryCompatible(snapDesc, c),
    );
    if (keyHits.length > 0) {
      const chosenKey = selectUniqueFoundryCandidate(keyHits, effectivePackRank);
      if ("unique" in chosenKey) {
        return makeMatchHit("explicit", chosenKey.unique);
      }
      return { matched: false, reason: "ambiguous", candidates: chosenKey.ambiguous };
    }
  }

  if (requireConcreteEdition && snapDesc.rulesEdition !== "2014" && snapDesc.rulesEdition !== "2024") {
    return { matched: false, reason: "unmatched", candidates: [] };
  }

  const nameHitsRaw = snapDesc.englishNameNorm && !hasCjk(snapDesc.englishNameNorm)
    ? (poolIndex.byPropName.get(`${snapDesc.prop}|${snapDesc.englishNameNorm}`) ?? [])
    : [];

  const compatibleNameHits = nameHitsRaw.filter(c =>
    areDescriptorsCategoryCompatible(snapDesc, c)
    && areInvariantsCompatible(snapDesc, c)
    && areOwnerContextsCompatible(snapDesc, c, { requireCandidateClassConfirmation }),
  );

  // Tier 1: Strict identity (overlapping `sourceCodes` + compatible edition + owner + invariants)
  if (snapDesc.sourceCodes.size > 0 && compatibleNameHits.length > 0) {
    const strictPool = compatibleNameHits.filter(c =>
      haveOverlappingSources(snapDesc.sourceCodes, c.sourceCodes)
      && areEditionsCompatible(snapDesc.rulesEdition, c.rulesEdition, requireConcreteEdition),
    );
    if (strictPool.length > 0) {
      const chosenStrict = selectUniqueFoundryCandidate(strictPool, effectivePackRank);
      if ("unique" in chosenStrict) {
        return makeMatchHit("strict-identity", chosenStrict.unique);
      }
      return { matched: false, reason: "ambiguous", candidates: chosenStrict.ambiguous };
    }
  }

  // Tier 2: Same-edition reprint (same concrete `2014` or `2024` edition + owner + invariants)
  if ((snapDesc.rulesEdition === "2014" || snapDesc.rulesEdition === "2024") && compatibleNameHits.length > 0) {
    const sameEdPool = compatibleNameHits.filter(c => c.rulesEdition === snapDesc.rulesEdition);
    if (sameEdPool.length > 0) {
      const chosenSameEd = selectUniqueFoundryCandidate(sameEdPool, effectivePackRank);
      if ("unique" in chosenSameEd) {
        return makeMatchHit("same-edition-reprint", chosenSameEd.unique);
      }
      return { matched: false, reason: "ambiguous", candidates: chosenSameEd.ambiguous };
    }
  }

  // Check if owner-unspecified query collided across multiple owned class/subclass features
  if (!snapDesc.ownerContext.classIdentifier && nameHitsRaw.length > 1) {
    const unownedCheck = nameHitsRaw.filter(c =>
      areDescriptorsCategoryCompatible(snapDesc, c)
      && areInvariantsCompatible(snapDesc, c)
      && (snapDesc.rulesEdition === "unknown" || c.rulesEdition === snapDesc.rulesEdition),
    );
    if (unownedCheck.length > 1) {
      const resolvedCheck = selectUniqueFoundryCandidate(unownedCheck, effectivePackRank);
      if ("ambiguous" in resolvedCheck) {
        return { matched: false, reason: "ambiguous", candidates: resolvedCheck.ambiguous };
      }
    }
  }

  // When `allowVisualSibling` is disabled, multiple unresolved hits on an `unknown`-edition query are ambiguous
  if (!allowVisualSibling && snapDesc.rulesEdition === "unknown" && compatibleNameHits.length > 1) {
    const resolvedUnknown = selectUniqueFoundryCandidate(compatibleNameHits, effectivePackRank);
    if ("ambiguous" in resolvedUnknown) {
      return { matched: false, reason: "ambiguous", candidates: resolvedUnknown.ambiguous };
    }
  }

  // Tier 3: Visual sibling (cross-edition `2014`<->`2024`, `unknown`-edition pack fallback, OR magic item -> base weapon/armor)
  if (allowVisualSibling) {
    const isVisualNameCompatible = (/** @type {FoundryEntryDescriptor<TRaw>} */ c) =>
      areDescriptorsCategoryCompatible(snapDesc, c)
      && areOwnerContextsCompatible(snapDesc, c, { requireCandidateClassConfirmation })
      && (snapDesc.invariants.spellLevel === null
        || c.invariants.spellLevel === null
        || snapDesc.invariants.spellLevel === c.invariants.spellLevel);

    if (snapDesc.rulesEdition === "2014" || snapDesc.rulesEdition === "2024") {
      const siblingEdition = snapDesc.rulesEdition === "2014" ? "2024" : "2014";
      const crossEdHits = nameHitsRaw.filter(c => c.rulesEdition === siblingEdition && isVisualNameCompatible(c));
      if (crossEdHits.length > 0) {
        const chosenCross = selectUniqueFoundryCandidate(crossEdHits, effectivePackRank);
        if ("unique" in chosenCross) {
          return makeMatchHit("visual-sibling", chosenCross.unique);
        }
        return { matched: false, reason: "ambiguous", candidates: chosenCross.ambiguous };
      }

      if (!requireConcreteEdition) {
        const unknownEdHits = nameHitsRaw.filter(c => c.rulesEdition === "unknown" && isVisualNameCompatible(c));
        if (unknownEdHits.length > 0) {
          const chosenUnknown = selectUniqueFoundryCandidate(unknownEdHits, effectivePackRank);
          if ("unique" in chosenUnknown) {
            return makeMatchHit("visual-sibling", chosenUnknown.unique);
          }
          return { matched: false, reason: "ambiguous", candidates: chosenUnknown.ambiguous };
        }
      }
    } else if (!requireConcreteEdition) {
      const unknownQueryHits = nameHitsRaw.filter(isVisualNameCompatible);
      if (unknownQueryHits.length > 0) {
        const chosenUnknownQuery = selectUniqueFoundryCandidate(unknownQueryHits, effectivePackRank);
        if ("unique" in chosenUnknownQuery) {
          return makeMatchHit("visual-sibling", chosenUnknownQuery.unique);
        }
        return { matched: false, reason: "ambiguous", candidates: chosenUnknownQuery.ambiguous };
      }
    }

    if (
      snapDesc.prop === "item"
      && !snapDesc.isBaseEquipment
      && snapDesc.baseItemNorm
      && (snapDesc.categoryBucket === "weapon" || snapDesc.categoryBucket === "armor")
    ) {
      const basePool = poolIndex.byBaseItem.get(`${snapDesc.categoryBucket}|${snapDesc.baseItemNorm}`) ?? [];
      if (basePool.length > 0) {
        let narrowedBase = basePool;
        if (snapDesc.rulesEdition === "2014" || snapDesc.rulesEdition === "2024") {
          const sameEdBase = basePool.filter(b => b.rulesEdition === snapDesc.rulesEdition);
          if (sameEdBase.length > 0) {
            narrowedBase = sameEdBase;
          } else {
            const crossEd = snapDesc.rulesEdition === "2014" ? "2024" : "2014";
            const crossEdBase = basePool.filter(b => b.rulesEdition === crossEd);
            if (crossEdBase.length > 0) narrowedBase = crossEdBase;
          }
        }
        const chosenBase = selectUniqueFoundryCandidate(narrowedBase, effectivePackRank);
        if ("unique" in chosenBase) {
          return makeMatchHit("visual-sibling", chosenBase.unique);
        }
        return { matched: false, reason: "ambiguous", candidates: chosenBase.ambiguous };
      }
    }
  }

  return { matched: false, reason: "unmatched", candidates: [] };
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
  /** @type {Map<string, SnapshotEntryDescriptor>} */
  const byKey = new Map();
  /** @type {Map<string, SnapshotEntryDescriptor[]>} */
  const byPropSourceName = new Map();
  /** @type {Map<string, SnapshotEntryDescriptor[]>} */
  const byPropName = new Map();
  /** @type {Map<string, SnapshotEntryDescriptor[]>} */
  const byBaseItem = new Map();

  /** @param {SnapshotEntryInput} rawInput */
  function addInput(rawInput) {
    if (!rawInput || typeof rawInput !== "object") return;
    const desc = describeSnapshotEntry(rawInput, { sourceAliasMap: options.sourceAliasMap });
    if (requireBilingualCjk) {
      if (!desc.englishNameNorm || hasCjk(desc.englishNameNorm) || !hasCjk(desc.chineseName)) {
        return;
      }
    }
    entries.push(desc);
    if (desc.key && !byKey.has(desc.key)) {
      byKey.set(desc.key, desc);
    }
    if (desc.englishNameNorm && !hasCjk(desc.englishNameNorm)) {
      pushBucketList(byPropName, `${desc.prop}|${desc.englishNameNorm}`, desc);
      for (const srcCode of desc.sourceCodes) {
        pushBucketList(byPropSourceName, `${desc.prop}|${srcCode}|${desc.englishNameNorm}`, desc);
      }
    }
    if (desc.isBaseEquipment && desc.baseItemNorm && (desc.categoryBucket === "weapon" || desc.categoryBucket === "armor")) {
      pushBucketList(byBaseItem, `${desc.categoryBucket}|${desc.baseItemNorm}`, desc);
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
    byKey,
    byPropSourceName,
    byPropName,
    byBaseItem,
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
 * Match a Foundry document, compendium index row, or `BabeleSourceDocument` back to a Neptunium
 * `SnapshotCorrespondenceIndex` across tiers (`explicit` > `strict-identity` > `same-edition-reprint` > `visual-sibling`).
 * @param {FoundryEntryInput | FoundryEntryDescriptor} foundryDescOrInput
 * @param {SnapshotCorrespondenceIndex} snapshotPool
 * @param {MatchFoundryToSnapshotOptions} [options]
 * @returns {CorrespondenceMatchResult<SnapshotEntryDescriptor>}
 */
export function matchFoundryToSnapshotIndex(foundryDescOrInput, snapshotPool, options = {}) {
  const foundryDesc = isFoundryDescriptor(foundryDescOrInput)
    ? foundryDescOrInput
    : describeFoundryEntry(foundryDescOrInput, {
        packId: options.packId,
        documentName: options.documentName,
        sourceAliasMap: options.sourceAliasMap,
        sourceBooks: options.sourceBooks,
      });

  const allowTranslationAgreement = options.allowTranslationAgreement ?? false;
  const agreementKeyFn = allowTranslationAgreement ? options.agreementKeyFn : null;
  const allowVisualSibling = allowTranslationAgreement ? false : (options.allowVisualSibling ?? true);
  const requireConcreteEdition = options.requireConcreteEdition ?? false;

  // Tier 0: Explicit snapshot key (`flags.neptunium.key` or `explicitSnapshotKeys`)
  if (options.explicitSnapshotKeys) {
    /** @type {SnapshotEntryDescriptor[]} */
    const explicitHits = [];
    for (const rawKey of options.explicitSnapshotKeys) {
      if (typeof rawKey !== "string" || !rawKey.trim()) continue;
      const hit = snapshotPool.byKey.get(rawKey.trim());
      if (hit && areDescriptorsCategoryCompatible(hit, foundryDesc)) {
        explicitHits.push(hit);
      }
    }
    if (explicitHits.length > 0) {
      let narrowed = explicitHits;
      if (foundryDesc.rulesEdition === "2014" || foundryDesc.rulesEdition === "2024") {
        const sameEd = explicitHits.filter(h => h.rulesEdition === foundryDesc.rulesEdition);
        if (sameEd.length > 0) narrowed = sameEd;
      }
      const chosen = selectUniqueSnapshotCandidate(narrowed, foundryDesc.rulesEdition, agreementKeyFn);
      if ("unique" in chosen) return makeMatchHit("explicit", chosen.unique);
      return { matched: false, reason: "ambiguous", candidates: chosen.ambiguous };
    }
  }

  if (foundryDesc.key) {
    const keyHit = snapshotPool.byKey.get(foundryDesc.key);
    if (keyHit && areDescriptorsCategoryCompatible(keyHit, foundryDesc)) {
      return makeMatchHit("explicit", keyHit);
    }
  }

  if (!foundryDesc.englishNameNorm || hasCjk(foundryDesc.englishNameNorm) || foundryDesc.candidateEntityTypes.length === 0) {
    return { matched: false, reason: "unmatched", candidates: [] };
  }

  if (requireConcreteEdition && foundryDesc.rulesEdition !== "2014" && foundryDesc.rulesEdition !== "2024") {
    return { matched: false, reason: "unmatched", candidates: [] };
  }

  /** @type {EntityType[][]} */
  const propStages = [];
  for (let idx = 0; idx < foundryDesc.candidateEntityTypes.length; idx += 1) {
    const p = foundryDesc.candidateEntityTypes[idx];
    const next = foundryDesc.candidateEntityTypes[idx + 1];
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
    if (foundryDesc.sourceCodes.size > 0) {
      /** @type {SnapshotEntryDescriptor[]} */
      const strictRaw = [];
      for (const prop of stageProps) {
        for (const srcCode of foundryDesc.sourceCodes) {
          const hits = snapshotPool.byPropSourceName.get(`${prop}|${srcCode}|${foundryDesc.englishNameNorm}`);
          if (hits) strictRaw.push(...hits);
        }
      }
      const strictFiltered = strictRaw.filter(s =>
        areDescriptorsCategoryCompatible(s, foundryDesc)
        && areInvariantsCompatible(s, foundryDesc)
        && areOwnerContextsCompatible(s, foundryDesc)
        && (allowTranslationAgreement || areEditionsCompatible(s.rulesEdition, foundryDesc.rulesEdition, requireConcreteEdition)),
      );
      if (strictFiltered.length > 0) {
        const chosenStrict = selectUniqueSnapshotCandidate(strictFiltered, foundryDesc.rulesEdition, agreementKeyFn);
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
      const hits = snapshotPool.byPropName.get(`${prop}|${foundryDesc.englishNameNorm}`);
      if (hits) rawStageNameHits.push(...hits);
    }
    const nameHits = rawStageNameHits.filter(s =>
      areDescriptorsCategoryCompatible(s, foundryDesc)
      && areInvariantsCompatible(s, foundryDesc)
      && areOwnerContextsCompatible(s, foundryDesc),
    );
    if (nameHits.length === 0) continue;

    // Tier 2: Same-edition reprint (same concrete `2014` or `2024` edition)
    if (foundryDesc.rulesEdition === "2014" || foundryDesc.rulesEdition === "2024") {
      const sameEd = nameHits.filter(s => s.rulesEdition === foundryDesc.rulesEdition);
      if (sameEd.length > 0) {
        const chosenSameEd = selectUniqueSnapshotCandidate(sameEd, foundryDesc.rulesEdition, agreementKeyFn);
        if ("unique" in chosenSameEd) {
          return makeMatchHit("same-edition-reprint", chosenSameEd.unique);
        }
        accumulatedAmbiguous.push(...chosenSameEd.ambiguous);
        continue;
      }
    }

    if (allowTranslationAgreement) {
      const chosenAgreement = selectUniqueSnapshotCandidate(nameHits, foundryDesc.rulesEdition, agreementKeyFn);
      if ("unique" in chosenAgreement) {
        return makeMatchHit("visual-sibling", chosenAgreement.unique);
      }
      accumulatedAmbiguous.push(...chosenAgreement.ambiguous);
      continue;
    }

    if (foundryDesc.rulesEdition === "unknown") {
      unknownEditionCandidates.push(...nameHits);
    }
  }

  // Unambiguous single-entry claim across all candidate props when `foundryDesc.rulesEdition === "unknown"`
  if (
    accumulatedAmbiguous.length === 0
    && !allowTranslationAgreement
    && !requireConcreteEdition
    && foundryDesc.rulesEdition === "unknown"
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

  // Tier 3: Visual sibling (cross-edition `2014`<->`2024`, `unknown`-edition snapshot sibling, OR magic item -> base weapon/armor)
  if (allowVisualSibling) {
    if (foundryDesc.rulesEdition === "2014" || foundryDesc.rulesEdition === "2024") {
      const siblingEd = foundryDesc.rulesEdition === "2014" ? "2024" : "2014";
      for (const prop of foundryDesc.candidateEntityTypes) {
        const crossHits = (snapshotPool.byPropName.get(`${prop}|${foundryDesc.englishNameNorm}`) ?? []).filter(s =>
          s.rulesEdition === siblingEd
          && areDescriptorsCategoryCompatible(s, foundryDesc)
          && areOwnerContextsCompatible(s, foundryDesc)
          && (s.invariants.spellLevel === null
            || foundryDesc.invariants.spellLevel === null
            || s.invariants.spellLevel === foundryDesc.invariants.spellLevel),
        );
        if (crossHits.length > 0) {
          const chosenCross = selectUniqueSnapshotCandidate(crossHits, siblingEd, null);
          if ("unique" in chosenCross) {
            return makeMatchHit("visual-sibling", chosenCross.unique);
          }
          return { matched: false, reason: "ambiguous", candidates: chosenCross.ambiguous };
        }
      }
      if (!requireConcreteEdition) {
        for (const prop of foundryDesc.candidateEntityTypes) {
          const unknownHits = (snapshotPool.byPropName.get(`${prop}|${foundryDesc.englishNameNorm}`) ?? []).filter(s =>
            s.rulesEdition === "unknown"
            && areDescriptorsCategoryCompatible(s, foundryDesc)
            && areOwnerContextsCompatible(s, foundryDesc)
            && (s.invariants.spellLevel === null
              || foundryDesc.invariants.spellLevel === null
              || s.invariants.spellLevel === foundryDesc.invariants.spellLevel),
          );
          if (unknownHits.length > 0) {
            const chosenUnknownSib = selectUniqueSnapshotCandidate(unknownHits, "unknown", null);
            if ("unique" in chosenUnknownSib) {
              return makeMatchHit("visual-sibling", chosenUnknownSib.unique);
            }
            return { matched: false, reason: "ambiguous", candidates: chosenUnknownSib.ambiguous };
          }
        }
      }
    }

    if (
      !foundryDesc.isBaseEquipment
      && foundryDesc.baseItemNorm
      && (foundryDesc.categoryBucket === "weapon" || foundryDesc.categoryBucket === "armor")
    ) {
      const baseHits = snapshotPool.byBaseItem.get(`${foundryDesc.categoryBucket}|${foundryDesc.baseItemNorm}`) ?? [];
      if (baseHits.length > 0) {
        let narrowed = baseHits;
        if (foundryDesc.rulesEdition === "2014" || foundryDesc.rulesEdition === "2024") {
          const sameEd = baseHits.filter(b => b.rulesEdition === foundryDesc.rulesEdition);
          if (sameEd.length > 0) {
            narrowed = sameEd;
          } else {
            const siblingEd = foundryDesc.rulesEdition === "2014" ? "2024" : "2014";
            const crossEd = baseHits.filter(b => b.rulesEdition === siblingEd);
            if (crossEd.length > 0) narrowed = crossEd;
          }
        }
        const chosenBase = selectUniqueSnapshotCandidate(narrowed, foundryDesc.rulesEdition, null);
        if ("unique" in chosenBase) {
          return makeMatchHit("visual-sibling", chosenBase.unique);
        }
        return { matched: false, reason: "ambiguous", candidates: chosenBase.ambiguous };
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
    if (haveOverlappingSources(target.exactKeys, cand.exactKeys)) {
      return cand.item;
    }
  }

  // Pass 2: Usage-stripped match (`Fire Breath (Recharge 5-6)` <-> `Fire Breath` / `火焰吐息（充能 5–6）` <-> `火焰吐息`)
  for (const cand of indexedCandidates) {
    if (
      haveOverlappingSources(target.strippedKeys, cand.strippedKeys)
      || haveOverlappingSources(target.strippedKeys, cand.exactKeys)
      || haveOverlappingSources(target.exactKeys, cand.strippedKeys)
    ) {
      return cand.item;
    }
  }

  return null;
}
