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

  get firstElementChild() {
    return this.children.find(c => c instanceof StubDomElement) ?? null;
  }

  /**
   * @param {...(StubDomElement | string | null | undefined)} nodes
   */
  append(...nodes) {
    for (const node of nodes) {
      if (node !== null && node !== undefined) {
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
    return this.attributes.get(name) ?? null;
  }

  click() {
    this.clicked = true;
  }

  focus() {
    this.focusCount += 1;
  }

  remove() {}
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
