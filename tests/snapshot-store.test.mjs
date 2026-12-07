import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { buildSnapshotArtifacts } from "../module/scripts/domain/builder/snapshot-builder.mjs";
import { loadUniCorpus } from "../tools/lib/sources.mjs";
import {
  deleteSnapshot,
  inspectSnapshot,
  listSnapshots,
  setActiveSnapshot,
  writeImmutableSnapshot,
} from "../tools/lib/snapshot-store.mjs";
import { runSnapshotCli } from "../tools/snapshot.mjs";
import { root } from "../tools/workspace.mjs";
import { makeUniRecord } from "./helpers/uni-fixture.mjs";

async function createUniCorpusDir(dir) {
  await mkdir(join(dir, "catalog"), { recursive: true });
  await mkdir(join(dir, "audit"), { recursive: true });
  await mkdir(join(dir, "entities", "spells", "by-level"), { recursive: true });

  await writeFile(
    join(dir, "catalog", "sources.json"),
    JSON.stringify([
      { id: "PHB", abbreviation: "PHB'14", title: { en: "Player's Handbook", zh: "玩家手册（2014）" }, edition: "2014", origin: "official" },
      { id: "XPHB", abbreviation: "PHB'24", title: { en: "Player's Handbook (2024)", zh: "玩家手册（2024）" }, edition: "2024", origin: "official" },
      { id: "TPB", abbreviation: "TPB", title: { zh: "秘法" }, edition: "2014", origin: "homebrew" },
      { id: "OursBook", abbreviation: "OursBook", title: { zh: "自家扩展" }, edition: "2024", origin: "custom" },
    ]),
  );
  await writeFile(join(dir, "catalog", "source-aliases.json"), "[]");
  await writeFile(join(dir, "catalog", "vocabularies.json"), "{}");
  await writeFile(join(dir, "audit", "manifest.json"), JSON.stringify({ generatedAt: "2026-11-29T00:00:00.000Z" }));

  const spells = [
    makeUniRecord({
      id: "spell:phb:divine-favor",
      kind: "spell",
      source: "PHB",
      edition: "2014",
      page: 234,
      srd: true,
      stats: { level: 1, school: "evocation" },
      en: { name: "Divine Favor" },
      zh: { name: "神恩" },
    }),
    makeUniRecord({
      id: "spell:xphb:divine-favor",
      kind: "spell",
      source: "XPHB",
      edition: "2024",
      page: 265,
      srd52: true,
      stats: { level: 1, school: "transmutation" },
      en: { name: "Divine Favor" },
      zh: { name: "神恩" },
    }),
    makeUniRecord({
      id: "spell:phb:fireball",
      kind: "spell",
      source: "PHB",
      edition: "2014",
      page: 241,
      srd: true,
      stats: { level: 3, school: "evocation" },
      en: { name: "Fireball" },
      zh: null,
    }),
    makeUniRecord({
      id: "spell:tpb:arcane-bolt",
      kind: "spell",
      source: "TPB",
      library: "third-party",
      edition: "2014",
      stats: { level: 1, school: "evocation" },
      en: null,
      zh: { name: '秘法"飞弹"' },
    }),
    makeUniRecord({
      id: "spell:oursbook:astral-glimmer",
      kind: "spell",
      source: "OursBook",
      library: "ours",
      edition: "2024",
      stats: { level: 0, school: "evocation" },
      en: null,
      zh: { name: "星界微光" },
    }),
  ];
  await writeFile(join(dir, "entities", "spells", "by-level", "all.json"), JSON.stringify(spells));
}

test("snapshot-store enforces immutability, activation switching, active-delete protection, and deterministic hashes", async () => {
  const work = await mkdtemp(join(tmpdir(), "nep-store-"));
  const corpusDir = join(work, "corpus");
  const storeDir = join(work, "store");
  try {
    await createUniCorpusDir(corpusDir);
    const corpusData = await loadUniCorpus({ corpusDir, entityTypes: ["spell"] });

    const artifacts1 = await buildSnapshotArtifacts({
      snapshotId: "snap-1",
      createdAt: "2026-11-29T04:00:00.000Z",
      entityTypes: ["spell"],
      corpusData,
    });
    const artifacts2 = await buildSnapshotArtifacts({
      snapshotId: "snap-2",
      createdAt: "2026-11-29T04:10:00.000Z",
      entityTypes: ["spell"],
      corpusData,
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

    const inspected = await inspectSnapshot(storeDir, "snap-1");
    assert.equal(inspected.active, true);
    assert.equal(inspected.manifest.counts.total, 5);
    assert.ok(inspected.shardCount >= 1);

    // Switching active to snap-2 allows deleting snap-1
    await setActiveSnapshot(storeDir, "snap-2");
    await deleteSnapshot(storeDir, "snap-1");
    listed = await listSnapshots(storeDir);
    assert.deepEqual(listed.snapshots.map(s => s.id), ["snap-2"]);
  } finally {
    await rm(work, { recursive: true, force: true });
  }
});

test("snapshot CLI runs end-to-end build/list/inspect/activate/delete and subprocess help", async () => {
  const work = await mkdtemp(join(tmpdir(), "nep-cli-"));
  const corpusDir = join(work, "corpus");
  const storeDir = join(work, "store");

  try {
    await createUniCorpusDir(corpusDir);

    const out = [];
    assert.equal(
      await runSnapshotCli(
        ["build", "--store", storeDir, "--id", "v2", "--corpus-dir", corpusDir, "--entities", "spell", "--json"],
        { stdout: m => out.push(m) },
      ),
      0,
    );
    const built = JSON.parse(out.pop());
    assert.deepEqual(built.counts, {
      total: 5,
      bilingual: 2,
      enOnly: 1,
      zhOnly: 2,
      withSideData: 0,
    });

    assert.equal(
      await runSnapshotCli(["activate", "--store", storeDir, "--id", "v2"], { stdout: m => out.push(m) }),
      0,
    );
    const sourcesCatalog = JSON.parse(await readFile(join(storeDir, "v2", "index", "sources.json"), "utf8"));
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

    assert.equal(
      await runSnapshotCli(["inspect", "--store", storeDir, "--id", "v2"], { stdout: m => out.push(m) }),
      0,
    );
    assert.equal(
      await runSnapshotCli(["list", "--store", storeDir], { stdout: m => out.push(m) }),
      0,
    );

    await assert.rejects(
      () => runSnapshotCli(["delete", "--store", storeDir, "--id", "v2"], { stdout: m => out.push(m) }),
      /cannot delete active snapshot/i,
    );

    const helpText = execFileSync(process.execPath, [join(root, "tools/snapshot.mjs"), "--help"], {
      encoding: "utf8",
    });
    assert.match(helpText, /Neptunium Snapshot CLI/);
    assert.match(helpText, /--corpus-dir/);
  } finally {
    await rm(work, { recursive: true, force: true });
  }
});
