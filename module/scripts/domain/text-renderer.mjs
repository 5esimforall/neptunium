// @ts-check

/** @typedef {import('../../../types/fiveetools.d.ts').Raw5etoolsSpell} Raw5etoolsSpell */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellDescriptionLanguage} SpellDescriptionLanguage */
/** @typedef {import('../../../types/snapshot.d.ts').SpellShardRecord} SpellShardRecord */

const SAFE_ROLL_FORMULA_RE = /^[0-9dDkKhHlLrRxXoO+\-*/().\s@a-zA-Z]+$/;

const REFERENCE_STYLE_TAGS = {
  spell: /** @param {string} text */ text => `<em>${text}</em>`,
  condition: /** @param {string} text */ text => `<strong>${text}</strong>`,
  status: /** @param {string} text */ text => `<strong>${text}</strong>`,
};

/**
 * Escape HTML special characters in plain text or attributes.
 * @param {unknown} value
 * @returns {string}
 */
export function escapeHtml(value) {
  const str = typeof value === "string" ? value : String(value ?? "");
  return str
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/**
 * Split a 5etools tag payload on top-level `|` separators (ignoring pipes inside nested `{...}`).
 * @param {string} payload
 * @returns {string[]}
 */
function splitTopLevelPipes(payload) {
  /** @type {string[]} */
  const parts = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < payload.length; i += 1) {
    const ch = payload[i];
    if (ch === "{") {
      depth += 1;
    } else if (ch === "}" && depth > 0) {
      depth -= 1;
    } else if (ch === "|" && depth === 0) {
      parts.push(payload.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(payload.slice(start));
  return parts;
}

/**
 * Check if an expression is a clean Foundry inline roll formula without semicolons.
 * @param {string} expr
 * @returns {boolean}
 */
function isSafeRollFormula(expr) {
  const trimmed = expr.trim();
  return trimmed.length > 0 && !trimmed.includes(";") && SAFE_ROLL_FORMULA_RE.test(trimmed);
}

/**
 * Format `{@hit ...}` / `{@d20 ...}` values with a leading `+` for unsigned numbers.
 * @param {string} rawValue
 * @returns {string}
 */
function formatSignedModifier(rawValue) {
  const trimmed = rawValue.trim();
  if (/^\d/.test(trimmed)) {
    return `+${trimmed}`;
  }
  return trimmed;
}

/**
 * Convert a single `{@tag body}` sequence into Foundry HTML / inline roll text.
 * @param {string} tag
 * @param {string} body
 * @returns {string}
 */
function formatTag(tag, body) {
  const parts = body ? splitTopLevelPipes(body) : [""];
  switch (tag) {
    case "b":
      return `<strong>${renderInlineText(body)}</strong>`;
    case "i":
      return `<em>${renderInlineText(body)}</em>`;
    case "u":
      return `<u>${renderInlineText(body)}</u>`;
    case "s":
      return `<s>${renderInlineText(body)}</s>`;
    case "code":
      return `<code>${escapeHtml(body)}</code>`;
    case "note":
      return `<em>(${renderInlineText(body)})</em>`;
    case "damage":
    case "dice": {
      const expr = parts[0]?.trim() ?? "";
      const display = parts[1]?.trim() ?? "";
      if ((!display || display === expr) && isSafeRollFormula(expr)) {
        return `[[/r ${expr}]]`;
      }
      return escapeHtml(display || expr);
    }
    case "scaledamage":
    case "scaledice": {
      const base = parts[0]?.trim() ?? "";
      const inc = parts[2]?.trim() ?? "";
      const display = parts[3]?.trim() ?? "";
      if (display) {
        return escapeHtml(display);
      }
      const target = inc || base;
      if (isSafeRollFormula(target)) {
        return `[[/r ${target}]]`;
      }
      return escapeHtml(target);
    }
    case "hit":
    case "d20": {
      const display = parts[1]?.trim() || formatSignedModifier(parts[0] ?? "");
      return escapeHtml(display);
    }
    case "dc": {
      const display = parts[1]?.trim() || parts[0]?.trim() || "";
      return `DC ${escapeHtml(display)}`;
    }
    case "chance": {
      const pct = parts[0]?.trim() ?? "";
      const display = parts[1]?.trim() || (pct ? `${pct}%` : "");
      return escapeHtml(display);
    }
    case "quickref":
      return escapeHtml((parts[4] || parts[0] || "").trim());
    case "book":
    case "adventure":
    case "filter":
      return escapeHtml((parts[0] || "").trim());
    case "classFeature":
    case "subclassFeature":
      return escapeHtml((parts[5] || parts[0] || "").trim());
    default: {
      const displayText = escapeHtml((parts[2] || parts[0] || "").trim());
      const formatter = REFERENCE_STYLE_TAGS[/** @type {keyof typeof REFERENCE_STYLE_TAGS} */ (tag)];
      return formatter ? formatter(displayText) : displayText;
    }
  }
}

/**
 * Find the matching closing brace `}` for `{@` starting at `openIndex`.
 * Returns `-1` when braces are unbalanced.
 * @param {string} text
 * @param {number} openIndex
 * @returns {number}
 */
function findClosingBrace(text, openIndex) {
  let depth = 0;
  for (let i = openIndex; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === "{") {
      depth += 1;
    } else if (ch === "}") {
      depth -= 1;
      if (depth === 0) {
        return i;
      }
    }
  }
  return -1;
}

/**
 * Render inline 5etools markup (`{@damage ...}`, `{@b ...}`, etc.) into safe HTML.
 * Uses balanced brace scanning so nested tags never trigger fragile regex backtracking.
 * @param {unknown} input
 * @returns {string}
 */
export function renderInlineText(input) {
  const text = typeof input === "string" ? input : String(input ?? "");
  if (!text) return "";

  let out = "";
  let cursor = 0;

  while (cursor < text.length) {
    const tagStart = text.indexOf("{@", cursor);
    if (tagStart === -1) {
      out += escapeHtml(text.slice(cursor));
      break;
    }

    if (tagStart > cursor) {
      out += escapeHtml(text.slice(cursor, tagStart));
    }

    const closeIdx = findClosingBrace(text, tagStart);
    if (closeIdx === -1) {
      out += escapeHtml(text.slice(tagStart));
      break;
    }

    const inner = text.slice(tagStart + 2, closeIdx);
    const spaceMatch = /\s/.exec(inner);
    const tag = spaceMatch ? inner.slice(0, spaceMatch.index) : inner.trim();
    const body = spaceMatch ? inner.slice(spaceMatch.index + 1) : "";

    if (!tag || !/^[a-zA-Z0-9_]+$/.test(tag)) {
      out += escapeHtml(text.slice(tagStart, closeIdx + 1));
    } else {
      out += formatTag(tag, body);
    }

    cursor = closeIdx + 1;
  }

  return out;
}

/**
 * Format a `table` `{ type: "cell", roll }` numeric/range cell.
 * @param {Record<string, unknown>} roll
 * @returns {string}
 */
function formatTableRollCell(roll) {
  const pad = roll.pad === true;
  /** @param {number} n */
  const fmt = n => (pad ? (n === 100 ? "00" : String(n).padStart(2, "0")) : String(n));

  if (typeof roll.exact === "number") {
    return escapeHtml(fmt(roll.exact));
  }
  if (typeof roll.min === "number" && typeof roll.max === "number") {
    return escapeHtml(`${fmt(roll.min)}–${fmt(roll.max)}`);
  }
  if (typeof roll.min === "number") {
    return escapeHtml(`${fmt(roll.min)}+`);
  }
  return "";
}

/**
 * Render a single table cell value (string, number, `cell` object, or nested entry).
 * @param {unknown} cell
 * @param {number} headingLevel
 * @returns {string}
 */
function renderTableCell(cell, headingLevel) {
  if (cell === null || cell === undefined) return "";
  if (typeof cell === "string") return renderInlineText(cell);
  if (typeof cell === "number" || typeof cell === "boolean") return escapeHtml(String(cell));
  if (typeof cell === "object" && !Array.isArray(cell)) {
    const obj = /** @type {Record<string, unknown>} */ (cell);
    if (obj.type === "cell") {
      /** @type {string[]} */
      const chunks = [];
      if (obj.roll && typeof obj.roll === "object" && !Array.isArray(obj.roll)) {
        const formatted = formatTableRollCell(/** @type {Record<string, unknown>} */ (obj.roll));
        if (formatted) chunks.push(formatted);
      }
      if (typeof obj.entry === "string") {
        chunks.push(renderInlineText(obj.entry));
      } else if (obj.entry) {
        chunks.push(renderEntryNode(obj.entry, headingLevel));
      }
      if (Array.isArray(obj.entries)) {
        chunks.push(renderEntries(obj.entries, { headingLevel }));
      }
      return chunks.join(" ").trim();
    }
    return renderEntryNode(obj, headingLevel);
  }
  return renderEntries(cell, { headingLevel });
}

/**
 * Render a single `list` item into an `<li>...</li>` string.
 * @param {unknown} item
 * @param {number} headingLevel
 * @returns {string}
 */
function renderListItem(item, headingLevel) {
  if (typeof item === "string") {
    return `<li>${renderInlineText(item)}</li>`;
  }
  if (!item || typeof item !== "object" || Array.isArray(item)) {
    return "";
  }
  const obj = /** @type {Record<string, unknown>} */ (item);
  if (obj.type === "list") {
    return `<li>${renderEntryNode(obj, headingLevel)}</li>`;
  }
  const nameHtml = typeof obj.name === "string" && obj.name.trim()
    ? `<strong>${renderInlineText(obj.name.trim())}</strong> `
    : "";

  let bodyHtml = "";
  if (typeof obj.entry === "string") {
    bodyHtml = renderInlineText(obj.entry);
  } else if (obj.entry) {
    bodyHtml = renderEntryNode(obj.entry, headingLevel);
  } else if (Array.isArray(obj.entries)) {
    if (obj.entries.length === 1 && typeof obj.entries[0] === "string") {
      bodyHtml = renderInlineText(obj.entries[0]);
    } else {
      bodyHtml = renderEntries(obj.entries, { headingLevel });
    }
  }
  return `<li>${nameHtml}${bodyHtml}</li>`;
}

/**
 * Clamp HTML heading tag level cleanly to `h2..h6`.
 * @param {number} level
 * @returns {number}
 */
function clampHeadingLevel(level) {
  return Math.min(6, Math.max(2, Math.trunc(level)));
}

/**
 * Render a single 5etools entry node into HTML.
 * @param {unknown} node
 * @param {number} headingLevel
 * @returns {string}
 */
function renderEntryNode(node, headingLevel) {
  if (node === null || node === undefined) return "";
  if (typeof node === "string") {
    const trimmed = node.trim();
    return trimmed ? `<p>${renderInlineText(node)}</p>` : "";
  }
  if (Array.isArray(node)) {
    return node.map(child => renderEntryNode(child, headingLevel)).join("");
  }
  if (typeof node !== "object") {
    return `<p>${escapeHtml(String(node))}</p>`;
  }

  const obj = /** @type {Record<string, unknown>} */ (node);
  const type = typeof obj.type === "string" ? obj.type : "";
  const hLevel = clampHeadingLevel(headingLevel);
  const nextHeading = clampHeadingLevel(hLevel + 1);

  switch (type) {
    case "entries": {
      const heading = typeof obj.name === "string" && obj.name.trim()
        ? `<h${hLevel}>${renderInlineText(obj.name.trim())}</h${hLevel}>`
        : "";
      const body = renderEntries(obj.entries, { headingLevel: nextHeading });
      return `${heading}${body}`;
    }
    case "list": {
      const style = typeof obj.style === "string" ? obj.style.toLowerCase() : "";
      const tag = style.includes("decimal") || style.includes("ordered") || style.includes("numbered") ? "ol" : "ul";
      const items = Array.isArray(obj.items)
        ? obj.items.map(item => renderListItem(item, nextHeading)).join("")
        : "";
      return items ? `<${tag}>${items}</${tag}>` : "";
    }
    case "item":
      return `<ul>${renderListItem(obj, nextHeading)}</ul>`;
    case "table": {
      const caption = typeof obj.caption === "string" && obj.caption.trim()
        ? `<caption>${renderInlineText(obj.caption.trim())}</caption>`
        : "";
      const colLabels = Array.isArray(obj.colLabels) ? obj.colLabels : [];
      const thead = colLabels.length
        ? `<thead><tr>${colLabels.map(lbl => `<th>${renderInlineText(lbl)}</th>`).join("")}</tr></thead>`
        : "";
      const rows = Array.isArray(obj.rows) ? obj.rows : [];
      const tbody = rows.length
        ? `<tbody>${rows.map(row => {
          const cells = Array.isArray(row)
            ? row
            : (row && typeof row === "object" && Array.isArray(/** @type {Record<string, unknown>} */ (row).row)
              ? /** @type {unknown[]} */ (/** @type {Record<string, unknown>} */ (row).row)
              : []);
          return `<tr>${cells.map(cell => `<td>${renderTableCell(cell, nextHeading)}</td>`).join("")}</tr>`;
        }).join("")}</tbody>`
        : "";
      return `<table>${caption}${thead}${tbody}</table>`;
    }
    case "quote": {
      const body = renderEntries(obj.entries, { headingLevel: nextHeading });
      const by = typeof obj.by === "string" && obj.by.trim()
        ? `<footer>— <cite>${renderInlineText(obj.by.trim())}</cite></footer>`
        : "";
      return `<blockquote>${body}${by}</blockquote>`;
    }
    case "inset":
    case "insetReadaloud": {
      const heading = typeof obj.name === "string" && obj.name.trim()
        ? `<h${hLevel}>${renderInlineText(obj.name.trim())}</h${hLevel}>`
        : "";
      const body = renderEntries(obj.entries, { headingLevel: nextHeading });
      return `<aside class="neptunium-inset">${heading}${body}</aside>`;
    }
    case "statblock": {
      const name = typeof obj.name === "string" ? obj.name.trim() : "";
      const source = typeof obj.source === "string" ? obj.source.trim() : "";
      if (!name) return "";
      const sourceSuffix = source ? ` (${escapeHtml(source)})` : "";
      return `<aside class="neptunium-statblock"><p><strong>${escapeHtml(name)}</strong>${sourceSuffix}</p></aside>`;
    }
    default: {
      /** @type {string[]} */
      const parts = [];
      if (typeof obj.name === "string" && obj.name.trim()) {
        parts.push(`<h${hLevel}>${renderInlineText(obj.name.trim())}</h${hLevel}>`);
      }
      if (typeof obj.entry === "string") {
        parts.push(`<p>${renderInlineText(obj.entry)}</p>`);
      } else if (obj.entry) {
        parts.push(renderEntryNode(obj.entry, nextHeading));
      }
      if (Array.isArray(obj.entries)) {
        parts.push(renderEntries(obj.entries, { headingLevel: nextHeading }));
      }
      if (Array.isArray(obj.items)) {
        parts.push(`<ul>${obj.items.map(item => renderListItem(item, nextHeading)).join("")}</ul>`);
      }
      return parts.join("");
    }
  }
}

/**
 * Render a 5etools `entries` / `entriesHigherLevel` array into Foundry HTML.
 * @param {unknown} entries
 * @param {{ headingLevel?: number }} [options]
 * @returns {string}
 */
export function renderEntries(entries, options = {}) {
  if (entries === null || entries === undefined) return "";
  const headingLevel = options.headingLevel ?? 4;
  if (Array.isArray(entries)) {
    return entries.map(node => renderEntryNode(node, headingLevel)).join("");
  }
  return renderEntryNode(entries, headingLevel);
}

/**
 * Render one language side of a 5etools spell (`entries` + `entriesHigherLevel`).
 * @param {Raw5etoolsSpell | null | undefined} spell
 * @returns {string}
 */
function renderSingleSpellHtml(spell) {
  if (!spell) return "";
  const mainHtml = renderEntries(spell.entries, { headingLevel: 4 });
  const higherHtml = renderEntries(spell.entriesHigherLevel, { headingLevel: 4 });
  return `${mainHtml}${higherHtml}`;
}

/**
 * Render spell HTML description according to requested language preference with clean fallback.
 * @param {Pick<SpellShardRecord, "english" | "chinese">} record
 * @param {{ descriptionLanguage?: SpellDescriptionLanguage }} [options]
 * @returns {{ html: string, usedLanguage: SpellDescriptionLanguage }}
 */
export function renderSpellDescription(record, options = {}) {
  const requested = options.descriptionLanguage ?? "zh";
  const zhHtml = renderSingleSpellHtml(record?.chinese);
  const enHtml = renderSingleSpellHtml(record?.english);

  if (requested === "bilingual") {
    if (zhHtml && enHtml) {
      return {
        html: `${zhHtml}<hr><section class="neptunium-en-original">${enHtml}</section>`,
        usedLanguage: "bilingual",
      };
    }
    if (zhHtml) return { html: zhHtml, usedLanguage: "zh" };
    if (enHtml) return { html: enHtml, usedLanguage: "en" };
    return { html: "", usedLanguage: "zh" };
  }

  if (requested === "en") {
    if (enHtml) return { html: enHtml, usedLanguage: "en" };
    if (zhHtml) return { html: zhHtml, usedLanguage: "zh" };
    return { html: "", usedLanguage: "en" };
  }

  if (zhHtml) return { html: zhHtml, usedLanguage: "zh" };
  if (enHtml) return { html: enHtml, usedLanguage: "en" };
  return { html: "", usedLanguage: "zh" };
}
