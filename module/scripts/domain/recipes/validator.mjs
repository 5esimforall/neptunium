// @ts-check

import { VALID_DAMAGE_TYPES, VALID_HEALING_TYPES, normalizeDamageTypeToken } from "../dnd5e/dnd5e-rules.mjs";
import { ALL_ENTITY_TYPES, KNOWN_2024_SOURCES, normalizeKeyPart } from "../identity.mjs";
import { OFFICIAL_SOURCE_ENTRIES } from "../official-sources.mjs";

/** @typedef {import('../../../../types/recipes.d.ts').RecipeListValidationResult} RecipeListValidationResult */
/** @typedef {import('../../../../types/recipes.d.ts').RecipeTemplateName} RecipeTemplateName */
/** @typedef {import('../../../../types/recipes.d.ts').RecipeValidationIssue} RecipeValidationIssue */
/** @typedef {import('../../../../types/recipes.d.ts').RecipeValidationResult} RecipeValidationResult */
/** @typedef {import('../../../../types/recipes.d.ts').RuleRecipe} RuleRecipe */

/** @type {readonly RecipeTemplateName[]} */
export const VALID_RECIPE_TEMPLATES = Object.freeze([
  "composite",
  "patch",
  "exclusive-modes",
  "zone-hazard",
  "phased-state",
  "mark-rider",
  "smite",
  "enchant-item",
  "resource-pool",
  "ability-cap-asi",
]);

/** @type {ReadonlySet<string>} */
const VALID_TEMPLATE_SET = Object.freeze(new Set(VALID_RECIPE_TEMPLATES));

/** @type {readonly ("default" | "errata")[]} */
export const VALID_RECIPE_PRIORITIES = Object.freeze(["default", "errata"]);

/** @type {readonly string[]} */
export const VALID_ACTIVITY_KINDS = Object.freeze([
  "attack",
  "save",
  "heal",
  "damage",
  "utility",
  "summon",
  "enchant",
  "check",
  "transform",
  "cast",
]);
const VALID_ACTIVITY_KIND_SET = Object.freeze(new Set(VALID_ACTIVITY_KINDS));

/** @type {readonly string[]} */
export const VALID_BUFF_CHANGE_KINDS = Object.freeze([
  "ac-bonus",
  "ac-calc-mage",
  "ac-formula",
  "ac-min",
  "save-bonus",
  "speed-add",
  "speed-multiply",
  "speed-grant",
  "damage-resist",
  "damage-immune",
  "condition-immune",
  "sense-grant",
]);
const VALID_BUFF_CHANGE_KIND_SET = Object.freeze(new Set(VALID_BUFF_CHANGE_KINDS));

const VALID_ENTITY_TYPE_SET = Object.freeze(new Set(ALL_ENTITY_TYPES));
const VALID_EFFECT_MODE_NAMES = Object.freeze(new Set(["CUSTOM", "MULTIPLY", "ADD", "DOWNGRADE", "UPGRADE", "OVERRIDE"]));

const EXTRA_KNOWN_2024_SOURCES = Object.freeze(
  new Set([
    ...KNOWN_2024_SOURCES,
    "rhw",
    "xsac",
    "xscreen",
    "xscreenrhw",
    "drde",
    "hotb",
    "nf",
    "aud",
    "ffotr",
    "hbtd",
    "xmts",
  ]),
);

const KNOWN_2014_OFFICIAL_SOURCES = Object.freeze(
  new Set(
    OFFICIAL_SOURCE_ENTRIES
      .map(e => normalizeKeyPart(e.source))
      .filter(code => code && !EXTRA_KNOWN_2024_SOURCES.has(code) && !code.startsWith("drde-")),
  ),
);

/**
 * Check whether `val` is a non-null plain object.
 * @param {unknown} val
 * @returns {val is Record<string, unknown>}
 */
function isPlainObject(val) {
  return Boolean(val) && typeof val === "object" && !Array.isArray(val);
}

/**
 * Determine whether a source abbreviation belongs to the known 2024 or 2014 official edition set.
 * @param {string} rawSource
 * @returns {"2014" | "2024" | "unknown"}
 */
function inferOfficialSourceEdition(rawSource) {
  const norm = normalizeKeyPart(rawSource);
  if (!norm) return "unknown";
  if (EXTRA_KNOWN_2024_SOURCES.has(norm) || norm.startsWith("drde-")) return "2024";
  if (KNOWN_2014_OFFICIAL_SOURCES.has(norm)) return "2014";
  return "unknown";
}

