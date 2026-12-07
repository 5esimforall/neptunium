// @ts-check

/** @typedef {import('../../../../types/fiveetools.d.ts').UniAstBlock} UniAstBlock */
/** @typedef {import('../../../../types/fiveetools.d.ts').UniAstInline} UniAstInline */

/**
 * Linearize `5etools-uni` Rich-Text AST inline spans (`UniAstInline[]`) into compact
 * semantic strings for the sentence/clause analyzers in `semantics/`.
 * Visual formatting nodes (`b`/`i`/`u`/`s`/`color`/`sup`/`sub`/`tip`) are unwrapped directly;
 * semantic AST nodes (`roll`, `atk`, `hit`, `dc`, `recharge`, `act-save*`, `ref`, `hit-prefix`)
 * preserve exact semantic markers alongside surrounding prose.
 * @param {unknown} nodes
 * @returns {string}
 */
export function astInlineToSemanticString(nodes) {
  if (nodes === null || nodes === undefined) return "";
  if (typeof nodes === "string") return nodes;
  if (typeof nodes === "number" || typeof nodes === "boolean") return String(nodes);
  if (Array.isArray(nodes)) {
    return nodes.map(astInlineToSemanticString).join("");
  }
  if (typeof nodes !== "object") return "";

  const obj = /** @type {Record<string, unknown>} */ (nodes);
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
      return astInlineToSemanticString(obj.c);
    case "note":
      return `(${astInlineToSemanticString(obj.c)})`;
    case "roll": {
      const kind = typeof obj.kind === "string" ? obj.kind : "dice";
      const formula = typeof obj.formula === "string" ? obj.formula.trim() : "";
      if (kind === "scaledamage" || kind === "scaledice") {
        const range = typeof obj.range === "string" ? obj.range : "";
        const inc = typeof obj.increment === "string" ? obj.increment : "";
        const label = typeof obj.label === "string" ? obj.label : "";
        const parts = label ? [formula, range, inc, label] : [formula, range, inc];
        return `{@${kind} ${parts.join("|")}}`;
      }
      const label = typeof obj.label === "string" ? obj.label : "";
      return label ? `{@${kind} ${formula}|${label}}` : `{@${kind} ${formula}}`;
    }
    case "hit": {
      const bonus = obj.bonus ?? 0;
      const label = typeof obj.label === "string" ? obj.label : "";
      return label ? `{@hit ${bonus}|${label}}` : `{@hit ${bonus}}`;
    }
    case "dc":
      return `{@dc ${obj.value ?? ""}}`;
    case "recharge":
      return typeof obj.min === "number" ? `{@recharge ${obj.min}}` : "{@recharge}";
    case "chance": {
      const label = typeof obj.label === "string" ? obj.label : "";
      return label || (obj.pct !== undefined ? `${obj.pct}%` : "");
    }
    case "atk": {
      const codes = Array.isArray(obj.codes) ? obj.codes.join(",") : "";
      return `{@atk ${codes}}`;
    }
    case "hit-prefix":
      return "{@h}";
    case "miss-prefix":
      return "{@m}";
    case "hit-or-miss-prefix":
      return "{@hom}";
    case "act-save":
      return `{@actSave ${obj.ability ?? ""}}`;
    case "act-save-fail":
      return "{@actSaveFail}";
    case "act-save-fail-by":
      return `{@actSaveFailBy ${obj.amount ?? "5"}}`;
    case "act-save-success":
      return "{@actSaveSuccess}";
    case "act-save-either":
      return "{@actSaveSuccessOrFail}";
    case "act-trigger":
      return "{@actTrigger}";
    case "act-response":
      return obj.mode ? `{@actResponse ${obj.mode}}` : "{@actResponse}";
    case "ref":
    case "ref-option": {
      const kind = typeof obj.kind === "string" ? obj.kind : "";
      const label = typeof obj.label === "string" ? obj.label : "";
      if (kind === "condition" || kind === "status" || kind === "variantrule" || kind === "spell") {
        return `{@${kind} ${label}}`;
      }
      return label;
    }
    case "vocab":
    case "link":
    case "filter":
    case "quickref":
    case "5etools":
      return typeof obj.label === "string" ? obj.label : "";
    case "tag": {
      const tag = typeof obj.tag === "string" ? obj.tag : "";
      const args = Array.isArray(obj.args) ? obj.args.map(String) : [];
      if (tag === "hitYourSpellAttack" || tag === "dcYourSpellSave") {
        return args[0] ? `{@${tag} ${args.join("|")}}` : `{@${tag}}`;
      }
      return typeof obj.label === "string" ? obj.label : (args[0] ?? "");
    }
    default: {
      if (Array.isArray(obj.c)) return astInlineToSemanticString(obj.c);
      if (typeof obj.label === "string") return obj.label;
      return "";
    }
  }
}

