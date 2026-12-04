// @ts-check

import {
  DEFAULT_FEAT_IMG,
  DEFAULT_SPELL_IMG,
  applySystemDotOverrides,
  buildAsciiIdentifier,
  deterministicFoundryId,
  expandDotPathObject,
} from "./conversion-utils.mjs";
import {
  applyAttackOtherActivityPolicy,
  normalizeDnd5eFormula,
  sanitizeIconPath,
} from "./dnd5e/dnd5e-rules.mjs";
import { matchEmbeddedFeatureByName, stripFeatureUsageSuffix } from "./entry-correspondence.mjs";
import {
  collectItemActivityRiders,
  hydrateSideDataActivities,
  normalizeUsesRecoveryList,
} from "./side-data/activities.mjs";
import { hydrateSideDataAdvancements, mergeAdvancements } from "./side-data/advancements.mjs";
import { convertSideDataEffects, shortHashHex } from "./side-data/effects.mjs";
import { renderEntries } from "./text-renderer.mjs";

/** @typedef {import('../../../types/fiveetools.d.ts').Raw5etoolsSideDataMonster} Raw5etoolsSideDataMonster */
/** @typedef {import('../../../types/fiveetools.d.ts').RulesEdition} RulesEdition */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').ConversionNotice} ConversionNotice */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eActiveEffectData} Dnd5eActiveEffectData */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eActivity} Dnd5eActivity */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eActivityActivation} Dnd5eActivityActivation */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eNpcDocumentData} Dnd5eNpcDocumentData */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eNpcEmbeddedItem} Dnd5eNpcEmbeddedItem */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eNpcEmbeddedItemFlags} Dnd5eNpcEmbeddedItemFlags */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eNpcSideItemSystemData} Dnd5eNpcSideItemSystemData */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eSpellSource} Dnd5eSpellSource */
/** @typedef {import('../../../types/rule-semantics.d.ts').AutomationLabelLocale} AutomationLabelLocale */

/**
 * Extract inline `foundry*` properties from a raw 5etools / homebrew entry into a normalized `sideData` object.
 * Returns `null` when the entry carries no inline Foundry overrides.
 * @param {Record<string, unknown> | null | undefined} raw
 * @returns {Record<string, unknown> | null}
 */
export function extractInlineSideData(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  /** @type {Record<string, unknown>} */
  const out = {};
  let found = false;

  if (raw.sideData && typeof raw.sideData === "object" && !Array.isArray(raw.sideData)) {
    Object.assign(out, structuredClone(/** @type {Record<string, unknown>} */ (raw.sideData)));
    found = true;
  }

  /** @type {Array<[string, string]>} */
  const inlineFieldPairs = [
    ["foundrySystem", "system"],
    ["foundryActivities", "activities"],
    ["foundryEffects", "effects"],
    ["foundryAdvancement", "advancement"],
    ["foundryFlags", "flags"],
    ["foundryImg", "img"],
    ["foundryType", "type"],
    ["foundryIdentifier", "identifier"],
    ["foundryPrototypeToken", "prototypeToken"],
    ["foundryItems", "items"],
    ["foundryIgnoreSrdActivities", "ignoreSrdActivities"],
    ["foundryIgnoreSrdEffects", "ignoreSrdEffects"],
    ["foundryMigrationVersion", "migrationVersion"],
  ];

  for (const [srcKey, dstKey] of inlineFieldPairs) {
    if (raw[srcKey] !== undefined && raw[srcKey] !== null) {
      out[dstKey] = structuredClone(raw[srcKey]);
      found = true;
    }
  }

  if (!found) return null;
  if (typeof raw.name === "string" && !out.name) out.name = raw.name;
  if (typeof raw.source === "string" && !out.source) out.source = raw.source;
  return out;
}

/**
 * Extract an inline `neptuniumRecipe` declaration from a raw 5etools / homebrew entry.
 * @param {Record<string, unknown> | null | undefined} raw
 * @returns {import('../../../types/recipes.d.ts').RuleRecipe | null}
 */
