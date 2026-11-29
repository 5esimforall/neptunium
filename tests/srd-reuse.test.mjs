import test from "node:test";
import assert from "node:assert/strict";

import { convertSpellRecord } from "../module/scripts/domain/spell-converter.mjs";
import {
  applySrdReuse,
  resolvePackEntryOriginalName,
  selectCandidatePackIds,
} from "../module/scripts/domain/srd-reuse.mjs";

test("resolvePackEntryOriginalName reads Babele originalName without depending on Babele", () => {
  assert.equal(
    resolvePackEntryOriginalName({ name: "火球术", flags: { babele: { originalName: "Fireball" } } }),
    "Fireball",
  );
  assert.equal(resolvePackEntryOriginalName({ name: "火球术", originalName: "Fireball" }), "Fireball");
  assert.equal(resolvePackEntryOriginalName({ name: "Fireball" }), "Fireball");
  assert.equal(resolvePackEntryOriginalName(null), "");
});

test("selectCandidatePackIds strictly isolates 2014 vs 2024 official packs", () => {
  const packs = ["dnd5e.spells", "dnd5e.spells24", "dnd-players-handbook.spells", "custom.pack"];
  assert.deepEqual(selectCandidatePackIds("2014", packs), ["dnd5e.spells"]);
  assert.deepEqual(selectCandidatePackIds("2024", packs), ["dnd-players-handbook.spells", "dnd5e.spells24"]);
  assert.deepEqual(selectCandidatePackIds("unknown", packs), []);
});

test("applySrdReuse adopts SRD icon/activities while preserving Chinese display, source, and identity", () => {
  const baseDoc = convertSpellRecord({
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
      components: { v: true, s: true, m: "guano" },
      duration: [{ type: "instant" }],
      damageInflict: ["fire"],
      savingThrow: ["dexterity"],
      entries: ["Deals {@damage 8d6} fire damage, or half as much damage on a successful save."],
    },
    chinese: {
      name: "火球术",
      source: "PHB",
      level: 3,
      school: "V",
      components: { v: true, s: true, m: "蝙蝠粪" },
      entries: ["爆发 {@damage 8d6} 点火焰伤害。"],
    },
    sideData: null,
    auditNotes: [],
  }, { snapshotId: "snap-v1" }).document;

  const srdDoc = {
    uuid: "Compendium.dnd5e.spells.Item.ztgWZpF235m8P9xL",
    name: "火球术",
    img: "icons/magic/fire/explosion-fireball-large-red.webp",
    flags: { babele: { originalName: "Fireball" } },
    system: {
      activities: {
        srdAct0000000001: {
          _id: "srdAct0000000001",
          type: "save",
          name: "SRD Fireball",
        },
      },
    },
    effects: [
      {
        _id: "srdEff0000000001",
        name: "Burning",
        origin: "Compendium.dnd5e.spells.Item.ztgWZpF235m8P9xL",
      },
    ],
  };

  const reused = applySrdReuse(baseDoc, srdDoc);
  assert.equal(reused.reusedIcon, true);
  assert.equal(reused.reusedActivities, true);
  assert.equal(reused.srdSourceUuid, srdDoc.uuid);
  assert.equal(reused.document.img, srdDoc.img);
  assert.equal(reused.document.name, "火球术");
  assert.match(reused.document.system.description.value, /爆发/);
  assert.equal(reused.document.system.identifier, "fireball");
  assert.equal(reused.document.flags.neptunium.automationSource, "srd-reuse");
  assert.equal(reused.document.flags.neptunium.srdSourceUuid, srdDoc.uuid);
  assert.ok(Object.hasOwn(reused.document.system.activities, "srdAct0000000001"));
  assert.equal(reused.document.effects[0].origin, null);
  assert.notEqual(reused.document.flags.neptunium.conversionHash, baseDoc.flags.neptunium.conversionHash);

  // Foundry V13 ActivityCollection.toObject() and EmbeddedCollection.toObject() return Arrays;
  // applySrdReuse must convert activities to keyed MappingField Object and unwrap embedded effects cleanly.
  const foundryCollectionLike = {
    toObject() {
      return [
        {
          _id: "dnd5eactivity000",
          type: "save",
          name: "SRD Fireball Array",
          effects: [{ _id: "srdEmbeddedEff01" }],
        },
      ];
    },
  };
  const foundryEffectsCollectionLike = {
    toObject() {
      return [
        {
          _id: "srdEmbeddedEff01",
          name: "SRD Embedded Effect",
          origin: "Compendium.dnd5e.spells.Item.ztgWZpF235m8P9xL",
          statuses: ["paralyzed"],
        },
      ];
    },
  };
  const fromCollection = applySrdReuse(baseDoc, {
    ...srdDoc,
    system: { activities: foundryCollectionLike },
    effects: foundryEffectsCollectionLike,
  });
  assert.equal(fromCollection.reusedActivities, true);
  assert.equal(Array.isArray(fromCollection.document.system.activities), false);
  assert.equal(fromCollection.document.system.activities.dnd5eactivity000.type, "save");
  assert.equal(fromCollection.document.effects.length, 1);
  assert.equal(fromCollection.document.effects[0]._id, "srdEmbeddedEff01");
  assert.equal(fromCollection.document.effects[0].origin, null);

  // ignoreSrdActivities leaves activities & effects untouched even if icon is reused
  const iconOnly = applySrdReuse(baseDoc, srdDoc, { ignoreSrdActivities: true });
  assert.equal(iconOnly.reusedIcon, true);
  assert.equal(iconOnly.reusedActivities, false);
  assert.equal(iconOnly.document.flags.neptunium.automationSource, "english-structured");
  assert.ok(!Object.hasOwn(iconOnly.document.system.activities, "srdAct0000000001"));
});
