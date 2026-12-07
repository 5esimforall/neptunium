import test from "node:test";
import assert from "node:assert/strict";

import {
  generateStaticBabeleGapPack,
  renderEntityRecordToBabeleEntry,
} from "../tools/lib/babele/gap-generator.mjs";
import { astP, astRecharge, astTable, makeGenericShardRecord, makeMonsterShardRecord, makeSpellShardRecord } from "./helpers/uni-fixture.mjs";
import {
  buildSnapshotTranslationIndex,
  buildSourceAliasLookup,
  classifyBabeleEntryCoverage,
  matchDocumentToSnapshotIndex,
} from "../tools/lib/babele/gap-matcher.mjs";

test("classifyBabeleEntryCoverage distinguishes native-zh, babele-valid, babele-stub, and untranslated", () => {
  assert.equal(classifyBabeleEntryCoverage({ name: "火球术" }, undefined), "native-zh");
  assert.equal(classifyBabeleEntryCoverage({ name: "Fireball" }, { name: "火球术" }), "babele-valid");
  assert.equal(
    classifyBabeleEntryCoverage({ name: "Fireball" }, { name: "Fireball", description: "<p>A bright streak</p>" }),
    "babele-stub",
  );
  assert.equal(classifyBabeleEntryCoverage({ name: "Fireball" }, undefined), "untranslated");
});

test("matchDocumentToSnapshotIndex handles strict source alias, edition, sanity checks, and ambiguity", () => {
  const aliasMap = buildSourceAliasLookup([
    { source: "PHB", abbreviation: "PHB", englishName: "Player's Handbook (2014)", chineseName: "玩家手册", count: 10 },
  ]);
  const index = buildSnapshotTranslationIndex({
    spells: [
      {
        key: "spell|phb|fireball",
        prop: "spell",
        bucket: "0",
        source: "PHB",
        library: "official",
        rulesEdition: "2014",
        pairingStatus: "bilingual",
        englishName: "Fireball",
        chineseName: "火球术",
        level: 3,
        school: "V",
        castingTime: "1 action",
        range: "150 feet",
        components: "V, S, M",
        duration: "Instantaneous",
        ritual: false,
        concentration: false,
        hasStructuredAutomation: true,
        degraded: false,
      },
      {
        key: "spell|xphb|disagree",
        prop: "spell",
        bucket: "0",
        source: "XPHB",
        library: "official",
        rulesEdition: "2024",
        pairingStatus: "bilingual",
        englishName: "Disagree Spell",
        chineseName: "歧义译名乙",
        level: 2,
        school: "A",
        castingTime: "1 action",
        range: "Self",
        components: "V",
        duration: "Instantaneous",
        ritual: false,
        concentration: false,
        hasStructuredAutomation: true,
        degraded: false,
      },
      {
        key: "spell|tce|disagree",
        prop: "spell",
        bucket: "0",
        source: "TCE",
        library: "official",
        rulesEdition: "2014",
        pairingStatus: "bilingual",
        englishName: "Disagree Spell",
        chineseName: "歧义译名甲",
        level: 2,
        school: "A",
        castingTime: "1 action",
        range: "Self",
        components: "V",
        duration: "Instantaneous",
        ritual: false,
        concentration: false,
        hasStructuredAutomation: true,
        degraded: false,
      },
    ],
    monsters: [
      {
        key: "monster|mm|en:goblin",
        prop: "monster",
        bucket: "0",
        source: "MM",
        library: "official",
        rulesEdition: "2014",
        pairingStatus: "bilingual",
        englishName: "Goblin",
        chineseName: "地精",
        size: "S",
        type: "humanoid",
        cr: "1/4",
        crNumeric: 0.25,
        degraded: false,
      },
    ],
  });

  // Strict source match via alias ("PHB '14" -> "phb")
  const strict = matchDocumentToSnapshotIndex(
    { id: "s1", name: "Fireball", docType: "Item", subtype: "spell", sourceBook: "PHB '14", spellLevel: 3 },
    index,
    aliasMap,
  );
  assert.equal(strict.matched, true);
  if (strict.matched) assert.equal(strict.tier, "5etools-strict");

  // Wrong spell level rejected by sanity guard
  const wrongLevel = matchDocumentToSnapshotIndex(
    { id: "s2", name: "Fireball", docType: "Item", subtype: "spell", sourceBook: "PHB", spellLevel: 5 },
    index,
    aliasMap,
  );
  assert.equal(wrongLevel.matched, false);

  // Wrong monster CR rejected by sanity guard
  const wrongCr = matchDocumentToSnapshotIndex(
    { id: "m1", name: "Goblin", docType: "Actor", subtype: "npc", crNumeric: 2 },
    index,
    aliasMap,
  );
  assert.equal(wrongCr.matched, false);

  // Same edition alone is not cross-book evidence.
  const edResolved = matchDocumentToSnapshotIndex(
    { id: "s3", name: "Disagree Spell", docType: "Item", subtype: "spell", rulesEdition: "2024", spellLevel: 2 },
    index,
    aliasMap,
  );
  assert.equal(edResolved.matched, false, "edition alone does not prove a source match");

  // Unknown edition refuses to guess when translations disagree
  const ambiguous = matchDocumentToSnapshotIndex(
    { id: "s4", name: "Disagree Spell", docType: "Item", subtype: "spell", rulesEdition: "unknown", spellLevel: 2 },
    index,
    aliasMap,
  );
  assert.equal(ambiguous.matched, false);
  if (!ambiguous.matched) {
    assert.equal(ambiguous.reason, "ambiguous");
    assert.equal(ambiguous.candidates?.length, 2);
  }
});

