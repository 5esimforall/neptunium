// @ts-check

import { conversionNotice } from "./conversion-notice.mjs";
import { createEmptySemantics, extractCreatureFeatureSemantics } from "./semantics/index.mjs";
import { mapSemanticsToActivities } from "./dnd5e/activity-mapper.mjs";
import { resolveAutomationLocale } from "./dnd5e/automation-labels.mjs";
import {
  ABILITY_CODE_MAP,
  DEFAULT_FEAT_IMG,
  buildAsciiIdentifier,
  deterministicFoundryId,
  formatDisplayName,
} from "./conversion-utils.mjs";
import { resolveMonsterFeatureDefaultIcon } from "./core-icon-resolver.mjs";
import { normalizeKeyPart } from "./identity.mjs";
import {
  escapeHtml,
  flattenAstBlocks,
  flattenAstInline,
  renderAstBlocks,
  selectBilingualHtml,
  sourceLanguage,
  stripTags,
} from "./text-renderer.mjs";

/** @typedef {import('../../../types/fiveetools.d.ts').UniAstBlock} UniAstBlock */
/** @typedef {import('../../../types/fiveetools.d.ts').UniAstInline} UniAstInline */
/** @typedef {import('../../../types/fiveetools.d.ts').UniLocalizedText} UniLocalizedText */
/** @typedef {import('../../../types/fiveetools.d.ts').UniMonsterFeatureBlock} UniMonsterFeatureBlock */
/** @typedef {import('../../../types/fiveetools.d.ts').UniMonsterSpellcastingText} UniMonsterSpellcastingText */
/** @typedef {import('../../../types/fiveetools.d.ts').UniRecord} UniRecord */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').ConversionNotice} ConversionNotice */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eNpcEmbeddedItem} Dnd5eNpcEmbeddedItem */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eSpellSource} Dnd5eSpellSource */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').MonsterSpellReference} MonsterSpellReference */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').MonsterSpellUsePeriod} MonsterSpellUsePeriod */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellDescriptionLanguage} SpellDescriptionLanguage */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellDisplayNameMode} SpellDisplayNameMode */
/** @typedef {import('../../../types/snapshot.d.ts').MonsterShardRecord} MonsterShardRecord */

const SLOT_ORDER = ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9"];

/**
 * Recursively strip `{ t: "recharge" }` nodes from a `UniAstInline[]` tree.
 * @param {readonly UniAstInline[]} nodes
 * @returns {UniAstInline[]}
 */
function filterOutRechargeNodes(nodes) {
  /** @type {UniAstInline[]} */
  const out = [];
  for (const node of nodes) {
    if (typeof node === "string") {
      out.push(node);
      continue;
    }
    if (!node || typeof node !== "object") continue;
    const obj = /** @type {Record<string, unknown>} */ (node);
    if (obj.t === "recharge") continue;
    if (Array.isArray(obj.c)) {
      out.push({ ...obj, c: filterOutRechargeNodes(obj.c) });
    } else {
      out.push(node);
    }
  }
  return out;
}

/**
 * Recursively locate the first `{ t: "recharge", min }` node in a `UniAstInline[]` tree.
 * @param {readonly UniAstInline[]} nodes
 * @returns {string}
 */
function findRechargeInAst(nodes) {
  for (const node of nodes) {
    if (!node || typeof node !== "object") continue;
    const obj = /** @type {Record<string, unknown>} */ (node);
    if (obj.t === "recharge") {
      const min = typeof obj.min === "number" && Number.isFinite(obj.min) ? Math.trunc(obj.min) : 6;
      return String(min);
    }
    if (Array.isArray(obj.c)) {
      const nested = findRechargeInAst(obj.c);
      if (nested) return nested;
    }
  }
  return "";
}

/**
 * Strip recharge nodes/tags and trailing empty parentheses from a creature feature/action title.
 * Accepts either `UniAstInline[]` or a plain string.
 * @param {unknown} rawName
 * @returns {string}
 */
export function stripRechargeTag(rawName) {
  const base = Array.isArray(rawName)
    ? flattenAstInline(filterOutRechargeNodes(/** @type {UniAstInline[]} */ (rawName)))
    : (typeof rawName === "string" ? rawName : "");
  if (!base) return "";
  return base
    .replace(/\{@recharge\b[^}]*\}/gi, "")
    .replace(/\(\s*\)|（\s*）/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Parse recharge threshold formula (`"6"` default) from a `UniAstInline[]` or raw string feature title.
 * Returns `""` when absent.
 * @param {unknown} rawName
 * @returns {string}
 */
export function parseRechargeFromName(rawName) {
  if (Array.isArray(rawName)) {
    const astHit = findRechargeInAst(/** @type {UniAstInline[]} */ (rawName));
    if (astHit) return astHit;
    const flat = flattenAstInline(/** @type {UniAstInline[]} */ (rawName));
    return parseRechargeFromName(flat);
  }
  if (typeof rawName !== "string") return "";
  const match = /\{@recharge(?:\s+([0-9]+)(?:[-–][0-9]+)?(?:\|[^}]*)?)?\}/i.exec(rawName);
  if (match) return match[1] ? match[1] : "6";
  const textMatch = /[（(]\s*(?:Recharge|充能)\s*(\d+)(?:[-–]\d+)?\s*[)）]/i.exec(rawName);
  if (textMatch) return textMatch[1];
  return "";
}

/**
 * Parse limited uses from a creature feature title (`DocumentBuilderItemCreature._pGetDocumentData_mutUses`).
 * Supports AST `{ t: "recharge", min }`, `{@recharge N}`, `(Recharges after a Short or Long Rest)`,
 * `(N/Day|Short Rest|Long Rest[, or M/Day in Lair])`, `(N Charges)`, and Chinese frequency badges.
 * Skips uses population on `/legendary resistance/i` (tracked via actor `resources.legres`).
 * @param {unknown} rawName
 * @param {boolean} [isLegendaryResistance]
 * @returns {{
 *   cleanName: string,
 *   uses: { spent: number, max: string, recovery: Array<Record<string, unknown>> },
 *   isFound: boolean,
 * }}
 */
