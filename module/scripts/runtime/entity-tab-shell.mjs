// @ts-check

import { formatExternalSourceShortLabel } from "../domain/external-automation.mjs";
import { buildNeptuniumDragData, buildVirtualCompendiumUuid } from "../domain/ecosystem.mjs";
import { getEntryRowTitle } from "../domain/index-sort.mjs";
import { LIBRARY_KINDS, PAIRING_STATUSES, RULES_EDITIONS } from "./browser-ui-state.mjs";
import { createPageNavigator } from "./page-navigator.mjs";
import { readScrollTop, writeScrollTop } from "./runtime-utils.mjs";

/** @typedef {import('../../../types/fiveetools.d.ts').EntityType} EntityType */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').BrowserBusyControls} BrowserBusyControls */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').BrowserBusyState} BrowserBusyState */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').BrowserFeedback} BrowserFeedback */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').HtmlEnricher} HtmlEnricher */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').RichHtmlSetter} RichHtmlSetter */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').CheckboxFacetDescriptor} CheckboxFacetDescriptor */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').CommonIndexFacets} CommonIndexFacets */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').EntityRowDescription} EntityRowDescription */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').EntityFilterState} EntityFilterState */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').FacetOption} FacetOption */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').FacetValue} FacetValue */
/**
 * @template TFacets
 * @typedef {import('../../../types/foundry-dnd5e.d.ts').FacetDescriptor<TFacets>} FacetDescriptor
 */
/**
 * @template TFacets
 * @typedef {import('../../../types/foundry-dnd5e.d.ts').SelectFacetDescriptor<TFacets>} SelectFacetDescriptor
 */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').ConversionNotice} ConversionNotice */
/** @typedef {import('../../../types/correspondence.d.ts').DeliverySummary} DeliverySummary */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').ImportTargetDescriptor} ImportTargetDescriptor */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').ItemImportOptions} ItemImportOptions */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellDescriptionLanguage} SpellDescriptionLanguage */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellDisplayNameMode} SpellDisplayNameMode */
/** @typedef {(prop: EntityType, key: string, snapshotId?: string | null) => { uuid: string, document?: unknown } | null} FindExistingWorldDocument */

export const ENTITY_PAGE_SIZE = 50;

/** Keys a focused listbox row swallows without acting, so Foundry keybindings (canvas pan, pause) stay idle. */
const LISTBOX_INERT_KEYS = new Set(["ArrowLeft", "ArrowRight", " "]);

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
 *   findExistingWorldDocument?: FindExistingWorldDocument | null,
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
 * Build an import-bar `<label>` whose caption stays on one line next to the control appended after it.
 * @param {(tag: string, text?: string | null, cls?: string | null) => HTMLElement} el
 * @param {string} caption
 * @returns {HTMLElement}
 */
function buildControlLabel(el, caption) {
  const label = el("label", null, "np-control-label");
  label.append(el("span", caption, "np-control-label-text"));
  return label;
}

/** Match the destination that the import select will actually display.
 * @param {ImportTargetDescriptor[]} targets @param {string | null | undefined} preferred */
export function selectedImportTargetId(targets, preferred) {
  return targets.find(target => target.id === preferred)?.id ?? targets[0]?.id;
}

