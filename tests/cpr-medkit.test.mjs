import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import vm from "node:vm";

import {
  DEFAULT_MEDKIT_PRIORITY,
  NEPTUNIUM_MEDKIT_SOURCE,
  compareNeptuniumMedkitVersion,
  computeNeptuniumMedkitVersion,
  editionToCprRules,
  formatExternalSourceShortLabel,
  getAppliedMedkitSource,
  getAppliedMedkitVersion,
  hasExternalAutomationFlags,
  isNeptuniumMedkitManagedFlags,
  mergeNeptuniumMedkitCandidate,
  normalizeCprRulesToEdition,
  normalizeMedkitPriority,
  normalizeMedkitProviderScope,
  normalizePreferExternalMode,
  selectExternalAutomationCandidate,
  shouldExposeNeptuniumMedkitCandidate,
  shouldHandoverOnImport,
  summarizeExternalAutomations,
} from "../module/scripts/domain/cpr-medkit.mjs";
import { preserveNeptuniumFlagsOnUpdate } from "../module/scripts/domain/metadata-guard.mjs";
import {
  clearRuntimeRecipes,
  registerRuntimeRecipes,
  setWorldCustomRecipes,
} from "../module/scripts/domain/recipes/index.mjs";
import { createNeptuniumBrowserClass } from "../module/scripts/runtime/browser-app.mjs";
import { createCprMedkitBridge } from "../module/scripts/runtime/cpr-medkit-bridge.mjs";
import { buildVirtualCompendiumUuid } from "../module/scripts/domain/ecosystem.mjs";
import { catalogFixture } from "./helpers/truesight-catalog.mjs";
import { createSpellImporter } from "../module/scripts/runtime/importer.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, "..");
const SIBLING_ZH_ALIASES_MEDKIT = join(root, "../fvtt-zh-aliases/shared/medkit-lookup.mjs");
const CPR_MODULES_DIR = process.env.CPR_MODULES_DIR;

function makeSpellRecord({
  source = "XGE",
  rulesEdition = source === "XPHB" ? "2024" : "2014",
  englishName = "Ceremony",
  chineseName = "仪式术",
  level = 1,
  school = "A",
  damageFormula = null,
} = {}) {
  const key = `spell|${source.toLowerCase()}|${englishName.toLowerCase()}`;
  return {
    identity: {
      key,
      prop: "spell",
      source,
      rulesEdition,
      englishName,
      chineseName,
      library: "official",
    },
    pairingStatus: "bilingual",
    english: {
      name: englishName,
      source,
      level,
      school,
      time: [{ number: 1, unit: "action" }],
      range: { type: "point", distance: { type: "feet", amount: 30 } },
      duration: [{ type: "instant" }],
      entries: damageFormula
        ? [`Target takes {@damage ${damageFormula}} fire damage on a failed Dexterity saving throw.`]
        : ["Perform a sacred ceremony."],
      ...(damageFormula ? { savingThrow: ["dexterity"] } : {}),
    },
    chinese: {
      name: chineseName,
      source,
      level,
      school,
      entries: ["法术中文说明。"],
    },
  };
}

function createRecipeFixtureSnapshotClient() {
  const ceremony = makeSpellRecord({
    source: "XGE",
    rulesEdition: "2014",
    englishName: "Ceremony",
    chineseName: "仪式术",
    level: 1,
    school: "A",
  });
  const poisonSpray = makeSpellRecord({
    source: "PHB",
    rulesEdition: "2014",
    englishName: "Poison Spray",
    chineseName: "毒气喷吐",
    level: 0,
    school: "C",
    damageFormula: "1d12",
  });
  const fireball = makeSpellRecord({
    source: "PHB",
    rulesEdition: "2014",
    englishName: "Fireball",
    chineseName: "火球术",
    level: 3,
    school: "V",
    damageFormula: "8d6",
  });

  const records = [ceremony, poisonSpray, fireball];
  const spellIndex = records.map(r => ({
    key: r.identity.key,
    bucket: "0",
    prop: "spell",
    source: r.identity.source,
    rulesEdition: r.identity.rulesEdition,
    library: r.identity.library,
    pairingStatus: r.pairingStatus,
    englishName: r.identity.englishName,
    chineseName: r.identity.chineseName,
    level: r.english.level,
    school: r.english.school,
  }));

  return {
    clearCache() {},
    async fetchRegistry() {
      return { ok: true, storePath: "neptunium-snapshots", registry: { activeSnapshotId: "snap-1", snapshots: [] } };
    },
    async fetchManifest() {
      return { schemaVersion: 1, snapshotId: "snap-1", counts: { spells: spellIndex.length } };
    },
    async fetchSourceCatalog() {
      return [
        { source: "PHB", rulesEdition: "2014", abbreviation: "PHB", title: "Player's Handbook" },
        { source: "XGE", rulesEdition: "2014", abbreviation: "XGE", title: "Xanathar's Guide to Everything" },
      ];
    },
    async fetchSpellIndex() {
      return spellIndex;
    },
    async fetchSpellRecord(_storePath, _snapId, key) {
      return records.find(r => r.identity.key === key) ?? null;
    },
    async fetchMonsterIndex() {
      return [];
    },
    async fetchMonsterRecord() {
      return null;
    },
    async fetchEntityIndex() {
      return [];
    },
    async fetchEntityRecord() {
      return null;
    },
  };
}

test("pure domain cpr-medkit helpers enforce policy matrix, version invariance, and flag distinction", () => {
  assert.equal(normalizePreferExternalMode("player-and-standalone"), "player-and-standalone");
  assert.equal(normalizePreferExternalMode("all"), "all");
  assert.equal(normalizePreferExternalMode("off"), "off");
  assert.equal(normalizePreferExternalMode("bogus"), "player-and-standalone");

  assert.equal(normalizeMedkitProviderScope("all"), "all");
  assert.equal(normalizeMedkitProviderScope("off"), "off");
  assert.equal(normalizeMedkitProviderScope("bad"), "recipes-only");

  assert.equal(normalizeMedkitPriority(50), 50);
  assert.equal(normalizeMedkitPriority("75"), 75);
  assert.equal(normalizeMedkitPriority(NaN), DEFAULT_MEDKIT_PRIORITY);
  assert.equal(normalizeMedkitPriority(999999), 10000);

  assert.equal(normalizeCprRulesToEdition("legacy"), "2014");
  assert.equal(normalizeCprRulesToEdition("modern"), "2024");
  assert.equal(normalizeCprRulesToEdition("other"), "unknown");
  assert.equal(editionToCprRules("2014"), "legacy");
  assert.equal(editionToCprRules("2024"), "modern");
  assert.equal(editionToCprRules("unknown"), undefined);

  assert.equal(formatExternalSourceShortLabel("chris-premades"), "CPR");
  assert.equal(formatExternalSourceShortLabel("gambits-premades"), "GPS");
  assert.equal(formatExternalSourceShortLabel("midi-item-showcase-community"), "MISC");

  // Flag ownership discrimination
  assert.equal(
    isNeptuniumMedkitManagedFlags({ "chris-premades": { info: { source: "neptunium", version: "builtin+12345678", rules: "legacy" } } }),
    true,
  );
  assert.equal(hasExternalAutomationFlags({ "chris-premades": { info: { source: "neptunium", version: "builtin+12345678" } } }), false);

  assert.equal(
    isNeptuniumMedkitManagedFlags({ "chris-premades": { info: { source: "chris-premades", identifier: "fireball" } } }),
    false,
  );
  assert.equal(
    isNeptuniumMedkitManagedFlags({
      "chris-premades": { info: { source: "neptunium" }, macros: { midi: { item: ["custom"] } } },
    }),
    false,
  );
  assert.equal(
    isNeptuniumMedkitManagedFlags({
      "chris-premades": { info: { source: "neptunium" } },
      "gambits-premades": { gpsUuid: "gps-1" },
    }),
    false,
  );
  assert.equal(
    hasExternalAutomationFlags({
      "chris-premades": { info: { source: "neptunium" } },
      "gambits-premades": { gpsUuid: "gps-1" },
    }),
    true,
  );

  // Version fingerprint ignores localized display text / artwork, tracks mechanical rules & recipe origin
  const docZh = {
    name: "仪式术",
    type: "spell",
    img: "icons/magic/holy/prayer.webp",
    system: {
      identifier: "ceremony",
      description: { value: "<p>中文说明</p>", chat: "" },
      source: { book: "XGE", rules: "2014" },
      level: 1,
      activities: {
        act1: { _id: "act1", type: "save", name: "赎罪", description: "中文动作", activation: { type: "action", condition: "条件" }, save: { ability: ["wis"], dc: { calculation: "", formula: "20" } } },
      },
    },
    effects: [{ _id: "eff1", name: "婚礼", description: "中文效果", img: "a.svg", changes: [{ key: "system.attributes.ac.bonus", mode: 2, value: "2" }] }],
    flags: { neptunium: { rulesEdition: "2014", automationSource: "recipe", recipeId: "spell.xge.ceremony", recipeOrigin: "builtin", textLanguage: "zh" } },
  };
  const docEn = {
    ...structuredClone(docZh),
    name: "Ceremony",
    img: "icons/other.webp",
    system: {
      ...structuredClone(docZh.system),
      description: { value: "<p>English description</p>", chat: "" },
      activities: {
        act1: { _id: "act1", type: "save", name: "Atonement", description: "English action", activation: { type: "action", condition: "Condition" }, save: { ability: ["wis"], dc: { calculation: "", formula: "20" } } },
      },
    },
    effects: [{ _id: "eff1", name: "Wedding", description: "English effect", img: "b.svg", changes: [{ key: "system.attributes.ac.bonus", mode: 2, value: "2" }] }],
    flags: { neptunium: { ...docZh.flags.neptunium, textLanguage: "en" } },
  };
  const verZh = computeNeptuniumMedkitVersion(docZh);
  const verEn = computeNeptuniumMedkitVersion(docEn);
  assert.match(verZh, /^builtin\+[0-9a-f]{8}$/);
  assert.equal(verZh, verEn, "Client nameMode / descriptionLanguage must not skew Medkit version");
  assert.equal(compareNeptuniumMedkitVersion(verZh, verEn), 1);

  const docEditedMech = structuredClone(docEn);
  docEditedMech.effects[0].changes[0].value = "3";
  assert.equal(compareNeptuniumMedkitVersion(verZh, computeNeptuniumMedkitVersion(docEditedMech)), 0);
  assert.equal(compareNeptuniumMedkitVersion(verZh, null), -1);

  // Handover policy matrix
  assert.equal(shouldHandoverOnImport({ mode: "off", targetKind: "world", itemType: "spell" }), false);
  assert.equal(shouldHandoverOnImport({ mode: "off", targetKind: "world", itemType: "spell", explicitOverride: true }), true);
  assert.equal(shouldHandoverOnImport({ mode: "player-and-standalone", targetKind: "world", itemType: "spell" }), true);
  assert.equal(shouldHandoverOnImport({ mode: "player-and-standalone", targetKind: "actor", actorType: "character", itemType: "spell" }), true);
  assert.equal(shouldHandoverOnImport({ mode: "player-and-standalone", targetKind: "actor", actorType: "npc", hasClassItem: false, itemType: "spell" }), false);
  assert.equal(shouldHandoverOnImport({ mode: "player-and-standalone", targetKind: "actor", actorType: "npc", hasClassItem: true, itemType: "spell" }), true);
  assert.equal(shouldHandoverOnImport({ mode: "player-and-standalone", targetKind: "npc-embedded", actorType: "npc", itemType: "spell" }), false);
  assert.equal(shouldHandoverOnImport({ mode: "player-and-standalone", targetKind: "pack", itemType: "spell", explicitOverride: true }), false);
  assert.equal(shouldHandoverOnImport({ mode: "player-and-standalone", targetKind: "world", itemType: "spell", explicitOverride: false }), false);
  assert.equal(shouldHandoverOnImport({ mode: "all", targetKind: "npc-embedded", actorType: "npc", itemType: "spell" }), true);

  // Anti-noise Medkit exposure policy
  assert.equal(shouldExposeNeptuniumMedkitCandidate({ scope: "off", isRecipe: true, appliedSource: null, hasExternalTakeover: false }), false);
  assert.equal(shouldExposeNeptuniumMedkitCandidate({ scope: "recipes-only", isRecipe: false, appliedSource: null, hasExternalTakeover: false }), false);
  assert.equal(shouldExposeNeptuniumMedkitCandidate({ scope: "recipes-only", isRecipe: true, appliedSource: null, hasExternalTakeover: false }), true);
  assert.equal(shouldExposeNeptuniumMedkitCandidate({ scope: "recipes-only", isRecipe: false, appliedSource: "gambits-premades", hasExternalTakeover: true }), true);
  assert.equal(shouldExposeNeptuniumMedkitCandidate({ scope: "recipes-only", isRecipe: false, appliedSource: "neptunium", hasExternalTakeover: false }), true);
  assert.equal(shouldExposeNeptuniumMedkitCandidate({ scope: "all", isRecipe: false, appliedSource: null, hasExternalTakeover: false }), true);

  // Candidate selection & idempotent priority sorting
  const npCand = { document: { uuid: "Item.np" }, priority: 100, source: NEPTUNIUM_MEDKIT_SOURCE, version: verZh };
  const gpsCand = { document: { uuid: "Compendium.gps.fb" }, priority: 20, source: "gambits-premades", version: "2.1.44" };
  const cprCand = { document: { uuid: "Compendium.cpr.fb" }, priority: 10, source: "chris-premades", version: "1.5.49" };
  const merged = mergeNeptuniumMedkitCandidate([npCand, gpsCand, cprCand], { ...npCand, version: "new" });
  assert.deepEqual(merged.map(m => m.source), ["chris-premades", "gambits-premades", "neptunium"]);
  assert.equal(selectExternalAutomationCandidate(merged)?.source, "chris-premades");
  assert.deepEqual(summarizeExternalAutomations(merged), {
    available: true,
    preferredSource: "chris-premades",
    sources: ["chris-premades", "gambits-premades"],
  });
});

