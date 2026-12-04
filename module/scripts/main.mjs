// @ts-check

import {
  DEFAULT_MEDKIT_PRIORITY,
  DEFAULT_PREFER_EXTERNAL_MODE,
  normalizeMedkitPriority,
  normalizeMedkitProviderScope,
  normalizePreferExternalMode,
} from "./domain/cpr-medkit.mjs";
import { parseGlobalSearchScope } from "./domain/ecosystem.mjs";
import { isValidSnapshotId } from "./domain/snapshot-contract.mjs";
import { preserveNeptuniumFlagsOnUpdate } from "./domain/metadata-guard.mjs";
import {
  convertClassRecord,
  convertFeatureRecord,
  convertSubclassRecord,
} from "./domain/class-converter.mjs";
import { filterGenericEntityIndex } from "./domain/entity-index.mjs";
import { convertItemRecord } from "./domain/item-converter.mjs";
import { convertMonsterRecord } from "./domain/monster-converter.mjs";
import { filterMonsterIndex } from "./domain/monster-index.mjs";
import { convertBackgroundRecord, convertRaceRecord } from "./domain/origin-converter.mjs";
import {
  compileRecipe,
  listRegisteredRecipes,
  registerRuntimeRecipes,
  setWorldCustomRecipes,
  unregisterRuntimeRecipes,
  validateRecipe,
} from "./domain/recipes/index.mjs";
import { convertSpellRecord } from "./domain/spell-converter.mjs";
import { createSourceCatalogLookup } from "./domain/source-catalog.mjs";
import { normalizeLocalMechanicsReuseMode, normalizeReuseSettings } from "./domain/source-tier.mjs";
import { DEFAULT_SNAPSHOT_STORE_PATH, filterSpellIndex, normalizeStoreBasePath } from "./domain/spell-index.mjs";
import { convertJournalRecord, convertTableRecord } from "./domain/table-journal-converter.mjs";
import { createNeptuniumBrowserClass } from "./runtime/browser-app.mjs";
import {
  SETTING_BROWSER_UI_STATE_JSON,
  getBrowserUiStateTarget,
  readStoredBrowserUiState,
} from "./runtime/browser-ui-state.mjs";
import { createCprMedkitBridge } from "./runtime/cpr-medkit-bridge.mjs";
import { createNeptuniumEcosystemBridge } from "./runtime/ecosystem-bridge.mjs";
import { createSpellImporter } from "./runtime/importer.mjs";
import {
  DIRECTORY_ENTRY_POINTS,
  registerSidebarLayoutAction,
  resolveDirectoryTarget,
  syncDirectoryOpenButton,
  syncSidebarLauncherButton,
} from "./runtime/sidebar-button.mjs";
import { createSnapshotClient } from "./runtime/snapshot-client.mjs";
import { createSnapshotManager } from "./runtime/snapshot-manager.mjs";
import { createWorldRefreshService } from "./runtime/world-refresh-service.mjs";

/** @typedef {import('../../types/correspondence.d.ts').LocalMechanicsReuseMode} LocalMechanicsReuseMode */
/** @typedef {import('../../types/foundry-dnd5e.d.ts').CprMedkitBridgeStatus} CprMedkitBridgeStatus */
/** @typedef {import('../../types/foundry-dnd5e.d.ts').ItemImportOptions} ItemImportOptions */
/** @typedef {import('../../types/foundry-dnd5e.d.ts').MedkitProviderScope} MedkitProviderScope */
/** @typedef {import('../../types/foundry-dnd5e.d.ts').MonsterConversionOptions} MonsterConversionOptions */
/** @typedef {import('../../types/foundry-dnd5e.d.ts').MonsterIndexFilter} MonsterIndexFilter */
/** @typedef {import('../../types/foundry-dnd5e.d.ts').NeptuniumEcosystemSyncSummary} NeptuniumEcosystemSyncSummary */
/** @typedef {import('../../types/foundry-dnd5e.d.ts').NeptuniumGlobalSearchEntities} NeptuniumGlobalSearchEntities */
/** @typedef {import('../../types/foundry-dnd5e.d.ts').NeptuniumGlobalSearchLibraries} NeptuniumGlobalSearchLibraries */
/** @typedef {import('../../types/foundry-dnd5e.d.ts').NeptuniumModuleApi} NeptuniumModuleApi */
/** @typedef {import('../../types/foundry-dnd5e.d.ts').NeptuniumStatus} NeptuniumStatus */
/** @typedef {import('../../types/foundry-dnd5e.d.ts').PreferExternalAutomationMode} PreferExternalAutomationMode */
/** @typedef {import('../../types/foundry-dnd5e.d.ts').SpellConversionOptions} SpellConversionOptions */
/** @typedef {import('../../types/foundry-dnd5e.d.ts').SpellDescriptionLanguage} SpellDescriptionLanguage */
/** @typedef {import('../../types/foundry-dnd5e.d.ts').SpellDisplayNameMode} SpellDisplayNameMode */
/** @typedef {import('../../types/foundry-dnd5e.d.ts').SpellIndexFilter} SpellIndexFilter */

export const MODULE_ID = "neptunium";
export const SETTING_ACTIVE_SNAPSHOT_ID = "activeSnapshotId";
export const SETTING_SNAPSHOT_STORE_PATH = "snapshotStorePath";
export const SETTING_DEFAULT_NAME_MODE = "defaultNameMode";
export const SETTING_DEFAULT_DESCRIPTION_LANGUAGE = "defaultDescriptionLanguage";
export const SETTING_LOCAL_MECHANICS_REUSE = "localMechanicsReuseMode";
export const SETTING_REUSE_LOCAL_VISUALS = "reuseLocalVisuals";
export const SETTING_REUSE_SETTINGS_MIGRATED_V2 = "reuseSettingsMigratedV2";
export const SETTING_ALLOW_PLAYER_BROWSE = "allowPlayerBrowse";
export const SETTING_GLOBAL_SEARCH_ENTITIES = "globalSearchEntities";
export const SETTING_GLOBAL_SEARCH_LIBRARIES = "globalSearchLibraries";
export const SETTING_CUSTOM_RECIPES_JSON = "customRecipesJson";
export const SETTING_PREFER_EXTERNAL_AUTOMATION = "preferExternalAutomationOnImport";
export const SETTING_MEDKIT_PROVIDER_SCOPE = "medkitProviderScope";
export const SETTING_MEDKIT_PRIORITY = "medkitPriority";
export const SETTING_SPELL_REVIEW_RECORDS_JSON = "spellReviewRecordsJson";

export { DEFAULT_SNAPSHOT_STORE_PATH, SETTING_BROWSER_UI_STATE_JSON };

/**
 * @typedef {import('./runtime/browser-ui-state.mjs').BrowserTopTab | import('../../types/fiveetools.d.ts').EntityType} NeptuniumBrowserTabTarget
 */

