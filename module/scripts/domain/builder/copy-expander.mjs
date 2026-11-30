// @ts-check

import { normalizeKeyPart } from "../identity.mjs";

/** @typedef {import('../../../../types/fiveetools.d.ts').LibraryKind} LibraryKind */
/** @typedef {import('../../../../types/fiveetools.d.ts').LoadedMonsterRecord} LoadedMonsterRecord */
/** @typedef {import('../../../../types/fiveetools.d.ts').Raw5etoolsMonster} Raw5etoolsMonster */
/** @typedef {import('../../../../types/fiveetools.d.ts').Raw5etoolsMonsterTemplate} Raw5etoolsMonsterTemplate */
/** @typedef {import('../../../../types/snapshot.d.ts').PairingAuditRow} PairingAuditRow */

const COPY_ENTRY_PROPS = [
  "entries",
  "additionalEntries",
  "entriesHigherLevel",
  "action",
  "bonus",
  "reaction",
  "trait",
  "legendary",
  "mythic",
  "variant",
  "spellcasting",
  "actionHeader",
  "bonusHeader",
  "reactionHeader",
  "legendaryHeader",
  "mythicHeader",
];

const MERGE_REQUIRES_PRESERVE_BASE = new Set([
  "page",
  "otherSources",
  "referenceSources",
  "srd",
  "srd52",
  "basicRules",
  "basicRules2024",
  "reprintedAs",
  "hasFluff",
  "hasFluffImages",
  "hasToken",
  "tokenCredit",
  "tokenCustom",
  "foundryTokenScale",
  "altArt",
  "_versions",
  "variant",
  "soundClip",
  "dragonCastingColor",
  "dragonAge",
  "isNamedCreature",
  "isNpc",
  "legendaryGroup",
  "environment",
  "familiar",
]);

/** @type {Readonly<Record<string, ReadonlySet<string>>>} */
const MERGE_REQUIRES_PRESERVE_BY_PROP = Object.freeze({
  item: new Set(["lootTables", "tier"]),
});

/** @type {Readonly<Record<string, { en: string, zh: string }>>} */
const VARIANT_DMG_TYPE_LABELS = Object.freeze({
  A: { en: "acid", zh: "强酸" },
  B: { en: "bludgeoning", zh: "钝击" },
  C: { en: "cold", zh: "寒冷" },
  F: { en: "fire", zh: "火焰" },
  O: { en: "force", zh: "力场" },
  L: { en: "lightning", zh: "闪电" },
  N: { en: "necrotic", zh: "死灵" },
  P: { en: "piercing", zh: "穿刺" },
  I: { en: "poison", zh: "毒素" },
  Y: { en: "psychic", zh: "心灵" },
  R: { en: "radiant", zh: "光耀" },
  S: { en: "slashing", zh: "挥砍" },
  T: { en: "thunder", zh: "雷鸣" },
});

const PROPS_VULN_RES_IMMUNE = /** @type {const} */ (["vulnerable", "resist", "immune"]);
const PROPERTY_MOD_ORDER = ["r", "f", "c", "v", "x", "l", "t", "u", "a"];

const SIZE_ORDER = ["F", "D", "T", "S", "M", "L", "H", "G", "C"];
const SIZE_TO_MULT = { L: 2, H: 3, G: 4 };
const PROPS_TAIL = ["_", "*"];
const SPELLCASTING_LIST_PROPS = ["constant", "will", "ritual"];
const SPELLCASTING_FREQ_PROPS = [
  "recharge",
  "legendary",
  "charges",
  "rest",
  "restLong",
  "daily",
  "weekly",
  "monthly",
  "yearly",
];

/** @type {Readonly<Record<string, "str" | "dex" | "con" | "int" | "wis" | "cha">>} */
const SKILL_ABILITY_MAP = Object.freeze({
  acrobatics: "dex",
  "animal handling": "wis",
  arcana: "int",
  athletics: "str",
  deception: "cha",
  history: "int",
  insight: "wis",
  intimidation: "cha",
  investigation: "int",
  medicine: "wis",
  nature: "int",
  perception: "wis",
  performance: "cha",
  persuasion: "cha",
  religion: "int",
  "sleight of hand": "dex",
  stealth: "dex",
  survival: "wis",
});

const ABILITY_KEYS = /** @type {const} */ (["str", "dex", "con", "int", "wis", "cha"]);

/**
 * Safely evaluate simple arithmetic expressions (`+`, `-`, `*`, `/`, parens, unary `+/-`) without `eval`.
 * @param {string} rawExpr
 * @returns {number | null}
 */
export function safeEvalMath(rawExpr) {
  if (typeof rawExpr !== "string") return null;
  const tokens = rawExpr.match(/\d+(?:\.\d+)?|\.\d+|[()+\-*/]/g);
  if (!tokens) return null;
  const stripped = rawExpr.replace(/\s+/g, "");
  if (tokens.join("") !== stripped) return null;

  let pos = 0;
  const peek = () => tokens[pos] ?? null;
  const consume = () => tokens[pos++];

  /** @returns {number} */
  function parseExpr() {
    let left = parseTerm();
    while (peek() === "+" || peek() === "-") {
      const op = consume();
      const right = parseTerm();
      left = op === "+" ? left + right : left - right;
    }
    return left;
  }

  /** @returns {number} */
  function parseTerm() {
    let left = parseUnary();
    while (peek() === "*" || peek() === "/") {
      const op = consume();
      const right = parseUnary();
      left = op === "*" ? left * right : left / right;
    }
    return left;
  }

  /** @returns {number} */
  function parseUnary() {
    if (peek() === "-") {
      consume();
      return -parseUnary();
    }
    if (peek() === "+") {
      consume();
      return parseUnary();
    }
    return parsePrimary();
  }

  /** @returns {number} */
  function parsePrimary() {
    const tok = peek();
    if (tok === "(") {
      consume();
      const val = parseExpr();
      if (consume() !== ")") throw new Error("Mismatched parenthesis");
      return val;
    }
    if (tok !== null && /^(?:\d+(?:\.\d+)?|\.\d+)$/.test(tok)) {
      consume();
      return Number(tok);
    }
    throw new Error(`Unexpected token "${tok}"`);
  }

  try {
    const result = parseExpr();
    if (pos !== tokens.length || !Number.isFinite(result)) return null;
    return result;
  } catch {
    return null;
  }
}

/**
 * Deep equality helper matching Plutonium `CollectionUtil.deepEquals` for array deduplication.
 * @param {unknown} a
 * @param {unknown} b
 * @returns {boolean}
 */
function deepEquals(a, b) {
  if (Object.is(a, b)) return true;
  if (a === null || b === null || typeof a !== typeof b) return false;
  if (typeof a !== "object") return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) {
      if (!deepEquals(a[i], b[i])) return false;
    }
    return true;
  }
  const objA = /** @type {Record<string, unknown>} */ (a);
  const objB = /** @type {Record<string, unknown>} */ (b);
  const keysA = Object.keys(objA);
  const keysB = Object.keys(objB);
  if (keysA.length !== keysB.length) return false;
  for (const key of keysA) {
    if (!Object.hasOwn(objB, key) || !deepEquals(objA[key], objB[key])) return false;
  }
  return true;
}

/**
 * Compute ability modifier (`floor((score - 10) / 2)`), defaulting missing scores to `10` (`0`).
 * @param {unknown} rawScore
 * @returns {number}
 */
function abilityModNumber(rawScore) {
  const num = Number(rawScore);
  if (!Number.isFinite(num)) return 0;
  return Math.floor((num - 10) / 2);
}

/**
 * Compute CR-derived proficiency bonus (`Parser.crToPb` equivalent).
 * @param {unknown} rawCr
 * @returns {number}
 */
function crToPb(rawCr) {
  let val = rawCr;
  if (val && typeof val === "object" && !Array.isArray(val)) {
    val = /** @type {Record<string, unknown>} */ (val).cr;
  }
  let cr = NaN;
  if (typeof val === "number") cr = val;
  else if (typeof val === "string") {
    const trimmed = val.trim();
    const frac = /^(\d+)\s*\/\s*(\d+)$/.exec(trimmed);
    cr = frac ? Number(frac[1]) / Number(frac[2]) : Number(trimmed);
  }
  if (!Number.isFinite(cr) || cr < 1) return 2;
  return Math.max(2, Math.floor((cr - 1) / 4) + 2);
}

/**
 * Estimate 5etools XP from CR for `scalarMultXp`.
 * @param {unknown} rawCr
 * @returns {number}
 */
function crToXpApprox(rawCr) {
  let val = rawCr;
  if (val && typeof val === "object" && !Array.isArray(val)) {
    const obj = /** @type {Record<string, unknown>} */ (val);
    if (typeof obj.xp === "number") return obj.xp;
    val = obj.cr;
  }
  /** @type {Record<string, number>} */
  const table = {
    "0": 10, "1/8": 25, "1/4": 50, "1/2": 100,
    "1": 200, "2": 450, "3": 700, "4": 1100, "5": 1800,
    "6": 2300, "7": 2900, "8": 3900, "9": 5000, "10": 5900,
    "11": 7200, "12": 8400, "13": 10000, "14": 11500, "15": 13000,
    "16": 15000, "17": 18000, "18": 20000, "19": 22000, "20": 25000,
    "21": 33000, "22": 41000, "23": 50000, "24": 62000, "25": 75000,
    "26": 90000, "27": 105000, "28": 120000, "29": 135000, "30": 155000,
  };
  return table[String(val ?? "").trim()] ?? 0;
}

/**
 * Port of `Renderer.monster.getShortName` for resolving `<$short_name$>` and `<$title_short_name$>`.
 * @param {Record<string, unknown>} mon
 * @param {boolean} [isTitleCase]
 * @returns {string}
 */
