// @ts-check

import { isValidSnapshotId } from "../domain/snapshot-contract.mjs";
import { DEFAULT_SNAPSHOT_STORE_PATH, normalizeStoreBasePath } from "../domain/spell-index.mjs";

/** @typedef {import('../../../types/foundry-dnd5e.d.ts').FoundryFilePickerLike} FoundryFilePickerLike */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SnapshotClient} SnapshotClient */
/** @typedef {import('../../../types/snapshot.d.ts').SnapshotStoreRegistry} SnapshotStoreRegistry */
/** @typedef {import('../../../types/snapshot.d.ts').SnapshotStoreWriter} SnapshotStoreWriter */

/**
 * Resolve Foundry V13's FilePicker implementation without referencing deprecated global identifiers.
 * @param {FoundryFilePickerLike | null} [override]
 * @returns {FoundryFilePickerLike}
 */
export function resolveFoundryFilePicker(override = null) {
  if (override) return override;
  const fp = typeof foundry !== "undefined"
    ? (foundry?.applications?.apps?.FilePicker?.implementation ?? foundry?.applications?.apps?.FilePicker)
    : null;
  if (!fp || typeof fp.upload !== "function" || typeof fp.createDirectory !== "function" || typeof fp.browse !== "function") {
    throw new Error("Foundry FilePicker API is unavailable in this environment.");
  }
  return /** @type {FoundryFilePickerLike} */ (/** @type {unknown} */ (fp));
}

/**
 * Resolve a relative Foundry Data URL cleanly outside/inside Foundry.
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
 * Normalize any subdirectory entry returned by `FilePicker.browse` into parent-relative + full path tokens.
 * @param {string} parentDir
 * @param {string} rawEntry
 * @returns {string[]}
 */
function expandBrowseDirTokens(parentDir, rawEntry) {
  const cleaned = String(rawEntry ?? "").replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
  if (!cleaned) return [];
  const out = [cleaned];
  if (parentDir && !cleaned.startsWith(`${parentDir}/`) && !cleaned.includes("/")) {
    out.push(`${parentDir}/${cleaned}`);
  }
  return out;
}

/**
 * Normalize a relative file path inside a snapshot while blocking path traversal.
 * @param {string} relPath
 * @returns {string}
 */
function sanitizeRelativeSnapshotPath(relPath) {
  const normalized = String(relPath ?? "").replace(/\\/g, "/").replace(/^\/+/, "");
  if (!normalized || normalized.startsWith("..") || normalized.split("/").some(seg => seg === "..")) {
    throw new Error(`Unsafe snapshot relative path "${relPath}".`);
  }
  return normalized;
}

/**
 * Create a general-purpose Foundry V13 Data folder/file uploader with deduplicated concurrent
 * `createDirectory`, `browse` file discovery, and strict upload response validation.
 * @param {{ filePicker?: FoundryFilePickerLike | null }} [options]
 */
