// @ts-check

import { computeConversionHash } from "./conversion-utils.mjs";

/** @typedef {import('../../../types/foundry-dnd5e.d.ts').CprAutomationCandidate} CprAutomationCandidate */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').ExternalAutomationProbeSummary} ExternalAutomationProbeSummary */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').MedkitProviderScope} MedkitProviderScope */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').PreferExternalAutomationMode} PreferExternalAutomationMode */
/** @typedef {import('../../../types/fiveetools.d.ts').RulesEdition} RulesEdition */

export const NEPTUNIUM_MEDKIT_SOURCE = "neptunium";
export const DEFAULT_MEDKIT_PRIORITY = 100;
export const DEFAULT_PREFER_EXTERNAL_MODE = /** @type {PreferExternalAutomationMode} */ ("player-and-standalone");

export const PREFER_EXTERNAL_MODES = /** @type {readonly PreferExternalAutomationMode[]} */ (
  Object.freeze(["off", "player-and-standalone", "all"])
);

export const MEDKIT_PROVIDER_SCOPES = /** @type {readonly MedkitProviderScope[]} */ (
  Object.freeze(["recipes-only", "all", "off"])
);

export const EXTERNAL_AUTOMATION_FLAG_MODULES = Object.freeze([
  "chris-premades",
  "gambits-premades",
  "midi-item-showcase-community",
]);

const NON_MECHANICAL_SYSTEM_KEYS = new Set([
  "description",
  "unidentified",
  "source",
  "prepared",
  "equipped",
  "attuned",
  "quantity",
  "favorites",
  "levels",
]);

const EXTERNAL_SOURCE_LABELS = /** @type {Readonly<Record<string, string>>} */ (Object.freeze({
  "chris-premades": "CPR",
  "gambits-premades": "GPS",
  "midi-item-showcase-community": "MISC",
  "automated-crafted-creations": "ACC",
}));

/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
function isPlainObject(value) {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

/**
 * @param {unknown} payload
 * @returns {boolean}
 */
function hasActiveModulePayload(payload) {
  if (isPlainObject(payload)) return Object.keys(payload).length > 0;
  if (typeof payload === "string") return payload.trim().length > 0;
  return payload === true;
}

/**
 * Normalize `preferExternalAutomationOnImport` setting values safely.
 * @param {unknown} raw
 * @returns {PreferExternalAutomationMode}
 */
export function normalizePreferExternalMode(raw) {
  if (raw === "player-and-standalone" || raw === "all" || raw === "off") return raw;
  return DEFAULT_PREFER_EXTERNAL_MODE;
}

/**
 * Normalize `medkitProviderScope` setting values safely.
 * @param {unknown} raw
 * @returns {MedkitProviderScope}
 */
export function normalizeMedkitProviderScope(raw) {
  if (raw === "recipes-only" || raw === "all" || raw === "off") return raw;
  return "recipes-only";
}

/**
 * Normalize `medkitPriority` numeric setting safely (smaller number = higher CPR Medkit priority).
 * @param {unknown} raw
 * @returns {number}
 */
export function normalizeMedkitPriority(raw) {
  const num = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(num)) return DEFAULT_MEDKIT_PRIORITY;
  const rounded = Math.trunc(num);
  return Math.max(-1000, Math.min(10000, rounded));
}

/**
 * Map CPR rule tags (`"legacy"` / `"modern"` / `"2014"` / `"2024"`) into Neptunium `RulesEdition`.
 * @param {unknown} rawRules
 * @returns {RulesEdition}
 */
export function normalizeCprRulesToEdition(rawRules) {
  if (typeof rawRules !== "string") return "unknown";
  const norm = rawRules.trim().toLowerCase();
  if (norm === "2014" || norm === "legacy") return "2014";
  if (norm === "2024" || norm === "modern") return "2024";
  return "unknown";
}

/**
 * Map Neptunium `RulesEdition` to CPR `rules` query option (`"legacy"` / `"modern"`).
 * @param {unknown} edition
 * @returns {"legacy" | "modern" | undefined}
 */
export function editionToCprRules(edition) {
  if (edition === "2014" || edition === "legacy") return "legacy";
  if (edition === "2024" || edition === "modern") return "modern";
  return undefined;
}

/**
 * Read applied Medkit `source` identifier from a document or `flags` record (`flags["chris-premades"].info.source`).
 * @param {unknown} docOrFlags
 * @returns {string | null}
 */
