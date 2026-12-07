import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

import { buildParentDisplayNames, lookupParentDisplayName } from "../module/scripts/domain/entity-index.mjs";
import { convertSpellRecord } from "../module/scripts/domain/spell-converter.mjs";
import { createNeptuniumBrowserClass } from "../module/scripts/runtime/browser-app.mjs";
import { createDefaultBrowserUiState, normalizeBrowserUiState } from "../module/scripts/runtime/browser-ui-state.mjs";
import { createDnd5eLabelResolver } from "../module/scripts/runtime/dnd5e-labels.mjs";
import {
  createCommonFacets,
  createEntityTabShell,
  parseIntegerFacet,
} from "../module/scripts/runtime/entity-tab-shell.mjs";
import { StubDomElement, findAll, hasClass, installDomStubs } from "./helpers/dom-stub.mjs";
import { astP, makeGenericShardRecord, makeSpellShardRecord } from "./helpers/uni-fixture.mjs";

const el = (tag, text = null, cls = null) => {
  const node = new StubDomElement(tag);
  if (text !== null && text !== undefined) node.textContent = text;
  if (cls) node.className = cls;
  return node;
};
const t = suffix => `NEPTUNIUM.${suffix}`;
const tf = (suffix, data) => `NEPTUNIUM.${suffix}:${JSON.stringify(data)}`;
const flush = () => new Promise(resolve => setTimeout(resolve, 0));

const ENTRIES = [
  { key: "a", source: "PHB", rulesEdition: "2014", library: "official", pairingStatus: "bilingual", level: 1, tag: "x" },
  { key: "b", source: "XPHB", rulesEdition: "2024", library: "ours", pairingStatus: "zh-only", level: 3, tag: "y" },
];

const uniqueSorted = (list, pick) => [...new Set(list.map(pick))].sort();

/**
 * Build a bare entity-tab shell over plain entries with a two-facet tab description plus the shared facets.
 * @param {{ initialFilters?: Record<string, unknown>, facets?: unknown[], withImportBar?: boolean }} [options]
 */
function makeShell(options = {}) {
  const env = { snapshotId: "snap", loadError: null, indexLoading: false, gm: true, openSnapshots: 0, states: 0, previewRequests: [] };
  const sortControl = el("select", null, "np-select np-sort-select");
  sortControl.value = "name-desc";
  const shell = createEntityTabShell({
    el,
    t,
    tf,
    viewClass: "np-test-view",
    detailAriaLabel: "Detail",
    countSummaryKey: "Filter.CountSummary",
    searchPlaceholder: "Search",
    facets: options.facets ?? [
      {
        kind: "select",
        key: "level",
        allLabel: "All levels",
        options: values => values.levels.map(level => ({ value: String(level), label: `Level ${level}` })),
        parse: parseIntegerFacet,
      },
      { kind: "checkbox", key: "tagged", label: "Tagged only" },
      ...createCommonFacets({
        t,
        editionLabel: edition => `Edition ${edition}`,
        libraryLabel: library => `Library ${library}`,
        pairingLabel: status => `Pairing ${status}`,
        buildSourceSelectItems: sources => sources.map(source => ({ value: source, label: source })),
      }),
    ],
    extractFacets: list => ({
      sources: uniqueSorted(list, e => e.source),
      editions: uniqueSorted(list, e => e.rulesEdition),
      libraries: uniqueSorted(list, e => e.library),
      pairingStatuses: uniqueSorted(list, e => e.pairingStatus),
      levels: uniqueSorted(list, e => e.level),
    }),
    sortControl,
    filterEntries: (list, filters) => list.filter(entry => (
      (filters.level === null || entry.level === filters.level)
      && (!filters.rulesEdition || entry.rulesEdition === filters.rulesEdition)
      && (!filters.source || entry.source === filters.source)
      && (!filters.tagged || entry.tag === "x")
      && (!filters.text || entry.key.includes(filters.text))
    )),
    messages: () => ({ loading: "loading", select: "select", emptySnapshot: "empty", noMatches: "no-matches" }),
    getSnapshotId: () => env.snapshotId,
    getLoadError: () => env.loadError,
    isIndexLoading: () => env.indexLoading,
    isGM: () => env.gm,
    openSnapshotsTab: () => { env.openSnapshots += 1; },
    describeRow: entry => ({ prop: "spell", meta: `meta:${entry.key}` }),
    createSourceBadge: (source, badgeOptions = {}) => el("span", source, `np-source-badge np-source-${badgeOptions.library}`),
    fetchPreview: async key => {
      env.previewRequests.push(key);
      if (key === "bad") throw new Error("boom");
      return { document: { flags: { neptunium: { key } } } };
    },
    renderDocument: (pane, previewResult) => {
      pane.append(el("p", `doc:${previewResult.document.flags.neptunium.key}`, "np-test-doc"));
      return options.withDragBar ? el("div", "drag", "np-drag-controls") : null;
    },
    initialState: options.initialState ?? (options.initialFilters ? { filters: options.initialFilters } : null),
    onStateChange: () => { env.states += 1; },
  });
  return { shell, env, sortControl };
}

const facetControl = (root, key) => findAll(root, n => n.dataset.facet === key)[0];
const rowKeys = root => findAll(root, n => hasClass(n, "np-row")).map(n => n.dataset.key);
const detailOf = root => findAll(root, n => hasClass(n, "np-detail"))[0];
const listText = root => findAll(root, n => hasClass(n, "np-list"))[0].textContent;

