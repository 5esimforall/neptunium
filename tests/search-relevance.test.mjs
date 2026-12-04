import test from "node:test";
import assert from "node:assert/strict";

import { rulesEditionForDnd5eRulesVersion } from "../module/scripts/domain/dnd5e/dnd5e-rules.mjs";
import { sortGenericEntityIndex } from "../module/scripts/domain/entity-index.mjs";
import {
  classifySearchMatch,
  getEntryRowTitle,
  normalizeSearchText,
  rankEntriesByRelevance,
} from "../module/scripts/domain/index-sort.mjs";
import { sortMonsterIndex } from "../module/scripts/domain/monster-index.mjs";
import { filterSpellIndex, sortSpellIndex } from "../module/scripts/domain/spell-index.mjs";
import { createNeptuniumBrowserClass } from "../module/scripts/runtime/browser-app.mjs";
import { findAll, hasClass, installDomStubs } from "./helpers/dom-stub.mjs";

/**
 * Spells whose names contain 火球 / Fireball, in the snapshot order observed live: third-party and
 * longer names first, the exact-name official entries last.
 */
const FIREBALL_SPELLS = [
  ["kcc|illusory-fireball", "KCC", "third-party", "2014", "幻象火球术", "Illusory Fireball"],
  ["phb|delayed-blast-fireball", "PHB", "official", "2014", "延迟爆裂火球", "Delayed Blast Fireball"],
  ["phb|fireball", "PHB", "official", "2014", "火球术", "Fireball"],
  ["teb|fireball-revised", "TEB", "third-party", "unknown", "火球术（修订版）", "Fireball (Revised)"],
  ["teb|kinetic-fireball", "TEB", "third-party", "unknown", "动能火球", "Kinetic Fireball"],
  ["xphb|delayed-blast-fireball", "XPHB", "official", "2024", "延迟爆裂火球", "Delayed Blast Fireball"],
  ["xphb|fireball", "XPHB", "official", "2024", "火球术", "Fireball"],
].map(([id, source, library, rulesEdition, chineseName, englishName]) => ({
  key: `spell|${id}`,
  bucket: "00",
  source,
  rulesEdition,
  library,
  pairingStatus: "bilingual",
  englishName,
  chineseName,
  level: 3,
  school: "V",
  ritual: false,
  concentration: false,
  hasSideData: false,
}));

const keysOf = entries => entries.map(entry => entry.key.replace(/^spell\|/, ""));

/** Filter then rank the way the Spells tab does with the default sort. */
const searchSpells = (text, preferredEdition = null, sortMode = "default") => keysOf(
  sortSpellIndex(filterSpellIndex(FIREBALL_SPELLS, { text }), sortMode, { lang: "cn", query: text, preferredEdition }),
);

test("relevance ranks exact, prefix, and substring name matches across Chinese and English names", () => {
  assert.deepEqual(searchSpells("火球", "2024"), [
    "xphb|fireball",
    "phb|fireball",
    "teb|fireball-revised",
    "xphb|delayed-blast-fireball",
    "phb|delayed-blast-fireball",
    "kcc|illusory-fireball",
    "teb|kinetic-fireball",
  ]);
  assert.deepEqual(searchSpells("Fireball", "2024"), [
    "xphb|fireball",
    "phb|fireball",
    "teb|fireball-revised",
    "xphb|delayed-blast-fireball",
    "phb|delayed-blast-fireball",
    "kcc|illusory-fireball",
    "teb|kinetic-fireball",
  ]);
  assert.deepEqual(
    searchSpells("火球术", "2024"),
    ["xphb|fireball", "phb|fireball", "teb|fireball-revised", "kcc|illusory-fireball"],
    "the full Chinese name is an exact match and its longer variants follow",
  );
});

