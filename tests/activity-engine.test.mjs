import test from "node:test";
import assert from "node:assert/strict";

import {
  applySpellUpcastScaling,
  getDamageMultiSentences,
  getDamageOnSaveMode,
  parseApproximateTargetInfo,
  parseDamageBlocks,
  parseNonPlayerAttackMeta,
  parseSavingThrowData,
  runActivityManager,
} from "../module/scripts/domain/activity-engine.mjs";

test("getDamageOnSaveMode distinguishes Bone Devil/Wolf full rider from half and none", () => {
  assert.equal(
    getDamageOnSaveMode(
      "{@atk mw} {@hit 8} to hit, {@h}13 ({@damage 2d8 + 4}) piercing damage plus 17 ({@damage 5d6}) poison damage, and the target must succeed on a {@dc 14} Constitution saving throw or become {@condition poisoned}.",
    ),
    "full",
  );
  assert.equal(
    getDamageOnSaveMode(
      "{@atk mw} {@hit 4} to hit, {@h}7 ({@damage 2d4 + 2}) piercing damage. If the target is a creature, it must succeed on a {@dc 11} Strength saving throw or be knocked {@condition prone}.",
    ),
    "full",
  );
  assert.equal(
    getDamageOnSaveMode(
      "A creature takes {@damage 8d6} fire damage on a failed save, or {@actSaveSuccess} half damage.",
    ),
    "half",
  );
  assert.equal(
    getDamageOnSaveMode(
      "The target must make a {@dc 15} Constitution saving throw, taking {@damage 4d8} necrotic damage on a failed save.",
    ),
    "none",
  );
});

test("getDamageMultiSentences rejoins attack prefixes and save follow-up clauses", () => {
  const joined = getDamageMultiSentences(
    "Each creature in the area must make a {@dc 13} Strength saving throw. On a failure, a target takes {@damage 3d8} bludgeoning damage.",
  );
  assert.equal(joined.length, 1);
  assert.match(joined[0], /Strength saving throw.*3d8/);

  const atkJoined = getDamageMultiSentences(
    "{@atk mw} {@hit 5} to hit, reach 5 ft., one target. {@h}7 ({@damage 1d8 + 3}) slashing damage.",
  );
  assert.equal(atkJoined.length, 1);
  assert.match(atkJoined[0], /\{@atk mw\}.*1d8 \+ 3/);
});

