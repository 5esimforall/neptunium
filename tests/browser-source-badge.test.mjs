import test from "node:test";
import assert from "node:assert/strict";

import { createNeptuniumBrowserClass } from "../module/scripts/runtime/browser-app.mjs";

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

function makeSpellDoc({ key, name, englishName, source, page, library, rulesEdition }) {
  return {
    document: {
      name,
      type: "spell",
      img: "icons/spell.png",
      system: {
        identifier: "spell",
        description: { value: "<p>Desc</p>", chat: "" },
        source: { book: source, page: String(page), custom: "", license: "", rules: "2024", revision: 1 },
        level: 3,
        school: "evo",
        activation: { type: "action", value: 1, condition: "" },
        duration: { value: "", units: "inst", special: "" },
        range: { value: "150", units: "ft", special: "" },
        target: { template: { count: "", contiguous: false, type: "", size: "", width: "", height: "", units: "ft" }, affects: { count: "", type: "", choice: false, special: "" } },
        properties: ["vocal"],
        materials: { value: "", consumed: false, cost: 0, supply: 0 },
        method: "spell",
        prepared: 0,
        ability: "",
        activities: {},
        uses: { spent: 0, max: "", recovery: [] },
        advancement: [],
      },
      effects: [],
      flags: {
        neptunium: {
          schemaVersion: 1,
          snapshotId: "snap-1",
          key,
          prop: "spell",
          source,
          rulesEdition,
          library,
          pairingStatus: "bilingual",
          englishName,
          chineseName: name,
          conversionHash: "abc",
          textLanguage: "zh",
          automationSource: "english-structured",
          degraded: false,
          degradationReasons: [],
        },
      },
    },
    warnings: [],
    degraded: false,
    srdReused: false,
    srdSourceUuid: null,
  };
}

