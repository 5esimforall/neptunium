import test from "node:test";
import assert from "node:assert/strict";

import { pairMonsterDataset } from "../module/scripts/domain/builder/monster-pairing.mjs";

test("pairMonsterDataset isolates 2014 vs 2024 monsters, expands _copy, and attaches legendaryGroups & sideData", () => {
  const enMonsters = [
    {
      library: "official",
      raw: {
        name: "Adult Red Dragon",
        source: "MM",
        size: ["H"],
        type: "dragon",
        cr: "17",
        ac: [19],
        hp: { average: 256, formula: "19d12 + 133" },
        speed: { walk: 40, climb: 40, fly: 80 },
        str: 27,
        dex: 10,
        con: 25,
        int: 16,
        wis: 13,
        cha: 21,
        legendary: [{ name: "Detect", entries: ["Wis check."] }],
        legendaryGroup: { name: "Red Dragon", source: "MM" },
      },
    },
    {
      library: "official",
      raw: {
        name: "Adult Red Dragon",
        source: "XMM",
        size: ["H"],
        type: "dragon",
        cr: { cr: "17", xpLair: 20000 },
        ac: [19],
        hp: { average: 256 },
        str: 27,
        spellcasting: [{ name: "Spellcasting", ability: "cha", will: ["{@spell Command|XPHB}"] }],
        legendaryGroup: { name: "Red Dragon", source: "XMM" },
      },
    },
  ];

  const zhMonsters = [
    {
      library: "official",
      raw: {
        name: "成年红龙",
        ENG_name: "Adult Red Dragon",
        source: "MM",
        size: ["H"],
        type: "dragon",
        cr: "17",
      },
    },
    {
      library: "official",
      raw: {
        name: "成年红龙",
        ENG_name: "Adult Red Dragon",
        source: "XMM",
        size: ["H"],
        type: "dragon",
        cr: "17",
      },
    },
    {
      library: "ours",
      raw: {
        name: "本地自制机关兽",
        source: "HOMEBREW",
        size: ["M"],
        type: "construct",
        cr: "4",
      },
    },
  ];

  const dataset = pairMonsterDataset({
    englishEntries: enMonsters,
    chineseEntries: zhMonsters,
    englishLegendaryGroups: [
      { name: "Red Dragon", source: "MM", lairActions: ["Magma erupts."] },
      { name: "Red Dragon", source: "XMM", regionalEffects: ["Intense heat."] },
    ],
    chineseLegendaryGroups: [
      { name: "红龙", ENG_name: "Red Dragon", source: "MM", lairActions: ["岩浆喷发。"] },
    ],
    sideDataEntries: [
      { name: "Adult Red Dragon", source: "MM", system: { "attributes.init.bonus": "2" } },
    ],
    books: [
      { id: "MM", source: "MM", published: "2014-09-30" },
      { id: "XMM", source: "XMM", published: "2025-02-18" },
    ],
  });

  assert.equal(dataset.counts.total, 3);
  assert.equal(dataset.counts.bilingual, 2);
  assert.equal(dataset.counts.zhOnly, 1);
  assert.equal(dataset.counts.withSideData, 1);

  const mmIndex = dataset.index.find(e => e.source === "MM");
  const xmmIndex = dataset.index.find(e => e.source === "XMM");
  const hbIndex = dataset.index.find(e => e.library === "ours");

  assert.equal(mmIndex?.key, "monster|mm|adult red dragon");
  assert.equal(mmIndex?.rulesEdition, "2014");
  assert.equal(mmIndex?.hasLegendary, true);
  assert.equal(mmIndex?.hasSideData, true);
  assert.equal(xmmIndex?.rulesEdition, "2024");
  assert.equal(xmmIndex?.hasSpellcasting, true);
  assert.equal(hbIndex?.pairingStatus, "zh-only");

  const mmShard = dataset.shards.get(mmIndex.bucket)?.[mmIndex.key];
  assert.equal(mmShard?.legendaryGroup?.english?.lairActions?.[0], "Magma erupts.");
  assert.equal(mmShard?.legendaryGroup?.chinese?.lairActions?.[0], "岩浆喷发。");
  assert.equal(mmShard?.sideData?.system?.["attributes.init.bonus"], "2");
});

test("pairMonsterDataset records CR conflicts and degrades conflicting pairs cleanly", () => {
  const dataset = pairMonsterDataset({
    englishEntries: [{ library: "official", raw: { name: "Test Imp", source: "MM", cr: "1" } }],
    chineseEntries: [{ library: "official", raw: { name: "测试小魔鬼", ENG_name: "Test Imp", source: "MM", cr: "5" } }],
  });

  assert.equal(dataset.counts.total, 1);
  assert.equal(dataset.counts.enOnly, 1);
  assert.equal(dataset.counts.zhOnly, 0);
  assert.equal(dataset.counts.conflicts, 1);
  assert.ok(dataset.audit.some(row => row.reason === "cr-mismatch"));
  assert.ok(dataset.audit.some(row => row.reason === "pairing-conflict:cr-mismatch"));
});
