import test from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT_SNAPSHOT_STORE_PATH,
  extractSpellFacets,
  filterSpellIndex,
  normalizeStoreBasePath,
} from "../module/scripts/domain/spell-index.mjs";
import { createSourceCatalogLookup } from "../module/scripts/domain/source-catalog.mjs";

const SAMPLE_INDEX = [
  {
    key: "spell|phb|fireball",
    bucket: "a1",
    source: "PHB",
    rulesEdition: "2014",
    library: "official",
    pairingStatus: "bilingual",
    englishName: "Fireball",
    chineseName: "火球术",
    level: 3,
    school: "V",
    ritual: false,
    concentration: false,
    hasSideData: false,
  },
  {
    key: "spell|xphb|fireball",
    bucket: "b2",
    source: "XPHB",
    rulesEdition: "2024",
    library: "official",
    pairingStatus: "bilingual",
    englishName: "Fireball",
    chineseName: "火球术",
    level: 3,
    school: "V",
    ritual: false,
    concentration: false,
    hasSideData: true,
  },
  {
    key: "spell|phb|detect magic",
    bucket: "c3",
    source: "PHB",
    rulesEdition: "2014",
    library: "official",
    pairingStatus: "bilingual",
    englishName: "Detect Magic",
    chineseName: "侦测魔法",
    level: 1,
    school: "D",
    ritual: true,
    concentration: true,
    hasSideData: false,
  },
  {
    key: "spell|ourscoto|zh:构装体瘫痪术",
    bucket: "d4",
    source: "OursCotO",
    rulesEdition: "unknown",
    library: "ours",
    pairingStatus: "zh-only",
    englishName: null,
    chineseName: "构装体瘫痪术",
    level: 4,
    school: "T",
    ritual: false,
    concentration: true,
    hasSideData: false,
  },
];

test("normalizeStoreBasePath normalizes valid relative paths and rejects unsafe paths", () => {
  assert.equal(normalizeStoreBasePath(), DEFAULT_SNAPSHOT_STORE_PATH);
  assert.equal(normalizeStoreBasePath("/custom/neptunium-snaps/"), "custom/neptunium-snaps");

  for (const bad of ["", "   ", "/", "../escape", "a/../b", "C:\\snaps", "https://evil.com/x", "a//b", "foo?bar"]) {
    assert.throws(() => normalizeStoreBasePath(bad));
  }
});

test("filterSpellIndex supports multi-token bilingual search and all facets", () => {
  assert.equal(filterSpellIndex(SAMPLE_INDEX, {}).length, 4);
  assert.deepEqual(
    filterSpellIndex(SAMPLE_INDEX, { text: "fireball xphb" }).map(e => e.key),
    ["spell|xphb|fireball"],
  );
  assert.deepEqual(
    filterSpellIndex(SAMPLE_INDEX, { text: "构装" }).map(e => e.key),
    ["spell|ourscoto|zh:构装体瘫痪术"],
  );
  assert.deepEqual(
    filterSpellIndex(SAMPLE_INDEX, { level: 3, school: "evo" }).map(e => e.source),
    ["PHB", "XPHB"],
  );
  assert.deepEqual(
    filterSpellIndex(SAMPLE_INDEX, { rulesEdition: "2024" }).map(e => e.source),
    ["XPHB"],
  );
  assert.deepEqual(
    filterSpellIndex(SAMPLE_INDEX, { ritualOnly: true, concentrationOnly: true }).map(e => e.key),
    ["spell|phb|detect magic"],
  );
  assert.deepEqual(
    filterSpellIndex(SAMPLE_INDEX, { library: "ours", pairingStatus: "zh-only" }).map(e => e.source),
    ["OursCotO"],
  );

  const sourceCatalog = createSourceCatalogLookup([
    { source: "OursCotO", abbreviation: "CotO", chineseName: "弃誓者之冠：玩家选项", englishName: null, library: "ours" },
  ]);
  assert.deepEqual(
    filterSpellIndex(SAMPLE_INDEX, { text: "PHB'24" }, { sourceCatalog }).map(e => e.key),
    ["spell|xphb|fireball"],
  );
  assert.deepEqual(
    filterSpellIndex(SAMPLE_INDEX, { text: "玩家手册（2014）" }, { sourceCatalog }).map(e => e.key),
    ["spell|phb|fireball", "spell|phb|detect magic"],
  );
  assert.deepEqual(
    filterSpellIndex(SAMPLE_INDEX, { text: "弃誓者之冠" }, { sourceCatalog }).map(e => e.key),
    ["spell|ourscoto|zh:构装体瘫痪术"],
  );
});

test("extractSpellFacets collects deterministic sorted facet options", () => {
  assert.deepEqual(extractSpellFacets(SAMPLE_INDEX), {
    levels: [1, 3, 4],
    schools: ["D", "T", "V"],
    sources: ["OursCotO", "PHB", "XPHB"],
    editions: ["2014", "2024", "unknown"],
    libraries: ["official", "ours"],
    pairingStatuses: ["bilingual", "zh-only"],
  });
});
