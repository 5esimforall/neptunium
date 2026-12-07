// @ts-check

import {
  DND5E_ABILITY_ZH,
  DND5E_ACTIVITY_TYPE_ZH,
  DND5E_CONDITION_ZH,
  DND5E_CORE_TERM_ZH,
  DND5E_DAMAGE_TYPE_ZH,
  DND5E_RULE_ACTION_ZH,
  DND5E_SKILL_ZH,
  DND5E_SPEED_KIND_ZH,
  formatActivationConditionLabel,
  formatConditionLabel,
  formatDamageTypeLabel,
  localizeSideDataActivityName,
  localizeSideDataEffectName,
} from "../../module/scripts/domain/dnd5e/automation-labels.mjs";
import { ZH_SKILL_TO_CODE } from "../../module/scripts/domain/origin-converter.mjs";

/**
 * @typedef {object} UniTermEntry
 * @property {string} [phb]
 * @property {string} [xphb]
 * @property {string} preferred
 */

/**
 * @typedef {object} UniCorpusTerms
 * @property {Record<string, UniTermEntry>} conditions
 * @property {Record<string, UniTermEntry>} skills
 * @property {Record<string, UniTermEntry>} actions
 * @property {Record<string, UniTermEntry>} variantRules
 */

/**
 * @typedef {object} TerminologyMismatch
 * @property {string} category
 * @property {string} key
 * @property {"5e_chn" | "5etools-uni" | "internal"} source
 * @property {string} referenceKey
 * @property {string} expected
 * @property {string} actual
 */

/**
 * @typedef {object} MissingReferenceKey
 * @property {"5e_chn" | "5etools-uni"} source
 * @property {string} category
 * @property {string} key
 * @property {string} referenceKey
 */

/**
 * @typedef {object} TerminologyAuditReport
 * @property {boolean} ok
 * @property {number} checkedCount
 * @property {{ dnd5eCn: boolean, uniCorpus: boolean, internal: boolean }} sourcesChecked
 * @property {TerminologyMismatch[]} mismatches
 * @property {MissingReferenceKey[]} missingReferenceKeys
 */

const CONDITION_TO_DND5E_KEY = Object.freeze({
  blinded: "DND5E.ConBlinded",
  charmed: "DND5E.ConCharmed",
  deafened: "DND5E.ConDeafened",
  exhaustion: "DND5E.ConExhaustion",
  frightened: "DND5E.ConFrightened",
  grappled: "DND5E.ConGrappled",
  incapacitated: "DND5E.ConIncapacitated",
  invisible: "DND5E.ConInvisible",
  paralyzed: "DND5E.ConParalyzed",
  petrified: "DND5E.ConPetrified",
  poisoned: "DND5E.ConPoisoned",
  prone: "DND5E.ConProne",
  restrained: "DND5E.ConRestrained",
  stunned: "DND5E.ConStunned",
  unconscious: "DND5E.ConUnconscious",
});

const DAMAGE_TO_DND5E_KEY = Object.freeze({
  acid: "DND5E.DamageAcid",
  bludgeoning: "DND5E.DamageBludgeoning",
  cold: "DND5E.DamageCold",
  fire: "DND5E.DamageFire",
  force: "DND5E.DamageForce",
  lightning: "DND5E.DamageLightning",
  necrotic: "DND5E.DamageNecrotic",
  piercing: "DND5E.DamagePiercing",
  poison: "DND5E.DamagePoison",
  psychic: "DND5E.DamagePsychic",
  radiant: "DND5E.DamageRadiant",
  slashing: "DND5E.DamageSlashing",
  thunder: "DND5E.DamageThunder",
  healing: "DND5E.Healing",
  temphp: "DND5E.HealingTemp",
});

