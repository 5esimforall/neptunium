// @ts-check

import {
  ABILITY_CODE_MAP,
  ACTIVE_EFFECT_MODE_MAP,
  DEFAULT_FEAT_IMG,
  DEFAULT_SPELL_IMG,
  STANDARD_DND5E_CONDITIONS,
  applySystemDotOverrides,
  buildAsciiIdentifier,
  createBaseActivity,
  deterministicFoundryId,
  expandDotPathObject,
  normalizeRawDamagePart,
} from "./conversion-utils.mjs";
import { normalizeKeyPart } from "./identity.mjs";
import { parseCreatureFeatureUses, stripRechargeTag } from "./monster-features.mjs";
import { renderEntries } from "./text-renderer.mjs";

/** @typedef {import('../../../types/fiveetools.d.ts').Raw5etoolsSideDataMonster} Raw5etoolsSideDataMonster */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eActiveEffectChange} Dnd5eActiveEffectChange */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eActiveEffectData} Dnd5eActiveEffectData */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eActivity} Dnd5eActivity */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eActivityActivation} Dnd5eActivityActivation */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eActivityEffectRef} Dnd5eActivityEffectRef */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eDamagePart} Dnd5eDamagePart */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eNpcDocumentData} Dnd5eNpcDocumentData */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eNpcEmbeddedItem} Dnd5eNpcEmbeddedItem */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eNpcEmbeddedItemFlags} Dnd5eNpcEmbeddedItemFlags */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eNpcSideItemSystemData} Dnd5eNpcSideItemSystemData */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eSpellSource} Dnd5eSpellSource */

/**
 * Convert an `ActiveEffect` change value to a Foundry-safe string.
 * @param {unknown} value
 * @returns {string}
 */
function stringifyChangeValue(value) {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (value === null || value === undefined) return "";
  return JSON.stringify(value);
}

/**
 * Convert `sideData.effects` into Foundry V13 `Dnd5eActiveEffectData[]` + `foundryId -> _id` lookup map.
 * Ported from Plutonium `SideDataInterfaceBase`.
 * @param {unknown[]} rawEffects
 * @param {string} canonicalKey
 * @param {string[]} warnings
 * @param {string} [fallbackImg]
 * @returns {{ effects: Dnd5eActiveEffectData[], idByFoundryId: Map<string, string> }}
 */