function getMonsterShortName(mon, isTitleCase = false) {
  const name = typeof mon.name === "string" ? mon.name : "";
  const shortName = mon.shortName;
  const prefix = mon.isNamedCreature ? "" : (isTitleCase ? "The " : "the ");
  if (shortName === true) return `${prefix}${name}`;
  if (typeof shortName === "string" && shortName) {
    const formatted = !prefix && isTitleCase
      ? shortName.charAt(0).toUpperCase() + shortName.slice(1)
      : shortName.toLowerCase();
    return `${prefix}${formatted}`;
  }
  const base = name.split(",")[0]
    .replace(/(?:adult|ancient|young) \w+ (dragon|dracolich)/gi, "$1");
  const out = mon.isNamedCreature ? base.split(" ")[0] : base.toLowerCase();
  return `${prefix}${out}`;
}

/**
 * Walk every nested value in an arbitrary JSON tree and transform strings.
 * @param {unknown} value
 * @param {(s: string) => string} fn
 * @returns {unknown}
 */
function walkStrings(value, fn) {
  if (typeof value === "string") return fn(value);
  if (Array.isArray(value)) return value.map(item => walkStrings(item, fn));
  if (value && typeof value === "object") {
    const obj = /** @type {Record<string, unknown>} */ (value);
    /** @type {Record<string, unknown>} */
    const out = {};
    for (const [k, v] of Object.entries(obj)) {
      out[k] = walkStrings(v, fn);
    }
    return out;
  }
  return value;
}

/**
 * Port of `DataUtil.generic.variableResolver.resolve` (`Bundle.js` lines 10825–10991).
 * Resolves `<$name$>`, `<$short_name$>`, `<$title_short_name$>`, `<$dc__ab$>`, `<$spell_dc__ab$>`,
 * `<$to_hit__ab$>`, `<$damage_mod__ab$>`, `<$damage_avg__expr$>`, `<$size_mult__expr$>`.
 * @param {unknown} obj
 * @param {Record<string, unknown>} ent
 * @returns {unknown}
 */
function resolveCopyVariables(obj, ent) {
  const sizeCode = Array.isArray(ent.size) && typeof ent.size[0] === "string"
    ? ent.size[0].trim().toUpperCase()
    : "M";
  const sizeMult = SIZE_TO_MULT[/** @type {keyof typeof SIZE_TO_MULT} */ (sizeCode)] ?? 1;

  return walkStrings(obj, str => str.replace(/<\$([^$]+)\$>/g, (full, variable) => {
    const parts = variable.split("__");
    const mode = parts[0];
    const detail = parts.slice(1).join("__");

    switch (mode) {
      case "name":
        return typeof ent.name === "string" ? ent.name : full;
      case "short_name":
        return getMonsterShortName(ent, false);
      case "title_short_name":
        return getMonsterShortName(ent, true);
      case "dc":
      case "spell_dc": {
        const mod = abilityModNumber(ent[detail]);
        return String(8 + mod + crToPb(ent.cr));
      }
      case "to_hit": {
        const total = crToPb(ent.cr) + abilityModNumber(ent[detail]);
        return total >= 0 ? `+${total}` : String(total);
      }
      case "damage_mod": {
        const total = abilityModNumber(ent[detail]);
        return total === 0 ? "" : total > 0 ? ` + ${total}` : ` - ${Math.abs(total)}`;
      }
      case "damage_avg": {
        const replaced = detail
          .replace(/\b(str|dex|con|int|wis|cha)\b/gi, /** @param {string} ab */ ab => String(abilityModNumber(ent[ab.toLowerCase()])))
          .replace(/\bsize_mult\b/g, String(sizeMult));
        const evaluated = safeEvalMath(replaced);
        return evaluated === null ? full : String(Math.floor(evaluated));
      }
      case "size_mult": {
        if (!detail) return String(sizeMult);
        const evaluated = safeEvalMath(`${sizeMult} * (${detail})`);
        return evaluated === null ? full : String(Math.floor(evaluated));
      }
      default:
        return full;
    }
  }));
}

/**
 * Port of `Renderer.splitByTags` + tag-respecting regex replacement (`Bundle.js` line 10167).
 * @param {string} str
 * @param {RegExp} re
 * @param {string} withStr
 * @param {boolean} isTagInsensitive
 * @returns {string}
 */
function replaceOutsideOrInsideTags(str, re, withStr, isTagInsensitive) {
  if (isTagInsensitive) {
    return str.replace(re, withStr);
  }
  let out = "";
  let cursor = 0;
  while (cursor < str.length) {
    const tagStart = str.indexOf("{@", cursor);
    if (tagStart === -1) {
      out += str.slice(cursor).replace(re, withStr);
      break;
    }
    if (tagStart > cursor) {
      out += str.slice(cursor, tagStart).replace(re, withStr);
    }
    let depth = 0;
    let closeIdx = -1;
    for (let i = tagStart; i < str.length; i += 1) {
      if (str[i] === "{") depth += 1;
      else if (str[i] === "}") {
        depth -= 1;
        if (depth === 0) {
          closeIdx = i;
          break;
        }
      }
    }
    if (closeIdx === -1) {
      out += str.slice(tagStart);
      break;
    }
    out += str.slice(tagStart, closeIdx + 1);
    cursor = closeIdx + 1;
  }
  return out;
}

/**
 * Build lookup key `(norm(source), norm(name))`.
 * @param {string} source
 * @param {string} name
 * @returns {string}
 */
function pairKey(source, name) {
  return `${normalizeKeyPart(source)}|${normalizeKeyPart(name)}`;
}

/**
 * Read a nested value by path array safely.
 * @param {Record<string, unknown>} root
 * @param {readonly string[]} pathParts
 * @returns {unknown}
 */
function getAtPath(root, pathParts) {
  /** @type {unknown} */
  let cur = root;
  for (const part of pathParts) {
    if (!cur || typeof cur !== "object") return undefined;
    cur = /** @type {Record<string, unknown>} */ (cur)[part];
  }
  return cur;
}

/**
 * Set a nested value by path array safely, blocking prototype pollution keys.
 * @param {Record<string, unknown>} root
 * @param {readonly string[]} pathParts
 * @param {unknown} value
 */
function setAtPath(root, pathParts, value) {
  if (pathParts.length === 0) return;
  let cur = root;
  for (let i = 0; i < pathParts.length - 1; i += 1) {
    const seg = pathParts[i];
    if (seg === "__proto__" || seg === "constructor" || seg === "prototype") return;
    if (!cur[seg] || typeof cur[seg] !== "object") {
      cur[seg] = {};
    }
    cur = /** @type {Record<string, unknown>} */ (cur[seg]);
  }
  const leaf = pathParts[pathParts.length - 1];
  if (leaf === "__proto__" || leaf === "constructor" || leaf === "prototype") return;
  cur[leaf] = value;
}

/**
 * Delete a nested property by path array safely.
 * @param {Record<string, unknown>} root
 * @param {readonly string[]} pathParts
 */
function deleteAtPath(root, pathParts) {
  if (pathParts.length === 0) return;
  const parent = pathParts.length === 1 ? root : getAtPath(root, pathParts.slice(0, -1));
  if (parent && typeof parent === "object") {
    delete /** @type {Record<string, unknown>} */ (parent)[pathParts[pathParts.length - 1]];
  }
}

/**
 * Normalize `{ prop: val | val[] }` onto array form in-place (`_normaliseMods`).
 * @param {Record<string, unknown>} holder
 */
function normaliseMods(holder) {
  const mod = holder._mod;
  if (!mod || typeof mod !== "object" || Array.isArray(mod)) return;
  const modRec = /** @type {Record<string, unknown>} */ (mod);
  for (const [k, v] of Object.entries(modRec)) {
    if (!Array.isArray(v)) {
      modRec[k] = [v];
    }
  }
}

/**
 * Ensure `obj[prop]` is an array (wrapping single values without mutating caller objects unreasonably).
 * @param {unknown} rawVal
 * @returns {unknown[]}
 */
function ensureArray(rawVal) {
  if (Array.isArray(rawVal)) return rawVal;
  if (rawVal === undefined) return [];
  return [rawVal];
}

/**
 * Match a named array element by exact `name`, `ENG_name`, or normalized name fallback.
 * @param {unknown} item
 * @param {string} targetName
 * @returns {boolean}
 */
function itemMatchesExactOrNormName(item, targetName) {
  if (typeof item === "string") {
    return item === targetName || normalizeKeyPart(item) === normalizeKeyPart(targetName);
  }
  if (item && typeof item === "object") {
    const obj = /** @type {Record<string, unknown>} */ (item);
    return obj.name === targetName
      || obj.ENG_name === targetName
      || normalizeKeyPart(obj.name) === normalizeKeyPart(targetName)
      || normalizeKeyPart(obj.ENG_name) === normalizeKeyPart(targetName);
  }
  return false;
}

/**
 * Execute one `_mod` operation entry onto `copyTo` following Plutonium `copyApplier` (`Bundle.js` lines 10179–10691).
 * @param {Record<string, unknown>} copyTo
 * @param {readonly string[] | null} propPath
 * @param {unknown} modInfo
 */
