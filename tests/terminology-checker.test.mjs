import test from "node:test";
import assert from "node:assert/strict";

import {
  DND5E_RULE_ACTION_ZH,
  DND5E_SKILL_ZH,
} from "../module/scripts/domain/dnd5e/automation-labels.mjs";
import {
  discoverDefaultReferencePaths,
  loadReferenceSources,
} from "../tools/check-terminology.mjs";
import {
  auditAutomationTerminology,
  extractSiteZipTerms,
  flattenLocalizationTree,
} from "../tools/lib/terminology-checker.mjs";

test("flattenLocalizationTree flattens hybrid flat and nested Foundry i18n objects", () => {
  const flat = flattenLocalizationTree({
    "DND5E.Action": "动作",
    "DND5E.ATTACK": {
      Title: {
        one: "攻击",
        other: "攻击",
      },
    },
    DND5E: {
      TARGET: {
        Type: {
          Cone: { Label: "锥状" },
        },
      },
    },
  });

  assert.equal(flat["DND5E.Action"], "动作");
  assert.equal(flat["DND5E.ATTACK.Title.one"], "攻击");
  assert.equal(flat["DND5E.ATTACK.Title.other"], "攻击");
  assert.equal(flat["DND5E.TARGET.Type.Cone.Label"], "锥状");
});

test("extractSiteZipTerms and auditAutomationTerminology catch non-standard Chinese translations", () => {
  const dnd5eCnFlat = flattenLocalizationTree({
    "DND5E.SkillAcr": "特技",
    "DND5E.SkillSur": "求生",
  });
  const siteTerms = extractSiteZipTerms({
    conditionsJson: {
      condition: [{ ENG_name: "Blinded", name: "目盲", source: "XPHB" }],
    },
    skillsJson: {
      skill: [
        { ENG_name: "Acrobatics", name: "特技", source: "PHB" },
        { ENG_name: "Acrobatics", name: "特技", source: "XPHB" },
        { ENG_name: "Survival", name: "求生", source: "XPHB" },
      ],
    },
    actionsJson: {
      action: [
        { ENG_name: "Utilize", name: "操作", source: "XPHB" },
        { ENG_name: "Cast a Spell", name: "施展法术", source: "PHB" },
      ],
    },
    variantRulesJson: {
      variantrule: [
        { ENG_name: "Temporary Hit Points", name: "临时生命值", source: "XPHB" },
        { ENG_name: "D20 Test", name: "D20 检定", source: "XPHB" },
      ],
    },
  });

  const failing = auditAutomationTerminology({
    dnd5eCnFlat,
    siteTerms,
    skillZh: { ...DND5E_SKILL_ZH, acrobatics: "体操", survival: "生存" },
    ruleActionZh: { ...DND5E_RULE_ACTION_ZH, utilize: "使用" },
  });

  assert.equal(failing.ok, false);
  assert.ok(
    failing.mismatches.some(
      m =>
        m.source === "5e_chn"
        && m.referenceKey === "DND5E.SkillAcr"
        && m.expected === "特技"
        && m.actual === "体操",
    ),
  );
  assert.ok(
    failing.mismatches.some(
      m =>
        m.source === "5etools-site.zip"
        && m.referenceKey === "skills.phb:acrobatics"
        && m.expected === "特技"
        && m.actual === "体操",
    ),
  );
  assert.ok(
    failing.mismatches.some(
      m =>
        m.source === "5etools-site.zip"
        && m.referenceKey === "skills.xphb:survival"
        && m.expected === "求生"
        && m.actual === "生存",
    ),
  );
  assert.ok(
    failing.mismatches.some(
      m =>
        m.source === "5etools-site.zip"
        && m.referenceKey === "actions.xphb:utilize"
        && m.expected === "操作"
        && m.actual === "使用",
    ),
  );
});

test("auditAutomationTerminology passes internal cross-module checks offline", () => {
  const report = auditAutomationTerminology({
    dnd5eCnFlat: null,
    siteTerms: null,
  });

  assert.equal(report.ok, true);
  assert.deepEqual(report.mismatches, []);
  assert.equal(report.sourcesChecked.internal, true);
  assert.ok(report.checkedCount > 40);
});

test("auditAutomationTerminology passes cleanly against live local 5e_chn and site.zip when present", async t => {
  const paths = await discoverDefaultReferencePaths();
  if (!paths.siteZip && !paths.dnd5eCn) {
    t.skip("Local authoritative 5e_chn/cn.json and site.zip are not present in this checkout.");
    return;
  }

  const { dnd5eCnFlat, siteTerms } = await loadReferenceSources(paths);
  const report = auditAutomationTerminology({ dnd5eCnFlat, siteTerms });

  assert.deepEqual(report.mismatches, []);
  assert.deepEqual(report.missingReferenceKeys, []);
  assert.equal(report.ok, true);
  assert.ok(report.checkedCount >= 100);
});