export function convertSideDataEffects(rawEffects, canonicalKey, warnings, fallbackImg = DEFAULT_SPELL_IMG) {
  /** @type {Dnd5eActiveEffectData[]} */
  const effects = [];
  /** @type {Map<string, string>} */
  const idByFoundryId = new Map();

  for (let idx = 0; idx < rawEffects.length; idx += 1) {
    const item = rawEffects[idx];
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const raw = /** @type {Record<string, unknown>} */ (expandDotPathObject(item));
    const foundryId = typeof raw.foundryId === "string" && raw.foundryId.trim()
      ? raw.foundryId.trim()
      : null;
    const effectName = typeof raw.name === "string" && raw.name.trim()
      ? raw.name.trim()
      : "Effect";
    const idSeed = foundryId
      ? `${canonicalKey}|effect|${foundryId}`
      : `${canonicalKey}|effect|idx:${idx}:${effectName}`;
    const _id = deterministicFoundryId(idSeed);

    if (foundryId) {
      idByFoundryId.set(foundryId, _id);
    }

    const statuses = Array.isArray(raw.statuses)
      ? raw.statuses.filter(s => typeof s === "string" && s.length > 0)
      : [];

    let img = typeof raw.img === "string" && raw.img.trim() ? raw.img.trim() : "";
    if (!img) {
      img = statuses.length === 1 && STANDARD_DND5E_CONDITIONS.has(statuses[0])
        ? `systems/dnd5e/icons/svg/statuses/${statuses[0]}.svg`
        : fallbackImg;
    }

    const rawDur = raw.duration && typeof raw.duration === "object" && !Array.isArray(raw.duration)
      ? /** @type {Record<string, unknown>} */ (raw.duration)
      : {};

    /** @type {Dnd5eActiveEffectChange[]} */
    const changes = [];
    if (Array.isArray(raw.changes)) {
      for (const ch of raw.changes) {
        if (!ch || typeof ch !== "object" || Array.isArray(ch)) continue;
        const chObj = /** @type {Record<string, unknown>} */ (ch);
        const key = typeof chObj.key === "string" ? chObj.key : "";
        if (!key) continue;
        let mode = 2;
        if (typeof chObj.mode === "number" && Number.isInteger(chObj.mode) && chObj.mode >= 0 && chObj.mode <= 5) {
          mode = chObj.mode;
        } else if (typeof chObj.mode === "string") {
          const mapped = ACTIVE_EFFECT_MODE_MAP[chObj.mode.trim().toUpperCase()];
          if (mapped !== undefined) {
            mode = mapped;
          } else {
            warnings.push(`Unrecognized ActiveEffect change mode "${chObj.mode}" on "${effectName}"; defaulted to ADD (2).`);
          }
        }
        /** @type {Dnd5eActiveEffectChange} */
        const normalizedChange = {
          key,
          mode,
          value: stringifyChangeValue(chObj.value),
        };
        if (typeof chObj.priority === "number") {
          normalizedChange.priority = chObj.priority;
        }
        changes.push(normalizedChange);
      }
    }

    let description = typeof raw.description === "string" ? raw.description : "";
    if (!description && Array.isArray(raw.descriptionEntries)) {
      description = renderEntries(raw.descriptionEntries);
    }

    const flags = raw.flags && typeof raw.flags === "object" && !Array.isArray(raw.flags)
      ? structuredClone(/** @type {Record<string, unknown>} */ (raw.flags))
      : {};

    /** @type {Dnd5eActiveEffectData} */
    const effect = {
      _id,
      name: effectName,
      img,
      type: typeof raw.type === "string" && raw.type ? raw.type : "base",
      origin: typeof raw.origin === "string" ? raw.origin : null,
      transfer: Boolean(raw.transfer),
      disabled: Boolean(raw.disabled),
      duration: {
        startTime: typeof rawDur.startTime === "number" ? rawDur.startTime : null,
        seconds: typeof rawDur.seconds === "number" ? rawDur.seconds : null,
        combat: typeof rawDur.combat === "string" ? rawDur.combat : null,
        rounds: typeof rawDur.rounds === "number" ? rawDur.rounds : null,
        turns: typeof rawDur.turns === "number" ? rawDur.turns : null,
        startRound: typeof rawDur.startRound === "number" ? rawDur.startRound : null,
        startTurn: typeof rawDur.startTurn === "number" ? rawDur.startTurn : null,
      },
      changes,
      statuses,
      description,
      tint: typeof raw.tint === "string" && raw.tint ? raw.tint : "#ffffff",
      sort: typeof raw.sort === "number" ? raw.sort : idx * 10,
      flags,
      system: raw.system && typeof raw.system === "object" && !Array.isArray(raw.system)
        ? structuredClone(/** @type {Record<string, unknown>} */ (raw.system))
        : {},
    };

    effects.push(effect);
  }

  return { effects, idByFoundryId };
}

/**
 * Determine whether a side-data activity activation overrides the parent entity's activation.
 * @param {Record<string, unknown> | null | undefined} rawActActivation
 * @param {{ type: string, value: number | null, condition: string }} parentActivation
 * @returns {Dnd5eActivityActivation}
 */
export function resolveSideDataActivation(rawActActivation, parentActivation) {
  if (!rawActActivation || typeof rawActActivation !== "object" || Array.isArray(rawActActivation)) {
    return {
      type: parentActivation.type,
      value: parentActivation.value,
      condition: parentActivation.condition,
      override: false,
    };
  }

  const rawType = typeof rawActActivation.type === "string" ? rawActActivation.type : undefined;
  const rawValue = typeof rawActActivation.value === "number" ? rawActActivation.value : null;
  const rawCondition = typeof rawActActivation.condition === "string" ? rawActActivation.condition : "";

  if (typeof rawActActivation.override === "boolean") {
    return {
      type: rawType ?? parentActivation.type,
      value: rawValue,
      condition: rawCondition,
      override: rawActActivation.override,
    };
  }

  // Secondary/triggered rider activities in `foundry.json` omit activation or set `type: ""`.
  if (rawType === "") {
    return {
      type: "",
      value: rawValue,
      condition: rawCondition,
      override: true,
    };
  }

  // `foundry.json` often writes boilerplate `{ type: "action" }` even on minute/hour/reaction spells.
  const isBoilerplateAction = rawType === "action" && rawValue === null && !rawCondition;
  if (isBoilerplateAction) {
    return {
      type: parentActivation.type,
      value: parentActivation.value,
      condition: parentActivation.condition,
      override: false,
    };
  }

  const typeDiffers = rawType !== undefined && rawType !== parentActivation.type;
  const valDiffers = rawValue !== null && rawValue !== parentActivation.value;
  const condDiffers = Boolean(rawCondition && rawCondition !== parentActivation.condition);
  const override = typeDiffers || valDiffers || condDiffers;

  return {
    type: rawType ?? parentActivation.type,
    value: rawType !== undefined ? rawValue : (rawValue ?? parentActivation.value),
    condition: rawCondition || (override ? "" : parentActivation.condition),
    override,
  };
}

