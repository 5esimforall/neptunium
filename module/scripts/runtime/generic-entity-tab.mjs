// @ts-check

import {
  DEFAULT_ACTION_IMG,
  DEFAULT_CONDITION_IMG,
  DEFAULT_TABLE_IMG,
} from "../domain/conversion-utils.mjs";
import {
  NEPTUNIUM_MEDKIT_SOURCE,
  formatExternalSourceShortLabel,
  getAppliedMedkitSource,
} from "../domain/cpr-medkit.mjs";
import {
  BROWSABLE_GENERIC_ENTITY_TYPES,
  GENERIC_ENTITY_SORT_MODES,
  extractGenericEntityFacets,
  filterGenericEntityIndex,
  isGenericEntitySortMode,
  sortGenericEntityIndex,
} from "../domain/entity-index.mjs";
import {
  attachEntityDragPayload,
  buildConversionWarningBox,
  buildEntityImportControls,
  createEntityTabShell,
  createImportButtonSlot,
  translateCode,
} from "./entity-tab-shell.mjs";

/** @typedef {import('./browser-ui-state.mjs').BrowserCompendiumTabState} BrowserCompendiumTabState */
/** @typedef {import('../../../types/fiveetools.d.ts').EntityType} EntityType */
/** @typedef {import('../../../types/fiveetools.d.ts').GenericEntityType} GenericEntityType */
/** @typedef {import('../../../types/fiveetools.d.ts').LibraryKind} LibraryKind */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eGenericItemDocumentData} Dnd5eGenericItemDocumentData */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').BrowserBusyState} BrowserBusyState */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').BrowserFeedback} BrowserFeedback */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eLabelResolver} Dnd5eLabelResolver */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eJournalDocumentData} Dnd5eJournalDocumentData */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eRollTableDocumentData} Dnd5eRollTableDocumentData */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').ExternalAutomationProbeSummary} ExternalAutomationProbeSummary */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').GenericEntityPreviewResult} GenericEntityPreviewResult */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').GenericEntitySortMode} GenericEntitySortMode */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SnapshotClient} SnapshotClient */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellDescriptionLanguage} SpellDescriptionLanguage */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellDisplayNameMode} SpellDisplayNameMode */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellImporter} SpellImporter */
/** @typedef {import('../../../types/snapshot.d.ts').GenericEntityIndexEntry} GenericEntityIndexEntry */
/** @typedef {import('../../../types/snapshot.d.ts').ResolvedSourceDisplay} ResolvedSourceDisplay */
/** @typedef {import('../../../types/snapshot.d.ts').SourceCatalogEntry} SourceCatalogEntry */

/**
 * Declarative per-category facet configuration for the single config-driven generic entity browser.
 * @type {Readonly<Record<string, { facets: ReadonlyArray<"rarity" | "itemType" | "className" | "subclassShortName" | "level" | "featureType" | "subprop"> }>>}
 */
export const GENERIC_ENTITY_TAB_CONFIGS = Object.freeze({
  item: { facets: ["rarity", "itemType"] },
  class: { facets: [] },
  subclass: { facets: ["className"] },
  classFeature: { facets: ["className", "level"] },
  subclassFeature: { facets: ["className", "subclassShortName", "level"] },
  feat: { facets: [] },
  optionalfeature: { facets: ["featureType"] },
  race: { facets: ["subprop"] },
  background: { facets: [] },
  action: { facets: [] },
  condition: { facets: ["subprop"] },
  table: { facets: [] },
});

/**
 * Build `<select>` items for 5etools source codes translated through a `NEPTUNIUM.<group>.*` table,
 * keeping the raw code as the option tooltip and as the label for untranslated (homebrew) codes.
 * @param {(suffix: string) => string} t
 * @param {string} group
 * @param {readonly string[]} codes
 * @returns {Array<{ value: string, label: string, title?: string }>}
 */
function buildCodeSelectItems(t, group, codes) {
  return codes.map(code => {
    const label = translateCode(t, group, code);
    return label === code ? { value: code, label } : { value: code, label, title: code };
  });
}

/**
 * Render a concise 1-20 progression summary block for `class` and `subclass` previews.
 * @param {(tag: string, text?: string | null, cls?: string | null) => HTMLElement} el
 * @param {(suffix: string) => string} t
 * @param {(suffix: string, data: Record<string, unknown>) => string} tf
 * @param {Dnd5eGenericItemDocumentData} doc
 * @returns {HTMLElement | null}
 */
