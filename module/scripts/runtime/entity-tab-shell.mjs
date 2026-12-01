// @ts-check

import { buildNeptuniumDragData, buildVirtualCompendiumUuid } from "../domain/ecosystem.mjs";

/** @typedef {import('../../../types/fiveetools.d.ts').EntityType} EntityType */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').ImportTargetDescriptor} ImportTargetDescriptor */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellDescriptionLanguage} SpellDescriptionLanguage */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellDisplayNameMode} SpellDisplayNameMode */

export const ENTITY_PAGE_SIZE = 50;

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

/**
 * Build the shared NameMode / DescriptionLanguage / Target / Import control bar for entity detail panes.
 * @param {{
 *   el: (tag: string, text?: string | null, cls?: string | null) => HTMLElement,
 *   fillSelect: (selectEl: HTMLSelectElement, allLabel: string, items: Array<{ value: string, label: string, title?: string }>, currentValue: string) => void,
 *   t: (suffix: string) => string,
 *   targets: ImportTargetDescriptor[],
 *   importButtonLabel: string,
 *   getNameMode: () => SpellDisplayNameMode,
 *   setNameMode: (mode: SpellDisplayNameMode) => void,
 *   getDescLang: () => SpellDescriptionLanguage,
 *   setDescLang: (lang: SpellDescriptionLanguage) => void,
 *   onPreviewOptionChange: () => void,
 *   getBusy: () => boolean,
 *   setBusy: (busy: boolean) => void,
 *   setGlobalError: (msg: string | null) => void,
 *   setStatusBanner: (msg: string | null) => void,
 *   notify: (level: "info" | "warn" | "error", msg: string) => void,
 *   onMutationComplete: () => void,
 *   runImport: (targetId: string) => Promise<string>,
 * }} options
 * @returns {HTMLElement}
 */
export function buildEntityImportControls(options) {
  const {
    el,
    fillSelect,
    t,
    targets,
    importButtonLabel,
    getNameMode,
    setNameMode,
    getDescLang,
    setDescLang,
    onPreviewOptionChange,
    getBusy,
    setBusy,
    setGlobalError,
    setStatusBanner,
    notify,
    onMutationComplete,
    runImport,
  } = options;

  const controls = el("div", null, "np-import-controls");

  const nameModeLabel = el("label", t("Controls.NameMode"), "np-control-label");
  const nameModeSel = /** @type {HTMLSelectElement} */ (el("select", null, "np-select"));
  const currentNameMode = getNameMode();
  fillSelect(nameModeSel, t("NameMode.zh"), [
    { value: "bilingual", label: t("NameMode.bilingual") },
    { value: "en", label: t("NameMode.en") },
  ], currentNameMode === "zh" ? "" : currentNameMode);
  nameModeSel.firstElementChild?.setAttribute("value", "zh");
  nameModeSel.value = currentNameMode;
  nameModeSel.onchange = () => {
    setNameMode(/** @type {SpellDisplayNameMode} */ (nameModeSel.value || "zh"));
    onPreviewOptionChange();
  };
  nameModeLabel.append(nameModeSel);

  const descLangLabel = el("label", t("Controls.DescriptionLanguage"), "np-control-label");
  const descLangSel = /** @type {HTMLSelectElement} */ (el("select", null, "np-select"));
  const currentDescLang = getDescLang();
  fillSelect(descLangSel, t("DescLang.zh"), [
    { value: "en", label: t("DescLang.en") },
    { value: "bilingual", label: t("DescLang.bilingual") },
  ], currentDescLang === "zh" ? "" : currentDescLang);
  descLangSel.firstElementChild?.setAttribute("value", "zh");
  descLangSel.value = currentDescLang;
  descLangSel.onchange = () => {
    setDescLang(/** @type {SpellDescriptionLanguage} */ (descLangSel.value || "zh"));
    onPreviewOptionChange();
  };
  descLangLabel.append(descLangSel);

  const targetLabel = el("label", t("Controls.Target"), "np-control-label");
  const targetSel = /** @type {HTMLSelectElement} */ (el("select", null, "np-select np-target-select"));
  for (const tgt of targets) {
    const opt = /** @type {HTMLOptionElement} */ (el("option", tgt.label));
    opt.value = tgt.id;
    targetSel.append(opt);
  }
  targetLabel.append(targetSel);

  const importBtn = /** @type {HTMLButtonElement} */ (el("button", importButtonLabel, "np-btn np-btn-primary"));
  importBtn.type = "button";
  importBtn.disabled = targets.length === 0 || getBusy();
  importBtn.onclick = async () => {
    if (getBusy()) return;
    setBusy(true);
    importBtn.disabled = true;
    setGlobalError(null);
    try {
      const okMsg = await runImport(targetSel.value);
      setStatusBanner(okMsg);
      notify("info", okMsg);
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      setGlobalError(msg);
      notify("error", msg);
    } finally {
      setBusy(false);
      onMutationComplete();
    }
  };

  controls.append(nameModeLabel, descLangLabel, targetLabel, importBtn);
  return controls;
}

