// @ts-check

import { compareCodePoints } from "../../../module/scripts/domain/identity.mjs";
import { parseRechargeFromName, stripRechargeTag } from "../../../module/scripts/domain/monster-features.mjs";
import { renderEntries } from "../../../module/scripts/domain/text-renderer.mjs";
import {
  buildSnapshotTranslationIndex,
  buildSourceAliasLookup,
  classifyBabeleEntryCoverage,
  hasCjk,
  isAutomationProtectedPackage,
  matchDocumentToSnapshotIndex,
  normalizeEnglishKey,
  objHasCjk,
} from "./gap-matcher.mjs";
import { sanitizeBabeleEntry } from "./name-sanitizer.mjs";

/** @typedef {import('../../../types/babele.d.ts').BabeleCollectionFile} BabeleCollectionFile */
/** @typedef {import('../../../types/babele.d.ts').BabeleEntryPayload} BabeleEntryPayload */
/** @typedef {import('../../../types/babele.d.ts').BabeleGapGenerationResult} BabeleGapGenerationResult */
/** @typedef {import('../../../types/babele.d.ts').BabeleGapGenerationStats} BabeleGapGenerationStats */
/** @typedef {import('../../../types/babele.d.ts').BabeleGapUnmatchedItem} BabeleGapUnmatchedItem */
/** @typedef {import('../../../types/babele.d.ts').BabelePackGapSummary} BabelePackGapSummary */
/** @typedef {import('../../../types/babele.d.ts').BabelePackManifest} BabelePackManifest */
/** @typedef {import('../../../types/babele.d.ts').BabeleScanPack} BabeleScanPack */
/** @typedef {import('../../../types/babele.d.ts').BabeleSourceDocument} BabeleSourceDocument */
/** @typedef {import('../../../types/fiveetools.d.ts').EntityType} EntityType */
/** @typedef {import('../../../types/snapshot.d.ts').GenericEntityShardRecord} GenericEntityShardRecord */
/** @typedef {import('../../../types/snapshot.d.ts').MonsterShardRecord} MonsterShardRecord */
/** @typedef {import('../../../types/snapshot.d.ts').SnapshotBuildProgress} SnapshotBuildProgress */
/** @typedef {import('../../../types/snapshot.d.ts').SpellShardRecord} SpellShardRecord */

const UTF8_ENCODER = new TextEncoder();
const TRAILING_PAREN_RE = /\s*\([^)]*\)\s*$/;

/**
 * Yield to event loop during long generation passes.
 * @returns {Promise<void>}
 */
function yieldTick() {
  return new Promise(resolve => setTimeout(resolve, 0));
}

/**
 * Strip `name` and `tokenName` from a Babele entry when package requires automation name preservation
 * (e.g. CPR/GPS/MISC). Returns `null` if no non-empty body (`description` or `items`) remains.
 * @param {BabeleEntryPayload} entry
 * @returns {BabeleEntryPayload | null}
 */
function enforceAutomationNameProtection(entry) {
  /** @type {BabeleEntryPayload} */
  const next = { ...entry };
  delete next.name;
  delete next.tokenName;

  if (next.items && typeof next.items === "object" && !Array.isArray(next.items)) {
    /** @type {Record<string, { name?: string, description?: string, [k: string]: unknown }>} */
    const cleanItems = {};
    for (const [k, v] of Object.entries(next.items)) {
      if (!v || typeof v !== "object" || Array.isArray(v)) continue;
      const { name: _dropItemName, ...rest } = v;
      if (objHasCjk(rest)) {
        cleanItems[k] = rest;
      }
    }
    if (Object.keys(cleanItems).length > 0) {
      next.items = cleanItems;
    } else {
      delete next.items;
    }
  }

  return objHasCjk(next) ? next : null;
}

/**
 * Clone a Babele entry cleanly and sanitize Chinese/glued-English artifacts.
 * @param {BabeleEntryPayload} entry
 * @param {BabeleSourceDocument | null} doc
 * @param {string} entryKey
 * @param {boolean} protectName
 * @returns {BabeleEntryPayload | null}
 */
