// @ts-check

import { computeConversionHash } from "./conversion-utils.mjs";
import { localizeDocumentAutomationLabels, resolveAutomationLocale } from "./dnd5e/automation-labels.mjs";
import {
  canReuseMechanicsForTier,
  canReuseVisualsForTier,
  matchEmbeddedFeatureByName,
  resolveFoundryOriginalEnglishName,
} from "./entry-correspondence.mjs";

/** @typedef {import('../../../types/correspondence.d.ts').CorrespondenceTier} CorrespondenceTier */
/** @typedef {import('../../../types/correspondence.d.ts').EmbeddedFeatureLike} EmbeddedFeatureLike */
/** @typedef {import('../../../types/fiveetools.d.ts').EntityType} EntityType */
/** @typedef {import('../../../types/fiveetools.d.ts').RulesEdition} RulesEdition */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eActiveEffectData} Dnd5eActiveEffectData */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eActivity} Dnd5eActivity */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eGenericItemDocumentData} Dnd5eGenericItemDocumentData */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eNpcDocumentData} Dnd5eNpcDocumentData */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eRollTableDocumentData} Dnd5eRollTableDocumentData */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eSpellDocumentData} Dnd5eSpellDocumentData */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').MonsterPortraitReuseOptions} MonsterPortraitReuseOptions */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').MonsterPortraitReuseResult} MonsterPortraitReuseResult */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SrdReuseOptions} SrdReuseOptions */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SrdReuseResult} SrdReuseResult */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SrdSpellLike} SrdSpellLike */

/**
 * Placeholder or generic category icons that must never clobber a converted icon or be borrowed as visual art.
 */
const NON_SPECIFIC_REUSE_ICON_RE = new RegExp(
  [
    "(?:^|/)(?:mystery-man|mystery-man-black|blank|placeholder)(?:[-_][^/]*)?\\.(?:svg|webp|png|jpg|jpeg|avif|gif)$",
    "^systems/dnd5e/icons/svg/items/[^/]+\\.svg$",
    "^systems/dnd5e/icons/svg/abilities/[^/]+\\.svg$",
    "^icons/svg/[^/]+\\.svg$",
  ].join("|"),
  "i",
);

const CORE_GENERIC_SVG_PREFIX_RE = /^(?:systems\/dnd5e\/icons\/svg\/|icons\/svg\/)/i;

/**
 * Strict edition-isolated official compendium pack priority table across all entity categories.
 * Never crosses between 2014 (`dnd5e.*`, `dnd-tashas-cauldron.*`) and 2024 (`dnd-*` 2024 rulebooks & supplements, `dnd5e.*24`).
 * @type {Readonly<Record<
 *   "spell" | "monster" | "item" | "feat" | "optionalfeature" | "race" | "background" | "class" | "subclass" | "classFeature" | "subclassFeature" | "bastion" | "table" | "action" | "condition",
 *   Readonly<Record<"2014" | "2024", readonly string[]>>
 * >> & Partial<Record<EntityType, Readonly<Record<"2014" | "2024", readonly string[]>>>>}
 */
