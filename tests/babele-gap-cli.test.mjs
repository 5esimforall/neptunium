import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  normalizeExportedPackInput,
  parseCliArgs,
  runBabeleGapPack,
  runBabeleGapPackCli,
} from "../tools/babele-gap-pack.mjs";

test("parseCliArgs and normalizeExportedPackInput normalize raw packs, skip assets, and parse automation flags", () => {
  const args = parseCliArgs([
    "--packs",
    "packs.json",
    "--out",
    "out-babele",
    "--store",
    "snap-store",
    "--snapshot=snap-1",
    "--existing",
    "ex1",
    "--curated",
    "cur1",
    "--reference",
    "ref1",
    "--lang",
    "cn",
    "--checklist",
    "unmatched.json",
    "--no-protect-automation",
    "--no-monster-items",
    "--dry-run",
    "--json",
  ]);
  assert.deepEqual(args, {
    help: false,
    packs: ["packs.json"],
    out: "out-babele",
    store: "snap-store",
    snapshot: "snap-1",
    existing: ["ex1"],
    curated: ["cur1"],
    reference: ["ref1"],
    lang: "cn",
    checklist: "unmatched.json",
    protectAutomationNames: false,
    includeMonsterItems: false,
    dryRun: true,
    json: true,
  });

  // Asset modules are filtered cleanly
  assert.equal(normalizeExportedPackInput({
    collection: "jb2a_patreon.spells",
    docType: "Item",
    docs: [{ _id: "1", name: "FX", type: "spell", system: {} }],
  }), null);

  // Raw Foundry document normalizes edition, armor subtype, sourceBook, and embedded monster items
  const normalized = normalizeExportedPackInput({
    collection: "dnd-players-handbook.equipment",
    documentName: "Item",
    docs: [
      {
        _id: "shield0000000001",
        name: "Wooden Shield",
        type: "equipment",
        flags: { babele: { originalName: "Wooden Shield" } },
        system: {
          type: { value: "shield" },
          source: { book: "PHB'24", rules: "2024" },
          description: { value: "<p>A wooden shield.</p>" },
        },
      },
    ],
  });
  assert.equal(normalized.collection, "dnd-players-handbook.equipment");
  assert.equal(normalized.packageId, "dnd-players-handbook");
  assert.equal(normalized.docs.length, 1);
  assert.equal(normalized.docs[0].itemSubType, "shield");
  assert.equal(normalized.docs[0].rulesEdition, "2024");
  assert.equal(normalized.docs[0].sourceBook, "PHB'24");
  assert.equal(normalized.docs[0].hasSourceBody, true);
});

