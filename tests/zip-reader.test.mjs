import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateRawSync } from "node:zlib";

import { openZipArchive, parseZipBuffer } from "../tools/lib/zip-reader.mjs";

/**
 * Build a minimal valid ZIP buffer for testing stored (0) and deflated (8) entries.
 * @param {Array<{ name: string, data: Buffer, method?: number, utf8Flag?: boolean }>} items
 */
function buildZipBuffer(items) {
  const localParts = [];
  const cdParts = [];
  let offset = 0;

  for (const item of items) {
    const nameBuf = Buffer.from(item.name, "utf8");
    const raw = item.data;
    const method = item.method ?? 8;
    const compressed = method === 0 ? raw : deflateRawSync(raw);
    const flags = item.utf8Flag === false ? 0 : 0x0800;

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(flags, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);

    localParts.push(local, nameBuf, compressed);

    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(flags, 8);
    cd.writeUInt16LE(method, 10);
    cd.writeUInt32LE(compressed.length, 20);
    cd.writeUInt32LE(raw.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt32LE(offset, 42);

    cdParts.push(cd, nameBuf);
    offset += local.length + nameBuf.length + compressed.length;
  }

  const cdBuf = Buffer.concat(cdParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(items.length, 8);
  eocd.writeUInt16LE(items.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...localParts, cdBuf, eocd]);
}

test("zip-reader reads stored, deflated, BOM, and UTF-8 Chinese filenames", async () => {
  const payload = { spell: [{ name: "神恩", ENG_name: "Divine Favor", source: "PHB" }] };
  const bomJson = Buffer.from(`\uFEFF${JSON.stringify(payload)}`, "utf8");
  const plainText = Buffer.from("hello stored", "utf8");

  const zipBuf = buildZipBuffer([
    { name: "data/spells/法术.json", data: bomJson, method: 8 },
    { name: "data/readme.txt", data: plainText, method: 0 },
    { name: "data/", data: Buffer.alloc(0), method: 0 },
  ]);

  const mem = await parseZipBuffer(zipBuf);
  assert.deepEqual(mem.listEntries(), ["data/spells/法术.json", "data/readme.txt", "data/"]);
  assert.equal(mem.has("data/spells/法术.json"), true);
  assert.deepEqual(await mem.readJson("data/spells/法术.json"), payload);
  assert.equal(await mem.readText("data/readme.txt"), "hello stored");
  await assert.rejects(() => mem.readBuffer("missing.json"), /not found/i);
  await assert.rejects(() => mem.readBuffer("data/"), /directory/i);
  await mem.close();

  const dir = await mkdtemp(join(tmpdir(), "nep-zip-"));
  try {
    const zipPath = join(dir, "sample.zip");
    await writeFile(zipPath, zipBuf);
    const disk = await openZipArchive(zipPath);
    try {
      assert.deepEqual(await disk.readJson("data/spells/法术.json"), payload);
    } finally {
      await disk.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("zip-reader rejects corrupt buffers and unsupported compression methods", async () => {
  await assert.rejects(() => parseZipBuffer(Buffer.from("not a zip")), /smaller than 22|not found/i);
  await assert.rejects(() => parseZipBuffer(Buffer.alloc(32)), /not found/i);

  const badMethodZip = buildZipBuffer([
    { name: "bad.json", data: Buffer.from("{}"), method: 0 },
  ]);
  // Patch Central Directory method field at EOCD->cdOffset + 10 to unsupported method 99
  const cdOffset = badMethodZip.readUInt32LE(badMethodZip.length - 6);
  badMethodZip.writeUInt16LE(99, cdOffset + 10);

  const archive = await parseZipBuffer(badMethodZip);
  await assert.rejects(() => archive.readBuffer("bad.json"), /unsupported zip compression method 99/i);
});