test("entity-tab shell generates labelled facet controls from descriptors and routes their changes", () => {
  const { shell, env } = makeShell();
  shell.setEntries(ENTRIES);
  const root = shell.element;

  const selects = findAll(root, n => n.tagName === "SELECT" && Boolean(n.dataset.facet));
  assert.deepEqual(selects.map(s => s.dataset.facet), ["level", "rulesEdition", "source", "library", "pairingStatus"]);
  assert.deepEqual(
    selects.map(s => s.getAttribute("aria-label")),
    ["All levels", "NEPTUNIUM.Filter.EditionAll", "NEPTUNIUM.Filter.SourceAll", "NEPTUNIUM.Filter.LibraryAll", "NEPTUNIUM.Filter.PairingAll"],
  );
  const levelSelect = facetControl(root, "level");
  assert.deepEqual(levelSelect.children.map(o => [o.value, o.textContent]), [["", "All levels"], ["1", "Level 1"], ["3", "Level 3"]]);
  assert.deepEqual(
    facetControl(root, "rulesEdition").children.map(o => o.textContent),
    ["NEPTUNIUM.Filter.EditionAll", "Edition 2014", "Edition 2024"],
  );
  const searchInput = findAll(root, n => hasClass(n, "np-search"))[0];
  assert.equal(searchInput.getAttribute("aria-label"), "Search");
  assert.equal(findAll(root, n => hasClass(n, "np-sort-select")).length, 1, "the tab's sort control joins the filter bar");

  levelSelect.value = "3";
  levelSelect.onchange();
  assert.equal(shell.getFilters().level, 3, "select values parse into the facet's filter value");
  assert.deepEqual(rowKeys(root), ["b"]);
  assert.equal(env.states, 1, "a facet change reports the new tab state");

  const tagged = facetControl(root, "tagged");
  assert.equal(tagged.type, "checkbox");
  tagged.checked = true;
  tagged.onchange();
  assert.equal(shell.getFilters().tagged, true);
  assert.deepEqual(rowKeys(root), []);
  assert.equal(listText(root), "no-matches");

  levelSelect.value = "";
  levelSelect.onchange();
  assert.equal(shell.getFilters().level, null, "the all option clears the facet");
  assert.deepEqual(rowKeys(root), ["a"]);
});

test("shared facets reject values outside their enumerations", () => {
  const facets = createCommonFacets({
    t,
    editionLabel: e => e,
    libraryLabel: l => l,
    pairingLabel: p => p,
    buildSourceSelectItems: sources => sources.map(value => ({ value, label: value })),
  });
  const byKey = Object.fromEntries(facets.map(facet => [facet.key, facet]));
  assert.deepEqual(Object.keys(byKey), ["rulesEdition", "source", "library", "pairingStatus"]);
  assert.equal(byKey.rulesEdition.parse("2024"), "2024");
  assert.equal(byKey.rulesEdition.parse("3.5e"), null);
  assert.equal(byKey.library.parse("third-party"), "third-party");
  assert.equal(byKey.library.parse("homebrew"), null);
  assert.equal(byKey.pairingStatus.parse("en-only"), "en-only");
  assert.equal(byKey.pairingStatus.parse("both"), null);
  assert.equal(byKey.source.parse, undefined, "source codes are open-ended");
  assert.equal(parseIntegerFacet("12"), 12);
  assert.equal(parseIntegerFacet("1.5"), null);
  assert.equal(parseIntegerFacet("-1"), null);
});

test("persisted facet values restore, invalid ones are rejected, and stale ones reset once entries load", () => {
  const { shell } = makeShell({
    initialFilters: {
      text: "a",
      level: "abc",
      rulesEdition: "3.5e",
      library: "ours",
      pairingStatus: "zh-only",
      source: "MM",
      tagged: "yes",
      unrelated: 1,
    },
  });
  assert.deepEqual(shell.getFilters(), {
    text: "a",
    level: null,
    tagged: false,
    rulesEdition: null,
    source: "MM",
    library: "ours",
    pairingStatus: "zh-only",
  });

  shell.setEntries([]);
  assert.equal(shell.getFilters().source, "MM", "an empty or failed load keeps the persisted filter");

  shell.setEntries(ENTRIES);
  assert.equal(shell.getFilters().source, null, "a source the snapshot no longer offers falls back to all");
  assert.equal(facetControl(shell.element, "source").value, "");
  assert.equal(shell.getFilters().library, "ours");
  assert.equal(facetControl(shell.element, "library").value, "ours");

  const restoredLevel = makeShell({ initialFilters: { level: 3, tagged: true } }).shell;
  restoredLevel.setEntries(ENTRIES);
  assert.equal(restoredLevel.getFilters().level, 3, "numeric persisted values restore through the facet parser");
  assert.equal(facetControl(restoredLevel.element, "level").value, "3");
  assert.equal(facetControl(restoredLevel.element, "tagged").checked, true);
});

test("focusing a filtered-out entry clears the search, every select, and every checkbox", async () => {
  const { shell } = makeShell({ initialFilters: { text: "b", level: 3, tagged: true, rulesEdition: "2024" } });
  shell.setEntries(ENTRIES);
  assert.deepEqual(rowKeys(shell.element), []);

  assert.equal(await shell.focusKey("a"), true);
  assert.deepEqual(shell.getFilters(), {
    text: "",
    level: null,
    tagged: false,
    rulesEdition: null,
    source: null,
    library: null,
    pairingStatus: null,
  });
  assert.equal(findAll(shell.element, n => hasClass(n, "np-search"))[0].value, "");
  assert.equal(facetControl(shell.element, "level").value, "");
  assert.equal(facetControl(shell.element, "tagged").checked, false);
  assert.deepEqual(rowKeys(shell.element), ["a", "b"]);
  assert.equal(findAll(shell.element, n => hasClass(n, "np-test-doc"))[0]?.textContent, "doc:a");
});

