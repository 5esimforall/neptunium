// @ts-check

import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { ALL_ENTITY_TYPES, compareCodePoints } from "../module/scripts/domain/identity.mjs";
import { isValidSnapshotId } from "../module/scripts/domain/snapshot-contract.mjs";
import { generateStaticBabeleGapPack } from "./lib/babele/gap-generator.mjs";
import {
  buildSnapshotTranslationIndex,
  buildSourceAliasLookup,
  CONTENT_RULE_DOC_TYPES,
  DEFAULT_SKIP_ASSET_MODULES,
} from "./lib/babele/gap-matcher.mjs";
import { resolveItemArmorKind } from "./lib/babele/name-sanitizer.mjs";

/** @typedef {import('../types/babele.d.ts').BabeleCollectionFile} BabeleCollectionFile */
/** @typedef {import('../types/babele.d.ts').BabeleGapGenerationResult} BabeleGapGenerationResult */
/** @typedef {import('../types/babele.d.ts').BabelePackManifest} BabelePackManifest */
/** @typedef {import('../types/babele.d.ts').BabeleScanPack} BabeleScanPack */
/** @typedef {import('../types/babele.d.ts').BabeleSourceDocument} BabeleSourceDocument */
/** @typedef {import('../types/fiveetools.d.ts').EntityType} EntityType */
/** @typedef {import('../types/fiveetools.d.ts').RulesEdition} RulesEdition */
/** @typedef {import('../types/snapshot.d.ts').GenericEntityIndexEntry} GenericEntityIndexEntry */
/** @typedef {import('../types/snapshot.d.ts').MonsterIndexEntry} MonsterIndexEntry */
/** @typedef {import('../types/snapshot.d.ts').SourceCatalogEntry} SourceCatalogEntry */
/** @typedef {import('../types/snapshot.d.ts').SpellIndexEntry} SpellIndexEntry */

const IGNORED_META_JSON = new Set([
  "labels.json",
  "mapping.json",
  "mappings.json",
  "neptunium-manifest.json",
]);

const BUCKET_RE = /^[0-9a-f]{2}$/i;

const USAGE = `Neptunium Offline Static Babele Gap-Fill Generator

Usage:
  node tools/babele-gap-pack.mjs --packs <file-or-dir> [--out <dir> | --dry-run]
    [--store <snapshot-store-dir>] [--snapshot <snapshot-id>]
    [--existing <dir>] [--curated <dir>] [--reference <dir>]
    [--lang <code=cn>] [--checklist <file.json>]
    [--no-protect-automation] [--no-monster-items] [--json]

Repeatable flags:
  --packs, --existing, --curated, --reference may be specified multiple times.

Minimal exported pack JSON structure (single object, array, or { "packs": [...] }):
  {
    "collection": "dnd5e.spells",
    "packageId": "dnd5e",
    "label": "Spells (SRD)",
    "docType": "Item",
    "docs": [
      { "_id": "...", "name": "Bless", "type": "spell", "system": { "level": 1, "source": { "book": "PHB", "rules": "2014" } } }
    ]
  }
`;

/**
 * Parse CLI arguments for `tools/babele-gap-pack.mjs`.
 * @param {readonly string[]} argv
 * @returns {{
 *   help: boolean,
 *   packs: string[],
 *   out: string | null,
 *   store: string | null,
 *   snapshot: string | null,
 *   existing: string[],
 *   curated: string[],
 *   reference: string[],
 *   lang: string,
 *   checklist: string | null,
 *   protectAutomationNames: boolean,
 *   includeMonsterItems: boolean,
 *   dryRun: boolean,
 *   json: boolean,
 * }}
 */