function applySingleMod(copyTo, propPath, modInfo) {
  if (typeof modInfo === "string") {
    if (modInfo === "remove" && propPath) {
      deleteAtPath(copyTo, propPath);
    }
    return;
  }
  if (!modInfo || typeof modInfo !== "object" || Array.isArray(modInfo)) return;

  const op = /** @type {Record<string, unknown>} */ (modInfo);
  const mode = typeof op.mode === "string" ? op.mode : "";

  switch (mode) {
    case "appendStr": {
      if (!propPath) break;
      const existing = getAtPath(copyTo, propPath);
      const strVal = typeof op.str === "string" ? op.str : "";
      const joiner = typeof op.joiner === "string" ? op.joiner : "";
      setAtPath(copyTo, propPath, existing ? `${existing}${joiner}${strVal}` : strVal);
      break;
    }
    case "replaceName": {
      if (!propPath) break;
      const ents = getAtPath(copyTo, propPath);
      if (!Array.isArray(ents)) break;
      const replacePattern = typeof op.replace === "string" ? op.replace : "";
      if (!replacePattern) break;
      const flags = `g${typeof op.flags === "string" ? op.flags : ""}`;
      const re = new RegExp(replacePattern, flags);
      const withStr = typeof op.with === "string" ? op.with : "";
      const isTagInsensitive = Boolean(op.tagInsensitive);
      for (const ent of ents) {
        if (ent && typeof ent === "object" && typeof (/** @type {Record<string, unknown>} */ (ent)).name === "string") {
          const rec = /** @type {Record<string, unknown>} */ (ent);
          rec.name = replaceOutsideOrInsideTags(String(rec.name), re, withStr, isTagInsensitive);
        }
      }
      break;
    }
    case "replaceTxt": {
      if (!propPath) break;
      const ents = getAtPath(copyTo, propPath);
      if (!Array.isArray(ents)) break;
      const replacePattern = typeof op.replace === "string" ? op.replace : "";
      if (!replacePattern) break;
      const flags = `g${typeof op.flags === "string" ? op.flags : ""}`;
      const re = new RegExp(replacePattern, flags);
      const withStr = typeof op.with === "string" ? op.with : "";
      const isTagInsensitive = Boolean(op.tagInsensitive);
      const targetProps = Array.isArray(op.props) ? op.props : [null, "entries", "headerEntries", "footerEntries"];
      if (!targetProps.length) break;

      if (targetProps.includes(null)) {
        setAtPath(
          copyTo,
          propPath,
          ents.map(it => (typeof it === "string" ? replaceOutsideOrInsideTags(it, re, withStr, isTagInsensitive) : it)),
        );
      }
      const nextEnts = getAtPath(copyTo, propPath);
      if (!Array.isArray(nextEnts)) break;
      for (const ent of nextEnts) {
        if (!ent || typeof ent !== "object") continue;
        const rec = /** @type {Record<string, unknown>} */ (ent);
        for (const p of targetProps) {
          if (p == null || typeof p !== "string") continue;
          if (rec[p] !== undefined) {
            rec[p] = walkStrings(rec[p], s => replaceOutsideOrInsideTags(s, re, withStr, isTagInsensitive));
          }
        }
      }
      break;
    }
    case "prependArr": {
      if (!propPath) break;
      const items = structuredClone(ensureArray(op.items));
      const existing = getAtPath(copyTo, propPath);
      setAtPath(copyTo, propPath, Array.isArray(existing) ? [...items, ...existing] : items);
      break;
    }
    case "appendArr": {
      if (!propPath) break;
      const items = structuredClone(ensureArray(op.items));
      const existing = getAtPath(copyTo, propPath);
      setAtPath(copyTo, propPath, Array.isArray(existing) ? [...existing, ...items] : items);
      break;
    }
    case "appendIfNotExistsArr": {
      if (!propPath) break;
      const items = structuredClone(ensureArray(op.items));
      const existing = getAtPath(copyTo, propPath);
      if (!Array.isArray(existing)) {
        setAtPath(copyTo, propPath, items);
      } else {
        setAtPath(
          copyTo,
          propPath,
          existing.concat(items.filter(it => !existing.some(x => deepEquals(it, x)))),
        );
      }
      break;
    }
    case "replaceArr":
    case "replaceOrAppendArr": {
      if (!propPath) break;
      const items = structuredClone(ensureArray(op.items));
      const existing = getAtPath(copyTo, propPath);
      if (!Array.isArray(existing)) {
        if (mode === "replaceOrAppendArr") {
          setAtPath(copyTo, propPath, items);
        }
        break;
      }
      let ixOld = -1;
      if (op.replace && typeof op.replace === "object" && !Array.isArray(op.replace)) {
        const repObj = /** @type {Record<string, unknown>} */ (op.replace);
        if (typeof repObj.regex === "string") {
          const re = new RegExp(repObj.regex, typeof repObj.flags === "string" ? repObj.flags : "");
          ixOld = existing.findIndex(it => {
            if (typeof it === "string") return re.test(it);
            if (it && typeof it === "object") {
              const r = /** @type {Record<string, unknown>} */ (it);
              return (typeof r.name === "string" && re.test(r.name))
                || (typeof r.ENG_name === "string" && re.test(r.ENG_name));
            }
            return false;
          });
        } else if (typeof repObj.index === "number" && Number.isInteger(repObj.index)) {
          ixOld = repObj.index >= 0 && repObj.index < existing.length ? repObj.index : -1;
        }
      } else if (typeof op.replace === "string") {
        const replaceName = op.replace;
        ixOld = existing.findIndex(it => itemMatchesExactOrNormName(it, replaceName));
      }

      if (ixOld >= 0) {
        existing.splice(ixOld, 1, ...items);
      } else if (mode === "replaceOrAppendArr") {
        setAtPath(copyTo, propPath, [...existing, ...items]);
      }
      break;
    }
    case "insertArr": {
      if (!propPath) break;
      const existing = getAtPath(copyTo, propPath);
      if (!Array.isArray(existing)) break;
      const items = structuredClone(ensureArray(op.items));
      const idx = typeof op.index === "number" && op.index >= 0 ? Math.min(op.index, existing.length) : existing.length;
      existing.splice(idx, 0, ...items);
      break;
    }
    case "removeArr": {
      if (!propPath) break;
      const existing = getAtPath(copyTo, propPath);
      if (!Array.isArray(existing)) break;
      if (op.names !== undefined) {
        const namesToRemove = ensureArray(op.names).filter(x => typeof x === "string");
        for (const nameToRemove of namesToRemove) {
          const ix = existing.findIndex(it => itemMatchesExactOrNormName(it, String(nameToRemove)));
          if (ix >= 0) existing.splice(ix, 1);
        }
      } else if (op.items !== undefined) {
        const itemsToRemove = ensureArray(op.items);
        for (const itemToRemove of itemsToRemove) {
          const ix = existing.findIndex(it => deepEquals(it, itemToRemove));
          if (ix >= 0) existing.splice(ix, 1);
        }
      }
      break;
    }
    case "renameArr": {
      if (!propPath) break;
      const existing = getAtPath(copyTo, propPath);
      if (!Array.isArray(existing)) break;
      const renames = ensureArray(op.renames);
      for (const renameSpec of renames) {
        if (!renameSpec || typeof renameSpec !== "object") continue;
        const spec = /** @type {{ rename?: string, with?: string }} */ (renameSpec);
        if (typeof spec.rename !== "string" || typeof spec.with !== "string") continue;
        const hit = existing.find(ent => itemMatchesExactOrNormName(ent, spec.rename ?? ""));
        if (hit && typeof hit === "object") {
          (/** @type {Record<string, unknown>} */ (hit)).name = spec.with;
        }
      }
      break;
    }
    case "calculateProp": {
      if (typeof op.formula !== "string" || typeof op.prop !== "string") break;
      let holder = propPath ? getAtPath(copyTo, propPath) : copyTo;
      if (!holder || typeof holder !== "object" || Array.isArray(holder)) {
        if (!propPath) break;
        holder = {};
        setAtPath(copyTo, propPath, holder);
      }
      const substituted = op.formula.replace(/<\$([^$]+)\$>/g, (_m, varName) => {
        if (varName === "prof_bonus") return String(crToPb(copyTo.cr));
        if (varName.endsWith("_mod")) {
          const ab = varName.slice(0, -4).toLowerCase();
          return String(abilityModNumber(copyTo[ab]));
        }
        return "0";
      });
      const val = safeEvalMath(substituted);
      if (val !== null) {
        (/** @type {Record<string, unknown>} */ (holder))[op.prop] = val;
      }
      break;
    }
    case "scalarAddProp":
    case "scalarMultProp": {
      const scalar = typeof op.scalar === "number" ? op.scalar : (mode === "scalarMultProp" ? 1 : 0);
      const floor = Boolean(op.floor);
      const tgt = propPath ? getAtPath(copyTo, propPath) : copyTo;
      if (!tgt || typeof tgt !== "object" || Array.isArray(tgt)) break;
      const tgtObj = /** @type {Record<string, unknown>} */ (tgt);

      /** @param {string} key */
      const applyKey = key => {
        const cur = tgtObj[key];
        const num = Number(cur);
        if (!Number.isFinite(num)) return;
        let next = mode === "scalarAddProp" ? num + scalar : num * scalar;
        if (mode === "scalarMultProp" && floor) next = Math.floor(next);
        tgtObj[key] = typeof cur === "string" ? `${next >= 0 ? "+" : ""}${next}` : next;
      };

      if (op.prop === "*") {
        for (const k of Object.keys(tgtObj)) applyKey(k);
      } else if (typeof op.prop === "string" && op.prop) {
        applyKey(op.prop);
      }
      break;
    }
    case "addSenses": {
      const toAdd = ensureArray(op.senses);
      const senses = Array.isArray(copyTo.senses) ? [...copyTo.senses] : [];
      for (const s of toAdd) {
        if (!s || typeof s !== "object") continue;
        const senseObj = /** @type {{ type?: string, range?: number }} */ (s);
        const type = typeof senseObj.type === "string" ? senseObj.type.trim() : "";
        const range = typeof senseObj.range === "number" ? senseObj.range : null;
        if (!type || range === null) continue;
        let found = false;
        const re = new RegExp(`${type.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} (\\d+)`, "i");
        for (let i = 0; i < senses.length; i += 1) {
          if (typeof senses[i] !== "string") continue;
          const m = re.exec(senses[i]);
          if (m) {
            found = true;
            if (Number(m[1]) < range) {
              senses[i] = `${type} ${range} ft.`;
            }
            break;
          }
        }
        if (!found) senses.push(`${type} ${range} ft.`);
      }
      copyTo.senses = senses;
      break;
    }
    case "addSaves":
    case "addAllSaves": {
      const saveMap = copyTo.save && typeof copyTo.save === "object" && !Array.isArray(copyTo.save)
        ? /** @type {Record<string, unknown>} */ (copyTo.save)
        : {};
      const entries = mode === "addAllSaves"
        ? ABILITY_KEYS.map(ab => [ab, typeof op.saves === "number" ? op.saves : 1])
        : (op.saves && typeof op.saves === "object" ? Object.entries(/** @type {Record<string, unknown>} */ (op.saves)) : []);
      const pb = crToPb(copyTo.cr);
      for (const [saveKey, mult] of entries) {
        if (typeof mult !== "number" || !Number.isFinite(mult)) continue;
        const ab = String(saveKey).trim().toLowerCase();
        const total = Math.floor(mult * pb) + abilityModNumber(copyTo[ab]);
        const asText = total >= 0 ? `+${total}` : String(total);
        const existingNum = Number(saveMap[ab]);
        if (saveMap[ab] !== undefined && Number.isFinite(existingNum)) {
          if (existingNum < total) saveMap[ab] = asText;
        } else {
          saveMap[ab] = asText;
        }
      }
      copyTo.save = saveMap;
      break;
    }
    case "addSkills":
    case "addAllSkills": {
      const skillMap = copyTo.skill && typeof copyTo.skill === "object" && !Array.isArray(copyTo.skill)
        ? /** @type {Record<string, unknown>} */ (copyTo.skill)
        : {};
      const entries = mode === "addAllSkills"
        ? Object.keys(SKILL_ABILITY_MAP).map(sk => [sk, typeof op.skills === "number" ? op.skills : 1])
        : (op.skills && typeof op.skills === "object" ? Object.entries(/** @type {Record<string, unknown>} */ (op.skills)) : []);
      const pb = crToPb(copyTo.cr);
      for (const [skillKey, val] of entries) {
        const cleanSkill = String(skillKey).trim().toLowerCase();
        if (typeof val === "number" && Number.isFinite(val)) {
          const ab = SKILL_ABILITY_MAP[cleanSkill];
          const mod = ab ? abilityModNumber(copyTo[ab]) : 0;
          const total = Math.floor(val * pb) + mod;
          const asText = total >= 0 ? `+${total}` : String(total);
          const existingNum = Number(skillMap[skillKey]);
          if (skillMap[skillKey] !== undefined && Number.isFinite(existingNum)) {
            if (existingNum < total) skillMap[skillKey] = asText;
          } else {
            skillMap[skillKey] = asText;
          }
        } else if (val !== undefined) {
          skillMap[skillKey] = structuredClone(val);
        }
      }
      copyTo.skill = skillMap;
      break;
    }
    case "addSpells": {
      const list = Array.isArray(copyTo.spellcasting) ? /** @type {Record<string, unknown>[]} */ (copyTo.spellcasting) : [];
      if (!list.length) break;
      const sc = typeof op.name === "string"
        ? list.find(ent => ent && (ent.name === op.name || ent.ENG_name === op.name))
        : list[0];
      if (!sc) break;

      if (op.spells && typeof op.spells === "object" && !Array.isArray(op.spells)) {
        if (!sc.spells || typeof sc.spells !== "object") sc.spells = {};
        const scSpells = /** @type {Record<string, Record<string, unknown>>} */ (sc.spells);
        for (const [lvl, blockNu] of Object.entries(/** @type {Record<string, unknown>} */ (op.spells))) {
          if (!blockNu || typeof blockNu !== "object" || Array.isArray(blockNu)) continue;
          const nuRec = /** @type {Record<string, unknown>} */ (blockNu);
          if (!scSpells[lvl]) {
            scSpells[lvl] = structuredClone(nuRec);
          } else {
            const oldRec = scSpells[lvl];
            for (const [kk, vv] of Object.entries(nuRec)) {
              if (oldRec[kk] === undefined) {
                oldRec[kk] = structuredClone(vv);
              } else if (Array.isArray(oldRec[kk]) && Array.isArray(vv)) {
                oldRec[kk] = oldRec[kk].concat(structuredClone(vv))
                  .sort((a, b) => String(a).toLowerCase().localeCompare(String(b).toLowerCase()));
              } else {
                oldRec[kk] = structuredClone(vv);
              }
            }
          }
        }
      }
      for (const lp of SPELLCASTING_LIST_PROPS) {
        if (!Array.isArray(op[lp])) continue;
        const cur = Array.isArray(sc[lp]) ? [.../** @type {unknown[]} */ (sc[lp])] : [];
        cur.push(...structuredClone(op[lp]));
        sc[lp] = cur;
      }
      for (const fp of SPELLCASTING_FREQ_PROPS) {
        if (!op[fp] || typeof op[fp] !== "object" || Array.isArray(op[fp])) continue;
        if (!sc[fp] || typeof sc[fp] !== "object") sc[fp] = {};
        const mapObj = /** @type {Record<string, unknown[]>} */ (sc[fp]);
        for (const [fk, arr] of Object.entries(/** @type {Record<string, unknown>} */ (op[fp]))) {
          if (!Array.isArray(arr)) continue;
          mapObj[fk] = [...(Array.isArray(mapObj[fk]) ? mapObj[fk] : []), ...structuredClone(arr)];
        }
      }
      break;
    }
    case "replaceSpells": {
      const list = Array.isArray(copyTo.spellcasting) ? /** @type {Record<string, unknown>[]} */ (copyTo.spellcasting) : [];
      if (!list.length) break;
      const sc = list[0];

      /**
       * @param {Record<string, unknown>} holder
       * @param {{ replace?: string, with?: unknown }} replaceMeta
       * @param {string} key
       */
      const handleReplace = (holder, replaceMeta, key) => {
        const arr = holder[key];
        if (!Array.isArray(arr) || typeof replaceMeta.replace !== "string") return;
        const withArr = structuredClone(ensureArray(replaceMeta.with));
        const ix = arr.findIndex(sp => sp === replaceMeta.replace || normalizeKeyPart(sp) === normalizeKeyPart(replaceMeta.replace));
        if (ix >= 0) {
          arr.splice(ix, 1, ...withArr);
          arr.sort((a, b) => String(a).toLowerCase().localeCompare(String(b).toLowerCase()));
        }
      };

      if (op.spells && typeof op.spells === "object" && sc.spells && typeof sc.spells === "object") {
        const scSpells = /** @type {Record<string, Record<string, unknown>>} */ (sc.spells);
        for (const [lvl, metas] of Object.entries(/** @type {Record<string, unknown>} */ (op.spells))) {
          if (!scSpells[lvl] || !Array.isArray(metas)) continue;
          for (const meta of metas) {
            if (meta && typeof meta === "object") {
              handleReplace(scSpells[lvl], /** @type {{ replace?: string, with?: unknown }} */ (meta), "spells");
            }
          }
        }
      }
      for (const fp of SPELLCASTING_FREQ_PROPS) {
        if (!op[fp] || typeof op[fp] !== "object" || !sc[fp] || typeof sc[fp] !== "object") continue;
        const scMap = /** @type {Record<string, unknown>} */ (sc[fp]);
        for (const [fk, metas] of Object.entries(/** @type {Record<string, unknown>} */ (op[fp]))) {
          if (!Array.isArray(metas)) continue;
          for (const meta of metas) {
            if (meta && typeof meta === "object") {
              handleReplace(scMap, /** @type {{ replace?: string, with?: unknown }} */ (meta), fk);
            }
          }
        }
      }
      break;
    }
    case "removeSpells": {
      const list = Array.isArray(copyTo.spellcasting) ? /** @type {Record<string, unknown>[]} */ (copyTo.spellcasting) : [];
      if (!list.length) break;
      const sc = list[0];

      if (op.spells && typeof op.spells === "object" && sc.spells && typeof sc.spells === "object") {
        const scSpells = /** @type {Record<string, { spells?: string[] }>} */ (sc.spells);
        for (const [lvl, removals] of Object.entries(/** @type {Record<string, unknown>} */ (op.spells))) {
          if (!Array.isArray(removals) || !Array.isArray(scSpells[lvl]?.spells)) continue;
          const dropSet = new Set(removals.map(r => normalizeKeyPart(r)));
          scSpells[lvl].spells = scSpells[lvl].spells.filter(sp => !dropSet.has(normalizeKeyPart(sp)));
        }
      }
      for (const lp of SPELLCASTING_LIST_PROPS) {
        if (!Array.isArray(op[lp]) || !Array.isArray(sc[lp])) continue;
        const dropSet = new Set((/** @type {unknown[]} */ (op[lp])).map(r => normalizeKeyPart(r)));
        sc[lp] = (/** @type {unknown[]} */ (sc[lp])).filter(sp => !dropSet.has(normalizeKeyPart(sp)));
      }
      for (const fp of SPELLCASTING_FREQ_PROPS) {
        if (!op[fp] || typeof op[fp] !== "object" || !sc[fp] || typeof sc[fp] !== "object") continue;
        const scMap = /** @type {Record<string, unknown[]>} */ (sc[fp]);
        for (const [fk, removals] of Object.entries(/** @type {Record<string, unknown>} */ (op[fp]))) {
          if (!Array.isArray(removals) || !Array.isArray(scMap[fk])) continue;
          const dropSet = new Set(removals.map(r => normalizeKeyPart(r)));
          scMap[fk] = scMap[fk].filter(sp => !dropSet.has(normalizeKeyPart(sp)));
          if (scMap[fk].length === 0) delete scMap[fk];
        }
      }
      break;
    }
    case "maxSize": {
      const maxIdx = SIZE_ORDER.indexOf(String(op.max ?? "").toUpperCase());
      if (maxIdx === -1 || !Array.isArray(copyTo.size)) break;
      const sorted = [...copyTo.size].sort((a, b) => SIZE_ORDER.indexOf(String(a).toUpperCase()) - SIZE_ORDER.indexOf(String(b).toUpperCase()));
      const next = sorted.filter(sz => SIZE_ORDER.indexOf(String(sz).toUpperCase()) <= maxIdx);
      copyTo.size = next.length > 0 ? next : [SIZE_ORDER[maxIdx]];
      break;
    }
    case "scalarMultXp": {
      const scalar = typeof op.scalar === "number" ? op.scalar : 1;
      const floor = Boolean(op.floor);
      const scaleXp = (/** @type {number} */ v) => (floor ? Math.floor(v * scalar) : v * scalar);
      if (copyTo.cr && typeof copyTo.cr === "object" && !Array.isArray(copyTo.cr)) {
        const crObj = /** @type {Record<string, unknown>} */ (copyTo.cr);
        const curXp = typeof crObj.xp === "number" ? crObj.xp : crToXpApprox(crObj);
        crObj.xp = scaleXp(curXp);
      } else if (copyTo.cr !== undefined) {
        const curXp = crToXpApprox(copyTo.cr);
        copyTo.cr = { cr: copyTo.cr, xp: scaleXp(curXp) };
      }
      break;
    }
    case "setProp": {
      const propPathCombined = typeof op.prop === "string" && op.prop ? op.prop.split(".") : [];
      if (propPath && !(propPath.length === 1 && propPath[0] === "*")) {
        propPathCombined.unshift(...propPath);
      }
      setAtPath(copyTo, propPathCombined, structuredClone(op.value));
      break;
    }
    case "prefixSuffixStringProp": {
      const propPathCombined = typeof op.prop === "string" && op.prop ? op.prop.split(".") : [];
      if (propPath && !(propPath.length === 1 && propPath[0] === "*")) {
        propPathCombined.unshift(...propPath);
      }
      const cur = getAtPath(copyTo, propPathCombined);
      if (typeof cur === "string") {
        const prefix = typeof op.prefix === "string" ? op.prefix : "";
        const suffix = typeof op.suffix === "string" ? op.suffix : "";
        setAtPath(copyTo, propPathCombined, `${prefix}${cur}${suffix}`);
      }
      break;
    }
    case "scalarAddHit":
    case "scalarAddDc": {
      if (!propPath) break;
      const valExisting = getAtPath(copyTo, propPath);
      if (valExisting === undefined) break;
      const delta = typeof op.scalar === "number" ? op.scalar : 0;
      const tag = mode === "scalarAddHit" ? "hit" : "dc";
      const re = tag === "hit" ? /\{@hit ([-+]?\d+)\}/g : /\{@dc (\d+)(\|[^}]*)?\}/g;
      setAtPath(
        copyTo,
        propPath,
        walkStrings(valExisting, s => s.replace(re, (_m, n) => `{@${tag} ${Number(n) + delta}}`)),
      );
      break;
    }
    default:
      break;
  }
}

