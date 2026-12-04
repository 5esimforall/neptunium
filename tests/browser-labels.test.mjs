import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { createNeptuniumBrowserClass } from "../module/scripts/runtime/browser-app.mjs";
import { createDnd5eLabelResolver } from "../module/scripts/runtime/dnd5e-labels.mjs";
import { findAll, hasClass, installDomStubs } from "./helpers/dom-stub.mjs";

const CN = JSON.parse(readFileSync(new URL("../module/lang/cn.json", import.meta.url), "utf8"));
const EN = JSON.parse(readFileSync(new URL("../module/lang/en.json", import.meta.url), "utf8"));

/** Post-`preLocalize` shape of the `CONFIG.DND5E` tables Neptunium reads (string and object entries mixed). */
function makeDnd5eConfig() {
  return {
    activityActivationTypes: { action: { label: "动作" }, bonus: { label: "附赠动作" } },
    abilityActivationTypes: { special: "特殊" },
    movementUnits: { ft: { label: "英尺", abbreviation: "尺" } },
    distanceUnits: { ft: "英尺", self: "自身", touch: "触及" },
    timePeriods: { hour: "小时", inst: "立即" },
    itemProperties: { vocal: { label: "言语" }, somatic: { label: "姿势" }, material: { label: "材料" } },
    movementTypes: { walk: { label: "速度" }, fly: { label: "飞行" } },
    senses: { darkvision: "黑暗视觉", tremorsense: "DND5E.SenseTremorsense" },
    damageTypes: { fire: { label: "火焰" } },
    conditionTypes: { poisoned: { name: "中毒" } },
    languages: {
      standard: { label: "标准语言", children: { common: "通用语" } },
      exotic: { label: "稀有语言", children: { primordial: { label: "原初语", children: { ignan: "火族语" } } } },
    },
    skills: { prc: { label: "察觉" } },
    abilities: { str: { label: "力量", abbreviation: "力" }, dex: { label: "敏捷", abbreviation: "敏" } },
    itemRarity: { uncommon: "非普通", veryRare: "极珍稀" },
    weightUnits: { lb: { label: "磅", abbreviation: "磅" } },
    currencies: { gp: { label: "金币", abbreviation: "金" } },
    consumableTypes: { potion: { label: "药水" }, ammo: { label: "弹药", subtypes: { arrow: "箭" } } },
    weaponTypes: { martialM: "军用近战" },
    spellSchools: { evo: { label: "塑能" }, abj: { label: "防护" } },
  };
}

/** Localize against the shipped `cn.json` plus a few Foundry core keys. */
function localizeCn(key) {
  const core = { "DOCUMENT.Item": "物品", "TYPES.Item.weapon": "武器", "TYPES.Item.consumable": "消耗品" };
  return CN[key] ?? core[key] ?? key;
}

function formatCn(key, data = {}) {
  return localizeCn(key).replace(/\{(\w+)\}/g, (match, name) => (name in data ? String(data[name]) : match));
}

function formatEn(key, data = {}) {
  return (EN[key] ?? key).replace(/\{(\w+)\}/g, (match, name) => (name in data ? String(data[name]) : match));
}

