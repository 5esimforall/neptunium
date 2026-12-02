import test from "node:test";
import assert from "node:assert/strict";

import { createNeptuniumBrowserClass } from "../module/scripts/runtime/browser-app.mjs";
import { createWorldRefreshPanel } from "../module/scripts/runtime/world-refresh-panel.mjs";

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
    this._hidden = false;
    this.disabled = false;
    this.checked = false;
    this.open = false;
    this.files = null;
    this.scrollTop = 0;
    this.replaceChildrenCount = 0;
    this.scrollIntoViewCalls = [];
    this._textContent = "";
  }

  get hidden() {
    return this._hidden;
  }

  set hidden(val) {
    const next = Boolean(val);
    if (!this._hidden && next) {
      const clearDescendantScroll = node => {
        if (!(node instanceof StubDomElement)) return;
        node.scrollTop = 0;
        for (const child of node.children) clearDescendantScroll(child);
      };
      clearDescendantScroll(this);
    }
    this._hidden = next;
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
    this.replaceChildrenCount += 1;
    this.scrollTop = 0;
    this.children = [];
    this._textContent = "";
    this.append(...nodes);
  }

  scrollIntoView(opts) {
    this.scrollIntoViewCalls.push(opts ?? null);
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

function makeDocEnvelope(prop, entry, extra = {}) {
  return {
    prop,
    documentName: prop === "monster" ? "Actor" : "Item",
    document: {
      name: entry.chineseName || entry.englishName,
      type: prop === "monster" ? "npc" : prop === "spell" ? "spell" : "weapon",
      img: "icons/test.png",
      prototypeToken: prop === "monster"
        ? { name: entry.chineseName, width: 1, height: 1, texture: { src: "icons/test.png" }, actorLink: false, disposition: -1 }
        : undefined,
      system: prop === "monster"
        ? {
            identifier: entry.key.split("|")[2],
            source: { book: entry.source, page: "1", custom: "", license: "", rules: "2014", revision: 1 },
            abilities: {
              str: { value: 10, proficient: 0, bonuses: { save: "", check: "" } },
              dex: { value: 10, proficient: 0, bonuses: { save: "", check: "" } },
              con: { value: 10, proficient: 0, bonuses: { save: "", check: "" } },
              int: { value: 10, proficient: 0, bonuses: { save: "", check: "" } },
              wis: { value: 10, proficient: 0, bonuses: { save: "", check: "" } },
              cha: { value: 10, proficient: 0, bonuses: { save: "", check: "" } },
            },
            skills: {},
            attributes: {
              ac: { calc: "flat", flat: 12 },
              hp: { value: 10, max: 10, temp: 0, formula: "2d8" },
              init: { ability: "dex", bonus: "" },
              movement: { walk: 30 },
              senses: { ranges: {}, units: "ft", special: "" },
              spellcasting: "",
              spell: { level: 0 },
            },
            details: { type: { value: "beast", subtype: "", swarm: "", custom: "" }, alignment: "Neutral", cr: 1, spellLevel: 0, biography: { value: "", public: "" } },
            traits: { size: "med", di: { value: [], custom: "", bypasses: [] }, dr: { value: [], custom: "", bypasses: [] }, dv: { value: [], custom: "", bypasses: [] }, ci: { value: [], custom: "" }, languages: { value: [], custom: "" } },
            resources: { legact: { value: 0, max: 0 }, legres: { value: 0, max: 0 }, lair: { value: false, initiative: null } },
            spells: {},
          }
        : {
            identifier: entry.key.split("|")[2],
            description: { value: `<p>${entry.key}</p>`, chat: "" },
            source: { book: entry.source, page: "1", custom: "", license: "", rules: "2014", revision: 1 },
            level: 1,
            school: "evo",
            activation: { type: "action", value: 1, condition: "" },
            duration: { value: "", units: "inst", special: "" },
            range: { value: "30", units: "ft", special: "" },
            target: {
              template: { count: "", contiguous: false, type: "", size: "", width: "", height: "", units: "ft" },
              affects: { count: "", type: "", choice: false, special: "" },
            },
            properties: ["vocal"],
            materials: { value: "", consumed: false, cost: 0, supply: 0 },
            method: "spell",
            prepared: 0,
            ability: "",
            activities: {},
            uses: { spent: 0, max: "", recovery: [] },
            advancement: [],
          },
      items: [],
      effects: [],
      flags: {
        neptunium: {
          schemaVersion: 1,
          snapshotId: "snap-scroll",
          key: entry.key,
          prop,
          source: entry.source,
          rulesEdition: entry.rulesEdition,
          library: entry.library,
          pairingStatus: "bilingual",
          englishName: entry.englishName,
          chineseName: entry.chineseName,
          conversionHash: "abc",
          textLanguage: "zh",
          automationSource: "english-structured",
          degraded: false,
          degradationReasons: [],
        },
      },
    },
    spellReferences: [],
    warnings: [],
    degraded: false,
    srdReused: false,
    srdSourceUuid: null,
    ...extra,
  };
}

function flushMicrotasks() {
  return new Promise(resolve => setTimeout(resolve, 0));
}

function createBrowserHarness() {
  const spellEntries = Array.from({ length: 65 }, (_, i) => ({
    key: `spell|phb|spell-${String(i).padStart(2, "0")}`,
    bucket: "01",
    source: "PHB",
    rulesEdition: "2014",
    library: "official",
    pairingStatus: "bilingual",
    englishName: `Spell ${String(i).padStart(2, "0")}`,
    chineseName: `法术${String(i).padStart(2, "0")}`,
    level: i % 3,
    school: "V",
    ritual: false,
    concentration: false,
    hasSideData: false,
  }));

  const monsterEntries = Array.from({ length: 65 }, (_, i) => ({
    key: `monster|mm|monster-${String(i).padStart(2, "0")}`,
    bucket: "02",
    source: "MM",
    rulesEdition: "2014",
    library: "official",
    pairingStatus: "bilingual",
    englishName: `Monster ${String(i).padStart(2, "0")}`,
    chineseName: `怪物${String(i).padStart(2, "0")}`,
    cr: "1",
    crNumeric: 1,
    type: "beast",
    size: "M",
    hasSpellcasting: false,
    hasLegendary: false,
    hasSideData: false,
  }));

  const itemEntries = Array.from({ length: 65 }, (_, i) => ({
    key: `item|phb|item-${String(i).padStart(2, "0")}`,
    prop: "item",
    bucket: "03",
    source: "PHB",
    rulesEdition: "2014",
    library: "official",
    pairingStatus: "bilingual",
    englishName: `Item ${String(i).padStart(2, "0")}`,
    chineseName: `物品${String(i).padStart(2, "0")}`,
    itemType: "M",
    rarity: "none",
    hasSideData: false,
  }));

  const spellByKey = new Map(spellEntries.map(e => [e.key, e]));
  const monsterByKey = new Map(monsterEntries.map(e => [e.key, e]));
  const itemByKey = new Map(itemEntries.map(e => [e.key, e]));

  let loadRecordCalls = 0;

  const auditRows = Array.from({ length: 65 }, (_, i) => ({
    prop: "spell",
    library: "official",
    source: "PHB",
    chineseName: `法术${i}`,
    englishName: `Spell ${i}`,
    status: i % 2 === 0 ? "bilingual" : "en-only",
    reason: "",
  }));

  const snapshotClient = {
    clearCache() {},
    async fetchRegistry() {
      return {
        ok: true,
        storePath: "neptunium-snapshots",
        registry: {
          schemaVersion: 1,
          activeSnapshotId: "snap-scroll",
          snapshots: [
            {
              id: "snap-scroll",
              createdAt: "2026-12-01T00:00:00Z",
              contentHash: "a".repeat(64),
              counts: { total: 195, bilingual: 195, enOnly: 0, zhOnly: 0, conflicts: 0, withSideData: 0 },
              countsByType: {
                spell: { total: 65, bilingual: 65, enOnly: 0, zhOnly: 0, conflicts: 0, withSideData: 0 },
                monster: { total: 65, bilingual: 65, enOnly: 0, zhOnly: 0, conflicts: 0, withSideData: 0 },
                item: { total: 65, bilingual: 65, enOnly: 0, zhOnly: 0, conflicts: 0, withSideData: 0 },
              },
            },
          ],
        },
      };
    },
    async fetchManifest() {
      return {
        schemaVersion: 1,
        id: "snap-scroll",
        createdAt: "2026-12-01T00:00:00Z",
        entityTypes: ["spell", "monster", "item"],
        contentHash: "a".repeat(64),
        sources: { english: { kind: "local-zip" }, chinese: { kind: "local-5etools-zh" } },
        counts: { total: 195, bilingual: 195, enOnly: 0, zhOnly: 0, conflicts: 0, withSideData: 0 },
      };
    },
    async fetchSourceCatalog() { return []; },
    async fetchSpellIndex() { return spellEntries; },
    async fetchSpellRecord() { return null; },
    async fetchMonsterIndex() { return monsterEntries; },
    async fetchMonsterRecord() { return null; },
    async fetchEntityIndex(_store, _snapId, prop) {
      return prop === "item" ? itemEntries : [];
    },
  };

  const importer = {
    async resolveActiveContext() { return { snapshotId: "snap-scroll", storePath: "neptunium-snapshots" }; },
    async findOfficialSrdSpell() { return null; },
    async loadRecordForKey(key) {
      loadRecordCalls += 1;
      return { record: { entry: spellByKey.get(key) }, snapshotId: "snap-scroll" };
    },
    async prepareSpellDocument(record) { return makeDocEnvelope("spell", record.entry); },
    listImportTargets() { return [{ id: "world", kind: "world", label: "World" }]; },
    async importSpellData() { return null; },
    async findOfficialSrdMonster() { return null; },
    async loadMonsterRecordForKey(key) { return { record: { entry: monsterByKey.get(key) }, snapshotId: "snap-scroll" }; },
    async prepareMonsterDocument(record) { return makeDocEnvelope("monster", record.entry); },
    listMonsterImportTargets() { return [{ id: "world", kind: "world", label: "World" }]; },
    async importMonsterData() { return null; },
    async loadEntityRecordForKey(_prop, key) { return { record: { entry: itemByKey.get(key) }, snapshotId: "snap-scroll" }; },
    async prepareEntityDocument(prop, record) { return makeDocEnvelope(prop, record.entry); },
    listEntityImportTargets() { return [{ id: "world", kind: "world", label: "World" }]; },
    async importEntityByKey() { return null; },
  };

  const snapshotManager = {
    suggestSnapshotId() { return "snap-next"; },
    async inspectSnapshotAudit(snapshotId) {
      return {
        snapshotId,
        rows: auditRows,
        byStatus: { bilingual: 33, "en-only": 32 },
        byProp: { spell: 65 },
      };
    },
  };

  const babelePackManager = {
    async getStatus() {
      return {
        babeleActive: true,
        babeleDirectory: "translations/neptunium-babele",
        fix512Files: [],
        libraryZhFiles: [],
        persistedCuratedFiles: [],
        coldFishActive: false,
        previousManifest: null,
      };
    },
    async previewGapPack() {
      return {
        manifest: { generatedAt: "2026-12-01T00:00:00Z", snapshotId: "snap-scroll" },
        stats: {
          scannedPacks: 2,
          scannedDocs: 20,
          filledFromCurated: 5,
          filledFromSnapshotStrict: 10,
          filledFromSnapshotName: 0,
          filledFromCrossPack: 0,
          filledFromReference: 0,
          stubsReplaced: 1,
          protectedNameOnlyDesc: 0,
          ambiguous: 0,
          unmatched: 5,
          totalBytes: 2048,
          generatedFiles: 2,
          emittedEntries: 15,
        },
        byPack: [
          {
            collection: "dnd5e.spells",
            packageId: "dnd5e",
            docType: "Item",
            fromColdFish: false,
            totalDocs: 10,
            nativeZh: 0,
            alreadyTranslated: 2,
            filledFromCurated: 3,
            filledFromSnapshot: 5,
            filledFromCrossPack: 0,
            filledFromReference: 0,
            stubsReplaced: 1,
            ambiguous: 0,
            unmatched: 0,
          },
        ],
        unmatchedChecklist: [],
      };
    },
    async generateAndDeployGapPack() {
      throw new Error("not used");
    },
  };

  const BrowserCls = createNeptuniumBrowserClass({
    snapshotClient,
    importer,
    snapshotManager,
    babelePackManager,
    getUser: () => ({ isGM: true }),
    getSettings: () => ({
      activeSnapshotId: "snap-scroll",
      snapshotStorePath: "neptunium-snapshots",
      defaultNameMode: "zh",
      defaultDescriptionLanguage: "zh",
      reuseOfficialSrd: true,
      allowPlayerBrowse: true,
    }),
    activateSnapshot: async () => {},
    getLang: () => "cn",
    localize: key => key,
    format: (key, data = {}) => `${key}:${JSON.stringify(data)}`,
    notify: () => {},
  });

  return {
    BrowserCls,
    getLoadRecordCalls: () => loadRecordCalls,
  };
}

test("entity tabs preserve list scroll and row DOM nodes on row clicks, re-clicks, import, and option changes", async () => {
  const restore = installDomStubs();
  try {
    const { BrowserCls, getLoadRecordCalls } = createBrowserHarness();
    const app = new BrowserCls({ initialTab: "spells" });
    const root = await app._renderHTML();

    const spellView = findAll(root, n => hasClass(n, "np-spells-view"))[0];
    const listContainer = findAll(spellView, n => hasClass(n, "np-list"))[0];
    const detailPane = findAll(spellView, n => hasClass(n, "np-detail"))[0];

    const initialRows = findAll(listContainer, n => hasClass(n, "np-row"));
    assert.equal(initialRows.length, 50);
    const row0 = initialRows[0];
    const row15 = initialRows[15];
    assert.equal(row0.getAttribute("aria-pressed"), "true");
    assert.equal(row15.getAttribute("aria-pressed"), "false");

    // 1. Scroll list and detail, then click another row -> list scroll & row DOM preserved, detail resets to 0
    listContainer.scrollTop = 420;
    detailPane.scrollTop = 200;
    const replaceBeforeRowClick = listContainer.replaceChildrenCount;
    row15.onclick();
    await flushMicrotasks();

    assert.equal(listContainer.replaceChildrenCount, replaceBeforeRowClick, "listContainer must not call replaceChildren on row click");
    assert.equal(listContainer.scrollTop, 420);
    assert.equal(detailPane.scrollTop, 0);
    const rowsAfterClick = findAll(listContainer, n => hasClass(n, "np-row"));
    assert.equal(rowsAfterClick[0], row0);
    assert.equal(rowsAfterClick[15], row15);
    assert.equal(row0.getAttribute("aria-pressed"), "false");
    assert.equal(row15.getAttribute("aria-pressed"), "true");

    // 2. Clicking the already-selected row again preserves list & detail scroll without re-fetching
    detailPane.scrollTop = 260;
    const loadsBeforeSameClick = getLoadRecordCalls();
    row15.onclick();
    await flushMicrotasks();

    assert.equal(getLoadRecordCalls(), loadsBeforeSameClick);
    assert.equal(listContainer.scrollTop, 420);
    assert.equal(detailPane.scrollTop, 260);
    assert.equal(listContainer.replaceChildrenCount, replaceBeforeRowClick);

    // 3. Clicking Import and changing NameMode / DescriptionLanguage preserve BOTH list and detail scroll
    const importBtn = findAll(detailPane, n => hasClass(n, "np-btn-primary"))[0];
    await importBtn.onclick();
    assert.equal(listContainer.scrollTop, 420);
    assert.equal(detailPane.scrollTop, 260);
    assert.equal(listContainer.replaceChildrenCount, replaceBeforeRowClick);

    const detailSelects = findAll(detailPane, n => n.tagName === "SELECT");
    const nameModeSel = detailSelects[0];
    const descLangSel = detailSelects[1];
    nameModeSel.value = "bilingual";
    nameModeSel.onchange();
    await flushMicrotasks();
    assert.equal(listContainer.scrollTop, 420);
    assert.equal(detailPane.scrollTop, 260);

    const descLangSelAfterName = findAll(detailPane, n => n.tagName === "SELECT")[1];
    descLangSelAfterName.value = "en";
    descLangSelAfterName.onchange();
    await flushMicrotasks();
    assert.equal(listContainer.scrollTop, 420);
    assert.equal(detailPane.scrollTop, 260);

    // 4. Pagination & filtering intentionally reset list scroll to 0
    const nextBtn = findAll(spellView, n => hasClass(n, "np-pagination"))[0].children[2];
    nextBtn.onclick();
    assert.equal(listContainer.scrollTop, 0);

    const prevBtn = findAll(spellView, n => hasClass(n, "np-pagination"))[0].children[0];
    listContainer.scrollTop = 300;
    prevBtn.onclick();
    assert.equal(listContainer.scrollTop, 0);

    listContainer.scrollTop = 310;
    const searchInput = findAll(spellView, n => hasClass(n, "np-search"))[0];
    searchInput.value = "Spell 1";
    searchInput.oninput();
    assert.equal(listContainer.scrollTop, 0);
  } finally {
    restore();
  }
});

test("Monsters and Compendium tabs preserve scroll & row DOM on click, tab switches restore scroll, and focusEntry scrolls row into view", async () => {
  const restore = installDomStubs();
  try {
    const { BrowserCls } = createBrowserHarness();
    const app = new BrowserCls({ initialTab: "spells" });
    const root = await app._renderHTML();

    const spellView = findAll(root, n => hasClass(n, "np-spells-view"))[0];
    const spellList = findAll(spellView, n => hasClass(n, "np-list"))[0];
    const spellDetail = findAll(spellView, n => hasClass(n, "np-detail"))[0];
    spellList.scrollTop = 420;
    spellDetail.scrollTop = 195;

    const tabButtons = findAll(root, n => hasClass(n, "np-tab-btn"));
    const spellsTabBtn = tabButtons[0];
    const monstersTabBtn = tabButtons[1];
    const compendiumTabBtn = tabButtons[2];

    // Switch Spells -> Monsters (spells hidden = true zeroes live scrollTop) -> Monsters row click
    monstersTabBtn.onclick();
    await flushMicrotasks();
    assert.equal(spellView.hidden, true);
    assert.equal(spellList.scrollTop, 0, "hidden=true clears live scrollTop like display:none");

    const monsterView = findAll(root, n => hasClass(n, "np-monsters-view"))[0];
    const monsterList = findAll(monsterView, n => hasClass(n, "np-list"))[0];
    const monsterRows = findAll(monsterList, n => hasClass(n, "np-row"));
    assert.equal(monsterRows.length, 50);

    monsterList.scrollTop = 350;
    const monsterReplaceBefore = monsterList.replaceChildrenCount;
    monsterRows[10].onclick();
    await flushMicrotasks();
    assert.equal(monsterList.scrollTop, 350);
    assert.equal(monsterList.replaceChildrenCount, monsterReplaceBefore);
    assert.equal(findAll(monsterList, n => hasClass(n, "np-row"))[10], monsterRows[10]);

    // Switch Monsters -> Compendium (item) -> row click
    compendiumTabBtn.onclick();
    await flushMicrotasks();
    const compView = findAll(root, n => hasClass(n, "np-entities-view"))[0];
    const compList = findAll(compView, n => hasClass(n, "np-list"))[0];
    const compRows = findAll(compList, n => hasClass(n, "np-row"));
    assert.equal(compRows.length, 50);

    compList.scrollTop = 275;
    const compReplaceBefore = compList.replaceChildrenCount;
    compRows[8].onclick();
    await flushMicrotasks();
    assert.equal(compList.scrollTop, 275);
    assert.equal(compList.replaceChildrenCount, compReplaceBefore);
    assert.equal(findAll(compList, n => hasClass(n, "np-row"))[8], compRows[8]);

    // Switch back to Spells -> saved list and detail scrollTop are restored
    spellsTabBtn.onclick();
    await flushMicrotasks();
    assert.equal(spellView.hidden, false);
    assert.equal(spellList.scrollTop, 420);
    assert.equal(spellDetail.scrollTop, 195);

    // focusEntry calls scrollIntoView({ block: "nearest" }) on focused row
    await app.focusEntry({ tab: "spells", key: "spell|phb|spell-55" });
    const focusedRow = findAll(spellList, n => hasClass(n, "np-row") && n.dataset.spellKey === "spell|phb|spell-55")[0];
    assert.deepEqual(focusedRow.scrollIntoViewCalls, [{ block: "nearest" }]);
  } finally {
    restore();
  }
});

test("WorldRefreshPanel preserves table scrollTop and checkbox DOM nodes across selection and mode changes, resetting on status filter", async () => {
  const restore = installDomStubs();
  try {
    const entries = [
      {
        uuid: "Item.1",
        name: "火球术",
        documentName: "Item",
        parentActorName: null,
        source: "PHB",
        existingSnapshotId: "snap-old",
        claimed: true,
        matchTier: "exact",
        status: "text-changed",
        textChanged: true,
        mechanicsChanged: false,
        visualChanged: false,
        changes: [{ field: "description", label: "描述" }],
        preservedCustomizations: [],
        skippedReasons: [],
        ambiguousCandidates: [],
        error: null,
      },
      {
        uuid: "Item.2",
        name: "闪电束",
        documentName: "Item",
        parentActorName: null,
        source: "PHB",
        existingSnapshotId: "snap-old",
        claimed: true,
        matchTier: "exact",
        status: "both-changed",
        textChanged: true,
        mechanicsChanged: true,
        visualChanged: false,
        changes: [{ field: "damage", label: "伤害" }],
        preservedCustomizations: [],
        skippedReasons: [],
        ambiguousCandidates: [],
        error: null,
      },
    ];

    const panel = createWorldRefreshPanel({
      el: (tag, text = null, cls = null) => {
        const n = new StubDomElement(tag);
        if (text !== null && text !== undefined) n.textContent = text;
        if (cls) n.className = cls;
        return n;
      },
      fillSelect: (selectEl, allLabel, items, currentValue) => {
        selectEl.replaceChildren();
        const allOpt = new StubDomElement("option");
        allOpt.textContent = allLabel;
        allOpt.value = "";
        selectEl.append(allOpt);
        for (const item of items) {
          const opt = new StubDomElement("option");
          opt.textContent = item.label;
          opt.value = item.value;
          selectEl.append(opt);
        }
        selectEl.value = items.some(i => i.value === currentValue) ? currentValue : "";
      },
      t: k => k,
      tf: (k, d) => `${k}:${JSON.stringify(d)}`,
      notify: () => {},
      getUser: () => ({ isGM: true }),
      worldRefreshService: {
        async scanWorldUpdates() {
          return {
            snapshotId: "snap-scroll",
            scannedCount: 2,
            counts: {
              "text-changed": 1,
              "mechanics-changed": 0,
              "both-changed": 1,
              "up-to-date": 0,
              "missing-in-snapshot": 0,
              ambiguous: 0,
            },
            entries,
          };
        },
        async applyWorldUpdates() {
          return { mode: "text", updated: [], skipped: [], failed: [] };
        },
      },
      getBusy: () => false,
      setBusy: () => {},
      setStatusBanner: () => {},
      setGlobalError: () => {},
      onMutationComplete: () => {},
    });

    panel.setSnapshotId("snap-scroll");
    panel.render();

    const scanBtn = findAll(panel.element, n => hasClass(n, "np-refresh-scan-btn"))[0];
    await scanBtn.onclick();
    panel.render();

    const tableWrap = findAll(panel.element, n => hasClass(n, "np-refresh-table-wrap"))[0];
    const rowChecks = findAll(tableWrap, n => hasClass(n, "np-refresh-row-check"));
    assert.equal(rowChecks.length, 2);
    const firstCb = rowChecks[0];
    const secondCb = rowChecks[1];
    assert.equal(firstCb.checked, true);
    assert.equal(secondCb.checked, true);

    tableWrap.scrollTop = 180;
    const replaceBefore = tableWrap.replaceChildrenCount;

    // Toggle row checkbox -> preserves scrollTop & checkbox DOM nodes
    firstCb.checked = false;
    firstCb.onchange();
    assert.equal(tableWrap.scrollTop, 180);
    assert.equal(tableWrap.replaceChildrenCount, replaceBefore);
    assert.equal(findAll(tableWrap, n => hasClass(n, "np-refresh-row-check"))[0], firstCb);

    // Clear Selection & Select All -> preserve scrollTop & checkbox DOM nodes
    const clearBtn = findAll(panel.element, n => hasClass(n, "np-refresh-clear-sel"))[0];
    clearBtn.onclick();
    assert.equal(tableWrap.scrollTop, 180);
    assert.equal(tableWrap.replaceChildrenCount, replaceBefore);
    assert.equal(secondCb.checked, false);

    const selectAllBtn = findAll(panel.element, n => hasClass(n, "np-refresh-select-all"))[0];
    selectAllBtn.onclick();
    assert.equal(tableWrap.scrollTop, 180);
    assert.equal(tableWrap.replaceChildrenCount, replaceBefore);
    assert.equal(firstCb.checked, true);
    assert.equal(secondCb.checked, true);

    // Mode change updates checkbox disabled/checked state in place without replaceChildren
    const modeSel = findAll(panel.element, n => hasClass(n, "np-refresh-mode-select"))[0];
    modeSel.value = "mechanics";
    modeSel.onchange();
    assert.equal(tableWrap.scrollTop, 180);
    assert.equal(tableWrap.replaceChildrenCount, replaceBefore);
    assert.equal(firstCb.disabled, true);
    assert.equal(firstCb.checked, false);
    assert.equal(secondCb.disabled, false);
    assert.equal(secondCb.checked, true);

    // Changing status filter rebuilds table and resets scrollTop to 0
    const statusSel = findAll(panel.element, n => hasClass(n, "np-refresh-status-filter"))[0];
    statusSel.value = "both-changed";
    statusSel.onchange();
    assert.equal(tableWrap.scrollTop, 0);
    assert.ok(tableWrap.replaceChildrenCount > replaceBefore);
  } finally {
    restore();
  }
});

test("Snapshots and Babele tabs preserve scroll positions across toggles, unrelated renders, and tab switches", async () => {
  const restore = installDomStubs();
  try {
    const { BrowserCls } = createBrowserHarness();
    const app = new BrowserCls({ initialTab: "snapshots" });
    const root = await app._renderHTML();

    const tabButtons = findAll(root, n => hasClass(n, "np-tab-btn"));
    const snapshotsTabBtn = tabButtons[3];
    const babeleTabBtn = tabButtons[4];

    const snapshotsView = findAll(root, n => hasClass(n, "np-snapshots-view"))[0];
    const auditBtn = findAll(snapshotsView, n => hasClass(n, "np-inspect-audit-btn"))[0];
    await auditBtn.onclick();

    const breakdownDetails = findAll(snapshotsView, n => hasClass(n, "np-entity-breakdown"))[0];
    breakdownDetails.open = true;
    breakdownDetails.ontoggle();

    const auditBody = findAll(snapshotsView, n => hasClass(n, "np-audit-body"))[0];
    snapshotsView.scrollTop = 240;
    auditBody.scrollTop = 150;
    const auditReplaceBefore = auditBody.replaceChildrenCount;

    // Toggle Show Archived checkbox (rebuilds snapshotsList) -> view scrollTop, auditBody scrollTop, and breakdown open state preserved
    const showArchivedChk = findAll(snapshotsView, n => hasClass(n, "np-show-archived-checkbox"))[0];
    showArchivedChk.checked = true;
    showArchivedChk.onchange();
    assert.equal(snapshotsView.scrollTop, 240);
    assert.equal(auditBody.scrollTop, 150);
    const breakdownAfter = findAll(snapshotsView, n => hasClass(n, "np-entity-breakdown"))[0];
    assert.equal(breakdownAfter.open, true);

    // Trigger unrelated refresh on Babele tab -> switches to Babele, previews, toggles checkboxes, switches back to Snapshots
    babeleTabBtn.onclick();
    await flushMicrotasks();
    assert.equal(snapshotsView.hidden, true);
    assert.equal(snapshotsView.scrollTop, 0);
    assert.equal(auditBody.scrollTop, 0);

    const babeleView = findAll(root, n => hasClass(n, "np-babele-view"))[0];
    const previewBtn = findAll(babeleView, n => hasClass(n, "np-babele-preview-btn"))[0];
    await previewBtn.onclick();

    const babeleBody = findAll(babeleView, n => hasClass(n, "np-babele-body"))[0];
    babeleView.scrollTop = 130;
    babeleBody.scrollTop = 95;
    const babeleReplaceBefore = babeleBody.replaceChildrenCount;

    const activateBabeleChk = findAll(babeleView, n => hasClass(n, "np-babele-opt-activate"))[0];
    activateBabeleChk.checked = false;
    activateBabeleChk.onchange();
    assert.equal(babeleView.scrollTop, 130);
    assert.equal(babeleBody.scrollTop, 95);
    assert.equal(babeleBody.replaceChildrenCount, babeleReplaceBefore);

    // Switch back to Snapshots -> view & auditBody scrollTop restored, auditBody did NOT call replaceChildren again
    snapshotsTabBtn.onclick();
    await flushMicrotasks();
    assert.equal(snapshotsView.scrollTop, 240);
    assert.equal(auditBody.scrollTop, 150);
    assert.equal(auditBody.replaceChildrenCount, auditReplaceBefore);

    // Audit pagination resets auditBody.scrollTop to 0
    const auditNextBtn = findAll(snapshotsView, n => hasClass(n, "np-audit-pagination"))[0].children[2];
    auditNextBtn.onclick();
    assert.equal(auditBody.scrollTop, 0);
  } finally {
    restore();
  }
});
