import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { convertSpellRecord } from "../module/scripts/domain/spell-converter.mjs";
import { runAuditSpellsCli } from "../tools/audit-spells.mjs";
import {
  auditSingleSpell,
  auditSpellCorpus,
  classifySpellArchetype,
  classifyTemplateCandidates,
  compareAgainstReferenceSpells,
  renderSpellAuditMarkdown,
} from "../tools/lib/spell-auditor.mjs";
import { exportReferenceSpellsFromPacks } from "../tools/probes/export-reference-spells.mjs";
import { root } from "../tools/workspace.mjs";
import { makeSpellRecordFromShorthand } from "./helpers/uni-fixture.mjs";

function makeSpellRecord({
  source = "PHB",
  rulesEdition = "2014",
  library = "official",
  pairingStatus = "bilingual",
  englishName = "Test Spell",
  chineseName = "测试法术",
  english = null,
  chinese = null,
  sideData = null,
}) {
  const enPart = englishName ? englishName.toLowerCase() : `zh:${chineseName}`;
  return makeSpellRecordFromShorthand({
    id: `spell:${source.toLowerCase()}:${enPart}`,
    source,
    rulesEdition,
    library,
    pairingStatus,
    englishName,
    chineseName,
    english,
    chinese,
    sideData,
  });
}

function convertAndAudit(record) {
  const res = convertSpellRecord(record, { snapshotId: "test-snap" });
  return {
    entry: {
      record,
      document: res.document,
      warnings: res.warnings,
      degraded: res.degraded,
    },
    report: auditSingleSpell({
      record,
      document: res.document,
      warnings: res.warnings,
      degraded: res.degraded,
    }),
  };
}

test("Rule-7 architectural independence: spell-auditor.mjs does not import converter or semantics parsers", async () => {
  const src = await readFile(join(root, "tools/lib/spell-auditor.mjs"), "utf8");
  const importSpecifiers = [...src.matchAll(/(?:import|export)\s+[\s\S]*?\bfrom\s+["']([^"']+)["']/g)].map(m => m[1]);
  assert.deepEqual(importSpecifiers, ["../../module/scripts/domain/conversion-notice.mjs", "./corpus-linter.mjs"]);
});

test("clean combat spell (Fireball) passes L0–L3 and classifies as simple-combat", () => {
  const fireball = makeSpellRecord({
    source: "XPHB",
    rulesEdition: "2024",
    englishName: "Fireball",
    chineseName: "火球术",
    english: {
      name: "Fireball",
      source: "XPHB",
      level: 3,
      school: "V",
      time: [{ number: 1, unit: "action" }],
      range: { type: "point", distance: { type: "feet", amount: 150 } },
      components: { v: true, s: true, m: "a ball of bat guano and sulfur" },
      duration: [{ type: "instant" }],
      damageInflict: ["fire"],
      savingThrow: ["dexterity"],
      areaTags: ["S"],
      entries: [
        "Each creature in a 20-foot-radius Sphere centered on that point makes a Dexterity saving throw, taking {@damage 8d6} fire damage on a failed save or half as much damage on a successful one.",
      ],
      entriesHigherLevel: [
        { type: "entries", name: "Using a Higher-Level Spell Slot", entries: ["The damage increases by {@scaledamage 8d6|3-9|1d6} for each spell slot level above 3."] },
      ],
    },
    chinese: {
      name: "火球术",
      ENG_name: "Fireball",
      source: "XPHB",
      level: 3,
      school: "V",
      entries: ["火焰伤害。"],
    },
  });

  const { report } = convertAndAudit(fireball);
  assert.equal(report.archetype, "simple-combat");
  assert.equal(report.passL0, true);
  assert.equal(report.passL1, true);
  assert.equal(report.passL2, true);
  assert.equal(report.passL3, true);
  assert.equal(report.highestCleanTier, "L3");
  assert.equal(report.findings.length, 0);
});

