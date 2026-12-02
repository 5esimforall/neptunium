// @ts-check

/** @typedef {import('../../../../types/foundry-dnd5e.d.ts').SpellDisplayNameMode} SpellDisplayNameMode */
/** @typedef {import('../../../../types/rule-semantics.d.ts').AutomationLabelLocale} AutomationLabelLocale */
/** @typedef {import('../../../../types/rule-semantics.d.ts').BuffEffectIr} BuffEffectIr */

const HAS_CJK_RE = /[\u4e00-\u9fff]/;

/** Canonical `dnd5e` standard conditions -> Chinese display labels. */
export const DND5E_CONDITION_ZH = Object.freeze(/** @type {Readonly<Record<string, string>>} */ ({
  blinded: "目盲",
  charmed: "魅惑",
  deafened: "耳聋",
  exhaustion: "力竭",
  frightened: "恐慌",
  grappled: "受擒",
  incapacitated: "失能",
  invisible: "隐形",
  paralyzed: "麻痹",
  petrified: "石化",
  poisoned: "中毒",
  prone: "倒地",
  restrained: "束缚",
  stunned: "震慑",
  unconscious: "昏迷",
}));

/** Canonical `dnd5e` damage / healing types -> Chinese display labels. */
export const DND5E_DAMAGE_TYPE_ZH = Object.freeze(/** @type {Readonly<Record<string, string>>} */ ({
  acid: "强酸",
  bludgeoning: "钝击",
  cold: "寒冷",
  fire: "火焰",
  force: "力场",
  lightning: "闪电",
  necrotic: "暗蚀",
  piercing: "穿刺",
  poison: "毒素",
  psychic: "心灵",
  radiant: "光耀",
  slashing: "挥砍",
  thunder: "雷鸣",
  healing: "治疗",
  temphp: "临时生命值",
}));

/** Canonical `dnd5e` 3-letter & full ability keys -> Chinese labels. */
export const DND5E_ABILITY_ZH = Object.freeze(/** @type {Readonly<Record<string, string>>} */ ({
  str: "力量",
  strength: "力量",
  dex: "敏捷",
  dexterity: "敏捷",
  con: "体质",
  constitution: "体质",
  int: "智力",
  intelligence: "智力",
  wis: "感知",
  wisdom: "感知",
  cha: "魅力",
  charisma: "魅力",
}));

/** Standard 5e skills -> Chinese labels (aligned with `5e_chn` & 5etools PHB/XPHB). */
export const DND5E_SKILL_ZH = Object.freeze(/** @type {Readonly<Record<string, string>>} */ ({
  acrobatics: "特技",
  "animal handling": "驯兽",
  arcana: "奥秘",
  athletics: "运动",
  deception: "欺瞒",
  history: "历史",
  insight: "洞悉",
  intimidation: "威吓",
  investigation: "调查",
  medicine: "医药",
  nature: "自然",
  perception: "察觉",
  performance: "表演",
  persuasion: "游说",
  religion: "宗教",
  "sleight of hand": "巧手",
  stealth: "隐匿",
  survival: "求生",
}));

/** Canonical Foundry `dnd5e` movement speed kinds -> Chinese labels. */
export const DND5E_SPEED_KIND_ZH = Object.freeze(/** @type {Readonly<Record<string, string>>} */ ({
  fly: "飞行",
  swim: "游泳",
  climb: "攀爬",
  burrow: "掘穴",
}));

/** Canonical Foundry `dnd5e` native Activity type titles -> Chinese labels (`DND5E.<TYPE>.Title`). */
export const DND5E_ACTIVITY_TYPE_ZH = Object.freeze(/** @type {Readonly<Record<string, string>>} */ ({
  attack: "攻击",
  cast: "施法",
  check: "检定",
  damage: "伤害",
  enchant: "附魔",
  heal: "治疗",
  save: "豁免",
  summon: "召唤",
  transform: "变形",
  utility: "效用",
}));

/** Canonical 5etools rule action names (`data/actions.json` PHB/XPHB) -> Chinese labels. */
export const DND5E_RULE_ACTION_ZH = Object.freeze(/** @type {Readonly<Record<string, string>>} */ ({
  attack: "攻击",
  "cast a spell": "施展法术",
  utilize: "操作",
  study: "研究",
}));