test("runtime cpr-medkit-bridge provides recipe-only yellow status, fallback switchback, cross-edition isolation, and live recipe update tracking", async () => {
  clearRuntimeRecipes();
  setWorldCustomRecipes("");
  const settings = {
    activeSnapshotId: "snap-1",
    snapshotStorePath: "neptunium-snapshots",
    defaultNameMode: "zh",
    defaultDescriptionLanguage: "zh",
    localMechanicsReuseMode: "off",
    preferExternalAutomationOnImport: "off",
    medkitProviderScope: "recipes-only",
    medkitPriority: 100,
  };
  const fireballKey = "spell|phb|fireball";
  const importer = createSpellImporter({
    getTruesightCatalog: () => catalogFixture([[fireballKey, "2014", "Actor.hero.Item.spell"]]),
    lookupVirtualEntry: uuid => uuid === buildVirtualCompendiumUuid("spell", fireballKey) ? { prop: "spell", key: fireballKey } : null,
    snapshotClient: createRecipeFixtureSnapshotClient(),
    getSettings: () => settings,
    getPacks: () => new Map(),
  });

  const externalGpsDoc = { uuid: "Compendium.gps.Ceremony", name: "Ceremony", toObject: () => ({ name: "Ceremony", system: {}, effects: [], flags: {} }) };
  const compendiumUtils = {
    async getAllAutomations(item) {
      if (item.name === "Ceremony" || item.name === "仪式术") {
        return [{ document: externalGpsDoc, priority: 20, source: "gambits-premades", version: "2.1.44" }];
      }
      return [];
    },
    async getPreferredAutomation(item, opts) {
      return (await compendiumUtils.getAllAutomations(item, opts))[0]?.document;
    },
    async getAppliedOrPreferredAutomation(item, opts) {
      return (await compendiumUtils.getAllAutomations(item, opts))[0]?.document;
    },
  };
  const itemUtils = {
    getSource: item => item?.flags?.["chris-premades"]?.info?.source,
    getVersion: item => item?.flags?.["chris-premades"]?.info?.version,
    async isUpToDate() {
      return -1;
    },
    async itemUpdate() {},
  };
  const origGetAll = compendiumUtils.getAllAutomations;
  const cprGlobal = { utils: { compendiumUtils, itemUtils } };

  const bridge = createCprMedkitBridge({
    importer,
    getSettings: () => settings,
    getCprGlobal: () => cprGlobal,
    isCprModuleActive: () => true,
    isSelfModuleActive: () => true,
  });

  try {
    // Before install / if CPR inactive check
    const inactiveBridge = createCprMedkitBridge({
      importer,
      getSettings: () => settings,
      getCprGlobal: () => null,
      isCprModuleActive: () => false,
    });
    assert.equal(inactiveBridge.install(), false);
    assert.equal(inactiveBridge.getStatus().installed, false);

    assert.equal(bridge.install(), true);
    assert.equal(bridge.install(), true, "Repeated install must be idempotent");
    assert.equal(bridge.getStatus().installed, true);

    // 1. Plain non-recipe item without external takeover -> NO Neptunium candidate (prevents yellow icon spam)
    const plainPoisonItem = {
      name: "毒气喷吐",
      type: "spell",
      documentName: "Item",
      system: { source: { rules: "2014", book: "PHB" } },
      flags: { neptunium: { schemaVersion: 1, key: "spell|phb|poison spray", prop: "spell", rulesEdition: "2014" } },
    };
    assert.deepEqual(await compendiumUtils.getAllAutomations(plainPoisonItem, { rules: "legacy" }), []);

    // 2. Built-in recipe spell -> exposes Neptunium AFTER GPS (priority 100 > 20)
    const ceremonyItem = {
      name: "仪式术",
      type: "spell",
      documentName: "Item",
      system: { source: { rules: "2014", book: "XGE" } },
      flags: { neptunium: { schemaVersion: 1, key: "spell|xge|ceremony", prop: "spell", rulesEdition: "2014" } },
    };
    const ceremonyAutos = await compendiumUtils.getAllAutomations(ceremonyItem, { rules: "legacy" });
    assert.deepEqual(ceremonyAutos.map(a => a.source), ["gambits-premades", "neptunium"]);
    assert.equal(await compendiumUtils.getPreferredAutomation(ceremonyItem, { rules: "legacy" }), externalGpsDoc);

    // 3. Cross-edition isolation: asking for 2024 ("modern") on 2014 XGE Ceremony returns NO Neptunium candidate
    const modernQuery = await compendiumUtils.getAllAutomations(ceremonyItem, { rules: "modern" });
    assert.equal(modernQuery.some(a => a.source === "neptunium"), false);

    // 4. Plain spell already taken over by GPS exposes Neptunium native fallback in Medkit
    const takenOverPoison = {
      ...plainPoisonItem,
      flags: {
        ...plainPoisonItem.flags,
        "chris-premades": { info: { source: "gambits-premades", version: "2.1.44" } },
        "gambits-premades": { gpsUuid: "gps-poison" },
      },
    };
    const fallbackAutos = await compendiumUtils.getAllAutomations(takenOverPoison, { rules: "legacy" });
    assert.equal(fallbackAutos.length, 1);
    assert.equal(fallbackAutos[0].source, "neptunium");

    // 5. Non-Neptunium unclaimed PHB Fireball can apply a custom recipe without stamping flags.neptunium onto payload
    registerRuntimeRecipes([
      {
        id: "api.fb.custom",
        match: { prop: "spell", source: "PHB", englishName: "Fireball" },
        template: "smite",
        params: { label: { en: "Hot Blast", zh: "炽热冲击" }, damage: [{ formula: "1d6", type: "fire" }] },
      },
    ]);
    bridge.invalidateCache();
    const unclaimedFb = {
      uuid: "Actor.hero.Item.spell",
      name: "A renamed spell",
      type: "spell",
      documentName: "Item",
      system: { source: { rules: "2014", book: "PHB" }, identifier: "fireball" },
      flags: {},
    };
    const unclaimedAutos = await compendiumUtils.getAllAutomations(unclaimedFb, { rules: "legacy" });
    assert.equal(unclaimedAutos.length, 1);
    assert.equal(unclaimedAutos[0].source, "neptunium");
    const unclaimedObj = unclaimedAutos[0].document.toObject();
    assert.equal(unclaimedObj.flags?.neptunium, undefined, "Non-Neptunium items must not be claimed forcibly");

    // 6. Version tracking: 1 (up-to-date) -> immune to nameMode change -> 0 (out-of-date) on recipe edit
    const appliedVersion = ceremonyAutos.find(a => a.source === "neptunium").version;
    const npAppliedItem = {
      ...ceremonyItem,
      flags: {
        ...ceremonyItem.flags,
        "chris-premades": { info: { source: "neptunium", version: appliedVersion, rules: "legacy" } },
      },
    };
    assert.equal(await itemUtils.isUpToDate(npAppliedItem), 1);

    // Changing client nameMode does not cause false Out of Date status
    settings.defaultNameMode = "bilingual";
    bridge.invalidateCache();
    assert.equal(await itemUtils.isUpToDate(npAppliedItem), 1);
    assert.equal(
      (await compendiumUtils.getAppliedOrPreferredAutomation(npAppliedItem, { rules: "legacy" })).toObject().flags.neptunium.key,
      "spell|xge|ceremony",
    );

    // Updating recipe mechanics flips isUpToDate to 0
    registerRuntimeRecipes([
      {
        id: "api.xge.ceremony.v2",
        match: { prop: "spell", source: "XGE", englishName: "Ceremony" },
        priority: "errata",
        template: "smite",
        params: { label: { en: "Updated Rite", zh: "新版仪式" }, damage: [{ formula: "2d4", type: "radiant" }] },
      },
    ]);
    bridge.invalidateCache();
    assert.equal(await itemUtils.isUpToDate(npAppliedItem), 0);

    // 7. Stop() preserves later wrappers stacked outside Neptunium, and restores originals when topmost
    const laterWrapper = async (...args) => compendiumUtils.getAllAutomations.prev?.(...args) ?? [];
    const customCprHook = async (item, opts) => laterWrapper(item, opts);
    compendiumUtils.getAllAutomations = customCprHook;
    bridge.stop();
    assert.equal(compendiumUtils.getAllAutomations, customCprHook, "Later wrapper must remain intact");

    // When topmost, stop() cleanly restores original
    const bridge2 = createCprMedkitBridge({
      importer,
      getSettings: () => settings,
      getCprGlobal: () => ({ utils: { compendiumUtils: { getAllAutomations: origGetAll }, itemUtils: { isUpToDate: itemUtils.isUpToDate } } }),
      isCprModuleActive: () => true,
    });
    const cu2 = { getAllAutomations: origGetAll };
    const iu2 = { async isUpToDate() { return -1; } };
    const bridgeClean = createCprMedkitBridge({
      importer,
      getSettings: () => settings,
      getCprGlobal: () => ({ utils: { compendiumUtils: cu2, itemUtils: iu2 } }),
      isCprModuleActive: () => true,
    });
    assert.equal(bridgeClean.install(), true);
    assert.notEqual(cu2.getAllAutomations, origGetAll);
    bridgeClean.stop();
    assert.equal(cu2.getAllAutomations, origGetAll);
    void bridge2;
  } finally {
    bridge.stop();
    clearRuntimeRecipes();
    setWorldCustomRecipes("");
  }
});

