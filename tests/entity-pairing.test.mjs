import test from "node:test";
import assert from "node:assert/strict";

import {
  ALL_ENTITY_TYPES,
  buildEntityCanonicalKey,
  chooseShardBucketCount,
  shardBucket,
} from "../module/scripts/domain/identity.mjs";
import {
  buildEntityQualifierLookup,
  pairGenericEntityDataset,
} from "../module/scripts/domain/builder/entity-pairing.mjs";

const BOOKS = [
  { source: "PHB", name: "玩家手册（2014）", published: "2014-08-19" },
  { source: "XPHB", name: "玩家手册（2024）", published: "2024-09-17" },
  { source: "DMG", name: "城主指南（2014）", published: "2014-12-09" },
];

test("chooseShardBucketCount and shardBucket scale adaptively and validate bucket bounds", () => {
  assert.equal(ALL_ENTITY_TYPES.length, 19);
  assert.equal(chooseShardBucketCount(0), 1);
  assert.equal(chooseShardBucketCount(80), 1);
  assert.equal(chooseShardBucketCount(81), 4);
  assert.equal(chooseShardBucketCount(300), 4);
  assert.equal(chooseShardBucketCount(301), 8);
  assert.equal(chooseShardBucketCount(1500), 16);
  assert.equal(chooseShardBucketCount(4500), 32);
  assert.equal(chooseShardBucketCount(11000), 64);

  assert.equal(shardBucket("spell|phb|fireball", 1), "00");
  assert.match(shardBucket("item|dmg|flame tongue", 16), /^0[0-9a-f]$/);
  assert.throws(() => shardBucket("k", 0), /bucketCount/i);
  assert.throws(() => shardBucket("k", 257), /bucketCount/i);

  assert.equal(
    buildEntityCanonicalKey("classFeature", { source: "PHB", englishName: "Extra Attack", qualifier: "fighter@5" }),
    "classFeature|phb|fighter@5|extra attack",
  );
  assert.equal(
    buildEntityCanonicalKey("feat", { source: "Ours", chineseName: "自制专长" }),
    "feat|ours|zh:自制专长",
  );
});

