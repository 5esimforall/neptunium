// @ts-check

import { converterComposeHints } from "./compose-base.mjs";
import {
  DEFAULT_TABLE_IMG,
  computeConversionHash,
  deterministicFoundryId,
  formatDisplayName,
} from "./conversion-utils.mjs";
import {
  resolveEntityIconWithPrecedence,
  resolveTableDefaultIcon,
} from "./core-icon-resolver.mjs";
import {
  escapeHtml,
  renderEntries,
  renderInlineText,
  selectBilingualHtml, sourceLanguage, missingSourceText,
  stripTags,
} from "./text-renderer.mjs";

/** @typedef {import('../../../types/foundry-dnd5e.d.ts').ConversionNotice} ConversionNotice */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eJournalDocumentData} Dnd5eJournalDocumentData */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eRollTableDocumentData} Dnd5eRollTableDocumentData */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eTableResultData} Dnd5eTableResultData */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').GenericItemConversionOptions} GenericItemConversionOptions */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').JournalConversionResult} JournalConversionResult */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').TableConversionResult} TableConversionResult */
/** @typedef {import('../../../types/snapshot.d.ts').GenericEntityShardRecord} GenericEntityShardRecord */

const DICE_FORMULA_RE = /(\d*d\d+(?:\s*[+-]\s*\d+)?)/i;
const RANGE_TEXT_RE = /^(\d+)\s*[–—-]\s*(\d+)$/;
const SINGLE_INT_RE = /^(\d+)$/;

/**
 * Parse a 5etools table roll cell (string `"1"`, `"01–20"`, `"91–00"`, or `{ type: "cell", roll: { exact, min, max } }`)
 * into an ascending `[low, high]` integer tuple, or `null` when the first column is not a roll range.
 * @param {unknown} cell
 * @param {boolean} isD100
 * @returns {[number, number] | null}
 */
function parseTableRollRange(cell, isD100) {
  if (typeof cell === "number" && Number.isInteger(cell)) {
    const v = isD100 && cell === 0 ? 100 : cell;
    return [v, v];
  }
  if (typeof cell === "string") {
    const cleaned = stripTags(cell).trim();
    const rangeM = RANGE_TEXT_RE.exec(cleaned);
    if (rangeM) {
      let low = Number.parseInt(rangeM[1], 10);
      let high = Number.parseInt(rangeM[2], 10);
      if (isD100 && low === 0) low = 100;
      if (isD100 && high === 0) high = 100;
      if (high < low && isD100 && high === 0) high = 100;
      return low <= high ? [low, high] : [high, low];
    }
    const intM = SINGLE_INT_RE.exec(cleaned);
    if (intM) {
      let val = Number.parseInt(intM[1], 10);
      if (isD100 && val === 0) val = 100;
      return [val, val];
    }
    return null;
  }
  if (cell && typeof cell === "object" && !Array.isArray(cell)) {
    const obj = /** @type {Record<string, unknown>} */ (cell);
    if (obj.roll && typeof obj.roll === "object" && !Array.isArray(obj.roll)) {
      const r = /** @type {Record<string, unknown>} */ (obj.roll);
      if (typeof r.exact === "number" && Number.isInteger(r.exact)) {
        const v = isD100 && r.exact === 0 ? 100 : r.exact;
        return [v, v];
      }
      if (typeof r.min === "number" && typeof r.max === "number") {
        let low = Math.trunc(r.min);
        let high = Math.trunc(r.max);
        if (isD100 && high === 0) high = 100;
        return low <= high ? [low, high] : [high, low];
      }
    }
    if (typeof obj.entry === "string") {
      return parseTableRollRange(obj.entry, isD100);
    }
  }
  return null;
}

/**
 * Render one 5etools table cell into `{ html, plain }` cleanly with zero raw tag leaks.
 * @param {unknown} cell
 * @param {"zh" | "en"} lang
 * @returns {{ html: string, plain: string }}
 */
