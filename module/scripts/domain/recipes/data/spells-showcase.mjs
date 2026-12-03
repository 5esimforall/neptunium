// @ts-check

/** @typedef {import('../../../../../types/recipes.d.ts').RuleRecipe} RuleRecipe */

/**
 * Non-SRD official spell showcase recipes validating all six spell archetype templates
 * with strict edition isolation and bilingual `{ en, zh }` automation labels.
 */
export default Object.freeze(/** @satisfies {readonly RuleRecipe[]} */ ([
  {
    id: "spell.xge.ceremony",
    match: { prop: "spell", source: "XGE", englishName: "Ceremony" },
    priority: "default",
    overrideSrd: false,
    reason: "Preserve all six mutually exclusive ritual ceremony modes instead of collapsing.",
    template: "exclusive-modes",
    params: {
      modes: [
        {
          slug: "atonement",
          label: { en: "Atonement", zh: "赎罪" },
          check: { ability: "wis", associated: "ins", dc: 20 },
          description: {
            en: "Target restores its original alignment on a DC 20 Wisdom (Insight) check.",
            zh: "进行一次 DC 20 的感知（洞悉）检定以恢复其原有阵营。",
          },
        },
        {
          slug: "bless-water",
          label: { en: "Bless Water", zh: "圣水祝福" },
          kind: "utility",
          description: {
            en: "Touches one vial of water and transforms it into Holy Water.",
            zh: "触碰一小瓶水并将其转化为圣水。",
          },
        },
        {
          slug: "coming-of-age",
          label: { en: "Coming of Age", zh: "成人礼" },
          effects: [
            {
              slug: "coming-of-age",
              label: { en: "Coming of Age (+1d4 Checks)", zh: "成人礼（属性检定 +1d4）" },
              durationSeconds: 86400,
              description: {
                en: "For 24 hours, add 1d4 whenever the target makes an ability check.",
                zh: "24 小时内目标进行属性检定时可额外加 1d4。",
              },
            },
          ],
        },
        {
          slug: "dedication",
          label: { en: "Dedication", zh: "献身" },
          effects: [
            {
              slug: "dedication",
              label: { en: "Dedication (+1d4 Saves)", zh: "献身（豁免检定 +1d4）" },
              durationSeconds: 86400,
              description: {
                en: "For 24 hours, add 1d4 whenever the target makes a saving throw.",
                zh: "24 小时内目标进行豁免检定时可额外加 1d4。",
              },
            },
          ],
        },
        {
          slug: "funeral-rite",
          label: { en: "Funeral Rite", zh: "葬礼" },
          effects: [
            {
              slug: "funeral-rite",
              label: { en: "Funeral Rite", zh: "葬礼（免化不死）" },
              durationSeconds: 604800,
              description: {
                en: "For 7 days, the corpse cannot become undead except by Wish.",
                zh: "7 日内该尸体无法转化为不死生物（祈愿术除外）。",
              },
            },
          ],
        },
        {
          slug: "wedding",
          label: { en: "Wedding", zh: "婚礼" },
          effects: [
            {
              slug: "wedding",
              label: { en: "Wedding (+2 AC)", zh: "婚礼（+2 AC）" },
              durationSeconds: 604800,
              buffs: [{ kind: "ac-bonus", value: "2" }],
            },
          ],
        },
      ],
    },
  },
  {
    id: "spell.xge.guardian-of-nature",
    match: { prop: "spell", source: "XGE", englishName: "Guardian of Nature" },
    priority: "default",
    overrideSrd: false,
    reason: "Split Primal Beast and Great Tree forms into exclusive mode activities and effects.",
    template: "exclusive-modes",
    params: {
      modes: [
        {
          slug: "primal-beast",
          label: { en: "Primal Beast", zh: "原始猛兽" },
          effects: [
            {
              slug: "primal-beast",
              label: { en: "Primal Beast", zh: "原始猛兽" },
              durationSeconds: 60,
              buffs: [
                { kind: "speed-add", value: "10" },
                { kind: "sense-grant", target: "darkvision", value: "120" },
              ],
            },
          ],
        },
        {
          slug: "great-tree",
          label: { en: "Great Tree", zh: "参天巨树" },
          healing: { formula: "10", type: "temphp" },
          effects: [
            {
              slug: "great-tree",
              label: { en: "Great Tree", zh: "参天巨树" },
              durationSeconds: 60,
              description: {
                en: "Advantage on Constitution saving throws and Dexterity/Wisdom attack rolls.",
                zh: "体质豁免以及基于敏捷或感知的攻击检定获得优势。",
              },
            },
          ],
        },
      ],
      extraActivities: [
        {
          slug: "primal-force-rider",
          foundryId: "gonForceRider",
          kind: "damage",
          label: { en: "Primal Beast Force Damage", zh: "原始猛兽额外力场伤害" },
          activation: {
            type: "",
            condition: { en: "On a melee weapon hit (Primal Beast)", zh: "原始猛兽形态近战武器命中时" },
          },
          spellSlot: false,
          range: "self",
          damage: [{ formula: "1d6", type: "force" }],
          allowCritical: true,
        },
      ],
    },
  },
  {
    id: "spell.tce.tashas-otherworldly-guise",
    match: { prop: "spell", source: "TCE", englishName: "Tasha's Otherworldly Guise" },
    priority: "default",
    overrideSrd: false,
    reason: "Model Lower Planes vs Upper Planes transformations cleanly as exclusive modes.",
    template: "exclusive-modes",
    params: {
      modes: [
        {
          slug: "lower-planes",
          label: { en: "Lower Planes", zh: "下层位面" },
          effects: [
            {
              slug: "lower-planes",
              label: { en: "Lower Planes", zh: "下层位面" },
              durationSeconds: 60,
              buffs: [
                { kind: "damage-immune", value: "fire" },
                { kind: "damage-immune", value: "poison" },
                { kind: "condition-immune", value: "poisoned" },
                { kind: "speed-grant", target: "fly", value: "40" },
                { kind: "ac-bonus", value: "2" },
              ],
            },
          ],
        },
        {
          slug: "upper-planes",
          label: { en: "Upper Planes", zh: "上层位面" },
          effects: [
            {
              slug: "upper-planes",
              label: { en: "Upper Planes", zh: "上层位面" },
              durationSeconds: 60,
              buffs: [
                { kind: "damage-immune", value: "radiant" },
                { kind: "damage-immune", value: "necrotic" },
                { kind: "condition-immune", value: "charmed" },
                { kind: "speed-grant", target: "fly", value: "40" },
                { kind: "ac-bonus", value: "2" },
              ],
            },
          ],
        },
      ],
    },
  },
  {
    id: "spell.phb.hunger-of-hadar",
    match: { prop: "spell", source: "PHB", englishName: "Hunger of Hadar" },
    priority: "default",
    overrideSrd: false,
    reason: "Separate casting slot consumption from automatic start-of-turn cold damage and end-of-turn acid save.",
    template: "zone-hazard",
    params: {
      cast: {
        slug: "cast",
        label: { en: "Create Void Sphere", zh: "创造虚空球域" },
        attachEffects: false,
      },
      triggers: [
        {
          slug: "start-cold",
          label: { en: "Start of Turn Cold", zh: "回合开始寒冷伤害" },
          kind: "damage",
          activation: {
            type: "",
            condition: { en: "Starts turn in the area", zh: "在区域内开始回合时" },
          },
          damage: [{ formula: "2d6", type: "cold" }],
        },
        {
          slug: "end-acid",
          label: { en: "End of Turn Acid Save", zh: "回合结束强酸豁免" },
          kind: "save",
          activation: {
            type: "",
            condition: { en: "Ends turn in the area", zh: "在区域内结束回合时" },
          },
          save: { ability: "dex", onSave: "none" },
          damage: [{ formula: "2d6", type: "acid" }],
        },
      ],
    },
  },
  {
    id: "spell.phb.hex",
    match: { prop: "spell", source: "PHB", englishName: "Hex" },
    priority: "default",
    overrideSrd: false,
    reason: "Separate bonus-action mark placement, free on-hit necrotic rider, and bonus-action mark transfer.",
    template: "mark-rider",
    params: {
      mark: {
        label: { en: "Place Curse", zh: "施下诅咒" },
        effect: {
          slug: "hexed",
          label: { en: "Hexed", zh: "脆弱诅咒" },
          statuses: ["cursed"],
          durationSeconds: 3600,
        },
      },
      rider: {
        label: { en: "Hex Necrotic Damage", zh: "诅咒额外黯蚀伤害" },
        condition: { en: "On a hit against the cursed target", zh: "命中被诅咒目标时" },
        damage: [{ formula: "1d6", type: "necrotic" }],
      },
      transfer: {
        label: { en: "Move Curse", zh: "转移诅咒" },
        activation: {
          type: "bonus",
          condition: { en: "When the cursed target drops to 0 HP", zh: "当被诅咒目标生命值降为0时" },
        },
      },
    },
  },
  {
    id: "spell.phb.wrathful-smite",
    match: { prop: "spell", source: "PHB", englishName: "Wrathful Smite" },
    priority: "default",
    overrideSrd: false,
    reason: "2014 PHB Wrathful Smite deals unconditional 1d6 psychic damage on hit and requires a Wisdom save vs Frightened.",
    template: "smite",
    params: {
      label: { en: "Smite Damage", zh: "重击伤害" },
      activation: "bonus",
      damage: [{ formula: "1d6", type: "psychic" }],
      save: { ability: "wis", onSave: "none" },
      saveLabel: { en: "Frightened Save", zh: "恐慌豁免" },
      saveCondition: { en: "On a hit", zh: "命中时" },
      separateSaveActivity: true,
      effect: {
        slug: "frightened",
        label: { en: "Frightened", zh: "恐慌" },
        statuses: ["frightened"],
        durationSeconds: 60,
      },
    },
  },
  {
    id: "spell.phb.elemental-weapon",
    match: { prop: "spell", source: "PHB", englishName: "Elemental Weapon" },
    priority: "default",
    overrideSrd: false,
    reason: "2014 PHB Elemental Weapon uses native enchant activity and five selectable elemental weapon enchantments.",
    template: "enchant-item",
    params: {
      label: { en: "Enchant Weapon", zh: "元素武器附魔" },
      restrictions: { type: "weapon", allowMagical: false },
      enchantmentEffects: [
        {
          slug: "acid-1",
          label: { en: "Elemental Acid +1", zh: "元素强酸 +1" },
          magical: true,
          attackBonus: 1,
          damage: [{ formula: "1d4", type: "acid" }],
          levelRange: { min: 3, max: 4 },
        },
        {
          slug: "cold-1",
          label: { en: "Elemental Cold +1", zh: "元素寒冷 +1" },
          magical: true,
          attackBonus: 1,
          damage: [{ formula: "1d4", type: "cold" }],
          levelRange: { min: 3, max: 4 },
        },
        {
          slug: "fire-1",
          label: { en: "Elemental Fire +1", zh: "元素火焰 +1" },
          magical: true,
          attackBonus: 1,
          damage: [{ formula: "1d4", type: "fire" }],
          levelRange: { min: 3, max: 4 },
        },
        {
          slug: "lightning-1",
          label: { en: "Elemental Lightning +1", zh: "元素闪电 +1" },
          magical: true,
          attackBonus: 1,
          damage: [{ formula: "1d4", type: "lightning" }],
          levelRange: { min: 3, max: 4 },
        },
        {
          slug: "thunder-1",
          label: { en: "Elemental Thunder +1", zh: "元素雷鸣 +1" },
          magical: true,
          attackBonus: 1,
          damage: [{ formula: "1d4", type: "thunder" }],
          levelRange: { min: 3, max: 4 },
        },
        {
          slug: "acid-2",
          label: { en: "Elemental Acid +2", zh: "元素强酸 +2" },
          magical: true,
          attackBonus: 2,
          damage: [{ formula: "2d4", type: "acid" }],
          levelRange: { min: 5, max: 6 },
        },
        {
          slug: "cold-2",
          label: { en: "Elemental Cold +2", zh: "元素寒冷 +2" },
          magical: true,
          attackBonus: 2,
          damage: [{ formula: "2d4", type: "cold" }],
          levelRange: { min: 5, max: 6 },
        },
        {
          slug: "fire-2",
          label: { en: "Elemental Fire +2", zh: "元素火焰 +2" },
          magical: true,
          attackBonus: 2,
          damage: [{ formula: "2d4", type: "fire" }],
          levelRange: { min: 5, max: 6 },
        },
        {
          slug: "lightning-2",
          label: { en: "Elemental Lightning +2", zh: "元素闪电 +2" },
          magical: true,
          attackBonus: 2,
          damage: [{ formula: "2d4", type: "lightning" }],
          levelRange: { min: 5, max: 6 },
        },
        {
          slug: "thunder-2",
          label: { en: "Elemental Thunder +2", zh: "元素雷鸣 +2" },
          magical: true,
          attackBonus: 2,
          damage: [{ formula: "2d4", type: "thunder" }],
          levelRange: { min: 5, max: 6 },
        },
        {
          slug: "acid-3",
          label: { en: "Elemental Acid +3", zh: "元素强酸 +3" },
          magical: true,
          attackBonus: 3,
          damage: [{ formula: "3d4", type: "acid" }],
          levelRange: { min: 7, max: null },
        },
        {
          slug: "cold-3",
          label: { en: "Elemental Cold +3", zh: "元素寒冷 +3" },
          magical: true,
          attackBonus: 3,
          damage: [{ formula: "3d4", type: "cold" }],
          levelRange: { min: 7, max: null },
        },
        {
          slug: "fire-3",
          label: { en: "Elemental Fire +3", zh: "元素火焰 +3" },
          magical: true,
          attackBonus: 3,
          damage: [{ formula: "3d4", type: "fire" }],
          levelRange: { min: 7, max: null },
        },
        {
          slug: "lightning-3",
          label: { en: "Elemental Lightning +3", zh: "元素闪电 +3" },
          magical: true,
          attackBonus: 3,
          damage: [{ formula: "3d4", type: "lightning" }],
          levelRange: { min: 7, max: null },
        },
        {
          slug: "thunder-3",
          label: { en: "Elemental Thunder +3", zh: "元素雷鸣 +3" },
          magical: true,
          attackBonus: 3,
          damage: [{ formula: "3d4", type: "thunder" }],
          levelRange: { min: 7, max: null },
        },
      ],
    },
  },
]));
