// @ts-check

import { converterComposeHints } from "./compose-base.mjs";
import { mapSemanticsToActivities } from "./dnd5e/activity-mapper.mjs";
import { resolveAutomationLocale } from "./dnd5e/automation-labels.mjs";
import {
  resolveClassDefaultIcon,
  resolveEntityIconWithPrecedence,
  resolveFeatureDefaultIcon,
  resolveSubclassDefaultIcon,
} from "./core-icon-resolver.mjs";
import { resolveEffectiveAutomation } from "./recipes/index.mjs";
import {
  applyAttackOtherActivityPolicy,
} from "./dnd5e/dnd5e-rules.mjs";
import {
  ABILITY_CODE_MAP,
  ABILITY_KEYS,
  DEFAULT_CLASS_IMG,
  DEFAULT_FEAT_IMG,
  DEFAULT_SUBCLASS_IMG,
  buildAsciiIdentifier,
  computeConversionHash,
  convertSourceMeta,
  deterministicFoundryId,
  formatDisplayName,
} from "./conversion-utils.mjs";
import { fnv1a32, normalizeKeyPart } from "./identity.mjs";
import {
  ZH_CLASS_SLUG_MAP,
  buildAdditionalSpellGrants,
  convertBackgroundRecord,
  convertRaceRecord,
  extractAdditionalSpellRefs,
  extractTraitProficiencyParts,
  isValidRealFoundryItemUuid,
  mapSkillToTraitKey,
  mapToolToTraitKey,
  renderEntityHtmlDescription,
  resolveSafeAsciiIdentifier,
} from "./origin-converter.mjs";
import { formatPrerequisiteText } from "./prerequisite-renderer.mjs";
import { detectSaveDamageMode, extractPlayerFeatureSemantics } from "./semantics/index.mjs";
import { mergeSideData } from "./side-data.mjs";
import { stripTags } from "./text-renderer.mjs";

/** @typedef {import('../../../types/fiveetools.d.ts').RulesEdition} RulesEdition */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').ConversionNotice} ConversionNotice */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eActivity} Dnd5eActivity */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eGenericItemDocumentData} Dnd5eGenericItemDocumentData */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').GenericItemConversionOptions} GenericItemConversionOptions */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').GenericItemConversionResult} GenericItemConversionResult */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellAutomationSource} SpellAutomationSource */
/** @typedef {import('../../../types/snapshot.d.ts').GenericEntityShardRecord} GenericEntityShardRecord */

const CASTER_PROGRESSION_MAP = Object.freeze({
  full: "full",
  "1/2": "half",
  "1/3": "third",
  pact: "pact",
  artificer: "artificer",
});

/** Map 5etools `optionalfeature` / `optionalfeatureProgression` codes to `dnd5e` `5.3.3` class feature subtypes. */
const OPTIONAL_FEATURE_SUBTYPE_MAP = Object.freeze({
  EI: "eldritchInvocation",
  MM: "metamagic",
  "MV:B": "maneuver",
  MV: "maneuver",
  "MV:C2-UA": "maneuver",
  AI: "artificerInfusion",
  AS: "arcaneShot",
  "AS:V1-UA": "arcaneShot",
  "AS:V2-UA": "arcaneShot",
  ED: "elementalDiscipline",
  RN: "rune",
  PB: "pact",
  FS: "fightingStyle",
  "FS:F": "fightingStyle",
  "FS:P": "fightingStyle",
  "FS:R": "fightingStyle",
  "FS:B": "fightingStyle",
  SHP: "huntersPrey",
});

/** Map specific 5etools weapon names in `startingProficiencies.weapons` to `dnd5e` `5.3.3` Trait keys. */
const SPECIFIC_WEAPON_TRAIT_MAP = Object.freeze({
  club: "weapon:sim:club",
  dagger: "weapon:sim:dagger",
  dart: "weapon:sim:dart",
  greatclub: "weapon:sim:greatclub",
  handaxe: "weapon:sim:handaxe",
  javelin: "weapon:sim:javelin",
  "light crossbow": "weapon:sim:lightcrossbow",
  "light hammer": "weapon:sim:lighthammer",
  mace: "weapon:sim:mace",
  quarterstaff: "weapon:sim:quarterstaff",
  shortbow: "weapon:sim:shortbow",
  sickle: "weapon:sim:sickle",
  sling: "weapon:sim:sling",
  spear: "weapon:sim:spear",
  battleaxe: "weapon:mar:battleaxe",
  blowgun: "weapon:mar:blowgun",
  flail: "weapon:mar:flail",
  glaive: "weapon:mar:glaive",
  greataxe: "weapon:mar:greataxe",
  greatsword: "weapon:mar:greatsword",
  halberd: "weapon:mar:halberd",
  "hand crossbow": "weapon:mar:handcrossbow",
  "heavy crossbow": "weapon:mar:heavycrossbow",
  lance: "weapon:mar:lance",
  longbow: "weapon:mar:longbow",
  longsword: "weapon:mar:longsword",
  maul: "weapon:mar:maul",
  morningstar: "weapon:mar:morningstar",
  musket: "weapon:mar:musket",
  pike: "weapon:mar:pike",
  pistol: "weapon:mar:pistol",
  rapier: "weapon:mar:rapier",
  scimitar: "weapon:mar:scimitar",
  shortsword: "weapon:mar:shortsword",
  trident: "weapon:mar:trident",
  "war pick": "weapon:mar:warpick",
  warhammer: "weapon:mar:warhammer",
  whip: "weapon:mar:whip",
});

/** Canonicalize 5etools class table scale column identifiers to match `dnd5e` `5.3.3` `@scale.<owner>.<id>`. */
const SCALE_COLUMN_IDENTIFIER_MAP = Object.freeze({
  "infused-items": "infused",
  "weapon-mastery": "mastery",
  "bardic-die": "inspiration",
  "focus-points": "focus",
});

/**
 * Map a 5etools `optionalfeature` type code (e.g. `"EI"`, `"MM"`, `"MV:B"`, `"FS:F"`) to a `dnd5e` `5.3.3` subtype.
 * @param {string} rawCode
 * @returns {string}
 */
export function mapOptionalFeatureSubtype(rawCode) {
  const upper = rawCode.trim().toUpperCase();
  if (!upper) return "";
  const exact = OPTIONAL_FEATURE_SUBTYPE_MAP[/** @type {keyof typeof OPTIONAL_FEATURE_SUBTYPE_MAP} */ (upper)];
  if (exact) return exact;
  const prefix = upper.split(":")[0] ?? "";
  return OPTIONAL_FEATURE_SUBTYPE_MAP[/** @type {keyof typeof OPTIONAL_FEATURE_SUBTYPE_MAP} */ (prefix)] ?? buildAsciiIdentifier(rawCode);
}

/** @param {unknown} category */
export function mapFeatSubtype(category) {
  switch (category) {
    case "O": return "origin";
    case "G": return "general";
    case "FS": return "fightingStyle";
    case "EB": return "epicBoon";
    default: return "";
  }
}

/**
 * Map a single 5etools `startingProficiencies.weapons` string (including `{@item dagger|phb|daggers}`) to a `dnd5e` Trait key.
 * @param {string} rawWeapon
 * @returns {string | null}
 */
