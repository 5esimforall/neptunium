// @ts-check

import { createHash } from "node:crypto";
import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { openZipArchive } from "./zip-reader.mjs";

/** @typedef {import('../../types/fiveetools.d.ts').LibraryKind} LibraryKind */
/** @typedef {import('../../types/fiveetools.d.ts').LoadedMonsterRecord} LoadedMonsterRecord */
/** @typedef {import('../../types/fiveetools.d.ts').LoadedSpellRecord} LoadedSpellRecord */
/** @typedef {import('../../types/fiveetools.d.ts').Raw5etoolsBookMeta} Raw5etoolsBookMeta */
/** @typedef {import('../../types/fiveetools.d.ts').Raw5etoolsLegendaryGroup} Raw5etoolsLegendaryGroup */
/** @typedef {import('../../types/fiveetools.d.ts').Raw5etoolsMonster} Raw5etoolsMonster */
/** @typedef {import('../../types/fiveetools.d.ts').Raw5etoolsMonsterTemplate} Raw5etoolsMonsterTemplate */
/** @typedef {import('../../types/fiveetools.d.ts').Raw5etoolsSideDataMonster} Raw5etoolsSideDataMonster */
/** @typedef {import('../../types/fiveetools.d.ts').Raw5etoolsSideDataSpell} Raw5etoolsSideDataSpell */
/** @typedef {import('../../types/fiveetools.d.ts').Raw5etoolsSourceMeta} Raw5etoolsSourceMeta */
/** @typedef {import('../../types/fiveetools.d.ts').Raw5etoolsSpell} Raw5etoolsSpell */
/** @typedef {import('../../types/snapshot.d.ts').SnapshotSourceInfo} SnapshotSourceInfo */

export const DEFAULT_ENGLISH_REPO = "5etools-mirror-3/5etools-src";
export const DEFAULT_ENGLISH_REV = "b9061583536101068b3a59d27e886d1fa664e366";

const VALID_REPO_RE = /^[^/\s]+\/[^/\s]+$/;
const VALID_REV_RE = /^[a-zA-Z0-9._-]+$/;

/**
 * Strip UTF-8 BOM if present and parse JSON text.
 * @param {string} rawText
 * @returns {any}
 */
function parseJsonText(rawText) {
  return JSON.parse(rawText.replace(/^\uFEFF/, ""));
}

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
 * Detect logical prefix inside a ZIP archive containing `relIndexPath` (e.g. `data/spells/index.json`).
 * Supports flat 5etools archives, GitHub archive roots (`5etools-src-<rev>/`), or `plutonium/`.
 * @param {string[]} entryNames
 * @param {string} [relIndexPath]
 * @param {boolean} [required]
 * @returns {string | null}
 */
function detectDataZipPrefix(entryNames, relIndexPath = "data/spells/index.json", required = true) {
  const suffix = `/${relIndexPath}`;
  const candidates = entryNames
    .filter(name => name === relIndexPath || name.endsWith(suffix))
    .sort((a, b) => a.length - b.length);
  if (!candidates.length) {
    if (required) {
      throw new Error(`Could not locate "${relIndexPath}" inside ZIP archive.`);
    }
    return null;
  }
  const match = candidates[0];
  return match.slice(0, match.length - relIndexPath.length);
}

/**
 * Run async tasks over `items` with bounded worker concurrency.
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
      const index = cursor;
      cursor += 1;
      results[index] = await worker(items[index]);
    }
  }

  const workerCount = Math.max(1, Math.min(concurrency, items.length));
  await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
  return results;
}

/**
 * Fetch and parse a JSON file over HTTP(S). Returns null if `optional` and status is 404.
 * @param {string} url
 * @param {typeof fetch} fetchImpl
 * @param {boolean} optional
 * @param {number} timeoutMs
 * @returns {Promise<any>}
 */
async function fetchJson(url, fetchImpl, optional = false, timeoutMs = 45000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, { signal: controller.signal });
    if (optional && response.status === 404) {
      return null;
    }
    if (!response.ok) {
      throw new Error(`Failed to fetch "${url}": HTTP ${response.status}`);
    }
    return parseJsonText(await response.text());
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Merge optional `books.json` and `adventures.json` payloads into a flat `Raw5etoolsBookMeta[]`.
 * @param {any} booksDoc
 * @param {any} advsDoc
 * @returns {Raw5etoolsBookMeta[]}
 */
