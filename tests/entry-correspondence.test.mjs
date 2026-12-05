import test from "node:test";
import assert from "node:assert/strict";

import {
  BUILTIN_BOOK_SOURCE_ALIASES,
  buildSnapshotCorrespondenceIndex,
  buildSourceAliasLookup,
  describeBabeleReference,
  describeSnapshotEntry,
  getDocumentSubtypeBucket,
  matchEmbeddedFeatureByName,
  matchSnapshotReference,
  normalizeEnglishKey,
  resolveDocumentCandidateEntityTypes,
  resolveSourceCodes,
  slugifyEnglishIdentifier,
  stripFeatureUsageSuffix,
} from "../module/scripts/domain/entry-correspondence.mjs";
import { applyMonsterSideData } from "../module/scripts/domain/side-data.mjs";

test("source alias lookup and citation parser normalize core books, supplements, SRD rules, and page citations", () => {
  const aliasMap = buildSourceAliasLookup([
    {
      source: "Kibbles",
      abbreviation: "KC",
      englishName: "Kibbles Compendium",
      chineseName: "基布尔斯合集",
    },
  ]);

  const expectedPairs = [
    ["PHB", ["phb"]],
    ["PHB '14", ["phb"]],
    ["PHB '24", ["xphb"]],
    ["XPHB", ["xphb"]],
    ["DMG", ["dmg"]],
    ["XDMG", ["xdmg"]],
    ["MM", ["mm"]],
    ["XMM", ["xmm"]],
    ["TCoE", ["tce"]],
    ["TCE", ["tce"]],
    ["XGtE", ["xge"]],
    ["FToD", ["ftd"]],
    ["VGtM", ["vgm"]],
    ["MToF", ["mtf"]],
    ["MPMM", ["mpmm"]],
    ["SCAG", ["scag"]],
    ["ERLW", ["erlw"]],
    ["EGW", ["egw"]],
    ["VRGR", ["vrgr"]],
    ["SCC", ["scc"]],
    ["BGG", ["bgg"]],
    ["BMT", ["bmt"]],
    ["EFA", ["efa"]],
    ["FRHoF", ["frhof"]],
    ["FRAiF", ["fraif"]],
    ["RHW", ["rhw"]],
    ["AU", ["au"]],
    ["SRD 5.1", ["phb", "dmg", "mm"]],
    ["SRD 5.2", ["xphb", "xdmg", "xmm"]],
    ["Free Basic Rules (2024)", ["xphb", "xdmg", "xmm"]],
  ];

  for (const [raw, expected] of expectedPairs) {
    assert.ok(BUILTIN_BOOK_SOURCE_ALIASES[normalizeEnglishKey(raw)]);
    const resolved = resolveSourceCodes(raw, { sourceAliasMap: aliasMap });
    for (const code of expected) {
      assert.equal(resolved.has(code), true, `Expected "${raw}" to resolve "${code}"`);
    }
  }

  // Raw citations with page suffixes and package sourceBooks mapping
  assert.deepEqual([...resolveSourceCodes("PHB pg. 241", { sourceAliasMap: aliasMap })], ["phb"]);
  assert.deepEqual([...resolveSourceCodes("TCoE, p. 108", { sourceAliasMap: aliasMap })], ["tce"]);
  assert.deepEqual(
    [...resolveSourceCodes("MY_TCOE p. 42", {
      sourceAliasMap: aliasMap,
      sourceBooks: { MY_TCOE: "Tasha's Cauldron of Everything" },
    })],
    ["tce"],
  );
  assert.deepEqual([...resolveSourceCodes("KC pg. 12", { sourceAliasMap: aliasMap })], ["kibbles"]);
});

test("name normalizers strip only usage suffixes from embedded features", () => {
  assert.equal(normalizeEnglishKey("  Mordenkainen\u2019s   Sword "), "mordenkainen's sword");
  assert.equal(slugifyEnglishIdentifier("Forgotten Realms: Heroes of Faerûn"), "forgottenrealmsheroesoffaerun");

  assert.equal(stripFeatureUsageSuffix("Fire Breath (Recharge 5–6)"), "Fire Breath");
  assert.equal(stripFeatureUsageSuffix("Fire Breath (Recharge 5-6)"), "Fire Breath");
  assert.equal(stripFeatureUsageSuffix("火焰吐息（充能 5–6）"), "火焰吐息");
  assert.equal(stripFeatureUsageSuffix("Legendary Resistance (3/Day)"), "Legendary Resistance");
  assert.equal(stripFeatureUsageSuffix("传奇抗性（3/日）"), "传奇抗性");
  assert.equal(stripFeatureUsageSuffix("Wing Attack (Costs 2 Actions)"), "Wing Attack");
  assert.equal(stripFeatureUsageSuffix("翼击（消耗 2 动作）"), "翼击");
  assert.equal(stripFeatureUsageSuffix("Acid Breath {@recharge 5}"), "Acid Breath");
  // Non-usage qualifiers stay intact
  assert.equal(stripFeatureUsageSuffix("Breath Weapon (Fire)"), "Breath Weapon (Fire)");
  assert.equal(stripFeatureUsageSuffix("Form of the Beast (Bite)"), "Form of the Beast (Bite)");

});

