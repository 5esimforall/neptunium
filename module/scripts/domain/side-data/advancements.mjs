// @ts-check

import { conversionNotice } from "../conversion-notice.mjs";
import {
  buildAsciiIdentifier,
  deterministicFoundryId,
  expandDotPathObject,
} from "../conversion-utils.mjs";
import { VALID_ACTOR_SIZES } from "../dnd5e/dnd5e-rules.mjs";
import {
  ALL_ABILITIES,
  FOUNDRY_UUID_RE,
  SPELL_TAG_UUID_RE,
  sanitizeShortText,
  shortHashHex,
} from "./effects.mjs";

/** @typedef {import('../../../../types/fiveetools.d.ts').RulesEdition} RulesEdition */
/** @typedef {import('../../../../types/foundry-dnd5e.d.ts').ConversionNotice} ConversionNotice */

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
 *   warnings: ConversionNotice[],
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
      ctx.warnings.push(conversionNotice("advancement-virtual-uuid-dropped", { uuid: trimmed }));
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
      ctx.warnings.push(conversionNotice("advancement-pseudo-uuid-dropped", { uuid: trimmed }));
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
        ctx.warnings.push(conversionNotice("scale-value-identifier-assigned", { title: title || idx, identifier: safeIdent }));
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
          ctx.warnings.push(conversionNotice("size-advancement-token-dropped", { token: s }));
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
