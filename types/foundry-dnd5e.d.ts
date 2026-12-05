import type { ComposeHints, CompositionProvenance, VisualSource } from "./compose.d.ts";
import type {
  CorrespondenceMatchResult,
  DeliverySummary,
  FoundryEntryDescriptor,
  LocalMechanicsReuseMode,
  ReadonlySourceAliasLookup,
  SnapshotEntryDescriptor,
} from "./correspondence.d.ts";
import type { EntityType, LibraryKind, PairingStatus, RulesEdition } from "./fiveetools.d.ts";
import type {
  CompiledRecipeOutput,
  RecipeCompileContext,
  RecipeOrigin,
  RecipeRegistrationResult,
  RecipeTemplateName,
  RecipeValidationResult,
  RegisteredRecipeEntry,
  RuleRecipe,
} from "./recipes.d.ts";
import type { LruCacheStats } from "./shared/bifrost.d.ts";
import type {
  GenericEntityIndexEntry,
  GenericEntityShardRecord,
  MonsterIndexEntry,
  MonsterShardRecord,
  PairingAuditRow,
  SnapshotBuildProgress,
  SnapshotManifest,
  SnapshotStoreRegistry,
  SourceCatalogEntry,
  SourceWarning,
  SpellIndexEntry,
  SpellShardRecord,
} from "./snapshot.d.ts";

export type SpellDisplayNameMode = "zh" | "bilingual" | "en";

export type SpellDescriptionLanguage = "zh" | "en" | "bilingual";

export type SpellAutomationSource =
  | "official-book"
  | "srd-reuse"
  | "installed-pack"
  | "recipe"
  | "side-data"
  | "english-structured"
  | "chinese-structured";

export type NeptuniumGlobalSearchEntities = "all" | "spells" | "monsters" | "none";

export type NeptuniumGlobalSearchLibraries = "all" | "official" | "official+ours";

export interface NeptuniumEcosystemSyncSummary {
  snapshotId: string | null;
  canBrowse: boolean;
  entitiesMode: NeptuniumGlobalSearchEntities;
  librariesMode: NeptuniumGlobalSearchLibraries;
  quickInsertCount: number;
  truesightRegistered: boolean;
  publicationCount: number;
}

export interface Dnd5eDamageScaling {
  mode: "" | "whole" | "half";
  number: number | null;
  formula: string;
}

export interface Dnd5eDamagePart {
  number: number | null;
  denomination: number | null;
  bonus: string;
  types: string[];
  custom: {
    enabled: boolean;
    formula: string;
  };
  scaling: Dnd5eDamageScaling;
}

export interface Dnd5eActivityActivation {
  type: string;
  value: number | null;
  condition: string;
  override: boolean;
}

export interface Dnd5eActivityConsumption {
  scaling: {
    allowed: boolean;
    max: string;
  };
  spellSlot: boolean;
  targets: Record<string, unknown>[];
}

export interface Dnd5eActivityRange {
  value?: string;
  units?: string;
  special?: string;
  override: boolean;
}

export interface Dnd5eActivityDuration {
  value?: string;
  units: string;
  special?: string;
  concentration: boolean;
  override: boolean;
}

export interface Dnd5eActivityTarget {
  template: {
    count?: string;
    contiguous: boolean;
    type?: string;
    size?: string;
    width?: string;
    height?: string;
    units: string;
  };
  affects: {
    count?: string;
    type?: string;
    choice: boolean;
    special?: string;
  };
  override: boolean;
  prompt: boolean;
}

export interface Dnd5eUsesRecoveryRule {
  period?: string;
  type?: string;
  formula?: string;
  [key: string]: unknown;
}

export interface Dnd5eUsesData {
  spent: number;
  max: string;
  recovery: Dnd5eUsesRecoveryRule[];
}

export interface Dnd5eActivityEffectRef {
  _id: string;
  onSave?: boolean;
  level?: {
    min?: number | null;
    max?: number | null;
  };
  [key: string]: unknown;
}

