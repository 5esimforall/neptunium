import test from "node:test";
import assert from "node:assert/strict";

import {
  expandEntityCopies,
  expandMonsterCopies,
} from "../module/scripts/domain/builder/copy-expander.mjs";
import {
  buildSpecificVariantRaw,
  canCombineMagicVariant,
} from "../module/scripts/domain/builder/magic-variant-expander.mjs";

test("expandMonsterCopies resolves multi-level _copy inheritance, _preserve, _templates, and _mod modes", () => {
  const templates = [
    {
      name: "Vampire Spawn Template",
      source: "MM",
      apply: {
        _root: { alignment: ["N", "E"] },
        _mod: {
          trait: { mode: "appendIfNotExistsArr", items: [{ name: "Regeneration", entries: ["Heals 10 HP."] }] },
        },
      },
    },
  ];

  const records = [
    {
      library: "official",
      raw: {
        name: "Base Mage",
        source: "MM",
        size: ["M"],
        cr: "5",
        str: 10,
        dex: 12,
        int: 16,
        wis: 12,
        skill: { arcana: "+5" },
        senses: ["darkvision 60 ft."],
        trait: [
          { name: "Arcane Ward", entries: ["Base Mage absorbs damage."] },
          { name: "RemoveMe", entries: ["Temporary trait."] },
        ],
        action: [
          { name: "Staff", entries: ["{@atk mw} {@hit 4} to hit, {@h}5 ({@damage 1d6 + 2}) bludgeoning damage."] },
        ],
        spellcasting: [
          {
            name: "Spellcasting",
            ability: "int",
            will: ["{@spell fire bolt}"],
            daily: { "1": ["{@spell shield}"] },
          },
        ],
        fluff: { note: "unpreserved" },
      },
    },
    {
      library: "official",
      raw: {
        name: "Scholar Adepts",
        source: "TEST",
        _copy: {
          name: "Base Mage",
          source: "MM",
          _templates: [{ name: "Vampire Spawn Template", source: "MM" }],
          _preserve: { fluff: true },
          _mod: {
            "*": { mode: "replaceTxt", replace: "Base Mage", with: "Scholar Adept" },
            trait: [
              { mode: "removeArr", names: "RemoveMe" },
              { mode: "prependArr", items: { name: "Keen Eye", entries: ["First trait."] } },
            ],
            action: {
              mode: "replaceArr",
              replace: "Staff",
              items: { name: "Rod", entries: ["{@atk mw} {@hit 5} to hit."] },
            },
            skill: { mode: "addSkills", skills: { perception: 1, investigation: 2 } },
            senses: { mode: "addSenses", senses: { type: "blindsight", range: 30 } },
            spellcasting: { mode: "addSpells", will: ["{@spell light}"] },
            size: { mode: "maxSize", max: "S" },
          },
        },
      },
    },
    {
      library: "official",
      raw: {
        name: "Grand Scholar",
        source: "TEST",
        _copy: {
          name: "Scholar Adepts",
          source: "TEST",
          _mod: {
            _: { mode: "scalarAddProp", prop: "str", scalar: 2 },
            action: { mode: "scalarAddHit", scalar: 2 },
          },
        },
      },
    },
  ];

  const { expanded, skipped } = expandMonsterCopies(records, templates);
  assert.equal(skipped.length, 0);
  assert.equal(expanded.length, 3);

  const scholar = expanded[1].raw;
  assert.deepEqual(scholar.size, ["S"]);
  assert.deepEqual(scholar.alignment, ["N", "E"]);
  assert.equal(scholar.skill.arcana, "+5");
  assert.equal(scholar.skill.perception, "+4");
  assert.equal(scholar.skill.investigation, "+9");
  assert.ok(scholar.senses.includes("blindsight 30 ft."));
  assert.equal(scholar.trait[0].name, "Keen Eye");
  assert.equal(scholar.trait.some(t => t.name === "RemoveMe"), false);
  assert.match(scholar.trait[1].entries[0], /Scholar Adept absorbs/);
  assert.equal(scholar.trait.some(t => t.name === "Regeneration"), true);
  assert.equal(scholar.action[0].name, "Rod");
  assert.ok(scholar.spellcasting[0].will.includes("{@spell light}"));

  const grand = expanded[2].raw;
  assert.equal(grand.str, 12);
  assert.match(grand.action[0].entries[0], /\{@hit 7\}/);
});

