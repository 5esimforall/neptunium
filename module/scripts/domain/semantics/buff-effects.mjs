// @ts-check

import {
  ABILITY_CODE_MAP,
  DAMAGE_TYPES,
  STANDARD_DND5E_CONDITIONS,
  flattenEntryStrings,
  getDamageTypesFromText,
} from "../conversion-utils.mjs";
import {
  VALID_DAMAGE_TYPES,
  ZH_ABILITY_MAP,
  ZH_CONDITION_MAP,
  ZH_DAMAGE_TYPE_MAP,
  ZH_SENSE_MAP,
  normalizeDamageTypeToken,
} from "../dnd5e/dnd5e-rules.mjs";
import { splitSentences, unwrapFormattingTags } from "./prose-sentences.mjs";

/** @typedef {import('../../../../types/fiveetools.d.ts').Raw5etoolsSpell} Raw5etoolsSpell */
/** @typedef {import('../../../../types/rule-semantics.d.ts').BuffChangeIr} BuffChangeIr */
/** @typedef {import('../../../../types/rule-semantics.d.ts').BuffEffectIr} BuffEffectIr */

const EMBEDDED_META_BLOCK_RE = /^(?:升环施法(?:效应)?|升阶显现|高环施法(?:效应)?|使用更高环阶(?:的)?法术位|更高环阶|戏法强化|灵能消耗|心灵成分|数据|At Higher Levels|Using a Higher-Level Spell Slot|Cantrip Upgrade|Intensify|Psi Cost|Psychic Components|Statistics)/i;
const PURE_ITEM_ENCHANT_START_RE = /^(?:you touch an? (?:nonmagical )?(?:weapon|piece of ammunition|shield|suit of armor|object|item)\b|(?:you create an? (?:[^.!?]{0,40}\b)?(?:wall|eye|sensor|cauldron|lantern|orb|hydrant|illusion|dragon)\b|an? (?:invisible|nonmagical|magical)?\s*wall of\b)|你触碰(?:一件|一把)?(?:非魔法)?(?:武器|弹药|防具|护甲|挥砍武器|近战武器|远程武器|盾牌)|你(?:触碰|接触|守护)(?:一件|一个|一片)[^。；]{0,12}(?:物件|物品|物体|叶子)|(?:一面|一座)[^。；]{0,14}(?:墙|牢笼|监狱)|你(?:在[^。；]{0,28})?(?:召唤|唤出|创造|显化)[^。；]{0,16}(?:消防栓|大铁釜|大釜|幽灵提灯|提灯|黑色宝珠|宝珠|阴影巨龙|守护之灵栖居于一艘))/i;
const EXCLUSIVE_CHOICE_CUE_RE = /\bchoose\s+(?:one\s+of\s+the\s+following|between|either)\b|\b(?:Lower Planes or Upper Planes|Upper Planes or Lower Planes)\b|从以下[^。；]{0,12}中选择|施法时选择你使用的(?:法术)?版本|选择以下(?:一|1)项|获得以下效应之一/i;

const ZH_DMG_TYPE_PATTERN = Object.keys(ZH_DAMAGE_TYPE_MAP)
  .filter(k => !k.includes("生命") && k !== "治疗")
  .sort((a, b) => b.length - a.length)
  .join("|");
const EN_DMG_TYPE_PATTERN = DAMAGE_TYPES.join("|");
const EN_PHYSICAL_TYPES = new Set(["bludgeoning", "piercing", "slashing"]);
const ZH_COND_TOKEN_PATTERN = Object.keys(ZH_CONDITION_MAP).sort((a, b) => b.length - a.length).join("|");
const EN_COND_WORDS_RE = /\b(blinded|charmed|deafened|exhaustion|frightened|grappled|incapacitated|invisible|paralyzed|petrified|poisoned|prone|restrained|stunned|unconscious)\b/gi;

const ZH_MOD_ABILITY_RE_MAP = Object.freeze({
  敏捷: "dex",
  体质: "con",
  感知: "wis",
  智力: "int",
  魅力: "cha",
  施法属性: "mod",
});

/** @type {Readonly<Record<string, string>>} */
const SPEED_TYPE_MAP = Object.freeze({
  fly: "fly",
  flying: "fly",
  飞行: "fly",
  swim: "swim",
  swimming: "swim",
  游泳: "swim",
  climb: "climb",
  climbing: "climb",
  攀爬: "climb",
  burrow: "burrow",
  burrowing: "burrow",
  掘穴: "burrow",
});

/** @type {ReadonlySet<string>} */
const EN_SENSE_SET = new Set(["darkvision", "blindsight", "truesight", "tremorsense"]);

const EN_OBJECT_SUBJECT_RE = /\b(?:the|this|a|each)\s+(?:wall|barrier|sphere|cube|dome|cylinder|portal|door|object|vehicle|ship|vessel|weapon|armor|shield|construct|statue|pillar|cloud|fog|hand|hound|eye|disk|servant|spirit|steed|mount|familiar|illusion|clone|image|duplicate|tentacle|vine|blade|sword)\b[^.!?]{0,24}\b(?:has|have|gains?|is|are|becomes?|increases?)\b/i;
const ZH_OBJECT_SUBJECT_RE = /(?:该|此|这[道座艘件面个条]?|每[道座艘件面个条]?)?(?:通道|法墙|墙壁|墙体|屏障|壁垒|球体|穹顶|传送门|门|船|船只|载具|物件|物体|物品|武器|护甲(?!等级|值)|盾牌|构装体|雕像|石柱|浓雾|云团|分身|幻影|触须|藤蔓|羽翼|灵体|坐骑|魔宠)[^。；]{0,24}(?:具有|拥有|获得|免疫|变为|提高|增加)/;

