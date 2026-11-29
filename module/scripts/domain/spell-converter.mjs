// @ts-check

import { buildSpellActivitiesAndEffects, computeConversionHash } from "./spell-activities.mjs";
import { renderSpellDescription } from "./text-renderer.mjs";

/** @typedef {import('../../../types/fiveetools.d.ts').Raw5etoolsSpell} Raw5etoolsSpell */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eSpellDocumentData} Dnd5eSpellDocumentData */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eSpellSource} Dnd5eSpellSource */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eSpellSystemData} Dnd5eSpellSystemData */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellConversionOptions} SpellConversionOptions */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellConversionResult} SpellConversionResult */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellDisplayNameMode} SpellDisplayNameMode */
/** @typedef {import('../../../types/snapshot.d.ts').SpellShardRecord} SpellShardRecord */

const DEFAULT_SPELL_IMG = "systems/dnd5e/icons/svg/items/spell.svg";

/** @type {Readonly<Record<string, string>>} */
export const SPELL_SCHOOL_MAP = Object.freeze({
  A: "abj",
  C: "con",
  D: "div",
  E: "enc",
  V: "evo",
  I: "ill",
  N: "nec",
  T: "trs",
});

/** @type {Readonly<Record<string, string>>} */
export const BOOK_LABEL_MAP = Object.freeze({
  PHB: "PHB 2014",
  XPHB: "PHB 2024",
  DMG: "DMG 2014",
  XDMG: "DMG 2024",
  MM: "MM 2014",
  XMM: "MM 2024",
});

/** @type {Readonly<Record<string, string>>} */
const TIME_UNIT_MAP = Object.freeze({
  action: "action",
  bonus: "bonus",
  "bonus action": "bonus",
  reaction: "reaction",
  minute: "minute",
  minutes: "minute",
  hour: "hour",
  hours: "hour",
  special: "special",
  "free action": "special",
  none: "special",
});

/** @type {Readonly<Record<string, string>>} */
const SELF_AOE_TYPE_MAP = Object.freeze({
  cone: "cone",
  cube: "cube",
  line: "line",
  sphere: "sphere",
  radius: "radius",
  cylinder: "cylinder",
  emanation: "radius",
  hemisphere: "sphere",
});

/** @type {Readonly<Record<string, { unit: string, multiplier: number, factorSeconds: number }>>} */
const TIMED_DURATION_MAP = Object.freeze({
  instant: { unit: "inst", multiplier: 0, factorSeconds: 0 },
  turn: { unit: "turn", multiplier: 1, factorSeconds: 6 },
  turns: { unit: "turn", multiplier: 1, factorSeconds: 6 },
  round: { unit: "round", multiplier: 1, factorSeconds: 6 },
  rounds: { unit: "round", multiplier: 1, factorSeconds: 6 },
  minute: { unit: "minute", multiplier: 1, factorSeconds: 60 },
  minutes: { unit: "minute", multiplier: 1, factorSeconds: 60 },
  hour: { unit: "hour", multiplier: 1, factorSeconds: 3600 },
  hours: { unit: "hour", multiplier: 1, factorSeconds: 3600 },
  day: { unit: "day", multiplier: 1, factorSeconds: 86400 },
  days: { unit: "day", multiplier: 1, factorSeconds: 86400 },
  week: { unit: "day", multiplier: 7, factorSeconds: 604800 },
  weeks: { unit: "day", multiplier: 7, factorSeconds: 604800 },
  month: { unit: "month", multiplier: 1, factorSeconds: 2592000 },
  months: { unit: "month", multiplier: 1, factorSeconds: 2592000 },
  year: { unit: "year", multiplier: 1, factorSeconds: 31536000 },
  years: { unit: "year", multiplier: 1, factorSeconds: 31536000 },
});

const RESERVED_IDENTIFIERS = new Set(["none", "unknown", "undefined", "null", "spell", "item"]);
const FORBIDDEN_DOT_PATH_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const STRING_COERCE_OVERRIDE_PATHS = new Set([
  "range.value",
  "duration.value",
  "target.template.size",
  "target.template.width",
  "target.template.height",
  "target.template.count",
  "target.affects.count",
]);

/**
 * Format spell display name according to requested `nameMode`.
 * @param {{
 *   englishName?: string | null,
 *   chineseName?: string | null,
 *   nameMode?: SpellDisplayNameMode,
 * }} params
 * @returns {string}
 */