test("L2_SUSPECT_FALSE_CONDITION catches English mismatches and zh-only exclusion phrases without flagging valid conditions", () => {
  // 1. English Haste: converter no longer invents false condition, while auditor catches synthetic mismatch -> error
  const haste = makeSpellRecord({
    source: "PHB",
    rulesEdition: "2014",
    englishName: "Haste",
    chineseName: "加速术",
    english: {
      name: "Haste",
      source: "PHB",
      level: 3,
      school: "T",
      time: [{ number: 1, unit: "action" }],
      range: { type: "point", distance: { type: "feet", amount: 30 } },
      duration: [{ type: "timed", duration: { type: "minute", amount: 1 }, concentration: true }],
      conditionInflict: [],
      entries: ["When the spell ends, the target becomes {@condition incapacitated} until after its next turn."],
    },
  });
  assert.equal(convertAndAudit(haste).report.findings.some(f => f.code === "L2_SUSPECT_FALSE_CONDITION"), false);
  const hasteConverted = convertSpellRecord(haste, { snapshotId: "test-snap" });
  const hasteBrokenDoc = structuredClone(hasteConverted.document);
  hasteBrokenDoc.effects = [{ _id: "effhaste00000001", name: "Incapacitated", statuses: ["incapacitated"] }];
  const hasteRep = auditSingleSpell({ record: haste, document: hasteBrokenDoc, warnings: [], degraded: false });
  const hasteFinding = hasteRep.findings.find(f => f.code === "L2_SUSPECT_FALSE_CONDITION");
  assert.ok(hasteFinding);
  assert.equal(hasteFinding.severity, "error");
  assert.equal(hasteRep.passL2, false);

  // 2. English Protection from Poison: converter suppresses cure context, while auditor catches synthetic mismatch -> error
  const protPoison = makeSpellRecord({
    source: "XPHB",
    rulesEdition: "2024",
    englishName: "Protection from Poison",
    chineseName: "防毒术",
    english: {
      name: "Protection from Poison",
      source: "XPHB",
      level: 2,
      school: "A",
      time: [{ number: 1, unit: "action" }],
      range: { type: "point", distance: { type: "touch" } },
      duration: [{ type: "timed", duration: { type: "hour", amount: 1 } }],
      conditionInflict: [],
      entries: ["You neutralize the {@condition poisoned} condition affecting the target."],
    },
  });
  assert.equal(convertAndAudit(protPoison).report.findings.some(f => f.code === "L2_SUSPECT_FALSE_CONDITION"), false);
  const protConverted = convertSpellRecord(protPoison, { snapshotId: "test-snap" });
  const protBrokenDoc = structuredClone(protConverted.document);
  protBrokenDoc.effects = [{ _id: "effprot000000001", name: "Poisoned", statuses: ["poisoned"] }];
  assert.equal(
    auditSingleSpell({ record: protPoison, document: protBrokenDoc, warnings: [], degraded: false })
      .findings.some(f => f.code === "L2_SUSPECT_FALSE_CONDITION" && f.severity === "error"),
    true,
  );

  // 3. English Hold Person: conditionInflict includes paralyzed -> clean
  const holdPerson = makeSpellRecord({
    source: "XPHB",
    rulesEdition: "2024",
    englishName: "Hold Person",
    chineseName: "定身类人",
    english: {
      name: "Hold Person",
      source: "XPHB",
      level: 2,
      school: "E",
      time: [{ number: 1, unit: "action" }],
      range: { type: "point", distance: { type: "feet", amount: 60 } },
      duration: [{ type: "timed", duration: { type: "minute", amount: 1 }, concentration: true }],
      savingThrow: ["wisdom"],
      conditionInflict: ["paralyzed"],
      entries: ["The target makes a Wisdom saving throw or has the {@condition Paralyzed} condition."],
    },
  });
  assert.equal(
    convertAndAudit(holdPerson).report.findings.some(f => f.code === "L2_SUSPECT_FALSE_CONDITION"),
    false,
  );

  // 4. zh-only exclusion phrasing: converter suppresses immunity context, while auditor flags synthetic effect -> warning
  const zhImmune = makeSpellRecord({
    source: "HB",
    rulesEdition: "2014",
    library: "third-party",
    pairingStatus: "zh-only",
    englishName: null,
    chineseName: "无畏光环",
    chinese: {
      name: "无畏光环",
      source: "HB",
      level: 2,
      school: "A",
      time: [{ number: 1, unit: "action" }],
      range: { type: "point", distance: { type: "feet", amount: 30 } },
      duration: [{ type: "timed", duration: { type: "minute", amount: 1 } }],
      entries: ["目标在法术持续期间免疫{@condition 恐慌}状态。"],
    },
  });
  assert.equal(convertAndAudit(zhImmune).report.findings.some(f => f.code === "L2_SUSPECT_FALSE_CONDITION"), false);
  const zhImmuneConverted = convertSpellRecord(zhImmune, { snapshotId: "test-snap" });
  assert.equal(zhImmuneConverted.document.effects.length, 1);
  assert.deepEqual(zhImmuneConverted.document.effects[0].statuses, []);
  assert.deepEqual(zhImmuneConverted.document.effects[0].changes, [
    { key: "system.traits.ci.value", mode: 2, value: "frightened" },
  ]);
  const zhImmuneBrokenDoc = structuredClone(zhImmuneConverted.document);
  zhImmuneBrokenDoc.effects = [{ _id: "effzhimm00000001", name: "Frightened", statuses: ["frightened"] }];
  const zhImmuneFinding = auditSingleSpell({
    record: zhImmune,
    document: zhImmuneBrokenDoc,
    warnings: [],
    degraded: false,
  }).findings.find(f => f.code === "L2_SUSPECT_FALSE_CONDITION");
  assert.ok(zhImmuneFinding);
  assert.equal(zhImmuneFinding.severity, "warning");

  // 5. zh-only valid conditionInflict with Chinese condition name -> clean
  const zhValidBlind = makeSpellRecord({
    source: "HB",
    rulesEdition: "2014",
    library: "third-party",
    pairingStatus: "zh-only",
    englishName: null,
    chineseName: "致盲射线",
    chinese: {
      name: "致盲射线",
      source: "HB",
      level: 1,
      school: "E",
      time: [{ number: 1, unit: "action" }],
      range: { type: "point", distance: { type: "feet", amount: 60 } },
      duration: [{ type: "timed", duration: { type: "minute", amount: 1 } }],
      savingThrow: ["constitution"],
      conditionInflict: ["目盲"],
      entries: ["目标必须进行体质豁免，失败则陷入{@condition 目盲}状态。"],
    },
  });
  assert.equal(
    convertAndAudit(zhValidBlind).report.findings.some(f => f.code === "L2_SUSPECT_FALSE_CONDITION"),
    false,
  );

  // 6. zh-only save-success negation text with matching conditionInflict -> clean (no false alarm)
  const zhProneWithMeta = makeSpellRecord({
    source: "HB",
    rulesEdition: "2014",
    library: "third-party",
    pairingStatus: "zh-only",
    englishName: null,
    chineseName: "震地波",
    chinese: {
      name: "震地波",
      source: "HB",
      level: 1,
      school: "V",
      time: [{ number: 1, unit: "action" }],
      range: { type: "point", distance: { type: "feet", amount: 30 } },
      duration: [{ type: "instant" }],
      savingThrow: ["strength"],
      conditionInflict: ["倒地"],
      entries: ["目标必须进行力量豁免，失败则陷入{@condition 倒地}状态，成功时不会陷入{@condition 倒地}。"],
    },
  });
  assert.equal(
    convertAndAudit(zhProneWithMeta).report.findings.some(f => f.code === "L2_SUSPECT_FALSE_CONDITION"),
    false,
  );
});

