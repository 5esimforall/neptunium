// @ts-check

/** @typedef {import('../../../types/fiveetools.d.ts').UniAstBlock} UniAstBlock */
/** @typedef {import('../../../types/fiveetools.d.ts').UniAstInline} UniAstInline */
/** @typedef {import('../../../types/fiveetools.d.ts').UniAstTableCell} UniAstTableCell */
/** @typedef {import('../../../types/fiveetools.d.ts').UniAstTableRow} UniAstTableRow */
/** @typedef {import('../../../types/fiveetools.d.ts').UniLocalizedText} UniLocalizedText */
/** @typedef {import('../../../types/fiveetools.d.ts').UniRecord} UniRecord */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellDescriptionLanguage} SpellDescriptionLanguage */
/** @typedef {import('../../../types/snapshot.d.ts').SpellShardRecord} SpellShardRecord */

/** @typedef {"en" | "zh"} RenderLanguage */

const SAFE_ROLL_FORMULA_RE = /^[0-9dDkKhHlLrRxXoO+\-*/().\s@a-zA-Z]+$/;

const REFERENCE_STYLE_KINDS = {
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
 * Check if an expression is a clean Foundry inline roll formula without semicolons.
 * @param {string} expr
 * @returns {boolean}
 */
function isSafeRollFormula(expr) {
  const trimmed = expr.trim();
  return trimmed.length > 0 && !trimmed.includes(";") && SAFE_ROLL_FORMULA_RE.test(trimmed);
}

/**
 * Format signed modifier (`5` -> `"+5"`, `"-1"` -> `"-1"`).
 * @param {number | string} rawValue
 * @returns {string}
 */
function formatSignedModifier(rawValue) {
  if (typeof rawValue === "number" && Number.isFinite(rawValue)) {
    return rawValue >= 0 ? `+${rawValue}` : String(rawValue);
  }
  const trimmed = String(rawValue ?? "").trim();
  if (/^\d/.test(trimmed)) return `+${trimmed}`;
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
 * Format attack codes (`["mw"]`, `["mw", "rw"]`) into localized label text.
 * @param {readonly string[]} codes
 * @param {RenderLanguage} lang
 * @returns {string}
 */
function formatAttackCodesText(codes, lang) {
  const normalized = codes
    .map(c => String(c ?? "").trim().toLowerCase())
    .filter(Boolean)
    .join(",");
  const mapped = ATK_COMBO_LABELS[/** @type {keyof typeof ATK_COMBO_LABELS} */ (normalized)];
  if (mapped) return mapped[lang];
  const tokens = normalized
    .split(",")
    .map(code => ATK_COMBO_LABELS[/** @type {keyof typeof ATK_COMBO_LABELS} */ (code)]?.[lang]?.replace(/[:：]$/, "") || code)
    .filter(Boolean);
  if (!tokens.length) return lang === "zh" ? "攻击：" : "Attack:";
  return `${tokens.join(lang === "zh" ? "或" : " or ")}${lang === "zh" ? "：" : ":"}`;
}

/**
 * Format a `5etools-uni` `{ t: "tag" }` fallback inline node.
 * @param {Record<string, unknown>} node
 * @param {RenderLanguage} lang
 * @returns {string}
 */
function formatFallbackTagText(node, lang) {
  const tag = typeof node.tag === "string" ? node.tag : "";
  const args = Array.isArray(node.args) ? node.args.map(a => String(a ?? "").trim()) : [];
  if (tag === "hitYourSpellAttack") {
    return args[0] || (lang === "zh" ? "你的法术攻击加值" : "your spell attack modifier");
  }
  if (tag === "dcYourSpellSave") {
    return args[0] || (lang === "zh" ? "你的法术豁免 DC" : "your spell save DC");
  }
  if (tag === "skillCheck") {
    if (args[2]) return args[2];
    const tokens = (args[0] ?? "").split(/\s+/).filter(Boolean);
    const rawBonus = tokens.length > 1 ? tokens.pop() : "";
    const skillLabel = tokens.join(" ").replace(/\b[a-z]/g, ch => ch.toUpperCase());
    return rawBonus ? `${skillLabel} (${formatSignedModifier(rawBonus)})` : skillLabel;
  }
  if (typeof node.label === "string" && node.label) return node.label;
  return args[0] ?? "";
}

const LITERAL_BRACKET_TAG_RE = /@(?:spell|item|class|feat|monster|condition|variantrule|action|sense|skill)\[([^|\]]+)(?:\|[^|\]]*)?(?:\|([^\]]+))?\]/gi;
const UNCLOSED_BRACKET_TAG_RE = /@(?:spell|item|class|feat|monster|condition|variantrule|action|sense|skill)\[([^|\]]+)$/gi;