/**
 * @typedef {{
 *   tab?: NeptuniumBrowserTabTarget,
 *   target?: NeptuniumBrowserTabTarget,
 *   rendered?: boolean,
 *   minimized?: boolean,
 *   navigate: (target: { tab: NeptuniumBrowserTabTarget, key?: string | null }) => Promise<void>,
 *   render: (options?: boolean | { force?: boolean }) => Promise<unknown>,
 *   maximize?: () => Promise<unknown>,
 *   bringToFront?: () => void,
 * }} NeptuniumBrowserHandle
 */

let isReady = false;
let storeOrSnapshotChangeSeq = 0;
/** @type {NeptuniumBrowserHandle | null} */
let browserInstance = null;

const snapshotClient = createSnapshotClient();

/**
 * Localize a message key safely when `game.i18n` is present.
 * @param {string} key
 * @param {Record<string, unknown>} [data]
 * @returns {string}
 */
function localizeKey(key, data) {
  const i18n = typeof game !== "undefined" ? game.i18n : undefined;
  if (data && typeof i18n?.format === "function") {
    const formatted = Object.fromEntries(
      Object.entries(data).map(([k, v]) => [k, String(v)]),
    );
    return i18n.format(key, formatted);
  }
  return i18n?.localize?.(key) ?? key;
}

/**
 * Read a world string setting safely if settings have been registered.
 * @param {"activeSnapshotId" | "snapshotStorePath" | "defaultNameMode" | "defaultDescriptionLanguage" | "localMechanicsReuseMode" | "globalSearchEntities" | "globalSearchLibraries" | "preferExternalAutomationOnImport" | "medkitProviderScope"} key
 * @param {string | null} fallback
 * @returns {string | null}
 */
function readStringSetting(key, fallback) {
  try {
    const value = typeof game !== "undefined" ? game.settings?.get(MODULE_ID, key) : undefined;
    if (typeof value === "string") {
      const trimmed = value.trim();
      return trimmed || fallback;
    }
    return fallback;
  } catch {
    return fallback;
  }
}

/**
 * Read a boolean setting safely with fallback before registration.
 * @param {"reuseLocalVisuals" | "reuseSettingsMigratedV2" | "allowPlayerBrowse"} key
 * @param {boolean} fallback
 * @returns {boolean}
 */
function readBooleanSetting(key, fallback) {
  try {
    const value = typeof game !== "undefined" ? game.settings?.get(MODULE_ID, key) : undefined;
    return typeof value === "boolean" ? value : fallback;
  } catch {
    return fallback;
  }
}

/**
 * Read a numeric setting safely with fallback before registration.
 * @param {"medkitPriority"} key
 * @param {number} fallback
 * @returns {number}
 */
function readNumberSetting(key, fallback) {
  try {
    const value = typeof game !== "undefined" ? game.settings?.get(MODULE_ID, key) : undefined;
    return typeof value === "number" && Number.isFinite(value) ? value : fallback;
  } catch {
    return fallback;
  }
}

/**
 * Read normalized runtime settings for snapshot fetching and spell conversion.
 * @returns {{
 *   activeSnapshotId: string | null,
 *   snapshotStorePath: string,
 *   defaultNameMode: SpellDisplayNameMode,
 *   defaultDescriptionLanguage: SpellDescriptionLanguage,
 *   localMechanicsReuseMode: LocalMechanicsReuseMode,
 *   reuseLocalVisuals: boolean,
 *   allowPlayerBrowse: boolean,
 *   globalSearchEntities: NeptuniumGlobalSearchEntities,
 *   globalSearchLibraries: NeptuniumGlobalSearchLibraries,
 *   preferExternalAutomationOnImport: PreferExternalAutomationMode,
 *   medkitProviderScope: MedkitProviderScope,
 *   medkitPriority: number,
 * }}
 */
function getRuntimeSettings() {
  const rawStore = readStringSetting(SETTING_SNAPSHOT_STORE_PATH, DEFAULT_SNAPSHOT_STORE_PATH);
  let snapshotStorePath = DEFAULT_SNAPSHOT_STORE_PATH;
  try {
    snapshotStorePath = normalizeStoreBasePath(rawStore ?? DEFAULT_SNAPSHOT_STORE_PATH);
  } catch {
    snapshotStorePath = DEFAULT_SNAPSHOT_STORE_PATH;
  }

  const rawNameMode = readStringSetting(SETTING_DEFAULT_NAME_MODE, "zh");
  const defaultNameMode = rawNameMode === "bilingual" || rawNameMode === "en" ? rawNameMode : "zh";

  const rawDescLang = readStringSetting(SETTING_DEFAULT_DESCRIPTION_LANGUAGE, "zh");
  const defaultDescriptionLanguage = rawDescLang === "bilingual" || rawDescLang === "en" ? rawDescLang : "zh";

  const scope = parseGlobalSearchScope(
    readStringSetting(SETTING_GLOBAL_SEARCH_ENTITIES, "all"),
    readStringSetting(SETTING_GLOBAL_SEARCH_LIBRARIES, "all"),
  );

  return {
    activeSnapshotId: readStringSetting(SETTING_ACTIVE_SNAPSHOT_ID, null),
    snapshotStorePath,
    defaultNameMode,
    defaultDescriptionLanguage,
    localMechanicsReuseMode: normalizeLocalMechanicsReuseMode(readStringSetting(SETTING_LOCAL_MECHANICS_REUSE, "all")),
    reuseLocalVisuals: readBooleanSetting(SETTING_REUSE_LOCAL_VISUALS, true),
    allowPlayerBrowse: readBooleanSetting(SETTING_ALLOW_PLAYER_BROWSE, true),
    globalSearchEntities: scope.entitiesMode,
    globalSearchLibraries: scope.librariesMode,
    preferExternalAutomationOnImport: normalizePreferExternalMode(
      readStringSetting(SETTING_PREFER_EXTERNAL_AUTOMATION, DEFAULT_PREFER_EXTERNAL_MODE),
    ),
    medkitProviderScope: normalizeMedkitProviderScope(
      readStringSetting(SETTING_MEDKIT_PROVIDER_SCOPE, "recipes-only"),
    ),
    medkitPriority: normalizeMedkitPriority(readNumberSetting(SETTING_MEDKIT_PRIORITY, DEFAULT_MEDKIT_PRIORITY)),
  };
}

/** @type {ReturnType<typeof createCprMedkitBridge> | null} */
let cprMedkitBridge = null;

const importer = createSpellImporter({
  snapshotClient,
  getSettings: getRuntimeSettings,
  getCprMedkitBridge: () => cprMedkitBridge,
});

cprMedkitBridge = createCprMedkitBridge({
  importer,
  getSettings: getRuntimeSettings,
});

/**
 * Check if current user is allowed to open the Neptunium browser.
 * @returns {boolean}
 */
function canBrowse() {
  if (typeof game !== "undefined" && game.user?.isGM) return true;
  return getRuntimeSettings().allowPlayerBrowse;
}

/**
 * Check if current user can create World Actors (for monster drag-and-drop import).
 * @returns {boolean}
 */