export const OFFICIAL_PACKS_BY_ENTITY = Object.freeze({
  spell: Object.freeze({
    "2024": Object.freeze([
      "dnd-players-handbook.spells",
      "dnd-heroes-faerun.options",
      "dnd-forge-artificer.options",
      "dnd-ravenloft-horrors-within.options",
      "dnd-arcana-unleashed.spells",
      "dnd5e.spells24",
    ]),
    "2014": Object.freeze([
      "dnd5e.spells",
      "dnd-tashas-cauldron.tcoe-character-options",
    ]),
  }),
  monster: Object.freeze({
    "2024": Object.freeze([
      "dnd-monster-manual.actors",
      "dnd-players-handbook.actors",
      "dnd-dungeon-masters-guide.actors",
      "dnd-heroes-faerun.actors",
      "dnd-adventures-faerun.actors",
      "dnd-forge-artificer.actors",
      "dnd-ravenloft-horrors-within.actors",
      "dnd-ravenloft-horrors-within.fallback-actors",
      "dnd-arcana-unleashed.actors",
      "dnd-deadfall.actors",
      "dnd5e.actors24",
    ]),
    "2014": Object.freeze([
      "dnd5e.monsters",
      "dnd-tashas-cauldron.tcoe-actors",
    ]),
  }),
  item: Object.freeze({
    "2024": Object.freeze([
      "dnd-players-handbook.equipment",
      "dnd-dungeon-masters-guide.equipment",
      "dnd-heroes-faerun.items",
      "dnd-adventures-faerun.items",
      "dnd-forge-artificer.items",
      "dnd-ravenloft-horrors-within.items",
      "dnd-arcana-unleashed.items",
      "dnd-deadfall.items",
      "dnd5e.equipment24",
    ]),
    "2014": Object.freeze([
      "dnd5e.items",
      "dnd5e.tradegoods",
      "dnd-tashas-cauldron.tcoe-magic-items",
    ]),
  }),
  feat: Object.freeze({
    "2024": Object.freeze([
      "dnd-players-handbook.feats",
      "dnd-dungeon-masters-guide.features",
      "dnd-monster-manual.features",
      "dnd-heroes-faerun.options",
      "dnd-forge-artificer.options",
      "dnd-ravenloft-horrors-within.options",
      "dnd-arcana-unleashed.feats",
      "dnd5e.feats24",
    ]),
    "2014": Object.freeze([
      "dnd5e.feats",
      "dnd5e.classfeatures",
      "dnd-tashas-cauldron.tcoe-character-options",
    ]),
  }),
  optionalfeature: Object.freeze({
    "2024": Object.freeze([
      "dnd-players-handbook.classes",
      "dnd-players-handbook.feats",
      "dnd-dungeon-masters-guide.features",
      "dnd-heroes-faerun.options",
      "dnd-forge-artificer.options",
      "dnd-ravenloft-horrors-within.options",
      "dnd-arcana-unleashed.subclasses",
      "dnd-arcana-unleashed.feats",
      "dnd5e.classes24",
      "dnd5e.feats24",
    ]),
    "2014": Object.freeze([
      "dnd5e.classfeatures",
      "dnd5e.feats",
      "dnd-tashas-cauldron.tcoe-character-options",
    ]),
  }),
  race: Object.freeze({
    "2024": Object.freeze([
      "dnd-players-handbook.origins",
      "dnd-dungeon-masters-guide.features",
      "dnd-heroes-faerun.options",
      "dnd-forge-artificer.options",
      "dnd-ravenloft-horrors-within.options",
      "dnd5e.origins24",
    ]),
    "2014": Object.freeze([
      "dnd5e.races",
      "dnd-tashas-cauldron.tcoe-character-options",
    ]),
  }),
  background: Object.freeze({
    "2024": Object.freeze([
      "dnd-players-handbook.origins",
      "dnd-dungeon-masters-guide.features",
      "dnd-heroes-faerun.options",
      "dnd-forge-artificer.options",
      "dnd-ravenloft-horrors-within.options",
      "dnd-arcana-unleashed.backgrounds",
      "dnd5e.origins24",
    ]),
    "2014": Object.freeze([
      "dnd5e.backgrounds",
      "dnd-tashas-cauldron.tcoe-character-options",
    ]),
  }),
  class: Object.freeze({
    "2024": Object.freeze([
      "dnd-players-handbook.classes",
      "dnd-forge-artificer.options",
      "dnd5e.classes24",
    ]),
    "2014": Object.freeze([
      "dnd5e.classes",
      "dnd-tashas-cauldron.tcoe-character-options",
    ]),
  }),
  subclass: Object.freeze({
    "2024": Object.freeze([
      "dnd-players-handbook.classes",
      "dnd-dungeon-masters-guide.features",
      "dnd-heroes-faerun.options",
      "dnd-forge-artificer.options",
      "dnd-ravenloft-horrors-within.options",
      "dnd-arcana-unleashed.subclasses",
      "dnd5e.classes24",
    ]),
    "2014": Object.freeze([
      "dnd5e.subclasses",
      "dnd-tashas-cauldron.tcoe-character-options",
    ]),
  }),
  classFeature: Object.freeze({
    "2024": Object.freeze([
      "dnd-players-handbook.classes",
      "dnd-dungeon-masters-guide.features",
      "dnd-monster-manual.features",
      "dnd-heroes-faerun.options",
      "dnd-forge-artificer.options",
      "dnd-ravenloft-horrors-within.options",
      "dnd-arcana-unleashed.subclasses",
      "dnd5e.classes24",
      "dnd5e.classfeatures24",
    ]),
    "2014": Object.freeze([
      "dnd5e.classfeatures",
      "dnd-tashas-cauldron.tcoe-character-options",
    ]),
  }),
  subclassFeature: Object.freeze({
    "2024": Object.freeze([
      "dnd-players-handbook.classes",
      "dnd-dungeon-masters-guide.features",
      "dnd-heroes-faerun.options",
      "dnd-forge-artificer.options",
      "dnd-ravenloft-horrors-within.options",
      "dnd-arcana-unleashed.subclasses",
      "dnd5e.classes24",
      "dnd5e.classfeatures24",
    ]),
    "2014": Object.freeze([
      "dnd5e.classfeatures",
      "dnd-tashas-cauldron.tcoe-character-options",
    ]),
  }),
  bastion: Object.freeze({
    "2024": Object.freeze([
      "dnd-dungeon-masters-guide.bastions",
      "dnd-forge-artificer.bastions",
      "dnd-ravenloft-horrors-within.bastions",
      "dnd-arcana-unleashed.bastions",
    ]),
    "2014": Object.freeze([]),
  }),
  table: Object.freeze({
    "2024": Object.freeze([
      "dnd-players-handbook.tables",
      "dnd-dungeon-masters-guide.tables",
      "dnd-monster-manual.tables",
      "dnd-heroes-faerun.tables",
      "dnd-adventures-faerun.tables",
      "dnd-forge-artificer.tables",
      "dnd-ravenloft-horrors-within.tables",
      "dnd-arcana-unleashed.tables",
      "dnd-deadfall.tables",
      "dnd5e.tables24",
    ]),
    "2014": Object.freeze([
      "dnd5e.tables",
      "dnd-tashas-cauldron.tcoe-tables",
    ]),
  }),
  action: Object.freeze({
    "2024": Object.freeze([
      "dnd-players-handbook.content",
      "dnd-dungeon-masters-guide.content",
      "dnd5e.content24",
    ]),
    "2014": Object.freeze([
      "dnd5e.rules",
      "dnd-tashas-cauldron.tcoe-content",
    ]),
  }),
  condition: Object.freeze({
    "2024": Object.freeze([
      "dnd-players-handbook.content",
      "dnd-dungeon-masters-guide.content",
      "dnd5e.content24",
    ]),
    "2014": Object.freeze([
      "dnd5e.rules",
      "dnd-tashas-cauldron.tcoe-content",
    ]),
  }),
});

