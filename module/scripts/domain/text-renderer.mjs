// @ts-check

/** @typedef {import('../../../types/fiveetools.d.ts').Raw5etoolsSpell} Raw5etoolsSpell */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellDescriptionLanguage} SpellDescriptionLanguage */
/** @typedef {import('../../../types/snapshot.d.ts').SpellShardRecord} SpellShardRecord */

/** @typedef {"en" | "zh"} RenderLanguage */

const SAFE_ROLL_FORMULA_RE = /^[0-9dDkKhHlLrRxXoO+\-*/().\s@a-zA-Z]+$/;

const REFERENCE_STYLE_TAGS = {
  spell: /** @param {string} text */ text => `<em>${text}</em>`,
  condition: /** @param {string} text */ text => `<strong>${text}</strong>`,
  status: /** @param {string} text */ text => `<strong>${text}</strong>`,
};

const ABILITY_LABELS = {
  str: { en: "Strength", zh: "力量" },
  dex: { en: "Dexterity", zh: "敏捷" },
  con: { en: "Constitution", zh: "体质" },
  int: { en: "Intelligence", zh: "智力" },
  wis: { en: "Wisdom", zh: "感知" },
  cha: { en: "Charisma", zh: "魅力" },
};

const ATK_COMBO_LABELS = {
  mw: { en: "Melee Weapon Attack:", zh: "近战武器攻击：" },
  rw: { en: "Ranged Weapon Attack:", zh: "远程武器攻击：" },
  ms: { en: "Melee Spell Attack:", zh: "近战法术攻击：" },
  rs: { en: "Ranged Spell Attack:", zh: "远程法术攻击：" },
  m: { en: "Melee Attack:", zh: "近战攻击：" },
  r: { en: "Ranged Attack:", zh: "远程攻击：" },
  a: { en: "Area Attack:", zh: "区域攻击：" },
  "mw,rw": { en: "Melee or Ranged Weapon Attack:", zh: "近战或远程武器攻击：" },
  "ms,rs": { en: "Melee or Ranged Spell Attack:", zh: "近战或远程法术攻击：" },
  "m,r": { en: "Melee or Ranged Attack:", zh: "近战或远程攻击：" },
};

