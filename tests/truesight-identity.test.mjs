import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import test from "node:test";

import { buildSnapshotArtifacts } from "../module/scripts/domain/builder/snapshot-builder.mjs";
import { loadUniCorpusFromFS } from "../module/scripts/domain/builder/source-loader.mjs";
import { createNeptuniumEcosystemBridge } from "../module/scripts/runtime/ecosystem-bridge.mjs";
import { makeUniCorpusFS, makeUniRecord } from "./helpers/uni-fixture.mjs";

const sibling = new URL("../../truesight/", import.meta.url);
const skip = !existsSync(sibling) && "requires the sibling ../truesight source checkout";
const identity = skip ? null : await import(new URL("module/scripts/catalog/identity.mjs", sibling));
const sources = skip ? null : await import(new URL("module/scripts/catalog/publications.mjs", sibling));

async function buildIndexesFromUni(filesMap, entityTypes) {
  const fs = makeUniCorpusFS(filesMap);
  const corpusData = await loadUniCorpusFromFS({ fs, entityTypes });
  const artifacts = await buildSnapshotArtifacts({
    snapshotId: "immutable",
    createdAt: "2026-01-01T00:00:00.000Z",
    entityTypes,
    corpusData,
  });
  /** @type {Record<string, any[]>} */
  const out = {};
  for (const prop of entityTypes) {
    const raw = artifacts.files.get(`index/${prop}.json`);
    out[prop] = raw ? JSON.parse(raw) : [];
  }
  return out;
}

function installed(pack, id, name, type, system, documentType = "Item") {
  return { pack, _id: id, uuid: `Compendium.${pack}.${documentType}.${id}`, name, type, system, documentType };
}
const srd = "dnd5e.spells", modern = "dnd5e.spells24", phb = "dnd-players-handbook.spells";
const spellSystem = (rules, book = "") => ({ identifier: "fireball", school: "evo", level: 3, source: { rules, book } });
const feature = (identifier, requirements) => ({
  identifier, requirements, type: { value: "class", subtype: "" }, source: { rules: "2014" },
});

async function project(indexes, others, sourceCatalog = []) {
  const packs = new Map(), publicationProviders = new Map();
  for (const row of others) {
    if (!packs.has(row.pack)) {
      packs.set(row.pack, {
        collection: row.pack, documentName: row.documentType, index: new Map(),
        metadata: row.pack === phb ? { packageName: "dnd-players-handbook" }
          : row.pack.startsWith("dnd5e.") ? { flags: { dnd5e: { sourceBook: row.pack.endsWith("24") ? "SRD 5.2" : "SRD 5.1" } } } : {},
      });
    }
    assert.equal(packs.get(row.pack).documentName, row.documentType, "a pack has only one document type");
    packs.get(row.pack).index.set(row._id, row);
  }
  const env = {
    packs, publicationProviders, system: { id: "dnd5e" },
    modules: new Map([["dnd-players-handbook", { flags: { dnd5e: { sourceBooks: { "PHB 2024": "PHB" } } } }]]),
  };
  const bridge = createNeptuniumEcosystemBridge({
    snapshotClient: {
      fetchSpellIndex: async () => indexes.spell ?? [],
      fetchMonsterIndex: async () => indexes.monster ?? [],
      fetchEntityIndex: async (_store, _id, prop) => indexes[prop] ?? [],
      fetchSourceCatalog: async () => sourceCatalog,
    },
    importer: { resolveActiveContext: async () => ({ storePath: "fixtures", snapshotId: "immutable" }) },
    getSettings: () => ({ globalSearchEntities: "all", globalSearchLibraries: "all", defaultNameMode: "zh" }),
    canBrowse: () => true,
    getTruesightApi: () => ({
      sources,
      catalog: {
        sourceEnvironment: () => env,
        registerPublications: (id, pubs) => publicationProviders.set(id, pubs),
        registerPackProvider: (_id, virtualPacks) => { for (const [id, pack] of virtualPacks) packs.set(id, pack); },
      },
    }),
  });
  assert.equal((await bridge.syncEcosystem()).truesightRegistered, true);
  const hits = [];
  for (const [id, pack] of packs) {
    for (const row of pack.index.values()) {
      hits.push({ item: { uuid: row.uuid, name: row.name, documentType: pack.documentName, subType: row.type, package: id } });
    }
  }
  const described = identity.describeGroupingIndex(hits, env);
  return identity.buildDescribedGroupingCatalog(described);
}

