// @ts-check

import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const root = fileURLToPath(new URL("../", import.meta.url));

/** CLDR plural variants other than the shared `.other` fallback (`NEPTUNIUM.Count.Effects.one`). */
const PLURAL_VARIANT_KEY = /\.(?:zero|one|two|few|many)$/;

/**
 * Select the i18n keys every language must share. Plural variants other than `.other` exist only in languages
 * whose plural rules select them (Chinese uses `.other` alone), so each variant must instead have an `.other`
 * sibling in its own file.
 * @param {Iterable<string>} keys
 * @param {string} langPath
 * @returns {Set<string>}
 */
export function sharedI18nKeys(keys, langPath) {
  const all = new Set(keys);
  /** @type {Set<string>} */
  const shared = new Set();
  for (const key of all) {
    if (!PLURAL_VARIANT_KEY.test(key)) {
      shared.add(key);
    } else if (!all.has(key.replace(PLURAL_VARIANT_KEY, ".other"))) {
      throw new Error(`Plural variant "${key}" in ${langPath} has no ".other" fallback`);
    }
  }
  return shared;
}

/**
 * Read and validate module manifests in this project.
 * @returns {Promise<Array<{ directory: string, manifest: Record<string, any> }>>}
 */
export async function readModules() {
  const directory = join(root, "module");
  const manifest = JSON.parse(await readFile(join(directory, "module.json"), "utf8"));
  if (manifest.id !== "neptunium") {
    throw new Error(`Expected module id "neptunium", got "${String(manifest.id)}"`);
  }
  if (!/^\d+\.\d+\.\d+$/.test(manifest.version)) {
    throw new Error(`Invalid module version "${String(manifest.version)}"`);
  }
  for (const file of manifest.esmodules ?? []) {
    if (typeof file !== "string" || file.startsWith("/") || file.split("/").includes("..")) {
      throw new Error(`Invalid module entry path "${String(file)}"`);
    }
    const info = await stat(join(directory, file));
    if (!info.isFile()) {
      throw new Error(`Missing module entry "${file}"`);
    }
  }
  for (const entry of manifest.languages ?? []) {
    const file = entry?.path;
    if (typeof file !== "string" || file.startsWith("/") || file.split("/").includes("..")) {
      throw new Error(`Invalid language path "${String(file)}"`);
    }
    const info = await stat(join(directory, file));
    if (!info.isFile()) {
      throw new Error(`Missing language file "${file}"`);
    }
  }
  return [{ directory, manifest }];
}

/**
 * Recursively yield all file paths inside `directory`.
 * @param {string} directory
 * @returns {AsyncGenerator<string>}
 */
export async function* files(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const fullPath = join(directory, entry.name);
    if (entry.isDirectory()) {
      yield* files(fullPath);
    } else if (entry.isFile()) {
      yield fullPath;
    }
  }
}
