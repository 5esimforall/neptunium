// @ts-check

import { pathToFileURL } from "node:url";
import { buildSnapshotArtifacts } from "../module/scripts/domain/builder/snapshot-builder.mjs";
import { ALL_ENTITY_TYPES, normalizeKeyPart } from "../module/scripts/domain/identity.mjs";
import {
  DEFAULT_ENGLISH_REPO,
  DEFAULT_ENGLISH_REV,
  loadChineseAllSources,
  loadEnglishAllSources,
} from "./lib/sources.mjs";
import {
  deleteSnapshot,
  inspectSnapshot,
  listSnapshots,
  setActiveSnapshot,
  writeImmutableSnapshot,
} from "./lib/snapshot-store.mjs";

/** @typedef {import('../types/fiveetools.d.ts').EntityType} EntityType */

const BOOLEAN_FLAGS = new Set(["json", "offline"]);

const ENTITY_BY_LOWER = new Map(ALL_ENTITY_TYPES.map(t => [normalizeKeyPart(t), t]));

const USAGE = `Neptunium Snapshot CLI

Usage:
  node tools/snapshot.mjs build --store <dir> --id <snapshot-id> --chinese-dir <dir> [--english-zip <zip> | --english-repo <owner/repo> --english-rev <rev> | --offline] [--entities all|spell,monster,...] [--sharding adaptive|fixed256] [--json]
  node tools/snapshot.mjs fetch --store <dir> --id <snapshot-id> --chinese-dir <dir> [--english-zip <zip> | --english-repo <owner/repo> --english-rev <rev> | --offline] [--entities all|spell,monster,...] [--sharding adaptive|fixed256] [--json]
  node tools/snapshot.mjs list --store <dir> [--json]
  node tools/snapshot.mjs inspect --store <dir> --id <snapshot-id> [--json]
  node tools/snapshot.mjs activate --store <dir> --id <snapshot-id>
  node tools/snapshot.mjs delete --store <dir> --id <snapshot-id> [--active <active-id>]
`;

/**
 * Parse CLI flags into a command and flag map.
 * @param {readonly string[]} argv
 * @returns {{ command: string | null, flags: Record<string, string | boolean> }}
 */
export function parseCliArgs(argv) {
  if (!argv.length || argv.includes("--help") || argv.includes("-h")) {
    return { command: "help", flags: {} };
  }

  const [command, ...rest] = argv;
  /** @type {Record<string, string | boolean>} */
  const flags = {};

  for (let i = 0; i < rest.length; i += 1) {
    const token = rest[i];
    if (!token.startsWith("--")) {
      throw new Error(`Unexpected positional argument "${token}".`);
    }
    const eqIdx = token.indexOf("=");
    const key = eqIdx === -1 ? token.slice(2) : token.slice(2, eqIdx);
    if (!key) {
      throw new Error('Invalid empty "--" flag.');
    }
    if (BOOLEAN_FLAGS.has(key)) {
      flags[key] = true;
      continue;
    }
    const value = eqIdx === -1 ? rest[i + 1] : token.slice(eqIdx + 1);
    if (value === undefined || (eqIdx === -1 && value.startsWith("--"))) {
      throw new Error(`Missing value for flag "--${key}".`);
    }
    if (eqIdx === -1) i += 1;
    flags[key] = value;
  }

  return { command, flags };
}

/**
 * Read a required string flag from parsed flags.
 * @param {Record<string, string | boolean>} flags
 * @param {string} name
 * @returns {string}
 */
function requireFlag(flags, name) {
  const val = flags[name];
  if (typeof val !== "string" || !val.trim()) {
    throw new Error(`Missing required flag "--${name}".`);
  }
  return val.trim();
}

/**
 * Read an optional string flag from parsed flags.
 * @param {Record<string, string | boolean>} flags
 * @param {string} name
 * @returns {string | null}
 */
function optionalFlag(flags, name) {
  const val = flags[name];
  return typeof val === "string" && val.trim() ? val.trim() : null;
}

