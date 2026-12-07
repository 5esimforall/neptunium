// @ts-check

import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { buildSnapshotArtifacts } from "../module/scripts/domain/builder/snapshot-builder.mjs";
import {
  convertClassRecord,
  convertFeatureRecord,
  convertSubclassRecord,
} from "../module/scripts/domain/class-converter.mjs";
import { countConversionNoticeCodes } from "../module/scripts/domain/conversion-notice.mjs";
import { deterministicFoundryId } from "../module/scripts/domain/conversion-utils.mjs";
import { lintConvertedCorpus } from "./lib/corpus-linter.mjs";
import { sanitizeInnateSpellActivities } from "../module/scripts/domain/dnd5e/dnd5e-rules.mjs";
import { normalizeKeyPart } from "../module/scripts/domain/identity.mjs";
import { convertItemRecord } from "../module/scripts/domain/item-converter.mjs";
import { convertMonsterRecord } from "../module/scripts/domain/monster-converter.mjs";
import { convertBackgroundRecord, convertRaceRecord } from "../module/scripts/domain/origin-converter.mjs";
import { convertSpellRecord } from "../module/scripts/domain/spell-converter.mjs";
import { convertJournalRecord, convertTableRecord } from "../module/scripts/domain/table-journal-converter.mjs";
import { loadUniCorpus } from "./lib/sources.mjs";

/** @typedef {import('../types/fiveetools.d.ts').EntityType} EntityType */
/** @typedef {import('../types/foundry-dnd5e.d.ts').ConversionNotice} ConversionNotice */
/** @typedef {import('../types/foundry-dnd5e.d.ts').Dnd5eNpcEmbeddedItem} Dnd5eNpcEmbeddedItem */
/** @typedef {import('../types/foundry-dnd5e.d.ts').Dnd5eSpellDocumentData} Dnd5eSpellDocumentData */
/** @typedef {import('../types/snapshot.d.ts').GenericEntityShardRecord} GenericEntityShardRecord */
/** @typedef {import('../types/snapshot.d.ts').MonsterShardRecord} MonsterShardRecord */
/** @typedef {import('../types/snapshot.d.ts').SpellShardRecord} SpellShardRecord */

/** @type {readonly EntityType[]} */
export const CONVERTIBLE_LINT_ENTITY_TYPES = Object.freeze([
  "spell",
  "monster",
  "item",
  "class",
  "subclass",
  "classFeature",
  "subclassFeature",
  "feat",
  "optionalfeature",
  "background",
  "race",
  "action",
  "condition",
  "table",
]);

/**
 * Parse CLI flags for `tools/lint-corpus.mjs`.
 * @param {readonly string[]} argv
 * @returns {Record<string, string | boolean>}
 */
