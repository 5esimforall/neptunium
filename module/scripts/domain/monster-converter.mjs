// @ts-check

import { sourceMonsterSize } from "./source-facts.mjs";

import { converterComposeHints } from "./compose-base.mjs";
import { conversionNotice } from "./conversion-notice.mjs";
import {
  ABILITY_KEYS,
  ALIGNMENT_CODE_LABELS,
  DEFAULT_MONSTER_IMG,
  LANGUAGE_MAP,
  SIZE_MAP,
  SKILL_MAP,
  STANDARD_DAMAGE_SET,
  STANDARD_DND5E_CONDITIONS,
  STANDARD_MONSTER_TYPES,
  abilityMod,
  buildAsciiIdentifier,
  computeConversionHash,
  computeProficiencyBonus,
  convertSourceMeta,
  formatDisplayName,
} from "./conversion-utils.mjs";
import { buildMonsterEmbeddedItems, extractSpellcastingData } from "./monster-features.mjs";
import { substituteFoundryTokens } from "./dnd5e/creature-math.mjs";
import {
  VALID_ACTOR_SIZES,
  ZH_CONDITION_MAP,
  ZH_LANGUAGE_MAP,
  ZH_SENSE_MAP,
  normalizeDamageTypeToken,
} from "./dnd5e/dnd5e-rules.mjs";
import { applyMonsterSideData } from "./side-data.mjs";
import { resolveAutomationLocale } from "./dnd5e/automation-labels.mjs";
import { resolveEffectiveAutomation } from "./recipes/index.mjs";
import {
  escapeHtml,
  flattenAstBlocks,
  renderAstBlocks,
  selectBilingualHtml,
  sourceLanguage,
  stripTags,
} from "./text-renderer.mjs";

export { computeProficiencyBonus };

/** @typedef {import('../../../types/fiveetools.d.ts').UniLocalizedText} UniLocalizedText */
/** @typedef {import('../../../types/fiveetools.d.ts').UniRecord} UniRecord */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').ConversionNotice} ConversionNotice */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eNpcDocumentData} Dnd5eNpcDocumentData */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eNpcSystemData} Dnd5eNpcSystemData */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').MonsterConversionOptions} MonsterConversionOptions */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').MonsterConversionResult} MonsterConversionResult */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellAutomationSource} SpellAutomationSource */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellDisplayNameMode} SpellDisplayNameMode */
/** @typedef {import('../../../types/snapshot.d.ts').MonsterShardRecord} MonsterShardRecord */

/** @type {ReadonlySet<string>} */
export const RESERVED_MONSTER_IDENTIFIERS = new Set(["monster", "npc", "actor", "creature"]);

const EXTENDED_ALIGNMENT_LABELS = Object.freeze({
  ...ALIGNMENT_CODE_LABELS,
  NX: { en: "Neutral", zh: "中立" },
  NY: { en: "Neutral", zh: "中立" },
});

const CONC_WORD_COUNT = Object.freeze({
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
});

const CONC_ZH_WORD_COUNT = Object.freeze({
  两: 2,
  二: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
});

/**
 * Parse a signed numeric bonus string (`"+13"` or `"-1"`). Returns `null` when non-numeric.
 * @param {unknown} raw
 * @returns {number | null}
 */
function parseSignedBonus(raw) {
  if (typeof raw === "number" && Number.isFinite(raw)) return raw;
  if (typeof raw !== "string") return null;
  const match = /^([+-]?\d+)$/.exec(raw.trim());
  return match ? Number(match[1]) : null;
}

/**
 * Format signed residual bonus for Foundry (`""` for 0, `"+2"`, `"-1"`).
 * @param {number} delta
 * @returns {string}
 */
function formatResidualBonus(delta) {
  if (!delta) return "";
  return delta > 0 ? `+${delta}` : String(delta);
}

/**
 * Parse CR (`number`, `"1/8"`, `"1/4"`, `"1/2"`, numeric string, or `{ cr, lair, coven }`).
 * Returns `null` cleanly for unstated (`"—"`, `"Unknown"`) brew CRs.
 * @param {unknown} rawCr
 * @param {ConversionNotice[]} [warnings]
 * @returns {number | null}
 */
export function parseChallengeRating(rawCr, warnings = []) {
  let target = rawCr;
  if (target && typeof target === "object" && !Array.isArray(target)) {
    target = /** @type {Record<string, unknown>} */ (target).cr;
  }

  if (typeof target === "number") {
    if (Number.isFinite(target) && target >= 0) return target;
    warnings.push(conversionNotice("monster-cr-invalid", { cr: target }));
    return null;
  }

  if (typeof target !== "string") {
    warnings.push(conversionNotice("monster-cr-missing"));
    return null;
  }

  const trimmed = target.trim();
  const lower = trimmed.toLowerCase();
  if (!trimmed || trimmed === "—" || trimmed === "-" || lower === "unknown" || lower === "varies" || trimmed === "未知" || trimmed === "不详") {
    warnings.push(conversionNotice("monster-cr-unstated", { cr: trimmed || "empty" }));
    return null;
  }

  const fracMatch = /^(\d+)\s*\/\s*(\d+)$/.exec(trimmed);
  if (fracMatch) {
    const den = Number(fracMatch[2]);
    if (den > 0) return Number(fracMatch[1]) / den;
  }

  const num = Number(trimmed);
  if (Number.isFinite(num) && num >= 0) return num;

  warnings.push(conversionNotice("monster-cr-unknown", { cr: trimmed }));
  return null;
}

/**
 * Format monster display name according to `nameMode`.
 * @param {{
 *   englishName?: string | null,
 *   chineseName?: string | null,
 *   nameMode?: SpellDisplayNameMode,
 * }} params
 * @returns {string}
 */
export function formatMonsterDisplayName(params) {
  return formatDisplayName(params);
}

/**
 * Build a Truesight-compatible ASCII kebab-case `system.identifier` from an English monster name.
 * @param {unknown} englishName
 * @returns {string}
 */
export function buildMonsterIdentifier(englishName) {
  return buildAsciiIdentifier(englishName, RESERVED_MONSTER_IDENTIFIERS);
}

/**
 * Convert `5etools-uni` `stats.abilities` and `stats.saves` so Foundry's computed saves match source values.
 * @param {Record<string, any>} stats
 * @param {number} pb
 * @param {ConversionNotice[]} warnings
 * @returns {{
 *   abilities: Dnd5eNpcSystemData["abilities"],
 *   rawScores: Record<string, number>,
 * }}
 */