/**
 * Build the shared NameMode / DescriptionLanguage / Target / Import control bar for entity detail panes.
 * Tabs return it from `renderDocument`; the shell appends it last so it stays pinned to the pane bottom.
 * `importBusyControls` belongs to the tab's detail pane: each new bar replaces the previous bar's binding, and an
 * action started anywhere in the browser disables the import button currently shown.
 * @param {{
 *   el: (tag: string, text?: string | null, cls?: string | null) => HTMLElement,
 *   t: (suffix: string) => string,
 *   tf: (suffix: string, data: Record<string, unknown>) => string,
 *   targets: ImportTargetDescriptor[],
 *   noTargetsHint: string,
 *   importButtonLabel: string,
 *   delivery?: DeliverySummary | null,
 *   getNameMode: () => SpellDisplayNameMode,
 *   setNameMode: (mode: SpellDisplayNameMode) => void,
 *   getDescLang: () => SpellDescriptionLanguage,
 *   setDescLang: (lang: SpellDescriptionLanguage) => void,
 *   getTargetId?: (() => string | null) | null,
 *   setTargetId?: ((targetId: string) => void) | null,
 *   onPreviewOptionChange: () => void,
 *   busy: BrowserBusyState,
 *   importBusyControls: BrowserBusyControls,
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
    noTargetsHint,
    importButtonLabel,
    delivery = null,
    getNameMode,
    setNameMode,
    getDescLang,
    setDescLang,
    getTargetId = null,
    setTargetId = null,
    onPreviewOptionChange,
    busy,
    importBusyControls,
    feedback,
    onMutationComplete,
    runImport,
  } = options;

  const controls = el("div", null, "np-import-controls");

  const nameModeLabel = buildControlLabel(el, t("Controls.NameMode"));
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

  const descLangLabel = buildControlLabel(el, t("Controls.DescriptionLanguage"));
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

  // Without a destination the bar explains why instead of showing an empty target list and a dead button.
  if (targets.length === 0) {
    importBusyControls.reset();
    controls.append(nameModeLabel, descLangLabel, el("p", noTargetsHint, "np-import-unavailable"));
    return controls;
  }

  const targetLabel = buildControlLabel(el, t("Controls.Target"));
  const targetSel = buildOptionSelect(
    el,
    "np-select np-target-select",
    targets.map(target => ({ value: target.id, label: target.label })),
    selectedImportTargetId(targets, getTargetId?.()),
  );
  targetSel.onchange = () => {
    setTargetId?.(targetSel.value);
    if (delivery) onPreviewOptionChange();
  };
  targetLabel.append(targetSel);

  /** @type {HTMLElement | null} */
  let externalToggleLabel = null;
  /** @type {() => boolean | undefined} */
  let readPreferExternalOverride = () => undefined;
  const externalAutomation = delivery?.externalAutomation;
  const pending = delivery?.externalHandoverStatus === "pending";
  if (externalAutomation && (pending || delivery?.externalHandoverStatus === "available")) {
    const toggleLabel = el("label", null, "np-control-label np-external-toggle");
    const toggleInput = /** @type {HTMLInputElement} */ (el("input"));
    toggleInput.type = "checkbox";
    toggleInput.checked = false;
    const preferredLabel = formatExternalSourceShortLabel(externalAutomation.preferredSource) || "CPR";
    const toggleText = pending
      ? tf("ExternalAutomation.KeepBase", { source: preferredLabel })
      : tf("ExternalAutomation.UseExternal", { source: preferredLabel });
    toggleLabel.append(toggleInput, el("span", toggleText));
    externalToggleLabel = toggleLabel;
    readPreferExternalOverride = () => (
      pending
        ? (toggleInput.checked ? false : undefined)
        : (toggleInput.checked ? true : undefined)
    );
  }

  const importBtn = /** @type {HTMLButtonElement} */ (el("button", importButtonLabel, "np-btn np-btn-primary"));
  importBtn.type = "button";
  importBusyControls.reset();
  importBusyControls.bind(importBtn);
  importBtn.onclick = async () => {
    if (busy.active) return;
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
      feedback.failure(tf("Error.ImportFailed", { message: error instanceof Error ? error.message : String(error) }));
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
 * Parse a non-negative integer facet value such as a spell or feature level.
 * @param {string} raw
 * @returns {number | null}
 */
export function parseIntegerFacet(raw) {
  return /^\d+$/.test(raw) ? Number(raw) : null;
}

/**
 * Read the filter value a select facet keeps for a `<select>` value or a persisted value. Empty values mean
 * "all"; values the facet's `parse` rejects become `null` as well.
 * @param {SelectFacetDescriptor<any>} facet
 * @param {unknown} raw
 * @returns {string | number | null}
 */
function parseSelectFacet(facet, raw) {
  const text = typeof raw === "string"
    ? raw.trim()
    : (typeof raw === "number" && Number.isFinite(raw) ? String(raw) : "");
  if (!text) return null;
  return facet.parse ? facet.parse(text) : text;
}

/**
 * @param {FacetValue | undefined} value
 * @returns {string}
 */
function formatSelectFacetValue(value) {
  return value === null || value === undefined || typeof value === "boolean" ? "" : String(value);
}

/**
 * Build the rules edition, source, library, and pairing facets that every entity tab shares, in filter-bar order.
 * They narrow by provenance rather than by rules content, so they sit behind the More Filters disclosure.
 * @param {{
 *   t: (suffix: string) => string,
 *   editionLabel: (edition: string) => string,
 *   libraryLabel: (library: string) => string,
 *   pairingLabel: (status: string) => string,
 *   buildSourceSelectItems: (sources: readonly string[]) => FacetOption[],
 * }} labels
 * @returns {Array<SelectFacetDescriptor<CommonIndexFacets>>}
 */
export function createCommonFacets({ t, editionLabel, libraryLabel, pairingLabel, buildSourceSelectItems }) {
  return [
    {
      kind: "select",
      key: "rulesEdition",
      group: "more",
      allLabel: t("Filter.EditionAll"),
      options: facets => facets.editions.map(edition => ({ value: edition, label: editionLabel(edition) })),
      parse: raw => (RULES_EDITIONS.has(raw) ? raw : null),
    },
    {
      kind: "select",
      key: "source",
      group: "more",
      allLabel: t("Filter.SourceAll"),
      options: facets => buildSourceSelectItems(facets.sources),
    },
    {
      kind: "select",
      key: "library",
      group: "more",
      allLabel: t("Filter.LibraryAll"),
      options: facets => facets.libraries.map(library => ({ value: library, label: libraryLabel(library) })),
      parse: raw => (LIBRARY_KINDS.has(raw) ? raw : null),
    },
    {
      kind: "select",
      key: "pairingStatus",
      group: "more",
      allLabel: t("Filter.PairingAll"),
      options: facets => facets.pairingStatuses.map(status => ({ value: status, label: pairingLabel(status) })),
      parse: raw => (PAIRING_STATUSES.has(raw) ? raw : null),
    },
  ];
}

/**
 * Texts for the list and detail states the shell renders before a document is loaded.
 * @typedef {{
 *   loading: string,
 *   select: string,
 *   emptySnapshot: string,
 *   noMatches: string,
 * }} EntityTabStateMessages
 */

/**
 * Create a reusable master-detail browser tab shell: a filter bar generated from declarative facet
 * descriptors, a paginated rail of rows built around one "Chinese name · English name" title, race-safe
 * async preview loading, the detail state ladder (no snapshot / index loading / empty snapshot / preview
 * loading / preview error / nothing selected), and cross-filter `focusKey` navigation. Tabs describe their
 * facets and row extras and render a loaded document.
 *
 * The selection stays inside the filtered results: a filter change that removes the selected entry selects
 * the first result instead, and a change that leaves no results clears the selection.
 *
 * The list is a single-select listbox with one tab stop (roving `tabindex`): arrow keys, Home / End, and
 * PageUp / PageDown move the selection across pages and focus the new row. Below the list, the page navigator
 * turns pages or jumps to a typed page without moving the selection. Search waits while an IME
 * composition is running and filters once it ends.
 *
 * The filter bar keeps search, `primary` facets, and sort in one row; `more` facets sit behind a More Filters
 * disclosure whose toggle counts the active ones and whose open state persists with the view state, and Clear
 * Filters resets search and every facet. Tab-specific
 * toolbar actions (such as the GM spell review controls) follow Clear Filters in the same row. The import
 * bar that `renderDocument` returns is appended last so it can stay pinned to the bottom of the detail pane.
 *
 * @template {{ key: string, chineseName?: string | null, englishName?: string | null, pairingStatus?: string, source: string, library: string }} TEntry
 * @template TPreview
 * @template {CommonIndexFacets} TFacets
 * @param {{
 *   el: (tag: string, text?: string | null, cls?: string | null) => HTMLElement,
 *   t: (suffix: string) => string,
 *   tf: (suffix: string, data: Record<string, unknown>) => string,
 *   viewClass: string,
 *   detailAriaLabel: string,
 *   listAriaLabel: string,
 *   countSummaryKey: string,
 *   searchPlaceholder: string,
 *   facets: ReadonlyArray<FacetDescriptor<TFacets>>,
 *   extractFacets: (allEntries: TEntry[]) => TFacets,
 *   sortControl: HTMLElement,
 *   toolbarActions?: readonly HTMLElement[],
 *   filterEntries: (allEntries: TEntry[], filters: EntityFilterState) => TEntry[],
 *   messages: () => EntityTabStateMessages,
 *   getSnapshotId: () => string | null,
 *   getLoadError: () => string | null,
 *   isIndexLoading?: () => boolean,
 *   isGM: () => boolean,
 *   openSnapshotsTab: () => void,
 *   describeRow: (entry: TEntry) => EntityRowDescription,
 *   createSourceBadge: (rawSource: string, options?: { library?: string, variant?: "row" | "pill" }) => HTMLElement,
 *   findExistingWorldDocument?: FindExistingWorldDocument | null,
 *   enrichHtml?: HtmlEnricher | null,
 *   fetchPreview: (key: string, entry: TEntry | null) => Promise<TPreview>,
 *   renderDocument: (detailPane: HTMLElement, previewResult: TPreview, state: {
 *     allEntries: TEntry[],
 *     loadPreview: (key: string) => Promise<void>,
 *     setRichHtml: RichHtmlSetter,
 *   }) => HTMLElement | null,
 *   initialState?: {
 *     filters?: object | null,
 *     selectedKey?: string | null,
 *     page?: number,
 *     listScrollTop?: number,
 *     detailScrollTop?: number,
 *     moreFiltersOpen?: boolean,
 *   } | null,
 *   onStateChange?: ((viewState: {
 *     selectedKey: string | null,
 *     page: number,
 *     listScrollTop: number,
 *     detailScrollTop: number,
 *     moreFiltersOpen: boolean,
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
    listAriaLabel,
    countSummaryKey,
    searchPlaceholder,
    facets,
    extractFacets,
    sortControl,
    toolbarActions = [],
    filterEntries: filterEntriesImpl,
    messages,
    getSnapshotId,
    getLoadError,
    isIndexLoading = () => false,
    isGM,
    openSnapshotsTab,
    describeRow,
    createSourceBadge,
    findExistingWorldDocument = null,
    enrichHtml = null,
    fetchPreview,
    renderDocument,
    initialState = null,
    onStateChange = null,
  } = config;

  const initialFilters = /** @type {Record<string, unknown>} */ (initialState?.filters ?? {});
  /** @type {EntityFilterState} */
  const filters = { text: typeof initialFilters.text === "string" ? initialFilters.text : "" };
  for (const facet of facets) {
    filters[facet.key] = facet.kind === "checkbox"
      ? initialFilters[facet.key] === true
      : parseSelectFacet(facet, initialFilters[facet.key]);
  }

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
  let previewKey = null;
  /** @type {string | null} */
  let previewError = null;
  let previewLoading = false;
  let previewSeq = 0;
  /**
   * Enriched HTML of the loaded preview keyed by its converted HTML, so detail re-renders stay synchronous.
   * Replaced with each newly loaded preview.
   * @type {Map<string, Promise<string>>}
   */
  let richHtmlCache = new Map();
  /** @type {Map<string, string>} */
  let richHtmlResolved = new Map();
  /**
   * Converted HTML each node was last asked to show; the browser normalizes `innerHTML`, so it cannot be compared.
   * @type {WeakMap<HTMLElement, string>}
   */
  const richHtmlSource = new WeakMap();

  /** @type {RichHtmlSetter} */
  const setRichHtml = (node, html) => {
    const resolved = richHtmlResolved.get(html);
    richHtmlSource.set(node, html);
    node.innerHTML = resolved ?? html;
    if (resolved !== undefined || !enrichHtml || !html) return;
    const resolvedMap = richHtmlResolved;
    let pending = richHtmlCache.get(html);
    if (!pending) {
      pending = enrichHtml(html).then(
        enriched => {
          resolvedMap.set(html, enriched);
          return enriched;
        },
        error => {
          console.warn("neptunium | Failed to enrich preview HTML:", error);
          resolvedMap.set(html, html);
          return html;
        },
      );
      richHtmlCache.set(html, pending);
    }
    void pending.then(enriched => {
      // Skip nodes a later render or preview has already replaced.
      if (resolvedMap === richHtmlResolved && richHtmlSource.get(node) === html) node.innerHTML = enriched;
    });
  };
  let page = typeof initialState?.page === "number" && Number.isInteger(initialState.page) && initialState.page >= 0
    ? initialState.page
    : 0;
  /** @type {Map<string, HTMLElement>} */
  const renderedRowByKey = new Map();
  /** @type {TEntry[] | null} */
  let renderedEntriesRef = null;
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

  const filterEntries = () => {
    const visibleFilters = { ...filters };
    for (const facet of facets) if (facet.isVisible && !facet.isVisible()) delete visibleFilters[facet.key];
    return filterEntriesImpl(allEntries, visibleFilters);
  };

  const view = el("section", null, `np-view ${viewClass}`);
  const filterBar = el("div", null, "np-filter-bar");
  const searchInput = /** @type {HTMLInputElement} */ (el("input", null, "np-search"));
  searchInput.type = "search";
  searchInput.placeholder = searchPlaceholder;
  searchInput.setAttribute("aria-label", searchPlaceholder);
  searchInput.value = filters.text;

  /** @type {Array<{ facet: SelectFacetDescriptor<TFacets>, select: HTMLSelectElement }>} */
  const selectControls = [];
  /** @type {Array<{ facet: CheckboxFacetDescriptor, input: HTMLInputElement }>} */
  const checkboxControls = [];
  /** @type {Array<{ facet: FacetDescriptor<TFacets>, element: HTMLElement }>} */
  const facetElements = [];
  for (const facet of facets) {
    if (facet.kind === "checkbox") {
      const label = el("label", null, "np-checkbox-label");
      const input = /** @type {HTMLInputElement} */ (el("input"));
      input.type = "checkbox";
      input.dataset.facet = facet.key;
      input.checked = filters[facet.key] === true;
      input.onchange = () => {
        filters[facet.key] = input.checked;
        applyFilterChange();
      };
      label.append(input, el("span", facet.label));
      checkboxControls.push({ facet, input });
      facetElements.push({ facet, element: label });
    } else {
      const select = /** @type {HTMLSelectElement} */ (el("select", null, "np-select"));
      select.dataset.facet = facet.key;
      select.setAttribute("aria-label", facet.allLabel);
      select.onchange = () => {
        filters[facet.key] = parseSelectFacet(facet, select.value);
        applyFilterChange();
      };
      selectControls.push({ facet, select });
      facetElements.push({ facet, element: select });
    }
  }

  const countSummary = el("span", "", "np-count-summary");
  const moreFiltersId = `${viewClass}-more-filters`;
  const moreToggle = /** @type {HTMLButtonElement} */ (
    el("button", t("Filter.MoreFilters"), "np-btn np-btn-secondary np-filter-more-toggle")
  );
  moreToggle.type = "button";
  moreToggle.setAttribute("aria-controls", moreFiltersId);
  const clearButton = /** @type {HTMLButtonElement} */ (
    el("button", t("Filter.Clear"), "np-btn np-btn-secondary np-filter-clear")
  );
  clearButton.type = "button";
  const filterRow = el("div", null, "np-filter-row");
  const moreRow = el("div", null, "np-filter-more");
  moreRow.id = moreFiltersId;
  const isMoreFacet = (/** @type {FacetDescriptor<TFacets>} */ facet) => facet.group === "more";
  filterRow.append(
    searchInput,
    ...facetElements.filter(control => !isMoreFacet(control.facet)).map(control => control.element),
    sortControl,
    moreToggle,
    clearButton,
    ...toolbarActions,
    countSummary,
  );
  moreRow.append(...facetElements.filter(control => isMoreFacet(control.facet)).map(control => control.element));
  filterBar.append(filterRow, moreRow);
  let moreFiltersOpen = initialState?.moreFiltersOpen === true;

  const splitBody = el("div", null, "np-split");
  const rail = el("aside", null, "np-rail");
  const listContainer = el("div", null, "np-list");
  listContainer.setAttribute("aria-label", listAriaLabel);
  const pageNavigator = createPageNavigator({
    el,
    t,
    tf,
    onPageChange: nextPage => {
      hasPendingInitialScroll = false;
      page = nextPage;
      renderList({ resetScroll: true });
      emitStateChange();
    },
  });
  rail.append(listContainer, pageNavigator.element);

  const detailPane = el("section", null, "np-detail");
  detailPane.setAttribute("aria-label", detailAriaLabel);

  splitBody.append(rail, detailPane);
  view.append(filterBar, splitBody);

  /**
   * Rebuild every select facet's options from the loaded entries. With entries loaded, a stored value the
   * snapshot no longer offers falls back to "all" so a stale persisted filter cannot hide every row.
   */
  const populateFacets = () => {
    const facetValues = extractFacets(allEntries);
    for (const { facet, select } of selectControls) {
      const options = facet.options(facetValues);
      select.replaceChildren();
      const allOption = /** @type {HTMLOptionElement} */ (el("option", facet.allLabel));
      allOption.value = "";
      select.append(allOption);
      for (const option of options) {
        const optionEl = /** @type {HTMLOptionElement} */ (el("option", option.label));
        optionEl.value = option.value;
        if (option.title) optionEl.title = option.title;
        select.append(optionEl);
      }
      const current = formatSelectFacetValue(filters[facet.key]);
      select.value = options.some(option => option.value === current) ? current : "";
      if (allEntries.length > 0 && (!facet.isVisible || facet.isVisible())) {
        filters[facet.key] = parseSelectFacet(facet, select.value);
      }
    }
  };

  /** @param {FacetDescriptor<TFacets>} facet */
  const isFacetVisible = facet => (facet.isVisible ? facet.isVisible() : true);

  /** @param {FacetDescriptor<TFacets>} facet */
  const isFacetActive = facet => (facet.kind === "checkbox" ? filters[facet.key] === true : filters[facet.key] !== null);

  const syncFacetVisibility = () => {
    for (const { facet, element } of facetElements) {
      element.hidden = !isFacetVisible(facet);
    }
  };

  /**
   * Refresh the disclosure (hidden with no applicable "more" facet, labelled with the active count)
   * and enable Clear Filters only while search or a visible facet narrows the list.
   */
  const syncFilterControls = () => {
    const visibleFacets = facets.filter(isFacetVisible);
    const visibleMore = visibleFacets.filter(isMoreFacet);
    const activeMore = visibleMore.filter(isFacetActive).length;
    moreToggle.hidden = visibleMore.length === 0;
    moreToggle.textContent = activeMore > 0
      ? tf("Filter.MoreFiltersActive", { count: activeMore })
      : t("Filter.MoreFilters");
    moreToggle.setAttribute("aria-expanded", String(moreFiltersOpen));
    moreRow.hidden = !moreFiltersOpen || visibleMore.length === 0;
    clearButton.disabled = !filters.text.trim() && !visibleFacets.some(isFacetActive);
  };

  /** Clear the search text and every facet without re-rendering. */
  const resetFilters = () => {
    filters.text = "";
    searchInput.value = "";
    for (const { facet, select } of selectControls) {
      filters[facet.key] = null;
      select.value = "";
    }
    for (const { facet, input } of checkboxControls) {
      filters[facet.key] = false;
      input.checked = false;
    }
  };

  /**
   * Synchronize option state on rendered rows without recreating DOM nodes: `aria-selected`, the position
   * within all filtered results, and the single tab stop, which sits on the selected row when it is on this
   * page and on the first row otherwise.
   */
  const syncSelectionState = () => {
    const firstKey = renderedRowByKey.keys().next().value ?? null;
    const tabStopKey = selectedKey && renderedRowByKey.has(selectedKey) ? selectedKey : firstKey;
    let position = page * ENTITY_PAGE_SIZE;
    for (const [key, rowEl] of renderedRowByKey.entries()) {
      position += 1;
      rowEl.setAttribute("aria-selected", String(key === selectedKey));
      rowEl.setAttribute("tabindex", key === tabStopKey ? "0" : "-1");
      rowEl.setAttribute("aria-posinset", String(position));
      rowEl.setAttribute("aria-setsize", String(filteredEntries.length));
    }
  };

  /**
   * Snapshot the current selection, page, scroll offsets, and More Filters state whether active or hidden.
   * @returns {{ selectedKey: string | null, page: number, listScrollTop: number, detailScrollTop: number, moreFiltersOpen: boolean }}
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
      moreFiltersOpen,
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
      previewKey = key;
      richHtmlCache = new Map();
      richHtmlResolved = new Map();
    } catch (error) {
      if (currentSeq !== previewSeq) return;
      previewResult = null;
      previewError = tf("Error.PreviewFailed", { message: error instanceof Error ? error.message : String(error) });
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
   * Missing-snapshot state: a GM gets a button to the Snapshots tab, a player gets an explanation.
   * @returns {HTMLElement}
   */
  const buildMissingSnapshotState = () => {
    const gm = isGM();
    const empty = el("div", null, "np-empty-state");
    empty.append(
      el("h3", t("Snapshot.MissingTitle")),
      el("p", t(gm ? "Snapshot.MissingBodyGM" : "Snapshot.MissingBodyPlayer")),
    );
    if (gm) {
      const openSnapshotsBtn = /** @type {HTMLButtonElement} */ (
        el("button", t("Snapshot.OpenTabButton"), "np-btn np-btn-primary np-open-snapshots-btn")
      );
      openSnapshotsBtn.type = "button";
      openSnapshotsBtn.onclick = () => openSnapshotsTab();
      empty.append(openSnapshotsBtn);
    }
    return empty;
  };

  /**
   * Render the detail state ladder, ending with the tab's document view once a preview is loaded.
   */
  const renderDetailContent = () => {
    if (!getSnapshotId()) {
      detailPane.append(buildMissingSnapshotState());
      return;
    }
    const text = messages();
    if (isIndexLoading()) {
      detailPane.append(el("p", text.loading, "np-muted"));
    } else if (allEntries.length === 0 && !getLoadError()) {
      detailPane.append(el("p", text.emptySnapshot, "np-muted"));
    } else if (previewLoading) {
      detailPane.append(el("p", text.loading, "np-muted"));
    } else if (previewError) {
      detailPane.append(el("p", previewError, "np-error-inline"));
    } else if (!previewResult) {
      detailPane.append(el("p", text.select, "np-muted"));
    } else {
      const importBar = renderDocument(detailPane, previewResult, { allEntries, loadPreview, setRichHtml });
      if (importBar) detailPane.append(importBar);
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
    renderDetailContent();
    renderedDetailKey = !previewLoading && !previewError && previewResult
      ? previewKey
      : null;
    writeScrollTop(detailPane, targetScroll);
  };

  /**
   * Explain an empty list: no snapshot, index loading, empty snapshot, or no filter matches.
   * @returns {string}
   */
  const describeEmptyList = () => {
    if (!getSnapshotId()) return t("Snapshot.None");
    const text = messages();
    if (isIndexLoading()) return text.loading;
    if (allEntries.length === 0 && !getLoadError()) return text.emptySnapshot;
    return text.noMatches;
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
      || (!previewLoading && (!previewResult || Boolean(previewError) || previewKey !== key))
    ) {
      void loadPreview(key, { resetDetailScroll: changed });
    }
    emitStateChange();
  };

  /**
   * Build one list row: the shared title, the tab's badges, the source badge, and the tab's meta line.
   * The title shows the English name after the Chinese name only when the two differ.
   * @param {TEntry} entry
   * @returns {HTMLElement}
   */
  const buildRow = entry => {
    const description = describeRow(entry);
    const row = /** @type {HTMLButtonElement} */ (el("button", null, "np-row"));
    row.type = "button";
    row.dataset.key = entry.key;
    row.setAttribute("role", "option");
    if (!description.catalogOnly) attachEntityDragPayload(row, { prop: description.prop, key: entry.key, getSnapshotId, findExistingWorldDocument });

    const { name, englishName } = getEntryRowTitle(entry);
    const title = el("strong", null, "np-row-title");
    title.append(entry.chineseName || entry.englishName ? name : tf("Browser.CanonicalKey", { key: entry.key }));
    if (englishName) title.append(el("span", ` · ${englishName}`, "np-row-title-english"));
    const head = el("span", null, "np-row-head");
    head.append(
      title,
      ...(entry.pairingStatus ? [el("span", t(`Pairing.${entry.pairingStatus}`), `np-pill np-pairing-${entry.pairingStatus}`)] : []),
      ...(description.badges ?? []),
      createSourceBadge(entry.source, { library: entry.library, variant: "row" }),
    );
    row.append(head, el("span", description.meta, "np-row-meta"));
    row.onclick = () => selectEntry(entry.key);
    return row;
  };

  /**
   * @param {{ preserveScroll?: boolean, resetScroll?: boolean }} [options]
   */
  const renderList = (options = {}) => {
    syncFilterControls();
    filteredEntries = filterEntries();
    const totalPages = Math.max(1, Math.ceil(filteredEntries.length / ENTITY_PAGE_SIZE));
    page = Math.max(0, Math.min(page, totalPages - 1));

    countSummary.textContent = tf(countSummaryKey, {
      shown: filteredEntries.length,
      total: allEntries.length,
    });
    pageNavigator.update(page, totalPages);

    const slice = filteredEntries.slice(page * ENTITY_PAGE_SIZE, (page + 1) * ENTITY_PAGE_SIZE);
    const prevKeys = renderedSliceKeys;
    const canReuse = slice.length > 0
      && renderedEntriesRef === allEntries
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

    if (slice.length === 0) {
      renderedEntriesRef = null;
      renderedSliceKeys = null;
      listContainer.removeAttribute("role");
      listContainer.append(el("p", describeEmptyList(), "np-muted np-list-empty"));
      writeScrollTop(listContainer, 0);
      if (!hasPendingInitialScroll) {
        savedListScrollTop = 0;
      }
      return;
    }

    for (const entry of slice) {
      const rowEl = buildRow(entry);
      renderedRowByKey.set(entry.key, rowEl);
      listContainer.append(rowEl);
    }
    renderedEntriesRef = allEntries;
    renderedSliceKeys = slice.map(e => e.key);
    listContainer.setAttribute("role", "listbox");
    syncSelectionState();

    if (options.resetScroll) {
      writeScrollTop(listContainer, 0);
      savedListScrollTop = 0;
    } else if (hasPendingInitialScroll && savedListScrollTop > 0) {
      writeScrollTop(listContainer, savedListScrollTop);
    } else if (options.preserveScroll) {
      writeScrollTop(listContainer, prevScrollTop);
    }
  };

  /**
   * Drop the selection and any preview, cancelling a preview still loading, and show the unselected state.
   */
  const clearSelection = () => {
    selectedKey = null;
    previewSeq += 1;
    previewLoading = false;
    previewResult = null;
    previewError = null;
    savedDetailScrollTop = 0;
    syncSelectionState();
    renderDetail({ scrollTop: 0 });
  };

  /**
   * Keep the selection inside the filtered results once entries are loaded: a selection the filters removed
   * (or no selection) moves to the first result, and empty results clear it.
   * @returns {boolean} Whether the selection changed; the change already re-rendered the detail pane.
   */
  const reconcileSelection = () => {
    if (allEntries.length === 0) return false;
    if (selectedKey && filteredEntries.some(e => e.key === selectedKey)) return false;
    if (filteredEntries.length > 0) {
      selectEntry(filteredEntries[0].key);
    } else if (selectedKey || previewResult || previewError || previewLoading) {
      clearSelection();
      emitStateChange();
    } else {
      return false;
    }
    return true;
  };

  /** Re-filter from page one after a search, facet, or sort change. */
  function applyFilterChange() {
    hasPendingInitialScroll = false;
    page = 0;
    renderList({ resetScroll: true });
    if (reconcileSelection()) return;
    renderDetail({ preserveScroll: true });
    emitStateChange();
  }

  /** Filter by the search box text unless it already matches the filter state. */
  const applySearchText = () => {
    if (searchInput.value === filters.text) return;
    filters.text = searchInput.value;
    applyFilterChange();
  };

  // IME composition (e.g. Chinese pinyin) emits input events for intermediate text; filter once it commits.
  let composing = false;
  searchInput.addEventListener("compositionstart", () => {
    composing = true;
  });
  searchInput.addEventListener("compositionend", () => {
    composing = false;
    applySearchText();
  });
  searchInput.oninput = event => {
    if (composing || /** @type {InputEvent | undefined} */ (event)?.isComposing) return;
    applySearchText();
  };

  /**
   * Select the filtered result at `index`, turning to its page when needed, and move focus to its row so the
   * list's single tab stop follows the selection.
   * @param {number} index
   */
  const moveSelectionTo = index => {
    const entry = filteredEntries[index];
    if (!entry) return;
    const targetPage = Math.floor(index / ENTITY_PAGE_SIZE);
    if (targetPage !== page) {
      hasPendingInitialScroll = false;
      page = targetPage;
      renderList({ resetScroll: true });
    }
    selectEntry(entry.key);
    const row = renderedRowByKey.get(entry.key);
    row?.focus?.();
    row?.scrollIntoView?.({ block: "nearest" });
  };

  /**
   * Listbox keys: Up / Down step one row, PageUp / PageDown step one page, Home / End jump to the first or
   * last result; all of them cross page boundaries. Steps start from the focused row, or from the selection
   * when focus is elsewhere. Handled keys stop here so Foundry's canvas keybindings do not also act on them;
   * Left / Right and Space have no listbox action but stop as well, so they cannot pan the canvas or pause the game.
   * @param {KeyboardEvent} event
   */
  listContainer.onkeydown = event => {
    if (event.altKey || event.ctrlKey || event.metaKey || filteredEntries.length === 0) return;
    const focusedKey = /** @type {HTMLElement | null} */ (event.target)?.dataset?.key;
    const currentKey = focusedKey && renderedRowByKey.has(focusedKey) ? focusedKey : selectedKey;
    const current = filteredEntries.findIndex(e => e.key === currentKey);
    const last = filteredEntries.length - 1;
    const pageStart = page * ENTITY_PAGE_SIZE;
    /** @type {Record<string, () => number>} */
    const targets = {
      ArrowDown: () => (current < 0 ? pageStart : current + 1),
      ArrowUp: () => (current < 0 ? pageStart : current - 1),
      PageDown: () => (current < 0 ? pageStart : current + ENTITY_PAGE_SIZE),
      PageUp: () => (current < 0 ? pageStart : current - ENTITY_PAGE_SIZE),
      Home: () => 0,
      End: () => last,
    };
    const target = Object.hasOwn(targets, event.key) ? targets[event.key] : null;
    if (!target) {
      if (LISTBOX_INERT_KEYS.has(event.key)) event.stopPropagation();
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    moveSelectionTo(Math.max(0, Math.min(last, target())));
  };

  moreToggle.onclick = () => {
    moreFiltersOpen = !moreFiltersOpen;
    syncFilterControls();
    emitStateChange();
  };

  clearButton.onclick = () => {
    resetFilters();
    applyFilterChange();
    searchInput.focus?.();
  };

  const render = () => {
    syncFacetVisibility();
    renderList({ preserveScroll: true });
    renderDetail({ preserveScroll: true });
  };

  syncFacetVisibility();
  syncFilterControls();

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
      renderedSliceKeys = null;
      renderedDetailKey = null;
      if (!options.preserveSelection && !hasPendingInitialScroll && !hasPendingInitialDetailScroll) {
        savedListScrollTop = 0;
        savedDetailScrollTop = 0;
      }
      populateFacets();
      syncFacetVisibility();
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
      if (selectedKey && filteredEntries.some(e => e.key === selectedKey)) {
        if (!previewResult || previewKey !== selectedKey) {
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
      } else if (selectedKey && allEntries.length > 0) {
        clearSelection();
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
      let currentFiltered = filterEntries();
      let filtersReset = false;
      if (!currentFiltered.some(e => e.key === key)) {
        resetFilters();
        filtersReset = true;
        currentFiltered = filterEntries();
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
    onFilterChange: applyFilterChange,
    resetFilters,
    /**
     * Index entries currently loaded into the tab.
     * @returns {TEntry[]}
     */
    getEntries() {
      return allEntries;
    },
    /**
     * Copy of the current search text and facet values, in the persisted `filters` shape.
     * @returns {EntityFilterState}
     */
    getFilters() {
      return { ...filters };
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