/** Canonical Foundry `dnd5e` core rule/UI terms -> Chinese labels (`5e_chn/cn.json`). */
export const DND5E_CORE_TERM_ZH = Object.freeze(/** @type {Readonly<Record<string, string>>} */ ({
  action: "动作",
  "bonus action": "附赠动作",
  reaction: "反应",
  effect: "效应",
  "hit dice": "生命骰",
  cone: "锥状",
  line: "线状",
  emanation: "光环",
  advantage: "优势",
  disadvantage: "劣势",
  resistance: "抗性",
  immunity: "免疫",
  "condition immunity": "状态免疫",
  feet: "尺",
  undead: "亡灵",
}));

const EXTRA_STATUS_WORD_ZH = Object.freeze(/** @type {Readonly<Record<string, string>>} */ ({
  cursed: "受诅咒",
  banished: "被放逐",
  compelled: "被强令",
  protected: "受保护",
  warded: "受防护",
  hampered: "受阻",
}));

const PROSE_DAMAGE_TYPE_ZH = Object.freeze(/** @type {Readonly<Record<string, string>>} */ ({
  ...DND5E_DAMAGE_TYPE_ZH,
  frost: "寒冷",
}));

const PARENT_SUFFIX_ZH = Object.freeze(/** @type {Readonly<Record<string, string>>} */ ({
  damage: DND5E_ACTIVITY_TYPE_ZH.damage,
  save: DND5E_ACTIVITY_TYPE_ZH.save,
  heal: DND5E_ACTIVITY_TYPE_ZH.heal,
  healing: DND5E_DAMAGE_TYPE_ZH.healing,
  benefits: "增益",
  marker: "标记",
  effect: DND5E_CORE_TERM_ZH.effect,
  aura: "灵光",
}));

const ACTIVATION_CONDITION_ZH_MAP = Object.freeze(/** @type {Readonly<Record<string, string>>} */ ({
  "on a hit": "命中时",
  "ongoing turn trigger": "持续回合触发",
  "after casting the spell.": "施展法术后",
  "after casting the spell": "施展法术后",
  "start of your turn": "你的回合开始时",
  "end of your turn": "你的回合结束时",
  "after the previous attack hits": "前一次攻击命中后",
  "a creature is within the emanation": "生物位于光环区域内时",
  "when you hit another creature with a melee weapon attack": "用近战武器攻击命中另一生物时",
  "once per turn when you hit with a monk weapon or unarmed strike": "每回合一次，当你用武僧武器或徒手打击命中时",
  "resolve healing from that casting": "结算该次施法的治疗时",
  "end of the poisoned target's turn": "中毒目标的回合结束时",
  "start of the marked creature's next turn": "被标记生物的下回合开始时",
  "at the end of the cursed creature's turn": "被诅咒生物的回合结束时",
  "when you hit": "命中时",
  "when hit": "被命中时",
}));

