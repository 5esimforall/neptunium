// @ts-check

import { generateStaticBabeleGapPack } from "../domain/babele/gap-generator.mjs";
import {
  buildSnapshotTranslationIndex,
  buildSourceAliasLookup,
  CONTENT_RULE_DOC_TYPES,
  DEFAULT_SKIP_ASSET_MODULES,
} from "../domain/babele/gap-matcher.mjs";
import { resolveItemArmorKind } from "../domain/babele/name-sanitizer.mjs";
import { ALL_ENTITY_TYPES } from "../domain/identity.mjs";
import { normalizeStoreBasePath } from "../domain/spell-index.mjs";
import { createFoundryDataUploader } from "./foundry-file-store.mjs";

/** @typedef {import('../../../types/babele.d.ts').BabeleCollectionFile} BabeleCollectionFile */
/** @typedef {import('../../../types/babele.d.ts').BabeleFacadeLike} BabeleFacadeLike */
/** @typedef {import('../../../types/babele.d.ts').BabeleGapGenerationResult} BabeleGapGenerationResult */
/** @typedef {import('../../../types/babele.d.ts').BabelePackDeployResult} BabelePackDeployResult */
/** @typedef {import('../../../types/babele.d.ts').BabelePackManager} BabelePackManager */
/** @typedef {import('../../../types/babele.d.ts').BabelePackManifest} BabelePackManifest */
/** @typedef {import('../../../types/babele.d.ts').BabelePackRunOptions} BabelePackRunOptions */
/** @typedef {import('../../../types/babele.d.ts').BabeleScanPack} BabeleScanPack */
/** @typedef {import('../../../types/babele.d.ts').BabeleSeedDiscovery} BabeleSeedDiscovery */
/** @typedef {import('../../../types/babele.d.ts').BabeleSourceDocument} BabeleSourceDocument */
/** @typedef {import('../../../types/fiveetools.d.ts').EntityType} EntityType */
/** @typedef {import('../../../types/fiveetools.d.ts').RulesEdition} RulesEdition */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').BrowserFileLike} BrowserFileLike */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').FoundryFilePickerLike} FoundryFilePickerLike */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').FoundryPackLike} FoundryPackLike */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SnapshotClient} SnapshotClient */
/** @typedef {import('../../../types/snapshot.d.ts').GenericEntityIndexEntry} GenericEntityIndexEntry */
/** @typedef {import('../../../types/snapshot.d.ts').MonsterIndexEntry} MonsterIndexEntry */
/** @typedef {import('../../../types/snapshot.d.ts').SnapshotBuildProgress} SnapshotBuildProgress */
/** @typedef {import('../../../types/snapshot.d.ts').SpellIndexEntry} SpellIndexEntry */

export const DEFAULT_BABELE_OUTPUT_PATH = "translations/neptunium-babele";
const FIX_512_DIR = "modules/512-zh-fix/translation/cn";
const LIBRARY_ZH_DIR = "translations/library-zh/cn";
const IGNORED_META_JSON = new Set(["labels.json", "mapping.json", "mappings.json", "neptunium-manifest.json"]);

/**
 * Run async tasks with bounded worker concurrency.
 * @template T, R
 * @param {readonly T[]} items
 * @param {number} concurrency
 * @param {(item: T) => Promise<R>} worker
 * @returns {Promise<R[]>}
 */
async function mapWithConcurrency(items, concurrency, worker) {
  const results = new Array(items.length);
  let cursor = 0;

  async function runWorker() {
    while (cursor < items.length) {
      const idx = cursor;
      cursor += 1;
      results[idx] = await worker(items[idx]);
    }
  }

  const count = Math.max(1, Math.min(concurrency, items.length));
  await Promise.all(Array.from({ length: count }, () => runWorker()));
  return results;
}

/**
 * Iterate values of a Foundry collection or iterable safely.
 * @template T
 * @param {unknown} collection
 * @returns {T[]}
 */
function collectionValues(collection) {
  if (!collection || typeof collection !== "object") return [];
  const obj = /** @type {{ values?: () => Iterable<T>, contents?: T[], [Symbol.iterator]?: () => Iterator<T> }} */ (collection);
  if (typeof obj.values === "function") return [...obj.values()];
  if (Array.isArray(obj.contents)) return obj.contents;
  if (typeof obj[Symbol.iterator] === "function") return [.../** @type {Iterable<T>} */ (collection)];
  return [];
}

/**
 * Resolve Foundry Data URL cleanly.
 * @param {string} relPath
 * @returns {string}
 */
