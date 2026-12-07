// @ts-check

import { sourceMaterialFacts, sourceSpellLevel } from "./source-facts.mjs";
import { converterComposeHints } from "./compose-base.mjs";
import { conversionNotice } from "./conversion-notice.mjs";
import { detectSaveDamageMode, extractSpellSemantics } from "./semantics/index.mjs";
import { mapSemanticsToActivities } from "./dnd5e/activity-mapper.mjs";
import { resolveAutomationLocale } from "./dnd5e/automation-labels.mjs";
import {
  BOOK_LABEL_MAP,
  DEFAULT_SPELL_IMG,
  SELF_AOE_TYPE_MAP,
  SPELL_SCHOOL_MAP,
  TIMED_DURATION_MAP,
  TIME_UNIT_MAP,
  applySystemDotOverrides,
  buildAsciiIdentifier,
  computeConversionHash,
  convertSourceMeta,
  formatDisplayName,
} from "./conversion-utils.mjs";
import {
  resolveEntityIconWithPrecedence,
  resolveSpellDefaultIcon,
} from "./core-icon-resolver.mjs";
import { mergeSideData } from "./side-data.mjs";
import { resolveEffectiveAutomation } from "./recipes/index.mjs";
import {
  VALID_DAMAGE_TYPES,
  applyAttackOtherActivityPolicy,
  normalizeDamageTypeToken,
  sanitizeInnateSpellActivities,
} from "./dnd5e/dnd5e-rules.mjs";
import {
  flattenAstBlocks,
  flattenAstInline,
  renderSpellDescription,
  sourceLanguage,
  stripTags,
} from "./text-renderer.mjs";

export {
  BOOK_LABEL_MAP,
  SPELL_SCHOOL_MAP,
  applySystemDotOverrides,
  buildAsciiIdentifier,
  convertSourceMeta,
};

/** @typedef {import('../../../types/fiveetools.d.ts').UniRecord} UniRecord */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').ConversionNotice} ConversionNotice */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eActiveEffectData} Dnd5eActiveEffectData */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eActivity} Dnd5eActivity */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eSpellDocumentData} Dnd5eSpellDocumentData */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eSpellSource} Dnd5eSpellSource */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eSpellSystemData} Dnd5eSpellSystemData */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellAutomationSource} SpellAutomationSource */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellConversionOptions} SpellConversionOptions */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellConversionResult} SpellConversionResult */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellDisplayNameMode} SpellDisplayNameMode */
/** @typedef {import('../../../types/rule-semantics.d.ts').RuleSemanticsIr} RuleSemanticsIr */
/** @typedef {import('../../../types/rule-semantics.d.ts').TargetAreaIr} TargetAreaIr */
/** @typedef {import('../../../types/snapshot.d.ts').SpellShardRecord} SpellShardRecord */

/**
 * Format spell display name according to requested `nameMode`.
 * @param {{
 *   englishName?: string | null,
 *   chineseName?: string | null,
 *   nameMode?: SpellDisplayNameMode,
 * }} params
 * @returns {string}
 */
export function formatSpellDisplayName(params) {
  return formatDisplayName(params);
}

/**
 * Build a Truesight-compatible ASCII kebab-case `system.identifier` from the English spell name.
 * @param {unknown} englishName
 * @returns {string}
 */
export function buildSpellIdentifier(englishName) {
  return buildAsciiIdentifier(englishName);
}

/**
 * Convert `5etools-uni` `stats.castingTime[0]` to `dnd5e` activation structure.
 * @param {UniRecord} uni
 * @param {ConversionNotice[]} warnings
 * @returns {{ type: string, value: number | null, condition: string }}
 */
function convertActivation(uni, warnings) {
  const castingTime = uni.stats?.castingTime;
  const rawTime = Array.isArray(castingTime) && castingTime[0] && typeof castingTime[0] === "object"
    ? /** @type {Record<string, unknown>} */ (castingTime[0])
    : null;

  if (!rawTime) {
    warnings.push(conversionNotice("spell-casting-time-missing"));
    return { type: "special", value: null, condition: "" };
  }

  const rawUnit = typeof rawTime.unit === "string" ? rawTime.unit.trim() : "";
  const mappedType = TIME_UNIT_MAP[rawUnit.toLowerCase()];
  if (!mappedType) {
    warnings.push(conversionNotice("spell-casting-time-unit-unknown", { unit: rawUnit }));
  }
  const type = mappedType ?? "special";

  const rawNum = typeof rawTime.number === "number" && Number.isFinite(rawTime.number)
    ? rawTime.number
    : null;
  let value = rawNum;
  if (type === "action" || type === "bonus" || type === "reaction" || type === "special") {
    value = rawNum && rawNum > 1 ? rawNum : null;
  } else if (value === null) {
    value = 1;
  }

  const condition = typeof rawTime.condition === "string" ? stripTags(rawTime.condition.trim()) : "";
  return { type, value, condition };
}