function combineBookAndAdventureMeta(booksDoc, advsDoc) {
  return /** @type {Raw5etoolsBookMeta[]} */ ([
    ...(Array.isArray(booksDoc?.book) ? booksDoc.book : []),
    ...(Array.isArray(advsDoc?.adventure) ? advsDoc.adventure : []),
  ]);
}

/**
 * Read optional `data/books.json` and `data/adventures.json` from an opened ZIP archive.
 * @param {Awaited<ReturnType<typeof openZipArchive>>} archive
 * @param {string} prefix
 * @returns {Promise<Raw5etoolsBookMeta[]>}
 */
async function readBooksAndAdventuresFromZip(archive, prefix) {
  const booksDoc = archive.has(`${prefix}data/books.json`)
    ? await archive.readJson(`${prefix}data/books.json`)
    : null;
  const advsDoc = archive.has(`${prefix}data/adventures.json`)
    ? await archive.readJson(`${prefix}data/adventures.json`)
    : null;
  return combineBookAndAdventureMeta(booksDoc, advsDoc);
}

/**
 * Collect valid brew `_meta.sources` entries into `target` with their library kind.
 * @param {Array<{ sourceMeta: Raw5etoolsSourceMeta, library: LibraryKind }>} target
 * @param {unknown} sourcesList
 * @param {LibraryKind} library
 */
function collectSourceMetas(target, sourcesList, library) {
  if (!Array.isArray(sourcesList)) return;
  for (const meta of sourcesList) {
    if (meta && typeof meta === "object") {
      target.push({ sourceMeta: /** @type {Raw5etoolsSourceMeta} */ (meta), library });
    }
  }
}

/**
 * Load English 5etools spell data, books metadata, and optional Foundry side-data
 * from either a local ZIP archive or a pinned GitHub repo/rev.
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
export async function loadEnglishSpellSource({
  zipPath = null,
  repo = DEFAULT_ENGLISH_REPO,
  rev = DEFAULT_ENGLISH_REV,
  fetchImpl = fetch,
  concurrency = 6,
} = {}) {
  if (zipPath) {
    const archiveSha256 = await sha256File(zipPath);
    const archive = await openZipArchive(zipPath);
    try {
      const prefix = /** @type {string} */ (detectDataZipPrefix(archive.listEntries(), "data/spells/index.json", true));
      const books = await readBooksAndAdventuresFromZip(archive, prefix);
      const spellIndex = /** @type {Record<string, string>} */ (
        await archive.readJson(`${prefix}data/spells/index.json`)
      );
      const fileNames = [...new Set(Object.values(spellIndex))].sort();
      /** @type {LoadedSpellRecord[]} */
      const entries = [];
      for (const fileName of fileNames) {
        const doc = await archive.readJson(`${prefix}data/spells/${fileName}`);
        for (const raw of doc?.spell ?? []) {
          entries.push({ raw, library: "english", sourceMeta: null });
        }
      }
      const sideDoc = archive.has(`${prefix}data/spells/foundry.json`)
        ? await archive.readJson(`${prefix}data/spells/foundry.json`)
        : null;
      return {
        entries,
        sideData: /** @type {Raw5etoolsSideDataSpell[]} */ (sideDoc?.spell ?? []),
        books,
        meta: {
          kind: "local-zip",
          archivePath: zipPath,
          archiveSha256,
        },
      };
    } finally {
      await archive.close();
    }
  }

  if (!VALID_REPO_RE.test(repo)) {
    throw new Error(`Invalid GitHub repository "${repo}". Expected "owner/repo".`);
  }
  if (!VALID_REV_RE.test(rev)) {
    throw new Error(`Invalid GitHub revision "${rev}".`);
  }

  const baseUrl = `https://raw.githubusercontent.com/${repo}/${rev}`;
  const [booksDoc, advsDoc, spellIndex, sideDoc] = await Promise.all([
    fetchJson(`${baseUrl}/data/books.json`, fetchImpl, true),
    fetchJson(`${baseUrl}/data/adventures.json`, fetchImpl, true),
    fetchJson(`${baseUrl}/data/spells/index.json`, fetchImpl, false),
    fetchJson(`${baseUrl}/data/spells/foundry.json`, fetchImpl, true),
  ]);

  const fileNames = [...new Set(Object.values(/** @type {Record<string, string>} */ (spellIndex)))].sort();
  const spellDocs = await mapWithConcurrency(fileNames, concurrency, fileName =>
    fetchJson(`${baseUrl}/data/spells/${fileName}`, fetchImpl, false),
  );

  /** @type {LoadedSpellRecord[]} */
  const entries = [];
  for (const doc of spellDocs) {
    for (const raw of doc?.spell ?? []) {
      entries.push({ raw, library: "english", sourceMeta: null });
    }
  }

  return {
    entries,
    sideData: /** @type {Raw5etoolsSideDataSpell[]} */ (sideDoc?.spell ?? []),
    books: combineBookAndAdventureMeta(booksDoc, advsDoc),
    meta: {
      kind: "github-pinned",
      repo,
      rev,
    },
  };
}