function prepareEmittedEntry(entry, doc, entryKey, protectName) {
  const sanitized = sanitizeBabeleEntry(entry, doc ?? undefined, entryKey);
  if (protectName) {
    return enforceAutomationNameProtection(sanitized);
  }
  return objHasCjk(sanitized) ? sanitized : null;
}

/**
 * Format 5etools recharge minimum digit (`"5"` or `"6"`) into Foundry English and Chinese title badges.
 * @param {string} rechargeMin
 * @returns {{ enUnicode: string, enAscii: string, zhBadge: string }}
 */
function formatRechargeBadges(rechargeMin) {
  if (rechargeMin === "6") {
    return {
      enUnicode: "(Recharge 6)",
      enAscii: "(Recharge 6)",
      zhBadge: "（充能 6）",
    };
  }
  return {
    enUnicode: `(Recharge ${rechargeMin}–6)`,
    enAscii: `(Recharge ${rechargeMin}-6)`,
    zhBadge: `（充能 ${rechargeMin}–6）`,
  };
}

/**
 * Extract monster embedded action/trait/spellcasting items from a 5etools Chinese monster/object JSON object.
 * Strips raw `{@recharge ...}` tags and derives clean + recharge-suffixed lookup keys so both
 * 5.x (`"Fire Breath"`) and 2014 (`"Fire Breath (Recharge 5–6)"`) embedded items match cleanly.
 * @param {Record<string, unknown>} zhRaw
 * @returns {Array<{
 *   englishName: string,
 *   strippedEnglish: string,
 *   rechargeMin: string,
 *   chineseName: string,
 *   chineseWithRecharge: string,
 *   description: string,
 * }>}
 */
function extractChineseMonsterItems(zhRaw) {
  /** @type {Array<{ englishName: string, strippedEnglish: string, rechargeMin: string, chineseName: string, chineseWithRecharge: string, description: string }>} */
  const items = [];

  for (const field of ["trait", "action", "bonus", "reaction", "legendary", "mythic", "variant"]) {
    const arr = zhRaw[field];
    if (!Array.isArray(arr)) continue;
    for (const item of arr) {
      if (!item || typeof item !== "object") continue;
      const obj = /** @type {Record<string, unknown>} */ (item);
      const rawChinese = typeof obj.name === "string" ? obj.name.trim() : "";
      const rawEnglish = typeof obj.ENG_name === "string" && obj.ENG_name.trim()
        ? obj.ENG_name.trim()
        : "";
      const zhRecharge = parseRechargeFromName(rawChinese);
      const rechargeMin = parseRechargeFromName(rawEnglish) || zhRecharge;
      const cleanChinese = stripRechargeTag(rawChinese);
      const cleanEnglish = stripRechargeTag(rawEnglish);
      const description = obj.entries ? renderEntries(obj.entries, { headingLevel: 4, lang: "zh" }) : "";
      if (!cleanChinese && !description) continue;
      if (!cleanEnglish) continue;
      const baseChinese = cleanChinese;
      const chineseWithRecharge = zhRecharge && baseChinese && !/充能/.test(baseChinese)
        ? `${baseChinese}${formatRechargeBadges(zhRecharge).zhBadge}`
        : baseChinese;
      items.push({
        englishName: cleanEnglish,
        strippedEnglish: cleanEnglish.replace(TRAILING_PAREN_RE, "").trim(),
        rechargeMin,
        chineseName: baseChinese,
        chineseWithRecharge,
        description,
      });
    }
  }

  if (Array.isArray(zhRaw.spellcasting)) {
    for (const sc of zhRaw.spellcasting) {
      if (!sc || typeof sc !== "object") continue;
      const obj = /** @type {Record<string, unknown>} */ (sc);
      const chineseName = stripRechargeTag(typeof obj.name === "string" ? obj.name.trim() : "");
      const englishRaw = stripRechargeTag(
        typeof obj.ENG_name === "string" && obj.ENG_name.trim()
          ? obj.ENG_name.trim()
          : "",
      );
      if (!englishRaw) continue;
      const scParts = [];
      if (obj.headerEntries) scParts.push(renderEntries(obj.headerEntries, { headingLevel: 4, lang: "zh" }));
      if (obj.footerEntries) scParts.push(renderEntries(obj.footerEntries, { headingLevel: 4, lang: "zh" }));
      if (!chineseName && !scParts.join("")) continue;
      items.push({
        englishName: englishRaw,
        strippedEnglish: englishRaw.replace(TRAILING_PAREN_RE, "").trim(),
        rechargeMin: "",
        chineseName,
        chineseWithRecharge: chineseName,
        description: scParts.join(""),
      });
    }
  }

  return items;
}

