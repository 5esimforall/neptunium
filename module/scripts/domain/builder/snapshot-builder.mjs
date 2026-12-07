// @ts-check

import { TIME_UNIT_MAP } from "../conversion-utils.mjs";
import {
  ALL_ENTITY_TYPES,
  GENERIC_ENTITY_TYPES,
  chooseShardBucketCount,
  compareCodePoints,
  normalizeKeyPart,
  resolveRulesEdition,
  shardBucket,
} from "../identity.mjs";
import { pickBestMatchingRecipe } from "../recipes/registry.mjs";
import {
  SNAPSHOT_SCHEMA_VERSION,
  isValidSnapshotId,
  validateSnapshotManifest,
} from "../snapshot-contract.mjs";
import { buildSnapshotSourceCatalog } from "../source-catalog.mjs";
import {
  sourceMaterialFacts,
  sourceMonsterCr,
  sourceMonsterSize,
  sourceSpellLevel,
} from "../source-facts.mjs";
import { collectGenericIndexEvidence } from "../virtual-index-evidence.mjs";
import { sha256Hex } from "./hash-utils.mjs";
import { resolveEntityTypeSet } from "./source-loader.mjs";

/** @typedef {import('../../../../types/fiveetools.d.ts').EntityType} EntityType */
/** @typedef {import('../../../../types/fiveetools.d.ts').GenericEntityType} GenericEntityType */
/** @typedef {import('../../../../types/fiveetools.d.ts').LibraryKind} LibraryKind */
/** @typedef {import('../../../../types/fiveetools.d.ts').PairingStatus} PairingStatus */
/** @typedef {import('../../../../types/fiveetools.d.ts').Raw5etoolsSideDataGeneric} Raw5etoolsSideDataGeneric */
/** @typedef {import('../../../../types/fiveetools.d.ts').Raw5etoolsSideDataMonster} Raw5etoolsSideDataMonster */
/** @typedef {import('../../../../types/fiveetools.d.ts').Raw5etoolsSideDataSpell} Raw5etoolsSideDataSpell */
/** @typedef {import('../../../../types/fiveetools.d.ts').UniCatalogSource} UniCatalogSource */
/** @typedef {import('../../../../types/recipes.d.ts').RuleRecipe} RuleRecipe */
/** @typedef {import('../../../../types/snapshot.d.ts').BuiltSnapshotArtifacts} BuiltSnapshotArtifacts */
/** @typedef {import('../../../../types/snapshot.d.ts').GenericEntityIndexEntry} GenericEntityIndexEntry */
/** @typedef {import('../../../../types/snapshot.d.ts').GenericEntityShardRecord} GenericEntityShardRecord */
/** @typedef {import('../../../../types/snapshot.d.ts').LoadedUniCorpusDataset} LoadedUniCorpusDataset */
/** @typedef {import('../../../../types/snapshot.d.ts').LoadedUniEntityItem} LoadedUniEntityItem */
/** @typedef {import('../../../../types/snapshot.d.ts').MonsterIndexEntry} MonsterIndexEntry */
/** @typedef {import('../../../../types/snapshot.d.ts').MonsterShardRecord} MonsterShardRecord */
/** @typedef {import('../../../../types/snapshot.d.ts').SnapshotBuildProgress} SnapshotBuildProgress */
/** @typedef {import('../../../../types/snapshot.d.ts').SnapshotCounts} SnapshotCounts */
/** @typedef {import('../../../../types/snapshot.d.ts').SnapshotManifest} SnapshotManifest */
/** @typedef {import('../../../../types/snapshot.d.ts').SnapshotRegistryEntry} SnapshotRegistryEntry */
/** @typedef {import('../../../../types/snapshot.d.ts').SnapshotStoreRegistry} SnapshotStoreRegistry */
/** @typedef {import('../../../../types/snapshot.d.ts').SnapshotStoreWriter} SnapshotStoreWriter */
/** @typedef {import('../../../../types/snapshot.d.ts').SpellIndexEntry} SpellIndexEntry */
/** @typedef {import('../../../../types/snapshot.d.ts').SpellShardRecord} SpellShardRecord */