test("the shell renders the list and detail state ladder before handing a loaded document to the tab", async () => {
  const { shell, env } = makeShell();
  const root = shell.element;

  env.snapshotId = null;
  shell.setEntries([]);
  const missing = findAll(detailOf(root), n => hasClass(n, "np-empty-state"))[0];
  assert.ok(missing, "no snapshot shows the missing-snapshot state");
  assert.equal(findAll(missing, n => n.tagName === "H3")[0].textContent, "NEPTUNIUM.Snapshot.MissingTitle");
  assert.equal(findAll(missing, n => n.tagName === "P")[0].textContent, "NEPTUNIUM.Snapshot.MissingBodyGM");
  const openButton = findAll(missing, n => hasClass(n, "np-open-snapshots-btn"))[0];
  openButton.onclick();
  assert.equal(env.openSnapshots, 1, "the GM button opens the Snapshots tab");
  assert.equal(listText(root), "NEPTUNIUM.Snapshot.None");

  env.gm = false;
  shell.render();
  assert.equal(findAll(detailOf(root), n => n.textContent === "NEPTUNIUM.Snapshot.MissingBodyPlayer").length, 1);
  assert.equal(findAll(detailOf(root), n => hasClass(n, "np-open-snapshots-btn")).length, 0, "players get no button");

  env.snapshotId = "snap";
  env.indexLoading = true;
  shell.render();
  assert.equal(detailOf(root).textContent, "loading");
  assert.equal(listText(root), "loading");

  env.indexLoading = false;
  shell.render();
  assert.equal(detailOf(root).textContent, "empty");
  assert.equal(listText(root), "empty");

  env.loadError = "manifest unreadable";
  shell.render();
  assert.equal(detailOf(root).textContent, "select", "a failed load is not reported as an empty snapshot");
  assert.equal(listText(root), "no-matches");
  env.loadError = null;

  shell.setEntries(ENTRIES);
  await shell.loadPreview("bad");
  const errorLine = findAll(detailOf(root), n => hasClass(n, "np-error-inline"))[0];
  assert.match(errorLine?.textContent ?? "", /Error.PreviewFailed.*boom/, "preview failures are framed by a localized prefix");

  const pending = shell.loadPreview("a");
  assert.equal(detailOf(root).textContent, "loading", "a running preview load shows the loading text");
  await pending;
  assert.equal(detailOf(root).textContent, "doc:a");
});

test("parent display names map exact English names only and drop conflicting translations", () => {
  const names = buildParentDisplayNames(
    [
      { englishName: "Fighter", chineseName: "战士" },
      { englishName: "fighter", chineseName: "战士" },
      { englishName: "Wizard", chineseName: "法师" },
      { englishName: "Wizard", chineseName: "法师（2024）" },
      { englishName: "Rogue", chineseName: null },
    ],
    [
      { englishName: "Champion", chineseName: "勇士" },
      { englishName: "Path of the Berserker", chineseName: "狂战士道途" },
    ],
  );
  assert.equal(lookupParentDisplayName(names.className, " FIGHTER "), "战士");
  assert.equal(lookupParentDisplayName(names.className, "Wizard"), null, "conflicting Chinese names stay unmapped");
  assert.equal(lookupParentDisplayName(names.className, "Rogue"), null);
  assert.equal(lookupParentDisplayName(names.className, null), null);
  assert.equal(lookupParentDisplayName(names.subclassShortName, "Champion"), "勇士");
  assert.equal(lookupParentDisplayName(names.subclassShortName, "Berserker"), null, "short names match full names only exactly");
});

test("dnd5e label resolver reads advancement titles from CONFIG.DND5E and falls back to the i18n key or raw type", () => {
  const labels = createDnd5eLabelResolver({
    getConfig: () => ({
      advancementTypes: {
        HitPoints: { documentClass: class { static get metadata() { return { title: "生命值" }; } } },
        Broken: { documentClass: class { static get metadata() { throw new Error("not ready"); } } },
      },
    }),
    localize: key => ({ "DND5E.ADVANCEMENT.ItemGrant.Title": "授予物品", "DND5E.ADVANCEMENT.Broken.Title": "损坏" })[key] ?? key,
  });
  assert.equal(labels.advancementType("HitPoints"), "生命值");
  assert.equal(labels.advancementType("ItemGrant"), "授予物品");
  assert.equal(labels.advancementType("Broken"), "损坏", "a throwing metadata getter falls back to the i18n key");
  assert.equal(labels.advancementType("CustomAdvancement"), "CustomAdvancement");
  assert.equal(labels.advancementType(""), "");
});

/**
 * Browser harness whose snapshot can be missing and whose entity indexes and preview documents are fixtures.
 */