function virtual(projection, prop, name) {
  return [...projection.entries.values()].filter(e => e._indexed.flags?.neptunium?.prop === prop
    && (name === undefined || e._indexed.flags.neptunium.englishName === name));
}
function assertGroup(catalog, ...members) {
  for (const member of members) {
    const e = catalog.entries.get(member.uuid);
    assert.deepEqual([e.warning, e.effectiveReason, e.status], [null, "deterministic", "member"], member.uuid);
    assert.deepEqual([...catalog.groupRecords.get(e.key).members].sort(), members.map(m => m.uuid).sort());
  }
}
function assertIndependent(entry, reason) {
  assert.equal(entry.key, null);
  assert.equal(entry.effectiveReason, reason, entry.uuid);
}

function reportVirtualRows(t, catalog) {
  const byProp = new Map();
  for (const e of catalog.entries.values()) {
    const prop = e._indexed.flags?.neptunium?.prop;
    if (!prop) continue;
    if (!byProp.has(prop)) byProp.set(prop, new Map());
    const reasons = byProp.get(prop);
    const label = [
      e.warning ? `warning:${e.warning}` : e.effectiveReason,
      !e.englishKey && "no-english-key",
      !e.source.references.some(r => r.record) && "unresolved-book",
    ].filter(Boolean).join("/");
    reasons.set(label, (reasons.get(label) ?? 0) + 1);
  }
  for (const [prop, reasons] of byProp) {
    t.diagnostic(`${prop}: ${[...reasons].map(([reason, count]) => `${reason}=${count}`).join(", ")}`);
  }
}

test("PHB ↔ SRD 5.1 and XPHB ↔ SRD 5.2 / official PHB form disjoint deterministic spell groups", { skip }, async t => {
  const indexes = await buildIndexesFromUni({
    "entities/spells/by-level/level-3.json": [
      makeUniRecord({
        id: "spell:phb:fireball", kind: "spell", source: "PHB", edition: "2014",
        stats: { level: 3, school: "evocation" }, en: { name: "Fireball" }, zh: { name: "火球术" },
      }),
      makeUniRecord({
        id: "spell:xphb:fireball", kind: "spell", source: "XPHB", edition: "2024",
        stats: { level: 3, school: "evocation" }, en: { name: "Fireball" }, zh: { name: "火球术" },
      }),
    ],
  }, ["spell"]);
  const legacy = installed(srd, "ztgcdrWPshKRpFd0", "Fireball", "spell", spellSystem("2014"));
  const revised = installed(modern, "phbsplFireball00", "Fireball", "spell", spellSystem("2024"));
  const official = installed(phb, "phbsplFireball00", "Fireball", "spell", spellSystem("2024"));
  const catalog = await project(indexes, [legacy, revised, official]);
  reportVirtualRows(t, catalog);
  for (const v of virtual(catalog, "spell")) {
    const old = v.rules === "2014";
    const book = old ? "phb14" : "phb24";
    assert.deepEqual([v._indexed.name, v._indexed.flags.neptunium.englishName, v.englishKey,
      v.id, v.level, v.school], ["火球术", "Fireball", "fireball", "fireball", 3, "evo"]);
    assert.deepEqual([v._indexed.flags.neptunium.source, v.system.source.book, v.source.references[0].record.id],
      [old ? "PHB" : "XPHB", book, book]);
    assert.ok(v.tags.includes("fallback"));
    assertGroup(catalog, v, ...(old ? [legacy] : [revised, official]));
  }
  assert.equal(catalog.groups.size, 2);
});

