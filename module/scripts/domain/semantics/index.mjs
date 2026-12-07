// @ts-check

import {
  astBlocksToSemanticEntries,
  astBlocksToSemanticStrings,
  astInlineToSemanticString,
} from "./ast-linearizer.mjs";
import { VALID_DAMAGE_TYPES, normalizeDamageTypeToken } from "../dnd5e/dnd5e-rules.mjs";
import {
  detectUnconditionalOnHitSave,
  extractAttackHeader,
  extractChineseSpellAttack,
  extractSavingThrow,
  extractStandardConditions,
  extractTargetArea,
} from "./attack-save-target.mjs";
import { extractSpellBuffEffects } from "./buff-effects.mjs";
import {
  extractDamageClauses,
  isConditionalChineseRider,
  isConditionalEnglishRider,
  parseExpressionToTerms,
} from "./damage-clauses.mjs";
import {
  detectSaveDamageMode,
  groupProseSentences,
  partitionSpellEntryStrings,
  splitSentences,
  unwrapFormattingTags,
} from "./prose-sentences.mjs";
import { extractSpellCantripScaling, extractSpellUpcastScaling } from "./scaling.mjs";

/** @typedef {import('../../../../types/fiveetools.d.ts').UniMonsterFeatureBlock} UniMonsterFeatureBlock */
/** @typedef {import('../../../../types/fiveetools.d.ts').UniRecord} UniRecord */
/** @typedef {import('../../../../types/rule-semantics.d.ts').RuleSemanticsIr} RuleSemanticsIr */

export {
  astBlocksToSemanticEntries,
  astBlocksToSemanticStrings,
  astInlineToSemanticString,
  detectSaveDamageMode,
  detectUnconditionalOnHitSave,
  extractAttackHeader,
  extractChineseSpellAttack,
  extractDamageClauses,
  extractSavingThrow,
  extractSpellBuffEffects,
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
  unwrapFormattingTags,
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
    buffEffects: [],
    isSummon: false,
    hasUnconditionalOnHitSave: false,
  };
}

/**
 * Extract Stage-1 `RuleSemanticsIr` once from a `5etools-uni` spell `UniRecord`.
 * @param {UniRecord} uni
 * @param {{ level: number | null, isEnglishAuthoritative?: boolean }} opts
 * @returns {RuleSemanticsIr}
 */
export function extractSpellSemantics(uni, { level, isEnglishAuthoritative = false }) {
  const stats = uni?.stats ?? {};
  const textSide = uni?.text?.en ?? uni?.text?.zh ?? null;
  const semanticEntries = astBlocksToSemanticEntries(textSide?.entries);
  const semanticHigher = astBlocksToSemanticEntries(textSide?.higherLevel);

  const { strsMain, strCantripScaling, embeddedHigherEntries } = partitionSpellEntryStrings(
    semanticEntries,
    level === 0 ? semanticHigher : null,
  );
  const entityDamageTypes = Array.isArray(stats.damageInflict)
    ? stats.damageInflict
        .map(t => normalizeDamageTypeToken(t))
        .filter(t => VALID_DAMAGE_TYPES.has(t))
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
        scalingLevelDice: stats.scalingLevelDice,
        entriesHigherLevel: semanticHigher,
      })
    : null;

  const combinedHigher = level !== null && level > 0
    ? [
        ...semanticHigher,
        ...embeddedHigherEntries,
      ]
    : [];
  const upcastScaling = combinedHigher.length > 0
    ? extractSpellUpcastScaling(combinedHigher)
    : [];

  const attackTags = Array.isArray(stats.spellAttack) ? stats.spellAttack : [];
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
    : extractChineseSpellAttack(strsMain);

  const save = extractSavingThrow({
    entries: strsMain,
    isSpell: true,
    fallbackSaveAbilities: Array.isArray(stats.savingThrows) ? stats.savingThrows : null,
  });

  const target = extractTargetArea({
    entries: semanticEntries,
    isAttack: Boolean(attack),
    areaTags: Array.isArray(stats.areaTags) ? stats.areaTags : null,
  });

  const joinedMain = strsMain.join(" ");
  const hasAuthoritativeConditionMeta = Boolean(isEnglishAuthoritative)
    || (Array.isArray(stats.conditionInflict) && stats.conditionInflict.length > 0);
  const conditions = extractStandardConditions(joinedMain, stats.conditionInflict, {
    trustConditionInflictOnly: hasAuthoritativeConditionMeta,
  });

  return {
    sourceKind: "spell",
    attack,
    save,
    clauses,
    cantripScaling,
    upcastScaling,
    allowRelaxedUpcastClause: !stats.miscTags?.includes("HL"),
    defaultOnSave: detectSaveDamageMode(joinedMain),
    entityDamageTypes,
    target,
    conditions,
    buffEffects: extractSpellBuffEffects({
      duration: stats.duration,
      miscTags: stats.miscTags,
      entries: semanticEntries,
    }),
    isSummon: Boolean(stats.miscTags?.includes("SMN")),
    hasUnconditionalOnHitSave: Boolean(attack) && Boolean(save) && detectUnconditionalOnHitSave(strsMain),
  };
}

/**
 * Extract Stage-1 `RuleSemanticsIr` once from a `5etools-uni` creature trait/action block.
 * @param {{ name?: unknown, entries?: unknown }} entry
 * @returns {RuleSemanticsIr}
 */
export function extractCreatureFeatureSemantics(entry) {
  const semanticEntries = astBlocksToSemanticEntries(entry.entries);
  const entryStrs = astBlocksToSemanticStrings(entry.entries);
  const entryName = Array.isArray(entry.name)
    ? astInlineToSemanticString(entry.name)
    : (typeof entry.name === "string" ? entry.name : "");
  const attack = extractAttackHeader({
    entryName,
    entries: semanticEntries,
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
    entries: semanticEntries,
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
    buffEffects: [],
    isSummon: false,
    hasUnconditionalOnHitSave: Boolean(attack && save && detectUnconditionalOnHitSave(entryStrs)),
  };
}

/**
 * Extract Stage-1 `RuleSemanticsIr` from a player item/feat/classFeature entry (`mode: "player"`, `isSpell: false`).
 * @param {{ name?: unknown, entries?: unknown }} entry
 * @returns {RuleSemanticsIr}
 */
export function extractPlayerFeatureSemantics(entry) {
  const semanticEntries = astBlocksToSemanticEntries(entry.entries);
  const entryStrs = astBlocksToSemanticStrings(entry.entries);
  const entryName = Array.isArray(entry.name)
    ? astInlineToSemanticString(entry.name)
    : (typeof entry.name === "string" ? entry.name : "");
  const attack = extractAttackHeader({
    entryName,
    entries: semanticEntries,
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
    entries: semanticEntries,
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
    buffEffects: [],
    isSummon: false,
    hasUnconditionalOnHitSave: Boolean(attack && save && detectUnconditionalOnHitSave(entryStrs)),
  };
}