const EN_STATBLOCK_OBJECT_RE = /\b(?:AC\s+\d+\s+and\s+\d+\s+hit\s+points?|\d+\s+hit\s+points?\b|(?:can'?t|cannot)\s+be\s+dispelled\b|\bdisintegrate\b|damage\s+threshold\b|each\s+(?:panel|section|10-foot)\b)/i;
const ZH_STATBLOCK_OBJECT_RE = /\d+\s*点?生命值|生命值为?\s*\d+|护甲等级\s*(?:AC\s*)?(?:(?<!变)为|等于)\s*(?:\d+|你的法术豁免)|AC\s*(?:为|等于)\s*\d+|伤害阈值|无法被[^。；]{0,6}解除魔法|不能被[^。；]{0,6}解除魔法|(?:该船|此盾|该物件|该幻象|该墙|此墙|此牢笼|宝珠|提灯|大釜|消防栓)/;

const EN_EXCLUSION_GUARD_RE = /\b(?:learn whether|overcome|ignores?|ignoring|loses?|lose|removed?|suppress(?:es|ed)?|negates?|aren'?t affected|are unaffected|is unaffected|cannot be affected|can'?t be affected|immune to (?:this|the) (?:spell|effect)|automatically\s+succeeds?|succeeds?\s+automatically|if\s+(?:it|the\s+target|a\s+creature|they)\s+(?:is|are)\s+immune|(?:creature|target)s?[^.!?]{0,40}\bthat\s+(?:is|are|have|has)\s+immun)/i;
const ZH_EXCLUSION_GUARD_RE = /得知[^。；]{0,16}(?:抗性|免疫)|克服[^。；]{0,14}(?:抗性|免疫)|无视[^。；]{0,14}(?:抗性|免疫)|失去[^。；]{0,12}(?:抗性|免疫)|将免疫视为抗性|不受此法术|不受本法术|不受影响|自动(?:通过|成功|豁免成功)|(?:若|如果)[^。；，,]{0,14}免疫|对[^。；，,]{0,14}免疫的生物|免疫[^。；，,]{0,14}的生物|无法被(?:魅惑|恐慌|麻痹|中毒|目盲|耳聋)的生物/;

const EN_CONDITIONAL_TRIGGER_RE = /\b(?:on a failed save|if (?:it|the target|a creature|they) fails?|when you take\b|when (?:it|the target|a creature) (?:takes?|hits?)|as a reaction|use (?:your|its) reaction|roll a d\d+|on a roll of|on a hit|whether\s+(?:you|it|the\s+target)\s+hit\s+or\s+miss|until\s+the\s+end\s+of\s+that\s+turn|while submerged|while in (?:dim light|darkness|water))\b/i;
const ZH_CONDITIONAL_TRIGGER_RE = /(?:若|如果)[^。；，,]{0,12}(?:豁免失败|未通过|原本就|浸没|处于微光|处于黑暗|命中)|掷出\s*\d+\s*时|(?:用|以)你的?反应[^。；]{0,14}(?:加到|增加|提高|获得)|对该次伤害的抗性|摄入性毒素|每(?:个)?回合结束时|直至达到其最大|每(?:提升|降低|增加)[^。；，,]{0,8}级别|只要至少一|处于(?:时间)?停滞(?:期间)?|陷入[^。；，,]{0,4}失能/;

const EN_DEBUFF_GUARD_RE = /\b(?:reduces?|reduced|decreases?|decreased|penalty|halved|drops? to 0|becomes? 0|minus|-\d+)\b/i;
const ZH_DEBUFF_GUARD_RE = /(?:降低|减少|减半|变为\s*0|降至\s*0|减值|-\s*\d+)/;

const EN_INLINE_BINARY_CHOICE_RE = /^(?<prefix>.*?\b(?:immune\s+to|resistance\s+(?:to|against)|immunity\s+to|becomes?|gains?|have|has)\s+)(?<partA>[^(.!?]+?)\s*\((?<labelA>[^)]+)\)\s+or\s+(?<partB>[^(.!?]+?)\s*\((?<labelB>[^)]+)\)(?<suffix>[.!?;]?)$/i;
const EN_UNPARSED_PAREN_CHOICE_RE = /\([^)]+\)\s+or\s+[^.!?;]*\([^)]+\)/i;

const EN_CHOICE_RESIST_RE = /(?:has|have|gains?)\s+(?<mode>resistance|immunity)\s+(?:to|against)\s+one\s+(?:damage\s+)?type\s+of\s+your\s+choice\s*[:\s]\s*(?<list>[^.!?]+)/i;
const ZH_CHOICE_RESIST_RE = /(?:任选|选择(?:以下)?)(?:一|1)种(?:伤害)?类型[^。；]{0,16}(?<mode>抗性|免疫)[：:，,]?(?<list>[^。；]+)/;
const ZH_CHOICE_RESIST_REV_RE = /(?<list>(?:(?:强酸|酸蚀|钝击|寒冷|冷冻|冰冷|火焰|力场|闪电|暗蚀|黯蚀|死灵|穿刺|毒素|心灵|精神|光耀|光辉|挥砍|雷鸣)(?:[、，,\s]*|或|和|及)?){2,})中的(?:一|1)种[^。；]{0,12}(?<mode>抗性|免疫)/;

