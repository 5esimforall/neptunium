import test from "node:test";
import assert from "node:assert/strict";

import {
  detectSaveDamageMode,
  extractAttackHeader,
  extractCreatureFeatureSemantics,
  extractDamageClauses,
  extractOngoingRepeatTrigger,
  extractSavingThrow,
  extractSpellBuffEffects,
  extractSpellCantripScaling,
  extractSpellSemantics,
  extractSpellUpcastScaling,
  extractStandardConditions,
  extractTargetArea,
  groupProseSentences,
  parseExpressionToTerms,
  partitionSpellEntryStrings,
} from "../module/scripts/domain/semantics/index.mjs";

test("detectSaveDamageMode distinguishes Bone Devil/Wolf full rider from half and none", () => {
  assert.equal(
    detectSaveDamageMode(
      "{@atk mw} {@hit 8} to hit, {@h}13 ({@damage 2d8 + 4}) piercing damage plus 17 ({@damage 5d6}) poison damage, and the target must succeed on a {@dc 14} Constitution saving throw or become {@condition poisoned}.",
    ),
    "full",
  );
  assert.equal(
    detectSaveDamageMode(
      "{@atk mw} {@hit 4} to hit, {@h}7 ({@damage 2d4 + 2}) piercing damage. If the target is a creature, it must succeed on a {@dc 11} Strength saving throw or be knocked {@condition prone}.",
    ),
    "full",
  );
  assert.equal(
    detectSaveDamageMode(
      "A creature takes {@damage 8d6} fire damage on a failed save, or {@actSaveSuccess} half damage.",
    ),
    "half",
  );
  assert.equal(
    detectSaveDamageMode(
      "The target must make a {@dc 15} Constitution saving throw, taking {@damage 4d8} necrotic damage on a failed save.",
    ),
    "none",
  );
});

test("groupProseSentences and partitionSpellEntryStrings preserve multi-sentence context and cantrip split", () => {
  const joined = groupProseSentences(
    "Each creature in the area must make a {@dc 13} Strength saving throw. On a failure, a target takes {@damage 3d8} bludgeoning damage.",
  );
  assert.equal(joined.length, 1);
  assert.match(joined[0], /Strength saving throw.*3d8/);

  const atkJoined = groupProseSentences(
    "{@atk mw} {@hit 5} to hit, reach 5 ft., one target. {@h}7 ({@damage 1d8 + 3}) slashing damage.",
  );
  assert.equal(atkJoined.length, 1);
  assert.match(atkJoined[0], /\{@atk mw\}.*1d8 \+ 3/);

  const beastSentences = groupProseSentences(
    "{@atkr m} {@hitYourSpellAttack Bonus equals your spell attack modifier}, reach 5 ft. {@h}{@damage 1d8 + 2} Bludgeoning damage. If the beast moved at least 20 feet straight toward the target before the hit, the target takes an extra {@damage 1d6} damage of the same type.",
  );
  assert.equal(beastSentences.length, 2);

  const part = partitionSpellEntryStrings([
    "Make a ranged spell attack. On a hit, the target takes {@damage 1d10} fire damage.",
    "This spell's damage increases by {@damage 1d10} when you reach 5th level ({@damage 2d10}), 11th level ({@damage 3d10}), and 17th level ({@damage 4d10}).",
  ]);
  assert.equal(part.strsMain.length, 1);
  assert.match(part.strCantripScaling ?? "", /when you reach 5th level/);
});

