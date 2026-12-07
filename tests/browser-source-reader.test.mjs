import test from "node:test";
import assert from "node:assert/strict";

import { loadUniCorpusFromFS } from "../module/scripts/domain/builder/source-loader.mjs";
import {
  createBrowserFileListFS,
  createDirectoryHandleFS,
  inspectSelectedCorpusFiles,
  normalizeBrowserPath,
} from "../module/scripts/runtime/browser-source-reader.mjs";
import { astP, makeUniRecord } from "./helpers/uni-fixture.mjs";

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

test("inspectSelectedCorpusFiles normalizes direct and wrapper folder selections accurately", () => {
  assert.equal(normalizeBrowserPath(".\\foo//bar\\baz"), "foo/bar/baz");

  const direct = inspectSelectedCorpusFiles([
    makeFakeFile("sources.json", "local-5etools/catalog/sources.json", "[]"),
    makeFakeFile("vocabularies.json", "local-5etools/catalog/vocabularies.json", "{}"),
    makeFakeFile("foundry.json", "local-5etools/integrations/foundry.json", "{}"),
    makeFakeFile("index.json", "local-5etools/entities/spells/index.json", "[]"),
    makeFakeFile("level-3.json", "local-5etools/entities/spells/by-level/level-3.json", "[]"),
    makeFakeFile("recipes.json", "local-5etools/custom/recipes.json", "[]"),
    makeFakeFile("ignored.png", "local-5etools/assets/ignored.png", "bin"),
  ]);
  assert.deepEqual(direct, {
    valid: true,
    label: "local-5etools",
    rootPrefix: "local-5etools/",
    hasSourcesCatalog: true,
    hasVocabularies: true,
    hasFoundryIntegrations: true,
    entityFileCount: 1,
    recipeFileCount: 1,
    totalFiles: 6,
  });

  const wrapped = inspectSelectedCorpusFiles([
    makeFakeFile("README.md", "KuroNeko/local-5etools/README.md", "doc"),
    makeFakeFile("sources.json", "KuroNeko/local-5etools/catalog/sources.json", "[]"),
    makeFakeFile("records.json", "KuroNeko/local-5etools/entities/feats/records.json", "[]"),
  ]);
  assert.equal(wrapped.valid, true);
  assert.equal(wrapped.label, "local-5etools");
  assert.equal(wrapped.rootPrefix, "KuroNeko/local-5etools/");
  assert.equal(wrapped.entityFileCount, 1);
  assert.equal(wrapped.totalFiles, 2);

  const missing = inspectSelectedCorpusFiles([
    makeFakeFile("records.json", "broken-folder/entities/feats/records.json", "[]"),
  ]);
  assert.equal(missing.valid, false);
  assert.equal(missing.hasSourcesCatalog, false);
  assert.equal(missing.label, "broken-folder");
});

test("createBrowserFileListFS interoperates cleanly with loadUniCorpusFromFS", async () => {
  const spells = [
    makeUniRecord({
      id: "spell:phb:fireball",
      kind: "spell",
      source: "PHB",
      stats: { level: 3, school: "evocation" },
      en: { name: "Fireball", entries: [astP("Boom.")] },
      zh: { name: "火球术", entries: [astP("爆炸。")] },
    }),
    makeUniRecord({
      id: "spell:tp:third-spell",
      kind: "spell",
      source: "TP",
      library: "third-party",
      stats: { level: 1, school: "abjuration" },
      en: { name: "Third Spell", entries: [astP("Shield.")] },
      zh: { name: "三方法术", entries: [astP("护盾。")] },
    }),
    makeUniRecord({
      id: "spell:ours:cantrip",
      kind: "spell",
      source: "Ours",
      library: "ours",
      stats: { level: 0, school: "evocation" },
      zh: { name: "自家戏法", entries: [astP("光束。")] },
    }),
  ];

  const files = [
    makeFakeFile("sources.json", "KuroNeko/local-5etools/catalog/sources.json", JSON.stringify([
      { id: "PHB", name: { en: "Player's Handbook", zh: "玩家手册" }, group: "core", edition: "2014", origin: "official" },
      { id: "TP", name: { zh: "三方" }, group: "homebrew", edition: "2014", origin: "homebrew" },
      { id: "Ours", name: { zh: "自制" }, group: "homebrew-zh", edition: "2024", origin: "homebrew-zh" },
    ])),
    makeFakeFile("level-3.json", "KuroNeko/local-5etools/entities/spells/by-level/level-3.json", JSON.stringify(spells)),
  ];

  const fsA = createBrowserFileListFS(files);
  const fsB = createBrowserFileListFS([...files].reverse());
  const dataA = await loadUniCorpusFromFS({ fs: fsA, entityTypes: ["spell"] });
  const dataB = await loadUniCorpusFromFS({ fs: fsB, entityTypes: ["spell"] });

  assert.equal(dataA.recordsByType.spell.length, 3);
  assert.equal(dataA.meta.inputSignature, dataB.meta.inputSignature);
  assert.equal(fsA.label, "local-5etools");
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

test("createDirectoryHandleFS resolves direct and nested local-5etools corpus roots cleanly", async () => {
  const rootHandle = createMockDirHandle("KuroNeko", {
    "local-5etools": {
      catalog: {
        "sources.json": "[]",
      },
      custom: {
        recipes: {
          "a.json": "[]",
          nested: { "skip.json": "[]" },
        },
      },
    },
  });

  const fs = createDirectoryHandleFS(rootHandle);
  assert.equal(await fs.hasFile("catalog/sources.json"), true);
  assert.equal(await fs.hasFile("does-not-exist.json"), false);
  assert.equal(await fs.readText("catalog/sources.json"), "[]");
  assert.deepEqual(await fs.listJsonFiles("custom/recipes"), ["custom/recipes/a.json"]);
  assert.equal(fs.label, "local-5etools");

  const missingOuterHandle = createMockDirHandle("KuroNeko", {
    "local-5etools": {
      "README.md": "no catalog",
    },
  });
  const missingOuterFs = createDirectoryHandleFS(missingOuterHandle);
  assert.equal(await missingOuterFs.hasFile("catalog/sources.json"), false);
  assert.equal(missingOuterFs.label, "KuroNeko");
});
