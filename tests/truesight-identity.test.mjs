import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import test from "node:test";

import { pairSpellDataset } from "../module/scripts/domain/builder/spell-pairing.mjs";
import { pairMonsterDataset } from "../module/scripts/domain/builder/monster-pairing.mjs";
import { buildEntityQualifierLookup, pairGenericEntityDataset } from "../module/scripts/domain/builder/entity-pairing.mjs";
import { createNeptuniumEcosystemBridge } from "../module/scripts/runtime/ecosystem-bridge.mjs";

const sibling = new URL("../../truesight/", import.meta.url);
const skip = !existsSync(sibling) && "requires the sibling ../truesight source checkout";
const identity = skip ? null : await import(new URL("module/scripts/catalog/identity.mjs", sibling));
const sources = skip ? null : await import(new URL("module/scripts/catalog/publications.mjs", sibling));
const books = ["PHB", "DMG", "MM"].map(source => ({ source, published: "2014-08-19" }));

const en = (name, fields = {}, subprop) => ({ library: "english", subprop, raw: { source: "PHB", name, ...fields } });
const zh = (name, fields, library = "official") => ({ library, raw: { source: "PHB", name, ...fields } });
const spells = (englishEntries, chineseEntries = []) => pairSpellDataset({ englishEntries, chineseEntries, books }).index;
const generic = (prop, englishEntries, qualifierLookup) => pairGenericEntityDataset({
  prop, englishEntries, chineseEntries: [], books, qualifierLookup,
}).index;

// SRD / official examples retain only identity-bearing metadata. Negative controls are synthetic.
// No local dnd5e 5.3.3 installation or document text is required.
// SRD rows generally leave source.book empty: the manifest, not the fixture's English name,
// supplies the book. The official PHB declares it on the package instead.
function installed(pack, id, name, type, system, documentType = "Item") {
  return { pack, _id: id, uuid: `Compendium.${pack}.${documentType}.${id}`, name, type, system, documentType };
}
const srd = "dnd5e.spells", modern = "dnd5e.spells24", phb = "dnd-players-handbook.spells";
const spellSystem = (rules, book = "") => ({ identifier: "fireball", school: "evo", level: 3, source: { rules, book } });
const feature = (identifier, requirements) => ({
  identifier, requirements, type: { value: "class", subtype: "" }, source: { rules: "2014" },
});

// Exercise the actual registration, including supplementary publications and pack IDs.
// Hand Truesight QI-shaped search hits; rich evidence must be read back from pack.index.
async function project(indexes, others, sourceCatalog = []) {
  const packs = new Map(), publicationProviders = new Map();
  for (const row of others) {
    if (!packs.has(row.pack)) {
      packs.set(row.pack, { collection: row.pack, documentName: row.documentType, index: new Map(),
        metadata: row.pack === phb ? { packageName: "dnd-players-handbook" }
          : row.pack.startsWith("dnd5e.") ? { flags: { dnd5e: { sourceBook: row.pack.endsWith("24") ? "SRD 5.2" : "SRD 5.1" } } } : {},
      });
    }
    assert.equal(packs.get(row.pack).documentName, row.documentType, "a pack has only one document type");
    packs.get(row.pack).index.set(row._id, row);
  }
  const env = { packs, publicationProviders, system: { id: "dnd5e" },
    modules: new Map([["dnd-players-handbook", { flags: { dnd5e: { sourceBooks: { "PHB 2024": "PHB" } } } }]]) };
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
    getTruesightApi: () => ({ sources, catalog: {
      sourceEnvironment: () => env,
      registerPublications: (id, pubs) => publicationProviders.set(id, pubs),
      registerPackProvider: (_id, virtual) => { for (const [id, pack] of virtual) packs.set(id, pack); },
    } }),
  });
  assert.equal((await bridge.syncEcosystem()).truesightRegistered, true);
  const hits = [];
  for (const [id, pack] of packs) {
    for (const row of pack.index.values()) {
      hits.push({ item: { uuid: row.uuid, name: row.name, documentType: pack.documentName, subType: row.type, package: id } });
    }
  }
  const described = identity.describeGroupingIndex(hits, env);
  return identity.buildDescribedGroupingCatalog(described); // No calculateGrouping / applied review.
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

