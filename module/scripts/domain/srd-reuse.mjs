// @ts-check

import { computeConversionHash } from "./conversion-utils.mjs";

/** @typedef {import('../../../types/fiveetools.d.ts').EntityType} EntityType */
/** @typedef {import('../../../types/fiveetools.d.ts').RulesEdition} RulesEdition */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eActiveEffectData} Dnd5eActiveEffectData */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eActivity} Dnd5eActivity */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eGenericItemDocumentData} Dnd5eGenericItemDocumentData */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eNpcDocumentData} Dnd5eNpcDocumentData */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eRollTableDocumentData} Dnd5eRollTableDocumentData */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eSpellDocumentData} Dnd5eSpellDocumentData */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SrdReuseOptions} SrdReuseOptions */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SrdReuseResult} SrdReuseResult */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SrdSpellLike} SrdSpellLike */

const GENERIC_PLACEHOLDER_IMG = "icons/svg/mystery-man.svg";

/** @type {Readonly<Record<"2014" | "2024", readonly string[]>>} */
export const OFFICIAL_SPELL_PACKS_BY_EDITION = Object.freeze({
  "2024": Object.freeze(["dnd-players-handbook.spells", "dnd5e.spells24"]),
  "2014": Object.freeze(["dnd5e.spells"]),
});

/** @type {Readonly<Record<"2014" | "2024", readonly string[]>>} */
export const OFFICIAL_MONSTER_PACKS_BY_EDITION = Object.freeze({
  "2024": Object.freeze(["dnd-monster-manual.actors", "dnd5e.actors24"]),
  "2014": Object.freeze(["dnd5e.monsters"]),
});

/**
 * Strict edition-isolated official compendium pack priority table across all M2–M6 entity types.
 * Never crosses between 2014 (`dnd5e.*`) and 2024 (`dnd5e.*24` / `dnd-players-handbook.*` / `dnd-dungeon-masters-guide.*`).
 * @type {Readonly<Partial<Record<EntityType, Readonly<Record<"2014" | "2024", readonly string[]>>>>>}
 */
export const OFFICIAL_PACKS_BY_ENTITY = Object.freeze({
  spell: OFFICIAL_SPELL_PACKS_BY_EDITION,
  monster: OFFICIAL_MONSTER_PACKS_BY_EDITION,
  item: Object.freeze({
    "2024": Object.freeze(["dnd-players-handbook.equipment", "dnd-dungeon-masters-guide.equipment", "dnd5e.equipment24"]),
    "2014": Object.freeze(["dnd5e.items", "dnd5e.tradegoods"]),
  }),
  feat: Object.freeze({
    "2024": Object.freeze(["dnd-players-handbook.feats", "dnd5e.feats24"]),
    "2014": Object.freeze(["dnd5e.feats", "dnd5e.classfeatures"]),
  }),
  optionalfeature: Object.freeze({
    "2024": Object.freeze(["dnd-players-handbook.classes", "dnd-players-handbook.feats", "dnd5e.classes24", "dnd5e.feats24"]),
    "2014": Object.freeze(["dnd5e.classfeatures", "dnd5e.feats"]),
  }),
  race: Object.freeze({
    "2024": Object.freeze(["dnd-players-handbook.origins", "dnd5e.origins24"]),
    "2014": Object.freeze(["dnd5e.races"]),
  }),
  background: Object.freeze({
    "2024": Object.freeze(["dnd-players-handbook.origins", "dnd5e.origins24"]),
    "2014": Object.freeze(["dnd5e.backgrounds"]),
  }),
  class: Object.freeze({
    "2024": Object.freeze(["dnd-players-handbook.classes", "dnd5e.classes24"]),
    "2014": Object.freeze(["dnd5e.classes"]),
  }),
  subclass: Object.freeze({
    "2024": Object.freeze(["dnd-players-handbook.classes", "dnd5e.classes24"]),
    "2014": Object.freeze(["dnd5e.subclasses"]),
  }),
  classFeature: Object.freeze({
    "2024": Object.freeze(["dnd-players-handbook.classes", "dnd5e.classes24", "dnd5e.classfeatures24"]),
    "2014": Object.freeze(["dnd5e.classfeatures"]),
  }),
  subclassFeature: Object.freeze({
    "2024": Object.freeze(["dnd-players-handbook.classes", "dnd5e.classes24", "dnd5e.classfeatures24"]),
    "2014": Object.freeze(["dnd5e.classfeatures"]),
  }),
  table: Object.freeze({
    "2024": Object.freeze(["dnd-players-handbook.tables", "dnd-dungeon-masters-guide.tables", "dnd5e.tables24"]),
    "2014": Object.freeze(["dnd5e.tables"]),
  }),
  action: Object.freeze({
    "2024": Object.freeze(["dnd-players-handbook.content", "dnd-dungeon-masters-guide.content", "dnd5e.content24"]),
    "2014": Object.freeze(["dnd5e.rules"]),
  }),
  condition: Object.freeze({
    "2024": Object.freeze(["dnd-players-handbook.content", "dnd-dungeon-masters-guide.content", "dnd5e.content24"]),
    "2014": Object.freeze(["dnd5e.rules"]),
  }),
});