export function getAppliedMedkitSource(docOrFlags) {
  if (!isPlainObject(docOrFlags)) return null;
  const flags = isPlainObject(docOrFlags.flags) ? docOrFlags.flags : docOrFlags;
  const cpr = isPlainObject(flags["chris-premades"]) ? flags["chris-premades"] : null;
  const info = isPlainObject(cpr?.info) ? cpr.info : null;
  return typeof info?.source === "string" && info.source.trim() ? info.source.trim() : null;
}

/**
 * Read applied Medkit `version` string from a document or `flags` record (`flags["chris-premades"].info.version`).
 * @param {unknown} docOrFlags
 * @returns {string | null}
 */
export function getAppliedMedkitVersion(docOrFlags) {
  if (!isPlainObject(docOrFlags)) return null;
  const flags = isPlainObject(docOrFlags.flags) ? docOrFlags.flags : docOrFlags;
  const cpr = isPlainObject(flags["chris-premades"]) ? flags["chris-premades"] : null;
  const info = isPlainObject(cpr?.info) ? cpr.info : null;
  if (typeof info?.version === "string" && info.version.trim()) return info.version.trim();
  if (typeof info?.version === "number" && Number.isFinite(info.version)) return String(info.version);
  return null;
}

/**
 * Return `true` when `flags["chris-premades"]` records ONLY Neptunium-managed Medkit state
 * (and carries no CPR custom macros, CPR identifiers, generic configs, or GPS/MISC takeover payloads).
 * @param {unknown} flags
 * @returns {boolean}
 */
export function isNeptuniumMedkitManagedFlags(flags) {
  if (!isPlainObject(flags)) return false;
  if (hasActiveModulePayload(flags["gambits-premades"]) || hasActiveModulePayload(flags["midi-item-showcase-community"])) {
    return false;
  }
  const cpr = flags["chris-premades"];
  if (!isPlainObject(cpr)) return false;
  const info = isPlainObject(cpr.info) ? cpr.info : null;
  if (!info || info.source !== NEPTUNIUM_MEDKIT_SOURCE) return false;
  if (typeof info.identifier === "string" && info.identifier.trim().length > 0) return false;
  if (hasActiveModulePayload(cpr.macros) || hasActiveModulePayload(cpr.embeddedMacros) || hasActiveModulePayload(cpr.config)) {
    return false;
  }
  return true;
}

/**
 * Detect whether `flags` carries any genuine external automation takeover (`chris-premades`,
 * `gambits-premades`, or `midi-item-showcase-community`), excluding pure Neptunium-managed Medkit markers.
 * @param {unknown} flags
 * @returns {string[]}
 */
export function listExternalAutomationFlagModules(flags) {
  if (!isPlainObject(flags)) return [];
  /** @type {string[]} */
  const modules = [];
  for (const modId of EXTERNAL_AUTOMATION_FLAG_MODULES) {
    if (modId === "chris-premades" && isNeptuniumMedkitManagedFlags(flags)) {
      continue;
    }
    if (hasActiveModulePayload(flags[modId])) {
      modules.push(modId);
    }
  }
  return modules;
}

/**
 * Return `true` if any external automation module (`chris-premades` / `gambits-premades` / `midi-item-showcase-community`)
 * has taken over the document represented by `flags`.
 * @param {unknown} flags
 * @returns {boolean}
 */
export function hasExternalAutomationFlags(flags) {
  return listExternalAutomationFlagModules(flags).length > 0;
}

/**
 * Strip localized human-readable display fields from activities so client `nameMode` / `descriptionLanguage`
 * settings never cause cross-client Medkit version drift.
 * @param {unknown} activitiesRaw
 * @returns {Record<string, unknown>}
 */
function stripActivityDisplayText(activitiesRaw) {
  if (!isPlainObject(activitiesRaw)) return {};
  /** @type {Record<string, unknown>} */
  const out = {};
  for (const [id, rawAct] of Object.entries(activitiesRaw)) {
    if (!isPlainObject(rawAct)) continue;
    const act = structuredClone(rawAct);
    delete act.name;
    delete act.description;
    delete act.chooseDamageInstruction;
    delete act.img;
    if (isPlainObject(act.activation)) {
      delete act.activation.condition;
    }
    out[id] = act;
  }
  return out;
}

/**
 * Strip localized display fields and runtime timestamps from effects for pure mechanical hashing.
 * @param {unknown} effectsRaw
 * @returns {Record<string, unknown>[]}
 */
function stripEffectDisplayText(effectsRaw) {
  if (!Array.isArray(effectsRaw)) return [];
  return effectsRaw
    .filter(isPlainObject)
    .map(rawEff => {
      const eff = structuredClone(rawEff);
      delete eff.name;
      delete eff.description;
      delete eff.img;
      delete eff.origin;
      delete eff._stats;
      return eff;
    });
}