test("dual load-order integration with sibling fvtt-zh-aliases shared router keeps zero duplicates and preserves provider boundaries", {
  skip: !existsSync(SIBLING_ZH_ALIASES_MEDKIT) && "requires sibling fvtt-zh-aliases workspace checkout",
}, async () => {
  const { installLookupFallback } = await import(pathToFileURL(SIBLING_ZH_ALIASES_MEDKIT).href);
  const importer = createSpellImporter({
    snapshotClient: createRecipeFixtureSnapshotClient(),
    getSettings: () => ({
      activeSnapshotId: "snap-1",
      snapshotStorePath: "neptunium-snapshots",
      defaultNameMode: "zh",
      defaultDescriptionLanguage: "zh",
      localMechanicsReuseMode: "off",
    }),
    getPacks: () => new Map(),
  });

  const cprDocs = {
    Ceremony: { uuid: "Compendium.cpr.spells.ceremony", name: "Ceremony", toObject: () => ({ name: "Ceremony", system: {}, effects: [], flags: {} }) },
    Fireball: { uuid: "Compendium.cpr.spells.fireball", name: "Fireball", toObject: () => ({ name: "Fireball", system: {}, effects: [], flags: {} }) },
  };
  const gpsDocs = {
    Ceremony: { uuid: "Compendium.gps.spells.ceremony", name: "Ceremony", toObject: () => ({ name: "Ceremony", system: {}, effects: [], flags: {} }) },
  };

  for (const order of ["aliases-first", "neptunium-first"]) {
    const nativeGetAll = async item => {
      const out = [];
      if (cprDocs[item.name]) out.push({ document: cprDocs[item.name], priority: 0, source: "chris-premades", version: "1.5.49" });
      if (gpsDocs[item.name]) out.push({ document: gpsDocs[item.name], priority: 10, source: "gambits-premades", version: "2.1.44" });
      return out;
    };
    const nativePreferred = async (item, opts) => (await nativeGetAll(item, opts))[0]?.document;
    const nativeApplied = async (item, opts) => {
      const src = item?.flags?.["chris-premades"]?.info?.source;
      if (src) return (await nativeGetAll(item, opts)).find(e => e.source === src)?.document;
      return nativePreferred(item, opts);
    };
    const compendiumUtils = {
      getAllAutomations: nativeGetAll,
      getPreferredAutomation: nativePreferred,
      getAppliedOrPreferredAutomation: nativeApplied,
    };
    const itemUtils = {
      getSource: item => item?.flags?.["chris-premades"]?.info?.source,
      getVersion: item => item?.flags?.["chris-premades"]?.info?.version,
      async isUpToDate() { return -1; },
    };

    const installAliases = () => {
      const stopCpr = installLookupFallback({
        compendiumUtils,
        source: "chris-premades",
        resolve: item => item?.flags?.neptunium?.englishName ?? null,
        getSourceOrder: () => ["chris-premades", "gambits-premades", "neptunium"],
        getAppliedSource: itemUtils.getSource,
      });
      const stopGps = installLookupFallback({
        compendiumUtils,
        source: "gambits-premades",
        resolve: item => item?.flags?.neptunium?.englishName ?? null,
        getSourceOrder: () => ["chris-premades", "gambits-premades", "neptunium"],
        getAppliedSource: itemUtils.getSource,
      });
      return () => {
        stopCpr?.();
        stopGps?.();
      };
    };

    const bridge = createCprMedkitBridge({
      importer,
      getSettings: () => ({
        defaultNameMode: "zh",
        defaultDescriptionLanguage: "zh",
        medkitProviderScope: "recipes-only",
        medkitPriority: 100,
      }),
      getCprGlobal: () => ({ utils: { compendiumUtils, itemUtils } }),
      isCprModuleActive: () => true,
      isSelfModuleActive: () => true,
    });

    let stopAliases = () => {};
    if (order === "aliases-first") {
      stopAliases = installAliases();
      assert.equal(bridge.install(), true);
    } else {
      assert.equal(bridge.install(), true);
      stopAliases = installAliases();
    }

    try {
      const pureChineseCeremony = {
        name: "仪式术",
        type: "spell",
        documentName: "Item",
        system: { source: { rules: "2014", book: "XGE" } },
        flags: { neptunium: { schemaVersion: 1, key: "spell|xge|ceremony", prop: "spell", rulesEdition: "2014", englishName: "Ceremony" } },
      };

      const allCeremony = await compendiumUtils.getAllAutomations(pureChineseCeremony, { rules: "legacy" });
      assert.deepEqual(
        allCeremony.map(e => e.source),
        ["chris-premades", "gambits-premades", "neptunium"],
        `${order}: must return zero duplicate neptunium entries in exact priority order`,
      );
      assert.equal(await compendiumUtils.getPreferredAutomation(pureChineseCeremony, { rules: "legacy" }), cprDocs.Ceremony);

      // Plain Chinese spell with NO recipe returns ONLY CPR (no Neptunium noise)
      const pureChineseFireball = {
        name: "火球术",
        type: "spell",
        documentName: "Item",
        system: { source: { rules: "2014", book: "PHB" } },
        flags: { neptunium: { schemaVersion: 1, key: "spell|phb|fireball", prop: "spell", rulesEdition: "2014", englishName: "Fireball" } },
      };
      const allFb = await compendiumUtils.getAllAutomations(pureChineseFireball, { rules: "legacy" });
      assert.deepEqual(allFb.map(e => e.source), ["chris-premades"]);

      // Applied source === "neptunium" resolves cleanly without fvtt-zh-aliases switching providers
      const appliedNp = {
        ...pureChineseCeremony,
        flags: {
          ...pureChineseCeremony.flags,
          "chris-premades": { info: { source: "neptunium", version: "stub", rules: "legacy" } },
        },
      };
      const resolvedApplied = await compendiumUtils.getAppliedOrPreferredAutomation(appliedNp, { rules: "legacy" });
      assert.equal(resolvedApplied.toObject().flags.neptunium.key, "spell|xge|ceremony");
    } finally {
      bridge.stop();
      stopAliases();
    }
  }
});

test("import handover, drag-drop createItem hook, and browser preview UI toggle coordinate cleanly with Proxy suppression", async () => {
  const settings = {
    activeSnapshotId: "snap-1",
    snapshotStorePath: "neptunium-snapshots",
    defaultNameMode: "zh",
    defaultDescriptionLanguage: "zh",
    localMechanicsReuseMode: "off",
    preferExternalAutomationOnImport: "player-and-standalone",
    medkitProviderScope: "recipes-only",
    medkitPriority: 100,
  };

  /** @type {any[]} */
  const createdItems = [];
  /** @type {any[]} */
  const updatedByMedkit = [];

  const externalGpsDoc = {
    uuid: "Compendium.gps.Ceremony",
    name: "Ceremony",
    toObject: () => ({
      name: "Ceremony",
      type: "spell",
      system: { activities: { gpsAct: { _id: "gpsAct", type: "utility", name: "GPS Macro" } } },
      effects: [],
      flags: { "gambits-premades": { gpsUuid: "gps-cer-1" } },
    }),
  };

  const makeLiveItem = data => {
    const obj = structuredClone(data);
    obj.uuid = `Item.live${createdItems.length + 1}`;
    obj.id = `live${createdItems.length + 1}`;
    obj.documentName = "Item";
    obj.toObject = () => structuredClone(obj);
    obj.update = async (patch, updateOpts = {}) => {
      preserveNeptuniumFlagsOnUpdate(obj.flags?.neptunium, patch, updateOpts);
      if (patch.flags && updateOpts.recursive === false) {
        obj.flags = structuredClone(patch.flags);
      } else if (patch.flags) {
        obj.flags = { ...obj.flags, ...structuredClone(patch.flags) };
      }
      if (patch.system) obj.system = structuredClone(patch.system);
      return obj;
    };
    return obj;
  };

  const compendiumUtils = {
    async getAllAutomations(item) {
      // Simulate fvtt-zh-aliases Proxy wrapping around item
      const proxy = new Proxy(item, { get: (t, k) => Reflect.get(t, k, t) });
      const en = proxy.flags?.neptunium?.englishName;
      if (en === "Ceremony" || en === "Pseudopod" || proxy.name === "Ceremony") {
        return [{ document: externalGpsDoc, priority: 20, source: "gambits-premades", version: "2.1.44" }];
      }
      return [];
    },
    async getPreferredAutomation(item, opts) {
      return (await compendiumUtils.getAllAutomations(item, opts))[0]?.document;
    },
  };
  const itemUtils = {
    getSource: item => item?.flags?.["chris-premades"]?.info?.source,
    getVersion: item => item?.flags?.["chris-premades"]?.info?.version,
    async isUpToDate() { return -1; },
    async itemUpdate(item) {
      const all = await compendiumUtils.getAllAutomations(item, { rules: "legacy" });
      // Neptunium MUST have been suppressed across proxy retries so GPS wins!
      assert.equal(all.some(a => a.source === "neptunium"), false);
      const best = all[0];
      if (!best) return null;
      updatedByMedkit.push({ item, source: best.source });
      const srcData = best.document.toObject();
      srcData.flags["chris-premades"] = { info: { source: best.source, version: best.version, rules: "legacy" } };
      await item.update(srcData, { diff: false, recursive: false });
      return item;
    },
  };

  let bridge = null;
  const importer = createSpellImporter({
    snapshotClient: createRecipeFixtureSnapshotClient(),
    getSettings: () => settings,
    getCprMedkitBridge: () => bridge,
    getPacks: () => new Map([["world.my-spells", { collection: "world.my-spells", documentName: "Item", locked: false, title: "My Spells" }]]),
    getActors: () => [
      {
        id: "pc1",
        name: "Hero",
        type: "character",
        isOwner: true,
        async createEmbeddedDocuments(_name, dataList, ctx) {
          assert.equal(ctx.neptuniumSkipExternalHandover, true);
          const item = makeLiveItem(dataList[0]);
          item.parent = { id: "pc1", type: "character", items: [] };
          createdItems.push(item);
          return [item];
        },
      },
    ],
    getUser: () => ({ id: "gm1", isGM: true }),
    canCreateWorldItem: () => true,
    canCreateWorldActor: () => true,
    createItem: async (data, ctx) => {
      assert.equal(Boolean(ctx.keepEmbeddedIds), true);
      const item = makeLiveItem(data);
      createdItems.push(item);
      if (ctx.pack) item.pack = ctx.pack;
      return item;
    },
    createActor: async data => {
      const npc = { id: "npc1", type: "npc", flags: structuredClone(data.flags ?? {}), items: [] };
      npc.items = data.items.map(emb => {
        const live = makeLiveItem(emb);
        live.actor = npc;
        live.parent = npc;
        return live;
      });
      return npc;
    },
  });

  bridge = createCprMedkitBridge({
    importer,
    getSettings: () => settings,
    getCprGlobal: () => ({ utils: { compendiumUtils, itemUtils } }),
    isCprModuleActive: () => true,
    isSelfModuleActive: () => true,
    getCurrentUserId: () => "gm1",
  });
  bridge.install();

  try {
    const rec = await importer.loadRecordForKey("spell|xge|ceremony");
    const prepared = await importer.prepareSpellDocument(rec.record);

    // Probe external automation shows GPS without leaking "neptunium"
    const probe = await bridge.probeExternalAutomations(prepared.document);
    assert.deepEqual(probe, {
      available: true,
      preferredSource: "gambits-premades",
      sources: ["gambits-premades"],
    });

    // 1. Direct world import hands over to GPS and preserves flags.neptunium + Chinese name
    const { externalHandover } = prepared.provenance;
    assert.equal(externalHandover.status, "pending");
    assert.equal(externalHandover.probe.rulesEdition, "2014");
    const worldImported = await importer.importSpellData(prepared.document, "world", { externalHandover });
    assert.equal(getAppliedMedkitSource(worldImported), "gambits-premades");
    assert.equal(worldImported.flags.neptunium.key, "spell|xge|ceremony");
    assert.equal(worldImported.name, "仪式术");

    // 2. Single-import opt-out keeps Neptunium recipe intact
    const optOutImported = await importer.importSpellData(prepared.document, "actor:pc1", { externalHandover, preferExternalAutomation: false });
    assert.equal(getAppliedMedkitSource(optOutImported), null);
    assert.equal(optOutImported.flags.neptunium.automationSource, "recipe");

    // 3. Compendium pack target NEVER hands over even if preferExternalAutomation: true
    const packImported = await importer.importSpellData(prepared.document, "pack:world.my-spells", { externalHandover, preferExternalAutomation: true });
    assert.equal(getAppliedMedkitSource(packImported), null);

    // 4. Drag-and-drop `createItem` hook runs for creating user, ignores other users & suppressed options
    const dropped = makeLiveItem(prepared.document);
    assert.equal(await bridge.handleCreateItemHook(dropped, {}, "other-user"), null);
    assert.equal(await bridge.handleCreateItemHook(dropped, { neptuniumSkipExternalHandover: true }, "gm1"), null);
    const hookRes = await bridge.handleCreateItemHook(dropped, {}, "gm1");
    assert.equal(hookRes?.applied, true);
    assert.equal(getAppliedMedkitSource(dropped), "gambits-premades");

    // 5. Monster embedded spells and monster features are skipped in "player-and-standalone", handed over in "all"
    const monsterDoc = {
      name: "邪教狂信者",
      type: "npc",
      img: "icons/svg/mystery-man.svg",
      prototypeToken: { name: "邪教狂信者", texture: { src: "icons/svg/mystery-man.svg" } },
      system: {},
      items: [
        {
          _id: "monFeat000000001",
          name: "伪足",
          type: "weapon",
          system: {},
          flags: {
            neptunium: {
              section: "actions",
              englishName: "Pseudopod",
              chineseName: "伪足",
            },
          },
        },
      ],
      effects: [],
      flags: { neptunium: { schemaVersion: 1, key: "monster|mm|cult-fanatic", prop: "monster", source: "MM", rulesEdition: "2014", library: "official", pairingStatus: "bilingual", englishName: "Cult Fanatic", chineseName: "邪教狂信者", conversionHash: "h1", textLanguage: "zh", automationSource: "english-structured", degraded: false, degradationReasons: [] } },
    };
    const countBefore = updatedByMedkit.length;
    await importer.importMonsterData(monsterDoc, "world", [{ englishName: "Ceremony", source: "XGE", method: "spell", prepared: 1 }]);
    assert.equal(updatedByMedkit.length, countBefore, "player-and-standalone must skip bulk NPC embedded items");

    settings.preferExternalAutomationOnImport = "all";
    const npcActor = await importer.importMonsterData(monsterDoc, "world", [{ englishName: "Ceremony", source: "XGE", method: "spell", prepared: 1 }]);
    assert.equal(updatedByMedkit.length, countBefore + 2, "mode 'all' hands over both NPC embedded spells and monster features");
    assert.equal(getAppliedMedkitSource(npcActor.items.find(i => i.type === "spell")), "gambits-premades");
    assert.equal(getAppliedMedkitSource(npcActor.items.find(i => i.flags?.neptunium?.section === "actions")), "gambits-premades");

    // 6. Browser preview UI shows external pill and opt-out toggle when enabled
    class StubEl {
      constructor(tag) {
        this.tagName = tag.toUpperCase();
        this.children = [];
        this.attributes = new Map();
        this.dataset = {};
        this.className = "";
        this.type = "";
        this.value = "";
        this.checked = false;
        this.disabled = false;
        this.hidden = false;
        this._text = "";
      }
      get textContent() { return this._text || this.children.map(c => (typeof c === "string" ? c : c.textContent)).join(""); }
      set textContent(v) { this._text = v == null ? "" : String(v); this.children = []; }
      get firstElementChild() { return this.children.find(c => c instanceof StubEl) ?? null; }
      append(...nodes) { this.children.push(...nodes.filter(Boolean)); }
      replaceChildren(...nodes) { this.children = []; this._text = ""; this.append(...nodes); }
      setAttribute(k, v) { this.attributes.set(k, String(v)); if (k === "value") this.value = String(v); }
      getAttribute(k) { return this.attributes.get(k) ?? null; }
      removeAttribute(k) { this.attributes.delete(k); }
      addEventListener() {}
      querySelector() { return null; }
      querySelectorAll() { return []; }
    }
    const prevDoc = globalThis.document;
    const prevHtml = globalThis.HTMLElement;
    const prevHooks = globalThis.Hooks;
    globalThis.HTMLElement = StubEl;
    globalThis.document = { createElement: tag => new StubEl(tag) };
    globalThis.Hooks = { on() { return 1; }, off() {} };
    try {
      const BrowserCls = createNeptuniumBrowserClass({
        snapshotClient: createRecipeFixtureSnapshotClient(),
        importer,
        getSettings: () => settings,
        activateSnapshot: async () => {},
        format: (k, d = {}) => `${k}:${JSON.stringify(d)}`,
      });
      const app = new BrowserCls({ initialTab: "spells", initialKey: "spell|xge|ceremony" });
      const rootEl = await app._renderHTML();
      const walk = (n, acc = []) => {
        if (n instanceof StubEl) {
          acc.push(n);
          for (const c of n.children) walk(c, acc);
        }
        return acc;
      };
      const allNodes = walk(rootEl);
      const handoverSummary = allNodes.find(n => n.className.includes("np-delivery-external-handover"));
      assert.ok(handoverSummary, "Expected external automation handover summary in detail view");
      assert.ok(handoverSummary.textContent.includes("GPS"));

      const extToggleLabel = allNodes.find(n => n.className.includes("np-external-toggle"));
      assert.ok(extToggleLabel, "Expected external automation toggle control in detail view");
      const checkbox = extToggleLabel.children.find(c => c.tagName === "INPUT");
      checkbox.checked = true; // Opt out of external handover
      const importBtn = allNodes.find(n => n.tagName === "BUTTON" && n.className.includes("np-btn-primary") && n.textContent === "NEPTUNIUM.Actions.Import");
      await importBtn.onclick();
      const latestImported = createdItems.at(-1);
      assert.equal(getAppliedMedkitSource(latestImported), null, "Checked keep-Neptunium toggle must prevent handover");
    } finally {
      globalThis.document = prevDoc;
      globalThis.HTMLElement = prevHtml;
      globalThis.Hooks = prevHooks;
    }
  } finally {
    bridge.stop();
  }
});