function mapWeaponProficiencyToken(rawWeapon) {
  const trimmed = rawWeapon.trim();
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();
  if (lower === "simple" || lower.includes("simple weapon") || lower.includes("简易")) return "weapon:sim";
  if (lower === "martial" || lower.includes("martial weapon") || lower.includes("军用")) return "weapon:mar";
  const itemTag = /\{@item\s+([^|}]+)/i.exec(trimmed);
  const candidate = (itemTag ? itemTag[1] : stripTags(trimmed)).trim().toLowerCase().replace(/s$/, "");
  const exact = SPECIFIC_WEAPON_TRAIT_MAP[/** @type {keyof typeof SPECIFIC_WEAPON_TRAIT_MAP} */ (candidate)]
    ?? SPECIFIC_WEAPON_TRAIT_MAP[/** @type {keyof typeof SPECIFIC_WEAPON_TRAIT_MAP} */ ((itemTag ? itemTag[1] : stripTags(trimmed)).trim().toLowerCase())];
  return exact ?? null;
}

/**
 * Build compliant `dnd5e` `5.3.3` `ItemChoice` advancements from 5etools `optionalfeatureProgression` blocks
 * (converting cumulative counts into per-level deltas).
 * @param {unknown} rawProgressions
 * @param {string} canonicalKey
 * @returns {Record<string, unknown>[]}
 */
function buildOptionalFeatureChoiceAdvancements(rawProgressions, canonicalKey) {
  if (!Array.isArray(rawProgressions) || rawProgressions.length === 0) return [];
  /** @type {Record<string, unknown>[]} */
  const out = [];

  for (let idx = 0; idx < rawProgressions.length; idx += 1) {
    const raw = rawProgressions[idx];
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    const obj = /** @type {Record<string, unknown>} */ (raw);
    const title = typeof obj.name === "string" && obj.name.trim() ? stripTags(obj.name.trim()) : `Feature Choice ${idx + 1}`;
    const featTypes = Array.isArray(obj.featureType) ? obj.featureType.filter(v => typeof v === "string") : [];
    const subtype = featTypes.length > 0 ? mapOptionalFeatureSubtype(String(featTypes[0])) : "";

    /** @type {Array<[number, number]>} */
    const cumulativeEntries = [];
    const prog = obj.progression;
    if (Array.isArray(prog)) {
      for (let i = 0; i < Math.min(20, prog.length); i += 1) {
        const val = prog[i];
        if (typeof val === "number" && Number.isFinite(val) && val > 0) {
          cumulativeEntries.push([i + 1, Math.floor(val)]);
        }
      }
    } else if (prog && typeof prog === "object") {
      for (const [lvKey, rawVal] of Object.entries(prog)) {
        const lv = Number.parseInt(lvKey, 10);
        if (!Number.isFinite(lv) || lv < 1 || lv > 20) continue;
        if (typeof rawVal === "number" && Number.isFinite(rawVal) && rawVal > 0) {
          cumulativeEntries.push([lv, Math.floor(rawVal)]);
        }
      }
      cumulativeEntries.sort((a, b) => a[0] - b[0]);
    }

    /** @type {Record<string, { count: number, replacement: boolean }>} */
    const choices = {};
    let prevTotal = 0;
    for (const [lv, total] of cumulativeEntries) {
      const delta = total - prevTotal;
      if (delta > 0) {
        choices[String(lv)] = { count: delta, replacement: false };
        prevTotal = total;
      }
    }
    if (Object.keys(choices).length === 0) continue;

    out.push({
      _id: deterministicFoundryId(`${canonicalKey}|adv|choice|${subtype || idx}|${title.toLowerCase()}`),
      type: "ItemChoice",
      level: 0,
      title,
      hint: "",
      configuration: {
        allowDrops: true,
        choices,
        pool: [],
        spell: null,
        type: "feat",
        restriction: {
          type: "class",
          subtype,
          level: "",
          list: [],
        },
      },
      value: { added: {}, replaced: {} },
    });
  }
  return out;
}

/**
 * Derive a deterministic ASCII class identifier shared identically by a `class` document
 * (`system.identifier`) and its `subclass` / `classFeature` / `subclassFeature` (`system.classIdentifier`),
 * including pure-Chinese (`zh-only`) custom classes not in `ZH_CLASS_SLUG_MAP`.
 * @param {string | null | undefined} englishName
 * @param {string | null | undefined} chineseName
 * @param {string} fallbackKey
 * @returns {string}
 */
export function resolveCanonicalClassIdentifier(englishName, chineseName, fallbackKey) {
  const fromEn = buildAsciiIdentifier(englishName);
  if (fromEn) return fromEn;
  const trimmedZh = typeof chineseName === "string" ? chineseName.trim() : "";
  if (trimmedZh) {
    const mappedZh = ZH_CLASS_SLUG_MAP[/** @type {keyof typeof ZH_CLASS_SLUG_MAP} */ (trimmedZh)];
    if (mappedZh) return mappedZh;
    const fromZhAscii = buildAsciiIdentifier(trimmedZh);
    if (fromZhAscii) return fromZhAscii;
    const normZh = normalizeKeyPart(trimmedZh);
    if (normZh) return `class-${fnv1a32(normZh).toString(16).padStart(8, "0")}`;
  }
  const normEn = normalizeKeyPart(englishName);
  if (normEn) return `class-${fnv1a32(normEn).toString(16).padStart(8, "0")}`;
  return `class-${fnv1a32(fallbackKey).toString(16).padStart(8, "0")}`;
}

/**
 * Resolve parent `classIdentifier` on a subclass or class/subclass feature into a clean ASCII identifier.
 * Guaranteed to match `resolveCanonicalClassIdentifier` on the parent `class` record, including `zh-only` classes.
 * @param {unknown} rawClassName
 * @param {string | null | undefined} qualifier
 * @param {string} fallbackKey
 * @returns {string}
 */
export function resolveParentClassIdentifier(rawClassName, qualifier, fallbackKey) {
  const clsFromQual = typeof qualifier === "string" && qualifier.trim()
    ? (qualifier.split(/[/:@]/)[0]?.trim() ?? "")
    : "";
  const clsFromRaw = typeof rawClassName === "string" ? rawClassName.trim() : "";
  if (clsFromQual) {
    const mappedQual = ZH_CLASS_SLUG_MAP[/** @type {keyof typeof ZH_CLASS_SLUG_MAP} */ (clsFromQual)];
    if (mappedQual) return mappedQual;
    const fromQual = buildAsciiIdentifier(clsFromQual);
    if (fromQual) return fromQual;
  }
  if (clsFromRaw) {
    const mappedZh = ZH_CLASS_SLUG_MAP[/** @type {keyof typeof ZH_CLASS_SLUG_MAP} */ (clsFromRaw)];
    if (mappedZh) return mappedZh;
    const fromRaw = buildAsciiIdentifier(clsFromRaw);
    if (fromRaw) return fromRaw;
  }
  const canonicalSeed = normalizeKeyPart(clsFromQual || clsFromRaw);
  if (canonicalSeed) {
    return `class-${fnv1a32(canonicalSeed).toString(16).padStart(8, "0")}`;
  }
  return `class-${fnv1a32(fallbackKey).toString(16).padStart(8, "0")}`;
}

/**
 * Parse a 5etools `classFeatures` array entry (`string` or `{ classFeature, gainSubclassFeature }`).
 * Format: `"Name|ClassName|ClassSource|Level"`
 * @param {unknown} entry
 * @param {string} defaultSource
 * @returns {{
 *   name: string,
 *   className: string,
 *   classSource: string,
 *   level: number,
 *   gainSubclassFeature: boolean,
 * } | null}
 */
