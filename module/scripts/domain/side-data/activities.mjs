// @ts-check

import { conversionNotice } from "../conversion-notice.mjs";
import {
  ABILITY_CODE_MAP,
  createBaseActivity,
  deterministicFoundryId,
  expandDotPathObject,
  normalizeRawDamagePart,
} from "../conversion-utils.mjs";
import {
  formatActivationConditionLabel,
  localizeSideDataActivityName,
} from "../dnd5e/automation-labels.mjs";
import {
  VALID_DAMAGE_TYPES,
  applyAttackOtherActivityPolicy,
  normalizeConsumptionTargets,
  normalizeDamageTypeToken,
  normalizeDnd5eFormula,
  sanitizeDamagePart,
  sanitizeIconPath,
} from "../dnd5e/dnd5e-rules.mjs";
import {
  FOUNDRY_UUID_RE,
  SPELL_TAG_UUID_RE,
  sanitizeShortText,
  shortHashHex,
} from "./effects.mjs";

/** @typedef {import('../../../../types/fiveetools.d.ts').RulesEdition} RulesEdition */
/** @typedef {import('../../../../types/foundry-dnd5e.d.ts').ConversionNotice} ConversionNotice */
/** @typedef {import('../../../../types/foundry-dnd5e.d.ts').Dnd5eActiveEffectData} Dnd5eActiveEffectData */
/** @typedef {import('../../../../types/foundry-dnd5e.d.ts').Dnd5eActivity} Dnd5eActivity */
/** @typedef {import('../../../../types/foundry-dnd5e.d.ts').Dnd5eActivityActivation} Dnd5eActivityActivation */
/** @typedef {import('../../../../types/foundry-dnd5e.d.ts').Dnd5eActivityEffectRef} Dnd5eActivityEffectRef */
/** @typedef {import('../../../../types/rule-semantics.d.ts').AutomationLabelLocale} AutomationLabelLocale */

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
  const rawCondition = typeof rawActActivation.condition === "string"
    ? sanitizeShortText(rawActActivation.condition)
    : "";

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
 * Normalize `uses.recovery` array entries for `dnd5e` `5.3.3` DataModels.
 * @param {unknown} rawRecovery
 * @param {{ isSpell: boolean, isCreature: boolean, warnings: ConversionNotice[] }} ctx
 * @returns {import('../../../../types/foundry-dnd5e.d.ts').Dnd5eUsesRecoveryRule[]}
 */
export function normalizeUsesRecoveryList(rawRecovery, ctx) {
  if (!Array.isArray(rawRecovery)) return [];
  /** @type {import('../../../../types/foundry-dnd5e.d.ts').Dnd5eUsesRecoveryRule[]} */
  const out = [];
  for (const item of rawRecovery) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const obj = /** @type {Record<string, unknown>} */ (structuredClone(item));
    const period = typeof obj.period === "string" && obj.period.trim() ? obj.period.trim() : "lr";
    const rawFormula = typeof obj.formula === "string" && obj.formula.trim()
      ? normalizeDnd5eFormula(obj.formula.trim(), {
          isSpell: ctx.isSpell,
          isCreature: ctx.isCreature,
          warnings: ctx.warnings,
          contextLabel: "uses.recovery.formula",
        })
      : "";
    const type = typeof obj.type === "string" && obj.type.trim()
      ? obj.type.trim()
      : (rawFormula ? "formula" : "recoverAll");
    out.push({
      ...obj,
      period,
      type,
      ...(rawFormula ? { formula: rawFormula } : {}),
    });
  }
  return out;
}

