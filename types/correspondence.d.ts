import type { BabeleSourceDocument } from "./babele.d.ts";
import type { EntityType, LibraryKind, RulesEdition } from "./fiveetools.d.ts";
import type {
  ExternalAutomationProbeSummary,
  SpellAutomationSource,
  SrdSpellLike,
} from "./foundry-dnd5e.d.ts";
import type { RecipeOrigin } from "./recipes.d.ts";
import type {
  GenericEntityIndexEntry,
  GenericEntityShardRecord,
  MonsterIndexEntry,
  MonsterShardRecord,
  SourceCatalogEntry,
  SpellIndexEntry,
  SpellShardRecord,
} from "./snapshot.d.ts";

export type CorrespondenceTier =
  | "explicit"
  | "strict-identity"
  | "same-edition-reprint"
  | "visual-sibling";

export type CorrespondenceCategoryBucket =
  | "spell"
  | "weapon"
  | "armor"
  | "equipment"
  | "consumable"
  | "tool"
  | "container"
  | "loot"
  | "class"
  | "subclass"
  | "race"
  | "background"
  | "facility"
  | "feat:class"
  | "feat:option"
  | "feat:general"
  | "npc"
  | "vehicle"
  | "object"
  | "table"
  | "journal"
  | "deck"
  | "unknown";

export type SourceAliasLookup = Map<string, Set<string>>;

export type ReadonlySourceAliasLookup = ReadonlyMap<string, ReadonlySet<string>>;

export interface EntryOwnerContext {
  classIdentifier: string | null;
  subclassShortName: string | null;
  level: number | null;
}

export interface EntryInvariants {
  spellLevel: number | null;
  crNumeric: number | null;
  baseItem: string | null;
}

export interface EntryIdentityDescriptorBase {
  prop: EntityType | null;
  candidateEntityTypes: readonly EntityType[];
  key: string | null;
  bucket: string | null;
  uuid: string | null;
  id: string | null;
  packId: string | null;
  srdSourceUuid: string | null;
  docType: string | null;
  subtypeBucket: string;
  categoryBucket: CorrespondenceCategoryBucket;
  hasExplicitSubtype: boolean;
  englishName: string | null;
  englishNameNorm: string;
  cleanFeatureNameNorm: string;
  chineseName: string | null;
  chineseNameNorm: string;
  identifier: string;
  baseItemNorm: string | null;
  isBaseEquipment: boolean;
  source: string | null;
  sourceCodes: Set<string>;
  rulesEdition: RulesEdition;
  library: LibraryKind | "unknown";
  qualifier: string | null;
  ownerContext: EntryOwnerContext;
  invariants: EntryInvariants;
}

export interface SnapshotEntryDescriptor<TRaw = unknown> extends EntryIdentityDescriptorBase {
  kind: "snapshot";
  prop: EntityType;
  raw: TRaw;
}

export interface FoundryEntryDescriptor<TRaw = unknown> extends EntryIdentityDescriptorBase {
  kind: "foundry";
  raw: TRaw;
}

export type EntryIdentityDescriptor = SnapshotEntryDescriptor | FoundryEntryDescriptor;

export interface SnapshotDependencyQuery {
  prop: EntityType;
  name?: string | null;
  englishName?: string | null;
  chineseName?: string | null;
  source?: string | null;
  rulesEdition?: RulesEdition;
  library?: LibraryKind;
  key?: string | null;
  bucket?: string | null;
  qualifier?: string | null;
  subprop?: string | null;
  itemType?: string | null;
  baseItem?: string | null;
  rarity?: string | null;
  className?: string | null;
  classIdentifier?: string | null;
  subclassShortName?: string | null;
  level?: number | null;
  spellLevel?: number | null;
  crNumeric?: number | null;
  srdSourceUuid?: string | null;
  featureType?: readonly string[];
}

export type SnapshotEntryInput =
  | SpellIndexEntry
  | MonsterIndexEntry
  | GenericEntityIndexEntry
  | SpellShardRecord
  | MonsterShardRecord
  | GenericEntityShardRecord
  | SnapshotDependencyQuery;

