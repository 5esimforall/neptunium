// @ts-check

import { BROWSABLE_GENERIC_ENTITY_SET } from "../domain/entity-index.mjs";
import { formatConversionNotice } from "../domain/conversion-notice.mjs";
import { normalizePreferExternalMode } from "../domain/cpr-medkit.mjs";
import {
  createSourceCatalogLookup,
  formatSourceFilterOptionLabel,
  resolveSourceDisplay,
} from "../domain/source-catalog.mjs";
import { createGenericEntityTabController } from "./generic-entity-tab.mjs";
import { createMonsterTabController } from "./monster-tab.mjs";
import { createSnapshotsTabController } from "./snapshots-tab.mjs";
import {
  createDefaultBrowserUiState,
  normalizeBrowserUiState,
  readStoredBrowserUiState,
  serializeBrowserUiState,
  writeStoredBrowserUiState,
} from "./browser-ui-state.mjs";
import { createDnd5eLabelResolver } from "./dnd5e-labels.mjs";
import { parseSpellReviewRecords, serializeSpellReviewRecords } from "./spell-review.mjs";
import { createSpellsTabController } from "./spells-tab.mjs";

/** @typedef {import('./browser-ui-state.mjs').BrowserUiState} BrowserUiState */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').BrowserFeedback} BrowserFeedback */

/** @typedef {import('../../../types/fiveetools.d.ts').EntityType} EntityType */
/** @typedef {import('../../../types/fiveetools.d.ts').GenericEntityType} GenericEntityType */
/** @typedef {import('../../../types/fiveetools.d.ts').LibraryKind} LibraryKind */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').RegistryFetchResult} RegistryFetchResult */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SnapshotClient} SnapshotClient */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SnapshotManager} SnapshotManager */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellDescriptionLanguage} SpellDescriptionLanguage */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellDisplayNameMode} SpellDisplayNameMode */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellImporter} SpellImporter */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').WorldRefreshService} WorldRefreshService */
/** @typedef {import('../../../types/snapshot.d.ts').MonsterIndexEntry} MonsterIndexEntry */
/** @typedef {import('../../../types/snapshot.d.ts').SourceCatalogEntry} SourceCatalogEntry */
/** @typedef {import('../../../types/snapshot.d.ts').SpellIndexEntry} SpellIndexEntry */

/** @typedef {"spells" | "monsters" | "compendium" | "snapshots"} BrowserTopTab */
/** @typedef {BrowserTopTab | EntityType} BrowserTabTarget */
/** @typedef {{ message: string }} BrowserFailure */

/**
 * Normalize an incoming tab target (`"spells"`, `"monsters"`, `"compendium"`, `"snapshots"`,
 * or any specific M5/M6 `EntityType` like `"item"`, `"class"`, `"table"`) into `{ topTab, entityType }`.
 * @param {unknown} rawTab
 * @returns {{ topTab: BrowserTopTab, entityType: GenericEntityType | null }}
 */
function normalizeBrowserTabTarget(rawTab) {
  if (rawTab === "monsters" || rawTab === "monster") return { topTab: "monsters", entityType: null };
  if (rawTab === "snapshots") return { topTab: "snapshots", entityType: null };
  if (rawTab === "compendium") return { topTab: "compendium", entityType: null };
  if (typeof rawTab === "string" && BROWSABLE_GENERIC_ENTITY_SET.has(rawTab)) {
    return { topTab: "compendium", entityType: /** @type {GenericEntityType} */ (rawTab) };
  }
  return { topTab: "spells", entityType: null };
}

/**
 * Create a minimal DOM element safely with textContent & className.
 * @param {string} tag
 * @param {string | null} [text]
 * @param {string | null} [cls]
 * @returns {HTMLElement}
 */
function el(tag, text = null, cls = null) {
  const node = document.createElement(tag);
  if (text !== null && text !== undefined) node.textContent = text;
  if (cls) node.className = cls;
  return node;
}

/** @typedef {import('./spell-review.mjs').SpellReviewRecord} SpellReviewRecord */
/** @typedef {import('./spell-review.mjs').SpellReviewRecordMap} SpellReviewRecordMap */
/** @typedef {import('./spell-review.mjs').SpellReviewVerdict} SpellReviewVerdict */

/**
 * Read persisted spell review records safely even when minimal test stubs omit `game.settings`.
 * @returns {SpellReviewRecordMap}
 */
function readStoredSpellReviewRecords() {
  try {
    const raw = typeof game !== "undefined"
      ? game.settings?.get("neptunium", "spellReviewRecordsJson")
      : undefined;
    return parseSpellReviewRecords(raw);
  } catch {
    return {};
  }
}