export function parseCreatureFeatureUses(rawName, isLegendaryResistance = false) {
  const flatOriginal = Array.isArray(rawName)
    ? flattenAstInline(/** @type {UniAstInline[]} */ (rawName)).trim()
    : (typeof rawName === "string" ? rawName.trim() : "");
  if (!flatOriginal) {
    return { cleanName: "", uses: { spent: 0, max: "", recovery: [] }, isFound: false };
  }

  const isLegRes = isLegendaryResistance || /legendary resistance/i.test(flatOriginal) || flatOriginal.startsWith("传奇抗性");

  const rechargeThreshold = parseRechargeFromName(rawName);
  const name = stripRechargeTag(rawName);
  /** @type {string} */
  let usesMax = "";
  /** @type {Array<Record<string, unknown>>} */
  let recovery = [];
  let isFound = false;

  if (rechargeThreshold && !isLegRes) {
    isFound = true;
    usesMax = "1";
    recovery = [{ period: "recharge", formula: rechargeThreshold, type: "recoverAll" }];
  }

  // Split parenthesized tokens (`(...)` and `（...）`) matching Plutonium `_pGetDocumentData_mutUses`
  const parts = name.split(/(\([^[)]+\)|（[^（）]+）)/g).filter(Boolean);

  for (let i = 0; i < parts.length; i += 1) {
    let pt = parts[i];
    if (!pt.startsWith("(") && !pt.startsWith("（")) continue;

    pt = pt.replace(/(?<ptPrefix>; )?Recharges after a (?<ptRest>[^)）]+)(?<ptSuffix>; )?/i, (...args) => {
      isFound = true;
      const g = args[args.length - 1];
      const out = g.ptPrefix && g.ptSuffix ? g.ptSuffix : "";
      if (isLegRes || usesMax) return out;
      usesMax = "1";
      const cleanRest = String(g.ptRest).toLowerCase();
      if (/\bshort\b/.test(cleanRest)) {
        recovery = [{ period: "sr", type: "recoverAll" }];
      } else if (/\blong\b/.test(cleanRest)) {
        recovery = [{ period: "lr", type: "recoverAll" }];
      }
      return out;
    });

    parts[i] = pt;
  }

  if (!recovery.length) {
    for (let i = 0; i < parts.length; i += 1) {
      let pt = parts[i];
      if (!pt.startsWith("(") && !pt.startsWith("（")) continue;

      pt = pt.replace(
        /(?<ptPrefix>; )?\s*(?<ptCnt>\d+)\s*\/\s*(?<ptRest>Day|Short Rest|Long Rest)(?:, or (?<ptCntLair>\d+)\/Day in Lair)?\s*(?<ptSuffix>; )?/i,
        (...args) => {
          isFound = true;
          const g = args[args.length - 1];
          const out = g.ptPrefix && g.ptSuffix ? g.ptSuffix : "";
          if (isLegRes || usesMax) return out;
          usesMax = g.ptCnt;
          const cleanTime = String(g.ptRest).trim().toLowerCase();
          if (cleanTime === "day") recovery = [{ period: "day", type: "recoverAll" }];
          else if (cleanTime === "short rest") recovery = [{ period: "sr", type: "recoverAll" }];
          else if (cleanTime === "long rest") recovery = [{ period: "lr", type: "recoverAll" }];
          return out;
        },
      );

      if (!recovery.length) {
        pt = pt.replace(
          /(?<ptPrefix>[;；]\s*)?\s*(?<ptCnt>\d+)\s*\/\s*(?<ptRest>日|天|短休|长休|短或长休)(?:[,，]\s*或(?:在)?巢穴(?:中|内)\s*(?<ptCntLair>\d+)\s*\/\s*(?:日|天))?\s*(?<ptSuffix>[;；]\s*)?/g,
          (...args) => {
            isFound = true;
            const g = args[args.length - 1];
            const out = g.ptPrefix && g.ptSuffix ? g.ptSuffix : "";
            if (isLegRes || usesMax) return out;
            usesMax = g.ptCnt;
            const cleanTime = String(g.ptRest);
            if (cleanTime === "日" || cleanTime === "天") recovery = [{ period: "day", type: "recoverAll" }];
            else if (cleanTime.includes("短")) recovery = [{ period: "sr", type: "recoverAll" }];
            else recovery = [{ period: "lr", type: "recoverAll" }];
            return out;
          },
        );
      }

      parts[i] = pt;
    }
  }

  if (!recovery.length) {
    for (let i = 0; i < parts.length; i += 1) {
      let pt = parts[i];
      if (!pt.startsWith("(") && !pt.startsWith("（")) continue;

      pt = pt.replace(/(?<ptPrefix>; )?\s*(?<ptCnt>\d+)\s+Charges?\s*(?<ptSuffix>; )?/i, (...args) => {
        const g = args[args.length - 1];
        const out = g.ptPrefix && g.ptSuffix ? g.ptSuffix : "";
        if (Number(g.ptCnt) <= 0) return out;
        isFound = true;
        if (isLegRes || usesMax) return out;
        usesMax = g.ptCnt;
        recovery = [{ period: "day", type: "formula", formula: "0" }];
        return out;
      });

      parts[i] = pt;
    }
  }

  const cleanName = parts
    .filter(pt => !/^\s*[（(]\s*[)）]\s*$/.test(pt))
    .join("")
    .trim()
    .replace(/ +/g, " ");

  return {
    cleanName,
    uses: {
      spent: 0,
      max: usesMax,
      recovery,
    },
    isFound,
  };
}

/**
 * Parse legendary action cost from `(Costs 2 Actions)` / `（消耗2动作）` (defaults to 1).
 * @param {unknown} rawName
 * @returns {number}
 */
function parseLegendaryCost(rawName) {
  const str = Array.isArray(rawName)
    ? flattenAstInline(/** @type {UniAstInline[]} */ (rawName))
    : (typeof rawName === "string" ? rawName : "");
  if (!str) return 1;
  const enMatch = /[（(][^）)]*\bcosts?\s+(\d+)\s+(?:legendary\s+)?actions?\b/i.exec(str);
  if (enMatch) return Math.max(1, Number(enMatch[1]));
  const zhMatch = /[（(][^）)]*(?:消耗|花费)\s*(\d+)\s*(?:点|个)?(?:传奇)?动作/.exec(str);
  if (zhMatch) return Math.max(1, Number(zhMatch[1]));
  return 1;
}

/**
 * Parse spell references from a `5etools-uni` `stats.spellcasting` spell entry.
 * Handles `{ spellId, raw }`, `{ entry, hidden }`, and plain `"{@spell ...}"` strings.
 * @param {unknown} rawItem
 * @returns {Array<{ spellKey: string | null, englishName: string, source: string | null }>}
 */
