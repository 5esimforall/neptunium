// @ts-check

/**
 * Independent offline semantic auditor for converted Foundry V13 / `dnd5e` `5.3.x` spell documents.
 *
 * Architectural invariant (`转换常见错误.md` Rule 7):
 * This module MUST NOT import or reuse parsers/normalizers from `module/scripts/domain/semantics/*`,
 * `spell-converter.mjs`, `conversion-utils.mjs`, or `dnd5e-rules.mjs`.
 * Only `lintSingleDocument` from `./corpus-linter.mjs` (itself independent) and the conversion notice
 * formatter/counter from `conversion-notice.mjs` (reads converter notices by code) are imported.
 */

import { countConversionNoticeCodes, formatConversionNotice } from "../../module/scripts/domain/conversion-notice.mjs";
import { lintSingleDocument } from "./corpus-linter.mjs";

/** @typedef {import('../../types/fiveetools.d.ts').LibraryKind} LibraryKind */
/** @typedef {import('../../types/fiveetools.d.ts').PairingStatus} PairingStatus */
/** @typedef {import('../../types/fiveetools.d.ts').RulesEdition} RulesEdition */
/** @typedef {import('../../types/fiveetools.d.ts').UniRecord} UniRecord */
/** @typedef {import('../../types/foundry-dnd5e.d.ts').ConversionNotice} ConversionNotice */
/** @typedef {import('../../types/foundry-dnd5e.d.ts').Dnd5eSpellDocumentData} Dnd5eSpellDocumentData */
/** @typedef {import('../../types/snapshot.d.ts').SpellShardRecord} SpellShardRecord */

/** @typedef {"L0" | "L1" | "L2" | "L3"} AuditTier */
/** @typedef {"error" | "warning" | "info"} AuditSeverity */
/**
 * @typedef {"summon-transform-special" | "multi-mode-or-conditional" | "ongoing-combat" | "condition-buff-debuff" | "simple-combat" | "utility-narrative"} SpellArchetype
 */

/**
 * @typedef {{
 *   code: string,
 *   tier: AuditTier,
 *   severity: AuditSeverity,
 *   summary: string,
 * }} AuditCheckSpec
 */

/**
 * @typedef {{
 *   code: string,
 *   tier: AuditTier,
 *   severity: AuditSeverity,
 *   detail: string,
 * }} SpellAuditFinding
 */

/**
 * @typedef {{
 *   record: SpellShardRecord,
 *   document: Dnd5eSpellDocumentData | null,
 *   warnings: ConversionNotice[],
 *   degraded: boolean,
 *   convertError?: string | null,
 * }} SpellAuditInputEntry
 */

/**
 * @typedef {{
 *   key: string,
 *   englishName: string | null,
 *   chineseName: string | null,
 *   displayName: string,
 *   source: string,
 *   library: LibraryKind,
 *   rulesEdition: RulesEdition,
 *   pairingStatus: PairingStatus,
 *   automationSource: string,
 *   level: number | null,
 *   archetype: SpellArchetype,
 *   passL0: boolean,
 *   passL1: boolean,
 *   passL2: boolean,
 *   passL3: boolean,
 *   highestCleanTier: "none" | AuditTier,
 *   findings: SpellAuditFinding[],
 *   compactSummary: {
 *     school: string,
 *     range: string,
 *     duration: string,
 *     template: string,
 *     activities: string[],
 *     effects: string[],
 *   },
 * }} SpellAuditRecordReport
 */

/** @type {Readonly<Record<string, AuditCheckSpec>>} */
export const AUDIT_CHECK_CATALOG = Object.freeze({
  L0_CONVERT_ERROR: {
    code: "L0_CONVERT_ERROR",
    tier: "L0",
    severity: "error",
    summary: "convertSpellRecord threw an unhandled error.",
  },
  L0_CORPUS_LINT_ERROR: {
    code: "L0_CORPUS_LINT_ERROR",
    tier: "L0",
    severity: "error",
    summary: "Independent static corpus linter reported an error.",
  },
  L0_CORPUS_LINT_WARNING: {
    code: "L0_CORPUS_LINT_WARNING",
    tier: "L0",
    severity: "warning",
    summary: "Independent static corpus linter reported a warning.",
  },
  L0_DEGRADED: {
    code: "L0_DEGRADED",
    tier: "L0",
    severity: "warning",
    summary: "Spell conversion flagged degraded output (e.g. level clamped to 9).",
  },
  L0_DOUBLE_LEVEL_FORMULA: {
    code: "L0_DOUBLE_LEVEL_FORMULA",
    tier: "L0",
    severity: "error",
    summary: "Formula adds @details.level + @attributes.spell.level (double-counts PC level in dnd5e 5.3).",
  },
  L0_DOUBLE_SCALING_FORMULA: {
    code: "L0_DOUBLE_SCALING_FORMULA",
    tier: "L0",
    severity: "error",
    summary: "Active custom.formula references @item.level alongside non-empty scaling.mode (double-scales upcasting).",
  },
  L0_UNRESOLVED_SIDEDATA_EFFECT: {
    code: "L0_UNRESOLVED_SIDEDATA_EFFECT",
    tier: "L0",
    severity: "error",
    summary: "sideData activity references an unresolved effect foundryId.",
  },
  L1_BLANK_SCHOOL: {
    code: "L1_BLANK_SCHOOL",
    tier: "L1",
    severity: "warning",
    summary: "system.school is blank because source school code was unrecognized.",
  },
  L1_RANGE_FALLBACK_SPEC: {
    code: "L1_RANGE_FALLBACK_SPEC",
    tier: "L1",
    severity: "warning",
    summary: "Spell range fell back to special due to unrecognized unit or range type.",
  },
  L1_MULTIPLE_CASTING_TIMES: {
    code: "L1_MULTIPLE_CASTING_TIMES",
    tier: "L1",
    severity: "info",
    summary: "Source spell defines multiple casting times (only time[0] is converted).",
  },
  L1_DAMAGE_META_NO_PART: {
    code: "L1_DAMAGE_META_NO_PART",
    tier: "L1",
    severity: "warning",
    summary: "Source damageInflict is non-empty, but no activity contains damage parts.",
  },
  L1_ZH_PROSE_DAMAGE_NO_PART: {
    code: "L1_ZH_PROSE_DAMAGE_NO_PART",
    tier: "L1",
    severity: "warning",
    summary: "zh-only prose contains explicit damage dice/tags, but no activity contains damage parts.",
  },
  L1_SAVE_META_NO_ACTIVITY: {
    code: "L1_SAVE_META_NO_ACTIVITY",
    tier: "L1",
    severity: "error",
    summary: "Source savingThrow is non-empty, but no save activity was generated.",
  },
  L1_MULTI_SAVE_TRUNCATED: {
    code: "L1_MULTI_SAVE_TRUNCATED",
    tier: "L1",
    severity: "warning",
    summary: "Source savingThrow lists multiple abilities, but generated save activities cover fewer abilities.",
  },
  L1_ZH_PROSE_SAVE_NO_ACTIVITY: {
    code: "L1_ZH_PROSE_SAVE_NO_ACTIVITY",
    tier: "L1",
    severity: "warning",
    summary: "zh-only prose requires a saving throw, but no save activity was generated.",
  },
  L1_ATTACK_META_NO_ACTIVITY: {
    code: "L1_ATTACK_META_NO_ACTIVITY",
    tier: "L1",
    severity: "error",
    summary: "Source spellAttack is non-empty, but no attack activity was generated.",
  },
  L1_ZH_PROSE_ATTACK_NO_ACTIVITY: {
    code: "L1_ZH_PROSE_ATTACK_NO_ACTIVITY",
    tier: "L1",
    severity: "warning",
    summary: "zh-only prose performs a spell attack, but no attack activity was generated.",
  },
  L1_HEAL_META_NO_ACTIVITY: {
    code: "L1_HEAL_META_NO_ACTIVITY",
    tier: "L1",
    severity: "warning",
    summary: "Source miscTags includes HL (healing), but no heal activity was generated.",
  },
  L1_ZH_PROSE_HEAL_NO_ACTIVITY: {
    code: "L1_ZH_PROSE_HEAL_NO_ACTIVITY",
    tier: "L1",
    severity: "warning",
    summary: "zh-only prose restores or grants HP/Temp HP, but no heal activity was generated.",
  },
  L1_AOE_META_NO_TEMPLATE: {
    code: "L1_AOE_META_NO_TEMPLATE",
    tier: "L1",
    severity: "warning",
    summary: "Source areaTags specifies an AoE shape, but neither spell nor activity defines a template.",
  },
  L1_UPCAST_DAMAGE_NO_SCALING: {
    code: "L1_UPCAST_DAMAGE_NO_SCALING",
    tier: "L1",
    severity: "warning",
    summary: "entriesHigherLevel specifies damage/healing upcast scaling, but no damage/healing scaling was emitted.",
  },
  L1_CANTRIP_SCALE_NO_SCALING: {
    code: "L1_CANTRIP_SCALE_NO_SCALING",
    tier: "L1",
    severity: "warning",
    summary: "Cantrip indicates tier scaling, but no scaling.mode or level formula was emitted.",
  },
  L1_MULTI_ACTIVITY_SCALING_DROP: {
    code: "L1_MULTI_ACTIVITY_SCALING_DROP",
    tier: "L1",
    severity: "warning",
    summary: "One damage/healing activity carries upcast scaling while a sibling damage/healing activity lacks scaling.",
  },
  L2_SUSPECT_FALSE_CONDITION: {
    code: "L2_SUSPECT_FALSE_CONDITION",
    tier: "L2",
    severity: "error",
    summary: "Emitted condition ActiveEffect is absent from conditionInflict or appears in exclusion/cure/immunity prose.",
  },
  L2_ONGOING_MISSING_REPEAT_ACTIVITY: {
    code: "L2_ONGOING_MISSING_REPEAT_ACTIVITY",
    tier: "L2",
    severity: "warning",
    summary: "Ongoing multi-turn combat spell has no non-slot follow-up activity (all activities consume a spell slot).",
  },
  L2_SAVE_NO_DAMAGE_HALF: {
    code: "L2_SAVE_NO_DAMAGE_HALF",
    tier: "L2",
    severity: "warning",
    summary: "Save activity has 0 damage parts but sets damage.onSave='half'.",
  },
  L2_MULTI_ACT_ALL_SLOT_ONGOING: {
    code: "L2_MULTI_ACT_ALL_SLOT_ONGOING",
    tier: "L2",
    severity: "warning",
    summary: "Multi-activity leveled spell shows secondary follow-up cues while all activities consume a spell slot.",
  },
  L2_ALL_DAMAGE_TYPES_FALLBACK: {
    code: "L2_ALL_DAMAGE_TYPES_FALLBACK",
    tier: "L2",
    severity: "warning",
    summary: "Activity damage part fell back to >=10 damage types despite fewer source damageInflict types.",
  },
  L2_MISSING_SPELL_MOD: {
    code: "L2_MISSING_SPELL_MOD",
    tier: "L2",
    severity: "warning",
    summary: "Prose adds spellcasting ability modifier directly to damage/healing dice, but no emitted part references @mod.",
  },
  L2_SUSPECT_SELF_DAMAGE: {
    code: "L2_SUSPECT_SELF_DAMAGE",
    tier: "L2",
    severity: "warning",
    summary: "Single damage activity appears to originate from conditional caster self-damage/stress prose.",
  },
  L2_EXTERNAL_MODULE_FLAG: {
    code: "L2_EXTERNAL_MODULE_FLAG",
    tier: "L2",
    severity: "warning",
    summary: "ActiveEffect change mutates an external compendium module flag (flags.dnd-*).",
  },
  L3_SUMMON_EMPTY_PROFILES: {
    code: "L3_SUMMON_EMPTY_PROFILES",
    tier: "L3",
    severity: "warning",
    summary: "Summon spell (SMN) has no summon activity or empty profiles[].",
  },
  L3_BUFF_UTILITY_NO_EFFECTS: {
    code: "L3_BUFF_UTILITY_NO_EFFECTS",
    tier: "L3",
    severity: "info",
    summary: "Non-instant buff/protection spell converted to single utility activity with 0 ActiveEffects.",
  },
  L3_EXCLUSIVE_MODE_COLLAPSE: {
    code: "L3_EXCLUSIVE_MODE_COLLAPSE",
    tier: "L3",
    severity: "info",
    summary: "Multi-option exclusive-choice spell collapsed into a single activity with <=1 ActiveEffect.",
  },
  L3_UPCAST_NON_DAMAGE_UNSCALED: {
    code: "L3_UPCAST_NON_DAMAGE_UNSCALED",
    tier: "L3",
    severity: "info",
    summary: "entriesHigherLevel describes non-damage scaling (targets/duration/etc.) without activity scaling.",
  },
});

