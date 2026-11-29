// @ts-check

import { normalizeKeyPart } from "./identity.mjs";
import {
  ABILITY_CODE_MAP,
  DAMAGE_TYPES,
  STANDARD_DND5E_CONDITIONS,
  createBaseActivity,
  deterministicFoundryId,
  parseDiceFormula,
} from "./spell-activities.mjs";
import { formatSpellDisplayName } from "./spell-converter.mjs";
import { renderEntries, renderInlineText, selectBilingualHtml } from "./text-renderer.mjs";

/** @typedef {import('../../../types/fiveetools.d.ts').Raw5etoolsMonster} Raw5etoolsMonster */
/** @typedef {import('../../../types/fiveetools.d.ts').Raw5etoolsMonsterEntry} Raw5etoolsMonsterEntry */
/** @typedef {import('../../../types/fiveetools.d.ts').Raw5etoolsMonsterSpellcasting} Raw5etoolsMonsterSpellcasting */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eActiveEffectData} Dnd5eActiveEffectData */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eActivity} Dnd5eActivity */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eDamagePart} Dnd5eDamagePart */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eNpcEmbeddedItem} Dnd5eNpcEmbeddedItem */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eSpellSource} Dnd5eSpellSource */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').MonsterSpellReference} MonsterSpellReference */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellDescriptionLanguage} SpellDescriptionLanguage */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellDisplayNameMode} SpellDisplayNameMode */
/** @typedef {import('../../../types/snapshot.d.ts').MonsterShardRecord} MonsterShardRecord */

const DEFAULT_FEAT_IMG = "systems/dnd5e/icons/svg/items/feature.svg";
const DEFAULT_WEAPON_IMG = "icons/skills/melee/strike-sword-slashing-red.webp";
const DEFAULT_RANGED_IMG = "icons/weapons/bows/shortbow-recurve-brown.webp";

const DAMAGE_TYPE_LOOKAHEAD_RE = new RegExp(`^[^\\n.!?{]{0,45}\\b(${DAMAGE_TYPES.join("|")})\\b`, "i");
const AOE_TEMPLATE_RE = /(\d+)[-\s]+foot[-\s]+(cone|cube|line|sphere|radius|emanation)\b/i;

const SLOT_ORDER = ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9"];

/**
 * Strip 5etools `{@recharge ...}` tags and empty parens from a feature/action title.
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
 * Parse `{@recharge}` / `{@recharge N}` threshold formula (default `"6"`). Returns `""` when absent.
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
 * Parse explicit parenthetical usage limit from an action/trait title (e.g. `(3/Day)`, `（1/短休）`).
 * Accepts both ASCII `()` and fullwidth `（）` explicit headers; never reads Chinese prose.
 * @param {unknown} rawName
 * @returns {{ max: string, period: "lr" | "sr" | "" } | null}
 */
export function parseUsesFromName(rawName) {
  if (typeof rawName !== "string" || !rawName.trim()) return null;

  const enMatch = /[（(]\s*(\d+)\s*\/\s*(day|long\s+rest|short\s+or\s+long\s+rest|short\s+rest)\s*[)）]/i.exec(rawName);
  if (enMatch) {
    const unit = enMatch[2].toLowerCase();
    const period = unit.includes("short") ? "sr" : "lr";
    return { max: enMatch[1], period };
  }

  const zhMatch = /[（(]\s*(\d+)\s*\/\s*(日|天|长休|短或长休|短休)\s*[)）]/.exec(rawName);
  if (zhMatch) {
    const unit = zhMatch[2];
    const period = unit.includes("短") ? "sr" : "lr";
    return { max: zhMatch[1], period };
  }

  return null;
}

/**
 * Parse legendary action cost from `(Costs 2 Actions)` / `（消耗2动作）` (defaults to 1).
 * @param {unknown} rawName
 * @returns {number}
 */
function parseLegendaryCost(rawName) {
  if (typeof rawName !== "string") return 1;
  const enMatch = /[（(]\s*costs?\s+(\d+)\s+(?:legendary\s+)?actions?\s*[)）]/i.exec(rawName);
  if (enMatch) {
    return Math.max(1, Number(enMatch[1]));
  }
  const zhMatch = /[（(]\s*消耗\s*(\d+)\s*(?:点|个)?(?:传奇)?动作\s*[)）]/.exec(rawName);
  if (zhMatch) {
    return Math.max(1, Number(zhMatch[1]));
  }
  return 1;
}

/**
 * Check whether an entry represents Legendary Resistance.
 * @param {string} enName
 * @param {string} zhName
 * @returns {boolean}
 */
function isLegendaryResistanceEntry(enName, zhName) {
  const cleanEn = enName.toLowerCase();
  if (cleanEn.startsWith("legendary resistance")) return true;
  if (zhName.startsWith("传奇抗性")) return true;
  return false;
}

/**
 * Flatten structured string content from a 5etools entry/list for rule extraction.
 * @param {unknown} node
 * @returns {string}
 */
