// @ts-check

import { loadUniCorpusFromFS } from "../../module/scripts/domain/builder/source-loader.mjs";
import { ALL_ENTITY_TYPES } from "../../module/scripts/domain/identity.mjs";
import { createNodeSourceFS } from "./node-source-fs.mjs";

/** @typedef {import('../../types/fiveetools.d.ts').EntityType} EntityType */
/** @typedef {import('../../types/snapshot.d.ts').LoadedUniCorpusDataset} LoadedUniCorpusDataset */
/** @typedef {import('../../types/snapshot.d.ts').SnapshotBuildProgress} SnapshotBuildProgress */

/**
 * Load all requested entity datasets from a `5etools-uni` corpus directory (`KuroNeko/local-5etools`).
 * @param {{
 *   corpusDir: string,
 *   entityTypes?: readonly EntityType[] | "all",
 *   recipeDirs?: readonly string[],
 *   recipeFiles?: readonly string[],
 *   onProgress?: (progress: SnapshotBuildProgress) => void,
 * }} options
 * @returns {Promise<LoadedUniCorpusDataset>}
 */
export async function loadUniCorpus({
  corpusDir,
  entityTypes = ALL_ENTITY_TYPES,
  recipeDirs,
  recipeFiles,
  onProgress,
}) {
  return loadUniCorpusFromFS({
    fs: createNodeSourceFS(corpusDir),
    entityTypes,
    ...(recipeDirs ? { recipeDirs } : {}),
    ...(recipeFiles ? { recipeFiles } : {}),
    onProgress,
  });
}
