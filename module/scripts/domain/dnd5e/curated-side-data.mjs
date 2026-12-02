// @ts-check

import { normalizeKeyPart } from "../identity.mjs";
import { extractInlineSideData, mergeSideDataDefinitions } from "../side-data.mjs";

/** @typedef {import('../../../../types/fiveetools.d.ts').EntityType} EntityType */

/**
 * @typedef {{
 *   prop: EntityType,
 *   source: string,
 *   englishName: string,
 *   className?: string,
 *   priority?: "default" | "errata",
 *   sideData: Record<string, unknown>,
 * }} CuratedSideDataEntry
 */

/**
 * Torch errata: melee attack targets 1 creature at 5-ft reach, never a 40-ft illumination AoE template.
 * @param {"PHB" | "XPHB"} source
 * @param {string} idSuffix
 * @param {string} lightActivationType
 * @returns {CuratedSideDataEntry}
 */
function makeTorchErrata(source, idSuffix, lightActivationType) {
  return {
    prop: "item",
    source,
    englishName: "Torch",
    priority: "errata",
    sideData: {
      name: "Torch",
      source,
      type: "equipment",
      img: "icons/sundries/lights/torch-brown-lit.webp",
      activities: [
        {
          foundryId: `torchAttack${idSuffix}`,
          name: "Attack",
          type: "attack",
          activation: { type: "action", value: 1 },
          attack: { ability: "str", bonus: "", flat: false, type: { value: "melee", classification: "weapon" } },
          range: { value: "5", units: "ft", override: true },
          target: {
            template: { contiguous: false, units: "ft" },
            affects: { count: "1", type: "creature", choice: false },
            override: true,
            prompt: true,
          },
          damage: {
            includeBase: false,
            parts: [{ custom: { enabled: true, formula: "1" }, types: ["fire"] }],
          },
          otherActivityId: "none",
        },
        {
          foundryId: `torchLight${idSuffix}`,
          name: "Illuminate",
          type: "utility",
          activation: { type: lightActivationType, value: 1 },
          duration: { value: "1", units: "hour", override: true },
          range: { units: "self", override: true },
          target: {
            template: { type: "radius", size: "40", units: "ft", contiguous: false },
            affects: { choice: false },
            override: true,
            prompt: false,
          },
        },
      ],
    },
  };
}

/**
 * Rule 48: Single-button variable resource scaling for Paladin Lay on Hands (2014 PHB vs 2024 XPHB).
 * @param {"PHB" | "XPHB"} source
 * @param {string} englishName
 * @param {string} healId
 * @param {string} secondaryId
 * @param {string} secondaryName
 * @param {"action" | "bonus"} activationType
 * @returns {CuratedSideDataEntry}
 */
function makeLayOnHandsErrata(source, englishName, healId, secondaryId, secondaryName, activationType) {
  const touchTarget = {
    activation: { type: activationType, value: 1 },
    range: { units: "touch", override: true },
    target: { affects: { count: "1", type: "creature" }, override: true, prompt: true },
  };
  return {
    prop: "classFeature",
    source,
    className: "Paladin",
    englishName,
    priority: "errata",
    sideData: {
      name: englishName,
      source,
      identifier: "lay-on-hands",
      system: {
        "uses.max": "5 * @classes.paladin.levels",
        "uses.recovery": [{ period: "lr", type: "recoverAll" }],
      },
      activities: [
        {
          foundryId: healId,
          name: "Heal",
          type: "heal",
          ...touchTarget,
          consumption: {
            spellSlot: false,
            scaling: { allowed: true, max: "@item.uses.value" },
            targets: [{ type: "itemUses", target: "", value: "1", scaling: { mode: "amount", formula: "1" } }],
          },
          healing: { custom: { enabled: true, formula: "@scaling" }, types: ["healing"] },
        },
        {
          foundryId: secondaryId,
          name: secondaryName,
          type: "utility",
          ...touchTarget,
          consumption: {
            spellSlot: false,
            scaling: { allowed: false, max: "" },
            targets: [{ type: "itemUses", target: "", value: "5" }],
          },
        },
      ],
    },
  };
}

