import test from "node:test";
import assert from "node:assert/strict";
import { buildSnapshotArtifacts } from "../module/scripts/domain/builder/snapshot-builder.mjs";
import { loadUniCorpusFromFS } from "../module/scripts/domain/builder/source-loader.mjs";
import { filterSpellIndex, extractSpellFacets, sortSpellIndex } from "../module/scripts/domain/spell-index.mjs";
import { filterMonsterIndex, extractMonsterFacets } from "../module/scripts/domain/monster-index.mjs";
import { convertSpellRecord } from "../module/scripts/domain/spell-converter.mjs";
import { convertMonsterRecord } from "../module/scripts/domain/monster-converter.mjs";
import { convertClassRecord, convertSubclassRecord } from "../module/scripts/domain/class-converter.mjs";
import { convertRaceRecord, convertBackgroundRecord } from "../module/scripts/domain/origin-converter.mjs";
import { convertTableRecord, convertJournalRecord } from "../module/scripts/domain/table-journal-converter.mjs";
import { reconstructSpellIndexShape, reconstructMonsterIndexShape, reconstructGenericEntityIndexShape } from "../module/scripts/domain/ecosystem.mjs";
import { renderEntityRecordToBabeleEntry } from "../tools/lib/babele/gap-generator.mjs";
import { describeSnapshotEntry } from "../module/scripts/domain/entry-correspondence.mjs";
import { formatSpellReviewMarkdown } from "../module/scripts/runtime/spell-review.mjs";
import { createSnapshotClient } from "../module/scripts/runtime/snapshot-client.mjs";
import { buildSnapshotTranslationIndex, matchDocumentToSnapshotIndex } from "../tools/lib/babele/gap-matcher.mjs";
import {
  makeGenericRecordFromShorthand,
  makeMonsterRecordFromShorthand,
  makeSpellRecordFromShorthand,
  makeUniCorpusFS,
  makeUniRecord,
  makeV2Manifest,
} from "./helpers/uni-fixture.mjs";

const opts = { snapshotId: "proof", nameMode: "zh", descriptionLanguage: "zh" };
const record = (prop, english, chinese) => {
  const base = {
    source: "HB",
    library: "third-party",
    rulesEdition: "unknown",
    english,
    chinese,
  };
  if (prop === "spell") return makeSpellRecordFromShorthand(base);
  if (prop === "monster") return makeMonsterRecordFromShorthand(base);
  return makeGenericRecordFromShorthand(prop, base);
};

async function buildIndexFromUni(files, entityType) {
  const corpusData = await loadUniCorpusFromFS({
    fs: makeUniCorpusFS({
      "catalog/sources.json": [{ id: "HB", abbreviation: "HB", title: { en: "Homebrew", zh: "自制" }, edition: "unknown", origin: "homebrew" }],
      ...files,
    }),
    entityTypes: [entityType],
  });
  const built = await buildSnapshotArtifacts({ snapshotId: "snap-rf", entityTypes: [entityType], corpusData });
  return JSON.parse(built.files.get(`index/${entityType}.json`) ?? "[]");
}

