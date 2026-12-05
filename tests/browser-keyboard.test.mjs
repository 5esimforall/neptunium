import test from "node:test";
import assert from "node:assert/strict";

import { createNeptuniumBrowserClass } from "../module/scripts/runtime/browser-app.mjs";
import { ENTITY_PAGE_SIZE, createEntityTabShell } from "../module/scripts/runtime/entity-tab-shell.mjs";
import { parsePageJump } from "../module/scripts/runtime/page-navigator.mjs";
import { StubDomElement, dispatchStubEvent, findAll, hasClass, installDomStubs, readPageLabel } from "./helpers/dom-stub.mjs";

const el = (tag, text = null, cls = null) => {
  const node = new StubDomElement(tag);
  if (text !== null && text !== undefined) node.textContent = text;
  if (cls) node.className = cls;
  return node;
};
const t = suffix => `NEPTUNIUM.${suffix}`;
const tf = (suffix, data) => `NEPTUNIUM.${suffix}:${JSON.stringify(data)}`;
const flush = () => new Promise(resolve => setTimeout(resolve, 0));

/** `count` entries keyed `e000`, `e001`, … with Chinese and English names. */
const makeEntries = count => Array.from({ length: count }, (_, i) => {
  const id = String(i).padStart(3, "0");
  return { key: `e${id}`, chineseName: `条目${id}`, englishName: `Entry ${id}`, source: "PHB", library: "official" };
});

/**
 * Bare shell whose search matches keys, Chinese names, or English names by substring.
 * @param {number} count
 */
function makeKeyboardShell(count) {
  const env = { previewRequests: [], filterRuns: 0 };
  const shell = createEntityTabShell({
    el,
    t,
    tf,
    viewClass: "np-kb-view",
    detailAriaLabel: "Detail",
    listAriaLabel: "Entry list",
    countSummaryKey: "Filter.CountSummary",
    searchPlaceholder: "Search",
    facets: [],
    extractFacets: () => ({ sources: [], editions: [], libraries: [], pairingStatuses: [] }),
    sortControl: el("select", null, "np-select np-sort-select"),
    filterEntries: (list, filters) => {
      env.filterRuns += 1;
      const text = filters.text.toLowerCase();
      return list.filter(entry => !text || [entry.key, entry.chineseName, entry.englishName.toLowerCase()].some(v => v.includes(text)));
    },
    messages: () => ({ loading: "loading", select: "select", emptySnapshot: "empty", noMatches: "no-matches" }),
    getSnapshotId: () => "snap",
    getLoadError: () => null,
    isGM: () => true,
    openSnapshotsTab: () => {},
    describeRow: () => ({ prop: "spell", meta: "" }),
    createSourceBadge: source => el("span", source, "np-source-badge"),
    fetchPreview: async key => {
      env.previewRequests.push(key);
      return { document: { flags: { neptunium: { key } } } };
    },
    renderDocument: (pane, previewResult) => {
      pane.append(el("p", `doc:${previewResult.document.flags.neptunium.key}`, "np-test-doc"));
      return null;
    },
  });
  shell.setEntries(makeEntries(count));
  const root = shell.element;
  const list = findAll(root, n => hasClass(n, "np-list"))[0];
  const rows = () => findAll(list, n => hasClass(n, "np-row"));
  const row = key => rows().find(r => r.dataset.key === key);
  const selectedKeys = () => rows().filter(r => r.getAttribute("aria-selected") === "true").map(r => r.dataset.key);
  const tabStops = () => rows().filter(r => r.getAttribute("tabindex") === "0").map(r => r.dataset.key);
  const pageLabel = () => readPageLabel(root);
  const search = findAll(root, n => hasClass(n, "np-search"))[0];
  /** Press `key` on the focused row (or the selected one) and return the stub event. */
  const press = (key, init = {}) => {
    const focused = /** @type {StubDomElement | null} */ (globalThis.document.activeElement);
    const target = focused && rows().includes(focused) ? focused : row(selectedKeys()[0]) ?? list;
    return dispatchStubEvent(target, "keydown", { key, ...init });
  };
  return { shell, env, root, list, rows, row, selectedKeys, tabStops, pageLabel, search, press };
}