/**
 * Derive a stable identifier for a `RuleRecipe` when `recipe.id` is omitted.
 * @param {Partial<RuleRecipe> | Record<string, unknown>} recipe
 * @returns {string}
 */
export function deriveRecipeId(recipe) {
  if (isPlainObject(recipe) && typeof recipe.id === "string" && recipe.id.trim()) {
    return recipe.id.trim();
  }
  const match = isPlainObject(recipe) && isPlainObject(recipe.match) ? recipe.match : {};
  const prop = typeof match.prop === "string" ? match.prop.trim() : "unknown";
  const srcList = Array.isArray(match.sources) && match.sources.length > 0
    ? match.sources.map(s => normalizeKeyPart(s)).filter(Boolean).join("+")
    : normalizeKeyPart(match.source);
  const clsPart = normalizeKeyPart(match.className);
  const subPart = normalizeKeyPart(match.subclassName);
  const namePart = normalizeKeyPart(match.englishName) || normalizeKeyPart(match.chineseName) || "unnamed";
  return [prop, srcList || "nosrc", clsPart, subPart, namePart].filter(Boolean).join("|");
}

/**
 * @param {RecipeValidationIssue[]} issues
 * @param {string} path
 * @param {string} message
 */
function pushIssue(issues, path, message) {
  issues.push({ path, message });
}

/**
 * Validate a `LocalizedLabel` (`string | { en?, zh? }`).
 * @param {unknown} label
 * @param {string} path
 * @param {RecipeValidationIssue[]} issues
 * @param {{ required?: boolean, requireBilingual?: boolean }} opts
 */
function validateLocalizedLabel(label, path, issues, opts) {
  if (label === undefined || label === null) {
    if (opts.required) {
      pushIssue(issues, path, "Missing required label.");
    }
    return;
  }
  if (typeof label === "string") {
    if (!label.trim()) {
      pushIssue(issues, path, "Label string must not be empty.");
    } else if (opts.requireBilingual) {
      pushIssue(issues, path, "Built-in bilingual label must be an object with both non-empty en and zh.");
    }
    return;
  }
  if (!isPlainObject(label)) {
    pushIssue(issues, path, "Label must be a string or { en, zh } object.");
    return;
  }
  const en = typeof label.en === "string" ? label.en.trim() : "";
  const zh = typeof label.zh === "string" ? label.zh.trim() : "";
  if (opts.requireBilingual) {
    if (!en || !zh) {
      pushIssue(issues, path, "Bilingual label requires both non-empty en and zh strings.");
    }
  } else if (!en && !zh) {
    pushIssue(issues, path, "Label object must provide at least one of en or zh.");
  }
}

/**
 * @param {unknown} spec
 * @param {string} path
 * @param {RecipeValidationIssue[]} issues
 * @param {{ isHealing?: boolean }} [opts]
 */
function validateDamageSpec(spec, path, issues, opts = {}) {
  if (!isPlainObject(spec)) {
    pushIssue(issues, path, "Damage/healing entry must be an object.");
    return;
  }
  if (typeof spec.formula !== "string" || !spec.formula.trim()) {
    pushIssue(issues, `${path}.formula`, "Damage/healing formula must be a non-empty string.");
  }
  const validSet = opts.isHealing ? VALID_HEALING_TYPES : VALID_DAMAGE_TYPES;
  const rawTypes = Array.isArray(spec.type) ? spec.type : (spec.type !== undefined ? [spec.type] : []);
  if (rawTypes.length === 0) {
    pushIssue(issues, `${path}.type`, "Damage/healing type must be a non-empty string or array.");
  } else {
    for (let i = 0; i < rawTypes.length; i += 1) {
      const mapped = normalizeDamageTypeToken(rawTypes[i]);
      if (!validSet.has(mapped)) {
        pushIssue(issues, `${path}.type[${i}]`, `Unrecognized ${opts.isHealing ? "healing" : "damage"} type "${String(rawTypes[i])}".`);
      }
    }
  }
  if (spec.upcast !== undefined) {
    if (typeof spec.upcast === "string") {
      if (!spec.upcast.trim()) {
        pushIssue(issues, `${path}.upcast`, "upcast string must not be empty.");
      }
    } else if (isPlainObject(spec.upcast)) {
      if (spec.upcast.mode !== "" && spec.upcast.mode !== "whole" && spec.upcast.mode !== "half") {
        pushIssue(issues, `${path}.upcast.mode`, `Invalid upcast mode "${String(spec.upcast.mode)}".`);
      }
    } else {
      pushIssue(issues, `${path}.upcast`, "upcast must be a string or scaling object.");
    }
  }
}

