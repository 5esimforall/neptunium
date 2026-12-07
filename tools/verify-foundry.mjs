// @ts-check

import { mkdir, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { buildSnapshotArtifacts } from "../module/scripts/domain/builder/snapshot-builder.mjs";
import {
  convertClassRecord,
  convertFeatureRecord,
  convertSubclassRecord,
} from "../module/scripts/domain/class-converter.mjs";
import { deterministicFoundryId } from "../module/scripts/domain/conversion-utils.mjs";
import { lintConvertedCorpus } from "./lib/corpus-linter.mjs";
import { sanitizeInnateSpellActivities } from "../module/scripts/domain/dnd5e/dnd5e-rules.mjs";
import { normalizeKeyPart } from "../module/scripts/domain/identity.mjs";
import { convertItemRecord } from "../module/scripts/domain/item-converter.mjs";
import { convertMonsterRecord } from "../module/scripts/domain/monster-converter.mjs";
import { convertSpellRecord } from "../module/scripts/domain/spell-converter.mjs";
import { loadUniCorpus } from "./lib/sources.mjs";

/** @typedef {import('../types/fiveetools.d.ts').EntityType} EntityType */
/** @typedef {import('../types/foundry-dnd5e.d.ts').Dnd5eNpcEmbeddedItem} Dnd5eNpcEmbeddedItem */
/** @typedef {import('../types/foundry-dnd5e.d.ts').LiveClassProgressionBundle} LiveClassProgressionBundle */
/** @typedef {import('../types/foundry-dnd5e.d.ts').LiveVerificationFixture} LiveVerificationFixture */
/** @typedef {import('../types/snapshot.d.ts').GenericEntityShardRecord} GenericEntityShardRecord */
/** @typedef {import('../types/snapshot.d.ts').MonsterShardRecord} MonsterShardRecord */
/** @typedef {import('../types/snapshot.d.ts').SpellShardRecord} SpellShardRecord */

const PROJECT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const DEFAULT_FIXTURE_OUT = join(PROJECT_ROOT, "output", "live-verify-fixture.json");

/**
 * Parse CLI arguments for `tools/verify-foundry.mjs`.
 * @param {readonly string[]} argv
 * @returns {{ subcommand: string, flags: Record<string, string | boolean> }}
 */
function parseCliArgs(argv) {
  let subcommand = "stage";
  let start = 0;
  if (argv[0] && !argv[0].startsWith("-")) {
    subcommand = argv[0];
    start = 1;
  }
  /** @type {Record<string, string | boolean>} */
  const flags = {};
  for (let i = start; i < argv.length; i += 1) {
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
    const val = eq === -1 ? argv[++i] : arg.slice(eq + 1);
    if (!val) throw new Error(`Missing value for "--${key}".`);
    flags[key] = val;
  }
  return { subcommand, flags };
}

/**
 * Build synthetic Chinese rider creature (`审判骑士`) to verify `isConditional` attack splitting & `otherActivityId` live.
 * @param {string} snapshotId
 * @returns {Record<string, unknown>}
 */
function buildSyntheticChineseRiderActor(snapshotId) {
  const res = convertMonsterRecord(
    {
      identity: {
        key: "monster:oursliveverify:inquisitor-knight",
        prop: "monster",
        source: "OursLiveVerify",
        rulesEdition: "2024",
        englishName: "Inquisitor Knight",
        chineseName: "审判骑士",
        library: "ours",
      },
      pairingStatus: "zh-only",
      uni: {
        id: "monster:oursliveverify:inquisitor-knight",
        kind: "monster",
        meta: {
          source: "OursLiveVerify",
          origin: "custom",
          edition: "2024",
          languages: ["zh"],
          status: "zh-only",
        },
        stats: {
          sizes: ["medium"],
          creatureType: { type: "humanoid" },
          ac: [{ value: 18 }],
          hp: { average: 65, formula: "10d8 + 20" },
          abilities: { str: 16, dex: 12, con: 14, int: 10, wis: 14, cha: 14 },
          cr: "4",
        },
        text: {
          zh: {
            name: "审判骑士",
            action: [
              {
                name: ["圣焰长剑"],
                entries: [
                  {
                    t: "p",
                    c: [
                      { t: "atk", codes: ["mw"] },
                      " 命中",
                      { t: "hit", bonus: 5 },
                      "，触及5尺，单一目标。",
                      { t: "hit-prefix" },
                      "7（",
                      { t: "roll", kind: "damage", formula: "1d8 + 3" },
                      "）点挥砍伤害，外加 4（",
                      { t: "roll", kind: "damage", formula: "1d8" },
                      "）点火焰伤害。如果目标是一个不死生物，则额外受到 9（",
                      { t: "roll", kind: "damage", formula: "2d8" },
                      "）点光耀伤害。",
                    ],
                  },
                ],
              },
              {
                name: ["淬毒匕首"],
                entries: [
                  {
                    t: "p",
                    c: [
                      { t: "atk", codes: ["mw"] },
                      " 命中",
                      { t: "hit", bonus: 5 },
                      "，触及5尺，单一目标。",
                      { t: "hit-prefix" },
                      "5（",
                      { t: "roll", kind: "damage", formula: "1d4 + 3" },
                      "）点穿刺伤害，且目标必须进行一次 ",
                      { t: "dc", value: 13 },
                      " 的体质豁免，失败则受到 7（",
                      { t: "roll", kind: "damage", formula: "2d6" },
                      "）点毒素伤害并陷入",
                      { t: "vocab", vocab: "condition", id: "poisoned", label: "中毒" },
                      "状态。",
                    ],
                  },
                ],
              },
            ],
          },
        },
      },
      legendaryGroup: null,
      sideData: null,
    },
    { snapshotId },
  );
  return /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (res.document));
}

