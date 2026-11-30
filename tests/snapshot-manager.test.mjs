import test from "node:test";
import assert from "node:assert/strict";
import { deflateRawSync } from "node:zlib";

import { createNeptuniumBrowserClass } from "../module/scripts/runtime/browser-app.mjs";
import { createSnapshotClient } from "../module/scripts/runtime/snapshot-client.mjs";
import { createSnapshotManager } from "../module/scripts/runtime/snapshot-manager.mjs";

class StubDomElement {
  constructor(tagName) {
    this.tagName = tagName.toUpperCase();
    this.children = [];
    this.attributes = new Map();
    this.dataset = {};
    this.className = "";
    this.type = "";
    this.value = "";
    this.placeholder = "";
    this.src = "";
    this.alt = "";
    this.title = "";
    this.innerHTML = "";
    this.hidden = false;
    this.disabled = false;
    this.checked = false;
    this.open = false;
    this.files = null;
    this._textContent = "";
  }

  get textContent() {
    if (this._textContent) return this._textContent;
    return this.children.map(c => (typeof c === "string" ? c : c.textContent)).join("");
  }

  set textContent(val) {
    this._textContent = val === null || val === undefined ? "" : String(val);
    this.children = [];
  }

  get firstElementChild() {
    return this.children.find(c => c instanceof StubDomElement) ?? null;
  }

  append(...nodes) {
    for (const node of nodes) {
      if (node !== null && node !== undefined) {
        this.children.push(node);
      }
    }
  }

  replaceChildren(...nodes) {
    this.children = [];
    this._textContent = "";
    this.append(...nodes);
  }

  setAttribute(name, value) {
    const str = String(value);
    this.attributes.set(name, str);
    if (name === "value") this.value = str;
    if (name === "title") this.title = str;
  }

  getAttribute(name) {
    if (name === "title") return this.title || null;
    return this.attributes.get(name) ?? null;
  }
}

function findAll(root, predicate) {
  const matches = [];
  const walk = node => {
    if (!(node instanceof StubDomElement)) return;
    if (predicate(node)) matches.push(node);
    for (const child of node.children) walk(child);
  };
  walk(root);
  return matches;
}

function hasClass(node, cls) {
  return node.className.split(/\s+/).includes(cls);
}

function installDomStubs() {
  const prevDoc = globalThis.document;
  const prevHtml = globalThis.HTMLElement;
  const prevHooks = globalThis.Hooks;
  globalThis.HTMLElement = StubDomElement;
  globalThis.document = { createElement: tag => new StubDomElement(tag) };
  globalThis.Hooks = { on() { return 1; }, off() {}, callAll() { return true; } };
  return () => {
    globalThis.document = prevDoc;
    globalThis.HTMLElement = prevHtml;
    globalThis.Hooks = prevHooks;
  };
}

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
    reuseOfficialSrd: true,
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
    fetchImpl: /** @type {typeof fetch} */ (mockFetch),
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

