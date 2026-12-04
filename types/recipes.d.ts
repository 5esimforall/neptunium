import type { EntityType, LibraryKind } from "./fiveetools.d.ts";
import type { ConversionNotice } from "./foundry-dnd5e.d.ts";
import type { AbilityCode, BuffChangeIr, SaveDamageMode } from "./rule-semantics.d.ts";

export type LocalizedLabel = string | {
  readonly en?: string;
  readonly zh?: string;
};

export type RecipePriority = "default" | "errata";

export type RecipeOrigin = "builtin" | "ours" | "inline" | "world" | "api";

export type RecipeTemplateName =
  | "composite"
  | "patch"
  | "exclusive-modes"
  | "zone-hazard"
  | "phased-state"
  | "mark-rider"
  | "smite"
  | "enchant-item"
  | "resource-pool"
  | "ability-cap-asi";

export type RecipeActivityKind =
  | "attack"
  | "save"
  | "heal"
  | "damage"
  | "utility"
  | "summon"
  | "enchant"
  | "check"
  | "transform"
  | "cast";

export interface RecipeMatch {
  readonly prop: EntityType;
  readonly source?: string;
  readonly sources?: readonly string[];
  readonly englishName?: string;
  readonly chineseName?: string;
  readonly className?: string;
  readonly subclassName?: string;
}

export type RecipeDamageUpcastSpec =
  | string
  | {
      readonly mode: "" | "whole" | "half";
      readonly number?: number | null;
      readonly formula?: string;
    };

export interface RecipeDamageSpec {
  readonly formula: string;
  readonly type: string | readonly string[];
  readonly upcast?: RecipeDamageUpcastSpec;
  readonly cantrip?: boolean;
}

export type RecipeActivationSpec =
  | string
  | {
      readonly type?: string;
      readonly value?: number | null;
      readonly condition?: LocalizedLabel;
      readonly override?: boolean;
    };

export type RecipeRangeSpec =
  | string
  | {
      readonly value?: string | number;
      readonly units?: string;
      readonly special?: string;
      readonly override?: boolean;
    };

export interface RecipeTargetSpec {
  readonly count?: string | number;
  readonly type?: string;
  readonly choice?: boolean;
  readonly special?: string;
  readonly override?: boolean;
  readonly prompt?: boolean;
  readonly template?: {
    readonly type?: string;
    readonly size?: string | number;
    readonly width?: string | number;
    readonly height?: string | number;
    readonly count?: string | number;
    readonly contiguous?: boolean;
    readonly units?: string;
  };
}

export interface RecipeUsesRecoverySpec {
  readonly period?: string;
  readonly type?: string;
  readonly formula?: string;
}

export interface RecipeUsesSpec {
  readonly spent?: number;
  readonly max: string | number;
  readonly recovery?: readonly RecipeUsesRecoverySpec[];
}

export interface RecipeConsumeSpec {
  readonly spellSlot?: boolean;
  readonly itemUses?:
    | string
    | number
    | {
        readonly target?: string;
        readonly value: string | number;
        readonly scaling?: { readonly mode?: string; readonly formula?: string };
      };
  readonly activityUses?: string | number | boolean;
  readonly scaling?: {
    readonly allowed?: boolean;
    readonly max?: string | number;
    readonly formula?: string;
  };
  readonly targets?: readonly Record<string, unknown>[];
}

export interface RecipeSaveSpec {
  readonly ability: string | readonly string[];
  readonly dc?: string | number | { readonly calculation?: string; readonly formula?: string };
  readonly onSave?: SaveDamageMode;
}

export interface RecipeAttackSpec {
  readonly type?: "melee" | "ranged";
  readonly classification?: "weapon" | "spell";
  readonly ability?: string;
  readonly bonus?: string | number;
  readonly flat?: boolean;
  readonly critThreshold?: number | null;
}

export interface RecipeCheckSpec {
  readonly ability?: string;
  readonly associated?: string | readonly string[];
  readonly dc?: string | number | { readonly calculation?: string; readonly formula?: string };
}

export interface RecipeEffectChangeSpec {
  readonly key: string;
  readonly mode: number | "CUSTOM" | "MULTIPLY" | "ADD" | "DOWNGRADE" | "UPGRADE" | "OVERRIDE";
  readonly value: string | number | boolean | readonly unknown[];
  readonly priority?: number;
}