test("pairGenericEntityDataset isolates class/subclass features, subraces, decks, magicvariants, and conditions accurately", () => {
  const classesEn = [
    { prop: "class", library: "english", raw: { name: "Fighter", source: "PHB" } },
    { prop: "class", library: "english", raw: { name: "Paladin", source: "PHB" } },
    { prop: "class", library: "english", raw: { name: "Druid", source: "PHB" } },
  ];
  const classesCn = [
    { prop: "class", library: "official", raw: { name: "战士", ENG_name: "Fighter", source: "PHB" } },
    { prop: "class", library: "official", raw: { name: "圣武士", ENG_name: "Paladin", source: "PHB" } },
    { prop: "class", library: "official", raw: { name: "德鲁伊", ENG_name: "Druid", source: "PHB" } },
  ];
  const subclassesEn = [
    { prop: "subclass", library: "english", raw: { name: "Circle of Plagues", shortName: "Plagues", source: "RWD", className: "Druid", classSource: "PHB" } },
  ];
  const subclassesCn = [
    { prop: "subclass", library: "third-party", raw: { name: "瘟疫结社", ENG_name: "Circle of Plagues", shortName: "瘟疫", source: "RWD", className: "德鲁伊", classSource: "PHB" } },
  ];
  const racesEn = [
    { prop: "race", subprop: "race", library: "english", raw: { name: "Elf", source: "PHB" } },
    { prop: "race", subprop: "subrace", library: "english", raw: { name: "High Elf", source: "PHB", raceName: "Elf", raceSource: "PHB" } },
  ];
  const racesCn = [
    { prop: "race", subprop: "race", library: "official", raw: { name: "精灵", ENG_name: "Elf", source: "PHB" } },
    { prop: "race", subprop: "subrace", library: "official", raw: { name: "高等精灵", ENG_name: "High Elf", source: "PHB", raceName: "精灵", raceSource: "PHB" } },
  ];
  const decksEn = [
    { prop: "deck", subprop: "deck", library: "english", raw: { name: "Deck of Many Things", source: "DMG" } },
    { prop: "deck", subprop: "card", library: "english", raw: { name: "Sun", source: "DMG", set: "Deck of Many Things" } },
  ];
  const decksCn = [
    { prop: "deck", subprop: "deck", library: "official", raw: { name: "万象无常牌", ENG_name: "Deck of Many Things", source: "DMG" } },
    { prop: "deck", subprop: "card", library: "official", raw: { name: "太阳", ENG_name: "Sun", source: "DMG", set: "万象无常牌" } },
  ];

  const qualifierLookup = buildEntityQualifierLookup({
    classes: [...classesEn, ...classesCn],
    subclasses: [...subclassesEn, ...subclassesCn],
    races: [...racesEn, ...racesCn],
    decks: [...decksEn, ...decksCn],
  });

  // 1. Class features with identical name across different classes pair cleanly without collision
  const cfRes = pairGenericEntityDataset({
    prop: "classFeature",
    englishEntries: [
      { prop: "classFeature", library: "english", raw: { name: "Extra Attack", source: "PHB", className: "Fighter", classSource: "PHB", level: 5 } },
      { prop: "classFeature", library: "english", raw: { name: "Extra Attack", source: "PHB", className: "Paladin", classSource: "PHB", level: 5 } },
    ],
    chineseEntries: [
      { prop: "classFeature", library: "official", raw: { name: "额外攻击", ENG_name: "Extra Attack", source: "PHB", className: "战士", classSource: "PHB", level: 5 } },
      { prop: "classFeature", library: "official", raw: { name: "额外攻击", ENG_name: "Extra Attack", source: "PHB", className: "圣武士", classSource: "PHB", level: 5 } },
    ],
    books: BOOKS,
    qualifierLookup,
  });
  assert.equal(cfRes.counts.bilingual, 2);
  assert.equal(cfRes.counts.conflicts, 0);
  assert.equal(cfRes.bucketCount, 1);

  // 2. SubclassFeature resolves Chinese shortName & className via lookup
  const scfRes = pairGenericEntityDataset({
    prop: "subclassFeature",
    englishEntries: [
      { prop: "subclassFeature", library: "english", raw: { name: "Plague Touch", source: "RWD", className: "Druid", classSource: "PHB", subclassShortName: "Plagues", subclassSource: "RWD", level: 2 } },
    ],
    chineseEntries: [
      { prop: "subclassFeature", library: "third-party", raw: { name: "瘟疫之触", ENG_name: "Plague Touch", source: "RWD", className: "德鲁伊", classSource: "PHB", subclassShortName: "瘟疫", subclassSource: "RWD", level: 2 } },
    ],
    books: BOOKS,
    qualifierLookup,
  });
  assert.equal(scfRes.counts.bilingual, 1);
  assert.equal(scfRes.index[0].chineseName, "瘟疫之触");

  // 3. Races & Subraces
  const raceRes = pairGenericEntityDataset({
    prop: "race",
    englishEntries: racesEn,
    chineseEntries: racesCn,
    books: BOOKS,
    qualifierLookup,
  });
  assert.equal(raceRes.counts.bilingual, 2);
  assert.ok(raceRes.index.some(e => e.subprop === "subrace" && e.chineseName === "高等精灵"));

  // 4. Decks & Cards
  const deckRes = pairGenericEntityDataset({
    prop: "deck",
    englishEntries: decksEn,
    chineseEntries: decksCn,
    books: BOOKS,
    qualifierLookup,
  });
  assert.equal(deckRes.counts.bilingual, 2);
  assert.ok(deckRes.index.some(e => e.subprop === "card" && e.chineseName === "太阳"));

  // 5. Items, baseitems, magicvariants (inherits.source), _copy skip, duplicate conflict, and ours zh-only
  const itemRes = pairGenericEntityDataset({
    prop: "item",
    englishEntries: [
      { prop: "item", subprop: "magicvariant", library: "english", raw: { name: "+1 Ammunition", inherits: { source: "DMG", rarity: "uncommon" } } },
      { prop: "item", subprop: "baseitem", library: "english", raw: { name: "Club", source: "PHB", type: "M" } },
      { prop: "item", subprop: "item", library: "english", raw: { name: "Unmatched Ring", source: "DMG", rarity: "rare" } },
      { prop: "item", subprop: "item", library: "english", raw: { name: "Copied Item", source: "DMG", _copy: { name: "X", source: "DMG" } } },
    ],
    chineseEntries: [
      { prop: "item", subprop: "magicvariant", library: "official", raw: { name: "+1 弹药", ENG_name: "+1 Ammunition", inherits: { source: "DMG", rarity: "uncommon" } } },
      { prop: "item", subprop: "baseitem", library: "official", raw: { name: "短棒", ENG_name: "Club", source: "PHB", type: "M" } },
      { prop: "item", subprop: "item", library: "ours", raw: { name: "自家法杖", source: "Ours", rarity: "rare" } },
      { prop: "item", subprop: "item", library: "official", raw: { name: "缺源", ENG_name: "MissingSrc" } },
    ],
    books: BOOKS,
  });
  assert.deepEqual(itemRes.counts, {
    total: 4,
    bilingual: 2,
    enOnly: 1,
    zhOnly: 1,
    conflicts: 0,
    withSideData: 0,
  });
  assert.ok(itemRes.audit.some(r => r.reason === "inherited-copy-not-expanded"));
  assert.ok(itemRes.audit.some(r => r.reason === "missing-name-or-source"));

  // 6. Condition vs disease vs status isolation + optionalfeature featureType extraction
  const condRes = pairGenericEntityDataset({
    prop: "condition",
    englishEntries: [
      { prop: "condition", subprop: "condition", library: "english", raw: { name: "Exhaustion", source: "PHB" } },
      { prop: "condition", subprop: "status", library: "english", raw: { name: "Bloodied", source: "XPHB" } },
    ],
    chineseEntries: [
      { prop: "condition", subprop: "condition", library: "official", raw: { name: "力竭", ENG_name: "Exhaustion", source: "PHB" } },
      { prop: "condition", subprop: "status", library: "official", raw: { name: "浴血", ENG_name: "Bloodied", source: "XPHB" } },
    ],
    books: BOOKS,
  });
  assert.equal(condRes.counts.bilingual, 2);

  const optRes = pairGenericEntityDataset({
    prop: "optionalfeature",
    englishEntries: [
      { prop: "optionalfeature", library: "english", raw: { name: "Agonizing Blast", source: "PHB", featureType: ["EI"] } },
    ],
    chineseEntries: [
      { prop: "optionalfeature", library: "official", raw: { name: "苦痛魔爆", ENG_name: "Agonizing Blast", source: "PHB", featureType: ["EI"] } },
    ],
    books: BOOKS,
  });
  assert.deepEqual(optRes.index[0].featureType, ["EI"]);
});

