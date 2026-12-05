// @ts-check

/**
 * Lightweight DOM element stub covering all controls, scroll tracking, and dataset hooks
 * used across Neptunium browser UI and panel tests.
 */
export class StubDomElement {
  /**
   * @param {string} tagName
   */
  constructor(tagName) {
    this.tagName = tagName.toUpperCase();
    /** @type {Array<StubDomElement | string>} */
    this.children = [];
    /** @type {Map<string, string>} */
    this.attributes = new Map();
    /** @type {Record<string, string>} */
    this.dataset = {};
    this.className = "";
    this.id = "";
    this.type = "";
    this.value = "";
    this.placeholder = "";
    this.src = "";
    this.alt = "";
    this.title = "";
    this.href = "";
    this.download = "";
    this.innerHTML = "";
    this._hidden = false;
    this.disabled = false;
    this.checked = false;
    this.open = false;
    /** @type {unknown} */
    this.files = null;
    this.scrollTop = 0;
    /** Layout heights stay 0 (no layout) unless a test sets them to simulate a visible scrolling container. */
    this.clientHeight = 0;
    this._scrollHeight = 0;
    /** When positive, `scrollHeight` follows the child count as rows of this height. */
    this.layoutRowHeight = 0;
    this.replaceChildrenCount = 0;
    /** @type {Array<unknown>} */
    this.scrollIntoViewCalls = [];
    this.clicked = false;
    this.focusCount = 0;
    this._textContent = "";
    /** @type {((event?: unknown) => unknown) | null} */
    this.onclick = null;
    /** @type {((event?: unknown) => unknown) | null} */
    this.onchange = null;
    /** @type {((event?: unknown) => unknown) | null} */
    this.oninput = null;
    /** @type {((event?: unknown) => unknown) | null} */
    this.ontoggle = null;
    /** @type {((event?: unknown) => unknown) | null} */
    this.onkeydown = null;
    /** @type {Map<string, Array<(event?: unknown) => unknown>>} */
    this.listeners = new Map();
    /** @type {StubDomElement | null} */
    this.parent = null;
  }

  get hidden() {
    return this._hidden;
  }

  set hidden(val) {
    const next = Boolean(val);
    if (!this._hidden && next) {
      /** @param {unknown} node */
      const clearDescendantScroll = node => {
        if (!(node instanceof StubDomElement)) return;
        node.scrollTop = 0;
        for (const child of node.children) clearDescendantScroll(child);
      };
      clearDescendantScroll(this);
    }
    this._hidden = next;
  }

  get textContent() {
    if (this._textContent) return this._textContent;
    return this.children.map(c => (typeof c === "string" ? c : c.textContent)).join("");
  }

  set textContent(val) {
    this._textContent = val === null || val === undefined ? "" : String(val);
    this.children = [];
  }

  get scrollHeight() {
    return this.layoutRowHeight > 0 ? this.children.length * this.layoutRowHeight : this._scrollHeight;
  }

  set scrollHeight(val) {
    this._scrollHeight = val;
  }

  get firstElementChild() {
    return this.children.find(c => c instanceof StubDomElement) ?? null;
  }

  /**
   * @param {...(StubDomElement | string | null | undefined)} nodes
   */
  append(...nodes) {
    for (const node of nodes) {
      if (node !== null && node !== undefined) {
        if (node instanceof StubDomElement) node.parent = this;
        this.children.push(node);
      }
    }
  }

  /**
   * @param {...(StubDomElement | string | null | undefined)} nodes
   */
  replaceChildren(...nodes) {
    this.replaceChildrenCount += 1;
    this.scrollTop = 0;
    this.children = [];
    this._textContent = "";
    this.append(...nodes);
  }

  /**
   * @param {unknown} [opts]
   */
  scrollIntoView(opts) {
    this.scrollIntoViewCalls.push(opts ?? null);
  }

  /**
   * @param {string} name
   * @param {unknown} value
   */
  setAttribute(name, value) {
    const str = String(value);
    this.attributes.set(name, str);
    if (name === "value") this.value = str;
    if (name === "title") this.title = str;
  }

  /**
   * @param {string} name
   * @returns {string | null}
   */
  getAttribute(name) {
    if (name === "title") return this.title || null;
    if (name === "id") return this.id || null;
    return this.attributes.get(name) ?? null;
  }

  /**
   * @param {string} name
   */
  removeAttribute(name) {
    this.attributes.delete(name);
  }

