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

function makeSpellDoc(entry) {
  return {
    document: {
      name: entry.chineseName || entry.englishName,
      type: "spell",
      img: "icons/spell.png",
      system: {
        identifier: entry.key.split("|")[2],
        description: { value: `<p>${entry.key}</p>`, chat: "" },
        source: { book: entry.source, page: "1", custom: "", license: "", rules: "2024", revision: 1 },
        level: entry.level,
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
      effects: [],
      flags: {
        neptunium: {
          schemaVersion: 1,
          snapshotId: "snap-focus",
          key: entry.key,
          prop: "spell",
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
    warnings: [],
    degraded: false,
    srdReused: false,
    srdSourceUuid: null,
  };
}

function makeMonsterDoc(entry) {
  return {
    document: {
      name: entry.chineseName || entry.englishName,
      type: "npc",
      img: "icons/monster.png",
      prototypeToken: { name: entry.chineseName, width: 1, height: 1, texture: { src: "icons/monster.png" }, actorLink: false, disposition: -1 },
      system: {
        identifier: entry.key.split("|")[2],
        source: { book: entry.source, page: "1", custom: "", license: "", rules: "2024", revision: 1 },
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
        details: { type: { value: entry.type, subtype: "", swarm: "", custom: "" }, alignment: "Neutral", cr: entry.crNumeric, spellLevel: 0, biography: { value: "", public: "" } },
        traits: { size: "med", di: { value: [], custom: "", bypasses: [] }, dr: { value: [], custom: "", bypasses: [] }, dv: { value: [], custom: "", bypasses: [] }, ci: { value: [], custom: "" }, languages: { value: [], custom: "" } },
        resources: { legact: { value: 0, max: 0 }, legres: { value: 0, max: 0 }, lair: { value: false, initiative: null } },
        spells: {},
      },
      items: [],
      effects: [],
      flags: {
        neptunium: {
          schemaVersion: 1,
          snapshotId: "snap-focus",
          key: entry.key,
          prop: "monster",
          source: entry.source,
          rulesEdition: entry.rulesEdition,
          library: entry.library,
          pairingStatus: "bilingual",
          englishName: entry.englishName,
          chineseName: entry.chineseName,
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

function createHarness() {
  const spellEntries = Array.from({ length: 65 }, (_, i) => ({
    key: `spell|phb|spell-${String(i).padStart(2, "0")}`,
    bucket: "01",
    source: i === 62 ? "TCE" : "PHB",
    rulesEdition: "2014",
    library: "official",
    pairingStatus: "bilingual",
    englishName: `Spell ${String(i).padStart(2, "0")}`,
    chineseName: `法术${String(i).padStart(2, "0")}`,
    level: i === 62 ? 5 : 1,
    school: "V",
    ritual: false,
    concentration: false,
    hasSideData: false,
  }));

  const monsterEntries = Array.from({ length: 65 }, (_, i) => ({
    key: `monster|mm|monster-${String(i).padStart(2, "0")}`,
    bucket: "02",
    source: i === 63 ? "XMM" : "MM",
    rulesEdition: i === 63 ? "2024" : "2014",
    library: "official",
    pairingStatus: "bilingual",
    englishName: `Monster ${String(i).padStart(2, "0")}`,
    chineseName: `怪物${String(i).padStart(2, "0")}`,
    cr: i === 63 ? "5" : "1",
    crNumeric: i === 63 ? 5 : 1,
    type: i === 63 ? "dragon" : "beast",
    size: "M",
    hasSpellcasting: false,
    hasLegendary: i === 63,
    hasSideData: false,
  }));

  const spellByKey = new Map(spellEntries.map(e => [e.key, e]));
  const monsterByKey = new Map(monsterEntries.map(e => [e.key, e]));

  const snapshotClient = {
    clearCache() {},
    async fetchRegistry() {
      return {
        ok: true,
        storePath: "neptunium-snapshots",
        registry: {
          schemaVersion: 1,
          activeSnapshotId: "snap-focus",
          snapshots: [
            {
              id: "snap-focus",
              createdAt: "2026-11-29T00:00:00Z",
              contentHash: "b".repeat(64),
              counts: { total: 65, bilingual: 65, enOnly: 0, zhOnly: 0, conflicts: 0, withSideData: 0 },
            },
          ],
        },
      };
    },
    async fetchManifest() {
      return {
        schemaVersion: 1,
        id: "snap-focus",
        createdAt: "2026-11-29T00:00:00Z",
        entityTypes: ["spell", "monster"],
        contentHash: "b".repeat(64),
        sources: { english: { kind: "local-zip" }, chinese: { kind: "local-5etools-zh" } },
        counts: { total: 65, bilingual: 65, enOnly: 0, zhOnly: 0, conflicts: 0, withSideData: 0 },
      };
    },
    async fetchSourceCatalog() { return []; },
    async fetchSpellIndex() { return spellEntries; },
    async fetchSpellRecord() { return null; },
    async fetchMonsterIndex() { return monsterEntries; },
    async fetchMonsterRecord() { return null; },
  };

  const importer = {
    async resolveActiveContext() { return { snapshotId: "snap-focus", storePath: "neptunium-snapshots" }; },
    async findOfficialSrdSpell() { return null; },
    async loadRecordForKey(key) { return { record: { entry: spellByKey.get(key) }, snapshotId: "snap-focus" }; },
    async prepareSpellDocument(record) { return makeSpellDoc(record.entry); },
    listImportTargets() { return [{ id: "world", kind: "world", label: "World" }]; },
    async importSpellData() { return null; },
    async findOfficialSrdMonster() { return null; },
    async loadMonsterRecordForKey(key) { return { record: { entry: monsterByKey.get(key) }, snapshotId: "snap-focus" }; },
    async prepareMonsterDocument(record) { return makeMonsterDoc(record.entry); },
    listMonsterImportTargets() { return [{ id: "world", kind: "world", label: "World" }]; },
    async importMonsterData() { return null; },
  };

  return createNeptuniumBrowserClass({
    snapshotClient,
    importer,
    getSettings: () => ({
      activeSnapshotId: "snap-focus",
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
}

test("NeptuniumBrowserApp supports initialTab/initialKey jump on first render and live focusEntry across tabs and filters", async () => {
  const restore = installDomStubs();
  try {
    const BrowserCls = createHarness();

    // 1. Initial open straight to a monster on page 2
    const appFromMonster = new BrowserCls({
      initialTab: "monsters",
      initialKey: "monster|mm|monster-63",
    });
    const rootMonsterFirst = await appFromMonster._renderHTML();
    assert.equal(appFromMonster.tab, "monsters");

    const monsterViewFirst = findAll(rootMonsterFirst, n => hasClass(n, "np-monsters-view"))[0];
    const spellViewFirst = findAll(rootMonsterFirst, n => hasClass(n, "np-spells-view"))[0];
    assert.equal(monsterViewFirst.hidden, false);
    assert.equal(spellViewFirst.hidden, true);

    const monsterPageLabel = findAll(monsterViewFirst, n => hasClass(n, "np-page-label"))[0];
    assert.equal(monsterPageLabel.textContent, "2 / 2");
    const selectedMonsterRow = findAll(monsterViewFirst, n => hasClass(n, "np-row") && n.getAttribute("aria-pressed") === "true")[0];
    assert.equal(selectedMonsterRow?.dataset.key, "monster|mm|monster-63");
    const monsterTitle = findAll(monsterViewFirst, n => hasClass(n, "np-detail-title"))[0];
    assert.equal(monsterTitle?.textContent, "怪物63");

    // 2. Apply conflicting filters on Monsters, then jump via focusEntry to a Spell on page 2, then back to a filtered-out Monster
    const monsterSearch = findAll(monsterViewFirst, n => hasClass(n, "np-search"))[0];
    monsterSearch.value = "Monster 00";
    monsterSearch.oninput();
    assert.equal(findAll(monsterViewFirst, n => hasClass(n, "np-row")).length, 1);

    await appFromMonster.focusEntry({ tab: "spells", key: "spell|phb|spell-62" });
    assert.equal(appFromMonster.tab, "spells");
    assert.equal(spellViewFirst.hidden, false);
    assert.equal(monsterViewFirst.hidden, true);

    const spellPageLabel = findAll(spellViewFirst, n => hasClass(n, "np-page-label"))[0];
    assert.equal(spellPageLabel.textContent, "2 / 2");
    const selectedSpellRow = findAll(spellViewFirst, n => hasClass(n, "np-row") && n.getAttribute("aria-pressed") === "true")[0];
    assert.equal(selectedSpellRow?.dataset.spellKey, "spell|phb|spell-62");
    assert.equal(findAll(spellViewFirst, n => hasClass(n, "np-detail-title"))[0]?.textContent, "法术62");

    // Apply conflicting spell filter, then focus another spell on page 2 -> resets filter automatically
    const spellSearch = findAll(spellViewFirst, n => hasClass(n, "np-search"))[0];
    spellSearch.value = "NonexistentSpellFilter";
    spellSearch.oninput();
    assert.equal(findAll(spellViewFirst, n => hasClass(n, "np-row")).length, 0);

    await appFromMonster.focusEntry({ tab: "spells", key: "spell|phb|spell-55" });
    assert.equal(spellSearch.value, "");
    assert.equal(
      findAll(spellViewFirst, n => hasClass(n, "np-row") && n.getAttribute("aria-pressed") === "true")[0]?.dataset.spellKey,
      "spell|phb|spell-55",
    );
    assert.equal(findAll(spellViewFirst, n => hasClass(n, "np-detail-title"))[0]?.textContent, "法术55");

    // Focus monster-63 while monsterSearch still held "Monster 00" -> resets conflicting monster filter & selects monster-63
    await appFromMonster.focusEntry({ tab: "monsters", key: "monster|mm|monster-63" });
    assert.equal(monsterSearch.value, "");
    assert.equal(appFromMonster.tab, "monsters");
    assert.equal(monsterViewFirst.hidden, false);
    assert.equal(
      findAll(monsterViewFirst, n => hasClass(n, "np-row") && n.getAttribute("aria-pressed") === "true")[0]?.dataset.key,
      "monster|mm|monster-63",
    );
    assert.equal(findAll(monsterViewFirst, n => hasClass(n, "np-detail-title"))[0]?.textContent, "怪物63");
  } finally {
    restore();
  }
});

test("NeptuniumBrowserApp emits drag payloads for spells & monsters (with existing World Actor reuse) and handles monster-only snapshots", async () => {
  const restore = installDomStubs();
  try {
    let existingMonsterUuid = null;
    const monsterEntry = {
      key: "monster|mm|goblin",
      bucket: "00",
      source: "MM",
      rulesEdition: "2014",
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
    };

    let spellsList = [
      {
        key: "spell|phb|fireball",
        bucket: "00",
        source: "PHB",
        rulesEdition: "2014",
        library: "official",
        pairingStatus: "bilingual",
        englishName: "Fireball",
        chineseName: "火球术",
        level: 3,
        school: "V",
        concentration: false,
        ritual: false,
        hasSideData: false,
      },
    ];

    const BrowserCls = createNeptuniumBrowserClass({
      snapshotClient: {
        clearCache() {},
        async fetchRegistry() {
          return {
            ok: true,
            storePath: "neptunium-snapshots",
            registry: { schemaVersion: 1, activeSnapshotId: "snap-drag", snapshots: [] },
          };
        },
        async fetchManifest() {
          return {
            schemaVersion: 1,
            id: "snap-drag",
            createdAt: "2026-11-30T00:00:00Z",
            entityTypes: spellsList.length > 0 ? ["spell", "monster"] : ["monster"],
            contentHash: "d".repeat(64),
            sources: { english: { kind: "local-zip" }, chinese: { kind: "local-5etools-zh" } },
            counts: { total: 1, bilingual: 1, enOnly: 0, zhOnly: 0, conflicts: 0, withSideData: 0 },
          };
        },
        async fetchSourceCatalog() { return []; },
        async fetchSpellIndex() { return spellsList; },
        async fetchSpellRecord() { return null; },
        async fetchMonsterIndex() { return [monsterEntry]; },
        async fetchMonsterRecord() { return null; },
      },
      importer: {
        async resolveActiveContext() { return { snapshotId: "snap-drag", storePath: "neptunium-snapshots" }; },
        async findOfficialSrdSpell() { return null; },
        async loadRecordForKey(key) { return { record: { entry: spellsList.find(s => s.key === key) }, snapshotId: "snap-drag" }; },
        async prepareSpellDocument(record) { return makeSpellDoc(record.entry); },
        listImportTargets() { return [{ id: "world", kind: "world", label: "World" }]; },
        async importSpellData() { return null; },
        async findOfficialSrdMonster() { return null; },
        async loadMonsterRecordForKey() { return { record: { entry: monsterEntry }, snapshotId: "snap-drag" }; },
        async prepareMonsterDocument(record) { return makeMonsterDoc(record.entry); },
        listMonsterImportTargets() { return [{ id: "world", kind: "world", label: "World" }]; },
        async importMonsterData() { return null; },
      },
      findExistingWorldDocument: (prop, key) => (
        prop === "monster" && key === "monster|mm|goblin" && existingMonsterUuid
          ? { uuid: existingMonsterUuid }
          : null
      ),
      getSettings: () => ({
        activeSnapshotId: "snap-drag",
        snapshotStorePath: "neptunium-snapshots",
        defaultNameMode: "zh",
        defaultDescriptionLanguage: "zh",
        reuseOfficialSrd: true,
        allowPlayerBrowse: true,
      }),
      activateSnapshot: async () => {},
      localize: key => key,
      format: (key, data = {}) => `${key}:${JSON.stringify(data)}`,
      notify: () => {},
    });

    const app = new BrowserCls({ initialTab: "spells", initialKey: "spell|phb|fireball" });
    const root = await app._renderHTML();
    const spellView = findAll(root, n => hasClass(n, "np-spells-view"))[0];
    const spellRow = findAll(spellView, n => hasClass(n, "np-row"))[0];
    assert.equal(spellRow.draggable, true);

    let transferred = "";
    spellRow.ondragstart({ dataTransfer: { setData(_mime, val) { transferred = val; } } });
    const spellDrag = JSON.parse(transferred);
    assert.equal(spellDrag.type, "Item");
    assert.equal(spellDrag.neptunium, true);
    assert.equal(spellDrag.prop, "spell");
    assert.equal(spellDrag.key, "spell|phb|fireball");
    assert.equal(spellDrag.snapshotId, "snap-drag");

    await app.focusEntry({ tab: "monsters", key: "monster|mm|goblin" });
    const monsterView = findAll(root, n => hasClass(n, "np-monsters-view"))[0];
    const monsterRow = findAll(monsterView, n => hasClass(n, "np-row"))[0];
    assert.equal(monsterRow.draggable, true);

    monsterRow.ondragstart({ dataTransfer: { setData(_mime, val) { transferred = val; } } });
    const virtualMonsterDrag = JSON.parse(transferred);
    assert.equal(virtualMonsterDrag.type, "Actor");
    assert.equal(virtualMonsterDrag.neptunium, true);
    assert.equal(virtualMonsterDrag.prop, "monster");
    assert.equal(virtualMonsterDrag.key, "monster|mm|goblin");

    // Once imported into World Actors, dragging reuses existingWorldActorUuid directly
    existingMonsterUuid = "Actor.worldGoblin1";
    const monsterPortrait = findAll(monsterView, n => hasClass(n, "np-detail-img"))[0];
    assert.equal(monsterPortrait.draggable, true);
    monsterPortrait.ondragstart({ dataTransfer: { setData(_mime, val) { transferred = val; } } });
    assert.deepEqual(JSON.parse(transferred), { type: "Actor", uuid: "Actor.worldGoblin1" });

    // Monster-only snapshot displays NoSpellsInSnapshot cleanly
    spellsList = [];
    const monsterOnlyApp = new BrowserCls({ initialTab: "spells" });
    const monsterOnlyRoot = await monsterOnlyApp._renderHTML();
    const emptySpellView = findAll(monsterOnlyRoot, n => hasClass(n, "np-spells-view"))[0];
    const emptyTexts = findAll(emptySpellView, n => n.textContent === "NEPTUNIUM.Browser.NoSpellsInSnapshot");
    assert.ok(emptyTexts.length >= 1);
  } finally {
    restore();
  }
});