function renderTableCell(cell, lang) {
  if (cell === null || cell === undefined) return { html: "", plain: "" };
  if (typeof cell === "string") {
    return {
      html: renderInlineText(cell, { lang }),
      plain: stripTags(cell, { lang }).trim(),
    };
  }
  if (typeof cell === "number" || typeof cell === "boolean") {
    const s = String(cell);
    return { html: escapeHtml(s), plain: s };
  }
  if (typeof cell === "object" && !Array.isArray(cell)) {
    const obj = /** @type {Record<string, unknown>} */ (cell);
    if (obj.roll && typeof obj.roll === "object") {
      const rng = parseTableRollRange(obj, false);
      const label = rng ? (rng[0] === rng[1] ? String(rng[0]) : `${rng[0]}–${rng[1]}`) : "";
      return { html: escapeHtml(label), plain: label };
    }
    if (typeof obj.entry === "string") {
      return renderTableCell(obj.entry, lang);
    }
    if (Array.isArray(obj.entries)) {
      const html = renderEntries(obj.entries, { lang });
      const plain = stripTags(html.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
      return { html, plain };
    }
  }
  return { html: "", plain: "" };
}

/**
 * Unwrap a 5etools table row (`unknown[]` or `{ type: "row", row: unknown[] }`).
 * @param {unknown} rawRow
 * @returns {unknown[] | null}
 */
function unwrapTableRow(rawRow) {
  if (Array.isArray(rawRow)) return rawRow;
  if (rawRow && typeof rawRow === "object" && Array.isArray((/** @type {Record<string, unknown>} */ (rawRow)).row)) {
    return /** @type {unknown[]} */ ((/** @type {Record<string, unknown>} */ (rawRow)).row);
  }
  return null;
}

/**
 * Extract roll formula from 5etools `colLabels[0]` (e.g. `"d100"` -> `"1d100"`, `"2d6"` -> `"2d6"`).
 * @param {unknown} colLabels
 * @returns {string}
 */
function parseFormulaFromHeader(colLabels) {
  if (!Array.isArray(colLabels) || colLabels.length === 0) return "";
  const first = stripTags(String(colLabels[0] ?? "")).trim();
  const match = DICE_FORMULA_RE.exec(first);
  if (!match) return "";
  const raw = match[1].replace(/\s+/g, "");
  return /^d\d/i.test(raw) ? `1${raw.toLowerCase()}` : raw.toLowerCase();
}

/**
 * Convert a paired `GenericEntityShardRecord` (`prop === "table"`) into a standard Foundry V13 `RollTable`.
 * @param {GenericEntityShardRecord} record
 * @param {GenericItemConversionOptions} options
 * @returns {TableConversionResult}
 */
export function convertTableRecord(record, options) {
  if (!record || typeof record !== "object" || !record.identity) {
    throw new Error("convertTableRecord requires a valid GenericEntityShardRecord with identity.");
  }
  const snapshotId = typeof options?.snapshotId === "string" ? options.snapshotId.trim() : "";
  if (!snapshotId) {
    throw new Error("convertTableRecord requires a non-empty options.snapshotId.");
  }

  const descLang = sourceLanguage(record, options.descriptionLanguage);
  const primary = descLang === "en"
    ? (record.english ?? record.chinese)
    : (record.chinese ?? record.english);
  const structural = record.english ?? record.chinese;
  if (!primary || !structural) {
    throw new Error(`Table "${record.identity.key}" has neither English nor Chinese data.`);
  }

  /** @type {ConversionNotice[]} */
  const warnings = [];
  /** @type {string[]} */
  const degradationReasons = [];
  const degraded = false;

  const englishName = record.identity.englishName;
  const chineseName = record.identity.chineseName;
  const displayName = stripTags(
    formatDisplayName({ englishName, chineseName, nameMode: options.nameMode ?? "zh" })
      || String(primary.name ?? ""),
  ).trim();

  const headerFormula = parseFormulaFromHeader(structural.colLabels) || parseFormulaFromHeader(primary.colLabels);
  const isD100 = /d100\b/i.test(headerFormula);

  // A partial translation must not shorten the table or move another row's range.
  const enRows = Array.isArray(record.english?.rows) ? record.english.rows : [];
  const zhRows = Array.isArray(record.chinese?.rows) ? record.chinese.rows : [];
  const parsedRows = Array.from({ length: Math.max(enRows.length, zhRows.length) }, (_, idx) => {
    const enCells = unwrapTableRow(enRows[idx]);
    const zhCells = unwrapTableRow(zhRows[idx]);
    const useEn = descLang === "en" ? Boolean(enCells?.length) || !zhCells?.length : !zhCells?.length && Boolean(enCells?.length);
    return { enCells, cells: (useEn ? enCells : zhCells) ?? [], useEn };
  });
  const missingFields = new Set();
  // Detect whether column 0 carries roll ranges across the rows
  const parsedRanges = parsedRows.map(r => {
    const fromEn = r.enCells && r.enCells.length > 1 ? parseTableRollRange(r.enCells[0], isD100) : null;
    if (fromEn) return fromEn;
    return r.cells && r.cells.length > 1 ? parseTableRollRange(r.cells[0], isD100) : null;
  });
  const rangeHits = parsedRanges.filter(Boolean).length;
  const firstColIsRange = parsedRows.length > 0 && rangeHits >= Math.ceil(parsedRows.length * 0.5);

  /** @type {Dnd5eTableResultData[]} */
  const results = [];
  let minRoll = Infinity;
  let maxRoll = -Infinity;
  let seqCursor = 1;

  for (let idx = 0; idx < parsedRows.length; idx += 1) {
    const cells = /** @type {unknown[]} */ (parsedRows[idx].cells);
    const lang = parsedRows[idx].useEn ? "en" : "zh";
    const headers = (parsedRows[idx].useEn ? record.english : record.chinese)?.colLabels;
    const colLabels = Array.isArray(headers) ? headers : [];
    if (!firstColIsRange || !parsedRanges[idx]) missingFields.add("tableRange");
    const range = firstColIsRange && parsedRanges[idx]
      ? /** @type {[number, number]} */ (parsedRanges[idx])
      : /** @type {[number, number]} */ ([seqCursor, seqCursor]);
    seqCursor = Math.max(seqCursor + 1, range[1] + 1);
    if (range[0] < minRoll) minRoll = range[0];
    if (range[1] > maxRoll) maxRoll = range[1];

    const valueCells = firstColIsRange ? cells.slice(1) : cells;
    /** @type {string[]} */
    const htmlParts = [];
    /** @type {string[]} */
    const plainParts = [];
    for (let ci = 0; ci < valueCells.length; ci += 1) {
      const rendered = renderTableCell(valueCells[ci], lang);
      if (!rendered.plain && !rendered.html) continue;
      const colIdx = firstColIsRange ? ci + 1 : ci;
      const headerPrefix = valueCells.length > 1 && colLabels[colIdx]
        ? `<strong>${escapeHtml(stripTags(colLabels[colIdx], { lang }))}${lang === "zh" ? "：" : ": "}</strong>`
        : "";
      htmlParts.push(`${headerPrefix}${rendered.html}`);
      plainParts.push(rendered.plain);
    }

    const joinedPlain = plainParts.join(" — ").trim();
    if (!joinedPlain) missingFields.add("tableRow");
    const shortName = joinedPlain.length > 80 ? `${joinedPlain.slice(0, 77).trimEnd()}…` : joinedPlain;
    const htmlDesc = htmlParts.length > 0 ? `<p>${htmlParts.join("<br>")}</p>` : "";

    results.push({
      _id: deterministicFoundryId(`${record.identity.key}|row|${idx}|${range[0]}-${range[1]}`),
      type: "text",
      name: shortName,
      description: htmlDesc,
      img: DEFAULT_TABLE_IMG,
      weight: Math.max(1, range[1] - range[0] + 1),
      range,
      drawn: false,
      flags: {},
    });
  }

  let formula = headerFormula;
  if (!formula) {
    missingFields.add("formula");
    if (results.length === 0) {
      formula = "1d1";
    } else if (minRoll === 1 && maxRoll > 0) {
      formula = `1d${maxRoll}`;
    } else if (minRoll > 1 && maxRoll >= minRoll) {
      formula = `1d${maxRoll - minRoll + 1} + ${minRoll - 1}`;
    } else {
      formula = `1d${results.length}`;
    }
  }

  const enrichedTableImg = resolveTableDefaultIcon({ formula });
  const img = resolveEntityIconWithPrecedence({
    sideDataImg: record.sideData?.img,
    defaultImg: options.defaultImg,
    enrichedDefaultImg: enrichedTableImg,
    fallbackImg: DEFAULT_TABLE_IMG,
    warnings,
    contextPrefix: "table",
  });
  for (const row of results) {
    row.img = img;
  }

  const captionEn = typeof record.english?.caption === "string" ? renderInlineText(record.english.caption, { lang: "en" }) : "";
  const captionZh = typeof record.chinese?.caption === "string" ? renderInlineText(record.chinese.caption, { lang: "zh" }) : "";
  const introEn = Array.isArray(record.english?.intro) ? renderEntries(record.english.intro, { lang: "en" }) : "";
  const introZh = Array.isArray(record.chinese?.intro) ? renderEntries(record.chinese.intro, { lang: "zh" }) : "";
  const enDesc = [captionEn ? `<p>${captionEn}</p>` : "", introEn].filter(Boolean).join("\n");
  const zhDesc = [captionZh ? `<p>${captionZh}</p>` : "", introZh].filter(Boolean).join("\n");
  const descSelected = selectBilingualHtml(enDesc, zhDesc, descLang);

  /** @type {Dnd5eRollTableDocumentData} */
  const document = {
    name: displayName,
    img,
    description: descSelected.html,
    formula,
    replacement: true,
    displayRoll: true,
    results,
    flags: {
      neptunium: {
        schemaVersion: 1,
        snapshotId,
        key: record.identity.key,
        prop: "table",
        source: record.identity.source,
        rulesEdition: record.identity.rulesEdition,
        library: record.identity.library,
        pairingStatus: record.pairingStatus,
        englishName,
        chineseName,
        conversionHash: "",
        textLanguage: descSelected.usedLanguage,
        missingSourceFields: [...missingFields],
        automationSource: record.english ? "english-structured" : "chinese-structured",
        degraded,
        degradationReasons,
        srdSourceUuid: null,
      },
    },
  };

  document.flags.neptunium.conversionHash = computeConversionHash({
    name: document.name,
    img: document.img,
    description: document.description,
    formula: document.formula,
    results: document.results,
  });

  return { document, warnings, degraded, ...converterComposeHints({ sideDataImg: record.sideData?.img }, img, options.defaultImg) };
}

/**
 * Format 5etools `action.time` array into concise display text.
 * @param {unknown} rawTime
 * @param {"en"|"zh"} lang
 * @returns {string}
 */
function formatActionTime(rawTime, lang) {
  /** @type {Record<string,string>} */
  const cnUnits = { action:"动作", bonus:"附赠动作", reaction:"反应", round:"轮", minute:"分钟", hour:"小时", day:"天" };
  if (!Array.isArray(rawTime) || rawTime.length === 0) return "";
  return rawTime
    .map(entry => {
      if (typeof entry === "string") return stripTags(entry).trim();
      if (entry && typeof entry === "object") {
        const obj = /** @type {Record<string, unknown>} */ (entry);
        const unit = typeof obj.unit === "string" ? obj.unit : "";
        return [obj.number ?? "", lang === "zh" ? cnUnits[unit] ?? unit : unit, obj.condition ? `(${stripTags(String(obj.condition))})` : ""]
          .map(v => String(v).trim())
          .filter(Boolean)
          .join(" ");
      }
      return "";
    })
    .filter(Boolean)
    .join(", ");
}

/**
 * Convert a paired `GenericEntityShardRecord` (`prop === "action"` or `prop === "condition"`, including `disease` / `status`)
 * into a standard Foundry V13 `JournalEntry` document (never fabricating fake `Item` documents).
 * @param {GenericEntityShardRecord} record
 * @param {GenericItemConversionOptions} options
 * @returns {JournalConversionResult}
 */
export function convertJournalRecord(record, options) {
  if (!record || typeof record !== "object" || !record.identity) {
    throw new Error("convertJournalRecord requires a valid GenericEntityShardRecord with identity.");
  }
  const snapshotId = typeof options?.snapshotId === "string" ? options.snapshotId.trim() : "";
  if (!snapshotId) {
    throw new Error("convertJournalRecord requires a non-empty options.snapshotId.");
  }

  const prop = record.identity.prop;
  const structural = record.english ?? record.chinese;
  if (!structural || typeof structural !== "object") {
    throw new Error(`Journal entity "${record.identity.key}" has neither English nor Chinese data.`);
  }

  /** @type {ConversionNotice[]} */
  const warnings = [];
  /** @type {string[]} */
  const degradationReasons = [];
  const degraded = false;

  const englishName = record.identity.englishName;
  const chineseName = record.identity.chineseName;
  const displayName = stripTags(
    formatDisplayName({ englishName, chineseName, nameMode: options.nameMode ?? "zh" })
      || String(structural.name ?? ""),
  ).trim();

  const descLang = sourceLanguage(record, options.descriptionLanguage);
  /** @param {Record<string, unknown> | null} raw @param {"en" | "zh"} lang */
  const renderPage = (raw, lang) => {
    if (!raw) return "";
    const parts = [];
    const zh = lang === "zh";
    if (prop === "action") {
      const time = formatActionTime(raw.time, lang);
      if (time) parts.push(`<p><strong>${zh ? "动作消耗：" : "Action Time: "}</strong>${escapeHtml(time)}</p>`);
    } else if (prop === "condition") {
      const sub = record.subprop || record.identity.subprop || "condition";
      const category = sub === "disease" ? (zh ? "疾病" : "Disease") : sub === "status" ? (zh ? "状态效果" : "Status") : (zh ? "状态" : "Condition");
      parts.push(`<p><strong>${zh ? "类别：" : "Category: "}</strong>${category}</p>`);
    }
    parts.push(renderEntries(raw.entries, { lang }));
    return parts.filter(Boolean).join("\n");
  };
  const enBody = renderEntries(record.english?.entries, { lang: "en" });
  const zhBody = renderEntries(record.chinese?.entries, { lang: "zh" });
  const body = selectBilingualHtml(enBody, zhBody, descLang);
  const selected = selectBilingualHtml(renderPage(record.english, "en"), renderPage(record.chinese, "zh"), body.html ? body.usedLanguage : descLang);
  const pageContent = selected.html;

  /** @type {Dnd5eJournalDocumentData} */
  const document = {
    name: displayName,
    pages: [
      {
        _id: deterministicFoundryId(`${record.identity.key}|page|0`),
        name: displayName,
        type: "text",
        title: { show: true, level: 1 },
        text: { format: 1, content: pageContent },
        sort: 100000,
        flags: {},
      },
    ],
    flags: {
      neptunium: {
        schemaVersion: 1,
        snapshotId,
        key: record.identity.key,
        prop,
        source: record.identity.source,
        rulesEdition: record.identity.rulesEdition,
        library: record.identity.library,
        pairingStatus: record.pairingStatus,
        englishName,
        chineseName,
        conversionHash: "",
        textLanguage: selected.usedLanguage,
        missingSourceFields: missingSourceText(record, enBody, zhBody),
        automationSource: record.english ? "english-structured" : "chinese-structured",
        degraded,
        degradationReasons,
        srdSourceUuid: null,
      },
    },
  };

  document.flags.neptunium.conversionHash = computeConversionHash({
    name: document.name,
    pages: document.pages,
  });

  return { document, warnings, degraded };
}