export type RecipeEffectRefSpec =
  | string
  | {
      readonly slug: string;
      readonly onSave?: boolean;
      readonly level?: {
        readonly min?: number | null;
        readonly max?: number | null;
      };
      readonly riders?: {
        readonly activity?: readonly string[];
        readonly effect?: readonly string[];
      };
    };

export interface RecipeEffectSpec {
  readonly slug: string;
  readonly foundryId?: string;
  readonly label: LocalizedLabel;
  readonly img?: string;
  readonly type?: "base" | "enchantment";
  readonly transfer?: boolean;
  readonly disabled?: boolean;
  readonly statuses?: readonly string[];
  readonly buffs?: readonly BuffChangeIr[];
  readonly changes?: readonly RecipeEffectChangeSpec[];
  readonly durationSeconds?: number | null;
  readonly durationRounds?: number | null;
  readonly turnDuration?: "turnStart" | "turnEnd" | "turnStartSource" | "turnEndSource" | readonly string[];
  readonly description?: LocalizedLabel;
  readonly flags?: Readonly<Record<string, unknown>>;
}

export interface RecipeActivitySpec {
  readonly slug: string;
  readonly foundryId?: string;
  readonly kind: RecipeActivityKind;
  readonly label?: LocalizedLabel;
  readonly img?: string;
  readonly activation?: RecipeActivationSpec;
  readonly spellSlot?: boolean;
  readonly consume?: RecipeConsumeSpec;
  readonly uses?: RecipeUsesSpec;
  readonly range?: RecipeRangeSpec;
  readonly target?: RecipeTargetSpec;
  readonly duration?: {
    readonly value?: string | number;
    readonly units?: string;
    readonly special?: string;
    readonly concentration?: boolean;
    readonly override?: boolean;
  };
  readonly description?: LocalizedLabel;
  readonly attack?: RecipeAttackSpec;
  readonly save?: RecipeSaveSpec;
  readonly check?: RecipeCheckSpec;
  readonly damage?: readonly RecipeDamageSpec[];
  readonly healing?: RecipeDamageSpec;
  readonly allowCritical?: boolean;
  readonly effects?: readonly RecipeEffectRefSpec[];
  readonly otherActivityId?: string;
  readonly restrictions?: Readonly<Record<string, unknown>>;
  readonly summon?: Readonly<Record<string, unknown>>;
  readonly profiles?: readonly Readonly<Record<string, unknown>>[];
  readonly creatureTypes?: Readonly<Record<string, unknown>>;
  readonly transform?: Readonly<Record<string, unknown>>;
  readonly roll?: Readonly<Record<string, unknown>>;
  readonly spell?: Readonly<Record<string, unknown>>;
  readonly bonuses?: Readonly<Record<string, unknown>>;
  readonly midiProperties?: Readonly<Record<string, unknown>>;
  readonly chooseDamageTypes?: readonly string[];
  readonly chooseDamageInstruction?: LocalizedLabel;
}

export interface CompositeRecipeParams {
  readonly identifier?: string;
  readonly type?: string;
  readonly img?: string;
  readonly uses?: RecipeUsesSpec;
  readonly system?: Readonly<Record<string, unknown>>;
  readonly advancement?: readonly Readonly<Record<string, unknown>>[];
  readonly advancementMode?: "merge" | "replace";
  readonly flags?: Readonly<Record<string, unknown>>;
  readonly activities?: readonly RecipeActivitySpec[];
  readonly effects?: readonly RecipeEffectSpec[];
}

export interface PatchRecipeParams {
  readonly identifier?: string;
  readonly type?: string;
  readonly img?: string;
  readonly uses?: RecipeUsesSpec;
  readonly system?: Readonly<Record<string, unknown>>;
  readonly advancement?: readonly Readonly<Record<string, unknown>>[];
  readonly advancementMode?: "merge" | "replace";
  readonly flags?: Readonly<Record<string, unknown>>;
  readonly replaceActivities?: readonly RecipeActivitySpec[];
  readonly appendActivities?: readonly RecipeActivitySpec[];
  readonly removeActivityIds?: readonly string[];
  readonly replaceEffects?: readonly RecipeEffectSpec[];
  readonly appendEffects?: readonly RecipeEffectSpec[];
  readonly stripEffectFlagNamespaces?: readonly string[];
}

