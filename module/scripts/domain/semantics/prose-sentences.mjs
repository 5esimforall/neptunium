// @ts-check

import { flattenEntryStrings } from "../conversion-utils.mjs";

/** @typedef {import('../../../../types/rule-semantics.d.ts').SaveDamageMode} SaveDamageMode */

/**
 * Match Chinese "half damage on a successful save" phrasing while excluding non-damage halving (e.g. "豁免成功，速度减半").
 */
const HALF_SAVE_ZH_RE = /\{@actSaveSuccess\}[^。；]{0,16}(?:伤害)?(?:减半|一半)|成功[^。；]{0,24}?(?:伤害(?:值)?减半|伤害减少一半|(?:一半|半数)(?:的)?伤害|伤害[^。；]{0,6}一半|(?:原)?伤害的一半|受到一半)|成功(?:的话|时|者|则)?\s*[，,：:]?\s*(?:则|就)?\s*减半|成功(?:的话|时|者|则)?\s*[，,：:]?\s*(?:则|就)?\s*(?:仅|只)?(?:受|受到|承受)(?:一半|半数|半伤)(?:的)?(?:伤害)?|豁免成功\s*[，,：:]?\s*(?:则|就)?\s*(?:仅|只)?(?:受|受到|承受)?(?:一半|半数|半伤|伤害(?:值)?减半)/;