test("expandMonsterCopies detects copy cycles and missing parents cleanly", () => {
  const records = [
    { library: "official", raw: { name: "Loop A", source: "X", _copy: { name: "Loop B", source: "X" } } },
    { library: "official", raw: { name: "Loop B", source: "X", _copy: { name: "Loop A", source: "X" } } },
    { library: "official", raw: { name: "Orphan", source: "X", _copy: { name: "Missing", source: "X" } } },
  ];

  const { expanded, skipped } = expandMonsterCopies(records);
  assert.equal(expanded.length, 0);
  assert.equal(skipped.length, 3);
  assert.ok(skipped.some(r => r.reason === "copy-cycle-detected"));
  assert.ok(skipped.some(r => r.reason === "copy-parent-not-found"));
});

test("expandMonsterCopies resolves Plutonium variable templates, MERGE_REQUIRES_PRESERVE_BASE, null deletion, and advanced _mod modes", () => {
  const { expanded, skipped } = expandMonsterCopies([
    {
      library: "official",
      raw: {
        name: "Ancient Red Dragon, The Dread",
        shortName: "the dread dragon",
        source: "MM",
        size: ["G"],
        cr: "24",
        str: 30,
        dex: 10,
        con: 29,
        int: 18,
        wis: 15,
        cha: 23,
        xp: 62000,
        variant: [{ name: "Variant Rule", entries: ["Optional."] }],
        legendaryGroup: { name: "Red Dragon", source: "MM" },
        soundClip: { type: "internal", path: "bestiary/red-dragon.mp3" },
        legendary: [{ name: "Tail", entries: ["Tail strike {@dc 20}."] }],
        action: [
          { name: "Claw", entries: ["{@atk mw} {@hit 17} to hit. {@h}{@damage 2d6 + 10} slashing."] },
          { name: "OldAction", entries: ["Deprecated."] },
        ],
        spellcasting: [
          {
            name: "Spellcasting",
            daily: { "1": ["{@spell fireball}", "{@spell darkness}"] },
          },
        ],
      },
    },
    {
      library: "official",
      raw: {
        name: "Lesser Ember Drake",
        shortName: true,
        source: "TEST",
        cr: "5",
        con: 16,
        variant: null,
        _copy: {
          name: "Ancient Red Dragon, The Dread",
          source: "MM",
          _mod: {
            "*": { mode: "replaceTxt", replace: "Ancient Red Dragon", with: "<$title_short_name$>" },
            "_": [
              { mode: "setProp", prop: "alignment", value: ["C", "N"] },
              { mode: "calculateProp", prop: "hpMaxCalc", formula: "10 + <$con_mod$>" },
              { mode: "scalarMultProp", prop: "int", scalar: 0.5, floor: true },
              { mode: "prefixSuffixStringProp", prop: "source", prefix: "X", suffix: "!" },
              { mode: "addAllSaves", saves: 1 },
              { mode: "addAllSkills", skills: 0.5 },
              { mode: "scalarMultXp", scalar: 0.5, floor: true },
            ],
            action: [
              { mode: "removeArr", names: "OldAction" },
              { mode: "replaceName", replace: "Claw", with: "Talon <$dc__con$> / <$to_hit__str$> (<$damage_avg__2*3.5 + str$>)" },
              { mode: "scalarAddDc", scalar: 1 },
            ],
            spellcasting: [
              { mode: "replaceSpells", daily: { "1": [{ replace: "{@spell fireball}", with: "{@spell lightning bolt}" }] } },
              { mode: "removeSpells", daily: { "1": ["{@spell darkness}"] } },
            ],
          },
        },
      },
    },
  ]);

  assert.equal(skipped.length, 0);
  assert.equal(expanded.length, 2);

  const drake = expanded[1].raw;
  // MERGE_REQUIRES_PRESERVE_BASE: legendaryGroup & soundClip dropped when not in _preserve; variant explicit null removed
  assert.equal(drake.legendaryGroup, undefined);
  assert.equal(drake.soundClip, undefined);
  assert.equal(drake.variant, undefined);
  assert.equal(drake.legendary.length, 1);

  assert.deepEqual(drake.alignment, ["C", "N"]);
  assert.equal(drake.hpMaxCalc, 13);
  assert.equal(drake.int, 9);
  assert.equal(drake.source, "XTEST!");
  assert.equal(drake.save.con, "+6"); // PB 3 + CON +3
  assert.equal(drake.skill.stealth, "+1"); // floor(0.5*3)=1 + DEX 0
  assert.equal(drake.cr.xp, 900); // CR 5 base XP 1800 * 0.5
  assert.equal(drake.action[0].name, "Talon 14 / +13 (17)");
  assert.deepEqual(drake.spellcasting[0].daily["1"], ["{@spell lightning bolt}"]);
});

