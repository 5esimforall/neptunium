import test from "node:test";
import assert from "node:assert/strict";

import { isGenericSystemSvgIcon, isNonSpecificReuseIcon, shouldAdoptReuseIcon } from "../module/scripts/domain/srd-reuse.mjs";

test("distinguishes placeholder, monochrome system and specific art for composition and search indexes", () => {
  assert.equal(isNonSpecificReuseIcon("icons/svg/mystery-man.svg"), true);
  assert.equal(isNonSpecificReuseIcon("icons/svg/blank.svg"), true);
  assert.equal(isNonSpecificReuseIcon("icons/svg/dice-target.svg"), true);
  assert.equal(isNonSpecificReuseIcon("tokens/placeholder.webp"), true);
  assert.equal(isNonSpecificReuseIcon("systems/dnd5e/icons/svg/items/weapon.svg"), true);
  assert.equal(isNonSpecificReuseIcon("systems/dnd5e/icons/svg/items/spell.svg"), true);
  assert.equal(isNonSpecificReuseIcon("icons/weapons/swords/sword-broad-steel.webp"), false);
  assert.equal(isGenericSystemSvgIcon("systems/dnd5e/icons/svg/schools/evocation.svg"), true);
  assert.equal(isGenericSystemSvgIcon("icons/weapons/swords/sword-broad-steel.webp"), false);
  assert.equal(
    shouldAdoptReuseIcon("systems/dnd5e/icons/svg/schools/evocation.svg", "systems/dnd5e/icons/svg/schools/evocation.svg"),
    false,
    "Generic school SVG must not clobber #4 school SVG or report reusedIcon: true",
  );
  assert.equal(
    shouldAdoptReuseIcon("icons/svg/dice-target.svg", "systems/dnd5e/icons/svg/dice/d12.svg"),
    false,
    "Wireframe icons/svg/*.svg must never clobber #4 die-size SVG",
  );
});