test("extractDamageClauses handles versatile+rider, swarm Bloodied, flat damage, exclusions, Solar bow, and Beast charge", () => {
  const versatile = extractDamageClauses({
    mode: "nonplayer",
    strs: [
      "{@atk mw} {@hit 9} to hit, reach 5 ft., one target. {@h}10 ({@damage 1d8 + 6}) slashing damage, or 11 ({@damage 1d10 + 6}) slashing damage if used with two hands, plus 9 ({@damage 2d8}) cold damage.",
    ],
  });
  assert.equal(versatile.length, 2);
  assert.equal(versatile[0].role, "attack");
  assert.equal(versatile[0].terms.length, 2);
  assert.deepEqual(versatile[0].terms[0], {
    kind: "dice",
    diceCount: 1,
    diceFace: 8,
    inlineBonus: "6",
    symbolicBonuses: [],
    types: ["slashing"],
  });
  assert.deepEqual(versatile[0].terms[1], {
    kind: "dice",
    diceCount: 2,
    diceFace: 8,
    inlineBonus: "",
    symbolicBonuses: [],
    types: ["cold"],
  });
  assert.equal(versatile[1].terms[0].kind, "dice");
  assert.equal(versatile[1].terms[0].diceFace, 10);
  assert.deepEqual(versatile[1].terms[1].types, ["cold"]);

  const swarm = extractDamageClauses({
    mode: "nonplayer",
    strs: [
      "{@atk mw} {@hit 4} to hit, reach 0 ft., one target in the swarm's space. {@h}10 ({@damage 4d4}) piercing damage, or 5 ({@damage 2d4}) piercing damage if the swarm has half of its hit points or fewer, plus 7 ({@damage 2d6}) poison damage.",
    ],
  });
  assert.equal(swarm.length, 2);
  assert.equal(swarm[0].role, "attack");
  assert.equal(swarm[0].terms[0].kind === "dice" ? swarm[0].terms[0].diceCount : 0, 4);
  assert.equal(swarm[1].terms[0].kind === "dice" ? swarm[1].terms[0].diceCount : 0, 2);
  assert.deepEqual(swarm[1].terms[1].types, ["poison"]);

  const filtered = extractDamageClauses({
    mode: "nonplayer",
    strs: [
      "The monster regenerates only if it takes at least 20 fire damage or ends by dealing 6 slashing damage. If the kraken takes 50 damage or more on a single turn from a creature inside it, the kraken must succeed on a saving throw.",
    ],
  });
  assert.equal(filtered.length, 0);

  const condExtra = extractDamageClauses({
    mode: "nonplayer",
    strs: [
      "{@atk mw} {@hit 6} to hit, reach 5 ft., one target. {@h}8 ({@damage 1d8 + 4}) piercing damage, plus 7 ({@damage 2d6}) poison damage if the champion has more than half of its total hit points remaining.",
    ],
  });
  assert.equal(condExtra[0].role, "attack");
  assert.equal(condExtra.some(c => c.role === "damage"), true);

  const flatCrab = extractDamageClauses({
    mode: "nonplayer",
    strs: ["{@atk mw} {@hit 0} to hit, reach 5 ft., one target. {@h}1 bludgeoning damage."],
  });
  assert.equal(flatCrab.length, 1);
  assert.equal(flatCrab[0].isFlatDamage, true);
  assert.deepEqual(flatCrab[0].terms, [{
    kind: "flat",
    amount: 1,
    symbolicBonuses: [],
    types: ["bludgeoning"],
  }]);

  const solarBow = extractDamageClauses({
    mode: "nonplayer",
    strs: [
      "{@atk rw} {@hit 13} to hit, range 150/600 ft., one target. {@h}15 ({@damage 2d8 + 6}) piercing damage plus 27 ({@damage 6d8}) radiant damage. If the target is a creature that has 100 hit points or fewer, it must succeed on a {@dc 15} Constitution saving throw or die.",
    ],
  });
  assert.equal(solarBow.length, 1);
  assert.equal(solarBow[0].role, "attack");

  const beastCharge = extractDamageClauses({
    mode: "nonplayer",
    strs: [
      "{@atkr m} {@hitYourSpellAttack Bonus equals your spell attack modifier}, reach 5 ft. {@h}{@damage 1d8 + 2} plus your Wisdom modifier Bludgeoning, Piercing, or Slashing damage (your choice when you summon the beast). If the beast moved at least 20 feet straight toward the target before the hit, the target takes an extra {@damage 1d6} damage of the same type, and the target has the {@condition Prone|XPHB} condition if it is a Large or smaller creature.",
    ],
  });
  assert.equal(beastCharge.length, 2);
  assert.equal(beastCharge[0].role, "attack");
  assert.deepEqual(beastCharge[0].terms[0], {
    kind: "dice",
    diceCount: 1,
    diceFace: 8,
    inlineBonus: "2",
    symbolicBonuses: ["spell-mod"],
    types: ["bludgeoning", "piercing", "slashing"],
  });
  assert.equal(beastCharge[1].role, "damage");
  assert.deepEqual(beastCharge[1].terms[0].types, ["bludgeoning", "piercing", "slashing"]);
});

