import test from "node:test";
import assert from "node:assert/strict";

import {
  buildSnapshotSourceCatalog,
  createSourceCatalogLookup,
  formatSourceFilterOptionLabel,
  isChineseLocale,
  lookupBrewSpellSchoolName,
  resolveSourceDisplay,
  sourceSearchTokens,
} from "../module/scripts/domain/source-catalog.mjs";
import { collectBrewSpellSchoolNames } from "../module/scripts/domain/spell-index.mjs";

test("built-in official catalog resolves core, supplement, and non-books.json 5etools sources", () => {
  const lookup = createSourceCatalogLookup([]);

  const expected = [
    ["PHB", "PHB'14", "玩家手册（2014）", "Player's Handbook (2014)"],
    ["XPHB", "PHB'24", "玩家手册（2024）", "Player's Handbook (2024)"],
    ["DMG", "DMG'14", "城主指南（2014）", "Dungeon Master's Guide (2014)"],
    ["XDMG", "DMG'24", "城主指南（2024）", "Dungeon Master's Guide (2024)"],
    ["MM", "MM'14", "怪物手册（2014）", "Monster Manual (2014)"],
    ["XMM", "MM'25", "怪物图鉴（2025）", "Monster Manual (2025)"],
    ["TCE", "TCE", "塔莎的万事坩埚", "Tasha's Cauldron of Everything"],
    ["XGE", "XGE", "珊娜萨的万事指南", "Xanathar's Guide to Everything"],
    ["CoS", "CoS", "施特拉德的诅咒", "Curse of Strahd"],
    ["ESK", "ESK", "基础包", "Essentials Kit"],
    ["MCV2DC", "MCV2DC", "怪物纲要系列卷二：龙枪生物", "Monstrous Compendium Volume 2: Dragonlance Creatures"],
    ["MCV3MC", "MCV3MC", "怪物纲要系列卷三：Minecraft生物", "Monstrous Compendium Volume 3: Minecraft Creatures"],
    ["MFF", "MFF", "魔邓肯邪魔开本", "Mordenkainen's Fiendish Folio"],
    ["MisMV1", "MisMV1", "错位怪物卷一", "Misplaced Monsters: Volume 1"],
    ["SADS", "SADS", "蓝宝石周年纪念骰套组", "Sapphire Anniversary Dice Set"],
    ["TftYP", "TftYP", "哈欠传送门故事集", "Tales from the Yawning Portal"],
    ["VD", "VD", "维克那档案", "Vecna Dossier"],
  ];

  for (const [code, abv, zh, en] of expected) {
    const res = resolveSourceDisplay(code.toLowerCase(), lookup, { lang: "cn" });
    assert.equal(res.known, true, `Expected ${code} to be known`);
    assert.equal(res.abbreviation, abv);
    assert.equal(res.chineseName, zh);
    assert.equal(res.englishName, en);
  }
});

test("resolveSourceDisplay adapts full titles and page suffixes by locale", () => {
  const lookup = createSourceCatalogLookup([]);

  assert.equal(isChineseLocale("cn"), true);
  assert.equal(isChineseLocale("zh-CN"), true);
  assert.equal(isChineseLocale("en"), false);

  const zh = resolveSourceDisplay("XPHB", lookup, {
    lang: "cn",
    page: 265,
    formatPage: p => `第 ${p} 页`,
  });
  assert.equal(zh.abbreviation, "PHB'24");
  assert.equal(zh.fullName, "玩家手册（2024）");
  assert.equal(zh.tooltip, "玩家手册（2024） · Player's Handbook (2024) · 第 265 页");

  const zhNoCustomPage = resolveSourceDisplay("XPHB", lookup, { lang: "zh-CN", page: "265" });
  assert.equal(zhNoCustomPage.tooltip, "玩家手册（2024） · Player's Handbook (2024) · p. 265");

  const en = resolveSourceDisplay("XPHB", lookup, { lang: "en", page: 265 });
  assert.equal(en.abbreviation, "PHB'24");
  assert.equal(en.fullName, "Player's Handbook (2024)");
  assert.equal(en.tooltip, "Player's Handbook (2024) · p. 265");
});

