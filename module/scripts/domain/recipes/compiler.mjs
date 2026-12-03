// @ts-check

import { compileRecipeDamageSpec, mapBuffChangesToFoundryChanges, splitLocalizedLabel } from "../dnd5e/semantic-primitives.mjs";
import { ABILITY_CODE_MAP } from "../conversion-utils.mjs";
import { deriveRecipeId } from "./validator.mjs";

/** @typedef {import('../../../../types/recipes.d.ts').AbilityCapAsiRecipeParams} AbilityCapAsiRecipeParams */
/** @typedef {import('../../../../types/recipes.d.ts').CompiledRecipeOutput} CompiledRecipeOutput */
/** @typedef {import('../../../../types/recipes.d.ts').CompositeRecipeParams} CompositeRecipeParams */
/** @typedef {import('../../../../types/recipes.d.ts').EnchantItemRecipeParams} EnchantItemRecipeParams */
/** @typedef {import('../../../../types/recipes.d.ts').ExclusiveModesRecipeParams} ExclusiveModesRecipeParams */
/** @typedef {import('../../../../types/recipes.d.ts').LocalizedLabel} LocalizedLabel */
/** @typedef {import('../../../../types/recipes.d.ts').MarkRiderRecipeParams} MarkRiderRecipeParams */
/** @typedef {import('../../../../types/recipes.d.ts').PatchRecipeParams} PatchRecipeParams */
/** @typedef {import('../../../../types/recipes.d.ts').PhasedStateRecipeParams} PhasedStateRecipeParams */
/** @typedef {import('../../../../types/recipes.d.ts').RecipeActivationSpec} RecipeActivationSpec */
/** @typedef {import('../../../../types/recipes.d.ts').RecipeActivityKind} RecipeActivityKind */
/** @typedef {import('../../../../types/recipes.d.ts').RecipeActivitySpec} RecipeActivitySpec */
/** @typedef {import('../../../../types/recipes.d.ts').RecipeCompileContext} RecipeCompileContext */
/** @typedef {import('../../../../types/recipes.d.ts').RecipeConsumeSpec} RecipeConsumeSpec */
/** @typedef {import('../../../../types/recipes.d.ts').RecipeEffectRefSpec} RecipeEffectRefSpec */
/** @typedef {import('../../../../types/recipes.d.ts').RecipeEffectSpec} RecipeEffectSpec */
/** @typedef {import('../../../../types/recipes.d.ts').RecipeRangeSpec} RecipeRangeSpec */
/** @typedef {import('../../../../types/recipes.d.ts').RecipeTargetSpec} RecipeTargetSpec */
/** @typedef {import('../../../../types/recipes.d.ts').RecipeUsesSpec} RecipeUsesSpec */
/** @typedef {import('../../../../types/recipes.d.ts').ResourcePoolRecipeParams} ResourcePoolRecipeParams */
/** @typedef {import('../../../../types/recipes.d.ts').RuleRecipe} RuleRecipe */
/** @typedef {import('../../../../types/recipes.d.ts').SmiteRecipeParams} SmiteRecipeParams */
/** @typedef {import('../../../../types/recipes.d.ts').ZoneHazardRecipeParams} ZoneHazardRecipeParams */

const DEFAULT_LABELS = Object.freeze({
  cast: Object.freeze({ en: "Cast Spell", zh: "施展法术" }),
  reposition: Object.freeze({ en: "Move Area", zh: "移动区域" }),
  mark: Object.freeze({ en: "Mark Target", zh: "标记目标" }),
  rider: Object.freeze({ en: "Bonus Damage", zh: "额外伤害" }),
  onHit: Object.freeze({ en: "On a hit", zh: "命中时" }),
  transfer: Object.freeze({ en: "Move Mark", zh: "转移标记" }),
  transferCond: Object.freeze({ en: "When the marked target drops to 0 HP", zh: "当被标记目标生命值降为0时" }),
  smiteSave: Object.freeze({ en: "Smite Save", zh: "斩击豁免" }),
  enchant: Object.freeze({ en: "Enchant", zh: "附魔" }),
});

/**
 * Compile a `RecipeActivationSpec` into a `sideData` activity `activation` object.
 * @param {RecipeActivationSpec | undefined} spec
 * @param {RecipeCompileContext} ctx
 * @returns {Record<string, unknown> | undefined}
 */
function compileActivationSpec(spec, ctx) {
  if (spec === undefined) return undefined;
  if (typeof spec === "string") {
    const clean = spec.trim();
    if (clean === "") {
      return { type: "", value: null, condition: "", override: true };
    }
    const val = ["action", "bonus", "reaction", "special", "util"].includes(clean) ? null : 1;
    const matchesParent = ctx.activation
      && ctx.activation.type === clean
      && !ctx.activation.condition
      && (ctx.activation.value === null || ctx.activation.value === val);
    return {
      type: clean,
      value: val,
      condition: "",
      ...(matchesParent ? { override: false } : (ctx.activation ? { override: true } : {})),
    };
  }

  const rawType = typeof spec.type === "string" ? spec.type.trim() : (ctx.activation?.type ?? "action");
  const condSplit = splitLocalizedLabel(spec.condition);
  const defaultVal = ["", "action", "bonus", "reaction", "special", "util"].includes(rawType) ? null : 1;
  const val = spec.value !== undefined ? spec.value : defaultVal;

  /** @type {Record<string, unknown>} */
  const out = {
    type: rawType,
    value: val,
    ...(condSplit.en ? { condition: condSplit.en } : {}),
    ...(condSplit.zh ? { conditionZh: condSplit.zh } : {}),
  };

  if (typeof spec.override === "boolean") {
    out.override = spec.override;
  } else if (rawType === "") {
    out.override = true;
  } else if (ctx.activation) {
    const differs = rawType !== ctx.activation.type
      || (val !== ctx.activation.value && !(val === 1 && ctx.activation.value === null && ["action", "bonus", "reaction"].includes(rawType)))
      || (condSplit.en && condSplit.en !== ctx.activation.condition);
    out.override = Boolean(differs);
  }

  return out;
}

