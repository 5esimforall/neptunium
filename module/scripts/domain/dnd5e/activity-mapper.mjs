// @ts-check

import {
  DEFAULT_SPELL_IMG,
  STANDARD_DAMAGE_SET,
  STANDARD_DND5E_CONDITIONS,
  createBaseActivity,
  deterministicFoundryId,
} from "../conversion-utils.mjs";
import {
  formatActivationConditionLabel,
  formatBuffEffectDisplayName,
  formatConditionLabel,
  formatDamageTypeLabel,
  formatOngoingRepeatActivityName,
  formatVariantFallbackLabel,
} from "./automation-labels.mjs";
import { resolveCreatureAttack, resolveSavingThrow } from "./creature-math.mjs";
import { mapClausesToDamageBlocks } from "./damage-parts.mjs";
import { applyAttackOtherActivityPolicy } from "./dnd5e-rules.mjs";

/** @typedef {import('../../../../types/foundry-dnd5e.d.ts').Dnd5eActiveEffectChange} Dnd5eActiveEffectChange */
/** @typedef {import('../../../../types/foundry-dnd5e.d.ts').Dnd5eActiveEffectData} Dnd5eActiveEffectData */
/** @typedef {import('../../../../types/foundry-dnd5e.d.ts').Dnd5eActivity} Dnd5eActivity */
/** @typedef {import('../../../../types/foundry-dnd5e.d.ts').Dnd5eUsesRecoveryRule} Dnd5eUsesRecoveryRule */
/** @typedef {import('../../../../types/rule-semantics.d.ts').ActivityMappingOptions} ActivityMappingOptions */
/** @typedef {import('../../../../types/rule-semantics.d.ts').AutomationLabelLocale} AutomationLabelLocale */
/** @typedef {import('../../../../types/rule-semantics.d.ts').BuffChangeIr} BuffChangeIr */
/** @typedef {import('../../../../types/rule-semantics.d.ts').BuffEffectIr} BuffEffectIr */
/** @typedef {import('../../../../types/rule-semantics.d.ts').MappedAutomationResult} MappedAutomationResult */
/** @typedef {import('../../../../types/rule-semantics.d.ts').ResolvedCreatureAttack} ResolvedCreatureAttack */
/** @typedef {import('../../../../types/rule-semantics.d.ts').ResolvedDamageBlock} ResolvedDamageBlock */
/** @typedef {import('../../../../types/rule-semantics.d.ts').RuleSemanticsIr} RuleSemanticsIr */
/** @typedef {import('../../../../types/rule-semantics.d.ts').TargetAreaIr} TargetAreaIr */

/**
 * Build native Foundry `ActiveEffect` definitions for detected standard conditions.
 * @param {{
 *   conditions: string[],
 *   canonicalKey: string,
 *   durationSeconds?: number | null,
 *   fallbackImg?: string,
 *   locale?: AutomationLabelLocale,
 * }} params
 * @returns {Dnd5eActiveEffectData[]}
 */
export function buildConditionEffects({
  conditions,
  canonicalKey,
  durationSeconds = null,
  fallbackImg = DEFAULT_SPELL_IMG,
  locale = "en",
}) {
  return conditions.map((cond, idx) => {
    const label = formatConditionLabel(cond, locale);
    const icon = STANDARD_DND5E_CONDITIONS.has(cond)
      ? `systems/dnd5e/icons/svg/statuses/${cond}.svg`
      : fallbackImg;
    return {
      _id: deterministicFoundryId(`${canonicalKey}|cond-effect|${cond}`),
      name: label,
      img: icon,
      type: "base",
      origin: null,
      transfer: false,
      disabled: false,
      duration: {
        startTime: null,
        seconds: durationSeconds,
        combat: null,
        rounds: null,
        turns: null,
        startRound: null,
        startTurn: null,
      },
      changes: [],
      statuses: [cond],
      description: "",
      tint: "#ffffff",
      sort: idx * 10,
      flags: {},
      system: {},
    };
  });
}

/**
 * Map a single structured `BuffChangeIr` into native Foundry `dnd5e` `5.3.x` `ActiveEffect` change entries.
 * @param {BuffChangeIr} ch
 * @returns {Dnd5eActiveEffectChange[]}
 */
