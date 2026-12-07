import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  SOURCE_WARNING_I18N_PREFIX,
  SOURCE_WARNING_TEMPLATES,
  formatSourceWarning,
  sourceWarning,
} from "../module/scripts/domain/builder/source-warning.mjs";
import { assessSnapshotHealth } from "../module/scripts/domain/snapshot-health.mjs";
import { createBusyState } from "../module/scripts/runtime/runtime-utils.mjs";
import { createSnapshotsTabController, formatSnapshotTimestamp } from "../module/scripts/runtime/snapshots-tab.mjs";
import { createWorldRefreshTabController } from "../module/scripts/runtime/world-refresh-tab.mjs";
import { findAll, hasClass, installDomStubs } from "./helpers/dom-stub.mjs";

const EN = JSON.parse(readFileSync(new URL("../module/lang/en.json", import.meta.url), "utf8"));
const CN = JSON.parse(readFileSync(new URL("../module/lang/cn.json", import.meta.url), "utf8"));

/**
 * @param {number} bilingual
 * @param {number} enOnly
 * @param {number} zhOnly
 */
const counts = (bilingual, enOnly, zhOnly) => ({
  total: bilingual + enOnly + zhOnly,
  bilingual,
  enOnly,
  zhOnly,
  withSideData: 0,
});

test("snapshot health flags empty snapshots and reports populated snapshots as healthy", () => {
  assert.deepEqual(
    assessSnapshotHealth({
      counts: counts(10, 0, 5),
      countsByType: { spell: counts(10, 0, 0), monster: counts(0, 0, 5) },
    }),
    [],
  );

  assert.deepEqual(
    assessSnapshotHealth({
      counts: counts(0, 0, 0),
      countsByType: {
        table: counts(0, 0, 0),
        homebrewThing: counts(0, 0, 0),
        spell: counts(0, 0, 0),
      },
    }),
    [{ code: "empty-snapshot", entityTypes: ["spell", "table", "homebrewThing"] }],
    "findings group types in snapshot entity order, unknown types last",
  );

  assert.deepEqual(assessSnapshotHealth({}), [{ code: "empty-snapshot", entityTypes: [] }]);
  assert.deepEqual(assessSnapshotHealth({ counts: null, countsByType: null }), [{ code: "empty-snapshot", entityTypes: [] }]);
});

