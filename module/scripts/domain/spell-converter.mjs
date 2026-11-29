// @ts-check

import {
  applySpellCantripScaling,
  applySpellUpcastScaling,
  buildConditionEffects,
  extractStandardConditions,
  getDamageOnSaveMode,
  parseApproximateTargetInfo,
  parseDamageBlocks,
  parseSavingThrowData,
  partitionSpellEntryStrings,
  runActivityManager,
} from "./activity-engine.mjs";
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
  deterministicFoundryId,
  formatDisplayName,
} from "./conversion-utils.mjs";
import { mergeSideData } from "./side-data.mjs";
import { renderSpellDescription } from "./text-renderer.mjs";

export {
  BOOK_LABEL_MAP,
  SPELL_SCHOOL_MAP,
  applySystemDotOverrides,
  buildAsciiIdentifier,
  convertSourceMeta,
};

/** @typedef {import('../../../types/fiveetools.d.ts').Raw5etoolsSpell} Raw5etoolsSpell */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eActiveEffectData} Dnd5eActiveEffectData */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eActivity} Dnd5eActivity */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eSpellDocumentData} Dnd5eSpellDocumentData */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eSpellSource} Dnd5eSpellSource */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eSpellSystemData} Dnd5eSpellSystemData */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellAutomationSource} SpellAutomationSource */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellConversionOptions} SpellConversionOptions */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellConversionResult} SpellConversionResult */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellDisplayNameMode} SpellDisplayNameMode */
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
 * Convert 5etools `time[0]` to `dnd5e` activation structure (`Bundle.js:134798`).
 * @param {Raw5etoolsSpell} structuralSpell
 * @param {Raw5etoolsSpell | null} chineseSpell
 * @param {string} descriptionLanguage
 * @param {string[]} warnings
 * @returns {{ type: string, value: number | null, condition: string }}
 */