function buildProgressionPreview(el, t, tf, doc) {
  if (doc.type !== "class" && doc.type !== "subclass") return null;
  const advs = Array.isArray(doc.system?.advancement) ? doc.system.advancement : [];
  if (advs.length === 0) return null;

  const section = el("div", null, "np-progression-preview");
  section.append(el("h3", t("Field.Progression"), "np-section-heading"));

  const list = el("ul", null, "np-progression-list");
  const sorted = [...advs]
    .filter(a => a && typeof a === "object")
    .sort((a, b) => (Number((/** @type {any} */ (a)).level) || 0) - (Number((/** @type {any} */ (b)).level) || 0));

  for (const rawAdv of sorted) {
    const adv = /** @type {Record<string, any>} */ (rawAdv);
    const lv = tf("Entity.LevelN", { level: typeof adv.level === "number" && adv.level > 0 ? adv.level : 1 });
    const cfg = adv.configuration ?? {};
    let detail = adv.title || adv.type;
    if (adv.type === "ScaleValue") {
      const scaleCount = cfg.scale && typeof cfg.scale === "object" ? Object.keys(cfg.scale).length : 0;
      detail = `ScaleValue · @scale.${String(doc.system.identifier ?? "")}.${String(cfg.identifier ?? "")} (${scaleCount})`;
    } else if (adv.type === "ItemGrant") {
      const count = Array.isArray(cfg.items) ? cfg.items.length : 0;
      detail = `${adv.title || "ItemGrant"} (${count})`;
    } else if (adv.type === "ItemChoice") {
      const levels = cfg.choices && typeof cfg.choices === "object" ? Object.keys(cfg.choices).join(", ") : "";
      detail = `${adv.title || "ItemChoice"}${levels ? ` [${tf("Entity.LevelN", { level: levels })}]` : ""}`;
    } else if (adv.type === "Trait") {
      const grantsCount = Array.isArray(cfg.grants) ? cfg.grants.length : 0;
      const choicesCount = Array.isArray(cfg.choices) ? cfg.choices.length : 0;
      detail = `${adv.title || "Trait"} (${grantsCount} + ${choicesCount} choices)`;
    } else if (adv.type === "AbilityScoreImprovement") {
      detail = `${adv.title || "Ability Score Improvement"} (+${cfg.points ?? 2})`;
    }
    list.append(el("li", `${lv} — ${detail}`));
  }
  section.append(list);
  return section;
}

/**
 * Create the single configuration-driven generic entity browser controller covering all M5 & M6 entities
 * (`item`, `class`, `subclass`, `classFeature`, `subclassFeature`, `feat`, `optionalfeature`, `race`, `background`, `action`, `condition`, `table`).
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
 *   snapshotClient: SnapshotClient,
 *   importer: SpellImporter,
 *   getStorePath: () => string,
 *   findExistingWorldDocument?: ((prop: EntityType, key: string, snapshotId?: string | null) => { uuid: string, document?: unknown } | null) | null,
 *   probeExternalAutomations?: ((docData: unknown) => Promise<ExternalAutomationProbeSummary | null>) | null,
 *   getPreferExternalAutomation?: (() => boolean) | null,
 *   getLang?: () => string,
 *   getSnapshotId: () => string | null,
 *   getNameMode: () => SpellDisplayNameMode,
 *   setNameMode: (mode: SpellDisplayNameMode) => void,
 *   getDescLang: () => SpellDescriptionLanguage,
 *   setDescLang: (lang: SpellDescriptionLanguage) => void,
 *   getTargetId?: (() => string | null) | null,
 *   setTargetId?: ((targetId: string) => void) | null,
 *   busy: BrowserBusyState,
 *   feedback: BrowserFeedback,
 *   onMutationComplete: () => void,
 *   initialState?: Partial<BrowserCompendiumTabState> | null,
 *   onStateChange?: ((state: BrowserCompendiumTabState) => void) | null,
 * }} ctx
 */
