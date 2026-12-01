// @ts-check

import { existsSync } from "node:fs";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { getCoreIconsSet } from "./lib/core-icons.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = resolve(__dirname, "..");
const DEFAULT_SRC_DIR = resolve(PROJECT_ROOT, "../../KuroNeko-fvtt-work/512-library/src");
const DEFAULT_OUT_FILE = resolve(PROJECT_ROOT, "module/scripts/domain/curated-core-icons.mjs");

const SCAN_SUBDIRS = Object.freeze(["features", "items", "monsters", "options"]);

/**
 * Placeholder or generic fallback icons that must NEVER enter the curated icon map.
 */
const EXCLUDED_PLACEHOLDER_ICON_RE = new RegExp(
  [
    "(?:^|/)(?:mystery-man|mystery-man-black|blank|placeholder)\\.(?:svg|webp|png)$",
    "^systems/dnd5e/icons/svg/items/[^/]+\\.svg$",
    "^systems/dnd5e/icons/svg/abilities/[^/]+\\.svg$",
    "^icons/svg/(?:book|d20-grey|d20-black|d20|combat|aura|item-bag|angel)\\.svg$",
  ].join("|"),
  "i",
);

/**
 * Generic fallback icons that converters or batch scripts often stamp onto broad categories.
 * Excluded when a more specific core icon exists for the same `(category, normalizedName)`,
 * and excluded outright on weapon/race/subclass batch fallbacks where structural heuristics are superior.
 */
const LOW_PRIORITY_GENERIC_ICONS = new Set([
  "icons/skills/melee/strike-sword-slashing-red.webp",
  "icons/weapons/bows/shortbow-recurve-leather.webp",
  "icons/skills/social/intimidation-impressing.webp",
  "icons/sundries/books/book-embossed-jewel-gold-purple.webp",
  "icons/sundries/books/book-worn-brown.webp",
]);

/**
 * Bare canonical SRD class / species / background names whose official `systems/dnd5e/icons/{classes,species,backgrounds}/*.webp`
 * artwork is authoritative and must not be shadowed by a setting-specific homebrew entry sharing the bare name (e.g. Obojima `#race/Elf`).
 */
const PROTECTED_CANONICAL_ORIGIN_CLASS_KEYS = new Set([
  "barbarian", "bard", "cleric", "druid", "fighter", "monk", "paladin", "ranger", "rogue", "sorcerer", "warlock", "wizard",
  "野蛮人", "吟游诗人", "牧师", "德鲁伊", "战士", "武僧", "圣武士", "游侠", "游荡者", "术士", "邪术师", "法师",
  "dragonborn", "drow", "dwarf", "hill dwarf", "mountain dwarf", "elf", "high elf", "wood elf",
  "gnome", "forest gnome", "rock gnome", "goliath", "halfling", "lightfoot halfling", "stout halfling",
  "human", "orc", "half-orc", "half-elf", "tiefling",
  "龙裔", "卓尔", "矮人", "丘陵矮人", "山地矮人", "精灵", "高等精灵", "木精灵",
  "侏儒", "森林侏儒", "岩侏儒", "歌利亚", "半身人", "轻足半身人", "强心半身人",
  "人类", "兽人", "半兽人", "半精灵", "提夫林",
  "acolyte", "criminal", "sage", "soldier",
  "侍僧", "罪犯", "智者", "学者", "士兵",
]);

/**
 * Normalize an English or Chinese entity name for deterministic curated icon lookup.
 * @param {unknown} raw
 * @returns {string}
 */
export function normalizeCuratedKey(raw) {
  if (typeof raw !== "string") return "";
  return raw
    .normalize("NFKC")
    .trim()
    .toLowerCase()
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/\s+/g, " ");
}

/**
 * Map a 512-library Foundry document `type` to a compact curated category bucket.
 * @param {unknown} docType
 * @returns {"spell" | "item" | "feat" | "class" | "subclass" | "race" | "background" | "monster" | null}
 */
