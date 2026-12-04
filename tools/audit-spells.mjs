// @ts-check

import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

import { buildSnapshotArtifacts } from "../module/scripts/domain/builder/snapshot-builder.mjs";
import { convertSpellRecord } from "../module/scripts/domain/spell-converter.mjs";
import {
  auditSpellCorpus,
  classifySpellArchetype,
  compareAgainstReferenceSpells,
  renderSpellAuditMarkdown,
} from "./lib/spell-auditor.mjs";
import { loadChineseAllSources, loadEnglishAllSources } from "./lib/sources.mjs";

/** @typedef {import('../types/snapshot.d.ts').SpellShardRecord} SpellShardRecord */
/** @typedef {import('./lib/spell-auditor.mjs').SpellAuditInputEntry} SpellAuditInputEntry */

const BOOLEAN_FLAGS = new Set(["help", "offline", "json", "fail-on-error"]);
const REPEATABLE_FLAGS = new Set(["reference-json", "reference-dir"]);

/**
 * Parse CLI flags for `tools/audit-spells.mjs`.
 * @param {readonly string[]} argv
 * @returns {{
 *   flags: Record<string, string | boolean>,
 *   referenceJsonFiles: string[],
 *   referenceDirs: string[],
 * }}
 */
function parseArgs(argv) {
  /** @type {Record<string, string | boolean>} */
  const flags = {};
  /** @type {string[]} */
  const referenceJsonFiles = [];
  /** @type {string[]} */
  const referenceDirs = [];

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--") continue;
    if (arg === "--help" || arg === "-h") {
      flags.help = true;
      continue;
    }
    if (!arg.startsWith("--")) {
      throw new Error(`Unexpected argument "${arg}".`);
    }
    const eq = arg.indexOf("=");
    const key = eq === -1 ? arg.slice(2) : arg.slice(2, eq);
    if (BOOLEAN_FLAGS.has(key)) {
      flags[key] = true;
      continue;
    }
    const val = eq === -1 ? argv[++i] : arg.slice(eq + 1);
    if (!val) throw new Error(`Missing value for "--${key}".`);
    if (REPEATABLE_FLAGS.has(key)) {
      if (key === "reference-json") referenceJsonFiles.push(val);
      else referenceDirs.push(val);
      continue;
    }
    flags[key] = val;
  }

  return { flags, referenceJsonFiles, referenceDirs };
}

/**
 * Parse a comma-separated filter flag into a lowercased Set, or `null` when unset.
 * @param {string | boolean | undefined} raw
 * @returns {Set<string> | null}
 */
function parseCsvFilter(raw) {
  if (typeof raw !== "string" || !raw.trim()) return null;
  const items = raw
    .split(",")
    .map(s => s.trim().toLowerCase())
    .filter(Boolean);
  return items.length > 0 ? new Set(items) : null;
}

/**
 * Load all `SpellShardRecord` entries from an on-disk Neptunium snapshot directory.
 * @param {string} snapshotDir
 * @returns {Promise<{ snapshotId: string, records: SpellShardRecord[] }>}
 */
export async function loadSpellRecordsFromSnapshotDir(snapshotDir) {
  const manifest = JSON.parse(await readFile(join(snapshotDir, "manifest.json"), "utf8"));
  const snapshotId = String(manifest.id || "snapshot-audit");
  const shardDir = join(snapshotDir, "shards", "spell");
  /** @type {string[]} */
  let files = [];
  try {
    files = (await readdir(shardDir)).filter(f => f.endsWith(".json")).sort();
  } catch {
    return { snapshotId, records: [] };
  }

  /** @type {SpellShardRecord[]} */
  const records = [];
  for (const f of files) {
    const bucketObj = JSON.parse(await readFile(join(shardDir, f), "utf8"));
    for (const rec of Object.values(bucketObj)) {
      if (rec && typeof rec === "object") {
        records.push(/** @type {SpellShardRecord} */ (rec));
      }
    }
  }
  return { snapshotId, records };
}

/**
 * Build paired `SpellShardRecord[]` directly from local Chinese sources and optional English ZIP.
 * @param {{
 *   chineseDir: string,
 *   englishZip?: string | null,
 *   offline?: boolean,
 * }} params
 * @returns {Promise<{ snapshotId: string, records: SpellShardRecord[] }>}
 */