test("L0 formula checks flag double-level and double-scaling without false positives on Armor of Agathys", () => {
  // Booming Blade style double level formula: explicit sideData opt-in sanitizes it, while auditor catches un-normalized doc
  const doubleLevel = makeSpellRecord({
    source: "TCE",
    rulesEdition: "2014",
    englishName: "Booming Blade",
    chineseName: "轰雷剑",
    english: {
      name: "Booming Blade",
      source: "TCE",
      level: 0,
      school: "V",
      time: [{ number: 1, unit: "action" }],
      range: { type: "point", distance: { type: "feet", amount: 5 } },
      duration: [{ type: "timed", duration: { type: "round", amount: 1 } }],
      entries: ["Deals thunder damage."],
    },
    sideData: {
      name: "Booming Blade",
      source: "TCE",
      activities: [
        {
          type: "damage",
          damage: {
            parts: [
              {
                custom: { enabled: true, formula: "(floor(((@details.level + @attributes.spell.level) + 1) / 6))d8" },
                types: ["thunder"],
              },
            ],
          },
        },
      ],
    },
  });
  const dlOptIn = convertSpellRecord(doubleLevel, { snapshotId: "test-snap", useUpstreamSpellSideData: true });
  assert.equal(
    auditSingleSpell({ record: doubleLevel, document: dlOptIn.document, warnings: dlOptIn.warnings, degraded: dlOptIn.degraded })
      .findings.some(f => f.code === "L0_DOUBLE_LEVEL_FORMULA"),
    false,
  );
  const dlConverted = dlOptIn;
  const dlBrokenDoc = structuredClone(dlConverted.document);
  const firstDlActId = Object.keys(dlBrokenDoc.system.activities)[0];
  dlBrokenDoc.system.activities[firstDlActId].damage.parts[0].custom.formula =
    "(floor(((@details.level + @attributes.spell.level) + 1) / 6))d8";
  const dlRep = auditSingleSpell({ record: doubleLevel, document: dlBrokenDoc, warnings: [], degraded: false });
  assert.equal(dlRep.findings.some(f => f.code === "L0_DOUBLE_LEVEL_FORMULA"), true);
  assert.equal(dlRep.passL0, false);

  // Normal cantrip formula -> clean
  const normalCantrip = makeSpellRecord({
    source: "TCE",
    rulesEdition: "2014",
    englishName: "Normal Cantrip",
    chineseName: "正常戏法",
    english: {
      name: "Normal Cantrip",
      source: "TCE",
      level: 0,
      school: "V",
      time: [{ number: 1, unit: "action" }],
      range: { type: "point", distance: { type: "feet", amount: 5 } },
      duration: [{ type: "instant" }],
      entries: ["Deals thunder damage."],
    },
    sideData: {
      name: "Normal Cantrip",
      source: "TCE",
      activities: [
        {
          type: "damage",
          damage: {
            parts: [
              {
                custom: { enabled: true, formula: "(floor((@details.level + 1) / 6))d8" },
                types: ["thunder"],
              },
            ],
          },
        },
      ],
    },
  });
  assert.equal(convertAndAudit(normalCantrip).report.findings.some(f => f.code === "L0_DOUBLE_LEVEL_FORMULA"), false);

  // Double scaling: custom.enabled === true + @item.level + scaling.mode
  const doubleScaled = makeSpellRecord({
    source: "HB",
    library: "ours",
    rulesEdition: "2024",
    englishName: "Double Scaled",
    chineseName: "双倍升环",
    english: {
      name: "Double Scaled",
      source: "HB",
      level: 1,
      school: "A",
      time: [{ number: 1, unit: "action" }],
      range: { type: "point", distance: { type: "self" } },
      duration: [{ type: "timed", duration: { type: "hour", amount: 1 } }],
      entries: ["Test."],
    },
    sideData: {
      name: "Double Scaled",
      source: "HB",
      activities: [
        {
          type: "damage",
          damage: {
            parts: [
              {
                custom: { enabled: true, formula: "5 * @item.level" },
                types: ["cold"],
                scaling: { mode: "whole", formula: "5" },
              },
            ],
          },
        },
      ],
    },
  });
  assert.equal(
    convertAndAudit(doubleScaled).report.findings.some(f => f.code === "L0_DOUBLE_SCALING_FORMULA"),
    true,
  );

  // Armor of Agathys style: custom.enabled === false -> NOT flagged
  const agathysLike = makeSpellRecord({
    source: "XPHB",
    rulesEdition: "2024",
    englishName: "Armor of Agathys",
    chineseName: "艾嘉西斯之铠",
    english: {
      name: "Armor of Agathys",
      source: "XPHB",
      level: 1,
      school: "A",
      time: [{ number: 1, unit: "bonus" }],
      range: { type: "point", distance: { type: "self" } },
      duration: [{ type: "timed", duration: { type: "hour", amount: 1 } }],
      entries: ["Gain 5 temporary hit points."],
    },
    sideData: {
      name: "Armor of Agathys",
      source: "XPHB",
      activities: [
        {
          name: "Cast",
          type: "heal",
          healing: {
            bonus: "5",
            types: ["temphp"],
            custom: { enabled: false, formula: "5 * @item.level" },
            scaling: { mode: "whole", formula: "5" },
          },
        },
      ],
    },
  });
  assert.equal(
    convertAndAudit(agathysLike).report.findings.some(f => f.code === "L0_DOUBLE_SCALING_FORMULA"),
    false,
  );
});

