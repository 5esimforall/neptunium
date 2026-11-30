// @ts-check

import { readdir, readFile, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { openZipArchive } from "./zip-reader.mjs";

/** @typedef {import('../../types/snapshot.d.ts').VirtualSourceFS} VirtualSourceFS */

/**
 * Resolve a safe path within `rootDir`, preventing traversal outside the directory.
 * @param {string} rootDir
 * @param {string} relPath
 * @returns {string}
 */
function resolveSafe(rootDir, relPath) {
  const rootAbs = resolve(rootDir);
  const target = resolve(rootAbs, relPath);
  if (target !== rootAbs && !target.startsWith(`${rootAbs}/`) && !target.startsWith(`${rootAbs}\\`)) {
    throw new Error(`Refusing path outside source directory: "${relPath}"`);
  }
  return target;
}

/**
 * Create a `VirtualSourceFS` backed by Node `node:fs/promises` + random-access `openZipArchive`.
 * @param {string} rootDir
 * @returns {VirtualSourceFS}
 */
export function createNodeSourceFS(rootDir) {
  return {
    label: rootDir,
    async hasFile(relPath) {
      try {
        const info = await stat(resolveSafe(rootDir, relPath));
        return info.isFile();
      } catch {
        return false;
      }
    },
    async readText(relPath) {
      return readFile(resolveSafe(rootDir, relPath), "utf8");
    },
    async readBytes(relPath) {
      const buf = await readFile(resolveSafe(rootDir, relPath));
      return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    },
    async openZip(relPath) {
      return openZipArchive(resolveSafe(rootDir, relPath));
    },
    async listJsonFiles(relDir) {
      const targetDir = resolveSafe(rootDir, relDir);
      try {
        const info = await stat(targetDir);
        if (!info.isDirectory()) return [];
        const names = await readdir(targetDir);
        const normRel = relDir.replace(/^\/+|\/+$/g, "");
        return names
          .filter(name => name.endsWith(".json"))
          .sort()
          .map(name => (normRel ? `${normRel}/${name}` : name));
      } catch {
        return [];
      }
    },
  };
}