/**
 * Render one fetched Neptunium shard record (`spell`, `monster`, or any generic entity) into a Babele entry payload.
 * @param {EntityType} prop
 * @param {SpellShardRecord | MonsterShardRecord | GenericEntityShardRecord | null | undefined} shardRecord
 * @param {BabeleSourceDocument} doc
 * @param {{ protectName?: boolean, includeMonsterItems?: boolean }} [options]
 * @returns {BabeleEntryPayload | null}
 */
export function renderEntityRecordToBabeleEntry(prop, shardRecord, doc, {
  protectName = false,
  includeMonsterItems = true,
} = {}) {
  if (typeof shardRecord?.english?.name !== "string" || !shardRecord.english.name.trim() || (shardRecord.pairingStatus && shardRecord.pairingStatus !== "bilingual")) return null;
  const zh = /** @type {Record<string, unknown> | null | undefined} */ (shardRecord?.chinese);
  if (!zh || typeof zh !== "object") return null;

  const chineseName = typeof zh.name === "string" ? zh.name.trim() : "";
  if (!hasCjk(chineseName) && !zh.entries) return null;

  const descParts = [];
  if (zh.entries) descParts.push(renderEntries(zh.entries, { headingLevel: 4, lang: "zh" }));
  if (zh.additionalEntries) descParts.push(renderEntries(zh.additionalEntries, { headingLevel: 4, lang: "zh" }));
  if (zh.entriesHigherLevel) descParts.push(renderEntries(zh.entriesHigherLevel, { headingLevel: 4, lang: "zh" }));
  if (prop === "table" && Array.isArray(zh.rows) && zh.rows.length > 0) {
    descParts.push(renderEntries({
      type: "table",
      colLabels: Array.isArray(zh.colLabels) ? zh.colLabels : undefined,
      rows: zh.rows,
    }, { headingLevel: 4, lang: "zh" }));
  }
  const description = descParts.filter(Boolean).join("");

  /** @type {BabeleEntryPayload} */
  const rawEntry = {
    ...(chineseName ? { name: chineseName } : {}),
    ...(description ? { description } : {}),
  };

  if (includeMonsterItems && (prop === "monster" || prop === "object")) {
    const zhItems = extractChineseMonsterItems(zh);
    if (zhItems.length > 0) {
      /** @type {Map<string, typeof zhItems[number] | null>} */
      const byExact = new Map();
      /** @type {Map<string, typeof zhItems[number] | null>} */
      const byStripped = new Map();
      /** A duplicate alias is not evidence that identifies either item.
       * @param {typeof byExact} map @param {string} key @param {typeof zhItems[number]} item */
      const add = (map, key, item) => {
        if (key) map.set(key, map.has(key) && map.get(key) !== item ? null : item);
      };
      for (const zi of zhItems) {
        add(byExact, normalizeEnglishKey(zi.englishName), zi);
        add(byStripped, normalizeEnglishKey(zi.strippedEnglish), zi);
        if (zi.rechargeMin && zi.strippedEnglish) {
          const badges = formatRechargeBadges(zi.rechargeMin);
          for (const badge of [badges.enUnicode, badges.enAscii]) {
            add(byExact, normalizeEnglishKey(`${zi.strippedEnglish} ${badge}`), zi);
          }
        }
      }

      /** @type {Record<string, { name?: string, description?: string }>} */
      const itemsObj = {};
      if (Array.isArray(doc.embeddedItems) && doc.embeddedItems.length > 0) {
        for (const embedded of doc.embeddedItems) {
          if (!embedded?.name) continue;
          const kExact = normalizeEnglishKey(embedded.name);
          const kStrip = normalizeEnglishKey(embedded.name.replace(TRAILING_PAREN_RE, ""));
          const matched = byExact.has(kExact) ? byExact.get(kExact) : byStripped.get(kStrip);
          if (matched) {
            const wantsRechargeBadge = Boolean(matched.rechargeMin && /\brecharge\b/i.test(embedded.name));
            itemsObj[embedded.name] = {
              ...(matched.chineseName ? { name: wantsRechargeBadge ? matched.chineseWithRecharge : matched.chineseName } : {}),
              ...(matched.description ? { description: matched.description } : {}),
            };
          }
        }
      }
      if (Object.keys(itemsObj).length > 0) {
        rawEntry.items = itemsObj;
      }
    }
  }

  return prepareEmittedEntry(rawEntry, doc, doc.name, protectName);
}