test("L1 checks catch blank school, ft range fallback, multi-save truncation, missing templates, scaling issues, and zh-only prose gaps", () => {
  // Blank school still flagged by converter, while "ft" range, multi-save, and wall template now convert cleanly;
  // auditor catches synthetic regressions on range fallback, truncated saves, and missing templates.
  const tricky = makeSpellRecord({
    source: "HB",
    rulesEdition: "unknown",
    library: "third-party",
    pairingStatus: "zh-only",
    englishName: null,
    chineseName: "灵能混乱之墙",
    chinese: {
      name: "灵能混乱之墙",
      source: "HB",
      level: 4,
      school: "TP",
      time: [{ number: 1, unit: "action" }],
      range: { type: "point", distance: { type: "ft", amount: 90 } },
      duration: [{ type: "timed", duration: { type: "minute", amount: 1 }, concentration: true }],
      savingThrow: ["dexterity", "constitution"],
      areaTags: ["W"],
      entries: ["造出一道 60 尺长、20 尺高的灵能之墙。生物须进行敏捷豁免，失败受到 4d8 点心灵伤害，随后须进行体质豁免。"],
    },
  });
  const trickyConverted = convertSpellRecord(tricky, { snapshotId: "test-snap" });
  assert.equal(trickyConverted.document.system.range.units, "ft");
  assert.equal(trickyConverted.document.system.target.template.type, "wall");
  assert.deepEqual(
    Object.values(trickyConverted.document.system.activities)[0].save.ability,
    ["dex", "con"],
  );
  const trickyCodes = new Set(auditSingleSpell({
    record: tricky,
    document: trickyConverted.document,
    warnings: trickyConverted.warnings,
    degraded: false,
  }).findings.map(f => f.code));
  assert.equal(trickyCodes.has("L1_BLANK_SCHOOL"), true);
  assert.equal(trickyCodes.has("L1_RANGE_FALLBACK_SPEC"), false);
  assert.equal(trickyCodes.has("L1_MULTI_SAVE_TRUNCATED"), false);
  assert.equal(trickyCodes.has("L1_AOE_META_NO_TEMPLATE"), false);

  const trickyBrokenDoc = structuredClone(trickyConverted.document);
  trickyBrokenDoc.system.range = { value: null, units: "spec", special: "" };
  trickyBrokenDoc.system.target.template = { type: "", size: "", width: "", height: "", units: "ft", count: "", contiguous: false };
  const firstTrickyActId = Object.keys(trickyBrokenDoc.system.activities)[0];
  trickyBrokenDoc.system.activities[firstTrickyActId].save.ability = ["dex"];
  const brokenTrickyCodes = new Set(auditSingleSpell({
    record: tricky,
    document: trickyBrokenDoc,
    warnings: [{ code: "spell-range-distance-unknown", params: { distance: "ft", label: "ft" } }],
    degraded: false,
  }).findings.map(f => f.code));
  assert.equal(brokenTrickyCodes.has("L1_RANGE_FALLBACK_SPEC"), true);
  assert.equal(brokenTrickyCodes.has("L1_MULTI_SAVE_TRUNCATED"), true);
  assert.equal(brokenTrickyCodes.has("L1_AOE_META_NO_TEMPLATE"), true);

  // Attack + AoE (Ice Knife style): converter extracts template, while auditor flags missing template on broken doc
  const iceKnifeLike = makeSpellRecord({
    source: "XPHB",
    rulesEdition: "2024",
    englishName: "Ice Shard",
    chineseName: "冰飞刀",
    english: {
      name: "Ice Shard",
      source: "XPHB",
      level: 1,
      school: "C",
      time: [{ number: 1, unit: "action" }],
      range: { type: "point", distance: { type: "feet", amount: 60 } },
      duration: [{ type: "instant" }],
      spellAttack: ["R"],
      savingThrow: ["dexterity"],
      damageInflict: ["piercing", "cold"],
      areaTags: ["S"],
      entries: ["Make a ranged spell attack dealing {@damage 1d10} piercing damage. The shard explodes in a 5-foot radius; each creature makes a Dexterity saving throw or takes {@damage 2d6} cold damage."],
    },
  });
  const iceConv = convertSpellRecord(iceKnifeLike, { snapshotId: "test-snap" });
  assert.equal(iceConv.document.system.target.template.type, "radius");
  assert.equal(iceConv.document.system.target.template.size, "5");
  const iceBrokenDoc = structuredClone(iceConv.document);
  iceBrokenDoc.system.target.template = { type: "", size: "", width: "", height: "", units: "ft", count: "", contiguous: false };
  const aoeFinding = auditSingleSpell({
    record: iceKnifeLike,
    document: iceBrokenDoc,
    warnings: [],
    degraded: false,
  }).findings.find(f => f.code === "L1_AOE_META_NO_TEMPLATE");
  assert.ok(aoeFinding);
  assert.match(aoeFinding.detail, /attack-with-aoe/);

  // Upcast damage missing scaling vs non-damage upcast (Charm Person)
  const upcastMissing = makeSpellRecord({
    source: "HB",
    rulesEdition: "2014",
    library: "third-party",
    pairingStatus: "zh-only",
    englishName: null,
    chineseName: "错位升环弹",
    chinese: {
      name: "错位升环弹",
      source: "HB",
      level: 1,
      school: "V",
      time: [{ number: 1, unit: "action" }],
      range: { type: "point", distance: { type: "feet", amount: 60 } },
      duration: [{ type: "instant" }],
      entries: ["造成 {@damage 2d6} 点火焰伤害。"],
      entriesHigherLevel: [{ type: "entries", name: "升环施法", entries: ["目标额外受到 1d6 点火焰伤害（未写标准环阶词）。"] }],
    },
  });
  assert.equal(
    convertAndAudit(upcastMissing).report.findings.some(f => f.code === "L1_UPCAST_DAMAGE_NO_SCALING"),
    true,
  );

  const nonDamageUpcast = makeSpellRecord({
    source: "PHB",
    rulesEdition: "2014",
    englishName: "Charm Person",
    chineseName: "魅惑类人",
    english: {
      name: "Charm Person",
      source: "PHB",
      level: 1,
      school: "E",
      time: [{ number: 1, unit: "action" }],
      range: { type: "point", distance: { type: "feet", amount: 30 } },
      duration: [{ type: "timed", duration: { type: "hour", amount: 1 } }],
      savingThrow: ["wisdom"],
      conditionInflict: ["charmed"],
      entries: ["Target makes a Wisdom saving throw or is {@condition charmed}."],
      entriesHigherLevel: [{ type: "entries", name: "At Higher Levels", entries: ["You can target one additional creature for each slot level above 1st."] }],
    },
  });
  const charmCodes = new Set(convertAndAudit(nonDamageUpcast).report.findings.map(f => f.code));
  assert.equal(charmCodes.has("L1_UPCAST_DAMAGE_NO_SCALING"), false);
  assert.equal(charmCodes.has("L3_UPCAST_NON_DAMAGE_UNSCALED"), true);

  // Cantrip missing scaling
  const unscaledCantrip = makeSpellRecord({
    source: "HB",
    rulesEdition: "2014",
    library: "third-party",
    pairingStatus: "zh-only",
    englishName: null,
    chineseName: "残缺戏法",
    chinese: {
      name: "残缺戏法",
      source: "HB",
      level: 0,
      school: "V",
      time: [{ number: 1, unit: "action" }],
      range: { type: "point", distance: { type: "feet", amount: 60 } },
      duration: [{ type: "instant" }],
      scalingLevelDice: { label: "damage", scaling: { 1: "1d8", 5: "2d8" } },
      entries: ["造成 {@damage 1d8} 点光耀伤害。"],
    },
  });
  // Even if scalingLevelDice works on standard cantrips, verify direct audit check when scaling is stripped
  const baseConverted = convertSpellRecord(unscaledCantrip, { snapshotId: "test-snap" });
  const act = Object.values(baseConverted.document.system.activities)[0];
  act.damage.parts[0].scaling = { mode: "", number: null, formula: "" };
  const cantripReport = auditSingleSpell({
    record: unscaledCantrip,
    document: baseConverted.document,
    warnings: [],
    degraded: false,
  });
  assert.equal(cantripReport.findings.some(f => f.code === "L1_CANTRIP_SCALE_NO_SCALING"), true);

  // Multi-activity scaling drop (Spirit Guardians style): converter scales both variants,
  // while auditor flags synthetic doc where one damage activity loses scaling
  const spiritGuardians = makeSpellRecord({
    source: "XPHB",
    rulesEdition: "2024",
    englishName: "Spirit Guardians",
    chineseName: "灵体卫士",
    english: {
      name: "Spirit Guardians",
      source: "XPHB",
      level: 3,
      school: "C",
      time: [{ number: 1, unit: "action" }],
      range: { type: "emanation", distance: { type: "feet", amount: 15 } },
      duration: [{ type: "timed", duration: { type: "minute", amount: 10 }, concentration: true }],
      damageInflict: ["radiant", "necrotic"],
      savingThrow: ["wisdom"],
      entries: [
        "The creature makes a Wisdom saving throw. On a failed save, it takes {@damage 3d8} radiant damage (if you are good or neutral) or {@damage 3d8} necrotic damage (if you are evil), and half as much on a success.",
      ],
      entriesHigherLevel: [
        { type: "entries", name: "Using a Higher-Level Spell Slot", entries: ["The damage increases by {@scaledamage 3d8|3-9|1d8} for each spell slot level above 3."] },
      ],
    },
  });
  const sgConv = convertSpellRecord(spiritGuardians, { snapshotId: "test-snap" });
  const sgDmgActs = Object.values(sgConv.document.system.activities).filter(a => a.damage?.parts?.length > 0);
  assert.equal(sgDmgActs.length, 2);
  assert.equal(sgDmgActs.every(a => a.damage.parts[0].scaling.mode === "whole"), true);
  assert.equal(
    auditSingleSpell({ record: spiritGuardians, document: sgConv.document, warnings: [], degraded: false })
      .findings.some(f => f.code === "L1_MULTI_ACTIVITY_SCALING_DROP"),
    false,
  );
  const sgBrokenDoc = structuredClone(sgConv.document);
  const sgBrokenAct = Object.values(sgBrokenDoc.system.activities).filter(a => a.damage?.parts?.length > 0)[1];
  sgBrokenAct.damage.parts[0].scaling = { mode: "", number: null, formula: "" };
  assert.equal(
    auditSingleSpell({ record: spiritGuardians, document: sgBrokenDoc, warnings: [], degraded: false })
      .findings.some(f => f.code === "L1_MULTI_ACTIVITY_SCALING_DROP"),
    true,
  );

  // zh-only missed damage and missed heal checks + passive save exclusion
  const zhMissedDmg = makeSpellRecord({
    source: "HB",
    rulesEdition: "2014",
    library: "third-party",
    pairingStatus: "zh-only",
    englishName: null,
    chineseName: "石爆术",
    chinese: {
      name: "石爆术",
      source: "HB",
      level: 1,
      school: "V",
      time: [{ number: 1, unit: "action" }],
      range: { type: "point", distance: { type: "feet", amount: 30 } },
      duration: [{ type: "instant" }],
      entries: ["造成 {@dice 2d6} 点非魔法钝击伤害。"],
    },
  });
  // Converter now extracts `造成 {@dice 2d6} 点非魔法钝击伤害`, while auditor still flags
  // L1_ZH_PROSE_DAMAGE_NO_PART when a doc lacks damage parts.
  const zhDmgConv = convertSpellRecord(zhMissedDmg, { snapshotId: "test-snap" });
  assert.equal(Object.values(zhDmgConv.document.system.activities)[0].damage.parts[0].denomination, 6);
  assert.equal(
    auditSingleSpell({ record: zhMissedDmg, document: zhDmgConv.document, warnings: [], degraded: false })
      .findings.some(f => f.code === "L1_ZH_PROSE_DAMAGE_NO_PART"),
    false,
  );
  const zhDmgBrokenDoc = structuredClone(zhDmgConv.document);
  const zhDmgActId = Object.keys(zhDmgBrokenDoc.system.activities)[0];
  zhDmgBrokenDoc.system.activities[zhDmgActId].damage = { parts: [] };
  assert.equal(
    auditSingleSpell({ record: zhMissedDmg, document: zhDmgBrokenDoc, warnings: [], degraded: false })
      .findings.some(f => f.code === "L1_ZH_PROSE_DAMAGE_NO_PART"),
    true,
  );

  const zhMissedHeal = makeSpellRecord({
    source: "HB",
    rulesEdition: "2014",
    library: "third-party",
    pairingStatus: "zh-only",
    englishName: null,
    chineseName: "机械修复",
    chinese: {
      name: "机械修复",
      source: "HB",
      level: 1,
      school: "T",
      time: [{ number: 1, unit: "action" }],
      range: { type: "point", distance: { type: "touch" } },
      duration: [{ type: "instant" }],
      entries: ["修复目标并恢复等于{@dice 1d6}＋你的施法调整值的生命值。"],
    },
  });
  assert.equal(
    convertAndAudit(zhMissedHeal).report.findings.some(f => f.code === "L1_ZH_PROSE_HEAL_NO_ACTIVITY"),
    true,
  );

  // Passive save advantage/proficiency MUST NOT trigger L1_ZH_PROSE_SAVE_NO_ACTIVITY
  const zhPassiveSave = makeSpellRecord({
    source: "HB",
    rulesEdition: "2014",
    library: "third-party",
    pairingStatus: "zh-only",
    englishName: null,
    chineseName: "内在坚毅",
    chinese: {
      name: "内在坚毅",
      source: "HB",
      level: 2,
      school: "A",
      time: [{ number: 1, unit: "action" }],
      range: { type: "point", distance: { type: "self" } },
      duration: [{ type: "timed", duration: { type: "minute", amount: 1 } }],
      entries: ["你在力量和体质豁免检定上具有熟练，且你的魅力豁免检定具有优势。"],
    },
  });
  assert.equal(
    convertAndAudit(zhPassiveSave).report.findings.some(f => f.code === "L1_ZH_PROSE_SAVE_NO_ACTIVITY"),
    false,
  );
});

