// @ts-check

import {
  ABILITY_CODE_MAP,
  STANDARD_DND5E_CONDITIONS,
  flattenEntryStrings,
  flattenEntryText,
  textToNumber,
} from "../conversion-utils.mjs";
import { ZH_ABILITY_MAP, ZH_CONDITION_MAP } from "../dnd5e/dnd5e-rules.mjs";
import { stripTags } from "../text-renderer.mjs";
import { unwrapFormattingTags } from "./prose-sentences.mjs";

/** @typedef {import('../../../../types/rule-semantics.d.ts').AbilityCode} AbilityCode */
/** @typedef {import('../../../../types/rule-semantics.d.ts').AttackHeaderIr} AttackHeaderIr */
/** @typedef {import('../../../../types/rule-semantics.d.ts').AttackHitSpecIr} AttackHitSpecIr */
/** @typedef {import('../../../../types/rule-semantics.d.ts').SaveDcSpecIr} SaveDcSpecIr */
/** @typedef {import('../../../../types/rule-semantics.d.ts').SavingThrowIr} SavingThrowIr */
/** @typedef {import('../../../../types/rule-semantics.d.ts').TargetAreaIr} TargetAreaIr */

const ABILITY_FULL_PATTERN = "Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma";
const ABILITY_ZH_PATTERN = "力量|敏捷|体质|智力|感知|魅力";
const ABILITY_OR_CODE_PATTERN = `${ABILITY_FULL_PATTERN}|str|dex|con|int|wis|cha|${ABILITY_ZH_PATTERN}`;

const RE_ATKR = /\{@atk(?:r)?\s+([^|}]+)/i;
const RE_ZH_ATK_HEADER = /^(?<mode>近战或远程|近战|远程)(?<cls>武器|法术)?攻击(?:检定)?\s*[：:]/;
const RE_HIT = /\{@hit\s+([^|}]+)(?:\|[^}]+)?\}/i;
const RE_ZH_PLAIN_HIT = /命中\s*([+-]\s*\d+)/;

const EN_ON_HIT_SAVE_GATE_RE = /\b(?:if|may|can|choose|moved|straight toward|charge|pounce|smaller|larger|tiny|small|medium|large|huge|gargantuan|start of|end of|critical hit|first time|twice)\b/i;
const ZH_ON_HIT_SAVE_GATE_RE = /如果|若(?!豁免)|假如|倘若|除非|可(?:以|选择)|直线移动|冲锋|猛扑|更小|更大|体型|微型|小型|中型|大型|巨型|超巨型|回合(?:的)?(?:开始|结束)|重击|首次|第一次|两次/;

/**
 * Normalize an English or Chinese ability name or 3-letter abbreviation onto `AbilityCode | null`.
 * @param {unknown} raw
 * @returns {AbilityCode | null}
 */
