// @ts-check

import {
  ABILITY_KEYS,
  ALIGNMENT_CODE_LABELS,
  DEFAULT_FEAT_IMG,
  DEFAULT_MONSTER_IMG,
  LANGUAGE_MAP,
  SIZE_MAP,
  SKILL_MAP,
  STANDARD_DAMAGE_SET,
  STANDARD_DND5E_CONDITIONS,
  STANDARD_MONSTER_TYPES,
  abilityMod,
  applySystemDotOverrides,
  buildAsciiIdentifier,
  computeConversionHash,
  computeProficiencyBonus,
  convertSourceMeta,
  deterministicFoundryId,
  formatDisplayName,
} from "./conversion-utils.mjs";
import { normalizeKeyPart } from "./identity.mjs";
import {
  buildMonsterEmbeddedItems,
  extractSpellcastingData,
  parseCreatureFeatureUses,
  stripRechargeTag,
} from "./monster-features.mjs";
import { convertSideDataEffects, mergeSideData } from "./side-data.mjs";
import { renderEntries, renderInlineText, selectBilingualHtml, stripTags } from "./text-renderer.mjs";

export { computeProficiencyBonus };

/** @typedef {import('../../../types/fiveetools.d.ts').Raw5etoolsLegendaryGroup} Raw5etoolsLegendaryGroup */
/** @typedef {import('../../../types/fiveetools.d.ts').Raw5etoolsMonster} Raw5etoolsMonster */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eActiveEffectData} Dnd5eActiveEffectData */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eNpcDocumentData} Dnd5eNpcDocumentData */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eNpcSystemData} Dnd5eNpcSystemData */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').MonsterConversionOptions} MonsterConversionOptions */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').MonsterConversionResult} MonsterConversionResult */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellAutomationSource} SpellAutomationSource */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellDisplayNameMode} SpellDisplayNameMode */
/** @typedef {import('../../../types/snapshot.d.ts').MonsterShardRecord} MonsterShardRecord */

const EXTRA_MONSTER_RESERVED = new Set(["monster", "npc", "actor", "creature"]);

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
 * Parse 5etools `cr` (number, `"1/8"`, `"1/4"`, `"1/2"`, numeric string, or `{ cr, lair, coven }`).
 * Returns `null` cleanly for unstated (`"—"`, `"Unknown"`) brew CRs.
 * @param {unknown} rawCr
 * @param {string[]} [warnings]
 * @returns {number | null}
 */
export function parseChallengeRating(rawCr, warnings = []) {
  let target = rawCr;
  if (target && typeof target === "object" && !Array.isArray(target)) {
    target = /** @type {Record<string, unknown>} */ (target).cr;
  }

  if (typeof target === "number") {
    if (Number.isFinite(target) && target >= 0) return target;
    warnings.push(`Invalid numeric challenge rating "${target}"; defaulted to null.`);
    return null;
  }

  if (typeof target !== "string") {
    warnings.push("Monster is missing a numeric challenge rating; defaulted CR to null (PB 2).");
    return null;
  }

  const trimmed = target.trim();
  const lower = trimmed.toLowerCase();
  if (!trimmed || trimmed === "—" || trimmed === "-" || lower === "unknown" || lower === "varies") {
    warnings.push(`Unstated challenge rating "${trimmed || "empty"}"; defaulted CR to null (PB 2).`);
    return null;
  }

  const fracMatch = /^(\d+)\s*\/\s*(\d+)$/.exec(trimmed);
  if (fracMatch) {
    const den = Number(fracMatch[2]);
    if (den > 0) return Number(fracMatch[1]) / den;
  }

  const num = Number(trimmed);
  if (Number.isFinite(num) && num >= 0) return num;

  warnings.push(`Unrecognized challenge rating "${trimmed}"; defaulted CR to null (PB 2).`);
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
  return buildAsciiIdentifier(englishName, EXTRA_MONSTER_RESERVED);
}