function flattenEntryText(node) {
  if (typeof node === "string") return node;
  if (Array.isArray(node)) {
    return node.map(item => flattenEntryText(item)).filter(Boolean).join("\n");
  }
  if (!node || typeof node !== "object") return "";
  const obj = /** @type {Record<string, unknown>} */ (node);
  /** @type {string[]} */
  const chunks = [];
  if (typeof obj.entry === "string") chunks.push(obj.entry);
  else if (obj.entry) chunks.push(flattenEntryText(obj.entry));
  if (Array.isArray(obj.entries)) chunks.push(flattenEntryText(obj.entries));
  if (Array.isArray(obj.headerEntries)) chunks.push(flattenEntryText(obj.headerEntries));
  if (Array.isArray(obj.footerEntries)) chunks.push(flattenEntryText(obj.footerEntries));
  if (Array.isArray(obj.items)) chunks.push(flattenEntryText(obj.items));
  return chunks.filter(Boolean).join("\n");
}

/**
 * Extract all `{@damage ...}` parts (with adjacent English damage types) from a text slice.
 * @param {string} text
 * @returns {Dnd5eDamagePart[]}
 */
function extractDamagePartsFromText(text) {
  /** @type {Dnd5eDamagePart[]} */
  const parts = [];
  if (!text) return parts;

  const re = /\{@damage\s+([^}|]+)(?:\|[^}]*)?\}/gi;
  let match;
  while ((match = re.exec(text)) !== null) {
    const formula = match[1].trim();
    if (!formula) continue;
    const lookahead = text.slice(match.index + match[0].length, match.index + match[0].length + 60);
    const cleanedAfter = lookahead.replace(/^[\s)）]+/, "");
    const typeMatch = DAMAGE_TYPE_LOOKAHEAD_RE.exec(cleanedAfter);
    const damageType = typeMatch ? typeMatch[1].toLowerCase() : "";
    parts.push(parseDiceFormula(formula, damageType ? [damageType] : []));
  }
  return parts;
}

/**
 * Extract first structured attack block (`{@atk}` / `{@atkr}` + `{@hit N}`) from text.
 * @param {string} text
 * @returns {{
 *   hitBonus: string,
 *   attackMode: "melee" | "ranged",
 *   classification: "weapon" | "spell",
 *   reach: number | null,
 *   rangeShort: number | null,
 *   rangeLong: number | null,
 *   hitIndex: number,
 * } | null}
 */
function parseStructuredAttack(text) {
  const atkMatch = /\{@(atk|atkr)\s+([^}]+)\}/i.exec(text);
  const hitMatch = /\{@hit\s+([+-]?\d+)(?:\|[^}]*)?\}/i.exec(text);
  if (!atkMatch || !hitMatch) return null;

  const codes = atkMatch[2]
    .split(",")
    .map(part => part.trim().toLowerCase())
    .filter(Boolean);
  const hasMelee = codes.some(code => code.startsWith("m"));
  const hasRanged = codes.some(code => code.startsWith("r"));
  const attackMode = hasMelee ? "melee" : (hasRanged ? "ranged" : "melee");
  const classification = codes.some(code => code.endsWith("s")) ? "spell" : "weapon";

  const reachMatch = /\breach\s+(\d+)\s*ft\.?/i.exec(text);
  const rangeMatch = /\brange\s+(\d+)(?:\/(\d+))?\s*ft\.?/i.exec(text);
  const hitStart = text.indexOf("{@h}");
  const homStart = text.indexOf("{@hom}");
  const hitIndex = hitStart !== -1 ? hitStart : (homStart !== -1 ? homStart : hitMatch.index);

  return {
    hitBonus: hitMatch[1].replace(/^\+/, ""),
    attackMode,
    classification,
    reach: reachMatch ? Number(reachMatch[1]) : null,
    rangeShort: rangeMatch ? Number(rangeMatch[1]) : null,
    rangeLong: rangeMatch?.[2] ? Number(rangeMatch[2]) : null,
    hitIndex,
  };
}

/**
 * Extract first structured saving throw from text (2024 `@actSave` + `@dc`, or 2014 English `DC {@dc N} Ability saving throw`).
 * @param {string} text
 * @param {boolean} allowEnglishProse
 * @returns {{
 *   ability: string,
 *   dc: string,
 *   onSave: "half" | "none",
 *   index: number,
 *   template: { type: string, size: string, width: string } | null,
 * } | null}
 */
