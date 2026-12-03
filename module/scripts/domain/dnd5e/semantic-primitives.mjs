// @ts-check

import { combineBonuses, parseDiceFormula } from "../conversion-utils.mjs";
import { normalizeDamageTypeToken, VALID_DAMAGE_TYPES, VALID_HEALING_TYPES } from "./dnd5e-rules.mjs";

/** @typedef {import('../../../../types/foundry-dnd5e.d.ts').Dnd5eActiveEffectChange} Dnd5eActiveEffectChange */
/** @typedef {import('../../../../types/foundry-dnd5e.d.ts').Dnd5eDamagePart} Dnd5eDamagePart */
/** @typedef {import('../../../../types/foundry-dnd5e.d.ts').Dnd5eDamageScaling} Dnd5eDamageScaling */
/** @typedef {import('../../../../types/recipes.d.ts').LocalizedLabel} LocalizedLabel */
/** @typedef {import('../../../../types/recipes.d.ts').RecipeDamageSpec} RecipeDamageSpec */
/** @typedef {import('../../../../types/rule-semantics.d.ts').BuffChangeIr} BuffChangeIr */

const HAS_CJK_RE = /[\u4e00-\u9fff]/;

/**
 * Split a `LocalizedLabel` (`string | { en?, zh? }`) into `{ en, zh }` pairs.
 * Keeps `en` deterministic for `_id` seeds while preserving direct Chinese text when provided.
 * @param {LocalizedLabel | null | undefined} label
 * @returns {{ en: string, zh: string }}
 */
export function splitLocalizedLabel(label) {
  if (typeof label === "string") {
    const trimmed = label.trim();
    return { en: trimmed, zh: HAS_CJK_RE.test(trimmed) ? trimmed : "" };
  }
  if (label && typeof label === "object") {
    const en = typeof label.en === "string" ? label.en.trim() : "";
    const zh = typeof label.zh === "string" ? label.zh.trim() : "";
    return { en: en || zh, zh };
  }
  return { en: "", zh: "" };
}

/**
 * Map a single structured `BuffChangeIr` into native Foundry `dnd5e` `5.3.x` `ActiveEffect` change entries.
 * Shared across text-derived `activity-mapper.mjs` and the rule recipe compiler.
 * @param {BuffChangeIr} ch
 * @returns {Dnd5eActiveEffectChange[]}
 */
export function mapBuffChangeToFoundryChanges(ch) {
  switch (ch.kind) {
    case "ac-bonus":
      return [{ key: "system.attributes.ac.bonus", mode: 2, value: ch.value }];
    case "ac-calc-mage":
      return [{ key: "system.attributes.ac.calc", mode: 5, value: "mage" }];
    case "ac-formula":
      return [
        { key: "system.attributes.ac.calc", mode: 5, value: "custom" },
        { key: "system.attributes.ac.formula", mode: 5, value: ch.value },
      ];
    case "ac-min":
      return [{ key: "system.attributes.ac.min", mode: 4, value: ch.value }];
    case "save-bonus":
      return [{ key: "system.bonuses.abilities.save", mode: 2, value: ch.value }];
    case "speed-add":
      return [{ key: "system.attributes.movement.walk", mode: 2, value: ch.value }];
    case "speed-multiply":
      return [{ key: "system.attributes.movement.walk", mode: 1, value: ch.value }];
    case "speed-grant":
      if (ch.target === "hover") {
        return [{ key: "system.attributes.movement.hover", mode: 5, value: "true" }];
      }
      return ch.target ? [{ key: `system.attributes.movement.${ch.target}`, mode: 4, value: ch.value }] : [];
    case "damage-resist":
      return [
        { key: "system.traits.dr.value", mode: 2, value: ch.value },
        ...(ch.bypasses ?? []).map(b => ({ key: "system.traits.dr.bypasses", mode: 2, value: b })),
      ];
    case "damage-immune":
      return [{ key: "system.traits.di.value", mode: 2, value: ch.value }];
    case "condition-immune":
      return [{ key: "system.traits.ci.value", mode: 2, value: ch.value }];
    case "sense-grant":
      return ch.target ? [{ key: `system.attributes.senses.ranges.${ch.target}`, mode: 4, value: ch.value }] : [];
    default:
      return [];
  }
}

/**
 * Map and deduplicate an array of `BuffChangeIr` entries stably.
 * @param {readonly BuffChangeIr[]} buffChanges
 * @returns {Dnd5eActiveEffectChange[]}
 */
export function mapBuffChangesToFoundryChanges(buffChanges) {
  if (!Array.isArray(buffChanges) || buffChanges.length === 0) return [];
  /** @type {Dnd5eActiveEffectChange[]} */
  const deduped = [];
  const seen = new Set();
  for (const buff of buffChanges) {
    for (const ch of mapBuffChangeToFoundryChanges(buff)) {
      const sig = `${ch.key}|${ch.mode}|${ch.value}`;
      if (seen.has(sig)) continue;
      seen.add(sig);
      deduped.push(ch);
    }
  }
  return deduped;
}

/**
 * Compile a compact `RecipeDamageSpec` (`formula`, `type`, optional `upcast` or `cantrip`)
 * into a raw `Dnd5eDamagePart` ready for `hydrateSideDataActivities` normalization.
 * @param {RecipeDamageSpec} spec
 * @param {{ isHealing?: boolean }} [options]
 * @returns {Dnd5eDamagePart}
 */
export function compileRecipeDamageSpec(spec, options = {}) {
  const rawTypes = Array.isArray(spec.type) ? spec.type : [spec.type];
  const validSet = options.isHealing ? VALID_HEALING_TYPES : VALID_DAMAGE_TYPES;
  const types = rawTypes
    .map(t => normalizeDamageTypeToken(t))
    .filter(t => validSet.has(t));
  const finalTypes = types.length > 0
    ? types
    : [options.isHealing ? "healing" : "force"];

  /** @type {Dnd5eDamageScaling} */
  let scaling = { mode: "", number: null, formula: "" };
  if (spec.upcast !== undefined) {
    if (typeof spec.upcast === "string") {
      const trimmedUp = spec.upcast.trim();
      if (trimmedUp) {
        const diceMatch = /^(\d+)\s*[dD]\s*(\d+)$/.exec(trimmedUp);
        if (diceMatch) {
          scaling = { mode: "whole", number: Number(diceMatch[1]), formula: "" };
        } else {
          scaling = { mode: "whole", number: null, formula: trimmedUp };
        }
      }
    } else if (spec.upcast && typeof spec.upcast === "object") {
      scaling = {
        mode: spec.upcast.mode,
        number: typeof spec.upcast.number === "number" ? spec.upcast.number : null,
        formula: typeof spec.upcast.formula === "string" ? spec.upcast.formula : "",
      };
    }
  } else if (spec.cantrip === true) {
    scaling = { mode: "whole", number: 1, formula: "" };
  }

  const parsed = parseDiceFormula(String(spec.formula ?? "").trim(), finalTypes, "", scaling);
  if (spec.cantrip === true && parsed.custom.enabled && parsed.custom.formula) {
    parsed.scaling = { mode: "whole", number: 1, formula: "" };
  }
  return {
    ...parsed,
    bonus: combineBonuses(parsed.bonus, ""),
  };
}
