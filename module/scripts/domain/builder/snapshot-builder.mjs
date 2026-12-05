// @ts-check

import {
  ALL_ENTITY_TYPES,
  GENERIC_ENTITY_TYPES,
  compareCodePoints,
} from "../identity.mjs";
import {
  SNAPSHOT_SCHEMA_VERSION,
  isValidSnapshotId,
  validateSnapshotManifest,
} from "../snapshot-contract.mjs";
import { buildSnapshotSourceCatalog } from "../source-catalog.mjs";
import { compareAuditRows, formatAuditCsv } from "./audit-csv.mjs";
import { buildEntityQualifierLookup, pairGenericEntityDataset } from "./entity-pairing.mjs";
import { sha256Hex } from "./hash-utils.mjs";
import { pairMonsterDataset } from "./monster-pairing.mjs";
import { resolveEntityTypeSet } from "./source-loader.mjs";
import { pairSpellDataset } from "./spell-pairing.mjs";

/** @typedef {import('../../../../types/fiveetools.d.ts').EntityType} EntityType */
/** @typedef {import('../../../../types/fiveetools.d.ts').LibraryKind} LibraryKind */
/** @typedef {import('../../../../types/snapshot.d.ts').BuiltSnapshotArtifacts} BuiltSnapshotArtifacts */
/** @typedef {import('../../../../types/snapshot.d.ts').LoadedChineseDataset} LoadedChineseDataset */
/** @typedef {import('../../../../types/snapshot.d.ts').LoadedEnglishDataset} LoadedEnglishDataset */
/** @typedef {import('../../../../types/snapshot.d.ts').PairingAuditRow} PairingAuditRow */
/** @typedef {import('../../../../types/snapshot.d.ts').SnapshotBuildProgress} SnapshotBuildProgress */
/** @typedef {import('../../../../types/snapshot.d.ts').SnapshotCounts} SnapshotCounts */
/** @typedef {import('../../../../types/snapshot.d.ts').SnapshotManifest} SnapshotManifest */
/** @typedef {import('../../../../types/snapshot.d.ts').SnapshotRegistryEntry} SnapshotRegistryEntry */
/** @typedef {import('../../../../types/snapshot.d.ts').SnapshotStoreRegistry} SnapshotStoreRegistry */
/** @typedef {import('../../../../types/snapshot.d.ts').SnapshotStoreWriter} SnapshotStoreWriter */

const UTF8_ENCODER = new TextEncoder();

/**
 * Yield to the event loop between heavy snapshot stages so browser UI repaints cleanly.
 * @returns {Promise<void>}
 */
function yieldTick() {
  return new Promise(resolve => setTimeout(resolve, 0));
}

/**
 * Measure UTF-8 byte length of a string without Node `Buffer`.
 * @param {string} text
 * @returns {number}
 */
function utf8ByteLength(text) {
  return UTF8_ENCODER.encode(text).byteLength;
}

/**
 * Sum multiple `SnapshotCounts` blocks into one aggregate block.
 * @param {readonly SnapshotCounts[]} list
 * @returns {SnapshotCounts}
 */
function sumCounts(list) {
  /** @type {SnapshotCounts} */
  const total = {
    total: 0,
    bilingual: 0,
    enOnly: 0,
    zhOnly: 0,
    conflicts: 0,
    withSideData: 0,
  };
  for (const item of list) {
    total.total += item.total;
    total.bilingual += item.bilingual;
    total.enOnly += item.enOnly;
    total.zhOnly += item.zhOnly;
    total.conflicts += item.conflicts;
    if (item.skipped) total.skipped = (total.skipped ?? 0) + item.skipped;
    total.withSideData += item.withSideData;
  }
  return total;
}

/**
 * Serialize, hash, and assemble an immutable multi-entity snapshot payload bundle
 * in memory using purely standard ES2023 + Web APIs (usable in both Node and browser Workers).
 * @param {{
 *   snapshotId: string,
 *   createdAt?: string,
 *   entityTypes?: readonly EntityType[] | "all",
 *   shardingMode?: "adaptive" | "fixed256",
 *   chineseData: LoadedChineseDataset,
 *   englishData?: LoadedEnglishDataset | null,
 *   onProgress?: (progress: SnapshotBuildProgress) => void,
 * }} params
 * @returns {Promise<BuiltSnapshotArtifacts>}
 */