/**
 * Convert `5etools-uni` `stats.range` + Stage-1 extracted AoE/target semantics onto `dnd5e` `system.range` and `system.target`.
 * @param {UniRecord} uni
 * @param {TargetAreaIr | null} approxTarget
 * @param {ConversionNotice[]} warnings
 * @returns {{
 *   range: { value: string, units: string, special: string },
 *   target: Dnd5eSpellSystemData["target"],
 * }}
 */
function convertRangeAndTarget(uni, approxTarget, warnings) {
  const stats = uni.stats ?? {};
  const rawRange = stats.range && typeof stats.range === "object" && !Array.isArray(stats.range)
    ? /** @type {Record<string, unknown>} */ (stats.range)
    : null;

  /** @type {{ value: string, units: string, special: string }} */
  let range = { value: "", units: "spec", special: "" };
  const template = {
    count: "",
    contiguous: false,
    type: "",
    size: "",
    width: "",
    height: "",
    units: "ft",
  };

  if (!rawRange) {
    warnings.push(conversionNotice("spell-range-missing"));
  } else {
    const rangeType = typeof rawRange.type === "string" ? rawRange.type.trim().toLowerCase() : "point";
    const distObj = rawRange.distance && typeof rawRange.distance === "object" && !Array.isArray(rawRange.distance)
      ? /** @type {Record<string, unknown>} */ (rawRange.distance)
      : {};
    const distTypeRaw = typeof distObj.type === "string" ? distObj.type.trim() : "";
    const distType = distTypeRaw.toLowerCase();
    const amountStr = typeof distObj.amount === "number" && Number.isFinite(distObj.amount)
      ? String(distObj.amount)
      : "";

    if (rangeType === "special") {
      range = { value: "", units: "spec", special: "" };
    } else if (SELF_AOE_TYPE_MAP[rangeType]) {
      range = { value: "", units: "self", special: "" };
      template.type = SELF_AOE_TYPE_MAP[rangeType];
      template.size = amountStr;
      template.units = distType === "miles" || distType === "mile" || distType === "mi" ? "mi" : "ft";
    } else if (rangeType === "point") {
      if (distType === "feet" || distType === "foot" || distType === "ft") {
        range = { value: amountStr, units: "ft", special: "" };
      } else if (distType === "miles" || distType === "mile" || distType === "mi") {
        range = { value: amountStr, units: "mi", special: "" };
      } else if (distType === "yards" || distType === "yard" || distType === "yd" || distType === "yds") {
        range = { value: amountStr ? String(Number(amountStr) * 3) : "", units: "ft", special: "" };
      } else if (distType === "touch") {
        range = { value: "", units: "touch", special: "" };
      } else if (distType === "self") {
        range = { value: "", units: "self", special: "" };
      } else if (distType === "sight") {
        range = { value: "", units: "spec", special: "Sight" };
      } else if (distType === "unlimited") {
        range = { value: "", units: "any", special: "" };
      } else if (distType === "unlimited same plane") {
        range = { value: "", units: "spec", special: "Unlimited on the same plane" };
      } else if (distType === "plane") {
        range = { value: "", units: "spec", special: "Same plane" };
      } else {
        const embeddedFt = /^(\d+)\s*(?:feet|foot|ft)$/i.exec(distType);
        const embeddedMi = /^(\d+)\s*(?:miles?|mi)$/i.exec(distType);
        if (embeddedFt) {
          range = { value: embeddedFt[1], units: "ft", special: "" };
        } else if (embeddedMi) {
          range = { value: embeddedMi[1], units: "mi", special: "" };
        } else {
          const label = amountStr && distTypeRaw ? `${amountStr} ${distTypeRaw}` : (distTypeRaw || "Special");
          if (distTypeRaw) {
            warnings.push(conversionNotice("spell-range-distance-unknown", { distance: distTypeRaw, label }));
          }
          range = { value: "", units: "spec", special: label };
        }
      }
    } else {
      warnings.push(conversionNotice("spell-range-type-unknown", { type: rangeType }));
    }
  }

  const approx = approxTarget ?? {
    template: { type: "", size: "", width: "", height: "", count: "", contiguous: false, units: "ft" },
    affects: { count: "", type: "", choice: false, special: "" },
  };

  if (!template.type && approx.template.type) {
    template.type = approx.template.type;
    template.size = approx.template.size;
    template.width = approx.template.width;
    template.height = approx.template.height;
    template.units = approx.template.units;
  } else if (template.type === "line" && !template.width && approx.template.width) {
    template.width = approx.template.width;
  }

  const areaTags = new Set(Array.isArray(stats.areaTags) ? stats.areaTags : []);
  if (!template.type && (areaTags.has("S") || areaTags.has("R")) && (range.units === "ft" || range.units === "mi") && range.value) {
    const primaryText = uni.text?.en ?? uni.text?.zh;
    const plainProse = flattenAstBlocks(primaryText?.entries, { lang: uni.text?.en ? "en" : "zh" });
    if (/\bwithin range\b|(?:射程|范围)内[^。；]{0,6}(?:的)?(?:除你之外)?(?:每个|每名|所有)生物/i.test(plainProse)) {
      template.type = areaTags.has("S") ? "sphere" : "radius";
      template.size = range.value;
      template.units = range.units;
    }
  }
  const affects = {
    count: approx.affects.count,
    type: approx.affects.type,
    choice: approx.affects.choice,
    special: approx.affects.special,
  };

  if (!affects.type) {
    if (areaTags.has("ST") || areaTags.has("MT")) {
      affects.type = Array.isArray(stats.miscTags) && stats.miscTags.includes("OBJ") ? "creatureOrObject" : "creature";
    } else if (range.units === "self" && !template.type) {
      affects.type = "self";
    } else if (template.type) {
      affects.type = "creature";
    }
  }
  if (!affects.count && areaTags.has("ST") && !areaTags.has("MT")) {
    affects.count = "1";
  }

  return {
    range,
    target: { template, affects },
  };
}