export interface Dnd5eActivity {
  _id: string;
  type: string;
  sort: number;
  name: string;
  img: string;
  activation: Dnd5eActivityActivation;
  consumption: Dnd5eActivityConsumption;
  description: {
    chatFlavor: string;
  };
  duration: Dnd5eActivityDuration;
  effects: Dnd5eActivityEffectRef[];
  range: Dnd5eActivityRange;
  target: Dnd5eActivityTarget;
  uses: Dnd5eUsesData;
  otherActivityId?: string;
  attack?: {
    ability?: string;
    bonus?: string;
    flat?: boolean;
    type?: {
      value?: string;
      classification?: string;
    };
    critical?: {
      threshold?: number | null;
    };
    [key: string]: unknown;
  };
  save?: {
    ability: string[];
    dc: {
      calculation: string;
      formula: string;
    };
  };
  damage?: {
    critical?: {
      allow?: boolean;
      bonus?: string;
    };
    includeBase?: boolean;
    onSave?: "none" | "half" | "full";
    parts: Dnd5eDamagePart[];
  };
  healing?: Dnd5eDamagePart;
  roll?: Record<string, unknown>;
  profiles?: Record<string, unknown>[];
  summon?: Record<string, unknown>;
  creatureTypes?: string[];
  transform?: Record<string, unknown>;
  settings?: Record<string, unknown>;
  match?: Record<string, unknown>;
  bonuses?: Record<string, unknown>;
  restrictions?: Record<string, unknown>;
  check?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface Dnd5eActiveEffectChange {
  key: string;
  mode: number;
  value: string;
  priority?: number | null;
}

export interface Dnd5eActiveEffectData {
  _id: string;
  name: string;
  img: string;
  type: string;
  origin: string | null;
  transfer: boolean;
  disabled: boolean;
  duration: {
    startTime: number | null;
    seconds: number | null;
    combat: string | null;
    rounds: number | null;
    turns: number | null;
    startRound: number | null;
    startTurn: number | null;
  };
  changes: Dnd5eActiveEffectChange[];
  statuses: string[];
  description: string;
  tint: string;
  sort: number;
  flags: Record<string, unknown>;
  system?: Record<string, unknown>;
}

export interface Dnd5eSpellSource {
  book: string;
  page: string;
  custom: string;
  license: string;
  rules: "2014" | "2024" | "";
  revision: number;
}

export interface Dnd5eSpellSystemData {
  identifier: string;
  description: {
    value: string;
    chat: string;
  };
  source: Dnd5eSpellSource;
  level: number;
  school: string;
  activation: {
    type: string;
    value: number | null;
    condition: string;
  };
  duration: {
    value: string;
    units: string;
    special: string;
  };
  range: {
    value: string;
    units: string;
    special: string;
  };
  target: {
    template: {
      count: string;
      contiguous: boolean;
      type: string;
      size: string;
      width: string;
      height: string;
      units: string;
    };
    affects: {
      count: string;
      type: string;
      choice: boolean;
      special: string;
    };
  };
  properties: string[];
  materials: {
    value: string;
    consumed: boolean;
    cost: number;
    supply: number;
  };
  method: string;
  prepared: number;
  ability: string;
  activities: Record<string, Dnd5eActivity>;
  uses: Dnd5eUsesData;
  advancement: unknown[];
}

/** Last asset actually delivered to a slot; absent on documents predating dimensional refresh. */
export interface AppliedArtwork {
  path: string;
  source: VisualSource;
  uuid: string | null;
  recipeId: string | null;
}
export type AppliedVisuals = Partial<Record<"img" | "token", AppliedArtwork>>;

export interface NeptuniumFlags {
  appliedVisuals?: AppliedVisuals;
  schemaVersion: 1;
  snapshotId: string;
  key: string;
  prop: EntityType;
  source: string;
  rulesEdition: RulesEdition;
  library: LibraryKind;
  pairingStatus: PairingStatus;
  englishName: string | null;
  chineseName: string | null;
  conversionHash: string;
  textLanguage: SpellDescriptionLanguage;
  automationSource: SpellAutomationSource;
  degraded: boolean;
  degradationReasons: string[];
  srdSourceUuid?: string | null;
  sourcePackId?: string | null;
  sourcePackLabel?: string | null;
  recipeId?: string | null;
  recipeOrigin?: RecipeOrigin | null;
}

export interface Dnd5eSpellDocumentData {
  name: string;
  type: "spell";
  img: string;
  system: Dnd5eSpellSystemData;
  effects: Dnd5eActiveEffectData[];
  flags: {
    neptunium: NeptuniumFlags;
    [moduleId: string]: unknown;
  };
}

export interface SpellConversionOptions {
  snapshotId: string;
  nameMode?: SpellDisplayNameMode;
  descriptionLanguage?: SpellDescriptionLanguage;
  defaultImg?: string;
  useUpstreamSpellSideData?: boolean;
  extraRecipes?: readonly RuleRecipe[];
  skipExternalProbe?: boolean;
}

/** Stable codes for conversion notices emitted by domain converters (templates in `conversion-notice.mjs`). */
export type ConversionNoticeCode =
  | "spell-casting-time-missing"
  | "spell-casting-time-unit-unknown"
  | "spell-range-missing"
  | "spell-range-distance-unknown"
  | "spell-range-type-unknown"
  | "spell-duration-missing"
  | "spell-duration-unit-unknown"
  | "spell-duration-type-unknown"
  | "epic-level-clamped"
  | "spell-school-unknown"
  | "monster-feature-english-missing"
  | "monster-cr-invalid"
  | "monster-cr-missing"
  | "monster-cr-unstated"
  | "monster-cr-unknown"
  | "monster-ability-invalid"
  | "monster-ac-missing"
  | "monster-hp-special"
  | "monster-hp-missing"
  | "monster-size-normalized"
  | "recipe-invalid"
  | "cast-activity-feature-downgraded"
  | "cast-activity-unresolved-downgraded"
  | "side-data-effect-unresolved"
  | "effect-change-mode-unknown"
  | "effect-sense-key-migrated"
  | "advancement-virtual-uuid-dropped"
  | "advancement-pseudo-uuid-dropped"
  | "scale-value-identifier-assigned"
  | "size-advancement-token-dropped"
  | "formula-srd5e-rewritten"
  | "formula-spelldc-rewritten"
  | "formula-double-level-rewritten"
  | "formula-ability-save-rewritten"
  | "formula-function-dice-wrapped"
  | "formula-item-level-replaced"
  | "formula-conditional-unsupported"
  | "consumption-pact-slot-rewritten"
  | "consumption-spell-slot-normalized"
  | "consumption-cross-activity-cleared"
  | "consumption-target-merged"
  | "attack-other-activity-reset"
  | "icon-path-invalid"
  | "damage-types-dropped"
  | "healing-types-dropped"
  | "damage-formula-cleared";

export type ConversionNoticeParams = Readonly<Record<string, string | number>>;

/** A localizable conversion note: a stable code plus display parameters filled into the code's template. */
export interface ConversionNotice {
  readonly code: ConversionNoticeCode;
  readonly params: ConversionNoticeParams;
}

export interface SpellConversionResult extends ComposeHints {
  document: Dnd5eSpellDocumentData;
  warnings: ConversionNotice[];
  degraded: boolean;
}

export type SpellSortMode = "default" | "level-asc" | "level-desc" | "name-asc" | "name-desc" | "school-asc" | "source-asc" | "edition-desc";

export interface SpellIndexFilter {
  text?: string;
  level?: number | null;
  school?: string | null;
  source?: string | null;
  rulesEdition?: RulesEdition | null;
  library?: LibraryKind | null;
  pairingStatus?: PairingStatus | null;
  ritualOnly?: boolean;
  concentrationOnly?: boolean;
}

export interface SpellIndexFacets {
  levels: number[];
  schools: string[];
  sources: string[];
  editions: RulesEdition[];
  libraries: LibraryKind[];
  pairingStatuses: PairingStatus[];
}

export interface SrdSpellLike {
  _id?: string;
  uuid?: string;
  name: string;
  type?: string;
  originalName?: string;
  img?: string;
  prototypeToken?: {
    texture?: {
      src?: string;
      [key: string]: unknown;
    };
    [key: string]: unknown;
  };
  items?: unknown;
  system?: Record<string, unknown>;
  effects?: Record<string, unknown>[] | unknown;
  flags?: {
    babele?: {
      originalName?: string;
      [key: string]: unknown;
    };
    neptunium?: {
      englishName?: string | null;
      key?: string | null;
      [key: string]: unknown;
    };
    [moduleId: string]: unknown;
  };
}

export interface ResolveSnapshotEntryOptions {
  snapshotId?: string | null;
  /** Defaults to true for recognition. World refresh opts in explicitly. */
  includeUnclaimed?: boolean;
}

export type SnapshotEntryResolutionReason =
  | "no-active-snapshot" | "snapshot-index-failed" | "invalid-identity" | "document-type-mismatch" | "missing-in-snapshot"
  | "unclaimed-disabled" | "missing-document-uuid" | "truesight-unavailable" | "truesight-not-ready"
  | "truesight-failed" | "not-grouped" | "no-neptunium-member" | "multiple-neptunium-members";

export type SnapshotEntryResolution =
  | { resolved: true; via: "provenance" | "truesight"; snapshotId: string; prop: EntityType; key: string;
      entry: SpellIndexEntry | MonsterIndexEntry | GenericEntityIndexEntry }
  | { resolved: false; reason: SnapshotEntryResolutionReason; memberStatus?: string };

export type ResolveSnapshotEntryForDocument =
  (doc: unknown, options?: ResolveSnapshotEntryOptions) => Promise<SnapshotEntryResolution>;

export interface WorldDocumentSnapshotMatchOptions {
  snapshotId?: string | null;
  documentName?: string | null;
  packId?: string | null;
  allowVisualSibling?: boolean;
  requireConcreteEdition?: boolean;
  explicitSnapshotKeys?: ReadonlySet<string> | Iterable<string> | null;
  sourceAliasMap?: ReadonlySourceAliasLookup | null;
  sourceBooks?: Readonly<Record<string, string>> | null;
}

export type WorldDocumentSnapshotMatchResult = CorrespondenceMatchResult<SnapshotEntryDescriptor> & {
  snapshotId: string | null;
  foundryDescriptor: FoundryEntryDescriptor;
};

export interface ImportTargetDescriptor {
  id: string;
  kind: "world" | "actor" | "pack";
  label: string;
  documentId?: string;
  packId?: string;
}

/**
 * Outcome feedback for user actions in the Neptunium browser.
 * Completed actions announce through Foundry toasts; failures stay in one dismissible `role="alert"` banner
 * until the user dismisses it, switches tab or compendium category, or starts the next action.
 */
export interface BrowserFeedback {
  /** Remove the failure banner because a new action starts or the user moved on. */
  clear(): void;
  /** Announce a completed action through a Foundry info toast. */
  success(message: string): void;
  /** Announce a completed action with partial problems through a Foundry warning toast. */
  warning(message: string): void;
  /** Show a failed action or load in the failure banner, replacing the previous failure. */
  failure(message: string): void;
}

/** Shared busy flag for Neptunium browser actions; one action runs at a time across all tabs. */
export interface BrowserBusyState {
  /** Whether an action is running. */
  readonly active: boolean;
  /** Start (`true`) or finish (`false`) the running action; subscribers hear only real changes. */
  set(active: boolean): void;
  /** Call `listener` after every change and return the function that unsubscribes it. */
  subscribe(listener: (active: boolean) => void): () => void;
}

/** A control whose enabled state follows the shared busy flag. */
export interface BusyBoundControl {
  disabled: boolean;
}

/**
 * Controls of one view bound to the shared busy flag: each is disabled while any browser action runs or while
 * its own `isEnabled` check fails.
 */
export interface BrowserBusyControls {
  /** Bind `control` and set its disabled state at once; `isEnabled` defaults to always enabled. */
  bind<T extends BusyBoundControl>(control: T, isEnabled?: () => boolean): T;
  /** Drop every bound control, before a re-render binds its replacements. */
  reset(): void;
  /** Re-evaluate every bound control after a view-local condition changed. */
  sync(): void;
}

/**
 * Runtime display labels for `dnd5e` enumeration keys, resolved from `CONFIG.DND5E` and `game.i18n`.
 * Every method returns the raw key when the system table, entry, or translation is missing.
 */
export interface Dnd5eLabelResolver {
  /** `activityActivationTypes` (e.g. `action`, `bonus`, `minute`). */
  activationType(type: string | null | undefined): string;
  /** Movement unit abbreviation (`ft`) or range type label (`self`, `touch`, `spec`). */
  distanceUnit(units: string | null | undefined): string;
  /** `timePeriods` (e.g. `hour`, `inst`, `perm`). */
  timeUnit(units: string | null | undefined): string;
  /** `itemProperties` (spell components `vocal` / `somatic` / `material`, `concentration`, `ritual`, …). */
  itemProperty(key: string | null | undefined): string;
  movementType(key: string | null | undefined): string;
  sense(key: string | null | undefined): string;
  damageType(key: string | null | undefined): string;
  condition(key: string | null | undefined): string;
  /** Searches the nested `languages` category tree. */
  language(key: string | null | undefined): string;
  skill(key: string | null | undefined): string;
  abilityAbbreviation(key: string | null | undefined): string;
  /** Accepts both 5etools (`very rare`, `unknown (magic)`) and `dnd5e` (`veryRare`) rarity values. */
  rarity(rarity: string | null | undefined): string;
  /** Accepts both 5etools (`V`, `P`) and `dnd5e` (`evo`) school codes; Psionic falls back to a Neptunium label. */
  spellSchool(school: string | null | undefined): string;
  weightUnit(units: string | null | undefined): string;
  currency(denomination: string | null | undefined): string;
  /** Foundry document class label (`Item`, `RollTable`, `JournalEntry`). */
  documentName(name: string | null | undefined): string;
  /** Foundry Item subtype label (`weapon`, `class`, `feat`, …). */
  itemType(type: string | null | undefined): string;
  /** `system.type.value` label for the given Item type (`weaponTypes`, `consumableTypes`, …). */
  itemTypeValue(itemType: string | null | undefined, value: string | null | undefined): string;
  /** `system.type.subtype` label nested under the given `system.type.value`. */
  itemSubtype(itemType: string | null | undefined, value: string | null | undefined, subtype: string | null | undefined): string;
  /** `advancementTypes` title (`HitPoints`, `ItemGrant`, `ScaleValue`, …). */
  advancementType(type: string | null | undefined): string;
}

/** Render Foundry enrichers (inline rolls, content links, `dnd5e` roll enrichers) in converted HTML for display. */
export type HtmlEnricher = (html: string) => Promise<string>;

/** Show converted HTML in a preview node, rendering enrichers once per loaded preview. */
export type RichHtmlSetter = (node: HTMLElement, html: string) => void;

/**
 * Format a count phrase from `NEPTUNIUM.<suffix>.<category>` using the UI language's CLDR plural category,
 * falling back to `.other`; `count` is also passed as the `{count}` placeholder.
 */
export type PluralFormatter = (suffix: string, count: number, data?: Record<string, unknown>) => string;

/** One option of an entity-tab filter `<select>`; `title` keeps the raw code when the label translates it. */
export interface FacetOption {
  value: string;
  label: string;
  title?: string;
}

/** Facet values every entity index exposes; the shared source / edition / library / pairing facets read them. */
export interface CommonIndexFacets {
  sources: readonly string[];
  editions: readonly RulesEdition[];
  libraries: readonly LibraryKind[];
  pairingStatuses: readonly PairingStatus[];
}

/** Filter value one facet keeps in the entity-tab filter state; `null` / `false` mean the facet is off. */
export type FacetValue = string | number | boolean | null;

/** Entity-tab filter state: the search text plus one value per facet key. Persisted as `filters`. */
export interface EntityFilterState {
  text: string;
  [facetKey: string]: FacetValue;
}

interface FacetDescriptorBase {
  /** Filter-state key; also the persisted `filters.<key>` field and the domain filter field. */
  key: string;
  /** Whether the facet applies right now (e.g. to the active entity category). Defaults to always. */
  isVisible?: () => boolean;
  /** `primary` facets sit in the always-visible filter row; `more` facets sit behind the More Filters disclosure. Defaults to `primary`. */
  group?: "primary" | "more";
}

/** A facet shown as a `<select>` with an "all" option followed by options built from the loaded index. */
export interface SelectFacetDescriptor<TFacets> extends FacetDescriptorBase {
  kind: "select";
  /** Localized "All …" option text; also the control's accessible name. */
  allLabel: string;
  /** Build the options from the facet values extracted from the loaded index. */
  options(facets: TFacets): FacetOption[];
  /** Turn a trimmed, non-empty select or persisted value into the filter value; `null` rejects it. Defaults to the string itself. */
  parse?(raw: string): string | number | null;
}

/** A facet shown as a checkbox; checked stores `true`. */
export interface CheckboxFacetDescriptor extends FacetDescriptorBase {
  kind: "checkbox";
  /** Localized checkbox label. */
  label: string;
}

/** Declarative entity-tab filter facet consumed by `createEntityTabShell`. */
export type FacetDescriptor<TFacets> = SelectFacetDescriptor<TFacets> | CheckboxFacetDescriptor;

/**
 * What an entity tab contributes to one list row. The shell builds the row around it: the shared
 * "Chinese name · English name" title, these badges, the source badge, then the meta line.
 */
export interface EntityRowDescription {
  /** Entity type written into the row's drag payload. */
  prop: EntityType;
  /** Secondary line under the title (level, school, CR, rarity, …). */
  meta: string;
  /** Badges placed between the title and the source badge, such as spell review verdicts. */
  badges?: HTMLElement[];
}

export interface ExternalAutomationProbeSummary {
  available: boolean;
  preferredSource: string | null;
  sources: string[];
}

export interface CprAutomationCandidate {
  document: unknown;
  priority: number;
  source: string;
  version?: string | number | null;
}

export interface ExternalHandoverResult {
  applied: boolean;
  source: string | null;
  reason: "applied" | "disabled" | "cpr-unavailable" | "already-automated" | "no-candidate" | "error";
  error?: string | null;
}

export type PreferExternalAutomationMode = "off" | "player-and-standalone" | "all";
export type MedkitProviderScope = "recipes-only" | "all" | "off";

export interface CprMedkitBridgeStatus {
  installed: boolean;
  cprActive: boolean;
  preferExternalAutomationOnImport: PreferExternalAutomationMode;
  medkitProviderScope: MedkitProviderScope;
  medkitPriority: number;
  lastError: string | null;
}

export interface ItemImportOptions {
  preferExternalAutomation?: boolean;
}

/** Transient preparation/creation context; never persisted on an Item. */
export interface ComposeMemberScope {
  /** The refresh target (and its children) may establish membership but must not donate to itself. */
  excludeDocumentUuid?: string;
}

export interface ItemPreparationOptions extends ItemImportOptions, ComposeMemberScope {
  targetId?: string;
}
export interface ItemDeliveryOptions extends ItemImportOptions {
  externalHandover?: CompositionProvenance["externalHandover"];
}

export interface SpellPreviewResult extends SpellConversionResult {
  srdReused: boolean;
  srdSourceUuid: string | null;
  externalAutomation?: ExternalAutomationProbeSummary | null;
  provenance: CompositionProvenance;
  delivery: DeliverySummary;
}

export interface MetadataGuardResult {
  protected: boolean;
  restoredFields: string[];
}

export interface RegistryFetchResult {
  ok: boolean;
  storePath: string;
  registry: SnapshotStoreRegistry | null;
  notFound?: boolean;
  error?: string;
}

export interface Dnd5eNpcWeaponSystemData {
  identifier: string;
  source: Dnd5eSpellSource;
  description: { value: string; chat: string };
  type: { value: string; baseItem: string };
  properties: string[];
  proficient: number;
  equipped: boolean;
  identified: boolean;
  quantity: number;
  weight: { value: number; units: string };
  price: { value: number; denomination: string };
  range: {
    value: number | null;
    long: number | null;
    units: string;
    reach: number | null;
  };
  damage: {
    base: Dnd5eDamagePart;
    versatile: Dnd5eDamagePart;
  };
  uses: Dnd5eUsesData;
  activities: Record<string, Dnd5eActivity>;
}

export interface Dnd5eNpcFeatSystemData {
  identifier: string;
  source: Dnd5eSpellSource;
  description: { value: string; chat: string };
  type: { value: string; subtype: string };
  properties: string[];
  requirements: string;
  prerequisites: { level: number | null; items: string[]; repeatable: boolean };
  uses: Dnd5eUsesData;
  activities: Record<string, Dnd5eActivity>;
  advancement: unknown[];
}

export interface Dnd5eNpcSideItemSystemData {
  identifier: string;
  source: Dnd5eSpellSource;
  description: { value: string; chat: string };
  uses: Dnd5eUsesData;
  activities: Record<string, Dnd5eActivity>;
  [key: string]: unknown;
}

export type Dnd5eNpcEmbeddedSystemData =
  | Dnd5eNpcWeaponSystemData
  | Dnd5eNpcFeatSystemData
  | Dnd5eSpellSystemData
  | Dnd5eNpcSideItemSystemData;

export type NpcFeatureSection =
  | "trait"
  | "action"
  | "bonus"
  | "reaction"
  | "legendary"
  | "mythic"
  | "lair"
  | "spellcasting"
  | "side-data";

export interface Dnd5eNpcEmbeddedItemFlags {
  neptunium:
    | NeptuniumFlags
    | {
        section: NpcFeatureSection;
        appliedVisuals?: AppliedVisuals;
        englishName: string | null;
        rawEnglishName?: string;
        chineseName: string | null;
      };
  dnd5e?: {
    riders?: { activity: string[]; effect: string[] };
    [key: string]: unknown;
  };
  [moduleId: string]: unknown;
}

export interface Dnd5eNpcEmbeddedItem {
  _id: string;
  name: string;
  type: "weapon" | "feat" | "spell" | string;
  img: string;
  system: Dnd5eNpcEmbeddedSystemData;
  effects: Dnd5eActiveEffectData[];
  flags: Dnd5eNpcEmbeddedItemFlags;
}

export interface VirtualIndexNeptuniumFlags {
  key: string;
  prop: EntityType;
  source: string;
  rulesEdition: RulesEdition;
  library: LibraryKind;
  pairingStatus: PairingStatus;
  englishName: string | null;
  chineseName: string | null;
}

export type VirtualGenericIndexDocument = {
  _id: string;
  uuid: string;
  name: string;
  type: string;
  img: string;
  originalName?: string;
  _stats?: { compendiumSource?: string | null };
  flags: {
    babele?: { originalName: string };
    neptunium: VirtualIndexNeptuniumFlags;
  };
  system?: Record<string, unknown>;
};

export type VirtualSpellIndexDocument = {
  _id: string;
  uuid: string;
  name: string;
  type: "spell";
  img: string;
  originalName?: string;
  _stats?: { compendiumSource?: string | null };
  flags: {
    babele?: { originalName: string };
    neptunium: VirtualIndexNeptuniumFlags;
  };
  system: {
    source: Dnd5eSpellSource;
    level?: number;
    school: string;
    identifier?: string;
    properties?: string[];
    activation?: { type: string };
    materials?: { cost: number; consumed: boolean };
  };
};

export type VirtualMonsterIndexDocument = {
  _id: string;
  uuid: string;
  name: string;
  type: "npc";
  img: string;
  originalName?: string;
  _stats?: { compendiumSource?: string | null };
  flags: {
    babele?: { originalName: string };
    neptunium: VirtualIndexNeptuniumFlags;
  };
  system: {
    source: Dnd5eSpellSource;
    identifier?: string;
    details: {
      cr: number | null;
      type: { value: string };
    };
    traits: { size: string };
    resources: {
      legact: { max: number };
    };
  };
};

export interface Dnd5eNpcSystemData {
  identifier: string;
  source: Dnd5eSpellSource;
  abilities: Record<string, { value: number; proficient: number; bonuses: { save: string; check: string } }>;
  skills: Record<string, { value: number; bonuses: { check: string; passive: string } }>;
  attributes: {
    ac: { calc: string; flat: number | null; formula?: string | null };
    hp: { value: number; max: number; temp: number; formula: string };
    init: { ability: string; bonus: string };
    movement: Record<string, unknown>;
    senses: { ranges: Record<string, number>; units: string; special: string };
    spellcasting: string;
    spell: { level: number };
    concentration?: { limit?: number; roll?: { mode?: number } };
  };
  details: {
    type: { value: string; subtype: string; swarm: string; custom: string };
    alignment: string;
    cr: number | null;
    spellLevel: number;
    biography: { value: string; public: string };
  };
  traits: {
    size: string;
    di: { value: string[]; custom: string; bypasses: string[] };
    dr: { value: string[]; custom: string; bypasses: string[] };
    dv: { value: string[]; custom: string; bypasses: string[] };
    ci: { value: string[]; custom: string };
    languages: {
      value: string[];
      custom: string;
      communication?: Record<string, { value: number; units: string }>;
    };
  };
  resources: {
    legact: { value: number; max: number; spent?: number };
    legres: { value: number; max: number; spent?: number };
    lair: { value: boolean; initiative: number | null; inside?: boolean };
  };
  spells: Record<string, { value: number; max?: number; override?: number | null }>;
}

export interface Dnd5eNpcDocumentData {
  name: string;
  type: "npc";
  img: string;
  prototypeToken: {
    name: string;
    width: number;
    height: number;
    texture: { src: string };
    actorLink: boolean;
    disposition: number;
  };
  system: Dnd5eNpcSystemData;
  items: Dnd5eNpcEmbeddedItem[];
  effects: Dnd5eActiveEffectData[];
  flags: {
    neptunium: NeptuniumFlags;
    [moduleId: string]: unknown;
  };
}

export interface MonsterSpellReference {
  englishName: string;
  source: string | null;
  method: "spell" | "innate" | "atwill";
  prepared: number;
  usesMax: string;
  recoveryPeriod: string;
  frequency: MonsterSpellFrequency;
}

/** Recovery window of a limited-use innate spell (`daily`, `rest`, `weekly`, `yearly` in 5etools). */
export type MonsterSpellUsePeriod = "day" | "rest" | "week" | "year";

/** How often a monster casts a referenced spell; the browser localizes it for display. */
export type MonsterSpellFrequency =
  | { kind: "atWill" }
  | { kind: "ritual" }
  | { kind: "uses"; count: number; per: MonsterSpellUsePeriod }
  | { kind: "cantrip" }
  | { kind: "level"; level: number };

/** Snapshot spell index names matched to a monster spell reference for browser display. */
export interface MonsterSpellReferenceName {
  key: string;
  englishName: string | null;
  chineseName: string | null;
}

export interface MonsterConversionOptions {
  snapshotId: string;
  nameMode?: SpellDisplayNameMode;
  descriptionLanguage?: SpellDescriptionLanguage;
  defaultImg?: string;
  extraRecipes?: readonly RuleRecipe[];
}

export interface MonsterConversionResult extends ComposeHints {
  document: Dnd5eNpcDocumentData;
  spellReferences: MonsterSpellReference[];
  warnings: ConversionNotice[];
  degraded: boolean;
}

export interface MonsterPreviewResult extends MonsterConversionResult {
  srdReused: boolean;
  srdSourceUuid: string | null;
  /** Browser preview only: snapshot spell names aligned with `spellReferences` (`null` when unmatched). */
  spellReferenceNames?: ReadonlyArray<MonsterSpellReferenceName | null>;
  provenance: CompositionProvenance;
  delivery: DeliverySummary;
}

export type MonsterSortMode = "default" | "cr-asc" | "cr-desc" | "name-asc" | "name-desc" | "source-asc" | "edition-desc";

export type GenericEntitySortMode = "default" | "name-asc" | "name-desc" | "source-asc" | "edition-desc";

export interface MonsterIndexFilter {
  text?: string;
  cr?: string | null;
  minCr?: number | null;
  maxCr?: number | null;
  type?: string | null;
  size?: string | null;
  source?: string | null;
  rulesEdition?: RulesEdition | null;
  library?: LibraryKind | null;
  pairingStatus?: PairingStatus | null;
  spellcasterOnly?: boolean;
  legendaryOnly?: boolean;
}

export interface MonsterIndexFacets {
  crs: string[];
  types: string[];
  sizes: string[];
  sources: string[];
  editions: RulesEdition[];
  libraries: LibraryKind[];
  pairingStatuses: PairingStatus[];
}

export interface SnapshotClient {
  clearCache(): void;
  fetchRegistry(storePath?: string): Promise<RegistryFetchResult>;
  fetchManifest(storePath: string, snapshotId: string): Promise<import('./snapshot.d.ts').SnapshotManifest>;
  fetchSourceCatalog(storePath: string, snapshotId: string): Promise<SourceCatalogEntry[]>;
  fetchSpellIndex(storePath: string, snapshotId: string): Promise<SpellIndexEntry[]>;
  fetchSpellRecord(storePath: string, snapshotId: string, key: string, bucket: string): Promise<SpellShardRecord | null>;
  fetchMonsterIndex(storePath: string, snapshotId: string): Promise<MonsterIndexEntry[]>;
  fetchMonsterRecord(storePath: string, snapshotId: string, key: string, bucket: string): Promise<MonsterShardRecord | null>;
  fetchEntityIndex?(storePath: string, snapshotId: string, entityType: EntityType): Promise<GenericEntityIndexEntry[]>;
  fetchEntityRecord?(
    storePath: string,
    snapshotId: string,
    entityType: EntityType,
    key: string,
    bucket: string,
  ): Promise<GenericEntityShardRecord | null>;
  fetchAuditCsv?(storePath: string, snapshotId: string): Promise<PairingAuditRow[]>;
  getShardCacheStats?(): LruCacheStats;
}

export type GenericEntityDocumentData =
  | Dnd5eGenericItemDocumentData
  | Dnd5eRollTableDocumentData
  | Dnd5eJournalDocumentData;

export interface GenericEntityPreviewResult {
  prop: EntityType;
  documentName: "Item" | "RollTable" | "JournalEntry";
  document: GenericEntityDocumentData;
  warnings: ConversionNotice[];
  degraded: boolean;
  srdReused: boolean;
  srdSourceUuid: string | null;
  externalAutomation?: ExternalAutomationProbeSummary | null;
  provenance: CompositionProvenance;
  delivery: DeliverySummary;
}

export interface SpellImporter {
  resolveActiveContext(): Promise<{ snapshotId: string | null; storePath: string }>;
  loadRecordForKey(
    key: string,
    indexEntry?: SpellIndexEntry | null,
    options?: { snapshotId?: string | null },
  ): Promise<{ record: SpellShardRecord; snapshotId: string }>;
  prepareSpellDocument(record: SpellShardRecord, overrides?: Partial<SpellConversionOptions> & ItemPreparationOptions): Promise<SpellPreviewResult>;
  listImportTargets(): ImportTargetDescriptor[];
  importSpellData(
    documentData: Dnd5eSpellDocumentData | Dnd5eGenericItemDocumentData,
    targetId?: string,
    importOptions?: ItemDeliveryOptions,
  ): Promise<unknown>;
  loadMonsterRecordForKey(
    key: string,
    indexEntry?: MonsterIndexEntry | null,
    options?: { snapshotId?: string | null },
  ): Promise<{ record: MonsterShardRecord; snapshotId: string }>;
  prepareMonsterDocument(record: MonsterShardRecord, overrides?: Partial<MonsterConversionOptions> & ComposeMemberScope): Promise<MonsterPreviewResult>;
  /** Match monster spell references to snapshot spell index names for browser display; unmatched references yield `null`. */
  describeMonsterSpellReferences(
    spellReferences: readonly MonsterSpellReference[],
    options?: { snapshotId?: string | null; rulesEdition?: RulesEdition },
  ): Promise<Array<MonsterSpellReferenceName | null>>;
  listMonsterImportTargets(): ImportTargetDescriptor[];
  importMonsterData(
    documentData: Dnd5eNpcDocumentData,
    targetId?: string,
    spellReferences?: readonly MonsterSpellReference[],
    options?: Partial<MonsterConversionOptions> & ItemImportOptions,
  ): Promise<unknown>;
  resolveMonsterSpellItems?(
    documentData: Dnd5eNpcDocumentData,
    spellReferences?: readonly MonsterSpellReference[],
    options?: Partial<MonsterConversionOptions> & ComposeMemberScope,
  ): Promise<Dnd5eNpcDocumentData>;
  loadEntityRecordForKey?(
    entityType: EntityType,
    key: string,
    indexEntry?: GenericEntityIndexEntry | null,
    options?: { snapshotId?: string | null },
  ): Promise<{ record: GenericEntityShardRecord; snapshotId: string }>;
  prepareEntityDocument?(
    entityType: EntityType,
    record: GenericEntityShardRecord,
    overrides?: Partial<GenericItemConversionOptions> & ItemPreparationOptions & { materializeDependencies?: boolean },
  ): Promise<GenericEntityPreviewResult>;
  listEntityImportTargets?(entityType: EntityType): ImportTargetDescriptor[];
  importEntityData?(
    entityType: EntityType,
    documentData: GenericEntityDocumentData,
    targetId?: string,
    importOptions?: ItemDeliveryOptions,
  ): Promise<unknown>;
  importEntityByKey?(
    entityType: EntityType,
    key: string,
    targetId?: string,
    overrides?: Partial<GenericItemConversionOptions> & ItemImportOptions,
  ): Promise<unknown>;
  resolveSnapshotEntryForDocument: ResolveSnapshotEntryForDocument;
  /** Medkit compatibility only; remove in C8. */
  matchWorldDocumentToSnapshot?(
    worldDoc: unknown,
    options?: WorldDocumentSnapshotMatchOptions,
  ): Promise<WorldDocumentSnapshotMatchResult>;
  inspectSnapshotRecipeHint?(options?: {
    prop?: EntityType | null;
    key?: string | null;
    snapshotId?: string | null;
  }): Promise<{
    indexTracksRecipes: boolean;
    snapshotHasAnyRecipes: boolean;
    indexEntry: SpellIndexEntry | MonsterIndexEntry | GenericEntityIndexEntry | null;
  }>;
  findExistingWorldDocument?(
    prop: EntityType,
    key: string,
    preferredSnapshotId?: string | null,
  ): { uuid: string; id: string; document: unknown } | null;
  invalidateCache?(): void;
}

export interface NeptuniumStatus {
  moduleId: "neptunium";
  version: string;
  ready: boolean;
  activeSnapshotId: string | null;
  snapshotStorePath: string;
  localMechanicsReuseMode: LocalMechanicsReuseMode;
  allowPlayerBrowse: boolean;
}

export interface BrowserFileLike {
  readonly name: string;
  readonly size?: number;
  readonly webkitRelativePath?: string;
  text(): Promise<string>;
  arrayBuffer(): Promise<ArrayBuffer>;
}

export interface DirectoryHandleLike {
  readonly name: string;
  readonly kind: "directory";
  getDirectoryHandle?(name: string): Promise<DirectoryHandleLike>;
  getFileHandle?(name: string): Promise<{
    kind: "file";
    name: string;
    getFile(): Promise<BrowserFileLike>;
  }>;
  values?(): AsyncIterable<{
    kind: "file" | "directory";
    name: string;
    getFile?(): Promise<BrowserFileLike>;
  }>;
}

export interface ChineseSourceSelectionSummary {
  valid: boolean;
  label: string;
  rootPrefix: string;
  hasSiteZip: boolean;
  hasBrewManifest: boolean;
  brewFileCount: number;
  oursFileCount: number;
  totalFiles: number;
}

export interface FoundryFilePickerLike {
  browse(
    source: string,
    target: string,
    options?: Record<string, unknown>,
  ): Promise<{ dirs: string[]; files: string[]; target?: string }>;
  createDirectory(
    source: string,
    target: string,
    options?: Record<string, unknown>,
  ): Promise<unknown>;
  upload(
    source: string,
    path: string,
    file: File,
    body?: Record<string, unknown>,
    options?: { notify?: boolean | null },
  ): Promise<unknown>;
}

export interface SnapshotAuditSummary {
  snapshotId: string;
  manifest: SnapshotManifest;
  rows: PairingAuditRow[];
  byStatus: Record<string, number>;
  byProp: Record<string, number>;
  byReason: Record<string, number>;
}

export interface BrowserSnapshotBuildOptions {
  snapshotId: string;
  entityTypes?: readonly EntityType[] | "all";
  chineseFiles?: Iterable<BrowserFileLike> | null;
  chineseDirHandle?: DirectoryHandleLike | null;
  englishMode?: "offline" | "local-zip" | "github";
  englishZipFile?: BrowserFileLike | null;
  englishRepo?: string;
  englishRev?: string;
  activate?: boolean;
  onProgress?: (progress: SnapshotBuildProgress) => void;
}

export interface BrowserSnapshotBuildResult {
  manifest: SnapshotManifest;
  registry: SnapshotStoreRegistry;
  warnings: SourceWarning[];
  totalFiles: number;
  totalBytes: number;
  auditCount: number;
}

export interface SnapshotManager {
  suggestSnapshotId(existingIds?: readonly string[], now?: Date): string;
  buildSnapshot(options: BrowserSnapshotBuildOptions): Promise<BrowserSnapshotBuildResult>;
  archiveSnapshot(snapshotId: string): Promise<SnapshotStoreRegistry>;
  unarchiveSnapshot(snapshotId: string): Promise<SnapshotStoreRegistry>;
  syncActiveInRegistry(snapshotId: string): Promise<boolean>;
  inspectSnapshotAudit(snapshotId: string): Promise<SnapshotAuditSummary>;
}

export interface GenericItemConversionOptions {
  snapshotId: string;
  nameMode?: SpellDisplayNameMode;
  descriptionLanguage?: SpellDescriptionLanguage;
  defaultImg?: string;
  parentRace?: GenericEntityShardRecord | null;
  extraRecipes?: readonly RuleRecipe[];
  skipExternalProbe?: boolean;
  resolveSpellUuid?: (ref: { name: string; source: string; rulesEdition: RulesEdition }) => string | null;
  resolveFeatureUuid?: (ref: {
    prop: "classFeature" | "subclassFeature" | "feat" | "optionalfeature";
    name: string;
    source: string;
    className?: string;
    classSource?: string;
    subclassShortName?: string;
    subclassSource?: string;
    level?: number;
    rulesEdition: RulesEdition;
  }) => string | null;
}

export interface Dnd5eTableResultData {
  _id: string;
  type: "text";
  name: string;
  description: string;
  img: string;
  weight: number;
  range: [number, number];
  drawn: boolean;
  flags: Record<string, unknown>;
}

export interface Dnd5eRollTableDocumentData {
  name: string;
  img: string;
  description: string;
  formula: string;
  replacement: boolean;
  displayRoll: boolean;
  results: Dnd5eTableResultData[];
  flags: {
    neptunium: NeptuniumFlags;
    [moduleId: string]: unknown;
  };
}

export interface Dnd5eJournalPageData {
  _id: string;
  name: string;
  type: "text";
  title: { show: boolean; level: number };
  text: { format: 1; content: string };
  sort: number;
  flags: Record<string, unknown>;
}

export interface Dnd5eJournalDocumentData {
  name: string;
  pages: Dnd5eJournalPageData[];
  flags: {
    neptunium: NeptuniumFlags;
    [moduleId: string]: unknown;
  };
}

export interface TableConversionResult extends ComposeHints {
  document: Dnd5eRollTableDocumentData;
  warnings: ConversionNotice[];
  degraded: boolean;
}

export interface JournalConversionResult {
  document: Dnd5eJournalDocumentData;
  warnings: ConversionNotice[];
  degraded: boolean;
}

export interface Dnd5eGenericItemDocumentData {
  name: string;
  type: "weapon" | "equipment" | "consumable" | "container" | "tool" | "loot" | "feat" | "class" | "subclass" | "background" | "race";
  img: string;
  system: Record<string, unknown>;
  effects: Dnd5eActiveEffectData[];
  flags: {
    neptunium: NeptuniumFlags;
    dnd5e?: {
      riders?: { activity: string[]; effect: string[] };
      [key: string]: unknown;
    };
    [moduleId: string]: unknown;
  };
}

export interface GenericItemConversionResult extends ComposeHints {
  document: Dnd5eGenericItemDocumentData;
  warnings: ConversionNotice[];
  degraded: boolean;
}

export interface LiveClassProgressionBundle {
  label: string;
  rulesEdition: "2014" | "2024";
  classData: Record<string, unknown>;
  subclassData: Record<string, unknown>;
  features: Array<{
    key: string;
    level: number;
    owner: "class" | "subclass";
    document: Record<string, unknown>;
  }>;
  spells?: Array<{
    key: string;
    level: number;
    owner: "class" | "subclass";
    document: Record<string, unknown>;
  }>;
  downUp?: boolean;
}

export interface LiveVerificationFixture {
  schemaVersion: 1;
  generatedAt: string;
  items: Record<string, unknown>[];
  resourceItems: Record<string, unknown>[];
  actors: Record<string, unknown>[];
  progressionBundles: LiveClassProgressionBundle[];
}

export interface LiveDataModelSuiteReport {
  checkedItems: number;
  checkedActors: number;
  mismatches: Array<{ docType: "Item" | "Actor"; name: string; diffs: string[] }>;
}

export interface LiveActivitySuiteReport {
  checkedItems: number;
  checkedActors: number;
  checkedButtons: number;
  problems: Array<{ tag: string; message: string }>;
}

export interface LiveAdvancementBundleResult {
  label: string;
  rulesEdition: "2014" | "2024";
  className: string;
  subclassName: string;
  reachedLevel: number;
  subclassAttached: string | null;
  grantedFeatureCount: number;
  expectedFeatureCount: number;
  grantedSpellCount: number;
  preparationWarnings: string[];
  clickCount: number;
  clickProblems: string[];
  downToLevel: number | null;
  downUpSame: boolean | null;
  downUpDiff: { missing: string[]; extra: string[] };
  error: string | null;
}

export interface LiveVerificationOptions {
  allowWorldId?: string;
  suites?: Array<"dataModel" | "activity" | "advancement">;
  batchSize?: number;
  downUp?: boolean;
}

export interface LiveVerificationSummary {
  ok: boolean;
  worldId: string;
  durationMs: number;
  totalProblems: number;
  dataModel: LiveDataModelSuiteReport | null;
  activity: LiveActivitySuiteReport | null;
  advancement: LiveAdvancementBundleResult[] | null;
}

export type WorldRefreshDimension = "text" | "mechanics" | "visual";
export type WorldRefreshMode = WorldRefreshDimension | "full";

export type WorldRefreshDocumentName = "Item" | "Actor" | "RollTable" | "JournalEntry";

export type WorldRefreshDiffStatus =
  | "up-to-date"
  | "text-changed"
  | "mechanics-changed"
  | "visual-changed"
  | "multiple-changed"
  | "missing-in-snapshot"
  | "unidentified"
  | "error";

export interface WorldRefreshExternalTakeoverInfo {
  detected: boolean;
  modules: string[];
  protectEnglishName: boolean;
  protectMechanics: boolean;
}

export interface WorldRefreshFieldChange {
  path: string;
  category: WorldRefreshDimension;
  label: string;
  sourceChange?: { from: WorldRefreshMechanicsCredit; to: WorldRefreshMechanicsCredit };
}

export interface WorldRefreshMechanicsCredit {
  source: string | null;
  detail: string | null;
}

export interface WorldRefreshEmbeddedOps {
  create: Record<string, unknown>[];
  update: Record<string, unknown>[];
  deleteIds: string[];
}

export interface WorldRefreshComparison {
  status: WorldRefreshDiffStatus;
  textChanged: boolean;
  mechanicsChanged: boolean;
  visualChanged: boolean;
  snapshotMismatch: boolean;
  conversionHashMismatch: boolean;
  changes: WorldRefreshFieldChange[];
  preservedCustomizations: string[];
  skippedReasons: string[];
  externalTakeover: WorldRefreshExternalTakeoverInfo;
}

export interface WorldRefreshPlan {
  mode: WorldRefreshMode;
  documentName: WorldRefreshDocumentName;
  hasChanges: boolean;
  documentUpdate: Record<string, unknown>;
  effectsOps: WorldRefreshEmbeddedOps;
  embeddedItemOps: WorldRefreshEmbeddedOps;
  embeddedItemEffectsOps?: Record<string, WorldRefreshEmbeddedOps>;
  tableResultOps: WorldRefreshEmbeddedOps;
  journalPageOps: WorldRefreshEmbeddedOps;
  appliedPaths: string[];
  preservedCustomizations: string[];
  skippedReasons: string[];
  externalTakeover: WorldRefreshExternalTakeoverInfo;
}

export interface WorldRefreshScanOptions {
  snapshotId?: string | null;
  documentTypes?: readonly WorldRefreshDocumentName[];
  includeActorItems?: boolean;
  includeUnclaimed?: boolean;
  nameMode?: SpellDisplayNameMode;
  descriptionLanguage?: SpellDescriptionLanguage;
  onlyChanged?: boolean;
}

export interface WorldRefreshScanEntry extends WorldRefreshComparison {
  uuid: string;
  id: string;
  documentName: WorldRefreshDocumentName;
  documentType: string | null;
  name: string;
  parentActorUuid: string | null;
  parentActorName: string | null;
  prop: EntityType | null;
  key: string | null;
  source: string | null;
  rulesEdition: RulesEdition;
  existingSnapshotId: string | null;
  targetSnapshotId: string;
  claimed: boolean;
  identifiedBy: "provenance" | "truesight" | null;
  memberStatus?: string;
  provenance: CompositionProvenance | null;
  error: string | null;
}

export interface WorldRefreshScanResult {
  snapshotId: string;
  scannedCount: number;
  entries: WorldRefreshScanEntry[];
  counts: Record<WorldRefreshDiffStatus, number>;
}

export interface WorldRefreshApplyOptions {
  uuids: readonly string[];
  mode: WorldRefreshMode;
  snapshotId?: string | null;
  includeActorItems?: boolean;
  includeUnclaimed?: boolean;
  nameMode?: SpellDisplayNameMode;
  descriptionLanguage?: SpellDescriptionLanguage;
  overwriteBiography?: boolean;
}

export interface WorldRefreshApplyItemResult {
  uuid: string;
  name: string;
  documentName: WorldRefreshDocumentName;
  key: string | null;
  outcome: "updated" | "skipped" | "failed";
  appliedPaths: string[];
  preservedCustomizations: string[];
  skippedReasons: string[];
  error: string | null;
}

export interface WorldRefreshApplySummary {
  snapshotId: string;
  mode: WorldRefreshMode;
  total: number;
  updated: WorldRefreshApplyItemResult[];
  skipped: WorldRefreshApplyItemResult[];
  failed: WorldRefreshApplyItemResult[];
}

export interface WorldRefreshService {
  scanWorldUpdates(options?: WorldRefreshScanOptions): Promise<WorldRefreshScanResult>;
  applyWorldUpdates(options: WorldRefreshApplyOptions): Promise<WorldRefreshApplySummary>;
}

export interface NeptuniumModuleApi {
  readonly apiVersion: 1;
  getStatus(): NeptuniumStatus;
  getCprMedkitStatus?(): CprMedkitBridgeStatus;
  getEcosystemStatus(): NeptuniumEcosystemSyncSummary;
  syncEcosystem(): Promise<NeptuniumEcosystemSyncSummary>;
  openBrowser(options?: { tab?: "spells" | "monsters" | "compendium" | "snapshots" | "worldRefresh" | EntityType, key?: string | null }): Promise<unknown>;
  listSnapshots(): Promise<RegistryFetchResult>;
  activateSnapshot(snapshotId: string): Promise<void>;
  buildSnapshot?(options: BrowserSnapshotBuildOptions): Promise<BrowserSnapshotBuildResult>;
  archiveSnapshot?(snapshotId: string): Promise<SnapshotStoreRegistry>;
  unarchiveSnapshot?(snapshotId: string): Promise<SnapshotStoreRegistry>;
  inspectSnapshotAudit?(snapshotId: string): Promise<SnapshotAuditSummary>;
  searchSpells(filter?: SpellIndexFilter): Promise<SpellIndexEntry[]>;
  previewSpell(key: string, options?: Partial<SpellConversionOptions> & ItemPreparationOptions): Promise<SpellPreviewResult>;
  importSpell(key: string, targetId?: string, options?: Partial<SpellConversionOptions> & ItemImportOptions): Promise<unknown>;
  convertSpellRecord(record: SpellShardRecord, options: SpellConversionOptions): SpellConversionResult;
  searchMonsters(filter?: MonsterIndexFilter): Promise<MonsterIndexEntry[]>;
  previewMonster(key: string, options?: Partial<MonsterConversionOptions>): Promise<MonsterPreviewResult>;
  importMonster(key: string, targetId?: string, options?: Partial<MonsterConversionOptions> & ItemImportOptions): Promise<unknown>;
  convertMonsterRecord(record: MonsterShardRecord, options: MonsterConversionOptions): MonsterConversionResult;
  convertItemRecord?(record: GenericEntityShardRecord, options: GenericItemConversionOptions): GenericItemConversionResult;
  convertClassRecord?(record: GenericEntityShardRecord, options: GenericItemConversionOptions): GenericItemConversionResult;
  convertSubclassRecord?(record: GenericEntityShardRecord, options: GenericItemConversionOptions): GenericItemConversionResult;
  convertFeatureRecord?(record: GenericEntityShardRecord, options: GenericItemConversionOptions): GenericItemConversionResult;
  convertRaceRecord?(record: GenericEntityShardRecord, options: GenericItemConversionOptions): GenericItemConversionResult;
  convertBackgroundRecord?(record: GenericEntityShardRecord, options: GenericItemConversionOptions): GenericItemConversionResult;
  convertTableRecord?(record: GenericEntityShardRecord, options: GenericItemConversionOptions): TableConversionResult;
  convertJournalRecord?(record: GenericEntityShardRecord, options: GenericItemConversionOptions): JournalConversionResult;
  searchEntities?(entityType: EntityType, filter?: Record<string, unknown>): Promise<GenericEntityIndexEntry[]>;
  previewEntity?(entityType: EntityType, key: string, options?: Partial<GenericItemConversionOptions> & ItemPreparationOptions): Promise<GenericEntityPreviewResult>;
  importEntity?(entityType: EntityType, key: string, targetId?: string, options?: Partial<GenericItemConversionOptions> & ItemImportOptions): Promise<unknown>;
  resolveSnapshotEntryForDocument: ResolveSnapshotEntryForDocument;
  /** Medkit compatibility only; remove in C8. */
  matchWorldDocumentToSnapshot?(
    worldDoc: unknown,
    options?: WorldDocumentSnapshotMatchOptions,
  ): Promise<WorldDocumentSnapshotMatchResult>;
  scanWorldUpdates?(options?: WorldRefreshScanOptions): Promise<WorldRefreshScanResult>;
  applyWorldUpdates?(options: WorldRefreshApplyOptions): Promise<WorldRefreshApplySummary>;
  registerRecipes?(recipes: readonly RuleRecipe[], options?: { namespace?: string; overrideSrd?: boolean }): RecipeRegistrationResult;
  unregisterRecipes?(idsOrNamespace: string | readonly string[]): number;
  listRecipes?(filter?: { prop?: EntityType; origin?: RecipeOrigin; template?: RecipeTemplateName }): RegisteredRecipeEntry[];
  validateRecipe?(raw: unknown, options?: { requireBilingual?: boolean }): RecipeValidationResult;
  compileRecipe?(recipe: RuleRecipe, context?: RecipeCompileContext): CompiledRecipeOutput;
}

export interface FoundryPackLike {
  visible?: boolean;
  collection: string;
  documentName: string;
  locked?: boolean;
  title?: string;
  metadata?: {
    label?: string;
    packageName?: string;
    packageType?: string;
    type?: string;
    flags?: {
      truesight?: { delivery?: string };
      dnd5e?: {
        sourceBook?: string;
        sourceBooks?: Record<string, string>;
        rules?: string;
        [key: string]: unknown;
      };
      [moduleId: string]: unknown;
    };
  };
  getDocument?(id: string): Promise<(SrdSpellLike & { visible?: boolean; toObject?: () => SrdSpellLike }) | null>;
}

export interface FoundryActorLike {
  items?: unknown;
  id: string;
  name: string;
  type?: string;
  isOwner: boolean;
  createEmbeddedDocuments(embeddedName: string, data: Record<string, unknown>[], context?: Record<string, unknown>): Promise<unknown[]>;
}
