// @ts-check

import { DAMAGE_TYPES, combineBonuses, parseDiceFormula } from "../conversion-utils.mjs";
import { substituteFoundryTokens } from "./creature-math.mjs";

/** @typedef {import('../../../../types/foundry-dnd5e.d.ts').Dnd5eDamagePart} Dnd5eDamagePart */
/** @typedef {import('../../../../types/foundry-dnd5e.d.ts').Dnd5eDamageScaling} Dnd5eDamageScaling */
/** @typedef {import('../../../../types/rule-semantics.d.ts').DamageTermIr} DamageTermIr */
/** @typedef {import('../../../../types/rule-semantics.d.ts').ResolvedDamageBlock} ResolvedDamageBlock */
/** @typedef {import('../../../../types/rule-semantics.d.ts').RuleClauseRole} RuleClauseRole */
/** @typedef {import('../../../../types/rule-semantics.d.ts').RuleSemanticsIr} RuleSemanticsIr */
/** @typedef {import('../../../../types/rule-semantics.d.ts').SymbolicBonusRef} SymbolicBonusRef */

const SYMBOLIC_BONUS_MAP = Object.freeze({
  "spell-mod": "@mod",
  "spell-level": "@item.level",
  "class-level": "@classes.level",
  prof: "@prof",
});

/**
 * Map symbolic IR bonus references into Foundry formula terms.
 * @param {SymbolicBonusRef[]} refs
 * @returns {string}
 */
export function resolveSymbolicBonuses(refs) {
  if (!refs.length) return "";
  return refs.map(ref => SYMBOLIC_BONUS_MAP[ref]).filter(Boolean).join(" + ");
}

/**
 * Rewrite an inline signed numeric bonus equal to `offensiveAbilityModifier` into `@mod` for creature attacks/saves.
 * @param {string} bonusExpr
 * @param {number} offensiveAbilityModifier
 * @returns {string}
 */
function rewriteLeadingAbilityMod(bonusExpr, offensiveAbilityModifier) {
  const match = /^(?<sign>-)?\s*(?<digits>\d+)(?<suffix>\s*[-+].*)?$/.exec(bonusExpr.trim());
  if (!match?.groups) return bonusExpr;
  const num = Number(`${match.groups.sign ?? ""}${match.groups.digits}`);
  if (num !== offensiveAbilityModifier) return bonusExpr;
  const suffix = match.groups.suffix ?? "";
  return `@mod${suffix}`;
}

/**
 * Map a single Foundry-agnostic `DamageTermIr` into a native `dnd5e` `Dnd5eDamagePart`.
 * @param {DamageTermIr} term
 * @param {{
 *   mode: "player" | "nonplayer",
 *   isSpell?: boolean,
 *   clauseRole: RuleClauseRole,
 *   offensiveAbilityModifier?: number | null,
 *   summonSpellLevel?: number | null,
 * }} opts
 * @returns {Dnd5eDamagePart}
 */
export function mapTermToDamagePart(term, opts) {
  const extraBonus = resolveSymbolicBonuses(term.symbolicBonuses);
  const effectiveTypes = term.types.length > 0
    ? term.types
    : (opts.clauseRole === "heal" ? ["healing"] : [...DAMAGE_TYPES]);

  if (term.kind === "flat") {
    return parseDiceFormula(String(term.amount), effectiveTypes, extraBonus);
  }

  const canReplaceMod = opts.mode === "nonplayer"
    && opts.offensiveAbilityModifier != null
    && (opts.clauseRole === "attack" || opts.clauseRole === "save");

  if (term.kind === "dice") {
    let resolvedBonus = term.inlineBonus
      ? substituteFoundryTokens(term.inlineBonus, {
          summonSpellLevel: opts.summonSpellLevel ?? null,
          isSpell: opts.isSpell ?? (opts.mode === "player"),
        })
      : "";
    if (canReplaceMod && resolvedBonus && opts.offensiveAbilityModifier != null) {
      resolvedBonus = rewriteLeadingAbilityMod(resolvedBonus, opts.offensiveAbilityModifier);
    }
    return {
      number: term.diceCount,
      denomination: term.diceFace,
      bonus: combineBonuses(resolvedBonus, extraBonus),
      types: [...effectiveTypes],
      custom: { enabled: false, formula: "" },
      scaling: { mode: "", number: null, formula: "" },
    };
  }

  let transformed = substituteFoundryTokens(term.formula, {
    summonSpellLevel: opts.summonSpellLevel ?? null,
    isSpell: opts.isSpell ?? (opts.mode === "player"),
  });
  if (canReplaceMod && opts.offensiveAbilityModifier != null) {
    const abilMod = opts.offensiveAbilityModifier;
    transformed = transformed.replace(/(?<prefix>\d+d\d+\s*)(?<bonus>[-+]\s*\d+)(?<suffix>[-+ ].*)?$/, (...args) => {
      const groups = args[args.length - 1];
      const bonusNum = Number(groups.bonus.replace(/\s*/g, ""));
      if (bonusNum === abilMod) {
        return `${groups.prefix} + @mod${groups.suffix ?? ""}`;
      }
      return args[0];
    });
  }
  transformed = transformed.replace(/\s+/g, " ").trim();
  return parseDiceFormula(transformed, effectiveTypes, extraBonus);
}