/** @type {Readonly<Record<"2014" | "2024", readonly string[]>>} */
export const OFFICIAL_SPELL_PACKS_BY_EDITION = OFFICIAL_PACKS_BY_ENTITY.spell;

/** @type {Readonly<Record<"2014" | "2024", readonly string[]>>} */
export const OFFICIAL_MONSTER_PACKS_BY_EDITION = OFFICIAL_PACKS_BY_ENTITY.monster;

const OFFICIAL_PACK_EDITION_MAP = (() => {
  /** @type {Map<string, "2014" | "2024">} */
  const map = new Map();
  for (const table of Object.values(OFFICIAL_PACKS_BY_ENTITY)) {
    if (!table) continue;
    for (const packId of table["2024"]) {
      map.set(packId, "2024");
    }
    for (const packId of table["2014"]) {
      map.set(packId, "2014");
    }
  }
  return map;
})();

/** @type {ReadonlySet<string>} */
export const ALL_OFFICIAL_PACK_IDS = Object.freeze(new Set(OFFICIAL_PACK_EDITION_MAP.keys()));

/**
 * Return the concrete rules edition (`"2014"` or `"2024"`) of a known official pack ID, or `null` if not registered.
 * @param {string | null | undefined} packId
 * @returns {"2014" | "2024" | null}
 */
export function getOfficialPackEdition(packId) {
  if (typeof packId !== "string" || !packId.trim()) return null;
  return OFFICIAL_PACK_EDITION_MAP.get(packId.trim()) ?? null;
}

/**
 * Extract canonical original English name from a compendium index row or document,
 * delegating directly to `resolveFoundryOriginalEnglishName` in `entry-correspondence.mjs`.
 * @param {SrdSpellLike | Record<string, unknown> | null | undefined} row
 * @returns {string}
 */
export function resolvePackEntryOriginalName(row) {
  return resolveFoundryOriginalEnglishName(row);
}

/**
 * Return ordered candidate official compendium pack IDs for `entityType` matching a strict rules edition.
 * Never crosses between 2014 and 2024; returns `[]` for `"unknown"` or unmapped entity types.
 * @param {EntityType} entityType
 * @param {RulesEdition} rulesEdition
 * @param {Iterable<string>} availablePackIds
 * @returns {string[]}
 */
export function selectCandidateEntityPackIds(entityType, rulesEdition, availablePackIds) {
  const packTable = OFFICIAL_PACKS_BY_ENTITY[entityType];
  if (!packTable || (rulesEdition !== "2014" && rulesEdition !== "2024")) {
    return [];
  }
  const available = new Set(availablePackIds);
  return packTable[rulesEdition].filter(packId => available.has(packId));
}

/**
 * Return ordered official compendium pack IDs across both editions (preferred edition first, then sibling edition)
 * strictly for visual-only (`"visual-sibling"`) icon/portrait fallback.
 * @param {EntityType} entityType
 * @param {RulesEdition} preferredEdition
 * @param {Iterable<string>} availablePackIds
 * @returns {string[]}
 */
export function selectVisualFallbackEntityPackIds(entityType, preferredEdition, availablePackIds) {
  const packTable = OFFICIAL_PACKS_BY_ENTITY[entityType];
  if (!packTable) return [];
  const available = new Set(availablePackIds);
  const ordered = preferredEdition === "2014"
    ? [...packTable["2014"], ...packTable["2024"]]
    : [...packTable["2024"], ...packTable["2014"]];
  /** @type {string[]} */
  const out = [];
  /** @type {Set<string>} */
  const seen = new Set();
  for (const packId of ordered) {
    if (!available.has(packId) || seen.has(packId)) continue;
    seen.add(packId);
    out.push(packId);
  }
  return out;
}

