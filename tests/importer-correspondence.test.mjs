import test from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { catalogFixture } from "./helpers/truesight-catalog.mjs";
import { createEntryCatalog } from "../module/scripts/runtime/entry-catalog.mjs";
import { createSpellImporter } from "../module/scripts/runtime/importer.mjs";
import { root } from "../tools/workspace.mjs";

test("importer loads only grouped documents and composes same-edition official mechanics and art without visual-sibling fallback", async () => {
  let spells24GetDocumentCalls = 0;
  let unrelatedItemLoads = 0;

  const packs = [
    {
      collection: "dnd-tashas-cauldron.tcoe-character-options",
      documentName: "Item",
      locked: true,
      async getDocument(id) {
        if (id !== "tcoeMindWhip0001") return null;
        return {
          uuid: "Compendium.dnd-tashas-cauldron.tcoe-character-options.Item.tcoeMindWhip0001",
          name: "Tasha's Mind Whip",
          img: "modules/dnd-tashas-cauldron/assets/spells/mind-whip.webp",
          system: {
            activities: {
              tcoeAct000000001: { _id: "tcoeAct000000001", type: "save", name: "TCoE INT Save" },
            },
          },
          effects: [],
        };
      },
    },
    {
      collection: "dnd5e.spells24",
      documentName: "Item",
      locked: true,
      async getDocument() {
        spells24GetDocumentCalls += 1;
        return {
          uuid: "Compendium.dnd5e.spells24.Item.phbsplCountersp0",
          name: "Counterspell",
          img: "icons/magic/defensive/shield-barrier-deflect-teal.webp",
          system: {
            activities: {
              srd24ConSave0001: { _id: "srd24ConSave0001", type: "save", name: "2024 CON Save" },
            },
          },
        };
      },
    },
    {
      collection: "dnd5e.items",
      documentName: "Item",
      locked: true,
      async getDocument() {
        unrelatedItemLoads++;
        return null;
      },
    },
    {
      collection: "dnd-dungeon-masters-guide.bastions",
      documentName: "Item",
      locked: true,
      async getDocument(id) {
        if (id !== "dmgBastArcStudy0") return null;
        return {
          uuid: "Compendium.dnd-dungeon-masters-guide.bastions.Item.dmgBastArcStudy0",
          name: "Arcane Study",
          img: "modules/dnd-dungeon-masters-guide/assets/bastions/arcane-study.webp",
          system: {
            activities: {
              bastOrder0000001: { _id: "bastOrder0000001", type: "utility", name: "Craft Charm" },
            },
          },
          effects: [],
        };
      },
    },
    {
      collection: "dnd5e.monsters",
      documentName: "Actor",
      locked: true,
      async getDocument() {
        return {
          uuid: "Compendium.dnd5e.monsters.Actor.srdHellHound0001",
          name: "Hell Hound",
          img: "tokens/fiend/hell-hound.webp",
          prototypeToken: { texture: { src: "tokens/fiend/hell-hound-token.webp" } },
          system: { attributes: { hp: { max: 999 } } },
          items: [
            {
              name: "Fire Breath (Recharge 5–6)",
              img: "icons/magic/fire/beam-jet-stream-embers.webp",
              system: { damage: { base: { number: 99, denomination: 12 } } },
            },
          ],
        };
      },
    },
  ];

  const importer = createSpellImporter({
    snapshotClient: /** @type {any} */ ({
      async fetchSourceCatalog() { return []; },
    }),
    getSettings: () => ({
      activeSnapshotId: "snap-m7",
      snapshotStorePath: "neptunium-snapshots",
      defaultNameMode: "zh",
      defaultDescriptionLanguage: "zh",
      localMechanicsReuseMode: "official-only",
    }),
    getPacks: () => packs,
    getTruesightCatalog: () => catalogFixture([
      ["spell|tce|tasha's mind whip", "2014", "Compendium.dnd-tashas-cauldron.tcoe-character-options.Item.tcoeMindWhip0001"],
      ["bastion|xdmg|arcane study", "2024", "Compendium.dnd-dungeon-masters-guide.bastions.Item.dmgBastArcStudy0"],
      ["monster|mm|en:hell hound", "2014", "Compendium.dnd5e.monsters.Actor.srdHellHound0001"],
    ]),
  });

  // 1. The 2014 spell has a grouped official-book document.
  const mindWhip = await importer.prepareSpellDocument({
    identity: {
      key: "spell|tce|tasha's mind whip",
      prop: "spell",
      source: "TCE",
      rulesEdition: "2014",
      englishName: "Tasha's Mind Whip",
      chineseName: "塔莎心灵鞭挞",
      library: "official",
    },
    pairingStatus: "bilingual",
    english: {
      name: "Tasha's Mind Whip",
      source: "TCE",
      level: 2,
      school: "E",
      time: [{ number: 1, unit: "action" }],
      range: { type: "point", distance: { type: "feet", amount: 90 } },
      components: { v: true },
      duration: [{ type: "instant" }],
      entries: ["Deals {@damage 3d6} psychic damage."],
    },
    chinese: { name: "塔莎心灵鞭挞", ENG_name: "Tasha's Mind Whip", source: "TCE", entries: ["造成 3d6 心灵伤害。"] },
    sideData: null,
    auditNotes: [],
  });

  assert.equal(mindWhip.provenance.mechanics.source, "official-book");
  assert.equal(mindWhip.provenance.visual.uuid, mindWhip.srdSourceUuid);
  assert.equal(mindWhip.srdSourceUuid, "Compendium.dnd-tashas-cauldron.tcoe-character-options.Item.tcoeMindWhip0001");
  assert.equal(mindWhip.document.img, "modules/dnd-tashas-cauldron/assets/spells/mind-whip.webp");
  assert.ok(Object.hasOwn(mindWhip.document.system.activities, "tcoeAct000000001"));
  assert.equal(mindWhip.document.flags.neptunium.automationSource, "official-book");
  assert.equal(mindWhip.document.flags.neptunium.sourcePackId, "dnd-tashas-cauldron.tcoe-character-options");

  // 2. 2014 PHB Counterspell misses 2014 (no 2014 PHB pack installed) and does NOT borrow cross-edition 2024 art/mechanics
  const counterspell14 = await importer.prepareSpellDocument({
    identity: {
      key: "spell|phb|counterspell",
      prop: "spell",
      source: "PHB",
      rulesEdition: "2014",
      englishName: "Counterspell",
      chineseName: "法术反制",
      library: "official",
    },
    pairingStatus: "bilingual",
    english: {
      name: "Counterspell",
      source: "PHB",
      level: 3,
      school: "A",
      time: [{ number: 1, unit: "reaction" }],
      range: { type: "point", distance: { type: "feet", amount: 60 } },
      components: { s: true },
      duration: [{ type: "instant" }],
      entries: ["Interrupt a creature casting a spell."],
    },
    chinese: { name: "法术反制", ENG_name: "Counterspell", source: "PHB", entries: ["打断施法。"] },
    sideData: null,
    auditNotes: [],
  });

  assert.equal(spells24GetDocumentCalls, 0);
  assert.equal(counterspell14.provenance.mechanics.source, "english-structured");
  assert.equal(counterspell14.provenance.visual.source, "base");
  assert.equal(counterspell14.srdSourceUuid, null);
  assert.notEqual(counterspell14.document.img, "icons/magic/defensive/shield-barrier-deflect-teal.webp");
  assert.equal(Object.hasOwn(counterspell14.document.system.activities, "srd24ConSave0001"), false);
  assert.equal(counterspell14.document.flags.neptunium.automationSource, "english-structured");

  // 3. +1 Flame Tongue Longsword does NOT match base Longsword via visual-sibling; explicit sideData.img overrides builtin icon
  const flameSwordRecord = {
    identity: {
      key: "item|dmg|+1 flame tongue longsword",
      prop: "item",
      source: "DMG",
      rulesEdition: "2014",
      englishName: "+1 Flame Tongue Longsword",
      chineseName: "+1 焰舌长剑",
      library: "official",
    },
    pairingStatus: "bilingual",
    english: {
      name: "+1 Flame Tongue Longsword",
      source: "DMG",
      type: "M",
      rarity: "rare",
      baseItem: "longsword|phb",
      weaponCategory: "martial",
      bonusWeapon: "+1",
      dmg1: "1d8",
      dmgType: "S",
      entries: ["Deals an extra {@damage 2d6} fire damage on hit."],
    },
    chinese: { name: "+1 焰舌长剑", ENG_name: "+1 Flame Tongue Longsword", source: "DMG", entries: ["额外造成 2d6 火焰伤害。"] },
    sideData: null,
    auditNotes: [],
  };

  const flameSwordPrepared = await importer.prepareEntityDocument("item", flameSwordRecord);
  assert.equal(unrelatedItemLoads, 0, "an ungrouped pack is not inspected for art");
  assert.equal(flameSwordPrepared.provenance.visual.source, "base");
  assert.equal(flameSwordPrepared.srdSourceUuid, null);
  assert.notEqual(flameSwordPrepared.document.img, "icons/weapons/swords/sword-broad-steel.webp");
  assert.equal(flameSwordPrepared.document.system.magicalBonus, 1);

  const explicitSideImgSword = await importer.prepareEntityDocument("item", {
    ...flameSwordRecord,
    sideData: { name: "+1 Flame Tongue Longsword", source: "DMG", img: "icons/weapons/swords/greatsword-flaming-red.webp" },
  });
  assert.equal(explicitSideImgSword.document.img, "icons/weapons/swords/greatsword-flaming-red.webp");

  // 4. 2024 Bastion facility reuses dnd-dungeon-masters-guide.bastions
  const bastionPrepared = await importer.prepareEntityDocument("bastion", {
    identity: {
      key: "bastion|xdmg|arcane study",
      prop: "bastion",
      source: "XDMG",
      rulesEdition: "2024",
      englishName: "Arcane Study",
      chineseName: "奥术书房",
      library: "official",
    },
    pairingStatus: "bilingual",
    english: { name: "Arcane Study", source: "XDMG", level: 5, entries: ["A quiet study for arcane research."] },
    chinese: { name: "奥术书房", ENG_name: "Arcane Study", source: "XDMG", entries: ["用于奥术研究的静谧书房。"] },
    auditNotes: [],
  });
  assert.equal(bastionPrepared.provenance.mechanics.uuid, bastionPrepared.srdSourceUuid);
  assert.equal(bastionPrepared.srdSourceUuid, "Compendium.dnd-dungeon-masters-guide.bastions.Item.dmgBastArcStudy0");
  assert.equal(bastionPrepared.document.img, "modules/dnd-dungeon-masters-guide/assets/bastions/arcane-study.webp");
  assert.equal(bastionPrepared.document.flags.neptunium.automationSource, "official-book");

  // 5. Monster prepareMonsterDocument inherits portrait, token, AND embedded Fire Breath icon without altering damage
  const hellHoundPrepared = await importer.prepareMonsterDocument({
    identity: {
      key: "monster|mm|en:hell hound",
      prop: "monster",
      source: "MM",
      rulesEdition: "2014",
      englishName: "Hell Hound",
      chineseName: "地狱犬",
      library: "official",
    },
    pairingStatus: "bilingual",
    english: {
      name: "Hell Hound",
      source: "MM",
      cr: "3",
      ac: [15],
      hp: { average: 45, formula: "7d8 + 14" },
      action: [
        { name: "Fire Breath {@recharge 5}", entries: ["Each creature in a 15-foot cone must make a DC 12 Dexterity saving throw, taking 21 ({@damage 6d6}) fire damage on a failed save, or half as much damage on a successful one."] },
      ],
    },
    chinese: {
      name: "地狱犬",
      ENG_name: "Hell Hound",
      source: "MM",
      action: [{ name: "火焰吐息（充能 5–6）", entries: ["15尺锥状区域 DC 12 敏捷豁免，受 21（6d6）火焰伤害，成功减半。"] }],
    },
    legendaryGroup: null,
    sideData: null,
    auditNotes: [],
  });
  assert.equal(hellHoundPrepared.provenance.mechanics.source, "english-structured");
  assert.equal(hellHoundPrepared.provenance.visual.assets.token.uuid, hellHoundPrepared.srdSourceUuid);
  assert.equal(hellHoundPrepared.document.img, "tokens/fiend/hell-hound.webp");
  assert.equal(hellHoundPrepared.document.prototypeToken.texture.src, "tokens/fiend/hell-hound-token.webp");
  assert.equal(hellHoundPrepared.document.system.attributes.hp.max, 45);
  const breathItem = hellHoundPrepared.document.items[0];
  assert.equal(breathItem.img, "icons/magic/fire/beam-jet-stream-embers.webp");
  const saveAct = Object.values(breathItem.system.activities).find(a => a.type === "save");
  assert.equal(saveAct.damage.parts[0].number, 6);
  assert.equal(saveAct.damage.parts[0].denomination, 6);
});

