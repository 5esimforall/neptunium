// @ts-check

import { mapSemanticsToActivities } from "./dnd5e/activity-mapper.mjs";
import { resolveEffectiveSideData } from "./dnd5e/curated-side-data.mjs";
import {
  applyAttackOtherActivityPolicy,
  normalizeDnd5eFormula,
  sanitizeDamagePart,
  sanitizeIconPath,
} from "./dnd5e/dnd5e-rules.mjs";
import {
  DEFAULT_CONSUMABLE_IMG,
  DEFAULT_CONTAINER_IMG,
  DEFAULT_EQUIPMENT_IMG,
  DEFAULT_LOOT_IMG,
  DEFAULT_RANGED_IMG,
  DEFAULT_TOOL_IMG,
  DEFAULT_WEAPON_IMG,
  buildAsciiIdentifier,
  computeConversionHash,
  convertSourceMeta,
  createBaseActivity,
  deterministicFoundryId,
  formatDisplayName,
  parseDiceFormula,
  resolveToolInfo,
} from "./conversion-utils.mjs";
import { fnv1a32 } from "./identity.mjs";
import { formatPrerequisiteText } from "./prerequisite-renderer.mjs";
import { detectSaveDamageMode, extractPlayerFeatureSemantics } from "./semantics/index.mjs";
import { mergeSideData } from "./side-data.mjs";
import { renderEntries, selectBilingualHtml, stripTags } from "./text-renderer.mjs";

/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eActivity} Dnd5eActivity */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eGenericItemDocumentData} Dnd5eGenericItemDocumentData */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').GenericItemConversionOptions} GenericItemConversionOptions */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').GenericItemConversionResult} GenericItemConversionResult */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellAutomationSource} SpellAutomationSource */
/** @typedef {import('../../../types/snapshot.d.ts').GenericEntityShardRecord} GenericEntityShardRecord */

const ITEM_DMG_CODE_MAP = Object.freeze({
  A: "acid",
  B: "bludgeoning",
  C: "cold",
  F: "fire",
  O: "force",
  L: "lightning",
  N: "necrotic",
  P: "piercing",
  I: "poison",
  Y: "psychic",
  R: "radiant",
  S: "slashing",
  T: "thunder",
});

const WEAPON_PROP_MAP = Object.freeze({
  "2H": "two",
  A: "amm",
  AF: "amm",
  F: "fin",
  H: "hvy",
  L: "lgt",
  LD: "lod",
  R: "rch",
  RLD: "rel",
  S: "spc",
  T: "thr",
  V: "ver",
});

const VALID_MASTERIES = Object.freeze(
  new Set(["cleave", "graze", "nick", "push", "sap", "slow", "topple", "vex"]),
);

const VALID_RARITIES = Object.freeze(
  new Set(["common", "uncommon", "rare", "veryRare", "legendary", "artifact"]),
);

const RECHARGE_RECOVERY_MAP = Object.freeze({
  round: "turn",
  restShort: "sr",
  restLong: "lr",
  dawn: "dawn",
  dusk: "dusk",
  midnight: "day",
  day: "day",
});

function makeEmptyDamagePart() {
  return {
    number: null,
    denomination: null,
    bonus: "",
    types: [],
    custom: { enabled: false, formula: "" },
    scaling: { mode: /** @type {""} */ (""), number: null, formula: "" },
  };
}

const VALID_POISON_SUBTYPES = Object.freeze(new Set(["contact", "ingested", "inhaled", "injury"]));
const FOUNDRY_ITEM_UUID_RE = /^(?:Compendium\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+(?:\.Item)?\.[A-Za-z0-9]{16}|Item\.[A-Za-z0-9]{16})$/;

/**
 * Flatten `magicvariant` `inherits` fields onto a working raw item object.
 * @param {Record<string, unknown>} raw
 * @returns {Record<string, unknown>}
 */
function flattenItemRaw(raw) {
  if (raw.inherits && typeof raw.inherits === "object" && !Array.isArray(raw.inherits)) {
    const inh = /** @type {Record<string, unknown>} */ (raw.inherits);
    const rawEntries = Array.isArray(raw.entries) ? raw.entries : [];
    const inhEntries = Array.isArray(inh.entries) ? inh.entries : [];
    const combinedEntries = rawEntries.length > 0 && inhEntries.length > 0
      ? [...rawEntries, ...inhEntries.filter(e => !rawEntries.some(r => JSON.stringify(r) === JSON.stringify(e)))]
      : (rawEntries.length > 0 ? rawEntries : inhEntries);
    return {
      ...structuredClone(inh),
      ...structuredClone(raw),
      name: raw.name ?? inh.name,
      source: raw.source ?? inh.source,
      entries: combinedEntries,
    };
  }
  return structuredClone(raw);
}

