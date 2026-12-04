import test from "node:test";
import assert from "node:assert/strict";

import { composeDocument, provenanceToAutomationSource, provenanceToDeliverySummary } from "../module/scripts/domain/compose.mjs";
import { computeConversionHash } from "../module/scripts/domain/conversion-utils.mjs";
import { convertSpellRecord } from "../module/scripts/domain/spell-converter.mjs";
import { convertMonsterRecord } from "../module/scripts/domain/monster-converter.mjs";
import { convertClassRecord } from "../module/scripts/domain/class-converter.mjs";
import { convertJournalRecord, convertTableRecord } from "../module/scripts/domain/table-journal-converter.mjs";

const preferences = { localMechanicsReuseMode: "all", nameMode: "zh", descriptionLanguage: "zh" };
const options = { ...preferences, snapshotId: "snap-compose" };
const art = "modules/publisher/art/light.webp";
const placeholder = "icons/svg/mystery-man.svg";
const activities = { packActivity: { _id: "packActivity", type: "attack", name: "Attack" } };
const probe = { rulesEdition: "2024", available: true, preferredSource: "CPR", sources: ["CPR", "GPS"] };

function record(prop, englishName, chineseName, fields = {}) {
  return {
    identity: { prop, key: [prop, "xphb", englishName].join("|"), source: "XPHB", rulesEdition: "2024", library: "official", englishName, chineseName },
    pairingStatus: "bilingual",
    english: { name: englishName, source: "XPHB", ...fields },
    chinese: { name: chineseName, ENG_name: englishName, source: "XPHB", entries: ["桌面中文说明。"] },
    auditNotes: [],
  };
}

function base(documentName, converted) {
  const { prop: entityType, rulesEdition, library } = converted.document.flags.neptunium;
  return { documentName, entityType, rulesEdition, library, document: converted.document, overrideSrd: converted.overrideSrd };
}

function spellBase() {
  const r = record("spell", "Signal Flare", "信号火光", {
    level: 1, school: "V", time: [{ number: 1, unit: "action" }], range: { type: "self" },
    components: { v: true }, duration: [{ type: "instant" }], entries: ["Emit a flash."],
  });
  return base("Item", convertSpellRecord(r, options));
}

function actorBase() {
  const r = record("monster", "Wolf", "狼", {
    cr: "1/4", ac: [13], hp: { average: 11, formula: "2d8 + 2" },
    action: [{ name: "Bite", entries: ["{@atk mw} {@hit 4}, {@h}7 ({@damage 2d4 + 2}) piercing damage."] }],
  });
  r.chinese.action = [{ name: "啮咬", entries: ["撕咬敌人。"] }];
  return base("Actor", convertMonsterRecord(r, options));
}

function member(role, payload, overrides = {}) {
  const world = role === "world";
  const packId = world ? null : role + ".entries";
  return {
    uuid: world ? "Item.worldCopy" : "Compendium." + packId + ".Item.entry",
    role, packId, packLabel: world ? null : role + " entries", rulesEdition: "2024",
    document: payload === null ? null : { name: "Member (not the display name)", ...payload }, ...overrides,
  };
}

function compose(base, members = [], prefs = {}) {
  return composeDocument({ base, members, preferences: { ...preferences, ...prefs } });
}

function reason(dimension, member) {
  return dimension.rejected.find(r => r.uuid === member.uuid)?.reason;
}