function mapBuffChangeToFoundryChanges(ch) {
  switch (ch.kind) {
    case "ac-bonus":
      return [{ key: "system.attributes.ac.bonus", mode: 2, value: ch.value }];
    case "ac-calc-mage":
      return [{ key: "system.attributes.ac.calc", mode: 5, value: "mage" }];
    case "ac-formula":
      return [
        { key: "system.attributes.ac.calc", mode: 5, value: "custom" },
        { key: "system.attributes.ac.formula", mode: 5, value: ch.value },
      ];
    case "ac-min":
      return [{ key: "system.attributes.ac.min", mode: 4, value: ch.value }];
    case "save-bonus":
      return [{ key: "system.bonuses.abilities.save", mode: 2, value: ch.value }];
    case "speed-add":
      return [{ key: "system.attributes.movement.walk", mode: 2, value: ch.value }];
    case "speed-multiply":
      return [{ key: "system.attributes.movement.walk", mode: 1, value: ch.value }];
    case "speed-grant":
      if (ch.target === "hover") {
        return [{ key: "system.attributes.movement.hover", mode: 5, value: "true" }];
      }
      return ch.target ? [{ key: `system.attributes.movement.${ch.target}`, mode: 4, value: ch.value }] : [];
    case "damage-resist":
      return [
        { key: "system.traits.dr.value", mode: 2, value: ch.value },
        ...(ch.bypasses ?? []).map(b => ({ key: "system.traits.dr.bypasses", mode: 2, value: b })),
      ];
    case "damage-immune":
      return [{ key: "system.traits.di.value", mode: 2, value: ch.value }];
    case "condition-immune":
      return [{ key: "system.traits.ci.value", mode: 2, value: ch.value }];
    case "sense-grant":
      return ch.target ? [{ key: `system.attributes.senses.ranges.${ch.target}`, mode: 4, value: ch.value }] : [];
    default:
      return [];
  }
}

/**
 * Build native Foundry `ActiveEffect` definitions for extracted high-confidence buff effects.
 * @param {{
 *   buffEffects: BuffEffectIr[],
 *   baseName?: string,
 *   canonicalKey: string,
 *   durationSeconds?: number | null,
 *   fallbackImg?: string,
 *   sortOffset?: number,
 *   locale?: AutomationLabelLocale,
 * }} params
 * @returns {Dnd5eActiveEffectData[]}
 */
export function buildBuffEffects({
  buffEffects,
  baseName = "",
  canonicalKey,
  durationSeconds = null,
  fallbackImg = DEFAULT_SPELL_IMG,
  sortOffset = 0,
  locale = "en",
}) {
  /** @type {Dnd5eActiveEffectData[]} */
  const built = [];
  for (let idx = 0; idx < buffEffects.length; idx += 1) {
    const buff = buffEffects[idx];
    /** @type {Dnd5eActiveEffectChange[]} */
    const rawChanges = buff.changes.flatMap(mapBuffChangeToFoundryChanges);
    /** @type {Dnd5eActiveEffectChange[]} */
    const changes = [];
    const seen = new Set();
    for (const ch of rawChanges) {
      const sig = `${ch.key}|${ch.mode}|${ch.value}`;
      if (seen.has(sig)) continue;
      seen.add(sig);
      changes.push(ch);
    }
    if (!changes.length) continue;

    const effectName = formatBuffEffectDisplayName({ baseName, buff, locale });

    built.push({
      _id: deterministicFoundryId(`${canonicalKey}|buff-effect|${buff.slug}`),
      name: effectName,
      img: fallbackImg,
      type: "base",
      origin: null,
      transfer: false,
      disabled: false,
      duration: {
        startTime: null,
        seconds: durationSeconds,
        combat: null,
        rounds: null,
        turns: null,
        startRound: null,
        startTurn: null,
      },
      changes,
      statuses: [],
      description: "",
      tint: "#ffffff",
      sort: sortOffset + idx * 10,
      flags: {},
      system: {},
    });
  }
  return built;
}

/**
 * Compute an approximate suffix name for forked activities when multiple variants are emitted.
 * @param {ResolvedDamageBlock} block
 * @param {number} idx
 * @param {AutomationLabelLocale} [locale]
 * @returns {string}
 */