/**
 * Compile a `RecipeRangeSpec` into a `sideData` activity `range` object.
 * @param {RecipeRangeSpec | undefined} spec
 * @returns {Record<string, unknown> | undefined}
 */
function compileRangeSpec(spec) {
  if (spec === undefined) return undefined;
  if (typeof spec === "string") {
    const clean = spec.trim().toLowerCase();
    return { units: clean || "self", override: true };
  }
  return {
    ...(spec.value !== undefined ? { value: String(spec.value) } : {}),
    ...(typeof spec.units === "string" ? { units: spec.units } : {}),
    ...(typeof spec.special === "string" ? { special: spec.special } : {}),
    override: typeof spec.override === "boolean" ? spec.override : true,
  };
}

/**
 * Compile a `RecipeTargetSpec` into a `sideData` activity `target` object.
 * Preserves template-free `{ affects }` targets (e.g. `Torch` melee attack without AoE).
 * @param {RecipeTargetSpec | undefined} spec
 * @returns {Record<string, unknown> | undefined}
 */
function compileTargetSpec(spec) {
  if (!spec || typeof spec !== "object") return undefined;
  const tpl = spec.template;
  /** @type {Record<string, unknown>} */
  const outTemplate = {
    contiguous: Boolean(tpl?.contiguous),
    units: tpl?.units ?? "ft",
    ...(typeof tpl?.type === "string" && tpl.type ? { type: tpl.type } : {}),
    ...(tpl?.size !== undefined ? { size: String(tpl.size) } : {}),
    ...(tpl?.width !== undefined ? { width: String(tpl.width) } : {}),
    ...(tpl?.height !== undefined ? { height: String(tpl.height) } : {}),
    ...(tpl?.count !== undefined ? { count: String(tpl.count) } : {}),
  };
  /** @type {Record<string, unknown>} */
  const outAffects = {
    choice: Boolean(spec.choice),
    ...(spec.count !== undefined ? { count: String(spec.count) } : {}),
    ...(typeof spec.type === "string" && spec.type ? { type: spec.type } : {}),
    ...(typeof spec.special === "string" && spec.special ? { special: spec.special } : {}),
  };
  return {
    template: outTemplate,
    affects: outAffects,
    override: typeof spec.override === "boolean" ? spec.override : true,
    prompt: typeof spec.prompt === "boolean" ? spec.prompt : true,
  };
}

/**
 * Compile `RecipeConsumeSpec` into explicit `sideData.activities[*].consumption` (never omitting `spellSlot`).
 * @param {RecipeActivitySpec} act
 * @param {boolean} isSpellContext
 * @param {RecipeCompileContext} ctx
 * @returns {Record<string, unknown>}
 */
function compileConsumptionSpec(act, isSpellContext, ctx) {
  const c = /** @type {RecipeConsumeSpec | undefined} */ (act.consume);
  const rawAct = act.activation;
  const isBlankAct = rawAct === "" || (typeof rawAct === "object" && rawAct !== null && rawAct.type === "");
  const defaultSlot = Boolean(isSpellContext && (ctx.level === undefined || ctx.level > 0) && !isBlankAct);
  const spellSlot = typeof act.spellSlot === "boolean"
    ? act.spellSlot
    : (typeof c?.spellSlot === "boolean" ? c.spellSlot : defaultSlot);

  /** @type {Record<string, unknown>[]} */
  const targets = [];
  if (c?.itemUses !== undefined) {
    if (typeof c.itemUses === "string" || typeof c.itemUses === "number") {
      targets.push({ type: "itemUses", target: "", value: String(c.itemUses), scaling: { mode: "", formula: "" } });
    } else if (typeof c.itemUses === "object" && c.itemUses !== null) {
      targets.push({
        type: "itemUses",
        target: typeof c.itemUses.target === "string" ? c.itemUses.target : "",
        value: String(c.itemUses.value ?? "1"),
        scaling: c.itemUses.scaling
          ? { mode: String(c.itemUses.scaling.mode ?? ""), formula: String(c.itemUses.scaling.formula ?? "") }
          : { mode: "", formula: "" },
      });
    }
  }
  if (c?.activityUses !== undefined && c.activityUses !== false) {
    targets.push({
      type: "activityUses",
      target: "",
      value: c.activityUses === true ? "1" : String(c.activityUses),
      scaling: { mode: "", formula: "" },
    });
  }
  if (Array.isArray(c?.targets)) {
    for (const extra of c.targets) {
      targets.push(structuredClone(extra));
    }
  }

  /** @type {Record<string, unknown>} */
  const out = {
    spellSlot: ctx.level === 0 && isSpellContext ? false : spellSlot,
    targets,
  };
  if (c?.scaling) {
    out.scaling = {
      allowed: c.scaling.allowed !== false,
      max: c.scaling.max !== undefined ? String(c.scaling.max) : "",
    };
  }
  return out;
}

/**
 * Compile `RecipeUsesSpec` into `sideData.uses` / `system["uses.*"]` payload.
 * @param {RecipeUsesSpec} uses
 */
function compileUsesBlock(uses) {
  return {
    ...(uses.spent !== undefined ? { spent: uses.spent } : {}),
    max: String(uses.max),
    recovery: Array.isArray(uses.recovery) ? structuredClone(uses.recovery) : [],
  };
}

/**
 * Compile one `RecipeEffectSpec` into a `sideData.effects[]` entry.
 * @param {RecipeEffectSpec} eff
 * @param {RecipeCompileContext} ctx
 * @returns {Record<string, unknown>}
 */
