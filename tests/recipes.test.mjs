import test from "node:test";
import assert from "node:assert/strict";
import { deflateRawSync } from "node:zlib";

import { isKnown2024Source, normalizeKeyPart } from "../module/scripts/domain/identity.mjs";
import {
  BUILTIN_RECIPES,
  clearRuntimeRecipes,
  compileRecipe,
  deriveRecipeId,
  listRegisteredRecipes,
  registerRuntimeRecipes,
  resolveEffectiveAutomation,
  setWorldCustomRecipes,
  unregisterRuntimeRecipes,
  validateRecipe,
  validateRecipeList,
} from "../module/scripts/domain/recipes/index.mjs";
import { convertClassRecord, convertFeatureRecord } from "../module/scripts/domain/class-converter.mjs";
import { convertItemRecord } from "../module/scripts/domain/item-converter.mjs";
import { convertMonsterRecord } from "../module/scripts/domain/monster-converter.mjs";
import { convertBackgroundRecord, convertRaceRecord } from "../module/scripts/domain/origin-converter.mjs";
import { convertSpellRecord } from "../module/scripts/domain/spell-converter.mjs";
import { buildWorldDocumentRefreshPlan } from "../module/scripts/domain/world-refresh.mjs";
import { buildSnapshotArtifacts } from "../module/scripts/domain/builder/snapshot-builder.mjs";
import { loadChineseDatasetFromFS } from "../module/scripts/domain/builder/source-loader.mjs";
import { createSpellImporter } from "../module/scripts/runtime/importer.mjs";
import { lintSingleDocument } from "../tools/lib/corpus-linter.mjs";

function makeSpellRecord(overrides = {}) {
  const source = overrides.source ?? "PHB";
  const englishName = Object.hasOwn(overrides, "englishName") ? overrides.englishName : "Test Spell";
  const chineseName = Object.hasOwn(overrides, "chineseName") ? overrides.chineseName : "测试法术";
  const norm = normalizeKeyPart(englishName ?? chineseName ?? "spell");
  return {
    identity: {
      key: `spell|${normalizeKeyPart(source)}|${englishName ? norm : `zh:${norm}`}`,
      prop: "spell",
      source,
      rulesEdition: overrides.rulesEdition ?? (isKnown2024Source(source) ? "2024" : "2014"),
      englishName,
      chineseName,
      library: overrides.library ?? "official",
    },
    pairingStatus: overrides.pairingStatus ?? (englishName && chineseName ? "bilingual" : (englishName ? "en-only" : "zh-only")),
    english: overrides.english ?? null,
    chinese: overrides.chinese ?? null,
    sideData: overrides.sideData ?? null,
    recipe: overrides.recipe ?? null,
    auditNotes: overrides.auditNotes ?? [],
  };
}

function makeGenericRecord(prop, overrides = {}) {
  const source = overrides.source ?? "PHB";
  const englishName = Object.hasOwn(overrides, "englishName") ? overrides.englishName : "Test Entity";
  const chineseName = Object.hasOwn(overrides, "chineseName") ? overrides.chineseName : "测试条目";
  const norm = normalizeKeyPart(englishName ?? chineseName ?? prop);
  return {
    identity: {
      key: `${prop}|${normalizeKeyPart(source)}|${norm}`,
      prop,
      source,
      rulesEdition: overrides.rulesEdition ?? (isKnown2024Source(source) ? "2024" : "2014"),
      englishName,
      chineseName,
      library: overrides.library ?? "official",
    },
    pairingStatus: overrides.pairingStatus ?? (englishName && chineseName ? "bilingual" : (englishName ? "en-only" : "zh-only")),
    english: overrides.english ?? null,
    chinese: overrides.chinese ?? null,
    sideData: overrides.sideData ?? null,
    recipe: overrides.recipe ?? null,
    auditNotes: [],
  };
}

function makeMonsterRecord(overrides = {}) {
  const source = overrides.source ?? "MM";
  const englishName = overrides.englishName ?? "Test Construct";
  const chineseName = overrides.chineseName ?? "测试构装体";
  return {
    identity: {
      key: `monster|${normalizeKeyPart(source)}|${normalizeKeyPart(englishName)}`,
      prop: "monster",
      source,
      rulesEdition: overrides.rulesEdition ?? "2014",
      englishName,
      chineseName,
      library: overrides.library ?? "official",
    },
    pairingStatus: "bilingual",
    english: overrides.english ?? {
      name: englishName,
      source,
      size: ["M"],
      type: "construct",
      ac: [14],
      hp: { average: 33, formula: "6d8 + 6" },
      speed: { walk: 30 },
      str: 14,
      dex: 12,
      con: 12,
      int: 6,
      wis: 10,
      cha: 5,
      cr: "1",
      action: [{ name: "Slam", entries: ["{@atk mw} {@hit 4} to hit, reach 5 ft., one target. {@h}6 ({@damage 1d8 + 2}) bludgeoning damage."] }],
    },
    chinese: overrides.chinese ?? {
      name: chineseName,
      ENG_name: englishName,
      source,
      action: [{ name: "猛击", entries: ["近战攻击。"] }],
    },
    legendaryGroup: null,
    sideData: overrides.sideData ?? null,
    recipe: overrides.recipe ?? null,
    auditNotes: [],
  };
}

function buildTestZipBytes(items) {
  const encoder = new TextEncoder();
  const localParts = [];
  const cdParts = [];
  let offset = 0;

  for (const item of items) {
    const nameBuf = encoder.encode(item.name);
    const raw = encoder.encode(item.text);
    const compressed = new Uint8Array(deflateRawSync(raw));

    const local = new Uint8Array(30);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true);
    lv.setUint16(8, 8, true);
    lv.setUint32(18, compressed.length, true);
    lv.setUint32(22, raw.length, true);
    lv.setUint16(26, nameBuf.length, true);
    localParts.push(local, nameBuf, compressed);

    const cd = new Uint8Array(46);
    const cv = new DataView(cd.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 8, true);
    cv.setUint32(20, compressed.length, true);
    cv.setUint32(24, raw.length, true);
    cv.setUint16(28, nameBuf.length, true);
    cv.setUint32(42, offset, true);
    cdParts.push(cd, nameBuf);

    offset += local.length + nameBuf.length + compressed.length;
  }

  const cdLen = cdParts.reduce((s, p) => s + p.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, items.length, true);
  ev.setUint16(10, items.length, true);
  ev.setUint32(12, cdLen, true);
  ev.setUint32(16, offset, true);

  const all = [...localParts, ...cdParts, eocd];
  const out = new Uint8Array(all.reduce((s, p) => s + p.length, 0));
  let pos = 0;
  for (const part of all) {
    out.set(part, pos);
    pos += part.length;
  }
  return out;
}