test("the entity list is a single-select listbox with one tab stop on the selected row", async () => {
  const restore = installDomStubs();
  try {
    const h = makeKeyboardShell(120);
    assert.equal(h.list.getAttribute("role"), "listbox");
    assert.equal(h.list.getAttribute("aria-label"), "Entry list");
    assert.equal(h.rows().length, ENTITY_PAGE_SIZE);
    assert.ok(h.rows().every(r => r.getAttribute("role") === "option"));
    assert.deepEqual(h.tabStops(), ["e000"], "with nothing selected the first row is the tab stop");

    await h.shell.onActivate();
    assert.deepEqual(h.selectedKeys(), ["e000"]);
    h.row("e007").onclick();
    assert.deepEqual(h.selectedKeys(), ["e007"]);
    assert.deepEqual(h.tabStops(), ["e007"], "clicking moves the single tab stop with the selection");
    assert.equal(h.row("e007").getAttribute("aria-posinset"), "8");
    assert.equal(h.row("e007").getAttribute("aria-setsize"), "120");

    findAll(h.root, n => hasClass(n, "np-btn") && n.textContent === "NEPTUNIUM.Pagination.Next")[0].onclick();
    assert.equal(h.pageLabel(), "2 / 3");
    assert.deepEqual(h.tabStops(), ["e050"], "a page without the selection keeps its first row reachable");
    assert.equal(h.row("e050").getAttribute("aria-posinset"), "51");
  } finally {
    restore();
  }
});

test("arrow, page, and home/end keys move the selection across pages and focus the new row", async () => {
  const restore = installDomStubs();
  try {
    const h = makeKeyboardShell(120);
    await h.shell.onActivate();
    h.row("e000").focus();

    const down = h.press("ArrowDown");
    assert.equal(down.defaultPrevented, true);
    assert.equal(down.propagationStopped, true, "handled keys do not reach Foundry's canvas keybindings");
    for (const key of ["ArrowLeft", "ArrowRight", " "]) {
      const inert = h.press(key);
      assert.equal(inert.propagationStopped, true, `${JSON.stringify(key)} stops before Foundry's pan and pause keybindings`);
      assert.deepEqual(h.selectedKeys(), ["e001"], `${JSON.stringify(key)} leaves the selection unchanged`);
    }
    assert.equal(h.press("Escape").propagationStopped, false, "Escape still reaches Foundry to close the window");
    assert.deepEqual(h.selectedKeys(), ["e001"]);
    assert.equal(globalThis.document.activeElement, h.row("e001"));
    assert.deepEqual(h.tabStops(), ["e001"]);
    await flush();
    assert.equal(findAll(h.root, n => hasClass(n, "np-test-doc"))[0]?.textContent, "doc:e001");

    h.row("e049").onclick();
    h.row("e049").focus();
    h.press("ArrowDown");
    assert.equal(h.pageLabel(), "2 / 3", "stepping past the last row turns the page");
    assert.deepEqual(h.selectedKeys(), ["e050"]);
    assert.equal(globalThis.document.activeElement, h.row("e050"));
    assert.deepEqual(h.row("e050").scrollIntoViewCalls.at(-1), { block: "nearest" });

    h.press("ArrowUp");
    assert.equal(h.pageLabel(), "1 / 3");
    assert.deepEqual(h.selectedKeys(), ["e049"]);

    h.row("e010").onclick();
    h.row("e010").focus();
    h.press("PageDown");
    assert.deepEqual(h.selectedKeys(), ["e060"], "PageDown moves one page of rows");
    assert.equal(h.pageLabel(), "2 / 3");
    h.press("PageUp");
    assert.deepEqual(h.selectedKeys(), ["e010"]);
    h.press("PageUp");
    assert.deepEqual(h.selectedKeys(), ["e000"], "PageUp stops at the first result");

    h.press("End");
    assert.equal(h.pageLabel(), "3 / 3");
    assert.deepEqual(h.selectedKeys(), ["e119"]);
    h.press("PageDown");
    const atEnd = h.press("ArrowDown");
    assert.equal(atEnd.defaultPrevented, true);
    assert.deepEqual(h.selectedKeys(), ["e119"], "the last result stays selected");

    h.press("Home");
    assert.equal(h.pageLabel(), "1 / 3");
    assert.deepEqual(h.selectedKeys(), ["e000"]);
    assert.equal(globalThis.document.activeElement, h.row("e000"));
  } finally {
    restore();
  }
});

