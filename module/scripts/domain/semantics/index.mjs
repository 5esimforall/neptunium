// @ts-check

import { flattenEntryStrings } from "../conversion-utils.mjs";
import {
  detectUnconditionalOnHitSave,
  extractAttackHeader,
  extractSavingThrow,
  extractStandardConditions,
  extractTargetArea,
} from "./attack-save-target.mjs";
import {
  extractDamageClauses,
  isConditionalChineseRider,
  isConditionalEnglishRider,
  parseExpressionToTerms,
} from "./damage-clauses.mjs";
import { detectSaveDamageMode, groupProseSentences, partitionSpellEntryStrings, splitSentences } from "./prose-sentences.mjs";
import { extractSpellCantripScaling, extractSpellUpcastScaling } from "./scaling.mjs";

/** @typedef {import('../../../../types/fiveetools.d.ts').Raw5etoolsMonsterEntry} Raw5etoolsMonsterEntry */
/** @typedef {import('../../../../types/fiveetools.d.ts').Raw5etoolsSpell} Raw5etoolsSpell */
/** @typedef {import('../../../../types/rule-semantics.d.ts').RuleSemanticsIr} RuleSemanticsIr */

export {
  detectSaveDamageMode,
  detectUnconditionalOnHitSave,
  extractAttackHeader,
  extractDamageClauses,
  extractSavingThrow,
  extractSpellCantripScaling,
  extractSpellUpcastScaling,
  extractStandardConditions,
  extractTargetArea,
  groupProseSentences,
  isConditionalChineseRider,
  isConditionalEnglishRider,
  parseExpressionToTerms,
  partitionSpellEntryStrings,
  splitSentences,
};

/**
 * Create an empty Foundry-agnostic `RuleSemanticsIr` record (for `zh-only` safe degradation).
 * @param {"spell" | "creature-feature"} sourceKind
 * @returns {RuleSemanticsIr}
 */
export function createEmptySemantics(sourceKind) {
  return {
    sourceKind,
    attack: null,
    save: null,
    clauses: [],
    cantripScaling: null,
    upcastScaling: [],
    allowRelaxedUpcastClause: false,
    defaultOnSave: "none",
    entityDamageTypes: [],
    target: {
      template: {
        type: "",
        size: "",
        width: "",
        height: "",
        count: "",
        contiguous: false,
        units: "ft",
      },
      affects: {
        count: "",
        type: "",
        choice: false,
        special: "",
      },
    },
    conditions: [],
    isSummon: false,
    hasUnconditionalOnHitSave: false,
  };
}

/**
 * Extract Stage-1 `RuleSemanticsIr` once from an English 5etools spell object.
 * @param {Raw5etoolsSpell} englishSpell
 * @param {{ level: number }} opts
 * @returns {RuleSemanticsIr}
 */
export function extractSpellSemantics(englishSpell, { level }) {
  const { strsMain, strCantripScaling } = partitionSpellEntryStrings(englishSpell.entries);
  const entityDamageTypes = Array.isArray(englishSpell.damageInflict)
    ? englishSpell.damageInflict.filter(t => typeof t === "string" && t.length > 0)
    : [];

  const clauses = extractDamageClauses({
    strs: strsMain,
    mode: "player",
    isSpell: true,
    entityDamageTypes,
  });

  const cantripScaling = level === 0
    ? extractSpellCantripScaling({
        strCantripScaling,
        scalingLevelDice: englishSpell.scalingLevelDice,
      })
    : null;

  const upcastScaling = level > 0 && englishSpell.entriesHigherLevel
    ? extractSpellUpcastScaling(englishSpell.entriesHigherLevel)
    : [];

  const attackTags = Array.isArray(englishSpell.spellAttack) ? englishSpell.spellAttack : [];
  const hasAttackTag = attackTags.length > 0;
  const attack = hasAttackTag
    ? {
        delivery: /** @type {"melee" | "ranged"} */ (attackTags.includes("R") ? "ranged" : "melee"),
        classification: /** @type {"spell"} */ ("spell"),
        rangeShort: null,
        rangeLong: null,
        rangeUnits: null,
        hasReach: false,
        hit: /** @type {const} */ ({ kind: "spell-attack" }),
        nameEnchantmentBonus: null,
      }
    : null;

  const save = extractSavingThrow({
    entries: strsMain,
    isSpell: true,
    fallbackSaveAbilities: Array.isArray(englishSpell.savingThrow) ? englishSpell.savingThrow : null,
  });

  const target = extractTargetArea({
    entries: englishSpell.entries,
    isAttack: hasAttackTag,
  });

  const joinedMain = strsMain.join(" ");
  const conditions = extractStandardConditions(joinedMain, englishSpell.conditionInflict);

  return {
    sourceKind: "spell",
    attack,
    save,
    clauses,
    cantripScaling,
    upcastScaling,
    allowRelaxedUpcastClause: !englishSpell.miscTags?.includes("HL"),
    defaultOnSave: detectSaveDamageMode(joinedMain),
    entityDamageTypes,
    target,
    conditions,
    isSummon: Boolean(englishSpell.miscTags?.includes("SMN")),
    hasUnconditionalOnHitSave: hasAttackTag && Boolean(save) && detectUnconditionalOnHitSave(strsMain),
  };
}

