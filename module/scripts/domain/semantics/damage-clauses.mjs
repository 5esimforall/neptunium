// @ts-check

import { DAMAGE_TYPES, getDamageTypesFromText } from "../conversion-utils.mjs";
import { VALID_DAMAGE_TYPES, VALID_HEALING_TYPES, ZH_DAMAGE_TYPE_MAP, normalizeDamageTypeToken } from "../dnd5e/dnd5e-rules.mjs";
import { stripTags } from "../text-renderer.mjs";
import { detectSaveDamageMode, groupProseSentences, splitSentences, unwrapFormattingTags } from "./prose-sentences.mjs";

/** @typedef {import('../../../../types/rule-semantics.d.ts').DamageClauseIr} DamageClauseIr */
/** @typedef {import('../../../../types/rule-semantics.d.ts').DamageTermIr} DamageTermIr */
/** @typedef {import('../../../../types/rule-semantics.d.ts').RuleClauseRole} RuleClauseRole */
/** @typedef {import('../../../../types/rule-semantics.d.ts').SymbolicBonusRef} SymbolicBonusRef */

const ABILITY_FULL_PATTERN = "Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma";
const DAMAGE_TYPE_WORDS = DAMAGE_TYPES.join("|");
const ZH_DAMAGE_TYPE_WORDS = Object.keys(ZH_DAMAGE_TYPE_MAP)
  .filter(k => !k.includes("生命"))
  .sort((a, b) => b.length - a.length)
  .join("|");
const PT_DAMAGE_TYPES = /(?:(?:\b\w+(?:, \w+)*(?:,? or \w+)? )?damage)/.source;
const PT_HEALING = /(?:{@variantrule Hit Points\|XPHB}|Hit Points|HP)/.source;

const BONUS_ATOM_PATTERN = /(?:\d,\d|\d)+(?:\.\d+)?|PB|summonSpellLevel|@[a-zA-Z0-9_.]+/.source;
const RE_DICE_TERM_IR = new RegExp(
  `(?<opLeading>[-+*/])?\\s*(?<diceCount>[1-9]\\d*)?d(?<diceFace>[1-9]\\d*)(?<bonus>(?:\\s*[-+]\\s*(?:${BONUS_ATOM_PATTERN})(?!d))*)`,
  "gi",
);
const RE_FULL_SIMPLE_DICE_IR = new RegExp(
  `^(?:\\s*[-+*/]?\\s*(?:[1-9]\\d*)?d[1-9]\\d*(?:\\s*[-+]\\s*(?:${BONUS_ATOM_PATTERN})(?!d))*)+$`,
  "i",
);

const TRAIL_VERSATILE_SWARM_RES = [
  /\btwo hands(?: to make a melee attack)?, plus $/i,
  /\bor fewer, plus $/i,
  /(?:\bBloodied|\{@variantrule Bloodied\|XPHB\}), plus $/i,
];

/**
 * Chinese conditional clause & parenthetical condition patterns absorbed from `512-zh-fix/scripts/plutonium-cn-damage.mjs` (`L38-L54`).
 */
const ZH_RIDER_CONDITION_RE = /如果|若(?!干)|假如|倘若|除非|仅对|仅限|仅在|只在|每(?:回合|轮)一次|重击时|未满|已(?:陷入|处于)|(?:消耗|花费)\s*\d*\s*点?(?:充能|资源|气|专注点)?|充能|当[^，,。；;]*时|在[^，,。；;]*(?:时|期间)|期间/;
const ZH_PAREN_CONDITION_RE = /伤害\s*[（(][^）)]*(?:时|期间|如果|若(?!干)|仅|除非)[^）)]*[）)]/;
const ZH_SENTENCE_END_RE = /[。；;！!？?]/;

const EN_RIDER_CONDITION_RE = /\b(?:if|when|while|unless|only)\b|\bonce per (?:turn|round)\b|\bon a critical hit\b|\bagainst (?:a|an|the)\b/i;
const EN_PAREN_CONDITION_RE = /\bdamage\s*\((?!your choice\b)[^)]*\b(?:if|when|while|unless|only|bloodied|raging|grappled|restrained|prone|poisoned)\b[^)]*\)/i;

/**
 * Determine whether a Chinese rider damage segment `rest` (starting immediately after `伤害，外加` / `加上` / etc.)
 * is governed by a conditional clause and must be split into a manual button (`true`), or is unconditional and
 * merges into the main attack (`false`).
 *
 * Rules (`plutonium-cn-damage.mjs:38-54`):
 * 1. Parenthetical condition right after `伤害` (`伤害（目标处于束缚状态时）`) -> `true`.
 * 2. Condition inside `clauses[0]` appearing after `伤害` -> `true`.
 * 3. Condition in a trailing comma-separated clause: `true` iff it is the final clause of the sentence
 *    (`……火焰伤害，如果目标被束缚。`). When followed by another clause (`……火焰伤害，如果目标为生物，则须豁免以免中毒`),
 *    the condition governs the subsequent clause, so the rider damage itself is unconditional (`false`).
 * 4. `若干` is excluded via `若(?!干)`.
 * @param {string} rest
 * @returns {boolean}
 */
export function isConditionalChineseRider(rest) {
  if (typeof rest !== "string" || !rest) return false;
  const end = rest.search(ZH_SENTENCE_END_RE);
  const sentence = end < 0 ? rest : rest.slice(0, end);
  const clauses = sentence.split(/[，,]/);
  if (ZH_PAREN_CONDITION_RE.test(clauses[0])) return true;

  for (let i = 0; i < clauses.length; i += 1) {
    if (!ZH_RIDER_CONDITION_RE.test(clauses[i])) continue;
    if (i === 0) {
      if (!clauses[0].includes("伤害")) {
        return true;
      }
      const afterDamage = clauses[0].replace(/^.*?伤害/, "");
      // If `clauses[0]` ends with `且如果...` introducing `clauses[1]`, it governs `clauses[1]`
      if (clauses.length > 1 && !ZH_RIDER_CONDITION_RE.test(clauses[0].split("伤害")[0]) && /(?:且|并)\s*(?:如果|若(?!干)|当)/.test(afterDamage)) {
        return false;
      }
      return true;
    }
    if (!clauses.slice(0, i).some(c => c.includes("伤害"))) {
      return true;
    }
    return i === clauses.length - 1;
  }
  return false;
}

/**
 * Extract a concise human-readable condition label from a conditional Chinese rider segment.
 * @param {string} rest
 * @returns {string}
 */
function extractChineseConditionLabel(rest) {
  const end = rest.search(ZH_SENTENCE_END_RE);
  const sentence = end < 0 ? rest : rest.slice(0, end);
  const clauses = sentence.split(/[，,]/);
  const paren = /伤害\s*[（(]([^）)]+)[）)]/.exec(clauses[0]);
  if (paren?.[1]) return stripTags(paren[1]).trim();
  if (clauses.length > 1 && ZH_RIDER_CONDITION_RE.test(clauses[clauses.length - 1])) {
    return stripTags(clauses[clauses.length - 1]).trim();
  }
  const inline = clauses[0].replace(/^.*?伤害\s*/, "").trim();
  return inline ? stripTags(inline).trim() : "";
}

