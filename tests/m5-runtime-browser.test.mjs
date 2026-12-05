import test from "node:test";
import assert from "node:assert/strict";

import {
  NEPTUNIUM_CLASS_PACK_ID,
  NEPTUNIUM_ITEM_PACK_ID,
  NEPTUNIUM_RULE_PACK_ID,
  NEPTUNIUM_TABLE_PACK_ID,
  buildNeptuniumDragData,
  buildVirtualCompendiumUuid,
  parseVirtualCompendiumUuid,
  reconstructGenericEntityIndexShape,
} from "../module/scripts/domain/ecosystem.mjs";
import {
  extractGenericEntityFacets,
  filterGenericEntityIndex,
  getEntityDocumentName,
} from "../module/scripts/domain/entity-index.mjs";
import { createNeptuniumBrowserClass } from "../module/scripts/runtime/browser-app.mjs";
import { createNeptuniumEcosystemBridge } from "../module/scripts/runtime/ecosystem-bridge.mjs";
import { findAll, hasClass, installDomStubs } from "./helpers/dom-stub.mjs";

test("entity-index filters and extracts facets cleanly across M5/M6 categories", () => {
  assert.equal(getEntityDocumentName("item"), "Item");
  assert.equal(getEntityDocumentName("table"), "RollTable");
  assert.equal(getEntityDocumentName("action"), "JournalEntry");
  assert.equal(getEntityDocumentName("condition"), "JournalEntry");
  assert.equal(getEntityDocumentName("monster"), "Actor");

  const items = [
    {
      key: "item|xphb|longsword",
      prop: "item",
      bucket: "01",
      source: "XPHB",
      rulesEdition: "2024",
      library: "official",
      pairingStatus: "bilingual",
      englishName: "Longsword",
      chineseName: "长剑",
      itemType: "M",
      rarity: "none",
      hasSideData: false,
    },
    {
      key: "item|xdmg|flame tongue",
      prop: "item",
      bucket: "02",
      source: "XDMG",
      rulesEdition: "2024",
      library: "official",
      pairingStatus: "bilingual",
      englishName: "Flame Tongue",
      chineseName: "火舌剑",
      itemType: "M",
      rarity: "rare",
      hasSideData: true,
    },
  ];
  const facets = extractGenericEntityFacets(items);
  assert.deepEqual(facets.rarities, ["none", "rare"]);
  assert.deepEqual(facets.itemTypes, ["M"]);

  assert.equal(filterGenericEntityIndex(items, { rarity: "rare" }).length, 1);
  assert.equal(filterGenericEntityIndex(items, { text: "火舌" })[0].key, "item|xdmg|flame tongue");

  const features = [
    {
      key: "classFeature|xphb|fighter:xphb@1|second wind",
      prop: "classFeature",
      bucket: "01",
      source: "XPHB",
      rulesEdition: "2024",
      library: "official",
      pairingStatus: "bilingual",
      englishName: "Second Wind",
      chineseName: "回气",
      className: "Fighter",
      level: 1,
      hasSideData: false,
    },
    {
      key: "classFeature|xphb|wizard:xphb@1|spellcasting",
      prop: "classFeature",
      bucket: "01",
      source: "XPHB",
      rulesEdition: "2024",
      library: "official",
      pairingStatus: "bilingual",
      englishName: "Spellcasting",
      chineseName: "施法",
      className: "Wizard",
      level: 1,
      hasSideData: false,
    },
  ];
  assert.equal(filterGenericEntityIndex(features, { className: "Fighter", level: 1 }).length, 1);
  assert.equal(filterGenericEntityIndex(features, { className: "Fighter", level: 2 }).length, 0);
});

