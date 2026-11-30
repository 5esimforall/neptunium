import test from "node:test";
import assert from "node:assert/strict";

import { extractMonsterFacets, filterMonsterIndex } from "../module/scripts/domain/monster-index.mjs";
import { createSourceCatalogLookup } from "../module/scripts/domain/source-catalog.mjs";

const SAMPLE_ENTRIES = [
  {
    key: "monster|mm|en:adult-red-dragon",
    bucket: "a1",
    source: "MM",
    rulesEdition: "2014",
    library: "official",
    pairingStatus: "bilingual",
    englishName: "Adult Red Dragon",
    chineseName: "成年红龙",
    cr: "17",
    crNumeric: 17,
    type: "dragon",
    size: "H",
    hasSpellcasting: false,
    hasLegendary: true,
    hasSideData: false,
  },
  {
    key: "monster|xmm|en:adult-red-dragon",
    bucket: "b2",
    source: "XMM",
    rulesEdition: "2024",
    library: "official",
    pairingStatus: "bilingual",
    englishName: "Adult Red Dragon",
    chineseName: "成年红龙",
    cr: "17",
    crNumeric: 17,
    type: "dragon",
    size: "H",
    hasSpellcasting: true,
    hasLegendary: true,
    hasSideData: false,
  },
  {
    key: "monster|mm|en:goblin",
    bucket: "c3",
    source: "MM",
    rulesEdition: "2014",
    library: "official",
    pairingStatus: "bilingual",
    englishName: "Goblin",
    chineseName: "地精",
    cr: "1/4",
    crNumeric: 0.25,
    type: "humanoid",
    size: "S",
    hasSpellcasting: false,
    hasLegendary: false,
    hasSideData: false,
  },
];

test("filterMonsterIndex filters by text, CR range, edition, spellcaster, and legendary flags", () => {
  assert.equal(filterMonsterIndex(SAMPLE_ENTRIES, { text: "成年红龙" }).length, 2);
  assert.equal(filterMonsterIndex(SAMPLE_ENTRIES, { text: "成年红龙 xmm" }).length, 1);
  assert.equal(filterMonsterIndex(SAMPLE_ENTRIES, { cr: "1/4" }).length, 1);
  assert.equal(filterMonsterIndex(SAMPLE_ENTRIES, { minCr: 10, maxCr: 20, spellcasterOnly: true }).length, 1);
  assert.equal(filterMonsterIndex(SAMPLE_ENTRIES, { rulesEdition: "2014", legendaryOnly: true }).length, 1);

  const sourceCatalog = createSourceCatalogLookup([]);
  assert.deepEqual(
    filterMonsterIndex(SAMPLE_ENTRIES, { text: "MM'25" }, { sourceCatalog }).map(e => e.key),
    ["monster|xmm|en:adult-red-dragon"],
  );
  assert.deepEqual(
    filterMonsterIndex(SAMPLE_ENTRIES, { text: "怪物手册" }, { sourceCatalog }).map(e => e.key),
    ["monster|mm|en:adult-red-dragon", "monster|mm|en:goblin"],
  );
});

test("extractMonsterFacets sorts CR numerically and size canonically", () => {
  const facets = extractMonsterFacets(SAMPLE_ENTRIES);
  assert.deepEqual(facets.crs, ["1/4", "17"]);
  assert.deepEqual(facets.sizes, ["S", "H"]);
  assert.deepEqual(facets.types, ["dragon", "humanoid"]);
  assert.deepEqual(facets.editions, ["2014", "2024"]);
});