/**
 * Parse `--entities` CSV or `"all"` into canonical `EntityType[]`.
 * @param {string | null} rawEntities
 * @returns {{ entityTypes: EntityType[], isDefaultLegacyPair: boolean }}
 */
function parseEntitySelection(rawEntities) {
  if (!rawEntities) {
    return { entityTypes: ["spell", "monster"], isDefaultLegacyPair: true };
  }
  const lowered = rawEntities.trim().toLowerCase();
  if (lowered === "all") {
    return { entityTypes: [...ALL_ENTITY_TYPES], isDefaultLegacyPair: false };
  }

  /** @type {EntityType[]} */
  const chosen = [];
  for (const token of rawEntities.split(",")) {
    const norm = normalizeKeyPart(token);
    if (!norm) continue;
    const mapped = ENTITY_BY_LOWER.get(norm);
    if (!mapped) {
      throw new Error(
        `Unsupported entity type "${token.trim()}" in --entities (supported: all, ${ALL_ENTITY_TYPES.join(", ")}).`,
      );
    }
    if (!chosen.includes(mapped)) {
      chosen.push(mapped);
    }
  }
  if (chosen.length === 0) {
    throw new Error('The "--entities" flag must specify at least one entity type or "all".');
  }
  const isDefaultLegacyPair = chosen.every(t => t === "spell" || t === "monster");
  return { entityTypes: chosen, isDefaultLegacyPair };
}

/**
 * Execute the snapshot CLI with injectable I/O hooks for tests.
 * @param {readonly string[]} argv
 * @param {{ fetchImpl?: typeof fetch, stdout?: (msg: string) => void }} [options]
 * @returns {Promise<number>}
 */