const EN_AC_BONUS_RE = /\+(\d+)\s+bonus\s+to\s+(?:AC|Armor Class)(?:\s+and\s+saving\s+throws)?\b/gi;
const ZH_AC_BONUS_RE = /(?:AC|护甲等级)(?:获得|增加|提高|提升)\s*\+?\s*(\d+)\s*(?:点)?(?:加值)?/g;
const EN_AC_FORMULA_RE = /\bbase\s+(?:AC|Armor Class)\s+becomes\s+(\d+)\s*(?:\+|plus)\s*(?:its|your|their)\s+(Dexterity|Constitution|Wisdom|Intelligence|Charisma|spellcasting ability)\s+modifier\b/i;
const ZH_AC_FORMULA_RE = /基础\s*(?:AC|护甲等级)\s*变为\s*(\d+)\s*(?:\+|加上|加)\s*(?:其|你|目标)?的?(敏捷|体质|感知|智力|魅力|施法属性)调整值(?!\s*\+)/;
const EN_AC_MIN_RE = /\b(?:AC|Armor Class)\s+(?:can'?t|cannot)\s+be\s+less\s+than\s+(\d+)\b|\b(?:AC|Armor Class)\s+of\s+(\d+)\s+if\s+(?:its|your|their)\s+(?:AC|Armor Class)\s+is\s+lower(?:\s+than\s+(?:that|\d+))?\b/i;
const ZH_AC_MIN_RE = /(?:AC|护甲等级)(?:变为\s*(\d+)\s*[（(]如果原本(?:不高于|低于)此值[）)]|(?:不能|无法|不会)低于\s*(\d+))/;
const EN_SAVE_BONUS_RE = /\+(\d+)\s+bonus\s+to\s+(?:AC\s+and\s+)?saving\s+throws\b/gi;
const ZH_SAVE_BONUS_RE = /所有豁免(?:检定)?(?:获得|增加|提高)\s*\+?\s*(\d+)\s*(?:点)?(?:加值)?/g;
const EN_SPEED_ADD_RE = /(?<!\b(?:fly|flying|swim|swimming|climb|climbing|burrow|burrowing)\s+)\b(?:walking\s+)?speed\s+increases\s+by\s+(\d+)\s+feet\b/gi;
const ZH_SPEED_ADD_RE = /(?<![飞游攀掘][行泳爬穴])(?:步行|移动)?速度(?:增加|提高|提升)\s*(\d+)\s*英?尺/g;
const EN_SPEED_MUL_RE = /\bspeed\s+is\s+(doubled|tripled)\b/i;
const ZH_SPEED_MUL_RE = /(?:步行|移动)?速度(?:(翻倍|加倍)|变为\s*(两|二|三|2|3)\s*倍)/;
const EN_SPEED_GRANT_RE = /\b(?:gains?|have|has|giving\s+(?:you|it|the\s+target|them)|grants?\s+(?:you|it|the\s+target|them))\s+a\s+(flying|fly|swimming|swim|climbing|climb|burrowing|burrow)\s+speed\s+of\s+(\d+)\s+feet(?:\s+and\s+can\s+(hover))?/gi;
const ZH_SPEED_GRANT_RE = /获得\s*(\d+)\s*英?尺(?:的)?(飞行|游泳|攀爬|掘穴)速度(?:[^。；]{0,8}(?:可以)?(悬浮|悬停))?/g;
const EN_SENSE_GRANT_RE = /\b(?:gains?|have|has)\s+(darkvision|blindsight|truesight|tremorsense)\s+(?:out\s+to\s+a\s+range\s+of\s+|with\s+a\s+range\s+of\s+|of\s+)?(\d+)\s+feet\b/gi;
const EN_TRUESEEING_PHB_RE = /\bhas\s+truesight,\s+[^.!?]{0,100}\ball\s+out\s+to\s+a\s+range\s+of\s+(\d+)\s+feet\b/i;
const ZH_SENSE_GRANT_RE = /获得\s*(\d+)\s*英?尺(?:范围内|半径)?(?:的)?(?:\{@sense\s+([^|}]+)(?:\|[^}]+)?\}|(黑暗视觉|盲视|真实视觉|真视|震颤感知))/g;

const EN_RESIST_TYPED_RE = new RegExp(
  `\\b(?:has|have|gains?)\\s+resistance\\s+(?:to|against)\\s+(?<nonmag>nonmagical\\s+)?(?<types>(?:(?:${EN_DMG_TYPE_PATTERN})(?:,\\s*(?:(?:and|or)\\s+)?|\\s+(?:and|or)\\s+)?)+)\\s*damage\\b(?:\\s+(?<postNonmag>from\\s+nonmagical\\s+(?:attacks?|weapons?)))?`,
  "gi",
);
const ZH_RESIST_TYPED_RE = new RegExp(
  `(?<!除[^。；，,]{0,4})(?:(?:获得|具有)对|对)\\s*(?<nonmag>(?:来自)?非魔法(?:攻击|武器)?(?:造成)?的)?\\s*(?<types>(?:(?:${ZH_DMG_TYPE_PATTERN})(?:[、，,\\s]*|和|与|以及)?)+)\\s*伤害(?:的|具有)?抗性`,
  "g",
);
const EN_IMMUNE_CLAUSE_RE = /\b(?:is|are|has|have|gains?)\s+immun(?:e|ity)\s+to\s+(?<clause>[^.!?;]+)/gi;
const ZH_IMMUNE_DMG_TYPED_RE = new RegExp(
  `(?<!除[^。；，,]{0,4})(?:(?:(?:获得|具有)对|对)\\s*(?<types1>(?:(?:${ZH_DMG_TYPE_PATTERN})(?:[、，,\\s]*|和|与|以及)?)+)\\s*伤害(?:的|具有)?免疫|免疫\\s*(?<types2>(?:(?:${ZH_DMG_TYPE_PATTERN})(?:[、，,\\s]*|和|与|以及)?)+)\\s*伤害)`,
  "g",
);
const ZH_IMMUNE_COND_RE = new RegExp(
  `免疫\\s*(?<conds>(?:(?:\\{@condition\\s+[^}]+\\}|${ZH_COND_TOKEN_PATTERN})(?:状态)?(?:[、，,\\s]*|和|与|以及|或)?)+)(?:状态)?`,
  "g",
);

/**
 * Unwrap formatting and rule/sense tags while preserving `{@condition ...}` tags for condition-immunity parsing.
 * @param {string} raw
 * @returns {string}
 */