function createBrowserHarness({ snapshotId = "snap-f", isGM = true, indexes = {}, records = {}, audit = null, failingIndexes = new Set() } = {}) {
  const docFor = (prop, key) => {
    const entry = (indexes[prop] ?? []).find(e => e.key === key);
    const flags = { neptunium: { key, prop, source: "XPHB", rulesEdition: "2024", library: "official", pairingStatus: "bilingual", englishName: entry?.englishName ?? key, chineseName: entry?.chineseName ?? key } };
    if (prop === "class") {
      return {
        prop,
        documentName: "Item",
        document: {
          name: entry?.chineseName ?? key,
          type: "class",
          img: "icons/class.webp",
          system: {
            identifier: "fighter",
            description: { value: "<p>class</p>", chat: "" },
            source: { book: "XPHB", page: "1", rules: "2024" },
            advancement: [
              { _id: "adv1", type: "HitPoints", level: 1, title: "", configuration: {} },
              { _id: "adv2", type: "ScaleValue", level: 2, title: "", configuration: { identifier: "die", scale: { 2: {} } } },
              { _id: "adv3", type: "Trait", level: 1, title: "", configuration: { grants: ["a"], choices: [] } },
            ],
          },
          effects: [],
          flags,
        },
        warnings: [],
        degraded: false,
      };
    }
    return {
      prop,
      documentName: "JournalEntry",
      document: { name: entry?.chineseName ?? key, pages: [], flags },
      warnings: [],
      degraded: false,
    };
  };
  const BrowserCls = createNeptuniumBrowserClass({
    snapshotClient: {
      clearCache() {},
      async fetchRegistry() {
        return { ok: true, storePath: "store", registry: { schemaVersion: 1, activeSnapshotId: snapshotId, snapshots: [] } };
      },
      async fetchManifest() {
        return { schemaVersion: 1, id: snapshotId, createdAt: "2026-12-01T00:00:00Z", entityTypes: [], contentHash: "f".repeat(64), indexFactsVersion: 1, counts: {conflicts: audit?.length ?? 0} };
      },
      async fetchSourceCatalog() { return []; },
      async fetchSpellIndex() { return indexes.spell ?? []; },
      async fetchMonsterIndex() { if (failingIndexes.has("monster")) throw Error("monster index unavailable"); return indexes.monster ?? []; },
      async fetchEntityIndex(_store, _snap, prop) {
        if (failingIndexes.has(prop)) throw new Error(`index ${prop} unreadable`);
        return indexes[prop] ?? [];
      },
    },
    importer: {
      async resolveActiveContext() { return { snapshotId, storePath: "store" }; },
      async loadRecordForKey(key) { return { record: records[key], snapshotId }; },
      async prepareSpellDocument(record, opts) { return convertSpellRecord(record, opts); },
      async loadEntityRecordForKey(prop, key) { return { record: records[key] ?? { prop, key }, snapshotId }; },
      async prepareEntityDocument(prop, record) { return docFor(prop, record.key); },
    },
    getSettings: () => ({
      activeSnapshotId: snapshotId,
      snapshotStorePath: "store",
      defaultNameMode: "zh",
      defaultDescriptionLanguage: "zh",
      localMechanicsReuseMode: "all",
      allowPlayerBrowse: true,
    }),
    ...(audit ? { snapshotManager: { suggestSnapshotId: () => "next", inspectSnapshotAudit: async () => ({ rows:audit, byProp:{spell:audit.length}, byStatus:{conflict:audit.length} }) } } : {}),
    activateSnapshot: async () => {},
    getUser: () => ({ isGM }),
    getDnd5eConfig: () => ({
      advancementTypes: {
        HitPoints: { documentClass: class { static get metadata() { return { title: "生命值" }; } } },
        ScaleValue: { documentClass: class { static get metadata() { return { title: "等级数值" }; } } },
        Trait: { documentClass: class { static get metadata() { return { title: "特性" }; } } },
      },
    }),
    localize: key => key,
    format: (key, data = {}) => `${key}:${JSON.stringify(data)}`,
    notify: () => {},
  });
  return BrowserCls;
}

const viewOf = (root, cls) => findAll(root, n => hasClass(n, cls))[0];

test("every entity tab shows the same missing-snapshot state: GM button to Snapshots, player explanation", async () => {
  const restore = installDomStubs();
  try {
    const app = new (createBrowserHarness({ snapshotId: null }))({ initialTab: "monsters" });
    const root = await app._renderHTML();
    const monsterView = viewOf(root, "np-monsters-view");
    assert.equal(findAll(monsterView, n => n.tagName === "CODE").length, 0, "no CLI command hint");
    assert.equal(findAll(monsterView, n => n.textContent === "NEPTUNIUM.Snapshot.MissingBodyGM").length, 1);
    findAll(monsterView, n => hasClass(n, "np-open-snapshots-btn"))[0].onclick();
    await flush();
    assert.equal(app.tab, "snapshots");

    await app.navigate({ tab: "compendium" });
    const compendiumView = viewOf(root, "np-compendium-view");
    assert.equal(findAll(compendiumView, n => hasClass(n, "np-open-snapshots-btn")).length, 1);
    assert.equal(findAll(viewOf(root, "np-spells-view"), n => hasClass(n, "np-open-snapshots-btn")).length, 1);

    const playerApp = new (createBrowserHarness({ snapshotId: null, isGM: false }))({ initialTab: "monsters" });
    const playerRoot = await playerApp._renderHTML();
    const playerMonsters = viewOf(playerRoot, "np-monsters-view");
    assert.equal(findAll(playerMonsters, n => n.textContent === "NEPTUNIUM.Snapshot.MissingBodyPlayer").length, 1);
    assert.equal(findAll(playerRoot, n => hasClass(n, "np-open-snapshots-btn")).length, 0);
  } finally {
    restore();
  }
});

const SUBCLASS_FEATURES = [
  { key: "sf|champion", prop: "subclassFeature", source: "XPHB", rulesEdition: "2024", library: "official", pairingStatus: "bilingual", englishName: "Improved Critical", chineseName: "精通重击", className: "Fighter", subclassShortName: "Champion", level: 3 },
  { key: "sf|berserker", prop: "subclassFeature", source: "XPHB", rulesEdition: "2024", library: "official", pairingStatus: "bilingual", englishName: "Frenzy", chineseName: "狂暴", className: "Barbarian", subclassShortName: "Berserker", level: 3 },
];
const CLASSES = [
  { key: "class|xphb|fighter", prop: "class", source: "XPHB", rulesEdition: "2024", library: "official", pairingStatus: "bilingual", englishName: "Fighter", chineseName: "战士" },
];
const SUBCLASSES = [
  { key: "subclass|champion", prop: "subclass", source: "XPHB", rulesEdition: "2024", library: "official", pairingStatus: "bilingual", englishName: "Champion", chineseName: "勇士", className: "Fighter" },
];