test("extractDamageClauses, scaling, and Stage-1 purity keep Foundry syntax out of Stage-1 IR", () => {
  const chromatic = extractDamageClauses({
    mode: "player",
    isSpell: true,
    strs: [
      "You hurl an orb. Choose acid, cold, fire, lightning, poison, or thunder for the type of orb, then make a ranged spell attack. On a hit, the target takes {@damage 3d8} damage of the type you chose.",
    ],
  });
  assert.equal(chromatic.length, 1);
  assert.equal(chromatic[0].role, "attack");
  assert.deepEqual(chromatic[0].terms[0].types, ["acid", "cold", "fire", "lightning", "poison", "thunder"]);

  const flatHeals = extractDamageClauses({
    mode: "player",
    isSpell: true,
    strs: [
      "Each target's hit point maximum and current hit points increase by 5 for the duration.",
      "The target regains 70 hit points.",
    ],
  });
  assert.equal(flatHeals.length, 2);
  assert.equal(flatHeals[0].role, "heal");
  assert.deepEqual(flatHeals[0].terms[0], { kind: "flat", amount: 5, symbolicBonuses: [], types: ["healing"] });
  assert.equal(flatHeals[1].role, "heal");
  assert.deepEqual(flatHeals[1].terms[0], { kind: "flat", amount: 70, symbolicBonuses: [], types: ["healing"] });

  const symTerms = parseExpressionToTerms("1d8 + summonSpellLevel + PB", ["radiant"], ["spell-mod"]);
  assert.deepEqual(symTerms, [{
    kind: "dice",
    diceCount: 1,
    diceFace: 8,
    inlineBonus: "summonSpellLevel + PB",
    symbolicBonuses: ["spell-mod"],
    types: ["radiant"],
  }]);

  const upcastRules = extractSpellUpcastScaling([
    "The cold damage increases by {@scaledamage 2d6|1-9|1d6} for each slot level above 1st.",
  ]);
  assert.deepEqual(upcastRules, [{
    kind: "dice",
    mode: "whole",
    diceCount: 1,
    diceFace: 6,
    baseExpr: "2d6",
    damageTypes: ["cold"],
  }]);

  const cantripScale = extractSpellCantripScaling({
    strCantripScaling: "Damage increases at 5th level ({@damage 2d10}), 11th level ({@damage 3d10}), and 17th level ({@damage 4d10}).",
  });
  assert.deepEqual(cantripScale, { mode: "whole", diceDelta: 1 });
});

