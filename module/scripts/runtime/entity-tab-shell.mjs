// @ts-check

import { formatExternalSourceShortLabel } from "../domain/cpr-medkit.mjs";
import { buildNeptuniumDragData, buildVirtualCompendiumUuid } from "../domain/ecosystem.mjs";
import { readScrollTop, writeScrollTop } from "./runtime-utils.mjs";

/** @typedef {import('../../../types/fiveetools.d.ts').EntityType} EntityType */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').BrowserBusyState} BrowserBusyState */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').BrowserFeedback} BrowserFeedback */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').ConversionNotice} ConversionNotice */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').ExternalAutomationProbeSummary} ExternalAutomationProbeSummary */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').ImportTargetDescriptor} ImportTargetDescriptor */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').ItemImportOptions} ItemImportOptions */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellDescriptionLanguage} SpellDescriptionLanguage */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellDisplayNameMode} SpellDisplayNameMode */
/** @typedef {{ mount: (button: HTMLButtonElement, targetsAvailable: boolean) => void }} ImportButtonSlot */

export const ENTITY_PAGE_SIZE = 50;

/**
 * Translate a source code through the Neptunium table `NEPTUNIUM.<group>.<code>`,
 * keeping the raw code when the table has no entry (e.g. homebrew codes).
 * @param {(suffix: string) => string} t
 * @param {string} group
 * @param {string | null | undefined} code
 * @returns {string}
 */
export function translateCode(t, group, code) {
  if (!code) return "";
  const suffix = `${group}.${code}`;
  const localized = t(suffix);
  return localized && localized !== `NEPTUNIUM.${suffix}` ? localized : code;
}

/**
 * Bind Foundry drag-and-drop payload serialization onto a list row or detail portrait/icon.
 * @param {HTMLElement} node
 * @param {{
 *   prop: EntityType,
 *   key: string,
 *   getSnapshotId: () => string | null,
 *   findExistingWorldDocument?: ((prop: EntityType, key: string, snapshotId?: string | null) => { uuid: string, document?: unknown } | null) | null,
 * }} options
 */
export function attachEntityDragPayload(node, options) {
  const { prop, key, getSnapshotId, findExistingWorldDocument = null } = options;
  node.draggable = true;
  node.ondragstart = event => {
    const snapId = getSnapshotId();
    const existing = prop === "monster" && typeof findExistingWorldDocument === "function"
      ? findExistingWorldDocument("monster", key, snapId)
      : null;
    const dragData = buildNeptuniumDragData({
      prop,
      key,
      uuid: buildVirtualCompendiumUuid(prop, key),
      snapshotId: snapId,
      existingWorldActorUuid: existing?.uuid ?? null,
    });
    event?.dataTransfer?.setData("text/plain", JSON.stringify(dragData));
  };
}

/** Name display modes offered by the import controls, in menu order. */
const NAME_MODES = /** @type {const} */ (["zh", "bilingual", "en"]);
/** Description languages offered by the import controls, in menu order. */
const DESCRIPTION_LANGUAGES = /** @type {const} */ (["zh", "en", "bilingual"]);

/**
 * Build a `<select>` from a fixed option list. `currentValue` is selected when listed; otherwise the
 * first option stays selected.
 * @param {(tag: string, text?: string | null, cls?: string | null) => HTMLElement} el
 * @param {string} className
 * @param {ReadonlyArray<{ value: string, label: string }>} options
 * @param {string | null | undefined} currentValue
 * @returns {HTMLSelectElement}
 */
function buildOptionSelect(el, className, options, currentValue) {
  const select = /** @type {HTMLSelectElement} */ (el("select", null, className));
  for (const option of options) {
    const optionEl = /** @type {HTMLOptionElement} */ (el("option", option.label));
    optionEl.value = option.value;
    select.append(optionEl);
  }
  if (currentValue && options.some(option => option.value === currentValue)) {
    select.value = currentValue;
  }
  return select;
}