function compileEffectSpec(eff, ctx) {
  const fid = eff.foundryId || eff.slug;
  const labelSplit = splitLocalizedLabel(eff.label);
  const descSplit = splitLocalizedLabel(eff.description);
  const buffChanges = mapBuffChangesToFoundryChanges(eff.buffs ?? []);
  const explicitChanges = Array.isArray(eff.changes)
    ? eff.changes.map(ch => ({
        key: ch.key,
        mode: ch.mode,
        value: ch.value,
        ...(typeof ch.priority === "number" ? { priority: ch.priority } : {}),
      }))
    : [];

  /** @type {Record<string, unknown>[]} */
  const changes = [];
  const seen = new Set();
  for (const ch of [...buffChanges, ...explicitChanges]) {
    const valSig = typeof ch.value === "string" ? ch.value : JSON.stringify(ch.value);
    const sig = `${ch.key}|${ch.mode}|${valSig}`;
    if (seen.has(sig)) continue;
    seen.add(sig);
    changes.push(ch);
  }

  const seconds = eff.durationSeconds !== undefined
    ? eff.durationSeconds
    : (!eff.durationRounds && !eff.turnDuration && ctx.durationSeconds ? ctx.durationSeconds : null);

  /** @type {Record<string, unknown>} */
  const out = {
    foundryId: fid,
    name: labelSplit.en || fid,
    ...(labelSplit.zh ? { nameZh: labelSplit.zh } : {}),
    ...(eff.img ? { img: eff.img } : {}),
    ...(eff.type ? { type: eff.type } : {}),
    ...(typeof eff.transfer === "boolean" ? { transfer: eff.transfer } : { transfer: false }),
    ...(typeof eff.disabled === "boolean" ? { disabled: eff.disabled } : {}),
    ...(Array.isArray(eff.statuses) && eff.statuses.length > 0 ? { statuses: [...eff.statuses] } : {}),
    ...(changes.length > 0 ? { changes } : {}),
    ...(eff.turnDuration ? { turnDuration: eff.turnDuration } : {}),
    ...(seconds !== null && seconds !== undefined || eff.durationRounds
      ? {
          duration: {
            ...(seconds !== null && seconds !== undefined ? { seconds } : {}),
            ...(eff.durationRounds ? { rounds: eff.durationRounds } : {}),
          },
        }
      : {}),
    ...(descSplit.en ? { description: descSplit.en } : {}),
    ...(descSplit.zh ? { descriptionZh: descSplit.zh } : {}),
    ...(eff.flags ? { flags: structuredClone(eff.flags) } : {}),
  };
  return out;
}

/**
 * Compile one `RecipeActivitySpec` into a `sideData.activities[]` entry.
 * @param {RecipeActivitySpec} act
 * @param {Map<string, string>} effectFoundryIdBySlug
 * @param {boolean} isSpellContext
 * @param {RecipeCompileContext} ctx
 * @returns {Record<string, unknown>}
 */
function compileActivitySpec(act, effectFoundryIdBySlug, isSpellContext, ctx) {
  const fid = act.foundryId || act.slug;
  const labelSplit = splitLocalizedLabel(act.label);
  const descSplit = splitLocalizedLabel(act.description);
  const chooseInstrSplit = splitLocalizedLabel(act.chooseDamageInstruction);
  const compiledActivation = compileActivationSpec(act.activation, ctx);
  const compiledRange = compileRangeSpec(act.range);
  const compiledTarget = compileTargetSpec(act.target);
  const compiledConsumption = compileConsumptionSpec(act, isSpellContext, ctx);

  /** @type {Record<string, unknown>} */
  const out = {
    foundryId: fid,
    type: act.kind,
    ...(labelSplit.en ? { name: labelSplit.en } : {}),
    ...(labelSplit.zh ? { nameZh: labelSplit.zh } : {}),
    ...(act.img ? { img: act.img } : {}),
    ...(compiledActivation ? { activation: compiledActivation } : {}),
    consumption: compiledConsumption,
    ...(act.uses ? { uses: compileUsesBlock(act.uses) } : {}),
    ...(compiledRange ? { range: compiledRange } : {}),
    ...(compiledTarget ? { target: compiledTarget } : {}),
    ...(act.duration ? { duration: structuredClone(act.duration) } : {}),
    ...(descSplit.en ? { description: descSplit.en } : {}),
    ...(descSplit.zh ? { descriptionZh: descSplit.zh } : {}),
    ...(act.otherActivityId ? { otherActivityId: act.otherActivityId } : {}),
  };

  if (act.attack) {
    out.attack = {
      ability: act.attack.ability ?? "",
      bonus: act.attack.bonus !== undefined ? String(act.attack.bonus) : "",
      flat: Boolean(act.attack.flat),
      type: {
        value: act.attack.type ?? "melee",
        classification: act.attack.classification ?? (isSpellContext ? "spell" : "weapon"),
      },
      ...(act.attack.critThreshold !== undefined ? { critical: { threshold: act.attack.critThreshold } } : {}),
    };
  }

  if (act.save) {
    const rawAb = Array.isArray(act.save.ability) ? act.save.ability : [act.save.ability];
    const abilities = rawAb
      .map(a => ABILITY_CODE_MAP[String(a).trim().toLowerCase()] ?? String(a).trim().toLowerCase())
      .filter(Boolean);
    let dcObj;
    if (act.save.dc === undefined) {
      dcObj = { calculation: isSpellContext ? "spellcasting" : "", formula: "" };
    } else if (typeof act.save.dc === "number" || (typeof act.save.dc === "string" && /^\d+$/.test(act.save.dc.trim()))) {
      dcObj = { calculation: "", formula: String(act.save.dc).trim() };
    } else if (typeof act.save.dc === "string") {
      dcObj = { calculation: act.save.dc.trim(), formula: "" };
    } else {
      dcObj = {
        calculation: act.save.dc.calculation ?? "",
        formula: act.save.dc.formula ?? "",
      };
    }
    out.save = { ability: abilities, dc: dcObj };
  }

  if (act.check) {
    const rawAssoc = act.check.associated;
    const associated = Array.isArray(rawAssoc)
      ? [...rawAssoc]
      : (typeof rawAssoc === "string" && rawAssoc.trim() ? [rawAssoc.trim()] : []);
    let dcObj;
    if (act.check.dc === undefined) {
      dcObj = { calculation: "", formula: "" };
    } else if (typeof act.check.dc === "number" || (typeof act.check.dc === "string" && /^\d+$/.test(act.check.dc.trim()))) {
      dcObj = { calculation: "", formula: String(act.check.dc).trim() };
    } else if (typeof act.check.dc === "string") {
      dcObj = { calculation: act.check.dc.trim(), formula: "" };
    } else {
      dcObj = {
        calculation: act.check.dc.calculation ?? "",
        formula: act.check.dc.formula ?? "",
      };
    }
    out.check = {
      ability: act.check.ability ?? "",
      associated,
      dc: dcObj,
    };
  }

  const damageParts = Array.isArray(act.damage)
    ? act.damage.map(d => compileRecipeDamageSpec(d, { isHealing: false }))
    : [];
  if (act.kind === "save" || act.kind === "attack" || act.kind === "damage" || damageParts.length > 0) {
    /** @type {Record<string, unknown>} */
    const dmgBlock = {
      parts: damageParts,
    };
    if (act.kind === "attack") {
      dmgBlock.includeBase = false;
    }
    if (act.kind === "save") {
      dmgBlock.onSave = damageParts.length === 0 ? "none" : (act.save?.onSave ?? "half");
    }
    if (act.allowCritical && act.kind !== "attack") {
      dmgBlock.critical = { allow: true };
    }
    out.damage = dmgBlock;
  }

  if (act.healing) {
    out.healing = compileRecipeDamageSpec(act.healing, { isHealing: true });
  }

  if (Array.isArray(act.effects) && act.effects.length > 0) {
    out.effects = act.effects.map(ref => {
      if (typeof ref === "string") {
        return { foundryId: effectFoundryIdBySlug.get(ref) ?? ref };
      }
      return {
        foundryId: effectFoundryIdBySlug.get(ref.slug) ?? ref.slug,
        ...(typeof ref.onSave === "boolean" ? { onSave: ref.onSave } : {}),
        ...(ref.level ? { level: structuredClone(ref.level) } : {}),
        ...(ref.riders ? { riders: structuredClone(ref.riders) } : {}),
      };
    });
  }

  if (Array.isArray(act.chooseDamageTypes) && act.chooseDamageTypes.length > 0) {
    out.chooseDamageTypes = [...act.chooseDamageTypes];
  }
  if (chooseInstrSplit.en) out.chooseDamageInstruction = chooseInstrSplit.en;
  if (chooseInstrSplit.zh) out.chooseDamageInstructionZh = chooseInstrSplit.zh;

  for (const key of ["restrictions", "summon", "profiles", "creatureTypes", "transform", "roll", "spell", "bonuses", "midiProperties"]) {
    const extraVal = /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (act))[key];
    if (extraVal !== undefined) {
      out[key] = structuredClone(extraVal);
    }
  }

  return out;
}

