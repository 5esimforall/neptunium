// @ts-check

import { readScrollTop, writeScrollTop } from "./runtime-utils.mjs";

/** @typedef {import('../../../types/babele.d.ts').BabeleGapGenerationResult} BabeleGapGenerationResult */
/** @typedef {import('../../../types/babele.d.ts').BabelePackManager} BabelePackManager */
/** @typedef {import('../../../types/babele.d.ts').BabelePackRunOptions} BabelePackRunOptions */
/** @typedef {import('../../../types/babele.d.ts').BabeleSeedDiscovery} BabeleSeedDiscovery */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').BrowserFileLike} BrowserFileLike */
/** @typedef {import('../../../types/snapshot.d.ts').SnapshotBuildProgress} SnapshotBuildProgress */

/**
 * Trigger JSON checklist download safely when DOM Blob URLs exist.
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
 * Create the GM-only Babele Static Gap-Fill Workbench tab controller.
 * @param {{
 *   el: (tag: string, text?: string | null, cls?: string | null) => HTMLElement,
 *   t: (suffix: string) => string,
 *   tf: (suffix: string, data: Record<string, unknown>) => string,
 *   notify: (level: "info" | "warn" | "error", msg: string) => void,
 *   getSettings: () => { activeSnapshotId: string | null, snapshotStorePath: string, babeleOutputPath?: string },
 *   babelePackManager?: BabelePackManager | null,
 *   getBusy: () => boolean,
 *   setBusy: (busy: boolean) => void,
 *   setStatusBanner: (msg: string | null) => void,
 *   setGlobalError: (msg: string | null) => void,
 *   onMutationComplete: () => void,
 *   downloadText?: (filename: string, text: string, mimeType: string) => void,
 * }} ctx
 */
