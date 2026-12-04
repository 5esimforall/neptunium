import test from "node:test";
import assert from "node:assert/strict";

import {
  DIRECTORY_ENTRY_POINTS,
  NEPTUNIUM_SIDEBAR_ACTION_ID,
  NEPTUNIUM_SIDEBAR_ICON,
  NEPTUNIUM_SIDEBAR_MARKER,
  registerSidebarLayoutAction,
  resolveDirectoryTarget,
  syncDirectoryOpenButton,
  syncSidebarLauncherButton,
} from "../module/scripts/runtime/sidebar-button.mjs";

function parseSimpleSelector(part) {
  let remaining = part.trim();
  let tag = null;
  let id = null;
  const classes = [];
  const attrs = [];

  const tagMatch = /^[a-zA-Z][a-zA-Z0-9_-]*/.exec(remaining);
  if (tagMatch) {
    tag = tagMatch[0].toLowerCase();
    remaining = remaining.slice(tagMatch[0].length);
  }

  while (remaining.length > 0) {
    if (remaining.startsWith("#")) {
      const m = /^#([a-zA-Z0-9_-]+)/.exec(remaining);
      if (!m) throw new Error(`Unsupported selector part: ${part}`);
      id = m[1];
      remaining = remaining.slice(m[0].length);
    } else if (remaining.startsWith(".")) {
      const m = /^\.([a-zA-Z0-9_-]+)/.exec(remaining);
      if (!m) throw new Error(`Unsupported selector part: ${part}`);
      classes.push(m[1]);
      remaining = remaining.slice(m[0].length);
    } else if (remaining.startsWith("[")) {
      const m = /^\[([a-zA-Z0-9_-]+)(?:="([^"]*)")?\]/.exec(remaining);
      if (!m) throw new Error(`Unsupported attribute selector: ${part}`);
      attrs.push({ name: m[1], value: m[2] });
      remaining = remaining.slice(m[0].length);
    } else {
      throw new Error(`Unsupported selector token in: ${part}`);
    }
  }

  return { tag, id, classes, attrs };
}

class StubElement {
  constructor(tagName, ownerDocument) {
    this.tagName = tagName.toUpperCase();
    this.ownerDocument = ownerDocument;
    this.parentElement = null;
    this.children = [];
    this.attributes = new Map();
    this.listeners = new Map();
  }

  get id() {
    return this.getAttribute("id") ?? "";
  }

  set id(val) {
    this.setAttribute("id", val);
  }

  get className() {
    return this.getAttribute("class") ?? "";
  }

  set className(val) {
    this.setAttribute("class", val);
  }

  get type() {
    return this.getAttribute("type") ?? "";
  }

  set type(val) {
    this.setAttribute("type", val);
  }

  get nextSibling() {
    if (!this.parentElement) return null;
    const idx = this.parentElement.children.indexOf(this);
    return idx >= 0 && idx + 1 < this.parentElement.children.length
      ? this.parentElement.children[idx + 1]
      : null;
  }

  get nextElementSibling() {
    return this.nextSibling;
  }

  get firstElementChild() {
    return this.children.length ? this.children[0] : null;
  }

  get lastElementChild() {
    return this.children.length ? this.children[this.children.length - 1] : null;
  }

  setAttribute(name, value) {
    this.attributes.set(name, String(value));
  }

  getAttribute(name) {
    return this.attributes.has(name) ? this.attributes.get(name) : null;
  }

  hasAttribute(name) {
    return this.attributes.has(name);
  }

  removeAttribute(name) {
    this.attributes.delete(name);
  }

  insertBefore(node, refNode) {
    if (node.parentElement) {
      const prevIdx = node.parentElement.children.indexOf(node);
      if (prevIdx !== -1) node.parentElement.children.splice(prevIdx, 1);
    }
    node.parentElement = this;
    if (!refNode) {
      this.children.push(node);
      return node;
    }
    const idx = this.children.indexOf(refNode);
    if (idx === -1) {
      this.children.push(node);
    } else {
      this.children.splice(idx, 0, node);
    }
    return node;
  }

  append(...nodes) {
    for (const node of nodes) {
      this.insertBefore(node, null);
    }
  }

  remove() {
    if (!this.parentElement) return;
    const idx = this.parentElement.children.indexOf(this);
    if (idx !== -1) this.parentElement.children.splice(idx, 1);
    this.parentElement = null;
  }

