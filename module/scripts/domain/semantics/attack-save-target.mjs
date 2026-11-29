// @ts-check

import {
  ABILITY_CODE_MAP,
  STANDARD_DND5E_CONDITIONS,
  flattenEntryStrings,
  flattenEntryText,
  textToNumber,
} from "../conversion-utils.mjs";
import { stripTags } from "../text-renderer.mjs";

/** @typedef {import('../../../../types/rule-semantics.d.ts').AbilityCode} AbilityCode */
/** @typedef {import('../../../../types/rule-semantics.d.ts').AttackHeaderIr} AttackHeaderIr */
/** @typedef {import('../../../../types/rule-semantics.d.ts').AttackHitSpecIr} AttackHitSpecIr */
/** @typedef {import('../../../../types/rule-semantics.d.ts').SaveDcSpecIr} SaveDcSpecIr */
/** @typedef {import('../../../../types/rule-semantics.d.ts').SavingThrowIr} SavingThrowIr */
/** @typedef {import('../../../../types/rule-semantics.d.ts').TargetAreaIr} TargetAreaIr */

const ABILITY_FULL_PATTERN = "Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma";
const ABILITY_OR_CODE_PATTERN = `${ABILITY_FULL_PATTERN}|str|dex|con|int|wis|cha`;

const RE_ATKR = /\{@atk(?:r)?\s+([^|}]+)/i;
const RE_HIT = /\{@hit\s+([^|}]+)(?:\|[^}]+)?\}/i;

/**
 * Normalize an ability name or 3-letter abbreviation onto `AbilityCode | null`.
 * @param {unknown} raw
 * @returns {AbilityCode | null}
 */
function toAbilityCode(raw) {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim().toLowerCase();
  const mapped = ABILITY_CODE_MAP[trimmed] ?? trimmed.slice(0, 3);
  if (
    mapped === "str"
    || mapped === "dex"
    || mapped === "con"
    || mapped === "int"
    || mapped === "wis"
    || mapped === "cha"
  ) {
    return mapped;
  }
  return null;
}

/**
 * Extract pure attack header metadata from creature action entries without creature ability math.
 * @param {{
 *   entryName?: string,
 *   entries: unknown,
 * }} params
 * @returns {AttackHeaderIr | null}
 */
