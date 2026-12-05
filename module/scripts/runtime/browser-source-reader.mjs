// @ts-check

/** @typedef {import('../../../types/foundry-dnd5e.d.ts').BrowserFileLike} BrowserFileLike */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').ChineseSourceSelectionSummary} ChineseSourceSelectionSummary */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').DirectoryHandleLike} DirectoryHandleLike */
/** @typedef {import('../../../types/snapshot.d.ts').VirtualSourceFS} VirtualSourceFS */

const OURS_DIRECT_JSON_RE = /^ours\/(?:(?:brew|foundry|sidedata|side-data)\/[^/]+|(?:foundry|sidedata|side-data))\.json$/i;

/**
 * Normalize a browser-provided relative path into forward-slash canonical form without leading `./` or `/`.
 * @param {string} rawPath
 * @returns {string}
 */
export function normalizeBrowserPath(rawPath) {
  return String(rawPath ?? "")
    .replace(/\\/g, "/")
    .replace(/^(?:\.\/)+/, "")
    .replace(/^\/+/, "")
    .replace(/\/+/g, "/");
}

/**
 * Detect common directory root prefix for a browser `FileList` selection containing `site.zip`
 * (supports choosing either `5etools-local/` directly or a parent folder wrapping it).
 * @param {readonly { path: string, file: BrowserFileLike }[]} normalizedEntries
 * @returns {string}
 */
function resolveSelectionRootPrefix(normalizedEntries) {
  const siteCandidates = normalizedEntries
    .map(item => item.path)
    .filter(path => path === "site.zip" || path.endsWith("/site.zip"))
    .sort((a, b) => a.length - b.length || (a < b ? -1 : a > b ? 1 : 0));

  if (siteCandidates.length > 0) {
    const best = siteCandidates[0];
    return best === "site.zip" ? "" : best.slice(0, best.length - "site.zip".length);
  }

  const slashSegments = new Set();
  let allHaveSlash = normalizedEntries.length > 0;
  for (const { path } of normalizedEntries) {
    const slashIdx = path.indexOf("/");
    if (slashIdx <= 0) {
      allHaveSlash = false;
      break;
    }
    slashSegments.add(path.slice(0, slashIdx + 1));
    if (slashSegments.size > 1) break;
  }
  if (allHaveSlash && slashSegments.size === 1) {
    return [...slashSegments][0];
  }
  return "";
}

/**
 * Build normalized relative path map (`Map<relPath, BrowserFileLike>`) and human label from picked files.
 * @param {Iterable<BrowserFileLike> | null | undefined} files
 * @returns {{ label: string, rootPrefix: string, relMap: Map<string, BrowserFileLike> }}
 */
function indexSelectedFiles(files) {
  const rawList = files ? Array.from(files) : [];
  /** @type {Array<{ path: string, file: BrowserFileLike }>} */
  const normalizedEntries = [];
  for (const file of rawList) {
    if (!file || typeof file.name !== "string") continue;
    const rawRel = typeof file.webkitRelativePath === "string" && file.webkitRelativePath.trim()
      ? file.webkitRelativePath
      : file.name;
    const path = normalizeBrowserPath(rawRel);
    if (!path) continue;
    normalizedEntries.push({ path, file });
  }

  const rootPrefix = resolveSelectionRootPrefix(normalizedEntries);
  /** @type {Map<string, BrowserFileLike>} */
  const relMap = new Map();
  for (const { path, file } of normalizedEntries) {
    if (rootPrefix && !path.startsWith(rootPrefix)) continue;
    const relPath = rootPrefix ? path.slice(rootPrefix.length) : path;
    if (relPath && !relMap.has(relPath)) {
      relMap.set(relPath, file);
    }
  }

  const cleanPrefix = rootPrefix.replace(/\/+$/, "");
  const label = cleanPrefix
    ? (cleanPrefix.split("/").pop() || cleanPrefix)
    : "local-folder";

  return { label, rootPrefix, relMap };
}