export interface ExclusiveModeItemSpec {
  readonly slug: string;
  readonly foundryId?: string;
  readonly label: LocalizedLabel;
  readonly kind?: RecipeActivityKind;
  readonly activation?: RecipeActivationSpec;
  readonly spellSlot?: boolean;
  readonly consume?: RecipeConsumeSpec;
  readonly range?: RecipeRangeSpec;
  readonly target?: RecipeTargetSpec;
  readonly duration?: RecipeActivitySpec["duration"];
  readonly description?: LocalizedLabel;
  readonly attack?: RecipeAttackSpec;
  readonly save?: RecipeSaveSpec;
  readonly check?: RecipeCheckSpec;
  readonly damage?: readonly RecipeDamageSpec[];
  readonly healing?: RecipeDamageSpec;
  readonly allowCritical?: boolean;
  readonly effects?: readonly RecipeEffectSpec[];
  readonly attachSharedEffects?: boolean;
}

export interface ExclusiveModesRecipeParams {
  readonly modes: readonly ExclusiveModeItemSpec[];
  readonly sharedEffects?: readonly RecipeEffectSpec[];
  readonly extraActivities?: readonly RecipeActivitySpec[];
  readonly uses?: RecipeUsesSpec;
  readonly system?: Readonly<Record<string, unknown>>;
}

export interface ZoneHazardRecipeParams {
  readonly cast?: {
    readonly slug?: string;
    readonly foundryId?: string;
    readonly label?: LocalizedLabel;
    readonly activation?: RecipeActivationSpec;
    readonly spellSlot?: boolean;
    readonly range?: RecipeRangeSpec;
    readonly target?: RecipeTargetSpec;
    readonly save?: RecipeSaveSpec;
    readonly damage?: readonly RecipeDamageSpec[];
    readonly healing?: RecipeDamageSpec;
    readonly attachEffects?: boolean;
    readonly description?: LocalizedLabel;
  };
  readonly trigger?: {
    readonly slug?: string;
    readonly foundryId?: string;
    readonly label: LocalizedLabel;
    readonly kind?: RecipeActivityKind;
    readonly activation?: RecipeActivationSpec;
    readonly condition?: LocalizedLabel;
    readonly spellSlot?: boolean;
    readonly range?: RecipeRangeSpec;
    readonly target?: RecipeTargetSpec;
    readonly save?: RecipeSaveSpec;
    readonly damage?: readonly RecipeDamageSpec[];
    readonly healing?: RecipeDamageSpec;
    readonly allowCritical?: boolean;
    readonly attachEffects?: boolean;
    readonly description?: LocalizedLabel;
  };
  readonly triggers?: readonly {
    readonly slug?: string;
    readonly foundryId?: string;
    readonly label: LocalizedLabel;
    readonly kind?: RecipeActivityKind;
    readonly activation?: RecipeActivationSpec;
    readonly condition?: LocalizedLabel;
    readonly spellSlot?: boolean;
    readonly range?: RecipeRangeSpec;
    readonly target?: RecipeTargetSpec;
    readonly save?: RecipeSaveSpec;
    readonly damage?: readonly RecipeDamageSpec[];
    readonly healing?: RecipeDamageSpec;
    readonly allowCritical?: boolean;
    readonly attachEffects?: boolean;
    readonly description?: LocalizedLabel;
  }[];
  readonly reposition?: {
    readonly slug?: string;
    readonly foundryId?: string;
    readonly label?: LocalizedLabel;
    readonly activation?: RecipeActivationSpec;
    readonly spellSlot?: boolean;
    readonly range?: RecipeRangeSpec;
    readonly target?: RecipeTargetSpec;
    readonly description?: LocalizedLabel;
  };
  readonly effects?: readonly RecipeEffectSpec[];
  readonly extraActivities?: readonly RecipeActivitySpec[];
  readonly uses?: RecipeUsesSpec;
  readonly system?: Readonly<Record<string, unknown>>;
}

export interface PhasedStateRecipeParams {
  readonly initial: Omit<RecipeActivitySpec, "slug" | "kind"> & {
    readonly slug?: string;
    readonly kind?: RecipeActivityKind;
  };
  readonly followup?: Omit<RecipeActivitySpec, "slug" | "kind"> & {
    readonly slug?: string;
    readonly kind?: RecipeActivityKind;
  };
  readonly phases?: readonly (Omit<RecipeActivitySpec, "slug" | "kind"> & {
    readonly slug?: string;
    readonly kind?: RecipeActivityKind;
  })[];
  readonly effects?: readonly RecipeEffectSpec[];
  readonly uses?: RecipeUsesSpec;
  readonly system?: Readonly<Record<string, unknown>>;
}

