// @ts-check

import { conversionNotice } from "../conversion-notice.mjs";
import { normalizeKeyPart } from "../identity.mjs";
import { extractInlineRecipe, extractInlineSideData, mergeSideDataDefinitions } from "../side-data.mjs";
import { compileRecipe } from "./compiler.mjs";
import CORE_ERRATA_RECIPES from "./data/core-errata.mjs";
import SPELLS_SHOWCASE_RECIPES from "./data/spells-showcase.mjs";
import { deriveRecipeId, validateRecipe, validateRecipeList } from "./validator.mjs";

/** @typedef {import('../../../../types/fiveetools.d.ts').EntityType} EntityType */
/** @typedef {import('../../../../types/foundry-dnd5e.d.ts').ConversionNotice} ConversionNotice */
/** @typedef {import('../../../../types/recipes.d.ts').RecipeOrigin} RecipeOrigin */
/** @typedef {import('../../../../types/recipes.d.ts').RecipePriority} RecipePriority */
/** @typedef {import('../../../../types/recipes.d.ts').RecipeRegistrationResult} RecipeRegistrationResult */
/** @typedef {import('../../../../types/recipes.d.ts').RecipeTemplateName} RecipeTemplateName */
/** @typedef {import('../../../../types/recipes.d.ts').RegisteredRecipeEntry} RegisteredRecipeEntry */
/** @typedef {import('../../../../types/recipes.d.ts').ResolveEffectiveAutomationParams} ResolveEffectiveAutomationParams */
/** @typedef {import('../../../../types/recipes.d.ts').ResolvedAutomationResult} ResolvedAutomationResult */
/** @typedef {import('../../../../types/recipes.d.ts').RuleRecipe} RuleRecipe */

/** @type {readonly RuleRecipe[]} */
export const BUILTIN_RECIPES = Object.freeze([
  ...CORE_ERRATA_RECIPES,
  ...SPELLS_SHOWCASE_RECIPES,
]);

/** @type {readonly RegisteredRecipeEntry[]} */
const BUILTIN_ENTRIES = Object.freeze(
  BUILTIN_RECIPES.map(recipe => Object.freeze({
    recipeId: deriveRecipeId(recipe),
    origin: /** @type {const} */ ("builtin"),
    recipe,
    priority: recipe.priority ?? "default",
    overrideSrd: Boolean(recipe.overrideSrd),
  })),
);

/** @type {RegisteredRecipeEntry[]} */
let worldCustomEntries = [];

/** @type {RegisteredRecipeEntry[]} */
let apiRuntimeEntries = [];

/**
 * Check whether `recipe` strictly matches `(prop, source, englishName / chineseName, [className], [subclassName])`.
 * Never uses cross-book or cross-edition wildcards.
 * @param {RuleRecipe} recipe
 * @param {{
 *   prop: EntityType,
 *   source: string,
 *   englishName?: string | null,
 *   chineseName?: string | null,
 *   className?: string | null,
 *   subclassName?: string | null,
 * }} query
 * @returns {boolean}
 */
export function matchRecipe(recipe, query) {
  if (!recipe?.match || !query?.prop || !query?.source) return false;
  if (recipe.match.prop !== query.prop) return false;

  const srcNorm = normalizeKeyPart(query.source);
  if (!srcNorm) return false;

  const matchesSingleSrc = typeof recipe.match.source === "string"
    && normalizeKeyPart(recipe.match.source) === srcNorm;
  const matchesMultiSrc = Array.isArray(recipe.match.sources)
    && recipe.match.sources.some(s => normalizeKeyPart(s) === srcNorm);
  if (!matchesSingleSrc && !matchesMultiSrc) return false;

  if (recipe.match.className && query.className) {
    if (normalizeKeyPart(recipe.match.className) !== normalizeKeyPart(query.className)) return false;
  }
  if (recipe.match.subclassName && query.subclassName) {
    if (normalizeKeyPart(recipe.match.subclassName) !== normalizeKeyPart(query.subclassName)) return false;
  }

  const enRecipe = normalizeKeyPart(recipe.match.englishName);
  const enQuery = normalizeKeyPart(query.englishName);
  if (enRecipe && enQuery && enRecipe === enQuery) return true;

  const zhRecipe = normalizeKeyPart(recipe.match.chineseName);
  const zhQuery = normalizeKeyPart(query.chineseName);
  if (zhRecipe && zhQuery && zhRecipe === zhQuery) return true;

  return false;
}