/**
 * Compile `CompositeRecipeParams` into an improved `sideData` definition.
 * @param {RuleRecipe} recipe
 * @param {CompositeRecipeParams} params
 * @param {RecipeCompileContext} ctx
 * @returns {Record<string, unknown>}
 */
export function compileCompositeToSideData(recipe, params, ctx) {
  const isSpellContext = ctx.isSpell ?? (recipe.match.prop === "spell");
  /** @type {Record<string, unknown>} */
  const sideData = {};
  if (recipe.match.englishName) sideData.name = recipe.match.englishName;
  if (recipe.match.source) sideData.source = recipe.match.source;
  if (params.identifier) sideData.identifier = params.identifier;
  if (params.type) sideData.type = params.type;
  if (params.img) sideData.img = params.img;

  /** @type {Record<string, unknown>} */
  const system = params.system ? structuredClone(params.system) : {};
  if (params.uses) {
    system["uses.max"] = String(params.uses.max);
    system["uses.recovery"] = Array.isArray(params.uses.recovery) ? structuredClone(params.uses.recovery) : [];
    if (params.uses.spent !== undefined) {
      system["uses.spent"] = params.uses.spent;
    }
  }
  if (Object.keys(system).length > 0) {
    sideData.system = system;
  }

  if (Array.isArray(params.advancement) && params.advancement.length > 0) {
    sideData.advancement = structuredClone(params.advancement);
    if (params.advancementMode) sideData.advancementMode = params.advancementMode;
  }
  if (params.flags) {
    sideData.flags = structuredClone(params.flags);
  }

  /** @type {Map<string, string>} */
  const effectFoundryIdBySlug = new Map();
  if (Array.isArray(params.effects) && params.effects.length > 0) {
    for (const eff of params.effects) {
      effectFoundryIdBySlug.set(eff.slug, eff.foundryId || eff.slug);
    }
    sideData.effects = params.effects.map(eff => compileEffectSpec(eff, ctx));
  }

  if (Array.isArray(params.activities) && params.activities.length > 0) {
    sideData.activities = params.activities.map(act =>
      compileActivitySpec(act, effectFoundryIdBySlug, isSpellContext, ctx),
    );
  }

  if (recipe.overrideSrd === true) {
    sideData.ignoreSrdActivities = true;
    sideData.ignoreSrdEffects = true;
    sideData.ignoreSrdAdvancement = true;
  }

  return sideData;
}

/**
 * Compile `PatchRecipeParams` into a surgical overlay `sideData` definition.
 * @param {RuleRecipe} recipe
 * @param {PatchRecipeParams} params
 * @param {RecipeCompileContext} ctx
 * @returns {Record<string, unknown>}
 */
