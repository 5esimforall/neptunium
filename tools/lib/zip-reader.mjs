// @ts-check

import { open } from "node:fs/promises";
import { inflateRawSync } from "node:zlib";
import { createZipArchiveReader, parseZipBytes } from "../../module/scripts/domain/builder/zip-core.mjs";

/** @typedef {import('../../types/snapshot.d.ts').ZipByteSource} ZipByteSource */

/**
 * Wrap a dual-runtime `ZipArchiveReader` with Node `Buffer` convenience (`readBuffer`).
 * @param {Awaited<ReturnType<typeof createZipArchiveReader>>} reader
 */
function withBufferApi(reader) {
  return {
    listEntries: reader.listEntries,
    has: reader.has,
    /**
     * Read and decompress a ZIP entry as a Node `Buffer`.
     * @param {string} name
     * @returns {Promise<Buffer>}
     */
    async readBuffer(name) {
      const bytes = await reader.readBytes(name);
      return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    },
    readBytes: reader.readBytes,
    readText: reader.readText,
    readJson: reader.readJson,
    close: reader.close,
  };
}

/**
 * Parse an in-memory ZIP `Buffer` or `Uint8Array`.
 * @param {Buffer | Uint8Array} input
 */
export async function parseZipBuffer(input) {
  const bytes = Buffer.isBuffer(input) ? input : Buffer.from(input);
  const reader = await parseZipBytes(bytes, {
    inflateRaw: compressed => inflateRawSync(compressed),
  });
  return withBufferApi(reader);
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
    const reader = await createZipArchiveReader(source, {
      inflateRaw: compressed => inflateRawSync(compressed),
    });
    return withBufferApi(reader);
  } catch (error) {
    await handle.close();
    throw error;
  }
}
