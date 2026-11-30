import test from "node:test";
import assert from "node:assert/strict";

import { pairSpellDataset } from "../module/scripts/domain/builder/spell-pairing.mjs";

const BOOKS = [
  { source: "PHB", name: "Player's Handbook (2014)", published: "2014-08-19" },
  { source: "XPHB", name: "Player's Handbook (2024)", published: "2024-09-17" },
];

test("pairSpellDataset isolates 2014 vs 2024 same-name spells and attaches side-data", () => {
  const enPhb = { name: "Divine Favor", source: "PHB", page: 234, level: 1, school: "V", srd: true };
  const enXphb = {
    name: "Divine Favor",
    source: "XPHB",
    page: 265,
    level: 1,
    school: "T",
    srd52: true,
    duration: [{ type: "timed", duration: { type: "minute", amount: 1 } }],
  };
  const cnPhb = {
    name: "神恩",
    ENG_name: "Divine Favor",
    source: "PHB",
    page: 234,
    level: 1,
    school: "V",
    duration: [{ type: "timed", concentration: true }],
  };
  const cnXphb = { name: "神恩", ENG_name: "Divine Favor", source: "XPHB", page: 265, level: 1, school: "T" };

  const sidePhb = { name: "Divine Favor", source: "PHB", activities: [{ type: "utility" }] };
  const sideXphb = { name: "Divine Favor", source: "XPHB", activities: [{ type: "utility", name: "2024" }] };

  const res = pairSpellDataset({
    englishEntries: [
      { raw: enPhb, library: "english" },
      { raw: enXphb, library: "english" },
    ],
    chineseEntries: [
      { raw: cnPhb, library: "official" },
      { raw: cnXphb, library: "official" },
    ],
    sideDataEntries: [sidePhb, sideXphb],
    books: BOOKS,
  });

  assert.deepEqual(res.counts, {
    total: 2,
    bilingual: 2,
    enOnly: 0,
    zhOnly: 0,
    conflicts: 0,
    withSideData: 2,
  });

  const phbEntry = res.index.find(e => e.source === "PHB");
  const xphbEntry = res.index.find(e => e.source === "XPHB");
  assert.equal(phbEntry.rulesEdition, "2014");
  assert.equal(phbEntry.concentration, false); // Derived from English raw structure, not Chinese!
  assert.equal(xphbEntry.rulesEdition, "2024");
  assert.equal(res.shards.get(phbEntry.bucket)[phbEntry.key].sideData.source, "PHB");
  assert.equal(res.shards.get(xphbEntry.bucket)[xphbEntry.key].sideData.source, "XPHB");
});

