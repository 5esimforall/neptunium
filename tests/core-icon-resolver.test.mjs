// @ts-check

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { getCoreIconsSet } from "../tools/lib/core-icons.mjs";
import { lintConvertedCorpus } from "../tools/lib/corpus-linter.mjs";
import { TOOL_INFO_MAP } from "../module/scripts/domain/conversion-utils.mjs";
import {
  CURATED_ICON_TABLES,
  ICON_PALETTE,
  lookupCuratedCoreIcon,
} from "../module/scripts/domain/curated-core-icons.mjs";
import {
  AMMO_SUBTYPE_ICON_MAP,
  ARMOR_BASE_ICON_MAP,
  BACKGROUND_ICON_RULES,
  BASTION_FACILITY_ICON_RULES,
  CLASS_ICON_MAP,
  CONSUMABLE_ICON_MAP,
  MONSTER_BREATH_ICON_BY_DAMAGE,
  MONSTER_FEATURE_ICON_RULES,
  SPECIES_ICON_RULES,
  SPELL_SCHOOL_ICON_MAP,
  SRD_SUBCLASS_ICON_RULES,
  TOOL_BASE_ICON_MAP,
  UPSTREAM_ICON_TYPO_REPAIRS,
  WEAPON_BASE_ICON_MAP,
  WEAPON_KEYWORD_RULES,
  WONDROUS_AND_GEAR_KEYWORD_RULES,
  collectAllResolverIconPaths,
  repairUpstreamIconPath,
  resolveBackgroundDefaultIcon,
  resolveClassDefaultIcon,
  resolveFeatureDefaultIcon,
  resolveItemDefaultIcon,
  resolveMonsterFeatureDefaultIcon,
  resolveRaceDefaultIcon,
  resolveSpellDefaultIcon,
  resolveSubclassDefaultIcon,
} from "../module/scripts/domain/core-icon-resolver.mjs";
import {
  isValidFoundryIconPath,
  sanitizeIconPath,
} from "../module/scripts/domain/dnd5e/dnd5e-rules.mjs";
import {
  convertClassRecord,
  convertFeatureRecord,
  convertSubclassRecord,
} from "../module/scripts/domain/class-converter.mjs";
import {
  reconstructGenericEntityIndexShape,
  reconstructMonsterIndexShape,
  reconstructSpellIndexShape,
} from "../module/scripts/domain/ecosystem.mjs";
import { convertItemRecord } from "../module/scripts/domain/item-converter.mjs";
import { convertMonsterRecord } from "../module/scripts/domain/monster-converter.mjs";
import {
  convertBackgroundRecord,
  convertRaceRecord,
} from "../module/scripts/domain/origin-converter.mjs";
import { convertSpellRecord } from "../module/scripts/domain/spell-converter.mjs";
import { convertTableRecord } from "../module/scripts/domain/table-journal-converter.mjs";
import {
  makeGenericRecordFromShorthand,
  makeMonsterRecordFromShorthand,
  makeSpellRecordFromShorthand,
} from "./helpers/uni-fixture.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const RESOLVER_SRC_PATH = resolve(__dirname, "../module/scripts/domain/core-icon-resolver.mjs");

const PLACEHOLDER_ICON_RE = /(?:^|\/)(?:mystery-man|mystery-man-black|blank|placeholder)\.(?:svg|webp|png)$|^systems\/dnd5e\/icons\/svg\/items\/[^/]+\.svg$/i;

test("100% of curated-core-icons palette, table indices, and core-icon-resolver branches exist in getCoreIconsSet()", () => {
  const coreIcons = getCoreIconsSet();
  assert.equal(coreIcons.size, 6563);
  assert.ok(ICON_PALETTE.length > 800, `Expected >800 curated palette icons, got ${ICON_PALETTE.length}`);

  for (const iconPath of ICON_PALETTE) {
    assert.ok(coreIcons.has(iconPath), `Curated ICON_PALETTE path not in core icons: "${iconPath}"`);
    assert.equal(
      PLACEHOLDER_ICON_RE.test(iconPath),
      false,
      `Curated ICON_PALETTE must not contain generic placeholder "${iconPath}"`,
    );
  }

  let totalCuratedKeys = 0;
  for (const [category, table] of Object.entries(CURATED_ICON_TABLES)) {
    for (const [key, idx] of Object.entries(table)) {
      totalCuratedKeys += 1;
      assert.equal(Number.isInteger(idx), true, `Non-integer palette index for ${category}:${key}`);
      assert.ok(idx >= 0 && idx < ICON_PALETTE.length, `Out-of-range palette index ${idx} for ${category}:${key}`);
      const resolvedPath = ICON_PALETTE[idx];
      assert.equal(lookupCuratedCoreIcon(category, key), resolvedPath);
      assert.equal(resolvedPath.endsWith(".svg"), false, `Curated table must not store monochrome SVG: ${category}:${key} -> ${resolvedPath}`);
    }
  }
  assert.ok(totalCuratedKeys > 3000, `Expected >3,000 high-specificity curated icon mappings, got ${totalCuratedKeys}`);

  // Anti-stamp invariant: no single spell icon in CURATED_ICON_TABLES.spell may repeat across > 6 keys
  const spellFreq = new Map();
  for (const idx of Object.values(CURATED_ICON_TABLES.spell)) {
    const p = ICON_PALETTE[idx];
    spellFreq.set(p, (spellFreq.get(p) ?? 0) + 1);
  }
  for (const [p, count] of spellFreq.entries()) {
    assert.ok(count <= 6, `Batch-stamped spell icon leaked into CURATED_ICON_TABLES.spell: "${p}" (${count} keys)`);
  }

  const resolverPaths = collectAllResolverIconPaths();
  assert.ok(resolverPaths.length >= 200);
  for (const p of resolverPaths) {
    assert.ok(coreIcons.has(p), `Resolver icon path missing from getCoreIconsSet(): "${p}"`);
  }

  // Independently scan raw string literals in core-icon-resolver.mjs so no uncollected literal can slip by
  const resolverSource = readFileSync(RESOLVER_SRC_PATH, "utf8");
  const rawIconLiterals = [...resolverSource.matchAll(/"((?:icons|systems\/dnd5e\/icons)\/[^"]+)"/g)].map(m => m[1]);
  assert.ok(rawIconLiterals.length > 300);
  for (const literal of rawIconLiterals) {
    assert.ok(coreIcons.has(literal), `Raw icon literal in core-icon-resolver.mjs missing from core icons: "${literal}"`);
  }

  // Non-fallback specific heuristic tables must never point to mystery-man or generic dnd5e item SVGs
  const specificHeuristicIcons = [
    ...Object.values(SPELL_SCHOOL_ICON_MAP),
    ...Object.values(WEAPON_BASE_ICON_MAP),
    ...WEAPON_KEYWORD_RULES.map(r => r.img),
    ...Object.values(ARMOR_BASE_ICON_MAP),
    ...Object.values(TOOL_BASE_ICON_MAP),
    ...Object.values(AMMO_SUBTYPE_ICON_MAP),
    ...Object.values(CONSUMABLE_ICON_MAP),
    ...WONDROUS_AND_GEAR_KEYWORD_RULES.map(r => r.img),
    ...Object.values(CLASS_ICON_MAP),
    ...SRD_SUBCLASS_ICON_RULES.map(r => r.img),
    ...SPECIES_ICON_RULES.map(r => r.img),
    ...BACKGROUND_ICON_RULES.map(r => r.img),
    ...BASTION_FACILITY_ICON_RULES.map(r => r.img),
    ...Object.values(MONSTER_BREATH_ICON_BY_DAMAGE),
    ...MONSTER_FEATURE_ICON_RULES.map(r => r.img),
  ];
  for (const p of specificHeuristicIcons) {
    assert.equal(PLACEHOLDER_ICON_RE.test(p), false, `Specific heuristic icon must not be a placeholder: "${p}"`);
  }
});

