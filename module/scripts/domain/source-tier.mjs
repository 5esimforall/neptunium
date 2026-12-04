// @ts-check

import { EXTERNAL_AUTOMATION_FLAG_MODULES } from "./cpr-medkit.mjs";
import { canReuseMechanicsForTier } from "./entry-correspondence.mjs";
import {
  ALL_OFFICIAL_PACK_IDS,
  DEFAULT_SKIP_ASSET_MODULES,
  OFFICIAL_PACKS_BY_ENTITY,
  getOfficialPackEdition,
  toPlainActivities,
  toPlainAdvancements,
  toPlainEffects,
} from "./srd-reuse.mjs";

/** @typedef {import('../../../types/correspondence.d.ts').CorrespondenceTier} CorrespondenceTier */
/** @typedef {import('../../../types/correspondence.d.ts').HotPackSafetyCheckResult} HotPackSafetyCheckResult */
/** @typedef {import('../../../types/correspondence.d.ts').LocalMechanicsReuseMode} LocalMechanicsReuseMode */
/** @typedef {import('../../../types/correspondence.d.ts').PackClassification} PackClassification */
/** @typedef {import('../../../types/fiveetools.d.ts').EntityType} EntityType */
/** @typedef {import('../../../types/fiveetools.d.ts').LibraryKind} LibraryKind */
/** @typedef {import('../../../types/fiveetools.d.ts').RulesEdition} RulesEdition */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').FoundryPackLike} FoundryPackLike */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellAutomationSource} SpellAutomationSource */

/** @type {readonly LocalMechanicsReuseMode[]} */
export const LOCAL_MECHANICS_REUSE_MODES = Object.freeze(["all", "official-only", "off"]);

/** @type {ReadonlySet<string>} */
export const EXTERNAL_AUTOMATION_MODULES = Object.freeze(new Set([
  ...EXTERNAL_AUTOMATION_FLAG_MODULES,
  "automated-crafted-creations",
]));

/** @type {ReadonlySet<string>} */
export const COMMUNITY_AGGREGATION_MODULES = Object.freeze(new Set([
  "dnd5e-collection-2024",
  "dnd5e_classpack",
  "512-library",
  "aaatransfer",
]));

const PACK_REUSE_AUTOMATION_SOURCES = new Set([
  "official-book",
  "srd-reuse",
  "installed-pack",
]);

/**
 * Normalize `localMechanicsReuseMode` setting into `"all" | "official-only" | "off"`.
 * @param {unknown} raw
 * @returns {LocalMechanicsReuseMode}
 */
export function normalizeLocalMechanicsReuseMode(raw) {
  if (typeof raw !== "string") return "all";
  const clean = raw.trim().toLowerCase();
  if (clean === "official-only" || clean === "off" || clean === "all") return clean;
  return "all";
}

/**
 * Normalize new (`localMechanicsReuseMode`, `reuseLocalVisuals`) and legacy (`reuseOfficialSrd`,
 * `reuseInstalledPackIcons`) reuse settings into one coherent decision structure.
 * @param {{
 *   localMechanicsReuseMode?: unknown,
 *   reuseLocalVisuals?: unknown,
 *   reuseOfficialSrd?: unknown,
 *   reuseInstalledPackIcons?: unknown,
 * } | null | undefined} raw
 * @returns {{
 *   localMechanicsReuseMode: LocalMechanicsReuseMode,
 *   reuseLocalVisuals: boolean,
 *   allowOfficialMechanics: boolean,
 *   allowHotPackMechanics: boolean,
 * }}
 */
export function normalizeReuseSettings(raw) {
  const input = raw && typeof raw === "object" ? raw : {};

  /** @type {LocalMechanicsReuseMode} */
  let localMechanicsReuseMode;
  if (input.localMechanicsReuseMode !== undefined && input.localMechanicsReuseMode !== null && input.localMechanicsReuseMode !== "") {
    localMechanicsReuseMode = normalizeLocalMechanicsReuseMode(input.localMechanicsReuseMode);
  } else if (input.reuseOfficialSrd === false) {
    localMechanicsReuseMode = "off";
  } else if (input.reuseOfficialSrd === true && input.reuseInstalledPackIcons === false) {
    localMechanicsReuseMode = "official-only";
  } else {
    localMechanicsReuseMode = "all";
  }

  let reuseLocalVisuals = true;
  if (typeof input.reuseLocalVisuals === "boolean") {
    reuseLocalVisuals = input.reuseLocalVisuals;
  } else if (typeof input.reuseInstalledPackIcons === "boolean" || typeof input.reuseOfficialSrd === "boolean") {
    reuseLocalVisuals = input.reuseInstalledPackIcons === true
      || (input.reuseInstalledPackIcons !== false && input.reuseOfficialSrd !== false);
  }

  return {
    localMechanicsReuseMode,
    reuseLocalVisuals,
    allowOfficialMechanics: localMechanicsReuseMode !== "off",
    allowHotPackMechanics: localMechanicsReuseMode === "all",
  };
}