function canCreateWorldActor() {
  const user = typeof game !== "undefined" ? game.user : undefined;
  if (user?.isGM) return true;
  return Boolean(
    typeof Actor !== "undefined"
    && user
    && Actor.canUserCreate?.(/** @type {User.Internal.Implementation} */ (user)),
  );
}

const ecosystemBridge = createNeptuniumEcosystemBridge({
  snapshotClient,
  importer,
  getSettings: getRuntimeSettings,
  canBrowse,
  canCreateWorldActor,
  openBrowser,
  localize: (key, data) => localizeKey(key, data),
});

const snapshotManager = createSnapshotManager({
  snapshotClient,
  getSettings: getRuntimeSettings,
  activateSnapshot,
  localize: (key, data) => localizeKey(key, data),
});

const worldRefreshService = createWorldRefreshService({
  snapshotClient,
  importer,
  getSettings: getRuntimeSettings,
  localize: (key, data) => localizeKey(key, data),
});

/**
 * Build the public read-only status snapshot of the module.
 * @returns {NeptuniumStatus}
 */
export function getStatus() {
  const mod = typeof game !== "undefined" ? game.modules?.get(MODULE_ID) : undefined;
  const settings = getRuntimeSettings();
  return {
    moduleId: MODULE_ID,
    version: mod?.version ?? "0.0.0",
    ready: isReady,
    activeSnapshotId: settings.activeSnapshotId,
    snapshotStorePath: settings.snapshotStorePath,
    localMechanicsReuseMode: settings.localMechanicsReuseMode,
    reuseLocalVisuals: settings.reuseLocalVisuals,
    allowPlayerBrowse: settings.allowPlayerBrowse,
  };
}

/**
 * Return the latest Quick Insert / Truesight ecosystem synchronization summary.
 * @returns {NeptuniumEcosystemSyncSummary}
 */
export function getEcosystemStatus() {
  return ecosystemBridge.getStatusSummary();
}

/**
 * Return the read-only status of Neptunium's optional CPR / GPS Medkit collaboration bridge.
 * @returns {CprMedkitBridgeStatus}
 */
export function getCprMedkitStatus() {
  return cprMedkitBridge?.getStatus() ?? {
    installed: false,
    cprActive: false,
    preferExternalAutomationOnImport: DEFAULT_PREFER_EXTERNAL_MODE,
    medkitProviderScope: "recipes-only",
    medkitPriority: DEFAULT_MEDKIT_PRIORITY,
    lastError: null,
  };
}

/**
 * Synchronize Neptunium's active snapshot indexes into Quick Insert and Truesight (Slow Insert).
 * @returns {Promise<NeptuniumEcosystemSyncSummary>}
 */
export function syncEcosystem() {
  return ecosystemBridge.syncEcosystem();
}

/**
 * Explicitly switch the active snapshot in world settings (GM only) and notify open UIs.
 * @param {string} snapshotId
 * @returns {Promise<void>}
 */
export async function activateSnapshot(snapshotId) {
  if (typeof game !== "undefined" && game.user && !game.user.isGM) {
    throw new Error(localizeKey("NEPTUNIUM.Error.Forbidden"));
  }
  if (!isValidSnapshotId(snapshotId)) {
    throw new Error(localizeKey("NEPTUNIUM.Error.InvalidSnapshot", { id: String(snapshotId) }));
  }

  const { snapshotStorePath } = getRuntimeSettings();
  await snapshotClient.fetchManifest(snapshotStorePath, snapshotId);
  snapshotClient.clearCache();
  ecosystemBridge.invalidateCache();
  cprMedkitBridge?.invalidateCache();
  await snapshotManager.syncActiveInRegistry(snapshotId);
  const seqBefore = storeOrSnapshotChangeSeq;
  if (typeof game !== "undefined") {
    await game.settings?.set(MODULE_ID, SETTING_ACTIVE_SNAPSHOT_ID, snapshotId);
  }
  if (storeOrSnapshotChangeSeq === seqBefore) {
    Hooks.callAll("neptuniumSnapshotChanged", { snapshotId, storePath: snapshotStorePath });
    if (isReady) {
      void ecosystemBridge.syncEcosystem().catch(err => {
        console.warn(`${MODULE_ID} | Ecosystem sync after snapshot activation failed`, err);
      });
    }
  }
}

/**
 * Build a local immutable snapshot directly inside Foundry from local 5etools data (GM only).
 * @param {import('../../types/foundry-dnd5e.d.ts').BrowserSnapshotBuildOptions} options
 */
export function buildSnapshot(options) {
  return snapshotManager.buildSnapshot(options);
}

/**
 * Logically archive an inactive snapshot in `registry.json` (GM only).
 * @param {string} snapshotId
 */
export function archiveSnapshot(snapshotId) {
  return snapshotManager.archiveSnapshot(snapshotId);
}

/**
 * Restore a logically archived snapshot in `registry.json` (GM only).
 * @param {string} snapshotId
 */
export function unarchiveSnapshot(snapshotId) {
  return snapshotManager.unarchiveSnapshot(snapshotId);
}

/**
 * Inspect pairing & skipped entries audit CSV for a snapshot.
 * @param {string} snapshotId
 */
export function inspectSnapshotAudit(snapshotId) {
  return snapshotManager.inspectSnapshotAudit(snapshotId);
}

/**
 * Open (or focus) the singleton Neptunium browser window.
 * @param {{ tab?: NeptuniumBrowserTabTarget, key?: string | null }} [options]
 * @returns {Promise<unknown>}
 */
export async function openBrowser(options = {}) {
  if (typeof game !== "undefined" && game.user && !canBrowse()) {
    throw new Error(localizeKey("NEPTUNIUM.Error.Forbidden"));
  }

  if (!browserInstance) {
    const BrowserCls = createNeptuniumBrowserClass({
      snapshotClient,
      importer,
      snapshotManager,
      worldRefreshService,
      cprMedkitBridge,
      findExistingWorldDocument: (prop, key, snapshotId) =>
        ecosystemBridge.findExistingWorldDocument(prop, key, snapshotId),
      openColdFishPreview: async uuid => {
        const cf = typeof game !== "undefined" ? game.modules?.get("cold-fish") : undefined;
        if (!cf?.active || typeof cf.api?.openPreview !== "function") return null;
        return cf.api.openPreview(uuid);
      },
      getSettings: getRuntimeSettings,
      activateSnapshot,
    });
    browserInstance = /** @type {NeptuniumBrowserHandle} */ (
      /** @type {unknown} */ (new BrowserCls({
        initialTab: options.tab,
        initialKey: options.key ?? null,
      }))
    );
    await browserInstance.render({ force: true });
    return browserInstance;
  }

  // The tab switches synchronously; bring the window forward while the entry preview loads.
  const navigation = options.tab || options.key
    ? browserInstance.navigate({ tab: options.tab ?? browserInstance.tab ?? "spells", key: options.key ?? null })
    : null;

  if (browserInstance.rendered) {
    if (browserInstance.minimized && typeof browserInstance.maximize === "function") {
      await browserInstance.maximize();
    }
    browserInstance.bringToFront?.();
  } else {
    await browserInstance.render({ force: true });
  }

  await navigation;
  return browserInstance;
}