test("L2 ongoing missing repeat activity, L3 summon empty profiles, and L3 buff utility no effects", () => {
  // Ongoing combat spell: prose converter emits a single primary save (flagging L2_ONGOING_MISSING_REPEAT_ACTIVITY),
  // whereas declarative zone-hazard recipe splits initial cast vs free trigger and clears the finding.
  const moonbeam = makeSpellRecord({
    source: "XPHB",
    rulesEdition: "2024",
    englishName: "Moonbeam",
    chineseName: "月光束",
    english: {
      name: "Moonbeam",
      source: "XPHB",
      level: 2,
      school: "V",
      time: [{ number: 1, unit: "action" }],
      range: { type: "point", distance: { type: "feet", amount: 120 } },
      duration: [{ type: "timed", duration: { type: "minute", amount: 1 }, concentration: true }],
      damageInflict: ["radiant"],
      savingThrow: ["constitution"],
      areaTags: ["C"],
      entries: ["When a creature enters the Cylinder or starts its turn there, it makes a Constitution saving throw, taking {@damage 2d10} radiant damage on a fail."],
    },
  });
  const mbProseConv = convertSpellRecord(moonbeam, { snapshotId: "test-snap" });
  assert.equal(Object.values(mbProseConv.document.system.activities).length, 1);
  assert.equal(
    auditSingleSpell({ record: moonbeam, document: mbProseConv.document, warnings: [], degraded: false })
      .findings.some(f => f.code === "L2_ONGOING_MISSING_REPEAT_ACTIVITY"),
    true,
  );
  const mbRecipeConv = convertSpellRecord(moonbeam, {
    snapshotId: "test-snap",
    extraRecipes: [
      {
        id: "spell.xphb.moonbeam.test",
        match: { prop: "spell", source: "XPHB", englishName: "Moonbeam" },
        template: "zone-hazard",
        params: {
          cast: { label: { en: "Call Moonbeam", zh: "召唤月光束" } },
          triggers: [
            {
              label: { en: "Beam Burn", zh: "月光灼烧" },
              save: { ability: "con", onSave: "half" },
              damage: [{ formula: "2d10", type: "radiant", upcast: "1d10" }],
            },
          ],
        },
      },
    ],
  });
  const mbActs = Object.values(mbRecipeConv.document.system.activities);
  assert.equal(mbRecipeConv.document.flags.neptunium.automationSource, "recipe");
  assert.equal(mbActs.length, 2);
  assert.equal(mbActs.some(a => a.consumption?.spellSlot === true), true);
  assert.equal(mbActs.some(a => a.consumption?.spellSlot === false), true);
  assert.equal(
    auditSingleSpell({ record: moonbeam, document: mbRecipeConv.document, warnings: [], degraded: false })
      .findings.some(f => f.code === "L2_ONGOING_MISSING_REPEAT_ACTIVITY"),
    false,
  );

  // Summon empty profiles
  const summonBeast = makeSpellRecord({
    source: "XPHB",
    rulesEdition: "2024",
    englishName: "Summon Beast",
    chineseName: "野兽召唤术",
    english: {
      name: "Summon Beast",
      source: "XPHB",
      level: 2,
      school: "C",
      time: [{ number: 1, unit: "action" }],
      range: { type: "point", distance: { type: "feet", amount: 90 } },
      duration: [{ type: "timed", duration: { type: "hour", amount: 1 }, concentration: true }],
      miscTags: ["SMN"],
      entries: ["You call forth a bestial spirit."],
    },
  });
  assert.equal(
    convertAndAudit(summonBeast).report.findings.some(f => f.code === "L3_SUMMON_EMPTY_PROFILES"),
    true,
  );

  // High-confidence Mage Armor buff now synthesizes ac.calc="mage", avoiding L3_BUFF_UTILITY_NO_EFFECTS
  const mageArmor = makeSpellRecord({
    source: "XPHB",
    rulesEdition: "2024",
    englishName: "Mage Armor",
    chineseName: "法师护甲",
    english: {
      name: "Mage Armor",
      source: "XPHB",
      level: 1,
      school: "A",
      time: [{ number: 1, unit: "action" }],
      range: { type: "point", distance: { type: "touch" } },
      duration: [{ type: "timed", duration: { type: "hour", amount: 8 } }],
      entries: ["The target's base Armor Class becomes 13 plus its Dexterity modifier."],
    },
  });
  const maConverted = convertAndAudit(mageArmor);
  assert.equal(maConverted.report.archetype, "condition-buff-debuff");
  assert.equal(maConverted.report.findings.some(f => f.code === "L3_BUFF_UTILITY_NO_EFFECTS"), false);
  assert.equal(maConverted.entry.document.effects.length, 1);
  assert.equal(maConverted.entry.document.effects[0].changes[0].key, "system.attributes.ac.calc");
  assert.equal(maConverted.entry.document.effects[0].changes[0].value, "mage");

  // Pure non-numeric utility buff with 0 effects still emits L3_BUFF_UTILITY_NO_EFFECTS
  const perceptionUtilityBuff = makeSpellRecord({
    source: "XPHB",
    rulesEdition: "2024",
    englishName: "Keen Sight",
    chineseName: "锐目术",
    english: {
      name: "Keen Sight",
      source: "XPHB",
      level: 1,
      school: "T",
      time: [{ number: 1, unit: "action" }],
      range: { type: "point", distance: { type: "touch" } },
      duration: [{ type: "timed", duration: { type: "hour", amount: 1 } }],
      entries: ["Until the spell ends, the target has advantage on Wisdom (Perception) checks."],
    },
  });
  const utilRep = convertAndAudit(perceptionUtilityBuff).report;
  assert.equal(utilRep.archetype, "condition-buff-debuff");
  assert.equal(utilRep.findings.some(f => f.code === "L3_BUFF_UTILITY_NO_EFFECTS"), true);
});