function makeMonsterDoc({ key, name, englishName, source, page, library, rulesEdition }) {
  return {
    document: {
      name,
      type: "npc",
      img: "icons/monster.png",
      prototypeToken: { name, width: 1, height: 1, texture: { src: "icons/monster.png" }, actorLink: false, disposition: -1 },
      system: {
        identifier: "monster",
        source: { book: source, page: String(page), custom: "", license: "", rules: "2024", revision: 1 },
        abilities: { str: { value: 10, proficient: 0, bonuses: { save: "", check: "" } }, dex: { value: 10, proficient: 0, bonuses: { save: "", check: "" } }, con: { value: 10, proficient: 0, bonuses: { save: "", check: "" } }, int: { value: 10, proficient: 0, bonuses: { save: "", check: "" } }, wis: { value: 10, proficient: 0, bonuses: { save: "", check: "" } }, cha: { value: 10, proficient: 0, bonuses: { save: "", check: "" } } },
        skills: {},
        attributes: { ac: { calc: "flat", flat: 12 }, hp: { value: 10, max: 10, temp: 0, formula: "2d8" }, init: { ability: "dex", bonus: "" }, movement: { walk: 30 }, senses: { ranges: {}, units: "ft", special: "" }, spellcasting: "", spell: { level: 0 } },
        details: { type: { value: "humanoid", subtype: "", swarm: "", custom: "" }, alignment: "Neutral", cr: 1, spellLevel: 0, biography: { value: "", public: "" } },
        traits: { size: "med", di: { value: [], custom: "", bypasses: [] }, dr: { value: [], custom: "", bypasses: [] }, dv: { value: [], custom: "", bypasses: [] }, ci: { value: [], custom: "" }, languages: { value: [], custom: "" } },
        resources: { legact: { value: 0, max: 0 }, legres: { value: 0, max: 0 }, lair: { value: false, initiative: null } },
        spells: {},
      },
      items: [],
      effects: [],
      flags: {
        neptunium: {
          schemaVersion: 1,
          snapshotId: "snap-1",
          key,
          prop: "monster",
          source,
          rulesEdition,
          library,
          pairingStatus: "bilingual",
          englishName,
          chineseName: name,
          conversionHash: "def",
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
  };
}

function installDomStubs() {
  const prevDoc = globalThis.document;
  const prevHtml = globalThis.HTMLElement;
  const prevHooks = globalThis.Hooks;
  globalThis.HTMLElement = StubDomElement;
  globalThis.document = { createElement: tag => new StubDomElement(tag) };
  globalThis.Hooks = { on() { return 1; }, off() {} };
  return () => {
    globalThis.document = prevDoc;
    globalThis.HTMLElement = prevHtml;
    globalThis.Hooks = prevHooks;
  };
}

function buildTestBrowser({ sourceCatalogEntries = [], lang = "cn" } = {}) {
  const spellEntries = [
    {
      key: "spell|xphb|fireball",
      bucket: "01",
      source: "XPHB",
      rulesEdition: "2024",
      library: "official",
      pairingStatus: "bilingual",
      englishName: "Fireball",
      chineseName: "火球术",
      level: 3,
      school: "V",
      ritual: false,
      concentration: false,
      hasSideData: false,
    },
    {
      key: "spell|oursaedg|dream-surge",
      bucket: "02",
      source: "OursAEDG",
      rulesEdition: "unknown",
      library: "ours",
      pairingStatus: "zh-only",
      englishName: null,
      chineseName: "溺神涌浪",
      level: 2,
      school: "C",
      ritual: false,
      concentration: false,
      hasSideData: false,
    },
    {
      key: "spell|tce|mind-sliver",
      bucket: "03",
      source: "TCE",
      rulesEdition: "2014",
      library: "official",
      pairingStatus: "bilingual",
      englishName: "Mind Sliver",
      chineseName: "心灵裂隙",
      level: 0,
      school: "E",
      ritual: false,
      concentration: false,
      hasSideData: false,
    },
  ];
  const monsterEntries = [
    {
      key: "monster|xmm|goblin",
      bucket: "10",
      source: "XMM",
      rulesEdition: "2024",
      library: "official",
      pairingStatus: "bilingual",
      englishName: "Goblin",
      chineseName: "地精",
      cr: "1/4",
      crNumeric: 0.25,
      type: "humanoid",
      size: "S",
      hasSpellcasting: false,
      hasLegendary: false,
      hasSideData: false,
    },
    {
      key: "monster|oursmedm|zh:牛头海怪",
      bucket: "11",
      source: "OursMedM",
      rulesEdition: "unknown",
      library: "ours",
      pairingStatus: "zh-only",
      englishName: null,
      chineseName: "牛头海怪",
      cr: "5",
      crNumeric: 5,
      type: "monstrosity",
      size: "L",
      hasSpellcasting: false,
      hasLegendary: false,
      hasSideData: false,
    },
  ];

  const snapshotClient = {
    clearCache() {},
    async fetchRegistry() {
      return {
        ok: true,
        storePath: "neptunium-snapshots",
        registry: {
          schemaVersion: 1,
          activeSnapshotId: "snap-1",
          snapshots: [
            {
              id: "snap-1",
              createdAt: "2026-11-29T00:00:00Z",
              contentHash: "a".repeat(64),
              counts: { total: 5, bilingual: 3, enOnly: 0, zhOnly: 2, conflicts: 0, withSideData: 0 },
            },
          ],
        },
      };
    },
    async fetchManifest() {
      return {
        schemaVersion: 1,
        id: "snap-1",
        createdAt: "2026-11-29T00:00:00Z",
        entityTypes: ["spell", "monster"],
        contentHash: "a".repeat(64),
        sources: { english: { kind: "local-zip" }, chinese: { kind: "local-5etools-zh" } },
        counts: { total: 5, bilingual: 3, enOnly: 0, zhOnly: 2, conflicts: 0, withSideData: 0 },
      };
    },
    async fetchSourceCatalog() {
      return sourceCatalogEntries;
    },
    async fetchSpellIndex() {
      return spellEntries;
    },
    async fetchSpellRecord() {
      return null;
    },
    async fetchMonsterIndex() {
      return monsterEntries;
    },
    async fetchMonsterRecord() {
      return null;
    },
  };

  const importer = {
    async resolveActiveContext() {
      return { snapshotId: "snap-1", storePath: "neptunium-snapshots" };
    },
    async findOfficialSrdSpell() { return null; },
    async loadRecordForKey(key) {
      return { record: { key }, snapshotId: "snap-1" };
    },
    async prepareSpellDocument(record) {
      if (record.key === "spell|oursaedg|dream-surge") {
        return makeSpellDoc({
          key: record.key,
          name: "溺神涌浪",
          englishName: null,
          source: "OursAEDG",
          page: 12,
          library: "ours",
          rulesEdition: "unknown",
        });
      }
      if (record.key === "spell|tce|mind-sliver") {
        return makeSpellDoc({
          key: record.key,
          name: "心灵裂隙",
          englishName: "Mind Sliver",
          source: "TCE",
          page: 108,
          library: "official",
          rulesEdition: "2014",
        });
      }
      return makeSpellDoc({
        key: "spell|xphb|fireball",
        name: "火球术",
        englishName: "Fireball",
        source: "XPHB",
        page: 265,
        library: "official",
        rulesEdition: "2024",
      });
    },
    listImportTargets() { return [{ id: "world", kind: "world", label: "World" }]; },
    async importSpellData() { return null; },
    async findOfficialSrdMonster() { return null; },
    async loadMonsterRecordForKey(key) {
      return { record: { key }, snapshotId: "snap-1" };
    },
    async prepareMonsterDocument(record) {
      if (record.key === "monster|oursmedm|zh:牛头海怪") {
        return makeMonsterDoc({
          key: record.key,
          name: "牛头海怪",
          englishName: null,
          source: "OursMedM",
          page: 44,
          library: "ours",
          rulesEdition: "unknown",
        });
      }
      return makeMonsterDoc({
        key: "monster|xmm|goblin",
        name: "地精",
        englishName: "Goblin",
        source: "XMM",
        page: 142,
        library: "official",
        rulesEdition: "2024",
      });
    },
    listMonsterImportTargets() { return [{ id: "world", kind: "world", label: "World" }]; },
    async importMonsterData() { return null; },
  };

  const BrowserCls = createNeptuniumBrowserClass({
    snapshotClient,
    importer,
    getSettings: () => ({
      activeSnapshotId: "snap-1",
      snapshotStorePath: "neptunium-snapshots",
      defaultNameMode: "zh",
      defaultDescriptionLanguage: "zh",
      reuseOfficialSrd: true,
      allowPlayerBrowse: true,
    }),
    activateSnapshot: async () => {},
    getLang: () => lang,
    localize: key => key,
    format: (key, data = {}) => (key === "NEPTUNIUM.Source.Page" ? `第 ${data.page} 页` : key),
    notify: () => {},
  });

  return new BrowserCls();
}

test("browser UI renders source abbreviations and full-title hover tooltips across spells, monsters, filters, and search", async () => {
  const restore = installDomStubs();
  try {
    const app = buildTestBrowser({
      sourceCatalogEntries: [
        {
          source: "OursAEDG",
          abbreviation: "AEDG",
          chineseName: "以太疆域：溺神之梦（法术）",
          englishName: null,
          library: "ours",
        },
        {
          source: "OursMedM",
          abbreviation: "MedM",
          chineseName: "地中海怪物图鉴",
          englishName: null,
          library: "ours",
        },
      ],
    });
    const root = await app._renderHTML();

    // 1. Spell list rows show abbreviation badges with plain-text V13 tooltips and NO native title
    const spellRows = findAll(root, n => hasClass(n, "np-row") && Boolean(n.dataset.spellKey));
    assert.equal(spellRows.length, 3);
    const xphbRowBadge = findAll(spellRows[1], n => hasClass(n, "np-source-badge"))[0];
    const oursSpellRowBadge = findAll(spellRows[0], n => hasClass(n, "np-source-badge"))[0];
    // Order in spellEntries: fireball (XPHB), dream-surge (OursAEDG), mind-sliver (TCE)
    assert.equal(findAll(spellRows[0], n => hasClass(n, "np-source-badge"))[0].textContent, "PHB'24");
    assert.equal(
      findAll(spellRows[0], n => hasClass(n, "np-source-badge"))[0].dataset.tooltipText,
      "玩家手册（2024） · Player's Handbook (2024)",
    );
    assert.equal(
      findAll(spellRows[0], n => hasClass(n, "np-source-badge"))[0].getAttribute("aria-label"),
      "玩家手册（2024） · Player's Handbook (2024)",
    );
    assert.equal(findAll(spellRows[0], n => hasClass(n, "np-source-badge"))[0].getAttribute("title"), null);
    assert.ok(xphbRowBadge);
    assert.equal(oursSpellRowBadge.textContent, "PHB'24");
    assert.equal(findAll(spellRows[1], n => hasClass(n, "np-source-badge"))[0].textContent, "AEDG");
    assert.equal(
      findAll(spellRows[1], n => hasClass(n, "np-source-badge"))[0].dataset.tooltipText,
      "以太疆域：溺神之梦（法术）",
    );

    // 2. Spell detail pane source pill includes full title and localized page
    const spellView = findAll(root, n => hasClass(n, "np-spells-view"))[0];
    const spellDetailPill = findAll(spellView, n => hasClass(n, "np-pill-source"))[0];
    assert.equal(spellDetailPill.textContent, "PHB'24");
    assert.equal(spellDetailPill.dataset.tooltipText, "玩家手册（2024） · Player's Handbook (2024) · 第 265 页");
    assert.equal(spellDetailPill.getAttribute("title"), null);

    // 3. Source dropdown renders `ABV · Full Title` while preserving raw `value === "XPHB"`
    const spellSelects = findAll(spellView, n => hasClass(n, "np-select"));
    const sourceSelect = spellSelects.find(sel => sel.children.some(opt => opt.value === "XPHB"));
    assert.ok(sourceSelect);
    const xphbOpt = sourceSelect.children.find(opt => opt.value === "XPHB");
    assert.equal(xphbOpt.textContent, "PHB'24 · 玩家手册（2024）");
    assert.equal(xphbOpt.value, "XPHB");

    // 4. Search matches abbreviation and full Chinese/English book titles
    const searchInput = findAll(spellView, n => hasClass(n, "np-search"))[0];
    searchInput.value = "塔莎";
    searchInput.oninput();
    assert.deepEqual(
      findAll(spellView, n => hasClass(n, "np-row")).map(r => r.dataset.spellKey),
      ["spell|tce|mind-sliver"],
    );
    searchInput.value = "Tasha";
    searchInput.oninput();
    assert.deepEqual(
      findAll(spellView, n => hasClass(n, "np-row")).map(r => r.dataset.spellKey),
      ["spell|tce|mind-sliver"],
    );
    searchInput.value = "PHB'24";
    searchInput.oninput();
    assert.deepEqual(
      findAll(spellView, n => hasClass(n, "np-row")).map(r => r.dataset.spellKey),
      ["spell|xphb|fireball"],
    );
    searchInput.value = "";
    searchInput.oninput();

    // 5. Switch to Monsters tab and verify badges & detail pill
    const tabBtns = findAll(root, n => hasClass(n, "np-tab-btn"));
    tabBtns[1].onclick();
    // Wait for async monster preview load
    await new Promise(resolve => setTimeout(resolve, 10));

    const monsterView = findAll(root, n => hasClass(n, "np-monsters-view"))[0];
    const monsterRows = findAll(monsterView, n => hasClass(n, "np-row"));
    assert.equal(monsterRows.length, 2);
    const xmmBadge = findAll(monsterRows[0], n => hasClass(n, "np-source-badge"))[0];
    const medmBadge = findAll(monsterRows[1], n => hasClass(n, "np-source-badge"))[0];
    assert.equal(xmmBadge.textContent, "MM'25");
    assert.equal(xmmBadge.dataset.tooltipText, "怪物图鉴（2025） · Monster Manual (2025)");
    assert.equal(medmBadge.textContent, "MedM");
    assert.equal(medmBadge.dataset.tooltipText, "地中海怪物图鉴");

    const monsterDetailPill = findAll(monsterView, n => hasClass(n, "np-pill-source"))[0];
    assert.equal(monsterDetailPill.textContent, "MM'25");
    assert.equal(monsterDetailPill.dataset.tooltipText, "怪物图鉴（2025） · Monster Manual (2025) · 第 142 页");
  } finally {
    restore();
  }
});

test("browser UI resolves official books cleanly on legacy snapshots lacking index/sources.json", async () => {
  const restore = installDomStubs();
  try {
    const app = buildTestBrowser({ sourceCatalogEntries: [], lang: "en" });
    const root = await app._renderHTML();

    const spellView = findAll(root, n => hasClass(n, "np-spells-view"))[0];
    const xphbBadge = findAll(spellView, n => hasClass(n, "np-source-badge"))[0];
    assert.equal(xphbBadge.textContent, "PHB'24");
    assert.equal(xphbBadge.dataset.tooltipText, "Player's Handbook (2024)");

    const unknownBrewBadge = findAll(spellView, n => hasClass(n, "np-source-badge"))[1];
    assert.equal(unknownBrewBadge.textContent, "OursAEDG");
    assert.equal(unknownBrewBadge.dataset.tooltipText, "OursAEDG");
  } finally {
    restore();
  }
});