function normalizeBuffProse(raw) {
  return unwrapFormattingTags(raw)
    .replace(/\{@variantrule\s+([^|}]+)(?:\|[^|}]*)?(?:\|([^}]+))?\}/gi, (_, base, disp) => (disp || base).trim())
    .replace(/\{@sense\s+([^|}]+)(?:\|[^|}]*)?(?:\|([^}]+))?\}/gi, (_, base, disp) => (disp || base).trim())
    .replace(/\{@(?:action|skill|book|quickref)\s+([^|}]+)(?:\|[^|}]*)?(?:\|([^}]+))?\}/gi, (_, base, disp) => (disp || base).trim())
    .replace(/\{@hitYourSpellAttack[^}]*\}/gi, "")
    .replace(/\{@dice\s+([^|}]+)(?:\|[^}]+)?\}/gi, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Extract all Chinese damage type tokens from a type-list substring.
 * @param {string} text
 * @returns {string[]}
 */
function extractZhDamageTypes(text) {
  /** @type {string[]} */
  const out = [];
  const rx = new RegExp(`(${ZH_DMG_TYPE_PATTERN})`, "g");
  for (const m of text.matchAll(rx)) {
    const mapped = normalizeDamageTypeToken(m[1]);
    if (VALID_DAMAGE_TYPES.has(mapped) && !out.includes(mapped)) {
      out.push(mapped);
    }
  }
  return out;
}

/**
 * Determine whether a sentence has exclusionary, trigger-gated, object-subject, or debuff context
 * that makes automatic buff synthesis unsafe.
 * @param {string} sentence
 * @returns {boolean}
 */
function isUnsafeBuffSentence(sentence) {
  return EN_OBJECT_SUBJECT_RE.test(sentence)
    || ZH_OBJECT_SUBJECT_RE.test(sentence)
    || EN_STATBLOCK_OBJECT_RE.test(sentence)
    || ZH_STATBLOCK_OBJECT_RE.test(sentence)
    || EN_EXCLUSION_GUARD_RE.test(sentence)
    || ZH_EXCLUSION_GUARD_RE.test(sentence)
    || EN_CONDITIONAL_TRIGGER_RE.test(sentence)
    || ZH_CONDITIONAL_TRIGGER_RE.test(sentence)
    || EN_DEBUFF_GUARD_RE.test(sentence)
    || ZH_DEBUFF_GUARD_RE.test(sentence);
}

/**
 * Resolve an English or Chinese condition token onto a canonical `dnd5e` condition ID.
 * @param {string} raw
 * @returns {string}
 */
function normalizeBuffConditionToken(raw) {
  const cleaned = raw.trim().replace(/^the\s+/i, "").replace(/\s+condition$/i, "").replace(/状态$/, "").trim();
  const mapped = ZH_CONDITION_MAP[/** @type {keyof typeof ZH_CONDITION_MAP} */ (cleaned)]
    ?? cleaned.toLowerCase();
  return STANDARD_DND5E_CONDITIONS.has(mapped) ? mapped : "";
}

/**
 * Parse AC, saving-throw, movement, damage-trait, condition-immunity, and sense changes from one safe sentence.
 * @param {string} rawSentence
 * @returns {BuffChangeIr[]}
 */