  addEventListener(type, fn) {
    const list = this.listeners.get(type) ?? [];
    list.push(fn);
    this.listeners.set(type, list);
  }

  click() {
    for (const fn of this.listeners.get("click") ?? []) {
      fn({ type: "click", target: this, currentTarget: this });
    }
  }

  matchesSimple(parsed) {
    if (parsed.tag && this.tagName.toLowerCase() !== parsed.tag) return false;
    if (parsed.id && this.id !== parsed.id) return false;
    if (parsed.classes.length > 0) {
      const clsSet = new Set(this.className.split(/\s+/).filter(Boolean));
      for (const c of parsed.classes) {
        if (!clsSet.has(c)) return false;
      }
    }
    for (const { name, value } of parsed.attrs) {
      if (!this.hasAttribute(name)) return false;
      if (value !== undefined && this.getAttribute(name) !== value) return false;
    }
    return true;
  }

  matchesChain(parts) {
    if (!this.matchesSimple(parts[parts.length - 1])) return false;
    let cursor = this.parentElement;
    for (let i = parts.length - 2; i >= 0; i--) {
      while (cursor && !cursor.matchesSimple(parts[i])) {
        cursor = cursor.parentElement;
      }
      if (!cursor) return false;
      cursor = cursor.parentElement;
    }
    return true;
  }

  querySelector(selector) {
    const parts = selector.trim().split(/\s+/).map(parseSimpleSelector);
    const visit = node => {
      for (const child of node.children) {
        if (child.matchesChain(parts)) return child;
        const nested = visit(child);
        if (nested) return nested;
      }
      return null;
    };
    return visit(this);
  }

  closest(selector) {
    const parts = selector.trim().split(/\s+/).map(parseSimpleSelector);
    let cursor = this;
    while (cursor) {
      if (cursor.matchesChain(parts)) return cursor;
      cursor = cursor.parentElement;
    }
    return null;
  }
}

function createDocumentStub() {
  return {
    createElement(tag) {
      return new StubElement(tag, this);
    },
  };
}

function makeTabItem(doc, tabId) {
  const li = doc.createElement("li");
  const btn = doc.createElement("button");
  btn.type = "button";
  btn.className = `ui-control plain icon fa-solid fa-${tabId}`;
  btn.setAttribute("data-action", "tab");
  btn.setAttribute("data-tab", tabId);
  btn.setAttribute("data-group", "primary");
  li.append(btn);
  return li;
}

function makeToggleItem(doc) {
  const li = doc.createElement("li");
  const btn = doc.createElement("button");
  btn.type = "button";
  btn.setAttribute("data-action", "toggleState");
  li.append(btn);
  return li;
}

function createSidebarFixture(tabs = ["chat", "actors", "items", "slowinsert", "settings"], { includeToggle = true } = {}) {
  const doc = createDocumentStub();
  const sidebar = doc.createElement("aside");
  sidebar.id = "sidebar";

  const nav = doc.createElement("nav");
  nav.id = "sidebar-tabs";
  const menu = doc.createElement("menu");
  for (const tabId of tabs) {
    menu.append(makeTabItem(doc, tabId));
  }
  if (includeToggle) {
    menu.append(makeToggleItem(doc));
  }
  nav.append(menu);

  const content = doc.createElement("div");
  content.id = "sidebar-content";
  sidebar.append(nav, content);

  return { doc, sidebar, nav, menu, content };
}

function menuOrder(menu) {
  return menu.children.map(li => {
    if (li.getAttribute("data-neptunium-sidebar") === NEPTUNIUM_SIDEBAR_MARKER) return "neptunium";
    if (li.getAttribute("data-sidebar-layout") === "group") return `group:${li.getAttribute("data-group-id")}`;
    const actionBtn = li.querySelector("button[data-sidebar-layout-action]");
    if (actionBtn) return `action:${actionBtn.getAttribute("data-sidebar-layout-action")}`;
    const tabBtn = li.querySelector("button[data-tab]");
    if (tabBtn) return tabBtn.getAttribute("data-tab");
    if (li.querySelector('button[data-action="toggleState"]')) return "toggleState";
    return "unknown";
  });
}

