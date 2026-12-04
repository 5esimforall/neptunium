// @ts-check

import {
  NEPTUNIUM_MONSTER_PACK_ID,
  NEPTUNIUM_SPELL_PACK_ID,
  VIRTUAL_PACK_BY_PROP,
  buildNeptuniumDragData,
  buildNeptuniumTruesightPublications,
  buildVirtualEntryId,
  parseGlobalSearchScope,
  parseNeptuniumDropPayload,
  reconstructGenericEntityIndexShape,
  reconstructMonsterIndexShape,
  reconstructSpellIndexShape,
} from "../domain/ecosystem.mjs";
import { BROWSABLE_GENERIC_ENTITY_TYPES, getEntityDocumentName } from "../domain/entity-index.mjs";
import { createSourceCatalogLookup, resolveSourceDisplay } from "../domain/source-catalog.mjs";
import { normalizeReuseSettings } from "../domain/source-tier.mjs";
import { collectDocumentDropTargets, installDocumentDropInterceptor } from "../shared/drop-interceptor.mjs";
import { createQuickInsertBridge } from "../shared/quick-insert-bridge.mjs";
import { createTruesightPackBridge } from "../shared/truesight-pack-bridge.mjs";
import { collectionValues } from "./runtime-utils.mjs";

/** @typedef {import('../../../types/correspondence.d.ts').LocalMechanicsReuseMode} LocalMechanicsReuseMode */
/** @typedef {import('../../../types/fiveetools.d.ts').EntityType} EntityType */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').NeptuniumEcosystemSyncSummary} NeptuniumEcosystemSyncSummary */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').NeptuniumGlobalSearchEntities} NeptuniumGlobalSearchEntities */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').NeptuniumGlobalSearchLibraries} NeptuniumGlobalSearchLibraries */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SnapshotClient} SnapshotClient */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellDescriptionLanguage} SpellDescriptionLanguage */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellDisplayNameMode} SpellDisplayNameMode */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellImporter} SpellImporter */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').VirtualGenericIndexDocument} VirtualGenericIndexDocument */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').VirtualMonsterIndexDocument} VirtualMonsterIndexDocument */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').VirtualSpellIndexDocument} VirtualSpellIndexDocument */
/** @typedef {import('../../../types/shared/bifrost.d.ts').DropTargetClassLike} DropTargetClassLike */
/** @typedef {import('../../../types/shared/bifrost.d.ts').QuickInsertApiLike} QuickInsertApiLike */
/** @typedef {import('../../../types/shared/bifrost.d.ts').TruesightCatalogApiLike} TruesightCatalogApiLike */
/** @typedef {import('../../../types/shared/bifrost.d.ts').TruesightPublicationInputLike} TruesightPublicationInputLike */
/** @typedef {import('../../../types/shared/bifrost.d.ts').VirtualPackSpec} VirtualPackSpec */
/** @typedef {import('../../../types/shared/bifrost.d.ts').VirtualSearchItemSpec} VirtualSearchItemSpec */
/** @typedef {import('../../../types/snapshot.d.ts').GenericEntityIndexEntry} GenericEntityIndexEntry */
/** @typedef {import('../../../types/snapshot.d.ts').MonsterIndexEntry} MonsterIndexEntry */
/** @typedef {import('../../../types/snapshot.d.ts').SourceCatalogEntry} SourceCatalogEntry */
/** @typedef {import('../../../types/snapshot.d.ts').SpellIndexEntry} SpellIndexEntry */

const PROVIDER_ID = "neptunium";
const DROP_SYMBOL_KEY = "neptunium.wrappedFromDropData";

/**
 * Strip any defensive `Compendium.neptunium.*` source pointer so imported documents never carry dangling virtual UUIDs.
 * @param {object} docData
 */