test("dnd5e label resolver reads string, label, name and nested entries from CONFIG.DND5E", () => {
  const labels = createDnd5eLabelResolver({ getConfig: makeDnd5eConfig, localize: localizeCn });

  assert.equal(labels.activationType("action"), "动作");
  assert.equal(labels.activationType("special"), "特殊", "falls back to abilityActivationTypes");
  assert.equal(labels.distanceUnit("ft"), "尺", "movement units prefer the abbreviation");
  assert.equal(labels.distanceUnit("self"), "自身");
  assert.equal(labels.timeUnit("hour"), "小时");
  assert.equal(labels.itemProperty("somatic"), "姿势");
  assert.equal(labels.movementType("walk"), "速度");
  assert.equal(labels.sense("darkvision"), "黑暗视觉");
  assert.equal(labels.damageType("fire"), "火焰");
  assert.equal(labels.condition("poisoned"), "中毒", "conditionTypes use `name`");
  assert.equal(labels.language("common"), "通用语");
  assert.equal(labels.language("primordial"), "原初语");
  assert.equal(labels.language("ignan"), "火族语", "nested language children resolve");
  assert.equal(labels.skill("prc"), "察觉");
  assert.equal(labels.abilityAbbreviation("str"), "力");
  assert.equal(labels.weightUnit("lb"), "磅");
  assert.equal(labels.currency("gp"), "金");
  assert.equal(labels.rarity("uncommon"), "非普通");
  assert.equal(labels.rarity("very rare"), "极珍稀", "5etools rarity maps onto the dnd5e key");
  assert.equal(labels.rarity("veryRare"), "极珍稀");
  assert.equal(labels.rarity("unknown (magic)"), "未知（魔法）", "rarities absent from dnd5e use Neptunium keys");
  assert.equal(labels.rarity("none"), "非魔法");
  assert.equal(labels.documentName("Item"), "物品");
  assert.equal(labels.itemType("weapon"), "武器");
  assert.equal(labels.itemTypeValue("weapon", "martialM"), "军用近战");
  assert.equal(labels.itemTypeValue("consumable", "potion"), "药水");
  assert.equal(labels.itemSubtype("consumable", "ammo", "arrow"), "箭");
  assert.equal(labels.spellSchool("V"), "塑能", "5etools school codes map onto dnd5e keys");
  assert.equal(labels.spellSchool("abj"), "防护", "dnd5e school keys resolve directly");
  assert.equal(labels.spellSchool("P"), "灵能", "Psionic has no dnd5e school and uses the Neptunium label");
});

test("dnd5e label resolver falls back to raw keys for missing tables, entries and translations", () => {
  const labels = createDnd5eLabelResolver({ getConfig: makeDnd5eConfig, localize: key => key });

  assert.equal(labels.activationType("mystery"), "mystery");
  assert.equal(labels.activationType(""), "");
  assert.equal(labels.activationType(undefined), "");
  assert.equal(labels.distanceUnit("league"), "league");
  assert.equal(labels.timeUnit("decade"), "decade");
  assert.equal(labels.language("klingon"), "klingon");
  assert.equal(labels.sense("tremorsense"), "tremorsense", "untranslated i18n keys are rejected");
  assert.equal(labels.rarity("legendary"), "legendary", "dnd5e rarity missing from the table");
  assert.equal(labels.rarity("unknown (magic)"), "unknown (magic)", "Neptunium rarity key without translation");
  assert.equal(labels.rarity("mythic"), "mythic");
  assert.equal(labels.documentName("Scene"), "Scene");
  assert.equal(labels.itemType("spaceship"), "spaceship");
  assert.equal(labels.itemTypeValue("container", "chest"), "chest", "Item types without a value table keep the value");
  assert.equal(labels.itemTypeValue("weapon", ""), "");
  assert.equal(labels.itemSubtype("consumable", "ammo", "bolt"), "bolt");
  assert.equal(labels.itemSubtype("consumable", "potion", "elixir"), "elixir");
  assert.equal(labels.spellSchool("N"), "N", "school missing from the table keeps the raw code");
  assert.equal(labels.spellSchool("P"), "P", "Neptunium school key without translation");
  assert.equal(labels.spellSchool(""), "");

  const bare = createDnd5eLabelResolver({ getConfig: () => undefined, localize: key => key });
  assert.equal(bare.activationType("action"), "action");
  assert.equal(bare.distanceUnit("ft"), "ft");
  assert.equal(bare.rarity("very rare"), "very rare");
  assert.equal(bare.language("common"), "common");
  assert.equal(bare.itemSubtype("consumable", "ammo", "arrow"), "arrow");

  const defaults = createDnd5eLabelResolver();
  assert.equal(defaults.condition("poisoned"), "poisoned", "default deps tolerate missing Foundry globals");
});

