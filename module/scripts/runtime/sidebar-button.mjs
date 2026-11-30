// @ts-check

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
