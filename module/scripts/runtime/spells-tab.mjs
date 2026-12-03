// @ts-check

import {
  NEPTUNIUM_MEDKIT_SOURCE,
  formatExternalSourceShortLabel,
  getAppliedMedkitSource,
} from "../domain/cpr-medkit.mjs";
import { SPELL_SCHOOL_MAP } from "../domain/spell-converter.mjs";
import { extractSpellFacets, filterSpellIndex } from "../domain/spell-index.mjs";
import {
  attachEntityDragPayload,
  buildConversionWarningBox,
  buildEntityImportControls,
  createEntityTabShell,
} from "./entity-tab-shell.mjs";

/** @typedef {import('../../../types/fiveetools.d.ts').LibraryKind} LibraryKind */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').ExternalAutomationProbeSummary} ExternalAutomationProbeSummary */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellDescriptionLanguage} SpellDescriptionLanguage */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellDisplayNameMode} SpellDisplayNameMode */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellImporter} SpellImporter */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellIndexFilter} SpellIndexFilter */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellPreviewResult} SpellPreviewResult */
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
 *   openSnapshotsTab: () => void,
 *   getSnapshotId: () => string | null,
 *   getGlobalError: () => string | null,
 *   getNameMode: () => SpellDisplayNameMode,
 *   setNameMode: (mode: SpellDisplayNameMode) => void,
 *   getDescLang: () => SpellDescriptionLanguage,
 *   setDescLang: (lang: SpellDescriptionLanguage) => void,
 *   getBusy: () => boolean,
 *   setBusy: (busy: boolean) => void,
 *   setStatusBanner: (msg: string | null) => void,
 *   setGlobalError: (msg: string | null) => void,
 *   onMutationComplete: () => void,
 * }} ctx
 */
export function createSpellsTabController(ctx) {
  const {
    el,
    fillSelect,
    t,
    tf,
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
    notify,
  } = ctx;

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

  const levelLabel = (/** @type {number} */ lvl) => (lvl === 0 ? t("Spell.Cantrip") : tf("Spell.LevelN", { level: lvl }));

  const schoolLabel = (/** @type {string} */ rawCode) => {
    const mapped = SPELL_SCHOOL_MAP[rawCode.trim().toUpperCase()];
    if (mapped) {
      const localized = t(`School.${mapped}`);
      if (localized !== `NEPTUNIUM.School.${mapped}`) return localized;
    }
    return rawCode || "-";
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
    ],
    populateFacets: allEntries => {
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
    },
    filterEntries: allEntries => filterSpellIndex(allEntries, filterState, {
      sourceCatalog: getSourceCatalog(),
    }),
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
      rowHead.append(title, sourceBadge);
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

      const warnBox = buildConversionWarningBox(el, t, previewResult, npFlags.degradationReasons);
      if (warnBox) detailPane.append(warnBox);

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

  return shell;
}
