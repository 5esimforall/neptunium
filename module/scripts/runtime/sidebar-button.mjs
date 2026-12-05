// @ts-check

import { DELIVERABLE_GENERIC_ENTITY_TYPES, getEntityDocumentName } from "../domain/entity-index.mjs";

/** @typedef {import('../../../types/fiveetools.d.ts').GenericEntityType} GenericEntityType */
/** @typedef {"Item" | "Actor" | "JournalEntry" | "RollTable"} DirectoryDocumentName */
/** @typedef {"spells" | "monsters" | GenericEntityType} DirectoryBrowserTarget */
/**
 * A Neptunium button in one Foundry sidebar directory. `targets` lists, in browser order, the browser tabs
 * and categories whose entries import as the directory's documents.
 * @typedef {{
 *   hook: "renderItemDirectory" | "renderActorDirectory" | "renderJournalDirectory" | "renderRollTableDirectory",
 *   documentName: DirectoryDocumentName,
 *   labelKey: string,
 *   icon: string,
 *   targets: readonly DirectoryBrowserTarget[],
 * }} DirectoryEntryPoint
 */

export const NEPTUNIUM_SIDEBAR_ACTION_ID = "neptunium.open";
export const NEPTUNIUM_SIDEBAR_ICON = "fa-solid fa-book-sparkles";
export const NEPTUNIUM_SIDEBAR_MARKER = "launcher";

/**
 * Find the first direct child element matching `predicate`.
 * Avoids `:scope >` selector dependencies and skips nested hidden menus.
 * @param {Element | null | undefined} parent
 * @param {(child: Element) => boolean} predicate
 * @returns {Element | null}
 */
function findDirectChild(parent, predicate) {
  if (!parent) return null;
  for (const child of Array.from(parent.children)) {
    if (predicate(child)) return child;
  }
  return null;
}

/**
 * Invoke `onOpen` synchronously and forward both sync and async errors to `onError`.
 * @param {() => void | Promise<unknown>} onOpen
 * @param {(err: unknown) => void} [onError]
 */
function invokeOpen(onOpen, onError) {
  try {
    void Promise.resolve(onOpen()).catch(err => onError?.(err));
  } catch (err) {
    onError?.(err);
  }
}

/**
 * Resolve the anchor `<li>` inside `menu` for placing the Neptunium launcher button.
 * @param {Element} sidebarRoot
 * @param {Element} menu
 * @returns {{ mode: "after" | "before" | "append", target: Element | null }}
 */
function resolveSidebarAnchor(sidebarRoot, menu) {
  /**
   * @param {string} tabId
   * @returns {Element | null}
   */
  const findTabSlotInMenu = tabId => {
    const directLi = findDirectChild(
      menu,
      child => child.tagName.toLowerCase() === "li" && Boolean(child.querySelector(`button[data-tab="${tabId}"]`)),
    );
    if (directLi) return directLi;

    const groupedBtn = sidebarRoot.querySelector(
      `.sidebar-layout-substrip[data-group-id] button[data-tab="${tabId}"]`,
    );
    const substrip = groupedBtn?.closest?.(".sidebar-layout-substrip");
    const groupId = substrip?.getAttribute("data-group-id");
    if (!groupId) return null;

    return findDirectChild(
      menu,
      child =>
        child.tagName.toLowerCase() === "li"
        && child.getAttribute("data-sidebar-layout") === "group"
        && child.getAttribute("data-group-id") === groupId,
    );
  };

  const slowInsertSlot = findTabSlotInMenu("slowinsert");
  if (slowInsertSlot) return { mode: "after", target: slowInsertSlot };

  const settingsSlot = findTabSlotInMenu("settings");
  if (settingsSlot) return { mode: "before", target: settingsSlot };

  const toggleSlot = findDirectChild(
    menu,
    child => child.tagName.toLowerCase() === "li" && Boolean(child.querySelector('button[data-action="toggleState"]')),
  );
  if (toggleSlot) return { mode: "before", target: toggleSlot };

  return { mode: "append", target: null };
}

/**
 * Synchronize the top-level Neptunium launcher button in Foundry's right sidebar.
 * Places the button directly below `slowinsert` when present, falling back before `settings`
 * or `toggleState`, and defers cleanly when `sidebar-layout` already hosts `neptunium.open`.
 * @param {Element | null | undefined} sidebarRoot
 * @param {{
 *   canBrowse: () => boolean,
 *   getLabel: () => string,
 *   onOpen: () => void | Promise<unknown>,
 *   onError?: (err: unknown) => void,
 * }} options
 * @returns {HTMLButtonElement | null}
 */