export function extractInlineRecipe(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const candidate = raw.neptuniumRecipe;
  if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) return null;
  return /** @type {import('../../../types/recipes.d.ts').RuleRecipe} */ (structuredClone(candidate));
}

/**
 * Append or replace named `foundryId` entries inside an array overlay while preserving base ordering.
 * @param {unknown[]} baseList
 * @param {unknown[]} additions
 * @returns {unknown[]}
 */
function appendOverlayByFoundryId(baseList, additions) {
  const out = structuredClone(baseList);
  for (const rawItem of additions) {
    const cloned = structuredClone(rawItem);
    const fid = cloned && typeof cloned === "object" && !Array.isArray(cloned) && typeof (/** @type {Record<string, unknown>} */ (cloned)).foundryId === "string"
      ? String((/** @type {Record<string, unknown>} */ (cloned)).foundryId).trim()
      : "";
    if (fid) {
      const idx = out.findIndex(
        existing => existing && typeof existing === "object" && !Array.isArray(existing)
          && String((/** @type {Record<string, unknown>} */ (existing)).foundryId ?? "").trim() === fid,
      );
      if (idx >= 0) {
        out[idx] = cloned;
        continue;
      }
    }
    out.push(cloned);
  }
  return out;
}

/**
 * Deterministically merge an overlay `sideData` definition onto a base `sideData` definition.
 * Scalar fields and activity/effect arrays in `overlay` win when specified; `system` and `flags` shallow-merge cleanly.
 * Supports surgical patch directives: `activitiesMode: "append"`, `removeActivityIds`, `effectsMode: "append"`,
 * and `stripEffectFlagNamespaces`.
 * @param {Record<string, unknown> | null | undefined} base
 * @param {Record<string, unknown> | null | undefined} overlay
 * @returns {Record<string, unknown> | null}
 */