/**
 * Apply normalized `_mod` dictionary following Plutonium `_sortProps` order (`named props` -> `"_"` -> `"*"`).
 * @param {Record<string, unknown>} copyTo
 * @param {Record<string, unknown>} modObj
 */
function applyModMap(copyTo, modObj) {
  const entries = Object.entries(modObj).sort(([propA], [propB]) => PROPS_TAIL.indexOf(propA) - PROPS_TAIL.indexOf(propB));
  for (const [prop, rawInfos] of entries) {
    const modInfos = ensureArray(rawInfos);
    const targetProps = prop === "*"
      ? COPY_ENTRY_PROPS
      : (prop === "_" ? [null] : [prop]);
    for (const targetProp of targetProps) {
      const propPath = targetProp ? targetProp.split(".") : null;
      for (const modInfo of modInfos) {
        applySingleMod(copyTo, propPath, modInfo);
      }
    }
  }
}

/**
 * Resolve effective source code for a raw 5etools record (`inherits.source` fallback for `magicvariant`).
 * @param {Record<string, unknown> | null | undefined} raw
 * @returns {string}
 */
export function extractCopyRecordSource(raw) {
  if (!raw || typeof raw !== "object") return "";
  if (typeof raw.source === "string" && raw.source.trim()) {
    return raw.source.trim();
  }
  if (raw.inherits && typeof raw.inherits === "object" && !Array.isArray(raw.inherits)) {
    const inh = /** @type {Record<string, unknown>} */ (raw.inherits);
    if (typeof inh.source === "string" && inh.source.trim()) {
      return inh.source.trim();
    }
  }
  return "";
}