function sanitizeVirtualProvenance(docData) {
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
 * @typedef {{
 *   catalog?: TruesightCatalogApiLike & {
 *     sourceEnvironment?: () => { publicationProviders?: Map<string, unknown>, [key: string]: unknown },
 *   },
 *   sources?: {
 *     buildPublicationCatalog?: (env: Record<string, unknown>) => { lookup?: (term: string) => unknown[] },
 *     DEFAULT_PUBLICATION_CATALOG?: { lookup?: (term: string) => unknown[] },
 *   },
 * }} TruesightModuleApiLike
 */

/**
 * @typedef {{
 *   id?: string,
 *   _id?: string,
 *   uuid?: string,
 *   visible?: boolean,
 *   flags?: {
 *     neptunium?: {
 *       prop?: string,
 *       key?: string,
 *       snapshotId?: string,
 *     },
 *     [moduleId: string]: unknown,
 *   },
 *   [key: string]: unknown,
 * }} WorldNeptuniumDocLike
 */

/**
 * Build a read-only publication lookup checker from Truesight's active catalog excluding Neptunium's own provider.
 * @param {TruesightModuleApiLike | null | undefined} truesightApi
 * @returns {((term: string) => boolean) | null}
 */
function buildKnownPublicationChecker(truesightApi) {
  if (!truesightApi?.sources) return null;

  if (typeof truesightApi.sources.buildPublicationCatalog === "function") {
    try {
      const env = typeof truesightApi.catalog?.sourceEnvironment === "function"
        ? truesightApi.catalog.sourceEnvironment()
        : {};
      /** @type {Map<string, unknown> | undefined} */
      let filteredProviders;
      if (env?.publicationProviders instanceof Map) {
        filteredProviders = new Map();
        for (const [id, records] of env.publicationProviders.entries()) {
          if (id !== PROVIDER_ID) {
            filteredProviders.set(id, records);
          }
        }
      }
      const baselineCatalog = truesightApi.sources.buildPublicationCatalog({
        ...env,
        ...(filteredProviders ? { publicationProviders: filteredProviders } : {}),
      });
      if (typeof baselineCatalog?.lookup === "function") {
        const lookup = baselineCatalog.lookup.bind(baselineCatalog);
        return term => lookup(term).length > 0;
      }
    } catch {
      // Truesight may still be initializing; fall back cleanly below.
    }
  }

  const defaultCatalog = truesightApi.sources.DEFAULT_PUBLICATION_CATALOG;
  if (typeof defaultCatalog?.lookup === "function") {
    const lookup = defaultCatalog.lookup.bind(defaultCatalog);
    return term => lookup(term).length > 0;
  }

  return null;
}

/**
 * Create Neptunium's runtime integration bridge for Quick Insert, Truesight (Slow Insert),
 * and universal Drag-and-Drop on-demand conversion/reuse.
 * @param {{
 *   snapshotClient: SnapshotClient,
 *   importer: SpellImporter,
 *   getSettings: () => {
 *     activeSnapshotId: string | null,
 *     snapshotStorePath: string,
 *     defaultNameMode: SpellDisplayNameMode,
 *     defaultDescriptionLanguage: SpellDescriptionLanguage,
 *     localMechanicsReuseMode?: LocalMechanicsReuseMode,
 *     reuseLocalVisuals?: boolean,
 *     reuseOfficialSrd?: boolean,
 *     reuseInstalledPackIcons?: boolean,
 *     allowPlayerBrowse: boolean,
 *     globalSearchEntities: NeptuniumGlobalSearchEntities,
 *     globalSearchLibraries: NeptuniumGlobalSearchLibraries,
 *   },
 *   canBrowse: () => boolean,
 *   canCreateWorldActor: () => boolean,
 *   canCreateWorldTable?: () => boolean,
 *   canCreateWorldJournal?: () => boolean,
 *   openBrowser: (options?: { tab?: "spells" | "monsters" | "compendium" | "snapshots" | EntityType, key?: string | null }) => Promise<unknown>,
 *   localize?: (key: string, data?: Record<string, unknown>) => string,
 *   notify?: (level: "info" | "warn" | "error", msg: string) => void,
 *   getQuickInsert?: () => QuickInsertApiLike | undefined,
 *   getTruesightApi?: () => TruesightModuleApiLike | undefined,
 *   getWorldCollection?: (docType: "Item" | "Actor" | "RollTable" | "JournalEntry") => unknown,
 *   getDocumentDropTargets?: (docType: string) => DropTargetClassLike[],
 *   getLang?: () => string,
 * }} deps
 */
export function createNeptuniumEcosystemBridge(deps) {
  const {
    snapshotClient,
    importer,
    getSettings,
    canBrowse,
    canCreateWorldActor,
    canCreateWorldTable = () => {
      const user = typeof game !== "undefined" ? game?.user : undefined;
      if (user?.isGM) return true;
      return Boolean(typeof RollTable !== "undefined" && user && RollTable.canUserCreate?.(user));
    },
    canCreateWorldJournal = () => {
      const user = typeof game !== "undefined" ? game?.user : undefined;
      if (user?.isGM) return true;
      return Boolean(typeof JournalEntry !== "undefined" && user && JournalEntry.canUserCreate?.(user));
    },
    openBrowser,
    localize = (key, data) => {
      const i18n = typeof game !== "undefined" ? game?.i18n : undefined;
      if (data && typeof i18n?.format === "function") {
        const formatted = Object.fromEntries(
          Object.entries(data).map(([k, v]) => [k, String(v)]),
        );
        return i18n.format(key, formatted);
      }
      return i18n?.localize?.(key) ?? key;
    },
    notify = (level, msg) => (typeof ui !== "undefined" ? ui?.notifications?.[level]?.(msg) : undefined),
    getQuickInsert = () => /** @type {{ QuickInsert?: QuickInsertApiLike }} */ (globalThis).QuickInsert,
    getTruesightApi = () => {
      const mod = typeof game !== "undefined" ? game?.modules?.get?.("truesight") : undefined;
      return mod?.active ? /** @type {TruesightModuleApiLike | undefined} */ (mod.api) : undefined;
    },
    getWorldCollection = docType => {
      if (typeof game === "undefined") return undefined;
      if (docType === "Actor") return game.actors;
      if (docType === "RollTable") return game.tables;
      if (docType === "JournalEntry") return game.journal;
      return game.items;
    },
    getDocumentDropTargets = collectDocumentDropTargets,
    getLang = () => (typeof game !== "undefined" ? game.i18n?.lang : undefined) ?? "en",
  } = deps;

  let syncSeq = 0;
  /** @type {Promise<NeptuniumEcosystemSyncSummary> | null} */
  let activeSyncPromise = null;
  /** @type {NeptuniumEcosystemSyncSummary} */
  let lastSummary = {
    snapshotId: null,
    canBrowse: false,
    entitiesMode: "all",
    librariesMode: "all",
    quickInsertCount: 0,
    truesightRegistered: false,
    publicationCount: 0,
  };

  let preparedDatasetKey = "";
  /** @type {string | null} */
  let preparedSnapshotId = null;
  /** @type {Map<string, { prop: EntityType, key: string }>} */
  let preparedUuidMap = new Map();
  /** @type {Map<string, SpellIndexEntry>} */
  let preparedSpellById = new Map();
  /** @type {Map<string, MonsterIndexEntry>} */
  let preparedMonsterById = new Map();
  /** @type {Map<string, GenericEntityIndexEntry>} */
  let preparedGenericById = new Map();
  /** @type {Map<string, VirtualSpellIndexDocument>} */
  let preparedSpellIndexMap = new Map();
  /** @type {Map<string, VirtualMonsterIndexDocument>} */
  let preparedMonsterIndexMap = new Map();
  /** @type {Map<string, { packName: string, docType: "Item" | "RollTable" | "JournalEntry", labelKey: string, indexMap: Map<string, VirtualGenericIndexDocument> }>} */
  let preparedGenericPacks = new Map();
  /** @type {VirtualSearchItemSpec[]} */
  let preparedQuickSpecs = [];
  /** @type {Array<{ source: string, library: "official" | "third-party" | "ours" }>} */
  let preparedUsedSources = [];
  /** @type {Map<string, SourceCatalogEntry>} */
  let preparedSourceCatalog = createSourceCatalogLookup([]);
  let preparedLang = "en";

  /** @type {Map<string, Promise<unknown>>} */
  const inflightMonsterImports = new Map();

  const qiBridge = createQuickInsertBridge({
    markerProp: "neptunium",
    getQuickInsert,
  });

  const tsBridge = createTruesightPackBridge({
    providerId: PROVIDER_ID,
    getTruesightCatalog: () => /** @type {TruesightCatalogApiLike | undefined} */ (getTruesightApi()?.catalog),
  });

  /**
   * Locate an already-imported visible World Document carrying matching `flags.neptunium`.
   * @param {EntityType} prop
   * @param {string} key
   * @param {string | null} [preferredSnapshotId]
   * @returns {{ uuid: string, id: string, document: WorldNeptuniumDocLike } | null}
   */
  function findExistingWorldDocument(prop, key, preferredSnapshotId = null) {
    if (!key) return null;
    if (typeof importer.findExistingWorldDocument === "function") {
      return /** @type {{ uuid: string, id: string, document: WorldNeptuniumDocLike } | null} */ (
        importer.findExistingWorldDocument(prop, key, preferredSnapshotId, { includeHidden: false })
      );
    }
    const docType = getEntityDocumentName(prop);
    const docs = collectionValues(getWorldCollection(docType));
    /** @type {{ uuid: string, id: string, document: WorldNeptuniumDocLike } | null} */
    let fallback = null;

    for (const rawDoc of docs) {
      if (!rawDoc || typeof rawDoc !== "object") continue;
      const doc = /** @type {WorldNeptuniumDocLike} */ (rawDoc);
      if (doc.visible === false) continue;
      const npFlags = doc.flags?.neptunium;
      if (!npFlags || npFlags.prop !== prop || npFlags.key !== key) continue;
      const id = String(doc.id ?? doc._id ?? "");
      const uuid = typeof doc.uuid === "string" && doc.uuid ? doc.uuid : (id ? `${docType}.${id}` : "");
      if (!uuid) continue;
      const match = { uuid, id, document: doc };
      if (preferredSnapshotId && npFlags.snapshotId === preferredSnapshotId) {
        return match;
      }
      if (!fallback) {
        fallback = match;
      }
    }

    return fallback;
  }

  /**
   * Build a `VirtualSearchItemSpec` for any supported snapshot index entry (spell, monster, or M5/M6 generic entity).
   * @param {EntityType} prop
   * @param {SpellIndexEntry | MonsterIndexEntry | GenericEntityIndexEntry} entry
   * @param {VirtualSpellIndexDocument | VirtualMonsterIndexDocument | VirtualGenericIndexDocument} shaped
   * @param {string} snapshotId
   * @param {SpellDisplayNameMode} nameMode
   * @param {ReadonlyMap<string, SourceCatalogEntry>} sourceCatalog
   * @param {string} lang
   * @returns {VirtualSearchItemSpec}
   */
  function buildQuickSpec(prop, entry, shaped, snapshotId, nameMode, sourceCatalog, lang) {
    const isMonster = prop === "monster";
    const isSpell = prop === "spell";
    const packMeta = VIRTUAL_PACK_BY_PROP[prop] ?? VIRTUAL_PACK_BY_PROP.item;
    const docType = packMeta.docType;
    const collection = packMeta.collection;
    const packName = packMeta.packName;
    const packLabel = localize(packMeta.labelKey);
    const sourceInfo = resolveSourceDisplay(entry.source, sourceCatalog, { lang });
    const englishHint = nameMode === "zh" && entry.englishName && entry.englishName !== shaped.name
      ? entry.englishName
      : "";
    const tagline = [packLabel, sourceInfo.abbreviation, englishHint].filter(Boolean).join(" · ");

    let detailTooltip;
    if (isMonster) {
      const mEntry = /** @type {MonsterIndexEntry} */ (entry);
      detailTooltip = [mEntry.cr ? `CR ${mEntry.cr}` : "", mEntry.type, sourceInfo.tooltip]
        .filter(Boolean)
        .join(" · ");
    } else if (isSpell) {
      const sEntry = /** @type {SpellIndexEntry} */ (entry);
      const levelText = sEntry.level === 0
        ? localize("NEPTUNIUM.Spell.Cantrip")
        : localize("NEPTUNIUM.Spell.LevelN", { level: sEntry.level });
      detailTooltip = [levelText, sourceInfo.tooltip].filter(Boolean).join(" · ");
    } else {
      const gEntry = /** @type {GenericEntityIndexEntry} */ (entry);
      detailTooltip = [
        localize(`NEPTUNIUM.Entity.${prop}`),
        gEntry.className ?? "",
        typeof gEntry.level === "number" ? `Lv ${gEntry.level}` : "",
        gEntry.rarity && gEntry.rarity !== "none" ? gEntry.rarity : "",
        sourceInfo.tooltip,
      ]
        .filter(Boolean)
        .join(" · ");
    }

    const targetTab = isMonster ? "monsters" : (isSpell ? "spells" : prop);

    return {
      id: shaped._id,
      uuid: shaped.uuid,
      name: shaped.name,
      originalName: shaped.originalName ?? null,
      documentType: docType,
      subType: shaped.type,
      img: shaped.img,
      collection,
      packName,
      packLabel,
      system: shaped.system,
      flags: shaped.flags,
      revisionKey: `${snapshotId}|${nameMode}|${shaped.name}|${shaped.img}`,
      extraProps: {
        snapshotId,
        neptuniumKey: entry.key,
        neptuniumProp: prop,
      },
      getDragData() {
        const existingActor = isMonster
          ? findExistingWorldDocument("monster", entry.key, snapshotId)
          : null;
        return buildNeptuniumDragData({
          prop,
          key: entry.key,
          uuid: shaped.uuid,
          snapshotId,
          existingWorldActorUuid: existingActor?.uuid ?? null,
        });
      },
      getIcon() {
        if (isMonster) return '<i class="fa-solid fa-dragon entity-icon"></i>';
        if (isSpell) return '<i class="fa-solid fa-book-sparkles entity-icon"></i>';
        if (docType === "RollTable") return '<i class="fa-solid fa-table-list entity-icon"></i>';
        if (docType === "JournalEntry") return '<i class="fa-solid fa-book-open entity-icon"></i>';
        return '<i class="fa-solid fa-suitcase entity-icon"></i>';
      },
      getJournalLink() {
        const existing = findExistingWorldDocument(prop, entry.key, snapshotId);
        if (existing?.uuid) {
          return `@UUID[${existing.uuid}]{${shaped.name}}`;
        }
        return shaped.name;
      },
      getScript() {
        return `game.modules.get("neptunium")?.api?.openBrowser({ tab: "${targetTab}", key: ${JSON.stringify(entry.key)} })`;
      },
      getTagline() {
        return tagline;
      },
      getTooltip() {
        return detailTooltip || tagline;
      },
      async show() {
        await openBrowser({
          tab: targetTab,
          key: entry.key,
        });
      },
      async get() {
        if (isMonster) {
          const existing = findExistingWorldDocument("monster", entry.key, snapshotId);
          if (existing?.document) return existing.document;
          const { record } = await importer.loadMonsterRecordForKey(
            entry.key,
            /** @type {MonsterIndexEntry} */ (entry),
          );
          const prepared = await importer.prepareMonsterDocument(record, { snapshotId });
          sanitizeVirtualProvenance(prepared.document);
          const dropTargets = getDocumentDropTargets("Actor");
          const Ctor = /** @type {(new (data: Record<string, unknown>) => unknown) | undefined} */ (dropTargets[0]);
          return typeof Ctor === "function" ? new Ctor(/** @type {Record<string, unknown>} */ (/** @type {unknown} */ (prepared.document))) : prepared.document;
        }
        if (isSpell) {
          const { record } = await importer.loadRecordForKey(entry.key, /** @type {SpellIndexEntry} */ (entry));
          const prepared = await importer.prepareSpellDocument(record, { snapshotId });
          sanitizeVirtualProvenance(prepared.document);
          const dropTargets = getDocumentDropTargets("Item");
          const Ctor = /** @type {(new (data: Record<string, unknown>) => unknown) | undefined} */ (dropTargets[0]);
          return typeof Ctor === "function" ? new Ctor(/** @type {Record<string, unknown>} */ (/** @type {unknown} */ (prepared.document))) : prepared.document;
        }
        if (typeof importer.loadEntityRecordForKey === "function" && typeof importer.prepareEntityDocument === "function") {
          const { record } = await importer.loadEntityRecordForKey(
            prop,
            entry.key,
            /** @type {GenericEntityIndexEntry} */ (entry),
          );
          const prepared = await importer.prepareEntityDocument(prop, record, {
            snapshotId,
            materializeDependencies: false,
          });
          sanitizeVirtualProvenance(prepared.document);
          const dropTargets = getDocumentDropTargets(docType);
          const Ctor = /** @type {(new (data: Record<string, unknown>) => unknown) | undefined} */ (dropTargets[0]);
          return typeof Ctor === "function" ? new Ctor(/** @type {Record<string, unknown>} */ (/** @type {unknown} */ (prepared.document))) : prepared.document;
        }
        return shaped;
      },
    };
  }

  /**
   * Clear in-memory prepared indexes and partner registrations.
   */
  function resetPreparedData() {
    preparedDatasetKey = "";
    preparedSnapshotId = null;
    preparedUuidMap = new Map();
    preparedSpellById = new Map();
    preparedMonsterById = new Map();
    preparedGenericById = new Map();
    preparedSpellIndexMap = new Map();
    preparedMonsterIndexMap = new Map();
    preparedGenericPacks = new Map();
    preparedQuickSpecs = [];
    preparedUsedSources = [];
    preparedSourceCatalog = createSourceCatalogLookup([]);
  }

  function invalidateCache() {
    syncSeq += 1;
    preparedDatasetKey = "";
  }

  function clearState() {
    syncSeq += 1;
    resetPreparedData();
    qiBridge.clear();
    tsBridge.clear();
    lastSummary = {
      ...lastSummary,
      quickInsertCount: 0,
      truesightRegistered: false,
      publicationCount: 0,
    };
  }

  /**
   * Synchronize Truesight virtual packs (`neptunium.spells`, `neptunium.monsters`) and missing publications.
   * @param {boolean} enabled
   * @returns {{ registered: boolean, publicationCount: number }}
   */
  function applyTruesightSync(enabled) {
    const hasAnyEntries = preparedSpellIndexMap.size > 0
      || preparedMonsterIndexMap.size > 0
      || [...preparedGenericPacks.values()].some(p => p.indexMap.size > 0);
    if (!enabled || !hasAnyEntries) {
      return tsBridge.sync({ enabled: false, packs: [], publications: [] });
    }

    const truesightApi = getTruesightApi();
    const isKnownTerm = buildKnownPublicationChecker(truesightApi);
    /** @type {TruesightPublicationInputLike[]} */
    const publications = buildNeptuniumTruesightPublications(
      preparedUsedSources,
      preparedSourceCatalog,
      { lang: preparedLang, isKnownTerm },
    );

    /** @type {VirtualPackSpec[]} */
    const packs = [];
    if (preparedSpellIndexMap.size > 0) {
      const label = localize("NEPTUNIUM.Ecosystem.SpellPack");
      packs.push({
        collection: NEPTUNIUM_SPELL_PACK_ID,
        documentName: "Item",
        title: label,
        isVisible: () => Boolean(canBrowse()),
        delivery: "fallback",
        metadata: {
          id: NEPTUNIUM_SPELL_PACK_ID,
          name: "spells",
          label,
          type: "Item",
          packageType: "module",
          packageName: PROVIDER_ID,
        },
        index: preparedSpellIndexMap,
        async getDocument(docId) {
          const entry = preparedSpellById.get(docId);
          if (!entry) return null;
          const existing = findExistingWorldDocument("spell", entry.key, preparedSnapshotId);
          if (existing?.document) return existing.document;
          const { record } = await importer.loadRecordForKey(entry.key, entry);
          const prepared = await importer.prepareSpellDocument(record, {
            snapshotId: preparedSnapshotId ?? undefined,
          });
          sanitizeVirtualProvenance(prepared.document);
          return prepared.document;
        },
      });
    }

    if (preparedMonsterIndexMap.size > 0) {
      const label = localize("NEPTUNIUM.Ecosystem.MonsterPack");
      packs.push({
        collection: NEPTUNIUM_MONSTER_PACK_ID,
        documentName: "Actor",
        title: label,
        isVisible: () => Boolean(canBrowse()),
        delivery: "fallback",
        metadata: {
          id: NEPTUNIUM_MONSTER_PACK_ID,
          name: "monsters",
          label,
          type: "Actor",
          packageType: "module",
          packageName: PROVIDER_ID,
        },
        index: preparedMonsterIndexMap,
        async getDocument(docId) {
          const entry = preparedMonsterById.get(docId);
          if (!entry) return null;
          const existing = findExistingWorldDocument("monster", entry.key, preparedSnapshotId);
          if (existing?.document) return existing.document;
          const { record } = await importer.loadMonsterRecordForKey(entry.key, entry);
          const prepared = await importer.prepareMonsterDocument(record, {
            snapshotId: preparedSnapshotId ?? undefined,
          });
          sanitizeVirtualProvenance(prepared.document);
          return prepared.document;
        },
      });
    }

    for (const [collection, packInfo] of preparedGenericPacks.entries()) {
      if (packInfo.indexMap.size === 0) continue;
      const label = localize(packInfo.labelKey);
      packs.push({
        collection,
        documentName: packInfo.docType,
        title: label,
        isVisible: () => Boolean(canBrowse()),
        delivery: "fallback",
        metadata: {
          id: collection,
          name: packInfo.packName,
          label,
          type: packInfo.docType,
          packageType: "module",
          packageName: PROVIDER_ID,
        },
        index: packInfo.indexMap,
        async getDocument(docId) {
          const entry = preparedGenericById.get(docId);
          if (!entry) return null;
          const existing = findExistingWorldDocument(entry.prop, entry.key, preparedSnapshotId);
          if (existing?.document) return existing.document;
          if (typeof importer.loadEntityRecordForKey !== "function" || typeof importer.prepareEntityDocument !== "function") {
            return null;
          }
          const { record } = await importer.loadEntityRecordForKey(entry.prop, entry.key, entry);
          const prepared = await importer.prepareEntityDocument(entry.prop, record, {
            snapshotId: preparedSnapshotId ?? undefined,
            materializeDependencies: false,
          });
          sanitizeVirtualProvenance(prepared.document);
          return prepared.document;
        },
      });
    }

    return tsBridge.sync({
      enabled: true,
      packs,
      publications,
    });
  }

  /**
   * Synchronize Quick Insert and Truesight against current settings and active snapshot.
   * Performs zero network fetches when disabled, forbidden for user, or no partner module / snapshot is active.
   * @param {{ quickInsertOverride?: QuickInsertApiLike }} [options]
   * @returns {Promise<NeptuniumEcosystemSyncSummary>}
   */
  async function syncEcosystem(options = {}) {
    const seq = ++syncSeq;
    const run = async () => {
      const browseAllowed = Boolean(canBrowse());
      const settings = getSettings();
      const scope = parseGlobalSearchScope(
        settings.globalSearchEntities,
        settings.globalSearchLibraries,
      );
      const hasQuickInsert = Boolean(options.quickInsertOverride || getQuickInsert())
        || (typeof game !== "undefined" && Boolean(game?.modules?.get?.("quick-insert")?.active));
      const hasTruesight = Boolean(getTruesightApi()?.catalog);

      if (!browseAllowed || !scope.enabled || (!hasQuickInsert && !hasTruesight)) {
        resetPreparedData();
        qiBridge.clear();
        const tsRes = applyTruesightSync(false);
        const summary = {
          snapshotId: lastSummary.snapshotId,
          canBrowse: browseAllowed,
          entitiesMode: scope.entitiesMode,
          librariesMode: scope.librariesMode,
          quickInsertCount: 0,
          truesightRegistered: tsRes.registered,
          publicationCount: tsRes.publicationCount,
        };
        if (seq === syncSeq) lastSummary = summary;
        return summary;
      }

      try {
        const ctx = await importer.resolveActiveContext();
        if (seq !== syncSeq) return lastSummary;

        if (!ctx.snapshotId) {
          resetPreparedData();
          qiBridge.clear();
          const tsRes = applyTruesightSync(false);
          const summary = {
            snapshotId: null,
            canBrowse: browseAllowed,
            entitiesMode: scope.entitiesMode,
            librariesMode: scope.librariesMode,
            quickInsertCount: 0,
            truesightRegistered: tsRes.registered,
            publicationCount: tsRes.publicationCount,
          };
          lastSummary = summary;
          return summary;
        }

        const snapshotId = ctx.snapshotId;
        const storePath = ctx.storePath;
        const lang = getLang();
        const reuse = normalizeReuseSettings(settings);
        const nextKey = `${storePath}|${snapshotId}|${settings.defaultNameMode}|${scope.entitiesMode}|${scope.librariesMode}|${lang}|${reuse.localMechanicsReuseMode}|${reuse.reuseLocalVisuals ? "1" : "0"}`;

        if (preparedDatasetKey !== nextKey) {
          const includeGeneric = scope.entitiesMode === "all" && typeof snapshotClient.fetchEntityIndex === "function";
          const [spellEntries, monsterEntries, sourceCatalogEntries, ...genericEntryLists] = await Promise.all([
            scope.includeSpells ? snapshotClient.fetchSpellIndex(storePath, snapshotId) : Promise.resolve([]),
            scope.includeMonsters ? snapshotClient.fetchMonsterIndex(storePath, snapshotId) : Promise.resolve([]),
            typeof snapshotClient.fetchSourceCatalog === "function"
              ? snapshotClient.fetchSourceCatalog(storePath, snapshotId)
              : Promise.resolve([]),
            ...(includeGeneric
              ? BROWSABLE_GENERIC_ENTITY_TYPES.map(prop =>
                  snapshotClient.fetchEntityIndex?.(storePath, snapshotId, prop).catch(() => []) ?? Promise.resolve([]),
                )
              : []),
          ]);
          if (seq !== syncSeq) return lastSummary;

          const scopedSpells = spellEntries.filter(entry => scope.libraries.has(entry.library));
          const scopedMonsters = monsterEntries.filter(entry => scope.libraries.has(entry.library));
          /** @type {GenericEntityIndexEntry[]} */
          const scopedGenerics = [];
          for (const list of genericEntryLists) {
            for (const entry of list) {
              if (!scope.libraries.has(entry.library)) continue;
              const packMeta = VIRTUAL_PACK_BY_PROP[entry.prop];
              if (!packMeta || packMeta.docType === "Actor") continue;
              scopedGenerics.push(entry);
            }
          }

          const batchIconMap = typeof importer.resolveBatchIndexIcons === "function"
            ? await importer.resolveBatchIndexIcons({
                spells: scopedSpells,
                monsters: scopedMonsters,
                generics: scopedGenerics,
                snapshotId,
                storePath,
              })
            : new Map();
          if (seq !== syncSeq) return lastSummary;

          const sourceCatalog = createSourceCatalogLookup(sourceCatalogEntries);
          /** @type {Map<string, { prop: EntityType, key: string }>} */
          const uuidMap = new Map();
          /** @type {Map<string, SpellIndexEntry>} */
          const spellById = new Map();
          /** @type {Map<string, MonsterIndexEntry>} */
          const monsterById = new Map();
          /** @type {Map<string, GenericEntityIndexEntry>} */
          const genericById = new Map();
          /** @type {Map<string, VirtualSpellIndexDocument>} */
          const spellIndexMap = new Map();
          /** @type {Map<string, VirtualMonsterIndexDocument>} */
          const monsterIndexMap = new Map();
          /** @type {Map<string, { packName: string, docType: "Item" | "RollTable" | "JournalEntry", labelKey: string, indexMap: Map<string, VirtualGenericIndexDocument> }>} */
          const genericPacks = new Map();
          /** @type {VirtualSearchItemSpec[]} */
          const quickSpecs = [];
          /** @type {Array<{ source: string, library: "official" | "third-party" | "ours" }>} */
          const usedSources = [];

          for (const entry of scopedSpells) {
            const shaped = reconstructSpellIndexShape(entry, {
              nameMode: settings.defaultNameMode,
              defaultImg: batchIconMap.get(entry.key),
            });
            uuidMap.set(shaped.uuid, { prop: "spell", key: entry.key });
            spellById.set(shaped._id, entry);
            spellIndexMap.set(shaped._id, shaped);
            usedSources.push({ source: entry.source, library: entry.library });
            quickSpecs.push(
              buildQuickSpec("spell", entry, shaped, snapshotId, settings.defaultNameMode, sourceCatalog, lang),
            );
          }

          for (const entry of scopedMonsters) {
            const shaped = reconstructMonsterIndexShape(entry, {
              nameMode: settings.defaultNameMode,
              defaultImg: batchIconMap.get(entry.key),
            });
            uuidMap.set(shaped.uuid, { prop: "monster", key: entry.key });
            monsterById.set(shaped._id, entry);
            monsterIndexMap.set(shaped._id, shaped);
            usedSources.push({ source: entry.source, library: entry.library });
            quickSpecs.push(
              buildQuickSpec("monster", entry, shaped, snapshotId, settings.defaultNameMode, sourceCatalog, lang),
            );
          }

          for (const entry of scopedGenerics) {
            const packMeta = VIRTUAL_PACK_BY_PROP[entry.prop];
            if (!packMeta || packMeta.docType === "Actor") continue;
            const shaped = reconstructGenericEntityIndexShape(entry, {
              nameMode: settings.defaultNameMode,
              defaultImg: batchIconMap.get(entry.key),
            });
            uuidMap.set(shaped.uuid, { prop: entry.prop, key: entry.key });
            genericById.set(shaped._id, entry);
            let packBucket = genericPacks.get(packMeta.collection);
            if (!packBucket) {
              packBucket = {
                packName: packMeta.packName,
                docType: packMeta.docType,
                labelKey: packMeta.labelKey,
                indexMap: new Map(),
              };
              genericPacks.set(packMeta.collection, packBucket);
            }
            packBucket.indexMap.set(shaped._id, shaped);
            usedSources.push({ source: entry.source, library: entry.library });
            quickSpecs.push(
              buildQuickSpec(entry.prop, entry, shaped, snapshotId, settings.defaultNameMode, sourceCatalog, lang),
            );
          }

          preparedDatasetKey = nextKey;
          preparedSnapshotId = snapshotId;
          preparedUuidMap = uuidMap;
          preparedSpellById = spellById;
          preparedMonsterById = monsterById;
          preparedGenericById = genericById;
          preparedSpellIndexMap = spellIndexMap;
          preparedMonsterIndexMap = monsterIndexMap;
          preparedGenericPacks = genericPacks;
          preparedQuickSpecs = quickSpecs;
          preparedUsedSources = usedSources;
          preparedSourceCatalog = sourceCatalog;
          preparedLang = lang;
        }

        const qiCount = qiBridge.syncSpecs(preparedQuickSpecs);
        const tsRes = applyTruesightSync(true);
        lastSummary = {
          snapshotId,
          canBrowse: browseAllowed,
          entitiesMode: scope.entitiesMode,
          librariesMode: scope.librariesMode,
          quickInsertCount: qiCount,
          truesightRegistered: tsRes.registered,
          publicationCount: tsRes.publicationCount,
        };
        return lastSummary;
      } catch (error) {
        if (seq === syncSeq) clearState();
        throw error;
      }
    };

    const pendingSync = run();
    activeSyncPromise = pendingSync;
    try {
      return await pendingSync;
    } finally {
      if (activeSyncPromise === pendingSync) activeSyncPromise = null;
    }
  }

  /**
   * Synchronous handler for `QuickInsert:IndexCompleted`.
   * Re-injects cached virtual specs synchronously when ready, or triggers an async hydration pass once.
   * @param {QuickInsertApiLike} [qiOverride]
   * @returns {number}
   */
  function onQuickInsertIndexCompleted(qiOverride) {
    const settings = getSettings();
    const scope = parseGlobalSearchScope(
      settings.globalSearchEntities,
      settings.globalSearchLibraries,
    );
    if (!canBrowse() || !scope.enabled) {
      return 0;
    }
    if (qiBridge.hasPreparedSpecs()) {
      const injected = qiBridge.reapply(qiOverride);
      lastSummary = { ...lastSummary, quickInsertCount: injected };
      return injected;
    }
    if (!activeSyncPromise) {
      void syncEcosystem({ quickInsertOverride: qiOverride }).catch(() => {});
    }
    return 0;
  }

  /**
   * Install idempotent `fromDropData` interceptors on Foundry `Item`, `Actor`, `RollTable` and `JournalEntry`
   * classes to convert virtual Neptunium entries on demand during drag-and-drop.
   * With libWrapper active the interceptors are registered as Neptunium-owned `MIXED` wrappers.
   * @returns {number}
   */
  function installDropInterceptors() {
    return installDocumentDropInterceptor({
      symbolKey: DROP_SYMBOL_KEY,
      packageId: PROVIDER_ID,
      documentTypes: ["Item", "Actor", "RollTable", "JournalEntry"],
      getTargets: getDocumentDropTargets,
      match(data) {
        return parseNeptuniumDropPayload(data, preparedUuidMap);
      },
      async handle({ matched, DocumentClass }) {
        if (!canBrowse()) {
          notify("warn", localize("NEPTUNIUM.Error.Forbidden"));
          return null;
        }

        try {
          const ctx = await importer.resolveActiveContext();
          const targetSnapshotId = matched.snapshotId || ctx.snapshotId;
          if (!targetSnapshotId) {
            throw new Error(localize("NEPTUNIUM.Snapshot.None"));
          }

          if (matched.prop === "spell") {
            const indexEntry = preparedSpellById.get(buildVirtualEntryId(matched.key)) ?? null;
            const { record } = await importer.loadRecordForKey(matched.key, indexEntry, { snapshotId: targetSnapshotId });
            const prepared = await importer.prepareSpellDocument(record, { snapshotId: targetSnapshotId });
            sanitizeVirtualProvenance(prepared.document);
            if (typeof DocumentClass === "function") {
              const Ctor = /** @type {new (data: Record<string, unknown>) => unknown} */ (DocumentClass);
              return new Ctor(/** @type {Record<string, unknown>} */ (/** @type {unknown} */ (prepared.document)));
            }
            return prepared.document;
          }

          if (matched.prop !== "monster") {
            const loadEntity = importer.loadEntityRecordForKey;
            const prepareEntity = importer.prepareEntityDocument;
            if (typeof loadEntity !== "function" || typeof prepareEntity !== "function") {
              throw new Error(`Unsupported dropped entity type "${matched.prop}".`);
            }
            const docName = getEntityDocumentName(matched.prop);
            if (docName === "RollTable" || docName === "JournalEntry") {
              const existing = findExistingWorldDocument(matched.prop, matched.key, targetSnapshotId);
              if (existing?.document) return existing.document;
              const allowed = docName === "RollTable" ? canCreateWorldTable() : canCreateWorldJournal();
              if (!allowed) {
                notify("warn", localize("NEPTUNIUM.Error.Forbidden"));
                return null;
              }
              const dedupeKey = `${docName}|${targetSnapshotId}|${matched.key}`;
              let pending = inflightMonsterImports.get(dedupeKey);
              if (!pending) {
                pending = (async () => {
                  const again = findExistingWorldDocument(matched.prop, matched.key, targetSnapshotId);
                  if (again?.document) return again.document;
                  const indexEntry = preparedGenericById.get(buildVirtualEntryId(matched.key)) ?? null;
                  const { record } = await loadEntity(matched.prop, matched.key, indexEntry, {
                    snapshotId: targetSnapshotId,
                  });
                  const prepared = await prepareEntity(matched.prop, record, {
                    snapshotId: targetSnapshotId,
                    materializeDependencies: false,
                  });
                  sanitizeVirtualProvenance(prepared.document);
                  if (typeof importer.importEntityData === "function") {
                    return importer.importEntityData(matched.prop, prepared.document, "world");
                  }
                  if (typeof DocumentClass === "function") {
                    const Ctor = /** @type {new (data: Record<string, unknown>) => unknown} */ (DocumentClass);
                    return new Ctor(/** @type {Record<string, unknown>} */ (/** @type {unknown} */ (prepared.document)));
                  }
                  return prepared.document;
                })();
                inflightMonsterImports.set(dedupeKey, pending);
                try {
                  return await pending;
                } finally {
                  if (inflightMonsterImports.get(dedupeKey) === pending) {
                    inflightMonsterImports.delete(dedupeKey);
                  }
                }
              }
              return await pending;
            }
            const indexEntry = preparedGenericById.get(buildVirtualEntryId(matched.key)) ?? null;
            const { record } = await loadEntity(matched.prop, matched.key, indexEntry, {
              snapshotId: targetSnapshotId,
            });
            const prepared = await prepareEntity(matched.prop, record, {
              snapshotId: targetSnapshotId,
              materializeDependencies: true,
            });
            sanitizeVirtualProvenance(prepared.document);
            if (typeof DocumentClass === "function") {
              const Ctor = /** @type {new (data: Record<string, unknown>) => unknown} */ (DocumentClass);
              return new Ctor(/** @type {Record<string, unknown>} */ (/** @type {unknown} */ (prepared.document)));
            }
            return prepared.document;
          }

          const existing = findExistingWorldDocument("monster", matched.key, targetSnapshotId);
          if (existing?.document) {
            return existing.document;
          }

          if (!canCreateWorldActor()) {
            notify("warn", localize("NEPTUNIUM.Error.ActorCreateDenied"));
            return null;
          }

          const dedupeKey = `${targetSnapshotId}|${matched.key}`;
          let pending = inflightMonsterImports.get(dedupeKey);
          if (!pending) {
            pending = (async () => {
              const again = findExistingWorldDocument("monster", matched.key, targetSnapshotId);
              if (again?.document) {
                return again.document;
              }
              const indexEntry = preparedMonsterById.get(buildVirtualEntryId(matched.key)) ?? null;
              const { record } = await importer.loadMonsterRecordForKey(matched.key, indexEntry, { snapshotId: targetSnapshotId });
              const prepared = await importer.prepareMonsterDocument(record, { snapshotId: targetSnapshotId });
              sanitizeVirtualProvenance(prepared.document);
              return importer.importMonsterData(
                prepared.document,
                "world",
                prepared.spellReferences,
                { snapshotId: targetSnapshotId },
              );
            })();
            inflightMonsterImports.set(dedupeKey, pending);
            try {
              return await pending;
            } finally {
              if (inflightMonsterImports.get(dedupeKey) === pending) {
                inflightMonsterImports.delete(dedupeKey);
              }
            }
          }
          return await pending;
        } catch (error) {
          const msg = error instanceof Error ? error.message : String(error);
          console.error(`${PROVIDER_ID} | Failed to handle dropped entry "${matched.key}"`, error);
          notify("error", localize("NEPTUNIUM.Error.DropFailed", { message: msg }));
          return null;
        }
      },
    });
  }

  return {
    syncEcosystem,
    onQuickInsertIndexCompleted,
    installDropInterceptors,
    invalidateCache,
    clearState,
    findExistingWorldDocument,
    getStatusSummary: () => ({ ...lastSummary }),
  };
}
