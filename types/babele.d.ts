import type { EntityType } from "./fiveetools.d.ts";

export interface BabeleEntryPayload {
  name?: string;
  tokenName?: string;
  description?: string;
  items?: Record<string, { name?: string; description?: string; [k: string]: unknown }>;
  [key: string]: unknown;
}

export interface BabeleCollectionFile {
  label?: string;
  mapping?: Record<string, unknown>;
  folders?: Record<string, string>;
  entries: Record<string, BabeleEntryPayload>;
}

export interface BabeleEmbeddedItemSummary {
  id?: string;
  name: string;
  type?: string;
  subType?: string | null;
}

export interface BabeleSourceDocument {
  id: string;
  name: string;
  docType: string;
  subtype?: string | null;
  featSubType?: string | null;
  itemSubType?: string | null;
  sourceBook?: string | null;
  rulesEdition?: "2014" | "2024" | "unknown";
  spellLevel?: number | null;
  crNumeric?: number | null;
  hasSourceBody?: boolean;
  embeddedItems?: BabeleEmbeddedItemSummary[];
}

export interface BabeleScanPack {
  collection: string;
  packageId: string;
  packageTitle?: string;
  label?: string;
  docType: string;
  fromColdFish?: boolean;
  docs: BabeleSourceDocument[];
}

export interface BabeleGapUnmatchedItem {
  collection: string;
  packageId: string;
  docType: string;
  subtype?: string | null;
  id: string;
  name: string;
  reason: "ambiguous" | "unmatched";
  candidates?: string[];
}

export interface BabelePackGapSummary {
  collection: string;
  packageId: string;
  docType: string;
  fromColdFish: boolean;
  totalDocs: number;
  nativeZh: number;
  alreadyTranslated: number;
  stubsReplaced: number;
  filledFromCurated: number;
  filledFromSnapshot: number;
  filledFromCrossPack: number;
  filledFromReference: number;
  protectedNameOnlyDesc: number;
  ambiguous: number;
  unmatched: number;
  emittedEntries: number;
}

export interface BabeleGapGenerationStats {
  scannedPacks: number;
  scannedDocs: number;
  nativeZh: number;
  alreadyTranslated: number;
  stubsReplaced: number;
  filledFromCurated: number;
  filledFromSnapshotStrict: number;
  filledFromSnapshotName: number;
  filledFromCrossPack: number;
  filledFromReference: number;
  protectedNameOnlyDesc: number;
  ambiguous: number;
  unmatched: number;
  emittedEntries: number;
  generatedFiles: number;
  neutralizedFiles: number;
  totalBytes: number;
}

export interface BabelePackManifest {
  schemaVersion: 1;
  generatedAt: string;
  snapshotId: string | null;
  outputPath: string;
  language: string;
  protectAutomationNames: boolean;
  generatedCollections: string[];
  neutralizedCollections: string[];
  curatedCollections: string[];
  stats: BabeleGapGenerationStats;
}

export interface BabeleGapGenerationResult {
  manifest: BabelePackManifest;
  files: Map<string, string>;
  stats: BabeleGapGenerationStats;
  byPack: BabelePackGapSummary[];
  unmatchedChecklist: BabeleGapUnmatchedItem[];
}

export interface SnapshotTranslationCandidate {
  prop: EntityType;
  key: string;
  bucket: string;
  source: string;
  rulesEdition: "2014" | "2024" | "unknown";
  englishName: string;
  chineseName: string;
  level?: number;
  crNumeric?: number | null;
  qualifier?: string;
}