/**
 * Extract spell references declared in 5etools `attachedSpells` (array or structured charges/daily/will object).
 * @param {Record<string, unknown> | null | undefined} raw
 * @returns {Array<{ name: string, source: string | null, chargeCost: number | null, mode: string }>}
 */
export function extractItemAttachedSpellRefs(raw) {
  const attached = raw?.attachedSpells;
  if (!attached) return [];
  /** @type {Array<{ name: string, source: string | null, chargeCost: number | null, mode: string }>} */
  const refs = [];
  /** @type {Set<string>} */
  const seen = new Set();

  /** @param {unknown} item @param {number | null} chargeCost @param {string} mode */
  const pushSpell = (item, chargeCost, mode) => {
    if (typeof item !== "string" || !item.trim()) return;
    const clean = item.split("#")[0]?.trim() ?? "";
    const [spName, spSrc] = clean.split("|");
    const trimmedName = spName?.trim() ?? "";
    if (!trimmedName) return;
    const dedupe = `${trimmedName.toLowerCase()}|${chargeCost ?? ""}|${mode}`;
    if (seen.has(dedupe)) return;
    seen.add(dedupe);
    refs.push({
      name: trimmedName,
      source: spSrc?.trim() || null,
      chargeCost,
      mode,
    });
  };

  if (Array.isArray(attached)) {
    for (const s of attached) pushSpell(s, null, "array");
    return refs;
  }

  if (typeof attached === "object") {
    const obj = /** @type {Record<string, unknown>} */ (attached);
    if (obj.charges && typeof obj.charges === "object" && !Array.isArray(obj.charges)) {
      for (const [costKey, list] of Object.entries(obj.charges)) {
        const parsedCost = Number.parseInt(costKey, 10);
        const cost = Number.isFinite(parsedCost) && parsedCost > 0 ? parsedCost : 1;
        if (Array.isArray(list)) {
          for (const s of list) pushSpell(s, cost, "charges");
        }
      }
    }
    for (const bucketKey of ["daily", "rest", "limited"]) {
      const bucket = obj[bucketKey];
      if (bucket && typeof bucket === "object" && !Array.isArray(bucket)) {
        for (const list of Object.values(bucket)) {
          if (Array.isArray(list)) {
            for (const s of list) pushSpell(s, null, bucketKey);
          }
        }
      }
    }
    for (const flatKey of ["will", "ritual", "other"]) {
      const list = obj[flatKey];
      if (Array.isArray(list)) {
        for (const s of list) pushSpell(s, null, flatKey);
      }
    }
  }
  return refs;
}

/**
 * Parse a signed integer bonus string like `"+2"` into `2` (or `null` when 0/absent).
 * @param {unknown} rawBonus
 * @returns {number | null}
 */
function parseSignedBonus(rawBonus) {
  if (typeof rawBonus === "number" && Number.isFinite(rawBonus) && rawBonus !== 0) return rawBonus;
  if (typeof rawBonus !== "string" || !rawBonus.trim()) return null;
  const n = Number.parseInt(rawBonus.trim(), 10);
  return Number.isFinite(n) && n !== 0 ? n : null;
}

/**
 * Normalize 5etools item rarity strings (`"very rare"` -> `"veryRare"`, `"none"` -> `""`).
 * @param {unknown} rawRarity
 * @returns {string}
 */
function normalizeItemRarity(rawRarity) {
  if (typeof rawRarity !== "string") return "";
  const trimmed = rawRarity.trim();
  if (!trimmed || trimmed === "none" || trimmed === "unknown" || trimmed === "unknown (magic)") return "";
  if (trimmed.toLowerCase() === "very rare") return "veryRare";
  return VALID_RARITIES.has(trimmed) ? trimmed : (VALID_RARITIES.has(trimmed.toLowerCase()) ? trimmed.toLowerCase() : "");
}

/**
 * Infer `dnd5e` `5.3.3` ammunition `system.type.subtype` so weapon ammo selectors match cleanly (Rule 32).
 * @param {string | null} englishName
 * @param {string | null} chineseName
 * @param {string} typeCode
 * @returns {string}
 */
function inferAmmoSubtype(englishName, chineseName, typeCode) {
  const combined = `${englishName ?? ""} ${chineseName ?? ""}`.toLowerCase();
  if (typeCode === "AF" || /bullet.*firearm|firearm.*bullet|弹丸|枪弹|火器弹药/.test(combined)) {
    return "firearmBullet";
  }
  if (/bolt|弩矢/.test(combined)) return "crossbowBolt";
  if (/sling|投石索弹丸|石弹/.test(combined)) return "slingBullet";
  if (/needle|吹矢/.test(combined)) return "blowgunNeedle";
  return "arrow";
}

/**
 * Choose a verified real Foundry V13 / `dnd5e` 5.3.3 icon for an item category (Rules 29 & 51).
 * @param {Dnd5eGenericItemDocumentData["type"]} docType
 * @param {string} typeCode
 * @param {boolean} isRangedWeapon
 * @returns {string}
 */