test("missing spell level survives the builder, facets, both sorts and delivery, unlike a real cantrip", async () => {
  const index = await buildIndexFromUni({
    "entities/spells/by-level/level-0.json": [
      makeUniRecord({ kind: "spell", source: "HB", edition: "unknown", library: "third-party", stats: { components: { material: true } }, en: { name: "No level", materialText: ["chalk"] } }),
      makeUniRecord({ kind: "spell", source: "HB", edition: "unknown", library: "third-party", stats: { level: 0, school: "V", components: { material: true, materialCostCp: 0, materialConsumed: false } }, en: { name: "Zero" } }),
      makeUniRecord({ kind: "spell", source: "HB", edition: "unknown", library: "third-party", stats: { level: 1, school: "A" }, en: { name: "One" } }),
    ],
  }, "spell");
  const missing = index.find(r => r.englishName === "No level");
  const zero = index.find(r => r.englishName === "Zero");
  assert.equal(missing.level, null);
  assert.deepEqual(extractSpellFacets(index).levels, [0, 1, "unknown"]);
  assert.deepEqual(filterSpellIndex(index, { level: 0 }), [zero]);
  assert.deepEqual(filterSpellIndex(index, { level: "unknown" }), [missing]);
  for (const mark of [missing, { ...missing, level: undefined }]) {
    assert.equal("level" in reconstructSpellIndexShape(mark).system, false);
    for (const dir of ["asc", "desc"]) assert.equal(sortSpellIndex([mark, zero], "level-" + dir).at(-1), mark);
  }
  assert.equal("materials" in reconstructSpellIndexShape(missing).system, false);
  const mater = m => convertSpellRecord(record("spell", { name:"Chalk",level:1,school:"V",components:{m} },null),opts).document;
  assert.equal(mater({text:"chalk"}).system.materials.cost,undefined);
  assert.ok(mater({text:"chalk"}).flags.neptunium.missingSourceFields.includes("materialConsumed"));
  assert.equal(mater({cost:0,consume:false}).system.materials.cost,0);
  assert.deepEqual(reconstructSpellIndexShape(zero).system.materials, { cost: 0, consumed: false });
  const result = convertSpellRecord(record("spell", { name: "No level", entries: ["A spark."] }, null), opts);
  assert.equal("level" in result.document.system, false);
  assert.equal(result.document.name, "No level");
  assert.deepEqual(result.document.flags.neptunium.missingSourceFields, ["level", "school"]);
  assert.equal(result.document.flags.neptunium.textLanguage, "en");
  assert.equal(result.degraded, true);
  assert.ok(result.warnings.some(v => v.code === "spell-level-missing"));
  assert.deepEqual(convertSpellRecord(record("spell", { name: "Zero", level: 0, school: "V", entries: ["A spark."] }, null), opts).document.system.level, 0);
});

test("monster CR zero, real size and action count are evidence; absent fields are not; English actions and lair stay English in Chinese mode", async () => {
  const index = await buildIndexFromUni({
    "entities/monsters/by-type/beast.json": [
      makeUniRecord({ kind: "monster", source: "HB", edition: "unknown", library: "third-party", stats: {}, en: { name: "Unstated", legendary: [{ name: ["Claw"], entries: [] }] } }),
      makeUniRecord({ kind: "monster", source: "HB", edition: "unknown", library: "third-party", stats: { cr: 0, sizes: ["M"], creatureType: { primary: "beast" }, legendaryActionsCount: 0 }, en: { name: "Zero" } }),
    ],
  }, "monster");
  const blank = index.find(x => x.englishName === "Unstated"), zero = index.find(x => x.englishName === "Zero");
  assert.deepEqual(filterMonsterIndex([{...blank,cr:"Unknown"}], {cr:"unknown"}).map(x=>x.key), [blank.key]);
  assert.equal(blank.crNumeric, null); assert.equal(blank.size, ""); assert.equal(zero.crNumeric, 0); assert.equal(zero.cr, "0");
  for (const [facet, optsKey] of [["cr", "crs"], ["size", "sizes"], ["type", "types"]]) {
    assert.ok(extractMonsterFacets(index)[optsKey].includes("unknown"));
    assert.deepEqual(filterMonsterIndex(index, { [facet]: "unknown" }), [blank]);
  }
  assert.equal(reconstructMonsterIndexShape(blank).system.resources, undefined);
  assert.equal(reconstructMonsterIndexShape(zero).system.resources, undefined);
  const r = makeMonsterRecordFromShorthand({
    source: "HB",
    library: "third-party",
    rulesEdition: "unknown",
    english: { name: "Unstated", action: [{ name: "Claw", entries: ["{@atk mw,rw} {@h}1 damage."] }] },
    chinese: null,
    legendaryGroup: { english: { lairActions: ["Water rises."] } },
  });
  const { document: actor } = convertMonsterRecord(r, opts);
  assert.equal(actor.name, "Unstated");
  assert.match(actor.system.details.biography.value, /Lair Actions.*Water rises/s);
  assert.match(actor.items[0].system.description.value, /Attack:.*Hit:/s);
  assert.doesNotMatch([actor.system.details.biography.value, ...actor.items.map(i => i.name + i.system.description.value)].join(""), /\p{Script=Han}/u);
  assert.ok(actor.flags.neptunium.missingSourceFields.includes("size"));
});

