// @ts-check

import {
  convertClassRecord,
  convertFeatureRecord,
  convertSubclassRecord,
  extractClassDependencyRefs,
  resolveParentClassIdentifier,
} from "../domain/class-converter.mjs";
import { buildAsciiIdentifier, deterministicFoundryId } from "../domain/conversion-utils.mjs";
import { normalizePreferExternalMode, shouldHandoverOnImport } from "../domain/cpr-medkit.mjs";
import {
  applyAttackOtherActivityPolicy,
  isValidFoundryIconPath,
  repairUpstreamIconPath,
  sanitizeInnateSpellActivities,
} from "../domain/dnd5e/dnd5e-rules.mjs";
import { getEntityDocumentName } from "../domain/entity-index.mjs";
import {
  buildSnapshotCorrespondenceIndex,
  describeSnapshotEntry,
  hasCjk,
  matchFoundryToSnapshotIndex,
  normalizeChineseKey,
  resolveSourceCodes,
} from "../domain/entry-correspondence.mjs";
import { normalizeKeyPart, shardBucket } from "../domain/identity.mjs";
import { convertItemRecord, extractItemAttachedSpellRefs } from "../domain/item-converter.mjs";
import { convertMonsterRecord } from "../domain/monster-converter.mjs";
import { OFFICIAL_SOURCE_CODE_SET } from "../domain/official-sources.mjs";
import {
  convertBackgroundRecord,
  convertRaceRecord,
  extractAdditionalSpellRefs,
  extractFeatGrantRefs,
} from "../domain/origin-converter.mjs";
import { convertSpellRecord } from "../domain/spell-converter.mjs";
import {
  applyGenericSrdReuse,
  applyMonsterSrdPortraitReuse,
  applySrdReuse,
  applyTableSrdReuse,
  isGenericSystemSvgIcon,
  isNonSpecificReuseIcon,
  shouldAdoptReuseIcon,
} from "../domain/srd-reuse.mjs";
import {
  automationSourceForRole,
  normalizeReuseSettings,
  validateHotPackMechanismCandidate,
} from "../domain/source-tier.mjs";
import { convertJournalRecord, convertTableRecord } from "../domain/table-journal-converter.mjs";
import {
  createEntryCatalog,
  lookupThumbPath,
  rewriteVisualDocWithThumbMap,
} from "./entry-catalog.mjs";
import { collectionValues } from "./runtime-utils.mjs";

/** @typedef {import('../../../types/correspondence.d.ts').CorrespondenceBundle} CorrespondenceBundle */
/** @typedef {import('../../../types/correspondence.d.ts').CorrespondenceMatchCandidate} CorrespondenceMatchCandidate */
/** @typedef {import('../../../types/correspondence.d.ts').CorrespondenceTier} CorrespondenceTier */
/** @typedef {import('../../../types/correspondence.d.ts').DeliverySummary} DeliverySummary */
/** @typedef {import('../../../types/correspondence.d.ts').LocalMechanicsReuseMode} LocalMechanicsReuseMode */
/** @typedef {import('../../../types/correspondence.d.ts').ReadonlySourceAliasLookup} ReadonlySourceAliasLookup */
/** @typedef {import('../../../types/correspondence.d.ts').SnapshotCorrespondenceIndex} SnapshotCorrespondenceIndex */
/** @typedef {import('../../../types/correspondence.d.ts').SnapshotDependencyQuery} SnapshotDependencyQuery */
/** @typedef {import('../../../types/correspondence.d.ts').SnapshotEntryDescriptor} SnapshotEntryDescriptor */
/** @typedef {import('../../../types/correspondence.d.ts').VisualProvenance} VisualProvenance */
/** @typedef {import('../../../types/fiveetools.d.ts').EntityType} EntityType */
/** @typedef {import('../../../types/fiveetools.d.ts').RulesEdition} RulesEdition */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eActivity} Dnd5eActivity */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eGenericItemDocumentData} Dnd5eGenericItemDocumentData */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eJournalDocumentData} Dnd5eJournalDocumentData */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eNpcDocumentData} Dnd5eNpcDocumentData */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eRollTableDocumentData} Dnd5eRollTableDocumentData */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eSpellDocumentData} Dnd5eSpellDocumentData */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').ExternalAutomationProbeSummary} ExternalAutomationProbeSummary */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').FoundryActorLike} FoundryActorLike */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').FoundryPackLike} FoundryPackLike */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').GenericEntityDocumentData} GenericEntityDocumentData */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').GenericEntityPreviewResult} GenericEntityPreviewResult */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').GenericItemConversionOptions} GenericItemConversionOptions */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').ImportTargetDescriptor} ImportTargetDescriptor */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').ItemImportOptions} ItemImportOptions */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').MonsterConversionOptions} MonsterConversionOptions */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').MonsterPreviewResult} MonsterPreviewResult */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').MonsterSpellReference} MonsterSpellReference */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').MonsterSpellReferenceName} MonsterSpellReferenceName */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').PreferExternalAutomationMode} PreferExternalAutomationMode */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SnapshotClient} SnapshotClient */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellConversionOptions} SpellConversionOptions */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellDescriptionLanguage} SpellDescriptionLanguage */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellDisplayNameMode} SpellDisplayNameMode */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellPreviewResult} SpellPreviewResult */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SrdSpellLike} SrdSpellLike */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').WorldDocumentSnapshotMatchOptions} WorldDocumentSnapshotMatchOptions */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').WorldDocumentSnapshotMatchResult} WorldDocumentSnapshotMatchResult */
/** @typedef {import('../../../types/snapshot.d.ts').GenericEntityIndexEntry} GenericEntityIndexEntry */
/** @typedef {import('../../../types/snapshot.d.ts').GenericEntityShardRecord} GenericEntityShardRecord */
/** @typedef {import('../../../types/snapshot.d.ts').MonsterIndexEntry} MonsterIndexEntry */
/** @typedef {import('../../../types/snapshot.d.ts').MonsterShardRecord} MonsterShardRecord */
/** @typedef {import('../../../types/snapshot.d.ts').SpellIndexEntry} SpellIndexEntry */
/** @typedef {import('../../../types/snapshot.d.ts').SpellShardRecord} SpellShardRecord */

const SPELL_TAG_RE = /@spell\[([^|\]]+)(?:\|([^\]]+))?\]/gi;

/**
 * Check whether a 5etools source abbreviation or book alias belongs to the official catalog.
 * @param {string | null | undefined} rawSource
 * @returns {boolean}
 */
function isOfficialSourceRef(rawSource) {
  if (!rawSource) return false;
  if (OFFICIAL_SOURCE_CODE_SET.has(normalizeKeyPart(rawSource))) return true;
  const resolved = resolveSourceCodes(rawSource, { allowUnknownDirect: false });
  for (const code of resolved) {
    if (OFFICIAL_SOURCE_CODE_SET.has(code)) return true;
  }
  return false;
}

/**
 * Determine whether a Foundry Document `system.advancement` container (Array, `AdvancementCollection`/`Map`,
 * DataModel with `.toObject()`, or plain object) has at least one advancement entry.
 * @param {unknown} rawAdv
 * @returns {boolean}
 */
function hasNonEmptyAdvancement(rawAdv) {
  if (!rawAdv || typeof rawAdv !== "object") return false;
  if (Array.isArray(rawAdv)) return rawAdv.length > 0;
  const coll = /** @type {{ size?: unknown, toObject?: () => unknown }} */ (rawAdv);
  if (typeof coll.size === "number") return coll.size > 0;
  if (typeof coll.toObject === "function") {
    const plain = coll.toObject();
    if (Array.isArray(plain)) return plain.length > 0;
    if (plain && typeof plain === "object") return Object.keys(plain).length > 0;
  }
  return Object.keys(rawAdv).length > 0;
}

/**
 * Strip any defensive `Compendium.neptunium.*` source pointer so imported documents never persist virtual UUIDs.
 * @param {object} docData
 */
function stripVirtualCompendiumSource(docData) {
  if (!docData || typeof docData !== "object") return;
  const obj = /** @type {{ _stats?: Record<string, unknown> }} */ (docData);
  const src = obj._stats?.compendiumSource;
  if (typeof src === "string" && src.startsWith("Compendium.neptunium.")) {
    delete obj._stats?.compendiumSource;
    if (obj._stats && Object.keys(obj._stats).length === 0) {
      delete obj._stats;
    }
  }
}

/**
 * Extract `@spell[name|source]` references embedded inside `sideData` activities/advancements.
 * @param {unknown} sideData
 * @param {RulesEdition} rulesEdition
 * @returns {Array<{ name: string, source: string, rulesEdition: RulesEdition }>}
 */