/**
 * Format numeric `level` safely for composite `_copy` lookup keys.
 * @param {unknown} rawLevel
 * @returns {string}
 */
function normalizeCopyLevel(rawLevel) {
  if (rawLevel === 0 || (typeof rawLevel === "number" && Number.isFinite(rawLevel))) {
    return String(rawLevel);
  }
  if (typeof rawLevel === "string" && rawLevel.trim()) {
    return rawLevel.trim();
  }
  return "";
}

/**
 * Collect non-empty normalized name aliases (`ENG_name`, `name`, optional `shortName`) on a record or `_copy` block.
 * @param {Record<string, unknown>} obj
 * @param {boolean} [includeShortName]
 * @returns {string[]}
 */
function collectNameAliases(obj, includeShortName = false) {
  /** @type {string[]} */
  const out = [];
  const candidates = includeShortName
    ? [obj.ENG_name, obj.shortName, obj.name]
    : [obj.ENG_name, obj.name];
  for (const val of candidates) {
    const norm = normalizeKeyPart(val);
    if (norm && !out.includes(norm)) out.push(norm);
  }
  return out;
}

/**
 * Build all lookup index keys for a candidate parent record across composite and simple entity schemas.
 * @param {string} entityProp
 * @param {Record<string, unknown>} raw
 * @param {string | null | undefined} subprop
 * @returns {string[]}
 */
function buildRecordCopyIndexKeys(entityProp, raw, subprop) {
  const src = normalizeKeyPart(extractCopyRecordSource(raw));
  if (!src) return [];

  const aliases = collectNameAliases(raw, entityProp === "subclass");
  if (aliases.length === 0) return [];

  /** @type {Set<string>} */
  const keys = new Set();
  for (const alias of aliases) {
    keys.add(`${src}|${alias}`);
    if (subprop) {
      keys.add(`${entityProp}:${subprop}|${src}|${alias}`);
    }
  }

  if (entityProp === "subclass") {
    const classSrc = normalizeKeyPart(raw.classSource);
    const className = normalizeKeyPart(raw.className);
    for (const alias of aliases) {
      keys.add(`subclass|${src}|${classSrc}|${className}|${alias}`);
      keys.add(`subclass|${src}|${classSrc}|*|${alias}`);
    }
  } else if (entityProp === "classFeature") {
    const classSrc = normalizeKeyPart(raw.classSource);
    const className = normalizeKeyPart(raw.className);
    const level = normalizeCopyLevel(raw.level);
    for (const alias of aliases) {
      keys.add(`classFeature|${src}|${classSrc}|${className}|${level}|${alias}`);
      keys.add(`classFeature|${src}|${classSrc}|*|${level}|${alias}`);
    }
  } else if (entityProp === "subclassFeature") {
    const classSrc = normalizeKeyPart(raw.classSource);
    const className = normalizeKeyPart(raw.className);
    const subSrc = normalizeKeyPart(raw.subclassSource);
    const subShort = normalizeKeyPart(raw.subclassShortName);
    const level = normalizeCopyLevel(raw.level);
    for (const alias of aliases) {
      keys.add(`subclassFeature|${src}|${classSrc}|${className}|${subSrc}|${subShort}|${level}|${alias}`);
      keys.add(`subclassFeature|${src}|${classSrc}|*|${subSrc}|*|${level}|${alias}`);
      keys.add(`subclassFeature|${src}|${classSrc}|*|${subSrc}|*|*|${alias}`);
    }
  } else if (entityProp === "race" && (subprop === "subrace" || raw.raceName || raw.raceSource)) {
    const raceSrc = normalizeKeyPart(raw.raceSource);
    const raceName = normalizeKeyPart(raw.raceName);
    for (const alias of aliases) {
      keys.add(`subrace|${src}|${raceSrc}|${raceName}|${alias}`);
      keys.add(`subrace|${src}|${raceSrc}|*|${alias}`);
    }
  } else if (entityProp === "deck" && (subprop === "card" || raw.set)) {
    const setNorm = normalizeKeyPart(raw.set);
    for (const alias of aliases) {
      keys.add(`card|${src}|${setNorm}|${alias}`);
    }
  }

  return [...keys];
}

/**
 * Build ordered parent lookup keys for a child `_copy` descriptor from most specific to safe fallback.
 * @param {string} entityProp
 * @param {Record<string, unknown>} copySpec
 * @param {string | null | undefined} childSubprop
 * @returns {string[]}
 */
function buildCopyParentCandidateKeys(entityProp, copySpec, childSubprop, fallbackSource = "") {
  const src = normalizeKeyPart(copySpec.source || fallbackSource);
  if (!src) return [];

  const aliases = collectNameAliases(copySpec, entityProp === "subclass");
  if (aliases.length === 0) return [];

  /** @type {string[]} */
  const candidates = [];
  /** @param {string} k */
  const pushUnique = k => {
    if (k && !candidates.includes(k)) candidates.push(k);
  };

  if (entityProp === "subclass") {
    const classSrc = normalizeKeyPart(copySpec.classSource);
    const className = normalizeKeyPart(copySpec.className);
    if (classSrc || className) {
      for (const alias of aliases) {
        if (className) pushUnique(`subclass|${src}|${classSrc}|${className}|${alias}`);
        pushUnique(`subclass|${src}|${classSrc}|*|${alias}`);
      }
      return candidates;
    }
  } else if (entityProp === "classFeature") {
    const classSrc = normalizeKeyPart(copySpec.classSource);
    const className = normalizeKeyPart(copySpec.className);
    const level = normalizeCopyLevel(copySpec.level);
    if (classSrc || className || level) {
      for (const alias of aliases) {
        if (className) pushUnique(`classFeature|${src}|${classSrc}|${className}|${level}|${alias}`);
        pushUnique(`classFeature|${src}|${classSrc}|*|${level}|${alias}`);
      }
      return candidates;
    }
  } else if (entityProp === "subclassFeature") {
    const classSrc = normalizeKeyPart(copySpec.classSource);
    const className = normalizeKeyPart(copySpec.className);
    const subSrc = normalizeKeyPart(copySpec.subclassSource);
    const subShort = normalizeKeyPart(copySpec.subclassShortName);
    const level = normalizeCopyLevel(copySpec.level);
    if (classSrc || className || subSrc || subShort || level) {
      for (const alias of aliases) {
        if (level) {
          pushUnique(`subclassFeature|${src}|${classSrc}|${className}|${subSrc}|${subShort}|${level}|${alias}`);
          pushUnique(`subclassFeature|${src}|${classSrc}|*|${subSrc}|*|${level}|${alias}`);
        } else {
          pushUnique(`subclassFeature|${src}|${classSrc}|*|${subSrc}|*|*|${alias}`);
        }
      }
      return candidates;
    }
  } else if (entityProp === "race") {
    const raceSrc = normalizeKeyPart(copySpec.raceSource);
    const raceName = normalizeKeyPart(copySpec.raceName);
    if (raceSrc || raceName) {
      for (const alias of aliases) {
        if (raceName) pushUnique(`subrace|${src}|${raceSrc}|${raceName}|${alias}`);
        pushUnique(`subrace|${src}|${raceSrc}|*|${alias}`);
      }
    }
  } else if (entityProp === "deck" && copySpec.set) {
    const setNorm = normalizeKeyPart(copySpec.set);
    for (const alias of aliases) {
      pushUnique(`card|${src}|${setNorm}|${alias}`);
    }
  }

  if (childSubprop) {
    for (const alias of aliases) {
      pushUnique(`${entityProp}:${childSubprop}|${src}|${alias}`);
      if (entityProp === "item" && childSubprop === "item") {
        pushUnique(`item:baseitem|${src}|${alias}`);
      }
    }
  }

  for (const alias of aliases) {
    pushUnique(`${src}|${alias}`);
  }
  return candidates;
}

