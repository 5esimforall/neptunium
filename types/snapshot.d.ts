import type {
  EntityCanonicalIdentity,
  EntityType,
  GenericEntityType,
  LibraryKind,
  MonsterCanonicalIdentity,
  PairingStatus,
  Raw5etoolsSideDataGeneric,
  Raw5etoolsSideDataMonster,
  Raw5etoolsSideDataSpell,
  RulesEdition,
  SpellCanonicalIdentity,
  UniCatalogSource,
  UniRecord,
  UniSourceAliasEntry,
  UniVocabularies,
} from "./fiveetools.d.ts";
import type { RuleRecipe } from "./recipes.d.ts";

export interface SnapshotCorpusSourceInfo {
  kind: "5etools-uni";
  dirPath?: string | null;
  inputSignature?: string | null;
  corpusTotals?: Record<string, unknown> | null;
}

export interface SnapshotCounts {
  total: number;
  bilingual: number;
  enOnly: number;
  zhOnly: number;
  withSideData: number;
}

/** Source files a snapshot build skipped (see `domain/builder/source-warning.mjs`). */
export type SourceWarningCode =
  | "corpus-file-malformed"
  | "foundry-integration-malformed"
  | "recipe-file-malformed"
  | "recipe-invalid";

/** Coded snapshot build warning; `params.path` names the skipped file and `params.error` the parser message. */
export interface SourceWarning {
  readonly code: SourceWarningCode;
  readonly params: Readonly<{ path: string; error: string }>;
}

/** Snapshot health checks run on manifest statistics (see `domain/snapshot-health.mjs`). */
export type SnapshotHealthCode = "empty-snapshot";

/** One failed health check and the entity types it applies to, in snapshot entity order. */
export interface SnapshotHealthFinding {
  code: SnapshotHealthCode;
  entityTypes: string[];
}

export interface SnapshotManifest {
  schemaVersion: 2;
  id: string;
  createdAt: string;
  entityTypes: string[];
  contentHash: string;
  sources: {
    corpus: SnapshotCorpusSourceInfo;
  };
  counts: SnapshotCounts;
  countsByType?: Record<string, SnapshotCounts>;
  shardBucketsByType?: Record<string, number>;
}

export interface SpellIndexEntry {
  key: string;
  bucket: string;
  source: string;
  rulesEdition: RulesEdition;
  library: LibraryKind;
  pairingStatus: PairingStatus;
  englishName: string | null;
  chineseName: string | null;
  level?: number | null;
  school: string;
  ritual: boolean;
  concentration: boolean;
  hasSideData: boolean;
  activationType?: string;
  components?: ("vocal" | "somatic" | "material")[];
  materialCost?: number;
  materialConsumed?: boolean;
}

export interface SpellShardRecord {
  identity: SpellCanonicalIdentity;
  pairingStatus: PairingStatus;
  uni: UniRecord;
  sideData: Raw5etoolsSideDataSpell | null;
  recipe?: RuleRecipe | null;
}

export interface SnapshotRegistryEntry {
  id: string;
  createdAt: string;
  contentHash: string;
  counts: SnapshotCounts;
  countsByType?: Record<string, SnapshotCounts>;
  archived?: boolean;
}

export interface SnapshotStoreRegistry {
  schemaVersion: 1;
  activeSnapshotId: string | null;
  snapshots: SnapshotRegistryEntry[];
  archivedSnapshotIds?: string[];
}

export interface ManifestValidationResult {
  ok: boolean;
  errors: string[];
}

export interface MonsterIndexEntry {
  key: string;
  bucket: string;
  source: string;
  rulesEdition: RulesEdition;
  library: LibraryKind;
  pairingStatus: PairingStatus;
  englishName: string | null;
  chineseName: string | null;
  cr: string;
  crNumeric: number | null;
  type: string;
  size: string;
  hasSpellcasting: boolean;
  hasLegendary: boolean;
  legendaryActions?: number;
  hasSideData: boolean;
}

export interface MonsterShardRecord {
  identity: MonsterCanonicalIdentity;
  pairingStatus: PairingStatus;
  uni: UniRecord;
  legendaryGroup: UniRecord | null;
  sideData: Raw5etoolsSideDataMonster | null;
  recipe?: RuleRecipe | null;
}

