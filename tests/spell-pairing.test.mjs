import test from "node:test";
import assert from "node:assert/strict";

import { pairSpellDataset } from "../module/scripts/domain/builder/spell-pairing.mjs";
import { convertSpellRecord } from "../module/scripts/domain/spell-converter.mjs";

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

test("pairSpellDataset expands _copy/_mod, disambiguates ours revisions, attaches zh-only sideData, and flags true conflicts", () => {
  const res1 = pairSpellDataset({
    englishEntries: [
      // Duplicate English key -> conflict
      { raw: { name: "DupEn", source: "PHB", level: 1, school: "A" }, library: "english" },
      { raw: { name: "DupEn", source: "PHB", level: 1, school: "A" }, library: "english" },
      // Level mismatch with Chinese -> conflict logged, English retained as en-only
      { raw: { name: "LevelMismatch", source: "PHB", page: 100, level: 2, school: "V" }, library: "english" },
      // Page mismatch in official -> conflict logged, English retained as en-only
      { raw: { name: "PageMismatch", source: "PHB", page: 101, level: 3, school: "V" }, library: "english" },
      // Clean en-only spell + valid _copy child inheriting from it
      { raw: { name: "OnlyEnglish", source: "XGE", level: 4, school: "E", meta: { ritual: true } }, library: "english" },
      { raw: { name: "ExpandedCopyEn", source: "TCE", _copy: { name: "OnlyEnglish", source: "XGE" } }, library: "english" },
      // Inherited _copy with missing parent -> skipped (`copy-parent-not-found`)
      { raw: { name: "CopiedEn", source: "PHB", _copy: { name: "Fireball", source: "PHB" } }, library: "english" },
    ],
    chineseEntries: [
      { raw: { name: "英文重复", ENG_name: "DupEn", source: "PHB", level: 1, school: "A" }, library: "official" },
      { raw: { name: "环阶不符", ENG_name: "LevelMismatch", source: "PHB", page: 100, level: 9, school: "V" }, library: "official" },
      { raw: { name: "页码不符", ENG_name: "PageMismatch", source: "PHB", page: 299, level: 3, school: "V" }, library: "official" },
      // Same ENG_name in official -> still a conflict (not homebrew)
      { raw: { name: "官方重名甲", ENG_name: "OfficialDup", source: "PHB", level: 1, school: "A" }, library: "official" },
      { raw: { name: "官方重名乙", ENG_name: "OfficialDup", source: "PHB", level: 1, school: "A" }, library: "official" },
      // Distinct Chinese revisions sharing ENG_name in ours -> disambiguated cleanly!
      { raw: { name: "糖分冲刺", ENG_name: "Sugar Rush", source: "OursLLTT", level: 2, school: "T" }, library: "ours" },
      { raw: { name: "糖分冲刺（2）", ENG_name: "Sugar Rush", source: "OursLLTT", level: 2, school: "T" }, library: "ours" },
      // Identical Chinese name AND ENG_name in ours -> genuine conflict!
      { raw: { name: "真重复", ENG_name: "TrueDup", source: "OursLLTT", level: 1, school: "V" }, library: "ours" },
      { raw: { name: "真重复", ENG_name: "TrueDup", source: "OursLLTT", level: 1, school: "V" }, library: "ours" },
      // Valid zh-only ours without ENG_name
      {
        raw: {
          name: "构装体瘫痪术",
          source: "OursCotO",
          level: 4,
          school: "T",
          time: [{ number: 1, unit: "action" }],
          range: { type: "point", distance: { type: "feet", amount: 60 } },
          duration: [{ type: "timed", concentration: true, duration: { type: "minute", amount: 1 } }],
          entries: ["使目标构装体陷入麻痹。"],
        },
        library: "ours",
      },
      // Third-party missing English match -> zh-only + valid third-party _copy child
      { raw: { name: "激怒", ENG_name: "Enrage", source: "BloodSS", level: 3, school: "N" }, library: "third-party", sourceMeta: { edition: "classic" } },
      { raw: { name: "高阶激怒", ENG_name: "Greater Enrage", source: "BloodSS", level: 5, _copy: { name: "激怒", ENG_name: "Enrage", source: "BloodSS" } }, library: "third-party", sourceMeta: { edition: "classic" } },
      // Third-party _copy missing parent -> skipped (`copy-parent-not-found`)
      { raw: { name: "复制法术", source: "Third", _copy: { name: "Base" } }, library: "third-party" },
    ],
    sideDataEntries: [
      // Chinese-named sideData for zh-only ours spell without ENG_name
      {
        name: "构装体瘫痪术",
        source: "OursCotO",
        activities: [{ type: "save", save: { ability: ["con"], dc: { calculation: "spellcasting" } } }],
        effects: [{ name: "构装麻痹", statuses: ["paralyzed"] }],
      },
      // Revision-specific sideData targeting `糖分冲刺（2）` only
      {
        name: "糖分冲刺（2）",
        ENG_name: "Sugar Rush",
        source: "OursLLTT",
        activities: [{ type: "utility", name: "冲刺V2" }],
      },
    ],
    books: BOOKS,
  });

  assert.equal(res1.counts.bilingual, 0);
  assert.equal(res1.counts.enOnly, 4); // LevelMismatch, PageMismatch, OnlyEnglish, ExpandedCopyEn
  assert.equal(res1.counts.zhOnly, 5); // 2 Sugar Rush + OursCotO + Enrage + Greater Enrage
  assert.equal(res1.counts.conflicts, 9); // 2 DupEn EN + 1 DupEn CN + 1 LevelMismatch + 1 PageMismatch + 2 OfficialDup + 2 TrueDup
  assert.equal(res1.counts.withSideData, 2); // OursCotO + Sugar Rush (2)
  assert.ok(res1.audit.some(r => r.reason === "copy-parent-not-found" && r.englishName === "CopiedEn"));
  assert.ok(res1.audit.some(r => r.reason === "copy-parent-not-found" && r.chineseName === "复制法术"));

  const expandedEn = res1.index.find(e => e.englishName === "ExpandedCopyEn");
  assert.equal(expandedEn?.ritual, true);
  assert.equal(expandedEn?.school, "E");

  const sugarV1 = res1.index.find(e => e.chineseName === "糖分冲刺");
  const sugarV2 = res1.index.find(e => e.chineseName === "糖分冲刺（2）");
  assert.equal(sugarV1?.key, "spell|ourslltt|sugar rush~zh:糖分冲刺");
  assert.equal(sugarV2?.key, "spell|ourslltt|sugar rush~zh:糖分冲刺（2）");
  assert.equal(sugarV1?.hasSideData, false); // Revision-specific sideData did not bleed to V1
  assert.equal(sugarV2?.hasSideData, true);

  const oursSpell = res1.index.find(e => e.source === "OursCotO");
  assert.equal(oursSpell.key, "spell|ourscoto|zh:构装体瘫痪术");
  assert.equal(oursSpell.pairingStatus, "zh-only");
  assert.equal(oursSpell.hasSideData, true);

  const oursShard = res1.shards.get(oursSpell.bucket)[oursSpell.key];
  const convertedOurs = convertSpellRecord(oursShard, { snapshotId: "snap-test" });
  assert.equal(convertedOurs.document.flags.neptunium.automationSource, "side-data");
  assert.equal(Object.values(convertedOurs.document.system.activities)[0]?.type, "save");
  assert.equal(convertedOurs.document.effects.length, 1);

  const greaterEnrage = res1.index.find(e => e.chineseName === "高阶激怒");
  assert.equal(greaterEnrage?.school, "N");
  assert.equal(greaterEnrage?.level, 5);
  assert.equal(greaterEnrage?.rulesEdition, "2014");

  // Reversed input order must yield identical index & audit ordering
  const res2 = pairSpellDataset({
    englishEntries: [
      { raw: { name: "CopiedEn", source: "PHB", _copy: { name: "Fireball", source: "PHB" } }, library: "english" },
      { raw: { name: "ExpandedCopyEn", source: "TCE", _copy: { name: "OnlyEnglish", source: "XGE" } }, library: "english" },
      { raw: { name: "OnlyEnglish", source: "XGE", level: 4, school: "E", meta: { ritual: true } }, library: "english" },
      { raw: { name: "PageMismatch", source: "PHB", page: 101, level: 3, school: "V" }, library: "english" },
      { raw: { name: "LevelMismatch", source: "PHB", page: 100, level: 2, school: "V" }, library: "english" },
      { raw: { name: "DupEn", source: "PHB", level: 1, school: "A" }, library: "english" },
      { raw: { name: "DupEn", source: "PHB", level: 1, school: "A" }, library: "english" },
    ],
    chineseEntries: [
      { raw: { name: "复制法术", source: "Third", _copy: { name: "Base" } }, library: "third-party" },
      { raw: { name: "高阶激怒", ENG_name: "Greater Enrage", source: "BloodSS", level: 5, _copy: { name: "激怒", ENG_name: "Enrage", source: "BloodSS" } }, library: "third-party", sourceMeta: { edition: "classic" } },
      { raw: { name: "激怒", ENG_name: "Enrage", source: "BloodSS", level: 3, school: "N" }, library: "third-party", sourceMeta: { edition: "classic" } },
      {
        raw: {
          name: "构装体瘫痪术",
          source: "OursCotO",
          level: 4,
          school: "T",
          time: [{ number: 1, unit: "action" }],
          range: { type: "point", distance: { type: "feet", amount: 60 } },
          duration: [{ type: "timed", concentration: true, duration: { type: "minute", amount: 1 } }],
          entries: ["使目标构装体陷入麻痹。"],
        },
        library: "ours",
      },
      { raw: { name: "真重复", ENG_name: "TrueDup", source: "OursLLTT", level: 1, school: "V" }, library: "ours" },
      { raw: { name: "真重复", ENG_name: "TrueDup", source: "OursLLTT", level: 1, school: "V" }, library: "ours" },
      { raw: { name: "糖分冲刺（2）", ENG_name: "Sugar Rush", source: "OursLLTT", level: 2, school: "T" }, library: "ours" },
      { raw: { name: "糖分冲刺", ENG_name: "Sugar Rush", source: "OursLLTT", level: 2, school: "T" }, library: "ours" },
      { raw: { name: "官方重名乙", ENG_name: "OfficialDup", source: "PHB", level: 1, school: "A" }, library: "official" },
      { raw: { name: "官方重名甲", ENG_name: "OfficialDup", source: "PHB", level: 1, school: "A" }, library: "official" },
      { raw: { name: "页码不符", ENG_name: "PageMismatch", source: "PHB", page: 299, level: 3, school: "V" }, library: "official" },
      { raw: { name: "环阶不符", ENG_name: "LevelMismatch", source: "PHB", page: 100, level: 9, school: "V" }, library: "official" },
      { raw: { name: "英文重复", ENG_name: "DupEn", source: "PHB", level: 1, school: "A" }, library: "official" },
    ],
    sideDataEntries: [
      {
        name: "糖分冲刺（2）",
        ENG_name: "Sugar Rush",
        source: "OursLLTT",
        activities: [{ type: "utility", name: "冲刺V2" }],
      },
      {
        name: "构装体瘫痪术",
        source: "OursCotO",
        activities: [{ type: "save", save: { ability: ["con"], dc: { calculation: "spellcasting" } } }],
        effects: [{ name: "构装麻痹", statuses: ["paralyzed"] }],
      },
    ],
    books: BOOKS,
  });

  assert.deepEqual(res1.index, res2.index);
  assert.deepEqual(res1.audit, res2.audit);
});
