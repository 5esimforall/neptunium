// @ts-check

import { renderInlineText } from "./text-renderer.mjs";

const ZH_ABILITY_LABELS = Object.freeze({
  str: "力量",
  dex: "敏捷",
  con: "体质",
  int: "智力",
  wis: "感知",
  cha: "魅力",
});

const EN_ABILITY_LABELS = Object.freeze({
  str: "STR",
  dex: "DEX",
  con: "CON",
  int: "INT",
  wis: "WIS",
  cha: "CHA",
});

/**
 * Strip `|source` or `#c` suffixes and render inline 5etools tags to plain text.
 * @param {unknown} raw
 * @param {"zh" | "en"} lang
 * @returns {string}
 */
function cleanRefLabel(raw, lang) {
  if (typeof raw !== "string") return "";
  const rendered = renderInlineText(raw, { lang })
    .replace(/<[^>]+>/g, "")
    .trim();
  return rendered.split("|")[0]?.replace(/#[a-z]+$/i, "").trim() ?? "";
}

/**
 * Render a single 5etools `prerequisite` object into human-readable Chinese or English prose (Rule 26).
 * Never emits raw JSON `{...}` or `[...]`.
 * @param {Record<string, unknown>} obj
 * @param {"zh" | "en"} lang
 * @returns {string}
 */
function renderSinglePrerequisiteBlock(obj, lang) {
  /** @type {string[]} */
  const parts = [];
  const joinAnd = lang === "zh" ? "，" : ", ";
  const joinOr = lang === "zh" ? " 或 " : " or ";

  if (typeof obj.level === "number") {
    parts.push(lang === "zh" ? `等级 ${obj.level}` : `Level ${obj.level}`);
  } else if (obj.level && typeof obj.level === "object" && !Array.isArray(obj.level)) {
    const lvObj = /** @type {Record<string, unknown>} */ (obj.level);
    const lvNum = typeof lvObj.level === "number" ? lvObj.level : null;
    const clsName = lvObj.class && typeof lvObj.class === "object"
      ? cleanRefLabel((/** @type {Record<string, unknown>} */ (lvObj.class)).name, lang)
      : "";
    const subName = lvObj.subclass && typeof lvObj.subclass === "object"
      ? cleanRefLabel((/** @type {Record<string, unknown>} */ (lvObj.subclass)).name, lang)
      : "";
    const label = [clsName, subName ? `(${subName})` : ""].filter(Boolean).join(" ");
    if (label && lvNum !== null) {
      parts.push(lang === "zh" ? `${label} ${lvNum} 级` : `${label} ${lvNum}`);
    } else if (label) {
      parts.push(label);
    } else if (lvNum !== null) {
      parts.push(lang === "zh" ? `等级 ${lvNum}` : `Level ${lvNum}`);
    }
  }

  if (Array.isArray(obj.ability)) {
    const abMap = lang === "zh" ? ZH_ABILITY_LABELS : EN_ABILITY_LABELS;
    /** @type {string[]} */
    const abChoices = [];
    for (const abItem of obj.ability) {
      if (!abItem || typeof abItem !== "object" || Array.isArray(abItem)) continue;
      for (const [k, v] of Object.entries(abItem)) {
        const label = abMap[/** @type {keyof typeof abMap} */ (k.toLowerCase())] ?? k.toUpperCase();
        if (typeof v === "number") {
          abChoices.push(`${label} ${v}`);
        }
      }
    }
    if (abChoices.length) parts.push(abChoices.join(joinOr));
  }

  if (Array.isArray(obj.race)) {
    const raceLabels = obj.race
      .map(r => {
        if (!r || typeof r !== "object") return "";
        const rObj = /** @type {Record<string, unknown>} */ (r);
        const disp = cleanRefLabel(rObj.displayEntry, lang);
        if (disp) return disp;
        const base = cleanRefLabel(rObj.name, lang);
        const sub = cleanRefLabel(rObj.subrace, lang);
        return sub ? `${base} (${sub})` : base;
      })
      .filter(Boolean);
    if (raceLabels.length) parts.push(raceLabels.join(joinOr));
  }

  if (obj.spellcasting || obj.spellcasting2020 || obj.spellcastingFeature || obj.spellcastingPrepared) {
    parts.push(lang === "zh" ? "具有施法或契约魔法特性" : "Spellcasting or Pact Magic feature");
  }

  if (typeof obj.pact === "string" && obj.pact.trim()) {
    const p = cleanRefLabel(obj.pact, lang);
    parts.push(lang === "zh" ? `${p}魔契` : `Pact of the ${p}`);
  }

  if (typeof obj.patron === "string" && obj.patron.trim()) {
    parts.push(cleanRefLabel(obj.patron, lang));
  }

  for (const listKey of ["feat", "spell", "optionalfeature", "item", "feature", "background"]) {
    const arr = obj[listKey];
    if (!Array.isArray(arr) || arr.length === 0) continue;
    const names = arr.map(v => cleanRefLabel(v, lang)).filter(Boolean);
    if (names.length) parts.push(names.join(joinAnd));
  }

  if (Array.isArray(obj.proficiency)) {
    /** @type {string[]} */
    const profs = [];
    for (const p of obj.proficiency) {
      if (!p || typeof p !== "object") continue;
      for (const [pk, pv] of Object.entries(p)) {
        const valStr = cleanRefLabel(pv, lang);
        if (valStr) profs.push(lang === "zh" ? `${valStr}${pk === "armor" ? "护甲" : ""}熟练` : `${valStr} ${pk} proficiency`);
      }
    }
    if (profs.length) parts.push(profs.join(joinOr));
  }

  if (typeof obj.other === "string" && obj.other.trim()) {
    parts.push(cleanRefLabel(obj.other, lang));
  } else if (obj.otherSummary && typeof obj.otherSummary === "object") {
    const os = /** @type {Record<string, unknown>} */ (obj.otherSummary);
    const txt = cleanRefLabel(os.entrySummary ?? os.entry, lang);
    if (txt) parts.push(txt);
  }

  return parts.filter(Boolean).join(joinAnd);
}

/**
 * Convert raw 5etools `prerequisite` array, `reqAttune` string, or plain string into a clean
 * human-readable `system.requirements` string (Rule 26).
 * @param {unknown} rawPrerequisite
 * @param {"zh" | "en"} [lang]
 * @returns {string}
 */
export function formatPrerequisiteText(rawPrerequisite, lang = "zh") {
  if (!rawPrerequisite) return "";
  if (typeof rawPrerequisite === "string") {
    const trimmed = rawPrerequisite.trim();
    if (!trimmed || trimmed === "true") return "";
    if (/^\s*[[{]/.test(trimmed)) {
      try {
        const parsed = JSON.parse(trimmed);
        return formatPrerequisiteText(parsed, lang);
      } catch {
        return "";
      }
    }
    return cleanRefLabel(trimmed, lang);
  }
  if (Array.isArray(rawPrerequisite)) {
    const joinOr = lang === "zh" ? "；或 " : "; or ";
    return rawPrerequisite
      .filter(item => item && typeof item === "object" && !Array.isArray(item))
      .map(item => renderSinglePrerequisiteBlock(/** @type {Record<string, unknown>} */ (item), lang))
      .filter(Boolean)
      .join(joinOr);
  }
  if (typeof rawPrerequisite === "object") {
    return renderSinglePrerequisiteBlock(/** @type {Record<string, unknown>} */ (rawPrerequisite), lang);
  }
  return "";
}