/**
 * Resolve concrete edition tag (`"2014" | "2024" | null`) from pack metadata / collection suffix.
 * @param {FoundryPackLike} pack
 * @returns {"2014" | "2024" | null}
 */
function inferOfficialPackEditionFromMeta(pack) {
  const known = getOfficialPackEdition(pack.collection);
  if (known) return known;
  const rawRules = typeof pack.metadata?.flags?.dnd5e?.rules === "string"
    ? pack.metadata.flags.dnd5e.rules.trim().toLowerCase()
    : "";
  if (rawRules === "2014" || rawRules === "classic") return "2014";
  if (rawRules === "2024" || rawRules === "one") return "2024";
  const pkg = pack.metadata?.packageName || pack.collection.split(".")[0] || "";
  if (pkg === "dnd5e") {
    return /24$/.test(pack.collection) ? "2024" : "2014";
  }
  return null;
}

/**
 * Classify a Foundry compendium pack by ecosystem role without relying on a rigid closed whitelist.
 * External automation packs (`chris-premades`, `gambits-premades`, `midi-item-showcase-community`, `automated-crafted-creations`)
 * are strictly isolated from raw hot-pack scanning.
 * @param {FoundryPackLike} pack
 * @param {EntityType | null} [entityType]
 * @returns {PackClassification}
 */
export function classifyCompendiumPack(pack, entityType = null) {
  const collection = typeof pack?.collection === "string" ? pack.collection.trim() : "";
  const packageName = (typeof pack?.metadata?.packageName === "string" && pack.metadata.packageName.trim())
    ? pack.metadata.packageName.trim()
    : (collection.split(".")[0] || "");
  const packLabel = (typeof pack?.metadata?.label === "string" && pack.metadata.label.trim())
    ? pack.metadata.label.trim()
    : ((typeof pack?.title === "string" && pack.title.trim()) ? pack.title.trim() : collection);

  if (collection.startsWith("neptunium.") || packageName === "neptunium") {
    return {
      packId: collection,
      packageName,
      role: "virtual-self",
      packLabel,
      officialEdition: null,
      priorityRank: 900,
    };
  }

  if (DEFAULT_SKIP_ASSET_MODULES.has(packageName)) {
    return {
      packId: collection,
      packageName,
      role: "skip-asset",
      packLabel,
      officialEdition: null,
      priorityRank: 950,
    };
  }

  if (EXTERNAL_AUTOMATION_MODULES.has(packageName)) {
    return {
      packId: collection,
      packageName,
      role: "external-automation",
      packLabel,
      officialEdition: null,
      priorityRank: 850,
    };
  }

  const officialEdition = inferOfficialPackEditionFromMeta(pack);
  const entityTable = entityType ? OFFICIAL_PACKS_BY_ENTITY[entityType] : null;
  const entityOrder = entityTable && officialEdition ? entityTable[officialEdition] : null;
  const entityIdx = entityOrder ? entityOrder.indexOf(collection) : -1;

  if (packageName === "dnd5e") {
    return {
      packId: collection,
      packageName,
      role: "official-srd",
      packLabel,
      officialEdition: officialEdition ?? (/24$/.test(collection) ? "2024" : "2014"),
      priorityRank: 200 + (entityIdx >= 0 ? entityIdx : 50),
    };
  }

  const isExplicitOfficial = ALL_OFFICIAL_PACK_IDS.has(collection);
  const looksOfficialDndBook = packageName.startsWith("dnd-")
    && !packageName.startsWith("dnd5e")
    && (
      Boolean(pack?.metadata?.flags?.dnd5e?.sourceBook)
      || Boolean(pack?.metadata?.flags?.dnd5e?.sourceBooks)
      || pack?.metadata?.packageType === "module"
    );

  if (isExplicitOfficial || looksOfficialDndBook) {
    return {
      packId: collection,
      packageName,
      role: "official-book",
      packLabel,
      officialEdition,
      priorityRank: 100 + (entityIdx >= 0 ? entityIdx : 50),
    };
  }

  const subRole = COMMUNITY_AGGREGATION_MODULES.has(packageName) ? "community-pack" : "publisher-pack";
  return {
    packId: collection,
    packageName,
    role: "hot-pack",
    subRole,
    packLabel,
    officialEdition: null,
    priorityRank: subRole === "publisher-pack" ? 300 : 400,
  };
}

