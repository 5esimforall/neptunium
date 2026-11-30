import test from "node:test";
import assert from "node:assert/strict";

import { convertMonsterRecord } from "../module/scripts/domain/monster-converter.mjs";
import { isConditionalChineseRider, isConditionalEnglishRider } from "../module/scripts/domain/semantics/index.mjs";

test("isConditionalChineseRider and isConditionalEnglishRider distinguish unconditional extra damage from conditional riders", () => {
  // Unconditional Chinese rider tails
  assert.equal(isConditionalChineseRider("，外加 7（2d6）点毒素伤害。"), false);
  assert.equal(isConditionalChineseRider("，并额外造成 4（1d8）点火焰伤害。"), false);

  // Conditional Chinese rider clauses (from plutonium-cn-damage.mjs)
  assert.equal(isConditionalChineseRider("如果目标是一个不死生物，则额外受到 9（2d8）点光耀伤害。"), true);
  assert.equal(isConditionalChineseRider("若目标体型不超过大型，则额外受到 7（2d6）点钝击伤害。"), true);
  assert.equal(isConditionalChineseRider("每回合一次，命中时额外造成 3（1d6）点心灵伤害。"), true);
  assert.equal(isConditionalChineseRider("重击时额外造成 10（3d6）点暗蚀伤害。"), true);
  assert.equal(isConditionalChineseRider("生命值未满的目标额外受到 7（2d6）点暗蚀伤害。"), true);
  assert.equal(isConditionalChineseRider("该生物已陷入擒抱时额外受到 5（1d10）点钝击伤害。"), true);
  assert.equal(isConditionalChineseRider("消耗 1 点充能额外造成 9（2d8）点力场伤害。"), true);

  // English rider clauses
  assert.equal(isConditionalEnglishRider("plus 7 (2d6) poison damage."), false);
  assert.equal(isConditionalEnglishRider("If the target is an undead, it takes an extra 9 (2d8) radiant damage."), true);
  assert.equal(isConditionalEnglishRider("Once per turn, you can deal an extra 3 (1d6) fire damage."), true);
});

test("convertMonsterRecord merges unconditional extra damage into primary attack and splits conditional riders into manual buttons", () => {
  const res = convertMonsterRecord(
    {
      identity: {
        key: "monster|ours|zh:审判骑士",
        prop: "monster",
        source: "OursTest",
        rulesEdition: "2024",
        englishName: "Inquisitor Knight",
        chineseName: "审判骑士",
        library: "ours",
      },
      pairingStatus: "zh-only",
      english: null,
      chinese: {
        name: "审判骑士",
        ENG_name: "Inquisitor Knight",
        source: "OursTest",
        size: ["M"],
        type: "humanoid",
        ac: [18],
        hp: { average: 65, formula: "10d8 + 20" },
        str: 16,
        dex: 12,
        con: 14,
        int: 10,
        wis: 14,
        cha: 14,
        cr: "4",
        action: [
          {
            name: "圣焰长剑",
            ENG_name: "Sunblade",
            entries: [
              "{@atk mw} 命中{@hit 5}，触及5尺，单一目标。{@h}7（{@damage 1d8 + 3}）点挥砍伤害，或双手使用时 8（{@damage 1d10 + 3}）点挥砍伤害，外加 4（{@damage 1d8}）点火焰伤害。如果目标是一个不死生物，则额外受到 9（{@damage 2d8}）点光耀伤害。",
            ],
          },
          {
            name: "淬毒匕首",
            ENG_name: "Venom Dagger",
            entries: [
              "{@atk mw} 命中{@hit 5}，触及5尺，单一目标。{@h}5（{@damage 1d4 + 3}）点穿刺伤害，且目标必须进行一次 {@dc 13} 的体质豁免，失败则受到 7（{@damage 2d6}）点毒素伤害并陷入{@condition 中毒}状态。",
            ],
          },
          {
            name: "震荡重锤",
            ENG_name: "Concussive Maul",
            entries: [
              "{@atk mw} 命中{@hit 5}，触及5尺，单一目标。{@h}10（{@damage 2d6 + 3}）点钝击伤害。如果目标是一个体型不超过大型的生物，它必须成功通过一次 {@dc 13} 的力量豁免，否则应声{@condition 倒地}。",
            ],
          },
        ],
      },
      legendaryGroup: null,
      sideData: null,
      auditNotes: [],
    },
    { snapshotId: "snap-cn-clauses" },
  );

  const doc = res.document;

  // 1. Sunblade: unconditional 1d8 fire merges into primary attack; conditional 2d8 radiant against undead splits into manual button; versatile 1d10+3 stays off extra damage buttons
  const sunblade = doc.items.find(i => i.name.includes("圣焰长剑"));
  assert.ok(sunblade);
  const sunActs = Object.values(sunblade.system.activities);
  const sunAttack = sunActs.find(a => a.type === "attack");
  const sunRiders = sunActs.filter(a => a.type === "damage");
  assert.ok(sunAttack);
  assert.equal(sunAttack.otherActivityId, "none");
  assert.equal(sunAttack.damage.parts.length, 2, "Primary attack must carry base slashing + unconditional fire");
  assert.deepEqual(sunAttack.damage.parts[0].types, ["slashing"]);
  assert.deepEqual(sunAttack.damage.parts[1].types, ["fire"]);

  assert.equal(sunRiders.length, 1, "Conditional undead damage must split into exactly 1 manual damage button");
  assert.equal(sunRiders[0].activation.type, "");
  assert.equal(sunRiders[0].activation.override, true);
  assert.equal(sunRiders[0].consumption.spellSlot, false);
  assert.deepEqual(sunRiders[0].damage.parts[0].types, ["radiant"]);
  assert.equal(sunRiders[0].damage.parts[0].number, 2);

  // 2. Venom Dagger: unambiguous unconditional on-hit save links attack.otherActivityId -> save._id
  const dagger = doc.items.find(i => i.name.includes("淬毒匕首"));
  assert.ok(dagger);
  const daggerActs = Object.values(dagger.system.activities);
  const daggerAtk = daggerActs.find(a => a.type === "attack");
  const daggerSave = daggerActs.find(a => a.type === "save");
  assert.ok(daggerAtk && daggerSave);
  assert.equal(daggerAtk.otherActivityId, daggerSave._id);
  assert.ok(dagger.effects.some(e => e.statuses.includes("poisoned")));

  // 3. Concussive Maul: conditional save ("如果目标是一个体型不超过大型的生物") MUST NOT auto-link -> otherActivityId === "none"
  const maul = doc.items.find(i => i.name.includes("震荡重锤"));
  assert.ok(maul);
  const maulActs = Object.values(maul.system.activities);
  const maulAtk = maulActs.find(a => a.type === "attack");
  const maulSave = maulActs.find(a => a.type === "save");
  assert.ok(maulAtk && maulSave);
  assert.equal(maulAtk.otherActivityId, "none");
});
