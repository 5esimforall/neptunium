// @ts-check

import {
  buildWorldDocumentRefreshPlan,
  compareWorldDocumentWithTarget,
  detectExternalAutomationTakeover,
  hasEmbeddedOps,
  unwrapDocumentObject,
} from "../domain/world-refresh.mjs";
import { collectionValues } from "./runtime-utils.mjs";

/** @typedef {import('../../../types/correspondence.d.ts').CorrespondenceTier} CorrespondenceTier */
/** @typedef {import('../../../types/fiveetools.d.ts').EntityType} EntityType */
/** @typedef {import('../../../types/fiveetools.d.ts').RulesEdition} RulesEdition */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SnapshotClient} SnapshotClient */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellDescriptionLanguage} SpellDescriptionLanguage */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellDisplayNameMode} SpellDisplayNameMode */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellImporter} SpellImporter */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').WorldRefreshApplyItemResult} WorldRefreshApplyItemResult */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').WorldRefreshApplyOptions} WorldRefreshApplyOptions */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').WorldRefreshApplySummary} WorldRefreshApplySummary */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').WorldRefreshDiffStatus} WorldRefreshDiffStatus */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').WorldRefreshDocumentName} WorldRefreshDocumentName */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').WorldRefreshEmbeddedOps} WorldRefreshEmbeddedOps */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').WorldRefreshMode} WorldRefreshMode */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').WorldRefreshScanEntry} WorldRefreshScanEntry */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').WorldRefreshScanOptions} WorldRefreshScanOptions */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').WorldRefreshScanResult} WorldRefreshScanResult */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').WorldRefreshService} WorldRefreshService */

/** @type {readonly WorldRefreshDocumentName[]} */
const DEFAULT_DOCUMENT_TYPES = Object.freeze(["Item", "Actor", "RollTable", "JournalEntry"]);

/**
 * @typedef {{
 *   id?: string,
 *   _id?: string,
 *   uuid?: string,
 *   name?: string,
 *   type?: string,
 *   documentName?: string,
 *   parent?: { uuid?: string, id?: string, _id?: string, name?: string } | null,
 *   items?: unknown,
 *   flags?: Record<string, unknown>,
 *   toObject?: (source?: boolean) => Record<string, unknown>,
 *   update?: (data: Record<string, unknown>, context?: Record<string, unknown>) => Promise<unknown>,
 *   createEmbeddedDocuments?: (embeddedName: string, data: Record<string, unknown>[], context?: Record<string, unknown>) => Promise<unknown>,
 *   updateEmbeddedDocuments?: (embeddedName: string, updates: Record<string, unknown>[], context?: Record<string, unknown>) => Promise<unknown>,
 *   deleteEmbeddedDocuments?: (embeddedName: string, ids: string[], context?: Record<string, unknown>) => Promise<unknown>,
 * }} FoundryLiveDocLike
 */

/**
 * Resolve a live document's canonical UUID cleanly (supporting both top-level and Actor-embedded items).
 * @param {FoundryLiveDocLike} doc
 * @param {WorldRefreshDocumentName} docName
 * @param {string | null} [parentActorUuid]
 * @returns {string}
 */
function resolveDocUuid(doc, docName, parentActorUuid = null) {
  if (typeof doc.uuid === "string" && doc.uuid.trim()) return doc.uuid.trim();
  const id = typeof doc.id === "string" && doc.id.trim()
    ? doc.id.trim()
    : (typeof doc._id === "string" ? doc._id.trim() : "");
  if (parentActorUuid && id) return `${parentActorUuid}.${docName}.${id}`;
  return id ? `${docName}.${id}` : "";
}

/**
 * Infer `WorldRefreshDocumentName` from a live Foundry document or its UUID string.
 * @param {FoundryLiveDocLike | null | undefined} doc
 * @param {string} uuid
 * @returns {WorldRefreshDocumentName | null}
 */
function inferDocumentName(doc, uuid) {
  const dn = doc?.documentName;
  if (dn === "Item" || dn === "Actor" || dn === "RollTable" || dn === "JournalEntry") return dn;
  if (/\.Item\.[^.]+$/.test(uuid) || uuid.startsWith("Item.")) return "Item";
  if (uuid.startsWith("Actor.")) return "Actor";
  if (uuid.startsWith("RollTable.")) return "RollTable";
  if (uuid.startsWith("JournalEntry.")) return "JournalEntry";
  return null;
}