function parseClassFeatureRef(entry, defaultSource) {
  const isObj = Boolean(entry && typeof entry === "object" && !Array.isArray(entry));
  const rawStr = typeof entry === "string"
    ? entry
    : (isObj && typeof (/** @type {Record<string, unknown>} */ (entry)).classFeature === "string"
      ? String((/** @type {Record<string, unknown>} */ (entry)).classFeature)
      : "");
  if (!rawStr) return null;
  const parts = rawStr.split("|");
  const name = (parts[0] ?? "").trim();
  const className = (parts[1] ?? "").trim();
  const classSource = (parts[2] || defaultSource).trim();
  const level = Number.parseInt((parts[3] ?? "1").trim(), 10);
  if (!name || !Number.isFinite(level) || level < 1 || level > 20) return null;
  const gainSubclassFeature = isObj
    ? Boolean((/** @type {Record<string, unknown>} */ (entry)).gainSubclassFeature)
    : false;
  return { name, className, classSource, level, gainSubclassFeature };
}

/**
 * Parse a 5etools `subclassFeatures` array entry.
 * Format: `"Name|ClassName|ClassSource|SubclassShortName|SubclassSource|Level"`
 * @param {unknown} entry
 * @param {string} defaultSource
 * @returns {{
 *   name: string,
 *   className: string,
 *   classSource: string,
 *   subclassShortName: string,
 *   subclassSource: string,
 *   level: number,
 * } | null}
 */
function parseSubclassFeatureRef(entry, defaultSource) {
  const rawStr = typeof entry === "string"
    ? entry
    : (entry && typeof entry === "object" && typeof (/** @type {Record<string, unknown>} */ (entry)).subclassFeature === "string"
      ? String((/** @type {Record<string, unknown>} */ (entry)).subclassFeature)
      : "");
  if (!rawStr) return null;
  const parts = rawStr.split("|");
  const name = (parts[0] ?? "").trim();
  const className = (parts[1] ?? "").trim();
  const classSource = (parts[2] || defaultSource).trim();
  const subclassShortName = (parts[3] ?? "").trim();
  const subclassSource = (parts[4] || defaultSource).trim();
  const level = Number.parseInt((parts[5] ?? "3").trim(), 10);
  if (!name || !Number.isFinite(level) || level < 1 || level > 20) return null;
  return { name, className, classSource, subclassShortName, subclassSource, level };
}

/**
 * Detect whether a class feature ref represents a standard Ability Score Improvement or 2024 Epic Boon slot.
 * @param {string} featureName
 * @returns {boolean}
 */
function isAsiPlaceholderName(featureName) {
  return /^(?:ability score improvement|属性值提升|epic boon|传奇恩惠)$/i.test(featureName.trim());
}

/**
 * Detect whether a class feature ref is specifically a 2024 Epic Boon slot.
 * @param {string} featureName
 * @returns {boolean}
 */
function isEpicBoonPlaceholderName(featureName) {
  return /^(?:epic boon|传奇恩惠)$/i.test(featureName.trim());
}

/**
 * Extract pure feature & spell dependency references declared by a `class` or `subclass` record
 * so runtime importers can pre-resolve SRD UUIDs or idempotently materialize World Items before conversion.
 * @param {"class" | "subclass"} prop
 * @param {GenericEntityShardRecord} record
 * @returns {{
 *   features: Array<{
 *     prop: "classFeature" | "subclassFeature",
 *     name: string,
 *     source: string,
 *     className: string,
 *     classSource: string,
 *     subclassShortName?: string,
 *     subclassSource?: string,
 *     level: number,
 *     rulesEdition: RulesEdition,
 *   }>,
 *   spells: Array<{ name: string, source: string, rulesEdition: RulesEdition }>,
 * }}
 */
export function extractClassDependencyRefs(prop, record) {
  const structural = record?.english ?? record?.chinese;
  /** @type {Array<{ prop: "classFeature" | "subclassFeature", name: string, source: string, className: string, classSource: string, subclassShortName?: string, subclassSource?: string, level: number, rulesEdition: RulesEdition }>} */
  const features = [];
  if (!structural || typeof structural !== "object") {
    return { features, spells: [] };
  }
  const rulesEdition = record.identity.rulesEdition;
  const defaultSource = record.identity.source;
  const fallbackClass = record.identity.englishName || String(structural.className ?? structural.name ?? "");

  if (prop === "class" && Array.isArray(structural.classFeatures)) {
    for (const rawCf of structural.classFeatures) {
      const parsed = parseClassFeatureRef(rawCf, defaultSource);
      if (!parsed || parsed.gainSubclassFeature || isAsiPlaceholderName(parsed.name)) continue;
      features.push({
        prop: "classFeature",
        name: parsed.name,
        source: parsed.classSource,
        className: parsed.className || fallbackClass,
        classSource: parsed.classSource,
        level: parsed.level,
        rulesEdition,
      });
    }
  } else if (prop === "subclass" && Array.isArray(structural.subclassFeatures)) {
    const classIdentifier = resolveParentClassIdentifier(
      structural.className,
      record.identity.qualifier,
      record.identity.key,
    );
    for (const rawScf of structural.subclassFeatures) {
      const parsed = parseSubclassFeatureRef(rawScf, defaultSource);
      if (!parsed) continue;
      features.push({
        prop: "subclassFeature",
        name: parsed.name,
        source: parsed.subclassSource,
        className: parsed.className || classIdentifier,
        classSource: parsed.classSource,
        subclassShortName: parsed.subclassShortName || String(structural.shortName ?? ""),
        subclassSource: parsed.subclassSource,
        level: parsed.level,
        rulesEdition,
      });
    }
  }

  const spells = extractAdditionalSpellRefs(structural.additionalSpells, rulesEdition).map(s => ({
    name: s.name,
    source: s.source,
    rulesEdition: s.rulesEdition,
  }));

  return { features, spells };
}

/**
 * Extract limited-use configuration (`uses` + `itemUses` consumption) from prose on a class/subclass/feat feature (Rule 8).
 * @param {Record<string, unknown>} raw
 * @returns {{ usesMax: string, recoveryPeriod: string } | null}
 */
function inferFeatureProseUses(raw) {
  const flatText = JSON.stringify(raw.entries ?? []);
  if (/number of times equal to your proficiency bonus|等同于你熟练加值的次数|熟练加值次/i.test(flatText)) {
    const isShort = /short or long rest|短休或长休/i.test(flatText);
    return { usesMax: "@prof", recoveryPeriod: isShort ? "sr" : "lr" };
  }
  if (/once you use this (?:feature|trait|benefit)|can't do so again until you finish a (short or )?long rest|一旦你使用(?:了)?此(?:特性|能力)/i.test(flatText)) {
    const isShort = /short or long rest|短休或长休/i.test(flatText);
    return { usesMax: "1", recoveryPeriod: isShort ? "sr" : "lr" };
  }
  return null;
}

/**
 * Extract `ScaleValue` advancements from 5etools `classTableGroups` (`Rages`, `Rage Damage`, `Martial Arts`, `Sneak Attack`, etc.).
 * Skips spell slot progression tables (`rowsSpellProgression`).
 * @param {unknown} rawTableGroups
 * @param {string} canonicalKey
 * @returns {Record<string, unknown>[]}
 */