export function createFoundryDataUploader({ filePicker = null } = {}) {
  const fp = resolveFoundryFilePicker(filePicker);

  /** @type {Map<string, Promise<void>>} */
  const dirPromises = new Map();
  /** @type {Map<string, Set<string>>} */
  const knownChildrenByParent = new Map();

  /**
   * List known subdirectories under `parentDir` once, swallowing missing-directory browse errors cleanly.
   * @param {string} parentDir
   * @returns {Promise<Set<string>>}
   */
  async function getKnownChildren(parentDir) {
    const existing = knownChildrenByParent.get(parentDir);
    if (existing) return existing;

    /** @type {Set<string>} */
    const children = new Set();
    try {
      const res = await fp.browse("data", parentDir);
      for (const dir of res?.dirs ?? []) {
        for (const token of expandBrowseDirTokens(parentDir, dir)) {
          children.add(token);
        }
      }
    } catch {
      // Parent directory may not exist yet or browse may be restricted until creation.
    }
    knownChildrenByParent.set(parentDir, children);
    return children;
  }

  /**
   * Ensure a single directory segment exists, creating it if absent and tolerating benign EEXIST collisions.
   * @param {string} segPath
   * @param {string} parentDir
   * @returns {Promise<void>}
   */
  async function ensureSegment(segPath, parentDir) {
    const inflight = dirPromises.get(segPath);
    if (inflight) return inflight;

    const task = (async () => {
      if (parentDir) {
        const grandParentSlash = parentDir.lastIndexOf("/");
        const grandParent = grandParentSlash >= 0 ? parentDir.slice(0, grandParentSlash) : "";
        await ensureSegment(parentDir, grandParent);
      }

      const known = await getKnownChildren(parentDir);
      if (known.has(segPath)) {
        return;
      }

      try {
        await fp.createDirectory("data", segPath);
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        if (!/eexist|already exists/i.test(msg)) {
          throw error;
        }
      }
      known.add(segPath);
    })();

    dirPromises.set(segPath, task);
    try {
      await task;
    } catch (error) {
      dirPromises.delete(segPath);
      throw error;
    }
  }

  /**
   * Ensure all cumulative directories along `targetDir` exist.
   * @param {string} targetDir
   */
  async function ensureDirectory(targetDir) {
    const clean = String(targetDir ?? "").replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
    if (!clean) return;
    const slash = clean.lastIndexOf("/");
    const parentDir = slash >= 0 ? clean.slice(0, slash) : "";
    await ensureSegment(clean, parentDir);
  }

  /**
   * Upload a UTF-8 text payload (`.json` / `.csv`) to `dirPath/fileName`, verifying Foundry returned a truthy `path`.
   * @param {string} dirPath
   * @param {string} fileName
   * @param {string} content
   */
  async function uploadTextFile(dirPath, fileName, content) {
    const cleanDir = String(dirPath ?? "").replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
    await ensureDirectory(cleanDir);
    const mimeType = fileName.toLowerCase().endsWith(".csv")
      ? "text/csv;charset=utf-8"
      : "application/json";
    const file = new File([content], fileName, { type: mimeType });
    const res = await fp.upload("data", cleanDir, file, {}, { notify: false });
    const ok = Boolean(
      res
      && typeof res === "object"
      && "path" in res
      && typeof res.path === "string"
      && res.path.trim().length > 0,
    );
    if (!ok) {
      throw new Error(`Failed to upload "${cleanDir}/${fileName}" via Foundry FilePicker.`);
    }
  }

  /**
   * List relative paths inside a Foundry Data directory (returning `[]` cleanly when missing).
   * @param {string} targetDir
   * @param {string | null} [extension]
   * @returns {Promise<string[]>}
   */
  async function listFiles(targetDir, extension = null) {
    const cleanDir = String(targetDir ?? "").replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
    const extLower = extension ? extension.toLowerCase() : null;
    try {
      const res = await fp.browse("data", cleanDir);
      const files = res?.files ?? [];
      /** @type {string[]} */
      const out = [];
      for (const rawFile of files) {
        const clean = String(rawFile ?? "").replace(/\\/g, "/").replace(/^\/+/, "");
        if (!clean) continue;
        const rel = !clean.includes("/") && cleanDir ? `${cleanDir}/${clean}` : clean;
        if (extLower && !rel.toLowerCase().endsWith(extLower)) continue;
        out.push(rel);
      }
      return out.sort();
    } catch {
      return [];
    }
  }

  return {
    filePicker: fp,
    ensureDirectory,
    uploadTextFile,
    listFiles,
  };
}

/**
 * Create a `SnapshotStoreWriter` backed by Foundry V13's `FilePicker.createDirectory` and `FilePicker.upload`.
 * Safely deduplicates concurrent folder creation and guards against Foundry's silent `upload()` failure returns.
 * @param {{
 *   storePath?: string,
 *   filePicker?: FoundryFilePickerLike | null,
 *   snapshotClient?: SnapshotClient | null,
 *   fetchImpl?: typeof fetch,
 * }} [options]
 * @returns {SnapshotStoreWriter}
 */
