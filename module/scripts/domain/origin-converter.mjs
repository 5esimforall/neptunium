// @ts-check

import { converterComposeHints } from "./compose-base.mjs";
import {
  resolveBackgroundDefaultIcon,
  resolveEntityIconWithPrecedence,
  resolveRaceDefaultIcon,
} from "./core-icon-resolver.mjs";
import { resolveEffectiveAutomation } from "./recipes/index.mjs";
import { resolveAutomationLocale } from "./dnd5e/automation-labels.mjs";
import {
  VALID_ACTOR_SIZES,
  VALID_DAMAGE_TYPES,
  ZH_LANGUAGE_MAP,
  normalizeDamageTypeToken,
} from "./dnd5e/dnd5e-rules.mjs";
import {
  ABILITY_CODE_MAP,
  ABILITY_KEYS,
  DEFAULT_BACKGROUND_IMG,
  DEFAULT_RACE_IMG,
  LANGUAGE_MAP,
  SKILL_MAP,
  STANDARD_MONSTER_TYPES,
  buildAsciiIdentifier,
  computeConversionHash,
  convertSourceMeta,
  deterministicFoundryId,
  formatDisplayName,
  resolveToolInfo,
} from "./conversion-utils.mjs";
import { fnv1a32 } from "./identity.mjs";
import { mergeSideData } from "./side-data.mjs";
import {
  escapeHtml,
  missingSourceText,
  renderAstBlocks,
  selectBilingualHtml,
  sourceLanguage,
  stripTags,
} from "./text-renderer.mjs";

/** @typedef {import('../../../types/fiveetools.d.ts').RulesEdition} RulesEdition */
/** @typedef {import('../../../types/fiveetools.d.ts').UniAstBlock} UniAstBlock */
/** @typedef {import('../../../types/fiveetools.d.ts').UniLocalizedText} UniLocalizedText */
/** @typedef {import('../../../types/fiveetools.d.ts').UniRecord} UniRecord */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').ConversionNotice} ConversionNotice */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eGenericItemDocumentData} Dnd5eGenericItemDocumentData */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').GenericItemConversionOptions} GenericItemConversionOptions */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').GenericItemConversionResult} GenericItemConversionResult */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellAutomationSource} SpellAutomationSource */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellDescriptionLanguage} SpellDescriptionLanguage */
/** @typedef {import('../../../types/snapshot.d.ts').GenericEntityShardRecord} GenericEntityShardRecord */

export const ZH_SKILL_TO_CODE = Object.freeze({
  "特技": "acr",
  "体操": "acr",
  "驯兽": "ani",
  "奥秘": "arc",
  "运动": "ath",
  "欺瞒": "dec",
  "历史": "his",
  "洞悉": "ins",
  "威吓": "itm",
  "调查": "inv",
  "医药": "med",
  "自然": "nat",
  "察觉": "prc",
  "表演": "prf",
  "游说": "per",
  "宗教": "rel",
  "巧手": "slt",
  "隐匿": "ste",
  "求生": "sur",
});

const SIZE_CODE_TO_DND5E = Object.freeze({
  T: "tiny",
  S: "sm",
  M: "med",
  L: "lg",
  H: "huge",
  G: "grg",
  tiny: "tiny",
  small: "sm",
  sm: "sm",
  medium: "med",
  med: "med",
  large: "lg",
  lg: "lg",
  huge: "huge",
  gargantuan: "grg",
  grg: "grg",
});

const FOUNDRY_UUID_RE = /^(?:Compendium\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+(?:\.Item)?\.[A-Za-z0-9]{16}|Item\.[A-Za-z0-9]{16})$/;

/**
 * Validate that a resolved UUID points to a real persisted Foundry World Item or non-Neptunium Compendium Item.
 * Never accepts virtual `Compendium.neptunium.*` UUIDs or `@spell[...]` tags.
 * @param {unknown} uuid
 * @returns {uuid is string}
 */
export function isValidRealFoundryItemUuid(uuid) {
  if (typeof uuid !== "string") return false;
  const trimmed = uuid.trim();
  if (!trimmed || trimmed.startsWith("Compendium.neptunium.")) return false;
  return FOUNDRY_UUID_RE.test(trimmed);
}

/**
 * Extract primary renderable AST blocks from a `UniLocalizedText` side (`entries`, `additionalEntries`, or `fluff.entries`).
 * @param {UniLocalizedText | null | undefined} textSide
 * @returns {UniAstBlock[]}
 */
function extractTextBlocks(textSide) {
  if (!textSide || typeof textSide !== "object") return [];
  /** @type {UniAstBlock[]} */
  const out = [];
  if (Array.isArray(textSide.entries) && textSide.entries.length > 0) {
    out.push(...textSide.entries);
  }
  if (Array.isArray(textSide.additionalEntries) && textSide.additionalEntries.length > 0) {
    out.push(...textSide.additionalEntries);
  }
  if (out.length === 0 && textSide.fluff && typeof textSide.fluff === "object" && Array.isArray(textSide.fluff.entries)) {
    out.push(...textSide.fluff.entries);
  }
  return out;
}

/**
 * Render HTML description from optional English and Chinese `UniLocalizedText` sides.
 * @param {UniLocalizedText | null | undefined} enText
 * @param {UniLocalizedText | null | undefined} zhText
 * @param {SpellDescriptionLanguage} [language]
 */
export function renderEntityHtmlDescription(enText, zhText, language = "zh") {
  const enHtml = renderAstBlocks(extractTextBlocks(enText), { lang: "en" });
  const zhHtml = renderAstBlocks(extractTextBlocks(zhText), { lang: "zh" });
  const sides = { en: enText, zh: zhText };
  return { ...selectBilingualHtml(enHtml, zhHtml, sourceLanguage(sides, language)), missingText: missingSourceText(sides, enHtml, zhHtml) };
}

/**
 * Derive a deterministic non-empty ASCII identifier for classes, subclasses, origins, and features.
 * @param {string | null | undefined} englishName
 * @param {string} fallbackPrefix
 * @param {string} seedKey
 * @returns {string}
 */
export function resolveSafeAsciiIdentifier(englishName, fallbackPrefix, seedKey) {
  const fromEn = buildAsciiIdentifier(englishName);
  if (fromEn) return fromEn;
  return `${fallbackPrefix}-${fnv1a32(seedKey).toString(16).padStart(8, "0")}`;
}

/**
 * Map a skill name (English or Chinese) to a `dnd5e` `skills:<code>` trait key.
 * @param {unknown} rawSkill
 * @returns {string | null}
 */