/**
 * Resolve Foundry ApplicationV2 base class without crashing outside browser globals.
 * @returns {typeof foundry.applications.api.ApplicationV2}
 */
function getApplicationV2Base() {
  return /** @type {typeof foundry.applications.api.ApplicationV2} */ (
    typeof foundry !== "undefined" && foundry?.applications?.api?.ApplicationV2
      ? foundry.applications.api.ApplicationV2
      : class {}
  );
}

/**
 * Build the restrained Foundry V13 ApplicationV2 class for browsing local snapshots, spells, and monsters.
 * @param {{
 *   snapshotClient: SnapshotClient,
 *   importer: SpellImporter,
 *   snapshotManager?: SnapshotManager | null,
 *   worldRefreshService?: WorldRefreshService | null,
 *   cprMedkitBridge?: { probeExternalAutomations?: (docData: unknown) => Promise<import('../../../types/foundry-dnd5e.d.ts').ExternalAutomationProbeSummary | null> } | null,
 *   findExistingWorldDocument?: ((prop: EntityType, key: string, snapshotId?: string | null) => { uuid: string, document?: unknown } | null) | null,
 *   getSettings: () => {
 *     activeSnapshotId: string | null,
 *     snapshotStorePath: string,
 *     defaultNameMode: SpellDisplayNameMode,
 *     defaultDescriptionLanguage: SpellDescriptionLanguage,
 *     reuseOfficialSrd: boolean,
 *     allowPlayerBrowse: boolean,
 *     preferExternalAutomationOnImport?: import('../../../types/foundry-dnd5e.d.ts').PreferExternalAutomationMode,
 *   },
 *   activateSnapshot: (snapshotId: string) => Promise<void>,
 *   getUser?: () => { isGM?: boolean } | null | undefined,
 *   getLang?: () => string,
 *   localize?: (key: string) => string,
 *   format?: (key: string, data?: Record<string, unknown>) => string,
 *   getDnd5eConfig?: () => unknown,
 *   notify?: (level: "info" | "warn", msg: string) => void,
 * }} deps
 */