function parseArgs(argv) {
  /** @type {Record<string, string | boolean>} */
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      flags.help = true;
      continue;
    }
    if (!arg.startsWith("--")) {
      throw new Error(`Unexpected argument "${arg}".`);
    }
    const eq = arg.indexOf("=");
    const key = eq === -1 ? arg.slice(2) : arg.slice(2, eq);
    if (key === "json") {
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
 * Read shard records grouped by entity type from an on-disk snapshot directory.
 * @param {string} snapshotDir
 * @param {readonly EntityType[]} wantTypes
 * @returns {Promise<{ snapshotId: string, recordsByType: Map<EntityType, Record<string, any>[]> }>}
 */
async function readRecordsFromSnapshotDir(snapshotDir, wantTypes) {
  const manifest = JSON.parse(await readFile(join(snapshotDir, "manifest.json"), "utf8"));
  const snapshotId = String(manifest.id || "lint-snap");
  /** @type {Map<EntityType, Record<string, any>[]>} */
  const recordsByType = new Map();

  for (const prop of wantTypes) {
    const shardDir = join(snapshotDir, "shards", prop);
    /** @type {string[]} */
    let files = [];
    try {
      files = (await readdir(shardDir)).filter(f => f.endsWith(".json")).sort();
    } catch {
      continue;
    }
    /** @type {Record<string, any>[]} */
    const list = [];
    for (const f of files) {
      const bucketObj = JSON.parse(await readFile(join(shardDir, f), "utf8"));
      for (const rec of Object.values(bucketObj)) {
        if (rec && typeof rec === "object") list.push(rec);
      }
    }
    recordsByType.set(prop, list);
  }
  return { snapshotId, recordsByType };
}

/**
 * Build shard records in memory from a `5etools-uni` corpus directory (`--corpus-dir`).
 * @param {{
 *   corpusDir: string,
 *   wantTypes: readonly EntityType[],
 * }} params
 * @returns {Promise<{ snapshotId: string, recordsByType: Map<EntityType, Record<string, any>[]> }>}
 */
async function buildRecordsFromSources({ corpusDir, wantTypes }) {
  const snapshotId = "lint-corpus";
  const corpusData = await loadUniCorpus({ corpusDir, entityTypes: wantTypes });

  const artifacts = await buildSnapshotArtifacts({
    snapshotId,
    entityTypes: wantTypes,
    corpusData,
  });

  /** @type {Map<EntityType, Record<string, any>[]>} */
  const recordsByType = new Map();
  for (const prop of wantTypes) {
    /** @type {Record<string, any>[]} */
    const list = [];
    const prefix = `shards/${prop}/`;
    for (const [relPath, content] of artifacts.files.entries()) {
      if (!relPath.startsWith(prefix)) continue;
      const bucketObj = JSON.parse(content);
      for (const rec of Object.values(bucketObj)) {
        if (rec && typeof rec === "object") list.push(rec);
      }
    }
    recordsByType.set(prop, list);
  }
  return { snapshotId, recordsByType };
}

/**
 * Convert all records across requested entity types and run the independent static corpus linter.
 * @param {{
 *   snapshotId: string,
 *   recordsByType: Map<EntityType, Record<string, any>[]>,
 * }} params
 */
export function convertAndLintRecords({ snapshotId, recordsByType }) {
  /** @type {Array<{ document: Record<string, unknown>, sourceRow?: Record<string, unknown> | null, embeddedSourceByItemId?: Map<string, Record<string, unknown>> }>} */
  const convertedEntries = [];
  /** @type {ConversionNotice[]} */
  const notices = [];
  /**
   * Record a conversion result's notices for the per-code summary.
   * @template {{ warnings: ConversionNotice[] }} T
   * @param {T} res
   * @returns {T}
   */
  const collectNotices = res => {
    notices.push(...res.warnings);
    return res;
  };

  // Index converted spells by exact `UniRecord.id` and `(edition, normName)` for monster innate spell embedding checks
  /** @type {Map<string, Dnd5eSpellDocumentData>} */
  const spellDocByKey = new Map();
  /** @type {Map<string, Dnd5eSpellDocumentData>} */
  const spellDocByEditionAndName = new Map();
  for (const rawRec of recordsByType.get("spell") ?? []) {
    const rec = /** @type {SpellShardRecord} */ (rawRec);
    const res = collectNotices(convertSpellRecord(rec, { snapshotId }));
    convertedEntries.push({
      document: /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (res.document)),
      sourceRow: /** @type {Record<string, unknown> | null} */ (/** @type {unknown} */ (rec.uni ?? null)),
    });
    if (rec.identity?.key) {
      spellDocByKey.set(rec.identity.key, res.document);
    }
    if (rec.identity?.englishName) {
      const k = `${rec.identity.rulesEdition}|${normalizeKeyPart(rec.identity.englishName)}`;
      if (!spellDocByEditionAndName.has(k)) {
        spellDocByEditionAndName.set(k, res.document);
      }
    }
  }

  for (const rawRec of recordsByType.get("monster") ?? []) {
    const rec = /** @type {MonsterShardRecord} */ (rawRec);
    const res = collectNotices(convertMonsterRecord(rec, { snapshotId }));
    // Materialize up to 8 referenced innate/atwill/spellcasting spells to verify Rule 55 & Rule 10 across corpus
    for (const spRef of res.spellReferences.slice(0, 8)) {
      let matchedSpell = spRef.spellKey ? (spellDocByKey.get(spRef.spellKey) ?? null) : null;
      if (!matchedSpell) {
        const edOrder = rec.identity.rulesEdition === "2024" ? ["2024", "2014"] : ["2014", "2024"];
        for (const ed of edOrder) {
          matchedSpell = spellDocByEditionAndName.get(`${ed}|${normalizeKeyPart(spRef.englishName)}`) ?? null;
          if (matchedSpell) break;
        }
      }
      if (!matchedSpell) continue;
      const cloned = structuredClone(matchedSpell);
      const embeddedSpell = /** @type {Dnd5eNpcEmbeddedItem} */ ({
        ...cloned,
        _id: deterministicFoundryId(`${rec.identity.key}|spell|${spRef.method}|${spRef.englishName}`),
      });
      const spellSys = /** @type {import('../types/foundry-dnd5e.d.ts').Dnd5eSpellSystemData} */ (embeddedSpell.system);
      spellSys.method = spRef.method;
      spellSys.prepared = spRef.prepared;
      if (spRef.usesMax) {
        spellSys.uses = {
          spent: 0,
          max: spRef.usesMax,
          recovery: spRef.recoveryPeriod ? [{ period: spRef.recoveryPeriod, type: "recoverAll" }] : [],
        };
      }
      sanitizeInnateSpellActivities(spellSys);
      res.document.items.push(embeddedSpell);
    }
    convertedEntries.push({
      document: /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (res.document)),
      sourceRow: /** @type {Record<string, unknown> | null} */ (/** @type {unknown} */ (rec.uni ?? null)),
    });
  }

  for (const rawRec of recordsByType.get("item") ?? []) {
    const rec = /** @type {GenericEntityShardRecord} */ (rawRec);
    const res = collectNotices(convertItemRecord(rec, { snapshotId }));
    convertedEntries.push({
      document: /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (res.document)),
      sourceRow: /** @type {Record<string, unknown> | null} */ (/** @type {unknown} */ (rec.uni ?? null)),
    });
  }

  for (const rawRec of recordsByType.get("class") ?? []) {
    const rec = /** @type {GenericEntityShardRecord} */ (rawRec);
    const res = collectNotices(convertClassRecord(rec, { snapshotId }));
    convertedEntries.push({
      document: /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (res.document)),
      sourceRow: /** @type {Record<string, unknown> | null} */ (/** @type {unknown} */ (rec.uni ?? null)),
    });
  }

  for (const rawRec of recordsByType.get("subclass") ?? []) {
    const rec = /** @type {GenericEntityShardRecord} */ (rawRec);
    const res = collectNotices(convertSubclassRecord(rec, { snapshotId }));
    convertedEntries.push({
      document: /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (res.document)),
      sourceRow: /** @type {Record<string, unknown> | null} */ (/** @type {unknown} */ (rec.uni ?? null)),
    });
  }

  for (const prop of /** @type {const} */ (["classFeature", "subclassFeature", "feat", "optionalfeature"])) {
    for (const rawRec of recordsByType.get(prop) ?? []) {
      const rec = /** @type {GenericEntityShardRecord} */ (rawRec);
      const res = collectNotices(convertFeatureRecord(rec, { snapshotId }));
      convertedEntries.push({
        document: /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (res.document)),
        sourceRow: /** @type {Record<string, unknown> | null} */ (/** @type {unknown} */ (rec.uni ?? null)),
      });
    }
  }

  for (const rawRec of recordsByType.get("background") ?? []) {
    const rec = /** @type {GenericEntityShardRecord} */ (rawRec);
    const res = collectNotices(convertBackgroundRecord(rec, { snapshotId }));
    convertedEntries.push({
      document: /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (res.document)),
      sourceRow: /** @type {Record<string, unknown> | null} */ (/** @type {unknown} */ (rec.uni ?? null)),
    });
  }

  // Index base species for subspecies parent lookup
  /** @type {Map<string, GenericEntityShardRecord>} */
  const baseRaceById = new Map();
  /** @type {Map<string, GenericEntityShardRecord>} */
  const baseRaceBySourceAndName = new Map();
  const raceRecords = /** @type {GenericEntityShardRecord[]} */ (recordsByType.get("race") ?? []);
  for (const rec of raceRecords) {
    if (rec.subprop === "subrace" || rec.identity?.subprop === "subrace") continue;
    if (rec.identity?.key) baseRaceById.set(rec.identity.key, rec);
    const src = normalizeKeyPart(rec.identity?.source);
    const name = normalizeKeyPart(rec.identity?.englishName || rec.identity?.chineseName);
    if (src && name) baseRaceBySourceAndName.set(`${src}|${name}`, rec);
  }
  for (const rec of raceRecords) {
    let parentRace = null;
    if (rec.subprop === "subrace" || rec.identity?.subprop === "subrace") {
      const parentId = rec.parentSpeciesId ?? rec.uni?.meta?.owner?.parentId ?? null;
      if (parentId) {
        parentRace = baseRaceById.get(parentId) ?? null;
      }
      if (!parentRace) {
        const rSrc = normalizeKeyPart(rec.uni?.meta?.owner?.speciesSource ?? rec.identity?.source);
        const rSlug = normalizeKeyPart(rec.uni?.meta?.owner?.speciesSlug);
        if (rSrc && rSlug) parentRace = baseRaceBySourceAndName.get(`${rSrc}|${rSlug}`) ?? null;
      }
    }
    const res = collectNotices(convertRaceRecord(rec, { snapshotId, parentRace }));
    convertedEntries.push({
      document: /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (res.document)),
      sourceRow: /** @type {Record<string, unknown> | null} */ (/** @type {unknown} */ (rec.uni ?? null)),
    });
  }

  for (const prop of /** @type {const} */ (["action", "condition"])) {
    for (const rawRec of recordsByType.get(prop) ?? []) {
      const rec = /** @type {GenericEntityShardRecord} */ (rawRec);
      const res = collectNotices(convertJournalRecord(rec, { snapshotId }));
      convertedEntries.push({
        document: /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (res.document)),
        sourceRow: /** @type {Record<string, unknown> | null} */ (/** @type {unknown} */ (rec.uni ?? null)),
      });
    }
  }

  for (const rawRec of recordsByType.get("table") ?? []) {
    const rec = /** @type {GenericEntityShardRecord} */ (rawRec);
    const res = collectNotices(convertTableRecord(rec, { snapshotId }));
    convertedEntries.push({
      document: /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (res.document)),
      sourceRow: /** @type {Record<string, unknown> | null} */ (/** @type {unknown} */ (rec.uni ?? null)),
    });
  }

  return {
    ...lintConvertedCorpus(convertedEntries),
    noticeCodeCounts: countConversionNoticeCodes(notices),
  };
}

