import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import {
  classifyCompendiumPack,
  normalizeReuseSettings,
  validateHotPackMechanismCandidate,
} from "../module/scripts/domain/source-tier.mjs";
import { createCprMedkitBridge } from "../module/scripts/runtime/cpr-medkit-bridge.mjs";
import { buildDeliverySummary } from "../module/scripts/runtime/delivery-summary.mjs";
import { createSpellImporter } from "../module/scripts/runtime/importer.mjs";
import { findAll, hasClass, installDomStubs } from "./helpers/dom-stub.mjs";
import { root } from "../tools/workspace.mjs";

const EN = JSON.parse(readFileSync(new URL("../module/lang/en.json", import.meta.url), "utf8"));

test("classifyCompendiumPack separates all 5 pack roles cleanly", () => {
  const officialBook = classifyCompendiumPack({
    collection: "dnd-players-handbook.spells",
    documentName: "Item",
    metadata: { label: "PHB Spells", packageName: "dnd-players-handbook" },
  });
  assert.equal(officialBook.role, "official-book");
  assert.equal(officialBook.officialEdition, "2024");

  const inferredDndBook = classifyCompendiumPack({
    collection: "dnd-monster-manual.actors",
    documentName: "Actor",
    metadata: {
      label: "Monster Manual",
      packageName: "dnd-monster-manual",
      packageType: "module",
      flags: { dnd5e: { sourceBook: "XMM", rules: "2024" } },
    },
  });
  assert.equal(inferredDndBook.role, "official-book");
  assert.equal(inferredDndBook.officialEdition, "2024");

  const officialSrd = classifyCompendiumPack({
    collection: "dnd5e.spells24",
    documentName: "Item",
    metadata: { label: "SRD 2024 Spells", packageName: "dnd5e" },
  });
  assert.equal(officialSrd.role, "official-srd");
  assert.equal(officialSrd.officialEdition, "2024");

  const publisherHot = classifyCompendiumPack({
    collection: "helianas-guide.spells",
    documentName: "Item",
    metadata: { label: "Heliana Spells", packageName: "helianas-guide" },
  });
  assert.equal(publisherHot.role, "hot-pack");
  assert.equal(publisherHot.subRole, "publisher-pack");

  const communityHot = classifyCompendiumPack({
    collection: "512-library.spells",
    documentName: "Item",
    metadata: { label: "512 Library Spells", packageName: "512-library" },
  });
  assert.equal(communityHot.role, "hot-pack");
  assert.equal(communityHot.subRole, "community-pack");

  for (const modId of [
    "chris-premades",
    "gambits-premades",
    "midi-item-showcase-community",
    "automated-crafted-creations",
  ]) {
    const ext = classifyCompendiumPack({
      collection: `${modId}.spells`,
      documentName: "Item",
      metadata: { packageName: modId },
    });
    assert.equal(ext.role, "external-automation", `Expected ${modId} to stay external-automation`);
  }

  const virtual = classifyCompendiumPack({
    collection: "neptunium.spells",
    documentName: "Item",
    metadata: { packageName: "neptunium" },
  });
  assert.equal(virtual.role, "virtual-self");
});

test("normalizeReuseSettings maps explicit new settings and all 4 legacy combinations", () => {
  assert.deepEqual(normalizeReuseSettings({}), {
    localMechanicsReuseMode: "all",
    reuseLocalVisuals: true,
    allowOfficialMechanics: true,
    allowHotPackMechanics: true,
  });

  assert.deepEqual(normalizeReuseSettings({ localMechanicsReuseMode: "official-only", reuseLocalVisuals: false }), {
    localMechanicsReuseMode: "official-only",
    reuseLocalVisuals: false,
    allowOfficialMechanics: true,
    allowHotPackMechanics: false,
  });

  assert.deepEqual(normalizeReuseSettings({ localMechanicsReuseMode: "off", reuseLocalVisuals: true }), {
    localMechanicsReuseMode: "off",
    reuseLocalVisuals: true,
    allowOfficialMechanics: false,
    allowHotPackMechanics: false,
  });

  assert.deepEqual(normalizeReuseSettings({ reuseOfficialSrd: true, reuseInstalledPackIcons: true }), {
    localMechanicsReuseMode: "all",
    reuseLocalVisuals: true,
    allowOfficialMechanics: true,
    allowHotPackMechanics: true,
  });

  assert.deepEqual(normalizeReuseSettings({ reuseOfficialSrd: true, reuseInstalledPackIcons: false }), {
    localMechanicsReuseMode: "official-only",
    reuseLocalVisuals: false,
    allowOfficialMechanics: true,
    allowHotPackMechanics: false,
  });

  assert.deepEqual(normalizeReuseSettings({ reuseOfficialSrd: false, reuseInstalledPackIcons: true }), {
    localMechanicsReuseMode: "off",
    reuseLocalVisuals: true,
    allowOfficialMechanics: false,
    allowHotPackMechanics: false,
  });

  assert.deepEqual(normalizeReuseSettings({ reuseOfficialSrd: false, reuseInstalledPackIcons: false }), {
    localMechanicsReuseMode: "off",
    reuseLocalVisuals: false,
    allowOfficialMechanics: false,
    allowHotPackMechanics: false,
  });
});