const AOE_AREA_TAGS = new Set(["S", "C", "Q", "Y", "L", "R", "W", "H"]);

const LOCAL_ABILITY_MAP = Object.freeze({
  str: "str",
  strength: "str",
  力量: "str",
  dex: "dex",
  dexterity: "dex",
  敏捷: "dex",
  con: "con",
  constitution: "con",
  体质: "con",
  int: "int",
  intelligence: "int",
  智力: "int",
  wis: "wis",
  wisdom: "wis",
  感知: "wis",
  cha: "cha",
  charisma: "cha",
  魅力: "cha",
});

const LOCAL_CONDITION_MAP = Object.freeze({
  blinded: "blinded",
  目盲: "blinded",
  charmed: "charmed",
  魅惑: "charmed",
  deafened: "deafened",
  耳聋: "deafened",
  exhaustion: "exhaustion",
  力竭: "exhaustion",
  frightened: "frightened",
  恐慌: "frightened",
  恐惧: "frightened",
  grappled: "grappled",
  擒抱: "grappled",
  受擒: "grappled",
  incapacitated: "incapacitated",
  失能: "incapacitated",
  invisible: "invisible",
  隐形: "invisible",
  隐身: "invisible",
  paralyzed: "paralyzed",
  麻痹: "paralyzed",
  petrified: "petrified",
  石化: "petrified",
  poisoned: "poisoned",
  中毒: "poisoned",
  prone: "prone",
  倒地: "prone",
  击倒: "prone",
  restrained: "restrained",
  束缚: "restrained",
  stunned: "stunned",
  震慑: "stunned",
  unconscious: "unconscious",
  昏迷: "unconscious",
});

const RE_DOUBLE_LEVEL = /@details\.level\s*\+\s*@attributes\.spell\.level\b/;
const RE_ZH_DMG_MATCH = /\d+d\d+[^。；]{0,12}(?:点|的)?(?:强酸|酸蚀|钝击|寒冷|冷冻|冰冷|火焰|力场|闪电|暗蚀|黯蚀|死灵|穿刺|毒素|心灵|精神|光耀|挥砍|雷鸣)伤害|\{@damage\s+[^}]+\}/g;
const RE_ZH_DMG_GATE = /(?:如果|若(?!干)|每?当)[^，,。；]{0,12}(?:受到(?:至少)?|承受(?:至少)?|减少|抵消|减免|免疫)\s*$|通过造成\s*$|(?:减少|抵消|减免|免疫)\s*$/;
const RE_ZH_SAVE_ACTIVE = /(?:必须|须|需要?|迫使[^。；，,]{0,12}|进行|通过|作出|做出)(?:一次)?(?:对抗[^。；，,]{0,16}的)?(?:力量|敏捷|体质|智力|感知|魅力)豁免|(?:力量|敏捷|体质|智力|感知|魅力)豁免(?:失败|成功时|若失败)/g;
const RE_ZH_SAVE_PASSIVE_TRAIL = /^\s*(?:检定)?(?:上)?(?:具有|获得|造成|提供)?(?:熟练|优势|劣势|加值|减值)/;
const RE_ZH_SAVE_PASSIVE_LEAD = /(?:维持专注|对抗[^。；，,]{0,12}效应)而?(?:进行|做出的)(?:力量|敏捷|体质|智力|感知|魅力)豁免$/;
const RE_ZH_ATK_PROSE = /(?:进行|发动|作出|做出)(?:一次|至多[^。；，,]{0,8}次)?\s*(?:近战或远程|近战|远程)法术攻击|^(?:近战或远程|近战|远程)法术攻击(?:检定)?\s*[：:]/m;
const RE_ZH_HEAL_PROSE = /(?:恢复|回复|治疗|获得)[^。；，,]{0,18}(?:\d+d\d+|\{@dice\s+[^}]+\}|\{@damage\s+[^}]+\}|\d+\s*点)[^。；，,]{0,10}(?:临时)?生命值/g;
const RE_ZH_HEAL_NEGATION = /(?:无法|不能|不再)\s*$/;
const RE_ZH_COND_EXCLUSION = /(?:免疫|解除|移除|终止|结束|不受|免于|不会|无法|不再)[^。；，,]{0,12}\{@condition\s+[^}]+\}|\{@condition\s+[^}]+\}[^。；，,]{0,8}(?:状态免疫|免疫|结束|解除|移除)/;

const RE_UPCAST_DAMAGE_PROSE = /@(?:scaledamage|scaledice)\b|\b(?:damage|healing|temporary hit points?)\s+(?:increases?|grows?)\s+by\b|\badditional\s+(?:\d+d\d+|\d+)\s+(?:[a-z]+\s+)?(?:damage|hit points?|temporary hit points?)\b|(?:伤害|治疗量?|临时生命值|生命值)[^。；]{0,20}(?:增加|提高|提升|额外(?:造成|受到|恢复|回复|获得))|额外(?:造成|受到|恢复|回复|获得)[^。；]{0,20}(?:伤害|治疗量?|临时生命值|生命值)/i;
const RE_CANTRIP_SCALE_PROSE = /(?:at 5th level|when you reach 5th level|(?:到达|达到|升至|在)\s*第?\s*5\s*级)[^。.。]{0,60}(?:damage|dice|伤害|骰)/i;
const RE_ONGOING_REPEAT_HINT = /each of your turns|on each of your subsequent turns|as a bonus action on your later turns|as a magic action on your later turns|starts its turn|ends its turn|enters the (?:area|space|wall|sphere|cube|cylinder|zone|emanation)|每(?:个)?回合(?:开始|结束)|后续(?:的)?回合|附赠动作[^。；]{0,12}(?:再次|移动|发动)/i;
const RE_BUFF_UTILITY_HINT = /armor class|ac becomes|\+\d+ bonus|advantage on|resistance to|immunity to|flying speed|speed (?:is doubled|increases)|护甲等级|AC(?:变为|获得|加值|\+)|优势|抗性|免疫|飞行速度|速度翻倍/i;
const RE_PASSIVE_CON_MAINT = /constitution\s+saving\s+throws?\s+to\s+maintain\b|维持(?:专注|\{@status\s+concentration)/i;
const RE_ACTIVE_CON_SAVE = /\b(?:makes?|succeed(?:s|ing)?\s+on)\s+a\s+constitution\s+(?:saving\s+throw|save)\b|\{@actSave\s+con\}|(?:进行|通过|作出|做出)(?:一次)?体质豁免/i;
const RE_SECONDARY_ACTIVITY_NAME = /^(?:Follow[- ]?Up\b|While Concentrating\b|Create New |Curse New |Move |Reheat\b|Recall |Return from |Withdraw |Consume |Lingering |Start of Turn |End of Turn |On Damage |Probe Deeper\b|Attack:|Indigo Save|Violet Save|Change Conditions\b|Mentally Command\b|Reassert Control\b|Dismissal\b|Break Enchantment\b|Exhale\b|后续|重复|移动|再加热|召回|取出|消耗|残余|回合开始|回合结束|受到伤害时|呼出|深入探测)/i;
const RE_EN_SPELL_MOD_DIRECT = /(?:\{@(?:damage|dice)\s+[^}]+\}|\d+d\d+)\)?\s*(?:\+|plus)\s*your\s+spellcasting\s+ability\s+mod(?:ifier)?/i;
const RE_ZH_SPELL_MOD_DIRECT = /(?:\{@(?:damage|dice)\s+[^}]+\}|\d+d\d+)\s*[）)]?\s*(?:\+|加上|外加)\s*你的?施法(?:关键)?属性调整值[^。；]{0,12}(?:伤害|生命值|治疗)/;
const RE_EN_SPELL_MOD_NON_COMBAT_GUARD = /reducing\s+(?:the\s+)?damage\s+(?:taken\s+)?by\s+(?:\{@(?:damage|dice)\s+[^}]+\}|\d+d\d+)\)?\s*(?:\+|plus)\s*your\s+spellcasting|\b(?:hit points?|HP|AC|Armor Class)[^.!?]{0,40}equal to[^.!?]{0,40}your\s+spellcasting\s+ability\s+mod/i;
const RE_ZH_SPELL_MOD_NON_COMBAT_GUARD = /(?:减少|减轻)[^。；]{0,16}(?:\{@(?:damage|dice)\s+[^}]+\}|\d+d\d+)[^。；]{0,12}施法(?:关键)?属性调整值|(?:生命值|护甲等级|AC)[^。；]{0,12}(?:等于|等同于)[^。；]{0,20}施法(?:关键)?属性调整值/;
const RE_SELF_DAMAGE_PROSE = /(?:each\s+time\s+you\s+cast|\bif\b|\bwhen(?:ever)?\b|\bshunted\b|\botherwise\b)[^.!?]{0,140}\byou\s+(?:take|suffer)\b[^.!?]{0,40}\bdamage\b|(?:若(?!干)|如果|一旦|否则|但|则|每当|失败时|被消灭|未被使用)[^。；]{0,48}你(?:自己)?(?:会|将|必须|也会|立刻)?(?:受到|承受)[^。；]{0,20}伤害/i;
const RE_EXCLUSIVE_CHOICE_CUE = /\bchoose\s+(?:one\s+of\s+the\s+following|either)\b|从以下[^。；]{0,12}中选择|选择以下(?:一|1)项/i;
const RE_META_OPTION_HEADER = /^(?:升环施法|升阶显现|高环施法|使用更高环阶|更高环阶|戏法强化|At Higher Levels|Using a Higher-Level Spell Slot|Cantrip Upgrade)/i;
const RE_TRIAGE_SMITE = /\bnext time you hit a creature with a (?:melee )?weapon attack\b|\bimmediately after hitting a target with a (?:Melee weapon|Unarmed Strike)|下一次[^。；]{0,12}(?:近战)?武器攻击命中|当你用[^。；]{0,12}武器(?:或徒手打击)?命中/i;
const RE_TRIAGE_PHASED = /\b(?:when the spell ends|if it fails (?:two|three)|until it succeeds|each time it fails|for each (?:turn|round) it remains)\b|法术结束时[^。；]{0,20}(?:无法|失能|力竭|受到)|累计失败|连续失败|每次豁免失败|直到该生物(?:成功|通过)/i;
const RE_TRIAGE_ZONE = /\benters the\b[^.!?]{0,30}\bfor the first time\b|\bends its turn there\b|\bstarts its turn (?:there|in the)\b|首次进入[^。；]{0,12}(?:或在其中)?(?:开始|结束)其回合/i;
const RE_TRIAGE_ENCHANT = /\b(?:nonmagical |a )(?:weapon|armor|shield|ammunition)\b[^.!?]{0,40}\b(?:becomes? a magic|gains? a \+\d+ bonus|deals? an extra)\b|(?:一件|一把)?(?:非魔法)?(?:武器|护甲|盾牌|弹药)[^。；]{0,20}(?:变为魔法|获得\+\d|额外造成)/i;
const RE_TRIAGE_HP_POOL = /\b(?:fewer|less) hit points?\b|\broll \d+d\d+[^.!?]{0,30}hit points?\b|生命值(?:不超过|低于|少于|小于)|掷\d+d\d+[^。；]{0,16}生命值总和/i;

/**
 * Flatten raw `5etools-uni` Rich-Text AST `entries` / `higherLevel` (or legacy entry arrays) into plain text independently,
 * preserving damage/dice/condition/act-save cues for independent regex auditing.
 * @param {unknown} raw
 * @returns {string}
 */