function extractSpellRefsFromEntry(rawItem) {
  if (!rawItem) return [];
  /** @type {string | null} */
  let spellKey = null;
  let text = "";

  if (typeof rawItem === "string") {
    text = rawItem;
  } else if (typeof rawItem === "object" && !Array.isArray(rawItem)) {
    const obj = /** @type {Record<string, unknown>} */ (rawItem);
    if (typeof obj.spellId === "string" && obj.spellId.trim()) {
      spellKey = obj.spellId.trim();
    }
    if (typeof obj.raw === "string") {
      text = obj.raw;
    } else if (typeof obj.entry === "string") {
      text = obj.entry;
    }
  }

  /** @type {Array<{ spellKey: string | null, englishName: string, source: string | null }>} */
  const out = [];
  if (text) {
    for (const match of text.matchAll(/\{@spell\s+([^}]+)\}/gi)) {
      const parts = match[1].split("|");
      const englishName = (parts[0] ?? "").trim();
      const source = (parts[1] ?? "").trim() || null;
      if (englishName) {
        out.push({ spellKey, englishName, source });
      }
    }
  }

  if (out.length === 0 && spellKey) {
    const segs = spellKey.split(":");
    const fallbackSource = segs.length >= 3 ? segs[1].toUpperCase() : null;
    const fallbackName = segs.length >= 3
      ? segs.slice(2).join(":").replace(/-/g, " ")
      : spellKey;
    out.push({ spellKey, englishName: fallbackName, source: fallbackSource });
  }
  return out;
}

/**
 * Render one `5etools-uni` spellcasting list item into safe inline HTML without leaking `{@...}` tags.
 * @param {unknown} rawItem
 * @returns {string}
 */
function renderSpellListEntryHtml(rawItem) {
  if (!rawItem) return "";
  let text = "";
  if (typeof rawItem === "string") {
    text = rawItem;
  } else if (typeof rawItem === "object" && !Array.isArray(rawItem)) {
    const obj = /** @type {Record<string, unknown>} */ (rawItem);
    if (obj.hidden === true) return "";
    if (typeof obj.raw === "string") text = obj.raw;
    else if (typeof obj.entry === "string") text = obj.entry;
    else if (typeof obj.spellId === "string") {
      const slug = obj.spellId.split(":").slice(2).join(" ").replace(/-/g, " ");
      return slug ? `<em>${escapeHtml(slug)}</em>` : "";
    }
  }
  if (!text.trim()) return "";

  /** @type {string[]} */
  /** @type {string[]} */
  const spellEmHtml = [];
  const tokenized = text.replace(/\{@spell\s+([^}]+)\}/gi, (_, body) => {
    const parts = String(body).split("|");
    const label = (parts[2] ?? parts[0] ?? "").trim();
    const idx = spellEmHtml.length;
    spellEmHtml.push(label ? `<em>${escapeHtml(label)}</em>` : "");
    return `\u0000NPSP${idx}\u0000`;
  });
  const cleaned = escapeHtml(stripTags(tokenized));
  return cleaned.replace(/\u0000NPSP(\d+)\u0000/g, (_, idxStr) => spellEmHtml[Number(idxStr)] ?? "").trim();
}

/**
 * Infer caster level from spellcasting stats or AST `headerEntries`.
 * @param {Record<string, unknown>} scStats
 * @param {UniMonsterSpellcastingText | null} scText
 * @returns {number}
 */
function inferSpellcasterLevel(scStats, scText) {
  if (typeof scStats.spellLevel === "number" && Number.isFinite(scStats.spellLevel) && scStats.spellLevel > 0) {
    return Math.trunc(scStats.spellLevel);
  }
  const headerText = flattenAstBlocks(scText?.headerEntries);
  if (!headerText) return 0;
  const enMatch = /\b(\d+)(?:st|nd|rd|th)-level\s+spellcaster\b/i.exec(headerText);
  if (enMatch) return Number(enMatch[1]);
  const zhMatch = /(\d+)\s*级施法者/.exec(headerText);
  return zhMatch ? Number(zhMatch[1]) : 0;
}

/**
 * Convert nested frequency buckets cleanly to `Record<string, unknown[]> | undefined`.
 * @param {unknown} val
 * @returns {Record<string, unknown[]> | undefined}
 */
function asFrequencyMap(val) {
  if (!val || typeof val !== "object" || Array.isArray(val)) return undefined;
  return /** @type {Record<string, unknown[]>} */ (val);
}

/**
 * Extract structured spellcasting ability, caster level, standard & pact spell slots (`lower`),
 * and deferred spell references from a `5etools-uni` monster `UniRecord`.
 * @param {UniRecord | null | undefined} uni
 * @returns {{
 *   ability: string,
 *   spellLevel: number,
 *   slots: Record<string, { value: number, max?: number, level?: number, override?: number | null }>,
 *   spellReferences: MonsterSpellReference[],
 *   spellcastingCount: number,
 * }}
 */
