import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

import { createNeptuniumBrowserClass } from "../module/scripts/runtime/browser-app.mjs";
import { createWorldRefreshTabController } from "../module/scripts/runtime/world-refresh-tab.mjs";
import { createBusyState } from "../module/scripts/runtime/runtime-utils.mjs";
import { findAll, hasClass, installDomStubs } from "./helpers/dom-stub.mjs";

const flush = () => new Promise(resolve => setImmediate(resolve));

const SPELL = {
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
  ritual: false,
  concentration: false,
  hasSideData: false,
};

function makeSpellPreview() {
  return {
    document: {
      name: SPELL.chineseName,
      type: "spell",
      img: "icons/spell.png",
      system: {
        identifier: "fireball",
        description: { value: "<p>火球。</p>", chat: "" },
        source: { book: "PHB", page: "241", custom: "", license: "", rules: "2014", revision: 1 },
        level: 3,
        school: "evo",
        activation: { type: "action", value: 1, condition: "" },
        duration: { value: "", units: "inst", special: "" },
        range: { value: "150", units: "ft", special: "" },
        target: {
          template: { count: "", contiguous: false, type: "sphere", size: "20", width: "", height: "", units: "ft" },
          affects: { count: "", type: "", choice: false, special: "" },
        },
        properties: ["vocal", "somatic"],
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
          snapshotId: "snap-a",
          key: SPELL.key,
          prop: "spell",
          source: "PHB",
          rulesEdition: "2014",
          library: "official",
          pairingStatus: "bilingual",
          englishName: SPELL.englishName,
          chineseName: SPELL.chineseName,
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

const SNAPSHOT_COUNTS = { total: 1, bilingual: 1, enOnly: 0, zhOnly: 0, conflicts: 0, withSideData: 0 };

/**
 * Browser harness whose snapshot, import, and activation outcomes are switched through `failures`.
 */
function createFeedbackHarness() {
  /** @type {Array<{ level: string, msg: string }>} */
  const toasts = [];
  /** @type {{ manifest: string | null, activation: string | null, tableIndex: string | null }} */
  const failures = { manifest: null, activation: null, tableIndex: null };

  const BrowserCls = createNeptuniumBrowserClass({
    snapshotClient: {
      clearCache() {},
      async fetchRegistry() {
        return {
          ok: true,
          storePath: "neptunium-snapshots",
          registry: {
            schemaVersion: 1,
            activeSnapshotId: "snap-a",
            snapshots: [
              { id: "snap-a", createdAt: "2026-12-01T00:00:00Z", contentHash: "a".repeat(64), counts: SNAPSHOT_COUNTS },
              { id: "snap-b", createdAt: "2026-11-01T00:00:00Z", contentHash: "b".repeat(64), counts: SNAPSHOT_COUNTS },
            ],
          },
        };
      },
      async fetchManifest() {
        if (failures.manifest) throw new Error(failures.manifest);
        return {
          schemaVersion: 1,
          id: "snap-a",
          createdAt: "2026-12-01T00:00:00Z",
          entityTypes: ["spell", "monster", "item", "table"],
          contentHash: "a".repeat(64),
          sources: { english: { kind: "local-zip" }, chinese: { kind: "local-5etools-zh" } },
          counts: SNAPSHOT_COUNTS,
        };
      },
      async fetchSourceCatalog() { return []; },
      async fetchSpellIndex() { return [SPELL]; },
      async fetchSpellRecord() { return null; },
      async fetchMonsterIndex() { return []; },
      async fetchMonsterRecord() { return null; },
      async fetchEntityIndex(_store, _snap, prop) {
        if (prop === "table" && failures.tableIndex) throw new Error(failures.tableIndex);
        return [];
      },
      async fetchEntityRecord() { return null; },
    },
    importer: {
      async resolveActiveContext() { return { snapshotId: "snap-a", storePath: "neptunium-snapshots" }; },
      async loadRecordForKey(key) { return { record: { key }, snapshotId: "snap-a" }; },
      async prepareSpellDocument() { return makeSpellPreview(); },
      async loadMonsterRecordForKey() { throw new Error("unused"); },
      async prepareMonsterDocument() { throw new Error("unused"); },
    },
    getUser: () => ({ isGM: true }),
    getSettings: () => ({
      activeSnapshotId: "snap-a",
      snapshotStorePath: "neptunium-snapshots",
      defaultNameMode: "zh",
      defaultDescriptionLanguage: "zh",
      localMechanicsReuseMode: "all",
      allowPlayerBrowse: true,
    }),
    activateSnapshot: async () => {
      if (failures.activation) throw new Error(failures.activation);
    },
    localize: key => key,
    format: (key, data = {}) => `${key}:${JSON.stringify(data)}`,
    notify: (level, msg) => toasts.push({ level, msg }),
  });

  return { BrowserCls, toasts, failures };
}

/** @param {unknown} root */
function getErrorBanner(root) {
  return findAll(root, n => hasClass(n, "np-error-banner"))[0];
}

/** @param {unknown} banner */
function bannerMessage(banner) {
  return findAll(banner, n => hasClass(n, "np-error-banner-text"))[0].textContent;
}

test("browser announces success through toasts only and keeps one dismissible alert banner for failures", async () => {
  const restore = installDomStubs();
  try {
    const { BrowserCls, toasts, failures } = createFeedbackHarness();
    const app = new BrowserCls({ initialTab: "snapshots" });
    const root = await app._renderHTML();

    const banner = getErrorBanner(root);
    assert.equal(banner.getAttribute("role"), "alert");
    assert.equal(banner.hidden, true);
    assert.equal(findAll(root, n => hasClass(n, "np-status-banner")).length, 0, "success has no status banner");

    const activateButton = () => findAll(root, n => hasClass(n, "np-activate-btn"))[0];
    const tabButtons = findAll(root, n => hasClass(n, "np-tab-btn"));
    const snapshotsTab = tabButtons.find(button => button.dataset.tab === "snapshots");
    const spellsTab = tabButtons.find(button => button.dataset.tab === "spells");

    // Success: one info toast, no banner
    await activateButton().onclick();
    assert.deepEqual(toasts, [{ level: "info", msg: 'NEPTUNIUM.Notice.SnapshotActivated:{"id":"snap-b"}' }]);
    assert.equal(banner.hidden, true);

    // Failure: banner only, no duplicate error toast
    failures.activation = "Snapshot snap-b is missing its manifest";
    await activateButton().onclick();
    assert.equal(banner.hidden, false);
    assert.equal(bannerMessage(banner), "Snapshot snap-b is missing its manifest");
    assert.equal(toasts.length, 1, "failures stay in the banner without a toast");

    // Browsing without starting an action keeps the failure visible
    snapshotsTab.onclick();
    await flush();
    assert.equal(banner.hidden, false, "re-selecting the current tab is not an action");

    // Dismiss hides the banner and returns focus to the active tab button
    const dismissButton = findAll(banner, n => hasClass(n, "np-error-banner-dismiss"))[0];
    assert.equal(dismissButton.getAttribute("aria-label"), "NEPTUNIUM.Actions.DismissError");
    const focusBefore = snapshotsTab.focusCount;
    dismissButton.onclick();
    assert.equal(banner.hidden, true);
    assert.equal(bannerMessage(banner), "");
    assert.equal(snapshotsTab.focusCount, focusBefore + 1);

    // Switching tab clears the failure
    await activateButton().onclick();
    assert.equal(banner.hidden, false);
    spellsTab.onclick();
    await flush();
    assert.equal(banner.hidden, true);

    // The next action clears the failure as it starts, then reports its own outcome
    snapshotsTab.onclick();
    await flush();
    await activateButton().onclick();
    assert.equal(banner.hidden, false);
    failures.activation = null;
    const pendingActivation = activateButton().onclick();
    assert.equal(banner.hidden, true, "failure clears when the next action starts");
    await pendingActivation;
    assert.equal(banner.hidden, true);
    assert.deepEqual(toasts.map(toast => toast.level), ["info", "info"]);

    // A new failure replaces the previous message instead of stacking banners
    failures.activation = "first";
    await activateButton().onclick();
    failures.activation = "second";
    await activateButton().onclick();
    assert.equal(findAll(root, n => hasClass(n, "np-error-banner")).length, 1);
    assert.equal(bannerMessage(banner), "second");
  } finally {
    restore();
  }
});

test("the drag bar offers name and text choices and every drag carries the choices the preview shows", async () => {
  const restore = installDomStubs();
  try {
    const { BrowserCls } = createFeedbackHarness();
    const app = new BrowserCls({ initialTab: "spells", initialKey: SPELL.key });
    const root = await app._renderHTML();
    const spellView = findAll(root, n => hasClass(n, "np-spells-view"))[0];
    const bar = () => findAll(spellView, n => hasClass(n, "np-drag-controls"))[0];
    assert.ok(bar(), "the detail pane ends with the drag bar");
    assert.equal(findAll(bar(), n => n.tagName === "BUTTON").length, 0, "the bar has no import button");
    assert.equal(findAll(bar(), n => n.tagName === "SELECT").length, 2);
    const handle = findAll(bar(), n => hasClass(n, "np-drag-handle"))[0];
    assert.equal(handle.draggable, true);
    assert.equal(handle.dataset.tooltip, "NEPTUNIUM.Drag.HandleHint");
    assert.ok(findAll(handle, n => n.textContent === "NEPTUNIUM.Drag.Handle").length > 0);

    /** @param {{ ondragstart: (event: unknown) => void }} node */
    const dragPayload = node => {
      let payload = "";
      node.ondragstart({ dataTransfer: { setData: (_type, value) => { payload = value; } } });
      return JSON.parse(payload);
    };
    assert.deepEqual(
      { nameMode: dragPayload(handle).nameMode, descriptionLanguage: dragPayload(handle).descriptionLanguage },
      { nameMode: "zh", descriptionLanguage: "zh" },
    );

    const [nameSelect, textSelect] = findAll(bar(), n => n.tagName === "SELECT");
    nameSelect.value = "en";
    nameSelect.onchange();
    textSelect.value = "bilingual";
    textSelect.onchange();
    await flush();

    const row = findAll(spellView, n => hasClass(n, "np-row"))[0];
    const rowPayload = dragPayload(row);
    assert.equal(rowPayload.key, SPELL.key);
    assert.equal(rowPayload.nameMode, "en", "a list row drags the name mode chosen in the bar");
    assert.equal(rowPayload.descriptionLanguage, "bilingual");
    const newHandle = findAll(bar(), n => hasClass(n, "np-drag-handle"))[0];
    assert.equal(dragPayload(newHandle).nameMode, "en", "the re-rendered handle keeps the choice");
  } finally {
    restore();
  }
});

test("snapshot load failures retract on the next committed load while action failures survive background reloads", async () => {
  /** @type {Map<string, () => void>} */
  const hookHandlers = new Map();
  const restore = installDomStubs({
    hooks: {
      on(name, handler) {
        hookHandlers.set(name, handler);
        return 1;
      },
      off() {},
      callAll() { return true; },
    },
  });
  try {
    const { BrowserCls, toasts, failures } = createFeedbackHarness();
    failures.manifest = "manifest.json is unreadable";
    const app = new BrowserCls({ initialTab: "spells" });
    const root = await app._renderHTML();
    const banner = getErrorBanner(root);
    const spellView = findAll(root, n => hasClass(n, "np-spells-view"))[0];

    assert.equal(banner.hidden, false);
    assert.equal(bannerMessage(banner), "manifest.json is unreadable");
    assert.equal(
      findAll(spellView, n => n.textContent === "NEPTUNIUM.Browser.NoSpellsInSnapshot").length,
      0,
      "a failed load is not reported as an empty snapshot",
    );

    // Background reload after the snapshot store recovers retracts the load failure
    failures.manifest = null;
    hookHandlers.get("neptuniumSnapshotChanged")?.();
    await flush();
    await flush();
    assert.equal(banner.hidden, true);
    assert.equal(findAll(spellView, n => hasClass(n, "np-row")).length, 1);

    // An activation failure stays visible through the registry reload that follows it
    const tabButtons = findAll(root, n => hasClass(n, "np-tab-btn"));
    tabButtons[3].onclick();
    await flush();
    failures.activation = "Snapshot snap-b is missing its manifest";
    const activateButton = findAll(root, n => hasClass(n, "np-activate-btn"))[0];
    assert.ok(activateButton, "GM sees an activate button for the inactive snapshot");
    await activateButton.onclick();
    assert.equal(banner.hidden, false);
    assert.equal(bannerMessage(banner), "Snapshot snap-b is missing its manifest");

    // A later successful background reload leaves the action failure alone
    hookHandlers.get("neptuniumSnapshotChanged")?.();
    await flush();
    await flush();
    assert.equal(bannerMessage(banner), "Snapshot snap-b is missing its manifest");
    assert.equal(toasts.length, 0);

    // Header reload is an action: it clears the failure before reloading
    const reloadButton = findAll(root, n => hasClass(n, "np-reload-btn"))[0];
    assert.equal(reloadButton.textContent, "NEPTUNIUM.Actions.Reload");
    reloadButton.onclick();
    assert.equal(banner.hidden, true);
    await flush();
  } finally {
    restore();
  }
});

test("compendium index failures show immediately and a category switch clears them", async () => {
  const restore = installDomStubs();
  try {
    const { BrowserCls, failures } = createFeedbackHarness();
    failures.tableIndex = "index/table.json is missing";
    const app = new BrowserCls({ initialTab: "item" });
    const root = await app._renderHTML();
    const banner = getErrorBanner(root);
    const compendiumView = findAll(root, n => hasClass(n, "np-compendium-view"))[0];
    const categoryButton = (/** @type {string} */ prop) =>
      findAll(compendiumView, n => hasClass(n, "np-cat-btn") && n.dataset.entityType === prop)[0];

    assert.equal(banner.hidden, true);
    categoryButton("table").onclick();
    await flush();
    assert.equal(banner.hidden, false, "index failure reaches the banner without waiting for a full render");
    assert.equal(bannerMessage(banner), "index/table.json is missing");

    categoryButton("item").onclick();
    assert.equal(banner.hidden, true);
    await flush();
    assert.equal(banner.hidden, true);
  } finally {
    restore();
  }
});

test("world refresh tab reports scan and apply outcomes through the shared feedback contract", async () => {
  const restore = installDomStubs();
  try {
    /** @type {Array<[string, string?]>} */
    const calls = [];
    const feedback = {
      clear() { calls.push(["clear"]); },
      success(message) { calls.push(["success", message]); },
      warning(message) { calls.push(["warning", message]); },
      failure(message) { calls.push(["failure", message]); },
    };
    const entry = {
      uuid: "Item.1",
      name: "火球术",
      documentName: "Item",
      parentActorName: null,
      source: "PHB",
      existingSnapshotId: "snap-old",
      claimed: true,
      identifiedBy: "provenance",
      status: "text-changed",
      textChanged: true,
      mechanicsChanged: false,
      visualChanged: false,
      changes: [{ path: "system.description.value", category: "text", label: "description" }],
      preservedCustomizations: [],
      skippedReasons: [],
      error: null,
    };
    let scanError = null;
    const panel = createWorldRefreshTabController({
      el: (tag, text = null, cls = null) => {
        const node = document.createElement(tag);
        if (text !== null && text !== undefined) node.textContent = text;
        if (cls) node.className = cls;
        return node;
      },
      fillSelect: (selectEl, allLabel, items, currentValue) => {
        selectEl.replaceChildren();
        const allOpt = document.createElement("option");
        allOpt.textContent = allLabel;
        allOpt.value = "";
        selectEl.append(allOpt);
        for (const item of items) {
          const opt = document.createElement("option");
          opt.textContent = item.label;
          opt.value = item.value;
          selectEl.append(opt);
        }
        selectEl.value = items.some(i => i.value === currentValue) ? currentValue : "";
      },
      t: key => key,
      tf: (key, data) => `${key}:${JSON.stringify(data)}`,
      getUser: () => ({ isGM: true }),
      worldRefreshService: {
        async scanWorldUpdates() {
          if (scanError) throw new Error(scanError);
          return {
            snapshotId: "snap-a",
            scannedCount: 1,
            counts: {
              "text-changed": 1,
              "mechanics-changed": 0,
              "multiple-changed": 0,
              "up-to-date": 0,
              "missing-in-snapshot": 0,
              unidentified: 0, error: 0, "visual-changed": 0,
            },
            entries: [entry],
          };
        },
        async applyWorldUpdates() {
          return { mode: "text", updated: [], skipped: [], failed: [{ uuid: "Item.1", name: "火球术", error: "locked" }] };
        },
      },
      busy: createBusyState(),
      feedback,
      onMutationComplete: () => {},
    });
    panel.setSnapshotId("snap-a");
    panel.render();

    const scanButton = findAll(panel.element, n => hasClass(n, "np-refresh-scan-btn"))[0];
    scanButton.onclick();
    await flush();
    assert.deepEqual(calls.map(([kind]) => kind), ["clear", "success"]);

    calls.length = 0;
    panel.render();
    const applyButton = findAll(panel.element, n => hasClass(n, "np-refresh-apply-btn"))[0];
    applyButton.onclick();
    await flush();
    assert.deepEqual(calls.map(([kind]) => kind), ["clear", "warning"], "partial failures complete with a warning toast");

    calls.length = 0;
    scanError = "World scan denied";
    scanButton.onclick();
    await flush();
    assert.deepEqual(calls, [["clear"], ["failure", "World scan denied"]]);
  } finally {
    restore();
  }
});

test("browser stylesheet derives every colour from Foundry theme variables and styles the shared UI classes", async () => {
  const css = await readFile(new URL("../module/styles/neptunium.css", import.meta.url), "utf8");
  const withoutComments = css.replace(/\/\*[\s\S]*?\*\//g, "");

  assert.doesNotMatch(withoutComments, /#[0-9a-f]{3,8}\b/i, "no hard-coded hex colours");
  assert.doesNotMatch(withoutComments, /\brgba?\(|\bhsla?\(/i, "no hard-coded rgb/hsl colours");

  const definedTokens = new Set([...withoutComments.matchAll(/(--np-[a-z-]+)\s*:/g)].map(match => match[1]));
  const usedTokens = new Set([...withoutComments.matchAll(/var\((--np-[a-z-]+)\)/g)].map(match => match[1]));
  for (const token of usedTokens) {
    assert.ok(definedTokens.has(token), `${token} is used but never defined`);
  }

  for (const selector of [
    ".np-btn",
    ".np-btn-primary",
    ".np-empty-state",
    ".np-pill-warn",
    ".np-detail-title-block",
    ".np-error-banner",
    ".np-error-banner-dismiss",
  ]) {
    assert.ok(withoutComments.includes(`.neptunium-app ${selector}`), `${selector} has a rule`);
  }
  assert.doesNotMatch(withoutComments, /np-status-banner/, "the removed status banner has no leftover rule");
  assert.match(
    withoutComments,
    /\.neptunium-app \.np-props-grid dt \{[^}]*color: var\(--color-text-primary\)/,
    "detail property labels override Foundry's fixed light `dl dt` colour with the theme text colour",
  );

  // A `url()` reached through `var(--background)` resolves against this stylesheet, so the light theme's
  // `../ui/parchment.jpg` would point into the module and leave the sticky import bar transparent.
  const backgroundUses = [...withoutComments.matchAll(/^\s*([\w-]+)\s*:\s*var\(--background\)/gm)].map(match => match[1]);
  assert.deepEqual(backgroundUses, ["--np-sticky-background"], "only the sticky backdrop token reads Foundry's --background");
  const parchmentUrls = [...withoutComments.matchAll(/url\("([^"]*parchment\.jpg)"\)/g)].map(match => match[1]);
  assert.ok(parchmentUrls.length > 0, "the light theme names the parchment explicitly");

  // Status text keeps at least 4.5:1 on the darker parchment patches under its tint only with a darker mix.
  const lightBlocks = [...withoutComments.matchAll(/body\.theme-light \.neptunium-app:not\(\.theme-dark\),\s*\.neptunium-app\.theme-light \{([^}]*)\}/g)]
    .map(match => match[1]).join("\n");
  for (const level of ["error", "warning", "success", "info"]) {
    assert.match(
      lightBlocks,
      new RegExp(`--np-${level}-text: color-mix\\(in oklab, var\\(--color-level-${level}\\) 30%, var\\(--color-text-primary\\)\\)`),
      `the light theme darkens --np-${level}-text`,
    );
  }
  for (const relative of parchmentUrls) {
    const resolved = new URL(relative, "http://localhost:30000/prefix/modules/neptunium/styles/neptunium.css");
    assert.equal(resolved.pathname, "/prefix/ui/parchment.jpg", `${relative} resolves to Foundry's parchment`);
  }
});
