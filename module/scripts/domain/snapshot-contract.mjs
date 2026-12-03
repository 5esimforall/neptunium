// @ts-check

/** @typedef {import('../../../types/snapshot.d.ts').SnapshotManifest} SnapshotManifest */
/** @typedef {import('../../../types/snapshot.d.ts').ManifestValidationResult} ManifestValidationResult */

export const SNAPSHOT_SCHEMA_VERSION = 1;

const SNAPSHOT_ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,95}$/;
const SHA256_HEX_PATTERN = /^[0-9a-f]{64}$/;

/**
 * Validate a snapshot identifier against safe single-directory naming rules.
 * @param {unknown} id
 * @returns {boolean}
 */
export function isValidSnapshotId(id) {
  if (typeof id !== "string") return false;
  if (id === "." || id === ".." || id.includes("..")) return false;
  return SNAPSHOT_ID_PATTERN.test(id);
}

/**
 * Check whether `value` is a non-negative integer.
 * @param {unknown} value
 * @returns {value is number}
 */
function isNonNegativeInt(value) {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

/**
 * Validate a parsed snapshot manifest structure without throwing.
 * @param {unknown} raw
 * @returns {ManifestValidationResult}
 */
export function validateSnapshotManifest(raw) {
  /** @type {string[]} */
  const errors = [];
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, errors: ["Manifest must be a JSON object."] };
  }

  const manifest = /** @type {Record<string, unknown>} */ (raw);

  if (manifest.schemaVersion !== SNAPSHOT_SCHEMA_VERSION) {
    errors.push(`Expected schemaVersion ${SNAPSHOT_SCHEMA_VERSION}, got ${String(manifest.schemaVersion)}.`);
  }

  if (!isValidSnapshotId(manifest.id)) {
    errors.push(`Invalid snapshot id "${String(manifest.id)}".`);
  }

  if (typeof manifest.createdAt !== "string" || Number.isNaN(Date.parse(manifest.createdAt))) {
    errors.push("Manifest createdAt must be a valid ISO timestamp string.");
  }

  if (
    !Array.isArray(manifest.entityTypes)
    || manifest.entityTypes.length === 0
    || manifest.entityTypes.some(item => typeof item !== "string" || !item.trim())
  ) {
    errors.push("Manifest entityTypes must be a non-empty array of strings.");
  }

  if (typeof manifest.contentHash !== "string" || !SHA256_HEX_PATTERN.test(manifest.contentHash)) {
    errors.push("Manifest contentHash must be a 64-character lowercase SHA-256 hex digest.");
  }

  const sources = manifest.sources;
  if (!sources || typeof sources !== "object" || Array.isArray(sources)) {
    errors.push("Manifest sources must be an object.");
  } else {
    const sourceRecord = /** @type {Record<string, unknown>} */ (sources);
    for (const side of ["english", "chinese"]) {
      const info = sourceRecord[side];
      if (!info || typeof info !== "object" || Array.isArray(info)) {
        errors.push(`Manifest sources.${side} must be an object.`);
      } else if (typeof (/** @type {Record<string, unknown>} */ (info)).kind !== "string" || !(/** @type {Record<string, unknown>} */ (info)).kind) {
        errors.push(`Manifest sources.${side}.kind must be a non-empty string.`);
      }
    }
  }

  const counts = manifest.counts;
  const validateCountBlock = (/** @type {unknown} */ rawCounts, /** @type {string} */ label) => {
    if (!rawCounts || typeof rawCounts !== "object" || Array.isArray(rawCounts)) {
      errors.push(`${label} must be an object.`);
      return;
    }
    const countRecord = /** @type {Record<string, unknown>} */ (rawCounts);
    const countKeys = ["total", "bilingual", "enOnly", "zhOnly", "conflicts", "withSideData"];
    for (const key of countKeys) {
      if (!isNonNegativeInt(countRecord[key])) {
        errors.push(`${label}.${key} must be a non-negative integer.`);
      }
    }
    if (
      isNonNegativeInt(countRecord.total)
      && isNonNegativeInt(countRecord.bilingual)
      && isNonNegativeInt(countRecord.enOnly)
      && isNonNegativeInt(countRecord.zhOnly)
      && countRecord.bilingual + countRecord.enOnly + countRecord.zhOnly !== countRecord.total
    ) {
      errors.push(`${label}.bilingual + ${label}.enOnly + ${label}.zhOnly must equal ${label}.total.`);
    }
  };

  validateCountBlock(counts, "Manifest counts");

  if (manifest.countsByType !== undefined) {
    if (!manifest.countsByType || typeof manifest.countsByType !== "object" || Array.isArray(manifest.countsByType)) {
      errors.push("Manifest countsByType must be an object when present.");
    } else {
      for (const [entityType, subCounts] of Object.entries(/** @type {Record<string, unknown>} */ (manifest.countsByType))) {
        validateCountBlock(subCounts, `Manifest countsByType.${entityType}`);
      }
    }
  }

  if (manifest.shardBucketsByType !== undefined) {
    if (
      !manifest.shardBucketsByType
      || typeof manifest.shardBucketsByType !== "object"
      || Array.isArray(manifest.shardBucketsByType)
    ) {
      errors.push("Manifest shardBucketsByType must be an object when present.");
    } else {
      for (const [entityType, bucketCount] of Object.entries(/** @type {Record<string, unknown>} */ (manifest.shardBucketsByType))) {
        if (typeof bucketCount !== "number" || !Number.isInteger(bucketCount) || bucketCount < 1 || bucketCount > 256) {
          errors.push(`Manifest shardBucketsByType.${entityType} must be an integer in 1..256.`);
        }
      }
    }
  }

  if (manifest.recipeIndexCount !== undefined && !isNonNegativeInt(manifest.recipeIndexCount)) {
    errors.push("Manifest recipeIndexCount must be a non-negative integer when present.");
  }

  return { ok: errors.length === 0, errors };
}