test("ties break by library, then the preferred edition, then snapshot order", () => {
  assert.deepEqual(
    searchSpells("火球", "2014").slice(0, 5),
    ["phb|fireball", "xphb|fireball", "teb|fireball-revised", "phb|delayed-blast-fireball", "xphb|delayed-blast-fireball"],
    "a legacy world puts the 2014 printing first",
  );
  assert.deepEqual(
    searchSpells("火球", null).slice(0, 2),
    ["phb|fireball", "xphb|fireball"],
    "without a preferred edition, snapshot order breaks the tie",
  );

  const libraries = [
    { key: "third", library: "third-party", chineseName: "火球" },
    { key: "unknown", library: "homebrew-x", chineseName: "火球" },
    { key: "ours", library: "ours", chineseName: "火球" },
    { key: "official", library: "official", chineseName: "火球" },
  ];
  assert.deepEqual(
    rankEntriesByRelevance(libraries, "火球").map(entry => entry.key),
    ["official", "ours", "third", "unknown"],
    "official books lead, the local library follows, third-party and unrecognized libraries trail",
  );
});

test("match tiers classify names, token matches, and other-field matches", () => {
  const fireball = { chineseName: "火球术", englishName: "Fireball" };
  assert.equal(classifySearchMatch(fireball, "fireball"), "exact");
  assert.equal(classifySearchMatch(fireball, "火球术"), "exact");
  assert.equal(classifySearchMatch(fireball, "fire"), "prefix");
  assert.equal(classifySearchMatch(fireball, "球"), "substring");
  assert.equal(classifySearchMatch({ englishName: "Delayed Blast Fireball" }, "delayed fireball"), "substring", "every token inside one name");
  assert.equal(classifySearchMatch(fireball, "phb"), "other");
  assert.equal(classifySearchMatch({ chineseName: null, englishName: "" }, "fire"), "other");

  const bySource = [
    { key: "source-only", chineseName: "燃烧之手", englishName: "Burning Hands", library: "official" },
    { key: "name", chineseName: "火焰箭", englishName: "Fire Bolt", library: "third-party" },
  ];
  assert.deepEqual(
    rankEntriesByRelevance(bySource, "fire").map(entry => entry.key),
    ["name", "source-only"],
    "a name match outranks an official entry that matched through another field",
  );
  assert.equal(normalizeSearchText("  Fire   BALL "), "fire ball");
});

test("empty queries and empty results keep the incoming order without mutating it", () => {
  const original = [...FIREBALL_SPELLS];
  assert.deepEqual(rankEntriesByRelevance(FIREBALL_SPELLS, ""), original);
  assert.deepEqual(rankEntriesByRelevance(FIREBALL_SPELLS, "   "), original);
  assert.deepEqual(rankEntriesByRelevance(FIREBALL_SPELLS, null), original);
  assert.deepEqual(rankEntriesByRelevance([], "火球"), []);
  rankEntriesByRelevance(FIREBALL_SPELLS, "火球", { preferredEdition: "2024" });
  assert.deepEqual(FIREBALL_SPELLS, original, "ranking copies the input");
  assert.deepEqual(searchSpells("不存在的法术", "2024"), []);
});

test("only the default sort ranks by relevance; explicit sorts keep their order while searching", () => {
  for (const mode of ["edition-desc", "name-asc", "source-asc"]) {
    assert.deepEqual(
      searchSpells("火球", "2024", mode),
      keysOf(sortSpellIndex(filterSpellIndex(FIREBALL_SPELLS, { text: "火球" }), mode, { lang: "cn" })),
      `${mode} ignores the query`,
    );
  }
  assert.deepEqual(searchSpells("", "2024"), keysOf(FIREBALL_SPELLS), "no query keeps snapshot order");

  const monsters = [
    { key: "m1", chineseName: "红龙宝宝", englishName: "Red Dragon Wyrmling", library: "official", rulesEdition: "2014", cr: "4", crNumeric: 4 },
    { key: "m2", chineseName: "红龙", englishName: "Red Dragon", library: "official", rulesEdition: "2014", cr: "17", crNumeric: 17 },
  ];
  assert.deepEqual(sortMonsterIndex(monsters, "default", { query: "红龙" }).map(m => m.key), ["m2", "m1"]);
  assert.deepEqual(sortMonsterIndex(monsters, "cr-asc", { query: "红龙" }).map(m => m.key), ["m1", "m2"]);

  const feats = [
    { key: "f1", prop: "feat", chineseName: "警觉专长", englishName: "Alert Feat", library: "official", rulesEdition: "2024", source: "XPHB" },
    { key: "f2", prop: "feat", chineseName: "警觉", englishName: "Alert", library: "official", rulesEdition: "2024", source: "XPHB" },
  ];
  assert.deepEqual(sortGenericEntityIndex(feats, "default", { query: "alert" }).map(f => f.key), ["f2", "f1"]);
  assert.deepEqual(sortGenericEntityIndex(feats, "default", { query: "" }).map(f => f.key), ["f1", "f2"]);
});

