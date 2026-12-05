import test from "node:test";
import assert from "node:assert/strict";
import { deflateRawSync } from "node:zlib";

import {
  buildSnapshotArtifacts,
  writeSnapshotWithAdapter,
} from "../module/scripts/domain/builder/snapshot-builder.mjs";
import { loadChineseDatasetFromFS } from "../module/scripts/domain/builder/source-loader.mjs";
import { ALL_ENTITY_TYPES } from "../module/scripts/domain/identity.mjs";
import { validateSnapshotManifest } from "../module/scripts/domain/snapshot-contract.mjs";
import { createSnapshotClient } from "../module/scripts/runtime/snapshot-client.mjs";

function buildTestZipBytes(items) {
  const encoder = new TextEncoder();
  const localParts = [];
  const cdParts = [];
  let offset = 0;

  for (const item of items) {
    const nameBuf = encoder.encode(item.name);
    const raw = encoder.encode(item.text);
    const compressed = new Uint8Array(deflateRawSync(raw));

    const local = new Uint8Array(30);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true);
    lv.setUint16(8, 8, true);
    lv.setUint32(18, compressed.length, true);
    lv.setUint32(22, raw.length, true);
    lv.setUint16(26, nameBuf.length, true);
    localParts.push(local, nameBuf, compressed);

    const cd = new Uint8Array(46);
    const cv = new DataView(cd.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 8, true);
    cv.setUint32(20, compressed.length, true);
    cv.setUint32(24, raw.length, true);
    cv.setUint16(28, nameBuf.length, true);
    cv.setUint32(42, offset, true);
    cdParts.push(cd, nameBuf);

    offset += local.length + nameBuf.length + compressed.length;
  }

  const cdLen = cdParts.reduce((s, p) => s + p.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, items.length, true);
  ev.setUint16(10, items.length, true);
  ev.setUint32(12, cdLen, true);
  ev.setUint32(16, offset, true);

  const all = [...localParts, ...cdParts, eocd];
  const out = new Uint8Array(all.reduce((s, p) => s + p.length, 0));
  let pos = 0;
  for (const part of all) {
    out.set(part, pos);
    pos += part.length;
  }
  return out;
}

function createMemoryVirtualFS(label, filesMap) {
  const encoder = new TextEncoder();
  return {
    label,
    async hasFile(relPath) {
      return filesMap.has(relPath);
    },
    async readText(relPath) {
      const val = filesMap.get(relPath);
      if (typeof val === "string") return val;
      if (val instanceof Uint8Array) return new TextDecoder().decode(val);
      throw new Error(`Missing virtual file "${relPath}"`);
    },
    async readBytes(relPath) {
      const val = filesMap.get(relPath);
      if (val instanceof Uint8Array) return val;
      if (typeof val === "string") return encoder.encode(val);
      throw new Error(`Missing virtual file "${relPath}"`);
    },
    async listJsonFiles(relDir) {
      const prefix = `${relDir.replace(/^\/+|\/+$/g, "")}/`;
      return [...filesMap.keys()]
        .filter(k => k.startsWith(prefix) && k.endsWith(".json") && !k.slice(prefix.length).includes("/"))
        .sort();
    },
  };
}

