import test from "node:test";
import assert from "node:assert/strict";

import {
  buildEntityCanonicalKey,
  buildMonsterCanonicalKey,
  buildSpellCanonicalKey,
  fnv1a32,
  isKnown2024Source,
  normalizeKeyPart,
  resolveRulesEdition,
  shardBucket,
} from "../module/scripts/domain/identity.mjs";
import { inferOfficialSourceEdition } from "../module/scripts/domain/official-sources.mjs";
import {
  SNAPSHOT_SCHEMA_VERSION,
  isValidSnapshotId,
  validateSnapshotManifest,
} from "../module/scripts/domain/snapshot-contract.mjs";

test("normalizeKeyPart and FNV-1a shardBucket produce deterministic buckets", () => {
  assert.equal(normalizeKeyPart("  Divine\u00A0Favor "), "divine\u00A0favor");
  assert.equal(normalizeKeyPart("XPHB"), "xphb");
  assert.equal(normalizeKeyPart(null), "");

  // FNV-1a 32-bit standard test vectors for "foobar" and UTF-8 Chinese input
  assert.equal(fnv1a32("foobar"), 0xbf9cf968);
  assert.equal(shardBucket("foobar"), "68");

  const zhKey = '["spells","phb","神恩"]';
  assert.match(shardBucket(zhKey), /^[0-9a-f]{2}$/);
  assert.equal(shardBucket(zhKey), shardBucket(zhKey));
});

test("resolveRulesEdition distinguishes 2014 vs 2024 without guessing from names", () => {
  assert.equal(resolveRulesEdition({ entry: { source: "PHB", edition: "classic" } }), "2014");
  assert.equal(resolveRulesEdition({ entry: { source: "PHB", edition: "one" } }), "2024");
  assert.equal(resolveRulesEdition({ entry: { source: "XPHB", srd52: true } }), "2024");
  assert.equal(resolveRulesEdition({ entry: { source: "XPHB", basicRules2024: true } }), "2024");
  assert.equal(resolveRulesEdition({ entry: { source: "Homebrew" }, sourceMeta: { edition: "classic" } }), "2014");
  assert.equal(resolveRulesEdition({ entry: { source: "Homebrew" }, sourceMeta: { edition: "one" } }), "2024");
  assert.equal(resolveRulesEdition({ entry: { source: "FRHoF" } }), "2024");
  for (const src2024 of ["RHW", "AUD", "DrDe", "DrDe-ACfaS", "HotB", "NF", "XScreen", "XSAC", "XScreenRHW"]) {
    assert.equal(isKnown2024Source(src2024), true, `${src2024} must be recognized as 2024`);
    assert.equal(resolveRulesEdition({ entry: { source: src2024 } }), "2024");
    assert.equal(inferOfficialSourceEdition(src2024), "2024");
  }
  assert.equal(isKnown2024Source("XMtS"), false);
  assert.equal(inferOfficialSourceEdition("XMtS"), "2014");
  assert.notEqual(resolveRulesEdition({ entry: { source: "XMtS" } }), "2024");

  assert.equal(
    resolveRulesEdition({ entry: { source: "PHB" }, bookMeta: { source: "PHB", published: "2014-08-19" } }),
    "2014",
  );
  assert.equal(
    resolveRulesEdition({ entry: { source: "NewBook" }, bookMeta: { source: "NewBook", published: "2024-09-16" } }),
    "2014",
  );
  assert.equal(
    resolveRulesEdition({ entry: { source: "NewBook" }, bookMeta: { source: "NewBook", published: "2024-09-17" } }),
    "2024",
  );

  // Unknown sources without dates/edition flags remain unknown regardless of display name
  assert.equal(resolveRulesEdition({ entry: { name: "Divine Favor 2024", source: "Custom" } }), "unknown");
});

test("buildSpellCanonicalKey isolates sources and supports zh-only homebrew fallback", () => {
  assert.equal(
    buildSpellCanonicalKey({ source: "PHB", englishName: "Divine Favor", chineseName: "神恩" }),
    "spell|phb|divine favor",
  );
  assert.equal(
    buildSpellCanonicalKey({ source: "XPHB", englishName: "Divine Favor", chineseName: "神恩" }),
    "spell|xphb|divine favor",
  );
  assert.equal(
    buildSpellCanonicalKey({ source: "OursCotO", englishName: null, chineseName: "构装体瘫痪术" }),
    "spell|ourscoto|zh:构装体瘫痪术",
  );
  assert.equal(
    buildSpellCanonicalKey({
      source: "OursLLTT",
      englishName: "Sugar Rush",
      chineseName: "糖分冲刺（2）",
      disambiguateWithChinese: true,
    }),
    "spell|ourslltt|sugar rush~zh:糖分冲刺（2）",
  );
  assert.equal(
    buildMonsterCanonicalKey({
      source: "OursLLTT",
      englishName: "Swarm of Skeletal Imps",
      chineseName: "骷髅小魔鬼集群（2）",
      disambiguateWithChinese: true,
    }),
    "monster|ourslltt|swarm of skeletal imps~zh:骷髅小魔鬼集群（2）",
  );
  assert.equal(
    buildEntityCanonicalKey("subclassFeature", {
      source: "OursUA24",
      qualifier: "fighter:xphb/cavalier:oursua24@15",
      englishName: "Ferocious Charger",
      chineseName: "冲锋陷阵·",
      disambiguateWithChinese: true,
    }),
    "subclassFeature|oursua24|fighter:xphb/cavalier:oursua24@15|ferocious charger~zh:冲锋陷阵·",
  );

  assert.throws(() => buildSpellCanonicalKey({ source: "", englishName: "Fireball" }), /source is required/i);
  assert.throws(() => buildSpellCanonicalKey({ source: "PHB" }), /missing both/i);
});

test("snapshot id validation and manifest contract check reject invalid or forged data", () => {
  assert.equal(isValidSnapshotId("snap-2026.11.29_v1"), true);
  assert.equal(isValidSnapshotId("../escape"), false);
  assert.equal(isValidSnapshotId("a/b"), false);
  assert.equal(isValidSnapshotId(".."), false);
  assert.equal(isValidSnapshotId(""), false);
  assert.equal(isValidSnapshotId("-badstart"), false);
  assert.equal(isValidSnapshotId("x".repeat(97)), false);

  const valid = {
    schemaVersion: SNAPSHOT_SCHEMA_VERSION,
    id: "snap-v1",
    createdAt: "2026-11-29T04:50:00.000Z",
    entityTypes: ["spell"],
    contentHash: "a".repeat(64),
    sources: {
      english: { kind: "github-pinned" },
      chinese: { kind: "local-5etools" },
    },
    counts: {
      total: 10,
      bilingual: 7,
      enOnly: 2,
      zhOnly: 1,
      conflicts: 0,
      withSideData: 5,
    },
  };
  assert.deepEqual(validateSnapshotManifest(valid), { ok: true, errors: [] });

  assert.deepEqual(validateSnapshotManifest({ ...valid, recipeIndexCount: 0 }), { ok: true, errors: [] });
  assert.deepEqual(validateSnapshotManifest({ ...valid, recipeIndexCount: 12 }), { ok: true, errors: [] });
  assert.equal(validateSnapshotManifest({ ...valid, recipeIndexCount: -1 }).ok, false);

  const invalid = {
    ...valid,
    schemaVersion: 99,
    id: "../bad",
    contentHash: "short",
    counts: { ...valid.counts, total: 99 },
  };
  const res = validateSnapshotManifest(invalid);
  assert.equal(res.ok, false);
  assert.ok(res.errors.length >= 4);
});