/**
 * Keep the import button currently shown in one tab's detail pane in step with the shared busy flag,
 * so an action started anywhere in the browser disables every tab's import button. Each entity tab
 * owns one slot for its lifetime; re-rendered detail panes replace the mounted button instead of
 * adding subscriptions.
 * @param {BrowserBusyState} busy
 * @returns {ImportButtonSlot}
 */
export function createImportButtonSlot(busy) {
  /** @type {HTMLButtonElement | null} */
  let button = null;
  let hasTargets = false;
  const sync = () => {
    if (button) button.disabled = !hasTargets || busy.active;
  };
  busy.subscribe(sync);
  return {
    mount(nextButton, targetsAvailable) {
      button = nextButton;
      hasTargets = targetsAvailable;
      sync();
    },
  };
}

/**
 * Build the shared NameMode / DescriptionLanguage / Target / Import control bar for entity detail panes.
 * @param {{
 *   el: (tag: string, text?: string | null, cls?: string | null) => HTMLElement,
 *   t: (suffix: string) => string,
 *   tf?: (suffix: string, data: Record<string, unknown>) => string,
 *   targets: ImportTargetDescriptor[],
 *   importButtonLabel: string,
 *   externalAutomation?: ExternalAutomationProbeSummary | null,
 *   preferExternalDefault?: boolean,
 *   getNameMode: () => SpellDisplayNameMode,
 *   setNameMode: (mode: SpellDisplayNameMode) => void,
 *   getDescLang: () => SpellDescriptionLanguage,
 *   setDescLang: (lang: SpellDescriptionLanguage) => void,
 *   getTargetId?: (() => string | null) | null,
 *   setTargetId?: ((targetId: string) => void) | null,
 *   onPreviewOptionChange: () => void,
 *   busy: BrowserBusyState,
 *   importButtonSlot: ImportButtonSlot,
 *   feedback: BrowserFeedback,
 *   onMutationComplete: () => void,
 *   runImport: (targetId: string, importOptions?: ItemImportOptions) => Promise<string>,
 * }} options
 * @returns {HTMLElement}
 */