/**
 * Resolve tier gating flags and raw SRD UUID for reuse helpers.
 * @param {SrdSpellLike} srdDoc
 * @param {{ matchTier?: CorrespondenceTier, reuseIcon?: boolean }} [options]
 * @returns {{
 *   allowMechanics: boolean,
 *   allowVisuals: boolean,
 *   reuseIcon: boolean,
 *   srdSourceUuid: string | null,
 * }}
 */
function resolveReuseContext(srdDoc, options = {}) {
  const matchTier = options.matchTier ?? "strict-identity";
  const allowMechanics = canReuseMechanicsForTier(matchTier);
  const allowVisuals = canReuseVisualsForTier(matchTier);
  const reuseIcon = allowVisuals && options.reuseIcon !== false;
  const rawSrdUuid = typeof srdDoc.uuid === "string" && srdDoc.uuid.trim()
    ? srdDoc.uuid.trim()
    : null;
  const srdSourceUuid = allowMechanics ? rawSrdUuid : null;
  return { allowMechanics, allowVisuals, reuseIcon, srdSourceUuid };
}

/**
 * Return `true` when `imgPath` is empty, a placeholder (`mystery-man`, `blank`, `placeholder`),
 * or a generic `systems/dnd5e/icons/svg/items/*.svg` / `icons/svg/*.svg` wireframe icon.
 * @param {unknown} imgPath
 * @returns {boolean}
 */
export function isNonSpecificReuseIcon(imgPath) {
  if (typeof imgPath !== "string") return true;
  const clean = imgPath.trim().replace(/^\/+/, "");
  if (!clean) return true;
  return NON_SPECIFIC_REUSE_ICON_RE.test(clean);
}

/**
 * Return `true` when `imgPath` is non-specific OR is any generic monochrome `systems/dnd5e/icons/svg/...` / `icons/svg/...` SVG.
 * @param {unknown} imgPath
 * @returns {boolean}
 */
export function isGenericSystemSvgIcon(imgPath) {
  if (isNonSpecificReuseIcon(imgPath)) return true;
  const clean = /** @type {string} */ (imgPath).trim().replace(/^\/+/, "");
  return CORE_GENERIC_SVG_PREFIX_RE.test(clean);
}

/**
 * Check whether `candidateImg` is a valid, non-placeholder, non-generic icon that may safely replace `currentImg`
 * without clobbering a more specific converted icon (or `#4`'s school/dice/facility SVG) with a generic SVG.
 * @param {unknown} candidateImg
 * @param {unknown} [currentImg]
 * @returns {boolean}
 */
export function shouldAdoptReuseIcon(candidateImg, currentImg) {
  if (typeof candidateImg !== "string") return false;
  const trimmedCandidate = candidateImg.trim();
  if (!trimmedCandidate || isNonSpecificReuseIcon(trimmedCandidate)) {
    return false;
  }
  const cleanCandidate = trimmedCandidate.replace(/^\/+/, "");
  if (CORE_GENERIC_SVG_PREFIX_RE.test(cleanCandidate)) {
    return isNonSpecificReuseIcon(currentImg);
  }
  return true;
}

/**
 * Unwrap a single DataModel/plain entry safely into a cloned plain object.
 * @param {unknown} entry
 * @returns {Record<string, unknown> | null}
 */
function unwrapPlainObject(entry) {
  if (!entry || typeof entry !== "object") return null;
  const maybeModel = /** @type {{ toObject?: () => unknown }} */ (entry);
  const plain = typeof maybeModel.toObject === "function" ? maybeModel.toObject() : entry;
  if (!plain || typeof plain !== "object" || Array.isArray(plain)) return null;
  return structuredClone(/** @type {Record<string, unknown>} */ (plain));
}

/**
 * Convert an unknown `activities` collection/map/array/object to a plain keyed object (`{ [id]: activity }`).
 * Handles Foundry V13 `ActivityCollection.toObject()` returning an Array of activities.
 * @param {unknown} rawActivities
 * @returns {Record<string, Dnd5eActivity>}
 */