test("validateHotPackMechanismCandidate enforces dnd5e 5.3 structural safety gate", () => {
  const spell24Valid = {
    system: {
      source: { rules: "2024" },
      activities: { act001: { _id: "act001", type: "attack" } },
    },
    effects: [],
    flags: {},
  };

  assert.deepEqual(
    validateHotPackMechanismCandidate({
      candidateDoc: spell24Valid,
      convertedDoc: { system: { activities: { conv01: { type: "attack" } } } },
      entityType: "spell",
      matchTier: "strict-identity",
      candidateEdition: "2024",
      snapshotEdition: "2024",
      snapshotLibrary: "third-party",
    }),
    { eligible: true, reason: null },
  );

  assert.deepEqual(
    validateHotPackMechanismCandidate({
      candidateDoc: {
        system: { activities: { act001: { _id: "act001", type: "utility" } } },
        effects: [],
      },
      convertedDoc: null,
      entityType: "feat",
      matchTier: "strict-identity",
      candidateEdition: "2014",
      snapshotEdition: "2014",
      snapshotLibrary: "third-party",
    }),
    { eligible: true, reason: null },
  );

  assert.deepEqual(
    validateHotPackMechanismCandidate({
      candidateDoc: {
        system: { advancement: [{ _id: "adv001", type: "ItemGrant" }] },
        effects: [],
      },
      convertedDoc: null,
      entityType: "class",
      matchTier: "strict-identity",
      candidateEdition: "2024",
      snapshotEdition: "2024",
      snapshotLibrary: "official",
    }),
    { eligible: true, reason: null },
  );

  assert.equal(
    validateHotPackMechanismCandidate({
      candidateDoc: spell24Valid,
      convertedDoc: null,
      entityType: "spell",
      matchTier: "visual-sibling",
      candidateEdition: "2024",
      snapshotEdition: "2024",
      snapshotLibrary: "third-party",
    }).reason,
    "tier-visual-only",
  );

  assert.equal(
    validateHotPackMechanismCandidate({
      candidateDoc: spell24Valid,
      convertedDoc: null,
      entityType: "spell",
      matchTier: "strict-identity",
      candidateEdition: "2024",
      snapshotEdition: "2014",
      snapshotLibrary: "third-party",
    }).reason,
    "edition-mismatch",
  );

  assert.equal(
    validateHotPackMechanismCandidate({
      candidateDoc: { system: { activities: { act001: { _id: "act001", type: "attack" } } }, effects: [] },
      convertedDoc: null,
      entityType: "spell",
      matchTier: "strict-identity",
      candidateEdition: "unknown",
      snapshotEdition: "2014",
      snapshotLibrary: "official",
      hasExplicitPeer: false,
    }).reason,
    "edition-unknown-for-official",
  );

  assert.equal(
    validateHotPackMechanismCandidate({
      candidateDoc: {
        ...spell24Valid,
        flags: { "gambits-premades": { version: "2.0" } },
      },
      convertedDoc: null,
      entityType: "spell",
      matchTier: "strict-identity",
      candidateEdition: "2024",
      snapshotEdition: "2024",
      snapshotLibrary: "third-party",
    }).reason,
    "foreign-automation-flags",
  );

  assert.equal(
    validateHotPackMechanismCandidate({
      candidateDoc: {
        ...spell24Valid,
        flags: { "midi-qol": { onUseMacroName: "ItemMacro.foo" } },
      },
      convertedDoc: null,
      entityType: "spell",
      matchTier: "strict-identity",
      candidateEdition: "2024",
      snapshotEdition: "2024",
      snapshotLibrary: "third-party",
    }).reason,
    "foreign-automation-flags",
  );

  assert.equal(
    validateHotPackMechanismCandidate({
      candidateDoc: { system: { actionType: "msak", save: { ability: "dex" } }, effects: [] },
      convertedDoc: null,
      entityType: "spell",
      matchTier: "strict-identity",
      candidateEdition: "2024",
      snapshotEdition: "2024",
      snapshotLibrary: "third-party",
    }).reason,
    "legacy-3x-shell",
  );

  assert.equal(
    validateHotPackMechanismCandidate({
      candidateDoc: { system: { activities: [{ type: "" }] }, effects: [] },
      convertedDoc: null,
      entityType: "spell",
      matchTier: "strict-identity",
      candidateEdition: "2024",
      snapshotEdition: "2024",
      snapshotLibrary: "third-party",
    }).reason,
    "invalid-activities",
  );

  assert.equal(
    validateHotPackMechanismCandidate({
      candidateDoc: { system: { activities: {} }, effects: [] },
      convertedDoc: { system: { activities: { conv01: { type: "attack" } } } },
      entityType: "spell",
      matchTier: "strict-identity",
      candidateEdition: "2024",
      snapshotEdition: "2024",
      snapshotLibrary: "third-party",
    }).reason,
    "empty-mechanics",
  );

  assert.equal(
    validateHotPackMechanismCandidate({
      candidateDoc: { system: { advancement: [] }, effects: [] },
      convertedDoc: null,
      entityType: "background",
      matchTier: "strict-identity",
      candidateEdition: "2024",
      snapshotEdition: "2024",
      snapshotLibrary: "third-party",
    }).reason,
    "empty-advancement",
  );
});