export function mapSkillToTraitKey(rawSkill) {
  if (typeof rawSkill !== "string" || !rawSkill.trim()) return null;
  const trimmed = rawSkill.trim();
  const zhCode = ZH_SKILL_TO_CODE[/** @type {keyof typeof ZH_SKILL_TO_CODE} */ (trimmed)];
  if (zhCode) return `skills:${zhCode}`;
  const lower = trimmed.toLowerCase();
  const enEntry = SKILL_MAP[/** @type {keyof typeof SKILL_MAP} */ (lower)];
  if (enEntry) return `skills:${enEntry.key}`;
  if (Object.values(SKILL_MAP).some(v => v.key === lower)) return `skills:${lower}`;
  return null;
}

const STANDARD_LANGUAGES = new Set([
  "common",
  "draconic",
  "dwarvish",
  "elvish",
  "giant",
  "gnomish",
  "goblin",
  "halfling",
  "orc",
  "sign",
]);
const PRIMORDIAL_DIALECTS = new Set(["aquan", "auran", "ignan", "terran"]);

/**
 * Map a language name to a `dnd5e` `5.3.3` hierarchical `languages:<category>:<key>` trait key.
 * @param {unknown} rawLang
 * @returns {string | null}
 */
export function mapLanguageToTraitKey(rawLang) {
  if (typeof rawLang !== "string" || !rawLang.trim()) return null;
  const trimmed = rawLang.trim();
  const lower = trimmed.toLowerCase();
  const mapped = ZH_LANGUAGE_MAP[/** @type {keyof typeof ZH_LANGUAGE_MAP} */ (trimmed)]
    ?? LANGUAGE_MAP[/** @type {keyof typeof LANGUAGE_MAP} */ (lower)]
    ?? (STANDARD_LANGUAGES.has(lower) || PRIMORDIAL_DIALECTS.has(lower) ? lower : "");
  if (!mapped) return null;
  if (STANDARD_LANGUAGES.has(mapped)) return `languages:standard:${mapped}`;
  if (PRIMORDIAL_DIALECTS.has(mapped)) return `languages:exotic:primordial:${mapped}`;
  return `languages:exotic:${mapped}`;
}

/**
 * Map a tool proficiency name or tag to a `dnd5e` `tool:...` trait key.
 * @param {unknown} rawTool
 * @returns {string | null}
 */
export function mapToolToTraitKey(rawTool) {
  if (typeof rawTool !== "string" || !rawTool.trim()) return null;
  const lower = rawTool.trim().toLowerCase();
  if (lower === "art" || lower === "artisan's tools" || lower === "anyartisanstool") return "tool:art:*";
  if (lower === "music" || lower === "musical instrument" || lower === "anymusicalinstrument") return "tool:music:*";
  if (lower === "game" || lower === "gaming set" || lower === "anygamingset") return "tool:game:*";
  const info = resolveToolInfo(lower);
  if (!info) return null;
  return info.category ? `tool:${info.category}:${info.id}` : `tool:${info.id}`;
}

/**
 * Extract `Trait` advancement grants and choices from `skillProficiencies` / `languageProficiencies` / `toolProficiencies`.
 * @param {unknown} rawList
 * @param {"skills" | "languages" | "tool"} kind
 * @returns {{ grants: string[], choices: Array<{ count: number, pool: string[] }> }}
 */
export function extractTraitProficiencyParts(rawList, kind) {
  /** @type {string[]} */
  const grants = [];
  /** @type {Array<{ count: number, pool: string[] }>} */
  const choices = [];
  if (!Array.isArray(rawList)) return { grants, choices };

  const mapItem = kind === "skills"
    ? mapSkillToTraitKey
    : (kind === "languages" ? mapLanguageToTraitKey : mapToolToTraitKey);
  const wildcardAll = kind === "skills"
    ? "skills:*"
    : (kind === "languages" ? "languages:standard:*" : "tool:*");

  for (const block of rawList) {
    if (!block || typeof block !== "object" || Array.isArray(block)) continue;
    const obj = /** @type {Record<string, unknown>} */ (block);
    for (const [k, v] of Object.entries(obj)) {
      if (k === "choose" && v && typeof v === "object" && !Array.isArray(v)) {
        const ch = /** @type {Record<string, unknown>} */ (v);
        const count = typeof ch.count === "number" && ch.count > 0 ? ch.count : 1;
        const pool = Array.isArray(ch.from)
          ? ch.from.map(mapItem).filter(/** @returns {s is string} */ s => typeof s === "string")
          : [wildcardAll];
        if (pool.length > 0) choices.push({ count, pool: [...new Set(pool)] });
      } else if (k === "any" && typeof v === "number" && v > 0) {
        choices.push({ count: v, pool: [wildcardAll] });
      } else if (k === "anyStandard" && typeof v === "number" && v > 0) {
        choices.push({ count: v, pool: ["languages:standard:*"] });
      } else if (k === "anyExotic" && typeof v === "number" && v > 0) {
        choices.push({ count: v, pool: ["languages:exotic:*"] });
      } else if (k === "anyArtisansTool" && typeof v === "number" && v > 0) {
        choices.push({ count: v, pool: ["tool:art:*"] });
      } else if (k === "anyMusicalInstrument" && typeof v === "number" && v > 0) {
        choices.push({ count: v, pool: ["tool:music:*"] });
      } else if (k === "anyGamingSet" && typeof v === "number" && v > 0) {
        choices.push({ count: v, pool: ["tool:game:*"] });
      } else if (v === true) {
        const mapped = mapItem(k);
        if (mapped && !grants.includes(mapped)) grants.push(mapped);
      }
    }
  }
  return { grants, choices };
}

/**
 * Flatten spell reference strings from an `additionalSpells` level bucket value.
 * @param {unknown} listVal
 * @returns {string[]}
 */
function flattenAdditionalSpellBucketValues(listVal) {
  if (typeof listVal === "string") return [listVal];
  if (Array.isArray(listVal)) return listVal.filter(v => typeof v === "string");
  if (!listVal || typeof listVal !== "object") return [];
  const obj = /** @type {Record<string, unknown>} */ (listVal);
  /** @type {string[]} */
  const out = [];
  if (Array.isArray(obj._)) {
    for (const item of obj._) {
      if (typeof item === "string") out.push(item);
    }
  }
  for (const nestedKey of ["will", "ritual", "other"]) {
    if (Array.isArray(obj[nestedKey])) {
      for (const item of /** @type {unknown[]} */ (obj[nestedKey])) {
        if (typeof item === "string") out.push(item);
      }
    }
  }
  for (const mapKey of ["daily", "rest", "resource"]) {
    const sub = obj[mapKey];
    if (sub && typeof sub === "object" && !Array.isArray(sub)) {
      for (const arr of Object.values(sub)) {
        if (Array.isArray(arr)) {
          for (const item of arr) {
            if (typeof item === "string") out.push(item);
          }
        }
      }
    }
  }
  return out;
}

