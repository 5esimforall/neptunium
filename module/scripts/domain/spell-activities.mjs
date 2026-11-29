// @ts-check

import { fnv1a32 } from "./identity.mjs";
import { renderEntries } from "./text-renderer.mjs";

/** @typedef {import('../../../types/fiveetools.d.ts').Raw5etoolsSideDataSpell} Raw5etoolsSideDataSpell */
/** @typedef {import('../../../types/fiveetools.d.ts').Raw5etoolsSpell} Raw5etoolsSpell */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eActiveEffectChange} Dnd5eActiveEffectChange */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eActiveEffectData} Dnd5eActiveEffectData */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eActivity} Dnd5eActivity */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eActivityActivation} Dnd5eActivityActivation */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eActivityEffectRef} Dnd5eActivityEffectRef */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eDamagePart} Dnd5eDamagePart */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eDamageScaling} Dnd5eDamageScaling */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellAutomationSource} SpellAutomationSource */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellDescriptionLanguage} SpellDescriptionLanguage */
/** @typedef {import('../../../types/snapshot.d.ts').SpellShardRecord} SpellShardRecord */

const BASE62_ALPHABET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const DEFAULT_SPELL_IMG = "systems/dnd5e/icons/svg/items/spell.svg";

/** @type {Readonly<Record<string, number>>} */
export const ACTIVE_EFFECT_MODE_MAP = Object.freeze({
  CUSTOM: 0,
  MULTIPLY: 1,
  ADD: 2,
  DOWNGRADE: 3,
  UPGRADE: 4,
  OVERRIDE: 5,
});

/** @type {Readonly<Record<string, string>>} */
export const ABILITY_CODE_MAP = Object.freeze({
  str: "str",
  strength: "str",
  dex: "dex",
  dexterity: "dex",
  con: "con",
  constitution: "con",
  int: "int",
  intelligence: "int",
  wis: "wis",
  wisdom: "wis",
  cha: "cha",
  charisma: "cha",
});

export const STANDARD_DND5E_CONDITIONS = new Set([
  "blinded",
  "charmed",
  "deafened",
  "exhaustion",
  "frightened",
  "grappled",
  "incapacitated",
  "invisible",
  "paralyzed",
  "petrified",
  "poisoned",
  "prone",
  "restrained",
  "stunned",
  "unconscious",
]);

export const DAMAGE_TYPES = [
  "acid",
  "bludgeoning",
  "cold",
  "fire",
  "force",
  "lightning",
  "necrotic",
  "piercing",
  "poison",
  "psychic",
  "radiant",
  "slashing",
  "thunder",
];

const DAMAGE_TYPE_RE = new RegExp(`\\b(${DAMAGE_TYPES.join("|")})\\b`, "i");

/**
 * Derive a deterministic 16-character alphanumeric Foundry document ID from a seed.
 * Uses four salted FNV-1a 32-bit rounds folded cleanly into base62.
 * @param {string} seed
 * @returns {string}
 */
export function deterministicFoundryId(seed) {
  const h0 = BigInt(fnv1a32(`id:0|${seed}`));
  const h1 = BigInt(fnv1a32(`id:1|${seed}`));
  const h2 = BigInt(fnv1a32(`id:2|${seed}`));
  const h3 = BigInt(fnv1a32(`id:3|${seed}`));
  let n = (h0 << 96n) | (h1 << 64n) | (h2 << 32n) | h3;
  let out = "";
  for (let i = 0; i < 16; i += 1) {
    const idx = Number(n % 62n);
    out = BASE62_ALPHABET[idx] + out;
    n /= 62n;
  }
  return out;
}

/**
 * Serialize a JS value with deterministic object key ordering for stable hashing.
 * @param {unknown} value
 * @returns {string}
 */