/**
 * Find matching `_meta.sources` record for a brew entry's `source` code.
 * @param {unknown} sourcesList
 * @param {string} sourceCode
 * @param {string | null} [fallbackEdition]
 * @returns {Raw5etoolsSourceMeta | null}
 */
function findSourceMeta(sourcesList, sourceCode, fallbackEdition = null) {
  const normCode = typeof sourceCode === "string" ? sourceCode.trim().toLowerCase() : "";
  if (Array.isArray(sourcesList)) {
    for (const candidate of sourcesList) {
      if (candidate && typeof candidate === "object") {
        const jsonCode = typeof candidate.json === "string" ? candidate.json.trim().toLowerCase() : "";
        if (jsonCode && jsonCode === normCode) {
          return fallbackEdition && !candidate.edition
            ? { ...candidate, edition: fallbackEdition }
            : candidate;
        }
      }
    }
  }
  return fallbackEdition ? { edition: fallbackEdition } : null;
}

/**
 * Check whether `targetPath` exists and is a directory or file.
 * @param {string} targetPath
 * @returns {Promise<"dir" | "file" | null>}
 */
async function pathKind(targetPath) {
  try {
    const info = await stat(targetPath);
    if (info.isDirectory()) return "dir";
    if (info.isFile()) return "file";
    return null;
  } catch {
    return null;
  }
}

/**
 * Load local Chinese 5etools spells from `site.zip`, `brew/`, and `ours/brew/`.
 * @param {{ chineseDir: string }} options
 * @returns {Promise<{
 *   entries: LoadedSpellRecord[],
 *   books: Raw5etoolsBookMeta[],
 *   sourceMetas: Array<{ sourceMeta: Raw5etoolsSourceMeta, library: LibraryKind }>,
 *   meta: SnapshotSourceInfo,
 * }>}
 */
