// @ts-check

import {
  DEFAULT_ACTION_IMG,
  DEFAULT_BACKGROUND_IMG,
  DEFAULT_CLASS_IMG,
  DEFAULT_CONDITION_IMG,
  DEFAULT_CONSUMABLE_IMG,
  DEFAULT_CONTAINER_IMG,
  DEFAULT_EQUIPMENT_IMG,
  DEFAULT_FEAT_IMG,
  DEFAULT_LOOT_IMG,
  DEFAULT_RANGED_IMG,
  DEFAULT_RACE_IMG,
  DEFAULT_SPELL_IMG,
  DEFAULT_SUBCLASS_IMG,
  DEFAULT_TABLE_IMG,
  DEFAULT_TOOL_IMG,
  DEFAULT_WEAPON_IMG,
  SPELL_SCHOOL_MAP,
  buildAsciiIdentifier,
  resolveToolInfo,
} from "./conversion-utils.mjs";
import { lookupCuratedCoreIcon } from "./curated-core-icons.mjs";
import {
  UPSTREAM_ICON_TYPO_REPAIRS,
  repairUpstreamIconPath,
  sanitizeIconPath,
} from "./dnd5e/dnd5e-rules.mjs";

export { UPSTREAM_ICON_TYPO_REPAIRS, repairUpstreamIconPath };

/** @typedef {import('../../../types/fiveetools.d.ts').EntityType} EntityType */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').ConversionNotice} ConversionNotice */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eGenericItemDocumentData} Dnd5eGenericItemDocumentData */
/** @typedef {import('../../../types/snapshot.d.ts').GenericEntityIndexEntry} GenericEntityIndexEntry */

/**
 * Resolve final entity icon following canonical precedence:
 * `explicit sideData.img (repaired & validated)` > `options.defaultImg (if non-empty override)` > `enrichedDefaultImg`.
 * @param {{
 *   sideDataImg?: unknown,
 *   defaultImg?: unknown,
 *   enrichedDefaultImg: string,
 *   fallbackImg: string,
 *   warnings?: ConversionNotice[],
 *   contextPrefix?: string,
 * }} params
 * @returns {string}
 */
export function resolveEntityIconWithPrecedence({
  sideDataImg,
  defaultImg,
  enrichedDefaultImg,
  fallbackImg,
  warnings,
  contextPrefix = "entity",
}) {
  const safeBase = sanitizeIconPath(enrichedDefaultImg || fallbackImg, fallbackImg, warnings, `${contextPrefix}.enrichedDefaultImg`);
  const effectiveDefault = typeof defaultImg === "string" && defaultImg.trim()
    ? sanitizeIconPath(defaultImg.trim(), safeBase, warnings, `${contextPrefix}.defaultImg`)
    : safeBase;
  if (typeof sideDataImg === "string" && sideDataImg.trim()) {
    return sanitizeIconPath(sideDataImg.trim(), effectiveDefault, warnings, `${contextPrefix}.sideData.img`);
  }
  return effectiveDefault;
}

/**
 * Canonical `dnd5e` 5.3.3 spell school SVGs (`systems/dnd5e/icons/svg/schools/*.svg`).
 * Accepts both 3-letter `dnd5e` codes (`abj`..`trs`), full names, and 1-letter 5etools codes (`A`..`T`).
 * @type {Readonly<Record<string, string>>}
 */
export const SPELL_SCHOOL_ICON_MAP = Object.freeze({
  abj: "systems/dnd5e/icons/svg/schools/abjuration.svg",
  abjuration: "systems/dnd5e/icons/svg/schools/abjuration.svg",
  a: "systems/dnd5e/icons/svg/schools/abjuration.svg",
  con: "systems/dnd5e/icons/svg/schools/conjuration.svg",
  conjuration: "systems/dnd5e/icons/svg/schools/conjuration.svg",
  c: "systems/dnd5e/icons/svg/schools/conjuration.svg",
  div: "systems/dnd5e/icons/svg/schools/divination.svg",
  divination: "systems/dnd5e/icons/svg/schools/divination.svg",
  d: "systems/dnd5e/icons/svg/schools/divination.svg",
  enc: "systems/dnd5e/icons/svg/schools/enchantment.svg",
  enchantment: "systems/dnd5e/icons/svg/schools/enchantment.svg",
  e: "systems/dnd5e/icons/svg/schools/enchantment.svg",
  evo: "systems/dnd5e/icons/svg/schools/evocation.svg",
  evocation: "systems/dnd5e/icons/svg/schools/evocation.svg",
  v: "systems/dnd5e/icons/svg/schools/evocation.svg",
  ill: "systems/dnd5e/icons/svg/schools/illusion.svg",
  illusion: "systems/dnd5e/icons/svg/schools/illusion.svg",
  i: "systems/dnd5e/icons/svg/schools/illusion.svg",
  nec: "systems/dnd5e/icons/svg/schools/necromancy.svg",
  necromancy: "systems/dnd5e/icons/svg/schools/necromancy.svg",
  n: "systems/dnd5e/icons/svg/schools/necromancy.svg",
  trs: "systems/dnd5e/icons/svg/schools/transmutation.svg",
  transmutation: "systems/dnd5e/icons/svg/schools/transmutation.svg",
  t: "systems/dnd5e/icons/svg/schools/transmutation.svg",
});

/**
 * Damage-type fallback icons for spells whose shard specifies `damageInflict` / `damageParts`
 * when the spell title itself is opaque.
 * @type {Readonly<Record<string, string>>}
 */
export const SPELL_DAMAGE_ICON_MAP = Object.freeze({
  fire: "icons/magic/fire/explosion-fireball-medium-red-orange.webp",
  cold: "icons/magic/water/snowflake-ice-blue-white.webp",
  lightning: "icons/magic/lightning/bolt-beam-strike-blue.webp",
  thunder: "icons/magic/sonic/explosion-impact-shock-wave.webp",
  acid: "icons/magic/acid/projectile-faceted-glob.webp",
  poison: "icons/skills/toxins/cauldron-bubbles-overflow-green.webp",
  necrotic: "icons/magic/unholy/beam-ringed-impact-purple.webp",
  radiant: "icons/magic/light/explosion-star-glow-yellow.webp",
  psychic: "icons/magic/perception/eye-tendrils-web-purple.webp",
  force: "icons/magic/light/projectiles-pink-purple.webp",
  slashing: "icons/skills/melee/strike-slashes-orange.webp",
  piercing: "icons/skills/ranged/arrow-flying-spiral-blue.webp",
  bludgeoning: "icons/magic/earth/projectile-boulder-debris.webp",
});

/**
 * Ordered bilingual (`English` + `Chinese`) spell semantic rules mapping element + form combinations
 * to verified Foundry V13 painted `.webp` core icons before falling back to monochrome school SVGs.
 * @type {readonly { re: RegExp, img: string }[]}
 */
