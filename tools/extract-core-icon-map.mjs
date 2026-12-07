// @ts-check

import { existsSync } from "node:fs";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { repairUpstreamIconPath } from "../module/scripts/domain/core-icon-resolver.mjs";
import { getCoreIconsSet } from "./lib/core-icons.mjs";
import { openZipArchive } from "./lib/zip-reader.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = resolve(__dirname, "..");
const DEFAULT_SRC_DIR = resolve(PROJECT_ROOT, "../../KuroNeko/fvtt-work/512-library/src");
const DEFAULT_PLUTONIUM_ZIP = resolve(PROJECT_ROOT, "../../plutonium-next/plutonium-foundry13.zip");
const RELOCATED_ZH_SITE_ZIP = resolve(
  PROJECT_ROOT,
  "../../KuroNeko/local-5etools/.cache/zh-upstream/5etools-local/site.zip",
);
const DEFAULT_ZH_SITE_ZIP = existsSync(RELOCATED_ZH_SITE_ZIP)
  ? RELOCATED_ZH_SITE_ZIP
  : resolve(PROJECT_ROOT, "../../KuroNeko/local-5etools/5etools-local/site.zip");
const DEFAULT_OUT_FILE = resolve(PROJECT_ROOT, "module/scripts/domain/curated-core-icons.mjs");

const SCAN_SUBDIRS = Object.freeze(["features", "items", "monsters", "options"]);

/**
 * Placeholder, monochrome wireframe SVG, or cross-category generic icons that must NEVER enter the curated icon map.
 * All `.svg` icons under `systems/dnd5e/icons/svg/` and `icons/svg/` are excluded so curated tables only carry painted core `.webp`/`.png` art.
 */
const EXCLUDED_PLACEHOLDER_ICON_RE = new RegExp(
  [
    "(?:^|/)(?:mystery-man|mystery-man-black|blank|placeholder)(?:[-_][^/]*)?\\.(?:svg|webp|png)$",
    "^systems/dnd5e/icons/svg/",
    "^icons/svg/",
  ].join("|"),
  "i",
);

/**
 * Generic fallback icons that converters or batch scripts often stamp onto broad categories.
 */
const EXCLUDED_BATCH_FALLBACK_ICONS = new Set([
  "icons/skills/melee/strike-sword-slashing-red.webp",
  "icons/weapons/bows/shortbow-recurve-leather.webp",
  "icons/skills/social/intimidation-impressing.webp",
  "icons/sundries/books/book-embossed-jewel-gold-purple.webp",
  "icons/sundries/books/book-worn-brown.webp",
  "icons/skills/melee/sword-damaged-broken-purple.webp",
  "icons/sundries/lights/candles-lit-red-evil.webp",
  "icons/magic/fire/barrier-shield-explosion-yellow.webp",
  "icons/magic/time/clock-spinning-gold-pink.webp",
  "icons/sundries/gaming/playing-cards.webp",
  "icons/skills/social/diplomacy-handshake-yellow.webp",
  "icons/creatures/mammals/spirit-deer-herd-blue.webp",
]);

/**
 * Per-category anti-stamp frequency ceilings for `512-library` observations (measured in distinct base entity names
 * so `+1/+2/+3` or rarity variants of the same item count once, while batch/school stamps across unrelated entries are rejected).
 * Authoritative 1-to-1 entries from `plutonium/data/icon-spell.json` bypass these heuristic batch limits.
 * @type {Readonly<Record<string, { maxPerBatch: number, maxGlobal: number }>>}
 */
const CATEGORY_STAMP_LIMITS = Object.freeze({
  spell: { maxPerBatch: 2, maxGlobal: 3 },
  item: { maxPerBatch: 3, maxGlobal: 6 },
  feat: { maxPerBatch: 3, maxGlobal: 5 },
  class: { maxPerBatch: 2, maxGlobal: 3 },
  subclass: { maxPerBatch: 2, maxGlobal: 3 },
  race: { maxPerBatch: 3, maxGlobal: 4 },
  background: { maxPerBatch: 2, maxGlobal: 3 },
  monster: { maxPerBatch: 8, maxGlobal: 12 },
});