test("installed CPR source replay executes ItemMedkit switching (CPR <-> Neptunium), version badge refresh, and flag protection", {
  skip: !CPR_MODULES_DIR && "set CPR_MODULES_DIR to a trusted Foundry Data/modules directory",
}, async () => {
  const cprDir = join(CPR_MODULES_DIR, "chris-premades/dist/main.js.map");
  if (!existsSync(cprDir)) {
    throw new Error(`CPR source map not found at ${cprDir}`);
  }
  const map = JSON.parse(await readFile(cprDir, "utf8"));
  const getSource = suffix => {
    const idx = map.sources.findIndex(s => s.endsWith(suffix));
    assert.ok(idx >= 0, `Missing CPR source ${suffix}`);
    return map.sourcesContent[idx];
  };
  const extractClassOrFn = (code, regex) => {
    const match = code.match(regex);
    assert.ok(match, `Missing expected CPR pattern: ${regex}`);
    return match[0];
  };

  const cuSrc = getSource("/compendiumUtils.js");
  const iuSrc = getSource("/itemUtils.js");
  const miSrc = getSource("/medkit-item.js");

  const cprCeremonyDoc = {
    uuid: "Compendium.chris-premades.CPRSpells.Item.ceremony",
    name: "Ceremony",
    type: "spell",
    img: "icons/magic/holy/prayer.webp",
    system: {
      identifier: "ceremony",
      description: { value: "<p>English CPR</p>", chat: "" },
      source: { book: "XGE", rules: "2014" },
      level: 1,
      activities: { cprAct1: { _id: "cprAct1", type: "utility", name: "CPR Ceremony" } },
      uses: { spent: 0, max: "" },
    },
    effects: [{ _id: "cprEff1", name: "CPR Buff", changes: [], statuses: [], disabled: false, transfer: false }],
    flags: {
      "chris-premades": {
        info: { identifier: "ceremony", version: "1.5.49", rules: "legacy" },
        macros: { midi: { item: ["ceremony"] } },
      },
    },
    toObject() {
      return structuredClone({
        name: this.name,
        type: this.type,
        img: this.img,
        system: this.system,
        effects: this.effects,
        flags: this.flags,
      });
    },
  };

  const docs = new Map([[cprCeremonyDoc.uuid, cprCeremonyDoc]]);
  const settingsMap = {
    additionalCompendiums: { "chris-premades": 0 },
  };
  const custom = {
    getMacro: id => (id === "ceremony" ? { name: "Ceremony", version: "1.5.49" } : undefined),
  };
  const genericUtils = {
    getCPRSetting: key => settingsMap[key],
    getRules: item => (item?.system?.source?.rules === "2024" ? "modern" : "legacy"),
    getIdentifier: item => item?.flags?.["chris-premades"]?.info?.identifier ?? item?.system?.identifier,
    duplicate: v => structuredClone(v),
    deepClone: v => structuredClone(v),
    sleep: () => Promise.resolve(),
    getProperty: (obj, path) => String(path).split(".").reduce((acc, part) => (acc && typeof acc === "object" ? acc[part] : undefined), obj),
    setProperty: (obj, path, val) => {
      const parts = String(path).split(".");
      let cur = obj;
      for (let i = 0; i < parts.length - 1; i += 1) {
        const part = parts[i];
        if (!cur[part] || typeof cur[part] !== "object") cur[part] = {};
        cur = cur[part];
      }
      cur[parts[parts.length - 1]] = val;
    },
    translate: key => key,
    isNewerVersion: (a, b) => String(a) !== String(b),
    checkMedkitPermission: () => true,
    log: () => {},
  };
  const actorUtils = {};
  const itemEvent = { executeMacroPass: () => {} };
  const items = { fixCastActivities: async () => {} };
  const gambitPremades = { gambitItems: [], gambitMonsters: [] };
  const miscPremades = { miscItems: [], miscMonsters: [] };
  const acc = { accItems: [] };
  const constants = { sources: ["chris-premades", "gambits-premades", "midi-item-showcase-community"] };

  const macros = {};
  const ctx = vm.createContext({
    CONFIG: { DND5E: { defaultArtwork: { Item: { spell: "icons/svg/book.svg" } } } },
    foundry: { utils: { mergeObject: (t, s) => Object.assign(t, s) } },
    macros,
    custom,
    genericUtils,
    actorUtils,
    itemEvent,
    items,
    gambitPremades,
    miscPremades,
    acc,
    constants,
    game: {
      packs: { get: () => undefined },
      settings: { get: () => false },
      modules: { get: () => ({ active: false }) },
      userId: "gm1",
    },
    getCPRAutomation: async item => (item.name === "Ceremony" ? cprCeremonyDoc : undefined),
    getGPSAutomation: async () => undefined,
    getMISCAutomation: async () => undefined,
    getACCAutomation: async () => undefined,
    getItemFromCompendium: async () => undefined,
    fromUuid: async uuid => docs.get(uuid),
    HandlebarsApplicationMixin: Base => Base,
    canvas: { screenDimensions: [1920, 1080] },
    ApplicationV2: class {
      constructor(opts) {
        this.opts = opts;
        this.position = {};
      }
      setPosition(pos) { Object.assign(this.position, pos); }
      async render() {}
    },
  });

  const allFn = extractClassOrFn(cuSrc, /^async function getAllAutomations[\s\S]*?^\}/m);
  const prefFn = extractClassOrFn(cuSrc, /^async function getPreferredAutomation[\s\S]*?^\}/m);
  const appPrefFn = extractClassOrFn(cuSrc, /^async function getAppliedOrPreferredAutomation[\s\S]*?^\}/m);
  const getSrcFn = extractClassOrFn(iuSrc, /^function getSource\b[\s\S]*?^\}/m);
  const getVerFn = extractClassOrFn(iuSrc, /^function getVersion\b[\s\S]*?^\}/m);
  const upToDateFn = extractClassOrFn(iuSrc, /^async function isUpToDate[\s\S]*?^\}/m);
  const itemUpdateFn = extractClassOrFn(iuSrc, /^async function itemUpdate[\s\S]*?^\}/m);
  const medkitCls = extractClassOrFn(miSrc, /^export class ItemMedkit[\s\S]*$/m).replace(/^export /, "");

  vm.runInContext(
    [
      allFn,
      prefFn,
      appPrefFn,
      "const compendiumUtils = { getAllAutomations, getPreferredAutomation, getAppliedOrPreferredAutomation };",
      getSrcFn,
      getVerFn,
      upToDateFn,
      itemUpdateFn,
      "const itemUtils = { getSource, getVersion, isUpToDate, itemUpdate };",
      medkitCls,
      "this.ItemMedkit = ItemMedkit; this.compendiumUtils = compendiumUtils; this.itemUtils = itemUtils;",
    ].join("\n"),
    ctx,
  );

  // Wire sibling fvtt-zh-aliases router if present so Chinese "仪式术" resolves to CPR "Ceremony"
  let stopAlias = () => {};
  if (existsSync(SIBLING_ZH_ALIASES_MEDKIT)) {
    const { installLookupFallback } = await import(pathToFileURL(SIBLING_ZH_ALIASES_MEDKIT).href);
    stopAlias = installLookupFallback({
      compendiumUtils: ctx.compendiumUtils,
      source: "chris-premades",
      resolve: item => item?.flags?.neptunium?.englishName ?? null,
      getSourceOrder: () => ["chris-premades", "neptunium"],
      getAppliedSource: ctx.itemUtils.getSource,
    }) ?? (() => {});
  }

  const settings = {
    activeSnapshotId: "snap-1",
    snapshotStorePath: "neptunium-snapshots",
    defaultNameMode: "zh",
    defaultDescriptionLanguage: "zh",
    localMechanicsReuseMode: "off",
    preferExternalAutomationOnImport: "player-and-standalone",
    medkitProviderScope: "recipes-only",
    medkitPriority: 100,
  };

  /** @param {any} data */
  function makeLiveFoundryItem(data) {
    const state = structuredClone(data);
    const live = {
      id: "liveCer01",
      uuid: "Actor.pc1.Item.liveCer01",
      documentName: "Item",
      parent: { type: "character", items: [{ type: "class" }] },
      actor: { type: "character", flags: {}, items: { find: fn => [{ type: "class" }].find(fn) } },
      get name() { return state.name; },
      get type() { return state.type; },
      get img() { return state.img; },
      get system() { return state.system; },
      get effects() {
        return {
          size: (state.effects ?? []).length,
          map: fn => (state.effects ?? []).map(e => fn({ ...e, id: e.id ?? e._id })),
        };
      },
      get flags() { return state.flags; },
      getFlag: (ns, key) => genericUtils.getProperty(state.flags?.[ns], key),
      toObject: () => structuredClone({
        _id: live.id,
        name: state.name,
        type: state.type,
        img: state.img,
        system: state.system,
        effects: state.effects,
        flags: state.flags,
      }),
      deleteEmbeddedDocuments: async (_emb, ids) => {
        const del = new Set(ids);
        state.effects = (state.effects ?? []).filter(e => !del.has(e._id));
      },
      update: async (patch = {}, opts = {}) => {
        if (patch && typeof patch === "object") {
          const clonedPatch = structuredClone(patch);
          preserveNeptuniumFlagsOnUpdate(state.flags?.neptunium, clonedPatch, opts);
          if (Object.hasOwn(clonedPatch, "flags.==chris-premades")) {
            state.flags["chris-premades"] = clonedPatch["flags.==chris-premades"];
          } else if (opts.recursive === false && clonedPatch.flags) {
            state.name = clonedPatch.name ?? state.name;
            state.img = clonedPatch.img ?? state.img;
            if (clonedPatch.system) state.system = clonedPatch.system;
            if (Array.isArray(clonedPatch.effects)) state.effects = clonedPatch.effects;
            state.flags = clonedPatch.flags;
          }
          if (clonedPatch.flags?.["chris-premades"]?.["-=macros"] === null && state.flags["chris-premades"]) {
            delete state.flags["chris-premades"].macros;
          }
        }
        return live;
      },
    };
    return live;
  }

  let liveItem = null;
  let bridge = null;
  const importer = createSpellImporter({
    snapshotClient: createRecipeFixtureSnapshotClient(),
    getSettings: () => settings,
    getCprMedkitBridge: () => bridge,
    getPacks: () => new Map(),
    getUser: () => ({ id: "gm1", isGM: true }),
    canCreateWorldItem: () => true,
    createItem: async data => {
      liveItem = makeLiveFoundryItem(data);
      return liveItem;
    },
  });

  bridge = createCprMedkitBridge({
    importer,
    getSettings: () => settings,
    getCprGlobal: () => ({ utils: { compendiumUtils: ctx.compendiumUtils, itemUtils: ctx.itemUtils } }),
    isCprModuleActive: () => true,
    isSelfModuleActive: () => true,
  });
  bridge.install();

  try {
    // Step 1: Import Ceremony -> auto hands over to CPR while keeping Chinese name, description & flags.neptunium!
    const { record } = await importer.loadRecordForKey("spell|xge|ceremony");
    const prepared = await importer.prepareSpellDocument(record);
    assert.equal(prepared.provenance.externalHandover.status, "pending");
    liveItem = await importer.importSpellData(prepared.document, "world", {
      externalHandover: prepared.provenance.externalHandover,
    });

    assert.equal(ctx.itemUtils.getSource(liveItem), "chris-premades");
    assert.equal(liveItem.name, "仪式术", "Chinese display name must survive CPR handover");
    assert.ok(liveItem.system.description.value.includes("法术中文说明"));
    assert.equal(liveItem.flags.neptunium.key, "spell|xge|ceremony");

    // Step 2: Open real CPR ItemMedkit -> switch to Neptunium via real ItemMedkit._apply!
    const medkit1 = new ctx.ItemMedkit(liveItem);
    await medkit1.readyData();
    assert.deepEqual(medkit1.availableAutomations.map(a => a.source), ["chris-premades", "neptunium"]);
    assert.equal(medkit1.automationOptions[0].options.some(o => o.id === "neptunium"), true);

    medkit1.selectedSource = "neptunium";
    medkit1.element = { scrollHeight: 400, querySelector: () => ({ getAttribute: () => "info" }) };
    await ctx.ItemMedkit._apply.call(medkit1);

    assert.equal(ctx.itemUtils.getSource(liveItem), "neptunium");
    assert.equal(liveItem.name, "仪式术");
    assert.ok(liveItem.system.description.value.includes("法术中文说明"));
    assert.equal(liveItem.flags.neptunium.key, "spell|xge|ceremony");
    assert.equal(liveItem.flags["chris-premades"]?.macros, undefined, "CPR macros wiped when switching to Neptunium");
    assert.equal(Object.keys(liveItem.system.activities).length, 6, "Neptunium 6-mode Ceremony restored cleanly");

    const medkitAfterSwitch = new ctx.ItemMedkit(liveItem);
    await medkitAfterSwitch.readyData();
    assert.equal(medkitAfterSwitch.isUpToDate, 1);
    assert.equal(medkitAfterSwitch.medkitColor, "orchid");

    // Step 3: Update recipe -> Medkit detects Out of Date (orange) -> itemUpdate upgrades cleanly back to 1
    registerRuntimeRecipes([
      {
        id: "api.xge.ceremony.errata",
        match: { prop: "spell", source: "XGE", englishName: "Ceremony" },
        priority: "errata",
        template: "smite",
        params: { label: { en: "Updated Smite Rite", zh: "升级版斩击" }, damage: [{ formula: "1d8", type: "radiant" }] },
      },
    ]);
    bridge.invalidateCache();

    const medkitOutdated = new ctx.ItemMedkit(liveItem);
    await medkitOutdated.readyData();
    assert.equal(medkitOutdated.isUpToDate, 0);
    assert.equal(medkitOutdated.medkitColor, "orange");

    await ctx.itemUtils.itemUpdate(liveItem);
    const medkitUpgraded = new ctx.ItemMedkit(liveItem);
    await medkitUpgraded.readyData();
    assert.equal(medkitUpgraded.isUpToDate, 1);
    assert.equal(ctx.itemUtils.getSource(liveItem), "neptunium");
    assert.equal(liveItem.flags.neptunium.recipeId, "api.xge.ceremony.errata");
  } finally {
    clearRuntimeRecipes();
    setWorldCustomRecipes("");
    bridge.stop();
    stopAlias();
  }
});