test("repairUpstreamIconPath and sanitizeIconPath rescue real broach-* and magic/creature typos while rejecting fake paths", () => {
  const coreIcons = getCoreIconsSet();

  // All 13 real brooch files in Foundry V13 core icons are rescued from upstream `broach-*` typos
  const realBrooches = [...coreIcons].filter(p => p.startsWith("icons/commodities/treasure/brooch-"));
  assert.equal(realBrooches.length, 13);
  for (const broochPath of realBrooches) {
    const typoBroach = broochPath.replace("/brooch-", "/broach-");
    assert.equal(isValidFoundryIconPath(typoBroach), false, "Direct isValidFoundryIconPath rejects un-repaired broach-*");
    assert.equal(repairUpstreamIconPath(typoBroach), broochPath);
    /** @type {string[]} */
    const warnings = [];
    assert.equal(sanitizeIconPath(typoBroach, "systems/dnd5e/icons/svg/items/equipment.svg", warnings), broochPath);
    assert.equal(warnings.length, 0);
  }

  // All 4 non-brooch upstream path typos repair to real core icons
  for (const [broken, expected] of Object.entries(UPSTREAM_ICON_TYPO_REPAIRS)) {
    assert.equal(isValidFoundryIconPath(broken), false);
    assert.equal(coreIcons.has(expected), true);
    assert.equal(repairUpstreamIconPath(broken), expected);
    /** @type {string[]} */
    const warnings = [];
    assert.equal(sanitizeIconPath(broken, "systems/dnd5e/icons/svg/items/spell.svg", warnings), expected);
    assert.equal(warnings.length, 0);
  }

  // Query suffix preservation on repaired paths
  assert.equal(
    repairUpstreamIconPath("icons/commodities/treasure/broach-gold-ruby.webp?v=2"),
    "icons/commodities/treasure/brooch-gold-ruby.webp?v=2",
  );

  // Non-existent `broach-does-not-exist.webp` is NOT blindly turned into a broken `brooch-*` path
  const fakeBroach = "icons/commodities/treasure/broach-does-not-exist.webp";
  assert.equal(repairUpstreamIconPath(fakeBroach), fakeBroach);
  /** @type {string[]} */
  const fakeWarnings = [];
  assert.equal(
    sanitizeIconPath(fakeBroach, "systems/dnd5e/icons/svg/items/equipment.svg", fakeWarnings, "test.broach"),
    "systems/dnd5e/icons/svg/items/equipment.svg",
  );
  assert.equal(fakeWarnings.length, 1);
});

