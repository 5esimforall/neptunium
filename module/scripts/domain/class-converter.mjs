// @ts-check

import { mapSemanticsToActivities } from "./dnd5e/activity-mapper.mjs";
import { resolveEffectiveSideData } from "./dnd5e/curated-side-data.mjs";
import {
  VALID_ACTOR_SIZES,
  applyAttackOtherActivityPolicy,
  sanitizeIconPath,
} from "./dnd5e/dnd5e-rules.mjs";
import {
  ABILITY_CODE_MAP,
  ABILITY_KEYS,
  DEFAULT_BACKGROUND_IMG,
  DEFAULT_CLASS_IMG,
  DEFAULT_FEAT_IMG,
  DEFAULT_RACE_IMG,
  DEFAULT_SUBCLASS_IMG,
  SKILL_MAP,
  buildAsciiIdentifier,
  computeConversionHash,
  convertSourceMeta,
  deterministicFoundryId,
  formatDisplayName,
} from "./conversion-utils.mjs";
import { fnv1a32 } from "./identity.mjs";
import { formatPrerequisiteText } from "./prerequisite-renderer.mjs";
import { detectSaveDamageMode, extractPlayerFeatureSemantics } from "./semantics/index.mjs";
import { mergeSideData } from "./side-data.mjs";
import { renderEntries, selectBilingualHtml, stripTags } from "./text-renderer.mjs";

/** @typedef {import('../../../types/fiveetools.d.ts').RulesEdition} RulesEdition */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eActivity} Dnd5eActivity */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eGenericItemDocumentData} Dnd5eGenericItemDocumentData */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').GenericItemConversionOptions} GenericItemConversionOptions */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').GenericItemConversionResult} GenericItemConversionResult */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellAutomationSource} SpellAutomationSource */
/** @typedef {import('../../../types/snapshot.d.ts').GenericEntityShardRecord} GenericEntityShardRecord */

const ZH_CLASS_SLUG_MAP = Object.freeze({
  "野蛮人": "barbarian",
  "吟游诗人": "bard",
  "牧师": "cleric",
  "德鲁伊": "druid",
  "战士": "fighter",
  "武僧": "monk",
  "圣武士": "paladin",
  "游侠": "ranger",
  "游荡者": "rogue",
  "术士": "sorcerer",
  "邪术师": "warlock",
  "法师": "wizard",
  "奇械师": "artificer",
});

