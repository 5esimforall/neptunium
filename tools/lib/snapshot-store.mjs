// @ts-check

import { createHash, randomBytes } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  SNAPSHOT_SCHEMA_VERSION,
  isValidSnapshotId,
  validateSnapshotManifest,
} from "../../module/scripts/domain/snapshot-contract.mjs";

/** @typedef {import('../../types/snapshot.d.ts').PairedMonsterDataset} PairedMonsterDataset */
/** @typedef {import('../../types/snapshot.d.ts').PairedSpellDataset} PairedSpellDataset */
/** @typedef {import('../../types/snapshot.d.ts').PairingAuditRow} PairingAuditRow */
/** @typedef {import('../../types/snapshot.d.ts').SnapshotCounts} SnapshotCounts */
/** @typedef {import('../../types/snapshot.d.ts').SnapshotInspectResult} SnapshotInspectResult */
/** @typedef {import('../../types/snapshot.d.ts').SnapshotListItem} SnapshotListItem */
/** @typedef {import('../../types/snapshot.d.ts').SnapshotListResult} SnapshotListResult */
/** @typedef {import('../../types/snapshot.d.ts').SnapshotManifest} SnapshotManifest */
/** @typedef {import('../../types/snapshot.d.ts').SnapshotSourceInfo} SnapshotSourceInfo */
/** @typedef {import('../../types/snapshot.d.ts').SnapshotStoreRegistry} SnapshotStoreRegistry */
/** @typedef {import('../../types/snapshot.d.ts').SourceCatalogEntry} SourceCatalogEntry */

const REGISTRY_FILE = "registry.json";

/**
 * Check whether `targetPath` exists on disk.
 * @param {string} targetPath
 * @returns {Promise<boolean>}
 */
async function exists(targetPath) {
  try {
    await stat(targetPath);
    return true;
  } catch {
    return false;
  }
}

/**
 * Escape a field according to RFC-4180 CSV rules.
 * @param {string} field
 * @returns {string}
 */
function csvCell(field) {
  if (/[",\r\n]/.test(field)) {
    return `"${field.replace(/"/g, '""')}"`;
  }
  return field;
}

/**
 * Serialize audit rows as UTF-8 CSV with BOM for clean spreadsheet review.
 * @param {readonly PairingAuditRow[]} rows
 * @returns {string}
 */
function formatAuditCsv(rows) {
  const header = ["library", "source", "prop", "chineseName", "englishName", "status", "reason"]
    .map(csvCell)
    .join(",");
  const lines = rows.map(row =>
    [row.library, row.source, row.prop, row.chineseName, row.englishName, row.status, row.reason]
      .map(val => csvCell(String(val ?? "")))
      .join(","),
  );
  return `\uFEFF${[header, ...lines].join("\n")}\n`;
}

/**
 * Parse a simple RFC-4180 CSV document produced by `formatAuditCsv`.
 * @param {string} rawText
 * @returns {PairingAuditRow[]}
 */
function parseAuditCsv(rawText) {
  const text = rawText.replace(/^\uFEFF/, "");
  /** @type {string[][]} */
  const rows = [];
  /** @type {string[]} */
  let currentRow = [];
  let currentCell = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          currentCell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        currentCell += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      currentRow.push(currentCell);
      currentCell = "";
    } else if (ch === "\n") {
      currentRow.push(currentCell);
      rows.push(currentRow);
      currentRow = [];
      currentCell = "";
    } else if (ch !== "\r") {
      currentCell += ch;
    }
  }
  if (currentCell.length > 0 || currentRow.length > 0) {
    currentRow.push(currentCell);
    rows.push(currentRow);
  }

  return rows.slice(1)
    .filter(cols => cols.length >= 7)
    .map(cols => ({
      library: /** @type {PairingAuditRow["library"]} */ (cols[0]),
      source: cols[1],
      prop: cols[2],
      chineseName: cols[3],
      englishName: cols[4],
      status: /** @type {PairingAuditRow["status"]} */ (cols[5]),
      reason: cols[6],
    }));
}

