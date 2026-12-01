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
import {
  VALID_ACTOR_SIZES,
  VALID_DAMAGE_TYPES,
  applyAttackOtherActivityPolicy,
  normalizeActiveEffectChangeKey,
  normalizeConsumptionTargets,
  normalizeDamageTypeToken,
  normalizeDnd5eFormula,
  sanitizeDamagePart,
  sanitizeIconPath,
} from "./dnd5e/dnd5e-rules.mjs";
import { fnv1a32, normalizeKeyPart } from "./identity.mjs";
import { parseCreatureFeatureUses, stripRechargeTag } from "./monster-features.mjs";
import { renderEntries } from "./text-renderer.mjs";

/** @typedef {import('../../../types/fiveetools.d.ts').Raw5etoolsSideDataMonster} Raw5etoolsSideDataMonster */
/** @typedef {import('../../../types/fiveetools.d.ts').RulesEdition} RulesEdition */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eActiveEffectChange} Dnd5eActiveEffectChange */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eActiveEffectData} Dnd5eActiveEffectData */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eActivity} Dnd5eActivity */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eActivityActivation} Dnd5eActivityActivation */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eActivityEffectRef} Dnd5eActivityEffectRef */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eNpcDocumentData} Dnd5eNpcDocumentData */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eNpcEmbeddedItem} Dnd5eNpcEmbeddedItem */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eNpcEmbeddedItemFlags} Dnd5eNpcEmbeddedItemFlags */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eNpcSideItemSystemData} Dnd5eNpcSideItemSystemData */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eSpellSource} Dnd5eSpellSource */

const ALL_ABILITIES = Object.freeze(["str", "dex", "con", "int", "wis", "cha"]);
const FOUNDRY_UUID_RE = /^(?:Compendium\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+(?:\.(?:Item|Actor))?\.[A-Za-z0-9]{16}|Item\.[A-Za-z0-9]{16})$/;
const SPELL_TAG_UUID_RE = /^@(?:spell|item)\[([^|\]]+)(?:\|([^\]]+))?\]$/i;

/**
 * @param {string} text
 * @param {number} [len]
 * @returns {string}
 */
function shortHashHex(text, len = 6) {
  return fnv1a32(text).toString(16).padStart(8, "0").slice(0, len);
}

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
 * Render a `chatFlavor` or short text snippet through `renderEntries` when 5etools tags are present,
 * unwrapping single `<p>...</p>` wrappers for plain single-line text.
 * @param {string} rawText
 * @returns {string}
 */
function sanitizeShortText(rawText) {
  if (!rawText || typeof rawText !== "string") return "";
  if (!rawText.includes("{@")) return rawText;
  const rendered = renderEntries([rawText]).trim();
  const singlePara = /^<p>([\s\S]*?)<\/p>$/i.exec(rendered);
  return singlePara && !/<p>/i.test(singlePara[1]) ? singlePara[1].trim() : rendered;
}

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
 * Deterministically merge an overlay `sideData` definition onto a base `sideData` definition.
 * Scalar fields and activity/effect arrays in `overlay` win when specified; `system` and `flags` shallow-merge cleanly.
 * @param {Record<string, unknown> | null | undefined} base
 * @param {Record<string, unknown> | null | undefined} overlay
 * @returns {Record<string, unknown> | null}
 */