function createMemoryVirtualFS(label, filesMap) {
  const encoder = new TextEncoder();
  return {
    label,
    async hasFile(relPath) {
      return filesMap.has(relPath);
    },
    async readText(relPath) {
      const val = filesMap.get(relPath);
      if (typeof val === "string") return val;
      if (val instanceof Uint8Array) return new TextDecoder().decode(val);
      throw new Error(`Missing virtual file "${relPath}"`);
    },
    async readBytes(relPath) {
      const val = filesMap.get(relPath);
      if (val instanceof Uint8Array) return val;
      if (typeof val === "string") return encoder.encode(val);
      throw new Error(`Missing virtual file "${relPath}"`);
    },
    async listJsonFiles(relDir) {
      const prefix = `${relDir.replace(/^\/+|\/+$/g, "")}/`;
      return [...filesMap.keys()]
        .filter(k => k.startsWith(prefix) && k.endsWith(".json") && !k.slice(prefix.length).includes("/"))
        .sort();
    },
  };
}

function assertLintZeroErrors(doc, contextLabel) {
  const issues = lintSingleDocument(doc);
  const errors = issues.filter(i => i.severity !== "warning");
  assert.equal(
    errors.length,
    0,
    `${contextLabel} produced lint errors: ${errors.map(e => `[${e.rule}] ${e.detail}`).join("; ")}`,
  );
}

test("BUILTIN_RECIPES are pure JSON-compatible data, bilingual-complete, edition-isolated, and pass strict validation", () => {
  assert.ok(BUILTIN_RECIPES.length >= 24);
  const seenIds = new Set();

  for (const recipe of BUILTIN_RECIPES) {
    // 1. Pure JSON round-trip check
    const roundTripped = JSON.parse(JSON.stringify(recipe));
    assert.deepEqual(roundTripped, recipe, `Recipe "${recipe.id}" contains non-JSON values or methods`);

    // 2. Strict bilingual validation check
    const validation = validateRecipe(recipe, { requireBilingual: true });
    assert.equal(
      validation.valid,
      true,
      `Built-in recipe "${recipe.id}" failed bilingual validation: ${validation.issues.map(i => `${i.path}: ${i.message}`).join("; ")}`,
    );

    // 3. Unique derived IDs & single-edition isolation
    const rid = deriveRecipeId(recipe);
    assert.equal(seenIds.has(rid), false, `Duplicate recipe ID: ${rid}`);
    seenIds.add(rid);

    if (Array.isArray(recipe.match.sources)) {
      const has2024 = recipe.match.sources.some(s => isKnown2024Source(s));
      const has2014 = recipe.match.sources.some(s => !isKnown2024Source(s));
      assert.equal(has2024 && has2014, false, `Recipe "${rid}" mixes 2014 & 2024 sources`);
    }
  }
});

test("validateRecipe strictly rejects missing identifiers, cross-edition sources, malformed templates, and missing zh labels when required", () => {
  // Missing match fields
  assert.equal(validateRecipe(null).valid, false);
  assert.equal(
    validateRecipe({ match: { source: "PHB", englishName: "Hex" }, template: "smite", params: { damage: [{ formula: "1d6", type: "fire" }] } }).valid,
    false,
  );
  assert.equal(
    validateRecipe({ match: { prop: "spell", englishName: "Hex" }, template: "smite", params: { damage: [{ formula: "1d6", type: "fire" }] } }).valid,
    false,
  );
  assert.equal(
    validateRecipe({ match: { prop: "spell", source: "PHB" }, template: "smite", params: { damage: [{ formula: "1d6", type: "fire" }] } }).valid,
    false,
  );

  // Cross-edition mix rejected
  const crossEd = validateRecipe({
    match: { prop: "spell", sources: ["PHB", "XPHB"], englishName: "Hex" },
    template: "patch",
    params: { identifier: "hex" },
  });
  assert.equal(crossEd.valid, false);
  assert.ok(crossEd.issues.some(i => i.path === "match.sources"));

  // Unknown template & invalid per-template params rejected
  assert.equal(
    validateRecipe({ match: { prop: "spell", source: "PHB", englishName: "X" }, template: "bogus", params: {} }).valid,
    false,
  );
  assert.equal(
    validateRecipe({ match: { prop: "spell", source: "XGE", englishName: "X" }, template: "exclusive-modes", params: { modes: [{ slug: "only-one", label: "Only One" }] } }).valid,
    false,
  );
  assert.equal(
    validateRecipe({ match: { prop: "spell", source: "PHB", englishName: "X" }, template: "zone-hazard", params: {} }).valid,
    false,
  );
  assert.equal(
    validateRecipe({ match: { prop: "spell", source: "PHB", englishName: "X" }, template: "phased-state", params: { initial: { slug: "a", label: "A" } } }).valid,
    false,
  );
  assert.equal(
    validateRecipe({ match: { prop: "spell", source: "PHB", englishName: "X" }, template: "mark-rider", params: {} }).valid,
    false,
  );
  assert.equal(
    validateRecipe({ match: { prop: "spell", source: "PHB", englishName: "X" }, template: "smite", params: { damage: [] } }).valid,
    false,
  );
  assert.equal(
    validateRecipe({ match: { prop: "spell", source: "PHB", englishName: "X" }, template: "enchant-item", params: { enchantmentEffects: [] } }).valid,
    false,
  );
  assert.equal(
    validateRecipe({ match: { prop: "classFeature", source: "PHB", englishName: "X" }, template: "resource-pool", params: { identifier: "ki" } }).valid,
    false,
  );
  assert.equal(
    validateRecipe({ match: { prop: "classFeature", source: "PHB", englishName: "X" }, template: "ability-cap-asi", params: { level: 20 } }).valid,
    false,
  );
  assert.equal(
    validateRecipe({ match: { prop: "item", source: "PHB", englishName: "X" }, template: "composite", params: {} }).valid,
    false,
  );

  // Bilingual check catches missing zh label only when requireBilingual: true
  const monoSpell = {
    match: { prop: "spell", source: "PHB", englishName: "Single Lang" },
    template: "smite",
    params: {
      label: "Smite Hit",
      damage: [{ formula: "1d6", type: "radiant" }],
    },
  };
  assert.equal(validateRecipe(monoSpell, { requireBilingual: false }).valid, true);
  assert.equal(validateRecipe(monoSpell, { requireBilingual: true }).valid, false);
});