test("expandEntityCopies handles composite keys, magicvariant inherits.source, standalone _mod, and ENG_name safety", () => {
  // 1. Subclass & subclassFeature composite parent isolation (same source + name across PHB vs XPHB/EFA)
  const scfRes = expandEntityCopies(
    [
      {
        library: "english",
        raw: {
          name: "Channel Divinity: Touch of Death",
          source: "DMG",
          className: "Cleric",
          classSource: "PHB",
          subclassShortName: "Death",
          subclassSource: "DMG",
          level: 2,
          page: 97,
          entries: ["PHB level 2 base text."],
        },
      },
      {
        library: "english",
        raw: {
          name: "Channel Divinity: Touch of Death",
          source: "DMG",
          className: "Cleric",
          classSource: "XPHB",
          subclassShortName: "Death",
          subclassSource: "DMG",
          level: 3,
          _copy: {
            name: "Channel Divinity: Touch of Death",
            source: "DMG",
            className: "Cleric",
            classSource: "PHB",
            subclassShortName: "Death",
            subclassSource: "DMG",
            level: 2,
            _preserve: { page: true },
            _mod: {
              entries: { mode: "appendArr", items: "XPHB level 3 addendum." },
            },
          },
        },
      },
    ],
    { prop: "subclassFeature" },
  );
  assert.equal(scfRes.skipped.length, 0);
  assert.equal(scfRes.expanded[1].raw.page, 97);
  assert.deepEqual(scfRes.expanded[1].raw.entries, ["PHB level 2 base text.", "XPHB level 3 addendum."]);

  // 2. Magicvariant copying another magicvariant whose source lives in `inherits.source`, plus item lootTables/tier _preserve
  const itemRes = expandEntityCopies(
    [
      {
        library: "english",
        subprop: "magicvariant",
        raw: {
          name: "Weapon of Warning",
          requires: [{ weapon: true }],
          inherits: {
            nameSuffix: " of Warning",
            source: "XDMG",
            rarity: "uncommon",
            entries: ["Warns of danger."],
          },
        },
      },
      {
        library: "english",
        subprop: "magicvariant",
        raw: {
          name: "Studious Blade of the Guardian",
          source: "AU",
          _copy: {
            name: "Weapon of Warning",
            source: "XDMG",
            _mod: {
              "inherits.namePrefix": { mode: "setProp", value: "Studious " },
              "inherits.nameSuffix": { mode: "setProp", value: " of the Guardian" },
              "inherits.source": { mode: "setProp", value: "AU" },
              "inherits.rarity": { mode: "setProp", value: "rare" },
            },
          },
        },
      },
      {
        library: "english",
        subprop: "item",
        raw: {
          name: "Base Relic",
          source: "DMG",
          tier: "major",
          lootTables: ["Magic Item Table G"],
          entries: ["Relic glow."],
        },
      },
      {
        library: "english",
        subprop: "item",
        raw: {
          name: "Derived Relic",
          source: "EGW",
          _copy: { name: "Base Relic", source: "DMG" },
          _mod: {
            "*": { mode: "replaceTxt", replace: "Relic", with: "Derived Relic" },
          },
        },
      },
    ],
    { prop: "item" },
  );
  assert.equal(itemRes.skipped.length, 0);
  assert.equal(itemRes.expanded[1].raw.inherits.source, "AU");
  assert.equal(itemRes.expanded[1].raw.inherits.rarity, "rare");
  assert.equal(itemRes.expanded[3].raw.tier, undefined);
  assert.equal(itemRes.expanded[3].raw.lootTables, undefined);
  assert.deepEqual(itemRes.expanded[3].raw.entries, ["Derived Relic glow."]);

  // 3. Standalone top-level `_mod` without `_copy` and Chinese `ENG_name` guard on renamed vs inherited-name child
  const zhSpellRes = expandEntityCopies(
    [
      {
        library: "official",
        raw: {
          name: "火球术",
          ENG_name: "Fireball",
          source: "PHB",
          level: 3,
          school: "V",
          entries: ["基础火焰爆炸。"],
        },
      },
      {
        library: "ours",
        raw: {
          name: "强效火球术",
          source: "Ours",
          _copy: { name: "火球术", ENG_name: "Fireball", source: "PHB" },
        },
      },
      {
        library: "third-party",
        raw: {
          source: "ReprintBook",
          _copy: { name: "火球术", ENG_name: "Fireball", source: "PHB" },
        },
      },
      {
        library: "ours",
        raw: {
          name: "独立改写法术",
          source: "Ours",
          level: 1,
          school: "A",
          entries: ["旧文本。"],
          _mod: {
            entries: { mode: "appendArr", items: "追加文本。" },
          },
        },
      },
    ],
    { prop: "spell" },
  );
  assert.equal(zhSpellRes.skipped.length, 0);
  // Renamed child without own ENG_name must NOT steal parent's ENG_name ("Fireball")
  assert.equal(zhSpellRes.expanded[1].raw.ENG_name, undefined);
  assert.equal(zhSpellRes.expanded[1].raw.school, "V");
  // Child omitting `name` inherits both `name` and `ENG_name`
  assert.equal(zhSpellRes.expanded[2].raw.name, "火球术");
  assert.equal(zhSpellRes.expanded[2].raw.ENG_name, "Fireball");
  // Standalone `_mod` applied and deleted cleanly
  assert.equal(zhSpellRes.expanded[3].raw._mod, undefined);
  assert.deepEqual(zhSpellRes.expanded[3].raw.entries, ["旧文本。", "追加文本。"]);
});

