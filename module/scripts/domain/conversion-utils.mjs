// @ts-check

import { fnv1a32 } from "./identity.mjs";
import { normalizeDamageTypeToken, wrapBareFunctionDice } from "./dnd5e/dnd5e-rules.mjs";

/** @typedef {import('../../../types/fiveetools.d.ts').RulesEdition} RulesEdition */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eActivity} Dnd5eActivity */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eActivityActivation} Dnd5eActivityActivation */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eDamagePart} Dnd5eDamagePart */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eDamageScaling} Dnd5eDamageScaling */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eSpellSource} Dnd5eSpellSource */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellDisplayNameMode} SpellDisplayNameMode */
/** @typedef {import('../../../types/snapshot.d.ts').SpellShardRecord} SpellShardRecord */

const BASE62_ALPHABET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

export const DEFAULT_SPELL_IMG = "systems/dnd5e/icons/svg/items/spell.svg";
export const DEFAULT_FEAT_IMG = "systems/dnd5e/icons/svg/items/feature.svg";
export const DEFAULT_WEAPON_IMG = "icons/skills/melee/strike-sword-slashing-red.webp";
export const DEFAULT_RANGED_IMG = "icons/weapons/bows/shortbow-recurve-leather.webp";
export const DEFAULT_MONSTER_IMG = "icons/svg/mystery-man.svg";
export const DEFAULT_EQUIPMENT_IMG = "systems/dnd5e/icons/svg/items/equipment.svg";
export const DEFAULT_CONSUMABLE_IMG = "systems/dnd5e/icons/svg/items/consumable.svg";
export const DEFAULT_CONTAINER_IMG = "systems/dnd5e/icons/svg/items/container.svg";
export const DEFAULT_TOOL_IMG = "systems/dnd5e/icons/svg/items/tool.svg";
export const DEFAULT_LOOT_IMG = "systems/dnd5e/icons/svg/items/loot.svg";
export const DEFAULT_CLASS_IMG = "systems/dnd5e/icons/svg/items/class.svg";
export const DEFAULT_SUBCLASS_IMG = "systems/dnd5e/icons/svg/items/subclass.svg";
export const DEFAULT_BACKGROUND_IMG = "systems/dnd5e/icons/svg/items/background.svg";
export const DEFAULT_RACE_IMG = "systems/dnd5e/icons/svg/items/race.svg";
export const DEFAULT_TABLE_IMG = "icons/svg/d20-grey.svg";
export const DEFAULT_JOURNAL_IMG = "icons/svg/book.svg";
export const DEFAULT_ACTION_IMG = "icons/svg/combat.svg";
export const DEFAULT_CONDITION_IMG = "icons/svg/aura.svg";

/** @type {Readonly<Record<string, number>>} */
export const ACTIVE_EFFECT_MODE_MAP = Object.freeze({
  CUSTOM: 0,
  MULTIPLY: 1,
  ADD: 2,
  DOWNGRADE: 3,
  UPGRADE: 4,
  OVERRIDE: 5,
});

export const ABILITY_KEYS = Object.freeze(["str", "dex", "con", "int", "wis", "cha"]);

/** @type {Readonly<Record<string, string>>} */
export const ABILITY_CODE_MAP = Object.freeze({
  str: "str",
  strength: "str",
  dex: "dex",
  dexterity: "dex",
  con: "con",
  constitution: "con",
  int: "int",
  intelligence: "int",
  wis: "wis",
  wisdom: "wis",
  cha: "cha",
  charisma: "cha",
});

export const STANDARD_DND5E_CONDITIONS = new Set([
  "blinded",
  "charmed",
  "deafened",
  "exhaustion",
  "frightened",
  "grappled",
  "incapacitated",
  "invisible",
  "paralyzed",
  "petrified",
  "poisoned",
  "prone",
  "restrained",
  "stunned",
  "unconscious",
]);

export const DAMAGE_TYPES = Object.freeze([
  "acid",
  "bludgeoning",
  "cold",
  "fire",
  "force",
  "lightning",
  "necrotic",
  "piercing",
  "poison",
  "psychic",
  "radiant",
  "slashing",
  "thunder",
]);

export const STANDARD_DAMAGE_SET = new Set(DAMAGE_TYPES);

/** @type {Readonly<Record<string, string>>} */
export const BOOK_LABEL_MAP = Object.freeze({
  PHB: "PHB 2014",
  XPHB: "PHB 2024",
  DMG: "DMG 2014",
  XDMG: "DMG 2024",
  MM: "MM 2014",
  XMM: "MM 2024",
});

/** @type {Readonly<Record<string, string>>} */
export const SPELL_SCHOOL_MAP = Object.freeze({
  A: "abj",
  C: "con",
  D: "div",
  E: "enc",
  V: "evo",
  I: "ill",
  N: "nec",
  T: "trs",
  abjuration: "abj",
  conjuration: "con",
  divination: "div",
  enchantment: "enc",
  evocation: "evo",
  illusion: "ill",
  necromancy: "nec",
  transmutation: "trs",
});

