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
  flattenEntryText,
  formatDisplayName,
} from "./conversion-utils.mjs";
import { resolveMonsterFeatureDefaultIcon } from "./core-icon-resolver.mjs";
import { normalizeKeyPart } from "./identity.mjs";
import { renderEntries, renderInlineText, selectBilingualHtml, stripTags } from "./text-renderer.mjs";

/** @typedef {import('../../../types/fiveetools.d.ts').Raw5etoolsLegendaryGroup} Raw5etoolsLegendaryGroup */
/** @typedef {import('../../../types/fiveetools.d.ts').Raw5etoolsMonster} Raw5etoolsMonster */
/** @typedef {import('../../../types/fiveetools.d.ts').Raw5etoolsMonsterEntry} Raw5etoolsMonsterEntry */
/** @typedef {import('../../../types/fiveetools.d.ts').Raw5etoolsMonsterSpellcasting} Raw5etoolsMonsterSpellcasting */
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
 * Strip `{@recharge ...}` tags and trailing empty parentheses from a creature feature/action title.
 * @param {unknown} rawName
 * @returns {string}
 */
export function stripRechargeTag(rawName) {
  if (typeof rawName !== "string") return "";
  return rawName
    .replace(/\{@recharge\b[^}]*\}/gi, "")
    .replace(/\(\s*\)|（\s*）/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Parse `{@recharge}` / `{@recharge N}` threshold formula (`"6"` default). Returns `""` when absent.
 * @param {unknown} rawName
 * @returns {string}
 */
export function parseRechargeFromName(rawName) {
  if (typeof rawName !== "string") return "";
  const match = /\{@recharge(?:\s+([0-9]+)(?:[-–][0-9]+)?(?:\|[^}]*)?)?\}/i.exec(rawName);
  if (!match) return "";
  return match[1] ? match[1] : "6";
}

/**
 * Parse limited uses from a creature feature title (`DocumentBuilderItemCreature._pGetDocumentData_mutUses`, `Bundle.js:114380..114490`).
 * Supports `{@recharge N}`, `(Recharges after a Short or Long Rest)`, `(N/Day|Short Rest|Long Rest[, or M/Day in Lair])`,
 * `(N Charges)`, and explicit Chinese header frequency badges (`（N/日）`, `（N/短休）`, `（N/长休）`).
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
  const original = typeof rawName === "string" ? rawName.trim() : "";
  if (!original) {
    return { cleanName: "", uses: { spent: 0, max: "", recovery: [] }, isFound: false };
  }

  const isLegRes = isLegendaryResistance || /legendary resistance/i.test(original);

  const rechargeThreshold = parseRechargeFromName(original);
  let name = stripRechargeTag(original);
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
  if (typeof rawName !== "string") return 1;
  const enMatch = /[（(][^）)]*\bcosts?\s+(\d+)\s+(?:legendary\s+)?actions?\b/i.exec(rawName);
  if (enMatch) return Math.max(1, Number(enMatch[1]));
  const zhMatch = /[（(][^）)]*(?:消耗|花费)\s*(\d+)\s*(?:点|个)?(?:传奇)?动作/.exec(rawName);
  if (zhMatch) return Math.max(1, Number(zhMatch[1]));
  return 1;
}

/**
 * Parse `{@spell Name|Source|Display}` references from a string or entry node.
 * @param {unknown} rawItem
 * @returns {Array<{ englishName: string, source: string | null }>}
 */
function extractSpellTagsFromNode(rawItem) {
  const text = flattenEntryText(rawItem);
  if (!text) return [];
  /** @type {Array<{ englishName: string, source: string | null }>} */
  const out = [];
  for (const match of text.matchAll(/\{@spell\s+([^}]+)\}/gi)) {
    const parts = match[1].split("|");
    const englishName = (parts[0] ?? "").trim();
    const source = (parts[1] ?? "").trim() || null;
    if (englishName) out.push({ englishName, source });
  }
  return out;
}

