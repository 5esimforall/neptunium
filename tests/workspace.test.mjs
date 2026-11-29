import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { readModules, root } from "../tools/workspace.mjs";

test("module manifest and i18n language files match workspace contract", async () => {
  const modules = await readModules();
  assert.equal(modules.length, 1);

  const [{ directory, manifest }] = modules;
  assert.equal(manifest.id, "neptunium");
  assert.equal(manifest.compatibility.minimum, "13");
  assert.equal(manifest.compatibility.maximum, "13");

  const dnd5eRel = manifest.relationships.systems.find(sys => sys.id === "dnd5e");
  assert.equal(dnd5eRel.compatibility.minimum, "5.3.0");
  assert.equal(dnd5eRel.compatibility.maximum, "5.3.999");

  const en = JSON.parse(await readFile(join(directory, "lang/en.json"), "utf8"));
  const cn = JSON.parse(await readFile(join(directory, "lang/cn.json"), "utf8"));
  assert.deepEqual(Object.keys(cn).sort(), Object.keys(en).sort());
  for (const [key, value] of Object.entries(cn)) {
    assert.ok(typeof value === "string" && value.trim().length > 0, `Missing CN value for ${key}`);
  }
});

test("workspace fvtt-dev launcher discovers neptunium module", async () => {
  const workspaceRoot = resolve(root, "../..");
  const fvttDev = await import(pathToFileURL(join(workspaceRoot, "tools/fvtt-dev.mjs")).href);
  const discovered = fvttDev.discoverWorkspaceModules(workspaceRoot);
  const record = discovered.get("neptunium");
  assert.ok(record, "Expected discoverWorkspaceModules to find neptunium");
  assert.equal(record.id, "neptunium");
  assert.equal(record.sourceDir, join(root, "module"));
});

test("main entrypoint registers settings and exposes apiVersion 1", async () => {
  const hooks = new Map();
  const registeredSettings = new Map();
  const storedValues = new Map();
  const modRecord = { id: "neptunium", version: "0.1.0", active: true, api: null };

  const prevHooks = globalThis.Hooks;
  const prevGame = globalThis.game;
  globalThis.Hooks = {
    on(name, fn) {
      const list = hooks.get(name) ?? [];
      list.push(fn);
      hooks.set(name, list);
      return list.length;
    },
    once(name, fn) {
      return this.on(name, fn);
    },
    off() {},
    callAll() {
      return true;
    },
  };
  globalThis.game = {
    modules: { get: id => (id === "neptunium" ? modRecord : undefined) },
    settings: {
      register(ns, key, def) {
        registeredSettings.set(`${ns}.${key}`, def);
        storedValues.set(`${ns}.${key}`, def.default);
      },
      get(ns, key) {
        return storedValues.get(`${ns}.${key}`);
      },
      async set(ns, key, val) {
        storedValues.set(`${ns}.${key}`, val);
      },
    },
    i18n: { localize: key => key, format: key => key },
  };

  try {
    const mod = await import(`${pathToFileURL(join(root, "module/scripts/main.mjs")).href}?t=${Date.now()}`);
    assert.ok(hooks.has("init"));
    assert.ok(hooks.has("ready"));

    for (const fn of hooks.get("init")) fn();
    assert.equal(modRecord.api, mod.api);
    assert.equal(modRecord.api.apiVersion, 1);
    assert.ok(registeredSettings.has("neptunium.activeSnapshotId"));
    assert.ok(registeredSettings.has("neptunium.snapshotStorePath"));
    assert.deepEqual(mod.getStatus(), {
      moduleId: "neptunium",
      version: "0.1.0",
      ready: false,
      activeSnapshotId: null,
      snapshotStorePath: "neptunium-snapshots",
    });

    await storedValues.set("neptunium.activeSnapshotId", "snap-2026-11-29");
    for (const fn of hooks.get("ready")) fn();
    assert.deepEqual(mod.getStatus(), {
      moduleId: "neptunium",
      version: "0.1.0",
      ready: true,
      activeSnapshotId: "snap-2026-11-29",
      snapshotStorePath: "neptunium-snapshots",
    });
  } finally {
    globalThis.Hooks = prevHooks;
    globalThis.game = prevGame;
  }
});