/**
 * Extract structured spell refs from `additionalSpells` (for dependency pre-materialization & grants).
 * @param {unknown} rawAdditionalSpells
 * @param {RulesEdition} rulesEdition
 * @returns {Array<{ level: number, name: string, source: string, rulesEdition: RulesEdition }>}
 */
export function extractAdditionalSpellRefs(rawAdditionalSpells, rulesEdition) {
  if (!Array.isArray(rawAdditionalSpells)) return [];
  const defaultSrc = rulesEdition === "2024" ? "XPHB" : "PHB";
  /** @type {Array<{ level: number, name: string, source: string, rulesEdition: RulesEdition }>} */
  const refs = [];
  /** @type {Set<string>} */
  const seen = new Set();

  for (const block of rawAdditionalSpells) {
    if (!block || typeof block !== "object" || Array.isArray(block)) continue;
    const bObj = /** @type {Record<string, unknown>} */ (block);
    for (const bucketKey of ["prepared", "innate", "known", "expanded"]) {
      const bucket = bObj[bucketKey];
      if (!bucket || typeof bucket !== "object" || Array.isArray(bucket)) continue;
      for (const [lvlKey, listVal] of Object.entries(bucket)) {
        const classLv = Number.parseInt(lvlKey, 10);
        if (!Number.isFinite(classLv) || classLv < 0 || classLv > 20) continue;
        for (const rawItem of flattenAdditionalSpellBucketValues(listVal)) {
          const clean = rawItem.split("#")[0]?.trim() ?? "";
          const [spName, spSrc] = clean.split("|");
          const trimmedName = spName?.trim() ?? "";
          if (!trimmedName) continue;
          const src = (spSrc || defaultSrc).trim();
          const key = `${classLv}|${trimmedName.toLowerCase()}|${src.toLowerCase()}`;
          if (seen.has(key)) continue;
          seen.add(key);
          refs.push({ level: classLv, name: trimmedName, source: src, rulesEdition });
        }
      }
    }
  }
  return refs;
}

/**
 * Build generated `ItemGrant` spell advancements from `additionalSpells` blocks.
 * @param {unknown} rawAdditionalSpells
 * @param {{
 *   canonicalKey: string,
 *   defaultSource: string,
 *   rulesEdition: RulesEdition,
 *   spellcastingAbility: string,
 *   language?: "zh" | "en" | "bilingual",
 *   resolveSpellUuid?: GenericItemConversionOptions["resolveSpellUuid"],
 * }} ctx
 * @returns {Record<string, unknown>[]}
 */
export function buildAdditionalSpellGrants(rawAdditionalSpells, ctx) {
  if (!Array.isArray(rawAdditionalSpells) || typeof ctx.resolveSpellUuid !== "function") return [];
  /** @type {Map<number, Set<string>>} */
  const uuidsByClassLevel = new Map();

  for (const ref of extractAdditionalSpellRefs(rawAdditionalSpells, ctx.rulesEdition)) {
    const uuid = ctx.resolveSpellUuid({
      name: ref.name,
      source: ref.source,
      rulesEdition: ref.rulesEdition,
    });
    if (isValidRealFoundryItemUuid(uuid)) {
      let set = uuidsByClassLevel.get(ref.level);
      if (!set) {
        set = new Set();
        uuidsByClassLevel.set(ref.level, set);
      }
      set.add(uuid.trim());
    }
  }

  /** @type {Record<string, unknown>[]} */
  const grants = [];
  for (const [lv, uuidSet] of [...uuidsByClassLevel.entries()].sort((a, b) => a[0] - b[0])) {
    grants.push({
      _id: deterministicFoundryId(`${ctx.canonicalKey}|adv|spell-grant|${lv}`),
      type: "ItemGrant",
      level: lv,
      title: ctx.language && ctx.language !== "en" ? "法术" : "Spells",
      hint: "",
      configuration: {
        items: [...uuidSet].map(uuid => ({ uuid, optional: false })),
        optional: false,
        spell: {
          ability: ctx.spellcastingAbility ? [ctx.spellcastingAbility] : [],
          method: "spell",
          prepared: 2,
          uses: { max: "", per: "", requireSlot: true },
        },
      },
      value: {},
    });
  }
  return grants;
}

/**
 * Extract Origin/Bonus Feat references from `feats: [{ "magic initiate; cleric|xphb": true }]`.
 * @param {unknown} rawFeats
 * @param {RulesEdition} rulesEdition
 * @returns {Array<{ name: string, baseName: string, source: string, rulesEdition: RulesEdition }>}
 */
export function extractFeatGrantRefs(rawFeats, rulesEdition) {
  if (!Array.isArray(rawFeats)) return [];
  const defaultSrc = rulesEdition === "2024" ? "XPHB" : "PHB";
  /** @type {Array<{ name: string, baseName: string, source: string, rulesEdition: RulesEdition }>} */
  const out = [];
  /** @type {Set<string>} */
  const seen = new Set();

  for (const block of rawFeats) {
    if (!block || typeof block !== "object" || Array.isArray(block)) continue;
    for (const [k, v] of Object.entries(block)) {
      if (v !== true) continue;
      const [rawNamePart, rawSrc] = k.split("|");
      const trimmed = rawNamePart?.trim() ?? "";
      if (!trimmed || trimmed === "any" || trimmed === "anyFromCategory") continue;
      const semiIdx = trimmed.indexOf(";");
      const baseName = semiIdx >= 0 ? trimmed.slice(0, semiIdx).trim() : trimmed;
      const variant = semiIdx >= 0 ? trimmed.slice(semiIdx + 1).trim() : "";
      const fullName = variant ? `${baseName} (${variant})` : baseName;
      const src = (rawSrc || defaultSrc).trim();
      const dedupe = `${fullName.toLowerCase()}|${src.toLowerCase()}`;
      if (seen.has(dedupe)) continue;
      seen.add(dedupe);
      out.push({ name: fullName, baseName, source: src, rulesEdition });
    }
  }
  return out;
}

/**
 * Build an `AbilityScoreImprovement` advancement from `stats.ability` array (2014 fixed racial bonuses or 2024 weighted choices).
 * @param {unknown} rawAbility
 * @param {string} canonicalKey
 * @param {string} title
 * @returns {Record<string, unknown> | null}
 */