export function mergeSideDataDefinitions(base, overlay) {
  const hasBase = Boolean(base && typeof base === "object" && !Array.isArray(base));
  const hasOverlay = Boolean(overlay && typeof overlay === "object" && !Array.isArray(overlay));
  if (!hasBase && !hasOverlay) return null;
  if (!hasOverlay) return structuredClone(/** @type {Record<string, unknown>} */ (base));

  const b = hasBase ? /** @type {Record<string, unknown>} */ (base) : {};
  const o = /** @type {Record<string, unknown>} */ (overlay);
  /** @type {Record<string, unknown>} */
  const merged = hasBase ? structuredClone(b) : {};

  if (Array.isArray(o.removeActivityIds) && o.removeActivityIds.length > 0) {
    const removeSet = new Set(
      o.removeActivityIds
        .filter(id => typeof id === "string" && id.trim().length > 0)
        .map(id => id.trim()),
    );
    if (removeSet.size > 0) {
      if (Array.isArray(merged.activities)) {
        merged.activities = merged.activities.filter(item => {
          if (!item || typeof item !== "object" || Array.isArray(item)) return true;
          const rec = /** @type {Record<string, unknown>} */ (item);
          const fid = typeof rec.foundryId === "string" ? rec.foundryId.trim() : "";
          const id = typeof rec._id === "string" ? rec._id.trim() : "";
          return !(fid && removeSet.has(fid)) && !(id && removeSet.has(id));
        });
      }
      if (merged.system && typeof merged.system === "object" && !Array.isArray(merged.system)) {
        const sysObj = /** @type {Record<string, unknown>} */ (merged.system);
        if (Array.isArray(sysObj.activities)) {
          sysObj.activities = sysObj.activities.filter(item => {
            if (!item || typeof item !== "object" || Array.isArray(item)) return true;
            const rec = /** @type {Record<string, unknown>} */ (item);
            const fid = typeof rec.foundryId === "string" ? rec.foundryId.trim() : "";
            const id = typeof rec._id === "string" ? rec._id.trim() : "";
            return !(fid && removeSet.has(fid)) && !(id && removeSet.has(id));
          });
        } else if (sysObj.activities && typeof sysObj.activities === "object") {
          const actMap = /** @type {Record<string, unknown>} */ (sysObj.activities);
          for (const [k, item] of Object.entries(actMap)) {
            const rec = item && typeof item === "object" && !Array.isArray(item)
              ? /** @type {Record<string, unknown>} */ (item)
              : null;
            const fid = rec && typeof rec.foundryId === "string" ? rec.foundryId.trim() : "";
            const id = rec && typeof rec._id === "string" ? rec._id.trim() : "";
            if (removeSet.has(k) || (fid && removeSet.has(fid)) || (id && removeSet.has(id))) {
              delete actMap[k];
            }
          }
        }
      }
      const prevRemoveIds = Array.isArray(merged.removeActivityIds)
        ? merged.removeActivityIds.map(id => String(id).trim()).filter(Boolean)
        : [];
      merged.removeActivityIds = [...new Set([...prevRemoveIds, ...removeSet])];
    }
  }

  for (const [key, val] of Object.entries(o)) {
    if (val === undefined) continue;
    if (key === "activitiesMode" || key === "effectsMode" || key === "removeActivityIds" || key === "stripEffectFlagNamespaces") {
      continue;
    }
    if ((key === "system" || key === "flags" || key === "prototypeToken") && val && typeof val === "object" && !Array.isArray(val)) {
      const prev = merged[key] && typeof merged[key] === "object" && !Array.isArray(merged[key])
        ? /** @type {Record<string, unknown>} */ (merged[key])
        : {};
      const next = structuredClone(/** @type {Record<string, unknown>} */ (val));
      if (key === "system" && next["uses.max"] === null && prev["uses.max"]) {
        delete next["uses.max"];
      }
      merged[key] = { ...prev, ...next };
    } else if (key === "activities" && Array.isArray(val)) {
      if (Array.isArray(merged.activities) && o.activitiesMode === "append") {
        merged.activities = appendOverlayByFoundryId(merged.activities, val);
        if (b.activitiesMode === "append") {
          merged.activitiesMode = "append";
        } else {
          delete merged.activitiesMode;
        }
      } else {
        merged.activities = structuredClone(val);
        if (o.activitiesMode === "append") {
          merged.activitiesMode = "append";
        } else {
          delete merged.activitiesMode;
        }
      }
    } else if (key === "effects" && Array.isArray(val)) {
      if (Array.isArray(merged.effects) && o.effectsMode === "append") {
        merged.effects = appendOverlayByFoundryId(merged.effects, val);
        if (b.effectsMode === "append") {
          merged.effectsMode = "append";
        } else {
          delete merged.effectsMode;
        }
      } else {
        merged.effects = structuredClone(val);
        if (o.effectsMode === "append") {
          merged.effectsMode = "append";
        } else {
          delete merged.effectsMode;
        }
      }
    } else if (key === "advancement" && Array.isArray(val) && Array.isArray(merged.advancement) && o.advancementMode !== "replace") {
      merged.advancement = [...merged.advancement, ...structuredClone(val)];
    } else if (key === "items" && Array.isArray(val) && Array.isArray(merged.items)) {
      merged.items = [...merged.items, ...structuredClone(val)];
    } else {
      merged[key] = structuredClone(val);
    }
  }

  if (Array.isArray(o.stripEffectFlagNamespaces) && o.stripEffectFlagNamespaces.length > 0) {
    const stripSet = new Set(
      o.stripEffectFlagNamespaces
        .filter(ns => typeof ns === "string" && ns.trim().length > 0)
        .map(ns => ns.trim()),
    );
    if (stripSet.size > 0) {
      if (Array.isArray(merged.effects)) {
        for (const eff of merged.effects) {
          if (!eff || typeof eff !== "object" || Array.isArray(eff)) continue;
          const effObj = /** @type {Record<string, unknown>} */ (eff);
          if (!effObj.flags || typeof effObj.flags !== "object" || Array.isArray(effObj.flags)) continue;
          const flagsObj = /** @type {Record<string, unknown>} */ (effObj.flags);
          for (const ns of stripSet) {
            delete flagsObj[ns];
          }
        }
      }
      const prevStripNs = Array.isArray(merged.stripEffectFlagNamespaces)
        ? merged.stripEffectFlagNamespaces.map(ns => String(ns).trim()).filter(Boolean)
        : [];
      merged.stripEffectFlagNamespaces = [...new Set([...prevStripNs, ...stripSet])];
    }
  }

  return merged;
}

