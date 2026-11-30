import test from "node:test";
import assert from "node:assert/strict";

import {
  applyNameFixesToBabeleContext,
  fixTranslatedName,
  resolveItemArmorKind,
  sanitizeBabeleEntry,
} from "../module/scripts/domain/babele/name-sanitizer.mjs";

test("resolveItemArmorKind reads V13 system.type.value and falls back to legacy system.armor.type", () => {
  assert.equal(resolveItemArmorKind({ system: { type: { value: "shield" } } }), "shield");
  assert.equal(resolveItemArmorKind({ system: { armor: { type: "heavy" } } }), "heavy");
  assert.equal(resolveItemArmorKind({ system: {} }), null);
  assert.equal(resolveItemArmorKind(null), null);
});

test("fixTranslatedName strips glued/duplicate English suffixes while preserving valid tails", () => {
  assert.equal(fixTranslatedName("光亮术light", "Light"), "光亮术");
  assert.equal(
    fixTranslatedName("法术卷轴：防护能量伤害protection from energy", "Spell Scroll: Protection from Energy"),
    "法术卷轴：防护能量伤害",
  );
  assert.equal(
    fixTranslatedName("半身人（轻足）halfling (lightfoot)", "Halfling (Lightfoot)"),
    "半身人（轻足）",
  );
  assert.equal(
    fixTranslatedName("酸液/毒素acid/poison", "Acid/Poison"),
    "酸液/毒素",
  );
  assert.equal(
    fixTranslatedName("酸液/毒素 acid/poison", "Acid/Poison"),
    "酸液/毒素",
  );

  // Valid bilingual suffix should stay intact (while cleaning glued duplicate inside head)
  assert.equal(fixTranslatedName("火球术 Fireball", "Fireball"), "火球术 Fireball");
  assert.equal(fixTranslatedName("火球术fireball Fireball", "Fireball"), "火球术 Fireball");

  // Capitalized proper noun not matching whole English title is preserved
  assert.equal(fixTranslatedName("古代语Hurrock", "Ancient Hurrock"), "古代语Hurrock");

  // Joiner-linked English phrase is preserved
  assert.equal(fixTranslatedName("光亮和Light", "Light"), "光亮和Light");
  assert.equal(fixTranslatedName("火焰与fire", "Fire"), "火焰与fire");
  assert.equal(fixTranslatedName("冰霜、cold", "Cold"), "冰霜、cold");
});

test("fixTranslatedName applies shield-armor suffix rewrite only when itemSubType is shield", () => {
  assert.equal(fixTranslatedName("木质护盾术", "Wooden Shield", "shield"), "木质盾牌");
  assert.equal(fixTranslatedName("守护护盾术 +1", "Shield +1", "shield"), "守护盾牌 +1");
  assert.equal(fixTranslatedName("魔法护盾术shield +2", "Magic Shield +2", "shield"), "魔法盾牌 +2");
  assert.equal(fixTranslatedName("活化护盾术animated shield", "Animated Shield", "shield"), "活化盾牌");

  // Spells keep 护盾术 intact
  assert.equal(fixTranslatedName("护盾术", "Shield", null), "护盾术");
  assert.equal(fixTranslatedName("护盾术shield", "Shield", "spell"), "护盾术");
});

test("sanitizeBabeleEntry cleans top-level, tokenName, and nested items non-destructively", () => {
  const input = {
    name: "活化护盾术animated shield",
    tokenName: "守护者guardian",
    description: "<p>中文描述</p>",
    items: {
      "Wooden Shield": { name: "木质护盾术", description: "<p>盾牌</p>" },
      AbCdEf1234567890: { name: "火球术fireball" },
      "Light": { name: "光亮术light" },
    },
  };
  const snapshotCopy = structuredClone(input);

  const sanitized = sanitizeBabeleEntry(
    input,
    {
      name: "Animated Shield",
      itemSubType: "shield",
      embeddedItems: [{ name: "Wooden Shield", subType: "shield" }],
    },
    "Animated Shield",
  );

  // Input untouched
  assert.deepEqual(input, snapshotCopy);
  assert.equal(sanitized.name, "活化盾牌");
  assert.equal(sanitized.tokenName, "守护者guardian"); // sourceInfo.name is Animated Shield, not Guardian
  assert.equal(sanitized.items["Wooden Shield"].name, "木质盾牌");
  assert.equal(sanitized.items.AbCdEf1234567890.name, "火球术fireball"); // 16-char ID skipped
  assert.equal(sanitized.items.Light.name, "光亮术");

  // Entry key fallback cleans tokenName when sourceInfo omitted
  const byKey = sanitizeBabeleEntry({ name: "光亮术light", tokenName: "光亮术light" }, {}, "Light");
  assert.equal(byKey.name, "光亮术");
  assert.equal(byKey.tokenName, "光亮术");
});

test("applyNameFixesToBabeleContext mutates translated name, token, and matched embedded items", () => {
  const context = {
    source: {
      name: "Animated Shield",
      system: { type: { value: "shield" } },
      prototypeToken: { name: "Shield Sentinel" },
      items: [
        { _id: "item1", name: "Heavy Shield", system: { armor: { type: "shield" } } },
        { _id: "item2", name: "Shield", system: { type: { value: "spell" } } },
        { _id: "item3", name: "Fireball", system: {} },
      ],
    },
    translated: {
      name: "活化护盾术animated shield",
      prototypeToken: { name: "护盾哨兵shield sentinel" },
      items: [
        { _id: "item1", name: "重型护盾术" },
        { _id: "item2", name: "护盾术shield" },
        { _id: "item3", name: "火球术" },
      ],
    },
    metadata: { collection: "test.pack" },
  };

  const changed = applyNameFixesToBabeleContext(context);
  assert.equal(changed, 4);
  assert.equal(context.translated.name, "活化盾牌");
  assert.equal(context.translated.prototypeToken.name, "护盾哨兵");
  assert.equal(context.translated.items[0].name, "重型盾牌");
  assert.equal(context.translated.items[1].name, "护盾术");
  assert.equal(context.translated.items[2].name, "火球术");
});