function buildOriginAsiAdvancement(rawAbility, canonicalKey, title) {
  if (!Array.isArray(rawAbility) || rawAbility.length === 0) return null;
  const first = rawAbility[0];
  if (!first || typeof first !== "object" || Array.isArray(first)) return null;
  const obj = /** @type {Record<string, unknown>} */ (first);

  /** @type {Record<string, number>} */
  const fixed = {};
  for (const ab of ABILITY_KEYS) fixed[ab] = 0;

  if (obj.choose && typeof obj.choose === "object" && !Array.isArray(obj.choose)) {
    const ch = /** @type {Record<string, unknown>} */ (obj.choose);
    if (ch.weighted && typeof ch.weighted === "object" && !Array.isArray(ch.weighted)) {
      const wObj = /** @type {Record<string, unknown>} */ (ch.weighted);
      const fromList = Array.isArray(wObj.from)
        ? wObj.from.map(a => ABILITY_CODE_MAP[String(a).toLowerCase()] ?? "").filter(Boolean)
        : [];
      const weights = Array.isArray(wObj.weights) ? wObj.weights.filter(n => typeof n === "number") : [2, 1];
      const points = weights.reduce((acc, n) => acc + n, 0) || 3;
      const cap = Math.max(1, ...weights);
      const locked = fromList.length > 0 ? ABILITY_KEYS.filter(ab => !fromList.includes(ab)) : [];
      return {
        _id: deterministicFoundryId(`${canonicalKey}|adv|origin-asi`),
        type: "AbilityScoreImprovement",
        level: 0,
        title,
        hint: "",
        configuration: { points, cap, fixed, locked },
        value: { type: "asi" },
      };
    }
    const fromList = Array.isArray(ch.from)
      ? ch.from.map(a => ABILITY_CODE_MAP[String(a).toLowerCase()] ?? "").filter(Boolean)
      : [];
    const count = typeof ch.count === "number" && ch.count > 0 ? ch.count : 1;
    const amount = typeof ch.amount === "number" && ch.amount > 0 ? ch.amount : 1;
    const locked = fromList.length > 0 ? ABILITY_KEYS.filter(ab => !fromList.includes(ab)) : [];
    return {
      _id: deterministicFoundryId(`${canonicalKey}|adv|origin-asi`),
      type: "AbilityScoreImprovement",
      level: 0,
      title,
      hint: "",
      configuration: { points: count * amount, cap: amount, fixed, locked },
      value: { type: "asi" },
    };
  }

  let hasFixed = false;
  for (const ab of ABILITY_KEYS) {
    if (typeof obj[ab] === "number" && obj[ab] !== 0) {
      fixed[ab] = /** @type {number} */ (obj[ab]);
      hasFixed = true;
    }
  }
  if (!hasFixed) return null;
  return {
    _id: deterministicFoundryId(`${canonicalKey}|adv|origin-asi`),
    type: "AbilityScoreImprovement",
    level: 0,
    title,
    hint: "",
    configuration: { points: 0, cap: 2, fixed, locked: [] },
    value: { type: "asi" },
  };
}

/**
 * Merge a parent `species` `UniRecord` underneath a `subspecies` `UniRecord` cleanly.
 * @param {UniRecord | null | undefined} parentUni
 * @param {UniRecord} subUni
 * @returns {UniRecord}
 */
function mergeSubraceUni(parentUni, subUni) {
  if (!parentUni) return structuredClone(subUni);
  const pStats = parentUni.stats ?? {};
  const sStats = subUni.stats ?? {};
  const overwrite = sStats.overwrite && typeof sStats.overwrite === "object"
    ? /** @type {Record<string, unknown>} */ (sStats.overwrite)
    : {};

  /** @type {Record<string, any>} */
  const mergedStats = { ...structuredClone(pStats), ...structuredClone(sStats) };
  for (const arrKey of ["skillProficiencies", "languageProficiencies", "toolProficiencies", "weaponProficiencies", "armorProficiencies", "resist", "additionalSpells", "feats"]) {
    const pArr = Array.isArray(pStats[arrKey]) ? pStats[arrKey] : [];
    const sArr = Array.isArray(sStats[arrKey]) ? sStats[arrKey] : [];
    if (!overwrite[arrKey] && pArr.length > 0 && sArr.length > 0) {
      mergedStats[arrKey] = [...structuredClone(pArr), ...structuredClone(sArr)];
    } else if (sArr.length === 0 && pArr.length > 0) {
      mergedStats[arrKey] = structuredClone(pArr);
    }
  }

  /**
   * @param {UniLocalizedText | null | undefined} pSide
   * @param {UniLocalizedText | null | undefined} sSide
   * @returns {UniLocalizedText | null}
   */
  const mergeTextSide = (pSide, sSide) => {
    if (!pSide && !sSide) return null;
    if (!pSide) return structuredClone(/** @type {UniLocalizedText} */ (sSide));
    if (!sSide) return structuredClone(pSide);
    const pEntries = Array.isArray(pSide.entries) ? pSide.entries : [];
    const sEntries = Array.isArray(sSide.entries) ? sSide.entries : [];
    const mergedEntries = !overwrite.entries && pEntries.length > 0 && sEntries.length > 0
      ? [...structuredClone(pEntries), ...structuredClone(sEntries)]
      : (sEntries.length > 0 ? structuredClone(sEntries) : structuredClone(pEntries));
    return {
      ...structuredClone(pSide),
      ...structuredClone(sSide),
      entries: mergedEntries,
    };
  };

  return {
    ...structuredClone(subUni),
    stats: mergedStats,
    text: {
      en: mergeTextSide(parentUni.text?.en, subUni.text?.en),
      zh: mergeTextSide(parentUni.text?.zh, subUni.text?.zh),
    },
  };
}

/**
 * Format `startingEquipment` blocks into concise HTML prose for Background descriptions.
 * @param {unknown} rawEquip
 * @param {"zh" | "en"} lang
 * @returns {string}
 */
