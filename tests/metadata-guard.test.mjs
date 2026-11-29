import test from "node:test";
import assert from "node:assert/strict";

import { preserveNeptuniumFlagsOnUpdate } from "../module/scripts/domain/metadata-guard.mjs";

const EXISTING_FLAGS = {
  schemaVersion: 1,
  snapshotId: "snap-v1",
  key: "spell|phb|fireball",
  prop: "spell",
  source: "PHB",
  rulesEdition: "2014",
  library: "official",
  pairingStatus: "bilingual",
  englishName: "Fireball",
  chineseName: "火球术",
  conversionHash: "abc123",
  textLanguage: "zh",
  automationSource: "english-structured",
  degraded: false,
  degradationReasons: [],
};

test("preserveNeptuniumFlagsOnUpdate protects against CPR Medkit full overwrite while keeping sibling flags", () => {
  const changes = {
    name: "火球术",
    flags: {
      "chris-premades": {
        info: { name: "Fireball", version: "1.0.0" },
      },
    },
  };
  const result = preserveNeptuniumFlagsOnUpdate(EXISTING_FLAGS, changes, { diff: false, recursive: false });
  assert.equal(result.protected, true);
  assert.deepEqual(changes.flags.neptunium, EXISTING_FLAGS);
  assert.deepEqual(changes.flags["chris-premades"], { info: { name: "Fireball", version: "1.0.0" } });
});

test("preserveNeptuniumFlagsOnUpdate blocks deletion keys and nullifications unless explicitly allowed", () => {
  const delNested = { flags: { "-=neptunium": null } };
  assert.equal(preserveNeptuniumFlagsOnUpdate(EXISTING_FLAGS, delNested).protected, true);
  assert.equal(Object.hasOwn(delNested.flags, "-=neptunium"), false);
  assert.deepEqual(delNested.flags.neptunium, EXISTING_FLAGS);

  const delDot = { "flags.-=neptunium": null };
  assert.equal(preserveNeptuniumFlagsOnUpdate(EXISTING_FLAGS, delDot).protected, true);
  assert.equal(Object.hasOwn(delDot, "flags.-=neptunium"), false);
  assert.deepEqual(delDot.flags.neptunium, EXISTING_FLAGS);

  const nullFlags = { flags: null };
  assert.equal(preserveNeptuniumFlagsOnUpdate(EXISTING_FLAGS, nullFlags).protected, true);
  assert.deepEqual(nullFlags.flags.neptunium, EXISTING_FLAGS);

  const partialIdentity = { flags: { neptunium: { customNote: "ok", "-=key": null } } };
  assert.equal(preserveNeptuniumFlagsOnUpdate(EXISTING_FLAGS, partialIdentity).protected, true);
  assert.equal(partialIdentity.flags.neptunium.key, "spell|phb|fireball");
  assert.equal(partialIdentity.flags.neptunium.snapshotId, "snap-v1");
  assert.equal(partialIdentity.flags.neptunium.customNote, "ok");

  // Explicit clear option bypasses guard
  const explicitClear = { flags: { "-=neptunium": null } };
  assert.equal(
    preserveNeptuniumFlagsOnUpdate(EXISTING_FLAGS, explicitClear, { neptuniumAllowClear: true }).protected,
    false,
  );
  assert.equal(Object.hasOwn(explicitClear.flags, "-=neptunium"), true);

  // Unrelated updates without neptunium overwrite are untouched
  const normalUpdate = { "system.prepared": 1 };
  assert.equal(preserveNeptuniumFlagsOnUpdate(EXISTING_FLAGS, normalUpdate).protected, false);
  assert.deepEqual(normalUpdate, { "system.prepared": 1 });
});