test("snapshotManager handles suggestSnapshotId, GM guards, build, archive/unarchive, syncActive, and audit inspection", async () => {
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

  const zhZip = buildTestZipBytes([
    { name: "data/books.json", text: JSON.stringify({ book: [{ source: "PHB", name: "玩家手册" }] }) },
    { name: "data/spells/index.json", text: JSON.stringify({ PHB: "spells-phb.json" }) },
    {
      name: "data/spells/spells-phb.json",
      text: JSON.stringify({
        spell: [
          { name: "火球术", ENG_name: "Fireball", source: "PHB", level: 3, school: "V" },
          { name: "坏法术", source: "PHB", level: 1, _copy: { name: "Fireball", source: "PHB" } },
        ],
      }),
    },
    { name: "data/feats.json", text: JSON.stringify({ feat: [{ name: "警觉", ENG_name: "Alert", source: "PHB" }] }) },
  ]);
  const enZip = buildTestZipBytes([
    { name: "data/books.json", text: JSON.stringify({ book: [{ source: "PHB", name: "Player's Handbook" }] }) },
    { name: "data/spells/index.json", text: JSON.stringify({ PHB: "spells-phb.json" }) },
    { name: "data/spells/spells-phb.json", text: JSON.stringify({ spell: [{ name: "Fireball", source: "PHB", level: 3, school: "V" }] }) },
    { name: "data/feats.json", text: JSON.stringify({ feat: [{ name: "Alert", source: "PHB" }] }) },
  ]);

  const chineseFiles = [makeFakeFile("site.zip", "5etools-local/site.zip", zhZip)];
  const englishZipFile = makeFakeFile("5etools.zip", "5etools.zip", enZip);
  const progressEvents = [];

  // Rejects flattened english-originals.zip / non-5etools ZIPs instead of silently producing 0-English snapshots
  const flattenedOriginalsZip = buildTestZipBytes([
    { name: "meta.json", text: JSON.stringify({ inputSignature: "abc" }) },
    { name: "00.json", text: JSON.stringify({ '["spell","phb","火球术"]': ["Fireball", [], "PHB"] }) },
  ]);
  await assert.rejects(
    () =>
      env.manager.buildSnapshot({
        snapshotId: "snap-bad-en",
        entityTypes: ["spell"],
        chineseFiles,
        englishMode: "local-zip",
        englishZipFile: makeFakeFile("english-originals.zip", "english-originals.zip", flattenedOriginalsZip),
      }),
    /InvalidEnglishZip/,
  );

  // Build snapshot #1 and activate it
  const build1 = await env.manager.buildSnapshot({
    snapshotId: "snap-b1",
    entityTypes: "all",
    chineseFiles,
    englishMode: "local-zip",
    englishZipFile,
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
    chineseFiles,
    englishMode: "offline",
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

  // Inspect audit summary
  const audit = await env.manager.inspectSnapshotAudit("snap-b1");
  assert.equal(audit.snapshotId, "snap-b1");
  assert.equal(audit.byStatus.skipped, 1);
  assert.equal(audit.byReason["inherited-copy-not-expanded"], 1);
});

test("Snapshots workbench UI adapts for GM build/archive/audit vs non-GM player read-only view", async () => {
  const restore = installDomStubs();
  try {
    const env = createMemoryEnvironment();
    const importer = {
      async resolveActiveContext() {
        const ctx = env.getSettings();
        return { snapshotId: ctx.activeSnapshotId, storePath: ctx.snapshotStorePath };
      },
      async findOfficialSrdSpell() { return null; },
      async loadRecordForKey() { return { record: {}, snapshotId: "" }; },
      async prepareSpellDocument() { throw new Error("unused"); },
      listImportTargets() { return []; },
      async importSpellData() {},
      async findOfficialSrdMonster() { return null; },
      async loadMonsterRecordForKey() { return { record: {}, snapshotId: "" }; },
      async prepareMonsterDocument() { throw new Error("unused"); },
      listMonsterImportTargets() { return []; },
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

    const dirInput = findAll(snapView, n => hasClass(n, "np-chinese-dir-input"))[0];
    dirInput.files = [makeFakeFile("manifest.json", "bad-dir/brew/manifest.json", "{}")];
    dirInput.onchange();
    assert.equal(buildBtn.disabled, true);

    const zhZip = buildTestZipBytes([
      { name: "data/spells/index.json", text: JSON.stringify({ PHB: "spells-phb.json" }) },
      { name: "data/spells/spells-phb.json", text: JSON.stringify({ spell: [{ name: "火球术", ENG_name: "Fireball", source: "PHB", level: 3, school: "V" }] }) },
      { name: "data/feats.json", text: JSON.stringify({ feat: [{ name: "警觉", ENG_name: "Alert", source: "PHB" }] }) },
    ]);
    const idInput = findAll(snapView, n => hasClass(n, "np-builder-id-input"))[0];
    idInput.value = "snap-ui-1";
    idInput.oninput();

    dirInput.files = [makeFakeFile("site.zip", "5etools-local/site.zip", zhZip)];
    dirInput.onchange();
    assert.equal(buildBtn.disabled, false);

    // Default English mode is "github" (not silent "offline"); switching to "offline" surfaces explicit degradation warning
    const enModeSelect = findAll(snapView, n => hasClass(n, "np-english-mode-select"))[0];
    const offlineWarn = findAll(snapView, n => hasClass(n, "np-english-offline-warning"))[0];
    assert.equal(enModeSelect.value, "github");
    assert.equal(offlineWarn.hidden, true);

    enModeSelect.value = "offline";
    enModeSelect.onchange();
    assert.equal(offlineWarn.hidden, false);

    await buildBtn.onclick();
    assert.equal(env.getSettings().activeSnapshotId, "snap-ui-1");
    assert.ok(findAll(snapView, n => hasClass(n, "np-snapshot-card")).length === 1);
    assert.ok(findAll(snapView, n => hasClass(n, "np-entity-breakdown")).length === 1);

    // Add a second inactive snapshot so Activate / Archive / Show Archived / Audit UI can be tested
    await env.manager.buildSnapshot({
      snapshotId: "snap-ui-2",
      entityTypes: ["spell"],
      chineseFiles: [makeFakeFile("site.zip", "5etools-local/site.zip", zhZip)],
      englishMode: "offline",
      activate: false,
    });
    await findAll(root, n => n.tagName === "BUTTON" && n.textContent === "NEPTUNIUM.Actions.Refresh")[0].onclick();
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

    // Open Audit Inspector on active card
    await findAll(snapView, n => hasClass(n, "np-inspect-audit-btn"))[0].onclick();
    const auditPanel = findAll(snapView, n => hasClass(n, "np-audit-panel"))[0];
    assert.equal(auditPanel.hidden, false);
    assert.ok(findAll(auditPanel, n => hasClass(n, "np-audit-table")).length === 1);

    // Filter audit search to something nonexistent -> empty message shown
    const auditSearch = findAll(auditPanel, n => hasClass(n, "np-audit-search"))[0];
    auditSearch.value = "zzznomatch";
    auditSearch.oninput();
    assert.equal(findAll(auditPanel, n => hasClass(n, "np-audit-table")).length, 0);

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
