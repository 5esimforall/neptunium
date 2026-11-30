import test from "node:test";
import assert from "node:assert/strict";

import { createBabelePackManager, DEFAULT_BABELE_OUTPUT_PATH } from "../module/scripts/runtime/babele-pack-manager.mjs";
import { createNeptuniumBrowserClass } from "../module/scripts/runtime/browser-app.mjs";
import { createSnapshotClient } from "../module/scripts/runtime/snapshot-client.mjs";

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
    this.href = "";
    this.download = "";
    this.innerHTML = "";
    this.hidden = false;
    this.disabled = false;
    this.checked = false;
    this.open = false;
    this.files = null;
    this.clicked = false;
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
      if (node !== null && node !== undefined) this.children.push(node);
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

  click() {
    this.clicked = true;
  }

  remove() {}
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

function createBabeleTestEnv() {
  /** @type {Map<string, string>} */
  const disk = new Map();
  const dirs = new Set();
  const createdLinks = [];
  let isGM = true;
  let babeleDirectory = "";
  let babeleActive = true;
  let coreLanguage = "cn";
  let refreshCalls = 0;

  const seedFile = (relPath, jsonOrStr) => {
    const clean = relPath.replace(/^\/+/, "");
    const parts = clean.split("/");
    for (let i = 1; i < parts.length; i += 1) {
      dirs.add(parts.slice(0, i).join("/"));
    }
    disk.set(clean, typeof jsonOrStr === "string" ? jsonOrStr : JSON.stringify(jsonOrStr));
  };

  // Seed active snapshot
  seedFile("neptunium-snapshots/registry.json", {
    schemaVersion: 1,
    activeSnapshotId: "snap-1",
    snapshots: [],
  });
  seedFile("neptunium-snapshots/snap-1/manifest.json", {
    schemaVersion: 1,
    id: "snap-1",
    createdAt: "2026-11-30T00:00:00.000Z",
    entityTypes: ["spell", "item"],
    contentHash: "a".repeat(64),
    sources: {
      english: { kind: "offline" },
      chinese: { kind: "zip" },
    },
    counts: {
      total: 2,
      bilingual: 2,
      enOnly: 0,
      zhOnly: 0,
      conflicts: 0,
      withSideData: 0,
    },
  });
  seedFile("neptunium-snapshots/snap-1/index/sources.json", [
    { source: "PHB", abbreviation: "PHB", englishName: "Player's Handbook", chineseName: "玩家手册", count: 2 },
  ]);
  seedFile("neptunium-snapshots/snap-1/index/spell.json", [
    {
      key: "spell|phb|fireball",
      prop: "spell",
      bucket: "00",
      source: "PHB",
      library: "official",
      rulesEdition: "2014",
      pairingStatus: "bilingual",
      englishName: "Fireball",
      chineseName: "火球术",
      level: 3,
      school: "V",
      castingTime: "1 action",
      range: "150 feet",
      components: "V, S, M",
      duration: "Instantaneous",
      ritual: false,
      concentration: false,
      hasStructuredAutomation: true,
      degraded: false,
    },
  ]);
  seedFile("neptunium-snapshots/snap-1/index/item.json", [
    {
      key: "item|phb|rope",
      prop: "item",
      bucket: "00",
      source: "PHB",
      library: "official",
      rulesEdition: "2014",
      pairingStatus: "bilingual",
      englishName: "Rope",
      chineseName: "绳索",
    },
  ]);
  seedFile("neptunium-snapshots/snap-1/shards/spell/00.json", {
    "spell|phb|fireball": {
      key: "spell|phb|fireball",
      prop: "spell",
      bucket: "00",
      source: "PHB",
      library: "official",
      rulesEdition: "2014",
      pairingStatus: "bilingual",
      english: {},
      chinese: { name: "火球术", entries: ["炽热爆炸。"] },
      conversion: {},
    },
  });
  seedFile("neptunium-snapshots/snap-1/shards/item/00.json", {
    "item|phb|rope": {
      key: "item|phb|rope",
      prop: "item",
      bucket: "00",
      source: "PHB",
      library: "official",
      rulesEdition: "2014",
      pairingStatus: "bilingual",
      english: {},
      chinese: { name: "绳索", entries: ["50尺麻绳。"] },
      conversion: {},
    },
  });

  // Seed 512-zh-fix + library-zh + upstream Babele files
  seedFile("modules/512-zh-fix/translation/cn/valda.spells.json", {
    label: "Valda's Spells",
    entries: { "Arcane Blade": { name: "奥法刃", description: "<p>附魔武器。</p>" } },
  });
  seedFile("translations/library-zh/cn/dnd5e.spells.json", {
    entries: {
      Bless: { name: "祝福术", description: "<p>参考库法术。</p>" },
    },
  });
  seedFile("modules/dnd5e-cn/cn/dnd5e.spells.json", {
    entries: {
      Light: { name: "光亮术", description: "<p>已有上游翻译。</p>" },
    },
  });
  // Own previous output that should be filtered out from upstreamBabele!
  seedFile(`${DEFAULT_BABELE_OUTPUT_PATH}/cn/dnd5e.spells.json`, {
    entries: {
      Fireball: { name: "旧版自行覆盖不应阻止重新生成", description: "<p>stale own</p>" },
    },
  });

  const mockFetch = async url => {
    const rel = String(url).replace(/^\/+/, "");
    const raw = disk.get(rel);
    if (raw === undefined) {
      return { ok: false, status: 404, async json() { return {}; }, async text() { return ""; } };
    }
    return { ok: true, status: 200, async json() { return JSON.parse(raw); }, async text() { return raw; } };
  };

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

  const coldFishRequests = [];
  const coldFishPages = {
    "cf-vault.items": [
      { id: "cf1", name: "Rope", originalName: "Rope", meta: { subType: "loot", source: { book: "PHB" } } },
      { id: "cf2", name: "Lantern", originalName: "Lantern", meta: { subType: "loot", source: { book: "PHB" } } },
      { id: "cf3", name: "Torch", originalName: "Torch", meta: { subType: "loot", source: { book: "PHB" } } },
    ],
  };

  const modulesMap = new Map([
    ["babele", { get active() { return babeleActive; } }],
    ["512-zh-fix", { active: true }],
    ["cold-fish", {
      active: true,
      api: {
        async getManifest() {
          return {
            packs: [
              { collection: "cf-vault.items", moduleId: "cf-vault", documentType: "Item", label: "CF Items" },
              // Asset module should be filtered out
              { collection: "jb2a_patreon.fx", moduleId: "jb2a_patreon", documentType: "Item", label: "JB2A" },
              // Already-mounted collection should be skipped from Cold Fish duplicate scan
              { collection: "dnd5e.spells", moduleId: "dnd5e", documentType: "Item", label: "Dup" },
            ],
          };
        },
        async searchCatalog({ collection, offset = 0, limit = 500 }) {
          coldFishRequests.push({ collection, offset, limit });
          // Simulate small backend batch of 2 items per call to exercise pagination!
          const all = coldFishPages[collection] ?? [];
          const slice = all.slice(offset, offset + Math.min(limit, 2));
          return { total: all.length, entries: slice };
        },
      },
    }],
  ]);

  const packsList = [
    {
      collection: "dnd5e.spells",
      documentName: "Item",
      metadata: { packageName: "dnd5e", label: "Spells" },
      async getIndex() {
        return [
          { _id: "sp1", name: "Light", type: "spell", system: { level: 0, source: { book: "PHB" } } },
          { _id: "sp2", name: "Fireball", type: "spell", system: { level: 3, source: { book: "PHB" } } },
          { _id: "sp3", name: "Bless", type: "spell", system: { level: 1, source: { book: "PHB" } } },
        ];
      },
    },
    {
      collection: "jb2a_patreon.animations",
      documentName: "Item",
      metadata: { packageName: "jb2a_patreon", label: "Animations" },
      async getIndex() {
        throw new Error("Should skip asset module");
      },
    },
  ];

  const babeleFacade = {
    async sourceDiagnostics() {
      return {
        language: "cn",
        translation: {
          packs: [
            {
              collection: "dnd5e.spells",
              files: [
                "modules/dnd5e-cn/cn/dnd5e.spells.json",
                "modules/512-zh-fix/translation/cn/dnd5e.spells.json",
                ...(babeleDirectory ? [`${babeleDirectory}/cn/dnd5e.spells.json`] : []),
                `${DEFAULT_BABELE_OUTPUT_PATH}/cn/dnd5e.spells.json`,
              ],
            },
          ],
        },
      };
    },
    async refreshTranslationSources() {
      refreshCalls += 1;
      return true;
    },
  };

  const gameSettings = {
    get(ns, key) {
      if (ns === "babele" && key === "directory") return babeleDirectory;
      if (ns === "core" && key === "language") return coreLanguage;
      return undefined;
    },
    async set(ns, key, val) {
      if (ns === "babele" && key === "directory") babeleDirectory = String(val);
      return val;
    },
  };

  const snapshotClient = createSnapshotClient({ fetchImpl: mockFetch });
  const manager = createBabelePackManager({
    snapshotClient,
    getSettings: () => ({
      activeSnapshotId: "snap-1",
      snapshotStorePath: "neptunium-snapshots",
      babeleOutputPath: DEFAULT_BABELE_OUTPUT_PATH,
    }),
    getPacks: () => packsList,
    getBabele: () => babeleFacade,
    getModules: () => modulesMap,
    getGameSettings: () => gameSettings,
    getUser: () => ({ isGM }),
    filePicker,
    fetchImpl: mockFetch,
    localize: k => k,
  });

  return {
    disk,
    seedFile,
    createdLinks,
    manager,
    snapshotClient,
    coldFishRequests,
    setGM(v) { isGM = v; },
    setBabeleDirectory(d) { babeleDirectory = d; },
    getBabeleDirectory() { return babeleDirectory; },
    getRefreshCalls() { return refreshCalls; },
  };
}