test("runtime cpr-medkit-bridge short-circuits non-recipe items before shard/conversion, isolates negative cache from LRU, and scopes suppression by key", async () => {
  clearRuntimeRecipes();
  setWorldCustomRecipes("");
  const settings = {
    activeSnapshotId: "snap-sc",
    snapshotStorePath: "neptunium-snapshots",
    defaultNameMode: "zh",
    defaultDescriptionLanguage: "zh",
    localMechanicsReuseMode: "off",
    preferExternalAutomationOnImport: "off",
    medkitProviderScope: "recipes-only",
    medkitPriority: 100,
  };

  let recipeIndexCount = 0;
  let spellShardFetchCount = 0;
  let entityIndexFetchCount = 0;
  let entityShardFetchCount = 0;
  let prepareSpellCalls = 0;
  let prepareEntityCalls = 0;
  let identifyCalls = 0;

  const extraNonRecipeSpells = Array.from({ length: 270 }, (_, idx) => makeSpellRecord({
    source: "PHB",
    rulesEdition: "2014",
    englishName: `Mundane Spell ${idx}`,
    chineseName: `普通法术 ${idx}`,
    level: 1,
    school: "V",
    damageFormula: "1d4",
  }));
  const inlineRecipeSpell = makeSpellRecord({
    source: "OursTest",
    rulesEdition: "2024",
    englishName: "Inline Smite",
    chineseName: "内联斩击",
    level: 1,
    school: "V",
  });
  inlineRecipeSpell.identity.library = "ours";
  inlineRecipeSpell.recipe = {
    match: { prop: "spell", source: "OursTest", englishName: "Inline Smite" },
    template: "smite",
    params: { label: { en: "Inline", zh: "内联" }, damage: [{ formula: "1d6", type: "radiant" }] },
  };
  const ceremony = makeSpellRecord({
    source: "XGE",
    rulesEdition: "2014",
    englishName: "Ceremony",
    chineseName: "仪式术",
    level: 1,
    school: "A",
  });
  const poisonSpray = makeSpellRecord({
    source: "PHB",
    rulesEdition: "2014",
    englishName: "Poison Spray",
    chineseName: "毒气喷吐",
    level: 0,
    school: "C",
    damageFormula: "1d12",
  });

  const allRecords = [ceremony, poisonSpray, inlineRecipeSpell, ...extraNonRecipeSpells];
  const spellIndex = allRecords.map(r => ({
    key: r.identity.key,
    bucket: "0",
    prop: "spell",
    source: r.identity.source,
    rulesEdition: r.identity.rulesEdition,
    library: r.identity.library,
    pairingStatus: r.pairingStatus,
    englishName: r.identity.englishName,
    chineseName: r.identity.chineseName,
    level: r.english.level,
    school: r.english.school,
    ...(r === inlineRecipeSpell ? { hasRecipe: true } : {}),
  }));

  const snapshotClient = {
    clearCache() {},
    async fetchRegistry() {
      return { ok: true, storePath: "neptunium-snapshots", registry: { activeSnapshotId: "snap-sc", snapshots: [] } };
    },
    async fetchManifest() {
      return {
        schemaVersion: 1,
        id: "snap-sc",
        createdAt: "2026-12-03T00:00:00.000Z",
        entityTypes: ["spell", "item", "race"],
        contentHash: "a".repeat(64),
        sources: { english: { kind: "none" }, chinese: { kind: "local" } },
        counts: { total: spellIndex.length, bilingual: spellIndex.length, enOnly: 0, zhOnly: 0, conflicts: 0, withSideData: 0 },
        ...(recipeIndexCount !== null ? { recipeIndexCount } : {}),
      };
    },
    async fetchSourceCatalog() {
      return [];
    },
    async fetchSpellIndex() {
      return spellIndex;
    },
    async fetchSpellRecord(_storePath, _snapId, key) {
      spellShardFetchCount += 1;
      return allRecords.find(r => r.identity.key === key) ?? null;
    },
    async fetchMonsterIndex() {
      return [];
    },
    async fetchMonsterRecord() {
      return null;
    },
    async fetchEntityIndex(_storePath, _snapId, prop) {
      entityIndexFetchCount += 1;
      if (prop === "item") {
        return [{ key: "item|phb|longsword", prop: "item", bucket: "00", source: "PHB", rulesEdition: "2014", library: "official", pairingStatus: "bilingual", englishName: "Longsword", chineseName: "长剑" }];
      }
      return [];
    },
    async fetchEntityRecord() {
      entityShardFetchCount += 1;
      return null;
    },
  };

  const gearKey = "item|phb|longsword";
  const baseImporter = createSpellImporter({
    getTruesightCatalog: () => catalogFixture([[gearKey, "2014", "Item.gear"]]),
    lookupVirtualEntry: uuid => uuid === buildVirtualCompendiumUuid("item", gearKey) ? { prop: "item", key: gearKey } : null,
    snapshotClient,
    getSettings: () => settings,
    getPacks: () => new Map(),
  });
  const spyImporter = {
    ...baseImporter,
    async prepareSpellDocument(record, overrides) {
      prepareSpellCalls += 1;
      return baseImporter.prepareSpellDocument(record, overrides);
    },
    async prepareEntityDocument(prop, record, overrides) {
      prepareEntityCalls += 1;
      return baseImporter.prepareEntityDocument(prop, record, overrides);
    },
    async resolveSnapshotEntryForDocument(worldDoc, options) {
      identifyCalls += 1;
      return baseImporter.resolveSnapshotEntryForDocument(worldDoc, options);
    },
  };

  const handoverCalledFor = [];
  const compendiumUtils = {
    async getAllAutomations(item) {
      if (item?.name === "Concurrent Item B") {
        return [{ document: { toObject: () => ({ name: "Concurrent Item B", system: {}, effects: [], flags: {} }) }, priority: 10, source: "chris-premades", version: "1.5.49" }];
      }
      return [];
    },
  };
  const itemUtils = {
    getSource: item => item?.flags?.["chris-premades"]?.info?.source,
    async isUpToDate() { return -1; },
    async itemUpdate(item) {
      handoverCalledFor.push(item.flags?.neptunium?.key ?? item.name);
      item.flags["chris-premades"] = { info: { source: "chris-premades", version: "1.5.49" } };
    },
  };

  const bridge = createCprMedkitBridge({
    importer: spyImporter,
    getSettings: () => settings,
    getCprGlobal: () => ({ utils: { compendiumUtils, itemUtils } }),
    isCprModuleActive: () => true,
    isSelfModuleActive: () => true,
    getCurrentUserId: () => "gm1",
  });
  bridge.install();

  try {
    // 1. Snapshot with recipeIndexCount: 0 -> Tier 0 skips resolveSnapshotEntryForDocument for zero-recipe prop (race),
    //    while item keeps conservative Tier 0 (due to builtin Torch) and short-circuits at Tier 1 with 0 shard/convert calls.
    const plainRace = { name: "精灵", type: "race", documentName: "Item", system: { source: { rules: "2014", book: "PHB" } } };
    assert.deepEqual(await compendiumUtils.getAllAutomations(plainRace, { rules: "legacy" }), []);
    assert.equal(identifyCalls, 0);
    assert.equal(entityIndexFetchCount, 0);

    const plainGear = { uuid: "Item.gear", name: "长剑", type: "weapon", documentName: "Item", system: { source: { rules: "2014", book: "PHB" } } };
    assert.deepEqual(await compendiumUtils.getAllAutomations(plainGear, { rules: "legacy" }), []);
    assert.equal(identifyCalls, 1);
    assert.equal(entityIndexFetchCount, 1);
    assert.deepEqual(bridge.getStatus().identificationIssues, []);
    assert.equal(entityShardFetchCount, 0);
    assert.equal(prepareEntityCalls, 0);

    // 2. Claimed mundane spell with recipeIndexCount: 0 -> Tier 1 short-circuits with 0 shard fetches & 0 conversions
    const plainPoison = {
      name: "毒气喷吐",
      type: "spell",
      documentName: "Item",
      system: { source: { rules: "2014", book: "PHB" } },
      flags: { neptunium: { schemaVersion: 1, key: "spell|phb|poison spray", prop: "spell", source: "PHB", rulesEdition: "2014", englishName: "Poison Spray" } },
    };
    assert.deepEqual(await compendiumUtils.getAllAutomations(plainPoison, { rules: "legacy" }), []);
    assert.equal(spellShardFetchCount, 0);
    assert.equal(prepareSpellCalls, 0);

    // 3. Inline/ours recipe flagged in index (recipeIndexCount: 1, hasRecipe: true) MUST NOT short-circuit
    recipeIndexCount = 1;
    const inlineItem = {
      name: "内联斩击",
      type: "spell",
      documentName: "Item",
      system: { source: { rules: "2024", book: "OursTest" } },
      flags: { neptunium: { schemaVersion: 1, key: inlineRecipeSpell.identity.key, prop: "spell", source: "OursTest", rulesEdition: "2024", englishName: "Inline Smite" } },
    };
    const inlineAutos = await compendiumUtils.getAllAutomations(inlineItem, { rules: "modern" });
    assert.equal(inlineAutos.length, 1);
    assert.equal(inlineAutos[0].source, "neptunium");
    assert.equal(prepareSpellCalls, 1);

    // 4. Legacy snapshot (no recipeIndexCount): Tier 2 loads record once, detects no recipe, and caches negative short-circuit
    recipeIndexCount = null;
    bridge.invalidateCache();
    spellShardFetchCount = 0;
    prepareSpellCalls = 0;
    const legacyPoison = {
      ...plainPoison,
      flags: { neptunium: { schemaVersion: 1, key: "spell|phb|poison spray", prop: "spell", source: "PHB", rulesEdition: "2014", englishName: "Poison Spray" } },
    };
    assert.deepEqual(await compendiumUtils.getAllAutomations(legacyPoison, { rules: "legacy" }), []);
    assert.equal(spellShardFetchCount, 1);
    assert.equal(prepareSpellCalls, 0, "Tier 2 must abort before prepareSpellDocument on non-recipe record");
    // Second call hits negative short-circuit cache -> 0 additional shard fetches
    assert.deepEqual(await compendiumUtils.getAllAutomations(legacyPoison, { rules: "legacy" }), []);
    assert.equal(spellShardFetchCount, 1);

    // 5. LRU + isolated negative cache: querying 270 non-recipe spells does NOT evict Ceremony's compiled candidate
    recipeIndexCount = 1;
    bridge.invalidateCache();
    prepareSpellCalls = 0;
    const ceremonyItem = {
      name: "仪式术",
      type: "spell",
      documentName: "Item",
      system: { source: { rules: "2014", book: "XGE" } },
      flags: { neptunium: { schemaVersion: 1, key: "spell|xge|ceremony", prop: "spell", source: "XGE", rulesEdition: "2014", englishName: "Ceremony" } },
    };
    const cer1 = await compendiumUtils.getAllAutomations(ceremonyItem, { rules: "legacy" });
    assert.equal(cer1.length, 1);
    assert.equal(prepareSpellCalls, 1);

    for (const sp of extraNonRecipeSpells) {
      await compendiumUtils.getAllAutomations({
        name: sp.identity.chineseName,
        type: "spell",
        documentName: "Item",
        system: { source: { rules: "2014", book: "PHB" } },
        flags: { neptunium: { schemaVersion: 1, key: sp.identity.key, prop: "spell", source: "PHB", rulesEdition: "2014", englishName: sp.identity.englishName } },
      }, { rules: "legacy" });
    }
    assert.equal(prepareSpellCalls, 1, "270 non-recipe spells must never trigger conversion");
    const cer2 = await compendiumUtils.getAllAutomations(ceremonyItem, { rules: "legacy" });
    assert.equal(cer2.length, 1);
    assert.equal(prepareSpellCalls, 1, "Ceremony must stay warm in LRU cache despite >256 non-recipe queries");

    // 6. Registering runtime recipe + invalidateCache clears negative short-circuit cache cleanly
    registerRuntimeRecipes([
      {
        id: "api.phb.poison_spray.errata",
        match: { prop: "spell", source: "PHB", englishName: "Poison Spray" },
        template: "smite",
        params: { label: { en: "Boost", zh: "强化" }, damage: [{ formula: "1d4", type: "poison" }] },
      },
    ]);
    bridge.invalidateCache();
    const poisonWithApi = await compendiumUtils.getAllAutomations(plainPoison, { rules: "legacy" });
    assert.equal(poisonWithApi.length, 1);
    assert.equal(poisonWithApi[0].source, "neptunium");

    // 7. Per-key suppression blocks only keyA while allowing concurrent createItem hook for keyB
    settings.preferExternalAutomationOnImport = "player-and-standalone";
    const itemA = {
      name: "Concurrent Item A",
      type: "spell",
      flags: { neptunium: { schemaVersion: 1, key: "spell|phb|item-a", prop: "spell", rulesEdition: "2014" } },
    };
    const itemB = {
      name: "Concurrent Item B",
      type: "spell",
      flags: { neptunium: { schemaVersion: 1, key: "spell|phb|item-b", prop: "spell", rulesEdition: "2014" } },
    };
    await bridge.withSuppressedCreateHook(async () => {
      assert.equal(await bridge.handleCreateItemHook(itemA, {}, "gm1"), null);
      const resB = await bridge.handleCreateItemHook(itemB, {}, "gm1");
      assert.equal(resB?.applied, true);
    }, "spell|phb|item-a");
    assert.deepEqual(handoverCalledFor, ["spell|phb|item-b"]);
  } finally {
    clearRuntimeRecipes();
    setWorldCustomRecipes("");
    bridge.stop();
  }
});