/**
 * Hydrate an array or keyed map of `sideData` activities into complete `Record<string, Dnd5eActivity>`.
 * Ported from Plutonium `SideDataInterfaceBase` + `DataConverter._pGetMergedActivitiesSystem`.
 * @param {unknown} rawActivitiesInput
 * @param {{
 *   canonicalKey: string,
 *   level?: number,
 *   activation: { type: string, value: number | null, condition: string },
 *   idByFoundryId: Map<string, string>,
 *   warnings: string[],
 *   defaultSpellSlot?: boolean,
 * }} ctx
 * @returns {Record<string, Dnd5eActivity>}
 */
export function hydrateSideDataActivities(rawActivitiesInput, ctx) {
  /** @type {Array<[string | null, unknown]>} */
  const rawActivityEntries = Array.isArray(rawActivitiesInput)
    ? rawActivitiesInput.map(item => [null, item])
    : (rawActivitiesInput && typeof rawActivitiesInput === "object"
      ? Object.entries(rawActivitiesInput)
      : []);

  /** @type {Record<string, Dnd5eActivity>} */
  const activities = {};

  for (let idx = 0; idx < rawActivityEntries.length; idx += 1) {
    const [rawKey, rawItem] = rawActivityEntries[idx];
    if (!rawItem || typeof rawItem !== "object" || Array.isArray(rawItem)) continue;

    const raw = /** @type {Record<string, unknown>} */ (expandDotPathObject(rawItem));
    const actType = typeof raw.type === "string" && raw.type ? raw.type : "utility";
    const actName = typeof raw.name === "string" ? raw.name : "";
    const rawFoundryId = typeof raw.foundryId === "string" && raw.foundryId.trim()
      ? raw.foundryId.trim()
      : null;
    const rawExplicitId = typeof raw._id === "string" && /^[A-Za-z0-9]{16}$/.test(raw._id)
      ? raw._id
      : (rawKey && /^[A-Za-z0-9]{16}$/.test(rawKey) ? rawKey : null);

    const actSeed = rawFoundryId
      ? `${ctx.canonicalKey}|act|${rawFoundryId}`
      : (rawKey
        ? `${ctx.canonicalKey}|act|key:${rawKey}:${actType}:${actName}`
        : `${ctx.canonicalKey}|act|idx:${idx}:${actType}:${actName}`);
    const _id = rawExplicitId ?? deterministicFoundryId(actSeed);

    const rawActActivation = raw.activation && typeof raw.activation === "object" && !Array.isArray(raw.activation)
      ? /** @type {Record<string, unknown>} */ (raw.activation)
      : null;
    const activation = resolveSideDataActivation(rawActActivation, ctx.activation);

    const rawCons = raw.consumption && typeof raw.consumption === "object" && !Array.isArray(raw.consumption)
      ? /** @type {Record<string, unknown>} */ (raw.consumption)
      : null;
    const rawConsScaling = rawCons?.scaling && typeof rawCons.scaling === "object" && !Array.isArray(rawCons.scaling)
      ? /** @type {Record<string, unknown>} */ (rawCons.scaling)
      : null;

    let spellSlot = ctx.defaultSpellSlot !== undefined
      ? ctx.defaultSpellSlot
      : ((ctx.level ?? 0) > 0 && activation.type !== "");
    if (typeof rawCons?.spellSlot === "boolean") {
      spellSlot = rawCons.spellSlot;
    }

    const base = createBaseActivity({
      id: _id,
      type: actType,
      sort: typeof raw.sort === "number" ? raw.sort : (idx + 1) * 100000,
      name: actName,
      img: typeof raw.img === "string" ? raw.img : "",
      activation,
      spellSlot,
    });

    base.consumption = {
      scaling: {
        allowed: Boolean(rawConsScaling?.allowed),
        max: typeof rawConsScaling?.max === "string"
          ? rawConsScaling.max
          : (typeof rawConsScaling?.max === "number" ? String(rawConsScaling.max) : ""),
      },
      spellSlot,
      targets: Array.isArray(rawCons?.targets)
        ? structuredClone(/** @type {Record<string, unknown>[]} */ (rawCons.targets))
        : [],
    };

    if (raw.uses && typeof raw.uses === "object" && !Array.isArray(raw.uses)) {
      const uObj = /** @type {Record<string, unknown>} */ (raw.uses);
      base.uses = {
        spent: typeof uObj.spent === "number" ? uObj.spent : 0,
        max: typeof uObj.max === "string" ? uObj.max : (typeof uObj.max === "number" ? String(uObj.max) : ""),
        recovery: Array.isArray(uObj.recovery) ? structuredClone(uObj.recovery) : [],
      };
    }

    if (raw.description && typeof raw.description === "object" && !Array.isArray(raw.description)) {
      const descObj = /** @type {Record<string, unknown>} */ (raw.description);
      base.description = {
        chatFlavor: typeof descObj.chatFlavor === "string" ? descObj.chatFlavor : "",
      };
    }

    if (raw.range && typeof raw.range === "object" && !Array.isArray(raw.range)) {
      const rObj = /** @type {Record<string, unknown>} */ (raw.range);
      base.range = {
        ...structuredClone(rObj),
        override: typeof rObj.override === "boolean" ? rObj.override : true,
      };
      if (base.range.value !== undefined) {
        base.range.value = String(base.range.value);
      }
    }

    if (raw.duration && typeof raw.duration === "object" && !Array.isArray(raw.duration)) {
      const dObj = /** @type {Record<string, unknown>} */ (raw.duration);
      base.duration = {
        units: typeof dObj.units === "string" ? dObj.units : "inst",
        concentration: Boolean(dObj.concentration),
        override: typeof dObj.override === "boolean" ? dObj.override : true,
        ...(dObj.value !== undefined ? { value: String(dObj.value) } : {}),
        ...(typeof dObj.special === "string" ? { special: dObj.special } : {}),
      };
    }

    if (raw.target && typeof raw.target === "object" && !Array.isArray(raw.target)) {
      const tObj = /** @type {Record<string, unknown>} */ (raw.target);
      const tpl = tObj.template && typeof tObj.template === "object" && !Array.isArray(tObj.template)
        ? /** @type {Record<string, unknown>} */ (tObj.template)
        : {};
      const aff = tObj.affects && typeof tObj.affects === "object" && !Array.isArray(tObj.affects)
        ? /** @type {Record<string, unknown>} */ (tObj.affects)
        : {};
      base.target = {
        template: {
          contiguous: Boolean(tpl.contiguous),
          units: typeof tpl.units === "string" ? tpl.units : "ft",
          ...(typeof tpl.type === "string" ? { type: tpl.type } : {}),
          ...(tpl.size !== undefined ? { size: String(tpl.size) } : {}),
          ...(tpl.width !== undefined ? { width: String(tpl.width) } : {}),
          ...(tpl.height !== undefined ? { height: String(tpl.height) } : {}),
          ...(tpl.count !== undefined ? { count: String(tpl.count) } : {}),
        },
        affects: {
          choice: Boolean(aff.choice),
          ...(typeof aff.type === "string" ? { type: aff.type } : {}),
          ...(aff.count !== undefined ? { count: String(aff.count) } : {}),
          ...(typeof aff.special === "string" ? { special: aff.special } : {}),
        },
        override: typeof tObj.override === "boolean" ? tObj.override : true,
        prompt: typeof tObj.prompt === "boolean" ? tObj.prompt : true,
      };
    }

    if (Array.isArray(raw.effects)) {
      /** @type {Dnd5eActivityEffectRef[]} */
      const resolvedRefs = [];
      for (const ref of raw.effects) {
        if (!ref || typeof ref !== "object" || Array.isArray(ref)) continue;
        const refObj = /** @type {Record<string, unknown>} */ (ref);
        let resolvedId = "";
        if (typeof refObj.foundryId === "string") {
          resolvedId = ctx.idByFoundryId.get(refObj.foundryId) ?? "";
          if (!resolvedId) {
            ctx.warnings.push(`Unresolved sideData effect foundryId "${refObj.foundryId}" in activity "${actName || actType}".`);
            continue;
          }
        } else if (typeof refObj._id === "string" && /^[A-Za-z0-9]{16}$/.test(refObj._id)) {
          resolvedId = refObj._id;
        } else {
          continue;
        }
        /** @type {Dnd5eActivityEffectRef} */
        const cleanRef = { _id: resolvedId };
        if (typeof refObj.onSave === "boolean") {
          cleanRef.onSave = refObj.onSave;
        }
        if (refObj.riders && typeof refObj.riders === "object" && !Array.isArray(refObj.riders)) {
          cleanRef.riders = structuredClone(refObj.riders);
        }
        resolvedRefs.push(cleanRef);
      }
      base.effects = resolvedRefs;
    }

    if (raw.attack && typeof raw.attack === "object" && !Array.isArray(raw.attack)) {
      base.attack = structuredClone(/** @type {Record<string, unknown>} */ (raw.attack));
    }

    if (raw.save && typeof raw.save === "object" && !Array.isArray(raw.save)) {
      const sObj = /** @type {Record<string, unknown>} */ (raw.save);
      const rawAbil = sObj.ability;
      /** @type {string[]} */
      let abilities = [];
      if (Array.isArray(rawAbil)) {
        abilities = rawAbil
          .filter(a => typeof a === "string" && a.length > 0)
          .map(a => ABILITY_CODE_MAP[a.trim().toLowerCase()] ?? a.trim().toLowerCase());
      } else if (typeof rawAbil === "string" && rawAbil.trim()) {
        abilities = [ABILITY_CODE_MAP[rawAbil.trim().toLowerCase()] ?? rawAbil.trim().toLowerCase()];
      }
      const dcObj = sObj.dc && typeof sObj.dc === "object" && !Array.isArray(sObj.dc)
        ? /** @type {Record<string, unknown>} */ (sObj.dc)
        : {};
      base.save = {
        ability: abilities,
        dc: {
          calculation: typeof dcObj.calculation === "string" ? dcObj.calculation : "spellcasting",
          formula: typeof dcObj.formula === "string"
            ? dcObj.formula
            : (typeof dcObj.formula === "number" ? String(dcObj.formula) : ""),
        },
      };
    }

    if (raw.damage && typeof raw.damage === "object" && !Array.isArray(raw.damage)) {
      const dmgObj = /** @type {Record<string, unknown>} */ (raw.damage);
      const parts = Array.isArray(dmgObj.parts)
        ? dmgObj.parts
          .filter(p => p && typeof p === "object" && !Array.isArray(p))
          .map(p => normalizeRawDamagePart(/** @type {Record<string, unknown>} */ (p)))
        : [];
      base.damage = {
        ...(dmgObj.critical && typeof dmgObj.critical === "object"
          ? { critical: structuredClone(/** @type {Record<string, unknown>} */ (dmgObj.critical)) }
          : {}),
        ...(typeof dmgObj.includeBase === "boolean" ? { includeBase: dmgObj.includeBase } : {}),
        ...(dmgObj.onSave === "none" || dmgObj.onSave === "half" || dmgObj.onSave === "full"
          ? { onSave: dmgObj.onSave }
          : {}),
        parts,
      };
    }

    if (raw.healing && typeof raw.healing === "object" && !Array.isArray(raw.healing)) {
      base.healing = normalizeRawDamagePart(/** @type {Record<string, unknown>} */ (raw.healing));
    }

    for (const extraKey of [
      "roll",
      "profiles",
      "summon",
      "creatureTypes",
      "transform",
      "settings",
      "match",
      "bonuses",
      "restrictions",
      "check",
      "midiProperties",
    ]) {
      if (raw[extraKey] !== undefined) {
        base[extraKey] = structuredClone(raw[extraKey]);
      }
    }

    activities[_id] = base;
  }

  return activities;
}