const SIDE_DATA_ACTIVITY_PHRASE_ZH = Object.freeze(/** @type {Readonly<Record<string, string>>} */ ({
  "cast spell": DND5E_RULE_ACTION_ZH["cast a spell"],
  "cast a spell": DND5E_RULE_ACTION_ZH["cast a spell"],
  cast: DND5E_ACTIVITY_TYPE_ZH.cast,
  "cast & save": "施法与豁免",
  "cast & attack": "施法与攻击",
  "cast & damage": "施法与伤害",
  "cast & heal": "施法与治疗",
  "cast & teleport": "施法与传送",
  "cast & reduce damage": "施法与减伤",
  "cast and enchant": "施法与附魔",
  attack: DND5E_ACTIVITY_TYPE_ZH.attack,
  save: DND5E_ACTIVITY_TYPE_ZH.save,
  heal: DND5E_ACTIVITY_TYPE_ZH.heal,
  illuminate: "照明",
  light: "照明",
  teleport: "传送",
  detonate: "引爆",
  explode: "爆炸",
  explosion: "爆炸",
  throw: "投掷",
  use: "使用",
  utilize: DND5E_RULE_ACTION_ZH.utilize,
  study: DND5E_RULE_ACTION_ZH.study,
  consume: "消耗",
  "consume & heal": "消耗并治疗",
  drink: "饮用",
  "drink potion": "饮用药水",
  "use poison": "涂抹毒素",
  read: "阅读",
  escape: "挣脱",
  "escape check": "挣脱检定",
  "expend use": "消耗次数",
  "restore use": "恢复次数",
  "reset progress": "重置进度",
  "regain spell slot": "恢复法术位",
  "last charge check": "末充能检定",
  "initial save": "初始豁免",
  "repeat save": "重复豁免",
  "end of turn save": "回合结束豁免",
  "save: end of turn": "豁免（回合结束）",
  "emanation save": `${DND5E_CORE_TERM_ZH.emanation}${DND5E_ACTIVITY_TYPE_ZH.save}`,
  "spellcasting save": "施法豁免",
  "save vs. push": "对抗推离豁免",
  "save: living target": "豁免（活物目标）",
  "heal: undead target": `治疗（${DND5E_CORE_TERM_ZH.undead}目标）`,
  "bonus action damage": "附赠动作伤害",
  "action damage": "动作伤害",
  "start of turn damage": "回合开始伤害",
  "damage: end of turn": "回合结束伤害",
  "later damage": "后续伤害",
  "ongoing damage": "持续伤害",
  "ongoing poison damage": "持续毒素伤害",
  "aoe damage": "区域伤害",
  "touch damage": "触碰伤害",
  "burning damage": "燃烧伤害",
  "spirit damage": "灵体伤害",
  "hit point loss": "生命值损失",
  "regain hit points": "恢复生命值",
  "restore hit points": "恢复生命值",
  "ongoing healing": "持续治疗",
  "start of turn heal": "回合开始治疗",
  "touch healing": "触碰治疗",
  "extra healing": "额外治疗",
  "healing pulse": "治疗脉冲",
  "heal other creatures": "治疗其他生物",
  "create aura": "创造灵光",
  "condition immunity": DND5E_CORE_TERM_ZH["condition immunity"],
  "cure disease / poison": "治疗疾病/毒素",
  "purify poison": "净化毒素",
  "surround self": "环绕自身",
  "pull target": "拉近目标",
  "attack and pull": "攻击并拉近",
  "damage and banish": "伤害并放逐",
  "study illusion": `${DND5E_RULE_ACTION_ZH.study}幻象`,
  "beast transformation": "野兽变形",
  "restore bardic inspiration": "恢复吟游诗人激励",
  "summon plant": "召唤植物",
  "summon dinosaur": "召唤恐龙",
  "summon warriors": "召唤战士",
  "raise zombie": "唤起丧尸",
  "repair undead": `修复${DND5E_CORE_TERM_ZH.undead}`,
  "ward ally": "庇护盟友",
  "drain life": "吸取生命",
  "initial life drain": "初始吸取生命",
  "healing flames": "治疗烈焰",
  "searing flames": "灼热烈焰",
  "healing presence": "治愈灵光",
  action: DND5E_CORE_TERM_ZH.action,
  "bonus action": DND5E_CORE_TERM_ZH["bonus action"],
  reaction: DND5E_CORE_TERM_ZH.reaction,
  utility: DND5E_ACTIVITY_TYPE_ZH.utility,
  damage: DND5E_ACTIVITY_TYPE_ZH.damage,
  summon: DND5E_ACTIVITY_TYPE_ZH.summon,
  transform: DND5E_ACTIVITY_TYPE_ZH.transform,
  check: DND5E_ACTIVITY_TYPE_ZH.check,
  enchant: DND5E_ACTIVITY_TYPE_ZH.enchant,
}));

const SIDE_DATA_EFFECT_PHRASE_ZH = Object.freeze(/** @type {Readonly<Record<string, string>>} */ ({
  effect: DND5E_CORE_TERM_ZH.effect,
  aura: "灵光",
  "burning damage": "燃烧伤害",
  "natural armor": "天生护甲",
  "hp increase": "生命值提升",
  "movement speed increase": "移动速度提升",
  "spell attack bonus": "法术攻击加值",
  "condition immunities": DND5E_CORE_TERM_ZH["condition immunity"],
  "condition immunity": DND5E_CORE_TERM_ZH["condition immunity"],
  "damage bonuses": "伤害加值",
  "no reactions": "无法使用反应",
  "endless ammunition": "无尽弹药",
  "telepathically linked": "心灵感应链接",
  "spells enhanced": "法术强化",
  "sustained lightning": "持续闪电",
  "senses overwhelmed": "感官过载",
  "muddled thoughts": "思绪混乱",
  "wreathed in light": "光芒萦绕",
  "spectral crown": "幽魂王冠",
  "tree form": "巨树形态",
  "bark skin": "树肤",
  "staff glow": "法杖发光",
}));