test("snapshot references and offline Babele rows preserve type, source and owner evidence", () => {
  const snapSpell = describeSnapshotEntry({
    key: "spell|xphb|fireball",
    bucket: "1a",
    source: "XPHB",
    rulesEdition: "2024",
    library: "official",
    pairingStatus: "bilingual",
    englishName: "Fireball",
    chineseName: "火球术",
    level: 3,
    school: "V",
    ritual: false,
    concentration: false,
    hasSideData: false,
  });
  assert.equal(snapSpell.prop, "spell");
  assert.equal(snapSpell.categoryBucket, "spell");
  assert.equal(snapSpell.rulesEdition, "2024");
  assert.equal(snapSpell.invariants.spellLevel, 3);
  assert.equal(snapSpell.ownerContext.level, null);
  assert.equal(snapSpell.sourceCodes.has("xphb"), true);

  const aliases = buildSourceAliasLookup();
  const row = describeBabeleReference({ docType: "Item", subtype: "spell", name: "火球术 Fireball", sourceBook: "SRD 5.2", spellLevel: 3 }, aliases);
  assert.equal(row.englishNameNorm, "fireball");
  assert.equal(row.categoryBucket, snapSpell.categoryBucket);
  assert.equal(row.rulesEdition, snapSpell.rulesEdition);
  assert.equal(row.sourceCodes.has("xphb"), true);
  assert.equal(row.invariants.spellLevel, 3);

  const snapSubFeat = describeSnapshotEntry({
    key: "subclassFeature|phb|cleric:phb/life domain:phb@2|preserve life",
    prop: "subclassFeature",
    bucket: "01",
    source: "PHB",
    rulesEdition: "2014",
    library: "official",
    pairingStatus: "bilingual",
    englishName: "Channel Divinity: Preserve Life",
    chineseName: "引导神力：保全生命",
    qualifier: "cleric:phb/life domain:phb@2",
  });
  assert.equal(snapSubFeat.categoryBucket, "feat:class");
  assert.deepEqual(snapSubFeat.ownerContext, {
    classIdentifier: "cleric",
    subclassShortName: "life",
    level: 2,
  });

  // Bastion facility & optional feature buckets
  const snapBastion = describeSnapshotEntry({
    key: "bastion|xdmg|arcane study",
    prop: "bastion",
    bucket: "00",
    source: "XDMG",
    rulesEdition: "2024",
    library: "official",
    pairingStatus: "en-only",
    englishName: "Arcane Study",
    chineseName: null,
  });
  assert.equal(snapBastion.categoryBucket, "facility");

  const invocation = describeBabeleReference({ docType: "Item", subtype: "feat", featSubType: "eldritchInvocation", name: "Agonizing Blast" }, aliases);
  assert.equal(invocation.categoryBucket, "feat:option");
  assert.equal(getDocumentSubtypeBucket({ docType: "Item", subtype: "facility" }), "Item:facility");
  assert.deepEqual(resolveDocumentCandidateEntityTypes({ docType: "Item", subtype: "facility" }), ["bastion"]);
});

test("snapshot dependency lookup keeps owner, edition and ambiguous references distinct", () => {
  const refs = [
    { prop: "classFeature", name: "Extra Attack", source: "PHB", className: "Fighter", level: 5 },
    { prop: "classFeature", name: "Extra Attack", source: "PHB", className: "Ranger", level: 5 },
    { prop: "classFeature", name: "Extra Attack", source: "XPHB", className: "Fighter", level: 5 },
    { prop: "feat", name: "Extra Attack", source: "PHB" },
  ];
  const pool = buildSnapshotCorrespondenceIndex({ records: refs.map((ref, i) => ({ ...ref, key: String(i) })) });
  assert.deepEqual(matchSnapshotReference(describeSnapshotEntry(refs[2]), pool).candidate.key, "2");
  assert.deepEqual(matchSnapshotReference(describeSnapshotEntry(refs[1]), pool).candidate.key, "1");
  assert.deepEqual(matchSnapshotReference(describeSnapshotEntry(refs[3]), pool).candidate.key, "3");
  const ambiguous = matchSnapshotReference(describeSnapshotEntry({ prop: "classFeature", name: "Extra Attack", source: "PHB" }), pool);
  assert.equal(ambiguous.reason, "ambiguous");
  assert.deepEqual(ambiguous.candidates.map(c => c.key), ["0", "1"]);
});