/**
 * Rule 14: Barbarian Primal Champion ability cap > 20 (24 in 2014 PHB vs 25 in 2024 XPHB).
 * @param {"PHB" | "XPHB"} source
 * @param {number} maxCap
 * @returns {CuratedSideDataEntry}
 */
function makePrimalChampionErrata(source, maxCap) {
  return {
    prop: "classFeature",
    source,
    className: "Barbarian",
    englishName: "Primal Champion",
    priority: "errata",
    sideData: {
      name: "Primal Champion",
      source,
      identifier: "primal-champion",
      advancement: [
        {
          type: "AbilityScoreImprovement",
          level: 20,
          title: "Primal Champion",
          configuration: {
            points: 0,
            cap: 4,
            max: maxCap,
            fixed: { str: 4, dex: 0, con: 4, int: 0, wis: 0, cha: 0 },
            locked: ["dex", "int", "wis", "cha"],
          },
        },
      ],
    },
  };
}

/**
 * Rules 21 & 54: Monk Stunning Strike (2014 `ki` + `turnEndSource` vs 2024 `monks-focus` + `turnStartSource`).
 * @param {"PHB" | "XPHB"} source
 * @param {string} suffix
 * @param {"ki" | "monks-focus"} resourceTarget
 * @param {"turnEndSource" | "turnStartSource"} turnDuration
 * @param {string} condition
 * @returns {CuratedSideDataEntry}
 */
function makeStunningStrikeErrata(source, suffix, resourceTarget, turnDuration, condition) {
  const effId = `stun${suffix}`;
  return {
    prop: "classFeature",
    source,
    className: "Monk",
    englishName: "Stunning Strike",
    priority: "errata",
    sideData: {
      name: "Stunning Strike",
      source,
      identifier: "stunning-strike",
      effects: [{ foundryId: effId, name: "Stunned", statuses: ["stunned"], turnDuration }],
      activities: [
        {
          foundryId: `stunningStrike${suffix}`,
          name: "Stunning Strike",
          type: "save",
          activation: { type: "", condition },
          consumption: { spellSlot: false, targets: [{ type: "itemUses", target: resourceTarget, value: "1" }] },
          save: { ability: ["con"], dc: { calculation: "wis", formula: "" } },
          effects: [{ foundryId: effId, onSave: false }],
        },
      ],
    },
  };
}

/**
 * Rule 13: Canonical shared class resource pool identifier + recovery formula.
 * @param {"PHB" | "XPHB"} source
 * @param {string} className
 * @param {string} englishName
 * @param {string} identifier
 * @param {string} usesMax
 * @param {"sr" | "lr"} period
 * @returns {CuratedSideDataEntry}
 */
function makeResourcePoolErrata(source, className, englishName, identifier, usesMax, period) {
  return {
    prop: "classFeature",
    source,
    className,
    englishName,
    priority: "errata",
    sideData: {
      name: englishName,
      source,
      identifier,
      system: {
        "uses.max": usesMax,
        "uses.recovery": [{ period, type: "recoverAll" }],
      },
    },
  };
}

/**
 * Minimal pure-errata declarative `sideData` table for core mechanics that prose parsing cannot
 * unambiguously reconstruct, strictly isolated by 2014 (`PHB`) vs 2024 (`XPHB`).
 * @type {readonly CuratedSideDataEntry[]}
 */
