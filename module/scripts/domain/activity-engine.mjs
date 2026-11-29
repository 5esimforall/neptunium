// @ts-check

import {
  ABILITY_CODE_MAP,
  ABILITY_KEYS,
  DAMAGE_TYPES,
  DEFAULT_SPELL_IMG,
  STANDARD_DAMAGE_SET,
  STANDARD_DND5E_CONDITIONS,
  abilityMod,
  combineBonuses,
  createBaseActivity,
  deterministicFoundryId,
  flattenEntryStrings,
  flattenEntryText,
  getDamageTypesFromText,
  parseDiceFormula,
  textToNumber,
} from "./conversion-utils.mjs";
import { stripTags } from "./text-renderer.mjs";

/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eActiveEffectData} Dnd5eActiveEffectData */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eActivity} Dnd5eActivity */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eActivityActivation} Dnd5eActivityActivation */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eDamagePart} Dnd5eDamagePart */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eDamageScaling} Dnd5eDamageScaling */

const ABILITY_FULL_PATTERN = "Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma";
const ABILITY_OR_CODE_PATTERN = `${ABILITY_FULL_PATTERN}|str|dex|con|int|wis|cha`;
const DAMAGE_TYPE_WORDS = DAMAGE_TYPES.join("|");
const PT_DAMAGE_TYPES = /(?:(?:\b\w+(?:, \w+)*(?:,? or \w+)? )?damage)/.source;
const PT_HEALING = /(?:{@variantrule Hit Points\|XPHB}|Hit Points|HP)/.source;

const RE_ATKR = /\{@atk(?:r)?\s+([^|}]+)/i;
const RE_HIT = /\{@hit\s+([^|}]+)(?:\|[^}]+)?\}/i;
const RE_DICE_TERM = /(?<opLeading>[-+*/])?\s*(?<diceCount>[1-9]\d*)?d(?<diceFace>[1-9]\d*)(?<bonus>(?:\s*[-+]\s*(?:(?:\d,\d|\d)+(?:\.\d+)?|PB|@[a-zA-Z0-9_.]+)(?!d))*)/gi;
const RE_FULL_SIMPLE_DICE = /^(?:\s*[-+*/]?\s*(?:[1-9]\d*)?d[1-9]\d*(?:\s*[-+]\s*(?:(?:\d,\d|\d)+(?:\.\d+)?|PB|@[a-zA-Z0-9_.]+)(?!d))*)+$/i;

const TRAIL_VERSATILE_SWARM_RES = [
  /\btwo hands(?: to make a melee attack)?, plus $/i,
  /\bor fewer, plus $/i,
  /(?:\bBloodied|\{@variantrule Bloodied\|XPHB\}), plus $/i,
];

/**
 * @typedef {{
 *   activityType: "attack" | "save" | "heal" | "damage" | null,
 *   onSave: "none" | "half" | "full",
 *   allowCritical: boolean,
 *   isFlatDamage: boolean,
 *   label?: string,
 *   parts: Dnd5eDamagePart[],
 * }} DamageBlock
 */

/**
 * Determine `dnd5e` `damage.onSave` mode (`"full"` | `"half"` | `"none"`) from prose.
 * Ported directly from Plutonium `UtilActivityBuilder.getDamageOnSaveMode` (`Bundle.js:103814`).
 * @param {string} str
 * @returns {"full" | "half" | "none"}
 */
export function getDamageOnSaveMode(str) {
  if (!str) return "none";

  if (
    /\bdamage plus [^.!?:]+ damage, and the target must succeed\b/i.test(str)
    || /\bdamage\. (?:If the target is a creature, it|The target) must succeed\b/i.test(str)
  ) {
    return "full";
  }

  if (
    /\{@actSaveSuccess\}\s*half\b/i.test(str)
    || /\bhalf (?:as much )?damage\b/i.test(str)
  ) {
    return "half";
  }

  return "none";
}

/**
 * Split a string into sentences outside `{@...}` tags, avoiding splits inside decimals.
 * @param {string} str
 * @returns {string[]}
 */
function splitSentences(str) {
  if (!str || typeof str !== "string") return [];
  /** @type {string[]} */
  const out = [];
  let braceDepth = 0;
  let start = 0;

  for (let i = 0; i < str.length; i += 1) {
    const ch = str[i];
    if (ch === "{") {
      braceDepth += 1;
      continue;
    }
    if (ch === "}" && braceDepth > 0) {
      braceDepth -= 1;
      continue;
    }
    if (braceDepth === 0 && (ch === "." || ch === "!" || ch === "?")) {
      const prev = i > 0 ? str[i - 1] : "";
      const next = i + 1 < str.length ? str[i + 1] : "";
      // Skip decimals like 3.5 and "ft." inside "reach 5 ft., one target"
      if (ch === "." && /\d/.test(prev) && /\d/.test(next)) continue;
      if (ch === "." && /\s/.test(next)) {
        const prefix = str.slice(Math.max(0, i - 3), i + 1);
        if (/\bft\.$/i.test(prefix) || /\bst\.$/i.test(prefix) || /\bvs\.$/i.test(prefix)) continue;
      }
      if (i + 1 === str.length || /\s/.test(next)) {
        const chunk = str.slice(start, i + 1).trim();
        if (chunk) out.push(chunk);
        start = i + 1;
        while (start < str.length && /\s/.test(str[start])) start += 1;
        i = start - 1;
      }
    }
  }

  const tail = str.slice(start).trim();
  if (tail) out.push(tail);
  return out;
}

/**
 * Split into sentences and re-join multi-sentence context for attacks and saves.
 * Ported from Plutonium `DamageBlockCategorizerBase._getDamageMultiSentences` (`Bundle.js:105407`).
 * @param {string} strEntry
 * @returns {string[]}
 */
export function getDamageMultiSentences(strEntry) {
  const sentences = splitSentences(strEntry);
  /** @type {string[]} */
  const accum = [];

  for (const sentence of sentences) {
    if (!accum.length) {
      accum.push(sentence);
      continue;
    }
    const prev = accum[accum.length - 1];
    if (/^(?:\{@atk |\{@atkr )/.test(prev) && !/\{@h\b|\{@hom\b/.test(prev)) {
      accum[accum.length - 1] = `${prev} ${sentence}`;
      continue;
    }
    if (
      /^On (?:a )?fail(?:ure|ed)?\b/i.test(sentence)
      || /\{@actSaveFail(?: [^}]+)?\}/.test(sentence)
      || /\{@actSaveFailBy(?: [^}]+)?\}/.test(sentence)
      || sentence.startsWith("{@actSavePass}")
      || sentence.startsWith("{@actSaveSuccessOrFail}")
      || sentence.startsWith("{@h}")
    ) {
      accum[accum.length - 1] = `${prev} ${sentence}`;
      continue;
    }
    accum.push(sentence);
  }

  return accum;
}

/**
 * Partition spell entries into main prose strings and optional cantrip-scaling prose
 * (`when you reach 5th level` / `At 5th level,`). Ported from `Bundle.js:134186`.
 * @param {unknown} entries
 * @returns {{ strsMain: string[], strCantripScaling: string | null }}
 */
export function partitionSpellEntryStrings(entries) {
  const flat = flattenEntryStrings(entries);
  /** @type {string[]} */
  const strsMain = [];
  /** @type {string | null} */
  let strCantripScaling = null;

  for (const str of flat) {
    if (/\bwhen you reach 5th level\b/i.test(str) || /\bAt 5th level,/i.test(str)) {
      if (strCantripScaling === null) strCantripScaling = str;
    } else {
      strsMain.push(str);
    }
  }

  return { strsMain, strCantripScaling };
}

/**
 * Detect explicit damage type choice lists in prose (e.g. "choose acid, cold, fire, lightning, poison, or thunder").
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
 * Clean a raw 5etools dice expression (`1d8`, `1d8 + 2`, `PB`, `summonSpellLevel`).
 * @param {string} rawExpr
 * @param {{
 *   mode?: "player" | "nonplayer",
 *   activityType?: string | null,
 *   offensiveAbilityModifier?: number | null,
 *   summonSpellLevel?: number | null,
 * }} [opts]
 * @returns {string}
 */
function transformDiceExpression(rawExpr, opts = {}) {
  let out = rawExpr.replace(/\{@([^|\s}]+)\s+([^|}]+)(?:\|[^}]+)?\}/g, "$2").trim();
  if (opts.summonSpellLevel != null) {
    out = out.replace(/\bsummonSpellLevel\b/gi, String(opts.summonSpellLevel));
  } else {
    out = out.replace(/\bsummonSpellLevel\b/gi, "@item.level");
  }
  out = out.replace(/\bPB\b/g, "@prof");

  if (
    opts.mode === "nonplayer"
    && opts.offensiveAbilityModifier != null
    && (opts.activityType === "attack" || opts.activityType === "check" || opts.activityType === "save")
  ) {
    out = out.replace(/(?<prefix>\d+d\d+\s*)(?<bonus>[-+]\s*\d+)(?<suffix>[-+ ].*)?$/, (...args) => {
      const groups = args[args.length - 1];
      const prefix = groups.prefix;
      const bonusNum = Number(groups.bonus.replace(/\s*/g, ""));
      const suffix = groups.suffix ?? "";
      if (bonusNum === opts.offensiveAbilityModifier) {
        return `${prefix} + @mod${suffix}`;
      }
      return args[0];
    });
  }

  return out.replace(/\s+/g, " ").trim();
}

