import test from "node:test";
import assert from "node:assert/strict";

import { createSnapshotClient } from "../module/scripts/runtime/snapshot-client.mjs";
import { makeV2Manifest } from "./helpers/uni-fixture.mjs";

test("snapshot-client caches index & single shards, and invalidates on clearCache", async () => {
  const fetchCalls = [];
  const manifest = makeV2Manifest({
    id: "snap-1",
    createdAt: "2026-11-29T05:00:00.000Z",
    counts: { total: 2, bilingual: 2, enOnly: 0, zhOnly: 0, withSideData: 0 },
    countsByType: { spell: { total: 2, bilingual: 2, enOnly: 0, zhOnly: 0, withSideData: 0 } },
  });
  const registry = {
    schemaVersion: 1,
    activeSnapshotId: "snap-1",
    snapshots: [{ id: "snap-1", createdAt: manifest.createdAt, contentHash: manifest.contentHash, counts: manifest.counts }],
  };
  const index = [
    { key: "spell:phb:fireball", bucket: "0a", source: "PHB" },
    { key: "spell:phb:wish", bucket: "0a", source: "PHB" },
  ];
  const sourceCatalog = [
    { source: "PHB", abbreviation: "PHB'14", chineseName: "玩家手册（2014）", englishName: "Player's Handbook (2014)", library: "official" },
  ];
  const shard0a = {
    "spell:phb:fireball": { identity: { key: "spell:phb:fireball" }, uni: { text: { en: { name: "Fireball" } } } },
    "spell:phb:wish": { identity: { key: "spell:phb:wish" }, uni: { text: { en: { name: "Wish" } } } },
  };

  /** @param {string} url */
  async function mockFetch(url) {
    fetchCalls.push(url);
    const routes = {
      "/neptunium-snapshots/registry.json": registry,
      "/neptunium-snapshots/snap-1/manifest.json": manifest,
      "/neptunium-snapshots/snap-1/index/sources.json": sourceCatalog,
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
  assert.equal((await client.fetchSourceCatalog("neptunium-snapshots", "snap-1")).length, 1);
  assert.equal((await client.fetchSourceCatalog("neptunium-snapshots", "snap-1"))[0].abbreviation, "PHB'14");
  assert.equal(fetchCalls.filter(u => u.endsWith("/index/sources.json")).length, 1);

  // Fetching two spells in the same bucket `0a` fetches `0a.json` only once
  const first = await client.fetchSpellRecord("neptunium-snapshots", "snap-1", "spell:phb:fireball", "0a");
  const second = await client.fetchSpellRecord("neptunium-snapshots", "snap-1", "spell:phb:wish", "0a");
  assert.equal(first?.uni?.text?.en?.name, "Fireball");
  assert.equal(second?.uni?.text?.en?.name, "Wish");
  assert.equal(fetchCalls.filter(u => u.endsWith("/shards/spell/0a.json")).length, 1);

  // Clearing cache triggers fresh fetch on next read
  client.clearCache();
  await client.fetchSpellRecord("neptunium-snapshots", "snap-1", "spell:phb:fireball", "0a");
  await client.fetchSourceCatalog("neptunium-snapshots", "snap-1");
  assert.equal(fetchCalls.filter(u => u.endsWith("/shards/spell/0a.json")).length, 2);
  assert.equal(fetchCalls.filter(u => u.endsWith("/index/sources.json")).length, 2);

  // Rejects invalid snapshot/bucket IDs and reports missing registry cleanly
  await assert.rejects(() => client.fetchSpellRecord("neptunium-snapshots", "../bad", "k", "0a"), /Invalid snapshot ID/i);
  await assert.rejects(() => client.fetchSpellRecord("neptunium-snapshots", "snap-1", "k", "zz"), /Invalid shard bucket/i);
  await assert.rejects(() => client.fetchSourceCatalog("neptunium-snapshots", "../bad"), /Invalid snapshot ID/i);

  const missingReg = await client.fetchRegistry("missing-store");
  assert.equal(missingReg.ok, false);
  assert.equal(missingReg.notFound, true);
});

test("snapshot-client fetches monster index/shards lazily and returns [] on 404 for legacy spell-only snapshots", async () => {
  const fetchCalls = [];
  const monsterIndex = [{ key: "monster|mm|en:goblin", bucket: "1f", source: "MM" }];
  const monsterShard = {
    "monster|mm|en:goblin": { identity: { key: "monster|mm|en:goblin" }, english: { name: "Goblin" } },
  };

  /** @param {string} url */
  async function mockFetch(url) {
    fetchCalls.push(url);
    if (url === "/neptunium-snapshots/snap-m4/index/monster.json") {
      return { ok: true, status: 200, async json() { return monsterIndex; } };
    }
    if (url === "/neptunium-snapshots/snap-m4/shards/monster/1f.json") {
      return { ok: true, status: 200, async json() { return monsterShard; } };
    }
    return { ok: false, status: 404, async json() { return {}; } };
  }

  const client = createSnapshotClient({ fetchImpl: /** @type {typeof fetch} */ (mockFetch) });
  const legacyMonsters = await client.fetchMonsterIndex("neptunium-snapshots", "snap-legacy");
  assert.deepEqual(legacyMonsters, []);
  const monsterOnlySpells = await client.fetchSpellIndex("neptunium-snapshots", "snap-m4");
  assert.deepEqual(monsterOnlySpells, []);
  const cachedMonsterOnlySpells = await client.fetchSpellIndex("neptunium-snapshots", "snap-m4");
  assert.deepEqual(cachedMonsterOnlySpells, []);
  assert.equal(fetchCalls.filter(u => u.endsWith("/snap-m4/index/spell.json")).length, 1);
  const legacySources = await client.fetchSourceCatalog("neptunium-snapshots", "snap-legacy");
  assert.deepEqual(legacySources, []);

  const invalidCatalogClient = createSnapshotClient({
    fetchImpl: /** @type {typeof fetch} */ (async () => ({ ok: true, status: 200, async json() { return { notAnArray: true }; } })),
  });
  await assert.rejects(
    () => invalidCatalogClient.fetchSourceCatalog("neptunium-snapshots", "snap-bad"),
    /must be a JSON array/i,
  );

  const loadedIndex = await client.fetchMonsterIndex("neptunium-snapshots", "snap-m4");
  assert.equal(loadedIndex.length, 1);

  const goblin1 = await client.fetchMonsterRecord("neptunium-snapshots", "snap-m4", "monster|mm|en:goblin", "1f");
  const goblin2 = await client.fetchMonsterRecord("neptunium-snapshots", "snap-m4", "monster|mm|en:goblin", "1f");
  assert.equal(goblin1?.english?.name, "Goblin");
  assert.equal(goblin2?.english?.name, "Goblin");
  assert.equal(fetchCalls.filter(u => u.endsWith("/shards/monster/1f.json")).length, 1);
});

test("snapshot-client enforces bounded LRU shard eviction, byte budget, idle TTL, and reports stats", async () => {
  let clockMs = 1_000;
  const fetchCalls = [];
  const makeShard = (prop, bucket, padLen = 0) => ({
    [`${prop}|phb|b${bucket}`]: {
      identity: { key: `${prop}|phb|b${bucket}` },
      english: { name: `Entry ${bucket}`, fluff: "x".repeat(padLen) },
    },
  });

  /** @param {string} url */
  async function mockFetch(url) {
    fetchCalls.push(url);
    const spellMatch = url.match(/\/shards\/spell\/([0-9a-f]{2})\.json$/);
    if (spellMatch) {
      return { ok: true, status: 200, async json() { return makeShard("spell", spellMatch[1], 120); } };
    }
    const monsterMatch = url.match(/\/shards\/monster\/([0-9a-f]{2})\.json$/);
    if (monsterMatch) {
      return { ok: true, status: 200, async json() { return makeShard("monster", monsterMatch[1], 40); } };
    }
    return { ok: false, status: 404, async json() { return {}; } };
  }

  // 1. maxEntries eviction + LRU promotion + idle TTL expiry
  const client = createSnapshotClient({
    fetchImpl: /** @type {typeof fetch} */ (mockFetch),
    shardCacheOptions: {
      maxEntries: 2,
      maxBytes: 1024 * 1024,
      idleTtlMs: 5_000,
      now: () => clockMs,
    },
  });

  await client.fetchSpellRecord("neptunium-snapshots", "snap-lru", "spell|phb|b01", "01");
  clockMs += 100;
  await client.fetchSpellRecord("neptunium-snapshots", "snap-lru", "spell|phb|b02", "02");
  clockMs += 100;
  // Touch 01 so 02 becomes least-recently-used
  await client.fetchSpellRecord("neptunium-snapshots", "snap-lru", "spell|phb|b01", "01");
  clockMs += 100;
  // Adding 03 evicts 02 while keeping 01 cached
  await client.fetchSpellRecord("neptunium-snapshots", "snap-lru", "spell|phb|b03", "03");

  const spellCallsAfterEviction = fetchCalls.filter(u => u.includes("/shards/spell/"));
  assert.deepEqual(spellCallsAfterEviction, [
    "/neptunium-snapshots/snap-lru/shards/spell/01.json",
    "/neptunium-snapshots/snap-lru/shards/spell/02.json",
    "/neptunium-snapshots/snap-lru/shards/spell/03.json",
  ]);
  assert.equal(client.getShardCacheStats().entries, 2);

  // Reading 01 hits cache (no fetch), reading 02 misses and re-fetches
  await client.fetchSpellRecord("neptunium-snapshots", "snap-lru", "spell|phb|b01", "01");
  assert.equal(fetchCalls.length, 3);
  await client.fetchSpellRecord("neptunium-snapshots", "snap-lru", "spell|phb|b02", "02");
  assert.equal(fetchCalls.length, 4);

  // Shared cross-entity budget: fetching a monster shard evicts oldest spell shard (01), capping total entries at maxEntries=2
  await client.fetchMonsterRecord("neptunium-snapshots", "snap-lru", "monster|phb|b10", "10");
  assert.equal(client.getShardCacheStats().entries, 2);
  await client.fetchSpellRecord("neptunium-snapshots", "snap-lru", "spell|phb|b01", "01");
  assert.equal(fetchCalls.filter(u => u.endsWith("/shards/spell/01.json")).length, 2);

  clockMs += 6_000;
  await client.fetchMonsterRecord("neptunium-snapshots", "snap-lru", "monster|phb|b10", "10");
  assert.equal(fetchCalls.filter(u => u.endsWith("/shards/monster/10.json")).length, 2);

  // 2. maxBytes budget caps stored spell shards even when maxEntries is high
  const byteFetchCalls = [];
  const byteClient = createSnapshotClient({
    fetchImpl: /** @type {typeof fetch} */ (async url => {
      byteFetchCalls.push(url);
      const match = url.match(/\/shards\/spell\/([0-9a-f]{2})\.json$/);
      return { ok: true, status: 200, async json() { return makeShard("spell", match?.[1] ?? "00", 200); } };
    }),
    shardCacheOptions: {
      maxEntries: 64,
      maxBytes: 350,
      idleTtlMs: 60_000,
      now: () => clockMs,
    },
  });

  await byteClient.fetchSpellRecord("neptunium-snapshots", "snap-b", "spell|phb|b01", "01");
  await byteClient.fetchSpellRecord("neptunium-snapshots", "snap-b", "spell|phb|b02", "02");
  const byteStats = byteClient.getShardCacheStats();
  assert.equal(byteStats.entries, 1);
  assert.ok(byteStats.bytes <= 350);
  await byteClient.fetchSpellRecord("neptunium-snapshots", "snap-b", "spell|phb|b01", "01");
  assert.equal(byteFetchCalls.length, 3);
});
