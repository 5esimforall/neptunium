// @ts-check

import { open } from "node:fs/promises";
import { inflateRawSync } from "node:zlib";

const SIG_LOCAL_FILE = 0x04034b50;
const SIG_CENTRAL_DIR = 0x02014b50;
const SIG_EOCD = 0x06054b50;
const MAX_EOCD_SEARCH = 22 + 65535;
const UTF8_FLAG = 0x0800;

/**
 * @typedef {{
 *   name: string,
 *   method: number,
 *   compressedSize: number,
 *   uncompressedSize: number,
 *   localHeaderOffset: number,
 *   isDirectory: boolean,
 * }} ZipEntryMeta
 */

/**
 * @typedef {{
 *   size: number,
 *   readRange(offset: number, length: number): Promise<Buffer>,
 *   close(): Promise<void>,
 * }} ZipByteSource
 */

/**
 * Decode a ZIP entry filename buffer as UTF-8 or Latin-1 fallback.
 * @param {Buffer} nameBytes
 * @param {number} flags
 * @returns {string}
 */
function decodeEntryName(nameBytes, flags) {
  if (flags & UTF8_FLAG) {
    return nameBytes.toString("utf8");
  }
  const utf8 = nameBytes.toString("utf8");
  return utf8.includes("\uFFFD") ? nameBytes.toString("latin1") : utf8;
}

/**
 * Locate End-of-Central-Directory record from the tail of the ZIP byte source.
 * @param {ZipByteSource} source
 * @returns {Promise<{ entryCount: number, cdSize: number, cdOffset: number }>}
 */
async function readEocd(source) {
  if (source.size < 22) {
    throw new Error("Invalid ZIP archive: file is smaller than 22 bytes.");
  }

  const tailLen = Math.min(source.size, MAX_EOCD_SEARCH);
  const tailOffset = source.size - tailLen;
  const tail = await source.readRange(tailOffset, tailLen);

  for (let pos = tail.length - 22; pos >= 0; pos -= 1) {
    if (tail.readUInt32LE(pos) !== SIG_EOCD) continue;

    const commentLen = tail.readUInt16LE(pos + 20);
    if (pos + 22 + commentLen !== tail.length) continue;

    const diskNumber = tail.readUInt16LE(pos + 4);
    const cdDisk = tail.readUInt16LE(pos + 6);
    const entryCountDisk = tail.readUInt16LE(pos + 8);
    const entryCount = tail.readUInt16LE(pos + 10);
    const cdSize = tail.readUInt32LE(pos + 12);
    const cdOffset = tail.readUInt32LE(pos + 16);

    if (
      diskNumber !== 0
      || cdDisk !== 0
      || entryCountDisk !== entryCount
      || entryCount === 0xffff
      || cdSize === 0xffffffff
      || cdOffset === 0xffffffff
    ) {
      throw new Error("Unsupported multi-disk or ZIP64 archive.");
    }

    if (cdOffset + cdSize > tailOffset + pos) {
      throw new Error("Corrupt ZIP archive: Central Directory extends past EOCD.");
    }

    return { entryCount, cdSize, cdOffset };
  }

  throw new Error("Invalid ZIP archive: End of Central Directory signature not found.");
}

/**
 * Parse Central Directory records into a lookup map keyed by entry name.
 * @param {ZipByteSource} source
 * @returns {Promise<Map<string, ZipEntryMeta>>}
 */
async function readCentralDirectory(source) {
  const { entryCount, cdSize, cdOffset } = await readEocd(source);
  const cdBuf = await source.readRange(cdOffset, cdSize);
  /** @type {Map<string, ZipEntryMeta>} */
  const entries = new Map();

  let offset = 0;
  for (let i = 0; i < entryCount; i += 1) {
    if (offset + 46 > cdBuf.length || cdBuf.readUInt32LE(offset) !== SIG_CENTRAL_DIR) {
      throw new Error(`Corrupt ZIP Central Directory at record ${i}.`);
    }

    const flags = cdBuf.readUInt16LE(offset + 8);
    const method = cdBuf.readUInt16LE(offset + 10);
    const compressedSize = cdBuf.readUInt32LE(offset + 20);
    const uncompressedSize = cdBuf.readUInt32LE(offset + 24);
    const nameLen = cdBuf.readUInt16LE(offset + 28);
    const extraLen = cdBuf.readUInt16LE(offset + 30);
    const commentLen = cdBuf.readUInt16LE(offset + 32);
    const localHeaderOffset = cdBuf.readUInt32LE(offset + 42);

    const recordEnd = offset + 46 + nameLen + extraLen + commentLen;
    if (recordEnd > cdBuf.length) {
      throw new Error(`Corrupt ZIP Central Directory entry bounds at record ${i}.`);
    }

    const name = decodeEntryName(cdBuf.subarray(offset + 46, offset + 46 + nameLen), flags);
    entries.set(name, {
      name,
      method,
      compressedSize,
      uncompressedSize,
      localHeaderOffset,
      isDirectory: name.endsWith("/"),
    });
    offset = recordEnd;
  }

  return entries;
}