export const SPELL_KEYWORD_RULES = Object.freeze([
  // 1. Compound element + weapon/projectile/barrier forms (most specific first)
  {
    re: /\b(?:ice|frost|cold|glacial|rime)\b.*\b(?:arrow|bolt|shot)\b|\b(?:arrow|bolt|shot)\b.*\b(?:ice|frost|cold|glacial|rime)\b|冰箭|寒冰箭|霜箭|冰矢/i,
    img: "icons/magic/water/projectile-arrow-ice-gray-blue.webp",
  },
  {
    re: /\b(?:ice|frost|cold|rime)\b.*\b(?:blade|sword|weapon|scythe|knife|slash|smite)\b|\b(?:blade|sword|weapon|scythe|knife)\b.*\b(?:ice|frost|cold|rime)\b|冰霜武器|冰霜之镰|覆霜之刃|冰刃|霜刃|寒冰刃|霜寒打击/i,
    img: "icons/magic/water/strike-weapon-blade-ice-blue.webp",
  },
  {
    re: /\b(?:ice|frost|glacial)\b.*\b(?:wall|barrier|prison|cage|shield|armor)\b|\b(?:wall|barrier|prison|shield|armor)\b.*\b(?:ice|frost|glacial)\b|冰墙|冰牢|冰晶屏障|冰封囚困|雪墙|霜甲|冰铠/i,
    img: "icons/magic/water/barrier-ice-crystal-wall-faceted-blue.webp",
  },
  {
    re: /\b(?:ice|frost|glacial)\b.*\b(?:spear|lance|spike|shard|icicle|needle)\b|冰枪|冰矛|寒冰尖刺|冰冻长枪|冰锥|冰刺/i,
    img: "icons/magic/water/projectile-icecicle-glowing.webp",
  },
  {
    re: /\b(?:ice|frost|cold)\b.*\b(?:ball|sphere|orb|blast|burst|nova|explosion)\b|冰爆|冰球|冰霜新星|寒冰爆/i,
    img: "icons/magic/water/projectiles-ice-explosion.webp",
  },
  {
    re: /\b(?:blizzard|snowstorm|sleet|hail|ice\s+storm)\b|暴风雪|冰风暴|冰雹|雪崩|霜风/i,
    img: "icons/magic/air/wind-weather-snow-gusts.webp",
  },
  {
    re: /\b(?:fire|flame|blazing|searing)\b.*\b(?:arrow|bolt|shot)\b|\b(?:arrow|bolt)\b.*\b(?:fire|flame)\b|火箭|烈焰箭|火焰箭|炎矢/i,
    img: "icons/magic/fire/projectile-arrow-fire-orange-yellow.webp",
  },
  {
    re: /\b(?:fire|flame|searing|blazing|burning)\b.*\b(?:blade|sword|weapon|knife|smite|slash)\b|火花剑|火焰刀|烈焰之刃|炽焰斩|燃烧打击/i,
    img: "icons/magic/fire/dagger-rune-enchant-flame-strong-orange.webp",
  },
  {
    re: /\b(?:fire|flame)\b.*\b(?:wall|shield|barrier|ring)\b|\b(?:wall|shield)\b.*\b(?:fire|flame)\b|火墙|火焰护盾|火盾|炎障/i,
    img: "icons/magic/fire/barrier-wall-explosion-orange.webp",
  },
  {
    re: /\b(?:meteor|meteors|volcan|lava|magma|pyroclast|fire\s+rain|rain\s+of\s+fire)\b|流星|火雨|火焰之雨|火山|熔岩|岩浆/i,
    img: "icons/magic/fire/projectile-meteor-salvo-heavy-red.webp",
  },
  {
    re: /\b(?:bonfire|campfire|hearth)\b|篝火|炉火|营火/i,
    img: "icons/magic/fire/flame-burning-campfire-orange.webp",
  },
  {
    re: /\b(?:lightning|thunder|shock|storm)\b.*\b(?:fist|punch|palm)\b|雷鸣拳|雷拳|闪电拳|奔雷掌/i,
    img: "icons/magic/lightning/fist-unarmed-strike-blue.webp",
  },
  {
    re: /\b(?:lightning|thunder|booming|storm)\b.*\b(?:blade|sword|weapon|slash|smite)\b|轰雷剑|雷霆斩|雷电之刃|闪电刃|风暴少女之刃/i,
    img: "icons/magic/lightning/bolt-strike-sparks-teal.webp",
  },
  {
    re: /\b(?:shadow|umbral|dark|night)\b.*\b(?:blade|dagger|knife|sword|slash)\b|暗影匕首|暗影之刃|夜刃|影刃/i,
    img: "icons/skills/melee/strike-dagger-arcane-pink.webp",
  },
  {
    re: /\b(?:necrotic|death|grim|bone|soul|wither)\b.*\b(?:blade|scythe|sword|slash|smite)\b|暗蚀之刃|死神之镰|彻骨斩|掠魂者之刃|收割圣斩/i,
    img: "icons/magic/death/weapon-sword-skull-purple.webp",
  },
  {
    re: /\b(?:wind|air|gale|hurricane|storm|steel\s+wind)\b.*\b(?:blade|slash|strike|cutter)\b|暴风之刃|风刃|空气斩|风击|钢风斩|铁风斩|飓风斩|新月风斩/i,
    img: "icons/magic/air/wind-vortex-swirl-blue.webp",
  },
  {
    re: /\b(?:smite|holy\s+weapon|divine\s+blade|spiritual\s+weapon|radiant\s+blade)\b|圣斩|光耀之刃|神圣武器|神之兵器|传世锋刃/i,
    img: "icons/skills/melee/sword-winged-holy-orange.webp",
  },
  {
    re: /\b(?:prismatic|rainbow|color\s+spray|chromatic)\b|虹光|七彩|彩色喷射/i,
    img: "icons/magic/control/buff-luck-fortune-rainbow.webp",
  },
  {
    re: /\b(?:magic\s+missile|arcane\s+arrow|arcing\s+arrow|force\s+bolt|eldritch\s+blast|seeking\s+arrow|volley|multishot|arrow|shot)\b|弧光箭|魔法飞弹|力场箭|魔能爆|磁力弹|多重射击|齐射|穿刺射击|蓄能射击|必中射击/i,
    img: "icons/skills/ranged/arrow-flying-spiral-blue.webp",
  },
  {
    re: /\b(?:blade|sword|dagger|knife|slash|cleave)\b|锋刃|剑雨|刀刃|利刃|眩晕斩|闪烁打击|旋刃/i,
    img: "icons/skills/melee/sword-engraved-glow-purple.webp",
  },

  // 2. Shields, Wards, Countermagic & Abjuration Barriers
  {
    re: /\b(?:blood|crimson|sanguine)\b.*\b(?:shield|ward|barrier)\b|血色盾牌|鲜血护盾/i,
    img: "icons/magic/defensive/shield-barrier-flaming-pentagon-red.webp",
  },
  {
    re: /\b(?:leaf|bark|wood|thorn|bramble|verdant|nature)\b.*\b(?:shield|ward|barrier|skin)\b|叶盾|树肤|荆棘屏障|翠绿守护/i,
    img: "icons/magic/nature/barrier-shield-wood-vines.webp",
  },
  {
    re: /\b(?:counterspell|dispel|antimagic|abjur|banish|repel|nullif|entropy\s+shield)\b|法术反制|解除魔法|反魔法|破法|放逐|斥退|熵盾|无效化/i,
    img: "icons/magic/defensive/shield-barrier-deflect-teal.webp",
  },
  {
    re: /\b(?:shield|ward|barrier|bulwark|sanctuary|aegis|fortif|mage\s+armor)\b|护盾|屏障|结界|守护|持盾|盾墙|庇护|法师护甲|固守|绊不倒|拌不倒/i,
    img: "icons/magic/defensive/shield-barrier-glowing-triangle-blue.webp",
  },

  // 3. Core Elemental, Sonic, Acid, Poison, Healing & Repair
  {
    re: /\b(?:fireball|fire|flame|flaming|blaze|blazing|scorch|burn|burning|immolat|inferno|incinerat|pyro|ember|heat|ash)\b|火球|喷火|火焰|烈焰|燃烧|灼烧|灼热|焚烧|余烬|爆炎|火柱|火舞|潮热/i,
    img: "icons/magic/fire/explosion-fireball-medium-red-orange.webp",
  },
  {
    re: /\b(?:ice|icy|frost|cold|freeze|freezing|glacial|arctic|cryo|winter|chill|rime)\b|寒冰|冰霜|寒冷|冻结|急冻|极地|严冬|冰面|冰|霜/i,
    img: "icons/magic/water/snowflake-ice-blue-white.webp",
  },
  {
    re: /\b(?:call\s+lightning|lightning\s+storm|thunderstorm|tempest|thunder\s+step)\b|召雷|雷暴|风暴步|春雷|怒雷/i,
    img: "icons/magic/lightning/bolt-strike-clouds-blue.webp",
  },
  {
    re: /\b(?:lightning|electric|electr|shock|volt|spark|jolt|crackle)\b|闪电|电光|电弧|电击|雷电|电流|静电|噼啪/i,
    img: "icons/magic/lightning/bolt-beam-strike-blue.webp",
  },
  {
    re: /\b(?:thunder|thunderwave|shatter|shockwave|sonic\s+boom|concuss|impact)\b|雷鸣|雷霆|爆裂雷霆|震碎|冲击波|冲击|轰鸣|震荡/i,
    img: "icons/magic/sonic/explosion-impact-shock-wave.webp",
  },
  {
    re: /\b(?:song|hymn|ballad|melody|chord|chant|roar|scream|wail|shriek|whistle)\b|之歌|圣歌|歌谣|旋律|和弦|号子|欢歌|咆哮|尖啸|哀嚎|哨声/i,
    img: "icons/magic/sonic/projectile-sound-rings-wave.webp",
  },
  {
    re: /\b(?:acid|acidic|corrod|corros|caustic|vitriol|ooze|slime|dissolv)\b|强酸|酸液|酸雨|腐蚀|融蚀|软泥|黏液/i,
    img: "icons/magic/acid/projectile-faceted-glob.webp",
  },
  {
    re: /\b(?:poison|venom|toxic|toxin|plague|disease|contagion|epidemic|miasma|spore|fungus|fungi|myconid)\b|毒素|毒液|剧毒|毒气|下毒|瘟疫|疫病|瘴气|孢子|真菌|蕈/i,
    img: "icons/skills/toxins/cauldron-bubbles-overflow-green.webp",
  },
  {
    re: /\b(?:heal|healing|cure|restor|reviv|resurrect|regenerat|vitality|rejuvenat|metabolis|preserve|preservation)\b|治疗|治愈|疗伤|复生|复活|再生|回春|生命维持|愈合|存护|代谢|补养/i,
    img: "icons/magic/life/heart-cross-strong-green.webp",
  },
  {
    re: /\b(?:mending|repair|reconstruct|fabricate|forge|construct|clockwork)\b|修复|修理|修缮|重构|锻造|构装|构建/i,
    img: "icons/magic/light/hand-sparks-glow-yellow.webp",
  },

  // 4. Necromancy, Blood, Shadow, Radiant, Cosmic, Time, Teleport & Summoning
  {
    re: /\b(?:blood|bloody|sanguine|crimson|hemorrhag|exsanguin|vampir)\b|鲜血|血腥|血色|血液|汲血|吸血|坏血|血棘/i,
    img: "icons/magic/unholy/strike-beam-blood-red-purple.webp",
  },
  {
    re: /\b(?:bone|skull|skeleton|undead|zombie|ghoul|grave|tomb|corpse|casket)\b|白骨|骸骨|骷髅|颅骨|亡灵|尸|墓|石棺/i,
    img: "icons/magic/death/skull-energy-light-purple.webp",
  },
  {
    re: /\b(?:necrotic|wither|blight|decay|rot|soul|curse|hex|bane|maledict|tendril|tentacle)\b|暗蚀|凋死|枯萎|腐朽|腐化|灵魂|诅咒|妖术|降祸|触须|触手/i,
    img: "icons/magic/unholy/beam-ringed-impact-purple.webp",
  },
  {
    re: /\b(?:shadow|darkness|dark|umbral|shade|gloom|night|dusk|eclipse)\b|暗影|黑暗|幽影|黑夜|暮色|黄昏|暗夜/i,
    img: "icons/magic/perception/shadow-stealth-eyes-purple.webp",
  },
  {
    re: /\b(?:radiant|radiance|sunbeam|sunburst|sunlight|daylight|dawn|light|flash|gleam|glimmer|halo|divine|sacred|holy|celestial|angel)\b|光耀|光墙|昼明|阳光|烈阳|闪光|闪耀|神圣|圣光|天使|天界/i,
    img: "icons/magic/light/explosion-star-glow-yellow.webp",
  },
  {
    re: /\b(?:star|stars|starlight|stellar|astral|cosmos|cosmic|moon|moonbeam|lunar|twilight|gravity|gravitic|singularity|blackhole|void|comet)\b|星光|星辰|星尘|星界|月火|月光|暮光|引力|重力|黑洞|奇点|虚空|彗星/i,
    img: "icons/magic/light/explosion-star-glow-blue-purple.webp",
  },
  {
    re: /\b(?:time|temporal|chrono|haste|accelerate|decelerate|slow)\b|时间|时流|溯时|岁月|加速|缓慢/i,
    img: "icons/magic/time/hourglass-tilted-glowing-gold.webp",
  },
  {
    re: /\b(?:teleport|misty\s+step|portal|gate|dimension|planar|plane\s+shift|blink|ethereal|jaunt)\b|迷踪|传送|次元|位面|闪烁|以太|门扉|跃迁/i,
    img: "icons/magic/movement/portal-vortex-orange.webp",
  },
  {
    re: /\b(?:summon|conjure|familiar|find\s+steed|magic\s+circle|call\s+spirit)\b|召唤|咒唤|寻获魔宠|寻获坐骑|法阵|唤灵/i,
    img: "icons/magic/symbols/runes-star-pentagon-blue.webp",
  },

  // 5. Mind, Illusion, Divination, Nature, Water, Earth & Wind
  {
    re: /\b(?:fear|fright|frighten|terror|terrifying|nightmare|horror|dread|phantasm)\b|恐惧|恐吓|惊骇|梦魇|恐怖|骇人/i,
    img: "icons/magic/control/fear-fright-monster-grin-red-orange.webp",
  },
  {
    re: /\b(?:puppet|marionette|dominate|charm|command|compel|suggest|hypno|enthrall|sleep|slumber|dream)\b|布偶|傀儡|木偶|支配|魅惑|命令|暗示|催眠|睡眠|入眠|梦境|梦游/i,
    img: "icons/magic/control/hypnosis-mesmerism-eye.webp",
  },
  {
    re: /\b(?:telepath|mind\s+link|sending|message|tether|bond|communicat)\b|传达意念|心灵拴绳|心灵链路|短讯|传讯|通言|系索|羁绊/i,
    img: "icons/magic/control/energy-stream-link-spiral-blue.webp",
  },
  {
    re: /\b(?:psychic|psion|mind|mental|thought|memory|intellect|synap|ego|cerebr|telekine)\b|心灵|心智|精神|思想|意念|读心|记忆|智识|念动|念力|突触|心障/i,
    img: "icons/magic/perception/eye-tendrils-web-purple.webp",
  },
  {
    re: /\b(?:illusion|illusory|invisib|blur|mirror|disguise|seeming|mirage|clone|simulacrum|veil|stealth)\b|幻象|幻影|隐形|匿形|模糊|镜像|易容|海市蜃楼|分身|潜踪/i,
    img: "icons/magic/defensive/illusion-evasion-echo-purple.webp",
  },
  {
    re: /\b(?:detect|locate|scry|identify|divin|augury|omen|foresight|premonit|prescien|true\s+seeing|sight|vision|eye|mark|hunters?\s+mark|scribe|comprehend)\b|侦测|定位|探知|鉴定|卜筮|预言|预知|前兆|视界|视觉|之眼|印记|标记|抄写|通晓|观视/i,
    img: "icons/magic/perception/orb-crystal-ball-scrying-blue.webp",
  },
  {
    re: /\b(?:vine|vines|root|roots|thorn|bramble|entangle|plant|tree|bark|leaf|leaves|flower|bloom|floral|forest|grove|web)\b|藤蔓|根须|荆棘|缠绕|植物|树木|催生|鞭笞之叶|阳光花|花|森林|蛛网|巢织/i,
    img: "icons/magic/nature/vines-thorned-curled-glow-green.webp",
  },
  {
    re: /\b(?:water|aqua|wave|waves|tide|tidal|ocean|sea|tsunami|whirlpool|maelstrom|geyser|rain|flood|drown)\b|操水|水之|流水|波涛|潮汐|怒潮|海洋|海啸|漩涡|水龙卷|暴雨/i,
    img: "icons/magic/water/wave-water-blue.webp",
  },
  {
    re: /\b(?:fog|mist|cloud|cloudkill|smoke|vapor|haze)\b|云雾|迷雾|浓雾|烟雾|蒸汽/i,
    img: "icons/magic/air/fog-gas-smoke-dense-white.webp",
  },
  {
    re: /\b(?:earth|earthquake|fissure|tremor|stone|rock|boulder|pebble|sand|quicksand|mud|clay|pillar|metal|iron)\b|大地|地震|裂地|土石|岩石|石心|巨石|流沙|粘土|石柱|金属|铁/i,
    img: "icons/magic/earth/barrier-stone-explosion-spiked.webp",
  },
  {
    re: /\b(?:wind|gust|gale|whirlwind|tornado|cyclone|breeze|air|fly|flight|levitate|feather\s+fall|jump|leap|stride|expeditious)\b|风化|疾风|狂风|旋风|龙卷|气流|上升气流|飞行|浮空|羽落|跳跃|蹦跳|大步|行军|漫游/i,
    img: "icons/magic/air/air-burst-spiral-large-blue.webp",
  },
  {
    re: /\b(?:polymorph|shapechange|alter\s+self|enlarge|reduce|giant|beast|animal|steed|wolf|bear|hawk|raven|serpent|snake|spider)\b|变形|变身|化兽|巨物化|动物|野兽|小兽|群狼|战熊|乌鸦|渡鸦|毒蛇|巨蛇|蜘蛛/i,
    img: "icons/magic/nature/wolf-paw-glow-large-green.webp",
  },
  {
    re: /\b(?:arcane|eldritch|glyph|rune|sigil|magic\s+mouth|prestidigitation|thaumaturgy)\b|奥术|秘术|魔能|符文|刻文|涂鸦|奇术/i,
    img: "icons/magic/symbols/runes-carved-stone-purple.webp",
  },
]);

/**
 * Resolve default core icon for a spell (`curated` > `bilingual semantic keyword` > `damage/healing tag` > `school SVG` > `DEFAULT_SPELL_IMG`).
 * @param {{
 *   school?: unknown,
 *   englishName?: string | null,
 *   chineseName?: string | null,
 *   damageTypes?: readonly string[] | null,
 *   isHealing?: boolean,
 * }} params
 * @returns {string}
 */
export function resolveSpellDefaultIcon({
  school,
  englishName = null,
  chineseName = null,
  damageTypes = null,
  isHealing = false,
} = {}) {
  const curated = lookupCuratedCoreIcon("spell", englishName, chineseName);
  if (curated) return curated;

  const combinedText = `${englishName ?? ""} ${chineseName ?? ""}`.trim();
  const byKeyword = matchFirstIconRule(combinedText, SPELL_KEYWORD_RULES);
  if (byKeyword) return byKeyword;

  if (isHealing) {
    return "icons/magic/life/heart-cross-strong-green.webp";
  }
  if (Array.isArray(damageTypes)) {
    for (const rawDt of damageTypes) {
      const mapped = SPELL_DAMAGE_ICON_MAP[String(rawDt ?? "").trim().toLowerCase()];
      if (mapped) return mapped;
    }
  }

  if (typeof school === "string" && school.trim()) {
    const raw = school.trim();
    const mappedCode = SPELL_SCHOOL_MAP[raw.toUpperCase()] ?? raw.toLowerCase();
    const bySchool = SPELL_SCHOOL_ICON_MAP[mappedCode] ?? SPELL_SCHOOL_ICON_MAP[raw.toLowerCase()];
    if (bySchool) return bySchool;
  }

  return DEFAULT_SPELL_IMG;
}

/**
 * Standard D&D 5e weapon `baseItem` slugs -> distinct verified `icons/weapons/...` paths.
 * @type {Readonly<Record<string, string>>}
 */
export const WEAPON_BASE_ICON_MAP = Object.freeze({
  club: "icons/weapons/clubs/club-banded-brown.webp",
  dagger: "icons/weapons/daggers/dagger-straight-blue.webp",
  greatclub: "icons/weapons/clubs/club-heavy-barbed-brown.webp",
  handaxe: "icons/weapons/axes/shortaxe-simple-black.webp",
  javelin: "icons/weapons/polearms/javelin-simple.webp",
  "light-hammer": "icons/weapons/hammers/shorthammer-simple-iron-black.webp",
  lighthammer: "icons/weapons/hammers/shorthammer-simple-iron-black.webp",
  mace: "icons/weapons/maces/mace-flanged-steel.webp",
  quarterstaff: "icons/weapons/staves/staff-simple-brown.webp",
  sickle: "icons/weapons/sickles/sickle-curved.webp",
  spear: "icons/weapons/polearms/spear-flared-steel.webp",
  yklwa: "icons/weapons/polearms/spear-simple-barbed.webp",
  dart: "icons/weapons/thrown/dart-feathered.webp",
  "light-crossbow": "icons/weapons/crossbows/crossbow-simple-brown.webp",
  lightcrossbow: "icons/weapons/crossbows/crossbow-simple-brown.webp",
  shortbow: "icons/weapons/bows/shortbow-recurve-leather.webp",
  sling: "icons/weapons/slings/slingshot-wood.webp",
  hoopak: "icons/weapons/staves/staff-forked-wood.webp",
  boomerang: "icons/weapons/thrown/dagger-simple-wood.webp",
  battleaxe: "icons/weapons/axes/axe-battle-simple.webp",
  flail: "icons/weapons/maces/flail-spiked-grey.webp",
  glaive: "icons/weapons/polearms/glaive-simple.webp",
  greataxe: "icons/weapons/axes/axe-double-simple-brown.webp",
  greatsword: "icons/weapons/swords/greatsword-crossguard-steel.webp",
  halberd: "icons/weapons/polearms/halberd-crescent-steel.webp",
  lance: "icons/weapons/polearms/pike-flared-red.webp",
  longsword: "icons/weapons/swords/sword-guard-steel-green.webp",
  maul: "icons/weapons/hammers/hammer-double-stone.webp",
  morningstar: "icons/weapons/maces/mace-round-spiked-grey.webp",
  pike: "icons/weapons/polearms/pike-flared-brown.webp",
  rapier: "icons/weapons/swords/sword-guard-flanged.webp",
  scimitar: "icons/weapons/swords/scimitar-guard.webp",
  "double-bladed-scimitar": "icons/weapons/swords/swords-cutlasses-white.webp",
  shortsword: "icons/weapons/swords/shortsword-guard.webp",
  trident: "icons/weapons/polearms/trident-silver-blue.webp",
  "war-pick": "icons/weapons/axes/pickaxe-iron-green.webp",
  warpick: "icons/weapons/axes/pickaxe-iron-green.webp",
  warhammer: "icons/weapons/hammers/hammer-war-spiked.webp",
  whip: "icons/weapons/misc/whip-red-yellow.webp",
  blowgun: "icons/tools/instruments/pipe-flute-brown.webp",
  "hand-crossbow": "icons/weapons/crossbows/handcrossbow-black.webp",
  handcrossbow: "icons/weapons/crossbows/handcrossbow-black.webp",
  "heavy-crossbow": "icons/weapons/crossbows/crossbow-heavy-black.webp",
  heavycrossbow: "icons/weapons/crossbows/crossbow-heavy-black.webp",
  longbow: "icons/weapons/bows/longbow-recurve-brown.webp",
  net: "icons/tools/fishing/net-simple-brown.webp",
  pistol: "icons/weapons/guns/gun-pistol-flintlock.webp",
  "automatic-pistol": "icons/weapons/guns/gun-pistol-flintlock-metal.webp",
  revolver: "icons/weapons/guns/gun-pistol-brass.webp",
  musket: "icons/weapons/guns/rifle-brown.webp",
  rifle: "icons/weapons/guns/rifle-fluted.webp",
  "hunting-rifle": "icons/weapons/guns/rifle-fluted.webp",
  "automatic-rifle": "icons/weapons/guns/rifle-bayonet.webp",
  shotgun: "icons/weapons/guns/gun-double-barrel.webp",
  blunderbuss: "icons/weapons/guns/gun-blunderbuss-bronze.webp",
  "laser-pistol": "icons/weapons/guns/gun-purple.webp",
  "laser-rifle": "icons/weapons/guns/gun-green.webp",
  "antimatter-rifle": "icons/weapons/guns/gun-red.webp",
});