/**
 * Collect unique rider IDs referenced by `activity.effects[*].riders` (Plutonium `_mutPostProcessDocumentData_Item`).
 * @param {Record<string, Dnd5eActivity>} activities
 * @returns {{ activity: string[], effect: string[] } | null}
 */
export function collectItemActivityRiders(activities) {
  /** @type {Set<string>} */
  const actIds = new Set();
  /** @type {Set<string>} */
  const effIds = new Set();

  for (const activity of Object.values(activities)) {
    for (const effRef of activity.effects ?? []) {
      const riders = effRef?.riders;
      if (!riders || typeof riders !== "object" || Array.isArray(riders)) continue;
      const riderObj = /** @type {Record<string, unknown>} */ (riders);
      if (Array.isArray(riderObj.activity)) {
        for (const id of riderObj.activity) {
          if (typeof id === "string" && id) actIds.add(id);
        }
      }
      if (Array.isArray(riderObj.effect)) {
        for (const id of riderObj.effect) {
          if (typeof id === "string" && id) effIds.add(id);
        }
      }
    }
  }

  if (!actIds.size && !effIds.size) return null;
  return {
    activity: [...actIds],
    effect: [...effIds],
  };
}

/**
 * Merge Plutonium-compatible `sideData` (`effects`, `activities`, `system`) over generated automation.
 * Follows Plutonium `DataConverter._pGetMergedActivitiesSystem` precedence:
 * 1. `sideData.activities` replaces generated activities.
 * 2. Else `sideData.system.activities` replaces generated activities.
 * 3. Else generated activities remain; if `sideData.effects` is present alone, effects are linked to them.
 * System-only overrides (without activities or effects) preserve `usedSideDataAutomation = false`.
 * @param {{
 *   system: object,
 *   generatedActivities: Record<string, Dnd5eActivity>,
 *   generatedEffects?: Dnd5eActiveEffectData[],
 *   sideData: Record<string, unknown> | null | undefined,
 *   canonicalKey: string,
 *   level?: number,
 *   activation: { type: string, value: number | null, condition: string },
 *   warnings: string[],
 *   fallbackImg?: string,
 *   defaultSpellSlot?: boolean,
 * }} params
 * @returns {{
 *   activities: Record<string, Dnd5eActivity>,
 *   effects: Dnd5eActiveEffectData[],
 *   usedSideDataAutomation: boolean,
 *   riders: { activity: string[], effect: string[] } | null,
 * }}
 */
