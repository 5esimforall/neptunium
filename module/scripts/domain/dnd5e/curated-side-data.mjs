// @ts-check

import { normalizeKeyPart } from "../identity.mjs";
import { extractInlineSideData, mergeSideDataDefinitions } from "../side-data.mjs";

/** @typedef {import('../../../../types/fiveetools.d.ts').EntityType} EntityType */

/**
 * Standardized declarative `sideData` entries for core mechanics that prose parsing cannot
 * unambiguously reconstruct, strictly isolated by source/edition (`PHB`/`DMG` 2014 vs `XPHB`/`XDMG` 2024)
 * and completely free of third-party compendium UUIDs.
 *
 * `priority: "default"` applies beneath upstream `foundry*.json` `sideData`;
 * `priority: "errata"` overrides known broken upstream `foundry*.json` templates (such as Torch's 40-ft attack template)
 * while still yielding to explicit inline `foundry*` overrides in local homebrew (`ours`).
 *
 * @type {ReadonlyArray<{
 *   prop: EntityType,
 *   source: string,
 *   englishName: string,
 *   className?: string,
 *   priority?: "default" | "errata",
 *   sideData: Record<string, unknown>,
 * }>}
 */
export const CURATED_SIDE_DATA = Object.freeze([
  // Errata: Torch melee attack must target 1 creature at 5-ft reach, never a 40-ft illumination AoE template
  {
    prop: "item",
    source: "PHB",
    englishName: "Torch",
    priority: "errata",
    sideData: {
      name: "Torch",
      source: "PHB",
      type: "equipment",
      img: "icons/sundries/lights/torch-brown-lit.webp",
      activities: [
        {
          foundryId: "torchAttack",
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
          foundryId: "torchLight",
          name: "Illuminate",
          type: "utility",
          activation: { type: "action", value: 1 },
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
  },
  {
    prop: "item",
    source: "XPHB",
    englishName: "Torch",
    priority: "errata",
    sideData: {
      name: "Torch",
      source: "XPHB",
      type: "equipment",
      img: "icons/sundries/lights/torch-brown-lit.webp",
      activities: [
        {
          foundryId: "torchAttack24",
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
          foundryId: "torchLight24",
          name: "Illuminate",
          type: "utility",
          activation: { type: "util", value: 1 },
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
  },

  // Rule 48: Single-button variable resource scaling for Paladin Lay on Hands (2014 PHB vs 2024 XPHB)
  {
    prop: "classFeature",
    source: "PHB",
    className: "Paladin",
    englishName: "Lay on Hands",
    priority: "errata",
    sideData: {
      name: "Lay on Hands",
      source: "PHB",
      identifier: "lay-on-hands",
      system: {
        "uses.max": "5 * @classes.paladin.levels",
        "uses.recovery": [{ period: "lr", type: "recoverAll" }],
      },
      activities: [
        {
          foundryId: "lohHeal14",
          name: "Heal",
          type: "heal",
          activation: { type: "action", value: 1 },
          range: { units: "touch", override: true },
          target: { affects: { count: "1", type: "creature" }, override: true, prompt: true },
          consumption: {
            spellSlot: false,
            scaling: { allowed: true, max: "@item.uses.value" },
            targets: [{ type: "itemUses", target: "", value: "1", scaling: { mode: "amount", formula: "1" } }],
          },
          healing: {
            custom: { enabled: true, formula: "@scaling" },
            types: ["healing"],
          },
        },
        {
          foundryId: "lohCure14",
          name: "Cure Disease / Poison",
          type: "utility",
          activation: { type: "action", value: 1 },
          range: { units: "touch", override: true },
          target: { affects: { count: "1", type: "creature" }, override: true, prompt: true },
          consumption: {
            spellSlot: false,
            scaling: { allowed: false, max: "" },
            targets: [{ type: "itemUses", target: "", value: "5" }],
          },
        },
      ],
    },
  },
  {
    prop: "classFeature",
    source: "XPHB",
    className: "Paladin",
    englishName: "Lay On Hands",
    priority: "errata",
    sideData: {
      name: "Lay On Hands",
      source: "XPHB",
      identifier: "lay-on-hands",
      system: {
        "uses.max": "5 * @classes.paladin.levels",
        "uses.recovery": [{ period: "lr", type: "recoverAll" }],
      },
      activities: [
        {
          foundryId: "lohHeal24",
          name: "Heal",
          type: "heal",
          activation: { type: "bonus", value: 1 },
          range: { units: "touch", override: true },
          target: { affects: { count: "1", type: "creature" }, override: true, prompt: true },
          consumption: {
            spellSlot: false,
            scaling: { allowed: true, max: "@item.uses.value" },
            targets: [{ type: "itemUses", target: "", value: "1", scaling: { mode: "amount", formula: "1" } }],
          },
          healing: {
            custom: { enabled: true, formula: "@scaling" },
            types: ["healing"],
          },
        },
        {
          foundryId: "lohPurify24",
          name: "Purify Poison",
          type: "utility",
          activation: { type: "bonus", value: 1 },
          range: { units: "touch", override: true },
          target: { affects: { count: "1", type: "creature" }, override: true, prompt: true },
          consumption: {
            spellSlot: false,
            scaling: { allowed: false, max: "" },
            targets: [{ type: "itemUses", target: "", value: "5" }],
          },
        },
      ],
    },
  },

  // Rule 14: Barbarian Primal Champion ability cap > 20 (24 in 2014 PHB vs 25 in 2024 XPHB)
  {
    prop: "classFeature",
    source: "PHB",
    className: "Barbarian",
    englishName: "Primal Champion",
    priority: "errata",
    sideData: {
      name: "Primal Champion",
      source: "PHB",
      identifier: "primal-champion",
      advancement: [
        {
          type: "AbilityScoreImprovement",
          level: 20,
          title: "Primal Champion",
          configuration: {
            points: 0,
            cap: 4,
            max: 24,
            fixed: { str: 4, dex: 0, con: 4, int: 0, wis: 0, cha: 0 },
            locked: ["dex", "int", "wis", "cha"],
          },
        },
      ],
    },
  },
  {
    prop: "classFeature",
    source: "XPHB",
    className: "Barbarian",
    englishName: "Primal Champion",
    priority: "errata",
    sideData: {
      name: "Primal Champion",
      source: "XPHB",
      identifier: "primal-champion",
      advancement: [
        {
          type: "AbilityScoreImprovement",
          level: 20,
          title: "Primal Champion",
          configuration: {
            points: 0,
            cap: 4,
            max: 25,
            fixed: { str: 4, dex: 0, con: 4, int: 0, wis: 0, cha: 0 },
            locked: ["dex", "int", "wis", "cha"],
          },
        },
      ],
    },
  },

  // Rules 21 & 54: Monk Ki / Monk's Focus & Stunning Strike (2014 "ki" + turnEndSource vs 2024 "monks-focus" + turnStartSource)
  {
    prop: "classFeature",
    source: "PHB",
    className: "Monk",
    englishName: "Ki",
    priority: "errata",
    sideData: {
      name: "Ki",
      source: "PHB",
      identifier: "ki",
      system: {
        "uses.max": "@classes.monk.levels",
        "uses.recovery": [{ period: "sr", type: "recoverAll" }],
      },
    },
  },
  {
    prop: "classFeature",
    source: "XPHB",
    className: "Monk",
    englishName: "Monk's Focus",
    priority: "errata",
    sideData: {
      name: "Monk's Focus",
      source: "XPHB",
      identifier: "monks-focus",
      system: {
        "uses.max": "@classes.monk.levels",
        "uses.recovery": [{ period: "sr", type: "recoverAll" }],
      },
    },
  },
  {
    prop: "classFeature",
    source: "PHB",
    className: "Monk",
    englishName: "Stunning Strike",
    priority: "errata",
    sideData: {
      name: "Stunning Strike",
      source: "PHB",
      identifier: "stunning-strike",
      effects: [
        {
          foundryId: "stun14",
          name: "Stunned",
          statuses: ["stunned"],
          turnDuration: "turnEndSource",
        },
      ],
      activities: [
        {
          foundryId: "stunningStrike14",
          name: "Stunning Strike",
          type: "save",
          activation: { type: "", condition: "When you hit another creature with a melee weapon attack" },
          consumption: {
            spellSlot: false,
            targets: [{ type: "itemUses", target: "ki", value: "1" }],
          },
          save: { ability: ["con"], dc: { calculation: "wis", formula: "" } },
          effects: [{ foundryId: "stun14", onSave: false }],
        },
      ],
    },
  },
  {
    prop: "classFeature",
    source: "XPHB",
    className: "Monk",
    englishName: "Stunning Strike",
    priority: "errata",
    sideData: {
      name: "Stunning Strike",
      source: "XPHB",
      identifier: "stunning-strike",
      effects: [
        {
          foundryId: "stun24",
          name: "Stunned",
          statuses: ["stunned"],
          turnDuration: "turnStartSource",
        },
      ],
      activities: [
        {
          foundryId: "stunningStrike24",
          name: "Stunning Strike",
          type: "save",
          activation: { type: "", condition: "Once per turn when you hit with a Monk weapon or Unarmed Strike" },
          consumption: {
            spellSlot: false,
            targets: [{ type: "itemUses", target: "monks-focus", value: "1" }],
          },
          save: { ability: ["con"], dc: { calculation: "wis", formula: "" } },
          effects: [{ foundryId: "stun24", onSave: false }],
        },
      ],
    },
  },

  // Canonical shared class resource identifiers (Rule 13)
  {
    prop: "classFeature",
    source: "PHB",
    className: "Cleric",
    englishName: "Channel Divinity",
    priority: "errata",
    sideData: {
      name: "Channel Divinity",
      source: "PHB",
      identifier: "channel-divinity",
      system: {
        "uses.max": "@scale.cleric.channel-divinity",
        "uses.recovery": [{ period: "sr", type: "recoverAll" }],
      },
    },
  },
  {
    prop: "classFeature",
    source: "XPHB",
    className: "Cleric",
    englishName: "Channel Divinity",
    priority: "errata",
    sideData: {
      name: "Channel Divinity",
      source: "XPHB",
      identifier: "channel-divinity",
      system: {
        "uses.max": "@scale.cleric.channel-divinity",
        "uses.recovery": [{ period: "lr", type: "recoverAll" }],
      },
    },
  },
  {
    prop: "classFeature",
    source: "PHB",
    className: "Bard",
    englishName: "Bardic Inspiration",
    priority: "errata",
    sideData: {
      name: "Bardic Inspiration",
      source: "PHB",
      identifier: "bardic-inspiration",
      system: {
        "uses.max": "max(1, @abilities.cha.mod)",
        "uses.recovery": [{ period: "lr", type: "recoverAll" }],
      },
    },
  },
  {
    prop: "classFeature",
    source: "XPHB",
    className: "Bard",
    englishName: "Bardic Inspiration",
    priority: "errata",
    sideData: {
      name: "Bardic Inspiration",
      source: "XPHB",
      identifier: "bardic-inspiration",
      system: {
        "uses.max": "max(1, @abilities.cha.mod)",
        "uses.recovery": [{ period: "lr", type: "recoverAll" }],
      },
    },
  },
  {
    prop: "classFeature",
    source: "PHB",
    className: "Barbarian",
    englishName: "Rage",
    priority: "errata",
    sideData: {
      name: "Rage",
      source: "PHB",
      identifier: "rage",
      system: {
        "uses.max": "@scale.barbarian.rages",
        "uses.recovery": [{ period: "lr", type: "recoverAll" }],
      },
    },
  },
  {
    prop: "classFeature",
    source: "XPHB",
    className: "Barbarian",
    englishName: "Rage",
    priority: "errata",
    sideData: {
      name: "Rage",
      source: "XPHB",
      identifier: "rage",
      system: {
        "uses.max": "@scale.barbarian.rages",
        "uses.recovery": [{ period: "lr", type: "recoverAll" }],
      },
    },
  },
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
 * 1. Curated default `sideData`
 * 2. Upstream/paired `recordSideData` (`foundry.json` / `foundry-*.json` / brew `foundry*`)
 * 3. Curated errata `sideData` (fixes known broken upstream templates like Torch's 40-ft attack template)
 * 4. Inline `foundry*` fields on `englishRaw`
 * 5. Inline `foundry*` fields on `chineseRaw`
 * 6. Caller-provided `extraSideData`
 *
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