test("createBabelePackManager discovers seeds, paginates Cold Fish, excludes own output, and handles directory conflicts", async () => {
  const env = createBabeleTestEnv();

  const status = await env.manager.getStatus();
  assert.deepEqual(status.fix512Files, ["modules/512-zh-fix/translation/cn/valda.spells.json"]);
  assert.deepEqual(status.libraryZhFiles, ["translations/library-zh/cn/dnd5e.spells.json"]);
  assert.equal(status.babeleActive, true);
  assert.equal(status.coldFishActive, true);
  assert.equal(status.babeleDirectory, "");

  // Preview excludes own output & 512-zh-fix from upstream, paginates Cold Fish cleanly
  const preview = await env.manager.previewGapPack({ includeLibraryZhRef: false });
  assert.equal(env.coldFishRequests.length, 2); // offset=0 and offset=2 for 3 Cold Fish items
  const dnd5eSpells = JSON.parse(preview.files.get("cn/dnd5e.spells.json"));
  assert.equal(dnd5eSpells.entries.Light, undefined); // valid upstream preserved
  assert.equal(dnd5eSpells.entries.Fireball.name, "火球术"); // regenerated even though own old output had it!
  assert.equal(dnd5eSpells.entries.Bless, undefined); // includeLibraryZhRef: false
  const cfJson = JSON.parse(preview.files.get("cn/cf-vault.items.json"));
  assert.equal(cfJson.entries.Rope.name, "绳索");

  // Non-GM blocked from deploying
  env.setGM(false);
  await assert.rejects(() => env.manager.generateAndDeployGapPack(), /NEPTUNIUM\.Error\.Forbidden/);
  env.setGM(true);

  // Deploy persists curated overrides, sets babele.directory when empty, includes library-zh when asked
  const deploy1 = await env.manager.generateAndDeployGapPack({ includeLibraryZhRef: true });
  assert.equal(deploy1.persistedCuratedCount, 1);
  assert.ok(env.disk.has(`${DEFAULT_BABELE_OUTPUT_PATH}/curated/valda.spells.json`));
  assert.ok(env.disk.has(`${DEFAULT_BABELE_OUTPUT_PATH}/neptunium-manifest.json`));
  const withRef = JSON.parse(env.disk.get(`${DEFAULT_BABELE_OUTPUT_PATH}/cn/dnd5e.spells.json`));
  assert.equal(withRef.entries.Bless.name, "祝福术");
  assert.equal(deploy1.babeleDirectoryUpdated, true);
  assert.equal(env.getBabeleDirectory(), DEFAULT_BABELE_OUTPUT_PATH);
  assert.equal(deploy1.babeleDirectoryConflict, null);

  // Re-deploy when babele.directory already equals outputPath triggers refreshTranslationSources
  const prevRefreshes = env.getRefreshCalls();
  const deploy2 = await env.manager.generateAndDeployGapPack();
  assert.equal(deploy2.babeleDirectoryUpdated, false);
  assert.equal(deploy2.babeleRefreshed, true);
  assert.equal(env.getRefreshCalls(), prevRefreshes + 1);

  // Respect existing custom babele.directory unless forceOverrideBabeleDirectory is true,
  // and preserve translations from that overridden directory when forceOverrideBabeleDirectory IS true!
  env.seedFile("translations/user-custom/cn/dnd5e.spells.json", {
    entries: {
      Bless: { name: "自定义目录祝福术", description: "<p>来自旧目录的译文。</p>" },
    },
  });
  env.setBabeleDirectory("translations/user-custom");
  const deploy3 = await env.manager.generateAndDeployGapPack({ forceOverrideBabeleDirectory: false });
  assert.equal(deploy3.babeleDirectoryConflict, "translations/user-custom");
  assert.equal(deploy3.babeleDirectoryUpdated, false);
  assert.equal(env.getBabeleDirectory(), "translations/user-custom");
  // When NOT overriding user-custom, Bless is already covered by user-custom, so omitted from gap pack
  const withoutOverride = JSON.parse(env.disk.get(`${DEFAULT_BABELE_OUTPUT_PATH}/cn/dnd5e.spells.json`));
  assert.equal(withoutOverride.entries.Bless, undefined);

  const deploy4 = await env.manager.generateAndDeployGapPack({ forceOverrideBabeleDirectory: true });
  assert.equal(deploy4.babeleDirectoryConflict, null);
  assert.equal(deploy4.babeleDirectoryUpdated, true);
  assert.equal(env.getBabeleDirectory(), DEFAULT_BABELE_OUTPUT_PATH);
  // When overriding user-custom, Bless is NOT hollowed out — carried forward into neptunium-babele!
  const withOverride = JSON.parse(env.disk.get(`${DEFAULT_BABELE_OUTPUT_PATH}/cn/dnd5e.spells.json`));
  assert.equal(withOverride.entries.Bless.name, "自定义目录祝福术");
});

