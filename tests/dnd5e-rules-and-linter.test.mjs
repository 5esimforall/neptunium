import test from "node:test";
import assert from "node:assert/strict";

import { getCoreIconsSet, isValidFoundryIconPath as isValidCoreIconPath } from "../tools/lib/core-icons.mjs";
import { lintConvertedCorpus, lintSingleDocument } from "../tools/lib/corpus-linter.mjs";
import {
  applyAttackOtherActivityPolicy,
  hasBareFunctionDice,
  isValidFoundryIconPath,
  normalizeActiveEffectChangeKey,
  normalizeConsumptionTargets,
  normalizeDnd5eFormula,
  resolveCanonicalResourceIdentifier,
  sanitizeDamagePart,
  sanitizeIconPath,
  sanitizeInnateSpellActivities,
  wrapBareFunctionDice,
} from "../module/scripts/domain/dnd5e/dnd5e-rules.mjs";

test("offline core-icons manifest has all 6,563 icons and runtime sanitizeIconPath stays lightweight and safe", () => {
  const icons = getCoreIconsSet();
  assert.equal(icons.size, 6563);
  assert.equal(isValidCoreIconPath("icons/weapons/bows/shortbow-recurve-leather.webp"), true);
  assert.equal(isValidCoreIconPath("systems/dnd5e/icons/svg/items/spell.svg"), true);
  assert.equal(isValidCoreIconPath("assets/custom/token.webp"), true);

  // Offline 6,563-icon manifest rejects fabricated core filenames, external URLs, and plutonium paths
  assert.equal(isValidCoreIconPath("icons/weapons/bows/shortbow-recurve-brown.webp"), false);
  assert.equal(isValidCoreIconPath("icons/creatures/invertebrates/octopus-attack-blue.webp"), false);
  assert.equal(isValidCoreIconPath("https://5e.kiwee.top/img/monster.webp"), false);
  assert.equal(isValidCoreIconPath("modules/plutonium-cn/media/icon/crossed-swords.svg"), false);

  // Lightweight runtime guard rejects external URLs, plutonium paths, traversal, and non-image paths
  assert.equal(isValidFoundryIconPath("icons/weapons/bows/shortbow-recurve-leather.webp"), true);
  assert.equal(isValidFoundryIconPath("assets/custom/token.webp?v=1"), true);
  assert.equal(isValidFoundryIconPath("https://5e.kiwee.top/img/monster.webp"), false);
  assert.equal(isValidFoundryIconPath("//cdn.example.com/icon.webp"), false);
  assert.equal(isValidFoundryIconPath("modules/plutonium-cn/media/icon/crossed-swords.svg"), false);
  assert.equal(isValidFoundryIconPath("../secrets/icon.webp"), false);
  assert.equal(isValidFoundryIconPath("icons/not-an-image.txt"), false);

  const warnings = [];
  const safe = sanitizeIconPath(
    "https://5e.kiwee.top/img/monster.webp",
    "systems/dnd5e/icons/svg/items/feature.svg",
    warnings,
    "test.img",
  );
  assert.equal(safe, "systems/dnd5e/icons/svg/items/feature.svg");
  assert.equal(warnings.length, 1);
});