function formatDamageBlockLabel(block, idx, locale = "en") {
  if (block.label) return block.label;
  const p = block.parts[0];
  if (!p) return idx > 0 ? formatVariantFallbackLabel(idx, locale) : "";
  const dieText = p.number && p.denomination
    ? `${p.number}d${p.denomination}`
    : (p.custom.enabled ? p.custom.formula : p.bonus);
  const dmgTypes = p.types
    .filter(t => STANDARD_DAMAGE_SET.has(t))
    .map(t => formatDamageTypeLabel(t, locale))
    .join("/");
  return [dieText, dmgTypes].filter(Boolean).join(" ").trim() || (idx > 0 ? formatVariantFallbackLabel(idx, locale) : "");
}

/**
 * Build a `save` activity from immutable descriptors.
 * @param {{
 *   id: string,
 *   sort: number,
 *   name?: string,
 *   activation: { type: string, value: number | null, condition: string, override?: boolean },
 *   spellSlot: boolean,
 *   saveAbility: string[],
 *   saveDc: { calculation: string, formula: string },
 *   damageBlock?: ResolvedDamageBlock | null,
 *   effects?: Array<{ _id: string }>,
 *   uses?: { spent?: number, max?: string, recovery?: Dnd5eUsesRecoveryRule[] },
 *   consumptionTargets?: Record<string, unknown>[],
 *   range?: { value?: string, units?: string, special?: string, override?: boolean },
 *   target?: TargetAreaIr | Record<string, unknown>,
 * }} p
 * @returns {Dnd5eActivity}
 */
function buildSaveActivity(p) {
  const act = createBaseActivity({
    id: p.id,
    type: "save",
    sort: p.sort,
    name: p.name ?? "",
    activation: p.activation,
    spellSlot: p.spellSlot,
    uses: p.uses,
    range: p.range,
    target: /** @type {Record<string, unknown> | undefined} */ (p.target),
  });
  if (p.consumptionTargets?.length) {
    act.consumption.targets = structuredClone(p.consumptionTargets);
  }
  act.save = {
    ability: [...p.saveAbility],
    dc: {
      calculation: p.saveDc.calculation,
      formula: p.saveDc.formula,
    },
  };
  act.damage = {
    onSave: p.damageBlock?.onSave ?? "none",
    parts: p.damageBlock ? structuredClone(p.damageBlock.parts) : [],
    ...(p.damageBlock?.allowCritical ? { critical: { allow: true } } : {}),
  };
  if (p.effects?.length) act.effects = structuredClone(p.effects);
  return act;
}

/**
 * Build an `attack` activity from immutable descriptors.
 * @param {{
 *   id: string,
 *   sort: number,
 *   name?: string,
 *   activation: { type: string, value: number | null, condition: string, override?: boolean },
 *   spellSlot: boolean,
 *   attackTypeValue: "melee" | "ranged",
 *   attackTypeClassification: "weapon" | "spell",
 *   attackAbility: string,
 *   attackBonus: string,
 *   attackFlat: boolean,
 *   damageBlock?: ResolvedDamageBlock | null,
 *   effects?: Array<{ _id: string }>,
 *   uses?: { spent?: number, max?: string, recovery?: Dnd5eUsesRecoveryRule[] },
 *   consumptionTargets?: Record<string, unknown>[],
 *   range?: { value?: string, units?: string, special?: string, override?: boolean },
 *   target?: TargetAreaIr | Record<string, unknown>,
 * }} p
 * @returns {Dnd5eActivity}
 */
function buildAttackActivity(p) {
  const act = createBaseActivity({
    id: p.id,
    type: "attack",
    sort: p.sort,
    name: p.name ?? "",
    activation: p.activation,
    spellSlot: p.spellSlot,
    uses: p.uses,
    range: p.range,
    target: /** @type {Record<string, unknown> | undefined} */ (p.target),
  });
  if (p.consumptionTargets?.length) {
    act.consumption.targets = structuredClone(p.consumptionTargets);
  }
  act.attack = {
    ability: p.attackAbility,
    bonus: p.attackBonus,
    critical: { threshold: null },
    flat: p.attackFlat,
    type: {
      value: p.attackTypeValue,
      classification: p.attackTypeClassification,
    },
  };
  act.damage = {
    critical: { bonus: "" },
    includeBase: false,
    parts: p.damageBlock ? structuredClone(p.damageBlock.parts) : [],
  };
  if (p.effects?.length) act.effects = structuredClone(p.effects);
  return act;
}