export function extractBuffChangesFromSentence(rawSentence) {
  const sentence = normalizeBuffProse(rawSentence);
  if (!sentence || isUnsafeBuffSentence(sentence) || EN_UNPARSED_PAREN_CHOICE_RE.test(sentence)) {
    return [];
  }

  /** @type {BuffChangeIr[]} */
  const changes = [];
  const plainForNonCond = sentence.replace(/\{@condition\s+([^|}]+)(?:\|[^}]+)?\}/gi, "$1");

  // AC bonus
  for (const m of plainForNonCond.matchAll(EN_AC_BONUS_RE)) {
    const val = Number(m[1]);
    if (val >= 1 && val <= 10) changes.push({ kind: "ac-bonus", value: String(val) });
  }
  for (const m of plainForNonCond.matchAll(ZH_AC_BONUS_RE)) {
    const val = Number(m[1]);
    if (val >= 1 && val <= 10) changes.push({ kind: "ac-bonus", value: String(val) });
  }

  // AC base calculation (Mage Armor / Greater Mage Armor)
  const mEnFormula = EN_AC_FORMULA_RE.exec(plainForNonCond);
  if (mEnFormula) {
    const baseNum = Number(mEnFormula[1]);
    const abilName = mEnFormula[2].toLowerCase();
    if (baseNum >= 10 && baseNum <= 22) {
      if (baseNum === 13 && abilName === "dexterity") {
        changes.push({ kind: "ac-calc-mage", value: "mage" });
      } else if (abilName === "spellcasting ability") {
        changes.push({ kind: "ac-formula", value: `${baseNum} + @mod` });
      } else {
        const ab = ABILITY_CODE_MAP[abilName] ?? "";
        if (ab) changes.push({ kind: "ac-formula", value: `${baseNum} + @abilities.${ab}.mod` });
      }
    }
  } else {
    const mZhFormula = ZH_AC_FORMULA_RE.exec(plainForNonCond);
    if (mZhFormula) {
      const baseNum = Number(mZhFormula[1]);
      const ab = ZH_MOD_ABILITY_RE_MAP[/** @type {keyof typeof ZH_MOD_ABILITY_RE_MAP} */ (mZhFormula[2])] ?? "";
      if (baseNum >= 10 && baseNum <= 22 && ab) {
        if (baseNum === 13 && ab === "dex") {
          changes.push({ kind: "ac-calc-mage", value: "mage" });
        } else if (ab === "mod") {
          changes.push({ kind: "ac-formula", value: `${baseNum} + @mod` });
        } else {
          changes.push({ kind: "ac-formula", value: `${baseNum} + @abilities.${ab}.mod` });
        }
      }
    }
  }

  // AC minimum floor (Barkskin)
  const mEnMin = EN_AC_MIN_RE.exec(plainForNonCond);
  const mZhMin = ZH_AC_MIN_RE.exec(plainForNonCond);
  const minRaw = mEnMin?.[1] ?? mEnMin?.[2] ?? mZhMin?.[1] ?? mZhMin?.[2] ?? "";
  if (minRaw) {
    const minVal = Number(minRaw);
    if (minVal >= 10 && minVal <= 25) {
      changes.push({ kind: "ac-min", value: String(minVal) });
    }
  }

  // Global save bonus
  for (const m of plainForNonCond.matchAll(EN_SAVE_BONUS_RE)) {
    const val = Number(m[1]);
    if (val >= 1 && val <= 10) changes.push({ kind: "save-bonus", value: String(val) });
  }
  for (const m of plainForNonCond.matchAll(ZH_SAVE_BONUS_RE)) {
    const val = Number(m[1]);
    if (val >= 1 && val <= 10) changes.push({ kind: "save-bonus", value: String(val) });
  }

  // Speed additive
  for (const m of plainForNonCond.matchAll(EN_SPEED_ADD_RE)) {
    const val = Number(m[1]);
    if (val >= 5 && val <= 120) changes.push({ kind: "speed-add", value: String(val) });
  }
  for (const m of plainForNonCond.matchAll(ZH_SPEED_ADD_RE)) {
    const val = Number(m[1]);
    if (val >= 5 && val <= 120) changes.push({ kind: "speed-add", value: String(val) });
  }

  // Speed multiply
  const mEnMul = EN_SPEED_MUL_RE.exec(plainForNonCond);
  if (mEnMul) {
    changes.push({ kind: "speed-multiply", value: /tripled/i.test(mEnMul[1]) ? "3" : "2" });
  } else {
    const mZhMul = ZH_SPEED_MUL_RE.exec(plainForNonCond);
    if (mZhMul) {
      const mul = mZhMul[2] === "三" || mZhMul[2] === "3" ? "3" : "2";
      changes.push({ kind: "speed-multiply", value: mul });
    }
  }

  // Special movement speeds (fly/swim/climb/burrow + hover)
  for (const m of plainForNonCond.matchAll(EN_SPEED_GRANT_RE)) {
    const speedKey = SPEED_TYPE_MAP[m[1].toLowerCase()];
    const val = Number(m[2]);
    if (speedKey && val >= 5 && val <= 300) {
      changes.push({ kind: "speed-grant", target: speedKey, value: String(val) });
      if (m[3]) changes.push({ kind: "speed-grant", target: "hover", value: "true" });
    }
  }
  for (const m of plainForNonCond.matchAll(ZH_SPEED_GRANT_RE)) {
    const val = Number(m[1]);
    const speedKey = SPEED_TYPE_MAP[m[2]];
    if (speedKey && val >= 5 && val <= 300) {
      changes.push({ kind: "speed-grant", target: speedKey, value: String(val) });
      if (m[3]) changes.push({ kind: "speed-grant", target: "hover", value: "true" });
    }
  }

  // Damage resistances (skip explicit "choice" phrasings, which are handled by the choice extractor)
  if (!/\b(?:your choice|chosen damage type)\b|自选|所选|选择/i.test(plainForNonCond)) {
    if (/\b(?:has|have|gains?)\s+resistance\s+(?:to|against)\s+all\s+damage\b(?!\s*(?:except|other than))/i.test(plainForNonCond)) {
      changes.push({ kind: "damage-resist", value: "ALL" });
    }
    if (!/除[^。；]{1,16}(?:以)?外[^。；]{0,8}所有伤害/.test(plainForNonCond) && /(?:获得|具有)对所有伤害的抗性|对所有伤害(?:具有)?抗性/.test(plainForNonCond)) {
      changes.push({ kind: "damage-resist", value: "ALL" });
    }

    for (const m of plainForNonCond.matchAll(EN_RESIST_TYPED_RE)) {
      const isNonmag = Boolean(m.groups?.nonmag || m.groups?.postNonmag);
      for (const dt of getDamageTypesFromText(`${m.groups?.types ?? ""} damage`)) {
        changes.push({
          kind: "damage-resist",
          value: dt,
          ...(isNonmag && EN_PHYSICAL_TYPES.has(dt) ? { bypasses: ["mgc"] } : {}),
        });
      }
    }
    for (const m of plainForNonCond.matchAll(ZH_RESIST_TYPED_RE)) {
      const isNonmag = Boolean(m.groups?.nonmag);
      for (const dt of extractZhDamageTypes(m.groups?.types ?? "")) {
        changes.push({
          kind: "damage-resist",
          value: dt,
          ...(isNonmag && EN_PHYSICAL_TYPES.has(dt) ? { bypasses: ["mgc"] } : {}),
        });
      }
    }
  }

  // Damage & condition immunities (EN combined clause + ZH separate clauses)
  for (const m of sentence.matchAll(EN_IMMUNE_CLAUSE_RE)) {
    const clause = (m.groups?.clause ?? "").split(
      /,?\s*(?:and\s+)?(?:you|it|the\s+target|a\s+creature|they)\s+(?:has|have|gains?|is|are)\b|,?\s*(?:and\s+)?(?:has|have|gains?)?\s*(?:resistance|resistant|vulnerable|vulnerability|weakness)\s+(?:to|against)\b/i,
    )[0] ?? "";
    const plainClause = clause.replace(/\{@condition\s+([^|}]+)(?:\|[^}]+)?\}/gi, "$1");
    if (/\ball\s+damage\b(?!\s*(?:except|other than))/i.test(plainClause)) {
      changes.push({ kind: "damage-immune", value: "ALL" });
    }
    for (const dmgMatch of plainClause.matchAll(new RegExp(`(?<list>(?:(?:${EN_DMG_TYPE_PATTERN})(?:,\\s*(?:(?:and|or)\\s+)?|\\s+(?:and|or)\\s+)?)+)\\s*damage\\b`, "gi"))) {
      for (const dt of getDamageTypesFromText(`${dmgMatch.groups?.list ?? ""} damage`)) {
        changes.push({ kind: "damage-immune", value: dt });
      }
    }
    for (const cTag of clause.matchAll(/\{@condition\s+([^|}]+)(?:\|[^}]+)?\}(\s*(?:condition|[,、]|and\b|or\b|$))?/gi)) {
      const tailSlice = clause.slice((cTag.index ?? 0) + cTag[0].length).trim();
      if (/^(?:creatures?|targets?)\b/i.test(tailSlice)) continue;
      const cond = normalizeBuffConditionToken(cTag[1]);
      if (cond) changes.push({ kind: "condition-immune", value: cond });
    }
    const noTagsClause = clause.replace(/\{@condition\s+[^}]+\}/gi, " ");
    if (/\bcondition\b/i.test(noTagsClause) || /:\s*$/.test(plainClause) || /\bthe\s+[a-z]+\s+condition\b/i.test(noTagsClause)) {
      for (const cWord of noTagsClause.matchAll(EN_COND_WORDS_RE)) {
        const tailSlice = noTagsClause.slice((cWord.index ?? 0) + cWord[0].length).trim();
        if (/^(?:creatures?|targets?)\b/i.test(tailSlice)) continue;
        const cond = normalizeBuffConditionToken(cWord[1]);
        if (cond) changes.push({ kind: "condition-immune", value: cond });
      }
    }
  }

  if (!/除[^。；]{1,16}(?:以)?外[^。；]{0,8}所有伤害/.test(plainForNonCond) && /(?:获得|具有)对所有伤害的免疫|对所有伤害(?:具有)?免疫|免疫所有伤害/.test(plainForNonCond)) {
    changes.push({ kind: "damage-immune", value: "ALL" });
  }
  for (const m of plainForNonCond.matchAll(ZH_IMMUNE_DMG_TYPED_RE)) {
    for (const dt of extractZhDamageTypes(m.groups?.types1 ?? m.groups?.types2 ?? "")) {
      changes.push({ kind: "damage-immune", value: dt });
    }
  }
  for (const m of sentence.matchAll(ZH_IMMUNE_COND_RE)) {
    const rawCondBlock = m[0];
    if (!rawCondBlock.includes("{@condition") && !rawCondBlock.includes("状态")) continue;
    const plainConds = (m.groups?.conds ?? "").replace(/\{@condition\s+([^|}]+)(?:\|[^}]+)?\}/gi, "$1");
    for (const part of plainConds.split(/[、，,\s和与以及或]+/)) {
      const token = normalizeBuffConditionToken(part);
      if (token) changes.push({ kind: "condition-immune", value: token });
    }
  }

  // Senses
  for (const m of plainForNonCond.matchAll(EN_SENSE_GRANT_RE)) {
    const sense = m[1].toLowerCase();
    const val = Number(m[2]);
    if (EN_SENSE_SET.has(sense) && val >= 5 && val <= 300) {
      changes.push({ kind: "sense-grant", target: sense, value: String(val) });
    }
  }
  const mTrueSeeing = EN_TRUESEEING_PHB_RE.exec(plainForNonCond);
  if (mTrueSeeing) {
    const val = Number(mTrueSeeing[1]);
    if (val >= 5 && val <= 300) {
      changes.push({ kind: "sense-grant", target: "truesight", value: String(val) });
    }
  }
  for (const m of plainForNonCond.matchAll(ZH_SENSE_GRANT_RE)) {
    const val = Number(m[1]);
    const rawSense = (m[2] || m[3] || "").trim();
    const sense = rawSense === "真视"
      ? "truesight"
      : (ZH_SENSE_MAP[/** @type {keyof typeof ZH_SENSE_MAP} */ (rawSense)] ?? rawSense.toLowerCase());
    if (EN_SENSE_SET.has(sense) && val >= 5 && val <= 300) {
      changes.push({ kind: "sense-grant", target: sense, value: String(val) });
    }
  }

  return deduplicateChanges(changes);
}