function extractSideDataSpellTagRefs(sideData, rulesEdition) {
  if (!sideData || typeof sideData !== "object") return [];
  const text = JSON.stringify(sideData);
  if (!text.includes("@spell[")) return [];
  const defaultSrc = rulesEdition === "2024" ? "XPHB" : "PHB";
  /** @type {Array<{ name: string, source: string, rulesEdition: RulesEdition }>} */
  const out = [];
  /** @type {Set<string>} */
  const seen = new Set();
  SPELL_TAG_RE.lastIndex = 0;
  for (const m of text.matchAll(SPELL_TAG_RE)) {
    const name = (m[1] ?? "").trim();
    const src = (m[2] || defaultSrc).trim();
    if (!name) continue;
    const key = `${name.toLowerCase()}|${src.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ name, source: src, rulesEdition });
  }
  return out;
}

/**
 * Check whether a shard record or caller options explicitly specified a valid Foundry icon override
 * (`sideData.img`, inline `foundryImg`, or `overrides.defaultImg`) that survives `repairUpstreamIconPath` + `isValidFoundryIconPath`.
 * Rejected/external paths discarded by `sanitizeIconPath` return `false` so SRD and installed-pack icons are not blocked.
 * @param {{
 *   sideData?: { img?: unknown } | null,
 *   english?: Record<string, unknown> | null,
 *   chinese?: Record<string, unknown> | null,
 * }} record
 * @param {{ defaultImg?: unknown } | undefined} overrides
 * @returns {boolean}
 */
function hasExplicitIconOverride(record, overrides) {
  if (typeof overrides?.defaultImg === "string" && overrides.defaultImg.trim()) {
    const repairedOverride = repairUpstreamIconPath(overrides.defaultImg.trim());
    if (isValidFoundryIconPath(repairedOverride)) return true;
  }

  const recordCandidates = [
    record.sideData?.img,
    record.english?.foundryImg,
    record.chinese?.foundryImg,
    /** @type {Record<string, unknown> | undefined} */ (record.english?.sideData)?.img,
    /** @type {Record<string, unknown> | undefined} */ (record.chinese?.sideData)?.img,
  ];
  for (const rawCandidate of recordCandidates) {
    if (typeof rawCandidate !== "string" || !rawCandidate.trim()) continue;
    const repaired = repairUpstreamIconPath(rawCandidate.trim());
    if (isValidFoundryIconPath(repaired) && !isNonSpecificReuseIcon(repaired)) {
      return true;
    }
  }
  return false;
}

/**
 * Create an on-demand entity loader, tiered correspondence resolver, M6 dependency materializer, and Foundry Document importer.
 * @param {{
 *   snapshotClient: SnapshotClient,
 *   entryCatalog?: ReturnType<typeof createEntryCatalog>,
 *   getSettings: () => {
 *     activeSnapshotId: string | null,
 *     snapshotStorePath: string,
 *     defaultNameMode: SpellDisplayNameMode,
 *     defaultDescriptionLanguage: SpellDescriptionLanguage,
 *     localMechanicsReuseMode?: LocalMechanicsReuseMode,
 *     reuseLocalVisuals?: boolean,
 *     reuseOfficialSrd?: boolean,
 *     reuseInstalledPackIcons?: boolean,
 *     preferExternalAutomationOnImport?: PreferExternalAutomationMode,
 *   },
 *   getCprMedkitBridge?: () => ({
 *     withSuppressedCreateHook?: <T>(fn: () => Promise<T>, suppressKey?: string | null) => Promise<T>,
 *     applyPreferredExternalAutomation?: (item: unknown, options?: Record<string, unknown>) => Promise<unknown>,
 *     probeExternalAutomations?: (docData: unknown) => Promise<ExternalAutomationProbeSummary | null>,
 *   } | null | undefined),
 *   getPacks?: () => unknown,
 *   getActors?: () => unknown,
 *   getItems?: () => unknown,
 *   getTables?: () => unknown,
 *   getJournals?: () => unknown,
 *   getFolders?: () => unknown,
 *   getUser?: () => { id?: string, isGM?: boolean } | null | undefined,
 *   getTruesightCatalog?: () => unknown,
 *   getColdFishApi?: () => Record<string, unknown> | null | undefined,
 *   fetchThumbMap?: () => Promise<Readonly<Record<string, string>> | null | undefined>,
 *   canCreateWorldItem?: () => boolean,
 *   createItem?: (data: Record<string, unknown>, context?: Record<string, unknown>) => Promise<unknown>,
 *   canCreateWorldActor?: () => boolean,
 *   createActor?: (data: Record<string, unknown>, context?: Record<string, unknown>) => Promise<unknown>,
 *   canCreateWorldTable?: () => boolean,
 *   createTable?: (data: Record<string, unknown>, context?: Record<string, unknown>) => Promise<unknown>,
 *   canCreateWorldJournal?: () => boolean,
 *   createJournal?: (data: Record<string, unknown>, context?: Record<string, unknown>) => Promise<unknown>,
 *   createFolder?: (data: Record<string, unknown>) => Promise<unknown>,
 *   localize?: (key: string, data?: Record<string, unknown>) => string,
 * }} deps
 */
export function createSpellImporter(deps) {
  const {
    snapshotClient,
    getSettings,
    getCprMedkitBridge = () => null,
    getPacks = () => (typeof game !== "undefined" ? game.packs : undefined),
    getActors = () => (typeof game !== "undefined" ? game.actors : undefined),
    getItems = () => (typeof game !== "undefined" ? game.items : undefined),
    getTables = () => (typeof game !== "undefined" ? game.tables : undefined),
    getJournals = () => (typeof game !== "undefined" ? game.journal : undefined),
    getFolders = () => (typeof game !== "undefined" ? game.folders : undefined),
    getUser = () => (typeof game !== "undefined" ? game.user : undefined),
    getTruesightCatalog = () => {
      if (typeof game === "undefined") return null;
      const mod = game.modules?.get?.("truesight");
      if (!mod || mod.active === false) return null;
      return mod.api?.catalog ?? null;
    },
    getColdFishApi = () => {
      if (typeof game === "undefined") return null;
      const mod = game.modules?.get?.("cold-fish");
      if (!mod || mod.active === false) return null;
      return /** @type {Record<string, unknown> | null} */ (mod.api ?? null);
    },
    fetchThumbMap,
    canCreateWorldItem = () => {
      const user = getUser();
      if (user?.isGM) return true;
      return Boolean(
        typeof Item !== "undefined"
        && user
        && Item.canUserCreate?.(/** @type {User.Internal.Implementation} */ (user)),
      );
    },
    createItem = (data, context) => {
      if (typeof Item === "undefined" || typeof Item.create !== "function") {
        throw new Error(localize("NEPTUNIUM.Error.CreateApiUnavailable", { document: "Item" }));
      }
      return Item.create(
        /** @type {Item.CreateData} */ (/** @type {unknown} */ (data)),
        /** @type {Item.Database.CreateDocumentsOperation | undefined} */ (context),
      );
    },
    canCreateWorldActor = () => {
      const user = getUser();
      if (user?.isGM) return true;
      return Boolean(
        typeof Actor !== "undefined"
        && user
        && Actor.canUserCreate?.(/** @type {User.Internal.Implementation} */ (user)),
      );
    },
    createActor = (data, context) => {
      if (typeof Actor === "undefined" || typeof Actor.create !== "function") {
        throw new Error(localize("NEPTUNIUM.Error.CreateApiUnavailable", { document: "Actor" }));
      }
      return Actor.create(
        /** @type {Actor.CreateData} */ (/** @type {unknown} */ (data)),
        /** @type {Actor.Database.CreateDocumentsOperation | undefined} */ (context),
      );
    },
    canCreateWorldTable = () => {
      const user = getUser();
      if (user?.isGM) return true;
      return Boolean(
        typeof RollTable !== "undefined"
        && user
        && RollTable.canUserCreate?.(/** @type {User.Internal.Implementation} */ (user)),
      );
    },
    createTable = (data, context) => {
      if (typeof RollTable === "undefined" || typeof RollTable.create !== "function") {
        throw new Error(localize("NEPTUNIUM.Error.CreateApiUnavailable", { document: "RollTable" }));
      }
      return RollTable.create(
        /** @type {RollTable.CreateData} */ (/** @type {unknown} */ (data)),
        /** @type {RollTable.Database.CreateDocumentsOperation | undefined} */ (context),
      );
    },
    canCreateWorldJournal = () => {
      const user = getUser();
      if (user?.isGM) return true;
      return Boolean(
        typeof JournalEntry !== "undefined"
        && user
        && JournalEntry.canUserCreate?.(/** @type {User.Internal.Implementation} */ (user)),
      );
    },
    createJournal = (data, context) => {
      if (typeof JournalEntry === "undefined" || typeof JournalEntry.create !== "function") {
        throw new Error(localize("NEPTUNIUM.Error.CreateApiUnavailable", { document: "JournalEntry" }));
      }
      return JournalEntry.create(
        /** @type {JournalEntry.CreateData} */ (/** @type {unknown} */ (data)),
        /** @type {JournalEntry.Database.CreateDocumentsOperation | undefined} */ (context),
      );
    },
    createFolder = data => {
      if (typeof Folder === "undefined" || typeof Folder.create !== "function") {
        return Promise.resolve(null);
      }
      return Folder.create(/** @type {Folder.CreateData} */ (/** @type {unknown} */ (data)));
    },
    localize = (key, data) => {
      const i18n = typeof game !== "undefined" ? game.i18n : undefined;
      if (data && typeof i18n?.format === "function") {
        return i18n.format(key, Object.fromEntries(Object.entries(data).map(([k, v]) => [k, String(v)])));
      }
      return i18n?.localize?.(key) ?? key;
    },
  } = deps;

  const entryCatalog = deps.entryCatalog ?? createEntryCatalog({
    snapshotClient,
    getPacks,
    getItems,
    getActors,
    getTables,
    getJournals,
    getTruesightCatalog,
    getColdFishApi,
    ...(fetchThumbMap ? { fetchThumbMap } : {}),
    resolveActiveSnapshotContext: resolveActiveContext,
  });

  /**
   * Resolve effective active snapshot ID (world setting takes precedence; falls back to store registry active ID).
   * @returns {Promise<{ snapshotId: string | null, storePath: string }>}
   */
  async function resolveActiveContext() {
    const settings = getSettings();
    const storePath = settings.snapshotStorePath;
    if (settings.activeSnapshotId) {
      return { snapshotId: settings.activeSnapshotId, storePath };
    }
    const regRes = await snapshotClient.fetchRegistry(storePath);
    if (regRes.ok && regRes.registry?.activeSnapshotId) {
      return { snapshotId: regRes.registry.activeSnapshotId, storePath };
    }
    return { snapshotId: null, storePath };
  }

  /**
   * Apply unified P0–P5 mechanism arbitration, visual derivation from `CorrespondenceBundle`,
   * and optional external automation probing on top of a freshly converted document.
   * @template {object} TDoc
   * @param {{
   *   entityType: EntityType,
   *   documentName: "Item" | "Actor" | "RollTable",
   *   snapshotId: string,
   *   storePath: string,
   *   record: {
   *     identity: { key: string, rulesEdition: RulesEdition, library: "official" | "third-party" | "ours" },
   *   },
   *   snapDesc: SnapshotEntryDescriptor,
   *   sourceAliasMap: ReadonlySourceAliasLookup,
   *   overrideSrd?: boolean,
   *   explicitIcon: boolean,
   *   skipExternalProbe?: boolean,
   *   precomputedBundle?: CorrespondenceBundle | null,
   *   preloadedDocs?: Map<string, SrdSpellLike | null> | null,
   *   document: TDoc,
   *   applyCandidate: (
   *     doc: TDoc,
   *     sourceDoc: SrdSpellLike,
   *     opts: {
   *       matchTier: CorrespondenceTier,
   *       reuseIcon: boolean,
   *       allowMechanics: boolean,
   *       automationSource?: "official-book" | "srd-reuse" | "installed-pack",
   *       sourcePackId?: string | null,
   *       sourcePackLabel?: string | null,
   *     },
   *   ) => {
   *     document: TDoc,
   *     reusedMechanics: boolean,
   *     reusedVisual: boolean,
   *     reusedExtraVisual?: boolean,
   *     srdSourceUuid: string | null,
   *   },
   * }} params
   * @returns {Promise<{
   *   document: TDoc,
   *   srdReused: boolean,
   *   srdSourceUuid: string | null,
   *   correspondence: CorrespondenceBundle,
   *   delivery: DeliverySummary,
   * }>}
   */
  async function applyCorrespondenceDelivery({
    entityType,
    documentName,
    snapshotId,
    storePath,
    record,
    snapDesc,
    sourceAliasMap,
    overrideSrd = false,
    explicitIcon,
    skipExternalProbe = false,
    precomputedBundle = null,
    preloadedDocs = null,
    document,
    applyCandidate,
  }) {
    const reuseSettings = normalizeReuseSettings(getSettings());
    const bundle = precomputedBundle ?? await entryCatalog.resolveSnapshotCorrespondence(snapDesc, {
      entityType,
      documentName,
      rulesEdition: record.identity.rulesEdition,
      snapshotId,
      sourceAliasMap,
      allowOfficialMechanics: reuseSettings.allowOfficialMechanics,
      allowHotPackMechanics: reuseSettings.allowHotPackMechanics,
      reuseLocalVisuals: reuseSettings.reuseLocalVisuals,
      includeColdVault: true,
    });

    const hasExplicitPeer = bundle.explicitPeerUuids.length > 0;
    const allowOfficialForEntry = reuseSettings.allowOfficialMechanics
      && (record.identity.library === "official" || hasExplicitPeer);

    let currentDoc = document;
    let reusedMechanics = false;
    let reusedAnyExtraVisual = false;
    let srdSourceUuid = /** @type {string | null} */ (null);
    /** @type {CorrespondenceMatchCandidate | null} */
    let winningMechanicsCand = null;
    /** @type {Set<string>} */
    const appliedVisualUuids = new Set();

    const docImgStr = (/** @type {unknown} */ (currentDoc)) && typeof (/** @type {{ img?: unknown }} */ (currentDoc)).img === "string"
      ? String((/** @type {{ img?: unknown }} */ (currentDoc)).img)
      : "";
    /** @type {VisualProvenance} */
    let visualSource = { kind: explicitIcon ? "explicit" : "builtin", img: docImgStr };
    let visualObtained = explicitIcon;

    const loadCandidateDoc = async (/** @type {CorrespondenceMatchCandidate} */ cand, /** @type {boolean} */ fullDocReq) => {
      if (preloadedDocs?.has(cand.uuid)) {
        const preloaded = preloadedDocs.get(cand.uuid) ?? null;
        if (preloaded) return preloaded;
      }
      return entryCatalog.loadCandidateDocument(cand, { fullDocumentRequired: fullDocReq });
    };

    const loadHotDocWithOptionalThumb = async (/** @type {CorrespondenceMatchCandidate} */ cand, /** @type {boolean} */ fullDocReq) => {
      const rawDoc = await loadCandidateDoc(cand, fullDocReq);
      if (!rawDoc) return { doc: null, thumbRewritten: false };
      if (!reuseSettings.reuseLocalVisuals || explicitIcon) {
        return { doc: rawDoc, thumbRewritten: false };
      }
      const thumbMap = await entryCatalog.getThumbLookupMap();
      const rewritten = rewriteVisualDocWithThumbMap(rawDoc, thumbMap);
      const changed = rewritten !== rawDoc
        && (rewritten.img !== rawDoc.img || rewritten.prototypeToken?.texture?.src !== rawDoc.prototypeToken?.texture?.src);
      return { doc: rewritten, thumbRewritten: changed };
    };

    // 1. Mechanism resolution (Item: P0 recipe -> P2 official book/SRD -> P3 5.3 hot-pack -> P4/P5;
    //    Actor: stats/activities preserved, same-edition official match borrows portrait/token/embedded item icons + UUID;
    //    RollTable: visual + optional UUID reuse)
    if (documentName === "Item" && !overrideSrd) {
      if (allowOfficialForEntry && bundle.officialMatch?.canReuseMechanics) {
        const offCand = bundle.officialMatch;
        const offDoc = await loadCandidateDoc(offCand, true);
        if (offDoc) {
          appliedVisualUuids.add(offCand.uuid);
          const applied = applyCandidate(currentDoc, offDoc, {
            matchTier: offCand.tier,
            reuseIcon: reuseSettings.reuseLocalVisuals && !explicitIcon,
            allowMechanics: true,
            automationSource: automationSourceForRole(offCand.role),
            sourcePackId: offCand.packId,
            sourcePackLabel: offCand.packLabel,
          });
          currentDoc = applied.document;
          reusedMechanics = applied.reusedMechanics;
          if (reusedMechanics) {
            winningMechanicsCand = offCand;
            srdSourceUuid = applied.srdSourceUuid;
          }
          const nextImg = String((/** @type {{ img?: unknown }} */ (currentDoc)).img ?? "");
          if (applied.reusedVisual && !isGenericSystemSvgIcon(nextImg)) {
            visualObtained = true;
            visualSource = {
              kind: offCand.role,
              packId: offCand.packId,
              packLabel: offCand.packLabel,
              tier: offCand.tier,
              img: nextImg,
            };
          }
        }
      }

      const hotCand = bundle.hotPackMatch;
      const allowThisHotCand = Boolean(
        hotCand?.canReuseMechanics
        && (reuseSettings.allowHotPackMechanics || (allowOfficialForEntry && hotCand.tier === "explicit")),
      );
      if (!reusedMechanics && allowThisHotCand && hotCand) {
        const rawHotDoc = await loadCandidateDoc(hotCand, true);
        if (rawHotDoc) {
          const check = validateHotPackMechanismCandidate({
            candidateDoc: /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (rawHotDoc)),
            convertedDoc: /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (currentDoc)),
            entityType,
            matchTier: hotCand.tier,
            candidateEdition: hotCand.rulesEdition,
            snapshotEdition: record.identity.rulesEdition,
            snapshotLibrary: record.identity.library,
            hasExplicitPeer,
          });
          if (!check.eligible) {
            bundle.hotPackRejectedReason = check.reason;
          } else {
            appliedVisualUuids.add(hotCand.uuid);
            let docForApply = rawHotDoc;
            let thumbRewritten = false;
            if (reuseSettings.reuseLocalVisuals && !explicitIcon && typeof rawHotDoc.img === "string" && !isGenericSystemSvgIcon(rawHotDoc.img)) {
              const thumbMap = await entryCatalog.getThumbLookupMap();
              const rewrittenImg = lookupThumbPath(rawHotDoc.img, thumbMap);
              if (rewrittenImg && rewrittenImg !== rawHotDoc.img) {
                docForApply = { ...rawHotDoc, img: rewrittenImg };
                thumbRewritten = true;
              }
            }
            const applied = applyCandidate(currentDoc, docForApply, {
              matchTier: hotCand.tier,
              reuseIcon: reuseSettings.reuseLocalVisuals && !explicitIcon,
              allowMechanics: true,
              automationSource: "installed-pack",
              sourcePackId: hotCand.packId,
              sourcePackLabel: hotCand.packLabel,
            });
            currentDoc = applied.document;
            reusedMechanics = applied.reusedMechanics;
            if (reusedMechanics) {
              winningMechanicsCand = hotCand;
              srdSourceUuid = applied.srdSourceUuid;
            }
            const nextImg = String((/** @type {{ img?: unknown }} */ (currentDoc)).img ?? "");
            if (applied.reusedVisual && !isGenericSystemSvgIcon(nextImg)) {
              visualObtained = true;
              visualSource = {
                kind: thumbRewritten ? "thumb-map" : "hot-pack",
                packId: hotCand.packId,
                packLabel: hotCand.packLabel,
                tier: hotCand.tier,
                img: nextImg,
              };
            }
          }
        }
      }
    } else if (documentName === "RollTable" && allowOfficialForEntry && bundle.officialMatch?.canReuseMechanics) {
      const offCand = bundle.officialMatch;
      const offDoc = await loadCandidateDoc(offCand, false);
      if (offDoc) {
        appliedVisualUuids.add(offCand.uuid);
        const applied = applyCandidate(currentDoc, offDoc, {
          matchTier: offCand.tier,
          reuseIcon: reuseSettings.reuseLocalVisuals && !explicitIcon,
          allowMechanics: false,
        });
        currentDoc = applied.document;
        if (applied.srdSourceUuid) srdSourceUuid = applied.srdSourceUuid;
        const nextImg = String((/** @type {{ img?: unknown }} */ (currentDoc)).img ?? "");
        if (applied.reusedVisual && !isGenericSystemSvgIcon(nextImg)) {
          visualObtained = true;
          reusedAnyExtraVisual = true;
          visualSource = {
            kind: offCand.role,
            packId: offCand.packId,
            packLabel: offCand.packLabel,
            tier: offCand.tier,
            img: nextImg,
          };
        }
      }
    } else if (documentName === "Actor" && reuseSettings.reuseLocalVisuals && bundle.officialMatch) {
      const offCand = bundle.officialMatch;
      const offDoc = await loadCandidateDoc(offCand, true);
      if (offDoc) {
        appliedVisualUuids.add(offCand.uuid);
        const matchTier = allowOfficialForEntry ? offCand.tier : "visual-sibling";
        const applied = applyCandidate(currentDoc, offDoc, {
          matchTier,
          reuseIcon: !explicitIcon,
          allowMechanics: false,
        });
        currentDoc = applied.document;
        if (allowOfficialForEntry && applied.srdSourceUuid) {
          srdSourceUuid = applied.srdSourceUuid;
        }
        if (applied.reusedExtraVisual) reusedAnyExtraVisual = true;
        const nextImg = String((/** @type {{ img?: unknown }} */ (currentDoc)).img ?? "");
        if (applied.reusedVisual && !isGenericSystemSvgIcon(nextImg)) {
          visualObtained = true;
          reusedAnyExtraVisual = true;
          visualSource = {
            kind: offCand.role,
            packId: offCand.packId,
            packLabel: offCand.packLabel,
            tier: offCand.tier,
            img: nextImg,
          };
        }
      }
    }

    // 2. Visual fallback derivation (preserving Monochrome SVG Upgrade & Monster token/item enrichment)
    if (reuseSettings.reuseLocalVisuals && (!visualObtained || (documentName === "Actor" && !explicitIcon && !visualObtained))) {
      const visualFullReq = documentName === "Actor";
      /** @type {Array<CorrespondenceMatchCandidate>} */
      const visualQueue = [];
      if (bundle.officialVisualMatch && !appliedVisualUuids.has(bundle.officialVisualMatch.uuid)) {
        visualQueue.push(bundle.officialVisualMatch);
      }
      if (documentName === "Actor" && bundle.hotPackMatch && !appliedVisualUuids.has(bundle.hotPackMatch.uuid)) {
        visualQueue.push(bundle.hotPackMatch);
      }
      if (bundle.hotPackVisualMatch) {
        visualQueue.push(bundle.hotPackVisualMatch);
      }

      /** @type {Set<string>} */
      const triedVisualUuids = new Set(appliedVisualUuids);
      for (const visCand of visualQueue) {
        if (visualObtained) break;
        if (triedVisualUuids.has(visCand.uuid)) continue;
        triedVisualUuids.add(visCand.uuid);

        let visDoc = null;
        let thumbRewritten = false;
        if (visCand.role === "hot-pack") {
          const hotLoaded = await loadHotDocWithOptionalThumb(visCand, visualFullReq);
          visDoc = hotLoaded.doc;
          thumbRewritten = hotLoaded.thumbRewritten;
        } else {
          visDoc = await loadCandidateDoc(visCand, visualFullReq);
        }
        if (!visDoc) continue;

        const applied = applyCandidate(currentDoc, visDoc, {
          matchTier: "visual-sibling",
          reuseIcon: !explicitIcon,
          allowMechanics: false,
        });
        currentDoc = applied.document;
        if (applied.reusedExtraVisual) reusedAnyExtraVisual = true;
        const nextImg = String((/** @type {{ img?: unknown }} */ (currentDoc)).img ?? "");
        if (applied.reusedVisual && !isGenericSystemSvgIcon(nextImg)) {
          visualObtained = true;
          reusedAnyExtraVisual = true;
          visualSource = {
            kind: visCand.role === "hot-pack" ? (thumbRewritten ? "thumb-map" : "hot-pack") : visCand.role,
            packId: visCand.packId,
            packLabel: visCand.packLabel,
            tier: visCand.tier,
            img: nextImg,
          };
        }
      }

      if (!visualObtained && bundle.coldVaultMatch?.img && !explicitIcon) {
        const thumbMap = await entryCatalog.getThumbLookupMap();
        const rewrittenColdImg = lookupThumbPath(bundle.coldVaultMatch.img, thumbMap);
        if (rewrittenColdImg && shouldAdoptReuseIcon(rewrittenColdImg, (/** @type {{ img?: unknown }} */ (currentDoc)).img)) {
          const applied = applyCandidate(
            currentDoc,
            {
              _id: "cold-vault-visual",
              uuid: bundle.coldVaultMatch.uuid,
              name: bundle.coldVaultMatch.originalName || bundle.coldVaultMatch.name,
              img: rewrittenColdImg,
            },
            {
              matchTier: "visual-sibling",
              reuseIcon: true,
              allowMechanics: false,
            },
          );
          currentDoc = applied.document;
          const nextImg = String((/** @type {{ img?: unknown }} */ (currentDoc)).img ?? "");
          if (applied.reusedVisual && !isGenericSystemSvgIcon(nextImg)) {
            visualObtained = true;
            reusedAnyExtraVisual = true;
            visualSource = {
              kind: "cold-vault",
              packId: bundle.coldVaultMatch.collection,
              packLabel: bundle.coldVaultMatch.packLabel,
              tier: bundle.coldVaultMatch.tier,
              img: nextImg,
            };
          }
        }
      }
    }

    // 3. Optional external heavy automation probe (P1) on Item documents
    const bridge = getCprMedkitBridge?.() ?? null;
    if (documentName === "Item" && !skipExternalProbe && typeof bridge?.probeExternalAutomations === "function") {
      bundle.externalAutomation = await bridge.probeExternalAutomations(currentDoc).catch(() => null);
    }

    const finalNp = (/** @type {{ flags: { neptunium: import('../../../types/foundry-dnd5e.d.ts').NeptuniumFlags } }} */ (
      /** @type {unknown} */ (currentDoc)
    )).flags.neptunium;

    /** @type {DeliverySummary} */
    const delivery = {
      mechanicsSource: finalNp.automationSource,
      mechanicsPackId: finalNp.sourcePackId ?? (winningMechanicsCand?.packId ?? null),
      mechanicsPackLabel: finalNp.sourcePackLabel ?? (winningMechanicsCand?.packLabel ?? null),
      mechanicsUuid: srdSourceUuid ?? null,
      recipeId: finalNp.recipeId ?? null,
      recipeOrigin: finalNp.recipeOrigin ?? null,
      visualSource,
      externalAutomation: bundle.externalAutomation ?? null,
      coldVaultMatch: bundle.coldVaultMatch ?? null,
      existingWorldUuid: bundle.existingWorldUuid ?? null,
      hotPackRejectedReason: bundle.hotPackRejectedReason ?? null,
    };

    const srdReused = documentName === "Item"
      ? (reusedMechanics || Boolean(srdSourceUuid && reusedAnyExtraVisual))
      : Boolean(srdSourceUuid && (visualObtained || reusedAnyExtraVisual));

    return {
      document: currentDoc,
      srdReused,
      srdSourceUuid,
      correspondence: bundle,
      delivery,
    };
  }

  /**
   * Resolve a referenced spell in `spellIndex` via `buildSnapshotCorrespondenceIndex` + `matchFoundryToSnapshotIndex`
   * (with CJK fallback when a `zh-only` spell is referenced by Chinese name).
   * @param {{ englishName: string, source?: string | null }} ref
   * @param {SnapshotCorrespondenceIndex} spellPool
   * @param {RulesEdition} edition
   * @param {ReadonlySourceAliasLookup} sourceAliasMap
   * @returns {SpellIndexEntry | null}
   */
  function matchSpellRefInSnapshotPool(ref, spellPool, edition, sourceAliasMap) {
    const rawName = (ref.englishName ?? "").trim();
    if (!rawName) return null;

    if (!hasCjk(rawName)) {
      const effectiveSource = ref.source?.trim()
        || (edition === "2024" ? "XPHB" : edition === "2014" ? "PHB" : undefined);
      const res = matchFoundryToSnapshotIndex(
        {
          docType: "Item",
          subtype: "spell",
          name: rawName,
          ...(effectiveSource ? { sourceBook: effectiveSource } : {}),
          ...(edition === "2014" || edition === "2024" ? { rulesEdition: edition } : {}),
        },
        spellPool,
        { allowVisualSibling: false, sourceAliasMap },
      );
      if (res.matched) {
        return /** @type {SpellIndexEntry} */ (res.candidate.raw);
      }
      if (res.reason === "ambiguous" && res.candidates.length > 0) {
        const sameEdOfficial = (edition === "2014" || edition === "2024")
          ? res.candidates.find(c => c.rulesEdition === edition && c.library === "official")
          : null;
        const chosen = sameEdOfficial
          ?? ((edition === "2014" || edition === "2024") ? res.candidates.find(c => c.rulesEdition === edition) : null)
          ?? res.candidates.find(c => c.library === "official")
          ?? res.candidates[0];
        return chosen ? /** @type {SpellIndexEntry} */ (chosen.raw) : null;
      }
      if (edition !== "unknown") {
        // Fallback when parent monster/entity edition differs from a non-reprinted official spell (e.g. XGE spell on 2024 brew)
        const crossRes = matchFoundryToSnapshotIndex(
          {
            docType: "Item",
            subtype: "spell",
            name: rawName,
            ...(ref.source?.trim() ? { sourceBook: ref.source.trim() } : {}),
          },
          spellPool,
          { allowVisualSibling: true, sourceAliasMap },
        );
        if (crossRes.matched) {
          return /** @type {SpellIndexEntry} */ (crossRes.candidate.raw);
        }
      }
    }

    const zhNorm = normalizeChineseKey(rawName);
    if (!zhNorm) return null;
    const zhHits = spellPool.entries.filter(c => c.chineseNameNorm === zhNorm);
    if (zhHits.length === 0) return null;
    if (ref.source) {
      const reqCodes = resolveSourceCodes(ref.source, { sourceAliasMap, allowUnknownDirect: true });
      const exactSrc = zhHits.find(c => [...reqCodes].some(code => c.sourceCodes.has(code)));
      if (exactSrc) return /** @type {SpellIndexEntry} */ (exactSrc.raw);
    }
    if (edition === "2014" || edition === "2024") {
      const sameEd = zhHits.find(c => c.rulesEdition === edition);
      if (sameEd) return /** @type {SpellIndexEntry} */ (sameEd.raw);
    }
    return /** @type {SpellIndexEntry} */ (zhHits[0].raw);
  }

  /**
   * Resolve a referenced `classFeature`, `subclassFeature`, or `feat` in `featurePool` via `entry-correspondence.mjs`
   * (with CJK fallback for `zh-only` homebrew features).
   * @param {{
   *   prop: "classFeature" | "subclassFeature" | "feat",
   *   name: string,
   *   source?: string | null,
   *   className?: string,
   *   subclassShortName?: string,
   *   level?: number,
   *   rulesEdition: RulesEdition,
   * }} ref
   * @param {SnapshotCorrespondenceIndex} featurePool
   * @param {ReadonlySourceAliasLookup} sourceAliasMap
   * @returns {GenericEntityIndexEntry | null}
   */
  function matchFeatureRefInSnapshotPool(ref, featurePool, sourceAliasMap) {
    const rawName = (ref.name ?? "").trim();
    if (!rawName) return null;

    const queryDesc = describeSnapshotEntry(
      {
        prop: ref.prop,
        name: rawName,
        source: ref.source ?? null,
        rulesEdition: ref.rulesEdition,
        className: ref.className ?? null,
        subclassShortName: ref.subclassShortName ?? null,
        level: ref.level ?? null,
      },
      { sourceAliasMap },
    );

    if (!hasCjk(rawName)) {
      const res = matchFoundryToSnapshotIndex(
        {
          docType: "Item",
          subtype: "feat",
          ...(ref.prop !== "feat" ? { featSubType: "class" } : {}),
          name: rawName,
          ...(ref.source ? { sourceBook: ref.source } : {}),
          ...(ref.rulesEdition !== "unknown" ? { rulesEdition: ref.rulesEdition } : {}),
          system: {
            ...(queryDesc.ownerContext.classIdentifier ? { classIdentifier: queryDesc.ownerContext.classIdentifier } : {}),
            ...(typeof ref.level === "number" ? { prerequisites: { level: ref.level } } : {}),
            ...(ref.subclassShortName ? { requirements: `(${ref.subclassShortName})` } : {}),
          },
        },
        featurePool,
        { allowVisualSibling: false, sourceAliasMap },
      );
      if (res.matched) {
        return /** @type {GenericEntityIndexEntry} */ (res.candidate.raw);
      }
      if (res.reason === "ambiguous" && res.candidates.length > 0) {
        const sameEd = ref.rulesEdition === "2014" || ref.rulesEdition === "2024"
          ? res.candidates.find(c => c.rulesEdition === ref.rulesEdition)
          : null;
        return /** @type {GenericEntityIndexEntry} */ ((sameEd ?? res.candidates[0]).raw);
      }
    }

    const zhNorm = queryDesc.chineseNameNorm || normalizeChineseKey(rawName);
    if (!zhNorm) return null;
    let candidates = featurePool.entries.filter(c => c.prop === ref.prop && c.chineseNameNorm === zhNorm);
    if (candidates.length === 0) return null;
    if (typeof ref.level === "number") {
      const lvMatches = candidates.filter(c => c.ownerContext.level === ref.level);
      if (lvMatches.length > 0) candidates = lvMatches;
    }
    if (queryDesc.ownerContext.classIdentifier) {
      const clsMatches = candidates.filter(c => c.ownerContext.classIdentifier === queryDesc.ownerContext.classIdentifier);
      if (clsMatches.length > 0) candidates = clsMatches;
    }
    if (queryDesc.ownerContext.subclassShortName) {
      const subMatches = candidates.filter(c => c.ownerContext.subclassShortName === queryDesc.ownerContext.subclassShortName);
      if (subMatches.length > 0) candidates = subMatches;
    }
    if (queryDesc.sourceCodes.size > 0) {
      const exactSrc = candidates.find(c => [...queryDesc.sourceCodes].some(code => c.sourceCodes.has(code)));
      if (exactSrc) return /** @type {GenericEntityIndexEntry} */ (exactSrc.raw);
    }
    if (ref.rulesEdition === "2014" || ref.rulesEdition === "2024") {
      const sameEd = candidates.find(c => c.rulesEdition === ref.rulesEdition);
      if (sameEd) return /** @type {GenericEntityIndexEntry} */ (sameEd.raw);
    }
    return /** @type {GenericEntityIndexEntry} */ (candidates[0].raw);
  }

  /**
   * Inspect lightweight manifest & index-level recipe metadata for `recipes-only` short-circuiting without loading shards.
   * @param {{ prop?: EntityType | null, key?: string | null, snapshotId?: string | null }} [options]
   * @returns {Promise<{
   *   indexTracksRecipes: boolean,
   *   snapshotHasAnyRecipes: boolean,
   *   indexEntry: SpellIndexEntry | MonsterIndexEntry | GenericEntityIndexEntry | null,
   * }>}
   */
  async function inspectSnapshotRecipeHint(options = {}) {
    const ctx = await resolveActiveContext();
    const targetSnapshotId = typeof options?.snapshotId === "string" && options.snapshotId.trim()
      ? options.snapshotId.trim()
      : ctx.snapshotId;
    if (!targetSnapshotId) {
      return { indexTracksRecipes: false, snapshotHasAnyRecipes: false, indexEntry: null };
    }

    /** @type {import('../../../types/snapshot.d.ts').SnapshotManifest | null} */
    let manifest = null;
    if (typeof snapshotClient.fetchManifest === "function") {
      try {
        manifest = await snapshotClient.fetchManifest(ctx.storePath, targetSnapshotId);
      } catch {
        manifest = null;
      }
    }

    const recipeCount = manifest?.recipeIndexCount;
    const indexTracksRecipes = typeof recipeCount === "number" && Number.isFinite(recipeCount);
    const snapshotHasAnyRecipes = indexTracksRecipes ? recipeCount > 0 : true;

    let indexEntry = null;
    if (options?.prop && options?.key) {
      const byKey = await entryCatalog.getSnapshotIndexLookup(ctx.storePath, targetSnapshotId, options.prop);
      indexEntry = byKey.get(options.key) ?? null;
    }

    return {
      indexTracksRecipes,
      snapshotHasAnyRecipes,
      indexEntry,
    };
  }

  /**
   * Resolve shard bucket for `key`, respecting adaptive `manifest.shardBucketsByType` when `indexEntry.bucket` is absent.
   * @param {EntityType} entityType
   * @param {string} storePath
   * @param {string} snapshotId
   * @param {string} key
   * @param {string | null | undefined} explicitBucket
   * @returns {Promise<string>}
   */
  async function resolveEntityBucket(entityType, storePath, snapshotId, key, explicitBucket) {
    if (explicitBucket) return explicitBucket;
    if (typeof snapshotClient.fetchManifest === "function") {
      const manifest = await snapshotClient.fetchManifest(storePath, snapshotId);
      const bucketCount = manifest?.shardBucketsByType?.[entityType] ?? 256;
      return shardBucket(key, bucketCount);
    }
    return shardBucket(key);
  }

  /**
   * Shared shard record loader for `spell`, `monster`, and generic entity records.
   * @param {EntityType} entityType
   * @param {string} key
   * @param {{ bucket?: string } | null} [indexEntry]
   * @param {{ snapshotId?: string | null }} [options]
   * @returns {Promise<{ record: SpellShardRecord | MonsterShardRecord | GenericEntityShardRecord, snapshotId: string }>}
   */
  async function loadRecordByProp(entityType, key, indexEntry = null, options = {}) {
    const ctx = await resolveActiveContext();
    const snapshotId = typeof options?.snapshotId === "string" && options.snapshotId.trim()
      ? options.snapshotId.trim()
      : ctx.snapshotId;
    if (!snapshotId) {
      throw new Error(localize("NEPTUNIUM.Error.NoActiveSnapshot"));
    }
    if (entityType !== "spell" && entityType !== "monster" && typeof snapshotClient.fetchEntityRecord !== "function") {
      throw new Error(localize("NEPTUNIUM.Error.EntityShardsUnsupported"));
    }
    const bucket = await resolveEntityBucket(entityType, ctx.storePath, snapshotId, key, indexEntry?.bucket);
    const record = entityType === "spell"
      ? await snapshotClient.fetchSpellRecord(ctx.storePath, snapshotId, key, bucket)
      : entityType === "monster"
        ? await snapshotClient.fetchMonsterRecord(ctx.storePath, snapshotId, key, bucket)
        : await snapshotClient.fetchEntityRecord?.(ctx.storePath, snapshotId, entityType, key, bucket);
    if (!record) {
      throw new Error(localize("NEPTUNIUM.Error.RecordNotFound", { key, snapshotId, bucket }));
    }
    return { record, snapshotId };
  }

  /**
   * Load the shard record for `key` from the target or active snapshot on demand.
   * @param {string} key
   * @param {SpellIndexEntry | null} [indexEntry]
   * @param {{ snapshotId?: string | null }} [options]
   * @returns {Promise<{ record: SpellShardRecord, snapshotId: string }>}
   */
  async function loadRecordForKey(key, indexEntry = null, options = {}) {
    return /** @type {Promise<{ record: SpellShardRecord, snapshotId: string }>} */ (
      loadRecordByProp("spell", key, indexEntry, options)
    );
  }

  /**
   * Convert a shard record and enrich mechanics/icons across Two-Stage Official Reuse + optional Installed Pack Visual Fallback.
   * @param {SpellShardRecord} record
   * @param {Partial<SpellConversionOptions>} [overrides]
   * @returns {Promise<SpellPreviewResult>}
   */
  async function prepareSpellDocument(record, overrides = {}) {
    const settings = getSettings();
    const ctx = await resolveActiveContext();
    const snapshotId = overrides.snapshotId ?? ctx.snapshotId;
    if (!snapshotId) {
      throw new Error(localize("NEPTUNIUM.Error.NoActiveSnapshot"));
    }

    const nameMode = overrides.nameMode ?? settings.defaultNameMode;
    const converted = convertSpellRecord(record, {
      snapshotId,
      nameMode,
      descriptionLanguage: overrides.descriptionLanguage ?? settings.defaultDescriptionLanguage,
      defaultImg: overrides.defaultImg,
      extraRecipes: overrides.extraRecipes,
      useUpstreamSpellSideData: overrides.useUpstreamSpellSideData,
    });

    const sourceAliasMap = await entryCatalog.getSnapshotSourceAliasMap(ctx.storePath, snapshotId);
    const snapDesc = describeSnapshotEntry(record, { sourceAliasMap });
    const explicitIcon = hasExplicitIconOverride(record, overrides);

    const deliveryRes = await applyCorrespondenceDelivery({
      entityType: "spell",
      documentName: "Item",
      snapshotId,
      storePath: ctx.storePath,
      record,
      snapDesc,
      sourceAliasMap,
      overrideSrd: Boolean(converted.overrideSrd),
      explicitIcon,
      skipExternalProbe: Boolean(overrides.skipExternalProbe),
      document: converted.document,
      applyCandidate: (doc, srdDoc, opts) => {
        const skipUpstreamSpellSideData = record.identity.library !== "ours" && !overrides.useUpstreamSpellSideData;
        const reused = applySrdReuse(doc, srdDoc, {
          matchTier: opts.matchTier,
          reuseIcon: opts.reuseIcon,
          ignoreSrdActivities: Boolean(!opts.allowMechanics || converted.overrideSrd || (!skipUpstreamSpellSideData && record.sideData?.ignoreSrdActivities)),
          ignoreSrdEffects: Boolean(!opts.allowMechanics || converted.overrideSrd || (!skipUpstreamSpellSideData && record.sideData?.ignoreSrdEffects)),
          automationSource: opts.automationSource,
          sourcePackId: opts.sourcePackId,
          sourcePackLabel: opts.sourcePackLabel,
          nameMode,
        });
        if (reused.reusedActivities) {
          applyAttackOtherActivityPolicy(reused.document.system.activities);
        }
        return {
          document: reused.document,
          reusedMechanics: reused.reusedActivities,
          reusedVisual: reused.reusedIcon,
          srdSourceUuid: reused.srdSourceUuid,
        };
      },
    });

    return {
      document: deliveryRes.document,
      warnings: converted.warnings,
      degraded: converted.degraded,
      srdReused: deliveryRes.srdReused,
      srdSourceUuid: deliveryRes.srdSourceUuid,
      correspondence: deliveryRes.correspondence,
      delivery: deliveryRes.delivery,
      externalAutomation: deliveryRes.correspondence.externalAutomation ?? null,
    };
  }

  /**
   * Enumerate unlocked GM compendium pack targets for a given Foundry `documentName`.
   * @param {"Item" | "Actor" | "RollTable" | "JournalEntry"} documentName
   * @returns {ImportTargetDescriptor[]}
   */
  function listUnlockedPackTargets(documentName) {
    if (!getUser()?.isGM) return [];
    const packs = /** @type {FoundryPackLike[]} */ (collectionValues(getPacks()));
    return packs
      .filter(pack => pack?.collection && pack.documentName === documentName && !pack.locked)
      .sort((a, b) => String(a.metadata?.label ?? a.title ?? a.collection)
        .localeCompare(String(b.metadata?.label ?? b.title ?? b.collection)))
      .map(pack => {
        const packLabel = pack.metadata?.label ?? pack.title ?? pack.collection;
        return {
          id: `pack:${pack.collection}`,
          kind: "pack",
          packId: pack.collection,
          label: `${localize("NEPTUNIUM.Target.PackPrefix")}: ${packLabel}`,
        };
      });
  }

  /**
   * Enumerate available Item import destinations (`world`, owned Actors, unlocked GM Item packs).
   * @returns {ImportTargetDescriptor[]}
   */
  function listImportTargets() {
    /** @type {ImportTargetDescriptor[]} */
    const targets = [];

    if (canCreateWorldItem()) {
      targets.push({
        id: "world",
        kind: "world",
        label: localize("NEPTUNIUM.Target.WorldItems"),
      });
    }

    const actors = /** @type {FoundryActorLike[]} */ (collectionValues(getActors()));
    const sortedActors = [...actors]
      .filter(actor => actor?.id && actor.isOwner)
      .sort((a, b) => String(a.name ?? "").localeCompare(String(b.name ?? "")));
    for (const actor of sortedActors) {
      targets.push({
        id: `actor:${actor.id}`,
        kind: "actor",
        documentId: actor.id,
        label: `${localize("NEPTUNIUM.Target.ActorPrefix")}: ${actor.name}`,
      });
    }

    targets.push(...listUnlockedPackTargets("Item"));
    return targets;
  }

  /**
   * Wrap DB creation calls cleanly when `cprMedkitBridge` is active to suppress duplicate `createItem` hooks.
   * @template T
   * @param {() => Promise<T>} fn
   * @param {string | null} [suppressKey]
   * @returns {Promise<T>}
   */
  function runWithCreateSuppression(fn, suppressKey = null) {
    const bridge = getCprMedkitBridge?.();
    if (bridge && typeof bridge.withSuppressedCreateHook === "function") {
      return bridge.withSuppressedCreateHook(fn, suppressKey);
    }
    return fn();
  }

  /**
   * Materialize converted Item document data into a World Item, owned Actor, or unlocked Compendium.
   * @param {Dnd5eSpellDocumentData | Dnd5eGenericItemDocumentData} documentData
   * @param {string} [targetId]
   * @param {ItemImportOptions} [importOptions]
   * @returns {Promise<unknown>}
   */
  async function importSpellData(documentData, targetId = "world", importOptions = {}) {
    const payload = /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (structuredClone(documentData)));
    stripVirtualCompendiumSource(payload);
    const bridge = getCprMedkitBridge?.() ?? null;
    const payloadNp = payload.flags && typeof payload.flags === "object"
      ? (/** @type {Record<string, unknown>} */ (payload.flags)).neptunium
      : null;
    const suppressKey = payloadNp && typeof payloadNp === "object" && typeof (/** @type {Record<string, unknown>} */ (payloadNp)).key === "string"
      ? String((/** @type {Record<string, unknown>} */ (payloadNp)).key)
      : null;

    if (!targetId || targetId === "world") {
      if (!canCreateWorldItem()) {
        throw new Error(localize("NEPTUNIUM.Error.CreatePermission", { documents: localize("DOCUMENT.Items") }));
      }
      const created = await runWithCreateSuppression(() =>
        createItem(payload, { keepEmbeddedIds: true, neptuniumSkipExternalHandover: true }),
      suppressKey);
      if (bridge && typeof bridge.applyPreferredExternalAutomation === "function" && created) {
        await bridge.applyPreferredExternalAutomation(created, {
          targetKind: "world",
          preferExternalAutomation: importOptions?.preferExternalAutomation,
        });
      }
      return created;
    }

    if (targetId.startsWith("actor:")) {
      const actorId = targetId.slice("actor:".length);
      const actors = /** @type {FoundryActorLike[]} */ (collectionValues(getActors()));
      const actor = actors.find(entry => entry?.id === actorId);
      if (!actor || !actor.isOwner) {
        throw new Error(localize("NEPTUNIUM.Error.OwnedActorMissing", { id: actorId }));
      }
      const created = await runWithCreateSuppression(() =>
        actor.createEmbeddedDocuments("Item", [payload], {
          keepEmbeddedIds: true,
          neptuniumSkipExternalHandover: true,
        }),
      suppressKey);
      const itemDoc = Array.isArray(created) ? (created[0] ?? created) : created;
      if (bridge && typeof bridge.applyPreferredExternalAutomation === "function" && itemDoc) {
        const actorRec = /** @type {{ type?: string, items?: unknown }} */ (/** @type {unknown} */ (actor));
        const hasClassItem = collectionValues(actorRec.items).some(
          entry => entry && typeof entry === "object" && (/** @type {{ type?: unknown }} */ (entry)).type === "class",
        );
        await bridge.applyPreferredExternalAutomation(itemDoc, {
          targetKind: "actor",
          actorType: actorRec.type ?? null,
          hasClassItem,
          preferExternalAutomation: importOptions?.preferExternalAutomation,
        });
      }
      return itemDoc;
    }

    if (targetId.startsWith("pack:")) {
      if (!getUser()?.isGM) {
        throw new Error(localize("NEPTUNIUM.Error.CompendiumGmOnly"));
      }
      const packId = targetId.slice("pack:".length);
      const packs = /** @type {FoundryPackLike[]} */ (collectionValues(getPacks()));
      const pack = packs.find(entry => entry?.collection === packId);
      if (!pack || pack.documentName !== "Item" || pack.locked) {
        throw new Error(localize("NEPTUNIUM.Error.CompendiumUnavailable", { pack: packId }));
      }
      return createItem(payload, { pack: packId, keepEmbeddedIds: true });
    }

    throw new Error(localize("NEPTUNIUM.Error.UnsupportedImportTarget", { target: targetId }));
  }

  /**
   * Load the monster shard record for `key` from the target or active snapshot on demand.
   * @param {string} key
   * @param {MonsterIndexEntry | null} [indexEntry]
   * @param {{ snapshotId?: string | null }} [options]
   * @returns {Promise<{ record: MonsterShardRecord, snapshotId: string }>}
   */
  async function loadMonsterRecordForKey(key, indexEntry = null, options = {}) {
    return /** @type {Promise<{ record: MonsterShardRecord, snapshotId: string }>} */ (
      loadRecordByProp("monster", key, indexEntry, options)
    );
  }

  /**
   * Match monster spell references to snapshot spell index names for browser display.
   * Uses the same matcher as {@link resolveMonsterSpellItems}; unmatched references and missing snapshots yield `null`.
   * @param {readonly MonsterSpellReference[]} spellReferences
   * @param {{ snapshotId?: string | null, rulesEdition?: RulesEdition }} [options]
   * @returns {Promise<Array<MonsterSpellReferenceName | null>>}
   */
  async function describeMonsterSpellReferences(spellReferences, options = {}) {
    if (spellReferences.length === 0) return [];
    const ctx = await resolveActiveContext();
    const snapshotId = options.snapshotId ?? ctx.snapshotId;
    if (!snapshotId || !ctx.storePath) return spellReferences.map(() => null);
    const sourceAliasMap = await entryCatalog.getSnapshotSourceAliasMap(ctx.storePath, snapshotId);
    const spellPool = await entryCatalog.getSnapshotCorrespondencePool(ctx.storePath, snapshotId, ["spell"], sourceAliasMap);
    const edition = options.rulesEdition ?? "unknown";
    return spellReferences.map(ref => {
      const entry = matchSpellRefInSnapshotPool(ref, spellPool, edition, sourceAliasMap);
      return entry ? { key: entry.key, englishName: entry.englishName ?? null, chineseName: entry.chineseName ?? null } : null;
    });
  }

  /**
   * Convert a monster shard record and enrich portrait, token, and embedded action icons ONLY
   * (never overwriting converted stats, damage, or activities).
   * @param {MonsterShardRecord} record
   * @param {Partial<MonsterConversionOptions>} [overrides]
   * @returns {Promise<MonsterPreviewResult>}
   */
  async function prepareMonsterDocument(record, overrides = {}) {
    const settings = getSettings();
    const ctx = await resolveActiveContext();
    const snapshotId = overrides.snapshotId ?? ctx.snapshotId;
    if (!snapshotId) {
      throw new Error(localize("NEPTUNIUM.Error.NoActiveSnapshot"));
    }

    const converted = convertMonsterRecord(record, {
      snapshotId,
      nameMode: overrides.nameMode ?? settings.defaultNameMode,
      descriptionLanguage: overrides.descriptionLanguage ?? settings.defaultDescriptionLanguage,
      defaultImg: overrides.defaultImg,
      extraRecipes: overrides.extraRecipes,
    });

    const sourceAliasMap = await entryCatalog.getSnapshotSourceAliasMap(ctx.storePath, snapshotId);
    const snapDesc = describeSnapshotEntry(record, { sourceAliasMap });
    const explicitIcon = hasExplicitIconOverride(record, overrides);

    const deliveryRes = await applyCorrespondenceDelivery({
      entityType: "monster",
      documentName: "Actor",
      snapshotId,
      storePath: ctx.storePath,
      record,
      snapDesc,
      sourceAliasMap,
      explicitIcon,
      skipExternalProbe: true,
      document: converted.document,
      applyCandidate: (doc, srdDoc, opts) => {
        const reused = applyMonsterSrdPortraitReuse(doc, srdDoc, {
          matchTier: opts.matchTier,
          reuseIcon: opts.reuseIcon,
        });
        return {
          document: reused.document,
          reusedMechanics: false,
          reusedVisual: reused.reusedPortrait,
          reusedExtraVisual: reused.reusedItemIcons > 0,
          srdSourceUuid: reused.srdSourceUuid,
        };
      },
    });

    return {
      document: deliveryRes.document,
      spellReferences: converted.spellReferences,
      warnings: converted.warnings,
      degraded: converted.degraded,
      srdReused: deliveryRes.srdReused,
      srdSourceUuid: deliveryRes.srdSourceUuid,
      correspondence: deliveryRes.correspondence,
      delivery: deliveryRes.delivery,
    };
  }

  /**
   * Enumerate available monster Actor import destinations (`world` Actors and unlocked GM Actor packs).
   * @returns {ImportTargetDescriptor[]}
   */
  function listMonsterImportTargets() {
    /** @type {ImportTargetDescriptor[]} */
    const targets = [];

    if (canCreateWorldActor()) {
      targets.push({
        id: "world",
        kind: "world",
        label: localize("NEPTUNIUM.Target.WorldActors"),
      });
    }

    targets.push(...listUnlockedPackTargets("Actor"));
    return targets;
  }

  /** @type {Map<string, string>} */
  const managedFolderIdCache = new Map();

  /**
   * Find or idempotently create a managed World `Item` folder for materialized dependencies.
   * @param {"features" | "spells"} kind
   * @returns {Promise<string | null>}
   */
  async function ensureManagedDependencyFolder(kind) {
    const folderTag = `neptunium-${kind}`;
    const folders = collectionValues(getFolders());
    for (const raw of folders) {
      if (!raw || typeof raw !== "object") continue;
      const f = /** @type {{ id?: string, _id?: string, type?: string, flags?: { neptunium?: { managedFolder?: string } } }} */ (raw);
      if (f.type === "Item" && f.flags?.neptunium?.managedFolder === folderTag) {
        const fid = String(f.id ?? f._id ?? "").trim();
        if (fid) {
          managedFolderIdCache.set(folderTag, fid);
          return fid;
        }
      }
    }
    const cached = managedFolderIdCache.get(folderTag);
    if (cached && folders.some(raw => {
      const f = /** @type {{ id?: string, _id?: string } | null} */ (raw);
      return String(f?.id ?? f?._id ?? "") === cached;
    })) {
      return cached;
    }
    const folderName = kind === "spells"
      ? localize("NEPTUNIUM.Folder.Spells")
      : localize("NEPTUNIUM.Folder.Features");
    try {
      const created = /** @type {{ id?: string, _id?: string } | null} */ (
        await createFolder({
          name: folderName && folderName !== `NEPTUNIUM.Folder.${kind === "spells" ? "Spells" : "Features"}`
            ? folderName
            : (kind === "spells" ? "Neptunium · Spells" : "Neptunium · Features"),
          type: "Item",
          flags: { neptunium: { managedFolder: folderTag } },
        })
      );
      const fid = String(created?.id ?? created?._id ?? "").trim();
      if (fid) {
        managedFolderIdCache.set(folderTag, fid);
        return fid;
      }
    } catch (err) {
      console.warn(`neptunium | Failed to create managed folder "${folderTag}":`, err);
    }
    return null;
  }

  /**
   * Resolve and optionally materialize referenced feature & spell UUIDs for `class`, `subclass`, `background`, `race`, or `item`.
   * Priority:
   * 1. Edition-matching official compendium UUID (`Compendium.<pkg>.<pack>.Item.<id>`) when `reuseOfficialSrd` is enabled;
   * 2. Existing World `Item` matching `flags.neptunium.key` (`Item.<id>`);
   * 3. When `materializeDependencies` is true, idempotently create the dependency `Item` inside a managed World Folder
   *    and bind its real persisted `Item.<id>` UUID. Never returns `Compendium.neptunium.*` or `@spell[...]`.
   * @param {EntityType} entityType
   * @param {GenericEntityShardRecord} record
   * @param {{
   *   snapshotId: string,
   *   storePath: string,
   *   materializeDependencies: boolean,
   *   nameMode: SpellDisplayNameMode,
   *   descriptionLanguage: SpellDescriptionLanguage,
   *   sourceAliasMap: ReadonlySourceAliasLookup,
   * }} ctx
   * @returns {Promise<{
   *   resolveFeatureUuid: NonNullable<GenericItemConversionOptions["resolveFeatureUuid"]>,
   *   resolveSpellUuid: NonNullable<GenericItemConversionOptions["resolveSpellUuid"]>,
   * }>}
   */
  async function resolveEntityDependencies(entityType, record, ctx) {
    const reuseSettings = normalizeReuseSettings(getSettings());
    const rulesEdition = record.identity.rulesEdition;
    const structural = record.english ?? record.chinese ?? {};

    /** @type {Array<{ prop: "classFeature" | "subclassFeature" | "feat", name: string, baseName?: string, source: string, className?: string, subclassShortName?: string, level?: number, rulesEdition: RulesEdition }>} */
    const featureRefs = [];
    /** @type {Array<{ name: string, source: string, rulesEdition: RulesEdition }>} */
    const spellRefs = [];

    if (entityType === "class" || entityType === "subclass") {
      const extracted = extractClassDependencyRefs(entityType, record);
      featureRefs.push(...extracted.features);
      spellRefs.push(...extracted.spells);
    } else if (entityType === "background") {
      for (const f of extractFeatGrantRefs(structural.feats, rulesEdition)) {
        featureRefs.push({ prop: "feat", name: f.name, baseName: f.baseName, source: f.source, rulesEdition: f.rulesEdition });
      }
      spellRefs.push(...extractAdditionalSpellRefs(structural.additionalSpells, rulesEdition));
    } else if (entityType === "race") {
      for (const f of extractFeatGrantRefs(structural.feats, rulesEdition)) {
        featureRefs.push({ prop: "feat", name: f.name, baseName: f.baseName, source: f.source, rulesEdition: f.rulesEdition });
      }
      spellRefs.push(...extractAdditionalSpellRefs(structural.additionalSpells, rulesEdition));
    } else if (entityType === "item") {
      for (const sp of extractItemAttachedSpellRefs(structural)) {
        spellRefs.push({
          name: sp.name,
          source: sp.source || (rulesEdition === "2024" ? "XPHB" : "PHB"),
          rulesEdition,
        });
      }
    }
    spellRefs.push(...extractSideDataSpellTagRefs(record.sideData, rulesEdition));

    /** @type {Map<string, string>} */
    const featureUuidMap = new Map();
    /** @type {Map<string, string>} */
    const spellUuidMap = new Map();
    /** @type {Map<string, string>} */
    const materializedByKey = new Map();
    /** @type {Map<string, SnapshotCorrespondenceIndex>} */
    const featurePoolCache = new Map();

    const makeFeatureLookupKey = (/** @type {{ prop: string, name: string, className?: string, subclassShortName?: string, level?: number }} */ r) =>
      `${r.prop}|${normalizeKeyPart(r.name)}|${buildAsciiIdentifier(r.className) || normalizeKeyPart(r.className)}|${normalizeKeyPart(r.subclassShortName)}|${r.level ?? ""}`;

    const makeSpellLookupKey = (/** @type {{ name: string, source?: string }} */ r) =>
      `${normalizeKeyPart(r.name)}|${normalizeKeyPart(r.source)}`;

    // 1. Resolve feature dependencies
    const parentIsOfficial = record.identity.library === "official";
    for (const fRef of featureRefs) {
      const fKey = makeFeatureLookupKey(fRef);
      if (featureUuidMap.has(fKey)) continue;

      /** @type {string | null} */
      let resolvedUuid = null;
      const clsIdent = fRef.className ? resolveParentClassIdentifier(fRef.className, null, fRef.className) : null;
      const allowFeatureSrd = fRef.prop === "feat"
        ? (parentIsOfficial || isOfficialSourceRef(fRef.source))
        : parentIsOfficial;

      if (reuseSettings.allowOfficialMechanics && allowFeatureSrd && fRef.rulesEdition !== "unknown") {
        const tryOfficialFeature = async (/** @type {string} */ featName) => {
          /** @type {SnapshotDependencyQuery} */
          const q = {
            prop: fRef.prop,
            englishName: featName,
            source: fRef.source,
            rulesEdition: fRef.rulesEdition,
            classIdentifier: clsIdent,
            subclassShortName: fRef.subclassShortName ?? null,
            level: fRef.level ?? null,
          };
          return entryCatalog.resolveDependencyTarget(q, {
            expectedType: "feat",
            allowOfficialMechanics: true,
            allowHotPackMechanics: false,
            sourceAliasMap: ctx.sourceAliasMap,
          });
        };
        const srdHit = (await tryOfficialFeature(fRef.name))
          ?? (fRef.baseName && fRef.baseName !== fRef.name ? await tryOfficialFeature(fRef.baseName) : null);
        if (srdHit?.uuid) {
          resolvedUuid = srdHit.uuid;
        }
      }

      if (!resolvedUuid && typeof snapshotClient.fetchEntityIndex === "function") {
        let pool = featurePoolCache.get(fRef.prop);
        if (!pool) {
          pool = await entryCatalog.getSnapshotCorrespondencePool(ctx.storePath, ctx.snapshotId, [fRef.prop], ctx.sourceAliasMap);
          featurePoolCache.set(fRef.prop, pool);
        }
        const matched = matchFeatureRefInSnapshotPool(fRef, pool, ctx.sourceAliasMap)
          ?? (fRef.baseName && fRef.baseName !== fRef.name
            ? matchFeatureRefInSnapshotPool({ ...fRef, name: fRef.baseName }, pool, ctx.sourceAliasMap)
            : null);

        if (matched) {
          resolvedUuid = materializedByKey.get(`${fRef.prop}|${matched.key}`)
            ?? entryCatalog.findExistingWorldDocument(fRef.prop, matched.key, null, { includeHidden: true })?.uuid
            ?? null;
          if (!resolvedUuid && ctx.materializeDependencies && canCreateWorldItem()) {
            try {
              const { record: depRecord } = await loadEntityRecordForKey(fRef.prop, matched.key, matched, {
                snapshotId: ctx.snapshotId,
              });
              const depPrepared = await prepareEntityDocument(fRef.prop, depRecord, {
                snapshotId: ctx.snapshotId,
                nameMode: ctx.nameMode,
                descriptionLanguage: ctx.descriptionLanguage,
                materializeDependencies: false,
              });
              const folderId = await ensureManagedDependencyFolder("features");
              const payload = /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (structuredClone(depPrepared.document)));
              stripVirtualCompendiumSource(payload);
              if (folderId) payload.folder = folderId;
              const created = /** @type {{ id?: string, _id?: string, uuid?: string } | null} */ (
                await runWithCreateSuppression(
                  () => createItem(payload, { keepEmbeddedIds: true, neptuniumSkipExternalHandover: true }),
                  matched.key,
                )
              );
              const createdUuid = typeof created?.uuid === "string" && created.uuid.trim()
                ? created.uuid.trim()
                : (created?.id || created?._id ? `Item.${created.id ?? created._id}` : null);
              if (createdUuid && !createdUuid.startsWith("Compendium.neptunium.")) {
                resolvedUuid = createdUuid;
                materializedByKey.set(`${fRef.prop}|${matched.key}`, createdUuid);
              }
            } catch (depErr) {
              console.warn(`neptunium | Failed to materialize dependency ${fRef.prop} "${fRef.name}":`, depErr);
            }
          }
        }
      }

      if (resolvedUuid && !resolvedUuid.startsWith("Compendium.neptunium.")) {
        featureUuidMap.set(fKey, resolvedUuid);
        if (fRef.baseName && fRef.baseName !== fRef.name) {
          const baseKey = makeFeatureLookupKey({ ...fRef, name: fRef.baseName });
          if (!featureUuidMap.has(baseKey)) featureUuidMap.set(baseKey, resolvedUuid);
        }
      }
    }

    // 2. Resolve spell dependencies
    /** @type {SnapshotCorrespondenceIndex | null} */
    let spellPoolCache = null;
    for (const sRef of spellRefs) {
      const sKey = makeSpellLookupKey(sRef);
      const nameOnlyKey = makeSpellLookupKey({ name: sRef.name, source: "" });
      if (spellUuidMap.has(sKey)) continue;

      /** @type {string | null} */
      let resolvedUuid = null;
      const allowSpellSrd = !sRef.source || isOfficialSourceRef(sRef.source);
      if (reuseSettings.allowOfficialMechanics && allowSpellSrd && sRef.rulesEdition !== "unknown") {
        const srdHit = await entryCatalog.resolveDependencyTarget(
          { prop: "spell", englishName: sRef.name, source: sRef.source, rulesEdition: sRef.rulesEdition },
          {
            expectedType: "spell",
            allowOfficialMechanics: true,
            allowHotPackMechanics: false,
            sourceAliasMap: ctx.sourceAliasMap,
          },
        );
        if (srdHit?.uuid) {
          resolvedUuid = srdHit.uuid;
        }
      }

      if (!resolvedUuid) {
        if (!spellPoolCache) {
          spellPoolCache = await entryCatalog.getSnapshotCorrespondencePool(ctx.storePath, ctx.snapshotId, ["spell"], ctx.sourceAliasMap);
        }
        const matched = matchSpellRefInSnapshotPool(
          { englishName: sRef.name, source: sRef.source },
          spellPoolCache,
          sRef.rulesEdition,
          ctx.sourceAliasMap,
        );
        if (matched) {
          resolvedUuid = materializedByKey.get(`spell|${matched.key}`)
            ?? entryCatalog.findExistingWorldDocument("spell", matched.key, null, { includeHidden: true })?.uuid
            ?? null;
          if (!resolvedUuid && ctx.materializeDependencies && canCreateWorldItem()) {
            try {
              const { record: spRecord } = await loadRecordForKey(matched.key, matched, { snapshotId: ctx.snapshotId });
              const spPrepared = await prepareSpellDocument(spRecord, {
                snapshotId: ctx.snapshotId,
                nameMode: ctx.nameMode,
                descriptionLanguage: ctx.descriptionLanguage,
                skipExternalProbe: true,
              });
              const folderId = await ensureManagedDependencyFolder("spells");
              const payload = /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (structuredClone(spPrepared.document)));
              stripVirtualCompendiumSource(payload);
              if (folderId) payload.folder = folderId;
              const created = /** @type {{ id?: string, _id?: string, uuid?: string } | null} */ (
                await runWithCreateSuppression(
                  () => createItem(payload, { keepEmbeddedIds: true, neptuniumSkipExternalHandover: true }),
                  matched.key,
                )
              );
              const createdUuid = typeof created?.uuid === "string" && created.uuid.trim()
                ? created.uuid.trim()
                : (created?.id || created?._id ? `Item.${created.id ?? created._id}` : null);
              if (createdUuid && !createdUuid.startsWith("Compendium.neptunium.")) {
                resolvedUuid = createdUuid;
                materializedByKey.set(`spell|${matched.key}`, createdUuid);
              }
            } catch (spErr) {
              console.warn(`neptunium | Failed to materialize dependency spell "${sRef.name}":`, spErr);
            }
          }
        }
      }

      if (resolvedUuid && !resolvedUuid.startsWith("Compendium.neptunium.")) {
        spellUuidMap.set(sKey, resolvedUuid);
        if (!spellUuidMap.has(nameOnlyKey)) spellUuidMap.set(nameOnlyKey, resolvedUuid);
      }
    }

    return {
      resolveFeatureUuid: ref => featureUuidMap.get(makeFeatureLookupKey(ref)) ?? null,
      resolveSpellUuid: ref =>
        spellUuidMap.get(makeSpellLookupKey(ref))
        ?? spellUuidMap.get(makeSpellLookupKey({ name: ref.name, source: "" }))
        ?? null,
    };
  }

  /**
   * Load a generic M5/M6 entity shard record for `key` on demand.
   * @param {EntityType} entityType
   * @param {string} key
   * @param {GenericEntityIndexEntry | null} [indexEntry]
   * @param {{ snapshotId?: string | null }} [options]
   * @returns {Promise<{ record: GenericEntityShardRecord, snapshotId: string }>}
   */
  async function loadEntityRecordForKey(entityType, key, indexEntry = null, options = {}) {
    return /** @type {Promise<{ record: GenericEntityShardRecord, snapshotId: string }>} */ (
      loadRecordByProp(entityType, key, indexEntry, options)
    );
  }

  /**
   * Resolve parent base race record for a `subprop === "subrace"` record if available in the active snapshot.
   * @param {GenericEntityShardRecord} record
   * @param {string} storePath
   * @param {string} snapshotId
   * @param {ReadonlySourceAliasLookup} sourceAliasMap
   * @returns {Promise<GenericEntityShardRecord | null>}
   */
  async function loadParentRaceIfNeeded(record, storePath, snapshotId, sourceAliasMap) {
    if (record.subprop !== "subrace" && record.identity.subprop !== "subrace") return null;
    if (typeof snapshotClient.fetchEntityIndex !== "function" || typeof snapshotClient.fetchEntityRecord !== "function") {
      return null;
    }
    const raw = record.english ?? record.chinese;
    const raceName = typeof raw?.raceName === "string" ? raw.raceName.trim() : "";
    if (!raceName) return null;
    try {
      const raceDescs = await entryCatalog.getSnapshotDescriptorsForProp(storePath, snapshotId, "race", sourceAliasMap);
      const baseRaceEntries = raceDescs
        .map(d => /** @type {GenericEntityIndexEntry} */ (d.raw))
        .filter(e => e.subprop !== "subrace");
      const basePool = buildSnapshotCorrespondenceIndex({ entitiesByType: { race: baseRaceEntries } }, { sourceAliasMap });

      if (!hasCjk(raceName)) {
        const res = matchFoundryToSnapshotIndex(
          {
            docType: "Item",
            subtype: "race",
            name: raceName,
            sourceBook: String(raw?.raceSource ?? record.identity.source ?? ""),
            rulesEdition: record.identity.rulesEdition,
          },
          basePool,
          { allowVisualSibling: true, sourceAliasMap },
        );
        if (res.matched) {
          const parentEntry = /** @type {GenericEntityIndexEntry} */ (res.candidate.raw);
          return snapshotClient.fetchEntityRecord(storePath, snapshotId, "race", parentEntry.key, parentEntry.bucket);
        }
      }

      const normRace = normalizeKeyPart(raceName);
      const normSrc = normalizeKeyPart(raw?.raceSource ?? record.identity.source);
      const fallbackEntry = baseRaceEntries.find(e =>
        (normalizeKeyPart(e.englishName) === normRace || normalizeKeyPart(e.chineseName) === normRace)
        && (!normSrc || normalizeKeyPart(e.source) === normSrc),
      ) ?? baseRaceEntries.find(e =>
        normalizeKeyPart(e.englishName) === normRace || normalizeKeyPart(e.chineseName) === normRace,
      );
      if (!fallbackEntry) return null;
      return snapshotClient.fetchEntityRecord(storePath, snapshotId, "race", fallbackEntry.key, fallbackEntry.bucket);
    } catch {
      return null;
    }
  }

  /**
   * Convert a generic M5/M6 entity shard record, resolving dependencies (SRD-first + idempotent World materialization
   * when `overrides.materializeDependencies === true`) and applying Two-Stage Official Reuse + Installed Pack Visual Fallback.
   * @param {EntityType} entityType
   * @param {GenericEntityShardRecord} record
   * @param {Partial<GenericItemConversionOptions> & { materializeDependencies?: boolean }} [overrides]
   * @returns {Promise<GenericEntityPreviewResult>}
   */
  async function prepareEntityDocument(entityType, record, overrides = {}) {
    const settings = getSettings();
    const ctx = await resolveActiveContext();
    const snapshotId = overrides.snapshotId ?? ctx.snapshotId;
    if (!snapshotId) {
      throw new Error(localize("NEPTUNIUM.Error.NoActiveSnapshot"));
    }
    const nameMode = overrides.nameMode ?? settings.defaultNameMode;
    const descriptionLanguage = overrides.descriptionLanguage ?? settings.defaultDescriptionLanguage;

    // 1. Action / Condition -> Foundry V13 JournalEntry (never fake Items)
    if (entityType === "action" || entityType === "condition") {
      const converted = convertJournalRecord(record, { snapshotId, nameMode, descriptionLanguage });
      const existingWorld = entryCatalog.findExistingWorldDocument(entityType, record.identity.key, snapshotId, { includeHidden: true });
      return {
        prop: entityType,
        documentName: "JournalEntry",
        document: converted.document,
        warnings: converted.warnings,
        degraded: converted.degraded,
        srdReused: false,
        srdSourceUuid: null,
        correspondence: null,
        delivery: {
          mechanicsSource: converted.document.flags.neptunium.automationSource,
          mechanicsPackId: null,
          mechanicsPackLabel: null,
          mechanicsUuid: null,
          recipeId: null,
          recipeOrigin: null,
          visualSource: { kind: "builtin", img: "" },
          externalAutomation: null,
          coldVaultMatch: null,
          existingWorldUuid: existingWorld?.uuid ?? null,
          hotPackRejectedReason: null,
        },
      };
    }

    const reuseSettings = normalizeReuseSettings(settings);
    const sourceAliasMap = await entryCatalog.getSnapshotSourceAliasMap(ctx.storePath, snapshotId);
    const explicitIcon = hasExplicitIconOverride(record, overrides);

    // 2. Table -> Foundry V13 RollTable
    if (entityType === "table") {
      const converted = convertTableRecord(record, { snapshotId, nameMode, descriptionLanguage, defaultImg: overrides.defaultImg });
      const snapDesc = describeSnapshotEntry(record, { sourceAliasMap });
      const deliveryRes = await applyCorrespondenceDelivery({
        entityType: "table",
        documentName: "RollTable",
        snapshotId,
        storePath: ctx.storePath,
        record,
        snapDesc,
        sourceAliasMap,
        explicitIcon,
        skipExternalProbe: true,
        document: converted.document,
        applyCandidate: (doc, srdDoc, opts) => {
          const reused = applyTableSrdReuse(doc, srdDoc, { matchTier: opts.matchTier, reuseIcon: opts.reuseIcon });
          return {
            document: reused.document,
            reusedMechanics: false,
            reusedVisual: reused.reusedIcon,
            srdSourceUuid: reused.srdSourceUuid,
          };
        },
      });

      return {
        prop: "table",
        documentName: "RollTable",
        document: deliveryRes.document,
        warnings: converted.warnings,
        degraded: converted.degraded,
        srdReused: deliveryRes.srdReused,
        srdSourceUuid: deliveryRes.srdSourceUuid,
        correspondence: deliveryRes.correspondence,
        delivery: deliveryRes.delivery,
      };
    }

    // 3. Item entities: probe P2 Official / P3 5.3 Hot Pack first so classes/subclasses/origins with reused Advancements
    //    do not materialize redundant World dependency Items.
    const parentClsIdent = entityType === "classFeature" || entityType === "subclassFeature" || entityType === "subclass"
      ? resolveParentClassIdentifier(
          (record.english ?? record.chinese)?.className,
          record.identity.qualifier,
          record.identity.key,
        )
      : null;

    const snapDesc = describeSnapshotEntry(
      parentClsIdent ? { ...record, classIdentifier: parentClsIdent } : record,
      { sourceAliasMap },
    );

    const precomputedBundle = await entryCatalog.resolveSnapshotCorrespondence(snapDesc, {
      entityType,
      documentName: "Item",
      rulesEdition: record.identity.rulesEdition,
      snapshotId,
      sourceAliasMap,
      allowOfficialMechanics: reuseSettings.allowOfficialMechanics,
      allowHotPackMechanics: reuseSettings.allowHotPackMechanics,
      reuseLocalVisuals: reuseSettings.reuseLocalVisuals,
      includeColdVault: true,
    });

    const hasExplicitPeer = precomputedBundle.explicitPeerUuids.length > 0;
    const allowOfficialForEntry = reuseSettings.allowOfficialMechanics
      && (record.identity.library === "official" || hasExplicitPeer);

    /** @type {Map<string, SrdSpellLike | null>} */
    const preloadedDocs = new Map();
    /** @type {SrdSpellLike | null} */
    let advSourceDoc = null;
    if (allowOfficialForEntry && precomputedBundle.officialMatch?.canReuseMechanics) {
      const offDoc = await entryCatalog.loadCandidateDocument(precomputedBundle.officialMatch, { fullDocumentRequired: true });
      preloadedDocs.set(precomputedBundle.officialMatch.uuid, offDoc);
      if (hasNonEmptyAdvancement(offDoc?.system?.advancement)) {
        advSourceDoc = offDoc;
      }
    } else if (
      (reuseSettings.allowHotPackMechanics || (allowOfficialForEntry && precomputedBundle.hotPackMatch?.tier === "explicit"))
      && precomputedBundle.hotPackMatch?.canReuseMechanics
    ) {
      const hotCand = /** @type {CorrespondenceMatchCandidate} */ (precomputedBundle.hotPackMatch);
      const hotDoc = await entryCatalog.loadCandidateDocument(hotCand, { fullDocumentRequired: true });
      preloadedDocs.set(hotCand.uuid, hotDoc);
      if (hotDoc) {
        const check = validateHotPackMechanismCandidate({
          candidateDoc: /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (hotDoc)),
          convertedDoc: null,
          entityType,
          matchTier: hotCand.tier,
          candidateEdition: hotCand.rulesEdition,
          snapshotEdition: record.identity.rulesEdition,
          snapshotLibrary: record.identity.library,
          hasExplicitPeer,
        });
        if (check.eligible && hasNonEmptyAdvancement(hotDoc.system?.advancement)) {
          advSourceDoc = hotDoc;
        }
      }
    }

    const srdHasAdvancement = hasNonEmptyAdvancement(advSourceDoc?.system?.advancement);
    const needsDependencies = ["class", "subclass", "background", "race", "item"].includes(entityType);
    const shouldMaterialize = Boolean(overrides.materializeDependencies)
      && !(srdHasAdvancement && ["class", "subclass", "background", "race"].includes(entityType));

    const depResolvers = needsDependencies
      ? await resolveEntityDependencies(entityType, record, {
          snapshotId,
          storePath: ctx.storePath,
          materializeDependencies: shouldMaterialize,
          nameMode,
          descriptionLanguage,
          sourceAliasMap,
        })
      : null;

    const parentRace = entityType === "race"
      ? (overrides.parentRace ?? await loadParentRaceIfNeeded(record, ctx.storePath, snapshotId, sourceAliasMap))
      : null;

    /** @type {GenericItemConversionOptions} */
    const convOpts = {
      snapshotId,
      nameMode,
      descriptionLanguage,
      defaultImg: overrides.defaultImg,
      extraRecipes: overrides.extraRecipes,
      parentRace,
      resolveFeatureUuid: overrides.resolveFeatureUuid ?? depResolvers?.resolveFeatureUuid,
      resolveSpellUuid: overrides.resolveSpellUuid ?? depResolvers?.resolveSpellUuid,
    };

    const converted = entityType === "item"
      ? convertItemRecord(record, convOpts)
      : entityType === "class"
        ? convertClassRecord(record, convOpts)
        : entityType === "subclass"
          ? convertSubclassRecord(record, convOpts)
          : entityType === "race"
            ? convertRaceRecord(record, convOpts)
            : entityType === "background"
              ? convertBackgroundRecord(record, convOpts)
              : convertFeatureRecord(record, convOpts);

    const deliveryRes = await applyCorrespondenceDelivery({
      entityType,
      documentName: "Item",
      snapshotId,
      storePath: ctx.storePath,
      record,
      snapDesc,
      sourceAliasMap,
      overrideSrd: Boolean(converted.overrideSrd),
      explicitIcon,
      skipExternalProbe: Boolean(overrides.skipExternalProbe),
      precomputedBundle,
      preloadedDocs,
      document: converted.document,
      applyCandidate: (doc, srdDoc, opts) => {
        const reused = applyGenericSrdReuse(doc, srdDoc, {
          matchTier: opts.matchTier,
          reuseIcon: opts.reuseIcon,
          ignoreSrdActivities: Boolean(!opts.allowMechanics || converted.overrideSrd || record.sideData?.ignoreSrdActivities),
          ignoreSrdEffects: Boolean(!opts.allowMechanics || converted.overrideSrd || record.sideData?.ignoreSrdEffects),
          ignoreSrdAdvancement: Boolean(!opts.allowMechanics || converted.overrideSrd || record.sideData?.ignoreSrdAdvancement),
          automationSource: opts.automationSource,
          sourcePackId: opts.sourcePackId,
          sourcePackLabel: opts.sourcePackLabel,
          nameMode,
        });
        if (reused.reusedActivities && reused.document.system.activities && typeof reused.document.system.activities === "object") {
          applyAttackOtherActivityPolicy(/** @type {Record<string, Dnd5eActivity>} */ (reused.document.system.activities));
        }
        return {
          document: reused.document,
          reusedMechanics: reused.reusedActivities || reused.reusedAdvancement || reused.reusedEffects,
          reusedVisual: reused.reusedIcon,
          srdSourceUuid: reused.srdSourceUuid,
        };
      },
    });

    return {
      prop: entityType,
      documentName: "Item",
      document: deliveryRes.document,
      warnings: converted.warnings,
      degraded: converted.degraded,
      srdReused: deliveryRes.srdReused,
      srdSourceUuid: deliveryRes.srdSourceUuid,
      correspondence: deliveryRes.correspondence,
      delivery: deliveryRes.delivery,
      externalAutomation: deliveryRes.correspondence.externalAutomation ?? null,
    };
  }

  /**
   * Deterministically claim or match a persisted World Document (either carrying `flags.neptunium` or a legacy
   * non-Neptunium `Item` / `Actor` / `RollTable` / `JournalEntry`) back to an entry in the active snapshot.
   * Defaults `allowVisualSibling` to `false` so only `"explicit"`, `"strict-identity"`, and `"same-edition-reprint"`
   * claim world documents unless explicitly requested otherwise.
   * @param {unknown} worldDoc
   * @param {WorldDocumentSnapshotMatchOptions} [options]
   * @returns {Promise<WorldDocumentSnapshotMatchResult>}
   */
  async function matchWorldDocumentToSnapshot(worldDoc, options = {}) {
    return entryCatalog.matchWorldDocumentToSnapshot(worldDoc, options);
  }

  /**
   * Enumerate available import targets for any M5/M6 entity type (`Item`, `RollTable`, or `JournalEntry`).
   * @param {EntityType} entityType
   * @returns {ImportTargetDescriptor[]}
   */
  function listEntityImportTargets(entityType) {
    const docName = getEntityDocumentName(entityType);
    if (docName === "Actor") return listMonsterImportTargets();
    if (docName === "Item") return listImportTargets();

    /** @type {ImportTargetDescriptor[]} */
    const targets = [];
    if (docName === "RollTable") {
      if (canCreateWorldTable()) {
        targets.push({ id: "world", kind: "world", label: localize("NEPTUNIUM.Target.WorldTables") });
      }
      targets.push(...listUnlockedPackTargets("RollTable"));
      return targets;
    }

    if (canCreateWorldJournal()) {
      targets.push({ id: "world", kind: "world", label: localize("NEPTUNIUM.Target.WorldJournals") });
    }
    targets.push(...listUnlockedPackTargets("JournalEntry"));
    return targets;
  }

  /**
   * Materialize converted generic entity data into World Directory, owned Actor (Item only), or unlocked Compendium.
   * @param {EntityType} entityType
   * @param {GenericEntityDocumentData} documentData
   * @param {string} [targetId]
   * @param {ItemImportOptions} [importOptions]
   * @returns {Promise<unknown>}
   */
  async function importEntityData(entityType, documentData, targetId = "world", importOptions = {}) {
    const docName = getEntityDocumentName(entityType);
    if (docName === "Item") {
      return importSpellData(/** @type {Dnd5eGenericItemDocumentData} */ (documentData), targetId, importOptions);
    }

    const payload = /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (structuredClone(documentData)));
    stripVirtualCompendiumSource(payload);

    if (docName === "RollTable") {
      if (!targetId || targetId === "world") {
        if (!canCreateWorldTable()) {
          throw new Error(localize("NEPTUNIUM.Error.CreatePermission", { documents: localize("DOCUMENT.RollTables") }));
        }
        return createTable(payload, { keepEmbeddedIds: true });
      }
      if (targetId.startsWith("pack:")) {
        if (!getUser()?.isGM) throw new Error(localize("NEPTUNIUM.Error.CompendiumGmOnly"));
        const packId = targetId.slice("pack:".length);
        const packs = /** @type {FoundryPackLike[]} */ (collectionValues(getPacks()));
        const pack = packs.find(entry => entry?.collection === packId);
        if (!pack || pack.documentName !== "RollTable" || pack.locked) {
          throw new Error(localize("NEPTUNIUM.Error.CompendiumUnavailable", { pack: packId }));
        }
        return createTable(payload, { pack: packId, keepEmbeddedIds: true });
      }
      throw new Error(localize("NEPTUNIUM.Error.UnsupportedImportTarget", { target: targetId }));
    }

    if (docName === "JournalEntry") {
      if (!targetId || targetId === "world") {
        if (!canCreateWorldJournal()) {
          throw new Error(localize("NEPTUNIUM.Error.CreatePermission", { documents: localize("DOCUMENT.JournalEntries") }));
        }
        return createJournal(payload, { keepEmbeddedIds: true });
      }
      if (targetId.startsWith("pack:")) {
        if (!getUser()?.isGM) throw new Error(localize("NEPTUNIUM.Error.CompendiumGmOnly"));
        const packId = targetId.slice("pack:".length);
        const packs = /** @type {FoundryPackLike[]} */ (collectionValues(getPacks()));
        const pack = packs.find(entry => entry?.collection === packId);
        if (!pack || pack.documentName !== "JournalEntry" || pack.locked) {
          throw new Error(localize("NEPTUNIUM.Error.CompendiumUnavailable", { pack: packId }));
        }
        return createJournal(payload, { pack: packId, keepEmbeddedIds: true });
      }
      throw new Error(localize("NEPTUNIUM.Error.UnsupportedImportTarget", { target: targetId }));
    }

    throw new Error(localize("NEPTUNIUM.Error.UnsupportedEntityType", { type: entityType }));
  }

  /**
   * Load, prepare with dependency materialization, and import a single M5/M6 entity by canonical key.
   * @param {EntityType} entityType
   * @param {string} key
   * @param {string} [targetId]
   * @param {Partial<GenericItemConversionOptions> & ItemImportOptions} [overrides]
   * @returns {Promise<unknown>}
   */
  async function importEntityByKey(entityType, key, targetId = "world", overrides = {}) {
    const { record, snapshotId } = await loadEntityRecordForKey(entityType, key, null, {
      snapshotId: overrides.snapshotId ?? null,
    });
    const prepared = await prepareEntityDocument(entityType, record, {
      ...overrides,
      snapshotId,
      materializeDependencies: true,
    });
    return importEntityData(entityType, prepared.document, targetId, {
      preferExternalAutomation: overrides.preferExternalAutomation,
    });
  }

  /**
   * Lazily fetch and embed referenced spells onto a cloned NPC Actor document without creating a World Actor yet.
   * Shared by `importMonsterData` and the M7 World Refresh service so NPC spell lists stay consistent.
   * @param {Dnd5eNpcDocumentData} documentData
   * @param {readonly MonsterSpellReference[]} [spellReferences]
   * @param {Partial<MonsterConversionOptions>} [options]
   * @returns {Promise<Dnd5eNpcDocumentData>}
   */
  async function resolveMonsterSpellItems(documentData, spellReferences = [], options = {}) {
    const finalDoc = structuredClone(documentData);

    if (Array.isArray(spellReferences) && spellReferences.length > 0) {
      const ctx = await resolveActiveContext();
      const effectiveSnapshotId = options.snapshotId ?? finalDoc.flags?.neptunium?.snapshotId ?? ctx.snapshotId;
      if (effectiveSnapshotId && ctx.storePath) {
        try {
          const sourceAliasMap = await entryCatalog.getSnapshotSourceAliasMap(ctx.storePath, effectiveSnapshotId);
          const spellPool = await entryCatalog.getSnapshotCorrespondencePool(ctx.storePath, effectiveSnapshotId, ["spell"], sourceAliasMap);
          const monsterEdition = finalDoc.flags?.neptunium?.rulesEdition ?? "unknown";
          const monsterKey = finalDoc.flags?.neptunium?.key ?? finalDoc.name;

          for (const ref of spellReferences) {
            const matchedEntry = matchSpellRefInSnapshotPool(ref, spellPool, monsterEdition, sourceAliasMap);
            if (!matchedEntry) {
              console.warn(`neptunium | Could not resolve monster spell "${ref.englishName}" in snapshot "${effectiveSnapshotId}".`);
              continue;
            }
            try {
              const { record } = await loadRecordForKey(matchedEntry.key, matchedEntry, {
                snapshotId: effectiveSnapshotId,
              });
              const prepared = await prepareSpellDocument(record, {
                snapshotId: effectiveSnapshotId,
                nameMode: options.nameMode,
                descriptionLanguage: options.descriptionLanguage,
                skipExternalProbe: true,
              });
              const spellDoc = prepared.document;
              spellDoc.system.method = ref.method;
              spellDoc.system.prepared = ref.prepared;
              if (ref.usesMax) {
                spellDoc.system.uses = {
                  spent: 0,
                  max: ref.usesMax,
                  recovery: ref.recoveryPeriod ? [{ period: ref.recoveryPeriod, type: "recoverAll" }] : [],
                };
              }
              sanitizeInnateSpellActivities(spellDoc.system);
              finalDoc.items.push({
                _id: deterministicFoundryId(`${monsterKey}|spell|${ref.method}|${matchedEntry.key}`),
                name: spellDoc.name,
                type: "spell",
                img: spellDoc.img,
                system: spellDoc.system,
                effects: spellDoc.effects,
                flags: spellDoc.flags,
              });
            } catch (spellError) {
              console.warn(`neptunium | Failed to embed spell "${ref.englishName}" on monster:`, spellError);
            }
          }
        } catch (indexError) {
          console.warn("neptunium | Failed to load spell index while resolving NPC spellcasting:", indexError);
        }
      }
    }

    return finalDoc;
  }

  /**
   * Materialize converted NPC Actor data into World Actors or unlocked Actor Compendium,
   * lazily fetching and embedding referenced spells from the active snapshot.
   * @param {Dnd5eNpcDocumentData} documentData
   * @param {string} [targetId]
   * @param {readonly MonsterSpellReference[]} [spellReferences]
   * @param {Partial<MonsterConversionOptions> & ItemImportOptions} [options]
   * @returns {Promise<unknown>}
   */
  async function importMonsterData(
    documentData,
    targetId = "world",
    spellReferences = [],
    options = {},
  ) {
    const finalDoc = await resolveMonsterSpellItems(documentData, spellReferences, options);

    const payload = /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (finalDoc));
    stripVirtualCompendiumSource(payload);

    if (!targetId || targetId === "world") {
      if (!canCreateWorldActor()) {
        throw new Error(localize("NEPTUNIUM.Error.CreatePermission", { documents: localize("DOCUMENT.Actors") }));
      }
      const createdActor = await runWithCreateSuppression(() =>
        createActor(payload, { keepEmbeddedIds: true, neptuniumSkipExternalHandover: true }),
      );
      const bridge = getCprMedkitBridge?.() ?? null;
      if (bridge && typeof bridge.applyPreferredExternalAutomation === "function" && createdActor) {
        const settings = getSettings();
        if (shouldHandoverOnImport({
          mode: normalizePreferExternalMode(settings.preferExternalAutomationOnImport),
          targetKind: "npc-embedded",
          actorType: "npc",
          hasClassItem: false,
          itemType: "spell",
          explicitOverride: options.preferExternalAutomation,
        })) {
          const actorObj = /** @type {{ items?: unknown }} */ (createdActor);
          for (const embItem of collectionValues(actorObj.items)) {
            const embObj = /** @type {{ type?: string, flags?: { neptunium?: { schemaVersion?: unknown, section?: unknown } } } | null | undefined} */ (embItem);
            if (!embObj) continue;
            const npFlags = embObj.flags?.neptunium;
            const isEmbeddedSpell = embObj.type === "spell" && npFlags?.schemaVersion === 1;
            const isEmbeddedMonsterFeature = typeof npFlags?.section === "string" && npFlags.section.trim().length > 0;
            if (!isEmbeddedSpell && !isEmbeddedMonsterFeature) continue;
            await bridge.applyPreferredExternalAutomation(embObj, {
              targetKind: "npc-embedded",
              actorType: "npc",
              hasClassItem: false,
              preferExternalAutomation: options.preferExternalAutomation,
            });
          }
        }
      }
      return createdActor;
    }

    if (targetId.startsWith("pack:")) {
      if (!getUser()?.isGM) {
        throw new Error(localize("NEPTUNIUM.Error.CompendiumGmOnly"));
      }
      const packId = targetId.slice("pack:".length);
      const packs = /** @type {FoundryPackLike[]} */ (collectionValues(getPacks()));
      const pack = packs.find(entry => entry?.collection === packId);
      if (!pack || pack.documentName !== "Actor" || pack.locked) {
        throw new Error(localize("NEPTUNIUM.Error.CompendiumUnavailable", { pack: packId }));
      }
      return createActor(payload, { pack: packId, keepEmbeddedIds: true });
    }

    throw new Error(localize("NEPTUNIUM.Error.UnsupportedImportTarget", { target: targetId }));
  }

  /**
   * Resolve visual icons in a single O(N) pass across official and installed compendium pack indexes
   * for virtual search registration (`Slow Insert` / `Quick Insert` / `Truesight`) without fetching full documents.
   * Builds at most one `FoundryCorrespondenceIndex` per `(documentName, pool)` across the entire batch.
   * @param {{
   *   spells?: readonly SpellIndexEntry[],
   *   monsters?: readonly MonsterIndexEntry[],
   *   generics?: readonly GenericEntityIndexEntry[],
   *   snapshotId: string | null,
   *   storePath: string,
   * }} params
   * @returns {Promise<Map<string, string>>}
   */
  async function resolveBatchIndexIcons({
    spells = [],
    monsters = [],
    generics = [],
    snapshotId,
    storePath,
  }) {
    const reuse = normalizeReuseSettings(getSettings());
    if (!reuse.reuseLocalVisuals) return new Map();
    return entryCatalog.resolveBatchVisuals({
      spells,
      monsters,
      generics,
      snapshotId,
      storePath,
      reuseLocalVisuals: true,
      allowOfficialVisuals: true,
    });
  }

  return {
    resolveActiveContext,
    resolveBatchIndexIcons,
    findOfficialSrdEntityDocument: entryCatalog.findOfficialEntityDocument,
    findExistingWorldDocument: entryCatalog.findExistingWorldDocument,
    loadRecordForKey,
    prepareSpellDocument,
    listImportTargets,
    importSpellData,
    loadMonsterRecordForKey,
    prepareMonsterDocument,
    describeMonsterSpellReferences,
    listMonsterImportTargets,
    resolveMonsterSpellItems,
    importMonsterData,
    loadEntityRecordForKey,
    prepareEntityDocument,
    listEntityImportTargets,
    importEntityData,
    importEntityByKey,
    matchWorldDocumentToSnapshot,
    inspectSnapshotRecipeHint,
    invalidateCache: entryCatalog.invalidateCache,
  };
}