/**
 * Build a `heal` activity from immutable descriptors.
 * @param {{
 *   id: string,
 *   sort: number,
 *   name?: string,
 *   activation: { type: string, value: number | null, condition: string, override?: boolean },
 *   spellSlot: boolean,
 *   damageBlock: ResolvedDamageBlock,
 *   effects?: Array<{ _id: string }>,
 *   uses?: { spent?: number, max?: string, recovery?: Dnd5eUsesRecoveryRule[] },
 *   consumptionTargets?: Record<string, unknown>[],
 *   range?: { value?: string, units?: string, special?: string, override?: boolean },
 *   target?: TargetAreaIr | Record<string, unknown>,
 * }} p
 * @returns {Dnd5eActivity}
 */
function buildHealActivity(p) {
  const act = createBaseActivity({
    id: p.id,
    type: "heal",
    sort: p.sort,
    name: p.name ?? "",
    activation: p.activation,
    spellSlot: p.spellSlot,
    uses: p.uses,
    range: p.range,
    target: /** @type {Record<string, unknown> | undefined} */ (p.target),
  });
  if (p.consumptionTargets?.length) {
    act.consumption.targets = structuredClone(p.consumptionTargets);
  }
  act.healing = structuredClone(p.damageBlock.parts[0]);
  if (p.effects?.length) act.effects = structuredClone(p.effects);
  return act;
}

/**
 * Build a standalone `damage` activity from immutable descriptors.
 * @param {{
 *   id: string,
 *   sort: number,
 *   name?: string,
 *   activation: { type: string, value: number | null, condition: string, override?: boolean },
 *   spellSlot: boolean,
 *   damageBlock: ResolvedDamageBlock,
 *   effects?: Array<{ _id: string }>,
 *   uses?: { spent?: number, max?: string, recovery?: Dnd5eUsesRecoveryRule[] },
 *   consumptionTargets?: Record<string, unknown>[],
 *   range?: { value?: string, units?: string, special?: string, override?: boolean },
 *   target?: TargetAreaIr | Record<string, unknown>,
 * }} p
 * @returns {Dnd5eActivity}
 */
function buildDamageActivity(p) {
  const act = createBaseActivity({
    id: p.id,
    type: "damage",
    sort: p.sort,
    name: p.name ?? "",
    activation: p.activation,
    spellSlot: p.spellSlot,
    uses: p.uses,
    range: p.range,
    target: /** @type {Record<string, unknown> | undefined} */ (p.target),
  });
  if (p.consumptionTargets?.length) {
    act.consumption.targets = structuredClone(p.consumptionTargets);
  }
  act.damage = {
    critical: { allow: p.damageBlock.allowCritical },
    parts: structuredClone(p.damageBlock.parts),
  };
  if (p.effects?.length) act.effects = structuredClone(p.effects);
  return act;
}

/**
 * Build a `summon` activity.
 * @param {{
 *   id: string,
 *   sort: number,
 *   activation: { type: string, value: number | null, condition: string, override?: boolean },
 *   spellSlot: boolean,
 *   effects?: Array<{ _id: string }>,
 *   uses?: { spent?: number, max?: string, recovery?: Dnd5eUsesRecoveryRule[] },
 *   consumptionTargets?: Record<string, unknown>[],
 *   range?: { value?: string, units?: string, special?: string, override?: boolean },
 *   target?: TargetAreaIr | Record<string, unknown>,
 * }} p
 * @returns {Dnd5eActivity}
 */
function buildSummonActivity(p) {
  const act = createBaseActivity({
    id: p.id,
    type: "summon",
    sort: p.sort,
    activation: p.activation,
    spellSlot: p.spellSlot,
    uses: p.uses,
    range: p.range,
    target: /** @type {Record<string, unknown> | undefined} */ (p.target),
  });
  if (p.consumptionTargets?.length) {
    act.consumption.targets = structuredClone(p.consumptionTargets);
  }
  act.profiles = [];
  act.summon = { prompt: true };
  if (p.effects?.length) act.effects = structuredClone(p.effects);
  return act;
}

