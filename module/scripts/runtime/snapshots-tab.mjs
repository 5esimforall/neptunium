// @ts-check

import { formatAuditCsv } from "../domain/builder/audit-csv.mjs";
import { DEFAULT_ENGLISH_REPO, DEFAULT_ENGLISH_REV } from "../domain/builder/source-loader.mjs";
import { ALL_ENTITY_TYPES, normalizeKeyPart } from "../domain/identity.mjs";
import { isValidSnapshotId } from "../domain/snapshot-contract.mjs";
import { assessSnapshotHealth } from "../domain/snapshot-health.mjs";
import { inspectSelectedChineseFiles } from "./browser-source-reader.mjs";
import { createPageNavigator } from "./page-navigator.mjs";
import { createBusyControls, readScrollTop, writeScrollTop } from "./runtime-utils.mjs";

/** @typedef {import('../../../types/fiveetools.d.ts').EntityType} EntityType */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').BrowserBusyState} BrowserBusyState */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').BrowserFeedback} BrowserFeedback */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').BrowserFileLike} BrowserFileLike */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').ChineseSourceSelectionSummary} ChineseSourceSelectionSummary */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').RegistryFetchResult} RegistryFetchResult */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SnapshotAuditSummary} SnapshotAuditSummary */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SnapshotManager} SnapshotManager */
/** @typedef {import('../../../types/snapshot.d.ts').PairingAuditRow} PairingAuditRow */
/** @typedef {import('../../../types/snapshot.d.ts').SnapshotBuildProgress} SnapshotBuildProgress */
/** @typedef {import('../../../types/snapshot.d.ts').SnapshotCounts} SnapshotCounts */
/** @typedef {import('../../../types/snapshot.d.ts').SnapshotHealthFinding} SnapshotHealthFinding */
/** @typedef {import('../../../types/snapshot.d.ts').SnapshotRegistryEntry} SnapshotRegistryEntry */
/** @typedef {import('../../../types/snapshot.d.ts').SourceWarning} SourceWarning */

const AUDIT_PAGE_SIZE = 50;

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
 * Trigger a browser text file download safely when DOM APIs support object URLs.
 * @param {string} filename
 * @param {string} text
 * @param {string} mimeType
 */
function defaultDownloadText(filename, text, mimeType) {
  if (typeof Blob === "undefined" || typeof URL?.createObjectURL !== "function") return;
  if (typeof document === "undefined" || typeof document.createElement !== "function") return;
  const blob = new Blob([text], { type: mimeType });
  const objectUrl = URL.createObjectURL(blob);
  try {
    const link = /** @type {HTMLAnchorElement} */ (document.createElement("a"));
    link.href = objectUrl;
    link.download = filename;
    document.body?.appendChild?.(link);
    link.click?.();
    link.remove?.();
  } finally {
    setTimeout(() => URL.revokeObjectURL?.(objectUrl), 1000);
  }
}