function parseStructuredSave(text, allowEnglishProse) {
  let ability = "";
  let dc = "";
  let index = -1;

  const tagMatch = /\{@actSave\s+([a-z]+)\}[\s\S]{0,40}?\{@dc\s+(\d+)(?:\|[^}]*)?\}/i.exec(text);
  if (tagMatch) {
    ability = ABILITY_CODE_MAP[tagMatch[1].toLowerCase()] ?? "";
    dc = tagMatch[2];
    index = tagMatch.index;
  } else if (allowEnglishProse) {
    const en2014 = /\{@dc\s+(\d+)(?:\|[^}]*)?\}\s*(Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma)\s+saving\s+throw/i.exec(text);
    const en2014Alt = /(Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma)\s+saving\s+throw\s*[（(]?\s*\{@dc\s+(\d+)(?:\|[^}]*)?\}\s*[)）]?/i.exec(text);
    if (en2014) {
      dc = en2014[1];
      ability = ABILITY_CODE_MAP[en2014[2].toLowerCase()] ?? "";
      index = en2014.index;
    } else if (en2014Alt) {
      ability = ABILITY_CODE_MAP[en2014Alt[1].toLowerCase()] ?? "";
      dc = en2014Alt[2];
      index = en2014Alt.index;
    }
  }

  if (!dc) return null;

  const tail = text.slice(index);
  let onSave = /** @type {"half" | "none"} */ ("none");
  if (/\{@actSaveSuccess\}\s*half\b/i.test(tail)) {
    onSave = "half";
  } else if (allowEnglishProse && /\bhalf\s+(?:as\s+much\s+)?damage\b/i.test(tail)) {
    onSave = "half";
  }

  let template = null;
  if (allowEnglishProse) {
    const aoeMatch = AOE_TEMPLATE_RE.exec(text);
    if (aoeMatch) {
      const rawShape = aoeMatch[2].toLowerCase();
      const shape = rawShape === "emanation" ? "radius" : rawShape;
      template = {
        type: shape,
        size: aoeMatch[1],
        width: shape === "line" ? "5" : "",
      };
    }
  }

  return { ability, dc, onSave, index, template };
}

/**
 * Extract canonical condition statuses referenced via `{@condition ...}` tags.
 * @param {string} text
 * @returns {string[]}
 */
function extractStandardConditions(text) {
  /** @type {Set<string>} */
  const found = new Set();
  const re = /\{@condition\s+([^|}]+)(?:\|[^}]*)?\}/gi;
  let match;
  while ((match = re.exec(text)) !== null) {
    const candidate = match[1].trim().toLowerCase();
    if (STANDARD_DND5E_CONDITIONS.has(candidate)) {
      found.add(candidate);
    }
  }
  return [...found];
}

/**
 * Build simple ActiveEffect objects for standard conditions inflicted by an NPC ability.
 * @param {string[]} conditions
 * @param {string} seedPrefix
 * @returns {Dnd5eActiveEffectData[]}
 */
function buildConditionEffects(conditions, seedPrefix) {
  return conditions.map(cond => ({
    _id: deterministicFoundryId(`${seedPrefix}|cond|${cond}`),
    name: cond.charAt(0).toUpperCase() + cond.slice(1),
    img: `systems/dnd5e/icons/svg/statuses/${cond}.svg`,
    type: "base",
    origin: null,
    transfer: false,
    disabled: false,
    sort: 0,
    duration: {
      startTime: null,
      seconds: null,
      combat: null,
      rounds: null,
      turns: null,
      startRound: null,
      startTurn: null,
    },
    description: "",
    tint: "#ffffff",
    statuses: [cond],
    changes: [],
    flags: {},
  }));
}

/**
 * Narrow an untyped 5etools frequency map (`daily`, `rest`, `weekly`, `yearly`) cleanly.
 * @param {unknown} raw
 * @returns {Record<string, unknown[]> | undefined}
 */
function asFrequencyMap(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  return /** @type {Record<string, unknown[]>} */ (raw);
}

