// @ts-check

import {
  DEFAULT_ACTION_IMG,
  DEFAULT_BACKGROUND_IMG,
  DEFAULT_CLASS_IMG,
  DEFAULT_CONDITION_IMG,
  DEFAULT_CONSUMABLE_IMG,
  DEFAULT_CONTAINER_IMG,
  DEFAULT_EQUIPMENT_IMG,
  DEFAULT_FEAT_IMG,
  DEFAULT_JOURNAL_IMG,
  DEFAULT_LOOT_IMG,
  DEFAULT_MONSTER_IMG,
  DEFAULT_RACE_IMG,
  DEFAULT_RANGED_IMG,
  DEFAULT_SPELL_IMG,
  DEFAULT_SUBCLASS_IMG,
  DEFAULT_TABLE_IMG,
  DEFAULT_TOOL_IMG,
  DEFAULT_WEAPON_IMG,
} from "./conversion-utils.mjs";
import {
  AUTOMATION_CONTROL_PATHS, EXTERNAL_AUTOMATION_FLAG_MODULES, LEGACY_STAMP_PATHS,
  automationOwnership, listExternalAutomationFlagModules, readFlagPath,
} from "./external-automation.mjs";
import { normalizeKeyPart } from "./identity.mjs";
import { isNonSpecificReuseIcon } from "./srd-reuse.mjs";

/** @typedef {import('../../../types/foundry-dnd5e.d.ts').WorldRefreshComparison} WorldRefreshComparison */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').WorldRefreshDiffStatus} WorldRefreshDiffStatus */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').WorldRefreshDocumentName} WorldRefreshDocumentName */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').WorldRefreshEmbeddedOps} WorldRefreshEmbeddedOps */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').WorldRefreshExternalTakeoverInfo} WorldRefreshExternalTakeoverInfo */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').WorldRefreshFieldChange} WorldRefreshFieldChange */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').WorldRefreshMode} WorldRefreshMode */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').WorldRefreshPlan} WorldRefreshPlan */

const DEFAULT_FALLBACK_IMGS = new Set([
  DEFAULT_ACTION_IMG,
  DEFAULT_BACKGROUND_IMG,
  DEFAULT_CLASS_IMG,
  DEFAULT_CONDITION_IMG,
  DEFAULT_CONSUMABLE_IMG,
  DEFAULT_CONTAINER_IMG,
  DEFAULT_EQUIPMENT_IMG,
  DEFAULT_FEAT_IMG,
  DEFAULT_JOURNAL_IMG,
  DEFAULT_LOOT_IMG,
  DEFAULT_MONSTER_IMG,
  DEFAULT_RACE_IMG,
  DEFAULT_RANGED_IMG,
  DEFAULT_SPELL_IMG,
  DEFAULT_SUBCLASS_IMG,
  DEFAULT_TABLE_IMG,
  DEFAULT_TOOL_IMG,
  DEFAULT_WEAPON_IMG,
]);

const CJK_RE = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/;

const SET_LIKE_KEYS = new Set([
  "properties",
  "types",
  "statuses",
  "bypasses",
  "ability",
  "grants",
]);

const ITEM_TEXT_SYSTEM_KEYS = new Set(["description"]);
const ITEM_PRESERVED_STATE_KEYS = new Set([
  "equipped",
  "attuned",
  "quantity",
  "prepared",
  "identified",
  "unidentified",
  "container",
  "favorites",
  "levels",
]);
const ITEM_SPECIAL_MECHANICS_KEYS = new Set([
  "activities",
  "advancement",
  "uses",
  "hd",
]);

/**
 * Create an empty embedded document operations bucket.
 * @returns {WorldRefreshEmbeddedOps}
 */
function createEmptyEmbeddedOps() {
  return { create: [], update: [], deleteIds: [] };
}

/**
 * Return `true` if `ops` contains any create, update, or delete operations.
 * @param {WorldRefreshEmbeddedOps} ops
 * @returns {boolean}
 */
export function hasEmbeddedOps(ops) {
  return ops.create.length > 0 || ops.update.length > 0 || ops.deleteIds.length > 0;
}

/**
 * Check whether `value` is a non-null plain object (not an array).
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
function isPlainObject(value) {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

/**
 * Unwrap a Foundry Document / DataModel into a plain object without relying on Foundry globals.
 * @param {unknown} doc
 * @returns {Record<string, unknown>}
 */
export function unwrapDocumentObject(doc) {
  if (!doc || typeof doc !== "object") return {};
  const maybeDoc = /** @type {{ toObject?: (source?: boolean) => unknown }} */ (doc);
  if (typeof maybeDoc.toObject === "function") {
    const plain = maybeDoc.toObject(true);
    if (isPlainObject(plain)) return plain;
  }
  return isPlainObject(doc) ? doc : {};
}

/**
 * Normalize string values for noise-free diff comparison.
 * @param {unknown} value
 * @returns {string}
 */
function normalizeTextValue(value) {
  if (typeof value !== "string") return "";
  return value.replace(/\r\n/g, "\n").trim();
}

/**
 * Normalize HTML / rich-text values for diff comparison, unifying quote entities
 * (`&quot;`, `&#34;`, `&#x22;`, `&#39;`, `&#x27;`, `&apos;`) that Foundry V13 `HTMLField`
 * unescapes upon persistence.
 * @param {unknown} value
 * @returns {string}
 */
