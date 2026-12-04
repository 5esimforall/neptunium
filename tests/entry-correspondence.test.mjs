import test from "node:test";
import assert from "node:assert/strict";

import {
  BUILTIN_BOOK_SOURCE_ALIASES,
  buildSnapshotCorrespondenceIndex,
  buildSourceAliasLookup,
  canReuseMechanicsForTier,
  canReuseVisualsForTier,
  describeFoundryEntry,
  describeSnapshotEntry,
  getDocumentSubtypeBucket,
  matchEmbeddedFeatureByName,
  matchFoundryToSnapshotIndex,
  normalizeBaseItemKey,
  normalizeEnglishKey,
  resolveDocumentCandidateEntityTypes,
  resolveFoundryOriginalEnglishName,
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

test("name normalizers strip usage suffixes and extract original English names safely", () => {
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

  // Original English name resolution
  assert.equal(
    resolveFoundryOriginalEnglishName({ name: "火球术", flags: { babele: { originalName: "Fireball" } } }),
    "Fireball",
  );
  assert.equal(
    resolveFoundryOriginalEnglishName({ name: "火球术", flags: { neptunium: { englishName: "Fireball" } } }),
    "Fireball",
  );
  assert.equal(
    resolveFoundryOriginalEnglishName({ name: "火球术", originalName: "Fireball" }),
    "Fireball",
  );
  assert.equal(
    resolveFoundryOriginalEnglishName({ name: "火球术 Fireball" }),
    "Fireball",
  );
  assert.equal(
    resolveFoundryOriginalEnglishName({ name: "+1 焰舌长剑 +1 Flame Tongue Longsword" }),
    "+1 Flame Tongue Longsword",
  );
  assert.equal(
    resolveFoundryOriginalEnglishName({ name: "火焰吐息（充能 5–6） Fire Breath (Recharge 5–6)" }),
    "Fire Breath (Recharge 5–6)",
  );
  // Pure Chinese, numeric bonus, and Roman numeral suffixes must never produce bogus English names
  assert.equal(resolveFoundryOriginalEnglishName({ name: "火球术" }), "");
  assert.equal(resolveFoundryOriginalEnglishName({ name: "长剑 +1" }), "");
  assert.equal(resolveFoundryOriginalEnglishName({ name: "岩石魔像 II" }), "");
});

test("describeSnapshotEntry and describeFoundryEntry produce aligned descriptors across categories", () => {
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

  const foundrySpell = describeFoundryEntry({
    _id: "sp24id0000000001",
    uuid: "Compendium.dnd5e.spells24.Item.sp24id0000000001",
    name: "火球术",
    type: "spell",
    flags: { babele: { originalName: "Fireball" } },
    system: { level: 3, source: { book: "SRD 5.2" } },
  });
  assert.equal(foundrySpell.categoryBucket, "spell");
  assert.equal(foundrySpell.subtypeBucket, "Item:spell");
  assert.equal(foundrySpell.rulesEdition, "2024");
  assert.equal(foundrySpell.englishName, "Fireball");
  assert.equal(foundrySpell.invariants.spellLevel, 3);
  assert.equal(foundrySpell.sourceCodes.has("xphb"), true);

  // Subclass feature owner context from snapshot qualifier vs Foundry requirements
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

  const foundrySubFeat = describeFoundryEntry({
    _id: "cf00000000000001",
    name: "Channel Divinity: Preserve Life",
    type: "feat",
    system: {
      type: { value: "class", subtype: "" },
      requirements: "Cleric 2 (Life Domain)",
      source: { book: "PHB pg. 60", rules: "2014" },
    },
  });
  assert.equal(foundrySubFeat.categoryBucket, "feat:class");
  assert.deepEqual(foundrySubFeat.ownerContext, {
    classIdentifier: "cleric",
    subclassShortName: "life",
    level: 2,
  });
  assert.equal(foundrySubFeat.sourceCodes.has("phb"), true);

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

  const foundryInvocation = describeFoundryEntry({
    _id: "inv0000000000001",
    name: "Agonizing Blast",
    type: "feat",
    system: { type: { value: "class", subtype: "eldritchInvocation" } },
  });
  assert.equal(foundryInvocation.categoryBucket, "feat:option");
  assert.equal(getDocumentSubtypeBucket({ docType: "Item", subtype: "facility" }), "Item:facility");
  assert.deepEqual(resolveDocumentCandidateEntityTypes({ docType: "Item", subtype: "facility" }), ["bastion"]);
  assert.equal(normalizeBaseItemKey("plate"), normalizeBaseItemKey("plate armor|phb"));
});

test("reverse lookup tiers distinguish mechanics-safe hits from visual siblings", () => {
  assert.equal(canReuseMechanicsForTier("explicit"), true);
  assert.equal(canReuseMechanicsForTier("strict-identity"), true);
  assert.equal(canReuseMechanicsForTier("same-edition-reprint"), true);
  assert.equal(canReuseMechanicsForTier("visual-sibling"), false);

  assert.equal(canReuseVisualsForTier("explicit"), true);
  assert.equal(canReuseVisualsForTier("strict-identity"), true);
  assert.equal(canReuseVisualsForTier("same-edition-reprint"), true);
  assert.equal(canReuseVisualsForTier("visual-sibling"), true);
});

test("legacy reverse lookup can find the base armor as a visual sibling", () => {
  const snapItemsPool = buildSnapshotCorrespondenceIndex({
    entitiesByType: {
      item: [
        {
          key: "item|phb|plate armor",
          prop: "item",
          subprop: "baseitem",
          bucket: "01",
          source: "PHB",
          rulesEdition: "2014",
          library: "official",
          pairingStatus: "bilingual",
          englishName: "Plate Armor",
          chineseName: "板甲",
          itemType: "HA",
        },
      ],
    },
  });

  const foundryMagicPlate = {
    _id: "magicPlate000001",
    name: "+1 Plate Armor",
    type: "equipment",
    system: {
      type: { value: "heavy", baseItem: "plate" },
      rarity: "rare",
      properties: ["mgc"],
      source: { book: "DMG", rules: "2014" },
    },
  };
  const reverseBaseHit = matchFoundryToSnapshotIndex(foundryMagicPlate, snapItemsPool);
  assert.equal(reverseBaseHit.matched, true);
  if (reverseBaseHit.matched) {
    assert.equal(reverseBaseHit.tier, "visual-sibling");
    assert.equal(reverseBaseHit.canReuseMechanics, false);
    assert.equal(reverseBaseHit.canReuseVisuals, true);
    assert.equal(reverseBaseHit.candidate.key, "item|phb|plate armor");
  }
});

test("strictly isolates 'Shield' spell against 'Shield' armor during reverse lookup", () => {
  const snapSpellShield = {
    key: "spell|phb|shield",
    bucket: "01",
    source: "PHB",
    rulesEdition: /** @type {const} */ ("2014"),
    library: /** @type {const} */ ("official"),
    pairingStatus: /** @type {const} */ ("bilingual"),
    englishName: "Shield",
    chineseName: "护盾术",
    level: 1,
    school: "A",
    ritual: false,
    concentration: false,
    hasSideData: false,
  };

  const snapArmorShield = {
    key: "item|phb|shield",
    prop: /** @type {const} */ ("item"),
    subprop: "baseitem",
    bucket: "02",
    source: "PHB",
    rulesEdition: /** @type {const} */ ("2014"),
    library: /** @type {const} */ ("official"),
    pairingStatus: /** @type {const} */ ("bilingual"),
    englishName: "Shield",
    chineseName: "盾牌",
    itemType: "S",
  };

  const foundryArmorShield = {
    _id: "armorShield00001",
    uuid: "Compendium.dnd5e.items.Item.armorShield00001",
    name: "Shield",
    type: "equipment",
    system: {
      type: { value: "shield", baseItem: "shield" },
      source: { book: "PHB", rules: "2014" },
    },
  };

  const foundrySpellShield = {
    _id: "spellShield00001",
    uuid: "Compendium.dnd5e.spells.Item.spellShield00001",
    name: "Shield",
    type: "spell",
    system: {
      level: 1,
      source: { book: "PHB", rules: "2014" },
    },
  };

  const spellOnlySnapshotPool = buildSnapshotCorrespondenceIndex({ spells: [snapSpellShield] });
  assert.equal(matchFoundryToSnapshotIndex(foundryArmorShield, spellOnlySnapshotPool).matched, false);

  const combined = buildSnapshotCorrespondenceIndex({ spells: [snapSpellShield], entitiesByType: { item: [snapArmorShield] } });
  assert.equal(matchFoundryToSnapshotIndex(foundrySpellShield, combined).candidate.key, snapSpellShield.key);
  assert.equal(matchFoundryToSnapshotIndex(foundryArmorShield, combined).candidate.key, snapArmorShield.key);
});

test("legacy reverse lookup distinguishes owned Extra Attack and reports ambiguity when unowned", () => {
  const snapFeaturesPool = buildSnapshotCorrespondenceIndex({
    entitiesByType: {
      classFeature: [
        {
          key: "classFeature|phb|fighter:phb@5|extra attack",
          prop: "classFeature",
          bucket: "01",
          source: "PHB",
          rulesEdition: "2014",
          library: "official",
          pairingStatus: "bilingual",
          englishName: "Extra Attack",
          chineseName: "额外攻击",
          qualifier: "fighter:phb@5",
          className: "Fighter",
          level: 5,
        },
      ],
      subclassFeature: [
        {
          key: "subclassFeature|phb|bard:phb/college of valor:phb@6|extra attack",
          prop: "subclassFeature",
          bucket: "02",
          source: "PHB",
          rulesEdition: "2014",
          library: "official",
          pairingStatus: "bilingual",
          englishName: "Extra Attack",
          chineseName: "额外攻击",
          qualifier: "bard:phb/college of valor:phb@6",
          className: "Bard",
          subclassShortName: "Valor",
          level: 6,
        },
      ],
    },
  });

  const mysteryWorldFeat = {
    _id: "worldExAtk000001",
    name: "Extra Attack",
    type: "feat",
    system: { type: { value: "class" }, source: { rules: "2014" } },
  };
  const mysteryRes = matchFoundryToSnapshotIndex(mysteryWorldFeat, snapFeaturesPool);
  assert.equal(mysteryRes.matched, false);
  if (!mysteryRes.matched) {
    assert.equal(mysteryRes.reason, "ambiguous");
    assert.equal(mysteryRes.candidates.length, 2);
  }

  const valorWorldFeat = {
    _id: "worldExAtkValor1",
    name: "Extra Attack",
    type: "feat",
    system: { type: { value: "class" }, requirements: "Bard 6 (College of Valor)", source: { rules: "2014" } },
  };
  const valorRes = matchFoundryToSnapshotIndex(valorWorldFeat, snapFeaturesPool);
  assert.equal(valorRes.matched, true);
  if (valorRes.matched) {
    assert.equal(valorRes.candidate.key, "subclassFeature|phb|bard:phb/college of valor:phb@6|extra attack");
  }
});

test("flags.neptunium.key identifies a world document independently of its display name", () => {
  const snapFireball = {
    key: "spell|xphb|fireball",
    bucket: "01",
    source: "XPHB",
    rulesEdition: /** @type {const} */ ("2024"),
    library: /** @type {const} */ ("official"),
    pairingStatus: /** @type {const} */ ("bilingual"),
    englishName: "Fireball",
    chineseName: "火球术",
    level: 3,
    school: "V",
    ritual: false,
    concentration: false,
    hasSideData: false,
  };

  const snapPool = buildSnapshotCorrespondenceIndex({ spells: [snapFireball] });
  const importedWorldSpell = {
    _id: "worldSpell000001",
    uuid: "Item.worldSpell000001",
    name: "火球术",
    type: "spell",
    flags: {
      neptunium: {
        key: "spell|xphb|fireball",
        prop: "spell",
        rulesEdition: "2024",
      },
    },
    system: { level: 3 },
  };
  const keyClaim = matchFoundryToSnapshotIndex(importedWorldSpell, snapPool);
  assert.equal(keyClaim.matched, true);
  if (keyClaim.matched) {
    assert.equal(keyClaim.tier, "explicit");
    assert.equal(keyClaim.candidate.key, "spell|xphb|fireball");
  }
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

test("reports explicit ambiguity when edition or source cannot disambiguate competing entries", () => {
  const snapPool = buildSnapshotCorrespondenceIndex({
    spells: [
      {
        key: "spell|phb|counterspell",
        bucket: "01",
        source: "PHB",
        rulesEdition: "2014",
        library: "official",
        pairingStatus: "bilingual",
        englishName: "Counterspell",
        chineseName: "法术反制",
        level: 3,
        school: "A",
        ritual: false,
        concentration: false,
        hasSideData: false,
      },
      {
        key: "spell|xphb|counterspell",
        bucket: "02",
        source: "XPHB",
        rulesEdition: "2024",
        library: "official",
        pairingStatus: "bilingual",
        englishName: "Counterspell",
        chineseName: "法术反制",
        level: 3,
        school: "A",
        ritual: false,
        concentration: false,
        hasSideData: false,
      },
    ],
  });

  // Legacy world spell without sourceBook or rulesEdition cannot guess between 2014 and 2024 mechanics
  const unknownEditionDoc = {
    _id: "legacyCs00000001",
    name: "Counterspell",
    type: "spell",
    system: { level: 3 },
  };
  const ambRes = matchFoundryToSnapshotIndex(unknownEditionDoc, snapPool);
  assert.equal(ambRes.matched, false);
  if (!ambRes.matched) {
    assert.equal(ambRes.reason, "ambiguous");
    assert.deepEqual(
      ambRes.candidates.map(c => c.key).sort(),
      ["spell|phb|counterspell", "spell|xphb|counterspell"],
    );
  }
});

test("supports Bastion Item:feat correspondence, unique legacy claims, and 2024 supplement pack metadata", () => {
  // 1. Bastion converted as `type: "feat"` matches both via `explicit` key and via `strict-identity` / `same-edition-reprint`
  const snapBastionEntry = {
    key: "bastion|xdmg|arcane study",
    prop: /** @type {const} */ ("bastion"),
    bucket: "00",
    source: "XDMG",
    rulesEdition: /** @type {const} */ ("2024"),
    library: /** @type {const} */ ("official"),
    pairingStatus: /** @type {const} */ ("bilingual"),
    englishName: "Arcane Study",
    chineseName: "奥术书房",
  };
  const snapBastionPool = buildSnapshotCorrespondenceIndex({
    entitiesByType: { bastion: [snapBastionEntry] },
  });

  const convertedBastionFeatDoc = {
    _id: "bastionFeat00001",
    uuid: "Item.bastionFeat00001",
    name: "奥术书房",
    type: "feat",
    flags: {
      neptunium: {
        prop: "bastion",
        key: "bastion|xdmg|arcane study",
        source: "XDMG",
        rulesEdition: "2024",
        englishName: "Arcane Study",
        chineseName: "奥术书房",
      },
    },
    system: { type: { value: "feat", subtype: "" }, source: { book: "DMG 2024", rules: "2024" } },
  };
  const bastionExplicit = matchFoundryToSnapshotIndex(convertedBastionFeatDoc, snapBastionPool);
  assert.equal(bastionExplicit.matched, true);
  if (bastionExplicit.matched) {
    assert.equal(bastionExplicit.tier, "explicit");
    assert.equal(bastionExplicit.candidate.key, "bastion|xdmg|arcane study");
  }

  const unflaggedBastionFeatDoc = {
    _id: "bastionFeat00002",
    uuid: "Compendium.community.bastions.Item.bastionFeat00002",
    name: "Arcane Study",
    type: "feat",
    system: { type: { value: "feat" }, source: { book: "XDMG", rules: "2024" } },
  };
  const bastionStrict = matchFoundryToSnapshotIndex(unflaggedBastionFeatDoc, snapBastionPool);
  assert.equal(bastionStrict.matched, true);
  if (bastionStrict.matched) {
    assert.equal(bastionStrict.tier, "strict-identity");
  }

  // 2. Unambiguous single-entry claim when `foundryDesc.rulesEdition === "unknown"` (RollTable, JournalEntry, unique Spell)
  const uniqueSnapPool = buildSnapshotCorrespondenceIndex({
    spells: [
      {
        key: "spell|tce|tasha's mind whip",
        bucket: "01",
        source: "TCE",
        rulesEdition: "2014",
        library: "official",
        pairingStatus: "bilingual",
        englishName: "Tasha's Mind Whip",
        chineseName: "塔莎心灵鞭",
        level: 2,
        school: "E",
        ritual: false,
        concentration: false,
        hasSideData: false,
      },
    ],
    entitiesByType: {
      table: [
        {
          key: "table|dmg|trinkets",
          prop: "table",
          bucket: "00",
          source: "DMG",
          rulesEdition: "2014",
          library: "official",
          pairingStatus: "bilingual",
          englishName: "Trinkets",
          chineseName: "小饰品",
        },
      ],
      condition: [
        {
          key: "condition|phb|grappled",
          prop: "condition",
          bucket: "00",
          source: "PHB",
          rulesEdition: "2014",
          library: "official",
          pairingStatus: "bilingual",
          englishName: "Grappled",
          chineseName: "受擒",
        },
      ],
    },
  });

  const legacyTableClaim = matchFoundryToSnapshotIndex(
    { _id: "tbl0000000000001", name: "Trinkets", formula: "1d100", results: [] },
    uniqueSnapPool,
  );
  assert.equal(legacyTableClaim.matched, true);
  if (legacyTableClaim.matched) {
    assert.equal(legacyTableClaim.tier, "same-edition-reprint");
    assert.equal(legacyTableClaim.canReuseMechanics, true);
    assert.equal(legacyTableClaim.candidate.key, "table|dmg|trinkets");
  }

  const legacyJournalClaim = matchFoundryToSnapshotIndex(
    { _id: "jrn0000000000001", name: "Grappled", pages: [] },
    uniqueSnapPool,
  );
  assert.equal(legacyJournalClaim.matched, true);
  if (legacyJournalClaim.matched) {
    assert.equal(legacyJournalClaim.tier, "same-edition-reprint");
    assert.equal(legacyJournalClaim.candidate.key, "condition|phb|grappled");
  }

  const legacyUniqueSpellClaim = matchFoundryToSnapshotIndex(
    { _id: "spMindWhip000001", name: "Tasha's Mind Whip", type: "spell", system: { level: 2 } },
    uniqueSnapPool,
  );
  assert.equal(legacyUniqueSpellClaim.matched, true);
  if (legacyUniqueSpellClaim.matched) {
    assert.equal(legacyUniqueSpellClaim.tier, "same-edition-reprint");
    assert.equal(legacyUniqueSpellClaim.candidate.key, "spell|tce|tasha's mind whip");
  }
  assert.equal(
    matchFoundryToSnapshotIndex(
      { _id: "spMindWhip000001", name: "Tasha's Mind Whip", type: "spell", system: { level: 2 } },
      uniqueSnapPool,
      { requireConcreteEdition: true },
    ).matched,
    false,
  );

  // 3. `KNOWN_PACK_PACKAGE_METADATA` infers 2024 edition & sourceCode for RHW, AU, and Deadfall packs
  const rhwDesc = describeFoundryEntry({
    _id: "rhw0000000000001",
    uuid: "Compendium.dnd-ravenloft-horrors-within.options.Item.rhw0000000000001",
    name: "Dark Gift",
    type: "feat",
  });
  assert.equal(rhwDesc.rulesEdition, "2024");
  assert.equal(rhwDesc.sourceCodes.has("rhw"), true);

  const auDesc = describeFoundryEntry({
    _id: "au00000000000001",
    uuid: "Compendium.dnd-arcana-unleashed.spells.Item.au00000000000001",
    name: "Arcane Surge",
    type: "spell",
  });
  assert.equal(auDesc.rulesEdition, "2024");
  assert.equal(auDesc.sourceCodes.has("au"), true);

  const deadfallDesc = describeFoundryEntry({
    _id: "df00000000000001",
    uuid: "Compendium.dnd-deadfall.items.Item.df00000000000001",
    name: "Deadfall Relic",
    type: "equipment",
  });
  assert.equal(deadfallDesc.rulesEdition, "2024");

  // 4. Book source abbreviations propagate unified 2024 / 2014 editions cleanly
  for (const book of ["RHW", "AUD", "DrDe-DaS", "HotB", "NF", "XScreenRHW"]) {
    const desc = describeFoundryEntry({
      _id: `bk${book}00000001`,
      name: "Test Entry",
      type: "feat",
      system: { source: { book } },
    });
    assert.equal(desc.rulesEdition, "2024", `${book} must infer 2024`);
  }
  const xmtsDesc = describeFoundryEntry({
    _id: "bkXMtS0000000001",
    name: "Old Entry",
    type: "feat",
    system: { source: { book: "XMtS" } },
  });
  assert.equal(xmtsDesc.rulesEdition, "2014");
});