test("entry-catalog & importer enforce P0->P5 precedence, 5.3 gate, external isolation, Cold Fish read-only discovery, and orthogonal toggles", async () => {
  let settings = {
    activeSnapshotId: "snap-unified",
    snapshotStorePath: "neptunium-snapshots",
    defaultNameMode: "zh",
    defaultDescriptionLanguage: "zh",
    localMechanicsReuseMode: "all",
    reuseLocalVisuals: true,
  };
  let thumbFetches = 0;
  let coldGetEntryCalls = 0;

  const packs = [
    {
      collection: "dnd-players-handbook.spells",
      documentName: "Item",
      metadata: { label: "Player's Handbook", packageName: "dnd-players-handbook" },
      async getIndex() {
        return new Map([
          [
            "xphbFireballBook0",
            {
              _id: "xphbFireballBook0",
              uuid: "Compendium.dnd-players-handbook.spells.Item.xphbFireballBook0",
              name: "Fireball",
              type: "spell",
              img: "modules/dnd-players-handbook/assets/fireball-book.webp",
              system: { level: 3, source: { book: "XPHB", rules: "2024" } },
            },
          ],
        ]);
      },
      async getDocument() {
        return {
          uuid: "Compendium.dnd-players-handbook.spells.Item.xphbFireballBook0",
          name: "Fireball",
          img: "modules/dnd-players-handbook/assets/fireball-book.webp",
          system: {
            activities: { bookSave001: { _id: "bookSave001", type: "save", name: "PHB Fireball Save" } },
          },
          effects: [],
        };
      },
    },
    {
      collection: "dnd5e.spells24",
      documentName: "Item",
      metadata: { label: "D&D 2024 SRD Spells", packageName: "dnd5e" },
      async getIndex() {
        return new Map([
          [
            "srd24Fireball001",
            {
              _id: "srd24Fireball001",
              uuid: "Compendium.dnd5e.spells24.Item.srd24Fireball001",
              name: "Fireball",
              type: "spell",
              img: "icons/magic/fire/explosion-fireball-large-red-orange.webp",
              system: { level: 3, source: { book: "XPHB", rules: "2024" } },
            },
          ],
        ]);
      },
      async getDocument() {
        return {
          uuid: "Compendium.dnd5e.spells24.Item.srd24Fireball001",
          name: "Fireball",
          img: "icons/magic/fire/explosion-fireball-large-red-orange.webp",
          system: {
            activities: { srd24Save001: { _id: "srd24Save001", type: "save", name: "SRD Fireball Save" } },
          },
          effects: [],
        };
      },
    },
    {
      collection: "chris-premades.CPRSpells2024",
      documentName: "Item",
      metadata: { label: "CPR Spells 2024", packageName: "chris-premades" },
      async getIndex() {
        throw new Error("External automation packs must never be indexed by EntryCatalog");
      },
    },
    {
      collection: "grim-hollow.spells",
      documentName: "Item",
      metadata: { label: "Grim Hollow Spells", packageName: "grim-hollow" },
      async getIndex() {
        return new Map([
          [
            "ghValidBolt0001",
            {
              _id: "ghValidBolt0001",
              uuid: "Compendium.grim-hollow.spells.Item.ghValidBolt0001",
              name: "Crimson Bolt",
              type: "spell",
              img: "modules/grim-hollow/assets/crimson-bolt.webp",
              system: { level: 1, source: { custom: "GHPG", rules: "2014" } },
            },
          ],
          [
            "ghLegacyRay0001",
            {
              _id: "ghLegacyRay0001",
              uuid: "Compendium.grim-hollow.spells.Item.ghLegacyRay0001",
              name: "Blighted Ray",
              type: "spell",
              img: "modules/grim-hollow/assets/blighted-ray.webp",
              system: { level: 1, source: { custom: "GHPG", rules: "2014" } },
            },
          ],
        ]);
      },
      async getDocument(id) {
        if (id === "ghValidBolt0001") {
          return {
            uuid: "Compendium.grim-hollow.spells.Item.ghValidBolt0001",
            name: "Crimson Bolt",
            img: "modules/grim-hollow/assets/crimson-bolt.webp",
            system: {
              source: { rules: "2014" },
              activities: { ghBoltAct01: { _id: "ghBoltAct01", type: "attack", name: "Crimson Attack" } },
            },
            effects: [],
          };
        }
        return {
          uuid: "Compendium.grim-hollow.spells.Item.ghLegacyRay0001",
          name: "Blighted Ray",
          img: "modules/grim-hollow/assets/blighted-ray.webp",
          system: {
            source: { rules: "2014" },
            actionType: "rsak",
            damage: { parts: [["2d6", "necrotic"]] },
          },
          effects: [],
        };
      },
    },
    {
      collection: "dnd5e.monsters",
      documentName: "Actor",
      metadata: { label: "SRD 2014 Monsters", packageName: "dnd5e" },
      async getIndex() {
        return new Map([
          [
            "srdGoblin00001",
            {
              _id: "srdGoblin00001",
              uuid: "Compendium.dnd5e.monsters.Actor.srdGoblin00001",
              name: "Goblin",
              type: "npc",
              img: "tokens/humanoid/goblin-official.webp",
              system: { details: { cr: 0.25 }, source: { book: "MM", rules: "2014" } },
            },
          ],
        ]);
      },
      async getDocument() {
        return {
          uuid: "Compendium.dnd5e.monsters.Actor.srdGoblin00001",
          name: "Goblin",
          img: "tokens/humanoid/goblin-official.webp",
          prototypeToken: { texture: { src: "tokens/humanoid/goblin-token.webp" } },
          system: { attributes: { hp: { max: 999 } } },
          items: [{ name: "Scimitar", img: "icons/weapons/swords/scimitar.webp" }],
        };
      },
    },
  ];

  const coldFishApi = {
    getStatus: () => ({ activeSnapshotId: "cf-1", ready: true }),
    getManifest: async () => ({
      packs: [{ collection: "my-brew.cold-spells", label: "My Brew Vault", sourceBook: "BREW" }],
    }),
    searchCatalog: async ({ text }) => {
      if (String(text).toLowerCase().includes("frost")) {
        return {
          entries: [
            {
              uuid: "Compendium.my-brew.cold-spells.Item.cfFrost0001",
              collection: "my-brew.cold-spells",
              id: "cfFrost0001",
              documentType: "Item",
              name: "极寒脉冲",
              originalName: "Frost Pulse",
              img: "modules/my-brew/assets/frost-pulse.webp",
              meta: { subType: "spell", level: 2, source: { custom: "BREW" } },
            },
          ],
        };
      }
      return { entries: [] };
    },
    getCatalogEntry: async () => {
      coldGetEntryCalls += 1;
      throw new Error("EntryCatalog must never read Cold Fish shard payloads");
    },
  };

  const importer = createSpellImporter({
    snapshotClient: /** @type {any} */ ({ async fetchSourceCatalog() { return []; } }),
    getSettings: () => settings,
    getPacks: () => packs,
    getColdFishApi: () => coldFishApi,
    fetchThumbMap: async () => {
      thumbFetches += 1;
      return {
        "modules/grim-hollow/assets/crimson-bolt.webp": "modules/512-zh-fix/thumbs/crimson-bolt.webp",
        "modules/my-brew/assets/frost-pulse.webp": "modules/512-zh-fix/thumbs/frost-pulse.webp",
      };
    },
  });

  const fireball24 = {
    identity: {
      key: "spell|xphb|fireball",
      prop: "spell",
      source: "XPHB",
      rulesEdition: "2024",
      englishName: "Fireball",
      chineseName: "火球术",
      library: "official",
    },
    pairingStatus: "bilingual",
    english: {
      name: "Fireball",
      source: "XPHB",
      level: 3,
      school: "V",
      time: [{ number: 1, unit: "action" }],
      range: { type: "point", distance: { type: "feet", amount: 150 } },
      components: { v: true, s: true },
      duration: [{ type: "instant" }],
      entries: ["Deals {@damage 8d6} fire damage."],
    },
    chinese: { name: "火球术", ENG_name: "Fireball", source: "XPHB", entries: ["造成 8d6 火焰伤害。"] },
    sideData: null,
    auditNotes: [],
  };

  // 1. P2 Official Paid Book beats Official SRD and sets sourcePackId / sourcePackLabel
  const fbBook = await importer.prepareSpellDocument(fireball24);
  assert.equal(fbBook.document.flags.neptunium.automationSource, "official-book");
  assert.equal(fbBook.document.flags.neptunium.sourcePackId, "dnd-players-handbook.spells");
  assert.equal(fbBook.document.flags.neptunium.sourcePackLabel, "Player's Handbook");
  assert.ok(Object.hasOwn(fbBook.document.system.activities, "bookSave001"));
  assert.equal(fbBook.delivery.visualSource.kind, "official-book");

  // 2. P0 errata recipe overrides P2 official book while keeping P2 visual
  const fbRecipe = await importer.prepareSpellDocument(fireball24, {
    extraRecipes: [
      {
        id: "spell.xphb.fireball.test-override",
        match: { prop: "spell", source: "XPHB", englishName: "Fireball" },
        priority: "errata",
        overrideSrd: true,
        template: "smite",
        params: { label: { en: "Custom Fireball", zh: "自定义火球" }, damage: [{ formula: "10d6", type: "fire" }] },
      },
    ],
  });
  assert.equal(fbRecipe.document.flags.neptunium.automationSource, "recipe");
  assert.equal(fbRecipe.document.img, "modules/dnd-players-handbook/assets/fireball-book.webp");
  assert.equal(fbRecipe.delivery.recipeId, "spell.xphb.fireball.test-override");

  // 3. P3 5.3 valid hot-pack reuses mechanics + thumb-rewritten visual and records installed-pack provenance
  const boltRec = {
    identity: {
      key: "spell|ghpg|crimson bolt",
      prop: "spell",
      source: "GHPG",
      rulesEdition: "2014",
      englishName: "Crimson Bolt",
      chineseName: "猩红矢",
      library: "third-party",
    },
    pairingStatus: "bilingual",
    english: {
      name: "Crimson Bolt",
      source: "GHPG",
      level: 1,
      school: "V",
      time: [{ number: 1, unit: "action" }],
      range: { type: "point", distance: { type: "feet", amount: 90 } },
      components: { v: true },
      duration: [{ type: "instant" }],
      entries: ["Make a ranged spell attack dealing {@damage 2d10} piercing damage."],
    },
    chinese: { name: "猩红矢", ENG_name: "Crimson Bolt", source: "GHPG", entries: ["远程法术攻击。"] },
    sideData: null,
    auditNotes: [],
  };
  const boltHot = await importer.prepareSpellDocument(boltRec);
  assert.equal(boltHot.srdReused, true);
  assert.equal(boltHot.document.flags.neptunium.automationSource, "installed-pack");
  assert.equal(boltHot.document.flags.neptunium.sourcePackId, "grim-hollow.spells");
  assert.equal(boltHot.document.flags.neptunium.sourcePackLabel, "Grim Hollow Spells");
  assert.ok(Object.hasOwn(boltHot.document.system.activities, "ghBoltAct01"));
  assert.equal(boltHot.document.img, "modules/512-zh-fix/thumbs/crimson-bolt.webp");
  assert.equal(boltHot.delivery.visualSource.kind, "thumb-map");

  // 4. Switching localMechanicsReuseMode -> "official-only" blocks heuristic P3 mechanics while still reusing visuals
  settings.localMechanicsReuseMode = "official-only";
  const boltVisOnly = await importer.prepareSpellDocument(boltRec);
  assert.equal(boltVisOnly.srdReused, false);
  assert.equal(boltVisOnly.document.flags.neptunium.automationSource, "english-structured");
  assert.equal(boltVisOnly.document.img, "modules/512-zh-fix/thumbs/crimson-bolt.webp");

  // 5. Rejected legacy 3.x hot-pack under "all" records hotPackRejectedReason and falls back to native + visual
  settings.localMechanicsReuseMode = "all";
  const blightedRec = {
    ...boltRec,
    identity: {
      ...boltRec.identity,
      key: "spell|ghpg|blighted ray",
      englishName: "Blighted Ray",
      chineseName: "枯萎射线",
    },
    english: { ...boltRec.english, name: "Blighted Ray" },
    chinese: { ...boltRec.chinese, name: "枯萎射线", ENG_name: "Blighted Ray" },
  };
  const blighted = await importer.prepareSpellDocument(blightedRec);
  assert.equal(blighted.srdReused, false);
  assert.equal(blighted.delivery.hotPackRejectedReason, "legacy-3x-shell");
  assert.equal(blighted.document.flags.neptunium.automationSource, "english-structured");
  assert.equal(blighted.document.img, "modules/grim-hollow/assets/blighted-ray.webp");

  // 6. Cold Fish read-only discovery enriches coldVaultMatch & visual fallback without touching shards
  const frostRec = {
    identity: {
      key: "spell|brew|frost pulse",
      prop: "spell",
      source: "BREW",
      rulesEdition: "2014",
      englishName: "Frost Pulse",
      chineseName: "极寒脉冲",
      library: "third-party",
    },
    pairingStatus: "bilingual",
    english: {
      name: "Frost Pulse",
      source: "BREW",
      level: 2,
      school: "V",
      time: [{ number: 1, unit: "action" }],
      range: { type: "point", distance: { type: "feet", amount: 60 } },
      components: { v: true },
      duration: [{ type: "instant" }],
      entries: ["Deals {@damage 3d8} cold damage."],
    },
    chinese: { name: "极寒脉冲", ENG_name: "Frost Pulse", source: "BREW", entries: ["造成 3d8 冷冻伤害。"] },
    sideData: null,
    auditNotes: [],
  };
  const frost = await importer.prepareSpellDocument(frostRec);
  assert.equal(frost.correspondence.coldVaultMatch?.uuid, "Compendium.my-brew.cold-spells.Item.cfFrost0001");
  assert.equal(frost.correspondence.coldVaultMatch?.packLabel, "My Brew Vault");
  assert.equal(frost.document.img, "modules/512-zh-fix/thumbs/frost-pulse.webp");
  assert.equal(frost.delivery.visualSource.kind, "cold-vault");
  assert.equal(coldGetEntryCalls, 0);

  // 7. Orthogonal "off" + reuseLocalVisuals: false disables all pack visuals & thumbMap fetches
  settings.localMechanicsReuseMode = "off";
  settings.reuseLocalVisuals = false;
  const fetchesBefore = thumbFetches;
  const fbOff = await importer.prepareSpellDocument(fireball24);
  assert.equal(thumbFetches, fetchesBefore);
  assert.equal(fbOff.srdReused, false);
  assert.equal(fbOff.document.flags.neptunium.automationSource, "english-structured");
  assert.notEqual(fbOff.document.img, "modules/dnd-players-handbook/assets/fireball-book.webp");

  // 8. Monsters preserve bilingual statblock/action synthesis even with official pack installed
  settings.localMechanicsReuseMode = "all";
  settings.reuseLocalVisuals = true;
  const goblin = await importer.prepareMonsterDocument({
    identity: {
      key: "monster|mm|en:goblin",
      prop: "monster",
      source: "MM",
      rulesEdition: "2014",
      englishName: "Goblin",
      chineseName: "地精",
      library: "official",
    },
    pairingStatus: "bilingual",
    english: {
      name: "Goblin",
      source: "MM",
      cr: "1/4",
      ac: [15],
      hp: { average: 7, formula: "2d6" },
      action: [{ name: "Scimitar", entries: ["{@atk mw} {@hit 4} to hit, {@damage 1d6 + 2} slashing damage."] }],
    },
    chinese: {
      name: "地精",
      ENG_name: "Goblin",
      source: "MM",
      action: [{ name: "弯刀", entries: ["近战武器攻击：+4 命中，1d6+2 挥砍伤害。"] }],
    },
    legendaryGroup: null,
    sideData: null,
    auditNotes: [],
  });
  assert.equal(goblin.document.flags.neptunium.automationSource, "english-structured");
  assert.equal(goblin.document.system.attributes.hp.max, 7);
  assert.equal(goblin.document.img, "tokens/humanoid/goblin-official.webp");
  assert.equal(goblin.document.prototypeToken.texture.src, "tokens/humanoid/goblin-token.webp");
  assert.equal(goblin.document.items[0].img, "icons/weapons/swords/scimitar.webp");
});