/**
 * Assemble a 1-20 `LiveClassProgressionBundle` from paired `class`, `subclass`, `classFeature`, and `subclassFeature` records.
 * @param {{
 *   label: string,
 *   rulesEdition: "2014" | "2024",
 *   classSource: string,
 *   className: string,
 *   subclassSource: string,
 *   subclassShortName: string,
 *   recordsByType: Map<EntityType, Record<string, any>[]>,
 *   snapshotId: string,
 * }} params
 * @returns {LiveClassProgressionBundle | null}
 */
function buildProgressionBundleFromCorpus({
  label,
  rulesEdition,
  classSource,
  className,
  subclassSource,
  subclassShortName,
  recordsByType,
  snapshotId,
}) {
  const normClass = normalizeKeyPart(className);
  const normClassSrc = normalizeKeyPart(classSource);
  const normSubSrc = normalizeKeyPart(subclassSource);
  const normSubShort = normalizeKeyPart(subclassShortName);

  const clsRec = /** @type {GenericEntityShardRecord | undefined} */ (
    (recordsByType.get("class") ?? []).find(
      r =>
        normalizeKeyPart(r.identity?.englishName ?? "") === normClass
        && normalizeKeyPart(r.identity?.source ?? "") === normClassSrc,
    )
  );
  if (!clsRec) return null;

  const subRec = /** @type {GenericEntityShardRecord | undefined} */ (
    (recordsByType.get("subclass") ?? []).find(r => {
      const owner = r.uni?.meta?.owner;
      const matchesClass = owner?.parentId === clsRec.uni.id
        || (normalizeKeyPart(owner?.classSlug ?? "") === normClass && normalizeKeyPart(owner?.classSource ?? "") === normClassSrc);
      const shortName = r.uni?.text?.en?.shortName ?? r.uni?.text?.zh?.shortName ?? "";
      return (
        matchesClass
        && normalizeKeyPart(r.identity?.source ?? "") === normSubSrc
        && (normalizeKeyPart(shortName) === normSubShort
          || normalizeKeyPart(r.identity?.englishName ?? "").includes(normSubShort))
      );
    })
  );
  if (!subRec) return null;

  const classFeatures = (recordsByType.get("classFeature") ?? []).filter(r => {
    const owner = r.uni?.meta?.owner;
    const matchesClass = owner?.parentId === clsRec.uni.id
      || (normalizeKeyPart(owner?.classSlug ?? "") === normClass && normalizeKeyPart(owner?.classSource ?? "") === normClassSrc);
    return matchesClass && normalizeKeyPart(r.identity?.source ?? "") === normClassSrc;
  });

  const subSlug = subRec.uni?.id?.split(":")[4] ?? subRec.uni?.id?.split(":").pop() ?? "";
  const subclassFeatures = (recordsByType.get("subclassFeature") ?? []).filter(r => {
    const owner = r.uni?.meta?.owner;
    if (owner?.parentId === subRec.uni.id) return true;
    return (
      normalizeKeyPart(owner?.classSlug ?? "") === normClass
      && normalizeKeyPart(owner?.classSource ?? "") === normClassSrc
      && normalizeKeyPart(owner?.subclassSource ?? "") === normSubSrc
      && normalizeKeyPart(owner?.subclassSlug ?? "") === normalizeKeyPart(subSlug)
    );
  });

  const clsStats = clsRec.uni?.stats ?? {};
  const subclassSlotLevels = new Set();
  for (const ref of Array.isArray(clsStats.classFeatures) ? clsStats.classFeatures : []) {
    if (ref && typeof ref === "object" && !Array.isArray(ref) && ref.gainSubclassFeature && typeof ref.classFeature === "string") {
      const lv = Number.parseInt(ref.classFeature.split("|")[3] ?? "", 10);
      if (Number.isFinite(lv)) subclassSlotLevels.add(lv);
    }
  }

  /** @type {LiveClassProgressionBundle["features"]} */
  const features = [];
  for (const rawCf of classFeatures) {
    const cf = /** @type {GenericEntityShardRecord} */ (rawCf);
    const lv = typeof cf.uni?.stats?.level === "number" ? cf.uni.stats.level : 1;
    if (lv < 1 || lv > 20) continue;
    const enName = String(cf.identity.englishName ?? "").trim();
    if (/^(?:Ability Score Improvement|Epic Boon)$/i.test(enName)) continue;
    if (subclassSlotLevels.has(lv) && /\b(?:Tradition|Subclass|Path|Domain|Oath|Circle|College|Archetype|Patron|Origin|Conclave|Artificer Specialist)\b/i.test(enName)) {
      continue;
    }
    const conv = convertFeatureRecord(cf, { snapshotId });
    features.push({
      key: cf.identity.key,
      level: lv,
      owner: "class",
      document: /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (conv.document)),
    });
  }

  const normSubFullName = normalizeKeyPart(String(subRec.identity.englishName ?? ""));
  for (const rawSf of subclassFeatures) {
    const sf = /** @type {GenericEntityShardRecord} */ (rawSf);
    const lv = typeof sf.uni?.stats?.level === "number" ? sf.uni.stats.level : 3;
    if (lv < 1 || lv > 20) continue;
    // Skip container header subclassFeature that matches the subclass title and only holds `refSubclassFeature` pointers
    const sfEnNorm = normalizeKeyPart(String(sf.identity.englishName ?? ""));
    const rawEntries = Array.isArray(sf.uni?.text?.en?.entries)
      ? sf.uni.text.en.entries
      : (Array.isArray(sf.uni?.text?.zh?.entries) ? sf.uni.text.zh.entries : []);
    const hasChildRefs = rawEntries.some(
      e => e && typeof e === "object" && (/** @type {any} */ (e)).t === "ref-feature" && (/** @type {any} */ (e)).kind === "refSubclassFeature",
    );
    if (sfEnNorm === normSubFullName && hasChildRefs) continue;
    const conv = convertFeatureRecord(sf, { snapshotId });
    features.push({
      key: sf.identity.key,
      level: lv,
      owner: "subclass",
      document: /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (conv.document)),
    });
  }

  const clsDoc = convertClassRecord(clsRec, { snapshotId }).document;
  const subDoc = convertSubclassRecord(subRec, { snapshotId }).document;

  return {
    label,
    rulesEdition,
    classData: /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (clsDoc)),
    subclassData: /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (subDoc)),
    features,
    spells: [],
    downUp: true,
  };
}