/**
 * Strip stray Plutonium/homebrew `@kind[...]` bracket tags from plain text leaves.
 * @param {string} str
 * @returns {string}
 */
function sanitizeLiteralBracketTags(str) {
  if (!str.includes("@")) return str;
  return str
    .replace(LITERAL_BRACKET_TAG_RE, (_, first, third) => String(third || first || "").trim())
    .replace(UNCLOSED_BRACKET_TAG_RE, (_, first) => String(first || "").trim());
}

/**
 * Render one Rich-Text AST inline node (`UniAstInline`) to safe Foundry HTML.
 * @param {unknown} node
 * @param {{ lang?: RenderLanguage }} [options]
 * @returns {string}
 */
function renderInlineNode(node, options = {}) {
  if (node === null || node === undefined) return "";
  if (typeof node === "string") return escapeHtml(sanitizeLiteralBracketTags(node));
  if (typeof node === "number" || typeof node === "boolean") return escapeHtml(String(node));
  if (Array.isArray(node)) return renderAstInline(node, options);
  if (typeof node !== "object") return "";

  const lang = resolveRenderLanguage(options);
  const obj = /** @type {Record<string, unknown>} */ (node);
  const t = typeof obj.t === "string" ? obj.t : "";

  switch (t) {
    case "b":
      return `<strong>${renderAstInline(obj.c, options)}</strong>`;
    case "i":
      return `<em>${renderAstInline(obj.c, options)}</em>`;
    case "u":
      return `<u>${renderAstInline(obj.c, options)}</u>`;
    case "s":
      return `<s>${renderAstInline(obj.c, options)}</s>`;
    case "sup":
      return `<sup>${renderAstInline(obj.c, options)}</sup>`;
    case "sub":
      return `<sub>${renderAstInline(obj.c, options)}</sub>`;
    case "code":
      return `<code>${renderAstInline(obj.c, options)}</code>`;
    case "note":
      return `<em>(${renderAstInline(obj.c, options)})</em>`;
    case "tip": {
      const inner = renderAstInline(obj.c, options);
      const title = typeof obj.title === "string" && obj.title.trim() ? obj.title.trim() : "";
      return title ? `<span title="${escapeHtml(title)}">${inner}</span>` : inner;
    }
    case "color":
      return renderAstInline(obj.c, options);
    case "roll": {
      const kind = typeof obj.kind === "string" ? obj.kind : "";
      const formula = typeof obj.formula === "string" ? obj.formula.trim() : "";
      const label = typeof obj.label === "string" ? obj.label.trim() : "";
      if (kind === "d20") {
        return escapeHtml(label || formatSignedModifier(formula));
      }
      if (kind === "scaledamage" || kind === "scaledice") {
        if (label) return escapeHtml(label);
        const inc = typeof obj.increment === "string" ? obj.increment.trim() : "";
        const target = inc || formula;
        return isSafeRollFormula(target) ? `[[/r ${target}]]` : escapeHtml(target);
      }
      if ((!label || label === formula) && isSafeRollFormula(formula)) {
        return `[[/r ${formula}]]`;
      }
      return escapeHtml(label || formula);
    }
    case "hit": {
      const label = typeof obj.label === "string" ? obj.label.trim() : "";
      return escapeHtml(label || formatSignedModifier(/** @type {number | string} */ (obj.bonus ?? 0)));
    }
    case "dc":
      return `DC ${escapeHtml(obj.value ?? "")}`;
    case "recharge": {
      const min = typeof obj.min === "number" && Number.isFinite(obj.min) ? obj.min : 6;
      const rangeText = min >= 6 ? "6" : `${min}–6`;
      const core = lang === "zh" ? `充能 ${rangeText}` : `Recharge ${rangeText}`;
      return escapeHtml(`(${core})`);
    }
    case "chance": {
      const label = typeof obj.label === "string" && obj.label.trim()
        ? obj.label.trim()
        : (obj.pct !== undefined ? `${obj.pct}%` : "");
      return escapeHtml(label);
    }
    case "atk": {
      const codes = Array.isArray(obj.codes) ? obj.codes.map(String) : [];
      return `<em>${escapeHtml(formatAttackCodesText(codes, lang))}</em>`;
    }
    case "hit-prefix":
      return lang === "zh" ? "<em>命中：</em>" : "<em>Hit:</em> ";
    case "miss-prefix":
      return lang === "zh" ? "<em>失手：</em>" : "<em>Miss:</em> ";
    case "hit-or-miss-prefix":
      return lang === "zh" ? "<em>命中或失手：</em>" : "<em>Hit or Miss:</em> ";
    case "act-save": {
      const abKey = typeof obj.ability === "string" ? obj.ability.trim().toLowerCase() : "";
      const ab = ABILITY_LABELS[/** @type {keyof typeof ABILITY_LABELS} */ (abKey)];
      const label = ab ? ab[lang] : escapeHtml(abKey);
      return lang === "zh" ? `<em>${label}豁免：</em>` : `<em>${label} Saving Throw:</em>`;
    }
    case "act-save-fail":
      return lang === "zh" ? "<em>失败：</em>" : "<em>Failure:</em>";
    case "act-save-fail-by": {
      const diff = escapeHtml(String(obj.amount ?? "5"));
      return lang === "zh" ? `<em>失败且差值达 ${diff} 或以上：</em>` : `<em>Failure by ${diff} or More:</em>`;
    }
    case "act-save-success":
      return lang === "zh" ? "<em>成功：</em>" : "<em>Success:</em>";
    case "act-save-either":
      return lang === "zh" ? "<em>失败或成功：</em>" : "<em>Failure or Success:</em>";
    case "act-trigger":
      return lang === "zh" ? "<em>触发：</em>" : "<em>Trigger:</em>";
    case "act-response":
      return lang === "zh" ? "<em>响应：</em>" : "<em>Response:</em>";
    case "ref":
    case "ref-option": {
      const kind = typeof obj.kind === "string" ? obj.kind : "";
      const text = escapeHtml(typeof obj.label === "string" ? obj.label : "");
      const styleFn = REFERENCE_STYLE_KINDS[/** @type {keyof typeof REFERENCE_STYLE_KINDS} */ (kind)];
      return styleFn ? styleFn(text) : text;
    }
    case "vocab":
    case "link":
    case "filter":
    case "quickref":
    case "5etools":
      return escapeHtml(typeof obj.label === "string" ? obj.label : "");
    case "tag":
      return escapeHtml(formatFallbackTagText(obj, lang));
    default: {
      if (Array.isArray(obj.c)) return renderAstInline(obj.c, options);
      if (typeof obj.label === "string") return escapeHtml(obj.label);
      return "";
    }
  }
}