test("cpr-medkit-bridge reports isolatedOtherEdition and resolveNeptuniumCandidate avoids recursive probing", async () => {
  const probeCalls = [];
  const settings = {
    localMechanicsReuseMode: "all",
    reuseLocalVisuals: true,
    preferExternalAutomationOnImport: "player-and-standalone",
    medkitProviderScope: "recipes-only",
    medkitPriority: 100,
    defaultNameMode: "zh",
    defaultDescriptionLanguage: "zh",
  };
  const importer = {
    async resolveActiveContext() {
      return { snapshotId: "s1", storePath: "neptunium-snapshots" };
    },
    async loadRecordForKey() {
      return {
        record: {
          identity: {
            key: "spell|xge|ceremony",
            prop: "spell",
            source: "XGE",
            rulesEdition: "2014",
            englishName: "Ceremony",
            chineseName: "仪式术",
          },
        },
        snapshotId: "s1",
      };
    },
    async prepareSpellDocument(_rec, opts = {}) {
      probeCalls.push(Boolean(opts.skipExternalProbe));
      return {
        document: {
          name: "仪式术",
          type: "spell",
          img: "icons/ceremony.webp",
          system: {},
          effects: [],
          flags: {
            neptunium: {
              schemaVersion: 1,
              key: "spell|xge|ceremony",
              prop: "spell",
              source: "XGE",
              rulesEdition: "2014",
              library: "official",
              pairingStatus: "bilingual",
              englishName: "Ceremony",
              chineseName: "仪式术",
              conversionHash: "h1",
              textLanguage: "zh",
              automationSource: "recipe",
              recipeId: "spell.xge.ceremony",
              recipeOrigin: "builtin",
              degraded: false,
              degradationReasons: [],
            },
          },
        },
        warnings: [],
        degraded: false,
        srdReused: false,
        srdSourceUuid: null,
      };
    },
    async inspectSnapshotRecipeHint() {
      return {
        indexTracksRecipes: true,
        snapshotHasAnyRecipes: true,
        indexEntry: { key: "spell|xge|ceremony", hasRecipe: true },
      };
    },
  };

  const cprGlobal = {
    utils: {
      compendiumUtils: {
        async getAllAutomations(_item, opts = {}) {
          if (opts.rules === "legacy") {
            return [{ source: "gambits-premades", version: "2.1.0", priority: 20, document: {} }];
          }
          return [];
        },
      },
      itemUtils: {
        async isUpToDate() { return -1; },
      },
    },
  };

  const bridge = createCprMedkitBridge({
    importer: /** @type {any} */ (importer),
    getSettings: () => settings,
    getCprGlobal: () => cprGlobal,
    isCprModuleActive: () => true,
    isSelfModuleActive: () => true,
  });

  assert.equal(bridge.install(), true);
  try {
    const spell24 = {
      name: "仪式术",
      type: "spell",
      documentName: "Item",
      system: { source: { book: "XPHB", rules: "2024" } },
      flags: {
        neptunium: {
          key: "spell|xphb|ceremony",
          prop: "spell",
          source: "XPHB",
          rulesEdition: "2024",
          englishName: "Ceremony",
        },
      },
    };
    const summary = await bridge.probeExternalAutomations(spell24);
    assert.deepEqual(summary, {
      available: false,
      preferredSource: null,
      sources: [],
      edition: "2024",
      isolatedOtherEdition: {
        edition: "2014",
        sources: ["gambits-premades"],
      },
    });

    await cprGlobal.utils.compendiumUtils.getAllAutomations(
      {
        name: "仪式术",
        type: "spell",
        documentName: "Item",
        system: { source: { book: "XGE", rules: "2014" } },
        flags: {
          neptunium: {
            schemaVersion: 1,
            key: "spell|xge|ceremony",
            prop: "spell",
            source: "XGE",
            rulesEdition: "2014",
            englishName: "Ceremony",
          },
        },
      },
      { rules: "legacy" },
    );
    assert.ok(probeCalls.length > 0 && probeCalls.every(Boolean), "Medkit resolution must pass skipExternalProbe: true");
  } finally {
    bridge.stop();
  }
});