function normalizeHtmlValue(value) {
  return normalizeTextValue(value)
    .replace(/&quot;|&#34;|&#x22;/gi, '"')
    .replace(/&#39;|&#x27;|&apos;/gi, "'");
}

/**
 * Normalize image path for placeholder/customization comparison.
 * @param {unknown} img
 * @returns {string}
 */
function normalizeImgPath(img) {
  if (typeof img !== "string") return "";
  return img.trim().replace(/^\/+/, "");
}

/**
 * Return `true` when `img` is empty, a Foundry/dnd5e generic placeholder SVG, or one of Neptunium's default fallback icons.
 * @param {unknown} img
 * @returns {boolean}
 */
export function isGenericPlaceholderImage(img) {
  const clean = normalizeImgPath(img);
  if (!clean) return true;
  if (isNonSpecificReuseIcon(clean)) return true;
  return DEFAULT_FALLBACK_IMGS.has(clean);
}

/**
 * Return `true` when `existingImg` is a non-placeholder image that differs from `targetImg`
 * (i.e., user-customized portrait/icon that must be preserved).
 * @param {unknown} existingImg
 * @param {unknown} targetImg
 * @returns {boolean}
 */
export function isUserCustomizedImage(existingImg, targetImg) {
  const existingClean = normalizeImgPath(existingImg);
  const targetClean = normalizeImgPath(targetImg);
  if (!existingClean || existingClean === targetClean) return false;
  return !isGenericPlaceholderImage(existingClean);
}

/** Selecting an NPC's owned Item separately must not bypass the protection of an Actor refresh.
 * @param {unknown} doc
 */
function npcParentAutomationModules(doc) {
  const parent = isPlainObject(doc) && doc.documentName === "Item" ? doc.parent : null;
  return isPlainObject(parent) && parent.type === "npc" ? listExternalAutomationFlagModules(parent.flags) : [];
}

/**
 * Detect whether a World Document has been taken over by external automation modules
 * (`chris-premades`, `gambits-premades`, `midi-item-showcase-community`).
 * @param {unknown} doc
 * @param {string[]} [inherited]
 * @returns {WorldRefreshExternalTakeoverInfo}
 */
export function detectExternalAutomationTakeover(doc, inherited = npcParentAutomationModules(doc)) {
  const plain = isPlainObject(doc) && "flags" in doc ? doc : unwrapDocumentObject(doc);
  const modules = [...new Set([...inherited, ...listExternalAutomationFlagModules(plain.flags)])];

  // ActorMedkit also stores a GM-entered lookup name in info.identifier; unlike an Item identifier it isn't a receipt.
  const ownership = automationOwnership(plain.flags, plain.documentName === "Actor" || plain.type === "npc" || plain.type === "character");
  const detected = modules.length > 0 || ownership.legacyMedkitSource;
  const existingName = typeof plain.name === "string" ? plain.name.trim() : "";
  const protectEnglishName = detected && existingName.length > 0 && !CJK_RE.test(existingName);

  return {
    ...ownership,
    detected,
    modules,
    protectEnglishName,
    protectMechanics: detected,
  };
}

/**
 * Convert an unknown collection/map/array/object of activities into a plain `{ [id]: activity }` map.
 * @param {unknown} raw
 * @returns {Record<string, Record<string, unknown>>}
 */
function normalizeActivitiesMap(raw) {
  if (!raw || typeof raw !== "object") return {};
  const maybeColl = /** @type {{ toObject?: () => unknown }} */ (raw);
  const unwrapped = typeof maybeColl.toObject === "function" ? maybeColl.toObject() : raw;
  /** @type {Record<string, Record<string, unknown>>} */
  const out = {};

  if (Array.isArray(unwrapped)) {
    for (const entry of unwrapped) {
      const plain = unwrapDocumentObject(entry);
      const id = typeof plain._id === "string" ? plain._id.trim() : "";
      if (id) out[id] = plain;
    }
    return out;
  }

  if (unwrapped instanceof Map) {
    for (const [key, value] of unwrapped.entries()) {
      const plain = unwrapDocumentObject(value);
      const id = typeof key === "string" && key.trim()
        ? key.trim()
        : (typeof plain._id === "string" ? plain._id.trim() : "");
      if (id) out[id] = plain;
    }
    return out;
  }

  if (isPlainObject(unwrapped)) {
    for (const [key, value] of Object.entries(unwrapped)) {
      const plain = unwrapDocumentObject(value);
      const id = key.trim() || (typeof plain._id === "string" ? plain._id.trim() : "");
      if (id) out[id] = plain;
    }
  }

  return out;
}

/**
 * Convert an unknown `advancement` collection/array/map/object into an array of plain advancement objects.
 * @param {unknown} raw
 * @returns {{ list: Record<string, unknown>[], isMapping: boolean }}
 */
function normalizeAdvancements(raw) {
  if (!raw || typeof raw !== "object") return { list: [], isMapping: false };
  const maybeColl = /** @type {{ toObject?: () => unknown }} */ (raw);
  const unwrapped = typeof maybeColl.toObject === "function" ? maybeColl.toObject() : raw;

  if (Array.isArray(unwrapped)) {
    return {
      list: unwrapped.map(item => unwrapDocumentObject(item)).filter(item => typeof item.type === "string"),
      isMapping: false,
    };
  }
  if (unwrapped instanceof Map) {
    return {
      list: [...unwrapped.values()].map(item => unwrapDocumentObject(item)).filter(item => typeof item.type === "string"),
      isMapping: true,
    };
  }
  if (isPlainObject(unwrapped)) {
    return {
      list: Object.values(unwrapped).map(item => unwrapDocumentObject(item)).filter(item => typeof item.type === "string"),
      isMapping: true,
    };
  }
  return { list: [], isMapping: false };
}

/**
 * Convert an embedded Foundry collection (`effects`, `items`, `results`, `pages`) into plain object rows.
 * @param {unknown} raw
 * @returns {Record<string, unknown>[]}
 */
function normalizeEmbeddedArray(raw) {
  if (!raw || typeof raw !== "object") return [];
  const maybeColl = /** @type {{ toObject?: () => unknown, contents?: unknown[], [Symbol.iterator]?: () => Iterator<unknown> }} */ (raw);
  const unwrapped = typeof maybeColl.toObject === "function" ? maybeColl.toObject() : raw;
  /** @type {unknown[]} */
  let list = [];
  if (Array.isArray(unwrapped)) {
    list = unwrapped;
  } else if (Array.isArray(maybeColl.contents)) {
    list = maybeColl.contents;
  } else if (unwrapped instanceof Map) {
    list = [...unwrapped.values()];
  } else if (typeof maybeColl[Symbol.iterator] === "function") {
    list = [.../** @type {Iterable<unknown>} */ (raw)];
  }
  return list.map(entry => unwrapDocumentObject(entry)).filter(entry => Object.keys(entry).length > 0);
}

/**
 * Normalize a Foundry `Set` or `Array` into a plain array.
 * @param {unknown} value
 * @returns {unknown[] | null}
 */
function toArrayIfIterableSet(value) {
  if (Array.isArray(value)) return value;
  if (value instanceof Set) return [...value];
  return null;
}

/**
 * Normalize primitive scalars so benign DataModel coercions (`""` vs `null` vs `undefined` for optional text,
 * `0` vs `null` only when explicit) don't trigger false diffs while real changes always do.
 * @param {unknown} existingVal
 * @param {unknown} targetVal
 * @param {string} [keyHint]
 * @returns {boolean}
 */
function matchesTargetSubset(existingVal, targetVal, keyHint = "") {
  if (targetVal === undefined) return true;
  if (existingVal === targetVal) return true;

  if (typeof targetVal === "string") {
    if (existingVal === null || existingVal === undefined) {
      return normalizeHtmlValue(targetVal) === "";
    }
    if (typeof existingVal === "number") {
      return String(existingVal) === targetVal.trim();
    }
    return typeof existingVal === "string" && normalizeHtmlValue(existingVal) === normalizeHtmlValue(targetVal);
  }

  if (typeof targetVal === "number") {
    if (typeof existingVal === "number") return Object.is(existingVal, targetVal);
    if (typeof existingVal === "string" && existingVal.trim() !== "") {
      return Number(existingVal) === targetVal;
    }
    return false;
  }

  if (typeof targetVal === "boolean") {
    return Boolean(existingVal) === targetVal && (typeof existingVal === "boolean" || (!targetVal && existingVal == null));
  }

  if (targetVal === null) {
    return existingVal === null || existingVal === undefined || existingVal === "";
  }

  const targetArr = toArrayIfIterableSet(targetVal);
  if (targetArr) {
    const existingArr = toArrayIfIterableSet(existingVal);
    if (!existingArr) return targetArr.length === 0 && existingVal == null;
    if (existingArr.length !== targetArr.length) return false;
    const isPrimitiveSet = SET_LIKE_KEYS.has(keyHint)
      && targetArr.every(v => typeof v === "string" || typeof v === "number")
      && existingArr.every(v => typeof v === "string" || typeof v === "number");
    if (isPrimitiveSet) {
      const a = existingArr.map(String).sort();
      const b = targetArr.map(String).sort();
      return a.every((v, i) => v === b[i]);
    }
    for (let i = 0; i < targetArr.length; i += 1) {
      if (!matchesTargetSubset(existingArr[i], targetArr[i], keyHint)) return false;
    }
    return true;
  }

  if (isPlainObject(targetVal)) {
    if (!isPlainObject(existingVal)) {
      return Object.keys(targetVal).length === 0 && existingVal == null;
    }
    for (const [k, tv] of Object.entries(targetVal)) {
      if (tv === undefined) continue;
      if (!matchesTargetSubset(existingVal[k], tv, k)) return false;
    }
    return true;
  }

  return false;
}

/**
 * Push a unique token onto an array.
 * @param {string[]} list
 * @param {string} value
 */
function pushUnique(list, value) {
  if (value && !list.includes(value)) list.push(value);
}

/**
 * Merge `uses` mechanics while preserving existing `uses.spent` (clamped when new `max` is a finite integer).
 * @param {unknown} existingUsesRaw
 * @param {unknown} targetUsesRaw
 * @param {string[]} preservedCustomizations
 * @returns {{ changed: boolean, nextUses: Record<string, unknown> | null }}
 */
function planUsesUpdate(existingUsesRaw, targetUsesRaw, preservedCustomizations) {
  if (!isPlainObject(targetUsesRaw)) return { changed: false, nextUses: null };
  const existingUses = isPlainObject(existingUsesRaw) ? existingUsesRaw : {};
  const existingSpent = typeof existingUses.spent === "number" && Number.isFinite(existingUses.spent)
    ? Math.max(0, Math.trunc(existingUses.spent))
    : 0;

  const targetWithoutSpent = structuredClone(targetUsesRaw);
  delete targetWithoutSpent.spent;
  const changed = !matchesTargetSubset(existingUses, targetWithoutSpent, "uses");

  let preservedSpent = existingSpent;
  const rawMax = targetUsesRaw.max;
  if (typeof rawMax === "string" && /^\d+$/.test(rawMax.trim())) {
    preservedSpent = Math.min(existingSpent, Number(rawMax.trim()));
  } else if (typeof rawMax === "number" && Number.isFinite(rawMax) && rawMax >= 0) {
    preservedSpent = Math.min(existingSpent, Math.trunc(rawMax));
  }

  if (existingSpent > 0) {
    pushUnique(preservedCustomizations, "runtime-uses");
  }

  if (!changed) return { changed: false, nextUses: null };
  return {
    changed: true,
    nextUses: {
      ...structuredClone(targetUsesRaw),
      spent: preservedSpent,
    },
  };
}

/**
 * Build a stable fallback key for matching advancements across versions when `_id` differs.
 * @param {Record<string, unknown>} adv
 * @returns {string}
 */
function buildAdvancementMatchKey(adv) {
  const type = typeof adv.type === "string" ? adv.type : "";
  const level = typeof adv.level === "number" ? String(adv.level) : "0";
  const cfg = isPlainObject(adv.configuration) ? adv.configuration : {};
  const identifier = typeof cfg.identifier === "string" ? cfg.identifier.trim().toLowerCase() : "";
  const title = typeof adv.title === "string" ? normalizeKeyPart(adv.title) : "";
  return `${type}|${level}|${identifier || title}`;
}

/**
 * Strip applied runtime `value` from an advancement object for structural diff comparison.
 * @param {Record<string, unknown>} adv
 * @returns {Record<string, unknown>}
 */
function stripAdvancementRuntimeValue(adv) {
  const copy = structuredClone(adv);
  delete copy.value;
  return copy;
}

/**
 * Compare and merge `system.advancement`, strictly carrying over applied `existingAdv.value` on Actor-owned items.
 * @param {unknown} existingRaw
 * @param {unknown} targetRaw
 * @param {string[]} preservedCustomizations
 * @param {boolean} [replace]
 * @returns {{ changed: boolean, nextValue: unknown }}
 */
function planAdvancementUpdate(existingRaw, targetRaw, preservedCustomizations, replace = false) {
  const existingNorm = normalizeAdvancements(existingRaw);
  const targetNorm = normalizeAdvancements(targetRaw);

  if (targetNorm.list.length === 0 && existingNorm.list.length === 0) {
    return { changed: false, nextValue: null };
  }

  /** @type {Map<string, Record<string, unknown>>} */
  const existingById = new Map();
  /** @type {Map<string, Record<string, unknown>[]>} */
  const existingByFallback = new Map();
  for (const adv of existingNorm.list) {
    if (typeof adv._id === "string" && adv._id) {
      existingById.set(adv._id, adv);
    }
    const fk = buildAdvancementMatchKey(adv);
    const bucket = existingByFallback.get(fk);
    if (bucket) bucket.push(adv);
    else existingByFallback.set(fk, [adv]);
  }

  /** @type {Set<Record<string, unknown>>} */
  const consumed = new Set();
  const targetIds = new Set(targetNorm.list.map(a => a._id).filter(Boolean));
  /** @type {Record<string, unknown>[]} */
  const mergedList = [];
  let changed = false;

  for (const targetAdv of targetNorm.list) {
    const tId = typeof targetAdv._id === "string" ? targetAdv._id : "";
    let matchedExisting = tId ? existingById.get(tId) ?? null : null;
    if (!matchedExisting) {
      const fk = buildAdvancementMatchKey(targetAdv);
      const bucket = existingByFallback.get(fk) ?? [];
      if (!replace) matchedExisting = bucket.find(c => !consumed.has(c)) ?? null;
      else {
        const available = bucket.filter(c => !consumed.has(c) && !targetIds.has(c._id));
        // Do not consume a later exact ID or transfer a character's choice between ambiguous grants.
        if (available.length === 1 && targetNorm.list.filter(a => buildAdvancementMatchKey(a) === fk && !existingById.has(String(a._id))).length === 1) {
          matchedExisting = available[0];
        }
      }
    }

    const clonedTarget = structuredClone(targetAdv);
    if (matchedExisting) {
      const existingId = typeof matchedExisting._id === "string" ? matchedExisting._id : "";
      consumed.add(matchedExisting);

      const hasAppliedValue = isPlainObject(matchedExisting.value) && Object.keys(matchedExisting.value).length > 0;
      if (hasAppliedValue) {
        if (existingId) clonedTarget._id = existingId;
        clonedTarget.value = structuredClone(matchedExisting.value);
        pushUnique(preservedCustomizations, "applied-advancement");
      }

      const targetCmp = stripAdvancementRuntimeValue(targetAdv);
      const existingCmp = stripAdvancementRuntimeValue(matchedExisting);
      if (hasAppliedValue && existingId) {
        targetCmp._id = existingId;
      }
      if (!matchesTargetSubset(existingCmp, targetCmp, "advancement")) {
        changed = true;
      }
    } else {
      changed = true;
    }

    mergedList.push(clonedTarget);
  }

  // A new mechanism source may no longer declare a progression the character already used.
  for (const prior of existingNorm.list) {
    if (consumed.has(prior)) continue;
    if (isPlainObject(prior.value) && Object.keys(prior.value).length) {
      mergedList.push(structuredClone(prior));
      pushUnique(preservedCustomizations, "applied-advancement");
    } else changed = true;
  }
  if (!changed && !replace) {
    return { changed: false, nextValue: null };
  }

  if (existingNorm.isMapping) {
    /** @type {Record<string, unknown>} */
    const patchMap = {};
    /** @type {Set<string>} */
    const keptIds = new Set();
    for (const adv of mergedList) {
      const id = typeof adv._id === "string" ? adv._id : "";
      if (!id) continue;
      patchMap[id] = adv;
      keptIds.add(id);
    }
    for (const oldAdv of existingNorm.list) {
      const oldId = typeof oldAdv._id === "string" ? oldAdv._id : "";
      if (!replace && oldId && !keptIds.has(oldId)) {
        patchMap[`-=${oldId}`] = null;
      }
    }
    return { changed: true, nextValue: patchMap };
  }

  return { changed: true, nextValue: mergedList };
}

/**
 * Compare and plan `system.activities` updates (including explicit `"-=<oldId>": null` deletions for removed activities
 * and preserving per-activity `uses.spent`).
 * @param {unknown} existingRaw
 * @param {unknown} targetRaw
 * @param {string[]} preservedCustomizations
 * @returns {{ changed: boolean, patch: Record<string, unknown> | null }}
 */
function planActivitiesUpdate(existingRaw, targetRaw, preservedCustomizations) {
  const existingMap = normalizeActivitiesMap(existingRaw);
  const targetMap = normalizeActivitiesMap(targetRaw);

  const existingIds = Object.keys(existingMap);
  const targetIds = Object.keys(targetMap);

  if (existingIds.length === 0 && targetIds.length === 0) {
    return { changed: false, patch: null };
  }

  let changed = false;
  /** @type {Record<string, unknown>} */
  const patch = {};

  for (const oldId of existingIds) {
    if (!Object.hasOwn(targetMap, oldId)) {
      patch[`-=${oldId}`] = null;
      changed = true;
    }
  }

  for (const id of targetIds) {
    const targetAct = structuredClone(targetMap[id]);
    // dnd5e 5.3.x AttackActivity schema only persists `damage.critical.bonus` (strips `allow`).
    if (targetAct.type === "attack" && isPlainObject(targetAct.damage) && isPlainObject(targetAct.damage.critical)) {
      delete targetAct.damage.critical.allow;
    }
    const existingAct = existingMap[id];

    if (!existingAct) {
      patch[id] = targetAct;
      changed = true;
      continue;
    }

    const usesCheck = planUsesUpdate(existingAct.uses, targetAct.uses, preservedCustomizations);
    if (usesCheck.nextUses) {
      targetAct.uses = usesCheck.nextUses;
    } else if (isPlainObject(existingAct.uses) && isPlainObject(targetAct.uses)) {
      const existingSpent = typeof existingAct.uses.spent === "number" ? existingAct.uses.spent : 0;
      targetAct.uses = { ...targetAct.uses, spent: existingSpent };
    }

    const cmpTarget = structuredClone(targetAct);
    if (isPlainObject(cmpTarget.uses)) {
      delete cmpTarget.uses.spent;
    }

    if (!matchesTargetSubset(existingAct, cmpTarget, "activities")) {
      patch[id] = targetAct;
      changed = true;
    }
  }

  return { changed, patch: changed ? patch : null };
}

/**
 * Compare a target ActiveEffect against an existing ActiveEffect (ignoring runtime `origin` and `_stats`).
 * @param {Record<string, unknown>} existingEff
 * @param {Record<string, unknown>} targetEff
 * @returns {boolean}
 */
function matchesEffectTarget(existingEff, targetEff) {
  const cmpTarget = structuredClone(targetEff);
  delete cmpTarget.origin;
  delete cmpTarget._id;
  delete cmpTarget._stats;
  return matchesTargetSubset(existingEff, cmpTarget, "effects");
}

/**
 * Plan embedded `ActiveEffect` operations (`create`, `update`, `deleteIds`) cleanly without clobbering unrelated fields.
 * @param {unknown} existingRaw
 * @param {unknown} targetRaw
 * @returns {{ changed: boolean, ops: WorldRefreshEmbeddedOps }}
 */
function planEffectsUpdate(existingRaw, targetRaw) {
  const existingList = normalizeEmbeddedArray(existingRaw);
  const targetList = normalizeEmbeddedArray(targetRaw);
  const ops = createEmptyEmbeddedOps();

  if (existingList.length === 0 && targetList.length === 0) {
    return { changed: false, ops };
  }

  /** @type {Map<string, Record<string, unknown>>} */
  const existingById = new Map();
  /** @type {Map<string, Record<string, unknown>>} */
  const existingByName = new Map();
  for (const eff of existingList) {
    if (typeof eff._id === "string" && eff._id) existingById.set(eff._id, eff);
    if (typeof eff.name === "string" && eff.name.trim()) {
      const key = normalizeKeyPart(eff.name);
      if (key && !existingByName.has(key)) existingByName.set(key, eff);
    }
  }

  /** @type {Set<string>} */
  const matchedExistingIds = new Set();

  for (const targetEff of targetList) {
    const tId = typeof targetEff._id === "string" ? targetEff._id : "";
    const tName = typeof targetEff.name === "string" ? normalizeKeyPart(targetEff.name) : "";
    const existing = (tId ? existingById.get(tId) : null)
      ?? (tName ? existingByName.get(tName) : null)
      ?? null;

    if (!existing) {
      const created = structuredClone(targetEff);
      created.origin = null;
      ops.create.push(created);
      continue;
    }

    const eId = typeof existing._id === "string" ? existing._id : "";
    if (eId) matchedExistingIds.add(eId);

    if (!matchesEffectTarget(existing, targetEff)) {
      const updated = structuredClone(targetEff);
      updated._id = eId || tId;
      delete updated.origin;
      ops.update.push(updated);
    }
  }

  for (const eff of existingList) {
    const eId = typeof eff._id === "string" ? eff._id : "";
    if (eId && !matchedExistingIds.has(eId)) {
      ops.deleteIds.push(eId);
    }
  }

  return { changed: hasEmbeddedOps(ops), ops };
}

const MECHANICS_CREDIT_KEYS = ["automationSource", "sourcePackId", "sourcePackLabel", "recipeId", "recipeOrigin"];

/** @param {Record<string, unknown>} flags */
function mechanicsCredit(flags) {
  return { source: typeof flags.automationSource === "string" ? flags.automationSource : null,
    detail: String(flags.sourcePackLabel || flags.sourcePackId || flags.recipeId || flags.srdSourceUuid || "") || null };
}

/**
 * Initialize shared evaluation state for any document evaluator (`Item` / `Actor` / `RollTable` / `JournalEntry`).
 * @param {Record<string, unknown>} existing
 * @param {Record<string, unknown>} target
 * @param {WorldRefreshMode} mode
 * @param {string[]} [protectedModules] External takeover inherited by an NPC’s embedded items.
 */
function createEvalState(existing, target, mode, protectedModules = []) {
  const existingFlags = isPlainObject(existing.flags) ? existing.flags : {};
  const targetFlags = isPlainObject(target.flags) ? target.flags : {};
  const existingNpFlags = isPlainObject(existingFlags.neptunium) ? existingFlags.neptunium : null;
  const targetNpFlags = isPlainObject(targetFlags.neptunium) ? targetFlags.neptunium : null;
  const externalTakeover = detectExternalAutomationTakeover(existing, protectedModules);
  const appliedVisuals = isPlainObject(existingNpFlags?.appliedVisuals) ? { ...existingNpFlags.appliedVisuals } : {};
  const targetVisuals = isPlainObject(targetNpFlags?.appliedVisuals) ? targetNpFlags.appliedVisuals : {};
  /** @type {string[]} */
  const preservedCustomizations = [];
  for (const modId of externalTakeover.modules) {
    pushUnique(preservedCustomizations, `external-automation:${modId}`);
  }
  return {
    existingFlags,
    targetFlags,
    appliedVisuals, targetVisuals,
    /** @type {string | null} */
    artDonor: null,
    existingNpFlags,
    targetNpFlags,
    externalTakeover,
    /** @type {WorldRefreshFieldChange[]} */
    changes: [],
    preservedCustomizations,
    /** @type {string[]} */
    skippedReasons: [],
    /** @type {Record<string, unknown>} */
    documentUpdate: {},
    /** @type {string[]} */
    appliedPaths: [],
    applyText: mode === "text" || mode === "full",
    applyMechanics: !externalTakeover.detected && (mode === "mechanics" || mode === "full"),
    applyVisual: !externalTakeover.detected && (mode === "visual" || mode === "full"),
  };
}

/**
 * Evaluate portrait/icon field with strict preservation of non-placeholder user customizations.
 * @param {ReturnType<typeof createEvalState>} state
 * @param {unknown} existingImgRaw
 * @param {unknown} targetImgRaw
 * @param {string} path
 * @param {string} label
 * @param {string} preserveTag
 */
function evaluateVisualImageField(state, existingImgRaw, targetImgRaw, path, label, preserveTag) {
  if (state.externalTakeover.detected) return; // A provider-owned document only accepts text.
  const existingImg = normalizeImgPath(existingImgRaw);
  const targetImg = normalizeImgPath(targetImgRaw);
  if (!targetImg) return;
  const slot = path === "img" ? "img" : "token";
  const prior = state.appliedVisuals[slot];
  const next = state.targetVisuals[slot];
  const tracked = isPlainObject(prior) && typeof prior.path === "string";
  // Without a recorded baseline we can safely replace only a placeholder, never assume a specific image is ours.
  if (tracked ? existingImg !== normalizeImgPath(prior.path) : isUserCustomizedImage(existingImg, targetImg)) {
    pushUnique(state.preservedCustomizations, preserveTag);
    return;
  }
  if (!tracked && existingImg !== targetImg && isGenericPlaceholderImage(targetImg) && !next) return;
  const imageChanged = existingImg !== targetImg;
  const creditChanged = tracked && isPlainObject(next) && !matchesTargetSubset(prior, next);
  if (imageChanged || creditChanged) {
    state.changes.push({ path, category: "visual", label });
    if (state.applyVisual) {
      if (imageChanged) state.documentUpdate[path] = targetImgRaw;
      state.appliedPaths.push(path);
    }
  }
  if (state.applyVisual && isPlainObject(next)) {
    state.appliedVisuals[slot] = next;
    if (typeof next.uuid === "string" && next.uuid.startsWith("Compendium.")) state.artDonor ??= next.uuid;
  }
}

/**
 * Finalize `flags.neptunium` update and snapshot/hash mismatch flags cleanly for any document evaluator.
 * @param {ReturnType<typeof createEvalState>} state
 * @param {WorldRefreshMode} mode
 * @param {boolean} hasContentUpdates
 * @param {boolean} [isEmbedded]
 */
function finalizeNeptuniumFlags(state, mode, hasContentUpdates, isEmbedded = false) {
  const { existingNpFlags, targetNpFlags, externalTakeover } = state;
  const existingSnapshotId = typeof existingNpFlags?.snapshotId === "string" ? existingNpFlags.snapshotId : null;
  const targetSnapshotId = typeof targetNpFlags?.snapshotId === "string" ? targetNpFlags.snapshotId : null;
  const snapshotMismatch = Boolean(existingSnapshotId && targetSnapshotId && existingSnapshotId !== targetSnapshotId);
  const conversionHashMismatch = Boolean(
    existingNpFlags?.conversionHash
    && targetNpFlags?.conversionHash
    && existingNpFlags.conversionHash !== targetNpFlags.conversionHash,
  );

  const artDocument = targetNpFlags?.prop === "monster" || targetNpFlags?.prop === "table";
  // Actor/Table srdSourceUuid credits artwork; for an Item it credits the chosen mechanism.
  const creditKeys = artDocument ? MECHANICS_CREDIT_KEYS : [...MECHANICS_CREDIT_KEYS, "srdSourceUuid"];
  const hasOrigin = existingNpFlags?.schemaVersion === 1;
  const creditChanged = hasOrigin && !externalTakeover.detected && targetNpFlags?.automationSource
    && creditKeys.some(k => (existingNpFlags[k] ?? null) !== (targetNpFlags[k] ?? null));
  if (creditChanged) {
    state.changes.push({ category: "mechanics", path: "flags.neptunium.automationSource", label: "mechanics-source",
      sourceChange: { from: mechanicsCredit(existingNpFlags), to: mechanicsCredit(targetNpFlags) } });
    if (state.applyMechanics) state.appliedPaths.push("flags.neptunium.automationSource");
  }
  const languageChanged = hasOrigin && targetNpFlags?.textLanguage && existingNpFlags.textLanguage !== targetNpFlags.textLanguage;
  if (languageChanged) {
    state.changes.push({ category: "text", path: "flags.neptunium.textLanguage", label: "textLanguage" });
    if (state.applyText) state.appliedPaths.push("flags.neptunium.textLanguage");
  }
  const claim = !isEmbedded && !hasOrigin && targetNpFlags?.schemaVersion === 1 && mode === "full" && !externalTakeover.detected;
  if (claim) state.appliedPaths.push("flags.neptunium");
  if (targetNpFlags && (hasContentUpdates || state.appliedPaths.length)) {
    const complete = mode === "full" && !externalTakeover.detected;
    const section = isEmbedded && targetNpFlags.section && !targetNpFlags.schemaVersion;
    if (hasOrigin || claim || (section && (complete || existingNpFlags?.section))) {
      // Start partial refreshes from the live origin: a visual update must not migrate the
      // snapshot, pairing, names or mechanism credits. Only a full refresh adopts a whole origin.
      const next = structuredClone(complete ? targetNpFlags : existingNpFlags ?? {});
      if (!complete && state.applyText) {
        for (const key of ["englishName", "chineseName", "rawEnglishName", "textLanguage"]) {
          if (Object.hasOwn(targetNpFlags, key)) next[key] = targetNpFlags[key];
        }
      }
      if (hasOrigin && state.applyMechanics) {
        for (const key of [...creditKeys, "degraded", "degradationReasons"]) {
          if (Object.hasOwn(targetNpFlags, key)) next[key] = structuredClone(targetNpFlags[key]);
          else if (Object.hasOwn(existingNpFlags, key)) {
            delete next[key]; // Omission alone does not remove the stale credit in Foundry's recursive merge.
            next[`-=${key}`] = null;
          }
        }
      }
      delete next.appliedVisuals;
      if (Object.keys(state.appliedVisuals).length) next.appliedVisuals = state.appliedVisuals;
      if (artDocument && state.applyVisual && targetNpFlags.appliedVisuals) next.srdSourceUuid = state.artDonor;
      state.documentUpdate["flags.neptunium"] = next;
    } else if (state.applyVisual && Object.keys(state.appliedVisuals).length) {
      // A partial refresh of a Truesight peer must not claim unadopted text or mechanics.
      state.documentUpdate["flags.neptunium.appliedVisuals"] = state.appliedVisuals;
    }
  }

  return { snapshotMismatch, conversionHashMismatch };
}

/**
 * Plan and compare an `Item` (either top-level World Item or Actor-owned embedded Item).
 * @param {Record<string, unknown>} existing
 * @param {Record<string, unknown>} target
 * @param {WorldRefreshMode} mode
 * @param {{ isEmbedded?: boolean, protectedModules?: string[] }} [options]
 */
function evaluateItemRefresh(existing, target, mode, options = {}) {
  const existingSystem = isPlainObject(existing.system) ? existing.system : {};
  const targetSystem = isPlainObject(target.system) ? target.system : {};
  const state = createEvalState(existing, target, mode, options.protectedModules);
  const {
    existingFlags,
    targetFlags,
    externalTakeover,
    changes,
    preservedCustomizations,
    skippedReasons,
    documentUpdate,
    appliedPaths,
    applyText,
    applyMechanics,
  } = state;
  let effectsOps = createEmptyEmbeddedOps();

  // 1. Text dimension: name & system.description.value
  const existingName = normalizeTextValue(existing.name);
  const targetName = normalizeTextValue(target.name);
  if (targetName && existingName !== targetName) {
    if (externalTakeover.protectEnglishName) {
      pushUnique(preservedCustomizations, "cpr-english-name");
      pushUnique(skippedReasons, "cpr-english-name-protected");
    } else {
      changes.push({ path: "name", category: "text", label: "name" });
      if (applyText) {
        documentUpdate.name = target.name;
        appliedPaths.push("name");
      }
    }
  }

  const existingDescObj = isPlainObject(existingSystem.description) ? existingSystem.description : {};
  const targetDescObj = isPlainObject(targetSystem.description) ? targetSystem.description : {};
  const existingDesc = normalizeHtmlValue(existingDescObj.value);
  const targetDesc = normalizeHtmlValue(targetDescObj.value);
  if (existingDesc !== targetDesc) {
    changes.push({ path: "system.description.value", category: "text", label: "description" });
    if (applyText) {
      documentUpdate["system.description.value"] = typeof targetDescObj.value === "string" ? targetDescObj.value : "";
      appliedPaths.push("system.description.value");
    }
  }

  // Preserve GM / unidentified / custom chat notes
  if (normalizeHtmlValue(existingDescObj.chat) && normalizeHtmlValue(existingDescObj.chat) !== normalizeHtmlValue(targetDescObj.chat)) {
    pushUnique(preservedCustomizations, "custom-notes");
  }
  const existingUnid = isPlainObject(existingSystem.unidentified) ? existingSystem.unidentified : null;
  if (existingUnid && normalizeHtmlValue(existingUnid.description)) {
    pushUnique(preservedCustomizations, "unidentified-notes");
  }

  // Record preserved runtime state on items (equipped / attuned / quantity / class levels)
  if (existingSystem.equipped === true) pushUnique(preservedCustomizations, "runtime-equipped");
  if (existingSystem.attuned === true) pushUnique(preservedCustomizations, "runtime-attuned");
  if (typeof existingSystem.quantity === "number" && existingSystem.quantity !== (typeof targetSystem.quantity === "number" ? targetSystem.quantity : 1)) {
    pushUnique(preservedCustomizations, "runtime-quantity");
  }
  if (existing.type === "class" && typeof existingSystem.levels === "number" && existingSystem.levels > 1) {
    pushUnique(preservedCustomizations, "class-levels");
  }

  // 2. Visual dimension: last-applied image or an untracked placeholder
  evaluateVisualImageField(state, existing.img, target.img, "img", "img", "custom-portrait");

  // 3. Mechanics dimension: core system fields, uses, hd, activities, advancement, effects, riders
  const recordProtectedExternalMechanics = () => {
    for (const modId of externalTakeover.modules) {
      pushUnique(skippedReasons, `external-automation-protected:${modId}`);
    }
  };

  const itemDocType = typeof existing.type === "string" && existing.type
    ? existing.type
    : (typeof target.type === "string" ? target.type : "");
  for (const [sysKey, targetVal] of Object.entries(targetSystem)) {
    if (ITEM_TEXT_SYSTEM_KEYS.has(sysKey) || ITEM_PRESERVED_STATE_KEYS.has(sysKey) || ITEM_SPECIAL_MECHANICS_KEYS.has(sysKey)) {
      continue;
    }
    // dnd5e 5.3.x only persists `system.requirements` on `feat` items (stripped on weapon/equipment/consumable/etc.).
    if (sysKey === "requirements" && itemDocType && itemDocType !== "feat") {
      continue;
    }
    if (targetVal === undefined) continue;
    const existingVal = existingSystem[sysKey];
    if (!matchesTargetSubset(existingVal, targetVal, sysKey)) {
      if (externalTakeover.protectMechanics) {
        recordProtectedExternalMechanics();
      } else {
        changes.push({ path: `system.${sysKey}`, category: "mechanics", label: sysKey });
        if (applyMechanics) {
          documentUpdate[`system.${sysKey}`] = structuredClone(targetVal);
          appliedPaths.push(`system.${sysKey}`);
        }
      }
    }
  }

  // Class hit dice (`system.hd`): update denomination while preserving `spent`
  if (isPlainObject(targetSystem.hd)) {
    const existingHd = isPlainObject(existingSystem.hd) ? existingSystem.hd : {};
    const targetHdCmp = structuredClone(targetSystem.hd);
    delete targetHdCmp.spent;
    if (typeof existingHd.spent === "number" && existingHd.spent > 0) {
      pushUnique(preservedCustomizations, "class-hd-spent");
    }
    if (!matchesTargetSubset(existingHd, targetHdCmp, "hd")) {
      if (externalTakeover.protectMechanics) {
        recordProtectedExternalMechanics();
      } else {
        changes.push({ path: "system.hd", category: "mechanics", label: "hd" });
        if (applyMechanics) {
          const nextHd = structuredClone(targetSystem.hd);
          if (typeof existingHd.spent === "number" && Number.isFinite(existingHd.spent)) {
            nextHd.spent = existingHd.spent;
          }
          documentUpdate["system.hd"] = nextHd;
          appliedPaths.push("system.hd");
        }
      }
    }
  }

  // Uses (`system.uses`): preserve & clamp `spent`
  if (isPlainObject(targetSystem.uses)) {
    const usesPlan = planUsesUpdate(existingSystem.uses, targetSystem.uses, preservedCustomizations);
    if (usesPlan.changed && usesPlan.nextUses) {
      if (externalTakeover.protectMechanics) {
        recordProtectedExternalMechanics();
      } else {
        changes.push({ path: "system.uses", category: "mechanics", label: "uses" });
        if (applyMechanics) {
          documentUpdate["system.uses"] = usesPlan.nextUses;
          appliedPaths.push("system.uses");
        }
      }
    }
  }

  // Advancement (`system.advancement`): preserve applied `value`
  if (targetSystem.advancement !== undefined) {
    const advPlan = planAdvancementUpdate(existingSystem.advancement, targetSystem.advancement, preservedCustomizations);
    if (advPlan.changed) {
      if (externalTakeover.protectMechanics) {
        recordProtectedExternalMechanics();
      } else {
        changes.push({ path: "system.advancement", category: "mechanics", label: "advancement" });
        if (applyMechanics) {
          documentUpdate["system.advancement"] = advPlan.nextValue;
          appliedPaths.push("system.advancement");
        }
      }
    }
  }

  // Activities (`system.activities`): protected when external automation took over
  if (targetSystem.activities !== undefined || existingSystem.activities !== undefined) {
    const actPlan = planActivitiesUpdate(existingSystem.activities, targetSystem.activities, preservedCustomizations);
    if (actPlan.changed && actPlan.patch) {
      if (externalTakeover.protectMechanics) {
        recordProtectedExternalMechanics();
      } else {
        changes.push({ path: "system.activities", category: "mechanics", label: "activities" });
        if (applyMechanics) {
          documentUpdate["system.activities"] = actPlan.patch;
          appliedPaths.push("system.activities");
        }
      }
    }
  }

  // Effects (`effects`): protected when external automation took over
  const effPlan = planEffectsUpdate(existing.effects, target.effects);
  if (effPlan.changed) {
    if (externalTakeover.protectMechanics) {
      recordProtectedExternalMechanics();
    } else {
      changes.push({ path: "effects", category: "mechanics", label: "effects" });
      if (applyMechanics) {
        effectsOps = effPlan.ops;
        appliedPaths.push("effects");
      }
    }
  }

  // dnd5e riders flag (`flags.dnd5e.riders`): only touch when not under external automation takeover
  const targetDnd5eFlags = isPlainObject(targetFlags.dnd5e) ? targetFlags.dnd5e : null;
  if (targetDnd5eFlags && targetDnd5eFlags.riders !== undefined && !externalTakeover.protectMechanics) {
    const existingDnd5eFlags = isPlainObject(existingFlags.dnd5e) ? existingFlags.dnd5e : {};
    if (!matchesTargetSubset(existingDnd5eFlags.riders, targetDnd5eFlags.riders, "riders")) {
      changes.push({ path: "flags.dnd5e.riders", category: "mechanics", label: "riders" });
      if (applyMechanics) {
        documentUpdate["flags.dnd5e.riders"] = structuredClone(targetDnd5eFlags.riders);
        appliedPaths.push("flags.dnd5e.riders");
      }
    }
  }

  // Update `flags.neptunium` when applying changes (or claiming/updating top-level Neptunium metadata)
  const hasContentUpdates = Object.keys(documentUpdate).length > 0 || hasEmbeddedOps(effectsOps);
  const { snapshotMismatch, conversionHashMismatch } = finalizeNeptuniumFlags(state, mode, hasContentUpdates, Boolean(options.isEmbedded));

  return {
    changes,
    preservedCustomizations,
    skippedReasons,
    externalTakeover,
    snapshotMismatch,
    conversionHashMismatch,
    documentUpdate,
    effectsOps,
    artDonor: state.artDonor,
    appliedPaths,
  };
}

/**
 * Plan and compare an `Actor` (NPC + embedded items + effects + portrait/token + GM biography + runtime HP).
 * @param {Record<string, unknown>} existing
 * @param {Record<string, unknown>} target
 * @param {WorldRefreshMode} mode
 * @param {{ overwriteBiography?: boolean }} [options]
 */
function evaluateActorRefresh(existing, target, mode, options = {}) {
  const existingSystem = isPlainObject(existing.system) ? existing.system : {};
  const targetSystem = isPlainObject(target.system) ? target.system : {};
  const state = createEvalState(existing, target, mode);
  const {
    externalTakeover,
    changes,
    preservedCustomizations,
    skippedReasons,
    documentUpdate,
    appliedPaths,
    applyText,
    applyMechanics,
  } = state;
  let effectsOps = createEmptyEmbeddedOps();
  const embeddedItemOps = createEmptyEmbeddedOps();

  // 1. Name & prototypeToken.name sync (only sync token name when it matched existing actor name)
  const existingName = normalizeTextValue(existing.name);
  const targetName = normalizeTextValue(target.name);
  const existingToken = isPlainObject(existing.prototypeToken) ? existing.prototypeToken : {};
  const targetToken = isPlainObject(target.prototypeToken) ? target.prototypeToken : {};
  const existingTokenName = normalizeTextValue(existingToken.name);

  if (existingTokenName && existingName && existingTokenName !== existingName) {
    pushUnique(preservedCustomizations, "custom-token");
  }

  if (targetName && existingName !== targetName) {
    if (externalTakeover.protectEnglishName) {
      pushUnique(preservedCustomizations, "cpr-english-name");
      pushUnique(skippedReasons, "cpr-english-name-protected");
    } else {
      changes.push({ path: "name", category: "text", label: "name" });
      if (applyText) {
        documentUpdate.name = target.name;
        appliedPaths.push("name");
        if (!existingTokenName || existingTokenName === existingName) {
          documentUpdate["prototypeToken.name"] = target.name;
          appliedPaths.push("prototypeToken.name");
        }
      }
    }
  }

  // 2. Portrait & Token texture preservation
  evaluateVisualImageField(state, existing.img, target.img, "img", "img", "custom-portrait");
  evaluateVisualImageField(
    state,
    isPlainObject(existingToken.texture) ? existingToken.texture.src : "",
    isPlainObject(targetToken.texture) ? targetToken.texture.src : "",
    "prototypeToken.texture.src",
    "token",
    "custom-token",
  );

  // 3. Details: alignment & GM-safe biography
  const existingDetails = isPlainObject(existingSystem.details) ? existingSystem.details : {};
  const targetDetails = isPlainObject(targetSystem.details) ? targetSystem.details : {};

  if (normalizeTextValue(existingDetails.alignment) !== normalizeTextValue(targetDetails.alignment)) {
    changes.push({ path: "system.details.alignment", category: "text", label: "alignment" });
    if (applyText) {
      documentUpdate["system.details.alignment"] = typeof targetDetails.alignment === "string" ? targetDetails.alignment : "";
      appliedPaths.push("system.details.alignment");
    }
  }

  const existingBio = isPlainObject(existingDetails.biography) ? existingDetails.biography : {};
  const targetBio = isPlainObject(targetDetails.biography) ? targetDetails.biography : {};
  const existingBioVal = normalizeHtmlValue(existingBio.value);
  const targetBioVal = normalizeHtmlValue(targetBio.value);
  if (normalizeHtmlValue(existingBio.public)) {
    pushUnique(preservedCustomizations, "custom-biography");
  }
  if (existingBioVal !== targetBioVal) {
    if (existingBioVal && !options.overwriteBiography) {
      pushUnique(preservedCustomizations, "custom-biography");
    } else if (targetBioVal) {
      changes.push({ path: "system.details.biography.value", category: "text", label: "biography" });
      if (applyText) {
        documentUpdate["system.details.biography.value"] = typeof targetBio.value === "string" ? targetBio.value : "";
        appliedPaths.push("system.details.biography.value");
      }
    }
  }

  // Mechanical details (`type`, `cr`; dnd5e 5.3.x NPCData strips `details.spellLevel` in favor of `attributes.spell.level`)
  for (const detailKey of ["type", "cr"]) {
    if (targetDetails[detailKey] === undefined) continue;
    if (!matchesTargetSubset(existingDetails[detailKey], targetDetails[detailKey], detailKey)) {
      changes.push({ path: `system.details.${detailKey}`, category: "mechanics", label: detailKey });
      if (applyMechanics) {
        documentUpdate[`system.details.${detailKey}`] = structuredClone(targetDetails[detailKey]);
        appliedPaths.push(`system.details.${detailKey}`);
      }
    }
  }

  // 4. Core mechanical Actor system blocks (dnd5e 5.3.x NPCData has no persisted `system.identifier`)
  for (const sysKey of ["source", "abilities", "skills", "traits"]) {
    const targetVal = targetSystem[sysKey];
    if (targetVal === undefined) continue;
    if (!matchesTargetSubset(existingSystem[sysKey], targetVal, sysKey)) {
      changes.push({ path: `system.${sysKey}`, category: "mechanics", label: sysKey });
      if (applyMechanics) {
        documentUpdate[`system.${sysKey}`] = structuredClone(targetVal);
        appliedPaths.push(`system.${sysKey}`);
      }
    }
  }

  // 5. Attributes (`ac`, `init`, `movement`, `senses`, `spellcasting`, `spell`, `concentration`, and HP with wounded-HP protection)
  const existingAttrs = isPlainObject(existingSystem.attributes) ? existingSystem.attributes : {};
  const targetAttrs = isPlainObject(targetSystem.attributes) ? targetSystem.attributes : {};

  for (const attrKey of ["ac", "init", "movement", "senses", "spellcasting", "spell", "concentration"]) {
    if (targetAttrs[attrKey] === undefined) continue;
    if (!matchesTargetSubset(existingAttrs[attrKey], targetAttrs[attrKey], attrKey)) {
      changes.push({ path: `system.attributes.${attrKey}`, category: "mechanics", label: attrKey });
      if (applyMechanics) {
        documentUpdate[`system.attributes.${attrKey}`] = structuredClone(targetAttrs[attrKey]);
        appliedPaths.push(`system.attributes.${attrKey}`);
      }
    }
  }

  if (isPlainObject(targetAttrs.hp)) {
    const existingHp = isPlainObject(existingAttrs.hp) ? existingAttrs.hp : {};
    const existingMax = typeof existingHp.max === "number" && Number.isFinite(existingHp.max) ? existingHp.max : null;
    const existingVal = typeof existingHp.value === "number" && Number.isFinite(existingHp.value) ? existingHp.value : null;
    const targetMax = typeof targetAttrs.hp.max === "number" && Number.isFinite(targetAttrs.hp.max) ? targetAttrs.hp.max : 10;
    const targetFormula = typeof targetAttrs.hp.formula === "string" ? targetAttrs.hp.formula : "";

    const isWounded = existingMax !== null && existingVal !== null && existingVal !== existingMax;
    if (isWounded || (typeof existingHp.temp === "number" && existingHp.temp > 0) || (typeof existingHp.tempmax === "number" && existingHp.tempmax !== 0)) {
      pushUnique(preservedCustomizations, "runtime-hp");
    }

    const hpChanged = existingMax !== targetMax || normalizeTextValue(existingHp.formula) !== normalizeTextValue(targetFormula);
    if (hpChanged) {
      changes.push({ path: "system.attributes.hp", category: "mechanics", label: "hp" });
      if (applyMechanics) {
        documentUpdate["system.attributes.hp.max"] = targetMax;
        documentUpdate["system.attributes.hp.formula"] = targetFormula;
        if (!isWounded) {
          documentUpdate["system.attributes.hp.value"] = targetMax;
        } else if (existingVal !== null && existingVal > targetMax) {
          documentUpdate["system.attributes.hp.value"] = targetMax;
        }
        appliedPaths.push("system.attributes.hp");
      }
    }
  }

  // 6. Resources (`legact`, `legres`, `lair`) preserving spent/remaining counts
  if (isPlainObject(targetSystem.resources)) {
    const existingRes = isPlainObject(existingSystem.resources) ? existingSystem.resources : {};
    for (const resKey of ["legact", "legres"]) {
      const targetSlot = isPlainObject(targetSystem.resources[resKey]) ? targetSystem.resources[resKey] : null;
      if (!targetSlot) continue;
      const existingSlot = isPlainObject(existingRes[resKey]) ? existingRes[resKey] : {};
      const targetMax = typeof targetSlot.max === "number" ? targetSlot.max : 0;
      const existingMax = typeof existingSlot.max === "number" ? existingSlot.max : 0;
      if (existingMax !== targetMax) {
        changes.push({ path: `system.resources.${resKey}`, category: "mechanics", label: resKey });
        if (applyMechanics) {
          documentUpdate[`system.resources.${resKey}.max`] = targetMax;
          const existingVal = typeof existingSlot.value === "number" ? existingSlot.value : existingMax;
          documentUpdate[`system.resources.${resKey}.value`] = existingVal === existingMax
            ? targetMax
            : Math.min(existingVal, targetMax);
          appliedPaths.push(`system.resources.${resKey}`);
        }
      }
    }
    if (isPlainObject(targetSystem.resources.lair)) {
      const existingLair = isPlainObject(existingRes.lair) ? existingRes.lair : {};
      const targetLairCmp = {
        value: targetSystem.resources.lair.value,
        initiative: targetSystem.resources.lair.initiative,
      };
      if (!matchesTargetSubset(existingLair, targetLairCmp, "lair")) {
        changes.push({ path: "system.resources.lair", category: "mechanics", label: "lair" });
        if (applyMechanics) {
          documentUpdate["system.resources.lair.value"] = targetSystem.resources.lair.value;
          documentUpdate["system.resources.lair.initiative"] = targetSystem.resources.lair.initiative;
          appliedPaths.push("system.resources.lair");
        }
      }
    }
  }

  // 7. Spell slots (`system.spells`): compare persisted `override` (dnd5e 5.3.x strips derived `max`),
  // never mutate `override: null` into `0`, and preserve spent slot counts cleanly.
  if (isPlainObject(targetSystem.spells)) {
    const existingSpells = isPlainObject(existingSystem.spells) ? existingSystem.spells : {};
    for (const [slotKey, targetSlot] of Object.entries(targetSystem.spells)) {
      if (slotKey === "spell0" || !isPlainObject(targetSlot)) continue;
      const existingSlot = isPlainObject(existingSpells[slotKey]) ? existingSpells[slotKey] : {};
      const targetOverride = typeof targetSlot.override === "number" && Number.isFinite(targetSlot.override)
        ? targetSlot.override
        : null;
      const existingOverride = typeof existingSlot.override === "number" && Number.isFinite(existingSlot.override)
        ? existingSlot.override
        : null;
      if (existingOverride !== targetOverride) {
        changes.push({ path: `system.spells.${slotKey}`, category: "mechanics", label: slotKey });
        if (applyMechanics) {
          documentUpdate[`system.spells.${slotKey}.override`] = targetOverride;
          if (targetOverride !== null) {
            const existingVal = typeof existingSlot.value === "number" ? existingSlot.value : existingOverride;
            documentUpdate[`system.spells.${slotKey}.value`] = (existingVal === null || existingVal === existingOverride)
              ? targetOverride
              : Math.min(existingVal, targetOverride);
          } else if (typeof existingSlot.value === "number" && existingSlot.value !== 0) {
            documentUpdate[`system.spells.${slotKey}.value`] = 0;
          }
          appliedPaths.push(`system.spells.${slotKey}`);
        }
      }
    }
  }

  // 8. Actor Effects
  const effPlan = planEffectsUpdate(existing.effects, target.effects);
  if (effPlan.changed) {
    if (externalTakeover.protectMechanics) {
      for (const modId of externalTakeover.modules) {
        pushUnique(skippedReasons, `external-automation-protected:${modId}`);
      }
    } else {
      changes.push({ path: "effects", category: "mechanics", label: "effects" });
      if (applyMechanics) {
        effectsOps = effPlan.ops;
        appliedPaths.push("effects");
      }
    }
  }

  // 9. Embedded NPC Items (actions / traits / spells) — preserve GM-added custom items!
  /** @type {Record<string, WorldRefreshEmbeddedOps>} */
  const embeddedItemEffectsOps = {};
  const existingItems = normalizeEmbeddedArray(existing.items);
  const targetItems = normalizeEmbeddedArray(target.items);

  /** @type {Map<string, Record<string, unknown>>} */
  const existingItemById = new Map();
  /** @type {Map<string, Record<string, unknown>>} */
  const existingItemByIdent = new Map();
  /** @type {Map<string, Record<string, unknown>>} */
  const existingItemByName = new Map();

  for (const item of existingItems) {
    const id = typeof item._id === "string" ? item._id : "";
    if (id) existingItemById.set(id, item);
    const type = typeof item.type === "string" ? item.type : "";
    const sys = isPlainObject(item.system) ? item.system : {};
    const ident = typeof sys.identifier === "string" ? sys.identifier.trim().toLowerCase() : "";
    if (type && ident && !existingItemByIdent.has(`${type}|${ident}`)) {
      existingItemByIdent.set(`${type}|${ident}`, item);
    }
    const nm = normalizeKeyPart(item.name);
    if (type && nm && !existingItemByName.has(`${type}|${nm}`)) {
      existingItemByName.set(`${type}|${nm}`, item);
    }
  }

  /** @type {Set<string>} */
  const matchedItemIds = new Set();

  for (const targetItem of targetItems) {
    const tId = typeof targetItem._id === "string" ? targetItem._id : "";
    const tType = typeof targetItem.type === "string" ? targetItem.type : "";
    const tSys = isPlainObject(targetItem.system) ? targetItem.system : {};
    const tIdent = typeof tSys.identifier === "string" ? tSys.identifier.trim().toLowerCase() : "";
    const tName = normalizeKeyPart(targetItem.name);

    const existingItem = (tId ? existingItemById.get(tId) : null)
      ?? (tType && tIdent ? existingItemByIdent.get(`${tType}|${tIdent}`) : null)
      ?? (tType && tName ? existingItemByName.get(`${tType}|${tName}`) : null)
      ?? null;

    if (!existingItem) {
      const label = typeof targetItem.name === "string" ? targetItem.name : (tId || "item");
      changes.push({ path: `items.+${tId || label}`, category: "mechanics", label });
      if (applyMechanics) {
        embeddedItemOps.create.push(structuredClone(targetItem));
        if (state.applyVisual) {
          const flags = isPlainObject(targetItem.flags) ? targetItem.flags.neptunium : null;
          const img = isPlainObject(flags) && isPlainObject(flags.appliedVisuals) ? flags.appliedVisuals.img : null;
          if (isPlainObject(img) && typeof img.uuid === "string" && img.uuid.startsWith("Compendium.")) state.artDonor ??= img.uuid;
        }
        appliedPaths.push(`items.+${tId || label}`);
      }
      continue;
    }

    const eId = typeof existingItem._id === "string" ? existingItem._id : "";
    if (eId) matchedItemIds.add(eId);

    const subEval = evaluateItemRefresh(existingItem, targetItem, mode, { isEmbedded: true, protectedModules: externalTakeover.modules });
    state.artDonor ??= subEval.artDonor;
    for (const c of subEval.changes) {
      changes.push({
        ...c,
        path: `items.${eId || tId}.${c.path}`,
        label: `${String(existingItem.name ?? targetItem.name ?? "")}: ${c.label}`,
      });
    }
    for (const p of subEval.preservedCustomizations) {
      pushUnique(preservedCustomizations, p);
    }
    for (const s of subEval.skippedReasons) {
      pushUnique(skippedReasons, s);
    }
    if (Object.keys(subEval.documentUpdate).length > 0 && eId) {
      embeddedItemOps.update.push({
        _id: eId,
        ...subEval.documentUpdate,
      });
      appliedPaths.push(`items.${eId}`);
    }
    if (hasEmbeddedOps(subEval.effectsOps) && eId) {
      embeddedItemEffectsOps[eId] = subEval.effectsOps;
      appliedPaths.push(`items.${eId}.effects`);
    }
  }

  for (const existingItem of existingItems) {
    const eId = typeof existingItem._id === "string" ? existingItem._id : "";
    if (eId && !matchedItemIds.has(eId)) {
      pushUnique(preservedCustomizations, "custom-embedded-items");
    }
  }

  const hasContentUpdates = Object.keys(documentUpdate).length > 0
    || hasEmbeddedOps(effectsOps)
    || hasEmbeddedOps(embeddedItemOps)
    || Object.keys(embeddedItemEffectsOps).length > 0;
  const { snapshotMismatch, conversionHashMismatch } = finalizeNeptuniumFlags(state, mode, hasContentUpdates);

  return {
    changes,
    preservedCustomizations,
    skippedReasons,
    externalTakeover,
    snapshotMismatch,
    conversionHashMismatch,
    documentUpdate,
    effectsOps,
    embeddedItemOps,
    embeddedItemEffectsOps,
    appliedPaths,
  };
}

/**
 * Plan and compare a `RollTable` (top-level metadata + embedded `TableResult` rows).
 * @param {Record<string, unknown>} existing
 * @param {Record<string, unknown>} target
 * @param {WorldRefreshMode} mode
 */
function evaluateRollTableRefresh(existing, target, mode) {
  const state = createEvalState(existing, target, mode);
  const {
    externalTakeover,
    changes,
    preservedCustomizations,
    skippedReasons,
    documentUpdate,
    appliedPaths,
    applyText,
    applyMechanics,
  } = state;
  const tableResultOps = createEmptyEmbeddedOps();

  if (normalizeTextValue(existing.name) !== normalizeTextValue(target.name)) {
    changes.push({ path: "name", category: "text", label: "name" });
    if (applyText) {
      documentUpdate.name = target.name;
      appliedPaths.push("name");
    }
  }

  if (normalizeHtmlValue(existing.description) !== normalizeHtmlValue(target.description)) {
    changes.push({ path: "description", category: "text", label: "description" });
    if (applyText) {
      documentUpdate.description = typeof target.description === "string" ? target.description : "";
      appliedPaths.push("description");
    }
  }

  evaluateVisualImageField(state, existing.img, target.img, "img", "img", "custom-portrait");

  for (const mechKey of ["formula", "replacement", "displayRoll"]) {
    if (target[mechKey] === undefined) continue;
    if (!matchesTargetSubset(existing[mechKey], target[mechKey], mechKey)) {
      changes.push({ path: mechKey, category: "mechanics", label: mechKey });
      if (applyMechanics) {
        documentUpdate[mechKey] = target[mechKey];
        appliedPaths.push(mechKey);
      }
    }
  }

  const existingResults = normalizeEmbeddedArray(existing.results);
  const targetResults = normalizeEmbeddedArray(target.results);

  /** @type {Map<string, Record<string, unknown>>} */
  const existingById = new Map();
  /** @type {Map<string, Record<string, unknown>>} */
  const existingByRange = new Map();
  for (const row of existingResults) {
    const id = typeof row._id === "string" ? row._id : "";
    if (id) existingById.set(id, row);
    if (Array.isArray(row.range) && row.range.length === 2) {
      const rk = `${row.range[0]}-${row.range[1]}`;
      if (!existingByRange.has(rk)) existingByRange.set(rk, row);
    }
  }

  /** @type {Set<string>} */
  const matchedIds = new Set();

  for (let i = 0; i < targetResults.length; i += 1) {
    const tRow = targetResults[i];
    const tId = typeof tRow._id === "string" ? tRow._id : "";
    const tRangeKey = Array.isArray(tRow.range) && tRow.range.length === 2 ? `${tRow.range[0]}-${tRow.range[1]}` : "";
    const eRow = (tId ? existingById.get(tId) : null)
      ?? (tRangeKey ? existingByRange.get(tRangeKey) : null)
      ?? (i < existingResults.length && !matchedIds.has(String(existingResults[i]._id ?? "")) ? existingResults[i] : null)
      ?? null;

    if (!eRow) {
      changes.push({ path: `results.+${i}`, category: "mechanics", label: `result #${i + 1}` });
      if (applyMechanics) {
        tableResultOps.create.push(structuredClone(tRow));
        appliedPaths.push(`results.+${i}`);
      }
      continue;
    }

    const eId = typeof eRow._id === "string" ? eRow._id : "";
    if (eId) matchedIds.add(eId);

    /** @type {Record<string, unknown>} */
    const rowPatch = {};
    if (normalizeHtmlValue(eRow.name) !== normalizeHtmlValue(tRow.name)) {
      changes.push({ path: `results.${eId || i}.name`, category: "text", label: `result #${i + 1} name` });
      if (applyText) rowPatch.name = tRow.name;
    }
    if (normalizeHtmlValue(eRow.description) !== normalizeHtmlValue(tRow.description)) {
      changes.push({ path: `results.${eId || i}.description`, category: "text", label: `result #${i + 1} text` });
      if (applyText) rowPatch.description = tRow.description;
    }
    if (!matchesTargetSubset(eRow.range, tRow.range, "range")) {
      changes.push({ path: `results.${eId || i}.range`, category: "mechanics", label: `result #${i + 1} range` });
      if (applyMechanics) rowPatch.range = structuredClone(tRow.range);
    }
    if (!matchesTargetSubset(eRow.weight, tRow.weight, "weight")) {
      changes.push({ path: `results.${eId || i}.weight`, category: "mechanics", label: `result #${i + 1} weight` });
      if (applyMechanics) rowPatch.weight = tRow.weight;
    }

    if (eRow.drawn === true) pushUnique(preservedCustomizations, "table-drawn-state");

    if (Object.keys(rowPatch).length > 0 && eId) {
      tableResultOps.update.push({ _id: eId, ...rowPatch });
      appliedPaths.push(`results.${eId}`);
    }
  }

  for (const eRow of existingResults) {
    const eId = typeof eRow._id === "string" ? eRow._id : "";
    if (eId && !matchedIds.has(eId)) {
      changes.push({ path: `results.-${eId}`, category: "mechanics", label: "removed result" });
      if (applyMechanics) {
        tableResultOps.deleteIds.push(eId);
        appliedPaths.push(`results.-${eId}`);
      }
    }
  }

  const hasContentUpdates = Object.keys(documentUpdate).length > 0 || hasEmbeddedOps(tableResultOps);
  const { snapshotMismatch, conversionHashMismatch } = finalizeNeptuniumFlags(state, mode, hasContentUpdates);

  return {
    changes,
    preservedCustomizations,
    skippedReasons,
    externalTakeover,
    snapshotMismatch,
    conversionHashMismatch,
    documentUpdate,
    tableResultOps,
    appliedPaths,
  };
}

/**
 * Plan and compare a `JournalEntry` (top-level name + embedded `JournalEntryPage` text pages, preserving extra GM pages).
 * @param {Record<string, unknown>} existing
 * @param {Record<string, unknown>} target
 * @param {WorldRefreshMode} mode
 */
function evaluateJournalRefresh(existing, target, mode) {
  const state = createEvalState(existing, target, mode);
  const {
    externalTakeover,
    changes,
    preservedCustomizations,
    skippedReasons,
    documentUpdate,
    appliedPaths,
    applyText,
  } = state;
  const journalPageOps = createEmptyEmbeddedOps();

  if (normalizeTextValue(existing.name) !== normalizeTextValue(target.name)) {
    changes.push({ path: "name", category: "text", label: "name" });
    if (applyText) {
      documentUpdate.name = target.name;
      appliedPaths.push("name");
    }
  }

  const existingPages = normalizeEmbeddedArray(existing.pages);
  const targetPages = normalizeEmbeddedArray(target.pages);

  /** @type {Map<string, Record<string, unknown>>} */
  const existingById = new Map();
  /** @type {Map<string, Record<string, unknown>>} */
  const existingByName = new Map();
  for (const page of existingPages) {
    const id = typeof page._id === "string" ? page._id : "";
    if (id) existingById.set(id, page);
    const nm = normalizeKeyPart(page.name);
    if (nm && !existingByName.has(nm)) existingByName.set(nm, page);
  }

  /** @type {Set<string>} */
  const matchedIds = new Set();

  for (let i = 0; i < targetPages.length; i += 1) {
    const tPage = targetPages[i];
    const tId = typeof tPage._id === "string" ? tPage._id : "";
    const tName = normalizeKeyPart(tPage.name);
    const ePage = (tId ? existingById.get(tId) : null)
      ?? (tName ? existingByName.get(tName) : null)
      ?? (targetPages.length === 1 && existingPages.length >= 1 && i === 0 ? existingPages[0] : null)
      ?? null;

    if (!ePage) {
      changes.push({ path: `pages.+${i}`, category: "text", label: `page #${i + 1}` });
      if (applyText) {
        journalPageOps.create.push(structuredClone(tPage));
        appliedPaths.push(`pages.+${i}`);
      }
      continue;
    }

    const eId = typeof ePage._id === "string" ? ePage._id : "";
    if (eId) matchedIds.add(eId);

    const eTextObj = isPlainObject(ePage.text) ? ePage.text : {};
    const tTextObj = isPlainObject(tPage.text) ? tPage.text : {};
    /** @type {Record<string, unknown>} */
    const pagePatch = {};
    if (normalizeHtmlValue(ePage.name) !== normalizeHtmlValue(tPage.name)) {
      changes.push({ path: `pages.${eId || i}.name`, category: "text", label: `page #${i + 1} title` });
      if (applyText) pagePatch.name = tPage.name;
    }
    if (normalizeHtmlValue(eTextObj.content) !== normalizeHtmlValue(tTextObj.content)) {
      changes.push({ path: `pages.${eId || i}.text.content`, category: "text", label: `page #${i + 1} content` });
      if (applyText) pagePatch["text.content"] = typeof tTextObj.content === "string" ? tTextObj.content : "";
    }

    if (Object.keys(pagePatch).length > 0 && eId) {
      journalPageOps.update.push({ _id: eId, ...pagePatch });
      appliedPaths.push(`pages.${eId}`);
    }
  }

  // Never delete extra GM-added pages on a JournalEntry
  for (const ePage of existingPages) {
    const eId = typeof ePage._id === "string" ? ePage._id : "";
    if (eId && !matchedIds.has(eId)) {
      pushUnique(preservedCustomizations, "custom-journal-pages");
    }
  }

  const hasContentUpdates = Object.keys(documentUpdate).length > 0 || hasEmbeddedOps(journalPageOps);
  const { snapshotMismatch, conversionHashMismatch } = finalizeNeptuniumFlags(state, mode, hasContentUpdates);

  return {
    changes,
    preservedCustomizations,
    skippedReasons,
    externalTakeover,
    snapshotMismatch,
    conversionHashMismatch,
    documentUpdate,
    journalPageOps,
    appliedPaths,
  };
}

/**
 * Derive the canonical `WorldRefreshDiffStatus` from collected field changes.
 * @param {readonly WorldRefreshFieldChange[]} changes
 * @returns {{ status: WorldRefreshDiffStatus, textChanged: boolean, mechanicsChanged: boolean, visualChanged: boolean }}
 */
function summarizeChangeStatus(changes) {
  let textChanged = false;
  let mechanicsChanged = false;
  let visualChanged = false;

  for (const change of changes) {
    if (change.category === "text") textChanged = true;
    else if (change.category === "mechanics") mechanicsChanged = true;
    else if (change.category === "visual") visualChanged = true;
  }

  /** @type {WorldRefreshDiffStatus} */
  const status = [textChanged, mechanicsChanged, visualChanged].filter(Boolean).length > 1 ? "multiple-changed"
    : textChanged ? "text-changed" : mechanicsChanged ? "mechanics-changed" : visualChanged ? "visual-changed" : "up-to-date";

  return { status, textChanged, mechanicsChanged, visualChanged };
}

/**
 * Dispatch evaluation to the matching document-type handler and normalize common output fields.
 * @param {WorldRefreshDocumentName} documentName
 * @param {unknown} existingDoc
 * @param {unknown} targetDoc
 * @param {WorldRefreshMode} mode
 * @param {{ overwriteBiography?: boolean }} [options]
 */
function evaluateDocumentByName(documentName, existingDoc, targetDoc, mode, options = {}) {
  const existing = unwrapDocumentObject(existingDoc);
  const target = unwrapDocumentObject(targetDoc);
  const empty = createEmptyEmbeddedOps();
  /** @type {Record<string, WorldRefreshEmbeddedOps>} */
  const emptyItemEffects = {};
  if (documentName === "Actor") {
    const res = evaluateActorRefresh(existing, target, mode, options);
    return { ...res, tableResultOps: empty, journalPageOps: empty };
  }
  if (documentName === "RollTable") {
    const res = evaluateRollTableRefresh(existing, target, mode);
    return { ...res, effectsOps: empty, embeddedItemOps: empty, embeddedItemEffectsOps: emptyItemEffects, journalPageOps: empty };
  }
  if (documentName === "JournalEntry") {
    const res = evaluateJournalRefresh(existing, target, mode);
    return { ...res, effectsOps: empty, embeddedItemOps: empty, embeddedItemEffectsOps: emptyItemEffects, tableResultOps: empty };
  }
  const res = evaluateItemRefresh(existing, target, mode, { protectedModules: npcParentAutomationModules(existingDoc) });
  return { ...res, embeddedItemOps: empty, embeddedItemEffectsOps: emptyItemEffects, tableResultOps: empty, journalPageOps: empty };
}

/**
 * Compare an existing World Document against a freshly converted target document from the active snapshot.
 * Pure, side-effect-free, and safe to run during dry-run scanning.
 * @param {WorldRefreshDocumentName} documentName
 * @param {unknown} existingDoc
 * @param {unknown} targetDoc
 * @param {{ overwriteBiography?: boolean }} [options]
 * @returns {WorldRefreshComparison}
 */
export function compareWorldDocumentWithTarget(documentName, existingDoc, targetDoc, options = {}) {
  const res = evaluateDocumentByName(documentName, existingDoc, targetDoc, "full", options);
  const changes = res.externalTakeover.detected ? res.changes.filter(c => c.category === "text") : res.changes;
  return {
    ...summarizeChangeStatus(changes),
    snapshotMismatch: res.snapshotMismatch,
    conversionHashMismatch: res.conversionHashMismatch,
    changes,
    preservedCustomizations: res.preservedCustomizations,
    skippedReasons: res.skippedReasons,
    externalTakeover: res.externalTakeover,
  };
}

/**
 * Build a minimal, controlled Foundry V13 update plan for `existingDoc` against `targetDoc` in the chosen refresh mode
 * (`"text"`, `"mechanics"`, `"visual"`, or `"full"`), strictly preserving portraits, tokens, GM notes, sibling flags,
 * runtime character state, applied advancements, and external automation takeovers.
 * @param {WorldRefreshDocumentName} documentName
 * @param {unknown} existingDoc
 * @param {unknown} targetDoc
 * @param {WorldRefreshMode} mode
 * @param {{ overwriteBiography?: boolean }} [options]
 * @returns {WorldRefreshPlan}
 */
export function buildWorldDocumentRefreshPlan(documentName, existingDoc, targetDoc, mode, options = {}) {
  const res = evaluateDocumentByName(documentName, existingDoc, targetDoc, mode, options);
  const normalizedDocName = documentName === "Actor" || documentName === "RollTable" || documentName === "JournalEntry"
    ? documentName
    : "Item";

  // Never emit identity/placement keys in any top-level update payload
  delete res.documentUpdate._id;
  delete res.documentUpdate.folder;
  delete res.documentUpdate.sort;
  delete res.documentUpdate.ownership;

  const hasChanges = Object.keys(res.documentUpdate).length > 0
    || hasEmbeddedOps(res.effectsOps)
    || hasEmbeddedOps(res.embeddedItemOps)
    || Object.keys(res.embeddedItemEffectsOps).length > 0
    || hasEmbeddedOps(res.tableResultOps)
    || hasEmbeddedOps(res.journalPageOps);

  const skippedReasons = [...res.skippedReasons];
  if (!hasChanges && skippedReasons.length === 0) {
    skippedReasons.push(`no-changes-for-mode:${mode}`);
  }

  return {
    mode,
    documentName: normalizedDocName,
    hasChanges,
    documentUpdate: res.documentUpdate,
    effectsOps: res.effectsOps,
    embeddedItemOps: res.embeddedItemOps,
    embeddedItemEffectsOps: res.embeddedItemEffectsOps,
    tableResultOps: res.tableResultOps,
    journalPageOps: res.journalPageOps,
    appliedPaths: res.appliedPaths,
    preservedCustomizations: res.preservedCustomizations,
    skippedReasons,
    externalTakeover: res.externalTakeover,
  };
}

/** Only an applied version on this document authorizes restoration. Inherited NPC
 * protection and opaque third-party state are not consent to replace a child's rules.
 * @param {WorldRefreshDocumentName} documentName @param {WorldRefreshExternalTakeoverInfo} owner
 * @returns {import('../../../types/foundry-dnd5e.d.ts').WorldRecoveryMode | null} */
export function worldRecoveryMode(documentName, owner) {
  if (documentName !== "Item" && documentName !== "Actor") return null;
  if (owner.legacyMedkitSource) return "clear-legacy-source";
  return owner.providers.length && owner.providers.every(id => EXTERNAL_AUTOMATION_FLAG_MODULES.includes(id))
    ? "restore-mechanics" : null;
}

/** Exact JSON comparison, unlike the subset comparison for ordinary refresh.
 * A provider-only key in a matching activity or effect must also be removed.
 * @param {unknown} a @param {unknown} b @returns {boolean} */
function equalData(a, b) {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((v, i) => equalData(v, b[i]));
  return isPlainObject(a) && isPlainObject(b) && Object.keys(a).length === Object.keys(b).length
    && Object.keys(a).every(k => Object.hasOwn(b, k) && equalData(a[k], b[k]));
}

const ITEM_NON_RESTORED_FIELDS = new Set([...ITEM_PRESERVED_STATE_KEYS, "description", "source", "chatFlavor", "requirements",
  "notes", "gmNotes", "flavor", "biography", "sourceItem", "sourceClass"]);
const ITEM_RULE_FIELDS = new Set(["activities", "advancement", "activation", "ability", "actionType", "attack", "damage",
  "duration", "formula", "hd", "level", "materials", "method", "properties", "range", "recovery", "save", "school",
  "scaling", "target", "uses"]);

/**
 * Build the separately consented operation, never a variant of ordinary full refresh. Use
 * a single Document.update so a failed write cannot strand an unmarked, half-restored document.
 * V13 persists embedded effects in a separate DB collection. When replacing them we must
 * send the literal hierarchy field "effects" with recursive:false, NOT "==effects" (which
 * changes the in-memory IDs but does not tell the backend to write the embedded records).
 * @param {WorldRefreshDocumentName} documentName @param {unknown} existingDoc
 * @param {unknown} targetDoc Null for marker-only cleanup, which never needs a matching rules entry.
 * @param {import('../../../types/foundry-dnd5e.d.ts').WorldRecoveryMode} mode
 */
export function buildWorldRecoveryPlan(documentName, existingDoc, targetDoc, mode) {
  const existing = unwrapDocumentObject(existingDoc);
  const target = unwrapDocumentObject(targetDoc);
  const replaceEffects = mode === "restore-mechanics" && !equalData(existing.effects ?? [], target.effects ?? []);
  /** @type {Record<string, unknown>} */
  const update = {};
  /** @type {string[]} */
  const paths = [];
  /** @type {Array<{path: string, before: string, after: string}>} */
  const differences = [];
  /** @type {string[]} */
  const preserved = [];
  /** @param {string} path @param {unknown} before @param {unknown} after */
  function replace(path, before, after) {
    if (equalData(before, after)) return;
    const parts = path.split(".");
    if (parts.some(k => ["__proto__", "prototype", "constructor"].includes(k))) return;
    if (replaceEffects) {
      // Non-recursive updates replace each supplied root. Start ONLY changed roots from the
      // freshly re-read source (not the import target), retaining all user text, flags and state.
      let parent = update;
      for (const key of parts.slice(0, -1)) {
        if (parent === update && !Object.hasOwn(parent, key)) parent[key] = structuredClone(existing[key] ?? {});
        if (!isPlainObject(parent[key])) parent[key] = {};
        parent = /** @type {Record<string, unknown>} */ (parent[key]);
      }
      const key = parts[parts.length - 1];
      if (after === undefined) delete parent[key];
      else parent[key] = structuredClone(after);
    } else {
      const dot = path.lastIndexOf(".") + 1;
      const op = after === undefined ? "-=" : typeof after === "object" && after !== null ? "==" : "";
      update[path.slice(0, dot) + op + path.slice(dot)] = after === undefined ? null : structuredClone(after);
    }
    paths.push(path);
    // Preview the first differing leaves, not the common prefix of two large rule structures.
    const start = differences.length;
    /** @param {string} field @param {unknown} from @param {unknown} to */
    function preview(field, from, to) {
      if (equalData(from, to)) return;
      if (Array.isArray(from) && Array.isArray(to)) {
        for (let i = 0; i < Math.max(from.length, to.length) && differences.length - start < 4; i++) preview(field + "[" + i + "]", from[i], to[i]);
      } else if (isPlainObject(from) && isPlainObject(to)) {
        for (const key of new Set([...Object.keys(from), ...Object.keys(to)])) {
          if (differences.length - start >= 4) break;
          preview(field + "." + key, from[key], to[key]);
        }
      } else differences.push({ path: field, before: previewValue(from), after: previewValue(to) });
    }
    preview(path, before, after);
  }

  const plan = { update, options: replaceEffects ? { recursive: false } : {}, paths, differences, preserved };
  if (worldRecoveryMode(documentName, detectExternalAutomationTakeover(existingDoc)) !== mode) return plan;
  if (mode === "clear-legacy-source") {
    for (const key of LEGACY_STAMP_PATHS) replace("flags." + key, readFlagPath(existing.flags, key), undefined);
    return plan;
  }
  if (!isPlainObject(target.system) || !isPlainObject(existing.system) || target.type !== existing.type) return plan;

  if (documentName === "Item") {
    const prior = existing.system, next = target.system;
    for (const key of new Set([...Object.keys(next), ...ITEM_RULE_FIELDS])) {
      if (ITEM_NON_RESTORED_FIELDS.has(key)) continue;
      let value = next[key];
      if (key === "advancement") {
        const merged = planAdvancementUpdate(prior[key], value, preserved, true);
        value = merged.nextValue ?? value;
      } else if ((key === "uses" || key === "hd") && isPlainObject(value) && isPlainObject(prior[key])) {
        const spent = prior[key].spent;
        if (typeof spent === "number") {
          value = { ...value, spent };
          if (spent) pushUnique(preserved, key === "uses" ? "runtime-uses" : "class-hd-spent");
        }
      } else if (key === "activities" && isPlainObject(value)) {
        const activities = structuredClone(value);
        for (const [id, activity] of Object.entries(activities)) {
          const spent = readFlagPath(prior.activities, id + ".uses.spent");
          if (typeof spent === "number" && isPlainObject(activity) && isPlainObject(activity.uses)) activity.uses.spent = spent;
        }
        value = activities;
      } else if (key === "materials" && isPlainObject(value) && isPlainObject(prior.materials) && "value" in prior.materials) {
        value = { ...value, value: prior.materials.value }; // localized component text
      }
      replace("system." + key, prior[key], value);
    }
  } else {
    // Only this NPC's rules, not its children. Reuse HP/slot/resource preservation from ordinary refresh.
    const ordinary = evaluateActorRefresh({ ...existing, flags: {}, items: [], effects: [] },
      { ...target, flags: {}, items: [], effects: [] }, "mechanics");
    for (const [path, value] of Object.entries(ordinary.documentUpdate)) {
      if (path.startsWith("system.attributes.hp.") || path.startsWith("system.resources.") || path.startsWith("system.spells.")) {
        replace(path, readFlagPath(existing, path), value);
      }
    }
    for (const block of ["abilities", "skills", "traits", "details.type", "details.cr", "attributes.ac",
      "attributes.init", "attributes.movement", "attributes.senses", "attributes.spellcasting", "attributes.spell", "attributes.concentration"]) {
      const path = "system." + block;
      replace(path, readFlagPath(existing, path), readFlagPath(target, path));
    }
    preserved.push(...ordinary.preservedCustomizations);
  }
  replace("effects", existing.effects ?? [], target.effects ?? []);
  for (const key of AUTOMATION_CONTROL_PATHS) replace("flags." + key, readFlagPath(existing.flags, key), undefined);
  // Providers ship executable Item flags alongside activities and effects. Replace only the rule
  // scopes, not sheet flags, source UUIDs, user notes or any part of flags.neptunium.
  const ruleFlags = ["midi-qol", "midiProperties", "dae.macro", "itemacro.macro", "dnd5e.riders"];
  for (const key of ruleFlags) {
    replace("flags." + key, readFlagPath(existing.flags, key), readFlagPath(target.flags, key));
  }
  if (readFlagPath(target.flags, "neptunium.automationSource") === "recipe" && isPlainObject(target.flags)) {
    // Additional flags explicitly delivered by a recipe are rules too. Never erase unrelated sibling flags.
    /** @param {string} path @param {unknown} value */
    function applyRecipeFlag(path, value) {
      if (ruleFlags.includes(path)) return;
      if (isPlainObject(value)) {
        for (const [key, child] of Object.entries(value)) applyRecipeFlag(path + "." + key, child);
      } else replace("flags." + path, readFlagPath(existing.flags, path), value);
    }
    for (const [scope, value] of Object.entries(target.flags)) {
      if (!["neptunium", "core", "babele", ...EXTERNAL_AUTOMATION_FLAG_MODULES].includes(scope)) applyRecipeFlag(scope, value);
    }
  }
  return plan;
}

/** Bounded, text-only before/after values for the read-only scan.
 * @param {unknown} value */
function previewValue(value) {
  if (value === undefined) return "—";
  const text = JSON.stringify(value);
  return text.length > 180 ? text.slice(0, 179) + "…" : text;
}