test("loadChineseDatasetFromFS, buildSnapshotArtifacts, writeSnapshotWithAdapter, and snapshot-client interoperate without Node APIs", async () => {
  const siteZip = buildTestZipBytes([
    {
      name: "data/books.json",
      text: JSON.stringify({ book: [{ source: "PHB", name: "玩家手册（2014）", published: "2014-08-19" }] }),
    },
    { name: "data/spells/index.json", text: JSON.stringify({ PHB: "spells-phb.json" }) },
    {
      name: "data/spells/spells-phb.json",
      text: JSON.stringify({ spell: [{ name: "火球术", ENG_name: "Fireball", source: "PHB", level: 3, school: "V" }] }),
    },
    { name: "data/feats.json", text: JSON.stringify({ feat: [{ name: "警觉", ENG_name: "Alert", source: "PHB" }] }) },
    {
      name: "data/class/index.json",
      text: JSON.stringify({ fighter: "class-fighter.json" }),
    },
    {
      name: "data/class/class-fighter.json",
      text: JSON.stringify({
        class: [{ name: "战士", ENG_name: "Fighter", source: "PHB" }],
        classFeature: [{ name: "动作如潮", ENG_name: "Action Surge", source: "PHB", className: "战士", classSource: "PHB", level: 2 }],
      }),
    },
  ]);

  const fsMap = new Map([
    ["site.zip", siteZip],
    [
      "brew/manifest.json",
      JSON.stringify({
        files: [
          {
            id: "ThirdParty.json",
            ours: false,
            edition: "classic",
            groups: ["item", "optfeat"],
            sources: [{ json: "TPB", full: "三方秘录", abbreviation: "TPB" }],
          },
          {
            id: "Broken.json",
            ours: false,
            groups: ["feat"],
            sources: [{ json: "BRK", full: "坏文件" }],
          },
          {
            id: "IgnoredOurs.json",
            ours: true,
            groups: ["spell"],
          },
        ],
      }),
    ],
    ["brew/item/ThirdParty.json", '"item":[{"name":"星辰匕首","ENG_name":"Star Dagger","source":"TPB","rarity":"rare"}]'],
    ["brew/optfeat/ThirdParty.json", '"optionalfeature":[{"name":"星辰祈唤","ENG_name":"Star Invocation","source":"TPB","featureType":["EI"]}]'],
    ["brew/feat/Broken.json", '"feat":[not valid json'],
    [
      "ours/brew/自家.json",
      JSON.stringify({
        _meta: { sources: [{ json: "OursBook", full: "自家扩充" }] },
        spell: [{ name: "星界光线", source: "OursBook", level: 1, school: "V" }],
        monster: [{ name: "星界守卫", source: "OursBook", size: ["M"], type: "construct", cr: "2", action: [{ name: "光束", entries: ["攻击。"] }] }],
        feat: [{ name: "自家专长", source: "OursBook" }],
      }),
    ],
    [
      "ours/foundry/自家侧载.json",
      JSON.stringify({
        spell: [{ name: "星界光线", source: "OursBook", activities: [{ type: "attack" }] }],
        monsterAction: [{ monsterName: "星界守卫", monsterSource: "OursBook", name: "光束", activities: [{ type: "attack" }] }],
        feat: [{ name: "自家专长", source: "OursBook", effects: [{ name: "专长增益" }] }],
      }),
    ],
    ["ours/sidedata/坏侧载.json", "{invalid-side-data"],
  ]);

  const chineseData = await loadChineseDatasetFromFS({
    fs: createMemoryVirtualFS("mem-cn", fsMap),
    entityTypes: ALL_ENTITY_TYPES,
  });
  assert.deepEqual(chineseData.warnings.map(warning => [warning.code, warning.params.path]), [
    ["brew-fragment-malformed", "brew/feat/Broken.json"],
    ["side-data-malformed", "ours/sidedata/坏侧载.json"],
  ]);
  assert.ok(chineseData.warnings.every(warning => typeof warning.params.error === "string" && warning.params.error));
  assert.equal(chineseData.spells.length, 2);
  assert.equal(chineseData.spellSideData?.length, 1);
  assert.equal(chineseData.monsterSideData?.length, 1);
  assert.equal(chineseData.entitySideDataByType?.feat?.length, 1);

  const artifacts1 = await buildSnapshotArtifacts({
    snapshotId: "snap-all-1",
    createdAt: "2026-11-30T03:00:00.000Z",
    entityTypes: ALL_ENTITY_TYPES,
    shardingMode: "adaptive",
    chineseData,
    englishData: null,
  });
  const artifacts2 = await buildSnapshotArtifacts({
    snapshotId: "snap-all-2",
    createdAt: "2026-11-30T04:00:00.000Z",
    entityTypes: ALL_ENTITY_TYPES,
    shardingMode: "adaptive",
    chineseData,
    englishData: null,
  });

  assert.equal(artifacts1.manifest.contentHash, artifacts2.manifest.contentHash);
  assert.equal(validateSnapshotManifest(artifacts1.manifest).ok, true);
  assert.equal(artifacts1.manifest.countsByType?.spell?.withSideData, 1);
  assert.equal(artifacts1.manifest.countsByType?.monster?.withSideData, 1);
  assert.equal(artifacts1.manifest.countsByType?.feat?.withSideData, 1);
  assert.deepEqual(artifacts1.manifest.shardBucketsByType?.spell, 1);
  assert.ok(artifacts1.manifest.entityTypes.includes("item"));
  assert.ok(artifacts1.manifest.entityTypes.includes("classFeature"));
  assert.ok(artifacts1.manifest.entityTypes.includes("optionalfeature"));
  assert.ok(artifacts1.files.has("audit/skipped.csv"));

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

  // Verify snapshot-client generic entity index, shard, and audit CSV reads against written files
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
  assert.equal(cfIndex[0].chineseName, "动作如潮");

  const cfRecord = await client.fetchEntityRecord(
    "neptunium-snapshots",
    "snap-all-1",
    "classFeature",
    cfIndex[0].key,
    cfIndex[0].bucket,
  );
  assert.equal(cfRecord?.chinese?.name, "动作如潮");
  assert.equal(client.getShardCacheStats().entries, 1);

  const missingIndex = await client.fetchEntityIndex("neptunium-snapshots", "snap-all-1", "bastion");
  assert.deepEqual(missingIndex, []);

  const auditRows = await client.fetchAuditCsv("neptunium-snapshots", "snap-all-1");
  assert.ok(auditRows.some(r => r.chineseName === "星辰匕首" && r.status === "zh-only"));
  assert.ok(fetchCount >= 4);
});