function renderStartingEquipmentProse(rawEquip, lang) {
  if (!Array.isArray(rawEquip) || rawEquip.length === 0) return "";

  /** @param {unknown} entry @returns {string} */
  const formatEntry = entry => {
    if (typeof entry === "string") {
      const namePart = entry.split("|")[0]?.trim() ?? "";
      return escapeHtml(stripTags(namePart));
    }
    if (!entry || typeof entry !== "object") return "";
    const obj = /** @type {Record<string, unknown>} */ (entry);
    if (typeof obj.value === "number" && obj.value > 0) {
      const gp = obj.value % 100 === 0 ? `${obj.value / 100} GP` : `${obj.value} CP`;
      return escapeHtml(gp);
    }
    const qty = typeof obj.quantity === "number" && obj.quantity > 1 ? `${obj.quantity} × ` : "";
    const label = typeof obj.displayName === "string" && obj.displayName.trim()
      ? obj.displayName.trim()
      : (typeof obj.special === "string" && obj.special.trim()
        ? obj.special.trim()
        : (typeof obj.item === "string" ? obj.item.split("|")[0]?.trim() ?? "" : String(obj.equipmentType ?? "")));
    if (!label) return "";
    const extraVal = typeof obj.containsValue === "number" && obj.containsValue > 0
      ? ` (${obj.containsValue % 100 === 0 ? `${obj.containsValue / 100} GP` : `${obj.containsValue} CP`})`
      : "";
    return `${escapeHtml(qty)}${escapeHtml(stripTags(label))}${escapeHtml(extraVal)}`;
  };

  /** @type {string[]} */
  const segments = [];
  for (const block of rawEquip) {
    if (!block || typeof block !== "object" || Array.isArray(block)) continue;
    const entries = Object.entries(block);
    const optionParts = [];
    for (const [optKey, list] of entries) {
      if (!Array.isArray(list)) continue;
      const itemsText = list.map(formatEntry).filter(Boolean).join(lang === "zh" ? "、" : ", ");
      if (!itemsText) continue;
      if (optKey === "_") {
        segments.push(itemsText);
      } else {
        optionParts.push(`(${escapeHtml(optKey.toUpperCase())}) ${itemsText}`);
      }
    }
    if (optionParts.length > 0) {
      segments.push(optionParts.join(lang === "zh" ? " 或 " : " or "));
    }
  }
  if (segments.length === 0) return "";
  const heading = lang === "zh" ? "起始装备" : "Starting Equipment";
  return `<p><strong>${heading}${lang === "zh" ? "：" : ": "}</strong>${segments.join(lang === "zh" ? "；" : "; ")}</p>`;
}

/**
 * Parse a numeric speed value from a race `speed` object/number (`true` inherits `walk`).
 * @param {unknown} val
 * @param {number | null} walk
 * @returns {number | null}
 */
function parseRaceSpeedValue(val, walk) {
  if (val === true) return walk;
  if (typeof val === "number" && Number.isFinite(val) && val > 0) return val;
  if (val && typeof val === "object" && typeof (/** @type {Record<string, unknown>} */ (val)).number === "number") {
    return /** @type {number} */ ((/** @type {Record<string, unknown>} */ (val)).number);
  }
  return null;
}

/**
 * Convert a `5etools-uni` `GenericEntityShardRecord` (`prop === "race"`, including `subprop === "subrace"`)
 * into a Foundry V13 / `dnd5e` `5.3.3` Species/Race Item document.
 * @param {GenericEntityShardRecord} record
 * @param {GenericItemConversionOptions} options
 * @returns {GenericItemConversionResult}
 */