export function createFoundrySnapshotStoreWriter({
  storePath = DEFAULT_SNAPSHOT_STORE_PATH,
  filePicker = null,
  snapshotClient = null,
  fetchImpl = globalThis.fetch,
} = {}) {
  const base = normalizeStoreBasePath(storePath);
  const uploader = createFoundryDataUploader({ filePicker });
  const fp = uploader.filePicker;

  /**
   * Read current `registry.json` from the store, initializing an empty v1 registry only on clean HTTP 404.
   * @returns {Promise<SnapshotStoreRegistry>}
   */
  async function readRegistry() {
    if (snapshotClient) {
      const res = await snapshotClient.fetchRegistry(base);
      if (res.ok && res.registry) return res.registry;
      if (res.notFound) {
        return { schemaVersion: 1, activeSnapshotId: null, snapshots: [] };
      }
      throw new Error(res.error || `Failed to read snapshot registry at "${base}/registry.json".`);
    }

    if (typeof fetchImpl !== "function") {
      throw new Error("Fetch API is unavailable to read snapshot registry.");
    }
    const url = resolveDataUrl(`${base}/registry.json`);
    const response = await fetchImpl(url, { cache: "no-store" });
    if (response.status === 404) {
      return { schemaVersion: 1, activeSnapshotId: null, snapshots: [] };
    }
    if (!response.ok) {
      throw new Error(`HTTP ${response.status} loading ${url}`);
    }
    const parsed = /** @type {SnapshotStoreRegistry} */ (await response.json());
    if (!parsed || parsed.schemaVersion !== 1 || !Array.isArray(parsed.snapshots)) {
      throw new Error("Snapshot registry schemaVersion or snapshots list is invalid.");
    }
    return parsed;
  }

  /**
   * Check whether a snapshot ID already exists either in `registry.json` or via `manifest.json` in FilePicker browse.
   * @param {string} snapshotId
   * @returns {Promise<boolean>}
   */
  async function snapshotExists(snapshotId) {
    if (!isValidSnapshotId(snapshotId)) {
      throw new Error(`Invalid snapshot ID "${snapshotId}".`);
    }
    const reg = await readRegistry();
    if (reg.snapshots.some(entry => entry.id === snapshotId)) {
      return true;
    }
    try {
      const browseRes = await fp.browse("data", `${base}/${snapshotId}`);
      const files = browseRes?.files ?? [];
      return files.some(file => {
        const clean = String(file).replace(/\\/g, "/");
        return clean === "manifest.json" || clean.endsWith("/manifest.json");
      });
    } catch {
      return false;
    }
  }

  /**
   * Write one snapshot file into `<storePath>/<snapshotId>/<relPath>`.
   * @param {string} snapshotId
   * @param {string} relPath
   * @param {string} content
   */
  async function writeFile(snapshotId, relPath, content) {
    if (!isValidSnapshotId(snapshotId)) {
      throw new Error(`Invalid snapshot ID "${snapshotId}".`);
    }
    const cleanRel = sanitizeRelativeSnapshotPath(relPath);
    const fullPath = `${base}/${snapshotId}/${cleanRel}`;
    const lastSlash = fullPath.lastIndexOf("/");
    const dirPath = fullPath.slice(0, lastSlash);
    const fileName = fullPath.slice(lastSlash + 1);
    await uploader.uploadTextFile(dirPath, fileName, content);
  }

  /**
   * Upload updated `<storePath>/registry.json`.
   * @param {SnapshotStoreRegistry} registry
   */
  async function writeRegistry(registry) {
    await uploader.uploadTextFile(base, "registry.json", `${JSON.stringify(registry, null, 2)}\n`);
  }

  return {
    snapshotExists,
    readRegistry,
    writeFile,
    writeRegistry,
  };
}