test("page jump input is read as a clamped page number and anything else is rejected", () => {
  assert.equal(parsePageJump("5", 90), 4);
  assert.equal(parsePageJump(" 7 ", 90), 6, "surrounding spaces are ignored");
  assert.equal(parsePageJump("+3", 90), 2);
  assert.equal(parsePageJump("１２", 90), 11, "full-width digits from a Chinese input method count");
  assert.equal(parsePageJump("90", 90), 89);
  assert.equal(parsePageJump("91", 90), 89, "past the last page clamps to the last page");
  assert.equal(parsePageJump("100000", 90), 89);
  assert.equal(parsePageJump("0", 90), 0, "zero clamps to the first page");
  assert.equal(parsePageJump("-3", 90), 0);
  assert.equal(parsePageJump("－2", 90), 0, "a full-width minus is still a negative number");
  for (const raw of ["", "   ", "2.5", "1e2", "abc", "3页", "0x10", "--1"]) {
    assert.equal(parsePageJump(raw, 90), null, `${JSON.stringify(raw)} is rejected`);
  }
  assert.equal(parsePageJump(3, 90), null, "only typed text is parsed");
  assert.equal(parsePageJump(null, 90), null);
  assert.equal(parsePageJump("1", 0), null, "there is no page to jump to without pages");
  assert.equal(parsePageJump("1", 1), 0);
});

test("the page field jumps to a typed page, steps with Up / Down, and leaves the selection to the list keys", async () => {
  const restore = installDomStubs();
  try {
    const h = makeKeyboardShell(120);
    await h.shell.onActivate();
    const field = findAll(h.root, n => hasClass(n, "np-page-input"))[0];
    const nav = findAll(h.root, n => hasClass(n, "np-pagination"))[0];
    assert.equal(field.getAttribute("role"), "spinbutton");
    assert.equal(field.getAttribute("aria-label"), 'NEPTUNIUM.Pagination.PageInputLabel:{"total":3}');
    assert.deepEqual(["aria-valuemin", "aria-valuemax", "aria-valuenow"].map(name => field.getAttribute(name)), ["1", "3", "1"]);
    assert.equal(nav.getAttribute("aria-label"), "NEPTUNIUM.Pagination.Label");
    assert.equal(h.pageLabel(), "1 / 3");

    // Enter jumps; the selection stays where it was and the first row of the new page holds the tab stop
    field.value = "3";
    const enter = dispatchStubEvent(field, "keydown", { key: "Enter" });
    assert.equal(enter.defaultPrevented, true);
    assert.equal(enter.propagationStopped, true);
    assert.equal(h.pageLabel(), "3 / 3");
    assert.equal(field.getAttribute("aria-valuenow"), "3");
    assert.equal(h.rows()[0].dataset.key, "e100");
    assert.equal(h.shell.getViewState().page, 2, "the jumped page is the persisted page");
    assert.deepEqual(h.selectedKeys(), [], "the selected row is on another page");
    assert.deepEqual(h.tabStops(), ["e100"]);
    assert.equal(h.env.previewRequests.at(-1), "e000", "jumping does not load another preview");

    // Out-of-range input clamps; rejected input restores the current page
    field.value = "0";
    field.onchange();
    assert.equal(h.pageLabel(), "1 / 3");
    field.value = "999";
    field.onchange();
    assert.equal(h.pageLabel(), "3 / 3");
    field.value = "abc";
    field.onchange();
    assert.equal(h.pageLabel(), "3 / 3", "text that is not a page number restores the current page");
    assert.equal(h.shell.getViewState().page, 2);

    // Up / Down step the page number and stop at the ends
    const up = dispatchStubEvent(field, "keydown", { key: "ArrowUp" });
    assert.equal(up.propagationStopped, true);
    assert.equal(h.pageLabel(), "3 / 3", "Up on the last page stays there");
    dispatchStubEvent(field, "keydown", { key: "ArrowDown" });
    assert.equal(h.pageLabel(), "2 / 3");
    dispatchStubEvent(field, "keydown", { key: "ArrowUp" });
    assert.equal(h.pageLabel(), "3 / 3");

    // Escape restores typed text and is consumed only then; Enter that confirms an input method candidate waits
    field.value = "1";
    const escape = dispatchStubEvent(field, "keydown", { key: "Escape" });
    assert.equal(escape.propagationStopped, true);
    assert.equal(field.value, "3");
    const idleEscape = dispatchStubEvent(field, "keydown", { key: "Escape" });
    assert.equal(idleEscape.propagationStopped, false, "an untouched field lets Escape reach Foundry");
    field.value = "1";
    const composing = dispatchStubEvent(field, "keydown", { key: "Enter", isComposing: true });
    assert.equal(composing.defaultPrevented, false);
    assert.equal(field.value, "1", "the typed text stays while composing");
    assert.equal(h.shell.getViewState().page, 2);
    dispatchStubEvent(field, "keydown", { key: "Enter" });
    assert.equal(h.pageLabel(), "1 / 3");

    // List keys still move the selection across pages and the field follows
    h.row("e049").onclick();
    h.row("e049").focus();
    h.press("ArrowDown");
    assert.equal(h.pageLabel(), "2 / 3");
    assert.deepEqual(h.selectedKeys(), ["e050"]);
  } finally {
    restore();
  }
});