/**
 * Convert `5etools-uni` `stats.duration[0]` into `dnd5e` duration + seconds + concentration flag.
 * @param {UniRecord} uni
 * @param {ConversionNotice[]} warnings
 * @returns {{
 *   duration: { value: string, units: string, special: string },
 *   concentration: boolean,
 *   seconds: number | null,
 * }}
 */
function convertDuration(uni, warnings) {
  const durList = uni.stats?.duration;
  const d0 = Array.isArray(durList) && durList[0] && typeof durList[0] === "object"
    ? /** @type {Record<string, unknown>} */ (durList[0])
    : null;

  if (!d0) {
    warnings.push(conversionNotice("spell-duration-missing"));
    return {
      duration: { value: "", units: "spec", special: "" },
      concentration: Boolean(uni.stats?.concentration),
      seconds: null,
    };
  }

  const concentration = d0.concentration === true || Boolean(uni.stats?.concentration);
  const durType = typeof d0.type === "string" ? d0.type.trim().toLowerCase() : "";

  if (durType === "instant") {
    return { duration: { value: "", units: "inst", special: "" }, concentration, seconds: null };
  }
  if (durType === "permanent") {
    return { duration: { value: "", units: "perm", special: "" }, concentration, seconds: null };
  }
  if (durType === "special") {
    return { duration: { value: "", units: "spec", special: "" }, concentration, seconds: null };
  }

  if (durType === "timed") {
    const inner = d0.duration && typeof d0.duration === "object" && !Array.isArray(d0.duration)
      ? /** @type {Record<string, unknown>} */ (d0.duration)
      : {};
    const innerType = typeof inner.type === "string" ? inner.type.trim().toLowerCase() : "";
    const mapped = TIMED_DURATION_MAP[innerType];
    const rawAmount = typeof inner.amount === "number" && Number.isFinite(inner.amount) ? inner.amount : 1;

    if (!mapped) {
      warnings.push(conversionNotice("spell-duration-unit-unknown", { unit: innerType }));
      return {
        duration: { value: "", units: "spec", special: innerType },
        concentration,
        seconds: null,
      };
    }

    const finalAmount = rawAmount * mapped.multiplier;
    const seconds = finalAmount * mapped.factorSeconds;
    return {
      duration: { value: String(finalAmount), units: mapped.unit, special: "" },
      concentration,
      seconds: seconds > 0 ? seconds : null,
    };
  }

  warnings.push(conversionNotice("spell-duration-type-unknown", { type: durType }));
  return {
    duration: { value: "", units: "spec", special: durType },
    concentration,
    seconds: null,
  };
}

