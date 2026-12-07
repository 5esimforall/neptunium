import test from "node:test";
import assert from "node:assert/strict";

import { createNeptuniumBrowserClass } from "../module/scripts/runtime/browser-app.mjs";
import { createSnapshotClient } from "../module/scripts/runtime/snapshot-client.mjs";
import { createSnapshotManager } from "../module/scripts/runtime/snapshot-manager.mjs";
import { findAll, hasClass, installDomStubs } from "./helpers/dom-stub.mjs";
import { makeUniRecord } from "./helpers/uni-fixture.mjs";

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

function makeSampleCorpusFiles() {
  return [
    makeFakeFile(
      "sources.json",
      "local-5etools/catalog/sources.json",
      JSON.stringify([
        { id: "PHB", abbreviation: "PHB'14", title: { en: "Player's Handbook", zh: "玩家手册" }, edition: "2014", origin: "official" },
      ]),
    ),
    makeFakeFile("vocabularies.json", "local-5etools/catalog/vocabularies.json", "{}"),
    makeFakeFile(
      "level-3.json",
      "local-5etools/entities/spells/by-level/level-3.json",
      JSON.stringify([
        makeUniRecord({
          id: "spell:phb:fireball",
          kind: "spell",
          source: "PHB",
          stats: { level: 3, school: "evocation" },
          en: { name: "Fireball" },
          zh: { name: "火球术" },
        }),
      ]),
    ),
    makeFakeFile(
      "records.json",
      "local-5etools/entities/feats/records.json",
      JSON.stringify([
        makeUniRecord({
          id: "feat:phb:alert",
          kind: "feat",
          source: "PHB",
          en: { name: "Alert" },
          zh: { name: "警觉" },
        }),
      ]),
    ),
  ];
}