export async function buildSnapshotArtifacts({
  snapshotId,
  createdAt = new Date().toISOString(),
  entityTypes = ALL_ENTITY_TYPES,
  shardingMode = "adaptive",
  chineseData,
  englishData = null,
  onProgress,
}) {
  if (!isValidSnapshotId(snapshotId)) {
    throw new Error(`Invalid snapshot ID "${snapshotId}".`);
  }

  const wantTypes = resolveEntityTypeSet(entityTypes);
  if (wantTypes.size === 0) {
    throw new Error("At least one valid entity type is required to build a snapshot.");
  }

  /** @type {LoadedEnglishDataset} */
  const effectiveEnglish = englishData ?? {
    spells: [],
    spellSideData: [],
    monsters: [],
    monsterTemplates: [],
    legendaryGroups: [],
    monsterSideData: [],
    entitiesByType: {},
    books: [],
    warnings: [],
    meta: { kind: "offline-none" },
  };

  const bucketCountParam = shardingMode === "fixed256" ? 256 : "adaptive";
  const combinedBooks = [...effectiveEnglish.books, ...chineseData.books];

  /** @type {EntityType[]} */
  const emittedTypes = [];
  /** @type {Record<string, SnapshotCounts>} */
  const countsByType = {};
  /** @type {Record<string, number>} */
  const shardBucketsByType = {};
  /** @type {Map<string, string>} */
  const files = new Map();
  /** @type {Array<{ source: string, library?: import('../../../../types/fiveetools.d.ts').LibraryKind }>} */
  const allUsedSources = [];
  /** @type {PairingAuditRow[]} */
  const combinedAudit = [];
  let recipeIndexCount = 0;

  const totalStages = wantTypes.size + 2;
  let stageNum = 0;
  const emitProgress = (/** @type {string} */ stage, /** @type {string} */ message) => {
    if (typeof onProgress === "function") {
      onProgress({ stage, current: stageNum, total: totalStages, message });
    }
  };

  /**
   * Store one paired entity dataset's index & shards into `files`.
   * @param {EntityType} prop
   * @param {{
   *   bucketCount?: number,
   *   index: ReadonlyArray<{ source: string, library: LibraryKind, hasRecipe?: boolean }>,
   *   shards: ReadonlyMap<string, object>,
   *   audit: PairingAuditRow[],
   *   counts: SnapshotCounts,
   * }} dataset
   * @param {boolean} [includeIfEmpty]
   */
  function addDatasetFiles(prop, dataset, includeIfEmpty = false) {
    const hasContent = dataset.index.length > 0 || dataset.audit.length > 0;
    if (!includeIfEmpty && !hasContent) return;

    emittedTypes.push(prop);
    countsByType[prop] = dataset.counts;
    shardBucketsByType[prop] = dataset.bucketCount ?? (bucketCountParam === "adaptive" ? 1 : bucketCountParam);

    files.set(`index/${prop}.json`, `${JSON.stringify(dataset.index)}\n`);
    const sortedBuckets = [...dataset.shards.keys()].sort(compareCodePoints);
    for (const bucket of sortedBuckets) {
      files.set(`shards/${prop}/${bucket}.json`, `${JSON.stringify(dataset.shards.get(bucket))}\n`);
    }

    for (const row of dataset.index) {
      allUsedSources.push({ source: row.source, library: row.library });
      if (row.hasRecipe === true) recipeIndexCount += 1;
    }
    for (const row of dataset.audit) {
      combinedAudit.push(row);
    }
  }

  const recipeEntries = chineseData.recipes ?? [];

  if (wantTypes.has("spell")) {
    stageNum += 1;
    emitProgress("pair-entities", "Pairing spells");
    await yieldTick();
    const pairedSpells = pairSpellDataset({
      englishEntries: effectiveEnglish.spells,
      chineseEntries: chineseData.spells,
      sideDataEntries: [
        ...effectiveEnglish.spellSideData,
        ...(chineseData.spellSideData ?? []),
      ],
      recipes: recipeEntries,
      books: combinedBooks,
      bucketCount: bucketCountParam,
    });
    addDatasetFiles("spell", pairedSpells, true);
  }

  if (wantTypes.has("monster")) {
    stageNum += 1;
    emitProgress("pair-entities", "Pairing monsters");
    await yieldTick();
    const pairedMonsters = pairMonsterDataset({
      englishEntries: effectiveEnglish.monsters,
      chineseEntries: chineseData.monsters,
      englishTemplates: [...effectiveEnglish.monsterTemplates],
      chineseTemplates: [...chineseData.monsterTemplates],
      englishLegendaryGroups: [...effectiveEnglish.legendaryGroups],
      chineseLegendaryGroups: [...chineseData.legendaryGroups],
      sideDataEntries: [
        ...effectiveEnglish.monsterSideData,
        ...(chineseData.monsterSideData ?? []),
      ],
      recipes: recipeEntries,
      books: combinedBooks,
      bucketCount: bucketCountParam,
    });
    addDatasetFiles("monster", pairedMonsters, false);
  }

  const qualifierLookup = buildEntityQualifierLookup({
    classes: [
      ...(effectiveEnglish.entitiesByType.class ?? []),
      ...(chineseData.entitiesByType.class ?? []),
    ],
    subclasses: [
      ...(effectiveEnglish.entitiesByType.subclass ?? []),
      ...(chineseData.entitiesByType.subclass ?? []),
    ],
    races: [
      ...(effectiveEnglish.entitiesByType.race ?? []),
      ...(chineseData.entitiesByType.race ?? []),
    ],
    decks: [
      ...(effectiveEnglish.entitiesByType.deck ?? []),
      ...(chineseData.entitiesByType.deck ?? []),
    ],
  });

  for (const prop of GENERIC_ENTITY_TYPES) {
    if (!wantTypes.has(prop)) continue;
    stageNum += 1;
    emitProgress("pair-entities", `Pairing ${prop}`);
    await yieldTick();
    const pairedEntity = pairGenericEntityDataset({
      prop,
      englishEntries: effectiveEnglish.entitiesByType[prop] ?? [],
      chineseEntries: chineseData.entitiesByType[prop] ?? [],
      sideDataEntries: [
        ...(effectiveEnglish.entitySideDataByType?.[prop] ?? []),
        ...(chineseData.entitySideDataByType?.[prop] ?? []),
      ],
      recipes: recipeEntries,
      books: combinedBooks,
      bucketCount: bucketCountParam,
      qualifierLookup,
    });
    addDatasetFiles(prop, pairedEntity, false);
  }

  if (emittedTypes.length === 0) {
    // Fallback for minimal single-entity builds whose source set turned out empty
    const firstRequested = ALL_ENTITY_TYPES.find(t => wantTypes.has(t)) ?? "spell";
    emittedTypes.push(firstRequested);
    countsByType[firstRequested] = {
      total: 0,
      bilingual: 0,
      enOnly: 0,
      zhOnly: 0,
      conflicts: 0,
      withSideData: 0,
    };
    shardBucketsByType[firstRequested] = 1;
    files.set(`index/${firstRequested}.json`, "[]\n");
  }

  stageNum += 1;
  emitProgress("finalize-hash", "Building source catalog & computing contentHash");
  await yieldTick();

  const sourcesCatalog = buildSnapshotSourceCatalog({
    usedSources: allUsedSources,
    englishBooks: effectiveEnglish.books,
    chineseBooks: chineseData.books,
    sourceMetas: chineseData.sourceMetas,
  });
  if (sourcesCatalog.length > 0) {
    files.set("index/sources.json", `${JSON.stringify(sourcesCatalog, null, 2)}\n`);
  }

  const sortedContentPaths = [...files.keys()].sort(compareCodePoints);
  const contentDigests = await Promise.all(
    sortedContentPaths.map(async relPath => ({
      relPath,
      sha256: await sha256Hex(`${relPath}\n${files.get(relPath) ?? ""}`),
    })),
  );
  const contentHash = await sha256Hex(
    contentDigests.map(item => `${item.relPath}:${item.sha256}\n`).join(""),
  );

  combinedAudit.sort(compareAuditRows);
  files.set("audit/skipped.csv", formatAuditCsv(combinedAudit));

  const aggregateCounts = sumCounts(emittedTypes.map(t => countsByType[t]));
  const includeDetails = emittedTypes.length > 1 || emittedTypes[0] !== "spell" || shardingMode === "adaptive";

  /** @type {SnapshotManifest} */
  const manifest = {
    schemaVersion: SNAPSHOT_SCHEMA_VERSION,
    indexFactsVersion: 1,
    id: snapshotId,
    createdAt,
    entityTypes: emittedTypes,
    contentHash,
    sources: {
      english: effectiveEnglish.meta,
      chinese: chineseData.meta,
    },
    counts: aggregateCounts,
    recipeIndexCount,
    ...(includeDetails ? { countsByType } : {}),
    ...(shardingMode === "adaptive" || emittedTypes.some(t => shardBucketsByType[t] !== 256)
      ? { shardBucketsByType }
      : {}),
  };

  const validation = validateSnapshotManifest(manifest);
  if (!validation.ok) {
    throw new Error(`Generated manifest failed validation: ${validation.errors.join("; ")}`);
  }

  files.set("manifest.json", `${JSON.stringify(manifest, null, 2)}\n`);

  let totalBytes = 0;
  for (const content of files.values()) {
    totalBytes += utf8ByteLength(content);
  }

  stageNum = totalStages;
  emitProgress("ready", `Prepared ${files.size} snapshot files`);

  return {
    manifest,
    files,
    audit: combinedAudit,
    totalBytes,
  };
}