/** @type {Readonly<Record<string, string>>} */
export const TIME_UNIT_MAP = Object.freeze({
  action: "action",
  bonus: "bonus",
  "bonus action": "bonus",
  reaction: "reaction",
  minute: "minute",
  minutes: "minute",
  hour: "hour",
  hours: "hour",
  special: "special",
  "free action": "special",
  none: "special",
});

/** @type {Readonly<Record<string, string>>} */
export const SELF_AOE_TYPE_MAP = Object.freeze({
  cone: "cone",
  cube: "cube",
  line: "line",
  sphere: "sphere",
  radius: "radius",
  cylinder: "cylinder",
  emanation: "radius",
  hemisphere: "sphere",
});

/** @type {Readonly<Record<string, { unit: string, multiplier: number, factorSeconds: number }>>} */
export const TIMED_DURATION_MAP = Object.freeze({
  instant: { unit: "inst", multiplier: 0, factorSeconds: 0 },
  turn: { unit: "turn", multiplier: 1, factorSeconds: 6 },
  turns: { unit: "turn", multiplier: 1, factorSeconds: 6 },
  round: { unit: "round", multiplier: 1, factorSeconds: 6 },
  rounds: { unit: "round", multiplier: 1, factorSeconds: 6 },
  minute: { unit: "minute", multiplier: 1, factorSeconds: 60 },
  minutes: { unit: "minute", multiplier: 1, factorSeconds: 60 },
  hour: { unit: "hour", multiplier: 1, factorSeconds: 3600 },
  hours: { unit: "hour", multiplier: 1, factorSeconds: 3600 },
  day: { unit: "day", multiplier: 1, factorSeconds: 86400 },
  days: { unit: "day", multiplier: 1, factorSeconds: 86400 },
  week: { unit: "day", multiplier: 7, factorSeconds: 604800 },
  weeks: { unit: "day", multiplier: 7, factorSeconds: 604800 },
  month: { unit: "month", multiplier: 1, factorSeconds: 2592000 },
  months: { unit: "month", multiplier: 1, factorSeconds: 2592000 },
  year: { unit: "year", multiplier: 1, factorSeconds: 31536000 },
  years: { unit: "year", multiplier: 1, factorSeconds: 31536000 },
});

/** @type {Readonly<Record<string, { size: string, tokenDim: number }>>} */
export const SIZE_MAP = Object.freeze({
  T: { size: "tiny", tokenDim: 0.5 },
  S: { size: "sm", tokenDim: 1 },
  M: { size: "med", tokenDim: 1 },
  L: { size: "lg", tokenDim: 2 },
  H: { size: "huge", tokenDim: 3 },
  G: { size: "grg", tokenDim: 4 },
  tiny: { size: "tiny", tokenDim: 0.5 },
  small: { size: "sm", tokenDim: 1 },
  medium: { size: "med", tokenDim: 1 },
  large: { size: "lg", tokenDim: 2 },
  huge: { size: "huge", tokenDim: 3 },
  gargantuan: { size: "grg", tokenDim: 4 },
  sm: { size: "sm", tokenDim: 1 },
  med: { size: "med", tokenDim: 1 },
  lg: { size: "lg", tokenDim: 2 },
  grg: { size: "grg", tokenDim: 4 },
});

export const STANDARD_MONSTER_TYPES = new Set([
  "aberration",
  "beast",
  "celestial",
  "construct",
  "dragon",
  "elemental",
  "fey",
  "fiend",
  "giant",
  "humanoid",
  "monstrosity",
  "ooze",
  "plant",
  "undead",
]);

/** @type {Readonly<Record<string, { key: string, ability: string }>>} */
export const SKILL_MAP = Object.freeze({
  acrobatics: { key: "acr", ability: "dex" },
  "animal handling": { key: "ani", ability: "wis" },
  "animal-handling": { key: "ani", ability: "wis" },
  arcana: { key: "arc", ability: "int" },
  athletics: { key: "ath", ability: "str" },
  deception: { key: "dec", ability: "cha" },
  history: { key: "his", ability: "int" },
  insight: { key: "ins", ability: "wis" },
  intimidation: { key: "itm", ability: "cha" },
  investigation: { key: "inv", ability: "int" },
  medicine: { key: "med", ability: "wis" },
  nature: { key: "nat", ability: "int" },
  perception: { key: "prc", ability: "wis" },
  performance: { key: "prf", ability: "cha" },
  persuasion: { key: "per", ability: "cha" },
  religion: { key: "rel", ability: "int" },
  "sleight of hand": { key: "slt", ability: "dex" },
  "sleight-of-hand": { key: "slt", ability: "dex" },
  stealth: { key: "ste", ability: "dex" },
  survival: { key: "sur", ability: "wis" },
});

