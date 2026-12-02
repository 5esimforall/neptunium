// @ts-check

import { flattenEntryStrings, getDamageTypesFromText } from "../conversion-utils.mjs";
import { VALID_DAMAGE_TYPES, ZH_DAMAGE_TYPE_MAP, normalizeDamageTypeToken } from "../dnd5e/dnd5e-rules.mjs";
import { unwrapFormattingTags } from "./prose-sentences.mjs";

/** @typedef {import('../../../../types/rule-semantics.d.ts').CantripScalingRuleIr} CantripScalingRuleIr */
/** @typedef {import('../../../../types/rule-semantics.d.ts').SpellScalingRuleIr} SpellScalingRuleIr */

const ZH_SCALING_DAMAGE_WORDS = Object.keys(ZH_DAMAGE_TYPE_MAP)
  .filter(k => !k.includes("生命") && k !== "治疗")
  .sort((a, b) => b.length - a.length)
  .join("|");
const ZH_UPCAST_METRIC = `(?:基础|初始|后续|额外|${ZH_SCALING_DAMAGE_WORDS})?(?:伤害|治疗量?|临时生命值|生命值)`;
const ZH_UPCAST_VERB = "(?:便|就|均|各|都|便各|就都|也会|也)?(?:增加|提高|提升|额外(?:造成|受到|恢复|回复|获得)|多(?:造成|恢复|获得))";
const ZH_UPCAST_DICE = "(?:\\{@(?:damage|dice)\\s+(?<tagDice>[^|}]+)(?:\\|[^}]+)?\\}|(?<bareDice>[1-9]\\d*\\s*[dD]\\s*\\d+))";
const RE_ZH_UPCAST_METRIC_DICE = new RegExp(`${ZH_UPCAST_METRIC}[^。；，,]{0,24}?${ZH_UPCAST_VERB}(?:至多|最多)?\\s*${ZH_UPCAST_DICE}`, "g");
const RE_ZH_UPCAST_VERB_DICE_METRIC = new RegExp(`${ZH_UPCAST_VERB}(?:至多|最多)?\\s*${ZH_UPCAST_DICE}\\s*点?(?:的)?${ZH_UPCAST_METRIC}`, "g");
const RE_ZH_UPCAST_FLAT = new RegExp(`${ZH_UPCAST_METRIC}(?![源头])[^。；，,]{0,24}?${ZH_UPCAST_VERB}\\s*(?<amount>\\d+)\\s*点?(?!\\s*[dD\\d尺英米分小天轮回个名环倍%])`, "g");
const RE_ZH_UPCAST_TYPE = new RegExp(`(${ZH_SCALING_DAMAGE_WORDS})(?:伤害)?`, "g");

/**
 * Extract pure upcast scaling rules from `entriesHigherLevel` without mutating clauses.
 * @param {unknown} entriesHigherLevel
 * @returns {SpellScalingRuleIr[]}
 */