/**
 * Bilingual keyword rules for magic/homebrew weapons lacking a standard 5e `baseItem` slug.
 * @type {readonly { re: RegExp, img: string }[]}
 */
export const WEAPON_KEYWORD_RULES = Object.freeze([
  { re: /\bscythe\b|镰刀|巨镰|战镰/i, img: "icons/weapons/sickles/scythe-curved-steel.webp" },
  { re: /\bsickle\b|\bkama\b|镰/i, img: "icons/weapons/sickles/sickle-curved.webp" },
  { re: /\b(?:katana|tachi|nodachi|odachi|wakizashi)\b|太刀|打刀|武士刀|野太刀|胁差/i, img: "icons/weapons/swords/sword-katana.webp" },
  { re: /\b(?:chakram|shuriken|kunai|boomerang)\b|飞轮|环刃|手里剑|苦无|回旋镖/i, img: "icons/weapons/thrown/dagger-ringed-steel.webp" },
  { re: /\b(?:katar|knuckle|knuckles|cestus|fist|claw|claws|gauntlet|punch)\b|拳套|指虎|战拳|钩爪|拳刃/i, img: "icons/weapons/fist/fist-knuckles-brass.webp" },
  { re: /\b(?:cannon|ballista|trebuchet|catapult|mortar)\b|火炮|加农炮|弩炮|投石机/i, img: "icons/weapons/artillery/cannon-simple.webp" },
  { re: /\b(?:blunderbuss|shotgun)\b|喇叭枪|霰弹枪|散弹枪/i, img: "icons/weapons/guns/gun-blunderbuss-bronze.webp" },
  { re: /\b(?:rifle|musket|carbine|arquebus|sniper)\b|步枪|火绳枪|燧发枪|卡宾枪|狙击/i, img: "icons/weapons/guns/rifle-brown.webp" },
  { re: /\b(?:revolver)\b|左轮/i, img: "icons/weapons/guns/gun-pistol-brass.webp" },
  { re: /\b(?:pistol|gun|firearm|handgun)\b|手枪|火枪|枪铳|铳/i, img: "icons/weapons/guns/gun-pistol-flintlock.webp" },
  { re: /\bhand\s*crossbow\b|手弩/i, img: "icons/weapons/crossbows/handcrossbow-black.webp" },
  { re: /\bheavy\s*crossbow\b|重弩/i, img: "icons/weapons/crossbows/crossbow-heavy-black.webp" },
  { re: /\b(?:crossbow|arbalest)\b|弩/i, img: "icons/weapons/crossbows/crossbow-simple-brown.webp" },
  { re: /\blongbow\b|长弓|大弓/i, img: "icons/weapons/bows/longbow-recurve-brown.webp" },
  { re: /\b(?:shortbow|bow)\b|短弓|弓/i, img: "icons/weapons/bows/shortbow-recurve-leather.webp" },
  { re: /\bsling\b|投石索/i, img: "icons/weapons/slings/slingshot-wood.webp" },
  { re: /\bdart\b|飞镖/i, img: "icons/weapons/thrown/dart-feathered.webp" },
  { re: /\bwand\b|魔杖/i, img: "icons/weapons/wands/wand-carved-fire.webp" },
  { re: /\b(?:quarterstaff|staff|cane|bo)\b|长棍|法杖|长杖|手杖/i, img: "icons/weapons/staves/staff-ornate-wood.webp" },
  { re: /\b(?:dagger|knife|stiletto|dirk|kris|kukri)\b|匕首|短刀|刺刀|弯匕/i, img: "icons/weapons/daggers/dagger-straight-blue.webp" },
  { re: /\b(?:greatsword|claymore|zweihander|flamberge)\b|巨剑|大剑|双手剑/i, img: "icons/weapons/swords/greatsword-crossguard-steel.webp" },
  { re: /\b(?:scimitar|sabre|saber|cutlass|falchion)\b|弯刀|军刀|马刀/i, img: "icons/weapons/swords/scimitar-guard.webp" },
  { re: /\b(?:rapier|foil|estoc|epee)\b|刺剑|细剑/i, img: "icons/weapons/swords/sword-guard-flanged.webp" },
  { re: /\bshortsword\b|短剑/i, img: "icons/weapons/swords/shortsword-guard.webp" },
  { re: /\b(?:longsword|broadsword|sword|blade)\b|长剑|阔剑|剑|刀刃/i, img: "icons/weapons/swords/sword-guard-steel-green.webp" },
  { re: /\bgreataxe\b|巨斧/i, img: "icons/weapons/axes/axe-double-simple-brown.webp" },
  { re: /\b(?:handaxe|hatchet|tomahawk)\b|手斧|短斧|战斧投斧/i, img: "icons/weapons/axes/shortaxe-simple-black.webp" },
  { re: /\b(?:war\s*pick|pickaxe)\b|战镐|鹤嘴锄/i, img: "icons/weapons/axes/pickaxe-iron-green.webp" },
  { re: /\b(?:battleaxe|axe|cleaver)\b|战斧|斧/i, img: "icons/weapons/axes/axe-battle-simple.webp" },
  { re: /\bmaul\b|重锤|大锤/i, img: "icons/weapons/hammers/hammer-double-stone.webp" },
  { re: /\b(?:warhammer|hammer|mallet)\b|战锤|锤/i, img: "icons/weapons/hammers/hammer-war-spiked.webp" },
  { re: /\bflail\b|连枷/i, img: "icons/weapons/maces/flail-spiked-grey.webp" },
  { re: /\bmorningstar\b|晨星锤/i, img: "icons/weapons/maces/mace-round-spiked-grey.webp" },
  { re: /\b(?:mace|scepter|sceptre)\b|钉头锤|权杖锤/i, img: "icons/weapons/maces/mace-flanged-steel.webp" },
  { re: /\btrident\b|三叉戟/i, img: "icons/weapons/polearms/trident-silver-blue.webp" },
  { re: /\bglaive\b|长柄刀|偃月刀/i, img: "icons/weapons/polearms/glaive-simple.webp" },
  { re: /\b(?:halberd|polearm|poleaxe|guisarme|bardiche)\b|戟|长戟|斧枪/i, img: "icons/weapons/polearms/halberd-crescent-steel.webp" },
  { re: /\bjavelin\b|标枪/i, img: "icons/weapons/polearms/javelin-simple.webp" },
  { re: /\blance\b|骑枪/i, img: "icons/weapons/polearms/pike-flared-red.webp" },
  { re: /\bpike\b|长矛|超长枪/i, img: "icons/weapons/polearms/pike-flared-brown.webp" },
  { re: /\b(?:spear|harpoon)\b|矛|长枪|鱼叉/i, img: "icons/weapons/polearms/spear-flared-steel.webp" },
  { re: /\b(?:whip|lash)\b|鞭/i, img: "icons/weapons/misc/whip-red-yellow.webp" },
  { re: /\bnet\b|捕网|网/i, img: "icons/tools/fishing/net-simple-brown.webp" },
  { re: /\b(?:greatclub)\b|巨棒/i, img: "icons/weapons/clubs/club-heavy-barbed-brown.webp" },
  { re: /\b(?:club|baton|cudgel|sap)\b|短棒|木棒|警棍/i, img: "icons/weapons/clubs/club-banded-brown.webp" },
]);

/**
 * Standard D&D 5e armor `baseItem` slugs -> distinct verified `icons/equipment/chest/...` & metal paths.
 * @type {Readonly<Record<string, string>>}
 */
export const ARMOR_BASE_ICON_MAP = Object.freeze({
  padded: "icons/equipment/chest/breastplate-quilted-brown.webp",
  "padded-armor": "icons/equipment/chest/breastplate-quilted-brown.webp",
  leather: "icons/equipment/chest/breastplate-leather-brown-belted.webp",
  "leather-armor": "icons/equipment/chest/breastplate-leather-brown-belted.webp",
  "studded-leather": "icons/equipment/chest/breastplate-layered-leather-studded-brown.webp",
  "studded-leather-armor": "icons/equipment/chest/breastplate-layered-leather-studded-brown.webp",
  studded: "icons/equipment/chest/breastplate-layered-leather-studded-brown.webp",
  hide: "icons/equipment/chest/vest-cloth-tattered-tan.webp",
  "hide-armor": "icons/equipment/chest/vest-cloth-tattered-tan.webp",
  "chain-shirt": "icons/equipment/chest/breastplate-scale-grey.webp",
  chainshirt: "icons/equipment/chest/breastplate-scale-grey.webp",
  "scale-mail": "icons/equipment/chest/breastplate-metal-scaled-grey.webp",
  scalemail: "icons/equipment/chest/breastplate-metal-scaled-grey.webp",
  breastplate: "icons/equipment/chest/breastplate-cuirass-steel-grey.webp",
  "half-plate": "icons/equipment/chest/breastplate-banded-steel-grey.webp",
  "half-plate-armor": "icons/equipment/chest/breastplate-banded-steel-grey.webp",
  halfplate: "icons/equipment/chest/breastplate-banded-steel-grey.webp",
  "ring-mail": "icons/equipment/chest/breastplate-rivited-red.webp",
  ringmail: "icons/equipment/chest/breastplate-rivited-red.webp",
  "chain-mail": "icons/commodities/metal/mail-chain-steel.webp",
  chainmail: "icons/commodities/metal/mail-chain-steel.webp",
  splint: "icons/equipment/chest/breastplate-layered-steel-grey.webp",
  "splint-armor": "icons/equipment/chest/breastplate-layered-steel-grey.webp",
  plate: "icons/equipment/chest/breastplate-sculpted-grey.webp",
  "plate-armor": "icons/equipment/chest/breastplate-sculpted-grey.webp",
  shield: "icons/equipment/shield/heater-wooden-boss-brown.webp",
});

/**
 * Generic armor category fallback icons (`LA`, `MA`, `HA`, `S`).
 * @type {Readonly<Record<string, string>>}
 */
export const ARMOR_TYPE_FALLBACK_ICON_MAP = Object.freeze({
  LA: "icons/equipment/chest/breastplate-leather-brown-belted.webp",
  light: "icons/equipment/chest/breastplate-leather-brown-belted.webp",
  MA: "icons/equipment/chest/breastplate-cuirass-steel-grey.webp",
  medium: "icons/equipment/chest/breastplate-cuirass-steel-grey.webp",
  HA: "icons/equipment/chest/breastplate-layered-steel.webp",
  heavy: "icons/equipment/chest/breastplate-layered-steel.webp",
  S: "icons/equipment/shield/heater-wooden-boss-brown.webp",
  shield: "icons/equipment/shield/heater-wooden-boss-brown.webp",
});

/**
 * Bilingual armor name fallback rules for magic/zh-only armors (`+1 板甲`, `Mithral Chain Shirt`, `Sentinel Shield`).
 * @type {readonly { re: RegExp, img: string }[]}
 */
export const ARMOR_KEYWORD_RULES = Object.freeze([
  { re: /\bstudded\s*leather\b|镶钉皮甲/i, img: "icons/equipment/chest/breastplate-layered-leather-studded-brown.webp" },
  { re: /\bpadded\b|布甲|棉甲/i, img: "icons/equipment/chest/breastplate-quilted-brown.webp" },
  { re: /\bleather\b|皮甲/i, img: "icons/equipment/chest/breastplate-leather-brown-belted.webp" },
  { re: /\bhide\b|兽皮甲/i, img: "icons/equipment/chest/vest-cloth-tattered-tan.webp" },
  { re: /\bchain\s*shirt\b|链甲衫/i, img: "icons/equipment/chest/breastplate-scale-grey.webp" },
  { re: /\bscale\s*mail\b|鳞甲/i, img: "icons/equipment/chest/breastplate-metal-scaled-grey.webp" },
  { re: /\bhack\s*plate\b|\bhalf[- ]?plate\b|半身板甲/i, img: "icons/equipment/chest/breastplate-banded-steel-grey.webp" },
  { re: /\bbreastplate\b|胸甲/i, img: "icons/equipment/chest/breastplate-cuirass-steel-grey.webp" },
  { re: /\bring\s*mail\b|环甲/i, img: "icons/equipment/chest/breastplate-rivited-red.webp" },
  { re: /\bchain\s*mail\b|链甲|锁子甲/i, img: "icons/commodities/metal/mail-chain-steel.webp" },
  { re: /\bsplint\b|条板甲/i, img: "icons/equipment/chest/breastplate-layered-steel-grey.webp" },
  { re: /\bplate\b|板甲|全身甲/i, img: "icons/equipment/chest/breastplate-sculpted-grey.webp" },
  { re: /\bbuckler\b|小圆盾/i, img: "icons/equipment/shield/buckler-boss-iron-wood-brown.webp" },
  { re: /\bshield\b|盾牌|盾/i, img: "icons/equipment/shield/heater-wooden-boss-brown.webp" },
]);

/**
 * All 36 `TOOL_INFO_MAP` IDs mapped to verified `icons/tools/...` and `icons/sundries/...` paths.
 * @type {Readonly<Record<string, string>>}
 */
