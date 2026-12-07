// @ts-check

import { SPELL_SCHOOL_MAP } from "../domain/conversion-utils.mjs";
import { normalizeItemRarity } from "../domain/item-converter.mjs";

/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eLabelResolver} Dnd5eLabelResolver */

/**
 * `dnd5e` Item document types whose `system.type.value` / `subtype` are enumerated by a `CONFIG.DND5E` table.
 * @type {Readonly<Record<string, string>>}
 */
const ITEM_TYPE_VALUE_TABLES = Object.freeze({
  weapon: "weaponTypes",
  equipment: "equipmentTypes",
  consumable: "consumableTypes",
  tool: "toolTypes",
  loot: "lootTypes",
  feat: "featureTypes",
});

/**
 * 5etools rarities that `dnd5e` does not enumerate, mapped to Neptunium `NEPTUNIUM.Rarity.*` keys.
 * @type {Readonly<Record<string, string>>}
 */
const NEPTUNIUM_RARITY_KEYS = Object.freeze({
  none: "None",
  varies: "Varies",
  unknown: "Unknown",
  "unknown (magic)": "UnknownMagic",
});

/**
 * 5etools spell school codes that `dnd5e` does not enumerate, mapped to Neptunium `NEPTUNIUM.School.*` keys.
 * @type {Readonly<Record<string, string>>}
 */
const NEPTUNIUM_SCHOOL_KEYS = Object.freeze({
  P: "Psionic",
  PSIONIC: "Psionic",
});

/** Matches an untranslated Foundry i18n key such as `DND5E.Action` or `TYPES.Item.weapon`. */
const I18N_KEY_PATTERN = /^[A-Z][A-Z0-9_-]*\.[\w.-]+$/;

/**
 * Read the display text from a `CONFIG.DND5E` table entry, which is either a plain string or an object
 * carrying one of the given fields (`label`, `abbreviation`, `name`).
 * @param {unknown} entry
 * @param {readonly string[]} fields
 * @returns {string | null}
 */
function readEntryText(entry, fields) {
  if (typeof entry === "string") return entry || null;
  if (!entry || typeof entry !== "object") return null;
  const record = /** @type {Record<string, unknown>} */ (entry);
  for (const field of fields) {
    const value = record[field];
    if (typeof value === "string" && value) return value;
  }
  return null;
}

/**
 * Read `table[key]` from a plain object or proxy without throwing on missing tables.
 * @param {unknown} table
 * @param {string} key
 * @returns {unknown}
 */
function readTableEntry(table, key) {
  if (!table || typeof table !== "object" || !key) return undefined;
  return /** @type {Record<string, unknown>} */ (table)[key];
}

/**
 * Depth-first search through the nested `CONFIG.DND5E.languages` category tree.
 * @param {unknown} tree
 * @param {string} key
 * @returns {unknown}
 */
function findLanguageEntry(tree, key) {
  if (!tree || typeof tree !== "object") return undefined;
  for (const [entryKey, entry] of Object.entries(/** @type {Record<string, unknown>} */ (tree))) {
    if (entryKey === key) return entry;
    if (entry && typeof entry === "object" && "children" in entry) {
      const found = findLanguageEntry(/** @type {{ children?: unknown }} */ (entry).children, key);
      if (found !== undefined) return found;
    }
  }
  return undefined;
}

/**
 * Create the runtime label resolver for `dnd5e` enumeration keys shown in Neptunium browser details and filters.
 *
 * Labels come from `CONFIG.DND5E` (already pre-localized by the system) and pass through `localize` so that
 * unlocalized i18n keys still resolve; any missing table, entry, or translation falls back to the raw key.
 *
 * @param {{
 *   getConfig?: () => unknown,
 *   localize?: (key: string) => string,
 * }} [deps]
 * @returns {Dnd5eLabelResolver}
 */