function canonicalJson(value) {
  if (value === null || value === undefined) return "null";
  if (typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map(item => canonicalJson(item)).join(",")}]`;
  }
  const obj = /** @type {Record<string, unknown>} */ (value);
  const keys = Object.keys(obj).sort();
  /** @type {string[]} */
  const entries = [];
  for (const key of keys) {
    if (obj[key] === undefined) continue;
    entries.push(`${JSON.stringify(key)}:${canonicalJson(obj[key])}`);
  }
  return `{${entries.join(",")}}`;
}

/**
 * Compute a deterministic 32-char lowercase hex fingerprint over arbitrary structured data.
 * @param {unknown} value
 * @returns {string}
 */
export function computeConversionHash(value) {
  const serialized = canonicalJson(value);
  return [0, 1, 2, 3]
    .map(round => fnv1a32(`hash:${round}|${serialized}`).toString(16).padStart(8, "0"))
    .join("");
}

/**
 * Create a default empty scaling object.
 * @param {Partial<Dnd5eDamageScaling> | null | undefined} [raw]
 * @returns {Dnd5eDamageScaling}
 */
function normalizeScaling(raw) {
  const mode = raw?.mode === "whole" || raw?.mode === "half" ? raw.mode : "";
  const number = typeof raw?.number === "number" && Number.isFinite(raw.number) ? raw.number : null;
  const formula = typeof raw?.formula === "string"
    ? raw.formula
    : (typeof raw?.formula === "number" ? String(raw.formula) : "");
  return { mode, number, formula };
}

/**
 * Join inline bonus terms cleanly for `dnd5e` damage `bonus` field.
 * @param {string} inlineBonus
 * @param {string} extraBonus
 * @returns {string}
 */
function combineBonuses(inlineBonus, extraBonus) {
  const cleanInline = inlineBonus.trim();
  const cleanExtra = extraBonus.trim();
  if (!cleanInline) return cleanExtra;
  if (!cleanExtra) return cleanInline;
  if (cleanExtra.startsWith("+") || cleanExtra.startsWith("-")) {
    return `${cleanInline} ${cleanExtra}`;
  }
  return `${cleanInline} + ${cleanExtra}`;
}

/**
 * Parse a dice formula string (`"8d6"`, `"1d4 + 1"`, or complex expression) into a native `dnd5e` `Dnd5eDamagePart`.
 * @param {string} formula
 * @param {string[]} [types]
 * @param {string} [extraBonus]
 * @param {Partial<Dnd5eDamageScaling> | null} [scaling]
 * @returns {Dnd5eDamagePart}
 */
export function parseDiceFormula(formula, types = [], extraBonus = "", scaling = null) {
  const trimmed = typeof formula === "string" ? formula.trim() : "";
  const cleanTypes = Array.isArray(types) ? types.filter(t => typeof t === "string" && t.length > 0) : [];
  const normScaling = normalizeScaling(scaling);

  const simpleMatch = /^(\d+)\s*[dD]\s*(\d+)(?:\s*([+-])\s*([^dD]+))?$/.exec(trimmed);
  if (simpleMatch && !/[()*/@]/.test(trimmed)) {
    const number = Number(simpleMatch[1]);
    const denomination = Number(simpleMatch[2]);
    let inlineBonus = "";
    if (simpleMatch[3] && simpleMatch[4]) {
      const rhs = simpleMatch[4].trim();
      inlineBonus = simpleMatch[3] === "-" ? `-${rhs}` : rhs;
    }
    return {
      number,
      denomination,
      bonus: combineBonuses(inlineBonus, extraBonus),
      types: cleanTypes,
      custom: { enabled: false, formula: "" },
      scaling: normScaling,
    };
  }

  if (/^\d+$/.test(trimmed)) {
    return {
      number: null,
      denomination: null,
      bonus: combineBonuses(trimmed, extraBonus),
      types: cleanTypes,
      custom: { enabled: false, formula: "" },
      scaling: normScaling,
    };
  }

  const combinedCustom = extraBonus.trim()
    ? (trimmed ? `${trimmed} + ${extraBonus.trim()}` : extraBonus.trim())
    : trimmed;

  return {
    number: null,
    denomination: null,
    bonus: "",
    types: cleanTypes,
    custom: { enabled: combinedCustom.length > 0, formula: combinedCustom },
    scaling: normScaling,
  };
}

/**
 * Normalize an incoming side-data `Dnd5eDamagePart` or `healing` block onto full `5.3.x` shape.
 * @param {Record<string, unknown>} raw
 * @returns {Dnd5eDamagePart}
 */
function normalizeRawDamagePart(raw) {
  const customObj = raw.custom && typeof raw.custom === "object" && !Array.isArray(raw.custom)
    ? /** @type {Record<string, unknown>} */ (raw.custom)
    : null;
  const rawScaling = raw.scaling && typeof raw.scaling === "object" && !Array.isArray(raw.scaling)
    ? /** @type {Partial<Dnd5eDamageScaling>} */ (raw.scaling)
    : null;
  const types = Array.isArray(raw.types)
    ? raw.types.filter(t => typeof t === "string" && t.length > 0)
    : [];
  const bonus = typeof raw.bonus === "string"
    ? raw.bonus
    : (typeof raw.bonus === "number" ? String(raw.bonus) : "");

  return {
    number: typeof raw.number === "number" && Number.isFinite(raw.number) ? raw.number : null,
    denomination: typeof raw.denomination === "number" && Number.isFinite(raw.denomination) ? raw.denomination : null,
    bonus,
    types,
    custom: {
      enabled: Boolean(customObj?.enabled),
      formula: typeof customObj?.formula === "string" ? customObj.formula : "",
    },
    scaling: normalizeScaling(rawScaling),
  };
}

/**
 * Build a complete base `Dnd5eActivity` shell with valid `5.3.x` defaults.
 * @param {{
 *   id: string,
 *   type: string,
 *   sort: number,
 *   name?: string,
 *   img?: string,
 *   activation?: Partial<Dnd5eActivityActivation>,
 *   spellSlot?: boolean,
 * }} base
 * @returns {Dnd5eActivity}
 */
export function createBaseActivity(base) {
  return {
    _id: base.id,
    type: base.type,
    sort: base.sort,
    name: base.name ?? "",
    img: base.img ?? "",
    activation: {
      type: base.activation?.type ?? "action",
      value: base.activation?.value ?? null,
      condition: base.activation?.condition ?? "",
      override: base.activation?.override ?? false,
    },
    consumption: {
      scaling: { allowed: false, max: "" },
      spellSlot: base.spellSlot ?? true,
      targets: [],
    },
    description: { chatFlavor: "" },
    duration: {
      units: "inst",
      concentration: false,
      override: false,
    },
    effects: [],
    range: { override: false },
    target: {
      template: { contiguous: false, units: "ft" },
      affects: { choice: false },
      override: false,
      prompt: true,
    },
    uses: { spent: 0, max: "", recovery: [] },
  };
}

/**
 * Convert an `ActiveEffect` change value to a Foundry-safe string.
 * Arrays/objects serialize as JSON so structured changes like `[["1d4","acid"]]` remain intact.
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
    const raw = /** @type {Record<string, unknown>} */ (item);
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
 * Determine whether a side-data activity activation overrides the parent spell's casting time.
 * @param {Record<string, unknown> | null | undefined} rawActActivation
 * @param {{ type: string, value: number | null, condition: string }} spellActivation
 * @returns {Dnd5eActivityActivation}
 */
function resolveSideDataActivation(rawActActivation, spellActivation) {
  if (!rawActActivation || typeof rawActActivation !== "object" || Array.isArray(rawActActivation)) {
    return {
      type: spellActivation.type,
      value: spellActivation.value,
      condition: spellActivation.condition,
      override: false,
    };
  }

  const rawType = typeof rawActActivation.type === "string" ? rawActActivation.type : undefined;
  const rawValue = typeof rawActActivation.value === "number" ? rawActActivation.value : null;
  const rawCondition = typeof rawActActivation.condition === "string" ? rawActActivation.condition : "";

  if (typeof rawActActivation.override === "boolean") {
    return {
      type: rawType ?? spellActivation.type,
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
      type: spellActivation.type,
      value: spellActivation.value,
      condition: spellActivation.condition,
      override: false,
    };
  }

  const typeDiffers = rawType !== undefined && rawType !== spellActivation.type;
  const valueDiffers = rawValue !== null && rawValue !== spellActivation.value;
  const condDiffers = Boolean(rawCondition && rawCondition !== spellActivation.condition);
  const override = typeDiffers || valueDiffers || condDiffers;

  return {
    type: rawType ?? spellActivation.type,
    value: rawValue,
    condition: rawCondition || (override ? "" : spellActivation.condition),
    override,
  };
}

/**
 * Normalize `sideData.activities` onto full `dnd5e` `5.3.x` activity records.
 * @param {unknown[]} rawActivities
 * @param {{
 *   level: number,
 *   spellActivation: { type: string, value: number | null, condition: string },
 *   canonicalKey: string,
 *   idByFoundryId: Map<string, string>,
 *   warnings: string[],
 * }} ctx
 * @returns {Record<string, Dnd5eActivity>}
 */
function convertSideDataActivities(rawActivities, ctx) {
  /** @type {Record<string, Dnd5eActivity>} */
  const activities = {};

  for (let idx = 0; idx < rawActivities.length; idx += 1) {
    const entry = rawActivities[idx];
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const raw = /** @type {Record<string, unknown>} */ (entry);
    const actType = typeof raw.type === "string" && raw.type.trim() ? raw.type.trim() : "utility";
    const actName = typeof raw.name === "string" ? raw.name : "";
    const seed = `${ctx.canonicalKey}|act|${typeof raw.foundryId === "string" ? raw.foundryId : idx}|${actType}|${actName}`;
    const _id = deterministicFoundryId(seed);

    const rawActivation = raw.activation && typeof raw.activation === "object" && !Array.isArray(raw.activation)
      ? /** @type {Record<string, unknown>} */ (raw.activation)
      : null;
    const activation = resolveSideDataActivation(rawActivation, ctx.spellActivation);

    const rawCons = raw.consumption && typeof raw.consumption === "object" && !Array.isArray(raw.consumption)
      ? /** @type {Record<string, unknown>} */ (raw.consumption)
      : null;
    const rawConsScaling = rawCons?.scaling && typeof rawCons.scaling === "object" && !Array.isArray(rawCons.scaling)
      ? /** @type {Record<string, unknown>} */ (rawCons.scaling)
      : null;
    let spellSlot = ctx.level > 0 && activation.type !== "";
    if (typeof rawCons?.spellSlot === "boolean") {
      spellSlot = rawCons.spellSlot;
    }

    const base = createBaseActivity({
      id: _id,
      type: actType,
      sort: (idx + 1) * 100000,
      name: actName,
      img: typeof raw.img === "string" ? raw.img : "",
      activation,
      spellSlot,
    });

    base.consumption = {
      scaling: {
        allowed: Boolean(rawConsScaling?.allowed),
        max: typeof rawConsScaling?.max === "string" ? rawConsScaling.max : "",
      },
      spellSlot,
      targets: Array.isArray(rawCons?.targets)
        ? structuredClone(/** @type {Record<string, unknown>[]} */ (rawCons.targets))
        : [],
    };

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
        abilities = rawAbil.filter(a => typeof a === "string" && a.length > 0);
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
          formula: typeof dcObj.formula === "string" ? dcObj.formula : "",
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
        ...(dmgObj.critical && typeof dmgObj.critical === "object" ? { critical: structuredClone(/** @type {Record<string, unknown>} */ (dmgObj.critical)) } : {}),
        ...(typeof dmgObj.includeBase === "boolean" ? { includeBase: dmgObj.includeBase } : {}),
        ...(dmgObj.onSave === "none" || dmgObj.onSave === "half" || dmgObj.onSave === "full" ? { onSave: dmgObj.onSave } : {}),
        parts,
      };
    }

    if (raw.healing && typeof raw.healing === "object" && !Array.isArray(raw.healing)) {
      base.healing = normalizeRawDamagePart(/** @type {Record<string, unknown>} */ (raw.healing));
    }

    for (const extraKey of ["roll", "profiles", "summon", "creatureTypes", "transform", "settings", "match", "bonuses", "restrictions", "check"]) {
      if (raw[extraKey] !== undefined) {
        base[extraKey] = structuredClone(raw[extraKey]);
      }
    }

    activities[_id] = base;
  }

  return activities;
}

/**
 * Flatten 5etools entries recursively into raw strings (retaining `{@...}` tags for structured extraction).
 * @param {unknown} node
 * @param {string[]} out
 */
function collectRawEntryStrings(node, out) {
  if (typeof node === "string") {
    out.push(node);
    return;
  }
  if (Array.isArray(node)) {
    for (const item of node) collectRawEntryStrings(item, out);
    return;
  }
  if (node && typeof node === "object") {
    const obj = /** @type {Record<string, unknown>} */ (node);
    if (typeof obj.entry === "string") out.push(obj.entry);
    if (Array.isArray(obj.entries)) collectRawEntryStrings(obj.entries, out);
    if (Array.isArray(obj.items)) collectRawEntryStrings(obj.items, out);
  }
}

/**
 * Detect whether English spell prose grants half damage on a successful save.
 * @param {string} englishText
 * @returns {"half" | "none"}
 */
function detectEnglishOnSave(englishText) {
  if (/\bhalf as much damage\b/i.test(englishText)) {
    return "half";
  }
  return "none";
}

/**
 * Parse upcast scaling from English `entriesHigherLevel` (`{@scaledamage base|range|inc}` or `{@scaledice base|range|inc}`).
 * @param {Raw5etoolsSpell} englishSpell
 * @returns {Map<string, Dnd5eDamageScaling>}
 */
function extractUpcastScalingMap(englishSpell) {
  /** @type {Map<string, Dnd5eDamageScaling>} */
  const map = new Map();
  if (!Array.isArray(englishSpell.entriesHigherLevel)) return map;

  /** @type {string[]} */
  const lines = [];
  collectRawEntryStrings(englishSpell.entriesHigherLevel, lines);
  const fullText = lines.join(" ");
  const mode = /\bevery two slot levels\b/i.test(fullText) ? "half" : "whole";

  for (const match of fullText.matchAll(/\{@scale(?:damage|dice)\s+([^|}]+)\|([^|}]+)\|([^|}]+)/g)) {
    const base = match[1].trim();
    const inc = match[3].trim();
    const incDice = /^(\d+)\s*[dD]\s*(\d+)$/.exec(inc);
    const baseDice = /^(\d+)\s*[dD]\s*(\d+)/.exec(base);
    if (incDice && baseDice && incDice[2] === baseDice[2]) {
      map.set(base, { mode, number: Number(incDice[1]), formula: "" });
    } else {
      map.set(base, { mode, number: null, formula: inc });
    }
  }
  return map;
}

/**
 * Check if spell prose mentions adding spellcasting ability modifier near dice tags.
 * @param {string} text
 * @returns {boolean}
 */
function mentionsSpellcastingModifier(text) {
  return /\byour spellcasting ability modifier\b/i.test(text);
}

const CANTRIP_SCALING_SENTENCE_RE = /(?:when you reach (?:\d+(?:st|nd|rd|th)|certain) levels?|\b(?:At|at) 5th level\b)/;

/**
 * Extract structured `{@damage ...}` formulas and associated damage types from English prose.
 * @param {Raw5etoolsSpell} englishSpell
 * @param {Map<string, Dnd5eDamageScaling>} upcastMap
 * @returns {Dnd5eDamagePart[]}
 */
function extractEnglishDamageParts(englishSpell, upcastMap) {
  /** @type {string[]} */
  const rawLines = [];
  collectRawEntryStrings(englishSpell.entries, rawLines);
  const filteredLines = rawLines.filter(line => !CANTRIP_SCALING_SENTENCE_RE.test(line));
  const prose = filteredLines.join("\n");
  const fullProse = rawLines.join("\n");
  const fallbackTypes = Array.isArray(englishSpell.damageInflict) ? englishSpell.damageInflict : [];
  const defaultScaling = upcastMap.size === 1 ? [...upcastMap.values()][0] : null;
  const usesMod = mentionsSpellcastingModifier(fullProse);

  /** @type {Dnd5eDamagePart[]} */
  const parts = [];
  /** @type {Set<string>} */
  const seen = new Set();

  for (const match of prose.matchAll(/\{@damage\s+([^|}]+)(?:\|[^}]*)?\}/g)) {
    const formula = match[1].trim();
    const after = prose.slice(match.index + match[0].length, match.index + match[0].length + 48);
    const typeMatch = DAMAGE_TYPE_RE.exec(after);
    const types = typeMatch
      ? [typeMatch[1].toLowerCase()]
      : (fallbackTypes.length === 1 ? [fallbackTypes[0].toLowerCase()] : []);
    const key = `${formula}|${types.join(",")}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const scaling = upcastMap.get(formula) ?? defaultScaling;
    const extraBonus = usesMod && parts.length === 0 ? "@mod" : "";
    parts.push(parseDiceFormula(formula, types, extraBonus, scaling));
  }

  return parts;
}