export function formatSpellDisplayName({ englishName = null, chineseName = null, nameMode = "zh" }) {
  const en = typeof englishName === "string" ? englishName.trim() : "";
  const zh = typeof chineseName === "string" ? chineseName.trim() : "";

  if (nameMode === "en") {
    return en || zh;
  }
  if (nameMode === "bilingual") {
    if (zh && en && zh !== en) {
      return `${zh} ${en}`;
    }
    return zh || en;
  }
  return zh || en;
}

/**
 * Build a Truesight-compatible ASCII kebab-case `system.identifier` from an English entity name.
 * Returns `""` when no valid lowercase ASCII identifier can be derived.
 * @param {unknown} englishName
 * @param {Set<string> | null} [extraReserved]
 * @returns {string}
 */
export function buildAsciiIdentifier(englishName, extraReserved = null) {
  if (typeof englishName !== "string") return "";
  const cleaned = englishName
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/['’]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

  if (!cleaned || RESERVED_IDENTIFIERS.has(cleaned) || extraReserved?.has(cleaned)) {
    return "";
  }
  if (!/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(cleaned)) {
    return "";
  }
  return cleaned;
}

/**
 * Build a Truesight-compatible ASCII kebab-case `system.identifier` from the English spell name.
 * Returns `""` when no valid lowercase ASCII identifier can be derived.
 * @param {unknown} englishName
 * @returns {string}
 */
export function buildSpellIdentifier(englishName) {
  return buildAsciiIdentifier(englishName);
}

/**
 * Convert 5etools `time[0]` to `dnd5e` activation structure.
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
 * Flatten raw strings from English `entries` (excluding cantrip scaling paragraphs).
 * @param {unknown} node
 * @param {string[]} out
 */
function collectRawStrings(node, out) {
  if (typeof node === "string") {
    out.push(node);
    return;
  }
  if (Array.isArray(node)) {
    for (const child of node) collectRawStrings(child, out);
    return;
  }
  if (node && typeof node === "object") {
    const obj = /** @type {Record<string, unknown>} */ (node);
    if (typeof obj.entry === "string") out.push(obj.entry);
    if (Array.isArray(obj.entries)) collectRawStrings(obj.entries, out);
    if (Array.isArray(obj.items)) collectRawStrings(obj.items, out);
  }
}

/**
 * Attempt to extract point-origin AoE template dimensions from English spell prose.
 * @param {Raw5etoolsSpell | null} englishSpell
 * @returns {{ type: string, size: string, height: string, width: string, units: string } | null}
 */
function extractPointOriginTemplate(englishSpell) {
  if (!englishSpell || !Array.isArray(englishSpell.entries)) return null;
  /** @type {string[]} */
  const lines = [];
  collectRawStrings(englishSpell.entries, lines);
  const prose = lines.join(" ");

  const cylMatch = /\b(\d+)-foot-radius,\s*(\d+)-foot-high\s+cylinder\b/i.exec(prose);
  if (cylMatch) {
    return { type: "cylinder", size: cylMatch[1], height: cylMatch[2], width: "", units: "ft" };
  }

  const radiusMatch = /\b(\d+)-foot-radius\s+(sphere|cylinder|emanation)\b/i.exec(prose);
  if (radiusMatch) {
    const rawShape = radiusMatch[2].toLowerCase();
    return {
      type: rawShape === "emanation" ? "radius" : rawShape,
      size: radiusMatch[1],
      height: "",
      width: "",
      units: "ft",
    };
  }

  const lineMatch = /\b(\d+)-foot-long,\s*(\d+)-foot-wide\s+line\b/i.exec(prose);
  if (lineMatch) {
    return { type: "line", size: lineMatch[1], height: "", width: lineMatch[2], units: "ft" };
  }

  const shapeMatch = /\b(\d+)-foot(?:\s+|-)(cube|cone|line|sphere|cylinder|square|circle)\b/i.exec(prose);
  if (shapeMatch) {
    return { type: shapeMatch[2].toLowerCase(), size: shapeMatch[1], height: "", width: "", units: "ft" };
  }

  return null;
}

/**
 * Convert 5etools `range` and `areaTags` (+ English AoE prose) into `dnd5e` `range` & `target`.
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

  const rangeType = typeof rawRange?.type === "string" ? rawRange.type.trim().toLowerCase() : "";
  const dist = rawRange?.distance && typeof rawRange.distance === "object" && !Array.isArray(rawRange.distance)
    ? /** @type {Record<string, unknown>} */ (rawRange.distance)
    : null;
  const distTypeRaw = typeof dist?.type === "string" ? dist.type.trim() : "";
  const distType = distTypeRaw.toLowerCase();
  const amount = typeof dist?.amount === "number" && Number.isFinite(dist.amount) ? dist.amount : null;
  const amountStr = amount !== null ? String(amount) : "";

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

  const selfAoeTemplate = SELF_AOE_TYPE_MAP[rangeType];
  if (selfAoeTemplate) {
    range = { value: "", units: "self", special: "" };
    template.type = selfAoeTemplate;
    template.size = amountStr;
    if (distType === "miles" || distType === "mile" || distType === "mi") {
      template.units = "mi";
    } else {
      template.units = "ft";
    }
  } else if (rangeType === "special") {
    range = { value: "", units: "spec", special: "Special" };
  } else {
    const inlineFeet = /^(\d+)\s*(?:feet|ft)$/i.exec(distType);
    if (distType === "feet" || distType === "ft") {
      range = { value: amountStr, units: "ft", special: "" };
    } else if (distType === "miles" || distType === "mile" || distType === "mi") {
      range = { value: amountStr, units: "mi", special: "" };
    } else if (inlineFeet) {
      range = { value: inlineFeet[1], units: "ft", special: "" };
    } else if (distType === "touch") {
      range = { value: "", units: "touch", special: "" };
    } else if (distType === "self") {
      range = { value: "", units: "self", special: "" };
    } else if (distType === "sight") {
      range = { value: "", units: "spec", special: "Sight" };
    } else if (distType === "unlimited") {
      range = { value: "", units: "any", special: "" };
    } else {
      const label = amountStr && distTypeRaw ? `${amountStr} ${distTypeRaw}` : (distTypeRaw || "Special");
      if (distTypeRaw) {
        warnings.push(`Unrecognized range distance type "${distTypeRaw}"; mapped to special ("${label}").`);
      }
      range = { value: "", units: "spec", special: label };
    }
  }

  if (!template.type) {
    const pointTemplate = extractPointOriginTemplate(englishSpell);
    if (pointTemplate) {
      template.type = pointTemplate.type;
      template.size = pointTemplate.size;
      template.width = pointTemplate.width;
      template.height = pointTemplate.height;
      template.units = pointTemplate.units;
    }
  }

  const areaTags = new Set(Array.isArray(structuralSpell.areaTags) ? structuralSpell.areaTags : []);
  const affects = {
    count: "",
    type: "",
    choice: false,
    special: "",
  };

  if (areaTags.has("ST") && !areaTags.has("MT")) {
    affects.count = "1";
    affects.type = "creature";
  } else if (areaTags.has("MT")) {
    affects.type = "creature";
  } else if (range.units === "self" && !template.type) {
    affects.type = "self";
  } else if (template.type) {
    affects.type = "creature";
  }

  return {
    range,
    target: { template, affects },
  };
}