test("extractAttackHeader, extractSavingThrow, extractTargetArea, and composite extractors produce pure JSON-serializable IR", () => {
  const javelinAtk = extractAttackHeader({
    entryName: "+1 Javelin",
    entries: ["{@atk mw,rw} {@hit 9} to hit, reach 5 ft. or range 30/120 ft., one target. {@h}7 ({@damage 1d6 + 3}) piercing damage."],
  });
  assert.deepEqual(javelinAtk, {
    delivery: "melee",
    classification: "weapon",
    rangeShort: 30,
    rangeLong: 120,
    rangeUnits: "ft",
    hasReach: true,
    hit: { kind: "numeric", bonus: 9 },
    nameEnchantmentBonus: 1,
  });

  const autoAtk = extractAttackHeader({
    entryName: "Reaping Scythe",
    entries: ["{@atk mw} automatic hit, reach 5 ft., one target."],
  });
  assert.deepEqual(autoAtk?.hit, { kind: "auto-hit" });

  const summonAtk = extractAttackHeader({
    entryName: "Beast's Strike",
    entries: ["{@atkr m} {@hitYourSpellAttack Bonus equals your spell attack modifier}, reach 5 ft."],
  });
  assert.equal(summonAtk?.classification, "spell");
  assert.deepEqual(summonAtk?.hit, { kind: "spell-attack" });

  const save = extractSavingThrow({
    entries: ["Target must make a {@dc 19} Constitution saving throw."],
    isSpell: false,
  });
  assert.deepEqual(save, { abilities: ["con"], dc: { kind: "numeric", dc: 19 } });

  const spellSave = extractSavingThrow({
    entries: ["Target makes a Wisdom saving throw."],
    isSpell: true,
  });
  assert.deepEqual(spellSave, { abilities: ["wis"], dc: { kind: "spell-save" } });

  const fallbackSave = extractSavingThrow({
    entries: ["Affects enemies in the area."],
    isSpell: true,
    fallbackSaveAbilities: ["dexterity"],
  });
  assert.deepEqual(fallbackSave, { abilities: ["dex"], dc: { kind: "spell-save" } });

  const lineTarget = extractTargetArea({
    entries: ["A 100-foot-long, 5-foot-wide Line blasts from you. Choose any number of willing creatures."],
  });
  assert.equal(lineTarget.template.type, "line");
  assert.equal(lineTarget.template.size, "100");
  assert.equal(lineTarget.template.width, "5");
  assert.equal(lineTarget.affects.choice, true);
  assert.equal(lineTarget.affects.type, "willing");

  assert.deepEqual(
    extractStandardConditions("Target is knocked {@condition prone}.", ["blinded"]),
    ["blinded", "prone"],
  );
  assert.deepEqual(
    extractStandardConditions("When the spell ends, the target becomes {@condition incapacitated}.", [], {
      trustConditionInflictOnly: true,
    }),
    [],
  );
  assert.deepEqual(
    extractStandardConditions(
      "法术持续期间免疫{@condition 恐慌}，受影响的对象不会陷入{@condition 魅惑}，且{@condition 眩晕}状态结束。",
      null,
    ),
    [],
  );

  // Spell multi-save collects all abilities (isSpell=true) while non-spell keeps primary save
  assert.deepEqual(
    extractSavingThrow({
      entries: [
        "Target makes a Dexterity saving throw. Then it must make a Constitution saving throw.",
      ],
      fallbackSaveAbilities: ["wisdom"],
      isSpell: true,
    }),
    { abilities: ["dex", "con", "wis"], dc: { kind: "spell-save" } },
  );
  assert.deepEqual(
    extractSavingThrow({
      entries: ["Target makes a {@dc 15} Dexterity saving throw, then a {@dc 12} Constitution saving throw."],
      isSpell: false,
    }),
    { abilities: ["dex"], dc: { kind: "numeric", dc: 15 } },
  );

  // Wall, XPHB cylinder, and attack+AoE areaTags template extraction
  const wallTarget = extractTargetArea({
    entries: ["You create a wall 60 feet long, 20 feet high, and 1 foot thick."],
    areaTags: ["W"],
  });
  assert.equal(wallTarget.template.type, "wall");
  assert.equal(wallTarget.template.size, "60");
  assert.equal(wallTarget.template.height, "20");

  const xphbCyl = extractTargetArea({
    entries: ["Rain falls in a 40-foot-tall, 20-foot-radius Cylinder centered on a point."],
    areaTags: ["Y"],
  });
  assert.equal(xphbCyl.template.type, "cylinder");
  assert.equal(xphbCyl.template.size, "20");
  assert.equal(xphbCyl.template.height, "40");

  const stormSphere = extractTargetArea({
    entries: [
      "A 20-foot-radius sphere of whirling air springs into existence. You can make a ranged spell attack against one creature.",
    ],
    areaTags: ["S"],
  });
  assert.equal(stormSphere.template.type, "sphere");
  assert.equal(stormSphere.template.size, "20");

  const spellIr = extractSpellSemantics({
    name: "Guiding Bolt",
    source: "PHB",
    level: 1,
    school: "V",
    spellAttack: ["R"],
    damageInflict: ["radiant"],
    miscTags: ["HL"],
    entries: ["Make a ranged spell attack. On a hit, the target takes {@damage 4d6} radiant damage."],
    entriesHigherLevel: ["The damage increases by {@scaledamage 4d6|1-9|1d6} for each slot level above 1st."],
  }, { level: 1 });
  assert.equal(spellIr.sourceKind, "spell");
  assert.equal(JSON.stringify(spellIr).includes("@mod"), false);
  assert.equal(JSON.stringify(spellIr).includes("@prof"), false);
  assert.equal(JSON.stringify(spellIr).includes("@item.level"), false);
  assert.deepEqual(JSON.parse(JSON.stringify(spellIr)), spellIr);

  const monsterIr = extractCreatureFeatureSemantics({
    name: "Tail Attack",
    entries: ["{@atk mw} {@hit 14} to hit, reach 15 ft., one target. {@h}17 ({@damage 2d8 + 8}) bludgeoning damage."],
  });
  assert.equal(monsterIr.sourceKind, "creature-feature");
  assert.equal(JSON.stringify(monsterIr).includes("@mod"), false);
  assert.deepEqual(JSON.parse(JSON.stringify(monsterIr)), monsterIr);

  const repairIr = extractCreatureFeatureSemantics({
    name: "Repair (3/Day)",
    entries: ["The magical mechanisms inside the defender restore {@dice 2d8 + PB} hit points to itself."],
  });
  assert.equal(repairIr.clauses[0]?.role, "heal");
  assert.deepEqual(repairIr.clauses[0]?.terms[0], {
    kind: "dice",
    diceCount: 2,
    diceFace: 8,
    inlineBonus: "PB",
    symbolicBonuses: [],
    types: ["healing"],
  });

  // Ongoing repeat trigger extraction
  assert.deepEqual(
    extractOngoingRepeatTrigger(["Until the spell ends, you can use a bonus action on each of your subsequent turns to cause this damage again."]),
    { activationType: "bonus", condition: "" },
  );
  assert.deepEqual(
    extractOngoingRepeatTrigger(["Until the spell ends, you can make the attack again on each of your turns as an action."]),
    { activationType: "action", condition: "" },
  );
  assert.deepEqual(
    extractOngoingRepeatTrigger(["For the duration, you can trigger the pulse as a reaction."]),
    { activationType: "reaction", condition: "" },
  );
  assert.deepEqual(
    extractOngoingRepeatTrigger(["Whenever a creature enters the area for the first time on a turn or starts its turn there, it takes damage."]),
    { activationType: "", condition: "ongoing turn trigger" },
  );
  assert.equal(
    extractOngoingRepeatTrigger(["Each creature in a 20-foot-radius Sphere makes a Dexterity saving throw."]),
    null,
  );

  // Batch 2 upcast & cantrip scaling expressions
  assert.deepEqual(
    extractSpellUpcastScaling(["法术位每比3环高一环，伤害便提高{@scaledamage  4d10|3-9|1d10}。"]),
    [{ kind: "dice", mode: "whole", diceCount: 1, diceFace: 10, baseExpr: "4d10", damageTypes: [] }],
  );
  assert.deepEqual(
    extractSpellUpcastScaling(["When you cast this spell using a spell slot of 2nd level or higher, the damage increases by {@damage 1d8} for each slot level above 1st."]),
    [{ kind: "dice", mode: "whole", diceCount: 1, diceFace: 8, baseExpr: "", damageTypes: [] }],
  );
  assert.deepEqual(
    extractSpellUpcastScaling([
      "当你使用3环或更高法术位施放该法术时，使用的法术位每比2环高一级，伤害就增加{@dice 1d6}。",
      "如果你使用2环或更高环阶的法术位施放该法术，每比1环高2个环阶，伤害就增加{@dice 1d12}。",
      "当你使用6环或更高法术位施放该法术时，每比5环高一级，强酸伤害就增加{@dice 1d6}。",
      "法术位每高于1环，初始伤害和后续伤害均增加{@dice 1d8}。",
      "法术位每比3环高一环，伤害增加{@dice 1d8}，你恢复的生命值增加{@dice 1d4}。",
    ]),
    [
      { kind: "dice", mode: "whole", diceCount: 1, diceFace: 6, baseExpr: "", damageTypes: [] },
      { kind: "dice", mode: "half", diceCount: 1, diceFace: 12, baseExpr: "", damageTypes: [] },
      { kind: "dice", mode: "whole", diceCount: 1, diceFace: 6, baseExpr: "", damageTypes: ["acid"] },
      { kind: "dice", mode: "whole", diceCount: 1, diceFace: 8, baseExpr: "", damageTypes: [] },
      { kind: "dice", mode: "whole", diceCount: 1, diceFace: 8, baseExpr: "", damageTypes: [] },
      { kind: "dice", mode: "whole", diceCount: 1, diceFace: 4, baseExpr: "", damageTypes: [] },
    ],
  );
  assert.deepEqual(
    extractSpellCantripScaling({
      strCantripScaling: null,
      entriesHigherLevel: [{ type: "entries", name: "戏法强化", entries: ["到达 5 级后额外造成等同于武器基础伤害的伤害，在 11 级和 17 级时再各增加 1 颗骰。"] }],
    }),
    { mode: "whole", diceDelta: 1 },
  );

  // Batch 2 AoE template phrasings
  assert.deepEqual(extractTargetArea({ entries: ["Explodes within 5 feet of it."], areaTags: ["S"] }).template, {
    type: "sphere", size: "5", width: "", height: "", count: "", contiguous: false, units: "ft",
  });
  assert.deepEqual(extractTargetArea({ entries: ["Spreading to a radius of 300 feet."], areaTags: ["Y"] }).template, {
    type: "cylinder", size: "300", width: "", height: "", count: "", contiguous: false, units: "ft",
  });
  assert.deepEqual(extractTargetArea({ entries: ["填满一个20尺见方的区域。"], areaTags: ["Q"] }).template, {
    type: "square", size: "20", width: "", height: "", count: "", contiguous: false, units: "ft",
  });
  assert.deepEqual(extractTargetArea({ entries: ["形成一条 500 尺长、25 尺宽的直线。"], areaTags: ["L"] }).template, {
    type: "line", size: "500", width: "25", height: "", count: "", contiguous: false, units: "ft",
  });
  assert.deepEqual(extractTargetArea({ entries: ["创造出半径20尺的淡蓝色薄雾球体。"], areaTags: ["S"] }).template, {
    type: "sphere", size: "20", width: "", height: "", count: "", contiguous: false, units: "ft",
  });
});