/**
 * Merge Plutonium-compatible `sideData` (`effects`, `activities`, `advancement`, `system`) over generated automation.
 * Follows Plutonium `DataConverter._pGetMergedActivitiesSystem` precedence:
 * 1. `sideData.activities` replaces generated activities.
 * 2. Else `sideData.system.activities` replaces generated activities.
 * 3. Else generated activities remain; if `sideData.effects` is present alone, non-transfer effects are linked to them.
 * System-only overrides (without activities, effects, or advancements) preserve `usedSideDataAutomation = false`.
 * @param {{
 *   system: object,
 *   generatedActivities: Record<string, Dnd5eActivity>,
 *   generatedEffects?: Dnd5eActiveEffectData[],
 *   generatedAdvancements?: unknown[],
 *   sideData: Record<string, unknown> | null | undefined,
 *   canonicalKey: string,
 *   level?: number,
 *   activation: { type: string, value: number | null, condition: string },
 *   warnings: ConversionNotice[],
 *   fallbackImg?: string,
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
 * }} params
 * @returns {{
 *   activities: Record<string, Dnd5eActivity>,
 *   effects: Dnd5eActiveEffectData[],
 *   advancement: unknown[],
 *   usedSideDataAutomation: boolean,
 *   riders: { activity: string[], effect: string[] } | null,
 * }}
 */
