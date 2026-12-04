// @ts-check

import { convertSourceMeta, STANDARD_MONSTER_TYPES, validAsciiIdentifier } from "./conversion-utils.mjs";
import { classifyItemDocumentType } from "./item-converter.mjs";
import { formatPrerequisiteText } from "./prerequisite-renderer.mjs";

/** @typedef {import('../../../types/snapshot.d.ts').PhysicalItemIndexIdentity} PhysicalItemIndexIdentity */
/** @typedef {import('../../../types/snapshot.d.ts').FeatureIndexPrerequisite} FeatureIndexPrerequisite */
/** @typedef {import('../../../types/snapshot.d.ts').GenericEntityIndexEntry} GenericEntityIndexEntry */

/** Core 5etools codes identify editions, independently of the entry's rules field or library.
 * @type {ReadonlyMap<string, string>} */
const CORE_PUBLICATIONS = new Map([
  ["PHB", "phb14"], ["XPHB", "phb24"], ["DMG", "dmg14"], ["XDMG", "dmg24"],
  ["MM", "mm14"], ["XMM", "mm25"],
]);

/** @param {Pick<GenericEntityIndexEntry, "library" | "rulesEdition" | "source">} entry */
export function virtualIndexSource(entry) {
  const source = convertSourceMeta(entry, null);
  const code = entry.source.trim();
  source.book = CORE_PUBLICATIONS.get(code.toUpperCase()) ?? code;
  source.custom = "";
  return source;
}

/**
 * dnd5e formatIdentifier / Foundry strict slug for English names. Punctuation is removed,
 * not turned into extra word boundaries. Never use the display name or a private hash.
 * @param {unknown} name
 * @param {ReadonlySet<string>} [extraReserved]
 */
export function virtualIndexIdentifier(name, extraReserved) {
  if (typeof name !== "string") return "";
  const ascii = name.trim().normalize("NFKD").replace(/\p{M}/gu, "").replace(/[‘’]/g, "'");
  if (/[^\x20-\x7e\s]/.test(ascii)) return "";
  const slug = ascii.toLowerCase().replace(/(\w+)[\\|/](\w+)/g, "$1-$2")
    .replaceAll("&", "and").replaceAll("|", "or")
    .replaceAll("$", "dollar").replaceAll("%", "percent").replaceAll("<", "less").replaceAll(">", "greater")
    .replace(/[\s-]+/g, "-").replace(/[^a-z0-9-]/g, "");
  return validAsciiIdentifier(slug, extraReserved) ? slug : "";
}

// dnd5e equipment base IDs differ from identifiers (Leather Armor -> leather,
// Light Crossbow -> lightcrossbow). Only normalize an explicit base UID or a baseitem itself.
/** @type {ReadonlyMap<string, string>} */
const ARMOR_BASES = new Map([
  ["paddedarmor", "padded"], ["leatherarmor", "leather"], ["studdedleatherarmor", "studded"],
  ["studdedleather", "studded"], ["hidearmor", "hide"], ["halfplatearmor", "halfplate"],
  ["splintarmor", "splint"], ["platearmor", "plate"],
]);
const ARMOR_CODES = new Set(["LA", "MA", "HA", "S"]);
const LOOT_CODES = new Set(["G", "$", "TG", "TAH"]);

/**
 * Keep converter classification but not its playable defaults for missing weapon evidence.
 * Also accepts the sparse {type, rarity} facts available in older immutable indexes.
 * @param {Record<string, unknown>} raw
 * @param {Pick<GenericEntityIndexEntry, "englishName" | "chineseName" | "subprop">} entry
 * @returns {PhysicalItemIndexIdentity}
 */
export function physicalItemIndexIdentity(raw, entry) {
  const { docType, systemType, typeCode } = classifyItemDocumentType(raw, entry.englishName,
    entry.englishName ? null : entry.chineseName);
  /** @type {PhysicalItemIndexIdentity} */
  const identity = { type: docType };
  if (entry.subprop === "magicvariant" || (docType === "loot" && !LOOT_CODES.has(typeCode))) return identity;
  if (docType === "equipment" && systemType.value === "trinket" && !["W", "SCF"].includes(typeCode)
    && raw.wondrous !== true) return identity; // Rarity or attunement alone is not a category.
  if (docType === "weapon") {
    const category = String(raw.weaponCategory ?? "").toLowerCase();
    const code = String(raw.type ?? "").split("|")[0].trim().toUpperCase();
    if (!["simple", "martial"].includes(category) || !["M", "R"].includes(code)) return identity;
  }

  if (docType === "weapon" || (docType === "equipment" && ARMOR_CODES.has(typeCode))) {
    const baseName = typeof raw.baseItem === "string" ? raw.baseItem.split("|")[0]
      : entry.subprop === "baseitem" ? entry.englishName : null;
    const base = virtualIndexIdentifier(baseName).replaceAll("-", "");
    systemType.baseItem = (docType === "equipment" && ARMOR_BASES.get(base)) || base;
  }
  const weaponBonus = docType === "weapon" || systemType.value === "ammo";
  // A bonus to only one roll does not establish the native general magical bonus.
  if (weaponBonus && (raw.bonusWeaponAttack != null || raw.bonusWeaponDamage != null)) return identity;
  const bonus = weaponBonus ? raw.bonusWeapon
    : docType === "equipment" ? raw.bonusAc ?? raw.bonusShield : null;
  if (bonus != null) {
    if ((typeof bonus !== "number" && typeof bonus !== "string")
      || !/^[+-]?\d+$/.test(String(bonus).trim()) || !Number.isSafeInteger(Number(bonus))) return identity;
    identity.magicalBonus = Number(bonus);
  }
  if (systemType.value || systemType.baseItem) identity.classification = systemType;
  return identity;
}

