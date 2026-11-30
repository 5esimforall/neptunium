import test from "node:test";
import assert from "node:assert/strict";

import { writeSnapshotWithAdapter } from "../module/scripts/domain/builder/snapshot-builder.mjs";
import { createFoundrySnapshotStoreWriter } from "../module/scripts/runtime/foundry-file-store.mjs";
import { createSnapshotClient } from "../module/scripts/runtime/snapshot-client.mjs";

function createMockFilePicker({
  existingDirs = new Set(),
  browseFilesByDir = new Map(),
  onUpload,
  onCreateDir,
} = {}) {
  const dirs = new Set(existingDirs);
  /** @type {string[]} */
  const createDirCalls = [];
  /** @type {Array<{ source: string, path: string, fileName: string, text: string }>} */
  const uploadCalls = [];

  const filePicker = {
    async browse(_source, target) {
      const clean = target.replace(/^\/+|\/+$/g, "");
      if (clean && !dirs.has(clean)) {
        throw new Error(`Directory does not exist: ${clean}`);
      }
      const prefix = clean ? `${clean}/` : "";
      const childDirs = [...dirs].filter(d => {
        if (!d.startsWith(prefix)) return false;
        const rest = d.slice(prefix.length);
        return rest.length > 0 && !rest.includes("/");
      });
      return {
        dirs: childDirs,
        files: browseFilesByDir.get(clean) ?? [],
        target: clean,
      };
    },
    async createDirectory(_source, target) {
      createDirCalls.push(target);
      if (typeof onCreateDir === "function") {
        await onCreateDir(target);
      }
      dirs.add(target);
      return target;
    },
    async upload(source, path, file, _body, _options) {
      const text = await file.text();
      if (typeof onUpload === "function") {
        return onUpload({ source, path, file, text });
      }
      uploadCalls.push({ source, path, fileName: file.name, text });
      const cleanPath = `${path}/${file.name}`;
      const existing = browseFilesByDir.get(path) ?? [];
      existing.push(cleanPath);
      browseFilesByDir.set(path, existing);
      return { status: "success", path: cleanPath, message: "Uploaded" };
    },
  };

  return { filePicker, dirs, createDirCalls, uploadCalls };
}

test("createFoundrySnapshotStoreWriter creates missing dirs parent-first, skips existing, and dedupes concurrent writes", async () => {
  const existingDirs = new Set(["neptunium-snapshots"]);
  const mock = createMockFilePicker({
    existingDirs,
    async onCreateDir(target) {
      await new Promise(resolve => setTimeout(resolve, 10));
      if (target === "neptunium-snapshots/snap-1/shards") {
        throw new Error("EEXIST: file already exists");
      }
    },
  });

  const writer = createFoundrySnapshotStoreWriter({
    storePath: "neptunium-snapshots",
    filePicker: mock.filePicker,
    fetchImpl: async () => new Response("Not Found", { status: 404 }),
  });

  // Fire 10 concurrent shard uploads into the exact same directory
  await Promise.all(
    Array.from({ length: 10 }, (_, idx) =>
      writer.writeFile("snap-1", `shards/spell/0${idx}.json`, `{"k":${idx}}\n`),
    ),
  );

  // `neptunium-snapshots` was already known via browse(), so never created
  assert.equal(mock.createDirCalls.includes("neptunium-snapshots"), false);
  // Each missing ancestor created exactly once despite 10 concurrent calls
  assert.deepEqual(mock.createDirCalls, [
    "neptunium-snapshots/snap-1",
    "neptunium-snapshots/snap-1/shards",
    "neptunium-snapshots/snap-1/shards/spell",
  ]);
  assert.equal(mock.uploadCalls.length, 10);

  // Path traversal rejected before touching FilePicker
  await assert.rejects(() => writer.writeFile("snap-1", "../escape.json", "{}"), /unsafe/i);
});