export function compilePatchToSideData(recipe, params, ctx) {
  const isSpellContext = ctx.isSpell ?? (recipe.match.prop === "spell");
  /** @type {Record<string, unknown>} */
  const sideData = {};
  if (params.identifier) sideData.identifier = params.identifier;
  if (params.type) sideData.type = params.type;
  if (params.img) sideData.img = params.img;

  /** @type {Record<string, unknown>} */
  const system = params.system ? structuredClone(params.system) : {};
  if (params.uses) {
    system["uses.max"] = String(params.uses.max);
    system["uses.recovery"] = Array.isArray(params.uses.recovery) ? structuredClone(params.uses.recovery) : [];
    if (params.uses.spent !== undefined) system["uses.spent"] = params.uses.spent;
  }
  if (Object.keys(system).length > 0) sideData.system = system;

  if (Array.isArray(params.advancement) && params.advancement.length > 0) {
    sideData.advancement = structuredClone(params.advancement);
    if (params.advancementMode) sideData.advancementMode = params.advancementMode;
  }
  if (params.flags) sideData.flags = structuredClone(params.flags);

  /** @type {Map<string, string>} */
  const effectFoundryIdBySlug = new Map();
  const rawEffects = Array.isArray(params.appendEffects) && params.appendEffects.length > 0
    ? params.appendEffects
    : (Array.isArray(params.replaceEffects) && params.replaceEffects.length > 0 ? params.replaceEffects : null);
  if (rawEffects) {
    for (const eff of rawEffects) {
      effectFoundryIdBySlug.set(eff.slug, eff.foundryId || eff.slug);
    }
    sideData.effects = rawEffects.map(eff => compileEffectSpec(eff, ctx));
    if (Array.isArray(params.appendEffects) && params.appendEffects.length > 0) {
      sideData.effectsMode = "append";
    }
  }

  const rawActivities = Array.isArray(params.appendActivities) && params.appendActivities.length > 0
    ? params.appendActivities
    : (Array.isArray(params.replaceActivities) && params.replaceActivities.length > 0 ? params.replaceActivities : null);
  if (rawActivities) {
    sideData.activities = rawActivities.map(act =>
      compileActivitySpec(act, effectFoundryIdBySlug, isSpellContext, ctx),
    );
    if (Array.isArray(params.appendActivities) && params.appendActivities.length > 0) {
      sideData.activitiesMode = "append";
    }
  }

  if (Array.isArray(params.removeActivityIds) && params.removeActivityIds.length > 0) {
    sideData.removeActivityIds = [...params.removeActivityIds];
  }
  if (Array.isArray(params.stripEffectFlagNamespaces) && params.stripEffectFlagNamespaces.length > 0) {
    sideData.stripEffectFlagNamespaces = [...params.stripEffectFlagNamespaces];
  }

  if (recipe.overrideSrd === true) {
    sideData.ignoreSrdActivities = true;
    sideData.ignoreSrdEffects = true;
    sideData.ignoreSrdAdvancement = true;
  }

  return sideData;
}

/**
 * Deduce default `RecipeActivityKind` from semantic clauses when omitted on shorthand modes/phases.
 * @param {{
 *   kind?: RecipeActivityKind,
 *   attack?: unknown,
 *   save?: unknown,
 *   healing?: unknown,
 *   damage?: unknown,
 *   check?: unknown,
 * }} obj
 * @returns {RecipeActivityKind}
 */
function inferActivityKind(obj) {
  if (typeof obj.kind === "string") return obj.kind;
  if (obj.attack) return "attack";
  if (obj.save) return "save";
  if (obj.healing) return "heal";
  if (Array.isArray(obj.damage) && obj.damage.length > 0) return "damage";
  if (obj.check) return "check";
  return "utility";
}

/**
 * Expand `exclusive-modes` -> `CompositeRecipeParams`.
 * @param {ExclusiveModesRecipeParams} params
 * @param {boolean} isSpellContext
 * @returns {CompositeRecipeParams}
 */
function expandExclusiveModes(params, isSpellContext) {
  /** @type {RecipeEffectSpec[]} */
  const effects = [...(params.sharedEffects ?? [])];
  const sharedSlugs = (params.sharedEffects ?? []).map(e => e.slug);
  /** @type {RecipeActivitySpec[]} */
  const activities = [];

  for (const mode of params.modes) {
    const modeEffects = mode.effects ?? [];
    for (const eff of modeEffects) effects.push(eff);
    const attachedSlugs = [
      ...modeEffects.map(e => e.slug),
      ...(mode.attachSharedEffects !== false ? sharedSlugs : []),
    ];
    activities.push({
      slug: mode.slug,
      ...(mode.foundryId ? { foundryId: mode.foundryId } : {}),
      kind: inferActivityKind(mode),
      label: mode.label,
      ...(mode.activation !== undefined ? { activation: mode.activation } : {}),
      spellSlot: mode.spellSlot ?? isSpellContext,
      ...(mode.consume ? { consume: mode.consume } : {}),
      ...(mode.range !== undefined ? { range: mode.range } : {}),
      ...(mode.target ? { target: mode.target } : {}),
      ...(mode.duration ? { duration: mode.duration } : {}),
      ...(mode.description ? { description: mode.description } : {}),
      ...(mode.attack ? { attack: mode.attack } : {}),
      ...(mode.save ? { save: mode.save } : {}),
      ...(mode.check ? { check: mode.check } : {}),
      ...(mode.damage ? { damage: mode.damage } : {}),
      ...(mode.healing ? { healing: mode.healing } : {}),
      ...(mode.allowCritical ? { allowCritical: mode.allowCritical } : {}),
      ...(attachedSlugs.length > 0 ? { effects: attachedSlugs } : {}),
    });
  }

  if (Array.isArray(params.extraActivities)) {
    activities.push(...params.extraActivities);
  }

  return {
    ...(params.uses ? { uses: params.uses } : {}),
    ...(params.system ? { system: params.system } : {}),
    effects,
    activities,
  };
}

