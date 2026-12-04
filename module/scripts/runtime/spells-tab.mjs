// @ts-check

import {
  NEPTUNIUM_MEDKIT_SOURCE,
  formatExternalSourceShortLabel,
  getAppliedMedkitSource,
} from "../domain/cpr-medkit.mjs";
import { lookupBrewSpellSchoolName } from "../domain/source-catalog.mjs";
import {
  SPELL_SORT_MODES,
  collectBrewSpellSchoolNames,
  extractSpellFacets,
  filterSpellIndex,
  isSpellSortMode,
  sortSpellIndex,
} from "../domain/spell-index.mjs";
import {
  attachEntityDragPayload,
  buildConversionWarningBox,
  buildEntityImportControls,
  createCommonFacets,
  createEntityTabShell,
  parseIntegerFacet,
} from "./entity-tab-shell.mjs";
import { createBusyControls } from "./runtime-utils.mjs";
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
/** @typedef {import('../../../types/fiveetools.d.ts').RulesEdition} RulesEdition */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').BrowserBusyState} BrowserBusyState */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').BrowserFeedback} BrowserFeedback */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eLabelResolver} Dnd5eLabelResolver */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').PluralFormatter} PluralFormatter */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').HtmlEnricher} HtmlEnricher */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').ExternalAutomationProbeSummary} ExternalAutomationProbeSummary */
/**
 * @template TFacets
 * @typedef {import('../../../types/foundry-dnd5e.d.ts').FacetDescriptor<TFacets>} FacetDescriptor
 */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellDescriptionLanguage} SpellDescriptionLanguage */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellDisplayNameMode} SpellDisplayNameMode */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellImporter} SpellImporter */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellIndexFacets} SpellIndexFacets */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellIndexFilter} SpellIndexFilter */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellPreviewResult} SpellPreviewResult */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellSortMode} SpellSortMode */
/** @typedef {import('../../../types/snapshot.d.ts').ResolvedSourceDisplay} ResolvedSourceDisplay */
/** @typedef {import('../../../types/snapshot.d.ts').SourceCatalogEntry} SourceCatalogEntry */
/** @typedef {import('../../../types/snapshot.d.ts').SpellIndexEntry} SpellIndexEntry */

/**
 * Create the interactive controller and DOM subtree for the Neptunium Spells tab. GMs get the spell review
 * toolbar (Review Mode toggle and Copy Report) in the tab's filter row; players never enter Review Mode.
 * @param {{
 *   el: (tag: string, text?: string | null, cls?: string | null) => HTMLElement,
 *   t: (suffix: string) => string,
 *   tf: (suffix: string, data: Record<string, unknown>) => string,
 *   tp: PluralFormatter,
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
 *   enrichHtml?: HtmlEnricher | null,
 *   probeExternalAutomations?: ((docData: unknown) => Promise<ExternalAutomationProbeSummary | null>) | null,
 *   getPreferExternalAutomation?: (() => boolean) | null,
 *   getUser: () => { isGM?: boolean } | null | undefined,
 *   getLang?: () => string,
 *   getPreferredEdition?: () => RulesEdition | null,
 *   initialReviewMode?: boolean,
 *   getReviewRecords?: () => SpellReviewRecordMap,
 *   updateReviewRecord?: (key: string, patch: { verdict?: SpellReviewVerdict | null, note?: string }, options?: { rowsOnly?: boolean }) => void,
 *   openSnapshotsTab: () => void,
 *   getSnapshotId: () => string | null,
 *   getSnapshotLoadError: () => string | null,
 *   getNameMode: () => SpellDisplayNameMode,
 *   setNameMode: (mode: SpellDisplayNameMode) => void,
 *   getDescLang: () => SpellDescriptionLanguage,
 *   setDescLang: (lang: SpellDescriptionLanguage) => void,
 *   getTargetId?: (() => string | null) | null,
 *   setTargetId?: ((targetId: string) => void) | null,
 *   busy: BrowserBusyState,
 *   feedback: BrowserFeedback,
 *   onMutationComplete: () => void,
 *   initialState?: Partial<BrowserSpellsTabState> | null,
 *   onStateChange?: ((state: BrowserSpellsTabState) => void) | null,
 * }} ctx
 */
