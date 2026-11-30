// @ts-check

import { buildNeptuniumDragData, buildVirtualCompendiumUuid } from "../domain/ecosystem.mjs";
import { extractSpellFacets, filterSpellIndex } from "../domain/spell-index.mjs";
import { SPELL_SCHOOL_MAP } from "../domain/spell-converter.mjs";
import {
  createSourceCatalogLookup,
  formatSourceFilterOptionLabel,
  resolveSourceDisplay,
} from "../domain/source-catalog.mjs";
import { createBabeleTabController } from "./babele-tab.mjs";
import { createMonsterTabController } from "./monster-tab.mjs";
import { createSnapshotsTabController } from "./snapshots-tab.mjs";

/** @typedef {import('../../../types/babele.d.ts').BabelePackManager} BabelePackManager */
/** @typedef {import('../../../types/fiveetools.d.ts').LibraryKind} LibraryKind */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').ImportTargetDescriptor} ImportTargetDescriptor */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').RegistryFetchResult} RegistryFetchResult */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SnapshotClient} SnapshotClient */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SnapshotManager} SnapshotManager */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellDescriptionLanguage} SpellDescriptionLanguage */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellDisplayNameMode} SpellDisplayNameMode */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellImporter} SpellImporter */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellIndexFilter} SpellIndexFilter */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellPreviewResult} SpellPreviewResult */
/** @typedef {import('../../../types/snapshot.d.ts').SnapshotManifest} SnapshotManifest */
/** @typedef {import('../../../types/snapshot.d.ts').SourceCatalogEntry} SourceCatalogEntry */
/** @typedef {import('../../../types/snapshot.d.ts').SpellIndexEntry} SpellIndexEntry */

const PAGE_SIZE = 50;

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
 * Build the restrained Foundry V13 ApplicationV2 class for browsing local snapshots and spells.
 * @param {{
 *   snapshotClient: SnapshotClient,
 *   importer: SpellImporter,
 *   snapshotManager?: SnapshotManager | null,
 *   babelePackManager?: BabelePackManager | null,
 *   findExistingWorldDocument?: ((prop: "spell" | "monster", key: string, snapshotId?: string | null) => { uuid: string, document?: unknown } | null) | null,
 *   getSettings: () => {
 *     activeSnapshotId: string | null,
 *     snapshotStorePath: string,
 *     babeleOutputPath?: string,
 *     defaultNameMode: SpellDisplayNameMode,
 *     defaultDescriptionLanguage: SpellDescriptionLanguage,
 *     reuseOfficialSrd: boolean,
 *     allowPlayerBrowse: boolean,
 *   },
 *   activateSnapshot: (snapshotId: string) => Promise<void>,
 *   getUser?: () => { isGM?: boolean } | null | undefined,
 *   getLang?: () => string,
 *   localize?: (key: string) => string,
 *   format?: (key: string, data?: Record<string, unknown>) => string,
 *   notify?: (level: "info" | "warn" | "error", msg: string) => void,
 * }} deps
 */
