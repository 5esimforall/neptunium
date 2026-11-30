// @ts-check

import { abilityMod } from "../conversion-utils.mjs";
import { normalizeDnd5eFormula } from "./dnd5e-rules.mjs";

/** @typedef {import('../../../../types/rule-semantics.d.ts').AttackHeaderIr} AttackHeaderIr */
/** @typedef {import('../../../../types/rule-semantics.d.ts').CreatureResolutionContext} CreatureResolutionContext */
/** @typedef {import('../../../../types/rule-semantics.d.ts').DamageClauseIr} DamageClauseIr */
/** @typedef {import('../../../../types/rule-semantics.d.ts').DamageTermIr} DamageTermIr */
/** @typedef {import('../../../../types/rule-semantics.d.ts').ResolvedCreatureAttack} ResolvedCreatureAttack */
/** @typedef {import('../../../../types/rule-semantics.d.ts').ResolvedSaveConfig} ResolvedSaveConfig */
/** @typedef {import('../../../../types/rule-semantics.d.ts').SavingThrowIr} SavingThrowIr */

/**
 * Substitute pure 5etools formula tokens (`PB`, `summonSpellLevel`) with Foundry `dnd5e` `5.3.3` syntax
 * and apply formula path & bare-function-dice guards (Rules 38, 44, 45, 46, 47).
 * @param {string} expr
 * @param {{ summonSpellLevel?: number | null, isSpell?: boolean }} [opts]
 * @returns {string}
 */
export function substituteFoundryTokens(expr, { summonSpellLevel = null, isSpell = false } = {}) {
  let out = expr.trim();
  if (summonSpellLevel != null) {
    out = out.replace(/\bsummonSpellLevel\b/gi, String(summonSpellLevel));
  } else {
    out = out.replace(/\bsummonSpellLevel\b/gi, isSpell ? "@item.level" : "@flags.dnd5e.summon.level");
  }
  out = out.replace(/\bPB\b/g, "@prof");
  out = normalizeDnd5eFormula(out, { isSpell, isCreature: !isSpell });
  return out.replace(/\s+/g, " ").trim();
}

/**
 * Read the flat numeric damage bonus from a primary attack damage term before `@mod` rewriting.
 * @param {DamageTermIr | null | undefined} term
 * @returns {string}
 */
function readRawPrimaryTermBonus(term) {
  if (!term) return "";
  if (term.kind === "dice") return term.inlineBonus.trim();
  if (term.kind === "flat") return String(term.amount);
  return "";
}

/**
 * Resolve `AttackHeaderIr` + creature stats & damage clauses in a single pass into Foundry weapon/attack metadata.
 * @param {AttackHeaderIr | null | undefined} attackHeader
 * @param {DamageClauseIr[]} clauses
 * @param {CreatureResolutionContext} ctx
 * @returns {ResolvedCreatureAttack | null}
 */