/**
 * Create the interactive controller and DOM subtree for the Neptunium Snapshots workbench tab
 * (in-Foundry GM snapshot builder, logical archive/restore, multi-entity breakdown, and audit inspector).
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
 *   getMedkitIdentificationIssues?: () => import('../../../types/foundry-dnd5e.d.ts').MedkitIdentificationIssue[],
 *   busy: BrowserBusyState,
 *   feedback: BrowserFeedback,
 *   reloadAll: () => Promise<void>,
 *   onMutationComplete: () => void,
 *   downloadText?: (filename: string, text: string, mimeType: string) => void,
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
    getMedkitIdentificationIssues = () => [],
    busy,
    feedback,
    reloadAll,
    onMutationComplete,
    downloadText = defaultDownloadText,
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
  let pickedChineseFiles = null;
  /** @type {ChineseSourceSelectionSummary | null} */
  let pickedChineseSummary = null;
  /** @type {"offline" | "local-zip" | "github"} */
  let englishMode = "github";
  /** @type {BrowserFileLike | null} */
  let pickedEnglishZip = null;
  /** @type {SnapshotBuildProgress | null} */
  let buildProgress = null;
  /** @type {SourceWarning[]} */
  let buildWarnings = [];

  // Audit inspector state
  /** @type {SnapshotAuditSummary | null} */
  let auditSummary = null;
  let auditLoading = false;
  /** @type {string | null} */
  let auditTargetId = null;
  let auditPage = 0;
  const auditFilter = {
    status: "",
    prop: "",
    text: "",
  };
  /** @type {Set<string>} */
  const expandedBreakdowns = new Set();
  /** @type {string | null} */
  let renderedAuditSig = null;
  let savedViewScrollTop = 0;
  let savedAuditScrollTop = 0;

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
  idInput.placeholder = "snap-2026-11-30";
  idLabel.append(idInput);

  const scopeLabel = el("label", t("Snapshot.Builder.EntityScope"), "np-builder-field");
  const scopeSelect = /** @type {HTMLSelectElement} */ (el("select", null, "np-select np-builder-scope-select"));
  fillSelect(scopeSelect, t("Snapshot.Builder.ScopeAll"), [
    { value: "spell-monster", label: t("Snapshot.Builder.ScopeSpellMonster") },
  ], "");
  scopeSelect.firstElementChild?.setAttribute("value", "all");
  scopeSelect.value = "all";
  scopeLabel.append(scopeSelect);

  const zhField = el("div", null, "np-builder-field np-builder-field-wide");
  zhField.append(el("span", t("Snapshot.Builder.ChineseFolder"), "np-builder-field-title"));
  const zhRow = el("div", null, "np-picker-row");
  const zhDirInput = /** @type {HTMLInputElement} */ (el("input", null, "np-hidden-file-input np-chinese-dir-input"));
  zhDirInput.type = "file";
  zhDirInput.hidden = true;
  zhDirInput.setAttribute("webkitdirectory", "");
  zhDirInput.setAttribute("multiple", "");
  const zhPickBtn = /** @type {HTMLButtonElement} */ (el("button", t("Snapshot.Builder.ChooseChineseFolder"), "np-btn np-btn-secondary np-pick-chinese-btn"));
  zhPickBtn.type = "button";
  const zhStatusSpan = el("span", t("Snapshot.Builder.ChineseUnselected"), "np-picker-status np-chinese-status");
  zhRow.append(zhDirInput, zhPickBtn, zhStatusSpan);
  zhField.append(zhRow);

  const enField = el("div", null, "np-builder-field np-builder-field-wide");
  enField.append(el("span", t("Snapshot.Builder.EnglishSource"), "np-builder-field-title"));
  const enModeSelect = /** @type {HTMLSelectElement} */ (el("select", null, "np-select np-english-mode-select"));
  fillSelect(enModeSelect, t("Snapshot.Builder.EnglishGithub"), [
    { value: "local-zip", label: t("Snapshot.Builder.EnglishLocalZip") },
    { value: "offline", label: t("Snapshot.Builder.EnglishOffline") },
  ], "");
  enModeSelect.firstElementChild?.setAttribute("value", "github");
  enModeSelect.value = "github";

  const enZipRow = el("div", null, "np-picker-row np-english-zip-row");
  const enZipInput = /** @type {HTMLInputElement} */ (el("input", null, "np-hidden-file-input np-english-zip-input"));
  enZipInput.type = "file";
  enZipInput.hidden = true;
  enZipInput.setAttribute("accept", ".zip");
  const enZipBtn = /** @type {HTMLButtonElement} */ (el("button", t("Snapshot.Builder.ChooseEnglishZip"), "np-btn np-btn-secondary np-pick-english-zip-btn"));
  enZipBtn.type = "button";
  const enZipStatus = el("span", t("Snapshot.Builder.EnglishZipUnselected"), "np-picker-status np-english-zip-status");
  enZipRow.append(enZipInput, enZipBtn, enZipStatus);

  const enGithubRow = el("div", null, "np-github-row");
  const repoLabel = el("label", t("Snapshot.Builder.GithubRepo"), "np-control-label");
  const repoInput = /** @type {HTMLInputElement} */ (el("input", null, "np-input np-github-repo-input"));
  repoInput.type = "text";
  repoInput.value = DEFAULT_ENGLISH_REPO;
  repoLabel.append(repoInput);
  const revLabel = el("label", t("Snapshot.Builder.GithubRev"), "np-control-label");
  const revInput = /** @type {HTMLInputElement} */ (el("input", null, "np-input np-github-rev-input"));
  revInput.type = "text";
  revInput.value = DEFAULT_ENGLISH_REV;
  revLabel.append(revInput);
  const githubHint = el("p", t("Snapshot.Builder.GithubHint"), "np-muted");
  enGithubRow.append(repoLabel, revLabel, githubHint);

  const enOfflineWarn = el("p", t("Snapshot.Builder.OfflineNotice"), "np-warning-box np-english-offline-warning");
  enOfflineWarn.hidden = true;
  enField.append(enModeSelect, enZipRow, enGithubRow, enOfflineWarn);

  builderGrid.append(idLabel, scopeLabel, zhField, enField);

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

  // Builder inputs follow the shared busy flag; Build also waits for a valid ID and both sources.
  const builderBusy = createBusyControls(busy);
  for (const control of [idInput, scopeSelect, zhPickBtn, enModeSelect, enZipBtn, repoInput, revInput, activateCheckbox]) {
    builderBusy.bind(control);
  }
  builderBusy.bind(buildBtn, () => (
    isValidSnapshotId(idInput.value.trim())
    && Boolean(pickedChineseSummary?.valid)
    && (englishMode !== "local-zip" || Boolean(pickedEnglishZip))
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

  // --- 3. Inline Audit Inspector ---
  const auditPanel = el("section", null, "np-audit-panel");
  auditPanel.hidden = true;

  const auditHead = el("div", null, "np-audit-head");
  const auditTitle = el("h3", "", "np-audit-title");
  const auditHeadActions = el("div", null, "np-audit-head-actions");
  const auditDownloadBtn = /** @type {HTMLButtonElement} */ (el("button", t("Snapshot.Audit.DownloadCsv"), "np-btn np-btn-secondary np-audit-download-btn"));
  auditDownloadBtn.type = "button";
  const auditCloseBtn = /** @type {HTMLButtonElement} */ (el("button", t("Snapshot.Audit.Close"), "np-btn np-btn-secondary np-audit-close-btn"));
  auditCloseBtn.type = "button";
  auditHeadActions.append(auditDownloadBtn, auditCloseBtn);
  auditHead.append(auditTitle, auditHeadActions);

  const auditSummaryPills = el("div", null, "np-pills np-audit-pills");

  const auditFilterBar = el("div", null, "np-filter-bar np-audit-filters");
  const auditSearch = /** @type {HTMLInputElement} */ (el("input", null, "np-search np-audit-search"));
  auditSearch.type = "search";
  auditSearch.placeholder = t("Snapshot.Audit.SearchPlaceholder");
  const auditStatusSel = /** @type {HTMLSelectElement} */ (el("select", null, "np-select np-audit-status-select"));
  const auditPropSel = /** @type {HTMLSelectElement} */ (el("select", null, "np-select np-audit-prop-select"));
  const auditCountSummary = el("span", "", "np-count-summary");
  auditFilterBar.append(auditSearch, auditStatusSel, auditPropSel, auditCountSummary);

  const auditBody = el("div", null, "np-audit-body");
  const auditPageNavigator = createPageNavigator({
    el,
    t,
    tf,
    className: "np-audit-pagination",
    onPageChange: nextPage => {
      auditPage = nextPage;
      renderAuditInspector({ resetScroll: true });
    },
  });
  const auditPagination = auditPageNavigator.element;

  auditPanel.append(auditHead, auditSummaryPills, auditFilterBar, auditBody, auditPagination);

  const medkitIssues = el("details", null, "np-medkit-issues");
  const issueList = el("ul");
  medkitIssues.append(el("summary", t("Medkit.IdentificationIssues")), issueList);
  view.append(builderCard, medkitIssues, listToolbar, snapshotsList, auditPanel, snapshotsNote);

  function renderMedkitIssues() {
    const issues = getMedkitIdentificationIssues();
    medkitIssues.hidden = !issues.length;
    issueList.replaceChildren(...issues.map(({ name, uuid, reason, memberStatus }) => {
      const message = t(`WorldRefresh.Reason.${memberStatus === "not-indexed" ? memberStatus : reason}`);
      const row = el("li", [name ?? uuid, message, memberStatus].filter(Boolean).join(" · "));
      if (uuid) row.title = uuid;
      return row;
    }));
  }

  /** @param {string} prop */
  function entityLabel(prop) {
    const key = `Entity.${prop}`;
    const localized = t(key);
    return localized === `NEPTUNIUM.${key}` ? prop : localized;
  }

  /** @param {string} lib */
  function auditLibraryLabel(lib) {
    const key = `Library.${lib}`;
    const localized = t(key);
    return localized === `NEPTUNIUM.${key}` ? lib : localized;
  }

  /** @param {string} status */
  function auditStatusLabel(status) {
    if (status === "conflict" || status === "skipped") {
      return t(`Snapshot.Audit.Status.${status}`);
    }
    const key = `Pairing.${status}`;
    const localized = t(key);
    return localized === `NEPTUNIUM.${key}` ? status : localized;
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

    if (!pickedChineseSummary) {
      zhStatusSpan.textContent = t("Snapshot.Builder.ChineseUnselected");
    } else if (pickedChineseSummary.valid) {
      zhStatusSpan.textContent = tf("Snapshot.Builder.ChineseValid", {
        label: pickedChineseSummary.label,
        brew: pickedChineseSummary.brewFileCount,
        ours: pickedChineseSummary.oursFileCount,
      });
    } else {
      zhStatusSpan.textContent = tf("Snapshot.Builder.ChineseInvalid", {
        label: pickedChineseSummary.label,
        files: pickedChineseSummary.totalFiles,
      });
    }

    enZipRow.hidden = englishMode !== "local-zip";
    enGithubRow.hidden = englishMode !== "github";
    enOfflineWarn.hidden = englishMode !== "offline";
    if (pickedEnglishZip) {
      const sizeBytes = typeof pickedEnglishZip.size === "number" ? pickedEnglishZip.size : 0;
      const sizeMb = (sizeBytes / (1024 * 1024)).toFixed(1);
      enZipStatus.textContent = tf("Snapshot.Builder.EnglishZipSelected", {
        name: pickedEnglishZip.name,
        sizeMb,
      });
    } else {
      enZipStatus.textContent = t("Snapshot.Builder.EnglishZipUnselected");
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
      "Snapshot.TableHeader.Conflicts",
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
        el("td", String(c.conflicts)),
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

      if (snapshotManager) {
        const auditBtn = /** @type {HTMLButtonElement} */ (el("button", t("Snapshot.InspectAuditButton"), "np-btn np-btn-secondary np-inspect-audit-btn"));
        auditBtn.type = "button";
        cardBusy.bind(auditBtn, () => !auditLoading);
        auditBtn.onclick = () => openAuditInspector(item.id);
        actions.append(auditBtn);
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

  /**
   * @param {{ resetScroll?: boolean }} [options]
   */
  function renderAuditInspector(options = {}) {
    if (!auditTargetId) {
      auditPanel.hidden = true;
      renderedAuditSig = null;
      savedAuditScrollTop = 0;
      return;
    }

    auditPanel.hidden = false;
    auditTitle.textContent = tf("Snapshot.Audit.Title", { id: auditTargetId });
    auditDownloadBtn.disabled = auditLoading || !auditSummary;

    if (!auditLoading && !auditSummary) {
      auditPanel.hidden = true;
      renderedAuditSig = null;
      savedAuditScrollTop = 0;
      return;
    }

    const nextSig = [
      auditTargetId,
      auditLoading ? "loading" : "ready",
      auditSummary ? `${auditSummary.snapshotId}:${auditSummary.rows.length}` : "",
      auditFilter.status,
      auditFilter.prop,
      auditFilter.text,
      String(auditPage),
    ].join("|");

    if (renderedAuditSig === nextSig && !options.resetScroll) {
      return;
    }

    const prevAuditScroll = options.resetScroll ? 0 : readScrollTop(auditBody);

    if (auditLoading) {
      auditSummaryPills.replaceChildren();
      auditCountSummary.textContent = "";
      auditPagination.hidden = true;
      auditBody.replaceChildren(el("p", t("Snapshot.Audit.Loading"), "np-muted"));
      renderedAuditSig = nextSig;
      writeScrollTop(auditBody, prevAuditScroll);
      if (options.resetScroll) savedAuditScrollTop = 0;
      return;
    }

    if (!auditSummary) {
      auditPanel.hidden = true;
      renderedAuditSig = null;
      savedAuditScrollTop = 0;
      return;
    }

    auditSummaryPills.replaceChildren(
      el("span", tf("Snapshot.Audit.SummaryTotal", { count: auditSummary.rows.length }), "np-pill"),
      ...Object.entries(auditSummary.byStatus)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([status, count]) =>
          el("span", `${auditStatusLabel(status)}: ${count}`, `np-pill np-audit-status-${status}`),
        ),
    );

    const statuses = Object.keys(auditSummary.byStatus).sort();
    fillSelect(
      auditStatusSel,
      t("Snapshot.Audit.StatusAll"),
      [{ value: "excluded", label: t("Snapshot.Audit.Excluded") }, ...statuses.map(st => ({ value: st, label: `${auditStatusLabel(st)} (${auditSummary?.byStatus[st] ?? 0})` }))],
      auditFilter.status,
    );

    const props = Object.keys(auditSummary.byProp).sort();
    fillSelect(
      auditPropSel,
      t("Snapshot.Audit.PropAll"),
      props.map(pr => ({ value: pr, label: `${entityLabel(pr)} (${auditSummary?.byProp[pr] ?? 0})` })),
      auditFilter.prop,
    );

    const searchTokens = normalizeKeyPart(auditFilter.text).split(/\s+/).filter(Boolean);
    const filtered = auditSummary.rows.filter(row => {
      if (auditFilter.status === "excluded" ? !["skipped", "conflict"].includes(row.status) : auditFilter.status && row.status !== auditFilter.status) return false;
      if (auditFilter.prop && row.prop !== auditFilter.prop) return false;
      if (searchTokens.length > 0) {
        const hay = `${row.source} ${row.chineseName} ${row.englishName} ${row.reason} ${row.prop}`.toLowerCase();
        if (!searchTokens.every(tok => hay.includes(tok))) return false;
      }
      return true;
    });

    auditCountSummary.textContent = tf("Snapshot.Audit.CountSummary", {
      shown: filtered.length,
      total: auditSummary.rows.length,
    });

    const totalPages = Math.max(1, Math.ceil(filtered.length / AUDIT_PAGE_SIZE));
    auditPage = Math.max(0, Math.min(auditPage, totalPages - 1));
    auditPagination.hidden = filtered.length <= AUDIT_PAGE_SIZE;
    auditPageNavigator.update(auditPage, totalPages);

    const finalSig = [
      auditTargetId,
      "ready",
      `${auditSummary.snapshotId}:${auditSummary.rows.length}`,
      auditFilter.status,
      auditFilter.prop,
      auditFilter.text,
      String(auditPage),
    ].join("|");

    auditBody.replaceChildren();
    if (filtered.length === 0) {
      auditBody.append(el("p", t("Snapshot.Audit.Empty"), "np-muted"));
      renderedAuditSig = finalSig;
      writeScrollTop(auditBody, prevAuditScroll);
      if (options.resetScroll) savedAuditScrollTop = 0;
      return;
    }

    const slice = filtered.slice(auditPage * AUDIT_PAGE_SIZE, (auditPage + 1) * AUDIT_PAGE_SIZE);
    const table = el("table", null, "np-audit-table");
    const thead = el("thead");
    const headRow = el("tr");
    for (const colKey of [
      "Snapshot.Audit.Col.Prop",
      "Snapshot.Audit.Col.Library",
      "Snapshot.Audit.Col.Source",
      "Snapshot.Audit.Col.Chinese",
      "Snapshot.Audit.Col.English",
      "Snapshot.Audit.Col.Status",
      "Snapshot.Audit.Col.Reason",
    ]) {
      headRow.append(el("th", t(colKey)));
    }
    thead.append(headRow);

    const tbody = el("tbody");
    for (const row of slice) {
      const tr = el("tr");
      tr.append(
        el("td", entityLabel(row.prop)),
        el("td", auditLibraryLabel(row.library)),
        el("td", row.source || t("SourceField.Unknown")),
        el("td", row.chineseName || "-"),
        el("td", row.englishName || "-"),
        el("td", auditStatusLabel(row.status), `np-audit-status-${row.status}`),
        el("td", ["duplicate-canonical-key", "missing-name-or-source"].includes(row.reason)
          ? t(`Snapshot.Audit.Reason.${row.reason}`) : row.reason || "-"),
      );
      tbody.append(tr);
    }
    table.append(thead, tbody);
    auditBody.append(table);
    renderedAuditSig = finalSig;
    writeScrollTop(auditBody, prevAuditScroll);
    if (options.resetScroll) savedAuditScrollTop = 0;
  }

  /** @param {string} snapshotId */
  async function openAuditInspector(snapshotId, status = "") {
    if (!snapshotManager) return;
    feedback.clear();
    auditTargetId = snapshotId;
    auditSummary = null;
    auditLoading = true;
    auditPage = 0;
    auditFilter.status = status;
    auditFilter.prop = "";
    auditFilter.text = "";
    auditSearch.value = "";
    cardBusy.sync();
    renderAuditInspector({ resetScroll: true });

    try {
      const summary = await snapshotManager.inspectSnapshotAudit(snapshotId);
      if (auditTargetId !== snapshotId) return;
      auditSummary = summary;
    } catch (error) {
      if (auditTargetId !== snapshotId) return;
      feedback.failure(error instanceof Error ? error.message : String(error));
      auditTargetId = null;
    } finally {
      if (auditTargetId === snapshotId || auditTargetId === null) {
        auditLoading = false;
        cardBusy.sync();
        renderAuditInspector({ resetScroll: true });
      }
    }
  }

  // Wire builder events
  idInput.oninput = () => {
    idEditedByUser = true;
    updateBuilderState();
  };

  zhPickBtn.onclick = () => {
    /** @type {HTMLInputElement & { click?: () => void }} */ (zhDirInput).click?.();
  };

  zhDirInput.onchange = () => {
    const rawFiles = /** @type {Iterable<BrowserFileLike> | null} */ (/** @type {unknown} */ (zhDirInput.files));
    const list = rawFiles ? Array.from(rawFiles) : [];
    pickedChineseFiles = list.length > 0 ? list : null;
    pickedChineseSummary = list.length > 0 ? inspectSelectedChineseFiles(list) : null;
    updateBuilderState();
  };

  enModeSelect.onchange = () => {
    const val = enModeSelect.value;
    englishMode = val === "local-zip" || val === "offline" ? val : "github";
    updateBuilderState();
  };

  enZipBtn.onclick = () => {
    /** @type {HTMLInputElement & { click?: () => void }} */ (enZipInput).click?.();
  };

  enZipInput.onchange = () => {
    const rawFiles = /** @type {Iterable<BrowserFileLike> | null} */ (/** @type {unknown} */ (enZipInput.files));
    const list = rawFiles ? Array.from(rawFiles) : [];
    pickedEnglishZip = list[0] ?? null;
    updateBuilderState();
  };

  buildBtn.onclick = async () => {
    if (!snapshotManager || busy.active || building || !pickedChineseFiles || !pickedChineseSummary?.valid) return;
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
        chineseFiles: pickedChineseFiles,
        englishMode,
        englishZipFile: pickedEnglishZip,
        englishRepo: repoInput.value.trim() || DEFAULT_ENGLISH_REPO,
        englishRev: revInput.value.trim() || DEFAULT_ENGLISH_REV,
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

  // Wire registry & audit events
  showArchivedCheckbox.onchange = () => {
    showArchived = Boolean(showArchivedCheckbox.checked);
    renderSnapshotsList();
  };

  auditCloseBtn.onclick = () => {
    auditTargetId = null;
    auditSummary = null;
    renderAuditInspector();
  };

  auditDownloadBtn.onclick = () => {
    if (!auditSummary) return;
    downloadText(
      `${auditSummary.snapshotId}-audit.csv`,
      formatAuditCsv(auditSummary.rows),
      "text/csv;charset=utf-8",
    );
  };

  auditSearch.oninput = () => {
    auditFilter.text = auditSearch.value;
    auditPage = 0;
    renderAuditInspector({ resetScroll: true });
  };
  auditStatusSel.onchange = () => {
    auditFilter.status = auditStatusSel.value;
    auditPage = 0;
    renderAuditInspector({ resetScroll: true });
  };
  auditPropSel.onchange = () => {
    auditFilter.prop = auditPropSel.value;
    auditPage = 0;
    renderAuditInspector({ resetScroll: true });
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
    renderMedkitIssues();
    renderSnapshotsList();
    renderAuditInspector();
    writeScrollTop(view, prevViewScroll);
  }

  // Expose store path tooltip/metadata read cleanly if inspected
  void getSettings;

  return {
    openAuditInspector,
    element: view,
    setState,
    captureScroll() {
      savedViewScrollTop = readScrollTop(view);
      savedAuditScrollTop = readScrollTop(auditBody);
    },
    restoreScroll() {
      writeScrollTop(view, savedViewScrollTop);
      writeScrollTop(auditBody, savedAuditScrollTop);
    },
    render,
  };
}
