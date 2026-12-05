import type { CompositionProvenance, DimensionSource, VisualSource } from "./compose.d.ts";
import type { EntityType, LibraryKind, RulesEdition } from "./fiveetools.d.ts";
import type {
  ExternalAutomationProbeSummary,
  SpellAutomationSource,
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
  | "strict-identity"
  | "same-edition-reprint"
  | "cross-source";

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
}

/** A normalized 5etools dependency or offline Babele source row, not a world document. */
export interface SnapshotReference {
  candidateEntityTypes: readonly EntityType[];
  categoryBucket: CorrespondenceCategoryBucket;
  hasExplicitSubtype: boolean;
  englishNameNorm: string;
  sourceCodes: Set<string>;
  rulesEdition: RulesEdition;
  ownerContext: EntryOwnerContext;
  invariants: EntryInvariants;
}

export interface SnapshotEntryDescriptor<TRaw = unknown> extends SnapshotReference {
  prop: EntityType;
  key: string | null;
  bucket: string | null;
  englishName: string | null;
  chineseName: string | null;
  chineseNameNorm: string;
  source: string | null;
  library: LibraryKind | "unknown";
  qualifier: string | null;
  raw: TRaw;
}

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
  className?: string | null;
  classIdentifier?: string | null;
  subclassShortName?: string | null;
  level?: number | null;
  spellLevel?: number | null;
  crNumeric?: number | null;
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

export interface ResolveSourceCodesOptions {
  sourceAliasMap?: ReadonlySourceAliasLookup | null;
  sourceBooks?: Readonly<Record<string, string>> | null;
  allowUnknownDirect?: boolean;
}

export interface DescribeSnapshotOptions {
  sourceAliasMap?: ReadonlySourceAliasLookup | null;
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
  byPropSourceName: Map<string, SnapshotEntryDescriptor[]>;
  byPropName: Map<string, SnapshotEntryDescriptor[]>;
  totalIndexed: number;
}

export interface CorrespondenceMatchHit<TCandidate> {
  matched: true;
  tier: CorrespondenceTier;
  candidate: TCandidate;
}

export interface CorrespondenceMatchMiss<TCandidate> {
  matched: false;
  reason: "ambiguous" | "unmatched";
  candidates: TCandidate[];
}

export type CorrespondenceMatchResult<TCandidate> =
  | CorrespondenceMatchHit<TCandidate>
  | CorrespondenceMatchMiss<TCandidate>;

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
}

export interface HotPackSafetyCheckResult {
  eligible: boolean;
  reason: string | null;
}

/** Read-only subset of Truesight API v1. A scoped read expands groups, not peer entry DTOs. */
export interface TruesightCatalogReader {
  getStatus(): { status: string };
  read(uuids: readonly string[]): {
    status: string;
    entries: ReadonlyMap<string, { key: string | null; status: string }>;
    groups: ReadonlyMap<string, { members: readonly string[] }>;
  };
  getMember(uuid: string): { key: string | null; status: string; rules?: RulesEdition | null } | undefined;
}

export interface DeliverySummary {
  mechanicsSource: SpellAutomationSource;
  visualSources: DimensionSource<VisualSource>[];
  appliedExternalSource?: string;
  externalHandoverStatus: CompositionProvenance["externalHandover"]["status"];
  mechanicsPackId: string | null;
  mechanicsPackLabel: string | null;
  mechanicsUuid: string | null;
  recipeId: string | null;
  recipeOrigin: RecipeOrigin | null;
  externalAutomation: ExternalAutomationProbeSummary | null;
  existingWorldUuid: string | null;
  rejectedReason: string | null;
}

export type { SourceCatalogEntry };
