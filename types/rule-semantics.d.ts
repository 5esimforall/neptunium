import type {
  Dnd5eActiveEffectData,
  Dnd5eActivity,
  Dnd5eDamagePart,
  Dnd5eUsesRecoveryRule,
} from "./foundry-dnd5e.d.ts";

export type AbilityCode = "str" | "dex" | "con" | "int" | "wis" | "cha";

export type AutomationLabelLocale = "zh" | "en";

export type RuleClauseRole = "attack" | "save" | "heal" | "damage" | null;

export type SaveDamageMode = "none" | "half" | "full";

export type SymbolicBonusRef = "spell-mod" | "spell-level" | "class-level" | "prof";

export type DamageTermIr =
  | {
      kind: "dice";
      diceCount: number;
      diceFace: number;
      inlineBonus: string;
      symbolicBonuses: SymbolicBonusRef[];
      types: string[];
    }
  | {
      kind: "flat";
      amount: number;
      symbolicBonuses: SymbolicBonusRef[];
      types: string[];
    }
  | {
      kind: "formula";
      formula: string;
      symbolicBonuses: SymbolicBonusRef[];
      types: string[];
    };

export interface DamageClauseIr {
  role: RuleClauseRole;
  onSave: SaveDamageMode;
  allowCritical: boolean;
  isFlatDamage: boolean;
  label?: string;
  conditionLabel?: string;
  terms: DamageTermIr[];
}

export type SpellScalingRuleIr =
  | {
      kind: "dice";
      mode: "whole" | "half";
      diceCount: number;
      diceFace: number;
      baseExpr: string;
      damageTypes: string[];
      initialOnly?: boolean;
    }
  | {
      kind: "flat";
      mode: "whole" | "half";
      amount: string;
      damageTypes: string[];
      initialOnly?: boolean;
    }
  | {
      kind: "formula";
      mode: "" | "whole" | "half";
      formula: string;
      baseExpr: string;
      damageTypes: string[];
      initialOnly?: boolean;
    };

export interface CantripScalingRuleIr {
  mode: "whole";
  diceDelta: number;
}

export type AttackHitSpecIr =
  | { kind: "numeric"; bonus: number }
  | { kind: "spell-attack" }
  | { kind: "auto-hit" }
  | { kind: "formula"; raw: string }
  | { kind: "none" };

export interface AttackHeaderIr {
  delivery: "melee" | "ranged";
  classification: "weapon" | "spell";
  rangeShort: number | null;
  rangeLong: number | null;
  rangeUnits: "ft" | null;
  hasReach: boolean;
  hit: AttackHitSpecIr;
  nameEnchantmentBonus: number | null;
}

export type SaveDcSpecIr =
  | { kind: "numeric"; dc: number }
  | { kind: "spell-save" }
  | { kind: "formula"; raw: string }
  | { kind: "none" };

export interface SavingThrowIr {
  abilities: AbilityCode[];
  dc: SaveDcSpecIr;
}

export interface TargetTemplateIr {
  type: string;
  size: string;
  width: string;
  height: string;
  count: string;
  contiguous: boolean;
  units: string;
}

export interface TargetAffectsIr {
  count: string;
  type: string;
  choice: boolean;
  special: string;
}

export interface TargetAreaIr {
  template: TargetTemplateIr;
  affects: TargetAffectsIr;
}

export interface OngoingRepeatIr {
  activationType: "bonus" | "action" | "reaction" | "";
  condition: string;
}

export type BuffChangeKind =
  | "ac-bonus"
  | "ac-calc-mage"
  | "ac-formula"
  | "ac-min"
  | "save-bonus"
  | "speed-add"
  | "speed-multiply"
  | "speed-grant"
  | "damage-resist"
  | "damage-immune"
  | "condition-immune"
  | "sense-grant";

export interface BuffChangeIr {
  kind: BuffChangeKind;
  value: string;
  target?: string;
  bypasses?: string[];
}

export interface BuffEffectIr {
  slug: string;
  label: string;
  labelZh?: string;
  labelChoice?: {
    kind: "damage-resist" | "damage-immune";
    damageType: string;
  };
  changes: BuffChangeIr[];
}

export interface RuleSemanticsIr {
  sourceKind: "spell" | "creature-feature";
  attack: AttackHeaderIr | null;
  save: SavingThrowIr | null;
  clauses: DamageClauseIr[];
  cantripScaling: CantripScalingRuleIr | null;
  upcastScaling: SpellScalingRuleIr[];
  allowRelaxedUpcastClause: boolean;
  defaultOnSave: SaveDamageMode;
  entityDamageTypes: string[];
  target: TargetAreaIr;
  conditions: string[];
  isSummon: boolean;
  hasUnconditionalOnHitSave?: boolean;
  ongoingRepeat?: OngoingRepeatIr | null;
  buffEffects?: BuffEffectIr[];
}

export interface ResolvedDamageBlock {
  role: RuleClauseRole;
  onSave: SaveDamageMode;
  allowCritical: boolean;
  isFlatDamage: boolean;
  label?: string;
  conditionLabel?: string;
  parts: Dnd5eDamagePart[];
}

export interface ResolvedCreatureAttack {
  isAttack: boolean;
  isWeaponItem: boolean;
  attackTypeValue: "melee" | "ranged";
  attackTypeClassification: "weapon" | "spell";
  rangeShort: number | null;
  rangeLong: number | null;
  rangeUnits: "ft" | null;
  hasReach: boolean;
  proficient: number;
  offensiveAbility: string;
  offensiveAbilityModifier: number | null;
  attackBonus: string;
  attackFlat: boolean;
  enchantmentBonus: number;
}

export interface ResolvedSaveConfig {
  ability: string[];
  dc: {
    calculation: string;
    formula: string;
  };
}

export interface CreatureResolutionContext {
  abilities: Record<string, number>;
  pb: number;
  spellAbility?: string | null;
  section?: "trait" | "action" | "bonus" | "reaction" | "legendary" | "mythic" | "lair";
  isWeaponItem?: boolean;
  preferFlatDc?: boolean;
  enchantmentBonus?: number | null;
  summonSpellLevel?: number | null;
}

export interface ActivityMappingOptions {
  canonicalSeed: string;
  activation: {
    type: string;
    value: number | null;
    condition: string;
    override?: boolean;
  };
  spellSlot: boolean;
  creature?: CreatureResolutionContext | null;
  summonSpellLevel?: number | null;
  durationSeconds?: number | null;
  fallbackEffectImg?: string;
  uses?: {
    spent?: number;
    max?: string;
    recovery?: Dnd5eUsesRecoveryRule[];
  };
  consumptionTargets?: Record<string, unknown>[];
  rangeOverride?: {
    value?: string;
    units?: string;
    special?: string;
    override?: boolean;
  };
  includeTargetOnActivity?: boolean;
  emitUtilityFallback?: boolean;
  isOngoingDuration?: boolean;
  buffEffectBaseName?: string;
  locale?: AutomationLabelLocale;
}

export interface MappedAutomationResult {
  activities: Record<string, Dnd5eActivity>;
  effects: Dnd5eActiveEffectData[];
  resolvedAttack: ResolvedCreatureAttack | null;
  resolvedSave: ResolvedSaveConfig | null;
}