function toAbilityCode(raw) {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  const zhMapped = ZH_ABILITY_MAP[/** @type {keyof typeof ZH_ABILITY_MAP} */ (trimmed)];
  if (
    zhMapped === "str"
    || zhMapped === "dex"
    || zhMapped === "con"
    || zhMapped === "int"
    || zhMapped === "wis"
    || zhMapped === "cha"
  ) {
    return zhMapped;
  }
  const lower = trimmed.toLowerCase();
  const mapped = ABILITY_CODE_MAP[lower] ?? lower.slice(0, 3);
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
 * Extract pure attack header metadata from creature/weapon action entries without creature ability math.
 * Supports both English and Chinese 5etools markup (`{@atk}`, `{@atkr}`, `{@hit}`, `触及`, `射程`).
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
    ?? strs.find(s => RE_ZH_ATK_HEADER.test(s.trim()))
    ?? null;

  if (!strAttack) return null;

  let delivery = /** @type {"melee" | "ranged"} */ ("melee");
  let classification = /** @type {"weapon" | "spell"} */ ("weapon");

  const mAtk = RE_ATKR.exec(strAttack);
  if (mAtk) {
    const codes = (mAtk[1] ?? "").toLowerCase().split(/[,\s]+/).filter(Boolean);
    const isRanged = codes.some(c => c.startsWith("r")) && !codes.some(c => c.startsWith("m"));
    delivery = isRanged ? "ranged" : "melee";
    const isSpellAttack = codes.some(c => c.endsWith("s"));
    classification = isSpellAttack ? "spell" : "weapon";
  } else {
    const mZhAtk = RE_ZH_ATK_HEADER.exec(strAttack.trim());
    if (mZhAtk?.groups) {
      delivery = mZhAtk.groups.mode === "远程" ? "ranged" : "melee";
      classification = mZhAtk.groups.cls === "法术" ? "spell" : "weapon";
    }
  }

  let rangeShort = null;
  let rangeLong = null;
  const mRange = /range (\d+)(?:\/(\d+))? ft/i.exec(strAttack)
    ?? /(?:射程|范围)\s*(\d+)(?:\s*[/／]\s*(\d+))?\s*英?尺/.exec(strAttack);
  if (mRange) {
    rangeShort = Number(mRange[1]);
    if (mRange[2]) rangeLong = Number(mRange[2]);
  } else {
    const mReach = /reach (\d+) ft/i.exec(strAttack)
      ?? /触及(?:范围)?\s*(\d+)\s*英?尺/.exec(strAttack);
    if (mReach) rangeShort = Number(mReach[1]);
  }
  const rangeUnits = rangeShort || rangeLong ? "ft" : null;
  const hasReach = strs.some(s => /\breach\s+\d+\s+ft/i.test(s) || /触及(?:范围)?\s*\d+\s*英?尺/.test(s));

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

  if (/\bautomatic hit\b/i.test(strAttack) || /自动命中/.test(strAttack)) {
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

  const mHit = RE_HIT.exec(strAttack) ?? RE_ZH_PLAIN_HIT.exec(strAttack);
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
 * Conservatively detect action-anchored Chinese spell attack phrasing when `spell.spellAttack` metadata is absent.
 * Avoids false positives on passive references (`"若该法术涉及远程法术攻击"`, `"包括近战法术攻击"`).
 * @param {readonly string[]} strs
 * @returns {AttackHeaderIr | null}
 */
export function extractChineseSpellAttack(strs) {
  if (!Array.isArray(strs)) return null;
  const reZhAction = /(?:进行|发动|作出|做出)(?:一次|至多[^。；，,]{0,8}次)?\s*(?<mode>近战或远程|近战|远程)法术攻击/;
  const reZhLead = /^(?<mode>近战或远程|近战|远程)法术攻击(?:检定)?\s*[：:]/;

  for (const raw of strs) {
    if (typeof raw !== "string" || !raw) continue;
    const text = unwrapFormattingTags(raw);
    const match = reZhAction.exec(text) ?? reZhLead.exec(text.trim());
    const mode = match?.groups?.mode;
    if (!mode) continue;
    return {
      delivery: mode === "远程" ? "ranged" : "melee",
      classification: "spell",
      rangeShort: null,
      rangeLong: null,
      rangeUnits: null,
      hasReach: false,
      hit: { kind: "spell-attack" },
      nameEnchantmentBonus: null,
    };
  }
  return null;
}

/**
 * Extract pure saving throw ability and DC specification from English or Chinese prose (`entries`).
 * @param {{
 *   entries: unknown,
 *   isSpell?: boolean,
 *   fallbackSaveAbilities?: string[] | null,
 * }} params
 * @returns {SavingThrowIr | null}
 */
export function extractSavingThrow({ entries, isSpell = false, fallbackSaveAbilities = null }) {
  const strs = flattenEntryStrings(entries).map(unwrapFormattingTags);
  const reDcActSave = /\{@actSave (?<abilityAbv>str|dex|con|int|wis|cha)\}\s*(?:[：:]?\s*)?\{@dc (?<dc>[^|}]+)(?:\|[^}]+)?\}/i;
  const reDcText = new RegExp(`(?:\\{@dc (?<dc>[^|}]+)(?:\\|[^}]+)?\\}|DC\\s*(?<dcAlt>\\d+))\\s*(?:的)?\\s*(?<ability>${ABILITY_OR_CODE_PATTERN})\\s*(?:save|saving throw|豁免)`, "i");
  const reZhAbilFirstDc = new RegExp(`(?<ability>${ABILITY_ZH_PATTERN})豁免(?:检定)?\\s*[（(]?\\s*(?:\\{@dc (?<dc>[^|}]+)(?:\\|[^}]+)?\\}|DC\\s*(?<dcAlt>\\d+))`, "i");
  const reDcActSaveYourDc = /\{@actSave (?<abilityAbv>str|dex|con|int|wis|cha)\}\s*(?:DC equals your spell save DC|DC\s*等于你的法术豁免\s*DC)/i;
  const reDcTextYourDc = new RegExp(`(?<ability>${ABILITY_OR_CODE_PATTERN})\\s*(?:saving throw against your spell save DC|豁免[^。；]{0,12}法术豁免\\s*DC)|对抗你的法术豁免\\s*DC\\s*的?\\s*(?<abilityZh>${ABILITY_ZH_PATTERN})豁免`, "i");
  const reDcYourSpellSave = new RegExp(`\\{@dcYourSpellSave(?:[^}]*)?\\}(?:\\s*|[^.!?。；]{0,40})(?<ability>${ABILITY_OR_CODE_PATTERN})\\s*(?:save|saving throw|豁免)`, "i");
  const reGenericSpellSave = new RegExp(
    `(?:makes? a (?<ability>${ABILITY_OR_CODE_PATTERN}) (?:save|saving throw)|(?:(?:必须|须|需(?:要)?)(?:成功)?(?:进行|通过|作出|做出)(?:一次)?(?:对抗[^。；，,]{0,18}的)?|(?:进行|通过|作出|做出)(?:一次)?(?:对抗[^。；，,]{0,18}的)?)(?<abilityZh>${ABILITY_ZH_PATTERN})豁免|[（(]\\s*(?<abilityZhParen>${ABILITY_ZH_PATTERN})豁免成功)`,
    "i",
  );

  if (isSpell) {
    /** @type {AbilityCode[]} */
    const collected = [];
    /** @type {SaveDcSpecIr | null} */
    let explicitDc = null;
    /** @param {AbilityCode | null} code */
    const pushAbility = code => {
      if (code && !collected.includes(code)) collected.push(code);
    };

    const reDcActSaveG = new RegExp(reDcActSave.source, "gi");
    const reDcTextG = new RegExp(reDcText.source, "gi");
    const reZhAbilFirstDcG = new RegExp(reZhAbilFirstDc.source, "gi");
    const reDcActSaveYourDcG = new RegExp(reDcActSaveYourDc.source, "gi");
    const reDcTextYourDcG = new RegExp(reDcTextYourDc.source, "gi");
    const reDcYourSpellSaveG = new RegExp(reDcYourSpellSave.source, "gi");
    const reGenericSpellSaveG = new RegExp(reGenericSpellSave.source, "gi");

    for (const str of strs) {
      for (const m of str.matchAll(reDcActSaveG)) {
        const ability = toAbilityCode(m.groups?.abilityAbv);
        const rawDc = (m.groups?.dc ?? "").trim();
        if (ability) {
          pushAbility(ability);
          if (!explicitDc && rawDc) {
            explicitDc = /^\d+$/.test(rawDc) ? { kind: "numeric", dc: Number(rawDc) } : { kind: "formula", raw: rawDc };
          }
        }
      }
      for (const m of str.matchAll(reDcTextG)) {
        const ability = toAbilityCode(m.groups?.ability);
        const rawDc = (m.groups?.dc || m.groups?.dcAlt || "").trim();
        if (ability) {
          pushAbility(ability);
          if (!explicitDc && rawDc) {
            explicitDc = /^\d+$/.test(rawDc) ? { kind: "numeric", dc: Number(rawDc) } : { kind: "formula", raw: rawDc };
          }
        }
      }
      for (const m of str.matchAll(reZhAbilFirstDcG)) {
        const ability = toAbilityCode(m.groups?.ability);
        const rawDc = (m.groups?.dc || m.groups?.dcAlt || "").trim();
        if (ability) {
          pushAbility(ability);
          if (!explicitDc && rawDc) {
            explicitDc = /^\d+$/.test(rawDc) ? { kind: "numeric", dc: Number(rawDc) } : { kind: "formula", raw: rawDc };
          }
        }
      }
      for (const m of str.matchAll(reDcActSaveYourDcG)) {
        pushAbility(toAbilityCode(m.groups?.abilityAbv));
      }
      for (const m of str.matchAll(reDcTextYourDcG)) {
        pushAbility(toAbilityCode(m.groups?.ability || m.groups?.abilityZh));
      }
      for (const m of str.matchAll(reDcYourSpellSaveG)) {
        pushAbility(toAbilityCode(m.groups?.ability));
      }
      for (const m of str.matchAll(reGenericSpellSaveG)) {
        pushAbility(toAbilityCode(m.groups?.ability || m.groups?.abilityZh || m.groups?.abilityZhParen));
      }
    }

    if (fallbackSaveAbilities?.length) {
      const joined = strs.join(" ");
      const hasPassiveConMaint = /constitution\s+saving\s+throws?\s+to\s+maintain\b|维持(?:专注|\{@status\s+concentration)/i.test(joined);
      const hasActiveConSave = /\b(?:makes?|succeed(?:s|ing)?\s+on)\s+a\s+constitution\s+(?:saving\s+throw|save)\b|\{@actSave\s+con\}|(?:进行|通过|作出|做出)(?:一次)?体质豁免/i.test(joined);
      for (const rawAbility of fallbackSaveAbilities) {
        const code = toAbilityCode(rawAbility);
        if (code === "con" && collected.length > 0 && hasPassiveConMaint && !hasActiveConSave) {
          continue;
        }
        pushAbility(code);
      }
    }

    if (collected.length > 0) {
      return {
        abilities: collected,
        dc: explicitDc ?? { kind: "spell-save" },
      };
    }
    return null;
  }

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

    const mDcText = reDcText.exec(str) ?? reZhAbilFirstDc.exec(str);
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
      const ability = toAbilityCode(mTxtYour.groups.ability || mTxtYour.groups.abilityZh);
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
        dc: { kind: "none" },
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
 * Detect whether `entries` specifies an unambiguous, unconditional direct on-hit target saving throw (Rule 4).
 * Returns `false` whenever the save is gated by a condition (`If the target is a creature`, charge movement,
 * size restriction, optional `can/may`, start/end of turn, or critical hit).
 * @param {unknown} entries
 * @returns {boolean}
 */
export function detectUnconditionalOnHitSave(entries) {
  const strs = flattenEntryStrings(entries);
  for (const paragraph of strs) {
    if (typeof paragraph !== "string" || !paragraph.trim()) continue;
    const hitMatch = /\{@h\}|\bHit:\s*|(?:命中|击中)\s*[：:]/i.exec(paragraph);
    if (!hitMatch) continue;

    const tail = paragraph.slice((hitMatch.index ?? 0) + hitMatch[0].length);
    const enSave = /(?:,?\s*(?:and\s+)?|\.\s+)(?:the target|it)\s+must\s+(?:succeed on|make)\s+[^.!?]{0,65}\b(?:saving throw|save)\b/i.exec(tail)
      ?? /^[^.!?]{0,120}\{@actSave\s+(?:str|dex|con|int|wis|cha)\}/i.exec(tail);
    if (enSave && (enSave.index ?? 0) < 190) {
      const span = tail.slice(0, (enSave.index ?? 0) + enSave[0].length);
      if (!EN_ON_HIT_SAVE_GATE_RE.test(span) && !ZH_ON_HIT_SAVE_GATE_RE.test(span)) {
        return true;
      }
    }

    const zhSave = /(?:[，,；;。]\s*)?(?:且|并且|并)?\s*(?:(?:攻击)?命中时[，,]?\s*)?(?:该|其)?目标\s*(?:必须|须)\s*(?:成功|通过|进行|作出)?[^。；]{0,40}豁免/.exec(tail)
      ?? /^[^。；]{0,90}\{@actSave\s+(?:str|dex|con|int|wis|cha)\}/i.exec(tail);
    if (zhSave && (zhSave.index ?? 0) < 170) {
      const span = tail.slice(0, (zhSave.index ?? 0) + zhSave[0].length);
      if (!ZH_ON_HIT_SAVE_GATE_RE.test(span) && !EN_ON_HIT_SAVE_GATE_RE.test(span)) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Extract AoE template and affected target metadata from English or Chinese spell/feature prose.
 * @param {{
 *   entries: unknown,
 *   isAttack?: boolean,
 *   areaTags?: string[] | null,
 * }} params
 * @returns {TargetAreaIr}
 */
export function extractTargetArea({ entries, isAttack = false, areaTags = null }) {
  const strStripped = stripTags(flattenEntryText(entries));
  const aoeTagSet = new Set(Array.isArray(areaTags) ? areaTags : []);
  const hasAoeAreaTag = ["S", "C", "Q", "Y", "L", "R", "W", "H"].some(t => aoeTagSet.has(t));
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
  } else if (/每个生物|每名生物|范围内的生物/.test(strStripped)) {
    affects.type = "creature";
  } else if (/单一目标|一个目标|一个生物|一名生物/.test(strStripped)) {
    affects.type = "creature";
    affects.count = "1";
  }

  const mAffectsCount = /\b(?<amountRaw>\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen) (?:or fewer )?(?:(?:willing|\w+) )?creatures?(?! or several)/i.exec(strStripped);
  if (mAffectsCount?.groups?.amountRaw) {
    const n = textToNumber(mAffectsCount.groups.amountRaw);
    if (!Number.isNaN(n)) affects.count = String(n);
  } else if (/\beach creature\b/i.test(strStripped) || /每个生物|每名生物/.test(strStripped)) {
    affects.count = "";
  } else if (!affects.count && /\b(a creature (?:that you can see )?within range|the target|the creature (?:that|which))\b/i.test(strStripped)) {
    affects.count = "1";
  }

  if (isAttack && !hasAoeAreaTag) {
    return { template, affects };
  }

  const mWall = /\bwall\b[^.!?]{0,60}?(?:up to\s+)?(?<sizeL>\d+)[- ]feet[- ]long(?:,?\s*(?:up to\s+)?(?<sizeH>\d+)[- ]feet[- ](?:high|tall))?(?:,?\s*(?:and\s+)?(?:up to\s+)?(?<sizeW>\d+)[- ](?:foot|feet)[- ]thick)?/i.exec(strStripped)
    || /\bwall\b[^.!?]{0,50}?(?<sizeL>\d+)\s+feet\s+long/i.exec(strStripped)
    || /(?<sizeL>\d+)[- ]foot[- ]by[- ](?<sizeH>\d+)[- ]foot\s+panels?/i.exec(strStripped)
    || /(?:墙|法墙|墙壁|壁垒)[^。；]{0,24}(?:至多|最长|长不过|长可达|长)\s*(?<sizeL>\d+(?:,\d+)?)\s*(?<unitL>英?尺|英?里)(?:[，,、\s]*(?:至多|最高|高不过|高可达|高)\s*(?<sizeH>\d+(?:,\d+)?)\s*英?尺)?(?:[，,、\s]*(?:至多|最厚|厚不过|厚)\s*(?<sizeW>\d+)\s*英?尺)?/.exec(strStripped)
    || /(?<sizeL>\d+)\s*英?尺长[，,、\s]*(?<sizeH>\d+)\s*英?尺高(?:[，,、\s]*(?<sizeW>\d+)\s*英?尺厚)?[^。；]{0,12}(?:墙|法墙|壁垒)/.exec(strStripped);
  if (mWall?.groups) {
    template.type = "wall";
    template.size = (mWall.groups.sizeL || "").replace(/,/g, "");
    if (mWall.groups.sizeW) template.width = mWall.groups.sizeW.replace(/,/g, "");
    if (mWall.groups.sizeH) template.height = mWall.groups.sizeH.replace(/,/g, "");
    if (mWall.groups.unitL?.includes("里")) template.units = "mi";
    return { template, affects };
  }
  if (aoeTagSet.has("W")) {
    template.type = "wall";
    return { template, affects };
  }

  const mCyl = /Cylinder that is (?<sizeH>\d+) feet (?:high|tall) with a (?<sizeR>\d+)[- ]foot radius/i.exec(strStripped)
    || /(?<sizeH>\d+)[- ]foot[- ]?(?:high|tall)\s+cylinder\s+with\s+a\s+(?<sizeR>\d+)[- ]foot\s+radius/i.exec(strStripped)
    || /(?<sizeH>\d+)[- ]foot[- ]?(?:high|tall),\s*(?<sizeR>\d+)[- ]foot[- ]radius\s+Cylinder/i.exec(strStripped)
    || /(?<sizeR>\d+)[- ]foot[- ]radius,?\s*(?<sizeH>\d+)[- ]foot[- ]?(?:high|tall) Cylinder/i.exec(strStripped)
    || /半径\s*(?:为)?\s*(?<sizeR>\d+)\s*英?尺[^。；]{0,12}高(?:度)?(?:为)?\s*(?<sizeH>\d+)\s*英?尺[^。；]{0,16}(?:的)?(?:圆柱|柱状)/.exec(strStripped)
    || /高\s*(?<sizeH>\d+)\s*英?尺[^，,。；]{0,8}半径\s*(?<sizeR>\d+)\s*英?尺(?:的)?(?:圆柱|柱状)/.exec(strStripped);
  if (mCyl?.groups) {
    template.type = "cylinder";
    template.size = mCyl.groups.sizeR;
    template.height = mCyl.groups.sizeH;
    return { template, affects };
  }
  if (aoeTagSet.has("Y")) {
    const mCylRadiusOnly = /spreading to a radius of (?<sizeR>\d+)\s+feet/i.exec(strStripped)
      || /扩散至半径\s*(?<sizeR>\d+)\s*英?尺/.exec(strStripped);
    if (mCylRadiusOnly?.groups?.sizeR) {
      template.type = "cylinder";
      template.size = mCylRadiusOnly.groups.sizeR;
      return { template, affects };
    }
    const mZhPit = /直径(?:为)?\s*(?<diam>\d+)\s*英?尺[^。；]{0,24}(?:深|延伸)\s*(?<sizeH>\d+)\s*英?尺/.exec(strStripped);
    if (mZhPit?.groups) {
      template.type = "cylinder";
      template.size = String(Number(mZhPit.groups.diam) / 2);
      template.height = mZhPit.groups.sizeH;
      return { template, affects };
    }
  }

  const mCube = /(?<size>\d+)[- ]foot cube/i.exec(strStripped)
    || /cube(?:[- ]shaped)?[^.!?]{0,55}?(?:to as large as\s+|up to\s+)?(?<size>\d+)\s+feet\s+on\s+(?:a|each)\s+side/i.exec(strStripped)
    || (aoeTagSet.has("C") ? /(?<size>\d+)\s+feet\s+on\s+(?:a|each)\s+side/i.exec(strStripped) : null)
    || /(?<size>\d+)\s*英?尺立方/.exec(strStripped)
    || /边长(?:至多|可达|不超过|为)?\s*(?<size>\d+)\s*英?尺(?:的)?[^。；，,]{0,10}立方|立方(?:体)?[^。；]{0,12}边长(?:至多|可达|不超过|为)?\s*(?<size2>\d+)\s*英?尺/.exec(strStripped);
  if (mCube?.groups) {
    template.type = "cube";
    template.size = mCube.groups.size || mCube.groups.size2 || "";
    return { template, affects };
  }

  const mCone = /(?<size>\d+)[- ]foot Cone/i.exec(strStripped)
    || /(?<size>\d+)\s*英?尺(?:圆)?锥(?:状|形|体)?/.exec(strStripped);
  if (mCone?.groups) {
    template.type = "cone";
    template.size = mCone.groups.size;
    return { template, affects };
  }

  const mSphere = /(?<size>\d+)[- ]foot[- ]radius Sphere/i.exec(strStripped)
    || /sphere[^.!?]{0,45}radius of (?:up to )?(?<size>\d+)\s+feet/i.exec(strStripped)
    || /半径\s*(?<size>\d+)\s*英?尺(?:的)?球(?:状|形|体)/.exec(strStripped)
    || /(?<size>\d+)\s*英?尺半径(?:的)?球(?:状|形|体)?/.exec(strStripped);
  if (mSphere?.groups) {
    template.type = "sphere";
    template.size = mSphere.groups.size;
    return { template, affects };
  }

  const mEman = /(?<size>\d+)[- ]foot (?:Emanation|radius)/i.exec(strStripped)
    || /(?<size>\d+)[- ]foot[- ]radius\s+(?:circle|area|burst|blast)/i.exec(strStripped)
    || /(?<size>\d+)\s*英?尺(?:光环|半径)/.exec(strStripped);
  if (mEman?.groups) {
    template.type = "radius";
    template.size = mEman.groups.size;
    return { template, affects };
  }

  const mZhRadius = /半径(?:为)?\s*(?<size>\d+)\s*英?尺(?:的|、)?[^。；]{0,20}(?:球体|球状|球形|云团|区域|巨坑|范围内|范围|内)/.exec(strStripped);
  if (mZhRadius?.groups) {
    template.type = aoeTagSet.has("S") ? "sphere" : "radius";
    template.size = mZhRadius.groups.size;
    return { template, affects };
  }

  const mSquare = /(?<size>\d+)[- ]foot square/i.exec(strStripped)
    || /(?<size>\d+)\s*英?尺见方/.exec(strStripped);
  if (mSquare?.groups) {
    template.type = "square";
    template.size = mSquare.groups.size;
    return { template, affects };
  }

  const mLine = /(?<sizeL>\d+)[- ]foot[- ]long(?:,? (?<sizeW>\d+)[- ]foot[- ]wide)? Line/i.exec(strStripped)
    || /(?<sizeL>\d+)[- ]foot(?:[- ]long)? line(?:,? (?:that is )?(?<sizeW>\d+)[- ](?:foot|feet)[- ]wide)?/i.exec(strStripped)
    || /\bLine\b[^.!?]+?(?<sizeL>\d+)[- ]feet[- ]long(?: and (?<sizeW>\d+)[- ]feet[- ]wide)?/i.exec(strStripped)
    || /(?<sizeL>\d+)\s*英?尺长(?:[、，,\s]*(?<sizeW>\d+)\s*英?尺宽)?(?:的)?(?:直线|线状|线形)/.exec(strStripped)
    || /长\s*(?<sizeL>\d+)\s*英?尺[、，,\s]*宽\s*(?<sizeW>\d+)\s*英?尺(?:的)?[^。；]{0,8}线/.exec(strStripped)
    || /(?:线状|直线|一列)[^。；]{0,20}(?:最?宽(?:可达)?\s*(?<sizeW>\d+)\s*英?尺[^。；]{0,8})?最?长(?:可达)?\s*(?<sizeL>\d+)\s*英?尺(?:[^。；]{0,14}宽\s*(?<sizeW2>\d+)\s*英?尺)?/.exec(strStripped);
  if (mLine?.groups) {
    template.type = "line";
    template.size = mLine.groups.sizeL;
    template.width = (mLine.groups.sizeW || mLine.groups.sizeW2 || "").trim();
    return { template, affects };
  }

  if (aoeTagSet.has("L")) {
    const mLineDims = /(?<sizeL>\d+)\s*英?尺长[、，,\s]*(?<sizeW>\d+)\s*英?尺宽/.exec(strStripped);
    if (mLineDims?.groups) {
      template.type = "line";
      template.size = mLineDims.groups.sizeL;
      template.width = mLineDims.groups.sizeW;
      return { template, affects };
    }
    const mLineWidthOnly = /(?:该直线|一条|一道)[^。；]{0,8}(?:宽\s*(?<sizeW>\d+)\s*英?尺|(?<sizeW2>\d+)\s*英?尺宽)/.exec(strStripped);
    if (mLineWidthOnly?.groups) {
      template.type = "line";
      template.width = (mLineWidthOnly.groups.sizeW || mLineWidthOnly.groups.sizeW2 || "").trim();
      return { template, affects };
    }
  }

  if (hasAoeAreaTag) {
    const mPtRadius = /within\s+(?<size>\d+)\s+feet\s+of\s+(?:a|that|the|it|you|them|one)\b/i.exec(strStripped)
      || /(?:该点|目标点|中心点|目标|爆炸点|弹药|雪球|同伴周围|你周围|距你|你)\s*(?:周围)?\s*(?<size>\d+)\s*英?尺(?:范围)?内/.exec(strStripped);
    if (mPtRadius?.groups?.size) {
      template.type = aoeTagSet.has("S") ? "sphere" : "radius";
      template.size = mPtRadius.groups.size;
      return { template, affects };
    }
  }

  return { template, affects };
}

const ZH_COND_BEFORE_EXCL_RE = /(?:免疫|解除|移除|终止|结束|消除|抑制|不受|免于|免受|不会|无法(?:被|从)?|不能(?:被|从)?|不再|无视|并非|不是|对抗|若[^。；，,]{0,8}(?:已经)?处于|当[^。；，,]{0,8}(?:已经)?处于|如果[^。；，,]{0,8}(?:已经)?处于|(?:法术|持续时间|效应)结束|(?:物体|物件|武器|防具|装备|墙体|墙壁|屏障|球体|区域|地面)[^。；，,]{0,10}(?:视作|视为|变成|变为|成为|处于|获得)?)[^。；，,]{0,36}$/;
const ZH_COND_AFTER_EXCL_RE = /^\s*(?:状态)?(?:(?:或|和|及)\s*\{@condition[^}]+\}\s*(?:状态)?)?(?:免疫|具有[^。；，,]{0,12}免疫|的(?:生物)?(?:不受|免疫|具有优势)|状态?中?获益|结束|解除|移除|无效)/;
const ZH_COND_OBJ_AFTER_RE = /^\s*(?:的)?\s*(?:\d+\s*英?尺[^。；，,]{0,6})?(?:墙|法墙|墙壁|传送门|传感器|感应器|光墙|壁垒|屏障|球体|区域|物体|物件|仆役|手|力场|兵器|武器)/;
const EN_COND_BEFORE_EXCL_RE = /\b(?:immune to|immunity to|can'?t (?:be|become|gain|benefit from)|cannot (?:be|become|gain|benefit from)|unaffected[^.!?]{0,20}\bif\b|end(?:s|ing)?|remove(?:s|ing)?|suppress(?:es|ing)?|release(?:s|ing)?|cure(?:s|ing)?|neutralize(?:s|ing)?|against being|against the|if (?:it|the target|a creature) (?:is|has)|when (?:the|this) spell ends)\b[^.!?]{0,36}$/i;
const EN_COND_AFTER_EXCL_RE = /^\s*(?:condition\s+)?(?:wall|sensor|portal|barrier|sphere|cylinder|cube|object|weapon|armor|hand|servant|force|disk|hound|eye|aren'?t affected|are immune|gains? no benefit)\b/i;

/**
 * Extract standard Foundry `dnd5e` conditions from `{@condition ...}` tags and `conditionInflict` metadata.
 * Maps both English condition tags and explicit Chinese `{@condition 中毒}` tags onto canonical English status IDs,
 * trusting `conditionInflict` exclusively when authoritative and filtering non-infliction prose contexts otherwise.
 * @param {string} text
 * @param {unknown} [conditionInflict]
 * @param {{ trustConditionInflictOnly?: boolean }} [options]
 * @returns {string[]}
 */
export function extractStandardConditions(text, conditionInflict = null, options = {}) {
  /** @type {Set<string>} */
  const found = new Set();

  if (Array.isArray(conditionInflict)) {
    for (const c of conditionInflict) {
      if (typeof c !== "string") continue;
      const trimmed = c.trim();
      const mapped = ZH_CONDITION_MAP[/** @type {keyof typeof ZH_CONDITION_MAP} */ (trimmed)] ?? trimmed.toLowerCase();
      if (STANDARD_DND5E_CONDITIONS.has(mapped)) found.add(mapped);
    }
  }

  if (options?.trustConditionInflictOnly === true) {
    return [...found];
  }

  if (typeof text === "string" && text) {
    for (const match of text.matchAll(/\{@condition\s+([^|}]+)(?:\|[^}]+)?\}/gi)) {
      const start = match.index ?? 0;
      const end = start + match[0].length;
      const before = text.slice(Math.max(0, start - 64), start).split(/[。；;！!？?.\n]/).pop() ?? "";
      const after = text.slice(end, Math.min(text.length, end + 48)).split(/[。；;！!？?.\n]/)[0] ?? "";

      if (
        ZH_COND_BEFORE_EXCL_RE.test(before)
        || ZH_COND_AFTER_EXCL_RE.test(after)
        || ZH_COND_OBJ_AFTER_RE.test(after)
        || EN_COND_BEFORE_EXCL_RE.test(before)
        || EN_COND_AFTER_EXCL_RE.test(after)
      ) {
        continue;
      }

      const rawCond = match[1].trim();
      const cond = ZH_CONDITION_MAP[/** @type {keyof typeof ZH_CONDITION_MAP} */ (rawCond)] ?? rawCond.toLowerCase();
      if (STANDARD_DND5E_CONDITIONS.has(cond)) found.add(cond);
    }
  }

  return [...found];
}

/**
 * Detect whether a multi-turn spell's prose describes a recurring non-slot trigger
 * (bonus action, magic action, reaction, or passive zone/turn/repeat-save trigger).
 * @param {unknown} entries
 * @returns {import('../../../../types/rule-semantics.d.ts').OngoingRepeatIr | null}
 */
export function extractOngoingRepeatTrigger(entries) {
  const strs = flattenEntryStrings(entries).map(unwrapFormattingTags);
  const text = stripTags(strs.join(" ")).replace(/\s+/g, " ").trim();
  if (!text) return null;

  if (
    /(?:as a bonus action|with a bonus action|use a bonus action|using a bonus action)\b[^.!?]{0,60}\b(?:on (?:each of )?your (?:later|subsequent) turns|until the spell ends|again|move|direct|cause|repeat|attack|lash|ram)/i.test(text)
    || /(?:on (?:each of )?your (?:later|subsequent) turns|until the spell ends)[^.!?]{0,50}\b(?:as a bonus action|use a bonus action)/i.test(text)
    || /(?:此后|后续|随后|持续时间内|法术结束前|每(?:个)?回合)[^。；]{0,24}(?:用|以|作为)(?:一个)?附赠动作/.test(text)
    || /(?:用|以|作为)(?:一个)?附赠动作[^。；]{0,20}(?:再次|移动|发动|造成|命令|操控|引导)/.test(text)
  ) {
    return { activationType: "bonus", condition: "" };
  }

  if (
    /(?:on (?:each of )?your (?:later|subsequent )?turns|until the spell ends)[^.!?]{0,50}\b(?:as an? (?:magic )?action|use your (?:magic )?action|take a magic action)/i.test(text)
    || /(?:as an? (?:magic )?action|use your action)\b[^.!?]{0,50}\b(?:on (?:each of )?your (?:later|subsequent )?turns|again|repeat|attack|direct|move)/i.test(text)
    || /(?:此后|后续|随后|持续时间内|法术结束前|每(?:个)?回合)[^。；]{0,24}(?:用|以|作为)(?:你的|一个)?(?:魔法)?动作/.test(text)
    || /(?:用|以|作为)(?:你的|一个)?(?:魔法)?动作[^。；]{0,20}(?:再次|移动|发动|造成|重复|操控|引导)/.test(text)
  ) {
    return { activationType: "action", condition: "" };
  }

  if (
    /(?:until the spell ends|for the duration)[^.!?]{0,60}\b(?:as a reaction|use your reaction)/i.test(text)
    || /(?:持续时间内|法术结束前|持续期间)[^。；]{0,24}(?:用|以|作为)(?:你的|一个)?反应/.test(text)
  ) {
    return { activationType: "reaction", condition: "" };
  }

  if (
    /\b(?:each of your turns|on each of your subsequent turns|starts? its turn|ends? its turn|at the end of each of its turns|at the start of each of its turns|repeat(?:s|ing)? the saving throw)\b/i.test(text)
    || /\benters?\s+(?:the|this|its|that)\b[^.!?]{0,40}\bfor the first time\b/i.test(text)
    || /\benters?\s+the\s+(?:area|space|wall|sphere|cube|cylinder|zone|emanation)\b/i.test(text)
    || /首次进入|第一次进入|每(?:个)?回合(?:开始|结束)|在其回合(?:开始|结束)时|后续(?:的)?回合|重复(?:进行)?(?:此|该|一次)?[^。；，,]{0,8}豁免/.test(text)
  ) {
    return { activationType: "", condition: "ongoing turn trigger" };
  }

  return null;
}