/**
 * Convert `5etools-uni` spell material component AST text, consumption, and copper-to-gold cost.
 * @param {UniRecord} uni
 * @param {string} descriptionLanguage
 * @returns {{ value: string, consumed?: boolean, cost?: number, supply: number }}
 */
function convertMaterials(uni, descriptionLanguage) {
  const zhText = flattenAstInline(uni.text?.zh?.materialText, { lang: "zh" }).trim();
  const enText = flattenAstInline(uni.text?.en?.materialText, { lang: "en" }).trim();
  const useZh = Boolean(zhText) && (descriptionLanguage !== "en" || !enText);
  const value = useZh ? zhText : enText;

  const { materialCost, materialConsumed } = sourceMaterialFacts(uni.stats?.components);
  return {
    value,
    ...(materialCost !== undefined ? { cost: materialCost } : {}),
    ...(materialConsumed !== undefined ? { consumed: materialConsumed } : {}),
    supply: 0,
  };
}

/**
 * Generate default structured activities & status ActiveEffects via Stage-2 mapper.
 * @param {RuleSemanticsIr} semantics
 * @param {{
 *   level: number | null,
 *   activation: { type: string, value: number | null, condition: string },
 *   spellDurationSeconds: number | null,
 *   buffEffectBaseName?: string,
 *   fallbackImg?: string,
 *   locale?: import('../../../types/rule-semantics.d.ts').AutomationLabelLocale,
 *   canonicalKey: string,
 * }} ctx
 * @returns {{
 *   activities: Record<string, Dnd5eActivity>,
 *   effects: Dnd5eActiveEffectData[],
 *   warnings: ConversionNotice[],
 * }}
 */
function buildGeneratedSpellAutomation(semantics, ctx) {
  const spellSlot = ctx.level !== null && ctx.level > 0 && ctx.activation.type !== "";
  const mapped = mapSemanticsToActivities(semantics, {
    canonicalSeed: ctx.canonicalKey,
    activation: ctx.activation,
    spellSlot,
    durationSeconds: ctx.spellDurationSeconds,
    fallbackEffectImg: ctx.fallbackImg ?? DEFAULT_SPELL_IMG,
    ...(ctx.buffEffectBaseName ? { buffEffectBaseName: ctx.buffEffectBaseName } : {}),
    ...(ctx.locale ? { locale: ctx.locale } : {}),
  });

  return {
    activities: mapped.activities,
    effects: mapped.effects,
    warnings: [],
  };
}

/**
 * Convert a `5etools-uni` `SpellShardRecord` cleanly into native Foundry V13 / `dnd5e` `5.3.x` spell document JSON.
 * Pure domain function with zero Node or Foundry global dependencies.
 * @param {SpellShardRecord} record
 * @param {SpellConversionOptions} options
 * @returns {SpellConversionResult}
 */