/**
 * Pick the highest-precedence recipe from `recipes` matching `query` (`errata` beats `default`; later entry wins ties).
 * @param {readonly RuleRecipe[] | null | undefined} recipes
 * @param {{
 *   prop: EntityType,
 *   source: string,
 *   englishName?: string | null,
 *   chineseName?: string | null,
 *   className?: string | null,
 *   subclassName?: string | null,
 * }} query
 * @returns {RuleRecipe | null}
 */
export function pickBestMatchingRecipe(recipes, query) {
  if (!Array.isArray(recipes) || recipes.length === 0) return null;
  /** @type {RuleRecipe | null} */
  let defaultMatch = null;
  /** @type {RuleRecipe | null} */
  let errataMatch = null;
  for (const recipe of recipes) {
    if (!matchRecipe(recipe, query)) continue;
    if (recipe.priority === "errata") {
      errataMatch = recipe;
    } else {
      defaultMatch = recipe;
    }
  }
  return errataMatch ?? defaultMatch;
}

/**
 * Determine whether a `sideData` object contains substantive rule automation overrides (beyond bare `img` or scalar text).
 * @param {Record<string, unknown> | null | undefined} sd
 * @returns {boolean}
 */
function hasSubstantiveAutomationSideData(sd) {
  if (!sd || typeof sd !== "object" || Array.isArray(sd)) return false;
  if (Array.isArray(sd.activities) && sd.activities.length > 0) return true;
  if (Array.isArray(sd.effects) && sd.effects.length > 0) return true;
  if (Array.isArray(sd.advancement) && sd.advancement.length > 0) return true;
  if (Array.isArray(sd.items) && sd.items.length > 0) return true;
  const sys = sd.system && typeof sd.system === "object" && !Array.isArray(sd.system)
    ? /** @type {Record<string, unknown>} */ (sd.system)
    : null;
  if (sys?.activities && typeof sys.activities === "object" && Object.keys(sys.activities).length > 0) return true;
  if (sys && Array.isArray(sys.advancement) && sys.advancement.length > 0) return true;
  return false;
}

/**
 * Replace world-level custom recipes from raw JSON text or a parsed recipe array/container.
 * Invalid entries are skipped cleanly with actionable errors returned (fail-soft).
 * Defaults world user recipes to `priority: "errata"` and `overrideSrd: true` unless explicitly overridden.
 * @param {unknown} rawJsonOrArray
 * @returns {RecipeRegistrationResult}
 */
export function setWorldCustomRecipes(rawJsonOrArray) {
  if (rawJsonOrArray === null || rawJsonOrArray === undefined) {
    worldCustomEntries = [];
    return { registeredIds: [], invalidCount: 0, errors: [] };
  }

  let parsed = rawJsonOrArray;
  if (typeof rawJsonOrArray === "string") {
    const trimmed = rawJsonOrArray.trim();
    if (!trimmed) {
      worldCustomEntries = [];
      return { registeredIds: [], invalidCount: 0, errors: [] };
    }
    try {
      parsed = JSON.parse(trimmed);
    } catch (error) {
      worldCustomEntries = [];
      return {
        registeredIds: [],
        invalidCount: 1,
        errors: [`Invalid JSON in world custom recipes: ${error instanceof Error ? error.message : String(error)}`],
      };
    }
  }

  const validation = validateRecipeList(parsed, { requireBilingual: false });
  /** @type {RegisteredRecipeEntry[]} */
  const next = [];
  /** @type {string[]} */
  const registeredIds = [];
  for (const rawRecipe of validation.validRecipes) {
    const recipe = structuredClone(rawRecipe);
    const recipeId = deriveRecipeId(recipe);
    const priority = recipe.priority ?? "errata";
    const overrideSrd = recipe.overrideSrd ?? true;
    next.push({
      recipeId,
      origin: "world",
      recipe,
      priority,
      overrideSrd,
    });
    registeredIds.push(recipeId);
  }
  worldCustomEntries = next;
  return {
    registeredIds,
    invalidCount: validation.invalidEntries.length + (validation.errors.length > 0 && validation.validRecipes.length === 0 && validation.invalidEntries.length === 0 ? 1 : 0),
    errors: validation.errors,
  };
}