/**
 * Extract Stage-1 `RuleSemanticsIr` once from a 5etools creature trait/action entry
 * (English authoritative entry, or conservative tag-backed Chinese entry when `zh-only`).
 * @param {Raw5etoolsMonsterEntry} entry
 * @returns {RuleSemanticsIr}
 */
export function extractCreatureFeatureSemantics(entry) {
  const entryStrs = flattenEntryStrings(entry.entries);
  const attack = extractAttackHeader({
    entryName: typeof entry.name === "string" ? entry.name : "",
    entries: entry.entries,
  });
  const clauses = extractDamageClauses({
    strs: entryStrs,
    mode: "nonplayer",
    isSpell: false,
  });
  const save = extractSavingThrow({
    entries: entryStrs,
    isSpell: false,
  });
  const target = extractTargetArea({
    entries: entry.entries,
    isAttack: Boolean(attack),
  });
  const joined = entryStrs.join(" ");
  const conditions = extractStandardConditions(joined);

  return {
    sourceKind: "creature-feature",
    attack,
    save,
    clauses,
    cantripScaling: null,
    upcastScaling: [],
    allowRelaxedUpcastClause: false,
    defaultOnSave: detectSaveDamageMode(joined),
    entityDamageTypes: [],
    target,
    conditions,
    isSummon: false,
    hasUnconditionalOnHitSave: Boolean(attack && save && detectUnconditionalOnHitSave(entryStrs)),
  };
}

/**
 * Extract Stage-1 `RuleSemanticsIr` from a player item/feat/classFeature entry (`mode: "player"`, `isSpell: false`).
 * @param {Record<string, unknown>} entry
 * @returns {RuleSemanticsIr}
 */
export function extractPlayerFeatureSemantics(entry) {
  const entryStrs = flattenEntryStrings(entry.entries);
  const attack = extractAttackHeader({
    entryName: typeof entry.name === "string" ? entry.name : "",
    entries: entry.entries,
  });
  const clauses = extractDamageClauses({
    strs: entryStrs,
    mode: "player",
    isSpell: false,
  });
  const save = extractSavingThrow({
    entries: entryStrs,
    isSpell: false,
  });
  const target = extractTargetArea({
    entries: entry.entries,
    isAttack: Boolean(attack),
  });
  const joined = entryStrs.join(" ");
  const conditions = extractStandardConditions(joined);

  return {
    sourceKind: "creature-feature",
    attack,
    save,
    clauses,
    cantripScaling: null,
    upcastScaling: [],
    allowRelaxedUpcastClause: false,
    defaultOnSave: detectSaveDamageMode(joined),
    entityDamageTypes: [],
    target,
    conditions,
    isSummon: false,
    hasUnconditionalOnHitSave: Boolean(attack && save && detectUnconditionalOnHitSave(entryStrs)),
  };
}