/**
 * Resolve `"zh"` vs `"en"` automation sub-label locale from user display `nameMode`.
 * `"zh"` and `"bilingual"` emit Chinese sub-labels; `"en"` emits English sub-labels.
 * @param {SpellDisplayNameMode | undefined | null} nameMode
 * @returns {AutomationLabelLocale}
 */
export function resolveAutomationLocale(nameMode) {
  return nameMode === "en" ? "en" : "zh";
}

/**
 * Escape RegExp metacharacters in a dynamic prefix string.
 * @param {string} value
 * @returns {string}
 */
function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Format a standard `dnd5e` status condition ID into localized display name.
 * @param {string} condId
 * @param {AutomationLabelLocale} [locale]
 * @returns {string}
 */
export function formatConditionLabel(condId, locale = "en") {
  const clean = typeof condId === "string" ? condId.trim().toLowerCase() : "";
  if (!clean) return "";
  if (locale === "zh" && DND5E_CONDITION_ZH[clean]) {
    return DND5E_CONDITION_ZH[clean];
  }
  return `${clean[0].toUpperCase()}${clean.slice(1)}`;
}

/**
 * Format a `dnd5e` damage / healing type token for activity sub-labels.
 * @param {string} typeId
 * @param {AutomationLabelLocale} [locale]
 * @returns {string}
 */
export function formatDamageTypeLabel(typeId, locale = "en") {
  const clean = typeof typeId === "string" ? typeId.trim().toLowerCase() : "";
  if (!clean) return "";
  if (locale === "zh" && DND5E_DAMAGE_TYPE_ZH[clean]) {
    return DND5E_DAMAGE_TYPE_ZH[clean];
  }
  return typeId;
}

/**
 * Format a selectable damage-resistance or damage-immunity option title.
 * @param {string} damageType
 * @param {boolean} isImmunity
 * @param {AutomationLabelLocale} [locale]
 * @returns {string}
 */
export function formatDamageTraitLabel(damageType, isImmunity, locale = "en") {
  const clean = typeof damageType === "string" ? damageType.trim().toLowerCase() : "";
  if (!clean) return "";
  if (locale === "zh") {
    const zhType = DND5E_DAMAGE_TYPE_ZH[clean] ?? clean;
    return `${zhType}${isImmunity ? DND5E_CORE_TERM_ZH.immunity : DND5E_CORE_TERM_ZH.resistance}`;
  }
  const enType = `${clean[0].toUpperCase()}${clean.slice(1)}`;
  return `${enType} ${isImmunity ? "Immunity" : "Resistance"}`;
}

/**
 * Format a fallback variant suffix when multiple blocks lack dice/damage text.
 * @param {number} idx
 * @param {AutomationLabelLocale} [locale]
 * @returns {string}
 */
export function formatVariantFallbackLabel(idx, locale = "en") {
  return locale === "zh" ? `变体 ${idx + 1}` : `Variant ${idx + 1}`;
}

/**
 * Format the auto-synthesized free repeat/ongoing follow-up activity name.
 * @param {string} activationType
 * @param {string} primaryType
 * @param {AutomationLabelLocale} [locale]
 * @returns {string}
 */
export function formatOngoingRepeatActivityName(activationType, primaryType, locale = "en") {
  if (locale === "zh") {
    if (activationType === "bonus") return `重复触发（${DND5E_CORE_TERM_ZH["bonus action"]}）`;
    if (activationType === "action") return `重复触发（${DND5E_CORE_TERM_ZH.action}）`;
    if (activationType === "reaction") return `重复触发（${DND5E_CORE_TERM_ZH.reaction}）`;
    if (primaryType === "save") return `重复${DND5E_ACTIVITY_TYPE_ZH.save}`;
    if (primaryType === "attack") return `重复${DND5E_ACTIVITY_TYPE_ZH.attack}`;
    return "持续伤害";
  }
  if (activationType === "bonus") return "Repeat (Bonus Action)";
  if (activationType === "action") return "Repeat (Action)";
  if (activationType === "reaction") return "Repeat (Reaction)";
  if (primaryType === "save") return "Repeat Save";
  if (primaryType === "attack") return "Repeat Attack";
  return "Ongoing Damage";
}