/**
 * @param {unknown} buff
 * @param {string} path
 * @param {RecipeValidationIssue[]} issues
 */
function validateBuffSpec(buff, path, issues) {
  if (!isPlainObject(buff)) {
    pushIssue(issues, path, "Buff entry must be an object.");
    return;
  }
  if (typeof buff.kind !== "string" || !VALID_BUFF_CHANGE_KIND_SET.has(buff.kind)) {
    pushIssue(issues, `${path}.kind`, `Invalid buff kind "${String(buff.kind)}".`);
  }
  if (typeof buff.value !== "string" || !buff.value.trim()) {
    pushIssue(issues, `${path}.value`, "Buff value must be a non-empty string.");
  }
}

/**
 * @param {unknown} ch
 * @param {string} path
 * @param {RecipeValidationIssue[]} issues
 */
function validateChangeSpec(ch, path, issues) {
  if (!isPlainObject(ch)) {
    pushIssue(issues, path, "ActiveEffect change entry must be an object.");
    return;
  }
  if (typeof ch.key !== "string" || !ch.key.trim()) {
    pushIssue(issues, `${path}.key`, "ActiveEffect change key must be a non-empty string.");
  }
  const validNumMode = typeof ch.mode === "number" && Number.isInteger(ch.mode) && ch.mode >= 0 && ch.mode <= 5;
  const validStrMode = typeof ch.mode === "string" && VALID_EFFECT_MODE_NAMES.has(ch.mode.trim().toUpperCase());
  if (!validNumMode && !validStrMode) {
    pushIssue(issues, `${path}.mode`, `Invalid ActiveEffect change mode "${String(ch.mode)}".`);
  }
  if (ch.value === undefined || ch.value === null) {
    pushIssue(issues, `${path}.value`, "ActiveEffect change value must be defined.");
  }
}

/**
 * @param {unknown} eff
 * @param {string} path
 * @param {RecipeValidationIssue[]} issues
 * @param {boolean} requireBilingual
 */
function validateEffectSpec(eff, path, issues, requireBilingual) {
  if (!isPlainObject(eff)) {
    pushIssue(issues, path, "Effect spec must be an object.");
    return;
  }
  if (typeof eff.slug !== "string" || !eff.slug.trim()) {
    pushIssue(issues, `${path}.slug`, "Effect requires a non-empty slug.");
  }
  validateLocalizedLabel(eff.label, `${path}.label`, issues, { required: true, requireBilingual });
  if (eff.description !== undefined) {
    validateLocalizedLabel(eff.description, `${path}.description`, issues, { required: false, requireBilingual });
  }
  if (eff.type !== undefined && eff.type !== "base" && eff.type !== "enchantment") {
    pushIssue(issues, `${path}.type`, `Invalid effect type "${String(eff.type)}".`);
  }
  if (eff.buffs !== undefined) {
    if (!Array.isArray(eff.buffs)) {
      pushIssue(issues, `${path}.buffs`, "Effect buffs must be an array.");
    } else {
      eff.buffs.forEach((b, idx) => validateBuffSpec(b, `${path}.buffs[${idx}]`, issues));
    }
  }
  if (eff.changes !== undefined) {
    if (!Array.isArray(eff.changes)) {
      pushIssue(issues, `${path}.changes`, "Effect changes must be an array.");
    } else {
      eff.changes.forEach((c, idx) => validateChangeSpec(c, `${path}.changes[${idx}]`, issues));
    }
  }
  if (eff.statuses !== undefined) {
    if (!Array.isArray(eff.statuses) || eff.statuses.some(s => typeof s !== "string" || !s.trim())) {
      pushIssue(issues, `${path}.statuses`, "Effect statuses must be an array of non-empty strings.");
    }
  }
}

/**
 * @param {unknown} act
 * @param {string} path
 * @param {RecipeValidationIssue[]} issues
 * @param {boolean} requireBilingual
 */