/**
 * Infer caster level from spellcasting `headerEntries` when `spellLevel` is omitted.
 * @param {Raw5etoolsMonsterSpellcasting} sc
 * @returns {number}
 */
function inferSpellcasterLevel(sc) {
  if (typeof sc.spellLevel === "number" && Number.isFinite(sc.spellLevel) && sc.spellLevel > 0) {
    return Math.trunc(sc.spellLevel);
  }
  const headerText = flattenEntryText(sc.headerEntries);
  const enMatch = /\b(\d+)(?:st|nd|rd|th)-level\s+spellcaster\b/i.exec(headerText);
  if (enMatch) return Number(enMatch[1]);
  const zhMatch = /(\d+)\s*级施法者/.exec(headerText);
  return zhMatch ? Number(zhMatch[1]) : 0;
}

/**
 * Convert nested 5etools frequency buckets cleanly to `Record<string, unknown[]> | undefined`.
 * @param {unknown} val
 * @returns {Record<string, unknown[]> | undefined}
 */
function asFrequencyMap(val) {
  if (!val || typeof val !== "object" || Array.isArray(val)) return undefined;
  return /** @type {Record<string, unknown[]>} */ (val);
}

/**
 * Extract structured spellcasting ability, caster level, standard & pact spell slots (`lower`),
 * and deferred spell references (`Bundle.js:118200` + `132900`).
 * @param {Raw5etoolsMonster | null | undefined} monster
 * @returns {{
 *   ability: string,
 *   spellLevel: number,
 *   slots: Record<string, { value: number, max?: number, level?: number, override?: number | null }>,
 *   spellReferences: MonsterSpellReference[],
 *   spellcastingCount: number,
 * }}
 */
