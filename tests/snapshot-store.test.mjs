import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateRawSync } from "node:zlib";

import { buildSnapshotArtifacts } from "../module/scripts/domain/builder/snapshot-builder.mjs";
import { loadEnglishAllSources } from "../tools/lib/sources.mjs";
import {
  deleteSnapshot,
  inspectSnapshot,
  listSnapshots,
  setActiveSnapshot,
  writeImmutableSnapshot,
} from "../tools/lib/snapshot-store.mjs";
import { runSnapshotCli } from "../tools/snapshot.mjs";
import { root } from "../tools/workspace.mjs";

function buildFixtureZip(items) {
  const localParts = [];
  const cdParts = [];
  let offset = 0;

  for (const item of items) {
    const nameBuf = Buffer.from(item.name, "utf8");
    const raw = item.data;
    const compressed = deflateRawSync(raw);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    localParts.push(local, nameBuf, compressed);

    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(0x0800, 8);
    cd.writeUInt16LE(8, 10);
    cd.writeUInt32LE(compressed.length, 20);
    cd.writeUInt32LE(raw.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt32LE(offset, 42);
    cdParts.push(cd, nameBuf);

    offset += local.length + nameBuf.length + compressed.length;
  }

  const cdBuf = Buffer.concat(cdParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(items.length, 8);
  eocd.writeUInt16LE(items.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...localParts, cdBuf, eocd]);
}

async function createChineseFixtureDir(dir) {
  const siteZip = buildFixtureZip([
    {
      name: "data/books.json",
      data: Buffer.from(JSON.stringify({
        book: [
          { source: "PHB", name: "玩家手册（2014）", published: "2014-08-19" },
          { source: "XPHB", name: "玩家手册（2024）", published: "2024-09-17" },
        ],
      })),
    },
    {
      name: "data/spells/index.json",
      data: Buffer.from(JSON.stringify({ PHB: "spells-phb.json", XPHB: "spells-xphb.json" })),
    },
    {
      name: "data/spells/spells-phb.json",
      data: Buffer.from(JSON.stringify({
        spell: [{ name: "神恩", ENG_name: "Divine Favor", source: "PHB", page: 234, level: 1, school: "V" }],
      })),
    },
    {
      name: "data/spells/spells-xphb.json",
      data: Buffer.from(JSON.stringify({
        spell: [{ name: "神恩", ENG_name: "Divine Favor", source: "XPHB", page: 265, level: 1, school: "T" }],
      })),
    },
  ]);
  await writeFile(join(dir, "site.zip"), siteZip);

  await mkdir(join(dir, "brew", "spell"), { recursive: true });
  await writeFile(
    join(dir, "brew", "manifest.json"),
    JSON.stringify({
      files: [
        {
          id: "ThirdParty; 秘法.json",
          ours: false,
          edition: "classic",
          groups: ["spell"],
          sources: [{ json: "TPB", full: "秘法", edition: "classic" }],
        },
        {
          id: "Ours; 自家.json",
          ours: true,
          groups: ["spell"],
        },
      ],
    }),
  );
  await writeFile(
    join(dir, "brew", "spell", "ThirdParty; 秘法.json"),
    '"spell":[{"name":"秘法\\"飞弹\\"","ENG_name":"Arcane Bolt","source":"TPB","level":1,"school":"V"}]',
  );

  await mkdir(join(dir, "ours", "brew"), { recursive: true });
  await writeFile(
    join(dir, "ours", "brew", "自家扩展.json"),
    JSON.stringify({
      _meta: { sources: [{ json: "OursBook", full: "自家扩展" }] },
      spell: [{ name: "星界微光", source: "OursBook", level: 0, school: "V" }],
    }),
  );
}

function createMockEnglishFetch(overrides = {}) {
  const routes = {
    "data/books.json": {
      status: 200,
      body: JSON.stringify({
        book: [
          { source: "PHB", name: "Player's Handbook", published: "2014-08-19" },
          { source: "XPHB", name: "Player's Handbook (2024)", published: "2024-09-17" },
        ],
      }),
    },
    "data/spells/index.json": {
      status: 200,
      body: JSON.stringify({ PHB: "spells-phb.json", XPHB: "spells-xphb.json" }),
    },
    "data/spells/spells-phb.json": {
      status: 200,
      body: JSON.stringify({
        spell: [
          { name: "Divine Favor", source: "PHB", page: 234, level: 1, school: "V", srd: true },
          { name: "Fireball", source: "PHB", page: 241, level: 3, school: "V", srd: true },
        ],
      }),
    },
    "data/spells/spells-xphb.json": {
      status: 200,
      body: JSON.stringify({
        spell: [{ name: "Divine Favor", source: "XPHB", page: 265, level: 1, school: "T", srd52: true }],
      }),
    },
    "data/spells/foundry.json": { status: 404, body: "Not Found" },
    ...overrides,
  };

  return async function mockFetch(url) {
    const match = /raw\.githubusercontent\.com\/[^/]+\/[^/]+\/[^/]+\/(.+)$/.exec(String(url));
    const rel = match ? match[1] : String(url);
    const hit = routes[rel];
    if (!hit) {
      return { ok: false, status: 404, async text() { return "Not Found"; } };
    }
    return {
      ok: hit.status >= 200 && hit.status < 300,
      status: hit.status,
      async text() {
        return hit.body;
      },
    };
  };
}

test("loadEnglishAllSources fetches pinned GitHub files and rejects HTTP errors", async () => {
  const ok = await loadEnglishAllSources({
    repo: "owner/repo",
    rev: "abc123",
    entityTypes: ["spell"],
    fetchImpl: createMockEnglishFetch(),
  });
  assert.equal(ok.spells.length, 3);
  assert.equal(ok.spellSideData.length, 0);
  assert.equal(ok.meta.kind, "github-pinned");

  await assert.rejects(
    () => loadEnglishAllSources({
      repo: "owner/repo",
      rev: "abc123",
      entityTypes: ["spell"],
      fetchImpl: createMockEnglishFetch({ "data/spells/index.json": { status: 500, body: "boom" } }),
    }),
    /HTTP 500/,
  );
});

test("snapshot-store enforces immutability, activation switching, active-delete protection, and deterministic hashes", async () => {
  const storeDir = await mkdtemp(join(tmpdir(), "nep-store-"));
  try {
    const chineseData = {
      spells: [
        { raw: { name: "神恩", ENG_name: "Divine Favor", source: "PHB", level: 1, school: "V" }, library: "official" },
        { raw: { name: '引号,"测试"', source: "OursBook", level: 0, school: "V" }, library: "ours" },
      ],
      monsters: [],
      monsterTemplates: [],
      legendaryGroups: [],
      entitiesByType: {},
      books: [],
      sourceMetas: [],
      warnings: [],
      meta: { kind: "local-5etools-zh", dirPath: "/tmp/cn", inputSignature: "sig" },
    };
    const englishData = {
      spells: [{ raw: { name: "Divine Favor", source: "PHB", level: 1, school: "V" }, library: "english" }],
      spellSideData: [],
      monsters: [],
      monsterTemplates: [],
      legendaryGroups: [],
      monsterSideData: [],
      entitiesByType: {},
      books: [],
      warnings: [],
      meta: { kind: "github-pinned", repo: "o/r", rev: "123" },
    };

    const artifacts1 = await buildSnapshotArtifacts({
      snapshotId: "snap-1",
      createdAt: "2026-11-29T04:00:00.000Z",
      entityTypes: ["spell"],
      chineseData,
      englishData,
    });
    const artifacts2 = await buildSnapshotArtifacts({
      snapshotId: "snap-2",
      createdAt: "2026-11-29T04:10:00.000Z",
      entityTypes: ["spell"],
      chineseData,
      englishData,
    });

    const m1 = await writeImmutableSnapshot({
      storeDir,
      snapshotId: "snap-1",
      artifacts: artifacts1,
    });
    const m2 = await writeImmutableSnapshot({
      storeDir,
      snapshotId: "snap-2",
      artifacts: artifacts2,
    });

    assert.equal(m1.contentHash, m2.contentHash);
    await assert.rejects(
      () => writeImmutableSnapshot({ storeDir, snapshotId: "snap-1", artifacts: artifacts1 }),
      /already exists/i,
    );
    await assert.rejects(
      () => writeImmutableSnapshot({ storeDir, snapshotId: "../evil", artifacts: artifacts1 }),
      /invalid snapshot id/i,
    );

    await setActiveSnapshot(storeDir, "snap-1");
    let listed = await listSnapshots(storeDir);
    assert.equal(listed.activeSnapshotId, "snap-1");
    assert.equal(listed.snapshots.find(s => s.id === "snap-1").active, true);
    assert.equal(listed.snapshots.find(s => s.id === "snap-2").active, false);

    // Active snapshot cannot be deleted via registry or explicit activeId
    await assert.rejects(() => deleteSnapshot(storeDir, "snap-1"), /cannot delete active snapshot/i);
    await assert.rejects(
      () => deleteSnapshot(storeDir, "snap-2", { activeSnapshotId: "snap-2" }),
      /cannot delete active snapshot/i,
    );

    // Inspect verifies CSV quoting for commas/quotes in skipped.csv
    const inspected = await inspectSnapshot(storeDir, "snap-1");
    assert.equal(inspected.active, true);
    assert.equal(inspected.sampleAudit[0].chineseName, '引号,"测试"');
    const csvText = await readFile(join(storeDir, "snap-1", "audit", "skipped.csv"), "utf8");
    assert.ok(csvText.startsWith("\uFEFF"));
    assert.ok(csvText.includes('"引号,""测试"""'));

    // Switching active to snap-2 allows deleting snap-1
    await setActiveSnapshot(storeDir, "snap-2");
    await deleteSnapshot(storeDir, "snap-1");
    listed = await listSnapshots(storeDir);
    assert.deepEqual(listed.snapshots.map(s => s.id), ["snap-2"]);
  } finally {
    await rm(storeDir, { recursive: true, force: true });
  }
});

test("snapshot CLI runs end-to-end build/list/inspect/activate/delete with mock fetch and subprocess help", async () => {
  const work = await mkdtemp(join(tmpdir(), "nep-cli-"));
  const chineseDir = join(work, "cn");
  const storeDir = join(work, "store");
  await mkdir(chineseDir, { recursive: true });

  try {
    await createChineseFixtureDir(chineseDir);

    const out = [];
    const fetchImpl = createMockEnglishFetch();
    assert.equal(
      await runSnapshotCli(
        ["fetch", "--store", storeDir, "--id", "v1", "--chinese-dir", chineseDir, "--english-repo", "o/r", "--english-rev", "r1", "--json"],
        { fetchImpl, stdout: m => out.push(m) },
      ),
      0,
    );
    const built = JSON.parse(out.pop());
    assert.deepEqual(built.counts, {
      total: 5, // Divine Favor PHB + XPHB (bilingual), Fireball PHB (en-only), TPB (zh-only), OursBook (zh-only)
      bilingual: 2,
      enOnly: 1,
      zhOnly: 2,
      conflicts: 0,
      withSideData: 0,
    });

    assert.equal(
      await runSnapshotCli(["activate", "--store", storeDir, "--id", "v1"], { stdout: m => out.push(m) }),
      0,
    );
    const sourcesCatalog = JSON.parse(await readFile(join(storeDir, "v1", "index", "sources.json"), "utf8"));
    assert.deepEqual(sourcesCatalog.map(s => s.source), ["OursBook", "PHB", "TPB", "XPHB"]);
    assert.deepEqual(sourcesCatalog.find(s => s.source === "PHB"), {
      source: "PHB",
      abbreviation: "PHB'14",
      chineseName: "玩家手册（2014）",
      englishName: "Player's Handbook",
      library: "official",
    });
    assert.deepEqual(sourcesCatalog.find(s => s.source === "TPB"), {
      source: "TPB",
      abbreviation: "TPB",
      chineseName: "秘法",
      englishName: null,
      library: "third-party",
    });
    assert.deepEqual(sourcesCatalog.find(s => s.source === "OursBook"), {
      source: "OursBook",
      abbreviation: "OursBook",
      chineseName: "自家扩展",
      englishName: null,
      library: "ours",
    });
    await assert.rejects(
      () => runSnapshotCli(["delete", "--store", storeDir, "--id", "v1"], { stdout: m => out.push(m) }),
      /cannot delete active snapshot/i,
    );

    const helpText = execFileSync(process.execPath, [join(root, "tools/snapshot.mjs"), "--help"], {
      encoding: "utf8",
    });
    assert.match(helpText, /Neptunium Snapshot CLI/);
  } finally {
    await rm(work, { recursive: true, force: true });
  }
});