/**
 * Mirror of `isConditionalChineseRider` for English attack rider segments starting right after `, plus ` / ` and `:
 * - Parenthetical condition after `damage` (`damage (while raging)`) -> `true`
 * - Trailing `if / when / while / unless / only / against a ...` at the end of the sentence -> `true`
 * - Condition followed by another comma-clause (`..., and if the target is a creature, it must succeed on a ... save`)
 *   governs the subsequent save, so the rider damage is unconditional (`false`).
 * @param {string} rest
 * @returns {boolean}
 */
export function isConditionalEnglishRider(rest) {
  if (typeof rest !== "string" || !rest) return false;
  const firstSentence = splitSentences(rest)[0] ?? rest;
  const semiIdx = firstSentence.indexOf(";");
  const sentence = (semiIdx < 0 ? firstSentence : firstSentence.slice(0, semiIdx)).replace(/[.!?]+$/, "");
  const clauses = sentence.split(",");
  if (EN_PAREN_CONDITION_RE.test(clauses[0])) return true;

  for (let i = 0; i < clauses.length; i += 1) {
    if (i === 0) {
      if (!/\bdamage\b/i.test(clauses[0])) {
        if (EN_RIDER_CONDITION_RE.test(clauses[0])) return true;
        continue;
      }
      const afterDamage = clauses[0].replace(/^.*?\bdamage\b/i, "");
      if (!EN_RIDER_CONDITION_RE.test(afterDamage)) continue;
      if (clauses.length > 1 && /\band\s+(?:if|when)\b/i.test(afterDamage)) {
        return false;
      }
      return clauses.length === 1
        || clauses.slice(1).every(c => /^\s*or\b/i.test(c) && EN_RIDER_CONDITION_RE.test(c));
    }
    if (!EN_RIDER_CONDITION_RE.test(clauses[i])) continue;
    if (!clauses.slice(0, i).some(c => /\bdamage\b/i.test(c))) {
      return true;
    }
    return i === clauses.length - 1
      || clauses.slice(i + 1).every(c => /^\s*or\b/i.test(c) && EN_RIDER_CONDITION_RE.test(c));
  }
  return false;
}

/**
 * Extract a concise condition note from a conditional English rider segment.
 * @param {string} rest
 * @returns {string}
 */
function extractEnglishConditionLabel(rest) {
  const firstSentence = (splitSentences(rest)[0] ?? rest).replace(/[.!?]+$/, "");
  const paren = /\bdamage\s*\(([^)]+)\)/i.exec(firstSentence);
  if (paren?.[1]) return stripTags(paren[1]).trim();
  const afterDmg = firstSentence.replace(/^.*?\bdamage\b[,\s]*/i, "").trim();
  return afterDmg ? stripTags(afterDmg).trim() : "";
}

/**
 * Detect explicit damage type choice lists in prose (e.g. Chromatic Orb).
 * @param {string} str
 * @returns {string[] | null}
 */
function extractDamageTypeChoices(str) {
  const re = new RegExp(`choose\\s+((?:${DAMAGE_TYPE_WORDS})(?:,\\s*(?:or\\s+)?(?:${DAMAGE_TYPE_WORDS}))+)`, "i");
  const match = re.exec(str);
  if (!match) return null;
  const found = getDamageTypesFromText(match[1]);
  return found.length >= 2 ? found : null;
}

/**
 * Strip `{@tag inner|...}` wrappers into plain 5etools expressions while keeping symbols (`PB`, `summonSpellLevel`).
 * @param {string} rawExpr
 * @returns {string}
 */
function cleanTagExpression(rawExpr) {
  return rawExpr
    .replace(/\{@([^|\s}]+)\s+([^|}]+)(?:\|[^}]+)?\}/g, "$2")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Convert a raw 5etools dice/flat expression into pure Foundry-agnostic `DamageTermIr[]`.
 * @param {string} rawExpr
 * @param {string[]} damageTypes
 * @param {SymbolicBonusRef[]} [symbolicBonuses]
 * @returns {DamageTermIr[]}
 */