test("source warnings are coded and render through localized templates with an English fallback", () => {
  const warning = sourceWarning("corpus-file-malformed", "entities/feats/records.json", new SyntaxError("Unexpected token i"));
  assert.deepEqual(warning, {
    code: "corpus-file-malformed",
    params: { path: "entities/feats/records.json", error: "Unexpected token i" },
  });
  assert.deepEqual(sourceWarning("recipe-invalid", "custom/recipes.json", "missing id").params.error, "missing id");

  assert.equal(
    formatSourceWarning(warning, key => CN[key] ?? key),
    "已跳过格式错误的语料文件“entities/feats/records.json”：Unexpected token i",
  );
  assert.equal(
    formatSourceWarning(warning, key => key),
    "Skipped malformed 5etools-uni corpus file \"entities/feats/records.json\": Unexpected token i",
    "untranslated codes fall back to the English template",
  );
  assert.equal(formatSourceWarning({ code: "unknown-warning", params: { path: "x" } }), "unknown-warning {\"path\":\"x\"}");

  for (const [code, template] of Object.entries(SOURCE_WARNING_TEMPLATES)) {
    const key = `${SOURCE_WARNING_I18N_PREFIX}${code}`;
    assert.equal(EN[key], template, `${code} English resource matches the template`);
    assert.ok(CN[key], `${code} has a Chinese template`);
    assert.deepEqual(
      [...CN[key].matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort(),
      [...template.matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort(),
      `${code} Chinese template keeps the placeholders`,
    );
  }
});

test("snapshot timestamps follow the interface language and keep unparsable values", () => {
  const iso = "2026-12-01T09:04:02.556Z";
  const plain = (/** @type {string} */ text) => text.replace(/\s/g, " ");
  assert.equal(plain(formatSnapshotTimestamp(iso, "cn", { timeZone: "UTC" })), "2026年12月1日 09:04");
  assert.equal(plain(formatSnapshotTimestamp(iso, "en", { timeZone: "UTC" })), "Dec 1, 2026, 9:04 AM");
  assert.equal(
    plain(formatSnapshotTimestamp(iso, "not a locale!", { timeZone: "UTC" })),
    "Dec 1, 2026, 9:04 AM",
    "an invalid language tag falls back to English",
  );
  assert.equal(formatSnapshotTimestamp("yesterday", "cn"), "yesterday");
  assert.equal(formatSnapshotTimestamp("", "cn"), "");
});

/**
 * Snapshots tab with a fake manager; `registry` entries become the cards.
 * @param {{ busy?: ReturnType<typeof createBusyState>, buildWarnings?: unknown[] }} [options]
 */
function createSnapshotsHarness(options = {}) {
  const busy = options.busy ?? createBusyState();
  const ctrl = createSnapshotsTabController({
    el: (tag, text = null, cls = null) => {
      const node = document.createElement(tag);
      if (text !== null && text !== undefined) node.textContent = text;
      if (cls) node.className = cls;
      return node;
    },
    fillSelect: (selectEl, allLabel, items, currentValue) => {
      selectEl.replaceChildren();
      const allOpt = document.createElement("option");
      allOpt.textContent = allLabel;
      allOpt.value = "";
      selectEl.append(allOpt);
      for (const item of items) {
        const opt = document.createElement("option");
        opt.textContent = item.label;
        opt.value = item.value;
        selectEl.append(opt);
      }
      selectEl.value = items.some(i => i.value === currentValue) ? currentValue : "";
    },
    t: suffix => CN[`NEPTUNIUM.${suffix}`] ?? `NEPTUNIUM.${suffix}`,
    tf: (suffix, data) => {
      const template = CN[`NEPTUNIUM.${suffix}`] ?? `NEPTUNIUM.${suffix}`;
      return template.replace(/\{(\w+)\}/g, (match, name) => (name in data ? String(data[name]) : match));
    },
    getLang: () => "cn",
    formatSourceWarning: warning => formatSourceWarning(warning, key => CN[key] ?? key),
    getUser: () => ({ isGM: true }),
    getSettings: () => ({ snapshotStorePath: "store", activeSnapshotId: "snap-good" }),
    activateSnapshot: async () => {},
    snapshotManager: {
      suggestSnapshotId: () => "snap-new",
      async buildSnapshot() {
        return {
          manifest: { id: "snap-new", counts: counts(1, 0, 0) },
          warnings: options.buildWarnings ?? [],
          totalFiles: 3,
        };
      },
      async archiveSnapshot() {},
      async unarchiveSnapshot() {},
    },
    busy,
    feedback: { clear() {}, success() {}, warning() {}, failure() {} },
    reloadAll: async () => {},
    onMutationComplete: () => {},
  });
  ctrl.setState({
    registryState: {
      ok: true,
      registry: {
        schemaVersion: 1,
        activeSnapshotId: "snap-good",
        snapshots: [
          {
            id: "snap-good",
            createdAt: "2026-12-01T09:04:02.556Z",
            contentHash: "a".repeat(64),
            counts: counts(10, 0, 0),
            countsByType: { spell: counts(10, 0, 0) },
          },
          {
            id: "snap-empty",
            createdAt: "2026-11-30T03:00:00.000Z",
            contentHash: "b".repeat(64),
            counts: counts(0, 0, 0),
            countsByType: { spell: counts(0, 0, 0) },
          },
        ],
      },
    },
    resolvedSnapshotId: "snap-good",
  });
  ctrl.render();
  return { ctrl, busy };
}

/** @param {unknown} root @param {string} id */
const cardOf = (root, id) => findAll(root, n => hasClass(n, "np-snapshot-card"))
  .find(card => findAll(card, n => hasClass(n, "np-snapshot-id"))[0]?.textContent === id);

test("snapshot cards show a localized time with the raw timestamp and warn about empty snapshots", () => {
  const restore = installDomStubs();
  try {
    const { ctrl } = createSnapshotsHarness();
    const good = cardOf(ctrl.element, "snap-good");
    const empty = cardOf(ctrl.element, "snap-empty");

    const time = findAll(good, n => n.tagName === "TIME")[0];
    assert.equal(time.getAttribute("datetime"), "2026-12-01T09:04:02.556Z");
    assert.equal(time.title, "2026-12-01T09:04:02.556Z");
    assert.equal(time.textContent, formatSnapshotTimestamp("2026-12-01T09:04:02.556Z", "cn"));
    assert.doesNotMatch(time.textContent, /T09:04:02/, "the card no longer shows the raw ISO string");
    const hashLine = findAll(good, n => hasClass(n, "np-snapshot-hash"))[0];
    assert.equal(hashLine.textContent, `sha256:${"a".repeat(12)} · 合计 10 项条目`);

    assert.equal(findAll(good, n => hasClass(n, "np-snapshot-health")).length, 0, "a healthy snapshot has no warning");
    const notices = findAll(empty, n => hasClass(n, "np-snapshot-health"));
    assert.equal(notices.length, 1);
    const pill = findAll(notices[0], n => hasClass(n, "np-pill-warn"))[0];
    assert.equal(pill.textContent, CN["NEPTUNIUM.Snapshot.Health.empty-snapshot.Pill"]);
  } finally {
    restore();
  }
});

test("snapshot card and builder controls follow the shared busy flag", async () => {
  const restore = installDomStubs();
  try {
    const { ctrl, busy } = createSnapshotsHarness();
    const buttons = () => findAll(ctrl.element, n => hasClass(n, "np-activate-btn") || hasClass(n, "np-archive-btn"));
    const idInput = findAll(ctrl.element, n => hasClass(n, "np-builder-id-input"))[0];
    assert.ok(buttons().length >= 2);
    assert.ok(buttons().every(button => button.disabled === false));
    assert.equal(idInput.disabled, false);

    busy.set(true);
    assert.ok(buttons().every(button => button.disabled === true));
    assert.equal(idInput.disabled, true);
    busy.set(false);
    assert.ok(buttons().every(button => button.disabled === false));
    assert.equal(idInput.disabled, false);

    // Build stays disabled until a 5etools-uni corpus folder is chosen
    const buildBtn = findAll(ctrl.element, n => hasClass(n, "np-build-btn"))[0];
    assert.equal(buildBtn.disabled, true);

    const detached = buttons()[0];
    ctrl.render();
    busy.set(true);
    assert.equal(detached.disabled, false);
    assert.ok(buttons().every(button => button.disabled === true));
    busy.set(false);
  } finally {
    restore();
  }
});

test("snapshot builder lists source warnings in the interface language", async () => {
  const restore = installDomStubs();
  try {
    const { ctrl } = createSnapshotsHarness({
      buildWarnings: [sourceWarning("corpus-file-malformed", "entities/feats/records.json", new Error("Unexpected end of JSON input"))],
    });
    const dirInput = findAll(ctrl.element, n => hasClass(n, "np-corpus-dir-input"))[0];
    dirInput.files = [
      { name: "sources.json", webkitRelativePath: "local-5etools/catalog/sources.json", size: 10 },
      { name: "level-1.json", webkitRelativePath: "local-5etools/entities/spells/by-level/level-1.json", size: 10 },
    ];
    dirInput.onchange();
    const buildBtn = findAll(ctrl.element, n => hasClass(n, "np-build-btn"))[0];
    assert.equal(buildBtn.disabled, false);
    await buildBtn.onclick();
    ctrl.render();
    const items = findAll(findAll(ctrl.element, n => hasClass(n, "np-builder-warnings"))[0], n => n.tagName === "LI");
    assert.deepEqual(items.map(li => li.textContent), ["已跳过格式错误的语料文件“entities/feats/records.json”：Unexpected end of JSON input"]);
  } finally {
    restore();
  }
});

test("world refresh controls follow the shared busy flag and their own preconditions", async () => {
  const restore = installDomStubs();
  try {
    const busy = createBusyState();
    const tab = createWorldRefreshTabController({
      el: (tag, text = null, cls = null) => {
        const node = document.createElement(tag);
        if (text !== null && text !== undefined) node.textContent = text;
        if (cls) node.className = cls;
        return node;
      },
      fillSelect: (selectEl, allLabel, items, currentValue) => {
        selectEl.replaceChildren();
        for (const item of [{ value: "", label: allLabel }, ...items]) {
          const opt = document.createElement("option");
          opt.textContent = item.label;
          opt.value = item.value;
          selectEl.append(opt);
        }
        selectEl.value = currentValue;
      },
      t: key => key,
      tf: key => key,
      getUser: () => ({ isGM: true }),
      worldRefreshService: {
        async scanWorldUpdates() {
          return {
            snapshotId: "snap-a",
            scannedCount: 2,
            counts: { "text-changed": 1, "mechanics-changed": 0, "multiple-changed": 0, "up-to-date": 0, "missing-in-snapshot": 1, unidentified: 0, error: 0, "visual-changed": 0 },
            entries: [
              { uuid: "Item.1", name: "A", documentName: "Item", status: "text-changed", textChanged: true, mechanicsChanged: false, visualChanged: false, changes: [], preservedCustomizations: [], skippedReasons: [], error: null, claimed: true },
              { uuid: "Item.2", name: "B", documentName: "Item", status: "missing-in-snapshot", textChanged: false, mechanicsChanged: false, visualChanged: false, changes: [], preservedCustomizations: [], skippedReasons: ["missing-in-snapshot"], error: null, claimed: true },
            ],
          };
        },
        async applyWorldUpdates() {
          return { mode: "text", updated: [], skipped: [], failed: [] };
        },
      },
      busy,
      feedback: { clear() {}, success() {}, warning() {}, failure() {} },
      onMutationComplete: () => {},
    });
    const find = cls => findAll(tab.element, n => hasClass(n, cls))[0];

    tab.render();
    assert.equal(find("np-refresh-scan-btn").disabled, true, "no snapshot, nothing to scan");
    tab.setSnapshotId("snap-a");
    tab.render();
    assert.equal(find("np-refresh-scan-btn").disabled, false);

    busy.set(true);
    assert.equal(find("np-refresh-scan-btn").disabled, true, "an action elsewhere disables Scan without a re-render");
    assert.equal(find("np-refresh-actor-items").disabled, true);
    busy.set(false);
    assert.equal(find("np-refresh-scan-btn").disabled, false);

    await find("np-refresh-scan-btn").onclick();
    const statusFilter = find("np-refresh-status-filter");
    statusFilter.value = "";
    statusFilter.onchange();
    const [applicable, missing] = findAll(tab.element, n => hasClass(n, "np-refresh-row-check"));
    assert.equal(applicable.disabled, false);
    assert.equal(missing.disabled, true, "rows the mode cannot refresh stay disabled");
    assert.equal(find("np-refresh-apply-btn").disabled, false);

    busy.set(true);
    assert.equal(applicable.disabled, true);
    assert.equal(find("np-refresh-apply-btn").disabled, true);
    busy.set(false);
    assert.equal(applicable.disabled, false);
    assert.equal(missing.disabled, true);

    find("np-refresh-clear-sel").onclick();
    assert.equal(find("np-refresh-apply-btn").disabled, true, "Apply waits for a selection");
    assert.equal(find("np-refresh-clear-sel").disabled, true);
  } finally {
    restore();
  }
});