test("compendium facets follow the active category and label class and subclass options from their indexes", async () => {
  const restore = installDomStubs();
  try {
    const BrowserCls = createBrowserHarness({
      indexes: { subclassFeature: SUBCLASS_FEATURES, class: CLASSES, subclass: SUBCLASSES, item: [] },
    });
    const app = new BrowserCls({ initialTab: "subclassFeature" });
    const root = await app._renderHTML();
    const view = viewOf(root, "np-compendium-view");

    const classSelect = facetControl(view, "className");
    assert.equal(classSelect.hidden, false);
    assert.deepEqual(
      classSelect.children.slice(1).map(o => [o.value, o.textContent, o.title]),
      [["Barbarian", "Barbarian", ""], ["Fighter", "战士", "Fighter"]],
      "known classes show the class index name with the raw name as tooltip; unknown ones stay raw",
    );
    assert.deepEqual(
      facetControl(view, "subclassShortName").children.slice(1).map(o => [o.value, o.textContent]),
      [["Berserker", "Berserker"], ["Champion", "勇士"]],
    );
    assert.equal(facetControl(view, "rarity").hidden, true, "item-only facets hide outside the item category");
    assert.equal(facetControl(view, "level").hidden, false);
    assert.equal(facetControl(view, "rulesEdition").hidden, false, "shared facets stay visible");
    const meta = findAll(view, n => hasClass(n, "np-row-meta")).map(n => n.textContent);
    assert.ok(meta.some(text => text.startsWith("战士 · 勇士")), `row meta uses the display names: ${meta.join(" | ")}`);

    findAll(view, n => hasClass(n, "np-cat-btn") && n.dataset.entityType === "item")[0].onclick();
    await flush();
    assert.equal(facetControl(view, "className").hidden, true);
    assert.equal(facetControl(view, "rarity").hidden, false);

    await app.navigate({ tab: "class", key: "class|xphb|fighter" });
    const progression = findAll(view, n => hasClass(n, "np-progression-list"))[0];
    assert.ok(progression, "class preview renders its progression");
    assert.match(progression.textContent, /生命值/);
    assert.match(progression.textContent, /等级数值 · @scale\.fighter\.die \(1\)/);
    assert.match(progression.textContent, /特性 \(NEPTUNIUM\.Entity\.TraitCounts:\{"grants":1,"choices":0\}\)/);
  } finally {
    restore();
  }
});

test("compendium keeps raw parent names when parent indexes fail and does not call a failed category empty", async () => {
  const restore = installDomStubs();
  try {
    const BrowserCls = createBrowserHarness({
      indexes: { subclassFeature: SUBCLASS_FEATURES },
      failingIndexes: new Set(["class", "subclass", "feat"]),
    });
    const app = new BrowserCls({ initialTab: "subclassFeature" });
    const root = await app._renderHTML();
    const view = viewOf(root, "np-compendium-view");
    const banner = findAll(root, n => hasClass(n, "np-error-banner"))[0];

    assert.deepEqual(facetControl(view, "className").children.slice(1).map(o => o.textContent), ["Barbarian", "Fighter"]);
    assert.equal(banner.hidden, true, "a parent index failure only costs the labels");
    assert.equal(findAll(view, n => hasClass(n, "np-row")).length, 2);

    findAll(view, n => hasClass(n, "np-cat-btn") && n.dataset.entityType === "feat")[0].onclick();
    await flush();
    assert.equal(banner.hidden, false);
    const detailText = findAll(view, n => hasClass(n, "np-detail"))[0].textContent;
    assert.doesNotMatch(detailText, /NoEntitiesInSnapshot/, "a failed index load is not reported as an empty category");
    assert.equal(detailText, "NEPTUNIUM.Browser.SelectEntity");
  } finally {
    restore();
  }
});

const filterRowOf = root => findAll(root, n => hasClass(n, "np-filter-row"))[0];
const moreRowOf = root => findAll(root, n => hasClass(n, "np-filter-more"))[0];
const moreToggleOf = root => findAll(root, n => hasClass(n, "np-filter-more-toggle"))[0];
const clearButtonOf = root => findAll(root, n => hasClass(n, "np-filter-clear"))[0];

test("the filter row keeps search, entity facets, and sort; provenance facets open from a counted disclosure", () => {
  const { shell } = makeShell();
  shell.setEntries(ENTRIES);
  const root = shell.element;
  const row = filterRowOf(root);
  const more = moreRowOf(root);
  const toggle = moreToggleOf(root);

  assert.deepEqual(
    row.children.map(child => child.dataset.facet ?? child.firstElementChild?.dataset?.facet ?? child.className),
    ["np-search", "level", "tagged", "np-select np-sort-select", "np-btn np-btn-secondary np-filter-more-toggle", "np-btn np-btn-secondary np-filter-clear", "np-count-summary"],
  );
  assert.deepEqual(more.children.map(child => child.dataset.facet), ["rulesEdition", "source", "library", "pairingStatus"]);
  assert.equal(toggle.getAttribute("aria-controls"), more.id);
  assert.equal(toggle.getAttribute("aria-expanded"), "false");
  assert.equal(more.hidden, true, "the disclosure starts closed");
  assert.equal(toggle.textContent, "NEPTUNIUM.Filter.MoreFilters");

  toggle.onclick();
  assert.equal(toggle.getAttribute("aria-expanded"), "true");
  assert.equal(more.hidden, false);

  const edition = facetControl(root, "rulesEdition");
  edition.value = "2024";
  edition.onchange();
  const library = facetControl(root, "library");
  library.value = "ours";
  library.onchange();
  assert.equal(toggle.textContent, 'NEPTUNIUM.Filter.MoreFiltersActive:{"count":2}');

  const level = facetControl(root, "level");
  level.value = "3";
  level.onchange();
  assert.equal(toggle.textContent, 'NEPTUNIUM.Filter.MoreFiltersActive:{"count":2}', "primary facets are not counted");

  toggle.onclick();
  assert.equal(more.hidden, true);
  assert.equal(toggle.textContent, 'NEPTUNIUM.Filter.MoreFiltersActive:{"count":2}', "the closed toggle still shows the count");
});