/**
 * Build a comprehensive `LiveVerificationFixture` from a local `5etools-uni` corpus directory and verify 0 static lint errors.
 * @param {{
 *   corpusDir: string,
 * }} params
 * @returns {Promise<{ fixture: LiveVerificationFixture, lintSummary: ReturnType<typeof lintConvertedCorpus> }>}
 */
export async function buildLiveVerificationFixture({ corpusDir }) {
  const snapshotId = "live-verify-snap";
  /** @type {readonly EntityType[]} */
  const wantTypes = ["spell", "monster", "item", "class", "subclass", "classFeature", "subclassFeature", "feat"];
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

  /**
   * @param {EntityType} prop
   * @param {string} englishName
   * @param {string[]} preferredSources
   */
  const findRecord = (prop, englishName, preferredSources) => {
    const pool = recordsByType.get(prop) ?? [];
    const wantName = normalizeKeyPart(englishName);
    for (const src of preferredSources) {
      const wantSrc = normalizeKeyPart(src);
      const hit = pool.find(
        r => normalizeKeyPart(r.identity?.englishName ?? "") === wantName && normalizeKeyPart(r.identity?.source ?? "") === wantSrc,
      );
      if (hit) return hit;
    }
    return null;
  };

  /** @type {Record<string, unknown>[]} */
  const items = [];
  /** @type {Map<string, import('../types/foundry-dnd5e.d.ts').Dnd5eSpellDocumentData>} */
  const spellLookup = new Map();
  for (const sRec of recordsByType.get("spell") ?? []) {
    if (!sRec.identity?.englishName) continue;
    const key = `${sRec.identity.rulesEdition}|${normalizeKeyPart(sRec.identity.englishName)}`;
    if (!spellLookup.has(key)) {
      spellLookup.set(key, convertSpellRecord(/** @type {SpellShardRecord} */ (sRec), { snapshotId }).document);
    }
  }

  const wantedSpells = [
    ["Fireball", ["PHB"]],
    ["Fireball", ["XPHB"]],
    ["Cure Wounds", ["PHB"]],
    ["Cure Wounds", ["XPHB"]],
    ["Fire Bolt", ["XPHB", "PHB"]],
    ["Toll the Dead", ["XPHB", "XGE"]],
    ["Chromatic Orb", ["XPHB", "PHB"]],
    ["Summon Beast", ["XPHB", "TCE"]],
    ["Sleep", ["XPHB", "PHB"]],
  ];
  for (const [spName, srcs] of wantedSpells) {
    const rec = findRecord("spell", /** @type {string} */ (spName), /** @type {string[]} */ (srcs));
    if (rec) {
      items.push(/** @type {Record<string, unknown>} */ (/** @type {unknown} */ (
        convertSpellRecord(/** @type {SpellShardRecord} */ (rec), { snapshotId }).document
      )));
    }
  }

  const wantedItems = [
    ["Longbow", ["XPHB", "PHB"]],
    ["Arrows", ["XPHB"]],
    ["Arrow", ["PHB"]],
    ["Torch", ["XPHB", "PHB"]],
    ["Potion of Healing", ["XDMG", "DMG"]],
    ["Flame Tongue", ["DMG"]],
    ["Wand of Fireballs", ["XDMG", "DMG"]],
  ];
  for (const [itName, srcs] of wantedItems) {
    const rec = findRecord("item", /** @type {string} */ (itName), /** @type {string[]} */ (srcs));
    if (rec) {
      items.push(/** @type {Record<string, unknown>} */ (/** @type {unknown} */ (
        convertItemRecord(/** @type {GenericEntityShardRecord} */ (rec), { snapshotId }).document
      )));
    }
  }

  const wantedFeats = [
    ["Alert", ["XPHB", "PHB"]],
    ["Tough", ["XPHB"]],
  ];
  for (const [ftName, srcs] of wantedFeats) {
    const rec = findRecord("feat", /** @type {string} */ (ftName), /** @type {string[]} */ (srcs));
    if (rec) {
      items.push(/** @type {Record<string, unknown>} */ (/** @type {unknown} */ (
        convertFeatureRecord(/** @type {GenericEntityShardRecord} */ (rec), { snapshotId }).document
      )));
    }
  }

  // Resource pool items + consumer features for both 2014 (`ki`) and 2024 (`monks-focus`) + `lay-on-hands`
  /** @type {Record<string, unknown>[]} */
  const resourceItems = [];
  const poolSpecs = [
    ["Ki", ["PHB"]],
    ["Monk's Focus", ["XPHB"]],
    ["Lay on Hands", ["XPHB", "PHB"]],
    ["Rage", ["XPHB", "PHB"]],
  ];
  for (const [cfName, srcs] of poolSpecs) {
    const rec = findRecord("classFeature", /** @type {string} */ (cfName), /** @type {string[]} */ (srcs));
    if (!rec) continue;
    const doc = /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (
      convertFeatureRecord(/** @type {GenericEntityShardRecord} */ (rec), { snapshotId }).document
    ));
    // Ensure standalone test character without class levels still has a positive numeric pool cap (`max: "5"`)
    const sys = /** @type {Record<string, any>} */ (doc.system);
    if (sys.uses && /@classes\.|@scale\./.test(String(sys.uses.max ?? ""))) {
      sys.uses = { ...sys.uses, max: "5" };
    }
    resourceItems.push(doc);
  }

  for (const [cfName, srcs] of [["Stunning Strike", ["PHB"]], ["Stunning Strike", ["XPHB"]]]) {
    const rec = findRecord("classFeature", /** @type {string} */ (cfName), /** @type {string[]} */ (srcs));
    if (rec) {
      items.push(/** @type {Record<string, unknown>} */ (/** @type {unknown} */ (
        convertFeatureRecord(/** @type {GenericEntityShardRecord} */ (rec), { snapshotId }).document
      )));
    }
  }

  // Representative NPCs: Dragon (legendary + recharge), Pit Fiend / Mage (innate spells), Chinese conditional rider knight
  /** @type {Record<string, unknown>[]} */
  const actors = [];
  for (const [monName, srcs] of [
    ["Adult Red Dragon", ["XMM", "MM"]],
    ["Pit Fiend", ["XMM", "MM"]],
    ["Mage", ["XMM", "MM"]],
  ]) {
    const rec = findRecord("monster", /** @type {string} */ (monName), /** @type {string[]} */ (srcs));
    if (!rec) continue;
    const conv = convertMonsterRecord(/** @type {MonsterShardRecord} */ (rec), { snapshotId });
    for (const spRef of conv.spellReferences.slice(0, 6)) {
      const edOrder = rec.identity.rulesEdition === "2024" ? ["2024", "2014"] : ["2014", "2024"];
      let matched = null;
      for (const ed of edOrder) {
        matched = spellLookup.get(`${ed}|${normalizeKeyPart(spRef.englishName)}`);
        if (matched) break;
      }
      if (!matched) continue;
      const embeddedSpell = /** @type {Dnd5eNpcEmbeddedItem} */ ({
        ...structuredClone(matched),
        _id: deterministicFoundryId(`${rec.identity.key}|live-spell|${spRef.method}|${spRef.englishName}`),
      });
      const spSys = /** @type {import('../types/foundry-dnd5e.d.ts').Dnd5eSpellSystemData} */ (embeddedSpell.system);
      spSys.method = spRef.method;
      spSys.prepared = spRef.prepared;
      if (spRef.usesMax) {
        spSys.uses = {
          spent: 0,
          max: spRef.usesMax,
          recovery: spRef.recoveryPeriod ? [{ period: spRef.recoveryPeriod, type: "recoverAll" }] : [],
        };
      }
      sanitizeInnateSpellActivities(spSys);
      conv.document.items.push(embeddedSpell);
    }
    actors.push(/** @type {Record<string, unknown>} */ (/** @type {unknown} */ (conv.document)));
  }
  actors.push(buildSyntheticChineseRiderActor(snapshotId));

  // 1-20 Progression Bundles (2014 & 2024)
  /** @type {LiveClassProgressionBundle[]} */
  const progressionBundles = [];
  const bundleSpecs = [
    {
      label: "monk-2014-open-hand",
      rulesEdition: /** @type {const} */ ("2014"),
      classSource: "PHB",
      className: "Monk",
      subclassSource: "PHB",
      subclassShortName: "Open Hand",
    },
    {
      label: "monk-2024-open-hand",
      rulesEdition: /** @type {const} */ ("2024"),
      classSource: "XPHB",
      className: "Monk",
      subclassSource: "XPHB",
      subclassShortName: "Open Hand",
    },
    {
      label: "barbarian-2014-berserker",
      rulesEdition: /** @type {const} */ ("2014"),
      classSource: "PHB",
      className: "Barbarian",
      subclassSource: "PHB",
      subclassShortName: "Berserker",
    },
    {
      label: "barbarian-2024-berserker",
      rulesEdition: /** @type {const} */ ("2024"),
      classSource: "XPHB",
      className: "Barbarian",
      subclassSource: "XPHB",
      subclassShortName: "Berserker",
    },
  ];
  for (const spec of bundleSpecs) {
    const bundle = buildProgressionBundleFromCorpus({
      ...spec,
      recordsByType,
      snapshotId,
    });
    if (bundle) progressionBundles.push(bundle);
  }

  /** @type {Array<{ document: Record<string, unknown> }>} */
  const lintDocs = [
    ...items.map(document => ({ document })),
    ...resourceItems.map(document => ({ document })),
    ...actors.map(document => ({ document })),
    ...progressionBundles.flatMap(b => [
      { document: b.classData },
      { document: b.subclassData },
      ...b.features.map(f => ({ document: f.document })),
    ]),
  ];
  const lintSummary = lintConvertedCorpus(lintDocs);

  /** @type {LiveVerificationFixture} */
  const fixture = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    items,
    resourceItems,
    actors,
    progressionBundles,
  };

  return { fixture, lintSummary };
}

