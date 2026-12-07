// @ts-check

import { conversionNotice } from "../conversion-notice.mjs";
import {
  ACTIVE_EFFECT_MODE_MAP,
  DEFAULT_SPELL_IMG,
  STANDARD_DND5E_CONDITIONS,
  deterministicFoundryId,
  expandDotPathObject,
} from "../conversion-utils.mjs";
import { localizeSideDataEffectName } from "../dnd5e/automation-labels.mjs";
import {
  normalizeActiveEffectChangeKey,
  normalizeDnd5eFormula,
  sanitizeIconPath,
} from "../dnd5e/dnd5e-rules.mjs";
import { fnv1a32 } from "../identity.mjs";
import { escapeHtml, renderAstBlocks, stripTags } from "../text-renderer.mjs";

/** @typedef {import('../../../../types/foundry-dnd5e.d.ts').ConversionNotice} ConversionNotice */
/** @typedef {import('../../../../types/foundry-dnd5e.d.ts').Dnd5eActiveEffectChange} Dnd5eActiveEffectChange */
/** @typedef {import('../../../../types/foundry-dnd5e.d.ts').Dnd5eActiveEffectData} Dnd5eActiveEffectData */
/** @typedef {import('../../../../types/rule-semantics.d.ts').AutomationLabelLocale} AutomationLabelLocale */

export const ALL_ABILITIES = Object.freeze(["str", "dex", "con", "int", "wis", "cha"]);
export const FOUNDRY_UUID_RE = /^(?:Compendium\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+(?:\.(?:Item|Actor))?\.[A-Za-z0-9]{16}|Item\.[A-Za-z0-9]{16})$/;
export const SPELL_TAG_UUID_RE = /^@(?:spell|item)\[([^|\]]+)(?:\|([^\]]+))?\]$/i;

/**
 * @param {string} text
 * @param {number} [len]
 * @returns {string}
 */
export function shortHashHex(text, len = 6) {
  return fnv1a32(text).toString(16).padStart(8, "0").slice(0, len);
}

/**
 * Convert an `ActiveEffect` change value to a Foundry-safe string.
 * @param {unknown} value
 * @returns {string}
 */
export function stringifyChangeValue(value) {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (value === null || value === undefined) return "";
  return JSON.stringify(value);
}

/**
 * Render a `chatFlavor` or short text snippet safely without leaking `{@...}` tags,
 * unwrapping single `<p>...</p>` wrappers for plain single-line text.
 * @param {string} rawText
 * @returns {string}
 */
export function sanitizeShortText(rawText) {
  if (!rawText || typeof rawText !== "string") return "";
  if (!rawText.includes("{@")) return rawText;
  return stripTags(rawText).trim();
}

/**
 * Convert `sideData.effects` into Foundry V13 `Dnd5eActiveEffectData[]` + `foundryId -> _id` lookup map.
 * Ported from Plutonium `SideDataInterfaceBase` with `dnd5e` `5.3.3` path, formula, icon, and DAE turn-duration guards.
 * @param {unknown[]} rawEffects
 * @param {string} canonicalKey
 * @param {ConversionNotice[]} warnings
 * @param {string} [fallbackImg]
 * @param {{
 *   isSpell?: boolean,
 *   isCreature?: boolean,
 *   locale?: AutomationLabelLocale,
 *   parentEnglishName?: string | null,
 *   parentDisplayName?: string | null,
 * }} [options]
 * @returns {{ effects: Dnd5eActiveEffectData[], idByFoundryId: Map<string, string> }}
 */
export function convertSideDataEffects(
  rawEffects,
  canonicalKey,
  warnings,
  fallbackImg = DEFAULT_SPELL_IMG,
  options = {},
) {
  const {
    isSpell = true,
    isCreature = false,
    locale = "en",
    parentEnglishName = null,
    parentDisplayName = null,
  } = options;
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
    const rawEffectName = typeof raw.name === "string" && raw.name.trim()
      ? sanitizeShortText(raw.name.trim())
      : "Effect";
    const rawEffectNameZh = typeof raw.nameZh === "string" && raw.nameZh.trim()
      ? sanitizeShortText(raw.nameZh.trim())
      : "";
    const effectName = locale === "zh" && rawEffectNameZh
      ? rawEffectNameZh
      : localizeSideDataEffectName(rawEffectName, {
          locale,
          parentEnglishName,
          parentDisplayName,
        });
    const idSeed = foundryId
      ? `${canonicalKey}|effect|${foundryId}`
      : `${canonicalKey}|effect|idx:${idx}:${rawEffectName}`;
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
            warnings.push(conversionNotice("effect-change-mode-unknown", { mode: chObj.mode, effect: effectName }));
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

    let description = "";
    if (locale === "zh" && typeof raw.descriptionZh === "string" && raw.descriptionZh.trim()) {
      description = sanitizeShortText(raw.descriptionZh.trim());
    } else if (typeof raw.description === "string") {
      description = sanitizeShortText(raw.description);
    }
    if (!description && Array.isArray(raw.descriptionEntries)) {
      description = raw.descriptionEntries
        .map(entry => (typeof entry === "string"
          ? `<p>${escapeHtml(stripTags(entry))}</p>`
          : renderAstBlocks(entry)))
        .filter(Boolean)
        .join("");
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
      const effPlain = `${rawEffectName} ${description}`;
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
