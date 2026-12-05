// @ts-check

import { BROWSABLE_GENERIC_ENTITY_SET } from "../domain/entity-index.mjs";
import { formatSourceWarning } from "../domain/builder/source-warning.mjs";
import { formatConversionNotice } from "../domain/conversion-notice.mjs";
import { rulesEditionForDnd5eRulesVersion } from "../domain/dnd5e/dnd5e-rules.mjs";
import {
  createSourceCatalogLookup,
  formatSourceFilterOptionLabel,
  resolveSourceDisplay,
} from "../domain/source-catalog.mjs";
import { createGenericEntityTabController } from "./generic-entity-tab.mjs";
import { createMonsterTabController } from "./monster-tab.mjs";
import { createSnapshotsTabController } from "./snapshots-tab.mjs";
import {
  BROWSER_MANAGEMENT_TABS,
  BROWSER_TOP_TABS,
  createDefaultBrowserUiState,
  getBrowserUiStateTarget,
  normalizeBrowserUiState,
  readStoredBrowserUiState,
  serializeBrowserUiState,
  writeStoredBrowserUiState,
} from "./browser-ui-state.mjs";
import { createDnd5eLabelResolver } from "./dnd5e-labels.mjs";
import { createBusyControls, createBusyState, selectPluralCategory } from "./runtime-utils.mjs";
import { parseSpellReviewRecords, serializeSpellReviewRecords } from "./spell-review.mjs";
import { createSpellsTabController } from "./spells-tab.mjs";
import { createWorldRefreshTabController } from "./world-refresh-tab.mjs";

/** @typedef {import('./browser-ui-state.mjs').BrowserTopTab} BrowserTopTab */
/** @typedef {import('./browser-ui-state.mjs').BrowserUiState} BrowserUiState */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').BrowserFeedback} BrowserFeedback */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').PluralFormatter} PluralFormatter */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').HtmlEnricher} HtmlEnricher */

/** @typedef {import('../../../types/fiveetools.d.ts').EntityType} EntityType */
/** @typedef {import('../../../types/fiveetools.d.ts').GenericEntityType} GenericEntityType */
/** @typedef {import('../../../types/fiveetools.d.ts').LibraryKind} LibraryKind */
/** @typedef {import('../../../types/fiveetools.d.ts').RulesEdition} RulesEdition */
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

/** @typedef {BrowserTopTab | EntityType} BrowserTabTarget */
/** @typedef {{ message: string }} BrowserFailure */

/** Top tabs that only list snapshot or world state; navigation to them carries no entry key. */
const KEYLESS_TOP_TABS = /** @type {ReadonlySet<BrowserTopTab>} */ (new Set(["snapshots", "worldRefresh"]));

/** Prefix of the header tab and tab panel element ids that link each tab to its panel. */
const BROWSER_TAB_ID_PREFIX = "neptunium-browser";

/**
 * Normalize an incoming tab target (`"spells"`, `"monsters"`, `"compendium"`, `"snapshots"`, `"worldRefresh"`,
 * or any specific M5/M6 `EntityType` like `"item"`, `"class"`, `"table"`) into `{ topTab, entityType }`.
 * Unknown targets open the Spells tab.
 * @param {unknown} rawTab
 * @returns {{ topTab: BrowserTopTab, entityType: GenericEntityType | null }}
 */
function normalizeBrowserTabTarget(rawTab) {
  if (rawTab === "monsters" || rawTab === "monster") return { topTab: "monsters", entityType: null };
  if (rawTab === "snapshots" || rawTab === "worldRefresh" || rawTab === "compendium") {
    return { topTab: rawTab, entityType: null };
  }
  if (typeof rawTab === "string" && BROWSABLE_GENERIC_ENTITY_SET.has(rawTab)) {
    return { topTab: "compendium", entityType: /** @type {GenericEntityType} */ (rawTab) };
  }
  return { topTab: "spells", entityType: null };
}

/**
 * Where the browser should go: a top tab, an optional M5/M6 category, and an optional entry key to focus.
 * @typedef {{ topTab: BrowserTopTab, entityType: GenericEntityType | null, key: string | null }} BrowserNavigationIntent
 */