function freeze(value) {
  if (value && typeof value === "object") {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}

test("official mechanics, publisher art and base-language text have independent, immutable provenance", () => {
  const b = spellBase();
  const book = member("official-book", {
    img: placeholder, system: { activities: structuredClone(activities), description: { value: "Do not borrow me" } },
    effects: [{ name: "Pack effect", origin: "donor-origin" }],
  });
  const publisher = member("publisher-pack", { img: art });
  const world = member("world", { img: "worlds/example/light.webp" });
  const input = freeze({ base: b, members: [world, publisher, book], preferences: { ...preferences, preferExternalAutomation: true, externalAutomation: structuredClone(probe) } });
  const before = structuredClone(input);
  const { document: doc, provenance: p } = composeDocument(input);

  assert.equal(doc.name, b.document.name);
  assert.deepEqual(doc.system.description, b.document.system.description);
  assert.match(doc.system.description.value, /桌面中文说明/);
  assert.equal(doc.flags.neptunium.englishName, "Signal Flare");
  assert.deepEqual(p.text, { source: "base", englishName: "Signal Flare", rejected: [] });
  assert.equal(doc.system.activities.packActivity.name, "攻击");
  assert.equal(doc.system.activities.packActivity.otherActivityId, "none");
  assert.equal(doc.effects[0].origin, null);
  assert.equal(doc.img, art);
  assert.equal(p.mechanics.source, "official-book");
  assert.equal(p.mechanics.uuid, book.uuid);
  assert.equal(doc.flags.neptunium.srdSourceUuid, book.uuid);
  assert.equal(doc.flags.neptunium.sourcePackId, book.packId);
  assert.equal(p.visual.source, "publisher-pack");
  assert.equal(p.visual.uuid, publisher.uuid);
  assert.equal(reason(p.visual, book), "no-reusable-art");
  assert.equal(p.externalHandover.status, "pending");
  assert.equal(provenanceToAutomationSource(p), doc.flags.neptunium.automationSource);
  const summary = provenanceToDeliverySummary(p);
  assert.deepEqual(summary, {
    mechanicsSource: "official-book", mechanicsPackId: book.packId, mechanicsPackLabel: book.packLabel, mechanicsUuid: book.uuid,
    recipeId: null, recipeOrigin: null, existingWorldUuid: world.uuid, rejectedReason: null,
    externalAutomation: { available: true, preferredSource: "CPR", sources: ["CPR", "GPS"] },
  });
  assert.equal(doc.flags.neptunium.conversionHash, computeConversionHash({ name: doc.name, img: doc.img, system: doc.system, effects: doc.effects }));

  doc.system.activities.packActivity.name = "changed";
  doc.effects[0].origin = "new-origin";
  doc.system.description.value = "changed";
  summary.externalAutomation.sources.pop();
  assert.deepEqual(p.externalHandover.probe.sources, ["CPR", "GPS"]);
  p.externalHandover.probe.sources.pop();
  assert.deepEqual(input, before);
});

test("different, unknown (including unknown/unknown), and unloaded members cannot supply either dimension", () => {
  const b = spellBase();
  const source = { img: art, system: { activities } };
  const old = member("official-book", source, { rulesEdition: "2014" });
  const unknown = member("community-pack", source, { rulesEdition: "unknown" });
  const missing = member("publisher-pack", null);
  const { document, provenance: p } = compose(b, [old, unknown, missing]);
  assert.deepEqual(document, b.document);
  for (const dim of [p.mechanics, p.visual]) {
    assert.equal(reason(dim, old), "edition-mismatch");
    assert.equal(reason(dim, unknown), "edition-unknown");
    assert.equal(reason(dim, missing), "missing-document");
  }
  const unknownBase = compose({ ...b, rulesEdition: "unknown" }, [unknown]);
  assert.equal(reason(unknownBase.provenance.mechanics, unknown), "edition-unknown");
  assert.deepEqual(unknownBase.document, b.document);

  const worldIndexOnly = member("world", null);
  const indexed = compose(b, [worldIndexOnly]).provenance;
  assert.equal(reason(indexed.visual, worldIndexOnly), "missing-document");
  assert.equal(provenanceToDeliverySummary(indexed).existingWorldUuid, worldIndexOnly.uuid);
});

test("5.3 rejection excludes only mechanics; a later safe candidate can still win", () => {
  const b = spellBase();
  const legacy = member("publisher-pack", { img: art, system: { actionType: "mwak" } });
  const first = compose(b, [legacy]);
  assert.deepEqual(first.document.system, b.document.system);
  assert.equal(first.provenance.mechanics.source, "english-structured");
  assert.equal(reason(first.provenance.mechanics, legacy), "legacy-3x-shell");
  assert.equal(first.provenance.visual.uuid, legacy.uuid);
  assert.equal(first.document.flags.neptunium.srdSourceUuid ?? null, null);
  assert.equal(provenanceToDeliverySummary(first.provenance).rejectedReason, "legacy-3x-shell");

  const safe = member("community-pack", { system: { activities } });
  const next = compose(b, [safe, legacy]);
  assert.equal(next.provenance.mechanics.uuid, safe.uuid);
  assert.equal(next.document.flags.neptunium.automationSource, "installed-pack");
  assert.equal(next.provenance.visual.uuid, legacy.uuid);
  const macro = member("community-pack", { system: { activities }, flags: { "midi-qol": { onUseMacroName: "macro" } } });
  assert.equal(reason(compose(b, [macro]).provenance.mechanics, macro), "foreign-automation-flags");
});

test("all, official-only and off restrict only mechanisms; a world copy is never a mechanism donor", () => {
  const b = spellBase();
  const hot = member("publisher-pack", { img: art, system: { activities } });
  const world = member("world", { img: "worlds/w/art.webp", system: { activities } });
  const srd = member("official-srd", { img: placeholder, system: { activities } });
  const book = member("official-book", { img: placeholder }); // No mergeable mechanics.
  const all = compose(b, [world, hot]);
  assert.equal(all.provenance.mechanics.source, "publisher-pack");
  for (const mode of ["official-only", "off"]) {
    const { document, provenance: p } = compose(b, [hot, world], { localMechanicsReuseMode: mode });
    assert.deepEqual(document.system, b.document.system);
    assert.equal(p.visual.uuid, hot.uuid);
    assert.equal(reason(p.mechanics, hot), mode === "off" ? "reuse-off" : "official-only");
    assert.equal(provenanceToDeliverySummary(p).rejectedReason, null);
    const multi = compose(b, [srd, hot, book], { localMechanicsReuseMode: mode });
    assert.equal(multi.provenance.mechanics.source, mode === "off" ? "english-structured" : "official-srd");
    assert.equal(multi.document.flags.neptunium.automationSource, mode === "off" ? "english-structured" : "srd-reuse");
    assert.equal(multi.provenance.visual.uuid, hot.uuid);
  }
  const worldOnly = compose(b, [world]);
  assert.equal(worldOnly.provenance.visual.uuid, world.uuid);
  assert.equal(reason(worldOnly.provenance.mechanics, world), "world-visual-only");
  assert.equal(provenanceToDeliverySummary(worldOnly.provenance).mechanicsUuid, null);
});

test("ties within a role are stable; a valid publisher precedes a valid community pack", () => {
  const b = spellBase();
  const source = { img: art, system: { activities } };
  const a = member("publisher-pack", source, { uuid: "Compendium.pub.items.Item.a" });
  const z = member("publisher-pack", source, { uuid: "Compendium.pub.items.Item.z" });
  const c = member("community-pack", source);
  const first = compose(b, [z, c, a]);
  assert.deepEqual(first, compose(b, [a, c, z]));
  assert.equal(first.provenance.mechanics.uuid, a.uuid);
  assert.equal(first.provenance.visual.uuid, a.uuid);
  const book = member("official-book", source);
  const srd = member("official-srd", source);
  for (const [members, winner] of [[[a, srd], srd], [[srd, c, book, a], book]]) {
    const { provenance } = compose(b, members);
    assert.equal(provenance.mechanics.uuid, winner.uuid);
    assert.equal(provenance.visual.uuid, winner.uuid);
  }
});

test("an override protects recipe mechanics, not the art; default recipes yield and lose their mechanism flags", () => {
  const b = spellBase();
  const recipe = { recipeId: "world:signal", recipeOrigin: "world" };
  Object.assign(b.document.flags.neptunium, recipe, { automationSource: "recipe" });
  const srd = member("official-srd", { img: art, system: { activities } });
  const kept = compose({ ...b, overrideSrd: true }, [srd]);
  assert.deepEqual(kept.document.system, b.document.system);
  assert.equal(kept.provenance.visual.uuid, srd.uuid);
  assert.equal(reason(kept.provenance.mechanics, srd), "override-srd");
  const delivery = provenanceToDeliverySummary(kept.provenance);
  assert.equal(delivery.mechanicsSource, "recipe");
  assert.equal(delivery.recipeId, recipe.recipeId);
  assert.equal(delivery.recipeOrigin, recipe.recipeOrigin);
  assert.equal(delivery.mechanicsUuid, null);

  b.document.img = "worlds/example/explicit.webp";
  const replaced = compose({ ...b, overrideSrd: false, explicitIcon: recipe }, [srd]);
  assert.equal(replaced.provenance.visual.source, "recipe");
  assert.equal(replaced.provenance.visual.recipeId, recipe.recipeId);
  assert.equal(replaced.document.img, b.document.img);
  assert.equal(replaced.document.flags.neptunium.srdSourceUuid, srd.uuid);
  assert.equal(replaced.document.flags.neptunium.recipeId, undefined);
  assert.equal(provenanceToDeliverySummary(replaced.provenance).recipeOrigin, null);
});

test("an explicit side-data override needs no recipe id; its resolved icon also outranks member art", () => {
  const b = spellBase();
  b.document.flags.neptunium.automationSource = "side-data";
  b.document.img = "worlds/example/signal.webp";
  const book = member("official-book", { img: art, system: { activities } });
  const { document, provenance: p } = compose({ ...b, overrideSrd: true, explicitIcon: true }, [book]);
  assert.deepEqual(document, b.document);
  assert.equal(reason(p.visual, book), "explicit-icon");
  assert.equal(provenanceToAutomationSource(p), "side-data");
  assert.equal(provenanceToDeliverySummary(p).recipeId, null);
});

test("Actor uses only portrait, token and matched embedded icons, with each donor traceable", () => {
  const b = actorBase();
  const bite = b.document.items[0];
  const book = member("official-book", { img: "art/wolf.webp", items: [{ name: "Bite", img: placeholder }] },
    { uuid: "Compendium.book.actors.Actor.wolf" });
  const hot = member("publisher-pack", {
    img: "art/other-wolf.webp", prototypeToken: { width: 10, texture: { src: "art/token.webp" } },
    system: { attributes: { hp: { max: 999 } } }, effects: [{ name: "Wrong" }],
    items: [{ name: "Bite", img: "art/bite.webp", system: { damage: 999 } }, { name: "Other", img: art }],
  }, { uuid: "Compendium.pub.actors.Actor.wolf" });
  const prefs = { localMechanicsReuseMode: "off", preferExternalAutomation: true, externalAutomation: probe };
  const { document, provenance: p } = compose(b, [hot, book], prefs);
  const expected = structuredClone(b.document);
  expected.img = book.document.img;
  expected.prototypeToken.texture.src = hot.document.prototypeToken.texture.src;
  expected.items[0].img = hot.document.items[0].img;
  expected.flags.neptunium.srdSourceUuid = book.uuid;
  const { name, img, prototypeToken, system, items, effects } = expected;
  expected.flags.neptunium.conversionHash = computeConversionHash({ name, img, prototypeToken, system, items, effects });
  assert.deepEqual(document, expected);
  assert.equal(p.mechanics.source, b.document.flags.neptunium.automationSource);
  assert.equal(p.visual.assets.portrait.uuid, book.uuid);
  assert.equal(p.visual.assets.token.uuid, hot.uuid);
  assert.equal(p.visual.assets.itemIcons[bite._id].uuid, hot.uuid);
  assert.equal(p.externalHandover.status, "not-applicable");
  assert.equal(provenanceToDeliverySummary(p).mechanicsUuid, null);
  assert.equal(provenanceToDeliverySummary(p).externalAutomation, null);

  assert.equal(compose(b, [book]).document.prototypeToken.texture.src, book.document.img);
  b.document.img = "art/explicit.webp";
  const explicit = compose({ ...b, explicitIcon: true }, [hot]);
  assert.equal(explicit.provenance.visual.source, "explicit");
  assert.deepEqual(explicit.document.prototypeToken, b.document.prototypeToken);
  assert.equal(explicit.document.items[0].img, "art/bite.webp");
});

test("no members returns a deep copy, native flags and a nullable legacy summary for every base origin", () => {
  for (const source of ["english-structured", "chinese-structured", "recipe", "side-data"]) {
    const b = spellBase();
    const flags = b.document.flags.neptunium;
    flags.automationSource = source;
    if (source === "chinese-structured") flags.englishName = null;
    if (source === "recipe") Object.assign(flags, { recipeId: "builtin:signal", recipeOrigin: "builtin" });
    const { document, provenance: p } = compose(b);
    assert.deepEqual(document, b.document);
    assert.notEqual(document, b.document);
    assert.notEqual(document.system, b.document.system);
    assert.equal(p.text.englishName, flags.englishName);
    assert.deepEqual(p.visual, { source: "base", rejected: [] });
    assert.equal(provenanceToAutomationSource(p), source);
    assert.deepEqual(provenanceToDeliverySummary(p), {
      mechanicsSource: source, mechanicsPackId: null, mechanicsPackLabel: null, mechanicsUuid: null,
      recipeId: flags.recipeId ?? null, recipeOrigin: flags.recipeOrigin ?? null,
      externalAutomation: null, existingWorldUuid: null, rejectedReason: null,
    });
  }
});

test("handover is an edition-bound expectation, not a change to the local fallback document", () => {
  const b = spellBase();
  for (const [edition, available, sources, prefer, status] of [
    ["2014", true, ["CPR"], true, "edition-mismatch"], ["unknown", true, ["CPR"], true, "edition-unknown"],
    ["2024", false, [], true, "unavailable"], ["2024", true, ["CPR"], false, "available"],
    ["2024", true, ["CPR"], true, "pending"],
  ]) {
    const externalAutomation = { rulesEdition: edition, available, sources, preferredSource: sources[0] ?? null };
    const { document, provenance: p } = compose(b, [], { preferExternalAutomation: prefer, externalAutomation });
    assert.deepEqual(document, b.document);
    assert.equal(p.externalHandover.status, status);
    assert.deepEqual(p.externalHandover.probe, externalAutomation);
    assert.equal(provenanceToAutomationSource(p), b.document.flags.neptunium.automationSource);
    const projected = provenanceToDeliverySummary(p).externalAutomation;
    if (edition !== b.rulesEdition) assert.equal(projected, null);
    else assert.deepEqual(projected, { available, sources, preferredSource: sources[0] ?? null });
  }
});

test("generic advancement reuse respects per-field side-data opt-outs; tables take only art, journals stay base", () => {
  const cls = base("Item", convertClassRecord(record("class", "Sage", "贤者", { hd: { number: 1, faces: 8 } }), options));
  const advancement = [{ _id: "packGrant", type: "ItemGrant", configuration: { items: [] } }];
  const hot = member("community-pack", { img: art, system: { advancement } });
  const result = compose(cls, [hot]);
  assert.deepEqual(result.document.system.advancement, advancement);
  assert.equal(provenanceToAutomationSource(result.provenance), "installed-pack");
  const excluded = compose({ ...cls, reuseExclusions: { ignoreSrdAdvancement: true } }, [hot]);
  assert.deepEqual(excluded.document.system.advancement, cls.document.system.advancement);
  assert.equal(reason(excluded.provenance.mechanics, hot), "no-reusable-mechanics");
  assert.equal(excluded.document.img, art);

  const table = base("RollTable", convertTableRecord(record("table", "Finds", "发现", { colLabels: ["1d2", "Find"], rows: [["1", "Sun"], ["2", "Moon"]] }), options));
  const donor = member("official-srd", { img: art, formula: "1d100", results: [], system: { activities } });
  const rolled = compose(table, [donor]);
  assert.equal(rolled.document.img, art);
  assert.deepEqual(rolled.document.results, table.document.results);
  assert.equal(rolled.document.formula, table.document.formula);
  assert.equal(provenanceToDeliverySummary(rolled.provenance).mechanicsUuid, null);

  const journal = base("JournalEntry", convertJournalRecord(record("condition", "Quiet", "安静"), options));
  const unchanged = compose(journal, [donor]);
  assert.deepEqual(unchanged.document, journal.document);
  assert.equal(unchanged.provenance.visual.source, "base");
});