/**
 * Write a prebuilt immutable snapshot artifact bundle using any storage backend (`SnapshotStoreWriter`),
 * always writing `manifest.json` last and updating `registry.json` cleanly afterwards.
 * @param {{
 *   writer: SnapshotStoreWriter,
 *   snapshotId: string,
 *   artifacts: BuiltSnapshotArtifacts,
 *   activate?: boolean,
 *   concurrency?: number,
 *   onProgress?: (progress: SnapshotBuildProgress) => void,
 * }} params
 * @returns {Promise<{ manifest: SnapshotManifest, registry: SnapshotStoreRegistry }>}
 */
export async function writeSnapshotWithAdapter({
  writer,
  snapshotId,
  artifacts,
  activate = false,
  concurrency = 1,
  onProgress,
}) {
  if (!isValidSnapshotId(snapshotId)) {
    throw new Error(`Invalid snapshot ID "${snapshotId}".`);
  }
  if (artifacts.manifest.id !== snapshotId) {
    throw new Error(`Artifact manifest id "${artifacts.manifest.id}" does not match snapshotId "${snapshotId}".`);
  }
  if (await writer.snapshotExists(snapshotId)) {
    throw new Error(`Snapshot "${snapshotId}" already exists. Immutable snapshots cannot be overwritten.`);
  }

  const nonManifestPaths = [...artifacts.files.keys()]
    .filter(rel => rel !== "manifest.json")
    .sort(compareCodePoints);
  const hasManifest = artifacts.files.has("manifest.json");
  const totalFiles = nonManifestPaths.length + (hasManifest ? 1 : 0);
  const parsedConc = Number.isFinite(concurrency) ? Math.trunc(concurrency) : 1;
  const workerCount = nonManifestPaths.length > 0
    ? Math.max(1, Math.min(parsedConc || 1, nonManifestPaths.length))
    : 0;

  let cursor = 0;
  let writtenCount = 0;

  async function uploadWorker() {
    while (cursor < nonManifestPaths.length) {
      const index = cursor;
      cursor += 1;
      const relPath = nonManifestPaths[index];
      const content = artifacts.files.get(relPath);
      if (content === undefined) continue;
      await writer.writeFile(snapshotId, relPath, content);
      writtenCount += 1;
      if (typeof onProgress === "function") {
        onProgress({
          stage: "write-files",
          current: writtenCount,
          total: totalFiles,
          message: relPath,
        });
      }
    }
  }

  if (workerCount > 0) {
    await Promise.all(Array.from({ length: workerCount }, () => uploadWorker()));
  }

  if (hasManifest) {
    const manifestContent = artifacts.files.get("manifest.json");
    if (manifestContent !== undefined) {
      await writer.writeFile(snapshotId, "manifest.json", manifestContent);
      writtenCount += 1;
      if (typeof onProgress === "function") {
        onProgress({
          stage: "write-files",
          current: writtenCount,
          total: totalFiles,
          message: "manifest.json",
        });
      }
    }
  }

  if (typeof writer.commitSnapshot === "function") {
    await writer.commitSnapshot(snapshotId);
  }

  const current = await writer.readRegistry();
  const nextEntry = /** @type {SnapshotRegistryEntry} */ ({
    id: artifacts.manifest.id,
    createdAt: artifacts.manifest.createdAt,
    contentHash: artifacts.manifest.contentHash,
    counts: artifacts.manifest.counts,
    ...(artifacts.manifest.countsByType ? { countsByType: artifacts.manifest.countsByType } : {}),
  });

  const existingWithoutSame = (current.snapshots ?? []).filter(entry => entry.id !== nextEntry.id);
  const nextSnapshots = [...existingWithoutSame, nextEntry].sort((a, b) => compareCodePoints(a.id, b.id));
  const nextRegistry = /** @type {SnapshotStoreRegistry} */ ({
    schemaVersion: 1,
    activeSnapshotId: activate ? artifacts.manifest.id : current.activeSnapshotId,
    snapshots: nextSnapshots,
    ...(Array.isArray(current.archivedSnapshotIds)
      ? { archivedSnapshotIds: current.archivedSnapshotIds.filter(id => id !== artifacts.manifest.id) }
      : {}),
  });

  await writer.writeRegistry(nextRegistry);

  return {
    manifest: artifacts.manifest,
    registry: nextRegistry,
  };
}