export async function buildSpellRecordsFromSources({ chineseDir, englishZip = null, offline = false }) {
  const snapshotId = "audit-spells";
  const [chineseData, englishData] = await Promise.all([
    loadChineseAllSources({ chineseDir, entityTypes: ["spell"] }),
    loadEnglishAllSources({
      zipPath: englishZip,
      offline: offline || !englishZip,
      entityTypes: ["spell"],
    }),
  ]);

  const artifacts = await buildSnapshotArtifacts({
    snapshotId,
    entityTypes: ["spell"],
    chineseData,
    englishData,
  });

  /** @type {SpellShardRecord[]} */
  const records = [];
  for (const [relPath, content] of artifacts.files.entries()) {
    if (!relPath.startsWith("shards/spell/")) continue;
    const bucketObj = JSON.parse(content);
    for (const rec of Object.values(bucketObj)) {
      if (rec && typeof rec === "object") {
        records.push(/** @type {SpellShardRecord} */ (rec));
      }
    }
  }
  return { snapshotId, records };
}

/**
 * Extract spell documents from a parsed reference JSON payload (`doc[]`, `{ spells: [] }`, `{ documents: [] }`, or single doc).
 * @param {unknown} parsed
 * @returns {Record<string, any>[]}
 */
function extractReferenceSpellsFromPayload(parsed) {
  if (Array.isArray(parsed)) {
    return parsed.filter(d => d && typeof d === "object" && d.type === "spell");
  }
  if (parsed && typeof parsed === "object") {
    const obj = /** @type {Record<string, unknown>} */ (parsed);
    if (Array.isArray(obj.spells)) {
      return obj.spells.filter(d => d && typeof d === "object" && (/** @type {any} */ (d)).type === "spell");
    }
    if (Array.isArray(obj.documents)) {
      return obj.documents.filter(d => d && typeof d === "object" && (/** @type {any} */ (d)).type === "spell");
    }
    if (obj.type === "spell") {
      return [/** @type {Record<string, any>} */ (obj)];
    }
  }
  return [];
}

/**
 * Recursively collect `.json` file paths inside `dirPath`.
 * @param {string} dirPath
 * @returns {Promise<string[]>}
 */
async function collectJsonFilesRecursively(dirPath) {
  const entries = await readdir(dirPath, { withFileTypes: true });
  /** @type {string[]} */
  const out = [];
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const fullPath = join(dirPath, entry.name);
    if (entry.isDirectory()) {
      out.push(...(await collectJsonFilesRecursively(fullPath)));
    } else if (entry.isFile() && entry.name.endsWith(".json")) {
      out.push(fullPath);
    }
  }
  return out;
}

/**
 * Load external Foundry `dnd5e` spell documents from `--reference-json` files and `--reference-dir` directories.
 * @param {{
 *   referenceJsonFiles?: readonly string[],
 *   referenceDirs?: readonly string[],
 * }} params
 * @returns {Promise<{ documents: Record<string, any>[], sources: string[] }>}
 */
export async function loadReferenceSpellsFromPaths({ referenceJsonFiles = [], referenceDirs = [] }) {
  /** @type {Record<string, any>[]} */
  const documents = [];
  /** @type {string[]} */
  const sources = [];

  for (const filePath of referenceJsonFiles) {
    const parsed = JSON.parse(await readFile(filePath, "utf8"));
    const loaded = extractReferenceSpellsFromPayload(parsed);
    documents.push(...loaded);
    sources.push(`${filePath} (${loaded.length})`);
  }

  for (const dirPath of referenceDirs) {
    const files = await collectJsonFilesRecursively(dirPath);
    let dirCount = 0;
    for (const filePath of files) {
      try {
        const parsed = JSON.parse(await readFile(filePath, "utf8"));
        const loaded = extractReferenceSpellsFromPayload(parsed);
        if (loaded.length > 0) {
          documents.push(...loaded);
          dirCount += loaded.length;
        }
      } catch {
        // Ignore non-JSON or malformed unrelated files in reference directory
      }
    }
    sources.push(`${dirPath} (${dirCount})`);
  }

  return { documents, sources };
}

/**
 * CLI entrypoint for standalone Neptunium spell semantic auditing.
 * @param {readonly string[]} argv
 * @returns {Promise<number>}
 */