export function toPlainActivities(rawActivities) {
  if (!rawActivities || typeof rawActivities !== "object") return {};

  const maybeCollection = /** @type {{ toObject?: () => unknown }} */ (rawActivities);
  const source = typeof maybeCollection.toObject === "function"
    ? maybeCollection.toObject()
    : rawActivities;

  /** @type {Record<string, Dnd5eActivity>} */
  const out = {};

  if (Array.isArray(source)) {
    for (const item of source) {
      const plain = unwrapPlainObject(item);
      const id = plain && typeof plain._id === "string" ? plain._id.trim() : "";
      if (plain && id) out[id] = /** @type {Dnd5eActivity} */ (plain);
    }
    return out;
  }

  if (source instanceof Map) {
    for (const [k, v] of source.entries()) {
      const plain = unwrapPlainObject(v);
      const id = typeof k === "string" && k.trim() ? k.trim() : (plain && typeof plain._id === "string" ? plain._id.trim() : "");
      if (plain && id) out[id] = /** @type {Dnd5eActivity} */ (plain);
    }
    return out;
  }

  if (source && typeof source === "object") {
    const iterable = /** @type {{ [Symbol.iterator]?: () => Iterator<unknown> }} */ (source);
    if (typeof iterable[Symbol.iterator] === "function") {
      for (const item of /** @type {Iterable<unknown>} */ (source)) {
        const plain = unwrapPlainObject(item);
        const id = plain && typeof plain._id === "string" ? plain._id.trim() : "";
        if (plain && id) out[id] = /** @type {Dnd5eActivity} */ (plain);
      }
      return out;
    }

    for (const [k, v] of Object.entries(source)) {
      const plain = unwrapPlainObject(v);
      const id = k.trim() || (plain && typeof plain._id === "string" ? plain._id.trim() : "");
      if (plain && id) out[id] = /** @type {Dnd5eActivity} */ (plain);
    }
  }

  return out;
}

/**
 * Convert an unknown `advancement` collection/array/object into a plain cloned array of `Advancement` objects.
 * @param {unknown} rawAdvancement
 * @returns {Record<string, unknown>[]}
 */
export function toPlainAdvancements(rawAdvancement) {
  if (!rawAdvancement || typeof rawAdvancement !== "object") return [];
  const maybeColl = /** @type {{ toObject?: () => unknown, [Symbol.iterator]?: () => Iterator<unknown> }} */ (rawAdvancement);
  const unwrapped = typeof maybeColl.toObject === "function" ? maybeColl.toObject() : rawAdvancement;

  /** @type {unknown[]} */
  let list = [];
  if (Array.isArray(unwrapped)) {
    list = unwrapped;
  } else if (unwrapped instanceof Map) {
    list = [...unwrapped.values()];
  } else if (unwrapped && typeof unwrapped === "object" && typeof (/** @type {Iterable<unknown>} */ (unwrapped))[Symbol.iterator] === "function") {
    list = [.../** @type {Iterable<unknown>} */ (unwrapped)];
  } else if (unwrapped && typeof unwrapped === "object") {
    list = Object.values(unwrapped);
  }

  /** @type {Record<string, unknown>[]} */
  const out = [];
  for (const adv of list) {
    const plain = unwrapPlainObject(adv);
    if (plain && typeof plain.type === "string" && plain.type.trim()) {
      out.push(plain);
    }
  }
  return out;
}

/**
 * Convert an unknown `effects` array or Foundry `EmbeddedCollection` to plain `Dnd5eActiveEffectData[]`
 * with `origin: null` so Foundry attaches the created Item's UUID cleanly.
 * @param {unknown} rawEffects
 * @returns {Dnd5eActiveEffectData[]}
 */
export function toPlainEffects(rawEffects) {
  if (!rawEffects || typeof rawEffects !== "object") return [];
  const maybeColl = /** @type {{ toObject?: () => unknown, contents?: unknown[], [Symbol.iterator]?: () => Iterator<unknown> }} */ (rawEffects);
  const unwrapped = typeof maybeColl.toObject === "function" ? maybeColl.toObject() : rawEffects;

  /** @type {unknown[]} */
  let list = [];
  if (Array.isArray(unwrapped)) {
    list = unwrapped;
  } else if (Array.isArray(maybeColl.contents)) {
    list = maybeColl.contents;
  } else if (unwrapped && typeof unwrapped === "object" && typeof (/** @type {Iterable<unknown>} */ (unwrapped))[Symbol.iterator] === "function") {
    list = [.../** @type {Iterable<unknown>} */ (unwrapped)];
  } else if (typeof maybeColl[Symbol.iterator] === "function") {
    list = [.../** @type {Iterable<unknown>} */ (rawEffects)];
  }

  /** @type {Dnd5eActiveEffectData[]} */
  const out = [];
  for (const eff of list) {
    const plain = unwrapPlainObject(eff);
    if (!plain) continue;
    const cloned = /** @type {Dnd5eActiveEffectData} */ (/** @type {unknown} */ (plain));
    cloned.origin = null;
    out.push(cloned);
  }
  return out;
}

/**
 * Extract inspectable embedded Item objects from an Actor's `items` Array, `Map`, or Foundry `EmbeddedCollection`.
 * @param {unknown} rawItems
 * @returns {Array<Record<string, unknown>>}
 */
