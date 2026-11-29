import test from "node:test";
import assert from "node:assert/strict";

import { expandMonsterCopies } from "../tools/lib/copy-expander.mjs";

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