test("the world's dnd5e rules version maps to the preferred edition", () => {
  assert.equal(rulesEditionForDnd5eRulesVersion("modern"), "2024");
  assert.equal(rulesEditionForDnd5eRulesVersion("legacy"), "2014");
  assert.equal(rulesEditionForDnd5eRulesVersion(undefined), null);
  assert.equal(rulesEditionForDnd5eRulesVersion("2024"), null, "only dnd5e's own choices are recognized");
});

test("row titles put the English name after the Chinese name only when they differ", () => {
  assert.deepEqual(getEntryRowTitle({ key: "k", chineseName: "火球术", englishName: "Fireball" }), { name: "火球术", englishName: "Fireball" });
  assert.deepEqual(getEntryRowTitle({ key: "k", chineseName: " Shield ", englishName: "Shield" }), { name: "Shield", englishName: null });
  assert.deepEqual(getEntryRowTitle({ key: "k", chineseName: null, englishName: "Wish" }), { name: "Wish", englishName: null });
  assert.deepEqual(getEntryRowTitle({ key: "k", chineseName: "", englishName: "" }), { name: "k", englishName: null });
});

/**
 * Browser over the fireball spells, one monster, and one feat; previews are minimal spell documents.
 * @param {{ preferredEdition?: "2014" | "2024" | null }} [options]
 */
function createRelevanceBrowser({ preferredEdition = "2024" } = {}) {
  const spellDoc = entry => ({
    document: {
      name: entry.chineseName,
      type: "spell",
      img: "icons/spell.png",
      system: {
        description: { value: "<p>spell</p>" },
        source: { book: entry.source, page: "1" },
        level: entry.level,
        school: "evo",
        activation: { type: "action", value: 1, condition: "" },
        duration: { value: "", units: "inst", special: "" },
        range: { value: "150", units: "ft", special: "" },
        properties: [],
        materials: { value: "" },
        activities: {},
      },
      effects: [],
      flags: {
        neptunium: {
          key: entry.key,
          prop: "spell",
          source: entry.source,
          rulesEdition: entry.rulesEdition,
          library: entry.library,
          pairingStatus: "bilingual",
          englishName: entry.englishName,
          chineseName: entry.chineseName,
          automationSource: "english-structured",
          degradationReasons: [],
        },
      },
    },
    warnings: [],
    degraded: false,
  });
  const monsters = [
    { key: "monster|mm|goblin", source: "MM", rulesEdition: "2014", library: "official", pairingStatus: "bilingual", englishName: "Goblin", chineseName: "地精", cr: "1/4", crNumeric: 0.25, type: "humanoid", size: "S" },
  ];
  const feats = [
    { key: "feat|xphb|alert", prop: "feat", source: "XPHB", rulesEdition: "2024", library: "official", pairingStatus: "bilingual", englishName: "Alert", chineseName: "警觉" },
  ];
  return createNeptuniumBrowserClass({
    snapshotClient: {
      clearCache() {},
      async fetchRegistry() {
        return { ok: true, storePath: "store", registry: { schemaVersion: 1, activeSnapshotId: "snap-r", snapshots: [] } };
      },
      async fetchManifest() {
        return { schemaVersion: 1, id: "snap-r", createdAt: "2026-12-04T00:00:00Z", entityTypes: [], contentHash: "r".repeat(64), counts: {} };
      },
      async fetchSourceCatalog() { return []; },
      async fetchSpellIndex() { return FIREBALL_SPELLS; },
      async fetchMonsterIndex() { return monsters; },
      async fetchEntityIndex(_store, _snap, prop) { return prop === "feat" ? feats : []; },
    },
    importer: {
      async resolveActiveContext() { return { snapshotId: "snap-r", storePath: "store" }; },
      async loadRecordForKey(key) { return { record: FIREBALL_SPELLS.find(entry => entry.key === key), snapshotId: "snap-r" }; },
      async prepareSpellDocument(record) { return spellDoc(record); },
      listImportTargets() { return []; },
      async loadMonsterRecordForKey() { throw new Error("no monster preview"); },
      listMonsterImportTargets() { return []; },
    },
    getSettings: () => ({
      activeSnapshotId: "snap-r",
      snapshotStorePath: "store",
      defaultNameMode: "zh",
      defaultDescriptionLanguage: "zh",
      localMechanicsReuseMode: "all",
      reuseLocalVisuals: true,
      allowPlayerBrowse: true,
    }),
    activateSnapshot: async () => {},
    getUser: () => ({ isGM: true }),
    getLang: () => "cn",
    getPreferredEdition: () => preferredEdition,
    localize: key => key,
    format: (key, data = {}) => `${key}:${JSON.stringify(data)}`,
    notify: () => {},
  });
}