test("offline babele-gap-pack CLI reads snapshot store, curated/existing dirs, writes outputs, and neutralizes stale files", async () => {
  const workDir = await mkdtemp(join(tmpdir(), "np-babele-cli-"));
  try {
    const packsDir = join(workDir, "exported-packs");
    const storeDir = join(workDir, "snapshot-store");
    const snapDir = join(storeDir, "snap-1");
    const existingDir = join(workDir, "existing-babele");
    const curatedDir = join(workDir, "curated-babele");
    const outDir = join(workDir, "out-babele");
    const checklistFile = join(workDir, "unmatched.json");

    await mkdir(packsDir, { recursive: true });
    await mkdir(join(snapDir, "index"), { recursive: true });
    await mkdir(join(snapDir, "shards", "spell"), { recursive: true });
    await mkdir(join(existingDir, "cn"), { recursive: true });
    await mkdir(curatedDir, { recursive: true });

    await writeFile(join(storeDir, "registry.json"), JSON.stringify({
      schemaVersion: 1,
      activeSnapshotId: "snap-1",
      snapshots: [{ id: "snap-1", createdAt: "2026-12-01T00:00:00Z", contentHash: "h1", counts: { total: 1 } }],
    }), "utf8");
    await writeFile(join(snapDir, "manifest.json"), JSON.stringify({
      schemaVersion: 1,
      id: "snap-1",
      createdAt: "2026-12-01T00:00:00Z",
      sharding: "adaptive",
      bucketCounts: { spell: 1 },
      counts: { total: 1 },
      contentHash: "h1",
      pairingStats: {},
    }), "utf8");
    await writeFile(join(snapDir, "index", "spell.json"), JSON.stringify([
      {
        key: "spell|phb|fireball",
        prop: "spell",
        bucket: "00",
        source: "PHB",
        library: "official",
        rulesEdition: "2014",
        pairingStatus: "bilingual",
        englishName: "Fireball",
        chineseName: "火球术",
        level: 3,
        school: "V",
        castingTime: "1 action",
        range: "150 feet",
        components: "V, S, M",
        duration: "Instantaneous",
        ritual: false,
        concentration: false,
        hasStructuredAutomation: true,
        degraded: false,
      },
    ]), "utf8");
    await writeFile(join(snapDir, "shards", "spell", "00.json"), JSON.stringify({
      "spell|phb|fireball": {
        key: "spell|phb|fireball",
        english: { name: "Fireball", source: "PHB", level: 3 },
        chinese: { name: "火球术", source: "PHB", entries: ["炽烈的火球在目标点爆炸。"] },
      },
    }), "utf8");

    await writeFile(join(existingDir, "cn", "dnd5e.spells.json"), JSON.stringify({
      entries: {
        Bless: { name: "祝福术" },
      },
    }), "utf8");
    await writeFile(join(curatedDir, "dnd5e.spells.json"), JSON.stringify({
      entries: {
        Shield: { name: "护盾术shield" },
      },
    }), "utf8");

    await writeFile(join(packsDir, "packs.json"), JSON.stringify([
      {
        collection: "dnd5e.spells",
        packageId: "dnd5e",
        docType: "Item",
        docs: [
          { _id: "sp1", name: "Bless", type: "spell", system: { level: 1, source: { book: "PHB", rules: "2014" } } },
          { _id: "sp2", name: "Fireball", type: "spell", system: { level: 3, source: { book: "PHB", rules: "2014" } } },
          { _id: "sp3", name: "Shield", type: "spell", system: { level: 1, source: { book: "PHB", rules: "2014" } } },
          { _id: "sp4", name: "Mystery Spell", type: "spell", system: { level: 1, source: { book: "HB", rules: "2014" } } },
        ],
      },
      {
        collection: "chris-premades.CPRSpells",
        packageId: "chris-premades",
        docType: "Item",
        docs: [
          { _id: "cpr1", name: "Fireball", type: "spell", system: { level: 3, source: { book: "PHB", rules: "2014" } } },
        ],
      },
    ]), "utf8");

    // Dry-run writes nothing
    const dryRes = await runBabeleGapPack({
      packs: [packsDir],
      store: storeDir,
      existing: [existingDir],
      curated: [curatedDir],
      dryRun: true,
    });
    assert.equal(dryRes.writtenFiles.length, 0);
    assert.equal(dryRes.result.stats.alreadyTranslated, 1);
    assert.equal(dryRes.result.stats.unmatched, 1);

    // Real CLI run writes files and checklist
    const code = await runBabeleGapPackCli([
      "--packs", packsDir,
      "--store", storeDir,
      "--existing", existingDir,
      "--curated", curatedDir,
      "--out", outDir,
      "--checklist", checklistFile,
    ]);
    assert.equal(code, 0);

    const spellsOut = JSON.parse(await readFile(join(outDir, "cn", "dnd5e.spells.json"), "utf8"));
    assert.equal(spellsOut.entries.Bless, undefined);
    assert.equal(spellsOut.entries.Fireball.name, "火球术");
    assert.match(spellsOut.entries.Fireball.description, /炽烈的火球/);
    assert.equal(spellsOut.entries.Shield.name, "护盾术");

    // Automation-protected module keeps English name and emits only localized body
    const cprOut = JSON.parse(await readFile(join(outDir, "cn", "chris-premades.CPRSpells.json"), "utf8"));
    assert.equal(cprOut.entries.Fireball.name, undefined);
    assert.match(cprOut.entries.Fireball.description, /炽烈的火球/);

    const checklistOut = JSON.parse(await readFile(checklistFile, "utf8"));
    assert.equal(checklistOut.length, 1);
    assert.equal(checklistOut[0].name, "Mystery Spell");

    // Second run without CPR collection neutralizes stale generated file cleanly
    await writeFile(join(packsDir, "packs.json"), JSON.stringify([
      {
        collection: "dnd5e.spells",
        packageId: "dnd5e",
        docType: "Item",
        docs: [
          { _id: "sp2", name: "Fireball", type: "spell", system: { level: 3, source: { book: "PHB", rules: "2014" } } },
        ],
      },
    ]), "utf8");

    const run2 = await runBabeleGapPack({
      packs: [packsDir],
      store: storeDir,
      out: outDir,
    });
    assert.equal(run2.result.stats.neutralizedFiles, 1);
    const staleCpr = JSON.parse(await readFile(join(outDir, "cn", "chris-premades.CPRSpells.json"), "utf8"));
    assert.deepEqual(staleCpr, { entries: {} });
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
});