export function mergeSideDataDefinitions(base, overlay) {
  const hasBase = Boolean(base && typeof base === "object" && !Array.isArray(base));
  const hasOverlay = Boolean(overlay && typeof overlay === "object" && !Array.isArray(overlay));
  if (!hasBase && !hasOverlay) return null;
  if (!hasBase) return structuredClone(/** @type {Record<string, unknown>} */ (overlay));
  if (!hasOverlay) return structuredClone(/** @type {Record<string, unknown>} */ (base));

  const b = /** @type {Record<string, unknown>} */ (base);
  const o = /** @type {Record<string, unknown>} */ (overlay);
  /** @type {Record<string, unknown>} */
  const merged = structuredClone(b);

  for (const [key, val] of Object.entries(o)) {
    if (val === undefined) continue;
    if ((key === "system" || key === "flags" || key === "prototypeToken") && val && typeof val === "object" && !Array.isArray(val)) {
      const prev = merged[key] && typeof merged[key] === "object" && !Array.isArray(merged[key])
        ? /** @type {Record<string, unknown>} */ (merged[key])
        : {};
      const next = structuredClone(/** @type {Record<string, unknown>} */ (val));
      if (key === "system" && next["uses.max"] === null && prev["uses.max"]) {
        delete next["uses.max"];
      }
      merged[key] = { ...prev, ...next };
    } else if (key === "advancement" && Array.isArray(val) && Array.isArray(merged.advancement) && o.advancementMode !== "replace") {
      merged.advancement = [...merged.advancement, ...structuredClone(val)];
    } else if (key === "items" && Array.isArray(val) && Array.isArray(merged.items)) {
      merged.items = [...merged.items, ...structuredClone(val)];
    } else {
      merged[key] = structuredClone(val);
    }
  }
  return merged;
}

/**
 * Convert `sideData.effects` into Foundry V13 `Dnd5eActiveEffectData[]` + `foundryId -> _id` lookup map.
 * Ported from Plutonium `SideDataInterfaceBase` with `dnd5e` `5.3.3` path, formula, icon, and DAE turn-duration guards.
 * @param {unknown[]} rawEffects
 * @param {string} canonicalKey
 * @param {string[]} warnings
 * @param {string} [fallbackImg]
 * @param {{ isSpell?: boolean, isCreature?: boolean }} [options]
 * @returns {{ effects: Dnd5eActiveEffectData[], idByFoundryId: Map<string, string> }}
 */