/**
 * Render an array of Rich-Text AST inline spans (`UniAstInline[]`) into Foundry HTML.
 * @param {unknown} nodes
 * @param {{ lang?: RenderLanguage }} [options]
 * @returns {string}
 */
export function renderAstInline(nodes, options = {}) {
  if (nodes === null || nodes === undefined) return "";
  if (!Array.isArray(nodes)) return renderInlineNode(nodes, options);
  return nodes.map(node => renderInlineNode(node, options)).join("");
}

/**
 * Flatten one Rich-Text AST inline node into plain readable text without HTML or inline roll brackets.
 * @param {unknown} node
 * @param {{ lang?: RenderLanguage }} [options]
 * @returns {string}
 */
function flattenInlineNode(node, options = {}) {
  if (node === null || node === undefined) return "";
  if (typeof node === "string") return node;
  if (typeof node === "number" || typeof node === "boolean") return String(node);
  if (Array.isArray(node)) return flattenAstInline(node, options);
  if (typeof node !== "object") return "";

  const lang = resolveRenderLanguage(options);
  const obj = /** @type {Record<string, unknown>} */ (node);
  const t = typeof obj.t === "string" ? obj.t : "";

  switch (t) {
    case "b":
    case "i":
    case "u":
    case "s":
    case "sup":
    case "sub":
    case "code":
    case "tip":
    case "color":
      return flattenAstInline(obj.c, options);
    case "note":
      return `(${flattenAstInline(obj.c, options)})`;
    case "roll": {
      const kind = typeof obj.kind === "string" ? obj.kind : "";
      const formula = typeof obj.formula === "string" ? obj.formula.trim() : "";
      const label = typeof obj.label === "string" ? obj.label.trim() : "";
      if (kind === "d20") return label || formatSignedModifier(formula);
      if (kind === "scaledamage" || kind === "scaledice") {
        const inc = typeof obj.increment === "string" ? obj.increment.trim() : "";
        return label || inc || formula;
      }
      return label || formula;
    }
    case "hit": {
      const label = typeof obj.label === "string" ? obj.label.trim() : "";
      return label || formatSignedModifier(/** @type {number | string} */ (obj.bonus ?? 0));
    }
    case "dc":
      return `DC ${String(obj.value ?? "").trim()}`.trim();
    case "recharge": {
      const min = typeof obj.min === "number" && Number.isFinite(obj.min) ? obj.min : 6;
      const rangeText = min >= 6 ? "6" : `${min}–6`;
      return `(${lang === "zh" ? "充能" : "Recharge"} ${rangeText})`;
    }
    case "chance": {
      const label = typeof obj.label === "string" ? obj.label.trim() : "";
      return label || (obj.pct !== undefined ? `${obj.pct}%` : "");
    }
    case "atk":
      return formatAttackCodesText(Array.isArray(obj.codes) ? obj.codes.map(String) : [], lang);
    case "hit-prefix":
      return lang === "zh" ? "命中：" : "Hit: ";
    case "miss-prefix":
      return lang === "zh" ? "失手：" : "Miss: ";
    case "hit-or-miss-prefix":
      return lang === "zh" ? "命中或失手：" : "Hit or Miss: ";
    case "act-save": {
      const abKey = typeof obj.ability === "string" ? obj.ability.trim().toLowerCase() : "";
      const ab = ABILITY_LABELS[/** @type {keyof typeof ABILITY_LABELS} */ (abKey)];
      const label = ab ? ab[lang] : abKey;
      return lang === "zh" ? `${label}豁免：` : `${label} Saving Throw:`;
    }
    case "act-save-fail":
      return lang === "zh" ? "失败：" : "Failure:";
    case "act-save-fail-by": {
      const diff = String(obj.amount ?? "5");
      return lang === "zh" ? `失败且差值达 ${diff} 或以上：` : `Failure by ${diff} or More:`;
    }
    case "act-save-success":
      return lang === "zh" ? "成功：" : "Success:";
    case "act-save-either":
      return lang === "zh" ? "失败或成功：" : "Failure or Success:";
    case "act-trigger":
      return lang === "zh" ? "触发：" : "Trigger:";
    case "act-response":
      return lang === "zh" ? "响应：" : "Response:";
    case "ref":
    case "ref-option":
    case "vocab":
    case "link":
    case "filter":
    case "quickref":
    case "5etools":
      return typeof obj.label === "string" ? obj.label : "";
    case "tag":
      return formatFallbackTagText(obj, lang);
    default: {
      if (Array.isArray(obj.c)) return flattenAstInline(obj.c, options);
      if (typeof obj.label === "string") return obj.label;
      return "";
    }
  }
}