export function mergeSideData({
  system,
  generatedActivities,
  generatedEffects = [],
  generatedAdvancements = [],
  sideData,
  canonicalKey,
  level = 0,
  activation,
  warnings,
  fallbackImg = DEFAULT_SPELL_IMG,
  defaultSpellSlot,
  rulesEdition = "unknown",
  isSpell,
  isCreature = false,
  isClassOrSubclassFeature = false,
  defaultOnSave,
  entityDamageTypes,
  isOngoingDuration,
  hasMultipleCastingTimes,
  resolveSpellUuid,
  locale = "en",
  parentEnglishName = null,
  parentDisplayName = null,
}) {
  const effectiveIsSpell = isSpell ?? (level > 0 || defaultSpellSlot === true);
  /** @type {Record<string, Dnd5eActivity>} */
  let activities = structuredClone(generatedActivities);
  /** @type {Dnd5eActiveEffectData[]} */
  let effects = structuredClone(generatedEffects);
  /** @type {unknown[]} */
  let advancement = structuredClone(generatedAdvancements);
  let usedSideDataAutomation = false;

  if (!sideData || typeof sideData !== "object" || Array.isArray(sideData)) {
    return {
      activities,
      effects,
      advancement,
      usedSideDataAutomation: false,
      riders: collectItemActivityRiders(activities),
    };
  }

  if (Array.isArray(sideData.removeActivityIds) && sideData.removeActivityIds.length > 0) {
    for (const rawId of sideData.removeActivityIds) {
      if (typeof rawId === "string" && rawId.trim()) {
        delete activities[rawId.trim()];
      }
    }
  }

  /** @type {Map<string, string>} */
  let idByFoundryId = new Map();
  let hasSideEffects = false;
  /** @type {Dnd5eActiveEffectData[]} */
  let newlyAddedEffects = [];
  if (Array.isArray(sideData.effects) && sideData.effects.length > 0) {
    const converted = convertSideDataEffects(sideData.effects, canonicalKey, warnings, fallbackImg, {
      isSpell: effectiveIsSpell,
      isCreature,
      locale,
      parentEnglishName,
      parentDisplayName,
    });
    idByFoundryId = converted.idByFoundryId;
    newlyAddedEffects = converted.effects;
    hasSideEffects = converted.effects.length > 0;
    if (sideData.effectsMode === "append") {
      for (const eff of converted.effects) {
        const existingIdx = effects.findIndex(prev => prev._id === eff._id);
        if (existingIdx >= 0) {
          effects[existingIdx] = eff;
        } else {
          effects.push(eff);
        }
      }
      if (converted.effects.length > 0) {
        usedSideDataAutomation = true;
      }
    } else {
      effects = converted.effects;
    }
  }

  if (Array.isArray(sideData.stripEffectFlagNamespaces) && sideData.stripEffectFlagNamespaces.length > 0) {
    const stripSet = new Set(
      sideData.stripEffectFlagNamespaces
        .filter(ns => typeof ns === "string" && ns.trim().length > 0)
        .map(ns => ns.trim()),
    );
    if (stripSet.size > 0) {
      for (const eff of effects) {
        if (!eff.flags || typeof eff.flags !== "object" || Array.isArray(eff.flags)) continue;
        for (const ns of stripSet) {
          delete eff.flags[ns];
        }
      }
    }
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

  const hydrateCtx = {
    canonicalKey,
    level,
    activation,
    idByFoundryId,
    warnings,
    defaultSpellSlot,
    rulesEdition,
    isSpell: effectiveIsSpell,
    isCreature,
    isClassOrSubclassFeature,
    defaultOnSave,
    entityDamageTypes,
    isOngoingDuration,
    hasMultipleCastingTimes,
    resolveSpellUuid,
    locale,
    parentEnglishName,
    parentDisplayName,
  };

  if (rawSideActivities) {
    const hydrated = hydrateSideDataActivities(rawSideActivities, hydrateCtx);
    activities = sideData.activitiesMode === "append" ? { ...activities, ...hydrated } : hydrated;
    usedSideDataAutomation = true;
  } else if (rawSystemActivities) {
    const hydrated = hydrateSideDataActivities(rawSystemActivities, hydrateCtx);
    activities = sideData.activitiesMode === "append" ? { ...activities, ...hydrated } : hydrated;
    usedSideDataAutomation = true;
  } else if (hasSideEffects) {
    usedSideDataAutomation = true;
    const actList = Object.values(activities);
    for (const act of actList) {
      const existingIds = new Set((act.effects ?? []).map(ref => ref._id));
      for (const eff of newlyAddedEffects) {
        if (eff.transfer === true) continue;
        if (!existingIds.has(eff._id)) {
          act.effects.push({ _id: eff._id });
        }
      }
    }
  }

  const rawAdvancementList = Array.isArray(sideData.advancement) && sideData.advancement.length > 0
    ? sideData.advancement
    : (rawSystem && Array.isArray(rawSystem.advancement) && rawSystem.advancement.length > 0
      ? rawSystem.advancement
      : null);
  if (rawAdvancementList) {
    const hydratedAdv = hydrateSideDataAdvancements(rawAdvancementList, {
      canonicalKey,
      warnings,
      rulesEdition,
      resolveSpellUuid,
    });
    const advMode = sideData.advancementMode === "replace" ? "replace" : "merge";
    advancement = mergeAdvancements(advancement, hydratedAdv, advMode);
    usedSideDataAutomation = true;
  }

  if (rawSystem) {
    const systemWithoutHandled = { ...rawSystem };
    delete systemWithoutHandled.activities;
    delete systemWithoutHandled.advancement;
    applySystemDotOverrides(system, systemWithoutHandled);

    // Ensure `system.uses` overrides from sideData also normalize formulas & recovery types
    const sysRecord = /** @type {Record<string, unknown>} */ (system);
    if (sysRecord.uses && typeof sysRecord.uses === "object" && !Array.isArray(sysRecord.uses)) {
      const u = /** @type {Record<string, unknown>} */ (sysRecord.uses);
      if (typeof u.max === "string" && u.max) {
        u.max = normalizeDnd5eFormula(u.max, {
          isSpell: effectiveIsSpell,
          isCreature,
          warnings,
          contextLabel: "system.uses.max",
        });
      }
      if (Array.isArray(u.recovery)) {
        u.recovery = normalizeUsesRecoveryList(u.recovery, {
          isSpell: effectiveIsSpell,
          isCreature,
          warnings,
        });
      }
    }
  }

  if (typeof sideData.identifier === "string" && sideData.identifier.trim()) {
    const cleanIdent = buildAsciiIdentifier(sideData.identifier.trim());
    if (cleanIdent) {
      /** @type {Record<string, unknown>} */ (system).identifier = cleanIdent;
    }
  }

  const sysObj = /** @type {Record<string, unknown>} */ (system);
  if (Array.isArray(sysObj.advancement) || rawAdvancementList) {
    sysObj.advancement = advancement;
  }

  // Sanitize legacy 3.x string tuple `system.damage.parts` if injected by raw homebrew `foundrySystem`
  if (sysObj.damage && typeof sysObj.damage === "object" && Array.isArray((/** @type {Record<string, unknown>} */ (sysObj.damage)).parts)) {
    const legacyParts = /** @type {unknown[]} */ ((/** @type {Record<string, unknown>} */ (sysObj.damage)).parts);
    for (const row of legacyParts) {
      if (Array.isArray(row) && typeof row[0] === "string") {
        row[0] = normalizeDnd5eFormula(row[0], {
          isSpell: effectiveIsSpell,
          isCreature,
          warnings,
          contextLabel: "system.damage.parts",
        });
      }
    }
  }

  // Rule 8: If any activity consumes own `itemUses` (or replenishes via `-value`), ensure `system.uses.max` is non-empty
  let needsOwnItemUses = false;
  let replenishCapFormula = "";
  for (const act of Object.values(activities)) {
    for (const t of act.consumption?.targets ?? []) {
      if (t?.type === "itemUses" && !String(t.target ?? "").trim()) {
        needsOwnItemUses = true;
        const valStr = String(t.value ?? "").trim();
        if (valStr.startsWith("-") && valStr.length > 1 && !replenishCapFormula) {
          replenishCapFormula = valStr.slice(1).trim();
        }
      }
    }
  }
  if (needsOwnItemUses) {
    const curUses = sysObj.uses && typeof sysObj.uses === "object" && !Array.isArray(sysObj.uses)
      ? /** @type {Record<string, unknown>} */ (sysObj.uses)
      : { spent: 0, max: "", recovery: [] };
    const curMax = String(curUses.max ?? "").trim();
    if (!curMax || curMax === "0") {
      curUses.max = replenishCapFormula || "1";
      sysObj.uses = curUses;
    }
  }

  return {
    activities,
    effects,
    advancement,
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
 *   warnings: ConversionNotice[],
 *   rulesEdition?: RulesEdition,
 *   locale?: AutomationLabelLocale,
 *   parentEnglishName?: string | null,
 *   parentDisplayName?: string | null,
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
  rulesEdition = "unknown",
  locale = "en",
  parentEnglishName = null,
  parentDisplayName = null,
}) {
  const safeDefaultImg = sanitizeIconPath(defaultImg, "icons/svg/mystery-man.svg", warnings, "monster defaultImg");
  const actorImg = typeof sideData?.img === "string" && sideData.img.trim()
    ? sanitizeIconPath(sideData.img.trim(), safeDefaultImg, warnings, `monster "${displayName}" sideData.img`)
    : safeDefaultImg;
  prototypeToken.texture.src = actorImg;

  /** @type {Dnd5eActiveEffectData[]} */
  let actorEffects = [];
  /** @type {Record<string, unknown>} */
  const extraActorFlags = {};
  let appliedSideData = actorImg !== safeDefaultImg;

  if (!sideData || typeof sideData !== "object") {
    return { actorImg, actorEffects, extraActorFlags, appliedSideData };
  }

  if (sideData.system && typeof sideData.system === "object" && !Array.isArray(sideData.system)) {
    applySystemDotOverrides(system, sideData.system);
    appliedSideData = true;
  }
  if (sideData.prototypeToken && typeof sideData.prototypeToken === "object") {
    const clonedToken = structuredClone(/** @type {Record<string, unknown>} */ (sideData.prototypeToken));
    if (clonedToken.texture && typeof clonedToken.texture === "object") {
      const texObj = /** @type {Record<string, unknown>} */ (clonedToken.texture);
      if (typeof texObj.src === "string" && texObj.src.trim()) {
        texObj.src = sanitizeIconPath(texObj.src.trim(), actorImg, warnings, `monster "${displayName}" token.texture.src`);
      }
    }
    Object.assign(prototypeToken, clonedToken, { name: displayName });
    appliedSideData = true;
  }
  if (Array.isArray(sideData.effects) && sideData.effects.length > 0) {
    actorEffects = convertSideDataEffects(
      /** @type {unknown[]} */ (sideData.effects),
      canonicalKey,
      warnings,
      actorImg,
      {
        isSpell: false,
        isCreature: true,
        locale,
        parentEnglishName,
        parentDisplayName: parentDisplayName ?? displayName,
      },
    ).effects;
    if (actorEffects.length > 0) appliedSideData = true;
  }
  if (Array.isArray(sideData.items) && sideData.items.length > 0) {
    for (let idx = 0; idx < sideData.items.length; idx += 1) {
      const rawSideItem = sideData.items[idx];
      if (!rawSideItem || typeof rawSideItem !== "object" || Array.isArray(rawSideItem)) continue;
      const sideItem = /** @type {Record<string, unknown>} */ (rawSideItem);
      const rawSideName = typeof sideItem.name === "string" ? sideItem.name.trim() : "";
      const cleanSideName = stripFeatureUsageSuffix(rawSideName);
      const matchedItem = matchEmbeddedFeatureByName(sideItem, items);

      if (matchedItem) {
        if (typeof sideItem.img === "string" && sideItem.img.trim()) {
          matchedItem.img = sanitizeIconPath(
            sideItem.img.trim(),
            matchedItem.img,
            warnings,
            `monster "${displayName}" item "${matchedItem.name}" img`,
          );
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
          rulesEdition,
          isSpell: matchedItem.type === "spell",
          isCreature: true,
          locale,
          parentEnglishName: matchedItem.flags?.neptunium?.englishName ?? (cleanSideName || null),
          parentDisplayName: matchedItem.name,
        });
        matchedItem.system.activities = mergedItem.activities;
        if (baseActivation.type === "legendary") {
          const legCostStr = String(baseActivation.value ?? 1);
          for (const act of Object.values(matchedItem.system.activities)) {
            if (act.activation?.type !== "legendary") continue;
            const hasLegTarget = (act.consumption?.targets ?? []).some(
              t => t?.type === "attribute" && (t.target === "resources.legact.value" || t.target === "resources.legact"),
            );
            if (!hasLegTarget) {
              act.consumption.targets.push({
                type: "attribute",
                target: "resources.legact.value",
                value: legCostStr,
                scaling: { mode: "", formula: "" },
              });
            }
          }
        }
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
        const newItemImg = typeof sideItem.img === "string" && sideItem.img.trim()
          ? sanitizeIconPath(sideItem.img.trim(), DEFAULT_FEAT_IMG, warnings, `monster "${displayName}" side-item "${fallbackName}" img`)
          : DEFAULT_FEAT_IMG;
        const newItemType = typeof sideItem.type === "string" && sideItem.type.trim() ? sideItem.type.trim() : "feat";
        const asciiIdent = buildAsciiIdentifier(cleanSideName || rawSideName)
          || `item-${shortHashHex(`${canonicalKey}|${idx}|${fallbackName}`, 8)}`;
        /** @type {Dnd5eNpcSideItemSystemData} */
        const newSystem = {
          identifier: asciiIdent,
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
          rulesEdition,
          isSpell: newItemType === "spell",
          isCreature: true,
          locale,
          parentEnglishName: cleanSideName || rawSideName || null,
          parentDisplayName: fallbackName,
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