test("createSourceCatalogLookup merges snapshot third-party/ours entries and preserves missing fields", () => {
  const lookup = createSourceCatalogLookup([
    {
      source: "BloodSS",
      abbreviation: "BSS",
      chineseName: "日与影之血",
      englishName: null,
      library: "third-party",
    },
    {
      source: "OursAEDG",
      abbreviation: "AEDG",
      chineseName: "以太疆域：溺神之梦（法术）",
      englishName: null,
      library: "ours",
    },
    {
      source: "TCE",
      abbreviation: "",
      chineseName: "塔莎的万事坩埚（修订）",
      englishName: null,
      library: "official",
    },
  ]);

  const bss = resolveSourceDisplay("BloodSS", lookup, { lang: "cn" });
  assert.equal(bss.abbreviation, "BSS");
  assert.equal(bss.fullName, "日与影之血");
  assert.equal(bss.tooltip, "日与影之血");
  assert.equal(bss.known, true);

  const aedg = resolveSourceDisplay("OursAEDG", lookup, { lang: "en" });
  assert.equal(aedg.abbreviation, "AEDG");
  assert.equal(aedg.fullName, "以太疆域：溺神之梦（法术）");
  assert.equal(aedg.tooltip, "以太疆域：溺神之梦（法术）");

  const tce = resolveSourceDisplay("TCE", lookup, { lang: "cn" });
  assert.equal(tce.abbreviation, "TCE");
  assert.equal(tce.chineseName, "塔莎的万事坩埚（修订）");
  assert.equal(tce.englishName, "Tasha's Cauldron of Everything");
});

test("resolveSourceDisplay handles unknown, empty, and non-string inputs safely", () => {
  const lookup = createSourceCatalogLookup([]);

  const custom = resolveSourceDisplay("MyCustomBook", lookup, { lang: "cn" });
  assert.equal(custom.source, "MyCustomBook");
  assert.equal(custom.abbreviation, "MyCustomBook");
  assert.equal(custom.fullName, "MyCustomBook");
  assert.equal(custom.tooltip, "MyCustomBook");
  assert.equal(custom.known, false);

  const blank = resolveSourceDisplay("   ", lookup, { lang: "en" });
  assert.equal(blank.abbreviation, "-");
  assert.equal(blank.fullName, "-");
  assert.equal(blank.tooltip, "-");
  assert.equal(blank.known, false);

  const nullLookup = resolveSourceDisplay(null, null, { lang: "cn", page: 0 });
  assert.equal(nullLookup.abbreviation, "-");
  assert.equal(nullLookup.tooltip, "-");
  assert.equal(nullLookup.known, false);

  assert.equal(formatSourceFilterOptionLabel(custom), "MyCustomBook");
  assert.equal(
    formatSourceFilterOptionLabel(resolveSourceDisplay("XPHB", lookup, { lang: "cn" })),
    "PHB'24 · 玩家手册（2024）",
  );
  assert.deepEqual(sourceSearchTokens("MyCustomBook", lookup), []);
  assert.deepEqual(
    sourceSearchTokens("XPHB", lookup),
    ["phb'24", "玩家手册（2024）", "player's handbook (2024)"],
  );
});