test("extractSpellBuffEffects handles compound buffs, choice modes, hover/senses, and safety guards", () => {
  const timed = (entries, extra = {}) => ({
    level: 4,
    duration: [{ type: "timed", duration: { type: "minute", amount: 1 } }],
    entries,
    ...extra,
  });

  // 1. Compound single buff: Investiture of Stone / Wind + Hover
  assert.deepEqual(
    extractSpellBuffEffects(timed([
      "You have resistance to nonmagical bludgeoning, piercing, and slashing damage.",
      "You gain a flying speed of 30 feet and can hover.",
    ])),
    [
      {
        slug: "buff",
        label: "",
        changes: [
          { kind: "damage-resist", value: "bludgeoning", bypasses: ["mgc"] },
          { kind: "damage-resist", value: "piercing", bypasses: ["mgc"] },
          { kind: "damage-resist", value: "slashing", bypasses: ["mgc"] },
          { kind: "speed-grant", target: "fly", value: "30" },
          { kind: "speed-grant", target: "hover", value: "true" },
        ],
      },
    ],
  );

  // 2. Inline binary choice: Tasha's Otherworldly Guise
  const tashas = extractSpellBuffEffects(timed([
    "You have a +2 bonus to AC.",
    "You gain a flying speed of 40 feet.",
    "You are immune to fire and poison damage (Lower Planes) or radiant and necrotic damage (Upper Planes).",
    "You are immune to the {@condition poisoned} condition (Lower Planes) or the {@condition charmed} condition (Upper Planes).",
  ]));
  assert.equal(tashas.length, 2);
  assert.equal(tashas[0].label, "Lower Planes");
  assert.deepEqual(tashas[0].changes, [
    { kind: "damage-immune", value: "fire" },
    { kind: "damage-immune", value: "poison" },
    { kind: "condition-immune", value: "poisoned" },
    { kind: "ac-bonus", value: "2" },
    { kind: "speed-grant", target: "fly", value: "40" },
  ]);
  assert.equal(tashas[1].label, "Upper Planes");
  assert.deepEqual(tashas[1].changes, [
    { kind: "damage-immune", value: "radiant" },
    { kind: "damage-immune", value: "necrotic" },
    { kind: "condition-immune", value: "charmed" },
    { kind: "ac-bonus", value: "2" },
    { kind: "speed-grant", target: "fly", value: "40" },
  ]);

  // 3. Guardian of Nature: sibling { type: "list" } blocks after { type: "entries", name }
  const guardian = extractSpellBuffEffects(timed([
    "Choose one of the following forms.",
    { type: "entries", name: "Primal Beast", entries: [] },
    {
      type: "list",
      items: [
        "Your walking speed increases by 10 feet.",
        "You gain darkvision with a range of 120 feet.",
      ],
    },
    { type: "entries", name: "Great Tree", entries: [] },
    {
      type: "list",
      items: [
        "You gain resistance to poison damage.",
      ],
    },
  ]));
  assert.equal(guardian.length, 2);
  assert.equal(guardian[0].label, "Primal Beast");
  assert.deepEqual(guardian[0].changes, [
    { kind: "speed-add", value: "10" },
    { kind: "sense-grant", target: "darkvision", value: "120" },
  ]);
  assert.equal(guardian[1].label, "Great Tree");
  assert.deepEqual(guardian[1].changes, [
    { kind: "damage-resist", value: "poison" },
  ]);

  // 4. Alter Self: named entries choice (only Aquatic Adaptation produces numeric buff)
  const alterSelf = extractSpellBuffEffects(timed([
    "When you cast the spell, choose one of the following options, the effects of which last for the duration of the spell.",
    {
      type: "entries",
      name: "Aquatic Adaptation",
      entries: ["You gain a swimming speed equal to 40 feet."],
    },
    {
      type: "entries",
      name: "Natural Weapons",
      entries: ["You grow claws, fangs, spines, horns, or a different natural weapon of your choice."],
    },
  ].map(n => (typeof n === "object" && n.name === "Aquatic Adaptation"
    ? { ...n, entries: ["You gain a swimming speed of 40 feet."] }
    : n))));
  assert.equal(alterSelf.length, 1);
  assert.equal(alterSelf[0].label, "Aquatic Adaptation");
  assert.deepEqual(alterSelf[0].changes, [{ kind: "speed-grant", target: "swim", value: "40" }]);

  // 5. Primordial Ward: sentence 1 resistances kept, sentence 2 reaction immunity rejected
  const primordial = extractSpellBuffEffects(timed([
    "You have resistance to acid, cold, fire, lightning, and thunder damage for the spell's duration.",
    "When you take damage of one of those types, you can use your reaction to gain immunity to that type of damage, including against the triggering attack.",
  ]));
  assert.equal(primordial.length, 1);
  assert.deepEqual(
    primordial[0].changes,
    ["acid", "cold", "fire", "lightning", "thunder"].map(dt => ({ kind: "damage-resist", value: dt })),
  );

  // 6. Ordainment of Mist "除...外所有伤害" guard keeps only cold immunity
  const mist = extractSpellBuffEffects(timed([
    "在法术持续时间内，你对除火焰伤害外的所有伤害具有抗性，并对寒冷伤害具有免疫。",
  ]));
  assert.deepEqual(mist, [
    { slug: "buff", label: "", changes: [{ kind: "damage-immune", value: "cold" }] },
  ]);

  // 7. Object subject, exclusion guard, and random/conditional trigger exclusions
  assert.deepEqual(extractSpellBuffEffects(timed(["The wall has resistance to cold damage."])), []);
  assert.deepEqual(extractSpellBuffEffects(timed(["The target loses resistance to fire damage."])), []);
  assert.deepEqual(extractSpellBuffEffects(timed(["你克服目标对火焰伤害的抗性。"])), []);
  assert.deepEqual(extractSpellBuffEffects(timed(["Whenever a creature hits you, roll a d6; on a roll of 6, you gain a +2 bonus to AC."])), []);

  // 8. extractSpellSemantics integrates buffEffects
  const sem = extractSpellSemantics(timed(["You gain a +2 bonus to AC."]), { level: 4 });
  assert.deepEqual(sem.buffEffects, [
    { slug: "buff", label: "", changes: [{ kind: "ac-bonus", value: "2" }] },
  ]);

  // 9. Investiture of Flame / Ice: immune clause truncation avoids leaking paired resistance into immunity
  assert.deepEqual(
    extractSpellBuffEffects(timed(["You are immune to fire damage, and you have resistance to cold damage."])),
    [{
      slug: "buff",
      label: "",
      changes: [
        { kind: "damage-resist", value: "cold" },
        { kind: "damage-immune", value: "fire" },
      ],
    }],
  );
  assert.deepEqual(
    extractSpellBuffEffects(timed(["You are immune to cold damage, and you have resistance to fire damage."])),
    [{
      slug: "buff",
      label: "",
      changes: [
        { kind: "damage-resist", value: "fire" },
        { kind: "damage-immune", value: "cold" },
      ],
    }],
  );

  // 10. Real Tasha's Otherworldly Guise flight wording ("giving you a flying speed of 40 feet") & PHB True Seeing
  const tashasReal = extractSpellBuffEffects(timed([
    "Uttering an incantation, you draw on the magic of the Lower Planes or Upper Planes (your choice) to transform yourself.",
    {
      type: "list",
      items: [
        "You are immune to fire and poison damage (Lower Planes) or radiant and necrotic damage (Upper Planes).",
        "You are immune to the {@condition poisoned} condition (Lower Planes) or the {@condition charmed} condition (Upper Planes).",
        "Spectral wings appear on your back, giving you a flying speed of 40 feet.",
        "You have a +2 bonus to AC.",
      ],
    },
  ]));
  assert.equal(tashasReal.length, 2);
  assert.equal(tashasReal[0].changes.some(c => c.kind === "speed-grant" && c.target === "fly" && c.value === "40"), true);
  assert.equal(tashasReal[1].changes.some(c => c.kind === "speed-grant" && c.target === "fly" && c.value === "40"), true);

  assert.deepEqual(
    extractSpellBuffEffects(timed([
      "For the duration, the creature has {@sense truesight}, notices secret doors hidden by magic, and can see into the Ethereal Plane, all out to a range of 120 feet.",
    ])),
    [{
      slug: "buff",
      label: "",
      changes: [{ kind: "sense-grant", target: "truesight", value: "120" }],
    }],
  );

  // 11. False-positive rejections for created walls/eyes, immunity predicates, one-turn burst, tables, and thresholds
  assert.deepEqual(extractSpellBuffEffects(timed([
    "An {@condition Invisible|XPHB} wall of force springs into existence at a point you choose within range.",
    "It is immune to all damage and can't be dispelled by dispel magic.",
  ])), []);
  assert.deepEqual(extractSpellBuffEffects(timed([
    "A nonmagical wall of solid stone springs into existence at a point you choose within range.",
    "The wall is an object made of stone that can be damaged and thus breached. Each panel has AC 15 and 30 Hit Points per inch of thickness, and it has Immunity to Poison and Psychic damage.",
  ])), []);
  assert.deepEqual(extractSpellBuffEffects(timed([
    "You create an {@condition Invisible|XPHB}, invulnerable eye within range that hovers for the duration. It also has {@sense Darkvision|XPHB} with a range of 30 feet.",
  ])), []);
  assert.deepEqual(extractSpellBuffEffects(timed([
    "The target succeeds automatically if it is immune to being {@condition charmed}.",
  ])), []);
  assert.deepEqual(extractSpellBuffEffects(timed([
    "Creatures that don't sleep, such as elves, or that have {@variantrule Immunity|XPHB} to the {@condition Exhaustion|XPHB} condition automatically succeed on saves against this spell.",
  ])), []);
  assert.deepEqual(extractSpellBuffEffects(timed([
    "Whether you hit or miss, your walking speed increases by 30 feet until the end of that turn.",
  ])), []);
  assert.deepEqual(extractSpellBuffEffects(timed([
    "你让射程内的一个生物窥见自己的未来。掷一枚{@dice d4}决定结果：",
    {
      type: "table",
      rows: [["3", "它获得10点临时生命值，并在法术持续时间内免疫{@condition 恐慌}状态。"]],
    },
  ])), []);
  assert.deepEqual(extractSpellBuffEffects(timed([
    "此法术对免疫寒冷伤害的生物、构装体和亡灵无效。",
  ])), []);

  // Crustacean Form keeps creature buffs (ac-min, swim, blindsight) while rejecting threshold sentence's di:ALL
  assert.deepEqual(
    extractSpellBuffEffects(timed([
      "持续时间内，你的护甲等级变为20（如果原本不高于此值），获得40尺的游泳速度，并获得30尺范围内的{@sense 盲视}。",
      "此外，你的以太壳具有15生命值的伤害阈值。伤害阈值使你免疫所有伤害，除非伤害数量等于或超过阈值价值，在这种情况下你会正常受到伤害。",
    ])),
    [{
      slug: "buff",
      label: "",
      changes: [
        { kind: "ac-min", value: "20" },
        { kind: "speed-grant", target: "swim", value: "40" },
        { kind: "sense-grant", target: "blindsight", value: "30" },
      ],
    }],
  );
});