/**
 * Register runtime recipes via module API (fail-soft per entry; idempotent replacement by `recipeId`).
 * Runtime API recipes default to `priority: "errata"` and `overrideSrd: true` unless explicitly overridden.
 * @param {unknown} rawRecipes
 * @param {{ namespace?: string, overrideSrd?: boolean }} [options]
 * @returns {RecipeRegistrationResult}
 */
export function registerRuntimeRecipes(rawRecipes, options = {}) {
  const validation = validateRecipeList(rawRecipes, { requireBilingual: false });
  const namespace = typeof options.namespace === "string" && options.namespace.trim()
    ? options.namespace.trim()
    : undefined;
  /** @type {string[]} */
  const registeredIds = [];

  for (const rawRecipe of validation.validRecipes) {
    const recipe = structuredClone(rawRecipe);
    const recipeId = deriveRecipeId(recipe);
    const priority = recipe.priority ?? "errata";
    const overrideSrd = recipe.overrideSrd ?? options.overrideSrd ?? true;

    const existingIdx = apiRuntimeEntries.findIndex(e => e.recipeId === recipeId);
    /** @type {RegisteredRecipeEntry} */
    const nextEntry = {
      recipeId,
      origin: "api",
      ...(namespace ? { namespace } : {}),
      recipe,
      priority,
      overrideSrd,
    };
    if (existingIdx >= 0) {
      apiRuntimeEntries[existingIdx] = nextEntry;
    } else {
      apiRuntimeEntries.push(nextEntry);
    }
    registeredIds.push(recipeId);
  }

  return {
    registeredIds,
    invalidCount: validation.invalidEntries.length + (validation.errors.length > 0 && validation.validRecipes.length === 0 && validation.invalidEntries.length === 0 ? 1 : 0),
    errors: validation.errors,
  };
}

/**
 * Unregister runtime API recipes by matching recipe ID(s) or namespace. Returns removed count.
 * @param {string | readonly string[]} idsOrNamespace
 * @returns {number}
 */
export function unregisterRuntimeRecipes(idsOrNamespace) {
  const before = apiRuntimeEntries.length;
  if (typeof idsOrNamespace === "string") {
    const key = idsOrNamespace.trim();
    if (!key) return 0;
    apiRuntimeEntries = apiRuntimeEntries.filter(e => e.recipeId !== key && e.namespace !== key);
    return before - apiRuntimeEntries.length;
  }
  if (Array.isArray(idsOrNamespace)) {
    const set = new Set(idsOrNamespace.map(x => String(x).trim()).filter(Boolean));
    if (set.size === 0) return 0;
    apiRuntimeEntries = apiRuntimeEntries.filter(e => !set.has(e.recipeId) && !(e.namespace && set.has(e.namespace)));
    return before - apiRuntimeEntries.length;
  }
  return 0;
}

/**
 * Clear all runtime API-registered recipes (for deterministic test isolation or reload).
 */
export function clearRuntimeRecipes() {
  apiRuntimeEntries = [];
}

/**
 * List currently registered recipes across built-in, world-custom, and runtime API registries.
 * @param {{ prop?: EntityType, origin?: RecipeOrigin, template?: RecipeTemplateName }} [filter]
 * @returns {RegisteredRecipeEntry[]}
 */
export function listRegisteredRecipes(filter = {}) {
  const combined = [...BUILTIN_ENTRIES, ...worldCustomEntries, ...apiRuntimeEntries];
  return combined
    .filter(e => (!filter.prop || e.recipe.match.prop === filter.prop))
    .filter(e => (!filter.origin || e.origin === filter.origin))
    .filter(e => (!filter.template || e.recipe.template === filter.template))
    .map(e => structuredClone(e));
}

/**
 * Check cheaply whether any built-in, world-custom, or runtime API recipe targets `prop`.
 * @param {EntityType} prop
 * @returns {boolean}
 */