function validateActivitySpec(act, path, issues, requireBilingual) {
  if (!isPlainObject(act)) {
    pushIssue(issues, path, "Activity spec must be an object.");
    return;
  }
  if (typeof act.slug !== "string" || !act.slug.trim()) {
    pushIssue(issues, `${path}.slug`, "Activity requires a non-empty slug.");
  }
  if (typeof act.kind !== "string" || !VALID_ACTIVITY_KIND_SET.has(act.kind)) {
    pushIssue(issues, `${path}.kind`, `Invalid activity kind "${String(act.kind)}".`);
  }
  if (act.label !== undefined) {
    validateLocalizedLabel(act.label, `${path}.label`, issues, { required: false, requireBilingual });
  }
  if (isPlainObject(act.activation) && act.activation.condition !== undefined) {
    validateLocalizedLabel(act.activation.condition, `${path}.activation.condition`, issues, { required: false, requireBilingual });
  }
  if (act.description !== undefined) {
    validateLocalizedLabel(act.description, `${path}.description`, issues, { required: false, requireBilingual });
  }
  if (act.chooseDamageInstruction !== undefined) {
    validateLocalizedLabel(act.chooseDamageInstruction, `${path}.chooseDamageInstruction`, issues, { required: false, requireBilingual });
  }
  if (act.spellSlot !== undefined && typeof act.spellSlot !== "boolean") {
    pushIssue(issues, `${path}.spellSlot`, "Activity spellSlot must be boolean when provided.");
  }
  if (act.damage !== undefined) {
    if (!Array.isArray(act.damage)) {
      pushIssue(issues, `${path}.damage`, "Activity damage must be an array.");
    } else {
      act.damage.forEach((d, idx) => validateDamageSpec(d, `${path}.damage[${idx}]`, issues, { isHealing: false }));
    }
  }
  if (act.healing !== undefined) {
    validateDamageSpec(act.healing, `${path}.healing`, issues, { isHealing: true });
  }
  if (act.save !== undefined) {
    if (!isPlainObject(act.save)) {
      pushIssue(issues, `${path}.save`, "Activity save must be an object.");
    } else {
      const ab = act.save.ability;
      const validAb = (typeof ab === "string" && ab.trim().length > 0)
        || (Array.isArray(ab) && ab.length > 0 && ab.every(x => typeof x === "string" && x.trim().length > 0));
      if (!validAb) {
        pushIssue(issues, `${path}.save.ability`, "Save ability must be a non-empty string or non-empty string[].");
      }
      if (act.save.onSave !== undefined && act.save.onSave !== "none" && act.save.onSave !== "half" && act.save.onSave !== "full") {
        pushIssue(issues, `${path}.save.onSave`, `Invalid save.onSave "${String(act.save.onSave)}".`);
      }
    }
  }
}

/**
 * Validate a candidate `RuleRecipe` payload strictly.
 * @param {unknown} raw
 * @param {{ requireBilingual?: boolean }} [options]
 * @returns {RecipeValidationResult}
 */
