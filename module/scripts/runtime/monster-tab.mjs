// @ts-check

import { buildNeptuniumDragData, buildVirtualCompendiumUuid } from "../domain/ecosystem.mjs";
import { computeProficiencyBonus } from "../domain/monster-converter.mjs";
import { extractMonsterFacets, filterMonsterIndex } from "../domain/monster-index.mjs";

/** @typedef {import('../../../types/fiveetools.d.ts').LibraryKind} LibraryKind */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').ImportTargetDescriptor} ImportTargetDescriptor */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').MonsterIndexFilter} MonsterIndexFilter */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').MonsterPreviewResult} MonsterPreviewResult */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellDescriptionLanguage} SpellDescriptionLanguage */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellDisplayNameMode} SpellDisplayNameMode */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellImporter} SpellImporter */
/** @typedef {import('../../../types/snapshot.d.ts').MonsterIndexEntry} MonsterIndexEntry */
/** @typedef {import('../../../types/snapshot.d.ts').ResolvedSourceDisplay} ResolvedSourceDisplay */
/** @typedef {import('../../../types/snapshot.d.ts').SourceCatalogEntry} SourceCatalogEntry */

const PAGE_SIZE = 50;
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
 * Summarize embedded item's primary activity badge for preview cards.
 * @param {Record<string, unknown>} system
 * @returns {string}
 */