/**
 * Translate recurring English `activation.condition` trigger phrases into Chinese when `locale === "zh"`.
 * Unknown free-form prose is returned untouched.
 * @param {string} rawCondition
 * @param {AutomationLabelLocale} [locale]
 * @returns {string}
 */
export function formatActivationConditionLabel(rawCondition, locale = "en") {
  if (typeof rawCondition !== "string") return "";
  const trimmed = rawCondition.trim();
  if (!trimmed || locale !== "zh") return rawCondition;
  const mapped = ACTIVATION_CONDITION_ZH_MAP[trimmed.toLowerCase()];
  return mapped ?? rawCondition;
}

/**
 * Format a synthesized buff `ActiveEffect` name from parent spell name + optional variant choice.
 * @param {{
 *   baseName?: string,
 *   buff: BuffEffectIr,
 *   locale?: AutomationLabelLocale,
 * }} params
 * @returns {string}
 */
export function formatBuffEffectDisplayName({ baseName = "", buff, locale = "en" }) {
  const cleanBase = baseName.trim();
  let optLabel = "";
  if (buff.labelChoice) {
    optLabel = formatDamageTraitLabel(
      buff.labelChoice.damageType,
      buff.labelChoice.kind === "damage-immune",
      locale,
    );
  } else if (locale === "zh") {
    optLabel = (buff.labelZh || buff.label || "").trim();
  } else {
    optLabel = (buff.label || "").trim();
  }

  if (optLabel) {
    if (!cleanBase) return optLabel;
    return locale === "zh" ? `${cleanBase}（${optLabel}）` : `${cleanBase} (${optLabel})`;
  }
  return cleanBase || (locale === "zh" ? `增益${DND5E_CORE_TERM_ZH.effect}` : "Buff");
}

/**
 * Layer A: Match parent English name or `<ParentEnglish> (<Suffix>)` / `<ParentEnglish> <Suffix>`.
 * @param {string} raw
 * @param {string | null | undefined} parentEnglishName
 * @param {string | null | undefined} parentDisplayName
 * @returns {string | null}
 */
function matchParentSelfLabel(raw, parentEnglishName, parentDisplayName) {
  const enParent = typeof parentEnglishName === "string" ? parentEnglishName.trim() : "";
  const dispParent = typeof parentDisplayName === "string" ? parentDisplayName.trim() : "";
  if (!enParent || !dispParent || enParent.toLowerCase() === dispParent.toLowerCase()) {
    return null;
  }
  if (raw.toLowerCase() === enParent.toLowerCase()) {
    return dispParent;
  }
  const rx = new RegExp(
    `^${escapeRegExp(enParent)}(?:\\s*\\(\\s*(Damage|Save|Heal|Healing|Benefits|Marker|Effect|Aura)\\s*\\)|\\s+(Damage|Save|Heal|Healing|Benefits|Marker|Effect|Aura))$`,
    "i",
  );
  const m = rx.exec(raw);
  if (!m) return null;
  const suffixRaw = (m[1] || m[2] || "").toLowerCase();
  const zhSuffix = PARENT_SUFFIX_ZH[suffixRaw];
  return zhSuffix ? `${dispParent}（${zhSuffix}）` : null;
}

/**
 * Resolve a single condition or common status adjective token in Chinese.
 * @param {string} token
 * @returns {string | null}
 */
function lookupConditionOrStatusZh(token) {
  const clean = token.trim().toLowerCase();
  if (!clean) return null;
  return DND5E_CONDITION_ZH[clean] ?? EXTRA_STATUS_WORD_ZH[clean] ?? null;
}

/**
 * Layer B: Match compositional English grammar patterns for `sideData` / SRD activity & effect names.
 * @param {string} raw
 * @param {"activity" | "effect"} kind
 * @returns {string | null}
 */