export const CURATED_SIDE_DATA = Object.freeze([
  {
    prop: "spell",
    source: "PHB",
    englishName: "Witch Bolt",
    priority: "default",
    sideData: {
      name: "Witch Bolt",
      source: "PHB",
      effects: [
        {
          foundryId: "witchBolt",
          name: "Witch Bolt",
          duration: { seconds: 60 },
          transfer: false,
        },
      ],
    },
  },
  makeTorchErrata("PHB", "", "action"),
  makeTorchErrata("XPHB", "24", "util"),
  makeLayOnHandsErrata("PHB", "Lay on Hands", "lohHeal14", "lohCure14", "Cure Disease / Poison", "action"),
  makeLayOnHandsErrata("XPHB", "Lay On Hands", "lohHeal24", "lohPurify24", "Purify Poison", "bonus"),
  makePrimalChampionErrata("PHB", 24),
  makePrimalChampionErrata("XPHB", 25),
  makeResourcePoolErrata("PHB", "Monk", "Ki", "ki", "@classes.monk.levels", "sr"),
  makeResourcePoolErrata("XPHB", "Monk", "Monk's Focus", "monks-focus", "@classes.monk.levels", "sr"),
  makeStunningStrikeErrata("PHB", "14", "ki", "turnEndSource", "When you hit another creature with a melee weapon attack"),
  makeStunningStrikeErrata("XPHB", "24", "monks-focus", "turnStartSource", "Once per turn when you hit with a Monk weapon or Unarmed Strike"),
  makeResourcePoolErrata("PHB", "Cleric", "Channel Divinity", "channel-divinity", "@scale.cleric.channel-divinity", "sr"),
  makeResourcePoolErrata("XPHB", "Cleric", "Channel Divinity", "channel-divinity", "@scale.cleric.channel-divinity", "lr"),
  makeResourcePoolErrata("PHB", "Bard", "Bardic Inspiration", "bardic-inspiration", "max(1, @abilities.cha.mod)", "lr"),
  makeResourcePoolErrata("XPHB", "Bard", "Bardic Inspiration", "bardic-inspiration", "max(1, @abilities.cha.mod)", "lr"),
  makeResourcePoolErrata("PHB", "Barbarian", "Rage", "rage", "@scale.barbarian.rages", "lr"),
  makeResourcePoolErrata("XPHB", "Barbarian", "Rage", "rage", "@scale.barbarian.rages", "lr"),
]);

/**
 * Find matching curated `sideData` entry by `(prop, source, englishName, [className])`.
 * @param {{
 *   prop: EntityType,
 *   source: string,
 *   englishName: string | null | undefined,
 *   className?: string | null | undefined,
 * }} query
 * @returns {{ sideData: Record<string, unknown>, priority: "default" | "errata" } | null}
 */
export function findCuratedSideData(query) {
  if (!query.englishName || !query.source) return null;
  const srcNorm = normalizeKeyPart(query.source);
  const nameNorm = normalizeKeyPart(query.englishName);
  const clsNorm = query.className ? normalizeKeyPart(query.className) : "";

  for (const entry of CURATED_SIDE_DATA) {
    if (entry.prop !== query.prop) continue;
    if (normalizeKeyPart(entry.source) !== srcNorm) continue;
    if (normalizeKeyPart(entry.englishName) !== nameNorm) continue;
    if (entry.className && clsNorm && normalizeKeyPart(entry.className) !== clsNorm) continue;
    return {
      sideData: structuredClone(entry.sideData),
      priority: entry.priority ?? "default",
    };
  }
  return null;
}

/**
 * Resolve the effective merged `sideData` for an entity record across all declarative layers:
 * curated defaults -> paired `recordSideData` -> curated errata -> inline `englishRaw`/`chineseRaw` -> `extraSideData`.
 * @param {{
 *   prop: EntityType,
 *   source: string,
 *   englishName: string | null | undefined,
 *   className?: string | null | undefined,
 *   recordSideData?: Record<string, unknown> | null | undefined,
 *   englishRaw?: Record<string, unknown> | null | undefined,
 *   chineseRaw?: Record<string, unknown> | null | undefined,
 *   extraSideData?: Record<string, unknown> | null | undefined,
 * }} params
 * @returns {Record<string, unknown> | null}
 */
export function resolveEffectiveSideData({
  prop,
  source,
  englishName,
  className,
  recordSideData,
  englishRaw,
  chineseRaw,
  extraSideData,
}) {
  const curated = findCuratedSideData({ prop, source, englishName, className });
  let current = curated?.priority === "default" ? curated.sideData : null;
  current = mergeSideDataDefinitions(current, recordSideData ?? null);
  if (curated?.priority === "errata") {
    current = mergeSideDataDefinitions(current, curated.sideData);
  }
  current = mergeSideDataDefinitions(current, extractInlineSideData(englishRaw));
  current = mergeSideDataDefinitions(current, extractInlineSideData(chineseRaw));
  current = mergeSideDataDefinitions(current, extraSideData ?? null);
  return current;
}