test("the More Filters disclosure state is part of the persisted view state", () => {
  const { shell, env } = makeShell();
  shell.setEntries(ENTRIES);
  assert.equal(shell.getViewState().moreFiltersOpen, false);
  const statesBefore = env.states;
  moreToggleOf(shell.element).onclick();
  assert.equal(shell.getViewState().moreFiltersOpen, true);
  assert.equal(env.states, statesBefore + 1, "opening the disclosure reports the tab state");

  const reopened = makeShell({ initialState: { moreFiltersOpen: true } }).shell;
  reopened.setEntries(ENTRIES);
  assert.equal(moreToggleOf(reopened.element).getAttribute("aria-expanded"), "true");
  assert.equal(moreRowOf(reopened.element).hidden, false, "a restored open disclosure shows its facets");

  for (const stored of [{ moreFiltersOpen: "yes" }, { moreFiltersOpen: 1 }, {}]) {
    const closed = makeShell({ initialState: stored }).shell;
    closed.setEntries(ENTRIES);
    assert.equal(moreRowOf(closed.element).hidden, true, `${JSON.stringify(stored)} keeps the disclosure closed`);
  }

  const defaults = createDefaultBrowserUiState();
  assert.equal(defaults.monsters.moreFiltersOpen, false);
  const normalized = normalizeBrowserUiState({
    spells: { moreFiltersOpen: true },
    monsters: { moreFiltersOpen: "true" },
    compendium: { moreFiltersOpen: true },
  });
  assert.deepEqual(
    [normalized.spells.moreFiltersOpen, normalized.monsters.moreFiltersOpen, normalized.compendium.moreFiltersOpen],
    [true, false, true],
  );
});

test("clear filters resets search and every facet, keeps the sort, and is disabled with nothing to clear", () => {
  const { shell, env, sortControl } = makeShell();
  shell.setEntries(ENTRIES);
  const root = shell.element;
  const clear = clearButtonOf(root);
  const search = findAll(root, n => hasClass(n, "np-search"))[0];
  assert.equal(clear.disabled, true);

  search.value = "b";
  search.oninput();
  assert.equal(clear.disabled, false, "search text alone enables clearing");
  const tagged = facetControl(root, "tagged");
  tagged.checked = true;
  tagged.onchange();
  const edition = facetControl(root, "rulesEdition");
  edition.value = "2024";
  edition.onchange();
  assert.deepEqual(rowKeys(root), []);

  const statesBefore = env.states;
  clear.onclick();
  assert.deepEqual(shell.getFilters(), {
    text: "",
    level: null,
    tagged: false,
    rulesEdition: null,
    source: null,
    library: null,
    pairingStatus: null,
  });
  assert.equal(search.value, "");
  assert.equal(tagged.checked, false);
  assert.equal(edition.value, "");
  assert.deepEqual(rowKeys(root), ["a", "b"]);
  assert.equal(clear.disabled, true);
  assert.equal(moreToggleOf(root).textContent, "NEPTUNIUM.Filter.MoreFilters");
  assert.equal(search.focusCount, 1, "focus moves to search because the clear button disables itself");
  assert.equal(sortControl.value, "name-desc", "sort order is not a filter");
  assert.equal(env.states, statesBefore + 1, "clearing reports the new tab state once");
});

test("restored filters show in the active count while rejected or hidden ones do not", () => {
  const restored = makeShell({ initialFilters: { rulesEdition: "2024", pairingStatus: "both" } }).shell;
  restored.setEntries(ENTRIES);
  assert.equal(moreToggleOf(restored.element).textContent, 'NEPTUNIUM.Filter.MoreFiltersActive:{"count":1}');
  assert.equal(clearButtonOf(restored.element).disabled, false);

  const rejected = makeShell({ initialFilters: { rulesEdition: "3.5e", library: "homebrew" } }).shell;
  rejected.setEntries(ENTRIES);
  assert.equal(moreToggleOf(rejected.element).textContent, "NEPTUNIUM.Filter.MoreFilters");
  assert.equal(clearButtonOf(rejected.element).disabled, true);

  let levelVisible = false;
  const primaryOnly = makeShell({
    initialFilters: { level: 3 },
    facets: [
      {
        kind: "select",
        key: "level",
        allLabel: "All levels",
        options: values => values.levels.map(level => ({ value: String(level), label: String(level) })),
        parse: parseIntegerFacet,
        isVisible: () => levelVisible,
      },
    ],
  }).shell;
  primaryOnly.setEntries(ENTRIES);
  assert.equal(moreToggleOf(primaryOnly.element).hidden, true, "no applicable more-facets hides the disclosure");
  assert.equal(moreRowOf(primaryOnly.element).hidden, true);
  assert.equal(facetControl(primaryOnly.element, "level").hidden, true);
  assert.equal(clearButtonOf(primaryOnly.element).disabled, true, "hidden facets do not count as active");
  levelVisible = true;
  primaryOnly.render();
  assert.equal(clearButtonOf(primaryOnly.element).disabled, false);
});

test("the shell appends the tab's drag bar after the document so it can pin to the pane bottom", async () => {
  const { shell } = makeShell({ withDragBar: true });
  shell.setEntries(ENTRIES);
  await shell.loadPreview("a");
  const pane = detailOf(shell.element);
  assert.deepEqual(pane.children.map(child => child.className), ["np-test-doc", "np-drag-controls"]);
});

test("compendium documents end with the drag bar and its captions sit in single-line spans", async () => {
  const restore = installDomStubs();
  try {
    const BrowserCls = createBrowserHarness({
      indexes: { subclassFeature: SUBCLASS_FEATURES, class: CLASSES },
    });
    const app = new BrowserCls({ initialTab: "subclassFeature" });
    const root = await app._renderHTML();
    const view = viewOf(root, "np-compendium-view");
    const pane = () => findAll(view, n => hasClass(n, "np-detail"))[0];
    const lastChild = () => pane().children.at(-1);

    assert.ok(hasClass(lastChild(), "np-drag-controls"), "journal previews end with the drag bar");
    assert.deepEqual(
      findAll(lastChild(), n => hasClass(n, "np-control-label-text")).map(n => n.textContent),
      ["NEPTUNIUM.Controls.NameMode", "NEPTUNIUM.Controls.DescriptionLanguage"],
    );

    await app.navigate({ tab: "class", key: "class|xphb|fighter" });
    assert.ok(hasClass(lastChild(), "np-drag-controls"), "item previews end with the drag bar");
    assert.ok(findAll(pane(), n => hasClass(n, "np-progression-list")).length === 1);
  } finally {
    restore();
  }
});