test("all 10 recipe templates compile & convert with 0 lint errors, explicit spellSlot, and locale-invariant _id", () => {
  const spellFixtures = [
    makeSpellRecord({
      source: "XGE",
      englishName: "Ceremony",
      chineseName: "婚礼仪式",
      english: { name: "Ceremony", source: "XGE", level: 1, school: "A", time: [{ number: 1, unit: "hour" }], range: { type: "point", distance: { type: "touch" } }, duration: [{ type: "instant" }], entries: ["Ritual ceremony."] },
      chinese: { name: "婚礼仪式", source: "XGE", level: 1, school: "A", entries: ["宗教仪式。"] },
    }),
    makeSpellRecord({
      source: "XGE",
      englishName: "Guardian of Nature",
      chineseName: "自然守卫",
      english: { name: "Guardian of Nature", source: "XGE", level: 4, school: "T", time: [{ number: 1, unit: "bonus" }], range: { type: "point", distance: { type: "self" } }, duration: [{ type: "timed", duration: { type: "minute", amount: 1 }, concentration: true }], entries: ["Transform."] },
      chinese: { name: "自然守卫", source: "XGE", level: 4, school: "T", entries: ["自然形态。"] },
    }),
    makeSpellRecord({
      source: "PHB",
      englishName: "Hunger of Hadar",
      chineseName: "哈达之饥渴",
      english: { name: "Hunger of Hadar", source: "PHB", level: 3, school: "C", time: [{ number: 1, unit: "action" }], range: { type: "point", distance: { type: "feet", amount: 150 } }, duration: [{ type: "timed", duration: { type: "minute", amount: 1 }, concentration: true }], areaTags: ["S"], entries: ["Void sphere."] },
      chinese: { name: "哈达之饥渴", source: "PHB", level: 3, school: "C", entries: ["虚空球域。"] },
    }),
    makeSpellRecord({
      source: "PHB",
      englishName: "Witch Bolt",
      chineseName: "巫术箭",
      english: { name: "Witch Bolt", source: "PHB", level: 1, school: "V", time: [{ number: 1, unit: "action" }], range: { type: "point", distance: { type: "feet", amount: 30 } }, duration: [{ type: "timed", duration: { type: "minute", amount: 1 }, concentration: true }], entries: ["Lightning arc."] },
      chinese: { name: "巫术箭", source: "PHB", level: 1, school: "V", entries: ["闪电箭。"] },
    }),
    makeSpellRecord({
      source: "PHB",
      englishName: "Hex",
      chineseName: "脆弱诅咒",
      english: { name: "Hex", source: "PHB", level: 1, school: "E", time: [{ number: 1, unit: "bonus" }], range: { type: "point", distance: { type: "feet", amount: 90 } }, duration: [{ type: "timed", duration: { type: "hour", amount: 1 }, concentration: true }], entries: ["Curse."] },
      chinese: { name: "脆弱诅咒", source: "PHB", level: 1, school: "E", entries: ["诅咒。"] },
    }),
    makeSpellRecord({
      source: "PHB",
      englishName: "Wrathful Smite",
      chineseName: "愤怒重击",
      english: { name: "Wrathful Smite", source: "PHB", level: 1, school: "V", time: [{ number: 1, unit: "bonus" }], range: { type: "point", distance: { type: "self" } }, duration: [{ type: "timed", duration: { type: "minute", amount: 1 }, concentration: true }], entries: ["Wrathful strike."] },
      chinese: { name: "愤怒重击", source: "PHB", level: 1, school: "V", entries: ["愤怒斩击。"] },
    }),
    makeSpellRecord({
      source: "PHB",
      englishName: "Elemental Weapon",
      chineseName: "元素武器",
      english: { name: "Elemental Weapon", source: "PHB", level: 3, school: "T", time: [{ number: 1, unit: "action" }], range: { type: "point", distance: { type: "touch" } }, duration: [{ type: "timed", duration: { type: "hour", amount: 1 }, concentration: true }], entries: ["Enchant weapon."] },
      chinese: { name: "元素武器", source: "PHB", level: 3, school: "T", entries: ["附魔武器。"] },
    }),
  ];

  for (const rec of spellFixtures) {
    const zh = convertSpellRecord(rec, { snapshotId: "snap-r", nameMode: "zh" }).document;
    const en = convertSpellRecord(rec, { snapshotId: "snap-r", nameMode: "en" }).document;
    assertLintZeroErrors(zh, `zh spell ${rec.identity.englishName}`);
    assertLintZeroErrors(en, `en spell ${rec.identity.englishName}`);
    assert.equal(zh.flags.neptunium.automationSource, "recipe");
    assert.ok(zh.flags.neptunium.recipeId);
    assert.equal(zh.flags.neptunium.recipeOrigin, "builtin");

    const zhActs = Object.values(zh.system.activities);
    const enActs = Object.values(en.system.activities);
    assert.deepEqual(zhActs.map(a => a._id), enActs.map(a => a._id), `${rec.identity.englishName} _id invariance`);
    for (const act of zhActs) {
      assert.equal(typeof act.consumption?.spellSlot, "boolean", `${rec.identity.englishName} missing explicit spellSlot boolean`);
    }
  }

  // Verify specific details of compiled templates
  const cerDoc = convertSpellRecord(spellFixtures[0], { snapshotId: "snap-r", nameMode: "zh" }).document;
  assert.equal(Object.keys(cerDoc.system.activities).length, 6);

  const gonDoc = convertSpellRecord(spellFixtures[1], { snapshotId: "snap-r", nameMode: "zh" }).document;
  assert.equal(Object.keys(gonDoc.system.activities).length, 3);
  assert.ok(Object.values(gonDoc.system.activities).some(a => a.damage?.parts?.[0]?.types?.includes("force")));

  const hadarDoc = convertSpellRecord(spellFixtures[2], { snapshotId: "snap-r", nameMode: "zh" }).document;
  const hadarActs = Object.values(hadarDoc.system.activities);
  assert.equal(hadarActs.length, 3);
  assert.equal(hadarActs[0].consumption.spellSlot, true);
  assert.equal(hadarActs[1].consumption.spellSlot, false);
  assert.equal(hadarActs[2].consumption.spellSlot, false);

  const hexDoc = convertSpellRecord(spellFixtures[4], { snapshotId: "snap-r", nameMode: "zh" }).document;
  const hexActs = Object.values(hexDoc.system.activities);
  assert.equal(hexActs.length, 3);
  assert.equal(hexActs[0].consumption.spellSlot, true);
  assert.equal(hexActs[1].consumption.spellSlot, false);
  assert.equal(hexActs[2].consumption.spellSlot, false);
  assert.equal(hexDoc.effects[0].statuses[0], "cursed");

  const ewDoc = convertSpellRecord(spellFixtures[6], { snapshotId: "snap-r", nameMode: "zh" }).document;
  const ewAct = Object.values(ewDoc.system.activities)[0];
  assert.equal(ewAct.type, "enchant");
  assert.equal(ewDoc.effects.length, 15);
  assert.equal(ewAct.effects[0].level.min, 3);
  assert.equal(ewAct.effects[14].level.min, 7);
  assert.equal(ewAct.effects[14].level.max, null);

  // Core migrated composite / resource-pool / ability-cap-asi edition isolation (2014 PHB vs 2024 XPHB)
  const torchPhb = convertItemRecord(makeGenericRecord("item", {
    source: "PHB",
    englishName: "Torch",
    chineseName: "火把",
    english: { name: "Torch", source: "PHB", type: "G", entries: ["Torch."] },
  }), { snapshotId: "snap-r", nameMode: "zh" });
  const torchXphb = convertItemRecord(makeGenericRecord("item", {
    source: "XPHB",
    englishName: "Torch",
    chineseName: "火把",
    english: { name: "Torch", source: "XPHB", type: "G", entries: ["Torch."] },
  }), { snapshotId: "snap-r", nameMode: "zh" });
  assertLintZeroErrors(torchPhb.document, "Torch PHB");
  assertLintZeroErrors(torchXphb.document, "Torch XPHB");
  assert.equal(torchPhb.document.flags.neptunium.automationSource, "recipe");
  assert.equal(torchXphb.document.flags.neptunium.automationSource, "recipe");
  assert.equal(torchPhb.overrideSrd, true);
  assert.equal(Object.values(torchPhb.document.system.activities)[1].activation.type, "action");
  assert.equal(Object.values(torchXphb.document.system.activities)[1].activation.type, "util");

  const lohPhb = convertFeatureRecord(makeGenericRecord("classFeature", {
    source: "PHB",
    englishName: "Lay on Hands",
    chineseName: "圣疗",
    english: { name: "Lay on Hands", source: "PHB", className: "Paladin", level: 1, entries: ["Touch pool."] },
  }), { snapshotId: "snap-r", nameMode: "zh" });
  const lohXphb = convertFeatureRecord(makeGenericRecord("classFeature", {
    source: "XPHB",
    englishName: "Lay On Hands",
    chineseName: "圣疗",
    english: { name: "Lay On Hands", source: "XPHB", className: "Paladin", level: 1, entries: ["Touch pool."] },
  }), { snapshotId: "snap-r", nameMode: "zh" });
  assertLintZeroErrors(lohPhb.document, "Lay on Hands PHB");
  assertLintZeroErrors(lohXphb.document, "Lay On Hands XPHB");
  assert.equal(Object.values(lohPhb.document.system.activities)[0].activation.type, "action");
  assert.equal(Object.values(lohXphb.document.system.activities)[0].activation.type, "bonus");

  const pcPhb = convertFeatureRecord(makeGenericRecord("classFeature", {
    source: "PHB",
    englishName: "Primal Champion",
    chineseName: "原初斗士",
    english: { name: "Primal Champion", source: "PHB", className: "Barbarian", level: 20, entries: ["Cap 24."] },
  }), { snapshotId: "snap-r" });
  const pcXphb = convertFeatureRecord(makeGenericRecord("classFeature", {
    source: "XPHB",
    englishName: "Primal Champion",
    chineseName: "原初斗士",
    english: { name: "Primal Champion", source: "XPHB", className: "Barbarian", level: 20, entries: ["Cap 25."] },
  }), { snapshotId: "snap-r" });
  assertLintZeroErrors(pcPhb.document, "Primal Champion PHB");
  assertLintZeroErrors(pcXphb.document, "Primal Champion XPHB");
  assert.equal(pcPhb.document.system.advancement[0].configuration.max, 24);
  assert.equal(pcXphb.document.system.advancement[0].configuration.max, 25);

  const biXphb = convertFeatureRecord(makeGenericRecord("classFeature", {
    source: "XPHB",
    englishName: "Bardic Inspiration",
    chineseName: "诗人激励",
    english: { name: "Bardic Inspiration", source: "XPHB", className: "Bard", level: 1, entries: ["Inspiration."] },
  }), { snapshotId: "snap-r" });
  assert.equal(biXphb.document.flags.neptunium.automationSource, "recipe");
  assert.equal(biXphb.document.system.identifier, "bardic-inspiration");
  assert.equal(biXphb.document.system.uses.max, "max(1, @abilities.cha.mod)");

  // `patch` over BOTH prose-generated and base sideData activities/effects (removeActivityIds, appendActivities, appendEffects, stripEffectFlagNamespaces)
  const fireballProse = makeSpellRecord({
    source: "PHB",
    englishName: "Fireball",
    chineseName: "火球术",
    english: {
      name: "Fireball",
      source: "PHB",
      level: 3,
      school: "V",
      time: [{ number: 1, unit: "action" }],
      range: { type: "point", distance: { type: "feet", amount: 150 } },
      duration: [{ type: "instant" }],
      damageInflict: ["fire"],
      savingThrow: ["dexterity"],
      conditionInflict: ["prone"],
      entries: ["Dex save for {@damage 8d6} fire damage and knocked {@condition prone}."],
    },
  });
  const baseFb = convertSpellRecord(fireballProse, { snapshotId: "snap-r" }).document;
  const origActId = Object.keys(baseFb.system.activities)[0];

  const patchedProse = convertSpellRecord(fireballProse, {
    snapshotId: "snap-r",
    nameMode: "zh",
    extraRecipes: [
      {
        id: "spell.phb.fireball.patch-prose",
        match: { prop: "spell", source: "PHB", englishName: "Fireball" },
        template: "patch",
        params: {
          appendActivities: [
            {
              slug: "afterburn",
              foundryId: "fbAfterburn",
              kind: "damage",
              label: { en: "Afterburn", zh: "余烬灼烧" },
              activation: { type: "", condition: { en: "End of turn", zh: "回合结束时" } },
              spellSlot: false,
              damage: [{ formula: "1d6", type: "fire" }],
            },
          ],
          appendEffects: [
            {
              slug: "singed",
              foundryId: "fbSinged",
              label: { en: "Singed", zh: "焦灼" },
              buffs: [{ kind: "speed-add", value: "-5" }],
              flags: { "midi-qol": { temp: true } },
            },
          ],
          stripEffectFlagNamespaces: ["midi-qol"],
        },
      },
    ],
  }).document;
  assertLintZeroErrors(patchedProse, "patch over prose");
  assert.equal(patchedProse.flags.neptunium.automationSource, "recipe");
  assert.equal(Object.keys(patchedProse.system.activities).length, 2);
  assert.equal(patchedProse.effects.length, 2);
  assert.equal(patchedProse.effects[1].flags["midi-qol"], undefined);

  const removedProse = convertSpellRecord(fireballProse, {
    snapshotId: "snap-r",
    extraRecipes: [
      {
        id: "spell.phb.fireball.remove-act",
        match: { prop: "spell", source: "PHB", englishName: "Fireball" },
        template: "patch",
        params: {
          removeActivityIds: [origActId],
          appendActivities: [
            {
              slug: "replacement",
              foundryId: "fbReplacement",
              kind: "save",
              label: { en: "Blaze", zh: "烈焰" },
              save: { ability: "dex", onSave: "half" },
              damage: [{ formula: "8d6", type: "fire" }],
            },
          ],
        },
      },
    ],
  }).document;
  assert.equal(Object.hasOwn(removedProse.system.activities, origActId), false);
  assert.equal(Object.keys(removedProse.system.activities).length, 1);

  // Cross-entity recipes (class, race, background, monster)
  const clsRec = convertClassRecord(makeGenericRecord("class", {
    source: "PHB",
    englishName: "Mystic",
    chineseName: "秘术师",
    english: { name: "Mystic", source: "PHB", hd: { number: 1, faces: 8 }, classFeatures: [] },
  }), {
    snapshotId: "snap-r",
    extraRecipes: [
      {
        id: "class.phb.mystic",
        match: { prop: "class", source: "PHB", englishName: "Mystic" },
        template: "resource-pool",
        params: { identifier: "psi-points", max: "10", recovery: [{ period: "lr", type: "recoverAll" }] },
      },
    ],
  });
  assert.equal(clsRec.document.flags.neptunium.automationSource, "recipe");
  assert.equal(clsRec.document.system.identifier, "psi-points");

  const raceRec = convertRaceRecord(makeGenericRecord("race", {
    source: "PHB",
    englishName: "Elf",
    chineseName: "精灵",
    english: { name: "Elf", source: "PHB", size: ["M"], speed: 30, entries: [] },
  }), {
    snapshotId: "snap-r",
    extraRecipes: [
      {
        id: "race.phb.elf",
        match: { prop: "race", source: "PHB", englishName: "Elf" },
        template: "patch",
        params: { appendEffects: [{ slug: "trance", label: { en: "Fey Ancestry", zh: "妖精血统" }, transfer: true }] },
      },
    ],
  });
  assert.equal(raceRec.document.flags.neptunium.automationSource, "recipe");
  assert.equal(raceRec.document.effects.length, 1);

  const bgRec = convertBackgroundRecord(makeGenericRecord("background", {
    source: "PHB",
    englishName: "Acolyte",
    chineseName: "侍僧",
    english: { name: "Acolyte", source: "PHB", entries: [] },
  }), {
    snapshotId: "snap-r",
    extraRecipes: [
      {
        id: "background.phb.acolyte",
        match: { prop: "background", source: "PHB", englishName: "Acolyte" },
        template: "patch",
        params: { appendEffects: [{ slug: "shelter", label: { en: "Shelter", zh: "虔诚庇护" }, transfer: true }] },
      },
    ],
  });
  assert.equal(bgRec.document.flags.neptunium.automationSource, "recipe");

  const monsterRec = convertMonsterRecord(makeMonsterRecord(), {
    snapshotId: "snap-r",
    extraRecipes: [
      {
        id: "monster.mm.test-construct",
        match: { prop: "monster", source: "MM", englishName: "Test Construct" },
        template: "patch",
        params: {
          appendEffects: [{ slug: "ward", label: { en: "Arcane Armor", zh: "奥术护甲" }, transfer: true, buffs: [{ kind: "ac-bonus", value: "2" }] }],
        },
      },
    ],
  });
  assert.equal(monsterRec.document.flags.neptunium.automationSource, "recipe");
  assert.equal(monsterRec.document.effects.length, 1);
});

