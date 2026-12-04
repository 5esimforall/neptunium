import test from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { buildVirtualCompendiumUuid, buildVirtualEntryId } from "../module/scripts/domain/ecosystem.mjs";
import { createNeptuniumEcosystemBridge } from "../module/scripts/runtime/ecosystem-bridge.mjs";
import { createSpellImporter } from "../module/scripts/runtime/importer.mjs";
import { root } from "../tools/workspace.mjs";

test("importer requests rich pack index fields and enforces two-stage official reuse (same-edition mechanics vs visual-sibling art)", async () => {
  /** @type {string[][]} */
  const requestedFieldCalls = [];
  let spells24GetDocumentCalls = 0;

  const packs = [
    {
      collection: "dnd-tashas-cauldron.tcoe-character-options",
      documentName: "Item",
      locked: true,
      async getIndex(opts) {
        requestedFieldCalls.push(opts?.fields ?? []);
        return new Map([
          [
            "tcoeMindWhip0001",
            {
              _id: "tcoeMindWhip0001",
              uuid: "Compendium.dnd-tashas-cauldron.tcoe-character-options.Item.tcoeMindWhip0001",
              name: "塔莎心灵鞭挞",
              type: "spell",
              img: "modules/dnd-tashas-cauldron/assets/spells/mind-whip.webp",
              flags: { babele: { originalName: "Tasha's Mind Whip" } },
              system: { level: 2, source: { book: "TCoE", rules: "2014" } },
            },
          ],
        ]);
      },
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
      async getIndex(opts) {
        requestedFieldCalls.push(opts?.fields ?? []);
        return new Map([
          [
            "phbsplCountersp0",
            {
              _id: "phbsplCountersp0",
              uuid: "Compendium.dnd5e.spells24.Item.phbsplCountersp0",
              name: "Counterspell",
              type: "spell",
              img: "icons/magic/defensive/shield-barrier-deflect-teal.webp",
              system: { level: 3, source: { book: "XPHB", rules: "2024" } },
            },
          ],
        ]);
      },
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
      async getIndex() {
        return new Map([
          [
            "srdLongsword0001",
            {
              _id: "srdLongsword0001",
              uuid: "Compendium.dnd5e.items.Item.srdLongsword0001",
              name: "Longsword",
              type: "weapon",
              img: "icons/weapons/swords/sword-broad-steel.webp",
              system: { type: { value: "martialM", baseItem: "longsword" }, source: { book: "SRD 5.1", rules: "2014" } },
            },
          ],
        ]);
      },
      async getDocument() {
        throw new Error("Should reuse index row img directly for non-monster visual-sibling hit");
      },
    },
    {
      collection: "dnd-dungeon-masters-guide.bastions",
      documentName: "Item",
      locked: true,
      async getIndex() {
        return new Map([
          [
            "dmgBastArcStudy0",
            {
              _id: "dmgBastArcStudy0",
              uuid: "Compendium.dnd-dungeon-masters-guide.bastions.Item.dmgBastArcStudy0",
              name: "Arcane Study",
              type: "facility",
              img: "modules/dnd-dungeon-masters-guide/assets/bastions/arcane-study.webp",
              system: { source: { book: "XDMG", rules: "2024" } },
            },
          ],
        ]);
      },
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
      async getIndex() {
        return new Map([
          [
            "srdHellHound0001",
            {
              _id: "srdHellHound0001",
              uuid: "Compendium.dnd5e.monsters.Actor.srdHellHound0001",
              name: "Hell Hound",
              type: "npc",
              img: "tokens/fiend/hell-hound.webp",
              system: { details: { cr: 3 }, source: { book: "MM", rules: "2014" } },
            },
          ],
        ]);
      },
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
      reuseLocalVisuals: true,
    }),
    getPacks: () => packs,
  });

  // 1. 2014 TCE spell hits Stage 1 strict-identity in dnd-tashas-cauldron.tcoe-character-options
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

  assert.equal(mindWhip.srdReused, true);
  assert.equal(mindWhip.srdSourceUuid, "Compendium.dnd-tashas-cauldron.tcoe-character-options.Item.tcoeMindWhip0001");
  assert.equal(mindWhip.document.img, "modules/dnd-tashas-cauldron/assets/spells/mind-whip.webp");
  assert.ok(Object.hasOwn(mindWhip.document.system.activities, "tcoeAct000000001"));
  assert.equal(mindWhip.document.flags.neptunium.automationSource, "official-book");
  assert.equal(mindWhip.document.flags.neptunium.sourcePackId, "dnd-tashas-cauldron.tcoe-character-options");

  // Verify rich index fields were requested
  assert.ok(requestedFieldCalls.length > 0);
  for (const requiredField of [
    "img",
    "type",
    "flags.babele.originalName",
    "flags.neptunium.englishName",
    "flags.neptunium.key",
    "system.identifier",
    "system.classIdentifier",
    "system.requirements",
    "system.prerequisites",
    "system.source",
    "system.type",
    "system.level",
    "system.details.cr",
  ]) {
    assert.ok(requestedFieldCalls[0].includes(requiredField), `Missing index field: ${requiredField}`);
  }

  // 2. 2014 PHB Counterspell misses Stage 1 (no 2014 PHB spell pack installed) and hits Stage 2 visual-sibling on 2024 spells24
  //    Borrowing ONLY the index img without calling getDocument or importing 2024 CON save mechanics!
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

  assert.equal(spells24GetDocumentCalls, 0, "Visual-sibling hit with valid index img should not load full document");
  assert.equal(counterspell14.srdReused, false);
  assert.equal(counterspell14.srdSourceUuid, null);
  assert.equal(counterspell14.document.img, "icons/magic/defensive/shield-barrier-deflect-teal.webp");
  assert.equal(Object.hasOwn(counterspell14.document.system.activities, "srd24ConSave0001"), false);
  assert.equal(counterspell14.document.flags.neptunium.automationSource, "english-structured");

  // 3. +1 Flame Tongue Longsword hits Stage 2 visual-sibling against base Longsword in dnd5e.items, keeping +1/fire mechanics;
  //    explicit sideData.img skips visual-sibling fallback!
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
  assert.equal(flameSwordPrepared.srdReused, false);
  assert.equal(flameSwordPrepared.srdSourceUuid, null);
  assert.equal(flameSwordPrepared.document.img, "icons/weapons/swords/sword-broad-steel.webp");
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
  assert.equal(bastionPrepared.srdReused, true);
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
  assert.equal(hellHoundPrepared.srdReused, true);
  assert.equal(hellHoundPrepared.document.img, "tokens/fiend/hell-hound.webp");
  assert.equal(hellHoundPrepared.document.prototypeToken.texture.src, "tokens/fiend/hell-hound-token.webp");
  assert.equal(hellHoundPrepared.document.system.attributes.hp.max, 45);
  const breathItem = hellHoundPrepared.document.items[0];
  assert.equal(breathItem.img, "icons/magic/fire/beam-jet-stream-embers.webp");
  const saveAct = Object.values(breathItem.system.activities).find(a => a.type === "save");
  assert.equal(saveAct.damage.parts[0].number, 6);
  assert.equal(saveAct.damage.parts[0].denomination, 6);
});

