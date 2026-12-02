// @ts-check

import { flattenEntryStrings } from "../conversion-utils.mjs";
import { VALID_DAMAGE_TYPES, normalizeDamageTypeToken } from "../dnd5e/dnd5e-rules.mjs";
import {
  detectUnconditionalOnHitSave,
  extractAttackHeader,
  extractChineseSpellAttack,
  extractOngoingRepeatTrigger,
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

/** @typedef {import('../../../../types/fiveetools.d.ts').Raw5etoolsMonsterEntry} Raw5etoolsMonsterEntry */
/** @typedef {import('../../../../types/fiveetools.d.ts').Raw5etoolsSpell} Raw5etoolsSpell */
/** @typedef {import('../../../../types/rule-semantics.d.ts').RuleSemanticsIr} RuleSemanticsIr */

export {
  detectSaveDamageMode,
  detectUnconditionalOnHitSave,
  extractAttackHeader,
  extractChineseSpellAttack,
  extractDamageClauses,
  extractOngoingRepeatTrigger,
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
    ongoingRepeat: null,
  };
}

/**
 * Extract Stage-1 `RuleSemanticsIr` once from a structural 5etools spell object (English or Chinese).
 * @param {Raw5etoolsSpell} structuralSpell
 * @param {{ level: number, isEnglishAuthoritative?: boolean, chineseSpell?: Raw5etoolsSpell | null }} opts
 * @returns {RuleSemanticsIr}
 */
export function extractSpellSemantics(structuralSpell, { level, isEnglishAuthoritative = false, chineseSpell = null }) {
  const { strsMain, strCantripScaling, embeddedHigherEntries } = partitionSpellEntryStrings(
    structuralSpell.entries,
    level === 0 ? structuralSpell.entriesHigherLevel : null,
  );
  const entityDamageTypes = Array.isArray(structuralSpell.damageInflict)
    ? structuralSpell.damageInflict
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
        scalingLevelDice: structuralSpell.scalingLevelDice,
        entriesHigherLevel: structuralSpell.entriesHigherLevel,
      })
    : null;

  const combinedHigher = level > 0
    ? [
        ...(Array.isArray(structuralSpell.entriesHigherLevel)
          ? structuralSpell.entriesHigherLevel
          : (structuralSpell.entriesHigherLevel ? [structuralSpell.entriesHigherLevel] : [])),
        ...embeddedHigherEntries,
      ]
    : [];
  const upcastScaling = combinedHigher.length > 0
    ? extractSpellUpcastScaling(combinedHigher)
    : [];

  const attackTags = Array.isArray(structuralSpell.spellAttack) ? structuralSpell.spellAttack : [];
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
    fallbackSaveAbilities: Array.isArray(structuralSpell.savingThrow) ? structuralSpell.savingThrow : null,
  });

  const target = extractTargetArea({
    entries: structuralSpell.entries,
    isAttack: Boolean(attack),
    areaTags: Array.isArray(structuralSpell.areaTags) ? structuralSpell.areaTags : null,
  });

  const joinedMain = strsMain.join(" ");
  const hasAuthoritativeConditionMeta = Boolean(isEnglishAuthoritative)
    || (Array.isArray(structuralSpell.conditionInflict) && structuralSpell.conditionInflict.length > 0);
  const conditions = extractStandardConditions(joinedMain, structuralSpell.conditionInflict, {
    trustConditionInflictOnly: hasAuthoritativeConditionMeta,
  });

  return {
    sourceKind: "spell",
    attack,
    save,
    clauses,
    cantripScaling,
    upcastScaling,
    allowRelaxedUpcastClause: !structuralSpell.miscTags?.includes("HL"),
    defaultOnSave: detectSaveDamageMode(joinedMain),
    entityDamageTypes,
    target,
    conditions,
    buffEffects: extractSpellBuffEffects(structuralSpell, { chineseSpell }),
    isSummon: Boolean(structuralSpell.miscTags?.includes("SMN")),
    hasUnconditionalOnHitSave: Boolean(attack) && Boolean(save) && detectUnconditionalOnHitSave(strsMain),
    ongoingRepeat: level > 0 ? extractOngoingRepeatTrigger(strsMain) : null,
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
    buffEffects: [],
    isSummon: false,
    hasUnconditionalOnHitSave: Boolean(attack && save && detectUnconditionalOnHitSave(entryStrs)),
    ongoingRepeat: null,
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
    buffEffects: [],
    isSummon: false,
    hasUnconditionalOnHitSave: Boolean(attack && save && detectUnconditionalOnHitSave(entryStrs)),
    ongoingRepeat: null,
  };
}