/**
 * Generate a complete, zero-overwrite static Babele gap-fill pack (`<out>/<lang>/<col>.json`)
 * combining curated overrides, active Neptunium 19-entity snapshot records, cross-pack Babele propagation,
 * optional reference Babele corpus, CPR/GPS/MISC name protection, stale file neutralization (`{"entries":{}}`),
 * and an unmatched checklist.
 * @param {{
 *   packs: readonly BabeleScanPack[],
 *   existingBabeleByCollection?: ReadonlyMap<string, BabeleCollectionFile>,
 *   curatedOverridesByCollection?: ReadonlyMap<string, BabeleCollectionFile>,
 *   referenceBabeleByCollection?: ReadonlyMap<string, BabeleCollectionFile>,
 *   snapshotIndex?: ReturnType<typeof buildSnapshotTranslationIndex> | null,
 *   sourceAliasMap?: Map<string, Set<string>> | null,
 *   loadShardRecord?: (prop: EntityType, key: string, bucket: string) => Promise<SpellShardRecord | MonsterShardRecord | GenericEntityShardRecord | null>,
 *   previousManifest?: BabelePackManifest | null,
 *   snapshotId?: string | null,
 *   outputPath?: string,
 *   language?: string,
 *   generatedAt?: string,
 *   options?: {
 *     protectAutomationNames?: boolean,
 *     includeMonsterItems?: boolean,
 *     preserveUnmatchedCurated?: boolean,
 *   },
 *   onProgress?: (progress: SnapshotBuildProgress) => void,
 * }} params
 * @returns {Promise<BabeleGapGenerationResult>}
 */