/**
 * Shared strict edition pack filter helper.
 * @param {Readonly<Record<"2014" | "2024", readonly string[]>> | undefined} packTable
 * @param {RulesEdition} rulesEdition
 * @param {Iterable<string>} availablePackIds
 * @returns {string[]}
 */
function selectPacksByEditionTable(packTable, rulesEdition, availablePackIds) {
  if (!packTable || (rulesEdition !== "2014" && rulesEdition !== "2024")) {
    return [];
  }
  const available = new Set(availablePackIds);
  return packTable[rulesEdition].filter(packId => available.has(packId));
}

/**
 * Extract canonical original English name from a compendium index row or document,
 * supporting read-only Babele `flags.babele.originalName` without requiring Babele.
 * @param {SrdSpellLike | null | undefined} row
 * @returns {string}
 */
export function resolvePackEntryOriginalName(row) {
  if (!row || typeof row !== "object") return "";
  const candidates = [
    row.flags?.babele?.originalName,
    row.flags?.neptunium?.englishName,
    row.originalName,
    row.name,
  ];
  for (const candidate of candidates) {
    if (typeof candidate === "string") {
      const trimmed = candidate.trim();
      if (trimmed) return trimmed;
    }
  }
  return "";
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
  return selectPacksByEditionTable(OFFICIAL_PACKS_BY_ENTITY[entityType], rulesEdition, availablePackIds);
}

/**
 * Return ordered candidate official compendium spell pack IDs matching a strict rules edition.
 * @param {RulesEdition} rulesEdition
 * @param {Iterable<string>} availablePackIds
 * @returns {string[]}
 */
export function selectCandidatePackIds(rulesEdition, availablePackIds) {
  return selectPacksByEditionTable(OFFICIAL_SPELL_PACKS_BY_EDITION, rulesEdition, availablePackIds);
}

/**
 * Return ordered candidate official compendium monster pack IDs matching a strict rules edition.
 * @param {RulesEdition} rulesEdition
 * @param {Iterable<string>} availablePackIds
 * @returns {string[]}
 */