export function extractSpellUpcastScaling(entriesHigherLevel) {
  if (!entriesHigherLevel) return [];
  const strs = flattenEntryStrings(entriesHigherLevel).map(unwrapFormattingTags);
  if (!strs.length) return [];

  /** @type {SpellScalingRuleIr[]} */
  const rules = [];
  const reHigherLevel = /\{@(?:scaledice|scaledamage)\s+(?<text>[^}]+)\}/gi;
  const resAdditionalNumber = [
    /\badditional (?<addPerLevel>\d+) for each (?:spell )?(?:slot )?level\b/gi,
    /\bincreases? by (?<addPerLevel>\d+) for each (?:spell )?(?:slot )?level\b/gi,
  ];
  const reEnDiceUpcast = [
    /(?:increases?|grows?)\s+by\s+\{@(?:damage|dice)\s+(?<inc>[^|}]+)(?:\|[^}]+)?\}[^.!?]{0,45}\bfor\s+(?<step>each|every\s+two)\s+(?:spell\s+)?(?:slot\s+)?levels?\b/gi,
    /\b(?:extra|additional)\s+\{@(?:damage|dice)\s+(?<inc>[^|}]+)(?:\|[^}]+)?\}[^.!?]{0,45}\bfor\s+(?<step>each|every\s+two)\s+(?:spell\s+)?(?:slot\s+)?levels?\b/gi,
  ];

  for (const str of strs) {
    const scalesBothInitialAndOngoing = /(?:initial|first)\s+damage\s+and\s+(?:the\s+)?(?:subsequent|ongoing|secondary|later)|both\s+(?:the\s+)?(?:initial|temporary)|初始伤害(?:和|与|及)(?:后续|持续|对|沿)|包括初始伤害(?:和|与|及)/i.test(str);
    const initialOnly = !scalesBothInitialAndOngoing && /\b(?:initial|first)\s+damage\b|初始伤害|第一阶段/i.test(str);
    const zhStr = str.replace(
      /\{@variantrule\s+([^|}]+)(?:\|[^|}]*)?(?:\|([^}]+))?\}/gi,
      (_, base, disp) => (disp || base).trim(),
    );
    const damageTypes = getDamageTypesFromText(zhStr);
    for (const zhTypeMatch of zhStr.matchAll(RE_ZH_UPCAST_TYPE)) {
      const mapped = normalizeDamageTypeToken(zhTypeMatch[1]);
      if (VALID_DAMAGE_TYPES.has(mapped) && !damageTypes.includes(mapped)) {
        damageTypes.push(mapped);
      }
    }

    let foundTagRuleInStr = false;
    for (const m of str.matchAll(reHigherLevel)) {
      const text = m.groups?.text ?? "";
      if (/#\$|\$#/.test(text)) continue;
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
        foundTagRuleInStr = true;
        rules.push({
          kind: "flat",
          mode,
          amount: trimmedInc,
          damageTypes,
          ...(initialOnly ? { initialOnly: true } : {}),
        });
        continue;
      }

      const mDice = /^(\d*)\s*[dD]\s*(\d+)$/.exec(trimmedInc);
      if (mDice) {
        foundTagRuleInStr = true;
        rules.push({
          kind: "dice",
          mode,
          diceCount: Number(mDice[1] || "1"),
          diceFace: Number(mDice[2]),
          baseExpr: expBase,
          damageTypes,
          ...(initialOnly ? { initialOnly: true } : {}),
        });
        continue;
      }

      foundTagRuleInStr = true;
      rules.push({
        kind: "formula",
        mode: "",
        formula: trimmedInc,
        baseExpr: expBase,
        damageTypes,
        ...(initialOnly ? { initialOnly: true } : {}),
      });
    }

    for (const re of resAdditionalNumber) {
      for (const m of str.matchAll(re)) {
        const addPerLevel = m.groups?.addPerLevel ?? "";
        if (!addPerLevel) continue;
        foundTagRuleInStr = true;
        rules.push({
          kind: "flat",
          mode: "whole",
          amount: addPerLevel,
          damageTypes,
          ...(initialOnly ? { initialOnly: true } : {}),
        });
      }
    }

    if (!foundTagRuleInStr && !/#\$|\$#/.test(str)) {
      for (const re of reEnDiceUpcast) {
        re.lastIndex = 0;
        for (const m of str.matchAll(re)) {
          const inc = (m.groups?.inc ?? "").trim();
          const mode = /two/i.test(m.groups?.step ?? "") ? "half" : "whole";
          if (inc && !Number.isNaN(Number(inc))) {
            foundTagRuleInStr = true;
            rules.push({
              kind: "flat",
              mode,
              amount: inc,
              damageTypes,
              ...(initialOnly ? { initialOnly: true } : {}),
            });
            continue;
          }
          const mDice = /^(\d*)\s*[dD]\s*(\d+)$/.exec(inc);
          if (mDice) {
            foundTagRuleInStr = true;
            rules.push({
              kind: "dice",
              mode,
              diceCount: Number(mDice[1] || "1"),
              diceFace: Number(mDice[2]),
              baseExpr: "",
              damageTypes,
              ...(initialOnly ? { initialOnly: true } : {}),
            });
          }
        }
      }
    }

    if (!foundTagRuleInStr && !/#\$|\$#/.test(zhStr) && /(?:伤害|治疗量?|生命值|临时生命值)/.test(zhStr)) {
      const hasHalfCue = /每(?:(?:使用|以)?比[^。；，,]{0,8}高|高出?[^。；，,]{0,6}|提升|升|超出|高于[^。；，,]{0,6})(?:两|2)\s*(?:个)?(?:法术位)?(?:环阶?|级)/.test(zhStr);
      const hasWholeCue = /每(?:(?:使用|以)?比[^。；，,]{0,8}高|高出?[^。；，,]{0,6}|提升|升|以高|超过[^。；，,]{0,6}|高于[^。；，,]{0,6})\s*(?:一|1)?\s*(?:个)?(?:法术位)?(?:环阶?|级)|(?:每个?|每使用一个|每超过)\s*[0-9一二三四五六七八九]\s*(?:环|级)|(?:每个?|每使用一个)高于\s*[0-9一二三四五六七八九]\s*(?:环|级)|[0-9一二三四五六七八九]\s*(?:环|级)以上的每个?(?:法术位)?(?:环阶?)?/.test(zhStr);
      if (!hasHalfCue && !hasWholeCue) continue;
      const mode = hasHalfCue ? "half" : "whole";

      let foundZhDice = false;
      const pushDiceMatches = (/** @type {RegExp} */ rx) => {
        rx.lastIndex = 0;
        for (const m of zhStr.matchAll(rx)) {
          const rawDice = (m.groups?.tagDice ?? m.groups?.bareDice ?? "").trim();
          const mDice = /^(\d*)\s*[dD]\s*(\d+)$/.exec(rawDice);
          if (!mDice) continue;
          foundZhDice = true;
          rules.push({
            kind: "dice",
            mode,
            diceCount: Number(mDice[1] || "1"),
            diceFace: Number(mDice[2]),
            baseExpr: "",
            damageTypes,
            ...(initialOnly ? { initialOnly: true } : {}),
          });
        }
      };

      pushDiceMatches(RE_ZH_UPCAST_METRIC_DICE);
      if (!foundZhDice) {
        pushDiceMatches(RE_ZH_UPCAST_VERB_DICE_METRIC);
      }
      if (!foundZhDice) {
        RE_ZH_UPCAST_FLAT.lastIndex = 0;
        for (const m of zhStr.matchAll(RE_ZH_UPCAST_FLAT)) {
          const amount = m.groups?.amount ?? "";
          if (!amount) continue;
          const flatTypes = [...damageTypes];
          if (flatTypes.length > 0 && /临时生命值/.test(zhStr) && !flatTypes.includes("temphp")) {
            flatTypes.push("temphp");
          }
          rules.push({
            kind: "flat",
            mode,
            amount,
            damageTypes: flatTypes,
            ...(initialOnly ? { initialOnly: true } : {}),
          });
        }
      }
    }
  }

  return rules;
}