export function parseCliArgs(argv) {
  /** @type {ReturnType<typeof parseCliArgs>} */
  const opts = {
    help: false,
    packs: [],
    out: null,
    store: null,
    snapshot: null,
    existing: [],
    curated: [],
    reference: [],
    lang: "cn",
    checklist: null,
    protectAutomationNames: true,
    includeMonsterItems: true,
    dryRun: false,
    json: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === "--") continue;
    if (token === "--help" || token === "-h") {
      opts.help = true;
      continue;
    }
    if (!token.startsWith("--")) {
      throw new Error(`Unexpected positional argument "${token}".`);
    }

    const eqIdx = token.indexOf("=");
    const flag = eqIdx === -1 ? token.slice(2) : token.slice(2, eqIdx);
    if (!flag) {
      throw new Error('Invalid empty "--" flag.');
    }

    if (flag === "no-protect-automation") {
      opts.protectAutomationNames = false;
      continue;
    }
    if (flag === "no-monster-items") {
      opts.includeMonsterItems = false;
      continue;
    }
    if (flag === "dry-run") {
      opts.dryRun = true;
      continue;
    }
    if (flag === "json") {
      opts.json = true;
      continue;
    }

    const value = eqIdx === -1 ? argv[++i] : token.slice(eqIdx + 1);
    if (!value || (eqIdx === -1 && value.startsWith("--"))) {
      throw new Error(`Missing value for "--${flag}".`);
    }

    if (flag === "packs") opts.packs.push(value);
    else if (flag === "out") opts.out = value;
    else if (flag === "store") opts.store = value;
    else if (flag === "snapshot") opts.snapshot = value;
    else if (flag === "existing") opts.existing.push(value);
    else if (flag === "curated") opts.curated.push(value);
    else if (flag === "reference") opts.reference.push(value);
    else if (flag === "lang") opts.lang = value.trim() || "cn";
    else if (flag === "checklist") opts.checklist = value;
    else throw new Error(`Unknown flag "--${flag}".`);
  }

  return opts;
}

/**
 * @param {string} targetPath
 * @returns {Promise<import('node:fs').Stats | null>}
 */
async function statOrNull(targetPath) {
  try {
    return await stat(targetPath);
  } catch {
    return null;
  }
}

/**
 * @param {string} filePath
 * @returns {Promise<unknown>}
 */
async function readJsonFile(filePath) {
  const raw = await readFile(filePath, "utf8");
  return JSON.parse(raw.replace(/^\uFEFF/, ""));
}

/**
 * Parse numeric CR safely from index row metadata.
 * @param {unknown} crVal
 * @returns {number | null}
 */