test("archetype classification and deterministic stratified sampling", () => {
  assert.equal(
    classifySpellArchetype({
      name: "Summon Fey",
      level: 3,
      school: "C",
      miscTags: ["SMN"],
      entries: ["You summon a fey spirit."],
    }),
    "summon-transform-special",
  );
  assert.equal(
    classifySpellArchetype({
      name: "Chromatic Orb",
      level: 1,
      school: "V",
      spellAttack: ["R"],
      entries: ["You hurl an orb. Choose acid, cold, fire, lightning, poison, or thunder."],
    }),
    "multi-mode-or-conditional",
  );
  assert.equal(
    classifySpellArchetype({
      name: "Detect Magic",
      level: 1,
      school: "D",
      duration: [{ type: "timed", duration: { type: "minute", amount: 10 }, concentration: true }],
      entries: ["For the duration, you sense the presence of magic within 30 feet of you."],
    }),
    "utility-narrative",
  );

  const records = ["Alpha", "Beta", "Gamma", "Delta"].map(name =>
    makeSpellRecord({
      source: "PHB",
      rulesEdition: "2014",
      englishName: name,
      chineseName: name,
      english: {
        name,
        source: "PHB",
        level: 1,
        school: "V",
        time: [{ number: 1, unit: "action" }],
        range: { type: "point", distance: { type: "feet", amount: 60 } },
        duration: [{ type: "instant" }],
        damageInflict: ["fire"],
        entries: ["Deals {@damage 2d6} fire damage."],
      },
    }),
  );
  const entries = records.map(r => convertAndAudit(r).entry);
  const r1 = auditSpellCorpus(entries, { samplePerBucket: 2, sampleSeed: "seed-A" });
  const r2 = auditSpellCorpus(entries, { samplePerBucket: 2, sampleSeed: "seed-A" });
  assert.deepEqual(
    r1.stratifiedSample["simple-combat"].map(x => x.key),
    r2.stratifiedSample["simple-combat"].map(x => x.key),
  );
  assert.equal(r1.stratifiedSample["simple-combat"].length, 2);

  const md = renderSpellAuditMarkdown(r1);
  assert.match(md, /Neptunium 法术语义审计报告/);
  assert.match(md, /分层人工抽样复核清单/);
});

test("compareAgainstReferenceSpells enforces strict 2014 vs 2024 edition isolation and supports zh-only matching", () => {
  const fireball2014 = makeSpellRecord({
    source: "PHB",
    rulesEdition: "2014",
    englishName: "Fireball",
    chineseName: "火球术",
    english: {
      name: "Fireball",
      source: "PHB",
      level: 3,
      school: "V",
      time: [{ number: 1, unit: "action" }],
      range: { type: "point", distance: { type: "feet", amount: 150 } },
      duration: [{ type: "instant" }],
      damageInflict: ["fire"],
      savingThrow: ["dexterity"],
      areaTags: ["S"],
      entries: ["20-foot-radius sphere; Dexterity saving throw; {@damage 8d6} fire damage, or half on a success."],
    },
  });
  const zhBolt = makeSpellRecord({
    source: "HB",
    rulesEdition: "2014",
    library: "third-party",
    pairingStatus: "zh-only",
    englishName: null,
    chineseName: "寒冰箭",
    chinese: {
      name: "寒冰箭",
      source: "HB",
      level: 1,
      school: "V",
      time: [{ number: 1, unit: "action" }],
      range: { type: "point", distance: { type: "feet", amount: 60 } },
      duration: [{ type: "instant" }],
      entries: ["进行一次远程法术攻击，造成 {@damage 3d6} 点寒冷伤害。"],
    },
  });

  const entries = [convertAndAudit(fireball2014).entry, convertAndAudit(zhBolt).entry];
  const fbDoc = entries[0].document;

  const refDocs = [
    // Exact 2014 match
    structuredClone(fbDoc),
    // 2024 reference spell MUST NOT cross-match 2014 Fireball!
    {
      ...structuredClone(fbDoc),
      _referenceEdition: "2024",
      system: {
        ...structuredClone(fbDoc.system),
        source: { book: "XPHB", rules: "2024" },
      },
    },
    // zh-only match with wrong damage formula to exercise mismatch counts
    {
      name: "寒冰箭",
      type: "spell",
      system: {
        level: 1,
        school: "evo",
        activation: { type: "action" },
        duration: { units: "inst" },
        range: { units: "ft" },
        properties: [],
        target: { template: { type: "" } },
        activities: {
          act1: {
            type: "attack",
            damage: { parts: [{ number: 4, denomination: 6, bonus: "", types: ["cold"], scaling: { mode: "" } }] },
          },
        },
      },
      effects: [],
    },
  ];

  const diff = compareAgainstReferenceSpells(entries, refDocs);
  assert.equal(diff.referenceCount, 3);
  assert.equal(diff.matchedCount, 2);
  assert.equal(diff.unmatchedReferenceCount, 1);
  assert.equal(diff.tiers.tier3StrictParity, 1);
  assert.equal(diff.fieldMismatches.dmgFormula, 1);
});

