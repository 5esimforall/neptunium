// @ts-check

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

/**
 * Check whether `value` carries a valid Neptunium identity payload.
 * @param {unknown} value
 * @returns {value is NeptuniumFlags}
 */
function isValidNeptuniumFlags(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const obj = /** @type {Record<string, unknown>} */ (value);
  return obj.schemaVersion === 1 && typeof obj.key === "string" && obj.key.length > 0;
}

/**
 * Guard `flags.neptunium` inside a `preUpdateItem` change payload against accidental erasure
 * (such as CPR Medkit full-overwrite `{ diff: false, recursive: false }` or `-=neptunium` deletions),
 * while preserving sibling flags (`chris-premades`, `midi-qol`, `dae`, etc.).
 * @param {unknown} existingFlags
 * @param {Record<string, unknown>} changes
 * @param {Record<string, unknown>} [options]
 * @returns {MetadataGuardResult}
 */
export function preserveNeptuniumFlagsOnUpdate(existingFlags, changes, options = {}) {
  if (!changes || typeof changes !== "object" || Array.isArray(changes)) {
    return { protected: false, restoredFields: [] };
  }
  if (options?.neptuniumAllowClear === true || !isValidNeptuniumFlags(existingFlags)) {
    return { protected: false, restoredFields: [] };
  }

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
    if (incomingDot === null || incomingDot === undefined) {
      changes["flags.neptunium"] = structuredClone(snapshotFlags);
      restoredFields.push("flags.neptunium");
    } else if (typeof incomingDot === "object" && !Array.isArray(incomingDot)) {
      const target = /** @type {Record<string, unknown>} */ (incomingDot);
      for (const field of REQUIRED_IDENTITY_KEYS) {
        if (!Object.hasOwn(target, field) || target[field] === undefined) {
          target[field] = structuredClone(snapshotRecord[field]);
          restoredFields.push(`flags.neptunium.${field}`);
        }
      }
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
          const target = /** @type {Record<string, unknown>} */ (incoming);
          for (const field of REQUIRED_IDENTITY_KEYS) {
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
          if (typeof target.key !== "string" || !target.key) {
            target.key = snapshotFlags.key;
            if (!restoredFields.includes("flags.neptunium.key")) {
              restoredFields.push("flags.neptunium.key");
            }
          }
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
