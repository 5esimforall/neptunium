// @ts-check

/** @typedef {import('../../../../types/snapshot.d.ts').PairingAuditRow} PairingAuditRow */

/**
 * Deterministic code-point comparator for audit row fields.
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
function compareCodePoints(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Compare two pairing audit rows deterministically.
 * @param {PairingAuditRow} a
 * @param {PairingAuditRow} b
 * @returns {number}
 */
export function compareAuditRows(a, b) {
  return compareCodePoints(a.library, b.library)
    || compareCodePoints(a.source, b.source)
    || compareCodePoints(a.prop, b.prop)
    || compareCodePoints(a.status, b.status)
    || compareCodePoints(a.englishName, b.englishName)
    || compareCodePoints(a.chineseName, b.chineseName)
    || compareCodePoints(a.reason, b.reason);
}

/**
 * Escape a field according to RFC-4180 CSV rules.
 * @param {string} field
 * @returns {string}
 */
export function csvCell(field) {
  if (/[",\r\n]/.test(field)) {
    return `"${field.replace(/"/g, '""')}"`;
  }
  return field;
}

/**
 * Serialize audit rows as UTF-8 CSV with BOM for clean spreadsheet review.
 * @param {readonly PairingAuditRow[]} rows
 * @returns {string}
 */
export function formatAuditCsv(rows) {
  const header = ["library", "source", "prop", "chineseName", "englishName", "status", "reason"]
    .map(csvCell)
    .join(",");
  const lines = rows.map(row =>
    [row.library, row.source, row.prop, row.chineseName, row.englishName, row.status, row.reason]
      .map(val => csvCell(String(val ?? "")))
      .join(","),
  );
  return `\uFEFF${[header, ...lines].join("\n")}\n`;
}

/**
 * Parse an RFC-4180 CSV document produced by `formatAuditCsv`.
 * @param {string} rawText
 * @returns {PairingAuditRow[]}
 */
export function parseAuditCsv(rawText) {
  const text = rawText.replace(/^\uFEFF/, "");
  /** @type {string[][]} */
  const rows = [];
  /** @type {string[]} */
  let currentRow = [];
  let currentCell = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          currentCell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        currentCell += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      currentRow.push(currentCell);
      currentCell = "";
    } else if (ch === "\n") {
      currentRow.push(currentCell);
      rows.push(currentRow);
      currentRow = [];
      currentCell = "";
    } else if (ch !== "\r") {
      currentCell += ch;
    }
  }
  if (currentCell.length > 0 || currentRow.length > 0) {
    currentRow.push(currentCell);
    rows.push(currentRow);
  }

  return rows.slice(1)
    .filter(cols => cols.length >= 7)
    .map(cols => ({
      library: /** @type {PairingAuditRow["library"]} */ (cols[0]),
      source: cols[1],
      prop: cols[2],
      chineseName: cols[3],
      englishName: cols[4],
      status: /** @type {PairingAuditRow["status"]} */ (cols[5]),
      reason: cols[6],
    }));
}