test("parseDamageBlocks handles non-player versatile+rider, swarm Bloodied, flat damage, and false-positive exclusions", () => {
  // Versatile + two-hands rider merges cold rider into both 1h and 2h attack blocks
  const versatile = parseDamageBlocks({
    mode: "nonplayer",
    strs: [
      "{@atk mw} {@hit 9} to hit, reach 5 ft., one target. {@h}10 ({@damage 1d8 + 6}) slashing damage, or 11 ({@damage 1d10 + 6}) slashing damage if used with two hands, plus 9 ({@damage 2d8}) cold damage.",
    ],
  });
  assert.equal(versatile.length, 2);
  assert.equal(versatile[0].activityType, "attack");
  assert.equal(versatile[0].parts.length, 2);
  assert.equal(versatile[0].parts[0].denomination, 8);
  assert.equal(versatile[0].parts[1].denomination, 8);
  assert.deepEqual(versatile[0].parts[1].types, ["cold"]);
  assert.equal(versatile[1].parts.length, 2);
  assert.equal(versatile[1].parts[0].denomination, 10);
  assert.deepEqual(versatile[1].parts[1].types, ["cold"]);

  // Swarm half-HP / Bloodied merges poison rider into both full and bloodied attack blocks
  const swarm = parseDamageBlocks({
    mode: "nonplayer",
    strs: [
      "{@atk mw} {@hit 4} to hit, reach 0 ft., one target in the swarm's space. {@h}10 ({@damage 4d4}) piercing damage, or 5 ({@damage 2d4}) piercing damage if the swarm has half of its hit points or fewer, plus 7 ({@damage 2d6}) poison damage.",
    ],
  });
  assert.equal(swarm.length, 2);
  assert.equal(swarm[0].activityType, "attack");
  assert.equal(swarm[0].parts[0].number, 4);
  assert.equal(swarm[1].parts[0].number, 2);
  assert.deepEqual(swarm[1].parts[1].types, ["poison"]);

  // Conditional + swallow + "if it takes" false positives must NOT classify as primary attack damage
  const filtered = parseDamageBlocks({
    mode: "nonplayer",
    strs: [
      "The monster regenerates only if it takes at least 20 fire damage or ends by dealing 6 slashing damage. If the kraken takes 50 damage or more on a single turn from a creature inside it, the kraken must succeed on a saving throw.",
    ],
  });
  assert.equal(filtered.length, 0);

  // Conditional extra damage splits into standalone "damage" activity
  const condExtra = parseDamageBlocks({
    mode: "nonplayer",
    strs: [
      "{@atk mw} {@hit 6} to hit, reach 5 ft., one target. {@h}8 ({@damage 1d8 + 4}) piercing damage, plus 7 ({@damage 2d6}) poison damage if the champion has more than half of its total hit points remaining.",
    ],
  });
  assert.equal(condExtra[0].activityType, "attack");
  assert.equal(condExtra.some(b => b.activityType === "damage"), true);

  // Flat damage (Crab) sets isFlatDamage = true
  const flatCrab = parseDamageBlocks({
    mode: "nonplayer",
    strs: ["{@atk mw} {@hit 0} to hit, reach 5 ft., one target. {@h}1 bludgeoning damage."],
  });
  assert.equal(flatCrab.length, 1);
  assert.equal(flatCrab[0].isFlatDamage, true);
  assert.equal(flatCrab[0].parts[0].bonus, "1");

  // Solar Slaying Longbow ("has 100 hit points or fewer") must NOT produce a spurious heal block
  const solarBow = parseDamageBlocks({
    mode: "nonplayer",
    strs: [
      "{@atk rw} {@hit 13} to hit, range 150/600 ft., one target. {@h}15 ({@damage 2d8 + 6}) piercing damage plus 27 ({@damage 6d8}) radiant damage. If the target is a creature that has 100 hit points or fewer, it must succeed on a {@dc 15} Constitution saving throw or die.",
    ],
  });
  assert.equal(solarBow.length, 1);
  assert.equal(solarBow[0].activityType, "attack");

  // Beast of the Land Charge extra damage splits as standalone "damage" and inherits primary damage types
  const beastCharge = parseDamageBlocks({
    mode: "nonplayer",
    strs: [
      "{@atkr m} {@hitYourSpellAttack Bonus equals your spell attack modifier}, reach 5 ft. {@h}{@damage 1d8 + 2} plus your Wisdom modifier Bludgeoning, Piercing, or Slashing damage (your choice when you summon the beast). If the beast moved at least 20 feet straight toward the target before the hit, the target takes an extra {@damage 1d6} damage of the same type, and the target has the {@condition Prone|XPHB} condition if it is a Large or smaller creature.",
    ],
  });
  assert.equal(beastCharge.length, 2);
  assert.equal(beastCharge[0].activityType, "attack");
  assert.deepEqual(beastCharge[0].parts[0].types, ["bludgeoning", "piercing", "slashing"]);
  assert.equal(beastCharge[1].activityType, "damage");
  assert.deepEqual(beastCharge[1].parts[0].types, ["bludgeoning", "piercing", "slashing"]);
});

test("parseDamageBlocks and applySpellUpcastScaling handle Chromatic Orb choices, Ice Knife dice-face alignment, and Aid/Heal flat healing", () => {
  const chromatic = parseDamageBlocks({
    mode: "player",
    isSpell: true,
    strs: [
      "You hurl an orb. Choose acid, cold, fire, lightning, poison, or thunder for the type of orb, then make a ranged spell attack. On a hit, the target takes {@damage 3d8} damage of the type you chose.",
    ],
  });
  assert.equal(chromatic.length, 1);
  assert.equal(chromatic[0].activityType, "attack");
  assert.deepEqual(chromatic[0].parts[0].types, ["acid", "cold", "fire", "lightning", "poison", "thunder"]);

  const flatHeals = parseDamageBlocks({
    mode: "player",
    isSpell: true,
    strs: [
      "Each target's hit point maximum and current hit points increase by 5 for the duration.",
      "The target regains 70 hit points.",
    ],
  });
  assert.equal(flatHeals.length, 2);
  assert.equal(flatHeals[0].activityType, "heal");
  assert.equal(flatHeals[0].parts[0].bonus, "5");
  assert.equal(flatHeals[1].activityType, "heal");
  assert.equal(flatHeals[1].parts[0].bonus, "70");

  // Ice Knife: first block is 1d10 piercing (attack), second is 2d6 cold (save), upcast scales 1d6 -> must align to 2d6!
  const iceBlocks = parseDamageBlocks({
    mode: "player",
    isSpell: true,
    strs: [
      "Make a ranged spell attack against the target. On a hit, the target takes {@damage 1d10} piercing damage.",
      "Each creature within 5 feet must succeed on a Dexterity saving throw or take {@damage 2d6} cold damage.",
    ],
  });
  applySpellUpcastScaling({
    entriesHigherLevel: ["The cold damage increases by {@scaledamage 2d6|1-9|1d6} for each slot level above 1st."],
    damageBlocks: iceBlocks,
  });
  assert.equal(iceBlocks[0].parts[0].scaling.mode, "");
  assert.deepEqual(iceBlocks[1].parts[0].scaling, { mode: "whole", number: 1, formula: "" });
});

