// @ts-check

import { convertSourceMeta, STANDARD_MONSTER_TYPES, validAsciiIdentifier } from "./conversion-utils.mjs";
import { classifyItemDocumentType } from "./item-converter.mjs";
import { formatPrerequisiteText } from "./prerequisite-renderer.mjs";

/** @typedef {import('../../../types/fiveetools.d.ts').UniRecord} UniRecord */
/** @typedef {import('../../../types/snapshot.d.ts').PhysicalItemIndexIdentity} PhysicalItemIndexIdentity */
/** @typedef {import('../../../types/snapshot.d.ts').FeatureIndexPrerequisite} FeatureIndexPrerequisite */
/** @typedef {import('../../../types/snapshot.d.ts').GenericEntityIndexEntry} GenericEntityIndexEntry */

/** Core source codes identify editions, independently of the entry's rules field or library.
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
 * Keep converter classification without its playable defaults for missing weapon evidence.
 * Accepts a `5etools-uni` item `stats` object (or sparse `{ typeCode, rarity }` facts from an index).
 * @param {Record<string, any>} stats
 * @param {Pick<GenericEntityIndexEntry, "englishName" | "chineseName" | "subprop">} entry
 * @returns {PhysicalItemIndexIdentity}
 */
export function physicalItemIndexIdentity(stats, entry) {
  const { docType, systemType, typeCode } = classifyItemDocumentType(stats, entry.englishName,
    entry.englishName ? null : entry.chineseName);
  /** @type {PhysicalItemIndexIdentity} */
  const identity = { type: docType };
  if (entry.subprop === "magicvariant" || (docType === "loot" && !LOOT_CODES.has(typeCode))) return identity;
  if (docType === "equipment" && systemType.value === "trinket" && !["W", "SCF"].includes(typeCode)
    && stats?.wondrous !== true) return identity; // Rarity or attunement alone is not a category.
  if (docType === "weapon") {
    const category = String(stats?.weapon?.category ?? "").toLowerCase();
    const code = String(stats?.typeCode ?? stats?.type ?? "").split("|")[0].trim().toUpperCase();
    if (!["simple", "martial"].includes(category) || !["M", "R"].includes(code)) return identity;
  }

  if (docType === "weapon" || (docType === "equipment" && ARMOR_CODES.has(typeCode))) {
    const baseName = typeof stats?.baseItem === "string" ? stats.baseItem.split("|")[0]
      : entry.subprop === "baseitem" ? entry.englishName : null;
    const base = virtualIndexIdentifier(baseName).replaceAll("-", "");
    systemType.baseItem = (docType === "equipment" && ARMOR_BASES.get(base)) || base;
  }
  const bonuses = stats?.bonuses && typeof stats.bonuses === "object" ? stats.bonuses : null;
  const weaponBonus = docType === "weapon" || systemType.value === "ammo";
  // A bonus to only one roll does not establish the native general magical bonus.
  if (weaponBonus && (bonuses?.bonusWeaponAttack != null || bonuses?.bonusWeaponDamage != null)) return identity;
  const bonus = weaponBonus ? bonuses?.bonusWeapon
    : docType === "equipment" ? (bonuses?.bonusAc ?? bonuses?.bonusShield) : null;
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
    if (classFeature || Object.keys(rest).length !== 1 || typeof rest.other !== "string") return null;
    const requirements = formatPrerequisiteText(rest, "en");
    if (!requirements) return null;
    evidence.requirements = requirements;
  }
  return evidence;
}

/**
 * Save only small identity fields from a `5etools-uni` `UniRecord`. The runtime never
 * needs shards, item descriptions, grants or a Truesight installation to build virtual rows.
 * @param {GenericEntityIndexEntry} entry
 * @param {UniRecord} uni
 * @returns {Partial<GenericEntityIndexEntry>}
 */
export function collectGenericIndexEvidence(entry, uni) {
  const stats = uni?.stats ?? {};
  if (entry.prop === "item") return { itemIdentity: physicalItemIndexIdentity(stats, entry) };
  if (entry.prop === "feat" || entry.prop === "optionalfeature") {
    const gate = featurePrerequisite(stats.prerequisite, entry.prop === "optionalfeature");
    return {
      ...(entry.prop === "feat" && typeof stats.category === "string" ? { featCategory: stats.category } : {}),
      ...(gate !== undefined ? { featurePrerequisite: gate } : {}),
    };
  }
  if (entry.prop === "race") {
    const types = stats.creatureTypes;
    const tags = stats.creatureTypeTags;
    if (!Array.isArray(types) || types.length !== 1 || !STANDARD_MONSTER_TYPES.has(types[0])
      || (tags != null && (!Array.isArray(tags) || tags.length > 1))) return {};
    const ownerSpecies = typeof uni?.meta?.owner?.speciesSlug === "string"
      ? uni.meta.owner.speciesSlug.replace(/-/g, " ")
      : null;
    const species = tags?.[0] ?? (entry.subprop === "subrace" ? ownerSpecies : entry.englishName);
    if (typeof species !== "string") return {};
    return { speciesType: { value: types[0], subtype: entry.rulesEdition === "2014" ? species.toLowerCase() : species } };
  }
  return {};
}