function extractClassTableScaleValues(rawTableGroups, canonicalKey) {
  if (!Array.isArray(rawTableGroups)) return [];
  /** @type {Record<string, unknown>[]} */
  const advancements = [];
  const skipIdents = new Set([
    "cantrips",
    "cantrips-known",
    "spells-known",
    "prepared-spells",
    "spell-slots",
    "slot-level",
    "invocations",
    "invocations-known",
    "infusions-known",
  ]);
  /** @type {Set<string>} */
  const seenIdentifiers = new Set();

  for (const grp of rawTableGroups) {
    if (!grp || typeof grp !== "object" || Array.isArray(grp)) continue;
    const gObj = /** @type {Record<string, unknown>} */ (grp);
    if (Array.isArray(gObj.rowsSpellProgression) || !Array.isArray(gObj.colLabels) || !Array.isArray(gObj.rows)) {
      continue;
    }
    const labels = gObj.colLabels;
    const rows = gObj.rows;

    for (let colIdx = 0; colIdx < labels.length; colIdx += 1) {
      const cleanTitle = stripTags(String(labels[colIdx] ?? "")).trim();
      const rawIdent = buildAsciiIdentifier(cleanTitle);
      if (!rawIdent || skipIdents.has(rawIdent)) continue;
      const ident = SCALE_COLUMN_IDENTIFIER_MAP[/** @type {keyof typeof SCALE_COLUMN_IDENTIFIER_MAP} */ (rawIdent)] ?? rawIdent;
      if (!ident || seenIdentifiers.has(ident)) continue;

      /** @type {"dice" | "distance" | "number" | null} */
      let scaleKind = null;
      /** @type {Record<string, Record<string, unknown>>} */
      const scaleMap = {};
      let prevSignature = "";

      for (let rowIdx = 0; rowIdx < Math.min(20, rows.length); rowIdx += 1) {
        const row = rows[rowIdx];
        if (!Array.isArray(row) || colIdx >= row.length) continue;
        const cell = row[colIdx];
        const lvStr = String(rowIdx + 1);

        /** @type {Record<string, unknown> | null} */
        let parsedEntry = null;
        /** @type {"dice" | "distance" | "number" | null} */
        let cellKind = null;

        if (typeof cell === "number" && Number.isFinite(cell)) {
          if (cell > 0) {
            cellKind = "number";
            parsedEntry = { value: cell };
          }
        } else if (typeof cell === "string") {
          const s = stripTags(cell).trim();
          const diceM = /^(\d+)d(\d+)$/i.exec(s);
          const distM = /^\+?(\d+)\s*ft\.?$/i.exec(s);
          const numM = /^\+?(\d+)$/.exec(s);
          if (diceM) {
            cellKind = "dice";
            parsedEntry = { number: Number(diceM[1]), faces: Number(diceM[2]), modifiers: [] };
          } else if (distM) {
            cellKind = "distance";
            parsedEntry = { value: Number(distM[1]) };
          } else if (numM && Number(numM[1]) > 0) {
            cellKind = "number";
            parsedEntry = { value: Number(numM[1]) };
          } else if (/^unlimited$/i.test(s)) {
            cellKind = "number";
            parsedEntry = { value: 999 };
          }
        } else if (cell && typeof cell === "object" && !Array.isArray(cell)) {
          const cObj = /** @type {Record<string, unknown>} */ (cell);
          if (cObj.type === "dice" && Array.isArray(cObj.toRoll) && cObj.toRoll[0]) {
            const r0 = /** @type {Record<string, unknown>} */ (cObj.toRoll[0]);
            if (typeof r0.number === "number" && typeof r0.faces === "number") {
              cellKind = "dice";
              parsedEntry = { number: r0.number, faces: r0.faces, modifiers: [] };
            }
          } else if (cObj.type === "bonusSpeed" && typeof cObj.value === "number" && cObj.value > 0) {
            cellKind = "distance";
            parsedEntry = { value: cObj.value };
          } else if (cObj.type === "bonus" && typeof cObj.value === "number") {
            cellKind = "number";
            parsedEntry = { value: cObj.value };
          }
        }

        if (!parsedEntry || !cellKind) continue;
        if (!scaleKind) scaleKind = cellKind;
        if (scaleKind !== cellKind) continue;
        const sig = JSON.stringify(parsedEntry);
        if (sig !== prevSignature) {
          scaleMap[lvStr] = parsedEntry;
          prevSignature = sig;
        }
      }

      if (scaleKind && Object.keys(scaleMap).length > 0) {
        seenIdentifiers.add(ident);
        advancements.push({
          _id: deterministicFoundryId(`${canonicalKey}|adv|scale|${ident}`),
          type: "ScaleValue",
          title: cleanTitle || ident,
          configuration: {
            identifier: ident,
            type: scaleKind,
            ...(scaleKind === "distance" ? { distance: { units: "ft" } } : {}),
            scale: scaleMap,
          },
          value: {},
        });
      }
    }
  }

  return advancements;
}

/**
 * Convert a paired `GenericEntityShardRecord` (`prop === "class"`) into a compliant Foundry V13 / `dnd5e` `5.3.3` Class Item document.
 * @param {GenericEntityShardRecord} record
 * @param {GenericItemConversionOptions} options
 * @returns {GenericItemConversionResult}
 */