export function hasAnyRegisteredRecipeForProp(prop) {
  if (!prop) return false;
  for (const list of [BUILTIN_ENTRIES, worldCustomEntries, apiRuntimeEntries]) {
    for (const entry of list) {
      if (entry.recipe.match.prop === prop) return true;
    }
  }
  return false;
}

/**
 * Check cheaply whether any built-in, world-custom, or runtime API recipe matches `query`
 * without compiling `sideData`.
 * @param {{
 *   prop: EntityType,
 *   source: string,
 *   englishName?: string | null,
 *   chineseName?: string | null,
 *   className?: string | null,
 *   subclassName?: string | null,
 * }} query
 * @returns {boolean}
 */
export function hasRegisteredRecipeFor(query) {
  if (!query?.prop || !query?.source) return false;
  for (const list of [BUILTIN_ENTRIES, worldCustomEntries, apiRuntimeEntries]) {
    for (const entry of list) {
      if (matchRecipe(entry.recipe, query)) return true;
    }
  }
  return false;
}

/**
 * Check cheaply whether a loaded shard record carries a paired/inline recipe or matches any registered recipe
 * before invoking expensive conversion and compendium reuse.
 * @param {EntityType} prop
 * @param {{
 *   identity?: { source?: string, englishName?: string | null, chineseName?: string | null } | null,
 *   english?: Record<string, unknown> | null,
 *   chinese?: Record<string, unknown> | null,
 *   recipe?: unknown,
 * } | null | undefined} record
 * @returns {boolean}
 */
export function hasPotentialRecipeForRecord(prop, record) {
  if (!prop || !record || typeof record !== "object") return false;
  if (record.recipe && typeof record.recipe === "object" && !Array.isArray(record.recipe)) return true;
  if (extractInlineRecipe(record.english) || extractInlineRecipe(record.chinese)) return true;

  const primary = record.english ?? record.chinese;
  const rawSource = record.identity?.source
    ?? (typeof primary?.source === "string" ? primary.source : null);
  if (!rawSource) return false;

  const englishName = record.identity?.englishName
    ?? (typeof record.english?.name === "string" ? record.english.name : null)
    ?? (typeof record.chinese?.ENG_name === "string" ? record.chinese.ENG_name.trim() : null);
  const chineseName = record.identity?.chineseName
    ?? (typeof record.chinese?.name === "string" ? record.chinese.name : null);
  const className = typeof primary?.className === "string" && primary.className.trim()
    ? primary.className.trim()
    : null;
  const subclassName = typeof primary?.subclassName === "string" && primary.subclassName.trim()
    ? primary.subclassName.trim()
    : (typeof primary?.subclassShortName === "string" && primary.subclassShortName.trim()
      ? primary.subclassShortName.trim()
      : null);

  return hasRegisteredRecipeFor({
    prop,
    source: rawSource,
    englishName,
    chineseName,
    className,
    subclassName,
  });
}

/**
 * Resolve the effective `sideData`, recipe provenance, safe fallback icon, and `overrideSrd` flag
 * for any entity across all precedence layers:
 * `builtin default` -> `ours default` -> `world(default)` -> `api(default)` -> `recordSideData` (skipped for
 * upstream spells unless `useUpstreamSpellSideData: true` or `library === "ours"`) -> `builtin errata` ->
 * `ours errata` -> inline `sideData`/`neptuniumRecipe` -> `extraSideData`/`extraRecipes` -> `world` -> `api`.
 * @param {ResolveEffectiveAutomationParams} params
 * @returns {ResolvedAutomationResult}
 */