test("unified localMechanicsReuseMode controls third-party 5.3 pack reuse, skips virtual/asset packs, and keeps art independent of official-only", async () => {
  /** @type {"all" | "official-only" | "off"} */
  let localMechanicsReuseMode = "official-only";

  const packs = [
    {
      collection: "neptunium.spells",
      documentName: "Item",
      metadata: { packageName: "neptunium" },
    },
    {
      collection: "boss-loot-assets-premium.items",
      documentName: "Item",
      metadata: { packageName: "boss-loot-assets-premium" },
    },
    {
      collection: "grim-hollow.spells",
      documentName: "Item",
      metadata: { packageName: "grim-hollow" },
      async getDocument() {
        return {
          uuid: "Compendium.grim-hollow.spells.Item.ghBloodBolt00001",
          name: "Blood Bolt",
          img: "modules/grim-hollow/assets/blood-bolt.webp",
          system: {
            activities: {
              thirdPartyValidAct: { _id: "thirdPartyValidAct", type: "attack", name: "Blood Bolt Attack" },
            },
          },
        };
      },
    },
    {
      collection: "pugilist-pack.actors",
      documentName: "Actor",
      metadata: { packageName: "pugilist-pack" },
      async getDocument() {
        return {
          uuid: "Compendium.pugilist-pack.actors.Actor.pugBoss000000001",
          name: "Street Bruiser",
          img: "modules/pugilist-pack/assets/street-bruiser.webp",
          prototypeToken: { texture: { src: "modules/pugilist-pack/assets/street-bruiser-token.webp" } },
          items: [
            {
              name: "Haymaker",
              img: "modules/pugilist-pack/assets/haymaker.webp",
            },
          ],
        };
      },
    },
  ];

  const importer = createSpellImporter({
    snapshotClient: /** @type {any} */ ({
      async fetchSourceCatalog() { return []; },
    }),
    getSettings: () => ({
      activeSnapshotId: "snap-3p",
      snapshotStorePath: "neptunium-snapshots",
      defaultNameMode: "zh",
      defaultDescriptionLanguage: "zh",
      localMechanicsReuseMode,
    }),
    getPacks: () => packs,
    getTruesightCatalog: () => catalogFixture([
      ["spell|ghpg|blood bolt", "2014", "Compendium.grim-hollow.spells.Item.ghBloodBolt00001"],
      ["monster|pug|en:street bruiser", "2014", "Compendium.pugilist-pack.actors.Actor.pugBoss000000001"],
    ]),
  });

  const bloodBoltRecord = {
    identity: {
      key: "spell|ghpg|blood bolt",
      prop: "spell",
      source: "GHPG",
      rulesEdition: "2014",
      englishName: "Blood Bolt",
      chineseName: "鲜血箭",
      library: "third-party",
    },
    pairingStatus: "bilingual",
    english: {
      name: "Blood Bolt",
      source: "GHPG",
      level: 1,
      school: "N",
      time: [{ number: 1, unit: "action" }],
      range: { type: "point", distance: { type: "feet", amount: 60 } },
      components: { v: true, s: true },
      duration: [{ type: "instant" }],
      entries: ["Make a ranged spell attack dealing {@damage 3d6} necrotic damage."],
    },
    chinese: { name: "鲜血箭", ENG_name: "Blood Bolt", source: "GHPG", entries: ["远程法术攻击造成 3d6 黯蚀伤害。"] },
    sideData: null,
    auditNotes: [],
  };

  // official-only: the same member can supply art, but not mechanics.
  const underOfficialOnly = await importer.prepareSpellDocument(bloodBoltRecord);
  assert.equal(underOfficialOnly.provenance.mechanics.rejected[0].reason, "official-only");
  assert.equal(underOfficialOnly.document.flags.neptunium.automationSource, "english-structured");
  assert.equal(underOfficialOnly.document.img, "modules/grim-hollow/assets/blood-bolt.webp");

  // Switching to "all" reuses both 5.3 mechanics and icon in a single pass, plus third-party monster portrait/token/action icon
  localMechanicsReuseMode = "all";
  const underAll = await importer.prepareSpellDocument(bloodBoltRecord);
  assert.equal(underAll.provenance.mechanics.source, "publisher-pack");
  assert.equal(underAll.srdSourceUuid, "Compendium.grim-hollow.spells.Item.ghBloodBolt00001");
  assert.equal(underAll.document.img, "modules/grim-hollow/assets/blood-bolt.webp");
  assert.equal(Object.hasOwn(underAll.document.system.activities, "thirdPartyValidAct"), true);
  assert.equal(underAll.document.flags.neptunium.automationSource, "installed-pack");

  const unknown = await importer.prepareSpellDocument({
    ...bloodBoltRecord, identity: { ...bloodBoltRecord.identity, rulesEdition: "unknown" },
  });
  assert.equal(unknown.provenance.mechanics.source, "english-structured");
  assert.equal(unknown.provenance.visual.source, "base");

  const bruiserPrepared = await importer.prepareMonsterDocument({
    identity: {
      key: "monster|pug|en:street bruiser",
      prop: "monster",
      source: "PUG",
      rulesEdition: "2014",
      englishName: "Street Bruiser",
      chineseName: "街霸",
      library: "third-party",
    },
    pairingStatus: "bilingual",
    english: {
      name: "Street Bruiser",
      source: "PUG",
      cr: "4",
      ac: [16],
      hp: { average: 68, formula: "8d8 + 32" },
      action: [{ name: "Haymaker", entries: ["{@atk mw} {@hit 6} to hit, {@h}13 ({@damage 2d8 + 4}) bludgeoning damage."] }],
    },
    chinese: {
      name: "街霸",
      ENG_name: "Street Bruiser",
      source: "PUG",
      action: [{ name: "万钧痛击", entries: ["近战武器攻击：命中+6，13（2d8+4）钝击伤害。"] }],
    },
    legendaryGroup: null,
    sideData: null,
    auditNotes: [],
  });
  assert.equal(bruiserPrepared.document.img, "modules/pugilist-pack/assets/street-bruiser.webp");
  assert.equal(bruiserPrepared.document.prototypeToken.texture.src, "modules/pugilist-pack/assets/street-bruiser-token.webp");
  assert.equal(bruiserPrepared.document.items[0].img, "modules/pugilist-pack/assets/haymaker.webp");
});