/**
 * Build a warning callout box when conversion produced warnings or degraded automation.
 * @param {(tag: string, text?: string | null, cls?: string | null) => HTMLElement} el
 * @param {(suffix: string) => string} t
 * @param {{ degraded: boolean, warnings: readonly string[] }} previewResult
 * @param {readonly string[]} [fallbackReasons]
 * @returns {HTMLElement | null}
 */
export function buildConversionWarningBox(el, t, previewResult, fallbackReasons = []) {
  if (!previewResult.degraded && previewResult.warnings.length === 0) return null;
  const warnBox = el("div", null, "np-warning-box");
  warnBox.append(el("strong", t(previewResult.degraded ? "Warning.DegradedTitle" : "Warning.NotesTitle")));
  const ul = el("ul");
  for (const msg of previewResult.warnings) {
    ul.append(el("li", msg));
  }
  if (previewResult.warnings.length === 0 && fallbackReasons.length > 0) {
    ul.append(el("li", fallbackReasons.join(", ")));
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
  } = config;

  /** @type {TEntry[]} */
  let allEntries = [];
  /** @type {TEntry[]} */
  let filteredEntries = [];
  /** @type {string | null} */
  let selectedKey = null;
  /** @type {TPreview | null} */
  let previewResult = null;
  /** @type {string | null} */
  let previewError = null;
  let previewLoading = false;
  let previewSeq = 0;
  let page = 0;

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
   * Fetch and render preview conversion for one selected entity key on demand.
   * @param {string} key
   */
  const loadPreview = async key => {
    const currentSeq = ++previewSeq;
    previewLoading = true;
    previewError = null;
    renderDetail();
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
        previewLoading = false;
        renderDetail();
      }
    }
  };

  const renderDetail = () => {
    detailPane.replaceChildren();
    renderDetailImpl(detailPane, {
      allEntries,
      previewResult,
      previewError,
      previewLoading,
      loadPreview,
    });
  };

  /**
   * Select a row key, refresh list pressed states, and start loading its preview.
   * @param {string} key
   */
  const selectEntry = key => {
    selectedKey = key;
    renderList();
    void loadPreview(key);
  };

  const renderList = () => {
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

    listContainer.replaceChildren();
    if (shouldSkipListRows?.()) return;

    const slice = filteredEntries.slice(page * ENTITY_PAGE_SIZE, (page + 1) * ENTITY_PAGE_SIZE);
    if (slice.length === 0) {
      renderEmptyList(listContainer, { allEntries, filteredEntries });
      return;
    }

    for (const entry of slice) {
      listContainer.append(renderRow(entry, { selectedKey, selectEntry }));
    }
  };

  prevBtn.onclick = () => {
    if (page > 0) {
      page -= 1;
      renderList();
    }
  };
  nextBtn.onclick = () => {
    page += 1;
    renderList();
  };

  const render = () => {
    renderList();
    renderDetail();
  };

  return {
    element: view,
    /**
     * Replace snapshot index entries and refresh filter facets and list/detail views.
     * @param {TEntry[]} entries
     */
    setEntries(entries) {
      allEntries = Array.isArray(entries) ? entries : [];
      if (selectedKey && !allEntries.some(e => e.key === selectedKey)) {
        selectedKey = null;
      }
      previewResult = null;
      previewError = null;
      populateFacets(allEntries);
      render();
    },
    /**
     * Ensure the active tab has a valid preview loaded (either current selection or first row).
     * @returns {Promise<void>}
     */
    async onActivate() {
      if (selectedKey && allEntries.some(e => e.key === selectedKey)) {
        if (!previewResult || previewResult.document.flags.neptunium.key !== selectedKey) {
          await loadPreview(selectedKey);
        }
        return;
      }
      if (filteredEntries.length > 0) {
        selectedKey = filteredEntries[0].key;
        renderList();
        await loadPreview(selectedKey);
      }
    },
    /**
     * Jump to a specific key, resetting conflicting filters if necessary, and load its preview.
     * @param {string} key
     * @returns {Promise<boolean>}
     */
    async focusKey(key) {
      if (!key || !allEntries.some(e => e.key === key)) return false;
      let currentFiltered = filterEntries(allEntries);
      if (!currentFiltered.some(e => e.key === key)) {
        resetFilters();
        currentFiltered = filterEntries(allEntries);
      }
      const idx = currentFiltered.findIndex(e => e.key === key);
      if (idx < 0) return false;
      page = Math.floor(idx / ENTITY_PAGE_SIZE);
      selectedKey = key;
      render();
      await loadPreview(key);
      return true;
    },
    onFilterChange() {
      page = 0;
      render();
    },
    loadPreview,
    render,
  };
}