test("dnd5e English slug and core book IDs are distinct from display name, raw code and publication year", { skip }, async () => {
  const core = { PHB: "phb14", XPHB: "phb24", DMG: "dmg14", XDMG: "dmg24", MM: "mm14", XMM: "mm25" };
  const name = "Sword & Shield";
  const indexes = await buildIndexesFromUni({
    "entities/spells/by-level/level-1.json": Object.keys(core).map(source =>
      makeUniRecord({
        kind: "spell", source, edition: source.startsWith("X") ? "2024" : "2014",
        stats: { level: 1, school: "abjuration" }, en: { name },
      }),
    ),
  }, ["spell"]);
  const peer = installed("example.spells", "example", "剑与盾", "spell", {
    identifier: "sword-and-shield", level: 1, school: "abj", source: { book: "MM 2025", rules: "2024" },
  });
  peer.flags = { neptunium: { englishName: name } };
  const catalog = await project(indexes, [peer]);
  const rows = virtual(catalog, "spell");
  assert.equal(rows.length, 6);
  for (const v of rows) {
    const code = v._indexed.flags.neptunium.source;
    assert.deepEqual([v.id, v.rules, v.system.source.book, v.source.references[0].record.id],
      ["sword-and-shield", code.startsWith("X") ? "2024" : "2014", core[code], core[code]]);
    if (code === "XMM") assertGroup(catalog, v, peer);
    else assertIndependent(v, "awaiting-review");
  }
});

test("class features require the visible class and acquisition level; subclass features use owner parentId", { skip }, async t => {
  const asi = "Ability Score Improvement";
  const indexes = await buildIndexesFromUni({
    "entities/classes/by-class/classes.json": {
      classes: [
        makeUniRecord({ id: "class:phb:fighter", kind: "class", source: "PHB", en: { name: "Fighter" } }),
        makeUniRecord({ id: "class:phb:rogue", kind: "class", source: "PHB", en: { name: "Rogue" } }),
        makeUniRecord({ id: "class:phb:warlock", kind: "class", source: "PHB", en: { name: "Warlock" } }),
      ],
      subclasses: [
        makeUniRecord({
          id: "subclass:phb:warlock:phb:fiend", kind: "subclass", source: "PHB",
          owner: { classSlug: "warlock", classSource: "PHB", parentId: "class:phb:warlock" },
          en: { name: "The Fiend", shortName: "Fiend" },
        }),
      ],
      classFeatures: [
        makeUniRecord({
          id: "class-feature:phb:fighter:lv4:asi", kind: "class-feature", source: "PHB",
          owner: { classSlug: "fighter", classSource: "PHB", parentId: "class:phb:fighter" },
          stats: { level: 4 }, en: { name: asi },
        }),
        makeUniRecord({
          id: "class-feature:phb:rogue:lv4:asi", kind: "class-feature", source: "PHB",
          owner: { classSlug: "rogue", classSource: "PHB", parentId: "class:phb:rogue" },
          stats: { level: 4 }, en: { name: asi },
        }),
        makeUniRecord({
          id: "class-feature:phb:fighter:lv6:asi", kind: "class-feature", source: "PHB",
          owner: { classSlug: "fighter", classSource: "PHB", parentId: "class:phb:fighter" },
          stats: { level: 6 }, en: { name: asi },
        }),
      ],
      subclassFeatures: [
        makeUniRecord({
          id: "subclass-feature:phb:warlock:fiend:lv1:dark-ones-blessing", kind: "subclass-feature", source: "PHB",
          owner: { classSlug: "warlock", classSource: "PHB", subclassSlug: "fiend", subclassSource: "PHB", parentId: "subclass:phb:warlock:phb:fiend" },
          stats: { level: 1 }, en: { name: "Dark One's Blessing" },
        }),
      ],
    },
  }, ["class", "subclass", "classFeature", "subclassFeature"]);

  const parent = installed("dnd5e.classes", "ABEBgWyRhVlDUIfq", "Fighter", "class", { identifier: "fighter" });
  const child = installed("dnd5e.subclasses", "WPFVBg589uI8iOMH", "The Fiend", "subclass", { identifier: "the-fiend", classIdentifier: "warlock" });
  const fighter = installed("dnd5e.classfeatures", "sPy2OLoN7JaAcMl4", asi, "feat", feature("ability-score-improvement", "Fighter 4"));
  const rogue = installed("dnd5e.classfeatures", "v7MxFuTAgOsmxZCD", asi, "feat", feature("ability-score-improvement", "Rogue 4"));
  const blessing = installed("dnd5e.classfeatures", "Jv0zu4BtUi8bFCqJ", "Dark One's Blessing", "feat", feature("dark-ones-blessing", "The Fiend 1"));
  blessing.flags = { babele: { originalName: "Dark One's Blessing" } };
  const catalog = await project(indexes, [parent, child, fighter, rogue, blessing]);
  reportVirtualRows(t, catalog);
  assertGroup(catalog, virtual(catalog, "class", "Fighter")[0], parent);
  assertGroup(catalog, virtual(catalog, "subclass")[0], child);
  const asis = virtual(catalog, "classFeature");
  assertGroup(catalog, asis.find(e => e.system.classIdentifier === "fighter" && e.context.level === 4), fighter);
  assertGroup(catalog, asis.find(e => e.system.classIdentifier === "rogue"), rogue);
  assertIndependent(asis.find(e => e.context.level === 6), "awaiting-review");
  const subFeat = virtual(catalog, "subclassFeature")[0];
  assert.deepEqual(subFeat.context.owners, [{ type: "subclass", identifier: "the-fiend", classIdentifier: "warlock" }]);
  assertGroup(catalog, subFeat, blessing);
  const withoutChild = await project({ ...indexes, subclass: [] }, [parent, fighter, rogue]);
  assertIndependent(virtual(withoutChild, "subclassFeature")[0], "owner-context");
});

