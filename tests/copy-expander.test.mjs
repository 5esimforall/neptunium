import test from "node:test";
import assert from "node:assert/strict";

import { expandMonsterCopies } from "../module/scripts/domain/builder/copy-expander.mjs";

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