test("migrateLegacyReuseSettingsIfNeeded migrates GM world settings once and fails soft", async () => {
  const prevHooks = globalThis.Hooks;
  globalThis.Hooks = /** @type {any} */ ({
    on() { return 1; },
    once() { return 1; },
    off() {},
    callAll() { return true; },
  });

  try {
    const main = await import(`${pathToFileURL(join(root, "module/scripts/main.mjs")).href}?mig=${Date.now()}`);
    const written = new Map();
    const mockSettings = {
      get: (_ns, k) => written.get(k),
      set: async (_ns, k, v) => { written.set(k, v); },
      storage: {
        get: () => [
          { key: "neptunium.reuseOfficialSrd", value: "true" },
          { key: "neptunium.reuseInstalledPackIcons", value: false },
        ],
      },
    };

    const nonGm = await main.migrateLegacyReuseSettingsIfNeeded({ settings: mockSettings, isGM: false });
    assert.deepEqual(nonGm, { migrated: false });
    assert.equal(written.size, 0);

    const gmRes = await main.migrateLegacyReuseSettingsIfNeeded({ settings: mockSettings, isGM: true });
    assert.deepEqual(gmRes, {
      migrated: true,
      localMechanicsReuseMode: "official-only",
      reuseLocalVisuals: false,
    });
    assert.equal(written.get("localMechanicsReuseMode"), "official-only");
    assert.equal(written.get("reuseLocalVisuals"), false);
    assert.equal(written.get("reuseSettingsMigratedV2"), true);

    // Second run is a clean no-op
    written.set("localMechanicsReuseMode", "all");
    const secondRun = await main.migrateLegacyReuseSettingsIfNeeded({ settings: mockSettings, isGM: true });
    assert.deepEqual(secondRun, { migrated: false });
    assert.equal(written.get("localMechanicsReuseMode"), "all");

    // Failing settings.set fails soft without throwing
    const throwingRes = await main.migrateLegacyReuseSettingsIfNeeded({
      isGM: true,
      settings: {
        get: () => false,
        set: async () => { throw new Error("read-only"); },
        storage: { get: () => [{ key: "neptunium.reuseOfficialSrd", value: false }] },
      },
    });
    assert.deepEqual(throwingRes, { migrated: false });
  } finally {
    globalThis.Hooks = prevHooks;
  }
});