function convertAbilities(stats, pb, warnings) {
  /** @type {Dnd5eNpcSystemData["abilities"]} */
  const abilities = {};
  /** @type {Record<string, number>} */
  const rawScores = {};
  const abObj = stats.abilities && typeof stats.abilities === "object" ? stats.abilities : {};
  const saveMap = stats.saves && typeof stats.saves === "object" ? stats.saves : {};

  for (const ab of ABILITY_KEYS) {
    const rawScore = /** @type {unknown} */ (abObj[ab]);
    let value = 10;
    if (typeof rawScore === "number" && Number.isFinite(rawScore) && rawScore >= 1) {
      value = Math.trunc(rawScore);
    } else if (rawScore !== undefined && rawScore !== null) {
      const parsed = Number(rawScore);
      if (Number.isFinite(parsed) && parsed >= 1) {
        value = Math.trunc(parsed);
      } else {
        warnings.push(conversionNotice("monster-ability-invalid", { ability: ab, value: String(rawScore) }));
      }
    }

    rawScores[ab] = value;
    const mod = abilityMod(value);
    const targetSave = parseSignedBonus(/** @type {Record<string, unknown>} */ (saveMap)[ab]);
    let proficient = 0;
    let saveBonus = "";

    if (targetSave !== null) {
      if (targetSave >= mod + pb) {
        proficient = 1;
        saveBonus = formatResidualBonus(targetSave - (mod + pb));
      } else {
        proficient = 0;
        saveBonus = formatResidualBonus(targetSave - mod);
      }
    }

    abilities[ab] = {
      value,
      proficient,
      bonuses: { save: saveBonus, check: "" },
    };
  }

  return { abilities, rawScores };
}

/**
 * Convert `5etools-uni` `stats.skills` and `stats.passivePerception` so Foundry's computed totals match.
 * @param {Record<string, any>} stats
 * @param {Dnd5eNpcSystemData["abilities"]} abilities
 * @param {number} pb
 * @returns {Dnd5eNpcSystemData["skills"]}
 */
function convertSkills(stats, abilities, pb) {
  /** @type {Dnd5eNpcSystemData["skills"]} */
  const out = {};
  const rawSkills = stats.skills && typeof stats.skills === "object" ? stats.skills : {};

  for (const [rawName, rawVal] of Object.entries(rawSkills)) {
    const meta = SKILL_MAP[rawName.trim().toLowerCase()];
    if (!meta) continue;
    const targetTotal = parseSignedBonus(rawVal);
    if (targetTotal === null) continue;

    const score = abilities[meta.ability]?.value ?? 10;
    const mod = abilityMod(score);

    let profLevel = 0;
    let checkBonus = "";

    if (targetTotal === mod + pb) {
      profLevel = 1;
    } else if (targetTotal === mod + 2 * pb) {
      profLevel = 2;
    } else if (targetTotal > mod + pb) {
      profLevel = 1;
      checkBonus = formatResidualBonus(targetTotal - (mod + pb));
    } else {
      profLevel = 0;
      checkBonus = formatResidualBonus(targetTotal - mod);
    }

    out[meta.key] = {
      value: profLevel,
      bonuses: { check: checkBonus, passive: "" },
    };
  }

  if (typeof stats.passivePerception === "number" && Number.isFinite(stats.passivePerception)) {
    const wisMod = abilityMod(abilities.wis?.value ?? 10);
    const prcEntry = out.prc;
    const prcProfBonus = prcEntry ? prcEntry.value * pb : 0;
    const prcCustom = prcEntry?.bonuses.check ? Number(prcEntry.bonuses.check) : 0;
    const expectedPassive = 10 + wisMod + prcProfBonus + (Number.isFinite(prcCustom) ? prcCustom : 0);
    const diff = Math.trunc(stats.passivePerception) - expectedPassive;
    if (diff !== 0) {
      if (!out.prc) {
        out.prc = { value: 0, bonuses: { check: "", passive: "" } };
      }
      out.prc.bonuses.passive = formatResidualBonus(diff);
    }
  }

  return out;
}

/**
 * Convert `5etools-uni` `stats.ac[]` (`{ value }`, `{ ac, from }`, `{ special }`, or number).
 * @param {Record<string, any>} stats
 * @param {Record<string, number>} rawScores
 * @param {ConversionNotice[]} warnings
 * @returns {{ calc: string, flat: number | null, formula?: string | null }}
 */