/**
 * Preserve only gates representable by the native identity fields. Null means a gate
 * exists but cannot be projected; never turn it into an unconditional feat. In
 * particular, Truesight interprets a class feature's requirements text as an owner.
 * @param {unknown} raw
 * @param {boolean} classFeature
 * @returns {FeatureIndexPrerequisite | null | undefined}
 */
function featurePrerequisite(raw, classFeature) {
  if (!raw || (Array.isArray(raw) && !raw.length)) return undefined;
  const gate = Array.isArray(raw) && raw.length === 1 ? raw[0] : raw;
  if (typeof gate === "string" && !classFeature && gate.trim()) return { requirements: gate.trim() };
  if (!gate || typeof gate !== "object" || Array.isArray(gate)) return null;
  const rest = { ...gate };
  /** @type {FeatureIndexPrerequisite} */
  const evidence = {};
  if (Number.isInteger(rest.level)) {
    evidence.level = rest.level;
    delete rest.level;
  } else if (classFeature && rest.level?.class?.name && !rest.level.subclass && Number.isInteger(rest.level.level)) {
    const owner = virtualIndexIdentifier(rest.level.class.name);
    if (owner) {
      evidence.classIdentifier = owner;
      evidence.level = rest.level.level;
      delete rest.level;
    }
  }
  for (const key of ["feature", "feat"]) {
    const refs = rest[key];
    if (!Array.isArray(refs) || refs.length !== 1 || typeof refs[0] !== "string") continue;
    const id = virtualIndexIdentifier(refs[0].split("|")[0]);
    if (!id) continue;
    (evidence.items ??= []).push(id);
    delete rest[key];
  }
  if (Object.keys(rest).length) {
    // Keep simple free text on a general feat. Rendering arbitrary predicates would
    // lose alternatives / unknown keys and make two different gates look identical.
    if (classFeature || Object.keys(rest).length !== 1 || typeof rest.other !== "string") return null;
    const requirements = formatPrerequisiteText(rest, "en");
    if (!requirements) return null;
    evidence.requirements = requirements;
  }
  return evidence;
}

/**
 * Save only small identity fields from the structural (English first) record. The runtime never
 * needs shards, item descriptions, grants or a Truesight installation to build virtual rows.
 * @param {GenericEntityIndexEntry} entry
 * @param {Record<string, unknown>} raw
 * @returns {Partial<GenericEntityIndexEntry>}
 */
export function collectGenericIndexEvidence(entry, raw) {
  if (entry.prop === "item") return { itemIdentity: physicalItemIndexIdentity(raw, entry) };
  if (entry.prop === "feat" || entry.prop === "optionalfeature") {
    const gate = featurePrerequisite(raw.prerequisite, entry.prop === "optionalfeature");
    return {
      ...(entry.prop === "feat" && typeof raw.category === "string" ? { featCategory: raw.category } : {}),
      ...(gate !== undefined ? { featurePrerequisite: gate } : {}),
    };
  }
  if (entry.prop === "race") {
    // Humanoid is the 5etools species default. A choice of types is not a single identity.
    const types = raw.creatureTypes ?? ["humanoid"];
    const tags = raw.creatureTypeTags;
    if (!Array.isArray(types) || types.length !== 1 || !STANDARD_MONSTER_TYPES.has(types[0])
      || (tags != null && (!Array.isArray(tags) || tags.length > 1))) return {};
    const species = tags?.[0] ?? (entry.subprop === "subrace" ? raw.raceName : entry.englishName);
    if (typeof species !== "string") return {};
    return { speciesType: { value: types[0], subtype: entry.rulesEdition === "2014" ? species.toLowerCase() : species } };
  }
  return {};
}