/**
 * Live handle of the rendered browser view. `_renderHTML` installs it and `_onClose` removes it.
 * @typedef {{
 *   applyPendingNavigation: () => Promise<void>,
 *   persistUiState: () => void,
 *   restoreScroll: () => void,
 * }} BrowserMountedView
 */

/**
 * Build a navigation intent from a tab target and an optional entry key. A tab the current user cannot open
 * (the GM-only World Refresh tab for a player) becomes the Spells tab. Snapshot and World Refresh tabs have
 * no entries to focus.
 * @param {unknown} tab
 * @param {unknown} key
 * @param {(tab: BrowserTopTab) => boolean} isTabAvailable
 * @returns {BrowserNavigationIntent}
 */
function createNavigationIntent(tab, key, isTabAvailable) {
  const target = normalizeBrowserTabTarget(tab);
  const { topTab, entityType } = isTabAvailable(target.topTab) ? target : normalizeBrowserTabTarget("spells");
  const trimmedKey = typeof key === "string" ? key.trim() : "";
  return { topTab, entityType, key: trimmedKey && !KEYLESS_TOP_TABS.has(topTab) ? trimmedKey : null };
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
 * Foundry's `TextEditor.enrichHTML`, bound for preview display, or `null` outside Foundry (tests).
 * Secrets stay hidden because previews are shared with players.
 * @returns {HtmlEnricher | null}
 */
function readFoundryEnricher() {
  const textEditor = typeof foundry !== "undefined" ? foundry.applications?.ux?.TextEditor?.implementation : undefined;
  if (typeof textEditor?.enrichHTML !== "function") return null;
  return html => textEditor.enrichHTML(html, { secrets: false });
}

/**
 * Read the rules edition the world plays from the `dnd5e` `rulesVersion` setting; search ranking prefers it.
 * Returns `null` when the system or setting is unavailable (tests, other systems).
 * @returns {RulesEdition | null}
 */
function readWorldRulesEdition() {
  try {
    return typeof game !== "undefined"
      ? rulesEditionForDnd5eRulesVersion(game.settings?.get("dnd5e", "rulesVersion"))
      : null;
  } catch {
    return null;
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
 *     findExistingWorldDocument?: ((prop: EntityType, key: string, snapshotId?: string | null) => { uuid: string, document?: unknown } | null) | null,
 *     getSettings: () => {
 *       activeSnapshotId: string | null,
 *       snapshotStorePath: string,
 *       defaultNameMode: SpellDisplayNameMode,
 *       defaultDescriptionLanguage: SpellDescriptionLanguage,
 *       localMechanicsReuseMode?: import('../../../types/correspondence.d.ts').LocalMechanicsReuseMode,
 *       allowPlayerBrowse: boolean,
 *       preferExternalAutomationOnImport?: import('../../../types/foundry-dnd5e.d.ts').PreferExternalAutomationMode,
 *     },
 *   activateSnapshot: (snapshotId: string) => Promise<void>,
 *   getUser?: () => { isGM?: boolean } | null | undefined,
 *   getLang?: () => string,
 *   getPreferredEdition?: () => RulesEdition | null,
 *   localize?: (key: string) => string,
 *   format?: (key: string, data?: Record<string, unknown>) => string,
 *   getDnd5eConfig?: () => unknown,
 *   enrichHtml?: HtmlEnricher | null,
 *   notify?: (level: "info" | "warn", msg: string) => void,
 * }} deps
 */
export function createNeptuniumBrowserClass(deps) {
  const {
    snapshotClient,
    importer,
    snapshotManager = null,
    worldRefreshService = null,
    findExistingWorldDocument = null,
    getSettings,
    activateSnapshot,
    getUser = () => (typeof game !== "undefined" ? game.user : undefined),
    getLang = () => (typeof game !== "undefined" ? game.i18n?.lang : undefined) ?? "en",
    getPreferredEdition = readWorldRulesEdition,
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
    enrichHtml = readFoundryEnricher(),
    notify = (level, msg) => (typeof ui !== "undefined" ? ui.notifications?.[level]?.(msg) : undefined),
  } = deps;

  const t = (/** @type {string} */ suffix) => localize(`NEPTUNIUM.${suffix}`);
  const tf = (/** @type {string} */ suffix, /** @type {Record<string, unknown>} */ data) => format(`NEPTUNIUM.${suffix}`, data);
  /** @type {PluralFormatter} */
  const tp = (suffix, count, data = {}) => {
    const values = { count, ...data };
    const key = `NEPTUNIUM.${suffix}.${selectPluralCategory(getLang(), count)}`;
    const text = format(key, values);
    return text && text !== key ? text : format(`NEPTUNIUM.${suffix}.other`, values);
  };
  const labels = createDnd5eLabelResolver(getDnd5eConfig ? { getConfig: getDnd5eConfig, localize } : { localize });
  const formatNotice = (/** @type {{ code: string, params?: Readonly<Record<string, string | number>> }} */ notice) =>
    formatConversionNotice(notice, localize);

  /**
   * Whether the current user may open `tab`: World Refresh needs a GM and the refresh service.
   * @param {BrowserTopTab} tab
   * @returns {boolean}
   */
  const isTabAvailable = tab => tab !== "worldRefresh" || (Boolean(getUser()?.isGM) && Boolean(worldRefreshService));

  const BaseApp = getApplicationV2Base();

  return class NeptuniumBrowserApp extends BaseApp {
    static DEFAULT_OPTIONS = {
      id: "neptunium-browser",
      classes: ["neptunium-app", "bifrost-theme"],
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
      const requestsTab = options.initialTab !== undefined && options.initialTab !== null;
      const requestsKey = typeof options.initialKey === "string" && options.initialKey.trim() !== "";
      /**
       * Navigation requested before the view could apply it; the next completed snapshot load applies it.
       * @type {BrowserNavigationIntent | null}
       */
      this._pendingNavigation = requestsTab || requestsKey
        ? createNavigationIntent(requestsTab ? options.initialTab : this._uiState.activeTab, options.initialKey, isTabAvailable)
        : null;
      /** @type {BrowserTopTab} */
      this._activeTab = this._pendingNavigation?.topTab
        ?? createNavigationIntent(this._uiState.activeTab, null, isTabAvailable).topTab;
      /**
       * Whether the header shows the management tabs. The More toggle opens and closes them, showing a management
       * tab opens them, and clicking a browsing tab closes them.
       * @type {boolean}
       */
      this._managementOpen = BROWSER_MANAGEMENT_TABS.has(this._activeTab);
      /**
       * Browsing tab that closing the management tabs returns to.
       * @type {BrowserTopTab}
       */
      this._lastBrowsingTab = BROWSER_MANAGEMENT_TABS.has(this._activeTab) ? "spells" : this._activeTab;
      /** @type {number | null} */
      this._changeHookId = null;
      /** @type {BrowserMountedView | null} */
      this._mountedView = null;
    }

    /**
     * Currently selected browser tab.
     * @returns {BrowserTopTab}
     */
    get tab() {
      return this._activeTab;
    }

    /**
     * Target the browser currently shows: the active category on the Compendium tab, otherwise the tab.
     * @returns {BrowserTabTarget}
     */
    get target() {
      return getBrowserUiStateTarget({ activeTab: this._activeTab, compendium: this._uiState.compendium });
    }

    /**
     * Show a tab (or an M5/M6 entity category) and optionally focus one entry by canonical key.
     * While the window is closed or loading its snapshot, the request waits and the next completed load applies it.
     * @param {{ tab: BrowserTabTarget, key?: string | null }} target
     * @returns {Promise<void>}
     */
    async navigate({ tab, key = null }) {
      this._pendingNavigation = createNavigationIntent(tab, key, isTabAvailable);
      if (BROWSER_MANAGEMENT_TABS.has(this._pendingNavigation.topTab)) this._managementOpen = true;
      if (this._mountedView) {
        await this._mountedView.applyPendingNavigation();
      } else {
        this._activeTab = this._pendingNavigation.topTab;
      }
    }

    /**
     * @returns {Promise<HTMLElement>}
     */
    async _renderHTML() {
      const root = el("div", null, "np-root");

      /** @type {RegistryFetchResult | null} */
      let registryState = null;
      /** @type {string | null} */
      let resolvedSnapshotId = null;
      /** @type {Map<string, SourceCatalogEntry>} */
      let sourceCatalog = createSourceCatalogLookup([]);
      let loadSeq = 0;
      /** Sequence number of the latest snapshot load that has finished; it trails `loadSeq` while a load runs. */
      let settledLoadSeq = 0;
      const busy = createBusyState();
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
      /** @type {SpellReviewRecordMap} */
      let spellReviewRecords = readStoredSpellReviewRecords();

      const header = el("header", null, "np-header");
      const tabsNav = el("div", null, "np-tabs");
      tabsNav.setAttribute("role", "tablist");
      tabsNav.setAttribute("aria-label", t("Browser.TabsLabel"));
      // Management tabs sit in their own group after the browsing tabs; the More toggle reveals the group.
      const managementGroup = el("div", null, "np-tabs-management");
      managementGroup.id = `${BROWSER_TAB_ID_PREFIX}-management`;
      managementGroup.setAttribute("role", "none");
      /** @type {Record<BrowserTopTab, string>} */
      const tabCaptionKeys = {
        spells: "Tabs.Spells",
        monsters: "Tabs.Monsters",
        compendium: "Tabs.Compendium",
        snapshots: "Tabs.Snapshots",
        worldRefresh: "Tabs.WorldRefresh",
      };
      /** @type {Record<BrowserTopTab, HTMLButtonElement>} */
      const tabButtons = /** @type {Record<BrowserTopTab, HTMLButtonElement>} */ ({});
      for (const tab of BROWSER_TOP_TABS) {
        const button = /** @type {HTMLButtonElement} */ (el("button", t(tabCaptionKeys[tab]), "np-tab-btn"));
        button.type = "button";
        button.id = `${BROWSER_TAB_ID_PREFIX}-tab-${tab}`;
        button.dataset.tab = tab;
        button.setAttribute("role", "tab");
        button.setAttribute("aria-controls", `${BROWSER_TAB_ID_PREFIX}-panel-${tab}`);
        button.onclick = () => {
          if (!BROWSER_MANAGEMENT_TABS.has(tab)) this._managementOpen = false;
          void this.navigate({ tab });
        };
        tabButtons[tab] = button;
        (BROWSER_MANAGEMENT_TABS.has(tab) ? managementGroup : tabsNav).append(button);
      }
      tabsNav.append(managementGroup);

      const moreBtn = /** @type {HTMLButtonElement} */ (el("button", null, "np-more-btn"));
      moreBtn.type = "button";
      moreBtn.setAttribute("aria-label", t("Browser.More"));
      moreBtn.setAttribute("aria-controls", managementGroup.id);
      const moreIcon = el("i", null, "fa-solid fa-ellipsis");
      moreIcon.setAttribute("aria-hidden", "true");
      moreBtn.append(moreIcon);

      // More stays at the right edge so opening it never moves it or puts a new control under the pointer.
      const headerRight = el("div", null, "np-header-right");
      const snapshotPill = /** @type {HTMLButtonElement} */ (el("button", t("Snapshot.None"), "np-snapshot-pill"));
      snapshotPill.type = "button";
      snapshotPill.dataset.tooltip = t("Snapshot.PillTooltip");
      const reloadBtn = /** @type {HTMLButtonElement} */ (el("button", t("Actions.Reload"), "np-btn np-btn-secondary np-reload-btn"));
      reloadBtn.type = "button";
      reloadBtn.dataset.tooltip = t("Actions.ReloadHint");
      headerRight.append(snapshotPill, reloadBtn, moreBtn);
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

      /** @param {{ persist?: boolean }} [options] */
      const captureUiState = (options = {}) => {
        const persist = options.persist !== false;
        const nextState = normalizeBrowserUiState({
          version: 1,
          activeTab: this._activeTab,
          reviewMode: spellsTab.isReviewMode(),
          nameMode: hasCustomNameMode ? nameMode : null,
          descLang: hasCustomDescLang ? descLang : null,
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

      const sharedEntityCtx = {
        el,
        t,
        tf,
        tp,
        labels,
        formatNotice,
        editionLabel,
        libraryLabel,
        pairingLabel,
        getSourceCatalog: () => sourceCatalog,
        getPreferredEdition,
        resolveSource,
        createSourceBadge,
        buildSourceSelectItems,
        importer,
        findExistingWorldDocument,
        enrichHtml,
        feedback,
        getUser,
        openSnapshotsTab: () => {
          void this.navigate({ tab: "snapshots" });
        },
        getSnapshotId: () => resolvedSnapshotId,
        getSnapshotLoadError: () => snapshotLoadFailure?.message ?? null,
        getNameMode: () => nameMode,
        setNameMode: (/** @type {SpellDisplayNameMode} */ mode) => {
          hasCustomNameMode = true;
          nameMode = mode;
          captureUiState();
        },
        getDescLang: () => descLang,
        setDescLang: (/** @type {SpellDescriptionLanguage} */ lang) => {
          hasCustomDescLang = true;
          descLang = lang;
          captureUiState();
        },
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
        getLang,
        initialReviewMode: this._uiState.reviewMode,
        getReviewRecords: () => spellReviewRecords,
        updateReviewRecord: persistSpellReviewRecord,
        initialState: this._uiState.spells,
        onStateChange: () => captureUiState(),
      });

      const monsterTab = createMonsterTabController({
        ...sharedEntityCtx,
        getLang,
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
        getLang,
        formatSourceWarning: warning => formatSourceWarning(warning, localize),
        feedback,
        getUser,
        getSettings,
        activateSnapshot,
        snapshotManager,
        busy,
        reloadAll: () => loadAll(),
        onMutationComplete: () => {
          renderAll();
        },
      });

      const worldRefreshTab = createWorldRefreshTabController({
        el,
        fillSelect,
        t,
        tf,
        getUser,
        worldRefreshService,
        busy,
        feedback,
        onMutationComplete: () => {
          renderAll();
        },
      });

      /** @type {Record<BrowserTopTab, { element: HTMLElement, captureScroll?: () => void, restoreScroll?: () => void }>} */
      const tabControllers = {
        spells: spellsTab,
        monsters: monsterTab,
        compendium: compendiumTab,
        snapshots: snapshotsTab,
        worldRefresh: worldRefreshTab,
      };
      /** @type {Record<BrowserTopTab, HTMLElement>} */
      const tabPanels = {
        spells: spellsTab.element,
        monsters: monsterTab.element,
        compendium: compendiumTab.element,
        snapshots: snapshotsTab.element,
        worldRefresh: worldRefreshTab.element,
      };
      for (const tab of BROWSER_TOP_TABS) {
        const panel = tabPanels[tab];
        panel.id = `${BROWSER_TAB_ID_PREFIX}-panel-${tab}`;
        panel.setAttribute("role", "tabpanel");
        panel.setAttribute("aria-labelledby", tabButtons[tab].id);
      }

      const conflictNote = el("div", null, "np-conflict-note");
      const conflictButton = /** @type {HTMLButtonElement} */ (el("button", t("Snapshot.InspectAuditButton"), "np-btn np-btn-secondary"));
      conflictButton.type = "button";
      createBusyControls(busy).bind(conflictButton);
      conflictButton.onclick = () => {
        if (!resolvedSnapshotId || busy.active) return;
        showTopTab("snapshots");
        void snapshotsTab.openAuditInspector(resolvedSnapshotId, "excluded");
      };
      const conflictCount = el("span");
      conflictNote.append(conflictCount, conflictButton);
      conflictNote.hidden = true;
      /**
       * Audit summary of the active snapshot (conflicting, skipped, or uncounted records), or `null` when its audit
       * has nothing to report. It belongs to the management view: the note shows only with the management tabs.
       * @type {string | null}
       */
      let auditNotice = null;
      root.append(header, errorBanner, conflictNote, ...BROWSER_TOP_TABS.map(tab => tabPanels[tab]));

      const renderAll = () => {
        if (!isTabAvailable(this._activeTab)) this._activeTab = "spells";
        const activeTab = this._activeTab;
        if (BROWSER_MANAGEMENT_TABS.has(activeTab)) this._managementOpen = true;
        const managementOpen = this._managementOpen;

        tabsNav.dataset.managementOpen = String(managementOpen);
        managementGroup.hidden = !managementOpen;
        snapshotPill.hidden = !managementOpen;
        reloadBtn.hidden = !managementOpen;
        conflictNote.hidden = !managementOpen || auditNotice === null;
        // While the management tabs are closed, the More toggle marks snapshot state that needs attention.
        const managementNotice = resolvedSnapshotId ? auditNotice : t("Snapshot.None");
        moreBtn.setAttribute("aria-expanded", String(managementOpen));
        moreBtn.dataset.tooltip = managementOpen ? t("Browser.MoreClose") : (managementNotice ?? t("Browser.More"));
        if (managementNotice && !managementOpen) moreBtn.dataset.attention = "true";
        else delete moreBtn.dataset.attention;

        /** @type {Array<{ restoreScroll?: () => void }>} */
        const revealedTabs = [];
        for (const tab of BROWSER_TOP_TABS) {
          const ctrl = tabControllers[tab];
          const nextVisible = tab === activeTab;
          tabButtons[tab].hidden = !isTabAvailable(tab);
          tabButtons[tab].setAttribute("aria-selected", String(nextVisible));
          tabButtons[tab].setAttribute("tabindex", nextVisible ? "0" : "-1");
          const wasHidden = Boolean(ctrl.element.hidden);
          if (!wasHidden && !nextVisible) {
            ctrl.captureScroll?.();
          } else if (wasHidden && nextVisible) {
            revealedTabs.push(ctrl);
          }
          ctrl.element.hidden = !nextVisible;
        }

        snapshotPill.textContent = resolvedSnapshotId
          ? tf("Snapshot.ActiveLabel", { id: resolvedSnapshotId })
          : t("Snapshot.None");

        spellsTab.render();
        monsterTab.render();
        if (activeTab === "compendium") {
          compendiumTab.render();
        }
        snapshotsTab.setState({ registryState, resolvedSnapshotId });
        snapshotsTab.render();
        worldRefreshTab.setSnapshotId(resolvedSnapshotId);
        worldRefreshTab.render();

        for (const ctrl of revealedTabs) {
          ctrl.restoreScroll?.();
        }
      };

      /**
       * Make `next` the visible top tab. Leaving a tab clears the failure banner.
       * @param {BrowserTopTab} next
       */
      const showTopTab = next => {
        if (next !== this._activeTab) feedback.clear();
        this._activeTab = next;
        if (!BROWSER_MANAGEMENT_TABS.has(next)) this._lastBrowsingTab = next;
        renderAll();
      };

      /**
       * Close the management tabs. A management tab that was showing gives way to the last browsing tab.
       */
      const closeManagement = () => {
        this._managementOpen = false;
        if (BROWSER_MANAGEMENT_TABS.has(this._activeTab)) {
          void this.navigate({ tab: this._lastBrowsingTab });
        } else {
          renderAll();
        }
      };

      /**
       * Finish a navigation on loaded entries: focus the requested entry, or activate the tab when
       * no entry was requested or the key is not in the snapshot.
       * @param {BrowserNavigationIntent} intent
       */
      const settleNavigation = async ({ topTab, entityType, key }) => {
        if (topTab === "spells") {
          if (!key || !(await spellsTab.focusKey(key))) await spellsTab.onActivate();
        } else if (topTab === "monsters") {
          if (!key || !(await monsterTab.focusKey(key))) await monsterTab.onActivate();
        } else if (topTab === "compendium") {
          const focused = key ? await compendiumTab.focusEntity(entityType, key) : false;
          if (!focused) {
            if (entityType) await compendiumTab.setEntityType(entityType, { activate: true });
            else await compendiumTab.onActivate();
          }
        }
        captureUiState();
      };

      /**
       * Show the pending navigation's tab at once; focus or activate it now, or leave that to the
       * snapshot load that is still running.
       */
      const applyPendingNavigation = async () => {
        const intent = this._pendingNavigation;
        if (!intent) return;
        showTopTab(intent.topTab);
        if (settledLoadSeq !== loadSeq) return;
        this._pendingNavigation = null;
        await settleNavigation(intent);
      };

      const loadAll = async () => {
        const currentLoadSeq = ++loadSeq;
        try {
          const settings = getSettings();
          const nextRegistry = await snapshotClient.fetchRegistry(settings.snapshotStorePath);
          const ctx = await importer.resolveActiveContext();
          if (currentLoadSeq !== loadSeq) return;

          if (snapshotLoadFailure && shownFailure === snapshotLoadFailure) feedback.clear();
          snapshotLoadFailure = null;

          registryState = nextRegistry;
          resolvedSnapshotId = ctx.snapshotId;
          auditNotice = null;
          sourceCatalog = createSourceCatalogLookup([]);
          /** @type {SpellIndexEntry[]} */
          let spellEntries = [];
          /** @type {MonsterIndexEntry[]} */
          let monsterEntries = [];

          if (resolvedSnapshotId) {
            try {
              const manifest = await snapshotClient.fetchManifest(ctx.storePath, resolvedSnapshotId);
              if (currentLoadSeq !== loadSeq) return;
              const conflicts = manifest.counts?.conflicts ?? 0;
              const skipped = manifest.counts?.skipped ?? 0;
              const legacy = manifest.indexFactsVersion !== 1;
              auditNotice = conflicts || skipped || (legacy && snapshotManager)
                ? [
                  conflicts ? tf("Snapshot.ConflictNotice", { count: conflicts }) : "",
                  skipped ? tf("Snapshot.SkippedNotice", { count: skipped }) : "",
                  legacy && !skipped ? t("Snapshot.LegacyAuditHint") : "",
                ].filter(Boolean).join(" ")
                : null;
              conflictCount.textContent = auditNotice ?? "";
              conflictButton.hidden = !snapshotManager;
              const targetId = manifest.id ?? resolvedSnapshotId;
              const [entries, mEntries, sourceEntries] = await Promise.allSettled([
                snapshotClient.fetchSpellIndex(ctx.storePath, targetId),
                snapshotClient.fetchMonsterIndex(ctx.storePath, targetId),
                typeof snapshotClient.fetchSourceCatalog === "function"
                  ? snapshotClient.fetchSourceCatalog(ctx.storePath, targetId)
                  : Promise.resolve([]),
              ]);
              if (currentLoadSeq !== loadSeq) return;
              if (entries.status === "fulfilled") spellEntries = entries.value;
              if (mEntries.status === "fulfilled") monsterEntries = mEntries.value;
              if (sourceEntries.status === "fulfilled") sourceCatalog = createSourceCatalogLookup(sourceEntries.value);
              const errors = [entries, mEntries, sourceEntries].flatMap(result =>
                result.status === "rejected" ? [String(result.reason)] : []);
              if (errors.length) snapshotLoadFailure = showFailure(errors.join("; "));
            } catch (error) {
              if (currentLoadSeq !== loadSeq) return;
              snapshotLoadFailure = showFailure(error instanceof Error ? error.message : String(error));
            }
          }

          spellsTab.setEntries(spellEntries);
          monsterTab.setEntries(monsterEntries);
          compendiumTab.invalidateSnapshot();
        } finally {
          if (currentLoadSeq === loadSeq) settledLoadSeq = currentLoadSeq;
        }

        const intent = this._pendingNavigation ?? { topTab: this._activeTab, entityType: null, key: null };
        this._pendingNavigation = null;
        showTopTab(intent.topTab);
        await settleNavigation(intent);
      };

      /**
       * Tab list keys: Left / Right move to the previous or next shown tab (wrapping), Home / End to the
       * first or last; the focused tab is shown at once. Management tabs take part only while they are open.
       * Handled keys stop here so Foundry's canvas keybindings do not also act on them.
       * @param {KeyboardEvent} event
       */
      tabsNav.onkeydown = event => {
        if (event.altKey || event.ctrlKey || event.metaKey) return;
        const tabs = BROWSER_TOP_TABS.filter(tab => (
          isTabAvailable(tab) && (this._managementOpen || !BROWSER_MANAGEMENT_TABS.has(tab))
        ));
        const focusedTab = /** @type {HTMLElement | null} */ (event.target)?.dataset?.tab;
        const current = tabs.indexOf(tabs.find(tab => tab === focusedTab) ?? this._activeTab);
        const count = tabs.length;
        /** @type {Record<string, number>} */
        const targets = {
          ArrowRight: (current + 1) % count,
          ArrowLeft: (current - 1 + count) % count,
          Home: 0,
          End: count - 1,
        };
        if (!Object.hasOwn(targets, event.key)) return;
        event.preventDefault();
        event.stopPropagation();
        const next = tabs[targets[event.key]];
        tabButtons[next].focus?.();
        void this.navigate({ tab: next });
      };
      moreBtn.onclick = () => {
        if (this._managementOpen) {
          closeManagement();
        } else {
          this._managementOpen = true;
          renderAll();
        }
      };
      /**
       * Escape anywhere in the header closes the open management tabs and returns focus to More.
       * @param {KeyboardEvent} event
       */
      header.onkeydown = event => {
        if (event.key !== "Escape" || !this._managementOpen) return;
        event.preventDefault();
        event.stopPropagation();
        closeManagement();
        moreBtn.focus?.();
      };
      snapshotPill.onclick = () => {
        void this.navigate({ tab: "snapshots" });
      };
      reloadBtn.onclick = () => {
        feedback.clear();
        snapshotClient.clearCache();
        void loadAll();
      };
      dismissErrorBtn.onclick = () => {
        feedback.clear();
        tabButtons[this._activeTab].focus?.();
      };

      if (this._changeHookId !== null) {
        Hooks.off("neptuniumSnapshotChanged", this._changeHookId);
      }
      const changeHookId = Hooks.on("neptuniumSnapshotChanged", () => {
        void loadAll();
      });
      this._changeHookId = changeHookId;

      /** @type {BrowserMountedView} */
      const mountedView = {
        applyPendingNavigation,
        persistUiState: () => captureUiState({ persist: true }),
        restoreScroll: () => {
          tabControllers[this._activeTab].restoreScroll?.();
        },
      };
      this._mountedView = mountedView;
      try {
        await loadAll();
      } catch (error) {
        // A view that failed its first load never mounts; leave pending navigation for the next render.
        if (this._mountedView === mountedView) this._mountedView = null;
        if (this._changeHookId === changeHookId) {
          Hooks.off("neptuniumSnapshotChanged", changeHookId);
          this._changeHookId = null;
        }
        throw error;
      }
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
    }

    /**
     * Restore the active tab's scroll offsets once the window is in the document. On first render Foundry inserts
     * the window only after `_replaceHTML`, so offsets written there would be dropped.
     * @param {import('fvtt-types/utils').DeepPartial<foundry.applications.api.ApplicationV2.RenderContext>} context
     * @param {import('fvtt-types/utils').DeepPartial<foundry.applications.api.ApplicationV2.RenderOptions>} options
     * @returns {Promise<void>}
     */
    async _onRender(context, options) {
      await super._onRender?.(context, options);
      this._mountedView?.restoreScroll();
    }

    /**
     * Persist the view state while the window is still laid out: Foundry collapses the window for the closing
     * transition and removes it before `_onClose`, which would read every scroll offset as 0.
     * @param {import('fvtt-types/utils').DeepPartial<foundry.applications.api.ApplicationV2.RenderOptions>} [options]
     * @returns {Promise<void>}
     */
    async _preClose(options = {}) {
      this._mountedView?.persistUiState();
      await super._preClose?.(options);
    }

    /**
     * @param {import('fvtt-types/utils').DeepPartial<foundry.applications.api.ApplicationV2.RenderOptions>} [options]
     * @returns {Promise<void>}
     */
    async _onClose(options = {}) {
      this._mountedView = null;
      if (this._changeHookId !== null) {
        Hooks.off("neptuniumSnapshotChanged", this._changeHookId);
        this._changeHookId = null;
      }
      await super._onClose?.(options);
    }
  };
}
