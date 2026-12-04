// @ts-check

import { createBusyControls, readScrollTop, writeScrollTop } from "./runtime-utils.mjs";

/** @typedef {import('../../../types/foundry-dnd5e.d.ts').BrowserBusyState} BrowserBusyState */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').BrowserFeedback} BrowserFeedback */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').WorldRefreshApplySummary} WorldRefreshApplySummary */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').WorldRefreshDiffStatus} WorldRefreshDiffStatus */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').WorldRefreshMode} WorldRefreshMode */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').WorldRefreshScanEntry} WorldRefreshScanEntry */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').WorldRefreshScanResult} WorldRefreshScanResult */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').WorldRefreshService} WorldRefreshService */

/**
 * Determine whether a scanned entry can be selected and refreshed in the chosen mode.
 * @param {WorldRefreshScanEntry} entry
 * @param {WorldRefreshMode} mode
 * @returns {boolean}
 */
function isEntryApplicableForMode(entry, mode) {
  if (entry.status === "missing-in-snapshot" || entry.status === "ambiguous" || entry.error) {
    return false;
  }
  if (mode === "text") return entry.textChanged;
  if (mode === "mechanics") return entry.mechanicsChanged;
  return entry.textChanged || entry.mechanicsChanged || entry.visualChanged;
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
  for (const modeVal of /** @type {const} */ (["text", "mechanics", "full"])) {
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
        return entry.status === "text-changed"
          || entry.status === "mechanics-changed"
          || entry.status === "both-changed"
          || entry.visualChanged;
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
      el("span", tf("WorldRefresh.Pill.TextChanged", { count: scanResult.counts["text-changed"] }), "np-pill"),
      el("span", tf("WorldRefresh.Pill.MechanicsChanged", { count: scanResult.counts["mechanics-changed"] }), "np-pill"),
      el("span", tf("WorldRefresh.Pill.BothChanged", { count: scanResult.counts["both-changed"] }), "np-pill"),
      el("span", tf("WorldRefresh.Pill.UpToDate", { count: scanResult.counts["up-to-date"] }), "np-pill"),
    );
    if (scanResult.counts["missing-in-snapshot"] > 0) {
      summaryPills.append(
        el("span", tf("WorldRefresh.Pill.Missing", { count: scanResult.counts["missing-in-snapshot"] }), "np-pill np-pill-warn"),
      );
    }
    if (scanResult.counts.ambiguous > 0) {
      summaryPills.append(
        el("span", tf("WorldRefresh.Pill.Ambiguous", { count: scanResult.counts.ambiguous }), "np-pill np-pill-warn"),
      );
    }

    actionBar.hidden = false;
    if (scanResult !== renderedScanResult) {
      fillSelect(
        statusFilterSel,
        t("WorldRefresh.Filter.All"),
        [
          { value: "changed", label: t("WorldRefresh.Filter.ChangedOnly") },
          { value: "text-changed", label: `${statusLabel("text-changed")} (${scanResult.counts["text-changed"]})` },
          { value: "mechanics-changed", label: `${statusLabel("mechanics-changed")} (${scanResult.counts["mechanics-changed"]})` },
          { value: "both-changed", label: `${statusLabel("both-changed")} (${scanResult.counts["both-changed"]})` },
          { value: "up-to-date", label: `${statusLabel("up-to-date")} (${scanResult.counts["up-to-date"]})` },
          { value: "missing-in-snapshot", label: `${statusLabel("missing-in-snapshot")} (${scanResult.counts["missing-in-snapshot"]})` },
          { value: "ambiguous", label: `${statusLabel("ambiguous")} (${scanResult.counts.ambiguous})` },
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
      if (!entry.claimed && entry.matchTier) {
        metaBits.push(tf("WorldRefresh.UnclaimedBadge", { tier: entry.matchTier }));
      }
      docCell.append(titleLine, el("div", metaBits.join(" · "), "np-muted np-refresh-doc-meta"));

      const statusCell = el("td", statusLabel(entry.status), `np-refresh-status-cell np-refresh-status-${entry.status}`);

      const changesCell = el("td");
      if (entry.error) {
        changesCell.textContent = entry.error;
      } else if (entry.status === "ambiguous" && entry.ambiguousCandidates.length > 0) {
        const candNames = entry.ambiguousCandidates
          .slice(0, 4)
          .map(c => `${c.chineseName || c.englishName || c.key} (${c.source ?? "?"})`)
          .join(", ");
        changesCell.textContent = tf("WorldRefresh.AmbiguousHint", { candidates: candNames });
      } else if (entry.changes.length === 0) {
        changesCell.textContent = "-";
      } else {
        const labels = entry.changes.slice(0, 6).map(c => c.label);
        const suffix = entry.changes.length > 6 ? ` +${entry.changes.length - 6}` : "";
        changesCell.textContent = `${labels.join(", ")}${suffix}`;
      }

      const preserveCell = el("td");
      const badges = [
        ...entry.preservedCustomizations.map(formatPreservationToken),
        ...entry.skippedReasons
          .filter(r => r.startsWith("external-automation-protected:") || r === "cpr-english-name-protected")
          .map(r => (r === "cpr-english-name-protected" ? t("WorldRefresh.Preserve.cpr-english-name") : r)),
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
        if (isEntryApplicableForMode(entry, selectedMode)) {
          selectedUuids.add(entry.uuid);
        }
      }
      const msg = tf("WorldRefresh.Notice.ScanDone", {
        scanned: res.scannedCount,
        changed: res.counts["text-changed"] + res.counts["mechanics-changed"] + res.counts["both-changed"],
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
   */
  async function runApply() {
    if (!worldRefreshService || !activeSnapshotId || busy.active || scanning || applying || selectedUuids.size === 0) return;
    applying = true;
    busy.set(true);
    feedback.clear();
    render();

    try {
      const summaryRes = await worldRefreshService.applyWorldUpdates({
        uuids: [...selectedUuids],
        mode: selectedMode,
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
        if (isEntryApplicableForMode(entry, selectedMode)) {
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
    selectedMode = val === "mechanics" || val === "full" ? val : "text";
    modeSelect.value = selectedMode;
    if (scanResult) {
      selectedUuids.clear();
      for (const entry of scanResult.entries) {
        if (isEntryApplicableForMode(entry, selectedMode)) {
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