function makeFlags(key, prop) {
  return {
    schemaVersion: 1,
    snapshotId: "snap-labels",
    key,
    prop,
    source: "XPHB",
    rulesEdition: "2024",
    library: "official",
    pairingStatus: "bilingual",
    englishName: "",
    chineseName: "",
    conversionHash: "h",
    textLanguage: "zh",
    automationSource: "english-structured",
    degraded: false,
    degradationReasons: [],
  };
}

function makeHarness({
  lang = "cn",
  spellActivities = {},
  monsterUses = { max: "", recovery: [{ period: "recharge", formula: "5" }] },
  spellDescription = "<p>火焰爆发。</p>",
  enrichHtml = null,
  extraSpellEntries = [],
  sourceCatalog = [],
} = {}) {
  const spellEntry = {
    key: "spell|xphb|fireball", bucket: "00", source: "XPHB", rulesEdition: "2024", library: "official",
    pairingStatus: "bilingual", englishName: "Fireball", chineseName: "火球术", level: 3, school: "V",
    ritual: false, concentration: false, hasSideData: false,
  };
  const monsterEntry = {
    key: "monster|xmm|red dragon", bucket: "00", source: "XMM", rulesEdition: "2024", library: "official",
    pairingStatus: "bilingual", englishName: "Red Dragon", chineseName: "红龙", cr: "17", crNumeric: 17,
    type: "dragon", size: "H", hasSpellcasting: false, hasLegendary: true, hasSideData: false,
  };
  const itemEntries = [
    { key: "item|xdmg|potion of healing", prop: "item", bucket: "00", source: "XDMG", rulesEdition: "2024", library: "official", pairingStatus: "bilingual", englishName: "Potion of Healing", chineseName: "治疗药水", itemType: "P|XDMG", rarity: "uncommon", hasSideData: false },
    { key: "item|brew|spell catalyst", prop: "item", bucket: "00", source: "BREW", rulesEdition: "2014", library: "third-party", pairingStatus: "zh-only", englishName: "", chineseName: "法术催化剂", itemType: "SPELLCATA", rarity: "unknown (magic)", hasSideData: false },
  ];

  const spellDoc = {
    name: "火球术",
    type: "spell",
    img: "icons/fireball.webp",
    system: {
      identifier: "fireball",
      description: { value: spellDescription, chat: "" },
      source: { book: "XPHB", page: "241", rules: "2024" },
      level: 3,
      school: "evo",
      activation: { type: "action", value: 1, condition: "" },
      duration: { value: "24", units: "hour", special: "" },
      range: { value: "60", units: "ft", special: "" },
      properties: ["vocal", "somatic", "material"],
      materials: { value: "一小撮硫磺", consumed: false, cost: 0, supply: 0 },
      activities: spellActivities,
    },
    effects: [],
    flags: { neptunium: makeFlags(spellEntry.key, "spell") },
  };

  const monsterDoc = {
    name: "红龙",
    type: "npc",
    img: "icons/dragon.webp",
    system: {
      source: { book: "XMM", page: "1", rules: "2024" },
      abilities: {
        str: { value: 27, proficient: 1, bonuses: { save: "", check: "" } },
        dex: { value: 10, proficient: 0, bonuses: { save: "", check: "" } },
        con: { value: 25, proficient: 0, bonuses: { save: "", check: "" } },
        int: { value: 16, proficient: 0, bonuses: { save: "", check: "" } },
        wis: { value: 13, proficient: 0, bonuses: { save: "", check: "" } },
        cha: { value: 21, proficient: 0, bonuses: { save: "", check: "" } },
      },
      skills: { prc: { value: 2, bonuses: { check: "", passive: "" } } },
      attributes: {
        ac: { calc: "flat", flat: 19 },
        hp: { value: 256, max: 256, temp: 0, formula: "19d12+133" },
        movement: { walk: 40, fly: 80, units: "ft", hover: true },
        senses: { ranges: { darkvision: 120 }, units: "ft", special: "" },
      },
      details: { type: { value: "dragon", subtype: "", swarm: "", custom: "" }, alignment: "", cr: 17, biography: { value: "" } },
      traits: {
        size: "huge",
        di: { value: ["fire"], custom: "", bypasses: [] },
        dr: { value: [], custom: "", bypasses: [] },
        dv: { value: [], custom: "", bypasses: [] },
        ci: { value: ["poisoned"], custom: "" },
        languages: { value: ["common", "ignan"], custom: "" },
      },
      resources: { legact: { value: 3, max: 3 }, legres: { value: 0, max: 0 }, lair: { value: false, initiative: null } },
    },
    items: [{
      name: "啮咬",
      type: "weapon",
      system: {
        description: { value: "" },
        activities: {
          atk: { type: "attack", attack: { bonus: "14" } },
          save: { type: "save", save: { ability: ["dex"], dc: { formula: "21" } } },
        },
        uses: monsterUses,
      },
    }],
    effects: [],
    flags: { neptunium: makeFlags(monsterEntry.key, "monster") },
  };

  const itemDoc = {
    name: "治疗药水",
    type: "consumable",
    img: "icons/potion.webp",
    system: {
      description: { value: "<p>恢复生命。</p>" },
      source: { book: "XDMG", page: "1", rules: "2024" },
      type: { value: "potion", subtype: "" },
      rarity: "uncommon",
      price: { value: 50, denomination: "gp" },
      weight: { value: 0.5, units: "lb" },
      activities: {},
    },
    effects: [],
    flags: { neptunium: makeFlags(itemEntries[0].key, "item") },
  };

  const preview = document => ({ document, warnings: [], degraded: false, srdReused: false, srdSourceUuid: null });

  return createNeptuniumBrowserClass({
    snapshotClient: {
      clearCache() {},
      async fetchRegistry() {
        return { ok: true, storePath: "neptunium-snapshots", registry: { schemaVersion: 1, activeSnapshotId: "snap-labels", snapshots: [] } };
      },
      async fetchManifest() {
        return {
          schemaVersion: 1, id: "snap-labels", createdAt: "2026-12-04T00:00:00Z", entityTypes: ["spell", "monster", "item"],
          contentHash: "c".repeat(64), sources: {}, counts: { total: 4, bilingual: 3, enOnly: 0, zhOnly: 1, conflicts: 0, withSideData: 0 },
        };
      },
      async fetchSourceCatalog() { return sourceCatalog; },
      async fetchSpellIndex() { return [spellEntry, ...extraSpellEntries]; },
      async fetchSpellRecord() { return null; },
      async fetchMonsterIndex() { return [monsterEntry]; },
      async fetchMonsterRecord() { return null; },
      async fetchEntityIndex(_store, _snap, prop) { return prop === "item" ? itemEntries : []; },
      async fetchEntityRecord() { return null; },
    },
    importer: {
      async resolveActiveContext() { return { snapshotId: "snap-labels", storePath: "neptunium-snapshots" }; },
      async loadRecordForKey(key) { return { record: { key }, snapshotId: "snap-labels" }; },
      async prepareSpellDocument() { return preview(spellDoc); },
      listImportTargets() { return [{ id: "world", kind: "world", label: "World" }]; },
      async importSpellData() { return null; },
      async loadMonsterRecordForKey(key) { return { record: { key }, snapshotId: "snap-labels" }; },
      async prepareMonsterDocument() {
        const ref = { source: null, prepared: 1, usesMax: "", recoveryPeriod: "" };
        return {
          ...preview(monsterDoc),
          spellReferences: [
            { ...ref, englishName: "fireball", method: "innate", usesMax: "1", recoveryPeriod: "day", frequency: { kind: "uses", count: 1, per: "day" } },
            { ...ref, englishName: "mage hand", method: "atwill", prepared: 2, frequency: { kind: "atWill" } },
            { ...ref, englishName: "time stop", method: "spell", frequency: { kind: "level", level: 9 } },
          ],
        };
      },
      async describeMonsterSpellReferences(refs) {
        return refs.map(ref => (ref.englishName === "fireball"
          ? { key: "spell|xphb|fireball", englishName: "Fireball", chineseName: "火球术" }
          : null));
      },
      listMonsterImportTargets() { return [{ id: "world", kind: "world", label: "World" }]; },
      async importMonsterData() { return null; },
      async loadEntityRecordForKey(_prop, key) { return { record: { key }, snapshotId: "snap-labels" }; },
      async prepareEntityDocument(prop) { return { prop, documentName: "Item", ...preview(itemDoc) }; },
      listEntityImportTargets() { return [{ id: "world", kind: "world", label: "World" }]; },
      async importEntityData() { return null; },
    },
    getSettings: () => ({
      activeSnapshotId: "snap-labels",
      snapshotStorePath: "neptunium-snapshots",
      defaultNameMode: "zh",
      defaultDescriptionLanguage: "zh",
      localMechanicsReuseMode: "all",
      reuseLocalVisuals: true,
      allowPlayerBrowse: true,
    }),
    activateSnapshot: async () => {},
    getLang: () => lang,
    localize: lang === "cn" ? localizeCn : key => EN[key] ?? key,
    format: lang === "cn" ? formatCn : formatEn,
    getDnd5eConfig: makeDnd5eConfig,
    enrichHtml,
    notify: () => {},
  });
}