export function flattenSpellProse(raw) {
  if (!raw) return "";
  if (typeof raw === "string") return raw;
  if (Array.isArray(raw)) {
    const isInlineArray = raw.every(
      item => typeof item === "string"
        || (item && typeof item === "object" && !Array.isArray(item)
          && !["p", "list", "li", "section", "group", "table", "inset", "quote", "hr", "image", "ref-feature"].includes(
            String((/** @type {Record<string, unknown>} */ (item)).t ?? ""),
          )),
    );
    return raw.map(flattenSpellProse).filter(Boolean).join(isInlineArray ? "" : "\n");
  }
  if (typeof raw === "object") {
    const obj = /** @type {Record<string, unknown>} */ (raw);
    const t = typeof obj.t === "string" ? obj.t : "";
    if (t === "roll") {
      const kind = typeof obj.kind === "string" ? obj.kind : "dice";
      const formula = String(obj.formula ?? obj.label ?? "").trim();
      if (kind === "damage") return `{@damage ${formula}}`;
      if (kind === "scaledamage") return `{@scaledamage ${formula}}`;
      if (kind === "scaledice") return `{@scaledice ${formula}}`;
      return `{@dice ${formula}}`;
    }
    if (t === "vocab" || t === "ref") {
      const kind = t === "vocab" ? String(obj.vocab ?? "") : String(obj.kind ?? "");
      const label = obj.label !== undefined ? flattenSpellProse(obj.label) : String(obj.id ?? obj.text ?? "");
      if (kind === "condition") return `{@condition ${label}}`;
      if (kind === "status") return `{@status ${label}}`;
      return label;
    }
    if (t === "act-save") {
      const ab = String(obj.ability ?? "").trim().toLowerCase();
      return `{@actSave ${ab}}`;
    }
    if (t === "hit") {
      const b = typeof obj.bonus === "number" ? (obj.bonus >= 0 ? `+${obj.bonus}` : String(obj.bonus)) : String(obj.bonus ?? "");
      return b;
    }
    if (t === "dc") {
      return `DC ${String(obj.value ?? "")}`;
    }
    if (t === "recharge") {
      return `{@recharge${typeof obj.min === "number" ? ` ${obj.min}` : ""}}`;
    }

    const parts = [];
    if (obj.name !== undefined) parts.push(flattenSpellProse(obj.name));
    if (obj.title !== undefined) parts.push(flattenSpellProse(obj.title));
    if (typeof obj.entry === "string") parts.push(obj.entry);
    if (Array.isArray(obj.c)) parts.push(flattenSpellProse(obj.c));
    if (Array.isArray(obj.entries)) parts.push(flattenSpellProse(obj.entries));
    if (Array.isArray(obj.items)) parts.push(flattenSpellProse(obj.items));
    if (Array.isArray(obj.rows)) parts.push(flattenSpellProse(obj.rows));
    if (Array.isArray(obj.cells)) parts.push(flattenSpellProse(obj.cells));
    return parts.filter(Boolean).join("\n");
  }
  return "";
}

/**
 * Normalize a `UniRecord` (or plain legacy spell test fixture) into a unified view of `stats`, `meta`, and localized prose.
 * @param {UniRecord | Record<string, any> | null | undefined} rawSpell
 */
function unwrapSpellSource(rawSpell) {
  if (!rawSpell || typeof rawSpell !== "object") {
    return {
      stats: /** @type {Record<string, any>} */ ({}),
      meta: /** @type {Record<string, any>} */ ({}),
      enName: "",
      zhName: "",
      entries: /** @type {unknown} */ (null),
      higherLevel: /** @type {unknown} */ (null),
    };
  }
  const obj = /** @type {Record<string, any>} */ (rawSpell);
  const isUni = Boolean((obj.stats && typeof obj.stats === "object") || (obj.text && typeof obj.text === "object"));
  if (!isUni) {
    return {
      stats: obj,
      meta: obj,
      enName: String(obj.ENG_name ?? obj.name ?? ""),
      zhName: String(obj.name ?? ""),
      entries: obj.entries ?? null,
      higherLevel: obj.entriesHigherLevel ?? null,
    };
  }
  const textBag = obj.text ?? {};
  const primaryText = textBag.en ?? textBag.zh ?? {};
  return {
    stats: obj.stats ?? {},
    meta: obj.meta ?? {},
    enName: String(textBag.en?.name ?? ""),
    zhName: String(textBag.zh?.name ?? ""),
    entries: primaryText.entries ?? null,
    higherLevel: primaryText.higherLevel ?? primaryText.entriesHigherLevel ?? null,
  };
}

/**
 * Normalize a raw 5etools ability token into a 3-letter ability code.
 * @param {unknown} raw
 * @returns {string}
 */
function normalizeAbilityToken(raw) {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (!trimmed) return "";
  return LOCAL_ABILITY_MAP[/** @type {keyof typeof LOCAL_ABILITY_MAP} */ (trimmed)]
    ?? LOCAL_ABILITY_MAP[/** @type {keyof typeof LOCAL_ABILITY_MAP} */ (trimmed.toLowerCase())]
    ?? trimmed.toLowerCase().slice(0, 3);
}

/**
 * Normalize an English or Chinese condition token onto standard `dnd5e` status IDs.
 * @param {unknown} raw
 * @returns {string}
 */
function normalizeConditionToken(raw) {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (!trimmed) return "";
  return LOCAL_CONDITION_MAP[/** @type {keyof typeof LOCAL_CONDITION_MAP} */ (trimmed)]
    ?? LOCAL_CONDITION_MAP[/** @type {keyof typeof LOCAL_CONDITION_MAP} */ (trimmed.toLowerCase())]
    ?? trimmed.toLowerCase();
}

/**
 * Walk string leaves inside `node` and invoke `visitor(value, path)`.
 * @param {unknown} node
 * @param {(value: string, path: string) => void} visitor
 * @param {string[]} [path]
 */
function walkStringLeaves(node, visitor, path = []) {
  if (typeof node === "string") {
    visitor(node, path.join("."));
    return;
  }
  if (Array.isArray(node)) {
    for (let i = 0; i < node.length; i += 1) {
      walkStringLeaves(node[i], visitor, [...path, String(i)]);
    }
    return;
  }
  if (node && typeof node === "object") {
    for (const [k, v] of Object.entries(node)) {
      walkStringLeaves(v, visitor, [...path, k]);
    }
  }
}

/**
 * Detect whether Chinese prose contains at least one active damage dice/tag roll outside exclusion triggers.
 * @param {string} text
 * @returns {boolean}
 */
function hasActiveChineseDamageProse(text) {
  RE_ZH_DMG_MATCH.lastIndex = 0;
  for (const m of text.matchAll(RE_ZH_DMG_MATCH)) {
    const idx = m.index ?? 0;
    const before = text.slice(Math.max(0, idx - 32), idx).split(/[。；;\n]/).pop() ?? "";
    if (RE_ZH_DMG_GATE.test(before)) continue;
    return true;
  }
  return false;
}

/**
 * Detect whether Chinese prose requires an active target saving throw (excluding passive advantage/proficiency text).
 * @param {string} text
 * @returns {boolean}
 */
function hasActiveChineseSaveProse(text) {
  RE_ZH_SAVE_ACTIVE.lastIndex = 0;
  for (const m of text.matchAll(RE_ZH_SAVE_ACTIVE)) {
    const idx = m.index ?? 0;
    const end = idx + m[0].length;
    const after = text.slice(end, Math.min(text.length, end + 20));
    const windowBefore = text.slice(Math.max(0, idx - 24), end);
    if (RE_ZH_SAVE_PASSIVE_TRAIL.test(after)) continue;
    if (RE_ZH_SAVE_PASSIVE_LEAD.test(windowBefore)) continue;
    return true;
  }
  return false;
}

/**
 * Detect whether Chinese prose explicitly restores or grants HP / Temp HP (excluding negation).
 * @param {string} text
 * @returns {boolean}
 */
function hasActiveChineseHealProse(text) {
  RE_ZH_HEAL_PROSE.lastIndex = 0;
  for (const m of text.matchAll(RE_ZH_HEAL_PROSE)) {
    const idx = m.index ?? 0;
    const before = text.slice(Math.max(0, idx - 8), idx);
    if (RE_ZH_HEAL_NEGATION.test(before)) continue;
    return true;
  }
  return false;
}

/**
 * Classify a `5etools-uni` spell into one of 6 mechanism-oriented archetypes for stratified review.
 * Purely inspects raw `UniRecord` metadata and prose without depending on converter outputs.
 * @param {UniRecord | Record<string, any> | null | undefined} rawSpell
 * @returns {SpellArchetype}
 */
export function classifySpellArchetype(rawSpell) {
  if (!rawSpell || typeof rawSpell !== "object") {
    return "utility-narrative";
  }

  const { stats, enName, zhName, entries } = unwrapSpellSource(rawSpell);
  const miscTags = Array.isArray(stats.miscTags) ? stats.miscTags : [];
  const savingThrow = Array.isArray(stats.savingThrows)
    ? stats.savingThrows
    : (Array.isArray(stats.savingThrow) ? stats.savingThrow : []);
  const spellAttack = Array.isArray(stats.spellAttack) ? stats.spellAttack : [];
  const damageInflict = Array.isArray(stats.damageInflict) ? stats.damageInflict : [];
  const conditionInflict = Array.isArray(stats.conditionInflict) ? stats.conditionInflict : [];
  const prose = flattenSpellProse(entries);
  const nameAndEng = `${zhName} ${enName}`;

  if (
    miscTags.includes("SMN")
    || miscTags.includes("PRM")
    || /\b(?:polymorph|shapechange|true polymorph|teleport|teleportation|counterspell|dispel magic|wish|plane shift|dimension door)\b|变形术|完全变形|传送术|法术反制|解除魔法|祈愿术|任意门|位面转移/i.test(
      `${nameAndEng}\n${prose.slice(0, 320)}`,
    )
  ) {
    return "summon-transform-special";
  }

  if (
    savingThrow.length >= 2
    || (spellAttack.length > 0 && savingThrow.length > 0)
    || /\bchoose (?:one of the following|(?:acid|cold|fire|lightning|poison|thunder)(?:,|\s+or\b))|选择以下(?:一|1)项|选择(?:一|1)种伤害类型/i.test(
      prose,
    )
  ) {
    return "multi-mode-or-conditional";
  }

  const hasZhCombat = hasActiveChineseDamageProse(prose)
    || hasActiveChineseSaveProse(prose)
    || RE_ZH_ATK_PROSE.test(prose);
  const hasCombatSignal = damageInflict.length > 0
    || savingThrow.length > 0
    || spellAttack.length > 0
    || hasZhCombat;

  const isNonInstant = Array.isArray(stats.duration)
    && stats.duration.some((/** @type {unknown} */ d) => d && typeof d === "object" && (/** @type {Record<string, unknown>} */ (d)).type !== "instant");

  if (isNonInstant && hasCombatSignal && RE_ONGOING_REPEAT_HINT.test(prose)) {
    return "ongoing-combat";
  }

  const hasHealSignal = miscTags.includes("HL") || hasActiveChineseHealProse(prose);
  if (
    !hasCombatSignal
    && !hasHealSignal
    && (
      conditionInflict.length > 0
      || /\{@condition\s+[^}]+\}/i.test(prose)
      || (isNonInstant && RE_BUFF_UTILITY_HINT.test(prose))
    )
  ) {
    return "condition-buff-debuff";
  }

  if (hasCombatSignal || hasHealSignal) {
    return "simple-combat";
  }

  return "utility-narrative";
}

/**
 * Independently count named option blocks/items inside raw `entries` AST or legacy blocks (excluding upcast/cantrip headers).
 * @param {unknown} rawEntries
 * @returns {number}
 */
function countNamedOptionNodes(rawEntries) {
  if (!Array.isArray(rawEntries)) return 0;
  let count = 0;
  for (const node of rawEntries) {
    if (!node || typeof node !== "object" || Array.isArray(node)) continue;
    const obj = /** @type {Record<string, unknown>} */ (node);
    const name = flattenSpellProse(obj.name ?? obj.title ?? obj.ENG_name ?? "").trim();
    if (name && !RE_META_OPTION_HEADER.test(name)) {
      count += 1;
    }
    if ((obj.t === "list" || obj.type === "list") && Array.isArray(obj.items)) {
      for (const item of obj.items) {
        if (!item || typeof item !== "object" || Array.isArray(item)) continue;
        const itemObj = /** @type {Record<string, unknown>} */ (item);
        const itemName = flattenSpellProse(itemObj.name ?? "").trim();
        if (itemName && !RE_META_OPTION_HEADER.test(itemName)) {
          count += 1;
        }
      }
    }
  }
  return count;
}

/**
 * Independently identify candidate spell automation templates for spells not yet cleanly covered.
 * @param {UniRecord | Record<string, any> | null | undefined} rawSpell
 * @param {Dnd5eSpellDocumentData | null | undefined} doc
 * @param {readonly SpellAuditFinding[]} [findings]
 * @returns {string[]}
 */