export type FoundryEntryInput =
  | BabeleSourceDocument
  | SrdSpellLike
  | Record<string, unknown>;

export interface ResolveSourceCodesOptions {
  sourceAliasMap?: ReadonlySourceAliasLookup | null;
  sourceBooks?: Readonly<Record<string, string>> | null;
  allowUnknownDirect?: boolean;
}

export interface DescribeSnapshotOptions {
  sourceAliasMap?: ReadonlySourceAliasLookup | null;
}

export interface DescribeFoundryOptions {
  packId?: string | null;
  collection?: string | null;
  documentName?: string | null;
  docType?: string | null;
  sourceAliasMap?: ReadonlySourceAliasLookup | null;
  sourceBooks?: Readonly<Record<string, string>> | null;
}

export interface FoundryCorrespondenceIndexOptions {
  packId?: string | null;
  documentName?: string | null;
  packPriority?: readonly string[];
  sourceAliasMap?: ReadonlySourceAliasLookup | null;
  sourceBooks?: Readonly<Record<string, string>> | null;
  sourceBooksByPack?:
    | ReadonlyMap<string, Readonly<Record<string, string>>>
    | Readonly<Record<string, Readonly<Record<string, string>>>>
    | null;
}

export interface FoundryCorrespondenceIndex<TRaw = unknown> {
  entries: FoundryEntryDescriptor<TRaw>[];
  byUuid: Map<string, FoundryEntryDescriptor<TRaw>>;
  byNeptuniumKey: Map<string, FoundryEntryDescriptor<TRaw>[]>;
  byPropSourceName: Map<string, FoundryEntryDescriptor<TRaw>[]>;
  byPropName: Map<string, FoundryEntryDescriptor<TRaw>[]>;
  byBaseItem: Map<string, FoundryEntryDescriptor<TRaw>[]>;
  packRank: Map<string, number>;
  totalIndexed: number;
}

export interface SnapshotCorrespondenceIndexInput {
  spells?: readonly SpellIndexEntry[];
  monsters?: readonly MonsterIndexEntry[];
  entitiesByType?: Partial<Record<EntityType, readonly GenericEntityIndexEntry[]>>;
  records?: Iterable<SnapshotEntryInput>;
}

export interface SnapshotCorrespondenceIndexOptions {
  sourceAliasMap?: ReadonlySourceAliasLookup | null;
  requireBilingualCjk?: boolean;
}

export interface SnapshotCorrespondenceIndex {
  entries: SnapshotEntryDescriptor[];
  byKey: Map<string, SnapshotEntryDescriptor>;
  byPropSourceName: Map<string, SnapshotEntryDescriptor[]>;
  byPropName: Map<string, SnapshotEntryDescriptor[]>;
  byBaseItem: Map<string, SnapshotEntryDescriptor[]>;
  totalIndexed: number;
}

export interface CorrespondenceMatchHit<TCandidate> {
  matched: true;
  tier: CorrespondenceTier;
  candidate: TCandidate;
  canReuseMechanics: boolean;
  canReuseVisuals: boolean;
}

export interface CorrespondenceMatchMiss<TCandidate> {
  matched: false;
  reason: "ambiguous" | "unmatched";
  candidates: TCandidate[];
}

export type CorrespondenceMatchResult<TCandidate> =
  | CorrespondenceMatchHit<TCandidate>
  | CorrespondenceMatchMiss<TCandidate>;

export interface MatchSnapshotToFoundryOptions {
  allowVisualSibling?: boolean;
  requireConcreteEdition?: boolean;
  explicitPeerUuids?: ReadonlySet<string> | Iterable<string> | null;
  packPriority?: readonly string[] | null;
  allowMissingCandidateOwner?: boolean;
  sourceAliasMap?: ReadonlySourceAliasLookup | null;
}