/**
 * Read a `<dl class="np-props-grid">` into a `{ term: description }` map.
 * @param {any} view
 */
function readPropsGrid(view) {
  const grid = findAll(view, n => hasClass(n, "np-props-grid"))[0];
  const nodes = grid.children.filter(c => typeof c !== "string");
  const out = {};
  for (let i = 0; i < nodes.length; i += 2) out[nodes[i].textContent] = nodes[i + 1].textContent;
  return out;
}

test("browser detail panes and filters show dnd5e labels and Neptunium fragments in the Chinese UI", async () => {
  const restore = installDomStubs();
  try {
    const BrowserCls = makeHarness();
    const app = new BrowserCls({ initialTab: "spells", initialKey: "spell|xphb|fireball" });
    const root = await app._renderHTML();

    const spellView = findAll(root, n => hasClass(n, "np-spells-view"))[0];
    const spellProps = readPropsGrid(spellView);
    assert.equal(spellProps["施法时间"], "1 动作");
    assert.equal(spellProps["施法距离"], "60 尺");
    assert.equal(spellProps["持续时间"], "24 小时");
    assert.equal(spellProps["法术成分"], "言语, 姿势, 材料 (一小撮硫磺)");

    await app.navigate({ tab: "monsters", key: "monster|xmm|red dragon" });
    const monsterView = findAll(root, n => hasClass(n, "np-monsters-view"))[0];
    const monsterProps = readPropsGrid(monsterView);
    assert.equal(monsterProps["挑战等级"], "17（熟练加值 +6）");
    assert.equal(monsterProps["速度"], "速度 40 尺, 飞行 80 尺 (悬浮)");
    assert.equal(monsterProps["感官"], "黑暗视觉 120 尺");
    assert.equal(monsterProps["豁免检定"], "力 +14");
    assert.equal(monsterProps["技能"], "察觉");
    assert.equal(monsterProps["伤害抗性/免疫/易伤"], "免疫：火焰");
    assert.equal(monsterProps["状态免疫"], "中毒");
    assert.equal(monsterProps["语言"], "通用语, 火族语");
    assert.equal(monsterProps["传奇资源"], "传奇动作 3");
    const abilityLabels = findAll(monsterView, n => hasClass(n, "np-ability-label")).map(n => n.textContent);
    assert.deepEqual(abilityLabels, ["力", "敏", "CON", "INT", "WIS", "CHA"], "abilities missing from CONFIG keep the uppercase key");
    const crPill = findAll(monsterView, n => hasClass(n, "np-pill") && n.textContent.startsWith("挑战等级"))[0];
    assert.equal(crPill?.textContent, "挑战等级 17");
    const attackSummary = findAll(monsterView, n => hasClass(n, "np-monster-item-head"))[0];
    assert.match(attackSummary.textContent, /充能 5–6 · 命中 \+14 · 敏豁免 DC 21/);
    const spellRefs = findAll(monsterView, n => hasClass(n, "np-spell-ref-list"))[0]
      .children.filter(c => typeof c !== "string").map(n => n.textContent);
    assert.deepEqual(spellRefs, ["火球术 · Fireball (每日 1 次)", "mage hand (随意)", "time stop (9 环)"],
      "matched spells show snapshot names, unmatched ones keep the reference, and frequencies are localized");

    await app.navigate({ tab: "item", key: "item|xdmg|potion of healing" });
    const compendiumView = findAll(root, n => hasClass(n, "np-compendium-view"))[0];
    const itemProps = readPropsGrid(compendiumView);
    assert.equal(itemProps["类别"], "消耗品 / 药水");
    assert.equal(itemProps["稀有度"], "非普通");
    assert.equal(itemProps["价格"], "50 金");
    assert.equal(itemProps["重量"], "0.5 磅");
    assert.ok(findAll(compendiumView, n => hasClass(n, "np-pill") && n.textContent === "物品").length === 1, "document pill uses DOCUMENT.Item");

    const options = findAll(compendiumView, n => n.tagName === "OPTION");
    const potionOpt = options.find(o => o.value === "P");
    assert.equal(potionOpt?.textContent, "药水");
    assert.equal(potionOpt?.title, "P", "translated item type codes keep the code as tooltip");
    const brewOpt = options.find(o => o.value === "SPELLCATA");
    assert.equal(brewOpt?.textContent, "SPELLCATA", "unregistered homebrew codes fall back to the raw code");
    assert.equal(brewOpt?.title, "");
    assert.equal(options.find(o => o.value === "uncommon")?.textContent, "非普通");
    assert.equal(options.find(o => o.value === "unknown (magic)")?.textContent, "未知（魔法）");

    const rowMeta = findAll(compendiumView, n => hasClass(n, "np-row-meta")).map(n => n.textContent);
    assert.ok(rowMeta.some(text => text.startsWith("非普通")), `row meta should show localized rarity: ${rowMeta.join(" | ")}`);
  } finally {
    restore();
  }
});