test("localized identifiers and class qualifiers are not English names; advancement levels must be declared", () => {
  const cls = convertClassRecord(record("class", null, { name: "战士" }), opts).document;
  const r = record("subclass", null, { name: "勇士", className: "战士" });
  r.identity.qualifier = "fighter@phb"; // old key is not an English source
  assert.equal(describeSnapshotEntry(r).ownerContext.classIdentifier, null);
  assert.equal(describeSnapshotEntry({...r,name:"D-01"}).englishName, null, "a Latin display label is not an English source");
  const sub = convertSubclassRecord(r, opts).document;
  assert.match(cls.system.identifier, /^class-[\da-f]{8}$/);
  assert.equal(sub.system.classIdentifier, cls.system.identifier);
  for (const doc of [cls, sub]) {
    assert.equal(doc.flags.neptunium.englishName, null);
    assert.ok(!doc.flags.babele?.originalName && !doc.originalName);
  }
  assert.equal(cls.system.hd, undefined);
  assert.ok(!cls.system.advancement.some(a => ["Subclass", "AbilityScoreImprovement"].includes(a.type)));
  const virtual = reconstructGenericEntityIndexShape({ ...r.identity, prop: "subclass", pairingStatus: "zh-only", className: "战士" });
  assert.ok(!virtual.system.identifier && !virtual.system.classIdentifier && !virtual.flags.babele?.originalName);
  const explicit = convertClassRecord(record("class", { name: "Fighter", hd: { faces: 10 } }, { name: "战士" }), opts).document;
  assert.equal(explicit.system.identifier, "fighter"); assert.equal(explicit.system.hd.denomination, "d10");
  const race = convertRaceRecord(record("race", null, { name: "新人" }), opts).document;
  assert.ok(!race.system.advancement.some(a => a.type === "Size")); assert.equal(race.system.movement.walk, null);
  assert.equal(race.system.type, undefined);
  const broken = convertClassRecord(record("class",{name:"Scout",classFeatures:["Training|Scout|HB"]},null),opts).document;
  assert.ok(broken.flags.neptunium.missingSourceFields.includes("featureRef"));
});

test("journal/table and equipment captions follow the side supplying the text, including partial translations", () => {
  const en = { name: "Example", entries: ["{@h}A result."] }, zh = { name: "示例" };
  const jr = convertJournalRecord(record("condition", en, zh), opts).document;
  assert.match(jr.pages[0].text.content, /Category: .*Condition.*Hit:.*A result/s);
  assert.doesNotMatch(jr.pages[0].text.content, /类别|命中/);
  assert.ok(jr.flags.neptunium.missingSourceFields.includes("chineseText"));
  const jz = convertJournalRecord(record("condition", null, { ...zh, entries: ["{@h}结果。"] }), { ...opts, descriptionLanguage: "en" }).document;
  assert.match(jz.pages[0].text.content, /类别.*命中/s);
  const action = convertJournalRecord(record("action", null, {name:"试探",time:[{number:1,unit:"action"}],entries:["测试。"]}), opts).document;
  assert.match(action.pages[0].text.content,/1 动作/);
  const table = convertTableRecord(record("table", { ...en, colLabels: ["1d3","Result"], rows: [[1,"{@h}One"], [2,"{@h}Two"], []] }, { ...zh, rows: [[1,"{@h}一"]] }), opts).document;
  assert.equal(table.results.length, 3);
  assert.match(table.results[0].name, /命中/); assert.match(table.results[1].name, /Hit: Two/);
  assert.equal(table.results[2].description, ""); assert.ok(table.flags.neptunium.missingSourceFields.includes("tableRow")); assert.ok(table.flags.neptunium.missingSourceFields.includes("tableRange"));
  const bg = convertBackgroundRecord(record("background", { ...en, startingEquipment: [{ _: ["pouch|PHB"] }] }, null), opts).document;
  assert.match(bg.system.description.value, /Starting Equipment/);
  assert.doesNotMatch(bg.system.description.value, /起始装备|或/);
});

