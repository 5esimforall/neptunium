import test from "node:test";
import assert from "node:assert/strict";

import { createSnapshotClient } from "../module/scripts/runtime/snapshot-client.mjs";

test("snapshot-client caches index & single shards, and invalidates on clearCache", async () => {
  const fetchCalls = [];
  const manifest = {
    schemaVersion: 1,
    id: "snap-1",
    createdAt: "2026-11-29T05:00:00.000Z",
    entityTypes: ["spell"],
    contentHash: "a".repeat(64),
    sources: { english: { kind: "local-zip" }, chinese: { kind: "local-5etools" } },
    counts: { total: 2, bilingual: 2, enOnly: 0, zhOnly: 0, conflicts: 0, withSideData: 0 },
  };
  const registry = {
    schemaVersion: 1,
    activeSnapshotId: "snap-1",
    snapshots: [{ id: "snap-1", createdAt: manifest.createdAt, contentHash: manifest.contentHash, counts: manifest.counts }],
  };
  const index = [
    { key: "spell|phb|fireball", bucket: "0a", source: "PHB" },
    { key: "spell|phb|wish", bucket: "0a", source: "PHB" },
  ];
  const shard0a = {
    "spell|phb|fireball": { identity: { key: "spell|phb|fireball" }, english: { name: "Fireball" } },
    "spell|phb|wish": { identity: { key: "spell|phb|wish" }, english: { name: "Wish" } },
  };

  /** @param {string} url */
  async function mockFetch(url) {
    fetchCalls.push(url);
    const routes = {
      "/neptunium-snapshots/registry.json": registry,
      "/neptunium-snapshots/snap-1/manifest.json": manifest,
      "/neptunium-snapshots/snap-1/index/spell.json": index,
      "/neptunium-snapshots/snap-1/shards/spell/0a.json": shard0a,
    };
    const payload = routes[url];
    if (!payload) {
      return { ok: false, status: 404, async json() { return {}; } };
    }
    return { ok: true, status: 200, async json() { return payload; } };
  }

  const client = createSnapshotClient({ fetchImpl: /** @type {typeof fetch} */ (mockFetch) });
  const regRes = await client.fetchRegistry("neptunium-snapshots");
  assert.equal(regRes.ok, true);
  assert.equal(regRes.registry?.activeSnapshotId, "snap-1");

  assert.equal((await client.fetchManifest("neptunium-snapshots", "snap-1")).id, "snap-1");
  assert.equal((await client.fetchSpellIndex("neptunium-snapshots", "snap-1")).length, 2);

  // Fetching two spells in the same bucket `0a` fetches `0a.json` only once
  const first = await client.fetchSpellRecord("neptunium-snapshots", "snap-1", "spell|phb|fireball", "0a");
  const second = await client.fetchSpellRecord("neptunium-snapshots", "snap-1", "spell|phb|wish", "0a");
  assert.equal(first?.english?.name, "Fireball");
  assert.equal(second?.english?.name, "Wish");
  assert.equal(fetchCalls.filter(u => u.endsWith("/shards/spell/0a.json")).length, 1);

  // Clearing cache triggers fresh fetch on next read
  client.clearCache();
  await client.fetchSpellRecord("neptunium-snapshots", "snap-1", "spell|phb|fireball", "0a");
  assert.equal(fetchCalls.filter(u => u.endsWith("/shards/spell/0a.json")).length, 2);

  // Rejects invalid snapshot/bucket IDs and reports missing registry cleanly
  await assert.rejects(() => client.fetchSpellRecord("neptunium-snapshots", "../bad", "k", "0a"), /Invalid snapshot ID/i);
  await assert.rejects(() => client.fetchSpellRecord("neptunium-snapshots", "snap-1", "k", "zz"), /Invalid shard bucket/i);

  const missingReg = await client.fetchRegistry("missing-store");
  assert.equal(missingReg.ok, false);
  assert.equal(missingReg.notFound, true);
});