export function buildEntityImportControls(options) {
  const {
    el,
    t,
    tf,
    targets,
    importButtonLabel,
    externalAutomation = null,
    preferExternalDefault = false,
    getNameMode,
    setNameMode,
    getDescLang,
    setDescLang,
    getTargetId = null,
    setTargetId = null,
    onPreviewOptionChange,
    busy,
    importButtonSlot,
    feedback,
    onMutationComplete,
    runImport,
  } = options;

  const controls = el("div", null, "np-import-controls");

  const nameModeLabel = el("label", t("Controls.NameMode"), "np-control-label");
  const nameModeSel = buildOptionSelect(
    el,
    "np-select",
    NAME_MODES.map(mode => ({ value: mode, label: t(`NameMode.${mode}`) })),
    getNameMode(),
  );
  nameModeSel.onchange = () => {
    const mode = NAME_MODES.find(candidate => candidate === nameModeSel.value);
    if (!mode) return;
    setNameMode(mode);
    onPreviewOptionChange();
  };
  nameModeLabel.append(nameModeSel);

  const descLangLabel = el("label", t("Controls.DescriptionLanguage"), "np-control-label");
  const descLangSel = buildOptionSelect(
    el,
    "np-select",
    DESCRIPTION_LANGUAGES.map(lang => ({ value: lang, label: t(`DescLang.${lang}`) })),
    getDescLang(),
  );
  descLangSel.onchange = () => {
    const lang = DESCRIPTION_LANGUAGES.find(candidate => candidate === descLangSel.value);
    if (!lang) return;
    setDescLang(lang);
    onPreviewOptionChange();
  };
  descLangLabel.append(descLangSel);

  const targetLabel = el("label", t("Controls.Target"), "np-control-label");
  const targetSel = buildOptionSelect(
    el,
    "np-select np-target-select",
    targets.map(target => ({ value: target.id, label: target.label })),
    getTargetId?.(),
  );
  targetSel.onchange = () => {
    setTargetId?.(targetSel.value);
  };
  targetLabel.append(targetSel);

  /** @type {HTMLElement | null} */
  let externalToggleLabel = null;
  /** @type {() => boolean | undefined} */
  let readPreferExternalOverride = () => undefined;
  if (externalAutomation?.available) {
    const toggleLabel = el("label", null, "np-control-label np-external-toggle");
    const toggleInput = /** @type {HTMLInputElement} */ (el("input"));
    toggleInput.type = "checkbox";
    toggleInput.checked = false;
    const preferredLabel = formatExternalSourceShortLabel(externalAutomation.preferredSource) || "CPR";
    const toggleText = preferExternalDefault
      ? t("ExternalAutomation.KeepNeptunium")
      : (typeof tf === "function"
        ? tf("ExternalAutomation.UseExternal", { source: preferredLabel })
        : t("ExternalAutomation.UseExternal"));
    toggleLabel.append(toggleInput, el("span", toggleText));
    externalToggleLabel = toggleLabel;
    readPreferExternalOverride = () => (
      preferExternalDefault
        ? (toggleInput.checked ? false : undefined)
        : (toggleInput.checked ? true : undefined)
    );
  }

  const importBtn = /** @type {HTMLButtonElement} */ (el("button", importButtonLabel, "np-btn np-btn-primary"));
  importBtn.type = "button";
  importButtonSlot.mount(importBtn, targets.length > 0);
  importBtn.onclick = async () => {
    if (busy.active || targets.length === 0) return;
    busy.set(true);
    feedback.clear();
    try {
      const preferExternalAutomation = readPreferExternalOverride();
      const okMsg = await runImport(
        targetSel.value,
        preferExternalAutomation === undefined ? {} : { preferExternalAutomation },
      );
      feedback.success(okMsg);
    } catch (error) {
      feedback.failure(error instanceof Error ? error.message : String(error));
    } finally {
      busy.set(false);
      onMutationComplete();
    }
  };

  controls.append(nameModeLabel, descLangLabel, targetLabel);
  if (externalToggleLabel) controls.append(externalToggleLabel);
  controls.append(importBtn);
  return controls;
}

/**
 * Build a warning callout box when conversion produced notices or degraded automation.
 * Notices render through the shared formatter; degradation reason codes without a matching notice render by code.
 * @param {(tag: string, text?: string | null, cls?: string | null) => HTMLElement} el
 * @param {(suffix: string) => string} t
 * @param {(notice: { code: string, params?: Readonly<Record<string, string | number>> }) => string} formatNotice
 * @param {{ degraded: boolean, warnings: readonly ConversionNotice[] }} previewResult
 * @param {readonly string[]} [degradationReasons]
 * @returns {HTMLElement | null}
 */
export function buildConversionWarningBox(el, t, formatNotice, previewResult, degradationReasons = []) {
  if (!previewResult.degraded && previewResult.warnings.length === 0) return null;
  const warnBox = el("div", null, "np-warning-box");
  warnBox.append(el("strong", t(previewResult.degraded ? "Warning.DegradedTitle" : "Warning.NotesTitle")));
  const ul = el("ul");
  /** @type {Set<string>} */
  const noticeCodes = new Set(previewResult.warnings.map(notice => notice.code));
  for (const notice of previewResult.warnings) {
    ul.append(el("li", formatNotice(notice)));
  }
  for (const reason of degradationReasons) {
    if (!noticeCodes.has(reason)) {
      ul.append(el("li", formatNotice({ code: reason, params: {} })));
    }
  }
  warnBox.append(ul);
  return warnBox;
}

