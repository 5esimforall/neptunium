// @ts-check

import { ALL_ENTITY_TYPES } from "./identity.mjs";

/** @typedef {import('../../../types/snapshot.d.ts').SnapshotCounts} SnapshotCounts */
/** @typedef {import('../../../types/snapshot.d.ts').SnapshotHealthCode} SnapshotHealthCode */
/** @typedef {import('../../../types/snapshot.d.ts').SnapshotHealthFinding} SnapshotHealthFinding */

/**
 * Read a count field as a non-negative integer; missing or malformed fields count as zero.
 * @param {unknown} value
 * @returns {number}
 */
function readCount(value) {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

/**
 * Order entity types in canonical Neptunium order.
 * @param {readonly string[]} types
 * @returns {string[]}
 */
function orderEntityTypes(types) {
  const known = /** @type {readonly string[]} */ (ALL_ENTITY_TYPES);
  return [
    ...known.filter(type => types.includes(type)),
    ...types.filter(type => !known.includes(type)).sort(),
  ];
}

/**
 * Assess a v2 `5etools-uni` snapshot from its manifest statistics.
 * Returns `empty-snapshot` when the snapshot contains zero entries across all recorded types.
 * @param {{ counts?: Partial<SnapshotCounts> | null, countsByType?: Record<string, Partial<SnapshotCounts> | null | undefined> | null }} stats
 * @returns {SnapshotHealthFinding[]}
 */
export function assessSnapshotHealth(stats) {
  const total = readCount(stats?.counts?.total);
  if (total > 0) return [];
  const entityTypes = stats?.countsByType
    ? orderEntityTypes(Object.keys(stats.countsByType))
    : [];
  return [{ code: "empty-snapshot", entityTypes }];
}
