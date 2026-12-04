import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { buildVirtualCompendiumUuid } from "../module/scripts/domain/ecosystem.mjs";
import { describeSnapshotEntry } from "../module/scripts/domain/entry-correspondence.mjs";
import { buildDeliverySummary } from "../module/scripts/runtime/delivery-summary.mjs";
import { createEntryCatalog } from "../module/scripts/runtime/entry-catalog.mjs";
import { createSpellImporter } from "../module/scripts/runtime/importer.mjs";
import { StubDomElement } from "./helpers/dom-stub.mjs";

const snapshotId = "compose-import";
const settings = {
  activeSnapshotId: snapshotId, snapshotStorePath: "store", defaultNameMode: "zh", defaultDescriptionLanguage: "zh",
  localMechanicsReuseMode: "all", preferExternalAutomationOnImport: "player-and-standalone",
};
const identity = {
  key: "spell|xphb|signal", prop: "spell", source: "XPHB", rulesEdition: "2024",
  englishName: "Signal", chineseName: "信号", library: "official",
};
const record = {
  identity, pairingStatus: "bilingual", auditNotes: [],
  english: { name: "Signal", source: "XPHB", level: 1, school: "V", entries: ["Send a visible signal."] },
  chinese: { name: "信号", source: "XPHB", entries: ["发出一道信号。"] },
};
const source = { book: "XPHB", rules: "2024" };
const packUuid = (pack, id) => `Compendium.${pack}.Item.${id}`;
const pack = (collection, label, documents, calls = []) => ({
  collection, documentName: "Item", metadata: { label },
  async getIndex() {
    return new Map(documents.map(({ _id, type, name, img, system }) => [_id, {
      _id, type, name, img, system: { source: system.source, level: 1 },
    }]));
  },
  async getDocument(id) {
    calls.push(packUuid(collection, id));
    const doc = documents.find(doc => doc._id === id);
    // Real Document fields are not own enumerable properties. Only plain source data belongs in composition.
    return doc ? { toObject: () => structuredClone(doc) } : null;
  },
});
const spell = (id, extra = {}) => ({
  _id: id, name: "Signal", type: "spell", img: "icons/svg/book.svg", system: { source }, ...extra,
});

test("world import and its rendered preview credit book mechanics and a different pack's illustration", async () => {
  const bookId = "dnd-players-handbook.spells";
  const artId = "512-library.spells";
  const art = "modules/512-library/art/signal.webp";
  const loads = [];
  const book = pack(bookId, "玩家手册", [spell("book", { system: {
    source, activities: { bookSave: { _id: "bookSave", type: "save", name: "Save" } },
  } })], loads);
  const gallery = pack(artId, "法术图鉴", [spell("painting", { img: art })], loads);
  const writes = [];
  const importer = createSpellImporter({
    snapshotClient: {}, getSettings: () => settings, getPacks: () => [gallery, book],
    canCreateWorldItem: () => true, createItem: async data => { writes.push(data); return data; },
  });

  const prepared = await importer.prepareSpellDocument(record);
  assert.deepEqual(writes, [], "preview must not create a world document");
  assert.deepEqual(loads.sort(), [packUuid(artId, "painting"), packUuid(bookId, "book")]);
  const imported = await importer.importSpellData(prepared.document, "world", { externalHandover: prepared.provenance.externalHandover });
  assert.equal(writes.length, 1);
  assert.equal(imported.system.activities.bookSave.type, "save");
  assert.equal(imported.img, art);
  assert.match(imported.system.description.value, /发出一道信号/);
  assert.equal(imported.flags.neptunium.srdSourceUuid, packUuid(bookId, "book"));
  assert.equal(imported.flags.neptunium.sourcePackLabel, "玩家手册");
  assert.equal(imported.flags.neptunium.automationSource, "official-book");
  assert.equal(prepared.provenance.mechanics.uuid, packUuid(bookId, "book"));
  assert.equal(prepared.provenance.visual.source, "community-pack");
  assert.equal(prepared.provenance.visual.uuid, packUuid(artId, "painting"));

  const cn = JSON.parse(readFileSync(new URL("../module/lang/cn.json", import.meta.url), "utf8"));
  const t = suffix => cn[`NEPTUNIUM.${suffix}`];
  const box = buildDeliverySummary({
    el: (tag, text, className) => Object.assign(new StubDomElement(tag), { textContent: text, className }),
    t, tf: (key, data) => t(key).replace(/\{(\w+)\}/g, (_, k) => data[k]),
    pairingLabel: status => t(`Pairing.${status}`), pairingStatus: prepared.document.flags.neptunium.pairingStatus,
    automationSource: imported.flags.neptunium.automationSource, delivery: prepared.delivery,
  });
  assert.match(box.textContent, /机制底板：.*玩家手册/);
  assert.match(box.textContent, /美术素材：法术图鉴/);

  const illustration = {
    id: "signal.art", match: { prop: "spell", source: "XPHB", englishName: "Signal" },
    template: "patch", priority: "default", overrideSrd: false, params: { img: "icons/magic/light/flare.webp" },
  };
  const illustrated = await importer.prepareSpellDocument(record, { extraRecipes: [illustration] });
  assert.equal(illustrated.document.img, "icons/magic/light/flare.webp");
  assert.equal(illustrated.provenance.visual.recipeId, "signal.art");
  assert.equal(illustrated.provenance.visual.recipeOrigin, "api");
  assert.equal(illustrated.provenance.mechanics.uuid, packUuid(bookId, "book"));
  assert.equal(illustrated.document.flags.neptunium.recipeId, undefined);

  const recipes = await importer.prepareSpellDocument(record, { extraRecipes: [
    { id: "signal.mechanics", match: illustration.match, priority: "default", template: "smite",
      params: { label: { en: "Flash", zh: "闪光" }, damage: [{ formula: "2d6", type: "radiant" }] } },
    { ...illustration, priority: "errata", overrideSrd: true },
  ] });
  assert.equal(recipes.provenance.mechanics.recipeId, "signal.mechanics");
  assert.equal(recipes.document.flags.neptunium.recipeId, "signal.mechanics");
  assert.equal(recipes.provenance.visual.recipeId, illustration.id);
});