export async function generateStaticBabeleGapPack({
  packs,
  existingBabeleByCollection = new Map(),
  curatedOverridesByCollection = new Map(),
  referenceBabeleByCollection = new Map(),
  snapshotIndex = buildSnapshotTranslationIndex(),
  sourceAliasMap = buildSourceAliasLookup(),
  loadShardRecord = async () => null,
  previousManifest = null,
  snapshotId = null,
  outputPath = "translations/neptunium-babele",
  language = "cn",
  generatedAt = new Date().toISOString(),
  options = {},
  onProgress,
}) {
  const protectAutomationNames = options.protectAutomationNames ?? true;
  const includeMonsterItems = options.includeMonsterItems ?? true;
  const preserveUnmatchedCurated = options.preserveUnmatchedCurated ?? true;

  const effectiveSnapshotIndex = snapshotIndex ?? buildSnapshotTranslationIndex();
  const effectiveAliases = sourceAliasMap ?? buildSourceAliasLookup();

  /** @type {BabeleGapGenerationStats} */
  const stats = {
    scannedPacks: packs.length,
    scannedDocs: 0,
    nativeZh: 0,
    alreadyTranslated: 0,
    stubsReplaced: 0,
    filledFromCurated: 0,
    filledFromSnapshotStrict: 0,
    filledFromSnapshotName: 0,
    filledFromCrossPack: 0,
    filledFromReference: 0,
    protectedNameOnlyDesc: 0,
    ambiguous: 0,
    unmatched: 0,
    emittedEntries: 0,
    generatedFiles: 0,
    neutralizedFiles: 0,
    totalBytes: 0,
  };

  /** @type {Map<string, string>} */
  const files = new Map();
  /** @type {BabelePackGapSummary[]} */
  const byPack = [];
  /** @type {BabeleGapUnmatchedItem[]} */
  const unmatchedChecklist = [];
  /** @type {Set<string>} */
  const handledCuratedCollections = new Set();
  /** @type {Set<string>} */
  const generatedCollectionsSet = new Set();

  const sortedPacks = [...packs].sort((a, b) => compareCodePoints(a.collection, b.collection));
  const totalPacks = sortedPacks.length + curatedOverridesByCollection.size;

  for (let i = 0; i < sortedPacks.length; i += 1) {
    const pack = sortedPacks[i];
    if (typeof onProgress === "function" && (i === 0 || (i + 1) % 10 === 0 || i + 1 === sortedPacks.length)) {
      onProgress({
        stage: "scan-babele-gaps",
        current: i + 1,
        total: Math.max(1, totalPacks),
        message: pack.collection,
      });
      await yieldTick();
    }

    const protectName = protectAutomationNames && isAutomationProtectedPackage(pack.packageId);
    const existingCol = existingBabeleByCollection.get(pack.collection);
    const curatedCol = curatedOverridesByCollection.get(pack.collection);
    const refCol = referenceBabeleByCollection.get(pack.collection);

    if (curatedCol) {
      handledCuratedCollections.add(pack.collection);
    }

    /** @type {Map<string, BabeleSourceDocument>} */
    const docsByLookupKey = new Map();
    for (const doc of pack.docs) {
      if (doc.name && !docsByLookupKey.has(doc.name)) docsByLookupKey.set(doc.name, doc);
      if (doc.id && !docsByLookupKey.has(doc.id)) docsByLookupKey.set(doc.id, doc);
    }

    /** @type {Record<string, BabeleEntryPayload>} */
    const outEntries = {};

    /** @type {BabelePackGapSummary} */
    const packSummary = {
      collection: pack.collection,
      packageId: pack.packageId,
      docType: pack.docType,
      fromColdFish: Boolean(pack.fromColdFish),
      totalDocs: pack.docs.length,
      nativeZh: 0,
      alreadyTranslated: 0,
      stubsReplaced: 0,
      filledFromCurated: 0,
      filledFromSnapshot: 0,
      filledFromCrossPack: 0,
      filledFromReference: 0,
      protectedNameOnlyDesc: 0,
      ambiguous: 0,
      unmatched: 0,
      emittedEntries: 0,
    };

    // 1. Preserve curated overrides unconditionally first
    if (curatedCol?.entries) {
      for (const [entryKey, rawPayload] of Object.entries(curatedCol.entries)) {
        if (!rawPayload || typeof rawPayload !== "object") continue;
        const matchedDoc = docsByLookupKey.get(entryKey) ?? null;
        const prepared = prepareEmittedEntry(rawPayload, matchedDoc, entryKey, protectName);
        if (!prepared) continue;
        outEntries[entryKey] = prepared;
        packSummary.filledFromCurated += 1;
        stats.filledFromCurated += 1;
        if (protectName) {
          packSummary.protectedNameOnlyDesc += 1;
          stats.protectedNameOnlyDesc += 1;
        }
      }
    }

    // 2. Analyze every document in pack and fill remaining gaps
    for (const doc of pack.docs) {
      stats.scannedDocs += 1;

      if (Object.hasOwn(outEntries, doc.name) || (doc.id && Object.hasOwn(outEntries, doc.id))) {
        continue;
      }

      const existingEntry = existingCol?.entries?.[doc.name] ?? (doc.id ? existingCol?.entries?.[doc.id] : undefined);
      const coverage = classifyBabeleEntryCoverage(doc, existingEntry);

      if (coverage === "native-zh") {
        packSummary.nativeZh += 1;
        stats.nativeZh += 1;
        continue;
      }
      if (coverage === "babele-valid") {
        packSummary.alreadyTranslated += 1;
        stats.alreadyTranslated += 1;
        continue;
      }

      /** @type {BabeleEntryPayload | null} */
      let resolvedEntry = null;
      /** @type {"snapshot-strict" | "reference" | null} */
      let matchKind = null;
      /** @type {string[] | undefined} */
      let ambiguousCandidates;

      // Attempt 1: Active Neptunium 19-entity snapshot
      const snapMatch = matchDocumentToSnapshotIndex(doc, effectiveSnapshotIndex, effectiveAliases);
      if (snapMatch.matched) {
        const shardRecord = await loadShardRecord(
          snapMatch.candidate.prop,
          snapMatch.candidate.key,
          snapMatch.candidate.bucket,
        );
        const rendered = renderEntityRecordToBabeleEntry(
          snapMatch.candidate.prop,
          shardRecord,
          doc,
          { protectName, includeMonsterItems },
        );
        if (rendered) {
          resolvedEntry = rendered;
          matchKind = "snapshot-strict";
        }
      } else if (snapMatch.reason === "ambiguous") {
        ambiguousCandidates = snapMatch.candidates;
      }

      // An exact collection/document reference is source evidence; a bare name in a different pack is not.
      if (!resolvedEntry && refCol?.entries) {
        const refHit = refCol.entries[doc.name] ?? (doc.id ? refCol.entries[doc.id] : undefined);
        if (refHit && typeof refHit === "object" && objHasCjk(refHit)) {
          const prepared = prepareEmittedEntry(refHit, doc, doc.name, protectName);
          if (prepared) {
            resolvedEntry = prepared;
            matchKind = "reference";
          }
        }
      }

      if (resolvedEntry && matchKind) {
        outEntries[doc.name] = resolvedEntry;
        if (coverage === "babele-stub") {
          packSummary.stubsReplaced += 1;
          stats.stubsReplaced += 1;
        }
        if (matchKind === "snapshot-strict") {
          packSummary.filledFromSnapshot += 1;
          stats.filledFromSnapshotStrict += 1;
        } else {
          packSummary.filledFromReference += 1;
          stats.filledFromReference += 1;
        }
        if (protectName) {
          packSummary.protectedNameOnlyDesc += 1;
          stats.protectedNameOnlyDesc += 1;
        }
      } else if (ambiguousCandidates) {
        packSummary.ambiguous += 1;
        stats.ambiguous += 1;
        unmatchedChecklist.push({
          collection: pack.collection,
          packageId: pack.packageId,
          docType: doc.docType,
          subtype: doc.subtype ?? null,
          id: doc.id,
          name: doc.name,
          reason: "ambiguous",
          candidates: ambiguousCandidates,
        });
      } else {
        packSummary.unmatched += 1;
        stats.unmatched += 1;
        unmatchedChecklist.push({
          collection: pack.collection,
          packageId: pack.packageId,
          docType: doc.docType,
          subtype: doc.subtype ?? null,
          id: doc.id,
          name: doc.name,
          reason: "unmatched",
        });
      }
    }

    const emittedKeys = Object.keys(outEntries);
    packSummary.emittedEntries = emittedKeys.length;
    stats.emittedEntries += emittedKeys.length;
    byPack.push(packSummary);

    if (emittedKeys.length > 0) {
      /** @type {BabeleCollectionFile} */
      const payload = {
        ...(curatedCol?.label ? { label: curatedCol.label } : pack.label ? { label: pack.label } : {}),
        ...(curatedCol?.mapping ? { mapping: curatedCol.mapping } : {}),
        ...(curatedCol?.folders ? { folders: curatedCol.folders } : {}),
        entries: outEntries,
      };
      files.set(`${language}/${pack.collection}.json`, `${JSON.stringify(payload)}\n`);
      generatedCollectionsSet.add(pack.collection);
      stats.generatedFiles += 1;
    }
  }

  // 3. Emit preserved curated collections that were not present in mounted `packs`
  if (preserveUnmatchedCurated) {
    const remainingCurated = [...curatedOverridesByCollection.entries()]
      .filter(([col]) => !handledCuratedCollections.has(col))
      .sort(([a], [b]) => compareCodePoints(a, b));

    for (const [collection, curatedCol] of remainingCurated) {
      if (!curatedCol?.entries) continue;
      const pkgId = collection.split(".")[0] ?? "";
      const protectName = protectAutomationNames && isAutomationProtectedPackage(pkgId);
      /** @type {Record<string, BabeleEntryPayload>} */
      const outEntries = {};
      let curatedCount = 0;

      for (const [entryKey, rawPayload] of Object.entries(curatedCol.entries)) {
        if (!rawPayload || typeof rawPayload !== "object") continue;
        const prepared = prepareEmittedEntry(rawPayload, null, entryKey, protectName);
        if (!prepared) continue;
        outEntries[entryKey] = prepared;
        curatedCount += 1;
      }

      if (curatedCount === 0) continue;

      stats.filledFromCurated += curatedCount;
      stats.emittedEntries += curatedCount;
      if (protectName) stats.protectedNameOnlyDesc += curatedCount;

      /** @type {BabeleCollectionFile} */
      const payload = {
        ...(curatedCol.label ? { label: curatedCol.label } : {}),
        ...(curatedCol.mapping ? { mapping: curatedCol.mapping } : {}),
        ...(curatedCol.folders ? { folders: curatedCol.folders } : {}),
        entries: outEntries,
      };
      files.set(`${language}/${collection}.json`, `${JSON.stringify(payload)}\n`);
      generatedCollectionsSet.add(collection);
      stats.generatedFiles += 1;
    }
  }

  // 4. Neutralize stale previously-generated files cleanly when incremental updates skip empty files
  const neutralizedCollections = (previousManifest?.generatedCollections ?? [])
    .filter(col => col && !generatedCollectionsSet.has(col))
    .sort(compareCodePoints);

  for (const staleCol of neutralizedCollections) {
    files.set(`${language}/${staleCol}.json`, '{"entries":{}}\n');
    stats.neutralizedFiles += 1;
  }

  const generatedCollections = [...generatedCollectionsSet].sort(compareCodePoints);
  const curatedCollections = [...curatedOverridesByCollection.keys()].sort(compareCodePoints);

  let totalBytes = 0;
  for (const content of files.values()) {
    totalBytes += UTF8_ENCODER.encode(content).byteLength;
  }

  /** @type {BabelePackManifest} */
  const manifestWithoutSelfSize = {
    schemaVersion: 1,
    generatedAt,
    snapshotId,
    outputPath,
    language,
    protectAutomationNames,
    generatedCollections,
    neutralizedCollections,
    curatedCollections,
    stats: {
      ...stats,
      totalBytes,
    },
  };
  const manifestJson = `${JSON.stringify(manifestWithoutSelfSize, null, 2)}\n`;
  files.set("neptunium-manifest.json", manifestJson);
  manifestWithoutSelfSize.stats.totalBytes = totalBytes + UTF8_ENCODER.encode(manifestJson).byteLength;
  stats.totalBytes = manifestWithoutSelfSize.stats.totalBytes;

  return {
    manifest: manifestWithoutSelfSize,
    files,
    stats: manifestWithoutSelfSize.stats,
    byPack,
    unmatchedChecklist,
  };
}
