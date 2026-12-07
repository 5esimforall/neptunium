// @ts-check

import { open } from "node:fs/promises";
import { inflateRawSync } from "node:zlib";

const SIG_LOCAL_FILE = 0x04034b50;
const SIG_CENTRAL_DIR = 0x02014b50;
const SIG_EOCD = 0x06054b50;
const MAX_EOCD_SEARCH = 22 + 65535;
const UTF8_FLAG = 0x0800;

const UTF8_DECODER = new TextDecoder("utf-8");
const LATIN1_DECODER = new TextDecoder("latin1");

/**
 * @typedef {{
 *   size: number,
 *   readRange(offset: number, length: number): Promise<Uint8Array>,
 *   close(): Promise<void>,
 * }} ZipByteSource
 */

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
 * @param {Uint8Array} bytes
 * @returns {DataView}
 */
function viewOf(bytes) {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

/**
 * @param {Uint8Array} nameBytes
 * @param {number} flags
 * @returns {string}
 */
function decodeEntryName(nameBytes, flags) {
  if (flags & UTF8_FLAG) {
    return UTF8_DECODER.decode(nameBytes);
  }
  const utf8 = UTF8_DECODER.decode(nameBytes);
  return utf8.includes("\uFFFD") ? LATIN1_DECODER.decode(nameBytes) : utf8;
}

/**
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
  const view = viewOf(tail);

  for (let pos = tail.length - 22; pos >= 0; pos -= 1) {
    if (view.getUint32(pos, true) !== SIG_EOCD) continue;

    const commentLen = view.getUint16(pos + 20, true);
    if (pos + 22 + commentLen !== tail.length) continue;

    const diskNumber = view.getUint16(pos + 4, true);
    const cdDisk = view.getUint16(pos + 6, true);
    const entryCountDisk = view.getUint16(pos + 8, true);
    const entryCount = view.getUint16(pos + 10, true);
    const cdSize = view.getUint32(pos + 12, true);
    const cdOffset = view.getUint32(pos + 16, true);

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
 * @param {ZipByteSource} source
 * @returns {Promise<Map<string, ZipEntryMeta>>}
 */
async function readCentralDirectory(source) {
  const { entryCount, cdSize, cdOffset } = await readEocd(source);
  const cdBuf = await source.readRange(cdOffset, cdSize);
  const view = viewOf(cdBuf);
  /** @type {Map<string, ZipEntryMeta>} */
  const entries = new Map();

  let offset = 0;
  for (let i = 0; i < entryCount; i += 1) {
    if (offset + 46 > cdBuf.length || view.getUint32(offset, true) !== SIG_CENTRAL_DIR) {
      throw new Error(`Corrupt ZIP Central Directory at record ${i}.`);
    }

    const flags = view.getUint16(offset + 8, true);
    const method = view.getUint16(offset + 10, true);
    const compressedSize = view.getUint32(offset + 20, true);
    const uncompressedSize = view.getUint32(offset + 24, true);
    const nameLen = view.getUint16(offset + 28, true);
    const extraLen = view.getUint16(offset + 30, true);
    const commentLen = view.getUint16(offset + 32, true);
    const localHeaderOffset = view.getUint32(offset + 42, true);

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
 * @param {ZipByteSource} source
 */
async function createNodeZipReader(source) {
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
   * @param {string} name
   * @returns {Promise<Uint8Array>}
   */
  async function readBytes(name) {
    const meta = entries.get(name);
    if (!meta) throw new Error(`ZIP entry not found: "${name}"`);
    if (meta.isDirectory) throw new Error(`Cannot read directory ZIP entry as file: "${name}"`);
    if (meta.method !== 0 && meta.method !== 8) {
      throw new Error(`Unsupported ZIP compression method ${meta.method} for "${name}"`);
    }

    const localHeader = await source.readRange(meta.localHeaderOffset, 30);
    const headerView = viewOf(localHeader);
    if (localHeader.length < 30 || headerView.getUint32(0, true) !== SIG_LOCAL_FILE) {
      throw new Error(`Corrupt ZIP local file header for "${name}"`);
    }

    const lfNameLen = headerView.getUint16(26, true);
    const lfExtraLen = headerView.getUint16(28, true);
    const dataOffset = meta.localHeaderOffset + 30 + lfNameLen + lfExtraLen;
    if (dataOffset + meta.compressedSize > source.size) {
      throw new Error(`ZIP entry data out of bounds for "${name}"`);
    }

    const compressed = await source.readRange(dataOffset, meta.compressedSize);
    const out = meta.method === 0 ? compressed : inflateRawSync(compressed);
    if (out.length !== meta.uncompressedSize) {
      throw new Error(`ZIP uncompressed size mismatch for "${name}": expected ${meta.uncompressedSize}, got ${out.length}`);
    }
    return out;
  }

  /**
   * @param {string} name
   * @returns {Promise<Buffer>}
   */
  async function readBuffer(name) {
    const bytes = await readBytes(name);
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  /**
   * @param {string} name
   * @returns {Promise<string>}
   */
  async function readText(name) {
    return UTF8_DECODER.decode(await readBytes(name)).replace(/^\uFEFF/, "");
  }

  /**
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
    readBytes,
    readText,
    readJson,
    close: () => source.close(),
  };
}

/**
 * Parse an in-memory ZIP `Buffer` or `Uint8Array`.
 * @param {Buffer | Uint8Array} input
 */
export async function parseZipBuffer(input) {
  const bytes = Buffer.isBuffer(input) ? input : Buffer.from(input);
  /** @type {ZipByteSource} */
  const source = {
    size: bytes.length,
    async readRange(offset, length) {
      return bytes.subarray(offset, offset + length);
    },
    async close() {},
  };
  return createNodeZipReader(source);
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
    return await createNodeZipReader(source);
  } catch (error) {
    await handle.close();
    throw error;
  }
}