export function classifyTemplateCandidates(rawSpell, doc, findings = []) {
  if (!rawSpell || typeof rawSpell !== "object") return [];
  const autoSrc = String(doc?.flags?.neptunium?.automationSource ?? "");
  const hasL2OrL3Findings = findings.some(f => f.tier === "L2" || f.tier === "L3");
  if (autoSrc === "side-data" && !hasL2OrL3Findings) return [];

  const { entries } = unwrapSpellSource(rawSpell);
  const prose = flattenSpellProse(entries);
  const candidates = [];
  if (RE_EXCLUSIVE_CHOICE_CUE.test(prose) && countNamedOptionNodes(entries) >= 2) {
    candidates.push("exclusive-modes");
  }
  if (RE_TRIAGE_SMITE.test(prose)) {
    candidates.push("smite");
  }
  if (RE_TRIAGE_PHASED.test(prose)) {
    candidates.push("phased-state");
  }
  if (RE_TRIAGE_ZONE.test(prose)) {
    candidates.push("zone-hazard");
  }
  if (doc?.system?.activation?.type === "reaction") {
    candidates.push("reaction-counter");
  }
  if (RE_TRIAGE_ENCHANT.test(prose)) {
    candidates.push("enchant-item");
  }
  if (RE_TRIAGE_HP_POOL.test(prose)) {
    candidates.push("hp-pool-threshold");
  }
  return candidates;
}

/**
 * Push a structured finding onto `findings` using `AUDIT_CHECK_CATALOG` defaults unless `severityOverride` is given.
 * @param {SpellAuditFinding[]} findings
 * @param {keyof typeof AUDIT_CHECK_CATALOG} code
 * @param {string} detail
 * @param {AuditSeverity} [severityOverride]
 */
function addFinding(findings, code, detail, severityOverride) {
  const spec = AUDIT_CHECK_CATALOG[code];
  findings.push({
    code: spec.code,
    tier: spec.tier,
    severity: severityOverride ?? spec.severity,
    detail,
  });
}

/**
 * Audit a single converted spell document against `dnd5e` `5.3.x` invariants and raw 5etools data.
 * @param {SpellAuditInputEntry} entry
 * @returns {SpellAuditRecordReport}
 */