export function extractSpellcastingData(uni) {
  /** @type {Record<string, { value: number, max?: number, level?: number, override?: number | null }>} */
  const slots = {
    spell1: { value: 0, override: null },
    spell2: { value: 0, override: null },
    spell3: { value: 0, override: null },
    spell4: { value: 0, override: null },
    spell5: { value: 0, override: null },
    spell6: { value: 0, override: null },
    spell7: { value: 0, override: null },
    spell8: { value: 0, override: null },
    spell9: { value: 0, override: null },
    pact: { value: 0, max: 0, override: null },
    spell0: { value: 0 },
  };

  const statsList = Array.isArray(uni?.stats?.spellcasting) ? uni.stats.spellcasting : [];
  if (statsList.length === 0) {
    return {
      ability: "",
      spellLevel: 0,
      slots,
      spellReferences: [],
      spellcastingCount: 0,
    };
  }

  const enScList = Array.isArray(uni?.text?.en?.spellcasting) ? uni.text.en.spellcasting : [];
  const zhScList = Array.isArray(uni?.text?.zh?.spellcasting) ? uni.text.zh.spellcasting : [];

  let ability = "";
  let spellLevel = 0;
  /** @type {Map<string, MonsterSpellReference>} */
  const dedupedRefs = new Map();

  /** @param {MonsterSpellReference} ref */
  const recordSpellRef = ref => {
    const key = `${ref.spellKey ?? normalizeKeyPart(ref.englishName)}|${ref.method}`;
    const existing = dedupedRefs.get(key);
    if (!existing) {
      dedupedRefs.set(key, ref);
      return;
    }
    if (Number(ref.usesMax || 0) > Number(existing.usesMax || 0)) {
      dedupedRefs.set(key, ref);
    }
  };

  for (let idx = 0; idx < statsList.length; idx += 1) {
    const rawSc = statsList[idx];
    if (!rawSc || typeof rawSc !== "object") continue;
    const sc = /** @type {Record<string, unknown>} */ (rawSc);
    const enText = enScList[idx] ?? null;
    const zhText = zhScList[idx] ?? null;
    const scTitle = flattenAstInline(enText?.name ?? zhText?.name);

    if (!ability && typeof sc.ability === "string") {
      ability = ABILITY_CODE_MAP[sc.ability.trim().toLowerCase()] ?? "";
    }
    spellLevel = Math.max(spellLevel, inferSpellcasterLevel(sc, enText ?? zhText));

    for (const atWillBucket of [sc.will, sc.constant]) {
      if (!Array.isArray(atWillBucket)) continue;
      for (const rawSpell of atWillBucket) {
        for (const tag of extractSpellRefsFromEntry(rawSpell)) {
          recordSpellRef({
            ...(tag.spellKey ? { spellKey: tag.spellKey } : {}),
            englishName: tag.englishName,
            source: tag.source,
            method: "atwill",
            prepared: 2,
            usesMax: "",
            recoveryPeriod: "",
            frequency: { kind: "atWill" },
          });
        }
      }
    }

    if (Array.isArray(sc.ritual)) {
      for (const rawSpell of sc.ritual) {
        for (const tag of extractSpellRefsFromEntry(rawSpell)) {
          recordSpellRef({
            ...(tag.spellKey ? { spellKey: tag.spellKey } : {}),
            englishName: tag.englishName,
            source: tag.source,
            method: "innate",
            prepared: 1,
            usesMax: "",
            recoveryPeriod: "",
            frequency: { kind: "ritual" },
          });
        }
      }
    }

    /**
     * @param {Record<string, unknown[]> | undefined} mapObj
     * @param {string} recoveryPeriod
     * @param {MonsterSpellUsePeriod} per
     */
    const ingestFrequencyBucket = (mapObj, recoveryPeriod, per) => {
      if (!mapObj) return;
      for (const [freqKey, entries] of Object.entries(mapObj)) {
        if (!Array.isArray(entries)) continue;
        const count = freqKey.replace(/e$/i, "").trim();
        const usesMax = /^\d+$/.test(count) ? count : "1";
        for (const rawSpell of entries) {
          for (const tag of extractSpellRefsFromEntry(rawSpell)) {
            recordSpellRef({
              ...(tag.spellKey ? { spellKey: tag.spellKey } : {}),
              englishName: tag.englishName,
              source: tag.source,
              method: "innate",
              prepared: 1,
              usesMax,
              recoveryPeriod,
              frequency: { kind: "uses", count: Number(usesMax), per },
            });
          }
        }
      }
    };

    ingestFrequencyBucket(asFrequencyMap(sc.daily), "day", "day");
    ingestFrequencyBucket(asFrequencyMap(sc.rest), "sr", "rest");
    ingestFrequencyBucket(asFrequencyMap(sc.restLong), "lr", "rest");
    ingestFrequencyBucket(asFrequencyMap(sc.weekly), "", "week");
    ingestFrequencyBucket(asFrequencyMap(sc.yearly), "", "year");

    const spellsMap = sc.spellsByLevel && typeof sc.spellsByLevel === "object"
      ? /** @type {Record<string, Record<string, unknown>>} */ (sc.spellsByLevel)
      : (sc.spells && typeof sc.spells === "object"
        ? /** @type {Record<string, Record<string, unknown>>} */ (sc.spells)
        : null);

    if (spellsMap) {
      for (const lvlKey of SLOT_ORDER) {
        const tier = spellsMap[lvlKey];
        if (!tier || typeof tier !== "object") continue;

        if (lvlKey !== "0" && typeof tier.slots === "number" && tier.slots > 0) {
          if (typeof tier.lower === "number" || /pact magic/i.test(scTitle)) {
            const lvlNum = Number(lvlKey);
            const prevMax = slots.pact.max ?? 0;
            const total = prevMax + tier.slots;
            slots.pact = { value: total, max: total, level: lvlNum, override: total };
          } else {
            const slotProp = `spell${lvlKey}`;
            const prev = slots[slotProp]?.value ?? 0;
            const total = prev + tier.slots;
            slots[slotProp] = { value: total, max: total, override: total };
          }
        }

        if (Array.isArray(tier.spells)) {
          const isCantrip = lvlKey === "0";
          for (const rawSpell of tier.spells) {
            for (const tag of extractSpellRefsFromEntry(rawSpell)) {
              recordSpellRef({
                ...(tag.spellKey ? { spellKey: tag.spellKey } : {}),
                englishName: tag.englishName,
                source: tag.source,
                method: isCantrip ? "atwill" : "spell",
                prepared: isCantrip ? 2 : 1,
                usesMax: "",
                recoveryPeriod: "",
                frequency: isCantrip ? { kind: "cantrip" } : { kind: "level", level: Number(lvlKey) },
              });
            }
          }
        }
      }
    }
  }

  return {
    ability,
    spellLevel,
    slots,
    spellReferences: [...dedupedRefs.values()],
    spellcastingCount: statsList.length,
  };
}

/**
 * Render a `5etools-uni` spellcasting block (`stats.spellcasting[i]` + `text.<lang>.spellcasting[i]`) to HTML.
 * @param {Record<string, unknown> | null} scStats
 * @param {UniMonsterSpellcastingText | null} scText
 * @param {"en" | "zh"} lang
 * @returns {string}
 */