/**
 * CLI entrypoint for `tools/verify-foundry.mjs`.
 * @param {readonly string[]} argv
 * @returns {Promise<number>}
 */
export async function runVerifyFoundryCli(argv) {
  const { subcommand, flags } = parseCliArgs(argv);
  const outPath = typeof flags.out === "string" ? resolve(flags.out) : DEFAULT_FIXTURE_OUT;

  if (flags.help || (subcommand !== "stage" && subcommand !== "clean")) {
    console.log(
      "Usage:\n"
        + "  node tools/verify-foundry.mjs stage --corpus-dir <dir> [--out <file.json>]\n"
        + "  node tools/verify-foundry.mjs clean [--out <file.json>]",
    );
    return flags.help ? 0 : 1;
  }

  if (subcommand === "clean") {
    await rm(outPath, { force: true });
    console.log(`Removed staged live verification fixture: ${outPath}`);
    return 0;
  }

  if (typeof flags["corpus-dir"] !== "string" || !flags["corpus-dir"].trim()) {
    throw new Error('Missing required "--corpus-dir <dir>" for "stage".');
  }

  const { fixture, lintSummary } = await buildLiveVerificationFixture({
    corpusDir: flags["corpus-dir"].trim(),
  });

  if (lintSummary.errorCount > 0) {
    console.error(`Refusing to stage fixture with ${lintSummary.errorCount} static lint error(s):`);
    for (const rep of lintSummary.reports) {
      for (const iss of rep.issues.filter(i => i.severity === "error")) {
        console.error(`  [R${iss.rule}] ${rep.docName}: ${iss.detail}`);
      }
    }
    return 1;
  }

  await mkdir(dirname(outPath), { recursive: true });
  await writeFile(outPath, `${JSON.stringify(fixture, null, 2)}\n`, "utf8");
  console.log(
    `Staged live verification fixture -> ${outPath}\n`
      + `  items: ${fixture.items.length}, resourceItems: ${fixture.resourceItems.length}, `
      + `actors: ${fixture.actors.length}, progressionBundles: ${fixture.progressionBundles.length} `
      + `(${fixture.progressionBundles.map(b => `${b.label}[${b.features.length} feats]`).join(", ")})`,
  );
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runVerifyFoundryCli(process.argv.slice(2))
    .then(code => {
      process.exitCode = code;
    })
    .catch(err => {
      console.error(err instanceof Error ? err.message : String(err));
      process.exitCode = 1;
    });
}