export function auditSingleSpell(entry) {
  const { record, document: doc, warnings, degraded, convertError = null } = entry;
  const uni = record.uni ?? null;
  const { stats, entries, higherLevel } = unwrapSpellSource(uni);
  const identity = record.identity;
  const archetype = classifySpellArchetype(uni);

  /** @type {SpellAuditFinding[]} */
  const findings = [];

  if (convertError || !doc) {
    addFinding(findings, "L0_CONVERT_ERROR", convertError || "Missing converted document.");
    return {
      key: identity.key,
      englishName: identity.englishName,
      chineseName: identity.chineseName,
      displayName: identity.chineseName ?? identity.englishName ?? identity.key,
      source: identity.source,
      library: identity.library,
      rulesEdition: identity.rulesEdition,
      pairingStatus: record.pairingStatus,
      automationSource: "error",
      level: typeof stats.level === "number" ? stats.level : null,
      archetype,
      passL0: false,
      passL1: false,
      passL2: false,
      passL3: false,
      highestCleanTier: "none",
      findings,
      compactSummary: {
        school: "",
        range: "",
        duration: "",
        template: "",
        activities: [],
        effects: [],
      },
    };
  }

  const sys = doc.system;
  const acts = Object.values(sys.activities ?? {});
  const effects = Array.isArray(doc.effects) ? doc.effects : [];
  const automationSource = String(doc.flags?.neptunium?.automationSource ?? "unknown");
  const prose = flattenSpellProse(entries);
  const higherProse = flattenSpellProse(higherLevel);
  const hasHigherLevel = Array.isArray(higherLevel) ? higherLevel.length > 0 : Boolean(higherLevel);

  // L0 checks
  const lintIssues = lintSingleDocument(
    /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (doc)),
    { sourceRow: /** @type {Record<string, unknown> | null} */ (/** @type {unknown} */ (uni)) },
  );
  for (const iss of lintIssues) {
    addFinding(
      findings,
      iss.severity === "error" ? "L0_CORPUS_LINT_ERROR" : "L0_CORPUS_LINT_WARNING",
      `[Rule ${iss.rule}] ${iss.detail}`,
      iss.severity,
    );
  }

  if (degraded) {
    addFinding(findings, "L0_DEGRADED", "Spell marked degraded during conversion.");
  }

  for (const notice of warnings) {
    if (notice.code === "side-data-effect-unresolved") {
      addFinding(findings, "L0_UNRESOLVED_SIDEDATA_EFFECT", formatConversionNotice(notice));
    }
  }

  /** @type {string | null} */
  let doubleLevelPath = null;
  walkStringLeaves({ activities: sys.activities, effects }, (val, path) => {
    if (!doubleLevelPath && RE_DOUBLE_LEVEL.test(val)) {
      doubleLevelPath = `${path}: "${val.slice(0, 80)}"`;
    }
  });
  if (doubleLevelPath) {
    addFinding(findings, "L0_DOUBLE_LEVEL_FORMULA", doubleLevelPath);
  }

  for (const act of acts) {
    const parts = [
      ...(Array.isArray(act.damage?.parts) ? act.damage.parts : []),
      ...(act.healing ? [act.healing] : []),
    ];
    for (const part of parts) {
      if (
        part?.custom?.enabled === true
        && typeof part.custom.formula === "string"
        && part.custom.formula.includes("@item.level")
        && Boolean(part.scaling?.mode)
      ) {
        addFinding(
          findings,
          "L0_DOUBLE_SCALING_FORMULA",
          `Activity "${act.name || act._id}" uses custom.formula="${part.custom.formula}" with scaling.mode="${part.scaling.mode}".`,
        );
      }
    }
  }

  // L1 checks
  if (!sys.school) {
    addFinding(
      findings,
      "L1_BLANK_SCHOOL",
      `Unrecognized source school "${String(stats.school ?? "")}" left system.school blank.`,
    );
  }

  const rangeFallback = warnings.find(notice => (
    notice.code === "spell-range-distance-unknown" || notice.code === "spell-range-type-unknown"
  ));
  if (rangeFallback) {
    addFinding(findings, "L1_RANGE_FALLBACK_SPEC", formatConversionNotice(rangeFallback));
  }

  const rawCastingTimes = Array.isArray(stats.castingTime)
    ? stats.castingTime
    : (Array.isArray(stats.time) ? stats.time : []);
  if (rawCastingTimes.length > 1) {
    addFinding(findings, "L1_MULTIPLE_CASTING_TIMES", `Source spell defines ${rawCastingTimes.length} casting times.`);
  }

  const hasEnchantDamageEffects = acts.some(a => a.type === "enchant")
    && effects.some(e => e.type === "enchantment" && (e.changes ?? []).some(c => c?.key === "system.damage.parts"));
  const hasDmgPart = acts.some(a => (a.damage?.parts?.length ?? 0) > 0) || hasEnchantDamageEffects;
  if (Array.isArray(stats.damageInflict) && stats.damageInflict.length > 0 && !hasDmgPart) {
    addFinding(
      findings,
      "L1_DAMAGE_META_NO_PART",
      `damageInflict=[${stats.damageInflict.join(", ")}] but 0 damage parts generated.`,
    );
  } else if (record.pairingStatus === "zh-only" && !hasDmgPart && hasActiveChineseDamageProse(prose)) {
    addFinding(
      findings,
      "L1_ZH_PROSE_DAMAGE_NO_PART",
      "zh-only prose describes active damage dice/tag, but 0 damage parts were generated.",
    );
  }

  const saveActs = acts.filter(a => a.type === "save");
  const rawSavingThrows = Array.isArray(stats.savingThrows)
    ? stats.savingThrows
    : (Array.isArray(stats.savingThrow) ? stats.savingThrow : []);
  if (rawSavingThrows.length > 0) {
    const rawSaveSet = new Set(rawSavingThrows.map(normalizeAbilityToken).filter(Boolean));
    if (saveActs.length === 0) {
      addFinding(
        findings,
        "L1_SAVE_META_NO_ACTIVITY",
        `savingThrow=[${[...rawSaveSet].join(", ")}] but 0 save activities generated.`,
      );
    } else if (rawSaveSet.size >= 2) {
      const covered = new Set(saveActs.flatMap(a => a.save?.ability ?? []).map(normalizeAbilityToken));
      const ignorePassiveCon = rawSaveSet.has("con")
        && RE_PASSIVE_CON_MAINT.test(prose)
        && !RE_ACTIVE_CON_SAVE.test(prose);
      const missing = [...rawSaveSet].filter(ab => !covered.has(ab) && !(ignorePassiveCon && ab === "con"));
      if (missing.length > 0) {
        addFinding(
          findings,
          "L1_MULTI_SAVE_TRUNCATED",
          `Source savingThrow=[${[...rawSaveSet].join(",")}] truncated to [${[...covered].join(",")}].`,
        );
      }
    }
  } else if (record.pairingStatus === "zh-only" && saveActs.length === 0 && hasActiveChineseSaveProse(prose)) {
    addFinding(
      findings,
      "L1_ZH_PROSE_SAVE_NO_ACTIVITY",
      "zh-only prose requires a saving throw, but 0 save activities were generated.",
    );
  }

  const atkActs = acts.filter(a => a.type === "attack");
  if (Array.isArray(stats.spellAttack) && stats.spellAttack.length > 0) {
    if (atkActs.length === 0) {
      addFinding(
        findings,
        "L1_ATTACK_META_NO_ACTIVITY",
        `spellAttack=[${stats.spellAttack.join(", ")}] but 0 attack activities generated.`,
      );
    }
  } else if (record.pairingStatus === "zh-only" && atkActs.length === 0 && RE_ZH_ATK_PROSE.test(prose)) {
    addFinding(
      findings,
      "L1_ZH_PROSE_ATTACK_NO_ACTIVITY",
      "zh-only prose performs a spell attack, but 0 attack activities were generated.",
    );
  }

  const healActs = acts.filter(a => a.type === "heal");
  const hasHealTag = Array.isArray(stats.miscTags) && stats.miscTags.includes("HL");
  if (hasHealTag && healActs.length === 0) {
    addFinding(
      findings,
      "L1_HEAL_META_NO_ACTIVITY",
      "miscTags includes HL, but 0 heal activities were generated.",
    );
  } else if (record.pairingStatus === "zh-only" && healActs.length === 0 && hasActiveChineseHealProse(prose)) {
    addFinding(
      findings,
      "L1_ZH_PROSE_HEAL_NO_ACTIVITY",
      "zh-only prose restores/grants HP or Temp HP, but 0 heal activities were generated.",
    );
  }

  const aoeTags = (Array.isArray(stats.areaTags) ? stats.areaTags : []).filter((/** @type {unknown} */ t) => typeof t === "string" && AOE_AREA_TAGS.has(t));
  const hasTemplate = Boolean(sys.target?.template?.type) || acts.some(a => Boolean(a.target?.template?.type));
  if (aoeTags.length > 0 && !hasTemplate) {
    const subCategory = aoeTags.includes("W")
      ? "wall"
      : (atkActs.length > 0 ? "attack-with-aoe" : "aoe");
    addFinding(
      findings,
      "L1_AOE_META_NO_TEMPLATE",
      `[${subCategory}] areaTags=[${aoeTags.join(",")}] has no template.`,
    );
  }

  const hasPartScaling = acts.some(
    a => (a.damage?.parts ?? []).some(p => Boolean(p?.scaling?.mode)) || Boolean(a.healing?.scaling?.mode),
  );
  const hasAnyScaling = hasPartScaling || acts.some(
    a => Boolean(a.consumption?.scaling?.allowed)
      || Boolean(/** @type {any} */ (a.target?.template)?.scaling?.mode)
      || Boolean(/** @type {any} */ (a.target?.affects)?.scaling?.mode),
  );
  let usesItemLevelFormula = false;
  let usesCantripLevelFormula = false;
  walkStringLeaves(sys.activities, val => {
    if (/@item\.level\b/.test(val)) usesItemLevelFormula = true;
    if (/@details\.level\b|floor\s*\(/i.test(val)) usesCantripLevelFormula = true;
  });

  const hasEnchantLevelTiers = acts.some(
    a => a.type === "enchant" && new Set((a.effects ?? []).map(ref => ref?.level?.min).filter(v => typeof v === "number")).size >= 2,
  );
  let flaggedUpcastDamage = false;
  if (typeof stats.level === "number" && stats.level > 0 && hasHigherLevel) {
    if (RE_UPCAST_DAMAGE_PROSE.test(higherProse) && !hasPartScaling && !usesItemLevelFormula && !hasEnchantLevelTiers) {
      flaggedUpcastDamage = true;
      addFinding(
        findings,
        "L1_UPCAST_DAMAGE_NO_SCALING",
        "entriesHigherLevel indicates damage/healing scaling, but no part scaling or @item.level formula was emitted.",
      );
    }
  }

  if (stats.level === 0) {
    const hasCantripCue = Boolean(stats.scalingLevelDice) || RE_CANTRIP_SCALE_PROSE.test(`${prose}\n${higherProse}`);
    if (hasCantripCue && !hasPartScaling && !usesCantripLevelFormula) {
      addFinding(
        findings,
        "L1_CANTRIP_SCALE_NO_SCALING",
        "Cantrip indicates tier scaling, but no scaling.mode or level formula was emitted.",
      );
    }
  }

  if (hasHigherLevel) {
    const actsWithScaledParts = acts.filter(
      a => (a.damage?.parts ?? []).some(p => Boolean(p?.scaling?.mode)) || Boolean(a.healing?.scaling?.mode),
    );
    const actsWithUnscaledCombatParts = acts.filter(a => {
      const parts = [...(a.damage?.parts ?? []), ...(a.healing ? [a.healing] : [])];
      return parts.length > 0 && parts.every(p => !p?.scaling?.mode);
    });
    const initialOnlyScaling = /\binitial damage\b/i.test(higherProse)
      && !/\b(?:initial and|both)\b/i.test(higherProse);
    if (actsWithScaledParts.length > 0 && actsWithUnscaledCombatParts.length > 0 && !initialOnlyScaling) {
      addFinding(
        findings,
        "L1_MULTI_ACTIVITY_SCALING_DROP",
        `${actsWithScaledParts.length} activity/activities have scaling while ${actsWithUnscaledCombatParts.length} sibling damage/healing activity/activities lack scaling.`,
      );
    }
  }

  // L2 checks
  if (automationSource !== "side-data" && automationSource !== "recipe" && effects.length > 0) {
    const condInflictNorm = new Set(
      (Array.isArray(stats.conditionInflict) ? stats.conditionInflict : [])
        .map(normalizeConditionToken)
        .filter(Boolean),
    );
    const emittedStatuses = [...new Set(effects.flatMap(e => e.statuses ?? []).map(normalizeConditionToken).filter(Boolean))];
    if (emittedStatuses.length > 0) {
      const extraStatuses = emittedStatuses.filter(s => !condInflictNorm.has(s));

      if (record.uni?.text?.en) {
        if (extraStatuses.length > 0) {
          addFinding(
            findings,
            "L2_SUSPECT_FALSE_CONDITION",
            `Emitted statuses [${extraStatuses.join(",")}] missing from English conditionInflict=[${[...condInflictNorm].join(",")}].`,
            "error",
          );
        }
      } else if (
        condInflictNorm.size > 0
          ? extraStatuses.length > 0
          : RE_ZH_COND_EXCLUSION.test(prose)
      ) {
        addFinding(
          findings,
          "L2_SUSPECT_FALSE_CONDITION",
          `zh-only spell emitted statuses [${emittedStatuses.join(",")}] (conditionInflict=[${[...condInflictNorm].join(",")}]) with exclusion/mismatch cues.`,
          "warning",
        );
      }
    }
  }

  const isOneRoundDuration = sys.duration?.units === "round" && Number(sys.duration.value || 1) <= 1;
  const isOngoingCombat = typeof sys.level === "number" && sys.level > 0
    && Boolean(sys.duration?.units)
    && sys.duration.units !== "inst"
    && !isOneRoundDuration
    && acts.some(a => a.type === "attack" || a.type === "save" || a.type === "damage")
    && RE_ONGOING_REPEAT_HINT.test(prose);
  if (isOngoingCombat && acts.length > 0 && acts.every(a => a.consumption?.spellSlot === true)) {
    addFinding(
      findings,
      "L2_ONGOING_MISSING_REPEAT_ACTIVITY",
      `Ongoing combat spell (${sys.duration.units}) has ${acts.length} activity/activities all consuming a spell slot.`,
    );
  }

  if (acts.some(a => a.type === "save" && (a.damage?.parts?.length ?? 0) === 0 && a.damage?.onSave === "half")) {
    addFinding(
      findings,
      "L2_SAVE_NO_DAMAGE_HALF",
      "Save activity has 0 damage parts but sets damage.onSave='half'.",
    );
  }

  if (typeof sys.level === "number" && sys.level > 0 && acts.length >= 2 && acts.every(a => a.consumption?.spellSlot === true)) {
    const hasReplenishUse = acts.some(
      a => (a.consumption?.targets ?? []).some(t => t?.type === "itemUses" && String(t.value ?? "").trim().startsWith("-")),
    );
    const hasPositiveItemUse = hasReplenishUse && acts.some(
      a => (a.consumption?.targets ?? []).some(t => t?.type === "itemUses" && !String(t.value ?? "").trim().startsWith("-")),
    );
    const hasConcImg = acts.some(a => /statuses\/concentrating\.svg/i.test(String(a.img ?? "")));
    const parentCond = String(sys.activation?.condition ?? "");
    const hasSecondaryCond = acts.some(
      a => Boolean(a.activation?.condition) && String(a.activation?.condition ?? "") !== parentCond,
    );
    const hasSecondaryName = acts.some(a => RE_SECONDARY_ACTIVITY_NAME.test(String(a.name ?? "")));
    if (hasConcImg || hasSecondaryCond || hasPositiveItemUse || hasSecondaryName) {
      addFinding(
        findings,
        "L2_MULTI_ACT_ALL_SLOT_ONGOING",
        `Multi-activity leveled spell (${acts.length} activities) has secondary follow-up cues while all consume a spell slot.`,
      );
    }
  }

  const rawDamageInflictCount = Array.isArray(stats.damageInflict) ? stats.damageInflict.length : 0;
  if (
    rawDamageInflictCount < 10
    && acts.some(a => (a.damage?.parts ?? []).some(p => (p?.types?.length ?? 0) >= 10))
  ) {
    addFinding(
      findings,
      "L2_ALL_DAMAGE_TYPES_FALLBACK",
      "Activity damage part fell back to >=10 damage types despite fewer source damageInflict types.",
    );
  }

  const combatParts = acts.flatMap(a => [...(a.damage?.parts ?? []), ...(a.healing ? [a.healing] : [])]);
  if (combatParts.length > 0) {
    const hasAtMod = combatParts.some(
      p => /@mod\b/.test(String(p?.bonus ?? "")) || /@mod\b/.test(String(p?.custom?.formula ?? "")),
    );
    const hasDirectModProse = (RE_EN_SPELL_MOD_DIRECT.test(prose) && !RE_EN_SPELL_MOD_NON_COMBAT_GUARD.test(prose))
      || (RE_ZH_SPELL_MOD_DIRECT.test(prose) && !RE_ZH_SPELL_MOD_NON_COMBAT_GUARD.test(prose));
    if (!hasAtMod && hasDirectModProse) {
      addFinding(
        findings,
        "L2_MISSING_SPELL_MOD",
        "Prose adds spellcasting ability modifier directly to damage/healing dice, but emitted parts lack @mod.",
      );
    }
  }

  if (acts.length === 1 && acts[0].type === "damage" && RE_SELF_DAMAGE_PROSE.test(prose)) {
    addFinding(
      findings,
      "L2_SUSPECT_SELF_DAMAGE",
      "Single damage activity appears to originate from conditional caster self-damage/stress prose.",
    );
  }

  if (effects.some(e => Array.isArray(e.changes) && e.changes.some(c => /^flags\.dnd-[a-z0-9-]+\./i.test(String(c?.key ?? ""))))) {
    addFinding(
      findings,
      "L2_EXTERNAL_MODULE_FLAG",
      "ActiveEffect change references an external compendium module flag (flags.dnd-*).",
    );
  }

  // L3 checks
  const isSummon = Array.isArray(stats.miscTags) && stats.miscTags.includes("SMN");
  if (isSummon) {
    const summonActs = acts.filter(a => a.type === "summon");
    if (summonActs.length === 0 || summonActs.every(a => !(/** @type {any} */ (a).profiles?.length > 0))) {
      addFinding(
        findings,
        "L3_SUMMON_EMPTY_PROFILES",
        summonActs.length === 0
          ? "SMN tag present, but no summon activity was generated."
          : "Summon activity generated with empty profiles[].",
      );
    }
  }

  if (
    acts.length === 1
    && acts[0].type === "utility"
    && Boolean(sys.duration?.units)
    && sys.duration.units !== "inst"
    && effects.length === 0
    && RE_BUFF_UTILITY_HINT.test(prose)
  ) {
    addFinding(
      findings,
      "L3_BUFF_UTILITY_NO_EFFECTS",
      `Single utility activity (${sys.duration.units}) with 0 ActiveEffects despite buff/protection cues.`,
    );
  }

  const hasAttackTypeChoice = acts[0]?.type === "attack"
    && (acts[0].damage?.parts ?? []).some(p => (p?.types?.length ?? 0) >= 2);
  if (
    RE_EXCLUSIVE_CHOICE_CUE.test(prose)
    && countNamedOptionNodes(entries) >= 2
    && acts.length === 1
    && effects.length <= 1
    && !hasAttackTypeChoice
  ) {
    addFinding(
      findings,
      "L3_EXCLUSIVE_MODE_COLLAPSE",
      "Multi-option exclusive-choice spell collapsed into a single activity with <=1 ActiveEffect.",
    );
  }

  if (
    typeof stats.level === "number"
    && stats.level > 0
    && hasHigherLevel
    && !flaggedUpcastDamage
    && !hasAnyScaling
    && !usesItemLevelFormula
  ) {
    addFinding(
      findings,
      "L3_UPCAST_NON_DAMAGE_UNSCALED",
      "entriesHigherLevel describes non-damage upcast changes without activity scaling.",
    );
  }

  const passL0 = !findings.some(f => f.tier === "L0" && f.severity === "error");
  const passL1 = passL0 && !findings.some(f => f.tier === "L1" && (f.severity === "error" || f.severity === "warning"));
  const passL2 = passL1 && !findings.some(f => f.tier === "L2" && (f.severity === "error" || f.severity === "warning"));
  const passL3 = passL2 && !findings.some(f => f.tier === "L3");

  /** @type {"none" | AuditTier} */
  const highestCleanTier = passL3
    ? "L3"
    : (passL2 ? "L2" : (passL1 ? "L1" : (passL0 ? "L0" : "none")));

  return {
    key: identity.key,
    englishName: identity.englishName,
    chineseName: identity.chineseName,
    displayName: doc.name,
    source: identity.source,
    library: identity.library,
    rulesEdition: identity.rulesEdition,
    pairingStatus: record.pairingStatus,
    automationSource,
    level: sys.level ?? null,
    archetype,
    passL0,
    passL1,
    passL2,
    passL3,
    highestCleanTier,
    findings,
    compactSummary: {
      school: sys.school || "",
      range: sys.range?.units === "spec"
        ? `spec(${sys.range.special || ""})`
        : `${sys.range?.value ?? ""}${sys.range?.units ?? ""}`,
      duration: `${sys.duration?.value ?? ""}${sys.duration?.units ?? ""}${sys.properties?.includes("concentration") ? "[C]" : ""}`,
      template: sys.target?.template?.type
        ? `${sys.target.template.type}(${sys.target.template.size || ""})`
        : "",
      activities: acts.map(a => {
        const slot = a.consumption?.spellSlot ? "slot" : "free";
        const parts = (a.damage?.parts ?? [])
          .map(p => `${p.number ? `${p.number}d${p.denomination}` : (p.custom?.formula || p.bonus)}[${(p.types ?? []).join("/")}]`)
          .join("+");
        const heal = a.healing
          ? `${a.healing.number ? `${a.healing.number}d${a.healing.denomination}` : (a.healing.custom?.formula || a.healing.bonus)}[${(a.healing.types ?? []).join("/")}]`
          : "";
        return `${a.type}(${slot}${parts ? ` dmg:${parts}` : ""}${heal ? ` heal:${heal}` : ""})`;
      }),
      effects: effects.map(e => `${e.name}[${(e.statuses ?? []).join(",") || "custom"}:${(e.changes ?? []).length}]`),
    },
  };
}

/**
 * Deterministic 32-bit FNV-1a hash + mulberry32 PRNG for reproducible stratified sampling.
 * @param {string} seedText
 * @returns {() => number}
 */
