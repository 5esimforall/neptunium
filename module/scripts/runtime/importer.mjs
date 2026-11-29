// @ts-check

import { normalizeKeyPart, shardBucket } from "../domain/identity.mjs";
import { convertSpellRecord } from "../domain/spell-converter.mjs";
import { applySrdReuse, resolvePackEntryOriginalName, selectCandidatePackIds } from "../domain/srd-reuse.mjs";

/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eSpellDocumentData} Dnd5eSpellDocumentData */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').ImportTargetDescriptor} ImportTargetDescriptor */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SnapshotClient} SnapshotClient */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellConversionOptions} SpellConversionOptions */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellDescriptionLanguage} SpellDescriptionLanguage */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellDisplayNameMode} SpellDisplayNameMode */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellPreviewResult} SpellPreviewResult */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SrdSpellLike} SrdSpellLike */
/** @typedef {import('../../../types/snapshot.d.ts').SpellIndexEntry} SpellIndexEntry */
/** @typedef {import('../../../types/snapshot.d.ts').SpellShardRecord} SpellShardRecord */

/**
 * Iterate values of a Foundry collection or plain iterable safely.
 * @template T
 * @param {unknown} collection
 * @returns {T[]}
 */
function collectionValues(collection) {
  if (!collection || typeof collection !== "object") return [];
  const obj = /** @type {{ values?: () => Iterable<T>, contents?: T[], [Symbol.iterator]?: () => Iterator<T> }} */ (collection);
  if (typeof obj.values === "function") return [...obj.values()];
  if (Array.isArray(obj.contents)) return obj.contents;
  if (typeof obj[Symbol.iterator] === "function") return [.../** @type {Iterable<T>} */ (collection)];
  return [];
}

/**
 * Create an on-demand spell loader, SRD reuse resolver, and Foundry Item importer.
 * @param {{
 *   snapshotClient: SnapshotClient,
 *   getSettings: () => {
 *     activeSnapshotId: string | null,
 *     snapshotStorePath: string,
 *     defaultNameMode: SpellDisplayNameMode,
 *     defaultDescriptionLanguage: SpellDescriptionLanguage,
 *     reuseOfficialSrd: boolean,
 *   },
 *   getPacks?: () => unknown,
 *   getActors?: () => unknown,
 *   getUser?: () => { id?: string, isGM?: boolean } | null | undefined,
 *   canCreateWorldItem?: () => boolean,
 *   createItem?: (data: Record<string, unknown>, context?: Record<string, unknown>) => Promise<unknown>,
 *   localize?: (key: string) => string,
 * }} deps
 */
