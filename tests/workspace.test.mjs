import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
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
  assert.deepEqual(manifest.styles, ["styles/neptunium.css"]);

  const dnd5eRel = manifest.relationships.systems.find(sys => sys.id === "dnd5e");
  assert.equal(dnd5eRel.compatibility.minimum, "5.3.0");
  assert.equal(dnd5eRel.compatibility.maximum, "5.3.999");

  const en = JSON.parse(await readFile(join(directory, "lang/en.json"), "utf8"));
  const cn = JSON.parse(await readFile(join(directory, "lang/cn.json"), "utf8"));
  assert.deepEqual(Object.keys(cn).sort(), Object.keys(en).sort());
  assert.equal(en["CHRISPREMADES.Medkit.ModuleIds.neptunium"], "Neptunium Recipe");
  assert.equal(cn["CHRISPREMADES.Medkit.ModuleIds.neptunium"], "Neptunium 规则配方");
  for (const [key, value] of Object.entries(cn)) {
    assert.ok(typeof value === "string" && value.trim().length > 0, `Missing CN value for ${key}`);
  }
});

test("workspace fvtt-dev launcher discovers neptunium module", async t => {
  const workspaceRoot = resolve(root, "../..");
  const launcherPath = join(workspaceRoot, "tools/fvtt-dev.mjs");
  if (!existsSync(launcherPath)) {
    t.skip("Standalone checkout without parent fvtt workspace");
    return;
  }
  const fvttDev = await import(pathToFileURL(launcherPath).href);
  const discovered = fvttDev.discoverWorkspaceModules(workspaceRoot);
  const record = discovered.get("neptunium");
  assert.ok(record, "Expected discoverWorkspaceModules to find neptunium");
  assert.equal(record.id, "neptunium");
  assert.equal(record.sourceDir, join(root, "module"));
});

