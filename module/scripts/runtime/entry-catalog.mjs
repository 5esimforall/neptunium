// @ts-check

import { buildVirtualCompendiumUuid, parseVirtualCompendiumUuid } from "../domain/ecosystem.mjs";
import { ALL_ENTITY_TYPES } from "../domain/identity.mjs";
import { isTopLevelNeptuniumFlags } from "../domain/metadata-guard.mjs";
import { getEntityDocumentName } from "../domain/entity-index.mjs";
import {
  buildSnapshotCorrespondenceIndex,
  buildSourceAliasLookup,
  describeFoundryEntry,
  describeSnapshotEntry,
  matchFoundryToSnapshotIndex,
  readDeclaredRulesEdition,
} from "../domain/entry-correspondence.mjs";
import { classifyCompendiumPack } from "../domain/source-tier.mjs";
import { collectionValues, findWorldNeptuniumDocument } from "./runtime-utils.mjs";

/** @typedef {import('../../../types/compose.d.ts').ComposeMember} ComposeMember */
/** @typedef {SrdSpellLike & { id?: string, visible?: boolean, toObject?: () => SrdSpellLike }} MemberDocument */
/** @typedef {MemberDocument & { testUserPermission?: (user: unknown, permission: "OBSERVER") => boolean }} MemberActor */
/** @typedef {import('../../../types/correspondence.d.ts').ReadonlySourceAliasLookup} ReadonlySourceAliasLookup */
/** @typedef {import('../../../types/correspondence.d.ts').SnapshotCorrespondenceIndex} SnapshotCorrespondenceIndex */
/** @typedef {import('../../../types/correspondence.d.ts').SnapshotEntryDescriptor} SnapshotEntryDescriptor */
/** @typedef {import('../../../types/fiveetools.d.ts').EntityType} EntityType */
/** @typedef {import('../../../types/fiveetools.d.ts').RulesEdition} RulesEdition */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').FoundryPackLike} FoundryPackLike */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SnapshotClient} SnapshotClient */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SrdSpellLike} SrdSpellLike */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').WorldDocumentSnapshotMatchOptions} WorldDocumentSnapshotMatchOptions */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').WorldDocumentSnapshotMatchResult} WorldDocumentSnapshotMatchResult */
/** @typedef {import('../../../types/snapshot.d.ts').GenericEntityIndexEntry} GenericEntityIndexEntry */
/** @typedef {import('../../../types/snapshot.d.ts').MonsterIndexEntry} MonsterIndexEntry */
/** @typedef {import('../../../types/snapshot.d.ts').SpellIndexEntry} SpellIndexEntry */

/** @typedef {import('../../../types/correspondence.d.ts').TruesightCatalogReader} TruesightCatalogReader */

const MAX_SNAPSHOT_CACHE = 4;

/** @param {{ visible?: boolean }} doc */
function isVisible(doc) {
  return doc.visible !== false;
}
/**
 * Store `key -> value` inside a bounded LRU-like Map, evicting oldest entries once `maxSize` is exceeded.
 * @template K, V
 * @param {Map<K, V>} map
 * @param {K} key
 * @param {V} value
 * @param {number} [maxSize]
 */
function setBoundedMapEntry(map, key, value, maxSize = 4) {
  if (map.has(key)) map.delete(key);
  map.set(key, value);
  while (map.size > maxSize) {
    const oldestKey = map.keys().next().value;
    if (oldestKey === undefined) break;
    map.delete(oldestKey);
  }
}

/**
 * Supply visible composition members from Truesight, own world copies by provenance,
 * and snapshot-side indexes for reference binding and legacy reverse lookup.
 * @param {{
 *   snapshotClient: SnapshotClient,
 *   getPacks?: () => unknown,
 *   getItems?: () => unknown,
 *   getActors?: () => unknown,
 *   getTables?: () => unknown,
 *   getJournals?: () => unknown,
 *   getUser?: () => unknown,
 *   lookupVirtualEntry?: (uuid: string) => { prop: EntityType, key: string } | null,
 *   getTruesightCatalog?: () => TruesightCatalogReader | null | undefined,
 *   resolveActiveSnapshotContext?: () => Promise<{ snapshotId: string | null, storePath: string }>,
 * }} deps
 */