/**
 * Extract healing/temphp `Dnd5eDamagePart` from English prose when `miscTags` or text indicates healing.
 * @param {Raw5etoolsSpell} englishSpell
 * @param {Map<string, Dnd5eDamageScaling>} upcastMap
 * @returns {Dnd5eDamagePart | null}
 */
function extractEnglishHealingPart(englishSpell, upcastMap) {
  const misc = new Set(Array.isArray(englishSpell.miscTags) ? englishSpell.miscTags : []);
  /** @type {string[]} */
  const lines = [];
  collectRawEntryStrings(englishSpell.entries, lines);
  const prose = lines.join("\n");

  const hasHealTag = misc.has("HL") || misc.has("THP");
  const healMatch = /(?:regains?|restores?|gains?)\b[\s\S]{0,100}?\{@dice\s+([^|}]+)(?:\|[^}]*)?\}/i.exec(prose)
    || /\{@dice\s+([^|}]+)(?:\|[^}]*)?\}[\s\S]{0,60}?(?:hit points?|temporary hit points?)/i.exec(prose);

  if (!hasHealTag && !healMatch) return null;

  const isTempHp = misc.has("THP") && !misc.has("HL")
    || (!misc.has("HL") && /\btemporary hit points\b/i.test(prose));
  const healType = isTempHp ? "temphp" : "healing";

  let formula = "";
  if (healMatch) {
    formula = healMatch[1].trim();
  } else {
    const anyDice = /\{@dice\s+([^|}]+)(?:\|[^}]*)?\}/.exec(prose);
    if (anyDice) formula = anyDice[1].trim();
  }

  const usesMod = mentionsSpellcastingModifier(prose);
  if (!formula && !usesMod) return null;

  const scaling = (formula ? upcastMap.get(formula) : null)
    ?? (upcastMap.size === 1 ? [...upcastMap.values()][0] : null);

  return parseDiceFormula(formula, [healType], usesMod ? "@mod" : "", scaling);
}