function createMemoryEnvironment() {
  /** @type {Map<string, string>} */
  const disk = new Map();
  let isGM = true;
  let activeSnapshotId = null;

  const mockFetch = async url => {
    const rel = String(url).replace(/^\/+/, "");
    const raw = disk.get(rel);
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

  const dirs = new Set();
  const filePicker = {
    async browse(_source, target) {
      const clean = target.replace(/^\/+|\/+$/g, "");
      if (clean && !dirs.has(clean)) throw new Error(`Missing ${clean}`);
      const prefix = clean ? `${clean}/` : "";
      return {
        dirs: [...dirs].filter(d => d.startsWith(prefix) && !d.slice(prefix.length).includes("/")),
        files: [...disk.keys()].filter(k => k.startsWith(prefix) && !k.slice(prefix.length).includes("/")),
      };
    },
    async createDirectory(_source, target) {
      dirs.add(target);
      return target;
    },
    async upload(_source, path, file) {
      const content = await file.text();
      const cleanPath = `${path}/${file.name}`;
      disk.set(cleanPath, content);
      return { status: "success", path: cleanPath, message: "OK" };
    },
  };

  const snapshotClient = createSnapshotClient({ fetchImpl: /** @type {typeof fetch} */ (mockFetch) });
  const getSettings = () => ({
    activeSnapshotId,
    snapshotStorePath: "neptunium-snapshots",
    defaultNameMode: "zh",
    defaultDescriptionLanguage: "zh",
    localMechanicsReuseMode: "all",
    allowPlayerBrowse: true,
  });

  let manager;
  const activateSnapshot = async id => {
    await snapshotClient.fetchManifest("neptunium-snapshots", id);
    snapshotClient.clearCache();
    activeSnapshotId = id;
    await manager.syncActiveInRegistry(id);
  };

  manager = createSnapshotManager({
    snapshotClient,
    getSettings,
    activateSnapshot,
    filePicker,
    getUser: () => ({ isGM }),
  });

  return {
    disk,
    snapshotClient,
    getSettings,
    activateSnapshot,
    manager,
    setGM(v) { isGM = v; },
    getUser() { return { isGM }; },
    setActive(id) { activeSnapshotId = id; },
  };
}

test("snapshotManager handles suggestSnapshotId, GM guards, single-source build, archive/unarchive, and syncActive", async () => {
  const env = createMemoryEnvironment();

  const fixedDate = new Date(2026, 10, 30);
  assert.equal(env.manager.suggestSnapshotId([], fixedDate), "snap-2026-11-30");
  assert.equal(
    env.manager.suggestSnapshotId(["snap-2026-11-30", "snap-2026-11-30-2"], fixedDate),
    "snap-2026-11-30-3",
  );

  // Non-GM forbidden on write operations
  env.setGM(false);
  await assert.rejects(() => env.manager.buildSnapshot({ snapshotId: "snap-1" }), /Forbidden/);
  await assert.rejects(() => env.manager.archiveSnapshot("snap-1"), /Forbidden/);
  await assert.rejects(() => env.manager.unarchiveSnapshot("snap-1"), /Forbidden/);
  env.setGM(true);

  const corpusFiles = makeSampleCorpusFiles();
  const progressEvents = [];

  // Build snapshot #1 and activate it
  const build1 = await env.manager.buildSnapshot({
    snapshotId: "snap-b1",
    entityTypes: "all",
    corpusFiles,
    activate: true,
    onProgress: p => progressEvents.push(p),
  });
  assert.equal(build1.manifest.countsByType?.spell?.bilingual, 1);
  assert.equal(build1.manifest.countsByType?.feat?.bilingual, 1);
  assert.ok(progressEvents.some(p => p.stage === "write-files"));
  assert.equal(env.getSettings().activeSnapshotId, "snap-b1");

  // Cannot archive active snapshot
  await assert.rejects(() => env.manager.archiveSnapshot("snap-b1"), /CannotArchiveActive/);

  // Build snapshot #2 inactive
  await env.manager.buildSnapshot({
    snapshotId: "snap-b2",
    entityTypes: ["spell"],
    corpusFiles,
    activate: false,
  });

  // Archive snap-b2 -> marked in archivedSnapshotIds and entry.archived
  const archivedReg = await env.manager.archiveSnapshot("snap-b2");
  assert.deepEqual(archivedReg.archivedSnapshotIds, ["snap-b2"]);
  assert.equal(archivedReg.snapshots.find(s => s.id === "snap-b2")?.archived, true);

  // Activating snap-b2 clears archive flag automatically via syncActiveInRegistry
  await env.activateSnapshot("snap-b2");
  const regAfterSwitch = JSON.parse(env.disk.get("neptunium-snapshots/registry.json"));
  assert.equal(regAfterSwitch.activeSnapshotId, "snap-b2");
  assert.equal(regAfterSwitch.archivedSnapshotIds, undefined);

  // Switch back to snap-b1, archive and unarchive snap-b2 cleanly
  await env.activateSnapshot("snap-b1");
  await env.manager.archiveSnapshot("snap-b2");
  const restoredReg = await env.manager.unarchiveSnapshot("snap-b2");
  assert.equal(restoredReg.archivedSnapshotIds, undefined);
  assert.equal(restoredReg.snapshots.find(s => s.id === "snap-b2")?.archived, undefined);
  await assert.rejects(() => env.manager.archiveSnapshot("snap-missing"), /SnapshotNotFound/);
});

test("Snapshots workbench UI adapts for GM single-source build/archive vs non-GM player read-only view", async () => {
  const restore = installDomStubs();
  try {
    const env = createMemoryEnvironment();
    const importer = {
      async resolveActiveContext() {
        const ctx = env.getSettings();
        return { snapshotId: ctx.activeSnapshotId, storePath: ctx.snapshotStorePath };
      },
      async loadRecordForKey() { return { record: {}, snapshotId: "" }; },
      async prepareSpellDocument() { throw new Error("unused"); },
      async importSpellData() {},
      async loadMonsterRecordForKey() { return { record: {}, snapshotId: "" }; },
      async prepareMonsterDocument() { throw new Error("unused"); },
      async importMonsterData() {},
    };

    const BrowserCls = createNeptuniumBrowserClass({
      snapshotClient: env.snapshotClient,
      importer,
      snapshotManager: env.manager,
      getSettings: env.getSettings,
      activateSnapshot: env.activateSnapshot,
      getUser: env.getUser,
      getLang: () => "cn",
      localize: key => key,
      format: (key, data = {}) => `${key}:${JSON.stringify(data)}`,
      notify: () => {},
    });

    // 1. GM opens empty store -> Builder card auto-expands, invalid dir disables build, valid dir enables & builds!
    const app = new BrowserCls({ initialTab: "snapshots" });
    const root = await app._renderHTML();
    const snapView = findAll(root, n => hasClass(n, "np-snapshots-view"))[0];
    assert.equal(snapView.hidden, false);

    const builderDetails = findAll(snapView, n => hasClass(n, "np-builder-details"))[0];
    assert.equal(builderDetails.open, true);

    const buildBtn = findAll(snapView, n => hasClass(n, "np-build-btn"))[0];
    assert.equal(buildBtn.disabled, true);

    // Legacy English mode and audit CSV controls must be absent
    assert.equal(findAll(snapView, n => hasClass(n, "np-english-mode-select")).length, 0);
    assert.equal(findAll(snapView, n => hasClass(n, "np-inspect-audit-btn")).length, 0);

    const dirInput = findAll(snapView, n => hasClass(n, "np-corpus-dir-input"))[0];
    dirInput.files = [makeFakeFile("README.md", "bad-dir/README.md", "doc")];
    dirInput.onchange();
    assert.equal(buildBtn.disabled, true);

    const idInput = findAll(snapView, n => hasClass(n, "np-builder-id-input"))[0];
    idInput.value = "snap-ui-1";
    idInput.oninput();

    const corpusFiles = makeSampleCorpusFiles();
    dirInput.files = corpusFiles;
    dirInput.onchange();
    assert.equal(buildBtn.disabled, false);

    await buildBtn.onclick();
    assert.equal(env.getSettings().activeSnapshotId, "snap-ui-1");
    assert.equal(findAll(snapView, n => hasClass(n, "np-snapshot-card")).length, 1);
    assert.equal(findAll(snapView, n => hasClass(n, "np-entity-breakdown")).length, 1);

    // Add a second inactive snapshot so Activate / Archive / Show Archived UI can be tested
    await env.manager.buildSnapshot({
      snapshotId: "snap-ui-2",
      entityTypes: ["spell"],
      corpusFiles,
      activate: false,
    });
    await findAll(root, n => hasClass(n, "np-reload-btn"))[0].onclick();
    await new Promise(resolve => setTimeout(resolve, 20));

    assert.equal(findAll(snapView, n => hasClass(n, "np-snapshot-card")).length, 2);

    // Archive snap-ui-2 -> disappears from default list until Show Archived checked
    const archiveBtns = findAll(snapView, n => hasClass(n, "np-archive-btn"));
    assert.equal(archiveBtns.length, 1);
    await archiveBtns[0].onclick();
    assert.equal(findAll(snapView, n => hasClass(n, "np-snapshot-card")).length, 1);

    const showArchCb = findAll(snapView, n => hasClass(n, "np-show-archived-checkbox"))[0];
    showArchCb.checked = true;
    showArchCb.onchange();
    assert.equal(findAll(snapView, n => hasClass(n, "np-snapshot-card")).length, 2);
    assert.equal(findAll(snapView, n => hasClass(n, "np-restore-btn")).length, 1);

    // 2. Non-GM player sees read-only snapshot cards without builder, activate, archive, or restore controls
    env.setGM(false);
    const playerApp = new BrowserCls({ initialTab: "snapshots" });
    const playerRoot = await playerApp._renderHTML();
    const playerSnapView = findAll(playerRoot, n => hasClass(n, "np-snapshots-view"))[0];
    const playerBuilder = findAll(playerSnapView, n => hasClass(n, "np-builder-card"))[0];
    assert.equal(playerBuilder.hidden, true);
    assert.equal(findAll(playerSnapView, n => hasClass(n, "np-activate-btn")).length, 0);
    assert.equal(findAll(playerSnapView, n => hasClass(n, "np-archive-btn")).length, 0);
    assert.equal(findAll(playerSnapView, n => hasClass(n, "np-restore-btn")).length, 0);
  } finally {
    restore();
  }
});