function convertActivation(structuralSpell, chineseSpell, descriptionLanguage, warnings) {
  const rawTime = Array.isArray(structuralSpell.time) && structuralSpell.time[0]
    && typeof structuralSpell.time[0] === "object"
    ? /** @type {Record<string, unknown>} */ (structuralSpell.time[0])
    : null;

  if (!rawTime) {
    warnings.push("Missing casting time; defaulted to special.");
    return { type: "special", value: null, condition: "" };
  }

  const rawUnit = typeof rawTime.unit === "string" ? rawTime.unit.trim() : "";
  const mappedType = TIME_UNIT_MAP[rawUnit.toLowerCase()];
  if (!mappedType) {
    warnings.push(`Unrecognized casting time unit "${rawUnit}"; defaulted to special.`);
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

  const zhTime0 = Array.isArray(chineseSpell?.time) && chineseSpell.time[0]
    && typeof chineseSpell.time[0] === "object"
    ? /** @type {Record<string, unknown>} */ (chineseSpell.time[0])
    : null;

  let condition = "";
  if (descriptionLanguage !== "en" && typeof zhTime0?.condition === "string" && zhTime0.condition.trim()) {
    condition = zhTime0.condition.trim();
  } else if (typeof rawTime.condition === "string") {
    condition = rawTime.condition.trim();
  }

  return { type, value, condition };
}

/**
 * Convert 5etools `range` + English AoE/target prose onto `dnd5e` `system.range` and `system.target`
 * (`Bundle.js:134533..134728`).
 * @param {Raw5etoolsSpell} structuralSpell
 * @param {Raw5etoolsSpell | null} englishSpell
 * @param {string[]} warnings
 * @returns {{
 *   range: { value: string, units: string, special: string },
 *   target: Dnd5eSpellSystemData["target"],
 * }}
 */
function convertRangeAndTarget(structuralSpell, englishSpell, warnings) {
  const rawRange = structuralSpell.range && typeof structuralSpell.range === "object" && !Array.isArray(structuralSpell.range)
    ? /** @type {Record<string, unknown>} */ (structuralSpell.range)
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
    warnings.push("Missing spell range; defaulted to special.");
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
      template.units = distType === "miles" ? "mi" : "ft";
    } else if (rangeType === "point") {
      if (distType === "feet") {
        range = { value: amountStr, units: "ft", special: "" };
      } else if (distType === "miles") {
        range = { value: amountStr, units: "mi", special: "" };
      } else if (distType === "yards") {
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
      } else {
        const label = amountStr && distTypeRaw ? `${amountStr} ${distTypeRaw}` : (distTypeRaw || "Special");
        if (distTypeRaw) {
          warnings.push(`Unrecognized range distance type "${distTypeRaw}"; mapped to special ("${label}").`);
        }
        range = { value: "", units: "spec", special: label };
      }
    } else {
      warnings.push(`Unrecognized spell range type "${rangeType}"; defaulted to special.`);
    }
  }

  const foundryAttackType = Array.isArray(englishSpell?.spellAttack)
    ? (englishSpell.spellAttack.includes("R") ? "rsak" : (englishSpell.spellAttack.includes("M") ? "msak" : null))
    : null;
  const approx = englishSpell
    ? parseApproximateTargetInfo({ entries: englishSpell.entries, foundryAttackType })
    : {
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

  const areaTags = new Set(Array.isArray(structuralSpell.areaTags) ? structuralSpell.areaTags : []);
  const affects = {
    count: approx.affects.count,
    type: approx.affects.type,
    choice: approx.affects.choice,
    special: approx.affects.special,
  };

  if (!affects.type) {
    if (areaTags.has("ST") || areaTags.has("MT")) {
      affects.type = structuralSpell.miscTags?.includes("OBJ") ? "creatureOrObject" : "creature";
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
 * Convert 5etools `duration[0]` into `dnd5e` duration + seconds + concentration flag (`Bundle.js:134505`).
 * @param {Raw5etoolsSpell} structuralSpell
 * @param {string[]} warnings
 * @returns {{
 *   duration: { value: string, units: string, special: string },
 *   concentration: boolean,
 *   seconds: number | null,
 * }}
 */
function convertDuration(structuralSpell, warnings) {
  const d0 = Array.isArray(structuralSpell.duration) && structuralSpell.duration[0]
    && typeof structuralSpell.duration[0] === "object"
    ? /** @type {Record<string, unknown>} */ (structuralSpell.duration[0])
    : null;

  if (!d0) {
    warnings.push("Missing spell duration; defaulted to special.");
    return {
      duration: { value: "", units: "spec", special: "" },
      concentration: false,
      seconds: null,
    };
  }

  const concentration = d0.concentration === true;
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
      warnings.push(`Unrecognized timed duration unit "${innerType}"; defaulted to special.`);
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

  warnings.push(`Unrecognized duration type "${durType}"; defaulted to special.`);
  return {
    duration: { value: "", units: "spec", special: durType },
    concentration,
    seconds: null,
  };
}

/**
 * Convert spell material component text, consumption, and copper-to-gold cost (`Bundle.js:134786`).
 * @param {Raw5etoolsSpell} structuralSpell
 * @param {Raw5etoolsSpell | null} chineseSpell
 * @param {string} descriptionLanguage
 * @returns {{ value: string, consumed: boolean, cost: number, supply: number }}
 */
function convertMaterials(structuralSpell, chineseSpell, descriptionLanguage) {
  const rawMat = structuralSpell.components?.m;
  const zhMat = chineseSpell?.components?.m;

  /** @param {unknown} m */
  const readText = m => {
    if (typeof m === "string") return m.trim();
    if (m && typeof m === "object" && !Array.isArray(m)) {
      const text = (/** @type {Record<string, unknown>} */ (m)).text;
      return typeof text === "string" ? text.trim() : "";
    }
    return "";
  };

  const value = descriptionLanguage !== "en"
    ? (readText(zhMat) || readText(rawMat))
    : (readText(rawMat) || readText(zhMat));

  let consumed = false;
  let cost = 0;
  if (rawMat && typeof rawMat === "object" && !Array.isArray(rawMat)) {
    const obj = /** @type {Record<string, unknown>} */ (rawMat);
    consumed = Boolean(obj.consume);
    if (typeof obj.cost === "number" && Number.isFinite(obj.cost) && obj.cost > 0) {
      cost = Number((obj.cost / 100).toFixed(2));
    }
  }

  return { value, consumed, cost, supply: 0 };
}

/**
 * Generate default English-structured activities & status ActiveEffects (`Bundle.js:134056..134942`).
 * Strictly skips rule extraction on `zh-only` spells so Chinese prose is never guessed.
 * @param {SpellShardRecord} record
 * @param {{
 *   level: number,
 *   activation: { type: string, value: number | null, condition: string },
 *   spellDurationSeconds: number | null,
 *   canonicalKey: string,
 * }} ctx
 * @returns {{
 *   activities: Record<string, Dnd5eActivity>,
 *   effects: Dnd5eActiveEffectData[],
 *   warnings: string[],
 *   degraded: boolean,
 *   degradationReasons: string[],
 * }}
 */
function buildGeneratedSpellAutomation(record, ctx) {
  /** @type {string[]} */
  const warnings = [];
  const englishSpell = record.english;
  const spellSlot = ctx.level > 0 && ctx.activation.type !== "";

  if (!englishSpell) {
    warnings.push("Spell is missing English structural source; degraded safely to a utility activity without text rule guessing.");
    return {
      activities: runActivityManager({
        canonicalSeed: `${ctx.canonicalKey}|zh-degraded`,
        activation: ctx.activation,
        spellSlot,
        damageBlocks: [],
      }),
      effects: [],
      warnings,
      degraded: true,
      degradationReasons: ["zh-only-no-english-structure"],
    };
  }

  const { strsMain, strCantripScaling } = partitionSpellEntryStrings(englishSpell.entries);
  const entityDamageTypes = Array.isArray(englishSpell.damageInflict)
    ? englishSpell.damageInflict.filter(t => typeof t === "string" && t.length > 0)
    : [];

  const damageBlocks = parseDamageBlocks({
    strs: strsMain,
    mode: "player",
    isSpell: true,
    entityDamageTypes,
  });

  if (ctx.level === 0) {
    applySpellCantripScaling({
      strCantripScaling,
      scalingLevelDice: englishSpell.scalingLevelDice,
      damageBlocks,
    });
  } else if (englishSpell.entriesHigherLevel) {
    const joinedMain = strsMain.join(" ");
    applySpellUpcastScaling({
      entriesHigherLevel: englishSpell.entriesHigherLevel,
      damageBlocks,
      damageTypesApprox: entityDamageTypes,
      onSaveMode: getDamageOnSaveMode(joinedMain),
      isRelaxedDamageAdding: !englishSpell.miscTags?.includes("HL"),
    });
  }

  const attackTags = Array.isArray(englishSpell.spellAttack) ? englishSpell.spellAttack : [];
  const hasAttackTag = attackTags.length > 0;
  const attackTypeValue = attackTags.includes("R") ? "ranged" : "melee";

  const saveMeta = parseSavingThrowData({
    entries: strsMain,
    isSpell: true,
    fallbackSaveAbilities: Array.isArray(englishSpell.savingThrow) ? englishSpell.savingThrow : null,
  });

  const conditions = extractStandardConditions(strsMain.join(" "), englishSpell.conditionInflict);
  const effects = buildConditionEffects({
    conditions,
    canonicalKey: ctx.canonicalKey,
    durationSeconds: ctx.spellDurationSeconds,
    fallbackImg: DEFAULT_SPELL_IMG,
  });

  const isSummonSpell = Boolean(englishSpell.miscTags?.includes("SMN"));

  const activities = runActivityManager({
    canonicalSeed: ctx.canonicalKey,
    activation: ctx.activation,
    spellSlot,
    isSummonSpell,
    attackMeta: hasAttackTag
      ? {
          isAttack: true,
          attackTypeValue,
          attackTypeClassification: "spell",
          attackAbility: "",
          attackBonus: "",
          attackFlat: false,
        }
      : null,
    saveMeta,
    damageBlocks,
    effectIds: effects.map(e => e._id),
  });

  return {
    activities,
    effects,
    warnings,
    degraded: false,
    degradationReasons: [],
  };
}

/**
 * Convert a paired `SpellShardRecord` cleanly into native Foundry V13 / `dnd5e` `5.3.x` spell document JSON.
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

  const structuralSpell = record.english ?? record.chinese;
  if (!structuralSpell || typeof structuralSpell !== "object") {
    throw new Error(`Spell "${record.identity.key}" has neither English nor Chinese data.`);
  }

  const rawLevel = structuralSpell.level;
  if (typeof rawLevel !== "number" || !Number.isInteger(rawLevel) || rawLevel < 0) {
    throw new Error(`Spell "${record.identity.key}" has invalid spell level "${String(rawLevel)}".`);
  }

  if (typeof structuralSpell.school !== "string" || !structuralSpell.school.trim()) {
    throw new Error(`Spell "${record.identity.key}" is missing a valid school code.`);
  }

  /** @type {string[]} */
  const warnings = [];
  /** @type {string[]} */
  const degradationReasons = [];
  let degraded = false;

  let level = rawLevel;
  if (rawLevel > 9) {
    level = 9;
    degraded = true;
    degradationReasons.push("epic-level-clamped");
    warnings.push(`Spell level ${rawLevel} exceeds dnd5e 5.3 max (9); clamped to 9.`);
  }

  const rawSchoolCode = structuralSpell.school.trim().toUpperCase();
  const school = SPELL_SCHOOL_MAP[rawSchoolCode] ?? "";
  if (!school) {
    warnings.push(`Unrecognized spell school code "${structuralSpell.school}"; left blank.`);
  }

  const nameMode = options.nameMode ?? "zh";
  const descriptionLanguage = options.descriptionLanguage ?? "zh";
  const englishName = record.identity.englishName ?? record.english?.name ?? null;
  const chineseName = record.identity.chineseName ?? record.chinese?.name ?? null;
  const displayName = formatSpellDisplayName({ englishName, chineseName, nameMode });

  if (!displayName) {
    throw new Error(`Spell "${record.identity.key}" produced an empty display name.`);
  }

  const activation = convertActivation(structuralSpell, record.chinese, descriptionLanguage, warnings);
  const { range, target } = convertRangeAndTarget(structuralSpell, record.english, warnings);
  const { duration, concentration, seconds } = convertDuration(structuralSpell, warnings);
  const materials = convertMaterials(structuralSpell, record.chinese, descriptionLanguage);
  const sourceMeta = convertSourceMeta(record.identity, structuralSpell);
  const desc = renderSpellDescription(record, { descriptionLanguage });

  /** @type {string[]} */
  const properties = [];
  if (structuralSpell.components?.v) properties.push("vocal");
  if (structuralSpell.components?.s) properties.push("somatic");
  if (structuralSpell.components?.m) properties.push("material");
  if (concentration) properties.push("concentration");
  const metaObj = structuralSpell.meta && typeof structuralSpell.meta === "object" && !Array.isArray(structuralSpell.meta)
    ? /** @type {Record<string, unknown>} */ (structuralSpell.meta)
    : null;
  if (metaObj?.ritual === true) properties.push("ritual");

  const img = (typeof record.sideData?.img === "string" && record.sideData.img.trim())
    || options.defaultImg
    || DEFAULT_SPELL_IMG;

  const generated = buildGeneratedSpellAutomation(record, {
    level,
    activation,
    spellDurationSeconds: seconds,
    canonicalKey: record.identity.key,
  });

  warnings.push(...generated.warnings);
  if (generated.degraded) {
    degraded = true;
    degradationReasons.push(...generated.degradationReasons);
  }

  /** @type {Dnd5eSpellSystemData} */
  const system = {
    identifier: buildSpellIdentifier(englishName),
    description: {
      value: desc.html,
      chat: "",
    },
    source: sourceMeta,
    level,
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
    system: /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (system)),
    generatedActivities: generated.activities,
    generatedEffects: generated.effects,
    sideData: record.sideData,
    canonicalKey: record.identity.key,
    level,
    activation,
    warnings,
    fallbackImg: img,
  });

  system.activities = merged.activities;

  /** @type {SpellAutomationSource} */
  const automationSource = merged.usedSideDataAutomation
    ? "side-data"
    : (generated.degraded ? "zh-degraded" : "english-structured");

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
      degraded,
      degradationReasons: [...new Set(degradationReasons)],
    },
  };

  if (merged.riders) {
    flags.dnd5e = { riders: merged.riders };
  }
  if (record.sideData?.flags && typeof record.sideData.flags === "object" && !Array.isArray(record.sideData.flags)) {
    for (const [ns, val] of Object.entries(record.sideData.flags)) {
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
  };
}