test("matchWorldDocumentToSnapshot claims explicit & legacy non-Neptunium documents, honors Truesight reviewed groups, and rejects ambiguity", async () => {
  const spellIndex = [
    {
      key: "spell|phb|fireball",
      bucket: "1a",
      source: "PHB",
      rulesEdition: "2014",
      library: "official",
      pairingStatus: "bilingual",
      englishName: "Fireball",
      chineseName: "火球术",
      level: 3,
      school: "V",
      ritual: false,
      concentration: false,
      hasSideData: false,
    },
    {
      key: "spell|xphb|fireball",
      bucket: "2b",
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
    },
    {
      key: "spell|tce|tasha's mind whip",
      bucket: "3c",
      source: "TCE",
      rulesEdition: "2014",
      library: "official",
      pairingStatus: "bilingual",
      englishName: "Tasha's Mind Whip",
      chineseName: "塔莎心灵鞭挞",
      level: 2,
      school: "E",
      ritual: false,
      concentration: false,
      hasSideData: false,
    },
  ];

  const monsterIndex = [
    {
      key: "monster|mm|en:owlbear",
      bucket: "4d",
      source: "MM",
      rulesEdition: "2014",
      library: "official",
      pairingStatus: "bilingual",
      englishName: "Owlbear",
      chineseName: "枭熊",
      cr: "3",
      crNumeric: 3,
      type: "monstrosity",
      size: "L",
      isSpellcaster: false,
      isLegendary: false,
      hasSideData: false,
    },
  ];

  const entityIndexes = {
    classFeature: [
      {
        key: "classFeature|phb|fighter:phb@2|fighting style",
        prop: "classFeature",
        bucket: "01",
        source: "PHB",
        rulesEdition: "2014",
        library: "official",
        pairingStatus: "bilingual",
        englishName: "Fighting Style",
        chineseName: "战斗风格",
        qualifier: "fighter:phb@2",
        className: "Fighter",
        level: 2,
        hasSideData: false,
      },
      {
        key: "classFeature|phb|paladin:phb@2|fighting style",
        prop: "classFeature",
        bucket: "02",
        source: "PHB",
        rulesEdition: "2014",
        library: "official",
        pairingStatus: "bilingual",
        englishName: "Fighting Style",
        chineseName: "战斗风格",
        qualifier: "paladin:phb@2",
        className: "Paladin",
        level: 2,
        hasSideData: false,
      },
    ],
    item: [
      {
        key: "item|phb|longsword",
        prop: "item",
        bucket: "03",
        source: "PHB",
        rulesEdition: "2014",
        library: "official",
        pairingStatus: "bilingual",
        englishName: "Longsword",
        chineseName: "长剑",
        itemType: "M",
        hasSideData: false,
      },
    ],
  };

  const truesightCatalog = catalogFixture([
    ["spell|xphb|fireball", "2024", "Item.tsReviewedWorldSp"],
    ["spell|tce|tasha's mind whip", "2014", "Compendium.custom-trusted.spells.Item.customWhip000001"],
  ]);

  const packs = [
    {
      collection: "custom-trusted.spells",
      documentName: "Item",
      async getDocument() {
        return {
          uuid: "Compendium.custom-trusted.spells.Item.customWhip000001",
          name: "纯中文心灵鞭",
          img: "icons/magic/control/energy-stream-link-purple.webp",
          system: {
            activities: {
              tsTrustedAct0001: { _id: "tsTrustedAct0001", type: "save", name: "Trusted Save" },
            },
          },
        };
      },
    },
  ];

  const importer = createSpellImporter({
    snapshotClient: /** @type {any} */ ({
      async fetchSourceCatalog() { return []; },
      async fetchSpellIndex() { return spellIndex; },
      async fetchMonsterIndex() { return monsterIndex; },
      async fetchEntityIndex(_store, _snap, prop) { return entityIndexes[prop] ?? []; },
    }),
    getSettings: () => ({
      activeSnapshotId: "snap-claim",
      snapshotStorePath: "neptunium-snapshots",
      defaultNameMode: "zh",
      defaultDescriptionLanguage: "zh",
      localMechanicsReuseMode: "all",
    }),
    getPacks: () => packs,
    getTruesightCatalog: () => truesightCatalog,
  });

  // 1. Explicit Neptunium world document -> tier "explicit"
  const explicitClaim = await importer.matchWorldDocumentToSnapshot({
    _id: "npSp000000000001",
    uuid: "Item.npSp000000000001",
    name: "火球术",
    type: "spell",
    flags: { neptunium: { key: "spell|phb|fireball", prop: "spell" } },
  });
  assert.equal(explicitClaim.matched, true);
  if (explicitClaim.matched) {
    assert.equal(explicitClaim.tier, "explicit");
    assert.equal(explicitClaim.candidate.key, "spell|phb|fireball");
  }

  // 2. Legacy non-Neptunium Babele spell with citation "PHB pg. 241" -> tier "strict-identity"
  const legacyStrict = await importer.matchWorldDocumentToSnapshot({
    _id: "legSp00000000001",
    uuid: "Item.legSp00000000001",
    name: "火球术",
    type: "spell",
    flags: { babele: { originalName: "Fireball" } },
    system: { level: 3, source: { book: "PHB pg. 241" } },
  });
  assert.equal(legacyStrict.matched, true);
  if (legacyStrict.matched) {
    assert.equal(legacyStrict.tier, "strict-identity");
    assert.equal(legacyStrict.candidate.key, "spell|phb|fireball");
  }

  // 3. Legacy non-Neptunium bilingual spell with rules: "2024" -> tier "same-edition-reprint"
  const legacyReprint24 = await importer.matchWorldDocumentToSnapshot({
    _id: "legSp00000000002",
    uuid: "Item.legSp00000000002",
    name: "火球术 Fireball",
    type: "spell",
    system: { level: 3, source: { rules: "2024" } },
  });
  assert.equal(legacyReprint24.matched, true);
  if (legacyReprint24.matched) {
    assert.equal(legacyReprint24.tier, "same-edition-reprint");
    assert.equal(legacyReprint24.candidate.key, "spell|xphb|fireball");
  }

  // 4. Legacy classFeature disambiguated by owner requirements ("Paladin 2")
  const paladinFs = await importer.matchWorldDocumentToSnapshot({
    _id: "legFt00000000001",
    uuid: "Item.legFt00000000001",
    name: "Fighting Style",
    type: "feat",
    system: { type: { value: "class" }, requirements: "Paladin 2", source: { book: "PHB" } },
  });
  assert.equal(paladinFs.matched, true);
  if (paladinFs.matched) {
    assert.equal(paladinFs.candidate.key, "classFeature|phb|paladin:phb@2|fighting style");
  }

  // 5. Legacy NPC Actor claimed via CR & source
  const legacyActor = await importer.matchWorldDocumentToSnapshot({
    _id: "legAct0000000001",
    uuid: "Actor.legAct0000000001",
    name: "枭熊 Owlbear",
    type: "npc",
    system: { details: { cr: 3 }, source: { book: "MM", rules: "2014" } },
  });
  assert.equal(legacyActor.matched, true);
  if (legacyActor.matched) {
    assert.equal(legacyActor.tier, "strict-identity");
    assert.equal(legacyActor.candidate.key, "monster|mm|en:owlbear");
  }

  // 6. Edition-ambiguous world Fireball (no source book, no rules edition) -> rejected with reason "ambiguous"!
  const ambiguousFireball = await importer.matchWorldDocumentToSnapshot({
    _id: "ambSp00000000001",
    uuid: "Item.ambSp00000000001",
    name: "Fireball",
    type: "spell",
    system: { level: 3 },
  });
  assert.equal(ambiguousFireball.matched, false);
  if (!ambiguousFireball.matched) {
    assert.equal(ambiguousFireball.reason, "ambiguous");
    assert.equal(ambiguousFireball.candidates.length, 2);
  }

  // 7. Magic variant world weapon (+1 Longsword) must NOT falsely claim mundane Longsword by default
  const magicVariantWorld = await importer.matchWorldDocumentToSnapshot({
    _id: "magSwd0000000001",
    uuid: "Item.magSwd0000000001",
    name: "+1 Longsword",
    type: "weapon",
    system: { rarity: "uncommon", type: { baseItem: "longsword" }, source: { rules: "2014" } },
  });
  assert.equal(magicVariantWorld.matched, false);

  // 8. Truesight reviewed group resolves pure-Chinese world item ("Item.tsReviewedWorldSp") to "spell|xphb|fireball" at tier "explicit",
  //    AND resolves Snapshot -> Foundry peer ("Compendium.custom-trusted.spells.Item.customWhip000001") at tier "explicit"!
  const tsWorldClaim = await importer.matchWorldDocumentToSnapshot({
    _id: "tsReviewedWorldSp",
    uuid: "Item.tsReviewedWorldSp",
    name: "纯中文烈焰球",
    type: "spell",
    system: { level: 3 },
  });
  assert.equal(tsWorldClaim.matched, true);
  if (tsWorldClaim.matched) {
    assert.equal(tsWorldClaim.tier, "explicit");
    assert.equal(tsWorldClaim.candidate.key, "spell|xphb|fireball");
  }

  const tsPreparedWhip = await importer.prepareSpellDocument({
    identity: {
      key: "spell|tce|tasha's mind whip",
      prop: "spell",
      source: "TCE",
      rulesEdition: "2014",
      englishName: "Tasha's Mind Whip",
      chineseName: "塔莎心灵鞭挞",
      library: "official",
    },
    pairingStatus: "bilingual",
    english: {
      name: "Tasha's Mind Whip",
      source: "TCE",
      level: 2,
      school: "E",
      time: [{ number: 1, unit: "action" }],
      range: { type: "point", distance: { type: "feet", amount: 90 } },
      components: { v: true },
      duration: [{ type: "instant" }],
      entries: ["Deals {@damage 3d6} psychic damage."],
    },
    chinese: { name: "塔莎心灵鞭挞", ENG_name: "Tasha's Mind Whip", source: "TCE", entries: ["造成 3d6 心灵伤害。"] },
    sideData: null,
    auditNotes: [],
  });
  assert.equal(tsPreparedWhip.provenance.mechanics.source, "publisher-pack");
  assert.equal(tsPreparedWhip.provenance.visual.uuid, tsPreparedWhip.srdSourceUuid);
  assert.equal(tsPreparedWhip.srdSourceUuid, "Compendium.custom-trusted.spells.Item.customWhip000001");
  assert.ok(Object.hasOwn(tsPreparedWhip.document.system.activities, "tsTrustedAct0001"));
});