test("managed dependency Items exclude external automation; a background candidate reuses the real grant without writing", async () => {
  const settings = {
    activeSnapshotId: "snap-deps",
    snapshotStorePath: "neptunium-snapshots",
    defaultNameMode: "zh",
    defaultDescriptionLanguage: "zh",
    localMechanicsReuseMode: "off",
    preferExternalAutomationOnImport: "player-and-standalone",
    medkitProviderScope: "recipes-only",
    medkitPriority: 100,
  };

  const bgRecord = {
    identity: {
      key: "background|phb|acolyte",
      prop: "background",
      source: "PHB",
      rulesEdition: "2014",
      englishName: "Acolyte",
      chineseName: "侍僧",
      library: "official",
    },
    pairingStatus: "bilingual",
    english: { name: "Acolyte", source: "PHB", feats: [{ "shelter of the faithful|phb": true }], entries: ["Temple servant."] },
    chinese: { name: "侍僧", source: "PHB", entries: ["神殿侍从。"] },
  };
  const featRecord = {
    identity: {
      key: "feat|phb|shelter of the faithful",
      prop: "feat",
      source: "PHB",
      rulesEdition: "2014",
      englishName: "Shelter of the Faithful",
      chineseName: "信徒庇护所",
      library: "official",
    },
    pairingStatus: "bilingual",
    english: { name: "Shelter of the Faithful", source: "PHB", entries: ["Free healing."] },
    chinese: { name: "信徒庇护所", source: "PHB", entries: ["免费治疗。"] },
  };

  /** @type {Array<{ name: string, ctx: Record<string, unknown> }>} */
  const createdCalls = [];
  const worldItems = [];
  const probedProps = [];
  let handoverCalls = 0;

  const importer = createSpellImporter({
    snapshotClient: {
      clearCache() {},
      async fetchRegistry() { return { ok: true, registry: { activeSnapshotId: "snap-deps", snapshots: [] } }; },
      async fetchManifest() {
        return {
          schemaVersion: 1,
          id: "snap-deps",
          createdAt: "2026-12-03T00:00:00.000Z",
          entityTypes: ["background", "feat"],
          contentHash: "b".repeat(64),
          sources: { english: { kind: "none" }, chinese: { kind: "local" } },
          counts: { total: 2, bilingual: 2, enOnly: 0, zhOnly: 0, conflicts: 0, withSideData: 0 },
          recipeIndexCount: 0,
        };
      },
      async fetchSourceCatalog() { return []; },
      async fetchSpellIndex() { return []; },
      async fetchMonsterIndex() { return []; },
      async fetchEntityIndex(_s, _id, prop) {
        if (prop === "background") return [{ ...bgRecord.identity, bucket: "00" }];
        if (prop === "feat") {
          return [{
            key: featRecord.identity.key,
            prop: "feat",
            bucket: "00",
            source: "PHB",
            rulesEdition: "2014",
            library: "official",
            pairingStatus: "bilingual",
            englishName: "Shelter of the Faithful",
            chineseName: "信徒庇护所",
          }];
        }
        return [];
      },
      async fetchEntityRecord(_s, _id, prop, key) {
        if (prop === "background" && key === bgRecord.identity.key) return bgRecord;
        if (prop === "feat" && key === featRecord.identity.key) return featRecord;
        return null;
      },
    },
    getSettings: () => settings,
    getCprMedkitBridge: () => ({
      async withSuppressedCreateHook(fn) { return fn(); },
      async probeExternalAutomations(doc) {
        probedProps.push(doc.flags.neptunium.prop);
        return { available: true, preferredSource: "chris-premades", sources: ["chris-premades"] };
      },
      async applyPreferredExternalAutomation() { handoverCalls += 1; return { applied: false }; },
    }),
    getPacks: () => new Map(),
    getItems: () => worldItems,
    getFolders: () => [],
    getUser: () => ({ id: "gm1", isGM: true }),
    canCreateWorldItem: () => true,
    createFolder: async () => ({ id: "fldDep0000000001" }),
    createItem: async (data, ctx = {}) => {
      createdCalls.push({ name: data.name, ctx });
      const doc = {
        id: `itm${createdCalls.length}000000000001`,
        uuid: `Item.itm${createdCalls.length}000000000001`,
        ...data,
      };
      worldItems.push(doc);
      return doc;
    },
  });

  const imported = await importer.importEntityByKey("background", bgRecord.identity.key, "world");

  const depCall = createdCalls.find(c => c.name === "信徒庇护所");
  const mainCall = createdCalls.find(c => c.name === "侍僧");
  assert.ok(depCall, "Managed dependency feat must be materialized");
  assert.ok(mainCall, "Main background item must be imported");
  assert.equal(depCall.ctx.neptuniumSkipExternalHandover, true);
  assert.equal(mainCall.ctx.neptuniumSkipExternalHandover, true);
  assert.equal(handoverCalls, 1, "Only top-level background invokes explicit handover, not managed dependencies");
  const provider = createCprMedkitBridge({ importer, getSettings: () => ({ ...settings, medkitProviderScope: "all" }) });
  const candidate = await provider.resolveNeptuniumCandidate(imported);
  assert.ok(JSON.stringify(imported.system.advancement).includes(worldItems[0].uuid), "actual dependency UUID is bound");
  const payload = candidate.document.toObject();
  assert.equal(payload.name, imported.name);
  assert.deepEqual(payload.system, imported.system);
  assert.equal(payload.img, imported.img);
  assert.equal(candidate.version, computeNeptuniumMedkitVersion(imported));
  assert.equal(worldItems.length, 2, "enumeration never materializes");
  assert.deepEqual(probedProps, ["background"], "neither the dependency nor the candidate probes a provider");
});

