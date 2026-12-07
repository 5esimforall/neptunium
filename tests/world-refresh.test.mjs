import test from "node:test";
import assert from "node:assert/strict";

import { catalogFixture } from "./helpers/truesight-catalog.mjs";
import { createEntryCatalog } from "../module/scripts/runtime/entry-catalog.mjs";
import { buildVirtualCompendiumUuid } from "../module/scripts/domain/ecosystem.mjs";
import {
  buildWorldDocumentRefreshPlan,
  buildWorldRecoveryPlan, worldRecoveryMode,
  compareWorldDocumentWithTarget,
  detectExternalAutomationTakeover,
  isGenericPlaceholderImage,
  isUserCustomizedImage,
} from "../module/scripts/domain/world-refresh.mjs";
import { createNeptuniumBrowserClass } from "../module/scripts/runtime/browser-app.mjs";
import { createSpellImporter } from "../module/scripts/runtime/importer.mjs";
import { createWorldRefreshService } from "../module/scripts/runtime/world-refresh-service.mjs";
import { findAll, hasClass, installDomStubs } from "./helpers/dom-stub.mjs";
import { makeSpellRecordFromShorthand } from "./helpers/uni-fixture.mjs";

function makeSpellDoc(overrides = {}) {
  const base = {
    _id: "spellDoc00000001",
    name: "火球术",
    type: "spell",
    img: "icons/magic/fire/projectile-fireball-orange-yellow.webp",
    folder: "folderSpell00001",
    sort: 100000,
    ownership: { default: 0, gmUserId: 3 },
    system: {
      identifier: "fireball",
      description: { value: "<p>一道明亮的闪光从你指尖射出。</p>", chat: "" },
      source: { book: "PHB", page: "241", custom: "", license: "", rules: "2014", revision: 1 },
      level: 3,
      school: "evo",
      activation: { type: "action", value: 1, condition: "" },
      duration: { value: "", units: "inst", special: "" },
      range: { value: "150", units: "ft", special: "" },
      target: {
        template: { count: "", contiguous: false, type: "sphere", size: "20", width: "", height: "", units: "ft" },
        affects: { count: "", type: "", choice: false, special: "" },
      },
      properties: ["vocal", "somatic", "material"],
      materials: { value: "蝙蝠粪和硫磺", consumed: false, cost: 0, supply: 0 },
      method: "spell",
      prepared: 1,
      ability: "",
      uses: { spent: 0, max: "", recovery: [] },
      advancement: [],
      activities: {
        actSave000000001: {
          _id: "actSave000000001",
          type: "save",
          sort: 0,
          name: "火球术",
          img: "",
          activation: { type: "action", value: 1, condition: "", override: false },
          save: { ability: ["dex"], dc: { calculation: "spellcasting", formula: "" } },
          damage: {
            onSave: "half",
            parts: [{ number: 8, denomination: 6, bonus: "", types: ["fire"], custom: { enabled: false, formula: "" }, scaling: { mode: "whole", number: 1, formula: "" } }],
          },
          uses: { spent: 0, max: "", recovery: [] },
        },
      },
    },
    effects: [],
    flags: {
      neptunium: {
        schemaVersion: 1,
        snapshotId: "2026-03",
        key: "spell|official|phb|fireball",
        prop: "spell",
        source: "PHB",
        rulesEdition: "2014",
        library: "official",
        pairingStatus: "matched",
        englishName: "Fireball",
        chineseName: "火球术",
        conversionHash: "hash-v1",
        textLanguage: "zh",
        automationSource: "english-structured",
        degraded: false,
        degradationReasons: [],
      },
    },
  };
  return { ...base, ...overrides };
}

/**
 * Helper to apply Foundry dot-path updates onto a plain stub document in-place (supports `-=key` deletions).
 * @param {Record<string, unknown>} obj
 * @param {Record<string, unknown>} patch
 */
function applyFoundryPatch(obj, patch, options = {}) {
  if (options.recursive === false) {
    Object.assign(obj, structuredClone(patch));
    return;
  }
  for (const [rawPath, value] of Object.entries(patch)) {
    const parts = rawPath.split(".");
    let cur = obj;
    for (let i = 0; i < parts.length - 1; i += 1) {
      const part = parts[i];
      if (!cur[part] || typeof cur[part] !== "object" || Array.isArray(cur[part])) {
        cur[part] = {};
      }
      cur = /** @type {Record<string, unknown>} */ (cur[part]);
    }
    const last = parts[parts.length - 1];
    if (last.startsWith("==")) {
      cur[last.slice(2)] = structuredClone(value);
    } else if (last.startsWith("-=")) {
      delete cur[last.slice(2)];
    } else if (value && typeof value === "object" && !Array.isArray(value) && cur[last] && typeof cur[last] === "object" && !Array.isArray(cur[last])) {
      applyFoundryPatch(/** @type {Record<string, unknown>} */ (cur[last]), /** @type {Record<string, unknown>} */ (value));
    } else {
      cur[last] = structuredClone(value);
    }
  }
}

/**
 * Create a live-like Foundry Document stub supporting `toObject`, `update`, and embedded document mutations.
 */
function createLiveDocStub(documentName, initialData, options = {}) {
  const data = structuredClone(initialData);
  const id = data._id ?? `${documentName.toLowerCase()}00001`;
  data._id = id;
  const uuid = options.uuid ?? (options.parentActorUuid ? `${options.parentActorUuid}.${documentName}.${id}` : `${documentName}.${id}`);

  const doc = {
    id,
    _id: id,
    uuid,
    documentName,
    get name() {
      return data.name;
    },
    get type() {
      return data.type;
    },
    get flags() {
      return data.flags;
    },
    get items() {
      return Array.isArray(options.liveItems) ? options.liveItems : (data.items ?? []);
    },
    toObject() {
      return structuredClone(data);
    },
    async update(patch, context = {}) {
      if (typeof options.onUpdate === "function") {
        await options.onUpdate(patch, data);
      }
      applyFoundryPatch(data, patch, context);
      return doc;
    },
    async createEmbeddedDocuments(embeddedName, createdList) {
      const field = embeddedName === "ActiveEffect"
        ? "effects"
        : embeddedName === "Item"
          ? "items"
          : embeddedName === "TableResult"
            ? "results"
            : "pages";
      if (!Array.isArray(data[field])) data[field] = [];
      for (const entry of createdList) {
        data[field].push(structuredClone(entry));
      }
      return createdList;
    },
    async updateEmbeddedDocuments(embeddedName, updates) {
      const field = embeddedName === "ActiveEffect"
        ? "effects"
        : embeddedName === "Item"
          ? "items"
          : embeddedName === "TableResult"
            ? "results"
            : "pages";
      const list = Array.isArray(data[field]) ? data[field] : [];
      for (const upd of updates) {
        const idx = list.findIndex(r => r._id === upd._id);
        if (idx >= 0) {
          const patch = { ...upd };
          delete patch._id;
          applyFoundryPatch(list[idx], patch);
        }
      }
      return updates;
    },
    async deleteEmbeddedDocuments(embeddedName, ids) {
      const field = embeddedName === "ActiveEffect"
        ? "effects"
        : embeddedName === "Item"
          ? "items"
          : embeddedName === "TableResult"
            ? "results"
            : "pages";
      const delSet = new Set(ids);
      if (Array.isArray(data[field])) {
        data[field] = data[field].filter(r => !delSet.has(r._id));
      }
      return ids;
    },
    _data: data,
  };
  return doc;
}

test("domain diff avoids false positives with Foundry DataModel defaults and separates text vs mechanics vs both", () => {
  const target = makeSpellDoc();
  target.flags.neptunium.snapshotId = "2026-04";

  // Simulate Foundry V13 DataModel adding extra default keys on the stored World Item
  const existing = makeSpellDoc();
  existing.system.identified = true;
  existing.system.range.reach = null;
  existing.system.uses.prompt = true;
  existing.system.activities.actSave000000001.description = { chatFlavor: "" };

  const identical = compareWorldDocumentWithTarget("Item", existing, target);
  assert.equal(identical.status, "up-to-date");
  assert.equal(identical.textChanged, false);
  assert.equal(identical.mechanicsChanged, false);
  assert.equal(identical.snapshotMismatch, true);

  // Text-only change
  const targetTextChanged = structuredClone(target);
  targetTextChanged.name = "火球术（修订）";
  targetTextChanged.system.description.value = "<p>修订后的中文法术描述。</p>";
  const cmpText = compareWorldDocumentWithTarget("Item", existing, targetTextChanged);
  assert.equal(cmpText.status, "text-changed");
  assert.equal(cmpText.textChanged, true);
  assert.equal(cmpText.mechanicsChanged, false);

  const planTextOnly = buildWorldDocumentRefreshPlan("Item", existing, targetTextChanged, "text");
  assert.equal(planTextOnly.hasChanges, true);
  assert.equal(planTextOnly.documentUpdate.name, "火球术（修订）");
  assert.equal(planTextOnly.documentUpdate["system.description.value"], "<p>修订后的中文法术描述。</p>");
  assert.equal(planTextOnly.documentUpdate["system.activities"], undefined);
  assert.equal(planTextOnly.documentUpdate._id, undefined);
  assert.equal(planTextOnly.documentUpdate.folder, undefined);

  const planMechSkip = buildWorldDocumentRefreshPlan("Item", existing, targetTextChanged, "mechanics");
  assert.equal(planMechSkip.hasChanges, false);
  assert.ok(planMechSkip.skippedReasons.includes("no-changes-for-mode:mechanics"));

  // Mechanics-only change (damage dice upgraded + old activity replaced with new ID + effect added)
  const targetMechChanged = structuredClone(target);
  delete targetMechChanged.system.activities.actSave000000001;
  targetMechChanged.system.activities.actSave000000002 = {
    ...target.system.activities.actSave000000001,
    _id: "actSave000000002",
    damage: {
      onSave: "half",
      parts: [{ number: 10, denomination: 6, bonus: "", types: ["fire"], custom: { enabled: false, formula: "" }, scaling: { mode: "whole", number: 1, formula: "" } }],
    },
  };
  targetMechChanged.effects = [
    { _id: "effBurn000000001", name: "Burning", disabled: false, transfer: false, changes: [], statuses: ["burning"] },
  ];
  const cmpMech = compareWorldDocumentWithTarget("Item", existing, targetMechChanged);
  assert.equal(cmpMech.status, "mechanics-changed");

  const planMech = buildWorldDocumentRefreshPlan("Item", existing, targetMechChanged, "mechanics");
  assert.equal(planMech.hasChanges, true);
  assert.equal(planMech.documentUpdate.name, undefined);
  assert.equal(planMech.documentUpdate["system.description.value"], undefined);
  assert.equal(planMech.documentUpdate["system.activities"]["-=actSave000000001"], null);
  assert.ok(planMech.documentUpdate["system.activities"].actSave000000002);
  assert.equal(planMech.effectsOps.create.length, 1);

  // Both changed
  const targetBoth = structuredClone(targetMechChanged);
  targetBoth.system.description.value = "<p>新版描述 + 10d6 伤害。</p>";
  const cmpBoth = compareWorldDocumentWithTarget("Item", existing, targetBoth);
  assert.equal(cmpBoth.status, "multiple-changed");

  const planFull = buildWorldDocumentRefreshPlan("Item", existing, targetBoth, "full");
  assert.equal(planFull.hasChanges, true);
  assert.equal(planFull.documentUpdate["system.description.value"], "<p>新版描述 + 10d6 伤害。</p>");
  assert.ok(planFull.documentUpdate["system.activities"].actSave000000002);
  assert.equal(planFull.effectsOps.create.length, 1);
  // Dot-path flags update guarantees sibling flags are never overwritten
  assert.equal(planFull.documentUpdate.flags, undefined);
  assert.equal(planFull.documentUpdate["flags.neptunium"].snapshotId, "2026-04");
});