export function parseExpressionToTerms(rawExpr, damageTypes, symbolicBonuses = []) {
  if (typeof rawExpr !== "string" || /#\$|\$#/.test(rawExpr)) return [];
  const cleaned = cleanTagExpression(rawExpr);
  const sym = [...symbolicBonuses];
  const types = damageTypes
    .map(t => normalizeDamageTypeToken(t))
    .filter(t => VALID_DAMAGE_TYPES.has(t) || VALID_HEALING_TYPES.has(t));

  if (!cleaned && !sym.length) return [];
  if (!sym.length && !/\d|@|\b(?:PB|summonSpellLevel)\b/i.test(cleaned)) return [];

  if (/^\d+$/.test(cleaned)) {
    return [{
      kind: "flat",
      amount: Number(cleaned),
      symbolicBonuses: sym,
      types,
    }];
  }

  if (!RE_FULL_SIMPLE_DICE_IR.test(cleaned)) {
    return [{
      kind: "formula",
      formula: cleaned,
      symbolicBonuses: sym,
      types,
    }];
  }

  const matches = [...cleaned.matchAll(RE_DICE_TERM_IR)];
  if (!matches.length) {
    return [{
      kind: "formula",
      formula: cleaned,
      symbolicBonuses: sym,
      types,
    }];
  }

  /** @type {DamageTermIr[]} */
  const terms = [];
  for (let i = 0; i < matches.length; i += 1) {
    const groups = matches[i].groups ?? {};
    const diceCount = Number(groups.diceCount || "1");
    const diceFace = Number(groups.diceFace);
    const inlineBonus = (groups.bonus || "").replace(/^\s*\+\s*/, "").trim();
    terms.push({
      kind: "dice",
      diceCount,
      diceFace,
      inlineBonus,
      symbolicBonuses: i === 0 ? [...sym] : [],
      types: [...types],
    });
  }
  return terms;
}

/**
 * Compute activity clause boundary indices inside a sentence.
 * @param {string} str
 * @param {boolean} isSpell
 */
function getSentenceClauseBoundaries(str, isSpell) {
  const strStripped = stripTags(str);

  const ixsAttack = [/^(?:\{@atk |\{@atkr |(?:近战|远程)(?:武器|法术)?攻击)/.exec(str)?.index ?? -1].filter(ix => ix >= 0);

  const ixsSave = [
    /(?<![Ee]scape )(?:\{@dc |DC )\d+/.exec(str)?.index ?? -1,
    /\byour spell save DC\b/i.exec(str)?.index ?? -1,
    /\{@dcYourSpellSave(?:[^}]*)?\}/.exec(str)?.index ?? -1,
    /\{@actSaveFail(?: [^}]+)?\}/.exec(str)?.index ?? -1,
    /\{@actSaveFailBy(?: [^}]+)?\}/.exec(str)?.index ?? -1,
    str.indexOf("{@actSavePass}"),
    str.indexOf("{@actSaveSuccessOrFail}"),
    /Each creature within \d+ feet of that spot must make a (?:\{@dc |DC \d+)/.exec(str)?.index ?? -1,
    ...(isSpell ? [/makes? a [^.!?]+ saving throw/i.exec(str)?.index ?? -1] : []),
  ].filter(ix => ix >= 0);

  const ixsHeal = [
    new RegExp(`\\bregains? (?:(?:up to|a number of) )?(?:[^{.!?]+ )?(?:${PT_HEALING})`, "i").exec(str)?.index ?? -1,
    /\bgains? (?:[^{.!?]+ )?temporary hit points?\b/i.exec(str)?.index ?? -1,
  ].filter(ix => ix >= 0);

  const ixsConditional = [
    new RegExp(`,(?: (?:plus|and) (?:\\d+(?: \\([^)]+\\))?|\\{@damage [^}]+\\}) ${PT_DAMAGE_TYPES})+ (?:if|when|while|unless|only)\\b`, "i").exec(str)?.index ?? -1,
    new RegExp(`(?:^|\\. )If the [^.]*? has advantage on the attack roll, the attack deals an extra (?:\\d+(?: \\([^)]+\\))?|\\{@damage [^}]+\\}) ${PT_DAMAGE_TYPES}`, "i").exec(str)?.index ?? -1,
    new RegExp(`(?:^|\\. )If the target is [^.!?]+ (?:takes an extra|it also takes) (?:\\d+(?: \\([^)]+\\))?|\\{@damage [^}]+\\}) ${PT_DAMAGE_TYPES}`, "i").exec(str)?.index ?? -1,
    /(?:^|\. )(?:If|When|While) (?:the |it |you )[^.!?]+,\s*(?:the target takes|it takes|the attack deals|you deal)\s+(?:an )?extra\s+(?:\d+(?: \([^)]+\))?|\{@damage [^}]+\})/i.exec(str)?.index ?? -1,
  ].filter(ix => ix >= 0);

  const ixsOngoing = [
    new RegExp(`Until the grapple ends, the target takes \\d+(?: \\([^)]+\\))? ${PT_DAMAGE_TYPES}`, "i").exec(strStripped)?.index ?? -1,
  ].filter(ix => ix >= 0);

  const reAltSwarm = new RegExp(`, or \\d+(?: \\([^)]+\\))? ${PT_DAMAGE_TYPES} if the swarm (?:has half of its hit points|is Bloodied)(?:\\b|$)`, "i");
  const ixsAltAttack = [reAltSwarm.exec(strStripped)?.index ?? -1].filter(ix => ix >= 0);

  const ixsIgnored = [
    /If [^.!?]+ takes \d+ damage (?:[^.!?]+ )?from a creature inside it/i.exec(strStripped)?.index ?? -1,
  ].filter(ix => ix >= 0);

  return {
    ixAttackStart: ixsAttack.length ? Math.min(...ixsAttack) : null,
    ixSaveStart: ixsSave.length ? Math.min(...ixsSave) : null,
    ixHealStart: ixsHeal.length ? Math.min(...ixsHeal) : null,
    ixConditionalStart: ixsConditional.length ? Math.min(...ixsConditional) : null,
    ixOngoingStart: ixsOngoing.length ? Math.min(...ixsOngoing) : null,
    ixAltAttackStart: ixsAltAttack.length ? Math.min(...ixsAltAttack) : null,
    ixIgnoredStart: ixsIgnored.length ? Math.min(...ixsIgnored) : null,
  };
}

/**
 * Determine semantic role for a chunk based on sentence markers.
 * @param {ReturnType<typeof getSentenceClauseBoundaries>} ixs
 * @param {number} ixChunkStart
 * @param {"player" | "nonplayer"} mode
 * @param {boolean} [forceConditionalDamage]
 * @returns {RuleClauseRole | "ignored"}
 */
function classifyChunkRole(ixs, ixChunkStart, mode, forceConditionalDamage = false) {
  if (forceConditionalDamage) return "damage";
  if (ixs.ixAltAttackStart != null && ixChunkStart <= ixs.ixAltAttackStart) return "attack";
  if (
    (ixs.ixConditionalStart != null && ixChunkStart > ixs.ixConditionalStart)
    || (ixs.ixOngoingStart != null && ixChunkStart > ixs.ixOngoingStart)
  ) {
    return "damage";
  }
  if (ixs.ixSaveStart != null && ixChunkStart > ixs.ixSaveStart) return "save";
  if (ixs.ixHealStart != null && ixChunkStart > ixs.ixHealStart) return "heal";
  if (ixs.ixAttackStart != null && ixChunkStart > ixs.ixAttackStart) return "attack";
  if (ixs.ixIgnoredStart != null) return "ignored";
  if (mode === "nonplayer") return "damage";
  return null;
}

/**
 * Find non-player English damage chunks inside a sentence, joining unconditional riders onto the main chunk
 * while splitting conditional riders (`isConditionalEnglishRider`) into separate `damage` chunks.
 * @param {string} str
 * @returns {Array<{ chunk: string, ixChunkStart: number, ixChunkEnd: number, forceConditionalDamage?: boolean, conditionLabel?: string }>}
 */
function findNonPlayerDamageChunks(str) {
  const ptNotCondition = /(?<!(?:if it takes(?: at least)?|by dealing) )/.source;
  const ptPrefix = /(?<=\b|\{@h\}| )/.source;
  const ptDice = /\d+ \([^)]+\)/.source;
  const ptDiceOrFlat = /(?:\d+ \([^)]+\)|\d+|\{@damage [^}]+\})/.source;
  const ptPlusYourAbility = `( plus your (?:${ABILITY_FULL_PATTERN}) modifier)?`;

  const reAtoms = new RegExp(
    `${ptNotCondition}${ptPrefix}(?:(?<segDamage>${ptDiceOrFlat}${ptPlusYourAbility} ${PT_DAMAGE_TYPES})|(?:(?<orDamage>${ptDice}),? or (?=${ptDice} (?<orTypes>${PT_DAMAGE_TYPES}))))`,
    "gi",
  );

  /** @type {Array<{ chunk: string, ixChunkStart: number, ixChunkEnd: number, isOrPrefix?: boolean }>} */
  const atoms = [];
  for (const m of str.matchAll(reAtoms)) {
    const g = m.groups ?? {};
    const isOrPrefix = Boolean(g.orDamage);
    const chunk = g.segDamage || `${g.orDamage} ${g.orTypes}`;
    const ixStart = m.index ?? 0;
    const ixEnd = isOrPrefix ? ixStart + (g.orDamage?.length ?? m[0].length) : ixStart + m[0].length;
    atoms.push({
      chunk,
      ixChunkStart: ixStart,
      ixChunkEnd: ixEnd,
      isOrPrefix,
    });
  }

  /** @type {Array<{ chunk: string, ixChunkStart: number, ixChunkEnd: number, forceConditionalDamage?: boolean, conditionLabel?: string }>} */
  const merged = [];
  for (let i = 0; i < atoms.length; i += 1) {
    const cur = atoms[i];
    const prev = merged[merged.length - 1];
    if (prev && !prev.forceConditionalDamage && !atoms[i - 1]?.isOrPrefix) {
      const between = str.slice(prev.ixChunkEnd, cur.ixChunkStart);
      if (/^,?\s*(?:plus |and |\+\s*)$/i.test(between)) {
        const restAtRider = str.slice(cur.ixChunkStart);
        if (isConditionalEnglishRider(restAtRider)) {
          merged.push({
            chunk: cur.chunk,
            ixChunkStart: cur.ixChunkStart,
            ixChunkEnd: cur.ixChunkEnd,
            forceConditionalDamage: true,
            conditionLabel: extractEnglishConditionLabel(restAtRider),
          });
          continue;
        }
        prev.chunk = `${prev.chunk} plus ${cur.chunk}`;
        prev.ixChunkEnd = cur.ixChunkEnd;
        continue;
      }

      const prePrev = str.slice(0, prev.ixChunkStart);
      const preCur = str.slice(0, cur.ixChunkStart);
      if (/\bplus $/.test(prePrev) && /\bdamage and $/.test(preCur)) {
        prev.ixChunkEnd = cur.ixChunkEnd;
        prev.chunk = str.slice(prev.ixChunkStart, cur.ixChunkEnd);
        continue;
      }
    }
    merged.push({
      chunk: cur.chunk,
      ixChunkStart: cur.ixChunkStart,
      ixChunkEnd: cur.ixChunkEnd,
    });
  }

  const reAltSwarm = new RegExp(`, or \\d+(?: \\([^)]+\\))? ${PT_DAMAGE_TYPES} if the swarm (?:has half of its hit points|is Bloodied)(?:\\b|$)`, "i");
  const isMergeTrailing = /\bversatile\b|\btwo hands\b/i.test(str) || reAltSwarm.test(str);
  if (isMergeTrailing && merged.length > 2) {
    const [base, alt, rider, ...rest] = merged;
    const betweenBaseAlt = str.slice(base.ixChunkEnd, alt.ixChunkStart);
    if (/^,?\s+or\s+$/i.test(betweenBaseAlt) && !rider.forceConditionalDamage) {
      const slicePreRider = str.slice(0, rider.ixChunkStart);
      if (TRAIL_VERSATILE_SWARM_RES.some(re => re.test(slicePreRider))) {
        base.chunk = `${base.chunk} plus ${rider.chunk}`;
        base.ixChunkEnd = rider.ixChunkEnd;
        alt.chunk = `${alt.chunk} plus ${rider.chunk}`;
        alt.ixChunkEnd = rider.ixChunkEnd;
        return [base, alt, ...rest];
      }
    }
  }

  return merged;
}