/**
 * Read registry.json from `storeDir`, returning an empty registry if missing.
 * @param {string} storeDir
 * @returns {Promise<SnapshotStoreRegistry>}
 */
async function readRegistry(storeDir) {
  const registryPath = join(storeDir, REGISTRY_FILE);
  if (!(await exists(registryPath))) {
    return { schemaVersion: 1, activeSnapshotId: null, snapshots: [] };
  }
  const parsed = JSON.parse(await readFile(registryPath, "utf8"));
  return {
    schemaVersion: 1,
    activeSnapshotId: typeof parsed?.activeSnapshotId === "string" ? parsed.activeSnapshotId : null,
    snapshots: Array.isArray(parsed?.snapshots) ? parsed.snapshots : [],
  };
}

/**
 * Write `registry.json` atomically inside `storeDir`.
 * @param {string} storeDir
 * @param {SnapshotStoreRegistry} registry
 */
async function writeRegistry(storeDir, registry) {
  const tmpPath = join(storeDir, `.registry-${randomBytes(4).toString("hex")}.tmp`);
  await writeFile(tmpPath, `${JSON.stringify(registry, null, 2)}\n`, "utf8");
  await rename(tmpPath, join(storeDir, REGISTRY_FILE));
}

/**
 * Rebuild `registry.json` entries from validated manifests on disk while keeping `activeSnapshotId`.
 * @param {string} storeDir
 * @param {string | null} activeSnapshotId
 */
async function syncRegistry(storeDir, activeSnapshotId) {
  const { snapshots } = await scanSnapshots(storeDir, activeSnapshotId);
  /** @type {SnapshotStoreRegistry} */
  const next = {
    schemaVersion: 1,
    activeSnapshotId,
    snapshots: snapshots.map(item => ({
      id: item.manifest.id,
      createdAt: item.manifest.createdAt,
      contentHash: item.manifest.contentHash,
      counts: item.manifest.counts,
      ...(item.manifest.countsByType ? { countsByType: item.manifest.countsByType } : {}),
    })),
  };
  await writeRegistry(storeDir, next);
}

/**
 * Scan valid snapshot folders inside `storeDir`.
 * @param {string} storeDir
 * @param {string | null} activeSnapshotId
 * @returns {Promise<{ snapshots: SnapshotListItem[], warnings: string[] }>}
 */