test("domain refresh preserves custom portraits, notes, runtime uses/equipped/quantity, and applied class advancements", () => {
  assert.equal(isGenericPlaceholderImage("icons/svg/mystery-man.svg"), true);
  assert.equal(isGenericPlaceholderImage("systems/dnd5e/icons/svg/items/spell.svg"), true);
  assert.equal(isGenericPlaceholderImage("worlds/my-world/art/custom-sword.webp"), false);
  assert.equal(isUserCustomizedImage("worlds/my-world/art/custom-sword.webp", "icons/weapons/swords/sword-broad.webp"), true);

  // 1. Custom portrait & runtime item state preserved even in full mode
  const existingItem = makeSpellDoc({
    type: "equipment",
    img: "worlds/my-world/art/custom-ring.webp",
  });
  existingItem.system.equipped = true;
  existingItem.system.attuned = true;
  existingItem.system.quantity = 3;
  existingItem.system.description.chat = "<p>GM secret flavor</p>";
  existingItem.system.unidentified = { description: "<p>A plain silver band</p>" };
  existingItem.system.uses = { spent: 5, max: "6", recovery: [{ period: "lr", type: "recoverAll" }] };
  existingItem.flags["midi-qol"] = { onUseMacroName: "CustomMacro" };

  const targetItem = structuredClone(existingItem);
  targetItem.name = "防护戒指（新版）";
  targetItem.img = "icons/equipment/finger/ring-band-silver.webp";
  targetItem.system.equipped = false;
  targetItem.system.attuned = false;
  targetItem.system.quantity = 1;
  targetItem.system.description.chat = "";
  targetItem.system.uses = { spent: 0, max: "3", recovery: [{ period: "dawn", type: "recoverAll" }] };

  const fullPlan = buildWorldDocumentRefreshPlan("Item", existingItem, targetItem, "full");
  assert.equal(fullPlan.documentUpdate.img, undefined, "custom portrait must not be overwritten");
  assert.equal(fullPlan.documentUpdate["system.equipped"], undefined);
  assert.equal(fullPlan.documentUpdate["system.attuned"], undefined);
  assert.equal(fullPlan.documentUpdate["system.quantity"], undefined);
  assert.equal(fullPlan.documentUpdate["system.description.chat"], undefined);
  assert.equal(fullPlan.documentUpdate["system.unidentified"], undefined);
  assert.equal(fullPlan.documentUpdate["system.uses"].max, "3");
  assert.equal(fullPlan.documentUpdate["system.uses"].spent, 3, "spent uses clamped to new numeric max");
  assert.ok(fullPlan.preservedCustomizations.includes("custom-portrait"));
  assert.ok(fullPlan.preservedCustomizations.includes("custom-notes"));
  assert.ok(fullPlan.preservedCustomizations.includes("unidentified-notes"));
  assert.ok(fullPlan.preservedCustomizations.includes("runtime-equipped"));
  assert.ok(fullPlan.preservedCustomizations.includes("runtime-attuned"));
  assert.ok(fullPlan.preservedCustomizations.includes("runtime-uses"));

  // Placeholder icon IS upgraded in full mode
  const placeholderItem = makeSpellDoc({ img: "systems/dnd5e/icons/svg/items/spell.svg" });
  const iconUpgradeTarget = makeSpellDoc({ img: "icons/magic/fire/flame-burning-orange.webp" });
  const upgradePlan = buildWorldDocumentRefreshPlan("Item", placeholderItem, iconUpgradeTarget, "full");
  assert.equal(upgradePlan.hasChanges, true);
  assert.equal(upgradePlan.documentUpdate.img, "icons/magic/fire/flame-burning-orange.webp");

  // 2. Actor-owned class with MappingField advancement & applied choices + levels + hd.spent
  const existingClass = {
    _id: "clsFighter000001",
    name: "战士",
    type: "class",
    img: "systems/dnd5e/icons/svg/items/class.svg",
    system: {
      identifier: "fighter",
      description: { value: "<p>旧职业描述</p>", chat: "" },
      levels: 5,
      hd: { denomination: "d10", spent: 2 },
      advancement: {
        advHp00000000001: {
          _id: "advHp00000000001",
          type: "HitPoints",
          level: 0,
          configuration: {},
          value: { "1": "max", "2": 7, "3": 8, "4": 6, "5": 9 },
        },
        advGrantLvl10001: {
          _id: "advGrantLvl10001",
          type: "ItemGrant",
          level: 1,
          title: "Class Features",
          configuration: { items: [{ uuid: "Compendium.dnd5e.classfeatures.Item.oldFeat1" }] },
          value: { added: { ownedFeat0001: "Compendium.dnd5e.classfeatures.Item.oldFeat1" } },
        },
      },
    },
    effects: [],
    flags: {
      neptunium: {
        schemaVersion: 1,
        snapshotId: "2026-03",
        key: "class|official|phb|fighter",
        prop: "class",
        source: "PHB",
        rulesEdition: "2014",
        library: "official",
        pairingStatus: "matched",
        englishName: "Fighter",
        chineseName: "战士",
        conversionHash: "cls-v1",
        textLanguage: "zh",
        automationSource: "english-structured",
        degraded: false,
        degradationReasons: [],
      },
    },
  };

  const targetClass = structuredClone(existingClass);
  targetClass.system.levels = 1;
  targetClass.system.hd = { denomination: "d10", spent: 0 };
  targetClass.system.advancement = [
    {
      _id: "advHp00000000001",
      type: "HitPoints",
      level: 0,
      configuration: {},
    },
    {
      _id: "advGrantLvl1NEW1",
      type: "ItemGrant",
      level: 1,
      title: "Class Features",
      configuration: { items: [{ uuid: "Compendium.dnd5e.classfeatures.Item.newFeat1" }] },
    },
  ];
  targetClass.flags.neptunium.snapshotId = "2026-04";

  const classPlan = buildWorldDocumentRefreshPlan("Item", existingClass, targetClass, "full");
  assert.equal(classPlan.hasChanges, true);
  assert.equal(classPlan.documentUpdate["system.levels"], undefined, "class levels must never be reset");
  assert.equal(classPlan.documentUpdate["system.hd"], undefined, "unchanged denomination with spent hd preserved");
  const advPatch = classPlan.documentUpdate["system.advancement"];
  assert.ok(advPatch && !Array.isArray(advPatch), "MappingField advancement format preserved");
  assert.deepEqual(advPatch.advHp00000000001.value, { "1": "max", "2": 7, "3": 8, "4": 6, "5": 9 });
  assert.deepEqual(advPatch.advGrantLvl10001.value, { added: { ownedFeat0001: "Compendium.dnd5e.classfeatures.Item.oldFeat1" } });
  assert.deepEqual(advPatch.advGrantLvl10001.configuration.items, [{ uuid: "Compendium.dnd5e.classfeatures.Item.newFeat1" }]);
  assert.ok(classPlan.preservedCustomizations.includes("class-levels"));
  assert.ok(classPlan.preservedCustomizations.includes("class-hd-spent"));
  assert.ok(classPlan.preservedCustomizations.includes("applied-advancement"));
});

test("domain refresh protects CPR / GPS / MISC external automation takeover activities, effects, flags, and English names", () => {
  const cprSpell = makeSpellDoc({
    name: "Fireball",
    flags: {
      ...makeSpellDoc().flags,
      "chris-premades": { info: { identifier: "fireball", version: "1.2.0" } },
    },
  });
  cprSpell.system.activities = {
    cprCustomAct0001: {
      _id: "cprCustomAct0001",
      type: "utility",
      name: "CPR Fireball Macro",
      activation: { type: "action", value: 1, condition: "", override: false },
      uses: { spent: 0, max: "", recovery: [] },
    },
  };
  cprSpell.effects = [
    { _id: "cprEff0000000001", name: "CPR Fireball Effect", disabled: false, transfer: false, changes: [], statuses: [] },
  ];

  const takeover = detectExternalAutomationTakeover(cprSpell);
  assert.equal(takeover.detected, true);
  assert.deepEqual(takeover.modules, ["chris-premades"]);
  assert.equal(takeover.protectEnglishName, true);
  assert.equal(takeover.protectMechanics, true);

  const targetSpell = makeSpellDoc({
    name: "火球术",
  });
  targetSpell.system.description.value = "<p>更新后的中文火球术说明。</p>";
  targetSpell.flags.neptunium.snapshotId = "2026-04";

  // Text refresh updates Chinese description, preserves English name & CPR activities/effects/flags
  const textPlan = buildWorldDocumentRefreshPlan("Item", cprSpell, targetSpell, "text");
  assert.equal(textPlan.hasChanges, true);
  assert.equal(textPlan.documentUpdate.name, undefined, "CPR English name must stay protected");
  assert.equal(textPlan.documentUpdate["system.description.value"], "<p>更新后的中文火球术说明。</p>");
  assert.equal(textPlan.documentUpdate["system.activities"], undefined);
  assert.equal(textPlan.effectsOps.deleteIds.length, 0);
  assert.ok(textPlan.preservedCustomizations.includes("external-automation:chris-premades"));
  assert.ok(textPlan.preservedCustomizations.includes("cpr-english-name"));

  // Mechanics refresh skips overwriting CPR activities & effects cleanly
  const mechPlan = buildWorldDocumentRefreshPlan("Item", cprSpell, targetSpell, "mechanics");
  assert.equal(mechPlan.hasChanges, false);
  assert.equal(mechPlan.documentUpdate["system.activities"], undefined);
  assert.equal(mechPlan.effectsOps.deleteIds.length, 0);
  assert.ok(mechPlan.skippedReasons.includes("external-automation-protected:chris-premades"));

  // Full refresh updates description ONLY, leaving CPR activities, effects, flags, and English name intact
  const fullPlan = buildWorldDocumentRefreshPlan("Item", cprSpell, targetSpell, "full");
  assert.equal(fullPlan.documentUpdate.name, undefined);
  assert.equal(fullPlan.documentUpdate["system.description.value"], "<p>更新后的中文火球术说明。</p>");
  assert.equal(fullPlan.documentUpdate["system.activities"], undefined);
  assert.equal(fullPlan.effectsOps.deleteIds.length, 0);
  assert.equal(fullPlan.documentUpdate.flags, undefined);

  // If the item ALREADY has a Chinese name alongside GPS flag, text mode refreshes the Chinese name while still protecting mechanics
  const gpsChineseItem = makeSpellDoc({
    name: "旧火球术",
    flags: {
      ...makeSpellDoc().flags,
      "gambits-premades": { medkit: true },
    },
  });
  const gpsTextPlan = buildWorldDocumentRefreshPlan("Item", gpsChineseItem, targetSpell, "text");
  assert.equal(gpsTextPlan.documentUpdate.name, "火球术");
  assert.ok(gpsTextPlan.preservedCustomizations.includes("external-automation:gambits-premades"));
});

test("domain refresh handles NPC Actor portraits, custom tokens, GM biography notes, wounded HP, and custom embedded items", () => {
  const existingNpc = {
    _id: "npcGoblin0000001",
    name: "地精（旧）",
    type: "npc",
    img: "worlds/phandelver/art/yeemik-boss.webp",
    prototypeToken: {
      name: "叶米克首领",
      width: 1,
      height: 1,
      texture: { src: "worlds/phandelver/tokens/yeemik-token.webp" },
      disposition: -1,
      actorLink: true,
    },
    system: {
      identifier: "goblin",
      source: { book: "MM", page: "166", rules: "2014", revision: 1 },
      abilities: { str: { value: 8, proficient: 0, bonuses: { save: "" } } },
      skills: { ste: { value: 1, ability: "dex", bonuses: { check: "" } } },
      attributes: {
        ac: { flat: 15, calc: "natural" },
        hp: { value: 4, max: 7, temp: 3, formula: "2d6" },
        init: { ability: "", bonus: "" },
        movement: { walk: 30, units: "ft" },
        senses: { darkvision: 60, units: "ft" },
        spellcasting: "",
        spell: { level: 0 },
      },
      details: {
        type: { value: "humanoid", subtype: "goblinoid", custom: "" },
        alignment: "中立邪恶",
        cr: 0.25,
        spellLevel: 0,
        biography: { value: "<p>GM 备注：藏在岩洞高台处挟持西尔达。</p>", public: "<p>公开线索</p>" },
      },
      traits: { size: "sm", di: { value: [], custom: "", bypasses: [] }, dr: { value: [], custom: "", bypasses: [] }, dv: { value: [], custom: "", bypasses: [] }, ci: { value: [], custom: "" }, languages: { value: ["common", "goblin"], custom: "" } },
      resources: { legact: { value: 0, max: 0 }, legres: { value: 0, max: 0 }, lair: { value: false, initiative: null } },
      spells: {},
    },
    items: [
      {
        _id: "gobScimitar00001",
        name: "弯刀（旧）",
        type: "weapon",
        img: "icons/weapons/swords/scimitar.webp",
        system: {
          identifier: "scimitar",
          description: { value: "<p>旧攻击描述</p>", chat: "" },
          damage: { base: { number: 1, denomination: 6, bonus: "+2", types: ["slashing"] } },
          activities: {},
        },
        effects: [],
      },
      {
        _id: "gmSecretKey00001",
        name: "洞穴铁钥匙（GM 自定义）",
        type: "loot",
        img: "icons/sundries/misc/key-iron.webp",
        system: { description: { value: "<p>打开囚笼</p>", chat: "" } },
        effects: [],
      },
    ],
    effects: [],
    flags: {
      neptunium: {
        schemaVersion: 1,
        snapshotId: "2026-03",
        key: "monster|official|mm|goblin",
        prop: "monster",
        source: "MM",
        rulesEdition: "2014",
        library: "official",
        pairingStatus: "matched",
        englishName: "Goblin",
        chineseName: "地精",
        conversionHash: "npc-v1",
        textLanguage: "zh",
        automationSource: "english-structured",
        degraded: false,
        degradationReasons: [],
      },
    },
  };

  const targetNpc = structuredClone(existingNpc);
  targetNpc.name = "地精";
  targetNpc.img = "icons/svg/mystery-man.svg";
  targetNpc.prototypeToken = { name: "地精", width: 1, height: 1, texture: { src: "icons/svg/mystery-man.svg" }, disposition: -1, actorLink: false };
  targetNpc.system.attributes.ac = { flat: 16, calc: "natural" };
  targetNpc.system.attributes.hp = { value: 10, max: 10, temp: 0, formula: "3d6" };
  targetNpc.system.details.biography = { value: "<p>官方图鉴背景</p>", public: "" };
  targetNpc.items = [
    {
      ...targetNpc.items[0],
      name: "弯刀",
      system: {
        ...targetNpc.items[0].system,
        description: { value: "<p>新攻击描述</p>", chat: "" },
        damage: { base: { number: 1, denomination: 6, bonus: "+3", types: ["slashing"] } },
      },
    },
    {
      _id: "gobShortbow00001",
      name: "短弓",
      type: "weapon",
      img: "icons/weapons/bows/shortbow.webp",
      system: { identifier: "shortbow", description: { value: "<p>远程攻击</p>", chat: "" }, activities: {} },
      effects: [],
    },
  ];
  targetNpc.flags.neptunium.snapshotId = "2026-04";

  // Text-only refresh updates name & scimitar text, preserves portrait, custom token name, GM bio, AC, HP, and custom key
  const textPlan = buildWorldDocumentRefreshPlan("Actor", existingNpc, targetNpc, "text");
  assert.equal(textPlan.documentUpdate.name, "地精");
  assert.equal(textPlan.documentUpdate["prototypeToken.name"], undefined, "custom token name must be preserved");
  assert.equal(textPlan.documentUpdate.img, undefined);
  assert.equal(textPlan.documentUpdate["system.details.biography.value"], undefined, "GM biography preserved");
  assert.equal(textPlan.documentUpdate["system.attributes.ac"], undefined);
  assert.equal(textPlan.embeddedItemOps.create.length, 0);
  assert.equal(textPlan.embeddedItemOps.update.length, 1);
  assert.equal(textPlan.embeddedItemOps.update[0].name, "弯刀");
  assert.equal(textPlan.embeddedItemOps.update[0]["system.damage"], undefined);

  // Full refresh updates AC, HP max (while preserving wounded hp.value=4 & hp.temp=3), adds Shortbow,
  // and STILL preserves custom portrait, custom token texture/name, GM biography, and GM custom item!
  const fullPlan = buildWorldDocumentRefreshPlan("Actor", existingNpc, targetNpc, "full");
  assert.equal(fullPlan.documentUpdate.img, undefined);
  assert.equal(fullPlan.documentUpdate["prototypeToken.texture.src"], undefined);
  assert.equal(fullPlan.documentUpdate["prototypeToken.name"], undefined);
  assert.equal(fullPlan.documentUpdate["system.details.biography.value"], undefined);
  assert.equal(fullPlan.documentUpdate["system.attributes.ac"].flat, 16);
  assert.equal(fullPlan.documentUpdate["system.attributes.hp.max"], 10);
  assert.equal(fullPlan.documentUpdate["system.attributes.hp.value"], undefined, "wounded current HP (4 < 10) must not be reset to 10");
  assert.equal(fullPlan.documentUpdate["system.attributes.hp.temp"], undefined);
  assert.equal(fullPlan.embeddedItemOps.create.length, 1);
  assert.equal(fullPlan.embeddedItemOps.create[0]._id, "gobShortbow00001");
  assert.equal(fullPlan.embeddedItemOps.deleteIds.length, 0, "GM-added custom embedded item must never be deleted");
  assert.ok(fullPlan.preservedCustomizations.includes("custom-portrait"));
  assert.ok(fullPlan.preservedCustomizations.includes("custom-token"));
  assert.ok(fullPlan.preservedCustomizations.includes("custom-biography"));
  assert.ok(fullPlan.preservedCustomizations.includes("runtime-hp"));
  assert.ok(fullPlan.preservedCustomizations.includes("custom-embedded-items"));
});