/**
 * Parse a transformed dice expression + optional extra bonus into 1+ `Dnd5eDamagePart` objects.
 * Ported from `DiceTagParserBase._getDiceParseInfos` (`Bundle.js:106108` & `105748..105793`).
 * @param {string} rawExpr
 * @param {string[]} damageTypes
 * @param {string} [extraBonus]
 * @param {{
 *   mode?: "player" | "nonplayer",
 *   activityType?: string | null,
 *   offensiveAbilityModifier?: number | null,
 *   summonSpellLevel?: number | null,
 * }} [opts]
 * @returns {Dnd5eDamagePart[]}
 */
function expressionToDamageParts(rawExpr, damageTypes, extraBonus = "", opts = {}) {
  const transformed = transformDiceExpression(rawExpr, opts);
  const cleanExtra = extraBonus.trim();

  if (!transformed && !cleanExtra) return [];

  if (/^\d+$/.test(transformed)) {
    return [parseDiceFormula(transformed, damageTypes, cleanExtra)];
  }

  if (!RE_FULL_SIMPLE_DICE.test(transformed)) {
    return [parseDiceFormula(transformed, damageTypes, cleanExtra)];
  }

  const matches = [...transformed.matchAll(RE_DICE_TERM)];
  if (!matches.length) {
    return [parseDiceFormula(transformed, damageTypes, cleanExtra)];
  }

  /** @type {Dnd5eDamagePart[]} */
  const parts = [];
  for (let i = 0; i < matches.length; i += 1) {
    const groups = matches[i].groups ?? {};
    const diceCount = Number(groups.diceCount || "1");
    const diceFace = Number(groups.diceFace);
    let bonus = (groups.bonus || "").replace(/^\s*\+\s*/, "").trim();
    if (i === 0 && cleanExtra) {
      bonus = combineBonuses(bonus, cleanExtra);
    }
    parts.push({
      number: diceCount,
      denomination: diceFace,
      bonus,
      types: [...damageTypes],
      custom: { enabled: false, formula: "" },
      scaling: { mode: "", number: null, formula: "" },
    });
  }
  return parts;
}

/**
 * Compute activity start indices inside a sentence (`Bundle.js:105940..106048`).
 * @param {string} str
 * @param {boolean} isSpell
 */
function getSentenceStartIndices(str, isSpell) {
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
 * Determine activity category for a damage chunk based on Plutonium `DiceTagParserBase._getActivityType` (`Bundle.js:106050`).
 * @param {ReturnType<typeof getSentenceStartIndices>} ixs
 * @param {number} ixChunkStart
 * @param {"player" | "nonplayer"} mode
 * @returns {"attack" | "save" | "heal" | "damage" | "plut_none" | null}
 */
function classifyChunkActivityType(ixs, ixChunkStart, mode) {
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
  if (ixs.ixIgnoredStart != null) return "plut_none";
  if (mode === "nonplayer") return "damage";
  return null;
}

/**
 * Find non-player damage chunks inside a sentence (`Bundle.js:113520..113686`).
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

  // Merge multipart conditional riders ("... plus X piercing damage and Y (2d8) cold damage ...")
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

  // Merge trailing two-hands versatile / swarm rider into BOTH base and alternate chunks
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
 * Find player/spell damage and healing chunks inside a sentence (`Bundle.js:106345..106410`).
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

  // Catch secondary untyped alternatives like Toll the Dead ("or {@damage 1d12} if wounded")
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
 * Parse individual damage/heal terms inside a chunk (`Bundle.js:106149..106307`).
 * @param {string} chunk
 * @param {{
 *   mode: "player" | "nonplayer",
 *   activityType: "attack" | "save" | "heal" | "damage" | null,
 *   damageTypesChoice?: string[] | null,
 *   entityDamageTypes?: string[] | null,
 *   offensiveAbilityModifier?: number | null,
 *   summonSpellLevel?: number | null,
 *   sentence?: string,
 * }} opts
 * @returns {{ parts: Dnd5eDamagePart[], isFlatDamage: boolean }}
 */
function parseChunkParts(chunk, opts) {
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

  /** @type {Dnd5eDamagePart[]} */
  const parts = [];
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

    /** @type {string[]} */
    const bonusParts = [];
    if (plusMod) {
      bonusParts.push("@mod");
    }
    if (plusSpellLvl) {
      bonusParts.push("@item.level");
    }
    if (plusClassLvl) {
      bonusParts.push("@classes.level");
    }
    const extraBonus = bonusParts.join(" + ");

    if (dmgFlat != null) {
      isFlatDamage = true;
      parts.push(...expressionToDamageParts(dmgFlat, damageTypes, extraBonus, opts));
      continue;
    }

    if (diceText1) {
      parts.push(...expressionToDamageParts(diceText1, damageTypes, extraBonus, opts));
    }
    if (diceText2) {
      parts.push(...expressionToDamageParts(diceText2, damageTypes, "", opts));
    }
  }

  // Fallback for bare {@damage ...} (e.g. "or {@damage 1d12} if wounded")
  if (!parts.length && /^\{@damage\s+([^|}]+)/i.test(chunk.trim())) {
    const bareMatch = /^\{@damage\s+([^|}]+)/i.exec(chunk.trim());
    if (bareMatch) {
      const types = opts.damageTypesChoice?.length
        ? [...opts.damageTypesChoice]
        : (opts.entityDamageTypes?.length ? [...opts.entityDamageTypes] : []);
      parts.push(...expressionToDamageParts(bareMatch[1], types, "", opts));
    }
  }

  return { parts, isFlatDamage };
}

/**
 * Parse categorized and uncategorized damage/healing blocks across 5etools prose strings.
 * Ported directly from Plutonium `DamageBlockCategorizerPlayer` & `DamageBlockCategorizerNonPlayer`.
 * @param {{
 *   strs: string[],
 *   mode: "player" | "nonplayer",
 *   isSpell?: boolean,
 *   entityDamageTypes?: string[] | null,
 *   offensiveAbilityModifier?: number | null,
 *   summonSpellLevel?: number | null,
 * }} params
 * @returns {DamageBlock[]}
 */