function matchCompositionalAutomationLabel(raw, kind) {
  // 1. Damage type + suffix / Elemental +N / All damage / Physical damage
  const dmgSuffixMatch = /^(Acid|Bludgeoning|Cold|Frost|Fire|Force|Lightning|Necrotic|Piercing|Poison|Psychic|Radiant|Slashing|Thunder)\s+(Resistance|Immunity|Damage)$/i.exec(raw);
  if (dmgSuffixMatch) {
    const zhType = PROSE_DAMAGE_TYPE_ZH[dmgSuffixMatch[1].toLowerCase()];
    const suffix = dmgSuffixMatch[2].toLowerCase();
    const zhSuffix = suffix === "resistance"
      ? DND5E_CORE_TERM_ZH.resistance
      : (suffix === "immunity" ? DND5E_CORE_TERM_ZH.immunity : DND5E_ACTIVITY_TYPE_ZH.damage);
    if (zhType) return `${zhType}${zhSuffix}`;
  }

  const elemMatch = /^Elemental\s+(Acid|Cold|Fire|Lightning|Thunder)\s*\+(\d+)$/i.exec(raw);
  if (elemMatch) {
    const zhType = PROSE_DAMAGE_TYPE_ZH[elemMatch[1].toLowerCase()];
    if (zhType) return `元素${zhType} +${elemMatch[2]}`;
  }

  if (/^Resistant\s+to\s+All\s+Damage$/i.test(raw)) return "全伤害抗性";
  if (/^Immunity:\s*All\s+Damage$/i.test(raw)) return "全伤害免疫";
  if (/^Physical\s+Damage\s+Resistances?$/i.test(raw)) return "物理伤害抗性";

  // 2. Speed / AC / bonus / penalty patterns
  const speedReducedMatch = /^(?:Reduce\s+)?Speed\s+Reduced\s+(\d+)\s*(?:Ft\.?|Feet)$/i.exec(raw)
    ?? /^Reduce\s+Speed\s*-(\d+)\s*(?:Ft\.?|Feet)$/i.exec(raw);
  if (speedReducedMatch) {
    return `移动速度 -${speedReducedMatch[1]} ${DND5E_CORE_TERM_ZH.feet}`;
  }
  const speedDeltaMatch = /^Speed\s*([+-]?\d+)\s*(?:Ft\.?|Feet)$/i.exec(raw);
  if (speedDeltaMatch) {
    return `移动速度 ${speedDeltaMatch[1]} ${DND5E_CORE_TERM_ZH.feet}`;
  }
  const prefixSpeedMatch = /^([+-]\d+)\s+Speed$/i.exec(raw);
  if (prefixSpeedMatch) {
    return `${prefixSpeedMatch[1]} 移动速度`;
  }
  if (/^Speed\s+Halved$/i.test(raw)) return "移动速度减半";

  const specialSpeedMatch = /^(Fly|Swim|Climb|Burrow)\s+Speed(?:\s+(\d+)\s*(?:Ft\.?|Feet))?$/i.exec(raw);
  if (specialSpeedMatch) {
    const zhKind = DND5E_SPEED_KIND_ZH[specialSpeedMatch[1].toLowerCase()];
    if (zhKind) {
      return specialSpeedMatch[2] ? `${zhKind}速度 ${specialSpeedMatch[2]} ${DND5E_CORE_TERM_ZH.feet}` : `${zhKind}速度`;
    }
  }

  const acBonusMatch = /^([+-]\d+)\s+AC(?:\s+Bonus)?$/i.exec(raw);
  if (acBonusMatch) return `AC ${acBonusMatch[1]}`;

  const acPenaltyMatch = /^(-\d+)\s+AC\s+Penalty$/i.exec(raw);
  if (acPenaltyMatch) return `${acPenaltyMatch[1]} AC 减值`;

  const transferredAcMatch = /^Transferred\s+AC\s+Bonus:\s*(\d+)$/i.exec(raw);
  if (transferredAcMatch) return `转移 AC 加值：+${transferredAcMatch[1]}`;

  const dmgPenaltyMatch = /^(-\d+d\d+)\s+Damage\s+Penalty$/i.exec(raw);
  if (dmgPenaltyMatch) return `${dmgPenaltyMatch[1]} 伤害减值`;

  // 3. Conditions & compound conditions
  const singleCond = lookupConditionOrStatusZh(raw);
  if (singleCond) return singleCond;

  const compoundCondMatch = /^([A-Za-z]+)\s*(?:&|and)\s*([A-Za-z]+)$/i.exec(raw);
  if (compoundCondMatch) {
    const first = lookupConditionOrStatusZh(compoundCondMatch[1]);
    const second = lookupConditionOrStatusZh(compoundCondMatch[2]);
    if (first && second) return `${first}与${second}`;
  }

  // 4. Advantage / Disadvantage
  if (/^Disadv\.\s+D20\s+Tests$/i.test(raw)) return `D20 检定${DND5E_CORE_TERM_ZH.disadvantage}`;
  if (/^Adv\.\s+D20\s+Tests$/i.test(raw)) return `D20 检定${DND5E_CORE_TERM_ZH.advantage}`;

  const saveAdvMatch = /^(Adv\.|Disadv\.)\s+([A-Za-z]+)\s+Saves?$/i.exec(raw);
  if (saveAdvMatch) {
    const zhAb = DND5E_ABILITY_ZH[saveAdvMatch[2].toLowerCase()];
    if (zhAb) {
      const advLabel = /^Adv/i.test(saveAdvMatch[1]) ? DND5E_CORE_TERM_ZH.advantage : DND5E_CORE_TERM_ZH.disadvantage;
      return `${zhAb}豁免${advLabel}`;
    }
  }

  const skillAdvMatch = /^([A-Za-z]+(?:\s+of\s+[A-Za-z]+|\s+[A-Za-z]+)?)\s+(Advantage|Disadvantage)$/i.exec(raw);
  if (skillAdvMatch) {
    const key = skillAdvMatch[1].toLowerCase();
    const zhTerm = DND5E_SKILL_ZH[key] ?? DND5E_ABILITY_ZH[key];
    if (zhTerm) {
      const advLabel = /^Adv/i.test(skillAdvMatch[2]) ? DND5E_CORE_TERM_ZH.advantage : DND5E_CORE_TERM_ZH.disadvantage;
      return `${zhTerm}${advLabel}`;
    }
  }

  // 5. Slot recovery / Hit Dice / Save dice / Breath weapon
  const recoverSlotMatch = /^Recover\s+(\d+)(?:st|nd|rd|th)[-\s]+Level\s+Slot$/i.exec(raw);
  if (recoverSlotMatch) return `恢复 ${recoverSlotMatch[1]} 环法术位`;

  const hitDiceMatch = /^Expend\s+(d\d+)\s+Hit\s+Dice$/i.exec(raw);
  if (hitDiceMatch) return `消耗 ${hitDiceMatch[1]} ${DND5E_CORE_TERM_ZH["hit dice"]}`;

  if (kind === "activity") {
    const saveParenMatch = /^Save\s*\(\s*([^)]+)\s*\)$/i.exec(raw);
    if (saveParenMatch) return `豁免（${saveParenMatch[1].trim()}）`;

    const breathMatch = /^Breath\s+Weapon\s*\(\s*(Cone|Line)\s*\)$/i.exec(raw);
    if (breathMatch) {
      const shape = breathMatch[1].toLowerCase() === "cone" ? DND5E_CORE_TERM_ZH.cone : DND5E_CORE_TERM_ZH.line;
      return `吐息武器（${shape}）`;
    }
  }

  return null;
}