const UTF8_ENCODER = new TextEncoder();

/**
 * Yield to the event loop between snapshot stages so browser UI repaints cleanly.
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
    withSideData: 0,
  };
  for (const item of list) {
    total.total += item.total;
    total.bilingual += item.bilingual;
    total.enOnly += item.enOnly;
    total.zhOnly += item.zhOnly;
    total.withSideData += item.withSideData;
  }
  return total;
}

/**
 * Derive pairing status cleanly from a `UniRecord`.
 * @param {import('../../../../types/fiveetools.d.ts').UniRecord} uni
 * @returns {PairingStatus}
 */
function resolvePairingStatus(uni) {
  const s = uni.meta?.status;
  if (s === "bilingual" || s === "en-only" || s === "zh-only") return s;
  const hasEn = Boolean(uni.text?.en);
  const hasZh = Boolean(uni.text?.zh);
  if (hasEn && hasZh) return "bilingual";
  return hasEn ? "en-only" : "zh-only";
}

/**
 * Resolve clean trimmed English / Chinese names from `uni.text`.
 * @param {import('../../../../types/fiveetools.d.ts').UniRecord} uni
 * @returns {{ englishName: string | null, chineseName: string | null }}
 */
function resolveNames(uni) {
  const en = typeof uni.text?.en?.name === "string" && uni.text.en.name.trim() ? uni.text.en.name.trim() : null;
  const zh = typeof uni.text?.zh?.name === "string" && uni.text.zh.name.trim() ? uni.text.zh.name.trim() : null;
  return { englishName: en, chineseName: zh };
}

/**
 * Finalize a projected entity dataset into sorted lightweight index rows, deterministic shard buckets,
 * and aggregate pairing counts.
 * @template {{ key: string, bucket: string, pairingStatus: PairingStatus, hasSideData?: boolean }} TIndex
 * @template TRecord
 * @param {Array<{ index: TIndex, record: TRecord }>} entries
 * @param {number | "adaptive"} bucketCountParam
 * @returns {{ bucketCount: number, index: TIndex[], shards: Map<string, Record<string, TRecord>>, counts: SnapshotCounts }}
 */
function shardEntries(entries, bucketCountParam) {
  entries.sort((a, b) => compareCodePoints(a.index.key, b.index.key));
  const bucketCount = bucketCountParam === "adaptive"
    ? chooseShardBucketCount(entries.length)
    : bucketCountParam;

  /** @type {TIndex[]} */
  const index = [];
  /** @type {Map<string, Record<string, TRecord>>} */
  const shards = new Map();
  /** @type {SnapshotCounts} */
  const counts = { total: 0, bilingual: 0, enOnly: 0, zhOnly: 0, withSideData: 0 };

  for (const { index: row, record } of entries) {
    const bucket = shardBucket(row.key, bucketCount);
    row.bucket = bucket;
    index.push(row);

    let bucketObj = shards.get(bucket);
    if (!bucketObj) {
      bucketObj = {};
      shards.set(bucket, bucketObj);
    }
    bucketObj[row.key] = record;

    counts.total += 1;
    if (row.pairingStatus === "bilingual") counts.bilingual += 1;
    else if (row.pairingStatus === "en-only") counts.enOnly += 1;
    else counts.zhOnly += 1;
    if (row.hasSideData) counts.withSideData += 1;
  }

  return { bucketCount, index, shards, counts };
}

/**
 * Project `spell` `UniRecord`s into lightweight `SpellIndexEntry` + `SpellShardRecord` shards.
 * @param {readonly LoadedUniEntityItem[]} items
 * @param {ReadonlyMap<string, UniCatalogSource>} sourceMap
 * @param {readonly RuleRecipe[]} recipes
 * @param {number | "adaptive"} bucketCountParam
 * @param {Map<string, Set<string>>} customSchoolsBySource
 */
