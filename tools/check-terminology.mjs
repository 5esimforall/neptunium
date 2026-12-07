// @ts-check

import { access, readdir, readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import {
  auditAutomationTerminology,
  extractUniCorpusTerms,
  flattenLocalizationTree,
} from "./lib/terminology-checker.mjs";

const PROJECT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/**
 * Check if a file path exists and is accessible.
 * @param {string} targetPath
 * @returns {Promise<boolean>}
 */
async function fileExists(targetPath) {
  try {
    await access(targetPath);
    return true;
  } catch {
    return false;
  }
}

/**
 * Parse CLI flags for `tools/check-terminology.mjs`.
 * @param {readonly string[]} argv
 * @returns {Record<string, string | boolean>}
 */
function parseArgs(argv) {
  /** @type {Record<string, string | boolean>} */
  const flags = {};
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
    if (key === "strict-sources" || key === "json") {
      flags[key] = true;
      continue;
    }
    const val = eq === -1 ? argv[++i] : arg.slice(eq + 1);
    if (!val) throw new Error(`Missing value for "--${key}".`);
    flags[key] = val;
  }
  return flags;
}

/**
 * Print CLI usage summary.
 */
function printHelp() {
  console.log(
    "Usage: node tools/check-terminology.mjs [--corpus-dir <path>] [--dnd5e-cn <path>] [--strict-sources] [--json]",
  );
}

/**
 * Discover default local authoritative reference paths relative to the workspace root.
 * @param {string} [projectRoot]
 * @returns {Promise<{ corpusDir: string | null, dnd5eCn: string | null }>}
 */
export async function discoverDefaultReferencePaths(projectRoot = PROJECT_ROOT) {
  const candidateCorpusDir = resolve(projectRoot, "../../KuroNeko/local-5etools");
  const corpusDir = (
    await fileExists(join(candidateCorpusDir, "catalog", "vocabularies.json"))
    && await fileExists(join(candidateCorpusDir, "entities", "conditions", "records.json"))
  )
    ? candidateCorpusDir
    : null;

  let dnd5eCn = null;
  const dshDir = resolve(projectRoot, "../../.dsh");
  if (await fileExists(dshDir)) {
    try {
      const entries = (await readdir(dshDir, { withFileTypes: true }))
        .filter(d => d.isDirectory() && d.name.startsWith("fvtt-align-"))
        .map(d => d.name)
        .sort()
        .reverse();
      for (const dirName of entries) {
        const candidate = join(dshDir, dirName, "ready", "5e_chn", "cn.json");
        if (await fileExists(candidate)) {
          dnd5eCn = candidate;
          break;
        }
      }
    } catch {
      dnd5eCn = null;
    }
  }

  return { corpusDir, dnd5eCn };
}

/**
 * Load parsed `5e_chn/cn.json` and/or `5etools-uni` (`local-5etools`) terminology tables from resolved paths.
 * @param {{ corpusDir?: string | null, dnd5eCn?: string | null }} paths
 */
export async function loadReferenceSources({ corpusDir = null, dnd5eCn = null }) {
  /** @type {Record<string, string> | null} */
  let dnd5eCnFlat = null;
  if (dnd5eCn) {
    const rawCn = JSON.parse(await readFile(dnd5eCn, "utf8"));
    dnd5eCnFlat = flattenLocalizationTree(rawCn);
  }

  /** @type {import('./lib/terminology-checker.mjs').UniCorpusTerms | null} */
  let corpusTerms = null;
  if (corpusDir) {
    const [conditionsRecords, skillsSensesRecords, actionsRecords, variantRulesRecords] = await Promise.all([
      readFile(join(corpusDir, "entities", "conditions", "records.json"), "utf8").then(s => JSON.parse(s)),
      readFile(join(corpusDir, "entities", "skills-senses", "records.json"), "utf8").then(s => JSON.parse(s)),
      readFile(join(corpusDir, "entities", "actions", "records.json"), "utf8").then(s => JSON.parse(s)),
      readFile(join(corpusDir, "entities", "variant-rules", "records.json"), "utf8").then(s => JSON.parse(s)),
    ]);
    corpusTerms = extractUniCorpusTerms({
      conditionsRecords,
      skillsSensesRecords,
      actionsRecords,
      variantRulesRecords,
    });
  }

  return { dnd5eCnFlat, corpusTerms };
}

/**
 * Run the CLI terminology check.
 * @param {readonly string[]} argv
 * @returns {Promise<number>}
 */
export async function runCheckTerminologyCli(argv) {
  const flags = parseArgs(argv);
  if (flags.help) {
    printHelp();
    return 0;
  }

  const defaults = await discoverDefaultReferencePaths(PROJECT_ROOT);
  const corpusDir = typeof flags["corpus-dir"] === "string" ? resolve(flags["corpus-dir"]) : defaults.corpusDir;
  const dnd5eCn = typeof flags["dnd5e-cn"] === "string" ? resolve(flags["dnd5e-cn"]) : defaults.dnd5eCn;

  if (corpusDir && !(await fileExists(join(corpusDir, "entities", "conditions", "records.json")))) {
    throw new Error(`Missing 5etools-uni corpus records under --corpus-dir: ${corpusDir}`);
  }
  if (dnd5eCn && !(await fileExists(dnd5eCn))) {
    throw new Error(`Missing --dnd5e-cn file: ${dnd5eCn}`);
  }
  if (flags["strict-sources"] && (!corpusDir || !dnd5eCn)) {
    throw new Error(
      `Missing required authoritative source(s) in --strict-sources mode: corpusDir=${corpusDir ?? "<none>"}, dnd5eCn=${dnd5eCn ?? "<none>"}`,
    );
  }

  const { dnd5eCnFlat, corpusTerms } = await loadReferenceSources({ corpusDir, dnd5eCn });
  const report = auditAutomationTerminology({ dnd5eCnFlat, corpusTerms });
  const missingKeyFailure = Boolean(flags["strict-sources"]) && report.missingReferenceKeys.length > 0;
  const ok = report.ok && !missingKeyFailure;

  if (flags.json) {
    console.log(JSON.stringify({ ...report, ok, paths: { dnd5eCn, corpusDir } }, null, 2));
  } else {
    console.log(`Terminology sources: 5e_chn=${dnd5eCn ?? "<not found>"}, 5etools-uni=${corpusDir ?? "<not found>"}`);
    console.log(
      `Checked ${report.checkedCount} assertions | mismatches=${report.mismatches.length} | missingKeys=${report.missingReferenceKeys.length}`,
    );
    for (const m of report.mismatches) {
      console.error(
        `  [MISMATCH] ${m.category}.${m.key} (${m.source} -> ${m.referenceKey}): expected "${m.expected}", got "${m.actual}"`,
      );
    }
    for (const miss of report.missingReferenceKeys) {
      console.error(
        `  [MISSING-KEY] ${miss.category}.${miss.key} (${miss.source} -> ${miss.referenceKey})`,
      );
    }
  }

  return ok ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runCheckTerminologyCli(process.argv.slice(2))
    .then(code => {
      process.exitCode = code;
    })
    .catch(err => {
      console.error(err instanceof Error ? err.message : String(err));
      process.exitCode = 1;
    });
}
