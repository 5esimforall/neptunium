// @ts-check

import { ALL_ENTITY_TYPES } from "../domain/identity.mjs";
import { isValidSnapshotId } from "../domain/snapshot-contract.mjs";
import { assessSnapshotHealth } from "../domain/snapshot-health.mjs";
import { inspectSelectedCorpusFiles } from "./browser-source-reader.mjs";
import { createBusyControls, readScrollTop, writeScrollTop } from "./runtime-utils.mjs";

/** @typedef {import('../../../types/fiveetools.d.ts').EntityType} EntityType */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').BrowserBusyState} BrowserBusyState */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').BrowserFeedback} BrowserFeedback */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').BrowserFileLike} BrowserFileLike */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').CorpusSourceSelectionSummary} CorpusSourceSelectionSummary */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').RegistryFetchResult} RegistryFetchResult */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SnapshotManager} SnapshotManager */
/** @typedef {import('../../../types/snapshot.d.ts').SnapshotBuildProgress} SnapshotBuildProgress */
/** @typedef {import('../../../types/snapshot.d.ts').SnapshotCounts} SnapshotCounts */
/** @typedef {import('../../../types/snapshot.d.ts').SnapshotHealthFinding} SnapshotHealthFinding */
/** @typedef {import('../../../types/snapshot.d.ts').SnapshotRegistryEntry} SnapshotRegistryEntry */
/** @typedef {import('../../../types/snapshot.d.ts').SourceWarning} SourceWarning */

/**
 * Localize a snapshot timestamp (ISO 8601) for the interface language as a medium date and short time.
 * Foundry's `cn` language code maps to the `zh-CN` locale; an unknown locale falls back to English, and an
 * unparsable timestamp is returned unchanged.
 * @param {string} iso
 * @param {string} lang
 * @param {{ timeZone?: string }} [options] Time zone override; the viewer's local zone by default.
 * @returns {string}
 */
export function formatSnapshotTimestamp(iso, lang, options = {}) {
  const date = new Date(iso);
  if (typeof iso !== "string" || !iso.trim() || Number.isNaN(date.getTime())) return String(iso ?? "");
  /** @type {Intl.DateTimeFormatOptions} */
  const style = { dateStyle: "medium", timeStyle: "short", ...(options.timeZone ? { timeZone: options.timeZone } : {}) };
  const locale = lang.toLowerCase() === "cn" ? "zh-CN" : lang;
  try {
    return new Intl.DateTimeFormat(locale, style).format(date);
  } catch {
    return new Intl.DateTimeFormat("en", style).format(date);
  }
}

/**
 * Create the interactive controller and DOM subtree for the Neptunium Snapshots workbench tab
 * (in-Foundry GM single-source `5etools-uni` snapshot builder, logical archive/restore, and multi-entity breakdown).
 * @param {{
 *   el: (tag: string, text?: string | null, cls?: string | null) => HTMLElement,
 *   fillSelect: (selectEl: HTMLSelectElement, allLabel: string, items: Array<{ value: string, label: string, title?: string }>, currentValue: string) => void,
 *   t: (suffix: string) => string,
 *   tf: (suffix: string, data: Record<string, unknown>) => string,
 *   getLang: () => string,
 *   formatSourceWarning: (warning: SourceWarning) => string,
 *   getUser: () => { isGM?: boolean } | null | undefined,
 *   getSettings: () => { snapshotStorePath: string, activeSnapshotId: string | null },
 *   activateSnapshot: (snapshotId: string) => Promise<void>,
 *   snapshotManager?: SnapshotManager | null,
 *   busy: BrowserBusyState,
 *   feedback: BrowserFeedback,
 *   reloadAll: () => Promise<void>,
 *   onMutationComplete: () => void,
 * }} ctx
 */