const FORMATTING_TAG_OPEN_RE = /\{@(?:b|i|u|s|bold|italic)\s+/i;
const EMBEDDED_HIGHER_BLOCK_RE = /^(?:升环施法(?:效应)?|高环施法(?:效应)?|使用更高环阶(?:的)?法术位|更高环阶|戏法强化|At Higher Levels|Using a Higher-Level Spell Slot|Cantrip Upgrade)/i;
const CANTRIP_UPGRADE_BLOCK_RE = /^(?:戏法强化|Cantrip Upgrade)/i;

/**
 * Unwrap purely visual formatting tags (`{@b ...}`, `{@i ...}`, `{@u ...}`, `{@s ...}`, `{@bold ...}`, `{@italic ...}`)
 * while preserving all semantic 5etools tags (`{@damage}`, `{@dice}`, `{@dc}`, `{@atk}`, `{@condition}`, etc.).
 * @param {string} str
 * @returns {string}
 */
export function unwrapFormattingTags(str) {
  if (typeof str !== "string" || !str) return "";
  let current = str;
  for (let pass = 0; pass < 4; pass += 1) {
    let changed = false;
    let out = "";
    let cursor = 0;
    while (cursor < current.length) {
      const rest = current.slice(cursor);
      const match = FORMATTING_TAG_OPEN_RE.exec(rest);
      if (!match) {
        out += rest;
        break;
      }
      const openIdx = cursor + match.index;
      const bodyStart = openIdx + match[0].length;
      let depth = 0;
      let pos = openIdx;
      while (pos < current.length) {
        const ch = current[pos];
        if (ch === "{") depth += 1;
        else if (ch === "}") {
          depth -= 1;
          if (depth === 0) break;
        }
        pos += 1;
      }
      if (depth !== 0) {
        out += rest;
        break;
      }
      out += current.slice(cursor, openIdx) + current.slice(bodyStart, pos);
      cursor = pos + 1;
      changed = true;
    }
    current = out;
    if (!changed) break;
  }
  return current;
}

/**
 * Determine save damage scaling semantics (`"full"` | `"half"` | `"none"`) from English or Chinese 5etools prose.
 * @param {string} str
 * @returns {SaveDamageMode}
 */
export function detectSaveDamageMode(str) {
  if (!str) return "none";

  if (
    /\bdamage plus [^.!?:]+ damage, and the target must succeed\b/i.test(str)
    || /\bdamage\. (?:If the target is a creature, it|The target) must succeed\b/i.test(str)
  ) {
    return "full";
  }

  if (
    /\{@actSaveSuccess\}\s*half\b/i.test(str)
    || /\bhalf (?:as much |the )?(?:of that )?damage\b/i.test(str)
    || HALF_SAVE_ZH_RE.test(str)
  ) {
    return "half";
  }

  return "none";
}

/**
 * Split a string into sentences outside `{@...}` tags, avoiding splits inside decimals and abbreviations.
 * Supports both English (`.`, `!`, `?`) and Chinese (`。`, `！`, `？`) sentence terminators.
 * @param {string} str
 * @returns {string[]}
 */
export function splitSentences(str) {
  if (!str || typeof str !== "string") return [];
  /** @type {string[]} */
  const out = [];
  let braceDepth = 0;
  let start = 0;

  for (let i = 0; i < str.length; i += 1) {
    const ch = str[i];
    if (ch === "{") {
      braceDepth += 1;
      continue;
    }
    if (ch === "}" && braceDepth > 0) {
      braceDepth -= 1;
      continue;
    }
    if (braceDepth === 0 && (ch === "。" || ch === "！" || ch === "？")) {
      const chunk = str.slice(start, i + 1).trim();
      if (chunk) out.push(chunk);
      start = i + 1;
      while (start < str.length && /\s/.test(str[start])) start += 1;
      i = start - 1;
      continue;
    }
    if (braceDepth === 0 && (ch === "." || ch === "!" || ch === "?")) {
      const prev = i > 0 ? str[i - 1] : "";
      const next = i + 1 < str.length ? str[i + 1] : "";
      if (ch === "." && /\d/.test(prev) && /\d/.test(next)) continue;
      if (ch === "." && /\s/.test(next)) {
        const prefix = str.slice(Math.max(0, i - 3), i + 1);
        if (/\bft\.$/i.test(prefix) || /\bst\.$/i.test(prefix) || /\bvs\.$/i.test(prefix)) continue;
      }
      if (i + 1 === str.length || /\s/.test(next)) {
        const chunk = str.slice(start, i + 1).trim();
        if (chunk) out.push(chunk);
        start = i + 1;
        while (start < str.length && /\s/.test(str[start])) start += 1;
        i = start - 1;
      }
    }
  }

  const tail = str.slice(start).trim();
  if (tail) out.push(tail);
  return out;
}

/**
 * Split an entry string into sentences and re-join multi-sentence context for attacks and saves.
 * Keeps standalone conditional follow-up sentences separate so conditional extra damage splits into a manual button.
 * @param {string} strEntry
 * @returns {string[]}
 */
export function groupProseSentences(strEntry) {
  const sentences = splitSentences(strEntry);
  /** @type {string[]} */
  const accum = [];

  for (const sentence of sentences) {
    if (!accum.length) {
      accum.push(sentence);
      continue;
    }
    const prev = accum[accum.length - 1];
    if (
      /^(?:\{@atk |\{@atkr |(?:近战|远程)(?:武器|法术)?攻击)/.test(prev)
      && !/\{@h\b|\{@hom\b|(?:命中|击中)(?:时|后)?[：:，,]/.test(prev)
    ) {
      accum[accum.length - 1] = `${prev} ${sentence}`;
      continue;
    }
    if (
      /^On (?:a )?fail(?:ure|ed)?\b/i.test(sentence)
      || /^(?:豁免)?失败(?:时|则|者|[：:，,])/.test(sentence)
      || /\{@actSaveFail(?: [^}]+)?\}/.test(sentence)
      || /\{@actSaveFailBy(?: [^}]+)?\}/.test(sentence)
      || sentence.startsWith("{@actSavePass}")
      || sentence.startsWith("{@actSaveSuccess}")
      || sentence.startsWith("{@actSaveSuccessOrFail}")
      || sentence.startsWith("{@h}")
      || /^(?:命中|击中)(?:时|后)?[：:，,]/.test(sentence)
    ) {
      const sep = /[\u4e00-\u9fff。！？]$/.test(prev) ? "" : " ";
      accum[accum.length - 1] = `${prev}${sep}${sentence}`;
      continue;
    }
    accum.push(sentence);
  }

  return accum;
}

/**
 * Determine whether a prose line describes 5th/11th/17th-level cantrip scaling.
 * @param {string} str
 * @returns {boolean}
 */
function isCantripScalingLine(str) {
  if (/\bwhen you reach 5th level\b/i.test(str) || /\bAt 5th level,/i.test(str)) {
    return true;
  }
  if (/到达\s*5\s*级时/.test(str)) {
    return true;
  }
  return /(?:到达|达到|升至|在)\s*第?\s*5\s*级(?:时|[（(])/.test(str)
    && /(?:11\s*级|17\s*级|\d+[dD]\d+)/.test(str);
}

/**
 * Partition spell entries into main prose strings, optional cantrip-scaling prose,
 * and embedded higher-level blocks (e.g. `升环施法` inside `entries`).
 * @param {unknown} entries
 * @param {unknown} [entriesHigherLevel]
 * @returns {{ strsMain: string[], strCantripScaling: string | null, embeddedHigherEntries: unknown[] }}
 */
export function partitionSpellEntryStrings(entries, entriesHigherLevel = null) {
  /** @type {string[]} */
  const strsMain = [];
  /** @type {string | null} */
  let strCantripScaling = null;
  /** @type {unknown[]} */
  const embeddedHigherEntries = [];

  const nodes = Array.isArray(entries) ? entries : (entries ? [entries] : []);
  for (const node of nodes) {
    if (node && typeof node === "object" && !Array.isArray(node)) {
      const obj = /** @type {Record<string, unknown>} */ (node);
      const blockTitle = [
        typeof obj.name === "string" ? obj.name.trim() : "",
        typeof obj.ENG_name === "string" ? obj.ENG_name.trim() : "",
      ].find(t => EMBEDDED_HIGHER_BLOCK_RE.test(t));

      if (blockTitle) {
        const blockStrs = flattenEntryStrings(obj.entries ?? obj).map(unwrapFormattingTags);
        const joined = blockStrs.join(" ").trim();
        if (CANTRIP_UPGRADE_BLOCK_RE.test(blockTitle) || (joined && isCantripScalingLine(joined))) {
          if (strCantripScaling === null && joined) {
            strCantripScaling = joined;
          }
        } else {
          embeddedHigherEntries.push(node);
        }
        continue;
      }
    }

    for (const rawStr of flattenEntryStrings(node)) {
      const str = unwrapFormattingTags(rawStr);
      if (isCantripScalingLine(str)) {
        if (strCantripScaling === null) strCantripScaling = str;
      } else {
        strsMain.push(str);
      }
    }
  }

  if (strCantripScaling === null && entriesHigherLevel) {
    const hiNodes = Array.isArray(entriesHigherLevel) ? entriesHigherLevel : [entriesHigherLevel];
    for (const hiNode of hiNodes) {
      if (hiNode && typeof hiNode === "object" && !Array.isArray(hiNode)) {
        const hiObj = /** @type {Record<string, unknown>} */ (hiNode);
        const hiTitle = String(hiObj.name ?? hiObj.ENG_name ?? "").trim();
        if (CANTRIP_UPGRADE_BLOCK_RE.test(hiTitle)) {
          const joined = flattenEntryStrings(hiObj.entries ?? hiObj).map(unwrapFormattingTags).join(" ").trim();
          if (joined) {
            strCantripScaling = joined;
            break;
          }
        }
      }
      for (const rawHi of flattenEntryStrings(hiNode)) {
        const str = unwrapFormattingTags(rawHi);
        if (isCantripScalingLine(str)) {
          strCantripScaling = str;
          break;
        }
      }
      if (strCantripScaling !== null) break;
    }
  }

  return { strsMain, strCantripScaling, embeddedHigherEntries };
}