/** Compact native identity facts extracted before dropping the full record. */
export interface PhysicalItemIndexIdentity {
  type: "weapon" | "equipment" | "consumable" | "container" | "tool" | "loot";
  classification?: { value: string; subtype?: string; baseItem?: string };
  magicalBonus?: number;
}

export interface FeatureIndexPrerequisite {
  level?: number;
  items?: string[];
  classIdentifier?: string;
  requirements?: string;
}

export interface GenericEntityIndexEntry {
  key: string;
  prop: GenericEntityType;
  subprop?: string;
  bucket: string;
  source: string;
  rulesEdition: RulesEdition;
  library: LibraryKind;
  pairingStatus: PairingStatus;
  englishName: string | null;
  chineseName: string | null;
  qualifier?: string;
  rarity?: string;
  itemType?: string;
  level?: number;
  className?: string;
  subclassShortName?: string;
  featureType?: string[];
  featureOwner?: { className: string | null; subclassName?: string | null };
  itemIdentity?: PhysicalItemIndexIdentity;
  featCategory?: string;
  featurePrerequisite?: FeatureIndexPrerequisite | null;
  speciesType?: { value: string; subtype: string };
  hasSideData?: boolean;
}

export interface GenericEntityShardRecord {
  featureOwner?: GenericEntityIndexEntry["featureOwner"];
  parentSpeciesId?: string | null;
  identity: EntityCanonicalIdentity;
  subprop?: string | null;
  pairingStatus: PairingStatus;
  uni: UniRecord;
  sideData?: Raw5etoolsSideDataGeneric | null;
  recipe?: RuleRecipe | null;
}

export interface VirtualSourceFS {
  label: string;
  hasFile(relPath: string): Promise<boolean>;
  readText(relPath: string): Promise<string>;
  readBytes(relPath: string): Promise<Uint8Array>;
  listJsonFiles(relDir: string): Promise<string[]>;
}

export interface SnapshotBuildProgress {
  stage: string;
  current: number;
  total: number;
  message?: string;
}

export interface LoadedUniEntityItem {
  uni: UniRecord;
  prop: EntityType;
  subprop: string | null;
  library: LibraryKind;
  sideData: Record<string, unknown> | null;
  legendaryGroup?: UniRecord | null;
  featureOwner?: { className: string | null; subclassName?: string | null };
  parentSpeciesId?: string | null;
  className?: string;
  subclassShortName?: string;
}

export interface LoadedUniCorpusDataset {
  recordsByType: Partial<Record<EntityType, LoadedUniEntityItem[]>>;
  catalogSources: UniCatalogSource[];
  sourceAliases: UniSourceAliasEntry[];
  vocabularies: UniVocabularies;
  recipes: RuleRecipe[];
  warnings: SourceWarning[];
  meta: SnapshotCorpusSourceInfo;
}

export interface BuiltSnapshotArtifacts {
  manifest: SnapshotManifest;
  files: Map<string, string>;
  totalBytes: number;
}

export interface SnapshotStoreWriter {
  snapshotExists(snapshotId: string): Promise<boolean>;
  readRegistry(): Promise<SnapshotStoreRegistry>;
  writeFile(snapshotId: string, relPath: string, content: string): Promise<void>;
  writeRegistry(registry: SnapshotStoreRegistry): Promise<void>;
  commitSnapshot?(snapshotId: string): Promise<void>;
}

export interface SnapshotListItem {
  id: string;
  active: boolean;
  manifest: SnapshotManifest;
}

export interface SnapshotListResult {
  storeDir: string;
  activeSnapshotId: string | null;
  snapshots: SnapshotListItem[];
  warnings: string[];
}

/** A custom spell school declared by corpus vocabularies/brews, keyed by school code/id. */
export interface BrewSpellSchool {
  full: string;
  short: string | null;
}

export type BrewSpellSchools = Readonly<Record<string, BrewSpellSchool>>;

export interface SourceCatalogEntry {
  source: string;
  abbreviation: string;
  chineseName: string | null;
  englishName: string | null;
  library?: LibraryKind;
  spellSchools?: BrewSpellSchools;
}

export interface ResolvedSourceDisplay {
  source: string;
  abbreviation: string;
  chineseName: string | null;
  englishName: string | null;
  fullName: string;
  tooltip: string;
  known: boolean;
}

export interface SnapshotInspectResult {
  storeDir: string;
  id: string;
  active: boolean;
  manifest: SnapshotManifest;
  shardCount: number;
}

export type SnapshotEntityType = EntityType;