export function createSpellImporter(deps) {
  const {
    snapshotClient,
    getSettings,
    getPacks = () => globalThis.game?.packs,
    getActors = () => globalThis.game?.actors,
    getUser = () => globalThis.game?.user,
    canCreateWorldItem = () => {
      const user = getUser();
      if (user?.isGM) return true;
      return Boolean(globalThis.Item?.canUserCreate?.(user));
    },
    createItem = (data, context) => {
      const ItemCls = globalThis.Item;
      if (!ItemCls?.create) {
        throw new Error("Foundry Item.create API is unavailable.");
      }
      return ItemCls.create(data, context);
    },
    localize = key => globalThis.game?.i18n?.localize?.(key) ?? key,
  } = deps;

  /** @type {Map<string, Map<string, string>>} */
  const srdPackNameIndexCache = new Map();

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
   * Build and cache `(normalizedOriginalName -> docId)` index for an official compendium pack.
   * @param {FoundryPackLike} pack
   * @returns {Promise<Map<string, string>>}
   */
  async function getPackLookup(pack) {
    const existing = srdPackNameIndexCache.get(pack.collection);
    if (existing) return existing;

    /** @type {Map<string, string>} */
    const lookup = new Map();
    if (typeof pack.getIndex === "function") {
      const index = await pack.getIndex({
        fields: ["flags.babele.originalName", "system.identifier"],
      });
      const rows = index instanceof Map ? [...index.values()] : [...index.values()];
      for (const row of rows) {
        const original = normalizeKeyPart(resolvePackEntryOriginalName(row));
        if (original && row._id && !lookup.has(original)) {
          lookup.set(original, row._id);
        }
      }
    }
    srdPackNameIndexCache.set(pack.collection, lookup);
    return lookup;
  }

  /**
   * Find an official SRD compendium spell matching `record.identity.rulesEdition` and `englishName`.
   * Fetches only the matched single compendium document on hit.
   * @param {SpellShardRecord} record
   * @returns {Promise<SrdSpellLike | null>}
   */
  async function findOfficialSrdSpell(record) {
    const englishName = normalizeKeyPart(record.identity.englishName);
    if (!englishName || record.identity.rulesEdition === "unknown") {
      return null;
    }

    const packs = collectionValues(/** @type {unknown} */ (getPacks()));
    /** @type {Map<string, FoundryPackLike>} */
    const packMap = new Map();
    for (const pack of packs) {
      if (pack?.collection && pack.documentName === "Item") {
        packMap.set(pack.collection, /** @type {FoundryPackLike} */ (pack));
      }
    }

    const candidates = selectCandidatePackIds(record.identity.rulesEdition, packMap.keys());
    for (const packId of candidates) {
      const pack = packMap.get(packId);
      if (!pack || typeof pack.getDocument !== "function") continue;
      const lookup = await getPackLookup(pack);
      const docId = lookup.get(englishName);
      if (!docId) continue;
      const doc = await pack.getDocument(docId);
      if (doc) return doc;
    }
    return null;
  }

  /**
   * Load the shard record for `key` from the active snapshot on demand.
   * @param {string} key
   * @param {SpellIndexEntry | null} [indexEntry]
   * @returns {Promise<{ record: SpellShardRecord, snapshotId: string }>}
   */
  async function loadRecordForKey(key, indexEntry = null) {
    const { snapshotId, storePath } = await resolveActiveContext();
    if (!snapshotId) {
      throw new Error("No active Neptunium snapshot is configured.");
    }
    const bucket = indexEntry?.bucket ?? shardBucket(key);
    const record = await snapshotClient.fetchSpellRecord(storePath, snapshotId, key, bucket);
    if (!record) {
      throw new Error(`Spell "${key}" was not found in snapshot "${snapshotId}" (bucket ${bucket}).`);
    }
    return { record, snapshotId };
  }

  /**
   * Convert a shard record and optionally enrich icon/activities from matching official SRD pack.
   * @param {SpellShardRecord} record
   * @param {Partial<SpellConversionOptions>} [overrides]
   * @returns {Promise<SpellPreviewResult>}
   */
  async function prepareSpellDocument(record, overrides = {}) {
    const settings = getSettings();
    const { snapshotId } = overrides.snapshotId
      ? { snapshotId: overrides.snapshotId }
      : await resolveActiveContext();
    if (!snapshotId) {
      throw new Error("No active Neptunium snapshot is configured.");
    }

    const converted = convertSpellRecord(record, {
      snapshotId,
      nameMode: overrides.nameMode ?? settings.defaultNameMode,
      descriptionLanguage: overrides.descriptionLanguage ?? settings.defaultDescriptionLanguage,
      defaultImg: overrides.defaultImg,
    });

    if (!settings.reuseOfficialSrd) {
      return {
        ...converted,
        srdReused: false,
        srdSourceUuid: null,
      };
    }

    const srdDoc = await findOfficialSrdSpell(record);
    if (!srdDoc) {
      return {
        ...converted,
        srdReused: false,
        srdSourceUuid: null,
      };
    }

    const reused = applySrdReuse(converted.document, srdDoc, {
      ignoreSrdActivities: record.sideData?.ignoreSrdActivities,
      ignoreSrdEffects: record.sideData?.ignoreSrdEffects,
    });

    return {
      document: reused.document,
      warnings: converted.warnings,
      degraded: converted.degraded,
      srdReused: reused.reusedActivities || reused.reusedIcon,
      srdSourceUuid: reused.srdSourceUuid,
    };
  }

  /**
   * Enumerate available import destinations (`world`, owned Actors, unlocked GM Item packs).
   * @returns {ImportTargetDescriptor[]}
   */
  function listImportTargets() {
    /** @type {ImportTargetDescriptor[]} */
    const targets = [];
    const user = getUser();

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

    if (user?.isGM) {
      const packs = /** @type {FoundryPackLike[]} */ (collectionValues(getPacks()));
      const unlockedPacks = packs
        .filter(pack => pack?.collection && pack.documentName === "Item" && !pack.locked)
        .sort((a, b) => String(a.metadata?.label ?? a.title ?? a.collection)
          .localeCompare(String(b.metadata?.label ?? b.title ?? b.collection)));
      for (const pack of unlockedPacks) {
        const packLabel = pack.metadata?.label ?? pack.title ?? pack.collection;
        targets.push({
          id: `pack:${pack.collection}`,
          kind: "pack",
          packId: pack.collection,
          label: `${localize("NEPTUNIUM.Target.PackPrefix")}: ${packLabel}`,
        });
      }
    }

    return targets;
  }

  /**
   * Materialize converted spell document data into a World Item, owned Actor, or unlocked Compendium.
   * @param {Dnd5eSpellDocumentData} documentData
   * @param {string} [targetId]
   * @returns {Promise<unknown>}
   */
  async function importSpellData(documentData, targetId = "world") {
    const payload = /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (structuredClone(documentData)));

    if (!targetId || targetId === "world") {
      if (!canCreateWorldItem()) {
        throw new Error("Current user does not have permission to create world Items.");
      }
      return createItem(payload, { keepEmbeddedIds: true });
    }

    if (targetId.startsWith("actor:")) {
      const actorId = targetId.slice("actor:".length);
      const actors = /** @type {FoundryActorLike[]} */ (collectionValues(getActors()));
      const actor = actors.find(entry => entry?.id === actorId);
      if (!actor || !actor.isOwner) {
        throw new Error(`Owned actor "${actorId}" not found.`);
      }
      const created = await actor.createEmbeddedDocuments("Item", [payload], { keepEmbeddedIds: true });
      return Array.isArray(created) ? (created[0] ?? created) : created;
    }

    if (targetId.startsWith("pack:")) {
      if (!getUser()?.isGM) {
        throw new Error("Only GMs may import spells into a compendium pack.");
      }
      const packId = targetId.slice("pack:".length);
      const packs = /** @type {FoundryPackLike[]} */ (collectionValues(getPacks()));
      const pack = packs.find(entry => entry?.collection === packId);
      if (!pack || pack.documentName !== "Item" || pack.locked) {
        throw new Error(`Unlocked Item compendium "${packId}" is unavailable.`);
      }
      return createItem(payload, { pack: packId, keepEmbeddedIds: true });
    }

    throw new Error(`Unsupported import target "${targetId}".`);
  }

  return {
    resolveActiveContext,
    findOfficialSrdSpell,
    loadRecordForKey,
    prepareSpellDocument,
    listImportTargets,
    importSpellData,
  };
}