test("renderEntityRecordToBabeleEntry renders monster items, rolltables, and enforces CPR name protection", () => {
  const goblinPayload = renderEntityRecordToBabeleEntry(
    "monster",
    makeMonsterShardRecord({
      id: "monster:mm:goblin",
      source: "MM",
      rulesEdition: "2014",
      en: {
        name: "Goblin",
        entries: [astP("Cunning humanoid.")],
        trait: [{ name: ["Nimble Escape"], entries: [astP("Can disengage as bonus action.")] }],
        action: [{ name: ["Scimitar"], entries: [astP("Melee weapon attack.")] }],
        spellcasting: [{ name: ["Spellcasting"], headerEntries: [astP("Can cast cantrips.")] }],
      },
      zh: {
        name: "地精",
        entries: [astP("诡计多端的类人生物。")],
        trait: [{ name: ["迅捷逃脱"], entries: [astP("可用附赠动作脱离。")] }],
        action: [{ name: ["弯刀"], entries: [astP("近战武器攻击。")] }],
        spellcasting: [{ name: ["施法"], headerEntries: [astP("可施放戏法。")] }],
      },
    }),
    {
      id: "g1",
      name: "Goblin",
      docType: "Actor",
      subtype: "npc",
      embeddedItems: [
        { name: "Nimble Escape (1/Turn)", type: "feat" },
        { name: "Scimitar", type: "weapon" },
        { name: "Spellcasting", type: "feat" },
      ],
    },
    { protectName: false, includeMonsterItems: true },
  );

  assert.equal(goblinPayload?.name, "地精");
  assert.ok(goblinPayload?.description?.includes("诡计多端"));
  assert.equal(goblinPayload?.items?.["Nimble Escape (1/Turn)"]?.name, "迅捷逃脱");
  assert.equal(goblinPayload?.items?.Scimitar?.name, "弯刀");
  assert.equal(goblinPayload?.items?.Spellcasting?.name, "施法");

  // CPR/GPS/MISC name protection strips actor & embedded item names, keeping Chinese descriptions
  const protectedPayload = renderEntityRecordToBabeleEntry(
    "monster",
    makeMonsterShardRecord({
      id: "monster:mm:goblin",
      source: "MM",
      rulesEdition: "2014",
      en: {
        name: "Goblin",
        entries: [astP("Cunning.")],
        action: [{ name: ["Scimitar"], entries: [astP("Melee attack.")] }],
      },
      zh: {
        name: "地精",
        entries: [astP("诡计多端。")],
        action: [{ name: ["弯刀"], entries: [astP("近战攻击。")] }],
      },
    }),
    {
      id: "g2",
      name: "Goblin",
      docType: "Actor",
      subtype: "npc",
      embeddedItems: [{ name: "Scimitar" }],
    },
    { protectName: true, includeMonsterItems: true },
  );
  assert.equal(protectedPayload?.name, undefined);
  assert.equal(protectedPayload?.tokenName, undefined);
  assert.equal(protectedPayload?.items?.Scimitar?.name, undefined);
  assert.ok(protectedPayload?.items?.Scimitar?.description?.includes("近战攻击"));

  // Table rows rendered via AST table
  const tablePayload = renderEntityRecordToBabeleEntry(
    "table",
    makeGenericShardRecord({
      prop: "table",
      id: "table:dmg:trinkets",
      source: "DMG",
      rulesEdition: "2014",
      en: { name: "Trinkets" },
      zh: {
        name: "小饰品表",
        table: [astTable([["d4"], ["物品"]], [[["1"], ["生锈的钥匙"]]])],
      },
    }),
    { id: "t1", name: "Trinkets", docType: "RollTable" },
  );
  assert.equal(tablePayload?.name, "小饰品表");
  assert.ok(tablePayload?.description?.includes("<table"));
  assert.ok(tablePayload?.description?.includes("生锈的钥匙"));

  // AST recharge nodes are stripped/formatted cleanly for both 2014 "(Recharge 5–6)", 5.x "Fire Breath", and no-embeddedItems fallback
  const dragonShard = makeMonsterShardRecord({
    id: "monster:mm:young-red-dragon",
    source: "MM",
    rulesEdition: "2014",
    en: {
      name: "Young Red Dragon",
      entries: [astP("Greedy red dragon.")],
      action: [{ name: ["Fire Breath ", astRecharge(5)], entries: [astP("Exhales fire.")] }],
    },
    zh: {
      name: "青年红龙",
      entries: [astP("贪婪的红龙。")],
      action: [{ name: ["火焰吐息 ", astRecharge(5)], entries: [astP("喷吐烈焰。")] }],
    },
  });

  const withEmbedded = renderEntityRecordToBabeleEntry(
    "monster",
    dragonShard,
    {
      id: "d1",
      name: "Young Red Dragon",
      docType: "Actor",
      subtype: "npc",
      embeddedItems: [
        { name: "Fire Breath (Recharge 5–6)", type: "feat" },
        { name: "Fire Breath", type: "feat" },
      ],
    },
  );
  assert.equal(withEmbedded?.items?.["Fire Breath (Recharge 5–6)"]?.name, "火焰吐息（充能 5–6）");
  assert.equal(withEmbedded?.items?.["Fire Breath"]?.name, "火焰吐息");

  const withoutEmbedded = renderEntityRecordToBabeleEntry(
    "monster",
    dragonShard,
    { id: "d2", name: "Young Red Dragon", docType: "Actor", subtype: "npc" },
  );
  assert.equal(withoutEmbedded?.items, undefined, "do not fabricate target item keys without an exported counterpart");
});