/**
 * Apply top-level `_mod` block on an entity object in-place and delete `_mod`.
 * @param {Record<string, unknown>} target
 */
function applyTopLevelModInPlace(target) {
  if (!target._mod || typeof target._mod !== "object" || Array.isArray(target._mod)) {
    delete target._mod;
    return;
  }
  normaliseMods(target);
  const resolvedMod = /** @type {Record<string, unknown>} */ (resolveCopyVariables(target._mod, target));
  applyModMap(target, resolvedMod);
  delete target._mod;
}

/**
 * Apply Plutonium `DataUtil.generic.copyApplier.getCopy` onto one child entity from its resolved parent.
 * @param {Record<string, unknown>} copyFrom
 * @param {Record<string, unknown>} copyToInput
 * @param {Map<string, Raw5etoolsMonsterTemplate>} templateMap
 * @param {string} [entityProp]
 * @returns {Record<string, unknown>}
 */
function applyCopyMerge(copyFrom, copyToInput, templateMap, entityProp = "entity") {
  const copyTo = structuredClone(copyToInput);
  const copyMeta = copyTo._copy && typeof copyTo._copy === "object"
    ? structuredClone(/** @type {Record<string, unknown>} */ (copyTo._copy))
    : {};
  normaliseMods(copyMeta);

  /** @type {Raw5etoolsMonsterTemplate[]} */
  const templatesToApply = [];
  if (Array.isArray(copyMeta._templates)) {
    for (const ref of copyMeta._templates) {
      if (!ref || typeof ref !== "object") continue;
      const tpl = templateMap.get(pairKey(String(ref.source ?? ""), String(ref.name ?? "")));
      if (!tpl) continue;
      const clonedTpl = structuredClone(tpl);
      templatesToApply.push(clonedTpl);

      if (clonedTpl.apply?._mod) {
        normaliseMods(clonedTpl.apply);
        if (!copyMeta._mod || typeof copyMeta._mod !== "object") {
          copyMeta._mod = clonedTpl.apply._mod;
        } else {
          const dstMod = /** @type {Record<string, unknown[]>} */ (copyMeta._mod);
          for (const [k, v] of Object.entries(clonedTpl.apply._mod)) {
            const arr = ensureArray(v);
            dstMod[k] = dstMod[k] ? dstMod[k].concat(arr) : arr;
          }
        }
      }
    }
    copyTo._copy_templates = copyMeta._templates.map(t => ({ name: t.name, source: t.source }));
    delete copyMeta._templates;
  }

  const copyToRootProps = new Set(Object.keys(copyTo));
  const preserve = copyMeta._preserve && typeof copyMeta._preserve === "object"
    ? /** @type {Record<string, boolean>} */ (copyMeta._preserve)
    : {};
  const extraPreserveSet = MERGE_REQUIRES_PRESERVE_BY_PROP[entityProp];

  for (const k of Object.keys(copyFrom)) {
    if (copyTo[k] === null) {
      delete copyTo[k];
      continue;
    }
    if (copyTo[k] == null) {
      if (k === "ENG_name") {
        const sameOrInheritedName = !copyToRootProps.has("name")
          || normalizeKeyPart(copyTo.name) === normalizeKeyPart(copyFrom.name);
        if (preserve["*"] || preserve.ENG_name || sameOrInheritedName) {
          copyTo[k] = structuredClone(copyFrom[k]);
        }
      } else if (MERGE_REQUIRES_PRESERVE_BASE.has(k) || extraPreserveSet?.has(k)) {
        if (preserve["*"] || preserve[k]) {
          copyTo[k] = structuredClone(copyFrom[k]);
        }
      } else {
        copyTo[k] = structuredClone(copyFrom[k]);
      }
    }
  }

  for (const tpl of templatesToApply) {
    if (!tpl.apply?._root || typeof tpl.apply._root !== "object") continue;
    for (const [k, v] of Object.entries(tpl.apply._root)) {
      if (!copyToRootProps.has(k)) {
        copyTo[k] = structuredClone(v);
      }
    }
  }

  if (copyMeta._mod && typeof copyMeta._mod === "object" && !Array.isArray(copyMeta._mod)) {
    const resolvedMod = /** @type {Record<string, unknown>} */ (resolveCopyVariables(copyMeta._mod, copyTo));
    applyModMap(copyTo, resolvedMod);
  }

  if (copyTo._mod !== undefined) {
    applyTopLevelModInPlace(copyTo);
  }

  copyTo._isCopy = true;
  delete copyTo._copy;
  return copyTo;
}

/**
 * Generic 5etools `_copy` / `_mod` / `_templates` expander usable for spells, monsters, items,
 * classes, subclasses, features, races, backgrounds, decks, and all other 5etools entities.
 * Resolves multi-level inheritance recursively, detects cycles and missing parents, and avoids mutating inputs.
 * @template {{ raw: Record<string, unknown> & { name?: string, ENG_name?: string, source?: string, _copy?: any, _mod?: any }, subprop?: string | null, library: "english" | LibraryKind, sourceMeta?: any }} T
 * @param {readonly T[]} records
 * @param {{ templates?: readonly Raw5etoolsMonsterTemplate[], prop?: string }} [options]
 * @returns {{ expanded: T[], skipped: PairingAuditRow[] }}
 */
export function expandEntityCopies(records, options = {}) {
  const templates = options.templates ?? [];
  const entityProp = options.prop ?? "entity";

  /** @type {Map<string, Raw5etoolsMonsterTemplate>} */
  const templateMap = new Map();
  for (const tpl of templates) {
    if (!tpl?.source) continue;
    if (tpl.name) templateMap.set(pairKey(tpl.source, tpl.name), tpl);
    if (tpl.ENG_name) templateMap.set(pairKey(tpl.source, tpl.ENG_name), tpl);
  }

  /** @type {Map<string, number[]>} */
  const byLookupKey = new Map();
  for (let i = 0; i < records.length; i += 1) {
    const rec = records[i];
    const raw = rec?.raw;
    if (!raw || typeof raw !== "object") continue;
    const keys = buildRecordCopyIndexKeys(entityProp, raw, rec.subprop ?? null);
    for (const k of keys) {
      const list = byLookupKey.get(k);
      if (list) list.push(i);
      else byLookupKey.set(k, [i]);
    }
  }

  /** @type {Map<number, { ok: true, raw: Record<string, unknown> } | { ok: false, reason: string }>} */
  const resolved = new Map();
  const activeStack = new Set();

  /**
   * @param {number} index
   * @returns {{ ok: true, raw: Record<string, unknown> } | { ok: false, reason: string }}
   */
  function resolveAt(index) {
    const cached = resolved.get(index);
    if (cached) return cached;

    if (activeStack.has(index)) {
      return { ok: false, reason: "copy-cycle-detected" };
    }

    const rec = records[index];
    const raw = rec?.raw;
    if (!raw) {
      /** @type {{ ok: false, reason: string }} */
      const fail = { ok: false, reason: "missing-name-or-source" };
      resolved.set(index, fail);
      return fail;
    }

    if (!raw._copy) {
      const cloned = structuredClone(raw);
      if (cloned._mod !== undefined) {
        applyTopLevelModInPlace(cloned);
      }
      /** @type {{ ok: true, raw: Record<string, unknown> }} */
      const ok = { ok: true, raw: cloned };
      resolved.set(index, ok);
      return ok;
    }

    const copySpec = raw._copy && typeof raw._copy === "object"
      ? /** @type {Record<string, unknown>} */ (raw._copy)
      : {};
    const parentCandidates = buildCopyParentCandidateKeys(
      entityProp,
      copySpec,
      rec.subprop ?? null,
      extractCopyRecordSource(raw),
    );

    let parentIndex = -1;
    for (const pk of parentCandidates) {
      const matches = byLookupKey.get(pk);
      if (matches && matches.length > 0) {
        parentIndex = matches.find(mIdx => mIdx !== index) ?? matches[0];
        break;
      }
    }

    if (parentIndex === -1) {
      /** @type {{ ok: false, reason: string }} */
      const fail = { ok: false, reason: "copy-parent-not-found" };
      resolved.set(index, fail);
      return fail;
    }

    activeStack.add(index);
    const parentResult = resolveAt(parentIndex);
    activeStack.delete(index);

    if (!parentResult.ok) {
      resolved.set(index, parentResult);
      return parentResult;
    }

    const merged = applyCopyMerge(parentResult.raw, raw, templateMap, entityProp);
    /** @type {{ ok: true, raw: Record<string, unknown> }} */
    const ok = { ok: true, raw: merged };
    resolved.set(index, ok);
    return ok;
  }

  /** @type {T[]} */
  const expanded = [];
  /** @type {PairingAuditRow[]} */
  const skipped = [];

  for (let i = 0; i < records.length; i += 1) {
    const rec = records[i];
    const outcome = resolveAt(i);
    if (outcome.ok) {
      expanded.push({
        ...rec,
        raw: outcome.raw,
      });
    } else {
      const copyFallback = rec.raw?._copy && typeof rec.raw._copy === "object"
        ? /** @type {Record<string, unknown>} */ (rec.raw._copy)
        : null;
      skipped.push({
        library: rec.library,
        source: extractCopyRecordSource(rec.raw) || String(copyFallback?.source ?? ""),
        prop: entityProp,
        chineseName: rec.library === "english"
          ? ""
          : String(rec.raw?.name ?? copyFallback?.name ?? ""),
        englishName: rec.library === "english"
          ? String(rec.raw?.name ?? copyFallback?.name ?? "")
          : String(rec.raw?.ENG_name ?? copyFallback?.ENG_name ?? ""),
        status: "skipped",
        reason: outcome.reason,
      });
    }
  }

  return { expanded, skipped };
}

