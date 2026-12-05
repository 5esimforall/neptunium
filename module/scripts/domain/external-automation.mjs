// @ts-check

/** @typedef {import('../../../types/foundry-dnd5e.d.ts').CprAutomationCandidate} CprAutomationCandidate */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').ExternalAutomationProbeSummary} ExternalAutomationProbeSummary */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').PreferExternalAutomationMode} PreferExternalAutomationMode */

export const LEGACY_MEDKIT_SOURCE = "neptunium";
export const DEFAULT_PREFER_EXTERNAL_MODE = /** @type {PreferExternalAutomationMode} */ ("player-and-standalone");

export const EXTERNAL_AUTOMATION_FLAG_MODULES = Object.freeze([
  "chris-premades",
  "gambits-premades",
  "midi-item-showcase-community",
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
export function getAppliedAutomationSource(docOrFlags) {
  if (!isPlainObject(docOrFlags)) return null;
  const flags = isPlainObject(docOrFlags.flags) ? docOrFlags.flags : docOrFlags;
  const cpr = isPlainObject(flags["chris-premades"]) ? flags["chris-premades"] : null;
  const info = isPlainObject(cpr?.info) ? cpr.info : null;
  return typeof info?.source === "string" && info.source.trim() ? info.source.trim() : null;
}

// ItemMedkit.update stamps all three providers in CPR info. GPS also identifies
// automated items by gpsUuid; MISC's catalogue version is not an applied Item flag.
export const LEGACY_STAMP_PATHS = ["chris-premades.info.source", "chris-premades.info.version", "chris-premades.info.rules"];
export const AUTOMATION_CONTROL_PATHS = [
  ...LEGACY_STAMP_PATHS, "chris-premades.info.identifier", "chris-premades.macros",
  "chris-premades.embeddedMacros", "chris-premades.config.generic", "chris-premades.castActivities",
  "chris-premades.activityIdentifiers", "chris-premades.hiddenActivities", "chris-premades.spellActivities",
  "gambits-premades.gpsUuid",
];

/** @param {unknown} value @param {string} path @returns {unknown} */
export function readFlagPath(value, path) {
  return path.split(".").reduce((obj, key) => isPlainObject(obj) ? obj[key] : undefined, value);
}

/** Identify applied versions without treating preferences, effect state or the containing
 * CPR namespace as proof that CPR supplied the mechanics.
 * @param {unknown} flags */
export function automationOwnership(flags, actor = false) {
  const source = getAppliedAutomationSource(flags);
  const version = readFlagPath(flags, "chris-premades.info.version");
  const providers = new Set(source && source !== LEGACY_MEDKIT_SOURCE ? [source] : []);
  if ((!source || source === LEGACY_MEDKIT_SOURCE) && (
    (!actor && readFlagPath(flags, "chris-premades.info.identifier")) || readFlagPath(flags, "chris-premades.macros")
    || readFlagPath(flags, "chris-premades.embeddedMacros") || readFlagPath(flags, "chris-premades.config.generic")
  )) providers.add("chris-premades");
  if (readFlagPath(flags, "gambits-premades.gpsUuid")) providers.add("gambits-premades");
  // Direct MISC compendium Items can carry the executable entry point without a Medkit receipt.
  const macro = readFlagPath(flags, "midi-qol.onUseMacroName");
  if (typeof macro === "string" && /(?:^|[\],])\s*function\.MISC\.macros\./.test(macro)) providers.add("midi-item-showcase-community");
  return { source, version: typeof version === "string" || typeof version === "number" ? version : null,
    providers: [...providers], legacyMedkitSource: source === LEGACY_MEDKIT_SOURCE };
}

/** Unknown provider payloads still receive ordinary refresh protection, but do not authorize a reset.
 * @param {unknown} flags @returns {string[]} */
export function listExternalAutomationFlagModules(flags) {
  if (!isPlainObject(flags)) return [];
  const { source, providers } = automationOwnership(flags);
  const modules = new Set(providers);
  for (const id of EXTERNAL_AUTOMATION_FLAG_MODULES) {
    if (id === "chris-premades" && source) continue; // May just hold another provider's receipt.
    let payload = flags[id];
    if (id === "chris-premades" && isPlainObject(payload)) {
      // CPR keeps per-item preferences alongside its receipt; preferences alone aren't active mechanics.
      const { config, customConfig: _sheetOptions, ...other } = payload;
      payload = isPlainObject(config) && config.generic ? { ...other, generic: config.generic } : other;
    }
    if (isPlainObject(payload) && Object.values(payload).every(v => isPlainObject(v) && !Object.keys(v).length)) continue;
    if (hasActiveModulePayload(payload)) modules.add(id);
  }
  return [...modules];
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
      && entry.source.trim() !== LEGACY_MEDKIT_SOURCE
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
