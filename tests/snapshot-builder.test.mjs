import test from "node:test";
import assert from "node:assert/strict";

import {
  buildSnapshotArtifacts,
  writeSnapshotWithAdapter,
} from "../module/scripts/domain/builder/snapshot-builder.mjs";
import { loadUniCorpusFromFS } from "../module/scripts/domain/builder/source-loader.mjs";
import { ALL_ENTITY_TYPES } from "../module/scripts/domain/identity.mjs";
import { SNAPSHOT_SCHEMA_VERSION, validateSnapshotManifest } from "../module/scripts/domain/snapshot-contract.mjs";
import { createSnapshotClient } from "../module/scripts/runtime/snapshot-client.mjs";
import { astP, makeUniCorpusFS, makeUniRecord, makeV2Manifest } from "./helpers/uni-fixture.mjs";

test("loadUniCorpusFromFS, buildSnapshotArtifacts, writeSnapshotWithAdapter, and snapshot-client interoperate without Node APIs", async () => {
  const fs = makeUniCorpusFS({
    "catalog/sources.json": [
      { id: "PHB", abbreviation: "PHB'14", title: { en: "Player's Handbook (2014)", zh: "玩家手册（2014）" }, edition: "2014", origin: "official" },
      { id: "TPB", abbreviation: "TPB", title: { zh: "三方秘录" }, edition: "2014", origin: "homebrew" },
      { id: "OursBook", abbreviation: "OursBook", title: { zh: "自家扩充" }, edition: "2024", origin: "custom" },
    ],
    "entities/spells/by-level/level-3.json": [
      makeUniRecord({
        id: "spell:phb:fireball",
        kind: "spell",
        source: "PHB",
        stats: { level: 3, school: "evocation" },
        en: { name: "Fireball", entries: [astP("Fire!")] },
        zh: { name: "火球术", entries: [astP("火焰！")] },
      }),
      makeUniRecord({
        id: "spell:oursbook:astral-ray",
        kind: "spell",
        source: "OursBook",
        library: "ours",
        stats: { level: 1, school: "evocation" },
        zh: { name: "星界光线", entries: [astP("光线。")] },
      }),
    ],
    "entities/monsters/by-type/construct.json": [
      makeUniRecord({
        id: "monster:oursbook:astral-guard",
        kind: "monster",
        source: "OursBook",
        library: "ours",
        stats: { sizes: ["medium"], creatureType: { type: "construct" }, cr: "2" },
        zh: { name: "星界守卫", action: [{ name: ["光束"], entries: [astP("攻击。")] }] },
      }),
    ],
    "entities/items/by-kind/item.json": [
      makeUniRecord({
        id: "item:tpb:star-dagger",
        kind: "item",
        source: "TPB",
        library: "third-party",
        stats: { rarity: "rare" },
        en: { name: "Star Dagger" },
        zh: { name: "星辰匕首" },
      }),
      // Magic-variant must be preserved as a template record without Cartesian expansion
      makeUniRecord({
        id: "magic-variant:dmg:plus-1-weapon",
        kind: "magic-variant",
        source: "DMG",
        stats: { rarity: "uncommon" },
        en: { name: "+1 Weapon" },
        zh: { name: "+1 武器" },
      }),
    ],
    "entities/feats/records.json": [
      makeUniRecord({
        id: "feat:phb:alert",
        kind: "feat",
        source: "PHB",
        en: { name: "Alert" },
        zh: { name: "警觉" },
      }),
      makeUniRecord({
        id: "feat:oursbook:custom-feat",
        kind: "feat",
        source: "OursBook",
        library: "ours",
        zh: { name: "自家专长" },
      }),
    ],
    "entities/optional-features/records.json": [
      makeUniRecord({
        id: "optfeature:tpb:star-invocation",
        kind: "optional-feature",
        source: "TPB",
        library: "third-party",
        stats: { featureType: ["EI"] },
        en: { name: "Star Invocation" },
        zh: { name: "星辰祈唤" },
      }),
    ],
    "entities/classes/by-class/fighter.json": {
      classSlug: "fighter",
      classes: [
        makeUniRecord({
          id: "class:phb:fighter",
          kind: "class",
          source: "PHB",
          en: { name: "Fighter" },
          zh: { name: "战士" },
        }),
      ],
      classFeatures: [
        makeUniRecord({
          id: "class-feature:phb:fighter:lv2:action-surge",
          kind: "class-feature",
          source: "PHB",
          owner: { classSlug: "fighter", classSource: "PHB", parentId: "class:phb:fighter" },
          stats: { level: 2 },
          en: { name: "Action Surge" },
          zh: { name: "动作如潮" },
        }),
      ],
      subclasses: [],
      subclassFeatures: [],
    },
    "entities/backgrounds/records.json": "{not valid json",
    "integrations/foundry.json": {
      inlineByEntityId: {
        "spell:oursbook:astral-ray": { foundryActivities: [{ type: "attack" }] },
        "feat:oursbook:custom-feat": { foundryEffects: [{ name: "专长增益" }] },
      },
      standaloneSidecars: [
        {
          foundryProp: "foundryMonsterAction",
          data: { monsterName: "星界守卫", monsterSource: "OursBook", name: "光束", activities: [{ type: "attack" }] },
        },
      ],
    },
  });

  const corpusData = await loadUniCorpusFromFS({
    fs,
    entityTypes: ALL_ENTITY_TYPES,
  });
  assert.deepEqual(corpusData.warnings.map(warning => [warning.code, warning.params.path]), [
    ["corpus-file-malformed", "entities/backgrounds/records.json"],
  ]);
  assert.equal(corpusData.recordsByType.spell.length, 2);
  assert.equal(corpusData.recordsByType.item.length, 2);
  assert.equal(corpusData.recordsByType.item.find(r => r.uni.id === "magic-variant:dmg:plus-1-weapon")?.subprop, "magicvariant");

  const artifacts1 = await buildSnapshotArtifacts({
    snapshotId: "snap-all-1",
    createdAt: "2026-11-30T03:00:00.000Z",
    entityTypes: ALL_ENTITY_TYPES,
    shardingMode: "adaptive",
    corpusData,
  });
  const artifacts2 = await buildSnapshotArtifacts({
    snapshotId: "snap-all-2",
    createdAt: "2026-11-30T04:00:00.000Z",
    entityTypes: ALL_ENTITY_TYPES,
    shardingMode: "adaptive",
    corpusData,
  });

  assert.equal(artifacts1.manifest.schemaVersion, SNAPSHOT_SCHEMA_VERSION);
  assert.equal(artifacts1.manifest.contentHash, artifacts2.manifest.contentHash);
  assert.equal(validateSnapshotManifest(artifacts1.manifest).ok, true);
  assert.equal(artifacts1.manifest.countsByType?.spell?.withSideData, 1);
  assert.equal(artifacts1.manifest.countsByType?.monster?.withSideData, 1);
  assert.equal(artifacts1.manifest.countsByType?.feat?.withSideData, 1);
  assert.equal(artifacts1.manifest.shardBucketsByType?.spell, 1);
  assert.ok(artifacts1.manifest.entityTypes.includes("item"));
  assert.ok(artifacts1.manifest.entityTypes.includes("classFeature"));
  assert.ok(artifacts1.manifest.entityTypes.includes("optionalfeature"));
  assert.equal(artifacts1.files.has("audit/skipped.csv"), false);

  // Verify writeSnapshotWithAdapter writes manifest.json last and updates registry
  /** @type {Map<string, string>} */
  const writtenFiles = new Map();
  /** @type {string[]} */
  const writeOrder = [];
  let storedRegistry = { schemaVersion: 1, activeSnapshotId: null, snapshots: [] };

  const writer = {
    async snapshotExists(id) {
      return writtenFiles.has(`${id}/manifest.json`);
    },
    async readRegistry() {
      return storedRegistry;
    },
    async writeFile(id, relPath, content) {
      writeOrder.push(relPath);
      writtenFiles.set(`${id}/${relPath}`, content);
    },
    async writeRegistry(nextReg) {
      storedRegistry = nextReg;
      writtenFiles.set("registry.json", JSON.stringify(nextReg));
    },
  };

  const writeRes = await writeSnapshotWithAdapter({
    writer,
    snapshotId: "snap-all-1",
    artifacts: artifacts1,
    activate: true,
  });
  assert.equal(writeOrder[writeOrder.length - 1], "manifest.json");
  assert.equal(writeRes.registry.activeSnapshotId, "snap-all-1");
  await assert.rejects(
    () => writeSnapshotWithAdapter({ writer, snapshotId: "snap-all-1", artifacts: artifacts1 }),
    /already exists/i,
  );

  // Verify snapshot-client reads v2 generic entity index & shard cleanly
  let fetchCount = 0;
  const mockFetch = async url => {
    fetchCount += 1;
    const rel = String(url).replace(/^\/neptunium-snapshots\//, "");
    const raw = writtenFiles.get(rel);
    if (raw === undefined) {
      return { ok: false, status: 404, async json() { return {}; }, async text() { return ""; } };
    }
    return {
      ok: true,
      status: 200,
      async json() { return JSON.parse(raw); },
      async text() { return raw; },
    };
  };

  const client = createSnapshotClient({ fetchImpl: /** @type {typeof fetch} */ (mockFetch) });
  const cfIndex = await client.fetchEntityIndex("neptunium-snapshots", "snap-all-1", "classFeature");
  assert.equal(cfIndex.length, 1);
  assert.equal(cfIndex[0].key, "class-feature:phb:fighter:lv2:action-surge");
  assert.equal(cfIndex[0].chineseName, "动作如潮");

  const cfRecord = await client.fetchEntityRecord(
    "neptunium-snapshots",
    "snap-all-1",
    "classFeature",
    cfIndex[0].key,
    cfIndex[0].bucket,
  );
  assert.equal(cfRecord?.uni?.text?.zh?.name, "动作如潮");
  assert.equal(client.getShardCacheStats().entries, 1);

  const missingIndex = await client.fetchEntityIndex("neptunium-snapshots", "snap-all-1", "bastion");
  assert.deepEqual(missingIndex, []);
  assert.ok(fetchCount >= 3);
});

test("writeSnapshotWithAdapter writes manifest.json last under concurrency and aborts cleanly on error", async () => {
  const manifest = makeV2Manifest({
    id: "snap-conc-1",
    counts: { total: 0, bilingual: 0, enOnly: 0, zhOnly: 0, withSideData: 0 },
    countsByType: { spell: { total: 0, bilingual: 0, enOnly: 0, zhOnly: 0, withSideData: 0 } },
  });
  const files = new Map([
    ["index/sources.json", "[]\n"],
    ["index/spell.json", "[]\n"],
    ["shards/spell/00.json", "{}\n"],
    ["shards/spell/01.json", "{}\n"],
    ["manifest.json", JSON.stringify(manifest)],
  ]);

  const fakeArtifacts = {
    manifest,
    files,
    totalBytes: 100,
  };

  /** @type {string[]} */
  const completedOrder = [];
  let registryWritten = false;
  const writer = {
    async snapshotExists() { return false; },
    async readRegistry() { return { schemaVersion: 1, activeSnapshotId: null, snapshots: [] }; },
    async writeFile(_id, relPath) {
      if (relPath === "index/sources.json") {
        await new Promise(resolve => setTimeout(resolve, 25));
      } else {
        await new Promise(resolve => setTimeout(resolve, 2));
      }
      completedOrder.push(relPath);
    },
    async writeRegistry() {
      registryWritten = true;
    },
  };

  await writeSnapshotWithAdapter({
    writer,
    snapshotId: "snap-conc-1",
    artifacts: fakeArtifacts,
    activate: true,
    concurrency: 4,
  });
  assert.equal(completedOrder[completedOrder.length - 1], "manifest.json");
  assert.equal(completedOrder.length, 5);
  assert.equal(registryWritten, true);

  // Failure mid-upload prevents manifest.json and registry.json from ever being written
  /** @type {string[]} */
  const partialOrder = [];
  let failedRegistryWritten = false;
  const failingWriter = {
    async snapshotExists() { return false; },
    async readRegistry() { return { schemaVersion: 1, activeSnapshotId: null, snapshots: [] }; },
    async writeFile(_id, relPath) {
      if (relPath === "shards/spell/00.json") {
        throw new Error("Simulated upload error");
      }
      partialOrder.push(relPath);
    },
    async writeRegistry() {
      failedRegistryWritten = true;
    },
  };

  await assert.rejects(
    () => writeSnapshotWithAdapter({
      writer: failingWriter,
      snapshotId: "snap-conc-1",
      artifacts: fakeArtifacts,
      concurrency: 4,
    }),
    /Simulated upload error/,
  );
  assert.equal(partialOrder.includes("manifest.json"), false);
  assert.equal(failedRegistryWritten, false);
});

test("snapshot shards attach custom recipes from custom/recipes.json cleanly", async () => {
  const fs = makeUniCorpusFS({
    "catalog/sources.json": [
      { id: "OursRec", title: { zh: "自制配方" }, origin: "custom", edition: "2024" },
    ],
    "entities/spells/by-level/level-1.json": [
      makeUniRecord({
        id: "spell:oursrec:plain-ours-spell",
        kind: "spell",
        source: "OursRec",
        library: "ours",
        stats: { level: 1, school: "evocation" },
        en: { name: "Plain Ours Spell" },
        zh: { name: "普通自制术" },
      }),
    ],
    "entities/monsters/by-type/construct.json": [
      makeUniRecord({
        id: "monster:oursrec:recipe-guardian",
        kind: "monster",
        source: "OursRec",
        library: "ours",
        stats: { sizes: ["medium"], creatureType: { type: "construct" }, ac: [{ value: 15 }], hp: { average: 20 }, cr: "1" },
        en: { name: "Recipe Guardian" },
        zh: { name: "配方守卫" },
      }),
    ],
    "entities/feats/records.json": [
      makeUniRecord({
        id: "feat:oursrec:recipe-feat",
        kind: "feat",
        source: "OursRec",
        library: "ours",
        en: { name: "Recipe Feat" },
        zh: { name: "配方专长" },
      }),
    ],
    "custom/recipes.json": {
      recipes: [
        {
          match: { prop: "monster", source: "OursRec", englishName: "Recipe Guardian" },
          template: "composite",
          params: { effects: [{ slug: "guard", label: { en: "Guard", zh: "守卫" }, transfer: true }] },
        },
        {
          match: { prop: "feat", source: "OursRec", englishName: "Recipe Feat" },
          template: "composite",
          params: { effects: [{ slug: "feat-eff", label: { en: "Feat", zh: "专长" }, transfer: true }] },
        },
      ],
    },
  });

  const corpusData = await loadUniCorpusFromFS({
    fs,
    entityTypes: ["spell", "monster", "feat"],
  });
  const artifacts = await buildSnapshotArtifacts({
    snapshotId: "snap-rec-1",
    createdAt: "2026-12-03T02:00:00.000Z",
    entityTypes: ["spell", "monster", "feat"],
    shardingMode: "adaptive",
    corpusData,
  });

  assert.equal(validateSnapshotManifest(artifacts.manifest).ok, true);
  for (const prop of ["spell", "monster", "feat"]) {
    const index = JSON.parse(artifacts.files.get(`index/${prop}.json`));
    assert.ok(index.length);
    for (const row of index) {
      assert.equal(row.hasRecipe, undefined);
      const record = JSON.parse(artifacts.files.get(`shards/${prop}/${row.bucket}.json`))[row.key];
      if (prop !== "spell") assert.equal(record.recipe.template, "composite");
      else assert.equal(record.recipe, undefined);
    }
  }
});

test("custom spell schools from catalog/vocabularies.json reach the snapshot source catalog", async () => {
  const fs = makeUniCorpusFS({
    "catalog/sources.json": [
      { id: "PHB", abbreviation: "PHB'14", title: { en: "Player's Handbook", zh: "玩家手册" }, origin: "official", edition: "2014" },
      { id: "PsiBook", abbreviation: "PsiBook", title: { zh: "灵能入门" }, origin: "homebrew" },
      { id: "Plain", abbreviation: "Plain", title: { zh: "无学派声明" }, origin: "homebrew" },
      { id: "OursBook", abbreviation: "OursBook", title: { zh: "自家扩充" }, origin: "custom" },
    ],
    "catalog/vocabularies.json": {
      spellSchools: {
        evocation: { code: "V", en: "Evocation", zh: "塑能" },
        "心智学派": { code: "TP", zh: "心智学派", short_zh: "心智" },
        "生体学派": { code: "BM", zh: "生体学派", short_zh: "生体" },
      },
    },
    "entities/spells/by-level/level-1.json": [
      makeUniRecord({
        id: "spell:phb:fireball",
        kind: "spell",
        source: "PHB",
        stats: { level: 3, school: "evocation" },
        en: { name: "Fireball" },
        zh: { name: "火球术" },
      }),
      makeUniRecord({
        id: "spell:psibook:mind-spike",
        kind: "spell",
        source: "PsiBook",
        library: "third-party",
        stats: { level: 1, school: "心智学派" },
        zh: { name: "心灵冲击" },
      }),
      makeUniRecord({
        id: "spell:plain:cantrip",
        kind: "spell",
        source: "Plain",
        library: "third-party",
        stats: { level: 0, school: "evocation" },
        zh: { name: "普通戏法" },
      }),
      makeUniRecord({
        id: "spell:oursbook:fleshcraft",
        kind: "spell",
        source: "OursBook",
        library: "ours",
        stats: { level: 2, school: "生体学派" },
        zh: { name: "血肉重塑" },
      }),
    ],
  });

  const corpusData = await loadUniCorpusFromFS({ fs, entityTypes: ["spell"] });
  const artifacts = await buildSnapshotArtifacts({
    snapshotId: "snap-schools",
    createdAt: "2026-12-04T00:00:00.000Z",
    entityTypes: ["spell"],
    shardingMode: "adaptive",
    corpusData,
  });
  const catalog = JSON.parse(artifacts.files.get("index/sources.json"));
  const schoolsOf = source => catalog.find(entry => entry.source === source)?.spellSchools;
  assert.deepEqual(schoolsOf("PsiBook"), { "心智学派": { full: "心智学派", short: "心智" } });
  assert.deepEqual(schoolsOf("OursBook"), { "生体学派": { full: "生体学派", short: "生体" } });
  assert.equal(schoolsOf("Plain"), undefined);
  assert.equal(schoolsOf("PHB"), undefined);
});