/**
 * Parse Chinese damage clauses from a sentence using `isConditionalChineseRider` (`plutonium-cn-damage.mjs:38-54`).
 * Supports tagged and bare dice expressions, explicit spellcasting ability additions, and untyped `{@damage ...}` clauses.
 * Unconditional riders (`外加 / 附加 / 加上 / 加 / 和 / 以及 / 增加`) merge into the primary attack;
 * conditional riders split into standalone `damage` clauses (`role: "damage"`) for manual triggering.
 * @param {string} sentence
 * @param {import('../../../../types/rule-semantics.d.ts').SaveDamageMode} onSave
 * @param {{
 *   mode?: "player" | "nonplayer",
 *   isSpell?: boolean,
 *   entityDamageTypes?: string[] | null,
 * }} [opts]
 * @returns {DamageClauseIr[]}
 */
function extractChineseDamageClausesFromSentence(sentence, onSave, opts = {}) {
  const hasZhTypedDamage = /(?:强酸|酸蚀|酸|钝击|寒冷|冷冻|冰冷|火焰|火|力场|闪电|暗蚀|黯蚀|死灵|穿刺|毒素|毒药|毒|心灵|精神|光耀|光辉|挥砍|雷鸣)伤害/.test(sentence);
  const hasUntypedDamageTag = /\{@damage\s+[^}]+\}\s*点?伤害/.test(sentence);
  if (!hasZhTypedDamage && !hasUntypedDamageTag) {
    return [];
  }

  const ZH_DMG_MOD = "(?:\\s*点)?(?:的)?(?:(?:非魔法|魔法|额外的?|来自[^，,。；]{1,8}的)\\s*){0,2}";
  const ZH_MOD_SUFFIX = "\\s*(?:\\+|加上|外加|加)\\s*你的?(?:施法|灵能)?(?:属性|能力)?调整值的?";
  const reZhAtom = new RegExp(
    `(?:(?<avg1>\\d+)\\s*点?\\s*[（(]\\s*\\{@(?:damage|dice)\\s+(?<expr1>[^|}]+)(?:\\|[^}]+)?\\}\\s*[）)]${ZH_DMG_MOD}(?<type1>${ZH_DAMAGE_TYPE_WORDS})伤害)`
    + `|(?:[（(]?\\s*\\{@(?:damage|dice)\\s+(?<expr2>[^|}]+)(?:\\|[^}]+)?\\}\\s*[）)]?(?<mod2>${ZH_MOD_SUFFIX})?${ZH_DMG_MOD}(?<type2>${ZH_DAMAGE_TYPE_WORDS})伤害)`
    + `|(?:(?<avg3>\\d+)\\s*点?\\s*[（(]\\s*(?<expr3>[1-9]\\d*[dD][1-9]\\d*(?:\\s*[+-]\\s*(?:[1-9]\\d*[dD][1-9]\\d*|\\d+))*)\\s*[）)]${ZH_DMG_MOD}(?<type3>${ZH_DAMAGE_TYPE_WORDS})伤害)`
    + `|(?:(?<![a-zA-Z0-9_{@dD+\\-])(?<expr4>[1-9]\\d*[dD][1-9]\\d*(?:\\s*[+-]\\s*(?:[1-9]\\d*[dD][1-9]\\d*|\\d+))*)(?<mod4>${ZH_MOD_SUFFIX})?${ZH_DMG_MOD}(?<type4>${ZH_DAMAGE_TYPE_WORDS})伤害)`
    + `|(?:(?<![dD+\\-\\d])(?<flat>\\d+)\\s*点(?:额外)?(?<type5>${ZH_DAMAGE_TYPE_WORDS})伤害)`
    + `|(?:\\{@damage\\s+(?<expr6>[^|}]+)(?:\\|[^}]+)?\\}\\s*点?(?:额外)?伤害)`,
    "gi",
  );

  /** @type {Array<{ start: number, end: number, terms: DamageTermIr[], isFlat: boolean }>} */
  const atoms = [];
  for (const m of sentence.matchAll(reZhAtom)) {
    const start = m.index ?? 0;
    const end = start + m[0].length;
    const clauseBefore = sentence.slice(0, start).split(/[，,。；;]/).pop() ?? "";
    const sentBefore = sentence.slice(0, start);
    const afterMatch = sentence.slice(end);
    if (
      /(?:如果|若(?!干))\s*(?:它|其|该生物)?[^，,]{0,12}(?:受到(?:至少)?|承受(?:至少)?)\s*$/.test(clauseBefore)
      || /通过造成\s*$/.test(clauseBefore)
      || /每?当[^，,。；]{0,12}(?:受到|承受|即将受到|将要受到)\s*$/.test(clauseBefore)
      || /(?:减少|抵消|减免|免疫)\s*$/.test(clauseBefore)
      || (/(?:每?当|如果|若(?!干)|一旦|只要)/.test(clauseBefore) && /^\s*(?:的)?时(?:候)?(?:可用)?(?:\s*[，,。；]|$)/.test(afterMatch))
      || (opts.mode === "player"
        && opts.isSpell
        && /(?:若(?!干)|如果|一旦|否则|但|则|每当|失败时|被消灭|未被使用)[^。；]{0,48}你(?:自己)?(?:会|将|必须|也会|立刻)?(?:受到|承受)\s*$/.test(sentBefore))
    ) {
      continue;
    }

    const g = m.groups ?? {};
    const rawZhType = g.type1 || g.type2 || g.type3 || g.type4 || g.type5 || "";
    const mappedType = normalizeDamageTypeToken(rawZhType);
    const types = mappedType && VALID_DAMAGE_TYPES.has(mappedType)
      ? [mappedType]
      : (g.expr6 && opts.entityDamageTypes?.length ? [...opts.entityDamageTypes] : []);
    const symbolicBonuses = /** @type {SymbolicBonusRef[]} */ (g.mod2 || g.mod4 ? ["spell-mod"] : []);

    if (g.flat != null) {
      atoms.push({
        start,
        end,
        isFlat: true,
        terms: [{ kind: "flat", amount: Number(g.flat), symbolicBonuses, types }],
      });
    } else {
      const expr = g.expr1 || g.expr2 || g.expr3 || g.expr4 || g.expr6 || "";
      const parsedTerms = parseExpressionToTerms(expr, types, symbolicBonuses);
      if (parsedTerms.length > 0) {
        atoms.push({
          start,
          end,
          isFlat: false,
          terms: parsedTerms,
        });
      }
    }
  }

  if (atoms.length === 0) return [];

  const mode = opts.mode ?? "nonplayer";
  const ixAttack = /^(?:\{@atk |\{@atkr |(?:近战|远程)(?:武器|法术)?攻击)|(?:进行|发动|作出|做出)(?:一次|至多[^。；，,]{0,8}次)?\s*(?:近战或远程|近战|远程)法术攻击|\{@h\}|(?:命中|击中)(?:时|后)?[：:，,]/.exec(sentence)?.index ?? null;
  const ixSave = /(?:\{@dc |DC\s*\d+|\{@actSave\s|豁免|失败(?:时|则|者))/.exec(sentence)?.index ?? null;
  const isCritText = /重击/.test(sentence);

  /**
   * @type {Array<{
   *   role: RuleClauseRole,
   *   terms: DamageTermIr[],
   *   isFlatDamage: boolean,
   *   end: number,
   *   conditionLabel?: string,
   *   isVersatileAlt?: boolean,
   * }>}
   */
  const groups = [];

  for (let i = 0; i < atoms.length; i += 1) {
    const atom = atoms[i];
    const prev = groups[groups.length - 1];

    if (prev) {
      const between = sentence.slice(prev.end, atom.start);
      // Versatile / Swarm alternative attack damage
      if (/^\s*[，,]?\s*(?:或(?:在)?双手(?:使用|持用)[^0-9｛{]*|若集群生命值[^0-9｛{]*)\s*$/.test(between)) {
        groups.push({
          role: "attack",
          terms: [...atom.terms],
          isFlatDamage: atom.isFlat,
          end: atom.end,
          isVersatileAlt: true,
        });
        continue;
      }

      // Connector (`外加 / 附加 / 加上 / 加 / 和 / 以及 / 增加`)
      if (/^\s*[，,]?\s*(?:外加|附加|加上|加|和|以及|增加)\s*$/.test(between) && prev.role !== "damage") {
        const restAtRider = sentence.slice(atom.start);
        if (isConditionalChineseRider(restAtRider)) {
          groups.push({
            role: "damage",
            terms: [...atom.terms],
            isFlatDamage: atom.isFlat,
            end: atom.end,
            conditionLabel: extractChineseConditionLabel(restAtRider),
          });
          continue;
        }

        // Unconditional rider: if preceding was a versatile `[base, alt]` pair, attach to both!
        if (prev.isVersatileAlt && groups.length >= 2 && groups[groups.length - 2].role === "attack") {
          groups[groups.length - 2].terms.push(...structuredClone(atom.terms));
          groups[groups.length - 2].isFlatDamage = false;
        }
        prev.terms.push(...atom.terms);
        prev.isFlatDamage = prev.isFlatDamage && atom.isFlat;
        prev.end = atom.end;
        continue;
      }
    }

    /** @type {RuleClauseRole} */
    let role = mode === "nonplayer" ? "damage" : null;
    const beforeText = sentence.slice(0, atom.start);
    if (ixSave !== null && (atom.start > ixSave || (ixAttack === null && /豁免/.test(sentence)))) {
      role = "save";
    } else if (/(?:^|[。；;])\s*(?:如果|若(?!干)|假如|倘若|当[^，,。；;]*时|直到擒抱结束|每(?:个)?回合(?:开始|结束)时)/.test(beforeText)) {
      role = "damage";
    } else if (ixAttack !== null) {
      role = "attack";
    }

    groups.push({
      role,
      terms: [...atom.terms],
      isFlatDamage: atom.isFlat,
      end: atom.end,
    });
  }

  return groups.map(grp => ({
    role: grp.role,
    onSave: grp.role === "save" || grp.role === null ? onSave : "none",
    allowCritical: isCritText || grp.role === "attack",
    isFlatDamage: grp.isFlatDamage,
    ...(grp.conditionLabel ? { conditionLabel: grp.conditionLabel } : {}),
    terms: grp.terms,
  }));
}

/**
 * Find player/spell damage and healing chunks inside a sentence.
 * @param {string} str
 * @returns {Array<{ chunk: string, ixChunkStart: number, ixChunkEnd: number, isFallbackUntyped?: boolean }>}
 */
function findPlayerDamageChunks(str) {
  const ptDiceTag = /(?:damage|dice)/.source;
  const ptDice = new RegExp(`\\{@${ptDiceTag} [^}]+\\}`).source;
  const ptHealingType = `(?:temporary )?(?:${PT_HEALING})`;
  const ptDamageHealingTypes = `(?:${PT_DAMAGE_TYPES}|${ptHealingType})`;
  const ptPlusYourMod = `(?:(?:\\s*\\+\\s*| plus )(?:your (?:spellcasting ability|${ABILITY_FULL_PATTERN}) mod(?:ifier)?|[^ .!?]+ level|the spell's level))?`;

  const ptLeading = `${ptDamageHealingTypes}(?: to (?:the |a |each )?(?:target|creature))? equal to ${ptDice}${ptPlusYourMod}`;
  const ptTrailing = `${ptDice}${ptPlusYourMod} ${ptDamageHealingTypes}(?:,? (?:plus |and |\\+\\s*)${ptDice}${ptPlusYourMod} ${ptDamageHealingTypes})*`;

  const reChunks = new RegExp(`(?<chunkLeading>${ptLeading})|(?<chunkTrailing>${ptTrailing})`, "gi");
  /** @type {Array<{ chunk: string, ixChunkStart: number, ixChunkEnd: number, isFallbackUntyped?: boolean }>} */
  const chunks = [];
  /** @type {Array<{ start: number, end: number }>} */
  const coveredRanges = [];

  for (const m of str.matchAll(reChunks)) {
    const start = m.index ?? 0;
    const end = start + m[0].length;
    chunks.push({
      chunk: m[0],
      ixChunkStart: start,
      ixChunkEnd: end,
    });
    coveredRanges.push({ start, end });
  }

  const reBareDamage = /\{@damage\s+[^}]+\}/gi;
  for (const m of str.matchAll(reBareDamage)) {
    const start = m.index ?? 0;
    const end = start + m[0].length;
    const isCovered = coveredRanges.some(r => start >= r.start && end <= r.end);
    if (!isCovered) {
      chunks.push({
        chunk: m[0],
        ixChunkStart: start,
        ixChunkEnd: end,
        isFallbackUntyped: true,
      });
      coveredRanges.push({ start, end });
    }
  }

  const reVerbFlatDamage = new RegExp(
    `(?<!\\bif\\b[^.!?]{0,24})\\b(?:takes?|deals?|suffers?)\\s+(?:an\\s+extra\\s+)?(?<flatChunk>\\d+\\s+(?:${DAMAGE_TYPE_WORDS})\\s+damage)\\b`,
    "gi",
  );
  for (const m of str.matchAll(reVerbFlatDamage)) {
    const flatChunk = m.groups?.flatChunk;
    if (!flatChunk) continue;
    const start = (m.index ?? 0) + m[0].indexOf(flatChunk);
    const end = start + flatChunk.length;
    const isCovered = coveredRanges.some(r => start < r.end && end > r.start);
    if (!isCovered) {
      chunks.push({
        chunk: flatChunk,
        ixChunkStart: start,
        ixChunkEnd: end,
      });
      coveredRanges.push({ start, end });
    }
  }

  chunks.sort((a, b) => a.ixChunkStart - b.ixChunkStart);
  return chunks;
}

/**
 * Parse individual damage/heal terms inside a chunk into `DamageTermIr[]`.
 * @param {string} chunk
 * @param {{
 *   damageTypesChoice?: string[] | null,
 *   entityDamageTypes?: string[] | null,
 * }} opts
 * @returns {{ terms: DamageTermIr[], isFlatDamage: boolean }}
 */
function parseChunkTerms(chunk, opts) {
  /** @param {string} suffix */
  const makePtDmg = suffix =>
    `(?:(?<dmgFlat${suffix}>\\d+)|\\(?\\{@(?:dice|damage) (?<diceText1${suffix}>[^|}]+)(?:\\|[^}]+)?\\}(?:(?:\\s*\\+\\s*| plus )(?:your (?<plusYourModifier${suffix}>spellcasting ability|${ABILITY_FULL_PATTERN}) mod(?:ifier)?|(?<plusTheSpellsLevel${suffix}>the spell's level)|your (?<plusYourClassLevel${suffix}>[^ .!?]+ level)))?(?: (?:plus|and) \\{@(?:dice|damage) (?<diceText2${suffix}>[^|}]+)(?:\\|[^}]+)?\\})?\\)?)`;

  const ptHealType = `(?:temporary )?${PT_HEALING}`;
  const ptTypeLeading = `(?:(?<typesTextLeading>${PT_DAMAGE_TYPES})|(?<healTextLeading>${ptHealType}))(?: to (?:the |a |each )?(?:target|creature))? equal to `;
  const ptDamageLeading = makePtDmg("Leading");
  const ptTypeTrailing = ` (?:(?<typesTextTrailing>${PT_DAMAGE_TYPES})|(?<healTextTrailing>${ptHealType}))`;
  const ptDamageTrailing = makePtDmg("Trailing");

  const reExpr = new RegExp(`(?<leading>${ptTypeLeading}${ptDamageLeading})|(?<trailing>${ptDamageTrailing}${ptTypeTrailing})`, "gi");
  const matches = [...chunk.matchAll(reExpr)];

  /** @type {DamageTermIr[]} */
  const terms = [];
  let isFlatDamage = false;

  for (const m of matches) {
    const g = m.groups ?? {};
    const isLeading = Boolean(g.leading);
    const typesText = isLeading ? g.typesTextLeading : g.typesTextTrailing;
    const healText = isLeading ? g.healTextLeading : g.healTextTrailing;
    const dmgFlat = isLeading ? g.dmgFlatLeading : g.dmgFlatTrailing;
    const diceText1 = isLeading ? g.diceText1Leading : g.diceText1Trailing;
    const plusMod = isLeading ? g.plusYourModifierLeading : g.plusYourModifierTrailing;
    const plusSpellLvl = isLeading ? g.plusTheSpellsLevelLeading : g.plusTheSpellsLevelTrailing;
    const plusClassLvl = isLeading ? g.plusYourClassLevelLeading : g.plusYourClassLevelTrailing;
    const diceText2 = isLeading ? g.diceText2Leading : g.diceText2Trailing;

    /** @type {string[]} */
    let damageTypes = [];
    if (healText) {
      damageTypes = /temporary/i.test(healText) ? ["temphp"] : ["healing"];
    } else if (opts.damageTypesChoice?.length) {
      damageTypes = [...opts.damageTypesChoice];
    } else {
      damageTypes = getDamageTypesFromText(typesText);
      if (!damageTypes.length && opts.entityDamageTypes?.length) {
        damageTypes = [...opts.entityDamageTypes];
      }
    }

    /** @type {SymbolicBonusRef[]} */
    const symbolicBonuses = [];
    if (plusMod) symbolicBonuses.push("spell-mod");
    if (plusSpellLvl) symbolicBonuses.push("spell-level");
    if (plusClassLvl) symbolicBonuses.push("class-level");

    if (dmgFlat != null) {
      isFlatDamage = true;
      terms.push({
        kind: "flat",
        amount: Number(dmgFlat),
        symbolicBonuses,
        types: damageTypes,
      });
      continue;
    }

    if (diceText1) {
      terms.push(...parseExpressionToTerms(diceText1, damageTypes, symbolicBonuses));
    }
    if (diceText2) {
      terms.push(...parseExpressionToTerms(diceText2, damageTypes, []));
    }
  }

  if (!terms.length && /^\{@damage\s+([^|}]+)/i.test(chunk.trim())) {
    const bareMatch = /^\{@damage\s+([^|}]+)/i.exec(chunk.trim());
    if (bareMatch) {
      const types = opts.damageTypesChoice?.length
        ? [...opts.damageTypesChoice]
        : (opts.entityDamageTypes?.length ? [...opts.entityDamageTypes] : []);
      terms.push(...parseExpressionToTerms(bareMatch[1], types, []));
    }
  }

  return { terms, isFlatDamage };
}

/**
 * Fallback verb-gated dice healing and flat Aid/Heal extraction when normal damage chunking yielded nothing.
 * Returns all matching healing / temp-HP clauses in the sentence (e.g. dual heal + temp-HP sentences).
 * @param {string} sentence
 * @returns {DamageClauseIr[]}
 */
function extractFallbackHealClauses(sentence) {
  const reDiceHeal = /\b(?:regains?|regaining|restores?|restoring|gains?|gaining)\s+(?:a number of hit points equal to |(?:\d+\s*\())?\{@(?:dice|damage)\s+(?<expr>[^|}]+)(?:\|[^}]+)?\}\)?(?<plusMod>\s*(?:\+|plus)\s*your\s+(?:spellcasting ability|Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma)\s+mod(?:ifier)?)?\s*(?<tempTag>temporary\s+)?(?:hit points?|hp|\{@variantrule Hit Points\|XPHB\})?/i;
  const mDiceHeal = reDiceHeal.exec(sentence);
  if (mDiceHeal?.groups?.expr) {
    const healType = mDiceHeal.groups.tempTag ? "temphp" : "healing";
    const expr = mDiceHeal.groups.expr.trim();
    const symbolicBonuses = /** @type {SymbolicBonusRef[]} */ (mDiceHeal.groups.plusMod ? ["spell-mod"] : []);
    const mSingle = /^(\d+)\s*[dD]\s*(\d+)(?:\s*([+-])\s*([^dD()*/@]+))?$/.exec(expr);
    /** @type {DamageTermIr} */
    let term;
    if (/^\d+$/.test(expr)) {
      term = { kind: "flat", amount: Number(expr), symbolicBonuses, types: [healType] };
    } else if (mSingle && !/[()*/@]/.test(expr)) {
      const inlineBonus = mSingle[3] && mSingle[4]
        ? (mSingle[3] === "-" ? `-${mSingle[4].trim()}` : mSingle[4].trim())
        : "";
      term = {
        kind: "dice",
        diceCount: Number(mSingle[1]),
        diceFace: Number(mSingle[2]),
        inlineBonus,
        symbolicBonuses,
        types: [healType],
      };
    } else {
      term = { kind: "formula", formula: expr, symbolicBonuses, types: [healType] };
    }
    return [{
      role: "heal",
      onSave: "none",
      allowCritical: false,
      isFlatDamage: false,
      terms: [term],
    }];
  }

  const zhHealText = sentence.replace(
    /\{@variantrule\s+([^|}]+)(?:\|[^|}]*)?(?:\|([^}]+))?\}/gi,
    (_, base, disp) => (disp || base).trim(),
  );
  const reZhHeal = /(?<!(?:无法|不能|不再)\s*)(?:恢复|回复|治疗|获得)\s*(?:(?:数量|数值|总量)?等(?:同)?于\s*)?(?:\d+\s*点?\s*[（(]\s*)?(?:\{@(?:dice|damage)\s+(?<expr>[^|}]+)(?:\|[^}]+)?\}|(?<bareExpr>[1-9]\d*[dD][1-9]\d*(?:\s*[+-]\s*\d+)?))\s*[）)]?(?<plusMod>\s*(?:\+|加上|外加|加)\s*你的?(?:施法|灵能)?(?:属性|能力)?调整值的?)?\s*(?:点|的)?(?<tempTag>临时)?(?:生命值|HP)/g;
  /** @type {DamageClauseIr[]} */
  const zhOut = [];
  for (const mZhHeal of zhHealText.matchAll(reZhHeal)) {
    const exprRaw = (mZhHeal.groups?.expr || mZhHeal.groups?.bareExpr || "").trim();
    if (!exprRaw) continue;
    const healType = mZhHeal.groups?.tempTag ? "temphp" : "healing";
    const sym = /** @type {SymbolicBonusRef[]} */ (mZhHeal.groups?.plusMod ? ["spell-mod"] : []);
    const terms = parseExpressionToTerms(exprRaw, [healType], sym);
    if (terms.length > 0) {
      zhOut.push({
        role: "heal",
        onSave: "none",
        allowCritical: false,
        isFlatDamage: false,
        terms,
      });
    }
  }
  if (zhOut.length > 0) {
    return zhOut;
  }

  const sentenceStripped = stripTags(sentence);
  const flatAid = /\bcurrent (?:hit points?|hp) increase by (?<amount>\d+)\b/i.exec(sentenceStripped);
  if (flatAid?.groups?.amount) {
    return [{
      role: "heal",
      onSave: "none",
      allowCritical: false,
      isFlatDamage: true,
      terms: [{ kind: "flat", amount: Number(flatAid.groups.amount), symbolicBonuses: [], types: ["healing"] }],
    }];
  }

  const flatHeal = /\b(?:regains?|regaining|restores?|restoring)\s+(?:up to\s+)?(?<amount>\d+)\s+(?:hit points?|hp)\b/i.exec(sentenceStripped);
  if (flatHeal?.groups?.amount) {
    return [{
      role: "heal",
      onSave: "none",
      allowCritical: false,
      isFlatDamage: true,
      terms: [{ kind: "flat", amount: Number(flatHeal.groups.amount), symbolicBonuses: [], types: ["healing"] }],
    }];
  }

  const flatRevive = /\breturns? to life with\s+(?<amount>\d+)\s+(?:hit points?|hp)\b/i.exec(sentenceStripped);
  if (flatRevive?.groups?.amount) {
    return [{
      role: "heal",
      onSave: "none",
      allowCritical: false,
      isFlatDamage: true,
      terms: [{ kind: "flat", amount: Number(flatRevive.groups.amount), symbolicBonuses: [], types: ["healing"] }],
    }];
  }

  const flatTempHp = /(?<!\b(?:has|have|with|lose|loses|takes?)\s+)\bgains?\s+(?<amount>\d+)\s+temporary\s+(?:hit points?|hp)\b/i.exec(sentenceStripped);
  if (flatTempHp?.groups?.amount) {
    return [{
      role: "heal",
      onSave: "none",
      allowCritical: false,
      isFlatDamage: true,
      terms: [{ kind: "flat", amount: Number(flatTempHp.groups.amount), symbolicBonuses: [], types: ["temphp"] }],
    }];
  }

  const flatZhHeal = /(?<!(?:无法|不能|不再)\s*)(?:(?:恢复|回复|治疗|获得)(?:至多|最多|用于施放法术的)?\s*(?<amount>\d+)\s*点?(?<tempTag>临时)?(?:生命值|HP)(?!上限)|以\s*(?<reviveAmount>\d+)\s*点生命值(?:复生|复活))/.exec(sentenceStripped);
  if (flatZhHeal?.groups && (flatZhHeal.groups.amount || flatZhHeal.groups.reviveAmount)) {
    const healType = flatZhHeal.groups.tempTag ? "temphp" : "healing";
    return [{
      role: "heal",
      onSave: "none",
      allowCritical: false,
      isFlatDamage: true,
      terms: [{
        kind: "flat",
        amount: Number(flatZhHeal.groups.amount || flatZhHeal.groups.reviveAmount),
        symbolicBonuses: [],
        types: [healType],
      }],
    }];
  }

  return [];
}