/**
 * Expand `_copy` / `_mod` / `_templates` chains across bestiary records without mutating input objects.
 * @param {readonly LoadedMonsterRecord[]} records
 * @param {readonly Raw5etoolsMonsterTemplate[]} [templates]
 * @returns {{ expanded: LoadedMonsterRecord[], skipped: PairingAuditRow[] }}
 */
export function expandMonsterCopies(records, templates = []) {
  const res = expandEntityCopies(
    /** @type {readonly LoadedMonsterRecord[]} */ (records),
    { templates, prop: "monster" },
  );
  return {
    expanded: /** @type {LoadedMonsterRecord[]} */ (res.expanded),
    skipped: res.skipped,
  };
}

/**
 * Normalize 5etools item/variant `edition` (`"classic"` / `"经典"`, `"one"` / `"一"`, or `null`).
 * @param {unknown} rawEdition
 * @returns {"classic" | "one" | null}
 */
function normalizeVariantEdition(rawEdition) {
  const norm = normalizeKeyPart(rawEdition);
  if (norm === "classic" || norm === "经典" || norm === "2014") return "classic";
  if (norm === "one" || norm === "一" || norm === "2024") return "one";
  return null;
}

/**
 * Port of 5etools `Renderer.item._createSpecificVariants_isEditionMatch`.
 * Prevents classic/one baseitem duplicate spam while preserving classic DMG and 2024 XDMG variants.
 * @param {unknown} baseEdition
 * @param {unknown} variantEdition
 * @returns {boolean}
 */
export function isVariantEditionCompatible(baseEdition, variantEdition) {
  const b = normalizeVariantEdition(baseEdition);
  const v = normalizeVariantEdition(variantEdition);
  if (b === v) return true;
  if (b === "classic") return false;
  if (b === null) return true;
  if (b === "one") return v !== "classic";
  return false;
}

/**
 * Match a single requirement/exclusion field against a candidate `baseItem` value.
 * @param {unknown} candidateVal
 * @param {unknown} requirement
 * @param {boolean} isEvery
 * @returns {boolean}
 */
function isVariantFieldMatching(candidateVal, requirement, isEvery) {
  if (Array.isArray(requirement)) {
    return Array.isArray(candidateVal)
      ? candidateVal.some(it => requirement.includes(it))
      : requirement.includes(candidateVal);
  }
  if (requirement !== null && typeof requirement === "object") {
    return matchesVariantRequirements(
      /** @type {Record<string, unknown> | null | undefined} */ (candidateVal),
      /** @type {Record<string, unknown>} */ (requirement),
      isEvery,
    );
  }
  return Array.isArray(candidateVal)
    ? candidateVal.some(val => val === requirement)
    : requirement === candidateVal;
}

/**
 * Port of 5etools `Renderer.item._createSpecificVariants_isRequiresExcludesMatch`.
 * @param {Record<string, unknown> | null | undefined} candidate
 * @param {Record<string, unknown> | null | undefined} requirements
 * @param {boolean} [isEvery]
 * @returns {boolean}
 */
function matchesVariantRequirements(candidate, requirements, isEvery = false) {
  if (!candidate || typeof candidate !== "object" || !requirements || typeof requirements !== "object") {
    return false;
  }
  const keys = Object.keys(requirements);
  if (keys.length === 0) return false;

  for (const reqKey of keys) {
    const isMatch = isVariantFieldMatching(candidate[reqKey], requirements[reqKey], isEvery);
    if (isEvery && !isMatch) return false;
    if (!isEvery && isMatch) return true;
  }
  return isEvery;
}

/**
 * Test whether a `baseitem` and `magicvariant` satisfy 5etools combination rules
 * (`!packContents`, compatible `edition`, at least one non-empty `requires` clause, no `excludes` hit).
 * @param {Record<string, unknown> | null | undefined} baseRaw
 * @param {Record<string, unknown> | null | undefined} variantRaw
 * @returns {boolean}
 */
export function canCombineMagicVariant(baseRaw, variantRaw) {
  if (!baseRaw || typeof baseRaw !== "object" || !variantRaw || typeof variantRaw !== "object") {
    return false;
  }
  if (baseRaw.packContents) return false;
  if (!Array.isArray(variantRaw.requires) || variantRaw.requires.length === 0) return false;
  if (!variantRaw.inherits || typeof variantRaw.inherits !== "object" || Array.isArray(variantRaw.inherits)) {
    return false;
  }
  if (!isVariantEditionCompatible(baseRaw.edition, variantRaw.edition)) {
    return false;
  }
  const meetsRequires = variantRaw.requires.some(req =>
    Boolean(req && typeof req === "object" && !Array.isArray(req) && matchesVariantRequirements(baseRaw, req, true)),
  );
  if (!meetsRequires) return false;

  if (variantRaw.excludes && typeof variantRaw.excludes === "object" && !Array.isArray(variantRaw.excludes)) {
    if (matchesVariantRequirements(baseRaw, /** @type {Record<string, unknown>} */ (variantRaw.excludes), false)) {
      return false;
    }
  }
  return true;
}

/**
 * Escape literal string for `RegExp` construction.
 * @param {string} str
 * @returns {string}
 */
function escapeRegExpLiteral(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Title-case words in an ASCII string for `{=prop/t}`.
 * @param {string} text
 * @returns {string}
 */
function toSimpleTitleCase(text) {
  return text.replace(/\b([a-z])([a-z]*)/gi, (_m, first, rest) => `${first.toUpperCase()}${rest.toLowerCase()}`);
}

/**
 * Resolve `{=prop}` and `{=prop/mods}` placeholders inside `magicvariant` entries (`Renderer.applyProperties`).
 * @param {string} text
 * @param {Record<string, unknown>} props
 * @returns {string}
 */
function applyPropertyPlaceholdersToString(text, props) {
  if (!text.includes("{=")) return text;
  return text.replace(/\{=([^{}]+)\}/g, (full, rawSpec) => {
    const [propName, rawMods] = String(rawSpec).split("/");
    const rawVal = props[propName];
    if (rawVal === undefined || rawVal === null) return full;

    if (!rawMods) return String(rawVal);

    /** @type {string | number} */
    let current = typeof rawVal === "number" ? rawVal : String(rawVal);
    const sortedMods = rawMods
      .split("")
      .sort((a, b) => PROPERTY_MOD_ORDER.indexOf(a) - PROPERTY_MOD_ORDER.indexOf(b));

    for (const mod of sortedMods) {
      switch (mod) {
        case "r":
          current = Math.round(Number(current));
          break;
        case "f":
          current = Math.floor(Number(current));
          break;
        case "c":
          current = Math.ceil(Number(current));
          break;
        case "l":
          current = String(current).toLowerCase();
          break;
        case "u":
          current = String(current).toUpperCase();
          break;
        case "t":
          current = toSimpleTitleCase(String(current));
          break;
        case "a":
          current = /^[aeiou]/i.test(String(current).trim()) ? "an" : "a";
          break;
        default:
          break;
      }
    }
    return String(current);
  });
}

/**
 * Evaluate `[[baseItem.value]]` / `[[item.weight]]` arithmetic expressions for `valueExpression` and `weightExpression`.
 * @param {string} rawExpr
 * @param {Record<string, unknown>} baseItem
 * @param {Record<string, unknown>} specificVariant
 * @returns {number | null}
 */
function evaluateVariantExpression(rawExpr, baseItem, specificVariant) {
  let unresolved = false;
  const substituted = rawExpr.replace(/\[\[([^\]]+)\]\]/g, (_m, rawPath) => {
    const parts = String(rawPath).trim().split(".");
    const val = parts[0] === "item"
      ? getAtPath(specificVariant, parts.slice(1))
      : (parts[0] === "baseItem"
        ? getAtPath(baseItem, parts.slice(1))
        : getAtPath(specificVariant, parts));
    const num = Number(val);
    if (!Number.isFinite(num)) {
      unresolved = true;
      return "0";
    }
    return String(num);
  });
  if (unresolved) return null;
  return safeEvalMath(substituted);
}

/**
 * Port of `Renderer.item._createSpecificVariants_mergeVulnerableResistImmune`.
 * Ensures damage types in `inherits` override conflicting categories from `baseItem` without duplication.
 * @param {Record<string, unknown>} specificVariant
 * @param {Record<string, unknown>} inherits
 */