export function convertClassRecord(record, options) {
  if (!record || typeof record !== "object" || !record.identity) {
    throw new Error("convertClassRecord requires a valid GenericEntityShardRecord with identity.");
  }
  const snapshotId = typeof options?.snapshotId === "string" ? options.snapshotId.trim() : "";
  if (!snapshotId) {
    throw new Error("convertClassRecord requires a non-empty options.snapshotId.");
  }

  const structural = record.english ?? record.chinese;
  if (!structural || typeof structural !== "object") {
    throw new Error(`Class "${record.identity.key}" has neither English nor Chinese data.`);
  }

  /** @type {ConversionNotice[]} */
  const warnings = [];
  /** @type {string[]} */
  const degradationReasons = [];
  const degraded = false;

  const englishName = record.identity.englishName;
  const chineseName = record.identity.chineseName;
  const nameMode = options.nameMode ?? "zh";
  const descriptionLanguage = options.descriptionLanguage ?? "zh";
  const displayName = formatDisplayName({ englishName, chineseName, nameMode }) || String(structural.name ?? "Class");
  const desc = renderEntityHtmlDescription(record.english, record.chinese, descriptionLanguage);

  const resolvedAuto = resolveEffectiveAutomation({
    prop: "class",
    source: record.identity.source,
    englishName,
    chineseName,
    library: record.identity.library,
    recordSideData: record.sideData,
    recordRecipe: record.recipe,
    englishRaw: record.english,
    chineseRaw: record.chinese,
    extraRecipes: options.extraRecipes,
    context: { isSpell: false },
  });
  warnings.push(...resolvedAuto.warnings);
  const effectiveSideData = resolvedAuto.sideData;

  const identifier = resolveCanonicalClassIdentifier(
    englishName,
    chineseName || (typeof structural.name === "string" ? structural.name : null),
    record.identity.key,
  );
  const enrichedClassImg = resolveClassDefaultIcon({
    identifier,
    englishName,
    chineseName,
  });
  const img = resolveEntityIconWithPrecedence({
    sideDataImg: effectiveSideData?.img,
    defaultImg: options.defaultImg,
    enrichedDefaultImg: enrichedClassImg,
    fallbackImg: DEFAULT_CLASS_IMG,
    warnings,
    contextPrefix: `class "${displayName}"`,
  });
  const sourceMeta = convertSourceMeta(
    record.identity,
    { page: typeof structural.page === "number" ? structural.page : undefined },
  );

  const hdObj = structural.hd && typeof structural.hd === "object" && !Array.isArray(structural.hd)
    ? /** @type {Record<string, unknown>} */ (structural.hd)
    : {};
  const hdFaces = typeof hdObj.faces === "number" && [4, 6, 8, 10, 12, 20].includes(hdObj.faces)
    ? hdObj.faces
    : 8;

  const rawProg = typeof structural.casterProgression === "string" ? structural.casterProgression.trim().toLowerCase() : "";
  /** @type {string} */
  const progression = CASTER_PROGRESSION_MAP[/** @type {keyof typeof CASTER_PROGRESSION_MAP} */ (rawProg)] ?? "none";
  const spellAbility = typeof structural.spellcastingAbility === "string"
    ? (ABILITY_CODE_MAP[structural.spellcastingAbility.trim().toLowerCase()] ?? "")
    : "";

  /** @type {string[]} */
  const primaryAbilities = [];
  if (Array.isArray(structural.primaryAbility)) {
    for (const pa of structural.primaryAbility) {
      if (pa && typeof pa === "object") {
        for (const k of Object.keys(pa)) {
          const mapped = ABILITY_CODE_MAP[k.toLowerCase()];
          if (mapped && !primaryAbilities.includes(mapped)) primaryAbilities.push(mapped);
        }
      }
    }
  }

  // Build 1-20 native Advancements
  /** @type {Record<string, unknown>[]} */
  const generatedAdvancements = [
    {
      _id: deterministicFoundryId(`${record.identity.key}|adv|hp`),
      type: "HitPoints",
      configuration: {},
      value: {},
    },
    ...extractClassTableScaleValues(structural.classTableGroups, record.identity.key),
  ];

  // Saving throw proficiencies at level 1
  if (Array.isArray(structural.proficiency) && structural.proficiency.length > 0) {
    const saveGrants = structural.proficiency
      .map(s => (typeof s === "string" ? ABILITY_CODE_MAP[s.trim().toLowerCase()] : ""))
      .filter(Boolean)
      .map(ab => `saves:${ab}`);
    if (saveGrants.length > 0) {
      generatedAdvancements.push({
        _id: deterministicFoundryId(`${record.identity.key}|adv|saves`),
        type: "Trait",
        level: 1,
        title: "Saving Throw Proficiencies",
        hint: "",
        configuration: {
          mode: "default",
          allowReplacements: false,
          grants: saveGrants,
          choices: [],
        },
        value: { chosen: [] },
      });
    }
  }

  // Starting armor / weapon / tool / skill proficiencies at level 1
  if (structural.startingProficiencies && typeof structural.startingProficiencies === "object") {
    const sp = /** @type {Record<string, unknown>} */ (structural.startingProficiencies);
    /** @type {string[]} */
    const grants = [];
    /** @type {Array<{ count: number, pool: string[] }>} */
    const choices = [];

    if (Array.isArray(sp.armor)) {
      for (const arm of sp.armor) {
        const s = typeof arm === "string"
          ? arm.toLowerCase()
          : (arm && typeof arm === "object" ? String((/** @type {Record<string, unknown>} */ (arm)).proficiency ?? "").toLowerCase() : "");
        if (s.includes("light") || s.includes("轻甲")) grants.push("armor:lgt");
        else if (s.includes("medium") || s.includes("中甲")) grants.push("armor:med");
        else if (s.includes("heavy") || s.includes("重甲")) grants.push("armor:hvy");
        else if (s.includes("shield") || s.includes("盾")) grants.push("armor:shl");
      }
    } else if (Array.isArray(sp.armorProficiencies)) {
      for (const block of sp.armorProficiencies) {
        if (!block || typeof block !== "object") continue;
        const b = /** @type {Record<string, unknown>} */ (block);
        if (b.light === true) grants.push("armor:lgt");
        if (b.medium === true) grants.push("armor:med");
        if (b.heavy === true) grants.push("armor:hvy");
        if (b.shield === true) grants.push("armor:shl");
      }
    }

    if (Array.isArray(sp.weapons)) {
      for (const wpn of sp.weapons) {
        if (typeof wpn !== "string") continue;
        const mapped = mapWeaponProficiencyToken(wpn);
        if (mapped) grants.push(mapped);
      }
    }

    if (Array.isArray(sp.toolProficiencies)) {
      const toolParts = extractTraitProficiencyParts(sp.toolProficiencies, "tool");
      grants.push(...toolParts.grants);
      choices.push(...toolParts.choices);
    } else if (Array.isArray(sp.tools)) {
      for (const rawTool of sp.tools) {
        if (typeof rawTool !== "string") continue;
        const lowerTool = rawTool.toLowerCase();
        const countMatch = /\b(one|two|three|four|\d+)\b/i.exec(lowerTool);
        const wordCounts = /** @type {Record<string, number>} */ ({ one: 1, two: 2, three: 3, four: 4 });
        const parsedCount = countMatch
          ? (wordCounts[countMatch[1].toLowerCase()] ?? (Number.parseInt(countMatch[1], 10) || 1))
          : 1;
        if (/musical instrument/i.test(lowerTool)) {
          choices.push({ count: parsedCount, pool: ["tool:music:*"] });
        } else if (/artisan'?s tools?/i.test(lowerTool)) {
          choices.push({ count: parsedCount, pool: ["tool:art:*"] });
        } else if (/gaming set/i.test(lowerTool)) {
          choices.push({ count: parsedCount, pool: ["tool:game:*"] });
        } else {
          const itemTag = /\{@item\s+([^|}]+)/i.exec(rawTool);
          const mapped = mapToolToTraitKey(itemTag ? itemTag[1] : stripTags(rawTool));
          if (mapped) grants.push(mapped);
        }
      }
    }

    if (Array.isArray(sp.skills)) {
      for (const skBlock of sp.skills) {
        if (!skBlock || typeof skBlock !== "object") continue;
        const skObj = /** @type {Record<string, unknown>} */ (skBlock);
        if (skObj.choose && typeof skObj.choose === "object") {
          const ch = /** @type {Record<string, unknown>} */ (skObj.choose);
          const count = typeof ch.count === "number" && ch.count > 0 ? ch.count : 2;
          const pool = Array.isArray(ch.from)
            ? ch.from.map(mapSkillToTraitKey).filter(/** @returns {s is string} */ s => typeof s === "string")
            : ["skills:*"];
          if (pool.length > 0) choices.push({ count, pool });
        } else if (skObj.any && typeof skObj.any === "number") {
          choices.push({ count: skObj.any, pool: ["skills:*"] });
        }
      }
    }
    if (grants.length > 0 || choices.length > 0) {
      generatedAdvancements.push({
        _id: deterministicFoundryId(`${record.identity.key}|adv|proficiencies`),
        type: "Trait",
        level: 1,
        title: "Class Proficiencies",
        hint: "",
        configuration: {
          mode: "default",
          allowReplacements: false,
          grants: [...new Set(grants)],
          choices,
        },
        value: { chosen: [] },
      });
    }
  }

  // Parse classFeatures for Subclass unlock level, ASI / Epic Boon levels, and per-level ItemGrants
  let subclassLevel = null;
  /** @type {Set<number>} */
  const asiLevels = new Set();
  /** @type {Set<number>} */
  const epicBoonLevels = new Set();
  /** @type {Map<number, string[]>} */
  const grantedUuidsByLevel = new Map();

  if (Array.isArray(structural.classFeatures)) {
    for (const rawCf of structural.classFeatures) {
      const parsed = parseClassFeatureRef(rawCf, record.identity.source);
      if (!parsed) continue;
      if (parsed.gainSubclassFeature && subclassLevel === null) {
        subclassLevel = parsed.level;
      }
      if (isAsiPlaceholderName(parsed.name)) {
        asiLevels.add(parsed.level);
        if (isEpicBoonPlaceholderName(parsed.name)) {
          epicBoonLevels.add(parsed.level);
        }
        continue;
      }
      if (parsed.gainSubclassFeature) {
        continue;
      }
      if (typeof options.resolveFeatureUuid === "function") {
        const uuid = options.resolveFeatureUuid({
          prop: "classFeature",
          name: parsed.name,
          source: parsed.classSource,
          className: parsed.className || englishName || String(structural.name ?? ""),
          classSource: parsed.classSource,
          level: parsed.level,
          rulesEdition: record.identity.rulesEdition,
        });
        if (isValidRealFoundryItemUuid(uuid)) {
          const cleanUuid = uuid.trim();
          const list = grantedUuidsByLevel.get(parsed.level) ?? [];
          if (!list.includes(cleanUuid)) list.push(cleanUuid);
          grantedUuidsByLevel.set(parsed.level, list);
        }
      }
    }
  }

  if (subclassLevel === null) subclassLevel = 3;
  generatedAdvancements.push({
    _id: deterministicFoundryId(`${record.identity.key}|adv|subclass`),
    type: "Subclass",
    level: subclassLevel,
    title: typeof structural.subclassTitle === "string" ? structural.subclassTitle : "Subclass",
    hint: "",
    configuration: {},
    value: {},
  });

  if (asiLevels.size === 0) {
    for (const lv of [4, 8, 12, 16, 19]) {
      asiLevels.add(lv);
      if (record.identity.rulesEdition === "2024" && lv === 19) epicBoonLevels.add(lv);
    }
  }
  for (const lv of [...asiLevels].sort((a, b) => a - b)) {
    /** @type {Record<string, number>} */
    const fixed = {};
    for (const ab of ABILITY_KEYS) fixed[ab] = 0;
    const isEpicBoon = epicBoonLevels.has(lv) || (record.identity.rulesEdition === "2024" && lv >= 19);
    generatedAdvancements.push({
      _id: deterministicFoundryId(`${record.identity.key}|adv|asi|${lv}`),
      type: "AbilityScoreImprovement",
      level: lv,
      title: isEpicBoon ? "Epic Boon" : "Ability Score Improvement",
      hint: "",
      configuration: {
        points: 2,
        cap: 2,
        fixed,
        locked: [],
      },
      value: { type: "asi" },
    });
  }

  for (const [lv, uuids] of [...grantedUuidsByLevel.entries()].sort((a, b) => a[0] - b[0])) {
    generatedAdvancements.push({
      _id: deterministicFoundryId(`${record.identity.key}|adv|grant|${lv}`),
      type: "ItemGrant",
      level: lv,
      title: "Class Features",
      hint: "",
      configuration: {
        items: uuids.map(uuid => ({ uuid, optional: false })),
        optional: false,
        spell: null,
      },
      value: {},
    });
  }

  generatedAdvancements.push(
    ...buildOptionalFeatureChoiceAdvancements(structural.optionalfeatureProgression, record.identity.key),
    ...buildAdditionalSpellGrants(structural.additionalSpells, {
      canonicalKey: record.identity.key,
      defaultSource: record.identity.source,
      rulesEdition: record.identity.rulesEdition,
      spellcastingAbility: spellAbility,
      resolveSpellUuid: options.resolveSpellUuid,
    }),
  );

  /** @type {Record<string, unknown>} */
  const system = {
    identifier,
    description: { value: desc.html, chat: "" },
    source: sourceMeta,
    levels: 1,
    primaryAbility: {
      value: primaryAbilities,
      all: false,
    },
    hd: {
      denomination: `d${hdFaces}`,
      spent: 0,
      additional: "",
    },
    spellcasting: {
      progression,
      ability: spellAbility,
      preparation: {
        formula: progression !== "none" && record.identity.rulesEdition === "2014" && spellAbility
          ? `@abilities.${spellAbility}.mod + @classes.${identifier}.levels`
          : "",
      },
    },
    wealth: "",
    startingEquipment: [],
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
    locale: resolveAutomationLocale(options.nameMode ?? "zh"),
    parentEnglishName: englishName,
    parentDisplayName: displayName,
  });

  system.advancement = merged.advancement;

  const usedRecipeAutomation = Boolean(resolvedAuto.usedRecipe);
  /** @type {SpellAutomationSource} */
  const automationSource = usedRecipeAutomation
    ? "recipe"
    : (merged.usedSideDataAutomation
      ? "side-data"
      : (record.english ? "english-structured" : "chinese-structured"));

  /** @type {Dnd5eGenericItemDocumentData} */
  const document = {
    name: displayName,
    type: "class",
    img,
    system,
    effects: merged.effects,
    flags: {
      neptunium: {
        schemaVersion: 1,
        snapshotId,
        key: record.identity.key,
        prop: "class",
        source: record.identity.source,
        rulesEdition: record.identity.rulesEdition,
        library: record.identity.library,
        pairingStatus: record.pairingStatus,
        englishName,
        chineseName,
        conversionHash: "",
        textLanguage: desc.usedLanguage,
        automationSource,
        ...(usedRecipeAutomation && resolvedAuto.recipeId ? { recipeId: resolvedAuto.recipeId } : {}),
        ...(usedRecipeAutomation && resolvedAuto.recipeOrigin ? { recipeOrigin: resolvedAuto.recipeOrigin } : {}),
        degraded,
        degradationReasons,
        srdSourceUuid: null,
      },
    },
  };

  document.flags.neptunium.conversionHash = computeConversionHash({
    name: document.name,
    type: document.type,
    img: document.img,
    system: document.system,
    effects: document.effects,
  });

  return { document, warnings, degraded, ...converterComposeHints(resolvedAuto, img, options.defaultImg) };
}