function resolveDataUrl(relPath) {
  const cleaned = relPath.replace(/^\/+/, "");
  if (typeof foundry !== "undefined" && typeof foundry?.utils?.getRoute === "function") {
    return foundry.utils.getRoute(cleaned);
  }
  return `/${cleaned}`;
}

/**
 * Normalize relative path or URL into `data`-root relative path.
 * @param {string} raw
 * @returns {string}
 */
function normalizeRelDataPath(raw) {
  let cleaned = String(raw ?? "").replace(/\\/g, "/");
  try {
    cleaned = decodeURIComponent(cleaned);
  } catch {
    // preserve raw if percent sequence invalid
  }
  return cleaned.replace(/^\/+/, "").replace(/\/+/g, "/");
}

/**
 * Parse collection ID from a Babele JSON path while filtering out metadata JSONs.
 * @param {string} relPath
 * @returns {string | null}
 */
function collectionFromJsonPath(relPath) {
  const baseName = relPath.split("/").pop() || "";
  if (!baseName.toLowerCase().endsWith(".json") || IGNORED_META_JSON.has(baseName.toLowerCase())) {
    return null;
  }
  return baseName.slice(0, -5);
}

/**
 * Parse numeric CR safely from index row metadata.
 * @param {unknown} crVal
 * @returns {number | null}
 */