test("domain refresh handles RollTable and JournalEntry selectively while preserving drawn state and custom GM pages", () => {
  const existingTable = {
    _id: "tblWild000000001",
    name: "狂野魔法（旧）",
    img: "worlds/my-world/art/wild-magic.webp",
    description: "<p>旧说明</p>",
    formula: "1d4",
    replacement: true,
    displayRoll: true,
    results: [
      { _id: "res001", type: "text", name: "旧结果1", description: "<p>旧内容1</p>", range: [1, 2], weight: 1, drawn: true },
      { _id: "res002", type: "text", name: "旧结果2", description: "<p>旧内容2</p>", range: [3, 4], weight: 1, drawn: false },
    ],
    flags: { neptunium: { schemaVersion: 1, snapshotId: "2026-03", key: "table|official|phb|wild-magic", prop: "table", source: "PHB", rulesEdition: "2014", library: "official", pairingStatus: "matched", englishName: "Wild Magic", chineseName: "狂野魔法", conversionHash: "t1", textLanguage: "zh", automationSource: "english-structured", degraded: false, degradationReasons: [] } },
  };
  const targetTable = structuredClone(existingTable);
  targetTable.name = "狂野魔法";
  targetTable.img = "icons/svg/d20-grey.svg";
  targetTable.formula = "1d6";
  targetTable.results[0].name = "新结果1";
  targetTable.results[0].range = [1, 3];
  targetTable.results[1].range = [4, 6];
  targetTable.flags.neptunium.snapshotId = "2026-04";

  const tblText = buildWorldDocumentRefreshPlan("RollTable", existingTable, targetTable, "text");
  assert.equal(tblText.documentUpdate.name, "狂野魔法");
  assert.equal(tblText.documentUpdate.formula, undefined);
  assert.equal(tblText.tableResultOps.update.length, 1);
  assert.equal(tblText.tableResultOps.update[0].name, "新结果1");
  assert.equal(tblText.tableResultOps.update[0].range, undefined);

  const tblMech = buildWorldDocumentRefreshPlan("RollTable", existingTable, targetTable, "mechanics");
  assert.equal(tblMech.documentUpdate.name, undefined);
  assert.equal(tblMech.documentUpdate.formula, "1d6");
  assert.equal(tblMech.tableResultOps.update.length, 2);
  assert.deepEqual(tblMech.tableResultOps.update[0].range, [1, 3]);
  assert.equal(tblMech.tableResultOps.update[0].name, undefined);
  assert.equal(tblMech.tableResultOps.update[0].drawn, undefined);
  assert.ok(tblMech.preservedCustomizations.includes("table-drawn-state"));
  assert.ok(tblMech.preservedCustomizations.includes("custom-portrait"));

  const existingJournal = {
    _id: "jrnProne00000001",
    name: "倒地（旧）",
    pages: [
      { _id: "pgMain0000000001", name: "倒地（旧）", type: "text", text: { format: 1, content: "<p>旧规则文本</p>" }, sort: 100000 },
      { _id: "pgGmNotes0000001", name: "跑团房规笔记", type: "text", text: { format: 1, content: "<p>房规补充</p>" }, sort: 200000 },
    ],
    flags: { neptunium: { schemaVersion: 1, snapshotId: "2026-03", key: "condition|official|phb|prone", prop: "condition", source: "PHB", rulesEdition: "2014", library: "official", pairingStatus: "matched", englishName: "Prone", chineseName: "倒地", conversionHash: "j1", textLanguage: "zh", automationSource: "english-structured", degraded: false, degradationReasons: [] } },
  };
  const targetJournal = structuredClone(existingJournal);
  targetJournal.name = "倒地";
  targetJournal.pages = [
    { _id: "pgMain0000000001", name: "倒地", type: "text", text: { format: 1, content: "<p>修订后的倒地规则</p>" }, sort: 100000 },
  ];
  targetJournal.flags.neptunium.snapshotId = "2026-04";

  const jrnText = buildWorldDocumentRefreshPlan("JournalEntry", existingJournal, targetJournal, "text");
  assert.equal(jrnText.documentUpdate.name, "倒地");
  assert.equal(jrnText.journalPageOps.update.length, 1);
  assert.equal(jrnText.journalPageOps.update[0]["text.content"], "<p>修订后的倒地规则</p>");
  assert.equal(jrnText.journalPageOps.deleteIds.length, 0, "GM extra journal pages must never be deleted");
  assert.ok(jrnText.preservedCustomizations.includes("custom-journal-pages"));

  const jrnMech = buildWorldDocumentRefreshPlan("JournalEntry", existingJournal, targetJournal, "mechanics");
  assert.equal(jrnMech.hasChanges, false);
});