const ABILITY_TO_DND5E_KEY = Object.freeze({
  str: "DND5E.AbilityStr",
  strength: "DND5E.AbilityStr",
  dex: "DND5E.AbilityDex",
  dexterity: "DND5E.AbilityDex",
  con: "DND5E.AbilityCon",
  constitution: "DND5E.AbilityCon",
  int: "DND5E.AbilityInt",
  intelligence: "DND5E.AbilityInt",
  wis: "DND5E.AbilityWis",
  wisdom: "DND5E.AbilityWis",
  cha: "DND5E.AbilityCha",
  charisma: "DND5E.AbilityCha",
});

const SKILL_TO_DND5E_KEY = Object.freeze({
  acrobatics: "DND5E.SkillAcr",
  "animal handling": "DND5E.SkillAni",
  arcana: "DND5E.SkillArc",
  athletics: "DND5E.SkillAth",
  deception: "DND5E.SkillDec",
  history: "DND5E.SkillHis",
  insight: "DND5E.SkillIns",
  intimidation: "DND5E.SkillItm",
  investigation: "DND5E.SkillInv",
  medicine: "DND5E.SkillMed",
  nature: "DND5E.SkillNat",
  perception: "DND5E.SkillPrc",
  performance: "DND5E.SkillPrf",
  persuasion: "DND5E.SkillPer",
  religion: "DND5E.SkillRel",
  "sleight of hand": "DND5E.SkillSlt",
  stealth: "DND5E.SkillSte",
  survival: "DND5E.SkillSur",
});

const SPEED_KIND_TO_DND5E_KEY = Object.freeze({
  fly: "DND5E.MovementFly",
  swim: "DND5E.MovementSwim",
  climb: "DND5E.MovementClimb",
  burrow: "DND5E.MovementBurrow",
});

const ACTIVITY_TYPE_TO_DND5E_KEY = Object.freeze({
  attack: "DND5E.ATTACK.Title.one",
  cast: "DND5E.CAST.Title",
  check: "DND5E.CHECK.Title",
  damage: "DND5E.DAMAGE.Title",
  enchant: "DND5E.ENCHANT.Title",
  heal: "DND5E.HEAL.Title",
  save: "DND5E.SAVE.Title.one",
  summon: "DND5E.SUMMON.Title",
  transform: "DND5E.TRANSFORM.Title",
  utility: "DND5E.UTILITY.Title",
});

const CORE_TERM_TO_DND5E_KEY = Object.freeze({
  action: "DND5E.Action",
  "bonus action": "DND5E.BonusAction",
  reaction: "DND5E.Reaction",
  effect: "DND5E.Effect",
  "hit dice": "DND5E.HitDice",
  cone: "DND5E.TARGET.Type.Cone.Label",
  line: "DND5E.TARGET.Type.Line.Label",
  emanation: "DND5E.TARGET.Type.Emanation.Label",
  advantage: "DND5E.Advantage",
  disadvantage: "DND5E.Disadvantage",
  resistance: "DND5E.Resistances",
  immunity: "DND5E.Immunities",
  "condition immunity": "DND5E.ConImm",
  feet: "DND5E.DistFt",
  undead: "DND5E.CreatureUndead",
});

/** @type {readonly { actionKey: string, edition: "phb" | "xphb", engName: string }[]} */
const SITE_ACTION_SPEC = Object.freeze([
  { actionKey: "attack", edition: "phb", engName: "attack" },
  { actionKey: "attack", edition: "xphb", engName: "attack" },
  { actionKey: "cast a spell", edition: "phb", engName: "cast a spell" },
  { actionKey: "utilize", edition: "xphb", engName: "utilize" },
  { actionKey: "study", edition: "xphb", engName: "study" },
]);

/**
 * Recursively flatten Foundry hybrid flat+nested i18n JSON objects into dot-delimited keys.
 * @param {Record<string, unknown> | null | undefined} rawObj
 * @param {string} [prefix]
 * @param {Record<string, string>} [out]
 * @returns {Record<string, string>}
 */