/**
 * Compute a deterministic mechanical version fingerprint (`"<originTag>+<8hex>"`) for Medkit update tracking.
 * Independent of client `nameMode`, `descriptionLanguage`, display names, artwork paths, and document `conversionHash`.
 * @param {unknown} docData
 * @returns {string}
 */
export function computeNeptuniumMedkitVersion(docData) {
  const doc = isPlainObject(docData) ? docData : {};
  const sys = isPlainObject(doc.system) ? doc.system : {};
  const flags = isPlainObject(doc.flags) ? doc.flags : {};
  const np = isPlainObject(flags.neptunium) ? flags.neptunium : {};
  const dnd5e = isPlainObject(flags.dnd5e) ? flags.dnd5e : {};

  /** @type {Record<string, unknown>} */
  const mechanicalSystem = {};
  for (const [key, val] of Object.entries(sys)) {
    if (NON_MECHANICAL_SYSTEM_KEYS.has(key) || val === undefined) continue;
    mechanicalSystem[key] = key === "activities"
      ? stripActivityDisplayText(val)
      : structuredClone(val);
  }

  /** @type {Record<string, unknown>} */
  const extraFlags = {};
  for (const [ns, val] of Object.entries(flags)) {
    if (ns === "neptunium" || ns === "dnd5e" || ns === "chris-premades" || ns === "babele") continue;
    if (val !== undefined) extraFlags[ns] = structuredClone(val);
  }

  const autoSource = typeof np.automationSource === "string" && np.automationSource.trim()
    ? np.automationSource.trim()
    : "native";
  const recipeOrigin = typeof np.recipeOrigin === "string" && np.recipeOrigin.trim()
    ? np.recipeOrigin.trim()
    : "";
  const originTag = autoSource === "recipe" ? (recipeOrigin || "recipe") : autoSource;

  const fullHash = computeConversionHash({
    type: typeof doc.type === "string" ? doc.type : "item",
    rulesEdition: typeof np.rulesEdition === "string"
      ? np.rulesEdition
      : (isPlainObject(sys.source) && typeof sys.source.rules === "string" ? sys.source.rules : "unknown"),
    automationSource: autoSource,
    recipeId: typeof np.recipeId === "string" ? np.recipeId : null,
    recipeOrigin: recipeOrigin || null,
    system: mechanicalSystem,
    effects: stripEffectDisplayText(doc.effects),
    riders: dnd5e.riders ?? null,
    extraFlags,
  });

  return `${originTag}+${fullHash.slice(0, 8)}`;
}

/**
 * Compare applied Medkit version against current Neptunium candidate version using CPR status codes:
 * `1` = Up to Date, `0` = Out of Date, `-1` = No matching Neptunium automation.
 * @param {string | null | undefined} appliedVersion
 * @param {string | null | undefined} currentVersion
 * @returns {-1 | 0 | 1}
 */
export function compareNeptuniumMedkitVersion(appliedVersion, currentVersion) {
  if (typeof currentVersion !== "string" || !currentVersion.trim()) return -1;
  if (typeof appliedVersion !== "string" || !appliedVersion.trim()) return 0;
  return appliedVersion.trim() === currentVersion.trim() ? 1 : 0;
}

/**
 * Determine whether post-import CPR / GPS handover should run for a newly imported or dropped Item.
 * Compendium pack targets never trigger automated Medkit takeover.
 * @param {{
 *   mode: PreferExternalAutomationMode,
 *   targetKind: "world" | "actor" | "pack" | "npc-embedded",
 *   actorType?: string | null,
 *   hasClassItem?: boolean,
 *   itemType?: string | null,
 *   explicitOverride?: boolean | null | undefined,
 * }} params
 * @returns {boolean}
 */
export function shouldHandoverOnImport({
  mode,
  targetKind,
  actorType = null,
  hasClassItem = false,
  itemType = null,
  explicitOverride = undefined,
}) {
  if (!itemType || targetKind === "pack") return false;
  if (explicitOverride === false) return false;
  if (explicitOverride === true) return true;

  const normalizedMode = normalizePreferExternalMode(mode);
  if (normalizedMode === "off") return false;
  if (normalizedMode === "all") return true;

  // "player-and-standalone": standalone world items and character (PC) actors
  if (targetKind === "world") return true;
  if (targetKind === "actor") {
    return actorType === "character" || Boolean(hasClassItem);
  }
  return false;
}

/**
 * Select the highest-priority non-Neptunium external automation candidate from `getAllAutomations` results.
 * @param {readonly CprAutomationCandidate[] | null | undefined} automations
 * @returns {CprAutomationCandidate | null}
 */
