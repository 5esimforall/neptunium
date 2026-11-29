// @ts-check

import { DAMAGE_TYPES, getDamageTypesFromText } from "../conversion-utils.mjs";
import { stripTags } from "../text-renderer.mjs";
import { detectSaveDamageMode, groupProseSentences } from "./prose-sentences.mjs";

/** @typedef {import('../../../../types/rule-semantics.d.ts').DamageClauseIr} DamageClauseIr */
/** @typedef {import('../../../../types/rule-semantics.d.ts').DamageTermIr} DamageTermIr */
/** @typedef {import('../../../../types/rule-semantics.d.ts').RuleClauseRole} RuleClauseRole */
/** @typedef {import('../../../../types/rule-semantics.d.ts').SymbolicBonusRef} SymbolicBonusRef */

const ABILITY_FULL_PATTERN = "Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma";
const DAMAGE_TYPE_WORDS = DAMAGE_TYPES.join("|");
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
  const cleaned = cleanTagExpression(rawExpr);
  const sym = [...symbolicBonuses];
  const types = [...damageTypes];

  if (!cleaned && !sym.length) return [];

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

  const ixsAttack = [/^(?:\{@atk |\{@atkr )/.exec(str)?.index ?? -1].filter(ix => ix >= 0);

  const ixsSave = [
    /(?<![Ee]scape )(?:\{@dc |DC )\d+/.exec(str)?.index ?? -1,
    /\byour spell save DC\b/i.exec(str)?.index ?? -1,
    /\{@dcYourSpellSave\}/.exec(str)?.index ?? -1,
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
    new RegExp(`,(?: (?:plus|and) \\d+(?: \\([^)]+\\))? ${PT_DAMAGE_TYPES})+ if\\b`, "i").exec(str)?.index ?? -1,
    new RegExp(`(?:^|\\. )If the [^.]*? has advantage on the attack roll, the attack deals an extra \\d+(?: \\([^)]+\\))? ${PT_DAMAGE_TYPES}`, "i").exec(str)?.index ?? -1,
    new RegExp(`(?:^|\\. )If the target is [^.!?]+ (?:takes an extra|it also takes) \\d+(?: \\([^)]+\\))? ${PT_DAMAGE_TYPES}`, "i").exec(str)?.index ?? -1,
    /(?:^|\. )If (?:the |it )[^.!?]+,\s*(?:the target takes|it takes|the attack deals)\s+an extra\s+(?:\d+(?: \([^)]+\))?|\{@damage [^}]+\})/i.exec(str)?.index ?? -1,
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
 * @returns {RuleClauseRole | "ignored"}
 */
function classifyChunkRole(ixs, ixChunkStart, mode) {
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
 * Find non-player damage chunks inside a sentence.
 * @param {string} str
 * @returns {Array<{ chunk: string, ixChunkStart: number, ixChunkEnd: number }>}
 */
function findNonPlayerDamageChunks(str) {
  const ptNotCondition = /(?<!(?:if it takes(?: at least)?|by dealing) )/.source;
  const ptNotTrailingCondition = /(?! (?:if|and))/.source;
  const ptPrefix = /(?<=\b|\{@h\}| )/.source;
  const ptDice = /\d+ \([^)]+\)/.source;
  const ptDiceOrFlat = /(?:\d+ \([^)]+\)|\d+|\{@damage [^}]+\})/.source;
  const ptPlusYourAbility = `( plus your (?:${ABILITY_FULL_PATTERN}) modifier)?`;

  const reChunks = new RegExp(
    `${ptNotCondition}${ptPrefix}(?:(?<chunkDamage>${ptDiceOrFlat}${ptPlusYourAbility} ${PT_DAMAGE_TYPES}(?:,? (?:plus |and |\\+\\s*)${ptDiceOrFlat}${ptPlusYourAbility} ${PT_DAMAGE_TYPES}${ptNotTrailingCondition})*)|(?:(?<orDamage>${ptDice}),? or (?=${ptDice} (?<orTypes>${PT_DAMAGE_TYPES}))))`,
    "gi",
  );

  /** @type {Array<{ chunk: string, ixChunkStart: number, ixChunkEnd: number }>} */
  const initial = [];
  for (const m of str.matchAll(reChunks)) {
    const g = m.groups ?? {};
    const chunk = g.chunkDamage || `${g.orDamage} ${g.orTypes}`;
    const ixStart = m.index ?? 0;
    initial.push({
      chunk,
      ixChunkStart: ixStart,
      ixChunkEnd: ixStart + m[0].length,
    });
  }

  /** @type {Array<{ chunk: string, ixChunkStart: number, ixChunkEnd: number }>} */
  const merged = [];
  for (let i = 0; i < initial.length; i += 1) {
    const cur = initial[i];
    const prev = merged[merged.length - 1];
    if (prev) {
      const prePrev = str.slice(0, prev.ixChunkStart);
      const preCur = str.slice(0, cur.ixChunkStart);
      if (/\bplus $/.test(prePrev) && /\bdamage and $/.test(preCur)) {
        prev.ixChunkEnd = cur.ixChunkEnd;
        prev.chunk = str.slice(prev.ixChunkStart, cur.ixChunkEnd);
        continue;
      }
    }
    merged.push({ ...cur });
  }

  const reAltSwarm = new RegExp(`, or \\d+(?: \\([^)]+\\))? ${PT_DAMAGE_TYPES} if the swarm (?:has half of its hit points|is Bloodied)(?:\\b|$)`, "i");
  const isMergeTrailing = /\bversatile\b|\btwo hands\b/i.test(str) || reAltSwarm.test(str);
  if (isMergeTrailing && merged.length > 2) {
    const [base, alt, rider, ...rest] = merged;
    const expectedJoiner = ", or ";
    const ixExpectedBaseEnd = alt.ixChunkStart - expectedJoiner.length;
    if (
      ixExpectedBaseEnd === base.ixChunkEnd
      && str.slice(ixExpectedBaseEnd, alt.ixChunkStart) === expectedJoiner
    ) {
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

  const ptLeading = `${ptDamageHealingTypes} equal to ${ptDice}${ptPlusYourMod}`;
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
  const ptTypeLeading = `(?:(?<typesTextLeading>${PT_DAMAGE_TYPES})|(?<healTextLeading>${ptHealType})) equal to `;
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
 * @param {string} sentence
 * @returns {DamageClauseIr | null}
 */
function extractFallbackHealClause(sentence) {
  const reDiceHeal = /\b(?:regains?|regaining|restores?|restoring|gains?|gaining)\s+(?:a number of hit points equal to |(?:\d+\s*\())?\{@(?:dice|damage)\s+(?<expr>[^|}]+)(?:\|[^}]+)?\}\)?(?:\s*\+\s*your\s+(?:spellcasting ability|Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma)\s+mod(?:ifier)?)?\s*(?<tempTag>temporary\s+)?(?:hit points?|hp|\{@variantrule Hit Points\|XPHB\})?/i;
  const mDiceHeal = reDiceHeal.exec(sentence);
  if (mDiceHeal?.groups?.expr) {
    const healType = mDiceHeal.groups.tempTag ? "temphp" : "healing";
    const expr = mDiceHeal.groups.expr.trim();
    const mSingle = /^(\d+)\s*[dD]\s*(\d+)(?:\s*([+-])\s*([^dD()*/@]+))?$/.exec(expr);
    /** @type {DamageTermIr} */
    let term;
    if (/^\d+$/.test(expr)) {
      term = { kind: "flat", amount: Number(expr), symbolicBonuses: [], types: [healType] };
    } else if (mSingle && !/[()*/@]/.test(expr)) {
      const inlineBonus = mSingle[3] && mSingle[4]
        ? (mSingle[3] === "-" ? `-${mSingle[4].trim()}` : mSingle[4].trim())
        : "";
      term = {
        kind: "dice",
        diceCount: Number(mSingle[1]),
        diceFace: Number(mSingle[2]),
        inlineBonus,
        symbolicBonuses: [],
        types: [healType],
      };
    } else {
      term = { kind: "formula", formula: expr, symbolicBonuses: [], types: [healType] };
    }
    return {
      role: "heal",
      onSave: "none",
      allowCritical: false,
      isFlatDamage: false,
      terms: [term],
    };
  }

  const sentenceStripped = stripTags(sentence);
  const flatAid = /\bcurrent (?:hit points?|hp) increase by (?<amount>\d+)\b/i.exec(sentenceStripped);
  if (flatAid?.groups?.amount) {
    return {
      role: "heal",
      onSave: "none",
      allowCritical: false,
      isFlatDamage: true,
      terms: [{ kind: "flat", amount: Number(flatAid.groups.amount), symbolicBonuses: [], types: ["healing"] }],
    };
  }

  const flatHeal = /\b(?:regains?|regaining|restores?|restoring) (?<amount>\d+) (?:hit points?|hp)\b/i.exec(sentenceStripped);
  if (flatHeal?.groups?.amount) {
    return {
      role: "heal",
      onSave: "none",
      allowCritical: false,
      isFlatDamage: true,
      terms: [{ kind: "flat", amount: Number(flatHeal.groups.amount), symbolicBonuses: [], types: ["healing"] }],
    };
  }

  return null;
}

/**
 * Extract pure Foundry-agnostic `DamageClauseIr[]` from English 5etools prose strings.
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

  for (const strEntry of strs) {
    if (typeof strEntry !== "string" || !strEntry.trim()) continue;
    const onSave = detectSaveDamageMode(strEntry);
    const damageTypesChoice = extractDamageTypeChoices(strEntry);
    const sentences = groupProseSentences(strEntry);

    for (const sentence of sentences) {
      const boundaries = getSentenceClauseBoundaries(sentence, isSpell);
      const isAllowCriticalText = /\bcritical hit\b/i.test(sentence);
      const chunkInfos = mode === "nonplayer"
        ? findNonPlayerDamageChunks(sentence)
        : findPlayerDamageChunks(sentence);

      let foundInSentence = false;

      for (const chunkInfo of chunkInfos) {
        const rawRole = classifyChunkRole(boundaries, chunkInfo.ixChunkStart, mode);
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
          terms,
        });
      }

      if (foundInSentence) continue;

      const healClause = extractFallbackHealClause(sentence);
      if (healClause) {
        clauses.push(healClause);
      }
    }
  }

  return clauses;
}