function convertArmorClass(stats, rawScores, warnings) {
  const list = Array.isArray(stats.ac) ? stats.ac : [];
  if (!list.length) {
    warnings.push(conversionNotice("monster-ac-missing"));
    return { calc: "flat", flat: 10 };
  }

  const ac0 = list[0];
  if (typeof ac0 === "number" && Number.isFinite(ac0)) {
    const acNum = Math.trunc(ac0);
    const defaultDexAc = 10 + abilityMod(rawScores.dex ?? 10);
    return acNum === defaultDexAc
      ? { calc: "default", flat: acNum }
      : { calc: "flat", flat: acNum };
  }

  if (ac0 && typeof ac0 === "object" && !Array.isArray(ac0)) {
    const obj = /** @type {Record<string, unknown>} */ (ac0);
    if (typeof obj.special === "string" && obj.special.trim()) {
      const special = obj.special.trim();
      const mPb = /^(\d+)\s*(?:\+|plus)\s*PB\b/i.exec(special);
      if (mPb) {
        return { calc: "custom", flat: null, formula: `${mPb[1]} + @attributes.prof` };
      }
      const mSummonLvl = /^(\d+)\s*(?:\+|plus)\s*(?:the (?:level of the spell|spell's level)|summonSpellLevel|法术环[阶位])\b/i.exec(special);
      if (mSummonLvl) {
        return { calc: "custom", flat: null, formula: `${mSummonLvl[1]} + @flags.dnd5e.summon.level` };
      }
      const mStart = /^(\d+)\s*(?:[-+]|plus|minus)/i.exec(special);
      if (mStart) {
        return { calc: "flat", flat: Number(mStart[1]) };
      }
    }

    if (typeof obj.ac === "number" && Number.isFinite(obj.ac)) {
      const acNum = Math.trunc(obj.ac);
      const fromArr = Array.isArray(obj.from) ? obj.from : [];
      if (fromArr.some(it => /^(?:natural armor|天生护甲|天生鳞甲)$/i.test(stripTags(String(it)).trim()))) {
        return { calc: "natural", flat: acNum };
      }
      return { calc: "flat", flat: acNum };
    }

    if (typeof obj.value === "number" && Number.isFinite(obj.value)) {
      const acNum = Math.trunc(obj.value);
      const defaultDexAc = 10 + abilityMod(rawScores.dex ?? 10);
      return acNum === defaultDexAc
        ? { calc: "default", flat: acNum }
        : { calc: "flat", flat: acNum };
    }
  }

  warnings.push(conversionNotice("monster-ac-missing"));
  return { calc: "flat", flat: 10 };
}

/**
 * Convert `5etools-uni` `stats.speed` onto `dnd5e` `attributes.movement`.
 * @param {Record<string, any>} stats
 * @returns {Record<string, unknown>}
 */
function convertMovement(stats) {
  const raw = stats.speed;
  /** @type {Record<string, unknown>} */
  const movement = {
    walk: 0,
    burrow: 0,
    climb: 0,
    fly: 0,
    swim: 0,
    units: "ft",
    hover: false,
    special: "",
  };

  if (typeof raw === "number" && Number.isFinite(raw)) {
    movement.walk = raw;
    return movement;
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return movement;
  }

  /** @param {unknown} val */
  const readNum = val => {
    if (typeof val === "number" && Number.isFinite(val)) return val;
    if (val && typeof val === "object" && !Array.isArray(val)) {
      const inner = /** @type {Record<string, unknown>} */ (val).number;
      if (typeof inner === "number" && Number.isFinite(inner)) return inner;
    }
    return null;
  };

  const walkVal = readNum(raw.walk);
  if (walkVal !== null) movement.walk = walkVal;

  for (const mode of ["burrow", "climb", "fly", "swim"]) {
    const val = raw[mode];
    if (val === true && walkVal !== null) {
      movement[mode] = walkVal;
    } else {
      const num = readNum(val);
      if (num !== null) movement[mode] = num;
    }
  }

  if (typeof raw.canHover === "boolean") {
    movement.hover = raw.canHover;
  } else if (raw.fly && typeof raw.fly === "object" && !Array.isArray(raw.fly)) {
    const flyCond = /** @type {Record<string, unknown>} */ (raw.fly).condition;
    if (typeof flyCond === "string" && (/\bhover\b/i.test(flyCond) || /悬浮|悬停/.test(flyCond))) {
      movement.hover = true;
    }
  }

  if (raw.alternate && typeof raw.alternate === "object" && !Array.isArray(raw.alternate)) {
    /** @type {string[]} */
    const specialParts = [];
    for (const [prop, vals] of Object.entries(/** @type {Record<string, unknown>} */ (raw.alternate))) {
      if (!Array.isArray(vals)) continue;
      const label = `${prop[0].toUpperCase()}${prop.slice(1)}`;
      for (const altVal of vals) {
        if (typeof altVal === "number" && Number.isFinite(altVal)) {
          specialParts.push(`${label} ${altVal} ft.`);
        } else if (altVal === true && walkVal !== null) {
          specialParts.push(`${label} ${walkVal} ft.`);
        } else if (altVal && typeof altVal === "object" && !Array.isArray(altVal)) {
          const obj = /** @type {Record<string, unknown>} */ (altVal);
          if (typeof obj.number === "number") {
            const cond = typeof obj.condition === "string" ? stripTags(obj.condition).trim() : "";
            specialParts.push([`${label} ${obj.number} ft.`, cond].filter(Boolean).join(" "));
          }
        }
      }
    }
    if (specialParts.length) {
      movement.special = specialParts.join("; ");
    }
  }

  return movement;
}

/**
 * Convert `5etools-uni` `stats.senses` (`{ sense, rangeFt, note }` objects or fallback strings)
 * into `dnd5e` `attributes.senses`.
 * @param {Record<string, any>} stats
 * @returns {{ ranges: Record<string, number>, units: string, special: string }}
 */
function convertSenses(stats) {
  /** @type {Record<string, number>} */
  const ranges = {};
  /** @type {string[]} */
  const specialParts = [];
  const rawList = Array.isArray(stats.senses)
    ? stats.senses
    : (typeof stats.senses === "string" ? [stats.senses] : []);

  for (const entry of rawList) {
    if (entry && typeof entry === "object" && !Array.isArray(entry)) {
      const obj = /** @type {Record<string, unknown>} */ (entry);
      const senseKey = typeof obj.sense === "string" ? obj.sense.trim().toLowerCase() : "";
      const rangeFt = typeof obj.rangeFt === "number" && Number.isFinite(obj.rangeFt) ? obj.rangeFt : null;
      const note = typeof obj.note === "string" ? stripTags(obj.note).trim() : "";
      if (senseKey && rangeFt !== null) {
        ranges[senseKey] = Math.max(ranges[senseKey] ?? 0, rangeFt);
        if (note) specialParts.push(`${senseKey}: ${note}`);
      } else if (note) {
        specialParts.push(note);
      }
      continue;
    }
    if (typeof entry !== "string") continue;
    const trimmed = stripTags(entry).trim();
    if (!trimmed) continue;
    const match = /^(blindsight|darkvision|tremorsense|truesight)\s+(\d+)\s*ft\.?(?:\s*\(([^)]+)\))?$/i.exec(trimmed);
    if (match) {
      const senseKey = match[1].toLowerCase();
      ranges[senseKey] = Math.max(ranges[senseKey] ?? 0, Number(match[2]));
      if (match[3]) specialParts.push(`${senseKey}: ${match[3].trim()}`);
      continue;
    }
    const zhMatch = /^(盲视|黑暗视觉|震颤感知|颤动感知|真实视觉)\s*(\d+)\s*(?:英?尺|ft\.?)(?:\s*[（(]([^）)]+)[）)])?$/i.exec(trimmed);
    if (zhMatch) {
      const senseKey = ZH_SENSE_MAP[/** @type {keyof typeof ZH_SENSE_MAP} */ (zhMatch[1])];
      if (senseKey) {
        ranges[senseKey] = Math.max(ranges[senseKey] ?? 0, Number(zhMatch[2]));
        if (zhMatch[3]) specialParts.push(`${senseKey}: ${zhMatch[3].trim()}`);
        continue;
      }
    }
    specialParts.push(trimmed);
  }

  return { ranges, units: "ft", special: specialParts.join("; ") };
}