/**
 * Expand `zone-hazard` -> `CompositeRecipeParams`.
 * @param {ZoneHazardRecipeParams} params
 * @param {boolean} isSpellContext
 * @returns {CompositeRecipeParams}
 */
function expandZoneHazard(params, isSpellContext) {
  const effects = [...(params.effects ?? [])];
  const effectSlugs = effects.map(e => e.slug);
  /** @type {RecipeActivitySpec[]} */
  const activities = [];

  const castSpec = params.cast ?? {};
  const castHasSave = Boolean(castSpec.save);
  const castHasDmg = Boolean(castSpec.damage && castSpec.damage.length > 0);
  const castKind = castHasSave ? "save" : (castSpec.healing ? "heal" : (castHasDmg ? "damage" : "utility"));
  activities.push({
    slug: castSpec.slug ?? "cast",
    ...(castSpec.foundryId ? { foundryId: castSpec.foundryId } : {}),
    kind: castKind,
    label: castSpec.label ?? DEFAULT_LABELS.cast,
    ...(castSpec.activation !== undefined ? { activation: castSpec.activation } : {}),
    spellSlot: castSpec.spellSlot ?? isSpellContext,
    ...(castSpec.range !== undefined ? { range: castSpec.range } : {}),
    ...(castSpec.target ? { target: castSpec.target } : {}),
    ...(castSpec.save ? { save: castSpec.save } : {}),
    ...(castSpec.damage ? { damage: castSpec.damage } : {}),
    ...(castSpec.healing ? { healing: castSpec.healing } : {}),
    ...(castSpec.description ? { description: castSpec.description } : {}),
    ...(castSpec.attachEffects !== false && effectSlugs.length > 0 ? { effects: effectSlugs } : {}),
  });

  const triggerList = Array.isArray(params.triggers) && params.triggers.length > 0
    ? params.triggers
    : (params.trigger ? [params.trigger] : []);
  for (let i = 0; i < triggerList.length; i += 1) {
    const tr = triggerList[i];
    const trigActivation = tr.activation !== undefined
      ? tr.activation
      : { type: "", ...(tr.condition ? { condition: tr.condition } : {}), override: true };
    activities.push({
      slug: tr.slug ?? (triggerList.length === 1 ? "trigger" : `trigger-${i}`),
      ...(tr.foundryId ? { foundryId: tr.foundryId } : {}),
      kind: inferActivityKind(tr),
      label: tr.label,
      activation: trigActivation,
      spellSlot: tr.spellSlot ?? false,
      range: tr.range ?? { units: "any", override: true },
      ...(tr.target ? { target: tr.target } : {}),
      ...(tr.save ? { save: tr.save } : {}),
      ...(tr.damage ? { damage: tr.damage } : {}),
      ...(tr.healing ? { healing: tr.healing } : {}),
      ...(tr.allowCritical ? { allowCritical: tr.allowCritical } : {}),
      ...(tr.description ? { description: tr.description } : {}),
      ...(tr.attachEffects === true && effectSlugs.length > 0 ? { effects: effectSlugs } : {}),
    });
  }

  if (params.reposition) {
    activities.push({
      slug: params.reposition.slug ?? "reposition",
      ...(params.reposition.foundryId ? { foundryId: params.reposition.foundryId } : {}),
      kind: "utility",
      label: params.reposition.label ?? DEFAULT_LABELS.reposition,
      activation: params.reposition.activation ?? "action",
      spellSlot: params.reposition.spellSlot ?? false,
      ...(params.reposition.range !== undefined ? { range: params.reposition.range } : {}),
      ...(params.reposition.target ? { target: params.reposition.target } : {}),
      ...(params.reposition.description ? { description: params.reposition.description } : {}),
    });
  }

  if (Array.isArray(params.extraActivities)) {
    activities.push(...params.extraActivities);
  }

  return {
    ...(params.uses ? { uses: params.uses } : {}),
    ...(params.system ? { system: params.system } : {}),
    effects,
    activities,
  };
}

/**
 * Expand `phased-state` -> `CompositeRecipeParams`.
 * @param {PhasedStateRecipeParams} params
 * @param {boolean} isSpellContext
 * @returns {CompositeRecipeParams}
 */
function expandPhasedState(params, isSpellContext) {
  const effects = [...(params.effects ?? [])];
  const phases = Array.isArray(params.phases) && params.phases.length > 0
    ? params.phases
    : (params.followup ? [params.followup] : []);
  /** @type {RecipeActivitySpec[]} */
  const activities = [
    {
      ...params.initial,
      slug: params.initial.slug ?? "initial",
      kind: inferActivityKind(params.initial),
      spellSlot: params.initial.spellSlot ?? isSpellContext,
      ...(!params.initial.effects && effects.length > 0 ? { effects: effects.map(e => e.slug) } : {}),
    },
  ];
  for (let i = 0; i < phases.length; i += 1) {
    const ph = phases[i];
    activities.push({
      ...ph,
      slug: ph.slug ?? (phases.length === 1 ? "followup" : `phase-${i}`),
      kind: inferActivityKind(ph),
      spellSlot: ph.spellSlot ?? false,
    });
  }

  return {
    ...(params.uses ? { uses: params.uses } : {}),
    ...(params.system ? { system: params.system } : {}),
    effects,
    activities,
  };
}

/**
 * Expand `mark-rider` -> `CompositeRecipeParams`.
 * @param {MarkRiderRecipeParams} params
 * @param {boolean} isSpellContext
 * @returns {CompositeRecipeParams}
 */