/**
 * Generate default condition ActiveEffects from structured `conditionInflict` entries.
 * @param {Raw5etoolsSpell | null} spell
 * @param {number | null} spellDurationSeconds
 * @param {string} canonicalKey
 * @returns {Dnd5eActiveEffectData[]}
 */
function buildConditionEffects(spell, spellDurationSeconds, canonicalKey) {
  if (!spell || !Array.isArray(spell.conditionInflict) || spell.conditionInflict.length === 0) {
    return [];
  }

  /** @type {Dnd5eActiveEffectData[]} */
  const effects = [];
  /** @type {Set<string>} */
  const seen = new Set();

  for (let idx = 0; idx < spell.conditionInflict.length; idx += 1) {
    const rawCond = spell.conditionInflict[idx];
    if (typeof rawCond !== "string") continue;
    const cond = rawCond.trim().toLowerCase();
    if (!cond || !/^[a-z][a-z0-9-]*$/.test(cond) || seen.has(cond)) continue;
    seen.add(cond);

    const _id = deterministicFoundryId(`${canonicalKey}|cond|${cond}`);
    const label = cond.charAt(0).toUpperCase() + cond.slice(1);
    const img = STANDARD_DND5E_CONDITIONS.has(cond)
      ? `systems/dnd5e/icons/svg/statuses/${cond}.svg`
      : DEFAULT_SPELL_IMG;

    effects.push({
      _id,
      name: label,
      img,
      type: "base",
      origin: null,
      transfer: false,
      disabled: false,
      duration: {
        startTime: null,
        seconds: spellDurationSeconds,
        combat: null,
        rounds: null,
        turns: null,
        startRound: null,
        startTurn: null,
      },
      changes: [],
      statuses: [cond],
      description: "",
      tint: "#ffffff",
      sort: idx * 10,
      flags: {},
      system: {},
    });
  }

  return effects;
}