test("places launcher directly below slowinsert with safe non-tab attributes", () => {
  const { sidebar, menu } = createSidebarFixture(["chat", "actors", "items", "slowinsert", "settings"]);
  let openCalls = 0;

  const btn = syncSidebarLauncherButton(sidebar, {
    canBrowse: () => true,
    getLabel: () => "Neptunium — 5etools 资料浏览器",
    onOpen: () => {
      openCalls += 1;
    },
  });

  assert.ok(btn);
  assert.deepEqual(menuOrder(menu), ["chat", "actors", "items", "slowinsert", "neptunium", "settings", "toggleState"]);

  const li = btn.parentElement;
  assert.equal(li.getAttribute("data-neptunium-sidebar"), NEPTUNIUM_SIDEBAR_MARKER);
  assert.equal(btn.type, "button");
  assert.equal(btn.className, `ui-control plain icon ${NEPTUNIUM_SIDEBAR_ICON} neptunium-sidebar-btn`);
  assert.equal(btn.getAttribute("data-neptunium-action"), "open");
  assert.equal(btn.getAttribute("aria-label"), "Neptunium — 5etools 资料浏览器");
  assert.equal(btn.getAttribute("data-tooltip"), "");

  assert.equal(btn.hasAttribute("data-action"), false);
  assert.equal(btn.hasAttribute("data-tab"), false);
  assert.equal(btn.hasAttribute("data-group"), false);
  assert.equal(btn.hasAttribute("role"), false);

  btn.click();
  assert.equal(openCalls, 1);
});

test("is idempotent across repeated sync calls and updates aria-label", () => {
  const { sidebar, menu } = createSidebarFixture();
  let label = "Initial Label";

  const first = syncSidebarLauncherButton(sidebar, {
    canBrowse: () => true,
    getLabel: () => label,
    onOpen: () => {},
  });
  const firstLi = first.parentElement;

  label = "Updated Label";
  const second = syncSidebarLauncherButton(sidebar, {
    canBrowse: () => true,
    getLabel: () => label,
    onOpen: () => {},
  });

  assert.equal(second, first);
  assert.equal(second.parentElement, firstLi);
  assert.equal(second.getAttribute("aria-label"), "Updated Label");
  assert.deepEqual(menuOrder(menu), ["chat", "actors", "items", "slowinsert", "neptunium", "settings", "toggleState"]);
});

test("routes both async rejection and sync throw from click handler to onError", async () => {
  const { sidebar } = createSidebarFixture();
  const errors = [];
  let mode = "async";

  const btn = syncSidebarLauncherButton(sidebar, {
    canBrowse: () => true,
    getLabel: () => "Neptunium",
    onOpen: () => {
      if (mode === "async") return Promise.reject(new Error("async boom"));
      throw new Error("sync boom");
    },
    onError: err => errors.push(err.message),
  });

  btn.click();
  await Promise.resolve();
  mode = "sync";
  btn.click();

  assert.deepEqual(errors, ["async boom", "sync boom"]);
});

test("falls back before settings, then before toggleState, then appends when anchors are absent", () => {
  const noSlowInsert = createSidebarFixture(["chat", "settings"]);
  syncSidebarLauncherButton(noSlowInsert.sidebar, {
    canBrowse: () => true,
    getLabel: () => "Neptunium",
    onOpen: () => {},
  });
  assert.deepEqual(menuOrder(noSlowInsert.menu), ["chat", "neptunium", "settings", "toggleState"]);

  const toggleOnly = createSidebarFixture(["chat"]);
  syncSidebarLauncherButton(toggleOnly.sidebar, {
    canBrowse: () => true,
    getLabel: () => "Neptunium",
    onOpen: () => {},
  });
  assert.deepEqual(menuOrder(toggleOnly.menu), ["chat", "neptunium", "toggleState"]);

  const bareMenu = createSidebarFixture(["chat"], { includeToggle: false });
  syncSidebarLauncherButton(bareMenu.sidebar, {
    canBrowse: () => true,
    getLabel: () => "Neptunium",
    onOpen: () => {},
  });
  assert.deepEqual(menuOrder(bareMenu.menu), ["chat", "neptunium"]);
});