export function mergeSideData({
  system,
  generatedActivities,
  generatedEffects = [],
  sideData,
  canonicalKey,
  level = 0,
  activation,
  warnings,
  fallbackImg = DEFAULT_SPELL_IMG,
  defaultSpellSlot,
}) {
  /** @type {Record<string, Dnd5eActivity>} */
  let activities = structuredClone(generatedActivities);
  /** @type {Dnd5eActiveEffectData[]} */
  let effects = structuredClone(generatedEffects);
  let usedSideDataAutomation = false;

  if (!sideData || typeof sideData !== "object" || Array.isArray(sideData)) {
    return {
      activities,
      effects,
      usedSideDataAutomation: false,
      riders: collectItemActivityRiders(activities),
    };
  }

  /** @type {Map<string, string>} */
  let idByFoundryId = new Map();
  let hasSideEffects = false;
  if (Array.isArray(sideData.effects) && sideData.effects.length > 0) {
    const converted = convertSideDataEffects(sideData.effects, canonicalKey, warnings, fallbackImg);
    effects = converted.effects;
    idByFoundryId = converted.idByFoundryId;
    hasSideEffects = effects.length > 0;
  }

  const rawSystem = sideData.system && typeof sideData.system === "object" && !Array.isArray(sideData.system)
    ? /** @type {Record<string, unknown>} */ (expandDotPathObject(sideData.system, "sideData.system"))
    : null;

  const rawSideActivities = Array.isArray(sideData.activities) && sideData.activities.length > 0
    ? sideData.activities
    : null;
  const rawSystemActivities = !rawSideActivities && rawSystem?.activities
    && ((Array.isArray(rawSystem.activities) && rawSystem.activities.length > 0)
      || (typeof rawSystem.activities === "object" && !Array.isArray(rawSystem.activities)
        && Object.keys(rawSystem.activities).length > 0))
    ? rawSystem.activities
    : null;

  if (rawSideActivities) {
    activities = hydrateSideDataActivities(rawSideActivities, {
      canonicalKey,
      level,
      activation,
      idByFoundryId,
      warnings,
      defaultSpellSlot,
    });
    usedSideDataAutomation = true;
  } else if (rawSystemActivities) {
    activities = hydrateSideDataActivities(rawSystemActivities, {
      canonicalKey,
      level,
      activation,
      idByFoundryId,
      warnings,
      defaultSpellSlot,
    });
    usedSideDataAutomation = true;
  } else if (hasSideEffects) {
    usedSideDataAutomation = true;
    const actList = Object.values(activities);
    for (const act of actList) {
      const existingIds = new Set((act.effects ?? []).map(ref => ref._id));
      for (const eff of effects) {
        if (eff.transfer === true) continue;
        if (!existingIds.has(eff._id)) {
          act.effects.push({ _id: eff._id });
        }
      }
    }
  }

  if (rawSystem) {
    const systemWithoutActivities = { ...rawSystem };
    delete systemWithoutActivities.activities;
    applySystemDotOverrides(system, systemWithoutActivities);
  }

  return {
    activities,
    effects,
    usedSideDataAutomation,
    riders: collectItemActivityRiders(activities),
  };
}