export async function runSnapshotCli(argv, { fetchImpl = fetch, stdout = msg => process.stdout.write(`${msg}\n`) } = {}) {
  const { command, flags } = parseCliArgs(argv);
  if (command === "help") {
    stdout(USAGE.trimEnd());
    return 0;
  }

  const storeDir = requireFlag(flags, "store");

  switch (command) {
    case "build":
    case "fetch": {
      const snapshotId = requireFlag(flags, "id");
      const chineseDir = requireFlag(flags, "chinese-dir");
      const englishZip = optionalFlag(flags, "english-zip");
      const offline = flags.offline === true;
      const englishRepo = optionalFlag(flags, "english-repo") ?? DEFAULT_ENGLISH_REPO;
      const englishRev = optionalFlag(flags, "english-rev") ?? DEFAULT_ENGLISH_REV;

      if (englishZip && (flags["english-repo"] || flags["english-rev"])) {
        throw new Error('Flags "--english-zip" and "--english-repo/--english-rev" are mutually exclusive.');
      }
      if (offline && (englishZip || flags["english-repo"] || flags["english-rev"])) {
        throw new Error('Flag "--offline" cannot be combined with "--english-zip" or "--english-repo/--english-rev".');
      }

      const rawEntities = optionalFlag(flags, "entities");
      const { entityTypes, isDefaultLegacyPair } = parseEntitySelection(rawEntities);

      const rawSharding = optionalFlag(flags, "sharding");
      if (rawSharding && rawSharding !== "adaptive" && rawSharding !== "fixed256") {
        throw new Error(`Unsupported --sharding mode "${rawSharding}" (expected "adaptive" or "fixed256").`);
      }
      /** @type {"adaptive" | "fixed256"} */
      const shardingMode = /** @type {"adaptive" | "fixed256"} */ (
        rawSharding ?? (isDefaultLegacyPair ? "fixed256" : "adaptive")
      );

      const [chineseData, englishData] = await Promise.all([
        loadChineseAllSources({ chineseDir, entityTypes }),
        loadEnglishAllSources({
          zipPath: englishZip,
          repo: englishRepo,
          rev: englishRev,
          fetchImpl,
          entityTypes,
          offline,
        }),
      ]);

      const artifacts = await buildSnapshotArtifacts({
        snapshotId,
        entityTypes,
        shardingMode,
        chineseData,
        englishData,
      });

      const manifest = await writeImmutableSnapshot({
        storeDir,
        snapshotId,
        artifacts,
      });

      if (flags.json) {
        stdout(JSON.stringify(manifest, null, 2));
      } else {
        const c = manifest.counts;
        const typesNote = manifest.entityTypes.join(",");
        stdout(
          `Built snapshot "${manifest.id}" [${typesNote}] (${manifest.contentHash.slice(0, 12)}): total=${c.total}, bilingual=${c.bilingual}, enOnly=${c.enOnly}, zhOnly=${c.zhOnly}, conflicts=${c.conflicts}, withSideData=${c.withSideData}`,
        );
      }
      return 0;
    }

    case "list": {
      const res = await listSnapshots(storeDir);
      if (flags.json) {
        stdout(JSON.stringify(res, null, 2));
      } else if (!res.snapshots.length) {
        stdout(`No snapshots found in "${storeDir}".`);
      } else {
        for (const item of res.snapshots) {
          const marker = item.active ? "*" : " ";
          const c = item.manifest.counts;
          const byType = item.manifest.countsByType;
          const typeParts = byType
            ? Object.entries(byType).map(([prop, pc]) => `${prop}=${pc.total}`).join(" ")
            : `spells=${c.total}`;
          stdout(
            `${marker} ${item.id}  created=${item.manifest.createdAt}  hash=${item.manifest.contentHash.slice(0, 12)}  total=${c.total} (bilingual=${c.bilingual}, en=${c.enOnly}, zh=${c.zhOnly}, conflicts=${c.conflicts}) [${typeParts}]`,
          );
        }
        for (const warning of res.warnings) {
          stdout(`WARN: ${warning}`);
        }
      }
      return 0;
    }

    case "inspect": {
      const snapshotId = requireFlag(flags, "id");
      const info = await inspectSnapshot(storeDir, snapshotId);
      if (flags.json) {
        stdout(JSON.stringify(info, null, 2));
      } else {
        stdout(`Snapshot "${info.id}" (${info.active ? "ACTIVE" : "inactive"})`);
        stdout(`  Created: ${info.manifest.createdAt}`);
        stdout(`  Hash:    ${info.manifest.contentHash}`);
        stdout(`  Types:   ${info.manifest.entityTypes.join(", ")}`);
        stdout(`  Shards:  ${info.shardCount} files`);
        stdout(`  Counts:  ${JSON.stringify(info.manifest.counts)}`);
        stdout(`  Audit:   ${info.auditCount} rows (${JSON.stringify(info.auditByStatus)})`);
        for (const [reason, count] of Object.entries(info.auditByReason).sort((a, b) => b[1] - a[1])) {
          stdout(`    - ${reason}: ${count}`);
        }
      }
      return 0;
    }

    case "activate": {
      const snapshotId = requireFlag(flags, "id");
      const manifest = await setActiveSnapshot(storeDir, snapshotId);
      stdout(
        flags.json
          ? JSON.stringify({ activeSnapshotId: manifest.id }, null, 2)
          : `Activated snapshot "${manifest.id}".`,
      );
      return 0;
    }

    case "delete": {
      const snapshotId = requireFlag(flags, "id");
      const activeSnapshotId = optionalFlag(flags, "active");
      await deleteSnapshot(storeDir, snapshotId, { activeSnapshotId });
      stdout(
        flags.json
          ? JSON.stringify({ deletedSnapshotId: snapshotId }, null, 2)
          : `Deleted snapshot "${snapshotId}".`,
      );
      return 0;
    }

    default:
      throw new Error(`Unknown command "${String(command)}". Run with --help for usage.`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runSnapshotCli(process.argv.slice(2))
    .then(code => {
      process.exitCode = code;
    })
    .catch(error => {
      process.stderr.write(`Error: ${error instanceof Error ? error.message : String(error)}\n`);
      process.exitCode = 1;
    });
}