test("world refresh service scans claimed, actor-owned, missing, and Truesight-identified/unidentified docs and isolates batch errors idempotently", async () => {
  const spellIndex = [
    {
      key: "spell|official|phb|fireball",
      bucket: "phb",
      prop: "spell",
      source: "PHB",
      rulesEdition: "2014",
      library: "official",
      pairingStatus: "matched",
      englishName: "Fireball",
      chineseName: "火球术",
      level: 3,
      school: "V",
      ritual: false,
      concentration: false,
    },
    {
      key: "spell|official|phb|shield",
      bucket: "phb",
      prop: "spell",
      source: "PHB",
      rulesEdition: "2014",
      library: "official",
      pairingStatus: "matched",
      englishName: "Shield",
      chineseName: "护盾术",
      level: 1,
      school: "A",
      ritual: false,
      concentration: false,
    },
    {
      key: "spell|official|xphb|shield",
      bucket: "xphb",
      prop: "spell",
      source: "XPHB",
      rulesEdition: "2024",
      library: "official",
      pairingStatus: "matched",
      englishName: "Shield",
      chineseName: "护盾术",
      level: 1,
      school: "A",
      ritual: false,
      concentration: false,
    },
  ];

  const spellRecords = new Map([
    [
      "spell|official|phb|fireball",
      makeSpellRecordFromShorthand({
        id: "spell|official|phb|fireball",
        source: "PHB",
        rulesEdition: "2014",
        library: "official",
        pairingStatus: "bilingual",
        englishName: "Fireball",
        chineseName: "火球术",
        english: {
          name: "Fireball",
          source: "PHB",
          level: 3,
          school: "V",
          time: [{ number: 1, unit: "action" }],
          range: { type: "point", distance: { type: "feet", amount: 150 } },
          components: { v: true, s: true, m: "bat guano and sulfur" },
          duration: [{ type: "instant" }],
          entries: ["A bright streak flashes from your pointing finger and explodes for {@damage 8d6} fire damage."],
          savingThrow: ["dexterity"],
          damageInflict: ["fire"],
        },
        chinese: {
          name: "火球术",
          source: "PHB",
          level: 3,
          school: "V",
          entries: ["修订版中文火球术正文，造成 {@damage 8d6} 火焰伤害。"],
        },
      }),
    ],
    [
      "spell|official|phb|shield",
      makeSpellRecordFromShorthand({
        id: "spell|official|phb|shield",
        source: "PHB",
        rulesEdition: "2014",
        library: "official",
        pairingStatus: "bilingual",
        englishName: "Shield",
        chineseName: "护盾术",
        english: {
          name: "Shield",
          source: "PHB",
          level: 1,
          school: "A",
          time: [{ number: 1, unit: "reaction", condition: "which you take when you are hit by an attack" }],
          range: { type: "point", distance: { type: "self" } },
          components: { v: true, s: true },
          duration: [{ type: "timed", duration: { type: "round", amount: 1 } }],
          entries: ["An invisible barrier of magical force appears and protects you."],
        },
        chinese: {
          name: "护盾术",
          source: "PHB",
          level: 1,
          school: "A",
          entries: ["一道无形的魔法力场屏障保护你。"],
        },
      }),
    ],
  ]);

  const snapshotClient = {
    clearCache() {},
    async fetchRegistry() {
      return { ok: true, error: null, registry: { activeSnapshotId: "2026-04", snapshots: [] } };
    },
    async fetchManifest() {
      return { id: "2026-04", counts: { total: 3 } };
    },
    async fetchSourceCatalog() {
      return [
        { source: "PHB", rulesEdition: "2014", englishFullName: "Player's Handbook", chineseFullName: "玩家手册" },
        { source: "XPHB", rulesEdition: "2024", englishFullName: "Player's Handbook (2024)", chineseFullName: "玩家手册（2024）" },
      ];
    },
    async fetchSpellIndex() {
      return spellIndex;
    },
    async fetchSpellRecord(_store, _snap, key) {
      return spellRecords.get(key) ?? null;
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

  const settings = {
    activeSnapshotId: "2026-04",
    snapshotStorePath: "neptunium/snapshots",
    defaultNameMode: /** @type {const} */ ("zh"),
    defaultDescriptionLanguage: /** @type {const} */ ("zh"),
    localMechanicsReuseMode: /** @type {const} */ ("off"),
    allowPlayerBrowse: true,
  };

  const virtualEntries = new Map(spellIndex.map(entry => [buildVirtualCompendiumUuid("spell", entry.key), { prop: "spell", key: entry.key }]));
  let catalog = catalogFixture([
    [spellIndex[0].key, "2014", "Item.legacyFireball01"],
    [spellIndex[1].key, "2014", buildVirtualCompendiumUuid("spell", spellIndex[2].key), "Item.legacyAmbig00001"],
  ], "unreviewed");
  const importer = createSpellImporter({
    snapshotClient,
    getSettings: () => settings,
    getTruesightCatalog: () => catalog,
    lookupVirtualEntry: uuid => virtualEntries.get(uuid),
    getPacks: () => [],
  });

  // Prepare live World documents
  const claimedFireball = createLiveDocStub("Item", makeSpellDoc({
    _id: "itemFireball0001",
    name: "旧火球术",
  }));

  let failSecondDoc = true;
  const claimedShield = createLiveDocStub(
    "Item",
    {
      _id: "itemShield000001",
      name: "旧护盾术",
      type: "spell",
      img: "systems/dnd5e/icons/svg/items/spell.svg",
      system: { description: { value: "<p>旧护盾说明</p>", chat: "" }, level: 1, school: "abj", activities: {} },
      effects: [],
      flags: {
        neptunium: {
          schemaVersion: 1,
          snapshotId: "2026-03",
          key: "spell|official|phb|shield",
          prop: "spell",
          source: "PHB",
          rulesEdition: "2014",
          library: "official",
          pairingStatus: "matched",
          englishName: "Shield",
          chineseName: "护盾术",
          conversionHash: "old-shield",
          textLanguage: "zh",
          automationSource: "english-structured",
          degraded: false,
          degradationReasons: [],
        },
      },
    },
    {
      onUpdate() {
        if (failSecondDoc) throw new Error("Simulated transient write failure");
      },
    },
  );

  const missingDoc = createLiveDocStub("Item", {
    _id: "itemMissing00001",
    name: "已移除法术",
    type: "spell",
    system: { description: { value: "", chat: "" }, level: 2, school: "evo", activities: {} },
    flags: {
      neptunium: {
        schemaVersion: 1,
        snapshotId: "2026-01",
        key: "spell|official|phb|deleted-spell",
        prop: "spell",
        source: "PHB",
        rulesEdition: "2014",
        library: "official",
        pairingStatus: "matched",
        englishName: "Deleted Spell",
        chineseName: "已移除法术",
        conversionHash: "old",
        textLanguage: "zh",
        automationSource: "english-structured",
        degraded: false,
        degradationReasons: [],
      },
    },
  });

  // Truesight identifies this world spell; its UUID is absent from toObject().
  const unclaimedFireball = createLiveDocStub("Item", {
    _id: "legacyFireball01",
    name: "Fireball",
    type: "spell",
    img: "icons/magic/fire/fireball-red.webp",
    system: {
      level: 3,
      school: "evo",
      source: { book: "PHB", rules: "2014" },
      description: { value: "<p>Legacy English Fireball</p>", chat: "" },
      activities: {},
    },
    effects: [],
    flags: {},
  });

  // Multiple virtual peers in one projected group must never be resolved by a name/book tie-breaker.
  const ambiguousShield = createLiveDocStub("Item", {
    _id: "legacyAmbig00001",
    name: "Shield",
    type: "spell",
    system: { level: 1, school: "abj", source: { book: "", rules: "" }, description: { value: "", chat: "" } },
    flags: {},
  });

  // Actor-owned embedded spell
  const ownedSpell = createLiveDocStub(
    "Item",
    makeSpellDoc({ _id: "pcFireball000001", name: "角色卡旧火球" }),
    { parentActorUuid: "Actor.pcWizard00000001" },
  );
  const pcActor = createLiveDocStub(
    "Actor",
    { _id: "pcWizard00000001", name: "甘道夫", type: "character", system: {}, flags: {} },
    { liveItems: [ownedSpell] },
  );

  let isGM = true;
  const service = createWorldRefreshService({
    importer,
    getSettings: () => settings,
    getUser: () => ({ isGM }),
    getWorldCollections: () => ({
      items: [claimedFireball, claimedShield, missingDoc, unclaimedFireball, ambiguousShield],
      actors: [pcActor],
      tables: [],
      journal: [],
    }),
  });

  // 1. Default scan (claimed world docs only)
  const basicScan = await service.scanWorldUpdates();
  assert.equal(basicScan.snapshotId, "2026-04");
  assert.equal(basicScan.scannedCount, 3);
  assert.equal(basicScan.counts["missing-in-snapshot"], 1);
  assert.equal(basicScan.entries.find(e => e.uuid === "Item.itemMissing00001")?.status, "missing-in-snapshot");

  // 2. Extended scan with actor items + unclaimed legacy matching
  const fullScan = await service.scanWorldUpdates({ includeActorItems: true, includeUnclaimed: true });
  assert.equal(fullScan.scannedCount, 6);
  const legacyHit = fullScan.entries.find(e => e.uuid === "Item.legacyFireball01");
  assert.ok(legacyHit);
  assert.equal(legacyHit.claimed, false);
  assert.equal(legacyHit.key, "spell|official|phb|fireball");
  assert.ok(legacyHit.status === "text-changed" || legacyHit.status === "multiple-changed");

  const ambigHit = fullScan.entries.find(e => e.uuid === "Item.legacyAmbig00001");
  assert.ok(ambigHit);
  assert.equal(ambigHit.status, "unidentified");
  assert.deepEqual(ambigHit.skippedReasons, ["multiple-neptunium-members"]);
  assert.equal(legacyHit.identifiedBy, "truesight");

  const ownedHit = fullScan.entries.find(e => e.uuid === "Actor.pcWizard00000001.Item.pcFireball000001");
  assert.ok(ownedHit);
  assert.equal(ownedHit.parentActorName, "甘道夫");

  // 3. Non-GM cannot apply world updates
  isGM = false;
  await assert.rejects(
    () => service.applyWorldUpdates({ uuids: ["Item.itemFireball0001"], mode: "text" }),
    /GmOnly/,
  );
  isGM = true;

  // 4. Batch apply with per-document error isolation (doc #2 fails, docs #1 & #3 & unclaimed still succeed!)
  const firstRun = await service.applyWorldUpdates({
    uuids: [
      "Item.itemFireball0001",
      "Item.itemShield000001",
      "Actor.pcWizard00000001.Item.pcFireball000001",
      "Item.legacyFireball01",
      "Item.itemMissing00001",
      "Item.legacyAmbig00001",
    ],
    mode: "text",
    includeUnclaimed: true,
  });

  assert.equal(firstRun.updated.length, 3);
  assert.equal(firstRun.failed.length, 1);
  assert.equal(firstRun.failed[0].uuid, "Item.itemShield000001");
  assert.match(firstRun.failed[0].error ?? "", /Simulated transient write failure/);
  assert.equal(firstRun.skipped.length, 2);

  assert.equal(claimedFireball.name, "火球术");
  assert.equal(ownedSpell.name, "火球术");
  // A partial refresh does not claim the source of unadopted dimensions.
  assert.equal(unclaimedFireball.name, "火球术");
  assert.equal(unclaimedFireball._data.img, "icons/magic/fire/fireball-red.webp");
  assert.equal(unclaimedFireball.flags.neptunium, undefined);

  // Recheck the live projection on apply, not the previous scan result. Never fall back to Fireball's exact name/book.
  for (const [projection, reason] of [
    [catalogFixture([[unclaimedFireball.uuid, "2014", "Item.other"]]), "no-neptunium-member"],
    [catalogFixture([]), "not-grouped"], [catalogFixture([], "not-ready"), "truesight-not-ready"],
    [null, "truesight-unavailable"], [{ getStatus() { throw Error("broken"); } }, "truesight-failed"],
  ]) {
    const previous = catalog;
    catalog = projection;
    const before = unclaimedFireball.toObject();
    const row = (await service.scanWorldUpdates({ includeUnclaimed: true })).entries.find(e => e.uuid === unclaimedFireball.uuid);
    assert.equal(row.status, "unidentified");
    assert.deepEqual(row.skippedReasons, [reason]);
    const denied = await service.applyWorldUpdates({ includeUnclaimed: true, uuids: [unclaimedFireball.uuid], mode: "full" });
    assert.deepEqual(denied.skipped[0].skippedReasons, [reason]);
    assert.deepEqual(unclaimedFireball.toObject(), before);
    catalog = previous;
  }
  const claim = await service.applyWorldUpdates({ includeUnclaimed: true, uuids: [unclaimedFireball.uuid], mode: "full" });
  assert.equal(claim.updated.length, 1);
  assert.equal(unclaimedFireball.flags.neptunium.key, spellIndex[0].key);
  assert.equal(unclaimedFireball._data.img, "icons/magic/fire/fireball-red.webp");
  assert.equal(unclaimedFireball.flags.neptunium.appliedVisuals, undefined, "do not stamp a preserved custom image as delivered");

  // 5. Idempotent re-run after transient error resolves: only doc #2 updates; already-updated docs skip cleanly!
  failSecondDoc = false;
  const secondRun = await service.applyWorldUpdates({
    uuids: [
      "Item.itemFireball0001",
      "Item.itemShield000001",
      "Actor.pcWizard00000001.Item.pcFireball000001",
    ],
    mode: "text",
  });

  assert.equal(secondRun.updated.length, 1);
  assert.equal(secondRun.updated[0].uuid, "Item.itemShield000001");
  assert.equal(claimedShield.name, "护盾术");
  assert.equal(secondRun.skipped.length, 2);
  assert.equal(secondRun.failed.length, 0);
});

test("world refresh service passes materializeDependencies=false during scan/text and true during mechanics/full", async () => {
  /** @type {Array<{ phase: string, materializeDependencies: boolean }>} */
  const calls = [];
  const baseClassDoc = {
    _id: "cls0000000000001",
    name: "战士（旧）",
    type: "class",
    img: "systems/dnd5e/icons/svg/items/class.svg",
    system: {
      identifier: "fighter",
      description: { value: "<p>旧说明</p>", chat: "" },
      levels: 3,
      hd: { denomination: "d10", spent: 1 },
      advancement: [],
    },
    effects: [],
    flags: {
      neptunium: {
        schemaVersion: 1,
        snapshotId: "2026-03",
        key: "class|official|phb|fighter",
        prop: "class",
        source: "PHB",
        rulesEdition: "2014",
        library: "official",
        pairingStatus: "matched",
        englishName: "Fighter",
        chineseName: "战士",
        conversionHash: "old",
        textLanguage: "zh",
        automationSource: "english-structured",
        degraded: false,
        degradationReasons: [],
      },
    },
  };
  const liveClass = createLiveDocStub("Item", baseClassDoc);

  let currentPhase = "scan";
  const mockImporter = {
    async resolveActiveContext() {
      return { snapshotId: "2026-04", storePath: "neptunium/snapshots" };
    },
    async loadEntityRecordForKey() {
      return { record: { identity: { key: "class|official|phb|fighter" } }, snapshotId: "2026-04" };
    },
    async prepareEntityDocument(_prop, _record, opts = {}) {
      calls.push({ phase: currentPhase, materializeDependencies: Boolean(opts.materializeDependencies) });
      const doc = structuredClone(baseClassDoc);
      doc.name = "战士";
      doc.system.description.value = "<p>新说明</p>";
      doc.system.advancement = [
        { _id: "advGrantNew00001", type: "ItemGrant", level: 1, title: "Features", configuration: { items: [{ uuid: "Item.realFeat00000001" }] } },
      ];
      doc.flags.neptunium.snapshotId = "2026-04";
      return { prop: "class", documentName: "Item", document: doc, warnings: [], degraded: false, srdReused: false, srdSourceUuid: null };
    },
  };

  const mockClient = {
    async fetchEntityIndex() {
      return [{ key: "class|official|phb|fighter", source: "PHB", rulesEdition: "2014" }];
    },
  };

  const service = createWorldRefreshService({
    importer: { ...mockImporter, resolveSnapshotEntryForDocument: createEntryCatalog({ snapshotClient: mockClient }).resolveSnapshotEntryForDocument },
    getSettings: () => ({
      activeSnapshotId: "2026-04",
      snapshotStorePath: "neptunium/snapshots",
      defaultNameMode: "zh",
      defaultDescriptionLanguage: "zh",
    }),
    getUser: () => ({ isGM: true }),
    getWorldCollections: () => ({ items: [liveClass], actors: [], tables: [], journal: [] }),
  });

  currentPhase = "scan";
  await service.scanWorldUpdates();
  currentPhase = "text";
  await service.applyWorldUpdates({ uuids: ["Item.cls0000000000001"], mode: "text" });
  currentPhase = "visual";
  await service.applyWorldUpdates({ uuids: ["Item.cls0000000000001"], mode: "visual" });
  currentPhase = "mechanics";
  await service.applyWorldUpdates({ uuids: ["Item.cls0000000000001"], mode: "mechanics" });

  assert.deepEqual(calls, [
    { phase: "scan", materializeDependencies: false },
    { phase: "text", materializeDependencies: false },
    { phase: "visual", materializeDependencies: false },
    { phase: "mechanics", materializeDependencies: true },
  ]);
  assert.equal(liveClass._data.system.levels, 3, "class levels preserved after mechanics refresh");
});

test("GM world refresh tab scans, filters modes, applies selected refresh, and stays out of reach for players", async () => {
  const restoreDom = installDomStubs({
    hooks: {
      on: () => 1,
      off: () => {},
    },
  });

  try {
    /** @type {Array<{ uuids: string[], mode: string }>} */
    const applyCalls = [];
    let scanCalls = 0;

    const worldRefreshService = {
      async scanWorldUpdates() {
        scanCalls += 1;
        return {
          snapshotId: "2026-04",
          scannedCount: 2,
          counts: {
            "up-to-date": 0,
            "text-changed": 1,
            "mechanics-changed": 0,
            "multiple-changed": 1,
            "missing-in-snapshot": 0,
            unidentified: 0, error: 0, "visual-changed": 0,
          },
          entries: [
            {
              uuid: "Item.textDoc1",
              id: "textDoc1",
              documentName: "Item",
              documentType: "spell",
              name: "火球术",
              parentActorUuid: null,
              parentActorName: null,
              prop: "spell",
              key: "spell|official|phb|fireball",
              source: "PHB",
              rulesEdition: "2014",
              existingSnapshotId: "2026-03",
              targetSnapshotId: "2026-04",
              claimed: true,
              identifiedBy: "provenance",
              status: "text-changed",
              textChanged: true,
              mechanicsChanged: false,
              visualChanged: false,
              snapshotMismatch: true,
              conversionHashMismatch: true,
              changes: [{ path: "system.description.value", category: "text", label: "description" }],
              preservedCustomizations: ["custom-portrait"],
              skippedReasons: [],
              externalTakeover: { detected: true, modules: ["chris-premades"], providers: ["chris-premades"], protectMechanics: true },
              recovery: { mode: "restore-mechanics", selection: {uuid: "Item.textDoc1", key: "k", evidence: "receipt"},
                paths: ["system.level"], differences: [{path: "system.level", before: "1", after: "2"}] },
              error: null,
            },
            {
              uuid: "Actor.mechDoc1",
              id: "mechDoc1",
              documentName: "Actor",
              documentType: "npc",
              name: "地精",
              parentActorUuid: null,
              parentActorName: null,
              prop: "monster",
              key: "monster|official|mm|goblin",
              source: "MM",
              rulesEdition: "2014",
              existingSnapshotId: "2026-03",
              targetSnapshotId: "2026-04",
              claimed: true,
              identifiedBy: "provenance",
              status: "multiple-changed",
              textChanged: false,
              mechanicsChanged: true,
              visualChanged: true,
              snapshotMismatch: true,
              conversionHashMismatch: true,
              changes: [{ path: "system.attributes.ac", category: "mechanics", label: "ac" },
                { path: "prototypeToken.texture.src", category: "visual", label: "token" }],
              preservedCustomizations: ["custom-biography"],
              skippedReasons: [],
              externalTakeover: { detected: false, modules: [], protectEnglishName: false, protectMechanics: false },
              error: null,
            },
          ],
        };
      },
      async applyWorldUpdates(opts) {
        applyCalls.push({ uuids: [...opts.uuids], mode: opts.mode, ...(opts.selection ? {selection: opts.selection} : {}) });
        return {
          snapshotId: "2026-04",
          mode: opts.mode,
          total: opts.uuids.length,
          updated: opts.uuids.map(uuid => ({
            uuid,
            name: uuid,
            documentName: "Item",
            key: "k",
            outcome: "updated",
            appliedPaths: ["system.description.value"],
            preservedCustomizations: [],
            skippedReasons: [],
            error: null,
          })),
          skipped: [],
          failed: [],
        };
      },
    };

    const snapshotClient = {
      clearCache() {},
      async fetchRegistry() {
        return {
          ok: true,
          error: null,
          registry: {
            activeSnapshotId: "2026-04",
            snapshots: [{ id: "2026-04", createdAt: "2026-04-01T00:00:00Z", contentHash: "abcdef1234567890", counts: { total: 2, spell: 1, monster: 1 } }],
          },
        };
      },
      async fetchManifest() {
        return { id: "2026-04", counts: { total: 2 } };
      },
      async fetchSourceCatalog() {
        return [];
      },
      async fetchSpellIndex() {
        return [];
      },
      async fetchSpellRecord() {
        return null;
      },
      async fetchMonsterIndex() {
        return [];
      },
      async fetchMonsterRecord() {
        return null;
      },
    };

    const importer = createSpellImporter({
      snapshotClient,
      getSettings: () => ({
        activeSnapshotId: "2026-04",
        snapshotStorePath: "neptunium/snapshots",
        defaultNameMode: "zh",
        defaultDescriptionLanguage: "zh",
        localMechanicsReuseMode: "off",
        allowPlayerBrowse: true,
      }),
      getPacks: () => [],
    });

    let isGM = true;
    const BrowserCls = createNeptuniumBrowserClass({
      snapshotClient,
      importer,
      worldRefreshService,
      getSettings: () => ({
        activeSnapshotId: "2026-04",
        snapshotStorePath: "neptunium/snapshots",
        defaultNameMode: "zh",
        defaultDescriptionLanguage: "zh",
        localMechanicsReuseMode: "off",
        allowPlayerBrowse: true,
      }),
      activateSnapshot: async () => {},
      getUser: () => ({ isGM }),
      notify: () => {},
    });

    const app = new BrowserCls({ initialTab: "worldRefresh" });
    const root = await app._renderHTML();
    await new Promise(resolve => setTimeout(resolve, 20));

    assert.equal(app.tab, "worldRefresh");
    const refreshView = findAll(root, n => hasClass(n, "np-world-refresh-view"))[0];
    assert.ok(refreshView);
    assert.equal(refreshView.hidden, false);
    assert.equal(refreshView.getAttribute("role"), "tabpanel");
    const refreshTabButton = findAll(root, n => hasClass(n, "np-tab-btn") && n.dataset.tab === "worldRefresh")[0];
    assert.equal(refreshTabButton.hidden, false);
    assert.equal(refreshTabButton.textContent, "NEPTUNIUM.Tabs.WorldRefresh");
    const snapshotsView = findAll(root, n => hasClass(n, "np-snapshots-view"))[0];
    assert.equal(findAll(snapshotsView, n => hasClass(n, "np-refresh-scan-btn")).length, 0, "the snapshots tab no longer hosts the refresh panel");

    // Click Scan
    const scanBtn = findAll(root, n => hasClass(n, "np-refresh-scan-btn"))[0];
    assert.ok(scanBtn);
    assert.equal(scanBtn.disabled, false);
    scanBtn.onclick();
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(scanCalls, 1);

    // Default mode is "text" -> only Item.textDoc1 is auto-selected; apply updates Item.textDoc1 in text mode
    const applyBtn = findAll(root, n => hasClass(n, "np-refresh-apply-btn"))[0];
    assert.equal(applyBtn.disabled, false);
    applyBtn.onclick();
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(applyCalls.length, 1);
    assert.deepEqual(applyCalls[0], { uuids: ["Item.textDoc1"], mode: "text" });

    // Switch mode to "full" -> selects both text & mechanics changed entries
    const modeSelect = findAll(root, n => hasClass(n, "np-refresh-mode-select"))[0];
    assert.equal(modeSelect.getAttribute("aria-label"), "NEPTUNIUM.WorldRefresh.ModeLabel");
    assert.equal(findAll(root, n => n.tagName === "OPTION" && n.value === "visual").length > 0, true);
    assert.equal(findAll(root, n => hasClass(n, "np-refresh-visual")).length, 1);
    modeSelect.value = "visual";
    modeSelect.onchange();
    applyBtn.onclick();
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.deepEqual(applyCalls[1], { uuids: ["Actor.mechDoc1"], mode: "visual" });
    modeSelect.value = "full";
    modeSelect.onchange();
    applyBtn.onclick();
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(applyCalls.length, 3);
    assert.deepEqual(applyCalls[2], { uuids: ["Item.textDoc1", "Actor.mechDoc1"], mode: "full" });

    // Even Full → Select all does not authorize recovery. Only the adjacent, initially unchecked control can.
    findAll(root, n => hasClass(n, "np-refresh-select-all"))[0].onclick();
    const action = findAll(root, n => hasClass(n, "np-refresh-recovery"))[0];
    assert.ok(findAll(action, n => n.tagName === "LI" && n.textContent.includes("1 → 2")).length);
    const confirm = findAll(action, n => n.tagName === "INPUT")[0];
    const single = findAll(action, n => n.tagName === "BUTTON")[0];
    assert.equal(confirm.checked, false);
    assert.equal(single.disabled, true);
    single.onclick();
    assert.equal(applyCalls.length, 3);
    confirm.checked = true;
    confirm.onchange();
    assert.equal(single.disabled, false);
    single.onclick();
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.deepEqual(applyCalls[3], {uuids: ["Item.textDoc1"], mode: "restore-mechanics",
      selection: {uuid: "Item.textDoc1", key: "k", evidence: "receipt"}});
    assert.equal(confirm.checked, false);

    // A player cannot reach the tab: the button is hidden and requests for it open the Spells tab
    isGM = false;
    const playerApp = new BrowserCls({ initialTab: "worldRefresh" });
    assert.equal(playerApp.tab, "spells");
    const playerRoot = await playerApp._renderHTML();
    await new Promise(resolve => setTimeout(resolve, 20));
    const playerTabButton = findAll(playerRoot, n => hasClass(n, "np-tab-btn") && n.dataset.tab === "worldRefresh")[0];
    assert.equal(playerTabButton.hidden, true);
    const playerView = findAll(playerRoot, n => hasClass(n, "np-world-refresh-view"))[0];
    assert.equal(playerView.hidden, true);
    assert.equal(findAll(playerView, n => hasClass(n, "np-refresh-row")).length, 0, "nothing renders for a player");
    await playerApp.navigate({ tab: "worldRefresh" });
    assert.equal(playerApp.tab, "spells");
    assert.equal(playerView.hidden, true);
  } finally {
    restoreDom();
  }
});

test("regression: Foundry V13 HTMLField unescaped quotes do not trigger false text diffs", () => {
  // 1. Spell / embedded spell description: `"啪"` vs `&quot;啪&quot;`
  const existingSpell = makeSpellDoc();
  existingSpell.system.description.value = '<p>伴随着轻微的"啪"一声，目标消失在半位面。</p>';
  const targetSpell = makeSpellDoc();
  targetSpell.system.description.value = "<p>伴随着轻微的&quot;啪&quot;一声，目标消失在半位面。</p>";

  const spellCmp = compareWorldDocumentWithTarget("Item", existingSpell, targetSpell);
  assert.equal(spellCmp.status, "up-to-date");
  assert.equal(spellCmp.textChanged, false);
  const spellPlan = buildWorldDocumentRefreshPlan("Item", existingSpell, targetSpell, "text");
  assert.equal(spellPlan.hasChanges, false);

  // 2. RollTable result description: `'创造食物和水'` vs `&#39;创造食物和水&#39;` / `&#x27;` / `&apos;`
  const existingTable = {
    _id: "tblHtml000000001",
    name: "有益显现",
    img: "icons/svg/d20-grey.svg",
    description: '<p>说明"引用"</p>',
    formula: "1d4",
    replacement: true,
    displayRoll: true,
    results: [
      { _id: "res1", type: "text", name: "施放'创造食物和水'。", description: "<p>施放'创造食物和水'与'净化饮食'。</p>", range: [1, 4], weight: 1, drawn: false },
    ],
    flags: { neptunium: { schemaVersion: 1, snapshotId: "m7-snap-a", key: "table|aitfr-avt|beneficial manifestations", prop: "table", source: "AitFR-AVT", rulesEdition: "2014", library: "official", pairingStatus: "bilingual", englishName: "Beneficial Manifestations", chineseName: "有益显现", conversionHash: "t1", textLanguage: "zh", automationSource: "english-structured", degraded: false, degradationReasons: [] } },
  };
  const targetTable = structuredClone(existingTable);
  targetTable.description = "<p>说明&quot;引用&quot;</p>";
  targetTable.results[0].name = "施放&#39;创造食物和水&#x27;。";
  targetTable.results[0].description = "<p>施放&#39;创造食物和水&#39;与&apos;净化饮食&apos;。</p>";

  const tblCmp = compareWorldDocumentWithTarget("RollTable", existingTable, targetTable);
  assert.equal(tblCmp.status, "up-to-date");
  assert.equal(buildWorldDocumentRefreshPlan("RollTable", existingTable, targetTable, "text").hasChanges, false);

  // 3. Real quote/content edits still diff accurately
  targetTable.results[0].description = "<p>施放&quot;创造食物和水&quot;与&apos;净化饮食&apos;。</p>";
  assert.equal(compareWorldDocumentWithTarget("RollTable", existingTable, targetTable).status, "text-changed");
});

test("regression: dnd5e 5.3.3 schema-stripped fields (equipment requirements, weapon critical.allow, NPC identifier/details.spellLevel/spells.pact.max) stay up-to-date and never mutate pact.override", () => {
  // 1. Equipment item (`+1 Bloodwell Vial`): dnd5e 5.3.3 strips `system.requirements` on non-feat items
  const targetEquip = {
    _id: "eqBloodwell00001",
    name: "+1 血源瓶",
    type: "equipment",
    img: "icons/consumables/potions/bottle-bulb-corked-red.webp",
    system: {
      identifier: "bloodwell-vial-1",
      description: { value: "<p>需术士同调。</p>", chat: "" },
      requirements: "由术士",
      rarity: "uncommon",
      attunement: "required",
      activities: {},
    },
    effects: [],
    flags: { neptunium: { schemaVersion: 1, snapshotId: "m7-snap-a", key: "item|tce|+1 bloodwell vial", prop: "item", source: "TCE", rulesEdition: "2014", library: "official", pairingStatus: "bilingual", englishName: "+1 Bloodwell Vial", chineseName: "+1 血源瓶", conversionHash: "e1", textLanguage: "zh", automationSource: "english-structured", degraded: false, degradationReasons: [] } },
  };
  const persistedEquip = structuredClone(targetEquip);
  delete persistedEquip.system.requirements;

  assert.equal(compareWorldDocumentWithTarget("Item", persistedEquip, targetEquip).status, "up-to-date");
  assert.equal(buildWorldDocumentRefreshPlan("Item", persistedEquip, targetEquip, "mechanics").hasChanges, false);

  // Contrast: `feat` items DO persist `system.requirements` and detect changes
  const persistedFeat = structuredClone(persistedEquip);
  persistedFeat.type = "feat";
  persistedFeat.system.requirements = "Fighter 2";
  const targetFeat = structuredClone(persistedFeat);
  targetFeat.system.requirements = "Fighter 3";
  assert.equal(compareWorldDocumentWithTarget("Item", persistedFeat, targetFeat).status, "mechanics-changed");

  // 2. Weapon (`Vicious +1 Longsword`): dnd5e 5.3.3 strips `damage.critical.allow` inside AttackActivity
  const targetWeapon = {
    _id: "wpnVicious000001",
    name: "凶恶+1长剑",
    type: "weapon",
    img: "icons/weapons/swords/sword-broad.webp",
    system: {
      identifier: "vicious-1-longsword",
      description: { value: "<p>暴击额外造成 2d6。</p>", chat: "" },
      activities: {
        atkAct0000000001: {
          _id: "atkAct0000000001",
          type: "attack",
          sort: 100000,
          name: "",
          activation: { type: "action", value: 1, condition: "", override: false },
          attack: { ability: "", bonus: "", flat: false, type: { value: "melee", classification: "weapon" }, critical: { threshold: null } },
          damage: { critical: { allow: true, bonus: "" }, includeBase: true, parts: [] },
        },
      },
    },
    effects: [],
    flags: { neptunium: { schemaVersion: 1, snapshotId: "m7-snap-a", key: "item|ai|vicious +1 longsword", prop: "item", source: "AI", rulesEdition: "2014", library: "official", pairingStatus: "bilingual", englishName: "Vicious +1 Longsword", chineseName: "凶恶+1长剑", conversionHash: "w1", textLanguage: "zh", automationSource: "english-structured", degraded: false, degradationReasons: [] } },
  };
  const persistedWeapon = structuredClone(targetWeapon);
  delete persistedWeapon.system.activities.atkAct0000000001.damage.critical.allow;

  assert.equal(compareWorldDocumentWithTarget("Item", persistedWeapon, targetWeapon).status, "up-to-date");
  assert.equal(buildWorldDocumentRefreshPlan("Item", persistedWeapon, targetWeapon, "mechanics").hasChanges, false);

  // 3. NPC (`Abjurer Wizard`): dnd5e 5.3.3 strips `identifier`, `details.spellLevel`, and derived `spells.pact.max`
  const targetNpc = {
    _id: "npcAbjurer000001",
    name: "防护师",
    type: "npc",
    img: "icons/svg/mystery-man.svg",
    prototypeToken: { name: "防护师", width: 1, height: 1, texture: { src: "icons/svg/mystery-man.svg" }, actorLink: false, disposition: -1 },
    system: {
      identifier: "abjurer-wizard",
      source: { book: "MPMM", page: "259", rules: "2014", revision: 1 },
      abilities: { int: { value: 18, proficient: 1, bonuses: { save: "" } } },
      skills: {},
      attributes: {
        ac: { flat: 12, calc: "default" },
        hp: { value: 84, max: 84, temp: 0, formula: "13d8 + 26" },
        init: { ability: "", bonus: "" },
        movement: { walk: 30, units: "ft" },
        senses: { units: "ft" },
        spellcasting: "int",
        spell: { level: 13 },
      },
      details: {
        type: { value: "humanoid", subtype: "", custom: "" },
        alignment: "任意阵营",
        cr: 9,
        spellLevel: 13,
        biography: { value: "", public: "" },
      },
      traits: { size: "med", di: { value: [], custom: "", bypasses: [] }, dr: { value: [], custom: "", bypasses: [] }, dv: { value: [], custom: "", bypasses: [] }, ci: { value: [], custom: "" }, languages: { value: ["common"], custom: "" } },
      resources: { legact: { value: 0, max: 0 }, legres: { value: 0, max: 0 }, lair: { value: false, initiative: null } },
      spells: {
        spell1: { value: 4, max: 4, override: 4 },
        spell2: { value: 0, override: null },
        pact: { value: 0, max: 0, override: null },
        spell0: { value: 0 },
      },
    },
    items: [],
    effects: [],
    flags: { neptunium: { schemaVersion: 1, snapshotId: "m7-snap-a", key: "monster|mpmm|abjurer wizard", prop: "monster", source: "MPMM", rulesEdition: "2014", library: "official", pairingStatus: "bilingual", englishName: "Abjurer Wizard", chineseName: "防护师", conversionHash: "m1", textLanguage: "zh", automationSource: "english-structured", degraded: false, degradationReasons: [] } },
  };
  const persistedNpc = structuredClone(targetNpc);
  delete persistedNpc.system.identifier;
  delete persistedNpc.system.details.spellLevel;
  persistedNpc.system.spells = {
    spell1: { value: 4, override: 4 },
    spell2: { value: 0, override: null },
    pact: { value: 0, override: null },
  };

  assert.equal(compareWorldDocumentWithTarget("Actor", persistedNpc, targetNpc).status, "up-to-date");
  const npcMechPlan = buildWorldDocumentRefreshPlan("Actor", persistedNpc, targetNpc, "mechanics");
  assert.equal(npcMechPlan.hasChanges, false);
  assert.equal(npcMechPlan.documentUpdate["system.spells.pact.override"], undefined);

  // Real spell slot cap change (e.g. spell1 override 4 -> 5 while 1 slot spent) updates override & preserves spent slot
  const upgradedNpc = structuredClone(targetNpc);
  upgradedNpc.system.spells.spell1 = { value: 5, max: 5, override: 5 };
  persistedNpc.system.spells.spell1 = { value: 3, override: 4 };
  const slotPlan = buildWorldDocumentRefreshPlan("Actor", persistedNpc, upgradedNpc, "mechanics");
  assert.equal(slotPlan.hasChanges, true);
  assert.equal(slotPlan.documentUpdate["system.spells.spell1.override"], 5);
  assert.equal(slotPlan.documentUpdate["system.spells.spell1.value"], 3, "spent slot count preserved when cap increases");
  assert.equal(slotPlan.documentUpdate["system.spells.pact.override"], undefined, "pact.override remains untouched null");
});

test("regression: NPC embedded item ActiveEffect changes propagate through embeddedItemEffectsOps and apply idempotently", async () => {
  const initialEmbeddedAction = {
    _id: "npcActPoison0001",
    name: "剧毒啃咬",
    type: "weapon",
    img: "icons/creatures/abilities/fangs-teeth-bite.webp",
    system: {
      identifier: "poison-bite",
      description: { value: "<p>附带中毒状态。</p>", chat: "" },
      activities: {},
    },
    effects: [
      { _id: "effOld0000000001", name: "Stale Effect", disabled: false, transfer: false, changes: [], statuses: ["prone"] },
      { _id: "effKeep000000001", name: "Poisoned", disabled: false, transfer: false, changes: [{ key: "foo", mode: 2, value: "1" }], statuses: ["poisoned"] },
    ],
  };

  const liveEmbeddedAction = createLiveDocStub("Item", initialEmbeddedAction, {
    parentActorUuid: "Actor.npcSpider0000001",
  });

  const initialActorData = {
    _id: "npcSpider0000001",
    name: "巨型毒蛛",
    type: "npc",
    img: "icons/svg/mystery-man.svg",
    prototypeToken: { name: "巨型毒蛛", width: 1, height: 1, texture: { src: "icons/svg/mystery-man.svg" }, actorLink: false, disposition: -1 },
    system: {
      source: { book: "MM", page: "328", rules: "2014", revision: 1 },
      abilities: { str: { value: 14, proficient: 0, bonuses: { save: "" } } },
      skills: {},
      attributes: { ac: { flat: 14, calc: "natural" }, hp: { value: 26, max: 26, temp: 0, formula: "4d10 + 4" }, init: { ability: "", bonus: "" }, movement: { walk: 30, units: "ft" }, senses: { units: "ft" }, spellcasting: "", spell: { level: 0 } },
      details: { type: { value: "beast", subtype: "", custom: "" }, alignment: "无阵营", cr: 1, biography: { value: "", public: "" } },
      traits: { size: "lg", di: { value: [], custom: "", bypasses: [] }, dr: { value: [], custom: "", bypasses: [] }, dv: { value: [], custom: "", bypasses: [] }, ci: { value: [], custom: "" }, languages: { value: [], custom: "" } },
      resources: { legact: { value: 0, max: 0 }, legres: { value: 0, max: 0 }, lair: { value: false, initiative: null } },
      spells: {},
    },
    items: [initialEmbeddedAction],
    effects: [],
    flags: { neptunium: { schemaVersion: 1, snapshotId: "2026-03", key: "monster|mm|giant spider", prop: "monster", source: "MM", rulesEdition: "2014", library: "official", pairingStatus: "bilingual", englishName: "Giant Spider", chineseName: "巨型毒蛛", conversionHash: "sp1", textLanguage: "zh", automationSource: "english-structured", degraded: false, degradationReasons: [] } },
  };

  const liveActor = createLiveDocStub("Actor", initialActorData, {
    liveItems: [liveEmbeddedAction],
  });
  // Keep Actor.toObject().items synced with liveEmbeddedAction's mutated data (just like Foundry V13)
  const origToObject = liveActor.toObject.bind(liveActor);
  liveActor.toObject = () => {
    const obj = origToObject();
    obj.items = [liveEmbeddedAction.toObject()];
    return obj;
  };

  const targetActor = structuredClone(initialActorData);
  targetActor.flags.neptunium.snapshotId = "2026-04";
  targetActor.items[0].effects = [
    { _id: "effKeep000000001", name: "Poisoned", disabled: false, transfer: false, changes: [{ key: "foo", mode: 2, value: "2" }], statuses: ["poisoned"] },
    { _id: "effNew0000000001", name: "Paralyzed", disabled: false, transfer: false, changes: [], statuses: ["paralyzed"] },
  ];

  // 1. Domain plan exposes `embeddedItemEffectsOps` cleanly
  const plan = buildWorldDocumentRefreshPlan("Actor", liveActor.toObject(), targetActor, "mechanics");
  assert.equal(plan.hasChanges, true);
  assert.ok(plan.embeddedItemEffectsOps?.npcActPoison0001);
  assert.deepEqual(plan.embeddedItemEffectsOps.npcActPoison0001.deleteIds, ["effOld0000000001"]);
  assert.equal(plan.embeddedItemEffectsOps.npcActPoison0001.update.length, 1);
  assert.equal(plan.embeddedItemEffectsOps.npcActPoison0001.create.length, 1);

  // 2. Runtime service applies embedded item ActiveEffect ops onto the live embedded Item & second pass is 100% idempotent
  const service = createWorldRefreshService({
    importer: /** @type {any} */ ({
      resolveSnapshotEntryForDocument: createEntryCatalog({ snapshotClient: { async fetchMonsterIndex() {
        return [{ key: "monster|mm|giant spider", source: "MM", rulesEdition: "2014" }];
      } } }).resolveSnapshotEntryForDocument,
      async resolveActiveContext() {
        return { snapshotId: "2026-04", storePath: "neptunium/snapshots" };
      },
      async loadMonsterRecordForKey() {
        return { record: { identity: { key: "monster|mm|giant spider" } }, snapshotId: "2026-04" };
      },
      async prepareMonsterDocument() {
        return { document: structuredClone(targetActor), spellReferences: [], warnings: [], degraded: false, srdReused: false, srdSourceUuid: null };
      },
    }),
    getSettings: () => ({
      activeSnapshotId: "2026-04",
      snapshotStorePath: "neptunium/snapshots",
      defaultNameMode: "zh",
      defaultDescriptionLanguage: "zh",
    }),
    getUser: () => ({ isGM: true }),
    getWorldCollections: () => ({ items: [], actors: [liveActor], tables: [], journal: [] }),
  });

  const firstApply = await service.applyWorldUpdates({ uuids: ["Actor.npcSpider0000001"], mode: "mechanics" });
  assert.equal(firstApply.updated.length, 1);
  assert.equal(firstApply.failed.length, 0);
  assert.deepEqual(
    liveEmbeddedAction._data.effects.map(e => e._id).sort(),
    ["effKeep000000001", "effNew0000000001"],
  );
  assert.equal(liveEmbeddedAction._data.effects.find(e => e._id === "effKeep000000001").changes[0].value, "2");

  const rescan = await service.scanWorldUpdates();
  assert.equal(rescan.entries[0].status, "up-to-date");
  const secondApply = await service.applyWorldUpdates({ uuids: ["Actor.npcSpider0000001"], mode: "mechanics" });
  assert.equal(secondApply.updated.length, 0);
  assert.equal(secondApply.skipped.length, 1);
});

test("Stage 3 domain refresh protects top-level system mechanics under CPR/GPS takeover", () => {
  const existingCpr = makeSpellDoc({
    name: "Fireball",
    flags: {
      ...makeSpellDoc().flags,
      "chris-premades": { info: { source: "chris-premades", version: "1.5.49", rules: "legacy" } },
      "gambits-premades": { gpsUuid: "gps-fb-1" },
    },
  });
  existingCpr.system.activation = { type: "special", value: 1, condition: "CPR hook" };
  existingCpr.system.range = { value: "300", units: "ft", special: "" };
  existingCpr.system.duration = { value: "1", units: "minute", special: "" };
  existingCpr.system.target = {
    template: { count: "", contiguous: false, type: "cylinder", size: "40", width: "", height: "", units: "ft" },
    affects: { count: "3", type: "creature", choice: true, special: "" },
  };
  existingCpr.system.uses = { spent: 0, max: "2", recovery: [{ period: "lr", type: "recoverAll" }] };
  existingCpr.system.properties = ["vocal"];

  const targetUpdated = makeSpellDoc({ name: "火球术" });
  targetUpdated.system.description.value = "<p>新版中文描述。</p>";
  targetUpdated.flags.neptunium.snapshotId = "2026-05";

  const mechPlan = buildWorldDocumentRefreshPlan("Item", existingCpr, targetUpdated, "mechanics");
  assert.equal(mechPlan.hasChanges, false, "External takeover must protect top-level system.*, uses, activities, and effects");
  assert.equal(mechPlan.documentUpdate["system.activation"], undefined);
  assert.equal(mechPlan.documentUpdate["system.range"], undefined);
  assert.equal(mechPlan.documentUpdate["system.duration"], undefined);
  assert.equal(mechPlan.documentUpdate["system.target"], undefined);
  assert.equal(mechPlan.documentUpdate["system.uses"], undefined);
  assert.equal(mechPlan.documentUpdate["system.properties"], undefined);
  assert.ok(mechPlan.skippedReasons.includes("external-automation-protected:chris-premades"));
  assert.ok(mechPlan.skippedReasons.includes("external-automation-protected:gambits-premades"));

  const fullPlan = buildWorldDocumentRefreshPlan("Item", existingCpr, targetUpdated, "full");
  assert.equal(fullPlan.documentUpdate.name, undefined);
  assert.equal(fullPlan.documentUpdate["system.description.value"], "<p>新版中文描述。</p>");
  assert.equal(fullPlan.documentUpdate["system.range"], undefined);
  assert.equal(fullPlan.documentUpdate["system.uses"], undefined);

});

test("world refresh service passes neptuniumSkipExternalHandover when creating embedded Actor items", async () => {
  const existingActorDoc = {
    id: "act0000000000001",
    uuid: "Actor.act0000000000001",
    documentName: "Actor",
    name: "邪教徒",
    type: "npc",
    img: "icons/svg/mystery-man.svg",
    prototypeToken: { name: "邪教徒", texture: { src: "icons/svg/mystery-man.svg" } },
    system: { details: { biography: { value: "" } }, attributes: { hp: { value: 9, max: 9 } }, resources: {} },
    items: [],
    effects: [],
    flags: {
      neptunium: {
        schemaVersion: 1,
        snapshotId: "2026-04",
        key: "monster|mm|cultist",
        prop: "monster",
        source: "MM",
        rulesEdition: "2014",
        library: "official",
        pairingStatus: "bilingual",
        englishName: "Cultist",
        chineseName: "邪教徒",
        conversionHash: "old-hash",
        textLanguage: "zh",
        automationSource: "english-structured",
        degraded: false,
        degradationReasons: [],
      },
    },
  };

  /** @type {Array<{ embeddedName: string, ctx: Record<string, unknown> }>} */
  const embeddedCreateCalls = [];
  const liveActor = {
    ...existingActorDoc,
    toObject: () => structuredClone(existingActorDoc),
    async update() {},
    async createEmbeddedDocuments(embeddedName, _data, ctx = {}) {
      embeddedCreateCalls.push({ embeddedName, ctx });
      return [];
    },
  };

  const service = createWorldRefreshService({
    importer: /** @type {any} */ ({
      resolveSnapshotEntryForDocument: createEntryCatalog({ snapshotClient: { async fetchMonsterIndex() {
        return [{ key: "monster|mm|cultist", source: "MM", rulesEdition: "2014" }];
      } } }).resolveSnapshotEntryForDocument,
      async resolveActiveContext() {
        return { snapshotId: "2026-05", storePath: "neptunium/snapshots" };
      },
      async loadMonsterRecordForKey() {
        return { record: { identity: { key: "monster|mm|cultist" } }, snapshotId: "2026-05" };
      },
      async prepareMonsterDocument() {
        const doc = structuredClone(existingActorDoc);
        doc.flags.neptunium.snapshotId = "2026-05";
        doc.flags.neptunium.conversionHash = "new-hash";
        doc.items = [{ _id: "scimitar00000001", name: "弯刀", type: "weapon", system: {}, effects: [], flags: {} }];
        return { document: doc, spellReferences: [] };
      },
    }),
    getSettings: () => ({
      activeSnapshotId: "2026-05",
      snapshotStorePath: "neptunium/snapshots",
      defaultNameMode: "zh",
      defaultDescriptionLanguage: "zh",
    }),
    getUser: () => ({ isGM: true }),
    getWorldCollections: () => ({ items: [], actors: [liveActor], tables: [], journal: [] }),
  });

  const summary = await service.applyWorldUpdates({ uuids: ["Actor.act0000000000001"], mode: "mechanics" });
  assert.equal(summary.updated.length, 1);
  const itemCreateCall = embeddedCreateCalls.find(c => c.embeddedName === "Item");
  assert.ok(itemCreateCall);
  assert.equal(itemCreateCall.ctx.keepId, true);
  assert.equal(itemCreateCall.ctx.neptuniumSkipExternalHandover, true);
});

test("refresh recomposes from the same members as import: book replaces SRD, visuals are independent, target never donates", async () => {
  const snapshotId = "current";
  const identity = { key: "spell|xphb|signal", prop: "spell", source: "XPHB", rulesEdition: "2024",
    library: "official", englishName: "Signal", chineseName: "信号" };
  const record = makeSpellRecordFromShorthand({
    id: identity.key,
    source: identity.source,
    rulesEdition: identity.rulesEdition,
    library: identity.library,
    englishName: identity.englishName,
    chineseName: identity.chineseName,
    pairingStatus: "bilingual",
    english: { name: "Signal", source: "XPHB", level: 1, school: "V", entries: ["Send a signal."] },
    chinese: { name: "信号", source: "XPHB", entries: ["发出一道信号。"] },
  });
  const snapshotClient = {
    async fetchSpellIndex() { return [{ ...identity, bucket: "00" }]; },
    async fetchSpellRecord() { return record; },
  };
  const settings = { activeSnapshotId: snapshotId, snapshotStorePath: "store", defaultNameMode: "zh",
    defaultDescriptionLanguage: "zh", localMechanicsReuseMode: "all" };
  const img = { srd: "modules/dnd5e/srd.webp", book: "modules/book/signal.webp", gm: "worlds/test/gm.webp" };
  const donor = (collection, id) => ({
    collection, documentName: "Item", metadata: { label: id }, uuid: `Compendium.${collection}.Item.${id}`,
    async getDocument() { return { type: "spell", img: img[id],
      system: { source: { rules: "2024" }, activities: { [id]: { _id: id, type: "utility" } } } }; },
  });
  const srd = donor("dnd5e.spells24", "srd");
  const book = donor("dnd-players-handbook.spells", "book");
  let packs = [srd];
  const uuid = "Item.signal";
  let projection = catalogFixture([[identity.key, "2024", srd.uuid, uuid]]);
  const items = [];
  const importer = createSpellImporter({
    snapshotClient, getSettings: () => settings, getPacks: () => packs, getTruesightCatalog: () => projection,
    getItems: () => items, canCreateWorldItem: () => true, createItem: async data => data,
  });
  const initial = (await importer.prepareSpellDocument(record, { nameMode: "en", descriptionLanguage: "en" })).document;
  initial.flags.neptunium.snapshotId = "prior";
  initial.flags.neptunium.chineseName = "旧快照译名";
  const live = createLiveDocStub("Item", { _id: "signal", ...initial });
  items.push(live);
  assert.equal(live.flags.neptunium.automationSource, "srd-reuse");
  assert.equal(live.flags.neptunium.appliedVisuals.img.path, img.srd);
  await live.update({ img: img.gm });

  const service = createWorldRefreshService({ importer, getSettings: () => settings,
    getUser: () => ({ isGM: true }), getWorldCollections: () => ({ items }) });
  const scan = async () => (await service.scanWorldUpdates()).entries[0];
  const apply = mode => service.applyWorldUpdates({ uuids: [uuid], mode });
  // A self-only group must not turn the GM's custom art into the new baseline.
  projection = catalogFixture([[identity.key, "2024", uuid]]);
  const self = await scan();
  assert.equal(self.provenance.visual.source, "base");
  assert.equal(self.provenance.existingWorldUuid, null);
  assert.ok(self.preservedCustomizations.includes("custom-portrait"));

  packs = [srd, book];
  projection = catalogFixture([[identity.key, "2024", srd.uuid, book.uuid, uuid]]);
  const row = await scan();
  assert.equal(row.provenance.mechanics.uuid, book.uuid);
  assert.equal(row.visualChanged, false);
  assert.deepEqual(row.changes.find(c => c.sourceChange).sourceChange, {
    from: { source: "srd-reuse", detail: "srd" }, to: { source: "official-book", detail: "book" },
  });
  assert.equal((await apply("mechanics")).updated.length, 1);
  assert.equal(live.name, initial.name);
  assert.deepEqual(live._data.system.description, initial.system.description);
  assert.equal(live._data.img, img.gm);
  assert.equal(live.flags.neptunium.appliedVisuals.img.path, img.srd);
  assert.equal(live.flags.neptunium.textLanguage, "en");
  assert.equal(live.flags.neptunium.chineseName, "旧快照译名");
  assert.equal(live.flags.neptunium.automationSource, "official-book");
  assert.deepEqual(Object.keys(live._data.system.activities), ["book"]);

  // The donor's art can change again. Restoring the last delivered image opts the slot back into tracking.
  await live.update({ img: img.srd });
  const before = live.toObject();
  assert.equal((await apply("visual")).updated.length, 1);
  assert.equal(live._data.img, img.book);
  assert.equal(live.flags.neptunium.appliedVisuals.img.uuid, book.uuid);
  assert.deepEqual(live._data.system, before.system);
  assert.equal(live.name, before.name);
  const { appliedVisuals: _oldArt, ...oldCredits } = before.flags.neptunium;
  const { appliedVisuals: _newArt, ...newCredits } = live.flags.neptunium;
  assert.deepEqual(newCredits, oldCredits);
  assert.equal(newCredits.snapshotId, "prior");
  assert.equal((await apply("visual")).updated.length, 0);
  assert.equal((await apply("full")).updated.length, 1);

  const preview = await importer.prepareSpellDocument(record);
  const imported = await importer.importSpellData(preview.document);
  for (const field of ["name", "system", "effects", "img"]) assert.deepEqual(live._data[field], imported[field]);
  assert.deepEqual(live.flags.neptunium, imported.flags.neptunium);
  assert.equal((await scan()).status, "up-to-date");
  assert.equal((await apply("full")).updated.length, 0);

  // Source attribution is itself a mechanical diff, even when the next source has identical activities.
  projection = catalogFixture([[identity.key, "2024", srd.uuid, uuid]]);
  srd.getDocument = async () => ({ type: "spell", img: img.book, system: { source: { rules: "2024" }, activities: before.system.activities } });
  const sameFields = await scan();
  assert.deepEqual(sameFields.changes.filter(c => c.category === "mechanics").map(c => c.path), ["flags.neptunium.automationSource"]);
  assert.equal((await apply("mechanics")).updated.length, 1);
  assert.equal(live.flags.neptunium.srdSourceUuid, srd.uuid);
  projection = catalogFixture([]);
  assert.equal((await apply("mechanics")).updated.length, 1);
  for (const field of ["srdSourceUuid", "sourcePackId", "sourcePackLabel"]) assert.ok(!live.flags.neptunium[field]);
});

test("visual refresh tracks portrait, token and embedded icon separately; provider takeover only accepts text, even on Actors", () => {
  const stamp = path => ({ path, source: "base", uuid: null, recipeId: null });
  const npc = makeSpellDoc({ name: "狼", type: "npc", system: { details: {}, abilities: { dex: { value: 10 } } } });
  const flags = npc.flags.neptunium;
  flags.prop = "monster";
  npc.img = "worlds/test/custom.webp";
  npc.prototypeToken = { texture: { src: "modules/art/old-token.webp" }, name: "GM token name" };
  flags.appliedVisuals = { img: stamp("modules/art/old-portrait.webp"), token: stamp(npc.prototypeToken.texture.src) };
  npc.items = [{ _id: "bite", type: "feat", name: "咬击", img: "modules/art/bite.webp", system: {},
    flags: { neptunium: { section: "action", englishName: "Bite", appliedVisuals: { img: stamp("modules/art/bite.webp") } } } }];
  const target = structuredClone(npc);
  target.img = "modules/art/portrait.webp";
  target.prototypeToken.texture.src = "modules/art/token.webp";
  target.flags.neptunium.appliedVisuals = { img: stamp(target.img), token: stamp(target.prototypeToken.texture.src) };
  target.items[0].img = "modules/art/new-bite.webp";
  target.items[0].flags.neptunium.appliedVisuals.img = stamp(target.items[0].img);
  const cmp = compareWorldDocumentWithTarget("Actor", npc, target);
  assert.equal(cmp.status, "visual-changed");
  const plan = buildWorldDocumentRefreshPlan("Actor", npc, target, "visual");
  assert.equal(plan.documentUpdate.img, undefined);
  assert.equal(plan.documentUpdate["prototypeToken.texture.src"], target.prototypeToken.texture.src);
  assert.equal(plan.documentUpdate["prototypeToken.name"], undefined);
  assert.equal(plan.embeddedItemOps.update[0].img, target.items[0].img);
  assert.ok(plan.preservedCustomizations.includes("custom-portrait"));
  npc.prototypeToken.texture.src = "icons/svg/eye.svg"; // Even a placeholder can be a deliberate GM edit.
  const custom = buildWorldDocumentRefreshPlan("Actor", npc, target, "visual");
  assert.equal(custom.documentUpdate["prototypeToken.texture.src"], undefined);
  assert.ok(custom.preservedCustomizations.includes("custom-token"));

  npc.flags["gambits-premades"] = { gpsUuid: "wolf" };
  target.system.details.biography = { value: "新传记" };
  target.system.abilities.dex.value = 18;
  target.items[0].system.activities = { bite: { _id: "bite", type: "attack" } };
  target.items.push({ _id: "new", type: "feat", name: "New" });
  for (const mode of ["mechanics", "visual", "full"]) {
    const blocked = buildWorldDocumentRefreshPlan("Actor", npc, target, mode);
    assert.deepEqual(blocked.embeddedItemOps, { create: [], update: [], deleteIds: [] });
    assert.deepEqual(blocked.appliedPaths, mode === "full" ? ["system.details.biography.value"] : []);
    assert.equal(blocked.hasChanges, mode === "full");
  }
  const protectedDiff = compareWorldDocumentWithTarget("Actor", npc, target);
  assert.equal(protectedDiff.status, "text-changed");
  assert.equal(protectedDiff.visualChanged, false);
  const ownedItem = createLiveDocStub("Item", npc.items[0], { parentActorUuid: "Actor.wolf" });
  ownedItem.parent = npc; // The UI can also select this embedded Item independently of its Actor.
  assert.equal(detectExternalAutomationTakeover(ownedItem).protectMechanics, true);
  assert.equal(buildWorldDocumentRefreshPlan("Item", ownedItem, target.items[0], "full").hasChanges, false);
  assert.equal(compareWorldDocumentWithTarget("Item", ownedItem, target.items[0]).status, "up-to-date");
});

test("mechanics refresh keeps an applied advancement even if the new source removed it", () => {
  const item = makeSpellDoc({ type: "class" });
  const chosen = { _id: "choice", type: "ItemChoice", level: 2, value: { added: { spell: "Item.original" } } };
  item.system.advancement = [chosen, { _id: "unused", type: "Trait", level: 3, value: {} }];
  const target = structuredClone(item);
  target.system.advancement = [];
  const plan = buildWorldDocumentRefreshPlan("Item", item, target, "mechanics");
  assert.deepEqual(plan.documentUpdate["system.advancement"], [chosen]);
  applyFoundryPatch(item, plan.documentUpdate);
  assert.equal(buildWorldDocumentRefreshPlan("Item", item, target, "mechanics").hasChanges, false);
});

test("apply does not replay recognition or customization captured before asynchronous composition", async () => {
  const doc = createLiveDocStub("Item", makeSpellDoc({ name: "旧文本", flags: {} }));
  const target = makeSpellDoc({ name: "新文本", img: "icons/art/new.webp" });
  const origin = target.flags.neptunium;
  const virtual = buildVirtualCompendiumUuid("spell", origin.key);
  let projection = catalogFixture([[doc.uuid, "2014", virtual]]);
  const resolved = createEntryCatalog({
    snapshotClient: { fetchSpellIndex: async () => [origin] },
    getTruesightCatalog: () => projection, lookupVirtualEntry: () => origin,
  }).resolveSnapshotEntryForDocument;
  let onPrepare = () => { projection = catalogFixture([]); };
  const svc = createWorldRefreshService({
    importer: { resolveActiveContext: async () => ({ snapshotId: "new", storePath: "store" }),
      resolveSnapshotEntryForDocument: resolved, loadRecordForKey: async () => ({ record: {} }),
      async prepareSpellDocument() { await onPrepare(); return { document: target }; } },
    getSettings: () => ({ defaultNameMode: "zh", defaultDescriptionLanguage: "zh" }),
    getWorldCollections: () => ({ items: [doc] }), getUser: () => ({ isGM: true }),
  });
  const refresh = () => svc.applyWorldUpdates({ uuids: [doc.uuid], includeUnclaimed: true, mode: "full" });
  assert.deepEqual((await refresh()).skipped[0].skippedReasons, ["not-grouped"]);
  assert.equal(doc.flags.neptunium, undefined);
  projection = catalogFixture([[doc.uuid, "2014", virtual]]);
  await doc.update({ img: "icons/svg/eye.svg" });
  onPrepare = () => doc.update({ img: "worlds/gm/edited-during-load.webp" });
  const result = await refresh();
  assert.equal(result.updated.length, 1);
  assert.ok(result.updated[0].preservedCustomizations.includes("custom-portrait"));
  assert.equal(doc.name, "新文本");
  assert.equal(doc._data.img, "worlds/gm/edited-during-load.webp");
});

async function recoveryFixture() {
  const settings = { activeSnapshotId: "now", snapshotStorePath: "store", defaultNameMode: "zh",
    defaultDescriptionLanguage: "zh", localMechanicsReuseMode: "all" };
  const identity = { key: "spell|phb|signal", prop: "spell", source: "PHB", rulesEdition: "2014",
    library: "official", englishName: "Signal", chineseName: "信号" };
  const record = makeSpellRecordFromShorthand({
    id: identity.key,
    source: identity.source,
    rulesEdition: identity.rulesEdition,
    library: identity.library,
    englishName: identity.englishName,
    chineseName: identity.chineseName,
    pairingStatus: "bilingual",
    english: { name: "Signal", source: "PHB", level: 1, school: "V", entries: ["Send a signal."] },
    chinese: { name: "信号", source: "PHB", entries: ["发出信号。"] },
  });
  const book = { collection: "dnd-players-handbook.spells", documentName: "Item", metadata: { label: "Book" },
    async getDocument() { return { type: "spell", img: "modules/book/signal.webp", system: { source: { rules: "2014" },
      activities: { use: { _id: "use", type: "utility", effects: [{_id: "glow"}] } } },
      effects: [{_id: "glow", name: "Light", changes: [{key: "system.attributes", value: "2"}]}] }; } };
  const probes = [], writes = [], items = [], actors = [];
  const deps = { getSettings: () => settings, getWorldCollections: () => ({ items, actors }), getUser: () => ({isGM: true}) };
  const importer = createSpellImporter({ ...deps, snapshotClient: { async fetchSpellIndex() { return [{...identity, bucket: "00"}]; },
    async fetchSpellRecord() { return record; } }, getPacks: () => [book], getItems: () => items,
    getTruesightCatalog: () => catalogFixture([[identity.key, "2014", "Compendium.dnd-players-handbook.spells.Item.book"]]),
    canCreateWorldItem: () => true, createItem: async data => data,
    externalHandover: { probeExternalAutomations() { probes.push("probe"); throw Error("unexpected probe"); },
      applyPreferredExternalAutomation() { probes.push("apply"); throw Error("unexpected handover"); } } });
  const native = await importer.prepareSpellDocument(record, { externalAutomation: "excluded" });
  const imported = await importer.importSpellData(native.document, "world", {externalHandover: native.provenance.externalHandover});
  assert.equal(native.provenance.mechanics.source, "official-book");
  function add(source, id, embedded = false) {
    const data = structuredClone(imported);
    Object.assign(data, {_id: id, name: "GM 名称", img: "worlds/table/custom.webp"});
    data.system.source.custom = "original book note";
    data.flags.neptunium.snapshotId = "original";
    data.flags.neptunium.gmMetadata = "retain";
    data.flags["chris-premades"] = { info: {source, version: "1.2", rules: "legacy"}, config: { sound: false } };
    if (source === "chris-premades") Object.assign(data.flags["chris-premades"], {macros: {item: ["signal"]},
      activityIdentifiers: {use: "old"}, hiddenActivities: ["use"], spellActivities: ["use"], castActivities: ["use"]});
    if (source === "gambits-premades") {
      data.flags["gambits-premades"] = { gpsUuid: "gps-identifier" };
      data.flags["chris-premades"].customConfig = [{value:"playAnimation"}];
    }
    data.flags["midi-qol"] = {onUseMacroName: "provider callback"};
    data.flags.dae = {macro: {command: "provider"}, sheetPreference: "keep"};
    data.flags.world = { gmNotes: "keep this note" };
    Object.assign(data.system, {description: {value: "GM 正文", chat: "private"}, level: 7, identifier: "external-signal",
      advancement: [{_id: "oldGrant", type: "ItemGrant", level: 1, value: {added: {owned: "Actor.pc.Item.owned"}}}]});
    data.system.activities.use.providerOnly = true;
    data.system.activities.extra = {_id: "extra", type: "utility"};
    data.effects = [{...data.effects[0], providerOnly: true}, {_id: "foreign", name: "Provider aura"}];
    const doc = createLiveDocStub("Item", data, {parentActorUuid: embedded ? "Actor.pc" : null,
      onUpdate: patch => writes.push(patch)});
    if (embedded) actors.push(createLiveDocStub("Actor", {_id: "pc", type: "character"}, {liveItems: [doc]}));
    else items.push(doc);
    return doc;
  }
  const service = createWorldRefreshService({importer, ...deps});
  const scan = async () => (await service.scanWorldUpdates({includeActorItems: true, onlyChanged: true})).entries;
  const apply = row => service.applyWorldUpdates({uuids: [row.uuid], mode: row.recovery.mode, selection: row.recovery.selection});
  return {add, imported, probes, writes, items, importer, deps, service, scan, apply};
}

test("CPR, GPS (owned Item) and MISC restore the same rules as excluded import, only with separate consent", async () => {
  const {add, imported, probes, writes, service, scan, apply} = await recoveryFixture();
  const providers = ["chris-premades", "gambits-premades", "midi-item-showcase-community"];
  const docs = providers.map((s,i) => add(s, "test"+i, i === 1));
  for (const mode of ["mechanics", "full"]) {
    const summary = await service.applyWorldUpdates({uuids: docs.map(d => d.uuid), mode});
    assert.equal(summary.failed.length, 0);
    for (const doc of docs) {
      assert.equal(doc._data.system.level, 7);
      assert.ok(doc._data.system.activities.extra);
      assert.ok(doc._data.effects[1]);
      assert.ok(doc.flags["chris-premades"].info.source);
    }
  }
  // Ordinary full may update text by consent; restore must not, even if text differs from today's snapshot.
  for (const doc of docs) await doc.update({name: "GM 名称", "system.description.value": "GM 正文"});
  const rows = await scan();
  assert.ok(rows.find(r => r.uuid === docs[1].uuid).parentActorUuid);
  for (const [i,doc] of docs.entries()) {
    const before = doc.toObject(), row = rows.find(r => r.uuid === doc.uuid);
    assert.equal(row.recovery.mode, "restore-mechanics");
    assert.deepEqual(row.externalTakeover.providers, [providers[i]]);
    assert.equal(row.provenance.externalHandover.status, "applied");
    assert.equal(row.delivery.appliedExternalSource, providers[i]);
    assert.ok(row.recovery.paths.includes("system.activities"));
    assert.ok(row.recovery.differences.some(d => d.path === "system.level" && d.before === "7" && d.after === "1"));
    const n = writes.length;
    const result = await apply(row);
    assert.equal(result.updated.length, 1, JSON.stringify(result));
    assert.equal(writes.length, n+1, "one atomic document update");
    assert.ok(Array.isArray(writes.at(-1).effects), "the server must see the literal embedded hierarchy key to persist effects");
    assert.ok(!("==effects" in writes.at(-1)));
    assert.equal(result.updated[0].delivery.externalHandoverStatus, "not-applicable");
    assert.equal(result.updated[0].provenance.externalHandover.appliedSource, undefined);
    const after = doc.toObject();
    for (const key of ["activities", "identifier", "level", "range", "properties"]) assert.deepEqual(after.system[key], imported.system[key]);
    assert.deepEqual(after.effects, imported.effects);
    for (const key of ["description", "advancement", "source"]) assert.deepEqual(after.system[key], before.system[key]);
    for (const key of ["img","name"]) assert.equal(after[key], before[key]);
    assert.deepEqual(after.flags.neptunium, before.flags.neptunium);
    assert.deepEqual(after.flags.world, before.flags.world);
    assert.deepEqual(after.flags["chris-premades"], {info: {}, config: {sound: false},
      ...(i === 1 ? {customConfig: [{value:"playAnimation"}]} : {})});
    assert.equal(after.flags["gambits-premades"]?.gpsUuid, undefined);
    assert.equal(after.flags["midi-qol"], undefined);
    assert.deepEqual(after.flags.dae, {sheetPreference: "keep"});
    assert.equal(detectExternalAutomationTakeover(doc).detected, false);
    assert.equal((await apply(row)).skipped[0].skippedReasons[0], "identity-changed");
  }
  assert.deepEqual(probes, []);
});

test("legacy Medkit receipts are visible without recognition; a single confirmed cleanup never adopts or changes rules", async () => {
  const {add, service, scan, apply, importer, deps, writes} = await recoveryFixture();
  const doc = add("neptunium","legacy");
  delete doc._data.flags.neptunium;
  doc._data.flags["chris-premades"].macros = {item:["keep-my-macro"]};
  const original = doc.toObject(), row = (await scan())[0];
  assert.equal(row.claimed, false);
  assert.equal(row.status, "unidentified");
  assert.equal(row.externalTakeover.legacyMedkitSource, true);
  assert.equal(row.recovery.mode, "clear-legacy-source");
  assert.deepEqual(row.recovery.paths, ["source","version","rules"].map(k => "flags.chris-premades.info."+k));
  for (const mode of ["mechanics","full"]) await service.applyWorldUpdates({uuids:[doc.uuid],mode});
  await assert.rejects(service.applyWorldUpdates({uuids:[doc.uuid], mode:row.recovery.mode}), /OneDocument/);
  await assert.rejects(service.applyWorldUpdates({uuids:[doc.uuid,"Item.other"], ...row.recovery}), /OneDocument/);
  await assert.rejects(createWorldRefreshService({importer,...deps,getUser:()=>({isGM:false})})
    .applyWorldUpdates({uuids:[doc.uuid], ...row.recovery}), /GmOnly/);
  assert.equal(writes.length, 0);
  const result = await apply(row);
  assert.equal(result.updated.length, 1, JSON.stringify(result));
  const expected = structuredClone(original);
  expected.flags["chris-premades"].info = {};
  assert.deepEqual(doc.toObject(), expected);
  assert.equal((await scan())[0].externalTakeover.legacyMedkitSource, false);
});

test("confirmed recovery rechecks the provider receipt and live snapshot identity after asynchronous assembly", async () => {
  const {add, service, scan, apply, importer, writes} = await recoveryFixture();
  const doc = add("gambits-premades","stale");
  const row = (await scan())[0];
  doc._data.flags["gambits-premades"].gpsUuid = "different-id";
  assert.deepEqual((await apply(row)).skipped[0].skippedReasons, ["identity-changed"]);
  const next = (await scan())[0];
  const prepare = importer.prepareSpellDocument;
  importer.prepareSpellDocument = async (...args) => {
    const prepared = await prepare(...args);
    doc._data.flags.neptunium.key = "spell|phb|changed-while-preparing";
    return prepared;
  };
  assert.deepEqual((await apply(next)).skipped[0].skippedReasons, ["identity-changed"]);
  assert.equal(writes.length, 0);
  const unmarked = add("midi-item-showcase-community","not-recognized");
  delete unmarked.flags.neptunium;
  const r = (await service.scanWorldUpdates()).entries.find(e => e.uuid === unmarked.uuid);
  assert.equal(r.status, "unidentified");
  assert.deepEqual(r.externalTakeover.providers, ["midi-item-showcase-community"]);
  assert.equal(r.recovery, null);
});

test("explicit recovery distinguishes direct MISC macro bindings from preferences or inherited NPC protection", () => {
  const item = makeSpellDoc(), target = structuredClone(item);
  item.flags["midi-qol"] = { onUseMacroName: "[postActiveEffects]function.MISC.macros.spells.crownOfStars" };
  target.flags.neptunium.automationSource = "recipe";
  target.flags.world = {rules: {cmd: "native"}};
  item.flags.world = {rules: {cmd: "external"}, notes: "private"};
  item.system.notes = "GM only";
  target.system.notes = "";
  const owner = detectExternalAutomationTakeover(item);
  assert.deepEqual(owner.providers, ["midi-item-showcase-community"]);
  const plan = buildWorldRecoveryPlan("Item", item, target, "restore-mechanics");
  applyFoundryPatch(item, plan.update, plan.options);
  assert.equal(item.flags["midi-qol"], undefined);
  assert.deepEqual(item.flags.world, {rules: {cmd: "native"}, notes: "private"});
  assert.equal(item.system.notes, "GM only");
  const actor = {type: "npc", flags: {"chris-premades": {info: {identifier: "GM lookup name"}}}};
  assert.equal(worldRecoveryMode("Actor", detectExternalAutomationTakeover(actor)), null);
  const owned = {...item, documentName: "Item", parent: actor};
  assert.equal(detectExternalAutomationTakeover(owned).protectMechanics, true);
  assert.deepEqual(buildWorldRecoveryPlan("Item", owned, target, "restore-mechanics").update, {});
});

test("restoring one NPC never updates its embedded Items, biography, wounded HP, art or receipt-free notes", () => {
  const existing = {_id:"actor", type:"npc", name:"GM", img:"my-art", prototypeToken:{name:"Token"}, flags:{
    "chris-premades": {info:{source:"chris-premades",version:"1"}}, world: {notes: "keep"}},
    system:{details:{biography:{value:"notes",public:"my story"}}, abilities:{dex:{value:14, providerOnly:1}},
      attributes:{hp:{value:3,max:7,temp:4}}}, effects:[{_id:"old"}], items:[{_id:"child",name:"keep"}]};
  const target = {type:"npc",name:"Replacement",system:{details:{biography:{value:"replace?"}},abilities:{dex:{value:14}},
    attributes:{hp:{value:12,max:12,temp:0}}}, effects:[{_id:"new"}], items:[{_id:"other"}]};
  const plan = buildWorldRecoveryPlan("Actor", existing, target, "restore-mechanics");
  applyFoundryPatch(existing, plan.update, plan.options);
  assert.deepEqual(existing.system.abilities, target.system.abilities, "even matching abilities lose provider-only keys");
  assert.deepEqual(existing.system.details.biography, {value:"notes",public:"my story"});
  assert.deepEqual(existing.items,[{_id:"child",name:"keep"}]);
  assert.deepEqual(existing.effects,target.effects);
  assert.deepEqual([existing.name,existing.img,existing.prototypeToken.name], ["GM","my-art","Token"]);
  assert.equal(existing.system.attributes.hp.value,3);
  assert.equal(existing.system.attributes.hp.temp,4);
  assert.equal(existing.system.attributes.hp.max,12);
  assert.equal(existing.flags.world.notes,"keep");
  assert.equal(existing.flags["chris-premades"].info.source,undefined);
});

test("restoring a class preserves applied growth IDs/choices even if the new advancement mapping has a different ID", () => {
  const current = makeSpellDoc({type:"class"}), target = structuredClone(current);
  current.flags["gambits-premades"] = {gpsUuid:"class-key"};
  const choice = {type:"ItemChoice",title:"Training",level:2, configuration:{identifier:"train"}};
  current.system.levels = 5;
  current.system.advancement = {owned:{...choice,_id:"owned",value:{added:{doc:"Actor.pc.Item.grant"}},old:true},
    orphan:{_id:"orphan",type:"Trait",title:"Languages",value:{chosen:["Elvish"]}}, unused:{_id:"unused",type:"ItemGrant",value:{}}};
  target.system.levels = 1;
  target.system.advancement = {newId:{...choice,_id:"newId",value:{},configuration:{identifier:"train",choices:2}}};
  const expected = structuredClone(current.system.advancement);
  const plan = buildWorldRecoveryPlan("Item",current,target,"restore-mechanics");
  applyFoundryPatch(current, plan.update, plan.options);
  assert.deepEqual(current.system.advancement, {owned:{...target.system.advancement.newId,_id:"owned",value:expected.owned.value},orphan:expected.orphan});
  assert.equal(current.system.levels,5);
  assert.ok(plan.preserved.includes("applied-advancement"));
});

test("legacy cleanup on an identified Item reports fresh delivery without changing or adopting mechanics; stale stores cannot write", async () => {
  const {add, scan, apply, deps} = await recoveryFixture();
  const doc = add("neptunium","old-recipe"), before = doc.toObject();
  const row = (await scan())[0];
  assert.equal(row.delivery.externalHandoverStatus, "legacy-source");
  assert.equal(row.provenance.externalHandover.appliedSource, "neptunium");
  deps.getSettings().snapshotStorePath = "other-store-with-the-same-snapshot-id";
  assert.deepEqual((await apply(row)).skipped[0].skippedReasons, ["identity-changed"]);
  assert.deepEqual(doc.toObject(),before);
  const result = await apply((await scan())[0]);
  assert.equal(result.updated.length,1);
  assert.equal(result.updated[0].delivery.externalHandoverStatus,"not-applicable");
  assert.deepEqual(doc.toObject().system,before.system);
  assert.deepEqual(doc.flags.neptunium,before.flags.neptunium);
});