/**
 * Extract valid `flags.neptunium` identity fields from a plain document object, if present.
 * @param {Record<string, unknown>} plain
 * @returns {{ key: string, prop: EntityType, snapshotId: string | null, source: string | null, rulesEdition: RulesEdition } | null}
 */
function extractClaimedFlags(plain) {
  const flags = plain.flags && typeof plain.flags === "object" ? /** @type {Record<string, unknown>} */ (plain.flags) : null;
  const np = flags?.neptunium && typeof flags.neptunium === "object"
    ? /** @type {Record<string, unknown>} */ (flags.neptunium)
    : null;
  if (!np) return null;
  const key = typeof np.key === "string" && np.key.trim() ? np.key.trim() : "";
  const prop = typeof np.prop === "string" && np.prop.trim() ? /** @type {EntityType} */ (np.prop.trim()) : null;
  if (!key || !prop) return null;
  const snapshotId = typeof np.snapshotId === "string" && np.snapshotId.trim() ? np.snapshotId.trim() : null;
  const source = typeof np.source === "string" && np.source.trim() ? np.source.trim() : null;
  const rawEd = np.rulesEdition;
  /** @type {RulesEdition} */
  const rulesEdition = rawEd === "2014" || rawEd === "2024" ? rawEd : "unknown";
  return { key, prop, snapshotId, source, rulesEdition };
}

/**
 * Build an empty status count table covering all 6 `WorldRefreshDiffStatus` variants.
 * @returns {Record<WorldRefreshDiffStatus, number>}
 */
function createEmptyStatusCounts() {
  return {
    "up-to-date": 0,
    "text-changed": 0,
    "mechanics-changed": 0,
    "both-changed": 0,
    "missing-in-snapshot": 0,
    ambiguous: 0,
  };
}

/**
 * Apply embedded create/update/delete operations cleanly to a live Foundry Document.
 * @param {FoundryLiveDocLike} doc
 * @param {"ActiveEffect" | "Item" | "TableResult" | "JournalEntryPage"} embeddedName
 * @param {WorldRefreshEmbeddedOps} ops
 */
async function applyEmbeddedOps(doc, embeddedName, ops) {
  if (!hasEmbeddedOps(ops)) return;
  if (ops.deleteIds.length > 0 && typeof doc.deleteEmbeddedDocuments === "function") {
    await doc.deleteEmbeddedDocuments(embeddedName, [...ops.deleteIds]);
  }
  if (ops.update.length > 0 && typeof doc.updateEmbeddedDocuments === "function") {
    await doc.updateEmbeddedDocuments(embeddedName, structuredClone(ops.update));
  }
  if (ops.create.length > 0 && typeof doc.createEmbeddedDocuments === "function") {
    const createCtx = embeddedName === "Item"
      ? { keepId: true, neptuniumSkipExternalHandover: true }
      : { keepId: true };
    await doc.createEmbeddedDocuments(embeddedName, structuredClone(ops.create), createCtx);
  }
}

/**
 * Create the M7 runtime World Refresh service supporting dry-run snapshot diff scans
 * and selective 3-dimension (`text` / `mechanics` / `full`) controlled refreshes with per-document error isolation.
 * @param {{
 *   snapshotClient: SnapshotClient,
 *   importer: SpellImporter,
 *   getSettings: () => {
 *     activeSnapshotId: string | null,
 *     snapshotStorePath: string,
 *     defaultNameMode: SpellDisplayNameMode,
 *     defaultDescriptionLanguage: SpellDescriptionLanguage,
 *   },
 *   getUser?: () => { isGM?: boolean } | null | undefined,
 *   getWorldCollections?: () => {
 *     items?: unknown,
 *     actors?: unknown,
 *     tables?: unknown,
 *     journal?: unknown,
 *   },
 *   resolveDocumentByUuid?: (uuid: string) => Promise<FoundryLiveDocLike | null>,
 *   localize?: (key: string, data?: Record<string, unknown>) => string,
 * }} deps
 * @returns {WorldRefreshService}
 */