export function parseDamageBlocks({
  strs,
  mode,
  isSpell = false,
  entityDamageTypes = null,
  offensiveAbilityModifier = null,
  summonSpellLevel = null,
}) {
  /** @type {DamageBlock[]} */
  const blocks = [];

  for (const strEntry of strs) {
    if (typeof strEntry !== "string" || !strEntry.trim()) continue;
    const onSave = getDamageOnSaveMode(strEntry);
    const damageTypesChoice = extractDamageTypeChoices(strEntry);
    const sentences = getDamageMultiSentences(strEntry);

    for (const sentence of sentences) {
      const ixs = getSentenceStartIndices(sentence, isSpell);
      const isAllowCriticalText = /\bcritical hit\b/i.test(sentence);
      const chunkInfos = mode === "nonplayer"
        ? findNonPlayerDamageChunks(sentence)
        : findPlayerDamageChunks(sentence);

      let foundInSentence = false;

      for (const chunkInfo of chunkInfos) {
        const rawActivityType = classifyChunkActivityType(ixs, chunkInfo.ixChunkStart, mode);
        if (rawActivityType === "plut_none") continue;

        let resolvedType = rawActivityType;
        const { parts, isFlatDamage } = parseChunkParts(chunkInfo.chunk, {
          mode,
          activityType: rawActivityType,
          damageTypesChoice,
          entityDamageTypes,
          offensiveAbilityModifier,
          summonSpellLevel,
          sentence,
        });
        if (!parts.length) continue;

        const isHealBlock = parts.some(p => p.types.includes("healing") || p.types.includes("temphp"));
        if (isHealBlock) {
          resolvedType = "heal";
        } else if (resolvedType === null && mode === "player") {
          if (/\b(?:on (?:a )?hit)\b/i.test(sentence)) resolvedType = "attack";
          else if (/\b(?:saving throw|save)\b/i.test(sentence)) resolvedType = "save";
        }

        if (/\bof the same type\b/i.test(sentence)) {
          const prevNonEmptyTypes = [...blocks]
            .reverse()
            .flatMap(b => b.parts)
            .find(p => p.types.length > 0 && !p.types.includes("healing") && !p.types.includes("temphp"))
            ?.types;
          if (prevNonEmptyTypes?.length) {
            for (const part of parts) {
              if (!part.types.length) part.types = [...prevNonEmptyTypes];
            }
          }
        }

        foundInSentence = true;
        blocks.push({
          activityType: resolvedType,
          onSave: resolvedType === "save" || resolvedType === null ? onSave : "none",
          allowCritical: isAllowCriticalText || resolvedType === "attack",
          isFlatDamage,
          parts,
        });
      }

      if (foundInSentence) continue;

      // Verb-gated non-player dice healing (e.g. "regains 22 ({@dice 4d8 + 4}) hit points")
      const reDiceHeal = /\b(?:regains?|regaining|restores?|restoring|gains?|gaining)\s+(?:a number of hit points equal to |(?:\d+\s*\())?\{@(?:dice|damage)\s+(?<expr>[^|}]+)(?:\|[^}]+)?\}\)?(?:\s*\+\s*your\s+(?:spellcasting ability|Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma)\s+mod(?:ifier)?)?\s*(?<tempTag>temporary\s+)?(?:hit points?|hp|\{@variantrule Hit Points\|XPHB\})?/i;
      const mDiceHeal = reDiceHeal.exec(sentence);
      if (mDiceHeal?.groups?.expr) {
        const healType = mDiceHeal.groups.tempTag ? "temphp" : "healing";
        blocks.push({
          activityType: "heal",
          onSave: "none",
          allowCritical: false,
          isFlatDamage: false,
          parts: [parseDiceFormula(mDiceHeal.groups.expr, [healType])],
        });
        continue;
      }

      // Flat healing without dice tags ("Aid": "current hit points increase by 5", "Heal": "regains 70 hit points")
      const sentenceStripped = stripTags(sentence);
      const flatAid = /\bcurrent (?:hit points?|hp) increase by (?<amount>\d+)\b/i.exec(sentenceStripped);
      if (flatAid?.groups?.amount) {
        blocks.push({
          activityType: "heal",
          onSave: "none",
          allowCritical: false,
          isFlatDamage: true,
          parts: [parseDiceFormula(flatAid.groups.amount, ["healing"])],
        });
        continue;
      }

      const flatHeal = /\b(?:regains?|regaining|restores?|restoring) (?<amount>\d+) (?:hit points?|hp)\b/i.exec(sentenceStripped);
      if (flatHeal?.groups?.amount) {
        blocks.push({
          activityType: "heal",
          onSave: "none",
          allowCritical: false,
          isFlatDamage: true,
          parts: [parseDiceFormula(flatHeal.groups.amount, ["healing"])],
        });
      }
    }
  }

  return blocks;
}

/**
 * Parse and apply spell upcast scaling (`{@scaledamage}`/`{@scaledice}`, `"additional N for each slot level"`).
 * Ported from Plutonium `UtilActivityBuilderSpell.mutDamageInfosScaling` (`Bundle.js:104524..104758`).
 * @param {{
 *   entriesHigherLevel: unknown,
 *   damageBlocks: DamageBlock[],
 *   damageTypesApprox?: string[],
 *   onSaveMode?: "none" | "half" | "full",
 *   isRelaxedDamageAdding?: boolean,
 * }} params
 */
export function applySpellUpcastScaling({
  entriesHigherLevel,
  damageBlocks,
  damageTypesApprox = [],
  onSaveMode = "none",
  isRelaxedDamageAdding = false,
}) {
  if (!entriesHigherLevel) return;
  const strs = flattenEntryStrings(entriesHigherLevel);
  if (!strs.length) return;

  /** @type {Array<{ damageTypes: string[], expBase?: string, expBaseCustom?: string, diceFace?: number, scaling: Dnd5eDamageScaling }>} */
  const scalingInfos = [];
  const reHigherLevel = /\{@(?:scaledice|scaledamage) (?<text>[^}]+)\}/gi;
  const resAdditionalNumber = [
    /\badditional (?<addPerLevel>\d+) for each (?:spell )?(?:slot )?level\b/gi,
    /\bincreases? by (?<addPerLevel>\d+) for each (?:spell )?(?:slot )?level\b/gi,
  ];

  for (const str of strs) {
    const damageTypes = getDamageTypesFromText(str);
    for (const m of str.matchAll(reHigherLevel)) {
      const text = m.groups?.text ?? "";
      const [expBase = "", progression = "", addPerProgress = ""] = text.split("|");
      let delta = 1;
      const progNums = [...progression.matchAll(/\d+/g)].map(x => Number(x[0])).sort((a, b) => a - b);
      if (progNums.length >= 2) {
        const span = progNums[1] - progNums[0];
        if (span === 2 || /\bevery two slot levels\b/i.test(str)) delta = 2;
      } else if (/\bevery two slot levels\b/i.test(str)) {
        delta = 2;
      }
      const mode = delta === 1 ? "whole" : "half";
      const trimmedInc = addPerProgress.trim();

      if (trimmedInc && !Number.isNaN(Number(trimmedInc))) {
        scalingInfos.push({
          damageTypes,
          expBaseCustom: trimmedInc,
          scaling: { mode, number: null, formula: trimmedInc },
        });
        continue;
      }

      const mDice = /^(\d*)\s*[dD]\s*(\d+)$/.exec(trimmedInc);
      if (mDice) {
        scalingInfos.push({
          damageTypes,
          expBase,
          diceFace: Number(mDice[2]),
          scaling: { mode, number: Number(mDice[1] || "1"), formula: "" },
        });
        continue;
      }

      scalingInfos.push({
        damageTypes,
        expBase,
        scaling: { mode: "", number: null, formula: trimmedInc },
      });
    }

    for (const re of resAdditionalNumber) {
      for (const m of str.matchAll(re)) {
        const addPerLevel = m.groups?.addPerLevel ?? "";
        if (!addPerLevel) continue;
        scalingInfos.push({
          damageTypes,
          expBaseCustom: addPerLevel,
          scaling: { mode: "whole", number: null, formula: addPerLevel },
        });
      }
    }
  }

  if (!scalingInfos.length) return;

  const targetBlocks = [...damageBlocks];
  if (scalingInfos[0].diceFace && targetBlocks.length > 0) {
    const firstFace = scalingInfos[0].diceFace;
    const ixMatch = targetBlocks.findIndex(b => b.parts[0]?.denomination === firstFace);
    if (ixMatch > 0) {
      targetBlocks.splice(0, ixMatch);
    }
  }

  if (targetBlocks.length > 0) {
    const count = Math.min(scalingInfos.length, targetBlocks.length);
    for (let i = 0; i < count; i += 1) {
      if (targetBlocks[i].parts[0]) {
        targetBlocks[i].parts[0].scaling = { ...scalingInfos[i].scaling };
      }
    }
    return;
  }

  if (!isRelaxedDamageAdding) return;

  for (const info of scalingInfos) {
    const types = info.damageTypes.length ? info.damageTypes : [...damageTypesApprox];
    if (info.expBaseCustom) {
      blocksPushCustom(damageBlocks, types, info.expBaseCustom, info.scaling, onSaveMode);
      continue;
    }
    const basePart = parseDiceFormula(info.expBase ?? "", types, "", info.scaling);
    damageBlocks.push({
      activityType: null,
      onSave: onSaveMode,
      allowCritical: false,
      isFlatDamage: false,
      parts: [basePart],
    });
  }
}