function selectDefaultItemIcon(docType, typeCode, isRangedWeapon, isPoison = false) {
  if (docType === "weapon") {
    return isRangedWeapon ? DEFAULT_RANGED_IMG : DEFAULT_WEAPON_IMG;
  }
  if (isPoison) return "icons/consumables/potions/bottle-corked-green.webp";
  if (typeCode === "P") return "icons/consumables/potions/bottle-corked-red.webp";
  if (typeCode === "SC") return "icons/sundries/scrolls/scroll-bound-black-brown.webp";
  if (typeCode === "A" || typeCode === "AF") return "icons/weapons/ammunition/arrow-broadhead-green.webp";
  if (typeCode === "RG") return "icons/equipment/finger/ring-ball-gold.webp";
  if (typeCode === "S") return "icons/equipment/shield/buckler-boss-iron-wood-brown.webp";
  if (typeCode === "WD" || typeCode === "RD" || typeCode === "SCF") return "icons/weapons/wands/wand-carved-fire.webp";
  if (docType === "equipment") return DEFAULT_EQUIPMENT_IMG;
  if (docType === "consumable") return DEFAULT_CONSUMABLE_IMG;
  if (docType === "container") return DEFAULT_CONTAINER_IMG;
  if (docType === "tool") return DEFAULT_TOOL_IMG;
  return DEFAULT_LOOT_IMG;
}

/**
 * Classify a 5etools item into a `dnd5e` `5.3.3` Item document type and `system.type` block.
 * @param {Record<string, unknown>} item
 * @param {string | null} englishName
 * @param {string | null} chineseName
 * @returns {{
 *   docType: Dnd5eGenericItemDocumentData["type"],
 *   typeCode: string,
 *   systemType: { value: string, subtype?: string, baseItem?: string },
 *   isRangedWeapon: boolean,
 *   isPoison: boolean,
 *   toolAbility: string,
 * }}
 */