function projectSpells(items, sourceMap, recipes, bucketCountParam, customSchoolsBySource) {
  const spellRecipes = recipes.filter(r => r?.match?.prop === "spell");
  /** @type {Array<{ index: SpellIndexEntry, record: SpellShardRecord }>} */
  const out = [];

  for (const item of items) {
    const { uni, library } = item;
    const key = uni.id;
    const source = uni.meta.source;
    const sourceEntry = sourceMap.get(normalizeKeyPart(source)) ?? null;
    const rulesEdition = resolveRulesEdition(uni.meta, sourceEntry);
    const pairingStatus = resolvePairingStatus(uni);
    const { englishName, chineseName } = resolveNames(uni);
    const stats = uni.stats ?? {};
    const sideData = /** @type {Raw5etoolsSideDataSpell | null} */ (item.sideData ?? null);
    const recipe = pickBestMatchingRecipe(spellRecipes, {
      prop: "spell",
      source,
      englishName,
      chineseName,
    });

    const rawTime0 = Array.isArray(stats.castingTime) && stats.castingTime[0] && typeof stats.castingTime[0] === "object"
      ? /** @type {Record<string, unknown>} */ (stats.castingTime[0])
      : null;
    const rawUnit = typeof rawTime0?.unit === "string" ? rawTime0.unit.trim().toLowerCase() : "";
    const activationType = TIME_UNIT_MAP[rawUnit];

    /** @type {("vocal" | "somatic" | "material")[] | undefined} */
    let components;
    /** @type {number | undefined} */
    let materialCost;
    /** @type {boolean | undefined} */
    let materialConsumed;
    if (stats.components && typeof stats.components === "object" && !Array.isArray(stats.components)) {
      const comp = /** @type {Record<string, unknown>} */ (stats.components);
      components = [];
      if (comp.vocal) components.push("vocal");
      if (comp.somatic) components.push("somatic");
      if (comp.material) components.push("material");
      ({ materialCost, materialConsumed } = sourceMaterialFacts({
        cost: comp.materialCostCp,
        consume: comp.materialConsumed,
      }));
    }

    const school = typeof stats.school === "string" ? stats.school.trim() : "";
    if (school) {
      const srcNorm = normalizeKeyPart(source);
      let set = customSchoolsBySource.get(srcNorm);
      if (!set) {
        set = new Set();
        customSchoolsBySource.set(srcNorm, set);
      }
      set.add(school);
    }

    /** @type {SpellIndexEntry} */
    const index = {
      key,
      bucket: "",
      source,
      rulesEdition,
      library,
      pairingStatus,
      englishName,
      chineseName,
      level: sourceSpellLevel(stats),
      school,
      ritual: Boolean(stats.ritual),
      concentration: Boolean(stats.concentration),
      hasSideData: sideData !== null,
      ...(activationType ? { activationType } : {}),
      ...(components !== undefined ? { components } : {}),
      ...(materialCost !== undefined ? { materialCost } : {}),
      ...(materialConsumed !== undefined ? { materialConsumed } : {}),
    };

    /** @type {SpellShardRecord} */
    const record = {
      identity: {
        key,
        prop: "spell",
        source,
        rulesEdition,
        englishName,
        chineseName,
        library,
      },
      pairingStatus,
      uni,
      sideData,
      ...(recipe ? { recipe } : {}),
    };

    out.push({ index, record });
  }

  return shardEntries(out, bucketCountParam);
}

/**
 * Project `monster` `UniRecord`s into lightweight `MonsterIndexEntry` + `MonsterShardRecord` shards.
 * @param {readonly LoadedUniEntityItem[]} items
 * @param {ReadonlyMap<string, UniCatalogSource>} sourceMap
 * @param {readonly RuleRecipe[]} recipes
 * @param {number | "adaptive"} bucketCountParam
 */