function resolveCuratedCategory(docType) {
  switch (docType) {
    case "spell":
      return "spell";
    case "weapon":
    case "equipment":
    case "consumable":
    case "tool":
    case "container":
    case "loot":
      return "item";
    case "feat":
      return "feat";
    case "class":
      return "class";
    case "subclass":
      return "subclass";
    case "race":
      return "race";
    case "background":
      return "background";
    case "npc":
      return "monster";
    default:
      return null;
  }
}

/**
 * Extract clean English original name(s) from a 512-library Foundry JSON document.
 * Reads `flags.babele.originalName`, `#<kind>/<EnglishName>` in `flags["512-library"].source`,
 * and unambiguous bilingual `"中文名 English Name"` titles.
 * @param {Record<string, unknown>} doc
 * @returns {string[]}
 */
export function extractDocumentEnglishNames(doc) {
  /** @type {Set<string>} */
  const out = new Set();
  const flags = doc.flags && typeof doc.flags === "object"
    ? /** @type {Record<string, unknown>} */ (doc.flags)
    : null;

  const babele = flags?.babele && typeof flags.babele === "object"
    ? /** @type {Record<string, unknown>} */ (flags.babele)
    : null;
  if (typeof babele?.originalName === "string") {
    const orig = babele.originalName.trim();
    if (orig && /[A-Za-z]/.test(orig) && !/[\u4e00-\u9fff]/.test(orig)) {
      out.add(orig);
    }
  }

  const lib512 = flags?.["512-library"] && typeof flags["512-library"] === "object"
    ? /** @type {Record<string, unknown>} */ (flags["512-library"])
    : null;
  const sourceStr = typeof lib512?.source === "string" ? lib512.source.trim() : "";
  const hashIdx = sourceStr.indexOf("#");
  if (hashIdx >= 0) {
    const fragment = sourceStr.slice(hashIdx + 1);
    const slashIdx = fragment.indexOf("/");
    if (slashIdx >= 0) {
      const kind = fragment.slice(0, slashIdx).trim();
      const rest = fragment.slice(slashIdx + 1).trim();
      let candidate = "";

      switch (kind) {
        case "spell":
        case "item":
        case "baseitem":
        case "feat":
        case "optionalfeature":
        case "classFeature":
        case "subclassFeature":
        case "class":
        case "subclass":
        case "race":
        case "background":
        case "monster":
        case "reward":
        case "charoption":
          candidate = rest.split("|")[0]?.trim() ?? "";
          break;
        case "subrace": {
          const parts = rest.split("|");
          candidate = (parts.length >= 3 ? parts[2] : parts[0])?.trim() ?? "";
          break;
        }
        case "magicvariant": {
          const first = rest.split("|")[0]?.trim() ?? "";
          if (/[A-Za-z]/.test(first) && !/[\u4e00-\u9fff]/.test(first)) {
            candidate = first;
          }
          break;
        }
        case "raceTrait":
        case "featOption": {
          const segs = rest.split("/");
          const last = segs[segs.length - 1]?.trim() ?? "";
          if (last && !/^\d+$/.test(last)) {
            candidate = last;
          }
          break;
        }
        default:
          break;
      }

      if (candidate && /[A-Za-z]/.test(candidate) && !/[\u4e00-\u9fff]/.test(candidate)) {
        out.add(candidate);
      }
    }
  }

  if (typeof doc.name === "string") {
    const trimmedName = doc.name.trim();
    const bilingualMatch = /^[\u4e00-\u9fff·•（()）\s]+\s+([A-Za-z][A-Za-z0-9'’\s,:-]+)$/.exec(trimmedName);
    if (bilingualMatch) {
      out.add(bilingualMatch[1].trim());
    }
  }

  return [...out];
}

/**
 * Determine whether a candidate icon should be skipped for a specific `(category, docType, key)`.
 * @param {{
 *   category: string,
 *   docType: string,
 *   key: string,
 *   img: string,
 *   coreSet: ReadonlySet<string>,
 * }} params
 * @returns {boolean}
 */
function shouldSkipObservation({ category, docType, key, img, coreSet }) {
  if (!img || !coreSet.has(img)) return true;
  if (EXCLUDED_PLACEHOLDER_ICON_RE.test(img)) return true;

  // Skip generic melee/ranged defaults on weapons so `baseItem` weapon heuristics aren't shadowed
  if (
    docType === "weapon"
    && (img === "icons/skills/melee/strike-sword-slashing-red.webp"
      || img === "icons/weapons/bows/shortbow-recurve-leather.webp")
  ) {
    return true;
  }

  // Skip batch-converter generic social icon stamped across unrelated races/subclasses
  if (
    (category === "race" || category === "subclass")
    && img === "icons/skills/social/intimidation-impressing.webp"
  ) {
    return true;
  }

  // Protect canonical SRD class/race/background bare names from setting-specific homebrew icons
  if (
    (category === "class" || category === "race" || category === "background")
    && PROTECTED_CANONICAL_ORIGIN_CLASS_KEYS.has(key)
    && !img.startsWith("systems/dnd5e/icons/classes/")
    && !img.startsWith("systems/dnd5e/icons/species/")
    && !img.startsWith("systems/dnd5e/icons/backgrounds/")
  ) {
    return true;
  }

  return false;
}

/**
 * Scan `512-library/src/{features,items,monsters,options}/*.json` and build a deterministic
 * palette + per-category index table.
 * @param {string} srcDir
 */
export async function extractCuratedCoreIconData(srcDir = DEFAULT_SRC_DIR) {
  if (!existsSync(srcDir)) {
    throw new Error(`512-library source directory not found: ${srcDir}`);
  }
  const coreSet = getCoreIconsSet();
  /** @type {readonly ("spell" | "item" | "feat" | "class" | "subclass" | "race" | "background" | "monster")[]} */
  const categories = ["spell", "item", "feat", "class", "subclass", "race", "background", "monster"];

  /** @type {Map<string, Map<string, Map<string, number>>>} */
  const countsByCatAndKey = new Map(categories.map(c => [c, new Map()]));
  let scannedFiles = 0;

  /**
   * @param {string} category
   * @param {string} docType
   * @param {string} rawName
   * @param {string} img
   */
  const recordCandidate = (category, docType, rawName, img) => {
    const key = normalizeCuratedKey(rawName);
    if (!key || key.includes("\t") || key.includes("\n") || key.includes("\r")) return;
    if (shouldSkipObservation({ category, docType, key, img, coreSet })) return;

    const catMap = countsByCatAndKey.get(category);
    if (!catMap) return;
    let imgCounts = catMap.get(key);
    if (!imgCounts) {
      imgCounts = new Map();
      catMap.set(key, imgCounts);
    }
    imgCounts.set(img, (imgCounts.get(img) ?? 0) + 1);
  };

  for (const sub of SCAN_SUBDIRS) {
    const dir = join(srcDir, sub);
    if (!existsSync(dir)) continue;
    const files = (await readdir(dir)).filter(f => f.endsWith(".json")).sort();
    for (const file of files) {
      scannedFiles += 1;
      const rawText = await readFile(join(dir, file), "utf8");
      const doc = /** @type {Record<string, unknown>} */ (JSON.parse(rawText));
      const docType = typeof doc.type === "string" ? doc.type.trim() : "";
      const category = resolveCuratedCategory(docType);
      if (!category) continue;
      const img = typeof doc.img === "string" ? doc.img.trim() : "";
      if (!img) continue;

      if (typeof doc.name === "string" && doc.name.trim()) {
        recordCandidate(category, docType, doc.name, img);
      }
      for (const enName of extractDocumentEnglishNames(doc)) {
        recordCandidate(category, docType, enName, img);
      }
    }
  }

  /** @type {Set<string>} */
  const paletteSet = new Set();
  /** @type {Map<string, Array<[string, string]>>} */
  const selectedByCat = new Map();

  for (const category of categories) {
    const catMap = countsByCatAndKey.get(category) ?? new Map();
    /** @type {Array<[string, string]>} */
    const resolvedPairs = [];
    const sortedKeys = [...catMap.keys()].sort();

    for (const key of sortedKeys) {
      const imgCounts = /** @type {Map<string, number>} */ (catMap.get(key));
      let candidates = [...imgCounts.entries()];
      const nonLowPriority = candidates.filter(([img]) => !LOW_PRIORITY_GENERIC_ICONS.has(img));
      if (nonLowPriority.length > 0) {
        candidates = nonLowPriority;
      }
      // Deterministic selection: highest frequency first, then lexicographical icon path
      candidates.sort((a, b) => (b[1] - a[1]) || a[0].localeCompare(b[0]));
      const chosenImg = candidates[0][0];
      paletteSet.add(chosenImg);
      resolvedPairs.push([key, chosenImg]);
    }
    selectedByCat.set(category, resolvedPairs);
  }

  const palette = [...paletteSet].sort();
  /** @type {Map<string, number>} */
  const paletteIndex = new Map(palette.map((p, i) => [p, i]));

  /** @type {Record<string, Array<[string, number]>>} */
  const indexedByCategory = {};
  let totalMappings = 0;
  for (const category of categories) {
    const pairs = selectedByCat.get(category) ?? [];
    indexedByCategory[category] = pairs.map(([key, img]) => {
      const idx = paletteIndex.get(img);
      if (idx === undefined) throw new Error(`Missing palette index for ${img}`);
      totalMappings += 1;
      return [key, idx];
    });
  }

  return {
    scannedFiles,
    palette,
    indexedByCategory,
    totalMappings,
  };
}

/**
 * Render `module/scripts/domain/curated-core-icons.mjs` source text.
 * @param {{
 *   palette: string[],
 *   indexedByCategory: Record<string, Array<[string, number]>>,
 * }} data
 * @returns {string}
 */
export function renderCuratedCoreIconsModule({ palette, indexedByCategory }) {
  const paletteLines = palette.map(p => `  ${JSON.stringify(p)},`).join("\n");
  const categoryOrder = ["spell", "item", "feat", "class", "subclass", "race", "background", "monster"];
  const packedBlocks = categoryOrder
    .map(cat => {
      const packed = (indexedByCategory[cat] ?? [])
        .map(([k, idx]) => `${k}\t${idx}`)
        .join("\n");
      return `  ${cat}: unpackCategory(${JSON.stringify(packed)}),`;
    })
    .join("\n");

  return `// @ts-check
// Generated by tools/extract-core-icon-map.mjs — DO NOT EDIT BY HAND.
// Every icon path in ICON_PALETTE is verified against Foundry V13.351 + dnd5e 5.3.3 core icons.

/**
 * @typedef {"spell" | "item" | "feat" | "class" | "subclass" | "race" | "background" | "monster"} CuratedIconCategory
 */

/**
 * Deduplicated palette of verified Foundry V13 + \`dnd5e\` 5.3.3 core icon paths.
 * @type {readonly string[]}
 */
export const ICON_PALETTE = Object.freeze([
${paletteLines}
]);

/**
 * Unpack a compact \`"key\\tpaletteIdx\\n..."\` block once at module load into a frozen lookup table.
 * @param {string} block
 * @returns {Readonly<Record<string, number>>}
 */
function unpackCategory(block) {
  /** @type {Record<string, number>} */
  const map = Object.create(null);
  if (!block) return Object.freeze(map);
  let start = 0;
  const len = block.length;
  while (start < len) {
    let nl = block.indexOf("\\n", start);
    if (nl === -1) nl = len;
    const tab = block.indexOf("\\t", start);
    if (tab > start && tab < nl) {
      map[block.slice(start, tab)] = Number(block.slice(tab + 1, nl));
    }
    start = nl + 1;
  }
  return Object.freeze(map);
}

/**
 * Compact per-category \`normalizedName -> ICON_PALETTE index\` tables unpacked once at module load
 * (zero allocation during runtime lookups).
 * @type {Readonly<Record<CuratedIconCategory, Readonly<Record<string, number>>>>}
 */
export const CURATED_ICON_TABLES = Object.freeze({
${packedBlocks}
});

/**
 * Normalize an English or Chinese entity name into a canonical curated lookup key.
 * @param {unknown} raw
 * @returns {string}
 */
export function normalizeCuratedIconKey(raw) {
  if (typeof raw !== "string") return "";
  return raw
    .normalize("NFKC")
    .trim()
    .toLowerCase()
    .replace(/[\\u2018\\u2019]/g, "'")
    .replace(/\\s+/g, " ");
}

/**
 * Map a Neptunium \`EntityType\` / \`prop\` to its curated icon table category.
 * @param {string} prop
 * @returns {CuratedIconCategory | null}
 */
export function resolveCuratedIconCategory(prop) {
  switch (prop) {
    case "spell":
      return "spell";
    case "item":
      return "item";
    case "feat":
    case "optionalfeature":
    case "classFeature":
    case "subclassFeature":
    case "reward":
      return "feat";
    case "class":
      return "class";
    case "subclass":
      return "subclass";
    case "race":
      return "race";
    case "background":
      return "background";
    case "monster":
      return "monster";
    default:
      return null;
  }
}

/**
 * Look up a curated core icon path by entity \`prop\`/category and exact English or Chinese name.
 * Returns \`null\` when no curated entry matches.
 * @param {string} propOrCategory
 * @param {string | null | undefined} [englishName]
 * @param {string | null | undefined} [chineseName]
 * @returns {string | null}
 */
export function lookupCuratedCoreIcon(propOrCategory, englishName = null, chineseName = null) {
  const category = resolveCuratedIconCategory(propOrCategory);
  if (!category) return null;
  const table = CURATED_ICON_TABLES[category];

  const enKey = normalizeCuratedIconKey(englishName);
  if (enKey) {
    const idx = table[enKey];
    if (idx !== undefined) return ICON_PALETTE[idx] ?? null;
  }

  const zhKey = normalizeCuratedIconKey(chineseName);
  if (zhKey && zhKey !== enKey) {
    const idx = table[zhKey];
    if (idx !== undefined) return ICON_PALETTE[idx] ?? null;
  }

  return null;
}
`;
}

/**
 * CLI entrypoint for `tools/extract-core-icon-map.mjs`.
 * @param {readonly string[]} argv
 */
export async function runExtractCoreIconMapCli(argv) {
  let srcDir = DEFAULT_SRC_DIR;
  let outFile = DEFAULT_OUT_FILE;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--src") {
      srcDir = resolve(argv[++i] ?? "");
    } else if (arg === "--out") {
      outFile = resolve(argv[++i] ?? "");
    } else if (arg === "--help" || arg === "-h") {
      console.log("Usage: node tools/extract-core-icon-map.mjs [--src <512-library/src>] [--out <curated-core-icons.mjs>]");
      return;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  const extracted = await extractCuratedCoreIconData(srcDir);
  const content = renderCuratedCoreIconsModule(extracted);
  await writeFile(outFile, content, "utf8");

  const summary = Object.fromEntries(
    Object.entries(extracted.indexedByCategory).map(([k, v]) => [k, v.length]),
  );
  console.log(
    `Generated ${outFile} from ${extracted.scannedFiles} files: `
      + `${extracted.palette.length} palette icons, ${extracted.totalMappings} keys (${JSON.stringify(summary)}), `
      + `${(Buffer.byteLength(content, "utf8") / 1024).toFixed(1)} KB`,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runExtractCoreIconMapCli(process.argv.slice(2)).catch(err => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  });
}
