// @ts-check

import { access, readdir, readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import {
  auditAutomationTerminology,
  extractSiteZipTerms,
  flattenLocalizationTree,
} from "./lib/terminology-checker.mjs";
import { openZipArchive } from "./lib/zip-reader.mjs";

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
    "Usage: node tools/check-terminology.mjs [--site-zip <path>] [--dnd5e-cn <path>] [--strict-sources] [--json]",
  );
}

/**
 * Discover default local authoritative reference paths relative to the workspace root.
 * @param {string} [projectRoot]
 * @returns {Promise<{ siteZip: string | null, dnd5eCn: string | null }>}
 */
export async function discoverDefaultReferencePaths(projectRoot = PROJECT_ROOT) {
  const candidateSiteZips = [
    resolve(projectRoot, "../../KuroNeko/local-5etools/.cache/zh-upstream/5etools-local/site.zip"),
    resolve(projectRoot, "../../KuroNeko/local-5etools/5etools-local/site.zip"),
  ];
  let siteZip = null;
  for (const candidate of candidateSiteZips) {
    if (await fileExists(candidate)) {
      siteZip = candidate;
      break;
    }
  }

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

  return { siteZip, dnd5eCn };
}

/**
 * Load parsed `5e_chn/cn.json` and/or `site.zip` terminology tables from resolved file paths.
 * @param {{ siteZip?: string | null, dnd5eCn?: string | null }} paths
 */
export async function loadReferenceSources({ siteZip = null, dnd5eCn = null }) {
  /** @type {Record<string, string> | null} */
  let dnd5eCnFlat = null;
  if (dnd5eCn) {
    const rawCn = JSON.parse(await readFile(dnd5eCn, "utf8"));
    dnd5eCnFlat = flattenLocalizationTree(rawCn);
  }

  /** @type {import('./lib/terminology-checker.mjs').SiteZipTerms | null} */
  let siteTerms = null;
  if (siteZip) {
    const archive = await openZipArchive(siteZip);
    try {
      const [conditionsJson, skillsJson, actionsJson, variantRulesJson] = await Promise.all([
        archive.readJson("data/conditionsdiseases.json"),
        archive.readJson("data/skills.json"),
        archive.readJson("data/actions.json"),
        archive.readJson("data/variantrules.json"),
      ]);
      siteTerms = extractSiteZipTerms({
        conditionsJson,
        skillsJson,
        actionsJson,
        variantRulesJson,
      });
    } finally {
      await archive.close();
    }
  }

  return { dnd5eCnFlat, siteTerms };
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
  const siteZip = typeof flags["site-zip"] === "string" ? resolve(flags["site-zip"]) : defaults.siteZip;
  const dnd5eCn = typeof flags["dnd5e-cn"] === "string" ? resolve(flags["dnd5e-cn"]) : defaults.dnd5eCn;

  if (siteZip && !(await fileExists(siteZip))) {
    throw new Error(`Missing --site-zip file: ${siteZip}`);
  }
  if (dnd5eCn && !(await fileExists(dnd5eCn))) {
    throw new Error(`Missing --dnd5e-cn file: ${dnd5eCn}`);
  }
  if (flags["strict-sources"] && (!siteZip || !dnd5eCn)) {
    throw new Error(
      `Missing required authoritative source(s) in --strict-sources mode: siteZip=${siteZip ?? "<none>"}, dnd5eCn=${dnd5eCn ?? "<none>"}`,
    );
  }

  const { dnd5eCnFlat, siteTerms } = await loadReferenceSources({ siteZip, dnd5eCn });
  const report = auditAutomationTerminology({ dnd5eCnFlat, siteTerms });
  const missingKeyFailure = Boolean(flags["strict-sources"]) && report.missingReferenceKeys.length > 0;
  const ok = report.ok && !missingKeyFailure;

  if (flags.json) {
    console.log(JSON.stringify({ ...report, ok, paths: { dnd5eCn, siteZip } }, null, 2));
  } else {
    console.log(`Terminology sources: 5e_chn=${dnd5eCn ?? "<not found>"}, site.zip=${siteZip ?? "<not found>"}`);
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