function classifyItemDocumentType(item, englishName, chineseName) {
  const rawTypeStr = typeof item.type === "string" ? item.type.trim() : "";
  const typeCode = rawTypeStr.split("|")[0]?.trim().toUpperCase() ?? "";
  const isWeapon = typeCode === "M"
    || typeCode === "R"
    || item.weapon === true
    || typeof item.weaponCategory === "string"
    || typeof item.dmg1 === "string";

  if (typeCode === "A" || typeCode === "AF") {
    return {
      docType: "consumable",
      typeCode,
      systemType: {
        value: "ammo",
        subtype: inferAmmoSubtype(englishName, chineseName, typeCode),
      },
      isRangedWeapon: false,
      isPoison: false,
      toolAbility: "",
    };
  }

  if (item.poison === true) {
    const rawSubtype = Array.isArray(item.poisonTypes) && typeof item.poisonTypes[0] === "string"
      ? item.poisonTypes[0].trim().toLowerCase()
      : "";
    return {
      docType: "consumable",
      typeCode,
      systemType: {
        value: "poison",
        subtype: VALID_POISON_SUBTYPES.has(rawSubtype) ? rawSubtype : "",
      },
      isRangedWeapon: false,
      isPoison: true,
      toolAbility: "",
    };
  }

  if (isWeapon) {
    const isRanged = typeCode === "R" || (typeof item.range === "string" && !typeCode.startsWith("M"));
    const isMartial = String(item.weaponCategory ?? "").toLowerCase() === "martial";
    const value = isRanged
      ? (isMartial ? "martialR" : "simpleR")
      : (isMartial ? "martialM" : "simpleM");
    const rawBase = typeof item.baseItem === "string" ? item.baseItem.split("|")[0] : "";
    const baseItem = buildAsciiIdentifier(rawBase || englishName) || "";
    return {
      docType: "weapon",
      typeCode: typeCode || (isRanged ? "R" : "M"),
      systemType: { value, baseItem },
      isRangedWeapon: isRanged,
      isPoison: false,
      toolAbility: "",
    };
  }

  if (typeCode === "LA") return { docType: "equipment", typeCode, systemType: { value: "light", baseItem: "" }, isRangedWeapon: false, isPoison: false, toolAbility: "" };
  if (typeCode === "MA") return { docType: "equipment", typeCode, systemType: { value: "medium", baseItem: "" }, isRangedWeapon: false, isPoison: false, toolAbility: "" };
  if (typeCode === "HA") return { docType: "equipment", typeCode, systemType: { value: "heavy", baseItem: "" }, isRangedWeapon: false, isPoison: false, toolAbility: "" };
  if (typeCode === "S") return { docType: "equipment", typeCode, systemType: { value: "shield", baseItem: "" }, isRangedWeapon: false, isPoison: false, toolAbility: "" };
  if (typeCode === "RG") return { docType: "equipment", typeCode, systemType: { value: "ring", baseItem: "" }, isRangedWeapon: false, isPoison: false, toolAbility: "" };
  if (typeCode === "RD") return { docType: "equipment", typeCode, systemType: { value: "rod", baseItem: "" }, isRangedWeapon: false, isPoison: false, toolAbility: "" };
  if (typeCode === "SCF") return { docType: "equipment", typeCode, systemType: { value: "trinket", baseItem: "" }, isRangedWeapon: false, isPoison: false, toolAbility: "" };
  if (typeCode === "WD") return { docType: "consumable", typeCode, systemType: { value: "wand", subtype: "" }, isRangedWeapon: false, isPoison: false, toolAbility: "" };
  if (typeCode === "P") return { docType: "consumable", typeCode, systemType: { value: "potion", subtype: "" }, isRangedWeapon: false, isPoison: false, toolAbility: "" };
  if (typeCode === "SC") return { docType: "consumable", typeCode, systemType: { value: "scroll", subtype: "" }, isRangedWeapon: false, isPoison: false, toolAbility: "" };
  if (typeCode === "FD") return { docType: "consumable", typeCode, systemType: { value: "food", subtype: "" }, isRangedWeapon: false, isPoison: false, toolAbility: "" };
  if (typeCode === "EXP") return { docType: "consumable", typeCode, systemType: { value: "trinket", subtype: "" }, isRangedWeapon: false, isPoison: false, toolAbility: "" };
  if (typeCode === "AT" || typeCode === "INS" || typeCode === "GS" || typeCode === "T") {
    const toolInfo = resolveToolInfo(englishName ?? (typeof item.name === "string" ? item.name : ""));
    const defaultCat = typeCode === "AT" ? "art" : (typeCode === "INS" ? "music" : (typeCode === "GS" ? "game" : ""));
    return {
      docType: "tool",
      typeCode,
      systemType: {
        value: toolInfo?.category || defaultCat,
        baseItem: toolInfo?.id ?? "",
      },
      isRangedWeapon: false,
      isPoison: false,
      toolAbility: toolInfo?.ability ?? "",
    };
  }
  if (item.containerCapacity && typeof item.containerCapacity === "object") {
    return { docType: "container", typeCode, systemType: { value: "" }, isRangedWeapon: false, isPoison: false, toolAbility: "" };
  }
  if (typeCode === "W" || item.wondrous || item.reqAttune || item.staff || normalizeItemRarity(item.rarity)) {
    return { docType: "equipment", typeCode, systemType: { value: "trinket", baseItem: "" }, isRangedWeapon: false, isPoison: false, toolAbility: "" };
  }
  return { docType: "loot", typeCode, systemType: { value: "gear", subtype: "" }, isRangedWeapon: false, isPoison: false, toolAbility: "" };
}

/**
 * Convert 5etools copper `value` into `dnd5e` `price: { value, denomination }`.
 * @param {unknown} rawCopperValue
 * @returns {{ value: number, denomination: string }}
 */
function convertPrice(rawCopperValue) {
  if (typeof rawCopperValue !== "number" || !Number.isFinite(rawCopperValue) || rawCopperValue <= 0) {
    return { value: 0, denomination: "gp" };
  }
  if (rawCopperValue % 100 === 0) return { value: rawCopperValue / 100, denomination: "gp" };
  if (rawCopperValue % 10 === 0) return { value: rawCopperValue / 10, denomination: "sp" };
  return { value: rawCopperValue, denomination: "cp" };
}

/**
 * Convert a paired `GenericEntityShardRecord` (`prop === "item"`) into a compliant Foundry V13 / `dnd5e` `5.3.3` Item document.
 * @param {GenericEntityShardRecord} record
 * @param {GenericItemConversionOptions} options
 * @returns {GenericItemConversionResult}
 */