export function selectExternalAutomationCandidate(automations) {
  if (!Array.isArray(automations) || automations.length === 0) return null;
  const externals = automations
    .filter(entry =>
      entry
      && typeof entry.source === "string"
      && entry.source.trim()
      && entry.source.trim() !== NEPTUNIUM_MEDKIT_SOURCE
      && entry.document != null,
    )
    .map((entry, idx) => ({
      entry,
      idx,
      prio: typeof entry.priority === "number" && Number.isFinite(entry.priority) ? entry.priority : Infinity,
    }));
  if (externals.length === 0) return null;
  externals.sort((a, b) => (a.prio - b.prio) || (a.idx - b.idx));
  return externals[0].entry;
}

/**
 * Summarize available external automation providers for read-only preview badges/toggles.
 * @param {readonly CprAutomationCandidate[] | null | undefined} automations
 * @returns {ExternalAutomationProbeSummary}
 */
export function summarizeExternalAutomations(automations) {
  if (!Array.isArray(automations) || automations.length === 0) {
    return { available: false, preferredSource: null, sources: [] };
  }
  const externals = automations
    .filter(entry =>
      entry
      && typeof entry.source === "string"
      && entry.source.trim()
      && entry.source.trim() !== NEPTUNIUM_MEDKIT_SOURCE
      && entry.document != null,
    )
    .map((entry, idx) => ({
      source: entry.source.trim(),
      idx,
      prio: typeof entry.priority === "number" && Number.isFinite(entry.priority) ? entry.priority : Infinity,
    }));
  if (externals.length === 0) {
    return { available: false, preferredSource: null, sources: [] };
  }
  externals.sort((a, b) => (a.prio - b.prio) || (a.idx - b.idx));
  /** @type {string[]} */
  const sources = [];
  for (const item of externals) {
    if (!sources.includes(item.source)) sources.push(item.source);
  }
  return {
    available: sources.length > 0,
    preferredSource: sources[0] ?? null,
    sources,
  };
}

/**
 * Format an external Medkit module ID into a concise tabletop label (`CPR`, `GPS`, `MISC`, `ACC`).
 * @param {string | null | undefined} source
 * @returns {string}
 */
export function formatExternalSourceShortLabel(source) {
  if (typeof source !== "string") return "";
  const clean = source.trim();
  if (!clean) return "";
  return EXTERNAL_SOURCE_LABELS[clean] ?? clean;
}

/**
 * Anti-noise exposure guard for Medkit `getAllAutomations`:
 * under default `"recipes-only"` scope, unautomated items only light up yellow when a declarative recipe applies,
 * while items already taken over by CPR/GPS/MISC or Neptunium also expose Neptunium as a switchable fallback.
 * @param {{
 *   scope: MedkitProviderScope,
 *   isRecipe: boolean,
 *   appliedSource: string | null,
 *   hasExternalTakeover: boolean,
 * }} params
 * @returns {boolean}
 */
export function shouldExposeNeptuniumMedkitCandidate({
  scope,
  isRecipe,
  appliedSource,
  hasExternalTakeover,
}) {
  const normScope = normalizeMedkitProviderScope(scope);
  if (normScope === "off") return false;
  if (normScope === "all") return true;
  if (isRecipe) return true;
  if (appliedSource === NEPTUNIUM_MEDKIT_SOURCE) return true;
  return Boolean(hasExternalTakeover || (appliedSource && appliedSource !== NEPTUNIUM_MEDKIT_SOURCE));
}

/**
 * Idempotently merge/replace the `"neptunium"` candidate in a CPR `getAllAutomations` list,
 * keeping existing candidates ahead on priority ties and preserving ascending priority sort.
 * @param {readonly CprAutomationCandidate[]} existingAutomations
 * @param {CprAutomationCandidate | null} neptuniumCandidate
 * @returns {CprAutomationCandidate[]}
 */
export function mergeNeptuniumMedkitCandidate(existingAutomations, neptuniumCandidate) {
  const filtered = (Array.isArray(existingAutomations) ? existingAutomations : [])
    .filter(entry => entry && entry.source !== NEPTUNIUM_MEDKIT_SOURCE);
  const combined = neptuniumCandidate ? [...filtered, neptuniumCandidate] : filtered;
  return combined
    .map((entry, idx) => ({
      entry,
      idx,
      prio: typeof entry.priority === "number" && Number.isFinite(entry.priority) ? entry.priority : Infinity,
    }))
    .sort((a, b) => (a.prio - b.prio) || (a.idx - b.idx))
    .map(wrapper => wrapper.entry);
}