/** @type {Readonly<Record<string, string>>} */
export const LANGUAGE_MAP = Object.freeze({
  common: "common",
  draconic: "draconic",
  dwarvish: "dwarvish",
  elvish: "elvish",
  giant: "giant",
  gnomish: "gnomish",
  goblin: "goblin",
  halfling: "halfling",
  orc: "orc",
  abyssal: "abyssal",
  celestial: "celestial",
  "deep speech": "deep",
  infernal: "infernal",
  primordial: "primordial",
  aquan: "aquan",
  auran: "auran",
  ignan: "ignan",
  terran: "terran",
  sylvan: "sylvan",
  undercommon: "undercommon",
  druidic: "druidic",
  "thieves' cant": "cant",
  aarakocra: "aarakocra",
  gith: "gith",
  gnoll: "gnoll",
});

/** @type {Readonly<Record<string, { id: string, category: string, ability: string }>>} */
export const TOOL_INFO_MAP = Object.freeze({
  "alchemist's supplies": { id: "alchemist", category: "art", ability: "int" },
  "brewer's supplies": { id: "brewer", category: "art", ability: "int" },
  "calligrapher's supplies": { id: "calligrapher", category: "art", ability: "dex" },
  "carpenter's tools": { id: "carpenter", category: "art", ability: "str" },
  "cartographer's tools": { id: "cartographer", category: "art", ability: "wis" },
  "cobbler's tools": { id: "cobbler", category: "art", ability: "dex" },
  "cook's utensils": { id: "cook", category: "art", ability: "wis" },
  "glassblower's tools": { id: "glassblower", category: "art", ability: "int" },
  "jeweler's tools": { id: "jeweler", category: "art", ability: "int" },
  "leatherworker's tools": { id: "leatherworker", category: "art", ability: "dex" },
  "mason's tools": { id: "mason", category: "art", ability: "str" },
  "painter's supplies": { id: "painter", category: "art", ability: "wis" },
  "potter's tools": { id: "potter", category: "art", ability: "int" },
  "smith's tools": { id: "smith", category: "art", ability: "str" },
  "tinker's tools": { id: "tinker", category: "art", ability: "dex" },
  "weaver's tools": { id: "weaver", category: "art", ability: "dex" },
  "woodcarver's tools": { id: "woodcarver", category: "art", ability: "dex" },
  "disguise kit": { id: "disg", category: "", ability: "cha" },
  "forgery kit": { id: "forg", category: "", ability: "dex" },
  "herbalism kit": { id: "herb", category: "", ability: "int" },
  "navigator's tools": { id: "navg", category: "", ability: "wis" },
  "poisoner's kit": { id: "pois", category: "", ability: "int" },
  "thieves' tools": { id: "thief", category: "", ability: "dex" },
  "dice set": { id: "dice", category: "game", ability: "wis" },
  "dragonchess set": { id: "chess", category: "game", ability: "wis" },
  "playing card set": { id: "card", category: "game", ability: "wis" },
  "playing cards": { id: "card", category: "game", ability: "wis" },
  "three-dragon ante set": { id: "card", category: "game", ability: "wis" },
  bagpipes: { id: "bagpipes", category: "music", ability: "cha" },
  drum: { id: "drum", category: "music", ability: "cha" },
  dulcimer: { id: "dulcimer", category: "music", ability: "cha" },
  flute: { id: "flute", category: "music", ability: "cha" },
  horn: { id: "horn", category: "music", ability: "cha" },
  lute: { id: "lute", category: "music", ability: "cha" },
  lyre: { id: "lyre", category: "music", ability: "cha" },
  "pan flute": { id: "panflute", category: "music", ability: "cha" },
  shawm: { id: "shawm", category: "music", ability: "cha" },
  viol: { id: "viol", category: "music", ability: "cha" },
});

/**
 * Look up canonical `dnd5e` `5.3.x` tool metadata (`id`, `category`, `ability`) from a 5etools tool name.
 * @param {unknown} rawName
 * @returns {{ id: string, category: string, ability: string } | null}
 */
export function resolveToolInfo(rawName) {
  if (typeof rawName !== "string" || !rawName.trim()) return null;
  const cleaned = rawName
    .trim()
    .toLowerCase()
    .replace(/\{@item\s+([^|}]+)(?:\|[^}]*)?\}/g, "$1")
    .replace(/’/g, "'")
    .trim();
  const exact = TOOL_INFO_MAP[/** @type {keyof typeof TOOL_INFO_MAP} */ (cleaned)];
  if (exact) return exact;
  for (const [k, info] of Object.entries(TOOL_INFO_MAP)) {
    if (cleaned.includes(k)) return info;
  }
  return null;
}