const ATKR_COMBO_LABELS = {
  m: { en: "Melee Attack Roll:", zh: "近战攻击检定：" },
  r: { en: "Ranged Attack Roll:", zh: "远程攻击检定：" },
  mw: { en: "Melee Weapon Attack Roll:", zh: "近战武器攻击检定：" },
  rw: { en: "Ranged Weapon Attack Roll:", zh: "远程武器攻击检定：" },
  ms: { en: "Melee Spell Attack Roll:", zh: "近战法术攻击检定：" },
  rs: { en: "Ranged Spell Attack Roll:", zh: "远程法术攻击检定：" },
  "m,r": { en: "Melee or Ranged Attack Roll:", zh: "近战或远程攻击检定：" },
  "mw,rw": { en: "Melee or Ranged Weapon Attack Roll:", zh: "近战或远程武器攻击检定：" },
  "ms,rs": { en: "Melee or Ranged Spell Attack Roll:", zh: "近战或远程法术攻击检定：" },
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
 * Normalize tag rendering language to `"en"` or `"zh"`.
 * @param {{ lang?: RenderLanguage }} [options]
 * @returns {RenderLanguage}
 */
function resolveRenderLanguage(options) {
  return options?.lang === "zh" ? "zh" : "en";
}

/**
 * Format 5etools `{@atk ...}` / `{@atkr ...}` shorthand code.
 * @param {string} rawCode
 * @param {Record<string, { en: string, zh: string }>} table
 * @param {RenderLanguage} lang
 * @param {string} fallbackPrefix
 * @returns {string}
 */
function formatAttackTagCode(rawCode, table, lang, fallbackPrefix) {
  const normalized = rawCode
    .split(",")
    .map(part => part.trim().toLowerCase())
    .filter(Boolean)
    .join(",");
  const mapped = table[normalized];
  if (mapped) {
    return `<em>${mapped[lang]}</em>`;
  }
  const tokens = normalized
    .split(",")
    .map(code => table[code]?.[lang]?.replace(/[:：]$/, "") || code)
    .filter(Boolean);
  if (!tokens.length) {
    return `<em>${fallbackPrefix}</em>`;
  }
  const joiner = lang === "zh" ? "或" : " or ";
  const suffix = lang === "zh" ? "：" : ":";
  return `<em>${tokens.join(joiner)}${suffix}</em>`;
}

/**
 * Convert a single `{@tag body}` sequence into Foundry HTML / inline roll text.
 * @param {string} tag
 * @param {string} body
 * @param {{ lang?: RenderLanguage }} [options]
 * @returns {string}
 */
function formatTag(tag, body, options = {}) {
  const lang = resolveRenderLanguage(options);
  const parts = body ? splitTopLevelPipes(body) : [""];
  switch (tag) {
    case "b":
    case "bold":
      return `<strong>${renderInlineText(body, options)}</strong>`;
    case "i":
    case "italic":
      return `<em>${renderInlineText(body, options)}</em>`;
    case "u":
      return `<u>${renderInlineText(body, options)}</u>`;
    case "s":
      return `<s>${renderInlineText(body, options)}</s>`;
    case "sup":
      return `<sup>${renderInlineText(body, options)}</sup>`;
    case "sub":
      return `<sub>${renderInlineText(body, options)}</sub>`;
    case "style":
    case "color":
    case "highlight":
    case "link":
      return renderInlineText(parts[0] ?? "", options);
    case "code":
      return `<code>${escapeHtml(body)}</code>`;
    case "note":
      return `<em>(${renderInlineText(body, options)})</em>`;
    case "footnote":
      return renderInlineText(parts[0] ?? "", options);
    case "hitYourSpellAttack":
      return escapeHtml(parts[0]?.trim() || (lang === "zh" ? "你的法术攻击加值" : "your spell attack modifier"));
    case "dcYourSpellSave":
      return escapeHtml(parts[0]?.trim() || (lang === "zh" ? "你的法术豁免 DC" : "your spell save DC"));
    case "skillCheck": {
      if (parts[2]?.trim()) return escapeHtml(parts[2].trim());
      const tokens = (parts[0] ?? "").trim().split(/\s+/).filter(Boolean);
      const rawBonus = tokens.length > 1 ? tokens.pop() : "";
      const skillRaw = tokens.join(" ");
      const skillLabel = skillRaw.replace(/\b[a-z]/g, ch => ch.toUpperCase());
      return rawBonus
        ? `${escapeHtml(skillLabel)} (${escapeHtml(formatSignedModifier(rawBonus))})`
        : escapeHtml(skillLabel);
    }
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
    case "atk":
      return formatAttackTagCode(parts[0] ?? "", ATK_COMBO_LABELS, lang, lang === "zh" ? "攻击：" : "Attack:");
    case "atkr":
      return formatAttackTagCode(parts[0] ?? "", ATKR_COMBO_LABELS, lang, lang === "zh" ? "攻击检定：" : "Attack Roll:");
    case "h":
      return lang === "zh" ? "<em>命中：</em>" : "<em>Hit:</em> ";
    case "hom":
      return lang === "zh" ? "<em>命中或失手：</em>" : "<em>Hit or Miss:</em> ";
    case "recharge": {
      const threshold = parts[0]?.trim() || "6";
      const minimal = (parts[1]?.trim() ?? "") === "m";
      const rangeText = threshold === "6" ? "6" : `${threshold}–6`;
      const core = lang === "zh" ? `充能 ${rangeText}` : `Recharge ${rangeText}`;
      return minimal ? escapeHtml(core) : escapeHtml(`(${core})`);
    }
    case "actSave": {
      const abilityKey = (parts[0]?.trim() ?? "").toLowerCase();
      const ability = ABILITY_LABELS[/** @type {keyof typeof ABILITY_LABELS} */ (abilityKey)];
      const label = ability ? ability[lang] : escapeHtml(parts[0]?.trim() || "");
      return lang === "zh" ? `<em>${label}豁免：</em>` : `<em>${label} Saving Throw:</em>`;
    }
    case "actSaveFail": {
      const ordinal = parts[0]?.trim();
      if (ordinal) {
        return lang === "zh"
          ? `<em>失败（${escapeHtml(ordinal)}）：</em>`
          : `<em>Failure (${escapeHtml(ordinal)}):</em>`;
      }
      return lang === "zh" ? "<em>失败：</em>" : "<em>Failure:</em>";
    }
    case "actSaveFailBy": {
      const diff = escapeHtml(parts[0]?.trim() || "5");
      return lang === "zh" ? `<em>失败且差值达 ${diff} 或以上：</em>` : `<em>Failure by ${diff} or More:</em>`;
    }
    case "actSaveSuccess":
      return lang === "zh" ? "<em>成功：</em>" : "<em>Success:</em>";
    case "actSaveSuccessOrFail":
      return lang === "zh" ? "<em>失败或成功：</em>" : "<em>Failure or Success:</em>";
    case "actTrigger":
      return lang === "zh" ? "<em>触发：</em>" : "<em>Trigger:</em>";
    case "actResponse":
      return lang === "zh" ? "<em>响应：</em>" : "<em>Response:</em>";
    case "quickref":
      return renderInlineText((parts[4] || parts[0] || "").trim(), options);
    case "book":
    case "adventure":
    case "filter":
      return renderInlineText((parts[0] || "").trim(), options);
    case "classFeature":
    case "subclassFeature":
      return renderInlineText((parts[5] || parts[0] || "").trim(), options);
    default: {
      const displayText = renderInlineText((parts[2] || parts[0] || "").trim(), options);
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
 * @param {{ lang?: RenderLanguage }} [options]
 * @returns {string}
 */
export function renderInlineText(input, options = {}) {
  const rawStr = typeof input === "string" ? input : String(input ?? "");
  if (!rawStr) return "";
  const text = rawStr.replace(
    /@(?:spell|item|class|feat|monster|condition|variantrule|action|sense|skill)\[([^|\]]+)(?:\|[^|\]]*)?(?:\|([^\]]+))?\]/gi,
    (_, first, third) => String(third || first || "").trim(),
  );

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
      out += formatTag(tag, body, options);
    }

    cursor = closeIdx + 1;
  }

  return out;
}