/**
 * Flatten an array of Rich-Text AST inline spans into plain readable text.
 * @param {unknown} nodes
 * @param {{ lang?: RenderLanguage }} [options]
 * @returns {string}
 */
export function flattenAstInline(nodes, options = {}) {
  if (nodes === null || nodes === undefined) return "";
  if (!Array.isArray(nodes)) return flattenInlineNode(nodes, options);
  return nodes.map(node => flattenInlineNode(node, options)).join("");
}

/**
 * Strip compact internal `{@tag first|...|display}` semantic markers from a string into plain text.
 * Used only on linearized semantic strings and prerequisite string values.
 * @param {unknown} input
 * @returns {string}
 */
export function stripTags(input) {
  if (Array.isArray(input)) return flattenAstInline(input);
  if (typeof input !== "string" || !input) return "";
  let out = sanitizeLiteralBracketTags(input);
  // Iteratively unwrap compact semantic tags `{@tag payload}`
  for (let pass = 0; pass < 4 && out.includes("{@"); pass += 1) {
    out = out.replace(/\{@([a-zA-Z0-9_]+)(?:\s+([^{}]*))?\}/g, (_, tag, body = "") => {
      const parts = String(body).split("|").map(s => s.trim());
      if (tag === "dc") return `DC ${parts[0] ?? ""}`.trim();
      if (tag === "hit") return formatSignedModifier(parts[0] ?? "");
      if (tag === "h") return "Hit: ";
      if (tag === "damage" || tag === "dice" || tag === "d20") return parts[1] || parts[0] || "";
      if (tag === "scaledamage" || tag === "scaledice") return parts[3] || parts[2] || parts[0] || "";
      return parts[2] || parts[0] || "";
    });
  }
  return out;
}