/** @type {Readonly<Record<string, { en: string, zh: string }>>} */
export const ALIGNMENT_CODE_LABELS = Object.freeze({
  L: { en: "Lawful", zh: "守序" },
  N: { en: "Neutral", zh: "中立" },
  C: { en: "Chaotic", zh: "混乱" },
  G: { en: "Good", zh: "善良" },
  E: { en: "Evil", zh: "邪恶" },
  U: { en: "Unaligned", zh: "无阵营" },
  A: { en: "Any Alignment", zh: "任意阵营" },
});

const NUMBER_WORD_MAP = Object.freeze({
  zero: 0,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  twenty: 20,
});

const RESERVED_IDENTIFIERS = new Set(["none", "unknown", "undefined", "null", "spell", "item"]);
const FORBIDDEN_DOT_PATH_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const STRING_COERCE_OVERRIDE_PATHS = new Set([
  "range.value",
  "duration.value",
  "target.template.size",
  "target.template.width",
  "target.template.height",
  "target.template.count",
  "target.affects.count",
]);

const DAMAGE_TYPE_RE = new RegExp(`\\b(?<dmgType>${DAMAGE_TYPES.join("|")})\\b`, "ig");

/**
 * Derive a deterministic 16-character alphanumeric Foundry document ID from a seed.
 * Uses four salted FNV-1a 32-bit rounds folded cleanly into base62.
 * @param {string} seed
 * @returns {string}
 */
export function deterministicFoundryId(seed) {
  const h0 = BigInt(fnv1a32(`id:0|${seed}`));
  const h1 = BigInt(fnv1a32(`id:1|${seed}`));
  const h2 = BigInt(fnv1a32(`id:2|${seed}`));
  const h3 = BigInt(fnv1a32(`id:3|${seed}`));
  let n = (h0 << 96n) | (h1 << 64n) | (h2 << 32n) | h3;
  let out = "";
  for (let i = 0; i < 16; i += 1) {
    const idx = Number(n % 62n);
    out = BASE62_ALPHABET[idx] + out;
    n /= 62n;
  }
  return out;
}

/**
 * Serialize a JS value with deterministic object key ordering for stable hashing.
 * @param {unknown} value
 * @returns {string}
 */
