// @ts-check

import { converterComposeHints } from "./compose-base.mjs";
import { mapSemanticsToActivities } from "./dnd5e/activity-mapper.mjs";
import { resolveAutomationLocale } from "./dnd5e/automation-labels.mjs";
import {
  resolveEntityIconWithPrecedence,
  resolveItemDefaultIcon,
} from "./core-icon-resolver.mjs";
import { resolveEffectiveAutomation } from "./recipes/index.mjs";
import {
  VALID_DAMAGE_TYPES,
  applyAttackOtherActivityPolicy,
  normalizeDamageTypeToken,
  normalizeDnd5eFormula,
  sanitizeDamagePart,
} from "./dnd5e/dnd5e-rules.mjs";
import {
  DEFAULT_LOOT_IMG,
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
import {
  flattenAstBlocks,
  missingSourceText,
  renderAstBlocks,
  selectBilingualHtml,
  sourceLanguage,
  stripTags,
} from "./text-renderer.mjs";

/** @typedef {import('../../../types/fiveetools.d.ts').UniLocalizedText} UniLocalizedText */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').ConversionNotice} ConversionNotice */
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
 * Extract spell references declared in `stats.attachedSpells` (array or structured charges/daily/will object).
 * @param {Record<string, unknown> | null | undefined} stats
 * @returns {Array<{ name: string, source: string | null, chargeCost: number | null, mode: string }>}
 */
export function extractItemAttachedSpellRefs(stats) {
  const attached = stats?.attachedSpells;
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
 * Normalize `5etools-uni` item rarity strings (`"very-rare"` / `"very rare"` -> `"veryRare"`, `"none"` / `"varies"` -> `""`).
 * @param {unknown} rawRarity
 * @returns {string}
 */
export function normalizeItemRarity(rawRarity) {
  if (typeof rawRarity !== "string") return "";
  const trimmed = rawRarity.trim();
  const lower = trimmed.toLowerCase();
  if (!trimmed || lower === "none" || lower === "varies" || lower === "unknown" || lower === "unknown (magic)") {
    return "";
  }
  if (lower === "very-rare" || lower === "very rare" || lower === "veryrare") return "veryRare";
  return VALID_RARITIES.has(trimmed) ? trimmed : (VALID_RARITIES.has(lower) ? lower : "");
}

/**
 * Infer `dnd5e` `5.3.3` ammunition `system.type.subtype` so weapon ammo selectors match cleanly.
 * @param {string | null} englishName
 * @param {string | null} chineseName
 * @param {string} typeCode
 * @returns {string}
 */
export function inferAmmoSubtype(englishName, chineseName, typeCode) {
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
 * Classify a `5etools-uni` item `stats` object into a `dnd5e` `5.3.3` Item document type and `system.type` block.
 * @param {Record<string, any>} stats
 * @param {string | null} englishName
 * @param {string | null} chineseName
 * @returns {{
 *   docType: import('../../../types/snapshot.d.ts').PhysicalItemIndexIdentity["type"],
 *   typeCode: string,
 *   systemType: { value: string, subtype?: string, baseItem?: string },
 *   isRangedWeapon: boolean,
 *   isPoison: boolean,
 *   toolAbility: string,
 * }}
 */
export function classifyItemDocumentType(stats, englishName, chineseName) {
  const rawTypeStr = typeof stats?.typeCode === "string"
    ? stats.typeCode.trim()
    : (typeof stats?.type === "string" ? stats.type.trim() : "");
  const typeCode = rawTypeStr.split("|")[0]?.trim().toUpperCase() ?? "";
  const weapon = stats?.weapon && typeof stats.weapon === "object" ? stats.weapon : null;
  const extra = stats?.extra && typeof stats.extra === "object" ? stats.extra : null;

  const isWeapon = typeCode === "M"
    || typeCode === "R"
    || Boolean(weapon && (weapon.category || weapon.dmg1));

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

  if (extra?.poison === true || stats?.poison === true) {
    const rawTypes = extra?.poisonTypes ?? stats?.poisonTypes;
    const rawSubtype = Array.isArray(rawTypes) && typeof rawTypes[0] === "string"
      ? rawTypes[0].trim().toLowerCase()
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
    const isRanged = typeCode === "R" || (typeof weapon?.range === "string" && !typeCode.startsWith("M"));
    const isMartial = String(weapon?.category ?? "").toLowerCase() === "martial";
    const value = isRanged
      ? (isMartial ? "martialR" : "simpleR")
      : (isMartial ? "martialM" : "simpleM");
    const rawBase = typeof stats?.baseItem === "string" ? stats.baseItem.split("|")[0] : "";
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
    const toolInfo = resolveToolInfo(englishName ?? "");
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
  if (stats?.containerCapacity && typeof stats.containerCapacity === "object") {
    return { docType: "container", typeCode, systemType: { value: "" }, isRangedWeapon: false, isPoison: false, toolAbility: "" };
  }
  if (typeCode === "W" || stats?.wondrous || stats?.reqAttune || extra?.staff || normalizeItemRarity(stats?.rarity)) {
    return { docType: "equipment", typeCode, systemType: { value: "trinket", baseItem: "" }, isRangedWeapon: false, isPoison: false, toolAbility: "" };
  }
  return { docType: "loot", typeCode, systemType: { value: "gear", subtype: "" }, isRangedWeapon: false, isPoison: false, toolAbility: "" };
}

/**
 * Convert copper `valueCp` into `dnd5e` `price: { value, denomination }`.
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
 * Render one language side of item description (`entries` + `additionalEntries`).
 * @param {UniLocalizedText | null | undefined} textSide
 * @param {"en" | "zh"} lang
 * @returns {string}
 */
function renderItemTextSide(textSide, lang) {
  if (!textSide) return "";
  const main = renderAstBlocks(textSide.entries, { lang });
  const extra = renderAstBlocks(textSide.additionalEntries, { lang });
  return `${main}${extra}`;
}

/**
 * Resolve weapon damage type from either full lowercase token (`"piercing"`) or single-letter code (`"P"`).
 * @param {unknown} rawDmgType
 * @returns {string}
 */
function resolveWeaponDamageType(rawDmgType) {
  if (typeof rawDmgType !== "string" || !rawDmgType.trim()) return "";
  const trimmed = rawDmgType.trim();
  const byCode = ITEM_DMG_CODE_MAP[/** @type {keyof typeof ITEM_DMG_CODE_MAP} */ (trimmed.toUpperCase())];
  if (byCode) return byCode;
  const normalized = normalizeDamageTypeToken(trimmed);
  return VALID_DAMAGE_TYPES.has(normalized) ? normalized : "";
}

/**
 * Convert a `5etools-uni` `GenericEntityShardRecord` (`prop === "item"`) into a Foundry V13 / `dnd5e` `5.3.3` Item document.
 * @param {GenericEntityShardRecord} record
 * @param {GenericItemConversionOptions} options
 * @returns {GenericItemConversionResult}
 */
export function convertItemRecord(record, options) {
  if (!record || typeof record !== "object" || !record.identity || !record.uni) {
    throw new Error("convertItemRecord requires a valid GenericEntityShardRecord with identity and uni.");
  }
  const snapshotId = typeof options?.snapshotId === "string" ? options.snapshotId.trim() : "";
  if (!snapshotId) {
    throw new Error("convertItemRecord requires a non-empty options.snapshotId.");
  }

  const uni = record.uni;
  const stats = uni.stats ?? {};
  const enText = uni.text?.en ?? null;
  const zhText = uni.text?.zh ?? null;
  if (!enText && !zhText) {
    throw new Error(`Item "${record.identity.key}" has neither English nor Chinese text.`);
  }

  const weapon = stats.weapon && typeof stats.weapon === "object" ? stats.weapon : null;
  const armor = stats.armor && typeof stats.armor === "object" ? stats.armor : null;
  const bonuses = stats.bonuses && typeof stats.bonuses === "object" ? stats.bonuses : null;

  /** @type {ConversionNotice[]} */
  const warnings = [];
  /** @type {string[]} */
  const degradationReasons = [];
  const degraded = false;

  const nameMode = options.nameMode ?? "zh";
  const descriptionLanguage = sourceLanguage(uni.text, options.descriptionLanguage);
  const englishName = record.identity.englishName;
  const chineseName = record.identity.chineseName;
  const displayName = stripTags(formatDisplayName({ englishName, chineseName, nameMode }) || enText?.name || zhText?.name || "").trim();
  const enHtml = renderItemTextSide(enText, "en");
  const zhHtml = renderItemTextSide(zhText, "zh");
  const desc = selectBilingualHtml(enHtml, zhHtml, descriptionLanguage);

  const classified = classifyItemDocumentType(stats, englishName, chineseName);
  /** @type {Dnd5eGenericItemDocumentData["type"]} */
  let docType = classified.docType;

  const resolvedAuto = resolveEffectiveAutomation({
    prop: "item",
    source: record.identity.source,
    englishName,
    chineseName,
    library: record.identity.library,
    recordSideData: record.sideData,
    recordRecipe: record.recipe,
    extraRecipes: options.extraRecipes,
    context: {
      isSpell: false,
      activation: { type: "action", value: 1, condition: "" },
    },
  });
  warnings.push(...resolvedAuto.warnings);
  const effectiveSideData = resolvedAuto.sideData;

  if (typeof effectiveSideData?.type === "string" && effectiveSideData.type.trim() && classified.typeCode !== "A" && classified.typeCode !== "AF") {
    docType = /** @type {Dnd5eGenericItemDocumentData["type"]} */ (effectiveSideData.type.trim());
  }

  const enrichedItemImg = resolveItemDefaultIcon({
    docType,
    typeCode: classified.typeCode,
    baseItem: classified.systemType.baseItem ?? null,
    subtype: classified.systemType.subtype ?? null,
    isRangedWeapon: classified.isRangedWeapon,
    isPoison: classified.isPoison,
    englishName,
    chineseName,
    rawBaseItem: stats.baseItem,
  });
  const img = resolveEntityIconWithPrecedence({
    sideDataImg: effectiveSideData?.img,
    defaultImg: options.defaultImg,
    enrichedDefaultImg: enrichedItemImg,
    fallbackImg: DEFAULT_LOOT_IMG,
    warnings,
    contextPrefix: `item "${displayName}"`,
  });

  const asciiIdent = buildAsciiIdentifier(englishName)
    || `item-${fnv1a32(record.identity.key).toString(16).padStart(8, "0")}`;

  const sourceMeta = convertSourceMeta(record.identity, uni);

  const rarity = normalizeItemRarity(stats.rarity);
  const isMagical = Boolean(
    rarity
    || stats.wondrous
    || stats.reqAttune
    || bonuses?.bonusWeapon
    || bonuses?.bonusAc
    || bonuses?.bonusShield
    || bonuses?.bonusSpellAttack,
  );

  /** @type {string[]} */
  const properties = [];
  if (isMagical) properties.push("mgc");
  if (classified.typeCode === "SCF" || stats.scfType) {
    properties.push("foc");
  }
  if (armor?.stealthDisadvantage === true) {
    properties.push("stealthDisadvantage");
  }
  if (
    docType === "container"
    && (stats.weightless === true
      || (/** @type {Record<string, unknown>} */ (stats.containerCapacity))?.weightless === true)
  ) {
    properties.push("weightlessContents");
  }

  if (Array.isArray(weapon?.properties)) {
    for (const rawProp of weapon.properties) {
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
  if (Array.isArray(weapon?.mastery) && weapon.mastery.length > 0) {
    const firstM = weapon.mastery[0];
    const rawMastery = typeof firstM === "string"
      ? firstM.split("|")[0]?.trim().toLowerCase() ?? ""
      : (firstM && typeof firstM === "object" && typeof (/** @type {Record<string, unknown>} */ (firstM)).uid === "string"
        ? String((/** @type {Record<string, unknown>} */ (firstM)).uid).split("|")[0]?.trim().toLowerCase() ?? ""
        : "");
    if (VALID_MASTERIES.has(rawMastery)) {
      mastery = rawMastery;
    }
  }

  const reqLang = descriptionLanguage === "en" ? "en" : "zh";
  const requirements = formatPrerequisiteText(stats.reqAttune ?? stats.prerequisite, reqLang);
  const rawAttune = stats.reqAttune;
  const attunement = rawAttune === "optional" ? "optional" : (rawAttune ? "required" : "");

  // Uses / charges
  const rawCharges = stats.charges;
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
  if (usesMax && typeof stats.recharge === "string") {
    const period = RECHARGE_RECOVERY_MAP[/** @type {keyof typeof RECHARGE_RECOVERY_MAP} */ (stats.recharge)] ?? "dawn";
    const rawRechargeAmount = typeof stats.rechargeAmount === "string"
      ? stats.rechargeAmount.replace(/\{@(?:dice|damage)\s+([^|}]+)(?:\|[^}]*)?\}/gi, "$1").trim()
      : (typeof stats.rechargeAmount === "number" ? String(stats.rechargeAmount) : "");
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
    quantity: typeof stats.packContents === "number" ? stats.packContents : 1,
    weight: {
      value: typeof stats.weightLb === "number" && Number.isFinite(stats.weightLb) ? stats.weightLb : 0,
      units: "lb",
    },
    price: convertPrice(stats.valueCp),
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
    const cap = stats.containerCapacity && typeof stats.containerCapacity === "object"
      ? /** @type {Record<string, unknown>} */ (stats.containerCapacity)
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
    let rangeShort = null;
    let rangeLong = null;
    if (typeof weapon?.range === "string" && weapon.range.trim()) {
      const parts = weapon.range.trim().split("/");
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

    const dmgTypeKey = resolveWeaponDamageType(weapon?.dmgType);
    const basePart = typeof weapon?.dmg1 === "string" && weapon.dmg1.trim()
      ? sanitizeDamagePart(parseDiceFormula(weapon.dmg1.trim(), dmgTypeKey ? [dmgTypeKey] : ["bludgeoning"]), {
          isSpell: false,
          warnings,
          contextLabel: "weapon.damage.base",
        })
      : makeEmptyDamagePart();
    const versatilePart = typeof weapon?.dmg2 === "string" && weapon.dmg2.trim()
      ? sanitizeDamagePart(parseDiceFormula(weapon.dmg2.trim(), dmgTypeKey ? [dmgTypeKey] : basePart.types), {
          isSpell: false,
          warnings,
          contextLabel: "weapon.damage.versatile",
        })
      : makeEmptyDamagePart();

    system.damage = {
      base: basePart,
      versatile: versatilePart,
    };

    const magicalBonus = parseSignedBonus(bonuses?.bonusWeapon ?? bonuses?.bonusWeaponAttack);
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
      critical: { bonus: "" },
      includeBase: true,
      parts: [],
    };
    atkAct.otherActivityId = "none";
    generatedActivities[atkId] = atkAct;
  } else if (docType === "equipment") {
    const magicalBonus = parseSignedBonus(bonuses?.bonusAc ?? bonuses?.bonusShield);
    const acVal = typeof armor?.ac === "number" ? armor.ac : (classified.typeCode === "S" ? 2 : null);
    system.armor = {
      value: acVal,
      magicalBonus,
      dex: classified.typeCode === "MA" ? 2 : (classified.typeCode === "HA" ? 0 : null),
    };
    const strReq = typeof armor?.strength === "number"
      ? armor.strength
      : (typeof armor?.strength === "string" && /^\d+$/.test(armor.strength.trim())
        ? Number.parseInt(armor.strength.trim(), 10)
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

  // Extract prose mechanics (save / heal / conditional damage) for non-ammo items with AST entries
  const primaryTextSide = enText ?? zhText;
  const combinedEntries = [
    ...(Array.isArray(primaryTextSide?.entries) ? primaryTextSide.entries : []),
    ...(Array.isArray(primaryTextSide?.additionalEntries) ? primaryTextSide.additionalEntries : []),
  ];
  if (
    classified.typeCode !== "A"
    && classified.typeCode !== "AF"
    && combinedEntries.length > 0
  ) {
    const sem = extractPlayerFeatureSemantics({
      name: primaryTextSide?.name ?? "",
      entries: combinedEntries,
    });
    hasUnconditionalOnHitSave = Boolean(sem.hasUnconditionalOnHitSave);
    if (sem.clauses.length > 0 || sem.save) {
      const mapped = mapSemanticsToActivities(sem, {
        canonicalSeed: record.identity.key,
        activation: { type: "action", value: 1, condition: "" },
        spellSlot: false,
        fallbackEffectImg: img,
        locale: resolveAutomationLocale(desc.usedLanguage),
        consumptionTargets: usesMax
          ? [{ type: "itemUses", target: "", value: "1", scaling: { mode: "", formula: "" } }]
          : [],
      });
      if (docType === "weapon") {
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

  // Generate native `cast` activities for magic staves/wands/scrolls carrying `attachedSpells` when `resolveSpellUuid` succeeds
  if (typeof options.resolveSpellUuid === "function" && stats.attachedSpells) {
    const spellRefs = extractItemAttachedSpellRefs(stats);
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
    defaultOnSave: detectSaveDamageMode(flattenAstBlocks(combinedEntries)),
    resolveSpellUuid: options.resolveSpellUuid,
    locale: resolveAutomationLocale(desc.usedLanguage),
    parentEnglishName: englishName,
    parentDisplayName: displayName,
  });

  system.activities = merged.activities;
  applyAttackOtherActivityPolicy(
    /** @type {Record<string, Dnd5eActivity>} */ (system.activities),
    { unconditionalOnHitSave: hasUnconditionalOnHitSave, warnings },
  );

  // Enforce ammo guard even after sideData overrides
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

  const usedRecipeAutomation = Boolean(resolvedAuto.usedRecipe);
  /** @type {SpellAutomationSource} */
  const automationSource = usedRecipeAutomation
    ? "recipe"
    : (merged.usedSideDataAutomation
      ? "side-data"
      : (enText ? "english-structured" : "chinese-structured"));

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
      missingSourceFields: missingSourceText(uni.text, enHtml, zhHtml),
      automationSource,
      ...(usedRecipeAutomation && resolvedAuto.recipeId ? { recipeId: resolvedAuto.recipeId } : {}),
      ...(usedRecipeAutomation && resolvedAuto.recipeOrigin ? { recipeOrigin: resolvedAuto.recipeOrigin } : {}),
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
    ...converterComposeHints(resolvedAuto, img, options.defaultImg),
  };
}