test("parseSavingThrowData, parseNonPlayerAttackMeta, and parseApproximateTargetInfo cover edge cases", () => {
  // Non-matching DC (PB 3, max ability mod +4 => max calc 15, DC 19 must stay flat formula)
  const flatDc = parseSavingThrowData({
    entries: ["Target must make a {@dc 19} Constitution saving throw."],
    isSpell: false,
    abilities: { str: 18, dex: 14, con: 16, int: 10, wis: 12, cha: 10 },
    pb: 3,
    preferFlat: false,
  });
  assert.deepEqual(flatDc, { isFound: true, ability: ["con"], dc: { calculation: "", formula: "19" } });

  // Prefer flat forces flat even when ability matches
  const forcedFlat = parseSavingThrowData({
    entries: ["Target must make a {@dc 21} Dexterity saving throw."],
    isSpell: false,
    abilities: { con: 25 },
    pb: 6,
    preferFlat: true,
  });
  assert.deepEqual(forcedFlat, { isFound: true, ability: ["dex"], dc: { calculation: "", formula: "21" } });

  // Attack with offset bonus (Double proficiency / Goblin Boss style): CR 5 PB 3, str 16 (+3), hit +9 => +3 offset
  const offsetAtk = parseNonPlayerAttackMeta({
    entryName: "Javelin",
    entries: ["{@atk mw,rw} {@hit 9} to hit, reach 5 ft. or range 30/120 ft., one target. {@h}7 ({@damage 1d6 + 3}) piercing damage."],
    abilities: { str: 16, dex: 12 },
    pb: 3,
    isWeaponItem: true,
    damageBlocks: parseDamageBlocks({
      mode: "nonplayer",
      strs: ["{@atk mw,rw} {@hit 9} to hit, reach 5 ft. or range 30/120 ft., one target. {@h}7 ({@damage 1d6 + 3}) piercing damage."],
    }),
  });
  assert.equal(offsetAtk.proficient, 1);
  assert.equal(offsetAtk.offensiveAbility, "str");
  assert.equal(offsetAtk.attackBonus, "3");
  assert.equal(offsetAtk.rangeShort, 30);
  assert.equal(offsetAtk.rangeLong, 120);

  // Automatic hit
  const autoHit = parseNonPlayerAttackMeta({
    entryName: "Reaping Scythe",
    entries: ["{@atk mw} automatic hit, reach 5 ft., one target."],
    abilities: { str: 16 },
    pb: 2,
    isWeaponItem: true,
  });
  assert.equal(autoHit.attackFlat, true);
  assert.equal(autoHit.attackBonus, "+ 99");

  // AoE templates (line + cylinder + choice)
  const lineTarget = parseApproximateTargetInfo({
    entries: ["A 100-foot-long, 5-foot-wide Line blasts from you. Choose any number of willing creatures."],
  });
  assert.equal(lineTarget.template.type, "line");
  assert.equal(lineTarget.template.size, "100");
  assert.equal(lineTarget.template.width, "5");
  assert.equal(lineTarget.affects.choice, true);
  assert.equal(lineTarget.affects.type, "willing");

  // Activity manager forks multiple uncategorized blocks into attack + save when both exist
  const acts = Object.values(runActivityManager({
    canonicalSeed: "test|multi",
    activation: { type: "action", value: 1, condition: "" },
    spellSlot: true,
    attackMeta: { isAttack: true, attackTypeValue: "ranged", attackTypeClassification: "spell" },
    saveMeta: { isFound: true, ability: ["dex"], dc: { calculation: "spellcasting", formula: "" } },
    damageBlocks: [
      { activityType: null, onSave: "none", allowCritical: true, isFlatDamage: false, parts: [{ number: 1, denomination: 10, bonus: "", types: ["piercing"], custom: { enabled: false, formula: "" }, scaling: { mode: "", number: null, formula: "" } }] },
      { activityType: null, onSave: "none", allowCritical: false, isFlatDamage: false, parts: [{ number: 2, denomination: 6, bonus: "", types: ["cold"], custom: { enabled: false, formula: "" }, scaling: { mode: "whole", number: 1, formula: "" } }] },
    ],
  }));
  assert.equal(acts.length, 2);
  assert.equal(acts[0].type, "attack");
  assert.equal(acts[1].type, "save");
});
