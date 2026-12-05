// @ts-check

/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eNpcEmbeddedItemFlags} Dnd5eNpcEmbeddedItemFlags */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').MetadataGuardResult} MetadataGuardResult */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').NeptuniumFlags} NeptuniumFlags */

const REQUIRED_IDENTITY_KEYS = Object.freeze([
  "schemaVersion",
  "snapshotId",
  "key",
  "prop",
  "source",
  "rulesEdition",
  "library",
  "pairingStatus",
  "englishName",
  "chineseName",
  "textLanguage",
  "automationSource",
  "conversionHash",
  "degraded",
  "degradationReasons",
]);

const EMBEDDED_FEATURE_IDENTITY_KEYS = Object.freeze([
  "section",
  "englishName",
  "chineseName",
]);

/**
 * Check whether `value` carries a valid top-level Neptunium identity payload.
 * @param {unknown} value
 * @returns {value is NeptuniumFlags}
 */
export function isTopLevelNeptuniumFlags(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const obj = /** @type {Record<string, unknown>} */ (value);
  return obj.schemaVersion === 1 && typeof obj.key === "string" && obj.key.length > 0;
}

/**
 * Check whether `value` carries a valid embedded NPC monster-feature `flags.neptunium` payload.
 * @param {unknown} value
 * @returns {value is Dnd5eNpcEmbeddedItemFlags["neptunium"]}
 */
function isEmbeddedFeatureNeptuniumFlags(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const obj = /** @type {Record<string, unknown>} */ (value);
  return typeof obj.section === "string"
    && obj.section.trim().length > 0
    && (Object.hasOwn(obj, "englishName") || Object.hasOwn(obj, "chineseName"));
}

/**
 * Restore any deleted, undefined, or emptied required identity fields on a partial `flags.neptunium` update object.
 * @param {Record<string, unknown>} target
 * @param {Record<string, unknown>} snapshotRecord
 * @param {readonly string[]} requiredKeys
 * @param {"top-level" | "embedded-feature"} flagKind
 * @param {string[]} restoredFields
 */
function restorePartialNeptuniumObject(target, snapshotRecord, requiredKeys, flagKind, restoredFields) {
  for (const field of requiredKeys) {
    const deletionKey = `-=${field}`;
    if (Object.hasOwn(target, deletionKey)) {
      delete target[deletionKey];
      target[field] = structuredClone(snapshotRecord[field]);
      restoredFields.push(`flags.neptunium.${field}`);
      continue;
    }
    if (!Object.hasOwn(target, field) || target[field] === undefined) {
      target[field] = structuredClone(snapshotRecord[field]);
      restoredFields.push(`flags.neptunium.${field}`);
    }
  }

  if (flagKind === "top-level") {
    if (typeof target.key !== "string" || !target.key) {
      target.key = snapshotRecord.key;
      if (!restoredFields.includes("flags.neptunium.key")) {
        restoredFields.push("flags.neptunium.key");
      }
    }
    return;
  }

  if (typeof target.section !== "string" || !target.section.trim()) {
    target.section = snapshotRecord.section;
    if (!restoredFields.includes("flags.neptunium.section")) {
      restoredFields.push("flags.neptunium.section");
    }
  }
  if (Object.hasOwn(snapshotRecord, "rawEnglishName") && Object.hasOwn(target, "-=rawEnglishName")) {
    delete target["-=rawEnglishName"];
    target.rawEnglishName = structuredClone(snapshotRecord.rawEnglishName);
    restoredFields.push("flags.neptunium.rawEnglishName");
  }
}

/**
 * Guard `flags.neptunium` inside `preUpdate*` change payloads (for both top-level documents and
 * embedded NPC monster features) against accidental erasure (such as CPR Medkit full-overwrite
 * `{ diff: false, recursive: false }` or `-=neptunium` deletions), while preserving sibling flags.
 * @param {unknown} existingFlags
 * @param {Record<string, unknown>} changes
 * @param {Record<string, unknown>} [options]
 * @returns {MetadataGuardResult}
 */
export function preserveNeptuniumFlagsOnUpdate(existingFlags, changes, options = {}) {
  if (!changes || typeof changes !== "object" || Array.isArray(changes)) {
    return { protected: false, restoredFields: [] };
  }
  const flagKind = isTopLevelNeptuniumFlags(existingFlags)
    ? "top-level"
    : (isEmbeddedFeatureNeptuniumFlags(existingFlags) ? "embedded-feature" : null);
  if (options?.neptuniumAllowClear === true || !flagKind) {
    return { protected: false, restoredFields: [] };
  }

  const requiredKeys = flagKind === "top-level" ? REQUIRED_IDENTITY_KEYS : EMBEDDED_FEATURE_IDENTITY_KEYS;
  const snapshotFlags = structuredClone(existingFlags);
  const snapshotRecord = /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (snapshotFlags));
  /** @type {string[]} */
  const restoredFields = [];
  const isFullOverwrite = options?.recursive === false || options?.diff === false;

  /**
   * Ensure a nested `changes.flags` object exists without overwriting sibling keys.
   * @returns {Record<string, unknown>}
   */
  const ensureFlagsContainer = () => {
    if (!changes.flags || typeof changes.flags !== "object" || Array.isArray(changes.flags)) {
      changes.flags = {};
    }
    return /** @type {Record<string, unknown>} */ (changes.flags);
  };

  if (Object.hasOwn(changes, "flags.-=neptunium")) {
    delete changes["flags.-=neptunium"];
    ensureFlagsContainer().neptunium = structuredClone(snapshotFlags);
    restoredFields.push("flags.neptunium");
  }

  if (Object.hasOwn(changes, "flags.neptunium")) {
    const incomingDot = changes["flags.neptunium"];
    if (incomingDot === null || incomingDot === undefined || typeof incomingDot !== "object" || Array.isArray(incomingDot)) {
      changes["flags.neptunium"] = structuredClone(snapshotFlags);
      restoredFields.push("flags.neptunium");
    } else {
      restorePartialNeptuniumObject(
        /** @type {Record<string, unknown>} */ (incomingDot),
        snapshotRecord,
        requiredKeys,
        flagKind,
        restoredFields,
      );
    }
  }

  if (Object.hasOwn(changes, "flags")) {
    if (changes.flags === null) {
      changes.flags = { neptunium: structuredClone(snapshotFlags) };
      restoredFields.push("flags.neptunium");
    } else if (typeof changes.flags === "object" && !Array.isArray(changes.flags)) {
      const flagsObj = /** @type {Record<string, unknown>} */ (changes.flags);
      if (Object.hasOwn(flagsObj, "-=neptunium")) {
        delete flagsObj["-=neptunium"];
        flagsObj.neptunium = structuredClone(snapshotFlags);
        restoredFields.push("flags.neptunium");
      } else if (Object.hasOwn(flagsObj, "neptunium")) {
        const incoming = flagsObj.neptunium;
        if (incoming === null || incoming === undefined || typeof incoming !== "object" || Array.isArray(incoming)) {
          flagsObj.neptunium = structuredClone(snapshotFlags);
          restoredFields.push("flags.neptunium");
        } else {
          restorePartialNeptuniumObject(
            /** @type {Record<string, unknown>} */ (incoming),
            snapshotRecord,
            requiredKeys,
            flagKind,
            restoredFields,
          );
        }
      } else if (isFullOverwrite) {
        flagsObj.neptunium = structuredClone(snapshotFlags);
        restoredFields.push("flags.neptunium");
      }
    }
  }

  return {
    protected: restoredFields.length > 0,
    restoredFields: [...new Set(restoredFields)],
  };
}