function expandMarkRider(params, isSpellContext) {
  const effects = [...(params.effects ?? [])];
  if (params.mark?.effect) {
    effects.unshift(params.mark.effect);
  }
  const markEffectRef = params.mark?.effect?.slug ? [params.mark.effect.slug] : effects.slice(0, 1).map(e => e.slug);
  /** @type {RecipeActivitySpec[]} */
  const activities = [];

  const markSpec = params.mark ?? {};
  activities.push({
    slug: markSpec.slug ?? "mark",
    ...(markSpec.foundryId ? { foundryId: markSpec.foundryId } : {}),
    kind: markSpec.save ? "save" : "utility",
    label: markSpec.label ?? DEFAULT_LABELS.mark,
    ...(markSpec.activation !== undefined ? { activation: markSpec.activation } : {}),
    spellSlot: markSpec.spellSlot ?? isSpellContext,
    ...(markSpec.range !== undefined ? { range: markSpec.range } : {}),
    ...(markSpec.target ? { target: markSpec.target } : {}),
    ...(markSpec.save ? { save: markSpec.save } : {}),
    ...(markSpec.description ? { description: markSpec.description } : {}),
    ...(markEffectRef.length > 0 ? { effects: markEffectRef } : {}),
  });

  const rider = params.rider;
  activities.push({
    slug: rider.slug ?? "rider",
    ...(rider.foundryId ? { foundryId: rider.foundryId } : {}),
    kind: "damage",
    label: rider.label ?? DEFAULT_LABELS.rider,
    activation: rider.activation ?? { type: "", condition: rider.condition ?? DEFAULT_LABELS.onHit, override: true },
    spellSlot: rider.spellSlot ?? false,
    range: rider.range ?? { units: "any", override: true },
    ...(rider.target ? { target: rider.target } : {}),
    damage: rider.damage,
    ...(rider.allowCritical !== undefined ? { allowCritical: rider.allowCritical } : { allowCritical: true }),
    ...(rider.description ? { description: rider.description } : {}),
  });

  if (params.transfer !== false) {
    const tr = params.transfer ?? {};
    activities.push({
      slug: tr.slug ?? "transfer",
      ...(tr.foundryId ? { foundryId: tr.foundryId } : {}),
      kind: "utility",
      label: tr.label ?? DEFAULT_LABELS.transfer,
      activation: tr.activation ?? {
        type: "bonus",
        value: null,
        condition: tr.condition ?? DEFAULT_LABELS.transferCond,
        override: true,
      },
      spellSlot: tr.spellSlot ?? false,
      ...(tr.range !== undefined ? { range: tr.range } : {}),
      ...(tr.target ? { target: tr.target } : {}),
      ...(tr.description ? { description: tr.description } : {}),
      ...(tr.attachMarkEffect !== false && markEffectRef.length > 0 ? { effects: markEffectRef } : {}),
    });
  }

  if (Array.isArray(params.extraActivities)) {
    activities.push(...params.extraActivities);
  }

  return {
    ...(params.uses ? { uses: params.uses } : {}),
    ...(params.system ? { system: params.system } : {}),
    effects,
    activities,
  };
}

/**
 * Expand `smite` -> `CompositeRecipeParams`.
 * @param {SmiteRecipeParams} params
 * @param {boolean} isSpellContext
 * @returns {CompositeRecipeParams}
 */
function expandSmite(params, isSpellContext) {
  const effects = [...(params.effects ?? [])];
  if (params.effect) effects.unshift(params.effect);
  const effRefs = effects.map(e => e.slug);
  /** @type {RecipeActivitySpec[]} */
  const activities = [];

  if (params.save && params.separateSaveActivity) {
    activities.push({
      slug: "smite",
      ...(params.foundryId ? { foundryId: params.foundryId } : {}),
      kind: "damage",
      label: params.label ?? DEFAULT_LABELS.cast,
      ...(params.activation !== undefined ? { activation: params.activation } : {}),
      spellSlot: params.spellSlot ?? isSpellContext,
      ...(params.range !== undefined ? { range: params.range } : {}),
      ...(params.target ? { target: params.target } : {}),
      damage: params.damage,
      ...(params.allowCritical !== undefined ? { allowCritical: params.allowCritical } : { allowCritical: true }),
      ...(params.description ? { description: params.description } : {}),
    });
    activities.push({
      slug: "smite-save",
      kind: "save",
      label: params.saveLabel ?? DEFAULT_LABELS.smiteSave,
      activation: {
        type: "",
        value: null,
        condition: params.saveCondition ?? DEFAULT_LABELS.onHit,
        override: true,
      },
      spellSlot: false,
      save: params.save,
      ...(effRefs.length > 0 ? { effects: effRefs } : {}),
    });
  } else {
    activities.push({
      slug: "smite",
      ...(params.foundryId ? { foundryId: params.foundryId } : {}),
      kind: params.save ? "save" : "damage",
      ...(params.label ? { label: params.label } : {}),
      ...(params.activation !== undefined ? { activation: params.activation } : {}),
      spellSlot: params.spellSlot ?? isSpellContext,
      ...(params.range !== undefined ? { range: params.range } : {}),
      ...(params.target ? { target: params.target } : {}),
      ...(params.save ? { save: params.save } : {}),
      damage: params.damage,
      ...(params.allowCritical !== undefined ? { allowCritical: params.allowCritical } : {}),
      ...(effRefs.length > 0 ? { effects: effRefs } : {}),
      ...(params.description ? { description: params.description } : {}),
    });
  }

  if (Array.isArray(params.extraActivities)) {
    activities.push(...params.extraActivities);
  }

  return {
    ...(params.system ? { system: params.system } : {}),
    effects,
    activities,
  };
}

/**
 * Expand `enchant-item` -> `CompositeRecipeParams`.
 * @param {EnchantItemRecipeParams} params
 * @param {boolean} isSpellContext
 * @param {RecipeCompileContext} ctx
 * @returns {CompositeRecipeParams}
 */