test("main.mjs registers localMechanicsReuseMode world setting and exposes matchWorldDocumentToSnapshot on module API", async () => {
  const registeredSettings = new Map();
  const hooks = new Map();
  const modRecord = { id: "neptunium", version: "0.1.0", active: true, api: null };

  const prevHooks = globalThis.Hooks;
  const prevGame = globalThis.game;
  globalThis.Hooks = {
    on(name, fn) {
      const list = hooks.get(name) ?? [];
      list.push(fn);
      hooks.set(name, list);
      return list.length;
    },
    once(name, fn) {
      return this.on(name, fn);
    },
    off() {},
    callAll() { return true; },
  };
  globalThis.game = {
    user: { id: "gm1", isGM: true },
    modules: { get: id => (id === "neptunium" ? modRecord : undefined) },
    settings: {
      register(ns, key, def) {
        registeredSettings.set(`${ns}.${key}`, def);
      },
      registerMenu() {},
      get(ns, key) {
        return registeredSettings.get(`${ns}.${key}`)?.default;
      },
      async set() {},
    },
    i18n: { localize: k => k, format: k => k },
  };

  try {
    const mod = await import(`${pathToFileURL(join(root, "module/scripts/main.mjs")).href}?m7=${Date.now()}`);
    for (const fn of hooks.get("init") ?? []) fn();

    const mechDef = registeredSettings.get("neptunium.localMechanicsReuseMode");
    assert.ok(mechDef, "Expected neptunium.localMechanicsReuseMode to be registered");
    assert.equal(mechDef.scope, "world");
    assert.equal(mechDef.default, "all");
    assert.equal(mechDef.type, String);
    assert.deepEqual(Object.keys(mechDef.choices), ["all", "official-only", "off"]);
    assert.equal(typeof mechDef.onChange, "function");
    assert.equal(registeredSettings.has("neptunium.reuseLocalVisuals"), false);
    assert.equal(registeredSettings.has("neptunium.reuseSettingsMigratedV2"), false);
    assert.equal(typeof mod.api.resolveSnapshotEntryForDocument, "function");
    assert.equal(typeof mod.api.matchWorldDocumentToSnapshot, "function");
  } finally {
    globalThis.Hooks = prevHooks;
    globalThis.game = prevGame;
  }
});