test("upstream Plutonium spell sideData skips mechanics by default (keeping img) and obeys precedence + overrideSrd SRD boundary", async () => {
  try {
    const upstreamSpell = makeSpellRecord({
      source: "XPHB",
      library: "official",
      englishName: "Arcane Burst",
      chineseName: "奥术爆裂",
      english: {
        name: "Arcane Burst",
        source: "XPHB",
        level: 2,
        school: "V",
        time: [{ number: 1, unit: "action" }],
        range: { type: "point", distance: { type: "feet", amount: 60 } },
        duration: [{ type: "instant" }],
        damageInflict: ["force"],
        savingThrow: ["dexterity"],
        entries: ["Dex save for {@damage 3d8} force damage."],
      },
      chinese: { name: "奥术爆裂", source: "XPHB", level: 2, school: "V", entries: ["敏捷豁免 3d8 力场伤害。"] },
      sideData: {
        name: "Arcane Burst",
        source: "XPHB",
        img: "icons/magic/arcane/orb-fire-orange.webp",
        activities: [{ type: "utility", name: "Broken Plutonium Activity" }],
        effects: [{ name: "Broken Plutonium Effect", statuses: ["stunned"] }],
      },
    });

    // 1. Upstream spell skips sideData activities/effects while keeping safe img
    const skipped = convertSpellRecord(upstreamSpell, { snapshotId: "snap-prec", nameMode: "zh" }).document;
    assert.equal(skipped.flags.neptunium.automationSource, "english-structured");
    assert.equal(skipped.img, "icons/magic/arcane/orb-fire-orange.webp");
    assert.equal(Object.values(skipped.system.activities)[0].type, "save");
    assert.equal(skipped.effects.length, 0);

    // 2. Explicit opt-in or library==="ours" applies full record.sideData
    const optedIn = convertSpellRecord(upstreamSpell, { snapshotId: "snap-prec", useUpstreamSpellSideData: true }).document;
    assert.equal(optedIn.flags.neptunium.automationSource, "side-data");
    assert.equal(Object.values(optedIn.system.activities)[0].type, "utility");

    const oursSpell = convertSpellRecord({
      ...upstreamSpell,
      identity: { ...upstreamSpell.identity, library: "ours" },
    }, { snapshotId: "snap-prec" }).document;
    assert.equal(oursSpell.flags.neptunium.automationSource, "side-data");

    // 3. Full precedence hierarchy:
    // recordSideData (with opt-in) < inline neptuniumRecipe < extraRecipes < world(errata) < api(errata)
    const layeredSpell = {
      ...upstreamSpell,
      english: {
        ...upstreamSpell.english,
        neptuniumRecipe: {
          template: "smite",
          params: { label: { en: "Inline Layer", zh: "内联层" }, damage: [{ formula: "1d4", type: "force" }] },
        },
      },
    };
    const inlineWinsOverRecordSideData = resolveEffectiveAutomation({
      prop: "spell",
      source: "XPHB",
      englishName: "Arcane Burst",
      chineseName: "奥术爆裂",
      library: "ours",
      recordSideData: layeredSpell.sideData,
      englishRaw: layeredSpell.english,
    });
    assert.equal(inlineWinsOverRecordSideData.usedRecipe, true);
    assert.equal(inlineWinsOverRecordSideData.recipeOrigin, "inline");

    setWorldCustomRecipes([
      {
        id: "spell.xphb.arcane-burst.world",
        match: { prop: "spell", source: "XPHB", englishName: "Arcane Burst" },
        template: "smite",
        params: { label: { en: "World Layer", zh: "世界层" }, damage: [{ formula: "2d4", type: "force" }] },
      },
    ]);
    const worldWinsOverInline = resolveEffectiveAutomation({
      prop: "spell",
      source: "XPHB",
      englishName: "Arcane Burst",
      chineseName: "奥术爆裂",
      library: "ours",
      recordSideData: layeredSpell.sideData,
      englishRaw: layeredSpell.english,
    });
    assert.equal(worldWinsOverInline.recipeOrigin, "world");

    registerRuntimeRecipes([
      {
        id: "spell.xphb.arcane-burst.api",
        match: { prop: "spell", source: "XPHB", englishName: "Arcane Burst" },
        template: "smite",
        params: { label: { en: "API Layer", zh: "API 层" }, damage: [{ formula: "3d4", type: "force" }] },
      },
    ]);
    const apiWinsOverWorld = resolveEffectiveAutomation({
      prop: "spell",
      source: "XPHB",
      englishName: "Arcane Burst",
      chineseName: "奥术爆裂",
      library: "ours",
      recordSideData: layeredSpell.sideData,
      englishRaw: layeredSpell.english,
    });
    assert.equal(apiWinsOverWorld.recipeOrigin, "api");

    // 4. Importer SRD boundary: overrideSrd=true blocks SRD mechanics while allowing SRD art;
    // overrideSrd=false lets SRD win and deletes stale recipeId/recipeOrigin
    clearRuntimeRecipes();
    setWorldCustomRecipes("");

    const packs = [
      {
        collection: "dnd-players-handbook.spells",
        documentName: "Item",
        locked: true,
        async getIndex() {
          return new Map([
            [
              "srd24ArcBurst001",
              {
                _id: "srd24ArcBurst001",
                uuid: "Compendium.dnd-players-handbook.spells.Item.srd24ArcBurst001",
                name: "Arcane Burst",
                type: "spell",
                img: "icons/magic/lightning/bolt-blue.webp",
                system: { level: 2, source: { book: "PHB", rules: "2024" } },
              },
            ],
          ]);
        },
        async getDocument() {
          return {
            uuid: "Compendium.dnd-players-handbook.spells.Item.srd24ArcBurst001",
            name: "Arcane Burst",
            img: "icons/magic/lightning/bolt-blue.webp",
            system: {
              activities: {
                srdSave000000001: { _id: "srdSave000000001", type: "save", name: "SRD Save" },
              },
            },
            effects: [],
          };
        },
      },
      {
        collection: "dnd5e.items",
        documentName: "Item",
        locked: true,
        async getIndex() {
          return new Map([
            [
              "srd14Torch000001",
              {
                _id: "srd14Torch000001",
                uuid: "Compendium.dnd5e.items.Item.srd14Torch000001",
                name: "Torch",
                type: "equipment",
                img: "icons/sundries/lights/torch-brown.webp",
                system: { source: { book: "PHB", rules: "2014" } },
              },
            ],
          ]);
        },
        async getDocument() {
          return {
            uuid: "Compendium.dnd5e.items.Item.srd14Torch000001",
            name: "Torch",
            img: "icons/sundries/lights/torch-brown.webp",
            system: {
              activities: {
                srdTorchIllum001: { _id: "srdTorchIllum001", type: "utility", name: "SRD Illuminate" },
              },
              advancement: [
                { _id: "srdAdv0000000001", type: "Trait", level: 0, title: "SRD Adv" },
              ],
            },
            effects: [],
          };
        },
      },
    ];

    const importer = createSpellImporter({
      snapshotClient: /** @type {any} */ ({ async fetchSourceCatalog() { return []; } }),
      getSettings: () => ({
        activeSnapshotId: "snap-srd",
        snapshotStorePath: "neptunium-snapshots",
        defaultNameMode: "zh",
        defaultDescriptionLanguage: "zh",
        localMechanicsReuseMode: "official-only",
        reuseLocalVisuals: true,
      }),
      getPacks: () => packs,
    });

    const plainSpellNoImg = {
      ...upstreamSpell,
      sideData: null,
    };

    const blockedSrd = await importer.prepareSpellDocument(plainSpellNoImg, {
      extraRecipes: [
        {
          id: "spell.xphb.arcane-burst.override",
          match: { prop: "spell", source: "XPHB", englishName: "Arcane Burst" },
          priority: "errata",
          overrideSrd: true,
          template: "smite",
          params: { label: { en: "Recipe Strike", zh: "配方打击" }, damage: [{ formula: "4d6", type: "force" }] },
        },
      ],
    });
    assert.equal(blockedSrd.document.flags.neptunium.automationSource, "recipe");
    assert.equal(blockedSrd.document.flags.neptunium.recipeId, "spell.xphb.arcane-burst.override");
    assert.equal(blockedSrd.document.img, "icons/magic/lightning/bolt-blue.webp"); // Icon still reused!
    assert.equal(Object.hasOwn(blockedSrd.document.system.activities, "srdSave000000001"), false);

    const yieldedToSrd = await importer.prepareSpellDocument(plainSpellNoImg, {
      extraRecipes: [
        {
          id: "spell.xphb.arcane-burst.yield",
          match: { prop: "spell", source: "XPHB", englishName: "Arcane Burst" },
          priority: "default",
          overrideSrd: false,
          template: "smite",
          params: { label: { en: "Default Recipe", zh: "默认配方" }, damage: [{ formula: "4d6", type: "force" }] },
        },
      ],
    });
    assert.equal(yieldedToSrd.srdReused, true);
    assert.equal(yieldedToSrd.document.flags.neptunium.automationSource, "official-book");
    assert.equal(yieldedToSrd.document.flags.neptunium.recipeId, undefined);
    assert.equal(yieldedToSrd.document.flags.neptunium.recipeOrigin, undefined);
    assert.equal(Object.hasOwn(yieldedToSrd.document.system.activities, "srdSave000000001"), true);

    // Core PHB Torch has overrideSrd: true, blocking SRD activities & advancement
    const torchPrepared = await importer.prepareEntityDocument(
      "item",
      makeGenericRecord("item", {
        source: "PHB",
        englishName: "Torch",
        chineseName: "火把",
        english: { name: "Torch", source: "PHB", type: "G", entries: ["Torch."] },
        chinese: { name: "火把", source: "PHB", type: "G", entries: ["火把。"] },
      }),
    );
    assert.equal(torchPrepared.document.flags.neptunium.automationSource, "recipe");
    assert.equal(torchPrepared.document.flags.neptunium.recipeId, "item.phb.torch");
    assert.equal(Object.hasOwn(torchPrepared.document.system.activities, "srdTorchIllum001"), false);
    assert.equal(torchPrepared.document.system.advancement?.length ?? 0, 0);
  } finally {
    clearRuntimeRecipes();
    setWorldCustomRecipes("");
  }
});