/**
 * Build a fallback `utility` activity.
 * @param {{
 *   id: string,
 *   sort: number,
 *   activation: { type: string, value: number | null, condition: string, override?: boolean },
 *   spellSlot: boolean,
 *   effects?: Array<{ _id: string }>,
 *   uses?: { spent?: number, max?: string, recovery?: Dnd5eUsesRecoveryRule[] },
 *   consumptionTargets?: Record<string, unknown>[],
 *   range?: { value?: string, units?: string, special?: string, override?: boolean },
 *   target?: TargetAreaIr | Record<string, unknown>,
 * }} p
 * @returns {Dnd5eActivity}
 */
function buildUtilityActivity(p) {
  const act = createBaseActivity({
    id: p.id,
    type: "utility",
    sort: p.sort,
    activation: p.activation,
    spellSlot: p.spellSlot,
    uses: p.uses,
    range: p.range,
    target: /** @type {Record<string, unknown> | undefined} */ (p.target),
  });
  if (p.consumptionTargets?.length) {
    act.consumption.targets = structuredClone(p.consumptionTargets);
  }
  if (p.effects?.length) act.effects = structuredClone(p.effects);
  return act;
}

/**
 * Partition resolved damage blocks into attack, save, heal, and standalone damage queues.
 * @param {ResolvedDamageBlock[]} blocks
 * @param {{ hasAttack: boolean, hasSave: boolean }} state
 * @returns {{
 *   attackBlocks: ResolvedDamageBlock[],
 *   saveBlocks: ResolvedDamageBlock[],
 *   healBlocks: ResolvedDamageBlock[],
 *   leftoverDamageBlocks: ResolvedDamageBlock[],
 * }}
 */
export function assignClausesToRoles(blocks, { hasAttack, hasSave }) {
  const isPureHeal = (/** @type {ResolvedDamageBlock} */ b) =>
    b.role === "heal"
    && b.parts.length > 0
    && b.parts.every(p => p.types.length > 0 && p.types.every(t => t === "healing" || t === "temphp"));
  const healBlocks = blocks.filter(isPureHeal);
  const assignedAttack = hasAttack ? blocks.filter(b => b.role === "attack") : [];
  const assignedSave = hasSave ? blocks.filter(b => b.role === "save") : [];
  const orphanedRoleBlocks = blocks.filter(
    b => (!hasAttack && b.role === "attack") || (!hasSave && b.role === "save"),
  );
  const explicitDamageBlocks = [
    ...blocks.filter(b => b.role === "damage" || (b.role === "heal" && !isPureHeal(b))),
    ...orphanedRoleBlocks,
  ];
  const uncategorized = blocks.filter(b => b.role === null);

  const damageAcceptingTypes = [];
  if (hasAttack) damageAcceptingTypes.push("attack");
  if (hasSave) damageAcceptingTypes.push("save");

  if (damageAcceptingTypes.length === 1 && uncategorized.length > 0) {
    if (hasAttack) assignedAttack.push(...uncategorized.splice(0, uncategorized.length));
    else if (hasSave) assignedSave.push(...uncategorized.splice(0, uncategorized.length));
  } else if (damageAcceptingTypes.length === 2 && uncategorized.length > 0) {
    const attackHas = assignedAttack.length > 0;
    const saveHas = assignedSave.length > 0;
    if (attackHas && !saveHas) {
      assignedSave.push(...uncategorized.splice(0, uncategorized.length));
    } else if (!attackHas && saveHas) {
      assignedAttack.push(...uncategorized.splice(0, uncategorized.length));
    } else if (!attackHas && !saveHas) {
      const b0 = uncategorized.shift();
      const b1 = uncategorized.shift();
      if (b0) assignedAttack.push(b0);
      if (b1) assignedSave.push(b1);
    }
  }

  return {
    attackBlocks: assignedAttack,
    saveBlocks: assignedSave,
    healBlocks,
    leftoverDamageBlocks: [...explicitDamageBlocks, ...uncategorized],
  };
}