export async function loadChineseSpellSource({ chineseDir }) {
  const siteZipPath = join(chineseDir, "site.zip");
  if ((await pathKind(siteZipPath)) !== "file") {
    throw new Error(`Missing Chinese site archive at "${siteZipPath}".`);
  }

  /** @type {Array<{ label: string, sha256: string }>} */
  const signatureParts = [];
  const siteZipSha = await sha256File(siteZipPath);
  signatureParts.push({ label: "site.zip", sha256: siteZipSha });

  /** @type {LoadedSpellRecord[]} */
  const entries = [];
  /** @type {Raw5etoolsBookMeta[]} */
  let books = [];
  /** @type {Array<{ sourceMeta: Raw5etoolsSourceMeta, library: LibraryKind }>} */
  const sourceMetas = [];

  const siteArchive = await openZipArchive(siteZipPath);
  try {
    const prefix = /** @type {string} */ (detectDataZipPrefix(siteArchive.listEntries(), "data/spells/index.json", true));
    books = await readBooksAndAdventuresFromZip(siteArchive, prefix);

    const spellIndex = /** @type {Record<string, string>} */ (
      await siteArchive.readJson(`${prefix}data/spells/index.json`)
    );
    const fileNames = [...new Set(Object.values(spellIndex))].sort();
    for (const fileName of fileNames) {
      const doc = await siteArchive.readJson(`${prefix}data/spells/${fileName}`);
      for (const raw of doc?.spell ?? []) {
        entries.push({ raw, library: "official", sourceMeta: null });
      }
    }
  } finally {
    await siteArchive.close();
  }

  const brewDir = join(chineseDir, "brew");
  const brewManifestPath = join(brewDir, "manifest.json");
  if ((await pathKind(brewManifestPath)) === "file") {
    signatureParts.push({ label: "brew/manifest.json", sha256: await sha256File(brewManifestPath) });
    const manifest = parseJsonText(await readFile(brewManifestPath, "utf8"));
    for (const fileMeta of manifest?.files ?? []) {
      if (fileMeta?.ours) continue;
      if (!Array.isArray(fileMeta?.groups) || !fileMeta.groups.includes("spell")) continue;
      const chunkPath = join(brewDir, "spell", String(fileMeta.id));
      const chunkText = (await readFile(chunkPath, "utf8")).replace(/^\uFEFF/, "");
      signatureParts.push({
        label: `brew/spell/${String(fileMeta.id)}`,
        sha256: createHash("sha256").update(chunkText, "utf8").digest("hex"),
      });
      collectSourceMetas(sourceMetas, fileMeta.sources, "third-party");
      const doc = JSON.parse(`{${chunkText}}`);
      for (const raw of /** @type {Raw5etoolsSpell[]} */ (doc?.spell ?? [])) {
        entries.push({
          raw,
          library: "third-party",
          sourceMeta: findSourceMeta(fileMeta.sources, raw?.source, fileMeta.edition ?? null),
        });
      }
    }
  }

  const oursDir = join(chineseDir, "ours", "brew");
  if ((await pathKind(oursDir)) === "dir") {
    const fileNames = (await readdir(oursDir))
      .filter(name => name.endsWith(".json"))
      .sort();
    for (const fileName of fileNames) {
      const fullPath = join(oursDir, fileName);
      signatureParts.push({ label: `ours/brew/${fileName}`, sha256: await sha256File(fullPath) });
      const doc = parseJsonText(await readFile(fullPath, "utf8"));
      const sourcesList = doc?._meta?.sources;
      collectSourceMetas(sourceMetas, sourcesList, "ours");
      for (const raw of /** @type {Raw5etoolsSpell[]} */ (doc?.spell ?? [])) {
        entries.push({
          raw,
          library: "ours",
          sourceMeta: findSourceMeta(sourcesList, raw?.source, null),
        });
      }
    }
  }

  const sigHash = createHash("sha256");
  signatureParts.sort((a, b) => (a.label < b.label ? -1 : a.label > b.label ? 1 : 0));
  for (const part of signatureParts) {
    sigHash.update(`${part.label}:${part.sha256}\n`);
  }

  return {
    entries,
    books,
    sourceMetas,
    meta: {
      kind: "local-5etools-zh",
      dirPath: chineseDir,
      inputSignature: sigHash.digest("hex"),
    },
  };
}