test("a single page disables the page field and both buttons", () => {
  const restore = installDomStubs();
  try {
    const h = makeKeyboardShell(10);
    const field = findAll(h.root, n => hasClass(n, "np-page-input"))[0];
    assert.equal(h.pageLabel(), "1 / 1");
    assert.equal(field.disabled, true);
    assert.ok(findAll(h.root, n => hasClass(n, "np-page-prev") || hasClass(n, "np-page-next")).every(button => button.disabled));
  } finally {
    restore();
  }
});

test("keys step from the focused row, ignore modifiers and other keys, and do nothing on an empty list", async () => {
  const restore = installDomStubs();
  try {
    const h = makeKeyboardShell(120);
    await h.shell.onActivate();
    findAll(h.root, n => hasClass(n, "np-btn") && n.textContent === "NEPTUNIUM.Pagination.Next")[0].onclick();
    h.row("e050").focus();
    h.press("ArrowDown");
    assert.deepEqual(h.selectedKeys(), ["e051"], "the step starts from the focused row on the turned page");

    const requests = h.env.previewRequests.length;
    for (const init of [{ key: "ArrowDown", altKey: true }, { key: "ArrowDown", ctrlKey: true }, { key: "End", metaKey: true }]) {
      const event = h.press(init.key, init);
      assert.equal(event.defaultPrevented, false);
      assert.equal(event.propagationStopped, false);
    }
    for (const key of ["Enter", "a", "Tab", "Escape"]) {
      assert.equal(h.press(key).defaultPrevented, false, `${key} passes through`);
    }
    assert.deepEqual(h.selectedKeys(), ["e051"]);
    assert.equal(h.env.previewRequests.length, requests);

    h.search.value = "zzz";
    h.search.oninput({});
    assert.equal(h.list.getAttribute("role"), null, "an empty list drops the listbox role");
    const empty = dispatchStubEvent(h.list, "keydown", { key: "ArrowDown" });
    assert.equal(empty.defaultPrevented, false);
    assert.equal(h.shell.getViewState().selectedKey, null);
  } finally {
    restore();
  }
});