/**
 * Create a reusable master-detail browser tab shell with filter bar, paginated rail,
 * race-safe async preview loading, and cross-filter `focusKey` navigation.
 *
 * @template {{ key: string }} TEntry
 * @template {{ document: { flags: { neptunium: { key: string } } } }} TPreview
 * @param {{
 *   el: (tag: string, text?: string | null, cls?: string | null) => HTMLElement,
 *   t: (suffix: string) => string,
 *   tf: (suffix: string, data: Record<string, unknown>) => string,
 *   viewClass: string,
 *   detailAriaLabel: string,
 *   countSummaryKey: string,
 *   filterControls: HTMLElement[],
 *   populateFacets: (allEntries: TEntry[]) => void,
 *   filterEntries: (allEntries: TEntry[]) => TEntry[],
 *   resetFilters: () => void,
 *   shouldSkipListRows?: () => boolean,
 *   renderEmptyList: (listContainer: HTMLElement, state: { allEntries: TEntry[], filteredEntries: TEntry[] }) => void,
 *   renderRow: (entry: TEntry, state: { selectedKey: string | null, selectEntry: (key: string) => void }) => HTMLElement,
 *   fetchPreview: (key: string, entry: TEntry | null) => Promise<TPreview>,
 *   renderDetail: (detailPane: HTMLElement, state: {
 *     allEntries: TEntry[],
 *     previewResult: TPreview | null,
 *     previewError: string | null,
 *     previewLoading: boolean,
 *     loadPreview: (key: string) => Promise<void>,
 *   }) => void,
 *   initialState?: {
 *     selectedKey?: string | null,
 *     page?: number,
 *     listScrollTop?: number,
 *     detailScrollTop?: number,
 *   } | null,
 *   onStateChange?: ((viewState: {
 *     selectedKey: string | null,
 *     page: number,
 *     listScrollTop: number,
 *     detailScrollTop: number,
 *   }) => void) | null,
 * }} config
 */
