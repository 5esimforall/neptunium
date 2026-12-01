// @ts-check

import { normalizeKeyPart } from "../identity.mjs";

const SIZE_TO_MULT = { L: 2, H: 3, G: 4 };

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
export function deepEquals(a, b) {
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
export function abilityModNumber(rawScore) {
  const num = Number(rawScore);
  if (!Number.isFinite(num)) return 0;
  return Math.floor((num - 10) / 2);
}

/**
 * Compute CR-derived proficiency bonus (`Parser.crToPb` equivalent).
 * @param {unknown} rawCr
 * @returns {number}
 */
export function crToPb(rawCr) {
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
export function crToXpApprox(rawCr) {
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
export function getMonsterShortName(mon, isTitleCase = false) {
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
export function walkStrings(value, fn) {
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
export function resolveCopyVariables(obj, ent) {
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
export function replaceOutsideOrInsideTags(str, re, withStr, isTagInsensitive) {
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
 * Read a nested value by path array safely.
 * @param {Record<string, unknown>} root
 * @param {readonly string[]} pathParts
 * @returns {unknown}
 */
export function getAtPath(root, pathParts) {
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
export function setAtPath(root, pathParts, value) {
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
export function deleteAtPath(root, pathParts) {
  if (pathParts.length === 0) return;
  const parent = pathParts.length === 1 ? root : getAtPath(root, pathParts.slice(0, -1));
  if (parent && typeof parent === "object") {
    delete /** @type {Record<string, unknown>} */ (parent)[pathParts[pathParts.length - 1]];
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