test("main entrypoint registers settings, menu, preUpdateItem guard, and apiVersion 1", async () => {
  const hooks = new Map();
  const registeredSettings = new Map();
  const registeredMenus = new Map();
  const registeredActions = [];
  const storedValues = new Map();
  let fix512Active = false;
  const modRecord = { id: "neptunium", version: "0.1.0", active: true, api: null };
  const sidebarLayoutRecord = {
    id: "sidebar-layout",
    active: true,
    api: {
      registerAction(action) {
        registeredActions.push(action);
        return true;
      },
    },
  };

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
    user: { id: "gm1", isGM: true },
    modules: {
      get: id => (id === "neptunium"
        ? modRecord
        : id === "sidebar-layout"
          ? sidebarLayoutRecord
          : id === "512-zh-fix"
            ? { id: "512-zh-fix", active: fix512Active }
            : undefined),
    },
    settings: {
      register(ns, key, def) {
        registeredSettings.set(`${ns}.${key}`, def);
        storedValues.set(`${ns}.${key}`, def.default);
      },
      registerMenu(ns, key, def) {
        registeredMenus.set(`${ns}.${key}`, def);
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
    assert.ok(hooks.has("cprReady"));
    assert.ok(hooks.has("createItem"));
    assert.ok(hooks.has("renderItemDirectory"));
    assert.ok(hooks.has("renderActorDirectory"));
    assert.ok(hooks.has("renderSidebar"));
    assert.ok(hooks.has("sidebarLayoutApplied"));
    assert.ok(hooks.has("QuickInsert:IndexCompleted"));
    assert.ok(hooks.has("preUpdateItem"));
    assert.ok(hooks.has("preUpdateActor"));
    assert.ok(hooks.has("babele.ready"));
    assert.ok(hooks.has("babele.dataLoaded"));
    assert.ok(hooks.has("babele.reinitialized"));
    assert.ok(hooks.has("babele.translateDocumentData"));
    for (const packHook of [
      "updateItem",
      "deleteItem",
      "createActor",
      "updateActor",
      "deleteActor",
      "createRollTable",
      "updateRollTable",
      "deleteRollTable",
    ]) {
      assert.ok(hooks.has(packHook), `Expected hook ${packHook} to be registered`);
    }

    for (const fn of hooks.get("init")) fn();
    assert.equal(modRecord.api, mod.api);
    assert.equal(modRecord.api.apiVersion, 1);
    assert.equal(typeof modRecord.api.getEcosystemStatus, "function");
    assert.equal(typeof modRecord.api.syncEcosystem, "function");
    assert.equal(typeof modRecord.api.openBrowser, "function");
    assert.equal(typeof modRecord.api.listSnapshots, "function");
    assert.equal(typeof modRecord.api.activateSnapshot, "function");
    assert.equal(typeof modRecord.api.buildSnapshot, "function");
    assert.equal(typeof modRecord.api.archiveSnapshot, "function");
    assert.equal(typeof modRecord.api.unarchiveSnapshot, "function");
    assert.equal(typeof modRecord.api.inspectSnapshotAudit, "function");
    assert.equal(typeof modRecord.api.getBabelePackStatus, "function");
    assert.equal(typeof modRecord.api.previewBabeleGapPack, "function");
    assert.equal(typeof modRecord.api.generateBabeleGapPack, "function");
    assert.equal(typeof modRecord.api.searchSpells, "function");
    assert.equal(typeof modRecord.api.previewSpell, "function");
    assert.equal(typeof modRecord.api.importSpell, "function");
    assert.equal(typeof modRecord.api.convertSpellRecord, "function");
    assert.equal(typeof modRecord.api.searchMonsters, "function");
    assert.equal(typeof modRecord.api.previewMonster, "function");
    assert.equal(typeof modRecord.api.importMonster, "function");
    assert.equal(typeof modRecord.api.convertMonsterRecord, "function");

    for (const expectedKey of [
      "neptunium.activeSnapshotId",
      "neptunium.snapshotStorePath",
      "neptunium.defaultNameMode",
      "neptunium.defaultDescriptionLanguage",
      "neptunium.reuseOfficialSrd",
      "neptunium.allowPlayerBrowse",
      "neptunium.globalSearchEntities",
      "neptunium.globalSearchLibraries",
      "neptunium.babeleOutputPath",
      "neptunium.enableBabeleNameSanitizer",
      "neptunium.customRecipesJson",
      "neptunium.preferExternalAutomationOnImport",
      "neptunium.medkitProviderScope",
      "neptunium.medkitPriority",
    ]) {
      assert.ok(registeredSettings.has(expectedKey), `Missing setting ${expectedKey}`);
    }
    assert.ok(registeredMenus.has("neptunium.openBrowser"));
    assert.equal(typeof modRecord.api.getCprMedkitStatus, "function");
    assert.deepEqual(modRecord.api.getCprMedkitStatus(), {
      installed: false,
      cprActive: false,
      preferExternalAutomationOnImport: "player-and-standalone",
      medkitProviderScope: "recipes-only",
      medkitPriority: 100,
      lastError: null,
    });

    assert.deepEqual(mod.getStatus(), {
      moduleId: "neptunium",
      version: "0.1.0",
      ready: false,
      activeSnapshotId: null,
      snapshotStorePath: "neptunium-snapshots",
      reuseOfficialSrd: true,
      allowPlayerBrowse: true,
    });

    await storedValues.set("neptunium.activeSnapshotId", "snap-2026-11-29");
    let unexpectedFetchCount = 0;
    const prevFetch = globalThis.fetch;
    globalThis.fetch = async () => {
      unexpectedFetchCount += 1;
      throw new Error("Should not fetch when neither Quick Insert nor Truesight is active");
    };
    try {
      for (const fn of hooks.get("ready")) fn();
      await new Promise(resolve => setTimeout(resolve, 10));
    } finally {
      globalThis.fetch = prevFetch;
    }
    assert.equal(unexpectedFetchCount, 0);
    assert.deepEqual(mod.getEcosystemStatus(), {
      snapshotId: null,
      canBrowse: true,
      entitiesMode: "all",
      librariesMode: "all",
      quickInsertCount: 0,
      truesightRegistered: false,
      publicationCount: 0,
    });
    assert.equal(registeredActions.length, 1);
    assert.equal(registeredActions[0].id, "neptunium.open");
    assert.equal(registeredActions[0].icon, "fa-solid fa-book-sparkles");
    assert.equal(registeredActions[0].label, "NEPTUNIUM.Sidebar.Launcher");
    assert.equal(registeredActions[0].visible(), true);
    assert.deepEqual(mod.getStatus(), {
      moduleId: "neptunium",
      version: "0.1.0",
      ready: true,
      activeSnapshotId: "snap-2026-11-29",
      snapshotStorePath: "neptunium-snapshots",
      reuseOfficialSrd: true,
      allowPlayerBrowse: true,
    });

    // Verify preUpdateItem protects Neptunium flags on full overwrite
    const itemDoc = {
      flags: {
        neptunium: {
          schemaVersion: 1,
          snapshotId: "snap-2026-11-29",
          key: "spell|phb|fireball",
          prop: "spell",
          source: "PHB",
          rulesEdition: "2014",
          library: "official",
          pairingStatus: "bilingual",
          englishName: "Fireball",
          chineseName: "火球术",
          conversionHash: "abc",
          textLanguage: "zh",
          automationSource: "english-structured",
          degraded: false,
          degradationReasons: [],
        },
      },
    };
    const medkitChanges = { flags: { "chris-premades": { updated: true } } };
    for (const fn of hooks.get("preUpdateItem")) {
      fn(itemDoc, medkitChanges, { diff: false, recursive: false });
    }
    assert.deepEqual(medkitChanges.flags.neptunium, itemDoc.flags.neptunium);
    assert.deepEqual(medkitChanges.flags["chris-premades"], { updated: true });

    const embeddedMonsterItemDoc = {
      flags: {
        neptunium: {
          section: "action",
          englishName: "Scimitar",
          chineseName: "弯刀",
        },
      },
    };
    const embeddedMedkitChanges = { flags: { "chris-premades": { medkit: true } } };
    for (const fn of hooks.get("preUpdateItem")) {
      fn(embeddedMonsterItemDoc, embeddedMedkitChanges, { diff: false, recursive: false });
    }
    assert.deepEqual(embeddedMedkitChanges.flags.neptunium, embeddedMonsterItemDoc.flags.neptunium);
    assert.deepEqual(embeddedMedkitChanges.flags["chris-premades"], { medkit: true });

    const actorDoc = {
      flags: {
        neptunium: {
          ...itemDoc.flags.neptunium,
          key: "monster|mm|en:goblin",
          prop: "monster",
        },
      },
    };
    const actorChanges = { flags: { neptunium: null } };
    for (const fn of hooks.get("preUpdateActor")) {
      fn(actorDoc, actorChanges, { diff: false, recursive: false });
    }
    assert.deepEqual(actorChanges.flags.neptunium, actorDoc.flags.neptunium);

    // Verify babele.translateDocumentData cleans glued/shield names unless 512-zh-fix active or disabled
    const makeCtx = () => ({
      source: { name: "Wooden Shield", system: { type: { value: "shield" } } },
      translated: { name: "木质护盾术wooden shield" },
      metadata: { collection: "test.pack" },
    });
    const ctxActive = makeCtx();
    for (const fn of hooks.get("babele.translateDocumentData")) fn(ctxActive);
    assert.equal(ctxActive.translated.name, "木质盾牌");

    fix512Active = true;
    const ctxYield512 = makeCtx();
    for (const fn of hooks.get("babele.translateDocumentData")) fn(ctxYield512);
    assert.equal(ctxYield512.translated.name, "木质护盾术wooden shield");
    fix512Active = false;

    await storedValues.set("neptunium.enableBabeleNameSanitizer", false);
    const ctxDisabled = makeCtx();
    for (const fn of hooks.get("babele.translateDocumentData")) fn(ctxDisabled);
    assert.equal(ctxDisabled.translated.name, "木质护盾术wooden shield");

    delete globalThis.game;
    assert.deepEqual(mod.getStatus(), {
      moduleId: "neptunium",
      version: "0.0.0",
      ready: true,
      activeSnapshotId: null,
      snapshotStorePath: "neptunium-snapshots",
      reuseOfficialSrd: true,
      allowPlayerBrowse: true,
    });
  } finally {
    globalThis.Hooks = prevHooks;
    globalThis.game = prevGame;
  }
});