test("re-anchors after sidebar-layout reorder and ignores hidden menu", () => {
  const { doc, sidebar, nav, menu } = createSidebarFixture(["chat", "slowinsert", "settings"]);
  syncSidebarLauncherButton(sidebar, {
    canBrowse: () => true,
    getLabel: () => "Neptunium",
    onOpen: () => {},
  });

  // Simulate sidebar-layout moving settings ahead of our injected li and adding hidden menu.
  const settingsLi = menu.querySelector('button[data-tab="settings"]').parentElement;
  const slowLi = menu.querySelector('button[data-tab="slowinsert"]').parentElement;
  menu.insertBefore(settingsLi, slowLi.nextSibling);

  const hiddenMenu = doc.createElement("menu");
  hiddenMenu.className = "sidebar-layout-hidden";
  hiddenMenu.setAttribute("data-sidebar-layout", "hidden");
  hiddenMenu.setAttribute("hidden", "");
  nav.append(hiddenMenu);

  syncSidebarLauncherButton(sidebar, {
    canBrowse: () => true,
    getLabel: () => "Neptunium",
    onOpen: () => {},
  });

  assert.deepEqual(menuOrder(menu), ["chat", "slowinsert", "neptunium", "settings", "toggleState"]);
  assert.equal(hiddenMenu.children.length, 0);
});

test("anchors directly after group containing slowinsert and falls back when slowinsert is hidden", () => {
  const { doc, sidebar, nav, menu, content } = createSidebarFixture(["chat", "settings"]);

  // Group g1 in menu with slowinsert in substrip
  const groupLi = doc.createElement("li");
  groupLi.setAttribute("data-sidebar-layout", "group");
  groupLi.setAttribute("data-group-id", "g1");
  const settingsLi = menu.querySelector('button[data-tab="settings"]').parentElement;
  menu.insertBefore(groupLi, settingsLi);

  const substrip = doc.createElement("menu");
  substrip.className = "tabs sidebar-layout-substrip";
  substrip.setAttribute("data-group-id", "g1");
  substrip.append(makeTabItem(doc, "slowinsert"));
  content.append(substrip);

  syncSidebarLauncherButton(sidebar, {
    canBrowse: () => true,
    getLabel: () => "Neptunium",
    onOpen: () => {},
  });
  assert.deepEqual(menuOrder(menu), ["chat", "group:g1", "neptunium", "settings", "toggleState"]);

  // Move slowinsert to hidden menu and remove group -> should fall back before settings.
  substrip.remove();
  groupLi.remove();
  const hiddenMenu = doc.createElement("menu");
  hiddenMenu.className = "sidebar-layout-hidden";
  hiddenMenu.setAttribute("data-sidebar-layout", "hidden");
  hiddenMenu.setAttribute("hidden", "");
  hiddenMenu.append(makeTabItem(doc, "slowinsert"));
  nav.append(hiddenMenu);

  syncSidebarLauncherButton(sidebar, {
    canBrowse: () => true,
    getLabel: () => "Neptunium",
    onOpen: () => {},
  });
  assert.deepEqual(menuOrder(menu), ["chat", "neptunium", "settings", "toggleState"]);
});

test("deduplicates when sidebar-layout places neptunium.open and restores when removed", () => {
  const { doc, sidebar, menu } = createSidebarFixture(["chat", "slowinsert", "settings"]);

  const initialBtn = syncSidebarLauncherButton(sidebar, {
    canBrowse: () => true,
    getLabel: () => "Neptunium",
    onOpen: () => {},
  });
  assert.ok(initialBtn);

  const managedLi = doc.createElement("li");
  managedLi.setAttribute("data-sidebar-layout", "action");
  const managedBtn = doc.createElement("button");
  managedBtn.type = "button";
  managedBtn.setAttribute("data-sidebar-layout-action", NEPTUNIUM_SIDEBAR_ACTION_ID);
  managedLi.append(managedBtn);
  menu.insertBefore(managedLi, menu.firstElementChild);

  const suppressed = syncSidebarLauncherButton(sidebar, {
    canBrowse: () => true,
    getLabel: () => "Neptunium",
    onOpen: () => {},
  });
  assert.equal(suppressed, null);
  assert.equal(menu.querySelector(`li[data-neptunium-sidebar="${NEPTUNIUM_SIDEBAR_MARKER}"]`), null);
  assert.deepEqual(menuOrder(menu), ["action:neptunium.open", "chat", "slowinsert", "settings", "toggleState"]);

  managedLi.remove();
  const restored = syncSidebarLauncherButton(sidebar, {
    canBrowse: () => true,
    getLabel: () => "Neptunium",
    onOpen: () => {},
  });
  assert.ok(restored);
  assert.deepEqual(menuOrder(menu), ["chat", "slowinsert", "neptunium", "settings", "toggleState"]);
});

