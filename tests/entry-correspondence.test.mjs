import test from "node:test";
import assert from "node:assert/strict";

import {
  BUILTIN_BOOK_SOURCE_ALIASES,
  buildFoundryCorrespondenceIndex,
  buildSnapshotCorrespondenceIndex,
  buildSourceAliasLookup,
  canReuseMechanicsForTier,
  canReuseVisualsForTier,
  describeFoundryEntry,
  describeSnapshotEntry,
  getDocumentSubtypeBucket,
  matchEmbeddedFeatureByName,
  matchFoundryToSnapshotIndex,
  matchSnapshotToFoundryIndex,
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

test("enforces 2014 vs 2024 mechanical isolation while permitting visual-sibling icon fallback", () => {
  assert.equal(canReuseMechanicsForTier("explicit"), true);
  assert.equal(canReuseMechanicsForTier("strict-identity"), true);
  assert.equal(canReuseMechanicsForTier("same-edition-reprint"), true);
  assert.equal(canReuseMechanicsForTier("visual-sibling"), false);

  assert.equal(canReuseVisualsForTier("explicit"), true);
  assert.equal(canReuseVisualsForTier("strict-identity"), true);
  assert.equal(canReuseVisualsForTier("same-edition-reprint"), true);
  assert.equal(canReuseVisualsForTier("visual-sibling"), true);

  const pool2014Only = buildFoundryCorrespondenceIndex([
    {
      _id: "fb14000000000001",
      uuid: "Compendium.dnd5e.spells.Item.fb14000000000001",
      name: "Fireball",
      type: "spell",
      img: "icons/magic/fire/projectile-fireball-orange-yellow.webp",
      system: { level: 3, source: { book: "SRD 5.1", rules: "2014" } },
    },
  ]);

  const snapFireball2024 = describeSnapshotEntry({
    key: "spell|xphb|fireball",
    bucket: "01",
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

  // Default correspondence classifies cross-edition same-name spell as `visual-sibling` (mechanics forbidden, visuals allowed)
  const siblingHit = matchSnapshotToFoundryIndex(snapFireball2024, pool2014Only);
  assert.equal(siblingHit.matched, true);
  if (siblingHit.matched) {
    assert.equal(siblingHit.tier, "visual-sibling");
    assert.equal(siblingHit.canReuseMechanics, false);
    assert.equal(siblingHit.canReuseVisuals, true);
    assert.equal(siblingHit.candidate.uuid, "Compendium.dnd5e.spells.Item.fb14000000000001");
  }

  // Strict callers (e.g. M6 dependency materializer) disabling visual-sibling receive unmatched
  const strictMiss = matchSnapshotToFoundryIndex(snapFireball2024, pool2014Only, { allowVisualSibling: false });
  assert.equal(strictMiss.matched, false);
  if (!strictMiss.matched) {
    assert.equal(strictMiss.reason, "unmatched");
  }

  // When both 2014 and 2024 exist in the pool, 2024 matches 2024 at `strict-identity` (`canReuseMechanics: true`)
  const mixedPool = buildFoundryCorrespondenceIndex([
    {
      _id: "fb14000000000001",
      uuid: "Compendium.dnd5e.spells.Item.fb14000000000001",
      name: "Fireball",
      type: "spell",
      system: { level: 3, source: { book: "SRD 5.1", rules: "2014" } },
    },
    {
      _id: "fb24000000000002",
      uuid: "Compendium.dnd-players-handbook.spells.Item.fb24000000000002",
      name: "Fireball",
      type: "spell",
      system: { level: 3, source: { book: "XPHB", rules: "2024" } },
    },
  ]);

  const exact2024 = matchSnapshotToFoundryIndex(snapFireball2024, mixedPool);
  assert.equal(exact2024.matched, true);
  if (exact2024.matched) {
    assert.equal(exact2024.tier, "strict-identity");
    assert.equal(exact2024.canReuseMechanics, true);
    assert.equal(exact2024.candidate.uuid, "Compendium.dnd-players-handbook.spells.Item.fb24000000000002");
  }

  // Same-edition reprint (e.g. SCAG 2014 -> TCE 2014) allows mechanics reuse
  const reprintPool = buildFoundryCorrespondenceIndex([
    {
      _id: "bb14tce000000001",
      uuid: "Compendium.dnd-tashas-cauldron.spells.Item.bb14tce000000001",
      name: "Booming Blade",
      type: "spell",
      system: { level: 0, source: { book: "TCoE", rules: "2014" } },
    },
  ]);
  const scagBoomingBlade = describeSnapshotEntry({
    key: "spell|scag|booming blade",
    bucket: "02",
    source: "SCAG",
    rulesEdition: "2014",
    library: "official",
    pairingStatus: "bilingual",
    englishName: "Booming Blade",
    chineseName: "轰雷剑",
    level: 0,
    school: "V",
    ritual: false,
    concentration: false,
    hasSideData: false,
  });
  const reprintHit = matchSnapshotToFoundryIndex(scagBoomingBlade, reprintPool);
  assert.equal(reprintHit.matched, true);
  if (reprintHit.matched) {
    assert.equal(reprintHit.tier, "same-edition-reprint");
    assert.equal(reprintHit.canReuseMechanics, true);
    assert.equal(reprintHit.canReuseVisuals, true);
  }
});

test("resolves magic weapon '+1 Flame Tongue Longsword' to base 'Longsword' as visual-sibling without matching unrelated magic swords", () => {
  const foundryEquipmentPool = buildFoundryCorrespondenceIndex([
    {
      _id: "baseLongsword001",
      uuid: "Compendium.dnd5e.equipment24.Item.baseLongsword001",
      name: "Longsword",
      type: "weapon",
      img: "icons/weapons/swords/sword-guard-steel.webp",
      system: {
        type: { value: "martialM", baseItem: "longsword" },
        rarity: "",
        properties: ["ver"],
        source: { book: "XPHB", rules: "2024" },
      },
    },
    {
      _id: "vorpalLongsword1",
      uuid: "Compendium.dnd5e.equipment24.Item.vorpalLongsword1",
      name: "Vorpal Longsword",
      type: "weapon",
      img: "icons/weapons/swords/sword-runed-glowing.webp",
      system: {
        type: { value: "martialM", baseItem: "longsword" },
        rarity: "legendary",
        properties: ["ver", "mgc"],
        source: { book: "XDMG", rules: "2024" },
      },
    },
  ]);

  // Works on both full shard records (with `english.baseItem`) and lightweight index entries
  const magicSwordShard = {
    identity: {
      key: "item|xdmg|+1 flame tongue longsword",
      prop: /** @type {const} */ ("item"),
      source: "XDMG",
      rulesEdition: /** @type {const} */ ("2024"),
      englishName: "+1 Flame Tongue Longsword",
      chineseName: "+1 焰舌长剑",
      library: /** @type {const} */ ("official"),
      subprop: "specificVariant",
    },
    subprop: "specificVariant",
    pairingStatus: /** @type {const} */ ("bilingual"),
    english: {
      name: "+1 Flame Tongue Longsword",
      source: "XDMG",
      type: "M|XPHB",
      rarity: "rare",
      reqAttune: true,
      baseItem: "longsword|xphb",
      bonusWeapon: "+1",
    },
    chinese: {
      name: "+1 焰舌长剑",
      ENG_name: "+1 Flame Tongue Longsword",
    },
    auditNotes: [],
  };

  const magicSwordIndexEntry = {
    key: "item|xdmg|+1 flame tongue longsword",
    prop: /** @type {const} */ ("item"),
    subprop: "specificVariant",
    bucket: "0a",
    source: "XDMG",
    rulesEdition: /** @type {const} */ ("2024"),
    library: /** @type {const} */ ("official"),
    pairingStatus: /** @type {const} */ ("bilingual"),
    englishName: "+1 Flame Tongue Longsword",
    chineseName: "+1 焰舌长剑",
    rarity: "rare",
    itemType: "M|XPHB",
  };

  for (const input of [magicSwordShard, magicSwordIndexEntry]) {
    const hit = matchSnapshotToFoundryIndex(input, foundryEquipmentPool);
    assert.equal(hit.matched, true);
    if (hit.matched) {
      assert.equal(hit.tier, "visual-sibling");
      assert.equal(hit.canReuseMechanics, false);
      assert.equal(hit.canReuseVisuals, true);
      assert.equal(hit.candidate.uuid, "Compendium.dnd5e.equipment24.Item.baseLongsword001");
    }

    const strictBlocked = matchSnapshotToFoundryIndex(input, foundryEquipmentPool, { allowVisualSibling: false });
    assert.equal(strictBlocked.matched, false);
  }

  // Reverse direction: Foundry `+1 Plate Armor` falls back to Snapshot base `Plate Armor` via `baseItemNorm`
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

test("strictly isolates 'Shield' spell against 'Shield' armor in both directions", () => {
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

  const armorOnlyFoundryPool = buildFoundryCorrespondenceIndex([foundryArmorShield]);
  assert.equal(matchSnapshotToFoundryIndex(snapSpellShield, armorOnlyFoundryPool).matched, false);

  const spellOnlySnapshotPool = buildSnapshotCorrespondenceIndex({ spells: [snapSpellShield] });
  assert.equal(matchFoundryToSnapshotIndex(foundryArmorShield, spellOnlySnapshotPool).matched, false);

  // When both exist in combined pools, each matches only its own category
  const combinedFoundryPool = buildFoundryCorrespondenceIndex([foundryArmorShield, foundrySpellShield]);
  const spellMatch = matchSnapshotToFoundryIndex(snapSpellShield, combinedFoundryPool);
  const armorMatch = matchSnapshotToFoundryIndex(snapArmorShield, combinedFoundryPool);
  assert.equal(spellMatch.matched && spellMatch.candidate.uuid, "Compendium.dnd5e.spells.Item.spellShield00001");
  assert.equal(armorMatch.matched && armorMatch.candidate.uuid, "Compendium.dnd5e.items.Item.armorShield00001");
});

test("disambiguates multi-class 'Extra Attack' and 'Channel Divinity' by ownerContext and reports ambiguity when unowned", () => {
  const foundryClassFeaturesPool = buildFoundryCorrespondenceIndex([
    {
      _id: "featExAtkFighter",
      uuid: "Compendium.dnd5e.classes24.Item.featExAtkFighter",
      name: "Extra Attack",
      type: "feat",
      system: {
        type: { value: "class" },
        classIdentifier: "fighter",
        prerequisites: { level: 5 },
        source: { book: "XPHB", rules: "2024" },
      },
    },
    {
      _id: "featExAtkBarb001",
      uuid: "Compendium.dnd5e.classes24.Item.featExAtkBarb001",
      name: "Extra Attack",
      type: "feat",
      system: {
        type: { value: "class" },
        classIdentifier: "barbarian",
        prerequisites: { level: 5 },
        source: { book: "XPHB", rules: "2024" },
      },
    },
    {
      _id: "featCdCleric0001",
      uuid: "Compendium.dnd5e.classfeatures.Item.featCdCleric0001",
      name: "Channel Divinity",
      type: "feat",
      system: {
        type: { value: "class" },
        requirements: "Cleric 2",
        source: { book: "PHB", rules: "2014" },
      },
    },
    {
      _id: "featCdPaladin001",
      uuid: "Compendium.dnd5e.classfeatures.Item.featCdPaladin001",
      name: "Channel Divinity",
      type: "feat",
      system: {
        type: { value: "class" },
        requirements: "Paladin 3",
        source: { book: "PHB", rules: "2014" },
      },
    },
  ]);

  // Fighter vs Barbarian Extra Attack
  const fighterQuery = {
    prop: /** @type {const} */ ("classFeature"),
    name: "Extra Attack",
    source: "XPHB",
    className: "Fighter",
    level: 5,
    rulesEdition: /** @type {const} */ ("2024"),
  };
  const barbQuery = {
    prop: /** @type {const} */ ("classFeature"),
    name: "Extra Attack",
    source: "XPHB",
    className: "Barbarian",
    level: 5,
    rulesEdition: /** @type {const} */ ("2024"),
  };
  const monkMissingQuery = {
    prop: /** @type {const} */ ("classFeature"),
    name: "Extra Attack",
    source: "XPHB",
    className: "Monk",
    level: 5,
    rulesEdition: /** @type {const} */ ("2024"),
  };
  const unownedQuery = {
    prop: /** @type {const} */ ("classFeature"),
    name: "Extra Attack",
    source: "XPHB",
    rulesEdition: /** @type {const} */ ("2024"),
  };

  const fighterHit = matchSnapshotToFoundryIndex(fighterQuery, foundryClassFeaturesPool);
  assert.equal(fighterHit.matched && fighterHit.candidate.uuid, "Compendium.dnd5e.classes24.Item.featExAtkFighter");

  const barbHit = matchSnapshotToFoundryIndex(barbQuery, foundryClassFeaturesPool);
  assert.equal(barbHit.matched && barbHit.candidate.uuid, "Compendium.dnd5e.classes24.Item.featExAtkBarb001");

  // Monk does not steal Fighter or Barbarian Extra Attack
  const monkMiss = matchSnapshotToFoundryIndex(monkMissingQuery, foundryClassFeaturesPool);
  assert.equal(monkMiss.matched, false);
  if (!monkMiss.matched) assert.equal(monkMiss.reason, "unmatched");

  // Unowned query reports explicit ambiguity
  const unownedAmb = matchSnapshotToFoundryIndex(unownedQuery, foundryClassFeaturesPool);
  assert.equal(unownedAmb.matched, false);
  if (!unownedAmb.matched) {
    assert.equal(unownedAmb.reason, "ambiguous");
    assert.equal(unownedAmb.candidates.length, 2);
  }

  // Cleric vs Paladin Channel Divinity
  const paladinHit = matchSnapshotToFoundryIndex({
    prop: "classFeature",
    name: "Channel Divinity",
    source: "PHB",
    className: "Paladin",
    level: 3,
    rulesEdition: "2014",
  }, foundryClassFeaturesPool);
  assert.equal(paladinHit.matched && paladinHit.candidate.uuid, "Compendium.dnd5e.classfeatures.Item.featCdPaladin001");

  // Reverse direction: unowned World "Extra Attack" against Snapshot with Fighter classFeature + Valor Bard subclassFeature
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

test("prioritizes Truesight explicitPeerUuids, flags.neptunium.key, and packPriority deterministically", () => {
  const pool = buildFoundryCorrespondenceIndex(
    [
      {
        _id: "truesightPeer001",
        uuid: "Compendium.trusted-zh.spells.Item.truesightPeer001",
        name: "炽焰珠（审校版）",
        type: "spell",
        system: { level: 3, source: { rules: "2024" } },
      },
      {
        _id: "srdFireball00001",
        uuid: "Compendium.dnd5e.spells24.Item.srdFireball00001",
        name: "Fireball",
        type: "spell",
        system: { level: 3, source: { book: "SRD 5.2", rules: "2024" } },
      },
      {
        _id: "phbFireball00001",
        uuid: "Compendium.dnd-players-handbook.spells.Item.phbFireball00001",
        name: "Fireball",
        type: "spell",
        system: { level: 3, source: { book: "XPHB", rules: "2024" } },
      },
    ],
    {
      packPriority: ["dnd-players-handbook.spells", "dnd5e.spells24"],
    },
  );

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

  // Truesight reviewed peer UUID takes top `explicit` priority even when its display name is pure Chinese
  const explicitHit = matchSnapshotToFoundryIndex(snapFireball, pool, {
    explicitPeerUuids: new Set(["Compendium.trusted-zh.spells.Item.truesightPeer001"]),
  });
  assert.equal(explicitHit.matched, true);
  if (explicitHit.matched) {
    assert.equal(explicitHit.tier, "explicit");
    assert.equal(explicitHit.canReuseMechanics, true);
    assert.equal(explicitHit.canReuseVisuals, true);
    assert.equal(explicitHit.candidate.uuid, "Compendium.trusted-zh.spells.Item.truesightPeer001");
  }

  // Without explicitPeerUuids, `packPriority` picks `dnd-players-handbook.spells` over `dnd5e.spells24`
  const rankedHit = matchSnapshotToFoundryIndex(snapFireball, pool);
  assert.equal(rankedHit.matched, true);
  if (rankedHit.matched) {
    assert.equal(rankedHit.tier, "strict-identity");
    assert.equal(rankedHit.candidate.uuid, "Compendium.dnd-players-handbook.spells.Item.phbFireball00001");
  }

  // Reverse direction: `flags.neptunium.key` resolves at `explicit` tier even on pure-Chinese World document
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

  // Same-pack collision in Foundry pool also reports explicit ambiguity
  const duplicateWorldPool = buildFoundryCorrespondenceIndex([
    { _id: "w1", uuid: "Item.w1", name: "Counterspell", type: "spell", system: { level: 3, source: { rules: "2014" } } },
    { _id: "w2", uuid: "Item.w2", name: "Counterspell", type: "spell", system: { level: 3, source: { rules: "2014" } } },
  ]);
  const dupRes = matchSnapshotToFoundryIndex(
    { prop: "spell", name: "Counterspell", source: "PHB", level: 3, rulesEdition: "2014" },
    duplicateWorldPool,
  );
  assert.equal(dupRes.matched, false);
  if (!dupRes.matched) {
    assert.equal(dupRes.reason, "ambiguous");
    assert.equal(dupRes.candidates.length, 2);
  }
});

test("supports Bastion Item:feat correspondence, unknown-edition visual-sibling fallback, unique legacy claims, and 2024 supplement pack metadata", () => {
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
  const foundryBastionFeatPool = buildFoundryCorrespondenceIndex([unflaggedBastionFeatDoc]);
  const forwardBastionHit = matchSnapshotToFoundryIndex(snapBastionEntry, foundryBastionFeatPool);
  assert.equal(forwardBastionHit.matched, true);

  // 2. Tier 3 `visual-sibling` matches 2014/2024 and `unknown`-edition snapshot queries against `unknown`-edition community packs
  const communityPool = buildFoundryCorrespondenceIndex(
    [
      {
        _id: "commFireball0001",
        uuid: "Compendium.community-art.spells.Item.commFireball0001",
        name: "Fireball",
        type: "spell",
        img: "modules/community-art/icons/fireball.webp",
        system: { level: 3 },
      },
      {
        _id: "commFireball0002",
        uuid: "Compendium.backup-art.spells.Item.commFireball0002",
        name: "Fireball",
        type: "spell",
        img: "modules/backup-art/icons/fireball.webp",
        system: { level: 3 },
      },
    ],
    { packPriority: ["community-art.spells", "backup-art.spells"] },
  );

  const snap2024Query = {
    prop: /** @type {const} */ ("spell"),
    name: "Fireball",
    source: "XPHB",
    level: 3,
    rulesEdition: /** @type {const} */ ("2024"),
  };
  assert.equal(
    matchSnapshotToFoundryIndex(snap2024Query, communityPool, { allowVisualSibling: false }).matched,
    false,
  );
  const commVisualHit = matchSnapshotToFoundryIndex(snap2024Query, communityPool, { allowVisualSibling: true });
  assert.equal(commVisualHit.matched, true);
  if (commVisualHit.matched) {
    assert.equal(commVisualHit.tier, "visual-sibling");
    assert.equal(commVisualHit.canReuseMechanics, false);
    assert.equal(commVisualHit.canReuseVisuals, true);
    assert.equal(commVisualHit.candidate.uuid, "Compendium.community-art.spells.Item.commFireball0001");
  }

  const snapUnknownHomebrewQuery = {
    prop: /** @type {const} */ ("spell"),
    name: "Fireball",
    source: "Homebrew Tome",
    level: 3,
    rulesEdition: /** @type {const} */ ("unknown"),
  };
  assert.equal(
    matchSnapshotToFoundryIndex(snapUnknownHomebrewQuery, communityPool, { allowVisualSibling: false }).matched,
    false,
  );
  const hbVisualHit = matchSnapshotToFoundryIndex(snapUnknownHomebrewQuery, communityPool, { allowVisualSibling: true });
  assert.equal(hbVisualHit.matched, true);
  if (hbVisualHit.matched) {
    assert.equal(hbVisualHit.tier, "visual-sibling");
    assert.equal(hbVisualHit.canReuseMechanics, false);
    assert.equal(hbVisualHit.candidate.uuid, "Compendium.community-art.spells.Item.commFireball0001");
  }

  // 3. Unambiguous single-entry claim when `foundryDesc.rulesEdition === "unknown"` (RollTable, JournalEntry, unique Spell)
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

  // 4. `KNOWN_PACK_PACKAGE_METADATA` infers 2024 edition & sourceCode for RHW, AU, and Deadfall packs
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

  // 5. Book source abbreviations propagate unified 2024 / 2014 editions cleanly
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