  /**
   * @param {string} type
   * @param {(event?: unknown) => unknown} listener
   */
  addEventListener(type, listener) {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
  }

  /**
   * @param {string} type
   * @param {(event?: unknown) => unknown} listener
   */
  removeEventListener(type, listener) {
    this.listeners.set(type, (this.listeners.get(type) ?? []).filter(fn => fn !== listener));
  }

  click() {
    this.clicked = true;
  }

  focus() {
    this.focusCount += 1;
    if (globalThis.document) /** @type {any} */ (globalThis.document).activeElement = this;
  }

  remove() {}
}

/**
 * Dispatch a stub event to `target`: the `on<type>` property and registered listeners run on the target, then
 * on each ancestor while the event bubbles. Returns the event so callers can inspect `defaultPrevented` and
 * `propagationStopped`.
 * @param {StubDomElement} target
 * @param {string} type
 * @param {Record<string, unknown>} [init]
 * @returns {{ type: string, target: StubDomElement, defaultPrevented: boolean, propagationStopped: boolean } & Record<string, unknown>}
 */
export function dispatchStubEvent(target, type, init = {}) {
  const event = {
    ...init,
    type,
    target,
    defaultPrevented: false,
    propagationStopped: false,
    preventDefault() { event.defaultPrevented = true; },
    stopPropagation() { event.propagationStopped = true; },
  };
  for (let node = /** @type {StubDomElement | null} */ (target); node && !event.propagationStopped; node = node.parent) {
    const handler = /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (node))[`on${type}`];
    if (typeof handler === "function") handler.call(node, event);
    for (const listener of node.listeners.get(type) ?? []) listener.call(node, event);
  }
  return event;
}

/**
 * Depth-first search for stub DOM elements matching `predicate`.
 * @param {unknown} root
 * @param {(node: StubDomElement) => boolean} predicate
 * @returns {StubDomElement[]}
 */
export function findAll(root, predicate) {
  /** @type {StubDomElement[]} */
  const matches = [];
  /** @param {unknown} node */
  const walk = node => {
    if (!(node instanceof StubDomElement)) return;
    if (predicate(node)) matches.push(node);
    for (const child of node.children) walk(child);
  };
  walk(root);
  return matches;
}

/**
 * Check whether a stub DOM element has whitespace-separated class `cls`.
 * @param {StubDomElement} node
 * @param {string} cls
 * @returns {boolean}
 */
export function hasClass(node, cls) {
  return node.className.split(/\s+/).includes(cls);
}

/**
 * Count the entity list rows rendered under `root`.
 * @param {unknown} root
 * @returns {number}
 */
export function countRenderedRows(root) {
  return findAll(root, n => hasClass(n, "np-row")).length;
}

/**
 * Lay out `scroller` as a visible 400px container of 20px rows, scroll it to its end, and dispatch `scroll`, so a
 * scroll feed watching it appends its next batch.
 * @param {StubDomElement} scroller
 */
export function scrollStubToEnd(scroller) {
  scroller.clientHeight = 400;
  scroller.layoutRowHeight = 20;
  scroller.scrollTop = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
  dispatchStubEvent(scroller, "scroll");
}

/**
 * Install `document`, `HTMLElement`, and `Hooks` globals for UI tests and return a cleanup callback.
 * @param {{
 *   onCreateElement?: (node: StubDomElement, tag: string) => void,
 *   hooks?: { on?: (...args: unknown[]) => unknown, off?: (...args: unknown[]) => unknown, callAll?: (...args: unknown[]) => unknown },
 * }} [options]
 * @returns {() => void}
 */
export function installDomStubs(options = {}) {
  const prevDoc = globalThis.document;
  const prevHtml = globalThis.HTMLElement;
  const prevHooks = globalThis.Hooks;
  const {
    onCreateElement = null,
    hooks = { on() { return 1; }, off() {}, callAll() { return true; } },
  } = options;

  globalThis.HTMLElement = /** @type {any} */ (StubDomElement);
  globalThis.document = /** @type {any} */ ({
    body: { appendChild() {} },
    activeElement: null,
    /** @param {string} tag */
    createElement(tag) {
      const node = new StubDomElement(tag);
      onCreateElement?.(node, tag);
      return node;
    },
  });
  globalThis.Hooks = /** @type {any} */ (hooks);

  return () => {
    globalThis.document = prevDoc;
    globalThis.HTMLElement = prevHtml;
    globalThis.Hooks = prevHooks;
  };
}