/**
 * Deduplicate extracted `BuffChangeIr` entries stably by semantic identity.
 * @param {BuffChangeIr[]} changes
 * @returns {BuffChangeIr[]}
 */
function deduplicateChanges(changes) {
  /** @type {BuffChangeIr[]} */
  const out = [];
  const seen = new Set();
  for (const ch of changes) {
    const sig = `${ch.kind}|${ch.target ?? ""}|${ch.value}|${(ch.bypasses ?? []).join(",")}`;
    if (seen.has(sig)) continue;
    seen.add(sig);
    out.push(ch);
  }
  return out;
}

/**
 * Extract single-type choice effects such as *Protection from Energy*.
 * @param {string[]} allTexts
 * @returns {BuffEffectIr[] | null}
 */
function extractChoiceResistanceEffects(allTexts) {
  for (const rawText of allTexts) {
    const text = normalizeBuffProse(rawText);
    const mEn = EN_CHOICE_RESIST_RE.exec(text);
    if (mEn?.groups) {
      const isImm = /^immun/i.test(mEn.groups.mode);
      const kind = isImm ? "damage-immune" : "damage-resist";
      const types = getDamageTypesFromText(`${mEn.groups.list} damage`);
      if (types.length >= 2) {
        return types.map(type => ({
          slug: `${isImm ? "immune" : "resist"}-${type}`,
          label: `${type[0].toUpperCase()}${type.slice(1)} ${isImm ? "Immunity" : "Resistance"}`,
          labelChoice: { kind, damageType: type },
          changes: [{ kind, value: type }],
        }));
      }
    }

    const mZh = ZH_CHOICE_RESIST_RE.exec(text) ?? ZH_CHOICE_RESIST_REV_RE.exec(text);
    if (mZh?.groups) {
      const isImm = mZh.groups.mode === "免疫";
      const kind = isImm ? "damage-immune" : "damage-resist";
      const types = extractZhDamageTypes(mZh.groups.list);
      if (types.length >= 2) {
        return types.map(type => ({
          slug: `${isImm ? "immune" : "resist"}-${type}`,
          label: `${type[0].toUpperCase()}${type.slice(1)} ${isImm ? "Immunity" : "Resistance"}`,
          labelChoice: { kind, damageType: type },
          changes: [{ kind, value: type }],
        }));
      }
    }
  }
  return null;
}

