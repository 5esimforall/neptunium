import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import vm from "node:vm";

import {
  editionToCprRules, formatExternalSourceShortLabel, getAppliedAutomationSource,
  normalizePreferExternalMode, shouldHandoverOnImport, summarizeExternalAutomations,
} from "../module/scripts/domain/external-automation.mjs";
import { preserveNeptuniumFlagsOnUpdate } from "../module/scripts/domain/metadata-guard.mjs";
import { createNeptuniumBrowserClass } from "../module/scripts/runtime/browser-app.mjs";
import { createExternalHandover } from "../module/scripts/runtime/external-handover.mjs";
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

test("one-way handover policy, edition and provider priority", () => {
  assert.equal(normalizePreferExternalMode("player-and-standalone"), "player-and-standalone");
  assert.equal(normalizePreferExternalMode("all"), "all");
  assert.equal(normalizePreferExternalMode("off"), "off");
  assert.equal(normalizePreferExternalMode("bogus"), "player-and-standalone");

  assert.equal(editionToCprRules("2014"), "legacy");
  assert.equal(editionToCprRules("2024"), "modern");
  assert.equal(editionToCprRules("unknown"), undefined);

  assert.equal(formatExternalSourceShortLabel("chris-premades"), "CPR");
  assert.equal(formatExternalSourceShortLabel("gambits-premades"), "GPS");
  assert.equal(formatExternalSourceShortLabel("midi-item-showcase-community"), "MISC");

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

  const gpsCand = { document: { uuid: "Compendium.gps.fb" }, priority: 20, source: "gambits-premades", version: "2.1.44" };
  const cprCand = { document: { uuid: "Compendium.cpr.fb" }, priority: 10, source: "chris-premades", version: "1.5.49" };
  assert.deepEqual(summarizeExternalAutomations([gpsCand, cprCand]), {
    available: true,
    preferredSource: "chris-premades",
    sources: ["chris-premades", "gambits-premades"],
  });
});