test("config-driven generic entity browser switches categories, focuses entries, previews RollTables/Journals/Classes, and emits drags", async () => {
  const restore = installDomStubs();
  try {
    const indexes = {
      item: [
        {
          key: "item|xphb|longsword",
          prop: "item",
          bucket: "00",
          source: "XPHB",
          rulesEdition: "2024",
          library: "official",
          pairingStatus: "bilingual",
          englishName: "Longsword",
          chineseName: "长剑",
          itemType: "M",
          rarity: "none",
          hasSideData: false,
        },
      ],
      table: [
        {
          key: "table|xphb|wild magic surge",
          prop: "table",
          bucket: "00",
          source: "XPHB",
          rulesEdition: "2024",
          library: "official",
          pairingStatus: "bilingual",
          englishName: "Wild Magic Surge",
          chineseName: "狂野魔法浪涌",
          hasSideData: false,
        },
      ],
      action: [
        {
          key: "action|xphb|dash",
          prop: "action",
          bucket: "00",
          source: "XPHB",
          rulesEdition: "2024",
          library: "official",
          pairingStatus: "bilingual",
          englishName: "Dash",
          chineseName: "疾走",
          hasSideData: false,
        },
      ],
      class: [
        {
          key: "class|xphb|fighter",
          prop: "class",
          bucket: "00",
          source: "XPHB",
          rulesEdition: "2024",
          library: "official",
          pairingStatus: "bilingual",
          englishName: "Fighter",
          chineseName: "战士",
          hasSideData: false,
        },
      ],
    };

    const previewDocs = {
      "item|xphb|longsword": {
        prop: "item",
        documentName: "Item",
        document: {
          name: "长剑",
          type: "weapon",
          img: "icons/sword.webp",
          system: {
            identifier: "longsword",
            description: { value: "<p>标准长剑。</p>", chat: "" },
            source: { book: "XPHB", page: "215", rules: "2024" },
            rarity: "",
            activities: {},
            advancement: [],
          },
          effects: [],
          flags: { neptunium: { key: "item|xphb|longsword", prop: "item", source: "XPHB", rulesEdition: "2024", library: "official", pairingStatus: "bilingual", englishName: "Longsword", chineseName: "长剑" } },
        },
        warnings: [],
        degraded: false,
        srdReused: false,
        srdSourceUuid: null,
      },
      "table|xphb|wild magic surge": {
        prop: "table",
        documentName: "RollTable",
        document: {
          name: "狂野魔法浪涌",
          img: "icons/table.webp",
          description: "<p>掷骰表说明。</p>",
          formula: "1d100",
          replacement: true,
          displayRoll: true,
          results: [{ _id: "res0000000000001", type: "text", name: "施放火球术", description: "<p>施放火球术</p>", range: [1, 100], weight: 1, drawn: false }],
          flags: { neptunium: { key: "table|xphb|wild magic surge", prop: "table", source: "XPHB", rulesEdition: "2024", library: "official", pairingStatus: "bilingual", englishName: "Wild Magic Surge", chineseName: "狂野魔法浪涌" } },
        },
        warnings: [],
        degraded: false,
        srdReused: false,
        srdSourceUuid: null,
      },
      "action|xphb|dash": {
        prop: "action",
        documentName: "JournalEntry",
        document: {
          name: "疾走",
          pages: [{ _id: "pg00000000000001", name: "疾走", type: "text", text: { content: "<p>获得额外移动力。</p>", format: 1 } }],
          flags: { neptunium: { key: "action|xphb|dash", prop: "action", source: "XPHB", rulesEdition: "2024", library: "official", pairingStatus: "bilingual", englishName: "Dash", chineseName: "疾走" } },
        },
        warnings: [],
        degraded: false,
        srdReused: false,
        srdSourceUuid: null,
      },
      "class|xphb|fighter": {
        prop: "class",
        documentName: "Item",
        document: {
          name: "战士",
          type: "class",
          img: "icons/fighter.webp",
          system: {
            identifier: "fighter",
            description: { value: "<p>武器大师。</p>", chat: "" },
            source: { book: "XPHB", page: "91", rules: "2024" },
            hd: { denomination: "d10", spent: 0, additional: "" },
            spellcasting: { progression: "none", ability: "", preparation: { formula: "" } },
            advancement: [
              { _id: "adv0000000000001", type: "HitPoints", level: 0, title: "Hit Points", configuration: {} },
              { _id: "adv0000000000002", type: "Subclass", level: 3, title: "Fighter Subclass", configuration: {} },
              { _id: "adv0000000000003", type: "AbilityScoreImprovement", level: 4, title: "ASI", configuration: {} },
            ],
          },
          effects: [],
          flags: { neptunium: { key: "class|xphb|fighter", prop: "class", source: "XPHB", rulesEdition: "2024", library: "official", pairingStatus: "bilingual", englishName: "Fighter", chineseName: "战士" } },
        },
        warnings: [],
        degraded: false,
        srdReused: false,
        srdSourceUuid: null,
      },
    };

    const importedCalls = [];
    const BrowserCls = createNeptuniumBrowserClass({
      snapshotClient: {
        clearCache() {},
        async fetchRegistry() {
          return { ok: true, storePath: "neptunium-snapshots", registry: { schemaVersion: 1, activeSnapshotId: "snap-m5", snapshots: [] } };
        },
        async fetchManifest() {
          return {
            schemaVersion: 1,
            id: "snap-m5",
            createdAt: "2026-11-30T00:00:00Z",
            entityTypes: ["spell", "monster", "item", "table", "action", "class"],
            contentHash: "a".repeat(64),
            sources: { english: { kind: "local-zip" }, chinese: { kind: "local-5etools-zh" } },
            counts: { total: 4, bilingual: 4, enOnly: 0, zhOnly: 0, conflicts: 0, withSideData: 0 },
          };
        },
        async fetchSourceCatalog() { return []; },
        async fetchSpellIndex() { return []; },
        async fetchSpellRecord() { return null; },
        async fetchMonsterIndex() { return []; },
        async fetchMonsterRecord() { return null; },
        async fetchEntityIndex(_store, _snap, prop) { return indexes[prop] ?? []; },
        async fetchEntityRecord() { return null; },
      },
      importer: {
        async resolveActiveContext() { return { snapshotId: "snap-m5", storePath: "neptunium-snapshots" }; },
        async loadRecordForKey() { throw new Error("unused"); },
        async prepareSpellDocument() { throw new Error("unused"); },
        async importSpellData() { return null; },
        async loadMonsterRecordForKey() { throw new Error("unused"); },
        async prepareMonsterDocument() { throw new Error("unused"); },
        async importMonsterData() { return null; },
        async loadEntityRecordForKey(_prop, key) { return { record: { key }, snapshotId: "snap-m5" }; },
        async prepareEntityDocument(_prop, record) { return previewDocs[record.key]; },
        async importEntityData(prop, doc, targetId) {
          importedCalls.push({ prop, name: doc.name, targetId });
          return { name: doc.name };
        },
      },
      getSettings: () => ({
        activeSnapshotId: "snap-m5",
        snapshotStorePath: "neptunium-snapshots",
        defaultNameMode: "zh",
        defaultDescriptionLanguage: "zh",
        localMechanicsReuseMode: "all",
        allowPlayerBrowse: true,
      }),
      activateSnapshot: async () => {},
      localize: k => k,
      format: (k, d = {}) => `${k}:${JSON.stringify(d)}`,
      notify: () => {},
    });

    // Open directly to a RollTable via entityType initialTab
    const app = new BrowserCls({ initialTab: "table", initialKey: "table|xphb|wild magic surge" });
    const root = await app._renderHTML();
    assert.equal(app.tab, "compendium");
    const compendiumView = findAll(root, n => hasClass(n, "np-compendium-view"))[0];
    assert.equal(compendiumView.hidden, false);
    assert.equal(findAll(compendiumView, n => hasClass(n, "np-detail-title"))[0]?.textContent, "狂野魔法浪涌");
    const tableRow = findAll(compendiumView, n => hasClass(n, "np-row"))[0];
    let dragStr = "";
    tableRow.ondragstart({ dataTransfer: { setData(_m, v) { dragStr = v; } } });
    assert.equal(JSON.parse(dragStr).type, "RollTable");

    // Jump to Action (JournalEntry)
    await app.navigate({ tab: "action", key: "action|xphb|dash" });
    assert.equal(findAll(compendiumView, n => hasClass(n, "np-detail-title"))[0]?.textContent, "疾走");
    const actionRow = findAll(compendiumView, n => hasClass(n, "np-row"))[0];
    actionRow.ondragstart({ dataTransfer: { setData(_m, v) { dragStr = v; } } });
    assert.equal(JSON.parse(dragStr).type, "JournalEntry");

    // Jump to Class (1-20 progression preview rendered)
    await app.navigate({ tab: "class", key: "class|xphb|fighter" });
    assert.equal(findAll(compendiumView, n => hasClass(n, "np-detail-title"))[0]?.textContent, "战士");
    const progList = findAll(compendiumView, n => hasClass(n, "np-progression-list"))[0];
    assert.ok(progList, "Class detail preview should render 1-20 advancement progression list");
    assert.match(progList.textContent, /NEPTUNIUM\.Entity\.LevelN:\{"level":3\}/);
    assert.match(progList.textContent, /NEPTUNIUM\.Entity\.LevelN:\{"level":4\}/);

    // Verify classFeature level filter uses Filter.ClassLevelAll (not spell LevelAll)
    const levelAllOption = findAll(compendiumView, n => n.tagName === "OPTION" && n.textContent === "NEPTUNIUM.Filter.ClassLevelAll");
    assert.ok(levelAllOption.length >= 1, "Generic entity level filter must use NEPTUNIUM.Filter.ClassLevelAll");

    // The drag handle carries the class entry with the previewed text choices; the browser imports nothing itself
    const dragHandle = findAll(compendiumView, n => hasClass(n, "np-drag-handle"))[0];
    dragHandle.ondragstart({ dataTransfer: { setData(_m, v) { dragStr = v; } } });
    assert.deepEqual(
      (({ type, prop, key, nameMode, descriptionLanguage }) => ({ type, prop, key, nameMode, descriptionLanguage }))(JSON.parse(dragStr)),
      { type: "Item", prop: "class", key: "class|xphb|fighter", nameMode: "zh", descriptionLanguage: "zh" },
    );
    assert.equal(findAll(compendiumView, n => hasClass(n, "np-btn-primary")).length, 0);
    assert.equal(importedCalls.length, 0);
  } finally {
    restore();
  }
});