// A focused test run doubles as an audit: awaiting-review alone does not tell us
// whether a row lacked an English key, lacked a resolved book or just lacked a peer.
function reportVirtualRows(t, catalog) {
  const byProp = new Map();
  for (const e of catalog.entries.values()) {
    const prop = e._indexed.flags?.neptunium?.prop;
    if (!prop) continue;
    if (!byProp.has(prop)) byProp.set(prop, new Map());
    const reasons = byProp.get(prop);
    const label = [e.warning ? `warning:${e.warning}` : e.effectiveReason, !e.englishKey && "no-english-key",
      !e.source.references.some(r => r.record) && "unresolved-book"].filter(Boolean).join("/");
    reasons.set(label, (reasons.get(label) ?? 0) + 1);
  }
  for (const [prop, reasons] of byProp) {
    t.diagnostic(`${prop}: ${[...reasons].map(([reason, count]) => `${reason}=${count}`).join(", ")}`);
  }
}

test("PHB ↔ SRD 5.1 and XPHB ↔ SRD 5.2 / official PHB form disjoint deterministic spell groups", { skip }, async t => {
  const fireballs = ["PHB", "XPHB"].map(source => en("Fireball", { source, school: "V", level: 3 }));
  const indexes = { spell: spells(fireballs, fireballs.map(({ raw }) => zh("火球术", {
    ENG_name: "Fireball", source: raw.source, school: "I", level: 3, // English supplies the school
  }))) };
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
  const indexes = { spell: spells(Object.keys(core).map(source => en(name, { source, level: 1, school: "A" }))) };
  const peer = installed("example.spells", "example", "剑与盾", "spell", {
    identifier: "sword-and-shield", level: 1, school: "abj", source: { book: "MM 2025", rules: "2024" },
  });
  peer.flags = { neptunium: { englishName: name } }; // Sole direct English evidence on the installed side.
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

test("class features require the visible class and acquisition level; subclass short names resolve to a specific child", { skip }, async t => {
  const classes = ["Fighter", "Rogue", "Warlock"].map(name => en(name));
  const subclasses = [en("The Fiend", { shortName: "Fiend", className: "Warlock", classSource: "PHB" })];
  const lookup = buildEntityQualifierLookup({ classes, subclasses });
  const asi = "Ability Score Improvement";
  const indexes = {
    class: generic("class", classes),
    subclass: generic("subclass", subclasses, lookup),
    classFeature: generic("classFeature", [["Fighter", 4], ["Rogue", 4], ["Fighter", 6]].map(([className, level]) =>
      en(asi, { className, classSource: "PHB", level })), lookup),
    subclassFeature: generic("subclassFeature", [en("Dark One's Blessing", { className: "Warlock", classSource: "PHB",
      subclassShortName: "Fiend", subclassSource: "PHB", level: 1 })], lookup),
  };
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
  const ambiguous = [...subclasses, en("Other Fiend", { shortName: "Fiend", className: "Warlock", classSource: "PHB" })];
  const ambiguousLookup = buildEntityQualifierLookup({ classes, subclasses: ambiguous });
  const ambiguousCatalog = await project({ ...indexes, subclass: generic("subclass", ambiguous, ambiguousLookup),
    subclassFeature: generic("subclassFeature", [en("Dark One's Blessing", { level: 1,
      className: "Warlock", classSource: "PHB", subclassShortName: "Fiend", subclassSource: "PHB" })], ambiguousLookup),
  }, [blessing]);
  assertIndependent(virtual(ambiguousCatalog, "subclassFeature")[0], "owner-context");
});

test("physical Items, feats, species and backgrounds use native category, base, bonus and prerequisite fields", { skip }, async t => {
  const revised = { source: "XPHB" };
  const archery = en("Archery", { ...revised, category: "FS", prerequisite: [{ feature: ["Fighting Style"] }] });
  const indexes = {
    item: generic("item", [en("Light Crossbow", { type: "R", weaponCategory: "simple" }, "baseitem"),
      en("Leather Armor", { type: "LA" }, "baseitem"),
      en("Longsword +1", { source: "DMG", type: "M", weaponCategory: "martial", baseItem: "longsword|PHB", bonusWeapon: "+1", rarity: "uncommon" }),
      en("Backpack", { type: "G", containerCapacity: { weight: [30] } }), en("Mystery Blade", { type: "M" }),
      en("One Roll Only", { type: "M", weaponCategory: "martial", bonusWeaponAttack: "+1" }),
      en("Unknown Relic", { rarity: "rare" })]),
    feat: generic("feat", [en("Alert", { ...revised, category: "O" }), archery,
      en("Boon of Combat Prowess", { ...revised, category: "EB", prerequisite: [{ level: 19 }] })]),
    background: generic("background", [en("Acolyte")]),
    race: generic("race", [en("Human", { ...revised, creatureTypes: ["humanoid"] })]),
  };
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
  const indexes = { class: generic("class", [en("Warlock")]),
    optionalfeature: generic("optionalfeature", [
      en("Test Invocation", { featureType: ["EI"], prerequisite: [qualified] }),
      en("Spell Gate", { featureType: ["EI"], prerequisite: [{ spell: ["Warlock"] }] }),
      en("Multiple Paths", { featureType: ["EI"], prerequisite: [qualified, { level: 4 }] }),
    ]),
    feat: generic("feat", [en("Unmapped Gate", { prerequisite: [{ customGate: true }] })]),
  };
  const other = installed("dnd5e.classfeatures", "invocation", "Test Invocation", "feat", {
    ...feature("test-invocation", "Warlock 3"), type: { value: "class", subtype: "eldritchInvocation" },
  });
  const catalog = await project(indexes, [other]);
  assertGroup(catalog, virtual(catalog, "optionalfeature", "Test Invocation")[0], other);
  for (const name of ["Spell Gate", "Multiple Paths"]) assertIndependent(virtual(catalog, "optionalfeature", name)[0], "owner-context");
  assertIndependent(virtual(catalog, "feat", "Unmapped Gate")[0], "type-context");
});

test("no inferred names, editions, owners or origins: inspect diagnostics for incomplete rows", { skip }, async t => {
  const indexes = {
    spell: spells([en("Missing Level", { school: "V" }), en("Missing School", { school: "ZZ", level: 0 }),
      en("Contradiction", { edition: "one", school: "V", level: 1 }),
      en("Unknown Edition", { source: "Home", school: "V", level: 1 })],
    [zh("只有中文", { school: "V", level: 1 })]),
    optionalfeature: generic("optionalfeature", [en("Careful Spell", { featureType: ["MM"] })]),
    monster: pairMonsterDataset({ englishEntries: [en("Goblin", { source: "MM", type: "humanoid" })], chineseEntries: [], books }).index,
    table: generic("table", [en("Trinkets")]),
    action: generic("action", [en("Dodge")]),
    condition: generic("condition", [en("Blinded")]),
  };
  const entries = [["monster", "Goblin", "Actor", "npc", "MM"], ["table", "Trinkets", "RollTable", "RollTable", "PHB"],
    ["action", "Dodge", "JournalEntry", "JournalEntry", "PHB"], ["condition", "Blinded", "JournalEntry", "JournalEntry", "PHB"]];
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
  const indexes = { spell: spells([en("Fireball", { level: 3, school: "V" })]) };
  const row = installed(srd, "other", "Fireball", "spell", spellSystem("2014"));
  const altered = { ...row, originalName: "Flame Burst" };
  // No publication provider recognizes this citation.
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
  // Identical raw source codes, even in index/sources.json, do not establish a publication.
  const token = "Undeclared";
  const bare = { spell: spells([en("Fireball", { source: token, edition: "classic", level: 3, school: "V" })]) };
  const peer = installed("example.spells", "same-code", "Fireball", "spell", spellSystem("2014", token));
  const unproven = await project(bare, [peer], [{ source: token, abbreviation: token, englishName: null, chineseName: null }]);
  for (const e of unproven.entries.values()) {
    assert.equal(e.source.references.some(r => r.record), false);
    assertIndependent(e, "awaiting-review");
  }
});

test("distinct snapshot keys with identical evidence in one fallback pack keep all implementations pending", { skip }, async () => {
  const source = "Home";
  const twins = ["火焰甲", "火焰乙"].map(name => zh(name, { source, edition: "classic", ENG_name: "Fireball", level: 3, school: "V" }, "ours"));
  const third = installed("example.spells", "fireball", "Fireball", "spell", spellSystem("2014", source));
  const catalog = await project({ spell: spells([], twins) }, [third], [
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