export function validateRecipe(raw, options = {}) {
  const requireBilingual = Boolean(options.requireBilingual);
  /** @type {RecipeValidationIssue[]} */
  const issues = [];

  if (!isPlainObject(raw)) {
    pushIssue(issues, "$", "Recipe must be a plain object.");
    return { valid: false, issues };
  }

  if (raw.id !== undefined && (typeof raw.id !== "string" || !raw.id.trim())) {
    pushIssue(issues, "id", "Recipe id must be a non-empty string when provided.");
  }

  if (!isPlainObject(raw.match)) {
    pushIssue(issues, "match", "Recipe requires a match object.");
  } else {
    const m = raw.match;
    if (typeof m.prop !== "string" || !VALID_ENTITY_TYPE_SET.has(/** @type {any} */ (m.prop))) {
      pushIssue(issues, "match.prop", `Invalid match.prop "${String(m.prop)}".`);
    }
    const hasSingleSrc = typeof m.source === "string" && m.source.trim().length > 0;
    const hasMultiSrc = Array.isArray(m.sources) && m.sources.length > 0 && m.sources.every(s => typeof s === "string" && s.trim().length > 0);
    if (m.source !== undefined && !hasSingleSrc) {
      pushIssue(issues, "match.source", "match.source must be a non-empty string.");
    }
    if (m.sources !== undefined && !hasMultiSrc) {
      pushIssue(issues, "match.sources", "match.sources must be a non-empty array of strings.");
    }
    if (!hasSingleSrc && !hasMultiSrc) {
      pushIssue(issues, "match.source", "Recipe match requires source or sources[] (strict book isolation, no wildcards).");
    }
    if (hasMultiSrc) {
      const editions = new Set(
        /** @type {string[]} */ (m.sources)
          .map(inferOfficialSourceEdition)
          .filter(ed => ed === "2014" || ed === "2024"),
      );
      if (editions.has("2014") && editions.has("2024")) {
        pushIssue(issues, "match.sources", "match.sources must not mix official 2014 and 2024 editions.");
      }
    }
    const hasEn = typeof m.englishName === "string" && m.englishName.trim().length > 0;
    const hasZh = typeof m.chineseName === "string" && m.chineseName.trim().length > 0;
    if (!hasEn && !hasZh) {
      pushIssue(issues, "match.englishName", "Recipe match requires englishName and/or chineseName.");
    }
  }

  if (raw.priority !== undefined && raw.priority !== "default" && raw.priority !== "errata") {
    pushIssue(issues, "priority", `Invalid recipe priority "${String(raw.priority)}".`);
  }
  if (raw.overrideSrd !== undefined && typeof raw.overrideSrd !== "boolean") {
    pushIssue(issues, "overrideSrd", "overrideSrd must be a boolean when specified.");
  }

  const tpl = typeof raw.template === "string" ? raw.template : "";
  if (!VALID_TEMPLATE_SET.has(tpl)) {
    pushIssue(issues, "template", `Unsupported recipe template "${String(raw.template)}".`);
    return { valid: false, issues };
  }

  if (!isPlainObject(raw.params)) {
    pushIssue(issues, "params", "Recipe requires a params object.");
    return { valid: false, issues };
  }

  const p = raw.params;
  switch (tpl) {
    case "composite": {
      if (p.activities !== undefined) {
        if (!Array.isArray(p.activities)) pushIssue(issues, "params.activities", "activities must be an array.");
        else p.activities.forEach((a, idx) => validateActivitySpec(a, `params.activities[${idx}]`, issues, requireBilingual));
      }
      if (p.effects !== undefined) {
        if (!Array.isArray(p.effects)) pushIssue(issues, "params.effects", "effects must be an array.");
        else p.effects.forEach((e, idx) => validateEffectSpec(e, `params.effects[${idx}]`, issues, requireBilingual));
      }
      const hasContent = Boolean(
        (Array.isArray(p.activities) && p.activities.length > 0)
        || (Array.isArray(p.effects) && p.effects.length > 0)
        || (Array.isArray(p.advancement) && p.advancement.length > 0)
        || isPlainObject(p.uses)
        || isPlainObject(p.system)
        || (typeof p.identifier === "string" && p.identifier.trim())
        || (typeof p.img === "string" && p.img.trim())
        || (typeof p.type === "string" && p.type.trim()),
      );
      if (!hasContent) {
        pushIssue(issues, "params", "composite recipe must declare at least one activity, effect, uses, advancement, or system field.");
      }
      break;
    }
    case "patch": {
      if (p.replaceActivities !== undefined) {
        if (!Array.isArray(p.replaceActivities)) pushIssue(issues, "params.replaceActivities", "replaceActivities must be an array.");
        else p.replaceActivities.forEach((a, idx) => validateActivitySpec(a, `params.replaceActivities[${idx}]`, issues, requireBilingual));
      }
      if (p.appendActivities !== undefined) {
        if (!Array.isArray(p.appendActivities)) pushIssue(issues, "params.appendActivities", "appendActivities must be an array.");
        else p.appendActivities.forEach((a, idx) => validateActivitySpec(a, `params.appendActivities[${idx}]`, issues, requireBilingual));
      }
      if (p.replaceEffects !== undefined) {
        if (!Array.isArray(p.replaceEffects)) pushIssue(issues, "params.replaceEffects", "replaceEffects must be an array.");
        else p.replaceEffects.forEach((e, idx) => validateEffectSpec(e, `params.replaceEffects[${idx}]`, issues, requireBilingual));
      }
      if (p.appendEffects !== undefined) {
        if (!Array.isArray(p.appendEffects)) pushIssue(issues, "params.appendEffects", "appendEffects must be an array.");
        else p.appendEffects.forEach((e, idx) => validateEffectSpec(e, `params.appendEffects[${idx}]`, issues, requireBilingual));
      }
      if (p.removeActivityIds !== undefined && (!Array.isArray(p.removeActivityIds) || p.removeActivityIds.some(x => typeof x !== "string" || !x.trim()))) {
        pushIssue(issues, "params.removeActivityIds", "removeActivityIds must be a string[] of IDs.");
      }
      if (p.stripEffectFlagNamespaces !== undefined && (!Array.isArray(p.stripEffectFlagNamespaces) || p.stripEffectFlagNamespaces.some(x => typeof x !== "string" || !x.trim()))) {
        pushIssue(issues, "params.stripEffectFlagNamespaces", "stripEffectFlagNamespaces must be a string[] of namespaces.");
      }
      break;
    }
    case "exclusive-modes": {
      if (!Array.isArray(p.modes) || p.modes.length < 2) {
        pushIssue(issues, "params.modes", "exclusive-modes requires at least 2 mode entries.");
      } else {
        p.modes.forEach((mode, idx) => {
          if (!isPlainObject(mode)) {
            pushIssue(issues, `params.modes[${idx}]`, "Mode entry must be an object.");
            return;
          }
          if (typeof mode.slug !== "string" || !mode.slug.trim()) {
            pushIssue(issues, `params.modes[${idx}].slug`, "Mode requires a non-empty slug.");
          }
          validateLocalizedLabel(mode.label, `params.modes[${idx}].label`, issues, { required: true, requireBilingual });
          if (Array.isArray(mode.damage)) {
            mode.damage.forEach((d, dIdx) => validateDamageSpec(d, `params.modes[${idx}].damage[${dIdx}]`, issues));
          }
          if (mode.healing !== undefined) {
            validateDamageSpec(mode.healing, `params.modes[${idx}].healing`, issues, { isHealing: true });
          }
          if (Array.isArray(mode.effects)) {
            mode.effects.forEach((e, eIdx) => validateEffectSpec(e, `params.modes[${idx}].effects[${eIdx}]`, issues, requireBilingual));
          }
        });
      }
      if (Array.isArray(p.sharedEffects)) {
        p.sharedEffects.forEach((e, idx) => validateEffectSpec(e, `params.sharedEffects[${idx}]`, issues, requireBilingual));
      }
      if (Array.isArray(p.extraActivities)) {
        p.extraActivities.forEach((a, idx) => validateActivitySpec(a, `params.extraActivities[${idx}]`, issues, requireBilingual));
      }
      break;
    }
    case "zone-hazard": {
      const triggerList = Array.isArray(p.triggers) ? p.triggers : (isPlainObject(p.trigger) ? [p.trigger] : []);
      if (triggerList.length === 0) {
        pushIssue(issues, "params.trigger", "zone-hazard requires trigger or non-empty triggers[].");
      } else {
        triggerList.forEach((tr, idx) => {
          const basePath = Array.isArray(p.triggers) ? `params.triggers[${idx}]` : "params.trigger";
          if (!isPlainObject(tr)) {
            pushIssue(issues, basePath, "Trigger must be an object.");
            return;
          }
          validateLocalizedLabel(tr.label, `${basePath}.label`, issues, { required: true, requireBilingual });
          if (tr.condition !== undefined) {
            validateLocalizedLabel(tr.condition, `${basePath}.condition`, issues, { required: false, requireBilingual });
          }
          if (Array.isArray(tr.damage)) {
            tr.damage.forEach((d, dIdx) => validateDamageSpec(d, `${basePath}.damage[${dIdx}]`, issues));
          }
          if (tr.healing !== undefined) {
            validateDamageSpec(tr.healing, `${basePath}.healing`, issues, { isHealing: true });
          }
        });
      }
      if (isPlainObject(p.cast) && p.cast.label !== undefined) {
        validateLocalizedLabel(p.cast.label, "params.cast.label", issues, { required: false, requireBilingual });
      }
      if (isPlainObject(p.reposition) && p.reposition.label !== undefined) {
        validateLocalizedLabel(p.reposition.label, "params.reposition.label", issues, { required: false, requireBilingual });
      }
      if (Array.isArray(p.effects)) {
        p.effects.forEach((e, idx) => validateEffectSpec(e, `params.effects[${idx}]`, issues, requireBilingual));
      }
      if (Array.isArray(p.extraActivities)) {
        p.extraActivities.forEach((a, idx) => validateActivitySpec(a, `params.extraActivities[${idx}]`, issues, requireBilingual));
      }
      break;
    }
    case "phased-state": {
      if (!isPlainObject(p.initial)) {
        pushIssue(issues, "params.initial", "phased-state requires an initial phase object.");
      } else {
        validateActivitySpec({ slug: p.initial.slug ?? "initial", kind: p.initial.kind ?? "utility", ...p.initial }, "params.initial", issues, requireBilingual);
      }
      const phaseList = Array.isArray(p.phases) ? p.phases : (isPlainObject(p.followup) ? [p.followup] : []);
      if (phaseList.length === 0) {
        pushIssue(issues, "params.phases", "phased-state requires followup or non-empty phases[].");
      } else {
        phaseList.forEach((ph, idx) => {
          const path = Array.isArray(p.phases) ? `params.phases[${idx}]` : "params.followup";
          if (!isPlainObject(ph)) pushIssue(issues, path, "Phase must be an object.");
          else validateActivitySpec({ slug: ph.slug ?? `phase-${idx}`, kind: ph.kind ?? "utility", ...ph }, path, issues, requireBilingual);
        });
      }
      if (Array.isArray(p.effects)) {
        p.effects.forEach((e, idx) => validateEffectSpec(e, `params.effects[${idx}]`, issues, requireBilingual));
      }
      break;
    }
    case "mark-rider": {
      if (!isPlainObject(p.rider) || !Array.isArray(p.rider.damage) || p.rider.damage.length === 0) {
        pushIssue(issues, "params.rider.damage", "mark-rider requires rider.damage with at least one damage spec.");
      } else {
        p.rider.damage.forEach((d, idx) => validateDamageSpec(d, `params.rider.damage[${idx}]`, issues));
        if (p.rider.label !== undefined) {
          validateLocalizedLabel(p.rider.label, "params.rider.label", issues, { required: false, requireBilingual });
        }
        if (p.rider.condition !== undefined) {
          validateLocalizedLabel(p.rider.condition, "params.rider.condition", issues, { required: false, requireBilingual });
        }
      }
      if (isPlainObject(p.mark)) {
        if (p.mark.label !== undefined) {
          validateLocalizedLabel(p.mark.label, "params.mark.label", issues, { required: false, requireBilingual });
        }
        if (p.mark.effect !== undefined) {
          validateEffectSpec(p.mark.effect, "params.mark.effect", issues, requireBilingual);
        }
      }
      if (isPlainObject(p.transfer)) {
        if (p.transfer.label !== undefined) {
          validateLocalizedLabel(p.transfer.label, "params.transfer.label", issues, { required: false, requireBilingual });
        }
        if (p.transfer.condition !== undefined) {
          validateLocalizedLabel(p.transfer.condition, "params.transfer.condition", issues, { required: false, requireBilingual });
        }
      }
      if (Array.isArray(p.effects)) {
        p.effects.forEach((e, idx) => validateEffectSpec(e, `params.effects[${idx}]`, issues, requireBilingual));
      }
      break;
    }
    case "smite": {
      if (!Array.isArray(p.damage) || p.damage.length === 0) {
        pushIssue(issues, "params.damage", "smite requires a non-empty damage[] array.");
      } else {
        p.damage.forEach((d, idx) => validateDamageSpec(d, `params.damage[${idx}]`, issues));
      }
      if (p.label !== undefined) {
        validateLocalizedLabel(p.label, "params.label", issues, { required: false, requireBilingual });
      }
      if (p.saveLabel !== undefined) {
        validateLocalizedLabel(p.saveLabel, "params.saveLabel", issues, { required: false, requireBilingual });
      }
      if (p.saveCondition !== undefined) {
        validateLocalizedLabel(p.saveCondition, "params.saveCondition", issues, { required: false, requireBilingual });
      }
      if (p.effect !== undefined) {
        validateEffectSpec(p.effect, "params.effect", issues, requireBilingual);
      }
      if (Array.isArray(p.effects)) {
        p.effects.forEach((e, idx) => validateEffectSpec(e, `params.effects[${idx}]`, issues, requireBilingual));
      }
      break;
    }
    case "enchant-item": {
      if (!Array.isArray(p.enchantmentEffects) || p.enchantmentEffects.length === 0) {
        pushIssue(issues, "params.enchantmentEffects", "enchant-item requires non-empty enchantmentEffects[].");
      } else {
        p.enchantmentEffects.forEach((opt, idx) => {
          if (!isPlainObject(opt)) {
            pushIssue(issues, `params.enchantmentEffects[${idx}]`, "Enchantment option must be an object.");
            return;
          }
          if (typeof opt.slug !== "string" || !opt.slug.trim()) {
            pushIssue(issues, `params.enchantmentEffects[${idx}].slug`, "Enchantment option requires a non-empty slug.");
          }
          validateLocalizedLabel(opt.label, `params.enchantmentEffects[${idx}].label`, issues, { required: true, requireBilingual });
          if (Array.isArray(opt.buffs)) {
            opt.buffs.forEach((b, bIdx) => validateBuffSpec(b, `params.enchantmentEffects[${idx}].buffs[${bIdx}]`, issues));
          }
          if (Array.isArray(opt.changes)) {
            opt.changes.forEach((c, cIdx) => validateChangeSpec(c, `params.enchantmentEffects[${idx}].changes[${cIdx}]`, issues));
          }
          if (Array.isArray(opt.damage)) {
            opt.damage.forEach((d, dIdx) => validateDamageSpec(d, `params.enchantmentEffects[${idx}].damage[${dIdx}]`, issues));
          }
        });
      }
      if (p.label !== undefined) {
        validateLocalizedLabel(p.label, "params.label", issues, { required: false, requireBilingual });
      }
      break;
    }
    case "resource-pool": {
      if (typeof p.identifier !== "string" || !p.identifier.trim()) {
        pushIssue(issues, "params.identifier", "resource-pool requires a non-empty identifier.");
      }
      const validMax = (typeof p.max === "string" && p.max.trim().length > 0) || (typeof p.max === "number" && Number.isFinite(p.max));
      if (!validMax) {
        pushIssue(issues, "params.max", "resource-pool requires a non-empty max formula or number.");
      }
      if (!Array.isArray(p.recovery) || p.recovery.length === 0) {
        pushIssue(issues, "params.recovery", "resource-pool requires a non-empty recovery[] array.");
      }
      break;
    }
    case "ability-cap-asi": {
      if (typeof p.level !== "number" || !Number.isInteger(p.level) || p.level < 1) {
        pushIssue(issues, "params.level", "ability-cap-asi requires a positive integer level.");
      }
      if (typeof p.cap !== "number" || !Number.isFinite(p.cap)) {
        pushIssue(issues, "params.cap", "ability-cap-asi requires a numeric cap.");
      }
      if (typeof p.max !== "number" || !Number.isFinite(p.max)) {
        pushIssue(issues, "params.max", "ability-cap-asi requires a numeric max.");
      }
      if (!isPlainObject(p.fixed) || Object.keys(p.fixed).length === 0) {
        pushIssue(issues, "params.fixed", "ability-cap-asi requires a non-empty fixed ability map.");
      }
      break;
    }
  }

  return {
    valid: issues.length === 0,
    issues,
  };
}