test("createFoundrySnapshotStoreWriter rejects Foundry silent upload failure returns and non-404 registry errors", async () => {
  for (const silentResult of [false, undefined, {}, { status: "error", path: "" }]) {
    const mock = createMockFilePicker({
      async onUpload() {
        return silentResult;
      },
    });
    const writer = createFoundrySnapshotStoreWriter({
      storePath: "neptunium-snapshots",
      filePicker: mock.filePicker,
      fetchImpl: async () => new Response("Not Found", { status: 404 }),
    });
    await assert.rejects(
      () => writer.writeFile("snap-fail", "index/spell.json", "[]\n"),
      /Failed to upload/,
    );
  }

  const writer500 = createFoundrySnapshotStoreWriter({
    storePath: "neptunium-snapshots",
    filePicker: createMockFilePicker().filePicker,
    fetchImpl: async () => new Response("Server Error", { status: 500 }),
  });
  await assert.rejects(() => writer500.readRegistry(), /HTTP 500/);
});

test("createFoundrySnapshotStoreWriter integrates end-to-end with writeSnapshotWithAdapter and snapshotExists guard", async () => {
  /** @type {Map<string, string>} */
  const uploadedStorage = new Map();
  const mock = createMockFilePicker();
  const origUpload = mock.filePicker.upload.bind(mock.filePicker);
  mock.filePicker.upload = async (source, path, file, body, options) => {
    const text = await file.text();
    uploadedStorage.set(`${path}/${file.name}`, text);
    return origUpload(source, path, file, body, options);
  };

  const mockFetch = async url => {
    const rel = String(url).replace(/^\/+/, "");
    const raw = uploadedStorage.get(rel);
    if (raw === undefined) {
      return { ok: false, status: 404, async json() { return {}; }, async text() { return ""; } };
    }
    return {
      ok: true,
      status: 200,
      async json() { return JSON.parse(raw); },
      async text() { return raw; },
    };
  };

  const client = createSnapshotClient({ fetchImpl: /** @type {typeof fetch} */ (mockFetch) });
  const writer = createFoundrySnapshotStoreWriter({
    storePath: "neptunium-snapshots",
    filePicker: mock.filePicker,
    snapshotClient: client,
    fetchImpl: /** @type {typeof fetch} */ (mockFetch),
  });

  const manifest = {
    schemaVersion: 1,
    id: "snap-fp-1",
    createdAt: "2026-11-30T03:00:00.000Z",
    entityTypes: ["spell"],
    contentHash: "a".repeat(64),
    sources: { english: { kind: "offline-none" }, chinese: { kind: "local-5etools-zh" } },
    counts: { total: 1, bilingual: 0, enOnly: 0, zhOnly: 1, conflicts: 0, withSideData: 0 },
  };
  const files = new Map([
    ["audit/skipped.csv", "\uFEFFh\n"],
    ["index/spell.json", "[]\n"],
    ["shards/spell/00.json", "{}\n"],
    ["manifest.json", `${JSON.stringify(manifest, null, 2)}\n`],
  ]);

  const res = await writeSnapshotWithAdapter({
    writer,
    snapshotId: "snap-fp-1",
    artifacts: { manifest, files, audit: [], totalBytes: 120 },
    activate: true,
    concurrency: 4,
  });

  assert.equal(res.registry.activeSnapshotId, "snap-fp-1");
  // manifest.json written before registry.json and strictly after all payload shards
  const uploadNames = mock.uploadCalls.map(c => c.fileName);
  assert.equal(uploadNames[uploadNames.length - 1], "registry.json");
  assert.equal(uploadNames[uploadNames.length - 2], "manifest.json");
  assert.equal(await writer.snapshotExists("snap-fp-1"), true);

  // Even without registry.json, browse fallback detects orphan manifest.json on disk
  uploadedStorage.delete("neptunium-snapshots/registry.json");
  assert.equal(await writer.snapshotExists("snap-fp-1"), true);
});
