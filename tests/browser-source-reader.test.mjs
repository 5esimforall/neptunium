import test from "node:test";
import assert from "node:assert/strict";
import { deflateRawSync } from "node:zlib";

import { loadChineseDatasetFromFS } from "../module/scripts/domain/builder/source-loader.mjs";
import {
  createBrowserFileListFS,
  createDirectoryHandleFS,
  inspectSelectedChineseFiles,
  normalizeBrowserPath,
  readBrowserFileBytes,
} from "../module/scripts/runtime/browser-source-reader.mjs";

function makeFakeFile(name, webkitRelativePath, data) {
  const bytes = typeof data === "string"
    ? new TextEncoder().encode(data)
    : data instanceof Uint8Array
      ? data
      : new Uint8Array(data);
  return {
    name,
    webkitRelativePath,
    size: bytes.byteLength,
    async text() {
      return new TextDecoder().decode(bytes);
    },
    async arrayBuffer() {
      return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    },
  };
}

function buildTestZipBytes(items) {
  const encoder = new TextEncoder();
  const localParts = [];
  const cdParts = [];
  let offset = 0;

  for (const item of items) {
    const nameBuf = encoder.encode(item.name);
    const raw = encoder.encode(item.text);
    const compressed = new Uint8Array(deflateRawSync(raw));

    const local = new Uint8Array(30);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true);
    lv.setUint16(8, 8, true);
    lv.setUint32(18, compressed.length, true);
    lv.setUint32(22, raw.length, true);
    lv.setUint16(26, nameBuf.length, true);
    localParts.push(local, nameBuf, compressed);

    const cd = new Uint8Array(46);
    const cv = new DataView(cd.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 8, true);
    cv.setUint32(20, compressed.length, true);
    cv.setUint32(24, raw.length, true);
    cv.setUint16(28, nameBuf.length, true);
    cv.setUint32(42, offset, true);
    cdParts.push(cd, nameBuf);

    offset += local.length + nameBuf.length + compressed.length;
  }

  const cdLen = cdParts.reduce((s, p) => s + p.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, items.length, true);
  ev.setUint16(10, items.length, true);
  ev.setUint32(12, cdLen, true);
  ev.setUint32(16, offset, true);

  const all = [...localParts, ...cdParts, eocd];
  const out = new Uint8Array(all.reduce((s, p) => s + p.length, 0));
  let pos = 0;
  for (const part of all) {
    out.set(part, pos);
    pos += part.length;
  }
  return out;
}

test("inspectSelectedChineseFiles normalizes direct and wrapper folder selections accurately", () => {
  assert.equal(normalizeBrowserPath(".\\foo//bar\\baz"), "foo/bar/baz");

  const direct = inspectSelectedChineseFiles([
    makeFakeFile("site.zip", "5etools-local/site.zip", "zip"),
    makeFakeFile("manifest.json", "5etools-local/brew/manifest.json", "{}"),
    makeFakeFile("Mod.json", "5etools-local/brew/spell/Mod.json", "frag"),
    makeFakeFile("MySpell.json", "5etools-local/ours/brew/MySpell.json", "{}"),
    makeFakeFile("MySide.json", "5etools-local/ours/foundry/MySide.json", "{}"),
    makeFakeFile("foundry.json", "5etools-local/ours/foundry.json", "{}"),
    makeFakeFile("nested.json", "5etools-local/ours/brew/sub/nested.json", "{}"),
  ]);
  assert.deepEqual(direct, {
    valid: true,
    label: "5etools-local",
    rootPrefix: "5etools-local/",
    hasSiteZip: true,
    hasBrewManifest: true,
    brewFileCount: 1,
    oursFileCount: 3,
    totalFiles: 7,
  });

  const wrapped = inspectSelectedChineseFiles([
    makeFakeFile("README.md", "local-5etools/README.md", "doc"),
    makeFakeFile("site.zip", "local-5etools/5etools-local/site.zip", "zip"),
    makeFakeFile("manifest.json", "local-5etools/5etools-local/brew/manifest.json", "{}"),
  ]);
  assert.equal(wrapped.valid, true);
  assert.equal(wrapped.label, "5etools-local");
  assert.equal(wrapped.rootPrefix, "local-5etools/5etools-local/");
  assert.equal(wrapped.totalFiles, 2);

  const groupedWrapped = inspectSelectedChineseFiles([
    makeFakeFile("README.md", "KuroNeko/local-5etools/README.md", "doc"),
    makeFakeFile("site.zip", "KuroNeko/local-5etools/5etools-local/site.zip", "zip"),
    makeFakeFile("manifest.json", "KuroNeko/local-5etools/5etools-local/brew/manifest.json", "{}"),
  ]);
  assert.equal(groupedWrapped.valid, true);
  assert.equal(groupedWrapped.label, "5etools-local");
  assert.equal(groupedWrapped.rootPrefix, "KuroNeko/local-5etools/5etools-local/");
  assert.equal(groupedWrapped.totalFiles, 2);

  const missing = inspectSelectedChineseFiles([
    makeFakeFile("manifest.json", "broken-folder/brew/manifest.json", "{}"),
  ]);
  assert.equal(missing.valid, false);
  assert.equal(missing.hasSiteZip, false);
  assert.equal(missing.label, "broken-folder");
});