/**
 * Purely map all `DamageClauseIr` entries + spell scaling rules into `ResolvedDamageBlock[]` without mutating `ir`.
 * @param {RuleSemanticsIr} ir
 * @param {{
 *   mode: "player" | "nonplayer",
 *   isSpell?: boolean,
 *   offensiveAbilityModifier?: number | null,
 *   summonSpellLevel?: number | null,
 * }} opts
 * @returns {ResolvedDamageBlock[]}
 */
export function mapClausesToDamageBlocks(ir, opts) {
  const isSpell = opts.isSpell ?? (ir.sourceKind === "spell");
  /** @type {ResolvedDamageBlock[]} */
  const blocks = ir.clauses.map(clause => ({
    role: clause.role,
    onSave: clause.onSave,
    allowCritical: clause.allowCritical,
    isFlatDamage: clause.isFlatDamage,
    ...(clause.label !== undefined ? { label: clause.label } : {}),
    ...(clause.conditionLabel !== undefined ? { conditionLabel: clause.conditionLabel } : {}),
    parts: clause.terms.map(term => mapTermToDamagePart(term, {
      mode: opts.mode,
      isSpell,
      clauseRole: clause.role,
      offensiveAbilityModifier: opts.offensiveAbilityModifier ?? null,
      summonSpellLevel: opts.summonSpellLevel ?? null,
    })),
  }));

  if (ir.cantripScaling) {
    /** @type {Dnd5eDamageScaling} */
    const cantripScale = {
      mode: ir.cantripScaling.mode,
      number: ir.cantripScaling.diceDelta,
      formula: "",
    };
    for (const block of blocks) {
      for (const part of block.parts) {
        if (!part.scaling.mode && part.denomination != null) {
          part.scaling = { ...cantripScale };
        }
      }
    }
    return blocks;
  }

  if (!ir.upcastScaling.length) {
    return blocks;
  }

  /** @type {Array<{ damageTypes: string[], expBase?: string, expBaseCustom?: string, diceFace?: number, initialOnly: boolean, scaling: Dnd5eDamageScaling }>} */
  const scalingInfos = ir.upcastScaling.map(rule => {
    const initialOnly = Boolean(rule.initialOnly);
    if (rule.kind === "flat") {
      return {
        damageTypes: rule.damageTypes,
        expBaseCustom: rule.amount,
        initialOnly,
        scaling: { mode: rule.mode, number: null, formula: rule.amount },
      };
    }
    if (rule.kind === "dice") {
      return {
        damageTypes: rule.damageTypes,
        expBase: rule.baseExpr,
        diceFace: rule.diceFace,
        initialOnly,
        scaling: { mode: rule.mode, number: rule.diceCount, formula: "" },
      };
    }
    return {
      damageTypes: rule.damageTypes,
      expBase: rule.baseExpr,
      initialOnly,
      scaling: { mode: rule.mode, number: null, formula: rule.formula },
    };
  });

  if (scalingInfos.length === 1 && blocks.length > 1) {
    const info = scalingInfos[0];
    /** @param {Dnd5eDamagePart | undefined} part @param {string[]} types */
    const matchesTypes = (part, types) => types.length === 0 || (part?.types ?? []).some(t => types.includes(t));
    /** @param {ResolvedDamageBlock[]} candidates */
    const applyScalingTargets = candidates => {
      const targets = info.initialOnly ? [candidates[0]] : candidates;
      for (const blk of targets) {
        if (blk?.parts[0]) {
          blk.parts[0].scaling = { ...info.scaling };
        }
      }
    };

    const mBaseDice = /^(\d+)\s*[dD]\s*(\d+)$/.exec((info.expBase ?? "").trim());
    if (mBaseDice) {
      const baseCount = Number(mBaseDice[1]);
      const baseFace = Number(mBaseDice[2]);
      const countFaceMatches = blocks.filter(
        b => b.parts[0]?.number === baseCount && b.parts[0]?.denomination === baseFace,
      );
      if (countFaceMatches.length > 0) {
        const typeNarrowed = info.damageTypes.length > 0
          ? countFaceMatches.filter(b => matchesTypes(b.parts[0], info.damageTypes))
          : countFaceMatches;
        applyScalingTargets(typeNarrowed.length > 0 ? typeNarrowed : countFaceMatches);
        return blocks;
      }
    }

    if (info.diceFace) {
      const healTypes = new Set(["healing", "temphp"]);
      const hasNonHealDmg = info.damageTypes.some(t => !healTypes.has(t));
      const onlyHealDmg = info.damageTypes.length > 0 && info.damageTypes.every(t => healTypes.has(t));

      const faceMatches = blocks.filter(b => {
        const p0 = b.parts[0];
        if (p0?.denomination !== info.diceFace) return false;
        const isHealBlock = b.role === "heal"
          || ((p0?.types?.length ?? 0) > 0 && p0.types.every(t => healTypes.has(t)));
        if (hasNonHealDmg && isHealBlock) return false;
        if (onlyHealDmg && !isHealBlock) return false;
        return true;
      });
      if (faceMatches.length > 0) {
        const typeNarrowed = info.damageTypes.length > 0
          ? faceMatches.filter(b => matchesTypes(b.parts[0], info.damageTypes))
          : faceMatches;
        applyScalingTargets(typeNarrowed.length > 0 ? typeNarrowed : faceMatches);
        return blocks;
      }
    }

    if (!info.diceFace && info.expBaseCustom) {
      const flatMatches = blocks.filter(b => {
        const p0 = b.parts[0];
        if (!p0) return false;
        return info.damageTypes.length === 0 || matchesTypes(p0, info.damageTypes);
      });
      if (flatMatches.length > 0) {
        applyScalingTargets(flatMatches);
        return blocks;
      }
    }
  }

  const targetBlocks = [...blocks];
  if (scalingInfos[0].diceFace && targetBlocks.length > 0) {
    const firstFace = scalingInfos[0].diceFace;
    const ixMatch = targetBlocks.findIndex(b => b.parts[0]?.denomination === firstFace);
    if (ixMatch > 0) {
      targetBlocks.splice(0, ixMatch);
    }
  }

  if (targetBlocks.length > 0) {
    const count = Math.min(scalingInfos.length, targetBlocks.length);
    for (let i = 0; i < count; i += 1) {
      if (targetBlocks[i].parts[0]) {
        targetBlocks[i].parts[0].scaling = { ...scalingInfos[i].scaling };
      }
    }
    return blocks;
  }

  if (!ir.allowRelaxedUpcastClause) {
    return blocks;
  }

  for (const info of scalingInfos) {
    const types = info.damageTypes.length ? [...info.damageTypes] : [...ir.entityDamageTypes];
    if (!types.length) continue;
    if (info.expBaseCustom) {
      blocks.push({
        role: null,
        onSave: ir.defaultOnSave,
        allowCritical: false,
        isFlatDamage: false,
        parts: [
          {
            number: null,
            denomination: null,
            bonus: "",
            types,
            custom: { enabled: true, formula: info.expBaseCustom },
            scaling: { ...info.scaling },
          },
        ],
      });
      continue;
    }

    blocks.push({
      role: null,
      onSave: ir.defaultOnSave,
      allowCritical: false,
      isFlatDamage: false,
      parts: [parseDiceFormula(info.expBase ?? "", types, "", info.scaling)],
    });
  }

  return blocks;
}