/**
 * Normalize `scalingLevelDice` (object or array) to an array of cantrip scaling entries.
 * @param {unknown} scalingLevelDice
 * @returns {Array<{ label: string, baseFormula: string, scales: boolean }>}
 */
function normalizeCantripScalingEntries(scalingLevelDice) {
  if (!scalingLevelDice) return [];
  const list = Array.isArray(scalingLevelDice) ? scalingLevelDice : [scalingLevelDice];
  /** @type {Array<{ label: string, baseFormula: string, scales: boolean }>} */
  const out = [];

  for (const item of list) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const obj = /** @type {Record<string, unknown>} */ (item);
    const scalingObj = obj.scaling && typeof obj.scaling === "object" && !Array.isArray(obj.scaling)
      ? /** @type {Record<string, unknown>} */ (obj.scaling)
      : null;
    if (!scalingObj) continue;
    const numericKeys = Object.keys(scalingObj)
      .map(k => Number(k))
      .filter(n => Number.isFinite(n))
      .sort((a, b) => a - b);
    const baseKey = scalingObj["1"] !== undefined ? "1" : (numericKeys.length ? String(numericKeys[0]) : "");
    const baseFormula = baseKey && typeof scalingObj[baseKey] === "string"
      ? /** @type {string} */ (scalingObj[baseKey]).trim()
      : "";
    if (!baseFormula) continue;
    out.push({
      label: typeof obj.label === "string" ? obj.label.trim() : "",
      baseFormula,
      scales: numericKeys.length > 1,
    });
  }

  return out;
}