export function createNeptuniumBrowserClass(deps) {
  const {
    snapshotClient,
    importer,
    snapshotManager = null,
    worldRefreshService = null,
    cprMedkitBridge = null,
    findExistingWorldDocument = null,
    getSettings,
    activateSnapshot,
    getUser = () => (typeof game !== "undefined" ? game.user : undefined),
    getLang = () => (typeof game !== "undefined" ? game.i18n?.lang : undefined) ?? "en",
    localize = key => (typeof game !== "undefined" ? game.i18n?.localize?.(key) : undefined) ?? key,
    format = (key, data = {}) => {
      const i18n = typeof game !== "undefined" ? game.i18n : undefined;
      if (typeof i18n?.format === "function") {
        const formatted = Object.fromEntries(
          Object.entries(data).map(([k, v]) => [k, String(v)]),
        );
        return i18n.format(key, formatted);
      }
      return localize(key);
    },
    getDnd5eConfig = undefined,
    notify = (level, msg) => (typeof ui !== "undefined" ? ui.notifications?.[level]?.(msg) : undefined),
  } = deps;

  const t = (/** @type {string} */ suffix) => localize(`NEPTUNIUM.${suffix}`);
  const tf = (/** @type {string} */ suffix, /** @type {Record<string, unknown>} */ data) => format(`NEPTUNIUM.${suffix}`, data);
  const labels = createDnd5eLabelResolver(getDnd5eConfig ? { getConfig: getDnd5eConfig, localize } : { localize });
  const formatNotice = (/** @type {{ code: string, params?: Readonly<Record<string, string | number>> }} */ notice) =>
    formatConversionNotice(notice, localize);

  const BaseApp = getApplicationV2Base();

  return class NeptuniumBrowserApp extends BaseApp {
    static DEFAULT_OPTIONS = {
      id: "neptunium-browser",
      classes: ["neptunium-app"],
      window: {
        title: "NEPTUNIUM.Browser.Title",
        resizable: true,
        minimizable: true,
      },
      position: {
        width: 960,
        height: 680,
      },
    };

    /**
     * @param {import('fvtt-types/utils').DeepPartial<foundry.applications.api.ApplicationV2.Configuration> & { initialTab?: BrowserTabTarget, initialKey?: string | null }} [options]
     */
    constructor(options = {}) {
      super(options);
      const stored = readStoredBrowserUiState();
      /** @type {BrowserUiState} */
      this._uiState = stored ?? createDefaultBrowserUiState();
      /** @type {string} */
      this._lastPersistedUiStateJson = stored ? serializeBrowserUiState(this._uiState) : "";
      const hasExplicitInitialTab = options.initialTab !== undefined && options.initialTab !== null;
      const normalized = hasExplicitInitialTab
        ? normalizeBrowserTabTarget(options.initialTab)
        : { topTab: this._uiState.activeTab, entityType: this._uiState.compendium.entityType };
      /** @type {BrowserTopTab} */
      this._activeTab = normalized.topTab;
      /** @type {GenericEntityType | null} */
      this._initialEntityType = hasExplicitInitialTab
        ? normalized.entityType
        : (this._uiState.activeTab === "compendium" ? this._uiState.compendium.entityType : null);
      /** @type {{ tab: "spells" | "monsters" | "compendium", entityType: GenericEntityType | null, key: string } | null} */
      this._pendingFocus = typeof options.initialKey === "string" && options.initialKey.trim()
        && (this._activeTab === "spells" || this._activeTab === "monsters" || this._activeTab === "compendium")
        ? { tab: this._activeTab, entityType: normalized.entityType, key: options.initialKey.trim() }
        : null;
      /** @type {number | null} */
      this._changeHookId = null;
      /** @type {(() => void) | null} */
      this._captureUiStateFn = null;
      /** @type {(() => void) | null} */
      this._afterMountFn = null;
      /** @type {(tab: BrowserTabTarget) => void} */
      this._setTabFn = tab => {
        const next = normalizeBrowserTabTarget(tab);
        this._activeTab = next.topTab;
        if (next.entityType) this._initialEntityType = next.entityType;
      };
      /** @type {(tab: BrowserTabTarget, key: string) => Promise<void>} */
      this._focusEntryFn = async (tab, key) => {
        const next = normalizeBrowserTabTarget(tab);
        this._activeTab = next.topTab;
        if (next.entityType) this._initialEntityType = next.entityType;
        if (next.topTab === "spells" || next.topTab === "monsters" || next.topTab === "compendium") {
          this._pendingFocus = { tab: next.topTab, entityType: next.entityType, key };
        }
      };
    }

    /**
     * Currently selected browser tab.
     * @returns {BrowserTopTab}
     */
    get tab() {
      return this._activeTab;
    }

    /**
     * Switch active tab cleanly without rebuilding the whole Application instance.
     * @param {BrowserTabTarget} tab
     */
    setTab(tab) {
      this._setTabFn(tab);
    }

    /**
     * Switch to the requested tab (or M5/M6 entity type) and focus/preview a canonical key.
     * @param {{ tab: BrowserTabTarget, key: string }} options
     * @returns {Promise<void>}
     */
    async focusEntry({ tab, key }) {
      const normalizedKey = typeof key === "string" ? key.trim() : "";
      if (!normalizedKey) return;
      const next = normalizeBrowserTabTarget(tab);
      this._activeTab = next.topTab;
      if (next.entityType) this._initialEntityType = next.entityType;
      if (next.topTab === "spells" || next.topTab === "monsters" || next.topTab === "compendium") {
        this._pendingFocus = { tab: next.topTab, entityType: next.entityType, key: normalizedKey };
      }
      await this._focusEntryFn(tab, normalizedKey);
    }

    /**
     * @returns {Promise<HTMLElement>}
     */
    async _renderHTML() {
      const root = el("div", null, "np-root");

      /** @type {BrowserTopTab} */
      let activeTab = this._activeTab;
      /** @type {RegistryFetchResult | null} */
      let registryState = null;
      /** @type {string | null} */
      let resolvedSnapshotId = null;
      /** @type {Map<string, SourceCatalogEntry>} */
      let sourceCatalog = createSourceCatalogLookup([]);
      let loadSeq = 0;
      let busy = false;
      /** @type {BrowserFailure | null} */
      let shownFailure = null;
      /**
       * Failure posted by the latest snapshot index load. The next committed load retracts it,
       * and the spells tab reads it to tell a failed load apart from an empty snapshot.
       * @type {BrowserFailure | null}
       */
      let snapshotLoadFailure = null;

      const initSettings = getSettings();
      let hydrating = true;
      let hasCustomNameMode = this._uiState.nameMode !== null;
      let hasCustomDescLang = this._uiState.descLang !== null;
      /** @type {SpellDisplayNameMode} */
      let nameMode = this._uiState.nameMode ?? initSettings.defaultNameMode;
      /** @type {SpellDescriptionLanguage} */
      let descLang = this._uiState.descLang ?? initSettings.defaultDescriptionLanguage;
      let reviewMode = Boolean(getUser()?.isGM && this._uiState.reviewMode);
      /** @type {SpellReviewRecordMap} */
      let spellReviewRecords = readStoredSpellReviewRecords();
      /** @type {string | null} */
      let selectedImportTargetId = this._uiState.targetId;

      const header = el("header", null, "np-header");
      const tabsNav = el("nav", null, "np-tabs");
      const spellsTabBtn = /** @type {HTMLButtonElement} */ (el("button", t("Tabs.Spells"), "np-tab-btn"));
      spellsTabBtn.type = "button";
      const monstersTabBtn = /** @type {HTMLButtonElement} */ (el("button", t("Tabs.Monsters"), "np-tab-btn"));
      monstersTabBtn.type = "button";
      const compendiumTabBtn = /** @type {HTMLButtonElement} */ (el("button", t("Tabs.Compendium"), "np-tab-btn"));
      compendiumTabBtn.type = "button";
      const snapshotsTabBtn = /** @type {HTMLButtonElement} */ (el("button", t("Tabs.Snapshots"), "np-tab-btn"));
      snapshotsTabBtn.type = "button";
      tabsNav.append(spellsTabBtn, monstersTabBtn, compendiumTabBtn, snapshotsTabBtn);
      /** @type {Record<BrowserTopTab, HTMLButtonElement>} */
      const tabButtons = {
        spells: spellsTabBtn,
        monsters: monstersTabBtn,
        compendium: compendiumTabBtn,
        snapshots: snapshotsTabBtn,
      };

      const headerRight = el("div", null, "np-header-right");
      const reviewToggleBtn = /** @type {HTMLButtonElement} */ (el("button", t("Review.Toggle"), "np-btn np-btn-secondary np-review-toggle-btn"));
      reviewToggleBtn.type = "button";
      reviewToggleBtn.setAttribute("aria-pressed", String(reviewMode));
      reviewToggleBtn.hidden = !Boolean(getUser()?.isGM);

      const copyReviewBtn = /** @type {HTMLButtonElement} */ (el("button", t("Review.CopyReport"), "np-btn np-btn-secondary np-review-copy-btn"));
      copyReviewBtn.type = "button";
      copyReviewBtn.hidden = !(Boolean(getUser()?.isGM) && reviewMode);

      const activeBadge = el("span", t("Snapshot.None"), "np-snapshot-pill");
      const refreshBtn = /** @type {HTMLButtonElement} */ (el("button", t("Actions.Refresh"), "np-btn np-btn-secondary"));
      refreshBtn.type = "button";
      headerRight.append(reviewToggleBtn, copyReviewBtn, activeBadge, refreshBtn);
      header.append(tabsNav, headerRight);

      const errorBanner = el("div", null, "np-error-banner");
      errorBanner.setAttribute("role", "alert");
      errorBanner.hidden = true;
      const errorText = el("p", null, "np-error-banner-text");
      const dismissErrorBtn = /** @type {HTMLButtonElement} */ (el("button", null, "np-error-banner-dismiss"));
      dismissErrorBtn.type = "button";
      dismissErrorBtn.setAttribute("aria-label", t("Actions.DismissError"));
      dismissErrorBtn.dataset.tooltip = t("Actions.DismissError");
      const dismissIcon = el("i", null, "fa-solid fa-xmark");
      dismissIcon.setAttribute("aria-hidden", "true");
      dismissErrorBtn.append(dismissIcon);
      errorBanner.append(errorText, dismissErrorBtn);

      const syncErrorBanner = () => {
        errorText.textContent = shownFailure?.message ?? "";
        errorBanner.hidden = shownFailure === null;
      };

      /**
       * Show `message` in the failure banner, replacing the previous failure.
       * @param {string} message
       * @returns {BrowserFailure}
       */
      const showFailure = message => {
        shownFailure = { message };
        syncErrorBanner();
        return shownFailure;
      };

      /** @type {BrowserFeedback} */
      const feedback = {
        clear() {
          if (!shownFailure) return;
          shownFailure = null;
          syncErrorBanner();
        },
        success: message => notify("info", message),
        warning: message => notify("warn", message),
        failure: message => {
          showFailure(message);
        },
      };

      const editionLabel = (/** @type {string} */ edition) => t(`Edition.${edition}`);
      const libraryLabel = (/** @type {string} */ lib) => t(`Library.${lib}`);
      const pairingLabel = (/** @type {string} */ status) => t(`Pairing.${status}`);

      const resolveSource = (
        /** @type {string} */ rawSource,
        /** @type {string | number | null} */ page = null,
      ) => resolveSourceDisplay(rawSource, sourceCatalog, {
        lang: getLang(),
        page,
        formatPage: p => tf("Source.Page", { page: p }),
      });

      const createSourceBadge = (
        /** @type {string} */ rawSource,
        /** @type {{ library?: LibraryKind | string, page?: string | number | null, variant?: "row" | "pill" }} */ options = {},
      ) => {
        const info = resolveSource(rawSource, options.page ?? null);
        const baseClass = options.variant === "pill" ? "np-pill np-pill-source" : "np-source-badge";
        const libClass = options.library ? ` np-source-${options.library}` : "";
        const badge = el("span", info.abbreviation, `${baseClass}${libClass}`);
        badge.dataset.sourceCode = info.source;
        badge.dataset.tooltipText = info.tooltip;
        badge.setAttribute("aria-label", info.tooltip);
        return badge;
      };

      const buildSourceSelectItems = (/** @type {readonly string[]} */ sources) => sources
        .map(src => {
          const info = resolveSource(src);
          return {
            value: src,
            label: formatSourceFilterOptionLabel(info),
            title: info.tooltip,
            sortKey: info.abbreviation,
          };
        })
        .sort((a, b) => (
          a.sortKey.localeCompare(b.sortKey, "en", { sensitivity: "base" })
          || a.value.localeCompare(b.value, "en")
        ));

      /**
       * Populate a `<select>` element with localized options while preserving selected value if still valid.
       * @param {HTMLSelectElement} selectEl
       * @param {string} allLabel
       * @param {Array<{ value: string, label: string, title?: string }>} items
       * @param {string} currentValue
       */
      const fillSelect = (selectEl, allLabel, items, currentValue) => {
        selectEl.replaceChildren();
        const allOpt = /** @type {HTMLOptionElement} */ (el("option", allLabel));
        allOpt.value = "";
        selectEl.append(allOpt);
        for (const item of items) {
          const opt = /** @type {HTMLOptionElement} */ (el("option", item.label));
          opt.value = item.value;
          if (item.title) opt.title = item.title;
          selectEl.append(opt);
        }
        selectEl.value = items.some(i => i.value === currentValue) ? currentValue : "";
      };

      const sharedEntityCtx = {
        el,
        fillSelect,
        t,
        tf,
        labels,
        formatNotice,
        editionLabel,
        libraryLabel,
        pairingLabel,
        getSourceCatalog: () => sourceCatalog,
        resolveSource,
        createSourceBadge,
        buildSourceSelectItems,
        importer,
        findExistingWorldDocument,
        probeExternalAutomations: (/** @type {unknown} */ docData) =>
          cprMedkitBridge?.probeExternalAutomations
            ? cprMedkitBridge.probeExternalAutomations(docData)
            : Promise.resolve(null),
        getPreferExternalAutomation: () =>
          normalizePreferExternalMode(getSettings().preferExternalAutomationOnImport) !== "off",
        feedback,
        getSnapshotId: () => resolvedSnapshotId,
        getNameMode: () => nameMode,
        setNameMode: (/** @type {SpellDisplayNameMode} */ mode) => {
          nameMode = mode;
        },
        getDescLang: () => descLang,
        setDescLang: (/** @type {SpellDescriptionLanguage} */ lang) => {
          descLang = lang;
        },
        getTargetId: () => selectedImportTargetId,
        setTargetId: (/** @type {string} */ targetId) => {
          selectedImportTargetId = targetId || null;
        },
        getBusy: () => busy,
        setBusy: (/** @type {boolean} */ value) => {
          busy = value;
        },
        onMutationComplete: () => {
          renderAll();
        },
      };

      /** @param {{ persist?: boolean }} [options] */
      const captureUiState = (options = {}) => {
        const persist = options.persist !== false;
        const nextState = normalizeBrowserUiState({
          version: 1,
          activeTab,
          reviewMode: Boolean(getUser()?.isGM && reviewMode),
          nameMode: hasCustomNameMode ? nameMode : null,
          descLang: hasCustomDescLang ? descLang : null,
          targetId: selectedImportTargetId,
          spells: spellsTab.getState(),
          monsters: monsterTab.getState(),
          compendium: compendiumTab.getState(),
        });
        this._uiState = nextState;
        if (persist && !hydrating) {
          const nextJson = serializeBrowserUiState(nextState);
          if (nextJson !== this._lastPersistedUiStateJson) {
            const written = writeStoredBrowserUiState(nextState);
            if (written !== null) {
              this._lastPersistedUiStateJson = written;
            }
          }
        }
      };

      sharedEntityCtx.setNameMode = (/** @type {SpellDisplayNameMode} */ mode) => {
        hasCustomNameMode = true;
        nameMode = mode;
        captureUiState();
      };
      sharedEntityCtx.setDescLang = (/** @type {SpellDescriptionLanguage} */ lang) => {
        hasCustomDescLang = true;
        descLang = lang;
        captureUiState();
      };
      sharedEntityCtx.setTargetId = (/** @type {string} */ targetId) => {
        selectedImportTargetId = targetId || null;
        captureUiState();
      };

      /**
       * Persist a spell review verdict/note change in hidden world settings without re-fetching shards.
       * @param {string} key
       * @param {{ verdict?: SpellReviewVerdict | null, note?: string }} patch
       * @param {{ rowsOnly?: boolean }} [options]
       */
      const persistSpellReviewRecord = (key, patch, options = {}) => {
        if (!key) return;
        const prev = spellReviewRecords[key] ?? {};
        const nextVerdict = patch.verdict === null
          ? undefined
          : (patch.verdict !== undefined ? patch.verdict : prev.verdict);
        const nextNote = patch.note !== undefined ? patch.note.trim() : (prev.note ?? "");
        /** @type {SpellReviewRecordMap} */
        const nextRecords = { ...spellReviewRecords };
        if (!nextVerdict && !nextNote) {
          delete nextRecords[key];
        } else {
          /** @type {SpellReviewRecord} */
          const nextEntry = { updatedAt: new Date().toISOString() };
          if (nextVerdict) nextEntry.verdict = nextVerdict;
          if (nextNote) nextEntry.note = nextNote;
          nextRecords[key] = nextEntry;
        }
        spellReviewRecords = nextRecords;
        try {
          if (typeof game !== "undefined" && typeof game.settings?.set === "function") {
            const serialized = serializeSpellReviewRecords(spellReviewRecords);
            void Promise.resolve(game.settings.set("neptunium", "spellReviewRecordsJson", serialized)).catch(err => {
              console.warn("neptunium | Failed to persist spell review records", err);
            });
          }
        } catch (err) {
          console.warn("neptunium | Failed to persist spell review records", err);
        }
        spellsTab.refreshReviewState(options);
      };

      const spellsTab = createSpellsTabController({
        ...sharedEntityCtx,
        getUser,
        getLang,
        getReviewMode: () => reviewMode,
        getReviewRecords: () => spellReviewRecords,
        updateReviewRecord: persistSpellReviewRecord,
        openSnapshotsTab: () => this._setTabFn("snapshots"),
        getSnapshotLoadError: () => snapshotLoadFailure?.message ?? null,
        initialState: this._uiState.spells,
        onStateChange: () => captureUiState(),
      });

      const monsterTab = createMonsterTabController({
        ...sharedEntityCtx,
        getLang,
        getStorePath: () => getSettings().snapshotStorePath,
        initialState: this._uiState.monsters,
        onStateChange: () => captureUiState(),
      });

      const compendiumTab = createGenericEntityTabController({
        ...sharedEntityCtx,
        getLang,
        snapshotClient,
        getStorePath: () => getSettings().snapshotStorePath,
        initialState: this._uiState.compendium,
        onStateChange: () => captureUiState(),
      });

      const snapshotsTab = createSnapshotsTabController({
        el,
        fillSelect,
        t,
        tf,
        feedback,
        getUser,
        getSettings,
        activateSnapshot,
        snapshotManager,
        worldRefreshService,
        getBusy: () => busy,
        setBusy: value => {
          busy = value;
        },
        reloadAll: () => loadAll(),
        onMutationComplete: () => {
          renderAll();
        },
      });

      root.append(
        header,
        errorBanner,
        spellsTab.element,
        monsterTab.element,
        compendiumTab.element,
        snapshotsTab.element,
      );

      const renderAll = () => {
        const isGm = Boolean(getUser()?.isGM);
        if (!isGm && reviewMode) {
          reviewMode = false;
          spellsTab.setReviewMode(false, { skipRender: true });
        }
        reviewToggleBtn.hidden = !isGm;
        reviewToggleBtn.setAttribute("aria-pressed", String(reviewMode));
        copyReviewBtn.hidden = !(isGm && reviewMode);

        spellsTabBtn.setAttribute("aria-selected", String(activeTab === "spells"));
        monstersTabBtn.setAttribute("aria-selected", String(activeTab === "monsters"));
        compendiumTabBtn.setAttribute("aria-selected", String(activeTab === "compendium"));
        snapshotsTabBtn.setAttribute("aria-selected", String(activeTab === "snapshots"));

        const tabVisibility = [
          { ctrl: spellsTab, nextVisible: activeTab === "spells" },
          { ctrl: monsterTab, nextVisible: activeTab === "monsters" },
          { ctrl: compendiumTab, nextVisible: activeTab === "compendium" },
          { ctrl: snapshotsTab, nextVisible: activeTab === "snapshots" },
        ];
        /** @type {Array<{ restoreScroll?: () => void }>} */
        const revealedTabs = [];
        for (const { ctrl, nextVisible } of tabVisibility) {
          const wasHidden = Boolean(ctrl.element.hidden);
          if (!wasHidden && !nextVisible) {
            ctrl.captureScroll?.();
          } else if (wasHidden && nextVisible) {
            revealedTabs.push(ctrl);
          }
          ctrl.element.hidden = !nextVisible;
        }

        activeBadge.textContent = resolvedSnapshotId
          ? tf("Snapshot.ActiveLabel", { id: resolvedSnapshotId })
          : t("Snapshot.None");

        spellsTab.render();
        monsterTab.render();
        if (activeTab === "compendium") {
          compendiumTab.render();
        }
        snapshotsTab.setState({ registryState, resolvedSnapshotId });
        snapshotsTab.render();

        for (const ctrl of revealedTabs) {
          ctrl.restoreScroll?.();
        }
      };

      /**
       * Make `next` the visible top tab. Leaving a tab clears the failure banner.
       * @param {BrowserTopTab} next
       */
      const showTopTab = next => {
        if (next !== activeTab) feedback.clear();
        activeTab = next;
        this._activeTab = next;
        renderAll();
      };

      const loadAll = async () => {
        const currentLoadSeq = ++loadSeq;
        const settings = getSettings();
        const nextRegistry = await snapshotClient.fetchRegistry(settings.snapshotStorePath);
        const ctx = await importer.resolveActiveContext();
        if (currentLoadSeq !== loadSeq) return;

        if (snapshotLoadFailure && shownFailure === snapshotLoadFailure) feedback.clear();
        snapshotLoadFailure = null;

        registryState = nextRegistry;
        resolvedSnapshotId = ctx.snapshotId;
        sourceCatalog = createSourceCatalogLookup([]);
        /** @type {SpellIndexEntry[]} */
        let spellEntries = [];
        /** @type {MonsterIndexEntry[]} */
        let monsterEntries = [];

        if (resolvedSnapshotId) {
          try {
            const manifest = await snapshotClient.fetchManifest(ctx.storePath, resolvedSnapshotId);
            const targetId = manifest.id ?? resolvedSnapshotId;
            const [entries, mEntries, sourceEntries] = await Promise.all([
              snapshotClient.fetchSpellIndex(ctx.storePath, targetId),
              snapshotClient.fetchMonsterIndex(ctx.storePath, targetId),
              typeof snapshotClient.fetchSourceCatalog === "function"
                ? snapshotClient.fetchSourceCatalog(ctx.storePath, targetId)
                : Promise.resolve([]),
            ]);
            if (currentLoadSeq !== loadSeq) return;
            spellEntries = entries;
            monsterEntries = mEntries;
            sourceCatalog = createSourceCatalogLookup(sourceEntries);
          } catch (error) {
            if (currentLoadSeq !== loadSeq) return;
            snapshotLoadFailure = showFailure(error instanceof Error ? error.message : String(error));
          }
        }

        const pendingFocus = this._pendingFocus;
        this._pendingFocus = null;

        spellsTab.setEntries(spellEntries);
        monsterTab.setEntries(monsterEntries);
        compendiumTab.invalidateSnapshot();

        this._focusEntryFn = async (tab, key) => {
          const next = normalizeBrowserTabTarget(tab);
          this._pendingFocus = null;
          showTopTab(next.topTab);
          if (next.topTab === "spells") {
            await spellsTab.focusKey(key);
          } else if (next.topTab === "monsters") {
            await monsterTab.focusKey(key);
          } else if (next.topTab === "compendium") {
            await compendiumTab.focusEntity(next.entityType, key);
          }
          captureUiState();
        };

        renderAll();

        const requestedEntityType = this._initialEntityType;
        this._initialEntityType = null;

        if (pendingFocus?.tab === "spells" && spellEntries.some(e => e.key === pendingFocus.key)) {
          activeTab = "spells";
          this._activeTab = "spells";
          renderAll();
          await spellsTab.focusKey(pendingFocus.key);
        } else if (pendingFocus?.tab === "monsters" && monsterEntries.some(e => e.key === pendingFocus.key)) {
          activeTab = "monsters";
          this._activeTab = "monsters";
          renderAll();
          await monsterTab.focusKey(pendingFocus.key);
        } else if (pendingFocus?.tab === "compendium") {
          activeTab = "compendium";
          this._activeTab = "compendium";
          renderAll();
          await compendiumTab.focusEntity(pendingFocus.entityType, pendingFocus.key);
        } else if (activeTab === "spells") {
          await spellsTab.onActivate();
        } else if (activeTab === "monsters") {
          await monsterTab.onActivate();
        } else if (activeTab === "compendium") {
          if (requestedEntityType) {
            await compendiumTab.setEntityType(requestedEntityType, { activate: true });
          } else {
            await compendiumTab.onActivate();
          }
        }
      };

      this._setTabFn = tab => {
        const next = normalizeBrowserTabTarget(tab);
        showTopTab(next.topTab);
        if (next.topTab === "spells") {
          void spellsTab.onActivate();
        } else if (next.topTab === "monsters") {
          void monsterTab.onActivate();
        } else if (next.topTab === "compendium") {
          if (next.entityType) {
            void compendiumTab.setEntityType(next.entityType, { activate: true });
          } else {
            void compendiumTab.onActivate();
          }
        }
        captureUiState();
      };

      spellsTabBtn.onclick = () => this._setTabFn("spells");
      monstersTabBtn.onclick = () => this._setTabFn("monsters");
      compendiumTabBtn.onclick = () => this._setTabFn("compendium");
      snapshotsTabBtn.onclick = () => this._setTabFn("snapshots");
      reviewToggleBtn.onclick = () => {
        if (!getUser()?.isGM) return;
        reviewMode = !reviewMode;
        if (reviewMode && activeTab !== "spells") {
          spellsTab.setReviewMode(true);
          showTopTab("spells");
          void spellsTab.onActivate();
          captureUiState();
          return;
        }
        spellsTab.setReviewMode(reviewMode);
        renderAll();
        captureUiState();
      };
      copyReviewBtn.onclick = () => {
        void spellsTab.copyReviewReport();
      };
      refreshBtn.onclick = () => {
        feedback.clear();
        snapshotClient.clearCache();
        void loadAll();
      };
      dismissErrorBtn.onclick = () => {
        feedback.clear();
        tabButtons[activeTab].focus?.();
      };

      this._captureUiStateFn = () => captureUiState({ persist: true });
      this._afterMountFn = () => {
        if (activeTab === "spells") spellsTab.restoreScroll();
        else if (activeTab === "monsters") monsterTab.restoreScroll();
        else if (activeTab === "compendium") compendiumTab.restoreScroll();
      };

      if (this._changeHookId !== null) {
        Hooks.off("neptuniumSnapshotChanged", this._changeHookId);
      }
      this._changeHookId = Hooks.on("neptuniumSnapshotChanged", () => {
        void loadAll();
      });

      await loadAll();
      hydrating = false;
      captureUiState({ persist: false });
      return root;
    }

    /**
     * @param {HTMLElement} result
     * @param {HTMLElement} host
     */
    _replaceHTML(result, host) {
      host.replaceChildren(result);
      this._afterMountFn?.();
    }

    /**
     * @param {import('fvtt-types/utils').DeepPartial<foundry.applications.api.ApplicationV2.RenderOptions>} [options]
     * @returns {Promise<void>}
     */
    async _onClose(options = {}) {
      this._captureUiStateFn?.();
      this._captureUiStateFn = null;
      this._afterMountFn = null;
      this._setTabFn = tab => {
        const next = normalizeBrowserTabTarget(tab);
        this._activeTab = next.topTab;
        if (next.entityType) this._initialEntityType = next.entityType;
      };
      this._focusEntryFn = async (tab, key) => {
        const next = normalizeBrowserTabTarget(tab);
        this._activeTab = next.topTab;
        if (next.entityType) this._initialEntityType = next.entityType;
        if (next.topTab === "spells" || next.topTab === "monsters" || next.topTab === "compendium") {
          this._pendingFocus = { tab: next.topTab, entityType: next.entityType, key };
        }
      };
      if (this._changeHookId !== null) {
        Hooks.off("neptuniumSnapshotChanged", this._changeHookId);
        this._changeHookId = null;
      }
      await super._onClose?.(options);
    }
  };
}