export function convertItemRecord(record, options) {
  if (!record || typeof record !== "object" || !record.identity) {
    throw new Error("convertItemRecord requires a valid GenericEntityShardRecord with identity.");
  }
  const snapshotId = typeof options?.snapshotId === "string" ? options.snapshotId.trim() : "";
  if (!snapshotId) {
    throw new Error("convertItemRecord requires a non-empty options.snapshotId.");
  }

  const rawSource = record.english ?? record.chinese;
  if (!rawSource || typeof rawSource !== "object") {
    throw new Error(`Item "${record.identity.key}" has neither English nor Chinese data.`);
  }

  const structural = flattenItemRaw(rawSource);
  const enFlat = record.english ? flattenItemRaw(record.english) : null;
  const zhFlat = record.chinese ? flattenItemRaw(record.chinese) : null;

  /** @type {string[]} */
  const warnings = [];
  /** @type {string[]} */
  const degradationReasons = [];
  let degraded = record.pairingStatus === "zh-only" && !enFlat;
  if (degraded) {
    degradationReasons.push("missing-english-item-structure");
  }

  const nameMode = options.nameMode ?? "zh";
  const descriptionLanguage = options.descriptionLanguage ?? "zh";
  const englishName = record.identity.englishName;
  const chineseName = record.identity.chineseName;
  const displayName = stripTags(formatDisplayName({ englishName, chineseName, nameMode }) || String(structural.name ?? "Item")).trim();
  const enHtml = enFlat && Array.isArray(enFlat.entries) ? renderEntries(enFlat.entries, { lang: "en" }) : "";
  const zhHtml = zhFlat && Array.isArray(zhFlat.entries) ? renderEntries(zhFlat.entries, { lang: "zh" }) : "";
  const desc = selectBilingualHtml(enHtml, zhHtml, descriptionLanguage);

  const classified = classifyItemDocumentType(structural, englishName, chineseName);
  let docType = classified.docType;

  const effectiveSideData = resolveEffectiveSideData({
    prop: "item",
    source: record.identity.source,
    englishName,
    recordSideData: record.sideData,
    englishRaw: enFlat,
    chineseRaw: zhFlat,
  });

  if (typeof effectiveSideData?.type === "string" && effectiveSideData.type.trim() && classified.typeCode !== "A" && classified.typeCode !== "AF") {
    docType = /** @type {Dnd5eGenericItemDocumentData["type"]} */ (effectiveSideData.type.trim());
  }

  const defaultCategoryImg = selectDefaultItemIcon(docType, classified.typeCode, classified.isRangedWeapon, classified.isPoison);
  const fallbackImg = options.defaultImg
    ? sanitizeIconPath(options.defaultImg, defaultCategoryImg, warnings, "item.defaultImg")
    : defaultCategoryImg;
  const img = typeof effectiveSideData?.img === "string" && effectiveSideData.img.trim()
    ? sanitizeIconPath(effectiveSideData.img.trim(), fallbackImg, warnings, `item "${displayName}" sideData.img`)
    : fallbackImg;

  const asciiIdent = buildAsciiIdentifier(englishName)
    || `item-${fnv1a32(record.identity.key).toString(16).padStart(8, "0")}`;

  const sourceMeta = convertSourceMeta(
    record.identity,
    { page: typeof structural.page === "number" ? structural.page : undefined },
  );

  const rarity = normalizeItemRarity(structural.rarity);
  const isMagical = Boolean(
    rarity
    || structural.wondrous
    || structural.reqAttune
    || structural.bonusWeapon
    || structural.bonusAc
    || structural.bonusShield
    || structural.bonusSpellAttack,
  );

  /** @type {string[]} */
  const properties = [];
  if (isMagical) properties.push("mgc");
  if (classified.typeCode === "SCF" || structural.scfType) {
    properties.push("foc");
  }
  if (structural.stealth === true) {
    properties.push("stealthDisadvantage");
  }
  if (
    docType === "container"
    && (structural.weightless === true
      || (/** @type {Record<string, unknown>} */ (structural.containerCapacity))?.weightless === true)
  ) {
    properties.push("weightlessContents");
  }

  if (Array.isArray(structural.property)) {
    for (const rawProp of structural.property) {
      const code = typeof rawProp === "string"
        ? rawProp.split("|")[0]?.trim().toUpperCase() ?? ""
        : (rawProp && typeof rawProp === "object" && typeof (/** @type {Record<string, unknown>} */ (rawProp)).uid === "string"
          ? String((/** @type {Record<string, unknown>} */ (rawProp)).uid).split("|")[0]?.trim().toUpperCase() ?? ""
          : "");
      const mapped = WEAPON_PROP_MAP[/** @type {keyof typeof WEAPON_PROP_MAP} */ (code)];
      if (mapped && !properties.includes(mapped)) {
        properties.push(mapped);
      }
    }
  }

  let mastery = "";
  if (Array.isArray(structural.mastery) && structural.mastery.length > 0) {
    const firstM = structural.mastery[0];
    const rawMastery = typeof firstM === "string"
      ? firstM.split("|")[0]?.trim().toLowerCase() ?? ""
      : (firstM && typeof firstM === "object" && typeof (/** @type {Record<string, unknown>} */ (firstM)).uid === "string"
        ? String((/** @type {Record<string, unknown>} */ (firstM)).uid).split("|")[0]?.trim().toLowerCase() ?? ""
        : "");
    if (VALID_MASTERIES.has(rawMastery)) {
      mastery = rawMastery;
    }
  }

  const reqLang = desc.usedLanguage === "en" ? "en" : "zh";
  const localizedAttune = reqLang === "zh"
    ? (zhFlat?.reqAttune ?? enFlat?.reqAttune)
    : (enFlat?.reqAttune ?? zhFlat?.reqAttune);
  const localizedPrereq = reqLang === "zh"
    ? (zhFlat?.prerequisite ?? enFlat?.prerequisite)
    : (enFlat?.prerequisite ?? zhFlat?.prerequisite);
  const requirements = formatPrerequisiteText(localizedAttune ?? localizedPrereq, reqLang);
  const rawAttune = structural.reqAttune ?? zhFlat?.reqAttune ?? enFlat?.reqAttune;
  const attunement = rawAttune === "optional" ? "optional" : (rawAttune ? "required" : "");

  // Uses / charges
  const rawCharges = structural.charges;
  const cleanedChargesStr = typeof rawCharges === "string"
    ? rawCharges.replace(/\{@(?:dice|damage)\s+([^|}]+)(?:\|[^}]*)?\}/gi, "$1").trim()
    : "";
  const usesMax = typeof rawCharges === "number"
    ? String(rawCharges)
    : (cleanedChargesStr
      ? normalizeDnd5eFormula(cleanedChargesStr, { isSpell: false, warnings, contextLabel: "item.charges" })
      : (docType === "consumable" && classified.systemType.value !== "ammo" ? "1" : ""));

  /** @type {import('../../../types/foundry-dnd5e.d.ts').Dnd5eUsesRecoveryRule[]} */
  const recovery = [];
  if (usesMax && typeof structural.recharge === "string") {
    const period = RECHARGE_RECOVERY_MAP[/** @type {keyof typeof RECHARGE_RECOVERY_MAP} */ (structural.recharge)] ?? "dawn";
    const rawRechargeAmount = typeof structural.rechargeAmount === "string"
      ? structural.rechargeAmount.replace(/\{@(?:dice|damage)\s+([^|}]+)(?:\|[^}]*)?\}/gi, "$1").trim()
      : (typeof structural.rechargeAmount === "number" ? String(structural.rechargeAmount) : "");
    if (rawRechargeAmount) {
      recovery.push({
        period,
        type: "formula",
        formula: normalizeDnd5eFormula(rawRechargeAmount, { isSpell: false, warnings, contextLabel: "item.rechargeAmount" }),
      });
    } else {
      recovery.push({ period, type: "recoverAll" });
    }
  }

  /** @type {Record<string, Dnd5eActivity>} */
  let generatedActivities = {};
  /** @type {import('../../../types/foundry-dnd5e.d.ts').Dnd5eActiveEffectData[]} */
  let generatedEffects = [];
  let hasUnconditionalOnHitSave = false;

  /** @type {Record<string, unknown>} */
  const system = {
    identifier: asciiIdent,
    description: { value: desc.html, chat: "" },
    source: sourceMeta,
    identified: true,
    unidentified: { description: "" },
    quantity: typeof structural.packContents === "number" ? structural.packContents : 1,
    weight: {
      value: typeof structural.weight === "number" && Number.isFinite(structural.weight) ? structural.weight : 0,
      units: "lb",
    },
    price: convertPrice(structural.value),
    rarity,
    properties,
    type: classified.systemType,
  };

  if (docType === "weapon" || docType === "equipment" || docType === "tool" || docType === "consumable" || docType === "container") {
    system.equipped = false;
    system.attunement = attunement;
    system.attuned = false;
  }
  if (docType === "weapon" || docType === "equipment" || docType === "tool") {
    system.proficient = null;
  }
  if (docType === "container") {
    system.quantity = 1;
    const cap = structural.containerCapacity && typeof structural.containerCapacity === "object"
      ? /** @type {Record<string, unknown>} */ (structural.containerCapacity)
      : {};
    const wtVal = Array.isArray(cap.weight) && typeof cap.weight[0] === "number" ? cap.weight[0] : null;
    const volVal = Array.isArray(cap.volume) && typeof cap.volume[0] === "number" ? cap.volume[0] : null;
    system.capacity = {
      count: null,
      volume: { value: volVal, units: "cubicFoot" },
      weight: { value: wtVal, units: "lb" },
    };
  }
  if (docType === "tool") {
    system.ability = classified.toolAbility;
    system.bonus = "";
    system.chatFlavor = "";
  }

  if (requirements) {
    system.requirements = requirements;
  }

  if (docType === "weapon") {
    // Rule 16: Parse weapon range ("80/320") and reach accurately
    let rangeShort = null;
    let rangeLong = null;
    if (typeof structural.range === "string" && structural.range.trim()) {
      const parts = structural.range.trim().split("/");
      const s = Number.parseInt(parts[0] ?? "", 10);
      const l = Number.parseInt(parts[1] ?? "", 10);
      if (Number.isFinite(s)) rangeShort = s;
      if (Number.isFinite(l)) rangeLong = l;
    }
    const reach = properties.includes("rch")
      ? 10
      : (!classified.isRangedWeapon ? 5 : null);

    system.range = {
      value: rangeShort,
      long: rangeLong,
      units: "ft",
      reach,
    };

    const dmgTypeKey = typeof structural.dmgType === "string"
      ? (ITEM_DMG_CODE_MAP[/** @type {keyof typeof ITEM_DMG_CODE_MAP} */ (structural.dmgType.trim().toUpperCase())] ?? "")
      : "";
    const basePart = typeof structural.dmg1 === "string" && structural.dmg1.trim()
      ? sanitizeDamagePart(parseDiceFormula(structural.dmg1.trim(), dmgTypeKey ? [dmgTypeKey] : ["bludgeoning"]), {
          isSpell: false,
          warnings,
          contextLabel: "weapon.damage.base",
        })
      : makeEmptyDamagePart();
    const versatilePart = typeof structural.dmg2 === "string" && structural.dmg2.trim()
      ? sanitizeDamagePart(parseDiceFormula(structural.dmg2.trim(), dmgTypeKey ? [dmgTypeKey] : basePart.types), {
          isSpell: false,
          warnings,
          contextLabel: "weapon.damage.versatile",
        })
      : makeEmptyDamagePart();

    system.damage = {
      base: basePart,
      versatile: versatilePart,
    };

    const magicalBonus = parseSignedBonus(structural.bonusWeapon ?? structural.bonusWeaponAttack);
    if (magicalBonus !== null) {
      system.magicalBonus = magicalBonus;
    }
    if (mastery) {
      system.mastery = mastery;
    }

    const atkId = deterministicFoundryId(`${record.identity.key}|act|weapon-attack`);
    const atkAct = createBaseActivity({
      id: atkId,
      type: "attack",
      sort: 100000,
      name: "",
      activation: { type: "action", value: 1, condition: "", override: false },
      spellSlot: false,
    });
    atkAct.attack = {
      ability: "",
      bonus: "",
      flat: false,
      type: {
        value: classified.isRangedWeapon ? "ranged" : "melee",
        classification: "weapon",
      },
      critical: { threshold: null },
    };
    atkAct.damage = {
      critical: { allow: true, bonus: "" },
      includeBase: true,
      parts: [],
    };
    atkAct.otherActivityId = "none";
    generatedActivities[atkId] = atkAct;
  } else if (docType === "equipment") {
    const magicalBonus = parseSignedBonus(structural.bonusAc ?? structural.bonusShield);
    const acVal = typeof structural.ac === "number" ? structural.ac : (classified.typeCode === "S" ? 2 : null);
    system.armor = {
      value: acVal,
      magicalBonus,
      dex: classified.typeCode === "MA" ? 2 : (classified.typeCode === "HA" ? 0 : null),
    };
    const strReq = typeof structural.strength === "number"
      ? structural.strength
      : (typeof structural.strength === "string" && /^\d+$/.test(structural.strength.trim())
        ? Number.parseInt(structural.strength.trim(), 10)
        : null);
    if (strReq !== null) {
      system.strength = strReq;
    }
  } else if (docType === "consumable") {
    system.uses = {
      spent: 0,
      max: usesMax,
      recovery,
      autoDestroy: ["potion", "scroll", "poison", "food"].includes(classified.systemType.value),
    };
  }

  if (!system.uses) {
    system.uses = {
      spent: 0,
      max: usesMax,
      recovery,
    };
  }

  // Extract prose mechanics (save / heal / conditional damage) for non-ammo items with entries
  if (
    classified.typeCode !== "A"
    && classified.typeCode !== "AF"
    && Array.isArray(structural.entries)
    && structural.entries.length > 0
  ) {
    const sem = extractPlayerFeatureSemantics(enFlat ?? zhFlat ?? structural);
    hasUnconditionalOnHitSave = Boolean(sem.hasUnconditionalOnHitSave);
    if (sem.clauses.length > 0 || sem.save) {
      const mapped = mapSemanticsToActivities(sem, {
        canonicalSeed: record.identity.key,
        activation: { type: "action", value: 1, condition: "" },
        spellSlot: false,
        fallbackEffectImg: img,
        consumptionTargets: usesMax
          ? [{ type: "itemUses", target: "", value: "1", scaling: { mode: "", formula: "" } }]
          : [],
      });
      if (docType === "weapon") {
        // Keep primary weapon `includeBase` attack; merge any rider save/conditional damage activities from prose
        const primaryAtk = Object.values(generatedActivities)[0];
        for (const [actId, act] of Object.entries(mapped.activities)) {
          if (act.type === "attack" && primaryAtk && act.damage?.parts?.length) {
            primaryAtk.damage = primaryAtk.damage ?? { includeBase: true, parts: [] };
            primaryAtk.damage.parts.push(...act.damage.parts);
          } else if (act.type !== "attack") {
            act.consumption.targets = [];
            generatedActivities[actId] = act;
          }
        }
      } else {
        generatedActivities = mapped.activities;
      }
      generatedEffects = mapped.effects;
    }
  }

  // Generate native `cast` activities for magic staves/wands/scrolls carrying `attachedSpells` when `resolveSpellUuid` succeeds (Rule 11 safe)
  if (typeof options.resolveSpellUuid === "function" && structural.attachedSpells) {
    const spellRefs = extractItemAttachedSpellRefs(structural);
    let castSort = 200000;
    for (const spRef of spellRefs) {
      const uuid = options.resolveSpellUuid({
        name: spRef.name,
        source: spRef.source || (record.identity.rulesEdition === "2024" ? "XPHB" : "PHB"),
        rulesEdition: record.identity.rulesEdition,
      });
      if (!uuid || uuid.startsWith("Compendium.neptunium.") || !FOUNDRY_ITEM_UUID_RE.test(uuid)) continue;
      const castId = deterministicFoundryId(`${record.identity.key}|cast|${spRef.name.toLowerCase()}|${spRef.chargeCost ?? spRef.mode}`);
      const castAct = createBaseActivity({
        id: castId,
        type: "cast",
        sort: castSort,
        name: spRef.name,
        activation: { type: "", value: null, condition: "", override: false },
        spellSlot: false,
      });
      castSort += 10000;
      if (usesMax && (spRef.chargeCost !== null || spRef.mode === "array" || spRef.mode === "daily")) {
        castAct.consumption.targets = [
          {
            type: "itemUses",
            target: "",
            value: String(spRef.chargeCost ?? 1),
            scaling: { mode: "", formula: "" },
          },
        ];
      }
      castAct.spell = {
        uuid,
        challenge: { attack: null, save: null, override: false },
        level: null,
        properties: [],
        spellbook: false,
      };
      generatedActivities[castId] = castAct;
    }
  }

  system.activities = generatedActivities;

  const merged = mergeSideData({
    system,
    generatedActivities,
    generatedEffects,
    sideData: effectiveSideData,
    canonicalKey: record.identity.key,
    level: 0,
    activation: { type: "action", value: 1, condition: "" },
    warnings,
    fallbackImg: img,
    defaultSpellSlot: false,
    rulesEdition: record.identity.rulesEdition,
    isSpell: false,
    defaultOnSave: detectSaveDamageMode(JSON.stringify(structural.entries ?? [])),
    resolveSpellUuid: options.resolveSpellUuid,
  });

  system.activities = merged.activities;
  applyAttackOtherActivityPolicy(
    /** @type {Record<string, Dnd5eActivity>} */ (system.activities),
    { unconditionalOnHitSave: hasUnconditionalOnHitSave, warnings },
  );

  // Enforce Rule 32 guard even after sideData overrides
  if (classified.typeCode === "A" || classified.typeCode === "AF") {
    docType = "consumable";
    const tObj = system.type && typeof system.type === "object"
      ? /** @type {Record<string, unknown>} */ (system.type)
      : {};
    system.type = {
      value: "ammo",
      subtype: typeof tObj.subtype === "string" && tObj.subtype.trim()
        ? tObj.subtype.trim()
        : inferAmmoSubtype(englishName, chineseName, classified.typeCode),
    };
  }

  /** @type {SpellAutomationSource} */
  const automationSource = merged.usedSideDataAutomation
    ? "side-data"
    : (degraded ? "zh-degraded" : "english-structured");

  /** @type {Dnd5eGenericItemDocumentData["flags"]} */
  const flags = {
    neptunium: {
      schemaVersion: 1,
      snapshotId,
      key: record.identity.key,
      prop: "item",
      source: record.identity.source,
      rulesEdition: record.identity.rulesEdition,
      library: record.identity.library,
      pairingStatus: record.pairingStatus,
      englishName,
      chineseName,
      conversionHash: "",
      textLanguage: desc.usedLanguage,
      automationSource,
      degraded,
      degradationReasons,
      srdSourceUuid: null,
    },
  };
  if (merged.riders) {
    flags.dnd5e = { riders: merged.riders };
  }
  if (effectiveSideData?.flags && typeof effectiveSideData.flags === "object" && !Array.isArray(effectiveSideData.flags)) {
    for (const [ns, val] of Object.entries(effectiveSideData.flags)) {
      if (ns === "neptunium" || !val || typeof val !== "object") continue;
      flags[ns] = structuredClone(val);
    }
  }

  /** @type {Dnd5eGenericItemDocumentData} */
  const document = {
    name: displayName,
    type: docType,
    img,
    system,
    effects: merged.effects,
    flags,
  };

  document.flags.neptunium.conversionHash = computeConversionHash({
    name: document.name,
    type: document.type,
    img: document.img,
    system: document.system,
    effects: document.effects,
  });

  return {
    document,
    warnings,
    degraded,
  };
}
