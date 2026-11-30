import test from "node:test";
import assert from "node:assert/strict";
import { deflateRawSync } from "node:zlib";

import { createZipArchiveReader, parseZipBytes } from "../module/scripts/domain/builder/zip-core.mjs";

/**
 * Build a valid ZIP archive byte array (`Uint8Array`) for pure-ESM `zip-core` tests.
 * @param {Array<{ name: string, data: Uint8Array, method?: number, utf8Flag?: boolean }>} items
 */
function buildZipBytes(items) {
  const encoder = new TextEncoder();
  const chunks = [];
  const cdChunks = [];
  let offset = 0;

  for (const item of items) {
    const nameBytes = encoder.encode(item.name);
    const raw = item.data;
    const method = item.method ?? 8;
    const compressed = method === 0 ? raw : new Uint8Array(deflateRawSync(raw));
    const flags = item.utf8Flag === false ? 0 : 0x0800;

    const local = new Uint8Array(30);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, flags, true);
    lv.setUint16(8, method, true);
    lv.setUint32(18, compressed.length, true);
    lv.setUint32(22, raw.length, true);
    lv.setUint16(26, nameBytes.length, true);
    chunks.push(local, nameBytes, compressed);

    const cd = new Uint8Array(46);
    const cv = new DataView(cd.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, flags, true);
    cv.setUint16(10, method, true);
    cv.setUint32(20, compressed.length, true);
    cv.setUint32(24, raw.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    cdChunks.push(cd, nameBytes);

    offset += local.length + nameBytes.length + compressed.length;
  }

  const cdLen = cdChunks.reduce((sum, c) => sum + c.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, items.length, true);
  ev.setUint16(10, items.length, true);
  ev.setUint32(12, cdLen, true);
  ev.setUint32(16, offset, true);

  const all = [...chunks, ...cdChunks, eocd];
  const out = new Uint8Array(all.reduce((s, c) => s + c.length, 0));
  let cursor = 0;
  for (const part of all) {
    out.set(part, cursor);
    cursor += part.length;
  }
  return out;
}

test("zip-core parses stored, deflated, empty-deflated, BOM JSON, and UTF-8 Chinese entries via DecompressionStream", async () => {
  const encoder = new TextEncoder();
  const payload = { item: [{ name: "焰舌", ENG_name: "Flame Tongue", source: "DMG" }] };
  const zipBytes = buildZipBytes([
    { name: "data/items/魔法物品.json", data: encoder.encode(`\uFEFF${JSON.stringify(payload)}`), method: 8 },
    { name: "data/empty.txt", data: new Uint8Array(0), method: 8 },
    { name: "data/stored.txt", data: encoder.encode("stored-ok"), method: 0 },
    { name: "data/items/", data: new Uint8Array(0), method: 0 },
  ]);

  const archive = await parseZipBytes(zipBytes);
  try {
    assert.deepEqual(archive.listEntries(), [
      "data/items/魔法物品.json",
      "data/empty.txt",
      "data/stored.txt",
      "data/items/",
    ]);
    assert.equal(archive.has("data/items/魔法物品.json"), true);
    assert.deepEqual(await archive.readJson("data/items/魔法物品.json"), payload);
    assert.equal(await archive.readText("data/empty.txt"), "");
    assert.equal(await archive.readText("data/stored.txt"), "stored-ok");
    await assert.rejects(() => archive.readBytes("missing.json"), /not found/i);
    await assert.rejects(() => archive.readBytes("data/items/"), /directory/i);
  } finally {
    await archive.close();
  }
});

test("zip-core rejects invalid archives and reads sliced Uint8Array offsets cleanly", async () => {
  const encoder = new TextEncoder();
  const innerZip = buildZipBytes([{ name: "a.txt", data: encoder.encode("ok"), method: 8 }]);
  const padded = new Uint8Array(innerZip.length + 16);
  padded.set(innerZip, 7);
  const slicedView = padded.subarray(7, 7 + innerZip.length);

  const reader = await createZipArchiveReader({
    size: slicedView.length,
    async readRange(offset, length) {
      return slicedView.subarray(offset, offset + length);
    },
    async close() {},
  });
  assert.equal(await reader.readText("a.txt"), "ok");
  await reader.close();

  await assert.rejects(() => parseZipBytes(new Uint8Array(10)), /smaller than 22/i);
  await assert.rejects(() => parseZipBytes(new Uint8Array(40)), /not found/i);
});