function projectMonsters(items, sourceMap, recipes, bucketCountParam) {
  const monsterRecipes = recipes.filter(r => r?.match?.prop === "monster");
  /** @type {Array<{ index: MonsterIndexEntry, record: MonsterShardRecord }>} */
  const out = [];

  for (const item of items) {
    const { uni, library } = item;
    const key = uni.id;
    const source = uni.meta.source;
    const sourceEntry = sourceMap.get(normalizeKeyPart(source)) ?? null;
    const rulesEdition = resolveRulesEdition(uni.meta, sourceEntry);
    const pairingStatus = resolvePairingStatus(uni);
    const { englishName, chineseName } = resolveNames(uni);
    const stats = uni.stats ?? {};
    const sideData = /** @type {Raw5etoolsSideDataMonster | null} */ (item.sideData ?? null);
    const recipe = pickBestMatchingRecipe(monsterRecipes, {
      prop: "monster",
      source,
      englishName,
      chineseName,
    });

    const cr = sourceMonsterCr(stats.cr);
    const creatureType = stats.creatureType && typeof stats.creatureType === "object"
      ? normalizeKeyPart(stats.creatureType.primary)
      : normalizeKeyPart(stats.creatureType);
    const size = sourceMonsterSize(stats.sizes);
    const hasSpellcasting = Array.isArray(stats.spellcasting) && stats.spellcasting.length > 0;
    const legendaryActions = typeof stats.legendaryActionsCount === "number" && Number.isInteger(stats.legendaryActionsCount) && stats.legendaryActionsCount > 0
      ? stats.legendaryActionsCount
      : undefined;
    const hasLegendary = Boolean(
      (Array.isArray(uni.text?.en?.legendary) && uni.text.en.legendary.length > 0)
      || (Array.isArray(uni.text?.zh?.legendary) && uni.text.zh.legendary.length > 0)
      || (Array.isArray(uni.text?.en?.mythic) && uni.text.en.mythic.length > 0)
      || (Array.isArray(uni.text?.zh?.mythic) && uni.text.zh.mythic.length > 0)
      || legendaryActions !== undefined,
    );

    /** @type {MonsterIndexEntry} */
    const index = {
      key,
      bucket: "",
      source,
      rulesEdition,
      library,
      pairingStatus,
      englishName,
      chineseName,
      cr: cr.cr,
      crNumeric: cr.crNumeric,
      type: creatureType,
      size,
      hasSpellcasting,
      hasLegendary,
      ...(legendaryActions !== undefined ? { legendaryActions } : {}),
      hasSideData: sideData !== null,
    };

    /** @type {MonsterShardRecord} */
    const record = {
      identity: {
        key,
        prop: "monster",
        source,
        rulesEdition,
        englishName,
        chineseName,
        library,
      },
      pairingStatus,
      uni,
      legendaryGroup: item.legendaryGroup ?? null,
      sideData,
      ...(recipe ? { recipe } : {}),
    };

    out.push({ index, record });
  }

  return shardEntries(out, bucketCountParam);
}

/**
 * Project one generic entity type's `UniRecord`s into lightweight index rows and shards.
 * @param {GenericEntityType} prop
 * @param {readonly LoadedUniEntityItem[]} items
 * @param {ReadonlyMap<string, UniCatalogSource>} sourceMap
 * @param {readonly RuleRecipe[]} recipes
 * @param {number | "adaptive"} bucketCountParam
 */