test("writeSnapshotWithAdapter writes manifest.json last under concurrency and aborts cleanly on error", async () => {
  const files = new Map([
    ["audit/skipped.csv", "\uFEFFh\n"],
    ["index/spell.json", "[]\n"],
    ["shards/spell/00.json", "{}\n"],
    ["shards/spell/01.json", "{}\n"],
    ["manifest.json", JSON.stringify({
      schemaVersion: 1,
      id: "snap-conc-1",
      createdAt: "2026-11-30T03:00:00.000Z",
      entityTypes: ["spell"],
      contentHash: "0".repeat(64),
      sources: { english: { kind: "offline-none" }, chinese: { kind: "local" } },
      counts: { total: 0, bilingual: 0, enOnly: 0, zhOnly: 0, conflicts: 0, withSideData: 0 },
    })],
  ]);

  const fakeArtifacts = {
    manifest: JSON.parse(files.get("manifest.json")),
    files,
    audit: [],
    totalBytes: 100,
  };

  /** @type {string[]} */
  const completedOrder = [];
  let registryWritten = false;
  const writer = {
    async snapshotExists() { return false; },
    async readRegistry() { return { schemaVersion: 1, activeSnapshotId: null, snapshots: [] }; },
    async writeFile(_id, relPath) {
      if (relPath === "audit/skipped.csv") {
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

test("snapshot shards retain inline and ours recipes without provider-specific index hints", async () => {
  const fsMap = new Map([
    ["site.zip", buildTestZipBytes([{ name: "data/spells/index.json", text: "{}" }])],
    [
      "ours/brew/测试配方.json",
      JSON.stringify({
        spell: [
          {
            name: "内联配方术",
            ENG_name: "Inline Recipe Spell",
            source: "OursRec",
            level: 1,
            school: "V",
            neptuniumRecipe: {
              template: "smite",
              params: { damage: [{ formula: "1d8", type: "fire" }] },
            },
          },
          {
            name: "普通自制术",
            ENG_name: "Plain Ours Spell",
            source: "OursRec",
            level: 1,
            school: "V",
          },
        ],
        monster: [
          {
            name: "配方守卫",
            ENG_name: "Recipe Guardian",
            source: "OursRec",
            size: ["M"],
            type: "construct",
            ac: [15],
            hp: { average: 20 },
            speed: { walk: 30 },
            cr: "1",
          },
        ],
        feat: [
          {
            name: "配方专长",
            ENG_name: "Recipe Feat",
            source: "OursRec",
          },
        ],
      }),
    ],
    [
      "ours/recipes.json",
      JSON.stringify({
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
      }),
    ],
  ]);

  const chineseData = await loadChineseDatasetFromFS({
    fs: createMemoryVirtualFS("mem-recipes", fsMap),
    entityTypes: ["spell", "monster", "feat"],
  });
  const artifacts = await buildSnapshotArtifacts({
    snapshotId: "snap-rec-1",
    createdAt: "2026-12-03T02:00:00.000Z",
    entityTypes: ["spell", "monster", "feat"],
    shardingMode: "adaptive",
    chineseData,
    englishData: null,
  });

  assert.equal(validateSnapshotManifest(artifacts.manifest).ok, true);
  assert.equal(artifacts.manifest.recipeIndexCount, undefined);
  for (const prop of ["spell", "monster", "feat"]) {
    const index = JSON.parse(artifacts.files.get(`index/${prop}.json`));
    assert.ok(index.length);
    for (const row of index) {
      assert.equal(row.hasRecipe, undefined);
      const record = JSON.parse(artifacts.files.get(`shards/${prop}/${row.bucket}.json`))[row.key];
      if (prop !== "spell") assert.equal(record.recipe.template, "composite");
      else if (row.englishName === "Inline Recipe Spell") assert.equal(record.chinese.neptuniumRecipe.template, "smite");
      else assert.equal(record.chinese.neptuniumRecipe, undefined);
    }
  }
});

test("brew spell schools reach the snapshot source catalog for the sources whose files declare them", async () => {
  const siteZip = buildTestZipBytes([
    { name: "data/spells/index.json", text: JSON.stringify({ PHB: "spells-phb.json" }) },
    {
      name: "data/spells/spells-phb.json",
      text: JSON.stringify({ spell: [{ name: "火球术", ENG_name: "Fireball", source: "PHB", level: 3, school: "V" }] }),
    },
  ]);
  const fsMap = new Map([
    ["site.zip", siteZip],
    [
      "brew/manifest.json",
      JSON.stringify({
        files: [
          { id: "Psionics.json", ours: false, groups: ["spell"], sources: [{ json: "PsiBook", full: "灵能入门" }] },
          { id: "NoMeta.json", ours: false, groups: ["spell"], sources: [{ json: "Plain", full: "无学派声明" }] },
          { id: "BadMeta.json", ours: false, groups: ["spell"], sources: [{ json: "BadBook", full: "坏元数据" }] },
        ],
      }),
    ],
    ["brew/spell/Psionics.json", '"spell":[{"name":"心灵冲击","source":"PsiBook","level":1,"school":"TP"}]'],
    [
      "brew/meta/Psionics.json",
      JSON.stringify({
        sources: [{ json: "PsiBook", full: "灵能入门" }],
        spellSchools: { TP: { full: "心智学派", short: "心智", color: "00d200" }, XX: { short: "无全称" } },
      }),
    ],
    ["brew/spell/NoMeta.json", '"spell":[{"name":"普通戏法","source":"Plain","level":0,"school":"V"}]'],
    ["brew/spell/BadMeta.json", '"spell":[{"name":"坏学派","source":"BadBook","level":1,"school":"ZZ"}]'],
    ["brew/meta/BadMeta.json", '{"spellSchools":{not json'],
    [
      "ours/brew/自家.json",
      JSON.stringify({
        _meta: { sources: [{ json: "OursBook", full: "自家扩充" }], spellSchools: { BM: { full: "生体学派", short: "生体" } } },
        spell: [{ name: "血肉重塑", source: "OursBook", level: 2, school: "BM" }],
      }),
    ],
  ]);

  const chineseData = await loadChineseDatasetFromFS({ fs: createMemoryVirtualFS("mem-schools", fsMap), entityTypes: ["spell"] });
  assert.deepEqual(chineseData.warnings.map(warning => [warning.code, warning.params.path]), [
    ["brew-fragment-malformed", "brew/meta/BadMeta.json"],
  ]);

  const artifacts = await buildSnapshotArtifacts({
    snapshotId: "snap-schools",
    createdAt: "2026-12-04T00:00:00.000Z",
    entityTypes: ["spell"],
    shardingMode: "adaptive",
    chineseData,
    englishData: null,
  });
  const catalog = JSON.parse(artifacts.files.get("index/sources.json"));
  const schoolsOf = source => catalog.find(entry => entry.source === source)?.spellSchools;
  assert.deepEqual(schoolsOf("PsiBook"), { TP: { full: "心智学派", short: "心智" } }, "entries without a full name are dropped");
  assert.deepEqual(schoolsOf("OursBook"), { BM: { full: "生体学派", short: "生体" } });
  assert.equal(schoolsOf("Plain"), undefined);
  assert.equal(schoolsOf("BadBook"), undefined);
  assert.equal(schoolsOf("PHB"), undefined);
});
