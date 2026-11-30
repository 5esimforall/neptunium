import test from "node:test";
import assert from "node:assert/strict";

import { pairMonsterDataset } from "../module/scripts/domain/builder/monster-pairing.mjs";
import { convertMonsterRecord } from "../module/scripts/domain/monster-converter.mjs";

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

test("pairMonsterDataset attaches sideData to zh-only monsters and disambiguates ours revisions", () => {
  const dataset = pairMonsterDataset({
    englishEntries: [
      { library: "english", raw: { name: "Matched Beast", source: "TPB", cr: "2", size: ["M"], type: "beast" } },
    ],
    chineseEntries: [
      {
        library: "ours",
        raw: {
          name: "骷髅小魔鬼集群",
          ENG_name: "Swarm of Skeletal Imps",
          source: "OursLLTT",
          cr: "3",
          size: ["M"],
          type: "undead",
          ac: [13],
          hp: { average: 36, formula: "8d8" },
          action: [{ name: "骨爪", entries: ["近战攻击。"] }],
        },
      },
      {
        library: "ours",
        raw: {
          name: "骷髅小魔鬼集群（2）",
          ENG_name: "Swarm of Skeletal Imps",
          source: "OursLLTT",
          cr: "4",
          size: ["M"],
          type: "undead",
          ac: [14],
          hp: { average: 45, formula: "10d8" },
          action: [{ name: "骨爪", entries: ["强化近战攻击。"] }],
        },
      },
      // Third-party sharing ENG_name when an English match DOES exist must remain conflict (zero-guess)
      { library: "third-party", raw: { name: "匹配兽甲", ENG_name: "Matched Beast", source: "TPB", cr: "2" } },
      { library: "third-party", raw: { name: "匹配兽乙", ENG_name: "Matched Beast", source: "TPB", cr: "2" } },
    ],
    sideDataEntries: [
      {
        name: "骷髅小魔鬼集群（2）",
        ENG_name: "Swarm of Skeletal Imps",
        source: "OursLLTT",
        system: { "attributes.init.bonus": "4" },
        items: [
          {
            name: "骨爪",
            activities: [
              {
                type: "attack",
                attack: { type: { value: "melee", classification: "weapon" }, bonus: "6", flat: true },
              },
            ],
          },
        ],
      },
    ],
  });

  assert.equal(dataset.counts.zhOnly, 2);
  assert.equal(dataset.counts.enOnly, 1); // Matched Beast stayed en-only because 2 Chinese records conflicted
  assert.equal(dataset.counts.conflicts, 2);
  assert.equal(dataset.counts.withSideData, 1);

  const v1 = dataset.index.find(e => e.chineseName === "骷髅小魔鬼集群");
  const v2 = dataset.index.find(e => e.chineseName === "骷髅小魔鬼集群（2）");
  assert.equal(v1?.key, "monster|ourslltt|swarm of skeletal imps~zh:骷髅小魔鬼集群");
  assert.equal(v2?.key, "monster|ourslltt|swarm of skeletal imps~zh:骷髅小魔鬼集群（2）");
  assert.equal(v1?.hasSideData, false);
  assert.equal(v2?.hasSideData, true);

  const v2Shard = dataset.shards.get(v2.bucket)?.[v2.key];
  const converted = convertMonsterRecord(v2Shard, { snapshotId: "snap-test" });
  assert.equal(converted.document.flags.neptunium.automationSource, "side-data");
  assert.equal(converted.document.system.attributes.init.bonus, "4");
});