/**
 * Convert one `Raw5etoolsMonsterSpellcasting` block into readable HTML entries.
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

  const labels = lang === "zh"
    ? {
        will: "随意：",
        ritual: "仪式：",
        cantrip: "戏法（随意）：",
        levelSuffix: " 环",
        slotsUnit: " 个法术位",
        dailyPrefix: "每昼 ",
        dailySuffix: " 次",
        restPrefix: "每次休息 ",
        weeklyPrefix: "每周 ",
        yearlyPrefix: "每年 ",
        eachSuffix: "（每项）",
      }
    : {
        will: "At Will:",
        ritual: "Ritual:",
        cantrip: "Cantrips (at will):",
        levelSuffix: " Level",
        slotsUnit: " slots",
        dailyPrefix: "",
        dailySuffix: "/day",
        restPrefix: "",
        weeklyPrefix: "",
        yearlyPrefix: "",
        eachSuffix: " each",
      };

  /** @param {unknown[]} list */
  const joinSpellList = list => list
    .map(item => (typeof item === "string" ? renderInlineText(item, { lang }) : renderEntries(item, { lang })))
    .filter(Boolean)
    .join("、");

  /** @type {string[]} */
  const listItems = [];

  if (Array.isArray(sc.will) && sc.will.length > 0) {
    listItems.push(`<li><strong>${labels.will}</strong> ${joinSpellList(sc.will)}</li>`);
  }
  if (Array.isArray(sc.ritual) && sc.ritual.length > 0) {
    listItems.push(`<li><strong>${labels.ritual}</strong> ${joinSpellList(sc.ritual)}</li>`);
  }

  /**
   * @param {Record<string, unknown[]> | undefined} freqMap
   * @param {string} prefix
   * @param {string} suffix
   */
  const pushFrequencyMap = (freqMap, prefix, suffix) => {
    if (!freqMap || typeof freqMap !== "object") return;
    for (const [freqKey, spells] of Object.entries(freqMap)) {
      if (!Array.isArray(spells) || spells.length === 0) continue;
      const isEach = freqKey.endsWith("e");
      const count = freqKey.replace(/e$/i, "");
      const heading = `${prefix}${count}${suffix}${isEach ? labels.eachSuffix : ""}${lang === "zh" ? "：" : ":"}`;
      listItems.push(`<li><strong>${heading}</strong> ${joinSpellList(spells)}</li>`);
    }
  };

  pushFrequencyMap(asFrequencyMap(sc.daily), labels.dailyPrefix, labels.dailySuffix);
  pushFrequencyMap(asFrequencyMap(sc.rest), labels.restPrefix, lang === "zh" ? " 次/休息" : "/rest");
  pushFrequencyMap(asFrequencyMap(sc.weekly), labels.weeklyPrefix, lang === "zh" ? " 次/周" : "/week");
  pushFrequencyMap(asFrequencyMap(sc.yearly), labels.yearlyPrefix, lang === "zh" ? " 次/年" : "/year");

  if (sc.spells && typeof sc.spells === "object") {
    for (const lvlKey of SLOT_ORDER) {
      const slotEntry = sc.spells[lvlKey];
      if (!slotEntry || typeof slotEntry !== "object" || !Array.isArray(slotEntry.spells) || slotEntry.spells.length === 0) {
        continue;
      }
      if (lvlKey === "0") {
        listItems.push(`<li><strong>${labels.cantrip}</strong> ${joinSpellList(slotEntry.spells)}</li>`);
      } else {
        const slotsText = typeof slotEntry.slots === "number" ? `（${slotEntry.slots}${labels.slotsUnit}）` : "";
        listItems.push(`<li><strong>${lvlKey}${labels.levelSuffix}${slotsText}${lang === "zh" ? "：" : ":"}</strong> ${joinSpellList(slotEntry.spells)}</li>`);
      }
    }
  }

  if (listItems.length > 0) {
    parts.push(`<ul>${listItems.join("")}</ul>`);
  }
  if (Array.isArray(sc.footerEntries) && sc.footerEntries.length > 0) {
    parts.push(renderEntries(sc.footerEntries, { headingLevel: 4, lang }));
  }
  return parts.join("");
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
  const re = /\{@spell\s+([^}]+)\}/gi;
  let match;
  while ((match = re.exec(text)) !== null) {
    const parts = match[1].split("|");
    const englishName = (parts[0] ?? "").trim();
    const source = (parts[1] ?? "").trim() || null;
    if (englishName) {
      out.push({ englishName, source });
    }
  }
  return out;
}

/**
 * Infer caster level from spellcasting `headerEntries` when `spellLevel` is omitted (`"18th-level spellcaster"`).
 * @param {Raw5etoolsMonsterSpellcasting} sc
 * @returns {number}
 */
function inferSpellcasterLevel(sc) {
  if (typeof sc.spellLevel === "number" && Number.isFinite(sc.spellLevel) && sc.spellLevel > 0) {
    return Math.trunc(sc.spellLevel);
  }
  const headerText = flattenEntryText(sc.headerEntries);
  const enMatch = /\b(\d+)(?:st|nd|rd|th)-level\s+spellcaster\b/i.exec(headerText);
  if (enMatch) {
    return Number(enMatch[1]);
  }
  return 0;
}

/**
 * Extract structured spellcasting ability, caster level, spell slots, and deferred spell references.
 * @param {Raw5etoolsMonster | null | undefined} monster
 * @returns {{
 *   ability: string,
 *   spellLevel: number,
 *   slots: Record<string, { value: number, max?: number, override?: number | null }>,
 *   spellReferences: MonsterSpellReference[],
 *   spellcastingCount: number,
 * }}
 */