function renderSpellcastingBlockHtml(scStats, scText, lang) {
  /** @type {string[]} */
  const parts = [];
  if (Array.isArray(scText?.headerEntries) && scText.headerEntries.length > 0) {
    parts.push(renderAstBlocks(scText.headerEntries, { headingLevel: 4, lang }));
  }

  /** @param {unknown[]} list */
  const joinSpellList = list => list.map(renderSpellListEntryHtml).filter(Boolean).join(", ");

  const labels = lang === "zh"
    ? {
        constant: "常驻：",
        will: "随意：",
        ritual: "仅仪式：",
        daily: "/日：",
        rest: "/休息：",
        restLong: "/长休：",
        weekly: "/周：",
        yearly: "/年：",
        cantrip: "戏法（随意）：",
        levelSuffix: "环",
        slotsUnit: "法术位",
      }
    : {
        constant: "Constant:",
        will: "At will:",
        ritual: "Rituals:",
        daily: "/day:",
        rest: "/rest:",
        restLong: "/long rest:",
        weekly: "/week:",
        yearly: "/year:",
        cantrip: "Cantrips (at will):",
        levelSuffix: "th level",
        slotsUnit: "slots",
      };

  /** @type {string[]} */
  const listItems = [];
  if (scStats) {
    if (Array.isArray(scStats.constant) && scStats.constant.length > 0) {
      const rendered = joinSpellList(scStats.constant);
      if (rendered) listItems.push(`<li><strong>${labels.constant}</strong> ${rendered}</li>`);
    }
    if (Array.isArray(scStats.will) && scStats.will.length > 0) {
      const rendered = joinSpellList(scStats.will);
      if (rendered) listItems.push(`<li><strong>${labels.will}</strong> ${rendered}</li>`);
    }
    if (Array.isArray(scStats.ritual) && scStats.ritual.length > 0) {
      const rendered = joinSpellList(scStats.ritual);
      if (rendered) listItems.push(`<li><strong>${labels.ritual}</strong> ${rendered}</li>`);
    }

    for (const [bucket, suffix] of [
      [scStats.daily, labels.daily],
      [scStats.rest, labels.rest],
      [scStats.restLong, labels.restLong],
      [scStats.weekly, labels.weekly],
      [scStats.yearly, labels.yearly],
    ]) {
      const mapObj = asFrequencyMap(bucket);
      if (!mapObj) continue;
      for (const [k, vals] of Object.entries(mapObj)) {
        if (!Array.isArray(vals) || !vals.length) continue;
        const rendered = joinSpellList(vals);
        if (!rendered) continue;
        const cnt = k.replace(/e$/i, "");
        listItems.push(`<li><strong>${escapeHtml(cnt)}${suffix}</strong> ${rendered}</li>`);
      }
    }

    const spellsMap = scStats.spellsByLevel && typeof scStats.spellsByLevel === "object"
      ? /** @type {Record<string, Record<string, unknown>>} */ (scStats.spellsByLevel)
      : (scStats.spells && typeof scStats.spells === "object"
        ? /** @type {Record<string, Record<string, unknown>>} */ (scStats.spells)
        : null);

    if (spellsMap) {
      for (const lvlKey of SLOT_ORDER) {
        const slotEntry = spellsMap[lvlKey];
        if (!slotEntry || !Array.isArray(slotEntry.spells) || !slotEntry.spells.length) continue;
        const rendered = joinSpellList(slotEntry.spells);
        if (!rendered) continue;
        if (lvlKey === "0") {
          listItems.push(`<li><strong>${labels.cantrip}</strong> ${rendered}</li>`);
        } else {
          const slotsText = typeof slotEntry.slots === "number"
            ? (lang === "zh" ? `（${slotEntry.slots}${labels.slotsUnit}）` : ` (${slotEntry.slots} ${labels.slotsUnit})`)
            : "";
          listItems.push(`<li><strong>${lvlKey}${labels.levelSuffix}${slotsText}${lang === "zh" ? "：" : ":"}</strong> ${rendered}</li>`);
        }
      }
    }
  }

  if (listItems.length > 0) parts.push(`<ul>${listItems.join("")}</ul>`);
  if (Array.isArray(scText?.footerEntries) && scText.footerEntries.length > 0) {
    parts.push(renderAstBlocks(scText.footerEntries, { headingLevel: 4, lang }));
  }
  return parts.join("");
}

/**
 * Format an embedded item name respecting `nameMode`.
 * @param {string} enName
 * @param {string} zhName
 * @param {SpellDisplayNameMode} nameMode
 * @returns {string}
 */
function formatEmbeddedItemName(enName, zhName, nameMode) {
  return formatDisplayName({ englishName: enName || null, chineseName: zhName || null, nameMode });
}

/**
 * Align bilingual `5etools-uni` feature or spellcasting arrays deterministically by index.
 * @template T
 * @param {readonly T[] | undefined} enList
 * @param {readonly T[] | undefined} zhList
 * @returns {Array<{ en: T | null, zh: T | null }>}
 */
function pairFeatureLists(enList, zhList) {
  const enArr = Array.isArray(enList) ? enList : [];
  const zhArr = Array.isArray(zhList) ? zhList : [];
  const maxLen = Math.max(enArr.length, zhArr.length);
  /** @type {Array<{ en: T | null, zh: T | null }>} */
  const out = [];
  for (let i = 0; i < maxLen; i += 1) {
    out.push({
      en: enArr[i] ?? null,
      zh: zhArr[i] ?? null,
    });
  }
  return out;
}

/**
 * Determine if the creature possesses the `Magic Weapons` or `Angelic Weapons` trait.
 * @param {UniRecord} uni
 * @returns {boolean}
 */