/**
 * Inspect a browser directory selection (`FileList` / `File[]`) synchronously without decoding ZIP bytes.
 * @param {Iterable<BrowserFileLike> | null | undefined} files
 * @returns {ChineseSourceSelectionSummary}
 */
export function inspectSelectedChineseFiles(files) {
  const { label, rootPrefix, relMap } = indexSelectedFiles(files);
  const hasSiteZip = relMap.has("site.zip");
  const hasBrewManifest = relMap.has("brew/manifest.json");

  let brewFileCount = 0;
  let oursFileCount = 0;
  for (const relPath of relMap.keys()) {
    if (relPath.startsWith("brew/") && relPath !== "brew/manifest.json") {
      brewFileCount += 1;
    } else if (OURS_DIRECT_JSON_RE.test(relPath)) {
      oursFileCount += 1;
    }
  }

  return {
    valid: hasSiteZip,
    label,
    rootPrefix,
    hasSiteZip,
    hasBrewManifest,
    brewFileCount,
    oursFileCount,
    totalFiles: relMap.size,
  };
}

/**
 * Wrap a browser `<input type="file" webkitdirectory>` selection as a pure `VirtualSourceFS`.
 * @param {Iterable<BrowserFileLike>} files
 * @returns {VirtualSourceFS}
 */
export function createBrowserFileListFS(files) {
  const { label, relMap } = indexSelectedFiles(files);

  /** @param {string} relPath */
  function requireFile(relPath) {
    const clean = normalizeBrowserPath(relPath);
    const file = relMap.get(clean);
    if (!file) {
      throw new Error(`Missing selected source file "${clean}" in "${label}".`);
    }
    return file;
  }

  return {
    label,
    async hasFile(relPath) {
      return relMap.has(normalizeBrowserPath(relPath));
    },
    async readText(relPath) {
      const file = requireFile(relPath);
      return file.text();
    },
    async readBytes(relPath) {
      const file = requireFile(relPath);
      return new Uint8Array(await file.arrayBuffer());
    },
    async listJsonFiles(relDir) {
      const cleanDir = normalizeBrowserPath(relDir).replace(/\/+$/, "");
      const prefix = cleanDir ? `${cleanDir}/` : "";
      const out = [];
      for (const relPath of relMap.keys()) {
        if (!relPath.startsWith(prefix)) continue;
        const rest = relPath.slice(prefix.length);
        if (!rest.includes("/") && rest.toLowerCase().endsWith(".json")) {
          out.push(relPath);
        }
      }
      return out.sort();
    },
  };
}

/**
 * Determine whether a File System Access API error represents a missing file or directory.
 * @param {unknown} error
 * @returns {boolean}
 */
function isNotFoundHandleError(error) {
  if (!error || typeof error !== "object") return false;
  const err = /** @type {{ name?: unknown, code?: unknown, message?: unknown }} */ (error);
  if (err.name === "NotFoundError" || err.name === "TypeMismatchError" || err.code === "ENOENT") {
    return true;
  }
  return typeof err.message === "string" && /not found|enoent|no such file/i.test(err.message);
}

/**
 * Wrap a Chromium File System Access API `FileSystemDirectoryHandle` as a `VirtualSourceFS`.
 * Automatically drills into `5etools-local/` (or `local-5etools/5etools-local/`) if the user picked an outer wrapper folder.
 * @param {DirectoryHandleLike} dirHandle
 * @returns {VirtualSourceFS}
 */