test("same-edition SRD monochrome SVG stays without cross-edition fallback upgrade, and rejected sideData.img leaves icon intact", async () => {
  const packs = [
    {
      collection: "dnd5e.spells",
      documentName: "Item",
      async getDocument() {
        return {
          uuid: "Compendium.dnd5e.spells.Item.srd14SvgSpell001",
          name: "Arcane Pulse",
          img: "systems/dnd5e/icons/svg/schools/evocation.svg",
          system: {
            activities: {
              srd14PulseAct001: { _id: "srd14PulseAct001", type: "save", name: "2014 DEX Save" },
            },
          },
        };
      },
    },
    {
      collection: "dnd-players-handbook.spells",
      documentName: "Item",
      async getDocument() {
        return {
          uuid: "Compendium.dnd-players-handbook.spells.Item.phb24WebpSpell01",
          name: "Arcane Pulse",
          img: "icons/magic/sonic/explosion-shock-wave-teal.webp",
          system: {
            activities: {
              phb24WrongAct001: { _id: "phb24WrongAct001", type: "attack", name: "2024 Attack" },
            },
          },
        };
      },
    },
  ];

  const importer = createSpellImporter({
    snapshotClient: /** @type {any} */ ({
      async fetchSourceCatalog() { return []; },
    }),
    getSettings: () => ({
      activeSnapshotId: "snap-svg-seam",
      snapshotStorePath: "neptunium-snapshots",
      defaultNameMode: "zh",
      defaultDescriptionLanguage: "zh",
      localMechanicsReuseMode: "official-only",
    }),
    getPacks: () => packs,
    getTruesightCatalog: () => catalogFixture([
      ["spell|phb|arcane pulse", "2014", "Compendium.dnd5e.spells.Item.srd14SvgSpell001"],
    ]),
  });

  // Reuses 2014 SRD activities; does NOT cross editions to 2024 .webp art!
  // Also tests that rejected external sideData.img ("https://...") degrades cleanly while keeping 2014 mechanics.
  const pulse = await importer.prepareSpellDocument({
    identity: {
      key: "spell|phb|arcane pulse",
      prop: "spell",
      source: "PHB",
      rulesEdition: "2014",
      englishName: "Arcane Pulse",
      chineseName: "奥术脉冲",
      library: "official",
    },
    pairingStatus: "bilingual",
    english: {
      name: "Arcane Pulse",
      source: "PHB",
      level: 2,
      school: "V",
      time: [{ number: 1, unit: "action" }],
      range: { type: "point", distance: { type: "feet", amount: 60 } },
      components: { v: true, s: true },
      duration: [{ type: "instant" }],
      entries: ["Emit a pulse dealing {@damage 3d8} force damage."],
    },
    chinese: { name: "奥术脉冲", ENG_name: "Arcane Pulse", source: "PHB", entries: ["释放力场脉冲。"] },
    sideData: { name: "Arcane Pulse", source: "PHB", img: "https://invalid.example.com/external.png" },
    auditNotes: [],
  });

  assert.equal(pulse.provenance.mechanics.source, "official-srd");
  assert.equal(pulse.provenance.visual.source, "base");
  assert.equal(pulse.srdSourceUuid, "Compendium.dnd5e.spells.Item.srd14SvgSpell001");
  assert.ok(Object.hasOwn(pulse.document.system.activities, "srd14PulseAct001"), "Must keep 2014 SRD mechanics");
  assert.equal(Object.hasOwn(pulse.document.system.activities, "phb24WrongAct001"), false, "Must never adopt 2024 mechanics");
  assert.equal(pulse.document.img, "icons/magic/symbols/runes-carved-stone-purple.webp", "Must keep builtin force icon when 2014 SRD only has generic SVG and never cross editions to 2024");

  // Conversely, a valid repaired upstream foundryImg ("broach-crown-gold.webp" -> "brooch-crown-gold.webp") IS honored as explicit!
  const withRepairedFoundryImg = await importer.prepareSpellDocument({
    identity: {
      key: "spell|phb|arcane pulse",
      prop: "spell",
      source: "PHB",
      rulesEdition: "2014",
      englishName: "Arcane Pulse",
      chineseName: "奥术脉冲",
      library: "official",
    },
    pairingStatus: "bilingual",
    english: {
      name: "Arcane Pulse",
      source: "PHB",
      level: 2,
      school: "V",
      foundryImg: "icons/commodities/treasure/broach-crown-gold.webp",
      time: [{ number: 1, unit: "action" }],
      range: { type: "point", distance: { type: "feet", amount: 60 } },
      components: { v: true, s: true },
      duration: [{ type: "instant" }],
      entries: ["Emit a pulse."],
    },
    chinese: { name: "奥术脉冲", ENG_name: "Arcane Pulse", source: "PHB", entries: ["释放脉冲。"] },
    sideData: null,
    auditNotes: [],
  });
  assert.equal(withRepairedFoundryImg.document.img, "icons/commodities/treasure/brooch-crown-gold.webp");

  // Also verify converted Bastion (type: "feat", flags.neptunium.prop: "bastion") round-trips cleanly via matchWorldDocumentToSnapshot!
  const bastionRoundTripImporter = createSpellImporter({
    snapshotClient: /** @type {any} */ ({
      async fetchSourceCatalog() { return []; },
      async fetchEntityIndex(_s, _id, prop) {
        if (prop !== "bastion") return [];
        return [
          {
            key: "bastion|xdmg|arcane study",
            prop: "bastion",
            bucket: "01",
            source: "XDMG",
            rulesEdition: "2024",
            library: "official",
            pairingStatus: "bilingual",
            englishName: "Arcane Study",
            chineseName: "奥术书房",
            hasSideData: false,
          },
        ];
      },
    }),
    getSettings: () => ({
      activeSnapshotId: "snap-svg-seam",
      snapshotStorePath: "neptunium-snapshots",
      defaultNameMode: "zh",
      defaultDescriptionLanguage: "zh",
      localMechanicsReuseMode: "all",
    }),
    getPacks: () => [
      {
        collection: "community-icons.spells",
        documentName: "Item",
        metadata: { packageName: "community-icons" },
      },
    ],
  });

  const convertedBastionClaim = await bastionRoundTripImporter.matchWorldDocumentToSnapshot({
    _id: "worldBastion0001",
    uuid: "Item.worldBastion0001",
    name: "奥术书房",
    type: "feat",
    flags: { neptunium: { key: "bastion|xdmg|arcane study", prop: "bastion" } },
  });
  assert.equal(convertedBastionClaim.matched, true);
  if (convertedBastionClaim.matched) {
    assert.equal(convertedBastionClaim.tier, "explicit");
    assert.equal(convertedBastionClaim.candidate.key, "bastion|xdmg|arcane study");
  }

  // Concrete 2014 official spell does NOT borrow visuals from unlinked "unknown"-edition community pack ("visual-sibling" removed)
  const silveryBarbs = await bastionRoundTripImporter.prepareSpellDocument({
    identity: {
      key: "spell|scc|silvery barbs",
      prop: "spell",
      source: "SCC",
      rulesEdition: "2014",
      englishName: "Silvery Barbs",
      chineseName: "银光锐语",
      library: "official",
    },
    pairingStatus: "bilingual",
    english: {
      name: "Silvery Barbs",
      source: "SCC",
      level: 1,
      school: "E",
      time: [{ number: 1, unit: "reaction" }],
      range: { type: "point", distance: { type: "feet", amount: 60 } },
      components: { v: true },
      duration: [{ type: "instant" }],
      entries: ["Reroll the d20 and use the lower roll."],
    },
    chinese: { name: "银光锐语", ENG_name: "Silvery Barbs", source: "SCC", entries: ["重掷取低。"] },
    sideData: null,
    auditNotes: [],
  });
  assert.equal(silveryBarbs.provenance.visual.source, "base");
  assert.notEqual(silveryBarbs.document.img, "icons/magic/light/projectiles-salvo-silver.webp");
});