function createSeededRng(seedText) {
  let h = 0x811c9dc5;
  for (let i = 0; i < seedText.length; i += 1) {
    h ^= seedText.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  let state = h >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Deterministically pick up to `count` items from `list` without mutating `list`.
 * @template T
 * @param {readonly T[]} list
 * @param {number} count
 * @param {() => number} rng
 * @returns {T[]}
 */
function sampleDeterministically(list, count, rng) {
  if (count <= 0 || list.length === 0) return [];
  const copy = [...list];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy.slice(0, Math.min(count, copy.length));
}

/**
 * Determine whether a `UniRecord` spell is covered by official Free/Basic/SRD rules (`srd` / `srd52`).
 * @param {UniRecord | Record<string, unknown> | null | undefined} raw
 * @returns {boolean}
 */
function isRawSpellFreeSrd(raw) {
  if (!raw || typeof raw !== "object") return false;
  const { meta } = unwrapSpellSource(raw);
  return meta.srd === true
    || (typeof meta.srd === "string" && meta.srd.trim().length > 0)
    || meta.srd52 === true
    || (typeof meta.srd52 === "string" && meta.srd52.trim().length > 0);
}

/**
 * Aggregate spell audit statistics across a corpus of converted spell entries.
 * @param {ReadonlyArray<SpellAuditInputEntry>} entries
 * @param {{
 *   samplePerBucket?: number,
 *   sampleSeed?: string,
 * }} [options]
 */
export function auditSpellCorpus(entries, options = {}) {
  const samplePerBucket = options.samplePerBucket ?? 10;
  const sampleSeed = options.sampleSeed ?? "neptunium-spell-audit-v1";
  const rng = createSeededRng(sampleSeed);

  /** @type {SpellAuditRecordReport[]} */
  const allReports = [];
  /** @type {{ error: number, warning: number, info: number }} */
  const severityCounts = { error: 0, warning: 0, info: 0 };
  let cleanOfErrors = 0;
  let cleanOfErrorsAndWarnings = 0;
  const tierPassCounts = { L0: 0, L1: 0, L2: 0, L3: 0 };
  const effectStats = {
    totalEffects: 0,
    effectsWithChanges: 0,
    effectsStatusOnly: 0,
    effectsEmptyBoth: 0,
  };

  /**
   * @typedef {{
   *   total: number,
   *   passL0: number,
   *   passL1: number,
   *   passL2: number,
   *   passL3: number,
   *   errorSpells: number,
   *   warningSpells: number,
   * }} BucketStats
   */

  /** @param {Record<string, BucketStats>} map @param {string} key @param {SpellAuditRecordReport} rep */
  const recordBucket = (map, key, rep) => {
    if (!map[key]) {
      map[key] = { total: 0, passL0: 0, passL1: 0, passL2: 0, passL3: 0, errorSpells: 0, warningSpells: 0 };
    }
    const b = map[key];
    b.total += 1;
    if (rep.passL0) b.passL0 += 1;
    if (rep.passL1) b.passL1 += 1;
    if (rep.passL2) b.passL2 += 1;
    if (rep.passL3) b.passL3 += 1;
    if (rep.findings.some(f => f.severity === "error")) b.errorSpells += 1;
    if (rep.findings.some(f => f.severity === "warning")) b.warningSpells += 1;
  };

  /** @type {{
   *   library: Record<string, BucketStats>,
   *   pairingStatus: Record<string, BucketStats>,
   *   rulesEdition: Record<string, BucketStats>,
   *   automationSource: Record<string, BucketStats>,
   *   archetype: Record<string, BucketStats>,
   * }} */
  const breakdowns = {
    library: {},
    pairingStatus: {},
    rulesEdition: {},
    automationSource: {},
    archetype: {},
  };

  /** @type {Record<string, { code: string, tier: AuditTier, severity: AuditSeverity, count: number, summary: string, samples: string[] }>} */
  const countsByCode = {};
  /** @type {Record<string, { total: number, official: number, officialNonSrd: number, officialSrd: number, ours: number, thirdParty: number, officialNonSrdSamples: string[], officialSrdSamples: string[], oursSamples: string[], thirdPartySamples: string[] }>} */
  const triageAcc = {};
  /** @type {Record<SpellArchetype, SpellAuditRecordReport[]>} */
  const byArchetypeReports = {
    "simple-combat": [],
    "ongoing-combat": [],
    "condition-buff-debuff": [],
    "multi-mode-or-conditional": [],
    "summon-transform-special": [],
    "utility-narrative": [],
  };

  for (const entry of entries) {
    const rep = auditSingleSpell(entry);
    allReports.push(rep);
    byArchetypeReports[rep.archetype].push(rep);

    if (rep.automationSource !== "recipe") {
      const rawForTriage = entry.record.uni ?? null;
      const isFreeSrd = isRawSpellFreeSrd(rawForTriage);
      const candidates = classifyTemplateCandidates(rawForTriage, entry.document, rep.findings);
      const triageSampleLabel = `${rep.englishName || rep.chineseName || rep.key} (${rep.source}/${rep.pairingStatus}/${rep.automationSource})`;
      for (const slug of candidates) {
        if (!triageAcc[slug]) {
          triageAcc[slug] = {
            total: 0,
            official: 0,
            officialNonSrd: 0,
            officialSrd: 0,
            ours: 0,
            thirdParty: 0,
            officialNonSrdSamples: [],
            officialSrdSamples: [],
            oursSamples: [],
            thirdPartySamples: [],
          };
        }
        const bucket = triageAcc[slug];
        bucket.total += 1;
        if (rep.library === "official") {
          bucket.official += 1;
          if (isFreeSrd) {
            bucket.officialSrd += 1;
            if (bucket.officialSrdSamples.length < 10) bucket.officialSrdSamples.push(triageSampleLabel);
          } else {
            bucket.officialNonSrd += 1;
            if (bucket.officialNonSrdSamples.length < 10) bucket.officialNonSrdSamples.push(triageSampleLabel);
          }
        } else if (rep.library === "ours") {
          bucket.ours += 1;
          if (bucket.oursSamples.length < 10) bucket.oursSamples.push(triageSampleLabel);
        } else {
          bucket.thirdParty += 1;
          if (bucket.thirdPartySamples.length < 10) bucket.thirdPartySamples.push(triageSampleLabel);
        }
      }
    }

    if (entry.document) {
      for (const eff of entry.document.effects ?? []) {
        effectStats.totalEffects += 1;
        const hasChanges = (eff.changes?.length ?? 0) > 0;
        const hasStatuses = (eff.statuses?.length ?? 0) > 0;
        if (hasChanges) effectStats.effectsWithChanges += 1;
        else if (hasStatuses) effectStats.effectsStatusOnly += 1;
        else effectStats.effectsEmptyBoth += 1;
      }
    }

    if (rep.passL0) tierPassCounts.L0 += 1;
    if (rep.passL1) tierPassCounts.L1 += 1;
    if (rep.passL2) tierPassCounts.L2 += 1;
    if (rep.passL3) tierPassCounts.L3 += 1;

    const hasError = rep.findings.some(f => f.severity === "error");
    const hasWarn = rep.findings.some(f => f.severity === "warning");
    if (!hasError) cleanOfErrors += 1;
    if (!hasError && !hasWarn) cleanOfErrorsAndWarnings += 1;

    recordBucket(breakdowns.library, rep.library, rep);
    recordBucket(breakdowns.pairingStatus, rep.pairingStatus, rep);
    recordBucket(breakdowns.rulesEdition, rep.rulesEdition, rep);
    recordBucket(breakdowns.automationSource, rep.automationSource, rep);
    recordBucket(breakdowns.archetype, rep.archetype, rep);

    const seenInSpell = new Set();
    for (const f of rep.findings) {
      severityCounts[f.severity] += 1;
      if (!countsByCode[f.code]) {
        countsByCode[f.code] = {
          code: f.code,
          tier: f.tier,
          severity: f.severity,
          count: 0,
          summary: AUDIT_CHECK_CATALOG[f.code]?.summary ?? "",
          samples: [],
        };
      } else if (f.severity === "error" && countsByCode[f.code].severity !== "error") {
        countsByCode[f.code].severity = "error";
      }
      if (!seenInSpell.has(f.code)) {
        seenInSpell.add(f.code);
        countsByCode[f.code].count += 1;
        if (countsByCode[f.code].samples.length < 12) {
          countsByCode[f.code].samples.push(
            `${rep.englishName || rep.chineseName || rep.key} (${rep.source}/${rep.pairingStatus}/${rep.automationSource})`,
          );
        }
      }
    }
  }

  /** @type {Record<string, { total: number, official: number, officialNonSrd: number, officialSrd: number, ours: number, thirdParty: number, samples: string[] }>} */
  const templateTriage = {};
  for (const [slug, bucket] of Object.entries(triageAcc).sort((a, b) => b[1].total - a[1].total)) {
    templateTriage[slug] = {
      total: bucket.total,
      official: bucket.official,
      officialNonSrd: bucket.officialNonSrd,
      officialSrd: bucket.officialSrd,
      ours: bucket.ours,
      thirdParty: bucket.thirdParty,
      samples: [
        ...bucket.officialNonSrdSamples,
        ...bucket.officialSrdSamples,
        ...bucket.oursSamples,
        ...bucket.thirdPartySamples,
      ].slice(0, 10),
    };
  }

  /** @type {Record<string, SpellAuditRecordReport[]>} */
  const stratifiedSample = {};
  for (const [arch, list] of Object.entries(byArchetypeReports)) {
    const sorted = [...list].sort((a, b) => a.key.localeCompare(b.key));
    stratifiedSample[arch] = sampleDeterministically(sorted, samplePerBucket, rng);
  }

  return {
    schemaVersion: 1,
    totalSpells: allReports.length,
    tierPassCounts,
    severityCounts: {
      ...severityCounts,
      cleanOfErrors,
      cleanOfErrorsAndWarnings,
    },
    effectStats,
    breakdowns,
    countsByCode,
    noticeCodeCounts: countConversionNoticeCodes(entries.flatMap(entry => entry.warnings)),
    templateTriage,
    stratifiedSample,
    recordsWithFindings: allReports.filter(r => r.findings.length > 0),
  };
}

/**
 * Normalize an English spell name independently for reference matching.
 * @param {unknown} raw
 * @returns {string}
 */
function normalizeEnRefName(raw) {
  if (typeof raw !== "string") return "";
  return raw
    .replace(/['’]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/**
 * Normalize a Chinese spell name independently for reference matching.
 * @param {unknown} raw
 * @returns {string}
 */
function normalizeZhRefName(raw) {
  if (typeof raw !== "string") return "";
  return raw
    .toLowerCase()
    .replace(/[\s·・•\-—_()（）[\]【】'’"“”]+/g, "")
    .trim();
}

/**
 * Infer a concrete edition (`"2014"` | `"2024"` | `""`) from a Foundry reference spell document.
 * @param {Record<string, any>} refDoc
 * @returns {"2014" | "2024" | ""}
 */
function inferReferenceEdition(refDoc) {
  const sysRules = String(refDoc?.system?.source?.rules ?? "").trim();
  if (sysRules === "2014" || sysRules === "2024") return sysRules;
  const explicitEd = String(refDoc?._referenceEdition ?? "").trim();
  if (explicitEd === "2014" || explicitEd === "2024") return explicitEd;
  const pack = String(refDoc?._referencePack ?? "").trim();
  if (pack === "dnd5e.spells" || pack === "dnd-tashas-cauldron.tcoe-character-options") return "2014";
  if (
    pack === "dnd5e.spells24"
    || pack.startsWith("dnd-players-handbook.")
    || pack.startsWith("dnd-heroes-faerun.")
    || pack.startsWith("dnd-forge-artificer.")
    || pack.startsWith("dnd-ravenloft-horrors-within.")
    || pack.startsWith("dnd-arcana-unleashed.")
  ) {
    return "2024";
  }
  return "";
}

/**
 * Extract plain activities array from a Foundry spell document (supporting Array or keyed Object).
 * @param {unknown} rawActivities
 * @returns {Record<string, any>[]}
 */
function extractRefActivities(rawActivities) {
  if (!rawActivities || typeof rawActivities !== "object") return [];
  if (Array.isArray(rawActivities)) return rawActivities.filter(a => a && typeof a === "object");
  return Object.values(rawActivities).filter(a => a && typeof a === "object");
}

/**
 * Format damage parts cleanly for reference comparison.
 * @param {Record<string, any>[]} acts
 * @returns {string}
 */
function formatDamageFormulas(acts) {
  return acts
    .flatMap(a => (Array.isArray(a?.damage?.parts) ? a.damage.parts : []))
    .map(p => {
      const base = p?.number && p?.denomination
        ? `${p.number}d${p.denomination}`
        : (p?.custom?.enabled ? String(p.custom.formula ?? "") : "");
      const bonus = p?.bonus ? `+${p.bonus}` : "";
      return `${base}${bonus}`.replace(/\s+/g, "").toLowerCase();
    })
    .filter(Boolean)
    .sort()
    .join("|");
}

/**
 * Format damage types cleanly for reference comparison.
 * @param {Record<string, any>[]} acts
 * @returns {string}
 */
function formatDamageTypes(acts) {
  return [
    ...new Set(
      acts
        .flatMap(a => (Array.isArray(a?.damage?.parts) ? a.damage.parts : []))
        .flatMap(p => (Array.isArray(p?.types) ? p.types : []))
        .map(t => String(t).toLowerCase()),
    ),
  ]
    .sort()
    .join(",");
}

/**
 * Format damage/healing scaling rules cleanly for reference comparison.
 * @param {Record<string, any>[]} acts
 * @returns {string}
 */
function formatPartScaling(acts) {
  return acts
    .flatMap(a => [
      ...(Array.isArray(a?.damage?.parts) ? a.damage.parts : []),
      ...(a?.healing ? [a.healing] : []),
    ])
    .map(p => {
      const mode = p?.scaling?.mode;
      if (!mode) return "";
      const val = p.scaling.number ?? p.scaling.formula ?? "";
      return `${mode}:${String(val).replace(/\s+/g, "")}`;
    })
    .filter(Boolean)
    .sort()
    .join("|");
}

/**
 * Compare Neptunium converted spell documents against an optional array of external Foundry `dnd5e` reference spells.
 * Enforces strict 2014 vs 2024 edition isolation and conservative ambiguous-match skipping.
 * @param {ReadonlyArray<SpellAuditInputEntry>} entries
 * @param {ReadonlyArray<Record<string, any>>} referenceDocs
 */
export function compareAgainstReferenceSpells(entries, referenceDocs) {
  /** @type {Map<string, SpellAuditInputEntry[]>} */
  const byEn = new Map();
  /** @type {Map<string, SpellAuditInputEntry[]>} */
  const byZh = new Map();

  for (const entry of entries) {
    if (!entry.document) continue;
    const enKey = normalizeEnRefName(entry.record.identity.englishName);
    if (enKey) {
      if (!byEn.has(enKey)) byEn.set(enKey, []);
      byEn.get(enKey)?.push(entry);
    }
    const zhKey = normalizeZhRefName(entry.record.identity.chineseName);
    if (zhKey) {
      if (!byZh.has(zhKey)) byZh.set(zhKey, []);
      byZh.get(zhKey)?.push(entry);
    }
  }

  let matchedCount = 0;
  let unmatchedReferenceCount = 0;
  let ambiguousSkippedCount = 0;

  const tiers = {
    tier1CoreMeta: 0,
    tier1WithSchool: 0,
    tier2CoreCombat: 0,
    tier2WithTemplateAndScaling: 0,
    tier3StrictParity: 0,
  };

  /** @type {Record<string, { matched: number, tier1CoreMeta: number, tier2CoreCombat: number, tier2WithTemplateAndScaling: number, tier3StrictParity: number }>} */
  const byCategory = {
    combat: { matched: 0, tier1CoreMeta: 0, tier2CoreCombat: 0, tier2WithTemplateAndScaling: 0, tier3StrictParity: 0 },
    nonCombat: { matched: 0, tier1CoreMeta: 0, tier2CoreCombat: 0, tier2WithTemplateAndScaling: 0, tier3StrictParity: 0 },
  };
  /** @type {Record<string, { matched: number, tier1CoreMeta: number, tier2CoreCombat: number, tier2WithTemplateAndScaling: number, tier3StrictParity: number }>} */
  const byAutomationSource = {};

  const fieldMismatches = {
    level: 0,
    school: 0,
    activationType: 0,
    durationUnit: 0,
    concentration: 0,
    rangeUnit: 0,
    templateType: 0,
    actTypesSet: 0,
    actCount: 0,
    actSpellSlot: 0,
    saveAbility: 0,
    onSave: 0,
    dmgFormula: 0,
    dmgTypes: 0,
    dmgScaling: 0,
    dmgHealMod: 0,
    effectsPresence: 0,
    effectsChanges: 0,
  };

  /** @param {Record<string, any>[]} acts */
  const formatSlotShape = acts =>
    acts.length === 0
      ? "none"
      : `${acts.some(a => Boolean(a?.consumption?.spellSlot)) ? "1" : "0"}:${acts.some(a => a?.consumption?.spellSlot === false) ? "1" : "0"}`;
  /** @param {Record<string, any>[]} acts */
  const usesSpellModInParts = acts =>
    acts.some(a =>
      [...(Array.isArray(a?.damage?.parts) ? a.damage.parts : []), ...(a?.healing ? [a.healing] : [])].some(
        p => /@mod\b/.test(String(p?.bonus ?? "")) || /@mod\b/.test(String(p?.custom?.formula ?? "")),
      ),
    );

  /** @type {string[]} */
  const samples = [];

  for (const ref of referenceDocs) {
    if (!ref || typeof ref !== "object" || ref.type !== "spell") continue;
    const refEd = inferReferenceEdition(ref);
    const refLevel = ref.system?.level;
    const refBook = String(ref.system?.source?.book ?? "").toLowerCase().trim();

    const refEnCandidate = String(
      ref.flags?.babele?.originalName
        || ref.flags?.neptunium?.englishName
        || (/^[a-z0-9\s'’\-:,/()]+$/i.test(String(ref.name ?? "")) ? ref.name : "")
        || "",
    ).trim();
    const enKey = normalizeEnRefName(refEnCandidate);

    /** @type {SpellAuditInputEntry | null} */
    let matchedEntry = null;
    let wasAmbiguous = false;

    if (enKey && byEn.has(enKey)) {
      let cands = byEn.get(enKey) ?? [];
      if (refEd) {
        cands = cands.filter(c => c.record.identity.rulesEdition === refEd);
      }
      if (cands.length > 1 && typeof refLevel === "number") {
        const lvlFiltered = cands.filter(c => c.document?.system.level === refLevel);
        if (lvlFiltered.length > 0) cands = lvlFiltered;
      }
      if (cands.length > 1 && refBook) {
        const srcFiltered = cands.filter(c => c.record.identity.source.toLowerCase() === refBook);
        if (srcFiltered.length > 0) cands = srcFiltered;
      }
      if (cands.length === 1) {
        matchedEntry = cands[0];
      } else if (cands.length > 1) {
        wasAmbiguous = true;
      }
    }

    if (!matchedEntry && !wasAmbiguous) {
      const zhKey = normalizeZhRefName(ref.name);
      if (zhKey && byZh.has(zhKey)) {
        let cands = (byZh.get(zhKey) ?? []).filter(c => {
          if (refEd && c.record.identity.rulesEdition !== "unknown" && c.record.identity.rulesEdition !== refEd) {
            return false;
          }
          if (typeof refLevel === "number" && c.document?.system.level !== refLevel) {
            return false;
          }
          return true;
        });
        if (cands.length === 1) {
          matchedEntry = cands[0];
        } else if (cands.length > 1) {
          wasAmbiguous = true;
        }
      }
    }

    if (!matchedEntry) {
      if (wasAmbiguous) ambiguousSkippedCount += 1;
      else unmatchedReferenceCount += 1;
      continue;
    }

    const np = matchedEntry.document;
    if (!np) continue;
    matchedCount += 1;

    const rs = ref.system ?? {};
    const ns = np.system;
    const rActs = extractRefActivities(rs.activities);
    const nActs = extractRefActivities(ns.activities);
    const diffs = [];

    const lvlOk = rs.level === ns.level;
    if (!lvlOk) { fieldMismatches.level += 1; diffs.push(`lvl:${rs.level}!=${ns.level}`); }

    const schOk = (rs.school || "") === (ns.school || "");
    if (!schOk) { fieldMismatches.school += 1; diffs.push(`sch:${rs.school || "-"}!=${ns.school || "-"}`); }

    const actTimeOk = (rs.activation?.type || "") === (ns.activation?.type || "");
    if (!actTimeOk) { fieldMismatches.activationType += 1; diffs.push(`act:${rs.activation?.type || "-"}!=${ns.activation?.type || "-"}`); }

    const durOk = (rs.duration?.units || "") === (ns.duration?.units || "");
    if (!durOk) { fieldMismatches.durationUnit += 1; diffs.push(`dur:${rs.duration?.units || "-"}!=${ns.duration?.units || "-"}`); }

    const rConc = Array.isArray(rs.properties) && rs.properties.includes("concentration");
    const nConc = Array.isArray(ns.properties) && ns.properties.includes("concentration");
    const concOk = rConc === nConc;
    if (!concOk) { fieldMismatches.concentration += 1; diffs.push(`conc:${rConc}!=${nConc}`); }

    const rngOk = (rs.range?.units || "") === (ns.range?.units || "");
    if (!rngOk) { fieldMismatches.rangeUnit += 1; diffs.push(`rng:${rs.range?.units || "-"}!=${ns.range?.units || "-"}`); }

    const tier1Core = lvlOk && actTimeOk && durOk && concOk && rngOk;
    const tier1School = tier1Core && schOk;

    const rSaveAb = [...new Set(rActs.filter(a => a.type === "save").flatMap(a => a.save?.ability ?? []))].sort().join(",");
    const nSaveAb = [...new Set(nActs.filter(a => a.type === "save").flatMap(a => a.save?.ability ?? []))].sort().join(",");
    const saveAbOk = rSaveAb === nSaveAb;
    if (!saveAbOk) { fieldMismatches.saveAbility += 1; diffs.push(`saveAb:${rSaveAb || "-"}!=${nSaveAb || "-"}`); }

    const rOnSave = [...new Set(rActs.filter(a => a.type === "save" && (a.damage?.parts?.length ?? 0) > 0).map(a => a.damage?.onSave || "none"))].sort().join(",");
    const nOnSave = [...new Set(nActs.filter(a => a.type === "save" && (a.damage?.parts?.length ?? 0) > 0).map(a => a.damage?.onSave || "none"))].sort().join(",");
    const onSaveOk = rOnSave === nOnSave;
    if (!onSaveOk) { fieldMismatches.onSave += 1; diffs.push(`onSave:${rOnSave || "-"}!=${nOnSave || "-"}`); }

    const rHasAtk = rActs.some(a => a.type === "attack");
    const nHasAtk = nActs.some(a => a.type === "attack");
    const rHasHeal = rActs.some(a => a.type === "heal");
    const nHasHeal = nActs.some(a => a.type === "heal");

    const rDmgF = formatDamageFormulas(rActs);
    const nDmgF = formatDamageFormulas(nActs);
    const dmgFOk = rDmgF === nDmgF;
    if (!dmgFOk) { fieldMismatches.dmgFormula += 1; diffs.push(`dmg:${rDmgF || "-"}!=${nDmgF || "-"}`); }

    const rDmgT = formatDamageTypes(rActs);
    const nDmgT = formatDamageTypes(nActs);
    const dmgTOk = rDmgT === nDmgT;
    if (!dmgTOk) { fieldMismatches.dmgTypes += 1; diffs.push(`dmgT:${rDmgT || "-"}!=${nDmgT || "-"}`); }

    const tier2Combat = tier1Core && saveAbOk && onSaveOk && rHasAtk === nHasAtk && rHasHeal === nHasHeal && dmgFOk && dmgTOk;

    const tplOk = (rs.target?.template?.type || "") === (ns.target?.template?.type || "");
    if (!tplOk) { fieldMismatches.templateType += 1; diffs.push(`tpl:${rs.target?.template?.type || "-"}!=${ns.target?.template?.type || "-"}`); }

    const rScale = formatPartScaling(rActs);
    const nScale = formatPartScaling(nActs);
    const scaleOk = rScale === nScale;
    if (!scaleOk) { fieldMismatches.dmgScaling += 1; diffs.push(`scale:${rScale || "-"}!=${nScale || "-"}`); }

    const tier2TplScale = tier2Combat && tplOk && scaleOk;

    const rTypes = [...new Set(rActs.map(a => a.type))].sort().join("+");
    const nTypes = [...new Set(nActs.map(a => a.type))].sort().join("+");
    const typesOk = rTypes === nTypes;
    if (!typesOk) { fieldMismatches.actTypesSet += 1; diffs.push(`actTypes:${rTypes || "-"}!=${nTypes || "-"}`); }

    const cntOk = rActs.length === nActs.length;
    if (!cntOk) { fieldMismatches.actCount += 1; diffs.push(`actCnt:${rActs.length}!=${nActs.length}`); }

    const rSlotShape = formatSlotShape(rActs);
    const nSlotShape = formatSlotShape(nActs);
    if (rSlotShape !== nSlotShape) { fieldMismatches.actSpellSlot += 1; diffs.push(`slot:${rSlotShape}!=${nSlotShape}`); }

    const rUsesMod = usesSpellModInParts(rActs);
    const nUsesMod = usesSpellModInParts(nActs);
    if (rUsesMod !== nUsesMod) { fieldMismatches.dmgHealMod += 1; diffs.push(`mod:${rUsesMod}!=${nUsesMod}`); }

    const rEffs = Array.isArray(ref.effects) ? ref.effects : [];
    const nEffs = Array.isArray(np.effects) ? np.effects : [];
    const effPresOk = (rEffs.length > 0) === (nEffs.length > 0);
    if (!effPresOk) { fieldMismatches.effectsPresence += 1; diffs.push(`eff:${rEffs.length}!=${nEffs.length}`); }

    const rHasCh = rEffs.some(e => (e?.changes?.length ?? 0) > 0);
    const nHasCh = nEffs.some(e => (e?.changes?.length ?? 0) > 0);
    const effChOk = rHasCh === nHasCh;
    if (!effChOk) { fieldMismatches.effectsChanges += 1; diffs.push(`effCh:${rHasCh}!=${nHasCh}`); }

    const tier3Strict = tier2TplScale && schOk && typesOk && cntOk && effPresOk && effChOk;

    if (tier1Core) tiers.tier1CoreMeta += 1;
    if (tier1School) tiers.tier1WithSchool += 1;
    if (tier2Combat) tiers.tier2CoreCombat += 1;
    if (tier2TplScale) tiers.tier2WithTemplateAndScaling += 1;
    if (tier3Strict) tiers.tier3StrictParity += 1;

    const isCombat = rActs.some(a => a.type === "attack" || a.type === "save" || a.type === "damage" || a.type === "heal");
    const cat = isCombat ? byCategory.combat : byCategory.nonCombat;
    cat.matched += 1;
    if (tier1Core) cat.tier1CoreMeta += 1;
    if (tier2Combat) cat.tier2CoreCombat += 1;
    if (tier2TplScale) cat.tier2WithTemplateAndScaling += 1;
    if (tier3Strict) cat.tier3StrictParity += 1;

    const autoSrc = String(np.flags?.neptunium?.automationSource ?? "unknown");
    if (!byAutomationSource[autoSrc]) {
      byAutomationSource[autoSrc] = {
        matched: 0,
        tier1CoreMeta: 0,
        tier2CoreCombat: 0,
        tier2WithTemplateAndScaling: 0,
        tier3StrictParity: 0,
      };
    }
    const aBucket = byAutomationSource[autoSrc];
    aBucket.matched += 1;
    if (tier1Core) aBucket.tier1CoreMeta += 1;
    if (tier2Combat) aBucket.tier2CoreCombat += 1;
    if (tier2TplScale) aBucket.tier2WithTemplateAndScaling += 1;
    if (tier3Strict) aBucket.tier3StrictParity += 1;

    if (diffs.length > 0 && samples.length < 30) {
      const id = matchedEntry.record.identity;
      samples.push(`${ref.name} (${id.source}/${matchedEntry.record.pairingStatus}/${autoSrc}): ${diffs.join("; ")}`);
    }
  }

  return {
    referenceCount: referenceDocs.filter(d => d && typeof d === "object" && d.type === "spell").length,
    matchedCount,
    unmatchedReferenceCount,
    ambiguousSkippedCount,
    tiers,
    byCategory,
    byAutomationSource,
    fieldMismatches,
    samples,
  };
}

/**
 * Format ratio percentage safely.
 * @param {number} num
 * @param {number} den
 * @returns {string}
 */
function pct(num, den) {
  if (!den) return "0.0%";
  return `${((num / den) * 100).toFixed(1)}%`;
}

/**
 * Render a concise Markdown audit report (optionally including reference comparison and stratified review checklist).
 * @param {ReturnType<typeof auditSpellCorpus> & {
 *   referenceComparison?: ReturnType<typeof compareAgainstReferenceSpells> | null,
 *   referenceSources?: string[],
 * }} report
 * @returns {string}
 */
export function renderSpellAuditMarkdown(report) {
  const total = report.totalSpells;
  /** @type {string[]} */
  const lines = [
    "# Neptunium 法术语义审计报告",
    "",
    `- 审计总数：**${total}**`,
    `- 无错误（L0+L1+L2 error = 0）：**${report.severityCounts.cleanOfErrors}** (${pct(report.severityCounts.cleanOfErrors, total)})`,
    `- 无错误且无警告：**${report.severityCounts.cleanOfErrorsAndWarnings}** (${pct(report.severityCounts.cleanOfErrorsAndWarnings, total)})`,
    `- 产出 ActiveEffects：**${report.effectStats.totalEffects}**（含属性变更 changes：${report.effectStats.effectsWithChanges}，仅状态标识：${report.effectStats.effectsStatusOnly}，两者皆空：${report.effectStats.effectsEmptyBoth}）`,
    "",
    "## 1. 分层通过率（L0 – L3）",
    "",
    "| 层级 | 含义 | 通过数量 | 占比 |",
    "| --- | --- | ---: | ---: |",
    `| **L0** | 结构合法 & 无已知公式/崩溃缺陷 | ${report.tierPassCounts.L0} | ${pct(report.tierPassCounts.L0, total)} |`,
    `| **L1** | L0 + 核心规则字段（学派/射程/攻豁伤疗/模板/缩放）无已知缺漏 | ${report.tierPassCounts.L1} | ${pct(report.tierPassCounts.L1, total)} |`,
    `| **L2** | L1 + 交互安全（无疑似误挂状态、持续战斗法术无误扣法术位） | ${report.tierPassCounts.L2} | ${pct(report.tierPassCounts.L2, total)} |`,
    `| **L3** | L2 + 自动化完整（无空召唤档案、无Buff空壳、无未缩放非伤升环） | ${report.tierPassCounts.L3} | ${pct(report.tierPassCounts.L3, total)} |`,
    "",
  ];

  const renderBreakdownTable = (
    /** @type {string} */ title,
    /** @type {Record<string, { total: number, passL0: number, passL1: number, passL2: number, passL3: number, errorSpells: number, warningSpells: number }>} */ map,
  ) => {
    lines.push(`### ${title}`, "", "| 维度 | 数量 | L0 | L1 | L2 | L3 | 含Error条目 | 含Warning条目 |", "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |");
    for (const [k, b] of Object.entries(map).sort((a, c) => c[1].total - a[1].total)) {
      lines.push(
        `| \`${k}\` | ${b.total} | ${b.passL0} (${pct(b.passL0, b.total)}) | ${b.passL1} (${pct(b.passL1, b.total)}) | ${b.passL2} (${pct(b.passL2, b.total)}) | ${b.passL3} (${pct(b.passL3, b.total)}) | ${b.errorSpells} | ${b.warningSpells} |`,
      );
    }
    lines.push("");
  };

  lines.push("## 2. 语料分布与分层表现", "");
  renderBreakdownTable("按来源库（Library）", report.breakdowns.library);
  renderBreakdownTable("按配对状态（PairingStatus）", report.breakdowns.pairingStatus);
  renderBreakdownTable("按规则代际（RulesEdition）", report.breakdowns.rulesEdition);
  renderBreakdownTable("按自动化来源（AutomationSource）", report.breakdowns.automationSource);
  renderBreakdownTable("按机制原型（Archetype）", report.breakdowns.archetype);

  lines.push(
    "## 3. 缺陷代码统计",
    "",
    "| 代码 | 层级 | 严重度 | 命中条目数 | 说明 | 示例 |",
    "| --- | --- | --- | ---: | --- | --- |",
  );
  const sortedCodes = Object.values(report.countsByCode).sort((a, b) => {
    if (a.tier !== b.tier) return a.tier.localeCompare(b.tier);
    return b.count - a.count;
  });
  for (const row of sortedCodes) {
    lines.push(
      `| \`${row.code}\` | ${row.tier} | ${row.severity} | ${row.count} | ${row.summary} | ${row.samples.slice(0, 3).join("；")} |`,
    );
  }
  lines.push("");

  if (report.referenceComparison) {
    const rc = report.referenceComparison;
    lines.push(
      "## 4. 外部参考集差分比对",
      "",
      `- 参考来源：${(report.referenceSources ?? []).join(", ") || "未标注"}`,
      `- 参考总数：${rc.referenceCount} ｜ 唯一匹配：**${rc.matchedCount}** ｜ 未匹配：${rc.unmatchedReferenceCount} ｜ 歧义跳过：${rc.ambiguousSkippedCount}`,
      `- 注：严格匹配（Tier 3）受参考集自身风格差异（如自定义学派映射或额外风味按钮）影响，请以核心规则层级作主要参考。`,
      "",
      "| 比对层级 | 匹配数 | 占比 |",
      "| --- | ---: | ---: |",
      `| Tier 1（环阶/施法时间/持续/专注/射程单位） | ${rc.tiers.tier1CoreMeta} | ${pct(rc.tiers.tier1CoreMeta, rc.matchedCount)} |`,
      `| Tier 1 + 学派 | ${rc.tiers.tier1WithSchool} | ${pct(rc.tiers.tier1WithSchool, rc.matchedCount)} |`,
      `| Tier 2（核心攻/豁/减半/疗/伤害骰与类型） | ${rc.tiers.tier2CoreCombat} | ${pct(rc.tiers.tier2CoreCombat, rc.matchedCount)} |`,
      `| Tier 2 + 模板与升环缩放 | ${rc.tiers.tier2WithTemplateAndScaling} | ${pct(rc.tiers.tier2WithTemplateAndScaling, rc.matchedCount)} |`,
      `| Tier 3（全结构严格一致） | ${rc.tiers.tier3StrictParity} | ${pct(rc.tiers.tier3StrictParity, rc.matchedCount)} |`,
      "",
      "### 字段差异分布",
      "",
      "| 字段 | 差异数 |",
      "| --- | ---: |",
    );
    for (const [k, v] of Object.entries(rc.fieldMismatches).sort((a, b) => b[1] - a[1])) {
      if (v > 0) lines.push(`| \`${k}\` | ${v} |`);
    }
    if (rc.samples.length > 0) {
      lines.push("", "### 差异示例（前 15 条）", "");
      for (const s of rc.samples.slice(0, 15)) {
        lines.push(`- ${s}`);
      }
    }
    lines.push("");
  }

  lines.push("## 5. 分层人工抽样复核清单", "");
  for (const [arch, items] of Object.entries(report.stratifiedSample)) {
    if (!items.length) continue;
    lines.push(
      `### 原型桶：\`${arch}\`（${items.length} 条）`,
      "",
      "| 法术 | 来源 / 配对 / 自动化 | 环阶 | 最高净层 | 转换摘要 | 审计发现 |",
      "| --- | --- | ---: | --- | --- | --- |",
    );
    for (const item of items) {
      const label = item.englishName && item.chineseName && item.chineseName !== item.englishName
        ? `${item.chineseName} (${item.englishName})`
        : item.displayName;
      const summary = [
        item.compactSummary.school || "-",
        item.compactSummary.range || "-",
        item.compactSummary.template || "",
        item.compactSummary.activities.join(", "),
      ].filter(Boolean).join(" / ");
      const findingsStr = item.findings.length
        ? item.findings.map(f => `\`${f.code}\``).join(", ")
        : "PASS";
      lines.push(
        `| ${label} | ${item.source} / ${item.pairingStatus} / ${item.automationSource} | ${item.level ?? "-"} | ${item.highestCleanTier} | ${summary} | ${findingsStr} |`,
      );
    }
    lines.push("");
  }

  const triageEntries = Object.entries(report.templateTriage ?? {});
  if (triageEntries.length > 0) {
    lines.push(
      "## 6. 模板候选分诊队列",
      "",
      "| 候选模板 | 总数 | Official (非SRD) | Official (SRD) | Ours | Third-Party | 优先示例 |",
      "| --- | ---: | ---: | ---: | ---: | ---: | --- |",
    );
    for (const [slug, bucket] of triageEntries) {
      const nonSrd = bucket.officialNonSrd ?? 0;
      const srd = bucket.officialSrd ?? Math.max(0, (bucket.official ?? 0) - nonSrd);
      lines.push(
        `| \`${slug}\` | ${bucket.total} | ${nonSrd} | ${srd} | ${bucket.ours} | ${bucket.thirdParty} | ${bucket.samples.slice(0, 4).join("；")} |`,
      );
    }
    lines.push("");
  }

  return `${lines.join("\n")}\n`;
}