export function syncSidebarLauncherButton(sidebarRoot, options) {
  if (!sidebarRoot) return null;

  const nav = sidebarRoot.id === "sidebar-tabs"
    ? sidebarRoot
    : (sidebarRoot.querySelector("nav#sidebar-tabs") ?? sidebarRoot.querySelector("#sidebar-tabs"));
  if (!nav) return null;

  const menu = findDirectChild(
    nav,
    child =>
      child.tagName.toLowerCase() === "menu"
      && child.getAttribute("data-sidebar-layout") !== "hidden"
      && !child.hasAttribute("hidden"),
  );
  if (!menu) return null;

  let existingLi = findDirectChild(
    menu,
    child =>
      child.tagName.toLowerCase() === "li"
      && child.getAttribute("data-neptunium-sidebar") === NEPTUNIUM_SIDEBAR_MARKER,
  ) ?? sidebarRoot.querySelector(`li[data-neptunium-sidebar="${NEPTUNIUM_SIDEBAR_MARKER}"]`);

  if (!options.canBrowse()) {
    existingLi?.remove();
    return null;
  }

  if (menu.querySelector(`button[data-sidebar-layout-action="${NEPTUNIUM_SIDEBAR_ACTION_ID}"]`)) {
    existingLi?.remove();
    return null;
  }

  const label = options.getLabel();
  /** @type {Element | null} */
  let li = existingLi;
  /** @type {HTMLButtonElement | null} */
  let button = li
    ? /** @type {HTMLButtonElement | null} */ (li.querySelector('button[data-neptunium-action="open"]'))
    : null;

  if (li && !button) {
    li.remove();
    li = null;
  }

  if (!li || !button) {
    const doc = menu.ownerDocument ?? document;
    li = doc.createElement("li");
    li.setAttribute("data-neptunium-sidebar", NEPTUNIUM_SIDEBAR_MARKER);

    button = doc.createElement("button");
    button.type = "button";
    button.className = `ui-control plain icon ${NEPTUNIUM_SIDEBAR_ICON} neptunium-sidebar-btn`;
    button.setAttribute("data-neptunium-action", "open");
    button.setAttribute("aria-label", label);
    button.setAttribute("data-tooltip", "");
    button.addEventListener("click", () => {
      invokeOpen(options.onOpen, options.onError);
    });
    li.append(button);
  } else if (button.getAttribute("aria-label") !== label) {
    button.setAttribute("aria-label", label);
  }

  const anchor = resolveSidebarAnchor(sidebarRoot, menu);
  if (anchor.mode === "after" && anchor.target) {
    if (li.parentElement !== menu || anchor.target.nextElementSibling !== li) {
      menu.insertBefore(li, anchor.target.nextSibling);
    }
  } else if (anchor.mode === "before" && anchor.target) {
    if (li.parentElement !== menu || li.nextElementSibling !== anchor.target) {
      menu.insertBefore(li, anchor.target);
    }
  } else if (li.parentElement !== menu || menu.lastElementChild !== li) {
    menu.append(li);
  }

  return button;
}

/**
 * Register Neptunium as an optional action in `sidebar-layout` when active.
 * @param {{
 *   canBrowse: () => boolean,
 *   getLabel: () => string,
 *   onOpen: () => void | Promise<unknown>,
 *   onError?: (err: unknown) => void,
 * }} options
 * @returns {boolean}
 */
export function registerSidebarLayoutAction(options) {
  if (typeof game === "undefined") return false;
  const sidebarLayout = game.modules?.get("sidebar-layout");
  const registerAction = sidebarLayout?.active ? sidebarLayout.api?.registerAction : undefined;
  if (typeof registerAction !== "function") return false;

  return Boolean(registerAction({
    id: NEPTUNIUM_SIDEBAR_ACTION_ID,
    label: options.getLabel(),
    icon: NEPTUNIUM_SIDEBAR_ICON,
    visible: options.canBrowse,
    onClick: () => {
      invokeOpen(options.onOpen, options.onError);
    },
  }));
}

