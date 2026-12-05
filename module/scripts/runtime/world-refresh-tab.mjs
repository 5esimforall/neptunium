// @ts-check

import { formatExternalSourceShortLabel } from "../domain/external-automation.mjs";
import { formatDeliveryBaseLabel } from "./delivery-summary.mjs";
import { createBusyControls, readScrollTop, writeScrollTop } from "./runtime-utils.mjs";

/** @typedef {import('../../../types/foundry-dnd5e.d.ts').BrowserBusyState} BrowserBusyState */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').BrowserFeedback} BrowserFeedback */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').WorldRefreshApplySummary} WorldRefreshApplySummary */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').WorldRefreshDiffStatus} WorldRefreshDiffStatus */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').WorldRefreshMode} WorldRefreshMode */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').WorldRefreshScanEntry} WorldRefreshScanEntry */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').WorldRefreshScanResult} WorldRefreshScanResult */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').WorldRefreshService} WorldRefreshService */

const DIMENSIONS = /** @type {const} */ (["text", "mechanics", "visual"]);
const STATUSES = /** @type {const} */ (["text-changed", "mechanics-changed", "visual-changed", "multiple-changed", "up-to-date", "missing-in-snapshot", "unidentified", "error"]);

/** @param {WorldRefreshScanEntry} entry */
const hasDimensionChanges = entry => entry.textChanged || entry.mechanicsChanged || entry.visualChanged;

/**
 * Determine whether a scanned entry can be selected and refreshed in the chosen mode.
 * @param {WorldRefreshScanEntry} entry
 * @param {WorldRefreshMode} mode
 * @returns {boolean}
 */
function isEntryApplicableForMode(entry, mode) {
  if (entry.status === "missing-in-snapshot" || entry.status === "unidentified" || entry.status === "error" || entry.error) {
    return false;
  }
  if (mode === "text") return entry.textChanged;
  if (mode === "mechanics") return entry.mechanicsChanged;
  if (mode === "visual") return entry.visualChanged;
  return hasDimensionChanges(entry) || (entry.identifiedBy === "truesight" && !entry.externalTakeover.detected);
}

/**
 * Create the GM-only World Refresh tab: a read-only diff scan of imported World documents against the active
 * snapshot and an explicit, mode-scoped refresh of the selected rows. The browser shows the tab only to a GM
 * with the refresh service; the controller renders nothing for anyone else.
 * @param {{
 *   el: (tag: string, text?: string | null, cls?: string | null) => HTMLElement,
 *   fillSelect: (selectEl: HTMLSelectElement, allLabel: string, items: Array<{ value: string, label: string, title?: string }>, currentValue: string) => void,
 *   t: (suffix: string) => string,
 *   tf: (suffix: string, data: Record<string, unknown>) => string,
 *   getUser: () => { isGM?: boolean } | null | undefined,
 *   worldRefreshService?: WorldRefreshService | null,
 *   busy: BrowserBusyState,
 *   feedback: BrowserFeedback,
 *   onMutationComplete: () => void,
 * }} ctx
 */