export function createNeptuniumBrowserClass(deps) {
  const {
    snapshotClient,
    importer,
    snapshotManager = null,
    babelePackManager = null,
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
    notify = (level, msg) => (typeof ui !== "undefined" ? ui.notifications?.[level]?.(msg) : undefined),
  } = deps;

  const t = (/** @type {string} */ suffix) => localize(`NEPTUNIUM.${suffix}`);
  const tf = (/** @type {string} */ suffix, /** @type {Record<string, unknown>} */ data) => format(`NEPTUNIUM.${suffix}`, data);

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
     * @param {import('fvtt-types/utils').DeepPartial<foundry.applications.api.ApplicationV2.Configuration> & { initialTab?: "spells" | "monsters" | "snapshots" | "babele", initialKey?: string | null }} [options]
     */
    constructor(options = {}) {
      super(options);
      /** @type {"spells" | "monsters" | "snapshots" | "babele"} */
      this._activeTab = options.initialTab === "snapshots" || options.initialTab === "monsters" || options.initialTab === "babele"
        ? options.initialTab
        : "spells";
      /** @type {{ tab: "spells" | "monsters", key: string } | null} */
      this._pendingFocus = typeof options.initialKey === "string" && options.initialKey.trim()
        && (this._activeTab === "spells" || this._activeTab === "monsters")
        ? { tab: this._activeTab, key: options.initialKey.trim() }
        : null;
      /** @type {number | null} */
      this._changeHookId = null;
      /** @type {(tab: "spells" | "monsters" | "snapshots" | "babele") => void} */
      this._setTabFn = tab => {
        this._activeTab = tab;
      };
      /** @type {(tab: "spells" | "monsters" | "snapshots" | "babele", key: string) => Promise<void>} */
      this._focusEntryFn = async (tab, key) => {
        this._activeTab = tab;
        if (tab === "spells" || tab === "monsters") {
          this._pendingFocus = { tab, key };
        }
      };
    }

    /**
     * Currently selected browser tab.
     * @returns {"spells" | "monsters" | "snapshots" | "babele"}
     */
    get tab() {
      return this._activeTab;
    }

    /**
     * Switch active tab cleanly without rebuilding the whole Application instance.
     * @param {"spells" | "monsters" | "snapshots" | "babele"} tab
     */
    setTab(tab) {
      this._setTabFn(tab);
    }

    /**
     * Switch to the requested tab and focus/preview a canonical spell or monster key.
     * @param {{ tab: "spells" | "monsters" | "snapshots" | "babele", key: string }} options
     * @returns {Promise<void>}
     */
    async focusEntry({ tab, key }) {
      const normalizedKey = typeof key === "string" ? key.trim() : "";
      if (!normalizedKey) return;
      this._activeTab = tab;
      if (tab === "spells" || tab === "monsters") {
        this._pendingFocus = { tab, key: normalizedKey };
      }
      await this._focusEntryFn(tab, normalizedKey);
    }

    /**
     * @returns {Promise<HTMLElement>}
     */
    async _renderHTML() {
      const root = el("div", null, "np-root");

      /** @type {"spells" | "monsters" | "snapshots" | "babele"} */
      let activeTab = this._activeTab;
      /** @type {RegistryFetchResult | null} */
      let registryState = null;
      /** @type {SnapshotManifest | null} */
      let activeManifest = null;
      /** @type {string | null} */
      let resolvedSnapshotId = null;
      /** @type {SpellIndexEntry[]} */
      let allEntries = [];
      /** @type {SpellIndexEntry[]} */
      let filteredEntries = [];
      /** @type {Map<string, SourceCatalogEntry>} */
      let sourceCatalog = createSourceCatalogLookup([]);
      /** @type {string | null} */
      let selectedKey = null;
      /** @type {SpellPreviewResult | null} */
      let previewResult = null;
      /** @type {string | null} */
      let previewError = null;
      let previewLoading = false;
      let previewSeq = 0;
      let loadSeq = 0;
      let page = 0;
      let busy = false;
      /** @type {string | null} */
      let globalError = null;
      /** @type {string | null} */
      let statusBanner = null;

      const initSettings = getSettings();
      /** @type {SpellDisplayNameMode} */
      let nameMode = initSettings.defaultNameMode;
      /** @type {SpellDescriptionLanguage} */
      let descLang = initSettings.defaultDescriptionLanguage;

      /** @type {SpellIndexFilter} */
      const filterState = {
        text: "",
        level: null,
        school: null,
        source: null,
        rulesEdition: null,
        library: null,
        pairingStatus: null,
      };

      // --- Header & Tabs ---
      const header = el("header", null, "np-header");
      const tabsNav = el("nav", null, "np-tabs");
      const spellsTabBtn = /** @type {HTMLButtonElement} */ (el("button", t("Tabs.Spells"), "np-tab-btn"));
      spellsTabBtn.type = "button";
      const monstersTabBtn = /** @type {HTMLButtonElement} */ (el("button", t("Tabs.Monsters"), "np-tab-btn"));
      monstersTabBtn.type = "button";
      const snapshotsTabBtn = /** @type {HTMLButtonElement} */ (el("button", t("Tabs.Snapshots"), "np-tab-btn"));
      snapshotsTabBtn.type = "button";
      const babeleTabBtn = /** @type {HTMLButtonElement} */ (el("button", t("Tabs.Babele"), "np-tab-btn np-tab-babele-btn"));
      babeleTabBtn.type = "button";
      babeleTabBtn.hidden = !Boolean(getUser()?.isGM) || !babelePackManager;
      tabsNav.append(spellsTabBtn, monstersTabBtn, snapshotsTabBtn, babeleTabBtn);

      const headerRight = el("div", null, "np-header-right");
      const activeBadge = el("span", t("Snapshot.None"), "np-snapshot-pill");
      const refreshBtn = /** @type {HTMLButtonElement} */ (el("button", t("Actions.Refresh"), "np-btn np-btn-secondary"));
      refreshBtn.type = "button";
      headerRight.append(activeBadge, refreshBtn);
      header.append(tabsNav, headerRight);

      const statusLine = el("p", null, "np-status-banner");
      statusLine.setAttribute("role", "status");
      statusLine.hidden = true;

      const errorLine = el("p", null, "np-error-banner");
      errorLine.setAttribute("role", "alert");
      errorLine.hidden = true;

      // --- Spells View ---
      const spellsView = el("section", null, "np-view np-spells-view");
      const filterBar = el("div", null, "np-filter-bar");

      const searchInput = /** @type {HTMLInputElement} */ (el("input", null, "np-search"));
      searchInput.type = "search";
      searchInput.placeholder = t("Filter.SearchPlaceholder");
      searchInput.setAttribute("aria-label", t("Filter.SearchPlaceholder"));

      const levelSelect = /** @type {HTMLSelectElement} */ (el("select", null, "np-select"));
      levelSelect.setAttribute("aria-label", t("Filter.LevelAll"));
      const schoolSelect = /** @type {HTMLSelectElement} */ (el("select", null, "np-select"));
      schoolSelect.setAttribute("aria-label", t("Filter.SchoolAll"));
      const editionSelect = /** @type {HTMLSelectElement} */ (el("select", null, "np-select"));
      editionSelect.setAttribute("aria-label", t("Filter.EditionAll"));
      const sourceSelect = /** @type {HTMLSelectElement} */ (el("select", null, "np-select"));
      sourceSelect.setAttribute("aria-label", t("Filter.SourceAll"));
      const librarySelect = /** @type {HTMLSelectElement} */ (el("select", null, "np-select"));
      librarySelect.setAttribute("aria-label", t("Filter.LibraryAll"));
      const pairingSelect = /** @type {HTMLSelectElement} */ (el("select", null, "np-select"));
      pairingSelect.setAttribute("aria-label", t("Filter.PairingAll"));
      const countSummary = el("span", "", "np-count-summary");

      filterBar.append(
        searchInput,
        levelSelect,
        schoolSelect,
        editionSelect,
        sourceSelect,
        librarySelect,
        pairingSelect,
        countSummary,
      );

      const splitBody = el("div", null, "np-split");
      const rail = el("aside", null, "np-rail");
      const listContainer = el("div", null, "np-list");
      const pagination = el("nav", null, "np-pagination");
      const prevBtn = /** @type {HTMLButtonElement} */ (el("button", t("Pagination.Prev"), "np-btn np-btn-secondary"));
      prevBtn.type = "button";
      const pageLabel = el("span", "1 / 1", "np-page-label");
      const nextBtn = /** @type {HTMLButtonElement} */ (el("button", t("Pagination.Next"), "np-btn np-btn-secondary"));
      nextBtn.type = "button";
      pagination.append(prevBtn, pageLabel, nextBtn);
      rail.append(listContainer, pagination);

      const detailPane = el("section", null, "np-detail");
      detailPane.setAttribute("aria-label", t("Browser.DetailLabel"));

      splitBody.append(rail, detailPane);
      spellsView.append(filterBar, splitBody);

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

      const monsterTab = createMonsterTabController({
        el,
        fillSelect,
        t,
        tf,
        editionLabel,
        libraryLabel,
        pairingLabel,
        getSourceCatalog: () => sourceCatalog,
        resolveSource,
        createSourceBadge,
        buildSourceSelectItems,
        importer,
        findExistingWorldDocument,
        notify,
        getSnapshotId: () => resolvedSnapshotId,
        getStorePath: () => getSettings().snapshotStorePath,
        getNameMode: () => nameMode,
        setNameMode: mode => {
          nameMode = mode;
        },
        getDescLang: () => descLang,
        setDescLang: lang => {
          descLang = lang;
        },
        getBusy: () => busy,
        setBusy: value => {
          busy = value;
        },
        setStatusBanner: msg => {
          statusBanner = msg;
        },
        setGlobalError: msg => {
          globalError = msg;
        },
        onMutationComplete: () => {
          renderAll();
        },
      });

      const snapshotsTab = createSnapshotsTabController({
        el,
        fillSelect,
        t,
        tf,
        notify,
        getUser,
        getSettings,
        activateSnapshot,
        snapshotManager,
        getBusy: () => busy,
        setBusy: value => {
          busy = value;
        },
        setStatusBanner: msg => {
          statusBanner = msg;
        },
        setGlobalError: msg => {
          globalError = msg;
        },
        reloadAll: () => loadAll(),
        onMutationComplete: () => {
          renderAll();
        },
      });

      const babeleTab = createBabeleTabController({
        el,
        t,
        tf,
        notify,
        getSettings,
        babelePackManager,
        getBusy: () => busy,
        setBusy: value => {
          busy = value;
        },
        setStatusBanner: msg => {
          statusBanner = msg;
        },
        setGlobalError: msg => {
          globalError = msg;
        },
        onMutationComplete: () => {
          renderAll();
        },
      });

      root.append(header, statusLine, errorLine, spellsView, monsterTab.element, snapshotsTab.element, babeleTab.element);

      const levelLabel = (/** @type {number} */ lvl) => (lvl === 0 ? t("Spell.Cantrip") : tf("Spell.LevelN", { level: lvl }));

      const schoolLabel = (/** @type {string} */ rawCode) => {
        const mapped = SPELL_SCHOOL_MAP[rawCode.trim().toUpperCase()];
        if (mapped) {
          const localized = t(`School.${mapped}`);
          if (localized !== `NEPTUNIUM.School.${mapped}`) return localized;
        }
        return rawCode || "-";
      };

      const populateFacets = () => {
        const facets = extractSpellFacets(allEntries);
        fillSelect(
          levelSelect,
          t("Filter.LevelAll"),
          facets.levels.map(lvl => ({ value: String(lvl), label: levelLabel(lvl) })),
          filterState.level === null ? "" : String(filterState.level),
        );
        fillSelect(
          schoolSelect,
          t("Filter.SchoolAll"),
          facets.schools.map(sc => ({ value: sc, label: schoolLabel(sc) })),
          filterState.school ?? "",
        );
        fillSelect(
          editionSelect,
          t("Filter.EditionAll"),
          facets.editions.map(ed => ({ value: ed, label: editionLabel(ed) })),
          filterState.rulesEdition ?? "",
        );
        fillSelect(
          sourceSelect,
          t("Filter.SourceAll"),
          buildSourceSelectItems(facets.sources),
          filterState.source ?? "",
        );
        fillSelect(
          librarySelect,
          t("Filter.LibraryAll"),
          facets.libraries.map(lib => ({ value: lib, label: libraryLabel(lib) })),
          filterState.library ?? "",
        );
        fillSelect(
          pairingSelect,
          t("Filter.PairingAll"),
          facets.pairingStatuses.map(st => ({ value: st, label: pairingLabel(st) })),
          filterState.pairingStatus ?? "",
        );
      };

      const renderDetail = () => {
        detailPane.replaceChildren();

        if (!resolvedSnapshotId) {
          const empty = el("div", null, "np-empty-state");
          const isGM = Boolean(getUser()?.isGM);
          empty.append(
            el("h3", t("Snapshot.MissingTitle")),
            el("p", t(isGM ? "Snapshot.MissingBodyGM" : "Snapshot.MissingBodyPlayer")),
          );
          if (isGM) {
            const openSnapshotsBtn = /** @type {HTMLButtonElement} */ (el("button", t("Snapshot.OpenTabButton"), "np-btn np-btn-primary"));
            openSnapshotsBtn.type = "button";
            openSnapshotsBtn.onclick = () => this._setTabFn("snapshots");
            empty.append(openSnapshotsBtn);
          }
          detailPane.append(empty);
          return;
        }

        if (allEntries.length === 0 && !globalError) {
          detailPane.append(el("p", t("Browser.NoSpellsInSnapshot"), "np-muted"));
          return;
        }

        if (previewLoading) {
          detailPane.append(el("p", t("Browser.LoadingSpell"), "np-muted"));
          return;
        }

        if (previewError) {
          detailPane.append(el("p", previewError, "np-error-inline"));
          return;
        }

        if (!previewResult) {
          detailPane.append(el("p", t("Browser.SelectSpell"), "np-muted"));
          return;
        }

        const doc = previewResult.document;
        const npFlags = doc.flags.neptunium;

        const detailHeader = el("div", null, "np-detail-header");
        const icon = /** @type {HTMLImageElement} */ (el("img", null, "np-detail-img"));
        icon.src = doc.img;
        icon.alt = doc.name;
        icon.draggable = true;
        icon.ondragstart = event => {
          const dragData = buildNeptuniumDragData({
            prop: "spell",
            key: npFlags.key,
            uuid: buildVirtualCompendiumUuid("spell", npFlags.key),
            snapshotId: resolvedSnapshotId,
          });
          event?.dataTransfer?.setData("text/plain", JSON.stringify(dragData));
        };
        const titleBlock = el("div", null, "np-detail-title-block");
        const titleH2 = el("h2", doc.name, "np-detail-title");
        const subtitle = el("p", npFlags.englishName && npFlags.englishName !== doc.name
          ? npFlags.englishName
          : `${resolveSource(npFlags.source).abbreviation} · ${levelLabel(doc.system.level)}`, "np-detail-subtitle");
        titleBlock.append(titleH2, subtitle);
        detailHeader.append(icon, titleBlock);

        const pills = el("div", null, "np-pills");
        pills.append(
          createSourceBadge(npFlags.source, {
            library: npFlags.library,
            page: doc.system.source.page,
            variant: "pill",
          }),
          el("span", editionLabel(npFlags.rulesEdition), `np-pill np-edition-${npFlags.rulesEdition}`),
          el("span", pairingLabel(npFlags.pairingStatus), `np-pill np-pairing-${npFlags.pairingStatus}`),
          el("span", t(`Automation.${npFlags.automationSource}`), "np-pill np-pill-auto"),
          el("span", levelLabel(doc.system.level), "np-pill"),
          el("span", schoolLabel(allEntries.find(e => e.key === npFlags.key)?.school ?? doc.system.school), "np-pill"),
        );

        const controls = el("div", null, "np-import-controls");

        const nameModeLabel = el("label", t("Controls.NameMode"), "np-control-label");
        const nameModeSel = /** @type {HTMLSelectElement} */ (el("select", null, "np-select"));
        fillSelect(nameModeSel, t("NameMode.zh"), [
          { value: "bilingual", label: t("NameMode.bilingual") },
          { value: "en", label: t("NameMode.en") },
        ], nameMode === "zh" ? "" : nameMode);
        nameModeSel.firstElementChild?.setAttribute("value", "zh");
        nameModeSel.value = nameMode;
        nameModeSel.onchange = () => {
          nameMode = /** @type {SpellDisplayNameMode} */ (nameModeSel.value || "zh");
          void loadPreview(npFlags.key);
        };
        nameModeLabel.append(nameModeSel);

        const descLangLabel = el("label", t("Controls.DescriptionLanguage"), "np-control-label");
        const descLangSel = /** @type {HTMLSelectElement} */ (el("select", null, "np-select"));
        fillSelect(descLangSel, t("DescLang.zh"), [
          { value: "en", label: t("DescLang.en") },
          { value: "bilingual", label: t("DescLang.bilingual") },
        ], descLang === "zh" ? "" : descLang);
        descLangSel.firstElementChild?.setAttribute("value", "zh");
        descLangSel.value = descLang;
        descLangSel.onchange = () => {
          descLang = /** @type {SpellDescriptionLanguage} */ (descLangSel.value || "zh");
          void loadPreview(npFlags.key);
        };
        descLangLabel.append(descLangSel);

        /** @type {ImportTargetDescriptor[]} */
        const targets = importer.listImportTargets();
        const targetLabel = el("label", t("Controls.Target"), "np-control-label");
        const targetSel = /** @type {HTMLSelectElement} */ (el("select", null, "np-select np-target-select"));
        for (const tgt of targets) {
          const opt = /** @type {HTMLOptionElement} */ (el("option", tgt.label));
          opt.value = tgt.id;
          targetSel.append(opt);
        }
        targetLabel.append(targetSel);

        const importBtn = /** @type {HTMLButtonElement} */ (el("button", t("Actions.Import"), "np-btn np-btn-primary"));
        importBtn.type = "button";
        importBtn.disabled = targets.length === 0 || busy;
        importBtn.onclick = async () => {
          if (busy || !previewResult) return;
          busy = true;
          importBtn.disabled = true;
          errorLine.hidden = true;
          try {
            await importer.importSpellData(previewResult.document, targetSel.value);
            const okMsg = tf("Notice.Imported", { name: previewResult.document.name });
            statusBanner = okMsg;
            notify("info", okMsg);
          } catch (error) {
            const msg = error instanceof Error ? error.message : String(error);
            globalError = msg;
            notify("error", msg);
          } finally {
            busy = false;
            renderAll();
          }
        };

        controls.append(nameModeLabel, descLangLabel, targetLabel, importBtn);
        detailPane.append(detailHeader, pills, controls);

        if (previewResult.degraded || previewResult.warnings.length > 0) {
          const warnBox = el("div", null, "np-warning-box");
          warnBox.append(el("strong", t(previewResult.degraded ? "Warning.DegradedTitle" : "Warning.NotesTitle")));
          const ul = el("ul");
          for (const msg of previewResult.warnings) {
            ul.append(el("li", msg));
          }
          if (previewResult.warnings.length === 0) {
            ul.append(el("li", npFlags.degradationReasons.join(", ")));
          }
          warnBox.append(ul);
          detailPane.append(warnBox);
        }

        const propsGrid = el("dl", null, "np-props-grid");
        const addProp = (/** @type {string} */ k, /** @type {string} */ v) => {
          propsGrid.append(el("dt", k), el("dd", v || "-"));
        };
        const actLabel = [
          doc.system.activation.value ?? "",
          doc.system.activation.type,
          doc.system.activation.condition ? `(${doc.system.activation.condition})` : "",
        ].filter(Boolean).join(" ");
        addProp(t("Field.CastingTime"), actLabel);

        const rangeLabel = doc.system.range.special
          || [doc.system.range.value, doc.system.range.units].filter(Boolean).join(" ");
        addProp(t("Field.Range"), rangeLabel);

        const durLabel = doc.system.duration.special
          || [doc.system.duration.value, doc.system.duration.units].filter(Boolean).join(" ");
        addProp(t("Field.Duration"), durLabel);

        const compText = [
          doc.system.properties.join(", "),
          doc.system.materials.value ? `(${doc.system.materials.value})` : "",
        ].filter(Boolean).join(" ");
        addProp(t("Field.Components"), compText);

        const actCount = Object.keys(doc.system.activities).length;
        const effCount = doc.effects.length;
        addProp(
          t("Field.Automation"),
          tf("Field.AutomationSummary", {
            source: t(`Automation.${npFlags.automationSource}`),
            activities: actCount,
            effects: effCount,
          }),
        );
        detailPane.append(propsGrid);

        const descSection = el("div", null, "np-description");
        // HTML returned by renderSpellDescription has all untrusted text escaped via escapeHtml().
        descSection.innerHTML = doc.system.description.value || `<p class="np-muted">-</p>`;
        detailPane.append(descSection);
      };

      const renderSpellsList = () => {
        filteredEntries = filterSpellIndex(allEntries, filterState, { sourceCatalog });
        const totalPages = Math.max(1, Math.ceil(filteredEntries.length / PAGE_SIZE));
        page = Math.max(0, Math.min(page, totalPages - 1));

        countSummary.textContent = tf("Filter.CountSummary", {
          shown: filteredEntries.length,
          total: allEntries.length,
        });

        listContainer.replaceChildren();
        const slice = filteredEntries.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);

        if (slice.length === 0) {
          const emptyMsg = !resolvedSnapshotId
            ? t("Snapshot.None")
            : allEntries.length === 0 && !globalError
              ? t("Browser.NoSpellsInSnapshot")
              : t("Browser.NoMatches");
          listContainer.append(el("p", emptyMsg, "np-muted np-list-empty"));
        } else {
          for (const entry of slice) {
            const rowBtn = /** @type {HTMLButtonElement} */ (el("button", null, "np-row"));
            rowBtn.type = "button";
            rowBtn.dataset.spellKey = entry.key;
            rowBtn.setAttribute("aria-pressed", String(entry.key === selectedKey));
            rowBtn.draggable = true;
            rowBtn.ondragstart = event => {
              const dragData = buildNeptuniumDragData({
                prop: "spell",
                key: entry.key,
                uuid: buildVirtualCompendiumUuid("spell", entry.key),
                snapshotId: resolvedSnapshotId,
              });
              event?.dataTransfer?.setData("text/plain", JSON.stringify(dragData));
            };

            const rowHead = el("span", null, "np-row-head");
            const title = el("strong", entry.chineseName || entry.englishName || entry.key, "np-row-title");
            const sourceBadge = createSourceBadge(entry.source, { library: entry.library, variant: "row" });
            rowHead.append(title, sourceBadge);
            const meta = el("span", [
              levelLabel(entry.level),
              schoolLabel(entry.school),
              editionLabel(entry.rulesEdition),
            ].join(" · "), "np-row-meta");
            rowBtn.append(rowHead, meta);
            rowBtn.onclick = () => {
              selectedKey = entry.key;
              void loadPreview(entry.key);
              for (const child of listContainer.children) {
                if (child instanceof HTMLElement && child.dataset.spellKey) {
                  child.setAttribute("aria-pressed", String(child.dataset.spellKey === entry.key));
                }
              }
            };
            listContainer.append(rowBtn);
          }
        }

        prevBtn.disabled = page === 0;
        nextBtn.disabled = (page + 1) >= totalPages;
        pageLabel.textContent = `${page + 1} / ${totalPages}`;
      };

      const renderAll = () => {
        const showBabeleTab = Boolean(getUser()?.isGM) && Boolean(babelePackManager);
        if (!showBabeleTab && activeTab === "babele") {
          activeTab = "spells";
          this._activeTab = "spells";
        }
        babeleTabBtn.hidden = !showBabeleTab;

        spellsTabBtn.setAttribute("aria-selected", String(activeTab === "spells"));
        monstersTabBtn.setAttribute("aria-selected", String(activeTab === "monsters"));
        snapshotsTabBtn.setAttribute("aria-selected", String(activeTab === "snapshots"));
        babeleTabBtn.setAttribute("aria-selected", String(activeTab === "babele"));
        spellsView.hidden = activeTab !== "spells";
        monsterTab.element.hidden = activeTab !== "monsters";
        snapshotsTab.element.hidden = activeTab !== "snapshots";
        babeleTab.element.hidden = !showBabeleTab || activeTab !== "babele";

        activeBadge.textContent = resolvedSnapshotId
          ? tf("Snapshot.ActiveLabel", { id: resolvedSnapshotId })
          : t("Snapshot.None");

        if (statusBanner) {
          statusLine.textContent = statusBanner;
          statusLine.hidden = false;
        } else {
          statusLine.hidden = true;
        }

        if (globalError) {
          errorLine.textContent = globalError;
          errorLine.hidden = false;
        } else {
          errorLine.hidden = true;
        }

        renderSpellsList();
        renderDetail();
        monsterTab.render();
        snapshotsTab.setState({ registryState, resolvedSnapshotId });
        snapshotsTab.render();
        babeleTab.setSnapshotId(resolvedSnapshotId);
        if (showBabeleTab && activeTab === "babele") {
          babeleTab.render();
        }
      };

      /**
       * Fetch and render preview conversion for one selected spell key on demand.
       * @param {string} key
       */
      const loadPreview = async key => {
        const currentSeq = ++previewSeq;
        previewLoading = true;
        previewError = null;
        renderDetail();
        try {
          const entry = allEntries.find(e => e.key === key) ?? null;
          const { record } = await importer.loadRecordForKey(key, entry);
          const result = await importer.prepareSpellDocument(record, {
            snapshotId: resolvedSnapshotId ?? undefined,
            nameMode,
            descriptionLanguage: descLang,
          });
          if (currentSeq !== previewSeq) return;
          previewResult = result;
        } catch (error) {
          if (currentSeq !== previewSeq) return;
          previewResult = null;
          previewError = error instanceof Error ? error.message : String(error);
        } finally {
          if (currentSeq === previewSeq) {
            previewLoading = false;
            renderDetail();
          }
        }
      };

      const loadAll = async () => {
        const currentLoadSeq = ++loadSeq;
        globalError = null;
        const settings = getSettings();
        const nextRegistry = await snapshotClient.fetchRegistry(settings.snapshotStorePath);
        const ctx = await importer.resolveActiveContext();
        if (currentLoadSeq !== loadSeq) return;

        registryState = nextRegistry;
        resolvedSnapshotId = ctx.snapshotId;
        activeManifest = null;
        allEntries = [];
        sourceCatalog = createSourceCatalogLookup([]);
        /** @type {import('../../../types/snapshot.d.ts').MonsterIndexEntry[]} */
        let monsterEntries = [];
        previewResult = null;
        previewError = null;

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
            activeManifest = manifest;
            allEntries = entries;
            monsterEntries = mEntries;
            sourceCatalog = createSourceCatalogLookup(sourceEntries);
          } catch (error) {
            if (currentLoadSeq !== loadSeq) return;
            globalError = error instanceof Error ? error.message : String(error);
          }
        }

        const pendingFocus = this._pendingFocus;
        this._pendingFocus = null;
        const deferMonsterAutoPreview = pendingFocus?.tab === "monsters" && Boolean(pendingFocus.key);

        populateFacets();
        monsterTab.setEntries(monsterEntries, activeTab === "monsters" && !deferMonsterAutoPreview);

        /** @param {string} key */
        const focusSpellKey = async key => {
          if (!key || !allEntries.some(e => e.key === key)) return false;
          let currentFiltered = filterSpellIndex(allEntries, filterState, { sourceCatalog });
          if (!currentFiltered.some(e => e.key === key)) {
            filterState.text = "";
            filterState.level = null;
            filterState.school = null;
            filterState.source = null;
            filterState.rulesEdition = null;
            filterState.library = null;
            filterState.pairingStatus = null;
            searchInput.value = "";
            levelSelect.value = "";
            schoolSelect.value = "";
            editionSelect.value = "";
            sourceSelect.value = "";
            librarySelect.value = "";
            pairingSelect.value = "";
            currentFiltered = filterSpellIndex(allEntries, filterState, { sourceCatalog });
          }
          const idx = currentFiltered.findIndex(e => e.key === key);
          if (idx < 0) return false;
          page = Math.floor(idx / PAGE_SIZE);
          selectedKey = key;
          renderAll();
          await loadPreview(key);
          return true;
        };

        this._focusEntryFn = async (tab, key) => {
          activeTab = tab;
          this._activeTab = tab;
          this._pendingFocus = null;
          if (tab === "spells") {
            await focusSpellKey(key);
          } else if (tab === "monsters") {
            renderAll();
            await monsterTab.focusKey(key);
          } else {
            renderAll();
          }
        };

        renderAll();

        if (activeTab === "babele" && Boolean(getUser()?.isGM) && Boolean(babelePackManager)) {
          await babeleTab.onActivate();
        } else if (pendingFocus?.tab === "spells" && allEntries.some(e => e.key === pendingFocus.key)) {
          activeTab = "spells";
          this._activeTab = "spells";
          await focusSpellKey(pendingFocus.key);
        } else if (pendingFocus?.tab === "monsters" && monsterEntries.some(e => e.key === pendingFocus.key)) {
          activeTab = "monsters";
          this._activeTab = "monsters";
          renderAll();
          await monsterTab.focusKey(pendingFocus.key);
        } else if (selectedKey && allEntries.some(e => e.key === selectedKey)) {
          if (activeTab === "spells") {
            await loadPreview(selectedKey);
          }
        } else if (filteredEntries.length > 0 && !selectedKey && activeTab === "spells") {
          selectedKey = filteredEntries[0].key;
          renderSpellsList();
          await loadPreview(selectedKey);
        }
      };

      this._setTabFn = tab => {
        activeTab = tab;
        this._activeTab = tab;
        renderAll();
        if (tab === "monsters") {
          void monsterTab.onActivate();
        } else if (tab === "babele" && Boolean(getUser()?.isGM) && Boolean(babelePackManager)) {
          void babeleTab.onActivate();
        } else if (tab === "spells" && !selectedKey && filteredEntries.length > 0) {
          selectedKey = filteredEntries[0].key;
          renderSpellsList();
          void loadPreview(selectedKey);
        }
      };

      spellsTabBtn.onclick = () => this._setTabFn("spells");
      monstersTabBtn.onclick = () => this._setTabFn("monsters");
      snapshotsTabBtn.onclick = () => this._setTabFn("snapshots");
      babeleTabBtn.onclick = () => this._setTabFn("babele");
      refreshBtn.onclick = () => {
        snapshotClient.clearCache();
        statusBanner = null;
        void loadAll();
      };

      searchInput.oninput = () => {
        filterState.text = searchInput.value;
        page = 0;
        renderAll();
      };
      levelSelect.onchange = () => {
        filterState.level = levelSelect.value === "" ? null : Number(levelSelect.value);
        page = 0;
        renderAll();
      };
      schoolSelect.onchange = () => {
        filterState.school = schoolSelect.value || null;
        page = 0;
        renderAll();
      };
      editionSelect.onchange = () => {
        filterState.rulesEdition = /** @type {SpellIndexFilter["rulesEdition"]} */ (editionSelect.value || null);
        page = 0;
        renderAll();
      };
      sourceSelect.onchange = () => {
        filterState.source = sourceSelect.value || null;
        page = 0;
        renderAll();
      };
      librarySelect.onchange = () => {
        filterState.library = /** @type {SpellIndexFilter["library"]} */ (librarySelect.value || null);
        page = 0;
        renderAll();
      };
      pairingSelect.onchange = () => {
        filterState.pairingStatus = /** @type {SpellIndexFilter["pairingStatus"]} */ (pairingSelect.value || null);
        page = 0;
        renderAll();
      };

      prevBtn.onclick = () => {
        if (page > 0) {
          page -= 1;
          renderSpellsList();
        }
      };
      nextBtn.onclick = () => {
        page += 1;
        renderSpellsList();
      };

      if (this._changeHookId !== null) {
        Hooks.off("neptuniumSnapshotChanged", this._changeHookId);
      }
      this._changeHookId = Hooks.on("neptuniumSnapshotChanged", () => {
        void loadAll();
      });

      await loadAll();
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
     * @param {import('fvtt-types/utils').DeepPartial<foundry.applications.api.ApplicationV2.RenderOptions>} [options]
     * @returns {Promise<void>}
     */
    async _onClose(options = {}) {
      this._setTabFn = tab => {
        this._activeTab = tab;
      };
      this._focusEntryFn = async (tab, key) => {
        this._activeTab = tab;
        if (tab === "spells" || tab === "monsters") {
          this._pendingFocus = { tab, key };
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