/**
 * Map a winning pack correspondence role to its persisted `flags.neptunium.automationSource` value.
 * @param {"official-book" | "official-srd" | "hot-pack"} role
 * @returns {"official-book" | "srd-reuse" | "installed-pack"}
 */
export function automationSourceForRole(role) {
  if (role === "official-book") return "official-book";
  if (role === "hot-pack") return "installed-pack";
  return "srd-reuse";
}

/**
 * Determine whether `source` represents mechanics inherited from an installed local compendium pack.
 * @param {unknown} source
 * @returns {source is "official-book" | "srd-reuse" | "installed-pack"}
 */
export function isPackReuseAutomationSource(source) {
  return typeof source === "string" && PACK_REUSE_AUTOMATION_SOURCES.has(source);
}

/**
 * Check whether an object's `flags` carry external automation macro/control state that must go through Medkit.
 * @param {unknown} flags
 * @returns {boolean}
 */
function hasForeignAutomationFlags(flags) {
  if (!flags || typeof flags !== "object" || Array.isArray(flags)) return false;
  const flagRec = /** @type {Record<string, unknown>} */ (flags);
  for (const modId of EXTERNAL_AUTOMATION_MODULES) {
    const modFlags = flagRec[modId];
    if (modFlags && typeof modFlags === "object" && !Array.isArray(modFlags) && Object.keys(modFlags).length > 0) {
      return true;
    }
  }
  const midiFlags = flagRec["midi-qol"];
  if (midiFlags && typeof midiFlags === "object" && !Array.isArray(midiFlags)) {
    const macro = (/** @type {Record<string, unknown>} */ (midiFlags)).onUseMacroName;
    if (typeof macro === "string" && macro.trim()) return true;
  }
  return false;
}

/**
 * Inspect whether a raw `system.activities` container holds valid dnd5e 5.3 activities.
 * @param {unknown} rawActivities
 * @returns {{ valid: boolean, count: number }}
 */
function inspectActivities53(rawActivities) {
  if (rawActivities == null) return { valid: true, count: 0 };
  const plain = toPlainActivities(rawActivities);
  const entries = Object.values(plain);
  if (Array.isArray(rawActivities) && entries.length < rawActivities.length) {
    return { valid: false, count: entries.length };
  }
  for (const act of entries) {
    if (!act || typeof act !== "object" || typeof act.type !== "string" || !act.type.trim()) {
      return { valid: false, count: entries.length };
    }
  }
  return { valid: true, count: entries.length };
}

/**
 * Inspect whether a candidate hot-pack document passes the dnd5e 5.3 mechanism reuse safety gate.
 * Rejects cross-edition visual-siblings, edition mismatches, official spells backed only by
 * unversioned community entries (unless explicitly grouped by Truesight), legacy 3.x shells,
 * external automation macro flags, and empty stubs that would erase synthesized mechanics.
 * @param {{
 *   candidateDoc: Record<string, unknown> | null | undefined,
 *   convertedDoc?: Record<string, unknown> | null,
 *   entityType: EntityType,
 *   matchTier: CorrespondenceTier,
 *   candidateEdition?: RulesEdition,
 *   snapshotEdition: RulesEdition,
 *   snapshotLibrary: LibraryKind | "unknown",
 *   hasExplicitPeer?: boolean,
 * }} params
 * @returns {HotPackSafetyCheckResult}
 */