export function resolveEffectiveAutomation({
  prop,
  source,
  englishName,
  chineseName = null,
  className = null,
  subclassName = null,
  library,
  recordSideData,
  recordRecipe,
  englishRaw,
  chineseRaw,
  extraSideData,
  extraRecipes,
  useUpstreamSpellSideData = false,
  context = {},
}) {
  const query = { prop, source, englishName, chineseName, className, subclassName };
  const compileCtx = { ...context, isSpell: context.isSpell ?? (prop === "spell") };
  /** @type {ConversionNotice[]} */
  const warnings = [];

  /** @type {Record<string, unknown> | null} */
  let current = null;
  let usedRecipe = false;
  /** @type {string | null} */
  let recipeId = null;
  /** @type {RecipeOrigin | null} */
  let recipeOrigin = null;
  /** @type {RecipeTemplateName | null} */
  let recipeTemplate = null;
  let overrideSrd = false;
  /** @type {ResolvedAutomationResult["iconRecipe"]} */
  let iconRecipe = null;

  /** @param {RegisteredRecipeEntry} entry @param {boolean} explicitOverrideSetting */
  const applyEntry = (entry, explicitOverrideSetting) => {
    const compiled = compileRecipe(entry.recipe, compileCtx);
    const effectiveSideData = structuredClone(compiled.sideData);
    if (entry.overrideSrd) {
      effectiveSideData.ignoreSrdActivities = true;
      effectiveSideData.ignoreSrdEffects = true;
      effectiveSideData.ignoreSrdAdvancement = true;
    }
    current = mergeSideDataDefinitions(current, effectiveSideData);
    if (effectiveSideData.img) iconRecipe = { recipeId: compiled.recipeId, recipeOrigin: entry.origin };
    // An art-only patch can protect the base, but it did not supply its mechanics.
    if (Object.keys(compiled.sideData).some(key => !["img", "ignoreSrdActivities", "ignoreSrdEffects", "ignoreSrdAdvancement"].includes(key))) {
      usedRecipe = true;
      recipeId = compiled.recipeId;
      recipeOrigin = entry.origin;
      recipeTemplate = compiled.template;
    }
    if (entry.overrideSrd) {
      overrideSrd = true;
    } else if (explicitOverrideSetting && entry.recipe.overrideSrd === false) {
      overrideSrd = false;
      if (current) {
        delete current.ignoreSrdActivities;
        delete current.ignoreSrdEffects;
        delete current.ignoreSrdAdvancement;
      }
    }
  };

  /** @param {RuleRecipe} rawRecipe @param {RecipeOrigin} origin @param {boolean} [defaultOverrideSrd] */
  const validateAndBuildEntry = (rawRecipe, origin, defaultOverrideSrd = false) => {
    const check = validateRecipe(rawRecipe, { requireBilingual: false });
    if (!check.valid) {
      warnings.push(conversionNotice("recipe-invalid", {
        origin,
        name: englishName || chineseName || source,
        issues: check.issues.map(i => `${i.path}: ${i.message}`).join("; "),
      }));
      return null;
    }
    return {
      recipeId: deriveRecipeId(rawRecipe),
      origin,
      recipe: rawRecipe,
      priority: rawRecipe.priority ?? (origin === "builtin" || origin === "ours" ? "default" : "errata"),
      overrideSrd: rawRecipe.overrideSrd ?? defaultOverrideSrd,
    };
  };

  const matchedBuiltinDefault = BUILTIN_ENTRIES.filter(e => e.priority === "default" && matchRecipe(e.recipe, query));
  const matchedBuiltinErrata = BUILTIN_ENTRIES.filter(e => e.priority === "errata" && matchRecipe(e.recipe, query));
  const matchedWorldDefault = worldCustomEntries.filter(e => e.priority === "default" && matchRecipe(e.recipe, query));
  const matchedWorldErrata = worldCustomEntries.filter(e => e.priority !== "default" && matchRecipe(e.recipe, query));
  const matchedApiDefault = apiRuntimeEntries.filter(e => e.priority === "default" && matchRecipe(e.recipe, query));
  const matchedApiErrata = apiRuntimeEntries.filter(e => e.priority !== "default" && matchRecipe(e.recipe, query));

  const oursEntry = recordRecipe ? validateAndBuildEntry(recordRecipe, "ours", false) : null;

  /** @type {RegisteredRecipeEntry[]} */
  const extraMatchedEntries = [];
  if (Array.isArray(extraRecipes)) {
    for (const er of extraRecipes) {
      if (!matchRecipe(er, query)) continue;
      const validated = validateAndBuildEntry(er, "api", false);
      if (validated) extraMatchedEntries.push(validated);
    }
  }
  const matchedExtraDefault = extraMatchedEntries.filter(e => e.priority === "default");
  const matchedExtraErrata = extraMatchedEntries.filter(e => e.priority !== "default");

  // 1. Default tier before recordSideData
  for (const entry of matchedBuiltinDefault) applyEntry(entry, true);
  if (oursEntry && oursEntry.priority === "default") applyEntry(oursEntry, true);
  for (const entry of matchedExtraDefault) applyEntry(entry, true);
  for (const entry of matchedWorldDefault) applyEntry(entry, entry.recipe.overrideSrd !== undefined);
  for (const entry of matchedApiDefault) applyEntry(entry, entry.recipe.overrideSrd !== undefined);

  // 2. Paired recordSideData (upstream Plutonium spell sideData skipped by default except safe img)
  const rawRecordImg = typeof recordSideData?.img === "string" && recordSideData.img.trim()
    ? recordSideData.img.trim()
    : null;
  const skipUpstreamSpellSideData = prop === "spell" && library !== "ours" && !useUpstreamSpellSideData;
  if (!skipUpstreamSpellSideData && recordSideData && typeof recordSideData === "object" && !Array.isArray(recordSideData)) {
    current = mergeSideDataDefinitions(current, recordSideData);
    if (recordSideData.img !== undefined) iconRecipe = null;
    if (hasSubstantiveAutomationSideData(recordSideData)) {
      usedRecipe = false;
      recipeId = null;
      recipeOrigin = null;
      recipeTemplate = null;
    }
    if (recordSideData.ignoreSrdActivities === true) {
      overrideSrd = true;
    }
  }

  // 3. Builtin errata & ours errata
  for (const entry of matchedBuiltinErrata) applyEntry(entry, true);
  if (oursEntry && oursEntry.priority === "errata") applyEntry(oursEntry, true);

  // 4. Inline sideData & inline neptuniumRecipe (englishRaw -> chineseRaw)
  for (const rawNode of [englishRaw, chineseRaw]) {
    const inlineSd = extractInlineSideData(rawNode);
    if (inlineSd) {
      current = mergeSideDataDefinitions(current, inlineSd);
      if (inlineSd.img !== undefined) iconRecipe = null;
      if (hasSubstantiveAutomationSideData(inlineSd)) {
        usedRecipe = false;
        recipeId = null;
        recipeOrigin = null;
        recipeTemplate = null;
      }
      if (inlineSd.ignoreSrdActivities === true) overrideSrd = true;
    }
    const inlineRec = extractInlineRecipe(rawNode);
    if (inlineRec) {
      const normalizedInline = inlineRec.match
        ? inlineRec
        : /** @type {RuleRecipe} */ ({
            ...inlineRec,
            match: {
              prop,
              source,
              ...(englishName ? { englishName } : {}),
              ...(chineseName ? { chineseName } : {}),
            },
          });
      const entry = validateAndBuildEntry(normalizedInline, "inline", false);
      if (entry) applyEntry(entry, true);
    }
  }

  // 5. Explicit extraSideData & extraRecipes
  if (extraSideData && typeof extraSideData === "object" && !Array.isArray(extraSideData)) {
    current = mergeSideDataDefinitions(current, extraSideData);
    if (extraSideData.img !== undefined) iconRecipe = null;
    if (hasSubstantiveAutomationSideData(extraSideData)) {
      usedRecipe = false;
      recipeId = null;
      recipeOrigin = null;
      recipeTemplate = null;
    }
    if (extraSideData.ignoreSrdActivities === true) overrideSrd = true;
  }
  for (const entry of matchedExtraErrata) applyEntry(entry, entry.recipe.overrideSrd !== undefined);

  // 6. Runtime world & API user recipes (highest tier by default)
  for (const entry of matchedWorldErrata) applyEntry(entry, entry.recipe.overrideSrd !== undefined);
  for (const entry of matchedApiErrata) applyEntry(entry, entry.recipe.overrideSrd !== undefined);

  const sideDataImg = typeof current?.img === "string" && current.img.trim()
    ? current.img.trim()
    : rawRecordImg;

  return {
    sideData: current,
    sideDataImg,
    iconRecipe,
    usedRecipe,
    recipeId,
    recipeOrigin,
    recipeTemplate,
    overrideSrd,
    warnings,
  };
}