/**
 * Strip 5etools `{@tag ...}` inline markup into plain readable text without HTML wrappers or inline roll brackets.
 * @param {unknown} input
 * @param {{lang?: RenderLanguage}} [options]
 * @returns {string}
 */
export function stripTags(input, options = {}) {
  const zh = options.lang === "zh";
  const rawStr = typeof input === "string" ? input : String(input ?? "");
  if (!rawStr) return "";
  const text = rawStr.replace(
    /@(?:spell|item|class|feat|monster|condition|variantrule|action|sense|skill)\[([^|\]]+)(?:\|[^|\]]*)?(?:\|([^\]]+))?\]/gi,
    (_, first, third) => String(third || first || "").trim(),
  );

  let out = "";
  let cursor = 0;

  while (cursor < text.length) {
    const tagStart = text.indexOf("{@", cursor);
    if (tagStart === -1) {
      out += text.slice(cursor);
      break;
    }

    if (tagStart > cursor) {
      out += text.slice(cursor, tagStart);
    }

    const closeIdx = findClosingBrace(text, tagStart);
    if (closeIdx === -1) {
      out += text.slice(tagStart);
      break;
    }

    const inner = text.slice(tagStart + 2, closeIdx);
    const spaceMatch = /\s/.exec(inner);
    const tag = spaceMatch ? inner.slice(0, spaceMatch.index) : inner.trim();
    const body = spaceMatch ? inner.slice(spaceMatch.index + 1) : "";

    if (!tag || !/^[a-zA-Z0-9_]+$/.test(tag)) {
      out += text.slice(tagStart, closeIdx + 1);
      cursor = closeIdx + 1;
      continue;
    }

    const parts = splitTopLevelPipes(body);
    switch (tag) {
      case "damage":
      case "dice":
      case "d20":
        out += stripTags((parts[1] || parts[0] || "").trim(), options);
        break;
      case "scaledamage":
      case "scaledice":
        out += stripTags((parts[2] || parts[0] || "").trim(), options);
        break;
      case "atk":
      case "atkr":
      case "actSave":
      case "actSaveFail":
      case "actSaveSuccess":
        out += formatTag(tag, body, options).replace(/<[^>]+>/g, "");
        break;
      case "hit":
        out += formatSignedModifier((parts[0] || "").trim());
        break;
      case "hitYourSpellAttack":
        out += (parts[0] || (zh ? "你的法术攻击调整值" : "your spell attack modifier")).trim();
        break;
      case "dc":
        out += `DC ${(parts[0] || "").trim()}`.trim();
        break;
      case "dcYourSpellSave":
        out += (parts[0] || (zh ? "你的法术豁免 DC" : "your spell save DC")).trim();
        break;
      case "h":
        out += zh ? "命中：" : "Hit: ";
        break;
      case "hom":
        out += zh ? "命中或失手：" : "Hit or Miss: ";
        break;
      case "recharge": {
        const threshold = parts[0]?.trim() || "6";
        const minimal = (parts[1]?.trim() ?? "") === "m";
        const rangeText = threshold === "6" ? "6" : `${threshold}–6`;
        const label = `${zh ? "充能" : "Recharge"} ${rangeText}`;
        out += minimal ? label : `(${label})`;
        break;
      }
      case "b":
      case "bold":
      case "i":
      case "italic":
      case "s":
      case "strike":
      case "u":
      case "underline":
      case "note":
      case "footnote":
        out += stripTags(parts[0] ?? "", options);
        break;
      case "quickref":
        out += stripTags((parts[4] || parts[0] || "").trim(), options);
        break;
      case "book":
      case "adventure":
      case "filter":
        out += stripTags((parts[0] || "").trim(), options);
        break;
      case "classFeature":
      case "subclassFeature":
        out += stripTags((parts[5] || parts[0] || "").trim(), options);
        break;
      default:
        out += stripTags((parts[2] || parts[0] || "").trim(), options);
        break;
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
 * @param {{ lang?: RenderLanguage }} [options]
 * @returns {string}
 */
function renderTableCell(cell, headingLevel, options = {}) {
  if (cell === null || cell === undefined) return "";
  if (typeof cell === "string") return renderInlineText(cell, options);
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
        chunks.push(renderInlineText(obj.entry, options));
      } else if (obj.entry) {
        chunks.push(renderEntryNode(obj.entry, headingLevel, options));
      }
      if (Array.isArray(obj.entries)) {
        chunks.push(renderEntries(obj.entries, { headingLevel, lang: options.lang }));
      }
      return chunks.join(" ").trim();
    }
    return renderEntryNode(obj, headingLevel, options);
  }
  return renderEntries(cell, { headingLevel, lang: options.lang });
}

