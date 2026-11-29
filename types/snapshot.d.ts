import type {
  LibraryKind,
  PairingStatus,
  Raw5etoolsSideDataSpell,
  Raw5etoolsSpell,
  RulesEdition,
  SpellCanonicalIdentity,
} from "./fiveetools.d.ts";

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
  withSideData: number;
}

export interface SnapshotManifest {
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
  level: number;
  school: string;
  ritual: boolean;
  concentration: boolean;
  hasSideData: boolean;
}

export interface SpellShardRecord {
  identity: SpellCanonicalIdentity;
  pairingStatus: PairingStatus;
  english: Raw5etoolsSpell | null;
  chinese: Raw5etoolsSpell | null;
  sideData: Raw5etoolsSideDataSpell | null;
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
}

export interface SnapshotStoreRegistry {
  schemaVersion: 1;
  activeSnapshotId: string | null;
  snapshots: SnapshotRegistryEntry[];
}

export interface ManifestValidationResult {
  ok: boolean;
  errors: string[];
}

export interface PairedSpellDataset {
  index: SpellIndexEntry[];
  shards: Map<string, Record<string, SpellShardRecord>>;
  audit: PairingAuditRow[];
  counts: SnapshotCounts;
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