export function createDnd5eLabelResolver(deps = {}) {
  const {
    getConfig = () => (typeof CONFIG !== "undefined" ? /** @type {{ DND5E?: unknown }} */ (CONFIG).DND5E : undefined),
    localize = key => (typeof game !== "undefined" ? game.i18n?.localize?.(key) : undefined) ?? key,
  } = deps;

  /**
   * Localize a label candidate, rejecting untranslated i18n keys.
   * @param {string | null} text
   * @returns {string | null}
   */
  const finish = text => {
    if (!text) return null;
    const localized = localize(text);
    const result = typeof localized === "string" && localized ? localized : text;
    return I18N_KEY_PATTERN.test(result) ? null : result;
  };

  /**
   * @param {string} tableName
   * @returns {unknown}
   */
  const table = tableName => readTableEntry(getConfig(), tableName);

  /**
   * Resolve `CONFIG.DND5E[tableName][key]` to display text, falling back to the raw key.
   * @param {string} tableName
   * @param {string | null | undefined} key
   * @param {readonly string[]} [fields]
   * @returns {string}
   */
  const lookup = (tableName, key, fields = ["label"]) => {
    const raw = typeof key === "string" ? key : "";
    if (!raw) return "";
    return finish(readEntryText(readTableEntry(table(tableName), raw), fields)) ?? raw;
  };

  /**
   * Resolve a Foundry core i18n key, falling back to the raw value.
   * @param {string} i18nKey
   * @param {string} raw
   * @returns {string}
   */
  const core = (i18nKey, raw) => {
    if (!raw) return "";
    const localized = localize(i18nKey);
    return localized && localized !== i18nKey ? localized : raw;
  };

  return {
    activationType: type => {
      const raw = type ?? "";
      if (!raw) return "";
      return finish(readEntryText(readTableEntry(table("activityActivationTypes"), raw), ["label"]))
        ?? finish(readEntryText(readTableEntry(table("abilityActivationTypes"), raw), ["label"]))
        ?? raw;
    },
    distanceUnit: units => {
      const raw = units ?? "";
      if (!raw) return "";
      return finish(readEntryText(readTableEntry(table("movementUnits"), raw), ["abbreviation", "label"]))
        ?? finish(readEntryText(readTableEntry(table("distanceUnits"), raw), ["label"]))
        ?? raw;
    },
    timeUnit: units => lookup("timePeriods", units),
    itemProperty: key => lookup("itemProperties", key),
    movementType: key => lookup("movementTypes", key),
    sense: key => lookup("senses", key),
    damageType: key => lookup("damageTypes", key),
    condition: key => lookup("conditionTypes", key, ["name", "label"]),
    language: key => {
      const raw = key ?? "";
      if (!raw) return "";
      return finish(readEntryText(findLanguageEntry(table("languages"), raw), ["label"])) ?? raw;
    },
    skill: key => lookup("skills", key),
    abilityAbbreviation: key => lookup("abilities", key, ["abbreviation", "label"]),
    rarity: rarity => {
      const raw = typeof rarity === "string" ? rarity.trim() : "";
      if (!raw) return "";
      const dnd5eKey = normalizeItemRarity(raw);
      const systemLabel = dnd5eKey ? finish(readEntryText(readTableEntry(table("itemRarity"), dnd5eKey), ["label"])) : null;
      if (systemLabel) return systemLabel;
      const neptuniumKey = NEPTUNIUM_RARITY_KEYS[raw.toLowerCase()];
      return neptuniumKey ? core(`NEPTUNIUM.Rarity.${neptuniumKey}`, raw) : raw;
    },
    spellSchool: school => {
      const raw = typeof school === "string" ? school.trim() : "";
      if (!raw) return "";
      const code = raw.toUpperCase();
      const lower = raw.toLowerCase();
      const dnd5eKey = SPELL_SCHOOL_MAP[code] ?? SPELL_SCHOOL_MAP[lower] ?? lower;
      const systemLabel = finish(readEntryText(readTableEntry(table("spellSchools"), dnd5eKey), ["label"]));
      if (systemLabel) return systemLabel;
      const neptuniumKey = NEPTUNIUM_SCHOOL_KEYS[code];
      return neptuniumKey ? core(`NEPTUNIUM.School.${neptuniumKey}`, raw) : raw;
    },
    weightUnit: units => lookup("weightUnits", units, ["abbreviation", "label"]),
    currency: denomination => lookup("currencies", denomination, ["abbreviation", "label"]),
    documentName: name => core(`DOCUMENT.${name ?? ""}`, name ?? ""),
    itemType: type => core(`TYPES.Item.${type ?? ""}`, type ?? ""),
    itemTypeValue: (itemType, value) => {
      if (!value) return "";
      const tableName = ITEM_TYPE_VALUE_TABLES[itemType ?? ""];
      return tableName ? lookup(tableName, value) : (value ?? "");
    },
    itemSubtype: (itemType, value, subtype) => {
      const raw = subtype ?? "";
      if (!raw) return "";
      const tableName = ITEM_TYPE_VALUE_TABLES[itemType ?? ""];
      const parent = tableName ? readTableEntry(table(tableName), value ?? "") : undefined;
      const subtypes = parent && typeof parent === "object" ? /** @type {{ subtypes?: unknown }} */ (parent).subtypes : undefined;
      return finish(readEntryText(readTableEntry(subtypes, raw), ["label"])) ?? raw;
    },
    advancementType: type => {
      const raw = type ?? "";
      if (!raw) return "";
      const config = readTableEntry(table("advancementTypes"), raw);
      /** @type {unknown} */
      let metadata;
      try {
        const documentClass = readTableEntry(config, "documentClass");
        // `metadata` is a static getter on the advancement class that `dnd5e` localizes during setup.
        metadata = typeof documentClass === "function"
          ? /** @type {{ metadata?: unknown }} */ (/** @type {unknown} */ (documentClass)).metadata
          : undefined;
      } catch {
        metadata = undefined;
      }
      return finish(readEntryText(metadata, ["title"])) ?? core(`DND5E.ADVANCEMENT.${raw}.Title`, raw);
    },
  };
}