test("count phrases follow the UI language's plural rules", async () => {
  const restore = installDomStubs();
  try {
    const enOne = new (makeHarness({ lang: "en", monsterUses: { max: "1", recovery: [] } }))({
      initialTab: "monsters",
      initialKey: "monster|xmm|red dragon",
    });
    const enOnePills = findAll(await enOne._renderHTML(), n => hasClass(n, "np-pill-auto")).map(n => n.textContent);
    assert.ok(enOnePills.some(text => text.startsWith("1 use")), `English singular uses .one: ${enOnePills.join(" | ")}`);

    const enMany = new (makeHarness({ lang: "en", monsterUses: { max: "2", recovery: [] } }))({
      initialTab: "monsters",
      initialKey: "monster|xmm|red dragon",
    });
    const enManyPills = findAll(await enMany._renderHTML(), n => hasClass(n, "np-pill-auto")).map(n => n.textContent);
    assert.ok(enManyPills.some(text => text.startsWith("2 uses")), `English plural uses .other: ${enManyPills.join(" | ")}`);

    const cnOne = new (makeHarness({ monsterUses: { max: "1", recovery: [] } }))({
      initialTab: "monsters",
      initialKey: "monster|xmm|red dragon",
    });
    const cnPills = findAll(await cnOne._renderHTML(), n => hasClass(n, "np-pill-auto")).map(n => n.textContent);
    assert.ok(cnPills.some(text => text.startsWith("1 次")), `Chinese uses shared .other phrase: ${cnPills.join(" | ")}`);

    const enSpell = new (makeHarness({ lang: "en", spellActivities: { a1: { type: "damage" } } }))({
      initialTab: "spells",
      initialKey: "spell|xphb|fireball",
    });
    const enSummary = findAll(await enSpell._renderHTML(), n => hasClass(n, "np-delivery-summary"))[0];
    assert.ok(enSummary?.textContent.includes("Mechanics Base: English Structured Native"));
  } finally {
    restore();
  }
});