/**
 * Load English 5etools bestiary monsters, templates, legendaryGroups, and optional Foundry side-data
 * from either a local ZIP archive or a pinned GitHub repo/rev.
 * Returns empty collections gracefully if bestiary files are absent in minimal spell fixtures.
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
export async function loadEnglishBestiarySource({
  zipPath = null,
  repo = DEFAULT_ENGLISH_REPO,
  rev = DEFAULT_ENGLISH_REV,
  fetchImpl = fetch,
  concurrency = 6,
} = {}) {
  if (zipPath) {
    const archiveSha256 = await sha256File(zipPath);
    const archive = await openZipArchive(zipPath);
    try {
      const prefix = detectDataZipPrefix(archive.listEntries(), "data/bestiary/index.json", false);
      if (prefix === null) {
        return {
          entries: [],
          templates: [],
          legendaryGroups: [],
          sideData: [],
          books: [],
          meta: { kind: "local-zip", archivePath: zipPath, archiveSha256 },
        };
      }

      const books = await readBooksAndAdventuresFromZip(archive, prefix);
      const bestiaryIndex = /** @type {Record<string, string>} */ (
        await archive.readJson(`${prefix}data/bestiary/index.json`)
      );
      const fileNames = [...new Set(Object.values(bestiaryIndex))].sort();
      /** @type {LoadedMonsterRecord[]} */
      const entries = [];
      for (const fileName of fileNames) {
        const doc = await archive.readJson(`${prefix}data/bestiary/${fileName}`);
        for (const raw of doc?.monster ?? []) {
          entries.push({ raw, library: "english", sourceMeta: null });
        }
      }

      const tplDoc = archive.has(`${prefix}data/bestiary/template.json`)
        ? await archive.readJson(`${prefix}data/bestiary/template.json`)
        : null;
      const legDoc = archive.has(`${prefix}data/bestiary/legendarygroups.json`)
        ? await archive.readJson(`${prefix}data/bestiary/legendarygroups.json`)
        : null;
      const sideDoc = archive.has(`${prefix}data/bestiary/foundry.json`)
        ? await archive.readJson(`${prefix}data/bestiary/foundry.json`)
        : null;

      return {
        entries,
        templates: /** @type {Raw5etoolsMonsterTemplate[]} */ (tplDoc?.monsterTemplate ?? []),
        legendaryGroups: /** @type {Raw5etoolsLegendaryGroup[]} */ (legDoc?.legendaryGroup ?? []),
        sideData: /** @type {Raw5etoolsSideDataMonster[]} */ (sideDoc?.monster ?? []),
        books,
        meta: {
          kind: "local-zip",
          archivePath: zipPath,
          archiveSha256,
        },
      };
    } finally {
      await archive.close();
    }
  }

  if (!VALID_REPO_RE.test(repo)) {
    throw new Error(`Invalid GitHub repository "${repo}". Expected "owner/repo".`);
  }
  if (!VALID_REV_RE.test(rev)) {
    throw new Error(`Invalid GitHub revision "${rev}".`);
  }

  const baseUrl = `https://raw.githubusercontent.com/${repo}/${rev}`;
  const bestiaryIndex = await fetchJson(`${baseUrl}/data/bestiary/index.json`, fetchImpl, true);
  if (!bestiaryIndex || typeof bestiaryIndex !== "object") {
    return {
      entries: [],
      templates: [],
      legendaryGroups: [],
      sideData: [],
      books: [],
      meta: { kind: "github-pinned", repo, rev },
    };
  }

  const [booksDoc, advsDoc, tplDoc, legDoc, sideDoc] = await Promise.all([
    fetchJson(`${baseUrl}/data/books.json`, fetchImpl, true),
    fetchJson(`${baseUrl}/data/adventures.json`, fetchImpl, true),
    fetchJson(`${baseUrl}/data/bestiary/template.json`, fetchImpl, true),
    fetchJson(`${baseUrl}/data/bestiary/legendarygroups.json`, fetchImpl, true),
    fetchJson(`${baseUrl}/data/bestiary/foundry.json`, fetchImpl, true),
  ]);

  const fileNames = [...new Set(Object.values(/** @type {Record<string, string>} */ (bestiaryIndex)))].sort();
  const docs = await mapWithConcurrency(fileNames, concurrency, fileName =>
    fetchJson(`${baseUrl}/data/bestiary/${fileName}`, fetchImpl, false),
  );

  /** @type {LoadedMonsterRecord[]} */
  const entries = [];
  for (const doc of docs) {
    for (const raw of doc?.monster ?? []) {
      entries.push({ raw, library: "english", sourceMeta: null });
    }
  }

  return {
    entries,
    templates: /** @type {Raw5etoolsMonsterTemplate[]} */ (tplDoc?.monsterTemplate ?? []),
    legendaryGroups: /** @type {Raw5etoolsLegendaryGroup[]} */ (legDoc?.legendaryGroup ?? []),
    sideData: /** @type {Raw5etoolsSideDataMonster[]} */ (sideDoc?.monster ?? []),
    books: combineBookAndAdventureMeta(booksDoc, advsDoc),
    meta: {
      kind: "github-pinned",
      repo,
      rev,
    },
  };
}