test("Stage 1 semantics fixes: reject non-formula tags, preserve fallback +@mod and Bigby target mod, filter conditional self-damage and concentration con saves", () => {
  // 1. Non-numeric / non-formula tag text (Rock Slam {@damage 倒地}) yields empty terms
  assert.deepEqual(parseExpressionToTerms("倒地", []), []);

  // 2. Fallback heal clause preserves +@mod for both '+' and 'plus'
  const fallbackHealPlus = extractDamageClauses({
    strs: ["The creature regains {@dice 1d6} plus your spellcasting ability modifier hit points."],
    mode: "player",
    isSpell: true,
  });
  assert.equal(fallbackHealPlus.length, 1);
  assert.equal(fallbackHealPlus[0].role, "heal");
  assert.deepEqual(fallbackHealPlus[0].terms[0].symbolicBonuses, ["spell-mod"]);

  // 3. Leading target phrase ("Bludgeoning damage to the target equal to ...") keeps damage type and +@mod
  const bigbyCrush = extractDamageClauses({
    strs: ["While the hand grapples the target, dealing Bludgeoning damage to the target equal to {@damage 4d6} plus your spellcasting ability modifier."],
    mode: "player",
    isSpell: true,
  });
  assert.equal(bigbyCrush.length, 1);
  assert.deepEqual(bigbyCrush[0].terms[0].types, ["bludgeoning"]);
  assert.deepEqual(bigbyCrush[0].terms[0].symbolicBonuses, ["spell-mod"]);

  // 4. Conditional caster self-damage suppressed (Wish, Kinetic Jaunt, Chinese Creeping Touch), unconditional Life Transference kept
  assert.deepEqual(
    extractDamageClauses({
      strs: ["Each time you cast a spell until you finish a long rest, you take {@damage 1d10} necrotic damage per level of that spell."],
      mode: "player",
      isSpell: true,
    }),
    [],
  );
  assert.deepEqual(
    extractDamageClauses({
      strs: ["If you end your turn in an occupied space, you are shunted to the last unoccupied space you occupied, and you take {@damage 1d8} force damage."],
      mode: "player",
      isSpell: true,
    }),
    [],
  );
  assert.deepEqual(
    extractDamageClauses({
      strs: ["若蜘蛛被消灭或无法返回，你的手掌将自动复原，但你会受到1d6心灵伤害。"],
      mode: "player",
      isSpell: true,
    }),
    [],
  );
  const lifeTransf = extractDamageClauses({
    strs: ["You take {@damage 4d8} necrotic damage, which can't be reduced in any way, and one creature of your choice regains hit points."],
    mode: "player",
    isSpell: true,
  });
  assert.equal(lifeTransf.length, 1);
  assert.deepEqual(lifeTransf[0].terms[0].types, ["necrotic"]);

  // 5. Concentration-only CON save in fallbackSaveAbilities excluded when primary save already extracted
  const synSave = extractSavingThrow({
    entries: [
      "Each creature in a 20-foot-radius sphere must make an Intelligence saving throw. A target takes {@damage 8d6} psychic damage on a failed save.",
      "It subtracts {@dice d6} from its attack rolls and Constitution saving throws to maintain {@status concentration}.",
    ],
    isSpell: true,
    fallbackSaveAbilities: ["intelligence", "constitution"],
  });
  assert.deepEqual(synSave?.abilities, ["int"]);
});