function canonicalJson(value) {
  if (value === null || value === undefined) return "null";
  if (typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map(item => canonicalJson(item)).join(",")}]`;
  }
  const obj = /** @type {Record<string, unknown>} */ (value);
  const keys = Object.keys(obj).sort();
  /** @type {string[]} */
  const entries = [];
  for (const key of keys) {
    if (obj[key] === undefined) continue;
    entries.push(`${JSON.stringify(key)}:${canonicalJson(obj[key])}`);
  }
  return `{${entries.join(",")}}`;
}

/**
 * Compute a deterministic 32-char lowercase hex fingerprint over arbitrary structured data.
 * @param {unknown} value
 * @returns {string}
 */
export function computeConversionHash(value) {
  const serialized = canonicalJson(value);
  return [0, 1, 2, 3]
    .map(round => fnv1a32(`hash:${round}|${serialized}`).toString(16).padStart(8, "0"))
    .join("");
}

/**
 * Compute D&D 5e ability modifier for an integer score.
 * @param {number} score
 * @returns {number}
 */
export function abilityMod(score) {
  return Math.floor((score - 10) / 2);
}

/**
 * Compute NPC proficiency bonus from numeric CR (5e rules).
 * @param {number | null} cr
 * @returns {number}
 */
export function computeProficiencyBonus(cr) {
  if (typeof cr !== "number" || !Number.isFinite(cr) || cr <= 4) return 2;
  return Math.floor((cr - 1) / 4) + 2;
}

/**
 * Format signed bonus string (`"+3"`, `"-1"`, `"0"`).
 * @param {number} val
 * @returns {string}
 */
export function intToBonus(val) {
  return val >= 0 ? `+${val}` : String(val);
}

/**
 * Convert small English number words or digit strings into an integer, or `NaN`.
 * @param {unknown} raw
 * @returns {number}
 */
export function textToNumber(raw) {
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : NaN;
  if (typeof raw !== "string") return NaN;
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return NaN;
  if (/^[+-]?\d+(?:\.\d+)?$/.test(trimmed)) return Number(trimmed);
  if (Object.hasOwn(NUMBER_WORD_MAP, trimmed)) {
    return NUMBER_WORD_MAP[/** @type {keyof typeof NUMBER_WORD_MAP} */ (trimmed)];
  }
  return NaN;
}

/**
 * Recursively collect raw strings from 5etools entries trees (preserving `{@...}` tags).
 * @param {unknown} node
 * @returns {string[]}
 */
export function flattenEntryStrings(node) {
  /** @type {string[]} */
  const out = [];
  /** @param {unknown} cur */
  const walk = cur => {
    if (typeof cur === "string") {
      out.push(cur);
      return;
    }
    if (Array.isArray(cur)) {
      for (const child of cur) walk(child);
      return;
    }
    if (cur && typeof cur === "object") {
      const obj = /** @type {Record<string, unknown>} */ (cur);
      if (typeof obj.entry === "string") out.push(obj.entry);
      if (Array.isArray(obj.entries)) walk(obj.entries);
      if (Array.isArray(obj.items)) walk(obj.items);
      if (Array.isArray(obj.rows)) walk(obj.rows);
    }
  };
  walk(node);
  return out;
}

/**
 * Join all flattened strings in a 5etools entries tree with spaces.
 * @param {unknown} node
 * @returns {string}
 */
export function flattenEntryText(node) {
  return flattenEntryStrings(node).join(" ");
}

/**
 * Extract Foundry-recognized damage types from prose (Plutonium `UtilDamageTypes.getDamageTypes`).
 * Falls back to `["healing"]` for `"regain(s) ... hit point(s)"` when no damage types appear.
 * @param {unknown} str
 * @returns {string[]}
 */
export function getDamageTypesFromText(str) {
  if (typeof str !== "string" || !str.length) return [];
  /** @type {Set<string>} */
  const damageTypes = new Set();
  DAMAGE_TYPE_RE.lastIndex = 0;
  str.replace(DAMAGE_TYPE_RE, (...args) => {
    const groups = args[args.length - 1];
    if (groups && typeof groups.dmgType === "string") {
      damageTypes.add(groups.dmgType.toLowerCase());
    }
    return "";
  });

  if (!damageTypes.size && /regains?(?: [^.!?]+)? hit points?/i.test(str)) {
    damageTypes.add("healing");
  }

  return [...damageTypes];
}

/**
 * Normalize a damage scaling descriptor.
 * @param {Partial<Dnd5eDamageScaling> | null | undefined} [raw]
 * @returns {Dnd5eDamageScaling}
 */
export function normalizeScaling(raw) {
  const mode = raw?.mode === "whole" || raw?.mode === "half" ? raw.mode : "";
  const number = typeof raw?.number === "number" && Number.isFinite(raw.number) ? raw.number : null;
  const formula = typeof raw?.formula === "string"
    ? raw.formula
    : (typeof raw?.formula === "number" ? String(raw.formula) : "");
  return { mode, number, formula };
}

/**
 * Join inline bonus terms cleanly for `dnd5e` damage `bonus` field.
 * @param {string} inlineBonus
 * @param {string} extraBonus
 * @returns {string}
 */
export function combineBonuses(inlineBonus, extraBonus) {
  const cleanInline = inlineBonus.trim();
  const cleanExtra = extraBonus.trim();
  if (!cleanInline) return cleanExtra;
  if (!cleanExtra) return cleanInline;
  if (cleanExtra.startsWith("+") || cleanExtra.startsWith("-")) {
    return `${cleanInline} ${cleanExtra}`;
  }
  return `${cleanInline} + ${cleanExtra}`;
}

/**
 * Parse a dice formula string (`"8d6"`, `"1d4 + 1"`, `"1d8 + @mod"`, `"5"`, or complex expression)
 * into a native `dnd5e` `Dnd5eDamagePart`.
 * @param {string} formula
 * @param {string[]} [types]
 * @param {string} [extraBonus]
 * @param {Partial<Dnd5eDamageScaling> | null} [scaling]
 * @returns {Dnd5eDamagePart}
 */
export function parseDiceFormula(formula, types = [], extraBonus = "", scaling = null) {
  const trimmed = typeof formula === "string" ? wrapBareFunctionDice(formula.trim()) : "";
  const cleanTypes = Array.isArray(types)
    ? types.map(t => normalizeDamageTypeToken(t)).filter(Boolean)
    : [];
  const normScaling = normalizeScaling(scaling);

  const simpleMatch = /^(\d+)\s*[dD]\s*(\d+)(?:\s*([+-])\s*([^dD]+))?$/.exec(trimmed);
  if (simpleMatch && !/[()*/@]/.test(trimmed)) {
    const number = Number(simpleMatch[1]);
    const denomination = Number(simpleMatch[2]);
    let inlineBonus = "";
    if (simpleMatch[3] && simpleMatch[4]) {
      const rhs = simpleMatch[4].trim();
      inlineBonus = simpleMatch[3] === "-" ? `-${rhs}` : rhs;
    }
    return {
      number,
      denomination,
      bonus: combineBonuses(inlineBonus, extraBonus),
      types: cleanTypes,
      custom: { enabled: false, formula: "" },
      scaling: normScaling,
    };
  }

  // Handle single die term + `@mod`/`@prof`/`@spellLevel`/flat modifiers without falling back to `custom`
  const modDiceMatch = /^(\d+)\s*[dD]\s*(\d+)\s*([+-])\s*((?:@[a-zA-Z0-9_.]+|\d+)(?:\s*[+-]\s*(?:\d+|@[a-zA-Z0-9_.]+))*)$/.exec(trimmed);
  if (modDiceMatch && !/[()*/]/.test(trimmed)) {
    const number = Number(modDiceMatch[1]);
    const denomination = Number(modDiceMatch[2]);
    const rhs = modDiceMatch[4].trim();
    const inlineBonus = modDiceMatch[3] === "-" ? `-${rhs}` : rhs;
    return {
      number,
      denomination,
      bonus: combineBonuses(inlineBonus, extraBonus),
      types: cleanTypes,
      custom: { enabled: false, formula: "" },
      scaling: normScaling,
    };
  }

  if (/^\d+$/.test(trimmed)) {
    return {
      number: null,
      denomination: null,
      bonus: combineBonuses(trimmed, extraBonus),
      types: cleanTypes,
      custom: { enabled: false, formula: "" },
      scaling: normScaling,
    };
  }

  const combinedCustom = extraBonus.trim()
    ? (trimmed ? `${trimmed} + ${extraBonus.trim()}` : extraBonus.trim())
    : trimmed;

  return {
    number: null,
    denomination: null,
    bonus: "",
    types: cleanTypes,
    custom: { enabled: combinedCustom.length > 0, formula: combinedCustom },
    scaling: normScaling,
  };
}

/**
 * Normalize an incoming side-data `Dnd5eDamagePart` or `healing` block onto full `5.3.x` shape.
 * @param {Record<string, unknown>} raw
 * @returns {Dnd5eDamagePart}
 */
export function normalizeRawDamagePart(raw) {
  const customObj = raw.custom && typeof raw.custom === "object" && !Array.isArray(raw.custom)
    ? /** @type {Record<string, unknown>} */ (raw.custom)
    : null;
  const rawScaling = raw.scaling && typeof raw.scaling === "object" && !Array.isArray(raw.scaling)
    ? /** @type {Partial<Dnd5eDamageScaling>} */ (raw.scaling)
    : null;
  const types = Array.isArray(raw.types)
    ? raw.types.map(t => normalizeDamageTypeToken(t)).filter(Boolean)
    : [];
  const bonus = typeof raw.bonus === "string"
    ? wrapBareFunctionDice(raw.bonus)
    : (typeof raw.bonus === "number" ? String(raw.bonus) : "");

  return {
    number: typeof raw.number === "number" && Number.isFinite(raw.number) ? raw.number : null,
    denomination: typeof raw.denomination === "number" && Number.isFinite(raw.denomination) ? raw.denomination : null,
    bonus,
    types,
    custom: {
      enabled: Boolean(customObj?.enabled),
      formula: typeof customObj?.formula === "string" ? wrapBareFunctionDice(customObj.formula) : "",
    },
    scaling: normalizeScaling(rawScaling),
  };
}

/**
 * Format entity display name according to requested `nameMode`.
 * @param {{
 *   englishName?: string | null,
 *   chineseName?: string | null,
 *   nameMode?: SpellDisplayNameMode,
 * }} params
 * @returns {string}
 */
export function formatDisplayName({ englishName = null, chineseName = null, nameMode = "zh" }) {
  const en = typeof englishName === "string" ? englishName.trim() : "";
  const zh = typeof chineseName === "string" ? chineseName.trim() : "";

  if (nameMode === "en") {
    return en || zh;
  }
  if (nameMode === "bilingual") {
    if (zh && en && zh !== en) {
      return `${zh} ${en}`;
    }
    return zh || en;
  }
  return zh || en;
}

/** @param {string} slug @param {ReadonlySet<string> | null} [extraReserved] */
export function validAsciiIdentifier(slug, extraReserved = null) {
  return /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(slug)
    && !RESERVED_IDENTIFIERS.has(slug) && !extraReserved?.has(slug);
}

/**
 * Build a Truesight-compatible ASCII kebab-case `system.identifier` from an English entity name.
 * Returns `""` when no valid lowercase ASCII identifier can be derived.
 * @param {unknown} englishName
 * @param {ReadonlySet<string> | null} [extraReserved]
 * @returns {string}
 */
export function buildAsciiIdentifier(englishName, extraReserved = null) {
  if (typeof englishName !== "string") return "";
  const cleaned = englishName
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/['’]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

  return validAsciiIdentifier(cleaned, extraReserved) ? cleaned : "";
}

/**
 * Build `dnd5e` `system.source` object from canonical identity + page number.
 * Accepts either a `UniRecord` (`uni.meta.page`) or a metadata object (`{ page }`).
 * @param {Pick<SpellShardRecord["identity"], "library" | "rulesEdition" | "source">} identity
 * @param {{ meta?: { page?: number | null }, page?: number | null } | null | undefined} structuralEntity
 * @returns {Dnd5eSpellSource}
 */
export function convertSourceMeta(identity, structuralEntity) {
  const isOfficial = identity.library === "official";
  const rules = identity.rulesEdition === "2014" || identity.rulesEdition === "2024"
    ? identity.rulesEdition
    : "";
  const page = structuralEntity?.meta?.page ?? structuralEntity?.page;

  return {
    book: isOfficial ? (BOOK_LABEL_MAP[identity.source] ?? identity.source) : "",
    page: page != null ? String(page) : "",
    custom: isOfficial ? "" : identity.source,
    license: "",
    rules,
    revision: 1,
  };
}

/**
 * Expand dot-notation keys inside an object recursively (Plutonium `foundry.utils.expandObject` equivalent).
 * Protects against `__proto__`, `constructor`, and `prototype`.
 * @param {unknown} input
 * @param {string} [sourceLabel]
 * @returns {unknown}
 */
export function expandDotPathObject(input, sourceLabel = "override") {
  if (Array.isArray(input)) {
    return input.map(item => expandDotPathObject(item, sourceLabel));
  }
  if (!input || typeof input !== "object") {
    return input;
  }

  /** @type {Record<string, unknown>} */
  const out = {};
  for (const [rawKey, rawVal] of Object.entries(/** @type {Record<string, unknown>} */ (input))) {
    if (!rawKey) continue;
    const expandedVal = expandDotPathObject(rawVal, sourceLabel);
    if (!rawKey.includes(".")) {
      if (FORBIDDEN_DOT_PATH_KEYS.has(rawKey)) {
        throw new Error(`Unsafe ${sourceLabel} key "${rawKey}".`);
      }
      if (
        expandedVal && typeof expandedVal === "object" && !Array.isArray(expandedVal)
        && out[rawKey] && typeof out[rawKey] === "object" && !Array.isArray(out[rawKey])
      ) {
        out[rawKey] = {
          .../** @type {Record<string, unknown>} */ (out[rawKey]),
          .../** @type {Record<string, unknown>} */ (expandedVal),
        };
      } else {
        out[rawKey] = expandedVal;
      }
      continue;
    }

    const segments = rawKey.split(".");
    if (segments.some(seg => !seg || FORBIDDEN_DOT_PATH_KEYS.has(seg))) {
      throw new Error(`Unsafe ${sourceLabel} path "${rawKey}".`);
    }
    /** @type {Record<string, unknown>} */
    let cursor = out;
    for (let i = 0; i < segments.length - 1; i += 1) {
      const seg = segments[i];
      const existing = cursor[seg];
      if (!existing || typeof existing !== "object" || Array.isArray(existing)) {
        cursor[seg] = {};
      }
      cursor = /** @type {Record<string, unknown>} */ (cursor[seg]);
    }
    const leaf = segments[segments.length - 1];
    if (
      expandedVal && typeof expandedVal === "object" && !Array.isArray(expandedVal)
      && cursor[leaf] && typeof cursor[leaf] === "object" && !Array.isArray(cursor[leaf])
    ) {
      cursor[leaf] = {
        .../** @type {Record<string, unknown>} */ (cursor[leaf]),
        .../** @type {Record<string, unknown>} */ (expandedVal),
      };
    } else {
      cursor[leaf] = expandedVal;
    }
  }
  return out;
}

/**
 * Recursively merge expanded `sideData.system` overrides onto `rootObj`, handling string coercions.
 * Also supports flat dot-path keys directly on `overrides`.
 * @param {object} rootObj
 * @param {Record<string, unknown>} overrides
 */
export function applySystemDotOverrides(rootObj, overrides) {
  /** @param {Record<string, unknown>} target @param {Record<string, unknown>} src @param {string} prefix */
  const assignRecursive = (target, src, prefix) => {
    for (const [key, rawValue] of Object.entries(src)) {
      if (!key || FORBIDDEN_DOT_PATH_KEYS.has(key)) {
        throw new Error(`Unsafe sideData.system override path "${prefix ? `${prefix}.${key}` : key}".`);
      }
      if (key.includes(".")) {
        const segments = key.split(".");
        if (segments.some(seg => !seg || FORBIDDEN_DOT_PATH_KEYS.has(seg))) {
          throw new Error(`Unsafe sideData.system override path "${key}".`);
        }
        /** @type {Record<string, unknown>} */
        let cursor = target;
        for (let i = 0; i < segments.length - 1; i += 1) {
          const seg = segments[i];
          const existing = cursor[seg];
          if (!existing || typeof existing !== "object" || Array.isArray(existing)) {
            cursor[seg] = {};
          }
          cursor = /** @type {Record<string, unknown>} */ (cursor[seg]);
        }
        const leaf = segments[segments.length - 1];
        const fullPath = prefix ? `${prefix}.${key}` : key;
        const coercedValue = STRING_COERCE_OVERRIDE_PATHS.has(fullPath) && typeof rawValue === "number"
          ? String(rawValue)
          : structuredClone(rawValue);
        cursor[leaf] = coercedValue;
        if (fullPath === "target.template.type" && coercedValue === "") {
          cursor.size = "";
          cursor.width = "";
          cursor.height = "";
          cursor.count = "";
        }
        continue;
      }

      const fullPath = prefix ? `${prefix}.${key}` : key;
      if (
        rawValue && typeof rawValue === "object" && !Array.isArray(rawValue)
        && target[key] && typeof target[key] === "object" && !Array.isArray(target[key])
      ) {
        assignRecursive(
          /** @type {Record<string, unknown>} */ (target[key]),
          /** @type {Record<string, unknown>} */ (rawValue),
          fullPath,
        );
      } else {
        const coercedValue = STRING_COERCE_OVERRIDE_PATHS.has(fullPath) && typeof rawValue === "number"
          ? String(rawValue)
          : structuredClone(rawValue);
        target[key] = coercedValue;
        if (fullPath === "target.template.type" && coercedValue === "") {
          target.size = "";
          target.width = "";
          target.height = "";
          target.count = "";
        }
      }
    }
  };

  assignRecursive(/** @type {Record<string, unknown>} */ (rootObj), overrides, "");
}

/**
 * Build a complete base `Dnd5eActivity` shell with valid `5.3.x` defaults.
 * @param {{
 *   id: string,
 *   type: string,
 *   sort: number,
 *   name?: string,
 *   img?: string,
 *   activation?: Partial<Dnd5eActivityActivation>,
 *   spellSlot?: boolean,
 *   uses?: { spent?: number, max?: string, recovery?: import('../../../types/foundry-dnd5e.d.ts').Dnd5eUsesRecoveryRule[] },
 *   range?: { value?: string, units?: string, special?: string, override?: boolean },
 *   duration?: { value?: string, units?: string, special?: string, concentration?: boolean, override?: boolean },
 *   target?: Record<string, unknown>,
 * }} base
 * @returns {Dnd5eActivity}
 */
export function createBaseActivity(base) {
  const targetObj = base.target ?? {};
  const rawTemplate = targetObj.template && typeof targetObj.template === "object"
    ? /** @type {Record<string, unknown>} */ (targetObj.template)
    : {};
  const rawAffects = targetObj.affects && typeof targetObj.affects === "object"
    ? /** @type {Record<string, unknown>} */ (targetObj.affects)
    : {};

  return {
    _id: base.id,
    type: base.type,
    sort: base.sort,
    name: base.name ?? "",
    img: base.img ?? "",
    activation: {
      type: base.activation?.type ?? "action",
      value: base.activation?.value ?? null,
      condition: base.activation?.condition ?? "",
      override: base.activation?.override ?? false,
    },
    consumption: {
      scaling: { allowed: false, max: "" },
      spellSlot: base.spellSlot ?? true,
      targets: [],
    },
    description: { chatFlavor: "" },
    duration: {
      units: base.duration?.units ?? "inst",
      concentration: base.duration?.concentration ?? false,
      override: base.duration?.override ?? false,
      ...(base.duration?.value !== undefined ? { value: base.duration.value } : {}),
      ...(base.duration?.special !== undefined ? { special: base.duration.special } : {}),
    },
    effects: [],
    range: {
      override: base.range?.override ?? false,
      ...(base.range?.value !== undefined ? { value: base.range.value } : {}),
      ...(base.range?.units !== undefined ? { units: base.range.units } : {}),
      ...(base.range?.special !== undefined ? { special: base.range.special } : {}),
    },
    target: {
      template: {
        contiguous: Boolean(rawTemplate.contiguous),
        units: typeof rawTemplate.units === "string" ? rawTemplate.units : "ft",
        ...(typeof rawTemplate.type === "string" && rawTemplate.type ? { type: rawTemplate.type } : {}),
        ...(typeof rawTemplate.size === "string" && rawTemplate.size ? { size: rawTemplate.size } : {}),
        ...(typeof rawTemplate.width === "string" && rawTemplate.width ? { width: rawTemplate.width } : {}),
        ...(typeof rawTemplate.height === "string" && rawTemplate.height ? { height: rawTemplate.height } : {}),
        ...(typeof rawTemplate.count === "string" && rawTemplate.count ? { count: rawTemplate.count } : {}),
      },
      affects: {
        choice: Boolean(rawAffects.choice),
        ...(typeof rawAffects.type === "string" && rawAffects.type ? { type: rawAffects.type } : {}),
        ...(typeof rawAffects.count === "string" && rawAffects.count ? { count: rawAffects.count } : {}),
        ...(typeof rawAffects.special === "string" && rawAffects.special ? { special: rawAffects.special } : {}),
      },
      override: typeof targetObj.override === "boolean" ? targetObj.override : false,
      prompt: typeof targetObj.prompt === "boolean" ? targetObj.prompt : true,
    },
    uses: {
      spent: base.uses?.spent ?? 0,
      max: base.uses?.max ?? "",
      recovery: Array.isArray(base.uses?.recovery) ? structuredClone(base.uses.recovery) : [],
    },
  };
}
