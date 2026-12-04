// @ts-check

import {
  NEPTUNIUM_MEDKIT_SOURCE,
  formatExternalSourceShortLabel,
  getAppliedMedkitSource,
} from "../domain/cpr-medkit.mjs";
import { SPELL_SCHOOL_MAP } from "../domain/spell-converter.mjs";
import {
  SPELL_SORT_MODES,
  extractSpellFacets,
  filterSpellIndex,
  isSpellSortMode,
  sortSpellIndex,
} from "../domain/spell-index.mjs";
import {
  attachEntityDragPayload,
  buildConversionWarningBox,
  buildEntityImportControls,
  createEntityTabShell,
  translateCode,
} from "./entity-tab-shell.mjs";
import {
  SPELL_REVIEW_SORT_MODES,
  copyOrDownloadReviewReport,
  formatSpellReviewMarkdown,
  getCuratedReviewPreset,
  isSpellReviewSortMode,
  sortSpellEntriesForReview,
  summarizeSpellReviewCounts,
} from "./spell-review.mjs";

/** @typedef {import('./browser-ui-state.mjs').BrowserSpellsTabState} BrowserSpellsTabState */
/** @typedef {import('./spell-review.mjs').SpellReviewOnlySortMode} SpellReviewOnlySortMode */
/** @typedef {import('./spell-review.mjs').SpellReviewRecordMap} SpellReviewRecordMap */
/** @typedef {import('./spell-review.mjs').SpellReviewSortMode} SpellReviewSortMode */
/** @typedef {import('./spell-review.mjs').SpellReviewVerdict} SpellReviewVerdict */

/** @typedef {import('../../../types/fiveetools.d.ts').LibraryKind} LibraryKind */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eLabelResolver} Dnd5eLabelResolver */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').ExternalAutomationProbeSummary} ExternalAutomationProbeSummary */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellDescriptionLanguage} SpellDescriptionLanguage */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellDisplayNameMode} SpellDisplayNameMode */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellImporter} SpellImporter */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellIndexFilter} SpellIndexFilter */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellPreviewResult} SpellPreviewResult */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellSortMode} SpellSortMode */
/** @typedef {import('../../../types/snapshot.d.ts').ResolvedSourceDisplay} ResolvedSourceDisplay */
/** @typedef {import('../../../types/snapshot.d.ts').SourceCatalogEntry} SourceCatalogEntry */
/** @typedef {import('../../../types/snapshot.d.ts').SpellIndexEntry} SpellIndexEntry */

/**
 * Create the interactive controller and DOM subtree for the Neptunium Spells tab.
 * @param {{
 *   el: (tag: string, text?: string | null, cls?: string | null) => HTMLElement,
 *   fillSelect: (selectEl: HTMLSelectElement, allLabel: string, items: Array<{ value: string, label: string, title?: string }>, currentValue: string) => void,
 *   t: (suffix: string) => string,
 *   tf: (suffix: string, data: Record<string, unknown>) => string,
 *   labels: Dnd5eLabelResolver,
 *   formatNotice: (notice: { code: string, params?: Readonly<Record<string, string | number>> }) => string,
 *   editionLabel: (edition: string) => string,
 *   libraryLabel: (library: string) => string,
 *   pairingLabel: (status: string) => string,
 *   getSourceCatalog: () => ReadonlyMap<string, SourceCatalogEntry>,
 *   resolveSource: (rawSource: string, page?: string | number | null) => ResolvedSourceDisplay,
 *   createSourceBadge: (rawSource: string, options?: { library?: LibraryKind | string, page?: string | number | null, variant?: "row" | "pill" }) => HTMLElement,
 *   buildSourceSelectItems: (sources: readonly string[]) => Array<{ value: string, label: string, title?: string }>,
 *   importer: SpellImporter,
 *   findExistingWorldDocument?: ((prop: import('../../../types/fiveetools.d.ts').EntityType, key: string, snapshotId?: string | null) => { uuid: string, document?: unknown } | null) | null,
 *   probeExternalAutomations?: ((docData: unknown) => Promise<ExternalAutomationProbeSummary | null>) | null,
 *   getPreferExternalAutomation?: (() => boolean) | null,
 *   notify: (level: "info" | "warn" | "error", msg: string) => void,
 *   getUser: () => { isGM?: boolean } | null | undefined,
 *   getLang?: () => string,
 *   getReviewMode?: () => boolean,
 *   getReviewRecords?: () => SpellReviewRecordMap,
 *   updateReviewRecord?: (key: string, patch: { verdict?: SpellReviewVerdict | null, note?: string }, options?: { rowsOnly?: boolean }) => void,
 *   openSnapshotsTab: () => void,
 *   getSnapshotId: () => string | null,
 *   getGlobalError: () => string | null,
 *   getNameMode: () => SpellDisplayNameMode,
 *   setNameMode: (mode: SpellDisplayNameMode) => void,
 *   getDescLang: () => SpellDescriptionLanguage,
 *   setDescLang: (lang: SpellDescriptionLanguage) => void,
 *   getTargetId?: (() => string | null) | null,
 *   setTargetId?: ((targetId: string) => void) | null,
 *   getBusy: () => boolean,
 *   setBusy: (busy: boolean) => void,
 *   setStatusBanner: (msg: string | null) => void,
 *   setGlobalError: (msg: string | null) => void,
 *   onMutationComplete: () => void,
 *   initialState?: Partial<BrowserSpellsTabState> | null,
 *   onStateChange?: ((state: BrowserSpellsTabState) => void) | null,
 * }} ctx
 */