/**
 * Convert a paired `GenericEntityShardRecord` (`prop === "subclass"`) into a compliant Foundry V13 / `dnd5e` `5.3.3` Subclass Item document.
 * @param {GenericEntityShardRecord} record
 * @param {GenericItemConversionOptions} options
 * @returns {GenericItemConversionResult}
 */
export function convertSubclassRecord(record, options) {
  if (!record || typeof record !== "object" || !record.identity) {
    throw new Error("convertSubclassRecord requires a valid GenericEntityShardRecord with identity.");
  }
  const snapshotId = typeof options?.snapshotId === "string" ? options.snapshotId.trim() : "";
  if (!snapshotId) {
    throw new Error("convertSubclassRecord requires a non-empty options.snapshotId.");
  }

  const structural = record.english ?? record.chinese;
  if (!structural || typeof structural !== "object") {
    throw new Error(`Subclass "${record.identity.key}" has neither English nor Chinese data.`);
  }

  /** @type {ConversionNotice[]} */
  const warnings = [];
  /** @type {string[]} */
  const degradationReasons = [];
  const degraded = false;

  const englishName = record.identity.englishName;
  const chineseName = record.identity.chineseName;
  const displayName = formatDisplayName({ englishName, chineseName, nameMode: options.nameMode ?? "zh" })
    || String(structural.name ?? "Subclass");
  const desc = renderEntityHtmlDescription(
    record.english,
    record.chinese,
    options.descriptionLanguage ?? "zh",
  );

  const classIdentifier = resolveParentClassIdentifier(
    structural.className,
    record.identity.qualifier,
    record.identity.key,
  );
  const rawShortEn = record.english && typeof record.english.shortName === "string"
    ? record.english.shortName
    : "";
  const identifier = resolveSafeAsciiIdentifier(englishName || rawShortEn, chineseName, "sub", record.identity.key);

  const resolvedAuto = resolveEffectiveAutomation({
    prop: "subclass",
    source: record.identity.source,
    englishName,
    chineseName,
    className: classIdentifier,
    subclassName: englishName,
    library: record.identity.library,
    recordSideData: record.sideData,
    recordRecipe: record.recipe,
    englishRaw: record.english,
    chineseRaw: record.chinese,
    extraRecipes: options.extraRecipes,
    context: { isSpell: false },
  });
  warnings.push(...resolvedAuto.warnings);
  const effectiveSideData = resolvedAuto.sideData;

  const enrichedSubclassImg = resolveSubclassDefaultIcon({
    identifier,
    shortName: rawShortEn || (typeof structural.shortName === "string" ? structural.shortName : null),
    classIdentifier,
    className: typeof structural.className === "string" ? structural.className : null,
    englishName,
    chineseName,
  });
  const img = resolveEntityIconWithPrecedence({
    sideDataImg: effectiveSideData?.img,
    defaultImg: options.defaultImg,
    enrichedDefaultImg: enrichedSubclassImg,
    fallbackImg: DEFAULT_SUBCLASS_IMG,
    warnings,
    contextPrefix: `subclass "${displayName}"`,
  });

  const sourceMeta = convertSourceMeta(
    record.identity,
    { page: typeof structural.page === "number" ? structural.page : undefined },
  );

  const rawProg = typeof structural.casterProgression === "string" ? structural.casterProgression.trim().toLowerCase() : "";
  const progression = CASTER_PROGRESSION_MAP[/** @type {keyof typeof CASTER_PROGRESSION_MAP} */ (rawProg)] ?? "none";
  const spellAbility = typeof structural.spellcastingAbility === "string"
    ? (ABILITY_CODE_MAP[structural.spellcastingAbility.trim().toLowerCase()] ?? "")
    : "";

  /** @type {Record<string, unknown>[]} */
  const generatedAdvancements = [
    ...extractClassTableScaleValues(structural.subclassTableGroups, record.identity.key),
  ];
  /** @type {Map<number, string[]>} */
  const featureUuidsByLevel = new Map();

  if (Array.isArray(structural.subclassFeatures) && typeof options.resolveFeatureUuid === "function") {
    for (const rawScf of structural.subclassFeatures) {
      const parsed = parseSubclassFeatureRef(rawScf, record.identity.source);
      if (!parsed) continue;
      const uuid = options.resolveFeatureUuid({
        prop: "subclassFeature",
        name: parsed.name,
        source: parsed.subclassSource,
        className: parsed.className || classIdentifier,
        classSource: parsed.classSource,
        subclassShortName: parsed.subclassShortName || String(structural.shortName ?? ""),
        subclassSource: parsed.subclassSource,
        level: parsed.level,
        rulesEdition: record.identity.rulesEdition,
      });
      if (isValidRealFoundryItemUuid(uuid)) {
        const cleanUuid = uuid.trim();
        const list = featureUuidsByLevel.get(parsed.level) ?? [];
        if (!list.includes(cleanUuid)) list.push(cleanUuid);
        featureUuidsByLevel.set(parsed.level, list);
      }
    }
  }

  for (const [lv, uuids] of [...featureUuidsByLevel.entries()].sort((a, b) => a[0] - b[0])) {
    generatedAdvancements.push({
      _id: deterministicFoundryId(`${record.identity.key}|adv|sub-grant|${lv}`),
      type: "ItemGrant",
      level: lv,
      title: "Subclass Features",
      hint: "",
      configuration: {
        items: uuids.map(uuid => ({ uuid, optional: false })),
        optional: false,
        spell: null,
      },
      value: {},
    });
  }

  generatedAdvancements.push(
    ...buildOptionalFeatureChoiceAdvancements(structural.optionalfeatureProgression, record.identity.key),
    ...buildAdditionalSpellGrants(structural.additionalSpells, {
      canonicalKey: record.identity.key,
      defaultSource: record.identity.source,
      rulesEdition: record.identity.rulesEdition,
      spellcastingAbility: spellAbility,
      resolveSpellUuid: options.resolveSpellUuid,
    }),
  );

  /** @type {Record<string, unknown>} */
  const system = {
    identifier,
    classIdentifier,
    description: { value: desc.html, chat: "" },
    source: sourceMeta,
    spellcasting: {
      progression,
      ability: spellAbility,
      preparation: { formula: "" },
    },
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
    locale: resolveAutomationLocale(options.nameMode ?? "zh"),
    parentEnglishName: englishName,
    parentDisplayName: displayName,
  });

  system.advancement = merged.advancement;

  const usedRecipeAutomation = Boolean(resolvedAuto.usedRecipe);
  /** @type {SpellAutomationSource} */
  const automationSource = usedRecipeAutomation
    ? "recipe"
    : (merged.usedSideDataAutomation
      ? "side-data"
      : (record.english ? "english-structured" : "chinese-structured"));

  /** @type {Dnd5eGenericItemDocumentData} */
  const document = {
    name: displayName,
    type: "subclass",
    img,
    system,
    effects: merged.effects,
    flags: {
      neptunium: {
        schemaVersion: 1,
        snapshotId,
        key: record.identity.key,
        prop: "subclass",
        source: record.identity.source,
        rulesEdition: record.identity.rulesEdition,
        library: record.identity.library,
        pairingStatus: record.pairingStatus,
        englishName,
        chineseName,
        conversionHash: "",
        textLanguage: desc.usedLanguage,
        automationSource,
        ...(usedRecipeAutomation && resolvedAuto.recipeId ? { recipeId: resolvedAuto.recipeId } : {}),
        ...(usedRecipeAutomation && resolvedAuto.recipeOrigin ? { recipeOrigin: resolvedAuto.recipeOrigin } : {}),
        degraded,
        degradationReasons,
        srdSourceUuid: null,
      },
    },
  };

  document.flags.neptunium.conversionHash = computeConversionHash({
    name: document.name,
    type: document.type,
    img: document.img,
    system: document.system,
    effects: document.effects,
  });

  return { document, warnings, degraded, ...converterComposeHints(resolvedAuto, img, options.defaultImg) };
}