test("removes launcher button when canBrowse becomes false", () => {
  const { sidebar, menu } = createSidebarFixture(["chat", "slowinsert", "settings"]);
  let allowed = false;

  assert.equal(syncSidebarLauncherButton(sidebar, {
    canBrowse: () => allowed,
    getLabel: () => "Neptunium",
    onOpen: () => {},
  }), null);
  assert.deepEqual(menuOrder(menu), ["chat", "slowinsert", "settings", "toggleState"]);

  allowed = true;
  assert.ok(syncSidebarLauncherButton(sidebar, {
    canBrowse: () => allowed,
    getLabel: () => "Neptunium",
    onOpen: () => {},
  }));
  assert.deepEqual(menuOrder(menu), ["chat", "slowinsert", "neptunium", "settings", "toggleState"]);

  allowed = false;
  assert.equal(syncSidebarLauncherButton(sidebar, {
    canBrowse: () => allowed,
    getLabel: () => "Neptunium",
    onOpen: () => {},
  }), null);
  assert.deepEqual(menuOrder(menu), ["chat", "slowinsert", "settings", "toggleState"]);
});

test("registerSidebarLayoutAction registers when sidebar-layout is active and skips otherwise", async () => {
  const prevGame = globalThis.game;
  try {
    delete globalThis.game;
    assert.equal(registerSidebarLayoutAction({
      canBrowse: () => true,
      getLabel: () => "Neptunium",
      onOpen: () => {},
    }), false);

    let registered = null;
    const modules = new Map();
    modules.set("sidebar-layout", {
      active: false,
      api: {
        registerAction: cfg => {
          registered = cfg;
          return true;
        },
      },
    });
    globalThis.game = { modules };

    assert.equal(registerSidebarLayoutAction({
      canBrowse: () => true,
      getLabel: () => "Neptunium",
      onOpen: () => {},
    }), false);
    assert.equal(registered, null);

    modules.get("sidebar-layout").active = true;
    let opened = 0;
    const errors = [];
    const ok = registerSidebarLayoutAction({
      canBrowse: () => true,
      getLabel: () => "Neptunium — 5etools 资料浏览器",
      onOpen: () => {
        opened += 1;
        return Promise.reject(new Error("action fail"));
      },
      onError: err => errors.push(err.message),
    });

    assert.equal(ok, true);
    assert.equal(registered.id, NEPTUNIUM_SIDEBAR_ACTION_ID);
    assert.equal(registered.label, "Neptunium — 5etools 资料浏览器");
    assert.equal(registered.icon, NEPTUNIUM_SIDEBAR_ICON);
    assert.equal(registered.visible(), true);
    registered.onClick();
    await Promise.resolve();
    assert.equal(opened, 1);
    assert.deepEqual(errors, ["action fail"]);
  } finally {
    globalThis.game = prevGame;
  }
});

/** @param {"Item" | "Actor" | "JournalEntry" | "RollTable"} documentName */
function entryPointFor(documentName) {
  const entryPoint = DIRECTORY_ENTRY_POINTS.find(point => point.documentName === documentName);
  assert.ok(entryPoint, `${documentName} has an entry point`);
  return entryPoint;
}

function createDirectoryFixture({ withActions = true } = {}) {
  const doc = createDocumentStub();
  const root = doc.createElement("section");
  const header = doc.createElement("header");
  header.className = "directory-header";
  root.append(header);
  let actions = null;
  if (withActions) {
    actions = doc.createElement("div");
    actions.className = "header-actions action-buttons";
    header.append(actions);
  }
  return { root, header, actions };
}

test("directory entry points cover every browsable target by the document class it imports as", () => {
  assert.deepEqual(DIRECTORY_ENTRY_POINTS.map(point => [point.hook, point.documentName]), [
    ["renderItemDirectory", "Item"],
    ["renderActorDirectory", "Actor"],
    ["renderJournalDirectory", "JournalEntry"],
    ["renderRollTableDirectory", "RollTable"],
  ]);
  assert.deepEqual(entryPointFor("Item").targets, [
    "spells", "item", "class", "subclass", "classFeature", "subclassFeature", "feat", "optionalfeature", "race", "background",
  ]);
  assert.deepEqual(entryPointFor("Actor").targets, ["monsters"]);
  assert.deepEqual(entryPointFor("JournalEntry").targets, ["action", "condition"]);
  assert.deepEqual(entryPointFor("RollTable").targets, ["table"]);
  assert.deepEqual(
    DIRECTORY_ENTRY_POINTS.map(point => point.labelKey),
    ["Item", "Actor", "JournalEntry", "RollTable"].map(name => `NEPTUNIUM.Browser.Directory.${name}`),
  );
});