export interface MatchFoundryToSnapshotOptions {
  allowVisualSibling?: boolean;
  requireConcreteEdition?: boolean;
  explicitSnapshotKeys?: ReadonlySet<string> | Iterable<string> | null;
  sourceAliasMap?: ReadonlySourceAliasLookup | null;
  sourceBooks?: Readonly<Record<string, string>> | null;
  packId?: string | null;
  documentName?: string | null;
  allowTranslationAgreement?: boolean;
  agreementKeyFn?: ((candidate: SnapshotEntryDescriptor) => string) | null;
}

export interface EmbeddedFeatureObjectLike {
  name?: string | null;
  originalName?: string | null;
  ENG_name?: string | null;
  englishName?: string | null;
  chineseName?: string | null;
  flags?: {
    babele?: {
      originalName?: string | null;
      [key: string]: unknown;
    };
    neptunium?: {
      englishName?: string | null;
      rawEnglishName?: string | null;
      chineseName?: string | null;
      [key: string]: unknown;
    };
    [moduleId: string]: unknown;
  };
  [key: string]: unknown;
}

export type EmbeddedFeatureLike = string | EmbeddedFeatureObjectLike;

export type EntrySourceRole =
  | "official-book"
  | "official-srd"
  | "hot-pack"
  | "external-automation"
  | "cold-vault"
  | "world"
  | "virtual-self"
  | "skip-asset";

export type HotPackSubRole = "publisher-pack" | "community-pack";

export type LocalMechanicsReuseMode = "all" | "official-only" | "off";

export interface PackClassification {
  packId: string;
  packageName: string;
  role: EntrySourceRole;
  subRole?: HotPackSubRole;
  packLabel: string;
  officialEdition: "2014" | "2024" | null;
  priorityRank: number;
}

export interface HotPackSafetyCheckResult {
  eligible: boolean;
  reason: string | null;
}

export interface CorrespondenceMatchCandidate {
  role: "official-book" | "official-srd" | "hot-pack";
  packId: string;
  packLabel: string;
  packageName: string;
  uuid: string;
  id: string;
  tier: CorrespondenceTier;
  canReuseMechanics: boolean;
  canReuseVisuals: boolean;
  rulesEdition: RulesEdition;
  img: string | null;
  descriptor: FoundryEntryDescriptor<SrdSpellLike>;
}

export interface ColdVaultCorrespondenceMatch {
  uuid: string;
  collection: string;
  moduleId: string;
  packLabel: string;
  name: string;
  originalName: string | null;
  img: string | null;
  tier: CorrespondenceTier;
  rulesEdition: RulesEdition;
}

export interface VisualProvenance {
  kind: "explicit" | "official-book" | "official-srd" | "hot-pack" | "cold-vault" | "thumb-map" | "builtin";
  packId?: string | null;
  packLabel?: string | null;
  tier?: CorrespondenceTier | null;
  img: string;
}

export interface CorrespondenceBundle {
  officialMatch: CorrespondenceMatchCandidate | null;
  officialVisualMatch: CorrespondenceMatchCandidate | null;
  hotPackMatch: CorrespondenceMatchCandidate | null;
  hotPackVisualMatch: CorrespondenceMatchCandidate | null;
  coldVaultMatch: ColdVaultCorrespondenceMatch | null;
  existingWorldUuid: string | null;
  explicitPeerUuids: string[];
  externalAutomation: ExternalAutomationProbeSummary | null;
  hotPackRejectedReason?: string | null;
}

export interface DeliverySummary {
  mechanicsSource: SpellAutomationSource;
  mechanicsPackId: string | null;
  mechanicsPackLabel: string | null;
  mechanicsUuid: string | null;
  recipeId: string | null;
  recipeOrigin: RecipeOrigin | null;
  visualSource: VisualProvenance;
  externalAutomation: ExternalAutomationProbeSummary | null;
  coldVaultMatch: ColdVaultCorrespondenceMatch | null;
  existingWorldUuid: string | null;
  hotPackRejectedReason?: string | null;
}

export type { SourceCatalogEntry };
