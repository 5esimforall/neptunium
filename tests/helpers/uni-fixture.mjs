// @ts-check

import { normalizeKeyPart } from "../../module/scripts/domain/identity.mjs";
import { SNAPSHOT_SCHEMA_VERSION } from "../../module/scripts/domain/snapshot-contract.mjs";

/** @typedef {import('../../types/fiveetools.d.ts').EntityType} EntityType */
/** @typedef {import('../../types/fiveetools.d.ts').LibraryKind} LibraryKind */
/** @typedef {import('../../types/fiveetools.d.ts').PairingStatus} PairingStatus */
/** @typedef {import('../../types/fiveetools.d.ts').RulesEdition} RulesEdition */
/** @typedef {import('../../types/fiveetools.d.ts').UniAstBlock} UniAstBlock */
/** @typedef {import('../../types/fiveetools.d.ts').UniAstInline} UniAstInline */
/** @typedef {import('../../types/fiveetools.d.ts').UniLocalizedText} UniLocalizedText */
/** @typedef {import('../../types/fiveetools.d.ts').UniRecord} UniRecord */
/** @typedef {import('../../types/snapshot.d.ts').GenericEntityShardRecord} GenericEntityShardRecord */
/** @typedef {import('../../types/snapshot.d.ts').MonsterShardRecord} MonsterShardRecord */
/** @typedef {import('../../types/snapshot.d.ts').SnapshotManifest} SnapshotManifest */
/** @typedef {import('../../types/snapshot.d.ts').SpellShardRecord} SpellShardRecord */
/** @typedef {import('../../types/snapshot.d.ts').VirtualSourceFS} VirtualSourceFS */

/**
 * Create a paragraph AST block.
 * @param {...UniAstInline} inlines
 * @returns {UniAstBlock}
 */
export function astP(...inlines) {
  return { t: "p", c: inlines };
}

/**
 * Create a titled section AST block.
 * @param {string | UniAstInline[]} name
 * @param {UniAstBlock[]} entries
 * @returns {UniAstBlock}
 */
export function astSection(name, c) {
  return {
    t: "section",
    name: Array.isArray(name) ? name : [name],
    c,
  };
}

/**
 * Create a list AST block.
 * @param {UniAstBlock[]} items
 * @param {string} [style]
 * @returns {UniAstBlock}
 */
export function astList(items, style) {
  return {
    t: "list",
    ...(style ? { style } : {}),
    items,
  };
}

/**
 * Create a list item AST block.
 * @param {string | UniAstInline[] | null} name
 * @param {UniAstBlock[]} c
 * @returns {UniAstBlock}
 */
export function astLi(name, c) {
  return {
    t: "li",
    ...(name ? { name: Array.isArray(name) ? name : [name] } : {}),
    c,
  };
}

/**
 * Create an inline roll AST node.
 * @param {string} formula
 * @param {"damage" | "dice" | "scaledamage" | "scaledice"} [kind]
 * @param {string} [label]
 * @returns {UniAstInline}
 */
export function astRoll(formula, kind = "damage", label) {
  return {
    t: "roll",
    kind,
    formula,
    ...(label ? { label } : {}),
  };
}

/**
 * Create an inline hit bonus AST node.
 * @param {number} bonus
 * @returns {UniAstInline}
 */
export function astHit(bonus) {
  return { t: "hit", bonus };
}

/**
 * Create an inline DC AST node.
 * @param {number | string} value
 * @returns {UniAstInline}
 */
export function astDc(value) {
  return { t: "dc", value };
}

/**
 * Create an inline attack type AST node.
 * @param {string | string[]} kinds
 * @returns {UniAstInline}
 */
export function astAtk(codes) {
  return { t: "atk", codes: Array.isArray(codes) ? codes : [codes] };
}

/**
 * Create an inline recharge AST node.
 * @param {number} [min]
 * @returns {UniAstInline}
 */
export function astRecharge(min = 6) {
  return { t: "recharge", min };
}

/**
 * Create a condition vocabulary inline AST node.
 * @param {string} id
 * @param {string} [label]
 * @returns {UniAstInline}
 */
export function astCond(id, label) {
  return { t: "vocab", vocab: "condition", id, label: label ?? id };
}

/**
 * Create a table AST block.
 * @param {UniAstInline[][]} headers
 * @param {import('../../types/fiveetools.d.ts').UniAstTableRow[]} rows
 * @param {string | UniAstInline[]} [caption]
 * @returns {UniAstBlock}
 */
export function astTable(headers, rows, caption) {
  return {
    t: "table",
    ...(caption ? { caption: Array.isArray(caption) ? caption : [caption] } : {}),
    headers,
    rows,
  };
}

/**
 * Build a minimal slug from an arbitrary name for deterministic fixture IDs.
 * @param {string} text
 * @returns {string}
 */