test("matchEmbeddedFeatureByName and applyMonsterSideData align monster (Recharge 5-6) and （3/日） actions cleanly", () => {
  const convertedNpcItems = [
    {
      _id: "itemFireBreath01",
      name: "火焰吐息",
      type: "feat",
      img: "systems/dnd5e/icons/svg/items/feature.svg",
      system: {
        identifier: "fire-breath",
        source: { book: "MM 2014", page: "", custom: "", license: "", rules: "2014", revision: 1 },
        description: { value: "<p>喷吐烈焰。</p>", chat: "" },
        type: { value: "monster", subtype: "" },
        properties: [],
        requirements: "",
        prerequisites: { level: null, items: [], repeatable: false },
        uses: { spent: 0, max: "1", recovery: [{ period: "recharge", formula: "5", type: "recoverAll" }] },
        activities: {},
        advancement: [],
      },
      effects: [],
      flags: {
        neptunium: {
          section: "action",
          englishName: "Fire Breath",
          rawEnglishName: "Fire Breath {@recharge 5}",
          chineseName: "火焰吐息",
        },
      },
    },
    {
      _id: "itemLegRes000001",
      name: "传奇抗性（3/日）",
      type: "feat",
      img: "systems/dnd5e/icons/svg/items/feature.svg",
      system: {
        identifier: "legendary-resistance",
        source: { book: "MM 2014", page: "", custom: "", license: "", rules: "2014", revision: 1 },
        description: { value: "<p>豁免失败可改为成功。</p>", chat: "" },
        type: { value: "monster", subtype: "" },
        properties: [],
        requirements: "",
        prerequisites: { level: null, items: [], repeatable: false },
        uses: { spent: 0, max: "", recovery: [] },
        activities: {},
        advancement: [],
      },
      effects: [],
      flags: {
        neptunium: {
          section: "trait",
          englishName: "Legendary Resistance",
          rawEnglishName: "Legendary Resistance (3/Day)",
          chineseName: "传奇抗性（3/日）",
        },
      },
    },
    {
      _id: "itemColdBreath01",
      name: "寒冰吐息",
      type: "feat",
      img: "systems/dnd5e/icons/svg/items/feature.svg",
      system: {
        identifier: "cold-breath",
        source: { book: "MM 2014", page: "", custom: "", license: "", rules: "2014", revision: 1 },
        description: { value: "", chat: "" },
        type: { value: "monster", subtype: "" },
        properties: [],
        requirements: "",
        prerequisites: { level: null, items: [], repeatable: false },
        uses: { spent: 0, max: "1", recovery: [] },
        activities: {},
        advancement: [],
      },
      effects: [],
      flags: {
        neptunium: {
          section: "action",
          englishName: "Breath Weapon (Cold)",
          chineseName: "寒冰吐息",
        },
      },
    },
  ];

  // English `(Recharge 5-6)` and `(Recharge 5–6)` match `Fire Breath`
  assert.equal(
    matchEmbeddedFeatureByName({ name: "Fire Breath (Recharge 5-6)" }, convertedNpcItems)?._id,
    "itemFireBreath01",
  );
  assert.equal(
    matchEmbeddedFeatureByName("火焰吐息（充能 5–6）", convertedNpcItems)?._id,
    "itemFireBreath01",
  );

  // Chinese `传奇抗性` / English `Legendary Resistance (3/Day)` match `传奇抗性（3/日）`
  assert.equal(
    matchEmbeddedFeatureByName({ name: "Legendary Resistance (3/Day)" }, convertedNpcItems)?._id,
    "itemLegRes000001",
  );
  assert.equal(
    matchEmbeddedFeatureByName({ name: "传奇抗性" }, convertedNpcItems)?._id,
    "itemLegRes000001",
  );

  // `Breath Weapon (Fire)` does NOT collide with `Breath Weapon (Cold)`
  assert.equal(
    matchEmbeddedFeatureByName({ name: "Breath Weapon (Fire)" }, convertedNpcItems),
    null,
  );

  // Integration with `side-data.mjs` (`applyMonsterSideData`)
  const warnings = [];
  const sideRes = applyMonsterSideData({
    sideData: {
      name: "Adult Red Dragon",
      source: "MM",
      items: [
        {
          name: "Fire Breath (Recharge 5-6)",
          img: "icons/magic/fire/beam-jet-stream-embers.webp",
        },
        {
          name: "传奇抗性",
          img: "icons/magic/defensive/shield-barrier-glowing-triangle-gold.webp",
        },
      ],
    },
    canonicalKey: "monster|mm|adult red dragon",
    displayName: "成年红龙",
    defaultImg: "icons/svg/mystery-man.svg",
    sourceMeta: { book: "MM 2014", page: "", custom: "", license: "", rules: "2014", revision: 1 },
    system: {},
    prototypeToken: {
      name: "成年红龙",
      width: 3,
      height: 3,
      texture: { src: "icons/svg/mystery-man.svg" },
      actorLink: false,
      disposition: -1,
    },
    items: convertedNpcItems,
    warnings,
    rulesEdition: "2014",
  });

  assert.equal(sideRes.appliedSideData, true);
  assert.equal(convertedNpcItems.length, 3); // Mutated in place rather than appending duplicate side-items
  assert.equal(convertedNpcItems[0].img, "icons/magic/fire/beam-jet-stream-embers.webp");
  assert.equal(convertedNpcItems[1].img, "icons/magic/defensive/shield-barrier-glowing-triangle-gold.webp");
});