/**
 * Convert 5etools `duration[0]` into `dnd5e` duration + seconds + concentration flag.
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
    return {
      duration: { value: "", units: "inst", special: "" },
      concentration,
      seconds: null,
    };
  }

  if (durType === "special") {
    return {
      duration: { value: "", units: "spec", special: "" },
      concentration,
      seconds: null,
    };
  }

  if (durType === "permanent") {
    const ends = Array.isArray(d0.ends) ? d0.ends.map(e => String(e).toLowerCase()) : [];
    const units = ends.includes("dispel") ? "disp" : "perm";
    return {
      duration: { value: "", units, special: "" },
      concentration,
      seconds: null,
    };
  }

  if (durType === "timed") {
    const inner = d0.duration && typeof d0.duration === "object" && !Array.isArray(d0.duration)
      ? /** @type {Record<string, unknown>} */ (d0.duration)
      : null;
    const rawUnit = typeof inner?.type === "string" ? inner.type.trim() : "";
    const mapped = TIMED_DURATION_MAP[rawUnit.toLowerCase()];
    const rawAmount = typeof inner?.amount === "number" && Number.isFinite(inner.amount) ? inner.amount : 1;

    if (!mapped) {
      warnings.push(`Unrecognized timed duration unit "${rawUnit}"; mapped to special.`);
      return {
        duration: { value: "", units: "spec", special: rawUnit || "Special" },
        concentration,
        seconds: null,
      };
    }

    if (mapped.unit === "inst") {
      return {
        duration: { value: "", units: "inst", special: "" },
        concentration,
        seconds: null,
      };
    }

    const finalAmount = rawAmount * mapped.multiplier;
    const seconds = rawAmount * mapped.factorSeconds;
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
 * Convert spell material component text, consumption, and copper-to-gold cost.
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

  let value = "";
  if (descriptionLanguage !== "en") {
    value = readText(zhMat) || readText(rawMat);
  } else {
    value = readText(rawMat) || readText(zhMat);
  }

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
 * Build `dnd5e` `system.source` object from canonical identity + page number.
 * @param {Pick<SpellShardRecord["identity"], "library" | "rulesEdition" | "source">} identity
 * @param {{ page?: number }} structuralEntity
 * @returns {Dnd5eSpellSource}
 */