export function createWorldRefreshService(deps) {
  const {
    snapshotClient,
    importer,
    getSettings,
    getUser = () => (typeof game !== "undefined" ? game.user : undefined),
    getWorldCollections = () => (typeof game !== "undefined"
      ? { items: game.items, actors: game.actors, tables: game.tables, journal: game.journal }
      : {}),
    resolveDocumentByUuid,
    localize = key => key,
  } = deps;

  /**
   * Default UUID lookup checking live World collections (including Actor embedded items) before `fromUuid`.
   * @param {string} uuid
   * @returns {Promise<FoundryLiveDocLike | null>}
   */
  async function defaultResolveDocByUuid(uuid) {
    const collections = getWorldCollections();
    const topChecks = [
      { docName: /** @type {WorldRefreshDocumentName} */ ("Item"), list: collectionValues(collections.items) },
      { docName: /** @type {WorldRefreshDocumentName} */ ("Actor"), list: collectionValues(collections.actors) },
      { docName: /** @type {WorldRefreshDocumentName} */ ("RollTable"), list: collectionValues(collections.tables) },
      { docName: /** @type {WorldRefreshDocumentName} */ ("JournalEntry"), list: collectionValues(collections.journal) },
    ];

    for (const bucket of topChecks) {
      for (const rawDoc of bucket.list) {
        const doc = /** @type {FoundryLiveDocLike} */ (rawDoc);
        if (resolveDocUuid(doc, bucket.docName) === uuid) return doc;
      }
    }

    // Check embedded items on World Actors (e.g. `Actor.<actorId>.Item.<itemId>`)
    if (uuid.includes(".Item.")) {
      for (const rawActor of collectionValues(collections.actors)) {
        const actor = /** @type {FoundryLiveDocLike} */ (rawActor);
        const actorUuid = resolveDocUuid(actor, "Actor");
        for (const rawItem of collectionValues(actor.items)) {
          const item = /** @type {FoundryLiveDocLike} */ (rawItem);
          if (resolveDocUuid(item, "Item", actorUuid) === uuid) return item;
        }
      }
    }

    if (typeof fromUuid === "function") {
      try {
        const resolved = await fromUuid(uuid);
        return /** @type {FoundryLiveDocLike | null} */ (/** @type {unknown} */ (resolved ?? null));
      } catch {
        return null;
      }
    }
    return null;
  }

  const lookupDocByUuid = resolveDocumentByUuid ?? defaultResolveDocByUuid;

  /**
   * Build a per-run index cache for fast key existence checks across entity types.
   * @param {string} storePath
   * @param {string} snapshotId
   */
  function createRunIndexCache(storePath, snapshotId) {
    /** @type {Map<EntityType, Map<string, Record<string, unknown>>>} */
    const cache = new Map();

    /**
     * @param {EntityType} prop
     * @returns {Promise<Map<string, Record<string, unknown>>>}
     */
    async function getPropMap(prop) {
      const existing = cache.get(prop);
      if (existing) return existing;

      /** @type {Map<string, Record<string, unknown>>} */
      const map = new Map();
      try {
        /** @type {unknown[]} */
        let rows = [];
        if (prop === "spell") {
          rows = await snapshotClient.fetchSpellIndex(storePath, snapshotId);
        } else if (prop === "monster") {
          rows = await snapshotClient.fetchMonsterIndex(storePath, snapshotId);
        } else if (typeof snapshotClient.fetchEntityIndex === "function") {
          rows = await snapshotClient.fetchEntityIndex(storePath, snapshotId, prop);
        }
        for (const row of rows) {
          if (row && typeof row === "object") {
            const rec = /** @type {Record<string, unknown>} */ (row);
            if (typeof rec.key === "string" && rec.key) map.set(rec.key, rec);
          }
        }
      } catch {
        // Missing optional index in older/partial snapshots treats entries as missing cleanly.
      }
      cache.set(prop, map);
      return map;
    }

    return { getPropMap };
  }

  /**
   * Load and prepare a freshly converted target document from the snapshot for `(prop, key)`.
   * @param {{
   *   prop: EntityType,
   *   key: string,
   *   indexEntry: Record<string, unknown> | null,
   *   snapshotId: string,
   *   nameMode: SpellDisplayNameMode,
   *   descriptionLanguage: SpellDescriptionLanguage,
   *   materializeDependencies: boolean,
   * }} params
   * @returns {Promise<Record<string, unknown>>}
   */
  async function prepareTargetDocument(params) {
    const { prop, key, indexEntry, snapshotId, nameMode, descriptionLanguage, materializeDependencies } = params;

    if (prop === "spell") {
      const { record } = await importer.loadRecordForKey(
        key,
        /** @type {import('../../../types/snapshot.d.ts').SpellIndexEntry | null} */ (/** @type {unknown} */ (indexEntry)),
        { snapshotId },
      );
      const prepared = await importer.prepareSpellDocument(record, { snapshotId, nameMode, descriptionLanguage });
      return /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (prepared.document));
    }

    if (prop === "monster") {
      const { record } = await importer.loadMonsterRecordForKey(
        key,
        /** @type {import('../../../types/snapshot.d.ts').MonsterIndexEntry | null} */ (/** @type {unknown} */ (indexEntry)),
        { snapshotId },
      );
      const prepared = await importer.prepareMonsterDocument(record, { snapshotId, nameMode, descriptionLanguage });
      const resolvedDoc = prepared.spellReferences.length > 0 && typeof importer.resolveMonsterSpellItems === "function"
        ? await importer.resolveMonsterSpellItems(prepared.document, prepared.spellReferences, {
            snapshotId,
            nameMode,
            descriptionLanguage,
          })
        : prepared.document;
      return /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (resolvedDoc));
    }

    if (typeof importer.loadEntityRecordForKey !== "function" || typeof importer.prepareEntityDocument !== "function") {
      throw new Error(`Importer does not support entity type "${prop}".`);
    }

    const { record } = await importer.loadEntityRecordForKey(
      prop,
      key,
      /** @type {import('../../../types/snapshot.d.ts').GenericEntityIndexEntry | null} */ (/** @type {unknown} */ (indexEntry)),
      { snapshotId },
    );
    const prepared = await importer.prepareEntityDocument(prop, record, {
      snapshotId,
      nameMode,
      descriptionLanguage,
      materializeDependencies,
    });
    return /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (prepared.document));
  }

  /**
   * Resolve a World document's target snapshot identity (either directly from `flags.neptunium`
   * or via `importer.matchWorldDocumentToSnapshot` when `includeUnclaimed` is enabled).
   * @param {{
   *   plain: Record<string, unknown>,
   *   documentName: WorldRefreshDocumentName,
   *   snapshotId: string,
   *   includeUnclaimed: boolean,
   *   indexCache: ReturnType<typeof createRunIndexCache>,
   * }} params
   */
  async function resolveDocumentTargetIdentity(params) {
    const { plain, documentName, snapshotId, includeUnclaimed, indexCache } = params;
    const claimed = extractClaimedFlags(plain);

    if (claimed) {
      const propMap = await indexCache.getPropMap(claimed.prop);
      const indexEntry = propMap.get(claimed.key) ?? null;
      if (!indexEntry) {
        return {
          kind: /** @type {const} */ ("missing"),
          claimed: true,
          prop: claimed.prop,
          key: claimed.key,
          source: claimed.source,
          rulesEdition: claimed.rulesEdition,
          existingSnapshotId: claimed.snapshotId,
          matchTier: /** @type {CorrespondenceTier | null} */ ("explicit"),
        };
      }
      return {
        kind: /** @type {const} */ ("resolved"),
        claimed: true,
        prop: claimed.prop,
        key: claimed.key,
        source: typeof indexEntry.source === "string" ? indexEntry.source : claimed.source,
        rulesEdition: indexEntry.rulesEdition === "2014" || indexEntry.rulesEdition === "2024"
          ? /** @type {RulesEdition} */ (indexEntry.rulesEdition)
          : claimed.rulesEdition,
        existingSnapshotId: claimed.snapshotId,
        matchTier: /** @type {CorrespondenceTier} */ ("explicit"),
        indexEntry,
      };
    }

    if (!includeUnclaimed || typeof importer.matchWorldDocumentToSnapshot !== "function") {
      return { kind: /** @type {const} */ ("ignored") };
    }

    const match = await importer.matchWorldDocumentToSnapshot(plain, {
      snapshotId,
      documentName,
      allowVisualSibling: false,
    });

    if (match.matched) {
      const cand = match.candidate;
      if (!cand?.key) return { kind: /** @type {const} */ ("ignored") };
      const prop = cand.prop;
      const key = cand.key;
      const propMap = await indexCache.getPropMap(prop);
      const indexEntry = propMap.get(key) ?? null;
      if (!indexEntry) {
        return {
          kind: /** @type {const} */ ("missing"),
          claimed: false,
          prop,
          key,
          source: cand.source,
          rulesEdition: cand.rulesEdition,
          existingSnapshotId: null,
          matchTier: match.tier ?? null,
        };
      }
      return {
        kind: /** @type {const} */ ("resolved"),
        claimed: false,
        prop,
        key,
        source: cand.source,
        rulesEdition: cand.rulesEdition,
        existingSnapshotId: null,
        matchTier: match.tier ?? "strict-identity",
        indexEntry,
      };
    }

    if (match.reason === "ambiguous") {
      return {
        kind: /** @type {const} */ ("ambiguous"),
        claimed: false,
        candidates: (match.candidates ?? [])
          .filter(c => typeof c.key === "string" && c.key)
          .map(c => ({
            key: /** @type {string} */ (c.key),
            prop: c.prop,
            source: c.source,
            rulesEdition: c.rulesEdition,
            englishName: c.englishName,
            chineseName: c.chineseName,
          })),
      };
    }

    return { kind: /** @type {const} */ ("ignored") };
  }

  /**
   * Scan World documents (and optionally Actor-owned embedded items & unclaimed legacy documents)
   * against the target snapshot in strict read-only dry-run mode.
   * @param {WorldRefreshScanOptions} [options]
   * @returns {Promise<WorldRefreshScanResult>}
   */
  async function scanWorldUpdates(options = {}) {
    const ctx = await importer.resolveActiveContext();
    const snapshotId = typeof options.snapshotId === "string" && options.snapshotId.trim()
      ? options.snapshotId.trim()
      : ctx.snapshotId;
    if (!snapshotId) {
      throw new Error(localize("NEPTUNIUM.Snapshot.None"));
    }

    const settings = getSettings();
    const nameMode = options.nameMode ?? settings.defaultNameMode;
    const descriptionLanguage = options.descriptionLanguage ?? settings.defaultDescriptionLanguage;
    const includeActorItems = Boolean(options.includeActorItems);
    const includeUnclaimed = Boolean(options.includeUnclaimed);
    const onlyChanged = Boolean(options.onlyChanged);
    const docTypes = new Set(
      Array.isArray(options.documentTypes) && options.documentTypes.length > 0
        ? options.documentTypes
        : DEFAULT_DOCUMENT_TYPES,
    );

    const collections = getWorldCollections();
    const indexCache = createRunIndexCache(ctx.storePath, snapshotId);

    /** @type {Array<{ doc: FoundryLiveDocLike, documentName: WorldRefreshDocumentName, parentActorUuid: string | null, parentActorName: string | null }>} */
    const candidates = [];

    if (docTypes.has("Item")) {
      for (const raw of collectionValues(collections.items)) {
        candidates.push({
          doc: /** @type {FoundryLiveDocLike} */ (raw),
          documentName: "Item",
          parentActorUuid: null,
          parentActorName: null,
        });
      }
    }
    if (docTypes.has("Actor")) {
      for (const raw of collectionValues(collections.actors)) {
        const actor = /** @type {FoundryLiveDocLike} */ (raw);
        const plain = unwrapDocumentObject(actor);
        const hasClaim = Boolean(extractClaimedFlags(plain));
        if (!hasClaim && plain.type === "character") continue;
        candidates.push({
          doc: actor,
          documentName: "Actor",
          parentActorUuid: null,
          parentActorName: null,
        });
      }
    }
    if (docTypes.has("RollTable")) {
      for (const raw of collectionValues(collections.tables)) {
        candidates.push({
          doc: /** @type {FoundryLiveDocLike} */ (raw),
          documentName: "RollTable",
          parentActorUuid: null,
          parentActorName: null,
        });
      }
    }
    if (docTypes.has("JournalEntry")) {
      for (const raw of collectionValues(collections.journal)) {
        candidates.push({
          doc: /** @type {FoundryLiveDocLike} */ (raw),
          documentName: "JournalEntry",
          parentActorUuid: null,
          parentActorName: null,
        });
      }
    }
    if (includeActorItems) {
      for (const rawActor of collectionValues(collections.actors)) {
        const actor = /** @type {FoundryLiveDocLike} */ (rawActor);
        const actorUuid = resolveDocUuid(actor, "Actor");
        const actorName = typeof actor.name === "string" ? actor.name : actorUuid;
        for (const rawItem of collectionValues(actor.items)) {
          candidates.push({
            doc: /** @type {FoundryLiveDocLike} */ (rawItem),
            documentName: "Item",
            parentActorUuid: actorUuid,
            parentActorName: actorName,
          });
        }
      }
    }

    /** @type {WorldRefreshScanEntry[]} */
    const entries = [];
    const counts = createEmptyStatusCounts();
    let scannedCount = 0;

    for (const item of candidates) {
      const plain = unwrapDocumentObject(item.doc);
      const uuid = resolveDocUuid(item.doc, item.documentName, item.parentActorUuid);
      const id = typeof item.doc.id === "string" ? item.doc.id : (typeof plain._id === "string" ? plain._id : "");
      const docNameText = typeof plain.name === "string" && plain.name.trim() ? plain.name.trim() : uuid;
      const docType = typeof plain.type === "string" ? plain.type : null;

      try {
        const identity = await resolveDocumentTargetIdentity({
          plain,
          documentName: item.documentName,
          snapshotId,
          includeUnclaimed,
          indexCache,
        });

        if (identity.kind === "ignored") continue;
        scannedCount += 1;

        if (identity.kind === "missing") {
          const takeover = detectExternalAutomationTakeover(plain);
          /** @type {WorldRefreshScanEntry} */
          const entry = {
            uuid,
            id,
            documentName: item.documentName,
            documentType: docType,
            name: docNameText,
            parentActorUuid: item.parentActorUuid,
            parentActorName: item.parentActorName,
            prop: identity.prop,
            key: identity.key,
            source: identity.source,
            rulesEdition: identity.rulesEdition,
            existingSnapshotId: identity.existingSnapshotId,
            targetSnapshotId: snapshotId,
            claimed: identity.claimed,
            matchTier: identity.matchTier,
            status: "missing-in-snapshot",
            textChanged: false,
            mechanicsChanged: false,
            visualChanged: false,
            snapshotMismatch: Boolean(identity.existingSnapshotId && identity.existingSnapshotId !== snapshotId),
            conversionHashMismatch: false,
            changes: [],
            preservedCustomizations: takeover.modules.map(m => `external-automation:${m}`),
            skippedReasons: ["missing-in-snapshot"],
            externalTakeover: takeover,
            ambiguousCandidates: [],
            error: null,
          };
          counts["missing-in-snapshot"] += 1;
          entries.push(entry);
          continue;
        }

        if (identity.kind === "ambiguous") {
          const takeover = detectExternalAutomationTakeover(plain);
          /** @type {WorldRefreshScanEntry} */
          const entry = {
            uuid,
            id,
            documentName: item.documentName,
            documentType: docType,
            name: docNameText,
            parentActorUuid: item.parentActorUuid,
            parentActorName: item.parentActorName,
            prop: null,
            key: null,
            source: null,
            rulesEdition: "unknown",
            existingSnapshotId: null,
            targetSnapshotId: snapshotId,
            claimed: false,
            matchTier: null,
            status: "ambiguous",
            textChanged: false,
            mechanicsChanged: false,
            visualChanged: false,
            snapshotMismatch: false,
            conversionHashMismatch: false,
            changes: [],
            preservedCustomizations: takeover.modules.map(m => `external-automation:${m}`),
            skippedReasons: ["ambiguous-correspondence"],
            externalTakeover: takeover,
            ambiguousCandidates: identity.candidates,
            error: null,
          };
          counts.ambiguous += 1;
          entries.push(entry);
          continue;
        }

        const targetDoc = await prepareTargetDocument({
          prop: identity.prop,
          key: identity.key,
          indexEntry: identity.indexEntry,
          snapshotId,
          nameMode,
          descriptionLanguage,
          materializeDependencies: false,
        });

        const comparison = compareWorldDocumentWithTarget(item.documentName, plain, targetDoc);
        counts[comparison.status] += 1;

        if (onlyChanged && comparison.status === "up-to-date" && !comparison.visualChanged) {
          continue;
        }

        entries.push({
          uuid,
          id,
          documentName: item.documentName,
          documentType: docType,
          name: docNameText,
          parentActorUuid: item.parentActorUuid,
          parentActorName: item.parentActorName,
          prop: identity.prop,
          key: identity.key,
          source: identity.source,
          rulesEdition: identity.rulesEdition,
          existingSnapshotId: identity.existingSnapshotId,
          targetSnapshotId: snapshotId,
          claimed: identity.claimed,
          matchTier: identity.matchTier,
          status: comparison.status,
          textChanged: comparison.textChanged,
          mechanicsChanged: comparison.mechanicsChanged,
          visualChanged: comparison.visualChanged,
          snapshotMismatch: comparison.snapshotMismatch,
          conversionHashMismatch: comparison.conversionHashMismatch,
          changes: comparison.changes,
          preservedCustomizations: comparison.preservedCustomizations,
          skippedReasons: comparison.skippedReasons,
          externalTakeover: comparison.externalTakeover,
          ambiguousCandidates: [],
          error: null,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        const claimed = extractClaimedFlags(plain);
        const takeover = detectExternalAutomationTakeover(plain);
        scannedCount += 1;
        counts["missing-in-snapshot"] += 1;
        entries.push({
          uuid,
          id,
          documentName: item.documentName,
          documentType: docType,
          name: docNameText,
          parentActorUuid: item.parentActorUuid,
          parentActorName: item.parentActorName,
          prop: claimed?.prop ?? null,
          key: claimed?.key ?? null,
          source: claimed?.source ?? null,
          rulesEdition: claimed?.rulesEdition ?? "unknown",
          existingSnapshotId: claimed?.snapshotId ?? null,
          targetSnapshotId: snapshotId,
          claimed: Boolean(claimed),
          matchTier: null,
          status: "missing-in-snapshot",
          textChanged: false,
          mechanicsChanged: false,
          visualChanged: false,
          snapshotMismatch: false,
          conversionHashMismatch: false,
          changes: [],
          preservedCustomizations: takeover.modules.map(m => `external-automation:${m}`),
          skippedReasons: ["scan-error"],
          externalTakeover: takeover,
          ambiguousCandidates: [],
          error: msg,
        });
      }
    }

    return {
      snapshotId,
      scannedCount,
      entries,
      counts,
    };
  }

  /**
   * Apply selective controlled refreshes (`text` / `mechanics` / `full`) to the selected World document UUIDs.
   * Isolates errors per document so one failure never aborts a batch and re-running is safe & idempotent.
   * @param {WorldRefreshApplyOptions} options
   * @returns {Promise<WorldRefreshApplySummary>}
   */
  async function applyWorldUpdates(options) {
    if (!getUser()?.isGM) {
      throw new Error(localize("NEPTUNIUM.WorldRefresh.GmOnly"));
    }

    const mode = options?.mode;
    if (mode !== "text" && mode !== "mechanics" && mode !== "full") {
      throw new Error(`Unsupported World refresh mode "${String(mode)}". Expected "text", "mechanics", or "full".`);
    }

    const ctx = await importer.resolveActiveContext();
    const snapshotId = typeof options.snapshotId === "string" && options.snapshotId.trim()
      ? options.snapshotId.trim()
      : ctx.snapshotId;
    if (!snapshotId) {
      throw new Error(localize("NEPTUNIUM.Snapshot.None"));
    }

    const settings = getSettings();
    const nameMode = options.nameMode ?? settings.defaultNameMode;
    const descriptionLanguage = options.descriptionLanguage ?? settings.defaultDescriptionLanguage;
    const includeUnclaimed = Boolean(options.includeUnclaimed);
    const overwriteBiography = Boolean(options.overwriteBiography);
    const materializeDependencies = mode === "mechanics" || mode === "full";

    const uniqueUuids = [...new Set((options.uuids ?? []).map(u => String(u ?? "").trim()).filter(Boolean))];
    const indexCache = createRunIndexCache(ctx.storePath, snapshotId);

    /** @type {WorldRefreshApplyItemResult[]} */
    const updated = [];
    /** @type {WorldRefreshApplyItemResult[]} */
    const skipped = [];
    /** @type {WorldRefreshApplyItemResult[]} */
    const failed = [];

    for (const uuid of uniqueUuids) {
      let docNameLabel = uuid;
      /** @type {WorldRefreshDocumentName} */
      let resolvedDocName = inferDocumentName(null, uuid) ?? "Item";
      /** @type {string | null} */
      let resolvedKey = null;

      try {
        const doc = await lookupDocByUuid(uuid);
        if (!doc) {
          failed.push({
            uuid,
            name: docNameLabel,
            documentName: resolvedDocName,
            key: null,
            outcome: "failed",
            appliedPaths: [],
            preservedCustomizations: [],
            skippedReasons: [],
            error: `World document "${uuid}" could not be found.`,
          });
          continue;
        }

        const plain = unwrapDocumentObject(doc);
        docNameLabel = typeof plain.name === "string" && plain.name.trim() ? plain.name.trim() : uuid;
        resolvedDocName = inferDocumentName(doc, uuid) ?? "Item";

        const identity = await resolveDocumentTargetIdentity({
          plain,
          documentName: resolvedDocName,
          snapshotId,
          includeUnclaimed,
          indexCache,
        });

        if (identity.kind === "ignored") {
          skipped.push({
            uuid,
            name: docNameLabel,
            documentName: resolvedDocName,
            key: null,
            outcome: "skipped",
            appliedPaths: [],
            preservedCustomizations: [],
            skippedReasons: ["unclaimed-or-unmatched"],
            error: null,
          });
          continue;
        }

        if (identity.kind === "missing") {
          resolvedKey = identity.key;
          skipped.push({
            uuid,
            name: docNameLabel,
            documentName: resolvedDocName,
            key: resolvedKey,
            outcome: "skipped",
            appliedPaths: [],
            preservedCustomizations: [],
            skippedReasons: ["missing-in-snapshot"],
            error: null,
          });
          continue;
        }

        if (identity.kind === "ambiguous") {
          skipped.push({
            uuid,
            name: docNameLabel,
            documentName: resolvedDocName,
            key: null,
            outcome: "skipped",
            appliedPaths: [],
            preservedCustomizations: [],
            skippedReasons: ["ambiguous-correspondence"],
            error: null,
          });
          continue;
        }

        resolvedKey = identity.key;

        const targetDoc = await prepareTargetDocument({
          prop: identity.prop,
          key: identity.key,
          indexEntry: identity.indexEntry,
          snapshotId,
          nameMode,
          descriptionLanguage,
          materializeDependencies,
        });

        const plan = buildWorldDocumentRefreshPlan(resolvedDocName, plain, targetDoc, mode, {
          overwriteBiography,
        });

        if (!plan.hasChanges) {
          skipped.push({
            uuid,
            name: docNameLabel,
            documentName: resolvedDocName,
            key: resolvedKey,
            outcome: "skipped",
            appliedPaths: [],
            preservedCustomizations: plan.preservedCustomizations,
            skippedReasons: plan.skippedReasons,
            error: null,
          });
          continue;
        }

        if (Object.keys(plan.documentUpdate).length > 0) {
          if (typeof doc.update !== "function") {
            throw new Error(`Document "${uuid}" does not support update().`);
          }
          await doc.update(structuredClone(plan.documentUpdate));
        }

        await applyEmbeddedOps(doc, "ActiveEffect", plan.effectsOps);
        await applyEmbeddedOps(doc, "Item", plan.embeddedItemOps);
        if (plan.embeddedItemEffectsOps && Object.keys(plan.embeddedItemEffectsOps).length > 0) {
          const liveItems = collectionValues(doc.items);
          for (const [itemId, itemEffectOps] of Object.entries(plan.embeddedItemEffectsOps)) {
            if (!hasEmbeddedOps(itemEffectOps)) continue;
            const liveItem = /** @type {FoundryLiveDocLike | undefined} */ (
              liveItems.find(entry => {
                const candidate = /** @type {FoundryLiveDocLike} */ (entry);
                return candidate?.id === itemId || candidate?._id === itemId;
              })
            );
            if (liveItem) {
              await applyEmbeddedOps(liveItem, "ActiveEffect", itemEffectOps);
            }
          }
        }
        await applyEmbeddedOps(doc, "TableResult", plan.tableResultOps);
        await applyEmbeddedOps(doc, "JournalEntryPage", plan.journalPageOps);

        updated.push({
          uuid,
          name: docNameLabel,
          documentName: resolvedDocName,
          key: resolvedKey,
          outcome: "updated",
          appliedPaths: plan.appliedPaths,
          preservedCustomizations: plan.preservedCustomizations,
          skippedReasons: plan.skippedReasons,
          error: null,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        failed.push({
          uuid,
          name: docNameLabel,
          documentName: resolvedDocName,
          key: resolvedKey,
          outcome: "failed",
          appliedPaths: [],
          preservedCustomizations: [],
          skippedReasons: [],
          error: msg,
        });
      }
    }

    return {
      snapshotId,
      mode,
      total: uniqueUuids.length,
      updated,
      skipped,
      failed,
    };
  }

  return {
    scanWorldUpdates,
    applyWorldUpdates,
  };
}