export function createGenericEntityTabController(ctx) {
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
    snapshotClient,
    importer,
    getStorePath,
    findExistingWorldDocument = null,
    probeExternalAutomations = null,
    getPreferExternalAutomation = null,
    getLang = () => "en",
    initialState = null,
    onStateChange = null,
  } = ctx;

  /** @type {GenericEntityType} */
  let activeEntityType = initialState?.entityType && GENERIC_ENTITY_TAB_CONFIGS[initialState.entityType]
    ? initialState.entityType
    : "item";
  let indexLoadSeq = 0;
  let indexLoading = false;
  /** @type {string | null} */
  let loadedSnapshotKey = null;
  /** @type {GenericEntitySortMode} */
  let sortMode = isGenericEntitySortMode(initialState?.sortMode) ? initialState.sortMode : "default";

  const initFilters = initialState?.filters ?? {};
  /** @type {import('../domain/entity-index.mjs').GenericEntityIndexFilter} */
  const filterState = {
    text: typeof initFilters.text === "string" ? initFilters.text : "",
    rarity: initFilters.rarity ?? null,
    itemType: initFilters.itemType ?? null,
    className: initFilters.className ?? null,
    subclassShortName: initFilters.subclassShortName ?? null,
    level: typeof initFilters.level === "number" && Number.isInteger(initFilters.level) ? initFilters.level : null,
    featureType: initFilters.featureType ?? null,
    subprop: initFilters.subprop ?? null,
    source: initFilters.source ?? null,
    rulesEdition: initFilters.rulesEdition ?? null,
    library: initFilters.library ?? null,
    pairingStatus: initFilters.pairingStatus ?? null,
  };

  // Top entity-category switcher bar
  const switcherBar = el("nav", null, "np-entity-switcher");
  /** @type {Map<GenericEntityType, HTMLButtonElement>} */
  const categoryButtons = new Map();
  for (const prop of BROWSABLE_GENERIC_ENTITY_TYPES) {
    const btn = /** @type {HTMLButtonElement} */ (el("button", t(`Entity.${prop}`), "np-cat-btn"));
    btn.type = "button";
    btn.dataset.entityType = prop;
    btn.onclick = () => {
      ctx.feedback.clear();
      void setEntityType(prop, { activate: true });
    };
    categoryButtons.set(prop, btn);
    switcherBar.append(btn);
  }

  // Shared + dynamic facet controls
  const searchInput = /** @type {HTMLInputElement} */ (el("input", null, "np-search"));
  searchInput.type = "search";
  searchInput.placeholder = t("Filter.SearchPlaceholder");
  searchInput.setAttribute("aria-label", t("Filter.SearchPlaceholder"));
  searchInput.value = filterState.text ?? "";

  const raritySelect = /** @type {HTMLSelectElement} */ (el("select", null, "np-select"));
  const itemTypeSelect = /** @type {HTMLSelectElement} */ (el("select", null, "np-select"));
  const classSelect = /** @type {HTMLSelectElement} */ (el("select", null, "np-select"));
  const subclassSelect = /** @type {HTMLSelectElement} */ (el("select", null, "np-select"));
  const levelSelect = /** @type {HTMLSelectElement} */ (el("select", null, "np-select"));
  const featureTypeSelect = /** @type {HTMLSelectElement} */ (el("select", null, "np-select"));
  const subpropSelect = /** @type {HTMLSelectElement} */ (el("select", null, "np-select"));
  const editionSelect = /** @type {HTMLSelectElement} */ (el("select", null, "np-select"));
  const sourceSelect = /** @type {HTMLSelectElement} */ (el("select", null, "np-select"));
  const librarySelect = /** @type {HTMLSelectElement} */ (el("select", null, "np-select"));
  const pairingSelect = /** @type {HTMLSelectElement} */ (el("select", null, "np-select"));
  const sortSelect = /** @type {HTMLSelectElement} */ (el("select", null, "np-select np-sort-select"));
  sortSelect.setAttribute("aria-label", t("Filter.SortLabel"));
  for (const mode of GENERIC_ENTITY_SORT_MODES) {
    const opt = /** @type {HTMLOptionElement} */ (el("option", t(`Sort.Entity.${mode}`)));
    opt.value = mode;
    sortSelect.append(opt);
  }
  sortSelect.value = sortMode;

  const facetSelectMap = {
    rarity: raritySelect,
    itemType: itemTypeSelect,
    className: classSelect,
    subclassShortName: subclassSelect,
    level: levelSelect,
    featureType: featureTypeSelect,
    subprop: subpropSelect,
  };

  const syncFacetVisibility = () => {
    const activeFacets = new Set(GENERIC_ENTITY_TAB_CONFIGS[activeEntityType]?.facets ?? []);
    for (const [name, sel] of Object.entries(facetSelectMap)) {
      sel.hidden = !activeFacets.has(/** @type {any} */ (name));
    }
    for (const [prop, btn] of categoryButtons.entries()) {
      btn.setAttribute("aria-pressed", String(prop === activeEntityType));
    }
  };

  const resetFilters = () => {
    filterState.text = "";
    filterState.rarity = null;
    filterState.itemType = null;
    filterState.className = null;
    filterState.subclassShortName = null;
    filterState.level = null;
    filterState.featureType = null;
    filterState.subprop = null;
    filterState.source = null;
    filterState.rulesEdition = null;
    filterState.library = null;
    filterState.pairingStatus = null;
    searchInput.value = "";
    for (const sel of [
      raritySelect, itemTypeSelect, classSelect, subclassSelect, levelSelect,
      featureTypeSelect, subpropSelect, editionSelect, sourceSelect, librarySelect, pairingSelect,
    ]) {
      sel.value = "";
    }
  };

  const importButtonSlot = createImportButtonSlot(ctx.busy);

  /** @type {ReturnType<typeof createEntityTabShell<GenericEntityIndexEntry, GenericEntityPreviewResult>>} */
  const shell = createEntityTabShell({
    el,
    t,
    tf,
    viewClass: "np-entities-view",
    detailAriaLabel: t("Browser.EntityDetailLabel"),
    countSummaryKey: "Filter.EntityCountSummary",
    filterControls: [
      searchInput,
      raritySelect,
      itemTypeSelect,
      classSelect,
      subclassSelect,
      levelSelect,
      featureTypeSelect,
      subpropSelect,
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
      syncFacetVisibility();
      const facets = extractGenericEntityFacets(allEntries);
      fillSelect(raritySelect, t("Filter.RarityAll"), facets.rarities.map(v => ({ value: v, label: labels.rarity(v) })), filterState.rarity ?? "");
      fillSelect(itemTypeSelect, t("Filter.ItemTypeAll"), buildCodeSelectItems(t, "ItemTypeCode", facets.itemTypes), filterState.itemType ?? "");
      fillSelect(classSelect, t("Filter.ClassAll"), facets.classNames.map(v => ({ value: v, label: v })), filterState.className ?? "");
      fillSelect(subclassSelect, t("Filter.SubclassAll"), facets.subclassShortNames.map(v => ({ value: v, label: v })), filterState.subclassShortName ?? "");
      fillSelect(
        levelSelect,
        t("Filter.ClassLevelAll"),
        facets.levels.map(lv => ({ value: String(lv), label: tf("Entity.LevelN", { level: lv }) })),
        filterState.level === null ? "" : String(filterState.level),
      );
      fillSelect(featureTypeSelect, t("Filter.FeatureTypeAll"), buildCodeSelectItems(t, "OptionalFeatureType", facets.featureTypes), filterState.featureType ?? "");
      fillSelect(subpropSelect, t("Filter.SubtypeAll"), buildCodeSelectItems(t, "Subprop", facets.subprops), filterState.subprop ?? "");
      fillSelect(editionSelect, t("Filter.EditionAll"), facets.editions.map(ed => ({ value: ed, label: editionLabel(ed) })), filterState.rulesEdition ?? "");
      fillSelect(sourceSelect, t("Filter.SourceAll"), buildSourceSelectItems(facets.sources), filterState.source ?? "");
      fillSelect(librarySelect, t("Filter.LibraryAll"), facets.libraries.map(lib => ({ value: lib, label: libraryLabel(lib) })), filterState.library ?? "");
      fillSelect(pairingSelect, t("Filter.PairingAll"), facets.pairingStatuses.map(st => ({ value: st, label: pairingLabel(st) })), filterState.pairingStatus ?? "");
      if (allEntries.length > 0) {
        filterState.rarity = raritySelect.value || null;
        filterState.itemType = itemTypeSelect.value || null;
        filterState.className = classSelect.value || null;
        filterState.subclassShortName = subclassSelect.value || null;
        filterState.level = levelSelect.value === "" ? null : Number(levelSelect.value);
        filterState.featureType = featureTypeSelect.value || null;
        filterState.subprop = subpropSelect.value || null;
        filterState.rulesEdition = /** @type {any} */ (editionSelect.value || null);
        filterState.source = sourceSelect.value || null;
        filterState.library = /** @type {any} */ (librarySelect.value || null);
        filterState.pairingStatus = /** @type {any} */ (pairingSelect.value || null);
      }
    },
    filterEntries: allEntries => {
      const sourceCatalog = getSourceCatalog();
      const filtered = filterGenericEntityIndex(allEntries, filterState, { sourceCatalog });
      return sortGenericEntityIndex(filtered, sortMode, {
        lang: getLang(),
        sourceCatalog,
      });
    },
    resetFilters,
    renderEmptyList: (listContainer, { allEntries }) => {
      const msg = !ctx.getSnapshotId()
        ? t("Snapshot.None")
        : indexLoading
          ? t("Browser.LoadingEntity")
          : allEntries.length === 0
            ? tf("Browser.NoEntitiesInSnapshot", { entity: t(`Entity.${activeEntityType}`) })
            : t("Browser.NoEntityMatches");
      listContainer.append(el("p", msg, "np-muted np-list-empty"));
    },
    renderRow: (entry, { selectedKey, selectEntry }) => {
      const rowBtn = /** @type {HTMLButtonElement} */ (el("button", null, "np-row"));
      rowBtn.type = "button";
      rowBtn.dataset.key = entry.key;
      rowBtn.dataset.entityType = entry.prop;
      rowBtn.setAttribute("aria-pressed", String(entry.key === selectedKey));
      attachEntityDragPayload(rowBtn, {
        prop: entry.prop,
        key: entry.key,
        getSnapshotId: ctx.getSnapshotId,
        findExistingWorldDocument,
      });

      const rowHead = el("span", null, "np-row-head");
      const title = el("strong", entry.chineseName || entry.englishName || entry.key, "np-row-title");
      const sourceBadge = createSourceBadge(entry.source, { library: entry.library, variant: "row" });
      rowHead.append(title, sourceBadge);

      const metaBits = [
        entry.className ?? "",
        entry.subclassShortName ?? "",
        typeof entry.level === "number" ? tf("Entity.LevelN", { level: entry.level }) : "",
        entry.rarity && entry.rarity !== "none" ? labels.rarity(entry.rarity) : "",
        entry.subprop && entry.subprop !== entry.prop ? translateCode(t, "Subprop", entry.subprop.toLowerCase()) : "",
        editionLabel(entry.rulesEdition),
      ].filter(Boolean);
      const meta = el("span", metaBits.join(" · "), "np-row-meta");
      rowBtn.append(rowHead, meta);
      rowBtn.onclick = () => selectEntry(entry.key);
      return rowBtn;
    },
    fetchPreview: async (key, entry) => {
      if (typeof importer.loadEntityRecordForKey !== "function" || typeof importer.prepareEntityDocument !== "function") {
        throw new Error("Importer does not support generic entity previews.");
      }
      const { record } = await importer.loadEntityRecordForKey(activeEntityType, key, entry);
      const prepared = await importer.prepareEntityDocument(activeEntityType, record, {
        snapshotId: ctx.getSnapshotId() ?? undefined,
        nameMode: ctx.getNameMode(),
        descriptionLanguage: ctx.getDescLang(),
        materializeDependencies: false,
      });
      const externalAutomation = prepared.documentName === "Item" && typeof probeExternalAutomations === "function"
        ? await probeExternalAutomations(prepared.document).catch(() => null)
        : null;
      return { ...prepared, externalAutomation };
    },
    renderDetail: (detailPane, { allEntries, previewResult, previewError, previewLoading, loadPreview }) => {
      if (!ctx.getSnapshotId()) {
        detailPane.append(el("p", t("Snapshot.None"), "np-muted"));
        return;
      }
      if (indexLoading || previewLoading) {
        detailPane.append(el("p", t("Browser.LoadingEntity"), "np-muted"));
        return;
      }
      if (previewError) {
        detailPane.append(el("p", previewError, "np-error-inline"));
        return;
      }
      if (allEntries.length === 0) {
        detailPane.append(el("p", tf("Browser.NoEntitiesInSnapshot", { entity: t(`Entity.${activeEntityType}`) }), "np-muted"));
        return;
      }
      if (!previewResult) {
        detailPane.append(el("p", t("Browser.SelectEntity"), "np-muted"));
        return;
      }

      const doc = previewResult.document;
      const npFlags = doc.flags.neptunium;
      const docName = previewResult.documentName;

      const detailHeader = el("div", null, "np-detail-header");
      const imgSrc = "img" in doc && typeof doc.img === "string"
        ? doc.img
        : (npFlags.prop === "table" ? DEFAULT_TABLE_IMG : (npFlags.prop === "action" ? DEFAULT_ACTION_IMG : DEFAULT_CONDITION_IMG));
      const icon = /** @type {HTMLImageElement} */ (el("img", null, "np-detail-img"));
      icon.src = imgSrc;
      icon.alt = doc.name;
      attachEntityDragPayload(icon, {
        prop: npFlags.prop,
        key: npFlags.key,
        getSnapshotId: ctx.getSnapshotId,
        findExistingWorldDocument,
      });

      const titleBlock = el("div", null, "np-detail-title-block");
      titleBlock.append(
        el("h2", doc.name, "np-detail-title"),
        el("p", npFlags.englishName && npFlags.englishName !== doc.name
          ? npFlags.englishName
          : `${resolveSource(npFlags.source).abbreviation} · ${t(`Entity.${npFlags.prop}`)}`, "np-detail-subtitle"),
      );
      detailHeader.append(icon, titleBlock);

      const pills = el("div", null, "np-pills");
      pills.append(
        createSourceBadge(npFlags.source, {
          library: npFlags.library,
          page: "system" in doc ? /** @type {any} */ (doc.system)?.source?.page : null,
          variant: "pill",
        }),
        el("span", editionLabel(npFlags.rulesEdition), `np-pill np-edition-${npFlags.rulesEdition}`),
        el("span", pairingLabel(npFlags.pairingStatus), `np-pill np-pairing-${npFlags.pairingStatus}`),
        el("span", t(`Automation.${npFlags.automationSource}`), "np-pill np-pill-auto"),
        el("span", labels.documentName(docName), "np-pill"),
      );
      if (previewResult.externalAutomation?.available && previewResult.externalAutomation.sources.length > 0) {
        const externalLabels = previewResult.externalAutomation.sources.map(formatExternalSourceShortLabel).join(" / ");
        pills.append(el("span", tf("ExternalAutomation.Badge", { sources: externalLabels }), "np-pill np-pill-external"));
      }

      const targets = typeof importer.listEntityImportTargets === "function"
        ? importer.listEntityImportTargets(npFlags.prop)
        : [];
      const controls = buildEntityImportControls({
        el,
        t,
        tf,
        targets,
        importButtonLabel: t("Actions.ImportEntity"),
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
        importButtonSlot,
        feedback: ctx.feedback,
        onMutationComplete: ctx.onMutationComplete,
        runImport: async (targetId, importOptions) => {
          /** @type {unknown} */
          let imported = null;
          if (typeof importer.importEntityByKey === "function") {
            imported = await importer.importEntityByKey(npFlags.prop, npFlags.key, targetId, {
              snapshotId: ctx.getSnapshotId() ?? undefined,
              nameMode: ctx.getNameMode(),
              descriptionLanguage: ctx.getDescLang(),
              ...(importOptions?.preferExternalAutomation !== undefined
                ? { preferExternalAutomation: importOptions.preferExternalAutomation }
                : {}),
            });
          } else if (typeof importer.importEntityData === "function") {
            imported = await importer.importEntityData(npFlags.prop, doc, targetId, importOptions);
          }
          const appliedSource = getAppliedMedkitSource(/** @type {any} */ (imported)?.flags ?? imported);
          if (appliedSource && appliedSource !== NEPTUNIUM_MEDKIT_SOURCE) {
            return tf("Notice.ImportedWithExternal", {
              name: doc.name,
              source: formatExternalSourceShortLabel(appliedSource) || appliedSource,
            });
          }
          return tf("Notice.ImportedEntity", { name: doc.name });
        },
      });

      detailPane.append(detailHeader, pills, controls);

      const warnBox = buildConversionWarningBox(el, t, formatNotice, previewResult, npFlags.degradationReasons);
      if (warnBox) detailPane.append(warnBox);

      // Render tailored body by Foundry document kind
      if (docName === "RollTable") {
        const tbl = /** @type {Dnd5eRollTableDocumentData} */ (doc);
        const grid = el("dl", null, "np-props-grid");
        grid.append(el("dt", t("Field.RollFormula")), el("dd", tbl.formula));
        grid.append(el("dt", t("Field.TableRows")), el("dd", String(tbl.results.length)));
        detailPane.append(grid);

        if (tbl.description) {
          const intro = el("div", null, "np-description");
          intro.innerHTML = tbl.description;
          detailPane.append(intro);
        }

        const tableEl = el("table", null, "np-entity-table");
        const thead = el("thead");
        const hr = el("tr");
        hr.append(el("th", tbl.formula), el("th", t("Field.TableResult")));
        thead.append(hr);
        const tbody = el("tbody");
        for (const r of tbl.results) {
          const tr = el("tr");
          const rangeText = r.range[0] === r.range[1] ? String(r.range[0]) : `${r.range[0]}–${r.range[1]}`;
          const cell = el("td");
          cell.innerHTML = r.description || r.name;
          tr.append(el("td", rangeText), cell);
          tbody.append(tr);
        }
        tableEl.append(thead, tbody);
        detailPane.append(tableEl);
        return;
      }

      if (docName === "JournalEntry") {
        const journal = /** @type {Dnd5eJournalDocumentData} */ (doc);
        const body = el("div", null, "np-description");
        body.innerHTML = journal.pages.map(p => p.text.content).join("\n") || `<p class="np-muted">-</p>`;
        detailPane.append(body);
        return;
      }

      // Standard dnd5e Item preview
      const itemDoc = /** @type {Dnd5eGenericItemDocumentData} */ (doc);
      const sys = /** @type {Record<string, any>} */ (itemDoc.system ?? {});
      const propsGrid = el("dl", null, "np-props-grid");
      const addProp = (/** @type {string} */ k, /** @type {string} */ v) => {
        if (v) propsGrid.append(el("dt", k), el("dd", v));
      };
      addProp(t("Field.ItemType"), [
        labels.itemType(itemDoc.type),
        labels.itemTypeValue(itemDoc.type, sys.type?.value),
        labels.itemSubtype(itemDoc.type, sys.type?.value, sys.type?.subtype),
      ].filter(Boolean).join(" / "));
      if (sys.rarity) addProp(t("Field.Rarity"), labels.rarity(String(sys.rarity)));
      if (sys.hd?.denomination) addProp(t("Field.HitDice"), String(sys.hd.denomination));
      if (sys.classIdentifier) addProp(t("Field.ParentClass"), String(sys.classIdentifier));
      if (sys.requirements) addProp(t("Field.Requirements"), String(sys.requirements));
      if (sys.armor?.value) addProp(t("Field.ArmorClass"), String(sys.armor.value));
      if (sys.price?.value) addProp(t("Field.Price"), `${sys.price.value} ${labels.currency(sys.price.denomination || "gp")}`);
      if (sys.weight?.value) addProp(t("Field.Weight"), `${sys.weight.value} ${labels.weightUnit(sys.weight.units || "lb")}`);
      if (sys.movement?.walk) addProp(t("Field.Speed"), `${sys.movement.walk} ${labels.distanceUnit(sys.movement.units || "ft")}`);
      if (sys.senses?.ranges?.darkvision) {
        addProp(
          t("Field.Senses"),
          `${labels.sense("darkvision")} ${sys.senses.ranges.darkvision} ${labels.distanceUnit(sys.senses.units || "ft")}`,
        );
      }
      const actCount = sys.activities && typeof sys.activities === "object" ? Object.keys(sys.activities).length : 0;
      const advCount = Array.isArray(sys.advancement) ? sys.advancement.length : 0;
      addProp(
        t("Field.Automation"),
        tf("Field.EntityAutomationSummary", {
          source: t(`Automation.${npFlags.automationSource}`),
          activities: actCount,
          advancements: advCount,
          effects: itemDoc.effects.length,
        }),
      );
      detailPane.append(propsGrid);

      const progBlock = buildProgressionPreview(el, t, tf, itemDoc);
      if (progBlock) detailPane.append(progBlock);

      const descSection = el("div", null, "np-description");
      descSection.innerHTML = sys.description?.value || `<p class="np-muted">-</p>`;
      detailPane.append(descSection);
    },
  });

  const viewWrapper = el("section", null, "np-view np-compendium-view");
  viewWrapper.append(switcherBar, shell.element);

  /**
   * Lazily load `index/<activeEntityType>.json` for the current snapshot.
   * @param {{ activate?: boolean, force?: boolean }} [opts]
   */
  async function loadCurrentIndex(opts = {}) {
    const snapId = ctx.getSnapshotId();
    const storePath = getStorePath();
    const nextLoadKey = snapId ? `${storePath}|${snapId}|${activeEntityType}` : null;
    if (!opts.force && nextLoadKey && nextLoadKey === loadedSnapshotKey) {
      syncFacetVisibility();
      if (opts.activate) await shell.onActivate();
      return;
    }

    const seq = ++indexLoadSeq;
    indexLoading = true;
    loadedSnapshotKey = null;
    syncFacetVisibility();
    shell.setEntries([], { preserveSelection: true });

    if (!snapId || typeof snapshotClient.fetchEntityIndex !== "function") {
      indexLoading = false;
      shell.render();
      return;
    }

    try {
      const entries = await snapshotClient.fetchEntityIndex(storePath, snapId, activeEntityType);
      if (seq !== indexLoadSeq) return;
      indexLoading = false;
      loadedSnapshotKey = nextLoadKey;
      shell.setEntries(entries);
      if (opts.activate) {
        await shell.onActivate();
      }
    } catch (error) {
      if (seq !== indexLoadSeq) return;
      indexLoading = false;
      ctx.feedback.failure(error instanceof Error ? error.message : String(error));
      shell.setEntries([]);
    }
  }

  /**
   * Switch active M5/M6 category, resetting category-specific filters and lazily loading its index.
   * @param {GenericEntityType} nextType
   * @param {{ activate?: boolean, force?: boolean }} [opts]
   */
  async function setEntityType(nextType, opts = {}) {
    if (!GENERIC_ENTITY_TAB_CONFIGS[nextType]) return;
    if (nextType !== activeEntityType) {
      activeEntityType = nextType;
      resetFilters();
      shell.resetViewState();
      emitTabState();
    }
    await loadCurrentIndex(opts);
  }

  // Bind filter listeners
  searchInput.oninput = () => { filterState.text = searchInput.value; shell.onFilterChange(); };
  raritySelect.onchange = () => { filterState.rarity = raritySelect.value || null; shell.onFilterChange(); };
  itemTypeSelect.onchange = () => { filterState.itemType = itemTypeSelect.value || null; shell.onFilterChange(); };
  classSelect.onchange = () => { filterState.className = classSelect.value || null; shell.onFilterChange(); };
  subclassSelect.onchange = () => { filterState.subclassShortName = subclassSelect.value || null; shell.onFilterChange(); };
  levelSelect.onchange = () => { filterState.level = levelSelect.value === "" ? null : Number(levelSelect.value); shell.onFilterChange(); };
  featureTypeSelect.onchange = () => { filterState.featureType = featureTypeSelect.value || null; shell.onFilterChange(); };
  subpropSelect.onchange = () => { filterState.subprop = subpropSelect.value || null; shell.onFilterChange(); };
  editionSelect.onchange = () => { filterState.rulesEdition = /** @type {any} */ (editionSelect.value || null); shell.onFilterChange(); };
  sourceSelect.onchange = () => { filterState.source = sourceSelect.value || null; shell.onFilterChange(); };
  librarySelect.onchange = () => { filterState.library = /** @type {any} */ (librarySelect.value || null); shell.onFilterChange(); };
  pairingSelect.onchange = () => { filterState.pairingStatus = /** @type {any} */ (pairingSelect.value || null); shell.onFilterChange(); };
  sortSelect.onchange = () => {
    sortMode = isGenericEntitySortMode(sortSelect.value) ? sortSelect.value : "default";
    shell.invalidateRows();
    shell.onFilterChange();
  };

  /**
   * Snapshot Compendium tab category, filter, sort, selection, page, and scroll state.
   * @returns {BrowserCompendiumTabState}
   */
  const getState = () => ({
    entityType: activeEntityType,
    filters: { ...filterState },
    sortMode,
    ...shell.getViewState(),
  });

  const emitTabState = () => {
    onStateChange?.(getState());
  };

  syncFacetVisibility();

  return {
    element: viewWrapper,
    getEntityType: () => activeEntityType,
    getState,
    setEntityType,
    invalidateSnapshot() {
      loadedSnapshotKey = null;
      shell.setEntries([], { preserveSelection: true });
    },
    async onActivate() {
      await loadCurrentIndex({ activate: true });
    },
    /**
     * Switch to `entityType` if provided and focus/preview `key`.
     * @param {GenericEntityType | null} entityType
     * @param {string} key
     * @returns {Promise<boolean>}
     */
    async focusEntity(entityType, key) {
      if (entityType && GENERIC_ENTITY_TAB_CONFIGS[entityType]) {
        await setEntityType(entityType, { activate: false });
      } else {
        await loadCurrentIndex({ activate: false });
      }
      return shell.focusKey(key);
    },
    render() {
      syncFacetVisibility();
      shell.render();
    },
    captureScroll() {
      shell.captureScroll();
    },
    restoreScroll() {
      shell.restoreScroll();
    },
  };
}