test("resolveNeptuniumCandidate attaches ActorMedkit pack/info metadata, falls back to parent actor edition on handover, and excludes NPC monster features", async t => {
  // Like V13 Document#_configure: pack is fixed by context, not by document data.
  class ItemWithImmutablePack {
    constructor(data, { pack = null } = {}) {
      this.flags = structuredClone(data.flags);
      Object.defineProperty(this, "pack", { value: pack });
    }
  }
  const prevConfig = Object.getOwnPropertyDescriptor(globalThis, "CONFIG");
  Object.defineProperty(globalThis, "CONFIG", { configurable: true, value: { Item: { documentClass: ItemWithImmutablePack } } });
  t.after(() => { if (prevConfig) Object.defineProperty(globalThis, "CONFIG", prevConfig); else delete globalThis.CONFIG; });
  clearRuntimeRecipes();
  setWorldCustomRecipes("");
  registerRuntimeRecipes("test.synthetic.ceremony", [{
    id: "test.ceremony.synthetic",
    match: { prop: "spell", source: "XGE", englishName: "Ceremony" },
    template: "save-damage",
    params: { ability: "con", damage: [{ formula: "1d8", type: "radiant" }] },
  }]);

  const settings = {
    activeSnapshotId: "snap-synth",
    snapshotStorePath: "neptunium-snapshots",
    defaultNameMode: "zh",
    defaultDescriptionLanguage: "zh",
    localMechanicsReuseMode: "off",
    preferExternalAutomationOnImport: "all",
    medkitProviderScope: "all",
    medkitPriority: 100,
  };

  /** @type {Array<{ name: string, rules: unknown }>} */
  const seenAutomationQueries = [];
  const fakeCpr = {
    utils: {
      compendiumUtils: {
        getAllAutomations: async (item, opts = {}) => {
          seenAutomationQueries.push({ name: item?.name, rules: opts?.rules });
          return item?.flags?.neptunium?.section === "actions"
            ? [{ source: "chris-premades", priority: 0, document: { uuid: "Compendium.cpr.mimic.pseudopod" } }]
            : [];
        },
        getPreferredAutomation: async () => undefined,
        getAppliedOrPreferredAutomation: async () => undefined,
      },
      itemUtils: {
        isUpToDate: async () => -1,
        itemUpdate: async () => {},
      },
    },
  };

  const importer = createSpellImporter({
    snapshotClient: createRecipeFixtureSnapshotClient(),
    getSettings: () => settings,
  });
  const bridge = createCprMedkitBridge({
    importer,
    getSettings: () => settings,
    getCprGlobal: () => fakeCpr,
    isCprModuleActive: () => true,
    isSelfModuleActive: () => true,
  });
  bridge.install();

  try {
    const pcActor = { type: "character", items: [{ type: "class" }] };
    const npcActor = {
      type: "npc",
      prototypeToken: { name: "拟身怪" },
      flags: { neptunium: { schemaVersion: 1, prop: "monster", rulesEdition: "2024", englishName: "Mimic" } },
      items: [],
    };
    const ceremonyRec = (await importer.loadRecordForKey("spell|xge|ceremony")).record;
    const prepared = await importer.prepareSpellDocument(ceremonyRec);
    const verExpected = computeNeptuniumMedkitVersion(prepared.document);

    // 1. PC spell / NPC spell resolves candidate carrying pack="neptunium" and flags.chris-premades.info
    const pcSpell = { ...structuredClone(prepared.document), actor: pcActor, parent: pcActor };
    const npcSpell = { ...structuredClone(prepared.document), actor: npcActor, parent: npcActor };
    for (const targetSpell of [pcSpell, npcSpell]) {
      const cand = await bridge.resolveNeptuniumCandidate(targetSpell, { rules: "legacy" });
      assert.ok(cand, "Spell candidate must resolve");
      assert.equal(cand.version, verExpected);
      assert.ok(cand.document instanceof ItemWithImmutablePack);
      assert.equal(cand.document.pack, NEPTUNIUM_MEDKIT_SOURCE);
      assert.equal(cand.document.flags?.["chris-premades"]?.info?.source, NEPTUNIUM_MEDKIT_SOURCE);
      assert.equal(cand.document.flags?.["chris-premades"]?.info?.version, verExpected);
    }

    // Standalone unapplied getAppliedOrPreferredAutomation still reaches Neptunium candidate (without fvtt-zh-aliases)
    const standaloneDoc = await fakeCpr.utils.compendiumUtils.getAppliedOrPreferredAutomation(pcSpell, { rules: "legacy" });
    assert.ok(standaloneDoc, "getAppliedOrPreferredAutomation must reach Neptunium recipe for unapplied items without aliases");
    assert.equal(standaloneDoc.pack, NEPTUNIUM_MEDKIT_SOURCE);
    assert.equal(standaloneDoc.flags?.["chris-premades"]?.info?.source, NEPTUNIUM_MEDKIT_SOURCE);

    // 2. Non-spell NPC monster feature is excluded from unforced Neptunium Medkit candidates
    const monsterWeapon = {
      id: "monWep01",
      name: "伪足",
      type: "weapon",
      documentName: "Item",
      actor: npcActor,
      parent: npcActor,
      system: {},
      flags: {
        neptunium: {
          section: "actions",
          englishName: "Pseudopod",
          chineseName: "伪足",
        },
      },
    };
    const genericNpcFeat = {
      id: "monFeat02",
      name: "仪式术",
      type: "feat",
      documentName: "Item",
      actor: npcActor,
      parent: npcActor,
      system: { source: { rules: "2024" } },
      flags: {},
    };
    assert.equal(await bridge.resolveNeptuniumCandidate(monsterWeapon, { rules: "modern" }), null);
    assert.equal(await bridge.resolveNeptuniumCandidate(genericNpcFeat, { rules: "modern" }), null);

    // 3. Handover falls back to parent actor's flags.neptunium.rulesEdition when monster feature lacks rulesEdition
    const handover = await bridge.applyPreferredExternalAutomation(monsterWeapon, {
      targetKind: "npc-embedded",
      actorType: "npc",
      hasClassItem: false,
    });
    assert.equal(seenAutomationQueries.at(-1)?.rules, "modern");
    assert.equal(handover.reason, "applied");
  } finally {
    clearRuntimeRecipes();
    setWorldCustomRecipes("");
    bridge.stop();
  }
});