export function createBabeleTabController(ctx) {
  const {
    el,
    t,
    tf,
    notify,
    getSettings,
    babelePackManager = null,
    getBusy,
    setBusy,
    setStatusBanner,
    setGlobalError,
    onMutationComplete,
    downloadText = defaultDownloadText,
  } = ctx;

  /** @type {string | null} */
  let resolvedSnapshotId = null;
  /** @type {BabeleSeedDiscovery | null} */
  let discoveryStatus = null;
  /** @type {BabeleGapGenerationResult | null} */
  let lastResult = null;
  /** @type {string | null} */
  let directoryConflict = null;
  /** @type {readonly BrowserFileLike[] | null} */
  let localCuratedFiles = null;
  /** @type {SnapshotBuildProgress | null} */
  let progressState = null;
  let working = false;
  let statusInitialized = false;
  let packFilterText = "";
  let resultsRendered = false;
  /** @type {BabeleGapGenerationResult | null} */
  let renderedResultRef = null;
  let renderedFilterText = "";
  let savedViewScrollTop = 0;
  let savedTableScrollTop = 0;

  const view = el("section", null, "np-view np-babele-view");

  // --- Config & Status Card ---
  const configCard = el("section", null, "np-builder-card np-babele-card");
  configCard.append(el("h3", t("BabeleTab.Heading"), "np-snapshot-heading"));

  const snapshotStatusLine = el("p", "", "np-snapshot-meta np-babele-snapshot-status");
  const babeleStatusLine = el("p", "", "np-snapshot-meta np-babele-runtime-status");
  const lastBuildLine = el("p", "", "np-snapshot-hash np-babele-last-build");
  lastBuildLine.hidden = true;

  const optionsGrid = el("div", null, "np-babele-options");

  /** @param {string} cls @param {boolean} initialChecked @param {string} labelText */
  function makeToggle(cls, initialChecked, labelText) {
    const label = el("label", null, "np-checkbox-label");
    const cb = /** @type {HTMLInputElement} */ (el("input", null, cls));
    cb.type = "checkbox";
    cb.checked = initialChecked;
    const textSpan = el("span", labelText);
    label.append(cb, textSpan);
    return { label, cb, textSpan };
  }

  const fix512Toggle = makeToggle("np-babele-opt-fix512", true, "");
  const persistCuratedToggle = makeToggle("np-babele-opt-persist", true, t("BabeleTab.Option.PersistCurated"));
  const libraryZhToggle = makeToggle("np-babele-opt-libzh", false, "");
  const coldFishToggle = makeToggle("np-babele-opt-coldfish", true, t("BabeleTab.Option.IncludeColdFish"));
  const protectNamesToggle = makeToggle("np-babele-opt-protect", true, t("BabeleTab.Option.ProtectAutomation"));
  const activateBabeleToggle = makeToggle("np-babele-opt-activate", true, t("BabeleTab.Option.ActivateBabele"));
  const forceDirToggle = makeToggle("np-babele-opt-forcedir", false, "");
  forceDirToggle.label.hidden = true;

  const curatedRow = el("div", null, "np-picker-row");
  curatedRow.append(el("span", t("BabeleTab.Option.CuratedFolder"), "np-builder-field-title"));
  const curatedInput = /** @type {HTMLInputElement} */ (el("input", null, "np-hidden-file-input np-babele-curated-input"));
  curatedInput.type = "file";
  curatedInput.hidden = true;
  curatedInput.setAttribute("webkitdirectory", "");
  curatedInput.setAttribute("multiple", "");
  const curatedPickBtn = /** @type {HTMLButtonElement} */ (el("button", t("BabeleTab.Option.PickCurated"), "np-btn np-btn-secondary"));
  curatedPickBtn.type = "button";
  const curatedStatus = el("span", "", "np-picker-status np-babele-curated-status");
  curatedRow.append(curatedInput, curatedPickBtn, curatedStatus);

  optionsGrid.append(
    fix512Toggle.label,
    persistCuratedToggle.label,
    libraryZhToggle.label,
    coldFishToggle.label,
    protectNamesToggle.label,
    activateBabeleToggle.label,
    forceDirToggle.label,
  );

  const conflictBanner = el("div", null, "np-warning-box np-babele-dir-conflict");
  conflictBanner.hidden = true;

  const actionRow = el("div", null, "np-builder-actions np-babele-actions");
  const actionLeft = el("div", null, "np-snapshot-actions");
  const previewBtn = /** @type {HTMLButtonElement} */ (el("button", t("BabeleTab.Actions.Preview"), "np-btn np-btn-secondary np-babele-preview-btn"));
  previewBtn.type = "button";
  const generateBtn = /** @type {HTMLButtonElement} */ (el("button", t("BabeleTab.Actions.Generate"), "np-btn np-btn-primary np-babele-generate-btn"));
  generateBtn.type = "button";
  const downloadChecklistBtn = /** @type {HTMLButtonElement} */ (el("button", t("BabeleTab.Actions.DownloadChecklist"), "np-btn np-btn-secondary np-babele-download-btn"));
  downloadChecklistBtn.type = "button";
  downloadChecklistBtn.disabled = true;
  actionLeft.append(previewBtn, generateBtn, downloadChecklistBtn);
  actionRow.append(actionLeft);

  const progressBox = el("div", null, "np-progress-box");
  progressBox.hidden = true;
  const progressText = el("p", "", "np-progress-text");
  const progressBar = el("progress", null, "np-progress-bar");
  progressBar.setAttribute("max", "100");
  progressBar.setAttribute("value", "0");
  progressBox.append(progressText, progressBar);

  configCard.append(
    snapshotStatusLine,
    babeleStatusLine,
    lastBuildLine,
    optionsGrid,
    curatedRow,
    conflictBanner,
    actionRow,
    progressBox,
  );

  // --- Results & Pack Breakdown ---
  const resultsCard = el("section", null, "np-audit-panel np-babele-results");
  const summaryPills = el("div", null, "np-pills np-babele-pills");

  const filterBar = el("div", null, "np-filter-bar");
  const filterSearch = /** @type {HTMLInputElement} */ (el("input", null, "np-search np-babele-search"));
  filterSearch.type = "search";
  filterSearch.placeholder = t("BabeleTab.Filter.Search");
  const filterCountSummary = el("span", "", "np-count-summary");
  filterBar.append(filterSearch, filterCountSummary);

  const tableBodyContainer = el("div", null, "np-audit-body np-babele-body");
  resultsCard.append(summaryPills, filterBar, tableBodyContainer);

  view.append(configCard, resultsCard);

  function collectRunOptions() {
    /** @type {BabelePackRunOptions} */
    const opts = {
      includeFix512Curated: Boolean(fix512Toggle.cb.checked),
      persistCurated: Boolean(persistCuratedToggle.cb.checked),
      includeLibraryZhRef: Boolean(libraryZhToggle.cb.checked),
      includeColdFish: Boolean(coldFishToggle.cb.checked),
      protectAutomationNames: Boolean(protectNamesToggle.cb.checked),
      activateInBabele: Boolean(activateBabeleToggle.cb.checked),
      forceOverrideBabeleDirectory: Boolean(forceDirToggle.cb.checked),
      localCuratedFiles,
      includeMonsterItems: true,
      onProgress: prog => {
        progressState = prog;
        renderProgress();
      },
    };
    return opts;
  }

  function renderProgress() {
    if (working && progressState) {
      progressBox.hidden = false;
      const total = Math.max(1, progressState.total || 1);
      const current = Math.max(0, Math.min(total, progressState.current || 0));
      progressBar.setAttribute("max", String(total));
      progressBar.setAttribute("value", String(current));
      progressText.textContent = tf("Snapshot.Builder.ProgressLine", {
        stage: progressState.stage,
        current,
        total,
        message: progressState.message ?? "",
      });
    } else {
      progressBox.hidden = true;
    }
  }

  /**
   * @param {{ resetScroll?: boolean }} [options]
   */
  function renderResults(options = {}) {
    if (
      resultsRendered
      && renderedResultRef === lastResult
      && renderedFilterText === packFilterText
      && !options.resetScroll
    ) {
      return;
    }

    const resultChanged = renderedResultRef !== lastResult;
    const nextScroll = (options.resetScroll || resultChanged) ? 0 : readScrollTop(tableBodyContainer);

    summaryPills.replaceChildren();
    tableBodyContainer.replaceChildren();

    if (!lastResult) {
      filterCountSummary.textContent = "";
      tableBodyContainer.append(el("p", t("BabeleTab.EmptyTable"), "np-muted"));
      downloadChecklistBtn.disabled = true;
      resultsRendered = true;
      renderedResultRef = lastResult;
      renderedFilterText = packFilterText;
      writeScrollTop(tableBodyContainer, 0);
      savedTableScrollTop = 0;
      return;
    }

    const s = lastResult.stats;
    const kb = (s.totalBytes / 1024).toFixed(1);
    const snapMatched = s.filledFromSnapshotStrict + s.filledFromSnapshotName;

    summaryPills.append(
      el("span", tf("BabeleTab.Pill.Packs", { count: s.scannedPacks }), "np-pill"),
      el("span", tf("BabeleTab.Pill.Docs", { count: s.scannedDocs }), "np-pill"),
      el("span", tf("BabeleTab.Pill.Curated", { count: s.filledFromCurated }), "np-pill"),
      el("span", tf("BabeleTab.Pill.SnapshotMatched", { count: snapMatched }), "np-pill"),
      el("span", tf("BabeleTab.Pill.CrossPack", { count: s.filledFromCrossPack + s.filledFromReference }), "np-pill"),
      el("span", tf("BabeleTab.Pill.StubsReplaced", { count: s.stubsReplaced }), "np-pill"),
      el("span", tf("BabeleTab.Pill.Protected", { count: s.protectedNameOnlyDesc }), "np-pill"),
      el("span", tf("BabeleTab.Pill.Ambiguous", { count: s.ambiguous }), "np-pill np-audit-status-conflict"),
      el("span", tf("BabeleTab.Pill.Unmatched", { count: s.unmatched }), "np-pill np-audit-status-skipped"),
      el("span", tf("BabeleTab.Pill.Size", { kb, files: s.generatedFiles }), "np-pill"),
    );

    downloadChecklistBtn.disabled = false;

    const query = packFilterText.trim().toLowerCase();
    const filteredPacks = lastResult.byPack.filter(pack =>
      !query || pack.collection.toLowerCase().includes(query) || pack.packageId.toLowerCase().includes(query),
    );
    filterCountSummary.textContent = tf("BabeleTab.Filter.CountSummary", {
      shown: filteredPacks.length,
      total: lastResult.byPack.length,
    });

    const table = el("table", null, "np-audit-table np-babele-table");
    const thead = el("thead");
    const headRow = el("tr");
    for (const colKey of [
      "BabeleTab.Col.Collection",
      "BabeleTab.Col.DocType",
      "BabeleTab.Col.TotalDocs",
      "BabeleTab.Col.AlreadyCovered",
      "BabeleTab.Col.GapFilled",
      "BabeleTab.Col.Stubs",
      "BabeleTab.Col.Ambiguous",
      "BabeleTab.Col.Unmatched",
    ]) {
      headRow.append(el("th", t(colKey)));
    }
    thead.append(headRow);

    const tbody = el("tbody");
    for (const row of filteredPacks) {
      const covered = row.nativeZh + row.alreadyTranslated;
      const filled = row.filledFromCurated + row.filledFromSnapshot + row.filledFromCrossPack + row.filledFromReference;
      const tr = el("tr");
      tr.append(
        el("td", row.collection),
        el("td", row.fromColdFish ? `${row.docType} (Cold)` : row.docType),
        el("td", String(row.totalDocs)),
        el("td", String(covered)),
        el("td", String(filled)),
        el("td", String(row.stubsReplaced)),
        el("td", String(row.ambiguous)),
        el("td", String(row.unmatched)),
      );
      tbody.append(tr);
    }
    table.append(thead, tbody);
    tableBodyContainer.append(table);

    resultsRendered = true;
    renderedResultRef = lastResult;
    renderedFilterText = packFilterText;
    writeScrollTop(tableBodyContainer, nextScroll);
    if (options.resetScroll || resultChanged) {
      savedTableScrollTop = 0;
    }
  }

  function render() {
    const prevViewScroll = readScrollTop(view);
    const outPath = getSettings().babeleOutputPath ?? "translations/neptunium-babele";
    snapshotStatusLine.textContent = resolvedSnapshotId
      ? tf("BabeleTab.StatusSnapshot", { id: resolvedSnapshotId })
      : t("BabeleTab.StatusSnapshotNone");

    const dirDisplay = discoveryStatus?.babeleDirectory || t("BabeleTab.BabeleDirDefault");
    const activeDisplay = discoveryStatus?.babeleActive
      ? t("BabeleTab.BabeleActive")
      : t("BabeleTab.BabeleInactive");
    babeleStatusLine.textContent = tf("BabeleTab.StatusBabele", {
      status: activeDisplay,
      dir: dirDisplay,
      out: outPath,
    });

    if (discoveryStatus?.previousManifest) {
      const pm = discoveryStatus.previousManifest;
      lastBuildLine.hidden = false;
      lastBuildLine.textContent = tf("BabeleTab.StatusLastBuild", {
        at: pm.generatedAt,
        files: pm.generatedCollections.length,
        neutralized: pm.neutralizedCollections.length,
      });
    } else {
      lastBuildLine.hidden = true;
    }

    const fixCount = discoveryStatus?.fix512Files.length ?? 0;
    fix512Toggle.label.hidden = fixCount === 0;
    fix512Toggle.textSpan.textContent = tf("BabeleTab.Option.IncludeFix512", { count: fixCount });

    const libCount = discoveryStatus?.libraryZhFiles.length ?? 0;
    libraryZhToggle.label.hidden = libCount === 0;
    libraryZhToggle.textSpan.textContent = tf("BabeleTab.Option.IncludeLibraryZh", { count: libCount });

    coldFishToggle.label.hidden = !discoveryStatus?.coldFishActive;

    const existingDir = discoveryStatus?.babeleDirectory ?? "";
    const hasConflictDir = Boolean(existingDir && existingDir !== outPath);
    forceDirToggle.label.hidden = !hasConflictDir;
    forceDirToggle.textSpan.textContent = tf("BabeleTab.Option.ForceOverrideDir", { dir: existingDir });

    const activeConflict = directoryConflict || (hasConflictDir && !forceDirToggle.cb.checked ? existingDir : "");
    if (activeConflict && activateBabeleToggle.cb.checked) {
      conflictBanner.hidden = false;
      conflictBanner.textContent = tf("BabeleTab.DirConflictWarning", { dir: activeConflict });
    } else {
      conflictBanner.hidden = true;
    }

    if (localCuratedFiles && localCuratedFiles.length > 0) {
      curatedStatus.textContent = tf("BabeleTab.Option.CuratedSelected", { count: localCuratedFiles.length });
    } else {
      curatedStatus.textContent = tf("BabeleTab.Option.CuratedNone", {
        count: discoveryStatus?.persistedCuratedFiles.length ?? 0,
      });
    }

    const disabled = !babelePackManager || getBusy() || working;
    previewBtn.disabled = disabled;
    generateBtn.disabled = disabled;
    curatedPickBtn.disabled = disabled;
    generateBtn.textContent = working
      ? t("BabeleTab.Actions.Generating")
      : t("BabeleTab.Actions.Generate");

    renderProgress();
    renderResults();
    writeScrollTop(view, prevViewScroll);
  }

  async function refreshStatus() {
    if (!babelePackManager) return;
    try {
      discoveryStatus = await babelePackManager.getStatus();
    } catch {
      // keep previous status cleanly
    }
    render();
  }

  async function onActivate() {
    if (!statusInitialized && babelePackManager) {
      statusInitialized = true;
      await refreshStatus();
    } else {
      render();
    }
  }

  /** @param {boolean} isDeploy */
  async function runAction(isDeploy) {
    if (!babelePackManager || getBusy() || working) return;
    working = true;
    setBusy(true);
    setGlobalError(null);
    directoryConflict = null;
    progressState = { stage: "prepare", current: 0, total: 1, message: "" };
    render();

    try {
      const opts = collectRunOptions();
      if (isDeploy) {
        const res = await babelePackManager.generateAndDeployGapPack(opts);
        lastResult = res;
        directoryConflict = res.babeleDirectoryConflict;
        const okMsg = tf("BabeleTab.Notice.DeployDone", {
          uploaded: res.uploadedFiles,
          emitted: res.stats.emittedEntries,
        });
        setStatusBanner(okMsg);
        notify("info", okMsg);
        await refreshStatus();
      } else {
        const res = await babelePackManager.previewGapPack(opts);
        lastResult = res;
        const okMsg = tf("BabeleTab.Notice.PreviewDone", {
          emitted: res.stats.emittedEntries,
          files: res.stats.generatedFiles,
          unmatched: res.stats.unmatched,
        });
        setStatusBanner(okMsg);
        notify("info", okMsg);
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      setGlobalError(msg);
      notify("error", msg);
    } finally {
      working = false;
      progressState = null;
      setBusy(false);
      onMutationComplete();
    }
  }

  curatedPickBtn.onclick = () => {
    /** @type {HTMLInputElement & { click?: () => void }} */ (curatedInput).click?.();
  };

  curatedInput.onchange = () => {
    const rawFiles = /** @type {Iterable<BrowserFileLike> | null} */ (/** @type {unknown} */ (curatedInput.files));
    const jsonFiles = rawFiles
      ? Array.from(rawFiles).filter(f => String(f?.name ?? "").toLowerCase().endsWith(".json"))
      : [];
    localCuratedFiles = jsonFiles.length > 0 ? jsonFiles : null;
    render();
  };

  activateBabeleToggle.cb.onchange = render;
  forceDirToggle.cb.onchange = render;
  previewBtn.onclick = () => runAction(false);
  generateBtn.onclick = () => runAction(true);

  downloadChecklistBtn.onclick = () => {
    if (!lastResult) return;
    const payload = {
      generatedAt: lastResult.manifest.generatedAt,
      snapshotId: lastResult.manifest.snapshotId,
      unmatchedCount: lastResult.unmatchedChecklist.length,
      items: lastResult.unmatchedChecklist,
    };
    downloadText(
      `neptunium-babele-unmatched-${new Date().toISOString().slice(0, 10)}.json`,
      `${JSON.stringify(payload, null, 2)}\n`,
      "application/json;charset=utf-8",
    );
  };

  filterSearch.oninput = () => {
    packFilterText = filterSearch.value;
    renderResults({ resetScroll: true });
  };

  /** @param {string | null} nextId */
  function setSnapshotId(nextId) {
    resolvedSnapshotId = nextId;
  }

  return {
    element: view,
    setSnapshotId,
    onActivate,
    captureScroll() {
      savedViewScrollTop = readScrollTop(view);
      savedTableScrollTop = readScrollTop(tableBodyContainer);
    },
    restoreScroll() {
      writeScrollTop(view, savedViewScrollTop);
      writeScrollTop(tableBodyContainer, savedTableScrollTop);
    },
    render,
  };
}