export function extractAttackHeader({ entryName = "", entries }) {
  const strs = flattenEntryStrings(entries);
  const strAttack = strs.find(s => /^\s*(?:\{@atk |\{@atkr )/.test(s))
    ?? strs.find(s => /\{@atk(?:r)?\s+/i.test(s))
    ?? null;

  if (!strAttack) return null;

  const mAtk = RE_ATKR.exec(strAttack);
  const codes = (mAtk?.[1] ?? "").toLowerCase().split(/[,\s]+/).filter(Boolean);
  const isRanged = codes.some(c => c.startsWith("r")) && !codes.some(c => c.startsWith("m"));
  const delivery = isRanged ? "ranged" : "melee";
  const isSpellAttack = codes.some(c => c.endsWith("s"));
  let classification = /** @type {"weapon" | "spell"} */ (isSpellAttack ? "spell" : "weapon");

  let rangeShort = null;
  let rangeLong = null;
  const mRange = /range (\d+)(?:\/(\d+))? ft/i.exec(strAttack);
  if (mRange) {
    rangeShort = Number(mRange[1]);
    if (mRange[2]) rangeLong = Number(mRange[2]);
  } else {
    const mReach = /reach (\d+) ft/i.exec(strAttack);
    if (mReach) rangeShort = Number(mReach[1]);
  }
  const rangeUnits = rangeShort || rangeLong ? "ft" : null;
  const hasReach = strs.some(s => /\breach\s+\d+\s+ft/i.test(s));

  const mEnch = /(?:^|\b)\+(\d)(?:\b|$)/.exec(entryName);
  const nameEnchantmentBonus = mEnch ? Number(mEnch[1]) : null;

  if (/\{@hitYourSpellAttack[}\s|]/i.test(strAttack)) {
    classification = "spell";
    return {
      delivery,
      classification,
      rangeShort,
      rangeLong,
      rangeUnits,
      hasReach,
      hit: { kind: "spell-attack" },
      nameEnchantmentBonus,
    };
  }

  if (/\bautomatic hit\b/i.test(strAttack)) {
    return {
      delivery,
      classification,
      rangeShort,
      rangeLong,
      rangeUnits,
      hasReach,
      hit: { kind: "auto-hit" },
      nameEnchantmentBonus,
    };
  }

  const mHit = RE_HIT.exec(strAttack);
  if (!mHit) {
    return {
      delivery,
      classification,
      rangeShort,
      rangeLong,
      rangeUnits,
      hasReach,
      hit: { kind: "none" },
      nameEnchantmentBonus,
    };
  }

  const rawBonus = mHit[1].trim();
  /** @type {AttackHitSpecIr} */
  let hit;
  if (/^[+-]?\s*\d+$/.test(rawBonus)) {
    hit = { kind: "numeric", bonus: Number(rawBonus.replace(/\s+/g, "")) };
  } else {
    hit = { kind: "formula", raw: rawBonus };
  }

  return {
    delivery,
    classification,
    rangeShort,
    rangeLong,
    rangeUnits,
    hasReach,
    hit,
    nameEnchantmentBonus,
  };
}

/**
 * Extract pure saving throw ability and DC specification from prose (`entries`).
 * @param {{
 *   entries: unknown,
 *   isSpell?: boolean,
 *   fallbackSaveAbilities?: string[] | null,
 * }} params
 * @returns {SavingThrowIr | null}
 */
export function extractSavingThrow({ entries, isSpell = false, fallbackSaveAbilities = null }) {
  const strs = flattenEntryStrings(entries);
  const reDcActSave = /\{@actSave (?<abilityAbv>str|dex|con|int|wis|cha)\} \{@dc (?<dc>[^|}]+)(?:\|[^}]+)?\}/i;
  const reDcText = new RegExp(`(?:\\{@dc (?<dc>[^|}]+)(?:\\|[^}]+)?\\}|DC\\s*(?<dcAlt>\\d+))\\s*(?<ability>${ABILITY_OR_CODE_PATTERN}) (?:save|saving throw)`, "i");
  const reDcActSaveYourDc = /\{@actSave (?<abilityAbv>str|dex|con|int|wis|cha)\} DC equals your spell save DC/i;
  const reDcTextYourDc = new RegExp(`(?<ability>${ABILITY_OR_CODE_PATTERN}) saving throw against your spell save DC`, "i");
  const reDcYourSpellSave = new RegExp(`\\{@dcYourSpellSave\\}(?:\\s*|[^.!?]{0,40})\\b(?<ability>${ABILITY_OR_CODE_PATTERN}) (?:save|saving throw)`, "i");
  const reGenericSpellSave = new RegExp(`makes? a (?<ability>${ABILITY_OR_CODE_PATTERN}) (?:save|saving throw)`, "i");

  /** @type {{ ability: AbilityCode, dc: SaveDcSpecIr } | null} */
  let parsed = null;

  for (const str of strs) {
    const mActSave = reDcActSave.exec(str);
    if (mActSave?.groups) {
      const ability = toAbilityCode(mActSave.groups.abilityAbv);
      const rawDc = mActSave.groups.dc.trim();
      if (ability) {
        parsed = {
          ability,
          dc: /^\d+$/.test(rawDc) ? { kind: "numeric", dc: Number(rawDc) } : { kind: "formula", raw: rawDc },
        };
        break;
      }
    }

    const mDcText = reDcText.exec(str);
    if (mDcText?.groups) {
      const ability = toAbilityCode(mDcText.groups.ability);
      const rawDc = (mDcText.groups.dc || mDcText.groups.dcAlt || "").trim();
      if (ability) {
        parsed = {
          ability,
          dc: /^\d+$/.test(rawDc) ? { kind: "numeric", dc: Number(rawDc) } : { kind: "formula", raw: rawDc },
        };
        break;
      }
    }

    const mActYour = reDcActSaveYourDc.exec(str);
    if (mActYour?.groups) {
      const ability = toAbilityCode(mActYour.groups.abilityAbv);
      if (ability) {
        parsed = { ability, dc: { kind: "spell-save" } };
        break;
      }
    }

    const mTxtYour = reDcTextYourDc.exec(str);
    if (mTxtYour?.groups) {
      const ability = toAbilityCode(mTxtYour.groups.ability);
      if (ability) {
        parsed = { ability, dc: { kind: "spell-save" } };
        break;
      }
    }

    const mYourTag = reDcYourSpellSave.exec(str);
    if (mYourTag?.groups) {
      const ability = toAbilityCode(mYourTag.groups.ability);
      if (ability) {
        parsed = { ability, dc: { kind: "spell-save" } };
        break;
      }
    }

    if (isSpell) {
      const mSpell = reGenericSpellSave.exec(str);
      if (mSpell?.groups) {
        const ability = toAbilityCode(mSpell.groups.ability);
        if (ability) {
          parsed = { ability, dc: { kind: "spell-save" } };
          break;
        }
      }
    }
  }

  if (!parsed && fallbackSaveAbilities?.length) {
    /** @type {AbilityCode[]} */
    const normalized = [];
    for (const rawAbility of fallbackSaveAbilities) {
      const code = toAbilityCode(rawAbility);
      if (code) normalized.push(code);
    }
    if (normalized.length) {
      return {
        abilities: normalized,
        dc: isSpell ? { kind: "spell-save" } : { kind: "none" },
      };
    }
  }

  if (!parsed) return null;

  return {
    abilities: [parsed.ability],
    dc: parsed.dc,
  };
}

/**
 * Extract AoE template and affected target metadata from English spell/feature prose.
 * @param {{
 *   entries: unknown,
 *   isAttack?: boolean,
 * }} params
 * @returns {TargetAreaIr}
 */
export function extractTargetArea({ entries, isAttack = false }) {
  const strStripped = stripTags(flattenEntryText(entries));
  const template = {
    type: "",
    size: "",
    width: "",
    height: "",
    count: "",
    contiguous: false,
    units: "ft",
  };
  const affects = {
    count: "",
    type: "",
    choice: false,
    special: "",
  };

  if (
    /up to \w+ (?:willing )?creatures/i.test(strStripped)
    || /Choose any number of (?:willing )?creatures/i.test(strStripped)
    || /Choose a number of (?:nonmagical )?objects/i.test(strStripped)
    || /\w+ (?:willing )?creatures? of your choice/i.test(strStripped)
  ) {
    affects.choice = true;
  }

  const mAffectsType = /\w+ (?:(?<isWilling>willing) )?(?<typeRaw>creature)s?(?: or (?:an )?(?<typeAlt>object)s?)?\b/i.exec(strStripped)
    || /nonmagical (?<typeRaw>object)s?/i.exec(strStripped);
  if (mAffectsType?.groups) {
    const { isWilling, typeRaw, typeAlt } = mAffectsType.groups;
    const t = typeRaw.toLowerCase();
    const ta = typeAlt ? typeAlt.toLowerCase() : "";
    if (isWilling) affects.type = "willing";
    else if (t === "creature" && ta === "object") affects.type = "creatureOrObject";
    else if (t === "creature" || t === "object") affects.type = t;
  } else if (/\bat one target within range or at several\b/i.test(strStripped)) {
    affects.type = "any";
  }

  const mAffectsCount = /\b(?<amountRaw>\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen) (?:or fewer )?(?:(?:willing|\w+) )?creatures?(?! or several)/i.exec(strStripped);
  if (mAffectsCount?.groups?.amountRaw) {
    const n = textToNumber(mAffectsCount.groups.amountRaw);
    if (!Number.isNaN(n)) affects.count = String(n);
  } else if (/\beach creature\b/i.test(strStripped)) {
    affects.count = "";
  } else if (/\b(a creature (?:that you can see )?within range|the target|the creature (?:that|which))\b/i.test(strStripped)) {
    affects.count = "1";
  }

  if (isAttack) {
    return { template, affects };
  }

  const mCyl = /Cylinder that is (?<sizeH>\d+) feet (?:high|tall) with a (?<sizeR>\d+)[- ]foot radius/i.exec(strStripped)
    || /(?<sizeR>\d+)[- ]foot[- ]radius,?\s*(?<sizeH>\d+)[- ]foot[- ]?(?:high|tall) Cylinder/i.exec(strStripped);
  if (mCyl?.groups) {
    template.type = "cylinder";
    template.size = mCyl.groups.sizeR;
    template.height = mCyl.groups.sizeH;
    return { template, affects };
  }

  const mCube = /(?<size>\d+)[- ]foot cube/i.exec(strStripped);
  if (mCube?.groups) {
    template.type = "cube";
    template.size = mCube.groups.size;
    return { template, affects };
  }

  const mCone = /(?<size>\d+)[- ]foot Cone/i.exec(strStripped);
  if (mCone?.groups) {
    template.type = "cone";
    template.size = mCone.groups.size;
    return { template, affects };
  }

  const mSphere = /(?<size>\d+)[- ]foot[- ]radius Sphere/i.exec(strStripped);
  if (mSphere?.groups) {
    template.type = "sphere";
    template.size = mSphere.groups.size;
    return { template, affects };
  }

  const mEman = /(?<size>\d+)[- ]foot (?:Emanation|radius)/i.exec(strStripped);
  if (mEman?.groups) {
    template.type = "radius";
    template.size = mEman.groups.size;
    return { template, affects };
  }

  const mSquare = /(?<size>\d+)[- ]foot square/i.exec(strStripped);
  if (mSquare?.groups) {
    template.type = "square";
    template.size = mSquare.groups.size;
    return { template, affects };
  }

  const mLine = /(?<sizeL>\d+)[- ]foot[- ]long(?:,? (?<sizeW>\d+)[- ]foot[- ]wide)? Line/i.exec(strStripped)
    || /(?<sizeL>\d+)[- ]foot(?:[- ]long)? line(?:,? (?:that is )?(?<sizeW>\d+)[- ](?:foot|feet)[- ]wide)?/i.exec(strStripped)
    || /\bLine\b[^.!?]+?(?<sizeL>\d+)[- ]feet[- ]long(?: and (?<sizeW>\d+)[- ]feet[- ]wide)?/i.exec(strStripped);
  if (mLine?.groups) {
    template.type = "line";
    template.size = mLine.groups.sizeL;
    template.width = (mLine.groups.sizeW || "").trim();
    return { template, affects };
  }

  return { template, affects };
}

/**
 * Extract standard Foundry dnd5e conditions from `{@condition ...}` tags and `conditionInflict` metadata in English prose.
 * Never attempts to extract rules from Chinese prose.
 * @param {string} englishText
 * @param {unknown} [conditionInflict]
 * @returns {string[]}
 */
export function extractStandardConditions(englishText, conditionInflict = null) {
  /** @type {Set<string>} */
  const found = new Set();

  if (Array.isArray(conditionInflict)) {
    for (const c of conditionInflict) {
      if (typeof c !== "string") continue;
      const norm = c.trim().toLowerCase();
      if (STANDARD_DND5E_CONDITIONS.has(norm)) found.add(norm);
    }
  }

  if (typeof englishText === "string" && englishText) {
    for (const match of englishText.matchAll(/\{@condition\s+([^|}]+)/gi)) {
      const cond = match[1].trim().toLowerCase();
      if (STANDARD_DND5E_CONDITIONS.has(cond)) found.add(cond);
    }
  }

  return [...found];
}