test("normalizeDnd5eFormula and wrapBareFunctionDice enforce Rules 38, 41, 44, 45, 46, 47, and @srd5e cleanup", () => {
  // Rule 45: bare function dice count
  assert.equal(hasBareFunctionDice("floor((@details.level + 1) / 6)d8"), true);
  assert.equal(hasBareFunctionDice("(floor((@details.level + 1) / 6))d8"), false);
  assert.equal(
    wrapBareFunctionDice("floor((@details.level + 1) / 6)d8 + max(1, @abilities.wis.mod)d6"),
    "(floor((@details.level + 1) / 6))d8 + (max(1, @abilities.wis.mod))d6",
  );
  // Idempotent on already wrapped expressions
  assert.equal(
    wrapBareFunctionDice("(floor((@details.level + 1) / 6))d8"),
    "(floor((@details.level + 1) / 6))d8",
  );

  const warnings = [];
  // Rule 38 + Rule 47 + Rule 44/46 + @srd5e
  const creatureFormula = normalizeDnd5eFormula(
    "@attributes.spelldc + @abilities.con.save + @item.level + @srd5e.userchar.classes.ranger.levels",
    { isSpell: false, isCreature: true, warnings },
  );
  assert.equal(
    creatureFormula,
    "@attributes.spell.dc + @abilities.con.save.value + @flags.dnd5e.summon.level + @flags.dnd5e.summon.level",
  );

  // Double-level rewrite for spells vs creatures
  const doubleLevelWarnings = [];
  assert.equal(
    normalizeDnd5eFormula("(floor(((@details.level + @attributes.spell.level) + 1) / 6))d8", {
      isSpell: true,
      warnings: doubleLevelWarnings,
    }),
    "(floor((@details.level + 1) / 6))d8",
  );
  assert.equal(
    normalizeDnd5eFormula("((@details.level + @attributes.spell.level) + 1)d8", {
      isSpell: false,
      isCreature: true,
    }),
    "(@attributes.spell.level + 1)d8",
  );
  assert.deepEqual(doubleLevelWarnings, [
    { code: "formula-double-level-rewritten", params: { replacement: "@details.level", context: "formula" } },
  ]);

  // Agonizing Blast style @srd5e.name.<x>
  assert.equal(
    normalizeDnd5eFormula("(@srd5e.name.eldritchblast * @abilities.cha.mod)", { isSpell: false }),
    "@abilities.cha.mod",
  );

  // Rule 41: unsupported conditional function emits warning
  const condWarnings = [];
  normalizeDnd5eFormula("if(gte(@details.level, 10), 30, 10)", { isSpell: false, warnings: condWarnings });
  assert.ok(condWarnings.some(w => w.code === "formula-conditional-unsupported"));

  // Rule 23: legacy ActiveEffect sense key migration
  const senseWarnings = [];
  assert.equal(
    normalizeActiveEffectChangeKey("system.attributes.senses.darkvision", senseWarnings),
    "system.attributes.senses.ranges.darkvision",
  );
  assert.deepEqual(senseWarnings, [{
    code: "effect-sense-key-migrated",
    params: { key: "system.attributes.senses.darkvision", normalized: "system.attributes.senses.ranges.darkvision" },
  }]);
});

test("normalizeConsumptionTargets and resolveCanonicalResourceIdentifier enforce Rules 13, 39, 49, 52, and 54", () => {
  // Rule 54: strict 2014 vs 2024 Monk resource isolation
  assert.equal(resolveCanonicalResourceIdentifier({ consumes: { name: "Ki" } }, "2014"), "ki");
  assert.equal(resolveCanonicalResourceIdentifier({ consumes: { name: "Ki" } }, "2024"), "monks-focus");
  assert.equal(resolveCanonicalResourceIdentifier("Monk's Focus", "2014"), "ki");
  assert.equal(resolveCanonicalResourceIdentifier("Monk's Focus", "2024"), "monks-focus");
  assert.equal(resolveCanonicalResourceIdentifier({ consumes: { name: "Focus Point" } }, "2024"), "monks-focus");
  assert.equal(resolveCanonicalResourceIdentifier({ consumes: { name: "Sorcery Point" } }, "2024"), "font-of-magic");
  assert.equal(resolveCanonicalResourceIdentifier({ consumes: { name: "Superiority Die" } }, "2024"), "combat-superiority");
  assert.equal(resolveCanonicalResourceIdentifier({ consumes: { name: "Soul Trinket" } }, "2014"), "tokens-of-the-departed");
  assert.equal(
    resolveCanonicalResourceIdentifier({ prop: "classFeature", uid: "Bardic Inspiration|Bard|XPHB|1" }, "2024"),
    "bardic-inspiration",
  );

  const warnings = [];
  const normalized = normalizeConsumptionTargets(
    [
      // Rule 39: pact spellSlots -> attribute spells.pact.value
      { type: "spellSlots", target: "pact", value: "1" },
      // Rule 52: cross-activity activityUses cleared
      { type: "activityUses", target: "otherActivity001", value: "1" },
      // Rule 49: duplicate (itemUses, "") merged into one entry with scaling preserved
      { type: "itemUses", target: "", value: "3", scaling: { mode: "", formula: "" } },
      { type: "itemUses", target: "", value: "0", scaling: { mode: "amount", formula: "1" } },
    ],
    { activityId: "ownActivity00001", rulesEdition: "2024", warnings },
  );

  assert.equal(normalized.length, 3);
  assert.deepEqual(normalized[0], {
    type: "attribute",
    target: "spells.pact.value",
    value: "1",
    scaling: { mode: "", formula: "" },
  });
  assert.equal(normalized[1].type, "activityUses");
  assert.equal(normalized[1].target, "");
  assert.deepEqual(normalized[2], {
    type: "itemUses",
    target: "",
    value: "3",
    scaling: { mode: "amount", formula: "1" },
  });
  assert.ok(warnings.length >= 3);
});