/**
 * Hydrate an array or keyed map of `sideData` activities into complete `Record<string, Dnd5eActivity>`.
 * Ported from Plutonium `SideDataInterfaceBase` + `DataConverter._pGetMergedActivitiesSystem`,
 * upgraded with `dnd5e` `5.3.3` consumption, formula, icon, `check`/`cast`, and `otherActivityId` guards.
 * @param {unknown} rawActivitiesInput
 * @param {{
 *   canonicalKey: string,
 *   level?: number,
 *   activation: { type: string, value: number | null, condition: string },
 *   idByFoundryId: Map<string, string>,
 *   warnings: ConversionNotice[],
 *   defaultSpellSlot?: boolean,
 *   rulesEdition?: RulesEdition,
 *   isSpell?: boolean,
 *   isCreature?: boolean,
 *   isClassOrSubclassFeature?: boolean,
 *   defaultOnSave?: "none" | "half" | "full",
 *   entityDamageTypes?: string[],
 *   isOngoingDuration?: boolean,
 *   hasMultipleCastingTimes?: boolean,
 *   resolveSpellUuid?: (ref: { name: string, source: string, rulesEdition: RulesEdition }) => string | null,
 *   locale?: AutomationLabelLocale,
 *   parentEnglishName?: string | null,
 *   parentDisplayName?: string | null,
 * }} ctx
 * @returns {Record<string, Dnd5eActivity>}
 */