/**
 * Extract structured mutually exclusive mode/form options (e.g., *Guardian of Nature*, *Synesthesia*, *Alter Self*).
 * @param {unknown[]} nodes
 * @returns {{ options: Array<{ title: string, sentences: string[] }>, sharedSentences: string[] }}
 */
function partitionStructuredOptions(nodes) {
  /** @type {Array<{ title: string, sentences: string[] }>} */
  const options = [];
  /** @type {string[]} */
  const sharedSentences = [];
  /** @type {{ title: string, sentences: string[] } | null} */
  let activeOption = null;

  for (const node of nodes) {
    if (typeof node === "string") {
      const unwrapped = unwrapFormattingTags(node);
      const boldLead = /^\s*\{@(?:b|bold)\s+([^}]+)\}\s*(.*)$/i.exec(node);
      if (boldLead) {
        const title = boldLead[1].replace(/[。.:：]+$/, "").trim();
        const rest = normalizeBuffProse(boldLead[2]);
        activeOption = { title, sentences: rest ? splitSentences(rest) : [] };
        options.push(activeOption);
      } else {
        const sents = splitSentences(normalizeBuffProse(unwrapped));
        if (activeOption) activeOption.sentences.push(...sents);
        else sharedSentences.push(...sents);
      }
      continue;
    }

    if (!node || typeof node !== "object" || Array.isArray(node)) continue;
    const obj = /** @type {Record<string, unknown>} */ (node);
    const nameRaw = typeof obj.name === "string" ? obj.name.trim() : "";
    if (nameRaw && EMBEDDED_META_BLOCK_RE.test(nameRaw)) continue;

    if (obj.type === "list" && Array.isArray(obj.items)) {
      const namedItems = obj.items.filter(it => it && typeof it === "object" && !Array.isArray(it) && typeof (/** @type {any} */ (it)).name === "string");
      if (namedItems.length >= 2) {
        activeOption = null;
        for (const it of namedItems) {
          const itemObj = /** @type {Record<string, unknown>} */ (it);
          const itemTitle = String(itemObj.name ?? "").replace(/[。.:：]+$/, "").trim();
          const itemStrs = flattenEntryStrings(itemObj.entries ?? itemObj.entry ?? itemObj).map(normalizeBuffProse);
          options.push({ title: itemTitle, sentences: itemStrs.flatMap(s => splitSentences(s)) });
        }
      } else {
        const itemStrs = flattenEntryStrings(obj.items).map(normalizeBuffProse).flatMap(s => splitSentences(s));
        if (activeOption) activeOption.sentences.push(...itemStrs);
        else sharedSentences.push(...itemStrs);
      }
      continue;
    }

    if (nameRaw) {
      activeOption = {
        title: nameRaw.replace(/[。.:：]+$/, "").trim(),
        sentences: flattenEntryStrings(obj.entries ?? obj).map(normalizeBuffProse).flatMap(s => splitSentences(s)),
      };
      options.push(activeOption);
      continue;
    }

    const fallbackStrs = flattenEntryStrings(obj).map(normalizeBuffProse).flatMap(s => splitSentences(s));
    if (activeOption) activeOption.sentences.push(...fallbackStrs);
    else sharedSentences.push(...fallbackStrs);
  }

  return { options, sharedSentences };
}

/**
 * Collect a lowercase English-title -> Chinese-title map from translated block headers (`ENG_name` + `name`).
 * @param {Raw5etoolsSpell | null | undefined} chineseSpell
 * @returns {Map<string, string>}
 */
function collectChineseOptionTitleMap(chineseSpell) {
  /** @type {Map<string, string>} */
  const titleMap = new Map();
  if (!chineseSpell || typeof chineseSpell !== "object") return titleMap;
  /** @param {unknown} node */
  const walk = (node) => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const item of node) walk(item);
      return;
    }
    const obj = /** @type {Record<string, unknown>} */ (node);
    if (typeof obj.ENG_name === "string" && typeof obj.name === "string") {
      const en = obj.ENG_name.replace(/[。.:：]+$/, "").trim().toLowerCase();
      const zh = obj.name.replace(/[。.:：]+$/, "").trim();
      if (en && zh && !titleMap.has(en)) titleMap.set(en, zh);
    }
    if (obj.entries) walk(obj.entries);
    if (obj.items) walk(obj.items);
  };
  walk(chineseSpell.entries);
  return titleMap;
}

/**
 * Collect ordered Chinese parenthetical binary choice labels such as `...（下层位面）或...（上层位面）`.
 * @param {Raw5etoolsSpell | null | undefined} chineseSpell
 * @returns {[string, string] | null}
 */
function collectChineseInlineBinaryLabels(chineseSpell) {
  if (!chineseSpell || typeof chineseSpell !== "object" || !chineseSpell.entries) return null;
  const rawStrs = flattenEntryStrings(chineseSpell.entries);
  for (const raw of rawStrs) {
    const clean = normalizeBuffProse(raw);
    const m = /（(?<a>[^（）]{1,24})）\s*或\s*[^。；]*?（(?<b>[^（）]{1,24})）/.exec(clean);
    if (m?.groups?.a && m?.groups?.b) {
      return [m.groups.a.trim(), m.groups.b.trim()];
    }
  }
  return null;
}