export function createWorldRefreshTabController(ctx) {
  const {
    el,
    fillSelect,
    t,
    tf,
    getUser,
    worldRefreshService = null,
    busy,
    feedback,
    onMutationComplete,
  } = ctx;

  /** @type {string | null} */
  let activeSnapshotId = null;
  /** @type {WorldRefreshScanResult | null} */
  let scanResult = null;
  /** @type {WorldRefreshApplySummary | null} */
  let lastApplySummary = null;
  let scanning = false;
  let applying = false;
  /** @type {WorldRefreshMode} */
  let selectedMode = "text";
  let statusFilter = "changed";
  /** @type {Set<string>} */
  const selectedUuids = new Set();
  /** @type {Map<string, HTMLInputElement>} */
  const rowCheckboxes = new Map();
  let tableRendered = false;
  /** @type {WorldRefreshScanResult | null} */
  let renderedScanResult = null;
  let renderedStatusFilter = "";
  let savedTableScrollTop = 0;

  const view = el("section", null, "np-view np-world-refresh-view");
  const heading = el("h3", t("WorldRefresh.Title"), "np-refresh-heading");

  const hint = el("p", t("WorldRefresh.Hint"), "np-muted np-refresh-hint");

  const scanToolbar = el("div", null, "np-refresh-toolbar");
  const actorItemsLabel = el("label", null, "np-checkbox");
  const actorItemsCheckbox = /** @type {HTMLInputElement} */ (el("input", null, "np-refresh-actor-items"));
  actorItemsCheckbox.type = "checkbox";
  actorItemsLabel.append(actorItemsCheckbox, el("span", t("WorldRefresh.IncludeActorItems")));

  const unclaimedLabel = el("label", null, "np-checkbox");
  const unclaimedCheckbox = /** @type {HTMLInputElement} */ (el("input", null, "np-refresh-include-unclaimed"));
  unclaimedCheckbox.type = "checkbox";
  unclaimedLabel.append(unclaimedCheckbox, el("span", t("WorldRefresh.IncludeUnclaimed")));

  const scanBtn = /** @type {HTMLButtonElement} */ (el("button", t("WorldRefresh.ScanButton"), "np-btn np-btn-primary np-refresh-scan-btn"));
  scanBtn.type = "button";

  scanToolbar.append(actorItemsLabel, unclaimedLabel, scanBtn);

  const summaryPills = el("div", null, "np-pills np-refresh-pills");
  summaryPills.hidden = true;

  const actionBar = el("div", null, "np-refresh-actions");
  actionBar.hidden = true;

  const statusFilterSel = /** @type {HTMLSelectElement} */ (el("select", null, "np-select np-refresh-status-filter"));
  const modeSelect = /** @type {HTMLSelectElement} */ (el("select", null, "np-select np-refresh-mode-select"));
  statusFilterSel.setAttribute("aria-label", t("WorldRefresh.Col.Status"));
  modeSelect.setAttribute("aria-label", t("WorldRefresh.ModeLabel"));
  for (const modeVal of [...DIMENSIONS, "full"]) {
    const opt = /** @type {HTMLOptionElement} */ (el("option", t(`WorldRefresh.Mode.${modeVal}`)));
    opt.value = modeVal;
    modeSelect.append(opt);
  }
  modeSelect.value = selectedMode;

  const selectAllBtn = /** @type {HTMLButtonElement} */ (el("button", t("WorldRefresh.SelectAll"), "np-btn np-btn-secondary np-refresh-select-all"));
  selectAllBtn.type = "button";
  const clearSelBtn = /** @type {HTMLButtonElement} */ (el("button", t("WorldRefresh.ClearSelection"), "np-btn np-btn-secondary np-refresh-clear-sel"));
  clearSelBtn.type = "button";
  const applyBtn = /** @type {HTMLButtonElement} */ (el("button", t("WorldRefresh.ApplyButton"), "np-btn np-btn-primary np-refresh-apply-btn"));
  applyBtn.type = "button";

  actionBar.append(statusFilterSel, modeSelect, selectAllBtn, clearSelBtn, applyBtn);

  const applyReportBox = el("div", null, "np-refresh-report");
  applyReportBox.hidden = true;

  const tableContainer = el("div", null, "np-refresh-table-wrap");

  view.append(heading, hint, scanToolbar, summaryPills, actionBar, applyReportBox, tableContainer);

  // Every control follows the shared busy flag, so a scan, apply, import, or snapshot action anywhere in the
  // browser disables them; each also waits for its own precondition.
  const controls = createBusyControls(busy);
  controls.bind(actorItemsCheckbox);
  controls.bind(unclaimedCheckbox);
  controls.bind(scanBtn, () => Boolean(activeSnapshotId));
  controls.bind(statusFilterSel);
  controls.bind(modeSelect);
  controls.bind(selectAllBtn, () => getApplicableUuids().size > 0);
  controls.bind(clearSelBtn, () => selectedUuids.size > 0);
  controls.bind(applyBtn, () => selectedUuids.size > 0);
  /** Row checkboxes of the rendered table; a table rebuild binds its new rows. */
  const rowControls = createBusyControls(busy);

  /**
   * Localize a diff status token cleanly.
   * @param {WorldRefreshDiffStatus} status
   * @returns {string}
   */
  function statusLabel(status) {
    return t(`WorldRefresh.Status.${status}`);
  }

  /**
   * Localize a preservation token cleanly while keeping unknown/module-suffixed tokens readable.
   * @param {string} token
   * @returns {string}
   */
  function formatPreservationToken(token) {
    if (token.startsWith("external-automation:")) {
      const modId = token.slice("external-automation:".length);
      return tf("WorldRefresh.Preserve.ExternalAutomation", { mod: modId });
    }
    const key = `WorldRefresh.Preserve.${token}`;
    const localized = t(key);
    return localized === `NEPTUNIUM.${key}` ? token : localized;
  }

  /**
   * Filter scanned rows according to the active status filter.
   * @returns {WorldRefreshScanEntry[]}
   */
  function getFilteredEntries() {
    if (!scanResult) return [];
    return scanResult.entries.filter(entry => {
      if (!statusFilter) return true;
      if (statusFilter === "changed") {
        return hasDimensionChanges(entry) || Boolean(entry.recovery || entry.externalTakeover?.detected);
      }
      return entry.status === statusFilter;
    });
  }

  function renderApplyReport() {
    applyReportBox.replaceChildren();
    if (!lastApplySummary) {
      applyReportBox.hidden = true;
      return;
    }
    applyReportBox.hidden = false;
    applyReportBox.append(
      el(
        "p",
        tf("WorldRefresh.ApplySummary", {
          updated: lastApplySummary.updated.length,
          skipped: lastApplySummary.skipped.length,
          failed: lastApplySummary.failed.length,
          mode: t(`WorldRefresh.ModeShort.${lastApplySummary.mode}`),
        }),
        "np-refresh-report-line",
      ),
    );

    if (lastApplySummary.skipped.length) {
      const details = el("details");
      details.append(el("summary", t("WorldRefresh.SkippedDocuments")));
      for (const item of lastApplySummary.skipped) {
        const reasons = item.skippedReasons.map(r => r.startsWith("no-changes-for-mode:") ? t("WorldRefresh.NoChangesForMode")
          : r.startsWith("external-automation-protected:") ? formatPreservationToken(r.replace("-protected:", ":"))
          : r === "cpr-english-name-protected" ? t("WorldRefresh.Preserve.cpr-english-name") : t(`WorldRefresh.Reason.${r}`));
        details.append(el("div", `${item.name}: ${reasons.join(" · ")}`));
      }
      applyReportBox.append(details);
    }
    if (lastApplySummary.failed.length > 0) {
      const ul = el("ul", null, "np-refresh-failed-list");
      for (const fail of lastApplySummary.failed) {
        ul.append(el("li", `${fail.name} (${fail.uuid}): ${fail.error ?? "error"}`));
      }
      applyReportBox.append(ul);
    }
  }

  /**
   * UUIDs of scanned entries the selected mode can refresh.
   * @returns {Set<string>}
   */
  function getApplicableUuids() {
    return new Set(
      (scanResult?.entries ?? []).filter(e => isEntryApplicableForMode(e, selectedMode)).map(e => e.uuid),
    );
  }

  function syncSelectionControls() {
    const applicableUuids = getApplicableUuids();
    for (const uuid of [...selectedUuids]) {
      if (!applicableUuids.has(uuid)) selectedUuids.delete(uuid);
    }

    for (const [uuid, cb] of rowCheckboxes.entries()) {
      cb.checked = applicableUuids.has(uuid) && selectedUuids.has(uuid);
    }

    controls.sync();
    rowControls.sync();
    applyBtn.textContent = applying
      ? t("WorldRefresh.Applying")
      : tf("WorldRefresh.ApplyButtonCount", { count: selectedUuids.size });
  }

  function render() {
    if (!getUser()?.isGM || !worldRefreshService) return;

    const hasSnapshot = Boolean(activeSnapshotId);
    controls.sync();
    scanBtn.textContent = scanning ? t("WorldRefresh.Scanning") : t("WorldRefresh.ScanButton");

    if (!scanResult) {
      summaryPills.hidden = true;
      actionBar.hidden = true;
      tableRendered = false;
      renderedScanResult = null;
      rowCheckboxes.clear();
      rowControls.reset();
      savedTableScrollTop = 0;
      renderApplyReport();
      tableContainer.replaceChildren();
      tableContainer.append(
        el(
          "p",
          hasSnapshot ? t("WorldRefresh.EmptyBeforeScan") : t("Snapshot.None"),
          "np-muted",
        ),
      );
      return;
    }

    summaryPills.hidden = false;
    summaryPills.replaceChildren();
    summaryPills.append(
      el("span", tf("WorldRefresh.Pill.Scanned", { count: scanResult.scannedCount }), "np-pill"),
    );
    for (const status of STATUSES) {
      const count = scanResult.counts[status];
      if (count) summaryPills.append(el("span", `${statusLabel(status)}: ${count}`, `np-pill np-refresh-status-${status}`));
    }

    actionBar.hidden = false;
    if (scanResult !== renderedScanResult) {
      const { counts } = scanResult;
      fillSelect(
        statusFilterSel,
        t("WorldRefresh.Filter.All"),
        [
          { value: "changed", label: t("WorldRefresh.Filter.ChangedOnly") },
          ...STATUSES.map(value => ({ value, label: `${statusLabel(value)} (${counts[value]})` })),
        ],
        statusFilter,
      );
    } else {
      statusFilterSel.value = statusFilter;
    }

    modeSelect.value = selectedMode;

    renderApplyReport();

    const shouldRebuildTable = !tableRendered
      || scanResult !== renderedScanResult
      || statusFilter !== renderedStatusFilter;
    if (!shouldRebuildTable) {
      syncSelectionControls();
      return;
    }

    const filtered = getFilteredEntries();
    rowCheckboxes.clear();
    rowControls.reset();
    tableContainer.replaceChildren();
    tableRendered = true;
    renderedScanResult = scanResult;
    renderedStatusFilter = statusFilter;

    if (filtered.length === 0) {
      tableContainer.append(el("p", t("WorldRefresh.NoRowsMatch"), "np-muted"));
      syncSelectionControls();
      writeScrollTop(tableContainer, 0);
      savedTableScrollTop = 0;
      return;
    }

    const table = el("table", null, "np-audit-table np-refresh-table");
    const thead = el("thead");
    const headRow = el("tr");
    for (const colKey of [
      "WorldRefresh.Col.Select",
      "WorldRefresh.Col.Document",
      "WorldRefresh.Col.Status",
      "WorldRefresh.Col.Changes",
      "WorldRefresh.Col.Preserved",
    ]) {
      headRow.append(el("th", t(colKey)));
    }
    thead.append(headRow);

    const tbody = el("tbody");
    for (const entry of filtered) {
      const tr = el("tr", null, `np-refresh-row np-refresh-status-${entry.status}`);
      tr.dataset.uuid = entry.uuid;

      const checkCell = el("td");
      const cb = /** @type {HTMLInputElement} */ (el("input", null, "np-refresh-row-check"));
      cb.type = "checkbox";
      cb.setAttribute("aria-label", tf("WorldRefresh.SelectDocument", { name: entry.name }));
      cb.onchange = () => {
        if (cb.checked) selectedUuids.add(entry.uuid);
        else selectedUuids.delete(entry.uuid);
        syncSelectionControls();
      };
      rowCheckboxes.set(entry.uuid, cb);
      rowControls.bind(cb, () => isEntryApplicableForMode(entry, selectedMode));
      checkCell.append(cb);

      const docCell = el("td");
      const titleLine = el("div", entry.name, "np-refresh-doc-name");
      /** @type {string[]} */
      const metaBits = [entry.documentName];
      if (entry.parentActorName) metaBits.push(`@ ${entry.parentActorName}`);
      if (entry.source) metaBits.push(entry.source);
      if (entry.existingSnapshotId) metaBits.push(entry.existingSnapshotId);
      if (entry.identifiedBy === "truesight") {
        metaBits.push(t("WorldRefresh.UnclaimedBadge"));
      }
      docCell.append(titleLine, el("div", metaBits.join(" · "), "np-muted np-refresh-doc-meta"));

      const statusCell = el("td", statusLabel(entry.status), `np-refresh-status-cell np-refresh-status-${entry.status}`);

      const changesCell = el("td");
      if (entry.error) {
        changesCell.textContent = entry.error;
      } else if (entry.status === "unidentified" || entry.status === "missing-in-snapshot") {
        const reason = entry.memberStatus === "not-indexed" ? "not-indexed" : entry.skippedReasons[0];
        changesCell.textContent = t(`WorldRefresh.Reason.${reason}`);
        if (entry.memberStatus) changesCell.title = entry.memberStatus;
      } else {
        for (const dim of DIMENSIONS) {
          const fields = entry.changes.filter(c => c.category === dim).sort((a, b) => Number(Boolean(b.sourceChange)) - Number(Boolean(a.sourceChange)));
          if (!fields.length) continue;
          const labels = [...new Set(fields.map(change => {
            if (change.sourceChange) {
              /** @param {import('../../../types/foundry-dnd5e.d.ts').WorldRefreshMechanicsCredit} credit */
              const format = credit => {
                if (!credit.source) return t("WorldRefresh.UnrecordedSource");
                const key = `Automation.${credit.source}`;
                const source = t(key);
                return [source === `NEPTUNIUM.${key}` ? credit.source : source, credit.detail].filter(Boolean).join(" · ");
              };
              return tf("WorldRefresh.SourceChange", { from: format(change.sourceChange.from), to: format(change.sourceChange.to) });
            }
            if (dim === "visual") return t(change.path === "prototypeToken.texture.src" ? "WorldRefresh.TokenChanged"
              : change.path === "img" ? "WorldRefresh.ImageChanged" : "WorldRefresh.EmbeddedIconChanged");
            return change.label;
          }))];
          const line = el("div", null, `np-refresh-dimension np-refresh-${dim}`);
          const heading = el("strong", t(`WorldRefresh.Dimension.${dim}`) + ": ");
          if (labels.length > 3) {
            const details = el("details");
            const summary = el("summary");
            summary.append(heading, el("span", `${labels.slice(0, 3).join(", ")} +${labels.length - 3}`));
            details.append(summary, el("div", labels.slice(3).join(", ")));
            line.append(details);
          } else line.append(heading, el("span", labels.join(", ")));
          line.title = fields.map(c => c.path).join(", ");
          changesCell.append(line);
        }
        if (!entry.changes.length) changesCell.textContent = "—";
      }

      const owner = entry.externalTakeover;
      if (owner?.providers?.length) statusCell.append(el("div", tf("WorldRefresh.AppliedBy", {
        source: owner.providers.map(formatExternalSourceShortLabel).join(" / "),
      })));
      if (owner?.legacyMedkitSource) statusCell.append(el("div", t("WorldRefresh.LegacySource"), "np-muted"));

      if (entry.recovery) {
        const { mode, paths, differences } = entry.recovery;
        const details = el("details", null, "np-refresh-recovery");
        const title = t(`WorldRefresh.ModeShort.${mode}`);
        details.append(el("summary", title));
        if (mode === "restore-mechanics" && entry.delivery) {
          const base = formatDeliveryBaseLabel({ delivery: entry.delivery, automationSource: entry.delivery.mechanicsSource, t, tf });
          details.append(el("p", tf("WorldRefresh.SourceChange", { from: owner.providers.map(formatExternalSourceShortLabel).join(" / "), to: base })));
        }
        const preview = el("ul", null, "np-recovery-diff");
        for (const d of differences) preview.append(el("li", `${d.path}: ${d.before} → ${d.after}`));
        preview.title = paths.join(", ");
        details.append(preview);
        const label = el("label", null, "np-checkbox");
        const confirm = /** @type {HTMLInputElement} */ (el("input"));
        confirm.type = "checkbox";
        const button = /** @type {HTMLButtonElement} */ (el("button", title, "np-btn np-btn-secondary"));
        button.type = "button";
        label.append(confirm, el("span", tf("WorldRefresh.ConfirmDocument", { name: entry.name })));
        rowControls.bind(confirm);
        rowControls.bind(button, () => confirm.checked);
        confirm.onchange = () => rowControls.sync();
        button.onclick = () => {
          if (!confirm.checked) return;
          confirm.checked = false;
          void runApply(entry.recovery);
        };
        details.append(label, button);
        changesCell.append(details);
      }

      const preserveCell = el("td");
      const badges = [
        ...entry.preservedCustomizations.map(formatPreservationToken),
        ...entry.skippedReasons
          .filter(r => r.startsWith("external-automation-protected:") || r === "cpr-english-name-protected")
          .map(r => r === "cpr-english-name-protected" ? t("WorldRefresh.Preserve.cpr-english-name") : formatPreservationToken(r.replace("-protected:", ":"))),
      ];
      preserveCell.textContent = badges.length > 0 ? [...new Set(badges)].join(" · ") : "-";

      tr.append(checkCell, docCell, statusCell, changesCell, preserveCell);
      tbody.append(tr);
    }

    table.append(thead, tbody);
    tableContainer.append(table);
    syncSelectionControls();
    writeScrollTop(tableContainer, 0);
    savedTableScrollTop = 0;
  }

  /**
   * Run a read-only World update scan against the active snapshot.
   */
  async function runScan() {
    if (!worldRefreshService || !activeSnapshotId || busy.active || scanning || applying) return;
    scanning = true;
    busy.set(true);
    feedback.clear();
    render();

    try {
      const res = await worldRefreshService.scanWorldUpdates({
        snapshotId: activeSnapshotId,
        includeActorItems: Boolean(actorItemsCheckbox.checked),
        includeUnclaimed: Boolean(unclaimedCheckbox.checked),
      });
      scanResult = res;
      selectedUuids.clear();
      for (const entry of res.entries) {
        if (hasDimensionChanges(entry) && isEntryApplicableForMode(entry, selectedMode)) {
          selectedUuids.add(entry.uuid);
        }
      }
      const msg = tf("WorldRefresh.Notice.ScanDone", {
        scanned: res.scannedCount,
        changed: res.entries.filter(hasDimensionChanges).length,
        pending: res.entries.filter(entry => entry.recovery).length,
      });
      feedback.success(msg);
    } catch (error) {
      feedback.failure(error instanceof Error ? error.message : String(error));
    } finally {
      scanning = false;
      busy.set(false);
      onMutationComplete();
    }
  }

  /**
   * Apply selective refresh in the currently chosen mode to all checked rows, then re-scan cleanly.
   * @param {WorldRefreshScanEntry["recovery"]} [recovery]
   */
  async function runApply(recovery = null) {
    if (!worldRefreshService || !activeSnapshotId || busy.active || scanning || applying || (!recovery && selectedUuids.size === 0)) return;
    applying = true;
    busy.set(true);
    feedback.clear();
    render();

    try {
      const summaryRes = await worldRefreshService.applyWorldUpdates({
        ...(recovery ? { uuids: [recovery.selection.uuid], mode: recovery.mode, selection: recovery.selection }
          : { uuids: [...selectedUuids], mode: selectedMode }),
        snapshotId: activeSnapshotId,
        includeActorItems: Boolean(actorItemsCheckbox.checked),
        includeUnclaimed: Boolean(unclaimedCheckbox.checked),
      });
      lastApplySummary = summaryRes;
      const msg = tf("WorldRefresh.ApplySummary", {
        updated: summaryRes.updated.length,
        skipped: summaryRes.skipped.length,
        failed: summaryRes.failed.length,
        mode: t(`WorldRefresh.ModeShort.${summaryRes.mode}`),
      });
      if (summaryRes.failed.length > 0) {
        feedback.warning(msg);
      } else {
        feedback.success(msg);
      }

      // Re-scan automatically so the table reflects the refreshed state
      scanResult = await worldRefreshService.scanWorldUpdates({
        snapshotId: activeSnapshotId,
        includeActorItems: Boolean(actorItemsCheckbox.checked),
        includeUnclaimed: Boolean(unclaimedCheckbox.checked),
      });
      selectedUuids.clear();
      for (const entry of scanResult.entries) {
        if (hasDimensionChanges(entry) && isEntryApplicableForMode(entry, selectedMode)) {
          selectedUuids.add(entry.uuid);
        }
      }
    } catch (error) {
      feedback.failure(error instanceof Error ? error.message : String(error));
    } finally {
      applying = false;
      busy.set(false);
      onMutationComplete();
    }
  }

  scanBtn.onclick = () => {
    void runScan();
  };

  statusFilterSel.onchange = () => {
    statusFilter = statusFilterSel.value;
    render();
  };

  modeSelect.onchange = () => {
    const val = modeSelect.value;
    selectedMode = val === "mechanics" || val === "visual" || val === "full" ? val : "text";
    modeSelect.value = selectedMode;
    if (scanResult) {
      selectedUuids.clear();
      for (const entry of scanResult.entries) {
        if (hasDimensionChanges(entry) && isEntryApplicableForMode(entry, selectedMode)) {
          selectedUuids.add(entry.uuid);
        }
      }
    }
    syncSelectionControls();
  };

  selectAllBtn.onclick = () => {
    if (!scanResult) return;
    for (const entry of getFilteredEntries()) {
      if (isEntryApplicableForMode(entry, selectedMode)) {
        selectedUuids.add(entry.uuid);
      }
    }
    syncSelectionControls();
  };

  clearSelBtn.onclick = () => {
    selectedUuids.clear();
    syncSelectionControls();
  };

  applyBtn.onclick = () => {
    void runApply();
  };

  /**
   * Sync the active snapshot ID from the browser; a snapshot switch drops the stale scan results.
   * @param {string | null} nextSnapshotId
   */
  function setSnapshotId(nextSnapshotId) {
    if (nextSnapshotId !== activeSnapshotId) {
      activeSnapshotId = nextSnapshotId;
      scanResult = null;
      lastApplySummary = null;
      selectedUuids.clear();
      tableRendered = false;
      renderedScanResult = null;
      rowCheckboxes.clear();
      rowControls.reset();
      savedTableScrollTop = 0;
    }
  }

  return {
    element: view,
    setSnapshotId,
    captureScroll() {
      savedTableScrollTop = readScrollTop(tableContainer);
    },
    restoreScroll() {
      writeScrollTop(tableContainer, savedTableScrollTop);
    },
    render,
  };
}