function projectGenericEntities(prop, items, sourceMap, recipes, bucketCountParam) {
  const propRecipes = recipes.filter(r => r?.match?.prop === prop);
  /** @type {Array<{ index: GenericEntityIndexEntry, record: GenericEntityShardRecord }>} */
  const out = [];

  for (const item of items) {
    const { uni, subprop, library, featureOwner, parentSpeciesId, className, subclassShortName } = item;
    const key = uni.id;
    const source = uni.meta.source;
    const sourceEntry = sourceMap.get(normalizeKeyPart(source)) ?? null;
    const rulesEdition = resolveRulesEdition(uni.meta, sourceEntry);
    const pairingStatus = resolvePairingStatus(uni);
    const { englishName, chineseName } = resolveNames(uni);
    const stats = uni.stats ?? {};
    const sideData = /** @type {Raw5etoolsSideDataGeneric | null} */ (item.sideData ?? null);
    const recipe = pickBestMatchingRecipe(propRecipes, {
      prop,
      source,
      englishName,
      chineseName,
    });

    const rarity = prop === "item" && typeof stats.rarity === "string" && stats.rarity.trim()
      ? stats.rarity.trim()
      : undefined;
    const itemType = prop === "item" && typeof stats.typeCode === "string" && stats.typeCode.trim()
      ? stats.typeCode.trim()
      : undefined;
    const level = (prop === "classFeature" || prop === "subclassFeature")
      && typeof stats.level === "number" && Number.isInteger(stats.level)
      ? stats.level
      : undefined;
    const featureType = prop === "optionalfeature" && Array.isArray(stats.featureType)
      ? stats.featureType.filter(v => typeof v === "string" && v.trim()).map(v => v.trim())
      : undefined;

    /** @type {GenericEntityIndexEntry} */
    const baseIndex = {
      key,
      prop,
      ...(subprop ? { subprop } : {}),
      bucket: "",
      source,
      rulesEdition,
      library,
      pairingStatus,
      englishName,
      chineseName,
      ...(rarity ? { rarity } : {}),
      ...(itemType ? { itemType } : {}),
      ...(level !== undefined ? { level } : {}),
      ...(className ? { className } : {}),
      ...(subclassShortName ? { subclassShortName } : {}),
      ...(featureType && featureType.length > 0 ? { featureType } : {}),
      ...(featureOwner ? { featureOwner } : {}),
      ...(sideData ? { hasSideData: true } : {}),
    };

    const evidence = collectGenericIndexEvidence(baseIndex, uni);
    /** @type {GenericEntityIndexEntry} */
    const index = {
      ...baseIndex,
      ...evidence,
    };

    /** @type {GenericEntityShardRecord} */
    const record = {
      ...(featureOwner ? { featureOwner } : {}),
      ...(parentSpeciesId ? { parentSpeciesId } : {}),
      identity: {
        key,
        prop,
        ...(subprop ? { subprop } : {}),
        source,
        rulesEdition,
        englishName,
        chineseName,
        library,
      },
      ...(subprop ? { subprop } : {}),
      pairingStatus,
      uni,
      ...(sideData ? { sideData } : {}),
      ...(recipe ? { recipe } : {}),
    };

    out.push({ index, record });
  }

  return shardEntries(out, bucketCountParam);
}

/**
 * Project a loaded `5etools-uni` corpus into an immutable v2 snapshot artifact bundle
 * using pure standard ES2023 + Web APIs (usable in both Node and browser environments).
 * @param {{
 *   snapshotId: string,
 *   createdAt?: string,
 *   entityTypes?: readonly EntityType[] | "all",
 *   shardingMode?: "adaptive" | "fixed256",
 *   corpusData: LoadedUniCorpusDataset,
 *   onProgress?: (progress: SnapshotBuildProgress) => void,
 * }} params
 * @returns {Promise<BuiltSnapshotArtifacts>}
 */