test("invalidating snapshot caches reloads publication aliases and entries used for snapshot reference binding", async () => {
  let sourceReads = 0;
  let spellReads = 0;
  const catalog = createEntryCatalog({ snapshotClient: {
    async fetchSourceCatalog() { sourceReads++; return []; },
    async fetchSpellIndex() { spellReads++; return [{ key: `spell|phb|signal-${spellReads}`, prop: "spell", englishName: "Signal", source: "PHB" }]; },
  } });
  const keys = async () => {
    const aliases = await catalog.getSnapshotSourceAliasMap("store", "snap");
    const pool = await catalog.getSnapshotCorrespondencePool("store", "snap", ["spell"], aliases);
    return pool.entries.map(entry => entry.key);
  };
  assert.deepEqual(await keys(), ["spell|phb|signal-1"]);
  assert.deepEqual(await keys(), ["spell|phb|signal-1"]);
  catalog.invalidateCache();
  assert.deepEqual(await keys(), ["spell|phb|signal-2"]);
  assert.deepEqual([sourceReads, spellReads], [2, 2]);
});

test("importer rejections carry localized Neptunium error messages", async () => {
  const localize = (key, data) => (data ? `${key}:${JSON.stringify(data)}` : `L(${key})`);
  const importer = createSpellImporter({
    snapshotClient: {
      clearCache() {},
      async fetchRegistry() { return { ok: true, storePath: "neptunium-snapshots", registry: { schemaVersion: 1, activeSnapshotId: null, snapshots: [] } }; },
    },
    getSettings: () => ({ activeSnapshotId: null, snapshotStorePath: "neptunium-snapshots" }),
    getPacks: () => new Map(),
    getUser: () => ({ isGM: false }),
    canCreateWorldItem: () => false,
    canCreateWorldActor: () => false,
    localize,
  });
  const spellDoc = { name: "Fireball", type: "spell", system: {}, effects: [], flags: {} };

  await assert.rejects(importer.importSpellData(spellDoc, "world"), {
    message: 'NEPTUNIUM.Error.CreatePermission:{"documents":"L(DOCUMENT.Items)"}',
  });
  await assert.rejects(importer.importSpellData(spellDoc, "pack:world.spells"), { message: "L(NEPTUNIUM.Error.CompendiumGmOnly)" });
  await assert.rejects(importer.importSpellData(spellDoc, "elsewhere"), {
    message: 'NEPTUNIUM.Error.UnsupportedImportTarget:{"target":"elsewhere"}',
  });
  await assert.rejects(importer.loadRecordForKey("spell|xphb|fireball"), { message: "L(NEPTUNIUM.Error.NoActiveSnapshot)" });
});