test("pairSpellDataset handles conflicts, _copy skips, en-only, and zh-only ours deterministically", () => {
  const res1 = pairSpellDataset({
    englishEntries: [
      // Duplicate English key -> conflict
      { raw: { name: "DupEn", source: "PHB", level: 1, school: "A" }, library: "english" },
      { raw: { name: "DupEn", source: "PHB", level: 1, school: "A" }, library: "english" },
      // Level mismatch with Chinese -> conflict logged, English retained as en-only
      { raw: { name: "LevelMismatch", source: "PHB", page: 100, level: 2, school: "V" }, library: "english" },
      // Page mismatch in official -> conflict logged, English retained as en-only
      { raw: { name: "PageMismatch", source: "PHB", page: 101, level: 3, school: "V" }, library: "english" },
      // Clean en-only spell
      { raw: { name: "OnlyEnglish", source: "XGE", level: 4, school: "E", meta: { ritual: true } }, library: "english" },
      // Inherited _copy -> skipped
      { raw: { name: "CopiedEn", source: "PHB", _copy: { name: "Fireball", source: "PHB" } }, library: "english" },
    ],
    chineseEntries: [
      { raw: { name: "英文重复", ENG_name: "DupEn", source: "PHB", level: 1, school: "A" }, library: "official" },
      { raw: { name: "环阶不符", ENG_name: "LevelMismatch", source: "PHB", page: 100, level: 9, school: "V" }, library: "official" },
      { raw: { name: "页码不符", ENG_name: "PageMismatch", source: "PHB", page: 299, level: 3, school: "V" }, library: "official" },
      // Duplicate Chinese entries in ours
      { raw: { name: "糖分冲刺", ENG_name: "Sugar Rush", source: "OursLLTT", level: 2, school: "T" }, library: "ours" },
      { raw: { name: "糖分冲刺（2）", ENG_name: "Sugar Rush", source: "OursLLTT", level: 2, school: "T" }, library: "ours" },
      // Valid zh-only ours without ENG_name
      { raw: { name: "构装体瘫痪术", source: "OursCotO", level: 4, school: "T" }, library: "ours" },
      // Third-party missing English match -> zh-only
      { raw: { name: "激怒", ENG_name: "Enrage", source: "BloodSS", level: 3, school: "N" }, library: "third-party", sourceMeta: { edition: "classic" } },
      // Third-party _copy -> skipped
      { raw: { name: "复制法术", source: "Third", _copy: { name: "Base" } }, library: "third-party" },
    ],
    books: BOOKS,
  });

  assert.equal(res1.counts.bilingual, 0);
  assert.equal(res1.counts.enOnly, 3); // LevelMismatch, PageMismatch, OnlyEnglish
  assert.equal(res1.counts.zhOnly, 2); // OursCotO + BloodSS
  assert.equal(res1.counts.conflicts, 7); // 2 DupEn EN + 1 DupEn CN + 1 LevelMismatch + 1 PageMismatch + 2 Sugar Rush

  const onlyEn = res1.index.find(e => e.englishName === "OnlyEnglish");
  assert.equal(onlyEn.ritual, true);
  assert.equal(onlyEn.pairingStatus, "en-only");

  const oursSpell = res1.index.find(e => e.source === "OursCotO");
  assert.equal(oursSpell.key, "spell|ourscoto|zh:构装体瘫痪术");
  assert.equal(oursSpell.pairingStatus, "zh-only");

  const bloodSpell = res1.index.find(e => e.source === "BloodSS");
  assert.equal(bloodSpell.rulesEdition, "2014");
  assert.equal(bloodSpell.pairingStatus, "zh-only");

  // Reversed input order must yield identical index & audit ordering
  const res2 = pairSpellDataset({
    englishEntries: [
      { raw: { name: "CopiedEn", source: "PHB", _copy: { name: "Fireball", source: "PHB" } }, library: "english" },
      { raw: { name: "OnlyEnglish", source: "XGE", level: 4, school: "E", meta: { ritual: true } }, library: "english" },
      { raw: { name: "PageMismatch", source: "PHB", page: 101, level: 3, school: "V" }, library: "english" },
      { raw: { name: "LevelMismatch", source: "PHB", page: 100, level: 2, school: "V" }, library: "english" },
      { raw: { name: "DupEn", source: "PHB", level: 1, school: "A" }, library: "english" },
      { raw: { name: "DupEn", source: "PHB", level: 1, school: "A" }, library: "english" },
    ],
    chineseEntries: [
      { raw: { name: "复制法术", source: "Third", _copy: { name: "Base" } }, library: "third-party" },
      { raw: { name: "激怒", ENG_name: "Enrage", source: "BloodSS", level: 3, school: "N" }, library: "third-party", sourceMeta: { edition: "classic" } },
      { raw: { name: "构装体瘫痪术", source: "OursCotO", level: 4, school: "T" }, library: "ours" },
      { raw: { name: "糖分冲刺（2）", ENG_name: "Sugar Rush", source: "OursLLTT", level: 2, school: "T" }, library: "ours" },
      { raw: { name: "糖分冲刺", ENG_name: "Sugar Rush", source: "OursLLTT", level: 2, school: "T" }, library: "ours" },
      { raw: { name: "页码不符", ENG_name: "PageMismatch", source: "PHB", page: 299, level: 3, school: "V" }, library: "official" },
      { raw: { name: "环阶不符", ENG_name: "LevelMismatch", source: "PHB", page: 100, level: 9, school: "V" }, library: "official" },
      { raw: { name: "英文重复", ENG_name: "DupEn", source: "PHB", level: 1, school: "A" }, library: "official" },
    ],
    books: BOOKS,
  });

  assert.deepEqual(res1.index, res2.index);
  assert.deepEqual(res1.audit, res2.audit);
});
