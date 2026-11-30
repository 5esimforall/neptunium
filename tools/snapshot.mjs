// @ts-check

import { pathToFileURL } from "node:url";
import {
  DEFAULT_ENGLISH_REPO,
  DEFAULT_ENGLISH_REV,
  loadChineseBestiarySource,
  loadChineseSpellSource,
  loadEnglishBestiarySource,
  loadEnglishSpellSource,
} from "./lib/sources.mjs";
import { buildSnapshotSourceCatalog } from "../module/scripts/domain/source-catalog.mjs";
import { pairMonsterDataset } from "./lib/monster-pairing.mjs";
import { pairSpellDataset } from "./lib/spell-pairing.mjs";
import {
  deleteSnapshot,
  inspectSnapshot,
  listSnapshots,
  setActiveSnapshot,
  writeImmutableSnapshot,
} from "./lib/snapshot-store.mjs";

const USAGE = `Neptunium Snapshot CLI

Usage:
  node tools/snapshot.mjs build --store <dir> --id <snapshot-id> --chinese-dir <dir> [--english-zip <zip> | --english-repo <owner/repo> --english-rev <rev>] [--entities spell,monster]
  node tools/snapshot.mjs fetch --store <dir> --id <snapshot-id> --chinese-dir <dir> [--english-zip <zip> | --english-repo <owner/repo> --english-rev <rev>] [--entities spell,monster]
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
    const key = token.slice(2);
    if (!key) {
      throw new Error('Invalid empty "--" flag.');
    }
    if (key === "json") {
      flags.json = true;
      continue;
    }
    const value = rest[i + 1];
    if (value === undefined || value.startsWith("--")) {
      throw new Error(`Missing value for flag "--${key}".`);
    }
    flags[key] = value;
    i += 1;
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
      const englishRepo = optionalFlag(flags, "english-repo") ?? DEFAULT_ENGLISH_REPO;
      const englishRev = optionalFlag(flags, "english-rev") ?? DEFAULT_ENGLISH_REV;

      if (englishZip && (flags["english-repo"] || flags["english-rev"])) {
        throw new Error('Flags "--english-zip" and "--english-repo/--english-rev" are mutually exclusive.');
      }

      const rawEntities = optionalFlag(flags, "entities") ?? "spell,monster";
      const entitySet = new Set(
        rawEntities.split(",").map(s => s.trim().toLowerCase()).filter(Boolean),
      );
      for (const ent of entitySet) {
        if (ent !== "spell" && ent !== "monster") {
          throw new Error(`Unsupported entity type "${ent}" in --entities (supported: spell, monster).`);
        }
      }
      if (!entitySet.has("spell")) {
        throw new Error('The "--entities" flag must include "spell".');
      }

      const includeMonsters = entitySet.has("monster");
      const [english, chinese, englishBestiary, chineseBestiary] = await Promise.all([
        loadEnglishSpellSource({ zipPath: englishZip, repo: englishRepo, rev: englishRev, fetchImpl }),
        loadChineseSpellSource({ chineseDir }),
        includeMonsters
          ? loadEnglishBestiarySource({ zipPath: englishZip, repo: englishRepo, rev: englishRev, fetchImpl })
          : Promise.resolve(null),
        includeMonsters
          ? loadChineseBestiarySource({ chineseDir })
          : Promise.resolve(null),
      ]);

      const paired = pairSpellDataset({
        englishEntries: english.entries,
        chineseEntries: chinese.entries,
        sideDataEntries: english.sideData,
        books: [...english.books, ...chinese.books],
      });

      const pairedMonsters = (includeMonsters && englishBestiary && chineseBestiary
        && (englishBestiary.entries.length > 0 || chineseBestiary.entries.length > 0))
        ? pairMonsterDataset({
          englishEntries: englishBestiary.entries,
          chineseEntries: chineseBestiary.entries,
          englishTemplates: englishBestiary.templates,
          chineseTemplates: chineseBestiary.templates,
          englishLegendaryGroups: englishBestiary.legendaryGroups,
          chineseLegendaryGroups: chineseBestiary.legendaryGroups,
          sideDataEntries: englishBestiary.sideData,
          books: [...english.books, ...chinese.books, ...englishBestiary.books, ...chineseBestiary.books],
        })
        : null;

      const sourcesCatalog = buildSnapshotSourceCatalog({
        usedSources: [...paired.index, ...(pairedMonsters?.index ?? [])],
        englishBooks: [...english.books, ...(englishBestiary?.books ?? [])],
        chineseBooks: [...chinese.books, ...(chineseBestiary?.books ?? [])],
        sourceMetas: [...(chinese.sourceMetas ?? []), ...(chineseBestiary?.sourceMetas ?? [])],
      });

      const manifest = await writeImmutableSnapshot({
        storeDir,
        snapshotId,
        sourcesMeta: {
          english: english.meta,
          chinese: chinese.meta,
        },
        paired,
        pairedMonsters,
        sourcesCatalog,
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
          const spellCounts = item.manifest.countsByType?.spell ?? c;
          const monsterCounts = item.manifest.countsByType?.monster;
          const monsterSuffix = monsterCounts
            ? `  monsters=${monsterCounts.total} (bilingual=${monsterCounts.bilingual}, en=${monsterCounts.enOnly}, zh=${monsterCounts.zhOnly})`
            : "";
          stdout(
            `${marker} ${item.id}  created=${item.manifest.createdAt}  hash=${item.manifest.contentHash.slice(0, 12)}  spells=${spellCounts.total} (bilingual=${spellCounts.bilingual}, en=${spellCounts.enOnly}, zh=${spellCounts.zhOnly}, conflicts=${spellCounts.conflicts})${monsterSuffix}`,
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
        stdout(`  Shards:  ${info.shardCount} buckets`);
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