async function scanSnapshots(storeDir, activeSnapshotId) {
  if (!(await exists(storeDir))) {
    return { snapshots: [], warnings: [] };
  }
  const dirEntries = await readdir(storeDir, { withFileTypes: true });
  /** @type {SnapshotListItem[]} */
  const snapshots = [];
  /** @type {string[]} */
  const warnings = [];

  for (const entry of dirEntries) {
    if (!entry.isDirectory()) continue;
    if (entry.name.startsWith(".")) continue;
    if (!isValidSnapshotId(entry.name)) {
      warnings.push(`Ignored invalid snapshot directory name "${entry.name}".`);
      continue;
    }

    const manifestPath = join(storeDir, entry.name, "manifest.json");
    if (!(await exists(manifestPath))) {
      warnings.push(`Snapshot "${entry.name}" is missing manifest.json.`);
      continue;
    }

    try {
      const manifest = /** @type {SnapshotManifest} */ (JSON.parse(await readFile(manifestPath, "utf8")));
      const validation = validateSnapshotManifest(manifest);
      if (!validation.ok) {
        warnings.push(`Snapshot "${entry.name}" failed manifest validation: ${validation.errors.join("; ")}`);
        continue;
      }
      if (manifest.id !== entry.name) {
        warnings.push(`Snapshot directory "${entry.name}" does not match manifest.id "${manifest.id}".`);
        continue;
      }
      snapshots.push({
        id: manifest.id,
        active: manifest.id === activeSnapshotId,
        manifest,
      });
    } catch (error) {
      warnings.push(`Snapshot "${entry.name}" has unreadable manifest.json: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  snapshots.sort((a, b) => a.id.localeCompare(b.id));
  return { snapshots, warnings };
}

/**
 * Compare two audit rows deterministically by code points.
 * @param {PairingAuditRow} a
 * @param {PairingAuditRow} b
 * @returns {number}
 */
function compareAuditRows(a, b) {
  const cmp = (/** @type {string} */ x, /** @type {string} */ y) => (x < y ? -1 : x > y ? 1 : 0);
  return cmp(a.library, b.library)
    || cmp(a.source, b.source)
    || cmp(a.prop, b.prop)
    || cmp(a.status, b.status)
    || cmp(a.englishName, b.englishName)
    || cmp(a.chineseName, b.chineseName);
}

/**
 * Write a strictly immutable snapshot directory into `storeDir`.
 * Refuses to overwrite an existing snapshot with the same ID.
 * Supports spell-only snapshots (M1 compatible) as well as multi-entity `spell + monster` snapshots.
 * @param {{
 *   storeDir: string,
 *   snapshotId: string,
 *   createdAt?: string,
 *   sourcesMeta: { english: SnapshotSourceInfo, chinese: SnapshotSourceInfo },
 *   paired: PairedSpellDataset,
 *   pairedMonsters?: PairedMonsterDataset | null,
 *   sourcesCatalog?: SourceCatalogEntry[] | null,
 * }} params
 * @returns {Promise<SnapshotManifest>}
 */
export async function writeImmutableSnapshot({
  storeDir,
  snapshotId,
  createdAt = new Date().toISOString(),
  sourcesMeta,
  paired,
  pairedMonsters = null,
  sourcesCatalog = null,
}) {
  if (!isValidSnapshotId(snapshotId)) {
    throw new Error(`Invalid snapshot ID "${snapshotId}".`);
  }

  await mkdir(storeDir, { recursive: true });
  const targetDir = join(storeDir, snapshotId);
  if (await exists(targetDir)) {
    throw new Error(`Snapshot "${snapshotId}" already exists. Immutable snapshots cannot be overwritten.`);
  }

  const tmpDir = join(storeDir, `.tmp-${snapshotId}-${randomBytes(4).toString("hex")}`);
  try {
    await mkdir(join(tmpDir, "index"), { recursive: true });
    await mkdir(join(tmpDir, "shards", "spell"), { recursive: true });
    await mkdir(join(tmpDir, "audit"), { recursive: true });

    const indexJson = `${JSON.stringify(paired.index, null, 2)}\n`;
    await writeFile(join(tmpDir, "index", "spell.json"), indexJson, "utf8");

    const hash = createHash("sha256");
    hash.update(`index/spell.json\n${indexJson}`);

    const sortedBuckets = [...paired.shards.keys()].sort();
    for (const bucket of sortedBuckets) {
      const shardJson = `${JSON.stringify(paired.shards.get(bucket), null, 2)}\n`;
      await writeFile(join(tmpDir, "shards", "spell", `${bucket}.json`), shardJson, "utf8");
      hash.update(`shards/spell/${bucket}.json\n${shardJson}`);
    }

    const hasMonsters = Boolean(
      pairedMonsters && (pairedMonsters.index.length > 0 || pairedMonsters.audit.length > 0),
    );
    const entityTypes = hasMonsters ? ["spell", "monster"] : ["spell"];
    /** @type {SnapshotCounts} */
    let aggregateCounts = paired.counts;
    /** @type {Record<string, SnapshotCounts> | undefined} */
    let countsByType;
    /** @type {PairingAuditRow[]} */
    let combinedAudit = paired.audit;

    if (hasMonsters && pairedMonsters) {
      await mkdir(join(tmpDir, "shards", "monster"), { recursive: true });
      const monsterIndexJson = `${JSON.stringify(pairedMonsters.index, null, 2)}\n`;
      await writeFile(join(tmpDir, "index", "monster.json"), monsterIndexJson, "utf8");
      hash.update(`index/monster.json\n${monsterIndexJson}`);

      const sortedMonsterBuckets = [...pairedMonsters.shards.keys()].sort();
      for (const bucket of sortedMonsterBuckets) {
        const shardJson = `${JSON.stringify(pairedMonsters.shards.get(bucket), null, 2)}\n`;
        await writeFile(join(tmpDir, "shards", "monster", `${bucket}.json`), shardJson, "utf8");
        hash.update(`shards/monster/${bucket}.json\n${shardJson}`);
      }

      aggregateCounts = {
        total: paired.counts.total + pairedMonsters.counts.total,
        bilingual: paired.counts.bilingual + pairedMonsters.counts.bilingual,
        enOnly: paired.counts.enOnly + pairedMonsters.counts.enOnly,
        zhOnly: paired.counts.zhOnly + pairedMonsters.counts.zhOnly,
        conflicts: paired.counts.conflicts + pairedMonsters.counts.conflicts,
        withSideData: paired.counts.withSideData + pairedMonsters.counts.withSideData,
      };
      countsByType = {
        spell: paired.counts,
        monster: pairedMonsters.counts,
      };
      combinedAudit = [...paired.audit, ...pairedMonsters.audit].sort(compareAuditRows);
    }

    if (Array.isArray(sourcesCatalog) && sourcesCatalog.length > 0) {
      const sourcesJson = `${JSON.stringify(sourcesCatalog, null, 2)}\n`;
      await writeFile(join(tmpDir, "index", "sources.json"), sourcesJson, "utf8");
      hash.update(`index/sources.json\n${sourcesJson}`);
    }

    const contentHash = hash.digest("hex");

    /** @type {SnapshotManifest} */
    const manifest = {
      schemaVersion: SNAPSHOT_SCHEMA_VERSION,
      id: snapshotId,
      createdAt,
      entityTypes,
      contentHash,
      sources: sourcesMeta,
      counts: aggregateCounts,
      ...(countsByType ? { countsByType } : {}),
    };

    const validation = validateSnapshotManifest(manifest);
    if (!validation.ok) {
      throw new Error(`Generated manifest failed validation: ${validation.errors.join("; ")}`);
    }

    await writeFile(join(tmpDir, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
    await writeFile(join(tmpDir, "audit", "skipped.csv"), formatAuditCsv(combinedAudit), "utf8");

    await rename(tmpDir, targetDir);

    const existingRegistry = await readRegistry(storeDir);
    await syncRegistry(storeDir, existingRegistry.activeSnapshotId);

    return manifest;
  } catch (error) {
    await rm(tmpDir, { recursive: true, force: true });
    throw error;
  }
}

/**
 * List all valid snapshots in `storeDir` along with active marker and warnings.
 * @param {string} storeDir
 * @returns {Promise<SnapshotListResult>}
 */
export async function listSnapshots(storeDir) {
  const registry = await readRegistry(storeDir);
  const { snapshots, warnings } = await scanSnapshots(storeDir, registry.activeSnapshotId);
  return {
    storeDir,
    activeSnapshotId: registry.activeSnapshotId,
    snapshots,
    warnings,
  };
}

/**
 * Explicitly switch the active snapshot in `storeDir/registry.json`.
 * @param {string} storeDir
 * @param {string} snapshotId
 * @returns {Promise<SnapshotManifest>}
 */
export async function setActiveSnapshot(storeDir, snapshotId) {
  if (!isValidSnapshotId(snapshotId)) {
    throw new Error(`Invalid snapshot ID "${snapshotId}".`);
  }
  const manifestPath = join(storeDir, snapshotId, "manifest.json");
  if (!(await exists(manifestPath))) {
    throw new Error(`Snapshot "${snapshotId}" does not exist in "${storeDir}".`);
  }
  const manifest = /** @type {SnapshotManifest} */ (JSON.parse(await readFile(manifestPath, "utf8")));
  const validation = validateSnapshotManifest(manifest);
  if (!validation.ok) {
    throw new Error(`Cannot activate invalid snapshot "${snapshotId}": ${validation.errors.join("; ")}`);
  }
  await syncRegistry(storeDir, snapshotId);
  return manifest;
}

/**
 * Inspect manifest, shard count, and summarized audit stats for a snapshot.
 * @param {string} storeDir
 * @param {string} snapshotId
 * @param {{ sampleLimit?: number }} [options]
 * @returns {Promise<SnapshotInspectResult>}
 */
export async function inspectSnapshot(storeDir, snapshotId, { sampleLimit = 20 } = {}) {
  if (!isValidSnapshotId(snapshotId)) {
    throw new Error(`Invalid snapshot ID "${snapshotId}".`);
  }
  const snapDir = join(storeDir, snapshotId);
  const manifestPath = join(snapDir, "manifest.json");
  if (!(await exists(manifestPath))) {
    throw new Error(`Snapshot "${snapshotId}" does not exist in "${storeDir}".`);
  }
  const manifest = /** @type {SnapshotManifest} */ (JSON.parse(await readFile(manifestPath, "utf8")));
  const validation = validateSnapshotManifest(manifest);
  if (!validation.ok) {
    throw new Error(`Invalid manifest for snapshot "${snapshotId}": ${validation.errors.join("; ")}`);
  }

  const registry = await readRegistry(storeDir);
  let shardCount = (await readdir(join(snapDir, "shards", "spell"))).filter(f => f.endsWith(".json")).length;
  const monsterShardsDir = join(snapDir, "shards", "monster");
  if (await exists(monsterShardsDir)) {
    shardCount += (await readdir(monsterShardsDir)).filter(f => f.endsWith(".json")).length;
  }

  const auditPath = join(snapDir, "audit", "skipped.csv");
  const auditRows = (await exists(auditPath))
    ? parseAuditCsv(await readFile(auditPath, "utf8"))
    : [];

  /** @type {Record<string, number>} */
  const auditByStatus = {};
  /** @type {Record<string, number>} */
  const auditByReason = {};
  for (const row of auditRows) {
    auditByStatus[row.status] = (auditByStatus[row.status] ?? 0) + 1;
    auditByReason[row.reason] = (auditByReason[row.reason] ?? 0) + 1;
  }

  return {
    storeDir,
    id: snapshotId,
    active: registry.activeSnapshotId === snapshotId,
    manifest,
    shardCount,
    auditCount: auditRows.length,
    auditByStatus,
    auditByReason,
    sampleAudit: auditRows.slice(0, sampleLimit),
  };
}

/**
 * Explicitly delete an inactive snapshot from `storeDir`.
 * Refuses if `snapshotId` is active in `registry.json` or matches `options.activeSnapshotId`.
 * @param {string} storeDir
 * @param {string} snapshotId
 * @param {{ activeSnapshotId?: string | null }} [options]
 */
export async function deleteSnapshot(storeDir, snapshotId, { activeSnapshotId = null } = {}) {
  if (!isValidSnapshotId(snapshotId)) {
    throw new Error(`Invalid snapshot ID "${snapshotId}".`);
  }

  const registry = await readRegistry(storeDir);
  if (snapshotId === registry.activeSnapshotId || (activeSnapshotId && snapshotId === activeSnapshotId)) {
    throw new Error(`Cannot delete active snapshot "${snapshotId}". Activate another snapshot first.`);
  }

  const targetDir = join(storeDir, snapshotId);
  if (!(await exists(targetDir))) {
    throw new Error(`Snapshot "${snapshotId}" does not exist in "${storeDir}".`);
  }

  await rm(targetDir, { recursive: true, force: false });
  await syncRegistry(storeDir, registry.activeSnapshotId);
}