const ZH_SKILL_TO_CODE = Object.freeze({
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

const CASTER_PROGRESSION_MAP = Object.freeze({
  full: "full",
  "1/2": "half",
  "1/3": "third",
  pact: "pact",
  artificer: "artificer",
});

const SIZE_CODE_TO_DND5E = Object.freeze({
  T: "tiny",
  S: "sm",
  M: "med",
  L: "lg",
  H: "huge",
  G: "grg",
  tiny: "tiny",
  sm: "sm",
  med: "med",
  lg: "lg",
  huge: "huge",
  grg: "grg",
});

/**
 * Render HTML description from optional English and Chinese raw records.
 * @param {Record<string, unknown> | null | undefined} enRaw
 * @param {Record<string, unknown> | null | undefined} zhRaw
 * @param {import('../../../types/foundry-dnd5e.d.ts').SpellDescriptionLanguage} [language]
 */
function renderEntityHtmlDescription(enRaw, zhRaw, language = "zh") {
  const extractBlocks = (/** @type {Record<string, unknown> | null | undefined} */ r) => {
    if (!r || typeof r !== "object") return [];
    if (Array.isArray(r.entries)) return r.entries;
    if (Array.isArray(r.fluff)) return r.fluff;
    return [];
  };
  const enHtml = renderEntries(extractBlocks(enRaw), { lang: "en" });
  const zhHtml = renderEntries(extractBlocks(zhRaw), { lang: "zh" });
  return selectBilingualHtml(enHtml, zhHtml, language);
}

/**
 * Derive a deterministic non-empty ASCII identifier for classes, subclasses, and features (Rule 53).
 * @param {string | null | undefined} englishName
 * @param {string | null | undefined} chineseName
 * @param {string} fallbackPrefix
 * @param {string} seedKey
 * @returns {string}
 */
function resolveSafeAsciiIdentifier(englishName, chineseName, fallbackPrefix, seedKey) {
  const fromEn = buildAsciiIdentifier(englishName);
  if (fromEn) return fromEn;
  if (chineseName) {
    const trimmedZh = chineseName.trim();
    const mappedClass = ZH_CLASS_SLUG_MAP[/** @type {keyof typeof ZH_CLASS_SLUG_MAP} */ (trimmedZh)];
    if (mappedClass) return mappedClass;
  }
  return `${fallbackPrefix}-${fnv1a32(seedKey).toString(16).padStart(8, "0")}`;
}

/**
 * Resolve parent `classIdentifier` on a subclass or class/subclass feature into a clean ASCII identifier.
 * @param {unknown} rawClassName
 * @param {string | null | undefined} qualifier
 * @param {string} fallbackKey
 * @returns {string}
 */
export function resolveParentClassIdentifier(rawClassName, qualifier, fallbackKey) {
  if (typeof qualifier === "string" && qualifier.trim()) {
    const clsPart = qualifier.split(/[/:@]/)[0]?.trim() ?? "";
    const fromQual = buildAsciiIdentifier(clsPart);
    if (fromQual) return fromQual;
  }
  if (typeof rawClassName === "string" && rawClassName.trim()) {
    const trimmed = rawClassName.trim();
    const mappedZh = ZH_CLASS_SLUG_MAP[/** @type {keyof typeof ZH_CLASS_SLUG_MAP} */ (trimmed)];
    if (mappedZh) return mappedZh;
    const fromRaw = buildAsciiIdentifier(trimmed);
    if (fromRaw) return fromRaw;
  }
  return `class-${fnv1a32(fallbackKey).toString(16).padStart(8, "0")}`;
}

/**
 * Map a skill name (English or Chinese) to a `dnd5e` `skills:<code>` trait key.
 * @param {unknown} rawSkill
 * @returns {string | null}
 */
function mapSkillToTraitKey(rawSkill) {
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
 * Detect whether a class feature ref represents a standard Ability Score Improvement / Epic Boon slot.
 * @param {string} featureName
 * @returns {boolean}
 */
function isAsiPlaceholderName(featureName) {
  return /^(?:ability score improvement|属性值提升)$/i.test(featureName.trim());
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
 * Build generated `ItemGrant` spell advancements from 5etools `additionalSpells` blocks (Rule 11: prefer `ItemGrant` over `cast` activities).
 * @param {unknown} rawAdditionalSpells
 * @param {{
 *   canonicalKey: string,
 *   defaultSource: string,
 *   rulesEdition: RulesEdition,
 *   spellcastingAbility: string,
 *   resolveSpellUuid?: GenericItemConversionOptions["resolveSpellUuid"],
 * }} ctx
 * @returns {Record<string, unknown>[]}
 */
function buildAdditionalSpellGrants(rawAdditionalSpells, ctx) {
  if (!Array.isArray(rawAdditionalSpells) || typeof ctx.resolveSpellUuid !== "function") return [];
  /** @type {Map<number, Set<string>>} */
  const uuidsByClassLevel = new Map();

  for (const block of rawAdditionalSpells) {
    if (!block || typeof block !== "object" || Array.isArray(block)) continue;
    const bObj = /** @type {Record<string, unknown>} */ (block);
    for (const bucketKey of ["prepared", "innate", "known", "expanded"]) {
      const bucket = bObj[bucketKey];
      if (!bucket || typeof bucket !== "object" || Array.isArray(bucket)) continue;
      for (const [lvlKey, listVal] of Object.entries(bucket)) {
        const classLv = Number.parseInt(lvlKey, 10);
        if (!Number.isFinite(classLv) || classLv < 1 || classLv > 20) continue;
        const rawList = Array.isArray(listVal)
          ? listVal
          : (listVal && typeof listVal === "object" && Array.isArray((/** @type {Record<string, unknown>} */ (listVal))._)
            ? /** @type {unknown[]} */ ((/** @type {Record<string, unknown>} */ (listVal))._)
            : []);
        for (const item of rawList) {
          if (typeof item !== "string" || !item.trim()) continue;
          const clean = item.split("#")[0]?.trim() ?? "";
          const [spName, spSrc] = clean.split("|");
          if (!spName?.trim()) continue;
          const uuid = ctx.resolveSpellUuid({
            name: spName.trim(),
            source: (spSrc || (ctx.rulesEdition === "2024" ? "XPHB" : "PHB")).trim(),
            rulesEdition: ctx.rulesEdition,
          });
          if (uuid) {
            let set = uuidsByClassLevel.get(classLv);
            if (!set) {
              set = new Set();
              uuidsByClassLevel.set(classLv, set);
            }
            set.add(uuid);
          }
        }
      }
    }
  }

  /** @type {Record<string, unknown>[]} */
  const grants = [];
  for (const [lv, uuidSet] of [...uuidsByClassLevel.entries()].sort((a, b) => a[0] - b[0])) {
    grants.push({
      _id: deterministicFoundryId(`${ctx.canonicalKey}|adv|spell-grant|${lv}`),
      type: "ItemGrant",
      level: lv,
      title: "Spells",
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
    "cantrips-known",
    "spells-known",
    "prepared-spells",
    "spell-slots",
    "slot-level",
    "invocations-known",
    "weapon-mastery",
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
      const ident = buildAsciiIdentifier(cleanTitle);
      if (!ident || skipIdents.has(ident) || seenIdentifiers.has(ident)) continue;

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

  /** @type {string[]} */
  const warnings = [];
  /** @type {string[]} */
  const degradationReasons = [];
  const degraded = record.pairingStatus === "zh-only" && !record.english;
  if (degraded) degradationReasons.push("missing-english-class-structure");

  const englishName = record.identity.englishName;
  const chineseName = record.identity.chineseName;
  const nameMode = options.nameMode ?? "zh";
  const descriptionLanguage = options.descriptionLanguage ?? "zh";
  const displayName = formatDisplayName({ englishName, chineseName, nameMode }) || String(structural.name ?? "Class");
  const desc = renderEntityHtmlDescription(record.english, record.chinese, descriptionLanguage);

  const effectiveSideData = resolveEffectiveSideData({
    prop: "class",
    source: record.identity.source,
    englishName,
    recordSideData: record.sideData,
    englishRaw: record.english,
    chineseRaw: record.chinese,
  });

  const fallbackImg = sanitizeIconPath(options.defaultImg || DEFAULT_CLASS_IMG, DEFAULT_CLASS_IMG, warnings, "class.defaultImg");
  const img = typeof effectiveSideData?.img === "string" && effectiveSideData.img.trim()
    ? sanitizeIconPath(effectiveSideData.img.trim(), fallbackImg, warnings, `class "${displayName}" sideData.img`)
    : fallbackImg;

  const identifier = resolveSafeAsciiIdentifier(englishName, chineseName, "class", record.identity.key);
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

  // Starting armor / weapon / skill proficiencies at level 1
  if (structural.startingProficiencies && typeof structural.startingProficiencies === "object") {
    const sp = /** @type {Record<string, unknown>} */ (structural.startingProficiencies);
    /** @type {string[]} */
    const grants = [];
    if (Array.isArray(sp.armor)) {
      for (const arm of sp.armor) {
        const s = typeof arm === "string" ? arm.toLowerCase() : (arm && typeof arm === "object" ? String((/** @type {Record<string, unknown>} */ (arm)).proficiency ?? "").toLowerCase() : "");
        if (s.includes("light") || s.includes("轻甲")) grants.push("armor:lgt");
        else if (s.includes("medium") || s.includes("中甲")) grants.push("armor:med");
        else if (s.includes("heavy") || s.includes("重甲")) grants.push("armor:hvy");
        else if (s.includes("shield") || s.includes("盾")) grants.push("armor:shl");
      }
    }
    if (Array.isArray(sp.weapons)) {
      for (const wpn of sp.weapons) {
        const s = typeof wpn === "string" ? wpn.toLowerCase() : "";
        if (s.includes("simple") || s.includes("简易")) grants.push("weapon:sim");
        else if (s.includes("martial") || s.includes("军用")) grants.push("weapon:mar");
      }
    }
    /** @type {Array<{ count: number, pool: string[] }>} */
    const choices = [];
    if (Array.isArray(sp.skills)) {
      for (const skBlock of sp.skills) {
        if (!skBlock || typeof skBlock !== "object") continue;
        const skObj = /** @type {Record<string, unknown>} */ (skBlock);
        if (skObj.choose && typeof skObj.choose === "object") {
          const ch = /** @type {Record<string, unknown>} */ (skObj.choose);
          const count = typeof ch.count === "number" && ch.count > 0 ? ch.count : 2;
          const pool = Array.isArray(ch.from)
            ? ch.from.map(mapSkillToTraitKey).filter(s => typeof s === "string")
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

  // Parse classFeatures for Subclass unlock level, ASI levels, and per-level ItemGrants
  let subclassLevel = record.identity.rulesEdition === "2024" ? 3 : null;
  /** @type {Set<number>} */
  const asiLevels = new Set();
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
        if (uuid) {
          const list = grantedUuidsByLevel.get(parsed.level) ?? [];
          if (!list.includes(uuid)) list.push(uuid);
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
    for (const lv of (record.identity.rulesEdition === "2024" ? [4, 8, 12, 16] : [4, 8, 12, 16, 19])) {
      asiLevels.add(lv);
    }
  }
  for (const lv of [...asiLevels].sort((a, b) => a - b)) {
    /** @type {Record<string, number>} */
    const fixed = {};
    for (const ab of ABILITY_KEYS) fixed[ab] = 0;
    generatedAdvancements.push({
      _id: deterministicFoundryId(`${record.identity.key}|adv|asi|${lv}`),
      type: "AbilityScoreImprovement",
      level: lv,
      title: "Ability Score Improvement",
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
  });

  system.advancement = merged.advancement;

  /** @type {SpellAutomationSource} */
  const automationSource = merged.usedSideDataAutomation
    ? "side-data"
    : (degraded ? "zh-degraded" : "english-structured");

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

  return { document, warnings, degraded };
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

  /** @type {string[]} */
  const warnings = [];
  /** @type {string[]} */
  const degradationReasons = [];
  const degraded = record.pairingStatus === "zh-only" && !record.english;
  if (degraded) degradationReasons.push("missing-english-subclass-structure");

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

  const effectiveSideData = resolveEffectiveSideData({
    prop: "subclass",
    source: record.identity.source,
    englishName,
    className: classIdentifier,
    recordSideData: record.sideData,
    englishRaw: record.english,
    chineseRaw: record.chinese,
  });

  const fallbackImg = sanitizeIconPath(options.defaultImg || DEFAULT_SUBCLASS_IMG, DEFAULT_SUBCLASS_IMG, warnings, "subclass.defaultImg");
  const img = typeof effectiveSideData?.img === "string" && effectiveSideData.img.trim()
    ? sanitizeIconPath(effectiveSideData.img.trim(), fallbackImg, warnings, `subclass "${displayName}" sideData.img`)
    : fallbackImg;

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
  const generatedAdvancements = [];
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
      if (uuid) {
        const list = featureUuidsByLevel.get(parsed.level) ?? [];
        if (!list.includes(uuid)) list.push(uuid);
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
  });

  system.advancement = merged.advancement;

  /** @type {SpellAutomationSource} */
  const automationSource = merged.usedSideDataAutomation
    ? "side-data"
    : (degraded ? "zh-degraded" : "english-structured");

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

  return { document, warnings, degraded };
}

/**
 * Convert a paired `GenericEntityShardRecord` (`classFeature`, `subclassFeature`, `feat`, `optionalfeature`, `background`, `race`)
 * into a compliant Foundry V13 / `dnd5e` `5.3.3` Item document.
 * @param {GenericEntityShardRecord} record
 * @param {GenericItemConversionOptions} options
 * @returns {GenericItemConversionResult}
 */
export function convertFeatureRecord(record, options) {
  if (!record || typeof record !== "object" || !record.identity) {
    throw new Error("convertFeatureRecord requires a valid GenericEntityShardRecord with identity.");
  }
  const snapshotId = typeof options?.snapshotId === "string" ? options.snapshotId.trim() : "";
  if (!snapshotId) {
    throw new Error("convertFeatureRecord requires a non-empty options.snapshotId.");
  }

  const structural = record.english ?? record.chinese;
  if (!structural || typeof structural !== "object") {
    throw new Error(`Feature "${record.identity.key}" has neither English nor Chinese data.`);
  }

  const prop = record.identity.prop;
  /** @type {string[]} */
  const warnings = [];
  /** @type {string[]} */
  const degradationReasons = [];
  const degraded = record.pairingStatus === "zh-only" && !record.english;
  if (degraded) degradationReasons.push(`missing-english-${prop}-structure`);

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

  const effectiveSideData = resolveEffectiveSideData({
    prop,
    source: record.identity.source,
    englishName,
    className: parentClassSlug,
    recordSideData: record.sideData,
    englishRaw: record.english,
    chineseRaw: record.chinese,
  });

  /** @type {Dnd5eGenericItemDocumentData["type"]} */
  const docType = prop === "background"
    ? "background"
    : (prop === "race" ? "race" : "feat");
  const defaultCategoryImg = docType === "background"
    ? DEFAULT_BACKGROUND_IMG
    : (docType === "race" ? DEFAULT_RACE_IMG : DEFAULT_FEAT_IMG);
  const fallbackImg = sanitizeIconPath(options.defaultImg || defaultCategoryImg, defaultCategoryImg, warnings, `${prop}.defaultImg`);
  const img = typeof effectiveSideData?.img === "string" && effectiveSideData.img.trim()
    ? sanitizeIconPath(effectiveSideData.img.trim(), fallbackImg, warnings, `${prop} "${displayName}" sideData.img`)
    : fallbackImg;

  const identifier = resolveSafeAsciiIdentifier(englishName, chineseName, docType, record.identity.key);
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
  const generatedAdvancements = [];
  if (docType === "race") {
    const rawSizes = Array.isArray(structural.size) ? structural.size : ["M"];
    const validSizes = rawSizes
      .map(s => SIZE_CODE_TO_DND5E[/** @type {keyof typeof SIZE_CODE_TO_DND5E} */ (String(s).trim())] ?? String(s).trim().toLowerCase())
      .filter(s => VALID_ACTOR_SIZES.has(s));
    generatedAdvancements.push({
      _id: deterministicFoundryId(`${record.identity.key}|adv|size`),
      type: "Size",
      level: 0,
      title: "Size",
      hint: "",
      configuration: {
        sizes: validSizes.length > 0 ? [...new Set(validSizes)] : ["med"],
      },
      value: {},
    });
  }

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

  if (docType === "feat" && Array.isArray(structural.entries) && structural.entries.length > 0) {
    const sem = extractPlayerFeatureSemantics(record.english ?? record.chinese ?? structural);
    hasUnconditionalOnHitSave = Boolean(sem.hasUnconditionalOnHitSave);
    if (sem.clauses.length > 0 || sem.save || usesMax) {
      const mapped = mapSemanticsToActivities(sem, {
        canonicalSeed: record.identity.key,
        activation: { type: "action", value: 1, condition: "" },
        spellSlot: false,
        fallbackEffectImg: img,
        emitUtilityFallback: Boolean(usesMax),
        consumptionTargets: usesMax
          ? [{ type: "itemUses", target: "", value: "1", scaling: { mode: "", formula: "" } }]
          : [],
      });
      generatedActivities = mapped.activities;
      generatedEffects = mapped.effects;
    }
  }

  /** @type {Record<string, unknown>} */
  const system = {
    identifier,
    description: { value: desc.html, chat: "" },
    source: sourceMeta,
    advancement: generatedAdvancements,
  };

  if (docType === "feat") {
    const featTypeVal = isClassFeature
      ? "class"
      : (prop === "optionalfeature" ? "class" : "feat");
    const featSubtype = prop === "optionalfeature" && Array.isArray(structural.featureType) && structural.featureType[0]
      ? buildAsciiIdentifier(String(structural.featureType[0]))
      : "";
    system.type = { value: featTypeVal, subtype: featSubtype };
    system.properties = [];
    system.requirements = requirements;
    system.prerequisites = {
      level: typeof structural.level === "number" ? structural.level : null,
      items: [],
      repeatable: Boolean(structural.repeatable),
    };
    system.uses = { spent: 0, max: usesMax, recovery };
    system.activities = generatedActivities;
  } else if (docType === "race") {
    const spd = structural.speed;
    const walk = typeof spd === "number"
      ? spd
      : (spd && typeof spd === "object" && typeof (/** @type {Record<string, unknown>} */ (spd)).walk === "number"
        ? /** @type {number} */ ((/** @type {Record<string, unknown>} */ (spd)).walk)
        : 30);
    system.movement = {
      burrow: null,
      climb: null,
      fly: null,
      swim: null,
      walk,
      units: "ft",
      hover: false,
    };
    system.senses = {
      darkvision: typeof structural.darkvision === "number" ? structural.darkvision : null,
      blindsight: null,
      tremorsense: null,
      truesight: null,
      units: "ft",
      special: "",
    };
    system.type = { value: "humanoid", subtype: "", custom: "" };
  }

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
  });

  if (docType === "feat") {
    system.activities = merged.activities;
    applyAttackOtherActivityPolicy(
      /** @type {Record<string, Dnd5eActivity>} */ (system.activities),
      { unconditionalOnHitSave: hasUnconditionalOnHitSave, warnings },
    );
  }
  system.advancement = merged.advancement;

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

  return { document, warnings, degraded };
}