test("search waits for IME composition to end before filtering", async () => {
  const restore = installDomStubs();
  try {
    const h = makeKeyboardShell(30);
    const runs = h.env.filterRuns;

    dispatchStubEvent(h.search, "compositionstart");
    h.search.value = "tiao";
    dispatchStubEvent(h.search, "input", { isComposing: true });
    h.search.value = "tiaomu";
    dispatchStubEvent(h.search, "input", {});
    assert.equal(h.env.filterRuns, runs, "intermediate pinyin does not filter");
    assert.equal(h.shell.getFilters().text, "");
    assert.equal(h.rows().length, 30);

    h.search.value = "条目01";
    dispatchStubEvent(h.search, "compositionend");
    assert.equal(h.shell.getFilters().text, "条目01");
    assert.deepEqual(h.rows().map(r => r.dataset.key), ["e010", "e011", "e012", "e013", "e014", "e015", "e016", "e017", "e018", "e019"]);
    const afterCommit = h.env.filterRuns;
    dispatchStubEvent(h.search, "input", { isComposing: false });
    assert.equal(h.env.filterRuns, afterCommit, "a trailing input with the committed text does not filter twice");

    h.search.value = "Entry 02";
    dispatchStubEvent(h.search, "input", { isComposing: false });
    assert.equal(h.shell.getFilters().text, "Entry 02", "typing without composition filters on input");
    assert.equal(h.rows().length, 10);
  } finally {
    restore();
  }
});

/** Browser with empty indexes; only the header and panels matter here. */
function createEmptyBrowser() {
  return createNeptuniumBrowserClass({
    snapshotClient: {
      clearCache() {},
      async fetchRegistry() {
        return { ok: true, storePath: "store", registry: { schemaVersion: 1, activeSnapshotId: "snap-k", snapshots: [] } };
      },
      async fetchManifest() {
        return { schemaVersion: 1, id: "snap-k", createdAt: "2026-12-04T00:00:00Z", entityTypes: [], contentHash: "k".repeat(64), counts: {} };
      },
      async fetchSourceCatalog() { return []; },
      async fetchSpellIndex() { return []; },
      async fetchMonsterIndex() { return []; },
      async fetchEntityIndex() { return []; },
    },
    importer: {
      async resolveActiveContext() { return { snapshotId: "snap-k", storePath: "store" }; },
    },
    getSettings: () => ({
      activeSnapshotId: "snap-k",
      snapshotStorePath: "store",
      defaultNameMode: "zh",
      defaultDescriptionLanguage: "zh",
      localMechanicsReuseMode: "all",
      allowPlayerBrowse: true,
    }),
    activateSnapshot: async () => {},
    getUser: () => ({ isGM: false }),
    getPreferredEdition: () => null,
    localize: key => key,
    format: (key, data = {}) => `${key}:${JSON.stringify(data)}`,
    notify: () => {},
  });
}

test("header tabs form a labelled tab list whose tabs control their panels", async () => {
  const restore = installDomStubs();
  try {
    const app = new (createEmptyBrowser())({ initialTab: "monsters" });
    const root = await app._renderHTML();
    const tablist = findAll(root, n => n.getAttribute("role") === "tablist")[0];
    assert.equal(tablist.getAttribute("aria-label"), "NEPTUNIUM.Browser.TabsLabel");
    const tabs = findAll(tablist, n => n.getAttribute("role") === "tab");
    assert.deepEqual(tabs.map(tab => tab.dataset.tab), ["spells", "monsters", "compendium", "snapshots", "worldRefresh"]);
    assert.deepEqual(tabs.map(tab => tab.hidden), [false, false, false, false, true], "players never see the World Refresh tab");
    const panels = findAll(root, n => n.getAttribute("role") === "tabpanel");
    assert.equal(panels.length, 5);
    for (const [index, tab] of tabs.entries()) {
      const panel = panels[index];
      assert.equal(tab.getAttribute("aria-controls"), panel.id);
      assert.equal(panel.getAttribute("aria-labelledby"), tab.id);
    }
    assert.deepEqual(tabs.map(tab => tab.getAttribute("aria-selected")), ["false", "true", "false", "false", "false"]);
    assert.deepEqual(tabs.map(tab => tab.getAttribute("tabindex")), ["-1", "0", "-1", "-1", "-1"]);
    assert.deepEqual(panels.map(panel => panel.hidden), [true, false, true, true, true]);

    const lists = findAll(root, n => hasClass(n, "np-list")).map(list => list.getAttribute("aria-label"));
    assert.deepEqual(lists, ["NEPTUNIUM.Browser.SpellListLabel", "NEPTUNIUM.Browser.MonsterListLabel", "NEPTUNIUM.Browser.EntityListLabel"]);
    const switcher = findAll(root, n => hasClass(n, "np-entity-switcher"))[0];
    assert.equal(switcher.getAttribute("aria-label"), "NEPTUNIUM.Browser.CategoryNavLabel");
  } finally {
    restore();
  }
});