/**
 * Helper to append a fabricated fallback custom scaling block.
 * @param {DamageBlock[]} damageBlocks
 * @param {string[]} types
 * @param {string} formula
 * @param {Dnd5eDamageScaling} scaling
 * @param {"none" | "half" | "full"} onSaveMode
 */
function blocksPushCustom(damageBlocks, types, formula, scaling, onSaveMode) {
  damageBlocks.push({
    activityType: null,
    onSave: onSaveMode,
    allowCritical: false,
    isFlatDamage: false,
    parts: [
      {
        number: null,
        denomination: null,
        bonus: "",
        types,
        custom: { enabled: true, formula },
        scaling: { ...scaling },
      },
    ],
  });
}

/**
 * Apply cantrip level scaling from `strCantripScaling` (`Bundle.js:134226..134305`) or `scalingLevelDice`.
 * @param {{
 *   strCantripScaling: string | null,
 *   scalingLevelDice?: unknown,
 *   damageBlocks: DamageBlock[],
 * }} params
 */
export function applySpellCantripScaling({ strCantripScaling, scalingLevelDice, damageBlocks }) {
  /** @type {Dnd5eDamageScaling | null} */
  let fallbackScaling = null;

  if (strCantripScaling) {
    /** @type {string[]} */
    const diceTiers = [];
    strCantripScaling.replace(/\(\{@(?:damage|dice) (?<diceMain>[^|}]+)(?:\|[^}]+)?\}/g, (...args) => {
      const groups = args[args.length - 1];
      if (groups?.diceMain) diceTiers.push(groups.diceMain.trim());
      return "";
    });

    if (diceTiers.length === 2) {
      const mFirst = /(?:^|[^(])\{@(?:damage|dice) (?<dice>[^|}]+)(?:\|[^}]+)?\}(?:[^)]|$)/.exec(strCantripScaling);
      if (mFirst?.groups?.dice) diceTiers.unshift(mFirst.groups.dice.trim());
    }

    if (diceTiers.length === 3) {
      const mTier2 = /^(\d+)\s*[dD]\s*(\d+)/.exec(diceTiers[1]);
      const mTier3 = /^(\d+)\s*[dD]\s*(\d+)/.exec(diceTiers[2]);
      if (mTier2 && mTier3) {
        const diff = Number(mTier3[1]) - Number(mTier2[1]);
        if (diff > 0) {
          fallbackScaling = { mode: "whole", number: diff, formula: "" };
        }
      }
    }
  }

  if (!fallbackScaling && scalingLevelDice) {
    const entries = Array.isArray(scalingLevelDice) ? scalingLevelDice : [scalingLevelDice];
    const first = entries[0] && typeof entries[0] === "object" ? /** @type {Record<string, unknown>} */ (entries[0]) : null;
    const table = first?.scaling && typeof first.scaling === "object" ? /** @type {Record<string, unknown>} */ (first.scaling) : null;
    const baseStr = typeof table?.["1"] === "string" ? table["1"] : "";
    const tier5Str = typeof table?.["5"] === "string" ? table["5"] : "";
    const mBase = /^(\d+)\s*[dD]\s*(\d+)/.exec(baseStr);
    const m5 = /^(\d+)\s*[dD]\s*(\d+)/.exec(tier5Str);
    if (mBase && m5 && mBase[2] === m5[2]) {
      const diff = Number(m5[1]) - Number(mBase[1]);
      if (diff > 0) {
        fallbackScaling = { mode: "whole", number: diff, formula: "" };
      }
    }
  }

  if (!fallbackScaling) return;

  for (const block of damageBlocks) {
    for (const part of block.parts) {
      if (!part.scaling.mode && part.denomination != null) {
        part.scaling = { ...fallbackScaling };
      }
    }
  }
}

/**
 * Parse saving throw data (`save.ability`, `save.dc.calculation`, `save.dc.formula`) from prose.
 * Ported from `UtilActivityBuilder.getSavingThrowActivityData` (`Bundle.js:107458`) +
 * `CompositeMutatorSaveCreature` (`Bundle.js:113867..113932`).
 * @param {{
 *   entries: unknown,
 *   isSpell?: boolean,
 *   abilities?: Record<string, number> | null,
 *   pb?: number | null,
 *   spellAbility?: string | null,
 *   preferFlat?: boolean,
 *   fallbackSaveAbilities?: string[] | null,
 * }} params
 * @returns {{
 *   isFound: boolean,
 *   ability: string[],
 *   dc: { calculation: string, formula: string },
 * }}
 */