/**
 * Localize an Activity or ActiveEffect name across Layers A, B, and C, handling optional save/slot parentheticals.
 * @param {string} rawName
 * @param {"activity" | "effect"} kind
 * @param {{
 *   locale?: AutomationLabelLocale,
 *   parentEnglishName?: string | null,
 *   parentDisplayName?: string | null,
 * }} [options]
 * @returns {string}
 */
function localizeAutomationName(rawName, kind, options = {}) {
  const raw = typeof rawName === "string" ? rawName.trim() : "";
  if (!raw || (options.locale ?? "en") !== "zh") return rawName;

  const parenSplit = /^(?<base>.+?)\s*\(\s*(?<tail>Save Failure|Save Success|Recover \d+(?:st|nd|rd|th)[-\s]+Level Slot)\s*\)$/i.exec(raw);
  if (parenSplit?.groups) {
    const basePart = parenSplit.groups.base.trim();
    const tailRaw = parenSplit.groups.tail.trim();
    let zhTail = "";
    if (/^Save Failure$/i.test(tailRaw)) zhTail = "豁免失败";
    else if (/^Save Success$/i.test(tailRaw)) zhTail = "豁免成功";
    else {
      const slotInner = /^Recover\s+(\d+)(?:st|nd|rd|th)[-\s]+Level\s+Slot$/i.exec(tailRaw);
      if (slotInner) zhTail = `恢复 ${slotInner[1]} 环法术位`;
    }
    if (zhTail) {
      const localizedBase = HAS_CJK_RE.test(basePart)
        ? basePart
        : localizeAutomationName(basePart, kind, options);
      if (localizedBase !== basePart || HAS_CJK_RE.test(basePart)) {
        return `${localizedBase}（${zhTail}）`;
      }
    }
  }

  if (HAS_CJK_RE.test(raw)) return rawName;

  const exactPhraseMap = kind === "activity" ? SIDE_DATA_ACTIVITY_PHRASE_ZH : SIDE_DATA_EFFECT_PHRASE_ZH;
  const fromParent = matchParentSelfLabel(raw, options.parentEnglishName, options.parentDisplayName);
  if (fromParent) return fromParent;

  const fromGrammar = matchCompositionalAutomationLabel(raw, kind);
  if (fromGrammar) return fromGrammar;

  const fromPhrase = exactPhraseMap[raw.toLowerCase()];
  if (fromPhrase) return fromPhrase;

  return rawName;
}