export function convertRaceRecord(record, options) {
  if (!record || typeof record !== "object" || !record.identity || !record.uni) {
    throw new Error("convertRaceRecord requires a valid GenericEntityShardRecord with identity and uni.");
  }
  const snapshotId = typeof options?.snapshotId === "string" ? options.snapshotId.trim() : "";
  if (!snapshotId) {
    throw new Error("convertRaceRecord requires a non-empty options.snapshotId.");
  }

  const isSubrace = record.subprop === "subrace" || record.identity.subprop === "subrace";
  const uni = isSubrace && options.parentRace?.uni
    ? mergeSubraceUni(options.parentRace.uni, record.uni)
    : record.uni;
  const stats = uni.stats ?? {};
  const enText = uni.text?.en ?? null;
  const zhText = uni.text?.zh ?? null;
  if (!enText && !zhText) {
    throw new Error(`Race "${record.identity.key}" has neither English nor Chinese text.`);
  }

  /** @type {ConversionNotice[]} */
  const warnings = [];
  /** @type {string[]} */
  const degradationReasons = [];
  const degraded = false;

  const { englishName, chineseName } = record.identity;
  const raceBase = options.parentRace?.identity?.englishName
    ?? (typeof uni.meta?.owner?.speciesSlug === "string" ? uni.meta.owner.speciesSlug.replace(/-/g, " ") : null);

  const displayName = stripTags(
    formatDisplayName({ englishName, chineseName, nameMode: options.nameMode ?? "zh" })
      || enText?.name || zhText?.name || "",
  ).trim();
  const desc = renderEntityHtmlDescription(enText, zhText, options.descriptionLanguage ?? "zh");

  const resolvedRaceAuto = resolveEffectiveAutomation({
    prop: "race",
    source: record.identity.source,
    englishName: record.identity.englishName,
    chineseName: record.identity.chineseName,
    library: record.identity.library,
    recordSideData: record.sideData,
    recordRecipe: record.recipe,
    extraRecipes: options.extraRecipes,
    context: { isSpell: false },
  });
  warnings.push(...resolvedRaceAuto.warnings);
  const effectiveSideData = resolvedRaceAuto.sideData;

  const enrichedRaceImg = resolveRaceDefaultIcon({
    englishName,
    chineseName,
    raceName: typeof raceBase === "string" ? raceBase : null,
  });
  const img = resolveEntityIconWithPrecedence({
    sideDataImg: effectiveSideData?.img,
    defaultImg: options.defaultImg,
    enrichedDefaultImg: enrichedRaceImg,
    fallbackImg: DEFAULT_RACE_IMG,
    warnings,
    contextPrefix: `race "${displayName}"`,
  });

  const identifier = resolveSafeAsciiIdentifier(englishName, "race", record.identity.key);
  const sourceMeta = convertSourceMeta(record.identity, uni);

  // Movement speeds
  const rawSpd = stats.speed;
  const spdObj = rawSpd && typeof rawSpd === "object" && !Array.isArray(rawSpd)
    ? /** @type {Record<string, unknown>} */ (rawSpd)
    : null;
  const walk = typeof rawSpd === "number" && Number.isFinite(rawSpd)
    ? rawSpd
    : (spdObj && typeof spdObj.walk === "number" && Number.isFinite(spdObj.walk) ? spdObj.walk : null);
  const movement = {
    burrow: spdObj ? parseRaceSpeedValue(spdObj.burrow, walk) : null,
    climb: spdObj ? parseRaceSpeedValue(spdObj.climb, walk) : null,
    fly: spdObj ? parseRaceSpeedValue(spdObj.fly, walk) : null,
    swim: spdObj ? parseRaceSpeedValue(spdObj.swim, walk) : null,
    walk,
    units: "ft",
    hover: Boolean(spdObj?.canHover),
  };

  // Senses (`dnd5e 5.3.3` SensesField uses `ranges`)
  const parseSense = (/** @type {unknown} */ val) => (typeof val === "number" && Number.isFinite(val) && val > 0 ? val : null);
  const senses = {
    ranges: {
      darkvision: parseSense(stats.darkvision),
      blindsight: parseSense(stats.blindsight),
      tremorsense: parseSense(stats.tremorsense),
      truesight: parseSense(stats.truesight),
    },
    units: "ft",
    special: "",
  };

  // Creature type
  const rawCType = Array.isArray(stats.creatureTypes) && typeof stats.creatureTypes[0] === "string"
    ? stats.creatureTypes[0].trim().toLowerCase()
    : "";
  const creatureType = STANDARD_MONSTER_TYPES.has(rawCType) ? rawCType : "";

  // Advancements: Size + Languages/Skills/Tools/Resistances + Racial ASI + Spells
  /** @type {Record<string, unknown>[]} */
  const generatedAdvancements = [];
  const rawSizes = Array.isArray(stats.sizes)
    ? stats.sizes
    : (Array.isArray(stats.size) ? stats.size : []);
  const validSizes = rawSizes
    .map(s => {
      const trimmed = String(s).trim();
      return SIZE_CODE_TO_DND5E[/** @type {keyof typeof SIZE_CODE_TO_DND5E} */ (trimmed)]
        ?? SIZE_CODE_TO_DND5E[/** @type {keyof typeof SIZE_CODE_TO_DND5E} */ (trimmed.toLowerCase())]
        ?? trimmed.toLowerCase();
    })
    .filter(s => VALID_ACTOR_SIZES.has(s));
  if (validSizes.length) {
    generatedAdvancements.push({
      _id: deterministicFoundryId(`${record.identity.key}|adv|size`),
      type: "Size",
      level: 0,
      title: desc.usedLanguage === "en" ? "Size" : "体型",
      hint: "",
      configuration: {
        sizes: [...new Set(validSizes)],
      },
      value: {},
    });
  }

  const langTrait = extractTraitProficiencyParts(stats.languageProficiencies, "languages");
  if (langTrait.grants.length > 0 || langTrait.choices.length > 0) {
    generatedAdvancements.push({
      _id: deterministicFoundryId(`${record.identity.key}|adv|languages`),
      type: "Trait",
      level: 0,
      title: desc.usedLanguage === "en" ? "Languages" : "语言",
      hint: "",
      configuration: {
        mode: "default",
        allowReplacements: false,
        grants: langTrait.grants,
        choices: langTrait.choices,
      },
      value: { chosen: [] },
    });
  }

  const skillTrait = extractTraitProficiencyParts(stats.skillProficiencies, "skills");
  const toolTrait = extractTraitProficiencyParts(stats.toolProficiencies, "tool");
  const combinedGrants = [...new Set([...skillTrait.grants, ...toolTrait.grants])];
  const combinedChoices = [...skillTrait.choices, ...toolTrait.choices];
  if (combinedGrants.length > 0 || combinedChoices.length > 0) {
    generatedAdvancements.push({
      _id: deterministicFoundryId(`${record.identity.key}|adv|proficiencies`),
      type: "Trait",
      level: 0,
      title: desc.usedLanguage === "en" ? "Proficiencies" : "熟练项",
      hint: "",
      configuration: {
        mode: "default",
        allowReplacements: false,
        grants: combinedGrants,
        choices: combinedChoices,
      },
      value: { chosen: [] },
    });
  }

  if (Array.isArray(stats.resist) && stats.resist.length > 0) {
    /** @type {string[]} */
    const drGrants = [];
    /** @type {Array<{ count: number, pool: string[] }>} */
    const drChoices = [];
    for (const rEntry of stats.resist) {
      if (typeof rEntry === "string") {
        const dt = normalizeDamageTypeToken(rEntry);
        if (VALID_DAMAGE_TYPES.has(dt) && !drGrants.includes(`dr:${dt}`)) drGrants.push(`dr:${dt}`);
      } else if (rEntry && typeof rEntry === "object" && (/** @type {Record<string, unknown>} */ (rEntry)).choose) {
        const ch = /** @type {Record<string, unknown>} */ ((/** @type {Record<string, unknown>} */ (rEntry)).choose);
        const pool = Array.isArray(ch.from)
          ? ch.from.map(t => normalizeDamageTypeToken(t)).filter(t => VALID_DAMAGE_TYPES.has(t)).map(t => `dr:${t}`)
          : [];
        if (pool.length > 0) {
          drChoices.push({ count: typeof ch.count === "number" && ch.count > 0 ? ch.count : 1, pool: [...new Set(pool)] });
        }
      }
    }
    if (drGrants.length > 0 || drChoices.length > 0) {
      generatedAdvancements.push({
        _id: deterministicFoundryId(`${record.identity.key}|adv|resist`),
        type: "Trait",
        level: 0,
        title: desc.usedLanguage === "en" ? "Damage Resistance" : "伤害抗性",
        hint: "",
        configuration: {
          mode: "default",
          allowReplacements: false,
          grants: drGrants,
          choices: drChoices,
        },
        value: { chosen: [] },
      });
    }
  }

  const asiAdv = buildOriginAsiAdvancement(stats.ability, record.identity.key, desc.usedLanguage === "en" ? "Ability Score Increase" : "属性值提升");
  if (asiAdv) generatedAdvancements.push(asiAdv);

  if (typeof options.resolveFeatureUuid === "function" && Array.isArray(stats.feats)) {
    const featRefs = extractFeatGrantRefs(stats.feats, record.identity.rulesEdition);
    /** @type {string[]} */
    const featUuids = [];
    for (const fRef of featRefs) {
      const resolved = options.resolveFeatureUuid({
        prop: "feat",
        name: fRef.name,
        source: fRef.source,
        rulesEdition: fRef.rulesEdition,
      }) ?? (fRef.baseName !== fRef.name
        ? options.resolveFeatureUuid({
            prop: "feat",
            name: fRef.baseName,
            source: fRef.source,
            rulesEdition: fRef.rulesEdition,
          })
        : null);
      if (isValidRealFoundryItemUuid(resolved) && !featUuids.includes(resolved.trim())) {
        featUuids.push(resolved.trim());
      }
    }
    if (featUuids.length > 0) {
      generatedAdvancements.push({
        _id: deterministicFoundryId(`${record.identity.key}|adv|race-feat`),
        type: "ItemGrant",
        level: 0,
        title: desc.usedLanguage === "en" ? "Bonus Feat" : "额外专长",
        hint: "",
        configuration: {
          items: featUuids.map(uuid => ({ uuid, optional: false })),
          optional: false,
          spell: null,
        },
        value: {},
      });
    }
  }

  generatedAdvancements.push(
    ...buildAdditionalSpellGrants(stats.additionalSpells, {
      language: desc.usedLanguage,
      canonicalKey: record.identity.key,
      defaultSource: record.identity.source,
      rulesEdition: record.identity.rulesEdition,
      spellcastingAbility: "",
      resolveSpellUuid: options.resolveSpellUuid,
    }),
  );

  /** @type {Record<string, unknown>} */
  const system = {
    identifier,
    description: { value: desc.html, chat: "" },
    source: sourceMeta,
    movement,
    senses,
    ...(rawCType ? { type: { value: creatureType || "custom", subtype: "", custom: creatureType ? "" : rawCType } } : {}),
    advancement: generatedAdvancements,
  };

  const merged = mergeSideData({
    system,
    generatedActivities: {},
    generatedEffects: [],
    generatedAdvancements,
    sideData: effectiveSideData,
    canonicalKey: record.identity.key,
    level: 0,
    activation: { type: "", value: null, condition: "" },
    warnings,
    fallbackImg: img,
    defaultSpellSlot: false,
    rulesEdition: record.identity.rulesEdition,
    isSpell: false,
    resolveSpellUuid: options.resolveSpellUuid,
    locale: resolveAutomationLocale(desc.usedLanguage),
    parentEnglishName: englishName,
    parentDisplayName: displayName,
  });

  system.advancement = merged.advancement;

  const usedRecipeAutomation = Boolean(resolvedRaceAuto.usedRecipe);
  /** @type {SpellAutomationSource} */
  const automationSource = usedRecipeAutomation
    ? "recipe"
    : (merged.usedSideDataAutomation
      ? "side-data"
      : (enText ? "english-structured" : "chinese-structured"));

  /** @type {Dnd5eGenericItemDocumentData} */
  const document = {
    name: displayName,
    type: "race",
    img,
    system,
    effects: merged.effects,
    flags: {
      neptunium: {
        schemaVersion: 1,
        snapshotId,
        key: record.identity.key,
        prop: "race",
        source: record.identity.source,
        rulesEdition: record.identity.rulesEdition,
        library: record.identity.library,
        pairingStatus: record.pairingStatus,
        englishName: record.identity.englishName,
        chineseName: record.identity.chineseName,
        conversionHash: "",
        textLanguage: desc.usedLanguage,
        missingSourceFields: [...desc.missingText, ...(!rawCType ? ["type"] : []), ...(!validSizes.length ? ["size"] : []), ...(walk === null ? ["speed"] : [])],
        automationSource,
        ...(usedRecipeAutomation && resolvedRaceAuto.recipeId ? { recipeId: resolvedRaceAuto.recipeId } : {}),
        ...(usedRecipeAutomation && resolvedRaceAuto.recipeOrigin ? { recipeOrigin: resolvedRaceAuto.recipeOrigin } : {}),
        degraded,
        degradationReasons,
        srdSourceUuid: null,
      },
    },
  };

  if (effectiveSideData?.flags && typeof effectiveSideData.flags === "object" && !Array.isArray(effectiveSideData.flags)) {
    for (const [ns, val] of Object.entries(effectiveSideData.flags)) {
      if (ns === "neptunium" || !val || typeof val !== "object") continue;
      document.flags[ns] = structuredClone(val);
    }
  }

  document.flags.neptunium.conversionHash = computeConversionHash({
    name: document.name,
    type: document.type,
    img: document.img,
    system: document.system,
    effects: document.effects,
  });

  return { document, warnings, degraded, ...converterComposeHints(resolvedRaceAuto, img, options.defaultImg) };
}