function mergeVariantDamageTraits(specificVariant, inherits) {
  /** @type {Partial<Record<"vulnerable" | "resist" | "immune", unknown[]>>} */
  const fromBase = {};
  for (const prop of PROPS_VULN_RES_IMMUNE) {
    if (Array.isArray(specificVariant[prop])) {
      fromBase[prop] = structuredClone(specificVariant[prop]);
    }
  }

  for (const prop of PROPS_VULN_RES_IMMUNE) {
    const val = inherits[prop];
    if (val === undefined) continue;
    if (val === null) {
      delete fromBase[prop];
      continue;
    }
    if (!Array.isArray(val)) continue;

    /** @type {Set<string>} */
    const valSet = new Set();
    for (const it of val) {
      if (typeof it === "string") valSet.add(it);
      else if (it && typeof it === "object") {
        const sub = /** @type {Record<string, unknown>} */ (it)[prop];
        if (Array.isArray(sub)) {
          for (const itSub of sub) {
            if (typeof itSub === "string") valSet.add(itSub);
          }
        }
      }
    }

    for (const propOther of PROPS_VULN_RES_IMMUNE) {
      if (propOther === prop || !fromBase[propOther]) continue;
      const filtered = fromBase[propOther].filter(it => {
        if (typeof it === "string") return !valSet.has(it);
        if (it && typeof it === "object") {
          const obj = /** @type {Record<string, unknown>} */ (it);
          if (Array.isArray(obj[propOther])) {
            obj[propOther] = /** @type {unknown[]} */ (obj[propOther]).filter(
              itSub => typeof itSub !== "string" || !valSet.has(itSub),
            );
          }
        }
        return true;
      });
      if (filtered.length > 0) fromBase[propOther] = filtered;
      else delete fromBase[propOther];
    }
  }

  for (const prop of PROPS_VULN_RES_IMMUNE) {
    const baseArr = fromBase[prop];
    const inhArr = Array.isArray(inherits[prop]) ? /** @type {unknown[]} */ (inherits[prop]) : null;
    if (baseArr || inhArr) {
      const combined = [...(baseArr ?? []), ...(inhArr ? structuredClone(inhArr) : [])];
      /** @type {unknown[]} */
      const deduped = [];
      for (const item of combined) {
        if (!deduped.some(existing => deepEquals(existing, item))) {
          deduped.push(item);
        }
      }
      specificVariant[prop] = deduped;
    } else {
      delete specificVariant[prop];
    }
  }
}

/**
 * Synthesize a concrete specific magic item from a `baseitem` and a `magicvariant`
 * following 5etools `Renderer.item._createSpecificVariants_createSpecificVariant` (and `site.zip` Chinese naming rules).
 * @param {Record<string, unknown>} baseItem
 * @param {Record<string, unknown>} genericVariant
 * @param {{ lang?: "en" | "zh" }} [options]
 * @returns {Record<string, unknown>}
 */
export function buildSpecificVariantRaw(baseItem, genericVariant, options = {}) {
  const lang = options.lang === "zh" ? "zh" : "en";
  const inherits = genericVariant.inherits && typeof genericVariant.inherits === "object" && !Array.isArray(genericVariant.inherits)
    ? /** @type {Record<string, unknown>} */ (genericVariant.inherits)
    : {};

  /** @type {Record<string, unknown>} */
  const specificVariant = structuredClone(baseItem);
  delete specificVariant._isBaseItem;
  delete specificVariant._fullEntries;
  delete specificVariant.ENG_name;

  specificVariant._baseName = baseItem.name;
  const variantSource = extractCopyRecordSource(genericVariant);
  if (baseItem.source && baseItem.source !== variantSource) {
    specificVariant._baseSource = baseItem.source;
  }
  specificVariant._variantName = genericVariant.name;

  if (baseItem.value !== undefined) {
    specificVariant._baseValue = baseItem.value;
  }
  delete specificVariant.value;
  delete specificVariant.srd;
  delete specificVariant.srd52;
  delete specificVariant.basicRules;
  delete specificVariant.basicRules2024;
  delete specificVariant.page;
  delete specificVariant.reprintedAs;
  delete specificVariant.referenceSources;
  delete specificVariant.hasFluff;
  delete specificVariant.hasFluffImages;

  const baseNameStr = typeof baseItem.name === "string" ? baseItem.name.trim() : "";
  const baseSrcNorm = typeof baseItem.source === "string" ? baseItem.source.trim().toLowerCase() : "";
  specificVariant.baseItem = baseSrcNorm && baseSrcNorm !== "dmg"
    ? `${baseNameStr.toLowerCase()}|${baseSrcNorm}`
    : baseNameStr.toLowerCase();
  specificVariant.genericVariant = {
    name: genericVariant.name,
    source: variantSource,
  };

  const dmgCode = typeof baseItem.dmgType === "string" ? baseItem.dmgType.trim().toUpperCase() : "";
  const dmgLabel = VARIANT_DMG_TYPE_LABELS[dmgCode]?.[lang] ?? null;
  /** @type {Record<string, unknown>} */
  const injectableProps = {
    ...baseItem,
    ...inherits,
    baseName: baseItem.name,
    dmgType: dmgLabel,
    bonusAc: inherits.bonusAc,
    bonusWeapon: inherits.bonusWeapon,
    bonusWeaponAttack: inherits.bonusWeaponAttack,
    bonusWeaponDamage: inherits.bonusWeaponDamage,
    bonusWeaponCritDamage: inherits.bonusWeaponCritDamage,
    bonusSpellAttack: inherits.bonusSpellAttack,
    bonusSpellSaveDc: inherits.bonusSpellSaveDc,
    bonusSavingThrow: inherits.bonusSavingThrow,
  };

  const baseEntries = Array.isArray(baseItem.entries) ? structuredClone(baseItem.entries) : [];
  let appliedVariantEntries = false;

  const sortedInherits = Object.entries(inherits)
    .sort(([kA], [kB]) => Number(kB.includes("Remove")) - Number(kA.includes("Remove")));

  for (const [inheritedProperty, val] of sortedInherits) {
    switch (inheritedProperty) {
      case "nameRemove": {
        if (typeof val === "string" && val && typeof specificVariant.name === "string") {
          specificVariant.name = specificVariant.name.replace(new RegExp(escapeRegExpLiteral(val), "g"), "");
        }
        break;
      }
      case "namePrefix": {
        if (typeof val === "string" && typeof specificVariant.name === "string") {
          const curName = specificVariant.name;
          specificVariant.name = lang === "zh"
            ? `${val}${curName.length === 1 && val === "警戒" ? "之" : ""}${curName}`
            : `${val}${curName}`;
        }
        break;
      }
      case "nameSuffix": {
        if (typeof val === "string" && typeof specificVariant.name === "string") {
          specificVariant.name = `${specificVariant.name}${val}`;
        }
        break;
      }
      case "entries": {
        if (Array.isArray(val)) {
          const injected = /** @type {unknown[]} */ (
            walkStrings(structuredClone(val), s => applyPropertyPlaceholdersToString(s, injectableProps))
          );
          specificVariant.entries = [...injected, ...baseEntries];
          appliedVariantEntries = true;
        }
        break;
      }
      case "vulnerable":
      case "resist":
      case "immune":
        break;
      case "conditionImmune": {
        if (Array.isArray(val)) {
          const existing = Array.isArray(specificVariant.conditionImmune) ? specificVariant.conditionImmune : [];
          /** @type {unknown[]} */
          const next = [...existing];
          for (const item of val) {
            if (!next.some(x => deepEquals(x, item))) next.push(structuredClone(item));
          }
          specificVariant.conditionImmune = next;
        }
        break;
      }
      case "weightExpression":
      case "valueExpression": {
        if (typeof val === "string") {
          const evaluated = evaluateVariantExpression(val, baseItem, specificVariant);
          if (evaluated !== null) {
            if (inheritedProperty === "weightExpression") specificVariant.weight = evaluated;
            else specificVariant.value = evaluated;
          }
        }
        break;
      }
      case "weightMult": {
        if (typeof val === "number" && Number.isFinite(val) && typeof specificVariant.weight === "number") {
          specificVariant.weight = specificVariant.weight * val;
        }
        break;
      }
      case "valueMult": {
        if (typeof val === "number" && Number.isFinite(val) && typeof baseItem.value === "number") {
          specificVariant.value = baseItem.value * val;
        }
        break;
      }
      case "barding": {
        if (val) {
          specificVariant.bardingType = baseItem.type;
        }
        break;
      }
      case "propertyAdd": {
        if (Array.isArray(val)) {
          const curProps = Array.isArray(specificVariant.property) ? [...specificVariant.property] : [];
          const getPropUid = (/** @type {unknown} */ p) =>
            (p && typeof p === "object" && "uid" in p ? (/** @type {{ uid?: unknown }} */ (p)).uid : p);
          for (const item of val) {
            const uid = getPropUid(item);
            if (!curProps.some(existing => getPropUid(existing) === uid)) {
              curProps.push(structuredClone(item));
            }
          }
          specificVariant.property = curProps;
        }
        break;
      }
      case "propertyRemove": {
        if (Array.isArray(val) && Array.isArray(specificVariant.property)) {
          const getPropUid = (/** @type {unknown} */ p) =>
            (p && typeof p === "object" && "uid" in p ? (/** @type {{ uid?: unknown }} */ (p)).uid : p);
          const nextProps = specificVariant.property.filter(it => !val.includes(getPropUid(it)));
          if (nextProps.length > 0) specificVariant.property = nextProps;
          else delete specificVariant.property;
        }
        break;
      }
      default:
        specificVariant[inheritedProperty] = structuredClone(val);
        break;
    }
  }

  if (!appliedVariantEntries && Array.isArray(genericVariant.entries) && genericVariant.entries.length > 0) {
    const injected = /** @type {unknown[]} */ (
      walkStrings(structuredClone(genericVariant.entries), s => applyPropertyPlaceholdersToString(s, injectableProps))
    );
    specificVariant.entries = [...injected, ...baseEntries];
  }

  mergeVariantDamageTraits(specificVariant, inherits);

  if (genericVariant.hasFluff) specificVariant.hasFluff = genericVariant.hasFluff;
  if (genericVariant.hasFluffImages) specificVariant.hasFluffImages = genericVariant.hasFluffImages;
  if (!specificVariant.source && variantSource) {
    specificVariant.source = variantSource;
  }

  return specificVariant;
}