/**
 * List available local immutable snapshots from the store registry.
 */
export async function listSnapshots() {
  const { snapshotStorePath } = getRuntimeSettings();
  return snapshotClient.fetchRegistry(snapshotStorePath);
}

/**
 * Search spells from the active snapshot's lightweight `index/spell.json` without fetching shards.
 * @param {SpellIndexFilter} [filter]
 */
export async function searchSpells(filter = {}) {
  const { snapshotId, storePath } = await importer.resolveActiveContext();
  if (!snapshotId) return [];
  const [entries, sourceEntries] = await Promise.all([
    snapshotClient.fetchSpellIndex(storePath, snapshotId),
    snapshotClient.fetchSourceCatalog(storePath, snapshotId),
  ]);
  const sourceCatalog = createSourceCatalogLookup(sourceEntries);
  return filterSpellIndex(entries, filter, { sourceCatalog });
}

/**
 * Fetch a single shard on demand and convert the spell preview document.
 * @param {string} key
 * @param {Partial<SpellConversionOptions>} [options]
 */
export async function previewSpell(key, options = {}) {
  const ctx = await importer.resolveActiveContext();
  const snapshotId = typeof options.snapshotId === "string" && options.snapshotId.trim()
    ? options.snapshotId.trim()
    : ctx.snapshotId;
  if (!snapshotId) {
    throw new Error(localizeKey("NEPTUNIUM.Snapshot.None"));
  }
  const index = await snapshotClient.fetchSpellIndex(ctx.storePath, snapshotId);
  const entry = index.find(item => item.key === key) ?? null;
  if (!entry) {
    throw new Error(localizeKey("NEPTUNIUM.Error.SpellNotFound", { key }));
  }
  const { record } = await importer.loadRecordForKey(key, entry, { snapshotId });
  return importer.prepareSpellDocument(record, { ...options, snapshotId });
}

/**
 * Fetch, convert, and import a single spell by canonical key into World Items, Actor, or Compendium.
 * @param {string} key
 * @param {string} [targetId]
 * @param {Partial<SpellConversionOptions> & ItemImportOptions} [options]
 * @returns {Promise<unknown>}
 */
export async function importSpell(key, targetId = "world", options = {}) {
  const prepared = await previewSpell(key, options);
  return importer.importSpellData(prepared.document, targetId, {
    preferExternalAutomation: options.preferExternalAutomation,
  });
}

/**
 * Search monsters from the active snapshot's lightweight `index/monster.json` without fetching shards.
 * @param {MonsterIndexFilter} [filter]
 */
export async function searchMonsters(filter = {}) {
  const { snapshotId, storePath } = await importer.resolveActiveContext();
  if (!snapshotId) return [];
  const [entries, sourceEntries] = await Promise.all([
    snapshotClient.fetchMonsterIndex(storePath, snapshotId),
    snapshotClient.fetchSourceCatalog(storePath, snapshotId),
  ]);
  const sourceCatalog = createSourceCatalogLookup(sourceEntries);
  return filterMonsterIndex(entries, filter, { sourceCatalog });
}

/**
 * Fetch a single monster shard on demand and convert the NPC preview document.
 * @param {string} key
 * @param {Partial<MonsterConversionOptions>} [options]
 */
export async function previewMonster(key, options = {}) {
  const ctx = await importer.resolveActiveContext();
  const snapshotId = typeof options.snapshotId === "string" && options.snapshotId.trim()
    ? options.snapshotId.trim()
    : ctx.snapshotId;
  if (!snapshotId) {
    throw new Error(localizeKey("NEPTUNIUM.Snapshot.None"));
  }
  const index = await snapshotClient.fetchMonsterIndex(ctx.storePath, snapshotId);
  const entry = index.find(item => item.key === key) ?? null;
  if (!entry) {
    throw new Error(localizeKey("NEPTUNIUM.Error.MonsterNotFound", { key }));
  }
  const { record } = await importer.loadMonsterRecordForKey(key, entry, { snapshotId });
  return importer.prepareMonsterDocument(record, { ...options, snapshotId });
}

/**
 * Fetch, convert, lazily resolve referenced spells, and import an NPC Actor into World or Compendium.
 * @param {string} key
 * @param {string} [targetId]
 * @param {Partial<MonsterConversionOptions> & ItemImportOptions} [options]
 * @returns {Promise<unknown>}
 */
export async function importMonster(key, targetId = "world", options = {}) {
  const prepared = await previewMonster(key, options);
  return importer.importMonsterData(prepared.document, targetId, prepared.spellReferences, options);
}

/**
 * Search any M5/M6 entity category from the active snapshot's lightweight `index/<entityType>.json`.
 * @param {import('../../types/fiveetools.d.ts').EntityType} entityType
 * @param {import('./domain/entity-index.mjs').GenericEntityIndexFilter} [filter]
 */
export async function searchEntities(entityType, filter = {}) {
  const { snapshotId, storePath } = await importer.resolveActiveContext();
  if (!snapshotId) return [];
  const [entries, sourceEntries] = await Promise.all([
    snapshotClient.fetchEntityIndex(storePath, snapshotId, entityType),
    snapshotClient.fetchSourceCatalog(storePath, snapshotId),
  ]);
  const sourceCatalog = createSourceCatalogLookup(sourceEntries);
  return filterGenericEntityIndex(entries, filter, { sourceCatalog });
}

/**
 * Fetch a single M5/M6 entity shard on demand and convert its preview document without mutating World state.
 * @param {import('../../types/fiveetools.d.ts').EntityType} entityType
 * @param {string} key
 * @param {Partial<import('../../types/foundry-dnd5e.d.ts').GenericItemConversionOptions>} [options]
 */
export async function previewEntity(entityType, key, options = {}) {
  const ctx = await importer.resolveActiveContext();
  const snapshotId = typeof options.snapshotId === "string" && options.snapshotId.trim()
    ? options.snapshotId.trim()
    : ctx.snapshotId;
  if (!snapshotId) {
    throw new Error(localizeKey("NEPTUNIUM.Snapshot.None"));
  }
  const index = await snapshotClient.fetchEntityIndex(ctx.storePath, snapshotId, entityType);
  const entry = index.find(item => item.key === key) ?? null;
  if (!entry) {
    throw new Error(localizeKey("NEPTUNIUM.Error.EntityNotFound", { key }));
  }
  const { record } = await importer.loadEntityRecordForKey(entityType, key, entry, { snapshotId });
  return importer.prepareEntityDocument(entityType, record, {
    ...options,
    snapshotId,
    materializeDependencies: false,
  });
}

/**
 * Fetch, convert (with SRD-first + idempotent World dependency materialization), and import an M5/M6 entity.
 * @param {import('../../types/fiveetools.d.ts').EntityType} entityType
 * @param {string} key
 * @param {string} [targetId]
 * @param {Partial<import('../../types/foundry-dnd5e.d.ts').GenericItemConversionOptions> & ItemImportOptions} [options]
 * @returns {Promise<unknown>}
 */
