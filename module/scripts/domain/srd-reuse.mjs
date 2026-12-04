// @ts-check

import { computeConversionHash } from "./conversion-utils.mjs";
import { localizeDocumentAutomationLabels, resolveAutomationLocale } from "./dnd5e/automation-labels.mjs";
import {
  canReuseMechanicsForTier,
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
 * Extract canonical original English name from a compendium index row or document,
 * delegating directly to `resolveFoundryOriginalEnglishName` in `entry-correspondence.mjs`.
 * @param {SrdSpellLike | Record<string, unknown> | null | undefined} row
 * @returns {string}
 */
export function resolvePackEntryOriginalName(row) {
  return resolveFoundryOriginalEnglishName(row);
}

/**
 * Resolve tier gating flags and raw SRD UUID for reuse helpers.
 * Only confirmed or same-edition correspondence tiers (`explicit`, `strict-identity`,
 * `same-edition-reprint`) permit mechanics and icon/portrait reuse.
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
  const allowMatch = canReuseMechanicsForTier(matchTier);
  const reuseIcon = allowMatch && options.reuseIcon !== false;
  const rawSrdUuid = typeof srdDoc.uuid === "string" && srdDoc.uuid.trim()
    ? srdDoc.uuid.trim()
    : null;
  const srdSourceUuid = allowMatch ? rawSrdUuid : null;
  return { allowMechanics: allowMatch, allowVisuals: allowMatch, reuseIcon, srdSourceUuid };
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
    if (srdSourceUuid) {
      doc.flags.neptunium.srdSourceUuid = srdSourceUuid;
    }
  }

  doc.flags.neptunium.conversionHash = computeReuseDocumentHash(doc);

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
 * Reuse same-edition pack/SRD icon, native activities, and embedded effects on top of a converted spell
 * while keeping Neptunium's localized name, description, source metadata, and `flags.neptunium`.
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
 * Reuse same-edition pack/SRD icon, native `Activities`, `Advancement`, and `ActiveEffect` on top of any converted M5/M6 Item
 * (`item`, `feat`, `optionalfeature`, `race`, `background`, `class`, `subclass`, `classFeature`, `subclassFeature`, `bastion`)
 * while preserving Chinese display `name`, localized `description`, `source`, and `flags.neptunium`.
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
  doc.flags.neptunium.conversionHash = computeReuseDocumentHash(doc);
  return { document: doc, reusedIcon, srdSourceUuid };
}

/**
 * Inspect an already eligible actor without cloning or importing its mechanics. Keep a real
 * token separate from a portrait fallback so callers with multiple donors can prefer a real token.
 * @param {Dnd5eNpcDocumentData} doc
 * @param {SrdSpellLike} candidate
 * @param {boolean} [reusePortrait] Allow top-level portrait/token changes; embedded icons are independent.
 */
export function getMonsterReuseArt(doc, candidate, reusePortrait = true) {
  const portrait = reusePortrait && typeof candidate.img === "string" && shouldAdoptReuseIcon(candidate.img, doc.img)
    ? candidate.img.trim() : null;
  const src = candidate.prototypeToken?.texture?.src;
  const token = reusePortrait && typeof src === "string" && shouldAdoptReuseIcon(src, doc.prototypeToken.texture.src)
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

  const art = getMonsterReuseArt(doc, srdDoc, allowTopLevelPortrait);
  const token = art.token ?? art.portraitAsToken;
  if (art.portrait) doc.img = art.portrait;
  if (token) doc.prototypeToken.texture.src = token;
  for (const { index, img } of art.itemIcons) doc.items[index].img = img;

  if (srdSourceUuid) {
    doc.flags.neptunium.srdSourceUuid = srdSourceUuid;
  }

  doc.flags.neptunium.conversionHash = computeReuseDocumentHash(doc);

  return {
    document: doc,
    reusedPortrait: Boolean(art.portrait || token),
    reusedItemIcons: art.itemIcons.length,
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
