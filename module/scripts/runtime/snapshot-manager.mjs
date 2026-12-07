// @ts-check

import { buildSnapshotArtifacts, writeSnapshotWithAdapter } from "../domain/builder/snapshot-builder.mjs";
import { loadUniCorpusFromFS } from "../domain/builder/source-loader.mjs";
import { compareCodePoints } from "../domain/identity.mjs";
import { isValidSnapshotId } from "../domain/snapshot-contract.mjs";
import {
  createBrowserFileListFS,
  createDirectoryHandleFS,
  inspectSelectedCorpusFiles,
} from "./browser-source-reader.mjs";
import { createFoundrySnapshotStoreWriter } from "./foundry-file-store.mjs";

/** @typedef {import('../../../types/foundry-dnd5e.d.ts').BrowserSnapshotBuildOptions} BrowserSnapshotBuildOptions */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').BrowserSnapshotBuildResult} BrowserSnapshotBuildResult */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').FoundryFilePickerLike} FoundryFilePickerLike */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SnapshotClient} SnapshotClient */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SnapshotManager} SnapshotManager */
/** @typedef {import('../../../types/snapshot.d.ts').SnapshotBuildProgress} SnapshotBuildProgress */
/** @typedef {import('../../../types/snapshot.d.ts').SnapshotStoreRegistry} SnapshotStoreRegistry */
/** @typedef {import('../../../types/snapshot.d.ts').SnapshotStoreWriter} SnapshotStoreWriter */
/** @typedef {import('../../../types/snapshot.d.ts').VirtualSourceFS} VirtualSourceFS */

const DEFAULT_UPLOAD_CONCURRENCY = 6;

/**
 * Safely fire `neptuniumSnapshotChanged` hook when Foundry `Hooks` is defined.
 * @param {string | null} snapshotId
 * @param {string} storePath
 */
function emitSnapshotChanged(snapshotId, storePath) {
  if (typeof Hooks !== "undefined" && typeof Hooks.callAll === "function") {
    Hooks.callAll("neptuniumSnapshotChanged", { snapshotId, storePath });
  }
}

/**
 * Create the in-Foundry GM snapshot manager orchestrating pure-ESM single-source `5etools-uni` builds,
 * `FilePicker.upload` persistence, and logical archive/restore.
 * @param {{
 *   snapshotClient: SnapshotClient,
 *   getSettings: () => { activeSnapshotId: string | null, snapshotStorePath: string },
 *   activateSnapshot: (snapshotId: string) => Promise<void>,
 *   createWriter?: (storePath: string) => SnapshotStoreWriter,
 *   filePicker?: FoundryFilePickerLike | null,
 *   getUser?: () => { isGM?: boolean } | null | undefined,
 *   localize?: (key: string, data?: Record<string, unknown>) => string,
 *   fetchImpl?: typeof fetch,
 *   uploadConcurrency?: number,
 * }} deps
 * @returns {SnapshotManager}
 */
