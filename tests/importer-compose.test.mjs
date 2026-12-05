import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { computeNeptuniumMedkitVersion } from "../module/scripts/domain/cpr-medkit.mjs";
import { createCprMedkitBridge } from "../module/scripts/runtime/cpr-medkit-bridge.mjs";
import { buildVirtualCompendiumUuid } from "../module/scripts/domain/ecosystem.mjs";
import { convertSpellRecord } from "../module/scripts/domain/spell-converter.mjs";
import { catalogFixture } from "./helpers/truesight-catalog.mjs";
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
  getIndex() { assert.fail("member loading must not index an installed pack"); },
  async getDocument(id) {
    calls.push(packUuid(collection, id));
    const doc = documents.find(doc => doc._id === id);
    // Real Document fields are not own enumerable properties. Only plain source data belongs in composition.
    return doc ? { visible: doc.visible, toObject: () => structuredClone(doc) } : null;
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
  const gallery = pack(artId, "法术图鉴", [spell("painting", { img: art }), spell("namesake")], loads);
  const srd = pack("dnd5e.spells24", "SRD", [spell("srd")], loads);
  const publisher = pack("publisher.spells", "Publisher", [spell("publisher")], loads);
  const installed = new Map([gallery, book, publisher, srd].map(p => [p.collection, p]));
  installed.values = () => assert.fail("the Foundry collection should be addressed by group member UUID, not enumerated");
  const catalog = catalogFixture([[identity.key, "2024", packUuid(bookId, "book"), packUuid(srd.collection, "srd"),
    packUuid(publisher.collection, "publisher"), packUuid(artId, "painting"), "Item.world"]], "unreviewed");
  const writes = [];
  const importer = createSpellImporter({
    snapshotClient: {}, getSettings: () => settings, getPacks: () => installed,
    getTruesightCatalog: () => catalog, getItems: () => [{ uuid: "Item.world", name: "Signal", type: "spell", system: { source } }],
    canCreateWorldItem: () => true, createItem: async data => { writes.push(data); return data; },
  });

  const prepared = await importer.prepareSpellDocument(record);
  assert.deepEqual(writes, [], "preview must not create a world document");
  assert.deepEqual(loads.sort(), [packUuid(artId, "painting"), packUuid(bookId, "book"), packUuid(srd.collection, "srd"),
    packUuid(publisher.collection, "publisher")].sort(), "the unreviewed world already has deterministic members, not the gallery namesake");
  assert.deepEqual(prepared.provenance.mechanics.rejected.map(r => r.uuid).sort(),
    [packUuid(srd.collection, "srd"), packUuid(publisher.collection, "publisher"), packUuid(artId, "painting"), "Item.world"].sort());
  assert.equal(prepared.delivery.existingWorldUuid, "Item.world");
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

test("Medkit composes the same three dimensions as a non-handed-over import, without re-entering the installed wrapper", async t => {
  const book = pack("dnd-players-handbook.spells", "PHB", [spell("book", { system: { source,
    activities: { bookSave: { _id: "bookSave", type: "save", name: "Book save" } } } })]);
  const art = pack("gallery.spells", "Gallery", [spell("art", { img: "modules/gallery/signal.webp" })]);
  const live = { uuid: "Actor.player.Item.signal", documentName: "Item", name: "Renamed spell", type: "spell",
    system: { source }, toObject: () => ({ name: "Renamed spell", type: "spell" }) };
  const virtual = buildVirtualCompendiumUuid("spell", identity.key);
  const group = [identity.key, "2024", live.uuid, packUuid(book.collection, "book"), packUuid(art.collection, "art")];
  let catalog = catalogFixture([group], "unreviewed");
  let recordReads = 0;
  const delivered = [];
  const importer = createSpellImporter({
    snapshotClient: { fetchSpellIndex: async () => [{ ...identity, bucket: "42" }],
      fetchSpellRecord: async (_store, _id, key, bucket) => {
        assert.equal(key, identity.key); assert.equal(bucket, "42"); recordReads++; return record;
      } },
    getSettings: () => settings, getPacks: () => [book, art], getTruesightCatalog: () => catalog,
    lookupVirtualEntry: uuid => uuid === virtual ? identity : null,
    getCprMedkitBridge: () => bridge, canCreateWorldItem: () => true,
    createItem: async data => { delivered.push(data); return data; },
  });
  const cu = { getAllAutomations: async () => [{ source: "gambits-premades", priority: 10, document: {} }] };
  const bridge = createCprMedkitBridge({ importer, getSettings: () => ({ ...settings, medkitProviderScope: "all" }),
    getCprGlobal: () => ({ utils: { compendiumUtils: cu, itemUtils: { isUpToDate: async () => -1 } } }), isCprModuleActive: () => true });
  assert.equal(bridge.install(), true);
  t.after(() => bridge.stop());

  const preview = await importer.prepareSpellDocument(record, { preferExternalAutomation: false });
  assert.equal(preview.provenance.externalHandover.status, "available", "a user may still opt into GPS on a normal import");
  const imported = await importer.importSpellData(preview.document, "world", { externalHandover: preview.provenance.externalHandover });
  assert.equal(imported.flags.neptunium.automationSource, "official-book");
  assert.equal(imported.system.activities.bookSave.type, "save");
  assert.equal(imported.img, "modules/gallery/signal.webp");
  assert.match(imported.system.description.value, /发出一道信号/);

  const enumerate = cu.getAllAutomations.bind(cu);
  let reentries = 0;
  cu.getAllAutomations = () => { reentries++; assert.fail("candidate assembly called the wrapped getAllAutomations"); };
  const version = computeNeptuniumMedkitVersion(imported);
  assert.match(version, /^official-book\+[0-9a-f]{8}$/);
  const native = convertSpellRecord(record, { snapshotId }).document;
  assert.notEqual(version, computeNeptuniumMedkitVersion(native));
  const applied = { ...imported, uuid: "Item.own" };
  const own = await bridge.resolveNeptuniumCandidate(applied, { rules: "modern" });
  assert.equal(own.version, version);
  const payload = own.document.toObject();
  assert.equal(payload.name, imported.name);
  assert.deepEqual(payload.system, imported.system); // text + mechanics (including the official activity)
  assert.deepEqual(payload.effects, imported.effects);
  assert.equal(payload.img, imported.img);
  assert.deepEqual(payload.flags.neptunium, imported.flags.neptunium);

  const candidates = await enumerate(live, { rules: "modern" });
  assert.deepEqual(candidates.map(c => c.source), ["gambits-premades", "neptunium"]);
  assert.equal(candidates[1].version, version, "fingerprint the composed mechanics before removing an unclaimed identity");
  assert.equal(candidates[1].document.toObject().flags.neptunium, undefined);
  assert.equal(await bridge.resolveNeptuniumCandidate(live, { rules: "legacy" }), null);
  assert.deepEqual(bridge.getStatus().identificationIssues, []);
  assert.equal(recordReads, 2);
  assert.equal(delivered.length, 1);

  // The same live UUID is now unresolved. Neither the warm candidate nor an exact name & book may bypass C7.
  live.name = "Signal";
  for (const [projection, reason, memberStatus] of [
    [catalogFixture([group], "not-ready"), "truesight-not-ready"],
    [catalogFixture([[live.uuid, "2024", "Item.peer"]]), "no-neptunium-member"],
    [catalogFixture([[...group, buildVirtualCompendiumUuid("spell", "spell|xphb|other")]]), "multiple-neptunium-members"],
    [catalogFixture([]), "not-grouped", "not-indexed"],
  ]) {
    catalog = projection;
    assert.deepEqual((await enumerate(live, { rules: "modern" })).map(c => c.source), ["gambits-premades"]);
    assert.deepEqual(bridge.getStatus().identificationIssues, [{ uuid: live.uuid, name: live.name, reason, ...(memberStatus && { memberStatus }) }]);
  }
  catalog = catalogFixture([group]);
  assert.ok(await bridge.resolveNeptuniumCandidate(live));
  assert.deepEqual(bridge.getStatus().identificationIssues, []);
  assert.equal(recordReads, 2, "re-identify before using the LRU; misses must not load shards");
  bridge.onTruesightChanged({ changes: ["publication"] }); // GM publication rights do not affect a donor.
  assert.equal((await bridge.resolveNeptuniumCandidate(live)).version, version);
  assert.equal(recordReads, 2);
  catalog = catalogFixture([[identity.key, "2024", live.uuid]]);
  bridge.onTruesightChanged({ changes: ["access"] });
  const withoutDonors = await bridge.resolveNeptuniumCandidate(live);
  assert.equal(withoutDonors.version, computeNeptuniumMedkitVersion(native));
  assert.equal(withoutDonors.document.img, native.img);
  assert.equal(recordReads, 3, "the same identity must not retain mechanics or artwork from now-invisible members");
  assert.equal(reentries, 0, "a swallowed probe failure would also be a recursion path");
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
  // The virtual UUID and an owned embedded Item reach different groups. An old/hidden copy must not seed either.
  const blocked = [
    { collection: "hidden.pack", visible: false }, { collection: "chris-premades.spells" },
    { collection: "gambits-premades.spells" }, { collection: "midi-item-showcase-community.spells" },
    { collection: "other.fallback", metadata: { flags: { truesight: { delivery: "fallback" } } } },
    { collection: "cold.vault", metadata: { flags: { truesight: { delivery: "cold" } } } },
    { collection: "boss-loot-assets-premium.icons" }, { collection: "neptunium.spells" },
  ].map(meta => ({ ...meta, documentName: "Item", getDocument() { skipped.push(meta.collection); return spell("blocked"); } }));
  const hiddenDoc = pack("publisher.hidden", "", [spell("masked", { visible: false })]);
  const ungrouped = pack("dnd-namesake.spells", "", [spell("identical")], skipped);
  const projection = catalogFixture([
    [identity.key, "2024", ...peers, packUuid(unreadable.collection, "stub"), packUuid(hiddenDoc.collection, "masked"),
      ...blocked.map(p => packUuid(p.collection, "blocked")), "Item.hidden", "Actor.hidden.Item.copy", "Actor.limited.Item.copy"],
    [ownedCopy.uuid, "2024", embedded.uuid],
    [old.uuid, "2024", packUuid(ungrouped.collection, "identical")],
  ]);
  const catalog = createEntryCatalog({
    snapshotClient: {},
    getItems: () => [copy("Item.first"), copy("Item.second"), old, copy("Item.hidden", { visible: false })],
    getUser: () => ({ id: "player" }),
    getActors: () => [
      { id: "hero", testUserPermission: (user, permission) => user.id === "player" && permission === "OBSERVER", items: [embedded, ownedCopy] },
      { id: "hidden", visible: false, items: [copy("Actor.hidden.Item.copy")] },
      { id: "limited", visible: true, testUserPermission: () => false, get items() { assert.fail("LIMITED may not inspect inventory"); } },
    ],
    getPacks: () => [reviewed, unreadable, hiddenDoc, ungrouped, ...blocked],
    getTruesightCatalog: () => projection,
  });
  const members = await catalog.resolveComposeMembers(identity, { snapshotId, expectedType: "spell" });
  assert.deepEqual(projection.calls, [[virtual, "Item.first", "Item.second", ownedCopy.uuid]]);
  assert.deepEqual(skipped, []);
  assert.equal(members.length, 8, "only four world rows, three publisher rows and the vanished member");
  assert.deepEqual(members.filter(m => m.role === "world").map(m => m.uuid).sort(), [ownedCopy.uuid, embedded.uuid, "Item.first", "Item.second"]);
  assert.deepEqual(members.filter(m => m.packId === reviewed.collection).map(m => m.uuid).sort(), peers.slice(0, 3));
  assert.equal(members.find(m => m.uuid === peers[2]).rulesEdition, "2014"); // composition rejects even reviewed cross-edition art
  const missing = members.find(m => m.packId === unreadable.collection);
  assert.equal(missing.document, null);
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

test("a live declared edition supersedes stale catalog rules; an unstamped member uses its own projected edition", async () => {
  const packId = "dnd5e.spells"; // A package name or another group member is not evidence of this document's edition.
  const donor = pack(packId, "SRD", [spell("signal")]);
  const img = "icons/magic/light/beam.webp";
  const uuid = packUuid(packId, "signal");
  let bodySource = { rules: "classic" };
  const projection = catalogFixture([[identity.key, "2024", uuid]]);
  donor.getDocument = async () => ({ uuid, toObject: () => ({ ...spell("signal"), uuid, img, system: { source: bodySource } }) });
  const importer = createSpellImporter({ snapshotClient: {}, getSettings: () => settings, getPacks: () => [donor],
    getTruesightCatalog: () => projection });
  const mismatch = await importer.prepareSpellDocument(record);
  assert.notEqual(mismatch.document.img, img);
  assert.deepEqual(mismatch.provenance.visual.rejected, [{ uuid, reason: "edition-mismatch" }]);
  bodySource = {};
  const same = await importer.prepareSpellDocument(record);
  assert.equal(same.document.img, img);
  assert.equal(same.provenance.visual.uuid, uuid);
  projection.getMember(uuid).rules = "2014"; // Group still says 2024. Do not cache a previous decision.
  assert.deepEqual((await importer.prepareSpellDocument(record)).provenance.visual.rejected, [{ uuid, reason: "edition-mismatch" }]);
});

test("inactive, not-ready or failed catalog: preview and import keep the native conversion, not even stale copy artwork", async () => {
  const external = pack("dnd5e.spells24", "", [spell("signal")]);
  const copy = { uuid: "Item.ours", name: "Edited copy", type: "spell", img: "worlds/custom.webp",
    flags: { neptunium: { prop: identity.prop, key: identity.key, snapshotId } } };
  const base = convertSpellRecord(record, { snapshotId, nameMode: "zh", descriptionLanguage: "zh" }).document;
  const notReady = catalogFixture([[identity.key, "2024", packUuid(external.collection, "signal")]], "not-ready");
  const failed = { getStatus: () => ({ status: "ready" }), read() { throw Error("index unavailable"); } };
  const becameUnavailable = { ...catalogFixture([[identity.key, "2024", packUuid(external.collection, "signal")]], "not-ready"),
    getStatus: () => ({ status: "ready" }) };
  for (const truesight of [null, notReady, failed, becameUnavailable]) {
    let packReads = 0;
    const catalog = createEntryCatalog({
      snapshotClient: {}, getTruesightCatalog: () => truesight, getPacks: () => { packReads++; return [external]; },
      getItems: () => [copy, { ...copy, uuid: "Item.other", flags: {} },
        { ...copy, uuid: "Item.hidden", visible: false }],
    });
    const members = await catalog.resolveComposeMembers(identity, { snapshotId });
    assert.deepEqual(members.map(({ role, uuid }) => [role, uuid]), [["world", copy.uuid]]);
    const importer = createSpellImporter({ snapshotClient: {}, getSettings: () => settings, entryCatalog: catalog,
      canCreateWorldItem: () => true, createItem: async data => data });
    const { document, delivery } = await importer.prepareSpellDocument(record);
    const imported = await importer.importSpellData(document);
    assert.deepEqual(imported.system, base.system);
    assert.equal(imported.name, base.name);
    assert.equal(imported.img, base.img);
    assert.equal(delivery.mechanicsSource, "english-structured");
    assert.equal(delivery.mechanicsUuid, null);
    assert.deepEqual(delivery.visualSources.map(v => v.source), ["base"]);
    assert.equal(delivery.existingWorldUuid, copy.uuid);
    assert.equal(packReads, 0);
  }
  assert.deepEqual(notReady.calls, [], "a known not-ready index is not awaited");
  assert.equal(becameUnavailable.calls.length, 2, "ignore a projection that became unreadable after getStatus");
});

test("default module adapter ignores a disabled or incompatible catalog and reloads the current projection for each request", async t => {
  const installedGame = Object.getOwnPropertyDescriptor(globalThis, "game");
  t.after(() => { if (installedGame) Object.defineProperty(globalThis, "game", installedGame); else delete globalThis.game; });
  const p = pack("dnd5e.spells24", "SRD", [spell("grouped")]);
  const uuid = packUuid(p.collection, "grouped");
  const mod = { active: false, api: { apiVersion: 1, catalog: catalogFixture([[identity.key, "2024", uuid]]) } };
  Object.defineProperty(globalThis, "game", { configurable: true, value: { modules: new Map([["truesight", mod]]) } });
  const catalog = createEntryCatalog({ snapshotClient: {}, getPacks: () => [p] });
  const read = async () => (await catalog.resolveComposeMembers(identity, { snapshotId })).map(m => m.uuid);
  assert.deepEqual(await read(), []);
  mod.active = true;
  mod.api.apiVersion = 2;
  assert.deepEqual(await read(), []);
  assert.deepEqual(mod.api.catalog.calls, []);
  mod.api.apiVersion = 1;
  assert.deepEqual(await read(), [uuid]);
  mod.api.catalog = catalogFixture([]); // Permissions or effective membership changed.
  assert.deepEqual(await read(), []);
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
    [{ targetId: "pack:world.archive" }, "not-applicable"], [{ externalAutomation: "excluded" }, "not-applicable"],
  ]) {
    const result = await importer.prepareSpellDocument(record, opts);
    assert.equal(result.provenance.externalHandover.status, expected);
    assert.equal(result.delivery.externalHandoverStatus, expected);
    if (expected === "not-applicable") {
      assert.equal(result.provenance.externalHandover.probe, null);
      assert.equal(result.delivery.externalAutomation, null);
    }
  }
  assert.equal(probes, 2);
});

test("reverse lookup follows one published fallback UUID (including shared packs), or returns a reason without guessing", async () => {
  const entry = { key: "subclassFeature|phb|fighter:phb:3|improved critical", prop: "subclassFeature", source: "PHB", rulesEdition: "2014" };
  const virtual = buildVirtualCompendiumUuid(entry.prop, entry.key);
  const world = { uuid: "Actor.fighter.Item.improved", documentName: "Item" };
  let projection = catalogFixture([[world.uuid, "2014", virtual, virtual, "Compendium.other.fallback.Item.notOurs"]], "unreviewed");
  let indexFailure = true;
  const { resolveSnapshotEntryForDocument: resolve } = createEntryCatalog({
    getTruesightCatalog: () => projection, resolveActiveSnapshotContext: async () => ({ storePath: "store", snapshotId }),
    lookupVirtualEntry: uuid => uuid === virtual ? entry : null,
    snapshotClient: { async fetchEntityIndex(_store, _id, prop) {
      assert.equal(prop, "subclassFeature", "the features pack's default prop is NOT the recognized row's prop");
      if (indexFailure) throw Error("offline");
      return [entry];
    } },
  });
  assert.equal((await resolve(world)).reason, "snapshot-index-failed");
  indexFailure = false;
  const hit = await resolve(world);
  assert.deepEqual(hit, { resolved: true, via: "truesight", snapshotId, key: entry.key, prop: entry.prop, entry });
  hit.entry.key = "caller edit";
  assert.equal((await resolve(world)).entry.key, entry.key);
  projection = catalogFixture([[world.uuid, "2014", virtual, buildVirtualCompendiumUuid("feat", "unpublished")]], "ready");
  assert.equal((await resolve(world)).reason, "multiple-neptunium-members", "do not discard stale peers to manufacture uniqueness");

  const own = { ...world, flags: { neptunium: { schemaVersion: 1, key: entry.key, prop: entry.prop, snapshotId: "older" } } };
  const reads = projection.calls.length;
  assert.equal((await resolve(own)).via, "provenance");
  assert.equal((await resolve({ ...own, documentName: "RollTable" })).reason, "document-type-mismatch");
  assert.equal((await resolve({ ...own, flags: { neptunium: { ...own.flags.neptunium, key: "removed" } } })).reason, "missing-in-snapshot");
  assert.equal((await resolve({ ...own, flags: { neptunium: { schemaVersion: 2, key: entry.key } } })).reason, "invalid-identity");
  assert.equal((await resolve({}, { includeUnclaimed: false })).reason, "unclaimed-disabled");
  assert.equal((await resolve({})).reason, "missing-document-uuid");
  assert.equal(projection.calls.length, reads, "own claims and disabled unclaimed lookup never consult Truesight");
});