test("reuseLocalVisuals under official-only mechanics borrows visuals ONLY (never third-party mechanics), skips virtual/asset packs, and lazily rewrites 512-zh-fix thumbnails", async () => {
  let reuseLocalVisuals = false;
  let thumbFetchCount = 0;

  const packs = [
    {
      collection: "neptunium.spells",
      documentName: "Item",
      metadata: { packageName: "neptunium" },
      async getIndex() {
        throw new Error("Must never scan neptunium.* virtual packs");
      },
    },
    {
      collection: "boss-loot-assets-premium.items",
      documentName: "Item",
      metadata: { packageName: "boss-loot-assets-premium" },
      async getIndex() {
        throw new Error("Must never scan DEFAULT_SKIP_ASSET_MODULES");
      },
    },
    {
      collection: "grim-hollow.spells",
      documentName: "Item",
      metadata: { packageName: "grim-hollow" },
      async getIndex() {
        return new Map([
          [
            "ghBloodBolt00001",
            {
              _id: "ghBloodBolt00001",
              uuid: "Compendium.grim-hollow.spells.Item.ghBloodBolt00001",
              name: "鲜血箭 Blood Bolt",
              type: "spell",
              img: "assets/srd5e/img/TheGiddyLimit/homebrew-img/main/img/GrimHollow/Blood Bolt.webp",
              system: { level: 1, source: { custom: "GHPG" } },
            },
          ],
        ]);
      },
      async getDocument() {
        return {
          uuid: "Compendium.grim-hollow.spells.Item.ghBloodBolt00001",
          name: "Blood Bolt",
          img: "assets/srd5e/img/TheGiddyLimit/homebrew-img/main/img/GrimHollow/Blood Bolt.webp",
          system: {
            activities: {
              thirdPartyMacroAct: { _id: "thirdPartyMacroAct", type: "attack", name: "Broken 3P Macro" },
            },
          },
        };
      },
    },
    {
      collection: "pugilist-pack.actors",
      documentName: "Actor",
      metadata: { packageName: "pugilist-pack" },
      async getIndex() {
        return new Map([
          [
            "pugBoss000000001",
            {
              _id: "pugBoss000000001",
              uuid: "Compendium.pugilist-pack.actors.Actor.pugBoss000000001",
              name: "Street Bruiser",
              type: "npc",
              img: "modules/-pugilist/assets/街霸-street-bruiser.webp",
              system: { details: { cr: 4 }, source: { custom: "PUG" } },
            },
          ],
        ]);
      },
      async getDocument() {
        return {
          uuid: "Compendium.pugilist-pack.actors.Actor.pugBoss000000001",
          name: "Street Bruiser",
          img: "modules/-pugilist/assets/街霸-street-bruiser.webp",
          prototypeToken: { texture: { src: "modules/-pugilist/assets/街霸-street-bruiser.webp" } },
          items: [
            {
              name: "Haymaker",
              img: "modules/-pugilist/assets/Pugilist2024/%E4%B8%87%E9%92%A7%E7%97%9B%E5%87%BB-haymaker.webp",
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
      localMechanicsReuseMode: "official-only",
      reuseLocalVisuals,
    }),
    getPacks: () => packs,
    fetchThumbMap: async () => {
      thumbFetchCount += 1;
      return {
        "assets/srd5e/img/TheGiddyLimit/homebrew-img/main/img/GrimHollow/Blood Bolt.webp":
          "modules/512-zh-fix/thumbs/aa11bb22cc33dd44.webp",
        "modules/-pugilist/assets/%E8%A1%97%E9%9C%B8-street-bruiser.webp":
          "modules/512-zh-fix/thumbs/ee55ff6600112233.webp",
        "modules/-pugilist/assets/Pugilist2024/%E4%B8%87%E9%92%A7%E7%97%9B%E5%87%BB-haymaker.webp":
          "modules/512-zh-fix/thumbs/dcec0410eb91e9d3.webp",
      };
    },
  });

  const bloodBoltRecord = {
    identity: {
      key: "spell|ghpg|blood bolt",
      prop: "spell",
      source: "GHPG",
      rulesEdition: "unknown",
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

  // Default disabled: does not touch third-party packs or fetch thumb map
  const whenDisabled = await importer.prepareSpellDocument(bloodBoltRecord);
  assert.equal(thumbFetchCount, 0);
  assert.notEqual(whenDisabled.document.img, "modules/512-zh-fix/thumbs/aa11bb22cc33dd44.webp");

  // Enabled with official-only mechanics: borrows icon, rewrites to lightweight thumbnail, NEVER imports third-party activities!
  reuseLocalVisuals = true;
  const whenEnabled = await importer.prepareSpellDocument(bloodBoltRecord);
  assert.equal(thumbFetchCount, 1);
  assert.equal(whenEnabled.srdReused, false);
  assert.equal(whenEnabled.srdSourceUuid, null);
  assert.equal(whenEnabled.document.img, "modules/512-zh-fix/thumbs/aa11bb22cc33dd44.webp");
  assert.equal(Object.hasOwn(whenEnabled.document.system.activities, "thirdPartyMacroAct"), false);
  assert.equal(whenEnabled.document.flags.neptunium.automationSource, "english-structured");

  // Second call reuses cached thumb map (still 1 fetch!) and rewrites decoded/encoded monster portrait, token & action icon
  const bruiserPrepared = await importer.prepareMonsterDocument({
    identity: {
      key: "monster|pug|en:street bruiser",
      prop: "monster",
      source: "PUG",
      rulesEdition: "unknown",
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
  assert.equal(thumbFetchCount, 1, "Thumb map must be fetched lazily once and cached");
  assert.equal(bruiserPrepared.document.img, "modules/512-zh-fix/thumbs/ee55ff6600112233.webp");
  assert.equal(bruiserPrepared.document.prototypeToken.texture.src, "modules/512-zh-fix/thumbs/ee55ff6600112233.webp");
  assert.equal(bruiserPrepared.document.items[0].img, "modules/512-zh-fix/thumbs/dcec0410eb91e9d3.webp");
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

  const virtualXphbFireballUuid = buildVirtualCompendiumUuid("spell", "spell|xphb|fireball");

  const truesightCatalog = {
    getStatus: () => ({ status: "ready" }),
    read: () => ({
      status: "ready",
      entries: new Map([
        ["Item.tsReviewedWorldSp", { uuid: "Item.tsReviewedWorldSp", key: "grp-fireball-24", status: "member" }],
        [virtualXphbFireballUuid, { uuid: virtualXphbFireballUuid, key: "grp-fireball-24", status: "member" }],
        [
          buildVirtualCompendiumUuid("spell", "spell|tce|tasha's mind whip"),
          { uuid: buildVirtualCompendiumUuid("spell", "spell|tce|tasha's mind whip"), key: "grp-whip", status: "member" },
        ],
      ]),
      groups: new Map([
        ["grp-fireball-24", { key: "grp-fireball-24", members: ["Item.tsReviewedWorldSp", virtualXphbFireballUuid] }],
        ["grp-whip", { key: "grp-whip", members: [buildVirtualCompendiumUuid("spell", "spell|tce|tasha's mind whip"), "Compendium.custom-trusted.spells.Item.customWhip000001"] }],
      ]),
    }),
  };

  const packs = [
    {
      collection: "custom-trusted.spells",
      documentName: "Item",
      async getIndex() {
        return new Map([
          [
            "customWhip000001",
            {
              _id: "customWhip000001",
              uuid: "Compendium.custom-trusted.spells.Item.customWhip000001",
              name: "纯中文心灵鞭",
              type: "spell",
              img: "icons/magic/control/energy-stream-link-purple.webp",
            },
          ],
        ]);
      },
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
      localMechanicsReuseMode: "official-only",
      reuseLocalVisuals: true,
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
  assert.equal(tsPreparedWhip.srdReused, true);
  assert.equal(tsPreparedWhip.srdSourceUuid, "Compendium.custom-trusted.spells.Item.customWhip000001");
  assert.ok(Object.hasOwn(tsPreparedWhip.document.system.activities, "tsTrustedAct0001"));
});

test("main.mjs registers localMechanicsReuseMode & reuseLocalVisuals world settings with ecosystem sync hooks and exposes matchWorldDocumentToSnapshot on module API", async () => {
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

    const visualsDef = registeredSettings.get("neptunium.reuseLocalVisuals");
    assert.ok(visualsDef, "Expected neptunium.reuseLocalVisuals to be registered");
    assert.equal(visualsDef.scope, "world");
    assert.equal(visualsDef.default, true);
    assert.equal(visualsDef.type, Boolean);
    assert.equal(typeof visualsDef.onChange, "function");
    const mechDef = registeredSettings.get("neptunium.localMechanicsReuseMode");
    assert.ok(mechDef, "Expected neptunium.localMechanicsReuseMode to be registered");
    assert.equal(mechDef.scope, "world");
    assert.equal(mechDef.default, "all");
    assert.equal(mechDef.type, String);
    assert.deepEqual(Object.keys(mechDef.choices), ["all", "official-only", "off"]);
    assert.equal(typeof mechDef.onChange, "function");
    const migratedDef = registeredSettings.get("neptunium.reuseSettingsMigratedV2");
    assert.ok(migratedDef, "Expected neptunium.reuseSettingsMigratedV2 to be registered");
    assert.equal(migratedDef.config, false);
    assert.equal(typeof mod.api.matchWorldDocumentToSnapshot, "function");
  } finally {
    globalThis.Hooks = prevHooks;
    globalThis.game = prevGame;
  }
});

test("Stage 1 monochrome SVG does not short-circuit Stage 2/3 .webp upgrade, and rejected sideData.img does not block icon reuse", async () => {
  const packs = [
    {
      collection: "dnd5e.spells",
      documentName: "Item",
      async getIndex() {
        return new Map([
          [
            "srd14SvgSpell001",
            {
              _id: "srd14SvgSpell001",
              uuid: "Compendium.dnd5e.spells.Item.srd14SvgSpell001",
              name: "Arcane Pulse",
              type: "spell",
              img: "systems/dnd5e/icons/svg/schools/evocation.svg",
              system: { level: 2, source: { book: "PHB", rules: "2014" } },
            },
          ],
        ]);
      },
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
      async getIndex() {
        return new Map([
          [
            "phb24WebpSpell01",
            {
              _id: "phb24WebpSpell01",
              uuid: "Compendium.dnd-players-handbook.spells.Item.phb24WebpSpell01",
              name: "Arcane Pulse",
              type: "spell",
              img: "icons/magic/sonic/explosion-shock-wave-teal.webp",
              system: { level: 2, source: { book: "XPHB", rules: "2024" } },
            },
          ],
        ]);
      },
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
      reuseLocalVisuals: true,
    }),
    getPacks: () => packs,
  });

  // Stage 1 reuses 2014 SRD activities (whose img is monochrome evocation.svg), AND Stage 2 still runs to upgrade img to 2024 .webp art!
  // Also tests that a rejected external sideData.img ("https://...") does NOT falsely block SRD/Stage 2 icon reuse!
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

  assert.equal(pulse.srdReused, true);
  assert.equal(pulse.srdSourceUuid, "Compendium.dnd5e.spells.Item.srd14SvgSpell001");
  assert.ok(Object.hasOwn(pulse.document.system.activities, "srd14PulseAct001"), "Must keep 2014 SRD mechanics");
  assert.equal(Object.hasOwn(pulse.document.system.activities, "phb24WrongAct001"), false, "Must never adopt 2024 mechanics");
  assert.equal(pulse.document.img, "icons/magic/sonic/explosion-shock-wave-teal.webp", "Stage 2 must upgrade monochrome SVG to .webp");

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
      reuseLocalVisuals: true,
    }),
    getPacks: () => [
      {
        collection: "community-icons.spells",
        documentName: "Item",
        metadata: { packageName: "community-icons" },
        async getIndex() {
          return new Map([
            [
              "commSp0000000001",
              {
                _id: "commSp0000000001",
                uuid: "Compendium.community-icons.spells.Item.commSp0000000001",
                name: "Silvery Barbs",
                type: "spell",
                img: "icons/magic/light/projectiles-salvo-silver.webp",
                system: { level: 1 },
              },
            ],
          ]);
        },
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

  // Concrete 2014 spell borrows icon from "unknown"-edition community pack when reuseInstalledPackIcons is enabled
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
  assert.equal(silveryBarbs.srdReused, false);
  assert.equal(silveryBarbs.document.img, "icons/magic/light/projectiles-salvo-silver.webp");
});

test("resolveBatchIndexIcons and ecosystem-bridge enrich virtual search packs from official and installed compendiums with thumb rewrites", async () => {
  let reuseLocalVisuals = true;

  const packs = [
    {
      collection: "dnd-players-handbook.spells",
      documentName: "Item",
      metadata: { packageName: "dnd-players-handbook" },
      async getIndex() {
        return new Map([
          [
            "phb24Fireball001",
            {
              _id: "phb24Fireball001",
              uuid: "Compendium.dnd-players-handbook.spells.Item.phb24Fireball001",
              name: "Fireball",
              type: "spell",
              img: "modules/dnd-players-handbook/assets/icons/spells/fireball.webp",
              system: { level: 3, source: { book: "PHB", rules: "2024" } },
            },
          ],
        ]);
      },
    },
    {
      collection: "helianas-guide.spells",
      documentName: "Item",
      metadata: { packageName: "helianas-guide" },
      async getIndex() {
        return new Map([
          [
            "hgtmhUnshakable1",
            {
              _id: "hgtmhUnshakable1",
              uuid: "Compendium.helianas-guide.spells.Item.hgtmhUnshakable1",
              name: "绊不倒 Unshakeable",
              type: "spell",
              img: "modules/helianas-guide/assets/spells/unshakeable-full.png",
              flags: { babele: { originalName: "Unshakeable" } },
              system: { level: 0, source: { book: "HGtMH" } },
            },
          ],
        ]);
      },
    },
    {
      collection: "flee-mortals.monsters",
      documentName: "Actor",
      metadata: { packageName: "flee-mortals" },
      async getIndex() {
        return new Map([
          [
            "fmGoblinBoss0001",
            {
              _id: "fmGoblinBoss0001",
              uuid: "Compendium.flee-mortals.monsters.Actor.fmGoblinBoss0001",
              name: "Goblin Monarch",
              type: "npc",
              img: "modules/flee-mortals/assets/monsters/goblin-monarch.webp",
              system: { details: { cr: 4 }, source: { book: "FM" } },
            },
          ],
        ]);
      },
    },
  ];

  const spellIndex = [
    {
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
    },
    {
      key: "spell|hgtmh|unshakeable",
      bucket: "02",
      source: "HGtMH",
      rulesEdition: "2014",
      library: "third-party",
      pairingStatus: "bilingual",
      englishName: "Unshakeable",
      chineseName: "绊不倒",
      level: 0,
      school: "A",
      ritual: false,
      concentration: false,
      hasSideData: false,
    },
    {
      key: "spell|kcc|ice arrow",
      bucket: "03",
      source: "KCC",
      rulesEdition: "2014",
      library: "third-party",
      pairingStatus: "bilingual",
      englishName: "Ice Arrow",
      chineseName: "冰箭",
      level: 1,
      school: "V",
      ritual: false,
      concentration: false,
      hasSideData: false,
    },
  ];

  const monsterIndex = [
    {
      key: "monster|fm|goblin monarch",
      bucket: "01",
      source: "FM",
      rulesEdition: "2014",
      library: "third-party",
      pairingStatus: "bilingual",
      englishName: "Goblin Monarch",
      chineseName: "地精君王",
      cr: "4",
      crNumeric: 4,
      type: "humanoid",
      size: "S",
      hasSpellcasting: false,
      hasLegendary: false,
      hasSideData: false,
    },
  ];

  const snapshotClient = {
    async fetchRegistry() {
      return { ok: true, registry: { activeSnapshotId: "snap-icons", snapshots: [] } };
    },
    async fetchSourceCatalog() {
      return [];
    },
    async fetchSpellIndex() {
      return spellIndex;
    },
    async fetchMonsterIndex() {
      return monsterIndex;
    },
    async fetchEntityIndex() {
      return [];
    },
  };

  const getSettings = () => ({
    activeSnapshotId: "snap-icons",
    snapshotStorePath: "neptunium-snapshots",
    defaultNameMode: "zh",
    defaultDescriptionLanguage: "zh",
    localMechanicsReuseMode: "all",
    reuseLocalVisuals,
    allowPlayerBrowse: true,
    globalSearchEntities: "all",
    globalSearchLibraries: "all",
  });

  const importer = createSpellImporter({
    snapshotClient,
    getSettings,
    getPacks: () => packs,
    fetchThumbMap: async () => ({
      "modules/helianas-guide/assets/spells/unshakeable-full.png": "modules/512-zh-fix/thumbs/hgtmh-unshakeable.webp",
    }),
  });

  /** @type {Map<string, any>} */
  let registeredPacks = new Map();
  const bridge = createNeptuniumEcosystemBridge({
    snapshotClient,
    importer,
    getSettings,
    canBrowse: () => true,
    canCreateWorldActor: () => true,
    openBrowser: async () => {},
    getTruesightApi: () => ({
      catalog: {
        registerPackProvider(_id, packMap) {
          registeredPacks = packMap;
        },
        unregisterPackProvider() {
          registeredPacks = new Map();
        },
        registerPublications() {},
        unregisterPublications() {},
      },
    }),
  });

  await bridge.syncEcosystem();
  const spellPack = registeredPacks.get("neptunium.spells");
  const monsterPack = registeredPacks.get("neptunium.monsters");
  assert.ok(spellPack);
  assert.ok(monsterPack);

  // 1. Official XPHB Fireball gets official PHB 2024 pack icon in virtual index
  assert.equal(
    spellPack.index.get(buildVirtualEntryId("spell|xphb|fireball"))?.img,
    "modules/dnd-players-handbook/assets/icons/spells/fireball.webp",
  );
  // 2. Installed 3rd-party HGtMH spell gets installed pack icon rewritten via 512-zh-fix thumbMap!
  assert.equal(
    spellPack.index.get(buildVirtualEntryId("spell|hgtmh|unshakeable"))?.img,
    "modules/512-zh-fix/thumbs/hgtmh-unshakeable.webp",
  );
  // 3. Uninstalled homebrew KCC Ice Arrow gets element-accurate semantic ice arrow icon (never fire explosion!)
  assert.equal(
    spellPack.index.get(buildVirtualEntryId("spell|kcc|ice arrow"))?.img,
    "icons/magic/water/projectile-arrow-ice-gray-blue.webp",
  );
  // 4. Installed 3rd-party monster gets real portrait instead of mystery-man.svg
  assert.equal(
    monsterPack.index.get(buildVirtualEntryId("monster|fm|goblin monarch"))?.img,
    "modules/flee-mortals/assets/monsters/goblin-monarch.webp",
  );

  // 5. Turning reuseLocalVisuals = false and re-syncing invalidates dataset cache and disables all local pack icons
  reuseLocalVisuals = false;
  await bridge.syncEcosystem();
  const spellPackAfterOff = registeredPacks.get("neptunium.spells");
  const monsterPackAfterOff = registeredPacks.get("neptunium.monsters");
  assert.equal(
    spellPackAfterOff.index.get(buildVirtualEntryId("spell|xphb|fireball"))?.img,
    "icons/magic/fire/projectile-fireball-smoke-strong-orange.webp",
  );
  assert.equal(
    spellPackAfterOff.index.get(buildVirtualEntryId("spell|hgtmh|unshakeable"))?.img,
    "icons/magic/defensive/shield-barrier-glowing-triangle-blue.webp",
  );
  assert.equal(
    monsterPackAfterOff.index.get(buildVirtualEntryId("monster|fm|goblin monarch"))?.img,
    "icons/svg/mystery-man.svg",
  );
});

test("importer.invalidateCache refreshes pack descriptors and snapshot source/entity caches on demand", async () => {
  let packVersion = 1;
  let snapshotSourceVersion = 1;
  let packIndexCalls = 0;
  let sourceCatalogCalls = 0;

  const packV1 = [{ _id: "fb0001", name: "Fireball", type: "spell", img: "icons/v1.webp", system: { level: 3 } }];
  const packV2 = [{ _id: "fb0001", name: "Fireball", type: "spell", img: "icons/v2.webp", system: { level: 3 } }];
  const fakePack = {
    collection: "world.custom-spells",
    documentName: "Item",
    metadata: { label: "Custom Spells", packageName: "world" },
    async getIndex() {
      packIndexCalls += 1;
      const rows = packVersion === 1 ? packV1 : packV2;
      return new Map(rows.map(r => [r._id, r]));
    },
    async getDocument(id) {
      const rows = packVersion === 1 ? packV1 : packV2;
      return rows.find(r => r._id === id) ?? null;
    },
  };

  const spellRecord = {
    identity: {
      key: "spell|phb|fireball",
      prop: "spell",
      source: "PHB",
      rulesEdition: "2014",
      englishName: "Fireball",
      chineseName: "火球术",
      library: "official",
    },
    pairingStatus: "bilingual",
    english: {
      name: "Fireball",
      source: "PHB",
      level: 3,
      school: "V",
      time: [{ number: 1, unit: "action" }],
      range: { type: "point", distance: { type: "feet", amount: 150 } },
      duration: [{ type: "instant" }],
      entries: ["Deals {@damage 8d6} fire damage."],
      savingThrow: ["dexterity"],
    },
    chinese: { name: "火球术", source: "PHB", level: 3, school: "V", entries: ["造成8d6火焰伤害。"] },
  };

  const importer = createSpellImporter({
    snapshotClient: {
      clearCache() {},
      async fetchRegistry() { return { ok: true, registry: { activeSnapshotId: "snap-inv", snapshots: [] } }; },
      async fetchManifest() {
        return {
          schemaVersion: 1,
          id: "snap-inv",
          createdAt: "2026-12-03T00:00:00.000Z",
          entityTypes: ["spell"],
          contentHash: "c".repeat(64),
          sources: { english: { kind: "none" }, chinese: { kind: "local" } },
          counts: { total: 1, bilingual: 1, enOnly: 0, zhOnly: 0, conflicts: 0, withSideData: 0 },
          recipeIndexCount: 0,
        };
      },
      async fetchSourceCatalog() {
        sourceCatalogCalls += 1;
        return snapshotSourceVersion === 1
          ? [{ source: "PHB", abbreviation: "PHB", chineseName: "PHB", englishName: "Player's Handbook", library: "official" }]
          : [{ source: "PHB", abbreviation: "PHB", chineseName: "玩家手册", englishName: "Player's Handbook", library: "official" }];
      },
      async fetchSpellIndex() {
        return [{
          key: spellRecord.identity.key,
          bucket: "00",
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
        }];
      },
      async fetchSpellRecord() {
        return spellRecord;
      },
      async fetchMonsterIndex() { return []; },
    },
    getSettings: () => ({
      activeSnapshotId: "snap-inv",
      snapshotStorePath: "neptunium-snapshots",
      defaultNameMode: "zh",
      defaultDescriptionLanguage: "zh",
      localMechanicsReuseMode: "off",
      reuseLocalVisuals: true,
      allowPlayerBrowse: true,
      globalSearchEntities: "all",
      globalSearchLibraries: "all",
    }),
    getPacks: () => new Map([[fakePack.collection, fakePack]]),
  });

  const first = await importer.prepareSpellDocument(spellRecord);
  assert.equal(first.document.img, "icons/v1.webp");
  assert.equal(packIndexCalls, 1);
  assert.equal(sourceCatalogCalls, 1);

  // Cached hit keeps v1 even after pack/snapshot source updates
  packVersion = 2;
  snapshotSourceVersion = 2;
  const cachedRes = await importer.prepareSpellDocument(spellRecord);
  assert.equal(cachedRes.document.img, "icons/v1.webp");
  assert.equal(packIndexCalls, 1);
  assert.equal(sourceCatalogCalls, 1);

  // Targeted packId invalidation refreshes pack descriptors without clearing snapshot caches
  importer.invalidateCache({ packId: "world.custom-spells" });
  const afterPackInv = await importer.prepareSpellDocument(spellRecord);
  assert.equal(afterPackInv.document.img, "icons/v2.webp");
  assert.equal(packIndexCalls, 2);
  assert.equal(sourceCatalogCalls, 1);

  // Snapshot invalidation clears cached source catalog cleanly
  importer.invalidateCache({ snapshots: true });
  await importer.prepareSpellDocument(spellRecord);
  assert.equal(sourceCatalogCalls, 2);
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