test("pairGenericEntityDataset isolates dual-edition PHB and XPHB subclasses, features, and subraces from one homebrew source", () => {
  const dualClassesEn = [
    { prop: "class", library: "english", raw: { name: "Monk", source: "PHB" } },
    { prop: "class", library: "english", raw: { name: "Monk", source: "XPHB" } },
  ];
  const dualClassesCn = [
    { prop: "class", library: "official", raw: { name: "武僧", ENG_name: "Monk", source: "PHB" } },
    { prop: "class", library: "official", raw: { name: "武僧", ENG_name: "Monk", source: "XPHB" } },
  ];
  const dualSubclassesCn = [
    {
      prop: "subclass",
      library: "third-party",
      raw: {
        name: "九印之道",
        ENG_name: "Way of Nine Seals",
        shortName: "九印",
        source: "OursCotO",
        className: "武僧",
        classSource: "PHB",
      },
    },
    {
      prop: "subclass",
      library: "third-party",
      raw: {
        name: "九印之道",
        ENG_name: "Way of Nine Seals",
        shortName: "九印",
        source: "OursCotO",
        className: "武僧",
        classSource: "XPHB",
      },
    },
  ];
  const dualRacesCn = [
    { prop: "race", subprop: "race", library: "official", raw: { name: "精灵", ENG_name: "Elf", source: "PHB" } },
    { prop: "race", subprop: "race", library: "official", raw: { name: "精灵", ENG_name: "Elf", source: "XPHB" } },
    { prop: "race", subprop: "subrace", library: "third-party", raw: { name: "星界精灵", source: "OursCotO", raceName: "精灵", raceSource: "PHB" } },
    { prop: "race", subprop: "subrace", library: "third-party", raw: { name: "星界精灵", source: "OursCotO", raceName: "精灵", raceSource: "XPHB" } },
  ];

  const lookup = buildEntityQualifierLookup({
    classes: [...dualClassesEn, ...dualClassesCn],
    subclasses: dualSubclassesCn,
    races: dualRacesCn,
  });

  const subRes = pairGenericEntityDataset({
    prop: "subclass",
    englishEntries: [],
    chineseEntries: dualSubclassesCn,
    books: BOOKS,
    qualifierLookup: lookup,
  });
  assert.equal(subRes.counts.total, 2);
  assert.equal(subRes.counts.conflicts, 0);
  const subKeys = subRes.index.map(e => e.key).sort();
  assert.ok(subKeys.some(k => k.includes("|monk:phb|")));
  assert.ok(subKeys.some(k => k.includes("|monk:xphb|")));

  const cfRes = pairGenericEntityDataset({
    prop: "classFeature",
    englishEntries: [],
    chineseEntries: [
      { prop: "classFeature", library: "third-party", raw: { name: "灵能步法", source: "OursCotO", className: "武僧", classSource: "PHB", level: 2 } },
      { prop: "classFeature", library: "third-party", raw: { name: "灵能步法", source: "OursCotO", className: "武僧", classSource: "XPHB", level: 2 } },
    ],
    books: BOOKS,
    qualifierLookup: lookup,
  });
  assert.equal(cfRes.counts.total, 2);
  assert.equal(cfRes.counts.conflicts, 0);

  const scfRes = pairGenericEntityDataset({
    prop: "subclassFeature",
    englishEntries: [],
    chineseEntries: [
      {
        prop: "subclassFeature",
        library: "third-party",
        raw: {
          name: "灵印",
          ENG_name: "Spirit Seal",
          source: "OursCotO",
          className: "武僧",
          classSource: "PHB",
          subclassShortName: "九印",
          subclassSource: "OursCotO",
          level: 3,
        },
      },
      {
        prop: "subclassFeature",
        library: "third-party",
        raw: {
          name: "灵印",
          ENG_name: "Spirit Seal",
          source: "OursCotO",
          className: "武僧",
          classSource: "XPHB",
          subclassShortName: "九印",
          subclassSource: "OursCotO",
          level: 3,
        },
      },
    ],
    books: BOOKS,
    qualifierLookup: lookup,
  });
  assert.equal(scfRes.counts.total, 2);
  assert.equal(scfRes.counts.conflicts, 0);
  const scfKeys = scfRes.index.map(e => e.key).sort();
  assert.ok(scfKeys.some(k => k.includes("monk:phb/way of nine seals:ourscoto@3")));
  assert.ok(scfKeys.some(k => k.includes("monk:xphb/way of nine seals:ourscoto@3")));

  const raceRes = pairGenericEntityDataset({
    prop: "race",
    englishEntries: [],
    chineseEntries: dualRacesCn,
    books: BOOKS,
    qualifierLookup: lookup,
  });
  assert.equal(raceRes.counts.total, 4);
  assert.equal(raceRes.counts.conflicts, 0);
  const subraceKeys = raceRes.index.filter(e => e.subprop === "subrace").map(e => e.key);
  assert.equal(subraceKeys.length, 2);
  assert.ok(subraceKeys.some(k => k.includes("|elf:phb|")));
  assert.ok(subraceKeys.some(k => k.includes("|elf:xphb|")));
});
