import type {
  EntityCanonicalIdentity,
  EntityType,
  GenericEntityType,
  LibraryKind,
  LoadedEntityRecord,
  LoadedMonsterRecord,
  LoadedSpellRecord,
  MonsterCanonicalIdentity,
  PairingStatus,
  Raw5etoolsBookMeta,
  Raw5etoolsLegendaryGroup,
  Raw5etoolsMonster,
  Raw5etoolsMonsterTemplate,
  Raw5etoolsSideDataGeneric,
  Raw5etoolsSideDataMonster,
  Raw5etoolsSideDataSpell,
  Raw5etoolsSourceMeta,
  Raw5etoolsSpell,
  RulesEdition,
  SpellCanonicalIdentity,
} from "./fiveetools.d.ts";
import type { RuleRecipe } from "./recipes.d.ts";

export interface SnapshotSourceInfo {
  kind: string;
  repo?: string | null;
  rev?: string | null;
  archivePath?: string | null;
  archiveSha256?: string | null;
  dirPath?: string | null;
  inputSignature?: string | null;
}

export interface SnapshotCounts {
  total: number;
  bilingual: number;
  enOnly: number;
  zhOnly: number;
  conflicts: number;
  skipped?: number;
  withSideData: number;
}

/** Source files a snapshot build skipped (see `domain/builder/source-warning.mjs`). */
export type SourceWarningCode =
  | "brew-fragment-malformed"
  | "ours-brew-malformed"
  | "side-data-malformed"
  | "recipe-file-malformed"
  | "recipe-invalid";

/** Coded snapshot build warning; `params.path` names the skipped file and `params.error` the parser message. */
export interface SourceWarning {
  readonly code: SourceWarningCode;
  readonly params: Readonly<{ path: string, error: string }>;
}

/** Snapshot health checks run on manifest statistics (see `domain/snapshot-health.mjs`). */
export type SnapshotHealthCode = "missing-english-source" | "pairing-failed";

/** One failed health check and the entity types it applies to, in snapshot entity order. */
export interface SnapshotHealthFinding {
  code: SnapshotHealthCode;
  entityTypes: string[];
}

export interface SnapshotManifest {
  /** Index facts distinguish absent values from playable defaults. */
  indexFactsVersion?: 1;
  schemaVersion: 1;
  id: string;
  createdAt: string;
  entityTypes: string[];
  contentHash: string;
  sources: {
    english: SnapshotSourceInfo;
    chinese: SnapshotSourceInfo;
  };
  counts: SnapshotCounts;
  countsByType?: Record<string, SnapshotCounts>;
  shardBucketsByType?: Record<string, number>;
  /** Accepted on immutable older v1 snapshots; not emitted by new builds. */
  recipeIndexCount?: number;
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
  /** Legacy indexes encoded a missing level as 0 with this marker. */
  levelUnknown?: true;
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
  english: Raw5etoolsSpell | null;
  chinese: Raw5etoolsSpell | null;
  sideData: Raw5etoolsSideDataSpell | null;
  recipe?: RuleRecipe | null;
  auditNotes: string[];
}

export interface PairingAuditRow {
  library: LibraryKind | "english";
  source: string;
  prop: string;
  chineseName: string;
  englishName: string;
  status: PairingStatus | "conflict" | "skipped";
  reason: string;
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

export interface PairedSpellDataset {
  bucketCount?: number;
  index: SpellIndexEntry[];
  shards: Map<string, Record<string, SpellShardRecord>>;
  audit: PairingAuditRow[];
  counts: SnapshotCounts;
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
  english: Raw5etoolsMonster | null;
  chinese: Raw5etoolsMonster | null;
  legendaryGroup: {
    english: Raw5etoolsLegendaryGroup | null;
    chinese: Raw5etoolsLegendaryGroup | null;
  } | null;
  sideData: Raw5etoolsSideDataMonster | null;
  recipe?: RuleRecipe | null;
  auditNotes: string[];
}

export interface PairedMonsterDataset {
  bucketCount?: number;
  index: MonsterIndexEntry[];
  shards: Map<string, Record<string, MonsterShardRecord>>;
  audit: PairingAuditRow[];
  counts: SnapshotCounts;
}

/** Compact native identity facts extracted before dropping the structural 5etools record. */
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
  /** Absent on older snapshots. An unresolved parent in a new index is not a short-name alias. */
  featureOwner?: { className: string | null; subclassName?: string | null };
  itemIdentity?: PhysicalItemIndexIdentity;
  featCategory?: string;
  /** Null for a known but unrepresentable gate; absence is not a synthetic prerequisite. */
  featurePrerequisite?: FeatureIndexPrerequisite | null;
  speciesType?: { value: string; subtype: string };
  hasSideData?: boolean;
}