export function extractSpellcastingData(monster) {
  /** @type {Record<string, { value: number, max?: number, override?: number | null }>} */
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
    pact: { value: 0 },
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

  /**
   * @param {MonsterSpellReference} ref
   */
  const recordSpellRef = ref => {
    const key = `${normalizeKeyPart(ref.englishName)}|${ref.method}`;
    const existing = dedupedRefs.get(key);
    if (!existing) {
      dedupedRefs.set(key, ref);
      return;
    }
    const existingUses = Number(existing.usesMax || 0);
    const nextUses = Number(ref.usesMax || 0);
    if (nextUses > existingUses) {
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
            frequencyLabel: "At Will",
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
            frequencyLabel: "Ritual",
          });
        }
      }
    }

    /**
     * @param {Record<string, unknown[]> | undefined} mapObj
     * @param {string} recoveryPeriod
     * @param {string} unitSuffix
     */
    const ingestFrequencyBucket = (mapObj, recoveryPeriod, unitSuffix) => {
      if (!mapObj || typeof mapObj !== "object") return;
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
              frequencyLabel: `${usesMax}${unitSuffix}`,
            });
          }
        }
      }
    };

    ingestFrequencyBucket(asFrequencyMap(sc.daily), "lr", "/day");
    ingestFrequencyBucket(asFrequencyMap(sc.rest), "sr", "/rest");
    ingestFrequencyBucket(asFrequencyMap(sc.weekly), "", "/week");
    ingestFrequencyBucket(asFrequencyMap(sc.yearly), "", "/year");

    if (sc.spells && typeof sc.spells === "object") {
      for (const lvlKey of SLOT_ORDER) {
        const tier = sc.spells[lvlKey];
        if (!tier || typeof tier !== "object") continue;
        if (lvlKey !== "0" && typeof tier.slots === "number" && tier.slots > 0) {
          const slotProp = `spell${lvlKey}`;
          const prev = slots[slotProp]?.value ?? 0;
          const total = prev + tier.slots;
          slots[slotProp] = { value: total, max: total, override: total };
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
                frequencyLabel: isCantrip ? "Cantrip" : `Level ${lvlKey}`,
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
 * Pair English and Chinese monster entry lists deterministically by `ENG_name`,
 * falling back to aligned positional order only when counts match unambiguously.
 * @template {{ name?: string, ENG_name?: string }} T
 * @param {T[] | undefined} enList
 * @param {T[] | undefined} zhList
 * @returns {Array<{ en: T | null, zh: T | null }>}
 */
function pairFeatureLists(enList, zhList) {
  const enArr = Array.isArray(enList) ? enList.filter(item => item && typeof item === "object") : [];
  const zhArr = Array.isArray(zhList) ? zhList.filter(item => item && typeof item === "object") : [];

  if (enArr.length === 0) {
    return zhArr.map(zh => ({ en: null, zh }));
  }
  if (zhArr.length === 0) {
    return enArr.map(en => ({ en, zh: null }));
  }

  /** @type {Map<string, number[]>} */
  const zhQueuesByKey = new Map();
  for (let i = 0; i < zhArr.length; i += 1) {
    const rawKey = zhArr[i].ENG_name ?? zhArr[i].name ?? "";
    const norm = normalizeKeyPart(stripRechargeTag(rawKey));
    if (!norm) continue;
    const queue = zhQueuesByKey.get(norm);
    if (queue) queue.push(i);
    else zhQueuesByKey.set(norm, [i]);
  }

  /** @type {Array<{ en: T, zh: T | null }>} */
  const prelim = [];
  /** @type {number[]} */
  const unmatchedEnIndices = [];
  const matchedZhIndices = new Set();

  for (let i = 0; i < enArr.length; i += 1) {
    const enItem = enArr[i];
    const norm = normalizeKeyPart(stripRechargeTag(enItem.name ?? ""));
    const queue = norm ? zhQueuesByKey.get(norm) : undefined;
    const zhIdx = queue && queue.length > 0 ? queue.shift() : undefined;
    if (zhIdx !== undefined) {
      matchedZhIndices.add(zhIdx);
      prelim.push({ en: enItem, zh: zhArr[zhIdx] });
    } else {
      unmatchedEnIndices.push(i);
      prelim.push({ en: enItem, zh: null });
    }
  }

  /** @type {number[]} */
  const unmatchedZhIndices = [];
  for (let i = 0; i < zhArr.length; i += 1) {
    if (!matchedZhIndices.has(i)) {
      unmatchedZhIndices.push(i);
    }
  }

  // Only align unmatched items positionally when remaining counts match exactly.
  if (unmatchedEnIndices.length > 0 && unmatchedEnIndices.length === unmatchedZhIndices.length) {
    for (let k = 0; k < unmatchedEnIndices.length; k += 1) {
      const enIdx = unmatchedEnIndices[k];
      const zhIdx = unmatchedZhIndices[k];
      prelim[enIdx].zh = zhArr[zhIdx];
      matchedZhIndices.add(zhIdx);
    }
    return prelim;
  }

  /** @type {Array<{ en: T | null, zh: T | null }>} */
  const out = [...prelim];
  for (const zhIdx of unmatchedZhIndices) {
    out.push({ en: null, zh: zhArr[zhIdx] });
  }
  return out;
}

/**
 * Format localized name for an embedded NPC item cleanly.
 * @param {string} rawEnName
 * @param {string} rawZhName
 * @param {SpellDisplayNameMode} nameMode
 * @returns {string}
 */
function formatEmbeddedItemName(rawEnName, rawZhName, nameMode) {
  const enClean = rawEnName ? renderInlineText(rawEnName, { lang: "en" }) : "";
  const zhClean = rawZhName ? renderInlineText(rawZhName, { lang: "zh" }) : "";
  return formatSpellDisplayName({
    englishName: enClean || rawEnName || null,
    chineseName: zhClean || rawZhName || null,
    nameMode,
  }) || "Unnamed Trait";
}

/**
 * Resolve activation type and cost from section and optional entry text.
 * @param {"trait" | "action" | "bonus" | "reaction" | "legendary" | "mythic"} section
 * @param {number} legendaryCost
 * @returns {{ type: string, value: number | null }}
 */
function resolveSectionActivation(section, legendaryCost) {
  switch (section) {
    case "action":
      return { type: "action", value: 1 };
    case "bonus":
      return { type: "bonus", value: 1 };
    case "reaction":
      return { type: "reaction", value: 1 };
    case "legendary":
      return { type: "legendary", value: legendaryCost };
    case "mythic":
      return { type: "mythic", value: legendaryCost };
    default:
      return { type: "special", value: null };
  }
}

/**
 * Build one converted NPC trait/action/bonus/reaction/legendary/mythic item.
 * @param {{
 *   section: "trait" | "action" | "bonus" | "reaction" | "legendary" | "mythic",
 *   index: number,
 *   enEntry: Raw5etoolsMonsterEntry | null,
 *   zhEntry: Raw5etoolsMonsterEntry | null,
 *   canonicalKey: string,
 *   nameMode: SpellDisplayNameMode,
 *   descriptionLanguage: SpellDescriptionLanguage,
 *   sourceMeta: Dnd5eSpellSource,
 *   hasEnglishMonster: boolean,
 *   warnings: string[],
 * }} params
 * @returns {{ item: Dnd5eNpcEmbeddedItem, legendaryResistanceMax: number, usedZhDegraded: boolean }}
 */
function convertSingleMonsterEntry(params) {
  const {
    section,
    index,
    enEntry,
    zhEntry,
    canonicalKey,
    nameMode,
    descriptionLanguage,
    sourceMeta,
    hasEnglishMonster,
    warnings,
  } = params;

  const rawEnName = typeof enEntry?.name === "string" ? enEntry.name.trim() : "";
  const rawZhName = typeof zhEntry?.name === "string" ? zhEntry.name.trim() : "";
  const displayName = formatEmbeddedItemName(rawEnName, rawZhName, nameMode);

  const enBodyHtml = enEntry ? renderEntries(enEntry.entries ?? (enEntry.entry ? [enEntry.entry] : []), { headingLevel: 4, lang: "en" }) : "";
  const zhBodyHtml = zhEntry ? renderEntries(zhEntry.entries ?? (zhEntry.entry ? [zhEntry.entry] : []), { headingLevel: 4, lang: "zh" }) : "";
  const { html: descriptionHtml } = selectBilingualHtml(enBodyHtml, zhBodyHtml, descriptionLanguage);

  const structuralEntry = enEntry ?? zhEntry;
  const allowEnglishProse = Boolean(enEntry) && hasEnglishMonster;
  const usedZhDegraded = !enEntry;

  const flatText = flattenEntryText(structuralEntry);
  const rawStructuralName = (enEntry?.name ?? zhEntry?.name ?? "");

  const rechargeFormula = parseRechargeFromName(rawStructuralName);
  const limitedUses = rechargeFormula ? null : parseUsesFromName(rawStructuralName);
  const isLegRes = isLegendaryResistanceEntry(rawEnName, rawZhName);
  const legCost = section === "legendary" || section === "mythic"
    ? parseLegendaryCost(rawEnName || rawZhName)
    : 1;

  const parsedAttack = parseStructuredAttack(flatText);
  const parsedSave = parseStructuredSave(flatText, allowEnglishProse);
  const conditions = allowEnglishProse ? extractStandardConditions(flatText) : [];

  const itemSeed = `${canonicalKey}|${section}|${index}|${rawEnName || rawZhName}`;
  const itemId = deterministicFoundryId(itemSeed);
  const effects = buildConditionEffects(conditions, itemSeed);
  const effectRefs = effects.map(eff => ({ _id: eff._id }));

  const activation = resolveSectionActivation(section, legCost);

  /** @type {Record<string, unknown>} */
  const uses = { spent: 0, max: "", recovery: [] };
  if (rechargeFormula) {
    uses.max = "1";
    uses.recovery = [{ period: "recharge", formula: rechargeFormula, type: "recoverAll" }];
  } else if (limitedUses && !isLegRes) {
    uses.max = limitedUses.max;
    if (limitedUses.period) {
      uses.recovery = [{ period: limitedUses.period, type: "recoverAll" }];
    }
  }

  /** @type {Array<{ type: string, target: string, value: string, scaling: { mode: string, formula: string } }>} */
  const baseTargets = [];
  if (section === "legendary" || section === "mythic") {
    baseTargets.push({
      type: "attribute",
      target: "resources.legact.value",
      value: String(legCost),
      scaling: { mode: "", formula: "" },
    });
  } else if (isLegRes) {
    baseTargets.push({
      type: "attribute",
      target: "resources.legres.value",
      value: "1",
      scaling: { mode: "", formula: "" },
    });
  } else if (uses.max) {
    baseTargets.push({
      type: "itemUses",
      target: "",
      value: "1",
      scaling: { mode: "", formula: "" },
    });
  }

  /** @type {Record<string, Dnd5eActivity>} */
  const activities = {};

  if (parsedAttack) {
    const primarySlice = parsedSave && parsedSave.index > parsedAttack.hitIndex
      ? flatText.slice(parsedAttack.hitIndex, parsedSave.index)
      : flatText.slice(parsedAttack.hitIndex);
    const primaryDamageParts = extractDamagePartsFromText(primarySlice);

    const attackId = deterministicFoundryId(`${itemSeed}|attack`);
    const attackBase = createBaseActivity({
      id: attackId,
      type: "attack",
      sort: 100000,
      name: "",
      activation: {
        type: activation.type,
        value: activation.value,
        condition: "",
        override: false,
      },
      spellSlot: false,
    });
    attackBase.consumption.targets = structuredClone(baseTargets);
    attackBase.range = {
      override: section === "legendary" || section === "mythic",
      units: "ft",
      special: "",
      ...(parsedAttack.reach != null ? { reach: String(parsedAttack.reach) } : {}),
      ...(parsedAttack.rangeShort != null ? { value: String(parsedAttack.rangeShort) } : {}),
      ...(parsedAttack.rangeLong != null ? { long: String(parsedAttack.rangeLong) } : {}),
    };
    attackBase.attack = {
      ability: "",
      bonus: parsedAttack.hitBonus,
      flat: true,
      critical: { threshold: null },
      type: {
        value: parsedAttack.attackMode,
        classification: parsedAttack.classification,
      },
    };
    attackBase.damage = {
      critical: { bonus: "" },
      includeBase: false,
      parts: primaryDamageParts,
    };
    if (!parsedSave && effectRefs.length > 0) {
      attackBase.effects = effectRefs;
    }
    activities[attackId] = attackBase;
  }

  if (parsedSave) {
    const saveSlice = flatText.slice(parsedSave.index);
    const saveDamageParts = extractDamagePartsFromText(saveSlice);
    const isSecondaryRider = Boolean(parsedAttack);
    const saveId = deterministicFoundryId(`${itemSeed}|save`);
    const saveBase = createBaseActivity({
      id: saveId,
      type: "save",
      sort: isSecondaryRider ? 200000 : 100000,
      name: "",
      activation: isSecondaryRider
        ? { type: "", value: null, condition: "", override: true }
        : { type: activation.type, value: activation.value, condition: "", override: false },
      spellSlot: false,
    });
    if (!isSecondaryRider) {
      saveBase.consumption.targets = structuredClone(baseTargets);
    }
    if (parsedSave.template) {
      saveBase.range = { units: "self", override: false };
      saveBase.target.template = {
        contiguous: false,
        units: "ft",
        type: parsedSave.template.type,
        size: parsedSave.template.size,
        width: parsedSave.template.width,
        height: "",
        count: "",
      };
    }
    saveBase.save = {
      ability: parsedSave.ability ? [parsedSave.ability] : [],
      dc: {
        calculation: "",
        formula: parsedSave.dc,
      },
    };
    saveBase.damage = {
      onSave: parsedSave.onSave,
      parts: saveDamageParts,
    };
    if (effectRefs.length > 0) {
      saveBase.effects = effectRefs;
    }
    activities[saveId] = saveBase;
  }

  const needsUtilityActivity = Object.keys(activities).length === 0 && (
    section !== "trait"
    || Boolean(uses.max)
    || isLegRes
    || effectRefs.length > 0
  );

  if (needsUtilityActivity) {
    const utilId = deterministicFoundryId(`${itemSeed}|utility`);
    const utilBase = createBaseActivity({
      id: utilId,
      type: "utility",
      sort: 100000,
      name: "",
      activation: {
        type: activation.type,
        value: activation.value,
        condition: "",
        override: false,
      },
      spellSlot: false,
    });
    utilBase.consumption.targets = structuredClone(baseTargets);
    if (effectRefs.length > 0) {
      utilBase.effects = effectRefs;
    }
    activities[utilId] = utilBase;
  }

  const emitWeapon = Boolean(parsedAttack) && section !== "legendary" && section !== "mythic";
  const img = emitWeapon
    ? (parsedAttack?.attackMode === "ranged" && parsedAttack.reach == null ? DEFAULT_RANGED_IMG : DEFAULT_WEAPON_IMG)
    : DEFAULT_FEAT_IMG;

  const baseSystem = emitWeapon
    ? {
        identifier: "",
        source: structuredClone(sourceMeta),
        description: { value: descriptionHtml, chat: "" },
        type: { value: "natural", baseItem: "" },
        properties: [],
        proficient: 1,
        equipped: true,
        identified: true,
        quantity: 1,
        weight: { value: 0, units: "lb" },
        price: { value: 0, denomination: "gp" },
        range: {
          value: parsedAttack?.rangeShort ?? null,
          long: parsedAttack?.rangeLong ?? null,
          units: "ft",
          reach: parsedAttack?.reach ?? null,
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
        identifier: "",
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

  const legResMax = isLegRes ? Number(limitedUses?.max ?? 3) : 0;
  if (usedZhDegraded && hasEnglishMonster) {
    warnings.push(`Entry "${displayName}" is missing an English counterpart; rule automation parsed explicit tags only.`);
  }

  return {
    item: {
      _id: itemId,
      name: displayName,
      type: emitWeapon ? "weapon" : "feat",
      img,
      system: baseSystem,
      effects,
      flags: {
        neptunium: {
          section,
          englishName: rawEnName || null,
          chineseName: rawZhName || null,
        },
      },
    },
    legendaryResistanceMax: Number.isFinite(legResMax) && legResMax > 0 ? legResMax : 0,
    usedZhDegraded,
  };
}

/**
 * Convert all traits, actions, bonus actions, reactions, legendary actions, mythic actions,
 * and spellcasting blocks of a monster shard into embedded `dnd5e` `5.3.x` items.
 * @param {MonsterShardRecord} record
 * @param {{
 *   canonicalKey: string,
 *   nameMode: SpellDisplayNameMode,
 *   descriptionLanguage: SpellDescriptionLanguage,
 *   sourceMeta: Dnd5eSpellSource,
 * }} context
 * @returns {{
 *   items: Dnd5eNpcEmbeddedItem[],
 *   spellReferences: MonsterSpellReference[],
 *   legendaryResistanceMax: number,
 *   warnings: string[],
 *   degraded: boolean,
 * }}
 */
export function buildMonsterEmbeddedItems(record, context) {
  const en = record.english;
  const zh = record.chinese;
  const hasEnglishMonster = Boolean(en);

  /** @type {Dnd5eNpcEmbeddedItem[]} */
  const items = [];
  /** @type {string[]} */
  const warnings = [];
  let legendaryResistanceMax = 0;
  let degraded = !en;

  /** @type {Array<{ section: "trait" | "action" | "bonus" | "reaction" | "legendary" | "mythic", enList?: Raw5etoolsMonsterEntry[], zhList?: Raw5etoolsMonsterEntry[] }>} */
  const sections = [
    { section: "trait", enList: en?.trait, zhList: zh?.trait },
    { section: "action", enList: en?.action, zhList: zh?.action },
    { section: "bonus", enList: en?.bonus, zhList: zh?.bonus },
    { section: "reaction", enList: en?.reaction, zhList: zh?.reaction },
    { section: "legendary", enList: en?.legendary, zhList: zh?.legendary },
    { section: "mythic", enList: en?.mythic, zhList: zh?.mythic },
  ];

  for (const { section, enList, zhList } of sections) {
    const pairs = pairFeatureLists(enList, zhList);
    for (let idx = 0; idx < pairs.length; idx += 1) {
      const pair = pairs[idx];
      const converted = convertSingleMonsterEntry({
        section,
        index: idx,
        enEntry: pair.en,
        zhEntry: pair.zh,
        canonicalKey: context.canonicalKey,
        nameMode: context.nameMode,
        descriptionLanguage: context.descriptionLanguage,
        sourceMeta: context.sourceMeta,
        hasEnglishMonster,
        warnings,
      });
      items.push(converted.item);
      legendaryResistanceMax = Math.max(legendaryResistanceMax, converted.legendaryResistanceMax);
      if (converted.usedZhDegraded && !hasEnglishMonster) {
        degraded = true;
      }
    }
  }

  const scPairs = pairFeatureLists(en?.spellcasting, zh?.spellcasting);
  for (let idx = 0; idx < scPairs.length; idx += 1) {
    const pair = scPairs[idx];
    const enSc = pair.en;
    const zhSc = pair.zh;
    const rawEnName = typeof enSc?.name === "string" ? enSc.name.trim() : "Spellcasting";
    const rawZhName = typeof zhSc?.name === "string" ? zhSc.name.trim() : "施法";
    const displayName = formatEmbeddedItemName(
      enSc ? rawEnName : "",
      zhSc ? rawZhName : "",
      context.nameMode,
    );
    const enHtml = enSc ? renderSpellcastingBlockHtml(enSc, "en") : "";
    const zhHtml = zhSc ? renderSpellcastingBlockHtml(zhSc, "zh") : "";
    const { html: descHtml } = selectBilingualHtml(enHtml, zhHtml, context.descriptionLanguage);

    items.push({
      _id: deterministicFoundryId(`${context.canonicalKey}|spellcasting|${idx}|${rawEnName || rawZhName}`),
      name: displayName,
      type: "feat",
      img: DEFAULT_FEAT_IMG,
      system: {
        identifier: "",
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
          englishName: enSc ? rawEnName : null,
          chineseName: zhSc ? rawZhName : null,
        },
      },
    });
  }

  const scData = extractSpellcastingData(en ?? zh);

  return {
    items,
    spellReferences: scData.spellReferences,
    legendaryResistanceMax,
    warnings,
    degraded,
  };
}
