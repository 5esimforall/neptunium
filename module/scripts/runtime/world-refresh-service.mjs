// @ts-check

import {
  buildWorldDocumentRefreshPlan,
  compareWorldDocumentWithTarget,
  detectExternalAutomationTakeover,
  hasEmbeddedOps,
} from "../domain/world-refresh.mjs";
import { isTopLevelNeptuniumFlags } from "../domain/metadata-guard.mjs";
import { collectionValues } from "./runtime-utils.mjs";

/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellDescriptionLanguage} SpellDescriptionLanguage */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellDisplayNameMode} SpellDisplayNameMode */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellImporter} SpellImporter */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').WorldRefreshApplyItemResult} WorldRefreshApplyItemResult */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').WorldRefreshApplyOptions} WorldRefreshApplyOptions */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').WorldRefreshApplySummary} WorldRefreshApplySummary */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').WorldRefreshDiffStatus} WorldRefreshDiffStatus */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').WorldRefreshDocumentName} WorldRefreshDocumentName */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').WorldRefreshEmbeddedOps} WorldRefreshEmbeddedOps */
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
 * and selective text, mechanics and visual refreshes with per-document error isolation.
 * @param {{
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
   * Default UUID lookup checking live World collections (including Actor embedded items), never compendiums.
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

    return null;
  }

  const lookupDocByUuid = resolveDocumentByUuid ?? defaultResolveDocByUuid;

  /**
   * Reuse import preparation, including native NPC spell embedding. Scan never materializes dependencies;
   * neither scan nor apply hands the refreshed item to a different automation provider.
   * @param {Extract<import('../../../types/foundry-dnd5e.d.ts').SnapshotEntryResolution, {resolved: true}>} identity
   * @param {{ nameMode: SpellDisplayNameMode, descriptionLanguage: SpellDescriptionLanguage,
   *   excludeDocumentUuid: string, materializeDependencies: boolean }} options
   */
  async function prepareTargetDocument({ prop, key, entry, snapshotId }, options) {
    const context = { ...options, snapshotId, externalAutomation: /** @type {const} */ ("excluded") };
    if (prop === "spell") {
      const { record } = await importer.loadRecordForKey(key, /** @type {import('../../../types/snapshot.d.ts').SpellIndexEntry} */ (entry), context);
      return importer.prepareSpellDocument(record, context);
    }
    if (prop === "monster") {
      const { record } = await importer.loadMonsterRecordForKey(key, /** @type {import('../../../types/snapshot.d.ts').MonsterIndexEntry} */ (entry), context);
      const prepared = await importer.prepareMonsterDocument(record, context);
      if (prepared.spellReferences.length && importer.resolveMonsterSpellItems) {
        return { ...prepared, document: await importer.resolveMonsterSpellItems(prepared.document, prepared.spellReferences, context) };
      }
      return prepared;
    }
    if (!importer.loadEntityRecordForKey || !importer.prepareEntityDocument) throw new Error(`Unsupported entity type "${prop}".`);
    const { record } = await importer.loadEntityRecordForKey(prop, key, /** @type {import('../../../types/snapshot.d.ts').GenericEntityIndexEntry} */ (entry), context);
    return importer.prepareEntityDocument(prop, record, context);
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
        if (actor.type === "character" && !isTopLevelNeptuniumFlags(actor.flags?.neptunium)) continue;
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
    if (includeActorItems && docTypes.has("Item")) {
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
    /** @type {Record<WorldRefreshDiffStatus, number>} */
    const counts = { "up-to-date": 0, "text-changed": 0, "mechanics-changed": 0, "visual-changed": 0,
      "multiple-changed": 0, "missing-in-snapshot": 0, unidentified: 0, error: 0 };

    for (const { doc, documentName, parentActorUuid, parentActorName } of candidates) {
      const uuid = resolveDocUuid(doc, documentName, parentActorUuid);
      const flags = doc.flags?.neptunium;
      const origin = isTopLevelNeptuniumFlags(flags) ? flags : null;
      /** @type {WorldRefreshScanEntry} */
      const row = {
        uuid, id: doc.id ?? doc._id ?? "", name: doc.name || uuid, documentName, documentType: doc.type ?? null,
        parentActorUuid, parentActorName, prop: origin?.prop ?? null, key: origin?.key ?? null,
        source: origin?.source ?? null, rulesEdition: origin?.rulesEdition ?? "unknown",
        claimed: Boolean(origin), existingSnapshotId: origin?.snapshotId ?? null, targetSnapshotId: snapshotId,
        snapshotMismatch: Boolean(origin && origin.snapshotId !== snapshotId), conversionHashMismatch: false,
        identifiedBy: null, status: "unidentified", provenance: null,
        textChanged: false, mechanicsChanged: false, visualChanged: false,
        changes: [], preservedCustomizations: [], skippedReasons: [], error: null,
        externalTakeover: detectExternalAutomationTakeover(doc),
      };
      try {
        const identity = await importer.resolveSnapshotEntryForDocument({ uuid, documentName, flags: doc.flags }, { snapshotId, includeUnclaimed });
        if (!identity.resolved) {
          if (identity.reason === "unclaimed-disabled") continue;
          if (identity.reason === "missing-in-snapshot") row.status = "missing-in-snapshot";
          row.skippedReasons = [identity.reason];
          row.memberStatus = identity.memberStatus;
        } else {
          const { document, provenance } = await prepareTargetDocument(identity, {
            nameMode, descriptionLanguage, excludeDocumentUuid: uuid, materializeDependencies: false,
          });
          Object.assign(row, compareWorldDocumentWithTarget(documentName, doc, document), {
            prop: identity.prop, key: identity.key, source: identity.entry.source, rulesEdition: identity.entry.rulesEdition,
            identifiedBy: identity.via, provenance,
          });
        }
      } catch (err) {
        row.status = "error";
        row.skippedReasons = ["scan-error"];
        row.error = err instanceof Error ? err.message : String(err);
      }
      counts[row.status]++;
      if (!onlyChanged || row.status !== "up-to-date") entries.push(row);
    }

    return { snapshotId, scannedCount: Object.values(counts).reduce((sum, n) => sum + n, 0), entries, counts };
  }

  /**
   * Apply selective controlled refreshes (`text` / `mechanics` / `visual` / `full`) to the selected World document UUIDs.
   * Isolates errors per document so one failure never aborts a batch and re-running is safe & idempotent.
   * @param {WorldRefreshApplyOptions} options
   * @returns {Promise<WorldRefreshApplySummary>}
   */
  async function applyWorldUpdates(options) {
    if (!getUser()?.isGM) {
      throw new Error(localize("NEPTUNIUM.WorldRefresh.GmOnly"));
    }

    const mode = options?.mode;
    if (mode !== "text" && mode !== "mechanics" && mode !== "visual" && mode !== "full") {
      throw new Error(`Unsupported World refresh mode "${String(mode)}". Expected "text", "mechanics", "visual", or "full".`);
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

        docNameLabel = doc.name?.trim() || uuid;
        resolvedDocName = inferDocumentName(doc, uuid) ?? "Item";
        const resolveIdentity = () => importer.resolveSnapshotEntryForDocument(
          { uuid, documentName: resolvedDocName, flags: doc.flags }, { snapshotId, includeUnclaimed },
        );
        /** @param {string} reason */
        const skip = reason => skipped.push({
          uuid, name: docNameLabel, documentName: resolvedDocName, key: resolvedKey, outcome: "skipped",
          appliedPaths: [], preservedCustomizations: [], skippedReasons: [reason], error: null,
        });

        const identity = await resolveIdentity();
        if (!identity.resolved) {
          skip(identity.reason);
          continue;
        }
        resolvedKey = identity.key;
        const { document } = await prepareTargetDocument(identity, {
          nameMode, descriptionLanguage, excludeDocumentUuid: uuid,
          materializeDependencies: materializeDependencies && !detectExternalAutomationTakeover(doc).protectMechanics,
        });

        // Loading group members is asynchronous. Do not write on a revoked recognition or a stale GM edit.
        const current = await resolveIdentity();
        if (!current.resolved || current.prop !== identity.prop || current.key !== identity.key || current.via !== identity.via) {
          skip(current.resolved ? "identity-changed" : current.reason);
          continue;
        }
        const plan = buildWorldDocumentRefreshPlan(resolvedDocName, doc, document, mode, { overwriteBiography });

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
