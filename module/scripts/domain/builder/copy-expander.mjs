// @ts-check

import { normalizeKeyPart } from "../identity.mjs";

/** @typedef {import('../../../../types/fiveetools.d.ts').LibraryKind} LibraryKind */
/** @typedef {import('../../../../types/fiveetools.d.ts').LoadedMonsterRecord} LoadedMonsterRecord */
/** @typedef {import('../../../../types/fiveetools.d.ts').Raw5etoolsMonster} Raw5etoolsMonster */
/** @typedef {import('../../../../types/fiveetools.d.ts').Raw5etoolsMonsterTemplate} Raw5etoolsMonsterTemplate */
/** @typedef {import('../../../../types/snapshot.d.ts').PairingAuditRow} PairingAuditRow */

const COPY_ENTRY_PROPS = [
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
]);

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
 * Apply Plutonium `DataUtil.generic.copyApplier.getCopy` onto one child entity from its resolved parent.
 * @param {Record<string, unknown>} copyFrom
 * @param {Record<string, unknown>} copyToInput
 * @param {Map<string, Raw5etoolsMonsterTemplate>} templateMap
 * @returns {Record<string, unknown>}
 */
function applyCopyMerge(copyFrom, copyToInput, templateMap) {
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

  for (const k of Object.keys(copyFrom)) {
    if (copyTo[k] === null) {
      delete copyTo[k];
      continue;
    }
    if (copyTo[k] == null) {
      if (MERGE_REQUIRES_PRESERVE_BASE.has(k)) {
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

  copyTo._isCopy = true;
  delete copyTo._copy;
  return copyTo;
}

/**
 * Generic 5etools `_copy` / `_mod` / `_templates` expander usable for monsters, items, feats, races, and more.
 * Resolves multi-level inheritance recursively, detects cycles and missing parents, and avoids mutating inputs.
 * @template {{ raw: Record<string, unknown> & { name?: string, ENG_name?: string, source?: string, _copy?: any }, library: "english" | LibraryKind, sourceMeta?: any }} T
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
    const raw = records[i]?.raw;
    if (!raw?.source) continue;
    const keys = new Set();
    if (raw.ENG_name) keys.add(pairKey(raw.source, raw.ENG_name));
    if (raw.name) keys.add(pairKey(raw.source, raw.name));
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

    const raw = records[index]?.raw;
    if (!raw) {
      /** @type {{ ok: false, reason: string }} */
      const fail = { ok: false, reason: "missing-name-or-source" };
      resolved.set(index, fail);
      return fail;
    }

    if (!raw._copy) {
      /** @type {{ ok: true, raw: Record<string, unknown> }} */
      const ok = { ok: true, raw: structuredClone(raw) };
      resolved.set(index, ok);
      return ok;
    }

    const copySpec = raw._copy;
    const parentSource = typeof copySpec.source === "string" ? copySpec.source : "";
    const parentCandidates = [];
    if (typeof copySpec.ENG_name === "string" && copySpec.ENG_name.trim()) {
      parentCandidates.push(pairKey(parentSource, copySpec.ENG_name));
    }
    if (typeof copySpec.name === "string" && copySpec.name.trim()) {
      parentCandidates.push(pairKey(parentSource, copySpec.name));
    }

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

    const merged = applyCopyMerge(parentResult.raw, raw, templateMap);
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
      skipped.push({
        library: rec.library,
        source: rec.raw?.source ?? "",
        prop: entityProp,
        chineseName: rec.library === "english" ? "" : (rec.raw?.name ?? ""),
        englishName: rec.library === "english" ? (rec.raw?.name ?? "") : (rec.raw?.ENG_name ?? ""),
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
