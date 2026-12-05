// @ts-check

import { sourceLabel } from "../domain/source-facts.mjs";

import { getEntryRowTitle } from "../domain/index-sort.mjs";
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
  createCommonFacets,
  createEntityTabShell,
  translateCode,
} from "./entity-tab-shell.mjs";
import { createBusyControls } from "./runtime-utils.mjs";
import { buildDeliverySummary } from "./delivery-summary.mjs";

/** @typedef {import('./browser-ui-state.mjs').BrowserMonstersTabState} BrowserMonstersTabState */
/** @typedef {import('../../../types/fiveetools.d.ts').LibraryKind} LibraryKind */
/** @typedef {import('../../../types/fiveetools.d.ts').RulesEdition} RulesEdition */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').BrowserBusyState} BrowserBusyState */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').BrowserFeedback} BrowserFeedback */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eLabelResolver} Dnd5eLabelResolver */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').PluralFormatter} PluralFormatter */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').HtmlEnricher} HtmlEnricher */
/**
 * @template TFacets
 * @typedef {import('../../../types/foundry-dnd5e.d.ts').FacetDescriptor<TFacets>} FacetDescriptor
 */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').MonsterIndexFacets} MonsterIndexFacets */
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

/** `NEPTUNIUM.Monster.SpellFrequency.*` suffixes for each limited-use recovery window. */
const SPELL_USE_PERIOD_KEYS = Object.freeze({ day: "PerDay", rest: "PerRest", week: "PerWeek", year: "PerYear" });

/**
 * Localize how often a monster casts a referenced spell.
 * @param {import('../../../types/foundry-dnd5e.d.ts').MonsterSpellFrequency} frequency
 * @param {{ t: (suffix: string) => string, tf: (suffix: string, data: Record<string, unknown>) => string }} i18n
 * @returns {string}
 */
export function formatMonsterSpellFrequency(frequency, { t, tf }) {
  switch (frequency.kind) {
    case "atWill": return t("Monster.SpellFrequency.AtWill");
    case "ritual": return t("Monster.SpellFrequency.Ritual");
    case "uses": return tf(`Monster.SpellFrequency.${SPELL_USE_PERIOD_KEYS[frequency.per]}`, { count: frequency.count });
    case "cantrip": return t("Spell.Cantrip");
    case "level": return tf("Spell.LevelN", { level: frequency.level });
  }
}

/**
 * Summarize embedded item's primary activity badge for preview cards.
 * @param {import('../../../types/foundry-dnd5e.d.ts').Dnd5eNpcEmbeddedSystemData} system
 * @param {{ tf: (suffix: string, data: Record<string, unknown>) => string, tp: PluralFormatter, labels: Dnd5eLabelResolver }} i18n
 * @returns {string}
 */
function summarizeItemActivity(system, { tf, tp, labels }) {
  const actMap = Object.values(system.activities ?? {});
  const parts = [];

  const uses = system.uses;
  const rech = uses?.recovery?.find(r => r.period === "recharge");
  if (rech) {
    parts.push(tf("Monster.Recharge", { range: rech.formula === "6" || !rech.formula ? "6" : `${rech.formula}–6` }));
  } else if (uses?.max) {
    parts.push(tp("Monster.Uses", Number(uses.max)));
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
 *   getLang?: () => string,
 *   getPreferredEdition?: () => RulesEdition | null,
 *   getUser: () => { isGM?: boolean } | null | undefined,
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
 *   initialState?: Partial<BrowserMonstersTabState> | null,
 *   onStateChange?: ((state: BrowserMonstersTabState) => void) | null,
 * }} ctx
 */