test("member adapter includes all reviewed peers and exact visible world copies, without guessing ambiguous names", async () => {
  const virtual = buildVirtualCompendiumUuid("spell", identity.key);
  const copy = (uuid, overrides = {}) => ({
    uuid, type: "spell", name: "信号", flags: { neptunium: { ...identity, snapshotId } }, ...overrides,
  });
  const old = copy("Item.old", { flags: { neptunium: { ...identity, snapshotId: "previous" } } });
  const reviewed = pack("publisher.gallery", "Publisher", [
    spell("a", { name: "图甲" }), spell("b", { name: "图乙" }), spell("wrongEdition", { name: "旧版", system: { source: { rules: "2014" } } }),
    spell("wrongType", { name: "装备", type: "equipment" }),
  ]);
  const peers = ["a", "b", "wrongEdition", "wrongType"].map(id => packUuid(reviewed.collection, id));
  const worldArt = "worlds/sample/signal.webp";
  const embedded = copy("Actor.hero.Item.spell", { flags: {}, img: worldArt, system: {
    source, activities: { worldMacro: { _id: "worldMacro", type: "utility" } },
  } });
  const ownedCopy = copy("Actor.hero.Item.copy");
  const skipped = [];
  const unreadable = pack("a-broken-pack.spells", "", [spell("stub")]);
  unreadable.getDocument = async () => { throw new Error("member removed after indexing"); };
  const catalog = createEntryCatalog({
    snapshotClient: {},
    getItems: () => [copy("Item.first"), copy("Item.second"), old, copy("Item.hidden", { visible: false })],
    getActors: () => [{ id: "hero", items: [embedded, ownedCopy] }, { id: "hidden", visible: false, items: [copy("Actor.hidden.Item.copy")] }],
    getPacks: () => [
      reviewed, unreadable, pack("ambiguous.items", "", [spell("duplicate1"), spell("duplicate2")]),
      ...[{ collection: "hidden.pack", visible: false }, { collection: "chris-premades.spells" },
        { collection: "cold.vault", metadata: { flags: { truesight: { delivery: "cold" } } } }].map(meta => ({
        ...meta, documentName: "Item", getIndex() { skipped.push(meta.collection); return new Map(); },
      })),
    ],
    getTruesightCatalog: () => ({
      read: seeds => {
        assert.deepEqual(new Set(seeds), new Set([virtual, "Item.first", "Item.second", ownedCopy.uuid]));
        return {
          entries: { [virtual]: { key: "group", status: "member" } },
          groups: { group: { members: [virtual, ...peers, embedded.uuid, "Item.hidden"] } },
        };
      },
    }),
  });
  const members = await catalog.resolveComposeMembers(describeSnapshotEntry(record), { snapshotId });
  assert.deepEqual(skipped, []);
  assert.deepEqual(members.filter(m => m.role === "world").map(m => m.uuid).sort(), [ownedCopy.uuid, embedded.uuid, "Item.first", "Item.second"]);
  assert.deepEqual(members.filter(m => m.packId === reviewed.collection).map(m => m.uuid).sort(), peers.slice(0, 3));
  assert.equal(members.find(m => m.uuid === peers[2]).rulesEdition, "2014"); // composition rejects even reviewed cross-edition art
  const missing = members.find(m => m.packId === unreadable.collection);
  assert.equal(missing.document, null);
  assert.equal(members.some(m => m.packId === "ambiguous.items"), false);
  assert.equal(members.filter(m => m.packId === reviewed.collection).every(m => m.role === "publisher-pack" && m.document.name), true);

  const preview = await createSpellImporter({ snapshotClient: {}, getSettings: () => settings, entryCatalog: catalog }).prepareSpellDocument(record);
  assert.deepEqual(preview.provenance.mechanics.rejected.find(r => r.uuid === peers[2]), { uuid: peers[2], reason: "edition-mismatch" });
  assert.equal(preview.provenance.visual.rejected.find(r => r.uuid === missing.uuid).reason, "missing-document");
  assert.equal(preview.provenance.visual.uuid, embedded.uuid);
  assert.equal(preview.document.img, worldArt);
  assert.equal(preview.document.flags.neptunium.srdSourceUuid ?? null, null);
  assert.equal(preview.provenance.mechanics.source, "english-structured");
  assert.equal(preview.document.system.activities.worldMacro, undefined);
  assert.ok(preview.delivery.existingWorldUuid);
});