function summarizeItemActivity(system) {
  const actMap = system.activities && typeof system.activities === "object" && !Array.isArray(system.activities)
    ? Object.values(/** @type {Record<string, Record<string, unknown>>} */ (system.activities))
    : [];
  const parts = [];

  const uses = /** @type {{ max?: string, recovery?: Array<{ period?: string, formula?: string }> } | undefined} */ (system.uses);
  const rech = uses?.recovery?.find(r => r.period === "recharge");
  if (rech) {
    parts.push(`Recharge ${rech.formula === "6" || !rech.formula ? "6" : `${rech.formula}–6`}`);
  } else if (uses?.max) {
    parts.push(`${uses.max} uses`);
  }

  for (const act of actMap) {
    if (act.type === "attack") {
      const atk = /** @type {{ bonus?: string } | undefined} */ (act.attack);
      if (atk?.bonus) {
        parts.push(atk.bonus.startsWith("-") ? `${atk.bonus} to hit` : `+${atk.bonus} to hit`);
      }
    } else if (act.type === "save") {
      const save = /** @type {{ ability?: string[], dc?: { formula?: string } } | undefined} */ (act.save);
      if (save?.dc?.formula) {
        const ab = save.ability?.[0] ? `${save.ability[0].toUpperCase()} ` : "";
        parts.push(`${ab}DC ${save.dc.formula}`);
      }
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
 *   editionLabel: (edition: string) => string,
 *   libraryLabel: (library: string) => string,
 *   pairingLabel: (status: string) => string,
 *   getSourceCatalog: () => ReadonlyMap<string, SourceCatalogEntry>,
 *   resolveSource: (rawSource: string, page?: string | number | null) => ResolvedSourceDisplay,
 *   createSourceBadge: (rawSource: string, options?: { library?: LibraryKind | string, page?: string | number | null, variant?: "row" | "pill" }) => HTMLElement,
 *   buildSourceSelectItems: (sources: readonly string[]) => Array<{ value: string, label: string, title?: string }>,
 *   importer: SpellImporter,
 *   findExistingWorldDocument?: ((prop: "spell" | "monster", key: string, snapshotId?: string | null) => { uuid: string, document?: unknown } | null) | null,
 *   notify: (level: "info" | "warn" | "error", msg: string) => void,
 *   getSnapshotId: () => string | null,
 *   getStorePath: () => string,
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
export function createMonsterTabController(ctx) {
  const {
    el,
    fillSelect,
    t,
    tf,
    editionLabel,
    libraryLabel,
    pairingLabel,
    getSourceCatalog,
    createSourceBadge,
    buildSourceSelectItems,
    importer,
    findExistingWorldDocument = null,
    notify,
  } = ctx;

  /** @type {MonsterIndexEntry[]} */
  let allEntries = [];
  /** @type {MonsterIndexEntry[]} */
  let filteredEntries = [];
  /** @type {string | null} */
  let selectedKey = null;
  /** @type {MonsterPreviewResult | null} */
  let previewResult = null;
  /** @type {string | null} */
  let previewError = null;
  let previewLoading = false;
  let previewSeq = 0;
  let page = 0;

  /** @type {MonsterIndexFilter} */
  const filterState = {
    text: "",
    cr: null,
    type: null,
    size: null,
    source: null,
    rulesEdition: null,
    library: null,
    pairingStatus: null,
    spellcasterOnly: false,
    legendaryOnly: false,
  };

  const view = el("section", null, "np-view np-monsters-view");
  const filterBar = el("div", null, "np-filter-bar");

  const searchInput = /** @type {HTMLInputElement} */ (el("input", null, "np-search"));
  searchInput.type = "search";
  searchInput.placeholder = t("Filter.MonsterSearchPlaceholder");
  searchInput.setAttribute("aria-label", t("Filter.MonsterSearchPlaceholder"));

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

  const spellcasterLabel = el("label", null, "np-checkbox-label");
  const spellcasterChk = /** @type {HTMLInputElement} */ (el("input"));
  spellcasterChk.type = "checkbox";
  spellcasterLabel.append(spellcasterChk, ` ${t("Filter.SpellcasterOnly")}`);

  const legendaryLabel = el("label", null, "np-checkbox-label");
  const legendaryChk = /** @type {HTMLInputElement} */ (el("input"));
  legendaryChk.type = "checkbox";
  legendaryLabel.append(legendaryChk, ` ${t("Filter.LegendaryOnly")}`);

  const countSummary = el("span", "", "np-count-summary");

  filterBar.append(
    searchInput,
    crSelect,
    typeSelect,
    sizeSelect,
    editionSelect,
    sourceSelect,
    librarySelect,
    pairingSelect,
    spellcasterLabel,
    legendaryLabel,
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
  detailPane.setAttribute("aria-label", t("Browser.MonsterDetailLabel"));

  splitBody.append(rail, detailPane);
  view.append(filterBar, splitBody);

  const typeLabel = (/** @type {string} */ rawType) => {
    const clean = rawType.trim().toLowerCase();
    const localized = t(`CreatureType.${clean}`);
    return localized !== `NEPTUNIUM.CreatureType.${clean}` ? localized : (rawType || "-");
  };

  const sizeLabel = (/** @type {string} */ rawSize) => {
    const code = rawSize.trim().toUpperCase();
    const localized = t(`Size.${code}`);
    return localized !== `NEPTUNIUM.Size.${code}` ? localized : (rawSize || "-");
  };

  const populateFacets = () => {
    const facets = extractMonsterFacets(allEntries);
    fillSelect(
      crSelect,
      t("Filter.CrAll"),
      facets.crs.map(cr => ({ value: cr, label: `CR ${cr}` })),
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
  };

  const renderDetail = () => {
    detailPane.replaceChildren();
    const resolvedSnapshotId = ctx.getSnapshotId();

    if (!resolvedSnapshotId) {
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
    portrait.draggable = true;
    portrait.ondragstart = event => {
      const snapId = ctx.getSnapshotId();
      const existing = typeof findExistingWorldDocument === "function"
        ? findExistingWorldDocument("monster", npFlags.key, snapId)
        : null;
      const dragData = buildNeptuniumDragData({
        prop: "monster",
        key: npFlags.key,
        uuid: buildVirtualCompendiumUuid("monster", npFlags.key),
        snapshotId: snapId,
        existingWorldActorUuid: existing?.uuid ?? null,
      });
      event?.dataTransfer?.setData("text/plain", JSON.stringify(dragData));
    };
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
      el("span", `CR ${entryMeta?.cr ?? doc.system.details.cr ?? "—"}`, "np-pill"),
    );

    const controls = el("div", null, "np-import-controls");

    const nameModeLabel = el("label", t("Controls.NameMode"), "np-control-label");
    const nameModeSel = /** @type {HTMLSelectElement} */ (el("select", null, "np-select"));
    const currentNameMode = ctx.getNameMode();
    fillSelect(nameModeSel, t("NameMode.zh"), [
      { value: "bilingual", label: t("NameMode.bilingual") },
      { value: "en", label: t("NameMode.en") },
    ], currentNameMode === "zh" ? "" : currentNameMode);
    nameModeSel.firstElementChild?.setAttribute("value", "zh");
    nameModeSel.value = currentNameMode;
    nameModeSel.onchange = () => {
      ctx.setNameMode(/** @type {SpellDisplayNameMode} */ (nameModeSel.value || "zh"));
      void loadPreview(npFlags.key);
    };
    nameModeLabel.append(nameModeSel);

    const descLangLabel = el("label", t("Controls.DescriptionLanguage"), "np-control-label");
    const descLangSel = /** @type {HTMLSelectElement} */ (el("select", null, "np-select"));
    const currentDescLang = ctx.getDescLang();
    fillSelect(descLangSel, t("DescLang.zh"), [
      { value: "en", label: t("DescLang.en") },
      { value: "bilingual", label: t("DescLang.bilingual") },
    ], currentDescLang === "zh" ? "" : currentDescLang);
    descLangSel.firstElementChild?.setAttribute("value", "zh");
    descLangSel.value = currentDescLang;
    descLangSel.onchange = () => {
      ctx.setDescLang(/** @type {SpellDescriptionLanguage} */ (descLangSel.value || "zh"));
      void loadPreview(npFlags.key);
    };
    descLangLabel.append(descLangSel);

    /** @type {ImportTargetDescriptor[]} */
    const targets = importer.listMonsterImportTargets();
    const targetLabel = el("label", t("Controls.Target"), "np-control-label");
    const targetSel = /** @type {HTMLSelectElement} */ (el("select", null, "np-select np-target-select"));
    for (const tgt of targets) {
      const opt = /** @type {HTMLOptionElement} */ (el("option", tgt.label));
      opt.value = tgt.id;
      targetSel.append(opt);
    }
    targetLabel.append(targetSel);

    const importBtn = /** @type {HTMLButtonElement} */ (el("button", t("Actions.ImportMonster"), "np-btn np-btn-primary"));
    importBtn.type = "button";
    importBtn.disabled = targets.length === 0 || ctx.getBusy();
    importBtn.onclick = async () => {
      if (ctx.getBusy() || !previewResult) return;
      ctx.setBusy(true);
      importBtn.disabled = true;
      ctx.setGlobalError(null);
      try {
        await importer.importMonsterData(
          previewResult.document,
          targetSel.value,
          previewResult.spellReferences,
          {
            snapshotId: ctx.getSnapshotId() ?? undefined,
            nameMode: ctx.getNameMode(),
            descriptionLanguage: ctx.getDescLang(),
          },
        );
        const okMsg = tf("Notice.ImportedMonster", { name: previewResult.document.name });
        ctx.setStatusBanner(okMsg);
        notify("info", okMsg);
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        ctx.setGlobalError(msg);
        notify("error", msg);
      } finally {
        ctx.setBusy(false);
        ctx.onMutationComplete();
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
      warnBox.append(ul);
      detailPane.append(warnBox);
    }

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
    addStat(t("Field.Challenge"), `CR ${entryMeta?.cr ?? doc.system.details.cr ?? "—"} (PB +${pb})`);

    const mv = doc.system.attributes.movement;
    const speedParts = ["walk", "fly", "climb", "swim", "burrow"]
      .map(mode => {
        const val = mv[mode];
        if (typeof val !== "number" || val <= 0) return null;
        return `${mode} ${val} ft.${mode === "fly" && mv.hover ? " (hover)" : ""}`;
      })
      .filter(Boolean);
    addStat(t("Field.Speed"), speedParts.join(", "));

    const senseParts = Object.entries(doc.system.attributes.senses.ranges)
      .map(([k, v]) => `${k} ${v} ft.`);
    if (doc.system.attributes.senses.special) {
      senseParts.push(doc.system.attributes.senses.special);
    }
    addStat(t("Field.Senses"), senseParts.join(", "));

    const skillText = Object.entries(doc.system.skills)
      .map(([k, sk]) => {
        const abilityScore = doc.system.abilities[k === "prc" ? "wis" : "dex"]?.value ?? 10;
        const custom = sk.bonuses.check ? ` (${sk.bonuses.check})` : "";
        return `${k.toUpperCase()} x${sk.value}${custom}`;
      });
    // Render human-friendly save/skill summary from ability scores + skills.
    const saveEntries = ABILITY_ORDER
      .map(ab => {
        const abObj = doc.system.abilities[ab];
        if (!abObj || (!abObj.proficient && !abObj.bonuses.save)) return null;
        const base = Math.floor((abObj.value - 10) / 2) + (abObj.proficient * pb) + Number(abObj.bonuses.save || 0);
        return `${ab.toUpperCase()} ${base >= 0 ? `+${base}` : base}`;
      })
      .filter(Boolean);
    if (saveEntries.length > 0) {
      addStat(t("Field.SavingThrows"), saveEntries.join(", "));
    }
    if (skillText.length > 0) {
      addStat(t("Field.Skills"), Object.keys(doc.system.skills).map(k => k.toUpperCase()).join(", "));
    }

    const damageSummary = [
      ...doc.system.traits.di.value.map(v => `Immune: ${v}`),
      doc.system.traits.di.custom ? `Immune: ${doc.system.traits.di.custom}` : "",
      ...doc.system.traits.dr.value.map(v => `Resist: ${v}`),
      doc.system.traits.dr.custom ? `Resist: ${doc.system.traits.dr.custom}` : "",
      ...doc.system.traits.dv.value.map(v => `Vuln: ${v}`),
      doc.system.traits.dv.custom ? `Vuln: ${doc.system.traits.dv.custom}` : "",
    ].filter(Boolean);
    if (damageSummary.length > 0) {
      addStat(t("Field.DamageTraits"), damageSummary.join("; "));
    }

    const ciSummary = [...doc.system.traits.ci.value, doc.system.traits.ci.custom].filter(Boolean).join(", ");
    if (ciSummary) addStat(t("Field.ConditionImmunities"), ciSummary);

    const langSummary = [...doc.system.traits.languages.value, doc.system.traits.languages.custom].filter(Boolean).join(", ");
    addStat(t("Field.Languages"), langSummary);

    const resSummary = [
      doc.system.resources.legact.max > 0 ? `Legendary Actions ${doc.system.resources.legact.max}` : null,
      doc.system.resources.legres.max > 0 ? `Legendary Resistance ${doc.system.resources.legres.max}` : null,
      doc.system.resources.lair.value ? `Lair Initiative ${doc.system.resources.lair.initiative ?? 20}` : null,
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
        el("span", ab.toUpperCase(), "np-ability-label"),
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
      const actSummary = summarizeItemActivity(item.system);
      head.append(el("strong", item.name), badge);
      if (actSummary) {
        head.append(el("span", actSummary, "np-pill np-pill-auto"));
      }
      card.append(head);
      const desc = el("div", null, "np-monster-item-desc");
      const descValue = /** @type {{ value?: string } | undefined} */ (item.system.description)?.value ?? "";
      // Content produced exclusively via text-renderer.mjs escapeHtml().
      desc.innerHTML = descValue;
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
  };

  /**
   * Fetch and render statblock preview for one monster key on demand.
   * @param {string} key
   */
  const loadPreview = async key => {
    const currentSeq = ++previewSeq;
    previewLoading = true;
    previewError = null;
    renderDetail();
    try {
      const entry = allEntries.find(e => e.key === key) ?? null;
      const { record } = await importer.loadMonsterRecordForKey(key, entry);
      const result = await importer.prepareMonsterDocument(record, {
        snapshotId: ctx.getSnapshotId() ?? undefined,
        nameMode: ctx.getNameMode(),
        descriptionLanguage: ctx.getDescLang(),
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

  const renderList = () => {
    const sourceCatalog = getSourceCatalog();
    filteredEntries = filterMonsterIndex(allEntries, filterState, { sourceCatalog });
    const totalPages = Math.max(1, Math.ceil(filteredEntries.length / PAGE_SIZE));
    page = Math.max(0, Math.min(page, totalPages - 1));

    countSummary.textContent = tf("Filter.MonsterCountSummary", {
      shown: filteredEntries.length,
      total: allEntries.length,
    });
    pageLabel.textContent = `${page + 1} / ${totalPages}`;
    prevBtn.disabled = page <= 0;
    nextBtn.disabled = page + 1 >= totalPages;

    listContainer.replaceChildren();
    if (!ctx.getSnapshotId()) return;

    if (allEntries.length === 0) {
      listContainer.append(el("p", t("Browser.NoMonstersInSnapshot"), "np-muted"));
      return;
    }

    if (filteredEntries.length === 0) {
      listContainer.append(el("p", t("Browser.NoMonsterMatches"), "np-muted"));
      return;
    }

    const slice = filteredEntries.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
    for (const entry of slice) {
      const row = /** @type {HTMLButtonElement} */ (el("button", null, "np-row"));
      row.type = "button";
      row.dataset.key = entry.key;
      row.setAttribute("aria-pressed", String(entry.key === selectedKey));
      row.draggable = true;
      row.ondragstart = event => {
        const snapId = ctx.getSnapshotId();
        const existing = typeof findExistingWorldDocument === "function"
          ? findExistingWorldDocument("monster", entry.key, snapId)
          : null;
        const dragData = buildNeptuniumDragData({
          prop: "monster",
          key: entry.key,
          uuid: buildVirtualCompendiumUuid("monster", entry.key),
          snapshotId: snapId,
          existingWorldActorUuid: existing?.uuid ?? null,
        });
        event?.dataTransfer?.setData("text/plain", JSON.stringify(dragData));
      };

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
            `CR ${entry.cr || "—"}`,
            typeLabel(entry.type),
            editionLabel(entry.rulesEdition),
          ].join(" · "),
          "np-row-meta",
        ),
      );
      row.onclick = () => {
        selectedKey = entry.key;
        renderList();
        void loadPreview(entry.key);
      };
      listContainer.append(row);
    }
  };

  searchInput.oninput = () => {
    filterState.text = searchInput.value;
    page = 0;
    render();
  };
  crSelect.onchange = () => {
    filterState.cr = crSelect.value || null;
    page = 0;
    render();
  };
  typeSelect.onchange = () => {
    filterState.type = typeSelect.value || null;
    page = 0;
    render();
  };
  sizeSelect.onchange = () => {
    filterState.size = sizeSelect.value || null;
    page = 0;
    render();
  };
  editionSelect.onchange = () => {
    filterState.rulesEdition = /** @type {MonsterIndexFilter["rulesEdition"]} */ (editionSelect.value || null);
    page = 0;
    render();
  };
  sourceSelect.onchange = () => {
    filterState.source = sourceSelect.value || null;
    page = 0;
    render();
  };
  librarySelect.onchange = () => {
    filterState.library = /** @type {MonsterIndexFilter["library"]} */ (librarySelect.value || null);
    page = 0;
    render();
  };
  pairingSelect.onchange = () => {
    filterState.pairingStatus = /** @type {MonsterIndexFilter["pairingStatus"]} */ (pairingSelect.value || null);
    page = 0;
    render();
  };
  spellcasterChk.onchange = () => {
    filterState.spellcasterOnly = spellcasterChk.checked;
    page = 0;
    render();
  };
  legendaryChk.onchange = () => {
    filterState.legendaryOnly = legendaryChk.checked;
    page = 0;
    render();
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
     * @param {MonsterIndexEntry[]} entries
     * @param {boolean} isTabActive
     */
    setEntries(entries, isTabActive) {
      allEntries = Array.isArray(entries) ? entries : [];
      previewResult = null;
      previewError = null;
      populateFacets();
      render();
      if (isTabActive) {
        void this.onActivate();
      }
    },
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
     * Jump to a specific monster key, resetting conflicting filters if necessary, and load its preview.
     * @param {string} key
     * @returns {Promise<boolean>}
     */
    async focusKey(key) {
      if (!key || !allEntries.some(e => e.key === key)) return false;
      const sourceCatalog = getSourceCatalog();
      let currentFiltered = filterMonsterIndex(allEntries, filterState, { sourceCatalog });
      if (!currentFiltered.some(e => e.key === key)) {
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
        currentFiltered = filterMonsterIndex(allEntries, filterState, { sourceCatalog });
      }
      const idx = currentFiltered.findIndex(e => e.key === key);
      if (idx < 0) return false;
      page = Math.floor(idx / PAGE_SIZE);
      selectedKey = key;
      render();
      await loadPreview(key);
      return true;
    },
    render,
  };
}