test("arrow keys, Home, and End switch header tabs and move focus with them", async () => {
  const restore = installDomStubs();
  try {
    const app = new (createEmptyBrowser())({ initialTab: "spells" });
    const root = await app._renderHTML();
    const tabs = findAll(root, n => n.getAttribute("role") === "tab");
    const byTab = Object.fromEntries(tabs.map(tab => [tab.dataset.tab, tab]));
    const press = (key, init = {}) => dispatchStubEvent(globalThis.document.activeElement ?? byTab.spells, "keydown", { key, ...init });
    byTab.spells.focus();

    const right = press("ArrowRight");
    await flush();
    assert.equal(right.defaultPrevented, true);
    assert.equal(right.propagationStopped, true);
    assert.equal(app.tab, "monsters");
    assert.equal(globalThis.document.activeElement, byTab.monsters);
    assert.deepEqual(tabs.map(tab => tab.getAttribute("tabindex")), ["-1", "0", "-1", "-1", "-1"]);

    // With the management tabs closed, End and wrapping stay on the browsing tabs
    press("End");
    await flush();
    assert.equal(app.tab, "compendium");
    press("ArrowRight");
    await flush();
    assert.equal(app.tab, "spells", "ArrowRight wraps to the first tab");
    press("ArrowLeft");
    await flush();
    assert.equal(app.tab, "compendium", "ArrowLeft wraps to the last browsing tab");
    press("Home");
    await flush();
    assert.equal(app.tab, "spells");
    assert.equal(globalThis.document.activeElement, byTab.spells);

    // Open management tabs join the cycle; the hidden World Refresh tab is skipped for a player
    const moreButton = findAll(root, n => hasClass(n, "np-more-btn"))[0];
    moreButton.onclick();
    press("End");
    await flush();
    assert.equal(app.tab, "snapshots");
    press("ArrowRight");
    await flush();
    assert.equal(app.tab, "spells", "ArrowRight wraps to the first tab");
    assert.equal(moreButton.getAttribute("aria-expanded"), "true", "arrowing onto a browsing tab keeps management open");
    press("ArrowLeft");
    await flush();
    assert.equal(app.tab, "snapshots", "ArrowLeft wraps to the last shown tab");

    // Escape closes the management tabs, returns to the last browsing tab, and focuses More
    const escape = press("Escape");
    await flush();
    assert.equal(escape.defaultPrevented, true);
    assert.equal(escape.propagationStopped, true);
    assert.equal(app.tab, "spells");
    assert.equal(moreButton.getAttribute("aria-expanded"), "false");
    assert.equal(globalThis.document.activeElement, moreButton);
    byTab.spells.focus();

    for (const init of [{ key: "ArrowRight", altKey: true }, { key: "ArrowDown" }, { key: "Enter" }, { key: "Escape" }]) {
      const event = press(init.key, init);
      await flush();
      assert.equal(event.defaultPrevented, false, `${init.key} passes through`);
    }
    assert.equal(app.tab, "spells");
  } finally {
    restore();
  }
});