test("canCombineMagicVariant and buildSpecificVariantRaw implement 5etools specific variant synthesis", () => {
  const longswordPhb = {
    name: "Longsword",
    source: "PHB",
    edition: "classic",
    type: "M",
    weapon: true,
    sword: true,
    dmg1: "1d8",
    dmg2: "1d10",
    dmgType: "S",
    property: ["V", "H"],
    weight: 3,
    value: 1500,
    srd: true,
    page: 149,
    vulnerable: ["fire", "cold"],
  };
  const longswordXphb = { ...longswordPhb, source: "XPHB", edition: "one", mastery: ["Sap|XPHB"] };
  const arrowPack = { name: "Arrows (20)", source: "PHB", edition: "classic", type: "A", packContents: [{ item: "arrow|phb", quantity: 20 }] };

  const warningDmg = {
    name: "Weapon of Warning",
    edition: "classic",
    requires: [{ weapon: true }],
    excludes: { net: true },
    inherits: {
      namePrefix: "Vigilant ",
      nameRemove: "sword",
      nameSuffix: "blade of Warning",
      source: "DMG",
      page: 213,
      rarity: "uncommon",
      bonusWeapon: "+1",
      propertyAdd: ["F"],
      propertyRemove: ["H"],
      valueExpression: "[[baseItem.value]] + 50000",
      weightExpression: "[[item.weight]] * 0.5",
      resist: ["fire"],
      entries: [
        "This {=baseName/l} deals {=dmgType} damage ({=baseName/a} {=baseName/t}) with a {=bonusWeapon} bonus.",
      ],
    },
  };
  const xdmgPlus1 = {
    name: "+1 Weapon",
    requires: [{ weapon: true }],
    inherits: { namePrefix: "+1 ", source: "XDMG", rarity: "uncommon", bonusWeapon: "+1" },
  };
  const emptyReqBug = {
    name: "Broken Variant",
    requires: [{}],
    inherits: { namePrefix: "Broken ", source: "BREW" },
  };

  // Edition & packContents & empty requirement guards
  assert.equal(canCombineMagicVariant(longswordPhb, warningDmg), true);
  assert.equal(canCombineMagicVariant(longswordXphb, warningDmg), false); // one base vs classic variant rejected
  assert.equal(canCombineMagicVariant(longswordPhb, xdmgPlus1), false); // classic base vs null/one variant rejected
  assert.equal(canCombineMagicVariant(longswordXphb, xdmgPlus1), true);
  assert.equal(canCombineMagicVariant(arrowPack, { requires: [{ type: "A" }], inherits: { source: "DMG" } }), false);
  assert.equal(canCombineMagicVariant(longswordXphb, emptyReqBug), false);
  assert.equal(canCombineMagicVariant({ ...longswordPhb, net: true }, warningDmg), false);

  const enSpec = buildSpecificVariantRaw(longswordPhb, warningDmg, { lang: "en" });
  assert.equal(enSpec.name, "Vigilant Longblade of Warning");
  assert.equal(enSpec.source, "DMG");
  assert.equal(enSpec.page, 213);
  assert.equal(enSpec.srd, undefined); // Base SRD stripped; inherits had no srd
  assert.equal(enSpec.baseItem, "longsword|phb");
  assert.deepEqual(enSpec.genericVariant, { name: "Weapon of Warning", source: "DMG" });
  assert.equal(enSpec.value, 51500);
  assert.equal(enSpec.weight, 1.5);
  assert.deepEqual(enSpec.property, ["V", "F"]);
  assert.deepEqual(enSpec.vulnerable, ["cold"]); // "fire" moved from vulnerable to resist
  assert.deepEqual(enSpec.resist, ["fire"]);
  assert.equal(
    enSpec.entries[0],
    "This longsword deals slashing damage (a Longsword) with a +1 bonus.",
  );

  // Chinese single-character base weapon with `"警戒"` prefix inserts `"之"` (`site.zip` rule)
  const zhJian = { name: "剑", ENG_name: "Sword", source: "PHB", type: "M", weapon: true, dmgType: "S" };
  const zhChangJian = { name: "长剑", ENG_name: "Longsword", source: "PHB", type: "M", weapon: true, dmgType: "S" };
  const zhWarning = {
    name: "警戒武器",
    ENG_name: "Weapon of Warning",
    requires: [{ weapon: true }],
    inherits: {
      namePrefix: "警戒",
      source: "DMG",
      entries: ["造成{=dmgType}伤害。"],
    },
  };
  const zhSpecSingle = buildSpecificVariantRaw(zhJian, zhWarning, { lang: "zh" });
  const zhSpecMulti = buildSpecificVariantRaw(zhChangJian, zhWarning, { lang: "zh" });
  assert.equal(zhSpecSingle.name, "警戒之剑");
  assert.equal(zhSpecMulti.name, "警戒长剑");
  assert.equal(zhSpecMulti.entries[0], "造成挥砍伤害。");
});