test("sanitizeInnateSpellActivities enforces Rule 55 & Rule 8 while preserving cantrip scaling (Rule 10)", () => {
  const leveledInnate = {
    level: 3,
    method: "innate",
    uses: { max: "1" },
    activities: {
      act1: {
        _id: "act1",
        type: "save",
        activation: { type: "action", value: 1, condition: "", override: false },
        consumption: {
          spellSlot: true,
          scaling: { allowed: true, max: "9" },
          targets: [],
        },
        damage: {
          onSave: "half",
          parts: [
            {
              number: 8,
              denomination: 6,
              bonus: "",
              types: ["fire"],
              custom: { enabled: false, formula: "" },
              scaling: { mode: "whole", number: 1, formula: "" },
            },
          ],
        },
      },
    },
  };

  sanitizeInnateSpellActivities(/** @type {any} */ (leveledInnate));
  const act = leveledInnate.activities.act1;
  assert.equal(act.consumption.spellSlot, false);
  assert.deepEqual(act.consumption.scaling, { allowed: false, max: "" });
  assert.deepEqual(act.damage.parts[0].scaling, { mode: "", number: null, formula: "" });
  assert.equal(act.consumption.targets.length, 1);
  assert.equal(act.consumption.targets[0].type, "itemUses");

  // Level 0 at-will cantrip keeps cantrip damage scaling (Rule 10)
  const atWillCantrip = {
    level: 0,
    method: "atwill",
    uses: { max: "" },
    activities: {
      act0: {
        _id: "act0",
        type: "attack",
        activation: { type: "action", value: 1, condition: "", override: false },
        consumption: { spellSlot: false, scaling: { allowed: false, max: "" }, targets: [] },
        damage: {
          parts: [
            {
              number: 1,
              denomination: 10,
              bonus: "",
              types: ["fire"],
              custom: { enabled: false, formula: "" },
              scaling: { mode: "whole", number: 1, formula: "" },
            },
          ],
        },
      },
    },
  };
  sanitizeInnateSpellActivities(/** @type {any} */ (atWillCantrip));
  assert.equal(atWillCantrip.activities.act0.damage.parts[0].scaling.mode, "whole");
});

test("applyAttackOtherActivityPolicy sets save _id ONLY on unconditional on-hit saves and 'none' everywhere else (Rule 4)", () => {
  const mkActivities = () => ({
    atk0000000000001: /** @type {any} */ ({ _id: "atk0000000000001", type: "attack" }),
    sav0000000000002: /** @type {any} */ ({ _id: "sav0000000000002", type: "save" }),
  });

  const condActs = mkActivities();
  applyAttackOtherActivityPolicy(condActs, { unconditionalOnHitSave: false });
  assert.equal(condActs.atk0000000000001.otherActivityId, "none");

  const uncondActs = mkActivities();
  applyAttackOtherActivityPolicy(uncondActs, { unconditionalOnHitSave: true });
  assert.equal(uncondActs.atk0000000000001.otherActivityId, "sav0000000000002");
});