function parseNumericCr(crVal) {
  if (typeof crVal === "number" && Number.isFinite(crVal)) return crVal;
  if (crVal && typeof crVal === "object") {
    const obj = /** @type {{ value?: unknown, cr?: unknown }} */ (crVal);
    return parseNumericCr(obj.value ?? obj.cr);
  }
  if (typeof crVal === "string") {
    const trimmed = crVal.trim();
    if (!trimmed) return null;
    if (trimmed.includes("/")) {
      const [a, b] = trimmed.split("/").map(Number);
      if (Number.isFinite(a) && Number.isFinite(b) && b !== 0) return a / b;
    }
    const n = Number(trimmed);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

/**
 * Resolve `"2014" | "2024" | "unknown"` rules edition from pack metadata or package ID heuristics.
 * @param {{ rules?: unknown } | null | undefined} sysSource
 * @param {string} packageId
 * @returns {RulesEdition}
 */
function inferDocEdition(sysSource, packageId) {
  if (sysSource?.rules === "2024") return "2024";
  if (sysSource?.rules === "2014") return "2014";
  if (packageId.endsWith("2024") || packageId === "dnd-heroes-faerun" || packageId === "dnd-adventures-faerun") {
    return "2024";
  }
  return "unknown";
}

/**
 * Normalize either an already-prepared `BabeleScanPack` or raw Foundry exported compendium document bundle.
 * Returns `null` for unsupported document types or skipped pure-asset modules.
 * @param {unknown} rawPack
 * @returns {BabeleScanPack | null}
 */
export function normalizeExportedPackInput(rawPack) {
  if (!rawPack || typeof rawPack !== "object" || Array.isArray(rawPack)) return null;
  const pack = /** @type {Record<string, unknown>} */ (rawPack);
  const collection = typeof pack.collection === "string" ? pack.collection.trim() : "";
  const docType = typeof pack.docType === "string"
    ? pack.docType.trim()
    : typeof pack.documentName === "string"
      ? pack.documentName.trim()
      : "";
  if (!collection || !docType || !CONTENT_RULE_DOC_TYPES.has(docType)) return null;

  const packageId = typeof pack.packageId === "string" && pack.packageId.trim()
    ? pack.packageId.trim()
    : (collection.split(".")[0] ?? "");
  if (DEFAULT_SKIP_ASSET_MODULES.has(packageId)) return null;

  const rawList = Array.isArray(pack.docs)
    ? pack.docs
    : Array.isArray(pack.documents)
      ? pack.documents
      : Array.isArray(pack.entries)
        ? pack.entries
        : [];

  /** @type {BabeleSourceDocument[]} */
  const docs = [];
  for (const item of rawList) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const rec = /** @type {Record<string, unknown>} */ (item);
    const hasRawSystem = Boolean(rec.system && typeof rec.system === "object");

    if (!hasRawSystem && typeof rec.name === "string" && typeof rec.docType === "string") {
      const normalizedDoc = /** @type {BabeleSourceDocument} */ (item);
      if (!normalizedDoc.name.trim()) continue;
      docs.push({
        ...normalizedDoc,
        id: String(normalizedDoc.id ?? ""),
        name: normalizedDoc.name.trim(),
      });
      continue;
    }

    const flags = rec.flags && typeof rec.flags === "object"
      ? /** @type {{ babele?: { originalName?: unknown } }} */ (rec.flags)
      : undefined;
    const origName = typeof rec.originalName === "string" && rec.originalName.trim()
      ? rec.originalName.trim()
      : typeof flags?.babele?.originalName === "string" && flags.babele.originalName.trim()
        ? flags.babele.originalName.trim()
        : typeof rec.name === "string"
          ? rec.name.trim()
          : "";
    if (!origName) continue;

    const sys = rec.system && typeof rec.system === "object"
      ? /** @type {{
        source?: { book?: unknown, custom?: unknown, rules?: unknown },
        type?: { value?: unknown },
        level?: unknown,
        details?: { cr?: unknown },
        description?: { value?: unknown },
      }} */ (rec.system)
      : {};
    const sysSource = sys.source ?? {};
    const itemSubType = resolveItemArmorKind(rec);
    const featSubType = rec.type === "feat" && typeof sys.type?.value === "string" ? sys.type.value : null;

    const rawEmbedded = Array.isArray(rec.items) ? rec.items : [];
    const embeddedItems = rawEmbedded
      .filter(/** @returns {it is Record<string, unknown>} */ it => Boolean(
        it && typeof it === "object" && typeof (/** @type {Record<string, unknown>} */ (it)).name === "string"
        && String((/** @type {Record<string, unknown>} */ (it)).name).trim(),
      ))
      .map(it => ({
        ...(it._id ? { id: String(it._id) } : {}),
        name: String(it.name).trim(),
        ...(typeof it.type === "string" ? { type: it.type } : {}),
        subType: resolveItemArmorKind(it),
      }));

    docs.push({
      id: String(rec._id ?? rec.id ?? ""),
      name: origName,
      docType,
      subtype: typeof rec.type === "string" ? rec.type : null,
      featSubType,
      itemSubType,
      sourceBook: typeof sysSource.book === "string" && sysSource.book.trim()
        ? sysSource.book.trim()
        : typeof sysSource.custom === "string" && sysSource.custom.trim()
          ? sysSource.custom.trim()
          : null,
      rulesEdition: inferDocEdition(sysSource, packageId),
      spellLevel: typeof sys.level === "number" && Number.isInteger(sys.level) ? sys.level : null,
      crNumeric: parseNumericCr(sys.details?.cr),
      hasSourceBody: typeof sys.description?.value === "string" && sys.description.value.trim().length > 0,
      ...(embeddedItems.length > 0 ? { embeddedItems } : {}),
    });
  }

  return {
    collection,
    packageId,
    label: typeof pack.label === "string" && pack.label.trim() ? pack.label.trim() : collection,
    docType,
    fromColdFish: Boolean(pack.fromColdFish),
    docs,
  };
}

/**
 * Recursively collect `.json` files in deterministic code-point order from a directory.
 * @param {string} dirPath
 * @returns {Promise<string[]>}
 */
async function listJsonFilesRecursive(dirPath) {
  /** @type {string[]} */
  const out = [];
  const entries = (await readdir(dirPath, { withFileTypes: true }))
    .sort((a, b) => compareCodePoints(a.name, b.name));
  for (const entry of entries) {
    const full = join(dirPath, entry.name);
    if (entry.isDirectory()) {
      out.push(...await listJsonFilesRecursive(full));
    } else if (entry.isFile() && entry.name.toLowerCase().endsWith(".json")) {
      out.push(full);
    }
  }
  return out;
}

/**
 * Load and normalize exported compendium packs from file or directory paths.
 * @param {readonly string[]} inputPaths
 * @returns {Promise<BabeleScanPack[]>}
 */
async function loadExportedPacks(inputPaths) {
  /** @type {string[]} */
  const jsonFiles = [];
  for (const rawPath of inputPaths) {
    const absPath = resolve(rawPath);
    const st = await statOrNull(absPath);
    if (!st) {
      throw new Error(`Missing --packs path: ${rawPath}`);
    }
    if (st.isDirectory()) {
      jsonFiles.push(...await listJsonFilesRecursive(absPath));
    } else if (st.isFile()) {
      jsonFiles.push(absPath);
    }
  }

  /** @type {Map<string, BabeleScanPack>} */
  const byCollection = new Map();

  for (const filePath of jsonFiles) {
    const parsed = await readJsonFile(filePath);
    const items = Array.isArray(parsed)
      ? parsed
      : (parsed && typeof parsed === "object" && Array.isArray((/** @type {{ packs?: unknown }} */ (parsed)).packs))
        ? (/** @type {{ packs: unknown[] }} */ (parsed)).packs
        : [parsed];
    for (const item of items) {
      const normalized = normalizeExportedPackInput(item);
      if (normalized && !byCollection.has(normalized.collection)) {
        byCollection.set(normalized.collection, normalized);
      }
    }
  }

  return [...byCollection.values()];
}

/**
 * Narrow unknown parsed JSON into a valid `BabeleCollectionFile`.
 * @param {unknown} parsed
 * @returns {parsed is BabeleCollectionFile}
 */
function isBabeleCollectionFile(parsed) {
  return Boolean(
    parsed
    && typeof parsed === "object"
    && !Array.isArray(parsed)
    && "entries" in parsed
    && parsed.entries
    && typeof parsed.entries === "object"
    && !Array.isArray(parsed.entries),
  );
}

/**
 * Load Babele `<collection>.json` maps from one or more directories (checking `<dir>` and `<dir>/<lang>`).
 * @param {readonly string[]} dirs
 * @param {string} lang
 * @returns {Promise<Map<string, BabeleCollectionFile>>}
 */
async function loadBabeleCollectionsFromDirs(dirs, lang) {
  /** @type {Map<string, BabeleCollectionFile>} */
  const map = new Map();
  /** @type {Set<string>} */
  const scannedDirs = new Set();

  for (const rawDir of dirs) {
    const baseDir = resolve(rawDir);
    const candidates = [baseDir, join(baseDir, lang)];
    for (const candidateDir of candidates) {
      if (scannedDirs.has(candidateDir)) continue;
      const st = await statOrNull(candidateDir);
      if (!st || !st.isDirectory()) continue;
      scannedDirs.add(candidateDir);

      const children = (await readdir(candidateDir, { withFileTypes: true }))
        .sort((a, b) => compareCodePoints(a.name, b.name));
      for (const child of children) {
        if (!child.isFile()) continue;
        const lower = child.name.toLowerCase();
        if (!lower.endsWith(".json") || IGNORED_META_JSON.has(lower)) continue;
        const col = child.name.slice(0, -5);
        const parsed = await readJsonFile(join(candidateDir, child.name)).catch(() => null);
        if (!isBabeleCollectionFile(parsed)) continue;
        const prev = map.get(col);
        map.set(col, {
          ...(parsed.label ?? prev?.label ? { label: parsed.label ?? prev?.label } : {}),
          ...(prev?.mapping || parsed.mapping ? { mapping: { ...(prev?.mapping ?? {}), ...(parsed.mapping ?? {}) } } : {}),
          ...(prev?.folders || parsed.folders ? { folders: { ...(prev?.folders ?? {}), ...(parsed.folders ?? {}) } } : {}),
          entries: { ...(prev?.entries ?? {}), ...(parsed.entries ?? {}) },
        });
      }
    }
  }

  return map;
}

/**
 * Load active snapshot index, source aliases, and on-demand disk shard reader when `--store` is provided.
 * @param {string | null} storeDir
 * @param {string | null} requestedSnapshotId
 */
async function loadSnapshotContext(storeDir, requestedSnapshotId) {
  if (!storeDir) {
    return {
      snapshotId: null,
      snapshotIndex: buildSnapshotTranslationIndex(),
      sourceAliasMap: buildSourceAliasLookup(),
      loadShardRecord: async () => null,
    };
  }

  const absStore = resolve(storeDir);
  let snapshotId = requestedSnapshotId;
  if (!snapshotId) {
    const regPath = join(absStore, "registry.json");
    const regStat = await statOrNull(regPath);
    if (regStat?.isFile()) {
      const reg = /** @type {{ activeSnapshotId?: unknown }} */ (await readJsonFile(regPath));
      if (typeof reg.activeSnapshotId === "string" && reg.activeSnapshotId.trim()) {
        snapshotId = reg.activeSnapshotId.trim();
      }
    }
  }

  if (!snapshotId) {
    throw new Error(`No snapshot ID specified and no activeSnapshotId found in ${join(absStore, "registry.json")}.`);
  }
  if (!isValidSnapshotId(snapshotId)) {
    throw new Error(`Invalid snapshot ID "${snapshotId}".`);
  }

  const snapDir = join(absStore, snapshotId);
  const manifestStat = await statOrNull(join(snapDir, "manifest.json"));
  if (!manifestStat?.isFile()) {
    throw new Error(`Snapshot "${snapshotId}" not found under ${absStore}.`);
  }

  /** @type {SpellIndexEntry[]} */
  let spells = [];
  /** @type {MonsterIndexEntry[]} */
  let monsters = [];
  /** @type {Partial<Record<EntityType, GenericEntityIndexEntry[]>>} */
  const entitiesByType = {};

  for (const prop of ALL_ENTITY_TYPES) {
    const idxPath = join(snapDir, "index", `${prop}.json`);
    const st = await statOrNull(idxPath);
    if (!st?.isFile()) continue;
    const rows = await readJsonFile(idxPath);
    if (!Array.isArray(rows)) continue;
    if (prop === "spell") spells = rows;
    else if (prop === "monster") monsters = rows;
    else entitiesByType[prop] = rows;
  }

  /** @type {SourceCatalogEntry[]} */
  let sourceCatalog = [];
  const sourcesPath = join(snapDir, "index", "sources.json");
  if ((await statOrNull(sourcesPath))?.isFile()) {
    const rawSources = await readJsonFile(sourcesPath);
    if (Array.isArray(rawSources)) sourceCatalog = rawSources;
  }

  /** @type {Map<string, Record<string, any> | null>} */
  const shardBucketCache = new Map();

  /**
   * @param {EntityType} prop
   * @param {string} key
   * @param {string} bucket
   */
  const loadShardRecord = async (prop, key, bucket) => {
    if (!BUCKET_RE.test(bucket)) return null;
    const cacheKey = `${prop}|${bucket}`;
    if (!shardBucketCache.has(cacheKey)) {
      const shardPath = join(snapDir, "shards", prop, `${bucket}.json`);
      const shardStat = await statOrNull(shardPath);
      if (!shardStat?.isFile()) {
        shardBucketCache.set(cacheKey, null);
      } else {
        const parsed = await readJsonFile(shardPath).catch(() => null);
        shardBucketCache.set(
          cacheKey,
          parsed && typeof parsed === "object" && !Array.isArray(parsed)
            ? /** @type {Record<string, any>} */ (parsed)
            : null,
        );
      }
    }
    const bucketObj = shardBucketCache.get(cacheKey);
    return bucketObj ? (bucketObj[key] ?? null) : null;
  };

  return {
    snapshotId,
    snapshotIndex: buildSnapshotTranslationIndex({ spells, monsters, entitiesByType }),
    sourceAliasMap: buildSourceAliasLookup(sourceCatalog),
    loadShardRecord,
  };
}

/**
 * Execute offline Babele static gap-fill generation and optionally write outputs + checklist to disk.
 * @param {{
 *   packs: readonly string[],
 *   out?: string | null,
 *   store?: string | null,
 *   snapshot?: string | null,
 *   existing?: readonly string[],
 *   curated?: readonly string[],
 *   reference?: readonly string[],
 *   lang?: string,
 *   checklist?: string | null,
 *   protectAutomationNames?: boolean,
 *   includeMonsterItems?: boolean,
 *   dryRun?: boolean,
 *   generatedAt?: string,
 * }} options
 * @returns {Promise<{
 *   result: BabeleGapGenerationResult,
 *   writtenFiles: string[],
 *   checklistPath: string | null,
 * }>}
 */
export async function runBabeleGapPack(options) {
  const {
    packs: packPaths,
    out = null,
    store = null,
    snapshot = null,
    existing = [],
    curated = [],
    reference = [],
    lang = "cn",
    checklist = null,
    protectAutomationNames = true,
    includeMonsterItems = true,
    dryRun = false,
    generatedAt,
  } = options;

  if (!packPaths || packPaths.length === 0) {
    throw new Error("At least one --packs <file-or-dir> input is required.");
  }
  if (!dryRun && !out) {
    throw new Error("Missing required --out <dir> output directory (or pass --dry-run).");
  }

  const [
    packs,
    existingBabeleByCollection,
    curatedOverridesByCollection,
    referenceBabeleByCollection,
    snapCtx,
  ] = await Promise.all([
    loadExportedPacks(packPaths),
    loadBabeleCollectionsFromDirs(existing, lang),
    loadBabeleCollectionsFromDirs(curated, lang),
    loadBabeleCollectionsFromDirs(reference, lang),
    loadSnapshotContext(store, snapshot),
  ]);

  /** @type {BabelePackManifest | null} */
  let previousManifest = null;
  if (out) {
    const prevPath = join(resolve(out), "neptunium-manifest.json");
    if ((await statOrNull(prevPath))?.isFile()) {
      const parsed = await readJsonFile(prevPath).catch(() => null);
      if (parsed && typeof parsed === "object" && (/** @type {{ schemaVersion?: unknown }} */ (parsed)).schemaVersion === 1) {
        previousManifest = /** @type {BabelePackManifest} */ (parsed);
      }
    }
  }

  const result = await generateStaticBabeleGapPack({
    packs,
    existingBabeleByCollection,
    curatedOverridesByCollection,
    referenceBabeleByCollection,
    snapshotIndex: snapCtx.snapshotIndex,
    sourceAliasMap: snapCtx.sourceAliasMap,
    loadShardRecord: snapCtx.loadShardRecord,
    previousManifest,
    snapshotId: snapCtx.snapshotId,
    outputPath: out ?? "(dry-run)",
    language: lang,
    ...(generatedAt ? { generatedAt } : {}),
    options: {
      protectAutomationNames,
      includeMonsterItems,
    },
  });

  /** @type {string[]} */
  const writtenFiles = [];
  if (!dryRun && out) {
    const absOut = resolve(out);
    for (const [relPath, content] of result.files.entries()) {
      const targetPath = join(absOut, relPath);
      await mkdir(dirname(targetPath), { recursive: true });
      await writeFile(targetPath, content, "utf8");
      writtenFiles.push(targetPath);
    }
  }

  /** @type {string | null} */
  let checklistPath = null;
  if (!dryRun && checklist) {
    const absChecklist = resolve(checklist);
    await mkdir(dirname(absChecklist), { recursive: true });
    await writeFile(absChecklist, `${JSON.stringify(result.unmatchedChecklist, null, 2)}\n`, "utf8");
    checklistPath = absChecklist;
  }

  return { result, writtenFiles, checklistPath };
}

/**
 * CLI entrypoint for `tools/babele-gap-pack.mjs`.
 * @param {readonly string[]} argv
 * @returns {Promise<number>}
 */
export async function runBabeleGapPackCli(argv) {
  if (!argv.length) {
    console.log(USAGE);
    return 0;
  }
  const opts = parseCliArgs(argv);
  if (opts.help) {
    console.log(USAGE);
    return 0;
  }

  const { result, writtenFiles, checklistPath } = await runBabeleGapPack(opts);
  if (opts.json) {
    console.log(JSON.stringify({
      dryRun: opts.dryRun,
      manifest: result.manifest,
      stats: result.stats,
      byPack: result.byPack,
      writtenFiles,
      checklistPath,
    }, null, 2));
  } else {
    const s = result.stats;
    console.log(
      `${opts.dryRun ? "[DRY-RUN] " : ""}Babele gap-fill: packs=${s.scannedPacks}, docs=${s.scannedDocs}, `
      + `emitted=${s.emittedEntries}, files=${s.generatedFiles}, neutralized=${s.neutralizedFiles}, unmatched=${s.unmatched}`,
    );
    if (writtenFiles.length > 0) {
      console.log(`Written ${writtenFiles.length} file(s) to ${resolve(opts.out ?? ".")}`);
    }
    if (checklistPath) {
      console.log(`Unmatched checklist written to ${checklistPath}`);
    }
  }
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runBabeleGapPackCli(process.argv.slice(2))
    .then(code => {
      process.exitCode = code;
    })
    .catch(err => {
      console.error(err instanceof Error ? err.message : String(err));
      process.exitCode = 1;
    });
}