/**
 * Return `true` when an English player-spell damage chunk is gated caster self-damage
 * (e.g. *Wish* casting stress or *Kinetic Jaunt* shunt damage) rather than offensive damage.
 * Unconditional opener `"You take 4d8 necrotic damage"` (*Life Transference*) returns `false`.
 * @param {string} sentence
 * @param {number} ixChunkStart
 * @returns {boolean}
 */
function isConditionalEnglishSelfDamage(sentence, ixChunkStart) {
  const beforeChunk = sentence.slice(0, ixChunkStart);
  return /(?:each\s+time\s+you\s+cast|until\s+you\s+finish|\bif\b|\bwhen(?:ever)?\b|\bshunted\b|\botherwise\b|\bfail(?:s|ed)?\b)[^.!?]{0,150}\byou\s+(?:take|suffer)\s+(?:an\s+extra\s+)?$/i.test(beforeChunk);
}

/**
 * Extract pure Foundry-agnostic `DamageClauseIr[]` from English or Chinese 5etools prose strings.
 * @param {{
 *   strs: string[],
 *   mode: "player" | "nonplayer",
 *   isSpell?: boolean,
 *   entityDamageTypes?: string[] | null,
 * }} params
 * @returns {DamageClauseIr[]}
 */
export function extractDamageClauses({
  strs,
  mode,
  isSpell = false,
  entityDamageTypes = null,
}) {
  /** @type {DamageClauseIr[]} */
  const clauses = [];
  const overallOnSave = detectSaveDamageMode(strs.join(" "));

  for (const rawEntry of strs) {
    if (typeof rawEntry !== "string" || !rawEntry.trim()) continue;
    const strEntry = unwrapFormattingTags(rawEntry);
    const paraOnSave = detectSaveDamageMode(strEntry);
    const onSave = paraOnSave !== "none" ? paraOnSave : overallOnSave;
    const damageTypesChoice = extractDamageTypeChoices(strEntry);
    const sentences = groupProseSentences(strEntry);

    for (const sentence of sentences) {
      const zhClauses = extractChineseDamageClausesFromSentence(sentence, onSave, {
        mode,
        isSpell,
        entityDamageTypes,
      });
      if (zhClauses.length > 0) {
        clauses.push(...zhClauses);
        if (!zhClauses.some(c => c.role === "heal") && /(?:生命值|HP)/.test(sentence)) {
          clauses.push(...extractFallbackHealClauses(sentence));
        }
        continue;
      }

      let foundZhHeal = false;
      if (/[\u4e00-\u9fff]/.test(sentence) && /(?:生命值|HP)/.test(sentence)) {
        const zhHeals = extractFallbackHealClauses(sentence);
        if (zhHeals.length > 0) {
          clauses.push(...zhHeals);
          foundZhHeal = true;
          if (!/伤害/.test(sentence)) continue;
        }
      }

      const boundaries = getSentenceClauseBoundaries(sentence, isSpell);
      const isAllowCriticalText = /\bcritical hit\b/i.test(sentence);
      const chunkInfos = mode === "nonplayer"
        ? findNonPlayerDamageChunks(sentence)
        : findPlayerDamageChunks(sentence);

      let foundInSentence = false;
      let foundHealInSentence = false;

      for (const chunkInfo of chunkInfos) {
        if (mode === "player" && isSpell && isConditionalEnglishSelfDamage(sentence, chunkInfo.ixChunkStart)) {
          continue;
        }
        const forceCond = "forceConditionalDamage" in chunkInfo && Boolean(chunkInfo.forceConditionalDamage);
        const condLabel = "conditionLabel" in chunkInfo && typeof chunkInfo.conditionLabel === "string"
          ? chunkInfo.conditionLabel
          : undefined;
        const rawRole = classifyChunkRole(boundaries, chunkInfo.ixChunkStart, mode, forceCond);
        if (rawRole === "ignored") continue;

        /** @type {RuleClauseRole} */
        let resolvedRole = rawRole;
        const { terms, isFlatDamage } = parseChunkTerms(chunkInfo.chunk, {
          damageTypesChoice,
          entityDamageTypes,
        });
        if (!terms.length) continue;

        const isHealClause = terms.some(t => t.types.includes("healing") || t.types.includes("temphp"));
        if (isHealClause) {
          resolvedRole = "heal";
          foundHealInSentence = true;
        } else if (resolvedRole === null && mode === "player") {
          if (/\b(?:on (?:a )?hit)\b/i.test(sentence)) resolvedRole = "attack";
          else if (/\b(?:saving throw|save)\b/i.test(sentence)) resolvedRole = "save";
        }

        if (/\bof the same type\b/i.test(sentence)) {
          const prevNonEmptyTypes = [...clauses]
            .reverse()
            .flatMap(c => c.terms)
            .find(t => t.types.length > 0 && !t.types.includes("healing") && !t.types.includes("temphp"))
            ?.types;
          if (prevNonEmptyTypes?.length) {
            for (const term of terms) {
              if (!term.types.length) term.types = [...prevNonEmptyTypes];
            }
          }
        }

        foundInSentence = true;
        clauses.push({
          role: resolvedRole,
          onSave: resolvedRole === "save" || resolvedRole === null ? onSave : "none",
          allowCritical: isAllowCriticalText || resolvedRole === "attack",
          isFlatDamage,
          ...(condLabel ? { conditionLabel: condLabel } : {}),
          terms,
        });
      }

      if (!foundHealInSentence && !foundZhHeal && (!foundInSentence || /(?:hit points?|hp|生命值)/i.test(sentence))) {
        clauses.push(...extractFallbackHealClauses(sentence));
      }
    }
  }

  return clauses;
}