test("an offline translation requires both real language sides and exact book correspondence; no entries for a single side", () => {
  const en = { name: "Refrain", entries: ["Sing."] }, zh = { name: "叠句", ENG_name: "Refrain", entries: ["歌唱。"] };
  const doc = { name: en.name, sourceBook: "HB", docType: "Item", subtype: "spell" };
  for (const r of [record("spell", en, null), record("spell", null, zh)]) {
    assert.equal(renderEntityRecordToBabeleEntry("spell", r, doc), null);
    const idx = buildSnapshotTranslationIndex({ spells: [{ ...r.identity, pairingStatus: r.pairingStatus, library: "ours" }] });
    assert.equal(matchDocumentToSnapshotIndex(doc, idx).matched, false);
  }
  const ok = record("spell", en, zh);
  assert.equal(renderEntityRecordToBabeleEntry("spell", ok, doc).name, "叠句");
  assert.equal(renderEntityRecordToBabeleEntry("spell", { ...ok, uni: { ...ok.uni, text: { zh: ok.uni.text.zh } } }, doc), null);
  const zr = {name:"诗人",action:[{name:"甲",ENG_name:"Sing"},{name:"乙",ENG_name:"Sing"}]};
  const embedded = renderEntityRecordToBabeleEntry("monster",record("monster",{name:"Bard"},zr),{name:"Bard",embeddedItems:[{name:"Sing"}]});
  assert.equal(embedded.items,undefined);
  const idx = buildSnapshotTranslationIndex({ spells: [{ ...ok.identity, pairingStatus: "bilingual" }] });
  assert.equal(matchDocumentToSnapshotIndex(doc, idx).matched, true);
  assert.equal(matchDocumentToSnapshotIndex({ ...doc, sourceBook: "OTHER" }, idx).matched, false);
});

test("Snapshot v2 client stays strictly lazy (no shard probing) and rejects legacy v1 manifests", async () => {
  const calls = [];
  const manifest = makeV2Manifest({
    id: "snap",
    entityTypes: ["spell", "monster", "race"],
    counts: { total: 4, bilingual: 0, enOnly: 4, zhOnly: 0, withSideData: 0 },
  });
  const rows = [
    { key: "spell:hb:zero", level: 0, materialCost: 0, materialConsumed: false, bucket: "01" },
    { key: "spell:hb:blank", level: null, bucket: "01" },
  ];
  const files = {
    "manifest.json": manifest,
    "index/spell.json": rows,
    "index/monster.json": [{ key: "monster:hb:m", size: "M", cr: "0", crNumeric: 0, bucket: "01" }],
    "index/race.json": [{ key: "species:hb:r", prop: "race", bucket: "01" }],
  };
  const client = createSnapshotClient({ fetchImpl: async url => {
    const key = url.split("/snap/")[1]; calls.push(key);
    return { ok: key in files, status: key in files ? 200 : 404, json: async () => structuredClone(files[key]) };
  } });
  const spells = await client.fetchSpellIndex("store", "snap");
  assert.deepEqual(filterSpellIndex(spells, { level: 0 }).map(x => x.key), ["spell:hb:zero"]);
  assert.deepEqual(filterSpellIndex(spells, { level: "unknown" }).map(x => x.key), ["spell:hb:blank"]);
  assert.deepEqual(spells.map(x => x.materialCost), [0, undefined]);
  assert.ok(!calls.some(x => x.startsWith("shards/")));
  const monsters = await client.fetchMonsterIndex("store", "snap");
  assert.equal(monsters[0].crNumeric, 0);
  assert.ok(!calls.some(x => x.startsWith("shards/")));

  // Legacy v1 manifest is rejected cleanly
  files["manifest.json"] = { ...manifest, schemaVersion: 1 };
  client.clearCache();
  await assert.rejects(() => client.fetchManifest("store", "snap"), /schemaVersion|manifest|invalid/i);

  delete files["index/spell.json"];
  files["manifest.json"] = manifest;
  client.clearCache();
  await client.fetchManifest("store", "snap");
  await assert.rejects(() => client.fetchSpellIndex("store", "snap"), /404/);
});

test("a review row without an index entry labels the whole escaped key, not a name inferred from it", () => {
  const key = "spell|hb|missing-stanza";
  for (const [lang,prefix] of [["cn","规范键"],["en","Canonical key"]]) {
    const report = formatSpellReviewMarkdown({entries:[],records:{[key]:{verdict:"skip"}},lang});
    assert.ok(report.replaceAll("\\","").includes(prefix+": "+key));
  }
});
