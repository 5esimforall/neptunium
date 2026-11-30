// @ts-check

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