function detectMagicWeaponsTrait(uni) {
  const traits = uni?.text?.en?.trait ?? uni?.text?.zh?.trait;
  if (!Array.isArray(traits)) return false;
  return traits.some(t => {
    const trimmed = flattenAstInline(t?.name).trim();
    if (!trimmed) return false;
    return /\b(?:Magic|Angelic) Weapons\b/i.test(trimmed)
      || /^(?:魔法武器|天使武器|魔化武器)(?:$|[\s（(与和])/.test(trimmed);
  });
}

/**
 * Convert a single creature trait/action/bonus/reaction/legendary/mythic/lair AST entry to a Foundry `weapon` or `feat` Item.
 * @param {{
 *   section: "trait" | "action" | "bonus" | "reaction" | "legendary" | "mythic" | "lair",
 *   index: number,
 *   enEntry: UniMonsterFeatureBlock | null,
 *   zhEntry: UniMonsterFeatureBlock | null,
 *   canonicalKey: string,
 *   nameMode: SpellDisplayNameMode,
 *   descriptionLanguage: SpellDescriptionLanguage,
 *   sourceMeta: Dnd5eSpellSource,
 *   abilities: Record<string, number>,
 *   pb: number,
 *   spellAbility: string,
 *   hasMagicWeapons: boolean,
 *   hasEnglishMonster: boolean,
 *   warnings: ConversionNotice[],
 * }} params
 */
function convertSingleCreatureFeature({
  section,
  index,
  enEntry,
  zhEntry,
  canonicalKey,
  nameMode,
  descriptionLanguage,
  sourceMeta,
  abilities,
  pb,
  spellAbility,
  hasMagicWeapons,
  hasEnglishMonster,
  warnings,
}) {
  const rawEnName = flattenAstInline(enEntry?.name).trim();
  const rawZhName = flattenAstInline(zhEntry?.name).trim();

  const isLegRes = /^legendary resistance/i.test(rawEnName) || rawZhName.startsWith("传奇抗性");
  const enUses = parseCreatureFeatureUses(enEntry?.name, isLegRes);
  const zhUses = parseCreatureFeatureUses(zhEntry?.name, isLegRes);
  const usesInfo = enUses.isFound ? enUses : zhUses;
  const uses = usesInfo.uses;

  const cleanEnName = (enUses.cleanName || stripRechargeTag(enEntry?.name)).trim();
  const cleanZhName = (zhUses.cleanName || stripRechargeTag(zhEntry?.name)).trim();
  const featureIdentifier = buildAsciiIdentifier(cleanEnName);

  const enHtml = enEntry?.entries?.length ? renderAstBlocks(enEntry.entries, { headingLevel: 4, lang: "en" }) : "";
  const zhHtml = zhEntry?.entries?.length ? renderAstBlocks(zhEntry.entries, { headingLevel: 4, lang: "zh" }) : "";
  const requested = sourceLanguage({ en: enEntry, zh: zhEntry }, descriptionLanguage);
  const { html: descriptionHtml, usedLanguage } = selectBilingualHtml(enHtml, zhHtml, requested);
  const locale = resolveAutomationLocale(usedLanguage);

  const displayName = formatEmbeddedItemName(cleanEnName, cleanZhName, nameMode)
    || (section === "lair" ? (locale === "zh" ? "巢穴动作" : "Lair Actions") : (locale === "zh" ? "（名称缺失）" : "(Name missing)"));

  const itemSeed = `${canonicalKey}|${section}|${index}|${cleanEnName || cleanZhName}`;
  const itemId = deterministicFoundryId(itemSeed);

  const legCost = section === "legendary" || section === "mythic"
    ? Math.max(parseLegendaryCost(enEntry?.name), parseLegendaryCost(zhEntry?.name))
    : 1;

  /** @type {{ type: string, value: number | null, condition: string, override?: boolean }} */
  const activation = {
    type: section === "bonus"
      ? "bonus"
      : section === "reaction"
        ? "reaction"
        : section === "legendary"
          ? "legendary"
          : section === "mythic"
            ? "mythic"
            : section === "lair"
              ? "lair"
              : (section === "trait" ? "" : "action"),
    value: section === "legendary" || section === "mythic" ? legCost : (section === "trait" ? null : 1),
    condition: "",
    override: false,
  };

  if (usesInfo.isFound && activation.type === "") {
    activation.type = "none";
    const firstBlock = enEntry?.entries?.[0] ?? zhEntry?.entries?.[0];
    if (firstBlock) {
      const trimmedFirst = flattenAstBlocks([firstBlock]).trim();
      if (trimmedFirst && (enEntry ? /^(?:If |When )/i.test(trimmedFirst) : /^(?:如果|若(?!干)|当)/.test(trimmedFirst))) {
        activation.condition = trimmedFirst;
      }
    }
  }

  /** @type {Record<string, unknown>[]} */
  const consumptionTargets = [];
  if (isLegRes) {
    consumptionTargets.push({ type: "attribute", target: "resources.legres.value", value: "1", scaling: { mode: "" } });
  } else if (section === "legendary") {
    consumptionTargets.push({ type: "attribute", target: "resources.legact.value", value: String(legCost), scaling: { mode: "" } });
  } else if (uses.max) {
    consumptionTargets.push({ type: "itemUses", target: "", value: "1", scaling: { mode: "" } });
  }

  if (!enEntry) {
    const zhSemantics = !hasEnglishMonster && zhEntry
      ? extractCreatureFeatureSemantics(zhEntry)
      : createEmptySemantics("creature-feature");
    const needsUtil = Boolean(
      zhSemantics.attack
      || zhSemantics.save
      || zhSemantics.clauses.length > 0
      || zhSemantics.conditions.length > 0
      || section !== "trait"
      || Boolean(uses.max)
      || isLegRes,
    );
    const mappedZhOnly = mapSemanticsToActivities(zhSemantics, {
      canonicalSeed: itemSeed,
      activation,
      spellSlot: false,
      creature: !hasEnglishMonster
        ? {
            abilities,
            pb,
            spellAbility,
            section,
          }
        : undefined,
      fallbackEffectImg: DEFAULT_FEAT_IMG,
      uses: uses.max ? uses : undefined,
      consumptionTargets,
      includeTargetOnActivity: !hasEnglishMonster,
      emitUtilityFallback: needsUtil,
      locale,
    });
    const resolvedZhAttack = mappedZhOnly.resolvedAttack;
    const activities = mappedZhOnly.activities;
    const zhEffects = mappedZhOnly.effects;
    const emitZhWeapon = Boolean(resolvedZhAttack?.isWeaponItem);
    const zhDamageTypes = Object.values(activities).flatMap(a =>
      (a.damage?.parts ?? []).flatMap(p => p.types ?? []),
    );
    const zhImg = resolveMonsterFeatureDefaultIcon({
      englishName: cleanEnName || null,
      chineseName: cleanZhName || rawZhName || null,
      section,
      isWeapon: emitZhWeapon,
      isRanged: Boolean(resolvedZhAttack && resolvedZhAttack.attackTypeValue === "ranged" && !resolvedZhAttack.hasReach),
      damageTypes: zhDamageTypes,
    });

    if (hasEnglishMonster) {
      warnings.push(conversionNotice("monster-feature-english-missing", { name: displayName }));
    }

    const zhSystem = emitZhWeapon && resolvedZhAttack
      ? {
          identifier: featureIdentifier,
          source: structuredClone(sourceMeta),
          description: { value: descriptionHtml, chat: "" },
          type: { value: "natural", baseItem: "" },
          properties: hasMagicWeapons ? ["mgc"] : [],
          proficient: resolvedZhAttack.proficient,
          equipped: true,
          identified: true,
          quantity: 1,
          weight: { value: 0, units: "lb" },
          price: { value: 0, denomination: "gp" },
          range: {
            value: resolvedZhAttack.rangeShort,
            long: resolvedZhAttack.rangeLong,
            units: resolvedZhAttack.rangeUnits ?? "ft",
            reach: resolvedZhAttack.attackTypeValue === "melee" ? resolvedZhAttack.rangeShort : null,
          },
          damage: {
            base: {
              number: null,
              denomination: null,
              bonus: "",
              types: [],
              custom: { enabled: false, formula: "" },
              scaling: { mode: "", number: null, formula: "" },
            },
            versatile: {
              number: null,
              denomination: null,
              bonus: "",
              types: [],
              custom: { enabled: false, formula: "" },
              scaling: { mode: "", number: null, formula: "" },
            },
          },
          uses,
          activities,
        }
      : {
          identifier: featureIdentifier,
          source: structuredClone(sourceMeta),
          description: { value: descriptionHtml, chat: "" },
          type: { value: "monster", subtype: "" },
          properties: [],
          requirements: "",
          prerequisites: { level: null, items: [], repeatable: false },
          uses,
          activities,
          advancement: [],
        };

    const zhLegResMatch = /(\d+)\s*[/／]\s*(?:日|天|Day)/i.exec(rawZhName || rawEnName);
    const zhLegResMax = isLegRes ? (zhLegResMatch ? Number(zhLegResMatch[1]) : 3) : 0;

    return {
      item: {
        _id: itemId,
        name: displayName,
        type: emitZhWeapon ? "weapon" : "feat",
        img: zhImg,
        system: zhSystem,
        effects: zhEffects,
        flags: {
          neptunium: {
            section,
            englishName: cleanEnName || null,
            ...(rawEnName && rawEnName !== cleanEnName ? { rawEnglishName: rawEnName } : {}),
            chineseName: cleanZhName || rawZhName || null,
          },
        },
      },
      legendaryResistanceMax: Number.isFinite(zhLegResMax) && zhLegResMax > 0 ? zhLegResMax : 0,
      usedZhDegraded: hasEnglishMonster,
    };
  }

  const semantics = extractCreatureFeatureSemantics(enEntry);
  const hasAnyAutomation = Boolean(
    semantics.attack
    || semantics.save
    || semantics.clauses.length > 0
    || Boolean(uses.max)
    || isLegRes
    || semantics.conditions.length > 0
    || section !== "trait",
  );

  const mapped = mapSemanticsToActivities(semantics, {
    canonicalSeed: itemSeed,
    activation,
    spellSlot: false,
    creature: {
      abilities,
      pb,
      spellAbility,
      section,
    },
    fallbackEffectImg: DEFAULT_FEAT_IMG,
    uses: uses.max ? uses : undefined,
    consumptionTargets,
    includeTargetOnActivity: true,
    emitUtilityFallback: hasAnyAutomation,
    locale,
  });

  const resolvedAttack = mapped.resolvedAttack;
  const activities = mapped.activities;
  const effects = mapped.effects;

  const emitWeapon = Boolean(resolvedAttack?.isWeaponItem);
  const actDamageTypes = Object.values(activities).flatMap(a =>
    (a.damage?.parts ?? []).flatMap(p => p.types ?? []),
  );
  const img = resolveMonsterFeatureDefaultIcon({
    englishName: cleanEnName || null,
    chineseName: cleanZhName || rawZhName || null,
    section,
    isWeapon: emitWeapon,
    isRanged: Boolean(resolvedAttack && resolvedAttack.attackTypeValue === "ranged" && !resolvedAttack.hasReach),
    damageTypes: actDamageTypes,
  });

  /** @type {string[]} */
  const weaponProps = [];
  if (emitWeapon && hasMagicWeapons) weaponProps.push("mgc");

  const system = emitWeapon && resolvedAttack
    ? {
        identifier: featureIdentifier,
        source: structuredClone(sourceMeta),
        description: { value: descriptionHtml, chat: "" },
        type: { value: "natural", baseItem: "" },
        properties: weaponProps,
        proficient: resolvedAttack.proficient,
        equipped: true,
        identified: true,
        quantity: 1,
        weight: { value: 0, units: "lb" },
        price: { value: 0, denomination: "gp" },
        range: {
          value: resolvedAttack.rangeShort,
          long: resolvedAttack.rangeLong,
          units: resolvedAttack.rangeUnits ?? "ft",
          reach: resolvedAttack.attackTypeValue === "melee" ? resolvedAttack.rangeShort : null,
        },
        damage: {
          base: {
            number: null,
            denomination: null,
            bonus: "",
            types: [],
            custom: { enabled: false, formula: "" },
            scaling: { mode: "", number: null, formula: "" },
          },
          versatile: {
            number: null,
            denomination: null,
            bonus: "",
            types: [],
            custom: { enabled: false, formula: "" },
            scaling: { mode: "", number: null, formula: "" },
          },
        },
        uses,
        activities,
      }
    : {
        identifier: featureIdentifier,
        source: structuredClone(sourceMeta),
        description: { value: descriptionHtml, chat: "" },
        type: { value: "monster", subtype: "" },
        properties: [],
        requirements: "",
        prerequisites: { level: null, items: [], repeatable: false },
        uses,
        activities,
        advancement: [],
      };

  const legResMatch = /(\d+)\s*\/\s*Day/i.exec(rawEnName);
  const legResMax = isLegRes ? (legResMatch ? Number(legResMatch[1]) : 3) : 0;

  return {
    item: {
      _id: itemId,
      name: displayName,
      type: emitWeapon ? "weapon" : "feat",
      img,
      system,
      effects,
      flags: {
        neptunium: {
          section,
          englishName: cleanEnName || null,
          ...(rawEnName && rawEnName !== cleanEnName ? { rawEnglishName: rawEnName } : {}),
          chineseName: cleanZhName || rawZhName || null,
        },
      },
    },
    legendaryResistanceMax: Number.isFinite(legResMax) && legResMax > 0 ? legResMax : 0,
    usedZhDegraded: false,
  };
}

/**
 * Normalize `legendaryGroup.text.<lang>.lairActions` AST blocks into discrete feature entries.
 * @param {UniLocalizedText | null | undefined} lgText
 * @returns {UniMonsterFeatureBlock[]}
 */
function extractLairActionEntries(lgText) {
  const lairBlocks = lgText?.lairActions;
  if (!Array.isArray(lairBlocks) || !lairBlocks.length) return [];
  /** @type {UniMonsterFeatureBlock[]} */
  const out = [];

  for (const node of lairBlocks) {
    if (!node || typeof node !== "object") continue;
    const obj = /** @type {Record<string, unknown>} */ (node);
    const t = typeof obj.t === "string" ? obj.t : "";
    if (t === "p") {
      if (flattenAstInline(obj.c).trim()) {
        out.push({ name: [], entries: [node] });
      }
      continue;
    }
    if (t === "list" && Array.isArray(obj.items)) {
      for (const li of obj.items) {
        if (!li || typeof li !== "object") continue;
        const liObj = /** @type {Record<string, unknown>} */ (li);
        const itemName = Array.isArray(liObj.name) ? /** @type {UniAstInline[]} */ (liObj.name) : [];
        const entries = Array.isArray(liObj.c) ? /** @type {UniAstBlock[]} */ (liObj.c) : [];
        if (itemName.length || entries.length) {
          out.push({ name: itemName, entries });
        }
      }
      continue;
    }
    if ((t === "section" || t === "block") && Array.isArray(obj.c)) {
      out.push({
        name: Array.isArray(obj.name) ? /** @type {UniAstInline[]} */ (obj.name) : [],
        entries: /** @type {UniAstBlock[]} */ (obj.c),
      });
    }
  }
  return out;
}

/**
 * Build all embedded items (traits, actions, bonus actions, reactions, legendary, mythic, lair actions,
 * and spellcasting info items) plus spell references for an NPC actor from a `MonsterShardRecord`.
 * @param {MonsterShardRecord} record
 * @param {{
 *   canonicalKey: string,
 *   nameMode: SpellDisplayNameMode,
 *   descriptionLanguage: SpellDescriptionLanguage,
 *   sourceMeta: Dnd5eSpellSource,
 *   abilities: Record<string, number>,
 *   pb: number,
 * }} context
 * @returns {{
 *   items: Dnd5eNpcEmbeddedItem[],
 *   spellReferences: MonsterSpellReference[],
 *   legendaryResistanceMax: number,
 *   warnings: ConversionNotice[],
 *   degraded: boolean,
 * }}
 */
export function buildMonsterEmbeddedItems(record, context) {
  const uni = record.uni;
  const enText = uni.text?.en ?? null;
  const zhText = uni.text?.zh ?? null;
  const hasEnglishMonster = Boolean(enText);
  const hasMagicWeapons = detectMagicWeaponsTrait(uni);
  const scData = extractSpellcastingData(uni);

  /** @type {Dnd5eNpcEmbeddedItem[]} */
  const items = [];
  /** @type {ConversionNotice[]} */
  const warnings = [];
  let legendaryResistanceMax = 0;
  const degraded = false;

  /** @type {Array<{ section: "trait" | "action" | "bonus" | "reaction" | "legendary" | "mythic" | "lair", enList?: UniMonsterFeatureBlock[], zhList?: UniMonsterFeatureBlock[] }>} */
  const sections = [
    { section: "trait", enList: enText?.trait, zhList: zhText?.trait },
    { section: "action", enList: enText?.action, zhList: zhText?.action },
    { section: "bonus", enList: enText?.bonus, zhList: zhText?.bonus },
    { section: "reaction", enList: enText?.reaction, zhList: zhText?.reaction },
    { section: "legendary", enList: enText?.legendary, zhList: zhText?.legendary },
    { section: "mythic", enList: enText?.mythic, zhList: zhText?.mythic },
    {
      section: "lair",
      enList: extractLairActionEntries(record.legendaryGroup?.text?.en),
      zhList: extractLairActionEntries(record.legendaryGroup?.text?.zh),
    },
  ];

  for (const { section, enList, zhList } of sections) {
    const pairs = pairFeatureLists(enList, zhList);
    for (let idx = 0; idx < pairs.length; idx += 1) {
      const pair = pairs[idx];
      const converted = convertSingleCreatureFeature({
        section,
        index: idx,
        enEntry: pair.en,
        zhEntry: pair.zh,
        canonicalKey: context.canonicalKey,
        nameMode: context.nameMode,
        descriptionLanguage: context.descriptionLanguage,
        sourceMeta: context.sourceMeta,
        abilities: context.abilities,
        pb: context.pb,
        spellAbility: scData.ability,
        hasMagicWeapons,
        hasEnglishMonster,
        warnings,
      });
      items.push(converted.item);
      legendaryResistanceMax = Math.max(legendaryResistanceMax, converted.legendaryResistanceMax);
    }
  }

  const scStatsList = Array.isArray(uni.stats?.spellcasting) ? uni.stats.spellcasting : [];
  const enScList = Array.isArray(enText?.spellcasting) ? enText.spellcasting : [];
  const zhScList = Array.isArray(zhText?.spellcasting) ? zhText.spellcasting : [];
  const scCount = Math.max(scStatsList.length, enScList.length, zhScList.length);

  for (let idx = 0; idx < scCount; idx += 1) {
    const scStats = scStatsList[idx] && typeof scStatsList[idx] === "object"
      ? /** @type {Record<string, unknown>} */ (scStatsList[idx])
      : null;
    const enSc = enScList[idx] ?? null;
    const zhSc = zhScList[idx] ?? null;

    const rawEnName = flattenAstInline(enSc?.name).trim();
    const rawZhName = flattenAstInline(zhSc?.name).trim();
    const scUses = parseCreatureFeatureUses(enSc?.name, false);
    const cleanScEnName = scUses.cleanName || stripRechargeTag(enSc?.name);
    const scZhUses = parseCreatureFeatureUses(zhSc?.name, false);
    const cleanScZhName = scZhUses.cleanName || stripRechargeTag(zhSc?.name);

    const enHtml = enSc || (scStats && !zhSc) ? renderSpellcastingBlockHtml(scStats, enSc, "en") : "";
    const zhHtml = zhSc ? renderSpellcastingBlockHtml(scStats, zhSc, "zh") : "";
    const requested = sourceLanguage({ en: enSc, zh: zhSc }, context.descriptionLanguage);
    const { html: descHtml, usedLanguage } = selectBilingualHtml(enHtml, zhHtml, requested);
    const displayName = formatEmbeddedItemName(cleanScEnName, cleanScZhName, context.nameMode)
      || (usedLanguage === "en" ? "Spellcasting" : "施法");

    items.push({
      _id: deterministicFoundryId(`${context.canonicalKey}|spellcasting|${idx}|${rawEnName || rawZhName}`),
      name: displayName,
      type: "feat",
      img: resolveMonsterFeatureDefaultIcon({
        englishName: cleanScEnName || null,
        chineseName: cleanScZhName || null,
        section: "spellcasting",
      }),
      system: {
        identifier: buildAsciiIdentifier(cleanScEnName),
        source: structuredClone(context.sourceMeta),
        description: { value: descHtml, chat: "" },
        type: { value: "monster", subtype: "" },
        properties: [],
        requirements: "",
        prerequisites: { level: null, items: [], repeatable: false },
        uses: { spent: 0, max: "", recovery: [] },
        activities: {},
        advancement: [],
      },
      effects: [],
      flags: {
        neptunium: {
          section: "spellcasting",
          englishName: cleanScEnName || null,
          ...(rawEnName && rawEnName !== cleanScEnName ? { rawEnglishName: rawEnName } : {}),
          chineseName: zhSc ? (cleanScZhName || rawZhName || null) : null,
        },
      },
    });
  }

  return {
    items,
    spellReferences: scData.spellReferences,
    legendaryResistanceMax,
    warnings,
    degraded,
  };
}
