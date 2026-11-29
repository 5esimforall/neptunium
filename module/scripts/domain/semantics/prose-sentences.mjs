// @ts-check

import { flattenEntryStrings } from "../conversion-utils.mjs";

/** @typedef {import('../../../../types/rule-semantics.d.ts').SaveDamageMode} SaveDamageMode */

/**
 * Determine save damage scaling semantics (`"full"` | `"half"` | `"none"`) from English 5etools prose.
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
    || /\bhalf (?:as much )?damage\b/i.test(str)
  ) {
    return "half";
  }

  return "none";
}

/**
 * Split a string into sentences outside `{@...}` tags, avoiding splits inside decimals and abbreviations.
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
    if (/^(?:\{@atk |\{@atkr )/.test(prev) && !/\{@h\b|\{@hom\b/.test(prev)) {
      accum[accum.length - 1] = `${prev} ${sentence}`;
      continue;
    }
    if (
      /^On (?:a )?fail(?:ure|ed)?\b/i.test(sentence)
      || /\{@actSaveFail(?: [^}]+)?\}/.test(sentence)
      || /\{@actSaveFailBy(?: [^}]+)?\}/.test(sentence)
      || sentence.startsWith("{@actSavePass}")
      || sentence.startsWith("{@actSaveSuccessOrFail}")
      || sentence.startsWith("{@h}")
    ) {
      accum[accum.length - 1] = `${prev} ${sentence}`;
      continue;
    }
    accum.push(sentence);
  }

  return accum;
}

/**
 * Partition spell entries into main prose strings and optional cantrip-scaling prose.
 * @param {unknown} entries
 * @returns {{ strsMain: string[], strCantripScaling: string | null }}
 */
export function partitionSpellEntryStrings(entries) {
  const flat = flattenEntryStrings(entries);
  /** @type {string[]} */
  const strsMain = [];
  /** @type {string | null} */
  let strCantripScaling = null;

  for (const str of flat) {
    if (/\bwhen you reach 5th level\b/i.test(str) || /\bAt 5th level,/i.test(str)) {
      if (strCantripScaling === null) strCantripScaling = str;
    } else {
      strsMain.push(str);
    }
  }

  return { strsMain, strCantripScaling };
}