/**
 * Extract high-confidence, unconditional buff `BuffEffectIr[]` definitions from a 5etools spell.
 * Emits a single effect carrying multiple `changes[]` for compound buffs (*Haste*, *Warding Bond*, *Investiture*),
 * or multiple selectable `BuffEffectIr`s for explicit exclusive-choice spells (*Protection from Energy*,
 * *Tasha's Otherworldly Guise*, *Guardian of Nature*, *Synesthesia*).
 * @param {Raw5etoolsSpell} structuralSpell
 * @param {{ chineseSpell?: Raw5etoolsSpell | null }} [opts]
 * @returns {BuffEffectIr[]}
 */
export function extractSpellBuffEffects(structuralSpell, opts = {}) {
  if (!structuralSpell || typeof structuralSpell !== "object") return [];
  const hasNonInstantDuration = Array.isArray(structuralSpell.duration)
    && structuralSpell.duration.some(d => d && typeof d === "object" && /** @type {Record<string, unknown>} */ (d).type !== "instant");
  if (!hasNonInstantDuration) return [];
  if (Array.isArray(structuralSpell.miscTags) && structuralSpell.miscTags.includes("SMN")) return [];

  const nodes = Array.isArray(structuralSpell.entries)
    ? structuralSpell.entries
    : (structuralSpell.entries ? [structuralSpell.entries] : []);
  if (!nodes.length) return [];

  const zhTitleMap = collectChineseOptionTitleMap(opts?.chineseSpell);
  const zhBinaryLabels = collectChineseInlineBinaryLabels(opts?.chineseSpell);

  /** @type {unknown[]} */
  const filteredNodes = [];
  for (const node of nodes) {
    if (node && typeof node === "object" && !Array.isArray(node)) {
      const obj = /** @type {Record<string, unknown>} */ (node);
      if (obj.type === "table" || obj.type === "inset") continue;
      const title = String(obj.name ?? obj.ENG_name ?? "").trim();
      if (title && EMBEDDED_META_BLOCK_RE.test(title)) continue;
    }
    filteredNodes.push(node);
  }

  const allRawStrs = flattenEntryStrings(filteredNodes);
  if (!allRawStrs.length) return [];
  const firstClean = normalizeBuffProse(allRawStrs[0] ?? "").replace(/\{@condition\s+([^|}]+)(?:\|[^}]+)?\}/gi, "$1");
  if (PURE_ITEM_ENCHANT_START_RE.test(firstClean)) return [];

  const choiceResists = extractChoiceResistanceEffects(allRawStrs);
  if (choiceResists) return choiceResists;

  const allSentences = allRawStrs.map(unwrapFormattingTags).flatMap(splitSentences);

  // Check inline binary options such as "(Lower Planes) or ... (Upper Planes)"
  /** @type {Map<string, BuffChangeIr[]>} */
  const inlineOptionChanges = new Map();
  /** @type {BuffChangeIr[]} */
  const sharedInlineChanges = [];
  for (const sent of allSentences) {
    const cleanSent = normalizeBuffProse(sent);
    const mBin = EN_INLINE_BINARY_CHOICE_RE.exec(cleanSent);
    if (mBin?.groups) {
      const { prefix, partA, labelA, partB, labelB, suffix } = mBin.groups;
      const sentA = `${prefix}${partA}${suffix}`.trim();
      const sentB = `${prefix}${partB}${suffix}`.trim();
      const listA = inlineOptionChanges.get(labelA.trim()) ?? [];
      listA.push(...extractBuffChangesFromSentence(sentA));
      inlineOptionChanges.set(labelA.trim(), listA);
      const listB = inlineOptionChanges.get(labelB.trim()) ?? [];
      listB.push(...extractBuffChangesFromSentence(sentB));
      inlineOptionChanges.set(labelB.trim(), listB);
      continue;
    }
    sharedInlineChanges.push(...extractBuffChangesFromSentence(sent));
  }

  if (inlineOptionChanges.size >= 2) {
    /** @type {BuffEffectIr[]} */
    const out = [];
    let idx = 0;
    for (const [label, optChanges] of inlineOptionChanges.entries()) {
      const combined = deduplicateChanges([...optChanges, ...sharedInlineChanges]);
      if (combined.length > 0) {
        const labelZh = inlineOptionChanges.size === 2 && zhBinaryLabels ? zhBinaryLabels[idx] : undefined;
        out.push({
          slug: `option-${idx}`,
          label,
          ...(labelZh ? { labelZh } : {}),
          changes: combined,
        });
      }
      idx += 1;
    }
    if (out.length > 0) return out;
  }

  // Check structured multi-option blocks (*Guardian of Nature*, *Synesthesia*, *Alter Self*)
  const joinedAll = allRawStrs.map(normalizeBuffProse).join(" ");
  if (EXCLUSIVE_CHOICE_CUE_RE.test(joinedAll)) {
    const { options, sharedSentences } = partitionStructuredOptions(filteredNodes);
    if (options.length >= 2) {
      const sharedChanges = sharedSentences.flatMap(extractBuffChangesFromSentence);
      /** @type {BuffEffectIr[]} */
      const optionEffects = [];
      for (let i = 0; i < options.length; i += 1) {
        const opt = options[i];
        const optChanges = deduplicateChanges([
          ...sharedChanges,
          ...opt.sentences.flatMap(extractBuffChangesFromSentence),
        ]);
        if (optChanges.length > 0) {
          const labelZh = zhTitleMap.get(opt.title.replace(/[。.:：]+$/, "").trim().toLowerCase());
          optionEffects.push({
            slug: `option-${i}`,
            label: opt.title,
            ...(labelZh ? { labelZh } : {}),
            changes: optChanges,
          });
        }
      }
      if (optionEffects.length > 0) return optionEffects;
    }
    return [];
  }

  const flatChanges = deduplicateChanges(allSentences.flatMap(extractBuffChangesFromSentence));
  if (!flatChanges.length) return [];

  return [{ slug: "buff", label: "", changes: flatChanges }];
}