export function validateHotPackMechanismCandidate({
  candidateDoc,
  convertedDoc = null,
  entityType,
  matchTier,
  candidateEdition = "unknown",
  snapshotEdition,
  snapshotLibrary,
  hasExplicitPeer = false,
}) {
  if (!candidateDoc || typeof candidateDoc !== "object") {
    return { eligible: false, reason: "missing-document" };
  }
  if (!canReuseMechanicsForTier(matchTier)) {
    return { eligible: false, reason: "tier-visual-only" };
  }

  const sys = candidateDoc.system && typeof candidateDoc.system === "object"
    ? /** @type {Record<string, unknown>} */ (candidateDoc.system)
    : {};
  const sysSrc = sys.source && typeof sys.source === "object"
    ? /** @type {Record<string, unknown>} */ (sys.source)
    : null;
  const rawSysRules = typeof sysSrc?.rules === "string" ? sysSrc.rules.trim().toLowerCase() : "";
  /** @type {RulesEdition} */
  const docEdition = rawSysRules === "2014" || rawSysRules === "classic"
    ? "2014"
    : (rawSysRules === "2024" || rawSysRules === "one" ? "2024" : "unknown");
  const effectiveCandEdition = candidateEdition !== "unknown" ? candidateEdition : docEdition;

  if (snapshotEdition === "2014" || snapshotEdition === "2024") {
    if ((effectiveCandEdition === "2014" || effectiveCandEdition === "2024") && effectiveCandEdition !== snapshotEdition) {
      return { eligible: false, reason: "edition-mismatch" };
    }
    if (snapshotLibrary === "official" && effectiveCandEdition === "unknown" && !hasExplicitPeer) {
      return { eligible: false, reason: "edition-unknown-for-official" };
    }
  }

  if (hasForeignAutomationFlags(candidateDoc.flags)) {
    return { eligible: false, reason: "foreign-automation-flags" };
  }

  const actCheck = inspectActivities53(sys.activities);
  if (!actCheck.valid) {
    return { eligible: false, reason: "invalid-activities" };
  }
  const activityCount = actCheck.count;
  const advancements = toPlainAdvancements(sys.advancement);
  const advancementCount = advancements.length;
  const effects = toPlainEffects(candidateDoc.effects);
  const effectCount = effects.length;

  const hasLegacyActionType = typeof sys.actionType === "string" && sys.actionType.trim().length > 0;
  const sysDmg = sys.damage && typeof sys.damage === "object" ? /** @type {Record<string, unknown>} */ (sys.damage) : null;
  const hasLegacyDamageParts = Array.isArray(sysDmg?.parts) && sysDmg.parts.length > 0;
  const sysSave = sys.save && typeof sys.save === "object" ? /** @type {Record<string, unknown>} */ (sys.save) : null;
  const hasLegacySave = typeof sysSave?.ability === "string" && sysSave.ability.trim().length > 0;
  if (activityCount === 0 && (hasLegacyActionType || hasLegacyDamageParts || hasLegacySave)) {
    return { eligible: false, reason: "legacy-3x-shell" };
  }

  const convSys = convertedDoc?.system && typeof convertedDoc.system === "object"
    ? /** @type {Record<string, unknown>} */ (convertedDoc.system)
    : null;
  const convActivities = convSys?.activities && typeof convSys.activities === "object"
    ? Object.keys(/** @type {Record<string, unknown>} */ (convSys.activities))
    : [];
  const convertedActivityCount = convActivities.length;

  if (entityType === "spell") {
    if (activityCount > 0 || (convertedActivityCount === 0 && effectCount > 0)) {
      return { eligible: true, reason: null };
    }
    return { eligible: false, reason: "empty-mechanics" };
  }

  if (entityType === "class" || entityType === "subclass" || entityType === "race" || entityType === "background") {
    if (advancementCount > 0) {
      return { eligible: true, reason: null };
    }
    return { eligible: false, reason: "empty-advancement" };
  }

  if (
    entityType === "item"
    || entityType === "feat"
    || entityType === "optionalfeature"
    || entityType === "classFeature"
    || entityType === "subclassFeature"
    || entityType === "bastion"
  ) {
    if (activityCount === 0 && advancementCount === 0 && effectCount === 0) {
      return { eligible: false, reason: "empty-mechanics" };
    }
    if (convertedActivityCount > 0 && activityCount === 0 && advancementCount === 0) {
      return { eligible: false, reason: "empty-mechanics" };
    }
    return { eligible: true, reason: null };
  }

  return { eligible: true, reason: null };
}