/**
 * Convert a paired `GenericEntityShardRecord` (`classFeature`, `subclassFeature`, `feat`, `optionalfeature`)
 * into a compliant Foundry V13 / `dnd5e` `5.3.3` Feature Item document.
 * Delegates `race` / `background` cleanly to `origin-converter.mjs` for backward compatibility.
 * @param {GenericEntityShardRecord} record
 * @param {GenericItemConversionOptions} options
 * @returns {GenericItemConversionResult}
 */
export function convertFeatureRecord(record, options) {
  if (!record || typeof record !== "object" || !record.identity) {
    throw new Error("convertFeatureRecord requires a valid GenericEntityShardRecord with identity.");
  }
  if (record.identity.prop === "race") return convertRaceRecord(record, options);
  if (record.identity.prop === "background") return convertBackgroundRecord(record, options);
  const snapshotId = typeof options?.snapshotId === "string" ? options.snapshotId.trim() : "";
  if (!snapshotId) {
    throw new Error("convertFeatureRecord requires a non-empty options.snapshotId.");
  }

  const structural = record.english ?? record.chinese;
  if (!structural || typeof structural !== "object") {
    throw new Error(`Feature "${record.identity.key}" has neither English nor Chinese data.`);
  }

  const prop = record.identity.prop;
  /** @type {ConversionNotice[]} */
  const warnings = [];
  /** @type {string[]} */
  const degradationReasons = [];
  const degraded = false;

  const englishName = record.identity.englishName;
  const chineseName = record.identity.chineseName;
  const displayName = stripTags(
    formatDisplayName({ englishName, chineseName, nameMode: options.nameMode ?? "zh" })
      || String(structural.name ?? "Feature"),
  ).trim();
  const desc = renderEntityHtmlDescription(
    record.english,
    record.chinese,
    options.descriptionLanguage ?? "zh",
  );

  const isClassFeature = prop === "classFeature" || prop === "subclassFeature";
  const parentClassSlug = isClassFeature
    ? resolveParentClassIdentifier(structural.className, record.identity.qualifier, record.identity.key)
    : undefined;

  const resolvedAuto = resolveEffectiveAutomation({
    prop,
    source: record.identity.source,
    englishName,
    chineseName,
    className: parentClassSlug,
    subclassName: prop === "subclassFeature" && typeof structural.subclassShortName === "string"
      ? structural.subclassShortName
      : undefined,
    library: record.identity.library,
    recordSideData: record.sideData,
    recordRecipe: record.recipe,
    englishRaw: record.english,
    chineseRaw: record.chinese,
    extraRecipes: options.extraRecipes,
    context: {
      isSpell: false,
      activation: { type: "action", value: 1, condition: "" },
    },
  });
  warnings.push(...resolvedAuto.warnings);
  const effectiveSideData = resolvedAuto.sideData;

  const enrichedFeatImg = resolveFeatureDefaultIcon({
    prop,
    englishName,
    chineseName,
    parentClassSlug: parentClassSlug ?? null,
    className: typeof structural.className === "string" ? structural.className : null,
    featureTypes: Array.isArray(structural.featureType) ? structural.featureType.map(String) : null,
    featCategory: typeof structural.category === "string" ? structural.category : null,
    facilityOrders: Array.isArray(structural.orders) ? structural.orders.map(String) : null,
  });
  const img = resolveEntityIconWithPrecedence({
    sideDataImg: effectiveSideData?.img,
    defaultImg: options.defaultImg,
    enrichedDefaultImg: enrichedFeatImg,
    fallbackImg: DEFAULT_FEAT_IMG,
    warnings,
    contextPrefix: `${prop} "${displayName}"`,
  });

  const identifier = resolveSafeAsciiIdentifier(englishName, chineseName, "feat", record.identity.key);
  const sourceMeta = convertSourceMeta(
    record.identity,
    { page: typeof structural.page === "number" ? structural.page : undefined },
  );

  const reqLang = desc.usedLanguage === "en" ? "en" : "zh";
  let requirements = formatPrerequisiteText(structural.prerequisite, reqLang);
  if (!requirements && isClassFeature) {
    const clsLabel = (reqLang === "zh" ? record.chinese?.className : record.english?.className) ?? structural.className;
    const subLabel = (reqLang === "zh" ? record.chinese?.subclassShortName : record.english?.subclassShortName) ?? structural.subclassShortName;
    const lv = typeof structural.level === "number" ? structural.level : null;
    requirements = [
      typeof clsLabel === "string" ? clsLabel.trim() : "",
      typeof subLabel === "string" && subLabel.trim() ? `(${subLabel.trim()})` : "",
      lv !== null ? String(lv) : "",
    ]
      .filter(Boolean)
      .join(" ");
  }

  /** @type {Record<string, unknown>[]} */
  const generatedAdvancements = [
    ...buildAdditionalSpellGrants(structural.additionalSpells, {
      canonicalKey: record.identity.key,
      defaultSource: record.identity.source,
      rulesEdition: record.identity.rulesEdition,
      spellcastingAbility: "",
      resolveSpellUuid: options.resolveSpellUuid,
    }),
  ];

  const inferredUses = inferFeatureProseUses(structural);
  const usesMax = inferredUses?.usesMax ?? "";
  const recovery = inferredUses
    ? [{ period: inferredUses.recoveryPeriod, type: "recoverAll" }]
    : [];

  /** @type {Record<string, Dnd5eActivity>} */
  let generatedActivities = {};
  /** @type {import('../../../types/foundry-dnd5e.d.ts').Dnd5eActiveEffectData[]} */
  let generatedEffects = [];
  let hasUnconditionalOnHitSave = false;

  if (Array.isArray(structural.entries) && structural.entries.length > 0) {
    const sem = extractPlayerFeatureSemantics(record.english ?? record.chinese ?? structural);
    hasUnconditionalOnHitSave = Boolean(sem.hasUnconditionalOnHitSave);
    if (sem.clauses.length > 0 || sem.save || usesMax) {
      const mapped = mapSemanticsToActivities(sem, {
        canonicalSeed: record.identity.key,
        activation: { type: "action", value: 1, condition: "" },
        spellSlot: false,
        fallbackEffectImg: img,
        emitUtilityFallback: Boolean(usesMax),
        locale: resolveAutomationLocale(options.nameMode ?? "zh"),
        consumptionTargets: usesMax
          ? [{ type: "itemUses", target: "", value: "1", scaling: { mode: "", formula: "" } }]
          : [],
      });
      generatedActivities = mapped.activities;
      generatedEffects = mapped.effects;
    }
  }

  const featTypeVal = isClassFeature
    ? "class"
    : (prop === "optionalfeature" ? "class" : "feat");
  const featSubtype = prop === "optionalfeature" && Array.isArray(structural.featureType) && structural.featureType[0]
    ? mapOptionalFeatureSubtype(String(structural.featureType[0]))
    : (prop === "feat" ? mapFeatSubtype(structural.category) : "");

  /** @type {Record<string, unknown>} */
  const system = {
    identifier,
    description: { value: desc.html, chat: "" },
    source: sourceMeta,
    type: { value: featTypeVal, subtype: featSubtype },
    properties: [],
    requirements,
    prerequisites: {
      level: typeof structural.level === "number" ? structural.level : null,
      items: [],
      repeatable: Boolean(structural.repeatable),
    },
    uses: { spent: 0, max: usesMax, recovery },
    activities: generatedActivities,
    advancement: generatedAdvancements,
  };

  const merged = mergeSideData({
    system,
    generatedActivities,
    generatedEffects,
    generatedAdvancements,
    sideData: effectiveSideData,
    canonicalKey: record.identity.key,
    level: 0,
    activation: { type: "action", value: 1, condition: "" },
    warnings,
    fallbackImg: img,
    defaultSpellSlot: false,
    rulesEdition: record.identity.rulesEdition,
    isSpell: false,
    isClassOrSubclassFeature: isClassFeature,
    defaultOnSave: detectSaveDamageMode(JSON.stringify(structural.entries ?? [])),
    resolveSpellUuid: options.resolveSpellUuid,
    locale: resolveAutomationLocale(options.nameMode ?? "zh"),
    parentEnglishName: englishName,
    parentDisplayName: displayName,
  });

  system.activities = merged.activities;
  applyAttackOtherActivityPolicy(
    /** @type {Record<string, Dnd5eActivity>} */ (system.activities),
    { unconditionalOnHitSave: hasUnconditionalOnHitSave, warnings },
  );
  system.advancement = merged.advancement;

  const usedRecipeAutomation = Boolean(resolvedAuto.usedRecipe);
  /** @type {SpellAutomationSource} */
  const automationSource = usedRecipeAutomation
    ? "recipe"
    : (merged.usedSideDataAutomation
      ? "side-data"
      : (record.english ? "english-structured" : "chinese-structured"));

  /** @type {Dnd5eGenericItemDocumentData["flags"]} */
  const flags = {
    neptunium: {
      schemaVersion: 1,
      snapshotId,
      key: record.identity.key,
      prop,
      source: record.identity.source,
      rulesEdition: record.identity.rulesEdition,
      library: record.identity.library,
      pairingStatus: record.pairingStatus,
      englishName,
      chineseName,
      conversionHash: "",
      textLanguage: desc.usedLanguage,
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
    type: "feat",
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

  return { document, warnings, degraded, ...converterComposeHints(resolvedAuto, img, options.defaultImg) };
}
