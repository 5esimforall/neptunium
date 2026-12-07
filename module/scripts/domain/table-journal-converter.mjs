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
  flattenAstBlocks,
  flattenAstInline,
  formatTableRollCell,
  missingSourceText,
  renderAstBlocks,
  renderAstInline,
  selectBilingualHtml,
  sourceLanguage,
  stripTags,
} from "./text-renderer.mjs";

/** @typedef {import('../../../types/fiveetools.d.ts').UniAstBlock} UniAstBlock */
/** @typedef {import('../../../types/fiveetools.d.ts').UniAstInline} UniAstInline */
/** @typedef {import('../../../types/fiveetools.d.ts').UniAstTableCell} UniAstTableCell */
/** @typedef {import('../../../types/fiveetools.d.ts').UniLocalizedText} UniLocalizedText */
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
 * Extract the primary `{ t: "table" }` AST block from a `UniLocalizedText` side.
 * @param {UniLocalizedText | null | undefined} textSide
 * @returns {{ headers: unknown[], rows: unknown[], caption?: UniAstInline[] } | null}
 */
function extractTableAstNode(textSide) {
  if (!textSide || !Array.isArray(textSide.table)) return null;
  for (const blk of textSide.table) {
    if (blk && typeof blk === "object" && (/** @type {Record<string, unknown>} */ (blk)).t === "table") {
      const obj = /** @type {Record<string, unknown>} */ (blk);
      return {
        headers: Array.isArray(obj.headers) ? obj.headers : [],
        rows: Array.isArray(obj.rows) ? obj.rows : [],
        ...(Array.isArray(obj.caption) ? { caption: /** @type {UniAstInline[]} */ (obj.caption) } : {}),
      };
    }
  }
  return null;
}