/**
 * Systematically localize safe, recurring `sideData` / SRD `Activity` names into Chinese when `locale === "zh"`.
 * Bespoke proper-noun activity names that do not match known templates are preserved untouched.
 * @param {string} rawName
 * @param {{
 *   locale?: AutomationLabelLocale,
 *   parentEnglishName?: string | null,
 *   parentDisplayName?: string | null,
 * }} [options]
 * @returns {string}
 */
export function localizeSideDataActivityName(rawName, options = {}) {
  return localizeAutomationName(rawName, "activity", options);
}

/**
 * Systematically localize safe, recurring `sideData` / SRD `ActiveEffect` names into Chinese when `locale === "zh"`.
 * Bespoke proper-noun effect names that do not match known templates are preserved untouched.
 * @param {string} rawName
 * @param {{
 *   locale?: AutomationLabelLocale,
 *   parentEnglishName?: string | null,
 *   parentDisplayName?: string | null,
 * }} [options]
 * @returns {string}
 */
export function localizeSideDataEffectName(rawName, options = {}) {
  return localizeAutomationName(rawName, "effect", options);
}

/**
 * Apply systematic automation label localization onto an already-assembled document (used after official SRD reuse).
 * @template {{ system?: { activities?: Record<string, any> }, effects?: any[] }} TDoc
 * @param {TDoc} doc
 * @param {{
 *   locale?: AutomationLabelLocale,
 *   parentEnglishName?: string | null,
 *   parentDisplayName?: string | null,
 * }} [options]
 * @returns {TDoc}
 */
export function localizeDocumentAutomationLabels(doc, options = {}) {
  if (!doc || typeof doc !== "object" || (options.locale ?? "en") !== "zh") {
    return doc;
  }

  const acts = doc.system?.activities;
  if (acts && typeof acts === "object" && !Array.isArray(acts)) {
    for (const act of Object.values(acts)) {
      if (!act || typeof act !== "object") continue;
      if (typeof act.name === "string" && act.name.trim()) {
        act.name = localizeSideDataActivityName(act.name, options);
      }
      if (act.activation && typeof act.activation === "object" && typeof act.activation.condition === "string") {
        act.activation.condition = formatActivationConditionLabel(act.activation.condition, options.locale);
      }
    }
  }

  if (Array.isArray(doc.effects)) {
    for (const eff of doc.effects) {
      if (!eff || typeof eff !== "object") continue;
      if (typeof eff.name === "string" && eff.name.trim()) {
        eff.name = localizeSideDataEffectName(eff.name, options);
      }
    }
  }

  return doc;
}
