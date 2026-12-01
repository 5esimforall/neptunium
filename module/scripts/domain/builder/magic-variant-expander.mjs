// @ts-check

import { normalizeKeyPart } from "../identity.mjs";
import {
  deepEquals,
  extractCopyRecordSource,
  getAtPath,
  safeEvalMath,
  walkStrings,
} from "./copy-vars.mjs";

/** @type {Readonly<Record<string, { en: string, zh: string }>>} */
const VARIANT_DMG_TYPE_LABELS = Object.freeze({
  A: { en: "acid", zh: "强酸" },
  B: { en: "bludgeoning", zh: "钝击" },
  C: { en: "cold", zh: "寒冷" },
  F: { en: "fire", zh: "火焰" },
  O: { en: "force", zh: "力场" },
  L: { en: "lightning", zh: "闪电" },
  N: { en: "necrotic", zh: "死灵" },
  P: { en: "piercing", zh: "穿刺" },
  I: { en: "poison", zh: "毒素" },
  Y: { en: "psychic", zh: "心灵" },
  R: { en: "radiant", zh: "光耀" },
  S: { en: "slashing", zh: "挥砍" },
  T: { en: "thunder", zh: "雷鸣" },
});

const PROPS_VULN_RES_IMMUNE = /** @type {const} */ (["vulnerable", "resist", "immune"]);
const PROPERTY_MOD_ORDER = ["r", "f", "c", "v", "x", "l", "t", "u", "a"];

/**
 * Normalize 5etools item/variant `edition` (`"classic"` / `"经典"`, `"one"` / `"一"`, or `null`).
 * @param {unknown} rawEdition
 * @returns {"classic" | "one" | null}
 */
function normalizeVariantEdition(rawEdition) {
  const norm = normalizeKeyPart(rawEdition);
  if (norm === "classic" || norm === "经典" || norm === "2014") return "classic";
  if (norm === "one" || norm === "一" || norm === "2024") return "one";
  return null;
}

/**
 * Port of 5etools `Renderer.item._createSpecificVariants_isEditionMatch`.
 * Prevents classic/one baseitem duplicate spam while preserving classic DMG and 2024 XDMG variants.
 * @param {unknown} baseEdition
 * @param {unknown} variantEdition
 * @returns {boolean}
 */
export function isVariantEditionCompatible(baseEdition, variantEdition) {
  const b = normalizeVariantEdition(baseEdition);
  const v = normalizeVariantEdition(variantEdition);
  if (b === v) return true;
  if (b === "classic") return false;
  if (b === null) return true;
  if (b === "one") return v !== "classic";
  return false;
}

/**
 * Match a single requirement/exclusion field against a candidate `baseItem` value.
 * @param {unknown} candidateVal
 * @param {unknown} requirement
 * @param {boolean} isEvery
 * @returns {boolean}
 */
function isVariantFieldMatching(candidateVal, requirement, isEvery) {
  if (Array.isArray(requirement)) {
    return Array.isArray(candidateVal)
      ? candidateVal.some(it => requirement.includes(it))
      : requirement.includes(candidateVal);
  }
  if (requirement !== null && typeof requirement === "object") {
    return matchesVariantRequirements(
      /** @type {Record<string, unknown> | null | undefined} */ (candidateVal),
      /** @type {Record<string, unknown>} */ (requirement),
      isEvery,
    );
  }
  return Array.isArray(candidateVal)
    ? candidateVal.some(val => val === requirement)
    : requirement === candidateVal;
}

/**
 * Port of 5etools `Renderer.item._createSpecificVariants_isRequiresExcludesMatch`.
 * @param {Record<string, unknown> | null | undefined} candidate
 * @param {Record<string, unknown> | null | undefined} requirements
 * @param {boolean} [isEvery]
 * @returns {boolean}
 */