export function parseSavingThrowData({
  entries,
  isSpell = false,
  abilities = null,
  pb = null,
  spellAbility = null,
  preferFlat = false,
  fallbackSaveAbilities = null,
}) {
  const strs = flattenEntryStrings(entries);
  const reDcActSave = new RegExp(`\\{@actSave (?<abilityAbv>str|dex|con|int|wis|cha)\\} \\{@dc (?<dc>[^|}]+)(?:\\|[^}]+)?\\}`, "i");
  const reDcText = new RegExp(`(?:\\{@dc (?<dc>[^|}]+)(?:\\|[^}]+)?\\}|DC\\s*(?<dcAlt>\\d+))\\s*(?<ability>${ABILITY_OR_CODE_PATTERN}) (?:save|saving throw)`, "i");
  const reDcActSaveYourDc = /\{@actSave (?<abilityAbv>str|dex|con|int|wis|cha)\} DC equals your spell save DC/i;
  const reDcTextYourDc = new RegExp(`(?<ability>${ABILITY_OR_CODE_PATTERN}) saving throw against your spell save DC`, "i");
  const reDcYourSpellSave = new RegExp(`\\{@dcYourSpellSave\\}(?:\\s*|[^.!?]{0,40})\\b(?<ability>${ABILITY_OR_CODE_PATTERN}) (?:save|saving throw)`, "i");
  const reGenericSpellSave = new RegExp(`makes? a (?<ability>${ABILITY_OR_CODE_PATTERN}) (?:save|saving throw)`, "i");

  /** @type {{ ability: string, calculation: string, formula: string } | null} */
  let parsed = null;

  for (const str of strs) {
    const mActSave = reDcActSave.exec(str);
    if (mActSave?.groups) {
      parsed = {
        ability: mActSave.groups.abilityAbv.toLowerCase(),
        calculation: "",
        formula: mActSave.groups.dc.trim(),
      };
      break;
    }

    const mDcText = reDcText.exec(str);
    if (mDcText?.groups) {
      parsed = {
        ability: ABILITY_CODE_MAP[mDcText.groups.ability.toLowerCase()] ?? mDcText.groups.ability.toLowerCase().slice(0, 3),
        calculation: "",
        formula: (mDcText.groups.dc || mDcText.groups.dcAlt || "").trim(),
      };
      break;
    }

    const mActYour = reDcActSaveYourDc.exec(str);
    if (mActYour?.groups) {
      parsed = {
        ability: mActYour.groups.abilityAbv.toLowerCase(),
        calculation: "spellcasting",
        formula: "",
      };
      break;
    }

    const mTxtYour = reDcTextYourDc.exec(str);
    if (mTxtYour?.groups) {
      parsed = {
        ability: ABILITY_CODE_MAP[mTxtYour.groups.ability.toLowerCase()] ?? mTxtYour.groups.ability.toLowerCase().slice(0, 3),
        calculation: "spellcasting",
        formula: "",
      };
      break;
    }

    const mYourTag = reDcYourSpellSave.exec(str);
    if (mYourTag?.groups) {
      parsed = {
        ability: ABILITY_CODE_MAP[mYourTag.groups.ability.toLowerCase()] ?? mYourTag.groups.ability.toLowerCase().slice(0, 3),
        calculation: "spellcasting",
        formula: "",
      };
      break;
    }

    if (isSpell) {
      const mSpell = reGenericSpellSave.exec(str);
      if (mSpell?.groups) {
        parsed = {
          ability: ABILITY_CODE_MAP[mSpell.groups.ability.toLowerCase()] ?? mSpell.groups.ability.toLowerCase().slice(0, 3),
          calculation: "spellcasting",
          formula: "",
        };
        break;
      }
    }
  }

  if (!parsed && fallbackSaveAbilities?.length) {
    const normalized = fallbackSaveAbilities
      .map(a => ABILITY_CODE_MAP[String(a).trim().toLowerCase()])
      .filter(Boolean);
    if (normalized.length) {
      return {
        isFound: true,
        ability: normalized,
        dc: { calculation: isSpell ? "spellcasting" : "", formula: "" },
      };
    }
  }

  if (!parsed) {
    return {
      isFound: false,
      ability: [],
      dc: { calculation: isSpell ? "spellcasting" : "", formula: "" },
    };
  }

  if (isSpell) {
    if (parsed.calculation === "" && /^\d+$/.test(parsed.formula)) {
      return {
        isFound: true,
        ability: [parsed.ability],
        dc: { calculation: "", formula: parsed.formula },
      };
    }
    return {
      isFound: true,
      ability: [parsed.ability],
      dc: { calculation: "spellcasting", formula: "" },
    };
  }

  // Creature ability DC inference (CompositeMutatorSaveCreature, Bundle.js:113867..113932)
  if (!preferFlat && pb && abilities && parsed.calculation === "" && /^\d+$/.test(parsed.formula)) {
    const dcNum = Number(parsed.formula);
    const neededMod = dcNum - pb - 8;

    if (spellAbility && typeof abilities[spellAbility] === "number" && abilityMod(abilities[spellAbility]) === neededMod) {
      return {
        isFound: true,
        ability: [parsed.ability],
        dc: { calculation: "spellcasting", formula: "" },
      };
    }

    for (const abil of ["cha", "wis", "int", "str", "dex", "con"]) {
      if (typeof abilities[abil] === "number" && abilityMod(abilities[abil]) === neededMod) {
        return {
          isFound: true,
          ability: [parsed.ability],
          dc: { calculation: abil, formula: "" },
        };
      }
    }
  }

  return {
    isFound: true,
    ability: [parsed.ability],
    dc: { calculation: parsed.calculation, formula: parsed.formula },
  };
}

/**
 * Parse non-player attack metadata including range/reach, proficiency, offensive ability inference,
 * flat-attack detection, and exact bonus offsets (`Bundle.js:114009..114285`).
 * @param {{
 *   entryName?: string,
 *   entries: unknown,
 *   abilities: Record<string, number>,
 *   pb: number,
 *   enchantmentBonus?: number | null,
 *   isWeaponItem?: boolean,
 *   damageBlocks?: DamageBlock[],
 *   summonSpellLevel?: number | null,
 * }} params
 * @returns {{
 *   isAttack: boolean,
 *   attackTypeValue: "melee" | "ranged",
 *   attackTypeClassification: "weapon" | "spell",
 *   rangeShort: number | null,
 *   rangeLong: number | null,
 *   rangeUnits: string | null,
 *   proficient: number,
 *   offensiveAbility: string,
 *   offensiveAbilityModifier: number | null,
 *   attackBonus: string,
 *   attackFlat: boolean,
 *   enchantmentBonus: number,
 * }}
 */