function fixtureSlug(text) {
  const cleaned = String(text ?? "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fff]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return cleaned || "entry";
}

/**
 * Convert an array of plain strings or AST blocks into `UniAstBlock[]`.
 * @param {unknown} raw
 * @returns {UniAstBlock[] | undefined}
 */
function ensureAstBlocks(raw) {
  if (!Array.isArray(raw)) return undefined;
  return raw.map(item => (typeof item === "string" ? astP(item) : item));
}

/**
 * Normalize a localized text block for test fixtures.
 * @param {Record<string, any> | null | undefined} input
 * @returns {UniLocalizedText | undefined}
 */
function normalizeTextInput(input) {
  if (!input || typeof input !== "object") return undefined;
  /** @type {Record<string, any>} */
  const out = { ...input };
  if (Array.isArray(out.entries)) out.entries = ensureAstBlocks(out.entries);
  if (Array.isArray(out.higherLevel)) out.higherLevel = ensureAstBlocks(out.higherLevel);
  if (Array.isArray(out.additionalEntries)) out.additionalEntries = ensureAstBlocks(out.additionalEntries);
  return /** @type {UniLocalizedText} */ (out);
}

/**
 * Map a Neptunium `EntityType` (and optional `subprop`) to a `5etools-uni` `UniRecord.kind`.
 * @param {EntityType} prop
 * @param {string | null} [subprop]
 * @returns {string}
 */
export function propToUniKind(prop, subprop = null) {
  if (prop === "item") {
    if (subprop === "baseitem") return "base-item";
    if (subprop === "magicvariant") return "magic-variant";
    return "item";
  }
  if (prop === "race") return subprop === "subrace" ? "subspecies" : "species";
  if (prop === "classFeature") return "class-feature";
  if (prop === "subclassFeature") return "subclass-feature";
  if (prop === "optionalfeature") return "optional-feature";
  if (prop === "bastion") return "facility";
  if (prop === "vehicle" && subprop === "vehicleUpgrade") return "vehicle-upgrade";
  if (prop === "deck" && subprop === "card") return "card";
  if (prop === "condition" && (subprop === "disease" || subprop === "status")) return subprop;
  if (prop === "reward" && (subprop === "boon" || subprop === "cult")) return subprop;
  return prop;
}

/**
 * Build a complete `5etools-uni` `UniRecord`.
 * @param {{
 *   id?: string,
 *   kind: string,
 *   source?: string,
 *   edition?: "2014" | "2024" | "unknown",
 *   origin?: string,
 *   library?: LibraryKind,
 *   page?: number,
 *   srd?: boolean | string,
 *   srd52?: boolean | string,
 *   owner?: Record<string, any>,
 *   legendaryGroupId?: string,
 *   meta?: Record<string, any>,
 *   stats?: Record<string, any>,
 *   en?: Record<string, any> | null,
 *   zh?: Record<string, any> | null,
 * }} options
 * @returns {UniRecord}
 */
export function makeUniRecord(options) {
  const {
    kind,
    source = "PHB",
    edition,
    origin,
    library = "official",
    page,
    srd,
    srd52,
    owner,
    legendaryGroupId,
    meta = {},
    stats = {},
    en = null,
    zh = null,
  } = options;

  const enNorm = normalizeTextInput(en);
  const zhNorm = normalizeTextInput(zh);
  /** @type {Array<"en" | "zh">} */
  const languages = [];
  if (enNorm) languages.push("en");
  if (zhNorm) languages.push("zh");
  /** @type {PairingStatus} */
  const status = enNorm && zhNorm ? "bilingual" : enNorm ? "en-only" : "zh-only";
  const resolvedOrigin = origin ?? (
    library === "ours" ? "custom"
      : library === "third-party" ? "homebrew"
        : "official"
  );
  const resolvedEdition = edition ?? (
    /^(?:XPHB|XDMG|XMM|FRHoF|EFA)$/i.test(source) ? "2024" : "2014"
  );
  const id = options.id ?? `${kind}:${normalizeKeyPart(source)}:${fixtureSlug(enNorm?.name ?? zhNorm?.name ?? "entry")}`;

  /** @type {UniRecord} */
  const rec = {
    id,
    kind,
    meta: {
      source,
      origin: resolvedOrigin,
      edition: resolvedEdition,
      languages,
      status,
      ...(page !== undefined ? { page } : {}),
      ...(srd !== undefined ? { srd } : {}),
      ...(srd52 !== undefined ? { srd52 } : {}),
      ...(owner ? { owner } : {}),
      ...(legendaryGroupId ? { legendaryGroupId } : {}),
      ...meta,
    },
    stats,
    text: {
      ...(enNorm ? { en: enNorm } : {}),
      ...(zhNorm ? { zh: zhNorm } : {}),
    },
  };
  return rec;
}

/**
 * Build a Snapshot v2 `SpellShardRecord`.
 * @param {{
 *   id?: string,
 *   source?: string,
 *   rulesEdition?: RulesEdition,
 *   library?: LibraryKind,
 *   pairingStatus?: PairingStatus,
 *   en?: Record<string, any> | null,
 *   zh?: Record<string, any> | null,
 *   stats?: Record<string, any>,
 *   meta?: Record<string, any>,
 *   sideData?: Record<string, unknown> | null,
 * }} options
 * @returns {SpellShardRecord}
 */
export function makeSpellShardRecord(options) {
  const source = options.source ?? "PHB";
  const library = options.library ?? "official";
  const rulesEdition = options.rulesEdition ?? (/^(?:XPHB|XDMG|XMM|FRHoF|EFA)$/i.test(source) ? "2024" : "2014");
  const uni = makeUniRecord({
    id: options.id,
    kind: "spell",
    source,
    edition: rulesEdition,
    library,
    meta: options.meta,
    stats: options.stats ?? { level: 0, school: "evocation" },
    en: options.en,
    zh: options.zh,
  });
  const pairingStatus = options.pairingStatus ?? uni.meta.status;
  return {
    identity: {
      key: uni.id,
      prop: "spell",
      source,
      rulesEdition,
      englishName: uni.text.en?.name ?? null,
      chineseName: uni.text.zh?.name ?? null,
      library,
    },
    pairingStatus,
    uni,
    sideData: options.sideData ?? null,
    ...(options.recipe ? { recipe: options.recipe } : {}),
  };
}

/**
 * Build a Snapshot v2 `MonsterShardRecord`.
 * @param {{
 *   id?: string,
 *   source?: string,
 *   rulesEdition?: RulesEdition,
 *   library?: LibraryKind,
 *   pairingStatus?: PairingStatus,
 *   en?: Record<string, any> | null,
 *   zh?: Record<string, any> | null,
 *   stats?: Record<string, any>,
 *   meta?: Record<string, any>,
 *   legendaryGroup?: UniRecord | null,
 *   sideData?: Record<string, unknown> | null,
 * }} options
 * @returns {MonsterShardRecord}
 */
export function makeMonsterShardRecord(options) {
  const source = options.source ?? "MM";
  const library = options.library ?? "official";
  const rulesEdition = options.rulesEdition ?? (/^(?:XPHB|XDMG|XMM|FRHoF|EFA)$/i.test(source) ? "2024" : "2014");
  const uni = makeUniRecord({
    id: options.id,
    kind: "monster",
    source,
    edition: rulesEdition,
    library,
    meta: options.meta,
    stats: options.stats ?? {},
    en: options.en,
    zh: options.zh,
  });
  const pairingStatus = options.pairingStatus ?? uni.meta.status;
  return {
    identity: {
      key: uni.id,
      prop: "monster",
      source,
      rulesEdition,
      englishName: uni.text.en?.name ?? null,
      chineseName: uni.text.zh?.name ?? null,
      library,
    },
    pairingStatus,
    uni,
    legendaryGroup: options.legendaryGroup ?? null,
    sideData: options.sideData ?? null,
    ...(options.recipe ? { recipe: options.recipe } : {}),
  };
}

/**
 * Build a Snapshot v2 `GenericEntityShardRecord`.
 * @param {{
 *   prop: EntityType,
 *   subprop?: string | null,
 *   id?: string,
 *   source?: string,
 *   rulesEdition?: RulesEdition,
 *   library?: LibraryKind,
 *   pairingStatus?: PairingStatus,
 *   en?: Record<string, any> | null,
 *   zh?: Record<string, any> | null,
 *   stats?: Record<string, any>,
 *   meta?: Record<string, any>,
 *   sideData?: Record<string, unknown> | null,
 *   featureOwner?: { className: string | null, subclassName?: string | null },
 *   parentSpeciesId?: string | null,
 * }} options
 * @returns {GenericEntityShardRecord}
 */
export function makeGenericShardRecord(options) {
  const source = options.source ?? "PHB";
  const library = options.library ?? "official";
  const subprop = options.subprop ?? null;
  const rulesEdition = options.rulesEdition ?? (/^(?:XPHB|XDMG|XMM|FRHoF|EFA)$/i.test(source) ? "2024" : "2014");
  const uni = makeUniRecord({
    id: options.id,
    kind: propToUniKind(options.prop, subprop),
    source,
    edition: rulesEdition,
    library,
    meta: options.meta,
    stats: options.stats ?? {},
    en: options.en,
    zh: options.zh,
  });
  const pairingStatus = options.pairingStatus ?? uni.meta.status;
  return {
    identity: {
      key: uni.id,
      prop: options.prop,
      ...(subprop ? { subprop } : {}),
      source,
      rulesEdition,
      englishName: uni.text.en?.name ?? null,
      chineseName: uni.text.zh?.name ?? null,
      library,
    },
    pairingStatus,
    uni,
    sideData: options.sideData ?? null,
    ...(subprop ? { subprop } : {}),
    ...(options.featureOwner ? { featureOwner: options.featureOwner } : {}),
    ...(options.parentSpeciesId !== undefined ? { parentSpeciesId: options.parentSpeciesId } : {}),
    ...(options.recipe ? { recipe: options.recipe } : {}),
  };
}

/**
 * Create an in-memory `VirtualSourceFS` representing a `5etools-uni` corpus directory.
 * Automatically fills default `catalog/*` and `audit/manifest.json` if omitted.
 * @param {Record<string, unknown>} files
 * @param {string} [label]
 * @returns {VirtualSourceFS}
 */
export function makeUniCorpusFS(files = {}, label = "test-uni-corpus") {
  /** @type {Map<string, string>} */
  const map = new Map();
  for (const [relPath, value] of Object.entries(files)) {
    const norm = relPath.replace(/\\/g, "/").replace(/^\/+/, "");
    map.set(norm, typeof value === "string" ? value : JSON.stringify(value));
  }
  if (!map.has("catalog/sources.json")) {
    map.set(
      "catalog/sources.json",
      JSON.stringify([
        { id: "PHB", abbreviation: "PHB'14", title: { en: "Player's Handbook", zh: "玩家手册" }, edition: "2014", origin: "official" },
        { id: "XPHB", abbreviation: "PHB'24", title: { en: "Player's Handbook (2024)", zh: "玩家手册（2024）" }, edition: "2024", origin: "official" },
        { id: "MM", abbreviation: "MM'14", title: { en: "Monster Manual", zh: "怪物图鉴" }, edition: "2014", origin: "official" },
        { id: "XMM", abbreviation: "MM'25", title: { en: "Monster Manual (2024)", zh: "怪物图鉴（2024）" }, edition: "2024", origin: "official" },
        { id: "DMG", abbreviation: "DMG'14", title: { en: "Dungeon Master's Guide", zh: "地下城主指南" }, edition: "2014", origin: "official" },
        { id: "XDMG", abbreviation: "DMG'24", title: { en: "Dungeon Master's Guide (2024)", zh: "地下城主指南（2024）" }, edition: "2024", origin: "official" },
      ]),
    );
  }
  if (!map.has("catalog/source-aliases.json")) {
    map.set("catalog/source-aliases.json", "[]");
  }
  if (!map.has("catalog/vocabularies.json")) {
    map.set("catalog/vocabularies.json", "{}");
  }
  if (!map.has("audit/manifest.json")) {
    map.set("audit/manifest.json", JSON.stringify({ generatedAt: "2026-01-01T00:00:00.000Z", version: 1 }));
  }

  return {
    label,
    async hasFile(relPath) {
      return map.has(relPath.replace(/\\/g, "/").replace(/^\/+/, ""));
    },
    async readText(relPath) {
      const norm = relPath.replace(/\\/g, "/").replace(/^\/+/, "");
      const content = map.get(norm);
      if (content === undefined) {
        throw new Error(`Missing test corpus file "${norm}"`);
      }
      return content;
    },
    async listJsonFiles(relDir) {
      const prefix = `${relDir.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "")}/`;
      return [...map.keys()]
        .filter(k => k.startsWith(prefix) && k.endsWith(".json"))
        .sort();
    },
  };
}

/**
 * Build a Snapshot v2 `SnapshotManifest` for runtime/health tests.
 * @param {Partial<SnapshotManifest>} [overrides]
 * @returns {SnapshotManifest}
 */
export function makeV2Manifest(overrides = {}) {
  return {
    schemaVersion: SNAPSHOT_SCHEMA_VERSION,
    id: "snap-test",
    createdAt: "2026-01-01T00:00:00.000Z",
    contentHash: "a".repeat(64),
    entityTypes: ["spell"],
    shardingMode: "adaptive",
    shardingByType: { spell: { buckets: 1 } },
    counts: {
      total: 1,
      bilingual: 1,
      enOnly: 0,
      zhOnly: 0,
      withSideData: 0,
    },
    countsByType: {
      spell: { total: 1, bilingual: 1, enOnly: 0, zhOnly: 0, withSideData: 0 },
    },
    sources: {
      corpus: {
        kind: "5etools-uni",
        label: "local-5etools",
        inputSignature: "b".repeat(64),
        corpusGeneratedAt: "2026-01-01T00:00:00.000Z",
        auditManifest: null,
        warnings: [],
        counts: { official: 1, thirdParty: 0, ours: 0 },
      },
    },
    ...overrides,
  };
}

/**
 * Test-only helper: parse inline `{@tag ...}` shorthand strings inside test fixtures
 * into genuine `5etools-uni` `UniAstInline[]` AST nodes. Never used in production code.
 * @param {string} text
 * @returns {UniAstInline[]}
 */
export function parseTestTagStringToInlines(text) {
  if (typeof text !== "string") return [];
  /** @type {UniAstInline[]} */
  const out = [];
  let i = 0;
  let buf = "";

  const flush = () => {
    if (buf) {
      out.push(buf);
      buf = "";
    }
  };

  while (i < text.length) {
    if (text[i] === "{" && text[i + 1] === "@") {
      let depth = 1;
      let j = i + 2;
      while (j < text.length && depth > 0) {
        if (text[j] === "{") depth += 1;
        else if (text[j] === "}") depth -= 1;
        j += 1;
      }
      if (depth === 0) {
        flush();
        const inner = text.slice(i + 2, j - 1);
        const sp = inner.search(/\s/);
        const tag = (sp === -1 ? inner : inner.slice(0, sp)).trim();
        const body = sp === -1 ? "" : inner.slice(sp + 1);
        const parts = body.split("|");
        const first = (parts[0] ?? "").trim();

        if (tag === "h") {
          out.push({ t: "hit-prefix" });
        } else if (tag === "m") {
          out.push({ t: "miss-prefix" });
        } else if (tag === "hom") {
          out.push({ t: "hit-or-miss-prefix" });
        } else if (tag === "atk" || tag === "atkr") {
          out.push({ t: "atk", codes: first.split(",").map(s => s.trim()).filter(Boolean) });
        } else if (tag === "hit") {
          out.push({ t: "hit", bonus: Number(first) });
        } else if (tag === "hitYourSpellAttack") {
          out.push({ t: "hit-spell", ...(first ? { label: first } : {}) });
        } else if (tag === "dc") {
          const num = Number(first);
          out.push({ t: "dc", value: Number.isFinite(num) && first !== "" ? num : first });
        } else if (tag === "recharge") {
          const min = Number(first);
          out.push({ t: "recharge", min: Number.isFinite(min) && first !== "" ? min : 6 });
        } else if (tag === "chance") {
          out.push({ t: "chance", pct: Number(first), ...(parts[1] ? { label: parts[1].trim() } : {}) });
        } else if (tag === "damage" || tag === "dice" || tag === "d20") {
          out.push({ t: "roll", kind: tag, formula: first, ...(parts[1] ? { label: parts[1].trim() } : {}) });
        } else if (tag === "scaledamage" || tag === "scaledice") {
          const inc = (parts[2] ?? parts[0] ?? "").trim();
          out.push({ t: "roll", kind: tag, formula: first, increment: inc });
        } else if (tag === "actSave") {
          out.push({ t: "act-save", ability: first });
        } else if (tag === "actSaveFail") {
          out.push({ t: "act-save-fail" });
        } else if (tag === "actSaveFailBy") {
          out.push({ t: "act-save-fail-by", amount: first });
        } else if (tag === "actSaveSuccess") {
          out.push({ t: "act-save-success" });
        } else if (tag === "actSaveSuccessOrFail") {
          out.push({ t: "act-save-either" });
        } else if (tag === "actTrigger") {
          out.push({ t: "act-trigger" });
        } else if (tag === "actResponse") {
          out.push({ t: "act-response" });
        } else if (tag === "b" || tag === "bold" || tag === "i" || tag === "italic" || tag === "u" || tag === "s" || tag === "note" || tag === "sup" || tag === "sub" || tag === "code") {
          const normTag = tag === "bold" ? "b" : tag === "italic" ? "i" : tag;
          out.push({ t: /** @type {"b"|"i"|"u"|"s"|"note"|"sup"|"sub"|"code"} */ (normTag), c: parseTestTagStringToInlines(body) });
        } else if (tag === "condition" || tag === "status" || tag === "disease") {
          const label = (parts[2] ?? first).trim();
          out.push({ t: "ref", kind: tag, label, ...(parts[1] ? { source: parts[1].trim() } : {}) });
        } else if (tag === "spell" || tag === "creature" || tag === "item" || tag === "feat" || tag === "action" || tag === "sense" || tag === "skill" || tag === "variantrule" || tag === "class" || tag === "classFeature" || tag === "optfeature" || tag === "race" || tag === "background" || tag === "table" || tag === "book" || tag === "adventure" || tag === "deity" || tag === "reward" || tag === "object" || tag === "vehicle" || tag === "hazard" || tag === "trap") {
          const label = (parts[2] ?? first).trim();
          out.push({ t: "ref", kind: tag, label, ...(parts[1] ? { source: parts[1].trim() } : {}) });
        } else {
          out.push(parts[2]?.trim() || first || body);
        }
        i = j;
        continue;
      }
    }
    buf += text[i];
    i += 1;
  }
  flush();
  return out;
}

/**
 * Test-only helper: convert concise 5etools entry blocks (or already-AST blocks) into `UniAstBlock[]`.
 * @param {unknown} rawEntries
 * @returns {UniAstBlock[]}
 */
export function testEntriesToAst(rawEntries) {
  if (!Array.isArray(rawEntries)) return [];
  /** @type {UniAstBlock[]} */
  const blocks = [];
  for (const item of rawEntries) {
    if (typeof item === "string") {
      blocks.push({ t: "p", c: parseTestTagStringToInlines(item) });
      continue;
    }
    if (!item || typeof item !== "object") continue;
    const obj = /** @type {Record<string, any>} */ (item);
    if (typeof obj.t === "string") {
      blocks.push(/** @type {UniAstBlock} */ (obj));
      continue;
    }
    if (obj.type === "entries" || obj.type === "section") {
      blocks.push({
        t: "section",
        ...(obj.name ? { name: parseTestTagStringToInlines(String(obj.name)) } : {}),
        c: testEntriesToAst(obj.entries ?? []),
      });
    } else if (obj.type === "list") {
      const items = Array.isArray(obj.items) ? obj.items.map(li => {
        if (typeof li === "string") {
          return { t: "li", c: [{ t: "p", c: parseTestTagStringToInlines(li) }] };
        }
        if (li && typeof li === "object") {
          const liObj = /** @type {Record<string, any>} */ (li);
          const children = Array.isArray(liObj.entries)
            ? testEntriesToAst(liObj.entries)
            : (typeof liObj.entry === "string" ? [{ t: "p", c: parseTestTagStringToInlines(liObj.entry) }] : []);
          return {
            t: "li",
            ...(liObj.name ? { name: parseTestTagStringToInlines(String(liObj.name)) } : {}),
            c: children,
          };
        }
        return { t: "li", c: [] };
      }) : [];
      blocks.push({ t: "list", ...(obj.style ? { style: obj.style } : {}), items });
    } else if (obj.type === "table") {
      const headers = Array.isArray(obj.colLabels)
        ? obj.colLabels.map(h => parseTestTagStringToInlines(String(h)))
        : [];
      const rows = Array.isArray(obj.rows)
        ? obj.rows.map(row => Array.isArray(row) ? row.map(cell => {
          if (cell && typeof cell === "object" && cell.type === "cell" && cell.roll) {
            return { t: "cell", roll: cell.roll };
          }
          return parseTestTagStringToInlines(String(cell ?? ""));
        }) : [])
        : [];
      blocks.push({
        t: "table",
        ...(obj.caption ? { caption: parseTestTagStringToInlines(String(obj.caption)) } : {}),
        headers,
        rows,
      });
    } else if (obj.type === "inset" || obj.type === "insetReadaloud" || obj.type === "quote") {
      blocks.push({
        t: "inset",
        ...(obj.type === "quote" ? { kind: "quote" } : obj.type === "insetReadaloud" ? { kind: "readaloud" } : {}),
        ...(obj.name ? { name: parseTestTagStringToInlines(String(obj.name)) } : {}),
        ...(obj.by ? { by: parseTestTagStringToInlines(String(obj.by)) } : {}),
        c: testEntriesToAst(obj.entries ?? []),
      });
    } else if (obj.type === "statblock" || obj.type === "statblockInline") {
      blocks.push({
        t: "embed",
        kind: "statblock",
        name: String(obj.name ?? ""),
        ...(obj.source ? { source: String(obj.source) } : {}),
      });
    } else if (Array.isArray(obj.entries)) {
      blocks.push({
        t: "section",
        ...(obj.name ? { name: parseTestTagStringToInlines(String(obj.name)) } : {}),
        c: testEntriesToAst(obj.entries),
      });
    }
  }
  return blocks;
}

/**
 * Test-only helper: build a genuine Snapshot v2 `SpellShardRecord` from concise 5etools-like spell shorthand.
 * @param {Record<string, any>} options
 * @returns {SpellShardRecord}
 */
export function makeSpellRecordFromShorthand(options = {}) {
  const en = options.english && typeof options.english === "object" ? options.english : null;
  const zh = options.chinese && typeof options.chinese === "object" ? options.chinese : null;
  const primary = en ?? zh ?? {};
  const source = options.source ?? primary.source ?? "PHB";
  const englishName = Object.hasOwn(options, "englishName")
    ? options.englishName
    : (en?.name ?? zh?.ENG_name ?? null);
  const chineseName = Object.hasOwn(options, "chineseName")
    ? options.chineseName
    : (zh?.name ?? null);
  const rulesEdition = options.rulesEdition ?? (/^(?:XPHB|XDMG|XMM|FRHoF|EFA)$/i.test(source) ? "2024" : "2014");
  const library = options.library ?? "official";

  /** @type {Record<string, any>} */
  const stats = {};
  if (primary.level !== undefined) stats.level = primary.level;
  if (primary.school !== undefined) stats.school = primary.school;
  if (primary.meta?.ritual !== undefined || primary.ritual !== undefined) {
    stats.ritual = Boolean(primary.meta?.ritual ?? primary.ritual);
  }
  if (Array.isArray(primary.time)) stats.castingTime = primary.time;
  else if (Array.isArray(primary.castingTime)) stats.castingTime = primary.castingTime;
  if (primary.range !== undefined) stats.range = primary.range;
  if (Array.isArray(primary.duration)) {
    stats.duration = primary.duration;
    if (primary.duration.some(d => d?.concentration === true)) stats.concentration = true;
  }
  if (primary.concentration !== undefined) stats.concentration = Boolean(primary.concentration);

  const rawComp = primary.components;
  let enMaterialText;
  let zhMaterialText;
  if (rawComp && typeof rawComp === "object") {
    /** @type {Record<string, any>} */
    const comp = {};
    if (rawComp.v || rawComp.vocal) comp.vocal = true;
    if (rawComp.s || rawComp.somatic) comp.somatic = true;
    if (rawComp.r || rawComp.royalty) comp.royalty = true;
    if (rawComp.m !== undefined || rawComp.material !== undefined) {
      comp.material = Boolean(rawComp.m ?? rawComp.material);
      if (typeof rawComp.m === "string") {
        enMaterialText = parseTestTagStringToInlines(rawComp.m);
      } else if (rawComp.m && typeof rawComp.m === "object") {
        if (typeof rawComp.m.text === "string") enMaterialText = parseTestTagStringToInlines(rawComp.m.text);
        if (rawComp.m.cost !== undefined) comp.materialCostCp = rawComp.m.cost;
        if (rawComp.m.consume !== undefined) comp.materialConsumed = rawComp.m.consume;
      }
      if (rawComp.materialCostCp !== undefined) comp.materialCostCp = rawComp.materialCostCp;
      if (rawComp.materialConsumed !== undefined) comp.materialConsumed = rawComp.materialConsumed;
    }
    stats.components = comp;
  }
  const zhComp = zh?.components;
  if (zhComp && typeof zhComp === "object") {
    if (typeof zhComp.m === "string") zhMaterialText = parseTestTagStringToInlines(zhComp.m);
    else if (zhComp.m && typeof zhComp.m === "object" && typeof zhComp.m.text === "string") {
      zhMaterialText = parseTestTagStringToInlines(zhComp.m.text);
    }
  }

  for (const field of [
    "damageInflict", "spellAttack", "areaTags",
    "conditionInflict", "miscTags", "scalingLevelDice", "abilityCheck", "affectsCreatureType",
  ]) {
    if (primary[field] !== undefined) stats[field] = primary[field];
  }
  if (primary.savingThrows !== undefined) stats.savingThrows = primary.savingThrows;
  else if (primary.savingThrow !== undefined) stats.savingThrows = primary.savingThrow;

  const enText = en ? {
    ...(en.name ? { name: en.name } : {}),
    ...(Array.isArray(en.entries) ? { entries: testEntriesToAst(en.entries) } : {}),
    ...(Array.isArray(en.entriesHigherLevel) ? { higherLevel: testEntriesToAst(en.entriesHigherLevel) } : {}),
    ...(Array.isArray(en.higherLevel) ? { higherLevel: testEntriesToAst(en.higherLevel) } : {}),
    ...(enMaterialText ? { materialText: enMaterialText } : {}),
  } : null;

  const zhText = zh ? {
    ...(zh.name ? { name: zh.name } : {}),
    ...(Array.isArray(zh.entries) ? { entries: testEntriesToAst(zh.entries) } : {}),
    ...(Array.isArray(zh.entriesHigherLevel) ? { higherLevel: testEntriesToAst(zh.entriesHigherLevel) } : {}),
    ...(Array.isArray(zh.higherLevel) ? { higherLevel: testEntriesToAst(zh.higherLevel) } : {}),
    ...(zhMaterialText ? { materialText: zhMaterialText } : {}),
  } : null;

  const meta = {};
  if (primary.page !== undefined) meta.page = primary.page;
  if (primary.srd !== undefined) meta.srd = primary.srd;
  if (primary.srd52 !== undefined) meta.srd52 = primary.srd52;

  const rec = makeSpellShardRecord({
    id: options.id ?? options.key,
    source,
    rulesEdition,
    library,
    pairingStatus: options.pairingStatus,
    meta,
    stats,
    en: enText,
    zh: zhText,
    sideData: options.sideData ?? null,
    recipe: options.recipe ?? null,
  });
  if (englishName !== undefined) rec.identity.englishName = englishName;
  if (chineseName !== undefined) rec.identity.chineseName = chineseName;
  return rec;
}

/**
 * Convert raw 5etools monster feature arrays (`trait`/`action`/etc.) to `UniMonsterFeatureBlock[]`.
 * @param {unknown} list
 */
function convertMonsterFeatureList(list) {
  if (!Array.isArray(list)) return undefined;
  return list.map(f => ({
    ...(f?.name ? { name: Array.isArray(f.name) ? f.name : parseTestTagStringToInlines(String(f.name)) } : {}),
    ...(f?.ENG_name ? { engName: String(f.ENG_name) } : {}),
    entries: testEntriesToAst(f?.entries ?? []),
  }));
}

/**
 * Test-only helper: build a genuine Snapshot v2 `MonsterShardRecord` from concise 5etools-like monster shorthand.
 * @param {Record<string, any>} options
 * @returns {MonsterShardRecord}
 */
export function makeMonsterRecordFromShorthand(options = {}) {
  const en = options.english && typeof options.english === "object" ? options.english : null;
  const zh = options.chinese && typeof options.chinese === "object" ? options.chinese : null;
  const primary = en ?? zh ?? {};
  const source = options.source ?? primary.source ?? "MM";
  const englishName = Object.hasOwn(options, "englishName")
    ? options.englishName
    : (en?.name ?? zh?.ENG_name ?? null);
  const chineseName = Object.hasOwn(options, "chineseName")
    ? options.chineseName
    : (zh?.name ?? null);
  const rulesEdition = options.rulesEdition ?? (/^(?:XPHB|XDMG|XMM|FRHoF|EFA)$/i.test(source) ? "2024" : "2014");
  const library = options.library ?? "official";

  /** @type {Record<string, any>} */
  const stats = {};
  if (primary.size !== undefined) stats.sizes = Array.isArray(primary.size) ? primary.size : [primary.size];
  else if (primary.sizes !== undefined) stats.sizes = primary.sizes;

  if (primary.type !== undefined) {
    if (typeof primary.type === "string") {
      stats.creatureType = { primary: primary.type };
    } else if (primary.type && typeof primary.type === "object") {
      stats.creatureType = {
        primary: primary.type.type ?? primary.type.primary,
        ...(Array.isArray(primary.type.tags) ? { tags: primary.type.tags } : {}),
        ...(primary.type.swarmSize ? { swarmSize: primary.type.swarmSize } : {}),
      };
    }
  } else if (primary.creatureType !== undefined) {
    stats.creatureType = primary.creatureType;
  }

  if (primary.alignment !== undefined) stats.alignment = primary.alignment;
  if (primary.ac !== undefined) stats.ac = primary.ac;
  if (primary.hp !== undefined) stats.hp = primary.hp;
  if (primary.speed !== undefined) stats.speed = primary.speed;
  if (primary.initiative !== undefined) stats.initiative = primary.initiative;
  if (primary.cr !== undefined) stats.cr = primary.cr;

  if (primary.abilities && typeof primary.abilities === "object") {
    stats.abilities = primary.abilities;
  } else {
    /** @type {Record<string, any>} */
    const abs = {};
    for (const k of ["str", "dex", "con", "int", "wis", "cha"]) {
      if (primary[k] !== undefined) abs[k] = primary[k];
    }
    if (Object.keys(abs).length > 0) stats.abilities = abs;
  }
  if (primary.save !== undefined) stats.saves = primary.save;
  else if (primary.saves !== undefined) stats.saves = primary.saves;
  if (primary.skill !== undefined) stats.skills = primary.skill;
  else if (primary.skills !== undefined) stats.skills = primary.skills;
  if (primary.passive !== undefined) stats.passivePerception = primary.passive;
  else if (primary.passivePerception !== undefined) stats.passivePerception = primary.passivePerception;
  if (primary.senses !== undefined) stats.senses = primary.senses;
  if (primary.immune !== undefined) stats.immunities = primary.immune;
  else if (primary.immunities !== undefined) stats.immunities = primary.immunities;
  if (primary.resist !== undefined) stats.resistances = primary.resist;
  else if (primary.resistances !== undefined) stats.resistances = primary.resistances;
  if (primary.vulnerable !== undefined) stats.vulnerabilities = primary.vulnerable;
  else if (primary.vulnerabilities !== undefined) stats.vulnerabilities = primary.vulnerabilities;
  if (primary.conditionImmune !== undefined) stats.conditionImmunities = primary.conditionImmune;
  else if (primary.conditionImmunities !== undefined) stats.conditionImmunities = primary.conditionImmunities;
  if (primary.legendaryActions !== undefined) stats.legendaryActionsCount = primary.legendaryActions;
  else if (primary.legendaryActionsCount !== undefined) stats.legendaryActionsCount = primary.legendaryActionsCount;
  if (primary.legendaryActionsLair !== undefined) stats.legendaryActionsLairCount = primary.legendaryActionsLair;
  if (primary.spellcasting !== undefined) stats.spellcasting = primary.spellcasting;
  if (primary.actionNote !== undefined) stats.extra = { ...(stats.extra ?? {}), actionNote: primary.actionNote };

  const buildMonText = side => {
    if (!side || typeof side !== "object") return null;
    const out = {};
    if (side.name) out.name = side.name;
    if (Array.isArray(side.languages)) out.languagesText = side.languages;
    if (Array.isArray(side.languagesText)) out.languagesText = side.languagesText;
    if (Array.isArray(side.trait) || Array.isArray(side.traits)) out.trait = convertMonsterFeatureList(side.trait ?? side.traits);
    if (Array.isArray(side.action) || Array.isArray(side.actions)) out.action = convertMonsterFeatureList(side.action ?? side.actions);
    if (Array.isArray(side.bonus) || Array.isArray(side.bonusActions)) out.bonus = convertMonsterFeatureList(side.bonus ?? side.bonusActions);
    if (Array.isArray(side.reaction) || Array.isArray(side.reactions)) out.reaction = convertMonsterFeatureList(side.reaction ?? side.reactions);
    if (Array.isArray(side.legendary)) out.legendary = convertMonsterFeatureList(side.legendary);
    if (Array.isArray(side.mythic)) out.mythic = convertMonsterFeatureList(side.mythic);
    if (Array.isArray(side.spellcasting)) {
      out.spellcasting = side.spellcasting.map(sc => ({
        ...(sc?.name ? { name: Array.isArray(sc.name) ? sc.name : parseTestTagStringToInlines(String(sc.name)) } : {}),
        ...(Array.isArray(sc?.headerEntries) ? { headerEntries: testEntriesToAst(sc.headerEntries) } : {}),
        ...(Array.isArray(sc?.footerEntries) ? { footerEntries: testEntriesToAst(sc.footerEntries) } : {}),
      }));
    }
    return out;
  };

  let legendaryGroup = options.legendaryGroup ?? null;
  if (legendaryGroup && !legendaryGroup.kind && (legendaryGroup.english || legendaryGroup.chinese)) {
    legendaryGroup = makeUniRecord({
      kind: "legendary-group",
      source,
      edition: rulesEdition,
      library,
      en: legendaryGroup.english ? {
        name: legendaryGroup.english.name ?? englishName ?? "Legendary Group",
        ...(Array.isArray(legendaryGroup.english.lairActions) ? { lairActions: testEntriesToAst(legendaryGroup.english.lairActions) } : {}),
        ...(Array.isArray(legendaryGroup.english.regionalEffects) ? { regionalEffects: testEntriesToAst(legendaryGroup.english.regionalEffects) } : {}),
      } : null,
      zh: legendaryGroup.chinese ? {
        name: legendaryGroup.chinese.name ?? chineseName ?? "传奇组",
        ...(Array.isArray(legendaryGroup.chinese.lairActions) ? { lairActions: testEntriesToAst(legendaryGroup.chinese.lairActions) } : {}),
        ...(Array.isArray(legendaryGroup.chinese.regionalEffects) ? { regionalEffects: testEntriesToAst(legendaryGroup.chinese.regionalEffects) } : {}),
      } : null,
    });
  }

  const meta = {};
  if (primary.page !== undefined) meta.page = primary.page;
  if (primary.srd !== undefined) meta.srd = primary.srd;
  if (primary.srd52 !== undefined) meta.srd52 = primary.srd52;

  const rec = makeMonsterShardRecord({
    id: options.id ?? options.key,
    source,
    rulesEdition,
    library,
    pairingStatus: options.pairingStatus,
    meta,
    stats,
    en: buildMonText(en),
    zh: buildMonText(zh),
    legendaryGroup,
    sideData: options.sideData ?? null,
    recipe: options.recipe ?? null,
  });
  if (englishName !== undefined) rec.identity.englishName = englishName;
  if (chineseName !== undefined) rec.identity.chineseName = chineseName;
  return rec;
}

/**
 * Test-only helper: build a genuine Snapshot v2 `GenericEntityShardRecord` from concise 5etools-like shorthand.
 * @param {EntityType} prop
 * @param {Record<string, any>} options
 * @returns {GenericEntityShardRecord}
 */
export function makeGenericRecordFromShorthand(prop, options = {}) {
  const en = options.english && typeof options.english === "object" ? options.english : null;
  const zh = options.chinese && typeof options.chinese === "object" ? options.chinese : null;
  const primary = en ?? zh ?? {};
  const source = options.source ?? primary.source ?? "PHB";
  const subprop = options.subprop ?? null;
  const englishName = Object.hasOwn(options, "englishName")
    ? options.englishName
    : (en?.name ?? zh?.ENG_name ?? null);
  const chineseName = Object.hasOwn(options, "chineseName")
    ? options.chineseName
    : (zh?.name ?? null);
  const rulesEdition = options.rulesEdition ?? (/^(?:XPHB|XDMG|XMM|FRHoF|EFA)$/i.test(source) ? "2024" : "2014");
  const library = options.library ?? "official";

  /** @type {Record<string, any>} */
  const stats = { ...primary };
  for (const textKey of ["name", "ENG_name", "source", "page", "srd", "srd52", "entries", "additionalEntries", "fluff", "colLabels", "rows", "caption"]) {
    delete stats[textKey];
  }
  if (prop === "item") {
    if (primary.inherits && typeof primary.inherits === "object") {
      Object.assign(stats, primary.inherits);
      delete stats.inherits;
      delete stats.entries;
    }
    if (typeof primary.type === "string") {
      stats.typeCode = primary.type.split("|")[0];
      delete stats.type;
    }
    if (primary.weaponCategory || primary.dmg1 || primary.dmgType || primary.property || primary.range || primary.mastery) {
      stats.weapon = {
        ...(stats.weapon ?? {}),
        ...(primary.weaponCategory ? { category: primary.weaponCategory } : {}),
        ...(primary.dmg1 ? { dmg1: primary.dmg1 } : {}),
        ...(primary.dmg2 ? { dmg2: primary.dmg2 } : {}),
        ...(primary.dmgType ? { dmgType: primary.dmgType } : {}),
        ...(primary.property ? { properties: primary.property } : {}),
        ...(primary.range ? { range: primary.range } : {}),
        ...(primary.mastery ? { mastery: primary.mastery } : {}),
      };
    }
    if (primary.ac !== undefined || primary.stealth !== undefined || primary.strength !== undefined) {
      stats.armor = {
        ...(stats.armor ?? {}),
        ...(primary.ac !== undefined ? { ac: primary.ac } : {}),
        ...(primary.stealth !== undefined ? { stealthDisadvantage: Boolean(primary.stealth) } : {}),
        ...(primary.strength !== undefined ? { strength: Number(primary.strength) || primary.strength } : {}),
      };
    }
    if (primary.bonusWeapon || primary.bonusAc || primary.bonusShield || primary.bonusSpellAttack || primary.bonusSpellSaveDc || primary.bonusWeaponAttack || primary.bonusWeaponDamage) {
      stats.bonuses = {
        ...(stats.bonuses ?? {}),
        ...(primary.bonusWeapon ? { bonusWeapon: primary.bonusWeapon } : {}),
        ...(primary.bonusAc ? { bonusAc: primary.bonusAc } : {}),
        ...(primary.bonusShield ? { bonusShield: primary.bonusShield } : {}),
        ...(primary.bonusSpellAttack ? { bonusSpellAttack: primary.bonusSpellAttack } : {}),
        ...(primary.bonusSpellSaveDc ? { bonusSpellSaveDc: primary.bonusSpellSaveDc } : {}),
        ...(primary.bonusWeaponAttack ? { bonusWeaponAttack: primary.bonusWeaponAttack } : {}),
        ...(primary.bonusWeaponDamage ? { bonusWeaponDamage: primary.bonusWeaponDamage } : {}),
      };
    }
    if (primary.containerCapacity !== undefined) stats.containerCapacity = primary.containerCapacity;
  } else if (prop === "class") {
    if (primary.hd && typeof primary.hd === "object" && !stats.hitDie) stats.hitDie = primary.hd.faces;
    if (Array.isArray(primary.proficiency) && !stats.savingThrows) stats.savingThrows = primary.proficiency;
  } else if (prop === "race") {
    if (primary.size !== undefined && !stats.sizes) stats.sizes = Array.isArray(primary.size) ? primary.size : [primary.size];
  } else if (prop === "action") {
    if (Array.isArray(primary.time) && !stats.time) stats.time = primary.time;
  }

  const buildGenText = side => {
    if (!side || typeof side !== "object") return null;
    const out = {};
    if (side.name) out.name = side.name;
    if (side.shortName) out.shortName = side.shortName;
    const rawEntries = Array.isArray(side.entries)
      ? side.entries
      : (Array.isArray(side.inherits?.entries) ? side.inherits.entries : null);
    if (rawEntries) out.entries = testEntriesToAst(rawEntries);
    if (Array.isArray(side.additionalEntries)) out.additionalEntries = testEntriesToAst(side.additionalEntries);
    if (Array.isArray(side.classTableGroups) || Array.isArray(side.subclassTableGroups)) {
      out.tableGroups = side.classTableGroups ?? side.subclassTableGroups;
    }
    if (prop === "table" && (Array.isArray(side.colLabels) || Array.isArray(side.rows))) {
      out.table = [{
        t: "table",
        ...(side.caption ? { caption: parseTestTagStringToInlines(String(side.caption)) } : {}),
        headers: Array.isArray(side.colLabels) ? side.colLabels.map(h => parseTestTagStringToInlines(String(h))) : [],
        rows: Array.isArray(side.rows) ? side.rows.map(r => Array.isArray(r) ? r.map(c => (
          c && typeof c === "object" && c.type === "cell" && c.roll
            ? { t: "cell", roll: c.roll }
            : parseTestTagStringToInlines(String(c ?? ""))
        )) : []) : [],
      }];
    }
    return out;
  };

  const meta = {};
  if (primary.page !== undefined) meta.page = primary.page;
  if (primary.srd !== undefined) meta.srd = primary.srd;
  if (primary.srd52 !== undefined) meta.srd52 = primary.srd52;
  if (options.owner) meta.owner = options.owner;

  const derivedFeatureOwner = options.featureOwner ?? (
    (prop === "subclass" || prop === "classFeature" || prop === "subclassFeature")
    && (primary.className || primary.subclassShortName)
      ? {
          className: typeof primary.className === "string" ? primary.className : null,
          ...(typeof primary.subclassShortName === "string" ? { subclassName: primary.subclassShortName } : {}),
        }
      : undefined
  );

  const rec = makeGenericShardRecord({
    prop,
    subprop,
    id: options.id ?? options.key,
    source,
    rulesEdition,
    library,
    pairingStatus: options.pairingStatus,
    meta,
    stats,
    en: buildGenText(en),
    zh: buildGenText(zh),
    sideData: options.sideData ?? null,
    featureOwner: derivedFeatureOwner,
    parentSpeciesId: options.parentSpeciesId,
    recipe: options.recipe ?? null,
  });
  if (englishName !== undefined) rec.identity.englishName = englishName;
  if (chineseName !== undefined) rec.identity.chineseName = chineseName;
  return rec;
}