test("Babele workbench tab renders for GM, previews/generates/filters/downloads, and hides from non-GM", async () => {
  const prevDoc = globalThis.document;
  const prevHtml = globalThis.HTMLElement;
  const prevHooks = globalThis.Hooks;
  const prevCreateObjectUrl = globalThis.URL?.createObjectURL;
  const prevRevokeObjectUrl = globalThis.URL?.revokeObjectURL;

  const createdAnchors = [];
  globalThis.HTMLElement = StubDomElement;
  globalThis.document = {
    body: { appendChild() {} },
    createElement(tag) {
      const node = new StubDomElement(tag);
      if (tag === "a") createdAnchors.push(node);
      return node;
    },
  };
  globalThis.Hooks = { on() { return 1; }, off() {}, callAll() { return true; } };
  if (globalThis.URL) {
    globalThis.URL.createObjectURL = () => "blob:checklist";
    globalThis.URL.revokeObjectURL = () => {};
  }

  try {
    const env = createBabeleTestEnv();
    env.setBabeleDirectory("translations/other-dir");
    const importer = {
      async resolveActiveContext() {
        return { snapshotId: "snap-1", storePath: "neptunium-snapshots" };
      },
      async findOfficialSrdSpell() { return null; },
      async loadRecordForKey() { return { record: {}, snapshotId: "snap-1" }; },
      async prepareSpellDocument() { throw new Error("unused"); },
      listImportTargets() { return []; },
      async importSpellData() {},
      async findOfficialSrdMonster() { return null; },
      async loadMonsterRecordForKey() { return { record: {}, snapshotId: "snap-1" }; },
      async prepareMonsterDocument() { throw new Error("unused"); },
      listMonsterImportTargets() { return []; },
      async importMonsterData() {},
    };

    const BrowserCls = createNeptuniumBrowserClass({
      snapshotClient: env.snapshotClient,
      importer,
      babelePackManager: env.manager,
      getSettings: () => ({
        activeSnapshotId: "snap-1",
        snapshotStorePath: "neptunium-snapshots",
        babeleOutputPath: DEFAULT_BABELE_OUTPUT_PATH,
        defaultNameMode: "zh",
        defaultDescriptionLanguage: "zh",
        reuseOfficialSrd: true,
        allowPlayerBrowse: true,
      }),
      activateSnapshot: async () => {},
      getUser: () => ({ isGM: true }),
      getLang: () => "cn",
      localize: k => k,
      format: (k, d = {}) => `${k}:${JSON.stringify(d)}`,
      notify: () => {},
    });

    const app = new BrowserCls({ initialTab: "babele" });
    const root = await app._renderHTML();
    await new Promise(resolve => setTimeout(resolve, 20));

    const babeleBtn = findAll(root, n => hasClass(n, "np-tab-babele-btn"))[0];
    assert.equal(babeleBtn.hidden, false);

    const babeleView = findAll(root, n => hasClass(n, "np-babele-view"))[0];
    assert.equal(babeleView.hidden, false);

    // Existing custom babele.directory triggers warning banner
    const conflictBanner = findAll(babeleView, n => hasClass(n, "np-babele-dir-conflict"))[0];
    assert.equal(conflictBanner.hidden, false);

    // Preview populates pack breakdown table and enables checklist download
    const previewBtn = findAll(babeleView, n => hasClass(n, "np-babele-preview-btn"))[0];
    await previewBtn.onclick();
    const tables = findAll(babeleView, n => hasClass(n, "np-babele-table"));
    assert.equal(tables.length, 1);
    assert.equal(findAll(tables[0], n => n.tagName === "TR").length, 3); // thead + 2 packs

    // Filter table rows
    const filterInput = findAll(babeleView, n => hasClass(n, "np-babele-search"))[0];
    filterInput.value = "cf-vault";
    filterInput.oninput();
    const filteredTable = findAll(babeleView, n => hasClass(n, "np-babele-table"))[0];
    assert.equal(findAll(filteredTable, n => n.tagName === "TR").length, 2); // thead + 1 pack

    // Download unmatched checklist
    const downloadBtn = findAll(babeleView, n => hasClass(n, "np-babele-download-btn"))[0];
    assert.equal(downloadBtn.disabled, false);
    downloadBtn.onclick();
    assert.equal(createdAnchors.length, 1);
    assert.equal(createdAnchors[0].clicked, true);

    // Force-override checkbox + Generate deploys cleanly and clears conflict banner
    const forceCb = findAll(babeleView, n => hasClass(n, "np-babele-opt-forcedir"))[0];
    forceCb.checked = true;
    forceCb.onchange();
    const generateBtn = findAll(babeleView, n => hasClass(n, "np-babele-generate-btn"))[0];
    await generateBtn.onclick();
    assert.equal(env.getBabeleDirectory(), DEFAULT_BABELE_OUTPUT_PATH);
    assert.equal(findAll(babeleView, n => hasClass(n, "np-babele-dir-conflict"))[0].hidden, true);

    // Non-GM player sees no Babele tab button
    const PlayerBrowserCls = createNeptuniumBrowserClass({
      snapshotClient: env.snapshotClient,
      importer,
      babelePackManager: env.manager,
      getSettings: () => ({
        activeSnapshotId: "snap-1",
        snapshotStorePath: "neptunium-snapshots",
        defaultNameMode: "zh",
        defaultDescriptionLanguage: "zh",
        reuseOfficialSrd: true,
        allowPlayerBrowse: true,
      }),
      activateSnapshot: async () => {},
      getUser: () => ({ isGM: false }),
      localize: k => k,
    });
    const playerApp = new PlayerBrowserCls();
    const playerRoot = await playerApp._renderHTML();
    assert.equal(findAll(playerRoot, n => hasClass(n, "np-tab-babele-btn"))[0].hidden, true);
  } finally {
    globalThis.document = prevDoc;
    globalThis.HTMLElement = prevHtml;
    globalThis.Hooks = prevHooks;
    if (globalThis.URL) {
      globalThis.URL.createObjectURL = prevCreateObjectUrl;
      globalThis.URL.revokeObjectURL = prevRevokeObjectUrl;
    }
  }
});