function matchesVariantRequirements(candidate, requirements, isEvery = false) {
  if (!candidate || typeof candidate !== "object" || !requirements || typeof requirements !== "object") {
    return false;
  }
  const keys = Object.keys(requirements);
  if (keys.length === 0) return false;

  for (const reqKey of keys) {
    const isMatch = isVariantFieldMatching(candidate[reqKey], requirements[reqKey], isEvery);
    if (isEvery && !isMatch) return false;
    if (!isEvery && isMatch) return true;
  }
  return isEvery;
}

/**
 * Test whether a `baseitem` and `magicvariant` satisfy 5etools combination rules
 * (`!packContents`, compatible `edition`, at least one non-empty `requires` clause, no `excludes` hit).
 * @param {Record<string, unknown> | null | undefined} baseRaw
 * @param {Record<string, unknown> | null | undefined} variantRaw
 * @returns {boolean}
 */
export function canCombineMagicVariant(baseRaw, variantRaw) {
  if (!baseRaw || typeof baseRaw !== "object" || !variantRaw || typeof variantRaw !== "object") {
    return false;
  }
  if (baseRaw.packContents) return false;
  if (!Array.isArray(variantRaw.requires) || variantRaw.requires.length === 0) return false;
  if (!variantRaw.inherits || typeof variantRaw.inherits !== "object" || Array.isArray(variantRaw.inherits)) {
    return false;
  }
  if (!isVariantEditionCompatible(baseRaw.edition, variantRaw.edition)) {
    return false;
  }
  const meetsRequires = variantRaw.requires.some(req =>
    Boolean(req && typeof req === "object" && !Array.isArray(req) && matchesVariantRequirements(baseRaw, req, true)),
  );
  if (!meetsRequires) return false;

  if (variantRaw.excludes && typeof variantRaw.excludes === "object" && !Array.isArray(variantRaw.excludes)) {
    if (matchesVariantRequirements(baseRaw, /** @type {Record<string, unknown>} */ (variantRaw.excludes), false)) {
      return false;
    }
  }
  return true;
}

/**
 * Escape literal string for `RegExp` construction.
 * @param {string} str
 * @returns {string}
 */
function escapeRegExpLiteral(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Title-case words in an ASCII string for `{=prop/t}`.
 * @param {string} text
 * @returns {string}
 */
function toSimpleTitleCase(text) {
  return text.replace(/\b([a-z])([a-z]*)/gi, (_m, first, rest) => `${first.toUpperCase()}${rest.toLowerCase()}`);
}

/**
 * Resolve `{=prop}` and `{=prop/mods}` placeholders inside `magicvariant` entries (`Renderer.applyProperties`).
 * @param {string} text
 * @param {Record<string, unknown>} props
 * @returns {string}
 */
function applyPropertyPlaceholdersToString(text, props) {
  if (!text.includes("{=")) return text;
  return text.replace(/\{=([^{}]+)\}/g, (full, rawSpec) => {
    const [propName, rawMods] = String(rawSpec).split("/");
    const rawVal = props[propName];
    if (rawVal === undefined || rawVal === null) return full;

    if (!rawMods) return String(rawVal);

    /** @type {string | number} */
    let current = typeof rawVal === "number" ? rawVal : String(rawVal);
    const sortedMods = rawMods
      .split("")
      .sort((a, b) => PROPERTY_MOD_ORDER.indexOf(a) - PROPERTY_MOD_ORDER.indexOf(b));

    for (const mod of sortedMods) {
      switch (mod) {
        case "r":
          current = Math.round(Number(current));
          break;
        case "f":
          current = Math.floor(Number(current));
          break;
        case "c":
          current = Math.ceil(Number(current));
          break;
        case "l":
          current = String(current).toLowerCase();
          break;
        case "u":
          current = String(current).toUpperCase();
          break;
        case "t":
          current = toSimpleTitleCase(String(current));
          break;
        case "a":
          current = /^[aeiou]/i.test(String(current).trim()) ? "an" : "a";
          break;
        default:
          break;
      }
    }
    return String(current);
  });
}

/**
 * Evaluate `[[baseItem.value]]` / `[[item.weight]]` arithmetic expressions for `valueExpression` and `weightExpression`.
 * @param {string} rawExpr
 * @param {Record<string, unknown>} baseItem
 * @param {Record<string, unknown>} specificVariant
 * @returns {number | null}
 */
function evaluateVariantExpression(rawExpr, baseItem, specificVariant) {
  let unresolved = false;
  const substituted = rawExpr.replace(/\[\[([^\]]+)\]\]/g, (_m, rawPath) => {
    const parts = String(rawPath).trim().split(".");
    const val = parts[0] === "item"
      ? getAtPath(specificVariant, parts.slice(1))
      : (parts[0] === "baseItem"
        ? getAtPath(baseItem, parts.slice(1))
        : getAtPath(specificVariant, parts));
    const num = Number(val);
    if (!Number.isFinite(num)) {
      unresolved = true;
      return "0";
    }
    return String(num);
  });
  if (unresolved) return null;
  return safeEvalMath(substituted);
}