test("loadChineseDatasetFromFS loads ours/recipes(.json) fail-soft and buildSnapshotArtifacts attaches record.recipe across entities", async () => {
  const siteZip = buildTestZipBytes([
    {
      name: "data/books.json",
      text: JSON.stringify({ book: [{ source: "PHB", name: "Player's Handbook" }] }),
    },
    { name: "data/spells/index.json", text: JSON.stringify({}) },
  ]);

  const fsMap = new Map([
    ["site.zip", siteZip],
    [
      "ours/brew/custom.json",
      JSON.stringify({
        _meta: { sources: [{ json: "OursTest", full: "测试自制书" }] },
        spell: [{ name: "星环术", ENG_name: "Star Ring", source: "OursTest", level: 2, school: "V", entries: ["星环。"] }],
        monster: [{ name: "星界狼", ENG_name: "Star Wolf", source: "OursTest", size: ["M"], type: "beast", cr: "1", action: [{ name: "啮咬", entries: ["撕咬。"] }] }],
        feat: [{ name: "星辰敏锐", ENG_name: "Star Keen", source: "OursTest", entries: ["敏锐。"] }],
      }),
    ],
    [
      "ours/recipes.json",
      JSON.stringify({
        recipes: [
          {
            id: "ours.spell.star-ring",
            match: { prop: "spell", source: "OursTest", englishName: "Star Ring" },
            template: "zone-hazard",
            params: {
              cast: { label: { en: "Cast Star Ring", zh: "施放星环术" } },
              triggers: [{ label: { en: "Star Burn", zh: "星焰灼烧" }, save: { ability: "dex", onSave: "half" }, damage: [{ formula: "3d6", type: "radiant" }] }],
            },
          },
          { match: { prop: "spell" }, template: "bogus", params: {} }, // invalid entry skipped fail-soft
        ],
      }),
    ],
    [
      "ours/recipes/entities.json",
      JSON.stringify([
        {
          id: "ours.monster.star-wolf",
          match: { prop: "monster", source: "OursTest", chineseName: "星界狼" },
          template: "patch",
          params: { appendEffects: [{ slug: "pack", label: { en: "Pack Aura", zh: "狼群光环" }, transfer: true }] },
        },
        {
          id: "ours.feat.star-keen",
          match: { prop: "feat", source: "OursTest", englishName: "Star Keen" },
          template: "resource-pool",
          params: { identifier: "star-focus", max: "@prof", recovery: [{ period: "lr", type: "recoverAll" }] },
        },
      ]),
    ],
    ["ours/recipes/broken.json", "{not-json"],
  ]);

  const chineseData = await loadChineseDatasetFromFS({
    fs: createMemoryVirtualFS("mem-recipes", fsMap),
    entityTypes: ["spell", "monster", "feat"],
  });
  assert.equal(chineseData.recipes?.length, 3);
  assert.ok(chineseData.warnings.some(w => w.code === "recipe-file-malformed" && w.params.path === "ours/recipes/broken.json"));
  assert.ok(chineseData.warnings.some(w => w.code === "recipe-invalid" && w.params.path === "ours/recipes.json"));

  const artifacts = await buildSnapshotArtifacts({
    snapshotId: "snap-rec-build",
    createdAt: "2026-12-03T00:00:00.000Z",
    entityTypes: ["spell", "monster", "feat"],
    shardingMode: "fixed256",
    chineseData,
    englishData: null,
  });

  const spellIdx = JSON.parse(artifacts.files.get("index/spell.json"));
  const spellShard = JSON.parse(artifacts.files.get(`shards/spell/${spellIdx[0].bucket}.json`));
  const spellRecord = Object.values(spellShard)[0];
  assert.equal(spellRecord.recipe?.id, "ours.spell.star-ring");
  const spellDoc = convertSpellRecord(spellRecord, { snapshotId: "snap-rec-build", nameMode: "zh" }).document;
  assert.equal(spellDoc.flags.neptunium.automationSource, "recipe");
  assert.equal(spellDoc.flags.neptunium.recipeOrigin, "ours");

  const monIdx = JSON.parse(artifacts.files.get("index/monster.json"));
  const monShard = JSON.parse(artifacts.files.get(`shards/monster/${monIdx[0].bucket}.json`));
  const monRecord = Object.values(monShard)[0];
  assert.equal(monRecord.recipe?.id, "ours.monster.star-wolf");
  const monDoc = convertMonsterRecord(monRecord, { snapshotId: "snap-rec-build" }).document;
  assert.equal(monDoc.flags.neptunium.automationSource, "recipe");

  const featIdx = JSON.parse(artifacts.files.get("index/feat.json"));
  const featShard = JSON.parse(artifacts.files.get(`shards/feat/${featIdx[0].bucket}.json`));
  const featRecord = Object.values(featShard)[0];
  assert.equal(featRecord.recipe?.id, "ours.feat.star-keen");
  const featDoc = convertFeatureRecord(featRecord, { snapshotId: "snap-rec-build" }).document;
  assert.equal(featDoc.flags.neptunium.automationSource, "recipe");
  assert.equal(featDoc.system.identifier, "star-focus");
});