function parseNumericCr(crVal) {
  if (typeof crVal === "number" && Number.isFinite(crVal)) return crVal;
  if (crVal && typeof crVal === "object") {
    return parseNumericCr(/** @type {{ value?: unknown, cr?: unknown }} */ (crVal).value ?? /** @type {{ cr?: unknown }} */ (crVal).cr);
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
 * Merge two Babele collection payloads cleanly (newer `next` entries override older `prev` entries).
 * @param {BabeleCollectionFile | null | undefined} prev
 * @param {BabeleCollectionFile} next
 * @returns {BabeleCollectionFile}
 */
function mergeBabeleCollectionFile(prev, next) {
  const label = next.label ?? prev?.label;
  return {
    ...(label ? { label } : {}),
    ...(prev?.mapping || next.mapping ? { mapping: { ...(prev?.mapping ?? {}), ...(next.mapping ?? {}) } } : {}),
    ...(prev?.folders || next.folders ? { folders: { ...(prev?.folders ?? {}), ...(next.folders ?? {}) } } : {}),
    entries: { ...(prev?.entries ?? {}), ...(next.entries ?? {}) },
  };
}

/**
 * Resolve `"2014" | "2024" | "unknown"` rules edition from pack index metadata or package ID heuristics.
 * @param {Record<string, any>} sysSource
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
 * Create the in-Foundry Babele Gap-Fill Pack Manager for inspecting coverage, absorbing `512-zh-fix`,
 * generating zero-overwrite gap-fill JSONs via active Neptunium snapshot + cross-pack Babele,
 * persisting curated overrides, and hot-refreshing Babele sources.
 * @param {{
 *   snapshotClient: SnapshotClient,
 *   getSettings: () => {
 *     activeSnapshotId: string | null,
 *     snapshotStorePath: string,
 *     babeleOutputPath?: string,
 *   },
 *   getPacks?: () => unknown,
 *   getBabele?: () => BabeleFacadeLike | undefined,
 *   getModules?: () => unknown,
 *   getGameSettings?: () => { get: (ns: string, key: string) => unknown, set: (ns: string, key: string, val: unknown) => Promise<unknown> } | undefined,
 *   getUser?: () => { isGM?: boolean } | null | undefined,
 *   filePicker?: FoundryFilePickerLike | null,
 *   fetchImpl?: typeof fetch,
 *   localize?: (key: string, data?: Record<string, unknown>) => string,
 *   uploadConcurrency?: number,
 * }} deps
 * @returns {BabelePackManager}
 */
export function createBabelePackManager({
  snapshotClient,
  getSettings,
  getPacks = () => (typeof game !== "undefined" ? game.packs : undefined),
  getBabele = () => (typeof game !== "undefined" ? /** @type {BabeleFacadeLike | undefined} */ (Reflect.get(game, "babele")) : undefined),
  getModules = () => (typeof game !== "undefined" ? game.modules : undefined),
  getGameSettings = () => (typeof game !== "undefined" ? /** @type {{ get: (ns: string, key: string) => unknown, set: (ns: string, key: string, val: unknown) => Promise<unknown> } | undefined} */ (/** @type {unknown} */ (game.settings)) : undefined),
  getUser = () => (typeof game !== "undefined" ? game.user : undefined),
  filePicker = null,
  fetchImpl = globalThis.fetch,
  localize = key => (typeof game !== "undefined" ? game.i18n?.localize?.(key) : undefined) ?? key,
  uploadConcurrency = 6,
}) {
  function requireGM() {
    const user = getUser();
    if (user && !user.isGM) {
      throw new Error(localize("NEPTUNIUM.Error.Forbidden"));
    }
  }

  function resolveOutputPath() {
    const raw = getSettings()?.babeleOutputPath ?? DEFAULT_BABELE_OUTPUT_PATH;
    try {
      return normalizeStoreBasePath(raw);
    } catch {
      return DEFAULT_BABELE_OUTPUT_PATH;
    }
  }

  function getUploaderOrNull() {
    try {
      return createFoundryDataUploader({ filePicker });
    } catch {
      return null;
    }
  }

  /** @param {string} relPath @returns {Promise<any | null>} */
  async function fetchJsonOptional(relPath) {
    if (typeof fetchImpl !== "function") return null;
    try {
      const response = await fetchImpl(resolveDataUrl(normalizeRelDataPath(relPath)), { cache: "no-store" });
      if (!response.ok) return null;
      const text = await response.text();
      return JSON.parse(text.replace(/^\uFEFF/, ""));
    } catch {
      return null;
    }
  }

  /** @param {string} relPath @returns {Promise<{ parsed: any | null, rawText: string | null }>} */
  async function fetchTextAndJsonOptional(relPath) {
    if (typeof fetchImpl !== "function") return { parsed: null, rawText: null };
    try {
      const response = await fetchImpl(resolveDataUrl(normalizeRelDataPath(relPath)), { cache: "no-store" });
      if (!response.ok) return { parsed: null, rawText: null };
      const rawText = (await response.text()).replace(/^\uFEFF/, "");
      return { parsed: JSON.parse(rawText), rawText };
    } catch {
      return { parsed: null, rawText: null };
    }
  }

  /** @param {string} dirPath */
  async function listCollectionFiles(dirPath) {
    const uploader = getUploaderOrNull();
    if (!uploader) return [];
    const files = await uploader.listFiles(dirPath, ".json");
    return files.filter(file => Boolean(collectionFromJsonPath(file)));
  }

  /** @param {readonly string[]} filePaths */
  async function loadCollectionsFromPaths(filePaths) {
    /** @type {Map<string, BabeleCollectionFile>} */
    const map = new Map();
    /** @type {Map<string, string>} */
    const rawTexts = new Map();

    const loaded = await mapWithConcurrency(filePaths, uploadConcurrency, async filePath => {
      const col = collectionFromJsonPath(filePath);
      if (!col) return null;
      const { parsed, rawText } = await fetchTextAndJsonOptional(filePath);
      if (!parsed || typeof parsed !== "object" || !parsed.entries || typeof parsed.entries !== "object") {
        return null;
      }
      return { col, filePath, parsed: /** @type {BabeleCollectionFile} */ (parsed), rawText };
    });

    for (const item of loaded) {
      if (!item) continue;
      if (item.rawText) rawTexts.set(`${item.col}.json`, item.rawText);
      map.set(item.col, mergeBabeleCollectionFile(map.get(item.col), item.parsed));
    }

    return { map, rawTexts };
  }

  /**
   * Discover persisted curated overrides, `512-zh-fix` files, `library-zh`, and Babele settings state.
   * @returns {Promise<BabeleSeedDiscovery>}
   */
  async function getStatus() {
    const outputPath = resolveOutputPath();
    const modules = getModules();
    const gameSettings = getGameSettings();
    const babele = getBabele();

    /** @type {{ get?: (id: string) => { active?: boolean } | undefined }} */
    const modLookup = /** @type {any} */ (modules ?? {});

    const [persistedCuratedFiles, fix512Files, libraryZhFiles, previousManifest] = await Promise.all([
      listCollectionFiles(`${outputPath}/curated`),
      listCollectionFiles(FIX_512_DIR),
      listCollectionFiles(LIBRARY_ZH_DIR),
      /** @type {Promise<BabelePackManifest | null>} */ (fetchJsonOptional(`${outputPath}/neptunium-manifest.json`)),
    ]);

    let babeleDirectory = "";
    let coreLanguage = "en";
    try {
      babeleDirectory = String(gameSettings?.get("babele", "directory") ?? "").trim();
    } catch {
      babeleDirectory = "";
    }
    try {
      coreLanguage = String(gameSettings?.get("core", "language") ?? "en").trim() || "en";
    } catch {
      coreLanguage = "en";
    }

    return {
      persistedCuratedFiles,
      fix512Files,
      libraryZhFiles,
      babeleActive: Boolean(modLookup.get?.("babele")?.active || babele),
      babeleDirectory,
      coreLanguage,
      coldFishActive: Boolean(modLookup.get?.("cold-fish")?.active && /** @type {any} */ (modLookup.get?.("cold-fish"))?.api),
      previousManifest: previousManifest?.schemaVersion === 1 ? previousManifest : null,
    };
  }

  /**
   * Read active upstream Babele collections excluding our own generated output directory (plus `512-zh-fix`
   * when re-absorbing it as curated overrides, and any custom `babele.directory` about to be overridden)
   * so regeneration never mistakes replaced directories for surviving upstream coverage.
   * @param {{ outputPath: string, language: string, excludeFix512: boolean, excludeExtraDirs?: readonly string[] }} params
   * @returns {Promise<Map<string, BabeleCollectionFile>>}
   */
  async function readUpstreamBabeleFiles({ outputPath, language, excludeFix512, excludeExtraDirs = [] }) {
    const babele = getBabele();
    const gameSettings = getGameSettings();
    const excludePrefixes = [`${outputPath}/`];
    if (excludeFix512) {
      excludePrefixes.push(`${FIX_512_DIR}/`);
    }
    for (const extraDir of excludeExtraDirs) {
      const cleanExtra = normalizeRelDataPath(extraDir);
      if (cleanExtra) {
        excludePrefixes.push(`${cleanExtra}/`);
      }
    }

    /** @type {Array<{ collection: string, files: string[] }>} */
    const packSpecs = [];

    if (typeof babele?.sourceDiagnostics === "function") {
      try {
        const diag = await babele.sourceDiagnostics(language);
        for (const pack of diag?.translation?.packs ?? []) {
          if (!pack?.collection || !Array.isArray(pack.files)) continue;
          const filteredFiles = pack.files
            .map(normalizeRelDataPath)
            .filter(file => file && !excludePrefixes.some(prefix => file.startsWith(prefix)));
          if (filteredFiles.length > 0) {
            packSpecs.push({ collection: pack.collection, files: filteredFiles });
          }
        }
      } catch {
        // Fallback below if sourceDiagnostics fails or Babele is uninitialized.
      }
    }

    if (packSpecs.length === 0) {
      let publishedFiles = [];
      try {
        const raw = gameSettings?.get("babele", "translationFiles");
        if (Array.isArray(raw)) publishedFiles = raw;
      } catch {
        publishedFiles = [];
      }
      /** @type {Map<string, string[]>} */
      const byCol = new Map();
      for (const f of publishedFiles) {
        const norm = normalizeRelDataPath(String(f ?? ""));
        if (!norm || excludePrefixes.some(prefix => norm.startsWith(prefix))) continue;
        const col = collectionFromJsonPath(norm);
        if (!col) continue;
        const arr = byCol.get(col) ?? [];
        arr.push(norm);
        byCol.set(col, arr);
      }
      for (const [collection, files] of byCol.entries()) {
        packSpecs.push({ collection, files });
      }
    }

    /** @type {Map<string, BabeleCollectionFile>} */
    const mergedMap = new Map();
    await mapWithConcurrency(packSpecs, uploadConcurrency, async ({ collection, files }) => {
      let acc = /** @type {BabeleCollectionFile | null} */ (null);
      for (const file of files) {
        const parsed = await fetchJsonOptional(file);
        if (!parsed || typeof parsed !== "object" || !parsed.entries || typeof parsed.entries !== "object") {
          continue;
        }
        acc = mergeBabeleCollectionFile(acc, /** @type {BabeleCollectionFile} */ (parsed));
      }
      if (acc) {
        mergedMap.set(collection, acc);
      }
    });

    return mergedMap;
  }

  /**
   * Scan all mounted content-rule compendiums (`game.packs`) plus optional Cold Fish vault packs.
   * @param {{ includeColdFish: boolean, onProgress?: (p: SnapshotBuildProgress) => void }} params
   * @returns {Promise<BabeleScanPack[]>}
   */
  async function scanCompendiums({ includeColdFish, onProgress }) {
    const packs = collectionValues(/** @type {unknown} */ (getPacks()));
    /** @type {BabeleScanPack[]} */
    const outPacks = [];
    /** @type {Set<string>} */
    const seenCollections = new Set();

    const candidatePacks = /** @type {FoundryPackLike[]} */ (packs).filter(pack => {
      const col = pack?.collection;
      const docType = pack?.documentName;
      const pkgId = pack?.metadata?.packageName ?? (col ? col.split(".")[0] : "");
      if (!col || !docType || !CONTENT_RULE_DOC_TYPES.has(docType)) return false;
      if (DEFAULT_SKIP_ASSET_MODULES.has(pkgId)) return false;
      return typeof pack.getIndex === "function";
    });

    for (let i = 0; i < candidatePacks.length; i += 1) {
      const pack = candidatePacks[i];
      if (typeof onProgress === "function" && (i === 0 || (i + 1) % 15 === 0 || i + 1 === candidatePacks.length)) {
        onProgress({
          stage: "scan-live-packs",
          current: i + 1,
          total: Math.max(1, candidatePacks.length),
          message: pack.collection,
        });
      }

      const packageId = pack.metadata?.packageName ?? pack.collection.split(".")[0] ?? "";
      const indexFields = [
        "type",
        "system.source",
        "system.level",
        "system.details.cr",
        "system.type.value",
        "system.armor.type",
        "system.description.value",
        "flags.babele.originalName",
      ];
      if (pack.documentName === "Actor") {
        indexFields.push("items");
      }
      const index = await pack.getIndex?.({ fields: indexFields });
      const rows = index ? (index instanceof Map ? [...index.values()] : [...index.values()]) : [];
      /** @type {BabeleSourceDocument[]} */
      const docs = [];

      for (const row of rows) {
        const rec = /** @type {Record<string, any>} */ (row);
        const origName = typeof rec.originalName === "string" && rec.originalName.trim()
          ? rec.originalName.trim()
          : typeof rec.flags?.babele?.originalName === "string" && rec.flags.babele.originalName.trim()
            ? rec.flags.babele.originalName.trim()
            : typeof rec.name === "string"
              ? rec.name.trim()
              : "";
        if (!origName) continue;

        const sys = rec.system ?? {};
        const sysSource = sys.source ?? {};
        const itemSubType = resolveItemArmorKind(rec);
        const featSubType = rec.type === "feat" && typeof sys.type?.value === "string" ? sys.type.value : null;
        const rawEmbedded = Array.isArray(rec.items)
          ? rec.items
          : (rec.items && typeof rec.items.values === "function" ? [...rec.items.values()] : null);
        const embeddedItems = rawEmbedded && rawEmbedded.length > 0
          ? rawEmbedded
              .filter(it => it && typeof it === "object" && typeof it.name === "string" && it.name.trim())
              .map(it => ({
                ...(it._id ? { id: String(it._id) } : {}),
                name: String(it.name).trim(),
                ...(typeof it.type === "string" ? { type: it.type } : {}),
                subType: resolveItemArmorKind(it),
              }))
          : undefined;

        docs.push({
          id: String(rec._id ?? ""),
          name: origName,
          docType: pack.documentName,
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
          ...(embeddedItems && embeddedItems.length > 0 ? { embeddedItems } : {}),
        });
      }

      seenCollections.add(pack.collection);
      outPacks.push({
        collection: pack.collection,
        packageId,
        label: pack.metadata?.label || pack.title || pack.collection,
        docType: pack.documentName,
        fromColdFish: false,
        docs,
      });
    }

    if (includeColdFish) {
      const modules = /** @type {{ get?: (id: string) => { active?: boolean, api?: Record<string, any> } | undefined } | undefined} */ (
        getModules()
      );
      const cfMod = modules?.get?.("cold-fish");
      const cfApi = cfMod?.active ? cfMod.api : null;
      if (cfApi && typeof cfApi.getManifest === "function" && typeof cfApi.searchCatalog === "function") {
        try {
          const manifest = await cfApi.getManifest();
          const cfPacks = Array.isArray(manifest?.packs) ? manifest.packs : [];
          for (const pk of cfPacks) {
            const col = pk?.collection;
            const docType = pk?.documentType;
            const moduleId = pk?.moduleId ?? (col ? col.split(".")[0] : "");
            if (!col || !docType || seenCollections.has(col) || !CONTENT_RULE_DOC_TYPES.has(docType)) continue;
            if (DEFAULT_SKIP_ASSET_MODULES.has(moduleId)) continue;

            /** @type {BabeleSourceDocument[]} */
            const docs = [];
            let offset = 0;
            const limit = 500;
            while (true) {
              const res = await cfApi.searchCatalog({ collection: col, offset, limit });
              const batch = Array.isArray(res?.entries) ? res.entries : [];
              for (const entry of batch) {
                const origName = typeof entry.originalName === "string" && entry.originalName.trim()
                  ? entry.originalName.trim()
                  : typeof entry.name === "string"
                    ? entry.name.trim()
                    : "";
                if (!origName) continue;
                const meta = entry.meta ?? {};
                const src = meta.source ?? {};
                docs.push({
                  id: String(entry.id ?? ""),
                  name: origName,
                  docType,
                  subtype: typeof meta.subType === "string" ? meta.subType : null,
                  featSubType: meta.subType === "feat" && typeof meta.itemType?.value === "string"
                    ? meta.itemType.value
                    : null,
                  itemSubType: typeof meta.itemType?.value === "string" ? meta.itemType.value : null,
                  sourceBook: typeof src.book === "string" && src.book.trim() ? src.book.trim() : null,
                  rulesEdition: inferDocEdition(src, moduleId),
                  spellLevel: typeof meta.level === "number" && Number.isInteger(meta.level) ? meta.level : null,
                  crNumeric: parseNumericCr(meta.cr),
                });
              }
              offset += batch.length;
              if (batch.length === 0 || (typeof res?.total === "number" && offset >= res.total)) {
                break;
              }
            }

            if (docs.length > 0) {
              outPacks.push({
                collection: col,
                packageId: moduleId,
                label: pk.label || col,
                docType,
                fromColdFish: true,
                docs,
              });
            }
          }
        } catch (error) {
          console.warn("neptunium | Failed to include Cold Fish vault packs in Babele gap scan", error);
        }
      }
    }

    return outPacks;
  }

  /**
   * Load all entity indexes and lazy shard loader from active Neptunium snapshot (if configured).
   * @param {{ onProgress?: (p: SnapshotBuildProgress) => void }} params
   */
  async function loadActiveSnapshot({ onProgress }) {
    const settings = getSettings();
    const storePath = normalizeStoreBasePath(settings.snapshotStorePath);
    let snapshotId = settings.activeSnapshotId || null;
    if (!snapshotId) {
      const reg = await snapshotClient.fetchRegistry(storePath);
      if (reg.ok && reg.registry?.activeSnapshotId) {
        snapshotId = reg.registry.activeSnapshotId;
      }
    }

    if (!snapshotId) {
      return {
        snapshotId: null,
        snapshotIndex: buildSnapshotTranslationIndex(),
        sourceAliasMap: buildSourceAliasLookup(),
        loadShardRecord: async () => null,
      };
    }

    onProgress?.({ stage: "load-snapshot-index", current: 0, total: 1, message: snapshotId });
    const manifest = await snapshotClient.fetchManifest(storePath, snapshotId);
    const targetId = manifest.id ?? snapshotId;
    const availableTypes = new Set(manifest.entityTypes ?? ["spell"]);

    const [sourceCatalog, spells, monsters, ...restEntries] = await Promise.all([
      snapshotClient.fetchSourceCatalog(storePath, targetId),
      availableTypes.has("spell") ? snapshotClient.fetchSpellIndex(storePath, targetId) : Promise.resolve(/** @type {SpellIndexEntry[]} */ ([])),
      availableTypes.has("monster") ? snapshotClient.fetchMonsterIndex(storePath, targetId) : Promise.resolve(/** @type {MonsterIndexEntry[]} */ ([])),
      ...ALL_ENTITY_TYPES
        .filter(type => type !== "spell" && type !== "monster" && availableTypes.has(type) && typeof snapshotClient.fetchEntityIndex === "function")
        .map(async type => [
          type,
          await snapshotClient.fetchEntityIndex?.(storePath, targetId, type) ?? /** @type {GenericEntityIndexEntry[]} */ ([]),
        ]),
    ]);

    /** @type {Partial<Record<EntityType, readonly GenericEntityIndexEntry[]>>} */
    const entitiesByType = {};
    for (const pair of restEntries) {
      const [type, list] = /** @type {[EntityType, GenericEntityIndexEntry[]]} */ (pair);
      entitiesByType[type] = list;
    }

    const snapshotIndex = buildSnapshotTranslationIndex({ spells, monsters, entitiesByType });
    const sourceAliasMap = buildSourceAliasLookup(sourceCatalog);

    /**
     * Fetch a single cached shard record lazily on match hit.
     * @param {EntityType} prop
     * @param {string} key
     * @param {string} bucket
     */
    async function loadShardRecord(prop, key, bucket) {
      if (prop === "spell") {
        return snapshotClient.fetchSpellRecord(storePath, targetId, key, bucket);
      }
      if (prop === "monster") {
        return snapshotClient.fetchMonsterRecord(storePath, targetId, key, bucket);
      }
      if (typeof snapshotClient.fetchEntityRecord === "function") {
        return snapshotClient.fetchEntityRecord(storePath, targetId, prop, key, bucket);
      }
      return null;
    }

    return {
      snapshotId: targetId,
      snapshotIndex,
      sourceAliasMap,
      loadShardRecord,
    };
  }

  /**
   * Collect curated overrides from persisted `curated/`, optional `512-zh-fix`, and local picked files.
   * @param {BabelePackRunOptions} options
   * @param {BabeleSeedDiscovery} status
   */
  async function loadCuratedInputs(options, status) {
    /** @type {Map<string, BabeleCollectionFile>} */
    const curatedMap = new Map();
    /** @type {Map<string, string>} */
    const curatedRawToPersist = new Map();

    /** @param {string} col @param {BabeleCollectionFile} next */
    function mergeCurated(col, next) {
      curatedMap.set(col, mergeBabeleCollectionFile(curatedMap.get(col), next));
    }

    if (status.persistedCuratedFiles.length > 0) {
      const persisted = await loadCollectionsFromPaths(status.persistedCuratedFiles);
      for (const [col, file] of persisted.map.entries()) mergeCurated(col, file);
    }

    const includeFix512 = options.includeFix512Curated !== false;
    if (includeFix512 && status.fix512Files.length > 0) {
      const fix512 = await loadCollectionsFromPaths(status.fix512Files);
      for (const [col, file] of fix512.map.entries()) mergeCurated(col, file);
      for (const [fileName, rawText] of fix512.rawTexts.entries()) {
        curatedRawToPersist.set(fileName, rawText);
      }
    }

    if (options.localCuratedFiles) {
      for (const file of options.localCuratedFiles) {
        const col = collectionFromJsonPath(file.name || file.webkitRelativePath || "");
        if (!col) continue;
        try {
          const rawText = (await file.text()).replace(/^\uFEFF/, "");
          const parsed = JSON.parse(rawText);
          if (parsed && typeof parsed === "object" && parsed.entries && typeof parsed.entries === "object") {
            mergeCurated(col, /** @type {BabeleCollectionFile} */ (parsed));
            curatedRawToPersist.set(`${col}.json`, rawText);
          }
        } catch {
          // ignore malformed local file in curated drop
        }
      }
    }

    return { curatedMap, curatedRawToPersist };
  }

  /**
   * Run full gap analysis & payload preparation without uploading files or mutating settings.
   * @param {BabelePackRunOptions} [options]
   * @returns {Promise<BabeleGapGenerationResult & { _curatedRawToPersist?: Map<string, string>, _status?: BabeleSeedDiscovery }>}
   */
  async function runGeneration(options = {}) {
    const outputPath = resolveOutputPath();
    const status = await getStatus();
    const language = "cn";
    const includeFix512 = options.includeFix512Curated !== false;
    const onProgress = options.onProgress;

    const overriddenDir = options.activateInBabele !== false
      && options.forceOverrideBabeleDirectory
      && status.babeleDirectory
      ? normalizeRelDataPath(status.babeleDirectory)
      : "";
    const willOverrideCustomDir = Boolean(overriddenDir && overriddenDir !== outputPath);

    const loadOverriddenDirFallback = async () => {
      if (!willOverrideCustomDir) return { map: new Map(), rawTexts: new Map() };
      const [langFiles, rootFiles] = await Promise.all([
        listCollectionFiles(`${overriddenDir}/${language}`),
        listCollectionFiles(overriddenDir),
      ]);
      const uniqueFiles = [...new Set([...rootFiles, ...langFiles])];
      if (uniqueFiles.length === 0) return { map: new Map(), rawTexts: new Map() };
      return loadCollectionsFromPaths(uniqueFiles);
    };

    const [
      upstreamBabele,
      curatedRes,
      refRes,
      overriddenRefRes,
      snapRes,
      scannedPacks,
    ] = await Promise.all([
      readUpstreamBabeleFiles({
        outputPath,
        language,
        excludeFix512: includeFix512,
        excludeExtraDirs: willOverrideCustomDir ? [overriddenDir] : [],
      }),
      loadCuratedInputs(options, status),
      options.includeLibraryZhRef && status.libraryZhFiles.length > 0
        ? loadCollectionsFromPaths(status.libraryZhFiles)
        : Promise.resolve({ map: new Map(), rawTexts: new Map() }),
      loadOverriddenDirFallback(),
      loadActiveSnapshot({ onProgress }),
      scanCompendiums({ includeColdFish: Boolean(options.includeColdFish ?? true), onProgress }),
    ]);

    /** @type {Map<string, BabeleCollectionFile>} */
    const combinedReferenceMap = new Map(refRes.map);
    for (const [col, file] of overriddenRefRes.map.entries()) {
      combinedReferenceMap.set(col, mergeBabeleCollectionFile(combinedReferenceMap.get(col), file));
    }

    const result = await generateStaticBabeleGapPack({
      packs: scannedPacks,
      existingBabeleByCollection: upstreamBabele,
      curatedOverridesByCollection: curatedRes.curatedMap,
      referenceBabeleByCollection: combinedReferenceMap,
      snapshotIndex: snapRes.snapshotIndex,
      sourceAliasMap: snapRes.sourceAliasMap,
      loadShardRecord: snapRes.loadShardRecord,
      previousManifest: status.previousManifest,
      snapshotId: snapRes.snapshotId,
      outputPath,
      language,
      options: {
        protectAutomationNames: options.protectAutomationNames ?? true,
        includeMonsterItems: options.includeMonsterItems ?? true,
        preserveUnmatchedCurated: true,
      },
      onProgress,
    });

    return {
      ...result,
      _curatedRawToPersist: curatedRes.curatedRawToPersist,
      _status: status,
    };
  }

  /**
   * Dry-run preview of static Babele gap-fill generation (safe read-only operation).
   * @param {BabelePackRunOptions} [options]
   * @returns {Promise<BabeleGapGenerationResult>}
   */
  async function previewGapPack(options = {}) {
    const res = await runGeneration(options);
    return {
      manifest: res.manifest,
      files: res.files,
      stats: res.stats,
      byPack: res.byPack,
      unmatchedChecklist: res.unmatchedChecklist,
    };
  }

  /**
   * Generate, persist curated overrides, upload static Babele gap-fill JSON files via Foundry `FilePicker`,
   * and trigger Babele reload when safe.
   * @param {BabelePackRunOptions} [options]
   * @returns {Promise<BabelePackDeployResult>}
   */
  async function generateAndDeployGapPack(options = {}) {
    requireGM();
    const outputPath = resolveOutputPath();
    const uploader = createFoundryDataUploader({ filePicker });
    const res = await runGeneration(options);
    const onProgress = options.onProgress;

    const persistCurated = options.persistCurated !== false;
    const curatedToWrite = persistCurated && res._curatedRawToPersist
      ? [...res._curatedRawToPersist.entries()]
      : [];

    const nonManifestFiles = [...res.files.entries()].filter(([rel]) => rel !== "neptunium-manifest.json");
    const totalUploads = curatedToWrite.length + nonManifestFiles.length + (res.files.has("neptunium-manifest.json") ? 1 : 0);
    let uploadedCount = 0;

    /** @param {string} targetRel @param {string} content */
    async function uploadOutputRel(targetRel, content) {
      const fullPath = `${outputPath}/${targetRel}`;
      const slash = fullPath.lastIndexOf("/");
      await uploader.uploadTextFile(fullPath.slice(0, slash), fullPath.slice(slash + 1), content);
      uploadedCount += 1;
      onProgress?.({
        stage: "upload-babele",
        current: uploadedCount,
        total: Math.max(1, totalUploads),
        message: targetRel,
      });
    }

    if (curatedToWrite.length > 0) {
      await mapWithConcurrency(curatedToWrite, uploadConcurrency, ([fileName, rawText]) =>
        uploadOutputRel(`curated/${fileName}`, rawText),
      );
    }

    if (nonManifestFiles.length > 0) {
      await mapWithConcurrency(nonManifestFiles, uploadConcurrency, ([relPath, content]) =>
        uploadOutputRel(relPath, content),
      );
    }

    const manifestJson = res.files.get("neptunium-manifest.json");
    if (manifestJson !== undefined) {
      await uploadOutputRel("neptunium-manifest.json", manifestJson);
    }

    let babeleRefreshed = false;
    let babeleDirectoryUpdated = false;
    /** @type {string | null} */
    let babeleDirectoryConflict = null;

    const babele = getBabele();
    const gameSettings = getGameSettings();
    const currentStatus = res._status;

    if (options.activateInBabele !== false && currentStatus?.babeleActive && gameSettings) {
      const curDir = currentStatus.babeleDirectory;
      if (!curDir || curDir === outputPath || options.forceOverrideBabeleDirectory) {
        if (curDir !== outputPath) {
          await gameSettings.set("babele", "directory", outputPath);
          babeleDirectoryUpdated = true;
          babeleRefreshed = true;
        } else if (typeof babele?.refreshTranslationSources === "function") {
          await babele.refreshTranslationSources();
          babeleRefreshed = true;
        }
      } else {
        babeleDirectoryConflict = curDir;
      }
    }

    return {
      manifest: res.manifest,
      files: res.files,
      stats: res.stats,
      byPack: res.byPack,
      unmatchedChecklist: res.unmatchedChecklist,
      uploadedFiles: uploadedCount,
      persistedCuratedCount: curatedToWrite.length,
      babeleRefreshed,
      babeleDirectoryUpdated,
      babeleDirectoryConflict,
    };
  }

  return {
    getStatus,
    previewGapPack,
    generateAndDeployGapPack,
  };
}