export const TOOL_BASE_ICON_MAP = Object.freeze({
  alchemist: "icons/tools/laboratory/alembic-glass-ball-blue.webp",
  brewer: "icons/containers/barrels/barrel-hogshead-cask-oak-brown.webp",
  calligrapher: "icons/tools/scribal/ink-quill-red.webp",
  carpenter: "icons/tools/hand/saw-steel-grey.webp",
  cartographer: "icons/tools/navigation/map-marked-brown.webp",
  cobbler: "icons/tools/hand/hammer-cobbler-steel.webp",
  cook: "icons/tools/cooking/pot-camping-iron-black.webp",
  glassblower: "icons/commodities/materials/glass-orb-blue-gold.webp",
  jeweler: "icons/tools/scribal/magnifying-glass.webp",
  leatherworker: "icons/tools/hand/awl-steel-brown.webp",
  mason: "icons/tools/hand/hammer-mason-white-grey.webp",
  painter: "icons/tools/hand/brush-paint-brown-tan.webp",
  potter: "icons/commodities/materials/pottery-jug.webp",
  smith: "icons/tools/smithing/anvil.webp",
  tinker: "icons/tools/hand/wrench-steel-grey.webp",
  weaver: "icons/tools/hand/spinning-wheel-brown.webp",
  woodcarver: "icons/tools/hand/chisel-steel-brown.webp",
  disg: "icons/equipment/head/mask-carved-wood-brown.webp",
  forg: "icons/sundries/documents/document-sealed-red-tan.webp",
  herb: "icons/tools/laboratory/mortar-powder-green.webp",
  navg: "icons/tools/navigation/sextant-brass-brown.webp",
  pois: "icons/consumables/potions/potion-bottle-skull-label-poison-teal.webp",
  thief: "icons/tools/hand/lockpicks-steel-grey.webp",
  dice: "icons/sundries/gaming/dice-runed-brown.webp",
  chess: "icons/sundries/gaming/chess-knight-white.webp",
  card: "icons/sundries/gaming/playing-cards-brown.webp",
  bagpipes: "icons/tools/instruments/pipe-flue-tan.webp",
  drum: "icons/tools/instruments/drum-brown-red.webp",
  dulcimer: "icons/tools/instruments/chimes-wood-brown.webp",
  flute: "icons/tools/instruments/flute-simple-wood.webp",
  horn: "icons/tools/instruments/horn-flared-wood.webp",
  lute: "icons/tools/instruments/lute-gold-brown.webp",
  lyre: "icons/tools/instruments/harp-lap-brown.webp",
  panflute: "icons/tools/instruments/pipe-flute-yellow.webp",
  shawm: "icons/tools/instruments/pipe-flute-brown.webp",
  viol: "icons/tools/instruments/harp-red.webp",
});

/**
 * Chinese tool keyword fallbacks for `zh-only` tools.
 * @type {readonly { re: RegExp, toolId: string }[]}
 */
const ZH_TOOL_KEYWORD_RULES = Object.freeze([
  { re: /盗贼工具|撬锁/, toolId: "thief" },
  { re: /炼金/, toolId: "alchemist" },
  { re: /酿酒/, toolId: "brewer" },
  { re: /书法/, toolId: "calligrapher" },
  { re: /木匠/, toolId: "carpenter" },
  { re: /制图/, toolId: "cartographer" },
  { re: /鞋匠/, toolId: "cobbler" },
  { re: /厨师|炊具/, toolId: "cook" },
  { re: /玻璃匠/, toolId: "glassblower" },
  { re: /珠宝匠/, toolId: "jeweler" },
  { re: /皮匠/, toolId: "leatherworker" },
  { re: /石匠/, toolId: "mason" },
  { re: /画家/, toolId: "painter" },
  { re: /陶匠/, toolId: "potter" },
  { re: /铁匠|锻造/, toolId: "smith" },
  { re: /修补匠/, toolId: "tinker" },
  { re: /织布/, toolId: "weaver" },
  { re: /木雕/, toolId: "woodcarver" },
  { re: /易容/, toolId: "disg" },
  { re: /伪造/, toolId: "forg" },
  { re: /草药/, toolId: "herb" },
  { re: /领航|航海/, toolId: "navg" },
  { re: /毒师/, toolId: "pois" },
  { re: /骰子/, toolId: "dice" },
  { re: /龙棋|棋/, toolId: "chess" },
  { re: /纸牌|牌组/, toolId: "card" },
  { re: /风笛/, toolId: "bagpipes" },
  { re: /鼓/, toolId: "drum" },
  { re: /扬琴/, toolId: "dulcimer" },
  { re: /排箫/, toolId: "panflute" },
  { re: /唢呐|肖姆管/, toolId: "shawm" },
  { re: /长笛|笛/, toolId: "flute" },
  { re: /号角/, toolId: "horn" },
  { re: /鲁特琴|琵琶/, toolId: "lute" },
  { re: /里拉琴|竖琴/, toolId: "lyre" },
  { re: /提琴/, toolId: "viol" },
]);

/**
 * Ammunition subtypes -> distinct verified `icons/weapons/ammunition/...` paths.
 * @type {Readonly<Record<string, string>>}
 */
export const AMMO_SUBTYPE_ICON_MAP = Object.freeze({
  arrow: "icons/weapons/ammunition/arrow-head-war-flight.webp",
  crossbowBolt: "icons/weapons/ammunition/arrows-bodkin-yellow-red.webp",
  slingBullet: "icons/weapons/ammunition/shot-round-lead.webp",
  firearmBullet: "icons/weapons/ammunition/bullets-cartridge-shell-gray.webp",
  blowgunNeedle: "icons/weapons/ammunition/arrow-simple-brown.webp",
});

/**
 * Named consumable icon constants (potions, poisons, scrolls, flasks, food, drinks, explosives).
 * @type {Readonly<Record<string, string>>}
 */
export const CONSUMABLE_ICON_MAP = Object.freeze({
  healingPotion: "icons/consumables/potions/potion-tube-corked-glowing-red.webp",
  potion: "icons/consumables/potions/bottle-round-corked-blue.webp",
  poison: "icons/consumables/potions/bottle-conical-corked-labeled-skull-poison-green.webp",
  antitoxin: "icons/consumables/potions/vial-cork-green.webp",
  holyWater: "icons/consumables/potions/flask-corked-blue-glow.webp",
  acidVial: "icons/consumables/potions/bottle-conical-fumes-green.webp",
  alchemistsFire: "icons/consumables/potions/flask-corked-red-glow.webp",
  oilFlask: "icons/consumables/potions/bottle-pear-corked-pink.webp",
  scroll: "icons/sundries/scrolls/scroll-bound-gold-brown.webp",
  wand: "icons/weapons/wands/wand-gem-blue.webp",
  explosive: "icons/weapons/thrown/bomb-fuse-black.webp",
  drink: "icons/consumables/drinks/alcohol-beer-mug-yellow.webp",
  food: "icons/consumables/food/plate-steak-grilled-brown-green.webp",
});

/**
 * Bilingual slot & item-kind rules for wondrous items, adventuring gear, containers, and treasure.
 * Ordered from most specific (`broom`, `ioun`, `quiver`, `goggles`) to broad (`stone`, `bag`, `ring`).
 * @type {readonly { re: RegExp, img: string }[]}
 */