test("spell icon resolution covers all 8 schools and enforces 5-tier precedence", () => {
  const expectedSchools = [
    ["A", "abj", "systems/dnd5e/icons/svg/schools/abjuration.svg"],
    ["C", "con", "systems/dnd5e/icons/svg/schools/conjuration.svg"],
    ["D", "div", "systems/dnd5e/icons/svg/schools/divination.svg"],
    ["E", "enc", "systems/dnd5e/icons/svg/schools/enchantment.svg"],
    ["V", "evo", "systems/dnd5e/icons/svg/schools/evocation.svg"],
    ["I", "ill", "systems/dnd5e/icons/svg/schools/illusion.svg"],
    ["N", "nec", "systems/dnd5e/icons/svg/schools/necromancy.svg"],
    ["T", "trs", "systems/dnd5e/icons/svg/schools/transmutation.svg"],
  ];

  for (const [fiveCode, dndCode, expectedSvg] of expectedSchools) {
    assert.equal(resolveSpellDefaultIcon({ school: fiveCode, englishName: "Unmapped Test Spell" }), expectedSvg);
    assert.equal(resolveSpellDefaultIcon({ school: dndCode, englishName: "Unmapped Test Spell" }), expectedSvg);
  }
  assert.equal(
    resolveSpellDefaultIcon({ school: "ZZ", englishName: "Unknown School Spell" }),
    "systems/dnd5e/icons/svg/items/spell.svg",
  );

  // Precedence check through convertSpellRecord:
  // 1) Heuristic school SVG when uncurated, opaque name, and no damage/healing/sideData/defaultImg
  const opaqueSpellRecord = makeSpellRecordFromShorthand({
    id: "spell:brew:unmapped-cantrip",
    source: "BREW",
    rulesEdition: "2014",
    englishName: "Unmapped Cantrip",
    chineseName: "未知戏法",
    library: "ours",
    pairingStatus: "bilingual",
    english: {
      name: "Unmapped Cantrip",
      source: "BREW",
      level: 0,
      school: "V",
      time: [{ number: 1, unit: "action" }],
      range: { type: "point", distance: { type: "feet", amount: 30 } },
      duration: [{ type: "instant" }],
      entries: ["A faint hum echoes harmlessly."],
    },
    chinese: null,
    sideData: null,
  });
  assert.equal(
    convertSpellRecord(/** @type {any} */ (opaqueSpellRecord), { snapshotId: "snap-1" }).document.img,
    "systems/dnd5e/icons/svg/schools/evocation.svg",
  );

  // 2) Curated official spell (Fireball / 火球术) and bilingual semantic rules beat school SVG
  const baseSpellRecord = makeSpellRecordFromShorthand({
    id: "spell:phb:fireball",
    source: "PHB",
    rulesEdition: "2014",
    englishName: "Fireball",
    chineseName: "火球术",
    library: "official",
    pairingStatus: "bilingual",
    english: {
      name: "Fireball",
      source: "PHB",
      level: 3,
      school: "V",
      time: [{ number: 1, unit: "action" }],
      range: { type: "point", distance: { type: "feet", amount: 150 } },
      duration: [{ type: "instant" }],
      entries: ["8d6 fire damage."],
    },
    chinese: null,
    sideData: null,
  });
  assert.equal(
    convertSpellRecord(/** @type {any} */ (baseSpellRecord), { snapshotId: "snap-1" }).document.img,
    "icons/magic/fire/projectile-fireball-smoke-strong-orange.webp",
  );

  const semanticSpell = convertSpellRecord(
    /** @type {any} */ (makeSpellRecordFromShorthand({
      id: "spell:kccc:prismatic-bolt",
      source: "KCCC",
      rulesEdition: "2014",
      library: "third-party",
      englishName: "Prismatic Bolt",
      chineseName: "七彩箭",
      pairingStatus: "bilingual",
      english: {
        name: "Prismatic Bolt",
        source: "KCCC",
        level: 3,
        school: "V",
        time: [{ number: 1, unit: "action" }],
        range: { type: "point", distance: { type: "feet", amount: 150 } },
        duration: [{ type: "instant" }],
        entries: ["8d6 fire damage."],
      },
      chinese: null,
    })),
    { snapshotId: "snap-1" },
  ).document;
  assert.equal(semanticSpell.img, "icons/magic/control/buff-luck-fortune-rainbow.webp");

  // 3) Explicit caller `options.defaultImg` beats curated & semantic rules
  const callerOverrideSpell = convertSpellRecord(
    /** @type {any} */ (baseSpellRecord),
    { snapshotId: "snap-1", defaultImg: "assets/custom/fireball-override.webp" },
  ).document;
  assert.equal(callerOverrideSpell.img, "assets/custom/fireball-override.webp");

  // 4) Explicit `sideData.img` (including repaired upstream typo) beats `options.defaultImg`
  const sideDataTypoSpell = convertSpellRecord(
    /** @type {any} */ ({
      ...baseSpellRecord,
      sideData: {
        name: "Fireball",
        source: "PHB",
        img: "icons/magic/nature/explosion-flame-blue.webp",
      },
    }),
    { snapshotId: "snap-1", defaultImg: "assets/custom/fireball-override.webp" },
  );
  assert.equal(sideDataTypoSpell.document.img, "icons/magic/fire/explosion-flame-blue.webp");
  assert.equal(sideDataTypoSpell.warnings.length, 0);

  // 5) Invalid external `sideData.img` falls back cleanly to enriched default icon with warning
  const invalidSideDataSpell = convertSpellRecord(
    /** @type {any} */ ({
      ...opaqueSpellRecord,
      sideData: {
        name: "Unmapped Cantrip",
        source: "BREW",
        img: "https://evil.example.com/fireball.webp",
      },
    }),
    { snapshotId: "snap-1" },
  );
  assert.equal(invalidSideDataSpell.document.img, "systems/dnd5e/icons/svg/schools/evocation.svg");
  assert.equal(invalidSideDataSpell.warnings.length, 1);
});