/**
 * Parse a `5etools-uni` table roll cell (`UniAstInline[]`, `{ t: "cell", roll }`, string, or number)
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
  if (Array.isArray(cell)) {
    return parseTableRollRange(flattenAstInline(/** @type {UniAstInline[]} */ (cell)), isD100);
  }
  if (typeof cell === "string") {
    const cleaned = stripTags(cell).trim();
    const rangeM = RANGE_TEXT_RE.exec(cleaned);
    if (rangeM) {
      let low = Number.parseInt(rangeM[1], 10);
      let high = Number.parseInt(rangeM[2], 10);
      if (isD100 && low === 0) low = 100;
      if (isD100 && high === 0) high = 100;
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
  if (cell && typeof cell === "object") {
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
    if (Array.isArray(obj.c)) {
      return parseTableRollRange(flattenAstInline(/** @type {UniAstInline[]} */ (obj.c)), isD100);
    }
  }
  return null;
}

/**
 * Render one `5etools-uni` table cell (`UniAstInline[]` or `{ t: "cell", roll?, c? }`) into `{ html, plain }`.
 * @param {unknown} cell
 * @param {"zh" | "en"} lang
 * @returns {{ html: string, plain: string }}
 */
function renderTableCell(cell, lang) {
  if (cell === null || cell === undefined) return { html: "", plain: "" };
  if (Array.isArray(cell)) {
    const isBlocks = cell.some(item =>
      item && typeof item === "object" && ["p", "list", "table", "section", "group", "inset", "hr"].includes(String((/** @type {Record<string, unknown>} */ (item)).t ?? "")),
    );
    if (isBlocks) {
      return {
        html: renderAstBlocks(/** @type {UniAstBlock[]} */ (cell), { lang }),
        plain: flattenAstBlocks(/** @type {UniAstBlock[]} */ (cell), { lang }).trim(),
      };
    }
    return {
      html: renderAstInline(/** @type {UniAstInline[]} */ (cell), { lang }),
      plain: flattenAstInline(/** @type {UniAstInline[]} */ (cell), { lang }).trim(),
    };
  }
  if (typeof cell === "string") {
    const plain = stripTags(cell).trim();
    return { html: escapeHtml(plain), plain };
  }
  if (typeof cell === "number" || typeof cell === "boolean") {
    const s = String(cell);
    return { html: escapeHtml(s), plain: s };
  }
  if (typeof cell === "object") {
    const obj = /** @type {Record<string, unknown>} */ (cell);
    if (obj.roll && typeof obj.roll === "object") {
      const label = formatTableRollCell(/** @type {{ exact?: number, min?: number, max?: number, pad?: boolean }} */ (obj.roll));
      return { html: escapeHtml(label), plain: label };
    }
    if (Array.isArray(obj.c)) {
      return renderTableCell(obj.c, lang);
    }
  }
  return { html: "", plain: "" };
}

/**
 * Unwrap a `5etools-uni` table row (`UniAstTableCell[]` or `{ t: "row", cells: UniAstTableCell[] }`).
 * @param {unknown} rawRow
 * @returns {unknown[] | null}
 */
function unwrapTableRow(rawRow) {
  if (Array.isArray(rawRow)) return rawRow;
  if (rawRow && typeof rawRow === "object") {
    const obj = /** @type {Record<string, unknown>} */ (rawRow);
    if (Array.isArray(obj.cells)) return obj.cells;
    if (Array.isArray(obj.row)) return obj.row;
  }
  return null;
}

/**
 * Flatten one header cell (`UniAstInline[]`, AST block, or string) into plain text.
 * @param {unknown} header
 * @param {"en" | "zh"} [lang]
 * @returns {string}
 */
function flattenTableHeader(header, lang = "en") {
  if (Array.isArray(header)) return flattenAstInline(/** @type {UniAstInline[]} */ (header), { lang }).trim();
  if (typeof header === "string") return stripTags(header).trim();
  if (header && typeof header === "object") {
    return flattenAstBlocks([/** @type {UniAstBlock} */ (header)], { lang }).trim();
  }
  return "";
}

/**
 * Extract roll formula from `headers[0]` (e.g. `["d100"]` -> `"1d100"`, `["2d6"]` -> `"2d6"`).
 * @param {unknown} headers
 * @returns {string}
 */
function parseFormulaFromHeader(headers) {
  if (!Array.isArray(headers) || headers.length === 0) return "";
  const first = flattenTableHeader(headers[0]);
  const match = DICE_FORMULA_RE.exec(first);
  if (!match) return "";
  const raw = match[1].replace(/\s+/g, "");
  return /^d\d/i.test(raw) ? `1${raw.toLowerCase()}` : raw.toLowerCase();
}

/**
 * Render optional raw string `stats.intro` array safely to HTML paragraphs.
 * @param {unknown} rawIntro
 * @returns {string}
 */
function renderIntroHtml(rawIntro) {
  if (!Array.isArray(rawIntro) || rawIntro.length === 0) return "";
  return rawIntro
    .map(entry => {
      if (typeof entry === "string" && entry.trim()) {
        return `<p>${escapeHtml(stripTags(entry).trim())}</p>`;
      }
      if (entry && typeof entry === "object" && typeof (/** @type {Record<string, unknown>} */ (entry)).t === "string") {
        return renderAstBlocks([/** @type {UniAstBlock} */ (entry)]);
      }
      return "";
    })
    .filter(Boolean)
    .join("\n");
}

/**
 * Convert a `5etools-uni` `GenericEntityShardRecord` (`prop === "table"`) into a standard Foundry V13 `RollTable`.
 * @param {GenericEntityShardRecord} record
 * @param {GenericItemConversionOptions} options
 * @returns {TableConversionResult}
 */
export function convertTableRecord(record, options) {
  if (!record || typeof record !== "object" || !record.identity || !record.uni) {
    throw new Error("convertTableRecord requires a valid GenericEntityShardRecord with identity and uni.");
  }
  const snapshotId = typeof options?.snapshotId === "string" ? options.snapshotId.trim() : "";
  if (!snapshotId) {
    throw new Error("convertTableRecord requires a non-empty options.snapshotId.");
  }

  const uni = record.uni;
  const stats = uni.stats ?? {};
  const enText = uni.text?.en ?? null;
  const zhText = uni.text?.zh ?? null;
  if (!enText && !zhText) {
    throw new Error(`Table "${record.identity.key}" has neither English nor Chinese text.`);
  }

  const descLang = sourceLanguage(uni.text, options.descriptionLanguage);
  const enTable = extractTableAstNode(enText);
  const zhTable = extractTableAstNode(zhText);

  /** @type {ConversionNotice[]} */
  const warnings = [];
  /** @type {string[]} */
  const degradationReasons = [];
  const degraded = false;

  const englishName = record.identity.englishName;
  const chineseName = record.identity.chineseName;
  const displayName = stripTags(
    formatDisplayName({ englishName, chineseName, nameMode: options.nameMode ?? "zh" })
      || enText?.name || zhText?.name || "",
  ).trim();

  const headerFormula = parseFormulaFromHeader(enTable?.headers) || parseFormulaFromHeader(zhTable?.headers);
  const isD100 = /d100\b/i.test(headerFormula);

  const enRows = enTable?.rows ?? [];
  const zhRows = zhTable?.rows ?? [];
  const parsedRows = Array.from({ length: Math.max(enRows.length, zhRows.length) }, (_, idx) => {
    const enCells = unwrapTableRow(enRows[idx]);
    const zhCells = unwrapTableRow(zhRows[idx]);
    const useEn = descLang === "en" ? Boolean(enCells?.length) || !zhCells?.length : !zhCells?.length && Boolean(enCells?.length);
    return { enCells, cells: (useEn ? enCells : zhCells) ?? [], useEn };
  });

  const missingFields = new Set();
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
    const headers = (parsedRows[idx].useEn ? enTable : zhTable)?.headers ?? [];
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
      const headerLabel = flattenTableHeader(headers[colIdx], lang);
      const headerPrefix = valueCells.length > 1 && headerLabel
        ? `<strong>${escapeHtml(headerLabel)}${lang === "zh" ? "：" : ": "}</strong>`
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

  const captionEnAst = enText?.caption ?? enTable?.caption;
  const captionZhAst = zhText?.caption ?? zhTable?.caption;
  const captionEn = Array.isArray(captionEnAst) ? renderAstInline(captionEnAst, { lang: "en" }) : "";
  const captionZh = Array.isArray(captionZhAst) ? renderAstInline(captionZhAst, { lang: "zh" }) : "";
  const introHtml = renderIntroHtml(stats.intro);
  const enDesc = [captionEn ? `<p>${captionEn}</p>` : "", introHtml].filter(Boolean).join("\n");
  const zhDesc = [captionZh ? `<p>${captionZh}</p>` : "", !enText ? introHtml : ""].filter(Boolean).join("\n");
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
        automationSource: enText ? "english-structured" : "chinese-structured",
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
 * Format `action` `stats.time` array into concise display text.
 * @param {unknown} rawTime
 * @param {"en"|"zh"} lang
 * @returns {string}
 */
function formatActionTime(rawTime, lang) {
  /** @type {Record<string,string>} */
  const cnUnits = { action: "动作", bonus: "附赠动作", reaction: "反应", round: "轮", minute: "分钟", hour: "小时", day: "天" };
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
 * Convert a `5etools-uni` `GenericEntityShardRecord` (`prop === "action"` or `prop === "condition"`, including `disease` / `status`)
 * into a standard Foundry V13 `JournalEntry` document.
 * @param {GenericEntityShardRecord} record
 * @param {GenericItemConversionOptions} options
 * @returns {JournalConversionResult}
 */
export function convertJournalRecord(record, options) {
  if (!record || typeof record !== "object" || !record.identity || !record.uni) {
    throw new Error("convertJournalRecord requires a valid GenericEntityShardRecord with identity and uni.");
  }
  const snapshotId = typeof options?.snapshotId === "string" ? options.snapshotId.trim() : "";
  if (!snapshotId) {
    throw new Error("convertJournalRecord requires a non-empty options.snapshotId.");
  }

  const uni = record.uni;
  const stats = uni.stats ?? {};
  const enText = uni.text?.en ?? null;
  const zhText = uni.text?.zh ?? null;
  if (!enText && !zhText) {
    throw new Error(`Journal entity "${record.identity.key}" has neither English nor Chinese text.`);
  }

  const prop = record.identity.prop;
  /** @type {ConversionNotice[]} */
  const warnings = [];
  /** @type {string[]} */
  const degradationReasons = [];
  const degraded = false;

  const englishName = record.identity.englishName;
  const chineseName = record.identity.chineseName;
  const displayName = stripTags(
    formatDisplayName({ englishName, chineseName, nameMode: options.nameMode ?? "zh" })
      || enText?.name || zhText?.name || "",
  ).trim();

  const descLang = sourceLanguage(uni.text, options.descriptionLanguage);
  /** @param {UniLocalizedText | null} textSide @param {"en" | "zh"} lang */
  const renderPage = (textSide, lang) => {
    if (!textSide) return "";
    const parts = [];
    const zh = lang === "zh";
    if (prop === "action") {
      const time = formatActionTime(stats.time, lang);
      if (time) parts.push(`<p><strong>${zh ? "动作消耗：" : "Action Time: "}</strong>${escapeHtml(time)}</p>`);
    } else if (prop === "condition") {
      const sub = record.subprop || record.identity.subprop || "condition";
      const category = sub === "disease" ? (zh ? "疾病" : "Disease") : sub === "status" ? (zh ? "状态效果" : "Status") : (zh ? "状态" : "Condition");
      parts.push(`<p><strong>${zh ? "类别：" : "Category: "}</strong>${category}</p>`);
    }
    parts.push(renderAstBlocks(textSide.entries, { lang }));
    return parts.filter(Boolean).join("\n");
  };

  const enBody = renderAstBlocks(enText?.entries, { lang: "en" });
  const zhBody = renderAstBlocks(zhText?.entries, { lang: "zh" });
  const body = selectBilingualHtml(enBody, zhBody, descLang);
  const selected = selectBilingualHtml(renderPage(enText, "en"), renderPage(zhText, "zh"), body.html ? body.usedLanguage : descLang);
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
        missingSourceFields: missingSourceText(uni.text, enBody, zhBody),
        automationSource: enText ? "english-structured" : "chinese-structured",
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