/**
 * Render a single `list` item into an `<li>...</li>` string.
 * @param {unknown} item
 * @param {number} headingLevel
 * @param {{ lang?: RenderLanguage }} [options]
 * @returns {string}
 */
function renderListItem(item, headingLevel, options = {}) {
  if (typeof item === "string") {
    return `<li>${renderInlineText(item, options)}</li>`;
  }
  if (!item || typeof item !== "object" || Array.isArray(item)) {
    return "";
  }
  const obj = /** @type {Record<string, unknown>} */ (item);
  if (obj.type === "list") {
    return `<li>${renderEntryNode(obj, headingLevel, options)}</li>`;
  }
  const nameHtml = typeof obj.name === "string" && obj.name.trim()
    ? `<strong>${renderInlineText(obj.name.trim(), options)}</strong> `
    : "";

  let bodyHtml = "";
  if (typeof obj.entry === "string") {
    bodyHtml = renderInlineText(obj.entry, options);
  } else if (obj.entry) {
    bodyHtml = renderEntryNode(obj.entry, headingLevel, options);
  } else if (Array.isArray(obj.entries)) {
    if (obj.entries.length === 1 && typeof obj.entries[0] === "string") {
      bodyHtml = renderInlineText(obj.entries[0], options);
    } else {
      bodyHtml = renderEntries(obj.entries, { headingLevel, lang: options.lang });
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
 * @param {{ lang?: RenderLanguage }} [options]
 * @returns {string}
 */
function renderEntryNode(node, headingLevel, options = {}) {
  if (node === null || node === undefined) return "";
  if (typeof node === "string") {
    const trimmed = node.trim();
    return trimmed ? `<p>${renderInlineText(node, options)}</p>` : "";
  }
  if (Array.isArray(node)) {
    return node.map(child => renderEntryNode(child, headingLevel, options)).join("");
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
        ? `<h${hLevel}>${renderInlineText(obj.name.trim(), options)}</h${hLevel}>`
        : "";
      const body = renderEntries(obj.entries, { headingLevel: nextHeading, lang: options.lang });
      return `${heading}${body}`;
    }
    case "list": {
      const style = typeof obj.style === "string" ? obj.style.toLowerCase() : "";
      const tag = style.includes("decimal") || style.includes("ordered") || style.includes("numbered") ? "ol" : "ul";
      const items = Array.isArray(obj.items)
        ? obj.items.map(item => renderListItem(item, nextHeading, options)).join("")
        : "";
      return items ? `<${tag}>${items}</${tag}>` : "";
    }
    case "item":
      return `<ul>${renderListItem(obj, nextHeading, options)}</ul>`;
    case "table": {
      const caption = typeof obj.caption === "string" && obj.caption.trim()
        ? `<caption>${renderInlineText(obj.caption.trim(), options)}</caption>`
        : "";
      const colLabels = Array.isArray(obj.colLabels) ? obj.colLabels : [];
      const thead = colLabels.length
        ? `<thead><tr>${colLabels.map(lbl => `<th>${renderInlineText(lbl, options)}</th>`).join("")}</tr></thead>`
        : "";
      const rows = Array.isArray(obj.rows) ? obj.rows : [];
      const tbody = rows.length
        ? `<tbody>${rows.map(row => {
          const cells = Array.isArray(row)
            ? row
            : (row && typeof row === "object" && Array.isArray(/** @type {Record<string, unknown>} */ (row).row)
              ? /** @type {unknown[]} */ (/** @type {Record<string, unknown>} */ (row).row)
              : []);
          return `<tr>${cells.map(cell => `<td>${renderTableCell(cell, nextHeading, options)}</td>`).join("")}</tr>`;
        }).join("")}</tbody>`
        : "";
      return `<table>${caption}${thead}${tbody}</table>`;
    }
    case "quote": {
      const body = renderEntries(obj.entries, { headingLevel: nextHeading, lang: options.lang });
      const by = typeof obj.by === "string" && obj.by.trim()
        ? `<footer>— <cite>${renderInlineText(obj.by.trim(), options)}</cite></footer>`
        : "";
      return `<blockquote>${body}${by}</blockquote>`;
    }
    case "inset":
    case "insetReadaloud": {
      const heading = typeof obj.name === "string" && obj.name.trim()
        ? `<h${hLevel}>${renderInlineText(obj.name.trim(), options)}</h${hLevel}>`
        : "";
      const body = renderEntries(obj.entries, { headingLevel: nextHeading, lang: options.lang });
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
        parts.push(`<h${hLevel}>${renderInlineText(obj.name.trim(), options)}</h${hLevel}>`);
      }
      if (typeof obj.entry === "string") {
        parts.push(`<p>${renderInlineText(obj.entry, options)}</p>`);
      } else if (obj.entry) {
        parts.push(renderEntryNode(obj.entry, nextHeading, options));
      }
      if (Array.isArray(obj.entries)) {
        parts.push(renderEntries(obj.entries, { headingLevel: nextHeading, lang: options.lang }));
      }
      if (Array.isArray(obj.items)) {
        parts.push(`<ul>${obj.items.map(item => renderListItem(item, nextHeading, options)).join("")}</ul>`);
      }
      return parts.join("");
    }
  }
}

/**
 * Render a 5etools `entries` / `entriesHigherLevel` array into Foundry HTML.
 * @param {unknown} entries
 * @param {{ headingLevel?: number, lang?: RenderLanguage }} [options]
 * @returns {string}
 */
export function renderEntries(entries, options = {}) {
  if (entries === null || entries === undefined) return "";
  const headingLevel = options.headingLevel ?? 4;
  const inlineOptions = { lang: options.lang };
  if (Array.isArray(entries)) {
    return entries.map(node => renderEntryNode(node, headingLevel, inlineOptions)).join("");
  }
  return renderEntryNode(entries, headingLevel, inlineOptions);
}

/**
 * Render one language side of a 5etools spell (`entries` + `entriesHigherLevel`).
 * @param {Raw5etoolsSpell | null | undefined} spell
 * @param {RenderLanguage} lang
 * @returns {string}
 */
function renderSingleSpellHtml(spell, lang) {
  if (!spell) return "";
  const mainHtml = renderEntries(spell.entries, { headingLevel: 4, lang });
  const higherHtml = renderEntries(spell.entriesHigherLevel, { headingLevel: 4, lang });
  return `${mainHtml}${higherHtml}`;
}

/**
 * Limit a presentation preference to the sides that actually exist (also when both bodies are empty).
 * @param {{ english?: unknown, chinese?: unknown }} sides
 * @param {SpellDescriptionLanguage} [requested]
 * @returns {SpellDescriptionLanguage}
 */
export function sourceLanguage({ english, chinese }, requested = "zh") {
  return english && !chinese ? "en" : chinese && !english ? "zh" : requested;
}

/** Identify missing bodies on sides that exist; pairingStatus already explains an absent side.
 * @param {{ english?: unknown, chinese?: unknown }} sides @param {string} en @param {string} zh
 */
export function missingSourceText(sides, en, zh) {
  return [...(sides.english && !en ? ["englishText"] : []), ...(sides.chinese && !zh ? ["chineseText"] : [])];
}

/**
 * Select rendered HTML according to requested language preference with clean fallback.
 * @param {string} enHtml
 * @param {string} zhHtml
 * @param {SpellDescriptionLanguage} [requested]
 * @returns {{ html: string, usedLanguage: SpellDescriptionLanguage }}
 */
export function selectBilingualHtml(enHtml, zhHtml, requested = "zh") {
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

/**
 * Render spell HTML description according to requested language preference with clean fallback.
 * @param {Pick<SpellShardRecord, "english" | "chinese">} record
 * @param {{ descriptionLanguage?: SpellDescriptionLanguage }} [options]
 * @returns {{ html: string, usedLanguage: SpellDescriptionLanguage, missingText: string[] }}
 */
export function renderSpellDescription(record, options = {}) {
  const requested = sourceLanguage(record, options.descriptionLanguage);
  const zhHtml = renderSingleSpellHtml(record?.chinese, "zh");
  const enHtml = renderSingleSpellHtml(record?.english, "en");
  return { ...selectBilingualHtml(enHtml, zhHtml, requested), missingText: missingSourceText(record, enHtml, zhHtml) };
}