export async function runAuditSpellsCli(argv) {
  const { flags, referenceJsonFiles, referenceDirs } = parseArgs(argv);
  if (flags.help || (!flags.snapshot && !flags["chinese-dir"])) {
    console.log(
      "Usage:\n"
        + "  node tools/audit-spells.mjs --snapshot <snapshot-dir> [options]\n"
        + "  node tools/audit-spells.mjs --chinese-dir <dir> [--english-zip <zip> | --offline] [options]\n\n"
        + "Options:\n"
        + "  --library <official,third-party,ours>   Filter by source library\n"
        + "  --edition <2014,2024,unknown>           Filter by rules edition\n"
        + "  --source <PHB,XPHB,...>                 Filter by 5etools source code\n"
        + "  --pairing <bilingual,en-only,zh-only>   Filter by pairing status\n"
        + "  --archetype <slug,...>                  Filter by mechanism archetype\n"
        + "  --reference-json <file>                 Optional Foundry spell JSON for diffing (repeatable)\n"
        + "  --reference-dir <dir>                   Optional directory of Foundry spell JSONs (repeatable)\n"
        + "  --sample-per-bucket <N>                 Stratified sample size per archetype (default: 10)\n"
        + "  --sample-seed <string>                  Seed for deterministic sampling\n"
        + "  --report <file.json>                    Write full JSON audit report\n"
        + "  --markdown <file.md>                    Write Markdown audit report\n"
        + "  --json                                  Print compact JSON summary to stdout\n"
        + "  --fail-on-error                         Exit 1 if any L0/L1/L2 error is found",
    );
    return flags.help ? 0 : 1;
  }

  const libraryFilter = parseCsvFilter(flags.library);
  const editionFilter = parseCsvFilter(flags.edition);
  const sourceFilter = parseCsvFilter(flags.source);
  const pairingFilter = parseCsvFilter(flags.pairing);
  const archetypeFilter = parseCsvFilter(flags.archetype);

  const samplePerBucket = flags["sample-per-bucket"] !== undefined
    ? Number.parseInt(String(flags["sample-per-bucket"]), 10)
    : 10;
  if (!Number.isInteger(samplePerBucket) || samplePerBucket < 0) {
    throw new Error(`Invalid "--sample-per-bucket" value: "${String(flags["sample-per-bucket"])}".`);
  }
  const sampleSeed = typeof flags["sample-seed"] === "string" && flags["sample-seed"].trim()
    ? flags["sample-seed"].trim()
    : "neptunium-spell-audit-v1";

  const loaded = typeof flags.snapshot === "string"
    ? await loadSpellRecordsFromSnapshotDir(flags.snapshot)
    : await buildSpellRecordsFromSources({
        chineseDir: String(flags["chinese-dir"]),
        englishZip: typeof flags["english-zip"] === "string" ? flags["english-zip"] : null,
        offline: Boolean(flags.offline),
      });

  const filteredRecords = loaded.records.filter(rec => {
    if (libraryFilter && !libraryFilter.has(rec.identity.library.toLowerCase())) return false;
    if (editionFilter && !editionFilter.has(rec.identity.rulesEdition.toLowerCase())) return false;
    if (sourceFilter && !sourceFilter.has(rec.identity.source.toLowerCase())) return false;
    if (pairingFilter && !pairingFilter.has(rec.pairingStatus.toLowerCase())) return false;
    if (archetypeFilter) {
      const arch = classifySpellArchetype(rec.english ?? rec.chinese);
      if (!archetypeFilter.has(arch.toLowerCase())) return false;
    }
    return true;
  });

  /** @type {SpellAuditInputEntry[]} */
  const convertedEntries = filteredRecords.map(record => {
    try {
      const res = convertSpellRecord(record, { snapshotId: loaded.snapshotId });
      return {
        record,
        document: res.document,
        warnings: res.warnings,
        degraded: res.degraded,
      };
    } catch (err) {
      return {
        record,
        document: null,
        warnings: [],
        degraded: false,
        convertError: err instanceof Error ? err.message : String(err),
      };
    }
  });

  const baseReport = auditSpellCorpus(convertedEntries, {
    samplePerBucket,
    sampleSeed,
  });

  let referenceComparison = null;
  /** @type {string[]} */
  let referenceSources = [];
  if (referenceJsonFiles.length > 0 || referenceDirs.length > 0) {
    const refLoaded = await loadReferenceSpellsFromPaths({ referenceJsonFiles, referenceDirs });
    referenceSources = refLoaded.sources;
    referenceComparison = compareAgainstReferenceSpells(convertedEntries, refLoaded.documents);
  }

  const fullReport = {
    ...baseReport,
    ...(referenceComparison ? { referenceComparison, referenceSources } : {}),
  };

  if (typeof flags.report === "string" && flags.report.trim()) {
    const outPath = flags.report.trim();
    await mkdir(dirname(outPath), { recursive: true });
    await writeFile(outPath, `${JSON.stringify(fullReport, null, 2)}\n`, "utf8");
  }

  if (typeof flags.markdown === "string" && flags.markdown.trim()) {
    const mdPath = flags.markdown.trim();
    await mkdir(dirname(mdPath), { recursive: true });
    await writeFile(mdPath, renderSpellAuditMarkdown(fullReport), "utf8");
  }

  if (flags.json) {
    console.log(
      JSON.stringify(
        {
          totalSpells: fullReport.totalSpells,
          tierPassCounts: fullReport.tierPassCounts,
          severityCounts: fullReport.severityCounts,
          effectStats: fullReport.effectStats,
          breakdowns: fullReport.breakdowns,
          countsByCode: fullReport.countsByCode,
          noticeCodeCounts: fullReport.noticeCodeCounts,
          templateTriage: fullReport.templateTriage,
          ...(referenceComparison ? { referenceComparison, referenceSources } : {}),
        },
        null,
        2,
      ),
    );
  } else {
    const pct = (/** @type {number} */ n) => (fullReport.totalSpells ? `${((n / fullReport.totalSpells) * 100).toFixed(1)}%` : "0.0%");
    console.log(
      `Audited ${fullReport.totalSpells} spells | `
        + `L0: ${fullReport.tierPassCounts.L0} (${pct(fullReport.tierPassCounts.L0)}) | `
        + `L1: ${fullReport.tierPassCounts.L1} (${pct(fullReport.tierPassCounts.L1)}) | `
        + `L2: ${fullReport.tierPassCounts.L2} (${pct(fullReport.tierPassCounts.L2)}) | `
        + `L3: ${fullReport.tierPassCounts.L3} (${pct(fullReport.tierPassCounts.L3)})`,
    );
    console.log(
      `Findings: ${fullReport.severityCounts.error} error(s), `
        + `${fullReport.severityCounts.warning} warning(s), `
        + `${fullReport.severityCounts.info} info(s)`,
    );
    const sorted = Object.values(fullReport.countsByCode).sort((a, b) => {
      if (a.tier !== b.tier) return a.tier.localeCompare(b.tier);
      return b.count - a.count;
    });
    for (const row of sorted) {
      console.log(`  [${row.tier}/${row.severity}] ${row.code}: ${row.count}`);
    }
    const noticeRows = Object.entries(fullReport.noticeCodeCounts);
    if (noticeRows.length > 0) {
      console.log("Conversion notices:");
      for (const [code, count] of noticeRows) {
        console.log(`  ${code}: ${count}`);
      }
    }
    if (referenceComparison) {
      const m = referenceComparison.matchedCount;
      const rPct = (/** @type {number} */ n) => (m ? `${((n / m) * 100).toFixed(1)}%` : "0.0%");
      console.log(
        `Reference diff (${referenceComparison.matchedCount}/${referenceComparison.referenceCount} matched, `
          + `${referenceComparison.ambiguousSkippedCount} ambiguous skipped): `
          + `T1=${rPct(referenceComparison.tiers.tier1CoreMeta)}, `
          + `T2-combat=${rPct(referenceComparison.tiers.tier2CoreCombat)}, `
          + `T2+tpl/scale=${rPct(referenceComparison.tiers.tier2WithTemplateAndScaling)}, `
          + `T3-strict=${rPct(referenceComparison.tiers.tier3StrictParity)}`,
      );
    }
  }

  return flags["fail-on-error"] && fullReport.severityCounts.error > 0 ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runAuditSpellsCli(process.argv.slice(2))
    .then(code => {
      process.exitCode = code;
    })
    .catch(err => {
      console.error(err instanceof Error ? err.message : String(err));
      process.exitCode = 1;
    });
}