test("world custom JSON setting, runtime API registration, and M7 world-refresh recipe provenance work fail-soft", () => {
  try {
    // Malformed world JSON fails soft and clears prior world recipes
    const badJsonRes = setWorldCustomRecipes("{broken-json");
    assert.equal(badJsonRes.registeredIds.length, 0);
    assert.equal(badJsonRes.invalidCount, 1);

    // Mixed valid/invalid array registers valid entries and reports invalid entries
    const mixedRes = setWorldCustomRecipes([
      {
        id: "world.xge.ceremony.errata",
        match: { prop: "spell", source: "XGE", englishName: "Ceremony" },
        template: "smite",
        params: { label: { en: "World Override", zh: "世界覆盖" }, damage: [{ formula: "2d8", type: "radiant" }] },
      },
      { match: { prop: "spell", source: "XGE" }, template: "smite", params: {} },
    ]);
    assert.deepEqual(mixedRes.registeredIds, ["world.xge.ceremony.errata"]);
    assert.equal(mixedRes.invalidCount, 1);

    const worldList = listRegisteredRecipes({ origin: "world" });
    assert.equal(worldList.length, 1);
    assert.equal(worldList[0].priority, "errata");
    assert.equal(worldList[0].overrideSrd, true);

    // Runtime API registration & namespaced unregistration
    const apiReg = registerRuntimeRecipes([
      {
        id: "api.tce.tasha.errata",
        match: { prop: "spell", source: "TCE", englishName: "Tasha's Otherworldly Guise" },
        template: "smite",
        params: { label: { en: "API Override", zh: "API 覆盖" }, damage: [{ formula: "3d8", type: "radiant" }] },
      },
    ], { namespace: "custom-mod" });
    assert.deepEqual(apiReg.registeredIds, ["api.tce.tasha.errata"]);
    assert.equal(listRegisteredRecipes({ origin: "api" }).length, 1);

    const validatedList = validateRecipeList({ recipes: [{ match: { prop: "spell", source: "PHB", englishName: "Test" }, template: "smite", params: { damage: [{ formula: "1d6", type: "fire" }] } }] });
    assert.equal(validatedList.validRecipes.length, 1);

    const compiled = compileRecipe({
      match: { prop: "spell", source: "PHB", englishName: "Hex" },
      template: "smite",
      params: { label: { en: "Hit", zh: "打击" }, damage: [{ formula: "1d6", type: "necrotic" }] },
    });
    assert.equal(compiled.template, "smite");
    assert.ok(Array.isArray(compiled.sideData.activities));

    // M7 World Refresh: "text" preserves recipeId/recipeOrigin while updating description,
    // "mechanics" propagates new recipe provenance
    const baseRec = makeSpellRecord({
      source: "XPHB",
      englishName: "World Test Spell",
      chineseName: "世界测试法术",
      english: {
        name: "World Test Spell",
        source: "XPHB",
        level: 1,
        school: "V",
        time: [{ number: 1, unit: "action" }],
        range: { type: "point", distance: { type: "feet", amount: 60 } },
        duration: [{ type: "instant" }],
        entries: ["Version 1 text."],
      },
      chinese: { name: "世界测试法术", source: "XPHB", level: 1, school: "V", entries: ["第一版文本。"] },
    });

    const existingDoc = convertSpellRecord(baseRec, {
      snapshotId: "snap-1",
      extraRecipes: [
        {
          id: "recipe.v1",
          match: { prop: "spell", source: "XPHB", englishName: "World Test Spell" },
          template: "smite",
          params: { label: { en: "V1 Hit", zh: "第一版命中" }, damage: [{ formula: "1d6", type: "fire" }] },
        },
      ],
    }).document;

    const targetV2 = convertSpellRecord({
      ...baseRec,
      chinese: { name: "世界测试法术", source: "XPHB", level: 1, school: "V", entries: ["第二版文本。"] },
    }, {
      snapshotId: "snap-2",
      extraRecipes: [
        {
          id: "recipe.v2",
          match: { prop: "spell", source: "XPHB", englishName: "World Test Spell" },
          template: "smite",
          params: { label: { en: "V2 Hit", zh: "第二版命中" }, damage: [{ formula: "2d8", type: "radiant" }] },
        },
      ],
    }).document;

    const textPlan = buildWorldDocumentRefreshPlan("Item", existingDoc, targetV2, "text");
    assert.equal(textPlan.hasChanges, true);
    assert.equal(textPlan.documentUpdate["flags.neptunium"].automationSource, "recipe");
    assert.equal(textPlan.documentUpdate["flags.neptunium"].recipeId, "recipe.v1");
    assert.equal(textPlan.documentUpdate["flags.neptunium"].recipeOrigin, "api");

    const mechPlan = buildWorldDocumentRefreshPlan("Item", existingDoc, targetV2, "mechanics");
    assert.equal(mechPlan.hasChanges, true);
    assert.equal(mechPlan.documentUpdate["flags.neptunium"].automationSource, "recipe");
    assert.equal(mechPlan.documentUpdate["flags.neptunium"].recipeId, "recipe.v2");

    assert.equal(unregisterRuntimeRecipes("custom-mod"), 1);
    assert.equal(listRegisteredRecipes({ origin: "api" }).length, 0);
  } finally {
    clearRuntimeRecipes();
    setWorldCustomRecipes("");
  }
});