export function flattenLocalizationTree(rawObj, prefix = "", out = {}) {
  if (!rawObj || typeof rawObj !== "object" || Array.isArray(rawObj)) return out;
  for (const [key, value] of Object.entries(rawObj)) {
    const fullKey = prefix ? `${prefix}.${key}` : key;
    if (typeof value === "string") {
      out[fullKey] = value;
    } else if (value && typeof value === "object" && !Array.isArray(value)) {
      flattenLocalizationTree(/** @type {Record<string, unknown>} */ (value), fullKey, out);
    }
  }
  return out;
}

/**
 * Index `5etools-uni` PHB/XPHB records by lowercased English name (`text.en.name`).
 * @param {readonly Record<string, any>[] | null | undefined} rows
 * @param {string} [expectedKind]
 * @returns {Record<string, UniTermEntry>}
 */
function indexUniTermRecords(rows, expectedKind) {
  /** @type {Record<string, UniTermEntry>} */
  const out = {};
  if (!Array.isArray(rows)) return out;
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    if (expectedKind && row.kind !== expectedKind) continue;
    const src = typeof row.meta?.source === "string" ? row.meta.source.trim().toUpperCase() : "";
    if (src !== "PHB" && src !== "XPHB") continue;
    const eng = typeof row.text?.en?.name === "string" ? row.text.en.name.trim().toLowerCase() : "";
    const zh = typeof row.text?.zh?.name === "string" ? row.text.zh.name.trim() : "";
    if (!eng || !zh) continue;
    const entry = (out[eng] ??= { preferred: zh });
    if (src === "PHB" && !entry.phb) entry.phb = zh;
    if (src === "XPHB" && !entry.xphb) entry.xphb = zh;
    entry.preferred = entry.xphb ?? entry.phb ?? entry.preferred;
  }
  return out;
}

/**
 * Extract PHB/XPHB Chinese term indexes from `5etools-uni` entity record arrays.
 * @param {{
 *   conditionsRecords?: readonly Record<string, any>[] | null,
 *   skillsSensesRecords?: readonly Record<string, any>[] | null,
 *   actionsRecords?: readonly Record<string, any>[] | null,
 *   variantRulesRecords?: readonly Record<string, any>[] | null,
 * }} params
 * @returns {UniCorpusTerms}
 */
export function extractUniCorpusTerms({
  conditionsRecords = null,
  skillsSensesRecords = null,
  actionsRecords = null,
  variantRulesRecords = null,
}) {
  return {
    conditions: indexUniTermRecords(conditionsRecords, "condition"),
    skills: indexUniTermRecords(skillsSensesRecords, "skill"),
    actions: indexUniTermRecords(actionsRecords, "action"),
    variantRules: indexUniTermRecords(variantRulesRecords, "variant-rule"),
  };
}

/**
 * Capitalize first letter of an ASCII key for test prompts (`acrobatics` -> `Acrobatics`).
 * @param {string} raw
 * @returns {string}
 */
function toTitleWords(raw) {
  return raw.replace(/\b([a-z])/g, (_, ch) => ch.toUpperCase());
}

/**
 * Audit Neptunium Chinese automation label tables against Priority 1 (`5e_chn/cn.json`),
 * Priority 2 (`5etools-uni` PHB / XPHB records), and cross-module internal consistency invariants.
 * @param {{
 *   dnd5eCnFlat?: Record<string, string> | null,
 *   corpusTerms?: UniCorpusTerms | null,
 *   conditionZh?: Readonly<Record<string, string>>,
 *   damageTypeZh?: Readonly<Record<string, string>>,
 *   abilityZh?: Readonly<Record<string, string>>,
 *   skillZh?: Readonly<Record<string, string>>,
 *   speedKindZh?: Readonly<Record<string, string>>,
 *   activityTypeZh?: Readonly<Record<string, string>>,
 *   ruleActionZh?: Readonly<Record<string, string>>,
 *   coreTermZh?: Readonly<Record<string, string>>,
 * }} [options]
 * @returns {TerminologyAuditReport}
 */
