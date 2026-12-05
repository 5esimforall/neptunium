import test from "node:test";
import assert from "node:assert/strict";

import { createNeptuniumBrowserClass } from "../module/scripts/runtime/browser-app.mjs";
import {
  SETTING_BROWSER_UI_STATE_JSON,
  createDefaultBrowserUiState,
  getBrowserUiStateTarget,
  normalizeBrowserUiState,
  serializeBrowserUiState,
} from "../module/scripts/runtime/browser-ui-state.mjs";
import { createBusyState } from "../module/scripts/runtime/runtime-utils.mjs";
import { findAll, hasClass, installDomStubs } from "./helpers/dom-stub.mjs";

const flush = () => new Promise(resolve => setImmediate(resolve));

function deferred() {
  /** @type {(value?: unknown) => void} */
  let resolve = () => {};
  /** @type {(error: unknown) => void} */
  let reject = () => {};
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function flagsFor(prop, entry) {
  return {
    neptunium: {
      schemaVersion: 1,
      snapshotId: "snap-nav",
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
  };
}

const SPELLS = ["fireball", "shield", "light"].map((slug, i) => ({
  key: `spell|phb|${slug}`,
  bucket: "00",
  source: "PHB",
  rulesEdition: "2014",
  library: "official",
  pairingStatus: "bilingual",
  englishName: slug,
  chineseName: `法术${i}`,
  level: i,
  school: "V",
  ritual: false,
  concentration: false,
  hasSideData: false,
}));

const MONSTERS = ["goblin", "orc"].map((slug, i) => ({
  key: `monster|mm|${slug}`,
  bucket: "00",
  source: "MM",
  rulesEdition: "2014",
  library: "official",
  pairingStatus: "bilingual",
  englishName: slug,
  chineseName: `怪物${i}`,
  cr: "1",
  crNumeric: 1,
  type: "humanoid",
  size: "M",
  hasSpellcasting: false,
  hasLegendary: false,
  hasSideData: false,
}));

function makeSpellPreview(entry) {
  return {
    document: {
      name: entry.chineseName,
      type: "spell",
      img: "icons/spell.png",
      system: {
        identifier: entry.englishName,
        description: { value: "<p>法术。</p>", chat: "" },
        source: { book: "PHB", page: "1", custom: "", license: "", rules: "2014", revision: 1 },
        level: entry.level,
        school: "evo",
        activation: { type: "action", value: 1, condition: "" },
        duration: { value: "", units: "inst", special: "" },
        range: { value: "30", units: "ft", special: "" },
        target: {
          template: { count: "", contiguous: false, type: "", size: "", width: "", height: "", units: "ft" },
          affects: { count: "", type: "", choice: false, special: "" },
        },
        properties: [],
        materials: { value: "", consumed: false, cost: 0, supply: 0 },
        method: "spell",
        prepared: 0,
        ability: "",
        activities: {},
        uses: { spent: 0, max: "", recovery: [] },
        advancement: [],
      },
      effects: [],
      flags: flagsFor("spell", entry),
    },
    warnings: [],
    degraded: false,
    srdReused: false,
    srdSourceUuid: null,
  };
}

function makeMonsterPreview(entry) {
  const ability = { value: 10, proficient: 0, bonuses: { save: "", check: "" } };
  return {
    document: {
      name: entry.chineseName,
      type: "npc",
      img: "icons/monster.png",
      prototypeToken: { name: entry.chineseName, width: 1, height: 1, texture: { src: "icons/monster.png" }, actorLink: false, disposition: -1 },
      system: {
        identifier: entry.englishName,
        source: { book: "MM", page: "1", custom: "", license: "", rules: "2014", revision: 1 },
        abilities: { str: ability, dex: ability, con: ability, int: ability, wis: ability, cha: ability },
        skills: {},
        attributes: {
          ac: { calc: "flat", flat: 12 },
          hp: { value: 7, max: 7, temp: 0, formula: "2d6" },
          init: { ability: "dex", bonus: "" },
          movement: { walk: 30 },
          senses: { ranges: {}, units: "ft", special: "" },
          spellcasting: "",
          spell: { level: 0 },
        },
        details: { type: { value: "humanoid", subtype: "", swarm: "", custom: "" }, alignment: "Neutral", cr: 1, spellLevel: 0, biography: { value: "", public: "" } },
        traits: { size: "med", di: { value: [], custom: "", bypasses: [] }, dr: { value: [], custom: "", bypasses: [] }, dv: { value: [], custom: "", bypasses: [] }, ci: { value: [], custom: "" }, languages: { value: [], custom: "" } },
        resources: { legact: { value: 0, max: 0 }, legres: { value: 0, max: 0 }, lair: { value: false, initiative: null } },
        spells: {},
      },
      items: [],
      effects: [],
      flags: flagsFor("monster", entry),
    },
    spellReferences: [],
    warnings: [],
    degraded: false,
    srdReused: false,
    srdSourceUuid: null,
  };
}

/**
 * Browser harness whose registry fetch and snapshot activation can be held open by gates.
 * @param {{
 *   isGM?: boolean,
 *   worldRefreshService?: object | null,
 *   conflicts?: number,
 *   activeSnapshotId?: string | null,
 * }} [options]
 */
function createNavigationHarness(options = {}) {
  const {
    isGM = true,
    worldRefreshService = null,
    conflicts = 0,
    activeSnapshotId = "snap-nav",
  } = options;
  /** @type {{ registry: Promise<unknown> | null, activation: Promise<unknown> | null }} */
  const gates = { registry: null, activation: null };

  const BrowserCls = createNeptuniumBrowserClass({
    snapshotClient: {
      clearCache() {},
      async fetchRegistry() {
        if (gates.registry) await gates.registry;
        return {
          ok: true,
          storePath: "neptunium-snapshots",
          registry: {
            schemaVersion: 1,
            activeSnapshotId,
            snapshots: [
              { id: "snap-nav", createdAt: "2026-12-01T00:00:00Z", contentHash: "a".repeat(64), counts: { total: 5, bilingual: 5, enOnly: 0, zhOnly: 0, conflicts: 0, withSideData: 0 } },
              { id: "snap-old", createdAt: "2026-11-01T00:00:00Z", contentHash: "b".repeat(64), counts: { total: 5, bilingual: 5, enOnly: 0, zhOnly: 0, conflicts: 0, withSideData: 0 } },
            ],
          },
        };
      },
      async fetchManifest() {
        return {
          schemaVersion: 1,
          id: "snap-nav",
          createdAt: "2026-12-01T00:00:00Z",
          entityTypes: ["spell", "monster"],
          contentHash: "a".repeat(64),
          sources: { english: { kind: "local-zip" }, chinese: { kind: "local-5etools-zh" } },
          counts: { total: 5, bilingual: 5, enOnly: 0, zhOnly: 0, conflicts, withSideData: 0 },
          indexFactsVersion: 1,
        };
      },
      async fetchSourceCatalog() { return []; },
      async fetchSpellIndex() { return SPELLS; },
      async fetchSpellRecord() { return null; },
      async fetchMonsterIndex() { return MONSTERS; },
      async fetchMonsterRecord() { return null; },
      async fetchEntityIndex() { return []; },
      async fetchEntityRecord() { return null; },
    },
    importer: {
      async resolveActiveContext() { return { snapshotId: activeSnapshotId, storePath: "neptunium-snapshots" }; },
      async loadRecordForKey(key) { return { record: { key }, snapshotId: "snap-nav" }; },
      async prepareSpellDocument(record) { return makeSpellPreview(SPELLS.find(e => e.key === record.key)); },
      async loadMonsterRecordForKey(key) { return { record: { key }, snapshotId: "snap-nav" }; },
      async prepareMonsterDocument(record) { return makeMonsterPreview(MONSTERS.find(e => e.key === record.key)); },
    },
    worldRefreshService,
    getUser: () => ({ isGM }),
    getSettings: () => ({
      activeSnapshotId,
      snapshotStorePath: "neptunium-snapshots",
      defaultNameMode: "zh",
      defaultDescriptionLanguage: "zh",
      localMechanicsReuseMode: "all",
      allowPlayerBrowse: true,
    }),
    activateSnapshot: async () => {
      if (gates.activation) await gates.activation;
    },
    localize: key => key,
    format: (key, data = {}) => `${key}:${JSON.stringify(data)}`,
    notify: () => {},
  });

  return { BrowserCls, gates };
}

/** @param {unknown} view */
function selectedKey(view) {
  const row = findAll(view, n => hasClass(n, "np-row") && n.getAttribute("aria-selected") === "true")[0];
  return row?.dataset.key ?? null;
}

/** @param {unknown} root @param {string} cls */
function viewOf(root, cls) {
  return findAll(root, n => hasClass(n, cls))[0];
}

test("navigate is the single entry point: it queues before render and while closed, then applies on the next load", async () => {
  const restore = installDomStubs();
  try {
    const { BrowserCls } = createNavigationHarness();
    const app = new BrowserCls({ initialTab: "spells", initialKey: SPELLS[1].key });
    assert.equal(typeof app.navigate, "function");
    assert.equal(app.focusEntry, undefined, "the old focusEntry path is gone");
    assert.equal(app.setTab, undefined, "the old setTab path is gone");

    // The latest request before render replaces the constructor's request
    await app.navigate({ tab: "monsters", key: MONSTERS[1].key });
    assert.equal(app.tab, "monsters");
    const root = await app._renderHTML();
    assert.equal(viewOf(root, "np-monsters-view").hidden, false);
    assert.equal(viewOf(root, "np-spells-view").hidden, true);
    assert.equal(selectedKey(viewOf(root, "np-monsters-view")), MONSTERS[1].key);

    // While closed, navigation is recorded and the reopened view applies it
    await app._preClose();
    await app._onClose();
    await app.navigate({ tab: "spells", key: SPELLS[2].key });
    assert.equal(app.tab, "spells");
    const reopened = await app._renderHTML();
    assert.equal(viewOf(reopened, "np-spells-view").hidden, false);
    assert.equal(selectedKey(viewOf(reopened, "np-spells-view")), SPELLS[2].key);

    // A missing key still shows the tab and falls back to its current or first entry
    await app.navigate({ tab: "monsters", key: "monster|mm|does-not-exist" });
    assert.equal(app.tab, "monsters");
    assert.equal(viewOf(reopened, "np-monsters-view").hidden, false);
    assert.ok(MONSTERS.some(entry => entry.key === selectedKey(viewOf(reopened, "np-monsters-view"))));

    // Snapshots have no entries to focus; the key is ignored
    await app.navigate({ tab: "snapshots", key: SPELLS[0].key });
    assert.equal(app.tab, "snapshots");
    assert.equal(viewOf(reopened, "np-snapshots-view").hidden, false);
    assert.equal(app._pendingNavigation, null);
  } finally {
    restore();
  }
});

test("navigation during a snapshot load shows the tab at once and focuses the entry when the load completes", async () => {
  const restore = installDomStubs();
  try {
    const { BrowserCls, gates } = createNavigationHarness();
    const registryGate = deferred();
    gates.registry = registryGate.promise;

    const app = new BrowserCls({ initialTab: "spells" });
    const rendering = app._renderHTML();
    await flush();

    const pendingNavigation = app.navigate({ tab: "monsters", key: MONSTERS[1].key });
    assert.equal(app.tab, "monsters", "the tab switches before the load finishes");
    assert.notEqual(app._pendingNavigation, null, "the entry focus waits for the load");

    registryGate.resolve();
    gates.registry = null;
    const root = await rendering;
    await pendingNavigation;
    assert.equal(app._pendingNavigation, null);
    assert.equal(viewOf(root, "np-monsters-view").hidden, false);
    assert.equal(selectedKey(viewOf(root, "np-monsters-view")), MONSTERS[1].key);
  } finally {
    restore();
  }
});

test("a failed first load keeps pending navigation for the next render", async () => {
  const restore = installDomStubs();
  try {
    const { BrowserCls, gates } = createNavigationHarness();
    gates.registry = Promise.reject(new Error("registry offline"));
    gates.registry.catch(() => {});
    const app = new BrowserCls({ initialTab: "monsters", initialKey: MONSTERS[1].key });
    await assert.rejects(app._renderHTML(), /registry offline/);
    assert.equal(app._mountedView, null);
    assert.equal(app._pendingNavigation?.key, MONSTERS[1].key);

    gates.registry = null;
    const root = await app._renderHTML();
    assert.equal(selectedKey(viewOf(root, "np-monsters-view")), MONSTERS[1].key);
  } finally {
    restore();
  }
});

test("drag controls build name and text selects from their option lists and reject unknown values", async () => {
  const restore = installDomStubs();
  try {
    const { BrowserCls } = createNavigationHarness();
    const app = new BrowserCls({ initialTab: "spells", initialKey: SPELLS[0].key });
    const root = await app._renderHTML();
    const controls = () => findAll(viewOf(root, "np-spells-view"), n => hasClass(n, "np-drag-controls"))[0];
    const selects = () => findAll(controls(), n => n.tagName === "SELECT");
    const optionValues = select => select.children.map(option => option.value);
    const optionLabels = select => select.children.map(option => option.textContent);

    assert.equal(selects().length, 2, "the drag bar has no import target list");
    const [nameSelect, textSelect] = selects();
    assert.deepEqual(optionValues(nameSelect), ["zh", "bilingual", "en"]);
    assert.deepEqual(optionLabels(nameSelect), ["NEPTUNIUM.NameMode.zh", "NEPTUNIUM.NameMode.bilingual", "NEPTUNIUM.NameMode.en"]);
    assert.equal(nameSelect.value, "zh");
    assert.deepEqual(optionValues(textSelect), ["zh", "en", "bilingual"]);
    assert.deepEqual(optionLabels(textSelect), ["NEPTUNIUM.DescLang.zh", "NEPTUNIUM.DescLang.en", "NEPTUNIUM.DescLang.bilingual"]);
    assert.equal(textSelect.value, "zh");

    // A valid choice updates the shared preview option once and is remembered across re-renders
    nameSelect.value = "en";
    nameSelect.onchange();
    await flush();
    assert.equal(app._uiState.nameMode, "en");
    assert.equal(selects()[0].value, "en");

    // Values outside the option list are ignored
    const textBefore = app._uiState.descLang;
    const rejected = selects()[1];
    rejected.value = "";
    rejected.onchange();
    rejected.value = "fr";
    rejected.onchange();
    await flush();
    assert.equal(app._uiState.descLang, textBefore);
    await app.navigate({ tab: "spells", key: SPELLS[0].key });
    assert.equal(selects()[1].value, "zh");
  } finally {
    restore();
  }
});

test("busy state notifies subscribers only on real changes and stops after unsubscribe", () => {
  const busy = createBusyState();
  /** @type {boolean[]} */
  const seen = [];
  const unsubscribe = busy.subscribe(active => seen.push(active));
  assert.equal(busy.active, false);
  busy.set(false);
  busy.set(true);
  busy.set(true);
  assert.equal(busy.active, true);
  busy.set(false);
  unsubscribe();
  busy.set(true);
  assert.deepEqual(seen, [true, false]);
});

/** World refresh service stub that is never asked to scan in these tests. */
const IDLE_WORLD_REFRESH_SERVICE = {
  async scanWorldUpdates() { throw new Error("not scanned in navigation tests"); },
  async applyWorldUpdates() { throw new Error("not applied in navigation tests"); },
};

/**
 * Install a `game.settings` stub holding a stored browser UI state; returns a restore callback.
 * @param {object} state
 */
function installStoredUiState(state) {
  const prevGame = globalThis.game;
  const stored = new Map([[`neptunium.${SETTING_BROWSER_UI_STATE_JSON}`, serializeBrowserUiState(state)]]);
  globalThis.game = {
    settings: {
      get: (ns, key) => stored.get(`${ns}.${key}`),
      async set(ns, key, value) { stored.set(`${ns}.${key}`, value); },
    },
  };
  return () => {
    globalThis.game = prevGame;
  };
}

test("stored UI state keeps the World Refresh tab id and rejects unknown tab ids", () => {
  const defaults = createDefaultBrowserUiState();
  assert.equal(normalizeBrowserUiState({ activeTab: "worldRefresh" }).activeTab, "worldRefresh");
  assert.equal(normalizeBrowserUiState({ activeTab: "refresh" }).activeTab, defaults.activeTab);
  assert.equal(normalizeBrowserUiState({ activeTab: 4 }).activeTab, defaults.activeTab);
  assert.equal(getBrowserUiStateTarget({ ...defaults, activeTab: "monsters" }), "monsters");
  assert.equal(
    getBrowserUiStateTarget({ ...defaults, activeTab: "compendium", compendium: { ...defaults.compendium, entityType: "condition" } }),
    "condition",
    "on the Compendium tab the target is the active category",
  );
});

test("the GM-only World Refresh tab opens for a GM with the service and falls back to Spells for everyone else", async () => {
  const restoreDom = installDomStubs();
  try {
    const gm = createNavigationHarness({ worldRefreshService: IDLE_WORLD_REFRESH_SERVICE });
    const gmApp = new gm.BrowserCls({ initialTab: "worldRefresh" });
    assert.equal(gmApp.tab, "worldRefresh");
    const gmRoot = await gmApp._renderHTML();
    assert.equal(viewOf(gmRoot, "np-world-refresh-view").hidden, false);

    // Without the refresh service even a GM has no World Refresh tab
    const noService = createNavigationHarness();
    const noServiceApp = new noService.BrowserCls({ initialTab: "worldRefresh" });
    assert.equal(noServiceApp.tab, "spells");

    // A stored World Refresh tab (the client setting is shared by everyone on this browser) reopens on Spells for a player
    const restoreSettings = installStoredUiState({ ...createDefaultBrowserUiState(), activeTab: "worldRefresh" });
    try {
      const gmReload = new gm.BrowserCls();
      assert.equal(gmReload.tab, "worldRefresh", "a GM reopens on the stored World Refresh tab");

      const player = createNavigationHarness({ isGM: false, worldRefreshService: IDLE_WORLD_REFRESH_SERVICE });
      const playerApp = new player.BrowserCls();
      assert.equal(playerApp.tab, "spells");
      const playerRoot = await playerApp._renderHTML();
      const refreshTab = findAll(playerRoot, n => hasClass(n, "np-tab-btn") && n.dataset.tab === "worldRefresh")[0];
      assert.equal(refreshTab.hidden, true);
      assert.equal(viewOf(playerRoot, "np-world-refresh-view").hidden, true);
      assert.equal(viewOf(playerRoot, "np-spells-view").hidden, false);

      await playerApp.navigate({ tab: "worldRefresh", key: SPELLS[0].key });
      assert.equal(playerApp.tab, "spells");
      assert.equal(playerApp._pendingNavigation, null);
    } finally {
      restoreSettings();
    }
  } finally {
    restoreDom();
  }
});

test("the header keeps browsing tabs on the everyday path and puts management behind More", async () => {
  const restore = installDomStubs();
  try {
    const { BrowserCls } = createNavigationHarness();
    const app = new BrowserCls({ initialTab: "spells", initialKey: SPELLS[0].key });
    const root = await app._renderHTML();
    const header = findAll(root, n => hasClass(n, "np-header"))[0];
    assert.equal(findAll(header, n => hasClass(n, "np-review-toggle-btn")).length, 0, "review controls left the header");
    const tablist = findAll(header, n => n.getAttribute("role") === "tablist")[0];
    const management = findAll(header, n => hasClass(n, "np-tabs-management"))[0];
    const headerRight = findAll(header, n => hasClass(n, "np-header-right"))[0];
    const more = findAll(header, n => hasClass(n, "np-more-btn"))[0];
    const pill = findAll(headerRight, n => hasClass(n, "np-snapshot-pill"))[0];
    const reload = findAll(headerRight, n => hasClass(n, "np-reload-btn"))[0];
    assert.equal(headerRight.children.at(-1), more, "More holds the right edge of the header");
    const tab = name => findAll(header, n => hasClass(n, "np-tab-btn") && n.dataset.tab === name)[0];

    // Closed: the browsing tabs stand alone; management tabs, the snapshot pill, and Reload wait behind More
    assert.deepEqual(findAll(management, n => hasClass(n, "np-tab-btn")).map(n => n.dataset.tab), ["snapshots", "worldRefresh"]);
    assert.equal(management.getAttribute("role"), "none");
    assert.equal(management.hidden, true);
    assert.equal(pill.hidden, true);
    assert.equal(reload.hidden, true);
    assert.equal(tablist.dataset.managementOpen, "false");
    assert.equal(more.tagName, "BUTTON");
    assert.equal(more.getAttribute("aria-label"), "NEPTUNIUM.Browser.More");
    assert.equal(more.getAttribute("aria-controls"), management.id);
    assert.equal(more.getAttribute("aria-expanded"), "false");
    assert.equal(more.dataset.tooltip, "NEPTUNIUM.Browser.More");
    assert.equal(more.dataset.attention, undefined, "a healthy snapshot needs no attention");

    // Opening More keeps the current tab and recedes the browsing tabs
    more.onclick();
    assert.equal(app.tab, "spells");
    assert.equal(management.hidden, false);
    assert.equal(pill.hidden, false);
    assert.equal(reload.hidden, false);
    assert.equal(tablist.dataset.managementOpen, "true");
    assert.equal(more.getAttribute("aria-expanded"), "true");
    assert.equal(more.dataset.tooltip, "NEPTUNIUM.Browser.MoreClose");

    assert.equal(pill.tagName, "BUTTON");
    assert.equal(pill.textContent, 'NEPTUNIUM.Snapshot.ActiveLabel:{"id":"snap-nav"}');
    assert.equal(pill.dataset.tooltip, "NEPTUNIUM.Snapshot.PillTooltip");
    assert.equal(reload.textContent, "NEPTUNIUM.Actions.Reload");
    assert.equal(reload.dataset.tooltip, "NEPTUNIUM.Actions.ReloadHint");

    // Closing More from a browsing tab only hides the management tabs
    more.onclick();
    assert.equal(app.tab, "spells");
    assert.equal(management.hidden, true);

    // Clicking a browsing tab while open returns to browsing
    await app.navigate({ tab: "monsters" });
    more.onclick();
    tab("compendium").onclick();
    await flush();
    assert.equal(app.tab, "compendium");
    assert.equal(more.getAttribute("aria-expanded"), "false");

    // Navigating to a management tab opens More; closing it returns to the last browsing tab
    await app.navigate({ tab: "snapshots" });
    assert.equal(more.getAttribute("aria-expanded"), "true");
    assert.equal(viewOf(root, "np-snapshots-view").hidden, false);
    more.onclick();
    await flush();
    assert.equal(app.tab, "compendium");
    assert.equal(management.hidden, true);

    // The pill opens the Snapshots tab
    more.onclick();
    pill.onclick();
    await flush();
    assert.equal(app.tab, "snapshots");

    // A programmatic navigation to a browsing tab leaves the open state alone
    await app.navigate({ tab: "monsters" });
    assert.equal(app.target, "monsters", "directory buttons read the category the browser shows");
    assert.equal(more.getAttribute("aria-expanded"), "true");
  } finally {
    restore();
  }
});

test("the closed More toggle marks snapshot state that needs attention, and the audit note shows only with management", async () => {
  const restore = installDomStubs();
  try {
    const { BrowserCls } = createNavigationHarness({ conflicts: 2 });
    const app = new BrowserCls({ initialTab: "spells" });
    const root = await app._renderHTML();
    const more = findAll(root, n => hasClass(n, "np-more-btn"))[0];
    const note = viewOf(root, "np-conflict-note");
    const notice = 'NEPTUNIUM.Snapshot.ConflictNotice:{"count":2}';

    assert.equal(more.dataset.attention, "true");
    assert.equal(more.dataset.tooltip, notice);
    assert.equal(note.hidden, true, "browsing tabs stay free of the audit note");

    more.onclick();
    assert.equal(more.dataset.attention, undefined, "the open management view shows the note itself");
    assert.equal(note.hidden, false);
    assert.ok(findAll(note, n => n.textContent === notice).length > 0);

    // The audit button opens the Snapshots tab with management still open
    findAll(note, n => n.tagName === "BUTTON")[0].onclick();
    await flush();
    assert.equal(app.tab, "snapshots");
    assert.equal(note.hidden, false);

    // A stored management tab reopens with management open
    const reopened = new BrowserCls({ initialTab: "snapshots" });
    const reopenedRoot = await reopened._renderHTML();
    assert.equal(findAll(reopenedRoot, n => hasClass(n, "np-more-btn"))[0].getAttribute("aria-expanded"), "true");
  } finally {
    restore();
  }
});

test("without an active snapshot the closed More toggle says so", async () => {
  const restore = installDomStubs();
  try {
    const { BrowserCls } = createNavigationHarness({ activeSnapshotId: null });
    const app = new BrowserCls({ initialTab: "spells" });
    const root = await app._renderHTML();
    const more = findAll(root, n => hasClass(n, "np-more-btn"))[0];
    assert.equal(more.dataset.attention, "true");
    assert.equal(more.dataset.tooltip, "NEPTUNIUM.Snapshot.None");
  } finally {
    restore();
  }
});

test("spell review controls live in the Spells filter row for GMs only", async () => {
  const restore = installDomStubs();
  try {
    const gm = createNavigationHarness();
    const gmApp = new gm.BrowserCls({ initialTab: "spells", initialKey: SPELLS[0].key });
    const gmRoot = await gmApp._renderHTML();
    const filterRow = findAll(viewOf(gmRoot, "np-spells-view"), n => hasClass(n, "np-filter-row"))[0];
    const toggle = findAll(filterRow, n => hasClass(n, "np-review-toggle-btn"))[0];
    const copy = findAll(filterRow, n => hasClass(n, "np-review-copy-btn"))[0];
    assert.equal(toggle.hidden, false);
    assert.equal(toggle.getAttribute("aria-pressed"), "false");
    assert.equal(copy.hidden, true, "Copy Report waits for Review Mode");
    toggle.onclick();
    assert.equal(toggle.getAttribute("aria-pressed"), "true");
    assert.equal(copy.hidden, false);
    assert.equal(gmApp._uiState.reviewMode, true);
    for (const view of ["np-monsters-view", "np-compendium-view", "np-snapshots-view"]) {
      assert.equal(findAll(viewOf(gmRoot, view), n => hasClass(n, "np-review-toggle-btn")).length, 0, `${view} has no review toggle`);
    }

    // A player never sees the controls, and a stored Review Mode does not turn on for them
    const restoreSettings = installStoredUiState({ ...createDefaultBrowserUiState(), reviewMode: true });
    try {
      const player = createNavigationHarness({ isGM: false });
      const playerApp = new player.BrowserCls({ initialTab: "spells" });
      const playerRoot = await playerApp._renderHTML();
      const playerToggle = findAll(viewOf(playerRoot, "np-spells-view"), n => hasClass(n, "np-review-toggle-btn"))[0];
      assert.equal(playerToggle.hidden, true);
      assert.equal(findAll(viewOf(playerRoot, "np-spells-view"), n => hasClass(n, "np-review-copy-btn"))[0].hidden, true);
      playerToggle.onclick();
      assert.equal(playerApp._uiState.reviewMode, false);
    } finally {
      restoreSettings();
    }
  } finally {
    restore();
  }
});