export interface MarkRiderRecipeParams {
  readonly mark?: {
    readonly slug?: string;
    readonly foundryId?: string;
    readonly label?: LocalizedLabel;
    readonly activation?: RecipeActivationSpec;
    readonly spellSlot?: boolean;
    readonly range?: RecipeRangeSpec;
    readonly target?: RecipeTargetSpec;
    readonly save?: RecipeSaveSpec;
    readonly effect?: RecipeEffectSpec;
    readonly description?: LocalizedLabel;
  };
  readonly rider: {
    readonly slug?: string;
    readonly foundryId?: string;
    readonly label?: LocalizedLabel;
    readonly activation?: RecipeActivationSpec;
    readonly condition?: LocalizedLabel;
    readonly spellSlot?: boolean;
    readonly range?: RecipeRangeSpec;
    readonly target?: RecipeTargetSpec;
    readonly damage: readonly RecipeDamageSpec[];
    readonly allowCritical?: boolean;
    readonly description?: LocalizedLabel;
  };
  readonly transfer?:
    | false
    | {
        readonly slug?: string;
        readonly foundryId?: string;
        readonly label?: LocalizedLabel;
        readonly activation?: RecipeActivationSpec;
        readonly condition?: LocalizedLabel;
        readonly spellSlot?: boolean;
        readonly range?: RecipeRangeSpec;
        readonly target?: RecipeTargetSpec;
        readonly attachMarkEffect?: boolean;
        readonly description?: LocalizedLabel;
      };
  readonly effects?: readonly RecipeEffectSpec[];
  readonly extraActivities?: readonly RecipeActivitySpec[];
  readonly uses?: RecipeUsesSpec;
  readonly system?: Readonly<Record<string, unknown>>;
}

export interface SmiteRecipeParams {
  readonly label?: LocalizedLabel;
  readonly foundryId?: string;
  readonly activation?: RecipeActivationSpec;
  readonly spellSlot?: boolean;
  readonly range?: RecipeRangeSpec;
  readonly target?: RecipeTargetSpec;
  readonly damage: readonly RecipeDamageSpec[];
  readonly save?: RecipeSaveSpec;
  readonly saveLabel?: LocalizedLabel;
  readonly saveCondition?: LocalizedLabel;
  readonly separateSaveActivity?: boolean;
  readonly allowCritical?: boolean;
  readonly effect?: RecipeEffectSpec;
  readonly effects?: readonly RecipeEffectSpec[];
  readonly extraActivities?: readonly RecipeActivitySpec[];
  readonly description?: LocalizedLabel;
  readonly system?: Readonly<Record<string, unknown>>;
}

export interface EnchantItemOptionSpec {
  readonly slug: string;
  readonly foundryId?: string;
  readonly label: LocalizedLabel;
  readonly description?: LocalizedLabel;
  readonly durationSeconds?: number | null;
  readonly magical?: boolean;
  readonly attackBonus?: string | number;
  readonly magicalBonus?: number;
  readonly damage?: readonly { readonly formula: string; readonly type: string }[];
  readonly levelRange?: { readonly min?: number | null; readonly max?: number | null };
  readonly buffs?: readonly BuffChangeIr[];
  readonly changes?: readonly RecipeEffectChangeSpec[];
}

export interface EnchantItemRecipeParams {
  readonly label?: LocalizedLabel;
  readonly foundryId?: string;
  readonly activation?: RecipeActivationSpec;
  readonly spellSlot?: boolean;
  readonly range?: RecipeRangeSpec;
  readonly target?: RecipeTargetSpec;
  readonly restrictions?: Readonly<Record<string, unknown>>;
  readonly enchantmentEffects: readonly EnchantItemOptionSpec[];
  readonly extraActivities?: readonly RecipeActivitySpec[];
  readonly uses?: RecipeUsesSpec;
  readonly system?: Readonly<Record<string, unknown>>;
}

export interface ResourcePoolRecipeParams {
  readonly identifier: string;
  readonly max: string | number;
  readonly spent?: number;
  readonly recovery: readonly RecipeUsesRecoverySpec[];
  readonly system?: Readonly<Record<string, unknown>>;
}

export interface AbilityCapAsiRecipeParams {
  readonly identifier?: string;
  readonly level: number;
  readonly title?: string;
  readonly points?: number;
  readonly cap: number;
  readonly max: number;
  readonly fixed: Readonly<Partial<Record<AbilityCode, number>>>;
  readonly locked?: readonly AbilityCode[];
  readonly system?: Readonly<Record<string, unknown>>;
}