test("buildSnapshotSourceCatalog builds deterministic catalog across reversed input order", () => {
  const used = [
    { source: "XPHB", library: "official" },
    { source: "CoS", library: "official" },
    { source: "BloodSS", library: "third-party" },
    { source: "ENOnlyBrew", library: "third-party" },
    { source: "OursAEDG", library: "ours" },
  ];
  const enBooks = [
    { source: "XPHB", name: "Player's Handbook (2024)" },
    { source: "CoS", name: "Curse of Strahd" },
    { source: "UnusedBook", name: "Should Not Appear" },
  ];
  const zhBooks = [
    { source: "XPHB", name: "玩家手册（2024）", ENG_name: "Player's Handbook (2024)" },
    { source: "CoS", name: "施特拉德的诅咒", ENG_name: "Curse of Strahd" },
  ];
  const metas = [
    { sourceMeta: { json: "BloodSS", abbreviation: "BSS", full: "日与影之血" }, library: "third-party" },
    { sourceMeta: { json: "ENOnlyBrew", abbreviation: "EOB", full: "English Only Tome" }, library: "third-party" },
    { sourceMeta: { json: "OursAEDG", abbreviation: "AEDG", full: "以太疆域：溺神之梦（法术）" }, library: "ours" },
    { sourceMeta: { json: "UnusedBrew", abbreviation: "UB", full: "Unused" }, library: "third-party" },
  ];

  const cat1 = buildSnapshotSourceCatalog({
    usedSources: used,
    englishBooks: enBooks,
    chineseBooks: zhBooks,
    sourceMetas: metas,
  });
  const cat2 = buildSnapshotSourceCatalog({
    usedSources: [...used].reverse(),
    englishBooks: [...enBooks].reverse(),
    chineseBooks: [...zhBooks].reverse(),
    sourceMetas: [...metas].reverse(),
  });

  assert.deepEqual(cat1, cat2);
  assert.deepEqual(cat1.map(c => c.source), ["BloodSS", "CoS", "ENOnlyBrew", "OursAEDG", "XPHB"]);

  const blood = cat1.find(c => c.source === "BloodSS");
  assert.deepEqual(blood, {
    source: "BloodSS",
    abbreviation: "BSS",
    chineseName: "日与影之血",
    englishName: null,
    library: "third-party",
  });

  const enOnlyBrew = cat1.find(c => c.source === "ENOnlyBrew");
  assert.deepEqual(enOnlyBrew, {
    source: "ENOnlyBrew",
    abbreviation: "EOB",
    chineseName: null,
    englishName: "English Only Tome",
    library: "third-party",
  });

  const cos = cat1.find(c => c.source === "CoS");
  assert.deepEqual(cos, {
    source: "CoS",
    abbreviation: "CoS",
    chineseName: "施特拉德的诅咒",
    englishName: "Curse of Strahd",
    library: "official",
  });
});

test("brew spell school names resolve per source, and code-only labels follow the first indexed source using the code", () => {
  const lookup = createSourceCatalogLookup([
    { source: "Helianas", abbreviation: "HGMH", chineseName: "怪物狩猎指南", englishName: null, spellSchools: { BM: { full: "生体学派", short: "生体" } } },
    { source: "BloodSS", abbreviation: "BSS", chineseName: "日与影之血", englishName: null, spellSchools: { BM: { full: "Biomancy", short: "Bio." }, bad: { short: "x" } } },
    { source: "Plain", abbreviation: "PL", chineseName: null, englishName: "Plain", spellSchools: "not a map" },
  ]);
  assert.equal(lookupBrewSpellSchoolName(lookup, "helianas", "BM"), "生体学派", "source keys normalize like the catalog");
  assert.equal(lookupBrewSpellSchoolName(lookup, "BloodSS", "BM"), "Biomancy", "each source keeps its own declaration");
  assert.equal(lookupBrewSpellSchoolName(lookup, "BloodSS", "bad"), null, "declarations without a full name are dropped");
  assert.equal(lookup.get("plain")?.spellSchools, undefined);
  assert.equal(lookupBrewSpellSchoolName(lookup, "PHB", "V"), null);

  const entry = (key, source, school) => ({ key, source, school });
  const names = collectBrewSpellSchoolNames([
    entry("a", "Helianas", "BM"),
    entry("b", "BloodSS", "BM"),
    entry("c", "BloodSS", "EN"),
    entry("d", "PHB", "V"),
  ], lookup);
  assert.deepEqual([...names], [["BM", "生体学派"]], "standard and undeclared codes are left out");
});