export async function importEntity(entityType, key, targetId = "world", options = {}) {
  return importer.importEntityByKey(entityType, key, targetId, options);
}

/**
 * Deterministically resolve a World Document (`flags.neptunium` or legacy non-Neptunium Item/Actor/RollTable/Journal)
 * back to its canonical entry in the active snapshot.
 * @param {unknown} worldDoc
 * @param {import('../../types/foundry-dnd5e.d.ts').WorldDocumentSnapshotMatchOptions} [options]
 * @returns {Promise<import('../../types/foundry-dnd5e.d.ts').WorldDocumentSnapshotMatchResult>}
 */
export function matchWorldDocumentToSnapshot(worldDoc, options = {}) {
  return importer.matchWorldDocumentToSnapshot(worldDoc, options);
}

/**
 * Scan World documents (and optionally Actor-owned embedded items & unclaimed legacy documents)
 * against the active snapshot in strict read-only dry-run mode.
 * @param {import('../../types/foundry-dnd5e.d.ts').WorldRefreshScanOptions} [options]
 * @returns {Promise<import('../../types/foundry-dnd5e.d.ts').WorldRefreshScanResult>}
 */
export function scanWorldUpdates(options = {}) {
  return worldRefreshService.scanWorldUpdates(options);
}

/**
 * Apply selective controlled refreshes (`text` / `mechanics` / `full`) to selected World documents (GM only).
 * @param {import('../../types/foundry-dnd5e.d.ts').WorldRefreshApplyOptions} options
 * @returns {Promise<import('../../types/foundry-dnd5e.d.ts').WorldRefreshApplySummary>}
 */
export function applyWorldUpdates(options) {
  return worldRefreshService.applyWorldUpdates(options);
}

/**
 * Parse and apply the world `customRecipesJson` setting value fail-soft, logging any validation issues.
 * @param {unknown} rawValue
 * @param {boolean} notifyChange
 */
function applyWorldCustomRecipesSetting(rawValue, notifyChange) {
  const res = setWorldCustomRecipes(rawValue);
  cprMedkitBridge?.invalidateCache();
  if (res.errors.length > 0) {
    console.warn(`${MODULE_ID} | Custom recipe setting reported ${res.errors.length} issue(s)`, res.errors);
  }
  if (notifyChange && typeof Hooks !== "undefined") {
    Hooks.callAll("neptuniumRecipesChanged", {
      origin: "world",
      registeredIds: res.registeredIds,
      invalidCount: res.invalidCount,
    });
  }
  return res;
}

/**
 * Register runtime custom recipes via the public module API (fail-soft per entry).
 * @type {NonNullable<NeptuniumModuleApi["registerRecipes"]>}
 */
function registerRecipes(recipes, options) {
  const res = registerRuntimeRecipes(recipes, options);
  if (res.registeredIds.length > 0) {
    cprMedkitBridge?.invalidateCache();
    if (typeof Hooks !== "undefined") {
      Hooks.callAll("neptuniumRecipesChanged", {
        origin: "api",
        registeredIds: res.registeredIds,
        invalidCount: res.invalidCount,
      });
    }
  }
  return res;
}

/**
 * Unregister runtime API recipes by recipe ID(s) or namespace.
 * @type {NonNullable<NeptuniumModuleApi["unregisterRecipes"]>}
 */
function unregisterRecipes(idsOrNamespace) {
  const removed = unregisterRuntimeRecipes(idsOrNamespace);
  if (removed > 0) {
    cprMedkitBridge?.invalidateCache();
    if (typeof Hooks !== "undefined") {
      Hooks.callAll("neptuniumRecipesChanged", {
        origin: "api",
        removedCount: removed,
      });
    }
  }
  return removed;
}

/** @type {NeptuniumModuleApi} */
export const api = {
  apiVersion: 1,
  getStatus,
  getCprMedkitStatus,
  getEcosystemStatus,
  syncEcosystem,
  openBrowser,
  listSnapshots,
  activateSnapshot,
  buildSnapshot,
  archiveSnapshot,
  unarchiveSnapshot,
  inspectSnapshotAudit,
  searchSpells,
  previewSpell,
  importSpell,
  convertSpellRecord,
  searchMonsters,
  previewMonster,
  importMonster,
  convertMonsterRecord,
  convertItemRecord,
  convertClassRecord,
  convertSubclassRecord,
  convertFeatureRecord,
  convertRaceRecord,
  convertBackgroundRecord,
  convertTableRecord,
  convertJournalRecord,
  searchEntities,
  previewEntity,
  importEntity,
  matchWorldDocumentToSnapshot,
  scanWorldUpdates,
  applyWorldUpdates,
  registerRecipes,
  unregisterRecipes,
  listRecipes: listRegisteredRecipes,
  validateRecipe,
  compileRecipe,
};

const BaseApplicationV2 = /** @type {typeof foundry.applications.api.ApplicationV2} */ (
  typeof foundry !== "undefined" && foundry?.applications?.api?.ApplicationV2
    ? foundry.applications.api.ApplicationV2
    : class {}
);

/**
 * Menu launcher shim so opening Neptunium from Foundry Settings always opens the singleton browser.
 */
class NeptuniumMenuLauncher extends BaseApplicationV2 {
  /**
   * @returns {Promise<this>}
   */
  async render() {
    await openBrowser();
    return this;
  }
}

/**
 * Normalize an ApplicationV2 or jQuery-like `html` parameter into an `HTMLElement`.
 * @param {unknown} html
 * @returns {HTMLElement | null}
 */
function resolveHtmlElement(html) {
  if (!html) return null;
  if (typeof HTMLElement !== "undefined" && html instanceof HTMLElement) return html;
  const obj = /** @type {Record<string, unknown>} */ (html);
  if (typeof obj.querySelector === "function") return /** @type {HTMLElement} */ (html);
  const first = /** @type {unknown[] | undefined} */ (/** @type {unknown} */ (html));
  if (first?.[0] && typeof (/** @type {Record<string, unknown>} */ (first[0])).querySelector === "function") {
    return /** @type {HTMLElement} */ (first[0]);
  }
  return null;
}