test("physical Items, feats, species and backgrounds use native category, base, bonus and prerequisite fields", { skip }, async t => {
  const indexes = await buildIndexesFromUni({
    "entities/items/by-kind/items.json": [
      makeUniRecord({ kind: "base-item", source: "PHB", stats: { typeCode: "R", weapon: { category: "simple" } }, en: { name: "Light Crossbow" } }),
      makeUniRecord({ kind: "base-item", source: "PHB", stats: { typeCode: "LA" }, en: { name: "Leather Armor" } }),
      makeUniRecord({
        kind: "item", source: "DMG",
        stats: { typeCode: "M", weapon: { category: "martial" }, baseItem: "longsword|PHB", bonuses: { bonusWeapon: "+1" }, rarity: "uncommon" },
        en: { name: "Longsword +1" },
      }),
      makeUniRecord({ kind: "item", source: "PHB", stats: { typeCode: "G", containerCapacity: { weight: [30] } }, en: { name: "Backpack" } }),
      makeUniRecord({ kind: "item", source: "PHB", stats: { typeCode: "M" }, en: { name: "Mystery Blade" } }),
      makeUniRecord({ kind: "item", source: "PHB", stats: { typeCode: "M", weapon: { category: "martial" }, bonuses: { bonusWeaponAttack: "+1" } }, en: { name: "One Roll Only" } }),
      makeUniRecord({ kind: "item", source: "PHB", stats: { rarity: "rare" }, en: { name: "Unknown Relic" } }),
    ],
    "entities/feats/records.json": [
      makeUniRecord({ kind: "feat", source: "XPHB", edition: "2024", stats: { category: "O" }, en: { name: "Alert" } }),
      makeUniRecord({ kind: "feat", source: "XPHB", edition: "2024", stats: { category: "FS", prerequisite: [{ feature: ["Fighting Style"] }] }, en: { name: "Archery" } }),
      makeUniRecord({ kind: "feat", source: "XPHB", edition: "2024", stats: { category: "EB", prerequisite: [{ level: 19 }] }, en: { name: "Boon of Combat Prowess" } }),
    ],
    "entities/backgrounds/records.json": [
      makeUniRecord({ kind: "background", source: "PHB", en: { name: "Acolyte" } }),
    ],
    "entities/species/records.json": [
      makeUniRecord({ kind: "species", source: "XPHB", edition: "2024", stats: { creatureTypes: ["humanoid"] }, en: { name: "Human" } }),
    ],
  }, ["item", "feat", "background", "race"]);

  const rows = [
    ["item", "Light Crossbow", "dnd5e.items", "ddWvQRLmnnIS0eLF", "weapon", "light-crossbow", { type: { value: "simpleR", baseItem: "lightcrossbow" } }],
    ["item", "Leather Armor", "dnd5e.items", "WwdpHLXGX5r8uZu5", "equipment", "leather-armor", { type: { value: "light", baseItem: "leather" } }],
    ["item", "Longsword +1", "dnd5e.items", "IPkf0XNowClwXnjQ", "weapon", "longsword-1", { type: { value: "martialM", baseItem: "longsword" }, magicalBonus: 1, rarity: "uncommon" }],
    ["item", "Backpack", "dnd5e.items", "H8YCd689ezlD26aT", "container", "backpack", {}],
    ["feat", "Alert", "dnd5e.feats24", "phbftAlert000000", "feat", "alert", { type: { value: "feat", subtype: "origin" } }],
    ["feat", "Archery", "dnd5e.feats24", "phbfstArchery000", "feat", "archery", { type: { value: "feat", subtype: "fightingStyle" }, prerequisites: { items: ["fighting-style"] } }],
    ["feat", "Boon of Combat Prowess", "dnd5e.feats24", "phbBoonofCombatP", "feat", "boon-of-combat-prowess", { type: { value: "feat", subtype: "epicBoon" }, prerequisites: { level: 19 } }],
    ["race", "Human", "dnd5e.origins24", "phbspHuman000000", "race", "human", { type: { value: "humanoid", subtype: "Human" } }],
    ["background", "Acolyte", "dnd5e.backgrounds", "IgJkSnLiLJOWH7eK", "background", "acolyte", {}],
  ];
  const others = rows.map(([, name, pack, id, type, identifier, context]) => installed(pack, id, name, type, { identifier, ...context }));
  const differentBonus = installed("dnd5e.items", "different-bonus", "Longsword +1", "weapon", { ...others[2].system, magicalBonus: 2 });
  const catalog = await project(indexes, [...others, differentBonus]);
  reportVirtualRows(t, catalog);
  rows.forEach(([prop, name], i) => assertGroup(catalog, virtual(catalog, prop, name)[0], others[i]));
  assertIndependent(catalog.entries.get(differentBonus.uuid), "awaiting-review");
  for (const name of ["Mystery Blade", "One Roll Only", "Unknown Relic"]) assertIndependent(virtual(catalog, "item", name)[0], "type-context");
});