function unwrapInspectableEmbeddedItems(rawItems) {
  if (!rawItems || typeof rawItems !== "object") return [];
  const maybeColl = /** @type {{ toObject?: () => unknown, contents?: unknown[], [Symbol.iterator]?: () => Iterator<unknown> }} */ (rawItems);

  /** @type {unknown[]} */
  let list = [];
  if (Array.isArray(rawItems)) {
    list = rawItems;
  } else if (rawItems instanceof Map) {
    list = [...rawItems.values()];
  } else if (typeof maybeColl.toObject === "function") {
    const plain = maybeColl.toObject();
    if (Array.isArray(plain)) {
      list = plain;
    }
  }
  if (list.length === 0) {
    if (Array.isArray(maybeColl.contents)) {
      list = maybeColl.contents;
    } else if (typeof maybeColl[Symbol.iterator] === "function") {
      list = [.../** @type {Iterable<unknown>} */ (rawItems)];
    } else {
      list = Object.values(rawItems);
    }
  }

  /** @type {Array<Record<string, unknown>>} */
  const out = [];
  for (const entry of list) {
    if (entry && typeof entry === "object" && !Array.isArray(entry)) {
      out.push(/** @type {Record<string, unknown>} */ (entry));
    }
  }
  return out;
}

/**
 * Shared Item SRD reuse core used by `applySrdReuse` (`"spell"`) and `applyGenericSrdReuse` (`"generic"`).
 * Preserves Chinese display text, source metadata, `flags.neptunium`, and mode-specific effects/hash contracts.
 * @template {Dnd5eSpellDocumentData | Dnd5eGenericItemDocumentData} TDoc
 * @param {TDoc} convertedDoc
 * @param {SrdSpellLike | null | undefined} srdDoc
 * @param {SrdReuseOptions & { reuseAdvancement?: boolean, ignoreSrdAdvancement?: boolean }} options
 * @param {"spell" | "generic"} mode
 * @returns {{
 *   document: TDoc,
 *   reusedIcon: boolean,
 *   reusedActivities: boolean,
 *   reusedAdvancement: boolean,
 *   reusedEffects: boolean,
 *   srdSourceUuid: string | null,
 * }}
 */
function applyItemSrdReuseCore(convertedDoc, srdDoc, options, mode) {
  const doc = structuredClone(convertedDoc);
  if (!srdDoc || typeof srdDoc !== "object") {
    return {
      document: doc,
      reusedIcon: false,
      reusedActivities: false,
      reusedAdvancement: false,
      reusedEffects: false,
      srdSourceUuid: null,
    };
  }

  const { allowMechanics, reuseIcon, srdSourceUuid } = resolveReuseContext(srdDoc, options);
  const reuseActivities = allowMechanics && options.reuseActivities !== false && !options.ignoreSrdActivities;
  const reuseAdvancement = mode === "generic" && allowMechanics && options.reuseAdvancement !== false && !options.ignoreSrdAdvancement;
  const reuseEffects = mode === "spell"
    ? (reuseActivities && !options.ignoreSrdEffects)
    : (allowMechanics && !options.ignoreSrdEffects);

  let reusedIcon = false;
  let reusedActivities = false;
  let reusedAdvancement = false;
  let reusedEffects = false;

  if (reuseIcon && typeof srdDoc.img === "string" && shouldAdoptReuseIcon(srdDoc.img, doc.img)) {
    doc.img = srdDoc.img.trim();
    reusedIcon = true;
  }

  if (reuseActivities) {
    const srdActivities = toPlainActivities(srdDoc.system?.activities);
    const hasActivitiesField = mode === "spell" || "activities" in doc.system;
    if (Object.keys(srdActivities).length > 0 && hasActivitiesField) {
      /** @type {{ activities?: Record<string, Dnd5eActivity> }} */ (doc.system).activities = srdActivities;
      reusedActivities = true;
      if (mode === "spell" && reuseEffects && srdDoc.effects != null) {
        doc.effects = toPlainEffects(srdDoc.effects);
      }
    }
  }

  if (mode === "generic") {
    if (reuseAdvancement) {
      const srdAdvancements = toPlainAdvancements(srdDoc.system?.advancement);
      const docSys = /** @type {{ advancement?: unknown }} */ (doc.system);
      if (srdAdvancements.length > 0 && Array.isArray(docSys.advancement)) {
        docSys.advancement = srdAdvancements;
        reusedAdvancement = true;
      }
    }

    if (reuseEffects && srdDoc.effects != null) {
      const plainEffects = toPlainEffects(srdDoc.effects);
      if (plainEffects.length > 0 && (reusedActivities || doc.effects.length === 0)) {
        doc.effects = plainEffects;
        reusedEffects = true;
      }
    }
  }

  const shouldLocalizeLabels = mode === "spell"
    ? (reusedActivities || reuseEffects)
    : (reusedActivities || reusedEffects);
  if (options.nameMode && resolveAutomationLocale(options.nameMode) === "zh" && shouldLocalizeLabels) {
    localizeDocumentAutomationLabels(doc, {
      locale: "zh",
      parentEnglishName: doc.flags?.neptunium?.englishName ?? null,
      parentDisplayName: doc.name,
    });
  }

  const reusedMechanics = mode === "spell"
    ? reusedActivities
    : (reusedActivities || reusedAdvancement || reusedEffects);
  if (reusedMechanics) {
    doc.flags.neptunium.automationSource = options.automationSource ?? "srd-reuse";
    if (typeof options.sourcePackId === "string" && options.sourcePackId.trim()) {
      doc.flags.neptunium.sourcePackId = options.sourcePackId.trim();
    } else {
      delete doc.flags.neptunium.sourcePackId;
    }
    if (typeof options.sourcePackLabel === "string" && options.sourcePackLabel.trim()) {
      doc.flags.neptunium.sourcePackLabel = options.sourcePackLabel.trim();
    } else {
      delete doc.flags.neptunium.sourcePackLabel;
    }
    delete doc.flags.neptunium.recipeId;
    delete doc.flags.neptunium.recipeOrigin;
  }
  if (srdSourceUuid) {
    doc.flags.neptunium.srdSourceUuid = srdSourceUuid;
  }

  doc.flags.neptunium.conversionHash = computeConversionHash(
    mode === "spell"
      ? { name: doc.name, img: doc.img, system: doc.system, effects: doc.effects }
      : {
          name: doc.name,
          type: /** @type {Dnd5eGenericItemDocumentData} */ (doc).type,
          img: doc.img,
          system: doc.system,
          effects: doc.effects,
        },
  );

  return {
    document: doc,
    reusedIcon,
    reusedActivities,
    reusedAdvancement,
    reusedEffects,
    srdSourceUuid,
  };
}