/**
 * Convert ability scores and saving throws so Foundry's computed saves match 5etools exactly.
 * @param {Raw5etoolsMonster} monster
 * @param {number} pb
 * @param {string[]} warnings
 * @returns {{
 *   abilities: Dnd5eNpcSystemData["abilities"],
 *   rawScores: Record<string, number>,
 * }}
 */
function convertAbilities(monster, pb, warnings) {
  /** @type {Dnd5eNpcSystemData["abilities"]} */
  const abilities = {};
  /** @type {Record<string, number>} */
  const rawScores = {};
  const saveMap = monster.save && typeof monster.save === "object" ? monster.save : {};

  for (const ab of ABILITY_KEYS) {
    const rawScore = /** @type {unknown} */ (monster[ab]);
    let value = 10;
    if (typeof rawScore === "number" && Number.isFinite(rawScore) && rawScore >= 1) {
      value = Math.trunc(rawScore);
    } else if (rawScore !== undefined && rawScore !== null) {
      const parsed = Number(rawScore);
      if (Number.isFinite(parsed) && parsed >= 1) {
        value = Math.trunc(parsed);
      } else {
        warnings.push(`Ability "${ab}" has invalid value "${String(rawScore)}"; defaulted to 10.`);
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
 * Convert 5etools monster `skill` map so Foundry's computed skill check total matches 5etools.
 * @param {Raw5etoolsMonster} monster
 * @param {Dnd5eNpcSystemData["abilities"]} abilities
 * @param {number} pb
 * @returns {Dnd5eNpcSystemData["skills"]}
 */
function convertSkills(monster, abilities, pb) {
  /** @type {Dnd5eNpcSystemData["skills"]} */
  const out = {};
  const rawSkills = monster.skill && typeof monster.skill === "object" ? monster.skill : {};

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

  if (typeof monster.passive === "number" && Number.isFinite(monster.passive)) {
    const wisMod = abilityMod(abilities.wis?.value ?? 10);
    const prcEntry = out.prc;
    const prcProfBonus = prcEntry ? prcEntry.value * pb : 0;
    const prcCustom = prcEntry?.bonuses.check ? Number(prcEntry.bonuses.check) : 0;
    const expectedPassive = 10 + wisMod + prcProfBonus + (Number.isFinite(prcCustom) ? prcCustom : 0);
    const diff = Math.trunc(monster.passive) - expectedPassive;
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
 * Convert 5etools `ac[]` following Plutonium `ImportListCreature._pImportEntry_getAcMeta` (`Bundle.js:137035..137141`).
 * Supports natural armor (`calc: "natural"`), PB-scaled formulas (`Beast of the Land` -> `13 + @attributes.prof`),
 * and flat fallback without external armor items.
 * @param {Raw5etoolsMonster} monster
 * @param {Record<string, number>} rawScores
 * @param {string[]} warnings
 * @returns {{ calc: string, flat: number | null, formula?: string | null }}
 */
function convertArmorClass(monster, rawScores, warnings) {
  const list = Array.isArray(monster.ac) ? monster.ac : [];
  if (!list.length) {
    warnings.push("Monster is missing numeric AC; defaulted AC to 10.");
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
      const mPb = /^(\d+)\s*(?:\+|plus)\s*PB\b/i.exec(obj.special.trim());
      if (mPb) {
        return { calc: "custom", flat: null, formula: `${mPb[1]} + @attributes.prof` };
      }
      const mStart = /^(\d+)\s*(?:[-+]|plus|minus)/i.exec(obj.special.trim());
      if (mStart) {
        return { calc: "flat", flat: Number(mStart[1]) };
      }
    }

    if (typeof obj.ac === "number" && Number.isFinite(obj.ac)) {
      const acNum = Math.trunc(obj.ac);
      const fromArr = Array.isArray(obj.from) ? obj.from : [];
      if (fromArr.some(it => /^natural armor$/i.test(String(it).trim()))) {
        return { calc: "natural", flat: acNum };
      }
      return { calc: "flat", flat: acNum };
    }
  }

  warnings.push("Monster is missing numeric AC; defaulted AC to 10.");
  return { calc: "flat", flat: 10 };
}

/**
 * Convert 5etools `speed` onto `dnd5e` `attributes.movement` (`DataConverter.getMovement`, `Bundle.js:91744..91893`).
 * Handles boolean `true` speeds (`"equal to walking speed"`), `canHover`, and `speed.alternate` strings.
 * @param {Raw5etoolsMonster} monster
 * @returns {Record<string, unknown>}
 */
function convertMovement(monster) {
  const raw = monster.speed;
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
    if (typeof flyCond === "string" && /\bhover\b/i.test(flyCond)) {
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
 * Parse 5etools `senses` strings into `dnd5e` `attributes.senses`.
 * @param {Raw5etoolsMonster} monster
 * @returns {{ ranges: Record<string, number>, units: string, special: string }}
 */
function convertSenses(monster) {
  /** @type {Record<string, number>} */
  const ranges = {};
  /** @type {string[]} */
  const specialParts = [];
  const rawList = Array.isArray(monster.senses)
    ? monster.senses
    : (typeof monster.senses === "string" ? [monster.senses] : []);

  for (const entry of rawList) {
    if (typeof entry !== "string") continue;
    const trimmed = entry.trim();
    if (!trimmed) continue;
    const match = /^(blindsight|darkvision|tremorsense|truesight)\s+(\d+)\s*ft\.?(?:\s*\(([^)]+)\))?$/i.exec(trimmed);
    if (match) {
      const senseKey = match[1].toLowerCase();
      ranges[senseKey] = Math.max(ranges[senseKey] ?? 0, Number(match[2]));
      if (match[3]) specialParts.push(`${senseKey}: ${match[3].trim()}`);
    } else {
      specialParts.push(trimmed);
    }
  }

  return { ranges, units: "ft", special: specialParts.join("; ") };
}

/**
 * Extract creature concentration limit / roll mode from traits (`ImportListCreature`, `Bundle.js:137000..137029`).
 * @param {Raw5etoolsMonster | null} en
 * @returns {{ limit?: number, roll?: { mode?: number } } | undefined}
 */
function convertConcentrationAttributes(en) {
  if (!en || !Array.isArray(en.trait)) return undefined;
  let concMode = 0;
  let concLimit = 1;

  for (const trait of en.trait) {
    if (!trait || !Array.isArray(trait.entries)) continue;
    for (const rawEntry of trait.entries) {
      if (typeof rawEntry !== "string") continue;
      const clean = stripTags(rawEntry);
      if (!concMode) {
        const mAdv = /has (?<prefixDis>dis)?advantage on\b[^.!?]*\bconcentration/i.exec(clean);
        if (mAdv) {
          concMode = mAdv.groups?.prefixDis ? -1 : 1;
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
 * Parse damage resistance/immunity/vulnerability (`UtilActorsDamageResImmVulnConditionImm`, `Bundle.js:101749..101869`).
 * Nonmagical physical notes (`nonmagical ... aren't silvered/adamantine`) populate `bypasses` + permanent values;
 * conditional `cond: true` without unmagical-attack phrasing (e.g. `from stoneskin`) route safely to `custom`.
 * @param {unknown[] | undefined} rawList
 * @param {"resist" | "immune" | "vulnerable"} nestedField
 * @returns {{ value: string[], custom: string, bypasses: string[] }}
 */
function convertDamageTraits(rawList, nestedField) {
  const values = new Set();
  const bypasses = new Set();
  /** @type {string[]} */
  const customParts = [];
  const physSet = new Set(["bludgeoning", "piercing", "slashing"]);

  /** @param {unknown} item */
  const visit = item => {
    if (!item) return;
    if (typeof item === "string") {
      const clean = item.trim().toLowerCase();
      if (STANDARD_DAMAGE_SET.has(clean)) values.add(clean);
      else if (clean) customParts.push(item.trim());
      return;
    }
    if (Array.isArray(item)) {
      for (const child of item) visit(child);
      return;
    }
    if (typeof item !== "object") return;

    const obj = /** @type {Record<string, unknown>} */ (item);
    if (typeof obj.special === "string" && obj.special.trim()) {
      customParts.push(obj.special.trim());
      return;
    }

    const nested = obj[nestedField];
    const note = typeof obj.note === "string" ? obj.note.trim() : "";
    const preNote = typeof obj.preNote === "string" ? obj.preNote.trim() : "";

    if (
      Array.isArray(nested)
      && nested.every(x => typeof x === "string" && physSet.has(x.toLowerCase()))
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
        for (const sub of nested) values.add(String(sub).toLowerCase());
        return;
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
    custom: customParts.filter(Boolean).join("; "),
    bypasses: [...bypasses],
  };
}

/**
 * Parse 5etools `conditionImmune[]` into Foundry `traits.ci`.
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
      const clean = item.trim().toLowerCase();
      if (!conditionalParent && STANDARD_DND5E_CONDITIONS.has(clean)) values.add(clean);
      else if (clean) customParts.push(item.trim());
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
    if (obj.conditionImmune !== undefined) {
      if (isCond) {
        const inner = Array.isArray(obj.conditionImmune)
          ? obj.conditionImmune.filter(x => typeof x === "string").join(", ")
          : String(obj.conditionImmune);
        const note = typeof obj.note === "string" ? obj.note.trim() : "";
        customParts.push([inner, note].filter(Boolean).join(" ").trim());
      } else {
        visit(obj.conditionImmune, false);
      }
    }
  };

  if (Array.isArray(rawList)) {
    for (const item of rawList) visit(item, false);
  }

  return { value: [...values], custom: customParts.filter(Boolean).join("; ") };
}

/**
 * Parse 5etools `languages[]` onto `traits.languages` including telepathy ranges and `"all"`.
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

      const mTelepathy = /\btelepathy\s+(\d+)\s*ft/i.exec(trimmed);
      if (mTelepathy) {
        telepathyFt = Math.max(telepathyFt, Number(mTelepathy[1]));
      }

      const lower = trimmed.toLowerCase();
      if (lower === "all") {
        for (const langVal of Object.values(LANGUAGE_MAP)) values.add(langVal);
        continue;
      }

      const mapped = LANGUAGE_MAP[lower];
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
    custom: customParts.join("; "),
  };
  if (telepathyFt > 0) {
    out.communication = { telepathy: { value: telepathyFt, units: "ft" } };
  }
  return out;
}

/**
 * Resolve creature size code (`"M"`, `"H"`, etc.) and prototype token dimensions.
 * @param {Raw5etoolsMonster} monster
 * @returns {{ size: string, tokenDim: number }}
 */
function convertSize(monster) {
  const rawSizes = Array.isArray(monster.size)
    ? monster.size
    : (typeof monster.size === "string" ? [monster.size] : []);
  for (const s of rawSizes) {
    if (typeof s !== "string") continue;
    const hit = SIZE_MAP[s.trim().toUpperCase()];
    if (hit) return hit;
  }
  return SIZE_MAP.M;
}

/**
 * Parse 5etools `type` into `details.type`.
 * @param {Raw5etoolsMonster} monster
 * @returns {{ value: string, subtype: string, swarm: string, custom: string }}
 */
function convertCreatureType(monster) {
  const rawType = monster.type;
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

  const typeField = rawType.type;
  let value = "";
  let custom = "";
  if (typeof typeField === "string") {
    const clean = typeField.trim().toLowerCase();
    if (STANDARD_MONSTER_TYPES.has(clean)) value = clean;
    else custom = typeField.trim();
  } else if (typeField && typeof typeField === "object" && !Array.isArray(typeField)) {
    const chooseList = Array.isArray(/** @type {Record<string, unknown>} */ (typeField).choose)
      ? /** @type {unknown[]} */ (/** @type {Record<string, unknown>} */ (typeField).choose).filter(x => typeof x === "string")
      : [];
    if (chooseList.length) {
      const firstClean = String(chooseList[0]).trim().toLowerCase();
      if (STANDARD_MONSTER_TYPES.has(firstClean)) value = firstClean;
      custom = chooseList.join(" / ");
    }
  }

  const tags = Array.isArray(rawType.tags) ? rawType.tags : [];
  const subtype = tags
    .map(tag => {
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

  const swarmSizeCode = typeof rawType.swarmSize === "string" ? rawType.swarmSize.trim().toUpperCase() : "";
  const swarm = swarmSizeCode && SIZE_MAP[swarmSizeCode] ? SIZE_MAP[swarmSizeCode].size : "";

  return { value, subtype, swarm, custom };
}

/**
 * Format 5etools `alignment[]` array into localized alignment text.
 * @param {Raw5etoolsMonster} monster
 * @param {"en" | "zh"} lang
 * @returns {string}
 */
function formatAlignmentSide(monster, lang) {
  const raw = monster.alignment;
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
 * @param {Raw5etoolsMonster | null | undefined} monster
 * @param {Raw5etoolsLegendaryGroup | null | undefined} lg
 * @param {"en" | "zh"} lang
 * @returns {string}
 */
function renderBiographySide(monster, lg, lang) {
  /** @type {string[]} */
  const parts = [];
  const headings = lang === "zh"
    ? { legendary: "传奇动作", mythic: "神话动作", lair: "巢穴动作", regional: "区域效应", note: "动作附注" }
    : { legendary: "Legendary Actions", mythic: "Mythic Actions", lair: "Lair Actions", regional: "Regional Effects", note: "Action Note" };

  if (monster?.actionNote && typeof monster.actionNote === "string" && monster.actionNote.trim()) {
    parts.push(`<p><strong>${headings.note}:</strong> ${renderInlineText(monster.actionNote.trim(), { lang })}</p>`);
  }
  if (Array.isArray(monster?.legendaryHeader) && monster.legendaryHeader.length > 0) {
    parts.push(`<h3>${headings.legendary}</h3>${renderEntries(monster.legendaryHeader, { headingLevel: 4, lang })}`);
  }
  if (Array.isArray(monster?.mythicHeader) && monster.mythicHeader.length > 0) {
    parts.push(`<h3>${headings.mythic}</h3>${renderEntries(monster.mythicHeader, { headingLevel: 4, lang })}`);
  }
  if (lg) {
    if (Array.isArray(lg.lairActions) && lg.lairActions.length > 0) {
      parts.push(`<h3>${headings.lair}</h3>${renderEntries(lg.lairActions, { headingLevel: 4, lang })}`);
    }
    if (Array.isArray(lg.regionalEffects) && lg.regionalEffects.length > 0) {
      parts.push(`<h3>${headings.regional}</h3>${renderEntries(lg.regionalEffects, { headingLevel: 4, lang })}`);
    }
    if (Array.isArray(lg.mythicEncounter) && lg.mythicEncounter.length > 0) {
      parts.push(`<h3>${headings.mythic}</h3>${renderEntries(lg.mythicEncounter, { headingLevel: 4, lang })}`);
    }
  }
  return parts.join("");
}

/**
 * Convert a paired `MonsterShardRecord` into a native Foundry V13 / `dnd5e` `5.3.x` NPC actor document.
 * Pure domain function with zero Node or Foundry global dependencies.
 * @param {MonsterShardRecord} record
 * @param {MonsterConversionOptions} options
 * @returns {MonsterConversionResult}
 */
export function convertMonsterRecord(record, options) {
  if (!record || typeof record !== "object" || !record.identity) {
    throw new Error("convertMonsterRecord requires a valid MonsterShardRecord with identity.");
  }
  const snapshotId = typeof options?.snapshotId === "string" ? options.snapshotId.trim() : "";
  if (!snapshotId) {
    throw new Error("convertMonsterRecord requires a non-empty options.snapshotId.");
  }

  const structuralMonster = record.english ?? record.chinese;
  if (!structuralMonster || typeof structuralMonster !== "object") {
    throw new Error(`Monster "${record.identity.key}" has neither English nor Chinese data.`);
  }

  const nameMode = options.nameMode ?? "zh";
  const descriptionLanguage = options.descriptionLanguage ?? "zh";
  const defaultImg = typeof options.defaultImg === "string" && options.defaultImg.trim()
    ? options.defaultImg.trim()
    : DEFAULT_MONSTER_IMG;

  /** @type {string[]} */
  const warnings = [];
  /** @type {string[]} */
  const degradationReasons = [];
  let degraded = !record.english;

  if (!record.english) {
    degradationReasons.push("zh-only");
    warnings.push("Monster lacks an English upstream statblock; combat item rules are parsed conservatively from explicit tags.");
  }

  const displayName = formatMonsterDisplayName({
    englishName: record.identity.englishName,
    chineseName: record.identity.chineseName,
    nameMode,
  }) || structuralMonster.name || "Unnamed Monster";

  const sourceMeta = convertSourceMeta(record.identity, structuralMonster);
  const cr = parseChallengeRating(structuralMonster.cr, warnings);
  const pb = computeProficiencyBonus(cr);
  const { abilities, rawScores } = convertAbilities(structuralMonster, pb, warnings);
  const skills = convertSkills(structuralMonster, abilities, pb);

  const ac = convertArmorClass(structuralMonster, rawScores, warnings);
  const hpObj = structuralMonster.hp && typeof structuralMonster.hp === "object" ? structuralMonster.hp : null;
  let hpMax = typeof hpObj?.average === "number" && Number.isFinite(hpObj.average) ? Math.max(0, Math.round(hpObj.average)) : 10;
  if (!hpObj || typeof hpObj.average !== "number") {
    if (hpObj?.special && typeof hpObj.special === "string") {
      warnings.push(`Monster HP uses special value "${hpObj.special}"; defaulted HP max to 10.`);
    } else {
      warnings.push("Monster is missing numeric average HP; defaulted HP max to 10.");
    }
  }
  const hpFormula = typeof hpObj?.formula === "string" ? hpObj.formula.trim() : "";

  const dexMod = abilityMod(abilities.dex?.value ?? 10);
  let initBonus = "";
  const rawInit = /** @type {unknown} */ (structuralMonster.initiative);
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

  const movement = convertMovement(structuralMonster);
  const senses = convertSenses(structuralMonster);
  const concentration = convertConcentrationAttributes(record.english);
  const sizeInfo = convertSize(structuralMonster);
  const di = convertDamageTraits(structuralMonster.immune, "immune");
  const dr = convertDamageTraits(structuralMonster.resist, "resist");
  const dv = convertDamageTraits(structuralMonster.vulnerable, "vulnerable");
  const ci = convertConditionImmunities(structuralMonster.conditionImmune);
  const languages = convertLanguages(structuralMonster.languages);
  const creatureType = convertCreatureType(structuralMonster);

  const enAlign = record.english ? formatAlignmentSide(record.english, "en") : "";
  const zhAlign = record.chinese ? formatAlignmentSide(record.chinese, "zh") : "";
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

  const scData = extractSpellcastingData(structuralMonster);
  const hasExplicitLegActions = typeof structuralMonster.legendaryActions === "number" && Number.isFinite(structuralMonster.legendaryActions);
  const legActMax = hasExplicitLegActions
    ? Math.max(0, Math.trunc(/** @type {number} */ (structuralMonster.legendaryActions)))
    : (Array.isArray(structuralMonster.legendary) && structuralMonster.legendary.length > 0 ? 3 : 0);
  const legResMax = embedded.legendaryResistanceMax;

  const rawCrObj = structuralMonster.cr && typeof structuralMonster.cr === "object" && !Array.isArray(structuralMonster.cr)
    ? /** @type {Record<string, unknown>} */ (structuralMonster.cr)
    : null;
  const hasLair = Boolean(
    record.legendaryGroup?.english?.lairActions?.length
    || record.legendaryGroup?.chinese?.lairActions?.length
    || structuralMonster.legendaryActionsLair
    || rawCrObj?.lair
    || rawCrObj?.xpLair,
  );

  const enBioHtml = renderBiographySide(record.english, record.legendaryGroup?.english, "en");
  const zhBioHtml = renderBiographySide(record.chinese, record.legendaryGroup?.chinese, "zh");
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

  const actorImg = typeof record.sideData?.img === "string" && record.sideData.img.trim()
    ? record.sideData.img.trim()
    : defaultImg;

  /** @type {Dnd5eNpcDocumentData["prototypeToken"]} */
  const prototypeToken = {
    name: displayName,
    width: sizeInfo.tokenDim,
    height: sizeInfo.tokenDim,
    texture: { src: actorImg },
    actorLink: false,
    disposition: -1,
  };

  /** @type {Dnd5eActiveEffectData[]} */
  let actorEffects = [];
  /** @type {Record<string, unknown>} */
  const extraActorFlags = {};
  let appliedSideData = actorImg !== defaultImg;

  if (record.sideData && typeof record.sideData === "object") {
    if (record.sideData.system && typeof record.sideData.system === "object" && !Array.isArray(record.sideData.system)) {
      applySystemDotOverrides(/** @type {Record<string, unknown>} */ (/** @type {unknown} */ (system)), record.sideData.system);
      appliedSideData = true;
    }
    if (record.sideData.prototypeToken && typeof record.sideData.prototypeToken === "object") {
      Object.assign(prototypeToken, structuredClone(record.sideData.prototypeToken), { name: displayName });
      appliedSideData = true;
    }
    if (Array.isArray(record.sideData.effects) && record.sideData.effects.length > 0) {
      actorEffects = convertSideDataEffects(
        /** @type {unknown[]} */ (record.sideData.effects),
        record.identity.key,
        warnings,
        actorImg,
      ).effects;
      if (actorEffects.length > 0) appliedSideData = true;
    }
    if (Array.isArray(record.sideData.items) && record.sideData.items.length > 0) {
      for (let idx = 0; idx < record.sideData.items.length; idx += 1) {
        const rawSideItem = record.sideData.items[idx];
        if (!rawSideItem || typeof rawSideItem !== "object" || Array.isArray(rawSideItem)) continue;
        const sideItem = /** @type {Record<string, unknown>} */ (rawSideItem);
        const rawSideName = typeof sideItem.name === "string" ? sideItem.name.trim() : "";
        const cleanSideName = parseCreatureFeatureUses(rawSideName).cleanName || stripRechargeTag(rawSideName);
        const targetKeys = new Set([normalizeKeyPart(rawSideName), normalizeKeyPart(cleanSideName)]);
        targetKeys.delete("");

        const matchedItem = targetKeys.size > 0
          ? embedded.items.find(candidate => {
              const np = /** @type {Record<string, unknown> | undefined} */ (candidate.flags?.neptunium);
              const candidateNames = [
                np?.englishName,
                np?.rawEnglishName,
                np?.chineseName,
                candidate.name,
              ];
              return candidateNames.some(n => typeof n === "string" && targetKeys.has(normalizeKeyPart(n)));
            })
          : undefined;

        if (matchedItem) {
          if (typeof sideItem.img === "string" && sideItem.img.trim()) {
            matchedItem.img = sideItem.img.trim();
          }
          if (typeof sideItem.type === "string" && sideItem.type.trim()) {
            matchedItem.type = sideItem.type.trim();
          }
          const existingActs = /** @type {Record<string, import('../../../types/foundry-dnd5e.d.ts').Dnd5eActivity>} */ (
            matchedItem.system.activities && typeof matchedItem.system.activities === "object" && !Array.isArray(matchedItem.system.activities)
              ? matchedItem.system.activities
              : {}
          );
          const firstAct = Object.values(existingActs)[0];
          const baseActivation = firstAct?.activation
            ? {
                type: firstAct.activation.type || "action",
                value: firstAct.activation.value ?? 1,
                condition: firstAct.activation.condition || "",
              }
            : { type: "action", value: 1, condition: "" };

          const mergedItem = mergeSideData({
            system: matchedItem.system,
            generatedActivities: existingActs,
            generatedEffects: matchedItem.effects,
            sideData: sideItem,
            canonicalKey: `${record.identity.key}|item|${matchedItem._id}`,
            level: 0,
            activation: baseActivation,
            warnings,
            fallbackImg: matchedItem.img,
            defaultSpellSlot: false,
          });
          matchedItem.system.activities = mergedItem.activities;
          matchedItem.effects = mergedItem.effects;
          if (mergedItem.riders) {
            const prevDnd5e = matchedItem.flags.dnd5e && typeof matchedItem.flags.dnd5e === "object"
              ? /** @type {Record<string, unknown>} */ (matchedItem.flags.dnd5e)
              : {};
            matchedItem.flags.dnd5e = { ...prevDnd5e, riders: mergedItem.riders };
          }
          if (sideItem.flags && typeof sideItem.flags === "object" && !Array.isArray(sideItem.flags)) {
            for (const [ns, val] of Object.entries(sideItem.flags)) {
              if (ns === "neptunium" || !val || typeof val !== "object") continue;
              matchedItem.flags[ns] = structuredClone(val);
            }
          }
          appliedSideData = true;
        } else {
          const fallbackName = cleanSideName || rawSideName || `Item ${idx + 1}`;
          const newItemId = deterministicFoundryId(`${record.identity.key}|side-item|${idx}|${fallbackName}`);
          const newItemImg = typeof sideItem.img === "string" && sideItem.img.trim() ? sideItem.img.trim() : DEFAULT_FEAT_IMG;
          const newItemType = typeof sideItem.type === "string" && sideItem.type.trim() ? sideItem.type.trim() : "feat";
          /** @type {Record<string, unknown>} */
          const newSystem = {
            identifier: buildAsciiIdentifier(cleanSideName || rawSideName),
            source: structuredClone(sourceMeta),
            description: { value: "", chat: "" },
            uses: { spent: 0, max: "", recovery: [] },
            activities: {},
          };
          const mergedNew = mergeSideData({
            system: newSystem,
            generatedActivities: {},
            generatedEffects: [],
            sideData: sideItem,
            canonicalKey: `${record.identity.key}|item|${newItemId}`,
            level: 0,
            activation: { type: "action", value: 1, condition: "" },
            warnings,
            fallbackImg: newItemImg,
            defaultSpellSlot: false,
          });
          newSystem.activities = mergedNew.activities;
          /** @type {Record<string, unknown>} */
          const newFlags = {
            neptunium: {
              section: "side-data",
              englishName: cleanSideName || rawSideName || null,
              chineseName: null,
            },
          };
          if (mergedNew.riders) {
            newFlags.dnd5e = { riders: mergedNew.riders };
          }
          if (sideItem.flags && typeof sideItem.flags === "object" && !Array.isArray(sideItem.flags)) {
            for (const [ns, val] of Object.entries(sideItem.flags)) {
              if (ns === "neptunium" || !val || typeof val !== "object") continue;
              newFlags[ns] = structuredClone(val);
            }
          }
          embedded.items.push({
            _id: newItemId,
            name: fallbackName,
            type: newItemType,
            img: newItemImg,
            system: newSystem,
            effects: mergedNew.effects,
            flags: newFlags,
          });
          appliedSideData = true;
        }
      }
    }
    if (record.sideData.flags && typeof record.sideData.flags === "object" && !Array.isArray(record.sideData.flags)) {
      for (const [ns, val] of Object.entries(record.sideData.flags)) {
        if (ns === "neptunium" || !val || typeof val !== "object") continue;
        extraActorFlags[ns] = structuredClone(val);
        appliedSideData = true;
      }
    }
  }

  /** @type {SpellAutomationSource} */
  const automationSource = degraded
    ? "zh-degraded"
    : (appliedSideData ? "side-data" : "english-structured");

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
      textLanguage: biographyHtml ? usedLanguage : descriptionLanguage,
      automationSource,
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
  };
}