export function createDirectoryHandleFS(dirHandle) {
  let effectiveRoot = dirHandle;
  let rootChecked = false;
  let effectiveLabel = dirHandle?.name || "local-folder";

  async function resolveRoot() {
    if (rootChecked) return effectiveRoot;
    rootChecked = true;
    if (typeof dirHandle?.getFileHandle === "function") {
      try {
        await dirHandle.getFileHandle("site.zip");
        return effectiveRoot;
      } catch (error) {
        if (!isNotFoundHandleError(error)) throw error;
      }
      if (typeof dirHandle.getDirectoryHandle === "function") {
        for (const segments of [["5etools-local"], ["local-5etools", "5etools-local"]]) {
          try {
            /** @type {DirectoryHandleLike | null} */
            let nested = dirHandle;
            for (const seg of segments) {
              if (!nested || typeof nested.getDirectoryHandle !== "function") {
                nested = null;
                break;
              }
              nested = await nested.getDirectoryHandle(seg);
            }
            if (nested && typeof nested.getFileHandle === "function") {
              await nested.getFileHandle("site.zip");
              effectiveRoot = nested;
              effectiveLabel = nested.name || effectiveLabel;
              return effectiveRoot;
            }
          } catch (error) {
            if (!isNotFoundHandleError(error)) throw error;
          }
        }
      }
    }
    return effectiveRoot;
  }

  /** @param {string} relPath */
  async function resolveFile(relPath) {
    const clean = normalizeBrowserPath(relPath);
    if (!clean) return null;
    const parts = clean.split("/").filter(Boolean);
    const fileName = parts.pop();
    if (!fileName) return null;

    let current = await resolveRoot();
    for (const seg of parts) {
      if (typeof current.getDirectoryHandle !== "function") return null;
      try {
        current = await current.getDirectoryHandle(seg);
      } catch (error) {
        if (isNotFoundHandleError(error)) return null;
        throw error;
      }
    }
    if (typeof current.getFileHandle !== "function") return null;
    try {
      const handle = await current.getFileHandle(fileName);
      return await handle.getFile();
    } catch (error) {
      if (isNotFoundHandleError(error)) return null;
      throw error;
    }
  }

  return {
    get label() {
      return effectiveLabel;
    },
    async hasFile(relPath) {
      return Boolean(await resolveFile(relPath));
    },
    async readText(relPath) {
      const file = await resolveFile(relPath);
      if (!file) {
        throw new Error(`Missing source file "${relPath}" in "${effectiveLabel}".`);
      }
      return file.text();
    },
    async readBytes(relPath) {
      const file = await resolveFile(relPath);
      if (!file) {
        throw new Error(`Missing source file "${relPath}" in "${effectiveLabel}".`);
      }
      return new Uint8Array(await file.arrayBuffer());
    },
    async listJsonFiles(relDir) {
      const cleanDir = normalizeBrowserPath(relDir).replace(/\/+$/, "");
      const parts = cleanDir ? cleanDir.split("/").filter(Boolean) : [];
      let current = await resolveRoot();
      for (const seg of parts) {
        if (typeof current.getDirectoryHandle !== "function") return [];
        try {
          current = await current.getDirectoryHandle(seg);
        } catch (error) {
          if (isNotFoundHandleError(error)) return [];
          throw error;
        }
      }
      if (typeof current.values !== "function") return [];
      const prefix = cleanDir ? `${cleanDir}/` : "";
      const out = [];
      for await (const entry of current.values()) {
        if (entry?.kind === "file" && typeof entry.name === "string" && entry.name.toLowerCase().endsWith(".json")) {
          out.push(`${prefix}${entry.name}`);
        }
      }
      return out.sort();
    },
  };
}

/**
 * Read a browser-picked ZIP `File` into bytes + file metadata.
 * @param {BrowserFileLike} file
 * @returns {Promise<{ bytes: Uint8Array, name: string, size: number }>}
 */
export async function readBrowserFileBytes(file) {
  if (!file || typeof file.arrayBuffer !== "function") {
    throw new Error("A valid ZIP file selection is required.");
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  return {
    bytes,
    name: String(file.name || "archive.zip"),
    size: typeof file.size === "number" ? file.size : bytes.byteLength,
  };
}
