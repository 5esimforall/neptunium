// @ts-check

import { flattenEntryStrings, getDamageTypesFromText } from "../conversion-utils.mjs";

/** @typedef {import('../../../../types/rule-semantics.d.ts').CantripScalingRuleIr} CantripScalingRuleIr */
/** @typedef {import('../../../../types/rule-semantics.d.ts').SpellScalingRuleIr} SpellScalingRuleIr */

/**
 * Extract pure upcast scaling rules from `entriesHigherLevel` without mutating clauses.
 * @param {unknown} entriesHigherLevel
 * @returns {SpellScalingRuleIr[]}
 */
export function extractSpellUpcastScaling(entriesHigherLevel) {
  if (!entriesHigherLevel) return [];
  const strs = flattenEntryStrings(entriesHigherLevel);
  if (!strs.length) return [];

  /** @type {SpellScalingRuleIr[]} */
  const rules = [];
  const reHigherLevel = /\{@(?:scaledice|scaledamage) (?<text>[^}]+)\}/gi;
  const resAdditionalNumber = [
    /\badditional (?<addPerLevel>\d+) for each (?:spell )?(?:slot )?level\b/gi,
    /\bincreases? by (?<addPerLevel>\d+) for each (?:spell )?(?:slot )?level\b/gi,
  ];

  for (const str of strs) {
    const damageTypes = getDamageTypesFromText(str);
    for (const m of str.matchAll(reHigherLevel)) {
      const text = m.groups?.text ?? "";
      const [expBase = "", progression = "", addPerProgress = ""] = text.split("|");
      let delta = 1;
      const progNums = [...progression.matchAll(/\d+/g)].map(x => Number(x[0])).sort((a, b) => a - b);
      if (progNums.length >= 2) {
        const span = progNums[1] - progNums[0];
        if (span === 2 || /\bevery two slot levels\b/i.test(str)) delta = 2;
      } else if (/\bevery two slot levels\b/i.test(str)) {
        delta = 2;
      }
      const mode = delta === 1 ? "whole" : "half";
      const trimmedInc = addPerProgress.trim();

      if (trimmedInc && !Number.isNaN(Number(trimmedInc))) {
        rules.push({
          kind: "flat",
          mode,
          amount: trimmedInc,
          damageTypes,
        });
        continue;
      }

      const mDice = /^(\d*)\s*[dD]\s*(\d+)$/.exec(trimmedInc);
      if (mDice) {
        rules.push({
          kind: "dice",
          mode,
          diceCount: Number(mDice[1] || "1"),
          diceFace: Number(mDice[2]),
          baseExpr: expBase,
          damageTypes,
        });
        continue;
      }

      rules.push({
        kind: "formula",
        mode: "",
        formula: trimmedInc,
        baseExpr: expBase,
        damageTypes,
      });
    }

    for (const re of resAdditionalNumber) {
      for (const m of str.matchAll(re)) {
        const addPerLevel = m.groups?.addPerLevel ?? "";
        if (!addPerLevel) continue;
        rules.push({
          kind: "flat",
          mode: "whole",
          amount: addPerLevel,
          damageTypes,
        });
      }
    }
  }

  return rules;
}

/**
 * Extract pure cantrip scaling delta from cantrip prose or `scalingLevelDice`.
 * @param {{
 *   strCantripScaling: string | null,
 *   scalingLevelDice?: unknown,
 * }} params
 * @returns {CantripScalingRuleIr | null}
 */
export function extractSpellCantripScaling({ strCantripScaling, scalingLevelDice }) {
  if (strCantripScaling) {
    /** @type {string[]} */
    const diceTiers = [];
    strCantripScaling.replace(/\(\{@(?:damage|dice) (?<diceMain>[^|}]+)(?:\|[^}]+)?\}/g, (...args) => {
      const groups = args[args.length - 1];
      if (groups?.diceMain) diceTiers.push(groups.diceMain.trim());
      return "";
    });

    if (diceTiers.length === 2) {
      const mFirst = /(?:^|[^(])\{@(?:damage|dice) (?<dice>[^|}]+)(?:\|[^}]+)?\}(?:[^)]|$)/.exec(strCantripScaling);
      if (mFirst?.groups?.dice) diceTiers.unshift(mFirst.groups.dice.trim());
    }

    if (diceTiers.length === 3) {
      const mTier2 = /^(\d+)\s*[dD]\s*(\d+)/.exec(diceTiers[1]);
      const mTier3 = /^(\d+)\s*[dD]\s*(\d+)/.exec(diceTiers[2]);
      if (mTier2 && mTier3) {
        const diff = Number(mTier3[1]) - Number(mTier2[1]);
        if (diff > 0) {
          return { mode: "whole", diceDelta: diff };
        }
      }
    }
  }

  if (scalingLevelDice) {
    const entries = Array.isArray(scalingLevelDice) ? scalingLevelDice : [scalingLevelDice];
    const first = entries[0] && typeof entries[0] === "object" ? /** @type {Record<string, unknown>} */ (entries[0]) : null;
    const table = first?.scaling && typeof first.scaling === "object" ? /** @type {Record<string, unknown>} */ (first.scaling) : null;
    const baseStr = typeof table?.["1"] === "string" ? table["1"] : "";
    const tier5Str = typeof table?.["5"] === "string" ? table["5"] : "";
    const mBase = /^(\d+)\s*[dD]\s*(\d+)/.exec(baseStr);
    const m5 = /^(\d+)\s*[dD]\s*(\d+)/.exec(tier5Str);
    if (mBase && m5 && mBase[2] === m5[2]) {
      const diff = Number(m5[1]) - Number(mBase[1]);
      if (diff > 0) {
        return { mode: "whole", diceDelta: diff };
      }
    }
  }

  return null;
}