test("generateStaticBabeleGapPack handles precedence, protection, cross-pack safety, and stale neutralization", async () => {
  const snapshotIndex = buildSnapshotTranslationIndex({
    spells: [
      {
        key: "spell|phb|fireball",
        prop: "spell",
        bucket: "0",
        source: "PHB",
        library: "official",
        rulesEdition: "2014",
        pairingStatus: "bilingual",
        englishName: "Fireball",
        chineseName: "火球术",
        level: 3,
        school: "V",
        castingTime: "1 action",
        range: "150 feet",
        components: "V, S, M",
        duration: "Instantaneous",
        ritual: false,
        concentration: false,
        hasStructuredAutomation: true,
        degraded: false,
      },
      {
        key: "spell|phb|shield",
        prop: "spell",
        bucket: "0",
        source: "PHB",
        library: "official",
        rulesEdition: "2014",
        pairingStatus: "bilingual",
        englishName: "Shield",
        chineseName: "护盾术",
        level: 1,
        school: "A",
        castingTime: "1 reaction",
        range: "Self",
        components: "V, S",
        duration: "1 round",
        ritual: false,
        concentration: false,
        hasStructuredAutomation: true,
        degraded: false,
      },
    ],
    entitiesByType: {
      item: [
        {
          key: "item|phb|kama",
          prop: "item",
          bucket: "0",
          source: "PHB",
          library: "official",
          rulesEdition: "2014",
          pairingStatus: "bilingual",
          englishName: "Kama",
          chineseName: "镰刀",
        },
        {
          key: "item|phb|light-shield",
          prop: "item",
          bucket: "0",
          source: "PHB",
          library: "official",
          rulesEdition: "2014",
          pairingStatus: "bilingual",
          englishName: "Tower Shield",
          chineseName: "塔盾护盾术",
        },
      ],
    },
  });

  const shardRecords = new Map([
    ["spell|phb|fireball", makeSpellShardRecord({
      id: "spell|phb|fireball",
      source: "PHB",
      en: { name: "Fireball" },
      zh: { name: "火球术fireball", entries: [astP("炽热火球爆炸。")] },
    })],
    ["spell|phb|shield", makeSpellShardRecord({
      id: "spell|phb|shield",
      source: "PHB",
      en: { name: "Shield" },
      zh: { name: "护盾术", entries: [astP("隐形力场屏障保护你。")] },
    })],
    ["item|phb|kama", makeGenericShardRecord({
      prop: "item",
      id: "item|phb|kama",
      source: "PHB",
      en: { name: "Kama" },
      zh: { name: "镰刀", entries: [astP("弯刃轻型武器。")] },
    })],
    ["item|phb|light-shield", makeGenericShardRecord({
      prop: "item",
      id: "item|phb|light-shield",
      source: "PHB",
      en: { name: "Tower Shield" },
      zh: { name: "塔盾护盾术", entries: [astP("重型木盾。")] },
    })],
  ]);

  const result = await generateStaticBabeleGapPack({
    packs: [
      {
        collection: "dnd5e.spells",
        packageId: "dnd5e",
        label: "Spells",
        docType: "Item",
        docs: [
          { id: "s_valid", name: "Bless", docType: "Item", subtype: "spell" },
          { id: "s_stub", name: "Fireball", docType: "Item", subtype: "spell", sourceBook: "PHB", spellLevel: 3 },
          { id: "s_native", name: "魔法飞弹", docType: "Item", subtype: "spell" },
          { id: "s_curated", name: "Light", docType: "Item", subtype: "spell" },
          { id: "s_ref", name: "Mage Hand", docType: "Item", subtype: "spell" },
        ],
      },
      {
        collection: "chris-premades.CPRSpells",
        packageId: "chris-premades",
        label: "CPR Spells",
        docType: "Item",
        docs: [
          { id: "cpr_fb", name: "Fireball", docType: "Item", subtype: "spell", sourceBook: "PHB", spellLevel: 3 },
          { id: "cpr_empty", name: "Unknown CPR Ability", docType: "Item", subtype: "feat" },
        ],
      },
      {
        collection: "custom.items",
        packageId: "custom",
        label: "Custom Items",
        docType: "Item",
        docs: [
          // Should NOT inherit Shield spell's "护盾术" via cross-pack Babele because subtype is Item:equipment!
          { id: "eq_shield", name: "Shield", docType: "Item", subtype: "equipment", itemSubType: "shield" },
          // Should drop non-CJK curated stub {"name":"Kama"} and match snapshot instead
          { id: "eq_kama", sourceBook: "PHB", name: "Kama", docType: "Item", subtype: "weapon" },
          // Should sanitize shield name when matched
          { id: "eq_tower", sourceBook: "PHB", name: "Tower Shield", docType: "Item", subtype: "equipment", itemSubType: "shield" },
        ],
      },
    ],
    existingBabeleByCollection: new Map([
      ["dnd5e.spells", {
        entries: {
          Bless: { name: "祝福术", description: "<p>已有翻译</p>" },
          Fireball: { name: "Fireball", description: "<p>English stub only</p>" },
        },
      }],
      ["upstream.spells", {
        entries: {
          Shield: { name: "护盾术", description: "<p>法术护盾</p>" },
        },
      }],
    ]),
    curatedOverridesByCollection: new Map([
      ["dnd5e.spells", {
        folders: { Evocation: "塑能系" },
        entries: {
          Light: { name: "光亮术light", description: "<p>人工校对</p>" },
        },
      }],
      ["custom.items", {
        entries: {
          Kama: { name: "Kama" }, // non-CJK curated stub must not block snapshot fill
        },
      }],
      ["valda.unmounted", {
        label: "Valda's Spells",
        entries: {
          "Arcane Sword": { name: "奥法剑", description: "<p>未挂载但保留</p>" },
        },
      }],
    ]),
    referenceBabeleByCollection: new Map([
      ["dnd5e.spells", {
        entries: {
          "Mage Hand": { name: "法师之手", description: "<p>参考库翻译</p>" },
        },
      }],
    ]),
    snapshotIndex,
    loadShardRecord: async (prop, key) => shardRecords.get(key) ?? null,
    previousManifest: {
      schemaVersion: 1,
      generatedAt: "2026-11-29T00:00:00.000Z",
      snapshotId: "old",
      outputPath: "translations/neptunium-babele",
      language: "cn",
      protectAutomationNames: true,
      generatedCollections: ["dnd5e.spells", "stale.removed-pack"],
      neutralizedCollections: [],
      curatedCollections: [],
      stats: {
        scannedPacks: 1,
        scannedDocs: 1,
        nativeZh: 0,
        alreadyTranslated: 0,
        stubsReplaced: 0,
        filledFromCurated: 0,
        filledFromSnapshotStrict: 0,
        filledFromSnapshotName: 0,
        filledFromCrossPack: 0,
        filledFromReference: 0,
        protectedNameOnlyDesc: 0,
        ambiguous: 0,
        unmatched: 0,
        emittedEntries: 1,
        generatedFiles: 1,
        neutralizedFiles: 0,
        totalBytes: 100,
      },
    },
    snapshotId: "snap-test",
  });

  // Check dnd5e.spells output
  const spellsJson = JSON.parse(result.files.get("cn/dnd5e.spells.json"));
  assert.equal(spellsJson.entries.Bless, undefined); // valid existing untouched
  assert.equal(spellsJson.entries["魔法飞弹"], undefined); // native-zh untouched
  assert.equal(spellsJson.entries.Light.name, "光亮术"); // curated + sanitized
  assert.equal(spellsJson.folders.Evocation, "塑能系");
  assert.equal(spellsJson.entries.Fireball.name, "火球术"); // stub replaced & sanitized
  assert.equal(spellsJson.entries["Mage Hand"].name, "法师之手"); // reference fallback
  assert.equal(result.stats.stubsReplaced, 1);

  // Check CPR protection (description only, zero name/tokenName)
  const cprJson = JSON.parse(result.files.get("cn/chris-premades.CPRSpells.json"));
  assert.equal(cprJson.entries.Fireball.name, undefined);
  assert.equal(cprJson.entries.Fireball.tokenName, undefined);
  assert.ok(cprJson.entries.Fireball.description.includes("炽热火球爆炸"));

  // Check cross-pack subtype isolation & shield sanitizer
  const customJson = JSON.parse(result.files.get("cn/custom.items.json"));
  assert.equal(customJson.entries.Shield, undefined); // Shield spell did not leak to Shield equipment
  assert.equal(customJson.entries.Kama.name, "镰刀"); // non-CJK curated stub bypassed cleanly
  assert.equal(customJson.entries["Tower Shield"].name, "塔盾护盾术");

  // Unmounted curated collection preserved
  const unmountedJson = JSON.parse(result.files.get("cn/valda.unmounted.json"));
  assert.equal(unmountedJson.entries["Arcane Sword"].name, "奥法剑");

  // Stale collection neutralized cleanly
  assert.equal(result.files.get("cn/stale.removed-pack.json"), '{"entries":{}}\n');
  assert.equal(result.stats.neutralizedFiles, 1);
  assert.deepEqual(result.manifest.neutralizedCollections, ["stale.removed-pack"]);

  // Unmatched checklist includes both Shield (equipment) and Unknown CPR Ability
  const unmatchedNames = result.unmatchedChecklist.map(u => `${u.collection}:${u.name}`);
  assert.ok(unmatchedNames.includes("custom.items:Shield"));
  assert.ok(unmatchedNames.includes("chris-premades.CPRSpells:Unknown CPR Ability"));
});