/**
 * Convert a `5etools-uni` `GenericEntityShardRecord` (`prop === "background"`)
 * into a Foundry V13 / `dnd5e` `5.3.3` Background Item document.
 * @param {GenericEntityShardRecord} record
 * @param {GenericItemConversionOptions} options
 * @returns {GenericItemConversionResult}
 */
export function convertBackgroundRecord(record, options) {
  if (!record || typeof record !== "object" || !record.identity || !record.uni) {
    throw new Error("convertBackgroundRecord requires a valid GenericEntityShardRecord with identity and uni.");
  }
  const snapshotId = typeof options?.snapshotId === "string" ? options.snapshotId.trim() : "";
  if (!snapshotId) {
    throw new Error("convertBackgroundRecord requires a non-empty options.snapshotId.");
  }

  const uni = record.uni;
  const stats = uni.stats ?? {};
  const enText = uni.text?.en ?? null;
  const zhText = uni.text?.zh ?? null;
  if (!enText && !zhText) {
    throw new Error(`Background "${record.identity.key}" has neither English nor Chinese text.`);
  }

  /** @type {ConversionNotice[]} */
  const warnings = [];
  /** @type {string[]} */
  const degradationReasons = [];
  const degraded = false;

  const englishName = record.identity.englishName;
  const chineseName = record.identity.chineseName;
  const displayName = stripTags(
    formatDisplayName({ englishName, chineseName, nameMode: options.nameMode ?? "zh" })
      || enText?.name || zhText?.name || "",
  ).trim();
  const desc = renderEntityHtmlDescription(enText, zhText, options.descriptionLanguage ?? "zh");
  const equipLang = desc.usedLanguage === "en" ? "en" : "zh";
  const equipProse = renderStartingEquipmentProse(stats.startingEquipment, equipLang);
  const fullDescHtml = equipProse && !desc.html.includes("起始装备") && !/Starting Equipment/i.test(desc.html)
    ? `${desc.html}${desc.html ? "\n" : ""}${equipProse}`
    : desc.html;

  const resolvedBgAuto = resolveEffectiveAutomation({
    prop: "background",
    source: record.identity.source,
    englishName,
    chineseName,
    library: record.identity.library,
    recordSideData: record.sideData,
    recordRecipe: record.recipe,
    extraRecipes: options.extraRecipes,
    context: { isSpell: false },
  });
  warnings.push(...resolvedBgAuto.warnings);
  const effectiveSideData = resolvedBgAuto.sideData;

  const enrichedBgImg = resolveBackgroundDefaultIcon({
    englishName,
    chineseName,
  });
  const img = resolveEntityIconWithPrecedence({
    sideDataImg: effectiveSideData?.img,
    defaultImg: options.defaultImg,
    enrichedDefaultImg: enrichedBgImg,
    fallbackImg: DEFAULT_BACKGROUND_IMG,
    warnings,
    contextPrefix: `background "${displayName}"`,
  });

  const identifier = resolveSafeAsciiIdentifier(englishName, "background", record.identity.key);
  const sourceMeta = convertSourceMeta(record.identity, uni);

  /** @type {Record<string, unknown>[]} */
  const generatedAdvancements = [];

  const skillTrait = extractTraitProficiencyParts(stats.skillProficiencies, "skills");
  if (skillTrait.grants.length > 0 || skillTrait.choices.length > 0) {
    generatedAdvancements.push({
      _id: deterministicFoundryId(`${record.identity.key}|adv|skills`),
      type: "Trait",
      level: 0,
      title: desc.usedLanguage === "en" ? "Skill Proficiencies" : "技能熟练项",
      hint: "",
      configuration: {
        mode: "default",
        allowReplacements: false,
        grants: skillTrait.grants,
        choices: skillTrait.choices,
      },
      value: { chosen: [] },
    });
  }

  const toolTrait = extractTraitProficiencyParts(stats.toolProficiencies, "tool");
  if (toolTrait.grants.length > 0 || toolTrait.choices.length > 0) {
    generatedAdvancements.push({
      _id: deterministicFoundryId(`${record.identity.key}|adv|tools`),
      type: "Trait",
      level: 0,
      title: desc.usedLanguage === "en" ? "Tool Proficiencies" : "工具熟练项",
      hint: "",
      configuration: {
        mode: "default",
        allowReplacements: false,
        grants: toolTrait.grants,
        choices: toolTrait.choices,
      },
      value: { chosen: [] },
    });
  }

  const langTrait = extractTraitProficiencyParts(stats.languageProficiencies, "languages");
  if (langTrait.grants.length > 0 || langTrait.choices.length > 0) {
    generatedAdvancements.push({
      _id: deterministicFoundryId(`${record.identity.key}|adv|languages`),
      type: "Trait",
      level: 0,
      title: desc.usedLanguage === "en" ? "Languages" : "语言",
      hint: "",
      configuration: {
        mode: "default",
        allowReplacements: false,
        grants: langTrait.grants,
        choices: langTrait.choices,
      },
      value: { chosen: [] },
    });
  }

  const asiAdv = buildOriginAsiAdvancement(stats.ability, record.identity.key, desc.usedLanguage === "en" ? "Ability Scores" : "属性值");
  if (asiAdv) generatedAdvancements.push(asiAdv);

  // 2024 Origin Feat ItemGrant via resolveFeatureUuid
  if (typeof options.resolveFeatureUuid === "function" && Array.isArray(stats.feats)) {
    const featRefs = extractFeatGrantRefs(stats.feats, record.identity.rulesEdition);
    /** @type {string[]} */
    const featUuids = [];
    for (const fRef of featRefs) {
      const resolved = options.resolveFeatureUuid({
        prop: "feat",
        name: fRef.name,
        source: fRef.source,
        rulesEdition: fRef.rulesEdition,
      }) ?? (fRef.baseName !== fRef.name
        ? options.resolveFeatureUuid({
            prop: "feat",
            name: fRef.baseName,
            source: fRef.source,
            rulesEdition: fRef.rulesEdition,
          })
        : null);
      if (isValidRealFoundryItemUuid(resolved) && !featUuids.includes(resolved.trim())) {
        featUuids.push(resolved.trim());
      }
    }
    if (featUuids.length > 0) {
      generatedAdvancements.push({
        _id: deterministicFoundryId(`${record.identity.key}|adv|origin-feat`),
        type: "ItemGrant",
        level: 0,
        title: desc.usedLanguage === "en" ? "Origin Feat" : "起源专长",
        hint: "",
        configuration: {
          items: featUuids.map(uuid => ({ uuid, optional: false })),
          optional: false,
          spell: null,
        },
        value: {},
      });
    }
  }

  generatedAdvancements.push(
    ...buildAdditionalSpellGrants(stats.additionalSpells, {
      language: desc.usedLanguage,
      canonicalKey: record.identity.key,
      defaultSource: record.identity.source,
      rulesEdition: record.identity.rulesEdition,
      spellcastingAbility: "",
      resolveSpellUuid: options.resolveSpellUuid,
    }),
  );

  /** @type {Record<string, unknown>} */
  const system = {
    identifier,
    description: { value: fullDescHtml, chat: "" },
    source: sourceMeta,
    startingEquipment: [],
    wealth: "",
    advancement: generatedAdvancements,
  };

  const merged = mergeSideData({
    system,
    generatedActivities: {},
    generatedEffects: [],
    generatedAdvancements,
    sideData: effectiveSideData,
    canonicalKey: record.identity.key,
    level: 0,
    activation: { type: "", value: null, condition: "" },
    warnings,
    fallbackImg: img,
    defaultSpellSlot: false,
    rulesEdition: record.identity.rulesEdition,
    isSpell: false,
    resolveSpellUuid: options.resolveSpellUuid,
    locale: resolveAutomationLocale(desc.usedLanguage),
    parentEnglishName: englishName,
    parentDisplayName: displayName,
  });

  system.advancement = merged.advancement;

  const usedRecipeAutomation = Boolean(resolvedBgAuto.usedRecipe);
  /** @type {SpellAutomationSource} */
  const automationSource = usedRecipeAutomation
    ? "recipe"
    : (merged.usedSideDataAutomation
      ? "side-data"
      : (enText ? "english-structured" : "chinese-structured"));

  /** @type {Dnd5eGenericItemDocumentData} */
  const document = {
    name: displayName,
    type: "background",
    img,
    system,
    effects: merged.effects,
    flags: {
      neptunium: {
        schemaVersion: 1,
        snapshotId,
        key: record.identity.key,
        prop: "background",
        source: record.identity.source,
        rulesEdition: record.identity.rulesEdition,
        library: record.identity.library,
        pairingStatus: record.pairingStatus,
        englishName,
        chineseName,
        conversionHash: "",
        textLanguage: desc.usedLanguage,
        missingSourceFields: desc.missingText,
        automationSource,
        ...(usedRecipeAutomation && resolvedBgAuto.recipeId ? { recipeId: resolvedBgAuto.recipeId } : {}),
        ...(usedRecipeAutomation && resolvedBgAuto.recipeOrigin ? { recipeOrigin: resolvedBgAuto.recipeOrigin } : {}),
        degraded,
        degradationReasons,
        srdSourceUuid: null,
      },
    },
  };

  if (effectiveSideData?.flags && typeof effectiveSideData.flags === "object" && !Array.isArray(effectiveSideData.flags)) {
    for (const [ns, val] of Object.entries(effectiveSideData.flags)) {
      if (ns === "neptunium" || !val || typeof val !== "object") continue;
      document.flags[ns] = structuredClone(val);
    }
  }

  document.flags.neptunium.conversionHash = computeConversionHash({
    name: document.name,
    type: document.type,
    img: document.img,
    system: document.system,
    effects: document.effects,
  });

  return { document, warnings, degraded, ...converterComposeHints(resolvedBgAuto, img, options.defaultImg) };
}