test("runAuditSpellsCli works end-to-end with temp snapshot, reference JSON, filters, markdown/json reports, and --fail-on-error", async () => {
  const dir = await mkdtemp(join(tmpdir(), "np-spell-audit-"));
  try {
    const snapDir = join(dir, "snap-1");
    await mkdir(join(snapDir, "shards", "spell"), { recursive: true });
    await writeFile(join(snapDir, "manifest.json"), JSON.stringify({ id: "snap-1" }), "utf8");

    const fireball = makeSpellRecord({
      source: "XPHB",
      rulesEdition: "2024",
      englishName: "Fireball",
      chineseName: "火球术",
      english: {
        name: "Fireball",
        source: "XPHB",
        level: 3,
        school: "V",
        time: [{ number: 1, unit: "action" }],
        range: { type: "point", distance: { type: "feet", amount: 150 } },
        duration: [{ type: "instant" }],
        damageInflict: ["fire"],
        savingThrow: ["dexterity"],
        areaTags: ["S"],
        entries: ["20-foot-radius Sphere. Dexterity saving throw. {@damage 8d6} fire damage, or half as much on a success."],
      },
    });
    const badDoubleScaling = makeSpellRecord({
      source: "PHB",
      library: "ours",
      rulesEdition: "2014",
      englishName: "Broken Frost Armor",
      chineseName: "破损冰甲",
      english: {
        name: "Broken Frost Armor",
        source: "PHB",
        level: 1,
        school: "A",
        time: [{ number: 1, unit: "action" }],
        range: { type: "point", distance: { type: "self" } },
        duration: [{ type: "timed", duration: { type: "hour", amount: 1 } }],
        entries: ["You gain 5 temporary hit points."],
      },
      sideData: {
        name: "Broken Frost Armor",
        source: "PHB",
        activities: [
          {
            type: "damage",
            activation: { type: "action", value: 1 },
            damage: {
              parts: [
                {
                  custom: { enabled: true, formula: "5 * @item.level" },
                  types: ["cold"],
                  scaling: { mode: "whole", formula: "5" },
                },
              ],
            },
          },
        ],
      },
    });

    await writeFile(
      join(snapDir, "shards", "spell", "00.json"),
      JSON.stringify({ [fireball.identity.key]: fireball, [badDoubleScaling.identity.key]: badDoubleScaling }),
      "utf8",
    );

    const fbConverted = convertSpellRecord(fireball, { snapshotId: "snap-1" }).document;
    const refPath = join(dir, "ref.json");
    await writeFile(refPath, JSON.stringify({ spells: [fbConverted] }), "utf8");

    const reportPath = join(dir, "out", "report.json");
    const mdPath = join(dir, "out", "report.md");

    const originalLog = console.log;
    const logs = [];
    console.log = (...args) => logs.push(args.join(" "));
    let exitCodeFail;
    let exitCodeFiltered;
    try {
      exitCodeFail = await runAuditSpellsCli([
        "--snapshot",
        snapDir,
        "--reference-json",
        refPath,
        "--report",
        reportPath,
        "--markdown",
        mdPath,
        "--json",
        "--fail-on-error",
      ]);

      exitCodeFiltered = await runAuditSpellsCli([
        "--snapshot",
        snapDir,
        "--edition",
        "2024",
        "--fail-on-error",
      ]);
    } finally {
      console.log = originalLog;
    }

    assert.equal(exitCodeFail, 1);
    assert.equal(exitCodeFiltered, 0);

    const parsedStdout = JSON.parse(logs[0]);
    assert.equal(parsedStdout.totalSpells, 2);
    assert.equal(parsedStdout.severityCounts.error, 1);
    assert.equal(parsedStdout.referenceComparison.matchedCount, 1);

    const writtenJson = JSON.parse(await readFile(reportPath, "utf8"));
    assert.equal(writtenJson.totalSpells, 2);
    assert.equal(writtenJson.recordsWithFindings.length, 1);

    const writtenMd = await readFile(mdPath, "utf8");
    assert.match(writtenMd, /外部参考集差分比对/);
    assert.match(writtenMd, /L0_DOUBLE_SCALING_FORMULA/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("exportReferenceSpellsFromPacks exports official spell packs without modifying source documents", async () => {
  const savedCalls = [];
  const fakePacks = [
    {
      collection: "dnd5e.spells24",
      documentName: "Item",
      getDocuments: async () => [
        {
          toObject: () => ({
            name: "Fireball",
            type: "spell",
            _stats: { coreVersion: "13" },
            ownership: { default: 0 },
            folder: "abc",
            sort: 100,
            system: { level: 3, source: { rules: "2024" } },
          }),
        },
        {
          toObject: () => ({
            name: "Longsword",
            type: "weapon",
            system: {},
          }),
        },
      ],
    },
    {
      collection: "thirdparty.spells",
      documentName: "Item",
      getDocuments: async () => [
        { name: "Ignore Me", type: "spell", system: { level: 1 } },
      ],
    },
  ];

  const payload = await exportReferenceSpellsFromPacks({
    packs: fakePacks,
    onlyOfficial: true,
    triggerDownload: true,
    filename: "test-ref.json",
    saveDataToFile: (data, contentType, filename) => {
      savedCalls.push({ data, contentType, filename });
    },
  });

  assert.equal(payload.schemaVersion, 1);
  assert.deepEqual(payload.packs, ["dnd5e.spells24"]);
  assert.equal(payload.count, 1);
  assert.equal(payload.spells[0].name, "Fireball");
  assert.equal(payload.spells[0]._referenceEdition, "2024");
  assert.equal("_stats" in payload.spells[0], false);
  assert.equal(savedCalls.length, 1);
  assert.equal(savedCalls[0].contentType, "application/json");
  assert.equal(savedCalls[0].filename, "test-ref.json");
});

test("Stage 1 auditor precision checks catch all 7 anti-patterns, respect refined exclusions, and populate templateTriage + reference diff fields", () => {
  // 1. Synaptic Static XPHB (side-data with int only, con concentration mention) must NOT emit L1_MULTI_SAVE_TRUNCATED
  const synXphb = makeSpellRecord({
    source: "XPHB",
    rulesEdition: "2024",
    englishName: "Synaptic Static",
    chineseName: "突触静滞",
    english: {
      name: "Synaptic Static",
      source: "XPHB",
      level: 5,
      school: "E",
      time: [{ number: 1, unit: "action" }],
      range: { type: "point", distance: { type: "feet", amount: 120 } },
      duration: [{ type: "instant" }],
      damageInflict: ["psychic"],
      savingThrow: ["intelligence", "constitution"],
      entries: ["Targets make an Intelligence saving throw taking {@damage 8d6} psychic damage, subtracting 1d6 from Constitution saving throws to maintain {@status concentration}."],
    },
    sideData: {
      activities: [{ type: "save", activation: { type: "action" }, save: { ability: ["int"] }, damage: { onSave: "half", parts: [{ number: 8, denomination: 6, types: ["psychic"] }] } }],
    },
  });
  const synReport = convertAndAudit(synXphb).report;
  assert.equal(synReport.findings.some(f => f.code === "L1_MULTI_SAVE_TRUNCATED"), false);

  // 2. 1-round spell must NOT trigger L2_ONGOING_MISSING_REPEAT_ACTIVITY even with ongoing hint wording
  const oneRoundRec = makeSpellRecord({
    source: "PHB",
    englishName: "Brief Hold",
    chineseName: "短暂定身",
    english: {
      name: "Brief Hold",
      source: "PHB",
      level: 1,
      school: "E",
      time: [{ number: 1, unit: "action" }],
      range: { type: "point", distance: { type: "feet", amount: 60 } },
      duration: [{ type: "timed", duration: { type: "round", amount: 1 } }],
      savingThrow: ["wisdom"],
      entries: ["At the end of each of its turns, it repeats the save."],
    },
  });
  assert.equal(convertAndAudit(oneRoundRec).report.findings.some(f => f.code === "L2_ONGOING_MISSING_REPEAT_ACTIVITY"), false);

  // 3. Synthetic broken docs trigger all 7 new precision checks
  const baseRec = makeSpellRecord({
    source: "PHB",
    englishName: "Broken Precision Test",
    chineseName: "精确检查测试",
    english: {
      name: "Broken Precision Test",
      source: "PHB",
      level: 2,
      school: "V",
      time: [{ number: 1, unit: "action" }],
      range: { type: "point", distance: { type: "feet", amount: 60 } },
      duration: [{ type: "timed", duration: { type: "minute", amount: 1 } }],
      damageInflict: ["fire"],
      savingThrow: ["dexterity"],
      entries: [
        "Choose one of the following: {@damage 2d6} plus your spellcasting ability modifier fire damage. Each time you cast a spell, you take {@damage 1d10} necrotic damage.",
        {
          type: "list",
          items: [
            { type: "item", name: "Mode A", entries: ["Option A."] },
            { type: "item", name: "Mode B", entries: ["Option B."] },
          ],
        },
      ],
    },
  });

  const brokenDoc = {
    name: "精确检查测试",
    type: "spell",
    img: "icons/magic/fire/flame-burning-eye-red.webp",
    system: {
      level: 2,
      school: "evo",
      activation: { type: "action", value: 1, condition: "" },
      duration: { value: "1", units: "minute", special: "" },
      range: { value: "60", units: "ft", special: "" },
      properties: [],
      target: { template: { type: "" }, affects: { type: "creature" } },
      activities: {
        act1: {
          _id: "act1",
          type: "save",
          name: "Initial Cast",
          activation: { type: "action" },
          consumption: { spellSlot: true, targets: [] },
          save: { ability: ["dex"], dc: { calculation: "spellcasting", formula: "" } },
          damage: {
            onSave: "half",
            parts: [],
          },
        },
        act2: {
          _id: "act2",
          type: "damage",
          name: "While Concentrating",
          img: "systems/dnd5e/icons/svg/statuses/concentrating.svg",
          activation: { type: "bonus", condition: "subsequent turn" },
          consumption: { spellSlot: true, targets: [] },
          damage: {
            parts: [{ number: 2, denomination: 6, bonus: "", types: ["acid", "bludgeoning", "cold", "fire", "force", "lightning", "necrotic", "piercing", "poison", "psychic", "radiant", "slashing", "thunder"], custom: { enabled: false, formula: "" } }],
          },
        },
      },
    },
    effects: [
      {
        _id: "eff1",
        name: "Mirror",
        changes: [{ key: "flags.dnd-players-handbook.mirrorImages", mode: 2, value: "1" }],
        statuses: [],
      },
    ],
    flags: { neptunium: { automationSource: "english-structured" } },
  };

  const brokenReport = auditSingleSpell({ record: baseRec, document: brokenDoc, warnings: [], degraded: false });
  const codes = new Set(brokenReport.findings.map(f => f.code));
  assert.equal(codes.has("L2_SAVE_NO_DAMAGE_HALF"), true);
  assert.equal(codes.has("L2_MULTI_ACT_ALL_SLOT_ONGOING"), true);
  assert.equal(codes.has("L2_ALL_DAMAGE_TYPES_FALLBACK"), true);
  assert.equal(codes.has("L2_MISSING_SPELL_MOD"), true);
  assert.equal(codes.has("L2_EXTERNAL_MODULE_FLAG"), true);

  // Self-damage + exclusive mode collapse on single-activity docs
  const selfDmgDoc = structuredClone(brokenDoc);
  selfDmgDoc.system.activities = {
    act1: {
      _id: "act1",
      type: "damage",
      name: "Cast",
      activation: { type: "action" },
      consumption: { spellSlot: true, targets: [] },
      damage: { parts: [{ number: 1, denomination: 10, bonus: "", types: ["necrotic"], custom: { enabled: false, formula: "" } }] },
    },
  };
  const selfDmgReport = auditSingleSpell({ record: baseRec, document: selfDmgDoc, warnings: [], degraded: false });
  const selfCodes = new Set(selfDmgReport.findings.map(f => f.code));
  assert.equal(selfCodes.has("L2_SUSPECT_SELF_DAMAGE"), true);
  assert.equal(selfCodes.has("L3_EXCLUSIVE_MODE_COLLAPSE"), true);

  // 4. Template triage classification + corpus prioritization + markdown rendering
  const cands = classifyTemplateCandidates(baseRec.uni, selfDmgDoc, selfDmgReport.findings);
  assert.equal(cands.includes("exclusive-modes"), true);

  const corpus = auditSpellCorpus([
    { record: baseRec, document: selfDmgDoc, warnings: [], degraded: false },
  ]);
  assert.equal(corpus.templateTriage["exclusive-modes"].official, 1);
  assert.equal(corpus.templateTriage["exclusive-modes"].officialNonSrd, 1);
  assert.equal(corpus.templateTriage["exclusive-modes"].officialSrd, 0);
  const md = renderSpellAuditMarkdown(corpus);
  assert.match(md, /## 6\. 模板候选分诊队列/);
  assert.match(md, /Official \(非SRD\)/);
  assert.match(md, /`exclusive-modes`/);

  // 5. compareAgainstReferenceSpells tracks actSpellSlot & dmgHealMod mismatches
  const refDoc = structuredClone(selfDmgDoc);
  refDoc.system.activities.act2 = {
    _id: "act2",
    type: "damage",
    consumption: { spellSlot: false },
    damage: { parts: [{ number: 1, denomination: 6, bonus: "@mod", types: ["necrotic"] }] },
  };
  const diff = compareAgainstReferenceSpells(
    [{ record: baseRec, document: selfDmgDoc, warnings: [], degraded: false }],
    [refDoc],
  );
  assert.equal(diff.fieldMismatches.actSpellSlot, 1);
  assert.equal(diff.fieldMismatches.dmgHealMod, 1);
});