export function convertSourceMeta(identity, structuralEntity) {
  const isOfficial = identity.library === "official";
  const rules = identity.rulesEdition === "2014" || identity.rulesEdition === "2024"
    ? identity.rulesEdition
    : "";

  return {
    book: isOfficial ? (BOOK_LABEL_MAP[identity.source] ?? identity.source) : "",
    page: structuralEntity?.page != null ? String(structuralEntity.page) : "",
    custom: isOfficial ? "" : identity.source,
    license: "",
    rules,
    revision: 1,
  };
}

/**
 * Apply a flat dot-path override map onto `system` while blocking prototype pollution keys.
 * @param {Record<string, unknown>} rootObj
 * @param {Record<string, unknown>} overrides
 */
export function applySystemDotOverrides(rootObj, overrides) {
  for (const [dotPath, rawValue] of Object.entries(overrides)) {
    if (!dotPath) continue;
    const segments = dotPath.split(".");
    if (segments.some(seg => !seg || FORBIDDEN_DOT_PATH_KEYS.has(seg))) {
      throw new Error(`Unsafe sideData.system override path "${dotPath}".`);
    }

    /** @type {Record<string, unknown>} */
    let cursor = rootObj;
    for (let i = 0; i < segments.length - 1; i += 1) {
      const seg = segments[i];
      const existing = cursor[seg];
      if (!existing || typeof existing !== "object" || Array.isArray(existing)) {
        cursor[seg] = {};
      }
      cursor = /** @type {Record<string, unknown>} */ (cursor[seg]);
    }

    const leaf = segments[segments.length - 1];
    const coercedValue = STRING_COERCE_OVERRIDE_PATHS.has(dotPath) && typeof rawValue === "number"
      ? String(rawValue)
      : structuredClone(rawValue);
    cursor[leaf] = coercedValue;

    if (dotPath === "target.template.type" && coercedValue === "") {
      cursor.size = "";
      cursor.width = "";
      cursor.height = "";
      cursor.count = "";
    }
  }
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

  const actResult = buildSpellActivitiesAndEffects(record, {
    level,
    spellActivation: activation,
    spellDurationSeconds: seconds,
    canonicalKey: record.identity.key,
    descriptionLanguage,
  });

  warnings.push(...actResult.warnings);
  if (actResult.degraded) {
    degraded = true;
    degradationReasons.push(...actResult.degradationReasons);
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
    activities: actResult.activities,
    uses: {
      spent: 0,
      max: "",
      recovery: [],
    },
    advancement: [],
  };

  if (record.sideData?.system && typeof record.sideData.system === "object" && !Array.isArray(record.sideData.system)) {
    applySystemDotOverrides(/** @type {Record<string, unknown>} */ (/** @type {unknown} */ (system)), record.sideData.system);
  }

  const img = (typeof record.sideData?.img === "string" && record.sideData.img.trim())
    || options.defaultImg
    || DEFAULT_SPELL_IMG;

  const conversionHash = computeConversionHash({
    name: displayName,
    img,
    system,
    effects: actResult.effects,
  });

  /** @type {Dnd5eSpellDocumentData} */
  const document = {
    name: displayName,
    type: "spell",
    img,
    system,
    effects: actResult.effects,
    flags: {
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
        conversionHash,
        textLanguage: desc.usedLanguage,
        automationSource: actResult.automationSource,
        degraded,
        degradationReasons: [...new Set(degradationReasons)],
      },
    },
  };

  return {
    document,
    warnings,
    degraded,
  };
}