function expandEnchantItem(params, isSpellContext, ctx) {
  /** @type {RecipeEffectSpec[]} */
  const effects = params.enchantmentEffects.map(opt => {
    /** @type {import('../../../../types/recipes.d.ts').RecipeEffectChangeSpec[]} */
    const changes = [];
    if (opt.magical) {
      changes.push({ key: "system.properties", mode: "ADD", value: "mgc" });
    }
    if (opt.attackBonus !== undefined) {
      changes.push({ key: "system.attack.bonus", mode: "ADD", value: String(opt.attackBonus) });
    }
    if (opt.magicalBonus !== undefined) {
      changes.push({ key: "system.magicalBonus", mode: "UPGRADE", value: opt.magicalBonus });
    }
    if (Array.isArray(opt.damage)) {
      for (const dmg of opt.damage) {
        changes.push({ key: "system.damage.parts", mode: "ADD", value: [[dmg.formula, dmg.type]] });
      }
    }
    if (Array.isArray(opt.changes)) {
      changes.push(...opt.changes);
    }

    const flags = opt.levelRange
      ? { dnd5e: { enchantment: { level: structuredClone(opt.levelRange) } } }
      : undefined;

    return {
      slug: opt.slug,
      ...(opt.foundryId ? { foundryId: opt.foundryId } : {}),
      label: opt.label,
      type: "enchantment",
      durationSeconds: opt.durationSeconds !== undefined ? opt.durationSeconds : (ctx.durationSeconds ?? 3600),
      ...(opt.buffs ? { buffs: opt.buffs } : {}),
      ...(changes.length > 0 ? { changes } : {}),
      ...(opt.description ? { description: opt.description } : {}),
      ...(flags ? { flags } : {}),
    };
  });

  /** @type {RecipeActivitySpec[]} */
  const activities = [
    {
      slug: "enchant",
      ...(params.foundryId ? { foundryId: params.foundryId } : {}),
      kind: "enchant",
      label: params.label ?? DEFAULT_LABELS.enchant,
      ...(params.activation !== undefined ? { activation: params.activation } : {}),
      spellSlot: params.spellSlot ?? isSpellContext,
      ...(params.range !== undefined ? { range: params.range } : {}),
      ...(params.target ? { target: params.target } : {}),
      restrictions: params.restrictions ?? { type: "weapon" },
      effects: params.enchantmentEffects.map(opt =>
        opt.levelRange
          ? { slug: opt.slug, level: structuredClone(opt.levelRange) }
          : opt.slug,
      ),
    },
    ...(params.extraActivities ?? []),
  ];

  return {
    ...(params.uses ? { uses: params.uses } : {}),
    ...(params.system ? { system: params.system } : {}),
    effects,
    activities,
  };
}

/**
 * Expand `resource-pool` -> `CompositeRecipeParams`.
 * @param {ResourcePoolRecipeParams} params
 * @returns {CompositeRecipeParams}
 */
function expandResourcePool(params) {
  return {
    identifier: params.identifier,
    uses: {
      ...(params.spent !== undefined ? { spent: params.spent } : {}),
      max: params.max,
      recovery: params.recovery,
    },
    ...(params.system ? { system: params.system } : {}),
  };
}

/**
 * Expand `ability-cap-asi` -> `CompositeRecipeParams`.
 * @param {RuleRecipe} recipe
 * @param {AbilityCapAsiRecipeParams} params
 * @returns {CompositeRecipeParams}
 */
function expandAbilityCapAsi(recipe, params) {
  return {
    ...(params.identifier ? { identifier: params.identifier } : {}),
    ...(params.system ? { system: params.system } : {}),
    advancement: [
      {
        type: "AbilityScoreImprovement",
        level: params.level,
        title: params.title || recipe.match.englishName || recipe.match.chineseName || "Ability Score Improvement",
        configuration: {
          points: params.points ?? 0,
          cap: params.cap,
          max: params.max,
          fixed: { str: 0, dex: 0, con: 0, int: 0, wis: 0, cha: 0, ...params.fixed },
          locked: params.locked ? [...params.locked] : [],
        },
      },
    ],
  };
}

/**
 * Compile any validated `RuleRecipe` via two-tier lowering onto improved `sideData`.
 * @param {RuleRecipe} recipe
 * @param {RecipeCompileContext} [context]
 * @returns {CompiledRecipeOutput}
 */
export function compileRecipe(recipe, context = {}) {
  const recipeId = deriveRecipeId(recipe);
  const priority = recipe.priority ?? "default";
  const overrideSrd = Boolean(recipe.overrideSrd);
  const isSpellContext = context.isSpell ?? (recipe.match.prop === "spell");
  const ctx = { ...context, isSpell: isSpellContext };

  /** @type {Record<string, unknown>} */
  let sideData;
  switch (recipe.template) {
    case "composite":
      sideData = compileCompositeToSideData(recipe, recipe.params, ctx);
      break;
    case "patch":
      sideData = compilePatchToSideData(recipe, recipe.params, ctx);
      break;
    case "exclusive-modes":
      sideData = compileCompositeToSideData(recipe, expandExclusiveModes(recipe.params, isSpellContext), ctx);
      break;
    case "zone-hazard":
      sideData = compileCompositeToSideData(recipe, expandZoneHazard(recipe.params, isSpellContext), ctx);
      break;
    case "phased-state":
      sideData = compileCompositeToSideData(recipe, expandPhasedState(recipe.params, isSpellContext), ctx);
      break;
    case "mark-rider":
      sideData = compileCompositeToSideData(recipe, expandMarkRider(recipe.params, isSpellContext), ctx);
      break;
    case "smite":
      sideData = compileCompositeToSideData(recipe, expandSmite(recipe.params, isSpellContext), ctx);
      break;
    case "enchant-item":
      sideData = compileCompositeToSideData(recipe, expandEnchantItem(recipe.params, isSpellContext, ctx), ctx);
      break;
    case "resource-pool":
      sideData = compileCompositeToSideData(recipe, expandResourcePool(recipe.params), ctx);
      break;
    case "ability-cap-asi":
      sideData = compileCompositeToSideData(recipe, expandAbilityCapAsi(recipe, recipe.params), ctx);
      break;
  }

  return {
    recipeId,
    template: recipe.template,
    priority,
    overrideSrd,
    sideData,
  };
}