/**
 * Extract pure cantrip scaling delta from cantrip prose, `entriesHigherLevel`, or `scalingLevelDice`.
 * @param {{
 *   strCantripScaling: string | null,
 *   scalingLevelDice?: unknown,
 *   entriesHigherLevel?: unknown,
 * }} params
 * @returns {CantripScalingRuleIr | null}
 */
export function extractSpellCantripScaling({ strCantripScaling, scalingLevelDice, entriesHigherLevel }) {
  let candidateStr = strCantripScaling ? unwrapFormattingTags(strCantripScaling) : null;
  if (!candidateStr && entriesHigherLevel) {
    const hiStrs = flattenEntryStrings(entriesHigherLevel).map(unwrapFormattingTags);
    const hasCantripHeader = Array.isArray(entriesHigherLevel) && entriesHigherLevel.some(
      e => e && typeof e === "object" && /^(?:戏法强化|Cantrip Upgrade)/i.test(String((/** @type {Record<string, unknown>} */ (e)).name ?? (/** @type {Record<string, unknown>} */ (e)).ENG_name ?? "")),
    );
    candidateStr = hiStrs.find(s => /(?:when you reach 5th level|At 5th level,|(?:到达|达到|升至|在)\s*第?\s*5\s*级)/i.test(s))
      ?? (hasCantripHeader ? hiStrs.join(" ") : null);
  }

  if (candidateStr && !/#\$|\$#/.test(candidateStr)) {
    /** @type {string[]} */
    const diceTiers = [];
    const tierRx = /[（(]\s*(?:\{@(?:damage|dice)\s+(?<diceTag>[^|}]+)(?:\|[^}]+)?\}|(?<bareDice>\d+\s*[dD]\s*\d+))[^)）]*[)）]/g;
    for (const m of candidateStr.matchAll(tierRx)) {
      const dt = (m.groups?.diceTag ?? m.groups?.bareDice ?? "").trim();
      if (dt) diceTiers.push(dt);
    }

    if (diceTiers.length === 2) {
      const mFirst = /(?:^|[^(（])\{@(?:damage|dice) (?<dice>[^|}]+)(?:\|[^}]+)?\}(?:[^)）]|$)/.exec(candidateStr);
      if (mFirst?.groups?.dice) diceTiers.unshift(mFirst.groups.dice.trim());
    }

    if (diceTiers.length >= 3) {
      const mTier2 = /^(\d+)\s*[dD]\s*(\d+)/.exec(diceTiers[diceTiers.length - 2]);
      const mTier3 = /^(\d+)\s*[dD]\s*(\d+)/.exec(diceTiers[diceTiers.length - 1]);
      if (mTier2 && mTier3) {
        const diff = Number(mTier3[1]) - Number(mTier2[1]);
        if (diff > 0) {
          return { mode: "whole", diceDelta: diff };
        }
      }
    }

    if (/(?:5\s*级|5th level)/i.test(candidateStr)) {
      const mZhDelta = /(?:增加|提高|提升)\s*(?:\{@(?:damage|dice)\s+(?<c1>\d+)\s*[dD]\s*\d+(?:\|[^}]+)?\}|(?<c2>\d+)\s*[dD]\s*\d+)/.exec(candidateStr);
      if (mZhDelta?.groups) {
        const diff = Number(mZhDelta.groups.c1 || mZhDelta.groups.c2);
        if (diff > 0) {
          return { mode: "whole", diceDelta: diff };
        }
      }
      const mZhDiceCount = /(?:再?各|分别)?(?:增加|提高|提升)\s*(?<cnt>\d+)\s*(?:颗|枚|个)骰/.exec(candidateStr);
      if (mZhDiceCount?.groups?.cnt) {
        const diff = Number(mZhDiceCount.groups.cnt);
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