test("corpus-linter independently catches negative violations and passes compliant documents across all rules", () => {
  // Compliant document passes with 0 issues
  const cleanSpell = {
    name: "火球术",
    type: "spell",
    img: "systems/dnd5e/icons/svg/items/spell.svg",
    system: {
      identifier: "fireball",
      level: 3,
      method: "spell",
      properties: ["vocal", "somatic", "material", "concentration"],
      source: { rules: "2024" },
      uses: { spent: 0, max: "", recovery: [] },
      activities: {
        fireballSave0001: {
          _id: "fireballSave0001",
          type: "save",
          activation: { type: "action", value: 1, condition: "", override: false },
          consumption: { scaling: { allowed: false, max: "" }, spellSlot: true, targets: [] },
          save: { ability: ["dex"], dc: { calculation: "spellcasting", formula: "" } },
          damage: {
            onSave: "half",
            parts: [
              {
                number: 8,
                denomination: 6,
                bonus: "",
                types: ["fire"],
                custom: { enabled: false, formula: "" },
                scaling: { mode: "whole", number: 1, formula: "" },
              },
            ],
          },
          effects: [],
        },
      },
      advancement: [],
    },
    effects: [],
    flags: { neptunium: { prop: "spell", pairingStatus: "bilingual", englishName: "Fireball" } },
  };
  const cleanIssues = lintSingleDocument(cleanSpell, {
    sourceRow: {
      name: "Fireball",
      duration: [{ type: "timed", concentration: true }],
      entries: ["Each creature takes 8d6 fire damage on a failed save, or half as much damage on a successful save."],
    },
  });
  assert.deepEqual(cleanIssues, []);

  // Broken kitchen-sink feature triggers independent rule errors
  const brokenFeature = {
    name: "错误合集特性",
    type: "feat",
    img: "icons/creatures/invertebrates/octopus-attack-blue.webp", // Rule 51
    system: {
      identifier: "-rages", // Rule 53
      requirements: '[{"level":5}]', // Rule 26
      source: { rules: "2024" },
      uses: { spent: 0, max: "", recovery: [] },
      description: {
        value: "<p>造成 {@damage 2d6} 伤害，详见 https://5e.kiwee.top/feat.html</p>", // Rules 25 & 30
      },
      advancement: [
        { type: "Size", configuration: { sizes: ["hu"] } }, // Rule 50
        { type: "ScaleValue", configuration: { identifier: "" } }, // Rule 53
      ],
      activities: {
        badAtk0000000001: {
          _id: "badAtk0000000001",
          type: "attack",
          profiles: [{ uuid: "@creature[bestial spirit (air)|xphb]" }], // Rule 25 Plutonium pseudo-UUID
          // Missing otherActivityId -> Rule 4
          activation: { type: "action", value: 1 },
          consumption: {
            spellSlot: false,
            targets: [
              { type: "spellSlots", target: "pact", value: "1" }, // Rule 39
              { type: "activityUses", target: "otherAct00000002", value: "1" }, // Rule 52
              { type: "itemUses", target: "ki", value: "1" }, // Rule 54 (2024 using "ki")
              { type: "itemUses", target: "ki", value: "1" }, // Rule 49 (duplicate target)
              { type: "itemUses", target: "", value: "1" }, // Rule 8 (empty uses.max)
            ],
          },
          damage: {
            parts: [
              {
                number: null,
                denomination: null,
                bonus: "@attributes.spelldc + @abilities.con.save + @item.level + @details.spellLevel", // Rules 38, 44, 46, 47
                types: ["火焰"], // Rule 3
                custom: { enabled: true, formula: "floor((@details.level + 1) / 6)d8 + if(gt(@prof, 2), 5, 0)" }, // Rules 45 & 41
                scaling: { mode: "", number: null, formula: "@scale.ll-ll-fighter.die + @scale.fighter.superiority" }, // Rules 56 & 43
              },
            ],
          },
        },
        badCast000000002: {
          _id: "badCast000000002",
          type: "cast", // Rule 11 on classFeature + invalid spell.uuid
          activation: { type: "action", value: 1 },
          consumption: { spellSlot: false, targets: [] },
          spell: { uuid: "@spell[fireball|xphb]" },
        },
      },
    },
    effects: [
      {
        _id: "badEff0000000001",
        name: "黑暗视觉与震慑（直到你的下回合结束）", // Rule 21 missing DAE specialDuration
        transfer: false,
        duration: { rounds: null, seconds: null, turns: null },
        changes: [{ key: "system.attributes.senses.darkvision", mode: 2, value: "60" }], // Rule 23
        flags: {},
      },
    ],
    flags: { neptunium: { prop: "classFeature", pairingStatus: "bilingual", englishName: "Broken Feature" } },
  };

  const subclassOwnerDoc = {
    name: "战斗大师",
    type: "subclass",
    img: "systems/dnd5e/icons/svg/items/subclass.svg",
    system: {
      identifier: "battle-master",
      classIdentifier: "fighter",
      advancement: [
        { type: "ScaleValue", configuration: { identifier: "superiority", type: "dice", scale: {} } },
      ],
    },
    effects: [],
    flags: { neptunium: { prop: "subclass" } },
  };

  const corpusRes = lintConvertedCorpus([
    { document: subclassOwnerDoc },
    { document: brokenFeature },
  ]);

  const rulesTriggered = new Set(Object.keys(corpusRes.countsByRule).map(Number));
  for (const expectedRule of [3, 4, 8, 11, 21, 23, 25, 26, 30, 38, 39, 41, 43, 44, 45, 46, 47, 49, 50, 51, 52, 53, 54, 56]) {
    assert.ok(rulesTriggered.has(expectedRule), `Expected corpus linter to catch Rule ${expectedRule}`);
  }

  // Rule 32 negative check: source item type "A" not converted to consumable ammo + subtype
  const badAmmoIssues = lintSingleDocument(
    {
      name: "箭矢",
      type: "loot",
      img: "icons/weapons/ammunition/arrow-head-war-flight.webp",
      system: { identifier: "arrows", type: { value: "gear", subtype: "" } },
      effects: [],
      flags: { neptunium: { prop: "item" } },
    },
    { sourceRow: { name: "Arrows", type: "A|XPHB" } },
  );
  assert.ok(badAmmoIssues.some(i => i.rule === 32));

  // Rule 55 negative check: innate spell with scaling.allowed = true
  const badInnateIssues = lintSingleDocument({
    name: "火球术",
    type: "spell",
    img: "systems/dnd5e/icons/svg/items/spell.svg",
    system: {
      identifier: "fireball",
      level: 3,
      method: "innate",
      activities: {
        a1: {
          _id: "a1",
          type: "save",
          activation: { type: "action", value: 1 },
          consumption: { spellSlot: false, scaling: { allowed: true, max: "9" }, targets: [] },
          damage: { onSave: "half", parts: [] },
        },
      },
    },
    effects: [],
    flags: { neptunium: { prop: "spell" } },
  });
  assert.ok(badInnateIssues.some(i => i.rule === 55));

  // Rule 45 outer-parenthesized bare function dice check:
  // `(floor(@details.level / 2)d8 + 2)` MUST be caught, while `(floor(@details.level / 2))d8 + 2` MUST pass.
  const mkFormulaDoc = formula => ({
    name: "公式测试",
    type: "feat",
    img: "systems/dnd5e/icons/svg/items/feature.svg",
    system: {
      identifier: "formula-test",
      activities: {
        a1: {
          _id: "a1",
          type: "damage",
          activation: { type: "action", value: 1 },
          consumption: { spellSlot: false, targets: [] },
          damage: {
            parts: [
              {
                number: null,
                denomination: null,
                bonus: "",
                types: ["force"],
                custom: { enabled: true, formula },
                scaling: { mode: "", number: null, formula: "" },
              },
            ],
          },
        },
      },
    },
    effects: [],
    flags: { neptunium: { prop: "feat" } },
  });

  const outerParenBareIssues = lintSingleDocument(mkFormulaDoc("(floor(@details.level / 2)d8 + 2)"));
  assert.ok(
    outerParenBareIssues.some(i => i.rule === 45 && i.severity === "error"),
    "Outer-parenthesized bare function dice must trigger Rule 45 error",
  );
  const properlyWrappedIssues = lintSingleDocument(mkFormulaDoc("((floor(@details.level / 2))d8 + 2)"));
  assert.deepEqual(properlyWrappedIssues, []);
});