export function resolveCreatureAttack(attackHeader, clauses, ctx) {
  if (!attackHeader) return null;

  const attackTypeValue = attackHeader.delivery;
  const attackTypeClassification = attackHeader.classification;
  const isWeaponItem = typeof ctx.isWeaponItem === "boolean"
    ? ctx.isWeaponItem
    : (
        ctx.section !== "legendary"
        && ctx.section !== "mythic"
        && ctx.section !== "lair"
        && attackTypeClassification !== "spell"
      );

  const rangeShort = attackHeader.rangeShort;
  const rangeLong = attackHeader.rangeLong;
  const rangeUnits = attackHeader.rangeUnits;
  const hasReach = attackHeader.hasReach;

  if (attackHeader.hit.kind === "spell-attack") {
    return {
      isAttack: true,
      isWeaponItem,
      attackTypeValue,
      attackTypeClassification: "spell",
      rangeShort,
      rangeLong,
      rangeUnits,
      hasReach,
      proficient: 1,
      offensiveAbility: "",
      offensiveAbilityModifier: null,
      attackBonus: "",
      attackFlat: false,
      enchantmentBonus: 0,
    };
  }

  if (attackHeader.hit.kind === "auto-hit") {
    return {
      isAttack: true,
      isWeaponItem,
      attackTypeValue,
      attackTypeClassification,
      rangeShort,
      rangeLong,
      rangeUnits,
      hasReach,
      proficient: 1,
      offensiveAbility: "none",
      offensiveAbilityModifier: null,
      attackBonus: "+ 99",
      attackFlat: true,
      enchantmentBonus: 0,
    };
  }

  if (attackHeader.hit.kind === "none") {
    return {
      isAttack: true,
      isWeaponItem,
      attackTypeValue,
      attackTypeClassification,
      rangeShort,
      rangeLong,
      rangeUnits,
      hasReach,
      proficient: 1,
      offensiveAbility: "",
      offensiveAbilityModifier: null,
      attackBonus: "",
      attackFlat: false,
      enchantmentBonus: 0,
    };
  }

  if (attackHeader.hit.kind === "formula") {
    return {
      isAttack: true,
      isWeaponItem,
      attackTypeValue,
      attackTypeClassification,
      rangeShort,
      rangeLong,
      rangeUnits,
      hasReach,
      proficient: 1,
      offensiveAbility: "none",
      offensiveAbilityModifier: null,
      attackBonus: substituteFoundryTokens(attackHeader.hit.raw, { summonSpellLevel: ctx.summonSpellLevel ?? null }),
      attackFlat: true,
      enchantmentBonus: 0,
    };
  }

  const toHitNumerical = attackHeader.hit.bonus;
  const primaryDamage = clauses.find(c => c.role === "attack") ?? clauses[0] ?? null;

  if (primaryDamage?.isFlatDamage) {
    return {
      isAttack: true,
      isWeaponItem,
      attackTypeValue,
      attackTypeClassification,
      rangeShort,
      rangeLong,
      rangeUnits,
      hasReach,
      proficient: 1,
      offensiveAbility: "none",
      offensiveAbilityModifier: null,
      attackBonus: String(toHitNumerical),
      attackFlat: true,
      enchantmentBonus: 0,
    };
  }

  const resolvedEnch = typeof ctx.enchantmentBonus === "number" && Number.isFinite(ctx.enchantmentBonus)
    ? ctx.enchantmentBonus
    : (attackHeader.nameEnchantmentBonus ?? 0);

  const hitBonusFromAbil = toHitNumerical - resolvedEnch - ctx.pb;
  let damageBonusFromAbil = null;
  const primaryPartBonus = readRawPrimaryTermBonus(primaryDamage?.terms?.[0]);
  if (/^[+-]?\d+$/.test(primaryPartBonus)) {
    damageBonusFromAbil = Number(primaryPartBonus) - resolvedEnch;
  }

  let proficient = 1;
  let offsetBonus = 0;
  let assumedAbilMod = hitBonusFromAbil;

  if (damageBonusFromAbil != null && hitBonusFromAbil !== damageBonusFromAbil) {
    assumedAbilMod = damageBonusFromAbil;
    if (hitBonusFromAbil < damageBonusFromAbil) {
      proficient = 0;
    } else {
      offsetBonus = hitBonusFromAbil - damageBonusFromAbil;
    }
  }

  let offensiveAbility = "";
  /** @type {number | null} */
  let offensiveAbilityModifier = null;
  for (const abil of ["str", "dex", "cha", "wis", "int", "con"]) {
    const score = ctx.abilities[abil];
    if (typeof score !== "number") continue;
    const mod = abilityMod(score);
    if (mod === assumedAbilMod) {
      offensiveAbility = abil;
      offensiveAbilityModifier = mod;
      break;
    }
  }

  let attackFlat = false;
  if (!offensiveAbility) {
    offensiveAbility = "none";
    const curCalc = (proficient ? ctx.pb : 0) + offsetBonus;
    if (curCalc !== toHitNumerical) {
      offsetBonus += toHitNumerical - curCalc;
    }
  } else if (proficient === 0) {
    const curCalc = (offensiveAbilityModifier ?? 0) + offsetBonus;
    if (curCalc !== toHitNumerical) {
      offsetBonus += toHitNumerical - curCalc;
    }
    if (!isWeaponItem) {
      attackFlat = true;
      offensiveAbility = "none";
      offensiveAbilityModifier = null;
      offsetBonus = toHitNumerical;
    }
  }

  const baseActivityBonus = isWeaponItem ? offsetBonus : offsetBonus + resolvedEnch;
  const attackBonus = attackFlat
    ? String(toHitNumerical)
    : (baseActivityBonus === 0 ? "" : String(baseActivityBonus));

  return {
    isAttack: true,
    isWeaponItem,
    attackTypeValue,
    attackTypeClassification,
    rangeShort,
    rangeLong,
    rangeUnits,
    hasReach,
    proficient,
    offensiveAbility,
    offensiveAbilityModifier,
    attackBonus,
    attackFlat,
    enchantmentBonus: resolvedEnch,
  };
}