/**
 * Extract creature concentration limit / roll mode from `text.<lang>.trait` AST blocks.
 * @param {UniLocalizedText | null | undefined} textSide
 * @returns {{ limit?: number, roll?: { mode?: number } } | undefined}
 */
function convertConcentrationAttributes(textSide) {
  if (!textSide || !Array.isArray(textSide.trait)) return undefined;
  let concMode = 0;
  let concLimit = 1;

  for (const trait of textSide.trait) {
    if (!trait || !Array.isArray(trait.entries)) continue;
    const clean = flattenAstBlocks(trait.entries);
    if (!clean) continue;

    if (!concMode) {
      const mAdv = /has (?<prefixDis>dis)?advantage on\b[^.!?]*\bconcentration/i.exec(clean);
      if (mAdv) {
        concMode = mAdv.groups?.prefixDis ? -1 : 1;
      } else if (!/(?:另一个生物|其他生物|该生物|施法者|敌方|敌人|范围内[^。；]{0,12}生物)/.test(clean)) {
        if (/(?:为|在)[^。；]{0,4}维持[^。；]{0,12}专注[^。；]{0,20}(?:体质)?(?:豁免|检定|掷骰)[^。；]{0,10}(?:具有|处于)优势/.test(clean)) {
          concMode = 1;
        }
      }
    }
    if (concLimit === 1) {
      const mLim = /concentration on (?<cnt>two|three|four|five|six|seven|eight|\d+) different spells at the same time/i.exec(clean);
      if (mLim?.groups?.cnt) {
        const rawCnt = mLim.groups.cnt.toLowerCase();
        const parsed = /^\d+$/.test(rawCnt)
          ? Number(rawCnt)
          : CONC_WORD_COUNT[/** @type {keyof typeof CONC_WORD_COUNT} */ (rawCnt)];
        if (typeof parsed === "number" && Number.isFinite(parsed) && parsed > 1) {
          concLimit = parsed;
        }
      } else {
        const mZhLim = /同时专注(?:至多)?(?<cnt>[两二三四五六七八]|\d+)\s*个(?:不同的)?(?:法术|效应)/.exec(clean);
        if (mZhLim?.groups?.cnt) {
          const rawCnt = mZhLim.groups.cnt;
          const parsed = /^\d+$/.test(rawCnt)
            ? Number(rawCnt)
            : CONC_ZH_WORD_COUNT[/** @type {keyof typeof CONC_ZH_WORD_COUNT} */ (rawCnt)];
          if (typeof parsed === "number" && Number.isFinite(parsed) && parsed > 1) {
            concLimit = parsed;
          }
        }
      }
    }
  }

  if (concLimit === 1 && concMode === 0) return undefined;
  /** @type {{ limit?: number, roll?: { mode?: number } }} */
  const out = {};
  if (concLimit !== 1) out.limit = concLimit;
  if (concMode !== 0) out.roll = { mode: concMode };
  return out;
}

/**
 * Parse `5etools-uni` damage resistance/immunity/vulnerability lists (`string` | `{ types, note, preNote, cond }` | `{ special }`).
 * @param {unknown[] | undefined} rawList
 * @returns {{ value: string[], custom: string, bypasses: string[] }}
 */