export function convertSideDataEffects(
  rawEffects,
  canonicalKey,
  warnings,
  fallbackImg = DEFAULT_SPELL_IMG,
  options = {},
) {
  const { isSpell = true, isCreature = false } = options;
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
      ? sanitizeShortText(raw.name.trim())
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

    const defaultEffImg = statuses.length === 1 && STANDARD_DND5E_CONDITIONS.has(statuses[0])
      ? `systems/dnd5e/icons/svg/statuses/${statuses[0]}.svg`
      : fallbackImg;
    const img = typeof raw.img === "string" && raw.img.trim()
      ? sanitizeIconPath(raw.img.trim(), defaultEffImg, warnings, `effect "${effectName}" img`)
      : defaultEffImg;

    const rawDur = raw.duration && typeof raw.duration === "object" && !Array.isArray(raw.duration)
      ? /** @type {Record<string, unknown>} */ (raw.duration)
      : {};

    /** @type {Dnd5eActiveEffectChange[]} */
    const changes = [];
    if (Array.isArray(raw.changes)) {
      for (const ch of raw.changes) {
        if (!ch || typeof ch !== "object" || Array.isArray(ch)) continue;
        const chObj = /** @type {Record<string, unknown>} */ (ch);
        const rawKey = typeof chObj.key === "string" ? chObj.key : "";
        if (!rawKey) continue;
        const key = normalizeActiveEffectChangeKey(rawKey, warnings);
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
        let strVal = stringifyChangeValue(chObj.value);
        if (strVal && (strVal.includes("@") || /\b(?:floor|ceil|round|min|max)\s*\(/i.test(strVal))) {
          strVal = normalizeDnd5eFormula(strVal, {
            isSpell,
            isCreature,
            warnings,
            contextLabel: `effect "${effectName}" change "${key}"`,
          });
        }
        /** @type {Dnd5eActiveEffectChange} */
        const normalizedChange = {
          key,
          mode,
          value: strVal,
        };
        if (typeof chObj.priority === "number") {
          normalizedChange.priority = chObj.priority;
        }
        changes.push(normalizedChange);
      }
    }

    let description = typeof raw.description === "string" ? sanitizeShortText(raw.description) : "";
    if (!description && Array.isArray(raw.descriptionEntries)) {
      description = renderEntries(raw.descriptionEntries);
    }

    const flags = raw.flags && typeof raw.flags === "object" && !Array.isArray(raw.flags)
      ? structuredClone(/** @type {Record<string, unknown>} */ (raw.flags))
      : {};

    /** @type {string[]} */
    const turnDeadlines = [];
    if (typeof raw.turnDuration === "string" && raw.turnDuration.trim()) {
      turnDeadlines.push(raw.turnDuration.trim());
    } else if (Array.isArray(raw.turnDuration)) {
      for (const td of raw.turnDuration) {
        if (typeof td === "string" && td.trim()) turnDeadlines.push(td.trim());
      }
    } else if (!raw.transfer) {
      const effPlain = `${effectName} ${description}`;
      const enTurn = /\buntil the (start|end) of (your|its|the target'?s) next turn\b/i.exec(effPlain);
      const zhTurn = /直到(你|你的|来源者|它|其|该生物|目标)的?下(?:一)?个?回合(开始|结束)/.exec(effPlain);
      if (enTurn) {
        const bound = enTurn[1].toLowerCase() === "start" ? "turnStart" : "turnEnd";
        turnDeadlines.push(enTurn[2].toLowerCase() === "your" ? `${bound}Source` : bound);
      } else if (zhTurn) {
        const bound = zhTurn[2] === "开始" ? "turnStart" : "turnEnd";
        const isSource = zhTurn[1] === "你" || zhTurn[1] === "你的" || zhTurn[1] === "来源者";
        turnDeadlines.push(isSource ? `${bound}Source` : bound);
      }
    }

    const duration = {
      startTime: typeof rawDur.startTime === "number" ? rawDur.startTime : null,
      seconds: typeof rawDur.seconds === "number" ? rawDur.seconds : null,
      combat: typeof rawDur.combat === "string" ? rawDur.combat : null,
      rounds: typeof rawDur.rounds === "number" ? rawDur.rounds : null,
      turns: typeof rawDur.turns === "number" ? rawDur.turns : null,
      startRound: typeof rawDur.startRound === "number" ? rawDur.startRound : null,
      startTurn: typeof rawDur.startTurn === "number" ? rawDur.startTurn : null,
    };

    if (turnDeadlines.length > 0) {
      const prevDae = flags.dae && typeof flags.dae === "object" && !Array.isArray(flags.dae)
        ? /** @type {Record<string, unknown>} */ (flags.dae)
        : {};
      const existingSpecial = Array.isArray(prevDae.specialDuration)
        ? prevDae.specialDuration.filter(s => typeof s === "string")
        : [];
      flags.dae = {
        ...prevDae,
        specialDuration: [...new Set([...existingSpecial, ...turnDeadlines])],
      };
      duration.seconds = null;
      duration.rounds = null;
      duration.turns = null;
    }

    /** @type {Dnd5eActiveEffectData} */
    const effect = {
      _id,
      name: effectName,
      img,
      type: typeof raw.type === "string" && raw.type ? raw.type : "base",
      origin: typeof raw.origin === "string" ? raw.origin : null,
      transfer: Boolean(raw.transfer),
      disabled: Boolean(raw.disabled),
      duration,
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
 * @param {{ isSpell: boolean, isCreature: boolean, warnings: string[] }} ctx
 * @returns {import('../../../types/foundry-dnd5e.d.ts').Dnd5eUsesRecoveryRule[]}
 */
function normalizeUsesRecoveryList(rawRecovery, ctx) {
  if (!Array.isArray(rawRecovery)) return [];
  /** @type {import('../../../types/foundry-dnd5e.d.ts').Dnd5eUsesRecoveryRule[]} */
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
 *   warnings: string[],
 *   defaultSpellSlot?: boolean,
 *   rulesEdition?: RulesEdition,
 *   isSpell?: boolean,
 *   isCreature?: boolean,
 *   isClassOrSubclassFeature?: boolean,
 *   defaultOnSave?: "none" | "half" | "full",
 *   resolveSpellUuid?: (ref: { name: string, source: string, rulesEdition: RulesEdition }) => string | null,
 * }} ctx
 * @returns {Record<string, Dnd5eActivity>}
 */
export function hydrateSideDataActivities(rawActivitiesInput, ctx) {
  const rulesEdition = ctx.rulesEdition ?? "unknown";
  const isSpell = ctx.isSpell ?? ((ctx.level ?? 0) > 0 || ctx.defaultSpellSlot === true);
  const isCreature = Boolean(ctx.isCreature);
  const isClassOrSubclassFeature = Boolean(ctx.isClassOrSubclassFeature);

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
    let actType = typeof raw.type === "string" && raw.type ? raw.type : "utility";
    const actName = typeof raw.name === "string" ? sanitizeShortText(raw.name) : "";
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
          ctx.warnings.push(`Downgraded "cast" activity "${actName || spellLabel || _id}" on class/subclass feature to "utility" (dnd5e 5.3.3 level-up safety, Rule 11).`);
        } else {
          ctx.warnings.push(`Downgraded unresolved "cast" activity "${actName || spellLabel || _id}" to "utility" (no resolved spell UUID).`);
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

    const rawImg = typeof raw.img === "string" && raw.img.trim()
      ? sanitizeIconPath(raw.img.trim(), "", ctx.warnings, `activity "${actName || actType}" img`)
      : "";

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

    if (typeof raw.description === "string" && raw.description.trim()) {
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
              warnings: ctx.warnings,
              contextLabel: `activity "${actName || actType}" damage`,
            }),
          )
          .filter(p => Boolean(p.number || p.bonus || (p.custom?.enabled && p.custom.formula)))
        : [];
      const resolvedOnSave = dmgObj.onSave === "none" || dmgObj.onSave === "half" || dmgObj.onSave === "full"
        ? (actType === "save" && dmgObj.onSave === "none" && ctx.defaultOnSave === "half" ? "half" : dmgObj.onSave)
        : (actType === "save" ? (ctx.defaultOnSave ?? (isSpell ? "half" : "none")) : undefined);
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
      if (typeof raw.chooseDamageInstruction === "string" && raw.chooseDamageInstruction.trim()) {
        base.description.chatFlavor = [base.description.chatFlavor, raw.chooseDamageInstruction.trim()]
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
 * Normalize a single `ScaleValue` level entry to `dnd5e` `5.3.3` format (`{ number, faces }` or `{ value }`).
 * @param {string} scaleType
 * @param {unknown} rawVal
 * @returns {Record<string, unknown> | null}
 */
function normalizeScaleValueEntry(scaleType, rawVal) {
  if (rawVal === null || rawVal === undefined) return null;
  if (scaleType === "dice") {
    if (typeof rawVal === "string") {
      const m = /^(\d*)\s*d\s*(\d+)/i.exec(rawVal.trim());
      if (m) {
        return {
          number: m[1] ? Number.parseInt(m[1], 10) : null,
          faces: Number.parseInt(m[2], 10),
          modifiers: [],
        };
      }
    }
    if (typeof rawVal === "object" && !Array.isArray(rawVal)) {
      const obj = /** @type {Record<string, unknown>} */ (rawVal);
      const num = typeof obj.number === "number"
        ? obj.number
        : (typeof obj.n === "number" ? obj.n : null);
      const faces = typeof obj.faces === "number"
        ? obj.faces
        : (typeof obj.die === "number" ? obj.die : (typeof obj.d === "number" ? obj.d : 6));
      return {
        number: num,
        faces,
        modifiers: Array.isArray(obj.modifiers) ? obj.modifiers.filter(m => typeof m === "string") : [],
      };
    }
    return null;
  }

  if (scaleType === "number" || scaleType === "distance" || scaleType === "cr") {
    if (typeof rawVal === "number" && Number.isFinite(rawVal)) {
      return { value: rawVal };
    }
    if (typeof rawVal === "string" && rawVal.trim()) {
      const parsed = Number(rawVal.trim());
      if (Number.isFinite(parsed)) return { value: parsed };
    }
    if (typeof rawVal === "object" && !Array.isArray(rawVal)) {
      const v = /** @type {Record<string, unknown>} */ (rawVal).value;
      const parsed = typeof v === "number" ? v : Number(v);
      if (Number.isFinite(parsed)) return { value: parsed };
    }
    return null;
  }

  // `string` or custom
  if (typeof rawVal === "string" || typeof rawVal === "number") {
    return { value: String(rawVal) };
  }
  if (typeof rawVal === "object" && !Array.isArray(rawVal)) {
    const v = /** @type {Record<string, unknown>} */ (rawVal).value;
    return { value: v !== undefined && v !== null ? String(v) : "" };
  }
  return null;
}

/**
 * Hydrate declarative `sideData.advancement` entries into compliant `dnd5e` `5.3.3` `Advancement` objects.
 * Supports `ScaleValue`, `AbilityScoreImprovement` (`max` > 20 cap overrides per Rule 14), `Trait`,
 * `ItemGrant`, `ItemChoice`, `HitPoints`, `Subclass`, and `Size` (validated against `VALID_ACTOR_SIZES`, Rule 50).
 * @param {unknown[]} rawAdvancements
 * @param {{
 *   canonicalKey: string,
 *   warnings: string[],
 *   rulesEdition?: RulesEdition,
 *   resolveSpellUuid?: (ref: { name: string, source: string, rulesEdition: RulesEdition }) => string | null,
 * }} ctx
 * @returns {Record<string, unknown>[]}
 */
export function hydrateSideDataAdvancements(rawAdvancements, ctx) {
  if (!Array.isArray(rawAdvancements) || rawAdvancements.length === 0) return [];
  const rulesEdition = ctx.rulesEdition ?? "unknown";
  /** @param {string} rawUuid @returns {string | null} */
  const resolveAdvUuid = rawUuid => {
    const trimmed = rawUuid.trim();
    if (!trimmed) return null;
    if (trimmed.startsWith("Compendium.neptunium.")) {
      ctx.warnings.push(`Dropped virtual UUID "${trimmed}" from advancement configuration.`);
      return null;
    }
    if (FOUNDRY_UUID_RE.test(trimmed)) return trimmed;
    const tagMatch = SPELL_TAG_UUID_RE.exec(trimmed);
    if (tagMatch) {
      if (typeof ctx.resolveSpellUuid === "function") {
        const spName = tagMatch[1].trim();
        const spSrc = (tagMatch[2] ?? (rulesEdition === "2024" ? "XPHB" : "PHB")).trim();
        const resolved = (ctx.resolveSpellUuid({ name: spName, source: spSrc, rulesEdition }) ?? "").trim();
        if (resolved && FOUNDRY_UUID_RE.test(resolved) && !resolved.startsWith("Compendium.neptunium.")) {
          return resolved;
        }
      }
      ctx.warnings.push(`Dropped unresolved pseudo-UUID "${trimmed}" from advancement configuration.`);
      return null;
    }
    return trimmed;
  };
  /** @type {Record<string, unknown>[]} */
  const out = [];

  for (let idx = 0; idx < rawAdvancements.length; idx += 1) {
    const rawItem = rawAdvancements[idx];
    if (!rawItem || typeof rawItem !== "object" || Array.isArray(rawItem)) continue;
    const raw = /** @type {Record<string, unknown>} */ (expandDotPathObject(rawItem));
    const type = typeof raw.type === "string" && raw.type.trim() ? raw.type.trim() : "";
    if (!type) continue;

    const title = typeof raw.title === "string" ? sanitizeShortText(raw.title) : "";
    const hint = typeof raw.hint === "string" ? sanitizeShortText(raw.hint) : "";
    const level = typeof raw.level === "number" && Number.isInteger(raw.level) ? raw.level : 0;
    const rawCfg = raw.configuration && typeof raw.configuration === "object" && !Array.isArray(raw.configuration)
      ? /** @type {Record<string, unknown>} */ (structuredClone(raw.configuration))
      : {};
    const explicitId = typeof raw._id === "string" && /^[A-Za-z0-9]{16}$/.test(raw._id) ? raw._id : null;
    const _id = explicitId ?? deterministicFoundryId(`${ctx.canonicalKey}|adv|${idx}|${type}|${level}|${title || String(rawCfg.identifier ?? "")}`);

    if (type === "ScaleValue") {
      const rawIdent = typeof rawCfg.identifier === "string" ? rawCfg.identifier.trim() : "";
      const asciiIdent = buildAsciiIdentifier(rawIdent || title);
      const safeIdent = asciiIdent || `scale-${shortHashHex(`${ctx.canonicalKey}|${idx}|${title}`, 6)}`;
      if (!asciiIdent) {
        ctx.warnings.push(`ScaleValue "${title || idx}" lacked an ASCII identifier; assigned "${safeIdent}" (Rule 53).`);
      }
      const scaleType = typeof rawCfg.type === "string" && rawCfg.type ? rawCfg.type : "string";
      const rawScaleMap = rawCfg.scale && typeof rawCfg.scale === "object" && !Array.isArray(rawCfg.scale)
        ? /** @type {Record<string, unknown>} */ (rawCfg.scale)
        : {};
      /** @type {Record<string, Record<string, unknown>>} */
      const normalizedScale = {};
      for (const [lvlKey, lvlVal] of Object.entries(rawScaleMap)) {
        const cleanEntry = normalizeScaleValueEntry(scaleType, lvlVal);
        if (cleanEntry) normalizedScale[String(lvlKey)] = cleanEntry;
      }
      out.push({
        _id,
        type: "ScaleValue",
        title,
        hint,
        configuration: {
          identifier: safeIdent,
          type: scaleType,
          distance: rawCfg.distance && typeof rawCfg.distance === "object" ? rawCfg.distance : { units: "" },
          scale: normalizedScale,
        },
        value: {},
      });
      continue;
    }

    if (type === "AbilityScoreImprovement") {
      const points = typeof rawCfg.points === "number" ? rawCfg.points : 2;
      const cap = typeof rawCfg.cap === "number" ? rawCfg.cap : 2;
      const max = typeof rawCfg.max === "number" ? rawCfg.max : null;
      const rawFixed = rawCfg.fixed && typeof rawCfg.fixed === "object" && !Array.isArray(rawCfg.fixed)
        ? /** @type {Record<string, unknown>} */ (rawCfg.fixed)
        : {};
      /** @type {Record<string, number>} */
      const fixed = {};
      for (const ab of ALL_ABILITIES) {
        fixed[ab] = typeof rawFixed[ab] === "number" ? /** @type {number} */ (rawFixed[ab]) : 0;
      }
      const locked = Array.isArray(rawCfg.locked)
        ? rawCfg.locked.filter(a => typeof a === "string" && ALL_ABILITIES.includes(a))
        : [];
      out.push({
        _id,
        type: "AbilityScoreImprovement",
        level,
        title,
        hint,
        configuration: {
          points,
          cap,
          fixed,
          locked,
          ...(max !== null ? { max } : {}),
          ...(Array.isArray(rawCfg.recommendation) ? { recommendation: rawCfg.recommendation } : {}),
        },
        value: { type: "asi" },
      });
      continue;
    }

    if (type === "Size") {
      const rawSizes = Array.isArray(rawCfg.sizes) ? rawCfg.sizes : [];
      const validSizes = rawSizes
        .filter(s => typeof s === "string")
        .map(s => s.trim().toLowerCase())
        .filter(s => {
          if (VALID_ACTOR_SIZES.has(s)) return true;
          ctx.warnings.push(`Dropped invalid Size advancement token "${s}" (Rule 50).`);
          return false;
        });
      out.push({
        _id,
        type: "Size",
        level,
        title,
        hint,
        configuration: {
          sizes: validSizes.length > 0 ? validSizes : ["med"],
        },
        value: {},
      });
      continue;
    }

    if (type === "Trait") {
      out.push({
        _id,
        type: "Trait",
        level,
        title,
        hint,
        configuration: {
          mode: typeof rawCfg.mode === "string" ? rawCfg.mode : "default",
          allowReplacements: Boolean(rawCfg.allowReplacements),
          grants: Array.isArray(rawCfg.grants) ? rawCfg.grants.filter(g => typeof g === "string") : [],
          choices: Array.isArray(rawCfg.choices) ? rawCfg.choices : [],
        },
        value: { chosen: [] },
      });
      continue;
    }

    if (type === "ItemGrant") {
      const rawItems = Array.isArray(rawCfg.items) ? rawCfg.items : [];
      const items = rawItems
        .map(entry => {
          if (typeof entry === "string" && entry.trim()) {
            const uuid = resolveAdvUuid(entry);
            return uuid ? { uuid, optional: false } : null;
          }
          if (entry && typeof entry === "object" && typeof (/** @type {Record<string, unknown>} */ (entry)).uuid === "string") {
            const eObj = /** @type {Record<string, unknown>} */ (entry);
            const uuid = resolveAdvUuid(String(eObj.uuid));
            return uuid ? { uuid, optional: Boolean(eObj.optional) } : null;
          }
          return null;
        })
        .filter(Boolean);
      out.push({
        _id,
        type: "ItemGrant",
        level,
        title,
        hint,
        configuration: {
          items,
          optional: Boolean(rawCfg.optional),
          spell: rawCfg.spell && typeof rawCfg.spell === "object" ? rawCfg.spell : null,
        },
        value: {},
      });
      continue;
    }

    if (type === "ItemChoice") {
      const pool = Array.isArray(rawCfg.pool)
        ? rawCfg.pool
            .map(p => {
              if (typeof p === "string") {
                const uuid = resolveAdvUuid(p);
                return uuid ? { uuid } : null;
              }
              if (p && typeof p === "object" && typeof (/** @type {Record<string, unknown>} */ (p)).uuid === "string") {
                const uuid = resolveAdvUuid(String((/** @type {Record<string, unknown>} */ (p)).uuid));
                return uuid ? { ...(/** @type {Record<string, unknown>} */ (p)), uuid } : null;
              }
              return null;
            })
            .filter(Boolean)
        : [];
      out.push({
        _id,
        type: "ItemChoice",
        level,
        title,
        hint,
        configuration: {
          allowDrops: rawCfg.allowDrops !== false,
          choices: rawCfg.choices && typeof rawCfg.choices === "object" ? rawCfg.choices : {},
          pool,
          spell: rawCfg.spell && typeof rawCfg.spell === "object" ? rawCfg.spell : null,
          type: typeof rawCfg.type === "string" ? rawCfg.type : "feat",
          restriction: rawCfg.restriction && typeof rawCfg.restriction === "object"
            ? rawCfg.restriction
            : { type: "", subtype: "" },
        },
        value: { added: {}, replaced: {} },
      });
      continue;
    }

    out.push({
      ...structuredClone(raw),
      _id,
      type,
      level,
      title,
      hint,
      configuration: rawCfg,
      value: raw.value && typeof raw.value === "object" ? structuredClone(raw.value) : {},
    });
  }

  return out;
}

/**
 * Merge hydrated `sideData.advancement` onto generated advancements cleanly without wiping class progression.
 * @param {unknown[]} generatedAdvancements
 * @param {Record<string, unknown>[]} sideAdvancements
 * @param {"merge" | "replace"} [mode]
 * @returns {unknown[]}
 */
export function mergeAdvancements(generatedAdvancements, sideAdvancements, mode = "merge") {
  if (!sideAdvancements.length) return structuredClone(generatedAdvancements);
  if (mode === "replace" || !generatedAdvancements.length) return structuredClone(sideAdvancements);

  const sideScaleIds = new Set(
    sideAdvancements
      .filter(a => a.type === "ScaleValue")
      .map(a => String((/** @type {Record<string, unknown>} */ (a.configuration ?? {})).identifier ?? ""))
      .filter(Boolean),
  );
  const sideChoiceKeys = new Set(
    sideAdvancements
      .filter(a => a.type === "ItemChoice")
      .map(a => {
        const cfg = /** @type {Record<string, unknown>} */ (a.configuration ?? {});
        const rest = /** @type {Record<string, unknown>} */ (cfg.restriction ?? {});
        const sub = String(rest.subtype ?? "").trim().toLowerCase();
        const title = String(a.title ?? "").trim().toLowerCase();
        return sub ? `sub:${sub}` : (title ? `title:${title}` : "");
      })
      .filter(Boolean),
  );
  const sideKeyedSingletons = new Set(
    sideAdvancements
      .filter(a => a.type === "HitPoints" || a.type === "Subclass" || a.type === "Size" || a.type === "AbilityScoreImprovement")
      .map(a => `${a.type}|${a.level ?? 0}`),
  );

  const keptGenerated = structuredClone(generatedAdvancements).filter(item => {
    if (!item || typeof item !== "object") return false;
    const adv = /** @type {Record<string, unknown>} */ (item);
    if (adv.type === "ScaleValue") {
      const ident = String((/** @type {Record<string, unknown>} */ (adv.configuration ?? {})).identifier ?? "");
      if (ident && sideScaleIds.has(ident)) return false;
    }
    if (adv.type === "ItemChoice") {
      const cfg = /** @type {Record<string, unknown>} */ (adv.configuration ?? {});
      const rest = /** @type {Record<string, unknown>} */ (cfg.restriction ?? {});
      const sub = String(rest.subtype ?? "").trim().toLowerCase();
      const title = String(adv.title ?? "").trim().toLowerCase();
      if ((sub && sideChoiceKeys.has(`sub:${sub}`)) || (title && sideChoiceKeys.has(`title:${title}`))) {
        return false;
      }
    }
    if (sideKeyedSingletons.has(`${adv.type}|${adv.level ?? 0}`)) {
      return false;
    }
    return true;
  });

  return [...keptGenerated, ...structuredClone(sideAdvancements)];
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
 *   warnings: string[],
 *   fallbackImg?: string,
 *   defaultSpellSlot?: boolean,
 *   rulesEdition?: RulesEdition,
 *   isSpell?: boolean,
 *   isCreature?: boolean,
 *   isClassOrSubclassFeature?: boolean,
 *   defaultOnSave?: "none" | "half" | "full",
 *   resolveSpellUuid?: (ref: { name: string, source: string, rulesEdition: RulesEdition }) => string | null,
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
  resolveSpellUuid,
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

  /** @type {Map<string, string>} */
  let idByFoundryId = new Map();
  let hasSideEffects = false;
  if (Array.isArray(sideData.effects) && sideData.effects.length > 0) {
    const converted = convertSideDataEffects(sideData.effects, canonicalKey, warnings, fallbackImg, {
      isSpell: effectiveIsSpell,
      isCreature,
    });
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
    resolveSpellUuid,
  };

  if (rawSideActivities) {
    activities = hydrateSideDataActivities(rawSideActivities, hydrateCtx);
    usedSideDataAutomation = true;
  } else if (rawSystemActivities) {
    activities = hydrateSideDataActivities(rawSystemActivities, hydrateCtx);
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
 *   warnings: string[],
 *   rulesEdition?: RulesEdition,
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
      { isSpell: false, isCreature: true },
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