/**
 * Build activities & effects from English structured fields (Path B) or safely degraded zh-only metadata (Path C).
 * @param {{
 *   record: SpellShardRecord,
 *   level: number,
 *   spellActivation: { type: string, value: number | null, condition: string },
 *   canonicalKey: string,
 *   existingEffects: Dnd5eActiveEffectData[] | null,
 *   spellDurationSeconds: number | null,
 * }} params
 * @returns {{
 *   activities: Record<string, Dnd5eActivity>,
 *   effects: Dnd5eActiveEffectData[],
 *   automationSource: SpellAutomationSource,
 *   degraded: boolean,
 *   degradationReasons: string[],
 *   warnings: string[],
 * }}
 */
function buildStructuralActivities(params) {
  const { record, level, spellActivation, canonicalKey, existingEffects, spellDurationSeconds } = params;
  const english = record.english;
  const structuralSpell = english ?? record.chinese;
  /** @type {string[]} */
  const warnings = [];
  /** @type {string[]} */
  const degradationReasons = [];

  if (!structuralSpell) {
    throw new Error(`Cannot build activities for "${canonicalKey}": missing both english and chinese records.`);
  }

  const isZhOnly = !english;
  if (isZhOnly) {
    degradationReasons.push("zh-only-no-english-structure");
    warnings.push("Spell has no paired English structure; activities degraded to safe metadata only.");
  }

  const effects = existingEffects ?? buildConditionEffects(structuralSpell, spellDurationSeconds, canonicalKey);
  const effectRefs = effects.map(e => ({ _id: e._id }));

  const saveAbilities = Array.isArray(structuralSpell.savingThrow)
    ? structuralSpell.savingThrow
      .map(s => (typeof s === "string" ? ABILITY_CODE_MAP[s.trim().toLowerCase()] : undefined))
      .filter(/** @type {(s: string | undefined) => s is string} */ (s => Boolean(s)))
    : [];

  const attackCodes = Array.isArray(structuralSpell.spellAttack)
    ? structuralSpell.spellAttack.filter(a => a === "M" || a === "R")
    : [];

  /** @type {Dnd5eDamagePart[]} */
  let damageParts = [];
  /** @type {Dnd5eDamagePart | null} */
  let healingPart = null;
  /** @type {"half" | "none"} */
  let onSave = "none";
  /** @type {Array<{ label: string, baseFormula: string, scales: boolean }>} */
  const cantripVariants = level === 0
    ? normalizeCantripScalingEntries(structuralSpell.scalingLevelDice)
    : [];

  if (english) {
    const upcastMap = extractUpcastScalingMap(english);
    damageParts = extractEnglishDamageParts(english, upcastMap);
    healingPart = extractEnglishHealingPart(english, upcastMap);
    /** @type {string[]} */
    const proseLines = [];
    collectRawEntryStrings(english.entries, proseLines);
    onSave = detectEnglishOnSave(proseLines.join("\n"));
  }

  /** @type {Record<string, Dnd5eActivity>} */
  const activities = {};
  const spellSlot = level > 0;

  /**
   * Append one activity with deterministic ID.
   * @param {string} suffix
   * @param {string} type
   * @param {number} sort
   * @param {(act: Dnd5eActivity) => void} configure
   */
  const pushActivity = (suffix, type, sort, configure) => {
    const _id = deterministicFoundryId(`${canonicalKey}|${suffix}`);
    const act = createBaseActivity({
      id: _id,
      type,
      sort,
      activation: { ...spellActivation, override: false },
      spellSlot,
    });
    act.effects = effectRefs.map(ref => ({ ...ref }));
    configure(act);
    activities[_id] = act;
  };

  if (level === 0 && cantripVariants.length > 1) {
    const fallbackType = structuralSpell.damageInflict?.[0]?.toLowerCase();
    for (let i = 0; i < cantripVariants.length; i += 1) {
      const variant = cantripVariants[i];
      const basePart = damageParts[0];
      const types = basePart?.types?.length ? basePart.types : (fallbackType ? [fallbackType] : []);
      const variantPart = parseDiceFormula(
        variant.baseFormula,
        types,
        basePart?.bonus ?? "",
        variant.scales ? { mode: "whole", number: 1, formula: "" } : null,
      );

      if (attackCodes.length > 0) {
        pushActivity(`cantrip-${i}`, "attack", (i + 1) * 100000, act => {
          act.name = variant.label;
          act.attack = {
            ability: "",
            bonus: "",
            critical: { threshold: null },
            flat: false,
            type: {
              value: attackCodes[0] === "M" ? "melee" : "ranged",
              classification: "spell",
            },
          };
          act.damage = {
            critical: { bonus: "" },
            includeBase: false,
            parts: [variantPart],
          };
        });
      } else if (saveAbilities.length > 0) {
        pushActivity(`cantrip-${i}`, "save", (i + 1) * 100000, act => {
          act.name = variant.label;
          act.save = {
            ability: [...saveAbilities],
            dc: { calculation: "spellcasting", formula: "" },
          };
          act.damage = {
            onSave,
            parts: [variantPart],
          };
        });
      } else {
        pushActivity(`cantrip-${i}`, "damage", (i + 1) * 100000, act => {
          act.name = variant.label;
          act.damage = {
            critical: { allow: false, bonus: "" },
            parts: [variantPart],
          };
        });
      }
    }
  } else {
    let resolvedParts = damageParts;
    if (level === 0 && cantripVariants.length === 1) {
      const single = cantripVariants[0];
      if (resolvedParts.length === 0) {
        const fallbackType = structuralSpell.damageInflict?.[0]?.toLowerCase();
        resolvedParts = [
          parseDiceFormula(
            single.baseFormula,
            fallbackType ? [fallbackType] : [],
            "",
            single.scales ? { mode: "whole", number: 1, formula: "" } : null,
          ),
        ];
      } else if (single.scales) {
        resolvedParts = resolvedParts.map((part, idx) => (idx === 0
          ? { ...part, scaling: { mode: "whole", number: 1, formula: "" } }
          : part));
      }
    }

    if (attackCodes.length > 0) {
      pushActivity("primary-attack", "attack", 100000, act => {
        act.attack = {
          ability: "",
          bonus: "",
          critical: { threshold: null },
          flat: false,
          type: {
            value: attackCodes[0] === "M" ? "melee" : "ranged",
            classification: "spell",
          },
        };
        act.damage = {
          critical: { bonus: "" },
          includeBase: false,
          parts: resolvedParts,
        };
      });
      if (saveAbilities.length > 0) {
        pushActivity("secondary-save", "save", 200000, act => {
          act.consumption.spellSlot = false;
          act.save = {
            ability: [...saveAbilities],
            dc: { calculation: "spellcasting", formula: "" },
          };
          act.damage = {
            onSave,
            parts: [],
          };
        });
      }
    } else if (saveAbilities.length > 0) {
      pushActivity("primary-save", "save", 100000, act => {
        act.save = {
          ability: [...saveAbilities],
          dc: { calculation: "spellcasting", formula: "" },
        };
        act.damage = {
          onSave,
          parts: resolvedParts,
        };
      });
    } else if (healingPart) {
      pushActivity("primary-heal", "heal", 100000, act => {
        act.healing = healingPart;
      });
    } else if (resolvedParts.length > 0) {
      pushActivity("primary-damage", "damage", 100000, act => {
        act.damage = {
          critical: { allow: false, bonus: "" },
          parts: resolvedParts,
        };
      });
    } else {
      pushActivity("primary-utility", "utility", 100000, act => {
        act.roll = {
          prompt: false,
          visible: false,
          name: "",
          formula: "",
        };
      });
    }
  }

  return {
    activities,
    effects,
    automationSource: isZhOnly ? "zh-degraded" : "english-structured",
    degraded: isZhOnly,
    degradationReasons,
    warnings,
  };
}