export const WONDROUS_AND_GEAR_KEYWORD_RULES = Object.freeze([
  { re: /\bquiver\b|箭袋/i, img: "icons/containers/ammunition/arrows-quiver-brown.webp" },
  { re: /\b(?:flying\s+carpet|carpet|rug)\b|飞毯|魔毯|地毯/i, img: "icons/commodities/cloth/cloth-patterned-orange.webp" },
  { re: /\bbroom\b|扫帚/i, img: "icons/weapons/staves/broom-yellow-purple.webp" },
  { re: /\b(?:goggles|lenses|spectacles|eyes\s+of|monocle)\b|护目镜|透镜|眼镜|单片镜|鹰眼|夜视镜/i, img: "icons/equipment/head/goggles-leather-tan.webp" },
  { re: /\bmask\b|面具|假面/i, img: "icons/commodities/treasure/mask-jeweled-gold.webp" },
  { re: /\btattoo\b|纹身|刺青/i, img: "icons/magic/symbols/rune-sigil-red-orange.webp" },
  { re: /\bioun\b|艾恩石/i, img: "icons/commodities/gems/gem-faceted-diamond-pink-gold.webp" },
  { re: /\b(?:figurine|statuette|idol)\b|雕像|小雕像|神像/i, img: "icons/commodities/treasure/figurine-owl.webp" },
  { re: /\b(?:feather|plume)\b|羽毛|翎羽/i, img: "icons/commodities/materials/feather-blue-glowing.webp" },
  { re: /\b(?:cloak|cape|mantle)\b|披风|斗篷/i, img: "icons/equipment/back/cloak-collared-blue-gold.webp" },
  { re: /\b(?:boots|shoes|slippers|sandals|greaves)\b|靴|鞋|便鞋|凉鞋|护胫/i, img: "icons/equipment/feet/boots-collared-leather-brown.webp" },
  { re: /\b(?:bracers|bracer|bracelet|wrist)\b|护腕|手镯|腕饰/i, img: "icons/equipment/wrist/bracer-ornate-gold-purple.webp" },
  { re: /\b(?:gloves|glove|gauntlets|gauntlet)\b|手套|护手/i, img: "icons/equipment/hand/gauntlet-armored-steel-grey.webp" },
  { re: /\b(?:crown|circlet|diadem|tiara)\b|王冠|头环|冠冕|皇冠/i, img: "icons/equipment/head/crown-gold-blue.webp" },
  { re: /\b(?:hat|cap|hood|cowl)\b|帽|兜帽/i, img: "icons/equipment/head/hat-pointed-buckle-leather-purple.webp" },
  { re: /\b(?:helm|helmet|greathelm)\b|头盔|巨盔|战盔/i, img: "icons/equipment/head/helm-barbute-steel.webp" },
  { re: /\b(?:brooch|talisman|medallion|badge|insignia)\b|胸针|护身符|徽章|纹章/i, img: "icons/commodities/treasure/brooch-gold-ruby.webp" },
  { re: /\b(?:amulet|necklace|periapt|pendant|collar|scarab|choker|torc)\b|护符|项链|挂坠|吊坠|项圈|圣甲虫/i, img: "icons/equipment/neck/amulet-round-gold-blue.webp" },
  { re: /\b(?:belt|girdle|sash)\b|腰带|束带/i, img: "icons/equipment/waist/belt-buckle-gold.webp" },
  { re: /\b(?:robe|robes|clothes|vestments|garb|tunic|coat|armor\s+of)\b|长袍|法袍|服装|衣裳|祭服|外套/i, img: "icons/equipment/chest/robe-layered-blue.webp" },
  { re: /\b(?:ring|signet)\b|戒指|指环|印戒/i, img: "icons/equipment/finger/ring-cabochon-gold-red.webp" },
  { re: /\bstaff\b|法杖/i, img: "icons/weapons/staves/staff-ornate-gold-jeweled.webp" },
  { re: /\b(?:rod|scepter|sceptre)\b|权杖|节杖|魔棒/i, img: "icons/commodities/treasure/sceptre-jeweled-gold.webp" },
  { re: /\bwand\b|魔杖/i, img: "icons/weapons/wands/wand-star-gold.webp" },
  { re: /\b(?:orb|crystal|prism|sphere)\b|宝珠|水晶|棱镜|法球/i, img: "icons/commodities/materials/glass-orb-blue-gold.webp" },
  { re: /\b(?:tome|grimoire|manual|book|codex|libram|spellbook|atlas|journal)\b|魔典|法术书|手册|典籍|书/i, img: "icons/sundries/books/book-embossed-jewel-gold-purple.webp" },
  { re: /\b(?:chest|trunk|coffer|box|crate|casket)\b|宝箱|木箱|箱|匣/i, img: "icons/containers/chest/chest-reinforced-steel-tan.webp" },
  { re: /\b(?:barrel|cask|keg)\b|木桶|酒桶|桶/i, img: "icons/containers/barrels/barrel-oak-steel-brown.webp" },
  { re: /\b(?:bag|pouch|backpack|sack|satchel|haversack|pack)\b|次元袋|袋|背包|行囊|囊|钱袋/i, img: "icons/containers/bags/pack-leather-gold-brown.webp" },
  { re: /\b(?:lantern|lamp|censer|brazier)\b|提灯|油灯|神灯|香炉|火盆/i, img: "icons/sundries/lights/lantern-iron-lit-yellow.webp" },
  { re: /\btorch\b|火把/i, img: "icons/sundries/lights/torch-brown-lit.webp" },
  { re: /\bcandle\b|蜡烛/i, img: "icons/sundries/lights/candle-lit-yellow.webp" },
  { re: /\bpearl\b|珍珠/i, img: "icons/commodities/gems/pearl-natural.webp" },
  { re: /\b(?:gem|diamond|ruby|sapphire|emerald|opal|topaz|amethyst|jade|jewel)\b|宝石|钻石|红宝石|蓝宝石|绿宝石|翡翠|紫水晶|黄玉/i, img: "icons/commodities/gems/gem-faceted-radiant-red.webp" },
  { re: /\b(?:coin|coins|gold\s+piece|silver\s+piece|platinum|copper\s+piece|currency)\b|金币|银币|铜币|铂金币|钱币/i, img: "icons/commodities/currency/coins-plain-pouch-gold.webp" },
  { re: /\bkey\b|钥匙/i, img: "icons/sundries/misc/key-gold.webp" },
  { re: /\bmirror\b|镜/i, img: "icons/sundries/survival/mirror-plain.webp" },
  { re: /\b(?:rope|cord|twine|lasso)\b|绳索|绳|套索/i, img: "icons/sundries/survival/rope-coiled-tan.webp" },
  { re: /\b(?:chain|chains|manacles|shackles)\b|锁链|铁链|镣铐/i, img: "icons/sundries/survival/cuffs-shackles-steel.webp" },
  { re: /\b(?:deck|cards|tarokka)\b|万象无常牌|牌组|卡牌/i, img: "icons/sundries/gaming/playing-cards-black.webp" },
  { re: /\b(?:horn|bugle)\b|号角/i, img: "icons/tools/instruments/horn-flared-wood.webp" },
  { re: /\b(?:spyglass|telescope)\b|望远镜|单筒镜/i, img: "icons/tools/navigation/spyglass-telescope-brass.webp" },
  { re: /\b(?:compass)\b|罗盘|指南针/i, img: "icons/tools/navigation/compass-brass-blue-red.webp" },
  { re: /\b(?:hourglass)\b|沙漏/i, img: "icons/tools/navigation/hourglass-yellow.webp" },
  { re: /\b(?:bedroll|blanket|tent)\b|铺盖|睡袋|毛毯|帐篷/i, img: "icons/sundries/survival/bedroll-brown.webp" },
  { re: /\bwaterskin\b|水袋/i, img: "icons/sundries/survival/waterskin-leather-brown.webp" },
  { re: /\b(?:crowbar|grappling\s+hook|piton)\b|撬棍|抓钩|岩钉/i, img: "icons/sundries/survival/climbing-anchor-steel-grey.webp" },
  { re: /\b(?:caltrops|ball\s+bearings|hunting\s+trap)\b|铁蒺藜|滚珠|捕兽夹/i, img: "icons/environment/traps/trap-jaw-steel.webp" },
  { re: /\b(?:healer'?s\s+kit)\b|医疗包/i, img: "icons/consumables/potions/potion-bottle-labeled-medicine-capped-red-black.webp" },
  { re: /\b(?:ingot|bar\s+of)\b|金属锭|金锭|银锭|铁锭/i, img: "icons/commodities/metal/ingot-stamped-gold.webp" },
  { re: /\b(?:stone|pebble)\b|魔石|石头|鹅卵石/i, img: "icons/commodities/stone/stone-meterorite-glowing-yellow.webp" },
]);

/**
 * Match the first rule in `rules` whose regex matches `text`.
 * @param {string} text
 * @param {readonly { re: RegExp, img: string }[]} rules
 * @returns {string | null}
 */
function matchFirstIconRule(text, rules) {
  if (!text) return null;
  for (const rule of rules) {
    if (rule.re.test(text)) return rule.img;
  }
  return null;
}

/**
 * Resolve a weapon icon from `baseItem` slug or bilingual weapon name keywords.
 * @param {{
 *   baseItem?: string | null,
 *   englishName?: string | null,
 *   chineseName?: string | null,
 *   isRangedWeapon?: boolean,
 * }} params
 * @returns {string}
 */
export function resolveWeaponDefaultIcon({
  baseItem = null,
  englishName = null,
  chineseName = null,
  isRangedWeapon = false,
} = {}) {
  const candidates = [baseItem, englishName];
  for (const raw of candidates) {
    if (typeof raw !== "string" || !raw.trim()) continue;
    const slug = buildAsciiIdentifier(raw.split("|")[0]);
    if (slug && WEAPON_BASE_ICON_MAP[slug]) {
      return WEAPON_BASE_ICON_MAP[slug];
    }
  }

  const combined = `${baseItem ?? ""} ${englishName ?? ""} ${chineseName ?? ""}`.trim();
  const byKeyword = matchFirstIconRule(combined, WEAPON_KEYWORD_RULES);
  if (byKeyword) return byKeyword;

  return isRangedWeapon ? DEFAULT_RANGED_IMG : DEFAULT_WEAPON_IMG;
}

/**
 * Resolve default core icon for any 5etools `item` (`curated` > `weapon/armor/tool/consumable/wondrous heuristic` > `DEFAULT_*_IMG`).
 * Retires `selectDefaultItemIcon` in `item-converter.mjs`.
 * @param {{
 *   docType: Dnd5eGenericItemDocumentData["type"] | string,
 *   typeCode?: string,
 *   baseItem?: string | null,
 *   subtype?: string | null,
 *   isRangedWeapon?: boolean,
 *   isPoison?: boolean,
 *   englishName?: string | null,
 *   chineseName?: string | null,
 *   rawBaseItem?: unknown,
 * }} params
 * @returns {string}
 */
export function resolveItemDefaultIcon({
  docType,
  typeCode = "",
  baseItem = null,
  subtype = null,
  isRangedWeapon = false,
  isPoison = false,
  englishName = null,
  chineseName = null,
  rawBaseItem = null,
}) {
  const curated = lookupCuratedCoreIcon("item", englishName, chineseName);
  if (curated) return curated;

  const upperCode = String(typeCode ?? "").trim().toUpperCase();
  const rawBaseStr = typeof rawBaseItem === "string" ? rawBaseItem.split("|")[0]?.trim() ?? "" : "";
  const effectiveBase = baseItem || rawBaseStr || null;
  const combinedText = `${effectiveBase ?? ""} ${englishName ?? ""} ${chineseName ?? ""}`.trim();

  // 1. Weapons
  if (docType === "weapon" || upperCode === "M" || upperCode === "R") {
    return resolveWeaponDefaultIcon({
      baseItem: effectiveBase,
      englishName,
      chineseName,
      isRangedWeapon,
    });
  }

  // 2. Armor & Shields
  if (upperCode === "LA" || upperCode === "MA" || upperCode === "HA" || upperCode === "S") {
    for (const candidate of [effectiveBase, englishName]) {
      if (typeof candidate !== "string" || !candidate.trim()) continue;
      const slug = buildAsciiIdentifier(candidate.replace(/\barmou?r\b/i, "").trim()) || buildAsciiIdentifier(candidate);
      if (slug && ARMOR_BASE_ICON_MAP[slug]) {
        return ARMOR_BASE_ICON_MAP[slug];
      }
    }
    const byArmorKeyword = matchFirstIconRule(combinedText, ARMOR_KEYWORD_RULES);
    if (byArmorKeyword) return byArmorKeyword;
    return ARMOR_TYPE_FALLBACK_ICON_MAP[upperCode] ?? DEFAULT_EQUIPMENT_IMG;
  }

  // 3. Tools, Musical Instruments & Gaming Sets
  if (docType === "tool" || upperCode === "AT" || upperCode === "INS" || upperCode === "GS" || upperCode === "T") {
    const toolId = (effectiveBase && TOOL_BASE_ICON_MAP[effectiveBase] ? effectiveBase : "")
      || resolveToolInfo(englishName ?? effectiveBase ?? "")?.id
      || "";
    if (toolId && TOOL_BASE_ICON_MAP[toolId]) {
      return TOOL_BASE_ICON_MAP[toolId];
    }
    for (const zhRule of ZH_TOOL_KEYWORD_RULES) {
      if (zhRule.re.test(combinedText) && TOOL_BASE_ICON_MAP[zhRule.toolId]) {
        return TOOL_BASE_ICON_MAP[zhRule.toolId];
      }
    }
    if (upperCode === "INS") return TOOL_BASE_ICON_MAP.lute;
    if (upperCode === "GS") return TOOL_BASE_ICON_MAP.dice;
    return DEFAULT_TOOL_IMG;
  }

  // 4. Ammunition
  if (upperCode === "A" || upperCode === "AF" || (docType === "consumable" && subtype && subtype in AMMO_SUBTYPE_ICON_MAP)) {
    if (subtype && AMMO_SUBTYPE_ICON_MAP[subtype]) {
      return AMMO_SUBTYPE_ICON_MAP[subtype];
    }
    if (upperCode === "AF" || /firearm|弹丸|枪弹|火器弹药/i.test(combinedText)) return AMMO_SUBTYPE_ICON_MAP.firearmBullet;
    if (/\bbolt\b|弩矢/i.test(combinedText)) return AMMO_SUBTYPE_ICON_MAP.crossbowBolt;
    if (/\bsling\b|投石索弹丸|石弹/i.test(combinedText)) return AMMO_SUBTYPE_ICON_MAP.slingBullet;
    if (/\bneedle\b|吹矢/i.test(combinedText)) return AMMO_SUBTYPE_ICON_MAP.blowgunNeedle;
    return AMMO_SUBTYPE_ICON_MAP.arrow;
  }

  // 5. Consumables (poisons, antitoxin, potions, flasks, scrolls, wands, explosives, drinks, food)
  if (isPoison) {
    return CONSUMABLE_ICON_MAP.poison;
  }
  if (/\bantitoxin\b|抗毒剂|解毒剂/i.test(combinedText)) {
    return CONSUMABLE_ICON_MAP.antitoxin;
  }
  if (upperCode === "SC" || (docType === "consumable" && /\bscroll\b|卷轴/i.test(combinedText))) {
    return CONSUMABLE_ICON_MAP.scroll;
  }
  if (upperCode === "WD") {
    return CONSUMABLE_ICON_MAP.wand;
  }
  if (upperCode === "EXP" || /\b(?:bomb|grenade|dynamite|gunpowder|smokepowder)\b|炸弹|手雷|雷管|火药|烟粉/i.test(combinedText)) {
    return CONSUMABLE_ICON_MAP.explosive;
  }
  if (upperCode === "P" || (docType === "consumable" && /\b(?:potion|elixir|philter|draught)\b|药水|灵药|魔药|药剂/i.test(combinedText))) {
    if (/\b(?:healing|vitality|rejuvenation)\b|治疗|疗伤|回春|生命/i.test(combinedText)) {
      return CONSUMABLE_ICON_MAP.healingPotion;
    }
    if (/\b(?:poison|venom)\b|毒/i.test(combinedText)) {
      return CONSUMABLE_ICON_MAP.poison;
    }
    return CONSUMABLE_ICON_MAP.potion;
  }
  if (/\bholy\s+water\b|圣水/i.test(combinedText)) return CONSUMABLE_ICON_MAP.holyWater;
  if (/\balchemist'?s\s+fire\b|炼金火|炽火胶/i.test(combinedText)) return CONSUMABLE_ICON_MAP.alchemistsFire;
  if (/\bvial\s+of\s+acid\b|\bacid\s*\(vial\)|\bacid\b|强酸瓶|强酸/i.test(combinedText) && (docType === "consumable" || docType === "loot")) {
    return CONSUMABLE_ICON_MAP.acidVial;
  }
  if (/\b(?:oil|flask)\b|油瓶|烧瓶|灯油|滑油/i.test(combinedText) && (docType === "consumable" || docType === "loot" || docType === "equipment")) {
    return CONSUMABLE_ICON_MAP.oilFlask;
  }
  if (/\b(?:ale|beer|wine|mead|liquor|spirits|tea)\b|麦酒|啤酒|葡萄酒|蜜酒|烈酒|美酒/i.test(combinedText)) {
    return CONSUMABLE_ICON_MAP.drink;
  }
  if (upperCode === "FD" || (docType === "consumable" && /\b(?:ration|rations|food|bread|cheese|meat|berry|berries|feast)\b|口粮|干粮|食物|面包|奶酪|浆果|神莓/i.test(combinedText))) {
    return CONSUMABLE_ICON_MAP.food;
  }

  // 6. Explicit type codes for Rings, Rods, Spellcasting Foci
  if (upperCode === "RG") return "icons/equipment/finger/ring-cabochon-gold-red.webp";
  if (upperCode === "RD") return "icons/commodities/treasure/sceptre-jeweled-gold.webp";

  // 7. Wondrous Items, Wearable Slots, Containers, Adventuring Gear & Treasure
  const bySlotOrGear = matchFirstIconRule(combinedText, WONDROUS_AND_GEAR_KEYWORD_RULES);
  if (bySlotOrGear) return bySlotOrGear;

  if (upperCode === "SCF") return "icons/commodities/materials/glass-orb-blue-gold.webp";
  if (docType === "container") return "icons/containers/bags/pack-leather-gold-brown.webp";
  if (docType === "equipment") return DEFAULT_EQUIPMENT_IMG;
  if (docType === "consumable") return DEFAULT_CONSUMABLE_IMG;
  if (docType === "tool") return DEFAULT_TOOL_IMG;
  return DEFAULT_LOOT_IMG;
}

/**
 * Official 12 SRD classes + common homebrew classes -> verified core icons.
 * @type {Readonly<Record<string, string>>}
 */
export const CLASS_ICON_MAP = Object.freeze({
  barbarian: "systems/dnd5e/icons/classes/barbarian.webp",
  bard: "systems/dnd5e/icons/classes/bard.webp",
  cleric: "systems/dnd5e/icons/classes/cleric.webp",
  druid: "systems/dnd5e/icons/classes/druid.webp",
  fighter: "systems/dnd5e/icons/classes/fighter.webp",
  monk: "systems/dnd5e/icons/classes/monk.webp",
  paladin: "systems/dnd5e/icons/classes/paladin.webp",
  ranger: "systems/dnd5e/icons/classes/ranger.webp",
  rogue: "systems/dnd5e/icons/classes/rogue.webp",
  sorcerer: "systems/dnd5e/icons/classes/sorcerer.webp",
  warlock: "systems/dnd5e/icons/classes/warlock.webp",
  wizard: "systems/dnd5e/icons/classes/wizard.webp",
  artificer: "icons/tools/smithing/anvil.webp",
  inventor: "icons/tools/smithing/anvil.webp",
  "blood-hunter": "icons/skills/wounds/blood-drip-droplet-red.webp",
  bloodhunter: "icons/skills/wounds/blood-drip-droplet-red.webp",
  pugilist: "icons/skills/melee/unarmed-punch-fist-yellow-red.webp",
  psion: "icons/magic/perception/third-eye-blue-red.webp",
  mystic: "icons/magic/perception/third-eye-blue-red.webp",
  illrigger: "icons/magic/death/weapon-sword-skull-purple.webp",
  gunslinger: "icons/weapons/guns/gun-pistol-flintlock.webp",
  warlord: "icons/sundries/flags/banner-sword-blue.webp",
  shaman: "icons/commodities/treasure/totem-wooden-glowing-green.webp",
  witch: "icons/commodities/treasure/totem-wooden-glowing-green.webp",
  magus: "icons/skills/melee/sword-engraved-glow-purple.webp",
  swordmage: "icons/skills/melee/sword-engraved-glow-purple.webp",
});

/**
 * Chinese class names -> canonical `CLASS_ICON_MAP` keys.
 * @type {Readonly<Record<string, string>>}
 */
const ZH_CLASS_ICON_KEY_MAP = Object.freeze({
  "野蛮人": "barbarian",
  "吟游诗人": "bard",
  "牧师": "cleric",
  "德鲁伊": "druid",
  "战士": "fighter",
  "武僧": "monk",
  "圣武士": "paladin",
  "游侠": "ranger",
  "游荡者": "rogue",
  "术士": "sorcerer",
  "邪术师": "warlock",
  "法师": "wizard",
  "奇械师": "artificer",
  "发明家": "inventor",
  "血猎人": "blood-hunter",
  "拳斗士": "pugilist",
  "灵能使": "psion",
  "枪手": "gunslinger",
  "督军": "warlord",
  "萨满": "shaman",
  "女巫": "witch",
  "魔战士": "magus",
  "剑法师": "swordmage",
});

/**
 * Official 12 SRD subclasses in `systems/dnd5e/icons/classes/*.webp`.
 * @type {readonly { re: RegExp, img: string }[]}
 */
export const SRD_SUBCLASS_ICON_RULES = Object.freeze([
  { re: /\bberserker\b|狂战士/i, img: "systems/dnd5e/icons/classes/berserker.webp" },
  { re: /\bchampion\b|^勇士$/i, img: "systems/dnd5e/icons/classes/champion.webp" },
  { re: /\bdevotion\b|奉献/i, img: "systems/dnd5e/icons/classes/devotion.webp" },
  { re: /\bdraconic\b|龙族血脉|龙脉/i, img: "systems/dnd5e/icons/classes/draconic.webp" },
  { re: /\b(?:evoker|evocation)\b|塑能/i, img: "systems/dnd5e/icons/classes/evoker.webp" },
  { re: /\bfiend\b|邪魔/i, img: "systems/dnd5e/icons/classes/fiend.webp" },
  { re: /\bhunter\b|^猎人$/i, img: "systems/dnd5e/icons/classes/hunter.webp" },
  { re: /\b(?:circle\s+of\s+the\s+land|^land$)\b|大地结社|^大地$/i, img: "systems/dnd5e/icons/classes/land.webp" },
  { re: /\b(?:life\s+domain|^life$)\b|生命领域|^生命$/i, img: "systems/dnd5e/icons/classes/life.webp" },
  { re: /\b(?:college\s+of\s+lore|^lore$)\b|逸闻学院|^逸闻$/i, img: "systems/dnd5e/icons/classes/lore.webp" },
  { re: /\bopen[- ]hand\b|散打/i, img: "systems/dnd5e/icons/classes/open-hand.webp" },
  { re: /\bthief\b|^盗贼$/i, img: "systems/dnd5e/icons/classes/thief.webp" },
]);

/**
 * Resolve default core icon for a `class` document.
 * @param {{
 *   identifier?: string | null,
 *   englishName?: string | null,
 *   chineseName?: string | null,
 * }} params
 * @returns {string}
 */
export function resolveClassDefaultIcon({ identifier = null, englishName = null, chineseName = null } = {}) {
  const curated = lookupCuratedCoreIcon("class", englishName, chineseName);
  if (curated) return curated;

  for (const raw of [identifier, englishName]) {
    const slug = buildAsciiIdentifier(raw);
    if (slug && CLASS_ICON_MAP[slug]) return CLASS_ICON_MAP[slug];
  }
  const zhTrimmed = typeof chineseName === "string" ? chineseName.trim() : "";
  if (zhTrimmed && ZH_CLASS_ICON_KEY_MAP[zhTrimmed]) {
    return CLASS_ICON_MAP[ZH_CLASS_ICON_KEY_MAP[zhTrimmed]];
  }
  return DEFAULT_CLASS_IMG;
}

/**
 * Resolve default core icon for a `subclass` document (`SRD subclass` / `curated` > `parent class icon` > `DEFAULT_SUBCLASS_IMG`).
 * @param {{
 *   identifier?: string | null,
 *   shortName?: string | null,
 *   classIdentifier?: string | null,
 *   className?: string | null,
 *   englishName?: string | null,
 *   chineseName?: string | null,
 * }} params
 * @returns {string}
 */
export function resolveSubclassDefaultIcon({
  identifier = null,
  shortName = null,
  classIdentifier = null,
  className = null,
  englishName = null,
  chineseName = null,
} = {}) {
  // Check official 12 SRD subclass emblems first when unambiguously matched
  for (const candidate of [shortName, englishName, identifier, chineseName]) {
    if (typeof candidate !== "string" || !candidate.trim()) continue;
    const srdMatch = matchFirstIconRule(candidate.trim(), SRD_SUBCLASS_ICON_RULES);
    if (srdMatch) return srdMatch;
  }

  const curated = lookupCuratedCoreIcon("subclass", englishName ?? shortName, chineseName);
  if (curated) return curated;

  const parentIcon = resolveClassDefaultIcon({
    identifier: classIdentifier,
    englishName: className,
    chineseName: className,
  });
  if (parentIcon !== DEFAULT_CLASS_IMG) {
    return parentIcon;
  }

  return DEFAULT_SUBCLASS_IMG;
}

/**
 * Species / Race rules covering all 14 `systems/dnd5e/icons/species/*.webp` assets plus common D&D 5e races.
 * @type {readonly { re: RegExp, img: string }[]}
 */
export const SPECIES_ICON_RULES = Object.freeze([
  { re: /\bdragonborn\b|龙裔/i, img: "systems/dnd5e/icons/species/dragonborn.webp" },
  { re: /\b(?:drow|dark\s+elf)\b|卓尔|黑暗精灵/i, img: "systems/dnd5e/icons/species/drow.webp" },
  { re: /\b(?:wood\s+elf|elf-wood)\b|木精灵/i, img: "systems/dnd5e/icons/species/elf-wood.webp" },
  { re: /\b(?:sea\s+elf|triton|locathah|grung)\b|海精灵|崔顿|鱼人|蛙人/i, img: "icons/creatures/fish/fish-man-eye-green.webp" },
  { re: /\b(?:high\s+elf|elf-high|half-elf|eladrin|astral\s+elf|shadar-kai|elf)\b|高等精灵|半精灵|雅灵|星界精灵|影灵|精灵/i, img: "systems/dnd5e/icons/species/elf-high.webp" },
  { re: /\b(?:dwarf|duergar)\b|矮人|灰矮人/i, img: "systems/dnd5e/icons/species/dwarf.webp" },
  { re: /\b(?:forest\s+gnome|gnome-forest)\b|森林侏儒/i, img: "systems/dnd5e/icons/species/gnome-forest.webp" },
  { re: /\b(?:autognome|warforged)\b|自动侏儒|机关人|战俑/i, img: "icons/creatures/magical/construct-iron-stomping-yellow.webp" },
  { re: /\b(?:rock\s+gnome|gnome-rock|deep\s+gnome|svirfneblin|gnome)\b|岩侏儒|地底侏儒|侏儒/i, img: "systems/dnd5e/icons/species/gnome-rock.webp" },
  { re: /\bgoliath\b|歌利亚/i, img: "systems/dnd5e/icons/species/goliath.webp" },
  { re: /\bhalfling\b|半身人/i, img: "systems/dnd5e/icons/species/halfling.webp" },
  { re: /\bhuman\b|人类/i, img: "systems/dnd5e/icons/species/human.webp" },
  { re: /\b(?:half-orc|orc)\b|半兽人|兽人/i, img: "systems/dnd5e/icons/species/orc.webp" },
  { re: /\b(?:abyssal\s+tiefling|tiefling.*abyssal)\b|深渊提夫林/i, img: "systems/dnd5e/icons/species/tiefling-abyssal.webp" },
  { re: /\b(?:chthonic\s+tiefling|tiefling.*chthonic)\b|冥界提夫林/i, img: "systems/dnd5e/icons/species/tiefling-chthonic.webp" },
  { re: /\btiefling\b|提夫林/i, img: "systems/dnd5e/icons/species/tiefling-infernal.webp" },
  { re: /\baasimar\b|阿斯莫/i, img: "icons/magic/holy/angel-winged-humanoid-blue.webp" },
  { re: /\b(?:tabaxi|leonin)\b|猫人|狮人/i, img: "icons/creatures/mammals/humanoid-cat-skulking-teal.webp" },
  { re: /\b(?:kenku|aarakocra|owlin)\b|鸦人|鹰人|枭人/i, img: "icons/creatures/birds/corvid-flying-wings-purple.webp" },
  { re: /\btortle\b|龟人/i, img: "icons/creatures/reptiles/turtle-shell-glowing-green.webp" },
  { re: /\b(?:kobold|lizardfolk|yuan-ti)\b|狗头人|蜥蜴人|蛇人/i, img: "icons/creatures/reptiles/lizard-iguana-green.webp" },
  { re: /\b(?:goblin|hobgoblin|bugbear)\b|大地精|熊地精|地精/i, img: "icons/creatures/unholy/demon-fire-imp.webp" },
  { re: /\b(?:fairy|pixie|satyr|changeling)\b|妖精|仙灵|萨特|千面人/i, img: "icons/creatures/magical/fae-fairy-winged-glowing-green.webp" },
  { re: /\bharengon\b|兔人/i, img: "icons/creatures/mammals/rabbit-movement-glowing-green.webp" },
  { re: /\bgenasi\b|元素裔/i, img: "icons/magic/symbols/elements-air-earth-fire-water.webp" },
  { re: /\bfirbolg\b|费尔伯格/i, img: "icons/creatures/magical/humanoid-giant-forest-blue.webp" },
  { re: /\bshifter\b|化兽者/i, img: "icons/creatures/mammals/humanoid-wolf-dog-blue.webp" },
  { re: /\b(?:gith|githyanki|githzerai|kalashtar)\b|吉斯|卡拉什塔/i, img: "icons/magic/perception/eye-ringed-glow-angry-small-teal.webp" },
  { re: /\bplasmoid\b|质体/i, img: "icons/creatures/slimes/slime-movement-pseudopods-teal.webp" },
  { re: /\bthri-kreen\b|虫人/i, img: "icons/creatures/invertebrates/beetle-stag-yellow-green.webp" },
  { re: /\b(?:minotaur|centaur|loxodon)\b|牛头人|半人马|象人/i, img: "icons/creatures/mammals/bull-horned-blue.webp" },
  { re: /\b(?:dhampir|reborn|hexblood)\b|半吸血鬼|重生者|巫血裔/i, img: "icons/magic/death/mouth-bite-fangs-vampire.webp" },
]);

/**
 * Resolve default core icon for a `race` / `subrace` document.
 * @param {{
 *   englishName?: string | null,
 *   chineseName?: string | null,
 *   raceName?: string | null,
 * }} params
 * @returns {string}
 */
export function resolveRaceDefaultIcon({ englishName = null, chineseName = null, raceName = null } = {}) {
  const curated = lookupCuratedCoreIcon("race", englishName, chineseName);
  if (curated) return curated;

  const combined = `${englishName ?? ""} ${raceName ?? ""} ${chineseName ?? ""}`.trim();
  const bySpecies = matchFirstIconRule(combined, SPECIES_ICON_RULES);
  if (bySpecies) return bySpecies;

  return DEFAULT_RACE_IMG;
}

/**
 * Background rules covering `systems/dnd5e/icons/backgrounds/*.webp` and common background themes.
 * @type {readonly { re: RegExp, img: string }[]}
 */
export const BACKGROUND_ICON_RULES = Object.freeze([
  { re: /\b(?:acolyte|priest|hermit|monastic)\b|侍僧|隐士|祭司|修道/i, img: "systems/dnd5e/icons/backgrounds/acolyte.webp" },
  { re: /\b(?:criminal|charlatan|urchin|wayfarer|spy|smuggler|pirate)\b|罪犯|骗子|流浪儿|漂泊者|密探|走私/i, img: "systems/dnd5e/icons/backgrounds/criminal.webp" },
  { re: /\b(?:sage|scribe|scholar|archaeologist|astrologer|investigator|mage)\b|智者|学者|抄写员|考古|占星|调查员/i, img: "systems/dnd5e/icons/backgrounds/sage.webp" },
  { re: /\b(?:soldier|guard|knight|mercenary|gladiator|marine|veteran)\b|士兵|卫兵|骑士|雇佣兵|角斗士|老兵/i, img: "systems/dnd5e/icons/backgrounds/soldier.webp" },
  { re: /\b(?:artisan|crafter|smith|guild\s+artisan)\b|工匠|行会工匠|铁匠/i, img: "icons/skills/trades/smithing-anvil-silver-red.webp" },
  { re: /\b(?:entertainer|musician|actor|minstrel)\b|艺人|演员|乐师|吟游/i, img: "icons/skills/trades/music-notes-sound-blue.webp" },
  { re: /\b(?:farmer|folk\s+hero|outlander|guide|hunter|forester)\b|农夫|平民英雄|化外之民|向导|猎户/i, img: "icons/skills/trades/farming-sickle-harvest-wheat.webp" },
  { re: /\b(?:merchant|noble|courtier|diplomat|guild\s+member)\b|商人|贵族|廷臣|外交官/i, img: "icons/skills/social/diplomacy-handshake-yellow.webp" },
  { re: /\b(?:sailor|fisher|mariner|shipwright)\b|水手|渔夫|海员|造船匠/i, img: "icons/skills/trades/profession-sailing-ship.webp" },
]);

/**
 * Resolve default core icon for a `background` document.
 * @param {{
 *   englishName?: string | null,
 *   chineseName?: string | null,
 * }} params
 * @returns {string}
 */
export function resolveBackgroundDefaultIcon({ englishName = null, chineseName = null } = {}) {
  const curated = lookupCuratedCoreIcon("background", englishName, chineseName);
  if (curated) return curated;

  const combined = `${englishName ?? ""} ${chineseName ?? ""}`.trim();
  const byBg = matchFirstIconRule(combined, BACKGROUND_ICON_RULES);
  if (byBg) return byBg;

  return DEFAULT_BACKGROUND_IMG;
}

/**
 * Bastion facility order & name rules (`systems/dnd5e/icons/svg/facilities/*.svg`).
 * @type {readonly { re: RegExp, img: string }[]}
 */
export const BASTION_FACILITY_ICON_RULES = Object.freeze([
  { re: /\b(?:craft|smithy|workshop|armory|laboratory)\b|制造|工坊|铁匠铺|军械库|炼金室|实验室/i, img: "systems/dnd5e/icons/svg/facilities/craft.svg" },
  { re: /\b(?:harvest|garden|greenhouse|menagerie)\b|收获|花园|温室|兽栏/i, img: "systems/dnd5e/icons/svg/facilities/harvest.svg" },
  { re: /\b(?:recruit|barracks|war\s+room|guildhall|training\s+area)\b|招募|兵营|作战室|公会大厅|训练场/i, img: "systems/dnd5e/icons/svg/facilities/recruit.svg" },
  { re: /\b(?:research|library|archive|arcane\s+study|scriptorium|observatory|teleportation)\b|研究|图书馆|档案馆|奥术书房|抄写室|天文台|传送法阵/i, img: "systems/dnd5e/icons/svg/facilities/research.svg" },
  { re: /\b(?:trade|storehouse|pub|gaming\s+hall|theater|trophy\s+room)\b|贸易|仓库|酒馆|赌场|剧院|战利品室/i, img: "systems/dnd5e/icons/svg/facilities/trade.svg" },
  { re: /\b(?:empower|sanctuary|sacristy|sanctum|meditation|reliquary)\b|赋能|圣所|圣器室|冥想室|圣物室/i, img: "systems/dnd5e/icons/svg/facilities/empower.svg" },
  { re: /\benlarge\b|扩建/i, img: "systems/dnd5e/icons/svg/facilities/enlarge.svg" },
  { re: /\bbuild\b|建造/i, img: "systems/dnd5e/icons/svg/facilities/build.svg" },
  { re: /\brepair\b|修复/i, img: "systems/dnd5e/icons/svg/facilities/repair.svg" },
  { re: /\bmaintain\b|维护/i, img: "systems/dnd5e/icons/svg/facilities/maintain.svg" },
]);

export const DEFAULT_BASTION_IMG = "systems/dnd5e/icons/svg/items/facility.svg";

/**
 * Class SVG emblems in `systems/dnd5e/icons/svg/*.svg` used for uncurated class/subclass features.
 * @type {Readonly<Record<string, string>>}
 */
export const CLASS_FEATURE_SVG_MAP = Object.freeze({
  barbarian: "systems/dnd5e/icons/svg/barbarian.svg",
  bard: "systems/dnd5e/icons/svg/bard.svg",
  cleric: "systems/dnd5e/icons/svg/cleric.svg",
  druid: "systems/dnd5e/icons/svg/druid.svg",
  fighter: "systems/dnd5e/icons/svg/fighter.svg",
  monk: "systems/dnd5e/icons/svg/monk.svg",
  paladin: "systems/dnd5e/icons/svg/paladin.svg",
  ranger: "systems/dnd5e/icons/svg/ranger.svg",
  rogue: "systems/dnd5e/icons/svg/rogue.svg",
  sorcerer: "systems/dnd5e/icons/svg/sorcerer.svg",
  warlock: "systems/dnd5e/icons/svg/warlock.svg",
  wizard: "systems/dnd5e/icons/svg/wizard.svg",
});

/**
 * Optional feature subtype codes -> verified core icons.
 * @type {Readonly<Record<string, string>>}
 */
export const OPTIONAL_FEATURE_ICON_MAP = Object.freeze({
  EI: "icons/magic/unholy/hand-claw-fire-blue.webp",
  MM: "icons/magic/light/explosion-star-glow-purple.webp",
  MV: "icons/skills/melee/maneuver-greatsword-yellow.webp",
  FS: "icons/skills/melee/weapons-crossed-swords-yellow.webp",
  AI: "icons/magic/symbols/cog-glowing-green.webp",
  RN: "icons/magic/symbols/runes-carved-stone-purple.webp",
  AS: "icons/skills/ranged/arrow-flying-spiral-blue.webp",
  ED: "icons/magic/symbols/elements-air-earth-fire-water.webp",
  PB: "icons/magic/symbols/star-rising-purple.webp",
  SHP: "icons/skills/targeting/crosshair-arrowhead-blue.webp",
});

/**
 * Bilingual semantic rules for `feat`, `optionalfeature`, `classFeature`, `subclassFeature`, and `reward`
 * so uncurated features resolve to thematic painted `.webp` core icons instead of generic wireframes.
 * @type {readonly { re: RegExp, img: string }[]}
 */
export const FEATURE_KEYWORD_RULES = Object.freeze([
  { re: /\brage\b|\bfrenzy\b|\bberserk\b|狂暴|狂怒|暴怒/i, img: "icons/magic/control/buff-strength-muscle-damage-red.webp" },
  { re: /\bsneak\s+attack\b|\bcunning\s+action\b|\bassassinat\b|偷袭|诡诈行动|暗杀|背刺/i, img: "icons/skills/melee/strike-dagger-blood-red.webp" },
  { re: /\bsmite\b|\bchannel\s+divinity\b|\blay\s+on\s+hands\b|\bdivine\b|\bsacred\b|\bholy\b|圣斩|引导神力|圣疗|神圣|圣誓/i, img: "icons/magic/holy/prayer-hands-glowing-yellow-white.webp" },
  { re: /\bwild\s+shape\b|\bdruidic\b|\bprimal\b|\bbeast\b|荒野形态|德鲁伊|原初|化兽|野性/i, img: "icons/magic/nature/wolf-paw-glow-large-green.webp" },
  { re: /\bflurry\s+of\s+blows\b|\bmonk'?s?\s+focus\b|\bmartial\s+arts\b|\bunarmed\b|\bki\b|疾风连击|武艺|徒手|内气|散打/i, img: "icons/skills/melee/unarmed-punch-fist-yellow-red.webp" },
  { re: /\bbardic\b|\binspiration\b|\bsong\b|\bperformance\b|\bmelody\b|吟游|激励|之歌|演艺|乐曲/i, img: "icons/skills/trades/music-notes-sound-blue.webp" },
  { re: /\bmetamagic\b|\bsorcery\b|\bfont\s+of\s+magic\b|超魔|术法点|魔力泉涌/i, img: "icons/magic/light/explosion-star-glow-purple.webp" },
  { re: /\beldritch\b|\bpact\b|\bpatron\b|\binvocation\b|魔能|契约|宗主|祈唤/i, img: "icons/magic/unholy/hand-claw-fire-blue.webp" },
  { re: /\billusion\b|\billusory\b|\bphantasm\b|\bmirage\b|幻术|幻象|幻影/i, img: "icons/magic/defensive/illusion-evasion-echo-purple.webp" },
  { re: /\bspellcasting\b|\barcane\b|\bmagic\b|\bcantrip\b|\britual\b|\bwizardry\b|施法|奥术|魔法|戏法|仪式|秘法/i, img: "icons/magic/symbols/runes-star-pentagon-blue.webp" },
  { re: /\bpsionic\b|\bpsychic\b|\btelepath\b|\bmind\b|\bmental\b|灵能|心灵|心智|精神|念力/i, img: "icons/magic/perception/third-eye-blue-red.webp" },
  { re: /\bdragon\b|\bdraconic\b|\bwyrm\b|\bbreath\b|巨龙|龙族|龙脉|吐息|龙鳞/i, img: "icons/creatures/abilities/dragon-fire-breath-orange.webp" },
  { re: /\bfiend\b|\binfernal\b|\bhellish\b|\bdevil\b|\bdemon\b|\babyssal\b|邪魔|炼狱|地狱|魔鬼|恶魔|深渊/i, img: "icons/magic/fire/flame-burning-skull-orange.webp" },
  { re: /\bundead\b|\bnecrotic\b|\bgrave\b|\bdeath\b|\bsoul\b|\bshadow\s+magic\b|亡灵|死灵|暗蚀|坟墓|死亡|灵魂/i, img: "icons/magic/death/skull-energy-light-purple.webp" },
  { re: /\bblood\b|\bcrimson\b|\bsanguine\b|\bhemocraft\b|鲜血|血咒|血猎|猩红/i, img: "icons/skills/wounds/blood-drip-droplet-red.webp" },
  { re: /\bfey\b|\barchfey\b|\bglamour\b|\bcharm\b|妖精|至高妖精|魅惑|迷人/i, img: "icons/magic/nature/leaf-flower-wreath-glow-green-blue.webp" },
  { re: /\brune\b|\binfus\b|\bartifice\b|\btinker\b|\bsmith\b|\bforge\b|\bcraft\b|符文|注魔|奇械|修补|锻造|工匠/i, img: "icons/magic/symbols/cog-glowing-green.webp" },
  { re: /\bsecond\s+wind\b|\bheal\b|\brecovery\b|\bvitality\b|\bresilien\b|\btough\b|回气|治疗|恢复|生命|坚韧|健壮/i, img: "icons/magic/life/heart-cross-strong-green.webp" },
  { re: /\baction\s+surge\b|\bextra\s+attack\b|\bweapon\s+mastery\b|\bslasher\b|\bpiercer\b|\bcrusher\b|\bgreat\s+weapon\b|\bdual\s+wield\b|\bsavage\s+attacker\b|\bmartial\b|\bcombat\b|\bstrike\b|动作如潮|额外攻击|武器精通|巨武器|双持|凶蛮打手|战技|战斗|打击|猛击/i, img: "icons/skills/melee/maneuver-greatsword-yellow.webp" },
  { re: /\bsharpshooter\b|\bcrossbow\b|\barchery\b|\branged\b|\bmark\b|\bsniper\b|神射手|弩|箭术|远程|猎人印记|狙击/i, img: "icons/skills/ranged/target-bullseye-arrow-glowing.webp" },
  { re: /\bevasion\b|\buncanny\s+dodge\b|\bdeflect\b|\bparry\b|\bshield\b|\barmor\b|\bdefense\b|\bward\b|\bindomitable\b|闪避|直觉闪避|偏导|招架|护盾|盾牌|重甲|中甲|轻甲|防御|不屈|守护/i, img: "icons/magic/defensive/shield-barrier-deflect-gold.webp" },
  { re: /\bstealth\b|\bshadow\b|\bambush\b|\bskulk\b|\binvisib\b|潜行|暗影|伏击|隐匿|无踪/i, img: "icons/magic/perception/shadow-stealth-eyes-purple.webp" },
  { re: /\bspeed\b|\bmobile\b|\bdash\b|\bflight\b|\bwings\b|\bstep\b|\bteleport\b|\bathlete\b|移动|机动|疾走|飞行|羽翼|迷踪|传送|运动健将/i, img: "icons/skills/movement/feet-winged-boots-glowing-yellow.webp" },
  { re: /\balert\b|\bobservant\b|\bkeen\b|\bpercept\b|\bsight\b|\bvision\b|警觉|洞察|敏锐|察觉|视觉|视界/i, img: "icons/magic/perception/eye-ringed-glow-angry-small-teal.webp" },
  { re: /\bluck\b|\blucky\b|\bfortune\b|\bboon\b|\bblessing\b|幸运|好运|恩惠|祝福/i, img: "icons/magic/control/buff-luck-fortune-clover-green.webp" },
  { re: /\bactor\b|\bdiplomat\b|\binsight\b|\bleader\b|\binspiring\b|\bcommand\b|演员|外交|领袖|鼓舞|指挥/i, img: "icons/skills/social/diplomacy-unity-alliance.webp" },
]);

/**
 * Resolve default core icon for `feat`, `optionalfeature`, `classFeature`, `subclassFeature`, `reward`, or `bastion`.
 * @param {{
 *   prop: string,
 *   englishName?: string | null,
 *   chineseName?: string | null,
 *   parentClassSlug?: string | null,
 *   className?: string | null,
 *   featureTypes?: readonly string[] | null,
 *   featCategory?: string | null,
 *   facilityOrders?: readonly string[] | null,
 * }} params
 * @returns {string}
 */
export function resolveFeatureDefaultIcon({
  prop,
  englishName = null,
  chineseName = null,
  parentClassSlug = null,
  className = null,
  featureTypes = null,
  featCategory = null,
  facilityOrders = null,
}) {
  if (prop === "bastion") {
    const orderText = Array.isArray(facilityOrders) ? facilityOrders.join(" ") : "";
    const combined = `${orderText} ${englishName ?? ""} ${chineseName ?? ""}`.trim();
    return matchFirstIconRule(combined, BASTION_FACILITY_ICON_RULES) ?? DEFAULT_BASTION_IMG;
  }

  const curated = lookupCuratedCoreIcon(prop, englishName, chineseName);
  if (curated) return curated;

  if (prop === "optionalfeature" && Array.isArray(featureTypes) && featureTypes.length > 0) {
    const rawCode = String(featureTypes[0] ?? "").trim().toUpperCase();
    const prefix = rawCode.split(":")[0] ?? "";
    const mapped = OPTIONAL_FEATURE_ICON_MAP[rawCode] ?? OPTIONAL_FEATURE_ICON_MAP[prefix];
    if (mapped) return mapped;
  }

  if (prop === "feat" && typeof featCategory === "string") {
    const cat = featCategory.trim().toUpperCase();
    if (cat === "FS") return OPTIONAL_FEATURE_ICON_MAP.FS;
    if (cat === "EB") return "icons/magic/holy/angel-wings-gray.webp";
    if (cat === "O") {
      const byOriginTheme = matchFirstIconRule(`${englishName ?? ""} ${chineseName ?? ""}`.trim(), FEATURE_KEYWORD_RULES);
      if (byOriginTheme) return byOriginTheme;
      return "icons/magic/symbols/clover-luck-white-green.webp";
    }
  }

  const combinedText = `${englishName ?? ""} ${chineseName ?? ""}`.trim();
  const byFeatureKeyword = matchFirstIconRule(combinedText, FEATURE_KEYWORD_RULES);
  if (byFeatureKeyword) return byFeatureKeyword;

  if (prop === "classFeature" || prop === "subclassFeature") {
    const rawCls = typeof className === "string" ? className.trim() : "";
    const resolvedSlug = (parentClassSlug && CLASS_ICON_MAP[parentClassSlug] ? parentClassSlug : null)
      ?? (rawCls && ZH_CLASS_ICON_KEY_MAP[rawCls] ? ZH_CLASS_ICON_KEY_MAP[rawCls] : null)
      ?? (rawCls ? buildAsciiIdentifier(rawCls) : null)
      ?? parentClassSlug;
    if (resolvedSlug) {
      const clsImg = CLASS_ICON_MAP[resolvedSlug] ?? CLASS_FEATURE_SVG_MAP[resolvedSlug];
      if (clsImg) return clsImg;
    }
  }

  return DEFAULT_FEAT_IMG;
}

/**
 * Breath weapon damage-type icon map (`resolveMonsterFeatureDefaultIcon`).
 * @type {Readonly<Record<string, string>>}
 */
export const MONSTER_BREATH_ICON_BY_DAMAGE = Object.freeze({
  fire: "icons/creatures/abilities/dragon-fire-breath-orange.webp",
  cold: "icons/creatures/abilities/dragon-ice-breath-blue.webp",
  lightning: "icons/magic/lightning/bolt-beam-strike-blue.webp",
  thunder: "icons/magic/sonic/explosion-shock-sound-wave.webp",
  acid: "icons/magic/acid/projectile-stream-bubbles.webp",
  poison: "icons/creatures/magical/spirit-poison-smoke-green.webp",
  necrotic: "icons/creatures/abilities/dragon-breath-purple.webp",
  radiant: "icons/magic/light/beam-rays-yellow.webp",
  psychic: "icons/magic/perception/eye-tendrils-web-purple.webp",
  force: "icons/magic/air/air-wave-gust-blue.webp",
});

/**
 * Monster natural weapons, actions, and iconic creature traits -> vivid verified core icons.
 * @type {readonly { re: RegExp, img: string }[]}
 */
export const MONSTER_FEATURE_ICON_RULES = Object.freeze([
  { re: /\bmultiattack\b|多重攻击/i, img: "icons/skills/melee/strike-weapons-orange.webp" },
  { re: /\blegendary\s+resistance\b|传奇抗性/i, img: "icons/magic/defensive/shield-barrier-deflect-gold.webp" },
  { re: /\b(?:frightful\s+presence|horrifying\s+visage|terrifying\s+glare)\b|骇人威仪|可怖面容|恐怖凝视/i, img: "icons/magic/control/fear-fright-monster-grin-red-orange.webp" },
  { re: /\b(?:innate\s+spellcasting|spellcasting|pact\s+magic)\b|天生施法|施法|契约魔法/i, img: "icons/magic/symbols/runes-star-pentagon-blue.webp" },
  { re: /\b(?:teleport|misty\s+step|shadow\s+step|etherealness|ethereal\s+jaunt|plane\s+shift)\b|传送|迷踪步|暗影步|以太化|位面转移/i, img: "icons/magic/movement/portal-vortex-orange.webp" },
  { re: /\b(?:regeneration|rejuvenation)\b|再生|复生/i, img: "icons/magic/life/heart-cross-strong-green.webp" },
  { re: /\bpack\s+tactics\b|群体战术|集群战术/i, img: "icons/creatures/abilities/wolf-heads-swirl-purple.webp" },
  { re: /\b(?:web|spider\s+climb)\b|蛛网|蛛行/i, img: "icons/creatures/webs/web-spider-white-green.webp" },
  { re: /\b(?:swallow|engulf|devour)\b|吞咽|吞没|吞噬/i, img: "icons/creatures/abilities/mouth-teeth-rows-red.webp" },
  { re: /\b(?:roar|howl|shriek|wail|screech|bellow)\b|咆哮|嚎叫|尖啸|哀嚎|怒吼/i, img: "icons/creatures/abilities/lion-roar-yellow.webp" },
  { re: /\b(?:bite|fangs|fang|jaws|beak|mandibles|gnaw|chomp)\b|啃咬|咬|獠牙咬|喙击|颚咬/i, img: "icons/creatures/abilities/fangs-teeth-bite.webp" },
  { re: /\b(?:claw|claws|talon|talons|rake|pincer|pincers|rend|scratch)\b|爪击|利爪|爪|禽爪|钳击|撕裂/i, img: "icons/creatures/claws/claw-talons-yellow-red.webp" },
  { re: /\b(?:tail)\b|尾击|扫尾|尾/i, img: "icons/creatures/abilities/tail-strike-bone-orange.webp" },
  { re: /\b(?:wing|wings|buffet)\b|翼击|翅膀|振翼/i, img: "icons/creatures/abilities/wing-batlike-purple-blue.webp" },
  { re: /\b(?:sting|stinger|barbs|quill|quills)\b|毒刺|尾刺|蛰刺|刺针/i, img: "icons/creatures/abilities/stinger-poison-green.webp" },
  { re: /\b(?:tentacle|tentacles|tendril|tendrils)\b|触手|触须/i, img: "icons/creatures/tentacles/tentacles-suctioncups-pink.webp" },
  { re: /\b(?:pseudopod)\b|伪足/i, img: "icons/creatures/slimes/slime-movement-pseudopod-green.webp" },
  { re: /\b(?:gore|horn|horns|tusk|tusks|ram|charge|trample)\b|冲撞|角击|顶撞|践踏冲锋|角|獠牙/i, img: "icons/creatures/abilities/bull-head-horns-glowing.webp" },
  { re: /\b(?:constrict|crush|grapple|entangle)\b|绞杀|缠绕|碾压|紧勒/i, img: "icons/magic/control/debuff-chains-ropes-green.webp" },
  { re: /\b(?:rock|boulder|hurl\s+stone|debris)\b|投石|巨石|掷石/i, img: "icons/magic/earth/projectile-boulder-debris.webp" },
  { re: /\b(?:slam|fist|fists|pummel|stomp|hoof|hooves|bash|clubbing|touch)\b|猛击|重击|拳击|拳|蹄击|触碰/i, img: "icons/skills/melee/unarmed-punch-fist-yellow-red.webp" },
  { re: /\b(?:eye\s+ray|eye\s+rays|gaze)\b|眼波|射线|凝视/i, img: "icons/magic/perception/eye-ringed-glow-angry-large-red.webp" },
  { re: /\b(?:parry|shield\s+bash)\b|格挡|盾击/i, img: "icons/skills/melee/swords-parry-block-blue.webp" },
  { re: /\bmagic\s+resistance\b|魔法抗性/i, img: "icons/magic/defensive/barrier-shield-dome-deflect-blue.webp" },
  { re: /\b(?:amphibious|hold\s+breath)\b|水陆两栖|屏息/i, img: "icons/magic/water/bubbles-air-water-blue.webp" },
  { re: /\b(?:keen\s+\w+|echolocation|devil'?s\s+sight)\b|敏锐|回声定位|魔鬼视界/i, img: "icons/creatures/eyes/humanoid-single-yellow.webp" },
  { re: /\b(?:death\s+burst|death\s+throes|explode)\b|死亡爆裂|临终爆裂|自爆/i, img: "icons/magic/fire/explosion-fireball-medium-orange.webp" },
]);

/**
 * Resolve vivid core icon for an embedded monster natural weapon, action, reaction, legendary action, trait, or spellcasting item.
 * @param {{
 *   englishName?: string | null,
 *   chineseName?: string | null,
 *   section?: string,
 *   isWeapon?: boolean,
 *   isRanged?: boolean,
 *   damageTypes?: readonly string[] | null,
 * }} params
 * @returns {string}
 */
export function resolveMonsterFeatureDefaultIcon({
  englishName = null,
  chineseName = null,
  section = "action",
  isWeapon = false,
  isRanged = false,
  damageTypes = null,
} = {}) {
  if (section === "spellcasting") {
    return "icons/magic/symbols/runes-star-pentagon-blue.webp";
  }

  const combined = `${englishName ?? ""} ${chineseName ?? ""}`.trim();

  // Differentiated Breath Weapons (by explicit damageTypes or breath title keywords)
  if (/\bbreath\b|吐息/i.test(combined) && !/\bhold\s+breath\b|屏息/i.test(combined)) {
    if (Array.isArray(damageTypes)) {
      for (const dt of damageTypes) {
        const mapped = MONSTER_BREATH_ICON_BY_DAMAGE[String(dt).toLowerCase()];
        if (mapped) return mapped;
      }
    }
    if (/\b(?:cold|ice|frost|freezing)\b|寒冷|寒冰|冰霜|急冻/i.test(combined)) return MONSTER_BREATH_ICON_BY_DAMAGE.cold;
    if (/\b(?:lightning|electric)\b|闪电|雷电/i.test(combined)) return MONSTER_BREATH_ICON_BY_DAMAGE.lightning;
    if (/\b(?:thunder|sonic)\b|雷鸣|音波/i.test(combined)) return MONSTER_BREATH_ICON_BY_DAMAGE.thunder;
    if (/\b(?:acid)\b|强酸|酸液/i.test(combined)) return MONSTER_BREATH_ICON_BY_DAMAGE.acid;
    if (/\b(?:poison|toxic|gas)\b|毒素|毒气|剧毒/i.test(combined)) return MONSTER_BREATH_ICON_BY_DAMAGE.poison;
    if (/\b(?:necrotic|shadow|withering)\b|暗蚀|黯蚀|死灵|暗影/i.test(combined)) return MONSTER_BREATH_ICON_BY_DAMAGE.necrotic;
    if (/\b(?:radiant|light|solar|sun)\b|光耀|光辉|烈阳/i.test(combined)) return MONSTER_BREATH_ICON_BY_DAMAGE.radiant;
    return MONSTER_BREATH_ICON_BY_DAMAGE.fire;
  }

  // Natural weapons & creature traits before generic manufactured weapons so "Tail Spike" / "Claw" get creature icons
  const byMonsterRule = matchFirstIconRule(combined, MONSTER_FEATURE_ICON_RULES);
  if (byMonsterRule) return byMonsterRule;

  // Manufactured weapons wielded by NPCs (e.g. Goblin Scimitar / Shortbow, Knight Greatsword)
  if (isWeapon) {
    return resolveWeaponDefaultIcon({
      englishName,
      chineseName,
      isRangedWeapon: isRanged,
    });
  }

  if (section === "lair") {
    return "icons/environment/wilderness/cave-entrance-mountain.webp";
  }

  return DEFAULT_FEAT_IMG;
}

/**
 * Standard condition / status SVGs in `systems/dnd5e/icons/svg/statuses/*.svg`.
 * @type {Readonly<Record<string, string>>}
 */
export const CONDITION_STATUS_ICON_MAP = Object.freeze({
  blinded: "systems/dnd5e/icons/svg/statuses/blinded.svg",
  charmed: "systems/dnd5e/icons/svg/statuses/charmed.svg",
  deafened: "systems/dnd5e/icons/svg/statuses/deafened.svg",
  exhaustion: "systems/dnd5e/icons/svg/statuses/exhaustion.svg",
  frightened: "systems/dnd5e/icons/svg/statuses/frightened.svg",
  grappled: "systems/dnd5e/icons/svg/statuses/grappled.svg",
  incapacitated: "systems/dnd5e/icons/svg/statuses/incapacitated.svg",
  invisible: "systems/dnd5e/icons/svg/statuses/invisible.svg",
  paralyzed: "systems/dnd5e/icons/svg/statuses/paralyzed.svg",
  petrified: "systems/dnd5e/icons/svg/statuses/petrified.svg",
  poisoned: "systems/dnd5e/icons/svg/statuses/poisoned.svg",
  prone: "systems/dnd5e/icons/svg/statuses/prone.svg",
  restrained: "systems/dnd5e/icons/svg/statuses/restrained.svg",
  silenced: "systems/dnd5e/icons/svg/statuses/silenced.svg",
  stunned: "systems/dnd5e/icons/svg/statuses/stunned.svg",
  unconscious: "systems/dnd5e/icons/svg/statuses/unconscious.svg",
  burning: "systems/dnd5e/icons/svg/statuses/burning.svg",
  bleeding: "systems/dnd5e/icons/svg/statuses/bleeding.svg",
  diseased: "systems/dnd5e/icons/svg/statuses/diseased.svg",
  concentrating: "systems/dnd5e/icons/svg/statuses/concentrating.svg",
});

/**
 * RollTable die-size SVGs in `systems/dnd5e/icons/svg/dice/*.svg`.
 * @type {Readonly<Record<string, string>>}
 */
export const TABLE_DICE_ICON_MAP = Object.freeze({
  d4: "systems/dnd5e/icons/svg/dice/d4.svg",
  d6: "systems/dnd5e/icons/svg/dice/d6.svg",
  d8: "systems/dnd5e/icons/svg/dice/d8.svg",
  d10: "systems/dnd5e/icons/svg/dice/d10.svg",
  d12: "systems/dnd5e/icons/svg/dice/d12.svg",
  d20: "systems/dnd5e/icons/svg/dice/d20.svg",
});

/**
 * Resolve default core icon for a `RollTable` (`formula` die SVG or `DEFAULT_TABLE_IMG`).
 * @param {{
 *   formula?: string | null,
 * }} [params]
 * @returns {string}
 */
export function resolveTableDefaultIcon({ formula = null } = {}) {
  if (typeof formula === "string" && formula.trim()) {
    const m = /\b\d*(d(?:4|6|8|10|12|20))\b/i.exec(formula.trim());
    if (m) {
      const die = m[1].toLowerCase();
      if (TABLE_DICE_ICON_MAP[die]) return TABLE_DICE_ICON_MAP[die];
    }
  }
  return DEFAULT_TABLE_IMG;
}

/**
 * Resolve virtual index preview `{ subType, img }` for `ecosystem.mjs` without fetching shard JSON.
 * @param {GenericEntityIndexEntry} entry
 * @returns {{ subType: string, img: string }}
 */
export function resolveVirtualEntityPreviewMeta(entry) {
  switch (entry.prop) {
    case "class":
      return {
        subType: "class",
        img: resolveClassDefaultIcon({
          englishName: entry.englishName,
          chineseName: entry.chineseName,
        }),
      };
    case "subclass":
      return {
        subType: "subclass",
        img: resolveSubclassDefaultIcon({
          shortName: entry.subclassShortName ?? null,
          className: entry.className ?? null,
          englishName: entry.englishName,
          chineseName: entry.chineseName,
        }),
      };
    case "race":
      return {
        subType: "race",
        img: resolveRaceDefaultIcon({
          englishName: entry.englishName,
          chineseName: entry.chineseName,
        }),
      };
    case "background":
      return {
        subType: "background",
        img: resolveBackgroundDefaultIcon({
          englishName: entry.englishName,
          chineseName: entry.chineseName,
        }),
      };
    case "bastion":
      return {
        subType: "feat",
        img: resolveFeatureDefaultIcon({
          prop: "bastion",
          englishName: entry.englishName,
          chineseName: entry.chineseName,
        }),
      };
    case "feat":
    case "optionalfeature":
    case "classFeature":
    case "subclassFeature":
    case "reward": {
      const parentSlug = entry.className ? buildAsciiIdentifier(entry.className) : null;
      return {
        subType: "feat",
        img: resolveFeatureDefaultIcon({
          prop: entry.prop,
          englishName: entry.englishName,
          chineseName: entry.chineseName,
          parentClassSlug: parentSlug,
          className: entry.className ?? null,
          featureTypes: entry.featureType ?? null,
        }),
      };
    }
    case "table":
      return { subType: "RollTable", img: DEFAULT_TABLE_IMG };
    case "action":
      return { subType: "JournalEntry", img: DEFAULT_ACTION_IMG };
    case "condition": {
      const slug = buildAsciiIdentifier(entry.englishName);
      const condIcon = (slug && CONDITION_STATUS_ICON_MAP[slug])
        || (entry.subprop === "disease" ? CONDITION_STATUS_ICON_MAP.diseased : DEFAULT_CONDITION_IMG);
      return { subType: "JournalEntry", img: condIcon };
    }
    case "item": {
      const code = (entry.itemType ?? "").split("|")[0]?.trim().toUpperCase() ?? "";
      let subType = "equipment";
      if (code === "M" || code === "R") subType = "weapon";
      else if (["P", "SC", "WD", "A", "AF", "FD", "EXP"].includes(code)) subType = "consumable";
      else if (["AT", "INS", "GS", "T"].includes(code)) subType = "tool";
      else if (code === "G" || code === "$" || code === "TG" || code === "TAH") subType = "loot";

      const img = resolveItemDefaultIcon({
        docType: subType,
        typeCode: code,
        isRangedWeapon: code === "R",
        englishName: entry.englishName,
        chineseName: entry.chineseName,
      });
      return { subType, img };
    }
    default:
      return {
        subType: "feat",
        img: resolveFeatureDefaultIcon({
          prop: entry.prop,
          englishName: entry.englishName,
          chineseName: entry.chineseName,
        }),
      };
  }
}

/**
 * Collect every single icon path referenced across all heuristic tables and fallback constants in `core-icon-resolver.mjs`
 * so unit tests can assert 100% membership in `getCoreIconsSet()`.
 * @returns {string[]}
 */
export function collectAllResolverIconPaths() {
  /** @type {Set<string>} */
  const paths = new Set([
    DEFAULT_SPELL_IMG,
    DEFAULT_FEAT_IMG,
    DEFAULT_WEAPON_IMG,
    DEFAULT_RANGED_IMG,
    DEFAULT_EQUIPMENT_IMG,
    DEFAULT_CONSUMABLE_IMG,
    DEFAULT_CONTAINER_IMG,
    DEFAULT_TOOL_IMG,
    DEFAULT_LOOT_IMG,
    DEFAULT_CLASS_IMG,
    DEFAULT_SUBCLASS_IMG,
    DEFAULT_BACKGROUND_IMG,
    DEFAULT_RACE_IMG,
    DEFAULT_TABLE_IMG,
    DEFAULT_ACTION_IMG,
    DEFAULT_CONDITION_IMG,
    DEFAULT_BASTION_IMG,
    "icons/equipment/finger/ring-cabochon-gold-red.webp",
    "icons/commodities/treasure/sceptre-jeweled-gold.webp",
    "icons/commodities/materials/glass-orb-blue-gold.webp",
    "icons/containers/bags/pack-leather-gold-brown.webp",
    "icons/magic/holy/angel-wings-gray.webp",
    "icons/magic/life/heart-cross-strong-green.webp",
    "icons/magic/symbols/clover-luck-white-green.webp",
    "icons/magic/symbols/runes-star-pentagon-blue.webp",
    "icons/environment/wilderness/cave-entrance-mountain.webp",
    ...Object.values(UPSTREAM_ICON_TYPO_REPAIRS),
    ...Object.values(SPELL_SCHOOL_ICON_MAP),
    ...Object.values(SPELL_DAMAGE_ICON_MAP),
    ...SPELL_KEYWORD_RULES.map(r => r.img),
    ...Object.values(WEAPON_BASE_ICON_MAP),
    ...WEAPON_KEYWORD_RULES.map(r => r.img),
    ...Object.values(ARMOR_BASE_ICON_MAP),
    ...Object.values(ARMOR_TYPE_FALLBACK_ICON_MAP),
    ...ARMOR_KEYWORD_RULES.map(r => r.img),
    ...Object.values(TOOL_BASE_ICON_MAP),
    ...Object.values(AMMO_SUBTYPE_ICON_MAP),
    ...Object.values(CONSUMABLE_ICON_MAP),
    ...WONDROUS_AND_GEAR_KEYWORD_RULES.map(r => r.img),
    ...Object.values(CLASS_ICON_MAP),
    ...SRD_SUBCLASS_ICON_RULES.map(r => r.img),
    ...SPECIES_ICON_RULES.map(r => r.img),
    ...BACKGROUND_ICON_RULES.map(r => r.img),
    ...BASTION_FACILITY_ICON_RULES.map(r => r.img),
    ...Object.values(CLASS_FEATURE_SVG_MAP),
    ...Object.values(OPTIONAL_FEATURE_ICON_MAP),
    ...FEATURE_KEYWORD_RULES.map(r => r.img),
    ...Object.values(MONSTER_BREATH_ICON_BY_DAMAGE),
    ...MONSTER_FEATURE_ICON_RULES.map(r => r.img),
    ...Object.values(CONDITION_STATUS_ICON_MAP),
    ...Object.values(TABLE_DICE_ICON_MAP),
  ]);
  return [...paths].sort();
}