test("sanitizeDamagePart filters non-healing damage types against VALID_DAMAGE_TYPES and clears junk non-dice formulas", () => {
  const warnings = [];
  // Broken upstream Oversized Longbow sideData parts: formula "2" with ["d"] and formula "p" with ["i"]
  const junkA = sanitizeDamagePart(
    {
      number: null,
      denomination: null,
      bonus: "",
      types: ["d"],
      custom: { enabled: true, formula: "2" },
      scaling: { mode: "", number: null, formula: "" },
    },
    { isSpell: false, warnings, contextLabel: "Oversized Longbow" },
  );
  assert.deepEqual(junkA.types, []);
  assert.deepEqual(junkA.custom, { enabled: false, formula: "" });

  const junkB = sanitizeDamagePart(
    {
      number: null,
      denomination: null,
      bonus: "",
      types: ["i"],
      custom: { enabled: true, formula: "p" },
      scaling: { mode: "", number: null, formula: "" },
    },
    { isSpell: false, warnings, contextLabel: "Oversized Longbow" },
  );
  assert.deepEqual(junkB.types, []);
  assert.deepEqual(junkB.custom, { enabled: false, formula: "" });

  // Valid dice formula with invalid damage type keeps formula and falls back to all 13 standard damage types
  const validDiceInvalidType = sanitizeDamagePart(
    {
      number: null,
      denomination: null,
      bonus: "",
      types: ["bogus"],
      custom: { enabled: true, formula: "2d6" },
      scaling: { mode: "", number: null, formula: "" },
    },
    { isSpell: false, warnings },
  );
  assert.equal(validDiceInvalidType.custom.enabled, true);
  assert.equal(validDiceInvalidType.custom.formula, "2d6");
  assert.equal(validDiceInvalidType.types.length, 13);

  // Valid flat damage with valid type (e.g. Torch 1 fire) and mixed valid+invalid types are preserved cleanly
  const flatFire = sanitizeDamagePart(
    {
      number: null,
      denomination: null,
      bonus: "",
      types: ["fire", "notatype"],
      custom: { enabled: true, formula: "1" },
      scaling: { mode: "", number: null, formula: "" },
    },
    { isSpell: false, warnings },
  );
  assert.equal(flatFire.custom.enabled, true);
  assert.equal(flatFire.custom.formula, "1");
  assert.deepEqual(flatFire.types, ["fire"]);
  assert.ok(warnings.length >= 3);
});