Hooks.once("init", () => {
  /** @param {string} label */
  const triggerEcosystemSync = label => {
    if (!isReady) return;
    void ecosystemBridge.syncEcosystem().catch(err => {
      console.warn(`${MODULE_ID} | Ecosystem sync after ${label} failed`, err);
    });
  };

  const onStoreOrSnapshotChange = () => {
    storeOrSnapshotChangeSeq += 1;
    snapshotClient.clearCache();
    importer.invalidateCache?.({ snapshots: true });
    ecosystemBridge.invalidateCache();
    cprMedkitBridge?.invalidateCache();
    Hooks.callAll("neptuniumSnapshotChanged", {
      snapshotId: getRuntimeSettings().activeSnapshotId,
      storePath: getRuntimeSettings().snapshotStorePath,
    });
    triggerEcosystemSync("snapshot change");
  };

  game.settings?.register(MODULE_ID, SETTING_ACTIVE_SNAPSHOT_ID, {
    name: "NEPTUNIUM.Settings.ActiveSnapshot.Name",
    hint: "NEPTUNIUM.Settings.ActiveSnapshot.Hint",
    scope: "world",
    config: true,
    type: String,
    default: "",
    onChange: onStoreOrSnapshotChange,
  });

  game.settings?.register(MODULE_ID, SETTING_SNAPSHOT_STORE_PATH, {
    name: "NEPTUNIUM.Settings.SnapshotStorePath.Name",
    hint: "NEPTUNIUM.Settings.SnapshotStorePath.Hint",
    scope: "world",
    config: true,
    type: String,
    default: DEFAULT_SNAPSHOT_STORE_PATH,
    onChange: onStoreOrSnapshotChange,
  });

  game.settings?.register(MODULE_ID, SETTING_DEFAULT_NAME_MODE, {
    name: "NEPTUNIUM.Settings.DefaultNameMode.Name",
    hint: "NEPTUNIUM.Settings.DefaultNameMode.Hint",
    scope: "client",
    config: true,
    type: String,
    choices: {
      zh: "NEPTUNIUM.NameMode.zh",
      bilingual: "NEPTUNIUM.NameMode.bilingual",
      en: "NEPTUNIUM.NameMode.en",
    },
    default: "zh",
    onChange: () => {
      cprMedkitBridge?.invalidateCache();
      triggerEcosystemSync("name mode change");
    },
  });

  game.settings?.register(MODULE_ID, SETTING_DEFAULT_DESCRIPTION_LANGUAGE, {
    name: "NEPTUNIUM.Settings.DefaultDescriptionLanguage.Name",
    hint: "NEPTUNIUM.Settings.DefaultDescriptionLanguage.Hint",
    scope: "client",
    config: true,
    type: String,
    choices: {
      zh: "NEPTUNIUM.DescLang.zh",
      en: "NEPTUNIUM.DescLang.en",
      bilingual: "NEPTUNIUM.DescLang.bilingual",
    },
    default: "zh",
    onChange: () => cprMedkitBridge?.invalidateCache(),
  });

  game.settings?.register(MODULE_ID, SETTING_LOCAL_MECHANICS_REUSE, {
    name: "NEPTUNIUM.Settings.LocalMechanicsReuse.Name",
    hint: "NEPTUNIUM.Settings.LocalMechanicsReuse.Hint",
    scope: "world",
    config: true,
    type: String,
    choices: {
      all: "NEPTUNIUM.Settings.LocalMechanicsReuse.All",
      "official-only": "NEPTUNIUM.Settings.LocalMechanicsReuse.OfficialOnly",
      off: "NEPTUNIUM.Settings.LocalMechanicsReuse.Off",
    },
    default: "all",
    onChange: () => {
      cprMedkitBridge?.invalidateCache();
      triggerEcosystemSync("local mechanics reuse change");
    },
  });

  game.settings?.register(MODULE_ID, SETTING_REUSE_LOCAL_VISUALS, {
    name: "NEPTUNIUM.Settings.ReuseLocalVisuals.Name",
    hint: "NEPTUNIUM.Settings.ReuseLocalVisuals.Hint",
    scope: "world",
    config: true,
    type: Boolean,
    default: true,
    onChange: () => {
      cprMedkitBridge?.invalidateCache();
      triggerEcosystemSync("local visual reuse change");
    },
  });

  game.settings?.register(MODULE_ID, SETTING_REUSE_SETTINGS_MIGRATED_V2, {
    name: "NEPTUNIUM.Settings.ReuseSettingsMigratedV2.Name",
    hint: "NEPTUNIUM.Settings.ReuseSettingsMigratedV2.Hint",
    scope: "world",
    config: false,
    type: Boolean,
    default: false,
  });

  game.settings?.register(MODULE_ID, SETTING_ALLOW_PLAYER_BROWSE, {
    name: "NEPTUNIUM.Settings.AllowPlayerBrowse.Name",
    hint: "NEPTUNIUM.Settings.AllowPlayerBrowse.Hint",
    scope: "world",
    config: true,
    type: Boolean,
    default: true,
    onChange: () => {
      if (typeof ui !== "undefined") {
        ui.items?.render?.(false);
        ui.actors?.render?.(false);
      }
      syncSidebarLauncher(null);
      const sidebarLayout = typeof game !== "undefined" ? game.modules?.get("sidebar-layout") : undefined;
      if (sidebarLayout?.active && typeof sidebarLayout.api?.refresh === "function") {
        sidebarLayout.api.refresh();
      }
      triggerEcosystemSync("browse permission change");
    },
  });

  game.settings?.register(MODULE_ID, SETTING_GLOBAL_SEARCH_ENTITIES, {
    name: "NEPTUNIUM.Settings.GlobalSearchEntities.Name",
    hint: "NEPTUNIUM.Settings.GlobalSearchEntities.Hint",
    scope: "world",
    config: true,
    type: String,
    choices: {
      all: "NEPTUNIUM.Settings.GlobalSearchEntities.All",
      spells: "NEPTUNIUM.Settings.GlobalSearchEntities.Spells",
      monsters: "NEPTUNIUM.Settings.GlobalSearchEntities.Monsters",
      none: "NEPTUNIUM.Settings.GlobalSearchEntities.None",
    },
    default: "all",
    onChange: () => triggerEcosystemSync("global search entity scope change"),
  });

  game.settings?.register(MODULE_ID, SETTING_GLOBAL_SEARCH_LIBRARIES, {
    name: "NEPTUNIUM.Settings.GlobalSearchLibraries.Name",
    hint: "NEPTUNIUM.Settings.GlobalSearchLibraries.Hint",
    scope: "world",
    config: true,
    type: String,
    choices: {
      all: "NEPTUNIUM.Settings.GlobalSearchLibraries.All",
      official: "NEPTUNIUM.Settings.GlobalSearchLibraries.Official",
      "official+ours": "NEPTUNIUM.Settings.GlobalSearchLibraries.OfficialAndOurs",
    },
    default: "all",
    onChange: () => triggerEcosystemSync("global search library scope change"),
  });

  game.settings?.register(MODULE_ID, SETTING_CUSTOM_RECIPES_JSON, {
    name: "NEPTUNIUM.Settings.CustomRecipesJson.Name",
    hint: "NEPTUNIUM.Settings.CustomRecipesJson.Hint",
    scope: "world",
    config: true,
    type: String,
    default: "",
    onChange: val => {
      applyWorldCustomRecipesSetting(val, true);
    },
  });

  game.settings?.register(MODULE_ID, SETTING_PREFER_EXTERNAL_AUTOMATION, {
    name: "NEPTUNIUM.Settings.PreferExternalAutomation.Name",
    hint: "NEPTUNIUM.Settings.PreferExternalAutomation.Hint",
    scope: "world",
    config: true,
    type: String,
    choices: {
      off: "NEPTUNIUM.Settings.PreferExternalAutomation.Off",
      "player-and-standalone": "NEPTUNIUM.Settings.PreferExternalAutomation.PlayerAndStandalone",
      all: "NEPTUNIUM.Settings.PreferExternalAutomation.All",
    },
    default: DEFAULT_PREFER_EXTERNAL_MODE,
  });

  game.settings?.register(MODULE_ID, SETTING_MEDKIT_PROVIDER_SCOPE, {
    name: "NEPTUNIUM.Settings.MedkitProviderScope.Name",
    hint: "NEPTUNIUM.Settings.MedkitProviderScope.Hint",
    scope: "world",
    config: true,
    type: String,
    choices: {
      "recipes-only": "NEPTUNIUM.Settings.MedkitProviderScope.RecipesOnly",
      all: "NEPTUNIUM.Settings.MedkitProviderScope.All",
      off: "NEPTUNIUM.Settings.MedkitProviderScope.Off",
    },
    default: "recipes-only",
    onChange: () => cprMedkitBridge?.invalidateCache(),
  });

  game.settings?.register(MODULE_ID, SETTING_MEDKIT_PRIORITY, {
    name: "NEPTUNIUM.Settings.MedkitPriority.Name",
    hint: "NEPTUNIUM.Settings.MedkitPriority.Hint",
    scope: "world",
    config: true,
    type: Number,
    default: DEFAULT_MEDKIT_PRIORITY,
    onChange: () => cprMedkitBridge?.invalidateCache(),
  });

  game.settings?.register(MODULE_ID, SETTING_SPELL_REVIEW_RECORDS_JSON, {
    name: "NEPTUNIUM.Review.SettingName",
    hint: "NEPTUNIUM.Review.SettingHint",
    scope: "world",
    config: false,
    type: String,
    default: "",
  });

  game.settings?.register(MODULE_ID, SETTING_BROWSER_UI_STATE_JSON, {
    name: "NEPTUNIUM.Browser.UiStateSettingName",
    hint: "NEPTUNIUM.Browser.UiStateSettingHint",
    scope: "client",
    config: false,
    type: String,
    default: "",
  });

  try {
    const initialCustomRecipes = game.settings?.get(MODULE_ID, SETTING_CUSTOM_RECIPES_JSON);
    applyWorldCustomRecipesSetting(
      typeof initialCustomRecipes === "string" ? initialCustomRecipes : "",
      false,
    );
  } catch (err) {
    console.warn(`${MODULE_ID} | Failed to load initial customRecipesJson setting`, err);
  }

  game.settings?.registerMenu?.(MODULE_ID, "openBrowser", {
    name: "NEPTUNIUM.Menu.Open.Name",
    label: "NEPTUNIUM.Menu.Open.Label",
    hint: "NEPTUNIUM.Menu.Open.Hint",
    icon: "fa-solid fa-book-sparkles",
    type: NeptuniumMenuLauncher,
    restricted: false,
  });

  const mod = game.modules?.get(MODULE_ID);
  if (mod) {
    mod.api = api;
  }
});