test("ecosystem bridge syncs M5/M6 virtual packs and intercepts Item, RollTable, and JournalEntry drops without leaking virtual UUIDs", async () => {
  const itemUuid = buildVirtualCompendiumUuid("item", "item|xphb|longsword");
  const tableUuid = buildVirtualCompendiumUuid("table", "table|xphb|wild magic surge");
  const actionUuid = buildVirtualCompendiumUuid("action", "action|xphb|dash");
  const classUuid = buildVirtualCompendiumUuid("class", "class|xphb|fighter");

  assert.equal(parseVirtualCompendiumUuid(itemUuid)?.collection, NEPTUNIUM_ITEM_PACK_ID);
  assert.equal(parseVirtualCompendiumUuid(tableUuid)?.collection, NEPTUNIUM_TABLE_PACK_ID);
  assert.equal(parseVirtualCompendiumUuid(tableUuid)?.docType, "RollTable");
  assert.equal(parseVirtualCompendiumUuid(actionUuid)?.collection, NEPTUNIUM_RULE_PACK_ID);
  assert.equal(parseVirtualCompendiumUuid(actionUuid)?.docType, "JournalEntry");
  assert.equal(parseVirtualCompendiumUuid(classUuid)?.collection, NEPTUNIUM_CLASS_PACK_ID);

  const shapedItem = reconstructGenericEntityIndexShape({
    key: "item|xphb|longsword",
    prop: "item",
    bucket: "00",
    source: "XPHB",
    rulesEdition: "2024",
    library: "official",
    pairingStatus: "bilingual",
    englishName: "Longsword",
    chineseName: "长剑",
    itemType: "M",
    rarity: "none",
    hasSideData: false,
  });
  assert.equal(shapedItem.type, "weapon");
  assert.equal(shapedItem.name, "长剑");

  class MockItem {
    constructor(data) { this.data = data; this.name = data.name; }
    static async fromDropData(data) { return { fallback: "Item", data }; }
  }
  class MockActor {
    static async fromDropData(data) { return { fallback: "Actor", data }; }
  }
  class MockRollTable {
    static async fromDropData(data) { return { fallback: "RollTable", data }; }
  }
  class MockJournalEntry {
    static async fromDropData(data) { return { fallback: "JournalEntry", data }; }
  }

  const fakeQiItems = new Map();
  const fakeQi = {
    searchLib: {
      index: { everything: [] },
      addItem(it) { fakeQiItems.set(it.uuid, it); fakeQi.searchLib.index.everything.push({ item: it }); },
      removeItem(uuid) { fakeQiItems.delete(uuid); },
    },
  };
  const tsPacks = new Map();
  const fakeTs = {
    sources: { DEFAULT_PUBLICATION_CATALOG: { lookup: () => [] } },
    catalog: {
      registerPublications() {},
      unregisterPublications() {},
      registerPackProvider(id, specs) { tsPacks.set(id, specs); },
      unregisterPackProvider(id) { tsPacks.delete(id); },
    },
  };

  const materializedFlags = [];
  const createdTables = [];
  const createdJournals = [];

  const bridge = createNeptuniumEcosystemBridge({
    snapshotClient: /** @type {any} */ ({
      async fetchSpellIndex() { return []; },
      async fetchMonsterIndex() { return []; },
      async fetchSourceCatalog() { return []; },
      async fetchEntityIndex(_store, _snap, prop) {
        if (prop === "item") return [{ key: "item|xphb|longsword", prop: "item", bucket: "00", source: "XPHB", rulesEdition: "2024", library: "official", pairingStatus: "bilingual", englishName: "Longsword", chineseName: "长剑", itemType: "M", hasSideData: false }];
        if (prop === "table") return [{ key: "table|xphb|wild magic surge", prop: "table", bucket: "00", source: "XPHB", rulesEdition: "2024", library: "official", pairingStatus: "bilingual", englishName: "Wild Magic Surge", chineseName: "狂野魔法浪涌", hasSideData: false }];
        if (prop === "action") return [{ key: "action|xphb|dash", prop: "action", bucket: "00", source: "XPHB", rulesEdition: "2024", library: "official", pairingStatus: "bilingual", englishName: "Dash", chineseName: "疾走", hasSideData: false }];
        if (prop === "class") return [{ key: "class|xphb|fighter", prop: "class", bucket: "00", source: "XPHB", rulesEdition: "2024", library: "official", pairingStatus: "bilingual", englishName: "Fighter", chineseName: "战士", hasSideData: false }];
        return [];
      },
    }),
    importer: /** @type {any} */ ({
      async resolveActiveContext() { return { snapshotId: "snap-m5", storePath: "neptunium-snapshots" }; },
      async loadEntityRecordForKey(prop, key) { return { record: { prop, key }, snapshotId: "snap-m5" }; },
      async prepareEntityDocument(prop, record, opts) {
        materializedFlags.push({ prop, materialize: Boolean(opts?.materializeDependencies) });
        const docName = getEntityDocumentName(prop);
        return {
          prop,
          documentName: docName,
          document: {
            name: prop === "table" ? "狂野魔法浪涌" : (prop === "action" ? "疾走" : "战士"),
            ...(docName === "Item" ? { type: prop === "class" ? "class" : "weapon", system: {} } : {}),
            _stats: { compendiumSource: buildVirtualCompendiumUuid(prop, record.key) },
            flags: { neptunium: { prop, key: record.key, snapshotId: "snap-m5" } },
          },
        };
      },
      async importEntityData(prop, doc) {
        assert.equal(doc._stats?.compendiumSource, undefined, "Virtual compendiumSource must be stripped before import");
        if (prop === "table") {
          const created = { id: "tbl1", uuid: "RollTable.tbl1", visible: true, ...doc };
          createdTables.push(created);
          return created;
        }
        const created = { id: "jrn1", uuid: "JournalEntry.jrn1", visible: true, ...doc };
        createdJournals.push(created);
        return created;
      },
    }),
    getSettings: () => ({
      activeSnapshotId: "snap-m5",
      snapshotStorePath: "neptunium-snapshots",
      defaultNameMode: "zh",
      defaultDescriptionLanguage: "zh",
      localMechanicsReuseMode: "all",
      allowPlayerBrowse: true,
      globalSearchEntities: "all",
      globalSearchLibraries: "all",
    }),
    canBrowse: () => true,
    canCreateWorldActor: () => true,
    canCreateWorldTable: () => true,
    canCreateWorldJournal: () => true,
    openBrowser: async () => {},
    localize: k => k,
    getQuickInsert: () => /** @type {any} */ (fakeQi),
    getTruesightApi: () => fakeTs,
    getWorldCollection: docType => (docType === "RollTable" ? createdTables : (docType === "JournalEntry" ? createdJournals : [])),
    getDocumentDropTargets: docType => (
      docType === "Item" ? [MockItem]
        : docType === "Actor" ? [MockActor]
          : docType === "RollTable" ? [MockRollTable]
            : [MockJournalEntry]
    ),
  });

  const summary = await bridge.syncEcosystem();
  assert.equal(summary.quickInsertCount, 4);
  assert.equal(summary.truesightRegistered, true);
  assert.ok(tsPacks.get("neptunium").has(NEPTUNIUM_ITEM_PACK_ID));
  assert.ok(tsPacks.get("neptunium").has(NEPTUNIUM_TABLE_PACK_ID));
  assert.ok(tsPacks.get("neptunium").has(NEPTUNIUM_RULE_PACK_ID));
  assert.ok(tsPacks.get("neptunium").has(NEPTUNIUM_CLASS_PACK_ID));

  bridge.installDropInterceptors();

  // Class drop onto Actor sheet -> transient Item with materializeDependencies=true and stripped virtual source
  const droppedClass = await MockItem.fromDropData(buildNeptuniumDragData({
    prop: "class",
    key: "class|xphb|fighter",
    uuid: classUuid,
    snapshotId: "snap-m5",
  }));
  assert.ok(droppedClass instanceof MockItem);
  assert.equal(droppedClass.data._stats?.compendiumSource, undefined);
  assert.deepEqual(materializedFlags.pop(), { prop: "class", materialize: true });

  // RollTable drop -> creates World RollTable once, reuses on subsequent drop
  const droppedTable1 = await MockRollTable.fromDropData({ type: "RollTable", uuid: tableUuid });
  assert.equal(droppedTable1.uuid, "RollTable.tbl1");
  const droppedTable2 = await MockRollTable.fromDropData({ type: "RollTable", uuid: tableUuid });
  assert.equal(droppedTable2.uuid, "RollTable.tbl1");
  assert.equal(createdTables.length, 1);

  // JournalEntry drop -> creates World JournalEntry once, reuses on subsequent drop
  const droppedJournal = await MockJournalEntry.fromDropData({ type: "JournalEntry", uuid: actionUuid });
  assert.equal(droppedJournal.uuid, "JournalEntry.jrn1");
  assert.equal(createdJournals.length, 1);
});