/**
 * Port of `Renderer.item._createSpecificVariants_mergeVulnerableResistImmune`.
 * Ensures damage types in `inherits` override conflicting categories from `baseItem` without duplication.
 * @param {Record<string, unknown>} specificVariant
 * @param {Record<string, unknown>} inherits
 */
function mergeVariantDamageTraits(specificVariant, inherits) {
  /** @type {Partial<Record<"vulnerable" | "resist" | "immune", unknown[]>>} */
  const fromBase = {};
  for (const prop of PROPS_VULN_RES_IMMUNE) {
    if (Array.isArray(specificVariant[prop])) {
      fromBase[prop] = structuredClone(specificVariant[prop]);
    }
  }

  for (const prop of PROPS_VULN_RES_IMMUNE) {
    const val = inherits[prop];
    if (val === undefined) continue;
    if (val === null) {
      delete fromBase[prop];
      continue;
    }
    if (!Array.isArray(val)) continue;

    /** @type {Set<string>} */
    const valSet = new Set();
    for (const it of val) {
      if (typeof it === "string") valSet.add(it);
      else if (it && typeof it === "object") {
        const sub = /** @type {Record<string, unknown>} */ (it)[prop];
        if (Array.isArray(sub)) {
          for (const itSub of sub) {
            if (typeof itSub === "string") valSet.add(itSub);
          }
        }
      }
    }

    for (const propOther of PROPS_VULN_RES_IMMUNE) {
      if (propOther === prop || !fromBase[propOther]) continue;
      const filtered = fromBase[propOther].filter(it => {
        if (typeof it === "string") return !valSet.has(it);
        if (it && typeof it === "object") {
          const obj = /** @type {Record<string, unknown>} */ (it);
          if (Array.isArray(obj[propOther])) {
            obj[propOther] = /** @type {unknown[]} */ (obj[propOther]).filter(
              itSub => typeof itSub !== "string" || !valSet.has(itSub),
            );
          }
        }
        return true;
      });
      if (filtered.length > 0) fromBase[propOther] = filtered;
      else delete fromBase[propOther];
    }
  }

  for (const prop of PROPS_VULN_RES_IMMUNE) {
    const baseArr = fromBase[prop];
    const inhArr = Array.isArray(inherits[prop]) ? /** @type {unknown[]} */ (inherits[prop]) : null;
    if (baseArr || inhArr) {
      const combined = [...(baseArr ?? []), ...(inhArr ? structuredClone(inhArr) : [])];
      /** @type {unknown[]} */
      const deduped = [];
      for (const item of combined) {
        if (!deduped.some(existing => deepEquals(existing, item))) {
          deduped.push(item);
        }
      }
      specificVariant[prop] = deduped;
    } else {
      delete specificVariant[prop];
    }
  }
}