/** Browser tabs and categories in header order; each one imports as a single Foundry document class. */
const DIRECTORY_BROWSER_TARGETS = /** @type {readonly DirectoryBrowserTarget[]} */ ([
  "spells",
  "monsters",
  ...DELIVERABLE_GENERIC_ENTITY_TYPES,
]);

/**
 * Foundry document class that entries of a browser tab or category import as.
 * @param {DirectoryBrowserTarget} target
 * @returns {DirectoryDocumentName}
 */
function documentNameOfTarget(target) {
  if (target === "spells") return "Item";
  if (target === "monsters") return "Actor";
  return getEntityDocumentName(target);
}

/**
 * @param {DirectoryEntryPoint["hook"]} hook
 * @param {DirectoryDocumentName} documentName
 * @param {string} icon
 * @returns {DirectoryEntryPoint}
 */
function defineDirectoryEntryPoint(hook, documentName, icon) {
  return Object.freeze({
    hook,
    documentName,
    labelKey: `NEPTUNIUM.Browser.Directory.${documentName}`,
    icon,
    targets: Object.freeze(DIRECTORY_BROWSER_TARGETS.filter(target => documentNameOfTarget(target) === documentName)),
  });
}

/**
 * Sidebar directory entry points: the Item directory leads to spells and the Item categories, the Actor
 * directory to monsters, the Journal directory to actions and conditions, and the Roll Table directory to tables.
 * @type {readonly DirectoryEntryPoint[]}
 */
export const DIRECTORY_ENTRY_POINTS = Object.freeze([
  defineDirectoryEntryPoint("renderItemDirectory", "Item", "fa-solid fa-book-sparkles"),
  defineDirectoryEntryPoint("renderActorDirectory", "Actor", "fa-solid fa-dragon"),
  defineDirectoryEntryPoint("renderJournalDirectory", "JournalEntry", "fa-solid fa-book-open"),
  defineDirectoryEntryPoint("renderRollTableDirectory", "RollTable", "fa-solid fa-table-list"),
]);

/**
 * Pick the browser target a directory button opens: the browser's current tab or category when its entries
 * import as the directory's documents, otherwise the directory's first target.
 * @param {DirectoryEntryPoint} entryPoint
 * @param {string | null | undefined} currentTarget
 * @returns {DirectoryBrowserTarget}
 */
export function resolveDirectoryTarget(entryPoint, currentTarget) {
  const current = entryPoint.targets.find(target => target === currentTarget);
  return current ?? entryPoint.targets[0];
}

/**
 * Add or update the Neptunium button in a Foundry sidebar directory header, or remove it when the user
 * cannot browse. Directory re-renders call this again; an existing button is reused.
 * @param {Element | null | undefined} directoryRoot
 * @param {DirectoryEntryPoint} entryPoint
 * @param {{
 *   canBrowse: () => boolean,
 *   getLabel: (entryPoint: DirectoryEntryPoint) => string,
 *   onOpen: (entryPoint: DirectoryEntryPoint) => void | Promise<unknown>,
 *   onError?: (err: unknown) => void,
 * }} options
 * @returns {HTMLButtonElement | null}
 */
export function syncDirectoryOpenButton(directoryRoot, entryPoint, options) {
  if (!directoryRoot) return null;
  const existing = /** @type {HTMLButtonElement | null} */ (directoryRoot.querySelector(".neptunium-open-btn"));
  if (!options.canBrowse()) {
    existing?.remove();
    return null;
  }
  const label = options.getLabel(entryPoint);
  if (existing) {
    const caption = existing.querySelector(".neptunium-open-btn-label");
    if (caption && caption.textContent !== label) caption.textContent = label;
    return existing;
  }

  const actionsContainer = directoryRoot.querySelector(".directory-header .header-actions")
    ?? directoryRoot.querySelector(".directory-header");
  if (!actionsContainer) return null;

  const doc = directoryRoot.ownerDocument ?? document;
  const button = doc.createElement("button");
  button.type = "button";
  button.className = "neptunium-open-btn";
  button.setAttribute("data-neptunium-directory", entryPoint.documentName);
  const icon = doc.createElement("i");
  icon.className = entryPoint.icon;
  icon.setAttribute("aria-hidden", "true");
  const caption = doc.createElement("span");
  caption.className = "neptunium-open-btn-label";
  caption.textContent = label;
  button.append(icon, caption);
  button.addEventListener("click", () => {
    invokeOpen(() => options.onOpen(entryPoint), options.onError);
  });
  actionsContainer.append(button);
  return button;
}