export function createSpellsTabController(ctx) {
  const {
    el,
    fillSelect,
    t,
    tf,
    labels,
    formatNotice,
    editionLabel,
    libraryLabel,
    pairingLabel,
    getSourceCatalog,
    resolveSource,
    createSourceBadge,
    buildSourceSelectItems,
    importer,
    findExistingWorldDocument = null,
    probeExternalAutomations = null,
    getPreferExternalAutomation = null,
    getLang = () => "en",
    getReviewMode = () => false,
    getReviewRecords = () => /** @type {SpellReviewRecordMap} */ ({}),
    updateReviewRecord = null,
    notify,
    initialState = null,
    onStateChange = null,
  } = ctx;

  /** @type {SpellIndexEntry[]} */
  let currentEntries = [];
  /** @type {SpellSortMode} */
  let generalSortMode = isSpellSortMode(initialState?.sortMode) ? initialState.sortMode : "default";
  /** @type {SpellReviewOnlySortMode | SpellSortMode} */
  let reviewSortMode = (
    isSpellReviewSortMode(initialState?.reviewSortMode)
    || isSpellSortMode(initialState?.reviewSortMode)
  )
    ? initialState.reviewSortMode
    : "curated";

  const initFilters = initialState?.filters ?? {};
  /** @type {SpellIndexFilter} */
  const filterState = {
    text: typeof initFilters.text === "string" ? initFilters.text : "",
    level: typeof initFilters.level === "number" && Number.isInteger(initFilters.level) ? initFilters.level : null,
    school: initFilters.school ?? null,
    source: initFilters.source ?? null,
    rulesEdition: initFilters.rulesEdition ?? null,
    library: initFilters.library ?? null,
    pairingStatus: initFilters.pairingStatus ?? null,
  };

  const searchInput = /** @type {HTMLInputElement} */ (el("input", null, "np-search"));
  searchInput.type = "search";
  searchInput.placeholder = t("Filter.SearchPlaceholder");
  searchInput.setAttribute("aria-label", t("Filter.SearchPlaceholder"));
  searchInput.value = filterState.text ?? "";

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

  const sortSelect = /** @type {HTMLSelectElement} */ (el("select", null, "np-select np-sort-select"));
  sortSelect.setAttribute("aria-label", t("Filter.SortLabel"));

  /**
   * Populate sort dropdown options cleanly for normal browsing or Review Mode.
   * @param {boolean} [reviewEnabled]
   */
  const rebuildSortOptions = (reviewEnabled = getReviewMode()) => {
    sortSelect.replaceChildren();
    if (reviewEnabled) {
      const reviewGroup = /** @type {HTMLOptGroupElement} */ (el("optgroup"));
      reviewGroup.label = t("Review.SortLabel");
      reviewGroup.setAttribute("label", t("Review.SortLabel"));
      for (const mode of SPELL_REVIEW_SORT_MODES) {
        const opt = /** @type {HTMLOptionElement} */ (el("option", t(`Review.Sort.${mode}`)));
        opt.value = mode;
        reviewGroup.append(opt);
      }

      const generalGroup = /** @type {HTMLOptGroupElement} */ (el("optgroup"));
      generalGroup.label = t("Filter.SortGroupGeneral");
      generalGroup.setAttribute("label", t("Filter.SortGroupGeneral"));
      for (const mode of SPELL_SORT_MODES) {
        const opt = /** @type {HTMLOptionElement} */ (el("option", t(`Sort.Spell.${mode}`)));
        opt.value = mode;
        generalGroup.append(opt);
      }

      sortSelect.append(reviewGroup, generalGroup);
      sortSelect.value = reviewSortMode;
    } else {
      for (const mode of SPELL_SORT_MODES) {
        const opt = /** @type {HTMLOptionElement} */ (el("option", t(`Sort.Spell.${mode}`)));
        opt.value = mode;
        sortSelect.append(opt);
      }
      sortSelect.value = generalSortMode;
    }
  };
  rebuildSortOptions();

  const isZhUi = () => {
    const lang = getLang().toLowerCase();
    return lang === "cn" || lang.startsWith("zh");
  };

  const levelLabel = (/** @type {number} */ lvl) => (lvl === 0 ? t("Spell.Cantrip") : tf("Spell.LevelN", { level: lvl }));

  const schoolLabel = (/** @type {string} */ rawCode) => {
    const mapped = SPELL_SCHOOL_MAP[rawCode.trim().toUpperCase()];
    const localized = mapped ? translateCode(t, "School", mapped) : "";
    return localized && localized !== mapped ? localized : (rawCode || "-");
  };

  /** @type {ReturnType<typeof createEntityTabShell<SpellIndexEntry, SpellPreviewResult>>} */
  const shell = createEntityTabShell({
    el,
    t,
    tf,
    viewClass: "np-spells-view",
    detailAriaLabel: t("Browser.DetailLabel"),
    countSummaryKey: "Filter.CountSummary",
    filterControls: [
      searchInput,
      levelSelect,
      schoolSelect,
      editionSelect,
      sourceSelect,
      librarySelect,
      pairingSelect,
      sortSelect,
    ],
    initialState,
    onStateChange: () => {
      emitTabState();
    },
    populateFacets: allEntries => {
      currentEntries = allEntries;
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
      if (allEntries.length > 0) {
        filterState.level = levelSelect.value === "" ? null : Number(levelSelect.value);
        filterState.school = schoolSelect.value || null;
        filterState.rulesEdition = /** @type {SpellIndexFilter["rulesEdition"]} */ (editionSelect.value || null);
        filterState.source = sourceSelect.value || null;
        filterState.library = /** @type {SpellIndexFilter["library"]} */ (librarySelect.value || null);
        filterState.pairingStatus = /** @type {SpellIndexFilter["pairingStatus"]} */ (pairingSelect.value || null);
      }
    },
    filterEntries: allEntries => {
      const filtered = filterSpellIndex(allEntries, filterState, {
        sourceCatalog: getSourceCatalog(),
      });
      const reviewActive = getReviewMode();
      const activeSort = reviewActive ? reviewSortMode : generalSortMode;
      const baseGeneralSort = isSpellReviewSortMode(activeSort) ? generalSortMode : activeSort;
      const baseSorted = sortSpellIndex(filtered, baseGeneralSort, {
        lang: getLang(),
        sourceCatalog: getSourceCatalog(),
        schoolLabel,
      });
      if (reviewActive && isSpellReviewSortMode(activeSort)) {
        return sortSpellEntriesForReview(baseSorted, getReviewRecords(), activeSort);
      }
      return baseSorted;
    },
    resetFilters: () => {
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
    },
    renderEmptyList: (listContainer, { allEntries }) => {
      const emptyMsg = !ctx.getSnapshotId()
        ? t("Snapshot.None")
        : allEntries.length === 0 && !ctx.getGlobalError()
          ? t("Browser.NoSpellsInSnapshot")
          : t("Browser.NoMatches");
      listContainer.append(el("p", emptyMsg, "np-muted np-list-empty"));
    },
    renderRow: (entry, { selectedKey, selectEntry }) => {
      const rowBtn = /** @type {HTMLButtonElement} */ (el("button", null, "np-row"));
      rowBtn.type = "button";
      rowBtn.dataset.spellKey = entry.key;
      rowBtn.setAttribute("aria-pressed", String(entry.key === selectedKey));
      attachEntityDragPayload(rowBtn, {
        prop: "spell",
        key: entry.key,
        getSnapshotId: ctx.getSnapshotId,
        findExistingWorldDocument,
      });

      const rowHead = el("span", null, "np-row-head");
      const title = el("strong", entry.chineseName || entry.englishName || entry.key, "np-row-title");
      const sourceBadge = createSourceBadge(entry.source, { library: entry.library, variant: "row" });
      if (getReviewMode()) {
        const reviewRec = getReviewRecords()[entry.key];
        const preset = getCuratedReviewPreset(entry.key);
        if (reviewRec?.verdict || preset) {
          const verdict = reviewRec?.verdict;
          const badgeCls = verdict
            ? `np-review-badge np-review-${verdict}`
            : "np-review-badge np-review-curated";
          const badgeText = verdict === "pass"
            ? "✓"
            : verdict === "fail"
              ? "✗"
              : verdict === "skip"
                ? "−"
                : (preset?.shortTag ?? "");
          const badge = el("span", badgeText, badgeCls);
          const tipParts = [
            preset ? (isZhUi() ? preset.hintZh : preset.hintEn) : "",
            reviewRec?.note ? reviewRec.note : "",
          ].filter(Boolean);
          if (tipParts.length > 0) badge.title = tipParts.join(" · ");
          rowHead.append(title, badge, sourceBadge);
        } else {
          rowHead.append(title, sourceBadge);
        }
      } else {
        rowHead.append(title, sourceBadge);
      }
      const meta = el("span", [
        levelLabel(entry.level),
        schoolLabel(entry.school),
        editionLabel(entry.rulesEdition),
      ].join(" · "), "np-row-meta");
      rowBtn.append(rowHead, meta);
      rowBtn.onclick = () => selectEntry(entry.key);
      return rowBtn;
    },
    fetchPreview: async (key, entry) => {
      const { record } = await importer.loadRecordForKey(key, entry);
      const prepared = await importer.prepareSpellDocument(record, {
        snapshotId: ctx.getSnapshotId() ?? undefined,
        nameMode: ctx.getNameMode(),
        descriptionLanguage: ctx.getDescLang(),
      });
      const externalAutomation = typeof probeExternalAutomations === "function"
        ? await probeExternalAutomations(prepared.document).catch(() => null)
        : null;
      return { ...prepared, externalAutomation };
    },
    renderDetail: (detailPane, { allEntries, previewResult, previewError, previewLoading, loadPreview }) => {
      if (!ctx.getSnapshotId()) {
        const empty = el("div", null, "np-empty-state");
        const isGM = Boolean(ctx.getUser()?.isGM);
        empty.append(
          el("h3", t("Snapshot.MissingTitle")),
          el("p", t(isGM ? "Snapshot.MissingBodyGM" : "Snapshot.MissingBodyPlayer")),
        );
        if (isGM) {
          const openSnapshotsBtn = /** @type {HTMLButtonElement} */ (el("button", t("Snapshot.OpenTabButton"), "np-btn np-btn-primary"));
          openSnapshotsBtn.type = "button";
          openSnapshotsBtn.onclick = () => ctx.openSnapshotsTab();
          empty.append(openSnapshotsBtn);
        }
        detailPane.append(empty);
        return;
      }

      if (allEntries.length === 0 && !ctx.getGlobalError()) {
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
      attachEntityDragPayload(icon, {
        prop: "spell",
        key: npFlags.key,
        getSnapshotId: ctx.getSnapshotId,
        findExistingWorldDocument,
      });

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
      if (previewResult.externalAutomation?.available && previewResult.externalAutomation.sources.length > 0) {
        const externalLabels = previewResult.externalAutomation.sources.map(formatExternalSourceShortLabel).join(" / ");
        pills.append(el("span", tf("ExternalAutomation.Badge", { sources: externalLabels }), "np-pill np-pill-external"));
      }

      const controls = buildEntityImportControls({
        el,
        fillSelect,
        t,
        tf,
        targets: importer.listImportTargets(),
        importButtonLabel: t("Actions.Import"),
        externalAutomation: previewResult.externalAutomation ?? null,
        preferExternalDefault: Boolean(getPreferExternalAutomation?.()),
        getNameMode: ctx.getNameMode,
        setNameMode: ctx.setNameMode,
        getDescLang: ctx.getDescLang,
        setDescLang: ctx.setDescLang,
        getTargetId: ctx.getTargetId,
        setTargetId: ctx.setTargetId,
        onPreviewOptionChange: () => {
          void loadPreview(npFlags.key);
        },
        getBusy: ctx.getBusy,
        setBusy: ctx.setBusy,
        setGlobalError: ctx.setGlobalError,
        setStatusBanner: ctx.setStatusBanner,
        notify,
        onMutationComplete: ctx.onMutationComplete,
        runImport: async (targetId, importOptions) => {
          const imported = await importer.importSpellData(previewResult.document, targetId, importOptions);
          const appliedSource = getAppliedMedkitSource(/** @type {any} */ (imported)?.flags ?? imported);
          if (appliedSource && appliedSource !== NEPTUNIUM_MEDKIT_SOURCE) {
            return tf("Notice.ImportedWithExternal", {
              name: previewResult.document.name,
              source: formatExternalSourceShortLabel(appliedSource) || appliedSource,
            });
          }
          return tf("Notice.Imported", { name: previewResult.document.name });
        },
      });

      detailPane.append(detailHeader, pills, controls);

      if (getReviewMode()) {
        const reviewBar = el("div", null, "np-review-bar");
        const preset = getCuratedReviewPreset(npFlags.key);
        const records = getReviewRecords();
        const reviewRec = records[npFlags.key];
        if (preset) {
          const groupText = t(`Review.Group.${preset.group}`);
          const hintText = isZhUi() ? preset.hintZh : preset.hintEn;
          reviewBar.append(el("p", `[${groupText}] ${hintText}`, "np-review-hint"));
        }

        const controlsRow = el("div", null, "np-review-controls");
        const noteInput = /** @type {HTMLInputElement} */ (el("input", null, "np-review-note"));
        noteInput.type = "text";
        noteInput.placeholder = t("Review.NotePlaceholder");
        noteInput.setAttribute("aria-label", t("Review.NotePlaceholder"));
        noteInput.value = reviewRec?.note ?? "";

        for (const verdict of /** @type {const} */ (["pass", "fail", "skip"])) {
          const btn = /** @type {HTMLButtonElement} */ (
            el("button", t(`Review.Verdict.${verdict}`), `np-btn np-review-btn np-review-btn-${verdict}`)
          );
          btn.type = "button";
          btn.setAttribute("aria-pressed", String(reviewRec?.verdict === verdict));
          btn.onclick = () => {
            const latest = getReviewRecords()[npFlags.key];
            const nextVerdict = latest?.verdict === verdict ? null : verdict;
            updateReviewRecord?.(npFlags.key, {
              verdict: nextVerdict,
              note: noteInput.value,
            });
          };
          controlsRow.append(btn);
        }

        const commitNote = () => {
          const latest = getReviewRecords()[npFlags.key];
          const trimmed = noteInput.value.trim();
          if (trimmed === (latest?.note ?? "")) return;
          updateReviewRecord?.(npFlags.key, { note: trimmed }, { rowsOnly: true });
        };
        noteInput.onchange = commitNote;
        noteInput.onblur = commitNote;
        noteInput.onkeydown = event => {
          if (event.key === "Enter") {
            event.preventDefault();
            commitNote();
          }
        };

        const counts = summarizeSpellReviewCounts(records);
        controlsRow.append(noteInput, el("span", tf("Review.Progress", counts), "np-review-progress"));
        reviewBar.append(controlsRow);
        detailPane.append(reviewBar);
      }

      const warnBox = buildConversionWarningBox(el, t, formatNotice, previewResult, npFlags.degradationReasons);
      if (warnBox) detailPane.append(warnBox);

      const propsGrid = el("dl", null, "np-props-grid");
      const addProp = (/** @type {string} */ k, /** @type {string} */ v) => {
        propsGrid.append(el("dt", k), el("dd", v || "-"));
      };
      const actLabel = [
        doc.system.activation.value ?? "",
        labels.activationType(doc.system.activation.type),
        doc.system.activation.condition ? `(${doc.system.activation.condition})` : "",
      ].filter(Boolean).join(" ");
      addProp(t("Field.CastingTime"), actLabel);

      const rangeLabel = doc.system.range.special
        || [doc.system.range.value, labels.distanceUnit(doc.system.range.units)].filter(Boolean).join(" ");
      addProp(t("Field.Range"), rangeLabel);

      const durLabel = doc.system.duration.special
        || [doc.system.duration.value, labels.timeUnit(doc.system.duration.units)].filter(Boolean).join(" ");
      addProp(t("Field.Duration"), durLabel);

      const compText = [
        doc.system.properties.map(prop => labels.itemProperty(prop)).join(", "),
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
    },
  });

  searchInput.oninput = () => {
    filterState.text = searchInput.value;
    shell.onFilterChange();
  };
  levelSelect.onchange = () => {
    filterState.level = levelSelect.value === "" ? null : Number(levelSelect.value);
    shell.onFilterChange();
  };
  schoolSelect.onchange = () => {
    filterState.school = schoolSelect.value || null;
    shell.onFilterChange();
  };
  editionSelect.onchange = () => {
    filterState.rulesEdition = /** @type {SpellIndexFilter["rulesEdition"]} */ (editionSelect.value || null);
    shell.onFilterChange();
  };
  sourceSelect.onchange = () => {
    filterState.source = sourceSelect.value || null;
    shell.onFilterChange();
  };
  librarySelect.onchange = () => {
    filterState.library = /** @type {SpellIndexFilter["library"]} */ (librarySelect.value || null);
    shell.onFilterChange();
  };
  pairingSelect.onchange = () => {
    filterState.pairingStatus = /** @type {SpellIndexFilter["pairingStatus"]} */ (pairingSelect.value || null);
    shell.onFilterChange();
  };
  sortSelect.onchange = () => {
    const val = sortSelect.value;
    if (getReviewMode()) {
      reviewSortMode = isSpellReviewSortMode(val) || isSpellSortMode(val) ? val : "curated";
    } else {
      generalSortMode = isSpellSortMode(val) ? val : "default";
    }
    shell.invalidateRows();
    shell.onFilterChange();
  };

  /**
   * Snapshot Spells tab filter, sort, selection, page, and scroll state.
   * @returns {BrowserSpellsTabState}
   */
  const getState = () => ({
    filters: { ...filterState },
    sortMode: generalSortMode,
    reviewSortMode,
    ...shell.getViewState(),
  });

  const emitTabState = () => {
    onStateChange?.(getState());
  };

  return {
    ...shell,
    getState,
    /**
     * Enable or disable Spell Review Mode cleanly and refresh sort controls + list order.
     * @param {boolean} enabled
     * @param {{ skipRender?: boolean }} [options]
     */
    setReviewMode(enabled, options = {}) {
      rebuildSortOptions(enabled);
      shell.invalidateRows();
      if (!options.skipRender) {
        shell.onFilterChange();
      } else {
        emitTabState();
      }
    },
    /**
     * Refresh review row badges and (unless `rowsOnly`) detail review controls after state updates.
     * @param {{ rowsOnly?: boolean }} [options]
     */
    refreshReviewState(options = {}) {
      if (options.rowsOnly) {
        shell.refreshList();
        return;
      }
      shell.invalidateRows();
      shell.render();
    },
    /**
     * Copy the Markdown review report to clipboard (or download fallback) and announce result.
     */
    async copyReviewReport() {
      const markdown = formatSpellReviewMarkdown({
        entries: currentEntries,
        records: getReviewRecords(),
        snapshotId: ctx.getSnapshotId(),
        lang: getLang(),
      });
      const filename = `neptunium-spell-review-${ctx.getSnapshotId() || "snapshot"}.md`;
      const method = await copyOrDownloadReviewReport(markdown, filename);
      const msg = method === "download"
        ? tf("Review.Notice.Downloaded", { filename })
        : method === "clipboard"
          ? t("Review.Notice.Copied")
          : t("Review.Notice.CopyFailed");
      if (method === "none") {
        ctx.setGlobalError(msg);
        notify("warn", msg);
      } else {
        ctx.setGlobalError(null);
        ctx.setStatusBanner(msg);
        notify("info", msg);
      }
      ctx.onMutationComplete();
    },
  };
}
