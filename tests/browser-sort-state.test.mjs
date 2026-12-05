import test from "node:test";
import assert from "node:assert/strict";

import { sortGenericEntityIndex } from "../module/scripts/domain/entity-index.mjs";
import { sortMonsterIndex } from "../module/scripts/domain/monster-index.mjs";
import { createSourceCatalogLookup } from "../module/scripts/domain/source-catalog.mjs";
import { sortSpellIndex } from "../module/scripts/domain/spell-index.mjs";
import { createNeptuniumBrowserClass } from "../module/scripts/runtime/browser-app.mjs";
import {
  SETTING_BROWSER_UI_STATE_JSON,
  createDefaultBrowserUiState,
  normalizeBrowserUiState,
  parseBrowserUiState,
  serializeBrowserUiState,
} from "../module/scripts/runtime/browser-ui-state.mjs";
import { StubDomElement, countRenderedRows, findAll, hasClass, installDomStubs, scrollStubToEnd } from "./helpers/dom-stub.mjs";

function flushMicrotasks() {
  return new Promise(resolve => setTimeout(resolve, 10));
}

test("pure domain index sorters handle spells, monsters, and generic entities deterministically", () => {
  const catalog = createSourceCatalogLookup([
    {
      source: "XPHB",
      abbreviation: "PHB'24",
      chineseName: "玩家手册（2024）",
      englishName: "Player's Handbook (2024)",
      library: "official",
    },
    {
      source: "TCE",
      abbreviation: "TCE",
      chineseName: "塔莎的万象坩埚",
      englishName: "Tasha's Cauldron of Everything",
      library: "official",
    },
    {
      source: "PHB",
      abbreviation: "PHB",
      chineseName: "玩家手册（2014）",
      englishName: "Player's Handbook (2014)",
      library: "official",
    },
  ]);

  const spells = [
    {
      key: "spell|phb|fireball",
      bucket: "01",
      source: "PHB",
      rulesEdition: "2014",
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
      key: "spell|tce|mind-sliver",
      bucket: "02",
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
    {
      key: "spell|xphb|wish",
      bucket: "03",
      source: "XPHB",
      rulesEdition: "2024",
      library: "official",
      pairingStatus: "bilingual",
      englishName: "Wish",
      chineseName: "祈愿术",
      level: 9,
      school: "C",
      ritual: false,
      concentration: false,
      hasSideData: false,
    },
  ];

  // Input must remain unmutated
  const originalOrder = spells.map(s => s.key);
  assert.deepEqual(sortSpellIndex(spells, "default").map(s => s.key), originalOrder);
  assert.deepEqual(spells.map(s => s.key), originalOrder);

  // Level ascending / descending (with 2024 tie-break ahead of 2014 for identical spell names)
  assert.deepEqual(
    sortSpellIndex(spells, "level-asc", { lang: "en" }).map(s => s.key),
    ["spell|tce|mind-sliver", "spell|xphb|fireball", "spell|phb|fireball", "spell|xphb|wish"],
  );
  assert.deepEqual(
    sortSpellIndex(spells, "level-desc", { lang: "en" }).map(s => s.key),
    ["spell|xphb|wish", "spell|xphb|fireball", "spell|phb|fireball", "spell|tce|mind-sliver"],
  );

  // English name asc/desc
  assert.deepEqual(
    sortSpellIndex(spells, "name-asc", { lang: "en" }).map(s => s.key),
    ["spell|xphb|fireball", "spell|phb|fireball", "spell|tce|mind-sliver", "spell|xphb|wish"],
  );
  assert.deepEqual(
    sortSpellIndex(spells, "name-desc", { lang: "en" }).map(s => s.key),
    ["spell|xphb|wish", "spell|tce|mind-sliver", "spell|xphb|fireball", "spell|phb|fireball"],
  );

  // School asc via localized label callback
  const schoolNames = { C: "Conjuration", E: "Enchantment", V: "Evocation" };
  assert.deepEqual(
    sortSpellIndex(spells, "school-asc", {
      lang: "en",
      schoolLabel: code => schoolNames[code] ?? code,
    }).map(s => s.key),
    ["spell|xphb|wish", "spell|tce|mind-sliver", "spell|xphb|fireball", "spell|phb|fireball"],
  );

  // Source asc resolves source abbreviations ("PHB" < "PHB'24" < "TCE")
  assert.deepEqual(
    sortSpellIndex(spells, "source-asc", { lang: "en", sourceCatalog: catalog }).map(s => s.key),
    ["spell|phb|fireball", "spell|xphb|fireball", "spell|xphb|wish", "spell|tce|mind-sliver"],
  );

  // Monster fractional + null CR sorting keeps null CR last in both asc & desc
  const monsters = [
    {
      key: "monster|mm|unknown",
      bucket: "00",
      source: "MM",
      rulesEdition: "2014",
      library: "official",
      pairingStatus: "bilingual",
      englishName: "Mystery Construct",
      chineseName: "未知构装体",
      cr: "",
      crNumeric: null,
      type: "construct",
      size: "M",
      hasSpellcasting: false,
      hasLegendary: false,
      hasSideData: false,
    },
    {
      key: "monster|xmm|dragon",
      bucket: "01",
      source: "XMM",
      rulesEdition: "2024",
      library: "official",
      pairingStatus: "bilingual",
      englishName: "Adult Red Dragon",
      chineseName: "成年红龙",
      cr: "17",
      crNumeric: 17,
      type: "dragon",
      size: "H",
      hasSpellcasting: false,
      hasLegendary: true,
      hasSideData: false,
    },
    {
      key: "monster|mm|goblin",
      bucket: "02",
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
    },
    {
      key: "monster|mm|bat",
      bucket: "03",
      source: "MM",
      rulesEdition: "2014",
      library: "official",
      pairingStatus: "bilingual",
      englishName: "Bat",
      chineseName: "蝙蝠",
      cr: "0",
      crNumeric: 0,
      type: "beast",
      size: "T",
      hasSpellcasting: false,
      hasLegendary: false,
      hasSideData: false,
    },
  ];

  assert.deepEqual(
    sortMonsterIndex(monsters, "cr-asc", { lang: "en" }).map(m => m.key),
    ["monster|mm|bat", "monster|mm|goblin", "monster|xmm|dragon", "monster|mm|unknown"],
  );
  assert.deepEqual(
    sortMonsterIndex(monsters, "cr-desc", { lang: "en" }).map(m => m.key),
    ["monster|xmm|dragon", "monster|mm|goblin", "monster|mm|bat", "monster|mm|unknown"],
  );

  // Generic entities edition-desc + name-desc
  const items = [
    {
      key: "item|phb|alpha",
      prop: "item",
      bucket: "00",
      source: "PHB",
      rulesEdition: "2014",
      library: "official",
      pairingStatus: "bilingual",
      englishName: "Alpha",
      chineseName: "甲",
      hasSideData: false,
    },
    {
      key: "item|xphb|beta",
      prop: "item",
      bucket: "00",
      source: "XPHB",
      rulesEdition: "2024",
      library: "official",
      pairingStatus: "bilingual",
      englishName: "Beta",
      chineseName: "乙",
      hasSideData: false,
    },
  ];
  assert.deepEqual(
    sortGenericEntityIndex(items, "edition-desc", { lang: "en" }).map(i => i.key),
    ["item|xphb|beta", "item|phb|alpha"],
  );
  assert.deepEqual(
    sortGenericEntityIndex(items, "name-desc", { lang: "en" }).map(i => i.key),
    ["item|xphb|beta", "item|phb|alpha"],
  );
});

test("browser UI state normalization and JSON round-trip handle valid and invalid inputs safely", () => {
  assert.equal(parseBrowserUiState(""), null);
  assert.equal(parseBrowserUiState("{not json"), null);
  assert.equal(parseBrowserUiState("[]"), null);

  const normalizedInvalid = normalizeBrowserUiState({
    activeTab: "bad-tab",
    reviewMode: "yes",
    nameMode: "invalid",
    descLang: 123,
    spells: {
      sortMode: "unknown-sort",
      reviewSortMode: "bad-review-sort",
      listRowCount: -4,
      listScrollTop: -10,
      filters: { level: 1.5, rulesEdition: "3.5e", text: "fire" },
    },
    compendium: { entityType: "not-real" },
  });
  const defaults = createDefaultBrowserUiState();
  assert.equal(normalizedInvalid.activeTab, defaults.activeTab);
  assert.equal(normalizedInvalid.reviewMode, false);
  assert.equal(normalizedInvalid.nameMode, null);
  assert.equal(normalizedInvalid.descLang, null);
  assert.equal(normalizedInvalid.spells.sortMode, "default");
  assert.equal(normalizedInvalid.spells.reviewSortMode, "curated");
  assert.equal(normalizedInvalid.spells.listRowCount, 0);
  assert.equal(normalizedInvalid.spells.listScrollTop, 0);
  assert.equal(normalizedInvalid.spells.filters.level, null);
  assert.equal(normalizedInvalid.spells.filters.rulesEdition, null);
  assert.equal(normalizedInvalid.spells.filters.text, "fire");
  assert.equal(normalizedInvalid.compendium.entityType, "item");

  const valid = normalizeBrowserUiState({
    version: 1,
    activeTab: "compendium",
    reviewMode: true,
    nameMode: "bilingual",
    descLang: "en",
    targetId: "Actor.wizard1",
    spells: {
      filters: { text: "bolt", level: 1, school: "V", source: "PHB", rulesEdition: "2014", library: "official", pairingStatus: "bilingual" },
      sortMode: "level-desc",
      reviewSortMode: "pending-first",
      selectedKey: "spell|phb|witch bolt",
      listRowCount: 150,
      listScrollTop: 180,
      detailScrollTop: 65,
    },
    monsters: {
      filters: { spellcasterOnly: true, cr: "5" },
      sortMode: "cr-desc",
      selectedKey: "monster|mm|lich",
      listRowCount: 100,
      listScrollTop: 90,
      detailScrollTop: 40,
    },
    compendium: {
      entityType: "class",
      filters: { source: "XPHB" },
      sortMode: "name-desc",
      selectedKey: "class|xphb|wizard",
      listRowCount: 50,
      listScrollTop: 50,
      detailScrollTop: 25,
    },
  });
  assert.equal("targetId" in valid, false, "a stored import target from an older version is dropped");
  const roundTripped = parseBrowserUiState(serializeBrowserUiState(valid));
  assert.deepEqual(roundTripped, valid);
});

function createSortAndPersistenceHarness({ isGM = true, lang = "en" } = {}) {
  const spellEntries = Array.from({ length: 60 }, (_, i) => {
    if (i === 1) {
      return {
        key: "spell|phb|witch bolt",
        bucket: "00",
        source: "PHB",
        rulesEdition: "2014",
        library: "official",
        pairingStatus: "bilingual",
        englishName: "Witch Bolt",
        chineseName: "巫术箭",
        level: 1,
        school: "V",
        ritual: false,
        concentration: true,
        hasSideData: false,
      };
    }
    return {
      key: `spell|xphb|zz-${String(i).padStart(2, "0")}`,
      bucket: "01",
      source: i % 2 === 0 ? "XPHB" : "TCE",
      rulesEdition: i % 2 === 0 ? "2024" : "2014",
      library: "official",
      pairingStatus: "bilingual",
      englishName: `Spell ${String(59 - i).padStart(2, "0")}`,
      chineseName: `法术${String(59 - i).padStart(2, "0")}`,
      level: i % 9,
      school: i % 2 === 0 ? "V" : "C",
      ritual: false,
      concentration: false,
      hasSideData: false,
    };
  });

  const monsterEntries = [
    {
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
    },
    {
      key: "monster|xmm|dragon",
      bucket: "01",
      source: "XMM",
      rulesEdition: "2024",
      library: "official",
      pairingStatus: "bilingual",
      englishName: "Red Dragon",
      chineseName: "红龙",
      cr: "17",
      crNumeric: 17,
      type: "dragon",
      size: "H",
      hasSpellcasting: false,
      hasLegendary: true,
      hasSideData: false,
    },
  ];

  const classEntries = [
    {
      key: "class|phb|bard",
      prop: "class",
      bucket: "00",
      source: "PHB",
      rulesEdition: "2014",
      library: "official",
      pairingStatus: "bilingual",
      englishName: "Bard",
      chineseName: "吟游诗人",
      hasSideData: false,
    },
    {
      key: "class|xphb|wizard",
      prop: "class",
      bucket: "01",
      source: "XPHB",
      rulesEdition: "2024",
      library: "official",
      pairingStatus: "bilingual",
      englishName: "Wizard",
      chineseName: "法师",
      hasSideData: false,
    },
  ];

  let activeSpells = spellEntries;
  let activeMonsters = monsterEntries;
  let activeClasses = classEntries;
  const spellByKey = new Map(spellEntries.map(e => [e.key, e]));
  const monsterByKey = new Map(monsterEntries.map(e => [e.key, e]));
  const classByKey = new Map(classEntries.map(e => [e.key, e]));

  const snapshotClient = {
    clearCache() {},
    async fetchRegistry() {
      return {
        ok: true,
        storePath: "neptunium-snapshots",
        registry: {
          schemaVersion: 1,
          activeSnapshotId: "snap-ui",
          snapshots: [],
        },
      };
    },
    async fetchManifest() {
      return {
        schemaVersion: 1,
        id: "snap-ui",
        createdAt: "2026-12-04T00:00:00Z",
        entityTypes: ["spell", "monster", "class"],
        contentHash: "e".repeat(64),
        sources: { english: { kind: "local-zip" }, chinese: { kind: "local-5etools-zh" } },
        counts: { total: 64, bilingual: 64, enOnly: 0, zhOnly: 0, conflicts: 0, withSideData: 0 },
      };
    },
    async fetchSourceCatalog() { return []; },
    async fetchSpellIndex() { return activeSpells; },
    async fetchMonsterIndex() { return activeMonsters; },
    async fetchEntityIndex(_store, _snapId, prop) {
      return prop === "class" ? activeClasses : [];
    },
  };

  const importer = {
    async resolveActiveContext() { return { snapshotId: "snap-ui", storePath: "neptunium-snapshots" }; },
    async loadRecordForKey(key) { return { record: spellByKey.get(key) ?? activeSpells[0], snapshotId: "snap-ui" }; },
    async prepareSpellDocument(entry) {
      return {
        document: {
          name: entry.englishName || entry.chineseName,
          type: "spell",
          img: "icons/spell.png",
          system: {
            identifier: entry.key.split("|")[2],
            description: { value: "<p>Spell</p>", chat: "" },
            source: { book: entry.source, page: "1", custom: "", license: "", rules: "2024", revision: 1 },
            level: entry.level,
            school: "evo",
            activation: { type: "action", value: 1, condition: "" },
            duration: { value: "", units: "inst", special: "" },
            range: { value: "30", units: "ft", special: "" },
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
              snapshotId: "snap-ui",
              key: entry.key,
              prop: "spell",
              source: entry.source,
              rulesEdition: entry.rulesEdition,
              library: entry.library,
              pairingStatus: "bilingual",
              englishName: entry.englishName,
              chineseName: entry.chineseName,
              conversionHash: "abc",
              textLanguage: "en",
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
    },
    async importSpellData() { return null; },
    async loadMonsterRecordForKey(key) { return { record: monsterByKey.get(key), snapshotId: "snap-ui" }; },
    async prepareMonsterDocument(entry) {
      return {
        document: {
          name: entry.englishName || entry.chineseName,
          type: "npc",
          img: "icons/monster.png",
          prototypeToken: { name: entry.englishName, width: 1, height: 1, texture: { src: "icons/monster.png" }, actorLink: false, disposition: -1 },
          system: {
            identifier: entry.key.split("|")[2],
            source: { book: entry.source, page: "1", custom: "", license: "", rules: "2024", revision: 1 },
            abilities: { str: { value: 10, proficient: 0, bonuses: { save: "", check: "" } }, dex: { value: 10, proficient: 0, bonuses: { save: "", check: "" } }, con: { value: 10, proficient: 0, bonuses: { save: "", check: "" } }, int: { value: 10, proficient: 0, bonuses: { save: "", check: "" } }, wis: { value: 10, proficient: 0, bonuses: { save: "", check: "" } }, cha: { value: 10, proficient: 0, bonuses: { save: "", check: "" } } },
            skills: {},
            attributes: { ac: { calc: "flat", flat: 12 }, hp: { value: 10, max: 10, temp: 0, formula: "2d8" }, init: { ability: "dex", bonus: "" }, movement: { walk: 30 }, senses: { ranges: {}, units: "ft", special: "" }, spellcasting: "", spell: { level: 0 } },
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
              snapshotId: "snap-ui",
              key: entry.key,
              prop: "monster",
              source: entry.source,
              rulesEdition: entry.rulesEdition,
              library: entry.library,
              pairingStatus: "bilingual",
              englishName: entry.englishName,
              chineseName: entry.chineseName,
              conversionHash: "def",
              textLanguage: "en",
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
    },
    async importMonsterData() { return null; },
    async loadEntityRecordForKey(_prop, key) { return { record: classByKey.get(key) ?? activeClasses[0], snapshotId: "snap-ui" }; },
    async prepareEntityDocument(_prop, entry) {
      return {
        prop: "class",
        documentName: "Item",
        document: {
          name: entry.englishName || entry.chineseName,
          type: "class",
          img: "icons/class.png",
          system: {
            identifier: entry.key.split("|")[2],
            description: { value: "<p>Class</p>", chat: "" },
            source: { book: entry.source, page: "1", rules: entry.rulesEdition },
            advancement: [],
          },
          effects: [],
          flags: {
            neptunium: {
              schemaVersion: 1,
              snapshotId: "snap-ui",
              key: entry.key,
              prop: "class",
              source: entry.source,
              rulesEdition: entry.rulesEdition,
              library: entry.library,
              pairingStatus: "bilingual",
              englishName: entry.englishName,
              chineseName: entry.chineseName,
              conversionHash: "ghi",
              textLanguage: "en",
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
    },
  };

  const BrowserCls = createNeptuniumBrowserClass({
    snapshotClient,
    importer,
    getUser: () => ({ isGM }),
    getSettings: () => ({
      activeSnapshotId: "snap-ui",
      snapshotStorePath: "neptunium-snapshots",
      defaultNameMode: "zh",
      defaultDescriptionLanguage: "zh",
      localMechanicsReuseMode: "all",
      allowPlayerBrowse: true,
    }),
    activateSnapshot: async () => {},
    getLang: () => lang,
    localize: key => key,
    format: (key, data = {}) => `${key}:${JSON.stringify(data)}`,
    notify: () => {},
  });

  return {
    BrowserCls,
    setActiveSpells(next) { activeSpells = next; },
  };
}

test("sort dropdown is always visible across Spells, Monsters, and Compendium and composes cleanly with Review Mode", async () => {
  const restore = installDomStubs();
  try {
    const { BrowserCls } = createSortAndPersistenceHarness({ isGM: true, lang: "en" });
    const app = new BrowserCls({ initialTab: "spells" });
    const root = await app._renderHTML();

    const spellView = findAll(root, n => hasClass(n, "np-spells-view"))[0];
    const spellSortSel = findAll(spellView, n => hasClass(n, "np-sort-select"))[0];
    assert.ok(spellSortSel, "Spells sort select must exist");
    assert.equal(spellSortSel.hidden, false, "Sort select must stay visible even when Review Mode is off");
    assert.equal(spellSortSel.value, "default");

    // 1. Sort Spells with Review Mode OFF
    spellSortSel.value = "level-desc";
    spellSortSel.onchange();
    const sortedRows = findAll(spellView, n => hasClass(n, "np-row"));
    assert.match(sortedRows[0].textContent, /Spell.LevelN:\{"level":8\}/);

    // 2. Toggle Review Mode ON -> switches to curated while keeping general sort remembered underneath
    const reviewBtn = findAll(root, n => hasClass(n, "np-review-toggle-btn"))[0];
    reviewBtn.onclick();
    assert.equal(reviewBtn.getAttribute("aria-pressed"), "true");
    assert.equal(spellSortSel.value, "curated");
    const optGroups = findAll(spellSortSel, n => n.tagName === "OPTGROUP");
    assert.equal(optGroups.length, 2, "Review Mode exposes Review Order + General Sort optgroups");
    const rowsInCurated = findAll(spellView, n => hasClass(n, "np-row"));
    assert.equal(rowsInCurated[0].dataset.key, "spell|phb|witch bolt");

    // 3. Can still pick a general sort (e.g. name-asc) inside Review Mode
    spellSortSel.value = "name-asc";
    spellSortSel.onchange();
    const rowsByName = findAll(spellView, n => hasClass(n, "np-row"));
    assert.equal(rowsByName[0].dataset.key, "spell|xphb|zz-59");

    // Switch to pending-first (keeps general sort as secondary ordering for non-curated items)
    spellSortSel.value = "pending-first";
    spellSortSel.onchange();

    // 4. Toggle Review Mode OFF -> restores the remembered normal sort ("level-desc"), not hardcoded "default"
    reviewBtn.onclick();
    assert.equal(reviewBtn.getAttribute("aria-pressed"), "false");
    assert.equal(spellSortSel.hidden, false);
    assert.equal(spellSortSel.value, "level-desc");
    assert.match(findAll(spellView, n => hasClass(n, "np-row"))[0].textContent, /Spell.LevelN:\{"level":8\}/);

    // 5. Monsters tab always-visible CR sort
    const tabBtns = findAll(root, n => hasClass(n, "np-tab-btn"));
    tabBtns[1].onclick();
    await flushMicrotasks();
    const monsterView = findAll(root, n => hasClass(n, "np-monsters-view"))[0];
    const monsterSortSel = findAll(monsterView, n => hasClass(n, "np-sort-select"))[0];
    assert.equal(monsterSortSel.hidden, false);
    monsterSortSel.value = "cr-desc";
    monsterSortSel.onchange();
    assert.equal(
      findAll(monsterView, n => hasClass(n, "np-row"))[0].dataset.key,
      "monster|xmm|dragon",
    );

    // 6. Compendium tab always-visible sort
    tabBtns[2].onclick();
    await flushMicrotasks();
    const compView = findAll(root, n => hasClass(n, "np-compendium-view"))[0];
    const classBtn = findAll(compView, n => hasClass(n, "np-cat-btn") && n.dataset.entityType === "class")[0];
    classBtn.onclick();
    await flushMicrotasks();
    const compSortSel = findAll(compView, n => hasClass(n, "np-sort-select"))[0];
    assert.equal(compSortSel.hidden, false);
    compSortSel.value = "name-desc";
    compSortSel.onchange();
    assert.equal(
      findAll(compView, n => hasClass(n, "np-row"))[0].dataset.key,
      "class|xphb|wizard",
    );
  } finally {
    restore();
  }
});

test("browser persists UI state across close/reopen on one instance and across reloads via client setting", async () => {
  const restore = installDomStubs();
  const prevGame = globalThis.game;
  const settingsMap = new Map();
  let setCalls = 0;

  globalThis.game = {
    settings: {
      get(ns, key) {
        return settingsMap.get(`${ns}.${key}`);
      },
      async set(ns, key, val) {
        setCalls += 1;
        settingsMap.set(`${ns}.${key}`, val);
      },
    },
  };

  try {
    const { BrowserCls, setActiveSpells } = createSortAndPersistenceHarness({ isGM: true, lang: "en" });
    const host = new StubDomElement("div");

    // 1. First open with no persisted state does not write settings spuriously during hydration
    const app1 = new BrowserCls();
    const root1 = await app1._renderHTML();
    app1._replaceHTML(root1, host);
    await app1._onRender({}, {});
    assert.equal(setCalls, 0);

    // Mutate Spells UI state: Review Mode ON, pick review sort, general sort, filter, rows past the first batch, scroll, preview options
    const spellView1 = findAll(root1, n => hasClass(n, "np-spells-view"))[0];
    const spellSort1 = findAll(spellView1, n => hasClass(n, "np-sort-select"))[0];
    spellSort1.value = "level-asc";
    spellSort1.onchange();

    const reviewBtn1 = findAll(root1, n => hasClass(n, "np-review-toggle-btn"))[0];
    reviewBtn1.onclick();
    spellSort1.value = "pending-first";
    spellSort1.onchange();

    scrollStubToEnd(findAll(spellView1, n => hasClass(n, "np-list"))[0]);
    await flushMicrotasks();

    const spellRowsLoaded = findAll(spellView1, n => hasClass(n, "np-row"));
    const loadedSpellRows = spellRowsLoaded.length;
    assert.ok(loadedSpellRows > 50, "scrolling to the end renders rows past the first batch");
    const targetSpellKey = spellRowsLoaded[53].dataset.key;
    spellRowsLoaded[53].onclick();
    await flushMicrotasks();

    const detailPane1 = findAll(spellView1, n => hasClass(n, "np-detail"))[0];
    const spellDetailSelects = findAll(detailPane1, n => n.tagName === "SELECT");
    spellDetailSelects[0].value = "bilingual";
    spellDetailSelects[0].onchange();
    spellDetailSelects[1].value = "en";
    spellDetailSelects[1].onchange();
    await flushMicrotasks();

    const spellList1 = findAll(spellView1, n => hasClass(n, "np-list"))[0];
    spellList1.scrollTop = 210;
    detailPane1.scrollTop = 140;

    // Also switch to Compendium -> Class and pick sort before closing
    const tabBtns1 = findAll(root1, n => hasClass(n, "np-tab-btn"));
    tabBtns1[2].onclick();
    await flushMicrotasks();
    const compView1 = findAll(root1, n => hasClass(n, "np-compendium-view"))[0];
    const classCat1 = findAll(compView1, n => hasClass(n, "np-cat-btn") && n.dataset.entityType === "class")[0];
    classCat1.onclick();
    await flushMicrotasks();
    const compSort1 = findAll(compView1, n => hasClass(n, "np-sort-select"))[0];
    compSort1.value = "name-desc";
    compSort1.onchange();
    await flushMicrotasks();
    const compRows1 = findAll(compView1, n => hasClass(n, "np-row"));
    compRows1[1].onclick();
    await flushMicrotasks();
    findAll(compView1, n => hasClass(n, "np-filter-more-toggle"))[0].onclick();

    // Leave Compendium active to test activeTab restoration. Foundry persists before the closing transition and
    // removes the window before `_onClose`, so the detached list reads as unscrolled by then.
    await app1._preClose();
    spellList1.scrollTop = 0;
    detailPane1.scrollTop = 0;
    await app1._onClose();

    const savedJson = settingsMap.get(`neptunium.${SETTING_BROWSER_UI_STATE_JSON}`);
    assert.ok(typeof savedJson === "string" && savedJson.length > 0);
    const parsedSaved = parseBrowserUiState(savedJson);
    assert.equal(parsedSaved.activeTab, "compendium");
    assert.equal(parsedSaved.reviewMode, true);
    assert.equal(parsedSaved.nameMode, "bilingual");
    assert.equal(parsedSaved.descLang, "en");
    assert.equal("targetId" in parsedSaved, false, "the browser no longer keeps an import target");
    assert.equal(parsedSaved.spells.sortMode, "level-asc");
    assert.equal(parsedSaved.spells.reviewSortMode, "pending-first");
    assert.equal(parsedSaved.spells.listRowCount, loadedSpellRows);
    assert.equal(parsedSaved.spells.selectedKey, targetSpellKey);
    assert.equal(parsedSaved.spells.listScrollTop, 210);
    assert.equal(parsedSaved.spells.detailScrollTop, 140);
    assert.equal(parsedSaved.compendium.entityType, "class");
    assert.equal(parsedSaved.compendium.sortMode, "name-desc");
    assert.equal(parsedSaved.compendium.selectedKey, "class|phb|bard");
    assert.equal(parsedSaved.compendium.moreFiltersOpen, true);
    assert.equal(parsedSaved.spells.moreFiltersOpen, false);

    // 2. Reopen SAME closed instance
    const rootReopen = await app1._renderHTML();
    app1._replaceHTML(rootReopen, host);
    await app1._onRender({}, {});
    assert.equal(app1.tab, "compendium");
    const compViewReopen = findAll(rootReopen, n => hasClass(n, "np-compendium-view"))[0];
    assert.equal(compViewReopen.hidden, false);
    assert.equal(findAll(compViewReopen, n => hasClass(n, "np-sort-select"))[0].value, "name-desc");
    assert.equal(findAll(compViewReopen, n => hasClass(n, "np-filter-more"))[0].hidden, false, "the open More Filters disclosure is restored");
    assert.equal(
      findAll(compViewReopen, n => hasClass(n, "np-row") && n.getAttribute("aria-selected") === "true")[0]?.dataset.key,
      "class|phb|bard",
    );

    // Switch to Spells on reopened instance -> Review Mode, sort, rendered rows, selection, preview options, and scroll ALL preserved!
    const tabBtnsReopen = findAll(rootReopen, n => hasClass(n, "np-tab-btn"));
    tabBtnsReopen[0].onclick();
    await flushMicrotasks();

    const spellViewReopen = findAll(rootReopen, n => hasClass(n, "np-spells-view"))[0];
    assert.equal(findAll(rootReopen, n => hasClass(n, "np-review-toggle-btn"))[0].getAttribute("aria-pressed"), "true");
    assert.equal(findAll(spellViewReopen, n => hasClass(n, "np-sort-select"))[0].value, "pending-first");
    assert.equal(countRenderedRows(spellViewReopen), loadedSpellRows);
    assert.equal(
      findAll(spellViewReopen, n => hasClass(n, "np-row") && n.getAttribute("aria-selected") === "true")[0]?.dataset.key,
      targetSpellKey,
    );
    assert.equal(findAll(spellViewReopen, n => hasClass(n, "np-list"))[0].scrollTop, 210);
    assert.equal(findAll(spellViewReopen, n => hasClass(n, "np-detail"))[0].scrollTop, 140);
    const reopenedDetailSelects = findAll(findAll(spellViewReopen, n => hasClass(n, "np-detail"))[0], n => n.tagName === "SELECT");
    assert.equal(reopenedDetailSelects[0].value, "bilingual");
    assert.equal(reopenedDetailSelects[1].value, "en");
    assert.equal(reopenedDetailSelects.length, 2);

    // 3. Brand new BrowserCls instance (simulating full page reload) with Spells tab saved active
    settingsMap.set(`neptunium.${SETTING_BROWSER_UI_STATE_JSON}`, serializeBrowserUiState({
      ...parsedSaved,
      activeTab: "spells",
      spells: {
        ...parsedSaved.spells,
        filters: { ...parsedSaved.spells.filters, source: "NONEXISTENT_BOOK" },
      },
    }));
    const appReloaded = new BrowserCls();
    const rootReloaded = await appReloaded._renderHTML();
    appReloaded._replaceHTML(rootReloaded, host);
    // Foundry inserts a first render only after `_replaceHTML`, so the browser drops scroll offsets written earlier.
    const reloadedList = findAll(rootReloaded, n => hasClass(n, "np-spells-view"))
      .flatMap(view => findAll(view, n => hasClass(n, "np-list")))[0];
    reloadedList.scrollTop = 0;
    await appReloaded._onRender({}, {});
    assert.equal(appReloaded.tab, "spells");
    assert.equal(reloadedList.scrollTop, 210, "the active tab restores its list offset once the window is inserted");

    // Stale source facet recovered cleanly instead of getting stuck with 0 results
    const reloadedSpellView = findAll(rootReloaded, n => hasClass(n, "np-spells-view"))[0];
    const reloadedRows = findAll(reloadedSpellView, n => hasClass(n, "np-row"));
    assert.ok(reloadedRows.length > 0, "Stale source filter must reconcile when snapshot has valid entries");

    // 4. Non-GM reload ignores reviewMode=true safely
    const playerHarness = createSortAndPersistenceHarness({ isGM: false, lang: "en" });
    const playerApp = new playerHarness.BrowserCls();
    const playerRoot = await playerApp._renderHTML();
    assert.equal(findAll(playerRoot, n => hasClass(n, "np-review-toggle-btn"))[0].hidden, true);
    const playerSortSel = findAll(playerRoot, n => hasClass(n, "np-sort-select"))[0];
    assert.equal(playerSortSel.value, "level-asc");

    // 5. Snapshot switch without previously selected spell falls back cleanly to first available spell
    setActiveSpells([
      {
        key: "spell|xphb|replacement",
        bucket: "00",
        source: "XPHB",
        rulesEdition: "2024",
        library: "official",
        pairingStatus: "bilingual",
        englishName: "Replacement Spell",
        chineseName: "替代法术",
        level: 1,
        school: "V",
        ritual: false,
        concentration: false,
        hasSideData: false,
      },
    ]);
    const fallbackApp = new BrowserCls();
    const fallbackRoot = await fallbackApp._renderHTML();
    const fallbackSpellView = findAll(fallbackRoot, n => hasClass(n, "np-spells-view"))[0];
    assert.equal(
      findAll(fallbackSpellView, n => hasClass(n, "np-row") && n.getAttribute("aria-selected") === "true")[0]?.dataset.key,
      "spell|xphb|replacement",
    );

    // 6. Explicit initialTab/initialKey overrides restored activeTab
    const overrideApp = new BrowserCls({ initialTab: "monsters", initialKey: "monster|xmm|dragon" });
    const overrideRoot = await overrideApp._renderHTML();
    assert.equal(overrideApp.tab, "monsters");
    const overrideMonsterView = findAll(overrideRoot, n => hasClass(n, "np-monsters-view"))[0];
    assert.equal(
      findAll(overrideMonsterView, n => hasClass(n, "np-row") && n.getAttribute("aria-selected") === "true")[0]?.dataset.key,
      "monster|xmm|dragon",
    );
  } finally {
    globalThis.game = prevGame;
    restore();
  }
});
