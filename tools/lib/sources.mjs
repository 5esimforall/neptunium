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
/** @typedef {import('../../types/fiveetools.d.ts').LibraryKind} LibraryKind */
/** @typedef {import('../../types/fiveetools.d.ts').LoadedMonsterRecord} LoadedMonsterRecord */
/** @typedef {import('../../types/fiveetools.d.ts').LoadedSpellRecord} LoadedSpellRecord */
/** @typedef {import('../../types/fiveetools.d.ts').Raw5etoolsBookMeta} Raw5etoolsBookMeta */
/** @typedef {import('../../types/fiveetools.d.ts').Raw5etoolsLegendaryGroup} Raw5etoolsLegendaryGroup */
/** @typedef {import('../../types/fiveetools.d.ts').Raw5etoolsMonsterTemplate} Raw5etoolsMonsterTemplate */
/** @typedef {import('../../types/fiveetools.d.ts').Raw5etoolsSideDataMonster} Raw5etoolsSideDataMonster */
/** @typedef {import('../../types/fiveetools.d.ts').Raw5etoolsSideDataSpell} Raw5etoolsSideDataSpell */
/** @typedef {import('../../types/fiveetools.d.ts').Raw5etoolsSourceMeta} Raw5etoolsSourceMeta */
/** @typedef {import('../../types/snapshot.d.ts').LoadedChineseDataset} LoadedChineseDataset */
/** @typedef {import('../../types/snapshot.d.ts').LoadedEnglishDataset} LoadedEnglishDataset */
/** @typedef {import('../../types/snapshot.d.ts').SnapshotBuildProgress} SnapshotBuildProgress */
/** @typedef {import('../../types/snapshot.d.ts').SnapshotSourceInfo} SnapshotSourceInfo */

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
 *   onProgress?: (progress: SnapshotBuildProgress) => void,
 * }} options
 * @returns {Promise<LoadedChineseDataset>}
 */
export async function loadChineseAllSources({
  chineseDir,
  entityTypes = ALL_ENTITY_TYPES,
  onProgress,
}) {
  return loadChineseDatasetFromFS({
    fs: createNodeSourceFS(chineseDir),
    entityTypes,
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

/**
 * Compatibility helper: load English 5etools spell data, books metadata, and Foundry side-data.
 * @param {{
 *   zipPath?: string | null,
 *   repo?: string,
 *   rev?: string,
 *   fetchImpl?: typeof fetch,
 *   concurrency?: number,
 * }} [options]
 * @returns {Promise<{
 *   entries: LoadedSpellRecord[],
 *   sideData: Raw5etoolsSideDataSpell[],
 *   books: Raw5etoolsBookMeta[],
 *   meta: SnapshotSourceInfo,
 * }>}
 */
export async function loadEnglishSpellSource(options = {}) {
  const ds = await loadEnglishAllSources({ ...options, entityTypes: ["spell"] });
  return {
    entries: ds.spells,
    sideData: ds.spellSideData,
    books: ds.books,
    meta: ds.meta,
  };
}

/**
 * Compatibility helper: load local Chinese 5etools spells from `site.zip`, `brew/`, and `ours/brew/`.
 * @param {{ chineseDir: string }} options
 * @returns {Promise<{
 *   entries: LoadedSpellRecord[],
 *   books: Raw5etoolsBookMeta[],
 *   sourceMetas: Array<{ sourceMeta: Raw5etoolsSourceMeta, library: LibraryKind }>,
 *   meta: SnapshotSourceInfo,
 * }>}
 */
export async function loadChineseSpellSource({ chineseDir }) {
  const ds = await loadChineseAllSources({ chineseDir, entityTypes: ["spell"] });
  return {
    entries: ds.spells,
    books: ds.books,
    sourceMetas: ds.sourceMetas,
    meta: ds.meta,
  };
}

/**
 * Compatibility helper: load English 5etools bestiary monsters, templates, legendaryGroups, and side-data.
 * @param {{
 *   zipPath?: string | null,
 *   repo?: string,
 *   rev?: string,
 *   fetchImpl?: typeof fetch,
 *   concurrency?: number,
 * }} [options]
 * @returns {Promise<{
 *   entries: LoadedMonsterRecord[],
 *   templates: Raw5etoolsMonsterTemplate[],
 *   legendaryGroups: Raw5etoolsLegendaryGroup[],
 *   sideData: Raw5etoolsSideDataMonster[],
 *   books: Raw5etoolsBookMeta[],
 *   meta: SnapshotSourceInfo,
 * }>}
 */
export async function loadEnglishBestiarySource(options = {}) {
  const ds = await loadEnglishAllSources({ ...options, entityTypes: ["monster"] });
  return {
    entries: ds.monsters,
    templates: ds.monsterTemplates,
    legendaryGroups: ds.legendaryGroups,
    sideData: ds.monsterSideData,
    books: ds.books,
    meta: ds.meta,
  };
}

/**
 * Compatibility helper: load local Chinese 5etools bestiary monsters, templates, and legendaryGroups.
 * @param {{ chineseDir: string }} options
 * @returns {Promise<{
 *   entries: LoadedMonsterRecord[],
 *   templates: Raw5etoolsMonsterTemplate[],
 *   legendaryGroups: Raw5etoolsLegendaryGroup[],
 *   books: Raw5etoolsBookMeta[],
 *   sourceMetas: Array<{ sourceMeta: Raw5etoolsSourceMeta, library: LibraryKind }>,
 *   meta: SnapshotSourceInfo,
 * }>}
 */
export async function loadChineseBestiarySource({ chineseDir }) {
  const ds = await loadChineseAllSources({ chineseDir, entityTypes: ["monster"] });
  return {
    entries: ds.monsters,
    templates: ds.monsterTemplates,
    legendaryGroups: ds.legendaryGroups,
    books: ds.books,
    sourceMetas: ds.sourceMetas,
    meta: ds.meta,
  };
}