/**
 * Bare canonical SRD class / species / background names whose official `systems/dnd5e/icons/{classes,species,backgrounds}/*.webp`
 * artwork is authoritative and must not be shadowed by a setting-specific homebrew entry sharing the bare name.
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
 * Collapse tier/rarity/level suffixes (`+1`, `+2`, `(Rare)`, `（极珍稀）`, `（休眠）`, `（11级）`) into a base entity stem
 * strictly for counting distinct base entities per icon when detecting batch stamps.
 * @param {string} rawName
 * @returns {string}
 */
function normalizeBaseStemForStampCount(rawName) {
  return normalizeCuratedKey(rawName)
    .replace(/^[+-]\d+\s*/g, "")
    .replace(/\s*(?:\([^)]*\)|（[^）]*）)\s*/g, " ")
    .replace(/\s+\d+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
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
 * Determine whether a candidate icon from `512-library` should be skipped for `(category, key, img)`.
 * @param {{
 *   category: string,
 *   key: string,
 *   img: string,
 *   coreSet: ReadonlySet<string>,
 *   fromAuthoritativeSpellMap?: boolean,
 * }} params
 * @returns {boolean}
 */
function shouldSkipObservation({ category, key, img, coreSet, fromAuthoritativeSpellMap = false }) {
  if (!img || !coreSet.has(img)) return true;
  if (EXCLUDED_PLACEHOLDER_ICON_RE.test(img)) return true;

  if (!fromAuthoritativeSpellMap && EXCLUDED_BATCH_FALLBACK_ICONS.has(img)) {
    return true;
  }

  // Never allow class/species/background system emblems on spells, items, feats, or monsters
  if (
    img.startsWith("systems/dnd5e/icons/")
    && category !== "class"
    && category !== "race"
    && category !== "background"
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
 * Load canonical 1-to-1 official spell core icons from `plutonium/data/icon-spell.json` and pair Chinese names
 * from `site.zip` (`data/spells/spells-*.json`) when present.
 * @param {{
 *   plutoniumZipPath?: string | null,
 *   zhSiteZipPath?: string | null,
 *   coreSet: ReadonlySet<string>,
 * }} params
 * @returns {Promise<Array<{ key: string, img: string }>>}
 */
async function loadAuthoritativeSpellCoreIcons({ plutoniumZipPath, zhSiteZipPath, coreSet }) {
  if (!plutoniumZipPath || !existsSync(plutoniumZipPath)) {
    return [];
  }

  const pZip = await openZipArchive(plutoniumZipPath);
  /** @type {Record<string, Record<string, string>> | null} */
  let iconSpellJson = null;
  try {
    if (pZip.has("plutonium/data/icon-spell.json")) {
      iconSpellJson = /** @type {Record<string, Record<string, string>>} */ (
        await pZip.readJson("plutonium/data/icon-spell.json")
      );
    }
  } finally {
    await pZip.close();
  }
  if (!iconSpellJson || typeof iconSpellJson !== "object") {
    return [];
  }

  /** @type {Map<string, string>} */
  const zhBySrcAndEn = new Map();
  /** @type {Map<string, string>} */
  const zhByEn = new Map();

  if (zhSiteZipPath && existsSync(zhSiteZipPath)) {
    const sZip = await openZipArchive(zhSiteZipPath);
    try {
      const spellEntries = sZip
        .listEntries()
        .filter(e => /^data\/spells\/spells-[^/]+\.json$/i.test(e) && !/fluff/i.test(e))
        .sort();
      for (const entryName of spellEntries) {
        const data = /** @type {{ spell?: Array<Record<string, unknown>> }} */ (await sZip.readJson(entryName));
        for (const sp of data.spell ?? []) {
          const enRaw = typeof sp.ENG_name === "string" ? sp.ENG_name.trim() : "";
          const zhRaw = typeof sp.name === "string" ? sp.name.trim() : "";
          const srcRaw = typeof sp.source === "string" ? sp.source.trim().toUpperCase() : "";
          if (!enRaw || !zhRaw) continue;
          const enNorm = normalizeCuratedKey(enRaw);
          if (!enNorm) continue;
          if (srcRaw) {
            zhBySrcAndEn.set(`${srcRaw}|${enNorm}`, zhRaw);
          }
          if (!zhByEn.has(enNorm)) {
            zhByEn.set(enNorm, zhRaw);
          }
        }
      }
    } finally {
      await sZip.close();
    }
  }

  /** @type {Array<{ key: string, img: string }>} */
  const out = [];
  for (const [rawSrc, spellMap] of Object.entries(iconSpellJson)) {
    if (!spellMap || typeof spellMap !== "object") continue;
    const srcUpper = rawSrc.trim().toUpperCase();
    for (const [enName, rawImg] of Object.entries(spellMap)) {
      if (typeof rawImg !== "string") continue;
      const repaired = repairUpstreamIconPath(rawImg.trim());
      const enKey = normalizeCuratedKey(enName);
      if (!enKey) continue;
      if (shouldSkipObservation({ category: "spell", key: enKey, img: repaired, coreSet, fromAuthoritativeSpellMap: true })) {
        continue;
      }
      out.push({ key: enKey, img: repaired });

      const zhName = zhBySrcAndEn.get(`${srcUpper}|${enKey}`) ?? zhByEn.get(enKey) ?? "";
      const zhKey = normalizeCuratedKey(zhName);
      if (zhKey && zhKey !== enKey) {
        out.push({ key: zhKey, img: repaired });
      }
    }
  }

  return out;
}

/**
 * Scan authoritative official spell core icons + `512-library/src/{features,items,monsters,options}/*.json`
 * (purging batch/category stamps) and build a deterministic palette + per-category index table.
 * @param {string} [srcDir]
 * @param {{ plutoniumZipPath?: string | null, zhSiteZipPath?: string | null }} [options]
 */
export async function extractCuratedCoreIconData(srcDir = DEFAULT_SRC_DIR, options = {}) {
  if (!existsSync(srcDir)) {
    throw new Error(`512-library source directory not found: ${srcDir}`);
  }
  const plutoniumZipPath = options.plutoniumZipPath !== undefined ? options.plutoniumZipPath : DEFAULT_PLUTONIUM_ZIP;
  const zhSiteZipPath = options.zhSiteZipPath !== undefined ? options.zhSiteZipPath : DEFAULT_ZH_SITE_ZIP;

  const coreSet = getCoreIconsSet();
  /** @type {readonly ("spell" | "item" | "feat" | "class" | "subclass" | "race" | "background" | "monster")[]} */
  const categories = ["spell", "item", "feat", "class", "subclass", "race", "background", "monster"];

  /** @type {Map<string, Map<string, Map<string, number>>>} */
  const countsByCatAndKey = new Map(categories.map(c => [c, new Map()]));
  let scannedFiles = 0;

  /**
   * @param {string} category
   * @param {string} rawKey
   * @param {string} img
   * @param {number} weight
   * @param {boolean} [fromAuthoritativeSpellMap]
   */
  const recordCandidate = (category, rawKey, img, weight, fromAuthoritativeSpellMap = false) => {
    const key = normalizeCuratedKey(rawKey);
    if (!key || key.includes("\t") || key.includes("\n") || key.includes("\r")) return;
    if (shouldSkipObservation({ category, key, img, coreSet, fromAuthoritativeSpellMap })) return;

    const catMap = countsByCatAndKey.get(category);
    if (!catMap) return;
    let imgCounts = catMap.get(key);
    if (!imgCounts) {
      imgCounts = new Map();
      catMap.set(key, imgCounts);
    }
    imgCounts.set(img, (imgCounts.get(img) ?? 0) + weight);
  };

  // 1. Authoritative 1-to-1 official spell core icons (weight 100 so they always win over community observations)
  const authoritativeSpells = await loadAuthoritativeSpellCoreIcons({
    plutoniumZipPath,
    zhSiteZipPath,
    coreSet,
  });
  for (const { key, img } of authoritativeSpells) {
    recordCandidate("spell", key, img, 100, true);
  }

  // 2. First pass over 512-library/src to measure distinct base entity stems per (batch, category, img) & (category, img)
  /** @type {Array<{ category: string, batch: string, img: string, names: string[] }>} */
  const rawLibraryRecords = [];
  /** @type {Map<string, Set<string>>} */
  const stemsByBatchCatImg = new Map();
  /** @type {Map<string, Set<string>>} */
  const stemsByCatImg = new Map();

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
      const rawImg = typeof doc.img === "string" ? doc.img.trim() : "";
      if (!rawImg) continue;
      const img = repairUpstreamIconPath(rawImg);
      if (!coreSet.has(img) || EXCLUDED_PLACEHOLDER_ICON_RE.test(img) || EXCLUDED_BATCH_FALLBACK_ICONS.has(img)) {
        continue;
      }
      if (
        img.startsWith("systems/dnd5e/icons/")
        && category !== "class"
        && category !== "race"
        && category !== "background"
      ) {
        continue;
      }

      const flags = doc.flags && typeof doc.flags === "object"
        ? /** @type {Record<string, unknown>} */ (doc.flags)
        : null;
      const lib512 = flags?.["512-library"] && typeof flags["512-library"] === "object"
        ? /** @type {Record<string, unknown>} */ (flags["512-library"])
        : null;
      const batch = typeof lib512?.batch === "string" && lib512.batch.trim() ? lib512.batch.trim() : sub;

      /** @type {string[]} */
      const names = [];
      if (typeof doc.name === "string" && doc.name.trim()) {
        names.push(doc.name.trim());
      }
      for (const enName of extractDocumentEnglishNames(doc)) {
        names.push(enName);
      }
      if (names.length === 0) continue;

      const primaryStem = normalizeBaseStemForStampCount(names[names.length - 1] || names[0]) || file;
      const batchKey = `${batch}|${category}|${img}`;
      const catKey = `${category}|${img}`;

      let bSet = stemsByBatchCatImg.get(batchKey);
      if (!bSet) {
        bSet = new Set();
        stemsByBatchCatImg.set(batchKey, bSet);
      }
      bSet.add(primaryStem);

      let cSet = stemsByCatImg.get(catKey);
      if (!cSet) {
        cSet = new Set();
        stemsByCatImg.set(catKey, cSet);
      }
      cSet.add(primaryStem);

      rawLibraryRecords.push({ category, batch, img, names });
    }
  }

  // 3. Second pass: keep ONLY genuinely specific per-entry icons that do not exceed batch/category stamp thresholds
  for (const rec of rawLibraryRecords) {
    const limits = CATEGORY_STAMP_LIMITS[rec.category] ?? { maxPerBatch: 2, maxGlobal: 4 };
    const batchCount = stemsByBatchCatImg.get(`${rec.batch}|${rec.category}|${rec.img}`)?.size ?? 0;
    const globalCount = stemsByCatImg.get(`${rec.category}|${rec.img}`)?.size ?? 0;
    if (batchCount > limits.maxPerBatch || globalCount > limits.maxGlobal) {
      continue;
    }
    for (const rawName of rec.names) {
      recordCandidate(rec.category, rawName, rec.img, 1, false);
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
      const candidates = [...imgCounts.entries()];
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
    authoritativeSpellMappings: authoritativeSpells.length,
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
  let plutoniumZipPath = DEFAULT_PLUTONIUM_ZIP;
  let zhSiteZipPath = DEFAULT_ZH_SITE_ZIP;
  let outFile = DEFAULT_OUT_FILE;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--src") {
      srcDir = resolve(argv[++i] ?? "");
    } else if (arg === "--plutonium-zip") {
      plutoniumZipPath = resolve(argv[++i] ?? "");
    } else if (arg === "--zh-site-zip") {
      zhSiteZipPath = resolve(argv[++i] ?? "");
    } else if (arg === "--out") {
      outFile = resolve(argv[++i] ?? "");
    } else if (arg === "--help" || arg === "-h") {
      console.log(
        "Usage: node tools/extract-core-icon-map.mjs [--src <512-library/src>] [--plutonium-zip <plutonium.zip>] [--zh-site-zip <site.zip>] [--out <curated-core-icons.mjs>]",
      );
      return;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  const extracted = await extractCuratedCoreIconData(srcDir, { plutoniumZipPath, zhSiteZipPath });
  const content = renderCuratedCoreIconsModule(extracted);
  await writeFile(outFile, content, "utf8");

  const summary = Object.fromEntries(
    Object.entries(extracted.indexedByCategory).map(([k, v]) => [k, v.length]),
  );
  console.log(
    `Generated ${outFile} from ${extracted.scannedFiles} files + ${extracted.authoritativeSpellMappings} official spell keys: `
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