const rowTitles = view => findAll(view, n => hasClass(n, "np-row-title")).map(n => n.textContent);

test("the Spells tab ranks a search by relevance for the world's edition and keeps the selection among the results", async () => {
  const restore = installDomStubs();
  try {
    const app = new (createRelevanceBrowser())({ initialTab: "spells" });
    const root = await app._renderHTML();
    const view = findAll(root, n => hasClass(n, "np-spells-view"))[0];
    assert.equal(rowTitles(view)[0], "幻象火球术 · Illusory Fireball", "without a query the snapshot order stays");

    const search = findAll(view, n => hasClass(n, "np-search"))[0];
    search.value = "火球";
    search.oninput();
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.deepEqual(rowTitles(view).slice(0, 3), ["火球术 · Fireball", "火球术 · Fireball", "火球术（修订版） · Fireball (Revised)"]);
    const rows = findAll(view, n => hasClass(n, "np-row"));
    assert.deepEqual(rows.slice(0, 2).map(row => row.dataset.key), ["spell|xphb|fireball", "spell|phb|fireball"]);
    const selected = rows.filter(row => row.getAttribute("aria-selected") === "true").map(row => row.dataset.key);
    assert.deepEqual(selected, ["spell|kcc|illusory-fireball"], "the first selection still matches, so it stays");

    search.value = "延迟";
    search.oninput();
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.deepEqual(
      findAll(view, n => hasClass(n, "np-row") && n.getAttribute("aria-selected") === "true").map(row => row.dataset.key),
      ["spell|xphb|delayed-blast-fireball"],
      "a selection the search removed moves to the top hit",
    );
    assert.equal(findAll(view, n => hasClass(n, "np-detail-title"))[0]?.textContent, "延迟爆裂火球");

    search.value = "火球";
    search.oninput();
    const sort = findAll(view, n => hasClass(n, "np-sort-select"))[0];
    sort.value = "name-asc";
    sort.onchange();
    assert.deepEqual(
      findAll(view, n => hasClass(n, "np-row")).map(row => row.dataset.key),
      sortSpellIndex(filterSpellIndex(FIREBALL_SPELLS, { text: "火球" }), "name-asc", { lang: "cn" }).map(entry => entry.key),
      "an explicit sort keeps its order",
    );

    const legacy = new (createRelevanceBrowser({ preferredEdition: "2014" }))({ initialTab: "spells" });
    const legacyView = findAll(await legacy._renderHTML(), n => hasClass(n, "np-spells-view"))[0];
    const legacySearch = findAll(legacyView, n => hasClass(n, "np-search"))[0];
    legacySearch.value = "fireball";
    legacySearch.oninput();
    assert.deepEqual(
      findAll(legacyView, n => hasClass(n, "np-row")).slice(0, 2).map(row => row.dataset.key),
      ["spell|phb|fireball", "spell|xphb|fireball"],
    );
  } finally {
    restore();
  }
});

test("monster and compendium rows use the same bilingual title as spells", async () => {
  const restore = installDomStubs();
  try {
    const app = new (createRelevanceBrowser())({ initialTab: "monsters" });
    const root = await app._renderHTML();
    assert.deepEqual(rowTitles(findAll(root, n => hasClass(n, "np-monsters-view"))[0]), ["地精 · Goblin"]);
    await app.navigate({ tab: "feat" });
    assert.deepEqual(rowTitles(findAll(root, n => hasClass(n, "np-compendium-view"))[0]), ["警觉 · Alert"]);
  } finally {
    restore();
  }
});