test("a directory button keeps the browser's current target when it belongs to the directory, otherwise opens the first", () => {
  const items = entryPointFor("Item");
  assert.equal(resolveDirectoryTarget(items, "class"), "class", "browsing classes stays on classes");
  assert.equal(resolveDirectoryTarget(items, "spells"), "spells");
  assert.equal(resolveDirectoryTarget(items, "monsters"), "spells", "a target of another directory falls back");
  assert.equal(resolveDirectoryTarget(items, "table"), "spells");
  assert.equal(resolveDirectoryTarget(items, "snapshots"), "spells");
  assert.equal(resolveDirectoryTarget(items, null), "spells", "a browser never opened starts on the first target");

  const journal = entryPointFor("JournalEntry");
  assert.equal(resolveDirectoryTarget(journal, "condition"), "condition");
  assert.equal(resolveDirectoryTarget(journal, "item"), "action");
  assert.equal(resolveDirectoryTarget(journal, "worldRefresh"), "action");
  assert.equal(resolveDirectoryTarget(entryPointFor("RollTable"), "action"), "table");
  assert.equal(resolveDirectoryTarget(entryPointFor("Actor"), undefined), "monsters");
});

test("syncDirectoryOpenButton adds one labelled button per directory header and opens its entry point", () => {
  const { root, actions } = createDirectoryFixture();
  const journal = entryPointFor("JournalEntry");
  /** @type {unknown[]} */
  const opened = [];
  let label = "Neptunium 动作与状态";
  const options = {
    canBrowse: () => true,
    getLabel: point => (point === journal ? label : "wrong"),
    onOpen: point => {
      opened.push(point);
    },
  };

  const button = syncDirectoryOpenButton(root, journal, options);
  assert.ok(button);
  assert.equal(button.parentElement, actions);
  assert.equal(button.type, "button");
  assert.equal(button.className, "neptunium-open-btn");
  assert.equal(button.getAttribute("data-neptunium-directory"), "JournalEntry");
  const [icon, caption] = button.children;
  assert.equal(icon.className, "fa-solid fa-book-open");
  assert.equal(icon.getAttribute("aria-hidden"), "true");
  assert.equal(caption.textContent, "Neptunium 动作与状态");

  // A directory re-render reuses the button and refreshes its label
  label = "Neptunium Actions & Conditions";
  assert.equal(syncDirectoryOpenButton(root, journal, options), button);
  assert.equal(actions.children.length, 1);
  assert.equal(caption.textContent, "Neptunium Actions & Conditions");

  button.click();
  assert.deepEqual(opened, [journal]);
});

test("syncDirectoryOpenButton removes the button for users who cannot browse and reports open failures", async () => {
  const { root, actions } = createDirectoryFixture();
  const items = entryPointFor("Item");
  let allowed = true;
  /** @type {unknown[]} */
  const errors = [];
  const options = {
    canBrowse: () => allowed,
    getLabel: () => "Neptunium 法术与物品",
    onOpen: () => Promise.reject(new Error("forbidden")),
    onError: err => {
      errors.push(err);
    },
  };
  const button = syncDirectoryOpenButton(root, items, options);
  button.click();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(errors.length, 1);
  assert.match(String(errors[0]), /forbidden/);

  allowed = false;
  assert.equal(syncDirectoryOpenButton(root, items, options), null);
  assert.equal(actions.children.length, 0);

  // Headers without an actions container fall back to the header itself; no header means no button
  const { root: bareRoot, header } = createDirectoryFixture({ withActions: false });
  allowed = true;
  const fallback = syncDirectoryOpenButton(bareRoot, items, options);
  assert.equal(fallback?.parentElement, header);
  const emptyRoot = createDocumentStub().createElement("section");
  assert.equal(syncDirectoryOpenButton(emptyRoot, items, options), null);
  assert.equal(syncDirectoryOpenButton(null, items, options), null);
});