export function createSnapshotsTabController(ctx) {
  const {
    el,
    fillSelect,
    t,
    tf,
    getLang,
    formatSourceWarning,
    getUser,
    getSettings,
    activateSnapshot,
    snapshotManager = null,
    busy,
    feedback,
    reloadAll,
    onMutationComplete,
  } = ctx;

  /** @type {RegistryFetchResult | null} */
  let registryState = null;
  /** @type {string | null} */
  let resolvedSnapshotId = null;
  let showArchived = false;

  // Builder state
  let idEditedByUser = false;
  let builderManuallyToggled = false;
  let building = false;
  /** @type {readonly BrowserFileLike[] | null} */
  let pickedCorpusFiles = null;
  /** @type {CorpusSourceSelectionSummary | null} */
  let pickedCorpusSummary = null;
  /** @type {SnapshotBuildProgress | null} */
  let buildProgress = null;
  /** @type {SourceWarning[]} */
  let buildWarnings = [];

  /** @type {Set<string>} */
  const expandedBreakdowns = new Set();
  let savedViewScrollTop = 0;

  const view = el("section", null, "np-view np-snapshots-view");

  // --- 1. GM Snapshot Builder Panel ---
  const builderCard = el("section", null, "np-builder-card");
  const builderDetails = /** @type {HTMLDetailsElement} */ (el("details", null, "np-builder-details"));
  const builderSummary = el("summary", t("Snapshot.Builder.Heading"), "np-builder-summary");
  builderSummary.onclick = () => {
    builderManuallyToggled = true;
  };
  const builderBody = el("div", null, "np-builder-body");
  const builderGrid = el("div", null, "np-builder-grid");

  const idLabel = el("label", t("Snapshot.Builder.SnapshotId"), "np-builder-field");
  const idInput = /** @type {HTMLInputElement} */ (el("input", null, "np-input np-builder-id-input"));
  idInput.type = "text";
  idInput.placeholder = "snap-2026-12-07";
  idLabel.append(idInput);

  const scopeLabel = el("label", t("Snapshot.Builder.EntityScope"), "np-builder-field");
  const scopeSelect = /** @type {HTMLSelectElement} */ (el("select", null, "np-select np-builder-scope-select"));
  fillSelect(scopeSelect, t("Snapshot.Builder.ScopeAll"), [
    { value: "spell-monster", label: t("Snapshot.Builder.ScopeSpellMonster") },
  ], "");
  scopeSelect.firstElementChild?.setAttribute("value", "all");
  scopeSelect.value = "all";
  scopeLabel.append(scopeSelect);

  const corpusField = el("div", null, "np-builder-field np-builder-field-wide");
  corpusField.append(el("span", t("Snapshot.Builder.CorpusFolder"), "np-builder-field-title"));
  const corpusRow = el("div", null, "np-picker-row");
  const corpusDirInput = /** @type {HTMLInputElement} */ (el("input", null, "np-hidden-file-input np-corpus-dir-input"));
  corpusDirInput.type = "file";
  corpusDirInput.hidden = true;
  corpusDirInput.setAttribute("webkitdirectory", "");
  corpusDirInput.setAttribute("multiple", "");
  const corpusPickBtn = /** @type {HTMLButtonElement} */ (el("button", t("Snapshot.Builder.ChooseCorpusFolder"), "np-btn np-btn-secondary np-pick-corpus-btn"));
  corpusPickBtn.type = "button";
  const corpusStatusSpan = el("span", t("Snapshot.Builder.CorpusUnselected"), "np-picker-status np-corpus-status");
  corpusRow.append(corpusDirInput, corpusPickBtn, corpusStatusSpan);
  const corpusHint = el("p", t("Snapshot.Builder.CorpusHint"), "np-muted");
  corpusField.append(corpusRow, corpusHint);

  builderGrid.append(idLabel, scopeLabel, corpusField);

  const builderActions = el("div", null, "np-builder-actions");
  const activateLabel = el("label", null, "np-checkbox-label");
  const activateCheckbox = /** @type {HTMLInputElement} */ (el("input", null, "np-builder-activate-checkbox"));
  activateCheckbox.type = "checkbox";
  activateCheckbox.checked = true;
  activateLabel.append(activateCheckbox, t("Snapshot.Builder.ActivateOnDone"));

  const buildBtn = /** @type {HTMLButtonElement} */ (el("button", t("Snapshot.Builder.BuildButton"), "np-btn np-btn-primary np-build-btn"));
  buildBtn.type = "button";
  builderActions.append(activateLabel, buildBtn);

  const progressBox = el("div", null, "np-progress-box");
  progressBox.hidden = true;
  const progressText = el("p", "", "np-progress-text");
  const progressBar = el("progress", null, "np-progress-bar");
  progressBar.setAttribute("max", "100");
  progressBar.setAttribute("value", "0");
  progressBox.append(progressText, progressBar);

  const warningsBox = el("div", null, "np-warning-box np-builder-warnings");
  warningsBox.hidden = true;

  builderBody.append(builderGrid, builderActions, progressBox, warningsBox);

  // Builder inputs follow the shared busy flag; Build waits for a valid ID and a valid local-5etools selection.
  const builderBusy = createBusyControls(busy);
  for (const control of [idInput, scopeSelect, corpusPickBtn, activateCheckbox]) {
    builderBusy.bind(control);
  }
  builderBusy.bind(buildBtn, () => (
    isValidSnapshotId(idInput.value.trim())
    && Boolean(pickedCorpusSummary?.valid)
  ));
  /** Snapshot card actions follow the shared busy flag; each list render binds its new buttons. */
  const cardBusy = createBusyControls(busy);
  builderDetails.append(builderSummary, builderBody);
  builderCard.append(builderDetails);

  // --- 2. Registry Header & List ---
  const listToolbar = el("div", null, "np-snapshot-toolbar");
  const listHeading = el("h3", "", "np-snapshot-heading");
  const showArchivedLabel = el("label", null, "np-checkbox-label np-show-archived-label");
  const showArchivedCheckbox = /** @type {HTMLInputElement} */ (el("input", null, "np-show-archived-checkbox"));
  showArchivedCheckbox.type = "checkbox";
  showArchivedCheckbox.checked = false;
  const showArchivedText = el("span", "");
  showArchivedLabel.append(showArchivedCheckbox, showArchivedText);
  listToolbar.append(listHeading, showArchivedLabel);

  const snapshotsList = el("div", null, "np-snapshot-list");
  const snapshotsNote = el("p", t("Snapshot.CliHint"), "np-cli-hint");

  view.append(builderCard, listToolbar, snapshotsList, snapshotsNote);

  /** @param {string} prop */
  function entityLabel(prop) {
    const key = `Entity.${prop}`;
    const localized = t(key);
    return localized === `NEPTUNIUM.${key}` ? prop : localized;
  }

  /** @param {SnapshotRegistryEntry} entry */
  function isEntryArchived(entry) {
    if (entry.id === resolvedSnapshotId) return false;
    const archivedIds = registryState?.registry?.archivedSnapshotIds ?? [];
    return Boolean(entry.archived) || archivedIds.includes(entry.id);
  }

  function updateBuilderState() {
    const isGM = Boolean(getUser()?.isGM);
    const hasManager = Boolean(snapshotManager);
    builderCard.hidden = !isGM || !hasManager;
    if (builderCard.hidden) return;

    if (!idEditedByUser && snapshotManager) {
      const existingIds = (registryState?.registry?.snapshots ?? []).map(s => s.id);
      const suggested = snapshotManager.suggestSnapshotId(existingIds);
      if (!idInput.value.trim() || existingIds.includes(idInput.value.trim())) {
        idInput.value = suggested;
      }
    }

    if (!builderManuallyToggled) {
      const emptyStore = !registryState?.ok || (registryState.registry?.snapshots.length ?? 0) === 0;
      builderDetails.open = emptyStore;
    }

    if (!pickedCorpusSummary) {
      corpusStatusSpan.textContent = t("Snapshot.Builder.CorpusUnselected");
    } else if (pickedCorpusSummary.valid) {
      corpusStatusSpan.textContent = tf("Snapshot.Builder.CorpusValid", {
        label: pickedCorpusSummary.label,
        entities: pickedCorpusSummary.entityFileCount,
        recipes: pickedCorpusSummary.recipeFileCount,
      });
    } else {
      corpusStatusSpan.textContent = tf("Snapshot.Builder.CorpusInvalid", {
        label: pickedCorpusSummary.label,
        files: pickedCorpusSummary.totalFiles,
      });
    }

    builderBusy.sync();
    buildBtn.textContent = building
      ? t("Snapshot.Builder.BuildingButton")
      : t("Snapshot.Builder.BuildButton");

    if (building && buildProgress) {
      progressBox.hidden = false;
      const total = Math.max(1, buildProgress.total || 1);
      const current = Math.max(0, Math.min(total, buildProgress.current || 0));
      progressBar.setAttribute("max", String(total));
      progressBar.setAttribute("value", String(current));
      progressText.textContent = tf("Snapshot.Builder.ProgressLine", {
        stage: buildProgress.stage,
        current,
        total,
        message: buildProgress.message ?? "",
      });
    } else {
      progressBox.hidden = true;
    }

    if (buildWarnings.length > 0) {
      warningsBox.hidden = false;
      warningsBox.replaceChildren();
      warningsBox.append(el("strong", tf("Snapshot.Builder.WarningsTitle", { count: buildWarnings.length })));
      const ul = el("ul");
      for (const warn of buildWarnings.slice(0, 15)) {
        ul.append(el("li", formatSourceWarning(warn)));
      }
      warningsBox.append(ul);
    } else {
      warningsBox.hidden = true;
    }
  }

  /**
   * @param {string} snapshotId
   * @param {Record<string, SnapshotCounts>} countsByType
   */
  function createEntityBreakdown(snapshotId, countsByType) {
    const orderedKeys = [
      ...ALL_ENTITY_TYPES.filter(type => countsByType[type]),
      ...Object.keys(countsByType)
        .filter(type => !ALL_ENTITY_TYPES.includes(/** @type {EntityType} */ (type)))
        .sort(),
    ];
    const details = /** @type {HTMLDetailsElement} */ (el("details", null, "np-entity-breakdown"));
    details.open = expandedBreakdowns.has(snapshotId);
    details.ontoggle = () => {
      if (details.open) expandedBreakdowns.add(snapshotId);
      else expandedBreakdowns.delete(snapshotId);
    };
    details.append(el("summary", tf("Snapshot.EntityBreakdownToggle", { count: orderedKeys.length })));

    const table = el("table", null, "np-entity-table");
    const thead = el("thead");
    const headRow = el("tr");
    for (const labelKey of [
      "Snapshot.TableHeader.Entity",
      "Snapshot.TableHeader.Total",
      "Snapshot.TableHeader.Bilingual",
      "Snapshot.TableHeader.EnOnly",
      "Snapshot.TableHeader.ZhOnly",
    ]) {
      headRow.append(el("th", t(labelKey)));
    }
    thead.append(headRow);

    const tbody = el("tbody");
    for (const prop of orderedKeys) {
      const c = countsByType[prop];
      if (!c) continue;
      const row = el("tr");
      row.append(
        el("td", entityLabel(prop)),
        el("td", String(c.total)),
        el("td", String(c.bilingual)),
        el("td", String(c.enOnly)),
        el("td", String(c.zhOnly)),
      );
      tbody.append(row);
    }
    table.append(thead, tbody);
    details.append(table);
    return details;
  }

  /**
   * Join localized entity type names for a health explanation.
   * @param {readonly string[]} types
   */
  function entityList(types) {
    return types.map(entityLabel).join(t("Snapshot.Health.ListSeparator"));
  }

  /**
   * Build the warning pill and explanation for one failed snapshot health check.
   * @param {SnapshotHealthFinding} finding
   * @returns {HTMLElement}
   */
  function createHealthNotice(finding) {
    const notice = el("div", null, `np-snapshot-health np-snapshot-health-${finding.code}`);
    notice.append(
      el("span", t(`Snapshot.Health.${finding.code}.Pill`), "np-pill np-pill-warn"),
      el("p", tf(`Snapshot.Health.${finding.code}.Detail`, { entities: entityList(finding.entityTypes) }), "np-snapshot-health-detail"),
    );
    return notice;
  }

  function renderSnapshotsList() {
    const prevViewScroll = readScrollTop(view);
    snapshotsList.replaceChildren();
    cardBusy.reset();
    const isGM = Boolean(getUser()?.isGM);

    if (!registryState?.ok) {
      listHeading.textContent = tf("Snapshot.ListHeading", { count: 0 });
      showArchivedLabel.hidden = true;
      const box = el("div", null, "np-empty-state");
      box.append(
        el("h3", t("Snapshot.RegistryMissingTitle")),
        el("p", t(isGM ? "Snapshot.MissingBodyGM" : "Snapshot.MissingBodyPlayer")),
      );
      if (registryState?.error && !registryState.notFound) {
        box.append(el("p", registryState.error, "np-error-inline"));
      }
      snapshotsList.append(box);
      writeScrollTop(view, prevViewScroll);
      return;
    }

    const allSnapshots = registryState.registry?.snapshots ?? [];
    const archivedCount = allSnapshots.filter(item => isEntryArchived(item)).length;
    showArchivedLabel.hidden = archivedCount === 0;
    showArchivedText.textContent = tf("Snapshot.ShowArchived", { count: archivedCount });

    const visible = allSnapshots
      .filter(item => showArchived || !isEntryArchived(item))
      .sort((a, b) => {
        if (a.id === resolvedSnapshotId) return -1;
        if (b.id === resolvedSnapshotId) return 1;
        return a.createdAt > b.createdAt ? -1 : a.createdAt < b.createdAt ? 1 : (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
      });

    listHeading.textContent = tf("Snapshot.ListHeading", { count: visible.length });

    if (visible.length === 0) {
      snapshotsList.append(el("p", t("Snapshot.None"), "np-muted"));
      writeScrollTop(view, prevViewScroll);
      return;
    }

    for (const item of visible) {
      const isActive = item.id === resolvedSnapshotId;
      const isArchived = isEntryArchived(item);
      const cardClass = `np-snapshot-card${isActive ? " is-active" : ""}${isArchived ? " is-archived" : ""}`;
      const card = el("article", null, cardClass);
      const top = el("div", null, "np-snapshot-card-head");
      const titleBlock = el("div", null, "np-snapshot-title");
      const createdAt = el("time", formatSnapshotTimestamp(item.createdAt, getLang()), "np-snapshot-time");
      createdAt.setAttribute("datetime", item.createdAt);
      createdAt.title = item.createdAt;
      titleBlock.append(el("strong", item.id, "np-snapshot-id"), createdAt);
      const actions = el("div", null, "np-snapshot-actions");

      if (isActive) {
        actions.append(el("span", t("Snapshot.ActiveBadge"), "np-pill np-pill-active"));
      } else if (isArchived) {
        actions.append(el("span", t("Snapshot.ArchivedBadge"), "np-pill np-pill-archived"));
        if (isGM && snapshotManager) {
          const restoreBtn = /** @type {HTMLButtonElement} */ (el("button", t("Snapshot.RestoreButton"), "np-btn np-btn-secondary np-restore-btn"));
          restoreBtn.type = "button";
          cardBusy.bind(restoreBtn);
          restoreBtn.onclick = async () => {
            if (busy.active || building || !snapshotManager) return;
            busy.set(true);
            feedback.clear();
            try {
              await snapshotManager.unarchiveSnapshot(item.id);
              const okMsg = tf("Notice.SnapshotUnarchived", { id: item.id });
              feedback.success(okMsg);
            } catch (error) {
              feedback.failure(error instanceof Error ? error.message : String(error));
            } finally {
              busy.set(false);
              await reloadAll();
            }
          };
          actions.append(restoreBtn);
        }
      } else if (isGM) {
        const switchBtn = /** @type {HTMLButtonElement} */ (el("button", t("Snapshot.ActivateButton"), "np-btn np-btn-primary np-activate-btn"));
        switchBtn.type = "button";
        cardBusy.bind(switchBtn);
        switchBtn.onclick = async () => {
          if (busy.active || building) return;
          busy.set(true);
          feedback.clear();
          try {
            await activateSnapshot(item.id);
            const okMsg = tf("Notice.SnapshotActivated", { id: item.id });
            feedback.success(okMsg);
          } catch (error) {
            feedback.failure(error instanceof Error ? error.message : String(error));
          } finally {
            busy.set(false);
            await reloadAll();
          }
        };
        actions.append(switchBtn);

        if (snapshotManager) {
          const archiveBtn = /** @type {HTMLButtonElement} */ (el("button", t("Snapshot.ArchiveButton"), "np-btn np-btn-secondary np-archive-btn"));
          archiveBtn.type = "button";
          cardBusy.bind(archiveBtn);
          archiveBtn.onclick = async () => {
            if (busy.active || building || !snapshotManager) return;
            busy.set(true);
            feedback.clear();
            try {
              await snapshotManager.archiveSnapshot(item.id);
              const okMsg = tf("Notice.SnapshotArchived", { id: item.id });
              feedback.success(okMsg);
            } catch (error) {
              feedback.failure(error instanceof Error ? error.message : String(error));
            } finally {
              busy.set(false);
              await reloadAll();
            }
          };
          actions.append(archiveBtn);
        }
      }

      top.append(titleBlock, actions);
      card.append(top);
      for (const finding of assessSnapshotHealth(item)) {
        card.append(createHealthNotice(finding));
      }

      const spellCounts = item.countsByType?.spell ?? item.counts;
      card.append(
        el(
          "p",
          tf("Snapshot.CountsLine", {
            total: spellCounts.total,
            bilingual: spellCounts.bilingual,
            enOnly: spellCounts.enOnly,
            zhOnly: spellCounts.zhOnly,
          }),
          "np-snapshot-meta",
        ),
      );

      const monsterCounts = item.countsByType?.monster;
      if (monsterCounts && monsterCounts.total > 0) {
        card.append(
          el(
            "p",
            tf("Snapshot.MonsterCountsLine", {
              total: monsterCounts.total,
              bilingual: monsterCounts.bilingual,
              enOnly: monsterCounts.enOnly,
              zhOnly: monsterCounts.zhOnly,
            }),
            "np-snapshot-meta",
          ),
        );
      }

      if (item.countsByType) {
        const otherKeys = Object.keys(item.countsByType).filter(
          key => key !== "spell" && key !== "monster" && (item.countsByType?.[key]?.total ?? 0) > 0,
        );
        if (otherKeys.length > 0) {
          let total = 0;
          let bilingual = 0;
          let enOnly = 0;
          let zhOnly = 0;
          for (const key of otherKeys) {
            const c = item.countsByType[key];
            if (!c) continue;
            total += c.total;
            bilingual += c.bilingual;
            enOnly += c.enOnly;
            zhOnly += c.zhOnly;
          }
          card.append(
            el(
              "p",
              tf("Snapshot.OtherEntitiesSummary", {
                types: otherKeys.length,
                total,
                bilingual,
                enOnly,
                zhOnly,
              }),
              "np-snapshot-meta",
            ),
            createEntityBreakdown(item.id, item.countsByType),
          );
        }
      }

      card.append(
        el(
          "p",
          tf("Snapshot.HashMetaLine", {
            hash: item.contentHash.slice(0, 12),
            total: item.counts.total,
          }),
          "np-snapshot-hash",
        ),
      );
      snapshotsList.append(card);
    }
    writeScrollTop(view, prevViewScroll);
  }

  // Wire builder events
  idInput.oninput = () => {
    idEditedByUser = true;
    updateBuilderState();
  };

  corpusPickBtn.onclick = () => {
    /** @type {HTMLInputElement & { click?: () => void }} */ (corpusDirInput).click?.();
  };

  corpusDirInput.onchange = () => {
    const rawFiles = /** @type {Iterable<BrowserFileLike> | null} */ (/** @type {unknown} */ (corpusDirInput.files));
    const list = rawFiles ? Array.from(rawFiles) : [];
    pickedCorpusFiles = list.length > 0 ? list : null;
    pickedCorpusSummary = list.length > 0 ? inspectSelectedCorpusFiles(list) : null;
    updateBuilderState();
  };

  buildBtn.onclick = async () => {
    if (!snapshotManager || busy.active || building || !pickedCorpusFiles || !pickedCorpusSummary?.valid) return;
    const targetId = idInput.value.trim();
    if (!isValidSnapshotId(targetId)) return;

    building = true;
    busy.set(true);
    feedback.clear();
    buildWarnings = [];
    buildProgress = { stage: "prepare", current: 0, total: 1, message: targetId };
    updateBuilderState();
    renderSnapshotsList();

    /** @type {readonly EntityType[] | "all"} */
    const entityTypes = scopeSelect.value === "spell-monster" ? ["spell", "monster"] : "all";

    try {
      const result = await snapshotManager.buildSnapshot({
        snapshotId: targetId,
        entityTypes,
        corpusFiles: pickedCorpusFiles,
        activate: Boolean(activateCheckbox.checked),
        onProgress: progress => {
          buildProgress = progress;
          updateBuilderState();
        },
      });
      buildWarnings = result.warnings;
      idEditedByUser = false;
      const okMsg = tf("Notice.SnapshotBuilt", {
        id: result.manifest.id,
        total: result.manifest.counts.total,
        files: result.totalFiles,
      });
      feedback.success(okMsg);
      await reloadAll();
    } catch (error) {
      feedback.failure(error instanceof Error ? error.message : String(error));
    } finally {
      building = false;
      buildProgress = null;
      busy.set(false);
      onMutationComplete();
    }
  };

  // Wire registry events
  showArchivedCheckbox.onchange = () => {
    showArchived = Boolean(showArchivedCheckbox.checked);
    renderSnapshotsList();
  };

  /**
   * Synchronize external registry and active snapshot state from parent browser window.
   * @param {{ registryState: RegistryFetchResult | null, resolvedSnapshotId: string | null }} nextState
   */
  function setState(nextState) {
    registryState = nextState.registryState;
    resolvedSnapshotId = nextState.resolvedSnapshotId;
  }

  function render() {
    const prevViewScroll = readScrollTop(view);
    updateBuilderState();
    renderSnapshotsList();
    writeScrollTop(view, prevViewScroll);
  }

  void getSettings;

  return {
    element: view,
    setState,
    captureScroll() {
      savedViewScrollTop = readScrollTop(view);
    },
    restoreScroll() {
      writeScrollTop(view, savedViewScrollTop);
    },
    render,
  };
}