export function createEntryCatalog(deps) {
  const {
    snapshotClient,
    getPacks = () => (typeof game !== "undefined" ? game.packs : undefined),
    getItems = () => (typeof game !== "undefined" ? game.items : undefined),
    getActors = () => (typeof game !== "undefined" ? game.actors : undefined),
    getTables = () => (typeof game !== "undefined" ? game.tables : undefined),
    getJournals = () => (typeof game !== "undefined" ? game.journal : undefined),
    getUser = () => (typeof game !== "undefined" ? game.user : undefined),
    lookupVirtualEntry = () => null,
    getTruesightCatalog = () => {
      if (typeof game === "undefined") return null;
      const mod = game.modules?.get?.("truesight");
      return mod?.active && mod.api?.apiVersion === 1 ? mod.api.catalog : null;
    },
    resolveActiveSnapshotContext = async () => ({ snapshotId: null, storePath: "" }),
  } = deps;

  const defaultSourceAliasMap = buildSourceAliasLookup();
  let nextAliasId = 1;
  /** @type {WeakMap<object, number>} */
  const aliasIdMap = new WeakMap([[defaultSourceAliasMap, 1]]);

  /**
   * @param {ReadonlySourceAliasLookup} map
   * @returns {number}
   */
  function getAliasId(map) {
    const existing = aliasIdMap.get(map);
    if (existing) return existing;
    nextAliasId += 1;
    aliasIdMap.set(map, nextAliasId);
    return nextAliasId;
  }

  /** @type {Map<string, Promise<ReadonlySourceAliasLookup>>} */
  const snapshotSourceAliasCache = new Map();

  /** @type {Map<string, Map<EntityType, Promise<SnapshotEntryDescriptor[]>>>} */
  const snapshotEntityDescriptorsCache = new Map();

  /** @type {Map<string, Map<EntityType, Promise<Map<string, SpellIndexEntry | MonsterIndexEntry | GenericEntityIndexEntry>>>>} */
  const snapshotIndexLookupCache = new Map();

  /** @type {Map<string, Promise<SnapshotCorrespondenceIndex>>} */
  const snapshotPoolIndexCache = new Map();

  function invalidateCache() {
    snapshotSourceAliasCache.clear();
    snapshotEntityDescriptorsCache.clear();
    snapshotIndexLookupCache.clear();
    snapshotPoolIndexCache.clear();
  }

  /**
   * @param {"Item" | "Actor" | "RollTable" | "JournalEntry"} docType
   * @returns {unknown}
   */
  function getWorldCollection(docType) {
    if (docType === "Actor") return getActors();
    if (docType === "RollTable") return getTables();
    if (docType === "JournalEntry") return getJournals();
    return getItems();
  }

  /**
   * Locate an existing Neptunium-owned World document matching `(prop, key)`.
   * @param {EntityType} prop
   * @param {string} key
   * @param {string | null} [preferredSnapshotId]
   * @returns {{ uuid: string, id: string, document: Record<string, unknown> } | null}
   */
  function findExistingWorldDocument(prop, key, preferredSnapshotId = null) {
    return findWorldNeptuniumDocument(getWorldCollection, prop, key, preferredSnapshotId);
  }

  /**
   * Read only groups reached from a member seed. A scoped v1 read returns peer UUIDs
   * in groups.members, not necessarily in entries. Never expand by name or source.
   * @param {TruesightCatalogReader | null | undefined} catalog
   * @param {string[]} seeds
   * @param {boolean} [readyOnly] Preserve the C8 legacy matcher's ready-only behavior.
   */
  function readGroupMembers(catalog, seeds, readyOnly = false) {
    /** @type {Map<string, string>} */
    const members = new Map();
    /** @param {string} status @returns {"truesight-failed" | "truesight-unavailable" | "truesight-not-ready" | null} */
    function failure(status) {
      if (status === "ready" || (!readyOnly && status === "unreviewed")) return null;
      if (status === "failed") return "truesight-failed";
      return status === "unavailable" ? "truesight-unavailable" : "truesight-not-ready";
    }
    try {
      if (!catalog) return { members, reason: /** @type {const} */ ("truesight-unavailable") };
      const reason = failure(catalog.getStatus().status);
      if (reason) return { members, reason };
      const view = catalog.read(seeds);
      const readFailure = failure(view.status);
      if (readFailure) return { members, reason: readFailure };
      const keys = new Set();
      for (const seed of seeds) {
        const entry = view.entries.get(seed);
        if (entry?.status === "member" && entry.key) keys.add(entry.key);
      }
      for (const key of keys) {
        for (const uuid of view.groups.get(key)?.members ?? []) members.set(uuid, key);
      }
      return { members, entries: view.entries, reason: null };
    } catch {
      members.clear();
      return { members, reason: /** @type {const} */ ("truesight-failed") };
    }
  }

  /**
   * Resolve `SourceAliasLookup` enriched with the snapshot's `index/sources.json` when available.
   * @param {string} storePath
   * @param {string | null} snapshotId
   * @returns {Promise<ReadonlySourceAliasLookup>}
   */
  function getSnapshotSourceAliasMap(storePath, snapshotId) {
    if (!snapshotId || typeof snapshotClient.fetchSourceCatalog !== "function") {
      return Promise.resolve(defaultSourceAliasMap);
    }
    const cacheKey = `${storePath}::${snapshotId}`;
    let pending = snapshotSourceAliasCache.get(cacheKey);
    if (!pending) {
      pending = Promise.resolve()
        .then(() => snapshotClient.fetchSourceCatalog(storePath, snapshotId))
        .then(entries => (Array.isArray(entries) && entries.length > 0 ? buildSourceAliasLookup(entries) : defaultSourceAliasMap))
        .catch(() => defaultSourceAliasMap);
      setBoundedMapEntry(snapshotSourceAliasCache, cacheKey, pending, MAX_SNAPSHOT_CACHE);
    }
    return pending;
  }

  /**
   * Shared by exact provenance lookup and the Medkit recipe hint.
   * Build and cache a `(key -> indexEntry)` lookup Map for `(storePath, snapshotId, prop)` without loading shards.
   * @param {string} storePath
   * @param {string} snapshotId
   * @param {EntityType} prop
   * @returns {Promise<Map<string, SpellIndexEntry | MonsterIndexEntry | GenericEntityIndexEntry>>}
   */
  function getSnapshotIndexLookup(storePath, snapshotId, prop) {
    const snapCacheKey = `${storePath}::${snapshotId}`;
    let byProp = snapshotIndexLookupCache.get(snapCacheKey);
    if (!byProp) {
      byProp = new Map();
    }
    setBoundedMapEntry(snapshotIndexLookupCache, snapCacheKey, byProp, MAX_SNAPSHOT_CACHE);

    let pending = byProp.get(prop);
    if (!pending) {
      pending = Promise.resolve()
        .then(async () => {
          /** @type {Map<string, SpellIndexEntry | MonsterIndexEntry | GenericEntityIndexEntry>} */
          const map = new Map();
          if (prop === "spell") {
            if (typeof snapshotClient.fetchSpellIndex !== "function") return map;
            const entries = await snapshotClient.fetchSpellIndex(storePath, snapshotId);
            for (const entry of entries) if (entry?.key) map.set(entry.key, entry);
            return map;
          }
          if (prop === "monster") {
            if (typeof snapshotClient.fetchMonsterIndex !== "function") return map;
            const entries = await snapshotClient.fetchMonsterIndex(storePath, snapshotId);
            for (const entry of entries) if (entry?.key) map.set(entry.key, entry);
            return map;
          }
          if (typeof snapshotClient.fetchEntityIndex !== "function") return map;
          const entries = await snapshotClient.fetchEntityIndex(storePath, snapshotId, prop);
          for (const entry of entries) if (entry?.key) map.set(entry.key, entry);
          return map;
        })
        .catch(error => {
          byProp.delete(prop);
          throw error;
        });
      byProp.set(prop, pending);
    }
    return pending;
  }

  /**
   * Build and cache normalized `SnapshotEntryDescriptor[]` for `(storePath, snapshotId, prop)`.
   * @param {string} storePath
   * @param {string} snapshotId
   * @param {EntityType} prop
   * @param {ReadonlySourceAliasLookup} sourceAliasMap
   * @returns {Promise<SnapshotEntryDescriptor[]>}
   */
  function getSnapshotDescriptorsForProp(storePath, snapshotId, prop, sourceAliasMap) {
    const snapCacheKey = `${storePath}::${snapshotId}`;
    let byProp = snapshotEntityDescriptorsCache.get(snapCacheKey);
    if (!byProp) {
      byProp = new Map();
    }
    setBoundedMapEntry(snapshotEntityDescriptorsCache, snapCacheKey, byProp, MAX_SNAPSHOT_CACHE);

    let pending = byProp.get(prop);
    if (!pending) {
      pending = Promise.resolve()
        .then(async () => {
          if (prop === "spell") {
            if (typeof snapshotClient.fetchSpellIndex !== "function") return [];
            const spells = await snapshotClient.fetchSpellIndex(storePath, snapshotId);
            return spells.map(s => describeSnapshotEntry(s, { sourceAliasMap }));
          }
          if (prop === "monster") {
            if (typeof snapshotClient.fetchMonsterIndex !== "function") return [];
            const monsters = await snapshotClient.fetchMonsterIndex(storePath, snapshotId);
            return monsters.map(m => describeSnapshotEntry(m, { sourceAliasMap }));
          }
          if (typeof snapshotClient.fetchEntityIndex !== "function") return [];
          const entities = await snapshotClient.fetchEntityIndex(storePath, snapshotId, prop);
          return entities.map(e => describeSnapshotEntry(e.prop ? e : { ...e, prop }, { sourceAliasMap }));
        })
        .catch(() => []);
      byProp.set(prop, pending);
    }
    return pending;
  }

  /**
   * Build and cache a `SnapshotCorrespondenceIndex` covering `entityTypes` in `(storePath, snapshotId)`.
   * @param {string} storePath
   * @param {string} snapshotId
   * @param {readonly EntityType[]} entityTypes
   * @param {ReadonlySourceAliasLookup} sourceAliasMap
   * @returns {Promise<SnapshotCorrespondenceIndex>}
   */
  function getSnapshotCorrespondencePool(storePath, snapshotId, entityTypes, sourceAliasMap) {
    const uniqueTypes = [...new Set(entityTypes)].sort();
    const aliasId = getAliasId(sourceAliasMap);
    const cacheKey = `${storePath}::${snapshotId}::${aliasId}::${uniqueTypes.join(",")}`;
    let pending = snapshotPoolIndexCache.get(cacheKey);
    if (!pending) {
      pending = Promise.resolve()
        .then(async () => {
          const lists = await Promise.all(
            uniqueTypes.map(prop => getSnapshotDescriptorsForProp(storePath, snapshotId, prop, sourceAliasMap)),
          );
          /** @type {SnapshotEntryDescriptor[]} */
          const combined = [];
          for (const list of lists) combined.push(...list);
          return buildSnapshotCorrespondenceIndex(
            { records: /** @type {any} */ (combined.map(d => d.raw)) },
            { sourceAliasMap },
          );
        });
      setBoundedMapEntry(snapshotPoolIndexCache, cacheKey, pending, 12);
    }
    return pending;
  }

  /**
   * Load visible native documents identified by Truesight. Exact visible world copies
   * also seed the query (including actor-owned Items); a copy outside the projection
   * reports existence without donating previously imported artwork.
   * @param {{ prop: EntityType, key: string }} identity
   * @param {{ snapshotId: string, expectedType?: string, excludeDocumentUuid?: string }} options
   * @returns {Promise<ComposeMember[]>}
   */
  async function resolveComposeMembers({ prop, key }, { snapshotId, expectedType, excludeDocumentUuid }) {
    const documentName = getEntityDocumentName(prop);
    /** @type {Map<string, MemberDocument>} */
    const worldDocs = new Map();
    /** @type {Set<string>} */
    const copies = new Set();
    /** @param {unknown} raw @param {string} prefix */
    function indexVisibleWorldDoc(raw, prefix) {
      const doc = /** @type {MemberDocument | null} */ (raw);
      if (!doc || !isVisible(doc)) return;
      const id = doc.id ?? doc._id;
      const uuid = doc.uuid ?? (id && `${prefix}.${id}`);
      if (!uuid) return;
      worldDocs.set(uuid, doc);
      const np = doc.flags?.neptunium;
      if (key && np?.key === key && np.prop === prop && np.snapshotId === snapshotId) copies.add(uuid);
    }
    for (const raw of collectionValues(getWorldCollection(documentName))) indexVisibleWorldDoc(raw, documentName);
    if (documentName === "Item") {
      const user = getUser();
      for (const raw of collectionValues(getActors())) {
        const actor = /** @type {MemberActor | null} */ (raw);
        // LIMITED can see a portrait but not the actor's inventory, including our own copies.
        if (!actor || !isVisible(actor) || !user || !actor.testUserPermission?.(user, "OBSERVER")) continue;
        const actorId = actor.id ?? actor._id;
        const actorUuid = actor.uuid ?? (actorId && `Actor.${actorId}`);
        if (actorUuid) for (const item of collectionValues(actor.items)) indexVisibleWorldDoc(item, `${actorUuid}.Item`);
      }
    }
    const catalog = getTruesightCatalog();
    const { members: groups } = readGroupMembers(catalog, [buildVirtualCompendiumUuid(prop, key), ...copies]);
    /** @param {string} uuid @param {SrdSpellLike | null} document @returns {RulesEdition} */
    function memberEdition(uuid, document) {
      const declared = readDeclaredRulesEdition(document);
      if (declared) return declared;
      // An unstamped body can use its own catalog evidence, never the seed's or group's edition.
      if (groups.has(uuid)) {
        try {
          const row = catalog?.getMember(uuid);
          if (row?.status === "member" && row.key === groups.get(uuid) && row.rules) return row.rules;
        } catch { /* evidence no longer available */ }
      }
      return "unknown";
    }

    /** @type {ComposeMember[]} */
    const members = [];
    for (const uuid of new Set([...copies, ...groups.keys()])) {
      if (uuid === excludeDocumentUuid || (excludeDocumentUuid && uuid.startsWith(excludeDocumentUuid + "."))) continue;
      const world = worldDocs.get(uuid);
      if (!world || (expectedType && world.type && world.type !== expectedType)) continue;
      const document = world.toObject?.() ?? world;
      members.push({ uuid, role: "world", rulesEdition: memberEdition(uuid, document), document,
        ...(!groups.has(uuid) && { existingCopyOnly: true }) });
    }

    const compendiumUuids = [...groups.keys()].filter(uuid =>
      uuid.startsWith("Compendium.") && !uuid.startsWith("Compendium.neptunium."));
    if (!compendiumUuids.length) return members;
    const installed = /** @type {ReadonlyMap<string, FoundryPackLike> | FoundryPackLike[] | undefined} */ (getPacks());
    const packs = Array.isArray(installed) ? new Map(installed.map(p => [p.collection, p])) : installed;
    /** @param {string} uuid @returns {Promise<ComposeMember | null>} */
    const load = async uuid => {
      const [, pkg, name, docType, id, embedded] = uuid.split(".");
      if (docType !== documentName || !id || embedded !== undefined) return null;
      const pack = packs?.get(`${pkg}.${name}`);
      if (!pack || pack.documentName !== documentName || !isVisible(pack)) return null;
      const delivery = pack.metadata?.flags?.truesight?.delivery;
      if (delivery === "cold" || delivery === "fallback") return null;
      const classification = classifyCompendiumPack(pack);
      const role = classification.subRole ?? classification.role;
      if (role !== "official-book" && role !== "official-srd" && role !== "publisher-pack" && role !== "community-pack") return null;
      let document = null;
      try {
        const live = await pack.getDocument?.(id);
        if (live?.visible === false) return null;
        document = live?.toObject?.() ?? live ?? null;
      } catch { /* A removed/unavailable member cannot donate any dimension. */ }
      if (!isVisible(pack) || (expectedType && document?.type && document.type !== expectedType)) return null;
      return { uuid, role, packId: pack.collection, packLabel: classification.packLabel, rulesEdition: memberEdition(uuid, document), document };
    };
    return members.concat((await Promise.all(compendiumUuids.map(load))).filter(member => member !== null));
  }

  /** Resolve a live document using its own origin or exactly one *effective* fallback peer.
   * A scoped read is keyed by the live UUID (not the output of toObject(), which loses it).
   * @type {import('../../../types/foundry-dnd5e.d.ts').ResolveSnapshotEntryForDocument}
   */
  const resolveSnapshotEntryForDocument = async (doc, options = {}) => {
    const ctx = await resolveActiveSnapshotContext();
    const snapshotId = options.snapshotId?.trim() || ctx.snapshotId;
    if (!snapshotId) return { resolved: false, reason: "no-active-snapshot" };
    const live = /** @type {{ uuid?: string, documentName?: string, flags?: { neptunium?: Record<string, unknown> } } | null} */ (doc);
    const origin = live?.flags?.neptunium;
    const own = isTopLevelNeptuniumFlags(origin);
    let identity;
    if (own) {
      if (!ALL_ENTITY_TYPES.includes(origin.prop)) return { resolved: false, reason: "invalid-identity" };
      identity = origin;
    } else {
      // A broken top-level claim cannot be reassigned; lightweight NPC section flags are not a claim.
      if (origin && (typeof origin !== "object" || "schemaVersion" in origin || "key" in origin)) return { resolved: false, reason: "invalid-identity" };
      if (options.includeUnclaimed === false) return { resolved: false, reason: "unclaimed-disabled" };
      const uuid = live?.uuid;
      if (!uuid) return { resolved: false, reason: "missing-document-uuid" };
      const projection = readGroupMembers(getTruesightCatalog(), [uuid]);
      if (projection.reason) return { resolved: false, reason: projection.reason };
      const memberStatus = projection.entries?.get(uuid)?.status ?? "not-indexed";
      if (memberStatus !== "member" || !projection.members.has(uuid)) return { resolved: false, reason: "not-grouped", memberStatus };
      const peers = [...projection.members.keys()].filter(peer => parseVirtualCompendiumUuid(peer));
      if (!peers.length) return { resolved: false, reason: "no-neptunium-member" };
      if (peers.length !== 1) return { resolved: false, reason: "multiple-neptunium-members" };
      // Use the provider's actual UUID map, not the pack's default prop (several packs contain multiple props).
      identity = lookupVirtualEntry(peers[0]);
      if (!identity) return { resolved: false, reason: "missing-in-snapshot" };
    }
    const { prop, key } = identity;
    if (live?.documentName && live.documentName !== getEntityDocumentName(prop)) return { resolved: false, reason: "document-type-mismatch" };
    try {
      const entry = (await getSnapshotIndexLookup(ctx.storePath, snapshotId, prop)).get(key);
      return entry ? { resolved: true, via: own ? "provenance" : "truesight", snapshotId, prop, key, entry: structuredClone(entry) }
        : { resolved: false, reason: "missing-in-snapshot" };
    } catch {
      return { resolved: false, reason: "snapshot-index-failed" };
    }
  };

  /**
   * Legacy Medkit matcher only; 由 C8 移除。
   * Deterministically claim or match a persisted World Document back to an entry in the active snapshot.
   * @param {unknown} worldDoc
   * @param {WorldDocumentSnapshotMatchOptions} [options]
   * @returns {Promise<WorldDocumentSnapshotMatchResult>}
   */
  async function matchWorldDocumentToSnapshot(worldDoc, options = {}) {
    const ctx = await resolveActiveSnapshotContext();
    const snapshotId = typeof options.snapshotId === "string" && options.snapshotId.trim()
      ? options.snapshotId.trim()
      : ctx.snapshotId;
    const sourceAliasMap = options.sourceAliasMap ?? (await getSnapshotSourceAliasMap(ctx.storePath, snapshotId));
    const foundryDescriptor = describeFoundryEntry(
      /** @type {Record<string, unknown>} */ (worldDoc && typeof worldDoc === "object" ? worldDoc : {}),
      {
        packId: options.packId,
        documentName: options.documentName,
        sourceAliasMap,
        sourceBooks: options.sourceBooks,
      },
    );

    if (!snapshotId) {
      return {
        matched: false,
        reason: "unmatched",
        candidates: [],
        snapshotId: null,
        foundryDescriptor,
      };
    }

    /** @type {Set<EntityType>} */
    const candidateProps = new Set(foundryDescriptor.candidateEntityTypes);
    if (foundryDescriptor.prop) candidateProps.add(foundryDescriptor.prop);
    if (candidateProps.size === 0) {
      return {
        matched: false,
        reason: "unmatched",
        candidates: [],
        snapshotId,
        foundryDescriptor,
      };
    }

    const snapshotPool = await getSnapshotCorrespondencePool(
      ctx.storePath,
      snapshotId,
      [...candidateProps],
      sourceAliasMap,
    );

    /** @type {Set<string>} */
    const explicitKeys = new Set();
    if (options.explicitSnapshotKeys) {
      for (const k of options.explicitSnapshotKeys) {
        if (typeof k === "string" && k.trim()) explicitKeys.add(k.trim());
      }
    }
    if (foundryDescriptor.uuid) {
      const { members: peers } = readGroupMembers(getTruesightCatalog(), [foundryDescriptor.uuid], true);
      if (peers.size) {
        const virtualPeerIds = new Set();
        for (const pUuid of peers.keys()) {
          if (pUuid === foundryDescriptor.uuid) continue;
          const parsed = parseVirtualCompendiumUuid(pUuid);
          if (parsed?.docId) virtualPeerIds.add(`${parsed.collection}|${parsed.docId}`);
        }
        if (virtualPeerIds.size > 0) {
          for (const entryDesc of snapshotPool.entries) {
            if (!entryDesc.key) continue;
            const vUuid = buildVirtualCompendiumUuid(entryDesc.prop, entryDesc.key);
            const parsedV = parseVirtualCompendiumUuid(vUuid);
            if (parsedV && virtualPeerIds.has(`${parsedV.collection}|${parsedV.docId}`)) {
              explicitKeys.add(entryDesc.key);
            }
          }
        }
      }
    }

    const matchRes = matchFoundryToSnapshotIndex(foundryDescriptor, snapshotPool, {
      allowVisualSibling: options.allowVisualSibling ?? false,
      requireConcreteEdition: options.requireConcreteEdition ?? false,
      explicitSnapshotKeys: explicitKeys.size > 0 ? explicitKeys : null,
      sourceAliasMap,
      sourceBooks: options.sourceBooks,
      packId: options.packId,
      documentName: options.documentName,
    });

    return {
      ...matchRes,
      snapshotId,
      foundryDescriptor,
    };
  }

  return {
    invalidateCache,
    findExistingWorldDocument,
    getSnapshotSourceAliasMap,
    getSnapshotIndexLookup,
    getSnapshotDescriptorsForProp,
    getSnapshotCorrespondencePool,
    resolveComposeMembers,
    resolveSnapshotEntryForDocument,
    matchWorldDocumentToSnapshot,
  };
}