/**
 * Reuse official SRD icon, native activities, and embedded effects on top of a converted spell
 * while keeping Neptunium's localized name, description, source metadata, and `flags.neptunium`.
 * Respects `options.matchTier`: on `"visual-sibling"`, ONLY non-placeholder, non-generic `img` is borrowed.
 * @param {Dnd5eSpellDocumentData} convertedDoc
 * @param {SrdSpellLike | null | undefined} srdDoc
 * @param {SrdReuseOptions} [options]
 * @returns {SrdReuseResult}
 */
export function applySrdReuse(convertedDoc, srdDoc, options = {}) {
  const res = applyItemSrdReuseCore(convertedDoc, srdDoc, options, "spell");
  return {
    document: res.document,
    reusedIcon: res.reusedIcon,
    reusedActivities: res.reusedActivities,
    srdSourceUuid: res.srdSourceUuid,
  };
}

/**
 * Reuse official SRD icon, native `Activities`, `Advancement`, and `ActiveEffect` on top of any converted M5/M6 Item
 * (`item`, `feat`, `optionalfeature`, `race`, `background`, `class`, `subclass`, `classFeature`, `subclassFeature`, `bastion`)
 * while preserving Chinese display `name`, localized `description`, `source`, and `flags.neptunium`.
 * Respects `options.matchTier`: on `"visual-sibling"`, ONLY non-placeholder, non-generic `img` is borrowed.
 * @param {Dnd5eGenericItemDocumentData} convertedDoc
 * @param {SrdSpellLike | null | undefined} srdDoc
 * @param {SrdReuseOptions & { reuseAdvancement?: boolean, ignoreSrdAdvancement?: boolean }} [options]
 * @returns {{
 *   document: Dnd5eGenericItemDocumentData,
 *   reusedIcon: boolean,
 *   reusedActivities: boolean,
 *   reusedAdvancement: boolean,
 *   reusedEffects: boolean,
 *   srdSourceUuid: string | null,
 * }}
 */
export function applyGenericSrdReuse(convertedDoc, srdDoc, options = {}) {
  return applyItemSrdReuseCore(convertedDoc, srdDoc, options, "generic");
}

/**
 * Reuse official SRD icon on a converted `RollTable` while preserving localized Chinese name, description, and results.
 * @param {Dnd5eRollTableDocumentData} convertedDoc
 * @param {SrdSpellLike | null | undefined} srdDoc
 * @param {{ matchTier?: CorrespondenceTier, reuseIcon?: boolean }} [options]
 * @returns {{ document: Dnd5eRollTableDocumentData, reusedIcon: boolean, srdSourceUuid: string | null }}
 */