test("optional feature ownership requires a structured class gate; constraints are not owner names", { skip }, async () => {
  const qualified = { level: { level: 3, class: { name: "Warlock" } } };
  const indexes = await buildIndexesFromUni({
    "entities/classes/by-class/warlock.json": {
      classes: [makeUniRecord({ id: "class:phb:warlock", kind: "class", source: "PHB", en: { name: "Warlock" } })],
      subclasses: [], classFeatures: [], subclassFeatures: [],
    },
    "entities/optional-features/records.json": [
      makeUniRecord({ kind: "optional-feature", source: "PHB", stats: { featureType: ["EI"], prerequisite: [qualified] }, en: { name: "Test Invocation" } }),
      makeUniRecord({ kind: "optional-feature", source: "PHB", stats: { featureType: ["EI"], prerequisite: [{ spell: ["Warlock"] }] }, en: { name: "Spell Gate" } }),
      makeUniRecord({ kind: "optional-feature", source: "PHB", stats: { featureType: ["EI"], prerequisite: [qualified, { level: 4 }] }, en: { name: "Multiple Paths" } }),
    ],
    "entities/feats/records.json": [
      makeUniRecord({ kind: "feat", source: "PHB", stats: { prerequisite: [{ customGate: true }] }, en: { name: "Unmapped Gate" } }),
    ],
  }, ["class", "optionalfeature", "feat"]);
  const other = installed("dnd5e.classfeatures", "invocation", "Test Invocation", "feat", {
    ...feature("test-invocation", "Warlock 3"), type: { value: "class", subtype: "eldritchInvocation" },
  });
  const catalog = await project(indexes, [other]);
  assertGroup(catalog, virtual(catalog, "optionalfeature", "Test Invocation")[0], other);
  for (const name of ["Spell Gate", "Multiple Paths"]) assertIndependent(virtual(catalog, "optionalfeature", name)[0], "owner-context");
  assertIndependent(virtual(catalog, "feat", "Unmapped Gate")[0], "type-context");
});