export function createMonsterTabController(ctx) {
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
    createSourceBadge,
    importer,
    findExistingWorldDocument = null,
    enrichHtml = null,
    getLang = () => "en",
    getPreferredEdition = () => null,
    initialState = null,
    onStateChange = null,
  } = ctx;

  /** @type {MonsterSortMode} */
  let sortMode = isMonsterSortMode(initialState?.sortMode) ? initialState.sortMode : "default";

  const sortSelect = /** @type {HTMLSelectElement} */ (el("select", null, "np-select np-sort-select"));
  sortSelect.setAttribute("aria-label", t("Filter.SortLabel"));
  for (const mode of MONSTER_SORT_MODES) {
    const opt = /** @type {HTMLOptionElement} */ (el("option", t(`Sort.Monster.${mode}`)));
    opt.value = mode;
    sortSelect.append(opt);
  }
  sortSelect.value = sortMode;

  const typeLabel = (/** @type {string} */ rawType) => {
    if (!sourceLabel(rawType)) return t("SourceField.Unknown");
    const clean = rawType.trim().toLowerCase();
    const localized = translateCode(t, "CreatureType", clean);
    return localized && localized !== clean ? localized : (rawType || "-");
  };

  const sizeLabel = (/** @type {string} */ rawSize) => {
    if (!sourceLabel(rawSize)) return t("SourceField.Unknown");
    const code = rawSize.trim().toUpperCase();
    const localized = translateCode(t, "Size", code);
    return localized && localized !== code ? localized : (rawSize || "-");
  };

  const crLabel = (/** @type {string | number | null | undefined} */ cr) => tf("Monster.Cr", { cr: typeof cr === "number" ? cr : sourceLabel(cr) || t("SourceField.Unknown") });

  const importBusyControls = createBusyControls(ctx.busy);

  /** @type {Array<FacetDescriptor<MonsterIndexFacets>>} */
  const facets = [
    {
      kind: "select",
      key: "cr",
      allLabel: t("Filter.CrAll"),
      options: values => values.crs.map(cr => ({ value: cr, label: crLabel(cr) })),
    },
    {
      kind: "select",
      key: "type",
      allLabel: t("Filter.TypeAll"),
      options: values => values.types.map(tp => ({ value: tp, label: typeLabel(tp) })),
    },
    {
      kind: "select",
      key: "size",
      allLabel: t("Filter.SizeAll"),
      options: values => values.sizes.map(sz => ({ value: sz, label: sizeLabel(sz) })),
    },
    { kind: "checkbox", key: "spellcasterOnly", label: t("Filter.SpellcasterOnly") },
    { kind: "checkbox", key: "legendaryOnly", label: t("Filter.LegendaryOnly") },
    ...createCommonFacets(ctx),
  ];

  /** @type {ReturnType<typeof createEntityTabShell<MonsterIndexEntry, MonsterPreviewResult, MonsterIndexFacets>>} */
  const shell = createEntityTabShell({
    el,
    t,
    tf,
    viewClass: "np-monsters-view",
    detailAriaLabel: t("Browser.MonsterDetailLabel"),
    listAriaLabel: t("Browser.MonsterListLabel"),
    countSummaryKey: "Filter.MonsterCountSummary",
    searchPlaceholder: t("Filter.MonsterSearchPlaceholder"),
    facets,
    extractFacets: extractMonsterFacets,
    sortControl: sortSelect,
    messages: () => ({
      loading: t("Browser.LoadingMonster"),
      select: t("Browser.SelectMonster"),
      emptySnapshot: t("Browser.NoMonstersInSnapshot"),
      noMatches: t("Browser.NoMonsterMatches"),
    }),
    getSnapshotId: ctx.getSnapshotId,
    getLoadError: ctx.getSnapshotLoadError,
    isGM: () => Boolean(ctx.getUser()?.isGM),
    openSnapshotsTab: ctx.openSnapshotsTab,
    initialState,
    onStateChange: () => {
      emitTabState();
    },
    filterEntries: (allEntries, filters) => {
      const sourceCatalog = getSourceCatalog();
      const filtered = filterMonsterIndex(allEntries, /** @type {MonsterIndexFilter} */ (filters), { sourceCatalog });
      return sortMonsterIndex(filtered, sortMode, {
        lang: getLang(),
        sourceCatalog,
        query: filters.text,
        preferredEdition: getPreferredEdition(),
      });
    },
    createSourceBadge,
    findExistingWorldDocument,
    enrichHtml,
    describeRow: entry => ({
      prop: "monster",
      meta: [crLabel(entry.cr || null), typeLabel(entry.type), sizeLabel(entry.size), editionLabel(entry.rulesEdition)].join(" · "),
    }),
    fetchPreview: async (key, entry) => {
      const { record } = await importer.loadMonsterRecordForKey(key, entry);
      const snapshotId = ctx.getSnapshotId() ?? undefined;
      const prepared = await importer.prepareMonsterDocument(record, {
        snapshotId,
        nameMode: ctx.getNameMode(),
        descriptionLanguage: ctx.getDescLang(),
      });
      const spellReferenceNames = prepared.spellReferences.length > 0
        ? await importer.describeMonsterSpellReferences(prepared.spellReferences, {
          snapshotId,
          rulesEdition: prepared.document.flags.neptunium.rulesEdition,
        })
        : [];
      return { ...prepared, spellReferenceNames };
    },
    renderDocument: (detailPane, previewResult, { allEntries, loadPreview, setRichHtml }) => {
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
        sizeLabel(entryMeta?.size ?? ""),
        typeLabel(entryMeta?.type ?? ""),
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
        el("span", crLabel(entryMeta?.cr ?? doc.system.details.cr), "np-pill"),
      );

      const deliveryBox = buildDeliverySummary({
        el,
        t,
        tf,
        pairingLabel,
        pairingStatus: npFlags.pairingStatus,
        missingSourceFields: npFlags.missingSourceFields,
        automationSource: npFlags.automationSource,
        delivery: previewResult.delivery ?? null,
        isMonster: true,
      });

      const controls = buildEntityImportControls({
        el,
        t,
        tf,
        noTargetsHint: t("ImportTargets.None.Actor"),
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
        busy: ctx.busy,
        importBusyControls,
        feedback: ctx.feedback,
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

      detailPane.append(detailHeader, pills, deliveryBox);

      const warnBox = buildConversionWarningBox(el, t, formatNotice, previewResult, npFlags.degradationReasons);
      if (warnBox) detailPane.append(warnBox);

      const statGrid = el("dl", null, "np-props-grid");
      const addStat = (/** @type {string} */ k, /** @type {string} */ v) => {
        statGrid.append(el("dt", k), el("dd", v || "-"));
      };

      const lacks = (/** @type {string} */ field) => npFlags.missingSourceFields?.includes(field);
      const unknown = t("SourceField.Unknown");
      addStat(t("Field.ArmorClass"), lacks("ac") ? unknown : String(doc.system.attributes.ac.flat ?? "-"));
      const hpText = doc.system.attributes.hp.formula
        ? `${doc.system.attributes.hp.max} (${doc.system.attributes.hp.formula})`
        : String(doc.system.attributes.hp.max);
      addStat(t("Field.HitPoints"), lacks("hp") ? [unknown, doc.system.attributes.hp.formula].filter(Boolean).join(" · ") : hpText);

      const pb = computeProficiencyBonus(doc.system.details.cr);
      addStat(t("Field.Challenge"), doc.system.details.cr == null ? crLabel(entryMeta?.cr) : tf("Monster.ChallengeSummary", { cr: entryMeta?.cr || doc.system.details.cr, pb }));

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
          el("strong", lacks(ab) ? unknown : `${score} (${formatMod(score)})`, "np-ability-score"),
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
        const actSummary = summarizeItemActivity(item.system, { tf, tp, labels });
        head.append(el("strong", item.name), badge);
        if (actSummary) {
          head.append(el("span", actSummary, "np-pill np-pill-auto"));
        }
        card.append(head);
        const desc = el("div", null, "np-monster-item-desc");
        // Content produced exclusively via text-renderer.mjs escapeHtml().
        setRichHtml(desc, item.system.description?.value ?? "");
        card.append(desc);
        itemsSection.append(card);
      }
      detailPane.append(itemsSection);

      if (previewResult.spellReferences.length > 0) {
        const spSection = el("div", null, "np-monster-spells");
        spSection.append(el("h3", `${t("Field.Spellcasting")} (${previewResult.spellReferences.length})`, "np-section-heading"));
        const spList = el("ul", null, "np-spell-ref-list");
        previewResult.spellReferences.forEach((ref, index) => {
          const matched = previewResult.spellReferenceNames?.[index];
          const title = matched ? getEntryRowTitle(matched) : { name: ref.englishName, englishName: null };
          const name = title.englishName ? `${title.name} · ${title.englishName}` : title.name;
          spList.append(el("li", `${name} (${formatMonsterSpellFrequency(ref.frequency, { t, tf })})`));
        });
        spSection.append(spList);
        detailPane.append(spSection);
      }

      if (doc.system.details.biography.value) {
        const bioSection = el("div", null, "np-description");
        setRichHtml(bioSection, doc.system.details.biography.value);
        detailPane.append(bioSection);
      }
      return controls;
    },
  });

  sortSelect.onchange = () => {
    sortMode = isMonsterSortMode(sortSelect.value) ? sortSelect.value : "default";
    shell.invalidateRows();
    shell.onFilterChange();
  };

  /**
   * Snapshot Monsters tab filter, sort, selection, page, and scroll state.
   * @returns {BrowserMonstersTabState}
   */
  const getState = () => ({
    filters: /** @type {MonsterIndexFilter} */ (shell.getFilters()),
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