/**
 * Report sidebar launch failures via console and Foundry notifications.
 * @param {unknown} err
 */
function handleSidebarLauncherError(err) {
  console.error(`${MODULE_ID} | Failed to open browser from sidebar`, err);
  const message = err instanceof Error ? err.message : String(err);
  if (typeof ui !== "undefined") {
    ui.notifications?.error?.(message);
  }
}

/**
 * Synchronize the top-level Neptunium launcher button in Foundry's right sidebar.
 * @param {unknown} [htmlOrElement]
 */
function syncSidebarLauncher(htmlOrElement = null) {
  const sidebarRoot = resolveHtmlElement(htmlOrElement)
    ?? (typeof ui !== "undefined" ? resolveHtmlElement(ui.sidebar?.element) : null);
  syncSidebarLauncherButton(sidebarRoot, {
    canBrowse,
    getLabel: () => localizeKey("NEPTUNIUM.Sidebar.Launcher"),
    onOpen: () => openBrowser(),
    onError: handleSidebarLauncherError,
  });
}

Hooks.once("cprReady", () => {
  cprMedkitBridge?.install();
});

/**
 * Parse a stored boolean setting value (boolean literal or JSON-stringified boolean) fail-soft.
 * @param {unknown} raw
 * @returns {boolean | undefined}
 */
function parseStoredBoolean(raw) {
  if (typeof raw === "boolean") return raw;
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (trimmed === "true") return true;
    if (trimmed === "false") return false;
  }
  return undefined;
}

/**
 * Migrate legacy world settings (`reuseOfficialSrd`, `reuseInstalledPackIcons`) once for the active GM
 * to `localMechanicsReuseMode` + `reuseLocalVisuals`, failing soft without interrupting startup.
 * @param {{
 *   settings?: {
 *     get?: (namespace: string, key: string) => unknown,
 *     set?: (namespace: string, key: string, value: unknown) => Promise<unknown>,
 *     storage?: { get?: (scope: string) => unknown },
 *   } | null,
 *   isGM?: boolean,
 * }} [options]
 * @returns {Promise<{ migrated: boolean, localMechanicsReuseMode?: LocalMechanicsReuseMode, reuseLocalVisuals?: boolean }>}
 */