export async function buildSnapshotArtifacts({
  snapshotId,
  createdAt = new Date().toISOString(),
  entityTypes = ALL_ENTITY_TYPES,
  shardingMode = "adaptive",
  corpusData,
  onProgress,
}) {
  if (!isValidSnapshotId(snapshotId)) {
    throw new Error(`Invalid snapshot ID "${snapshotId}".`);
  }

  const wantTypes = resolveEntityTypeSet(entityTypes);
  if (wantTypes.size === 0) {
    throw new Error("At least one valid entity type is required to build a snapshot.");
  }

  const bucketCountParam = shardingMode === "fixed256" ? 256 : "adaptive";
  /** @type {Map<string, UniCatalogSource>} */
  const sourceMap = new Map();
  for (const s of corpusData.catalogSources ?? []) {
    const norm = normalizeKeyPart(s?.id);
    if (norm && !sourceMap.has(norm)) sourceMap.set(norm, s);
  }

  /** @type {EntityType[]} */
  const emittedTypes = [];
  /** @type {Record<string, SnapshotCounts>} */
  const countsByType = {};
  /** @type {Record<string, number>} */
  const shardBucketsByType = {};
  /** @type {Map<string, string>} */
  const files = new Map();
  /** @type {Array<{ source: string, library?: LibraryKind }>} */
  const allUsedSources = [];
  /** @type {Map<string, Set<string>>} */
  const customSchoolsBySource = new Map();

  const totalStages = wantTypes.size + 2;
  let stageNum = 0;
  const emitProgress = (/** @type {string} */ stage, /** @type {string} */ message) => {
    if (typeof onProgress === "function") {
      onProgress({ stage, current: stageNum, total: totalStages, message });
    }
  };

  /**
   * Store one projected entity dataset's index & shards into `files`.
   * @param {EntityType} prop
   * @param {{
   *   bucketCount: number,
   *   index: ReadonlyArray<{ source: string, library: LibraryKind }>,
   *   shards: ReadonlyMap<string, object>,
   *   counts: SnapshotCounts,
   * }} dataset
   * @param {boolean} [includeIfEmpty]
   */
  function addDatasetFiles(prop, dataset, includeIfEmpty = false) {
    if (!includeIfEmpty && dataset.index.length === 0) return;

    emittedTypes.push(prop);
    countsByType[prop] = dataset.counts;
    shardBucketsByType[prop] = dataset.bucketCount;

    files.set(`index/${prop}.json`, `${JSON.stringify(dataset.index)}\n`);
    const sortedBuckets = [...dataset.shards.keys()].sort(compareCodePoints);
    for (const bucket of sortedBuckets) {
      files.set(`shards/${prop}/${bucket}.json`, `${JSON.stringify(dataset.shards.get(bucket))}\n`);
    }

    for (const row of dataset.index) {
      allUsedSources.push({ source: row.source, library: row.library });
    }
  }

  const recipes = corpusData.recipes ?? [];

  if (wantTypes.has("spell")) {
    stageNum += 1;
    emitProgress("project-entities", "Projecting spells");
    await yieldTick();
    const spellsDataset = projectSpells(
      corpusData.recordsByType.spell ?? [],
      sourceMap,
      recipes,
      bucketCountParam,
      customSchoolsBySource,
    );
    addDatasetFiles("spell", spellsDataset, true);
  }

  if (wantTypes.has("monster")) {
    stageNum += 1;
    emitProgress("project-entities", "Projecting monsters");
    await yieldTick();
    const monstersDataset = projectMonsters(
      corpusData.recordsByType.monster ?? [],
      sourceMap,
      recipes,
      bucketCountParam,
    );
    addDatasetFiles("monster", monstersDataset, false);
  }

  for (const prop of GENERIC_ENTITY_TYPES) {
    if (!wantTypes.has(prop)) continue;
    stageNum += 1;
    emitProgress("project-entities", `Projecting ${prop}`);
    await yieldTick();
    const genericDataset = projectGenericEntities(
      prop,
      corpusData.recordsByType[prop] ?? [],
      sourceMap,
      recipes,
      bucketCountParam,
    );
    addDatasetFiles(prop, genericDataset, false);
  }

  if (emittedTypes.length === 0) {
    const firstRequested = ALL_ENTITY_TYPES.find(t => wantTypes.has(t)) ?? "spell";
    emittedTypes.push(firstRequested);
    countsByType[firstRequested] = {
      total: 0,
      bilingual: 0,
      enOnly: 0,
      zhOnly: 0,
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
    catalogSources: corpusData.catalogSources,
    vocabularies: corpusData.vocabularies,
    customSchoolsBySource,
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

  const aggregateCounts = sumCounts(emittedTypes.map(t => countsByType[t]));

  /** @type {SnapshotManifest} */
  const manifest = {
    schemaVersion: SNAPSHOT_SCHEMA_VERSION,
    id: snapshotId,
    createdAt,
    entityTypes: emittedTypes,
    contentHash,
    sources: {
      corpus: corpusData.meta,
    },
    counts: aggregateCounts,
    countsByType,
    shardBucketsByType,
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
