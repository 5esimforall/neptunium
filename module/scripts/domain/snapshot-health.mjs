// @ts-check

import { ALL_ENTITY_TYPES } from "./identity.mjs";

/** @typedef {import('../../../types/snapshot.d.ts').SnapshotCounts} SnapshotCounts */
/** @typedef {import('../../../types/snapshot.d.ts').SnapshotHealthCode} SnapshotHealthCode */
/** @typedef {import('../../../types/snapshot.d.ts').SnapshotHealthFinding} SnapshotHealthFinding */

/**
 * Health checks in display order. Each rule looks at one entity type's pairing counts:
 * - `missing-english-source`: the type has entries, yet none is bilingual or English-only, so the build most
 *   likely ran without the English structure source (expected for the Chinese-only offline mode);
 * - `pairing-failed`: English-only and Chinese-only entries both exist but none paired, so pairing most likely
 *   failed even though both sources were read.
 * @type {ReadonlyArray<{ code: SnapshotHealthCode, matches: (counts: SnapshotCounts) => boolean }>}
 */
const SNAPSHOT_HEALTH_RULES = Object.freeze([
  {
    code: "missing-english-source",
    matches: counts => counts.total > 0 && counts.bilingual === 0 && counts.enOnly === 0,
  },
  {
    code: "pairing-failed",
    matches: counts => counts.bilingual === 0 && counts.enOnly > 0 && counts.zhOnly > 0,
  },
]);

/**
 * Read a count field as a non-negative integer; missing or malformed fields count as zero.
 * @param {unknown} value
 * @returns {number}
 */
function readCount(value) {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

/**
 * Order entity types the way snapshots list them: known types first in entity order, then the rest by name.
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
 * Assess a snapshot from its manifest statistics. Per-type counts are checked one type at a time; a snapshot
 * that predates per-type counts carried spells only, so its overall counts stand for the spell type. Returns one
 * finding per failed rule, listing the affected entity types; a healthy snapshot yields an empty list.
 * @param {{ counts?: Partial<SnapshotCounts> | null, countsByType?: Record<string, Partial<SnapshotCounts> | null | undefined> | null }} stats
 * @returns {SnapshotHealthFinding[]}
 */
export function assessSnapshotHealth(stats) {
  const byType = stats.countsByType ?? (stats.counts ? { spell: stats.counts } : {});
  /** @type {Array<[string, SnapshotCounts]>} */
  const typeCounts = Object.entries(byType).map(([type, raw]) => [type, {
    total: readCount(raw?.total),
    bilingual: readCount(raw?.bilingual),
    enOnly: readCount(raw?.enOnly),
    zhOnly: readCount(raw?.zhOnly),
    conflicts: readCount(raw?.conflicts),
    withSideData: readCount(raw?.withSideData),
  }]);
  /** @type {SnapshotHealthFinding[]} */
  const findings = [];
  for (const rule of SNAPSHOT_HEALTH_RULES) {
    const entityTypes = typeCounts.filter(([, counts]) => rule.matches(counts)).map(([type]) => type);
    if (entityTypes.length > 0) {
      findings.push({ code: rule.code, entityTypes: orderEntityTypes(entityTypes) });
    }
  }
  return findings;
}