/**
 * Synthesize a concrete specific magic item from a `baseitem` and a `magicvariant`
 * following 5etools `Renderer.item._createSpecificVariants_createSpecificVariant` (and `site.zip` Chinese naming rules).
 * @param {Record<string, unknown>} baseItem
 * @param {Record<string, unknown>} genericVariant
 * @param {{ lang?: "en" | "zh" }} [options]
 * @returns {Record<string, unknown>}
 */
export function buildSpecificVariantRaw(baseItem, genericVariant, options = {}) {
  const lang = options.lang === "zh" ? "zh" : "en";
  const inherits = genericVariant.inherits && typeof genericVariant.inherits === "object" && !Array.isArray(genericVariant.inherits)
    ? /** @type {Record<string, unknown>} */ (genericVariant.inherits)
    : {};

  /** @type {Record<string, unknown>} */
  const specificVariant = structuredClone(baseItem);
  delete specificVariant._isBaseItem;
  delete specificVariant._fullEntries;
  delete specificVariant.ENG_name;

  specificVariant._baseName = baseItem.name;
  const variantSource = extractCopyRecordSource(genericVariant);
  if (baseItem.source && baseItem.source !== variantSource) {
    specificVariant._baseSource = baseItem.source;
  }
  specificVariant._variantName = genericVariant.name;

  if (baseItem.value !== undefined) {
    specificVariant._baseValue = baseItem.value;
  }
  delete specificVariant.value;
  delete specificVariant.srd;
  delete specificVariant.srd52;
  delete specificVariant.basicRules;
  delete specificVariant.basicRules2024;
  delete specificVariant.page;
  delete specificVariant.reprintedAs;
  delete specificVariant.referenceSources;
  delete specificVariant.hasFluff;
  delete specificVariant.hasFluffImages;

  const baseNameStr = typeof baseItem.name === "string" ? baseItem.name.trim() : "";
  const baseSrcNorm = typeof baseItem.source === "string" ? baseItem.source.trim().toLowerCase() : "";
  specificVariant.baseItem = baseSrcNorm && baseSrcNorm !== "dmg"
    ? `${baseNameStr.toLowerCase()}|${baseSrcNorm}`
    : baseNameStr.toLowerCase();
  specificVariant.genericVariant = {
    name: genericVariant.name,
    source: variantSource,
  };

  const dmgCode = typeof baseItem.dmgType === "string" ? baseItem.dmgType.trim().toUpperCase() : "";
  const dmgLabel = VARIANT_DMG_TYPE_LABELS[dmgCode]?.[lang] ?? null;
  /** @type {Record<string, unknown>} */
  const injectableProps = {
    ...baseItem,
    ...inherits,
    baseName: baseItem.name,
    dmgType: dmgLabel,
    bonusAc: inherits.bonusAc,
    bonusWeapon: inherits.bonusWeapon,
    bonusWeaponAttack: inherits.bonusWeaponAttack,
    bonusWeaponDamage: inherits.bonusWeaponDamage,
    bonusWeaponCritDamage: inherits.bonusWeaponCritDamage,
    bonusSpellAttack: inherits.bonusSpellAttack,
    bonusSpellSaveDc: inherits.bonusSpellSaveDc,
    bonusSavingThrow: inherits.bonusSavingThrow,
  };

  const baseEntries = Array.isArray(baseItem.entries) ? structuredClone(baseItem.entries) : [];
  let appliedVariantEntries = false;

  const sortedInherits = Object.entries(inherits)
    .sort(([kA], [kB]) => Number(kB.includes("Remove")) - Number(kA.includes("Remove")));

  for (const [inheritedProperty, val] of sortedInherits) {
    switch (inheritedProperty) {
      case "nameRemove": {
        if (typeof val === "string" && val && typeof specificVariant.name === "string") {
          specificVariant.name = specificVariant.name.replace(new RegExp(escapeRegExpLiteral(val), "g"), "");
        }
        break;
      }
      case "namePrefix": {
        if (typeof val === "string" && typeof specificVariant.name === "string") {
          const curName = specificVariant.name;
          specificVariant.name = lang === "zh"
            ? `${val}${curName.length === 1 && val === "警戒" ? "之" : ""}${curName}`
            : `${val}${curName}`;
        }
        break;
      }
      case "nameSuffix": {
        if (typeof val === "string" && typeof specificVariant.name === "string") {
          specificVariant.name = `${specificVariant.name}${val}`;
        }
        break;
      }
      case "entries": {
        if (Array.isArray(val)) {
          const injected = /** @type {unknown[]} */ (
            walkStrings(structuredClone(val), s => applyPropertyPlaceholdersToString(s, injectableProps))
          );
          specificVariant.entries = [...injected, ...baseEntries];
          appliedVariantEntries = true;
        }
        break;
      }
      case "vulnerable":
      case "resist":
      case "immune":
        break;
      case "conditionImmune": {
        if (Array.isArray(val)) {
          const existing = Array.isArray(specificVariant.conditionImmune) ? specificVariant.conditionImmune : [];
          /** @type {unknown[]} */
          const next = [...existing];
          for (const item of val) {
            if (!next.some(x => deepEquals(x, item))) next.push(structuredClone(item));
          }
          specificVariant.conditionImmune = next;
        }
        break;
      }
      case "weightExpression":
      case "valueExpression": {
        if (typeof val === "string") {
          const evaluated = evaluateVariantExpression(val, baseItem, specificVariant);
          if (evaluated !== null) {
            if (inheritedProperty === "weightExpression") specificVariant.weight = evaluated;
            else specificVariant.value = evaluated;
          }
        }
        break;
      }
      case "weightMult": {
        if (typeof val === "number" && Number.isFinite(val) && typeof specificVariant.weight === "number") {
          specificVariant.weight = specificVariant.weight * val;
        }
        break;
      }
      case "valueMult": {
        if (typeof val === "number" && Number.isFinite(val) && typeof baseItem.value === "number") {
          specificVariant.value = baseItem.value * val;
        }
        break;
      }
      case "barding": {
        if (val) {
          specificVariant.bardingType = baseItem.type;
        }
        break;
      }
      case "propertyAdd": {
        if (Array.isArray(val)) {
          const curProps = Array.isArray(specificVariant.property) ? [...specificVariant.property] : [];
          const getPropUid = (/** @type {unknown} */ p) =>
            (p && typeof p === "object" && "uid" in p ? (/** @type {{ uid?: unknown }} */ (p)).uid : p);
          for (const item of val) {
            const uid = getPropUid(item);
            if (!curProps.some(existing => getPropUid(existing) === uid)) {
              curProps.push(structuredClone(item));
            }
          }
          specificVariant.property = curProps;
        }
        break;
      }
      case "propertyRemove": {
        if (Array.isArray(val) && Array.isArray(specificVariant.property)) {
          const getPropUid = (/** @type {unknown} */ p) =>
            (p && typeof p === "object" && "uid" in p ? (/** @type {{ uid?: unknown }} */ (p)).uid : p);
          const nextProps = specificVariant.property.filter(it => !val.includes(getPropUid(it)));
          if (nextProps.length > 0) specificVariant.property = nextProps;
          else delete specificVariant.property;
        }
        break;
      }
      default:
        specificVariant[inheritedProperty] = structuredClone(val);
        break;
    }
  }

  if (!appliedVariantEntries && Array.isArray(genericVariant.entries) && genericVariant.entries.length > 0) {
    const injected = /** @type {unknown[]} */ (
      walkStrings(structuredClone(genericVariant.entries), s => applyPropertyPlaceholdersToString(s, injectableProps))
    );
    specificVariant.entries = [...injected, ...baseEntries];
  }

  mergeVariantDamageTraits(specificVariant, inherits);

  if (genericVariant.hasFluff) specificVariant.hasFluff = genericVariant.hasFluff;
  if (genericVariant.hasFluffImages) specificVariant.hasFluffImages = genericVariant.hasFluffImages;
  if (!specificVariant.source && variantSource) {
    specificVariant.source = variantSource;
  }

  return specificVariant;
}