/**
 * Build native `dnd5e` `5.3.x` `activities` and `effects` for a paired spell record.
 * Precedence:
 * 1. Declarative `sideData` (`activities` / `effects`), normalized to valid V13 / `5.3.x` schemas.
 * 2. English structured fields (`english`) -> native activities & condition effects.
 * 3. `zh-only` safe degradation without regex-parsing Chinese prose.
 * @param {SpellShardRecord} record
 * @param {{
 *   level: number,
 *   spellActivation: { type: string, value: number | null, condition: string },
 *   spellDurationSeconds: number | null,
 *   canonicalKey: string,
 *   descriptionLanguage?: SpellDescriptionLanguage,
 * }} context
 * @returns {{
 *   activities: Record<string, Dnd5eActivity>,
 *   effects: Dnd5eActiveEffectData[],
 *   automationSource: SpellAutomationSource,
 *   degraded: boolean,
 *   degradationReasons: string[],
 *   warnings: string[],
 * }}
 */
export function buildSpellActivitiesAndEffects(record, context) {
  const { level, spellActivation, spellDurationSeconds, canonicalKey } = context;
  /** @type {Raw5etoolsSideDataSpell | null} */
  const sideData = record.sideData ?? null;
  /** @type {string[]} */
  const warnings = [];

  const hasSideEffects = Boolean(sideData && Array.isArray(sideData.effects) && sideData.effects.length > 0);
  const hasSideActivities = Boolean(sideData && Array.isArray(sideData.activities) && sideData.activities.length > 0);

  if (hasSideActivities) {
    const { effects, idByFoundryId } = hasSideEffects && sideData?.effects
      ? convertSideDataEffects(sideData.effects, canonicalKey, warnings)
      : { effects: [], idByFoundryId: new Map() };

    const activities = convertSideDataActivities(sideData?.activities ?? [], {
      level,
      spellActivation,
      canonicalKey,
      idByFoundryId,
      warnings,
    });

    if (Object.keys(activities).length > 0) {
      return {
        activities,
        effects,
        automationSource: "side-data",
        degraded: false,
        degradationReasons: [],
        warnings,
      };
    }
  }

  let sideEffectsOverride = null;
  if (hasSideEffects && sideData?.effects) {
    sideEffectsOverride = convertSideDataEffects(sideData.effects, canonicalKey, warnings).effects;
  }

  const structural = buildStructuralActivities({
    record,
    level,
    spellActivation,
    canonicalKey,
    existingEffects: sideEffectsOverride,
    spellDurationSeconds,
  });

  return {
    ...structural,
    automationSource: hasSideEffects ? "side-data" : structural.automationSource,
    warnings: [...warnings, ...structural.warnings],
  };
}