export function selectCandidateMonsterPackIds(rulesEdition, availablePackIds) {
  return selectPacksByEditionTable(OFFICIAL_MONSTER_PACKS_BY_EDITION, rulesEdition, availablePackIds);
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
function toPlainActivities(rawActivities) {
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
function toPlainAdvancements(rawAdvancement) {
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
function toPlainEffects(rawEffects) {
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
 * Reuse official SRD icon, native activities, and embedded effects on top of a converted spell
 * while keeping Neptunium's localized name, description, source metadata, and `flags.neptunium`.
 * @param {Dnd5eSpellDocumentData} convertedDoc
 * @param {SrdSpellLike | null | undefined} srdDoc
 * @param {SrdReuseOptions} [options]
 * @returns {SrdReuseResult}
 */
export function applySrdReuse(convertedDoc, srdDoc, options = {}) {
  const doc = structuredClone(convertedDoc);
  if (!srdDoc || typeof srdDoc !== "object") {
    return {
      document: doc,
      reusedIcon: false,
      reusedActivities: false,
      srdSourceUuid: null,
    };
  }

  const reuseIcon = options.reuseIcon !== false;
  const reuseActivities = options.reuseActivities !== false && !options.ignoreSrdActivities;
  const reuseEffects = reuseActivities && !options.ignoreSrdEffects;

  let reusedIcon = false;
  let reusedActivities = false;
  const srdSourceUuid = typeof srdDoc.uuid === "string" && srdDoc.uuid.trim()
    ? srdDoc.uuid.trim()
    : null;

  if (reuseIcon && typeof srdDoc.img === "string") {
    const trimmedImg = srdDoc.img.trim();
    if (trimmedImg && trimmedImg !== GENERIC_PLACEHOLDER_IMG) {
      doc.img = trimmedImg;
      reusedIcon = true;
    }
  }

  const srdActivities = toPlainActivities(srdDoc.system?.activities);
  if (reuseActivities && Object.keys(srdActivities).length > 0) {
    doc.system.activities = srdActivities;
    reusedActivities = true;

    if (reuseEffects && srdDoc.effects != null) {
      doc.effects = toPlainEffects(srdDoc.effects);
    }
  }

  if (reusedActivities) {
    doc.flags.neptunium.automationSource = "srd-reuse";
  }
  if (srdSourceUuid) {
    doc.flags.neptunium.srdSourceUuid = srdSourceUuid;
  }

  doc.flags.neptunium.conversionHash = computeConversionHash({
    name: doc.name,
    img: doc.img,
    system: doc.system,
    effects: doc.effects,
  });

  return {
    document: doc,
    reusedIcon,
    reusedActivities,
    srdSourceUuid,
  };
}

/**
 * Reuse official SRD icon, native `Activities`, `Advancement`, and `ActiveEffect` on top of any converted M5/M6 Item
 * (`item`, `feat`, `optionalfeature`, `race`, `background`, `class`, `subclass`, `classFeature`, `subclassFeature`)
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

  const reuseIcon = options.reuseIcon !== false;
  const reuseActivities = options.reuseActivities !== false && !options.ignoreSrdActivities;
  const reuseAdvancement = options.reuseAdvancement !== false && !options.ignoreSrdAdvancement;
  const reuseEffects = !options.ignoreSrdEffects;

  let reusedIcon = false;
  let reusedActivities = false;
  let reusedAdvancement = false;
  let reusedEffects = false;
  const srdSourceUuid = typeof srdDoc.uuid === "string" && srdDoc.uuid.trim()
    ? srdDoc.uuid.trim()
    : null;

  if (reuseIcon && typeof srdDoc.img === "string") {
    const trimmedImg = srdDoc.img.trim();
    if (trimmedImg && trimmedImg !== GENERIC_PLACEHOLDER_IMG) {
      doc.img = trimmedImg;
      reusedIcon = true;
    }
  }

  const srdActivities = toPlainActivities(srdDoc.system?.activities);
  if (reuseActivities && Object.keys(srdActivities).length > 0 && "activities" in doc.system) {
    doc.system.activities = srdActivities;
    reusedActivities = true;
  }

  const srdAdvancements = toPlainAdvancements(srdDoc.system?.advancement);
  if (reuseAdvancement && srdAdvancements.length > 0 && Array.isArray(doc.system.advancement)) {
    doc.system.advancement = srdAdvancements;
    reusedAdvancement = true;
  }

  if (reuseEffects && srdDoc.effects != null) {
    const plainEffects = toPlainEffects(srdDoc.effects);
    if (plainEffects.length > 0 && (reusedActivities || doc.effects.length === 0)) {
      doc.effects = plainEffects;
      reusedEffects = true;
    }
  }

  if (reusedActivities || reusedAdvancement || reusedEffects) {
    doc.flags.neptunium.automationSource = "srd-reuse";
  }
  if (srdSourceUuid) {
    doc.flags.neptunium.srdSourceUuid = srdSourceUuid;
  }

  doc.flags.neptunium.conversionHash = computeConversionHash({
    name: doc.name,
    type: doc.type,
    img: doc.img,
    system: doc.system,
    effects: doc.effects,
  });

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
 * Reuse official SRD icon on a converted `RollTable` while preserving localized Chinese name, description, and results.
 * @param {Dnd5eRollTableDocumentData} convertedDoc
 * @param {SrdSpellLike | null | undefined} srdDoc
 * @returns {{ document: Dnd5eRollTableDocumentData, reusedIcon: boolean, srdSourceUuid: string | null }}
 */
export function applyTableSrdReuse(convertedDoc, srdDoc) {
  const doc = structuredClone(convertedDoc);
  if (!srdDoc || typeof srdDoc !== "object") {
    return { document: doc, reusedIcon: false, srdSourceUuid: null };
  }
  let reusedIcon = false;
  const srdSourceUuid = typeof srdDoc.uuid === "string" && srdDoc.uuid.trim()
    ? srdDoc.uuid.trim()
    : null;
  if (typeof srdDoc.img === "string" && srdDoc.img.trim() && srdDoc.img.trim() !== GENERIC_PLACEHOLDER_IMG) {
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
 * Reuse official SRD portrait and token texture ONLY on top of a converted monster NPC,
 * never overwriting converted stats, actions, traits, spells, or `flags.neptunium`.
 * @param {Dnd5eNpcDocumentData} convertedDoc
 * @param {(SrdSpellLike & { prototypeToken?: { texture?: { src?: string } } }) | null | undefined} srdDoc
 * @returns {{ document: Dnd5eNpcDocumentData, reusedPortrait: boolean, srdSourceUuid: string | null }}
 */
export function applyMonsterSrdPortraitReuse(convertedDoc, srdDoc) {
  const doc = structuredClone(convertedDoc);
  if (!srdDoc || typeof srdDoc !== "object") {
    return {
      document: doc,
      reusedPortrait: false,
      srdSourceUuid: null,
    };
  }

  let reusedImg = false;
  let reusedToken = false;
  const srdSourceUuid = typeof srdDoc.uuid === "string" && srdDoc.uuid.trim()
    ? srdDoc.uuid.trim()
    : null;

  if (typeof srdDoc.img === "string") {
    const trimmed = srdDoc.img.trim();
    if (trimmed && trimmed !== GENERIC_PLACEHOLDER_IMG) {
      doc.img = trimmed;
      reusedImg = true;
    }
  }

  const tokenSrc = typeof srdDoc.prototypeToken?.texture?.src === "string"
    ? srdDoc.prototypeToken.texture.src.trim()
    : "";
  if (tokenSrc && tokenSrc !== GENERIC_PLACEHOLDER_IMG) {
    doc.prototypeToken.texture.src = tokenSrc;
    reusedToken = true;
  } else if (reusedImg && doc.prototypeToken.texture.src === GENERIC_PLACEHOLDER_IMG) {
    doc.prototypeToken.texture.src = doc.img;
    reusedToken = true;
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
    srdSourceUuid,
  };
}