test("item icon resolution covers ~40 weapons, 12 armors, all 36 tools, consumables, and bilingual wondrous slots", () => {
  const coreIcons = getCoreIconsSet();

  // 1. Standard 5e weapons
  const weaponSlugs = [
    "club", "dagger", "greatclub", "handaxe", "javelin", "light-hammer", "mace", "quarterstaff", "sickle", "spear",
    "dart", "light-crossbow", "shortbow", "sling", "battleaxe", "flail", "glaive", "greataxe", "greatsword", "halberd",
    "lance", "longsword", "maul", "morningstar", "pike", "rapier", "scimitar", "shortsword", "trident", "war-pick",
    "warhammer", "whip", "blowgun", "hand-crossbow", "heavy-crossbow", "longbow", "net", "pistol", "musket", "revolver", "rifle",
  ];
  for (const slug of weaponSlugs) {
    const img = resolveItemDefaultIcon({ docType: "weapon", typeCode: "M", baseItem: slug, englishName: slug });
    assert.ok(coreIcons.has(img), `Weapon "${slug}" resolved to invalid icon "${img}"`);
    assert.notEqual(img, "icons/skills/melee/strike-sword-slashing-red.webp", `Weapon "${slug}" should have a specific weapon icon`);
  }

  // Homebrew weapon keyword fallbacks (English & Chinese)
  assert.match(resolveItemDefaultIcon({ docType: "weapon", englishName: "Dusk Scythe" }), /scythe/);
  assert.match(resolveItemDefaultIcon({ docType: "weapon", chineseName: "妖刀村正·太刀" }), /katana/);
  assert.match(resolveItemDefaultIcon({ docType: "weapon", englishName: "Moonlit Chakram" }), /thrown/);
  assert.match(resolveItemDefaultIcon({ docType: "weapon", chineseName: "碎骨拳套" }), /fist/);
  assert.match(resolveItemDefaultIcon({ docType: "weapon", englishName: "Siege Cannon" }), /artillery\/cannon/);

  // 2. All 12 standard armors + shield
  const armorSlugs = [
    "padded", "leather", "studded-leather", "hide",
    "chain-shirt", "scale-mail", "breastplate", "half-plate",
    "ring-mail", "chain-mail", "splint", "plate",
  ];
  const seenArmorIcons = new Set();
  for (const slug of armorSlugs) {
    const img = resolveItemDefaultIcon({ docType: "equipment", typeCode: "HA", baseItem: slug, englishName: slug });
    assert.ok(coreIcons.has(img));
    assert.equal(PLACEHOLDER_ICON_RE.test(img), false);
    seenArmorIcons.add(img);
  }
  assert.equal(seenArmorIcons.size, 12, "All 12 standard armors must resolve to 12 distinct real icons");
  assert.match(resolveItemDefaultIcon({ docType: "equipment", typeCode: "S", englishName: "Shield" }), /equipment\/shield\//);

  // 3. Every single entry in TOOL_INFO_MAP resolves to a specific tool icon (never DEFAULT_TOOL_IMG)
  for (const [toolName, info] of Object.entries(TOOL_INFO_MAP)) {
    const img = resolveItemDefaultIcon({ docType: "tool", typeCode: "AT", baseItem: info.id, englishName: toolName });
    assert.ok(coreIcons.has(img), `Tool "${toolName}" (${info.id}) resolved to invalid icon "${img}"`);
    assert.notEqual(img, "systems/dnd5e/icons/svg/items/tool.svg", `Tool "${toolName}" fell back to generic SVG`);
  }

  // 4. Consumables & all 5 ammunition subtypes
  assert.equal(
    resolveItemDefaultIcon({ docType: "consumable", typeCode: "P", englishName: "Potion of Healing", chineseName: "治疗药水" }),
    CONSUMABLE_ICON_MAP.healingPotion,
  );
  assert.equal(
    resolveItemDefaultIcon({ docType: "consumable", typeCode: "P", englishName: "Potion of Flying" }),
    CONSUMABLE_ICON_MAP.potion,
  );
  assert.equal(
    resolveItemDefaultIcon({ docType: "consumable", isPoison: true, englishName: "Assassin's Blood" }),
    CONSUMABLE_ICON_MAP.poison,
  );
  assert.equal(
    resolveItemDefaultIcon({ docType: "consumable", typeCode: "G", englishName: "Antitoxin", chineseName: "抗毒剂" }),
    CONSUMABLE_ICON_MAP.antitoxin,
  );
  assert.equal(
    resolveItemDefaultIcon({ docType: "consumable", typeCode: "SC", englishName: "Spell Scroll" }),
    CONSUMABLE_ICON_MAP.scroll,
  );
  assert.equal(
    resolveItemDefaultIcon({ docType: "consumable", typeCode: "EXP", englishName: "Bomb", chineseName: "炸弹" }),
    CONSUMABLE_ICON_MAP.explosive,
  );
  assert.equal(
    resolveItemDefaultIcon({ docType: "consumable", typeCode: "FD", englishName: "Rations", chineseName: "口粮" }),
    CONSUMABLE_ICON_MAP.food,
  );
  assert.equal(
    resolveItemDefaultIcon({ docType: "consumable", typeCode: "FD", englishName: "Dwarven Ale", chineseName: "矮人麦酒" }),
    CONSUMABLE_ICON_MAP.drink,
  );
  for (const subtype of ["arrow", "crossbowBolt", "slingBullet", "firearmBullet", "blowgunNeedle"]) {
    const img = resolveItemDefaultIcon({ docType: "consumable", typeCode: "A", subtype, englishName: subtype });
    assert.equal(img, AMMO_SUBTYPE_ICON_MAP[subtype]);
  }

  // 5. Wondrous items & gear slots across English & Chinese
  /** @type {Array<[Parameters<typeof resolveItemDefaultIcon>[0], RegExp]>} */
  const slotCases = [
    [{ docType: "equipment", englishName: "Cloak of Protection" }, /equipment\/back\/cloak/],
    [{ docType: "equipment", chineseName: "精灵之靴" }, /equipment\/feet\/boots/],
    [{ docType: "equipment", englishName: "Gauntlets of Ogre Power" }, /equipment\/hand\/gauntlet/],
    [{ docType: "equipment", chineseName: "防御护腕" }, /equipment\/wrist\/bracer/],
    [{ docType: "equipment", englishName: "Helm of Telepathy" }, /equipment\/head\/helm/],
    [{ docType: "equipment", chineseName: "星辰王冠" }, /equipment\/head\/crown/],
    [{ docType: "equipment", englishName: "Hat of Disguise" }, /equipment\/head\/hat/],
    [{ docType: "equipment", englishName: "Amulet of Health" }, /equipment\/neck\/amulet/],
    [{ docType: "equipment", englishName: "Brooch of Shielding" }, /commodities\/treasure\/brooch/],
    [{ docType: "equipment", chineseName: "云巨人之力腰带" }, /equipment\/waist\/belt/],
    [{ docType: "equipment", englishName: "Robe of the Archmagi" }, /equipment\/chest\/robe/],
    [{ docType: "equipment", typeCode: "RG", englishName: "Ring of Mind Shielding" }, /equipment\/finger\/ring/],
    [{ docType: "equipment", typeCode: "RD", englishName: "Rod of the Pact Keeper" }, /sceptre/],
    [{ docType: "equipment", englishName: "Crystal Ball" }, /glass-orb/],
    [{ docType: "equipment", chineseName: "清思魔典" }, /sundries\/books\/book/],
    [{ docType: "container", englishName: "Bag of Holding", chineseName: "次元袋" }, /containers\/bags\/pack/],
    [{ docType: "loot", chineseName: "秘银宝箱" }, /containers\/chest\/chest/],
    [{ docType: "equipment", englishName: "Lantern of Revealing" }, /sundries\/lights\/lantern/],
    [{ docType: "equipment", englishName: "Figurine of Wondrous Power" }, /commodities\/treasure\/figurine/],
    [{ docType: "equipment", chineseName: "夜视护目镜" }, /equipment\/head\/goggles/],
    [{ docType: "equipment", englishName: "Barrier Tattoo" }, /magic\/symbols\/rune/],
    [{ docType: "equipment", englishName: "Ioun Stone of Mastery" }, /commodities\/gems\/gem/],
    [{ docType: "equipment", chineseName: "奇异羽毛符记" }, /commodities\/materials\/feather/],
    [{ docType: "container", englishName: "Efficient Quiver" }, /containers\/ammunition\/arrows-quiver/],
    [{ docType: "equipment", englishName: "Carpet of Flying" }, /commodities\/cloth\/cloth/],
    [{ docType: "equipment", englishName: "Broom of Flying" }, /weapons\/staves\/broom/],
    [{ docType: "loot", englishName: "Star Ruby" }, /commodities\/gems\/gem/],
    [{ docType: "loot", chineseName: "古代金币" }, /commodities\/currency\/coins/],
    [{ docType: "equipment", englishName: "Mystery Key" }, /sundries\/misc\/key/],
    [{ docType: "equipment", englishName: "Mirror of Life Trapping" }, /sundries\/survival\/mirror/],
    [{ docType: "equipment", englishName: "Rope of Climbing" }, /sundries\/survival\/rope/],
    [{ docType: "equipment", englishName: "Dimensional Shackles" }, /sundries\/survival\/cuffs-shackles/],
  ];
  for (const [input, pattern] of slotCases) {
    const img = resolveItemDefaultIcon(input);
    assert.match(img, pattern, `Expected ${JSON.stringify(input)} -> "${img}" to match ${pattern}`);
    assert.ok(coreIcons.has(img));
  }
});

test("classes, subclasses, species, backgrounds, and bastion facilities resolve canonical dnd5e and core icons", () => {
  const srdClasses = [
    "barbarian", "bard", "cleric", "druid", "fighter", "monk",
    "paladin", "ranger", "rogue", "sorcerer", "warlock", "wizard",
  ];
  for (const cls of srdClasses) {
    assert.equal(resolveClassDefaultIcon({ englishName: cls }), `systems/dnd5e/icons/classes/${cls}.webp`);
  }
  assert.equal(resolveClassDefaultIcon({ chineseName: "奇械师" }), "icons/tools/smithing/anvil.webp");
  assert.equal(resolveClassDefaultIcon({ englishName: "Blood Hunter" }), "icons/skills/wounds/blood-drip-droplet-red.webp");
  assert.equal(resolveClassDefaultIcon({ englishName: "Pugilist" }), "icons/skills/melee/unarmed-punch-fist-yellow-red.webp");

  // 12 SRD subclasses + parent-class fallback
  const srdSubclasses = [
    ["Path of the Berserker", "berserker"],
    ["Champion", "champion"],
    ["Oath of Devotion", "devotion"],
    ["Draconic Sorcery", "draconic"],
    ["Evoker", "evoker"],
    ["The Fiend", "fiend"],
    ["Hunter", "hunter"],
    ["Circle of the Land", "land"],
    ["Life Domain", "life"],
    ["College of Lore", "lore"],
    ["Warrior of the Open Hand", "open-hand"],
    ["Thief", "thief"],
  ];
  for (const [name, slug] of srdSubclasses) {
    assert.equal(resolveSubclassDefaultIcon({ englishName: name }), `systems/dnd5e/icons/classes/${slug}.webp`);
  }
  assert.equal(
    resolveSubclassDefaultIcon({ englishName: "Battle Master", classIdentifier: "fighter" }),
    "systems/dnd5e/icons/classes/fighter.webp",
  );

  // SRD & common species
  assert.equal(resolveRaceDefaultIcon({ englishName: "Dragonborn" }), "systems/dnd5e/icons/species/dragonborn.webp");
  assert.equal(resolveRaceDefaultIcon({ englishName: "Drow" }), "systems/dnd5e/icons/species/drow.webp");
  assert.equal(resolveRaceDefaultIcon({ englishName: "Hill Dwarf" }), "systems/dnd5e/icons/species/dwarf.webp");
  assert.equal(resolveRaceDefaultIcon({ englishName: "High Elf" }), "systems/dnd5e/icons/species/elf-high.webp");
  assert.equal(resolveRaceDefaultIcon({ englishName: "Wood Elf" }), "systems/dnd5e/icons/species/elf-wood.webp");
  assert.equal(resolveRaceDefaultIcon({ englishName: "Forest Gnome" }), "systems/dnd5e/icons/species/gnome-forest.webp");
  assert.equal(resolveRaceDefaultIcon({ englishName: "Rock Gnome" }), "systems/dnd5e/icons/species/gnome-rock.webp");
  assert.equal(resolveRaceDefaultIcon({ englishName: "Goliath" }), "systems/dnd5e/icons/species/goliath.webp");
  assert.equal(resolveRaceDefaultIcon({ englishName: "Halfling" }), "systems/dnd5e/icons/species/halfling.webp");
  assert.equal(resolveRaceDefaultIcon({ englishName: "Human" }), "systems/dnd5e/icons/species/human.webp");
  assert.equal(resolveRaceDefaultIcon({ englishName: "Orc" }), "systems/dnd5e/icons/species/orc.webp");
  assert.equal(resolveRaceDefaultIcon({ englishName: "Tiefling" }), "systems/dnd5e/icons/species/tiefling-infernal.webp");
  assert.equal(resolveRaceDefaultIcon({ englishName: "Aasimar" }), "icons/magic/holy/angel-winged-humanoid-blue.webp");
  assert.equal(resolveRaceDefaultIcon({ englishName: "Warforged" }), "icons/creatures/magical/construct-iron-stomping-yellow.webp");
  assert.equal(resolveRaceDefaultIcon({ englishName: "Tabaxi" }), "icons/creatures/mammals/humanoid-cat-skulking-teal.webp");
  assert.equal(resolveRaceDefaultIcon({ englishName: "Tortle" }), "icons/creatures/reptiles/turtle-shell-glowing-green.webp");
  assert.equal(resolveRaceDefaultIcon({ englishName: "Harengon" }), "icons/creatures/mammals/rabbit-movement-glowing-green.webp");

  // SRD & common backgrounds
  assert.equal(resolveBackgroundDefaultIcon({ englishName: "Acolyte" }), "systems/dnd5e/icons/backgrounds/acolyte.webp");
  assert.equal(resolveBackgroundDefaultIcon({ englishName: "Criminal" }), "systems/dnd5e/icons/backgrounds/criminal.webp");
  assert.equal(resolveBackgroundDefaultIcon({ englishName: "Sage" }), "systems/dnd5e/icons/backgrounds/sage.webp");
  assert.equal(resolveBackgroundDefaultIcon({ englishName: "Soldier" }), "systems/dnd5e/icons/backgrounds/soldier.webp");
  assert.equal(resolveBackgroundDefaultIcon({ englishName: "Sailor" }), "icons/skills/trades/profession-sailing-ship.webp");

  // Bastion facility icons via convertFeatureRecord
  const arcaneStudy = convertFeatureRecord(
    /** @type {any} */ (makeGenericRecordFromShorthand("bastion", {
      id: "facility:xdmg:arcane-study",
      source: "XDMG",
      rulesEdition: "2024",
      englishName: "Arcane Study",
      chineseName: "奥术书房",
      library: "official",
      english: { name: "Arcane Study", source: "XDMG", orders: ["craft"], entries: ["A quiet study."] },
      chinese: { name: "奥术书房", ENG_name: "Arcane Study", source: "XDMG", entries: ["安静的书房。"] },
    })),
    { snapshotId: "snap-bastion" },
  ).document;
  assert.equal(arcaneStudy.img, "systems/dnd5e/icons/svg/facilities/craft.svg");
  assert.equal(
    resolveFeatureDefaultIcon({ prop: "bastion", englishName: "Barracks", facilityOrders: ["recruit"] }),
    "systems/dnd5e/icons/svg/facilities/recruit.svg",
  );
  assert.equal(
    resolveFeatureDefaultIcon({ prop: "bastion", englishName: "Garden", facilityOrders: ["harvest"] }),
    "systems/dnd5e/icons/svg/facilities/harvest.svg",
  );
});

test("monster natural weapons, differentiated breath weapons, traits, and ecosystem virtual previews resolve vivid core icons", () => {
  // Differentiated breath weapons across all 7 requested damage types
  assert.equal(
    resolveMonsterFeatureDefaultIcon({ englishName: "Fire Breath", damageTypes: ["fire"] }),
    MONSTER_BREATH_ICON_BY_DAMAGE.fire,
  );
  assert.equal(
    resolveMonsterFeatureDefaultIcon({ englishName: "Cold Breath", damageTypes: ["cold"] }),
    MONSTER_BREATH_ICON_BY_DAMAGE.cold,
  );
  assert.equal(
    resolveMonsterFeatureDefaultIcon({ englishName: "Lightning Breath", damageTypes: ["lightning"] }),
    MONSTER_BREATH_ICON_BY_DAMAGE.lightning,
  );
  assert.equal(
    resolveMonsterFeatureDefaultIcon({ englishName: "Acid Breath", damageTypes: ["acid"] }),
    MONSTER_BREATH_ICON_BY_DAMAGE.acid,
  );
  assert.equal(
    resolveMonsterFeatureDefaultIcon({ englishName: "Poison Breath", damageTypes: ["poison"] }),
    MONSTER_BREATH_ICON_BY_DAMAGE.poison,
  );
  assert.equal(
    resolveMonsterFeatureDefaultIcon({ chineseName: "暗蚀吐息", damageTypes: ["necrotic"] }),
    MONSTER_BREATH_ICON_BY_DAMAGE.necrotic,
  );
  assert.equal(
    resolveMonsterFeatureDefaultIcon({ englishName: "Radiant Breath", damageTypes: ["radiant"] }),
    MONSTER_BREATH_ICON_BY_DAMAGE.radiant,
  );

  // Natural weapons & creature traits
  assert.match(resolveMonsterFeatureDefaultIcon({ englishName: "Bite", isWeapon: true }), /fangs-teeth-bite/);
  assert.match(resolveMonsterFeatureDefaultIcon({ chineseName: "利爪", isWeapon: true }), /claw-talons/);
  assert.match(resolveMonsterFeatureDefaultIcon({ englishName: "Tail", isWeapon: true }), /tail-strike/);
  assert.match(resolveMonsterFeatureDefaultIcon({ englishName: "Slam", isWeapon: true }), /unarmed-punch-fist/);
  assert.match(resolveMonsterFeatureDefaultIcon({ englishName: "Gore", isWeapon: true }), /bull-head-horns/);
  assert.match(resolveMonsterFeatureDefaultIcon({ englishName: "Tentacle", isWeapon: true }), /tentacles-suctioncups/);
  assert.match(resolveMonsterFeatureDefaultIcon({ englishName: "Pseudopod", isWeapon: true }), /pseudopod/);
  assert.match(resolveMonsterFeatureDefaultIcon({ englishName: "Wing Attack" }), /wing-batlike/);
  assert.match(resolveMonsterFeatureDefaultIcon({ englishName: "Sting", isWeapon: true }), /stinger-poison/);
  assert.match(resolveMonsterFeatureDefaultIcon({ englishName: "Constrict", isWeapon: true }), /debuff-chains-ropes/);
  assert.match(resolveMonsterFeatureDefaultIcon({ englishName: "Rock", isWeapon: true, isRanged: true }), /projectile-boulder/);
  assert.match(resolveMonsterFeatureDefaultIcon({ englishName: "Multiattack" }), /strike-weapons/);
  assert.match(resolveMonsterFeatureDefaultIcon({ englishName: "Frightful Presence" }), /fear-fright/);
  assert.match(resolveMonsterFeatureDefaultIcon({ englishName: "Legendary Resistance" }), /shield-barrier-deflect/);
  assert.match(resolveMonsterFeatureDefaultIcon({ englishName: "Spellcasting", section: "spellcasting" }), /runes-star-pentagon/);
  assert.match(resolveMonsterFeatureDefaultIcon({ englishName: "Teleport" }), /portal-vortex/);
  assert.match(resolveMonsterFeatureDefaultIcon({ englishName: "Regeneration" }), /heart-cross/);
  assert.match(resolveMonsterFeatureDefaultIcon({ englishName: "Pack Tactics" }), /wolf-heads/);
  assert.match(resolveMonsterFeatureDefaultIcon({ englishName: "Web" }), /web-spider/);
  assert.match(resolveMonsterFeatureDefaultIcon({ englishName: "Swallow" }), /mouth-teeth-rows/);
  assert.match(resolveMonsterFeatureDefaultIcon({ chineseName: "震耳咆哮" }), /lion-roar/);

  // End-to-end convertMonsterRecord + corpus-linter check
  const whiteDragon = convertMonsterRecord(
    /** @type {any} */ (makeMonsterRecordFromShorthand({
      id: "monster:xmm:adult-white-dragon",
      source: "XMM",
      rulesEdition: "2024",
      englishName: "Adult White Dragon",
      chineseName: "成年白龙",
      library: "official",
      pairingStatus: "bilingual",
      english: {
        name: "Adult White Dragon",
        source: "XMM",
        size: ["H"],
        type: "dragon",
        ac: [18],
        hp: { average: 200, formula: "16d12 + 96" },
        cr: "13",
        trait: [{ name: "Legendary Resistance (3/Day)", entries: ["Choose to succeed."] }],
        action: [
          { name: "Multiattack", entries: ["The dragon makes three Rend attacks."] },
          { name: "Rend", entries: ["{@atk mw} {@hit 11} to hit, reach 10 ft., one target. {@h}13 ({@damage 2d6 + 6}) slashing damage."] },
          { name: "Cold Breath {@recharge 5}", entries: ["60-foot cone, {@dc 19} Constitution saving throw, taking 54 ({@damage 12d8}) cold damage on a failed save, or half as much damage on a successful one."] },
        ],
      },
      chinese: null,
    })),
    { snapshotId: "snap-dragon" },
  ).document;

  const coldBreath = whiteDragon.items.find(i => i.name === "Cold Breath");
  const rend = whiteDragon.items.find(i => i.name === "Rend");
  assert.equal(coldBreath?.img, MONSTER_BREATH_ICON_BY_DAMAGE.cold);
  assert.equal(rend?.img, "icons/creatures/claws/claw-talons-yellow-red.webp");

  // Ecosystem virtual index shapes show enriched icons without shard fetches
  const spellPreview = reconstructSpellIndexShape({
    key: "spell|xphb|shield",
    bucket: "01",
    source: "XPHB",
    rulesEdition: "2024",
    library: "official",
    pairingStatus: "bilingual",
    englishName: "Shield",
    chineseName: "护盾术",
    level: 1,
    school: "A",
    ritual: false,
    concentration: false,
    hasSideData: false,
  });
  assert.equal(spellPreview.img, "icons/magic/defensive/shield-barrier-deflect-teal.webp");

  const spellPreviewOverride = reconstructSpellIndexShape(
    {
      key: "spell|xphb|shield",
      bucket: "01",
      source: "XPHB",
      rulesEdition: "2024",
      library: "official",
      pairingStatus: "bilingual",
      englishName: "Shield",
      chineseName: "护盾术",
      level: 1,
      school: "A",
      ritual: false,
      concentration: false,
      hasSideData: false,
    },
    { defaultImg: "assets/custom/shield.webp" },
  );
  assert.equal(spellPreviewOverride.img, "assets/custom/shield.webp");

  const classPreview = reconstructGenericEntityIndexShape({
    key: "class|xphb|wizard",
    prop: "class",
    bucket: "01",
    source: "XPHB",
    rulesEdition: "2024",
    library: "official",
    pairingStatus: "bilingual",
    englishName: "Wizard",
    chineseName: "法师",
  });
  assert.equal(classPreview.img, "systems/dnd5e/icons/classes/wizard.webp");

  const itemPreview = reconstructGenericEntityIndexShape({
    key: "item|xphb|longsword",
    prop: "item",
    bucket: "01",
    source: "XPHB",
    rulesEdition: "2024",
    library: "official",
    pairingStatus: "bilingual",
    englishName: "Longsword",
    chineseName: "长剑",
    itemType: "M|XPHB",
  });
  assert.equal(itemPreview.type, "weapon");
  assert.equal(itemPreview.img, WEAPON_BASE_ICON_MAP.longsword);

  const monsterPreview = reconstructMonsterIndexShape({
    key: "monster|hw|krall",
    bucket: "01",
    source: "HW",
    rulesEdition: "2014",
    library: "third-party",
    pairingStatus: "bilingual",
    englishName: "Krall, the Scavenger King",
    chineseName: "Krall，拾荒者之王",
    cr: "2",
    crNumeric: 2,
    type: "humanoid",
    size: "S",
    hasSpellcasting: false,
    hasLegendary: false,
    hasSideData: false,
  });
  assert.equal(monsterPreview.img, "icons/creatures/mammals/rodent-rat-diseaed-gray.webp");

  // Full corpus-linter validation across converted documents of every converter family
  const sampleDocs = [
    { document: whiteDragon },
    {
      document: convertItemRecord(
        /** @type {any} */ (makeGenericRecordFromShorthand("item", {
          id: "item:xdmg:brooch-of-shielding",
          source: "XDMG",
          rulesEdition: "2024",
          englishName: "Brooch of Shielding",
          chineseName: "护盾胸针",
          library: "official",
          pairingStatus: "bilingual",
          english: { name: "Brooch of Shielding", source: "XDMG", wondrous: true, rarity: "uncommon", entries: ["Force resistance."] },
          chinese: null,
          sideData: { name: "Brooch of Shielding", source: "XDMG", img: "icons/commodities/treasure/broach-shield-grey.webp" },
        })),
        { snapshotId: "snap-lint" },
      ).document,
    },
    {
      document: convertClassRecord(
        /** @type {any} */ (makeGenericRecordFromShorthand("class", {
          id: "class:xphb:paladin",
          source: "XPHB",
          rulesEdition: "2024",
          englishName: "Paladin",
          chineseName: "圣武士",
          library: "official",
          pairingStatus: "bilingual",
          english: { name: "Paladin", source: "XPHB", hd: { number: 1, faces: 10 }, proficiency: ["wis", "cha"] },
          chinese: null,
        })),
        { snapshotId: "snap-lint" },
      ).document,
    },
    {
      document: convertSubclassRecord(
        /** @type {any} */ (makeGenericRecordFromShorthand("subclass", {
          id: "subclass:xphb:paladin:devotion",
          source: "XPHB",
          rulesEdition: "2024",
          englishName: "Oath of Devotion",
          chineseName: "奉献之誓",
          library: "official",
          pairingStatus: "bilingual",
          english: { name: "Oath of Devotion", shortName: "Devotion", className: "Paladin", classSource: "XPHB", source: "XPHB" },
          chinese: null,
        })),
        { snapshotId: "snap-lint" },
      ).document,
    },
    {
      document: convertRaceRecord(
        /** @type {any} */ (makeGenericRecordFromShorthand("race", {
          id: "species:xphb:tiefling",
          source: "XPHB",
          rulesEdition: "2024",
          englishName: "Tiefling",
          chineseName: "提夫林",
          library: "official",
          pairingStatus: "bilingual",
          english: { name: "Tiefling", source: "XPHB", size: ["M"], speed: 30 },
          chinese: null,
        })),
        { snapshotId: "snap-lint" },
      ).document,
    },
    {
      document: convertBackgroundRecord(
        /** @type {any} */ (makeGenericRecordFromShorthand("background", {
          id: "background:xphb:sage",
          source: "XPHB",
          rulesEdition: "2024",
          englishName: "Sage",
          chineseName: "智者",
          library: "official",
          pairingStatus: "bilingual",
          english: { name: "Sage", source: "XPHB", entries: ["You spent your formative years traveling between manors and monasteries."] },
          chinese: null,
        })),
        { snapshotId: "snap-lint" },
      ).document,
    },
    {
      document: convertTableRecord(
        /** @type {any} */ (makeGenericRecordFromShorthand("table", {
          id: "table:xphb:trinkets",
          source: "XPHB",
          rulesEdition: "2024",
          englishName: "Trinkets",
          chineseName: "饰品",
          library: "official",
          pairingStatus: "bilingual",
          english: { name: "Trinkets", source: "XPHB", colLabels: ["1d8", "Trinket"], rows: [["1", "A clockwork goldbeetle."], ["2–8", "A tiny silver bell."]] },
          chinese: null,
        })),
        { snapshotId: "snap-lint" },
      ).document,
    },
  ];
  const lintReport = lintConvertedCorpus(/** @type {any} */ (sampleDocs));
  assert.equal(lintReport.errorCount, 0);
});

test("regression: spell and feature resolution avoids batch-stamped school buckets and maps bilingual elements accurately", () => {
  // Exact live regressions observed in Slow Insert:
  assert.equal(
    resolveSpellDefaultIcon({ school: "V", englishName: "Ice Arrow", chineseName: "冰箭" }),
    "icons/magic/water/projectile-arrow-ice-gray-blue.webp",
  );
  assert.equal(
    resolveSpellDefaultIcon({ school: "T", englishName: "Ice Weapon", chineseName: "冰霜武器" }),
    "icons/magic/water/strike-weapon-blade-ice-blue.webp",
  );
  assert.equal(
    resolveSpellDefaultIcon({ school: "I", englishName: "Shadow Knife", chineseName: "暗影匕首" }),
    "icons/skills/melee/strike-dagger-arcane-pink.webp",
  );
  assert.equal(
    resolveSpellDefaultIcon({ school: "T", englishName: "Arcing Arrow", chineseName: "弧光箭" }),
    "icons/skills/ranged/arrow-flying-spiral-blue.webp",
  );
  assert.equal(
    resolveSpellDefaultIcon({ school: "V", englishName: "Aganazzar's Scorcher", chineseName: "阿迦纳萨喷火术" }),
    "icons/magic/fire/projectile-fireball-smoke-orange.webp",
  );
  assert.equal(
    resolveSpellDefaultIcon({ school: "N", englishName: "Abi-Dalzim's Horrid Wilting", chineseName: "亚比达奇凋死术" }),
    "icons/magic/unholy/strike-body-explode-disintegrate.webp",
  );
  assert.equal(
    resolveSpellDefaultIcon({ school: "C", chineseName: "奥术涂鸦" }),
    "icons/magic/symbols/runes-carved-stone-purple.webp",
  );
  assert.equal(
    resolveSpellDefaultIcon({ school: "A", chineseName: "绊不倒" }),
    "icons/magic/defensive/shield-barrier-glowing-triangle-blue.webp",
  );
  assert.equal(
    resolveSpellDefaultIcon({ school: "T", chineseName: "叶盾" }),
    "icons/magic/nature/barrier-shield-wood-vines.webp",
  );
  assert.equal(
    resolveSpellDefaultIcon({ school: "A", chineseName: "血色盾牌" }),
    "icons/magic/defensive/shield-barrier-flaming-pentagon-red.webp",
  );

  // Opaque spell title falls back to damageType / healing before school SVG
  assert.equal(
    resolveSpellDefaultIcon({ school: "V", englishName: "Xylophone Formula", damageTypes: ["cold"] }),
    "icons/magic/water/snowflake-ice-blue-white.webp",
  );
  assert.equal(
    resolveSpellDefaultIcon({ school: "T", englishName: "Quiet Benediction", isHealing: true }),
    "icons/magic/life/heart-cross-strong-green.webp",
  );

  // Feature bilingual semantic rules and Chinese parent class fallback
  assert.equal(
    resolveFeatureDefaultIcon({ prop: "classFeature", chineseName: "幻术师魔法特性", className: "法师" }),
    "icons/magic/defensive/illusion-evasion-echo-purple.webp",
  );
  assert.equal(
    resolveFeatureDefaultIcon({ prop: "classFeature", chineseName: "高阶秘传", className: "法师" }),
    "systems/dnd5e/icons/classes/wizard.webp",
  );
});