/**
 * Validate a batch of raw recipe objects, separating valid recipes from invalid entries (fail-soft).
 * @param {unknown} rawList
 * @param {{ requireBilingual?: boolean }} [options]
 * @returns {RecipeListValidationResult}
 */
export function validateRecipeList(rawList, options = {}) {
  const list = Array.isArray(rawList)
    ? rawList
    : (isPlainObject(rawList) && Array.isArray(rawList.recipes) ? rawList.recipes : null);

  if (!list) {
    return {
      valid: false,
      validRecipes: [],
      invalidEntries: [],
      errors: ["Recipe container must be an array or an object with a recipes[] array."],
    };
  }

  /** @type {RuleRecipe[]} */
  const validRecipes = [];
  /** @type {Array<{ readonly index: number; readonly raw: unknown; readonly issues: RecipeValidationIssue[] }>} */
  const invalidEntries = [];
  /** @type {string[]} */
  const errors = [];

  for (let i = 0; i < list.length; i += 1) {
    const raw = list[i];
    const res = validateRecipe(raw, options);
    if (res.valid) {
      validRecipes.push(/** @type {RuleRecipe} */ (raw));
    } else {
      const id = deriveRecipeId(isPlainObject(raw) ? raw : {});
      const taggedIssues = res.issues.map(issue => ({ ...issue, index: i, recipeId: id }));
      invalidEntries.push({ index: i, raw, issues: taggedIssues });
      for (const issue of taggedIssues) {
        errors.push(`Recipe[${i}] (${id}) ${issue.path}: ${issue.message}`);
      }
    }
  }

  return {
    valid: invalidEntries.length === 0,
    validRecipes,
    invalidEntries,
    errors,
  };
}
