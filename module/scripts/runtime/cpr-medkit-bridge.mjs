// @ts-check

import { deterministicFoundryId } from "../domain/conversion-utils.mjs";
import {
  DEFAULT_MEDKIT_PRIORITY,
  NEPTUNIUM_MEDKIT_SOURCE,
  compareNeptuniumMedkitVersion,
  computeNeptuniumMedkitVersion,
  editionToCprRules,
  getAppliedMedkitSource,
  getAppliedMedkitVersion,
  hasExternalAutomationFlags,
  mergeNeptuniumMedkitCandidate,
  normalizeCprRulesToEdition,
  normalizeMedkitPriority,
  normalizeMedkitProviderScope,
  normalizePreferExternalMode,
  selectExternalAutomationCandidate,
  shouldExposeNeptuniumMedkitCandidate,
  shouldHandoverOnImport,
  summarizeExternalAutomations,
} from "../domain/cpr-medkit.mjs";
import { getEntityDocumentName } from "../domain/entity-index.mjs";
import { resolveDocumentCandidateEntityTypes } from "../domain/entry-correspondence.mjs";
import {
  hasAnyRegisteredRecipeForProp,
  hasPotentialRecipeForRecord,
  hasRegisteredRecipeFor,
} from "../domain/recipes/index.mjs";
import { normalizeReuseSettings } from "../domain/source-tier.mjs";

/** @typedef {import('../../../types/correspondence.d.ts').LocalMechanicsReuseMode} LocalMechanicsReuseMode */
/** @typedef {import('../../../types/fiveetools.d.ts').EntityType} EntityType */
/** @typedef {import('../../../types/fiveetools.d.ts').RulesEdition} RulesEdition */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').CprAutomationCandidate} CprAutomationCandidate */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').CprMedkitBridgeStatus} CprMedkitBridgeStatus */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').ExternalAutomationProbeSummary} ExternalAutomationProbeSummary */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').ExternalHandoverResult} ExternalHandoverResult */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').MedkitProviderScope} MedkitProviderScope */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').PreferExternalAutomationMode} PreferExternalAutomationMode */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellDescriptionLanguage} SpellDescriptionLanguage */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellDisplayNameMode} SpellDisplayNameMode */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellImporter} SpellImporter */
/** @typedef {import('../../../types/snapshot.d.ts').GenericEntityIndexEntry} GenericEntityIndexEntry */
/** @typedef {import('../../../types/snapshot.d.ts').MonsterIndexEntry} MonsterIndexEntry */
/** @typedef {import('../../../types/snapshot.d.ts').SpellIndexEntry} SpellIndexEntry */

const MAX_CANDIDATE_CACHE = 256;
const MAX_SHORT_CIRCUIT_CACHE = 2048;

/**
 * Extract `{ source, englishName, chineseName }` fallback hints from a canonical identity key
 * (`<prop>|<source>|<name>` or `<prop>|<source>|<qualifier>|<name>`).
 * @param {string} key
 * @returns {{ source: string | null, englishName: string | null, chineseName: string | null }}
 */
function parseCanonicalKeyHints(key) {
  if (typeof key !== "string" || !key.trim()) {
    return { source: null, englishName: null, chineseName: null };
  }
  const parts = key.split("|");
  const source = parts[1]?.trim() || null;
  const rawName = parts.length >= 3 ? parts[parts.length - 1]?.trim() : "";
  if (!rawName) return { source, englishName: null, chineseName: null };
  const tildeIdx = rawName.indexOf("~zh:");
  if (tildeIdx >= 0) {
    const en = rawName.slice(0, tildeIdx).trim() || null;
    const zh = rawName.slice(tildeIdx + 4).trim() || null;
    return { source, englishName: en, chineseName: zh };
  }
  if (rawName.startsWith("zh:")) {
    return { source, englishName: null, chineseName: rawName.slice(3).trim() || null };
  }
  return { source, englishName: rawName, chineseName: null };
}

/**
 * Strip `Compendium.neptunium.*` virtual source markers from synthetic Medkit candidate payloads.
 * @param {Record<string, unknown>} docData
 */
function stripVirtualCompendiumSource(docData) {
  const stats = docData._stats;
  if (!stats || typeof stats !== "object" || Array.isArray(stats)) return;
  const statsObj = /** @type {Record<string, unknown>} */ (stats);
  if (typeof statsObj.compendiumSource === "string" && statsObj.compendiumSource.startsWith("Compendium.neptunium.")) {
    delete statsObj.compendiumSource;
    if (Object.keys(statsObj).length === 0) {
      delete docData._stats;
    }
  }
}

const ITEM_DATA_KEYS = Object.freeze([
  "_id",
  "id",
  "uuid",
  "name",
  "type",
  "img",
  "documentName",
  "originalName",
  "system",
  "flags",
  "_stats",
]);

/**
 * Safely clone plain JSON-like data from Documents, Proxies, or DataModels without throwing on methods.
 * @param {unknown} value
 * @param {number} [depth]
 * @returns {unknown}
 */
function safeClonePlain(value, depth = 0) {
  if (value === null || value === undefined) return value;
  const valType = typeof value;
  if (valType === "string" || valType === "number" || valType === "boolean") return value;
  if (valType === "function" || valType === "symbol" || valType === "bigint") return undefined;
  if (depth > 10) return undefined;
  if (Array.isArray(value)) {
    return value.map(item => safeClonePlain(item, depth + 1)).filter(item => item !== undefined);
  }
  const maybeObj = /** @type {{ toObject?: (source?: boolean) => unknown }} */ (value);
  if (typeof maybeObj.toObject === "function") {
    return safeClonePlain(maybeObj.toObject(true), depth + 1);
  }
  if (value instanceof Set) {
    return [...value].map(item => safeClonePlain(item, depth + 1)).filter(item => item !== undefined);
  }
  if (value instanceof Map) {
    /** @type {Record<string, unknown>} */
    const mapped = {};
    for (const [k, v] of value.entries()) {
      const cloned = safeClonePlain(v, depth + 1);
      if (cloned !== undefined) mapped[String(k)] = cloned;
    }
    return mapped;
  }
  /** @type {Record<string, unknown>} */
  const out = {};
  for (const key of Object.keys(value)) {
    const cloned = safeClonePlain((/** @type {Record<string, unknown>} */ (value))[key], depth + 1);
    if (cloned !== undefined) out[key] = cloned;
  }
  return out;
}

/**
 * Build a shallow plain snapshot-matching view of an `Item` (safe for live Documents and `lookupView` Proxies),
 * overriding `system.source.rules` when CPR queries a specific edition.
 * @param {unknown} item
 * @param {import('../../../types/fiveetools.d.ts').RulesEdition} requestedEdition
 * @returns {Record<string, unknown>}
 */