export function createEntityTabShell(config) {
  const {
    el,
    t,
    tf,
    viewClass,
    detailAriaLabel,
    countSummaryKey,
    filterControls,
    populateFacets,
    filterEntries,
    resetFilters,
    shouldSkipListRows,
    renderEmptyList,
    renderRow,
    fetchPreview,
    renderDetail: renderDetailImpl,
    initialState = null,
    onStateChange = null,
  } = config;

  /** @type {TEntry[]} */
  let allEntries = [];
  /** @type {TEntry[]} */
  let filteredEntries = [];
  /** @type {string | null} */
  let selectedKey = typeof initialState?.selectedKey === "string" && initialState.selectedKey.trim()
    ? initialState.selectedKey.trim()
    : null;
  /** @type {TPreview | null} */
  let previewResult = null;
  /** @type {string | null} */
  let previewError = null;
  let previewLoading = false;
  let previewSeq = 0;
  let page = typeof initialState?.page === "number" && Number.isInteger(initialState.page) && initialState.page >= 0
    ? initialState.page
    : 0;
  /** @type {Map<string, HTMLElement>} */
  const renderedRowByKey = new Map();
  /** @type {TEntry[] | null} */
  let renderedEntriesRef = null;
  /** @type {boolean | null} */
  let renderedSkipRows = null;
  /** @type {string[] | null} */
  let renderedSliceKeys = null;
  /** @type {string | null} */
  let renderedDetailKey = null;
  let savedListScrollTop = typeof initialState?.listScrollTop === "number"
    && Number.isFinite(initialState.listScrollTop)
    && initialState.listScrollTop >= 0
    ? initialState.listScrollTop
    : 0;
  let savedDetailScrollTop = typeof initialState?.detailScrollTop === "number"
    && Number.isFinite(initialState.detailScrollTop)
    && initialState.detailScrollTop >= 0
    ? initialState.detailScrollTop
    : 0;
  let hasPendingInitialScroll = savedListScrollTop > 0 || savedDetailScrollTop > 0;
  let hasPendingInitialDetailScroll = savedDetailScrollTop > 0;

  const view = el("section", null, `np-view ${viewClass}`);
  const filterBar = el("div", null, "np-filter-bar");
  const countSummary = el("span", "", "np-count-summary");
  filterBar.append(...filterControls, countSummary);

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
  detailPane.setAttribute("aria-label", detailAriaLabel);

  splitBody.append(rail, detailPane);
  view.append(filterBar, splitBody);

  /**
   * Synchronize `aria-pressed` selection state on rendered list rows without recreating DOM nodes.
   */
  const syncSelectionState = () => {
    for (const [key, rowEl] of renderedRowByKey.entries()) {
      rowEl.setAttribute("aria-pressed", String(key === selectedKey));
    }
  };

  /**
   * Snapshot the current selection, page, and scroll offsets cleanly whether active or hidden.
   * @returns {{ selectedKey: string | null, page: number, listScrollTop: number, detailScrollTop: number }}
   */
  const getViewState = () => {
    const liveList = readScrollTop(listContainer);
    const liveDetail = readScrollTop(detailPane);
    const detachedRealDom = typeof view.isConnected === "boolean" && !view.isConnected;
    const useSavedScroll = view.hidden || (hasPendingInitialScroll && (detachedRealDom || (liveList === 0 && liveDetail === 0)));
    return {
      selectedKey,
      page,
      listScrollTop: useSavedScroll ? savedListScrollTop : liveList,
      detailScrollTop: useSavedScroll ? savedDetailScrollTop : liveDetail,
    };
  };

  const emitStateChange = () => {
    onStateChange?.(getViewState());
  };

  /**
   * Fetch and render preview conversion for one selected entity key on demand.
   * @param {string} key
   * @param {{ resetDetailScroll?: boolean, targetDetailScroll?: number }} [options]
   */
  const loadPreview = async (key, options = {}) => {
    const hasExplicitScroll = typeof options.targetDetailScroll === "number" && Number.isFinite(options.targetDetailScroll);
    const shouldReset = !hasExplicitScroll && (Boolean(options.resetDetailScroll) || renderedDetailKey !== key);
    const targetDetailScroll = hasExplicitScroll
      ? Math.max(0, /** @type {number} */ (options.targetDetailScroll))
      : (shouldReset ? 0 : readScrollTop(detailPane));
    savedDetailScrollTop = targetDetailScroll;
    const currentSeq = ++previewSeq;
    previewLoading = true;
    previewError = null;
    renderDetail({ scrollTop: hasExplicitScroll || shouldReset ? 0 : undefined });
    try {
      const entry = allEntries.find(e => e.key === key) ?? null;
      const result = await fetchPreview(key, entry);
      if (currentSeq !== previewSeq) return;
      previewResult = result;
    } catch (error) {
      if (currentSeq !== previewSeq) return;
      previewResult = null;
      previewError = error instanceof Error ? error.message : String(error);
    } finally {
      if (currentSeq === previewSeq) {
        hasPendingInitialDetailScroll = false;
        previewLoading = false;
        renderDetail({ scrollTop: targetDetailScroll });
        savedDetailScrollTop = targetDetailScroll;
      }
    }
  };

  /**
   * @param {{ preserveScroll?: boolean, scrollTop?: number }} [options]
   */
  const renderDetail = (options = {}) => {
    const targetScroll = typeof options.scrollTop === "number"
      ? options.scrollTop
      : (options.preserveScroll ? readScrollTop(detailPane) : 0);
    detailPane.replaceChildren();
    renderDetailImpl(detailPane, {
      allEntries,
      previewResult,
      previewError,
      previewLoading,
      loadPreview,
    });
    renderedDetailKey = !previewLoading && !previewError && previewResult
      ? previewResult.document.flags.neptunium.key
      : null;
    writeScrollTop(detailPane, targetScroll);
  };

  /**
   * Select a row key, refresh list pressed states in place, and start loading its preview when needed.
   * @param {string} key
   */
  const selectEntry = key => {
    hasPendingInitialScroll = false;
    hasPendingInitialDetailScroll = false;
    const changed = key !== selectedKey;
    selectedKey = key;
    if (renderedRowByKey.has(key)) {
      syncSelectionState();
    } else {
      renderList({ preserveScroll: true });
    }
    if (
      changed
      || (!previewLoading && (!previewResult || Boolean(previewError) || previewResult.document.flags.neptunium.key !== key))
    ) {
      void loadPreview(key, { resetDetailScroll: changed });
    }
    emitStateChange();
  };

  /**
   * @param {{ preserveScroll?: boolean, resetScroll?: boolean }} [options]
   */
  const renderList = (options = {}) => {
    filteredEntries = filterEntries(allEntries);
    const totalPages = Math.max(1, Math.ceil(filteredEntries.length / ENTITY_PAGE_SIZE));
    page = Math.max(0, Math.min(page, totalPages - 1));

    countSummary.textContent = tf(countSummaryKey, {
      shown: filteredEntries.length,
      total: allEntries.length,
    });
    pageLabel.textContent = `${page + 1} / ${totalPages}`;
    prevBtn.disabled = page <= 0;
    nextBtn.disabled = page + 1 >= totalPages;

    const skipRows = Boolean(shouldSkipListRows?.());
    const slice = skipRows
      ? []
      : filteredEntries.slice(page * ENTITY_PAGE_SIZE, (page + 1) * ENTITY_PAGE_SIZE);
    const prevKeys = renderedSliceKeys;
    const canReuse = !skipRows
      && slice.length > 0
      && renderedEntriesRef === allEntries
      && renderedSkipRows === skipRows
      && prevKeys !== null
      && prevKeys.length === slice.length
      && slice.every((entry, i) => entry.key === prevKeys[i]);

    if (canReuse) {
      syncSelectionState();
      if (options.resetScroll) {
        writeScrollTop(listContainer, 0);
        savedListScrollTop = 0;
      } else if (hasPendingInitialScroll && savedListScrollTop > 0) {
        writeScrollTop(listContainer, savedListScrollTop);
      }
      return;
    }

    const prevScrollTop = options.preserveScroll && !options.resetScroll
      ? readScrollTop(listContainer)
      : 0;

    renderedRowByKey.clear();
    listContainer.replaceChildren();

    if (skipRows) {
      renderedEntriesRef = allEntries;
      renderedSkipRows = true;
      renderedSliceKeys = [];
      if (options.resetScroll) {
        writeScrollTop(listContainer, 0);
        savedListScrollTop = 0;
      } else if (options.preserveScroll) {
        writeScrollTop(listContainer, prevScrollTop);
      }
      return;
    }

    if (slice.length === 0) {
      renderedEntriesRef = null;
      renderedSkipRows = null;
      renderedSliceKeys = null;
      renderEmptyList(listContainer, { allEntries, filteredEntries });
      writeScrollTop(listContainer, 0);
      if (!hasPendingInitialScroll) {
        savedListScrollTop = 0;
      }
      return;
    }

    for (const entry of slice) {
      const rowEl = renderRow(entry, { selectedKey, selectEntry });
      renderedRowByKey.set(entry.key, rowEl);
      listContainer.append(rowEl);
    }
    renderedEntriesRef = allEntries;
    renderedSkipRows = false;
    renderedSliceKeys = slice.map(e => e.key);

    if (options.resetScroll) {
      writeScrollTop(listContainer, 0);
      savedListScrollTop = 0;
    } else if (hasPendingInitialScroll && savedListScrollTop > 0) {
      writeScrollTop(listContainer, savedListScrollTop);
    } else if (options.preserveScroll) {
      writeScrollTop(listContainer, prevScrollTop);
    }
  };

  prevBtn.onclick = () => {
    if (page > 0) {
      hasPendingInitialScroll = false;
      page -= 1;
      renderList({ resetScroll: true });
      emitStateChange();
    }
  };
  nextBtn.onclick = () => {
    hasPendingInitialScroll = false;
    page += 1;
    renderList({ resetScroll: true });
    emitStateChange();
  };

  const render = () => {
    renderList({ preserveScroll: true });
    renderDetail({ preserveScroll: true });
  };

  return {
    element: view,
    /**
     * Replace snapshot index entries and refresh filter facets and list/detail views.
     * @param {TEntry[]} entries
     * @param {{ preserveSelection?: boolean }} [options]
     */
    setEntries(entries, options = {}) {
      allEntries = Array.isArray(entries) ? entries : [];
      if (!options.preserveSelection) {
        if (selectedKey && !allEntries.some(e => e.key === selectedKey)) {
          selectedKey = null;
        }
      }
      previewResult = null;
      previewError = null;
      renderedRowByKey.clear();
      renderedEntriesRef = null;
      renderedSkipRows = null;
      renderedSliceKeys = null;
      renderedDetailKey = null;
      if (!options.preserveSelection && !hasPendingInitialScroll && !hasPendingInitialDetailScroll) {
        savedListScrollTop = 0;
        savedDetailScrollTop = 0;
      }
      populateFacets(allEntries);
      renderList({ resetScroll: !hasPendingInitialScroll });
      renderDetail({ scrollTop: hasPendingInitialDetailScroll ? savedDetailScrollTop : 0 });
    },
    /**
     * Clear selection, page, and scroll offsets when switching entity subcategories.
     */
    resetViewState() {
      selectedKey = null;
      page = 0;
      savedListScrollTop = 0;
      savedDetailScrollTop = 0;
      hasPendingInitialScroll = false;
      hasPendingInitialDetailScroll = false;
    },
    /**
     * Ensure the active tab has a valid preview loaded (either current selection or first row).
     * @returns {Promise<void>}
     */
    async onActivate() {
      if (selectedKey && allEntries.some(e => e.key === selectedKey)) {
        if (!previewResult || previewResult.document.flags.neptunium.key !== selectedKey) {
          const targetScroll = hasPendingInitialDetailScroll && savedDetailScrollTop > 0
            ? savedDetailScrollTop
            : undefined;
          await loadPreview(selectedKey, {
            resetDetailScroll: targetScroll === undefined,
            ...(targetScroll !== undefined ? { targetDetailScroll: targetScroll } : {}),
          });
        }
        return;
      }
      if (filteredEntries.length > 0) {
        selectedKey = filteredEntries[0].key;
        if (renderedRowByKey.has(selectedKey)) {
          syncSelectionState();
        } else {
          renderList({ preserveScroll: true });
        }
        await loadPreview(selectedKey, { resetDetailScroll: true });
        emitStateChange();
      }
    },
    /**
     * Jump to a specific key, resetting conflicting filters if necessary, and load its preview.
     * @param {string} key
     * @returns {Promise<boolean>}
     */
    async focusKey(key) {
      if (!key || !allEntries.some(e => e.key === key)) return false;
      hasPendingInitialScroll = false;
      hasPendingInitialDetailScroll = false;
      let currentFiltered = filterEntries(allEntries);
      let filtersReset = false;
      if (!currentFiltered.some(e => e.key === key)) {
        resetFilters();
        filtersReset = true;
        currentFiltered = filterEntries(allEntries);
      }
      const idx = currentFiltered.findIndex(e => e.key === key);
      if (idx < 0) return false;
      const nextPage = Math.floor(idx / ENTITY_PAGE_SIZE);
      const pageChanged = filtersReset || nextPage !== page;
      page = nextPage;
      selectedKey = key;
      renderList({ resetScroll: pageChanged, preserveScroll: !pageChanged });
      renderedRowByKey.get(key)?.scrollIntoView?.({ block: "nearest" });
      savedListScrollTop = readScrollTop(listContainer);
      await loadPreview(key, { resetDetailScroll: true });
      emitStateChange();
      return true;
    },
    onFilterChange() {
      hasPendingInitialScroll = false;
      page = 0;
      renderList({ resetScroll: true });
      renderDetail({ preserveScroll: true });
      emitStateChange();
    },
    captureScroll() {
      savedListScrollTop = readScrollTop(listContainer);
      savedDetailScrollTop = readScrollTop(detailPane);
    },
    restoreScroll() {
      hasPendingInitialScroll = false;
      writeScrollTop(listContainer, savedListScrollTop);
      writeScrollTop(detailPane, savedDetailScrollTop);
    },
    invalidateRows() {
      renderedSliceKeys = null;
    },
    refreshList() {
      renderedSliceKeys = null;
      renderList({ preserveScroll: true });
    },
    getViewState,
    loadPreview,
    render,
  };
}