/**
 * Apply monster `sideData` (`img`, `system`, `prototypeToken`, `effects`, `items`, `flags`)
 * onto converted NPC structures and embedded items.
 * @param {{
 *   sideData: Raw5etoolsSideDataMonster | null | undefined,
 *   canonicalKey: string,
 *   displayName: string,
 *   defaultImg: string,
 *   sourceMeta: Dnd5eSpellSource,
 *   system: object,
 *   prototypeToken: Dnd5eNpcDocumentData["prototypeToken"],
 *   items: Dnd5eNpcEmbeddedItem[],
 *   warnings: string[],
 * }} params
 * @returns {{
 *   actorImg: string,
 *   actorEffects: Dnd5eActiveEffectData[],
 *   extraActorFlags: Record<string, unknown>,
 *   appliedSideData: boolean,
 * }}
 */
export function applyMonsterSideData({
  sideData,
  canonicalKey,
  displayName,
  defaultImg,
  sourceMeta,
  system,
  prototypeToken,
  items,
  warnings,
}) {
  const actorImg = typeof sideData?.img === "string" && sideData.img.trim()
    ? sideData.img.trim()
    : defaultImg;
  prototypeToken.texture.src = actorImg;

  /** @type {Dnd5eActiveEffectData[]} */
  let actorEffects = [];
  /** @type {Record<string, unknown>} */
  const extraActorFlags = {};
  let appliedSideData = actorImg !== defaultImg;

  if (!sideData || typeof sideData !== "object") {
    return { actorImg, actorEffects, extraActorFlags, appliedSideData };
  }

  if (sideData.system && typeof sideData.system === "object" && !Array.isArray(sideData.system)) {
    applySystemDotOverrides(system, sideData.system);
    appliedSideData = true;
  }
  if (sideData.prototypeToken && typeof sideData.prototypeToken === "object") {
    Object.assign(prototypeToken, structuredClone(sideData.prototypeToken), { name: displayName });
    appliedSideData = true;
  }
  if (Array.isArray(sideData.effects) && sideData.effects.length > 0) {
    actorEffects = convertSideDataEffects(
      /** @type {unknown[]} */ (sideData.effects),
      canonicalKey,
      warnings,
      actorImg,
    ).effects;
    if (actorEffects.length > 0) appliedSideData = true;
  }
  if (Array.isArray(sideData.items) && sideData.items.length > 0) {
    for (let idx = 0; idx < sideData.items.length; idx += 1) {
      const rawSideItem = sideData.items[idx];
      if (!rawSideItem || typeof rawSideItem !== "object" || Array.isArray(rawSideItem)) continue;
      const sideItem = /** @type {Record<string, unknown>} */ (rawSideItem);
      const rawSideName = typeof sideItem.name === "string" ? sideItem.name.trim() : "";
      const cleanSideName = parseCreatureFeatureUses(rawSideName).cleanName || stripRechargeTag(rawSideName);
      const targetKeys = new Set([normalizeKeyPart(rawSideName), normalizeKeyPart(cleanSideName)]);
      targetKeys.delete("");

      const matchedItem = targetKeys.size > 0
        ? items.find(candidate => {
            const np = /** @type {Record<string, unknown> | undefined} */ (candidate.flags?.neptunium);
            const candidateNames = [
              np?.englishName,
              np?.rawEnglishName,
              np?.chineseName,
              candidate.name,
            ];
            return candidateNames.some(n => typeof n === "string" && targetKeys.has(normalizeKeyPart(n)));
          })
        : undefined;

      if (matchedItem) {
        if (typeof sideItem.img === "string" && sideItem.img.trim()) {
          matchedItem.img = sideItem.img.trim();
        }
        if (typeof sideItem.type === "string" && sideItem.type.trim()) {
          matchedItem.type = sideItem.type.trim();
        }
        const existingActs = matchedItem.system.activities ?? {};
        const firstAct = Object.values(existingActs)[0];
        const baseActivation = firstAct?.activation
          ? {
              type: firstAct.activation.type || "action",
              value: firstAct.activation.value ?? 1,
              condition: firstAct.activation.condition || "",
            }
          : { type: "action", value: 1, condition: "" };

        const mergedItem = mergeSideData({
          system: matchedItem.system,
          generatedActivities: existingActs,
          generatedEffects: matchedItem.effects,
          sideData: sideItem,
          canonicalKey: `${canonicalKey}|item|${matchedItem._id}`,
          level: 0,
          activation: baseActivation,
          warnings,
          fallbackImg: matchedItem.img,
          defaultSpellSlot: false,
        });
        matchedItem.system.activities = mergedItem.activities;
        matchedItem.effects = mergedItem.effects;
        if (mergedItem.riders) {
          const prevDnd5e = matchedItem.flags.dnd5e && typeof matchedItem.flags.dnd5e === "object"
            ? /** @type {Record<string, unknown>} */ (matchedItem.flags.dnd5e)
            : {};
          matchedItem.flags.dnd5e = { ...prevDnd5e, riders: mergedItem.riders };
        }
        if (sideItem.flags && typeof sideItem.flags === "object" && !Array.isArray(sideItem.flags)) {
          for (const [ns, val] of Object.entries(sideItem.flags)) {
            if (ns === "neptunium" || !val || typeof val !== "object") continue;
            matchedItem.flags[ns] = structuredClone(val);
          }
        }
        appliedSideData = true;
      } else {
        const fallbackName = cleanSideName || rawSideName || `Item ${idx + 1}`;
        const newItemId = deterministicFoundryId(`${canonicalKey}|side-item|${idx}|${fallbackName}`);
        const newItemImg = typeof sideItem.img === "string" && sideItem.img.trim() ? sideItem.img.trim() : DEFAULT_FEAT_IMG;
        const newItemType = typeof sideItem.type === "string" && sideItem.type.trim() ? sideItem.type.trim() : "feat";
        /** @type {Dnd5eNpcSideItemSystemData} */
        const newSystem = {
          identifier: buildAsciiIdentifier(cleanSideName || rawSideName),
          source: structuredClone(sourceMeta),
          description: { value: "", chat: "" },
          uses: { spent: 0, max: "", recovery: [] },
          activities: {},
        };
        const mergedNew = mergeSideData({
          system: newSystem,
          generatedActivities: {},
          generatedEffects: [],
          sideData: sideItem,
          canonicalKey: `${canonicalKey}|item|${newItemId}`,
          level: 0,
          activation: { type: "action", value: 1, condition: "" },
          warnings,
          fallbackImg: newItemImg,
          defaultSpellSlot: false,
        });
        newSystem.activities = mergedNew.activities;
        /** @type {Dnd5eNpcEmbeddedItemFlags} */
        const newFlags = {
          neptunium: {
            section: "side-data",
            englishName: cleanSideName || rawSideName || null,
            chineseName: null,
          },
        };
        if (mergedNew.riders) {
          newFlags.dnd5e = { riders: mergedNew.riders };
        }
        if (sideItem.flags && typeof sideItem.flags === "object" && !Array.isArray(sideItem.flags)) {
          for (const [ns, val] of Object.entries(sideItem.flags)) {
            if (ns === "neptunium" || !val || typeof val !== "object") continue;
            newFlags[ns] = structuredClone(val);
          }
        }
        items.push({
          _id: newItemId,
          name: fallbackName,
          type: newItemType,
          img: newItemImg,
          system: newSystem,
          effects: mergedNew.effects,
          flags: newFlags,
        });
        appliedSideData = true;
      }
    }
  }
  if (sideData.flags && typeof sideData.flags === "object" && !Array.isArray(sideData.flags)) {
    for (const [ns, val] of Object.entries(sideData.flags)) {
      if (ns === "neptunium" || !val || typeof val !== "object") continue;
      extraActorFlags[ns] = structuredClone(val);
      appliedSideData = true;
    }
  }

  return { actorImg, actorEffects, extraActorFlags, appliedSideData };
}