test("stylesheet pins the drag bar, keeps captions on one line, and collapses hidden filter controls", async () => {
  const css = (await readFile(new URL("../module/styles/neptunium.css", import.meta.url), "utf8")).replace(/\/\*[\s\S]*?\*\//g, "");
  /** Concatenate the declarations of every rule whose selector list ends with `selector`. */
  const rule = selector => [...css.matchAll(new RegExp(`\\.neptunium-app ${selector.replace(/[.[\]()]/g, "\\$&")} \\{([^}]*)\\}`, "g"))]
    .map(match => match[1])
    .join("");
  assert.match(rule(".np-drag-controls"), /position: sticky;[\s\S]*bottom: 0;/);
  assert.match(rule(".np-drag-controls"), /background: var\(--bf-menu-bg\);/, "the pinned bar is opaque over scrolled rows");
  assert.match(rule(".np-drag-handle"), /cursor: grab;/);
  assert.match(rule(".np-tabs[data-management-open=\"true\"] > .np-tab-btn"), /opacity: 0\.5;/);
  assert.match(rule(".np-control-label"), /white-space: nowrap;/);
  assert.match(rule(".np-control-label-text"), /white-space: nowrap;/);
  assert.match(rule(".np-filter-bar [hidden]"), /display: none;/);
  assert.match(rule(".np-split"), /grid-template-columns: clamp\(/);
});

const selectedRowKeys = root => findAll(root, n => hasClass(n, "np-row") && n.getAttribute("aria-selected") === "true")
  .map(n => n.dataset.key);

test("shell rows share one title: the Chinese name, then the English name only when it differs", () => {
  const { shell } = makeShell();
  shell.setEntries([
    { ...ENTRIES[0], key: "fireball", chineseName: "火球术", englishName: "Fireball" },
    { ...ENTRIES[0], key: "same", chineseName: "Shield", englishName: "Shield" },
    { ...ENTRIES[0], key: "en-only", chineseName: null, englishName: "Wish" },
    { ...ENTRIES[1], key: "zh-only", chineseName: "自制法术", englishName: "" },
    { ...ENTRIES[1], key: "nameless" },
  ]);
  const rows = findAll(shell.element, n => hasClass(n, "np-row"));
  const titles = rows.map(row => findAll(row, n => hasClass(n, "np-row-title"))[0].textContent);
  assert.deepEqual(titles, ["火球术 · Fireball", "Shield", "Wish", "自制法术", 'NEPTUNIUM.Browser.CanonicalKey:{"key":"nameless"}']);
  const english = findAll(rows[0], n => hasClass(n, "np-row-title-english"))[0];
  assert.equal(english.textContent, " · Fireball", "the English part is its own muted span");

  const [head, foot] = rows[0].children;
  assert.deepEqual(head.children.map(child => child.className), ["np-row-title", "np-source-badge np-source-official"]);
  assert.deepEqual(foot.children.map(child => [child.className, child.textContent]), [
    ["np-row-meta", "meta:fireball"],
    ["np-row-pairing np-pairing-bilingual", "NEPTUNIUM.Pairing.bilingual"],
  ], "the pairing tag sits beside the meta line, leaving the title line to the name");
  assert.equal(rows[0].dataset.key, "fireball");
  assert.equal(rows[0].draggable, true, "rows carry the drag payload");
  let payload = "";
  rows[0].ondragstart({ dataTransfer: { setData: (_type, value) => { payload = value; } } });
  assert.equal(JSON.parse(payload).key, "fireball");
});

test("a filter change that removes the selection selects the first result; no results clear it", async () => {
  const entries = [...ENTRIES, { key: "c", source: "XPHB", rulesEdition: "2024", library: "official", pairingStatus: "bilingual", level: 3, tag: "x" }];
  const { shell, env } = makeShell();
  shell.setEntries(entries);
  const root = shell.element;
  await shell.onActivate();
  assert.deepEqual(selectedRowKeys(root), ["a"]);
  assert.equal(detailOf(root).textContent, "doc:a");

  const level = facetControl(root, "level");
  level.value = "3";
  level.onchange();
  await flush();
  assert.deepEqual(selectedRowKeys(root), ["b"], "the filtered-out selection moves to the first result");
  assert.equal(detailOf(root).textContent, "doc:b");
  assert.equal(shell.getViewState().selectedKey, "b");

  const requestsBefore = env.previewRequests.length;
  findAll(root, n => hasClass(n, "np-row") && n.dataset.key === "c")[0].onclick();
  await flush();
  const tagged = findAll(root, n => n.dataset.facet === "tagged")[0];
  tagged.checked = true;
  tagged.onchange();
  await flush();
  assert.deepEqual(selectedRowKeys(root), ["c"], "a selection that stays in the results is kept");
  assert.deepEqual(env.previewRequests.slice(requestsBefore), ["c"], "keeping the selection loads nothing new");

  const search = findAll(root, n => hasClass(n, "np-search"))[0];
  findAll(root, n => hasClass(n, "np-row") && n.dataset.key === "c")[0].onclick();
  search.value = "zzz";
  search.oninput();
  await flush();
  assert.deepEqual(rowKeys(root), []);
  assert.equal(listText(root), "no-matches");
  assert.deepEqual(selectedRowKeys(root), []);
  assert.equal(detailOf(root).textContent, "select", "empty results show the unselected state");
  assert.equal(shell.getViewState().selectedKey, null);

  search.value = "";
  search.oninput();
  await flush();
  assert.deepEqual(selectedRowKeys(root), ["c"], "results returning after an empty filter select the first one");
  assert.equal(detailOf(root).textContent, "doc:c");
});

test("a preview still loading when the filters empty the list does not render afterwards", async () => {
  const { shell } = makeShell();
  shell.setEntries(ENTRIES);
  const root = shell.element;
  findAll(root, n => hasClass(n, "np-row") && n.dataset.key === "b")[0].onclick();
  assert.equal(detailOf(root).textContent, "loading");
  const search = findAll(root, n => hasClass(n, "np-search"))[0];
  search.value = "zzz";
  search.oninput();
  await flush();
  assert.equal(detailOf(root).textContent, "select");
  assert.equal(shell.getViewState().selectedKey, null);
});

test("activating a tab whose restored selection the restored filters exclude selects the first result", async () => {
  const restored = makeShell({ initialState: { filters: { level: "3" }, selectedKey: "a" } });
  restored.shell.setEntries(ENTRIES);
  await restored.shell.onActivate();
  assert.deepEqual(selectedRowKeys(restored.shell.element), ["b"]);
  assert.equal(detailOf(restored.shell.element).textContent, "doc:b");

  const empty = makeShell({ initialState: { filters: { text: "zzz" }, selectedKey: "a" } });
  empty.shell.setEntries(ENTRIES);
  await empty.shell.onActivate();
  assert.equal(empty.shell.getViewState().selectedKey, null);
  assert.equal(detailOf(empty.shell.element).textContent, "select");
  assert.deepEqual(empty.env.previewRequests, [], "nothing loads for an excluded selection");
});

test("browser shows unknown separately from a cantrip, even beside a failed monster index; source defaults never leak into the detail", async () => {
  const restore = installDomStubs();
  try {
    const row = (key, level, extra = {}) => ({ key, level, source: "XPHB", school: "V", englishName: key, chineseName: null, pairingStatus: "en-only", rulesEdition: "2024", library: "official", ...extra });
    const spell = [row("spell:xphb:no-level", null, { englishName: "No Level" }), row("spell:xphb:true-zero", 0, { englishName: "True Zero" })];
    const records = Object.fromEntries(spell.map(entry => [
      entry.key,
      makeSpellShardRecord({
        id: entry.key,
        source: "XPHB",
        rulesEdition: "2024",
        pairingStatus: "en-only",
        stats: { school: "evocation", ...(entry.level === null ? {} : { level: entry.level }) },
        en: { name: entry.englishName, entries: [astP("A spark.")] },
        zh: null,
      }),
    ]));
    const Browser = createBrowserHarness({ indexes: { spell }, records, failingIndexes: new Set(["monster"]) });
    const app = new Browser({ initialTab: "spells" });
    const root = await app._renderHTML(); await flush();
    const view = viewOf(root, "np-spells-view"), select = facetControl(view, "level");
    assert.deepEqual(select.children.map(x => x.value), ["", "0", "unknown"]);
    assert.match(select.children.at(-1).textContent, /SourceField.Unknown/);
    const keys = () => findAll(view, n => hasClass(n, "np-row")).map(n => n.dataset.key);
    assert.deepEqual(keys(), ["spell:xphb:no-level", "spell:xphb:true-zero"]);
    assert.ok(findAll(view, n => hasClass(n, "np-pairing-en-only")).length >= 2);
    select.value = "unknown"; select.onchange(); await flush(); assert.deepEqual(keys(), ["spell:xphb:no-level"]);
    assert.ok(findAll(detailOf(view), n => n.textContent === "NEPTUNIUM.SourceField.Unknown").length);
    assert.ok(findAll(detailOf(view), n => String(n.textContent).includes("Delivery.SourceMissing")).length);
    select.value = "0"; select.onchange(); assert.deepEqual(keys(), ["spell:xphb:true-zero"]);
    clearButtonOf(view).onclick(); assert.equal(keys().length, 2);
    const state = createDefaultBrowserUiState(); state.spells.filters.level = "unknown";
    assert.equal(normalizeBrowserUiState(state).spells.filters.level, "unknown"); await flush();
  } finally { restore(); }
});

test("catalog-only categories expose AST narrative and stats without a fake native import or drag", async () => {
  const restore = installDomStubs();
  try {
    const entry = { key: "vehicle:hb:coach", prop: "vehicle", source: "HB", rulesEdition: "unknown", library: "ours", englishName: "Coach", chineseName: null, pairingStatus: "en-only" };
    const Browser = createBrowserHarness({
      indexes: { vehicle: [entry] },
      records: {
        [entry.key]: makeGenericShardRecord({
          prop: "vehicle",
          id: entry.key,
          source: "HB",
          rulesEdition: "unknown",
          library: "ours",
          pairingStatus: "en-only",
          stats: { capacity: 6 },
          en: { name: "Coach", entries: [astP("A horse-drawn coach.")] },
          zh: null,
        }),
      },
    });
    const app = new Browser({ initialTab: "compendium" });
    const root = await app._renderHTML(); await app.navigate({ tab: "vehicle", key: entry.key }); await flush();
    const view = viewOf(root, "np-compendium-view");
    assert.ok(findAll(view, n => hasClass(n, "np-row")).some(row => row.dataset.key === entry.key && !row.draggable));
    assert.ok(findAll(detailOf(view), n => String(n.innerHTML || n.textContent || "").includes("horse-drawn coach")).length > 0);
    assert.ok(findAll(detailOf(view), n => n.tagName === "PRE")[0].textContent.includes("6"));
    assert.equal(findAll(detailOf(view), n => hasClass(n, "np-drag-controls")).length, 0);
  } finally { restore(); }
});

test("Snapshot v2 browser omits legacy conflict banners and audit buttons", async () => {
  const restore = installDomStubs();
  try {
    const app = new (createBrowserHarness({}))({ initialTab: "spells" });
    const root = await app._renderHTML();
    assert.equal(findAll(root, n => hasClass(n, "np-conflict-note")).length, 0);
    assert.equal(findAll(root, n => hasClass(n, "np-inspect-audit-btn")).length, 0);
  } finally { restore(); }
});
