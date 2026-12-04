// @ts-check

import { conversionNotice } from "../conversion-notice.mjs";

/** @typedef {import('../../../../types/fiveetools.d.ts').RulesEdition} RulesEdition */
/** @typedef {import('../../../../types/foundry-dnd5e.d.ts').ConversionNotice} ConversionNotice */
/** @typedef {import('../../../../types/foundry-dnd5e.d.ts').Dnd5eActivity} Dnd5eActivity */
/** @typedef {import('../../../../types/foundry-dnd5e.d.ts').Dnd5eDamagePart} Dnd5eDamagePart */

const IMAGE_EXT_RE = /\.(?:webp|png|jpe?g|svg|gif|avif|webm)$/i;
const EXTERNAL_URL_RE = /^(?:https?:)?\/\//i;
const PLUTONIUM_MEDIA_RE = /(?:^|\/)modules\/plutonium(?:-cn)?\//i;
const PATH_TRAVERSAL_RE = /(?:^|\/)\.\.(?:\/|$)/;
const KNOWN_BROKEN_UPSTREAM_ICON_RE = /^icons\/(?:commodities\/treasure\/broach-|magic\/air\/angel-winged-humanoid-blue\.webp$|magic\/nature\/(?:explosion-flame-blue|vines-throned-entwined-glow-green)\.webp$|creatures\/abilities\/fish-man-eye-green\.webp$)/i;

/**
 * Exact 13 valid Foundry V13 `brooch-*.webp` filenames in `icons/commodities/treasure/`.
 * Used by `repairUpstreamIconPath` so upstream `broach-*` typos are repaired ONLY when the real brooch exists.
 */
const VALID_CORE_BROOCH_FILENAMES = Object.freeze(
  new Set([
    "brooch-crown-gold.webp",
    "brooch-eye-silver-teal.webp",
    "brooch-gold-eye-green.webp",
    "brooch-gold-green.webp",
    "brooch-gold-ruby.webp",
    "brooch-jewel-gold-blue.webp",
    "brooch-jeweled-green.webp",
    "brooch-jeweled-pink.webp",
    "brooch-lightning-gold.webp",
    "brooch-pink-orbs.webp",
    "brooch-shield-grey.webp",
    "brooch-skull-dagger-grey.webp",
    "brooch-spiral-blue.webp",
  ]),
);

/**
 * Exact upstream 5etools `foundry*.json` core-icon directory/spelling typos mapped to their real Foundry V13 counterparts.
 * @type {Readonly<Record<string, string>>}
 */
export const UPSTREAM_ICON_TYPO_REPAIRS = Object.freeze({
  "icons/magic/air/angel-winged-humanoid-blue.webp": "icons/magic/holy/angel-winged-humanoid-blue.webp",
  "icons/magic/nature/explosion-flame-blue.webp": "icons/magic/fire/explosion-flame-blue.webp",
  "icons/magic/nature/vines-throned-entwined-glow-green.webp": "icons/magic/nature/vines-thorned-entwined-glow-green.webp",
  "icons/creatures/abilities/fish-man-eye-green.webp": "icons/creatures/fish/fish-man-eye-green.webp",
});

/**
 * Repair known upstream 5etools `foundry*.json` icon typos (`broach-*` -> `brooch-*` when the target brooch exists in
 * Foundry V13 core icons, plus the 4 misplaced magic/creature paths) while leaving unknown or unfixable paths intact.
 * @param {unknown} rawPath
 * @returns {string}
 */
