import test from "node:test";
import assert from "node:assert/strict";

import {
  fnv1a32,
  isKnown2024Source,
  mapUniOriginToLibrary,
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
import { makeV2Manifest } from "./helpers/uni-fixture.mjs";

test("normalizeKeyPart and FNV-1a shardBucket produce deterministic buckets", () => {
  assert.equal(normalizeKeyPart("  Divine\u00A0Favor "), "divine\u00A0favor");
  assert.equal(normalizeKeyPart("XPHB"), "xphb");
  assert.equal(normalizeKeyPart(null), "");

  // FNV-1a 32-bit standard test vectors for "foobar" and UTF-8 Chinese input
  assert.equal(fnv1a32("foobar"), 0xbf9cf968);
  assert.equal(shardBucket("foobar"), "68");

  const zhKey = "spell:ourscoto:神恩";
  assert.match(shardBucket(zhKey), /^[0-9a-f]{2}$/);
  assert.equal(shardBucket(zhKey), shardBucket(zhKey));
});

test("resolveRulesEdition distinguishes 2014 vs 2024 without guessing from names", () => {
  assert.equal(resolveRulesEdition({ source: "PHB", edition: "2014" }), "2014");
  assert.equal(resolveRulesEdition({ source: "PHB", edition: "2024" }), "2024");
  assert.equal(resolveRulesEdition({ source: "PHB", edition: "classic" }), "2014");
  assert.equal(resolveRulesEdition({ source: "PHB", edition: "one" }), "2024");
  assert.equal(resolveRulesEdition({ source: "XPHB", srd52: true }), "2024");
  assert.equal(resolveRulesEdition({ source: "XPHB", basicRules2024: true }), "2024");
  assert.equal(resolveRulesEdition({ source: "Homebrew" }, { id: "Homebrew", edition: "2014" }), "2014");
  assert.equal(resolveRulesEdition({ source: "Homebrew" }, { id: "Homebrew", edition: "2024" }), "2024");
  assert.equal(resolveRulesEdition({ source: "FRHoF" }), "2024");
  for (const src2024 of ["RHW", "AUD", "DrDe", "DrDe-ACfaS", "HotB", "NF", "XScreen", "XSAC", "XScreenRHW"]) {
    assert.equal(isKnown2024Source(src2024), true, `${src2024} must be recognized as 2024`);
    assert.equal(resolveRulesEdition({ source: src2024 }), "2024");
    assert.equal(inferOfficialSourceEdition(src2024), "2024");
  }
  assert.equal(isKnown2024Source("XMtS"), false);
  assert.equal(inferOfficialSourceEdition("XMtS"), "2014");
  assert.notEqual(resolveRulesEdition({ source: "XMtS" }), "2024");

  // Unknown sources without edition flags remain unknown regardless of display name
  assert.equal(resolveRulesEdition({ source: "Custom" }), "unknown");
});

test("mapUniOriginToLibrary maps 5etools-uni origins cleanly to Neptunium library kinds", () => {
  assert.equal(mapUniOriginToLibrary({ source: "PHB", origin: "official" }), "official");
  assert.equal(mapUniOriginToLibrary({ source: "UA2024", origin: "ua" }), "official");
  assert.equal(mapUniOriginToLibrary({ source: "FTD", origin: "partnered" }, { id: "FTD", upstreamTrack: "official" }), "official");
  assert.equal(mapUniOriginToLibrary({ source: "GrimHollow", origin: "partnered" }, { id: "GrimHollow", upstreamTrack: "homebrew" }), "third-party");
  assert.equal(mapUniOriginToLibrary({ source: "FleeMortals", origin: "homebrew" }), "third-party");
  assert.equal(mapUniOriginToLibrary({ source: "OursCotO", origin: "custom" }), "ours");
  assert.equal(mapUniOriginToLibrary({ source: "OursLLTT", oursSource: "OursLLTT" }), "ours");
  assert.equal(mapUniOriginToLibrary({ source: "OursLocal", zhSource: "OursLocal" }), "ours");
});

test("snapshot id validation and Snapshot v2 manifest contract reject invalid or forged data", () => {
  assert.equal(SNAPSHOT_SCHEMA_VERSION, 2);
  assert.equal(isValidSnapshotId("snap-2026.11.29_v2"), true);
  assert.equal(isValidSnapshotId("../escape"), false);
  assert.equal(isValidSnapshotId("a/b"), false);
  assert.equal(isValidSnapshotId(".."), false);
  assert.equal(isValidSnapshotId(""), false);
  assert.equal(isValidSnapshotId("-badstart"), false);
  assert.equal(isValidSnapshotId("x".repeat(97)), false);

  const valid = makeV2Manifest({
    id: "snap-v2",
    counts: { total: 10, bilingual: 7, enOnly: 2, zhOnly: 1, withSideData: 5 },
    countsByType: { spell: { total: 10, bilingual: 7, enOnly: 2, zhOnly: 1, withSideData: 5 } },
  });
  assert.deepEqual(validateSnapshotManifest(valid), { ok: true, errors: [] });

  // Reject v1 manifests
  assert.equal(validateSnapshotManifest({ ...valid, schemaVersion: 1 }).ok, false);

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