test("Stage 3 symmetry: compiler preserves midiProperties and origin/monster converters merge recipe flags", () => {
  const compiled = compileRecipe({
    id: "api.midi.test",
    match: { prop: "spell", source: "PHB", englishName: "Midi Prop Spell" },
    template: "composite",
    params: {
      activities: [
        {
          slug: "cast",
          kind: "utility",
          label: { en: "Cast", zh: "施法" },
          midiProperties: { confirmTargets: "never", autoTargetAction: "none" },
        },
      ],
    },
  });
  assert.deepEqual(compiled.sideData.activities[0].midiProperties, {
    confirmTargets: "never",
    autoTargetAction: "none",
  });

  const raceRec = {
    identity: {
      key: "race|xphb|test-elf",
      prop: "race",
      source: "XPHB",
      rulesEdition: "2024",
      englishName: "Test Elf",
      chineseName: "测试精灵",
      library: "official",
    },
    pairingStatus: "bilingual",
    english: { name: "Test Elf", source: "XPHB", speed: 30, size: ["M"], entries: ["Fey ancestry."] },
    chinese: { name: "测试精灵", source: "XPHB", entries: ["精类血统。"] },
  };
  const raceConverted = convertRaceRecord(raceRec, {
    snapshotId: "snap-1",
    extraRecipes: [
      {
        match: { prop: "race", source: "XPHB", englishName: "Test Elf" },
        template: "composite",
        params: {
          flags: { "custom-module": { feyAncestry: true }, neptunium: { ignored: true } },
          effects: [{ slug: "fey", label: { en: "Fey", zh: "精类" }, transfer: true }],
        },
      },
    ],
  });
  assert.equal(raceConverted.document.flags.neptunium.automationSource, "recipe");
  assert.deepEqual(raceConverted.document.flags["custom-module"], { feyAncestry: true });

  const bgRec = {
    identity: {
      key: "background|xphb|test-sage",
      prop: "background",
      source: "XPHB",
      rulesEdition: "2024",
      englishName: "Test Sage",
      chineseName: "测试智者",
      library: "official",
    },
    pairingStatus: "bilingual",
    english: { name: "Test Sage", source: "XPHB", entries: ["Researcher."] },
    chinese: { name: "测试智者", source: "XPHB", entries: ["研究者。"] },
  };
  const bgConverted = convertBackgroundRecord(bgRec, {
    snapshotId: "snap-1",
    extraRecipes: [
      {
        match: { prop: "background", source: "XPHB", englishName: "Test Sage" },
        template: "composite",
        params: {
          flags: { "bg-flag": { tier: 2 } },
          effects: [{ slug: "sage", label: { en: "Research", zh: "研究" }, transfer: true }],
        },
      },
    ],
  });
  assert.equal(bgConverted.document.flags.neptunium.automationSource, "recipe");
  assert.deepEqual(bgConverted.document.flags["bg-flag"], { tier: 2 });

  const monsterRec = {
    identity: {
      key: "monster|xmm|test-imp",
      prop: "monster",
      source: "XMM",
      rulesEdition: "2024",
      englishName: "Test Imp",
      chineseName: "测试小魔鬼",
      library: "official",
    },
    pairingStatus: "bilingual",
    english: { name: "Test Imp", source: "XMM", size: ["T"], type: "fiend", ac: [13], hp: { average: 10, formula: "3d4 + 3" }, speed: { walk: 20 } },
    chinese: { name: "测试小魔鬼", source: "XMM" },
  };
  const monsterConverted = convertMonsterRecord(monsterRec, {
    snapshotId: "snap-1",
    extraRecipes: [
      {
        match: { prop: "monster", source: "XMM", englishName: "Test Imp" },
        template: "composite",
        params: {
          flags: { "monster-flag": { devilSight: true } },
          effects: [{ slug: "devil-sight", label: { en: "Devil Sight", zh: "魔鬼视界" }, transfer: true }],
        },
      },
    ],
  });
  assert.equal(monsterConverted.document.flags.neptunium.automationSource, "recipe");
  assert.deepEqual(monsterConverted.document.flags["monster-flag"], { devilSight: true });
});

test("validateRecipe aligns multi-source edition check with unified 2024 / 2014 official sets", () => {
  assert.equal(
    validateRecipe({
      match: { prop: "spell", sources: ["XPHB", "RHW", "DrDe-DaS"], englishName: "Unified Test" },
      template: "patch",
      params: { identifier: "unified-test" },
    }).valid,
    true,
  );
  const mixedWithXmts = validateRecipe({
    match: { prop: "spell", sources: ["XPHB", "XMtS"], englishName: "Mixed Test" },
    template: "patch",
    params: { identifier: "mixed-test" },
  });
  assert.equal(mixedWithXmts.valid, false);
  assert.ok(mixedWithXmts.issues.some(i => i.path === "match.sources"));
});