export function extractSpellcastingData(monster) {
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

  if (!monster || !Array.isArray(monster.spellcasting) || monster.spellcasting.length === 0) {
    return {
      ability: "",
      spellLevel: 0,
      slots,
      spellReferences: [],
      spellcastingCount: 0,
    };
  }

  let ability = "";
  let spellLevel = 0;
  /** @type {Map<string, MonsterSpellReference>} */
  const dedupedRefs = new Map();

  /** @param {MonsterSpellReference} ref */
  const recordSpellRef = ref => {
    const key = `${normalizeKeyPart(ref.englishName)}|${ref.method}`;
    const existing = dedupedRefs.get(key);
    if (!existing) {
      dedupedRefs.set(key, ref);
      return;
    }
    if (Number(ref.usesMax || 0) > Number(existing.usesMax || 0)) {
      dedupedRefs.set(key, ref);
    }
  };

  for (const sc of monster.spellcasting) {
    if (!sc || typeof sc !== "object") continue;
    if (!ability && typeof sc.ability === "string") {
      ability = ABILITY_CODE_MAP[sc.ability.trim().toLowerCase()] ?? "";
    }
    spellLevel = Math.max(spellLevel, inferSpellcasterLevel(sc));

    if (Array.isArray(sc.will)) {
      for (const rawSpell of sc.will) {
        for (const tag of extractSpellTagsFromNode(rawSpell)) {
          recordSpellRef({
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
        for (const tag of extractSpellTagsFromNode(rawSpell)) {
          recordSpellRef({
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
          for (const tag of extractSpellTagsFromNode(rawSpell)) {
            recordSpellRef({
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
    ingestFrequencyBucket(asFrequencyMap(sc.weekly), "", "week");
    ingestFrequencyBucket(asFrequencyMap(sc.yearly), "", "year");

    if (sc.spells && typeof sc.spells === "object") {
      for (const lvlKey of SLOT_ORDER) {
        const tier = sc.spells[lvlKey];
        if (!tier || typeof tier !== "object") continue;

        // Pact Magic ("lower" indicates warlock-style shared slot cap at this level)
        if (lvlKey !== "0" && typeof tier.slots === "number" && tier.slots > 0) {
          if (typeof tier.lower === "number" || /pact magic/i.test(sc.name ?? "")) {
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
            for (const tag of extractSpellTagsFromNode(rawSpell)) {
              recordSpellRef({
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
    spellcastingCount: monster.spellcasting.length,
  };
}

/**
 * Render a 5etools `spellcasting` block to clean HTML.
 * @param {Raw5etoolsMonsterSpellcasting} sc
 * @param {"en" | "zh"} lang
 * @returns {string}
 */
function renderSpellcastingBlockHtml(sc, lang) {
  /** @type {string[]} */
  const parts = [];
  if (Array.isArray(sc.headerEntries) && sc.headerEntries.length > 0) {
    parts.push(renderEntries(sc.headerEntries, { headingLevel: 4, lang }));
  }

  /** @param {unknown[]} list */
  const joinSpellList = list => list.map(item => renderInlineText(flattenEntryText(item), { lang })).filter(Boolean).join(", ");

  const labels = lang === "zh"
    ? { will: "随意：", ritual: "仅仪式：", daily: "/日：", rest: "/休息：", weekly: "/周：", yearly: "/年：", cantrip: "戏法（随意）：", levelSuffix: "环", slotsUnit: "法术位" }
    : { will: "At will:", ritual: "Rituals:", daily: "/day:", rest: "/rest:", weekly: "/week:", yearly: "/year:", cantrip: "Cantrips (at will):", levelSuffix: "th level", slotsUnit: "slots" };

  /** @type {string[]} */
  const listItems = [];
  if (Array.isArray(sc.will) && sc.will.length > 0) {
    listItems.push(`<li><strong>${labels.will}</strong> ${joinSpellList(sc.will)}</li>`);
  }
  if (Array.isArray(sc.ritual) && sc.ritual.length > 0) {
    listItems.push(`<li><strong>${labels.ritual}</strong> ${joinSpellList(sc.ritual)}</li>`);
  }

  for (const [bucket, suffix] of [
    [sc.daily, labels.daily],
    [sc.rest, labels.rest],
    [sc.weekly, labels.weekly],
    [sc.yearly, labels.yearly],
  ]) {
    const mapObj = asFrequencyMap(bucket);
    if (!mapObj) continue;
    for (const [k, vals] of Object.entries(mapObj)) {
      if (!Array.isArray(vals) || !vals.length) continue;
      const cnt = k.replace(/e$/i, "");
      listItems.push(`<li><strong>${cnt}${suffix}</strong> ${joinSpellList(vals)}</li>`);
    }
  }

  if (sc.spells && typeof sc.spells === "object") {
    for (const lvlKey of SLOT_ORDER) {
      const slotEntry = sc.spells[lvlKey];
      if (!slotEntry || !Array.isArray(slotEntry.spells) || !slotEntry.spells.length) continue;
      if (lvlKey === "0") {
        listItems.push(`<li><strong>${labels.cantrip}</strong> ${joinSpellList(slotEntry.spells)}</li>`);
      } else {
        const slotsText = typeof slotEntry.slots === "number" ? `（${slotEntry.slots}${labels.slotsUnit}）` : "";
        listItems.push(`<li><strong>${lvlKey}${labels.levelSuffix}${slotsText}${lang === "zh" ? "：" : ":"}</strong> ${joinSpellList(slotEntry.spells)}</li>`);
      }
    }
  }

  if (listItems.length > 0) parts.push(`<ul>${listItems.join("")}</ul>`);
  if (Array.isArray(sc.footerEntries) && sc.footerEntries.length > 0) {
    parts.push(renderEntries(sc.footerEntries, { headingLevel: 4, lang }));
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
  return formatDisplayName({ englishName: enName || null, chineseName: zhName || null, nameMode }) || "Feature";
}

/**
 * Pair English and Chinese monster entry lists deterministically by normalized `ENG_name` (`monster-actions.mjs` pairing).
 * @template {{ name?: string, ENG_name?: string }} T
 * @param {T[] | undefined} enList
 * @param {T[] | undefined} zhList
 * @returns {Array<{ en: T | null, zh: T | null }>}
 */
function pairFeatureLists(enList, zhList) {
  const enArr = Array.isArray(enList) ? enList.filter(item => item && typeof item === "object") : [];
  const zhArr = Array.isArray(zhList) ? zhList.filter(item => item && typeof item === "object") : [];

  if (!enArr.length) return zhArr.map(zh => ({ en: null, zh }));
  if (!zhArr.length) return enArr.map(en => ({ en, zh: null }));

  /** @type {Map<string, number[]>} */
  const zhQueues = new Map();
  for (let i = 0; i < zhArr.length; i += 1) {
    const rawKey = zhArr[i].ENG_name ?? zhArr[i].name ?? "";
    const norm = normalizeKeyPart(stripRechargeTag(rawKey));
    if (!norm) continue;
    const q = zhQueues.get(norm);
    if (q) q.push(i);
    else zhQueues.set(norm, [i]);
  }

  /** @type {Array<{ en: T, zh: T | null }>} */
  const prelim = [];
  /** @type {number[]} */
  const unmatchedEn = [];
  const matchedZh = new Set();

  for (let i = 0; i < enArr.length; i += 1) {
    const enItem = enArr[i];
    const norm = normalizeKeyPart(stripRechargeTag(enItem.name ?? ""));
    const q = norm ? zhQueues.get(norm) : undefined;
    const zhIdx = q && q.length > 0 ? q.shift() : undefined;
    if (zhIdx !== undefined) {
      matchedZh.add(zhIdx);
      prelim.push({ en: enItem, zh: zhArr[zhIdx] });
    } else {
      unmatchedEn.push(i);
      prelim.push({ en: enItem, zh: null });
    }
  }

  /** @type {number[]} */
  const unmatchedZh = [];
  for (let i = 0; i < zhArr.length; i += 1) {
    if (!matchedZh.has(i)) unmatchedZh.push(i);
  }

  if (unmatchedEn.length > 0 && unmatchedEn.length === unmatchedZh.length) {
    for (let i = 0; i < unmatchedEn.length; i += 1) {
      prelim[unmatchedEn[i]].zh = zhArr[unmatchedZh[i]];
    }
  }

  /** @type {Array<{ en: T | null, zh: T | null }>} */
  const out = [...prelim];
  if (unmatchedEn.length !== unmatchedZh.length) {
    for (const zi of unmatchedZh) out.push({ en: null, zh: zhArr[zi] });
  }
  return out;
}

/**
 * Determine if the creature possesses the `Magic Weapons` or `Angelic Weapons` trait (`Bundle.js:117840`).
 * @param {Raw5etoolsMonster | null | undefined} monster
 * @returns {boolean}
 */
function detectMagicWeaponsTrait(monster) {
  if (!monster || !Array.isArray(monster.trait)) return false;
  return monster.trait.some(t => {
    if (typeof t?.name !== "string") return false;
    const trimmed = t.name.trim();
    return /\b(?:Magic|Angelic) Weapons\b/i.test(trimmed)
      || /^(?:魔法武器|天使武器|魔化武器)(?:$|[\s（(与和])/.test(trimmed);
  });
}

/**
 * Convert a single creature trait/action/bonus/reaction/legendary/mythic/lair entry to a Foundry `weapon` or `feat` Item.
 * @param {{
 *   section: "trait" | "action" | "bonus" | "reaction" | "legendary" | "mythic" | "lair",
 *   index: number,
 *   enEntry: Raw5etoolsMonsterEntry | null,
 *   zhEntry: Raw5etoolsMonsterEntry | null,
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
  const fallbackZhEngName = !enEntry && typeof zhEntry?.ENG_name === "string" ? zhEntry.ENG_name.trim() : "";
  const rawEnName = typeof enEntry?.name === "string" ? enEntry.name.trim() : fallbackZhEngName;
  const rawZhName = typeof zhEntry?.name === "string" ? zhEntry.name.trim() : "";

  const isLegRes = /^legendary resistance/i.test(rawEnName) || rawZhName.startsWith("传奇抗性");
  const enUses = parseCreatureFeatureUses(rawEnName, isLegRes);
  const zhUses = parseCreatureFeatureUses(rawZhName, isLegRes);
  const usesInfo = enUses.isFound ? enUses : zhUses;
  const uses = usesInfo.uses;

  const cleanEnName = stripTags(enUses.cleanName || stripRechargeTag(rawEnName)).trim();
  const cleanZhName = stripTags(zhUses.cleanName || stripRechargeTag(rawZhName)).trim();
  const featureIdentifier = buildAsciiIdentifier(cleanEnName);
  const displayName = formatEmbeddedItemName(cleanEnName, cleanZhName, nameMode);

  const enHtml = enEntry?.entries ? renderEntries(enEntry.entries, { headingLevel: 4, lang: "en" }) : "";
  const zhHtml = zhEntry?.entries ? renderEntries(zhEntry.entries, { headingLevel: 4, lang: "zh" }) : "";
  const { html: descriptionHtml } = selectBilingualHtml(enHtml, zhHtml, descriptionLanguage);

  const itemSeed = `${canonicalKey}|${section}|${index}|${cleanEnName || cleanZhName}`;
  const itemId = deterministicFoundryId(itemSeed);

  const legCost = section === "legendary" || section === "mythic"
    ? Math.max(parseLegendaryCost(rawEnName), parseLegendaryCost(rawZhName))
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
    const firstStr = enEntry?.entries?.[0] ?? zhEntry?.entries?.[0];
    if (typeof firstStr === "string") {
      const trimmedFirst = firstStr.trim();
      if (enEntry ? /^(?:If |When )/i.test(trimmedFirst) : /^(?:如果|若(?!干)|当)/.test(trimmedFirst)) {
        activation.condition = stripTags(trimmedFirst);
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
    // On paired bilingual monsters where a Chinese extra row has no English match, keep safe utility fallback;
    // on pure `zh-only` monsters (`!hasEnglishMonster`), conservatively extract explicit 5etools tags & Chinese clauses.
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
      locale: resolveAutomationLocale(nameMode),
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
    locale: resolveAutomationLocale(nameMode),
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
 * Normalize `legendaryGroup.lairActions` into discrete feature entries so lair actions appear as usable items.
 * @param {Raw5etoolsLegendaryGroup | null | undefined} lg
 * @param {"en" | "zh"} lang
 * @returns {Raw5etoolsMonsterEntry[]}
 */
function extractLairActionEntries(lg, lang) {
  if (!lg || !Array.isArray(lg.lairActions) || !lg.lairActions.length) return [];
  /** @type {Raw5etoolsMonsterEntry[]} */
  const out = [];
  const defaultTitle = lang === "zh" ? "巢穴动作" : "Lair Actions";

  for (const node of lg.lairActions) {
    if (typeof node === "string" && node.trim()) {
      out.push({ name: defaultTitle, entries: [node.trim()] });
      continue;
    }
    if (!node || typeof node !== "object") continue;
    const obj = /** @type {Record<string, unknown>} */ (node);
    if (obj.type === "list" && Array.isArray(obj.items)) {
      for (let i = 0; i < obj.items.length; i += 1) {
        const it = obj.items[i];
        if (typeof it === "string" && it.trim()) {
          out.push({ name: `${defaultTitle} ${i + 1}`, entries: [it.trim()] });
        } else if (it && typeof it === "object") {
          const itemObj = /** @type {Record<string, unknown>} */ (it);
          const itemName = typeof itemObj.name === "string" && itemObj.name.trim()
            ? itemObj.name.trim()
            : `${defaultTitle} ${i + 1}`;
          const entries = Array.isArray(itemObj.entries)
            ? itemObj.entries
            : (typeof itemObj.entry === "string" ? [itemObj.entry] : [it]);
          out.push({ name: itemName, entries });
        }
      }
      continue;
    }
    if (typeof obj.name === "string" && Array.isArray(obj.entries)) {
      out.push({ name: obj.name, entries: obj.entries });
    }
  }
  return out;
}

/**
 * Build all embedded items (traits, actions, bonus actions, reactions, legendary, mythic, lair actions,
 * and spellcasting info items) plus spell references for an NPC actor.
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
  const en = record.english;
  const zh = record.chinese;
  const hasEnglishMonster = Boolean(en);
  const hasMagicWeapons = detectMagicWeaponsTrait(en ?? zh);
  const scData = extractSpellcastingData(en ?? zh);

  /** @type {Dnd5eNpcEmbeddedItem[]} */
  const items = [];
  /** @type {ConversionNotice[]} */
  const warnings = [];
  let legendaryResistanceMax = 0;
  const degraded = false;

  /** @type {Array<{ section: "trait" | "action" | "bonus" | "reaction" | "legendary" | "mythic" | "lair", enList?: Raw5etoolsMonsterEntry[], zhList?: Raw5etoolsMonsterEntry[] }>} */
  const sections = [
    { section: "trait", enList: en?.trait, zhList: zh?.trait },
    { section: "action", enList: en?.action, zhList: zh?.action },
    { section: "bonus", enList: en?.bonus, zhList: zh?.bonus },
    { section: "reaction", enList: en?.reaction, zhList: zh?.reaction },
    { section: "legendary", enList: en?.legendary, zhList: zh?.legendary },
    { section: "mythic", enList: en?.mythic, zhList: zh?.mythic },
    {
      section: "lair",
      enList: extractLairActionEntries(record.legendaryGroup?.english, "en"),
      zhList: extractLairActionEntries(record.legendaryGroup?.chinese, "zh"),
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

  const scPairs = pairFeatureLists(en?.spellcasting, zh?.spellcasting);
  for (let idx = 0; idx < scPairs.length; idx += 1) {
    const pair = scPairs[idx];
    const enSc = pair.en;
    const zhSc = pair.zh;
    const fallbackScEngName = !enSc && typeof zhSc?.ENG_name === "string" ? zhSc.ENG_name.trim() : "";
    const hasEnScName = Boolean(enSc || fallbackScEngName);
    const rawEnName = typeof enSc?.name === "string" ? enSc.name.trim() : (fallbackScEngName || "Spellcasting");
    const rawZhName = typeof zhSc?.name === "string" ? zhSc.name.trim() : "施法";
    const scUses = parseCreatureFeatureUses(rawEnName, false);
    const cleanScEnName = scUses.cleanName || stripRechargeTag(rawEnName);
    const scZhUses = parseCreatureFeatureUses(rawZhName, false);
    const cleanScZhName = scZhUses.cleanName || stripRechargeTag(rawZhName);
    const displayName = formatEmbeddedItemName(hasEnScName ? cleanScEnName : "", zhSc ? cleanScZhName : "", context.nameMode);
    const enHtml = enSc ? renderSpellcastingBlockHtml(enSc, "en") : "";
    const zhHtml = zhSc ? renderSpellcastingBlockHtml(zhSc, "zh") : "";
    const { html: descHtml } = selectBilingualHtml(enHtml, zhHtml, context.descriptionLanguage);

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
        identifier: hasEnScName ? buildAsciiIdentifier(cleanScEnName) : "",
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
          englishName: hasEnScName ? (cleanScEnName || null) : null,
          ...(hasEnScName && rawEnName && rawEnName !== cleanScEnName ? { rawEnglishName: rawEnName } : {}),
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
