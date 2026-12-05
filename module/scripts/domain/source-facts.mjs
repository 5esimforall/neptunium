// @ts-check

/** A filter value only; never a number or an identity field in a document. */
export const UNKNOWN_FACET = "unknown";

/** Treat explicit upstream absence markers as unknown too; keep other homebrew labels verbatim.
 * @param {unknown} value
 */
export function sourceLabel(value) {
  const text = typeof value === "string" ? value.trim() : "";
  return /^(?:unknown|未知|不详|—|-|\?)$/iu.test(text) ? "" : text;
}

/** Both legacy indexes (0 + levelUnknown) and structural 5etools records.
 * @param {{ level?: unknown, levelUnknown?: unknown } | null | undefined} entry
 * @returns {number | null}
 */
export function sourceSpellLevel(entry) {
  const level = entry?.level;
  return !entry?.levelUnknown && typeof level === "number" && Number.isInteger(level) && level >= 0 ? level : null;
}

/** @param {unknown} raw */
export function sourceMonsterSize(raw) {
  const size = Array.isArray(raw) ? raw[0] : raw;
  return sourceLabel(size);
}

/** Keep the source label (including non-numeric homebrew CR); zero is not absence.
 * @param {unknown} raw
 */
export function sourceMonsterCr(raw) {
  const value = raw && typeof raw === "object" ? /** @type {{ cr?: unknown }} */ (raw).cr : raw;
  const cr = typeof value === "string" ? sourceLabel(value) : Number.isFinite(value) ? String(value) : "";
  const match = /^(\d+(?:\.\d+)?)(?:\s*\/\s*(\d+))?$/.exec(cr);
  const crNumeric = match && Number(match[2] ?? 1) > 0 ? Number(match[1]) / Number(match[2] ?? 1) : null;
  return { cr, crNumeric };
}

/** Material object costs are copper pieces in 5etools and gold pieces in dnd5e.
 * @param {unknown} material
 */
export function sourceMaterialFacts(material) {
  if (!material || typeof material !== "object" || Array.isArray(material)) return {};
  const { cost, consume } = /** @type {{cost?: unknown, consume?: unknown}} */ (material);
  return {
    ...(typeof cost === "number" && Number.isFinite(cost) && cost >= 0 ? { materialCost: cost / 100 } : {}),
    ...(typeof consume === "boolean" ? { materialConsumed: consume } : {}),
  };
}