test("createBrowserFileListFS interoperates cleanly with loadChineseDatasetFromFS", async () => {
  const siteZip = buildTestZipBytes([
    { name: "data/books.json", text: JSON.stringify({ book: [{ source: "PHB", name: "玩家手册" }] }) },
    { name: "data/spells/index.json", text: JSON.stringify({ PHB: "spells-phb.json" }) },
    { name: "data/spells/spells-phb.json", text: JSON.stringify({ spell: [{ name: "火球术", ENG_name: "Fireball", source: "PHB", level: 3, school: "V" }] }) },
  ]);

  const files = [
    makeFakeFile("site.zip", "local-5etools/5etools-local/site.zip", siteZip),
    makeFakeFile("manifest.json", "local-5etools/5etools-local/brew/manifest.json", JSON.stringify({
      files: [{ id: "TP.json", ours: false, groups: ["spell"], sources: [{ json: "TP", full: "三方" }] }],
    })),
    makeFakeFile("TP.json", "local-5etools/5etools-local/brew/spell/TP.json", '"spell":[{"name":"三方法术","ENG_name":"Third Spell","source":"TP","level":1,"school":"A"}]'),
    makeFakeFile("Ours.json", "local-5etools/5etools-local/ours/brew/Ours.json", JSON.stringify({
      _meta: { sources: [{ json: "Ours", full: "自制" }] },
      spell: [{ name: "自家戏法", source: "Ours", level: 0, school: "V" }],
    })),
  ];

  const fsA = createBrowserFileListFS(files);
  const fsB = createBrowserFileListFS([...files].reverse());
  const dataA = await loadChineseDatasetFromFS({ fs: fsA, entityTypes: ["spell"] });
  const dataB = await loadChineseDatasetFromFS({ fs: fsB, entityTypes: ["spell"] });

  assert.equal(dataA.spells.length, 3);
  assert.equal(dataA.meta.inputSignature, dataB.meta.inputSignature);
  assert.equal(fsA.label, "5etools-local");
});

function createMockDirHandle(name, tree) {
  return {
    name,
    kind: "directory",
    async getDirectoryHandle(childName) {
      const entry = tree[childName];
      if (!entry || typeof entry === "string" || entry instanceof Uint8Array) {
        const err = new Error(`Not found dir: ${childName}`);
        err.name = "NotFoundError";
        throw err;
      }
      return createMockDirHandle(childName, entry);
    },
    async getFileHandle(fileName) {
      const entry = tree[fileName];
      if (entry === undefined || (typeof entry === "object" && !(entry instanceof Uint8Array))) {
        const err = new Error(`Not found file: ${fileName}`);
        err.name = "NotFoundError";
        throw err;
      }
      return {
        kind: "file",
        name: fileName,
        async getFile() {
          return makeFakeFile(fileName, fileName, entry);
        },
      };
    },
    async *values() {
      for (const [k, v] of Object.entries(tree)) {
        if (typeof v === "string" || v instanceof Uint8Array) {
          yield {
            kind: "file",
            name: k,
            async getFile() {
              return makeFakeFile(k, k, v);
            },
          };
        } else {
          yield createMockDirHandle(k, v);
        }
      }
    },
  };
}

test("createDirectoryHandleFS drills into nested 5etools-local folder and readBrowserFileBytes reads ZIP bytes", async () => {
  const rootHandle = createMockDirHandle("local-5etools", {
    "5etools-local": {
      "site.zip": new Uint8Array([80, 75, 5, 6]),
      ours: {
        brew: {
          "a.json": '{"spell":[]}',
          nested: { "skip.json": "{}" },
        },
      },
    },
  });

  const fs = createDirectoryHandleFS(rootHandle);
  assert.equal(await fs.hasFile("site.zip"), true);
  assert.equal(await fs.hasFile("does-not-exist.json"), false);
  assert.deepEqual(Array.from(await fs.readBytes("site.zip")), [80, 75, 5, 6]);
  assert.deepEqual(await fs.listJsonFiles("ours/brew"), ["ours/brew/a.json"]);
  assert.equal(fs.label, "5etools-local");

  const outerGroupHandle = createMockDirHandle("KuroNeko", {
    "local-5etools": {
      "5etools-local": {
        "site.zip": new Uint8Array([80, 75, 5, 6]),
      },
    },
  });
  const outerFs = createDirectoryHandleFS(outerGroupHandle);
  assert.equal(await outerFs.hasFile("site.zip"), true);
  assert.equal(outerFs.label, "5etools-local");

  const missingOuterHandle = createMockDirHandle("KuroNeko", {
    "local-5etools": {
      "5etools-local": {
        "README.md": "no site zip",
      },
    },
  });
  const missingOuterFs = createDirectoryHandleFS(missingOuterHandle);
  assert.equal(await missingOuterFs.hasFile("site.zip"), false);
  assert.equal(missingOuterFs.label, "KuroNeko");

  const zipData = await readBrowserFileBytes(makeFakeFile("english.zip", "english.zip", new Uint8Array([1, 2, 3])));
  assert.equal(zipData.name, "english.zip");
  assert.equal(zipData.size, 3);
  assert.deepEqual(Array.from(zipData.bytes), [1, 2, 3]);
  await assert.rejects(() => readBrowserFileBytes(null), /ZIP/i);
});