export async function migrateLegacyReuseSettingsIfNeeded(options = {}) {
  const settings = options.settings !== undefined
    ? options.settings
    : (typeof game !== "undefined" ? game.settings : undefined);
  const isGM = options.isGM !== undefined
    ? options.isGM
    : (typeof game !== "undefined" ? Boolean(game.user?.isGM) : false);

  if (!isGM || !settings || typeof settings.set !== "function") {
    return { migrated: false };
  }

  try {
    if (typeof settings.get === "function" && settings.get(MODULE_ID, SETTING_REUSE_SETTINGS_MIGRATED_V2) === true) {
      return { migrated: false };
    }
  } catch {
    // Continue; setting may be uninitialized in mocks.
  }

  try {
    const worldStorage = settings.storage?.get?.("world");
    /** @type {unknown[]} */
    const entries = Array.isArray(worldStorage)
      ? worldStorage
      : (worldStorage && typeof worldStorage === "object"
        ? (Array.isArray((/** @type {{ contents?: unknown }} */ (worldStorage)).contents)
          ? /** @type {unknown[]} */ ((/** @type {{ contents: unknown[] }} */ (worldStorage)).contents)
          : (typeof (/** @type {{ [Symbol.iterator]?: unknown }} */ (worldStorage))[Symbol.iterator] === "function"
            ? [.../** @type {Iterable<unknown>} */ (worldStorage)]
            : []))
        : []);

    /** @type {Map<string, unknown>} */
    const storedByKey = new Map();
    for (const item of entries) {
      if (Array.isArray(item) && typeof item[0] === "string") {
        storedByKey.set(item[0], item[1]);
        continue;
      }
      if (item && typeof item === "object" && typeof (/** @type {{ key?: unknown }} */ (item)).key === "string") {
        const rec = /** @type {{ key: string, value?: unknown }} */ (item);
        storedByKey.set(rec.key, rec.value);
      }
    }

    const legacySrd = parseStoredBoolean(storedByKey.get(`${MODULE_ID}.reuseOfficialSrd`));
    const legacyIcons = parseStoredBoolean(storedByKey.get(`${MODULE_ID}.reuseInstalledPackIcons`));
    const hasNewMechanics = storedByKey.has(`${MODULE_ID}.${SETTING_LOCAL_MECHANICS_REUSE}`);
    const hasNewVisuals = storedByKey.has(`${MODULE_ID}.${SETTING_REUSE_LOCAL_VISUALS}`);

    if ((legacySrd !== undefined || legacyIcons !== undefined) && !hasNewMechanics && !hasNewVisuals) {
      const normalized = normalizeReuseSettings({
        reuseOfficialSrd: legacySrd,
        reuseInstalledPackIcons: legacyIcons,
      });
      await /** @type {(ns: string, key: string, value: unknown) => Promise<unknown>} */ (settings.set)(
        MODULE_ID,
        SETTING_LOCAL_MECHANICS_REUSE,
        normalized.localMechanicsReuseMode,
      );
      await /** @type {(ns: string, key: string, value: unknown) => Promise<unknown>} */ (settings.set)(
        MODULE_ID,
        SETTING_REUSE_LOCAL_VISUALS,
        normalized.reuseLocalVisuals,
      );
      await /** @type {(ns: string, key: string, value: unknown) => Promise<unknown>} */ (settings.set)(
        MODULE_ID,
        SETTING_REUSE_SETTINGS_MIGRATED_V2,
        true,
      );
      return {
        migrated: true,
        localMechanicsReuseMode: normalized.localMechanicsReuseMode,
        reuseLocalVisuals: normalized.reuseLocalVisuals,
      };
    }

    await /** @type {(ns: string, key: string, value: unknown) => Promise<unknown>} */ (settings.set)(
      MODULE_ID,
      SETTING_REUSE_SETTINGS_MIGRATED_V2,
      true,
    );
    return { migrated: false };
  } catch (err) {
    console.warn(`${MODULE_ID} | Legacy reuse settings migration skipped`, err);
    return { migrated: false };
  }
}

Hooks.once("ready", () => {
  isReady = true;
  void migrateLegacyReuseSettingsIfNeeded();
  cprMedkitBridge?.install();
  ecosystemBridge.installDropInterceptors();
  const scope = parseGlobalSearchScope(
    getRuntimeSettings().globalSearchEntities,
    getRuntimeSettings().globalSearchLibraries,
  );
  if (canBrowse() && scope.enabled) {
    void ecosystemBridge.syncEcosystem().catch(err => {
      console.warn(`${MODULE_ID} | Initial ecosystem sync failed`, err);
    });
  }
  registerSidebarLayoutAction({
    canBrowse,
    getLabel: () => localizeKey("NEPTUNIUM.Sidebar.Launcher"),
    onOpen: () => openBrowser(),
    onError: handleSidebarLauncherError,
  });
  syncSidebarLauncher(null);
  console.info(`${MODULE_ID} | ${game.i18n?.localize("NEPTUNIUM.Status.Ready") ?? "Ready"}`);
});

Hooks.on("QuickInsert:IndexCompleted", qi => {
  ecosystemBridge.onQuickInsertIndexCompleted(qi);
});

/**
 * Browser target the open window shows, or the one the stored UI state reopens on.
 * @returns {NeptuniumBrowserTabTarget | null}
 */
function currentBrowserTarget() {
  if (browserInstance?.target) return browserInstance.target;
  const stored = readStoredBrowserUiState();
  return stored ? getBrowserUiStateTarget(stored) : null;
}

/**
 * Guard `flags.neptunium` metadata on full-overwrite `preUpdateItem` / `preUpdateActor` updates.
 * @param {unknown} doc
 * @param {unknown} changes
 * @param {unknown} options
 */
function guardNeptuniumFlags(doc, changes, options) {
  const existing = /** @type {{ flags?: { neptunium?: unknown } } | null | undefined} */ (doc)?.flags?.neptunium;
  if (!existing) return;
  preserveNeptuniumFlagsOnUpdate(
    existing,
    /** @type {Record<string, unknown>} */ (changes),
    /** @type {Record<string, unknown>} */ (options ?? {}),
  );
}

for (const entryPoint of DIRECTORY_ENTRY_POINTS) {
  Hooks.on(/** @type {"renderItemDirectory"} */ (entryPoint.hook), (_app, html) => {
    syncDirectoryOpenButton(resolveHtmlElement(html), entryPoint, {
      canBrowse,
      getLabel: ({ labelKey }) => localizeKey(labelKey),
      onOpen: target => openBrowser({ tab: resolveDirectoryTarget(target, currentBrowserTarget()) }),
      onError: handleSidebarLauncherError,
    });
  });
}

Hooks.on("renderSidebar", (app, html) => {
  syncSidebarLauncher(html ?? app?.element);
});

Hooks.on("sidebarLayoutApplied", () => {
  syncSidebarLauncher(null);
});

Hooks.on("preUpdateItem", (doc, changes, options) => {
  guardNeptuniumFlags(doc, changes, options);
});

Hooks.on("preUpdateActor", (doc, changes, options) => {
  guardNeptuniumFlags(doc, changes, options);
});

Hooks.on("preUpdateRollTable", (doc, changes, options) => {
  guardNeptuniumFlags(doc, changes, options);
});

Hooks.on("preUpdateJournalEntry", (doc, changes, options) => {
  guardNeptuniumFlags(doc, changes, options);
});

/**
 * Invalidate cached compendium correspondence descriptors when a document inside a compendium pack changes.
 * @param {unknown} doc
 */
function invalidatePackCacheForDoc(doc) {
  const packId = doc && typeof doc === "object" && typeof (/** @type {{ pack?: unknown }} */ (doc)).pack === "string"
    ? String((/** @type {{ pack?: unknown }} */ (doc)).pack).trim()
    : "";
  if (packId) {
    importer.invalidateCache?.({ packId });
  }
}

Hooks.on("createItem", (doc, options, userId) => {
  invalidatePackCacheForDoc(doc);
  void cprMedkitBridge?.handleCreateItemHook(
    doc,
    /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (options ?? {})),
    userId,
  );
});

for (const packHook of [
  "updateItem",
  "deleteItem",
  "createActor",
  "updateActor",
  "deleteActor",
  "createRollTable",
  "updateRollTable",
  "deleteRollTable",
]) {
  Hooks.on(/** @type {"updateItem"} */ (packHook), doc => {
    invalidatePackCacheForDoc(doc);
  });
}

for (const babeleEvent of ["babele.ready", "babele.dataLoaded", "babele.reinitialized"]) {
  Hooks.on(/** @type {"babele.ready"} */ (babeleEvent), () => {
    importer.invalidateCache?.({ packs: true });
    cprMedkitBridge?.invalidateCache();
  });
}