export function createSnapshotManager({
  snapshotClient,
  getSettings,
  activateSnapshot,
  createWriter,
  filePicker = null,
  getUser = () => (typeof game !== "undefined" ? game.user : undefined),
  localize = (key, data) => {
    const i18n = typeof game !== "undefined" ? game.i18n : undefined;
    if (data && typeof i18n?.format === "function") {
      const formatted = Object.fromEntries(
        Object.entries(data).map(([k, v]) => [k, String(v)]),
      );
      return i18n.format(key, formatted);
    }
    return i18n?.localize?.(key) ?? key;
  },
  fetchImpl = globalThis.fetch,
  uploadConcurrency = DEFAULT_UPLOAD_CONCURRENCY,
}) {
  /** @param {string} storePath */
  function resolveWriter(storePath) {
    if (typeof createWriter === "function") {
      return createWriter(storePath);
    }
    return createFoundrySnapshotStoreWriter({
      storePath,
      filePicker,
      snapshotClient,
      fetchImpl,
    });
  }

  function requireGM() {
    const user = getUser();
    if (user && !user.isGM) {
      throw new Error(localize("NEPTUNIUM.Error.Forbidden"));
    }
  }

  /**
   * Suggest a collision-free snapshot identifier based on current local date (`snap-YYYY-MM-DD`).
   * @param {readonly string[]} [existingIds]
   * @param {Date} [now]
   * @returns {string}
   */
  function suggestSnapshotId(existingIds = [], now = new Date()) {
    const year = String(now.getFullYear());
    const month = String(now.getMonth() + 1).padStart(2, "0");
    const day = String(now.getDate()).padStart(2, "0");
    const base = `snap-${year}-${month}-${day}`;
    const used = new Set(existingIds);
    if (!used.has(base)) return base;
    let suffix = 2;
    while (used.has(`${base}-${suffix}`)) {
      suffix += 1;
    }
    return `${base}-${suffix}`;
  }

  /**
   * Build an immutable v2 snapshot directly inside Foundry from a single local `5etools-uni` directory
   * (`KuroNeko/local-5etools`) and upload shards & indexes to Foundry Data via `SnapshotStoreWriter`.
   * @param {BrowserSnapshotBuildOptions} options
   * @returns {Promise<BrowserSnapshotBuildResult>}
   */
  async function buildSnapshot(options) {
    requireGM();
    const snapshotId = String(options?.snapshotId ?? "").trim();
    if (!isValidSnapshotId(snapshotId)) {
      throw new Error(localize("NEPTUNIUM.Error.InvalidSnapshot", { id: snapshotId }));
    }

    const { snapshotStorePath } = getSettings();
    const writer = resolveWriter(snapshotStorePath);
    if (await writer.snapshotExists(snapshotId)) {
      throw new Error(localize("NEPTUNIUM.Error.SnapshotExists", { id: snapshotId }));
    }

    const entityTypes = options?.entityTypes ?? "all";
    const onProgress = options?.onProgress;
    /** @param {SnapshotBuildProgress} p */
    const report = p => {
      if (typeof onProgress === "function") {
        onProgress(p);
      }
    };

    /** @type {VirtualSourceFS} */
    let corpusFs;
    if (options?.corpusFiles) {
      const summary = inspectSelectedCorpusFiles(options.corpusFiles);
      if (!summary.valid) {
        throw new Error(localize("NEPTUNIUM.Error.InvalidCorpusSource"));
      }
      corpusFs = createBrowserFileListFS(options.corpusFiles);
    } else if (options?.corpusDirHandle) {
      corpusFs = createDirectoryHandleFS(options.corpusDirHandle);
    } else {
      throw new Error(localize("NEPTUNIUM.Error.MissingCorpusSource"));
    }

    const corpusData = await loadUniCorpusFromFS({
      fs: corpusFs,
      entityTypes,
      onProgress: report,
    });

    const artifacts = await buildSnapshotArtifacts({
      snapshotId,
      entityTypes,
      shardingMode: "adaptive",
      corpusData,
      onProgress: report,
    });

    const activate = Boolean(options?.activate);
    const written = await writeSnapshotWithAdapter({
      writer,
      snapshotId,
      artifacts,
      activate,
      concurrency: uploadConcurrency,
      onProgress: report,
    });

    snapshotClient.clearCache();
    if (activate) {
      await activateSnapshot(snapshotId);
    } else {
      emitSnapshotChanged(getSettings().activeSnapshotId, snapshotStorePath);
    }

    return {
      manifest: written.manifest,
      registry: written.registry,
      warnings: corpusData.warnings,
      totalFiles: artifacts.files.size,
      totalBytes: artifacts.totalBytes,
    };
  }

  /**
   * Persist logical archive/restore flag in `registry.json` (never archives active snapshot).
   * @param {string} snapshotId
   * @param {boolean} archived
   * @returns {Promise<SnapshotStoreRegistry>}
   */
  async function updateArchiveState(snapshotId, archived) {
    requireGM();
    if (!isValidSnapshotId(snapshotId)) {
      throw new Error(localize("NEPTUNIUM.Error.InvalidSnapshot", { id: String(snapshotId) }));
    }

    const settings = getSettings();
    const writer = resolveWriter(settings.snapshotStorePath);
    const current = await writer.readRegistry();
    if (!current.snapshots.some(entry => entry.id === snapshotId)) {
      throw new Error(localize("NEPTUNIUM.Error.SnapshotNotFound", { id: snapshotId }));
    }

    const activeId = settings.activeSnapshotId || current.activeSnapshotId;
    if (archived && activeId === snapshotId) {
      throw new Error(localize("NEPTUNIUM.Error.CannotArchiveActive", { id: snapshotId }));
    }

    /** @type {Set<string>} */
    const archivedSet = new Set(current.archivedSnapshotIds ?? []);
    for (const entry of current.snapshots) {
      if (entry.archived) archivedSet.add(entry.id);
    }

    if (archived) {
      archivedSet.add(snapshotId);
    } else {
      archivedSet.delete(snapshotId);
    }

    const nextSnapshots = current.snapshots.map(entry => {
      if (archivedSet.has(entry.id)) {
        return { ...entry, archived: true };
      }
      const { archived: _drop, ...rest } = entry;
      return rest;
    });

    const archivedList = [...archivedSet].sort(compareCodePoints);
    /** @type {SnapshotStoreRegistry} */
    const nextRegistry = {
      schemaVersion: 1,
      activeSnapshotId: current.activeSnapshotId,
      snapshots: nextSnapshots,
      ...(archivedList.length > 0 ? { archivedSnapshotIds: archivedList } : {}),
    };

    await writer.writeRegistry(nextRegistry);
    snapshotClient.clearCache();
    emitSnapshotChanged(settings.activeSnapshotId, settings.snapshotStorePath);
    return nextRegistry;
  }

  /**
   * Logically archive an inactive snapshot in `registry.json` (hides from default active lists without deleting disk files).
   * @param {string} snapshotId
   * @returns {Promise<SnapshotStoreRegistry>}
   */
  async function archiveSnapshot(snapshotId) {
    return updateArchiveState(snapshotId, true);
  }

  /**
   * Restore a logically archived snapshot in `registry.json`.
   * @param {string} snapshotId
   * @returns {Promise<SnapshotStoreRegistry>}
   */
  async function unarchiveSnapshot(snapshotId) {
    return updateArchiveState(snapshotId, false);
  }

  /**
   * Best-effort synchronization of `activeSnapshotId` into `registry.json` after switching snapshots.
   * Clears archive status if switching to a previously archived snapshot.
   * @param {string} snapshotId
   * @returns {Promise<boolean>}
   */
  async function syncActiveInRegistry(snapshotId) {
    if (!isValidSnapshotId(snapshotId)) return false;
    const { snapshotStorePath } = getSettings();
    let writer;
    try {
      writer = resolveWriter(snapshotStorePath);
    } catch {
      return false;
    }

    try {
      const current = await writer.readRegistry();
      if (!current.snapshots.some(entry => entry.id === snapshotId)) {
        return false;
      }

      /** @type {Set<string>} */
      const archivedSet = new Set(current.archivedSnapshotIds ?? []);
      for (const entry of current.snapshots) {
        if (entry.archived) archivedSet.add(entry.id);
      }
      const wasArchived = archivedSet.has(snapshotId);
      if (current.activeSnapshotId === snapshotId && !wasArchived) {
        return false;
      }
      archivedSet.delete(snapshotId);

      const nextSnapshots = current.snapshots.map(entry => {
        if (archivedSet.has(entry.id)) {
          return { ...entry, archived: true };
        }
        const { archived: _drop, ...rest } = entry;
        return rest;
      });
      const archivedList = [...archivedSet].sort(compareCodePoints);
      /** @type {SnapshotStoreRegistry} */
      const nextRegistry = {
        schemaVersion: 1,
        activeSnapshotId: snapshotId,
        snapshots: nextSnapshots,
        ...(archivedList.length > 0 ? { archivedSnapshotIds: archivedList } : {}),
      };
      await writer.writeRegistry(nextRegistry);
      return true;
    } catch (error) {
      console.warn(`neptunium | Failed to sync active snapshot "${snapshotId}" in registry.json`, error);
      return false;
    }
  }

  return {
    suggestSnapshotId,
    buildSnapshot,
    archiveSnapshot,
    unarchiveSnapshot,
    syncActiveInRegistry,
  };
}