interface RuleRecipeBase {
  readonly id?: string;
  readonly match: RecipeMatch;
  readonly priority?: RecipePriority;
  readonly overrideSrd?: boolean;
  readonly reason?: string;
}

export type RuleRecipe =
  | (RuleRecipeBase & { readonly template: "composite"; readonly params: CompositeRecipeParams })
  | (RuleRecipeBase & { readonly template: "patch"; readonly params: PatchRecipeParams })
  | (RuleRecipeBase & { readonly template: "exclusive-modes"; readonly params: ExclusiveModesRecipeParams })
  | (RuleRecipeBase & { readonly template: "zone-hazard"; readonly params: ZoneHazardRecipeParams })
  | (RuleRecipeBase & { readonly template: "phased-state"; readonly params: PhasedStateRecipeParams })
  | (RuleRecipeBase & { readonly template: "mark-rider"; readonly params: MarkRiderRecipeParams })
  | (RuleRecipeBase & { readonly template: "smite"; readonly params: SmiteRecipeParams })
  | (RuleRecipeBase & { readonly template: "enchant-item"; readonly params: EnchantItemRecipeParams })
  | (RuleRecipeBase & { readonly template: "resource-pool"; readonly params: ResourcePoolRecipeParams })
  | (RuleRecipeBase & { readonly template: "ability-cap-asi"; readonly params: AbilityCapAsiRecipeParams });

export interface RecipeValidationIssue {
  readonly index?: number;
  readonly recipeId?: string;
  readonly path: string;
  readonly message: string;
}

export interface RecipeValidationResult {
  readonly valid: boolean;
  readonly issues: RecipeValidationIssue[];
}

export interface RecipeListValidationResult {
  readonly valid: boolean;
  readonly validRecipes: RuleRecipe[];
  readonly invalidEntries: Array<{ readonly index: number; readonly raw: unknown; readonly issues: RecipeValidationIssue[] }>;
  readonly errors: string[];
}

export interface RecipeCompileContext {
  readonly level?: number;
  readonly durationSeconds?: number | null;
  readonly isSpell?: boolean;
  readonly activation?: {
    readonly type: string;
    readonly value: number | null;
    readonly condition: string;
  };
}

export interface CompiledRecipeOutput {
  readonly recipeId: string;
  readonly template: RecipeTemplateName;
  readonly priority: RecipePriority;
  readonly overrideSrd: boolean;
  readonly sideData: Record<string, unknown>;
}

export interface RegisteredRecipeEntry {
  readonly recipeId: string;
  readonly origin: RecipeOrigin;
  readonly namespace?: string;
  readonly recipe: RuleRecipe;
  readonly priority: RecipePriority;
  readonly overrideSrd: boolean;
}

export interface ResolvedAutomationResult {
  readonly sideData: Record<string, unknown> | null;
  readonly sideDataImg: string | null;
  readonly iconRecipe: { recipeId: string; recipeOrigin: RecipeOrigin } | null;
  readonly usedRecipe: boolean;
  readonly recipeId: string | null;
  readonly recipeOrigin: RecipeOrigin | null;
  readonly recipeTemplate: RecipeTemplateName | null;
  readonly overrideSrd: boolean;
  readonly warnings: ConversionNotice[];
}

export interface RecipeRegistrationResult {
  readonly registeredIds: string[];
  readonly invalidCount: number;
  readonly errors: string[];
}

export interface ResolveEffectiveAutomationParams {
  readonly prop: EntityType;
  readonly source: string;
  readonly englishName: string | null | undefined;
  readonly chineseName?: string | null | undefined;
  readonly className?: string | null | undefined;
  readonly subclassName?: string | null | undefined;
  readonly library?: LibraryKind | undefined;
  readonly recordSideData?: Record<string, unknown> | null | undefined;
  readonly recordRecipe?: RuleRecipe | null | undefined;
  readonly englishRaw?: Record<string, unknown> | null | undefined;
  readonly chineseRaw?: Record<string, unknown> | null | undefined;
  readonly extraSideData?: Record<string, unknown> | null | undefined;
  readonly extraRecipes?: readonly RuleRecipe[] | undefined;
  readonly useUpstreamSpellSideData?: boolean | undefined;
  readonly context?: RecipeCompileContext | undefined;
}
