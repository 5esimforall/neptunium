// @ts-check

import { computeConversionHash } from "./conversion-utils.mjs";
import { localizeDocumentAutomationLabels, resolveAutomationLocale } from "./dnd5e/automation-labels.mjs";
import { matchEmbeddedFeatureByName } from "./entry-correspondence.mjs";

/** @typedef {import('../../../types/correspondence.d.ts').EmbeddedFeatureLike} EmbeddedFeatureLike */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eActiveEffectData} Dnd5eActiveEffectData */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eActivity} Dnd5eActivity */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eGenericItemDocumentData} Dnd5eGenericItemDocumentData */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eNpcDocumentData} Dnd5eNpcDocumentData */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eRollTableDocumentData} Dnd5eRollTableDocumentData */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eSpellDocumentData} Dnd5eSpellDocumentData */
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
 * Hash the same native fields as the converter, after the *last* mechanism or art edit.
 * @param {Dnd5eSpellDocumentData | Dnd5eGenericItemDocumentData | Dnd5eRollTableDocumentData | Dnd5eNpcDocumentData} doc
 */
export function computeReuseDocumentHash(doc) {
  if ("prototypeToken" in doc) {
    const { name, img, prototypeToken, system, items, effects } = doc;
    return computeConversionHash({ name, img, prototypeToken, system, items, effects });
  }
  if ("results" in doc) {
    const { name, img, description, formula, results } = doc;
    return computeConversionHash({ name, img, description, formula, results });
  }
  const { name, type, img, system, effects } = doc;
  return computeConversionHash(type === "spell" ? { name, img, system, effects } : { name, type, img, system, effects });
}

/**
 * Try the already eligible donor's native mechanics on a fresh base. No identity matching,
 * icon selection, hashing or flag attribution here; composition owns those decisions.
 * @template {Dnd5eSpellDocumentData | Dnd5eGenericItemDocumentData} TDoc
 * @param {TDoc} convertedDoc
 * @param {SrdSpellLike} donor
 * @param {import('../../../types/compose.d.ts').ComposeHints["reuseExclusions"]} exclusions
 * @param {import('../../../types/foundry-dnd5e.d.ts').SpellDisplayNameMode | undefined} nameMode
 */
export function applyItemMechanics(convertedDoc, donor, exclusions, nameMode) {
  const doc = structuredClone(convertedDoc);
  const isSpell = doc.type === "spell";
  let reusedActivities = false;
  let reusedAdvancement = false;
  let reusedEffects = false;

  if (!exclusions?.ignoreSrdActivities && "activities" in doc.system) {
    const activities = toPlainActivities(donor.system?.activities);
    if (Object.keys(activities).length) {
      doc.system.activities = activities;
      reusedActivities = true;
    }
  }
  if (!isSpell && !exclusions?.ignoreSrdAdvancement && Array.isArray(doc.system.advancement)) {
    const advancement = toPlainAdvancements(donor.system?.advancement);
    if (advancement.length) {
      doc.system.advancement = advancement;
      reusedAdvancement = true;
    }
  }
  if (!exclusions?.ignoreSrdEffects && donor.effects != null && (!isSpell || reusedActivities)) {
    const effects = toPlainEffects(donor.effects);
    if (isSpell || (effects.length && (reusedActivities || !doc.effects.length))) {
      doc.effects = effects;
      reusedEffects = true;
    }
  }
  if (nameMode && convertedDoc.flags.neptunium.pairingStatus !== "en-only" && resolveAutomationLocale(convertedDoc.flags.neptunium.textLanguage) === "zh" && (reusedActivities || reusedEffects)) {
    localizeDocumentAutomationLabels(doc, {
      locale: "zh",
      parentEnglishName: doc.flags.neptunium.englishName,
      parentDisplayName: doc.name,
    });
  }
  return { document: doc, reusedActivities, reusedAdvancement, reusedEffects };
}

/**
 * Inspect an already eligible actor without cloning or importing its mechanics. Keep a real
 * token separate from a portrait fallback so callers with multiple donors can prefer a real token.
 * @param {Dnd5eNpcDocumentData} doc
 * @param {SrdSpellLike} candidate
 */
export function getMonsterReuseArt(doc, candidate) {
  const portrait = typeof candidate.img === "string" && shouldAdoptReuseIcon(candidate.img, doc.img)
    ? candidate.img.trim() : null;
  const src = candidate.prototypeToken?.texture?.src;
  const token = typeof src === "string" && shouldAdoptReuseIcon(src, doc.prototypeToken.texture.src)
    ? src.trim() : null;
  const portraitAsToken = portrait && isNonSpecificReuseIcon(doc.prototypeToken.texture.src) ? portrait : null;
  /** @type {Array<{ index: number, img: string }>} */
  const itemIcons = [];
  const items = unwrapInspectableEmbeddedItems(candidate.items);
  if (items.length && Array.isArray(doc.items)) {
    for (const [index, item] of doc.items.entries()) {
      if (!item || typeof item !== "object") continue;
      const matched = matchEmbeddedFeatureByName(
        /** @type {EmbeddedFeatureLike} */ (/** @type {unknown} */ (item)), items,
      );
      if (typeof matched?.img === "string" && shouldAdoptReuseIcon(matched.img, item.img)) {
        itemIcons.push({ index, img: matched.img.trim() });
      }
    }
  }
  return { portrait, token, portraitAsToken, itemIcons };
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