test("a live declared edition supersedes a stale index; an unstamped body does not override the index with a UUID guess", async () => {
  const packId = "dnd5e.spells"; // Normally inferred as 2014, but this index row explicitly declares 2024.
  const donor = pack(packId, "SRD", [spell("signal")]);
  const img = "icons/magic/light/beam.webp";
  const uuid = packUuid(packId, "signal");
  let bodySource = { rules: "classic" };
  donor.getDocument = async () => ({ uuid, toObject: () => ({ ...spell("signal"), uuid, img, system: { source: bodySource } }) });
  const importer = createSpellImporter({ snapshotClient: {}, getSettings: () => settings, getPacks: () => [donor] });
  const mismatch = await importer.prepareSpellDocument(record);
  assert.notEqual(mismatch.document.img, img);
  assert.deepEqual(mismatch.provenance.visual.rejected, [{ uuid, reason: "edition-mismatch" }]);
  bodySource = {};
  const same = await importer.prepareSpellDocument(record);
  assert.equal(same.document.img, img);
  assert.equal(same.provenance.visual.uuid, uuid);
});

test("creation follows the edition-bound expectation and one-shot intent, not a second unconditional handover", async () => {
  const calls = [];
  let probeEdition = "2024";
  const importer = createSpellImporter({
    snapshotClient: {}, getSettings: () => settings, getPacks: () => [], canCreateWorldItem: () => true,
    getCprMedkitBridge: () => ({
      probeExternalAutomations: async () => ({ rulesEdition: probeEdition, available: true, sources: ["GPS"], preferredSource: "GPS" }),
      applyPreferredExternalAutomation: async () => calls.push("handover"),
    }),
    createItem: async data => { calls.push("created"); return data; },
  });
  for (const [edition, preference, override, status, expectHandover] of [
    ["2024", true, undefined, "pending", true], ["2024", true, false, "pending", false],
    ["2024", false, undefined, "available", false], ["2024", false, true, "available", true],
    ["2014", true, true, "edition-mismatch", false], ["unknown", true, true, "edition-unknown", false],
  ]) {
    probeEdition = edition;
    const prepared = await importer.prepareSpellDocument(record, { preferExternalAutomation: preference });
    assert.deepEqual(calls, []);
    assert.equal(prepared.provenance.externalHandover.status, status);
    assert.equal(prepared.document.flags.neptunium.automationSource, "english-structured");
    await importer.importSpellData(prepared.document, "world", { externalHandover: prepared.provenance.externalHandover, preferExternalAutomation: override });
    assert.deepEqual(calls.splice(0), expectHandover ? ["created", "handover"] : ["created"]);
  }
});

test("preview projects the selected actor's handover policy and never probes pack or managed targets", async () => {
  let probes = 0;
  const importer = createSpellImporter({
    snapshotClient: {}, getSettings: () => settings, getPacks: () => [],
    getActors: () => [{ id: "pc", type: "character" }, { id: "npc", type: "npc" }],
    getCprMedkitBridge: () => ({
      probeExternalAutomations: async () => { probes++; return { available: true, sources: ["GPS"], preferredSource: "GPS" }; },
    }),
  });
  for (const [opts, expected] of [
    [{ targetId: "actor:pc" }, "pending"], [{ targetId: "actor:npc" }, "available"],
    [{ targetId: "pack:world.archive" }, "unavailable"], [{ skipExternalProbe: true }, "unavailable"],
  ]) {
    const result = await importer.prepareSpellDocument(record, opts);
    assert.equal(result.provenance.externalHandover.status, expected);
    assert.equal(result.delivery.externalHandoverStatus, expected);
  }
  assert.equal(probes, 2);
});