export function hydrateSideDataActivities(rawActivitiesInput, ctx) {
  const rulesEdition = ctx.rulesEdition ?? "unknown";
  const isSpell = ctx.isSpell ?? ((ctx.level ?? 0) > 0 || ctx.defaultSpellSlot === true);
  const isCreature = Boolean(ctx.isCreature);
  const isClassOrSubclassFeature = Boolean(ctx.isClassOrSubclassFeature);
  const locale = ctx.locale ?? "en";
  const parentEnglishName = ctx.parentEnglishName ?? null;
  const parentDisplayName = ctx.parentDisplayName ?? null;

  /** @type {Array<[string | null, unknown]>} */
  const rawActivityEntries = Array.isArray(rawActivitiesInput)
    ? rawActivitiesInput.map(item => [null, item])
    : (rawActivitiesInput && typeof rawActivitiesInput === "object"
      ? Object.entries(rawActivitiesInput)
      : []);

  /** @type {Array<[string | null, Record<string, unknown>]>} */
  const expandedActivityEntries = [];
  for (const [rawKey, rawItem] of rawActivityEntries) {
    if (!rawItem || typeof rawItem !== "object" || Array.isArray(rawItem)) continue;
    expandedActivityEntries.push([rawKey, /** @type {Record<string, unknown>} */ (expandDotPathObject(rawItem))]);
  }

  let hasReplenishUsesActivity = false;
  let hasSummonSibling = false;
  let hasPrimaryCastSibling = false;

  if (isSpell && (ctx.level ?? 0) > 0 && expandedActivityEntries.length >= 2) {
    for (const [, raw] of expandedActivityEntries) {
      const actType = typeof raw.type === "string" && raw.type ? raw.type : "utility";
      const rawCons = raw.consumption && typeof raw.consumption === "object" && !Array.isArray(raw.consumption)
        ? /** @type {Record<string, unknown>} */ (raw.consumption)
        : null;
      const targets = Array.isArray(rawCons?.targets) ? rawCons.targets : [];
      if (targets.some(t => t && typeof t === "object" && (/** @type {Record<string, unknown>} */ (t)).type === "itemUses" && String((/** @type {Record<string, unknown>} */ (t)).value ?? "").trim().startsWith("-"))) {
        hasReplenishUsesActivity = true;
      }
      if (actType === "summon") {
        hasSummonSibling = true;
      }
    }

    for (const [, raw] of expandedActivityEntries) {
      const actType = typeof raw.type === "string" && raw.type ? raw.type : "utility";
      const rawActActivation = raw.activation && typeof raw.activation === "object" && !Array.isArray(raw.activation)
        ? /** @type {Record<string, unknown>} */ (raw.activation)
        : null;
      const rawCond = typeof rawActActivation?.condition === "string" ? sanitizeShortText(rawActActivation.condition).trim() : "";
      const rawCons = raw.consumption && typeof raw.consumption === "object" && !Array.isArray(raw.consumption)
        ? /** @type {Record<string, unknown>} */ (raw.consumption)
        : null;
      const targets = Array.isArray(rawCons?.targets) ? rawCons.targets : [];
      const hasPositiveOnlyItemUse = hasReplenishUsesActivity
        && targets.some(t => t && typeof t === "object" && (/** @type {Record<string, unknown>} */ (t)).type === "itemUses" && !String((/** @type {Record<string, unknown>} */ (t)).value ?? "").trim().startsWith("-"))
        && !targets.some(t => t && typeof t === "object" && (/** @type {Record<string, unknown>} */ (t)).type === "itemUses" && String((/** @type {Record<string, unknown>} */ (t)).value ?? "").trim().startsWith("-"));
      const resolvedSiblingAct = resolveSideDataActivation(rawActActivation, ctx.activation);

      if (
        rawCons?.spellSlot !== false
        && resolvedSiblingAct.type !== ""
        && (!rawCond || rawCond === ctx.activation.condition)
        && (ctx.hasMultipleCastingTimes || resolvedSiblingAct.override === false || resolvedSiblingAct.type === ctx.activation.type)
        && (actType === "summon" || !hasPositiveOnlyItemUse)
      ) {
        hasPrimaryCastSibling = true;
        break;
      }
    }
  }

  /** @type {Record<string, Dnd5eActivity>} */
  const activities = {};

  for (let idx = 0; idx < expandedActivityEntries.length; idx += 1) {
    const [rawKey, raw] = expandedActivityEntries[idx];
    let actType = typeof raw.type === "string" && raw.type ? raw.type : "utility";
    const rawActName = typeof raw.name === "string" ? sanitizeShortText(raw.name) : "";
    const rawActNameZh = typeof raw.nameZh === "string" && raw.nameZh.trim()
      ? sanitizeShortText(raw.nameZh.trim())
      : "";
    const actName = locale === "zh" && rawActNameZh
      ? rawActNameZh
      : localizeSideDataActivityName(rawActName, {
          locale,
          parentEnglishName,
          parentDisplayName,
        });
    const rawFoundryId = typeof raw.foundryId === "string" && raw.foundryId.trim()
      ? raw.foundryId.trim()
      : null;
    const rawExplicitId = typeof raw._id === "string" && /^[A-Za-z0-9]{16}$/.test(raw._id)
      ? raw._id
      : (rawKey && /^[A-Za-z0-9]{16}$/.test(rawKey) ? rawKey : null);

    const actSeed = rawFoundryId
      ? `${ctx.canonicalKey}|act|${rawFoundryId}`
      : (rawKey
        ? `${ctx.canonicalKey}|act|key:${rawKey}:${actType}:${rawActName}`
        : `${ctx.canonicalKey}|act|idx:${idx}:${actType}:${rawActName}`);
    const _id = rawExplicitId ?? deterministicFoundryId(actSeed);

    // Handle `cast` activity hydration & Rule 11 level-up feature guard
    /** @type {Record<string, unknown> | null} */
    let hydratedCastSpell = null;
    let castFallbackFlavor = "";
    if (actType === "cast") {
      const rawSpell = raw.spell && typeof raw.spell === "object" && !Array.isArray(raw.spell)
        ? /** @type {Record<string, unknown>} */ (raw.spell)
        : {};
      const rawUuid = typeof rawSpell.uuid === "string" ? rawSpell.uuid.trim() : "";
      let resolvedUuid = "";
      let spellLabel = "";

      if (FOUNDRY_UUID_RE.test(rawUuid) && !rawUuid.startsWith("Compendium.neptunium.")) {
        resolvedUuid = rawUuid;
      } else {
        const tagMatch = SPELL_TAG_UUID_RE.exec(rawUuid);
        if (tagMatch) {
          const spName = tagMatch[1].trim();
          const spSrc = (tagMatch[2] ?? (rulesEdition === "2024" ? "XPHB" : "PHB")).trim();
          spellLabel = spName;
          if (typeof ctx.resolveSpellUuid === "function") {
            const candidate = (ctx.resolveSpellUuid({ name: spName, source: spSrc, rulesEdition }) ?? "").trim();
            if (candidate && FOUNDRY_UUID_RE.test(candidate) && !candidate.startsWith("Compendium.neptunium.")) {
              resolvedUuid = candidate;
            }
          }
        }
      }

      if (isClassOrSubclassFeature || !resolvedUuid) {
        actType = "utility";
        if (spellLabel) {
          castFallbackFlavor = `Cast ${spellLabel}`;
        }
        if (isClassOrSubclassFeature) {
          ctx.warnings.push(conversionNotice("cast-activity-feature-downgraded", { activity: actName || spellLabel || _id }));
        } else {
          ctx.warnings.push(conversionNotice("cast-activity-unresolved-downgraded", { activity: actName || spellLabel || _id }));
        }
      } else {
        const rawChallenge = rawSpell.challenge && typeof rawSpell.challenge === "object" && !Array.isArray(rawSpell.challenge)
          ? /** @type {Record<string, unknown>} */ (rawSpell.challenge)
          : {};
        hydratedCastSpell = {
          uuid: resolvedUuid,
          ability: typeof rawSpell.ability === "string" ? rawSpell.ability : "",
          level: typeof rawSpell.level === "number" ? rawSpell.level : null,
          properties: Array.isArray(rawSpell.properties)
            ? rawSpell.properties.filter(p => typeof p === "string")
            : ["vocal", "somatic", "material"],
          spellbook: typeof rawSpell.spellbook === "boolean" ? rawSpell.spellbook : true,
          challenge: {
            attack: typeof rawChallenge.attack === "number" ? rawChallenge.attack : null,
            save: typeof rawChallenge.save === "number" ? rawChallenge.save : null,
            override: Boolean(rawChallenge.override ?? (rawChallenge.save !== undefined || rawChallenge.attack !== undefined)),
          },
        };
      }
    }

    const rawActActivation = raw.activation && typeof raw.activation === "object" && !Array.isArray(raw.activation)
      ? /** @type {Record<string, unknown>} */ (raw.activation)
      : null;
    const rawCondText = typeof rawActActivation?.condition === "string"
      ? sanitizeShortText(rawActActivation.condition)
      : "";
    const rawCondZh = typeof rawActActivation?.conditionZh === "string" && rawActActivation.conditionZh.trim()
      ? sanitizeShortText(rawActActivation.conditionZh.trim())
      : "";
    const activation = resolveSideDataActivation(rawActActivation, ctx.activation);
    if (locale === "zh" && rawCondZh) {
      activation.condition = rawCondZh;
    } else if (activation.condition) {
      activation.condition = formatActivationConditionLabel(activation.condition, locale);
    }

    const rawImg = typeof raw.img === "string" && raw.img.trim()
      ? sanitizeIconPath(raw.img.trim(), "", ctx.warnings, `activity "${actName || actType}" img`)
      : "";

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
    } else if (
      ctx.defaultSpellSlot === undefined
      && isSpell
      && (ctx.level ?? 0) > 0
      && expandedActivityEntries.length >= 2
      && activation.type !== ""
    ) {
      const rawTargets = Array.isArray(rawCons?.targets) ? rawCons.targets : [];
      const isPositiveItemUseConsumer = hasReplenishUsesActivity
        && rawTargets.some(t => t && typeof t === "object" && (/** @type {Record<string, unknown>} */ (t)).type === "itemUses" && !String((/** @type {Record<string, unknown>} */ (t)).value ?? "").trim().startsWith("-"))
        && !rawTargets.some(t => t && typeof t === "object" && (/** @type {Record<string, unknown>} */ (t)).type === "itemUses" && String((/** @type {Record<string, unknown>} */ (t)).value ?? "").trim().startsWith("-"));
      const isSecondaryTriggerActivation = hasPrimaryCastSibling && (
        (Boolean(rawCondText) && rawCondText !== ctx.activation.condition)
        || (!ctx.hasMultipleCastingTimes && activation.override === true && ["bonus", "reaction", "special"].includes(activation.type) && activation.type !== ctx.activation.type)
      );
      const isSummonPairedCombatRider = ctx.isOngoingDuration === true
        && hasSummonSibling
        && (actType === "save" || actType === "attack" || actType === "damage");
      if (
        isPositiveItemUseConsumer
        || isSecondaryTriggerActivation
        || isSummonPairedCombatRider
      ) {
        spellSlot = false;
      }
    }

    const base = createBaseActivity({
      id: _id,
      type: actType,
      sort: typeof raw.sort === "number" ? raw.sort : (idx + 1) * 100000,
      name: actName,
      img: rawImg,
      activation,
      spellSlot,
    });

    const rawScaleMax = typeof rawConsScaling?.max === "string"
      ? rawConsScaling.max
      : (typeof rawConsScaling?.max === "number" ? String(rawConsScaling.max) : "");

    base.consumption = {
      scaling: {
        allowed: Boolean(rawConsScaling?.allowed),
        max: rawScaleMax
          ? normalizeDnd5eFormula(rawScaleMax, {
              isSpell,
              isCreature,
              warnings: ctx.warnings,
              contextLabel: `activity "${actName || actType}" consumption.scaling.max`,
            })
          : "",
      },
      spellSlot,
      targets: normalizeConsumptionTargets(
        Array.isArray(rawCons?.targets) ? rawCons.targets : [],
        {
          activityId: _id,
          rulesEdition,
          isSpell,
          isCreature,
          warnings: ctx.warnings,
        },
      ),
    };

    if (raw.uses && typeof raw.uses === "object" && !Array.isArray(raw.uses)) {
      const uObj = /** @type {Record<string, unknown>} */ (raw.uses);
      const rawMax = typeof uObj.max === "string" ? uObj.max : (typeof uObj.max === "number" ? String(uObj.max) : "");
      base.uses = {
        spent: typeof uObj.spent === "number" ? uObj.spent : 0,
        max: rawMax
          ? normalizeDnd5eFormula(rawMax, {
              isSpell,
              isCreature,
              warnings: ctx.warnings,
              contextLabel: `activity "${actName || actType}" uses.max`,
            })
          : "",
        recovery: normalizeUsesRecoveryList(uObj.recovery, { isSpell, isCreature, warnings: ctx.warnings }),
      };
    }

    // Rule 8: If activity consumes own `activityUses` without an explicit `uses.max`, default `uses.max` to "1"
    if (
      base.consumption.targets.some(t => t?.type === "activityUses" && !String(t.target ?? "").trim())
      && (!base.uses.max || base.uses.max === "0")
    ) {
      base.uses = {
        spent: base.uses.spent ?? 0,
        max: "1",
        recovery: base.uses.recovery?.length ? base.uses.recovery : [{ period: "lr", type: "recoverAll" }],
      };
    }

    if (locale === "zh" && typeof raw.descriptionZh === "string" && raw.descriptionZh.trim()) {
      base.description = {
        chatFlavor: sanitizeShortText(raw.descriptionZh.trim()),
      };
    } else if (typeof raw.description === "string" && raw.description.trim()) {
      base.description = {
        chatFlavor: sanitizeShortText(raw.description.trim()),
      };
    } else if (raw.description && typeof raw.description === "object" && !Array.isArray(raw.description)) {
      const descObj = /** @type {Record<string, unknown>} */ (raw.description);
      base.description = {
        chatFlavor: typeof descObj.chatFlavor === "string" ? sanitizeShortText(descObj.chatFlavor) : "",
      };
    } else if (castFallbackFlavor) {
      base.description = { chatFlavor: castFallbackFlavor };
    }

    if (raw.range && typeof raw.range === "object" && !Array.isArray(raw.range)) {
      const rObj = /** @type {Record<string, unknown>} */ (raw.range);
      base.range = {
        ...structuredClone(rObj),
        override: typeof rObj.override === "boolean" ? rObj.override : true,
      };
      if (base.range.value !== undefined) {
        base.range.value = normalizeDnd5eFormula(String(base.range.value), {
          isSpell,
          isCreature,
          warnings: ctx.warnings,
          contextLabel: `activity "${actName || actType}" range.value`,
        });
      }
      if (typeof base.range.special === "string") {
        base.range.special = sanitizeShortText(base.range.special);
      }
    }

    if (raw.duration && typeof raw.duration === "object" && !Array.isArray(raw.duration)) {
      const dObj = /** @type {Record<string, unknown>} */ (raw.duration);
      base.duration = {
        units: typeof dObj.units === "string" ? dObj.units : "inst",
        concentration: Boolean(dObj.concentration),
        override: typeof dObj.override === "boolean" ? dObj.override : true,
        ...(dObj.value !== undefined
          ? {
              value: normalizeDnd5eFormula(String(dObj.value), {
                isSpell,
                isCreature,
                warnings: ctx.warnings,
                contextLabel: `activity "${actName || actType}" duration.value`,
              }),
            }
          : {}),
        ...(typeof dObj.special === "string" ? { special: sanitizeShortText(dObj.special) } : {}),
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
      const sanitizeTargetField = (/** @type {unknown} */ v) =>
        normalizeDnd5eFormula(String(v), { isSpell, isCreature, warnings: ctx.warnings, contextLabel: "target" });
      base.target = {
        template: {
          contiguous: Boolean(tpl.contiguous),
          units: typeof tpl.units === "string" ? tpl.units : "ft",
          ...(typeof tpl.type === "string" ? { type: tpl.type } : {}),
          ...(tpl.size !== undefined ? { size: sanitizeTargetField(tpl.size) } : {}),
          ...(tpl.width !== undefined ? { width: sanitizeTargetField(tpl.width) } : {}),
          ...(tpl.height !== undefined ? { height: sanitizeTargetField(tpl.height) } : {}),
          ...(tpl.count !== undefined ? { count: sanitizeTargetField(tpl.count) } : {}),
        },
        affects: {
          choice: Boolean(aff.choice),
          ...(typeof aff.type === "string" ? { type: aff.type } : {}),
          ...(aff.count !== undefined ? { count: sanitizeTargetField(aff.count) } : {}),
          ...(typeof aff.special === "string" ? { special: sanitizeShortText(aff.special) } : {}),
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
            ctx.warnings.push(conversionNotice("side-data-effect-unresolved", { foundryId: refObj.foundryId, activity: actName || actType }));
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
        if (refObj.level && typeof refObj.level === "object" && !Array.isArray(refObj.level)) {
          cleanRef.level = structuredClone(refObj.level);
        }
        if (refObj.riders && typeof refObj.riders === "object" && !Array.isArray(refObj.riders)) {
          cleanRef.riders = structuredClone(refObj.riders);
        }
        resolvedRefs.push(cleanRef);
      }
      base.effects = resolvedRefs;
    }

    if (raw.attack && typeof raw.attack === "object" && !Array.isArray(raw.attack)) {
      const clonedAtk = structuredClone(/** @type {Record<string, unknown>} */ (raw.attack));
      if (typeof clonedAtk.bonus === "string" && clonedAtk.bonus) {
        clonedAtk.bonus = normalizeDnd5eFormula(clonedAtk.bonus, {
          isSpell,
          isCreature,
          warnings: ctx.warnings,
          contextLabel: `activity "${actName || actType}" attack.bonus`,
        });
      }
      base.attack = clonedAtk;
    }

    if (typeof raw.otherActivityId === "string" && raw.otherActivityId.trim()) {
      base.otherActivityId = raw.otherActivityId.trim();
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
      const rawDcFormula = typeof dcObj.formula === "string"
        ? dcObj.formula
        : (typeof dcObj.formula === "number" ? String(dcObj.formula) : "");
      const normDcFormula = rawDcFormula
        ? normalizeDnd5eFormula(rawDcFormula, {
            isSpell,
            isCreature,
            warnings: ctx.warnings,
            contextLabel: `activity "${actName || actType}" save.dc.formula`,
          })
        : "";
      base.save = {
        ability: abilities,
        dc: {
          calculation: typeof dcObj.calculation === "string" ? dcObj.calculation : (normDcFormula ? "" : "spellcasting"),
          formula: normDcFormula,
        },
      };
    }

    if (raw.damage && typeof raw.damage === "object" && !Array.isArray(raw.damage)) {
      const dmgObj = /** @type {Record<string, unknown>} */ (raw.damage);
      const parts = Array.isArray(dmgObj.parts)
        ? dmgObj.parts
          .filter(p => p && typeof p === "object" && !Array.isArray(p))
          .map(p =>
            sanitizeDamagePart(normalizeRawDamagePart(/** @type {Record<string, unknown>} */ (p)), {
              isSpell,
              isCreature,
              fallbackDamageTypes: ctx.entityDamageTypes,
              warnings: ctx.warnings,
              contextLabel: `activity "${actName || actType}" damage`,
            }),
          )
          .filter(p => Boolean(p.number || p.bonus || (p.custom?.enabled && p.custom.formula)))
        : [];
      const resolvedOnSave = actType === "save" && parts.length === 0
        ? "none"
        : (dmgObj.onSave === "none" || dmgObj.onSave === "half" || dmgObj.onSave === "full"
          ? (actType === "save" && dmgObj.onSave === "none" && ctx.defaultOnSave === "half" ? "half" : dmgObj.onSave)
          : (actType === "save" ? (ctx.defaultOnSave ?? (isSpell ? "half" : "none")) : undefined));
      base.damage = {
        ...(dmgObj.critical && typeof dmgObj.critical === "object"
          ? { critical: structuredClone(/** @type {Record<string, unknown>} */ (dmgObj.critical)) }
          : {}),
        ...(typeof dmgObj.includeBase === "boolean" ? { includeBase: dmgObj.includeBase } : {}),
        ...(resolvedOnSave ? { onSave: resolvedOnSave } : {}),
        parts,
      };
    }

    if (Array.isArray(raw.chooseDamageTypes) && raw.chooseDamageTypes.length > 0 && base.damage?.parts) {
      const allowedTypes = raw.chooseDamageTypes
        .map(t => normalizeDamageTypeToken(t))
        .filter(t => VALID_DAMAGE_TYPES.has(t));
      if (allowedTypes.length > 0) {
        for (const p of base.damage.parts) {
          p.types = [...allowedTypes];
        }
      }
      const chooseInstruction = locale === "zh" && typeof raw.chooseDamageInstructionZh === "string" && raw.chooseDamageInstructionZh.trim()
        ? sanitizeShortText(raw.chooseDamageInstructionZh.trim())
        : (typeof raw.chooseDamageInstruction === "string" ? sanitizeShortText(raw.chooseDamageInstruction.trim()) : "");
      if (chooseInstruction) {
        base.description.chatFlavor = [base.description.chatFlavor, chooseInstruction]
          .filter(Boolean)
          .join(" ");
      }
    }

    if (raw.healing && typeof raw.healing === "object" && !Array.isArray(raw.healing)) {
      base.healing = sanitizeDamagePart(
        normalizeRawDamagePart(/** @type {Record<string, unknown>} */ (raw.healing)),
        {
          isSpell,
          isCreature,
          isHealing: true,
          warnings: ctx.warnings,
          contextLabel: `activity "${actName || actType}" healing`,
        },
      );
    }

    if (raw.check && typeof raw.check === "object" && !Array.isArray(raw.check)) {
      const chkObj = /** @type {Record<string, unknown>} */ (raw.check);
      const chkDcObj = chkObj.dc && typeof chkObj.dc === "object" && !Array.isArray(chkObj.dc)
        ? /** @type {Record<string, unknown>} */ (chkObj.dc)
        : {};
      const rawChkFormula = typeof chkDcObj.formula === "string"
        ? chkDcObj.formula
        : (typeof chkDcObj.formula === "number" ? String(chkDcObj.formula) : "");
      const normChkFormula = rawChkFormula
        ? normalizeDnd5eFormula(rawChkFormula, {
            isSpell,
            isCreature,
            warnings: ctx.warnings,
            contextLabel: `activity "${actName || actType}" check.dc.formula`,
          })
        : "";
      const rawAssoc = chkObj.associated;
      const associated = Array.isArray(rawAssoc)
        ? rawAssoc.filter(s => typeof s === "string" && s.trim()).map(s => s.trim().toLowerCase())
        : (typeof rawAssoc === "string" && rawAssoc.trim() ? [rawAssoc.trim().toLowerCase()] : []);
      base.check = {
        ability: typeof chkObj.ability === "string"
          ? (ABILITY_CODE_MAP[chkObj.ability.trim().toLowerCase()] ?? chkObj.ability.trim().toLowerCase())
          : "",
        associated,
        dc: {
          calculation: typeof chkDcObj.calculation === "string" ? chkDcObj.calculation : "",
          formula: normChkFormula,
        },
      };
    }

    if (hydratedCastSpell) {
      base.spell = hydratedCastSpell;
    }

    if (raw.roll && typeof raw.roll === "object" && !Array.isArray(raw.roll)) {
      const rObj = structuredClone(/** @type {Record<string, unknown>} */ (raw.roll));
      if (typeof rObj.formula === "string" && rObj.formula) {
        rObj.formula = normalizeDnd5eFormula(rObj.formula, {
          isSpell,
          isCreature,
          warnings: ctx.warnings,
          contextLabel: `activity "${actName || actType}" roll.formula`,
        });
      }
      base.roll = rObj;
    }

    if (Array.isArray(raw.profiles)) {
      /** @type {Record<string, unknown>[]} */
      const safeProfiles = [];
      for (let pIdx = 0; pIdx < raw.profiles.length; pIdx += 1) {
        const pRaw = raw.profiles[pIdx];
        if (!pRaw || typeof pRaw !== "object" || Array.isArray(pRaw)) continue;
        const pObj = structuredClone(/** @type {Record<string, unknown>} */ (pRaw));
        if (typeof pObj.uuid === "string") {
          const trimmedUuid = pObj.uuid.trim();
          if (trimmedUuid && !/^(?:Compendium\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.(?:Actor|Item|RollTable|JournalEntry|Scene)\.[A-Za-z0-9]{16}|(?:Actor|Item|RollTable|JournalEntry|Scene)\.[A-Za-z0-9]{16})$/.test(trimmedUuid)) {
            // Drop Plutonium-private `@creature[...]` / unresolvable pseudo-UUIDs (invalid in dnd5e DocumentUUIDField)
            continue;
          }
          if (!trimmedUuid) delete pObj.uuid;
        }
        if (typeof pObj._id !== "string" || !/^[A-Za-z0-9]{16}$/.test(pObj._id)) {
          pObj._id = deterministicFoundryId(`${ctx.canonicalKey}|act|${_id}|profile|${pIdx}`);
        }
        safeProfiles.push(pObj);
      }
      base.profiles = safeProfiles;
    }

    if (raw.bonuses && typeof raw.bonuses === "object" && !Array.isArray(raw.bonuses)) {
      const bObj = structuredClone(/** @type {Record<string, unknown>} */ (raw.bonuses));
      for (const [bKey, bVal] of Object.entries(bObj)) {
        if (typeof bVal === "string" && bVal.trim()) {
          bObj[bKey] = normalizeDnd5eFormula(bVal, {
            isSpell,
            isCreature,
            warnings: ctx.warnings,
            contextLabel: `activity "${actName || actType}" bonuses.${bKey}`,
          });
        }
      }
      base.bonuses = bObj;
    }

    for (const extraKey of [
      "summon",
      "creatureTypes",
      "transform",
      "settings",
      "match",
      "restrictions",
      "midiProperties",
    ]) {
      if (raw[extraKey] !== undefined) {
        base[extraKey] = structuredClone(raw[extraKey]);
      }
    }

    activities[_id] = base;
  }

  applyAttackOtherActivityPolicy(activities, { warnings: ctx.warnings });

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