test("import handover, drag-drop createItem hook, and browser preview UI toggle keep CPR/GPS one-way", async () => {
  const settings = {
    activeSnapshotId: "snap-1",
    snapshotStorePath: "neptunium-snapshots",
    defaultNameMode: "zh",
    defaultDescriptionLanguage: "zh",
    localMechanicsReuseMode: "off",
    preferExternalAutomationOnImport: "player-and-standalone",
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
      // Neptunium never adds itself to the provider list.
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

  const bridge = createExternalHandover({
    getSettings: () => settings,
    getCprGlobal: () => ({ utils: { compendiumUtils, itemUtils } }),
    isCprModuleActive: () => true,
    getCurrentUserId: () => "gm1",
  });
  const importer = createSpellImporter({
    snapshotClient: createRecipeFixtureSnapshotClient(),
    getSettings: () => settings,
    externalHandover: bridge,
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
  assert.equal(getAppliedAutomationSource(worldImported), "gambits-premades");
  assert.equal(worldImported.flags.neptunium.key, "spell|xge|ceremony");
  assert.equal(worldImported.name, "仪式术");

  // 2. Single-import opt-out keeps Neptunium recipe intact
  const optOutImported = await importer.importSpellData(prepared.document, "actor:pc1", { externalHandover, preferExternalAutomation: false });
  assert.equal(getAppliedAutomationSource(optOutImported), null);
  assert.equal(optOutImported.flags.neptunium.automationSource, "recipe");

  // 3. Compendium pack target NEVER hands over even if preferExternalAutomation: true
  const packImported = await importer.importSpellData(prepared.document, "pack:world.my-spells", { externalHandover, preferExternalAutomation: true });
  assert.equal(getAppliedAutomationSource(packImported), null);

  // 4. Drag-and-drop `createItem` hook runs for creating user, ignores other users & suppressed options
  const dropped = makeLiveItem(prepared.document);
  assert.equal(await bridge.handleCreateItemHook(dropped, {}, "other-user"), null);
  assert.equal(await bridge.handleCreateItemHook(dropped, { neptuniumSkipExternalHandover: true }, "gm1"), null);
  const hookRes = await bridge.handleCreateItemHook(dropped, {}, "gm1");
  assert.equal(hookRes?.applied, true);
  assert.equal(getAppliedAutomationSource(dropped), "gambits-premades");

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
  assert.equal(getAppliedAutomationSource(npcActor.items.find(i => i.type === "spell")), "gambits-premades");
  assert.equal(getAppliedAutomationSource(npcActor.items.find(i => i.flags?.neptunium?.section === "actions")), "gambits-premades");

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
    assert.equal(getAppliedAutomationSource(latestImported), null, "Checked keep-Neptunium toggle must prevent handover");
  } finally {
    globalThis.document = prevDoc;
    globalThis.HTMLElement = prevHtml;
    globalThis.Hooks = prevHooks;
  }
});

test("installed CPR source replay executes import handover and reports legacy source status without a provider", {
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
      extractClassOrFn(cuSrc, /^async function getItemFromCompendium[\s\S]*?^\}/m),
      allFn,
      prefFn,
      appPrefFn,
      "const compendiumUtils = { getAllAutomations, getPreferredAutomation, getAppliedOrPreferredAutomation, getItemFromCompendium };",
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
  const hasAliases = existsSync(SIBLING_ZH_ALIASES_MEDKIT);
  if (hasAliases) {
    const { installLookupFallback } = await import(pathToFileURL(SIBLING_ZH_ALIASES_MEDKIT).href);
    stopAlias = installLookupFallback({
      compendiumUtils: ctx.compendiumUtils,
      source: "chris-premades",
      resolve: item => item?.flags?.neptunium?.englishName ?? null,
      getSourceOrder: () => ["chris-premades"],
      getAppliedSource: ctx.itemUtils.getSource,
    }) ?? (() => {});
  }

  const settings = {
    activeSnapshotId: "snap-1",
    snapshotStorePath: "neptunium-snapshots",
    defaultNameMode: hasAliases ? "zh" : "en",
    defaultDescriptionLanguage: "zh",
    localMechanicsReuseMode: "off",
    preferExternalAutomationOnImport: "player-and-standalone",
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
  const bridge = createExternalHandover({
    getSettings: () => settings,
    getCprGlobal: () => ({ utils: { compendiumUtils: ctx.compendiumUtils, itemUtils: ctx.itemUtils } }),
    isCprModuleActive: () => true,
  });
  const importer = createSpellImporter({
    snapshotClient: createRecipeFixtureSnapshotClient(),
    getSettings: () => settings,
    externalHandover: bridge,
    getPacks: () => new Map(),
    getUser: () => ({ id: "gm1", isGM: true }),
    canCreateWorldItem: () => true,
    createItem: async data => {
      liveItem = makeLiveFoundryItem(data);
      return liveItem;
    },
  });


  try {
    // Step 1: Import Ceremony -> auto hands over to CPR while keeping Chinese name, description & flags.neptunium!
    const { record } = await importer.loadRecordForKey("spell|xge|ceremony");
    const prepared = await importer.prepareSpellDocument(record);
    assert.equal(prepared.provenance.externalHandover.status, "pending");
    liveItem = await importer.importSpellData(prepared.document, "world", {
      externalHandover: prepared.provenance.externalHandover,
    });

    assert.equal(ctx.itemUtils.getSource(liveItem), "chris-premades");
    assert.equal(liveItem.name, hasAliases ? "仪式术" : "Ceremony", "Display name must survive CPR handover");
    assert.ok(liveItem.system.description.value.includes("法术中文说明"));
    assert.equal(liveItem.flags.neptunium.key, "spell|xge|ceremony");

    const medkit = new ctx.ItemMedkit(liveItem);
    liveItem.flags["chris-premades"].info = { source: "neptunium", version: "builtin+12345678", rules: "legacy" };
    await medkit.readyData();
    assert.equal(medkit.isUpToDate, -1);
    assert.deepEqual(Array.from(medkit.availableAutomations, a => a.source), ["chris-premades"]);
    assert.equal(medkit.medkitColor, "yellow");
    medkit.availableAutomations = [];
    assert.equal(medkit.medkitColor, "pink");
    delete liveItem.flags["chris-premades"].info;
    assert.equal(await ctx.itemUtils.isUpToDate(liveItem), -1);
  } finally {
    stopAlias();
  }
});

test("managed dependency Items exclude external automation; a background binds the materialized grant", async () => {
  const settings = {
    activeSnapshotId: "snap-deps",
    snapshotStorePath: "neptunium-snapshots",
    defaultNameMode: "zh",
    defaultDescriptionLanguage: "zh",
    localMechanicsReuseMode: "off",
    preferExternalAutomationOnImport: "player-and-standalone",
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
    externalHandover: {
      async withSuppressedCreateHook(fn) { return fn(); },
      async probeExternalAutomations(doc) {
        probedProps.push(doc.flags.neptunium.prop);
        return { available: true, preferredSource: "chris-premades", sources: ["chris-premades"] };
      },
      async applyPreferredExternalAutomation() { handoverCalls += 1; return { applied: false }; },
    },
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
  assert.ok(JSON.stringify(imported.system.advancement).includes(worldItems[0].uuid));
  assert.deepEqual(probedProps, ["background"]);
});

test("drop hooks respect per-key suppression and the edition on the parent NPC", async () => {
  const calls = [];
  const bridge = createExternalHandover({
    getSettings: () => ({ preferExternalAutomationOnImport: "all" }), isCprModuleActive: () => true,
    getCprGlobal: () => ({ utils: {
      compendiumUtils: { async getAllAutomations(item, opts) {
        calls.push([item.name, opts.rules]); return [{ source: "chris-premades", priority: 0, document: {} }];
      } }, itemUtils: { async itemUpdate() {} },
    } }), getCurrentUserId: () => "gm1",
  });
  const item = name => ({ name, type: "feat", flags: { neptunium: { schemaVersion: 1, key: name } },
    parent: { type: "npc", flags: { neptunium: { rulesEdition: "2024" } } } });
  await bridge.withSuppressedCreateHook(async () => {
    assert.equal(await bridge.handleCreateItemHook(item("a"), {}, "gm1"), null);
    assert.equal((await bridge.handleCreateItemHook(item("b"), {}, "gm1")).applied, true);
  }, "a");
  assert.deepEqual(calls, [["b", "modern"]]);
});
