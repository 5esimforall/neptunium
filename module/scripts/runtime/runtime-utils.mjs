// @ts-check

import { getEntityDocumentName } from "../domain/entity-index.mjs";
import { isChineseLocale } from "../domain/source-catalog.mjs";

/**
 * Select the CLDR plural category (`one`, `other`, …) for `count` in the Foundry UI language.
 * Foundry's `cn` code maps to `zh`; an unrecognized language tag falls back to English rules.
 * @param {string | null | undefined} lang
 * @param {number} count
 * @returns {Intl.LDMLPluralRule}
 */
export function selectPluralCategory(lang, count) {
  const locale = isChineseLocale(lang) ? "zh" : (lang || "en");
  try {
    return new Intl.PluralRules(locale).select(count);
  } catch {
    return new Intl.PluralRules("en").select(count);
  }
}

/**
 * Safely materialize values from a Foundry `Collection`, `Map`, `Array`, or iterable.
 * @template T
 * @param {unknown} collection
 * @returns {T[]}
 */
export function collectionValues(collection) {
  if (!collection) return [];
  if (Array.isArray(collection)) return collection;
  if (typeof collection === "object") {
    const obj = /** @type {{ values?: () => Iterable<T>, contents?: T[], [Symbol.iterator]?: () => Iterator<T> }} */ (
      collection
    );
    if (typeof obj.values === "function") return [...obj.values()];
    if (Array.isArray(obj.contents)) return obj.contents;
    if (typeof obj[Symbol.iterator] === "function") return [.../** @type {Iterable<T>} */ (collection)];
  }
  return [];
}

/**
 * Normalize a relative Foundry Data path (collapsing backslashes and trimming leading/trailing slashes).
 * @param {string} raw
 * @returns {string}
 */
export function normalizeRelDataPath(raw) {
  let cleaned = String(raw ?? "").replace(/\\/g, "/");
  try {
    cleaned = decodeURIComponent(cleaned);
  } catch {
    // preserve raw if percent sequence invalid
  }
  return cleaned.replace(/^\/+|\/+$/g, "").replace(/\/+/g, "/");
}

/**
 * Safely read a scrollable container's `scrollTop`, tolerating minimal test DOM stubs.
 * @param {HTMLElement | null | undefined} node
 * @returns {number}
 */
export function readScrollTop(node) {
  if (!node || typeof node.scrollTop !== "number") return 0;
  return Number.isFinite(node.scrollTop) && node.scrollTop > 0 ? node.scrollTop : 0;
}

/**
 * Safely write a scrollable container's `scrollTop`, tolerating minimal test DOM stubs.
 * @param {HTMLElement | null | undefined} node
 * @param {number} value
 */
export function writeScrollTop(node, value) {
  if (!node || typeof node.scrollTop !== "number") return;
  node.scrollTop = Number.isFinite(value) && value > 0 ? value : 0;
}

/**
 * Create the shared busy flag for browser actions. Only one action runs at a time across all tabs;
 * subscribers (such as each tab's import button) hear every change.
 * @returns {import('../../../types/foundry-dnd5e.d.ts').BrowserBusyState}
 */
export function createBusyState() {
  let active = false;
  /** @type {Set<(active: boolean) => void>} */
  const listeners = new Set();
  return {
    get active() {
      return active;
    },
    set(next) {
      const value = Boolean(next);
      if (value === active) return;
      active = value;
      for (const listener of [...listeners]) listener(active);
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/**
 * Bind the controls of one view to the shared busy flag. A bound control is disabled while any browser action
 * runs, wherever it started, or while its own `isEnabled` check fails. A view that rebuilds its controls calls
 * `reset()` before binding the new ones, so the binding never keeps detached controls; the busy subscription
 * lives as long as the view.
 * @param {import('../../../types/foundry-dnd5e.d.ts').BrowserBusyState} busy
 * @returns {import('../../../types/foundry-dnd5e.d.ts').BrowserBusyControls}
 */
export function createBusyControls(busy) {
  /** @type {Array<{ control: { disabled: boolean }, isEnabled: () => boolean }>} */
  let bound = [];
  const sync = () => {
    for (const { control, isEnabled } of bound) control.disabled = busy.active || !isEnabled();
  };
  busy.subscribe(sync);
  return {
    bind(control, isEnabled = () => true) {
      bound.push({ control, isEnabled });
      control.disabled = busy.active || !isEnabled();
      return control;
    },
    reset() {
      bound = [];
    },
    sync,
  };
}

/**
 * Locate an existing Neptunium-owned World document matching `(prop, key)`.
 * @param {(docName: "Item" | "Actor" | "RollTable" | "JournalEntry") => unknown} getWorldCollection
 * @param {import('../../../types/fiveetools.d.ts').EntityType} prop
 * @param {string} key
 * @param {string | null} [preferredSnapshotId]
 * @param {{ includeHidden?: boolean }} [options]
 * @returns {{ uuid: string, id: string, document: Record<string, unknown> } | null}
 */
export function findWorldNeptuniumDocument(
  getWorldCollection,
  prop,
  key,
  preferredSnapshotId = null,
  options = {},
) {
  if (typeof getWorldCollection !== "function" || !prop || !key) return null;
  const includeHidden = Boolean(options.includeHidden);
  const docType = getEntityDocumentName(prop);
  const docs = collectionValues(getWorldCollection(docType));
  /** @type {{ uuid: string, id: string, document: Record<string, unknown> } | null} */
  let fallback = null;

  for (const rawDoc of docs) {
    if (!rawDoc || typeof rawDoc !== "object") continue;
    const doc = /** @type {Record<string, unknown> & { id?: string, _id?: string, uuid?: string, visible?: boolean, flags?: { neptunium?: { prop?: string, key?: string, snapshotId?: string } } }} */ (
      rawDoc
    );
    if (!includeHidden && doc.visible === false) continue;
    const npFlags = doc.flags?.neptunium;
    if (!npFlags || npFlags.prop !== prop || npFlags.key !== key) continue;
    const id = String(doc.id ?? doc._id ?? "").trim();
    const uuid = typeof doc.uuid === "string" && doc.uuid.trim()
      ? doc.uuid.trim()
      : (id ? `${docType}.${id}` : "");
    if (!uuid) continue;
    const match = { uuid, id, document: doc };
    if (preferredSnapshotId && npFlags.snapshotId === preferredSnapshotId) {
      return match;
    }
    if (!fallback) fallback = match;
  }

  return fallback;
}