function convertDamageTraits(rawList) {
  const values = new Set();
  const bypasses = new Set();
  /** @type {string[]} */
  const customParts = [];
  const physSet = new Set(["bludgeoning", "piercing", "slashing"]);

  /** @param {unknown} raw */
  const toStandardDamage = raw => {
    const mapped = normalizeDamageTypeToken(raw);
    return STANDARD_DAMAGE_SET.has(mapped) ? mapped : "";
  };

  /** @param {unknown} item */
  const visit = item => {
    if (!item) return;
    if (typeof item === "string") {
      const mapped = toStandardDamage(item);
      if (mapped) values.add(mapped);
      else if (item.trim()) customParts.push(item.trim());
      return;
    }
    if (Array.isArray(item)) {
      for (const child of item) visit(child);
      return;
    }
    if (typeof item !== "object") return;

    const obj = /** @type {Record<string, unknown>} */ (item);
    if (typeof obj.special === "string" && obj.special.trim()) {
      const trimmedSpecial = obj.special.trim();
      if (/^钝击[、，,]\s*穿刺[、，,]\s*挥砍\s*[（(]\s*来自非魔法(?:攻击|武器)\s*[）)]$/.test(trimmedSpecial)) {
        values.add("bludgeoning");
        values.add("piercing");
        values.add("slashing");
        bypasses.add("mgc");
        return;
      }
      customParts.push(trimmedSpecial);
      return;
    }

    const nested = obj.types ?? obj.resist ?? obj.immune ?? obj.vulnerable;
    const note = typeof obj.note === "string" ? obj.note.trim() : "";
    const preNote = typeof obj.preNote === "string" ? obj.preNote.trim() : "";

    const normalizedNested = Array.isArray(nested) ? nested.map(toStandardDamage) : [];
    if (
      Array.isArray(nested)
      && normalizedNested.every(x => physSet.has(x))
      && nested.length === 3
      && note
      && obj.cond
    ) {
      const mNote = /\bnon[- ]?magical\b.*?(?:\baren't (?<bypass>silvered|adamantine)\b)?$/i.exec(note);
      if (mNote) {
        bypasses.add("mgc");
        const b = (mNote.groups?.bypass ?? "").toLowerCase();
        if (b === "silvered") bypasses.add("sil");
        else if (b === "adamantine") bypasses.add("ada");
        for (const sub of normalizedNested) values.add(sub);
        return;
      }
      const isRejectedZhNote = /(?:冷铁|寒铁|拜谢克|拜什克|善良|邪恶|金属|石肤术|法术)/.test(note)
        || /^来自魔法/.test(note);
      if (!isRejectedZhNote) {
        const isPureNonmagical = /^(?:来自)?(?:非魔法(?:攻击|武器)(?:的伤害|的)?|寻常攻击|平凡攻击)$/.test(note);
        const isNonmagicalSilver = /^(?:(?:来自)?非银[质制]武器(?:且|的)?非魔法(?:攻击|武器)的?|(?:来自)?非魔法(?:攻击|武器)(?:且|，)?(?:非(?:由)?|不是用)银[质制]武器(?:造成的)?)$/.test(note);
        const isNonmagicalAdamantine = /^(?:(?:来自)?非精金武器(?:且|的)?非魔法(?:攻击|武器)的?|(?:来自)?非魔法(?:攻击|武器)(?:且|，)?(?:非(?:由)?|不是用)精金(?:武器)?(?:造成的)?|(?:来自)?非精金的寻常攻击)$/.test(note);
        if (isPureNonmagical || isNonmagicalSilver || isNonmagicalAdamantine) {
          bypasses.add("mgc");
          if (isNonmagicalSilver) bypasses.add("sil");
          if (isNonmagicalAdamantine) bypasses.add("ada");
          for (const sub of normalizedNested) values.add(sub);
          return;
        }
      }
    }

    if (nested !== undefined) {
      if (obj.cond || note || preNote) {
        const listText = Array.isArray(nested)
          ? nested.filter(v => typeof v === "string").join(", ")
          : String(nested);
        customParts.push([preNote, listText, note].filter(Boolean).join(" ").trim());
      } else {
        visit(nested);
      }
    }
  };

  if (Array.isArray(rawList)) {
    for (const item of rawList) visit(item);
  }

  return {
    value: [...values],
    custom: stripTags(customParts.filter(Boolean).join("; ")),
    bypasses: [...bypasses],
  };
}

/**
 * Parse `5etools-uni` `stats.conditionImmunities` into Foundry `traits.ci`.
 * @param {unknown[] | undefined} rawList
 * @returns {{ value: string[], custom: string }}
 */
function convertConditionImmunities(rawList) {
  const values = new Set();
  /** @type {string[]} */
  const customParts = [];

  /** @param {unknown} item @param {boolean} conditionalParent */
  const visit = (item, conditionalParent) => {
    if (!item) return;
    if (typeof item === "string") {
      const trimmed = item.trim();
      const clean = trimmed.toLowerCase();
      const zhMapped = ZH_CONDITION_MAP[/** @type {keyof typeof ZH_CONDITION_MAP} */ (trimmed)];
      if (!conditionalParent && STANDARD_DND5E_CONDITIONS.has(clean)) values.add(clean);
      else if (!conditionalParent && zhMapped && STANDARD_DND5E_CONDITIONS.has(zhMapped)) values.add(zhMapped);
      else if (trimmed) customParts.push(trimmed);
      return;
    }
    if (Array.isArray(item)) {
      for (const child of item) visit(child, conditionalParent);
      return;
    }
    if (typeof item !== "object") return;

    const obj = /** @type {Record<string, unknown>} */ (item);
    if (typeof obj.special === "string" && obj.special.trim()) {
      customParts.push(obj.special.trim());
    }
    const isCond = conditionalParent || Boolean(obj.cond);
    const nested = obj.conditions ?? obj.conditionImmune;
    if (nested !== undefined) {
      if (isCond) {
        const inner = Array.isArray(nested)
          ? nested.filter(x => typeof x === "string").join(", ")
          : String(nested);
        const note = typeof obj.note === "string" ? obj.note.trim() : "";
        customParts.push([inner, note].filter(Boolean).join(" ").trim());
      } else {
        visit(nested, false);
      }
    }
  };

  if (Array.isArray(rawList)) {
    for (const item of rawList) visit(item, false);
  }

  return { value: [...values], custom: stripTags(customParts.filter(Boolean).join("; ")) };
}

/**
 * Parse `languagesText[]` onto `traits.languages` including telepathy ranges and `"all"`.
 * @param {unknown[] | undefined} rawList
 * @returns {Dnd5eNpcSystemData["traits"]["languages"]}
 */
function convertLanguages(rawList) {
  const values = new Set();
  /** @type {string[]} */
  const customParts = [];
  let telepathyFt = 0;

  if (Array.isArray(rawList)) {
    for (const rawItem of rawList) {
      if (typeof rawItem !== "string") continue;
      const trimmed = rawItem.trim();
      if (!trimmed) continue;

      const mTelepathy = /\btelepathy\s+(\d+)\s*ft/i.exec(trimmed)
        ?? /心灵感应\s*(\d+)\s*(?:英?尺|ft\.?)/i.exec(trimmed);
      if (mTelepathy) {
        telepathyFt = Math.max(telepathyFt, Number(mTelepathy[1]));
      }

      const lower = trimmed.toLowerCase();
      if (lower === "all" || trimmed === "所有" || trimmed === "全部" || trimmed === "所有语言" || trimmed === "全部语言") {
        for (const langVal of Object.values(LANGUAGE_MAP)) values.add(langVal);
        continue;
      }

      const mapped = LANGUAGE_MAP[lower] ?? ZH_LANGUAGE_MAP[/** @type {keyof typeof ZH_LANGUAGE_MAP} */ (trimmed)];
      if (mapped) {
        values.add(mapped);
      } else if (!mTelepathy) {
        customParts.push(trimmed);
      }
    }
  }

  /** @type {Dnd5eNpcSystemData["traits"]["languages"]} */
  const out = {
    value: [...values],
    custom: stripTags(customParts.join("; ")),
  };
  if (telepathyFt > 0) {
    out.communication = { telepathy: { value: telepathyFt, units: "ft" } };
  }
  return out;
}

/**
 * Resolve creature size code (`"medium"`, `"H"`, etc.) and prototype token dimensions.
 * @param {Record<string, any>} stats
 * @returns {{ size: string, tokenDim: number }}
 */
function convertSize(stats) {
  const rawSizes = Array.isArray(stats.sizes)
    ? stats.sizes
    : (typeof stats.sizes === "string" ? [stats.sizes] : []);
  for (const s of rawSizes) {
    if (typeof s !== "string") continue;
    const trimmed = s.trim();
    const hit = SIZE_MAP[trimmed.toLowerCase()] ?? SIZE_MAP[trimmed.toUpperCase()];
    if (hit) return hit;
  }
  return SIZE_MAP.M;
}

/**
 * Parse `5etools-uni` `stats.creatureType` into `details.type`.
 * @param {Record<string, any>} stats
 * @returns {{ value: string, subtype: string, swarm: string, custom: string }}
 */
function convertCreatureType(stats) {
  const rawType = stats.creatureType;
  if (!rawType) return { value: "", subtype: "", swarm: "", custom: "" };
  if (typeof rawType === "string") {
    const clean = rawType.trim().toLowerCase();
    return STANDARD_MONSTER_TYPES.has(clean)
      ? { value: clean, subtype: "", swarm: "", custom: "" }
      : { value: "", subtype: "", swarm: "", custom: rawType.trim() };
  }
  if (typeof rawType !== "object" || Array.isArray(rawType)) {
    return { value: "", subtype: "", swarm: "", custom: "" };
  }

  const primary = rawType.primary;
  let value = "";
  let custom = "";
  if (typeof primary === "string") {
    const clean = primary.trim().toLowerCase();
    if (STANDARD_MONSTER_TYPES.has(clean)) value = clean;
    else custom = primary.trim();
  } else if (primary && typeof primary === "object" && !Array.isArray(primary)) {
    const chooseList = Array.isArray(/** @type {Record<string, unknown>} */ (primary).choose)
      ? /** @type {unknown[]} */ (/** @type {Record<string, unknown>} */ (primary).choose).filter(x => typeof x === "string")
      : [];
    if (chooseList.length) {
      const firstClean = String(chooseList[0]).trim().toLowerCase();
      if (STANDARD_MONSTER_TYPES.has(firstClean)) value = firstClean;
      custom = chooseList.join(" / ");
    }
  }

  const tags = Array.isArray(rawType.tags) ? rawType.tags : [];
  const subtype = tags
    .map((/** @type {unknown} */ tag) => {
      if (typeof tag === "string") return tag.trim();
      if (tag && typeof tag === "object" && !Array.isArray(tag)) {
        const obj = /** @type {Record<string, unknown>} */ (tag);
        const baseTag = typeof obj.tag === "string" ? obj.tag.trim() : "";
        const prefix = typeof obj.prefix === "string" ? obj.prefix.trim() : "";
        return [prefix, baseTag].filter(Boolean).join(" ");
      }
      return "";
    })
    .filter(Boolean)
    .join(", ");

  const swarmSizeRaw = typeof rawType.swarmSize === "string" ? rawType.swarmSize.trim() : "";
  const swarmHit = swarmSizeRaw ? (SIZE_MAP[swarmSizeRaw.toLowerCase()] ?? SIZE_MAP[swarmSizeRaw.toUpperCase()]) : null;
  const swarm = swarmHit ? swarmHit.size : "";

  return { value, subtype, swarm, custom };
}

/**
 * Format `stats.alignment[]` into localized alignment text.
 * @param {Record<string, any>} stats
 * @param {"en" | "zh"} lang
 * @returns {string}
 */
function formatAlignmentSide(stats, lang) {
  const raw = stats.alignment;
  if (!Array.isArray(raw) || raw.length === 0) return "";

  /** @param {unknown[]} codes */
  const mapCodes = codes => {
    const tokens = codes
      .map(c => {
        if (typeof c !== "string") return "";
        const code = c.trim().toUpperCase();
        return Object.hasOwn(EXTENDED_ALIGNMENT_LABELS, code)
          ? EXTENDED_ALIGNMENT_LABELS[/** @type {keyof typeof EXTENDED_ALIGNMENT_LABELS} */ (code)][lang]
          : c;
      })
      .filter(Boolean);
    return lang === "zh" ? tokens.join("") : tokens.join(" ");
  };

  if (raw.every(item => typeof item === "string")) return mapCodes(raw);

  /** @type {string[]} */
  const parts = [];
  for (const item of raw) {
    if (typeof item === "string") {
      parts.push(mapCodes([item]));
    } else if (item && typeof item === "object" && !Array.isArray(item)) {
      const obj = /** @type {Record<string, unknown>} */ (item);
      if (typeof obj.special === "string" && obj.special.trim()) {
        parts.push(obj.special.trim());
      } else if (Array.isArray(obj.alignment)) {
        const base = mapCodes(obj.alignment);
        if (typeof obj.chance === "number") parts.push(`${base} (${obj.chance}%)`);
        else if (base) parts.push(base);
      }
    }
  }
  return parts.join(lang === "zh" ? " 或 " : " or ");
}

/**
 * Render one language side of monster biography (`legendaryGroup` lair/regional/mythic sections + headers).
 * @param {UniLocalizedText | null | undefined} textSide
 * @param {UniLocalizedText | null | undefined} lgTextSide
 * @param {string} actionNote
 * @param {"en" | "zh"} lang
 * @returns {string}
 */
function renderBiographySide(textSide, lgTextSide, actionNote, lang) {
  /** @type {string[]} */
  const parts = [];
  const headings = lang === "zh"
    ? { legendary: "传奇动作", mythic: "神话动作", lair: "巢穴动作", regional: "区域效应", note: "动作附注" }
    : { legendary: "Legendary Actions", mythic: "Mythic Actions", lair: "Lair Actions", regional: "Regional Effects", note: "Action Note" };

  if (actionNote) {
    parts.push(`<p><strong>${headings.note}:</strong> ${escapeHtml(stripTags(actionNote))}</p>`);
  }
  if (Array.isArray(textSide?.legendaryHeader) && textSide.legendaryHeader.length > 0) {
    parts.push(`<h3>${headings.legendary}</h3>${renderAstBlocks(textSide.legendaryHeader, { headingLevel: 4, lang })}`);
  }
  if (Array.isArray(textSide?.mythicHeader) && textSide.mythicHeader.length > 0) {
    parts.push(`<h3>${headings.mythic}</h3>${renderAstBlocks(textSide.mythicHeader, { headingLevel: 4, lang })}`);
  }
  if (lgTextSide) {
    if (Array.isArray(lgTextSide.lairActions) && lgTextSide.lairActions.length > 0) {
      parts.push(`<h3>${headings.lair}</h3>${renderAstBlocks(lgTextSide.lairActions, { headingLevel: 4, lang })}`);
    }
    if (Array.isArray(lgTextSide.regionalEffects) && lgTextSide.regionalEffects.length > 0) {
      parts.push(`<h3>${headings.regional}</h3>${renderAstBlocks(lgTextSide.regionalEffects, { headingLevel: 4, lang })}`);
    }
    if (Array.isArray(lgTextSide.mythicEncounter) && lgTextSide.mythicEncounter.length > 0) {
      parts.push(`<h3>${headings.mythic}</h3>${renderAstBlocks(lgTextSide.mythicEncounter, { headingLevel: 4, lang })}`);
    }
  }
  return parts.join("");
}

/**
 * Convert a `5etools-uni` `MonsterShardRecord` into a native Foundry V13 / `dnd5e` `5.3.x` NPC actor document.
 * Pure domain function with zero Node or Foundry global dependencies.
 * @param {MonsterShardRecord} record
 * @param {MonsterConversionOptions} options
 * @returns {MonsterConversionResult}
 */
export function convertMonsterRecord(record, options) {
  if (!record || typeof record !== "object" || !record.identity || !record.uni) {
    throw new Error("convertMonsterRecord requires a valid MonsterShardRecord with identity and uni.");
  }
  const snapshotId = typeof options?.snapshotId === "string" ? options.snapshotId.trim() : "";
  if (!snapshotId) {
    throw new Error("convertMonsterRecord requires a non-empty options.snapshotId.");
  }

  const uni = record.uni;
  const stats = uni.stats ?? {};
  const enText = uni.text?.en ?? null;
  const zhText = uni.text?.zh ?? null;
  if (!enText && !zhText) {
    throw new Error(`Monster "${record.identity.key}" has neither English nor Chinese text.`);
  }

  const nameMode = options.nameMode ?? "zh";
  const descriptionLanguage = sourceLanguage(uni.text, options.descriptionLanguage);
  const defaultImg = typeof options.defaultImg === "string" && options.defaultImg.trim()
    ? options.defaultImg.trim()
    : DEFAULT_MONSTER_IMG;

  /** @type {ConversionNotice[]} */
  const warnings = [];
  /** @type {string[]} */
  const degradationReasons = [];
  let degraded = false;

  const displayName = formatMonsterDisplayName({
    englishName: record.identity.englishName,
    chineseName: record.identity.chineseName,
    nameMode,
  }) || enText?.name || zhText?.name || "";

  const sourceMeta = convertSourceMeta(record.identity, uni);
  const cr = parseChallengeRating(stats.cr, warnings);
  const pb = computeProficiencyBonus(cr);
  const { abilities, rawScores } = convertAbilities(stats, pb, warnings);
  const skills = convertSkills(stats, abilities, pb);

  const ac = convertArmorClass(stats, rawScores, warnings);
  const hpObj = stats.hp && typeof stats.hp === "object" ? stats.hp : null;
  let hpMax = typeof hpObj?.average === "number" && Number.isFinite(hpObj.average) ? Math.max(0, Math.round(hpObj.average)) : 10;
  if (!hpObj || typeof hpObj.average !== "number") {
    if (hpObj?.special && typeof hpObj.special === "string") {
      warnings.push(conversionNotice("monster-hp-special", { value: hpObj.special }));
    } else {
      warnings.push(conversionNotice("monster-hp-missing"));
    }
  }
  const hpFormula = typeof hpObj?.formula === "string" && hpObj.formula.trim()
    ? substituteFoundryTokens(hpObj.formula.trim(), { isSpell: false })
    : "";

  const dexMod = abilityMod(abilities.dex?.value ?? 10);
  let initBonus = "";
  const rawInit = /** @type {unknown} */ (stats.initiative);
  if (typeof rawInit === "number" && Number.isFinite(rawInit)) {
    initBonus = formatResidualBonus(rawInit - dexMod);
  } else if (rawInit && typeof rawInit === "object" && !Array.isArray(rawInit)) {
    const initObj = /** @type {Record<string, unknown>} */ (rawInit);
    if (typeof initObj.initiative === "number" && Number.isFinite(initObj.initiative)) {
      initBonus = formatResidualBonus(initObj.initiative - dexMod);
    } else if (typeof initObj.proficiency === "number" && Number.isFinite(initObj.proficiency)) {
      initBonus = formatResidualBonus(initObj.proficiency * pb);
    }
  }

  const movement = convertMovement(stats);
  const senses = convertSenses(stats);
  const concentration = convertConcentrationAttributes(enText ?? zhText);
  const sizeInfo = convertSize(stats);
  const di = convertDamageTraits(stats.immunities);
  const dr = convertDamageTraits(stats.resistances);
  const dv = convertDamageTraits(stats.vulnerabilities);
  const ci = convertConditionImmunities(stats.conditionImmunities);
  const languagesList = Array.isArray(enText?.languagesText) && enText.languagesText.length > 0
    ? enText.languagesText
    : zhText?.languagesText;
  const languages = convertLanguages(languagesList);
  const creatureType = convertCreatureType(stats);

  const enAlign = formatAlignmentSide(stats, "en");
  const zhAlign = formatAlignmentSide(stats, "zh");
  const alignment = descriptionLanguage === "en"
    ? (enAlign || zhAlign)
    : (descriptionLanguage === "bilingual" && zhAlign && enAlign && zhAlign !== enAlign
      ? `${zhAlign} (${enAlign})`
      : (zhAlign || enAlign));

  const embedded = buildMonsterEmbeddedItems(record, {
    canonicalKey: record.identity.key,
    nameMode,
    descriptionLanguage,
    sourceMeta,
    abilities: rawScores,
    pb,
  });
  warnings.push(...embedded.warnings);
  if (embedded.degraded) degraded = true;

  const scData = extractSpellcastingData(uni);
  const hasExplicitLegActions = typeof stats.legendaryActionsCount === "number" && Number.isFinite(stats.legendaryActionsCount);
  const legActMax = hasExplicitLegActions
    ? Math.max(0, Math.trunc(/** @type {number} */ (stats.legendaryActionsCount)))
    : 0;
  const legResMax = embedded.legendaryResistanceMax;

  const rawCrObj = stats.cr && typeof stats.cr === "object" && !Array.isArray(stats.cr)
    ? /** @type {Record<string, unknown>} */ (stats.cr)
    : null;
  const hasLair = Boolean(
    record.legendaryGroup?.text?.en?.lairActions?.length
    || record.legendaryGroup?.text?.zh?.lairActions?.length
    || stats.legendaryActionsLairCount
    || rawCrObj?.lair
    || rawCrObj?.xpLair,
  );

  const rawActionNote = typeof stats.extra?.actionNote === "string" ? stats.extra.actionNote.trim() : "";
  const enBioHtml = enText ? renderBiographySide(enText, record.legendaryGroup?.text?.en, rawActionNote, "en") : "";
  const zhBioHtml = zhText ? renderBiographySide(zhText, record.legendaryGroup?.text?.zh, rawActionNote, "zh") : "";
  const { html: biographyHtml, usedLanguage } = selectBilingualHtml(enBioHtml, zhBioHtml, descriptionLanguage);

  /** @type {Dnd5eNpcSystemData} */
  const system = {
    identifier: buildMonsterIdentifier(record.identity.englishName),
    source: sourceMeta,
    abilities,
    skills,
    attributes: {
      ac,
      hp: { value: hpMax, max: hpMax, temp: 0, formula: hpFormula },
      init: { ability: "", bonus: initBonus },
      movement,
      senses,
      spellcasting: scData.ability,
      spell: { level: scData.spellLevel },
      ...(concentration ? { concentration } : {}),
    },
    details: {
      type: creatureType,
      alignment,
      cr,
      spellLevel: scData.spellLevel,
      biography: { value: biographyHtml, public: "" },
    },
    traits: {
      size: sizeInfo.size,
      di,
      dr,
      dv,
      ci,
      languages,
    },
    resources: {
      legact: { value: legActMax, max: legActMax, spent: 0 },
      legres: { value: legResMax, max: legResMax, spent: 0 },
      lair: { value: hasLair, initiative: hasLair ? 20 : null, inside: false },
    },
    spells: scData.slots,
  };

  /** @type {Dnd5eNpcDocumentData["prototypeToken"]} */
  const prototypeToken = {
    name: displayName,
    width: sizeInfo.tokenDim,
    height: sizeInfo.tokenDim,
    texture: { src: defaultImg },
    actorLink: false,
    disposition: -1,
  };

  const resolvedMonsterAuto = resolveEffectiveAutomation({
    prop: "monster",
    source: record.identity.source,
    englishName: record.identity.englishName,
    chineseName: record.identity.chineseName,
    library: record.identity.library,
    recordSideData: record.sideData,
    recordRecipe: record.recipe,
    extraRecipes: options.extraRecipes,
    context: { isSpell: false },
  });
  warnings.push(...resolvedMonsterAuto.warnings);
  const effectiveSideData = /** @type {import('../../../types/fiveetools.d.ts').Raw5etoolsSideDataMonster | null} */ (
    resolvedMonsterAuto.sideData
  );

  const { actorImg, actorEffects, extraActorFlags, appliedSideData } = applyMonsterSideData({
    sideData: effectiveSideData,
    canonicalKey: record.identity.key,
    displayName,
    defaultImg,
    sourceMeta,
    system,
    prototypeToken,
    items: embedded.items,
    warnings,
    rulesEdition: record.identity.rulesEdition,
    locale: resolveAutomationLocale(usedLanguage),
    parentEnglishName: record.identity.englishName,
    parentDisplayName: displayName,
  });

  // Guard against invalid size overrides (e.g. "hu" instead of "huge")
  const sizeAliasMap = { ti: "tiny", small: "sm", medium: "med", large: "lg", hu: "huge", gargantuan: "grg", gr: "grg" };
  if (typeof system.traits.size !== "string" || !VALID_ACTOR_SIZES.has(system.traits.size)) {
    const rawSz = String(system.traits.size ?? "").trim().toLowerCase();
    const mappedSz = sizeAliasMap[/** @type {keyof typeof sizeAliasMap} */ (rawSz)];
    warnings.push(conversionNotice("monster-size-normalized", { size: String(system.traits.size), normalized: mappedSz ?? sizeInfo.size }));
    system.traits.size = mappedSz ?? sizeInfo.size;
  }

  const usedRecipeAutomation = Boolean(resolvedMonsterAuto.usedRecipe);
  /** @type {SpellAutomationSource} */
  const automationSource = usedRecipeAutomation
    ? "recipe"
    : (appliedSideData
      ? "side-data"
      : (enText ? "english-structured" : "chinese-structured"));

  const abMap = stats.abilities && typeof stats.abilities === "object" ? stats.abilities : {};
  const hasLegendaryEntries = Boolean(enText?.legendary?.length || zhText?.legendary?.length);

  /** @type {Dnd5eNpcDocumentData["flags"]} */
  const actorFlags = {
    ...extraActorFlags,
    neptunium: {
      schemaVersion: 1,
      snapshotId,
      key: record.identity.key,
      prop: "monster",
      source: record.identity.source,
      rulesEdition: record.identity.rulesEdition,
      library: record.identity.library,
      pairingStatus: record.pairingStatus,
      englishName: record.identity.englishName,
      chineseName: record.identity.chineseName,
      conversionHash: "",
      textLanguage: usedLanguage,
      missingSourceFields: [
        ...(enText && !enBioHtml ? ["englishBiography"] : []),
        ...(zhText && !zhBioHtml ? ["chineseBiography"] : []),
        ...(!hasExplicitLegActions && hasLegendaryEntries ? ["legendaryActions"] : []),
        ...(cr === null ? ["cr"] : []),
        ...(!sourceMonsterSize(stats.sizes) ? ["size"] : []),
        ...(!creatureType.value && !creatureType.custom ? ["type"] : []),
        ...ABILITY_KEYS.filter(ab => !Number.isFinite(Number(abMap[ab])) || Number(abMap[ab]) < 1),
        ...(!hpObj || hpObj.average == null ? ["hp"] : []),
        ...(stats.ac == null ? ["ac"] : []),
      ],
      automationSource,
      ...(usedRecipeAutomation && resolvedMonsterAuto.recipeId ? { recipeId: resolvedMonsterAuto.recipeId } : {}),
      ...(usedRecipeAutomation && resolvedMonsterAuto.recipeOrigin ? { recipeOrigin: resolvedMonsterAuto.recipeOrigin } : {}),
      degraded,
      degradationReasons,
      srdSourceUuid: null,
    },
  };

  /** @type {Dnd5eNpcDocumentData} */
  const doc = {
    name: displayName,
    type: "npc",
    img: actorImg,
    prototypeToken,
    system,
    items: embedded.items,
    effects: actorEffects,
    flags: actorFlags,
  };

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
    spellReferences: embedded.spellReferences,
    warnings,
    degraded,
    ...converterComposeHints(resolvedMonsterAuto, actorImg, options.defaultImg),
  };
}