/**
 * Convert `5etools-uni` Rich-Text AST blocks (`UniAstBlock[]`) into lightweight
 * semantic entry blocks (`string | { type, name?, entries?, items? }`) expected by
 * `partitionSpellEntryStrings`, `extractSpellBuffEffects`, and `extractTargetArea`.
 * @param {unknown} blocks
 * @returns {unknown[]}
 */
export function astBlocksToSemanticEntries(blocks) {
  if (!blocks) return [];
  if (typeof blocks === "string") return [blocks];
  if (!Array.isArray(blocks)) return astBlocksToSemanticEntries([blocks]);

  /** @type {unknown[]} */
  const out = [];
  for (const node of blocks) {
    if (!node) continue;
    if (typeof node === "string") {
      out.push(node);
      continue;
    }
    if (typeof node !== "object" || Array.isArray(node)) continue;
    const obj = /** @type {Record<string, unknown>} */ (node);
    const t = typeof obj.t === "string" ? obj.t : "";

    if (t === "p") {
      const s = astInlineToSemanticString(obj.c);
      if (s) out.push(s);
    } else if (t === "group") {
      out.push(...astBlocksToSemanticEntries(obj.c));
    } else if (t === "section" || t === "block") {
      const name = Array.isArray(obj.name) ? astInlineToSemanticString(obj.name).trim() : "";
      const entries = astBlocksToSemanticEntries(obj.c);
      out.push({
        type: "entries",
        ...(name ? { name } : {}),
        entries,
      });
    } else if (t === "list") {
      const items = Array.isArray(obj.items)
        ? obj.items.map(it => {
            if (!it || typeof it !== "object") return "";
            const li = /** @type {Record<string, unknown>} */ (it);
            const liName = Array.isArray(li.name) ? astInlineToSemanticString(li.name).trim() : "";
            const liEntries = astBlocksToSemanticEntries(li.c);
            if (!liName && liEntries.length === 1 && typeof liEntries[0] === "string") {
              return liEntries[0];
            }
            return {
              type: "item",
              ...(liName ? { name: liName } : {}),
              entries: liEntries,
            };
          })
        : [];
      out.push({ type: "list", items });
    } else if (t === "inset") {
      out.push({
        type: "inset",
        ...(Array.isArray(obj.name) ? { name: astInlineToSemanticString(obj.name).trim() } : {}),
        entries: astBlocksToSemanticEntries(obj.c),
      });
    } else if (t === "table") {
      out.push({ type: "table", rows: [] });
    } else if (t === "options") {
      out.push(...astBlocksToSemanticEntries(obj.c));
    } else if (t === "ref-option" && typeof obj.label === "string") {
      out.push(obj.label);
    } else if (typeof obj.type === "string") {
      // Already a semantic entry object
      out.push(obj);
    }
  }
  return out;
}

/**
 * Flatten `UniAstBlock[]` directly into semantic strings (`string[]`).
 * @param {unknown} blocks
 * @returns {string[]}
 */
export function astBlocksToSemanticStrings(blocks) {
  /** @type {string[]} */
  const out = [];
  /** @param {unknown} cur */
  const walk = cur => {
    if (typeof cur === "string") {
      out.push(cur);
      return;
    }
    if (Array.isArray(cur)) {
      for (const child of cur) walk(child);
      return;
    }
    if (cur && typeof cur === "object") {
      const obj = /** @type {Record<string, unknown>} */ (cur);
      if (typeof obj.entry === "string") out.push(obj.entry);
      if (Array.isArray(obj.entries)) walk(obj.entries);
      if (Array.isArray(obj.items)) walk(obj.items);
    }
  };
  walk(astBlocksToSemanticEntries(blocks));
  return out;
}