function toPlainItemForMatch(item, requestedEdition) {
  /** @type {Record<string, unknown>} */
  let rec = {};
  if (item && typeof item === "object") {
    const itemRec = /** @type {Record<string, unknown>} */ (item);
    const maybe = /** @type {{ toObject?: (source?: boolean) => unknown }} */ (item);
    if (typeof maybe.toObject === "function") {
      const cloned = safeClonePlain(maybe.toObject(true));
      if (cloned && typeof cloned === "object" && !Array.isArray(cloned)) {
        rec = /** @type {Record<string, unknown>} */ (cloned);
      }
      if (typeof itemRec.name === "string" && itemRec.name) {
        rec.name = itemRec.name;
      }
    } else {
      for (const key of ITEM_DATA_KEYS) {
        const cloned = safeClonePlain(itemRec[key]);
        if (cloned !== undefined) rec[key] = cloned;
      }
    }
  }
  if (requestedEdition === "2014" || requestedEdition === "2024") {
    const sys = rec.system && typeof rec.system === "object" && !Array.isArray(rec.system)
      ? /** @type {Record<string, unknown>} */ (rec.system)
      : {};
    const src = sys.source && typeof sys.source === "object" && !Array.isArray(sys.source)
      ? /** @type {Record<string, unknown>} */ (sys.source)
      : {};
    rec.system = {
      ...sys,
      source: {
        ...src,
        rules: requestedEdition,
      },
    };
  }
  return rec;
}

/**
 * Exclude embedded NPC monster features (non-spell items on NPCs without class levels)
 * from automatic PC/recipe matching unless explicitly applied under `"neptunium"`.
 * @param {Record<string, unknown>} itemRec
 * @param {Record<string, unknown> | null} existingNp
 * @returns {boolean}
 */
function isNpcNonSpellFeature(itemRec, existingNp) {
  if (existingNp && typeof existingNp.section === "string" && existingNp.section.trim().length > 0) {
    return true;
  }
  if (itemRec.type === "spell") return false;
  const rawActor = itemRec.actor ?? itemRec.parent;
  if (!rawActor || typeof rawActor !== "object") return false;
  const actorObj = /** @type {{ type?: unknown, items?: unknown }} */ (rawActor);
  if (actorObj.type !== "npc") return false;
  const items = actorObj.items;
  if (items && typeof (/** @type {{ find?: unknown }} */ (items)).find === "function") {
    const hasClass = (/** @type {{ find: (fn: (entry: unknown) => boolean) => unknown }} */ (items)).find(
      entry => Boolean(entry && typeof entry === "object" && (/** @type {{ type?: unknown }} */ (entry)).type === "class"),
    );
    if (hasClass) return false;
  }
  return true;
}

/**
 * Default synthetic Item factory producing a Foundry `Item5e` when available or a compatible shim otherwise.
 * @param {Record<string, unknown>} itemData
 * @returns {unknown}
 */
function defaultCreateSyntheticItem(itemData) {
  const payload = structuredClone(itemData);
  const stableId = deterministicFoundryId(`np-medkit-doc|${String(payload.type ?? "item")}|${String(payload.name ?? "")}`);
  const packId = typeof payload.pack === "string" && payload.pack ? payload.pack : NEPTUNIUM_MEDKIT_SOURCE;
  const DocClass = typeof CONFIG !== "undefined" && typeof CONFIG?.Item?.documentClass === "function"
    ? CONFIG.Item.documentClass
    : (typeof Item === "function" ? Item : null);
  if (DocClass) {
    try {
      const doc = new DocClass(/** @type {any} */ (payload));
      const anyDoc = /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (doc));
      if (!anyDoc.uuid) {
        try {
          Object.defineProperty(doc, "uuid", { value: `Item.${stableId}`, configurable: true });
        } catch {
          // Ignore non-configurable uuid properties on live Documents
        }
      }
      if (!anyDoc.pack) {
        try {
          Object.defineProperty(doc, "pack", { value: packId, configurable: true });
        } catch {
          // Ignore non-configurable pack properties on live Documents
        }
      }
      return doc;
    } catch {
      // Fall through to plain-object shim when Foundry DataModel globals are only partial stubs
    }
  }
  return {
    ...payload,
    pack: packId,
    uuid: typeof payload.uuid === "string" && payload.uuid ? payload.uuid : `Item.${stableId}`,
    documentName: "Item",
    toObject: () => structuredClone(payload),
    /**
     * @param {string} ns
     * @param {string} key
     */
    getFlag: (ns, key) => {
      const flags = /** @type {Record<string, unknown> | undefined} */ (payload.flags);
      const nsObj = flags?.[ns];
      if (!nsObj || typeof nsObj !== "object") return undefined;
      return String(key)
        .split(".")
        .reduce((acc, part) => (acc && typeof acc === "object" ? /** @type {Record<string, unknown>} */ (acc)[part] : undefined), /** @type {unknown} */ (nsObj));
    },
  };
}

/**
 * Create the optional runtime bridge connecting Neptunium recipes/conversions with CPR Medkit
 * (`compendiumUtils`, `itemUtils`) and post-import CPR/GPS handover.
 * @param {{
 *   importer: SpellImporter,
 *   getSettings: () => {
 *     preferExternalAutomationOnImport?: PreferExternalAutomationMode,
 *     medkitProviderScope?: MedkitProviderScope,
 *     medkitPriority?: number,
 *     defaultNameMode?: SpellDisplayNameMode,
 *     defaultDescriptionLanguage?: SpellDescriptionLanguage,
 *     localMechanicsReuseMode?: LocalMechanicsReuseMode,
 *     reuseLocalVisuals?: boolean,
 *     reuseOfficialSrd?: boolean,
 *     reuseInstalledPackIcons?: boolean,
 *   },
 *   getCprGlobal?: () => Record<string, unknown> | null | undefined,
 *   isCprModuleActive?: () => boolean,
 *   isSelfModuleActive?: () => boolean,
 *   getCurrentUserId?: () => string | null,
 *   createSyntheticItem?: (itemData: Record<string, unknown>) => unknown,
 *   logger?: { warn?: (...args: unknown[]) => void; info?: (...args: unknown[]) => void },
 * }} deps
 */
