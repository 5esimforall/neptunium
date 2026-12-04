// @ts-check

import { computeProficiencyBonus } from "../domain/monster-converter.mjs";
import {
  MONSTER_SORT_MODES,
  extractMonsterFacets,
  filterMonsterIndex,
  isMonsterSortMode,
  sortMonsterIndex,
} from "../domain/monster-index.mjs";
import {
  attachEntityDragPayload,
  buildConversionWarningBox,
  buildEntityImportControls,
  createEntityTabShell,
  translateCode,
} from "./entity-tab-shell.mjs";

/** @typedef {import('./browser-ui-state.mjs').BrowserMonstersTabState} BrowserMonstersTabState */
/** @typedef {import('../../../types/fiveetools.d.ts').LibraryKind} LibraryKind */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eLabelResolver} Dnd5eLabelResolver */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').MonsterIndexFilter} MonsterIndexFilter */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').MonsterPreviewResult} MonsterPreviewResult */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').MonsterSortMode} MonsterSortMode */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellDescriptionLanguage} SpellDescriptionLanguage */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellDisplayNameMode} SpellDisplayNameMode */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellImporter} SpellImporter */
/** @typedef {import('../../../types/snapshot.d.ts').MonsterIndexEntry} MonsterIndexEntry */
/** @typedef {import('../../../types/snapshot.d.ts').ResolvedSourceDisplay} ResolvedSourceDisplay */
/** @typedef {import('../../../types/snapshot.d.ts').SourceCatalogEntry} SourceCatalogEntry */

const ABILITY_ORDER = ["str", "dex", "con", "int", "wis", "cha"];

/**
 * Compute ability modifier string (`+4`, `-1`).
 * @param {number} score
 * @returns {string}
 */
function formatMod(score) {
  const mod = Math.floor((score - 10) / 2);
  return mod >= 0 ? `+${mod}` : String(mod);
}

/**
 * Display an ability abbreviation from `CONFIG.DND5E.abilities`, keeping the conventional uppercase key as fallback.
 * @param {Dnd5eLabelResolver} labels
 * @param {string} ability
 * @returns {string}
 */
function abilityLabel(labels, ability) {
  const label = labels.abilityAbbreviation(ability);
  return label === ability ? ability.toUpperCase() : label;
}

/**
 * Summarize embedded item's primary activity badge for preview cards.
 * @param {import('../../../types/foundry-dnd5e.d.ts').Dnd5eNpcEmbeddedSystemData} system
 * @param {{ tf: (suffix: string, data: Record<string, unknown>) => string, labels: Dnd5eLabelResolver }} i18n
 * @returns {string}
 */
function summarizeItemActivity(system, { tf, labels }) {
  const actMap = Object.values(system.activities ?? {});
  const parts = [];

  const uses = system.uses;
  const rech = uses?.recovery?.find(r => r.period === "recharge");
  if (rech) {
    parts.push(tf("Monster.Recharge", { range: rech.formula === "6" || !rech.formula ? "6" : `${rech.formula}–6` }));
  } else if (uses?.max) {
    parts.push(tf("Monster.Uses", { count: uses.max }));
  }

  for (const act of actMap) {
    if (act.type === "attack" && act.attack?.bonus) {
      parts.push(tf("Monster.ToHit", { bonus: act.attack.bonus.startsWith("-") ? act.attack.bonus : `+${act.attack.bonus}` }));
    } else if (act.type === "save" && act.save?.dc?.formula) {
      const ability = act.save.ability?.[0];
      parts.push(ability
        ? tf("Monster.SaveDc", { ability: abilityLabel(labels, ability), dc: act.save.dc.formula })
        : tf("Monster.Dc", { dc: act.save.dc.formula }));
    }
  }
  return parts.join(" · ");
}

/**
 * Create the interactive controller and DOM subtree for the Neptunium Monsters tab.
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
 *   notify: (level: "info" | "warn" | "error", msg: string) => void,
 *   getLang?: () => string,
 *   getSnapshotId: () => string | null,
 *   getStorePath: () => string,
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
 *   initialState?: Partial<BrowserMonstersTabState> | null,
 *   onStateChange?: ((state: BrowserMonstersTabState) => void) | null,
 * }} ctx
 */