test("preview descriptions render Foundry enrichers once per loaded preview", async () => {
  const restore = installDomStubs();
  try {
    const calls = [];
    const enrichHtml = async html => {
      calls.push(html);
      return html.replace(/\[\[\/r ([^\]]+)\]\]/g, '<a class="inline-roll">$1</a>');
    };
    const BrowserCls = makeHarness({ spellDescription: "<p>造成 [[/r 8d6]] 点火焰伤害。</p>", enrichHtml });
    const app = new BrowserCls({ initialTab: "spells", initialKey: "spell|xphb|fireball" });
    const root = await app._renderHTML();
    const description = () => findAll(root, n => hasClass(n, "np-description"))[0];

    await new Promise(resolve => setTimeout(resolve, 0));
    assert.equal(description().innerHTML, '<p>造成 <a class="inline-roll">8d6</a> 点火焰伤害。</p>');

    await app.navigate({ tab: "monsters" });
    await app.navigate({ tab: "spells" });
    assert.equal(description().innerHTML, '<p>造成 <a class="inline-roll">8d6</a> 点火焰伤害。</p>',
      "re-rendering the same preview reuses the enriched HTML synchronously");
    assert.equal(calls.length, 1);
  } finally {
    restore();
  }
});

test("homebrew spell schools use the names their brew sources declare", async () => {
  const restore = installDomStubs();
  try {
    const brewSpell = (key, source, school) => ({
      key, bucket: "00", source, rulesEdition: "2014", library: "third-party", pairingStatus: "zh-only",
      englishName: "", chineseName: key, level: 1, school, ritual: false, concentration: false, hasSideData: false,
    });
    const BrowserCls = makeHarness({
      extraSpellEntries: [
        brewSpell("spell|helianas|血肉重塑", "Helianas", "BM"),
        brewSpell("spell|bloodss|血之契约", "BloodSS", "BM"),
        brewSpell("spell|bloodss|无名", "BloodSS", "EN"),
      ],
      sourceCatalog: [
        { source: "Helianas", abbreviation: "HGMH", chineseName: "怪物狩猎指南", englishName: null, library: "third-party", spellSchools: { BM: { full: "生体学派", short: "生体" } } },
        { source: "BloodSS", abbreviation: "BSS", chineseName: "日与影之血", englishName: null, library: "third-party", spellSchools: { BM: { full: "Biomancy", short: "Bio." } } },
      ],
    });
    const app = new BrowserCls({ initialTab: "spells", initialKey: "spell|xphb|fireball" });
    const root = await app._renderHTML();
    const view = findAll(root, n => hasClass(n, "np-spells-view"))[0];

    const options = findAll(view, n => n.tagName === "OPTION");
    assert.equal(options.find(o => o.value === "BM")?.textContent, "生体学派", "code-only labels follow the first indexed source");
    assert.equal(options.find(o => o.value === "EN")?.textContent, "EN", "undeclared codes stay raw");
    assert.equal(options.find(o => o.value === "V")?.textContent, "塑能");

    const rowMeta = findAll(view, n => hasClass(n, "np-row-meta")).map(n => n.textContent);
    assert.ok(rowMeta.some(text => text.includes("生体学派")), rowMeta.join(" | "));
    assert.ok(rowMeta.some(text => text.includes("Biomancy")), "rows use their own source's declaration");
  } finally {
    restore();
  }
});