export function createCprMedkitBridge(deps) {
  const {
    importer,
    getSettings,
    getCprGlobal = () => (typeof chrisPremades !== "undefined" ? chrisPremades : undefined),
    isCprModuleActive = () => {
      if (typeof game !== "undefined" && game.modules) {
        return game.modules.get?.("chris-premades")?.active === true;
      }
      return Boolean(getCprGlobal());
    },
    isSelfModuleActive = () => {
      if (typeof game !== "undefined" && game.modules) {
        return game.modules.get?.("neptunium")?.active !== false;
      }
      return true;
    },
    getCurrentUserId = () => (typeof game !== "undefined" ? (game.user?.id ?? null) : null),
    createSyntheticItem = defaultCreateSyntheticItem,
    logger = console,
  } = deps;

  let installed = false;
  let cacheEpoch = 0;
  let directImportSuppressDepth = 0;
  /** @type {string | null} */
  let lastError = null;

  /** @type {WeakSet<object>} */
  const suppressedObjects = new WeakSet();
  /** @type {Map<string, number>} */
  const suppressedTokenCounts = new Map();
  /** @type {Map<string, number>} */
  const suppressedCreateKeys = new Map();

  /**
   * Cache compiled payload metadata per `(cacheEpoch, snapshotId, prop, key, clientPrefs, flagsMode)` with LRU eviction.
   * Never caches `shouldExposeNeptuniumMedkitCandidate` decisions or mutable Document instances.
   * @type {Map<string, { payload: Record<string, unknown>, version: string, isRecipe: boolean } | null>}
   */
  const compiledCandidateCache = new Map();

  /**
   * Bounded negative cache of `(cacheEpoch|snapshotId|prop|key)` entries known to lack recipes
   * under strict `recipes-only` mode so non-recipe items never evict compiled recipes from `compiledCandidateCache`.
   * @type {Set<string>}
   */
  const nonRecipeShortCircuitCache = new Set();

  /**
   * @type {{
   *   compendiumUtils: Record<string, unknown>,
   *   itemUtils: Record<string, unknown>,
   *   originals: Record<string, unknown>,
   *   wrappers: Record<string, unknown>,
   * } | null}
   */
  let installedPatch = null;

  /**
   * Collect suppression tokens for an Item so `fvtt-zh-aliases` `lookupView` Proxies also stay suppressed.
   * @param {unknown} item
   * @returns {string[]}
   */
  function collectSuppressionTokens(item) {
    if (!item || typeof item !== "object") return [];
    const obj = /** @type {Record<string, unknown>} */ (item);
    /** @type {string[]} */
    const tokens = [];
    if (typeof obj.uuid === "string" && obj.uuid) tokens.push(`uuid:${obj.uuid}`);
    if (typeof obj.id === "string" && obj.id) tokens.push(`id:${obj.id}`);
    if (typeof obj._id === "string" && obj._id) tokens.push(`_id:${obj._id}`);
    return tokens;
  }

  /**
   * Check whether Neptunium candidate injection is temporarily suppressed for `item`.
   * @param {unknown} item
   * @returns {boolean}
   */
  function isItemSuppressed(item) {
    if (!item || typeof item !== "object") return false;
    if (suppressedObjects.has(item)) return true;
    for (const tok of collectSuppressionTokens(item)) {
      if ((suppressedTokenCounts.get(tok) ?? 0) > 0) return true;
    }
    return false;
  }

  /**
   * Execute an async callback with Neptunium candidate injection suppressed for `item` (and its Proxy views).
   * @template T
   * @param {unknown} item
   * @param {() => Promise<T>} fn
   * @returns {Promise<T>}
   */
  async function withSuppressedItem(item, fn) {
    const tokens = collectSuppressionTokens(item);
    const hasObj = Boolean(item && typeof item === "object");
    if (hasObj) suppressedObjects.add(/** @type {object} */ (item));
    for (const tok of tokens) {
      suppressedTokenCounts.set(tok, (suppressedTokenCounts.get(tok) ?? 0) + 1);
    }
    try {
      return await fn();
    } finally {
      if (hasObj) suppressedObjects.delete(/** @type {object} */ (item));
      for (const tok of tokens) {
        const next = (suppressedTokenCounts.get(tok) ?? 1) - 1;
        if (next <= 0) suppressedTokenCounts.delete(tok);
        else suppressedTokenCounts.set(tok, next);
      }
    }
  }

  /**
   * Wrap direct importer DB creation calls so `createItem` hook never duplicates explicit handover.
   * When `suppressKey` is given, suppresses only matching `flags.neptunium.key` without blocking concurrent items.
   * @template T
   * @param {() => Promise<T>} fn
   * @param {string | null} [suppressKey]
   * @returns {Promise<T>}
   */
  async function withSuppressedCreateHook(fn, suppressKey = null) {
    const cleanKey = typeof suppressKey === "string" && suppressKey.trim() ? suppressKey.trim() : null;
    if (cleanKey) {
      suppressedCreateKeys.set(cleanKey, (suppressedCreateKeys.get(cleanKey) ?? 0) + 1);
      try {
        return await fn();
      } finally {
        const next = (suppressedCreateKeys.get(cleanKey) ?? 1) - 1;
        if (next <= 0) suppressedCreateKeys.delete(cleanKey);
        else suppressedCreateKeys.set(cleanKey, next);
      }
    }
    directImportSuppressDepth += 1;
    try {
      return await fn();
    } finally {
      directImportSuppressDepth = Math.max(0, directImportSuppressDepth - 1);
    }
  }

  /**
   * Read from `compiledCandidateCache` and refresh insertion order for LRU eviction.
   * @param {string} key
   * @returns {{ payload: Record<string, unknown>, version: string, isRecipe: boolean } | null | undefined}
   */
  function getCachedCandidate(key) {
    if (!compiledCandidateCache.has(key)) return undefined;
    const val = compiledCandidateCache.get(key);
    compiledCandidateCache.delete(key);
    compiledCandidateCache.set(key, /** @type {{ payload: Record<string, unknown>, version: string, isRecipe: boolean } | null} */ (val));
    return val;
  }

  /**
   * Store compiled candidate metadata in a bounded LRU cache.
   * @param {string} key
   * @param {{ payload: Record<string, unknown>, version: string, isRecipe: boolean } | null} value
   */
  function setCachedCandidate(key, value) {
    if (compiledCandidateCache.has(key)) {
      compiledCandidateCache.delete(key);
    } else if (compiledCandidateCache.size >= MAX_CANDIDATE_CACHE) {
      const oldest = compiledCandidateCache.keys().next().value;
      if (oldest !== undefined) compiledCandidateCache.delete(oldest);
    }
    compiledCandidateCache.set(key, value);
  }

  /**
   * Record a `(cacheEpoch|snapshotId|prop|key)` negative short-circuit entry in a bounded set.
   * @param {string} key
   */
  function rememberNonRecipeShortCircuit(key) {
    if (nonRecipeShortCircuitCache.has(key)) {
      nonRecipeShortCircuitCache.delete(key);
    } else if (nonRecipeShortCircuitCache.size >= MAX_SHORT_CIRCUIT_CACHE) {
      const oldest = nonRecipeShortCircuitCache.values().next().value;
      if (oldest !== undefined) nonRecipeShortCircuitCache.delete(oldest);
    }
    nonRecipeShortCircuitCache.add(key);
  }

  /**
   * Read normalized settings for this bridge.
   */
  function readBridgeSettings() {
    const raw = getSettings() ?? {};
    const reuse = normalizeReuseSettings(raw);
    return {
      preferExternalAutomationOnImport: normalizePreferExternalMode(raw.preferExternalAutomationOnImport),
      medkitProviderScope: normalizeMedkitProviderScope(raw.medkitProviderScope),
      medkitPriority: normalizeMedkitPriority(raw.medkitPriority),
      defaultNameMode: raw.defaultNameMode ?? "zh",
      defaultDescriptionLanguage: raw.defaultDescriptionLanguage ?? "zh",
      localMechanicsReuseMode: reuse.localMechanicsReuseMode,
      reuseLocalVisuals: reuse.reuseLocalVisuals,
    };
  }

  /**
   * Resolve a converted Neptunium payload `(prop, key)` for an existing Foundry `Item`.
   * Enforces strict edition isolation and omits claiming external items' `flags.neptunium`.
   * @param {unknown} item
   * @param {Record<string, unknown>} [options]
   * @param {{ forceForAppliedNeptunium?: boolean }} [ctxOpts]
   * @returns {Promise<CprAutomationCandidate | null>}
   */
  async function resolveNeptuniumCandidate(item, options = {}, ctxOpts = {}) {
    if (!item || typeof item !== "object") return null;
    const itemRec = /** @type {Record<string, unknown>} */ (item);
    const docName = typeof itemRec.documentName === "string" ? itemRec.documentName : "Item";
    if (docName !== "Item") return null;

    const settings = readBridgeSettings();
    const force = Boolean(ctxOpts.forceForAppliedNeptunium);
    if (!force && settings.medkitProviderScope === "off") {
      return null;
    }

    const activeCtx = await importer.resolveActiveContext();
    const snapshotId = activeCtx?.snapshotId;
    if (!snapshotId) return null;

    const requestedEdition = normalizeCprRulesToEdition(options?.rules);
    const plainItem = toPlainItemForMatch(item, requestedEdition);
    const itemFlags = plainItem.flags && typeof plainItem.flags === "object" && !Array.isArray(plainItem.flags)
      ? /** @type {Record<string, unknown>} */ (plainItem.flags)
      : {};
    const existingNp = itemFlags.neptunium && typeof itemFlags.neptunium === "object" && !Array.isArray(itemFlags.neptunium)
      ? /** @type {Record<string, unknown>} */ (itemFlags.neptunium)
      : null;
    const hasExistingNpFlags = Boolean(
      existingNp
      && existingNp.schemaVersion === 1
      && typeof existingNp.key === "string"
      && existingNp.key.trim()
      && typeof existingNp.prop === "string"
      && existingNp.prop.trim(),
    );
    if (!force && isNpcNonSpellFeature(itemRec, existingNp)) {
      return null;
    }

    const appliedSource = getAppliedMedkitSource(itemFlags);
    const hasExternalTakeover = hasExternalAutomationFlags(itemFlags);
    const strictRecipeOnly = !force
      && settings.medkitProviderScope === "recipes-only"
      && !appliedSource
      && !hasExternalTakeover;

    // Tier 0: Unclaimed Item type short-circuit before scanning/building correspondence indexes
    if (strictRecipeOnly && !hasExistingNpFlags && typeof importer.inspectSnapshotRecipeHint === "function") {
      const cap = await importer.inspectSnapshotRecipeHint({ snapshotId });
      if (cap?.indexTracksRecipes && !cap.snapshotHasAnyRecipes) {
        const plainSys = plainItem.system && typeof plainItem.system === "object" && !Array.isArray(plainItem.system)
          ? /** @type {Record<string, unknown>} */ (plainItem.system)
          : null;
        const plainSysType = plainSys?.type && typeof plainSys.type === "object" && !Array.isArray(plainSys.type)
          ? /** @type {Record<string, unknown>} */ (plainSys.type)
          : null;
        const candProps = resolveDocumentCandidateEntityTypes({
          docType: "Item",
          subtype: typeof plainItem.type === "string" ? plainItem.type : "",
          featSubType: typeof plainSysType?.value === "string" ? plainSysType.value : null,
        });
        if (candProps.length > 0 && !candProps.some(p => hasAnyRegisteredRecipeForProp(p))) {
          return null;
        }
      }
    }

    /** @type {EntityType | null} */
    let resolvedProp = null;
    /** @type {string | null} */
    let resolvedKey = null;

    if (
      hasExistingNpFlags
      && existingNp
      && (requestedEdition === "unknown" || existingNp.rulesEdition === requestedEdition)
    ) {
      const candidateProp = /** @type {EntityType} */ (String(existingNp.prop));
      if (getEntityDocumentName(candidateProp) === "Item") {
        resolvedProp = candidateProp;
        resolvedKey = String(existingNp.key);
      }
    } else if (typeof importer.matchWorldDocumentToSnapshot === "function") {
      const matchRes = await importer.matchWorldDocumentToSnapshot(plainItem, {
        snapshotId,
        documentName: "Item",
        allowVisualSibling: false,
        requireConcreteEdition: requestedEdition !== "unknown",
      });
      if (matchRes.matched && matchRes.candidate?.prop && matchRes.candidate?.key) {
        const candidateProp = matchRes.candidate.prop;
        if (getEntityDocumentName(candidateProp) === "Item") {
          const entryEd = matchRes.candidate.rulesEdition ?? "unknown";
          if (requestedEdition === "unknown" || entryEd === requestedEdition) {
            resolvedProp = candidateProp;
            resolvedKey = matchRes.candidate.key;
          }
        }
      }
    }

    if (!resolvedProp || !resolvedKey) return null;

    const shortCircuitKey = `${cacheEpoch}|${snapshotId}|${resolvedProp}|${resolvedKey}`;
    if (strictRecipeOnly && nonRecipeShortCircuitCache.has(shortCircuitKey)) {
      return null;
    }

    const existingTextLang = hasExistingNpFlags && typeof existingNp?.textLanguage === "string"
      ? /** @type {SpellDescriptionLanguage} */ (existingNp.textLanguage)
      : settings.defaultDescriptionLanguage;

    const cacheKey = [
      cacheEpoch,
      snapshotId,
      resolvedProp,
      resolvedKey,
      hasExistingNpFlags ? "claimed" : "unclaimed",
      settings.defaultNameMode,
      existingTextLang,
      settings.localMechanicsReuseMode,
      settings.reuseLocalVisuals ? 1 : 0,
    ].join("|");

    let cached = getCachedCandidate(cacheKey);
    if (cached === undefined) {
      /** @type {SpellIndexEntry | MonsterIndexEntry | GenericEntityIndexEntry | null} */
      let hintIndexEntry = null;
      if (strictRecipeOnly) {
        const hint = typeof importer.inspectSnapshotRecipeHint === "function"
          ? await importer.inspectSnapshotRecipeHint({ prop: resolvedProp, key: resolvedKey, snapshotId })
          : null;
        hintIndexEntry = hint?.indexEntry ?? null;
        const keyHints = parseCanonicalKeyHints(resolvedKey);
        const querySource = (
          typeof hintIndexEntry?.source === "string" && hintIndexEntry.source.trim()
            ? hintIndexEntry.source.trim()
            : (typeof existingNp?.source === "string" && existingNp.source.trim()
              ? existingNp.source.trim()
              : keyHints.source)
        );
        const queryEn = (
          typeof hintIndexEntry?.englishName === "string" && hintIndexEntry.englishName.trim()
            ? hintIndexEntry.englishName.trim()
            : (typeof existingNp?.englishName === "string" && existingNp.englishName.trim()
              ? existingNp.englishName.trim()
              : keyHints.englishName)
        );
        const queryZh = (
          typeof hintIndexEntry?.chineseName === "string" && hintIndexEntry.chineseName.trim()
            ? hintIndexEntry.chineseName.trim()
            : (typeof existingNp?.chineseName === "string" && existingNp.chineseName.trim()
              ? existingNp.chineseName.trim()
              : keyHints.chineseName)
        );
        const rawClassName = hintIndexEntry && "className" in hintIndexEntry ? hintIndexEntry.className : null;
        const queryClassName = typeof rawClassName === "string" && rawClassName.trim() ? rawClassName.trim() : null;

        const hasRegistered = Boolean(
          querySource && hasRegisteredRecipeFor({
            prop: resolvedProp,
            source: querySource,
            englishName: queryEn,
            chineseName: queryZh,
            className: queryClassName,
            subclassName: null,
          }),
        );

        // Tier 1: Index-level short-circuit before fetching shard JSON
        if (
          querySource
          && !hasRegistered
          && hint?.indexTracksRecipes
          && (!hint.snapshotHasAnyRecipes || (hintIndexEntry != null && hintIndexEntry.hasRecipe !== true))
        ) {
          rememberNonRecipeShortCircuit(shortCircuitKey);
          return null;
        }
      }

      let preparedDoc = null;
      if (resolvedProp === "spell") {
        const { record } = await importer.loadRecordForKey(
          resolvedKey,
          /** @type {SpellIndexEntry | null} */ (hintIndexEntry),
          { snapshotId },
        );
        // Tier 2: Record-level short-circuit before running conversion & compendium reuse
        if (strictRecipeOnly && !hasPotentialRecipeForRecord(resolvedProp, record)) {
          rememberNonRecipeShortCircuit(shortCircuitKey);
          return null;
        }
        const prepared = await importer.prepareSpellDocument(record, {
          snapshotId,
          nameMode: settings.defaultNameMode,
          descriptionLanguage: existingTextLang,
          skipExternalProbe: true,
        });
        preparedDoc = /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (prepared.document));
      } else if (
        typeof importer.loadEntityRecordForKey === "function"
        && typeof importer.prepareEntityDocument === "function"
      ) {
        const { record } = await importer.loadEntityRecordForKey(
          resolvedProp,
          resolvedKey,
          /** @type {GenericEntityIndexEntry | null} */ (hintIndexEntry),
          { snapshotId },
        );
        // Tier 2: Record-level short-circuit before running conversion & compendium reuse
        if (strictRecipeOnly && !hasPotentialRecipeForRecord(resolvedProp, record)) {
          rememberNonRecipeShortCircuit(shortCircuitKey);
          return null;
        }
        const prepared = await importer.prepareEntityDocument(resolvedProp, record, {
          snapshotId,
          nameMode: settings.defaultNameMode,
          descriptionLanguage: existingTextLang,
          materializeDependencies: false,
          skipExternalProbe: true,
        });
        if (prepared.documentName === "Item") {
          preparedDoc = /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (prepared.document));
        }
      }

      if (!preparedDoc) {
        setCachedCandidate(cacheKey, null);
        return null;
      }

      const payload = structuredClone(preparedDoc);
      stripVirtualCompendiumSource(payload);

      const npMeta = payload.flags && typeof payload.flags === "object"
        ? /** @type {Record<string, unknown>} */ (payload.flags).neptunium
        : null;
      const npObj = npMeta && typeof npMeta === "object" ? /** @type {Record<string, unknown>} */ (npMeta) : {};
      const isRecipe = npObj.automationSource === "recipe";
      const version = computeNeptuniumMedkitVersion(payload);

      // Avoid forcefully claiming non-Neptunium documents via flags.neptunium when applying Medkit recipes
      if (!hasExistingNpFlags && payload.flags && typeof payload.flags === "object") {
        delete (/** @type {Record<string, unknown>} */ (payload.flags)).neptunium;
      }

      cached = { payload, version, isRecipe };
      setCachedCandidate(cacheKey, cached);
    }

    if (!cached) return null;

    if (!force && !shouldExposeNeptuniumMedkitCandidate({
      scope: settings.medkitProviderScope,
      isRecipe: cached.isRecipe,
      appliedSource,
      hasExternalTakeover,
    })) {
      if (strictRecipeOnly && !cached.isRecipe) {
        rememberNonRecipeShortCircuit(shortCircuitKey);
      }
      return null;
    }

    const syntheticPayload = structuredClone(cached.payload);
    const existingFlags = syntheticPayload.flags && typeof syntheticPayload.flags === "object" && !Array.isArray(syntheticPayload.flags)
      ? /** @type {Record<string, unknown>} */ (syntheticPayload.flags)
      : (syntheticPayload.flags = {});
    const existingCpr = existingFlags["chris-premades"] && typeof existingFlags["chris-premades"] === "object" && !Array.isArray(existingFlags["chris-premades"])
      ? /** @type {Record<string, unknown>} */ (existingFlags["chris-premades"])
      : (existingFlags["chris-premades"] = {});
    const existingCprInfo = existingCpr.info && typeof existingCpr.info === "object" && !Array.isArray(existingCpr.info)
      ? /** @type {Record<string, unknown>} */ (existingCpr.info)
      : {};
    const npCachedFlags = existingFlags.neptunium && typeof existingFlags.neptunium === "object" && !Array.isArray(existingFlags.neptunium)
      ? /** @type {Record<string, unknown>} */ (existingFlags.neptunium)
      : null;
    const payloadSys = syntheticPayload.system && typeof syntheticPayload.system === "object" && !Array.isArray(syntheticPayload.system)
      ? /** @type {Record<string, unknown>} */ (syntheticPayload.system)
      : null;
    const payloadSrc = payloadSys?.source && typeof payloadSys.source === "object" && !Array.isArray(payloadSys.source)
      ? /** @type {Record<string, unknown>} */ (payloadSys.source)
      : null;
    const cprRules = editionToCprRules(npCachedFlags?.rulesEdition ?? payloadSrc?.rules ?? requestedEdition);
    existingCpr.info = {
      ...existingCprInfo,
      source: NEPTUNIUM_MEDKIT_SOURCE,
      version: cached.version,
      ...(cprRules ? { rules: cprRules } : {}),
    };
    syntheticPayload.pack = NEPTUNIUM_MEDKIT_SOURCE;

    const docInstance = createSyntheticItem(syntheticPayload);
    return {
      document: docInstance,
      priority: settings.medkitPriority,
      source: NEPTUNIUM_MEDKIT_SOURCE,
      version: cached.version,
    };
  }

  /**
   * Read-only availability check for Browser preview tabs (`CPR` / `GPS` / `MISC`),
   * strictly suppressing Neptunium candidate injection so only external automations appear.
   * When the document has a concrete rules edition (`2014` / `2024`), also probes the sibling edition
   * so the UI can transparently show external providers isolated by rules edition.
   * @param {unknown} docData
   * @returns {Promise<ExternalAutomationProbeSummary>}
   */
  async function probeExternalAutomations(docData) {
    if (!isBridgeActive() || !docData || typeof docData !== "object") {
      return { available: false, preferredSource: null, sources: [], edition: "unknown", isolatedOtherEdition: null };
    }
    const cpr = getCprGlobal();
    const utils = cpr && typeof cpr.utils === "object" ? /** @type {Record<string, unknown>} */ (cpr.utils) : null;
    const compendiumUtils = utils && typeof utils.compendiumUtils === "object"
      ? /** @type {Record<string, unknown>} */ (utils.compendiumUtils)
      : null;
    const getAllAutomations = compendiumUtils?.getAllAutomations;
    if (typeof getAllAutomations !== "function") {
      return { available: false, preferredSource: null, sources: [], edition: "unknown", isolatedOtherEdition: null };
    }

    const buildProbePayload = (/** @type {RulesEdition} */ overrideEdition, /** @type {string} */ probePrefix) => {
      const probeObj = toPlainItemForMatch(docData, overrideEdition);
      const npFlags = probeObj.flags && typeof probeObj.flags === "object"
        ? (/** @type {Record<string, unknown>} */ (probeObj.flags)).neptunium
        : null;
      if ((overrideEdition === "2014" || overrideEdition === "2024") && npFlags && typeof npFlags === "object") {
        (/** @type {Record<string, unknown>} */ (npFlags)).rulesEdition = overrideEdition;
      }
      if (!probeObj.documentName) probeObj.documentName = "Item";
      if (!probeObj.uuid || overrideEdition !== "unknown") {
        probeObj.uuid = `${probePrefix}:${deterministicFoundryId(JSON.stringify(npFlags ?? probeObj.name ?? "probe"))}`;
      }
      if (!probeObj.actor) {
        probeObj.actor = {
          type: "character",
          flags: {},
          items: { find: () => ({ type: "class" }) },
        };
      }
      return probeObj;
    };

    const probeObj = buildProbePayload("unknown", "neptunium-probe");
    const npFlags = probeObj.flags && typeof probeObj.flags === "object"
      ? (/** @type {Record<string, unknown>} */ (probeObj.flags)).neptunium
      : null;
    const docSys = probeObj.system && typeof probeObj.system === "object"
      ? /** @type {Record<string, unknown>} */ (probeObj.system)
      : null;
    const docSrc = docSys?.source && typeof docSys.source === "object"
      ? /** @type {Record<string, unknown>} */ (docSys.source)
      : null;
    const rawEd = (npFlags && typeof npFlags === "object" ? /** @type {Record<string, unknown>} */ (npFlags).rulesEdition : undefined)
      ?? docSrc?.rules;
    /** @type {RulesEdition} */
    const normalizedEd = rawEd === "2014" || rawEd === "legacy"
      ? "2014"
      : (rawEd === "2024" || rawEd === "modern" ? "2024" : "unknown");
    const rules = editionToCprRules(normalizedEd);

    try {
      const results = await withSuppressedItem(probeObj, () =>
        /** @type {(item: unknown, opts?: Record<string, unknown>) => Promise<CprAutomationCandidate[]>} */ (
          getAllAutomations
        ).call(compendiumUtils, probeObj, rules ? { rules } : {}),
      );
      const summary = summarizeExternalAutomations(results);
      /** @type {{ edition: "2014" | "2024", sources: string[] } | null} */
      let isolatedOtherEdition = null;

      if (normalizedEd === "2014" || normalizedEd === "2024") {
        /** @type {"2014" | "2024"} */
        const siblingEdition = normalizedEd === "2024" ? "2014" : "2024";
        const siblingRules = editionToCprRules(siblingEdition);
        const siblingObj = buildProbePayload(siblingEdition, "neptunium-probe-sibling");
        try {
          const siblingResults = await withSuppressedItem(siblingObj, () =>
            /** @type {(item: unknown, opts?: Record<string, unknown>) => Promise<CprAutomationCandidate[]>} */ (
              getAllAutomations
            ).call(compendiumUtils, siblingObj, siblingRules ? { rules: siblingRules } : {}),
          );
          const siblingSummary = summarizeExternalAutomations(siblingResults);
          const isolatedSources = siblingSummary.sources.filter(src => !summary.sources.includes(src));
          if (isolatedSources.length > 0) {
            isolatedOtherEdition = {
              edition: siblingEdition,
              sources: isolatedSources,
            };
          }
        } catch {
          // Sibling edition diagnostic probe is strictly best-effort.
        }
      }

      return {
        ...summary,
        edition: normalizedEd,
        isolatedOtherEdition,
      };
    } catch {
      return { available: false, preferredSource: null, sources: [], edition: normalizedEd, isolatedOtherEdition: null };
    }
  }

  /**
   * Conditionally hand over a newly created `Item` to the top-ranked CPR / GPS / MISC automation
   * via public `compendiumUtils.getAllAutomations` + `itemUtils.itemUpdate` while suppressing Neptunium injection.
   * Fail-soft: any lookup or CPR update failure keeps the original Neptunium document intact.
   * @param {unknown} createdItem
   * @param {{
   *   targetKind?: "world" | "actor" | "pack" | "npc-embedded",
   *   actorType?: string | null,
   *   hasClassItem?: boolean,
   *   preferExternalAutomation?: boolean,
   * }} [options]
   * @returns {Promise<ExternalHandoverResult>}
   */
  async function applyPreferredExternalAutomation(createdItem, options = {}) {
    if (!createdItem || typeof createdItem !== "object") {
      return { applied: false, source: null, reason: "no-candidate" };
    }

    const itemObj = /** @type {Record<string, unknown>} */ (createdItem);
    const settings = readBridgeSettings();
    const itemType = typeof itemObj.type === "string" ? itemObj.type : null;
    const targetKind = options.targetKind ?? (itemObj.parent ? "actor" : "world");
    const actorObj = /** @type {Record<string, unknown> | null | undefined} */ (itemObj.parent ?? itemObj.actor);
    const actorType = options.actorType ?? (typeof actorObj?.type === "string" ? actorObj.type : null);
    let hasClassItem = Boolean(options.hasClassItem);
    if (!hasClassItem && actorObj?.items) {
      const itemsColl = /** @type {{ find?: (fn: (i: any) => boolean) => unknown }} */ (actorObj.items);
      if (typeof itemsColl.find === "function") {
        hasClassItem = Boolean(itemsColl.find(i => i?.type === "class"));
      } else if (Array.isArray(itemsColl)) {
        hasClassItem = itemsColl.some(i => i?.type === "class");
      }
    }

    if (!shouldHandoverOnImport({
      mode: settings.preferExternalAutomationOnImport,
      targetKind,
      actorType,
      hasClassItem,
      itemType,
      explicitOverride: options.preferExternalAutomation,
    })) {
      return { applied: false, source: null, reason: "disabled" };
    }

    if (!isBridgeActive()) {
      return { applied: false, source: null, reason: "cpr-unavailable" };
    }

    const cpr = getCprGlobal();
    const utils = cpr && typeof cpr.utils === "object" ? /** @type {Record<string, unknown>} */ (cpr.utils) : null;
    const compendiumUtils = utils && typeof utils.compendiumUtils === "object"
      ? /** @type {Record<string, unknown>} */ (utils.compendiumUtils)
      : null;
    const itemUtils = utils && typeof utils.itemUtils === "object"
      ? /** @type {Record<string, unknown>} */ (utils.itemUtils)
      : null;
    const getAllAutomations = compendiumUtils?.getAllAutomations;
    const itemUpdate = itemUtils?.itemUpdate;
    if (typeof getAllAutomations !== "function" || typeof itemUpdate !== "function") {
      return { applied: false, source: null, reason: "cpr-unavailable" };
    }

    const flags = itemObj.flags;
    if (hasExternalAutomationFlags(flags) || (getAppliedMedkitSource(flags) && getAppliedMedkitSource(flags) !== NEPTUNIUM_MEDKIT_SOURCE)) {
      return { applied: false, source: getAppliedMedkitSource(flags), reason: "already-automated" };
    }

    const np = flags && typeof flags === "object" ? (/** @type {Record<string, unknown>} */ (flags)).neptunium : null;
    const rawParent = itemObj.actor ?? itemObj.parent;
    const parentFlags = rawParent && typeof rawParent === "object"
      ? (/** @type {{ flags?: unknown }} */ (rawParent)).flags
      : null;
    const parentNp = parentFlags && typeof parentFlags === "object"
      ? (/** @type {Record<string, unknown>} */ (parentFlags)).neptunium
      : null;
    const sys = itemObj.system && typeof itemObj.system === "object" ? /** @type {Record<string, unknown>} */ (itemObj.system) : null;
    const src = sys?.source && typeof sys.source === "object" ? /** @type {Record<string, unknown>} */ (sys.source) : null;
    const rawEd = (np && typeof np === "object" ? (/** @type {Record<string, unknown>} */ (np)).rulesEdition : undefined)
      ?? src?.rules
      ?? (parentNp && typeof parentNp === "object" ? (/** @type {Record<string, unknown>} */ (parentNp)).rulesEdition : undefined);
    const rules = editionToCprRules(rawEd);

    try {
      return await withSuppressedItem(createdItem, async () => {
        const candidates = await /** @type {(item: unknown, opts?: Record<string, unknown>) => Promise<CprAutomationCandidate[]>} */ (
          getAllAutomations
        ).call(compendiumUtils, createdItem, rules ? { rules } : {});
        const best = selectExternalAutomationCandidate(candidates);
        if (!best) {
          return { applied: false, source: null, reason: "no-candidate" };
        }
        await /** @type {(item: unknown) => Promise<unknown>} */ (itemUpdate).call(itemUtils, createdItem);
        const appliedSource = getAppliedMedkitSource(itemObj.flags) ?? best.source;
        return {
          applied: Boolean(appliedSource && appliedSource !== NEPTUNIUM_MEDKIT_SOURCE),
          source: appliedSource,
          reason: appliedSource && appliedSource !== NEPTUNIUM_MEDKIT_SOURCE ? "applied" : "no-candidate",
        };
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      lastError = msg;
      logger?.warn?.(`neptunium | External automation handover skipped for "${String(itemObj.name ?? "Item")}":`, err);
      return { applied: false, source: null, reason: "error", error: msg };
    }
  }

  /**
   * Handle Foundry `createItem` for drag-and-drop / Quick Insert / Slow Insert drop materializations
   * by triggering optional CPR/GPS handover only for the creating user and skipping suppressed importer calls.
   * @param {unknown} item
   * @param {Record<string, unknown> | null | undefined} options
   * @param {string | null | undefined} userId
   * @returns {Promise<ExternalHandoverResult | null>}
   */
  async function handleCreateItemHook(item, options, userId) {
    if (!isBridgeActive()) return null;
    const currentUid = getCurrentUserId();
    if (!userId || (currentUid && userId !== currentUid)) return null;
    if (directImportSuppressDepth > 0 || options?.neptuniumSkipExternalHandover === true) return null;
    if (!item || typeof item !== "object") return null;

    const itemObj = /** @type {Record<string, unknown>} */ (item);
    const flags = itemObj.flags;
    const np = flags && typeof flags === "object" ? (/** @type {Record<string, unknown>} */ (flags)).neptunium : null;
    if (!np || typeof np !== "object" || (/** @type {Record<string, unknown>} */ (np)).schemaVersion !== 1) {
      return null;
    }
    const npKey = typeof (/** @type {Record<string, unknown>} */ (np)).key === "string"
      ? String((/** @type {Record<string, unknown>} */ (np)).key).trim()
      : "";
    if (npKey && (suppressedCreateKeys.get(npKey) ?? 0) > 0) {
      return null;
    }

    const parent = /** @type {Record<string, unknown> | null | undefined} */ (itemObj.parent ?? itemObj.actor);
    const pack = itemObj.pack;
    if (typeof pack === "string" && pack.trim()) return null;

    const targetKind = parent ? "actor" : "world";
    const actorType = typeof parent?.type === "string" ? parent.type : null;
    return applyPreferredExternalAutomation(item, { targetKind, actorType });
  }

  /**
   * Check if both Neptunium and CPR are currently active.
   * @returns {boolean}
   */
  function isBridgeActive() {
    return Boolean(isSelfModuleActive() && isCprModuleActive() && getCprGlobal());
  }

  /**
   * Idempotently install wrappers onto CPR's `compendiumUtils` and `itemUtils`.
   * Leaves later external wrappers untouched on `stop()`.
   * @returns {boolean}
   */
  function install() {
    if (installed && installedPatch) return true;
    if (!isBridgeActive()) return false;

    const cpr = getCprGlobal();
    const utils = cpr && typeof cpr.utils === "object" ? /** @type {Record<string, unknown>} */ (cpr.utils) : null;
    const compendiumUtils = utils && typeof utils.compendiumUtils === "object"
      ? /** @type {Record<string, unknown>} */ (utils.compendiumUtils)
      : null;
    const itemUtils = utils && typeof utils.itemUtils === "object"
      ? /** @type {Record<string, unknown>} */ (utils.itemUtils)
      : null;

    if (
      !compendiumUtils
      || !itemUtils
      || typeof compendiumUtils.getAllAutomations !== "function"
      || typeof itemUtils.isUpToDate !== "function"
    ) {
      return false;
    }

    /** @type {Record<string, unknown>} */
    const originals = {
      getAllAutomations: compendiumUtils.getAllAutomations,
      isUpToDate: itemUtils.isUpToDate,
    };
    if (typeof compendiumUtils.getPreferredAutomation === "function") {
      originals.getPreferredAutomation = compendiumUtils.getPreferredAutomation;
    }
    if (typeof compendiumUtils.getAppliedOrPreferredAutomation === "function") {
      originals.getAppliedOrPreferredAutomation = compendiumUtils.getAppliedOrPreferredAutomation;
    }

    /**
     * @this {unknown}
     * @param {unknown} item
     * @param {Record<string, unknown>} [opts]
     */
    async function getAllAutomationsWrapper(item, opts = {}) {
      const prev = /** @type {(item: unknown, opts?: Record<string, unknown>) => Promise<CprAutomationCandidate[]>} */ (
        originals.getAllAutomations
      );
      const base = await prev.call(this, item, { ...opts });
      if (!Array.isArray(base) || !isBridgeActive() || !item || isItemSuppressed(item)) {
        return base;
      }
      if (readBridgeSettings().medkitProviderScope === "off") {
        return base;
      }
      try {
        const npCandidate = await resolveNeptuniumCandidate(item, opts);
        return mergeNeptuniumMedkitCandidate(base, npCandidate);
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err);
        logger?.warn?.("neptunium | Failed to resolve Medkit automation candidate", err);
        return base;
      }
    }

    /**
     * @this {unknown}
     * @param {unknown} item
     * @param {Record<string, unknown>} [opts]
     */
    async function getPreferredAutomationWrapper(item, opts = {}) {
      if (!isBridgeActive() || typeof compendiumUtils?.getAllAutomations !== "function") {
        const prev = /** @type {(item: unknown, opts?: Record<string, unknown>) => Promise<unknown>} */ (
          originals.getPreferredAutomation
        );
        return prev?.call(this, item, { ...opts });
      }
      const all = await /** @type {(item: unknown, opts?: Record<string, unknown>) => Promise<CprAutomationCandidate[]>} */ (
        compendiumUtils.getAllAutomations
      ).call(this, item, { ...opts });
      return Array.isArray(all) ? all[0]?.document : undefined;
    }

    /**
     * @this {unknown}
     * @param {unknown} item
     * @param {Record<string, unknown>} [opts]
     */
    async function getAppliedOrPreferredAutomationWrapper(item, opts = {}) {
      const prev = /** @type {(item: unknown, opts?: Record<string, unknown>) => Promise<unknown>} */ (
        originals.getAppliedOrPreferredAutomation
      );
      if (!isBridgeActive() || isItemSuppressed(item)) {
        return prev?.call(this, item, { ...opts });
      }
      const appliedSource = getAppliedMedkitSource(item);
      if (!appliedSource) {
        if (typeof compendiumUtils?.getPreferredAutomation === "function") {
          return /** @type {(item: unknown, opts?: Record<string, unknown>) => Promise<unknown>} */ (
            compendiumUtils.getPreferredAutomation
          ).call(this, item, { ...opts });
        }
        return prev?.call(this, item, { ...opts });
      }
      if (appliedSource !== NEPTUNIUM_MEDKIT_SOURCE) {
        return prev?.call(this, item, { ...opts });
      }
      try {
        const cand = await resolveNeptuniumCandidate(item, opts, { forceForAppliedNeptunium: true });
        return cand?.document;
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err);
        logger?.warn?.("neptunium | Failed to resolve applied Neptunium Medkit document", err);
        return undefined;
      }
    }

    /**
     * @this {unknown}
     * @param {unknown} item
     */
    async function isUpToDateWrapper(item) {
      const prev = /** @type {(item: unknown) => Promise<number>} */ (originals.isUpToDate);
      if (!isBridgeActive() || getAppliedMedkitSource(item) !== NEPTUNIUM_MEDKIT_SOURCE) {
        return prev.call(this, item);
      }
      try {
        const flags = item && typeof item === "object"
          ? /** @type {Record<string, unknown>} */ (item).flags
          : null;
        const cprFlags = flags && typeof flags === "object"
          ? /** @type {Record<string, unknown>} */ (flags)["chris-premades"]
          : null;
        const infoFlags = cprFlags && typeof cprFlags === "object"
          ? /** @type {Record<string, unknown>} */ (cprFlags).info
          : null;
        const savedRules = infoFlags && typeof infoFlags === "object"
          ? /** @type {Record<string, unknown>} */ (infoFlags).rules
          : undefined;
        const rulesOpts = typeof savedRules === "string" && savedRules.trim()
          ? { rules: savedRules.trim() }
          : {};
        const cand = await resolveNeptuniumCandidate(item, rulesOpts, { forceForAppliedNeptunium: true });
        if (!cand) return -1;
        const currentVer = typeof cand.version === "string" || typeof cand.version === "number"
          ? String(cand.version)
          : null;
        return compareNeptuniumMedkitVersion(getAppliedMedkitVersion(item), currentVer);
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err);
        logger?.warn?.("neptunium | Failed to check Neptunium Medkit update status", err);
        return -1;
      }
    }

    /** @type {Record<string, unknown>} */
    const wrappers = {
      getAllAutomations: getAllAutomationsWrapper,
      isUpToDate: isUpToDateWrapper,
    };
    if (originals.getPreferredAutomation) {
      wrappers.getPreferredAutomation = getPreferredAutomationWrapper;
    }
    if (originals.getAppliedOrPreferredAutomation) {
      wrappers.getAppliedOrPreferredAutomation = getAppliedOrPreferredAutomationWrapper;
    }

    installedPatch = { compendiumUtils, itemUtils, originals, wrappers };
    try {
      compendiumUtils.getAllAutomations = wrappers.getAllAutomations;
      if (compendiumUtils.getAllAutomations !== wrappers.getAllAutomations) {
        throw new TypeError("Read-only compendiumUtils.getAllAutomations");
      }
      if (wrappers.getPreferredAutomation) {
        compendiumUtils.getPreferredAutomation = wrappers.getPreferredAutomation;
        if (compendiumUtils.getPreferredAutomation !== wrappers.getPreferredAutomation) {
          throw new TypeError("Read-only compendiumUtils.getPreferredAutomation");
        }
      }
      if (wrappers.getAppliedOrPreferredAutomation) {
        compendiumUtils.getAppliedOrPreferredAutomation = wrappers.getAppliedOrPreferredAutomation;
        if (compendiumUtils.getAppliedOrPreferredAutomation !== wrappers.getAppliedOrPreferredAutomation) {
          throw new TypeError("Read-only compendiumUtils.getAppliedOrPreferredAutomation");
        }
      }
      itemUtils.isUpToDate = wrappers.isUpToDate;
      if (itemUtils.isUpToDate !== wrappers.isUpToDate) {
        throw new TypeError("Read-only itemUtils.isUpToDate");
      }
      installed = true;
      lastError = null;
      return true;
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
      stop();
      return false;
    }
  }

  /**
   * Uninstall Neptunium's Medkit wrappers conservatively (preserving any external wrapper added afterward)
   * and clear cached candidate payloads.
   */
  function stop() {
    if (installedPatch) {
      const { compendiumUtils, itemUtils, originals, wrappers } = installedPatch;
      for (const key of ["getAllAutomations", "getPreferredAutomation", "getAppliedOrPreferredAutomation"]) {
        if (wrappers[key] && compendiumUtils[key] === wrappers[key]) {
          try {
            compendiumUtils[key] = originals[key];
          } catch {
            // Keep existing wrapper when property became non-writable
          }
        }
      }
      if (wrappers.isUpToDate && itemUtils.isUpToDate === wrappers.isUpToDate) {
        try {
          itemUtils.isUpToDate = originals.isUpToDate;
        } catch {
          // Keep existing wrapper when property became non-writable
        }
      }
      installedPatch = null;
    }
    installed = false;
    invalidateCache();
  }

  /**
   * Clear compiled candidate cache when recipes, snapshot, settings, or display modes change.
   */
  function invalidateCache() {
    cacheEpoch += 1;
    compiledCandidateCache.clear();
    nonRecipeShortCircuitCache.clear();
  }

  /**
   * Read-only diagnostic summary for `api.getCprMedkitStatus()`.
   * @returns {CprMedkitBridgeStatus}
   */
  function getStatus() {
    const settings = readBridgeSettings();
    return {
      installed,
      cprActive: Boolean(isCprModuleActive() && getCprGlobal()),
      preferExternalAutomationOnImport: settings.preferExternalAutomationOnImport,
      medkitProviderScope: settings.medkitProviderScope,
      medkitPriority: settings.medkitPriority ?? DEFAULT_MEDKIT_PRIORITY,
      lastError,
    };
  }

  return {
    install,
    stop,
    invalidateCache,
    getStatus,
    resolveNeptuniumCandidate,
    probeExternalAutomations,
    applyPreferredExternalAutomation,
    handleCreateItemHook,
    withSuppressedCreateHook,
  };
}