export function parseNonPlayerAttackMeta({
  entryName = "",
  entries,
  abilities,
  pb,
  enchantmentBonus = null,
  isWeaponItem = true,
  damageBlocks = [],
  summonSpellLevel = null,
}) {
  const strs = flattenEntryStrings(entries);
  const strAttack = strs.find(s => /^\s*(?:\{@atk |\{@atkr )/.test(s)) ?? strs.find(s => /\{@atk(?:r)?\s+/i.test(s)) ?? null;

  if (!strAttack) {
    return {
      isAttack: false,
      attackTypeValue: "melee",
      attackTypeClassification: "weapon",
      rangeShort: null,
      rangeLong: null,
      rangeUnits: null,
      proficient: 1,
      offensiveAbility: "",
      offensiveAbilityModifier: null,
      attackBonus: "",
      attackFlat: false,
      enchantmentBonus: 0,
    };
  }

  const mAtk = RE_ATKR.exec(strAttack);
  const codes = (mAtk?.[1] ?? "").toLowerCase().split(/[,\s]+/).filter(Boolean);
  const isRanged = codes.some(c => c.startsWith("r")) && !codes.some(c => c.startsWith("m"));
  const attackTypeValue = isRanged ? "ranged" : "melee";
  const isSpellAttack = codes.some(c => c.endsWith("s"));
  const attackTypeClassification = isSpellAttack ? "spell" : "weapon";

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

  if (/\{@hitYourSpellAttack[}\s|]/i.test(strAttack)) {
    return {
      isAttack: true,
      attackTypeValue,
      attackTypeClassification: "spell",
      rangeShort,
      rangeLong,
      rangeUnits,
      proficient: 1,
      offensiveAbility: "",
      offensiveAbilityModifier: null,
      attackBonus: "",
      attackFlat: false,
      enchantmentBonus: 0,
    };
  }

  if (/\bautomatic hit\b/i.test(strAttack)) {
    return {
      isAttack: true,
      attackTypeValue,
      attackTypeClassification,
      rangeShort,
      rangeLong,
      rangeUnits,
      proficient: 1,
      offensiveAbility: "none",
      offensiveAbilityModifier: null,
      attackBonus: "+ 99",
      attackFlat: true,
      enchantmentBonus: 0,
    };
  }

  const mHit = RE_HIT.exec(strAttack);
  if (!mHit) {
    return {
      isAttack: true,
      attackTypeValue,
      attackTypeClassification,
      rangeShort,
      rangeLong,
      rangeUnits,
      proficient: 1,
      offensiveAbility: "",
      offensiveAbilityModifier: null,
      attackBonus: "",
      attackFlat: false,
      enchantmentBonus: 0,
    };
  }

  const rawBonus = mHit[1].trim();
  const primaryDamage = damageBlocks.find(b => b.activityType === "attack") ?? damageBlocks[0] ?? null;

  // Flat numeric damage (e.g. Crab "1 bludgeoning damage"): use flat attack bonus so Foundry
  // doesn't accidentally force ability modifier into damage rolls.
  if (primaryDamage?.isFlatDamage && /^-?\d+$/.test(rawBonus)) {
    return {
      isAttack: true,
      attackTypeValue,
      attackTypeClassification,
      rangeShort,
      rangeLong,
      rangeUnits,
      proficient: 1,
      offensiveAbility: "none",
      offensiveAbilityModifier: null,
      attackBonus: String(Number(rawBonus)),
      attackFlat: true,
      enchantmentBonus: 0,
    };
  }

  if (!/^[+-]?\s*\d+$/.test(rawBonus)) {
    const transformed = transformDiceExpression(rawBonus, { summonSpellLevel });
    return {
      isAttack: true,
      attackTypeValue,
      attackTypeClassification,
      rangeShort,
      rangeLong,
      rangeUnits,
      proficient: 1,
      offensiveAbility: "none",
      offensiveAbilityModifier: null,
      attackBonus: transformed,
      attackFlat: true,
      enchantmentBonus: 0,
    };
  }

  const toHitNumerical = Number(rawBonus.replace(/\s+/g, ""));
  let resolvedEnch = 0;
  if (typeof enchantmentBonus === "number" && Number.isFinite(enchantmentBonus)) {
    resolvedEnch = enchantmentBonus;
  } else {
    const mEnch = /(?:^|\b)\+(\d)(?:\b|$)/.exec(entryName);
    resolvedEnch = mEnch ? Number(mEnch[1]) : 0;
  }

  const hitBonusFromAbil = toHitNumerical - resolvedEnch - pb;
  let damageBonusFromAbil = null;
  const primaryPartBonus = (primaryDamage?.parts?.[0]?.bonus || "").trim();
  if (/^[+-]?\d+$/.test(primaryPartBonus)) {
    damageBonusFromAbil = Number(primaryPartBonus) - resolvedEnch;
  }

  let proficient = 1;
  let offsetBonus = 0;
  let assumedAbilMod = hitBonusFromAbil;

  if (damageBonusFromAbil != null && hitBonusFromAbil !== damageBonusFromAbil) {
    assumedAbilMod = damageBonusFromAbil;
    if (hitBonusFromAbil < damageBonusFromAbil) {
      proficient = 0;
    } else {
      offsetBonus = hitBonusFromAbil - damageBonusFromAbil;
    }
  }

  let offensiveAbility = "";
  /** @type {number | null} */
  let offensiveAbilityModifier = null;
  for (const abil of ["str", "dex", "cha", "wis", "int", "con"]) {
    const score = abilities[abil];
    if (typeof score !== "number") continue;
    const mod = abilityMod(score);
    if (mod === assumedAbilMod) {
      offensiveAbility = abil;
      offensiveAbilityModifier = mod;
      break;
    }
  }

  let attackFlat = false;
  if (!offensiveAbility) {
    offensiveAbility = "none";
    const curCalc = (proficient ? pb : 0) + offsetBonus;
    if (curCalc !== toHitNumerical) {
      offsetBonus += toHitNumerical - curCalc;
    }
  } else if (proficient === 0) {
    const curCalc = (offensiveAbilityModifier ?? 0) + offsetBonus;
    if (curCalc !== toHitNumerical) {
      offsetBonus += toHitNumerical - curCalc;
    }
    if (!isWeaponItem) {
      // Non-weapon feats lack sheet proficiency toggle; use exact flat hit bonus.
      attackFlat = true;
      offensiveAbility = "none";
      offensiveAbilityModifier = null;
      offsetBonus = toHitNumerical;
    }
  }

  const baseActivityBonus = isWeaponItem ? offsetBonus : offsetBonus + resolvedEnch;
  const attackBonus = attackFlat
    ? String(toHitNumerical)
    : (baseActivityBonus === 0 ? "" : String(baseActivityBonus));

  return {
    isAttack: true,
    attackTypeValue,
    attackTypeClassification,
    rangeShort,
    rangeLong,
    rangeUnits,
    proficient,
    offensiveAbility,
    offensiveAbilityModifier,
    attackBonus,
    attackFlat,
    enchantmentBonus: resolvedEnch,
  };
}

/**
 * Extract AoE template and affected target metadata from English spell/feature prose.
 * Ported from Plutonium `UtilDocumentBuilderItemTargetNonWeapon` (`Bundle.js:91100..91315`).
 * @param {{
 *   entries: unknown,
 *   foundryAttackType?: "msak" | "rsak" | "mwak" | "rwak" | null,
 * }} params
 * @returns {{
 *   template: {
 *     type: string,
 *     size: string,
 *     width: string,
 *     height: string,
 *     count: string,
 *     contiguous: boolean,
 *     units: string,
 *   },
 *   affects: {
 *     count: string,
 *     type: string,
 *     choice: boolean,
 *     special: string,
 *   },
 * }}
 */
export function parseApproximateTargetInfo({ entries, foundryAttackType = null }) {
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

  if (foundryAttackType) {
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
 * Extract standard Foundry dnd5e conditions from `{@condition ...}` tags and conditionInflict tags in English text.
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

/**
 * Build native Foundry `ActiveEffect` definitions for detected standard conditions.
 * @param {{
 *   conditions: string[],
 *   canonicalKey: string,
 *   durationSeconds?: number | null,
 *   fallbackImg?: string,
 * }} params
 * @returns {Dnd5eActiveEffectData[]}
 */
export function buildConditionEffects({
  conditions,
  canonicalKey,
  durationSeconds = null,
  fallbackImg = DEFAULT_SPELL_IMG,
}) {
  return conditions.map((cond, idx) => {
    const label = `${cond[0].toUpperCase()}${cond.slice(1)}`;
    const icon = STANDARD_DND5E_CONDITIONS.has(cond)
      ? `systems/dnd5e/icons/svg/statuses/${cond}.svg`
      : fallbackImg;
    return {
      _id: deterministicFoundryId(`${canonicalKey}|cond-effect|${cond}`),
      name: label,
      img: icon,
      type: "base",
      origin: null,
      transfer: false,
      disabled: false,
      duration: {
        startTime: null,
        seconds: durationSeconds,
        combat: null,
        rounds: null,
        turns: null,
        startRound: null,
        startTurn: null,
      },
      changes: [],
      statuses: [cond],
      description: "",
      tint: "#ffffff",
      sort: idx * 10,
      flags: {},
      system: {},
    };
  });
}

/**
 * Compute an approximate suffix name for forked activities when an item/spell produces multiple variants.
 * @param {DamageBlock} block
 * @param {number} idx
 * @returns {string}
 */
function formatDamageBlockLabel(block, idx) {
  if (block.label) return block.label;
  const p = block.parts[0];
  if (!p) return idx > 0 ? `Variant ${idx + 1}` : "";
  const dieText = p.number && p.denomination
    ? `${p.number}d${p.denomination}`
    : (p.custom.enabled ? p.custom.formula : p.bonus);
  const dmgTypes = p.types.filter(t => STANDARD_DAMAGE_SET.has(t)).join("/");
  return [dieText, dmgTypes].filter(Boolean).join(" ").trim() || (idx > 0 ? `Variant ${idx + 1}` : "");
}

/**
 * Build a `save` activity from base params, save data, and an optional damage block.
 * @param {{
 *   id: string,
 *   sort: number,
 *   name?: string,
 *   activation: { type: string, value: number | null, condition: string, override?: boolean },
 *   spellSlot: boolean,
 *   saveAbility: string[],
 *   saveDc: { calculation: string, formula: string },
 *   damageBlock?: DamageBlock | null,
 *   effects?: Array<{ _id: string }>,
 *   uses?: { spent?: number, max?: string, recovery?: unknown[] },
 *   consumptionTargets?: Record<string, unknown>[],
 *   range?: { value?: string, units?: string, special?: string, override?: boolean },
 *   target?: Record<string, unknown>,
 * }} p
 * @returns {Dnd5eActivity}
 */
function createSaveActivity(p) {
  const act = createBaseActivity({
    id: p.id,
    type: "save",
    sort: p.sort,
    name: p.name ?? "",
    activation: p.activation,
    spellSlot: p.spellSlot,
    uses: p.uses,
    range: p.range,
    target: p.target,
  });
  if (p.consumptionTargets?.length) {
    act.consumption.targets = structuredClone(p.consumptionTargets);
  }
  act.save = {
    ability: p.saveAbility,
    dc: {
      calculation: p.saveDc.calculation,
      formula: p.saveDc.formula,
    },
  };
  act.damage = {
    onSave: p.damageBlock?.onSave ?? "none",
    parts: p.damageBlock ? structuredClone(p.damageBlock.parts) : [],
    ...(p.damageBlock?.allowCritical ? { critical: { allow: true } } : {}),
  };
  if (p.effects?.length) act.effects = structuredClone(p.effects);
  return act;
}

/**
 * Build an `attack` activity.
 * @param {{
 *   id: string,
 *   sort: number,
 *   name?: string,
 *   activation: { type: string, value: number | null, condition: string, override?: boolean },
 *   spellSlot: boolean,
 *   attackTypeValue: "melee" | "ranged",
 *   attackTypeClassification: "weapon" | "spell",
 *   attackAbility: string,
 *   attackBonus: string,
 *   attackFlat: boolean,
 *   damageBlock?: DamageBlock | null,
 *   effects?: Array<{ _id: string }>,
 *   uses?: { spent?: number, max?: string, recovery?: unknown[] },
 *   consumptionTargets?: Record<string, unknown>[],
 *   range?: { value?: string, units?: string, special?: string, override?: boolean },
 *   target?: Record<string, unknown>,
 * }} p
 * @returns {Dnd5eActivity}
 */
function createAttackActivity(p) {
  const act = createBaseActivity({
    id: p.id,
    type: "attack",
    sort: p.sort,
    name: p.name ?? "",
    activation: p.activation,
    spellSlot: p.spellSlot,
    uses: p.uses,
    range: p.range,
    target: p.target,
  });
  if (p.consumptionTargets?.length) {
    act.consumption.targets = structuredClone(p.consumptionTargets);
  }
  act.attack = {
    ability: p.attackAbility,
    bonus: p.attackBonus,
    critical: { threshold: null },
    flat: p.attackFlat,
    type: {
      value: p.attackTypeValue,
      classification: p.attackTypeClassification,
    },
  };
  act.damage = {
    critical: { bonus: "" },
    includeBase: false,
    parts: p.damageBlock ? structuredClone(p.damageBlock.parts) : [],
  };
  if (p.effects?.length) act.effects = structuredClone(p.effects);
  return act;
}

/**
 * Build a `heal` activity (`Bundle.js:87150`).
 * @param {{
 *   id: string,
 *   sort: number,
 *   name?: string,
 *   activation: { type: string, value: number | null, condition: string, override?: boolean },
 *   spellSlot: boolean,
 *   damageBlock: DamageBlock,
 *   effects?: Array<{ _id: string }>,
 *   uses?: { spent?: number, max?: string, recovery?: unknown[] },
 *   consumptionTargets?: Record<string, unknown>[],
 *   range?: { value?: string, units?: string, special?: string, override?: boolean },
 *   target?: Record<string, unknown>,
 * }} p
 * @returns {Dnd5eActivity}
 */
function createHealActivity(p) {
  const act = createBaseActivity({
    id: p.id,
    type: "heal",
    sort: p.sort,
    name: p.name ?? "",
    activation: p.activation,
    spellSlot: p.spellSlot,
    uses: p.uses,
    range: p.range,
    target: p.target,
  });
  if (p.consumptionTargets?.length) {
    act.consumption.targets = structuredClone(p.consumptionTargets);
  }
  const part = p.damageBlock.parts[0];
  act.healing = structuredClone(part);
  if (p.effects?.length) act.effects = structuredClone(p.effects);
  return act;
}

/**
 * Build a standalone `damage` activity (e.g. Magic Missile, conditional/ongoing damage riders).
 * @param {{
 *   id: string,
 *   sort: number,
 *   name?: string,
 *   activation: { type: string, value: number | null, condition: string, override?: boolean },
 *   spellSlot: boolean,
 *   damageBlock: DamageBlock,
 *   effects?: Array<{ _id: string }>,
 *   uses?: { spent?: number, max?: string, recovery?: unknown[] },
 *   consumptionTargets?: Record<string, unknown>[],
 *   range?: { value?: string, units?: string, special?: string, override?: boolean },
 *   target?: Record<string, unknown>,
 * }} p
 * @returns {Dnd5eActivity}
 */
function createDamageActivity(p) {
  const act = createBaseActivity({
    id: p.id,
    type: "damage",
    sort: p.sort,
    name: p.name ?? "",
    activation: p.activation,
    spellSlot: p.spellSlot,
    uses: p.uses,
    range: p.range,
    target: p.target,
  });
  if (p.consumptionTargets?.length) {
    act.consumption.targets = structuredClone(p.consumptionTargets);
  }
  act.damage = {
    critical: { allow: p.damageBlock.allowCritical },
    parts: structuredClone(p.damageBlock.parts),
  };
  if (p.effects?.length) act.effects = structuredClone(p.effects);
  return act;
}

/**
 * Coordinate Plutonium-style `ManagerActivityBuildersBase` activity construction, damage assignment,
 * activity forking (`Toll the Dead`, versatile weapons), and leftover uncategorized `damage` activities.
 * Ported directly from `ManagerActivityBuildersBase` (`Bundle.js:105083..105335`).
 * @param {{
 *   canonicalSeed: string,
 *   activation: { type: string, value: number | null, condition: string, override?: boolean },
 *   spellSlot: boolean,
 *   isSummonSpell?: boolean,
 *   attackMeta?: {
 *     isAttack: boolean,
 *     attackTypeValue: "melee" | "ranged",
 *     attackTypeClassification: "weapon" | "spell",
 *     attackAbility?: string,
 *     attackBonus?: string,
 *     attackFlat?: boolean,
 *   } | null,
 *   saveMeta?: {
 *     isFound: boolean,
 *     ability: string[],
 *     dc: { calculation: string, formula: string },
 *   } | null,
 *   damageBlocks: DamageBlock[],
 *   effectIds?: string[],
 *   uses?: { spent?: number, max?: string, recovery?: unknown[] },
 *   consumptionTargets?: Record<string, unknown>[],
 *   range?: { value?: string, units?: string, special?: string, override?: boolean },
 *   target?: Record<string, unknown>,
 * }} params
 * @returns {Record<string, Dnd5eActivity>}
 */
export function runActivityManager({
  canonicalSeed,
  activation,
  spellSlot,
  isSummonSpell = false,
  attackMeta = null,
  saveMeta = null,
  damageBlocks,
  effectIds = [],
  uses,
  consumptionTargets,
  range,
  target,
}) {
  const effRefs = effectIds.map(_id => ({ _id }));
  const healBlocks = damageBlocks.filter(b => b.activityType === "heal");
  const attackBlocks = damageBlocks.filter(b => b.activityType === "attack");
  const saveBlocks = damageBlocks.filter(b => b.activityType === "save");
  const explicitDamageBlocks = damageBlocks.filter(b => b.activityType === "damage");
  const uncategorizedBlocks = damageBlocks.filter(b => b.activityType === null);

  const hasAttackState = Boolean(attackMeta?.isAttack);
  const hasSaveState = Boolean(saveMeta?.isFound && saveMeta.ability.length > 0);
  const hasHealState = healBlocks.length > 0;
  const hasSummonState = isSummonSpell;

  /** @type {Dnd5eActivity[]} */
  const built = [];
  const nextId = (/** @type {string} */ tag) => deterministicFoundryId(`${canonicalSeed}|act|${tag}`);
  const consumeUncategorized = () => uncategorizedBlocks.splice(0, uncategorizedBlocks.length);

  /** @type {DamageBlock[]} */
  let assignedAttack = [...attackBlocks];
  /** @type {DamageBlock[]} */
  let assignedSave = [...saveBlocks];

  const damageAcceptingTypes = [];
  if (hasAttackState) damageAcceptingTypes.push("attack");
  if (hasSaveState) damageAcceptingTypes.push("save");

  if (damageAcceptingTypes.length === 1) {
    if (hasAttackState) assignedAttack.push(...consumeUncategorized());
    else if (hasSaveState) assignedSave.push(...consumeUncategorized());
  } else if (damageAcceptingTypes.length === 2 && uncategorizedBlocks.length > 0) {
    const attackHas = assignedAttack.length > 0;
    const saveHas = assignedSave.length > 0;
    if (attackHas && !saveHas) {
      assignedSave.push(...consumeUncategorized());
    } else if (!attackHas && saveHas) {
      assignedAttack.push(...consumeUncategorized());
    } else if (!attackHas && !saveHas) {
      const b0 = uncategorizedBlocks.shift();
      const b1 = uncategorizedBlocks.shift();
      if (b0) assignedAttack.push(b0);
      if (b1) assignedSave.push(b1);
    }
  }

  const totalBlockCount = damageBlocks.length;

  if (hasAttackState && attackMeta) {
    if (assignedAttack.length <= 1) {
      built.push(createAttackActivity({
        id: nextId("attack:0"),
        sort: (built.length + 1) * 100000,
        activation,
        spellSlot,
        attackTypeValue: attackMeta.attackTypeValue,
        attackTypeClassification: attackMeta.attackTypeClassification,
        attackAbility: attackMeta.attackAbility ?? (attackMeta.attackTypeClassification === "spell" ? "" : "str"),
        attackBonus: attackMeta.attackBonus ?? "",
        attackFlat: Boolean(attackMeta.attackFlat),
        damageBlock: assignedAttack[0] ?? null,
        effects: !hasSaveState ? effRefs : [],
        uses,
        consumptionTargets,
        range,
        target,
      }));
    } else {
      for (let i = 0; i < assignedAttack.length; i += 1) {
        const blk = assignedAttack[i];
        built.push(createAttackActivity({
          id: nextId(`attack:${i}`),
          sort: (built.length + 1) * 100000,
          name: totalBlockCount > 1 ? formatDamageBlockLabel(blk, i) : "",
          activation,
          spellSlot,
          attackTypeValue: attackMeta.attackTypeValue,
          attackTypeClassification: attackMeta.attackTypeClassification,
          attackAbility: attackMeta.attackAbility ?? (attackMeta.attackTypeClassification === "spell" ? "" : "str"),
          attackBonus: attackMeta.attackBonus ?? "",
          attackFlat: Boolean(attackMeta.attackFlat),
          damageBlock: blk,
          effects: i === 0 && !hasSaveState ? effRefs : [],
          uses,
          consumptionTargets,
          range,
          target,
        }));
      }
    }
  }

  if (hasSaveState && saveMeta) {
    if (assignedSave.length <= 1) {
      built.push(createSaveActivity({
        id: nextId("save:0"),
        sort: (built.length + 1) * 100000,
        activation,
        spellSlot,
        saveAbility: saveMeta.ability,
        saveDc: saveMeta.dc,
        damageBlock: assignedSave[0] ?? null,
        effects: effRefs,
        uses,
        consumptionTargets,
        range,
        target,
      }));
    } else {
      for (let i = 0; i < assignedSave.length; i += 1) {
        const blk = assignedSave[i];
        built.push(createSaveActivity({
          id: nextId(`save:${i}`),
          sort: (built.length + 1) * 100000,
          name: totalBlockCount > 1 ? formatDamageBlockLabel(blk, i) : "",
          activation,
          spellSlot,
          saveAbility: saveMeta.ability,
          saveDc: saveMeta.dc,
          damageBlock: blk,
          effects: i === 0 ? effRefs : [],
          uses,
          consumptionTargets,
          range,
          target,
        }));
      }
    }
  }

  for (let i = 0; i < healBlocks.length; i += 1) {
    built.push(createHealActivity({
      id: nextId(`heal:${i}`),
      sort: (built.length + 1) * 100000,
      name: healBlocks.length > 1 ? formatDamageBlockLabel(healBlocks[i], i) : "",
      activation,
      spellSlot,
      damageBlock: healBlocks[i],
      effects: !hasAttackState && !hasSaveState && i === 0 ? effRefs : [],
      uses,
      consumptionTargets,
      range,
      target,
    }));
  }

  if (hasSummonState && !hasAttackState && !hasSaveState && !hasHealState) {
    const sumAct = createBaseActivity({
      id: nextId("summon:0"),
      type: "summon",
      sort: (built.length + 1) * 100000,
      activation,
      spellSlot,
      uses,
      range,
      target,
    });
    if (consumptionTargets?.length) {
      sumAct.consumption.targets = structuredClone(consumptionTargets);
    }
    sumAct.profiles = [];
    sumAct.summon = { prompt: true };
    if (effRefs.length) sumAct.effects = structuredClone(effRefs);
    built.push(sumAct);
  }

  // Remaining uncategorized + explicit standalone `damage` blocks (`Bundle.js:105121`)
  const leftoverDamageBlocks = [...explicitDamageBlocks, ...uncategorizedBlocks];
  for (let i = 0; i < leftoverDamageBlocks.length; i += 1) {
    const blk = leftoverDamageBlocks[i];
    built.push(createDamageActivity({
      id: nextId(`damage:${i}`),
      sort: (built.length + 1) * 100000,
      name: totalBlockCount > 1 ? formatDamageBlockLabel(blk, i) : "",
      activation,
      spellSlot,
      damageBlock: blk,
      effects: built.length === 0 && i === 0 ? effRefs : [],
      uses,
      consumptionTargets,
      range,
      target,
    }));
  }

  if (!built.length) {
    const utilAct = createBaseActivity({
      id: nextId("utility:0"),
      type: "utility",
      sort: 100000,
      activation,
      spellSlot,
      uses,
      range,
      target,
    });
    if (consumptionTargets?.length) {
      utilAct.consumption.targets = structuredClone(consumptionTargets);
    }
    if (effRefs.length) utilAct.effects = structuredClone(effRefs);
    built.push(utilAct);
  }

  /** @type {Record<string, Dnd5eActivity>} */
  const out = {};
  for (const act of built) {
    out[act._id] = act;
  }
  return out;
}