test("buildDeliverySummary renders handover + base, isolated edition, hot-pack rejection, and Cold Fish preview trigger", async () => {
  const restore = installDomStubs();
  try {
    const el = (tag, text, cls) => {
      const node = globalThis.document.createElement(tag);
      if (cls) node.className = cls;
      if (text != null) node.textContent = text;
      return node;
    };
    const t = suffix => EN[`NEPTUNIUM.${suffix}`] ?? suffix;
    const tf = (suffix, data = {}) =>
      t(suffix).replace(/\{(\w+)\}/g, (_m, k) => (k in data ? String(data[k]) : _m));
    const pairingLabel = status => t(`Pairing.${status}`);

    const clickedUuids = [];
    const handedOverBox = buildDeliverySummary({
      el,
      t,
      tf,
      pairingLabel,
      pairingStatus: "bilingual",
      automationSource: "official-book",
      delivery: {
        mechanicsSource: "official-book",
        mechanicsPackId: "dnd-players-handbook.spells",
        mechanicsPackLabel: "Player's Handbook",
        mechanicsUuid: "Compendium.dnd-players-handbook.spells.Item.1",
        recipeId: null,
        recipeOrigin: null,
        visualSource: { kind: "thumb-map", packId: "gh.spells", packLabel: "Grim Hollow", img: "thumbs/a.webp" },
        externalAutomation: { available: true, preferredSource: "chris-premades", sources: ["chris-premades"] },
        coldVaultMatch: {
          uuid: "Compendium.my-brew.cold.Item.cf01",
          collection: "my-brew.cold",
          moduleId: "my-brew",
          packLabel: "My Brew",
          name: "Custom",
          originalName: "Custom",
          img: null,
          tier: "strict-identity",
          rulesEdition: "2024",
        },
        existingWorldUuid: "Item.world01",
        hotPackRejectedReason: "legacy-3x-shell",
      },
      externalAutomation: { available: true, preferredSource: "chris-premades", sources: ["chris-premades"] },
      preferExternalDefault: true,
      isMonster: false,
      openColdFishPreview: async uuid => { clickedUuids.push(uuid); },
    });

    assert.equal(findAll(handedOverBox, n => hasClass(n, "np-delivery-external-handover"))[0]?.textContent,
      "Import hands over to CPR · Base: Official Rulebook (Player's Handbook)");
    assert.equal(findAll(handedOverBox, n => hasClass(n, "np-delivery-world"))[0]?.title, "Item.world01");
    assert.equal(
      findAll(handedOverBox, n => hasClass(n, "np-delivery-rejected"))[0]?.title,
      EN["NEPTUNIUM.Delivery.HotPackRejectedReason.legacy-3x-shell"],
    );

    const coldBtn = findAll(handedOverBox, n => hasClass(n, "np-delivery-cold-btn"))[0];
    assert.ok(coldBtn);
    await coldBtn.onclick();
    assert.deepEqual(clickedUuids, ["Compendium.my-brew.cold.Item.cf01"]);

    const isolatedBox = buildDeliverySummary({
      el,
      t,
      tf,
      pairingLabel,
      pairingStatus: "en-only",
      automationSource: "english-structured",
      delivery: null,
      externalAutomation: {
        available: false,
        preferredSource: null,
        sources: [],
        edition: "2024",
        isolatedOtherEdition: { edition: "2014", sources: ["gambits-premades"] },
      },
      preferExternalDefault: false,
    });
    assert.equal(findAll(isolatedBox, n => hasClass(n, "np-delivery-isolated"))[0]?.textContent, "Isolated 2014: GPS");
  } finally {
    restore();
  }
});