export interface GenericEntityShardRecord {
  featureOwner?: GenericEntityIndexEntry["featureOwner"];
  identity: EntityCanonicalIdentity;
  subprop?: string | null;
  pairingStatus: PairingStatus;
  english: Record<string, unknown> | null;
  chinese: Record<string, unknown> | null;
  sideData?: Raw5etoolsSideDataGeneric | null;
  recipe?: RuleRecipe | null;
  auditNotes: string[];
}

export interface PairedGenericEntityDataset {
  prop: GenericEntityType;
  bucketCount: number;
  index: GenericEntityIndexEntry[];
  shards: Map<string, Record<string, GenericEntityShardRecord>>;
  audit: PairingAuditRow[];
  counts: SnapshotCounts;
}

export interface ZipByteSource {
  size: number;
  readRange(offset: number, length: number): Promise<Uint8Array>;
  close(): Promise<void>;
}

export interface ZipArchiveReader {
  listEntries(): string[];
  has(name: string): boolean;
  readBytes(name: string): Promise<Uint8Array>;
  readText(name: string): Promise<string>;
  readJson(name: string): Promise<any>;
  close(): Promise<void>;
}

export interface VirtualSourceFS {
  label: string;
  hasFile(relPath: string): Promise<boolean>;
  readText(relPath: string): Promise<string>;
  readBytes(relPath: string): Promise<Uint8Array>;
  openZip?(relPath: string): Promise<ZipArchiveReader>;
  listJsonFiles(relDir: string): Promise<string[]>;
}

export interface SnapshotBuildProgress {
  stage: string;
  current: number;
  total: number;
  message?: string;
}

export interface LoadedChineseDataset {
  spells: LoadedSpellRecord[];
  spellSideData?: Raw5etoolsSideDataSpell[];
  monsters: LoadedMonsterRecord[];
  monsterTemplates: Raw5etoolsMonsterTemplate[];
  legendaryGroups: Raw5etoolsLegendaryGroup[];
  monsterSideData?: Raw5etoolsSideDataMonster[];
  entitiesByType: Partial<Record<GenericEntityType, LoadedEntityRecord[]>>;
  entitySideDataByType?: Partial<Record<GenericEntityType, Array<{ raw: Raw5etoolsSideDataGeneric; subprop?: string | null }>>>;
  recipes?: RuleRecipe[];
  books: Raw5etoolsBookMeta[];
  sourceMetas: SourceMetaRecord[];
  warnings: SourceWarning[];
  meta: SnapshotSourceInfo;
}

export interface LoadedEnglishDataset {
  spells: LoadedSpellRecord[];
  spellSideData: Raw5etoolsSideDataSpell[];
  monsters: LoadedMonsterRecord[];
  monsterTemplates: Raw5etoolsMonsterTemplate[];
  legendaryGroups: Raw5etoolsLegendaryGroup[];
  monsterSideData: Raw5etoolsSideDataMonster[];
  entitiesByType: Partial<Record<GenericEntityType, LoadedEntityRecord[]>>;
  entitySideDataByType?: Partial<Record<GenericEntityType, Array<{ raw: Raw5etoolsSideDataGeneric; subprop?: string | null }>>>;
  recipes?: RuleRecipe[];
  books: Raw5etoolsBookMeta[];
  warnings: SourceWarning[];
  meta: SnapshotSourceInfo;
}

export interface BuiltSnapshotArtifacts {
  manifest: SnapshotManifest;
  files: Map<string, string>;
  audit: PairingAuditRow[];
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

/** A `_meta.sources` entry collected from a source file, with the spell schools that file declares. */
export interface SourceMetaRecord {
  sourceMeta: Raw5etoolsSourceMeta;
  library: LibraryKind;
  spellSchools?: BrewSpellSchools;
}

/** A spell school a homebrew declares in its `_meta.spellSchools`, keyed by school code. */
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
  /** Spell schools the source's brew file declares; its spells name them by code. */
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
  auditCount: number;
  auditByStatus: Record<string, number>;
  auditByReason: Record<string, number>;
  sampleAudit: PairingAuditRow[];
}

export type SnapshotEntityType = EntityType;