export function createSpellsTabController(ctx) {
  const {
    el,
    t,
    tf,
    tp,
    labels,
    formatNotice,
    editionLabel,
    pairingLabel,
    getSourceCatalog,
    resolveSource,
    createSourceBadge,
    importer,
    findExistingWorldDocument = null,
    enrichHtml = null,
    probeExternalAutomations = null,
    getPreferExternalAutomation = null,
    getLang = () => "en",
    getPreferredEdition = () => null,
    initialReviewMode = false,
    getReviewRecords = () => /** @type {SpellReviewRecordMap} */ ({}),
    updateReviewRecord = null,
    initialState = null,
    onStateChange = null,
  } = ctx;

  const isGM = () => Boolean(ctx.getUser()?.isGM);
  let reviewMode = Boolean(initialReviewMode) && isGM();
  const getReviewMode = () => reviewMode;

  /** @type {SpellSortMode} */
  let generalSortMode = isSpellSortMode(initialState?.sortMode) ? initialState.sortMode : "default";
  /** @type {SpellReviewOnlySortMode | SpellSortMode} */
  let reviewSortMode = (
    isSpellReviewSortMode(initialState?.reviewSortMode)
    || isSpellSortMode(initialState?.reviewSortMode)
  )
    ? initialState.reviewSortMode
    : "curated";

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

  /** Homebrew school names for labels that carry only a code; refreshed with each new index. */
  let brewSchoolNames = new Map();

  /**
   * Label a spell school: `dnd5e` and Neptunium names first, then the name the spell's own brew source declares,
   * then the name any indexed source declares for the code, and finally the code itself.
   * @param {string} rawCode
   * @param {string | null} [source]
   * @returns {string}
   */
  const schoolLabel = (rawCode, source = null) => {
    const code = rawCode.trim();
    const label = labels.spellSchool(code);
    if (label !== code) return label;
    return lookupBrewSpellSchoolName(getSourceCatalog(), source, code) ?? brewSchoolNames.get(code) ?? (code || "-");
  };

  const importBusyControls = createBusyControls(ctx.busy);

  const reviewToggleBtn = /** @type {HTMLButtonElement} */ (
    el("button", t("Review.Toggle"), "np-btn np-btn-secondary np-review-toggle-btn")
  );
  reviewToggleBtn.type = "button";
  const copyReviewBtn = /** @type {HTMLButtonElement} */ (
    el("button", t("Review.CopyReport"), "np-btn np-btn-secondary np-review-copy-btn")
  );
  copyReviewBtn.type = "button";

  /** Show the review toolbar to GMs only, with the toggle's pressed state and Copy Report while reviewing. */
  const syncReviewControls = () => {
    reviewToggleBtn.hidden = !isGM();
    reviewToggleBtn.setAttribute("aria-pressed", String(reviewMode));
    copyReviewBtn.hidden = !(isGM() && reviewMode);
  };
  syncReviewControls();

  /** @type {Array<FacetDescriptor<SpellIndexFacets>>} */
  const facets = [
    {
      kind: "select",
      key: "level",
      allLabel: t("Filter.LevelAll"),
      options: values => values.levels.map(lvl => ({ value: String(lvl), label: levelLabel(lvl) })),
      parse: parseIntegerFacet,
    },
    {
      kind: "select",
      key: "school",
      allLabel: t("Filter.SchoolAll"),
      options: values => values.schools.map(sc => ({ value: sc, label: schoolLabel(sc) })),
    },
    ...createCommonFacets(ctx),
  ];

  /** @type {ReturnType<typeof createEntityTabShell<SpellIndexEntry, SpellPreviewResult, SpellIndexFacets>>} */
  const shell = createEntityTabShell({
    el,
    t,
    tf,
    viewClass: "np-spells-view",
    detailAriaLabel: t("Browser.DetailLabel"),
    listAriaLabel: t("Browser.SpellListLabel"),
    countSummaryKey: "Filter.CountSummary",
    searchPlaceholder: t("Filter.SearchPlaceholder"),
    facets,
    extractFacets: extractSpellFacets,
    sortControl: sortSelect,
    toolbarActions: [reviewToggleBtn, copyReviewBtn],
    messages: () => ({
      loading: t("Browser.LoadingSpell"),
      select: t("Browser.SelectSpell"),
      emptySnapshot: t("Browser.NoSpellsInSnapshot"),
      noMatches: t("Browser.NoMatches"),
    }),
    getSnapshotId: ctx.getSnapshotId,
    getLoadError: ctx.getSnapshotLoadError,
    isGM,
    openSnapshotsTab: ctx.openSnapshotsTab,
    initialState,
    onStateChange: () => {
      emitTabState();
    },
    filterEntries: (allEntries, filters) => {
      const filtered = filterSpellIndex(allEntries, /** @type {SpellIndexFilter} */ (filters), {
        sourceCatalog: getSourceCatalog(),
      });
      const reviewActive = getReviewMode();
      const activeSort = reviewActive ? reviewSortMode : generalSortMode;
      const baseGeneralSort = isSpellReviewSortMode(activeSort) ? generalSortMode : activeSort;
      const baseSorted = sortSpellIndex(filtered, baseGeneralSort, {
        lang: getLang(),
        sourceCatalog: getSourceCatalog(),
        schoolLabel,
        query: filters.text,
        preferredEdition: getPreferredEdition(),
      });
      if (reviewActive && isSpellReviewSortMode(activeSort)) {
        return sortSpellEntriesForReview(baseSorted, getReviewRecords(), activeSort);
      }
      return baseSorted;
    },
    createSourceBadge,
    findExistingWorldDocument,
    enrichHtml,
    describeRow: entry => {
      /** @type {HTMLElement[]} */
      const badges = [];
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
          badges.push(badge);
        }
      }
      return {
        prop: "spell",
        meta: [levelLabel(entry.level), schoolLabel(entry.school, entry.source), editionLabel(entry.rulesEdition)].join(" · "),
        badges,
      };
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
    renderDocument: (detailPane, previewResult, { allEntries, loadPreview, setRichHtml }) => {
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
        el("span", schoolLabel(allEntries.find(e => e.key === npFlags.key)?.school ?? doc.system.school, npFlags.source), "np-pill"),
      );
      if (previewResult.externalAutomation?.available && previewResult.externalAutomation.sources.length > 0) {
        const externalLabels = previewResult.externalAutomation.sources.map(formatExternalSourceShortLabel).join(" / ");
        pills.append(el("span", tf("ExternalAutomation.Badge", { sources: externalLabels }), "np-pill np-pill-external"));
      }

      const controls = buildEntityImportControls({
        el,
        t,
        tf,
        noTargetsHint: t("ImportTargets.None.Item"),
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
        busy: ctx.busy,
        importBusyControls,
        feedback: ctx.feedback,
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

      detailPane.append(detailHeader, pills);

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
        [
          t(`Automation.${npFlags.automationSource}`),
          tp("Count.Activities", actCount),
          tp("Count.Effects", effCount),
        ].join(" · "),
      );
      detailPane.append(propsGrid);

      const descSection = el("div", null, "np-description");
      // HTML returned by renderSpellDescription has all untrusted text escaped via escapeHtml().
      setRichHtml(descSection, doc.system.description.value || `<p class="np-muted">-</p>`);
      detailPane.append(descSection);
      return controls;
    },
  });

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
    filters: /** @type {SpellIndexFilter} */ (shell.getFilters()),
    sortMode: generalSortMode,
    reviewSortMode,
    ...shell.getViewState(),
  });

  const emitTabState = () => {
    onStateChange?.(getState());
  };

  /**
   * Enter or leave Review Mode: swap the sort options, re-sort the list, and report the state change.
   * @param {boolean} enabled
   * @param {{ skipRender?: boolean }} [options]
   */
  const setReviewMode = (enabled, options = {}) => {
    reviewMode = enabled;
    syncReviewControls();
    rebuildSortOptions(enabled);
    shell.invalidateRows();
    if (!options.skipRender) {
      shell.onFilterChange();
    } else {
      emitTabState();
    }
  };

  reviewToggleBtn.onclick = () => {
    if (!isGM()) return;
    setReviewMode(!reviewMode);
  };
  copyReviewBtn.onclick = () => {
    void copyReviewReport();
  };

  /**
   * Copy the Markdown review report to clipboard (or download fallback) and announce result.
   */
  async function copyReviewReport() {
    ctx.feedback.clear();
    const markdown = formatSpellReviewMarkdown({
      entries: shell.getEntries(),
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
      ctx.feedback.failure(msg);
    } else {
      ctx.feedback.success(msg);
    }
  }

  return {
    ...shell,
    /**
     * Replace the spell index; homebrew school names are collected first so the rebuilt filters use them.
     * @param {SpellIndexEntry[]} entries
     * @param {{ preserveSelection?: boolean }} [options]
     */
    setEntries(entries, options) {
      brewSchoolNames = collectBrewSpellSchoolNames(Array.isArray(entries) ? entries : [], getSourceCatalog());
      shell.setEntries(entries, options);
    },
    getState,
    /** Whether Review Mode is on; it is only ever on for a GM. */
    isReviewMode: () => reviewMode,
    /**
     * Render the tab; a user who lost GM rights leaves Review Mode first.
     */
    render() {
      if (reviewMode && !isGM()) setReviewMode(false, { skipRender: true });
      syncReviewControls();
      shell.render();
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
  };
}