/**
 * CLI entrypoint for full-corpus static verification.
 * @param {readonly string[]} argv
 * @returns {Promise<number>}
 */
export async function runLintCorpusCli(argv) {
  const flags = parseArgs(argv);
  if (flags.help || (!flags.snapshot && !flags["corpus-dir"])) {
    console.log(
      "Usage:\n"
        + "  node tools/lint-corpus.mjs --corpus-dir <dir> [--entities spell,monster,...] [--report <file.json>] [--json]\n"
        + "  node tools/lint-corpus.mjs --snapshot <snapshot-dir> [--entities spell,monster,...] [--report <file.json>] [--json]",
    );
    return flags.help ? 0 : 1;
  }

  const wantTypes = typeof flags.entities === "string" && flags.entities !== "all"
    ? /** @type {EntityType[]} */ (
        flags.entities
          .split(",")
          .map(s => s.trim())
          .filter(s => CONVERTIBLE_LINT_ENTITY_TYPES.includes(/** @type {EntityType} */ (s)))
      )
    : CONVERTIBLE_LINT_ENTITY_TYPES;

  const loaded = typeof flags.snapshot === "string"
    ? await readRecordsFromSnapshotDir(flags.snapshot, wantTypes)
    : await buildRecordsFromSources({
        corpusDir: String(flags["corpus-dir"]),
        wantTypes,
      });

  const summary = convertAndLintRecords(loaded);

  if (typeof flags.report === "string" && flags.report.trim()) {
    await writeFile(flags.report.trim(), `${JSON.stringify(summary, null, 2)}\n`, "utf8");
  }

  if (flags.json) {
    console.log(JSON.stringify({
      totalDocuments: summary.totalDocuments,
      totalEmbeddedItems: summary.totalEmbeddedItems,
      errorCount: summary.errorCount,
      warningCount: summary.warningCount,
      countsByRule: summary.countsByRule,
      noticeCodeCounts: summary.noticeCodeCounts,
      sampleReports: summary.reports.slice(0, 20),
    }, null, 2));
  } else {
    console.log(
      `Linted ${summary.totalDocuments} documents (+ ${summary.totalEmbeddedItems} embedded items) | `
        + `errors: ${summary.errorCount} | warnings: ${summary.warningCount}`,
    );
    for (const [rule, cnt] of Object.entries(summary.countsByRule).sort((a, b) => Number(a[0]) - Number(b[0]))) {
      console.log(`  Rule ${rule}: ${cnt.errors} error(s), ${cnt.warnings} warning(s)`);
    }
    const noticeRows = Object.entries(summary.noticeCodeCounts);
    if (noticeRows.length > 0) {
      console.log("Conversion notices:");
      for (const [code, count] of noticeRows) {
        console.log(`  ${code}: ${count}`);
      }
    }
    const errSamples = summary.reports.filter(r => r.issues.some(i => i.severity === "error")).slice(0, 15);
    for (const rep of errSamples) {
      for (const iss of rep.issues.filter(i => i.severity === "error")) {
        console.log(`  [ERROR R${iss.rule}] ${rep.actorName ? `${rep.actorName} -> ` : ""}${rep.docName} (${rep.docType}): ${iss.detail}`);
      }
    }
  }

  return summary.errorCount > 0 ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runLintCorpusCli(process.argv.slice(2))
    .then(code => {
      process.exitCode = code;
    })
    .catch(err => {
      console.error(err instanceof Error ? err.message : String(err));
      process.exitCode = 1;
    });
}