export function repairUpstreamIconPath(rawPath) {
  if (typeof rawPath !== "string") return "";
  const trimmed = rawPath.trim();
  if (!trimmed) return "";

  const qIdx = trimmed.search(/[?#]/);
  const basePath = qIdx === -1 ? trimmed : trimmed.slice(0, qIdx);
  const suffix = qIdx === -1 ? "" : trimmed.slice(qIdx);
  const lowerBase = basePath.toLowerCase();

  const directRepair = UPSTREAM_ICON_TYPO_REPAIRS[lowerBase];
  if (directRepair) {
    return `${directRepair}${suffix}`;
  }

  const broachPrefix = "icons/commodities/treasure/broach-";
  if (lowerBase.startsWith(broachPrefix)) {
    const candidateFile = `brooch-${lowerBase.slice(broachPrefix.length)}`;
    if (VALID_CORE_BROOCH_FILENAMES.has(candidateFile)) {
      return `icons/commodities/treasure/${candidateFile}${suffix}`;
    }
  }

  return trimmed;
}

/**
 * Lightweight runtime icon path guard (rejects empty strings, external URLs, Plutonium media paths,
 * `..` path traversal, non-image paths, and known broken upstream core-icon typos; full 6,563-file
 * Foundry manifest verification lives offline in `tools/lib/core-icons.mjs`).
 * @param {unknown} path
 * @returns {boolean}
 */
export function isValidFoundryIconPath(path) {
  if (typeof path !== "string") return false;
  const trimmed = path.trim();
  if (
    !trimmed
    || EXTERNAL_URL_RE.test(trimmed)
    || PLUTONIUM_MEDIA_RE.test(trimmed)
    || PATH_TRAVERSAL_RE.test(trimmed)
    || KNOWN_BROKEN_UPSTREAM_ICON_RE.test(trimmed)
  ) {
    return false;
  }
  const cleanPath = trimmed.split(/[?#]/, 1)[0] ?? "";
  return IMAGE_EXT_RE.test(cleanPath);
}

/**
 * Map the world's `dnd5e` `rulesVersion` setting (`"modern"` / `"legacy"`) to the rules edition it plays.
 * Other values (missing system, unknown choice) have no preferred edition.
 * @param {unknown} rulesVersion
 * @returns {RulesEdition | null}
 */
export function rulesEditionForDnd5eRulesVersion(rulesVersion) {
  if (rulesVersion === "modern") return "2024";
  if (rulesVersion === "legacy") return "2014";
  return null;
}

/** Valid actor sizes in `dnd5e` `5.3.x` (`CONFIG.DND5E.actorSizes`, Rule 50). */
export const VALID_ACTOR_SIZES = Object.freeze(new Set(["tiny", "sm", "med", "lg", "huge", "grg"]));

/** Valid standard `dnd5e` `5.3.x` damage types (Rule 3). */
export const VALID_DAMAGE_TYPES = Object.freeze(
  new Set([
    "acid",
    "bludgeoning",
    "cold",
    "fire",
    "force",
    "lightning",
    "necrotic",
    "piercing",
    "poison",
    "psychic",
    "radiant",
    "slashing",
    "thunder",
  ]),
);

/** Valid healing types in `dnd5e` `5.3.x`. */
export const VALID_HEALING_TYPES = Object.freeze(new Set(["healing", "temphp"]));

/** Valid activity consumption target types in `dnd5e` `5.3.x` (`CONFIG.DND5E.activityConsumptionTypes`). */
export const VALID_CONSUMPTION_TYPES = Object.freeze(
  new Set(["activityUses", "itemUses", "material", "hitDice", "spellSlots", "attribute"]),
);

/**
 * Canonical `owner.scale` pairs defined by official `dnd5e` 2014 & 2024 classes, subclasses, and species
 * (exported from Foundry V13 + `dnd5e` 5.3.3, cleaned of empty suffixes, plus 2014 SRD scale identifiers).
 */
export const CORE_SCALE_DEFS = Object.freeze(
  new Set([
    "arcane-trickster.max-prepared",
    "arcane-trickster.spelllevel",
    "artificer.infused",
    "barbarian.brutal-critical",
    "barbarian.brutal-strike",
    "barbarian.mastery",
    "barbarian.rage-damage",
    "barbarian.rages",
    "bard.cantrips",
    "bard.cantrips-known",
    "bard.inspiration",
    "bard.max-prepared",
    "bard.song-of-rest",
    "bard.spelllevel",
    "bard.spells-known",
    "battle-master.superiority",
    "channel-divinity-cleric.spark",
    "channel-divinity.spark",
    "cleric.cantrips",
    "cleric.cantrips-known",
    "cleric.channel-divinity",
    "cleric.destroy-undead",
    "cleric.max-prepared",
    "cleric.spelllevel",
    "divine-strike.damage",
    "dragonborn.breath",
    "dragonborn.breath-weapon",
    "dread-ambusher.damage",
    "dreadful-strikes.damage",
    "druid.cantrips",
    "druid.cantrips-known",
    "druid.max-prepared",
    "druid.spelllevel",
    "druid.wild-shape",
    "druid.wild-shape-cr",
    "druid.wild-shape-uses",
    "eldritch-knight.cantrips",
    "eldritch-knight.max-prepared",
    "eldritch-knight.spelllevel",
    "fey.dreadful-strike",
    "fighter.action-surge",
    "fighter.indomitable",
    "fighter.mastery",
    "fighter.second-wind",
    "foe-slayer.damage",
    "gloom.dreadful-strike",
    "land.lands-aid",
    "lands-aid.damage",
    "monk.die",
    "monk.focus",
    "monk.ki-points",
    "monk.martial-arts",
    "monk.unarmored-movement",
    "paladin.aura",
    "paladin.aura-radius",
    "paladin.channel-divinity",
    "paladin.max-prepared",
    "paladin.spelllevel",
    "primal-strike.damage",
    "psi-warrior.die",
    "psi-warrior.psionic-energy",
    "ranger.favored-enemy",
    "ranger.mark",
    "ranger.max-prepared",
    "ranger.spells-known",
    "rogue.sneak-attack",
    "sea.wrath-range",
    "sorcerer.cantrips",
    "sorcerer.cantrips-known",
    "sorcerer.max-prepared",
    "sorcerer.points",
    "sorcerer.sorcery-points",
    "sorcerer.spelllevel",
    "sorcerer.spells-known",
    "soulknife.die",
    "soulknife.psionic-energy",
    "starry-form.damage",
    "stars.die",
    "trickster.max-prepared",
    "warlock.cantrips",
    "warlock.cantrips-known",
    "warlock.invocations-known",
    "warlock.max-prepared",
    "warlock.spelllevel",
    "warlock.spells-known",
    "warrior-of-the-gods.pool",
    "wild-shape.known-forms",
    "wizard.cantrips",
    "wizard.cantrips-known",
    "wizard.max-prepared",
    "wizard.spelllevel",
    "wrath-of-the-sea.range",
  ]),
);

/** Chinese damage / healing type synonyms -> `dnd5e` English keys (Rule 3). */
export const ZH_DAMAGE_TYPE_MAP = Object.freeze({
  "强酸": "acid",
  "酸": "acid",
  "酸蚀": "acid",
  "钝击": "bludgeoning",
  "寒冷": "cold",
  "冷冻": "cold",
  "冰冷": "cold",
  "火焰": "fire",
  "火": "fire",
  "力场": "force",
  "闪电": "lightning",
  "暗蚀": "necrotic",
  "黯蚀": "necrotic",
  "死灵": "necrotic",
  "穿刺": "piercing",
  "毒素": "poison",
  "毒药": "poison",
  "毒": "poison",
  "心灵": "psychic",
  "精神": "psychic",
  "光耀": "radiant",
  "光辉": "radiant",
  "挥砍": "slashing",
  "雷鸣": "thunder",
  "治疗": "healing",
  "生命值": "healing",
  "临时生命值": "temphp",
  "临时生命": "temphp",
});

/** Common English typo / Chinese damage type normalizer (Rule 3). */
const DAMAGE_TYPE_TYPO_MAP = Object.freeze({
  ...ZH_DAMAGE_TYPE_MAP,
  bludegoning: "bludgeoning",
  lighting: "lightning",
});

/** Chinese standard condition labels -> `dnd5e` English status IDs (Rule 5). */
export const ZH_CONDITION_MAP = Object.freeze({
  "目盲": "blinded",
  "魅惑": "charmed",
  "耳聋": "deafened",
  "力竭": "exhaustion",
  "恐慌": "frightened",
  "恐惧": "frightened",
  "擒抱": "grappled",
  "受擒": "grappled",
  "失能": "incapacitated",
  "隐形": "invisible",
  "麻痹": "paralyzed",
  "石化": "petrified",
  "中毒": "poisoned",
  "倒地": "prone",
  "击倒": "prone",
  "束缚": "restrained",
  "震慑": "stunned",
  "昏迷": "unconscious",
});

/** Chinese ability labels -> `dnd5e` 3-letter ability codes. */
export const ZH_ABILITY_MAP = Object.freeze({
  "力量": "str",
  "敏捷": "dex",
  "体质": "con",
  "智力": "int",
  "感知": "wis",
  "魅力": "cha",
});

/** Chinese sense labels -> `dnd5e` `attributes.senses.ranges` keys. */
export const ZH_SENSE_MAP = Object.freeze({
  "盲视": "blindsight",
  "黑暗视觉": "darkvision",
  "震颤感知": "tremorsense",
  "颤动感知": "tremorsense",
  "真实视觉": "truesight",
});

/** Chinese language labels -> `dnd5e` `traits.languages` keys. */
export const ZH_LANGUAGE_MAP = Object.freeze({
  "通用语": "common",
  "通用手语": "sign",
  "龙语": "draconic",
  "矮人语": "dwarvish",
  "精灵语": "elvish",
  "巨人语": "giant",
  "侏儒语": "gnomish",
  "地精语": "goblin",
  "半身人语": "halfling",
  "兽人语": "orc",
  "深渊语": "abyssal",
  "天界语": "celestial",
  "深潜语": "deep",
  "炼狱语": "infernal",
  "原初语": "primordial",
  "水族语": "aquan",
  "气族语": "auran",
  "火族语": "ignan",
  "土族语": "terran",
  "木族语": "sylvan",
  "妖精语": "sylvan",
  "精类语": "sylvan",
  "地底通用语": "undercommon",
  "德鲁伊语": "druidic",
  "盗贼黑话": "cant",
  "阿兰寇拉语": "aarakocra",
  "阿拉科克拉语": "aarakocra",
  "鹰人语": "aarakocra",
  "吉斯语": "gith",
  "鬣狗语": "gnoll",
  "豺狼人语": "gnoll",
});

const ROLL_FN_RE = /(?<![A-Za-z_])(?:floor|ceil|round|min|max|abs|trunc|sign)\s*\(/gi;
const DOUBLE_LEVEL_RE = /\(\s*@details\.level\s*\+\s*@attributes\.spell\.level\s*\)|@details\.level\s*\+\s*@attributes\.spell\.level\b/g;
const UNSUPPORTED_COND_FN_RE = /(?<![A-Za-z_])(?:if|gte|lte|gt|lt|eq|ne)\s*\(/i;
const ABILITY_SAVE_OBJ_RE = /@abilities\.(str|dex|con|int|wis|cha)\.save(?![.\w])/gi;
const LEGACY_SENSE_KEY_RE = /^(?:system\.)?attributes\.senses\.(blindsight|darkvision|tremorsense|truesight)$/i;

/**
 * Normalize a damage or healing type token into a canonical `dnd5e` English identifier when recognized.
 * @param {unknown} raw
 * @returns {string}
 */
export function normalizeDamageTypeToken(raw) {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (!trimmed) return "";
  const lower = trimmed.toLowerCase();
  return DAMAGE_TYPE_TYPO_MAP[/** @type {keyof typeof DAMAGE_TYPE_TYPO_MAP} */ (trimmed)]
    ?? DAMAGE_TYPE_TYPO_MAP[/** @type {keyof typeof DAMAGE_TYPE_TYPO_MAP} */ (lower)]
    ?? lower;
}

/**
 * Detect whether `formula` contains an unparenthesized function call used directly as a dice count
 * (e.g. `floor((@details.level + 1) / 6)d8`, Rule 45).
 * @param {string} formula
 * @returns {boolean}
 */
export function hasBareFunctionDice(formula) {
  if (typeof formula !== "string" || !formula.includes("(")) return false;
  ROLL_FN_RE.lastIndex = 0;
  for (const match of formula.matchAll(ROLL_FN_RE)) {
    const openIdx = (match.index ?? 0) + match[0].length - 1;
    let depth = 0;
    let cursor = openIdx;
    while (cursor < formula.length) {
      const ch = formula[cursor];
      if (ch === "(") depth += 1;
      else if (ch === ")") {
        depth -= 1;
        if (depth === 0) break;
      }
      cursor += 1;
    }
    if (depth === 0 && /^[dD]\d/.test(formula.slice(cursor + 1))) {
      return true;
    }
  }
  return false;
}

/**
 * Wrap any bare function call used as a dice count (`floor(...)d8` -> `(floor(...))d8`, Rule 45).
 * Idempotent: already-wrapped `(floor(...))d8` has `)` after the inner `)`, so it is left unchanged.
 * @param {string} formula
 * @returns {string}
 */
export function wrapBareFunctionDice(formula) {
  if (typeof formula !== "string" || !formula.includes("(")) return formula;
  let current = formula;
  for (let pass = 0; pass < 4; pass += 1) {
    let changed = false;
    ROLL_FN_RE.lastIndex = 0;
    for (const match of current.matchAll(ROLL_FN_RE)) {
      const fnStart = match.index ?? 0;
      const openIdx = fnStart + match[0].length - 1;
      let depth = 0;
      let closeIdx = openIdx;
      while (closeIdx < current.length) {
        const ch = current[closeIdx];
        if (ch === "(") depth += 1;
        else if (ch === ")") {
          depth -= 1;
          if (depth === 0) break;
        }
        closeIdx += 1;
      }
      if (depth === 0 && /^[dD]\d/.test(current.slice(closeIdx + 1))) {
        current = `${current.slice(0, fnStart)}(${current.slice(fnStart, closeIdx + 1)})${current.slice(closeIdx + 1)}`;
        changed = true;
        break;
      }
    }
    if (!changed) break;
  }
  return current;
}

/**
 * Sanitize a `dnd5e` `5.3.3` Roll / attribute formula string:
 * - `@attributes.spelldc` -> `@attributes.spell.dc` (Rule 38)
 * - `@abilities.<abl>.save` -> `@abilities.<abl>.save.value` (Rule 47)
 * - `fn(...)dN` -> `(fn(...))dN` (Rule 45)
 * - `@item.level` on non-spell items -> `@flags.dnd5e.summon.level` (for summons/creatures, Rule 46) or warns (Rule 44)
 * - Warns on unsupported Foundry Roll conditional functions `if(...)`, `gte(...)`, etc. (Rule 41)
 * @param {string} rawFormula
 * @param {{
 *   isSpell?: boolean,
 *   isCreature?: boolean,
 *   allowItemLevel?: boolean,
 *   warnings?: ConversionNotice[],
 *   contextLabel?: string,
 * }} [options]
 * @returns {string}
 */
export function normalizeDnd5eFormula(rawFormula, options = {}) {
  if (typeof rawFormula !== "string" || !rawFormula) return "";
  const {
    isSpell = true,
    isCreature = false,
    allowItemLevel = false,
    warnings,
    contextLabel = "formula",
  } = options;

  let out = rawFormula;

  if (out.includes("@srd5e.")) {
    out = out
      .replace(/\(\s*@srd5e\.name\.[a-zA-Z0-9_-]+\s*\*\s*([^()]+?)\s*\)/g, "$1")
      .replace(/@srd5e\.name\.[a-zA-Z0-9_-]+\s*\*\s*/g, "")
      .replace(/@srd5e\.name\.[a-zA-Z0-9_-]+\b/g, "1")
      .replace(/@srd5e\.userchar\.abilities\.(str|dex|con|int|wis|cha)\.mod\b/gi, (_, abl) => `@abilities.${String(abl).toLowerCase()}.mod`)
      .replace(/@srd5e\.userchar\.(?:prof|pb)\b/gi, "@prof")
      .replace(
        /@srd5e\.userchar\.classes\.([a-zA-Z0-9_-]+)\.levels\b/gi,
        (_, cls) => (isCreature ? "@flags.dnd5e.summon.level" : `@classes.${String(cls).toLowerCase()}.levels`),
      )
      .replace(/@srd5e\.[a-zA-Z0-9_.-]+/g, "0");
    warnings?.push(conversionNotice("formula-srd5e-rewritten", { context: contextLabel }));
  }

  if (out.includes("@attributes.spelldc")) {
    out = out.replace(/@attributes\.spelldc\b/g, "@attributes.spell.dc");
    warnings?.push(conversionNotice("formula-spelldc-rewritten", { context: contextLabel }));
  }
  if (out.includes("@attributes.spellmod")) {
    out = out.replace(/@attributes\.spellmod\b/g, "@attributes.spell.mod");
  }

  if (DOUBLE_LEVEL_RE.test(out)) {
    DOUBLE_LEVEL_RE.lastIndex = 0;
    const levelVar = isCreature ? "@attributes.spell.level" : "@details.level";
    out = out.replace(DOUBLE_LEVEL_RE, levelVar);
    warnings?.push(conversionNotice("formula-double-level-rewritten", { replacement: levelVar, context: contextLabel }));
  }

  if (ABILITY_SAVE_OBJ_RE.test(out)) {
    ABILITY_SAVE_OBJ_RE.lastIndex = 0;
    out = out.replace(ABILITY_SAVE_OBJ_RE, "@abilities.$1.save.value");
    warnings?.push(conversionNotice("formula-ability-save-rewritten", { context: contextLabel }));
  }

  if (hasBareFunctionDice(out)) {
    out = wrapBareFunctionDice(out);
    warnings?.push(conversionNotice("formula-function-dice-wrapped", { context: contextLabel }));
  }

  if (!isSpell && !allowItemLevel && /@item\.level\b/.test(out)) {
    const replacement = isCreature ? "@flags.dnd5e.summon.level" : "1";
    out = out.replace(/@item\.level\b/g, replacement);
    warnings?.push(conversionNotice("formula-item-level-replaced", { replacement, context: contextLabel }));
  }

  if (UNSUPPORTED_COND_FN_RE.test(out) && /[@\d]/.test(out) && !/<[a-z]/i.test(out)) {
    warnings?.push(conversionNotice("formula-conditional-unsupported", { formula: out.slice(0, 60), context: contextLabel }));
  }

  return out;
}

/**
 * Normalize an `ActiveEffect` change key to `dnd5e` `5.3.3` paths (Rule 23: `attributes.senses.ranges.<sense>`).
 * @param {string} rawKey
 * @param {ConversionNotice[]} [warnings]
 * @returns {string}
 */
export function normalizeActiveEffectChangeKey(rawKey, warnings) {
  if (typeof rawKey !== "string") return "";
  const trimmed = rawKey.trim();
  const senseMatch = LEGACY_SENSE_KEY_RE.exec(trimmed);
  if (senseMatch) {
    const normalized = `system.attributes.senses.ranges.${senseMatch[1].toLowerCase()}`;
    warnings?.push(conversionNotice("effect-sense-key-migrated", { key: trimmed, normalized }));
    return normalized;
  }
  return trimmed;
}

/**
 * Map a symbolic or human-readable class resource name to its edition-appropriate `dnd5e` `5.3.x` feature `identifier`
 * without hardcoding third-party compendium names (strictly isolating 2014 `"ki"` vs 2024 `"monks-focus"`, Rules 13 & 54).
 * @param {unknown} rawTarget
 * @param {RulesEdition} [rulesEdition]
 * @returns {string}
 */
export function resolveCanonicalResourceIdentifier(rawTarget, rulesEdition = "unknown") {
  let rawName = "";
  if (typeof rawTarget === "string") {
    rawName = rawTarget.trim();
  } else if (rawTarget && typeof rawTarget === "object" && !Array.isArray(rawTarget)) {
    const obj = /** @type {Record<string, unknown>} */ (rawTarget);
    if (obj.consumes && typeof obj.consumes === "object" && !Array.isArray(obj.consumes)) {
      const cName = /** @type {Record<string, unknown>} */ (obj.consumes).name;
      if (typeof cName === "string") rawName = cName.trim();
    } else if (typeof obj.uid === "string") {
      rawName = obj.uid.split("|")[0]?.trim() ?? "";
    } else if (typeof obj.identifier === "string") {
      rawName = obj.identifier.trim();
    } else if (typeof obj.target === "string") {
      rawName = obj.target.trim();
    }
  }

  if (!rawName) return "";
  if (/^[A-Za-z0-9]{16}$/.test(rawName)) return rawName;

  const folded = rawName
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9\u4e00-\u9fff]+/g, "-")
    .replace(/^-+|-+$/g, "");

  if (folded === "ki" || folded === "ki-point" || folded === "ki-points" || folded === "气") {
    return rulesEdition === "2024" ? "monks-focus" : "ki";
  }
  if (
    folded === "monks-focus"
    || folded === "focus-point"
    || folded === "focus-points"
    || folded === "武僧专注"
    || folded === "武僧武功"
    || folded === "专注点"
    || folded === "功力"
  ) {
    return rulesEdition === "2014" ? "ki" : "monks-focus";
  }
  if (
    folded === "channel-divinity"
    || folded === "channel-divinity-cleric"
    || folded === "channel-divinity-paladin"
    || folded === "引导神力"
  ) {
    return "channel-divinity";
  }
  if (folded === "bardic-inspiration" || folded === "诗人激励" || folded === "吟游诗人激励") {
    return "bardic-inspiration";
  }
  if (folded === "sorcery-point" || folded === "sorcery-points" || folded === "font-of-magic" || folded === "术法点" || folded === "魔力泉源") {
    return "font-of-magic";
  }
  if (folded === "superiority-die" || folded === "superiority-dice" || folded === "combat-superiority" || folded === "卓越骰" || folded === "战斗卓越") {
    return "combat-superiority";
  }
  if (folded === "soul-trinket" || folded === "soul-trinkets" || folded === "tokens-of-the-departed") {
    return "tokens-of-the-departed";
  }
  if (folded === "rage" || folded === "rages" || folded === "狂暴") {
    return "rage";
  }
  if (folded === "wild-shape" || folded === "荒野变形") {
    return "wild-shape";
  }
  if (folded === "lay-on-hands" || folded === "圣疗") {
    return "lay-on-hands";
  }
  if (folded === "psionic-energy" || folded === "psionic-power" || folded === "灵能能量") {
    return "psionic-energy";
  }

  return /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(folded) ? folded : rawName;
}

/**
 * Normalize and deduplicate `activity.consumption.targets` according to `dnd5e` `5.3.3` rules:
 * - Resolves object/symbolic cross-item `itemUses` targets by edition (Rules 13, 54)
 * - Rewrites `spellSlots` `"pact"` -> `{ type: "attribute", target: "spells.pact.value" }` (Rule 39)
 * - Clears invalid cross-activity `activityUses` `target` (Rule 52)
 * - Merges duplicate `(type, target)` entries on the same activity so the second never overwrites the first (Rule 49)
 * @param {unknown[]} rawTargets
 * @param {{
 *   activityId?: string,
 *   rulesEdition?: RulesEdition,
 *   isSpell?: boolean,
 *   isCreature?: boolean,
 *   warnings?: ConversionNotice[],
 * }} [options]
 * @returns {Record<string, unknown>[]}
 */
export function normalizeConsumptionTargets(rawTargets, options = {}) {
  if (!Array.isArray(rawTargets) || rawTargets.length === 0) return [];
  const {
    activityId = "",
    rulesEdition = "unknown",
    isSpell = false,
    isCreature = false,
    warnings,
  } = options;

  /** @type {Map<string, Record<string, unknown>>} */
  const deduped = new Map();
  /** @type {Record<string, unknown>[]} */
  const passthrough = [];

  for (const rawEntry of rawTargets) {
    if (!rawEntry || typeof rawEntry !== "object" || Array.isArray(rawEntry)) continue;
    const entry = /** @type {Record<string, unknown>} */ (structuredClone(rawEntry));

    let type = typeof entry.type === "string" ? entry.type.trim() : "itemUses";
    let target = "";
    if (type === "itemUses") {
      target = resolveCanonicalResourceIdentifier(entry.target, rulesEdition);
    } else if (typeof entry.target === "string") {
      target = entry.target.trim();
    } else if (typeof entry.target === "number") {
      target = String(entry.target);
    }

    // Rule 39: Pact Magic slots must be consumed via attribute `spells.pact.value`, not `spellSlots`
    if (type === "spellSlots") {
      const lowerTarget = target.toLowerCase();
      if (lowerTarget === "pact" || lowerTarget === "spells.pact" || lowerTarget === "spells.pact.value") {
        type = "attribute";
        target = "spells.pact.value";
        warnings?.push(conversionNotice("consumption-pact-slot-rewritten"));
      } else if (!/^[1-9]$/.test(target)) {
        const clamped = Number.parseInt(target, 10);
        const safeSlot = Number.isFinite(clamped) && clamped >= 1 && clamped <= 9 ? String(clamped) : "1";
        warnings?.push(conversionNotice("consumption-spell-slot-normalized", { target, slot: safeSlot }));
        target = safeSlot;
      }
    }

    // Rule 52: `activityUses` in dnd5e 5.3.3 only ever deducts the owning activity's own uses
    if (type === "activityUses" && target && target !== activityId) {
      warnings?.push(conversionNotice("consumption-cross-activity-cleared", { target }));
      target = "";
    }

    const rawVal = entry.value !== undefined && entry.value !== null ? String(entry.value).trim() : "1";
    const value = normalizeDnd5eFormula(rawVal || "1", {
      isSpell,
      isCreature,
      warnings,
      contextLabel: "consumption.value",
    });

    const rawScale = entry.scaling && typeof entry.scaling === "object" && !Array.isArray(entry.scaling)
      ? /** @type {Record<string, unknown>} */ (entry.scaling)
      : {};
    const scaleMode = typeof rawScale.mode === "string" ? rawScale.mode.trim() : "";
    const scaleFormula = rawScale.formula !== undefined && rawScale.formula !== null
      ? normalizeDnd5eFormula(String(rawScale.formula).trim(), {
          isSpell,
          isCreature,
          warnings,
          contextLabel: "consumption.scaling.formula",
        })
      : "";

    /** @type {Record<string, unknown>} */
    const normalized = {
      type,
      target,
      value,
      scaling: {
        mode: scaleMode,
        ...(scaleFormula ? { formula: scaleFormula } : { formula: "" }),
      },
    };

    // Rule 49: Merge duplicate (type, target) entries on the same activity
    if (VALID_CONSUMPTION_TYPES.has(type)) {
      const mergeKey = `${type}|${target}`;
      const prev = deduped.get(mergeKey);
      if (!prev) {
        deduped.set(mergeKey, normalized);
      } else {
        const prevNum = Number(prev.value);
        const curNum = Number(normalized.value);
        if (Number.isFinite(prevNum) && Number.isFinite(curNum)) {
          prev.value = String(prevNum + curNum);
        } else if (prev.value === "0" || !prev.value) {
          prev.value = normalized.value;
        } else if (normalized.value && normalized.value !== "0") {
          prev.value = `${prev.value} + ${normalized.value}`;
        }
        const prevScale = /** @type {{ mode?: string, formula?: string }} */ (prev.scaling ?? {});
        const curScale = /** @type {{ mode?: string, formula?: string }} */ (normalized.scaling ?? {});
        if (!prevScale.mode && curScale.mode) {
          prev.scaling = { ...curScale };
        }
        warnings?.push(conversionNotice("consumption-target-merged", { type, target: target || "self", activity: activityId || "unnamed" }));
      }
    } else {
      passthrough.push(normalized);
    }
  }

  return [...deduped.values(), ...passthrough];
}

/**
 * Sanitize innate / at-will spell activities for `dnd5e` `5.3.3` (Rule 55 + innate scaling guard):
 * - Disables `consumption.spellSlot` and `consumption.scaling.allowed` (prevents `getSpellSlotKey` TypeError)
 * - Clears `scaling.mode` on `consumption.targets`
 * - Clears `damage.parts[*].scaling` and `healing.scaling` on `innate` spells and leveled (`level > 0`) `atwill` spells
 *   (preserving caster-level cantrip scaling on `level === 0` `atwill` cantrips per Rule 10)
 * - Ensures limited-use innate spells (`uses.max` non-empty) consume `itemUses` on primary activities (Rule 8)
 * @param {{
 *   level?: number,
 *   method?: string,
 *   uses?: { max?: string },
 *   activities?: Record<string, Dnd5eActivity>,
 * }} spellSystem
 * @param {ConversionNotice[]} [warnings]
 * @returns {number} Number of activities adjusted
 */
export function sanitizeInnateSpellActivities(spellSystem, warnings) {
  if (!spellSystem || typeof spellSystem !== "object") return 0;
  const method = spellSystem.method;
  if (method !== "innate" && method !== "atwill") return 0;

  const isInnate = method === "innate";
  const isLeveled = (spellSystem.level ?? 0) > 0;
  const clearDamageScaling = isInnate || isLeveled;
  const hasLimitedUses = Boolean(spellSystem.uses?.max && String(spellSystem.uses.max).trim() && String(spellSystem.uses.max).trim() !== "0");
  const activities = spellSystem.activities ?? {};
  const actList = Object.values(activities);
  let adjusted = 0;

  for (let idx = 0; idx < actList.length; idx += 1) {
    const act = actList[idx];
    if (!act || typeof act !== "object") continue;
    let touched = false;

    if (act.consumption) {
      if (act.consumption.spellSlot) {
        act.consumption.spellSlot = false;
        touched = true;
      }
      if (act.consumption.scaling?.allowed || act.consumption.scaling?.max) {
        act.consumption.scaling = { allowed: false, max: "" };
        touched = true;
      }
      if (Array.isArray(act.consumption.targets)) {
        for (const t of act.consumption.targets) {
          if (t && typeof t === "object" && t.scaling && typeof t.scaling === "object") {
            const sc = /** @type {Record<string, unknown>} */ (t.scaling);
            if (sc.mode || sc.formula) {
              t.scaling = { mode: "", formula: "" };
              touched = true;
            }
          }
        }
      }
    }

    if (clearDamageScaling) {
      if (act.damage?.parts) {
        for (const part of act.damage.parts) {
          if (part?.scaling && (part.scaling.mode || part.scaling.number !== null || part.scaling.formula)) {
            part.scaling = { mode: "", number: null, formula: "" };
            touched = true;
          }
        }
      }
      if (act.healing?.scaling && (act.healing.scaling.mode || act.healing.scaling.number !== null || act.healing.scaling.formula)) {
        act.healing.scaling = { mode: "", number: null, formula: "" };
        touched = true;
      }
    }

    const isPrimaryAct = act.activation?.type !== "" || actList.length === 1;
    if (hasLimitedUses && isPrimaryAct) {
      const targets = act.consumption?.targets ?? [];
      const hasUsesTarget = targets.some(t => t?.type === "itemUses" || t?.type === "activityUses");
      if (!hasUsesTarget && act.consumption) {
        act.consumption.targets = [
          ...targets,
          { type: "itemUses", target: "", value: "1", scaling: { mode: "", formula: "" } },
        ];
        touched = true;
      }
    }

    if (touched) adjusted += 1;
  }

  if (adjusted > 0 && warnings) {
    // Silent normal adaptation unless caller wants telemetry; do not spam warnings on normal NPC spell embedding
  }
  return adjusted;
}

/**
 * Enforce explicit `otherActivityId` on all `attack` activities of an item (Rule 4 & `fvtt512.no_auto_other`):
 * - Links `attack.otherActivityId = save._id` ONLY when `unconditionalOnHitSave` is true and there is a single `save` activity
 *   (or when a single hidden `automationOnly` rider exists, or when explicitly set to a valid sibling activity in `sideData`).
 * - Sets `attack.otherActivityId = "none"` on all other attacks so Midi-QOL never guesses conditional saves/riders.
 * @param {Record<string, Dnd5eActivity>} activities
 * @param {{
 *   unconditionalOnHitSave?: boolean,
 *   warnings?: ConversionNotice[],
 * }} [options]
 */
export function applyAttackOtherActivityPolicy(activities, options = {}) {
  if (!activities || typeof activities !== "object") return;
  const entries = Object.values(activities).filter(a => a && typeof a === "object");
  const saves = entries.filter(a => a.type === "save");

  for (const act of entries) {
    if (act.type !== "attack") continue;

    const existing = typeof act.otherActivityId === "string" ? act.otherActivityId.trim() : "";
    if (existing === "none") {
      act.otherActivityId = "none";
      continue;
    }
    if (existing) {
      const targetAct = activities[existing];
      if (targetAct && (targetAct.type === "save" || targetAct.type === "damage" || targetAct.type === "utility")) {
        act.otherActivityId = existing;
        continue;
      }
      options.warnings?.push(conversionNotice("attack-other-activity-reset", { otherActivityId: existing, attack: act.name || act._id }));
      act.otherActivityId = "none";
      continue;
    }

    // Hidden automation-only rider compatibility
    const hiddenRiders = entries.filter(b =>
      b._id !== act._id
      && (b.type === "save" || b.type === "damage")
      && Boolean(/** @type {Record<string, unknown> | undefined} */ (b.midiProperties)?.automationOnly),
    );
    if (hiddenRiders.length === 1) {
      act.otherActivityId = hiddenRiders[0]._id;
      continue;
    }

    if (options.unconditionalOnHitSave && saves.length === 1) {
      act.otherActivityId = saves[0]._id;
    } else {
      act.otherActivityId = "none";
    }
  }
}

/**
 * Validate an icon path against Foundry V13 + `dnd5e` `5.3.3` core icons and external URL rules (Rules 30 & 51),
 * falling back cleanly to `fallbackImg` with a warning if invalid.
 * @param {unknown} rawImg
 * @param {string} fallbackImg
 * @param {ConversionNotice[]} [warnings]
 * @param {string} [contextLabel]
 * @returns {string}
 */
export function sanitizeIconPath(rawImg, fallbackImg, warnings, contextLabel = "img") {
  if (typeof rawImg !== "string" || !rawImg.trim()) {
    return fallbackImg;
  }
  const repaired = repairUpstreamIconPath(rawImg);
  if (!isValidFoundryIconPath(repaired)) {
    warnings?.push(conversionNotice("icon-path-invalid", { path: rawImg.trim(), context: contextLabel, fallback: fallbackImg }));
    return fallbackImg;
  }
  return repaired;
}

/**
 * Sanitize a `Dnd5eDamagePart` formula, bonus, and damage types according to `dnd5e` `5.3.3` rules.
 * @param {Dnd5eDamagePart} part
 * @param {{
 *   isSpell?: boolean,
 *   isCreature?: boolean,
 *   isHealing?: boolean,
 *   fallbackDamageTypes?: string[],
 *   warnings?: ConversionNotice[],
 *   contextLabel?: string,
 * }} [options]
 * @returns {Dnd5eDamagePart}
 */
export function sanitizeDamagePart(part, options = {}) {
  const {
    isSpell = true,
    isCreature = false,
    isHealing = false,
    fallbackDamageTypes,
    warnings,
    contextLabel = "damage",
  } = options;
  const out = structuredClone(part);
  const allowedSet = isHealing ? VALID_HEALING_TYPES : VALID_DAMAGE_TYPES;
  const rawTypes = Array.isArray(out.types) ? out.types.filter(t => typeof t === "string" && t.trim()) : [];
  /** @type {string[]} */
  const invalidTypes = [];
  out.types = [];
  for (const rawType of rawTypes) {
    const normalized = normalizeDamageTypeToken(rawType);
    if (normalized && allowedSet.has(normalized)) {
      if (!out.types.includes(normalized)) out.types.push(normalized);
    } else {
      invalidTypes.push(rawType);
    }
  }
  if (invalidTypes.length > 0) {
    warnings?.push(conversionNotice(isHealing ? "healing-types-dropped" : "damage-types-dropped", { types: JSON.stringify(invalidTypes), context: contextLabel }));
  }

  // Guard non-dice junk formulas (e.g. broken upstream sideData string-split tuples like formula "p"/"2" with types ["i"]/["d"])
  // when every raw damage type was invalid.
  const allRawTypesInvalid = rawTypes.length > 0 && out.types.length === 0;
  if (allRawTypesInvalid && !isHealing && !out.number && !out.bonus && out.custom?.enabled) {
    const formulaText = typeof out.custom.formula === "string" ? out.custom.formula.trim() : "";
    if (!/\d*d\d+|@/i.test(formulaText)) {
      out.custom = { enabled: false, formula: "" };
      warnings?.push(conversionNotice("damage-formula-cleared", { formula: formulaText, context: contextLabel }));
    }
  }

  if (out.types.length === 0 && (out.number || out.bonus || (out.custom?.enabled && out.custom.formula))) {
    if (isHealing) {
      out.types = ["healing"];
    } else {
      /** @type {string[]} */
      const normalizedFallback = [];
      if (Array.isArray(fallbackDamageTypes)) {
        for (const rawFb of fallbackDamageTypes) {
          const normFb = normalizeDamageTypeToken(rawFb);
          if (normFb && VALID_DAMAGE_TYPES.has(normFb) && !normalizedFallback.includes(normFb)) {
            normalizedFallback.push(normFb);
          }
        }
      }
      out.types = normalizedFallback.length > 0 ? normalizedFallback : [...VALID_DAMAGE_TYPES];
    }
  }
  if (out.bonus) {
    out.bonus = normalizeDnd5eFormula(out.bonus, { isSpell, isCreature, warnings, contextLabel: `${contextLabel}.bonus` });
  }
  if (out.custom?.enabled && out.custom.formula) {
    out.custom.formula = normalizeDnd5eFormula(out.custom.formula, {
      isSpell,
      isCreature,
      warnings,
      contextLabel: `${contextLabel}.custom.formula`,
    });
  }
  if (out.scaling?.formula) {
    out.scaling.formula = normalizeDnd5eFormula(out.scaling.formula, {
      isSpell,
      isCreature,
      warnings,
      contextLabel: `${contextLabel}.scaling.formula`,
    });
  }
  return out;
}