export function convertSpellRecord(record, options) {
  if (!record || typeof record !== "object" || !record.identity) {
    throw new Error("convertSpellRecord requires a valid SpellShardRecord with identity.");
  }
  const snapshotId = typeof options?.snapshotId === "string" ? options.snapshotId.trim() : "";
  if (!snapshotId) {
    throw new Error("convertSpellRecord requires a non-empty options.snapshotId.");
  }

  const uni = record.uni;
  if (!uni || typeof uni !== "object") {
    throw new Error(`Spell "${record.identity.key}" is missing its 5etools-uni record.`);
  }
  const stats = uni.stats ?? {};

  const rawLevel = stats.level;
  if (rawLevel != null && sourceSpellLevel(stats) === null) {
    throw new Error(`Spell "${record.identity.key}" has invalid spell level "${String(rawLevel)}".`);
  }

  /** @type {ConversionNotice[]} */
  const warnings = [];
  /** @type {string[]} */
  const degradationReasons = [];
  let degraded = false;

  let level = sourceSpellLevel(stats);
  if (level === null) {
    degraded = true;
    degradationReasons.push("spell-level-missing");
    warnings.push(conversionNotice("spell-level-missing"));
  } else if (level > 9) {
    warnings.push(conversionNotice("epic-level-clamped", { level }));
    level = 9;
    degraded = true;
    degradationReasons.push("epic-level-clamped");
  }

  const rawSchool = typeof stats.school === "string" ? stats.school.trim() : "";
  const school = SPELL_SCHOOL_MAP[rawSchool.toUpperCase()] ?? SPELL_SCHOOL_MAP[rawSchool.toLowerCase()] ?? "";
  if (!rawSchool) {
    warnings.push(conversionNotice("spell-school-missing"));
  } else if (!school) {
    warnings.push(conversionNotice("spell-school-unknown", { school: rawSchool }));
  }

  const nameMode = options.nameMode ?? "zh";
  const descriptionLanguage = sourceLanguage(uni.text, options.descriptionLanguage);
  const desc = renderSpellDescription(record, { descriptionLanguage });
  const automationLocale = resolveAutomationLocale(desc.usedLanguage);
  const englishName = record.identity.englishName ?? uni.text?.en?.name ?? null;
  const chineseName = record.identity.chineseName ?? uni.text?.zh?.name ?? null;
  const displayName = formatSpellDisplayName({ englishName, chineseName, nameMode });

  if (!displayName) {
    throw new Error(`Spell "${record.identity.key}" produced an empty display name.`);
  }

  const hasEnglish = Boolean(uni.text?.en);
  const semantics = extractSpellSemantics(uni, {
    level,
    isEnglishAuthoritative: hasEnglish,
  });
  const activation = convertActivation(uni, warnings);
  const { range, target } = convertRangeAndTarget(uni, semantics.target ?? null, warnings);
  const { duration, concentration, seconds } = convertDuration(uni, warnings);
  const materials = convertMaterials(uni, descriptionLanguage);
  const sourceMeta = convertSourceMeta(record.identity, uni.meta);

  const compObj = stats.components && typeof stats.components === "object" && !Array.isArray(stats.components)
    ? /** @type {Record<string, unknown>} */ (stats.components)
    : {};
  /** @type {string[]} */
  const properties = [];
  if (compObj.vocal) properties.push("vocal");
  if (compObj.somatic) properties.push("somatic");
  if (compObj.material) properties.push("material");
  if (concentration) properties.push("concentration");
  if (stats.ritual === true) properties.push("ritual");

  const resolvedAuto = resolveEffectiveAutomation({
    prop: "spell",
    source: record.identity.source,
    englishName,
    chineseName,
    library: record.identity.library,
    recordSideData: record.sideData,
    recordRecipe: record.recipe,
    extraRecipes: options.extraRecipes,
    useUpstreamSpellSideData: options.useUpstreamSpellSideData,
    context: {
      level: level ?? 0,
      durationSeconds: seconds,
      isSpell: true,
      activation,
    },
  });
  warnings.push(...resolvedAuto.warnings);
  const effectiveSideData = resolvedAuto.sideData;

  /** @type {string[]} */
  const spellDamageTypes = [];
  if (Array.isArray(stats.damageInflict)) {
    for (const rawDt of stats.damageInflict) {
      const mappedDt = normalizeDamageTypeToken(rawDt);
      if (VALID_DAMAGE_TYPES.has(mappedDt) && !spellDamageTypes.includes(mappedDt)) {
        spellDamageTypes.push(mappedDt);
      }
    }
  }
  if (semantics.clauses) {
    for (const cl of semantics.clauses) {
      if (cl.role === "heal") continue;
      for (const term of cl.terms) {
        for (const dt of term.types) {
          if (dt && !spellDamageTypes.includes(dt)) {
            spellDamageTypes.push(dt);
          }
        }
      }
    }
  }
  const spellIsHealing = (Array.isArray(stats.miscTags) && stats.miscTags.includes("HL"))
    || Boolean(semantics.clauses?.some(cl => cl.role === "heal"));

  const enrichedSpellImg = resolveSpellDefaultIcon({
    school: school || rawSchool,
    englishName,
    chineseName,
    damageTypes: spellDamageTypes.length > 0 ? spellDamageTypes : null,
    isHealing: spellIsHealing,
  });
  const img = resolveEntityIconWithPrecedence({
    sideDataImg: resolvedAuto.sideDataImg ?? effectiveSideData?.img,
    defaultImg: options.defaultImg,
    enrichedDefaultImg: enrichedSpellImg,
    fallbackImg: DEFAULT_SPELL_IMG,
    warnings,
    contextPrefix: "spell",
  });

  const isOngoingDuration = Boolean(
    duration.units
    && duration.units !== "inst"
    && !(duration.units === "round" && seconds !== null && seconds <= 6),
  );
  const hasMultipleCastingTimes = Array.isArray(stats.castingTime) && stats.castingTime.length > 1;

  const generated = buildGeneratedSpellAutomation(semantics, {
    level,
    activation,
    spellDurationSeconds: seconds,
    canonicalKey: record.identity.key,
    buffEffectBaseName: displayName,
    fallbackImg: img,
    locale: automationLocale,
  });

  warnings.push(...generated.warnings);

  /** @type {Dnd5eSpellSystemData} */
  const system = {
    identifier: buildSpellIdentifier(englishName),
    description: {
      value: desc.html,
      chat: "",
    },
    source: sourceMeta,
    ...(level !== null ? { level } : {}),
    school,
    activation,
    duration,
    range,
    target,
    properties,
    materials,
    method: "spell",
    prepared: level === 0 ? 2 : 0,
    ability: "",
    activities: generated.activities,
    uses: {
      spent: 0,
      max: "",
      recovery: [],
    },
    advancement: [],
  };

  const merged = mergeSideData({
    system,
    generatedActivities: generated.activities,
    generatedEffects: generated.effects,
    sideData: effectiveSideData,
    canonicalKey: record.identity.key,
    level: level ?? undefined,
    activation,
    warnings,
    fallbackImg: img,
    rulesEdition: record.identity.rulesEdition,
    isSpell: true,
    defaultOnSave: semantics?.defaultOnSave ?? detectSaveDamageMode(flattenAstBlocks((uni.text?.en ?? uni.text?.zh)?.entries)),
    entityDamageTypes: spellDamageTypes,
    isOngoingDuration,
    hasMultipleCastingTimes,
    locale: automationLocale,
    parentEnglishName: englishName,
    parentDisplayName: displayName,
  });

  system.activities = merged.activities;
  sanitizeInnateSpellActivities(system, warnings);
  applyAttackOtherActivityPolicy(system.activities, {
    unconditionalOnHitSave: Boolean(semantics?.hasUnconditionalOnHitSave),
    warnings,
  });

  const usedRecipeAutomation = Boolean(resolvedAuto.usedRecipe && merged.usedSideDataAutomation);
  /** @type {SpellAutomationSource} */
  const automationSource = usedRecipeAutomation
    ? "recipe"
    : (merged.usedSideDataAutomation
      ? "side-data"
      : (hasEnglish ? "english-structured" : "chinese-structured"));

  /** @type {Record<string, unknown>} */
  const flags = {
    neptunium: {
      schemaVersion: 1,
      snapshotId,
      key: record.identity.key,
      prop: "spell",
      source: record.identity.source,
      rulesEdition: record.identity.rulesEdition,
      library: record.identity.library,
      pairingStatus: record.pairingStatus,
      englishName,
      chineseName,
      conversionHash: "",
      textLanguage: desc.usedLanguage,
      automationSource,
      ...(usedRecipeAutomation && resolvedAuto.recipeId ? { recipeId: resolvedAuto.recipeId } : {}),
      ...(usedRecipeAutomation && resolvedAuto.recipeOrigin ? { recipeOrigin: resolvedAuto.recipeOrigin } : {}),
      degraded,
      degradationReasons: [...new Set(degradationReasons)],
      missingSourceFields: [
        ...(level === null ? ["level"] : []),
        ...(!rawSchool ? ["school"] : []),
        ...(compObj.material && materials.cost === undefined ? ["materialCost"] : []),
        ...(compObj.material && materials.consumed === undefined ? ["materialConsumed"] : []),
        ...desc.missingText,
      ],
    },
  };

  if (merged.riders) {
    flags.dnd5e = { riders: merged.riders };
  }
  if (effectiveSideData?.flags && typeof effectiveSideData.flags === "object" && !Array.isArray(effectiveSideData.flags)) {
    for (const [ns, val] of Object.entries(effectiveSideData.flags)) {
      if (ns === "neptunium" || !val || typeof val !== "object") continue;
      flags[ns] = structuredClone(val);
    }
  }

  const conversionHash = computeConversionHash({
    name: displayName,
    img,
    system,
    effects: merged.effects,
  });
  (/** @type {Record<string, unknown>} */ (flags.neptunium)).conversionHash = conversionHash;

  /** @type {Dnd5eSpellDocumentData} */
  const document = {
    name: displayName,
    type: "spell",
    img,
    system,
    effects: merged.effects,
    flags: /** @type {Dnd5eSpellDocumentData["flags"]} */ (flags),
  };

  return {
    document,
    warnings,
    degraded,
    ...converterComposeHints(resolvedAuto, img, options.defaultImg),
  };
}