/**
 * Format a table cell `roll` object (`{ exact, min, max, pad }`) into text.
 * @param {Record<string, unknown>} roll
 * @returns {string}
 */
export function formatTableRollCell(roll) {
  const pad = roll.pad === true;
  /** @param {number} n */
  const fmt = n => (pad ? (n === 100 ? "00" : String(n).padStart(2, "0")) : String(n));
  if (typeof roll.exact === "number") return fmt(roll.exact);
  if (typeof roll.min === "number" && typeof roll.max === "number") return `${fmt(roll.min)}–${fmt(roll.max)}`;
  if (typeof roll.min === "number") return `${fmt(roll.min)}+`;
  return "";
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
 * Determine whether an AST node array represents block nodes (`{ t: "p" | "section" | ... }`).
 * @param {unknown[]} arr
 * @returns {boolean}
 */
function isBlockArray(arr) {
  return arr.some(item => item && typeof item === "object" && !Array.isArray(item) && BLOCK_NODE_TYPES.has(String((/** @type {Record<string, unknown>} */ (item)).t ?? "")));
}

const BLOCK_NODE_TYPES = new Set([
  "p", "group", "section", "list", "li", "table", "inset",
  "ability-formula", "ability-generic", "image", "gallery",
  "embed", "hr", "options", "ref-feature", "block",
]);

/**
 * Render one AST table cell into HTML.
 * @param {unknown} cell
 * @param {number} headingLevel
 * @param {{ lang?: RenderLanguage }} options
 * @returns {string}
 */
function renderAstTableCell(cell, headingLevel, options) {
  if (cell === null || cell === undefined) return "";
  if (Array.isArray(cell)) {
    return isBlockArray(cell)
      ? renderAstBlocks(cell, { headingLevel, lang: options.lang })
      : renderAstInline(cell, options);
  }
  if (typeof cell === "object") {
    const obj = /** @type {Record<string, unknown>} */ (cell);
    if (obj.t === "cell") {
      /** @type {string[]} */
      const parts = [];
      if (obj.roll && typeof obj.roll === "object" && !Array.isArray(obj.roll)) {
        const formatted = formatTableRollCell(/** @type {Record<string, unknown>} */ (obj.roll));
        if (formatted) parts.push(escapeHtml(formatted));
      }
      if (Array.isArray(obj.c) && obj.c.length > 0) {
        const content = isBlockArray(obj.c)
          ? renderAstBlocks(obj.c, { headingLevel, lang: options.lang })
          : renderAstInline(obj.c, options);
        if (content) parts.push(content);
      }
      return parts.join(" ").trim();
    }
    return renderAstBlock(obj, headingLevel, options);
  }
  return escapeHtml(String(cell));
}

/**
 * Render one AST list item (`{ t: "li", name?, c }`) into `<li>...</li>`.
 * @param {unknown} item
 * @param {number} headingLevel
 * @param {{ lang?: RenderLanguage }} options
 * @returns {string}
 */
function renderAstListItem(item, headingLevel, options) {
  if (!item || typeof item !== "object" || Array.isArray(item)) return "";
  const obj = /** @type {Record<string, unknown>} */ (item);
  const nameHtml = Array.isArray(obj.name) && obj.name.length > 0
    ? `<strong>${renderAstInline(obj.name, options)}</strong> `
    : "";
  const blocks = Array.isArray(obj.c) ? obj.c : [];
  let bodyHtml = "";
  if (blocks.length === 1 && blocks[0] && typeof blocks[0] === "object" && (/** @type {Record<string, unknown>} */ (blocks[0])).t === "p") {
    bodyHtml = renderAstInline((/** @type {Record<string, unknown>} */ (blocks[0])).c, options);
  } else if (blocks.length > 0) {
    bodyHtml = renderAstBlocks(blocks, { headingLevel, lang: options.lang });
  }
  return `<li>${nameHtml}${bodyHtml}</li>`;
}

/**
 * Render one Rich-Text AST block node (`UniAstBlock`) into Foundry HTML.
 * @param {unknown} node
 * @param {number} headingLevel
 * @param {{ lang?: RenderLanguage }} options
 * @returns {string}
 */
function renderAstBlock(node, headingLevel, options) {
  if (node === null || node === undefined) return "";
  if (typeof node === "string") {
    return node.trim() ? `<p>${escapeHtml(node)}</p>` : "";
  }
  if (Array.isArray(node)) {
    return node.map(child => renderAstBlock(child, headingLevel, options)).join("");
  }
  if (typeof node !== "object") return `<p>${escapeHtml(String(node))}</p>`;

  const obj = /** @type {Record<string, unknown>} */ (node);
  const t = typeof obj.t === "string" ? obj.t : "";
  const lang = resolveRenderLanguage(options);
  const hLevel = clampHeadingLevel(headingLevel);
  const nextHeading = clampHeadingLevel(hLevel + 1);

  switch (t) {
    case "p": {
      const inner = renderAstInline(obj.c, options);
      return inner.trim() ? `<p>${inner}</p>` : "";
    }
    case "group":
      return renderAstBlocks(obj.c, { headingLevel, lang });
    case "section": {
      const heading = Array.isArray(obj.name) && obj.name.length > 0
        ? `<h${hLevel}>${renderAstInline(obj.name, options)}</h${hLevel}>`
        : "";
      const body = renderAstBlocks(obj.c, { headingLevel: nextHeading, lang });
      return `${heading}${body}`;
    }
    case "list": {
      const style = typeof obj.style === "string" ? obj.style.toLowerCase() : "";
      const tag = style.includes("decimal") || style.includes("ordered") || style.includes("numbered") ? "ol" : "ul";
      const heading = Array.isArray(obj.name) && obj.name.length > 0
        ? `<h${hLevel}>${renderAstInline(obj.name, options)}</h${hLevel}>`
        : "";
      const items = Array.isArray(obj.items)
        ? obj.items.map(it => renderAstListItem(it, nextHeading, options)).join("")
        : "";
      return items ? `${heading}<${tag}>${items}</${tag}>` : heading;
    }
    case "li":
      return `<ul>${renderAstListItem(obj, nextHeading, options)}</ul>`;
    case "table": {
      const caption = Array.isArray(obj.caption) && obj.caption.length > 0
        ? `<caption>${renderAstInline(obj.caption, options)}</caption>`
        : "";
      const headers = Array.isArray(obj.headers) ? obj.headers : [];
      const thead = headers.length > 0
        ? `<thead><tr>${headers.map(h => `<th>${renderAstTableCell(h, nextHeading, options)}</th>`).join("")}</tr></thead>`
        : "";
      const rows = Array.isArray(obj.rows) ? obj.rows : [];
      const tbody = rows.length > 0
        ? `<tbody>${rows.map(row => {
            const cells = Array.isArray(row)
              ? row
              : (row && typeof row === "object" && Array.isArray((/** @type {Record<string, unknown>} */ (row)).cells)
                ? /** @type {unknown[]} */ ((/** @type {Record<string, unknown>} */ (row)).cells)
                : []);
            return `<tr>${cells.map(cell => `<td>${renderAstTableCell(cell, nextHeading, options)}</td>`).join("")}</tr>`;
          }).join("")}</tbody>`
        : "";
      const footnotes = Array.isArray(obj.footnotes) && obj.footnotes.length > 0
        ? renderAstBlocks(obj.footnotes, { headingLevel: nextHeading, lang })
        : "";
      return `<table>${caption}${thead}${tbody}</table>${footnotes}`;
    }
    case "inset": {
      const kind = typeof obj.kind === "string" ? obj.kind : "inset";
      const body = renderAstBlocks(obj.c, { headingLevel: nextHeading, lang });
      if (kind === "quote") {
        const by = Array.isArray(obj.by) && obj.by.length > 0
          ? `<footer>— <cite>${renderAstInline(obj.by, options)}</cite></footer>`
          : "";
        return `<blockquote>${body}${by}</blockquote>`;
      }
      const heading = Array.isArray(obj.name) && obj.name.length > 0
        ? `<h${hLevel}>${renderAstInline(obj.name, options)}</h${hLevel}>`
        : "";
      return `<aside class="neptunium-inset">${heading}${body}</aside>`;
    }
    case "ability-formula": {
      const name = typeof obj.name === "string" ? obj.name.trim() : "";
      const abilities = Array.isArray(obj.abilities)
        ? obj.abilities.map(a => ABILITY_LABELS[/** @type {keyof typeof ABILITY_LABELS} */ (String(a).toLowerCase())]?.[lang] ?? String(a).toUpperCase())
        : [];
      const abJoin = abilities.join(lang === "zh" ? "或" : " or ");
      if (obj.kind === "dc") {
        const text = lang === "zh"
          ? `${name ? `${name} ` : ""}豁免 DC = 8 + 你的熟练加值${abJoin ? ` + 你的${abJoin}调整值` : ""}`
          : `${name ? `${name} ` : ""}save DC = 8 + your proficiency bonus${abJoin ? ` + your ${abJoin} modifier` : ""}`;
        return `<p><strong>${escapeHtml(text)}</strong></p>`;
      }
      const text = lang === "zh"
        ? `${name ? `${name} ` : ""}攻击调整值 = 你的熟练加值${abJoin ? ` + 你的${abJoin}调整值` : ""}`
        : `${name ? `${name} ` : ""}attack modifier = your proficiency bonus${abJoin ? ` + your ${abJoin} modifier` : ""}`;
      return `<p><strong>${escapeHtml(text)}</strong></p>`;
    }
    case "ability-generic": {
      const name = typeof obj.name === "string" && obj.name.trim() ? `<strong>${escapeHtml(obj.name.trim())}</strong> = ` : "";
      const text = renderAstInline(obj.text, options);
      return text || name ? `<p>${name}${text}</p>` : "";
    }
    case "hr":
      return "<hr>";
    case "options": {
      const children = Array.isArray(obj.c) ? obj.c : [];
      if (children.every(c => c && typeof c === "object" && (/** @type {Record<string, unknown>} */ (c)).t === "ref-option")) {
        const items = children
          .map(c => `<li>${escapeHtml(String((/** @type {Record<string, unknown>} */ (c)).label ?? ""))}</li>`)
          .join("");
        return items ? `<ul>${items}</ul>` : "";
      }
      return renderAstBlocks(children, { headingLevel: nextHeading, lang });
    }
    case "ref-option":
      return obj.label ? `<p>${escapeHtml(String(obj.label))}</p>` : "";
    case "ref-feature": {
      const refName = typeof obj.ref === "string" ? obj.ref.split("|")[0]?.trim() : "";
      return refName ? `<p>${escapeHtml(refName)}</p>` : "";
    }
    case "embed": {
      const name = typeof obj.name === "string" ? obj.name.trim() : "";
      const source = typeof obj.source === "string" ? obj.source.trim() : "";
      if (!name) return "";
      const sourceSuffix = source ? ` (${escapeHtml(source)})` : "";
      return `<aside class="neptunium-statblock"><p><strong>${escapeHtml(name)}</strong>${sourceSuffix}</p></aside>`;
    }
    case "image":
    case "gallery":
      return "";
    case "block": {
      const heading = Array.isArray(obj.name) && obj.name.length > 0
        ? `<h${hLevel}>${renderAstInline(obj.name, options)}</h${hLevel}>`
        : "";
      const body = Array.isArray(obj.c) ? renderAstBlocks(obj.c, { headingLevel: nextHeading, lang }) : "";
      return `${heading}${body}`;
    }
    default: {
      if (Array.isArray(obj.c)) {
        return isBlockArray(obj.c)
          ? renderAstBlocks(obj.c, { headingLevel, lang })
          : `<p>${renderAstInline(obj.c, options)}</p>`;
      }
      return "";
    }
  }
}

/**
 * Render an array of Rich-Text AST blocks (`UniAstBlock[]`) into Foundry HTML.
 * @param {unknown} blocks
 * @param {{ headingLevel?: number, lang?: RenderLanguage }} [options]
 * @returns {string}
 */
export function renderAstBlocks(blocks, options = {}) {
  if (blocks === null || blocks === undefined) return "";
  const headingLevel = options.headingLevel ?? 4;
  const inlineOptions = { lang: options.lang };
  if (Array.isArray(blocks)) {
    return blocks.map(block => renderAstBlock(block, headingLevel, inlineOptions)).join("");
  }
  return renderAstBlock(blocks, headingLevel, inlineOptions);
}

/**
 * Flatten Rich-Text AST blocks into plain text paragraphs joined by spaces.
 * @param {unknown} blocks
 * @param {{ lang?: RenderLanguage }} [options]
 * @returns {string}
 */
export function flattenAstBlocks(blocks, options = {}) {
  /** @type {string[]} */
  const out = [];
  /** @param {unknown} node */
  const walk = node => {
    if (!node) return;
    if (typeof node === "string") {
      if (node.trim()) out.push(node.trim());
      return;
    }
    if (Array.isArray(node)) {
      if (!isBlockArray(node)) {
        const s = flattenAstInline(node, options).trim();
        if (s) out.push(s);
        return;
      }
      for (const child of node) walk(child);
      return;
    }
    if (typeof node !== "object") return;
    const obj = /** @type {Record<string, unknown>} */ (node);
    const t = typeof obj.t === "string" ? obj.t : "";
    if (t === "p") {
      const s = flattenAstInline(obj.c, options).trim();
      if (s) out.push(s);
      return;
    }
    if (Array.isArray(obj.name)) {
      const title = flattenAstInline(obj.name, options).trim();
      if (title) out.push(title);
    }
    if (Array.isArray(obj.c)) walk(obj.c);
    if (Array.isArray(obj.items)) walk(obj.items);
    if (t === "ref-option" && typeof obj.label === "string" && obj.label.trim()) {
      out.push(obj.label.trim());
    }
  };
  walk(blocks);
  return out.join(" ");
}

/**
 * Limit a presentation preference to the language sides that actually exist on a `UniRecord`.
 * Accepts either `{ en?, zh? }` (`uni.text`) or `{ english?, chinese? }`.
 * @param {{ en?: unknown, zh?: unknown, english?: unknown, chinese?: unknown } | null | undefined} sides
 * @param {SpellDescriptionLanguage} [requested]
 * @returns {SpellDescriptionLanguage}
 */
export function sourceLanguage(sides, requested = "zh") {
  const hasEn = Boolean(sides?.en ?? sides?.english);
  const hasZh = Boolean(sides?.zh ?? sides?.chinese);
  return hasEn && !hasZh ? "en" : hasZh && !hasEn ? "zh" : requested;
}

/**
 * Identify missing text bodies on language sides that exist on a `UniRecord`.
 * @param {{ en?: unknown, zh?: unknown, english?: unknown, chinese?: unknown } | null | undefined} sides
 * @param {string} en
 * @param {string} zh
 * @returns {string[]}
 */
export function missingSourceText(sides, en, zh) {
  const hasEn = Boolean(sides?.en ?? sides?.english);
  const hasZh = Boolean(sides?.zh ?? sides?.chinese);
  return [...(hasEn && !en ? ["englishText"] : []), ...(hasZh && !zh ? ["chineseText"] : [])];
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
 * Render one language side of a `5etools-uni` spell (`entries` + `higherLevel`).
 * @param {UniLocalizedText | null | undefined} textSide
 * @param {RenderLanguage} lang
 * @returns {string}
 */
function renderSingleSpellHtml(textSide, lang) {
  if (!textSide) return "";
  const mainHtml = renderAstBlocks(textSide.entries, { headingLevel: 4, lang });
  const higherHtml = renderAstBlocks(textSide.higherLevel, { headingLevel: 4, lang });
  return `${mainHtml}${higherHtml}`;
}

/**
 * Render spell HTML description from a `SpellShardRecord` or `UniRecord`.
 * @param {{ uni?: UniRecord, text?: UniRecord["text"] }} record
 * @param {{ descriptionLanguage?: SpellDescriptionLanguage }} [options]
 * @returns {{ html: string, usedLanguage: SpellDescriptionLanguage, missingText: string[] }}
 */
export function renderSpellDescription(record, options = {}) {
  const text = record?.uni?.text ?? record?.text ?? {};
  const requested = sourceLanguage(text, options.descriptionLanguage);
  const zhHtml = renderSingleSpellHtml(text.zh, "zh");
  const enHtml = renderSingleSpellHtml(text.en, "en");
  return { ...selectBilingualHtml(enHtml, zhHtml, requested), missingText: missingSourceText(text, enHtml, zhHtml) };
}