export function auditAutomationTerminology(options = {}) {
  const {
    dnd5eCnFlat = null,
    corpusTerms = null,
    conditionZh = DND5E_CONDITION_ZH,
    damageTypeZh = DND5E_DAMAGE_TYPE_ZH,
    abilityZh = DND5E_ABILITY_ZH,
    skillZh = DND5E_SKILL_ZH,
    speedKindZh = DND5E_SPEED_KIND_ZH,
    activityTypeZh = DND5E_ACTIVITY_TYPE_ZH,
    ruleActionZh = DND5E_RULE_ACTION_ZH,
    coreTermZh = DND5E_CORE_TERM_ZH,
  } = options;

  /** @type {TerminologyMismatch[]} */
  const mismatches = [];
  /** @type {MissingReferenceKey[]} */
  const missingReferenceKeys = [];
  let checkedCount = 0;

  /**
   * Assert `actual === expected` and record mismatch details cleanly.
   * @param {"5e_chn" | "5etools-uni" | "internal"} source
   * @param {string} category
   * @param {string} key
   * @param {string} referenceKey
   * @param {string} expected
   * @param {string | undefined} actual
   */
  const checkEqual = (source, category, key, referenceKey, expected, actual) => {
    checkedCount += 1;
    if ((actual ?? "") !== expected) {
      mismatches.push({
        category,
        key,
        source,
        referenceKey,
        expected,
        actual: actual ?? "<missing>",
      });
    }
  };

  // Priority 1: Foundry `dnd5e` `5e_chn/cn.json`
  if (dnd5eCnFlat) {
    /**
     * Check a domain map against flat `DND5E.*` keys.
     * @param {string} category
     * @param {Readonly<Record<string, string>>} keyToRef
     * @param {Readonly<Record<string, string>>} actualMap
     */
    const checkAgainst5eChn = (category, keyToRef, actualMap) => {
      for (const [key, refKey] of Object.entries(keyToRef)) {
        const expected = dnd5eCnFlat[refKey];
        if (typeof expected !== "string" || !expected.trim()) {
          missingReferenceKeys.push({ source: "5e_chn", category, key, referenceKey: refKey });
          continue;
        }
        checkEqual("5e_chn", category, key, refKey, expected.trim(), actualMap[key]);
      }
    };

    checkAgainst5eChn("condition", CONDITION_TO_DND5E_KEY, conditionZh);
    checkAgainst5eChn("damageType", DAMAGE_TO_DND5E_KEY, damageTypeZh);
    checkAgainst5eChn("ability", ABILITY_TO_DND5E_KEY, abilityZh);
    checkAgainst5eChn("skill", SKILL_TO_DND5E_KEY, skillZh);
    checkAgainst5eChn("speedKind", SPEED_KIND_TO_DND5E_KEY, speedKindZh);
    checkAgainst5eChn("activityType", ACTIVITY_TYPE_TO_DND5E_KEY, activityTypeZh);
    checkAgainst5eChn("coreTerm", CORE_TERM_TO_DND5E_KEY, coreTermZh);
  }

  // Priority 2: Local `5etools-uni` corpus (PHB / XPHB)
  if (corpusTerms) {
    for (const condKey of Object.keys(CONDITION_TO_DND5E_KEY)) {
      const ref = corpusTerms.conditions[condKey];
      if (!ref) {
        missingReferenceKeys.push({
          source: "5etools-uni",
          category: "condition",
          key: condKey,
          referenceKey: `conditions[${condKey}]`,
        });
        continue;
      }
      if (ref.phb) {
        checkEqual("5etools-uni", "condition", condKey, `conditions.phb:${condKey}`, ref.phb, conditionZh[condKey]);
      }
      if (ref.xphb) {
        checkEqual("5etools-uni", "condition", condKey, `conditions.xphb:${condKey}`, ref.xphb, conditionZh[condKey]);
      }
    }

    for (const skillKey of Object.keys(SKILL_TO_DND5E_KEY)) {
      const ref = corpusTerms.skills[skillKey];
      if (!ref) {
        missingReferenceKeys.push({
          source: "5etools-uni",
          category: "skill",
          key: skillKey,
          referenceKey: `skills[${skillKey}]`,
        });
        continue;
      }
      if (ref.phb) {
        checkEqual("5etools-uni", "skill", skillKey, `skills.phb:${skillKey}`, ref.phb, skillZh[skillKey]);
      }
      if (ref.xphb) {
        checkEqual("5etools-uni", "skill", skillKey, `skills.xphb:${skillKey}`, ref.xphb, skillZh[skillKey]);
      }
    }

    for (const spec of SITE_ACTION_SPEC) {
      const ref = corpusTerms.actions[spec.engName];
      const expected = ref?.[spec.edition];
      if (!expected) {
        missingReferenceKeys.push({
          source: "5etools-uni",
          category: "ruleAction",
          key: spec.actionKey,
          referenceKey: `actions.${spec.edition}:${spec.engName}`,
        });
        continue;
      }
      checkEqual(
        "5etools-uni",
        "ruleAction",
        spec.actionKey,
        `actions.${spec.edition}:${spec.engName}`,
        expected,
        ruleActionZh[spec.actionKey],
      );
    }

    /** @type {readonly { variantKey: string, mapKind: "damage" | "core", targetKey: string }[]} */
    const directVariantChecks = [
      { variantKey: "temporary hit points", mapKind: "damage", targetKey: "temphp" },
      { variantKey: "healing", mapKind: "damage", targetKey: "healing" },
      { variantKey: "action", mapKind: "core", targetKey: "action" },
      { variantKey: "bonus action", mapKind: "core", targetKey: "bonus action" },
      { variantKey: "reaction", mapKind: "core", targetKey: "reaction" },
      { variantKey: "advantage", mapKind: "core", targetKey: "advantage" },
      { variantKey: "disadvantage", mapKind: "core", targetKey: "disadvantage" },
      { variantKey: "resistance", mapKind: "core", targetKey: "resistance" },
      { variantKey: "immunity", mapKind: "core", targetKey: "immunity" },
    ];
    for (const check of directVariantChecks) {
      const ref = corpusTerms.variantRules[check.variantKey];
      if (!ref) {
        missingReferenceKeys.push({
          source: "5etools-uni",
          category: "variantRule",
          key: check.targetKey,
          referenceKey: `variantrules[${check.variantKey}]`,
        });
        continue;
      }
      const actual = check.mapKind === "damage" ? damageTypeZh[check.targetKey] : coreTermZh[check.targetKey];
      checkEqual(
        "5etools-uni",
        "variantRule",
        check.targetKey,
        `variantrules:${check.variantKey}`,
        ref.preferred,
        actual,
      );
    }

    for (const speedKey of Object.keys(SPEED_KIND_TO_DND5E_KEY)) {
      const variantKey = `${speedKey} speed`;
      const ref = corpusTerms.variantRules[variantKey];
      if (!ref) {
        missingReferenceKeys.push({
          source: "5etools-uni",
          category: "speedKind",
          key: speedKey,
          referenceKey: `variantrules[${variantKey}]`,
        });
        continue;
      }
      const actualVal = speedKindZh[speedKey] ? `${speedKindZh[speedKey]}速度` : undefined;
      checkEqual(
        "5etools-uni",
        "speedKind",
        speedKey,
        `variantrules:${variantKey}`,
        ref.preferred,
        actualVal,
      );
    }

    const d20Ref = corpusTerms.variantRules["d20 test"];
    if (!d20Ref) {
      missingReferenceKeys.push({
        source: "5etools-uni",
        category: "variantRule",
        key: "d20 test",
        referenceKey: "variantrules[d20 test]",
      });
    } else {
      const expectedDisadv = `${d20Ref.preferred}${coreTermZh.disadvantage ?? ""}`;
      checkEqual(
        "5etools-uni",
        "compositional",
        "Disadv. D20 Tests",
        "variantrules:d20 test + coreTerm:disadvantage",
        expectedDisadv,
        localizeSideDataEffectName("Disadv. D20 Tests", { locale: "zh" }),
      );
    }
  }

  // Internal cross-module consistency checks (always run)
  for (const [skillKey, zhLabel] of Object.entries(skillZh)) {
    checkedCount += 1;
    const codeMap = /** @type {Record<string, string>} */ (ZH_SKILL_TO_CODE);
    if (!codeMap[zhLabel]) {
      mismatches.push({
        category: "internalSkillReverseMap",
        key: skillKey,
        source: "internal",
        referenceKey: `ZH_SKILL_TO_CODE[${zhLabel}]`,
        expected: "present in origin-converter.mjs ZH_SKILL_TO_CODE",
        actual: "<missing>",
      });
    }

    const titleSkill = toTitleWords(skillKey);
    const expectedAdv = `${zhLabel}${coreTermZh.advantage ?? ""}`;
    checkEqual(
      "internal",
      "internalFormatter",
      `${titleSkill} Advantage`,
      `DND5E_SKILL_ZH[${skillKey}] + DND5E_CORE_TERM_ZH.advantage`,
      expectedAdv,
      localizeSideDataEffectName(`${titleSkill} Advantage`, { locale: "zh" }),
    );
  }

  for (const [condKey, zhLabel] of Object.entries(conditionZh)) {
    checkEqual("internal", "internalFormatter", condKey, `DND5E_CONDITION_ZH[${condKey}]`, zhLabel, formatConditionLabel(condKey, "zh"));
  }

  for (const [dmgKey, zhLabel] of Object.entries(damageTypeZh)) {
    checkEqual("internal", "internalFormatter", dmgKey, `DND5E_DAMAGE_TYPE_ZH[${dmgKey}]`, zhLabel, formatDamageTypeLabel(dmgKey, "zh"));
  }

  checkEqual(
    "internal",
    "internalFormatter",
    "Cast Spell",
    "DND5E_RULE_ACTION_ZH['cast a spell']",
    ruleActionZh["cast a spell"] ?? "",
    localizeSideDataActivityName("Cast Spell", { locale: "zh" }),
  );
  checkEqual(
    "internal",
    "internalFormatter",
    "Cast",
    "DND5E_ACTIVITY_TYPE_ZH.cast",
    activityTypeZh.cast ?? "",
    localizeSideDataActivityName("Cast", { locale: "zh" }),
  );
  checkEqual(
    "internal",
    "internalFormatter",
    "Utilize",
    "DND5E_RULE_ACTION_ZH.utilize",
    ruleActionZh.utilize ?? "",
    localizeSideDataActivityName("Utilize", { locale: "zh" }),
  );
  checkEqual(
    "internal",
    "internalFormatter",
    "Study Illusion",
    "DND5E_RULE_ACTION_ZH.study + 幻象",
    `${ruleActionZh.study ?? ""}幻象`,
    localizeSideDataActivityName("Study Illusion", { locale: "zh" }),
  );
  checkEqual(
    "internal",
    "internalFormatter",
    "Effect",
    "DND5E_CORE_TERM_ZH.effect",
    coreTermZh.effect ?? "",
    localizeSideDataEffectName("Effect", { locale: "zh" }),
  );
  checkEqual(
    "internal",
    "internalFormatter",
    "after casting the spell",
    "activation condition",
    "施展法术后",
    formatActivationConditionLabel("after casting the spell", "zh"),
  );

  return {
    ok: mismatches.length === 0,
    checkedCount,
    sourcesChecked: {
      dnd5eCn: Boolean(dnd5eCnFlat),
      uniCorpus: Boolean(corpusTerms),
      internal: true,
    },
    mismatches,
    missingReferenceKeys,
  };
}