export function createMonsterTabController(ctx) {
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
    createSourceBadge,
    buildSourceSelectItems,
    importer,
    findExistingWorldDocument = null,
    getLang = () => "en",
    notify,
    initialState = null,
    onStateChange = null,
  } = ctx;

  /** @type {MonsterSortMode} */
  let sortMode = isMonsterSortMode(initialState?.sortMode) ? initialState.sortMode : "default";

  const initFilters = initialState?.filters ?? {};
  /** @type {MonsterIndexFilter} */
  const filterState = {
    text: typeof initFilters.text === "string" ? initFilters.text : "",
    cr: initFilters.cr ?? null,
    type: initFilters.type ?? null,
    size: initFilters.size ?? null,
    source: initFilters.source ?? null,
    rulesEdition: initFilters.rulesEdition ?? null,
    library: initFilters.library ?? null,
    pairingStatus: initFilters.pairingStatus ?? null,
    spellcasterOnly: initFilters.spellcasterOnly === true,
    legendaryOnly: initFilters.legendaryOnly === true,
  };

  const searchInput = /** @type {HTMLInputElement} */ (el("input", null, "np-search"));
  searchInput.type = "search";
  searchInput.placeholder = t("Filter.MonsterSearchPlaceholder");
  searchInput.setAttribute("aria-label", t("Filter.MonsterSearchPlaceholder"));
  searchInput.value = filterState.text ?? "";

  const crSelect = /** @type {HTMLSelectElement} */ (el("select", null, "np-select"));
  crSelect.setAttribute("aria-label", t("Filter.CrAll"));
  const typeSelect = /** @type {HTMLSelectElement} */ (el("select", null, "np-select"));
  typeSelect.setAttribute("aria-label", t("Filter.TypeAll"));
  const sizeSelect = /** @type {HTMLSelectElement} */ (el("select", null, "np-select"));
  sizeSelect.setAttribute("aria-label", t("Filter.SizeAll"));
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
  for (const mode of MONSTER_SORT_MODES) {
    const opt = /** @type {HTMLOptionElement} */ (el("option", t(`Sort.Monster.${mode}`)));
    opt.value = mode;
    sortSelect.append(opt);
  }
  sortSelect.value = sortMode;

  const spellcasterLabel = el("label", null, "np-checkbox-label");
  const spellcasterChk = /** @type {HTMLInputElement} */ (el("input"));
  spellcasterChk.type = "checkbox";
  spellcasterChk.checked = Boolean(filterState.spellcasterOnly);
  spellcasterLabel.append(spellcasterChk, ` ${t("Filter.SpellcasterOnly")}`);

  const legendaryLabel = el("label", null, "np-checkbox-label");
  const legendaryChk = /** @type {HTMLInputElement} */ (el("input"));
  legendaryChk.type = "checkbox";
  legendaryChk.checked = Boolean(filterState.legendaryOnly);
  legendaryLabel.append(legendaryChk, ` ${t("Filter.LegendaryOnly")}`);

  const typeLabel = (/** @type {string} */ rawType) => {
    const clean = rawType.trim().toLowerCase();
    const localized = translateCode(t, "CreatureType", clean);
    return localized && localized !== clean ? localized : (rawType || "-");
  };

  const sizeLabel = (/** @type {string} */ rawSize) => {
    const code = rawSize.trim().toUpperCase();
    const localized = translateCode(t, "Size", code);
    return localized && localized !== code ? localized : (rawSize || "-");
  };

  const crLabel = (/** @type {string | number | null | undefined} */ cr) => tf("Monster.Cr", { cr: cr ?? "—" });

  /** @type {ReturnType<typeof createEntityTabShell<MonsterIndexEntry, MonsterPreviewResult>>} */
  const shell = createEntityTabShell({
    el,
    t,
    tf,
    viewClass: "np-monsters-view",
    detailAriaLabel: t("Browser.MonsterDetailLabel"),
    countSummaryKey: "Filter.MonsterCountSummary",
    filterControls: [
      searchInput,
      crSelect,
      typeSelect,
      sizeSelect,
      editionSelect,
      sourceSelect,
      librarySelect,
      pairingSelect,
      sortSelect,
      spellcasterLabel,
      legendaryLabel,
    ],
    initialState,
    onStateChange: () => {
      emitTabState();
    },
    populateFacets: allEntries => {
      const facets = extractMonsterFacets(allEntries);
      fillSelect(
        crSelect,
        t("Filter.CrAll"),
        facets.crs.map(cr => ({ value: cr, label: crLabel(cr) })),
        filterState.cr ?? "",
      );
      fillSelect(
        typeSelect,
        t("Filter.TypeAll"),
        facets.types.map(tp => ({ value: tp, label: typeLabel(tp) })),
        filterState.type ?? "",
      );
      fillSelect(
        sizeSelect,
        t("Filter.SizeAll"),
        facets.sizes.map(sz => ({ value: sz, label: sizeLabel(sz) })),
        filterState.size ?? "",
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
        filterState.cr = crSelect.value || null;
        filterState.type = typeSelect.value || null;
        filterState.size = sizeSelect.value || null;
        filterState.rulesEdition = /** @type {MonsterIndexFilter["rulesEdition"]} */ (editionSelect.value || null);
        filterState.source = sourceSelect.value || null;
        filterState.library = /** @type {MonsterIndexFilter["library"]} */ (librarySelect.value || null);
        filterState.pairingStatus = /** @type {MonsterIndexFilter["pairingStatus"]} */ (pairingSelect.value || null);
      }
    },
    filterEntries: allEntries => {
      const sourceCatalog = getSourceCatalog();
      const filtered = filterMonsterIndex(allEntries, filterState, { sourceCatalog });
      return sortMonsterIndex(filtered, sortMode, {
        lang: getLang(),
        sourceCatalog,
      });
    },
    resetFilters: () => {
      filterState.text = "";
      filterState.cr = null;
      filterState.type = null;
      filterState.size = null;
      filterState.source = null;
      filterState.rulesEdition = null;
      filterState.library = null;
      filterState.pairingStatus = null;
      filterState.spellcasterOnly = false;
      filterState.legendaryOnly = false;
      searchInput.value = "";
      crSelect.value = "";
      typeSelect.value = "";
      sizeSelect.value = "";
      editionSelect.value = "";
      sourceSelect.value = "";
      librarySelect.value = "";
      pairingSelect.value = "";
      spellcasterChk.checked = false;
      legendaryChk.checked = false;
    },
    shouldSkipListRows: () => !ctx.getSnapshotId(),
    renderEmptyList: (listContainer, { allEntries }) => {
      listContainer.append(
        el("p", t(allEntries.length === 0 ? "Browser.NoMonstersInSnapshot" : "Browser.NoMonsterMatches"), "np-muted"),
      );
    },
    renderRow: (entry, { selectedKey, selectEntry }) => {
      const row = /** @type {HTMLButtonElement} */ (el("button", null, "np-row"));
      row.type = "button";
      row.dataset.key = entry.key;
      row.setAttribute("aria-pressed", String(entry.key === selectedKey));
      attachEntityDragPayload(row, {
        prop: "monster",
        key: entry.key,
        getSnapshotId: ctx.getSnapshotId,
        findExistingWorldDocument,
      });

      const primary = entry.chineseName || entry.englishName || entry.key;
      const secondary = entry.chineseName && entry.englishName && entry.chineseName !== entry.englishName
        ? ` · ${entry.englishName}`
        : "";
      const rowHead = el("span", null, "np-row-head");
      rowHead.append(
        el("span", `${primary}${secondary}`, "np-row-title"),
        createSourceBadge(entry.source, { library: entry.library, variant: "row" }),
      );
      row.append(
        rowHead,
        el(
          "span",
          [
            crLabel(entry.cr || null),
            typeLabel(entry.type),
            editionLabel(entry.rulesEdition),
          ].join(" · "),
          "np-row-meta",
        ),
      );
      row.onclick = () => selectEntry(entry.key);
      return row;
    },
    fetchPreview: async (key, entry) => {
      const { record } = await importer.loadMonsterRecordForKey(key, entry);
      return importer.prepareMonsterDocument(record, {
        snapshotId: ctx.getSnapshotId() ?? undefined,
        nameMode: ctx.getNameMode(),
        descriptionLanguage: ctx.getDescLang(),
      });
    },
    renderDetail: (detailPane, { allEntries, previewResult, previewError, previewLoading, loadPreview }) => {
      if (!ctx.getSnapshotId()) {
        const empty = el("div", null, "np-empty-state");
        empty.append(
          el("h3", t("Snapshot.MissingTitle")),
          el("p", t("Snapshot.MissingBody")),
          el("code", `node tools/snapshot.mjs build --store "${ctx.getStorePath()}" --id <snapshot-id> --entities spell,monster`),
        );
        detailPane.append(empty);
        return;
      }

      if (allEntries.length === 0) {
        detailPane.append(el("p", t("Browser.NoMonstersInSnapshot"), "np-muted"));
        return;
      }

      if (previewLoading) {
        detailPane.append(el("p", t("Browser.LoadingMonster"), "np-muted"));
        return;
      }

      if (previewError) {
        detailPane.append(el("p", previewError, "np-error-inline"));
        return;
      }

      if (!previewResult) {
        detailPane.append(el("p", t("Browser.SelectMonster"), "np-muted"));
        return;
      }

      const doc = previewResult.document;
      const npFlags = doc.flags.neptunium;
      const entryMeta = allEntries.find(e => e.key === npFlags.key);

      const detailHeader = el("div", null, "np-detail-header");
      const portrait = /** @type {HTMLImageElement} */ (el("img", null, "np-detail-img"));
      portrait.src = doc.img;
      portrait.alt = doc.name;
      attachEntityDragPayload(portrait, {
        prop: "monster",
        key: npFlags.key,
        getSnapshotId: ctx.getSnapshotId,
        findExistingWorldDocument,
      });

      const titleBlock = el("div", null, "np-detail-title-block");
      const titleH2 = el("h2", doc.name, "np-detail-title");
      const subtitleParts = [
        npFlags.englishName && npFlags.englishName !== doc.name ? npFlags.englishName : null,
        sizeLabel(entryMeta?.size ?? "M"),
        typeLabel(doc.system.details.type.value || doc.system.details.type.custom),
        doc.system.details.alignment || null,
      ].filter(Boolean);
      titleBlock.append(titleH2, el("p", subtitleParts.join(" · "), "np-detail-subtitle"));
      detailHeader.append(portrait, titleBlock);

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
        el("span", crLabel(entryMeta?.cr ?? doc.system.details.cr), "np-pill"),
      );

      const controls = buildEntityImportControls({
        el,
        fillSelect,
        t,
        targets: importer.listMonsterImportTargets(),
        importButtonLabel: t("Actions.ImportMonster"),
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
        runImport: async targetId => {
          await importer.importMonsterData(
            previewResult.document,
            targetId,
            previewResult.spellReferences,
            {
              snapshotId: ctx.getSnapshotId() ?? undefined,
              nameMode: ctx.getNameMode(),
              descriptionLanguage: ctx.getDescLang(),
            },
          );
          return tf("Notice.ImportedMonster", { name: previewResult.document.name });
        },
      });

      detailPane.append(detailHeader, pills, controls);

      const warnBox = buildConversionWarningBox(el, t, formatNotice, previewResult, npFlags.degradationReasons);
      if (warnBox) detailPane.append(warnBox);

      const statGrid = el("dl", null, "np-props-grid");
      const addStat = (/** @type {string} */ k, /** @type {string} */ v) => {
        statGrid.append(el("dt", k), el("dd", v || "-"));
      };

      addStat(t("Field.ArmorClass"), String(doc.system.attributes.ac.flat ?? "-"));
      const hpText = doc.system.attributes.hp.formula
        ? `${doc.system.attributes.hp.max} (${doc.system.attributes.hp.formula})`
        : String(doc.system.attributes.hp.max);
      addStat(t("Field.HitPoints"), hpText);

      const pb = computeProficiencyBonus(doc.system.details.cr);
      addStat(t("Field.Challenge"), tf("Monster.ChallengeSummary", { cr: entryMeta?.cr ?? doc.system.details.cr ?? "—", pb }));

      const mv = doc.system.attributes.movement;
      const moveUnit = labels.distanceUnit(typeof mv.units === "string" && mv.units ? mv.units : "ft");
      const speedParts = ["walk", "fly", "climb", "swim", "burrow"]
        .map(mode => {
          const val = mv[mode];
          if (typeof val !== "number" || val <= 0) return null;
          const hover = mode === "fly" && mv.hover ? ` (${t("Monster.Hover")})` : "";
          return `${labels.movementType(mode)} ${val} ${moveUnit}${hover}`;
        })
        .filter(Boolean);
      addStat(t("Field.Speed"), speedParts.join(", "));

      const senseUnit = labels.distanceUnit(doc.system.attributes.senses.units || "ft");
      const senseParts = Object.entries(doc.system.attributes.senses.ranges)
        .map(([k, v]) => `${labels.sense(k)} ${v} ${senseUnit}`);
      if (doc.system.attributes.senses.special) {
        senseParts.push(doc.system.attributes.senses.special);
      }
      addStat(t("Field.Senses"), senseParts.join(", "));

      const saveEntries = ABILITY_ORDER
        .map(ab => {
          const abObj = doc.system.abilities[ab];
          if (!abObj || (!abObj.proficient && !abObj.bonuses.save)) return null;
          const base = Math.floor((abObj.value - 10) / 2) + (abObj.proficient * pb) + Number(abObj.bonuses.save || 0);
          return `${abilityLabel(labels, ab)} ${base >= 0 ? `+${base}` : base}`;
        })
        .filter(Boolean);
      if (saveEntries.length > 0) {
        addStat(t("Field.SavingThrows"), saveEntries.join(", "));
      }
      const skillKeys = Object.keys(doc.system.skills);
      if (skillKeys.length > 0) {
        addStat(t("Field.Skills"), skillKeys.map(k => labels.skill(k)).join(", "));
      }

      const traits = doc.system.traits;
      const damageSummary = /** @type {const} */ ([
        ["di", "Monster.DamageImmune"],
        ["dr", "Monster.DamageResist"],
        ["dv", "Monster.DamageVulnerable"],
      ])
        .map(([traitKey, labelKey]) => {
          const trait = traits[traitKey];
          const types = [...trait.value.map(v => labels.damageType(v)), trait.custom].filter(Boolean);
          return types.length > 0 ? tf(labelKey, { types: types.join(", ") }) : "";
        })
        .filter(Boolean);
      if (damageSummary.length > 0) {
        addStat(t("Field.DamageTraits"), damageSummary.join("; "));
      }

      const ciSummary = [...traits.ci.value.map(v => labels.condition(v)), traits.ci.custom].filter(Boolean).join(", ");
      if (ciSummary) addStat(t("Field.ConditionImmunities"), ciSummary);

      const langSummary = [...traits.languages.value.map(v => labels.language(v)), traits.languages.custom].filter(Boolean).join(", ");
      addStat(t("Field.Languages"), langSummary);

      const resSummary = [
        doc.system.resources.legact.max > 0 ? tf("Monster.LegendaryActions", { count: doc.system.resources.legact.max }) : null,
        doc.system.resources.legres.max > 0 ? tf("Monster.LegendaryResistance", { count: doc.system.resources.legres.max }) : null,
        doc.system.resources.lair.value ? tf("Monster.LairInitiative", { initiative: doc.system.resources.lair.initiative ?? 20 }) : null,
      ].filter(Boolean);
      if (resSummary.length > 0) {
        addStat(t("Field.LegendaryResources"), resSummary.join(" · "));
      }

      detailPane.append(statGrid);

      const abGrid = el("div", null, "np-abilities-grid");
      for (const ab of ABILITY_ORDER) {
        const score = doc.system.abilities[ab]?.value ?? 10;
        const cell = el("div", null, "np-ability-card");
        cell.append(
          el("span", abilityLabel(labels, ab), "np-ability-label"),
          el("strong", `${score} (${formatMod(score)})`, "np-ability-score"),
        );
        abGrid.append(cell);
      }
      detailPane.append(abGrid);

      const itemsSection = el("div", null, "np-monster-items");
      itemsSection.append(el("h3", `${t("Field.ActionsAndTraits")} (${doc.items.length})`, "np-section-heading"));
      for (const item of doc.items) {
        const card = el("article", null, "np-monster-item");
        const head = el("div", null, "np-monster-item-head");
        const badge = el("span", item.type === "weapon" ? t("ItemKind.weapon") : t("ItemKind.feat"), "np-pill");
        const actSummary = summarizeItemActivity(item.system, { tf, labels });
        head.append(el("strong", item.name), badge);
        if (actSummary) {
          head.append(el("span", actSummary, "np-pill np-pill-auto"));
        }
        card.append(head);
        const desc = el("div", null, "np-monster-item-desc");
        // Content produced exclusively via text-renderer.mjs escapeHtml().
        desc.innerHTML = item.system.description?.value ?? "";
        card.append(desc);
        itemsSection.append(card);
      }
      detailPane.append(itemsSection);

      if (previewResult.spellReferences.length > 0) {
        const spSection = el("div", null, "np-monster-spells");
        spSection.append(el("h3", `${t("Field.Spellcasting")} (${previewResult.spellReferences.length})`, "np-section-heading"));
        const spList = el("ul", null, "np-spell-ref-list");
        for (const ref of previewResult.spellReferences) {
          spList.append(el("li", `${ref.englishName}${ref.frequencyLabel ? ` (${ref.frequencyLabel})` : ""}`));
        }
        spSection.append(spList);
        detailPane.append(spSection);
      }

      if (doc.system.details.biography.value) {
        const bioSection = el("div", null, "np-description");
        bioSection.innerHTML = doc.system.details.biography.value;
        detailPane.append(bioSection);
      }
    },
  });

  searchInput.oninput = () => {
    filterState.text = searchInput.value;
    shell.onFilterChange();
  };
  crSelect.onchange = () => {
    filterState.cr = crSelect.value || null;
    shell.onFilterChange();
  };
  typeSelect.onchange = () => {
    filterState.type = typeSelect.value || null;
    shell.onFilterChange();
  };
  sizeSelect.onchange = () => {
    filterState.size = sizeSelect.value || null;
    shell.onFilterChange();
  };
  editionSelect.onchange = () => {
    filterState.rulesEdition = /** @type {MonsterIndexFilter["rulesEdition"]} */ (editionSelect.value || null);
    shell.onFilterChange();
  };
  sourceSelect.onchange = () => {
    filterState.source = sourceSelect.value || null;
    shell.onFilterChange();
  };
  librarySelect.onchange = () => {
    filterState.library = /** @type {MonsterIndexFilter["library"]} */ (librarySelect.value || null);
    shell.onFilterChange();
  };
  pairingSelect.onchange = () => {
    filterState.pairingStatus = /** @type {MonsterIndexFilter["pairingStatus"]} */ (pairingSelect.value || null);
    shell.onFilterChange();
  };
  sortSelect.onchange = () => {
    sortMode = isMonsterSortMode(sortSelect.value) ? sortSelect.value : "default";
    shell.invalidateRows();
    shell.onFilterChange();
  };
  spellcasterChk.onchange = () => {
    filterState.spellcasterOnly = spellcasterChk.checked;
    shell.onFilterChange();
  };
  legendaryChk.onchange = () => {
    filterState.legendaryOnly = legendaryChk.checked;
    shell.onFilterChange();
  };

  /**
   * Snapshot Monsters tab filter, sort, selection, page, and scroll state.
   * @returns {BrowserMonstersTabState}
   */
  const getState = () => ({
    filters: { ...filterState },
    sortMode,
    ...shell.getViewState(),
  });

  const emitTabState = () => {
    onStateChange?.(getState());
  };

  return {
    ...shell,
    getState,
  };
}