export function applyTableSrdReuse(convertedDoc, srdDoc, options = {}) {
  const doc = structuredClone(convertedDoc);
  if (!srdDoc || typeof srdDoc !== "object") {
    return { document: doc, reusedIcon: false, srdSourceUuid: null };
  }

  const { reuseIcon, srdSourceUuid } = resolveReuseContext(srdDoc, options);
  let reusedIcon = false;

  if (reuseIcon && typeof srdDoc.img === "string" && shouldAdoptReuseIcon(srdDoc.img, doc.img)) {
    doc.img = srdDoc.img.trim();
    reusedIcon = true;
  }
  if (srdSourceUuid) {
    doc.flags.neptunium.srdSourceUuid = srdSourceUuid;
  }
  doc.flags.neptunium.conversionHash = computeConversionHash({
    name: doc.name,
    img: doc.img,
    description: doc.description,
    formula: doc.formula,
    results: doc.results,
  });
  return { document: doc, reusedIcon, srdSourceUuid };
}

/**
 * Reuse official SRD portrait, token texture, and embedded action icons ONLY on top of a converted monster NPC,
 * never overwriting converted stats, damage formulas, activities, traits, spells, or `flags.neptunium`.
 * @param {Dnd5eNpcDocumentData} convertedDoc
 * @param {(SrdSpellLike & { prototypeToken?: { texture?: { src?: string } }, items?: unknown }) | null | undefined} srdDoc
 * @param {MonsterPortraitReuseOptions} [options]
 * @returns {MonsterPortraitReuseResult}
 */
export function applyMonsterSrdPortraitReuse(convertedDoc, srdDoc, options = {}) {
  const doc = structuredClone(convertedDoc);
  if (!srdDoc || typeof srdDoc !== "object") {
    return {
      document: doc,
      reusedPortrait: false,
      reusedItemIcons: 0,
      srdSourceUuid: null,
    };
  }

  const { allowMechanics, allowVisuals: allowTierVisuals, reuseIcon: allowTopLevelPortrait, srdSourceUuid } =
    resolveReuseContext(srdDoc, options);

  if (!allowTierVisuals && !allowMechanics) {
    return {
      document: doc,
      reusedPortrait: false,
      reusedItemIcons: 0,
      srdSourceUuid: null,
    };
  }

  let reusedImg = false;
  let reusedToken = false;
  let reusedItemIcons = 0;

  if (allowTopLevelPortrait) {
    if (typeof srdDoc.img === "string" && shouldAdoptReuseIcon(srdDoc.img, doc.img)) {
      doc.img = srdDoc.img.trim();
      reusedImg = true;
    }

    const tokenSrc = typeof srdDoc.prototypeToken?.texture?.src === "string"
      ? srdDoc.prototypeToken.texture.src.trim()
      : "";
    if (tokenSrc && shouldAdoptReuseIcon(tokenSrc, doc.prototypeToken.texture.src)) {
      doc.prototypeToken.texture.src = tokenSrc;
      reusedToken = true;
    } else if (reusedImg && isNonSpecificReuseIcon(doc.prototypeToken.texture.src)) {
      doc.prototypeToken.texture.src = doc.img;
      reusedToken = true;
    }
  }

  if (allowTierVisuals && srdDoc.items != null && Array.isArray(doc.items) && doc.items.length > 0) {
    const candidateItems = unwrapInspectableEmbeddedItems(srdDoc.items);
    if (candidateItems.length > 0) {
      for (const targetItem of doc.items) {
        if (!targetItem || typeof targetItem !== "object") continue;
        const matched = matchEmbeddedFeatureByName(
          /** @type {EmbeddedFeatureLike} */ (/** @type {unknown} */ (targetItem)),
          candidateItems,
        );
        if (matched && typeof matched.img === "string" && shouldAdoptReuseIcon(matched.img, targetItem.img)) {
          targetItem.img = matched.img.trim();
          reusedItemIcons += 1;
        }
      }
    }
  }

  if (srdSourceUuid) {
    doc.flags.neptunium.srdSourceUuid = srdSourceUuid;
  }

  doc.flags.neptunium.conversionHash = computeConversionHash({
    name: doc.name,
    img: doc.img,
    prototypeToken: doc.prototypeToken,
    system: doc.system,
    items: doc.items,
    effects: doc.effects,
  });

  return {
    document: doc,
    reusedPortrait: reusedImg || reusedToken,
    reusedItemIcons,
    srdSourceUuid,
  };
}

/**
 * Pure asset/sound/tile modules whose packs never contain rule translations worth scanning.
 */
export const DEFAULT_SKIP_ASSET_MODULES = Object.freeze(new Set([
  "jb2a_patreon",
  "psfx",
  "auraeffects",
  "boss-loot-assets-premium",
  "blfx-assets-pack01",
  "dnd5e-animations",
  "tokenmagic",
  "hexcrawl-hex-tiles",
  "boss-splash",
  "df-architect",
  "tile-arsenal",
  "512-map-library",
  "local-asset-library",
  "rutz-diorama",
  "autoanimations",
  "sequencer",
  "canvas3dtokencompendium",
]));