/**
 * Build a ZIP archive reader API over an abstracted byte source.
 * @param {ZipByteSource} source
 */
async function createArchiveReader(source) {
  const entries = await readCentralDirectory(source);

  /** @param {string} name */
  function has(name) {
    return entries.has(name);
  }

  /** @returns {string[]} */
  function listEntries() {
    return [...entries.keys()];
  }

  /**
   * Read and decompress an entry as a Buffer.
   * @param {string} name
   * @returns {Promise<Buffer>}
   */
  async function readBuffer(name) {
    const meta = entries.get(name);
    if (!meta) {
      throw new Error(`ZIP entry not found: "${name}"`);
    }
    if (meta.isDirectory) {
      throw new Error(`Cannot read directory ZIP entry as file: "${name}"`);
    }
    if (meta.method !== 0 && meta.method !== 8) {
      throw new Error(`Unsupported ZIP compression method ${meta.method} for "${name}"`);
    }

    const localHeader = await source.readRange(meta.localHeaderOffset, 30);
    if (localHeader.length < 30 || localHeader.readUInt32LE(0) !== SIG_LOCAL_FILE) {
      throw new Error(`Corrupt ZIP local file header for "${name}"`);
    }

    const lfNameLen = localHeader.readUInt16LE(26);
    const lfExtraLen = localHeader.readUInt16LE(28);
    const dataOffset = meta.localHeaderOffset + 30 + lfNameLen + lfExtraLen;
    if (dataOffset + meta.compressedSize > source.size) {
      throw new Error(`ZIP entry data out of bounds for "${name}"`);
    }

    const compressed = await source.readRange(dataOffset, meta.compressedSize);
    const out = meta.method === 0 ? compressed : inflateRawSync(compressed);
    if (out.length !== meta.uncompressedSize) {
      throw new Error(
        `ZIP uncompressed size mismatch for "${name}": expected ${meta.uncompressedSize}, got ${out.length}`,
      );
    }
    return out;
  }

  /**
   * Read an entry as UTF-8 text (stripping optional UTF-8 BOM).
   * @param {string} name
   * @returns {Promise<string>}
   */
  async function readText(name) {
    return (await readBuffer(name)).toString("utf8").replace(/^\uFEFF/, "");
  }

  /**
   * Read and parse a JSON entry.
   * @param {string} name
   * @returns {Promise<any>}
   */
  async function readJson(name) {
    return JSON.parse(await readText(name));
  }

  return {
    listEntries,
    has,
    readBuffer,
    readText,
    readJson,
    close: () => source.close(),
  };
}

/**
 * Parse an in-memory ZIP buffer.
 * @param {Buffer | Uint8Array} input
 */
export async function parseZipBuffer(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input);
  /** @type {ZipByteSource} */
  const source = {
    size: buf.length,
    async readRange(offset, length) {
      return buf.subarray(offset, offset + length);
    },
    async close() {},
  };
  return createArchiveReader(source);
}

/**
 * Open a ZIP file on disk for random-access entry reads.
 * Callers should invoke `await archive.close()` when finished.
 * @param {string} filePath
 */
export async function openZipArchive(filePath) {
  const handle = await open(filePath, "r");
  try {
    const fileStats = await handle.stat();
    /** @type {ZipByteSource} */
    const source = {
      size: fileStats.size,
      async readRange(offset, length) {
        const buf = Buffer.alloc(length);
        let total = 0;
        while (total < length) {
          const { bytesRead } = await handle.read(buf, total, length - total, offset + total);
          if (bytesRead === 0) break;
          total += bytesRead;
        }
        return total === length ? buf : buf.subarray(0, total);
      },
      close: () => handle.close(),
    };
    return await createArchiveReader(source);
  } catch (error) {
    await handle.close();
    throw error;
  }
}