/**
 * Load local Chinese 5etools bestiary monsters, templates, and legendaryGroups
 * from `site.zip`, `brew/monster/`, and `ours/brew/`.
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
  const siteZipPath = join(chineseDir, "site.zip");
  if ((await pathKind(siteZipPath)) !== "file") {
    throw new Error(`Missing Chinese site archive at "${siteZipPath}".`);
  }

  /** @type {Array<{ label: string, sha256: string }>} */
  const signatureParts = [];
  signatureParts.push({ label: "site.zip", sha256: await sha256File(siteZipPath) });

  /** @type {LoadedMonsterRecord[]} */
  const entries = [];
  /** @type {Raw5etoolsMonsterTemplate[]} */
  const templates = [];
  /** @type {Raw5etoolsLegendaryGroup[]} */
  const legendaryGroups = [];
  /** @type {Raw5etoolsBookMeta[]} */
  let books = [];
  /** @type {Array<{ sourceMeta: Raw5etoolsSourceMeta, library: LibraryKind }>} */
  const sourceMetas = [];

  const siteArchive = await openZipArchive(siteZipPath);
  try {
    const prefix = detectDataZipPrefix(siteArchive.listEntries(), "data/bestiary/index.json", false);
    if (prefix !== null) {
      books = await readBooksAndAdventuresFromZip(siteArchive, prefix);

      const bestiaryIndex = /** @type {Record<string, string>} */ (
        await siteArchive.readJson(`${prefix}data/bestiary/index.json`)
      );
      const fileNames = [...new Set(Object.values(bestiaryIndex))].sort();
      for (const fileName of fileNames) {
        const doc = await siteArchive.readJson(`${prefix}data/bestiary/${fileName}`);
        for (const raw of doc?.monster ?? []) {
          entries.push({ raw, library: "official", sourceMeta: null });
        }
      }

      if (siteArchive.has(`${prefix}data/bestiary/template.json`)) {
        const tplDoc = await siteArchive.readJson(`${prefix}data/bestiary/template.json`);
        templates.push(...(/** @type {Raw5etoolsMonsterTemplate[]} */ (tplDoc?.monsterTemplate ?? [])));
      }
      if (siteArchive.has(`${prefix}data/bestiary/legendarygroups.json`)) {
        const legDoc = await siteArchive.readJson(`${prefix}data/bestiary/legendarygroups.json`);
        legendaryGroups.push(...(/** @type {Raw5etoolsLegendaryGroup[]} */ (legDoc?.legendaryGroup ?? [])));
      }
    }
  } finally {
    await siteArchive.close();
  }

  const brewDir = join(chineseDir, "brew");
  const brewManifestPath = join(brewDir, "manifest.json");
  if ((await pathKind(brewManifestPath)) === "file") {
    signatureParts.push({ label: "brew/manifest.json", sha256: await sha256File(brewManifestPath) });
    const manifest = parseJsonText(await readFile(brewManifestPath, "utf8"));
    for (const fileMeta of manifest?.files ?? []) {
      if (fileMeta?.ours) continue;
      if (!Array.isArray(fileMeta?.groups) || !fileMeta.groups.includes("monster")) continue;
      const chunkPath = join(brewDir, "monster", String(fileMeta.id));
      if ((await pathKind(chunkPath)) !== "file") continue;
      const chunkText = (await readFile(chunkPath, "utf8")).replace(/^\uFEFF/, "");
      signatureParts.push({
        label: `brew/monster/${String(fileMeta.id)}`,
        sha256: createHash("sha256").update(chunkText, "utf8").digest("hex"),
      });
      collectSourceMetas(sourceMetas, fileMeta.sources, "third-party");
      const doc = JSON.parse(`{${chunkText}}`);
      for (const raw of /** @type {Raw5etoolsMonster[]} */ (doc?.monster ?? [])) {
        entries.push({
          raw,
          library: "third-party",
          sourceMeta: findSourceMeta(fileMeta.sources, raw?.source, fileMeta.edition ?? null),
        });
      }
      for (const lg of /** @type {Raw5etoolsLegendaryGroup[]} */ (doc?.legendaryGroup ?? [])) {
        legendaryGroups.push(lg);
      }
    }
  }

  const oursDir = join(chineseDir, "ours", "brew");
  if ((await pathKind(oursDir)) === "dir") {
    const fileNames = (await readdir(oursDir))
      .filter(name => name.endsWith(".json"))
      .sort();
    for (const fileName of fileNames) {
      const fullPath = join(oursDir, fileName);
      signatureParts.push({ label: `ours/brew/${fileName}`, sha256: await sha256File(fullPath) });
      const doc = parseJsonText(await readFile(fullPath, "utf8"));
      const sourcesList = doc?._meta?.sources;
      collectSourceMetas(sourceMetas, sourcesList, "ours");
      for (const raw of /** @type {Raw5etoolsMonster[]} */ (doc?.monster ?? [])) {
        entries.push({
          raw,
          library: "ours",
          sourceMeta: findSourceMeta(sourcesList, raw?.source, null),
        });
      }
      for (const lg of /** @type {Raw5etoolsLegendaryGroup[]} */ (doc?.legendaryGroup ?? [])) {
        legendaryGroups.push(lg);
      }
    }
  }

  const sigHash = createHash("sha256");
  signatureParts.sort((a, b) => (a.label < b.label ? -1 : a.label > b.label ? 1 : 0));
  for (const part of signatureParts) {
    sigHash.update(`${part.label}:${part.sha256}\n`);
  }

  return {
    entries,
    templates,
    legendaryGroups,
    books,
    sourceMetas,
    meta: {
      kind: "local-5etools-zh",
      dirPath: chineseDir,
      inputSignature: sigHash.digest("hex"),
    },
  };
}