/**
 * Stage 2 entry point: map immutable Stage-1 `RuleSemanticsIr` + resolution context onto native `dnd5e` `5.3.x` activities & effects.
 * @param {RuleSemanticsIr} ir
 * @param {ActivityMappingOptions} options
 * @returns {MappedAutomationResult}
 */
export function mapSemanticsToActivities(ir, options) {
  const isCreature = Boolean(options.creature);
  const creatureCtx = options.creature ?? null;
  const locale = options.locale ?? "en";

  /** @type {ResolvedCreatureAttack | null} */
  let resolvedAttack = null;
  if (creatureCtx) {
    resolvedAttack = resolveCreatureAttack(ir.attack, ir.clauses, creatureCtx);
  } else if (ir.attack) {
    resolvedAttack = {
      isAttack: true,
      isWeaponItem: false,
      attackTypeValue: ir.attack.delivery,
      attackTypeClassification: ir.attack.classification,
      rangeShort: ir.attack.rangeShort,
      rangeLong: ir.attack.rangeLong,
      rangeUnits: ir.attack.rangeUnits,
      hasReach: ir.attack.hasReach,
      proficient: 1,
      offensiveAbility: "",
      offensiveAbilityModifier: null,
      attackBonus: "",
      attackFlat: false,
      enchantmentBonus: 0,
    };
  }

  const resolvedSave = resolveSavingThrow(ir.save, {
    isSpell: !isCreature && ir.sourceKind === "spell",
    abilities: creatureCtx?.abilities ?? null,
    pb: creatureCtx?.pb ?? null,
    spellAbility: creatureCtx?.spellAbility ?? null,
    preferFlatDc: creatureCtx?.preferFlatDc ?? false,
    summonSpellLevel: creatureCtx?.summonSpellLevel ?? options.summonSpellLevel ?? null,
  });

  const damageBlocks = mapClausesToDamageBlocks(ir, {
    mode: isCreature ? "nonplayer" : "player",
    offensiveAbilityModifier: resolvedAttack?.offensiveAbilityModifier ?? null,
    summonSpellLevel: creatureCtx?.summonSpellLevel ?? options.summonSpellLevel ?? null,
  });

  const conditionEffects = buildConditionEffects({
    conditions: ir.conditions,
    canonicalKey: options.canonicalSeed,
    durationSeconds: options.durationSeconds ?? null,
    fallbackImg: options.fallbackEffectImg ?? DEFAULT_SPELL_IMG,
    locale,
  });
  const buffEffects = buildBuffEffects({
    buffEffects: ir.buffEffects ?? [],
    baseName: options.buffEffectBaseName ?? "",
    canonicalKey: options.canonicalSeed,
    durationSeconds: options.durationSeconds ?? null,
    fallbackImg: options.fallbackEffectImg ?? DEFAULT_SPELL_IMG,
    sortOffset: conditionEffects.length * 10,
    locale,
  });
  const effects = [...conditionEffects, ...buffEffects];

  const effRefs = effects.map(e => ({ _id: e._id }));
  const hasAttackState = Boolean(resolvedAttack?.isAttack);
  const hasSaveState = Boolean(resolvedSave && resolvedSave.ability.length > 0);

  const {
    attackBlocks,
    saveBlocks,
    healBlocks,
    leftoverDamageBlocks,
  } = assignClausesToRoles(damageBlocks, {
    hasAttack: hasAttackState,
    hasSave: hasSaveState,
  });

  const hasHealState = healBlocks.length > 0;
  const hasSummonState = ir.isSummon;
  const totalBlockCount = damageBlocks.length;

  const activityRange = options.rangeOverride ?? (
    creatureCtx && resolvedAttack?.isAttack && !resolvedAttack.isWeaponItem && resolvedAttack.rangeShort
      ? { value: String(resolvedAttack.rangeShort), units: resolvedAttack.rangeUnits ?? "ft", override: true }
      : undefined
  );

  const activityTarget = options.includeTargetOnActivity
    && (ir.target.template.type || ir.target.affects.type || ir.target.affects.count)
    ? ir.target
    : undefined;

  /** @type {Dnd5eActivity[]} */
  const built = [];
  const nextId = (/** @type {string} */ tag) => deterministicFoundryId(`${options.canonicalSeed}|act|${tag}`);

  if (hasAttackState && resolvedAttack) {
    if (attackBlocks.length <= 1) {
      built.push(buildAttackActivity({
        id: nextId("attack:0"),
        sort: (built.length + 1) * 100000,
        activation: options.activation,
        spellSlot: options.spellSlot,
        attackTypeValue: resolvedAttack.attackTypeValue,
        attackTypeClassification: resolvedAttack.attackTypeClassification,
        attackAbility: resolvedAttack.offensiveAbility ?? (resolvedAttack.attackTypeClassification === "spell" ? "" : "str"),
        attackBonus: resolvedAttack.attackBonus ?? "",
        attackFlat: resolvedAttack.attackFlat,
        damageBlock: attackBlocks[0] ?? null,
        effects: !hasSaveState ? effRefs : [],
        uses: options.uses,
        consumptionTargets: options.consumptionTargets,
        range: activityRange,
        target: activityTarget,
      }));
    } else {
      for (let i = 0; i < attackBlocks.length; i += 1) {
        const blk = attackBlocks[i];
        built.push(buildAttackActivity({
          id: nextId(`attack:${i}`),
          sort: (built.length + 1) * 100000,
          name: totalBlockCount > 1 ? formatDamageBlockLabel(blk, i, locale) : "",
          activation: options.activation,
          spellSlot: options.spellSlot,
          attackTypeValue: resolvedAttack.attackTypeValue,
          attackTypeClassification: resolvedAttack.attackTypeClassification,
          attackAbility: resolvedAttack.offensiveAbility ?? (resolvedAttack.attackTypeClassification === "spell" ? "" : "str"),
          attackBonus: resolvedAttack.attackBonus ?? "",
          attackFlat: resolvedAttack.attackFlat,
          damageBlock: blk,
          effects: i === 0 && !hasSaveState ? effRefs : [],
          uses: options.uses,
          consumptionTargets: options.consumptionTargets,
          range: activityRange,
          target: activityTarget,
        }));
      }
    }
  }

  if (hasSaveState && resolvedSave) {
    const isSecondarySave = hasAttackState;
    const saveActivation = isSecondarySave
      ? { type: "", value: null, condition: ir.hasUnconditionalOnHitSave ? formatActivationConditionLabel("on a hit", locale) : "", override: true }
      : options.activation;
    const saveSpellSlot = isSecondarySave ? false : options.spellSlot;
    const saveUses = isSecondarySave ? undefined : options.uses;
    const saveConsumptionTargets = isSecondarySave ? [] : options.consumptionTargets;

    if (saveBlocks.length <= 1) {
      built.push(buildSaveActivity({
        id: nextId("save:0"),
        sort: (built.length + 1) * 100000,
        activation: saveActivation,
        spellSlot: saveSpellSlot,
        saveAbility: resolvedSave.ability,
        saveDc: resolvedSave.dc,
        damageBlock: saveBlocks[0] ?? null,
        effects: effRefs,
        uses: saveUses,
        consumptionTargets: saveConsumptionTargets,
        range: activityRange,
        target: activityTarget,
      }));
    } else {
      const isForkedChoice = saveBlocks.every(b => Boolean(b.label));
      for (let i = 0; i < saveBlocks.length; i += 1) {
        const blk = saveBlocks[i];
        const isFollowUpSave = i > 0 && !isForkedChoice;
        built.push(buildSaveActivity({
          id: nextId(`save:${i}`),
          sort: (built.length + 1) * 100000,
          name: totalBlockCount > 1 ? formatDamageBlockLabel(blk, i, locale) : "",
          activation: isFollowUpSave
            ? { type: "", value: null, condition: formatActivationConditionLabel(blk.conditionLabel ?? "", locale), override: true }
            : saveActivation,
          spellSlot: isFollowUpSave ? false : saveSpellSlot,
          saveAbility: resolvedSave.ability,
          saveDc: resolvedSave.dc,
          damageBlock: blk,
          effects: i === 0 ? effRefs : [],
          uses: isFollowUpSave ? undefined : saveUses,
          consumptionTargets: isFollowUpSave ? [] : saveConsumptionTargets,
          range: activityRange,
          target: activityTarget,
        }));
      }
    }
  }

  for (let i = 0; i < healBlocks.length; i += 1) {
    built.push(buildHealActivity({
      id: nextId(`heal:${i}`),
      sort: (built.length + 1) * 100000,
      name: healBlocks.length > 1 ? formatDamageBlockLabel(healBlocks[i], i, locale) : "",
      activation: options.activation,
      spellSlot: options.spellSlot,
      damageBlock: healBlocks[i],
      effects: !hasAttackState && !hasSaveState && i === 0 ? effRefs : [],
      uses: options.uses,
      consumptionTargets: options.consumptionTargets,
      range: activityRange,
      target: activityTarget,
    }));
  }

  if (hasSummonState && !hasAttackState && !hasSaveState && !hasHealState) {
    built.push(buildSummonActivity({
      id: nextId("summon:0"),
      sort: (built.length + 1) * 100000,
      activation: options.activation,
      spellSlot: options.spellSlot,
      effects: effRefs,
      uses: options.uses,
      consumptionTargets: options.consumptionTargets,
      range: activityRange,
      target: activityTarget,
    }));
  }

  const hasPrimaryBeforeLeftover = built.length > 0;
  for (let i = 0; i < leftoverDamageBlocks.length; i += 1) {
    const blk = leftoverDamageBlocks[i];
    const isSecondaryRider = hasPrimaryBeforeLeftover || i > 0;
    const dmgActivation = isSecondaryRider
      ? { type: "", value: null, condition: formatActivationConditionLabel(blk.conditionLabel ?? "", locale), override: true }
      : options.activation;
    built.push(buildDamageActivity({
      id: nextId(`damage:${i}`),
      sort: (built.length + 1) * 100000,
      name: totalBlockCount > 1 || isSecondaryRider ? formatDamageBlockLabel(blk, i, locale) : "",
      activation: dmgActivation,
      spellSlot: isSecondaryRider ? false : options.spellSlot,
      damageBlock: blk,
      effects: !hasPrimaryBeforeLeftover && i === 0 ? effRefs : [],
      uses: isSecondaryRider ? undefined : options.uses,
      consumptionTargets: isSecondaryRider ? [] : options.consumptionTargets,
      range: activityRange,
      target: activityTarget,
    }));
  }

  const emitUtilityFallback = options.emitUtilityFallback ?? true;
  if (!built.length && emitUtilityFallback) {
    built.push(buildUtilityActivity({
      id: nextId("utility:0"),
      sort: 100000,
      activation: options.activation,
      spellSlot: options.spellSlot,
      effects: effRefs,
      uses: options.uses,
      consumptionTargets: options.consumptionTargets,
      range: activityRange,
      target: activityTarget,
    }));
  }

  if (
    ir.sourceKind === "spell"
    && options.isOngoingDuration === true
    && ir.ongoingRepeat
    && built.length > 0
    && built.some(a => a.type === "attack" || a.type === "save" || a.type === "damage")
    && built.every(a => a.consumption?.spellSlot === true)
  ) {
    const primary = built.find(a => a.type === "save" || a.type === "attack" || a.type === "damage");
    if (primary) {
      const repeatAct = structuredClone(primary);
      repeatAct._id = nextId("repeat:0");
      repeatAct.sort = (built.length + 1) * 100000;
      const repType = ir.ongoingRepeat.activationType;
      repeatAct.name = formatOngoingRepeatActivityName(repType, primary.type, locale);
      repeatAct.activation = repType
        ? { type: repType, value: 1, condition: "", override: true }
        : { type: "", value: null, condition: formatActivationConditionLabel(ir.ongoingRepeat.condition, locale), override: true };
      repeatAct.consumption = {
        ...repeatAct.consumption,
        spellSlot: false,
        targets: [],
      };
      built.push(repeatAct);
    }
  }

  /** @type {Record<string, Dnd5eActivity>} */
  const activities = {};
  for (const act of built) {
    activities[act._id] = act;
  }

  applyAttackOtherActivityPolicy(activities, {
    unconditionalOnHitSave: Boolean(ir.hasUnconditionalOnHitSave),
  });

  return {
    activities,
    effects,
    resolvedAttack,
    resolvedSave,
  };
}