test("no inferred names, editions, owners or origins: inspect diagnostics for incomplete rows", { skip }, async t => {
  const indexes = await buildIndexesFromUni({
    "entities/spells/by-level/all.json": [
      makeUniRecord({ kind: "spell", source: "PHB", edition: "2014", stats: { school: "evocation" }, en: { name: "Missing Level" } }),
      makeUniRecord({ kind: "spell", source: "PHB", edition: "2014", stats: { school: "ZZ", level: 0 }, en: { name: "Missing School" } }),
      makeUniRecord({ kind: "spell", source: "PHB", edition: "2024", stats: { school: "evocation", level: 1 }, en: { name: "Contradiction" } }),
      makeUniRecord({ kind: "spell", source: "Home", edition: "unknown", library: "third-party", stats: { school: "evocation", level: 1 }, en: { name: "Unknown Edition" } }),
      makeUniRecord({ kind: "spell", source: "PHB", edition: "2014", stats: { school: "evocation", level: 1 }, en: null, zh: { name: "只有中文" } }),
    ],
    "entities/optional-features/records.json": [
      makeUniRecord({ kind: "optional-feature", source: "PHB", stats: { featureType: ["MM"] }, en: { name: "Careful Spell" } }),
    ],
    "entities/monsters/by-type/humanoid.json": [
      makeUniRecord({ kind: "monster", source: "MM", edition: "2014", stats: { creatureType: { type: "humanoid" } }, en: { name: "Goblin" } }),
    ],
    "entities/tables/records.json": [
      makeUniRecord({ kind: "table", source: "PHB", en: { name: "Trinkets" } }),
    ],
    "entities/actions/records.json": [
      makeUniRecord({ kind: "action", source: "PHB", en: { name: "Dodge" } }),
    ],
    "entities/conditions/records.json": [
      makeUniRecord({ kind: "condition", source: "PHB", en: { name: "Blinded" } }),
    ],
  }, ["spell", "optionalfeature", "monster", "table", "action", "condition"]);

  const entries = [
    ["monster", "Goblin", "Actor", "npc", "MM"],
    ["table", "Trinkets", "RollTable", "RollTable", "PHB"],
    ["action", "Dodge", "JournalEntry", "JournalEntry", "PHB"],
    ["condition", "Blinded", "JournalEntry", "JournalEntry", "PHB"],
  ];
  const installedDocs = entries.map(([prop, name, docType, type, book]) => installed(`official.${prop}`, name, name, type,
    { source: { book, rules: "2014" } }, docType));
  const catalog = await project(indexes, installedDocs);
  reportVirtualRows(t, catalog);
  const missingName = virtual(catalog, "spell", null)[0];
  assert.equal(missingName.englishKey, "");
  assertIndependent(missingName, "identifier");
  for (const [name, reason] of [["Missing Level", "spell"], ["Missing School", "spell"], ["Contradiction", "edition"], ["Unknown Edition", "rules"]]) {
    assertIndependent(virtual(catalog, "spell", name)[0], reason);
  }
  assertIndependent(virtual(catalog, "optionalfeature")[0], "owner-context");
  for (const [prop, name, , , book] of entries) {
    const v = virtual(catalog, prop, name)[0];
    assertIndependent(v, "awaiting-review");
    assert.equal(v.groupReason, "origin");
    assert.equal(v.source.references[0].record.id, book === "MM" ? "mm14" : "phb14");
    assert.equal(v._indexed._stats?.compendiumSource, undefined);
  }
});