/**
 * Resolve `SavingThrowIr` into `dnd5e` save ability array + DC calculation/formula.
 * @param {SavingThrowIr | null | undefined} saveIr
 * @param {{
 *   isSpell: boolean,
 *   abilities?: Record<string, number> | null,
 *   pb?: number | null,
 *   spellAbility?: string | null,
 *   preferFlatDc?: boolean,
 *   summonSpellLevel?: number | null,
 * }} ctx
 * @returns {ResolvedSaveConfig | null}
 */
export function resolveSavingThrow(saveIr, ctx) {
  if (!saveIr || !saveIr.abilities.length) return null;

  if (ctx.isSpell) {
    if (saveIr.dc.kind === "numeric") {
      return {
        ability: [...saveIr.abilities],
        dc: { calculation: "", formula: String(saveIr.dc.dc) },
      };
    }
    return {
      ability: [...saveIr.abilities],
      dc: { calculation: "spellcasting", formula: "" },
    };
  }

  if (saveIr.dc.kind === "spell-save") {
    return {
      ability: [...saveIr.abilities],
      dc: { calculation: "spellcasting", formula: "" },
    };
  }

  if (saveIr.dc.kind === "none") {
    return {
      ability: [...saveIr.abilities],
      dc: { calculation: "", formula: "" },
    };
  }

  if (saveIr.dc.kind === "formula") {
    return {
      ability: [...saveIr.abilities],
      dc: {
        calculation: "",
        formula: substituteFoundryTokens(saveIr.dc.raw, {
          summonSpellLevel: ctx.summonSpellLevel ?? null,
          isSpell: ctx.isSpell,
        }),
      },
    };
  }

  const dcNum = saveIr.dc.dc;
  if (!ctx.preferFlatDc && ctx.pb && ctx.abilities) {
    const neededMod = dcNum - ctx.pb - 8;

    if (ctx.spellAbility && typeof ctx.abilities[ctx.spellAbility] === "number" && abilityMod(ctx.abilities[ctx.spellAbility]) === neededMod) {
      return {
        ability: [...saveIr.abilities],
        dc: { calculation: "spellcasting", formula: "" },
      };
    }

    for (const abil of ["cha", "wis", "int", "str", "dex", "con"]) {
      if (typeof ctx.abilities[abil] === "number" && abilityMod(ctx.abilities[abil]) === neededMod) {
        return {
          ability: [...saveIr.abilities],
          dc: { calculation: abil, formula: "" },
        };
      }
    }
  }

  return {
    ability: [...saveIr.abilities],
    dc: { calculation: "", formula: String(dcNum) },
  };
}