test("installed CPR ActorMedkit real source replay resolves Chinese Mimic monster features via aliases alongside Neptunium Recipe spells cleanly", {
  skip: !CPR_MODULES_DIR && "CPR_MODULES_DIR not set",
}, async () => {
  const cprCtrlPath = join(root, "../fvtt-zh-aliases/modules/cpr-zh-aliases/scripts/runtime.mjs");
  const truesightApiPath = join(root, "../truesight/module/scripts/names/api.mjs");
  const truesightTranslationsPath = join(root, "../truesight/module/scripts/names/translations.mjs");
  assert.ok(existsSync(cprCtrlPath), "Expected sibling fvtt-zh-aliases cpr controller");
  assert.ok(existsSync(truesightApiPath), "Expected sibling truesight core names api");
  assert.ok(existsSync(truesightTranslationsPath), "Expected sibling truesight translations module");

  const [{ createController }, { core }, { BASE_ITEM_PACKS }] = await Promise.all([
    import(pathToFileURL(cprCtrlPath).href),
    import(pathToFileURL(truesightApiPath).href),
    import(pathToFileURL(truesightTranslationsPath).href),
  ]);

  clearRuntimeRecipes();
  setWorldCustomRecipes("");
  registerRuntimeRecipes("test.replay.actormedkit", [{
    id: "api.xge.ceremony.actormedkit",
    match: { prop: "spell", source: "XGE", englishName: "Ceremony" },
    template: "save-damage",
    params: { ability: "wis", damage: [{ formula: "2d8", type: "radiant" }] },
  }]);

  const mapRaw = await readFile(join(CPR_MODULES_DIR, "chris-premades/dist/main.js.map"), "utf8");
  const sourceMap = JSON.parse(mapRaw);
  const readCprSource = suffix => {
    const idx = sourceMap.sources.findIndex(s => String(s).endsWith(suffix));
    assert.ok(idx >= 0, `CPR source ${suffix} not found`);
    return sourceMap.sourcesContent[idx];
  };
  const cuSrc = readCprSource("/compendiumUtils.js");
  const iuSrc = readCprSource("/itemUtils.js");
  const guSrc = readCprSource("/genericUtils.js");
  const customSrc = readCprSource("/events/custom.js");
  const miSrc = readCprSource("/medkit-item.js");
  const maSrc = readCprSource("/medkit-actor.js");

  const extractClassOrFn = (code, regex) => {
    const match = code.match(regex);
    assert.ok(match, `Unable to match ${regex} in installed CPR source`);
    return match[0];
  };

  const cprPseudopodData = {
    _id: "cprPseudo01",
    uuid: "Compendium.chris-premades.CPRMonsterFeatures.Item.cprPseudo01",
    pack: "chris-premades.CPRMonsterFeatures",
    folder: "mimic-folder-14",
    name: "Pseudopod",
    type: "weapon",
    img: "icons/creatures/abilities/tentacles-suction-purple.webp",
    system: {
      source: { rules: "2014", custom: "" },
      description: { value: "<p>CPR Pseudopod</p>", chat: "" },
      activities: {
        actPseudo01: {
          _id: "actPseudo01",
          type: "attack",
          img: "icons/creatures/abilities/tentacles-suction-purple.webp",
        },
      },
    },
    effects: [{ _id: "effPseudo01", name: "Grappled", img: "icons/svg/net.svg" }],
    flags: {
      "chris-premades": {
        info: { identifier: "mimicPseudopod", source: "chris-premades", version: "1.5.53", rules: "legacy" },
      },
    },
  };
  const cprPseudopodDoc = Object.freeze({
    ...cprPseudopodData,
    toObject: () => structuredClone(cprPseudopodData),
  });

  const makeCollection = entries => {
    const map = new Map(entries.map(e => [e._id ?? e.id, e]));
    return Object.assign(map, {
      contents: [...map.values()],
      find: fn => [...map.values()].find(fn),
      filter: fn => [...map.values()].filter(fn),
      map: fn => [...map.values()].map(fn),
    });
  };
  const mimicFolders = makeCollection([{ id: "mimic-folder-14", name: "Mimic" }]);
  const monsterPackRows = makeCollection([cprPseudopodDoc]);
  const packs = new Map([
    ["chris-premades.CPRMonsterFeatures", {
      visible: true,
      documentName: "Item",
      metadata: { label: "CPR Monster Features" },
      folders: mimicFolders,
      getIndex: async () => monsterPackRows,
      getDocument: async id => (id === cprPseudopodDoc._id ? cprPseudopodDoc : undefined),
    }],
  ]);

  const docs = new Map([[cprPseudopodDoc.uuid, cprPseudopodDoc]]);
  const renamedItems = {};
  const legacyMacros = { mimicPseudopod: { name: "Pseudopod", version: "1.5.53" } };
  const settingsMap = {
    additionalCompendiums: { "chris-premades": 0 },
    thirdParty: false,
    gambitPremades: 0,
    miscPremades: 0,
    devTools: false,
  };
  const custom = { getMacro: (id, r) => (r === "legacy" ? legacyMacros[id] : undefined) };
  const genericUtils = {
    getCPRSetting: key => settingsMap[key],
    getRules: item => (item?.system?.source?.rules === "2024" ? "modern" : "legacy"),
    duplicate: v => structuredClone(v),
    deepClone: v => structuredClone(v),
    sleep: () => Promise.resolve(),
    getProperty: (obj, path) => String(path).split(".").reduce((acc, part) => (acc && typeof acc === "object" ? acc[part] : undefined), obj),
    setProperty: (obj, path, val) => {
      const parts = String(path).split(".");
      let cur = obj;
      for (let i = 0; i < parts.length - 1; i += 1) {
        const part = parts[i];
        if (!cur[part] || typeof cur[part] !== "object") cur[part] = {};
        cur = cur[part];
      }
      cur[parts[parts.length - 1]] = val;
    },
    translate: key => key,
    notify: msg => { throw new Error(`Unexpected ActorMedkit notify: ${msg}`); },
    isNewerVersion: (a, b) => String(a) !== String(b),
    checkMedkitPermission: () => true,
    log: () => {},
  };
  const constants = {
    packs: { monsterFeatures: "chris-premades.CPRMonsterFeatures" },
    modernPacks: {},
    itemTypes: ["weapon", "equipment", "consumable", "tool", "backpack", "loot"],
    sources: ["chris-premades", "gambits-premades", "midi-item-showcase-community"],
  };
  const itemEvent = { executeMacroPass: () => {}, actorMedkit: () => {} };
  const itemExt = { fixCastActivities: async () => {} };
  const itemsHelper = { fixCastActivities: async () => {} };
  const errors = { missingPack: () => {}, missingPackItem: () => {} };

  const ctx = vm.createContext({
    CONFIG: {
      chrisPremades: { renamedItems },
      DND5E: { defaultArtwork: { Item: { spell: "icons/svg/book.svg", weapon: "icons/svg/sword.svg" } } },
    },
    foundry: { utils: { mergeObject: (t, s) => Object.assign(t, s) } },
    game: { packs, settings: { get: () => false }, modules: { get: () => ({ active: false }) }, userId: "gm1" },
    legacyMacros,
    modernMacros: {},
    customMacroList: [],
    registeredMacroList: [],
    macros: {},
    custom,
    genericUtils,
    constants,
    errors,
    itemEvent,
    itemExt,
    items: itemsHelper,
    gambitPremades: { gambitItems: [], gambitMonsters: [] },
    miscPremades: { miscItems: [], miscMonsters: [] },
    acc: { accItems: [] },
    getACCAutomation: async () => undefined,
    fromUuid: async uuid => docs.get(uuid),
    HandlebarsApplicationMixin: Base => Base,
    canvas: { screenDimensions: [1920, 1080] },
    ApplicationV2: class {
      constructor(opts) {
        this.opts = opts;
        this.position = {};
      }
      setPosition(pos) { Object.assign(this.position, pos); }
      async render() {}
    },
  });

  vm.runInContext(
    [
      extractClassOrFn(guSrc, /^function getIdentifier\b[\s\S]*?^\}/m),
      extractClassOrFn(guSrc, /^function getCPRIdentifiers\b[\s\S]*?^\}/m),
      "genericUtils.getIdentifier = getIdentifier; genericUtils.getCPRIdentifiers = getCPRIdentifiers;",
      extractClassOrFn(cuSrc, /^async function getItemFromCompendium\b[\s\S]*?^\}/m),
      extractClassOrFn(cuSrc, /^async function getCPRAutomation\b[\s\S]*?^\}/m),
      extractClassOrFn(cuSrc, /^async function getGPSAutomation\b[\s\S]*?^\}/m),
      extractClassOrFn(cuSrc, /^async function getMISCAutomation\b[\s\S]*?^\}/m),
      extractClassOrFn(cuSrc, /^async function getAllAutomations\b[\s\S]*?^\}/m),
      extractClassOrFn(cuSrc, /^async function getPreferredAutomation\b[\s\S]*?^\}/m),
      extractClassOrFn(cuSrc, /^async function getAppliedOrPreferredAutomation\b[\s\S]*?^\}/m),
      "const compendiumUtils = { getAllAutomations, getPreferredAutomation, getAppliedOrPreferredAutomation };",
      extractClassOrFn(iuSrc, /^function getSource\b[\s\S]*?^\}/m),
      extractClassOrFn(iuSrc, /^function getVersion\b[\s\S]*?^\}/m),
      extractClassOrFn(iuSrc, /^async function isUpToDate\b[\s\S]*?^\}/m),
      extractClassOrFn(iuSrc, /^async function itemUpdate\b[\s\S]*?^\}/m),
      "const itemUtils = { getSource, getVersion, isUpToDate, itemUpdate };",
      extractClassOrFn(miSrc, /^export class ItemMedkit[\s\S]*$/m).replace(/^export /, ""),
      extractClassOrFn(maSrc, /^export class ActorMedkit[\s\S]*$/m).replace(/^export /, ""),
      "this.ItemMedkit = ItemMedkit; this.ActorMedkit = ActorMedkit; this.compendiumUtils = compendiumUtils; this.itemUtils = itemUtils;",
    ].join("\n"),
    ctx,
  );

  // Install cpr-zh-aliases controller + Neptunium cpr-medkit-bridge
  const cprZhCtrl = createController({
    core,
    cpr: {
      macros: {},
      legacyMacros,
      utils: {
        constants,
        genericUtils: ctx.genericUtils,
        itemUtils: ctx.itemUtils,
        compendiumUtils: ctx.compendiumUtils,
      },
    },
    renamedItems,
    packs,
    loadCorpus: opts => core.readCorpus({
      ...opts,
      packs,
      localItems: [],
      loadTitleIndex: async () => Object.fromEntries(
        [...BASE_ITEM_PACKS, "chris-premades.CPRActions", "chris-premades.CPRActions2024"].map(id => [id, { titles: {} }]),
      ),
      loadGrouping: () => items => new Map(items.map(i => [i.uuid, { key: null }])),
    }),
  });
  await cprZhCtrl.refresh();
  assert.equal(cprZhCtrl.report.status, "ready", JSON.stringify(cprZhCtrl.report));

  const settings = {
    activeSnapshotId: "snap-actor-replay",
    snapshotStorePath: "neptunium-snapshots",
    defaultNameMode: "zh",
    defaultDescriptionLanguage: "zh",
    localMechanicsReuseMode: "off",
    preferExternalAutomationOnImport: "player-and-standalone",
    medkitProviderScope: "recipes-only",
    medkitPriority: 100,
  };

  const makeLiveActorItem = (data, id, actorObj) => {
    const state = structuredClone(data);
    const live = {
      id,
      _id: id,
      uuid: `Actor.mimic01.Item.${id}`,
      documentName: "Item",
      actor: actorObj,
      parent: actorObj,
      get name() { return state.name; },
      get type() { return state.type; },
      get img() { return state.img; },
      get system() { return state.system; },
      get effects() {
        return {
          size: (state.effects ?? []).length,
          map: fn => (state.effects ?? []).map(e => fn({ ...e, id: e.id ?? e._id })),
        };
      },
      get flags() { return state.flags; },
      getFlag: (ns, key) => genericUtils.getProperty(state.flags?.[ns], key),
      toObject: () => structuredClone({
        _id: id,
        name: state.name,
        type: state.type,
        img: state.img,
        system: state.system,
        effects: state.effects,
        flags: state.flags,
      }),
      deleteEmbeddedDocuments: async (_emb, ids) => {
        const del = new Set(ids);
        state.effects = (state.effects ?? []).filter(e => !del.has(e._id));
      },
      update: async (patch = {}, opts = {}) => {
        const clonedPatch = structuredClone(patch);
        preserveNeptuniumFlagsOnUpdate(state.flags?.neptunium, clonedPatch, opts);
        if (opts.recursive === false && clonedPatch.flags) {
          state.name = clonedPatch.name ?? state.name;
          state.img = clonedPatch.img ?? state.img;
          if (clonedPatch.system) state.system = clonedPatch.system;
          if (Array.isArray(clonedPatch.effects)) state.effects = clonedPatch.effects;
          state.flags = clonedPatch.flags;
        }
        return live;
      },
    };
    return live;
  };

  const importer = createSpellImporter({
    snapshotClient: createRecipeFixtureSnapshotClient(),
    getSettings: () => settings,
    getPacks: () => new Map(),
  });
  const bridge = createCprMedkitBridge({
    importer,
    getSettings: () => settings,
    getCprGlobal: () => ({ utils: { compendiumUtils: ctx.compendiumUtils, itemUtils: ctx.itemUtils } }),
    isCprModuleActive: () => true,
    isSelfModuleActive: () => true,
  });
  bridge.install();

  try {
    const mimicActor = {
      id: "mimic01",
      name: "拟身怪",
      type: "npc",
      prototypeToken: { name: "拟身怪" },
      flags: {
        neptunium: {
          schemaVersion: 1,
          key: "monster|mm|mimic",
          prop: "monster",
          source: "MM",
          rulesEdition: "2014",
          englishName: "Mimic",
          chineseName: "拟身怪",
        },
      },
      items: [],
    };
    const ceremonyRec = (await importer.loadRecordForKey("spell|xge|ceremony")).record;
    const preparedCeremony = await importer.prepareSpellDocument(ceremonyRec);
    const ceremonyEmb = makeLiveActorItem(preparedCeremony.document, "embSpell01", mimicActor);
    const pseudopodEmb = makeLiveActorItem({
      name: "伪足",
      type: "weapon",
      img: "icons/svg/sword.svg",
      system: { description: { value: "<p>中文伪足说明</p>" }, source: { rules: "2014" } },
      effects: [],
      flags: {
        neptunium: {
          section: "actions",
          englishName: "Pseudopod",
          chineseName: "伪足",
        },
      },
    }, "embWep01", mimicActor);
    mimicActor.items = makeCollection([pseudopodEmb, ceremonyEmb]);

    // 1. ActorMedkit.readyData handles both Chinese Mimic Pseudopod (CPR) and Neptunium Ceremony (neptunium) without crashing
    const medkit = new ctx.ActorMedkit(mimicActor);
    await medkit.readyData();
    assert.equal(medkit.amounts.available.value, 2);
    assert.equal(medkit.amounts.available.sources["chris-premades"], 1);
    assert.equal(medkit.amounts.available.sources.additionalCompendiums, 1);

    // 2. ActorMedkit._update applies CPR Pseudopod + Neptunium Recipe Ceremony while preserving Chinese names & flags.neptunium
    await ctx.ActorMedkit._update.call(medkit);
    assert.equal(ctx.itemUtils.getSource(pseudopodEmb), "chris-premades");
    assert.equal(pseudopodEmb.name, "伪足");
    assert.equal(pseudopodEmb.flags.neptunium.englishName, "Pseudopod");
    assert.equal(ctx.itemUtils.getSource(ceremonyEmb), "neptunium");
    assert.equal(ceremonyEmb.name, "仪式术");
    assert.equal(ceremonyEmb.flags.neptunium.key, "spell|xge|ceremony");

    // 3. Re-evaluating ActorMedkit marks both items Up to Date
    const verifyMedkit = new ctx.ActorMedkit(mimicActor);
    await verifyMedkit.readyData();
    assert.equal(verifyMedkit.amounts.upToDate.value, 2);
    assert.equal(verifyMedkit.amounts.available.value, 0);
    assert.equal(verifyMedkit.amounts.outOfDate.value, 0);
  } finally {
    clearRuntimeRecipes();
    setWorldCustomRecipes("");
    bridge.stop();
    cprZhCtrl.stop();
  }
});