test("same bucket but different English original, unresolved book or disjoint book never proves a link", { skip }, async () => {
  const indexes = await buildIndexesFromUni({
    "entities/spells/by-level/level-3.json": [
      makeUniRecord({ kind: "spell", source: "PHB", edition: "2014", stats: { level: 3, school: "evocation" }, en: { name: "Fireball" } }),
    ],
  }, ["spell"]);
  const row = installed(srd, "other", "Fireball", "spell", spellSystem("2014"));
  const altered = { ...row, originalName: "Flame Burst" };
  const unknown = installed("example.spells", "unknown", "Fireball", "spell", spellSystem("2014", "Uncatalogued Book"));
  const disjoint = installed("example.spells", "disjoint", "Fireball", "spell", spellSystem("2014", "TCE"));
  for (const other of [altered, unknown, disjoint]) {
    const catalog = await project(indexes, [other]);
    const result = catalog.entries.get(other.uuid);
    assert.equal(result.warning, null);
    if (other === altered) assert.equal(result.englishKey, "flame burst");
    if (other === unknown) assert.equal(result.source.references.some(r => r.record), false);
    assertIndependent(virtual(catalog, "spell")[0], "awaiting-review");
    assertIndependent(result, "awaiting-review");
  }
  const token = "Undeclared";
  const bare = await buildIndexesFromUni({
    "entities/spells/by-level/level-3.json": [
      makeUniRecord({ kind: "spell", source: token, edition: "2014", library: "third-party", stats: { level: 3, school: "evocation" }, en: { name: "Fireball" } }),
    ],
  }, ["spell"]);
  const peer = installed("example.spells", "same-code", "Fireball", "spell", spellSystem("2014", token));
  const unproven = await project(bare, [peer], [{ source: token, abbreviation: token, englishName: null, chineseName: null }]);
  for (const e of unproven.entries.values()) {
    assert.equal(e.source.references.some(r => r.record), false);
    assertIndependent(e, "awaiting-review");
  }
});

test("distinct snapshot keys with identical evidence in one fallback pack keep all implementations pending", { skip }, async () => {
  const source = "Home";
  const indexes = await buildIndexesFromUni({
    "entities/spells/by-level/level-3.json": [
      makeUniRecord({ id: "spell:home:fireball-1", kind: "spell", source, edition: "2014", library: "ours", stats: { level: 3, school: "evocation" }, en: { name: "Fireball" }, zh: { name: "火焰甲" } }),
      makeUniRecord({ id: "spell:home:fireball-2", kind: "spell", source, edition: "2014", library: "ours", stats: { level: 3, school: "evocation" }, en: { name: "Fireball" }, zh: { name: "火焰乙" } }),
    ],
  }, ["spell"]);
  const third = installed("example.spells", "fireball", "Fireball", "spell", spellSystem("2014", source));
  const catalog = await project(indexes, [third], [
    { source, abbreviation: source, englishName: "Home Rules", chineseName: null, library: "ours" },
  ]);
  const pair = virtual(catalog, "spell");
  assert.equal(pair.length, 2);
  assert.equal(new Set(pair.map(e => e.uuid)).size, 2);
  for (const v of pair) {
    assert.equal(v.source.packId, "neptunium.spells");
    assert.equal(v.source.references[0].record.id, catalog.entries.get(third.uuid).source.references[0].record.id);
  }
  for (const e of catalog.entries.values()) {
    assert.equal(e.warning, null);
    assert.equal(e.status, "pending");
    assertIndependent(e, "awaiting-review");
  }
  assert.equal(catalog.groups.size, 0);
});
