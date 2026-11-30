// @ts-check

import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import {
  DEFAULT_ENGLISH_REPO,
  DEFAULT_ENGLISH_REV,
  loadChineseDatasetFromFS,
  loadEnglishDataset,
} from "../../module/scripts/domain/builder/source-loader.mjs";
import { ALL_ENTITY_TYPES } from "../../module/scripts/domain/identity.mjs";
import { createNodeSourceFS } from "./node-source-fs.mjs";
import { openZipArchive } from "./zip-reader.mjs";

/** @typedef {import('../../types/fiveetools.d.ts').EntityType} EntityType */
/** @typedef {import('../../types/snapshot.d.ts').LoadedChineseDataset} LoadedChineseDataset */
/** @typedef {import('../../types/snapshot.d.ts').LoadedEnglishDataset} LoadedEnglishDataset */
/** @typedef {import('../../types/snapshot.d.ts').SnapshotBuildProgress} SnapshotBuildProgress */

export { DEFAULT_ENGLISH_REPO, DEFAULT_ENGLISH_REV };

/**
 * Compute SHA-256 hex digest of a file on disk.
 * @param {string} filePath
 * @returns {Promise<string>}
 */
async function sha256File(filePath) {
  const bytes = await readFile(filePath);
  return createHash("sha256").update(bytes).digest("hex");
}

/**
 * Load all requested local Chinese 5etools entity datasets from `chineseDir`.
 * Delegates parsing to dual-runtime `loadChineseDatasetFromFS`.
 * @param {{
 *   chineseDir: string,
 *   entityTypes?: readonly EntityType[] | "all",
 *   sideDataDirs?: readonly string[],
 *   sideDataFiles?: readonly string[],
 *   onProgress?: (progress: SnapshotBuildProgress) => void,
 * }} options
 * @returns {Promise<LoadedChineseDataset>}
 */
export async function loadChineseAllSources({
  chineseDir,
  entityTypes = ALL_ENTITY_TYPES,
  sideDataDirs,
  sideDataFiles,
  onProgress,
}) {
  return loadChineseDatasetFromFS({
    fs: createNodeSourceFS(chineseDir),
    entityTypes,
    ...(sideDataDirs ? { sideDataDirs } : {}),
    ...(sideDataFiles ? { sideDataFiles } : {}),
    onProgress,
  });
}

/**
 * Load all requested English upstream 5etools entity datasets from a local ZIP,
 * pinned GitHub repository, or offline-empty mode.
 * @param {{
 *   zipPath?: string | null,
 *   repo?: string,
 *   rev?: string,
 *   fetchImpl?: typeof fetch,
 *   concurrency?: number,
 *   entityTypes?: readonly EntityType[] | "all",
 *   offline?: boolean,
 *   onProgress?: (progress: SnapshotBuildProgress) => void,
 * }} [options]
 * @returns {Promise<LoadedEnglishDataset>}
 */
export async function loadEnglishAllSources({
  zipPath = null,
  repo = DEFAULT_ENGLISH_REPO,
  rev = DEFAULT_ENGLISH_REV,
  fetchImpl = fetch,
  concurrency = 6,
  entityTypes = ALL_ENTITY_TYPES,
  offline = false,
  onProgress,
} = {}) {
  if (zipPath) {
    const archiveSha256 = await sha256File(zipPath);
    const archive = await openZipArchive(zipPath);
    try {
      return await loadEnglishDataset({
        zipArchive: archive,
        zipMeta: { archivePath: zipPath, archiveSha256 },
        entityTypes,
        onProgress,
      });
    } finally {
      await archive.close();
    }
  }

  return loadEnglishDataset({
    repo,
    rev,
    fetchImpl,
    concurrency,
    entityTypes,
    offline,
    onProgress,
  });
}
