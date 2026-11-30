// @ts-check

import { normalizeKeyPart, shardBucket } from "../domain/identity.mjs";
import { convertMonsterRecord } from "../domain/monster-converter.mjs";
import { deterministicFoundryId } from "../domain/conversion-utils.mjs";
import { convertSpellRecord } from "../domain/spell-converter.mjs";
import {
  applyMonsterSrdPortraitReuse,
  applySrdReuse,
  resolvePackEntryOriginalName,
  selectCandidateMonsterPackIds,
  selectCandidatePackIds,
} from "../domain/srd-reuse.mjs";

/** @typedef {import('../../../types/fiveetools.d.ts').RulesEdition} RulesEdition */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eNpcDocumentData} Dnd5eNpcDocumentData */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eSpellDocumentData} Dnd5eSpellDocumentData */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').FoundryActorLike} FoundryActorLike */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').FoundryPackLike} FoundryPackLike */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').ImportTargetDescriptor} ImportTargetDescriptor */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').MonsterConversionOptions} MonsterConversionOptions */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').MonsterPreviewResult} MonsterPreviewResult */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').MonsterSpellReference} MonsterSpellReference */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SnapshotClient} SnapshotClient */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellConversionOptions} SpellConversionOptions */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellDescriptionLanguage} SpellDescriptionLanguage */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellDisplayNameMode} SpellDisplayNameMode */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellPreviewResult} SpellPreviewResult */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SrdSpellLike} SrdSpellLike */
/** @typedef {import('../../../types/snapshot.d.ts').MonsterIndexEntry} MonsterIndexEntry */
/** @typedef {import('../../../types/snapshot.d.ts').MonsterShardRecord} MonsterShardRecord */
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
 *   canCreateWorldActor?: () => boolean,
 *   createActor?: (data: Record<string, unknown>, context?: Record<string, unknown>) => Promise<unknown>,
 *   localize?: (key: string) => string,
 * }} deps
 */
export function createSpellImporter(deps) {
  const {
    snapshotClient,
    getSettings,
    getPacks = () => (typeof game !== "undefined" ? game.packs : undefined),
    getActors = () => (typeof game !== "undefined" ? game.actors : undefined),
    getUser = () => (typeof game !== "undefined" ? game.user : undefined),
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
        throw new Error("Foundry Item.create API is unavailable.");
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
        throw new Error("Foundry Actor.create API is unavailable.");
      }
      return Actor.create(
        /** @type {Actor.CreateData} */ (/** @type {unknown} */ (data)),
        /** @type {Actor.Database.CreateDocumentsOperation | undefined} */ (context),
      );
    },
    localize = key => (typeof game !== "undefined" ? game.i18n?.localize?.(key) : undefined) ?? key,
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
        fields: ["flags.babele.originalName", "flags.neptunium.englishName", "system.identifier"],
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
   * Shared strict edition pack lookup for Item spells or Actor monsters.
   * Fetches only the matched single compendium document on hit.
   * @param {"Item" | "Actor"} documentName
   * @param {RulesEdition} rulesEdition
   * @param {string | null} rawEnglishName
   * @param {(rulesEdition: RulesEdition, availablePackIds: Iterable<string>) => string[]} selectFn
   * @returns {Promise<SrdSpellLike | null>}
   */
  async function findOfficialSrdEntity(documentName, rulesEdition, rawEnglishName, selectFn) {
    const englishName = normalizeKeyPart(rawEnglishName);
    if (!englishName || rulesEdition === "unknown") {
      return null;
    }

    const packs = collectionValues(/** @type {unknown} */ (getPacks()));
    /** @type {Map<string, FoundryPackLike>} */
    const packMap = new Map();
    for (const pack of packs) {
      if (pack?.collection && pack.documentName === documentName) {
        packMap.set(pack.collection, /** @type {FoundryPackLike} */ (pack));
      }
    }

    const candidates = selectFn(rulesEdition, packMap.keys());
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
   * Find an official SRD compendium spell matching `record.identity.rulesEdition` and `englishName`.
   * @param {SpellShardRecord} record
   * @returns {Promise<SrdSpellLike | null>}
   */
  async function findOfficialSrdSpell(record) {
    return findOfficialSrdEntity("Item", record.identity.rulesEdition, record.identity.englishName, selectCandidatePackIds);
  }

  /**
   * Find an official SRD compendium monster matching `record.identity.rulesEdition` and `englishName`.
   * @param {MonsterShardRecord} record
   * @returns {Promise<SrdSpellLike | null>}
   */
  async function findOfficialSrdMonster(record) {
    return findOfficialSrdEntity(
      "Actor",
      record.identity.rulesEdition,
      record.identity.englishName,
      selectCandidateMonsterPackIds,
    );
  }

  /**
   * Resolve shard bucket for `key`, respecting adaptive `manifest.shardBucketsByType` when `indexEntry.bucket` is absent.
   * @param {"spell" | "monster"} entityType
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
   * Load the shard record for `key` from the target or active snapshot on demand.
   * @param {string} key
   * @param {SpellIndexEntry | null} [indexEntry]
   * @param {{ snapshotId?: string | null }} [options]
   * @returns {Promise<{ record: SpellShardRecord, snapshotId: string }>}
   */
  async function loadRecordForKey(key, indexEntry = null, options = {}) {
    const ctx = await resolveActiveContext();
    const snapshotId = typeof options?.snapshotId === "string" && options.snapshotId.trim()
      ? options.snapshotId.trim()
      : ctx.snapshotId;
    if (!snapshotId) {
      throw new Error("No active Neptunium snapshot is configured.");
    }
    const bucket = await resolveEntityBucket("spell", ctx.storePath, snapshotId, key, indexEntry?.bucket);
    const record = await snapshotClient.fetchSpellRecord(ctx.storePath, snapshotId, key, bucket);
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

  /**
   * Load the monster shard record for `key` from the target or active snapshot on demand.
   * @param {string} key
   * @param {MonsterIndexEntry | null} [indexEntry]
   * @param {{ snapshotId?: string | null }} [options]
   * @returns {Promise<{ record: MonsterShardRecord, snapshotId: string }>}
   */
  async function loadMonsterRecordForKey(key, indexEntry = null, options = {}) {
    const ctx = await resolveActiveContext();
    const snapshotId = typeof options?.snapshotId === "string" && options.snapshotId.trim()
      ? options.snapshotId.trim()
      : ctx.snapshotId;
    if (!snapshotId) {
      throw new Error("No active Neptunium snapshot is configured.");
    }
    const bucket = await resolveEntityBucket("monster", ctx.storePath, snapshotId, key, indexEntry?.bucket);
    const record = await snapshotClient.fetchMonsterRecord(ctx.storePath, snapshotId, key, bucket);
    if (!record) {
      throw new Error(`Monster "${key}" was not found in snapshot "${snapshotId}" (bucket ${bucket}).`);
    }
    return { record, snapshotId };
  }

  /**
   * Convert a monster shard record and optionally reuse ONLY official SRD portrait & token texture.
   * @param {MonsterShardRecord} record
   * @param {Partial<MonsterConversionOptions>} [overrides]
   * @returns {Promise<MonsterPreviewResult>}
   */
  async function prepareMonsterDocument(record, overrides = {}) {
    const settings = getSettings();
    const { snapshotId } = overrides.snapshotId
      ? { snapshotId: overrides.snapshotId }
      : await resolveActiveContext();
    if (!snapshotId) {
      throw new Error("No active Neptunium snapshot is configured.");
    }

    const converted = convertMonsterRecord(record, {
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

    const srdDoc = await findOfficialSrdMonster(record);
    if (!srdDoc) {
      return {
        ...converted,
        srdReused: false,
        srdSourceUuid: null,
      };
    }

    const reused = applyMonsterSrdPortraitReuse(
      converted.document,
      /** @type {SrdSpellLike & { prototypeToken?: { texture?: { src?: string } } }} */ (srdDoc),
    );

    return {
      document: reused.document,
      spellReferences: converted.spellReferences,
      warnings: converted.warnings,
      degraded: converted.degraded,
      srdReused: reused.reusedPortrait,
      srdSourceUuid: reused.srdSourceUuid,
    };
  }

  /**
   * Enumerate available monster Actor import destinations (`world` Actors and unlocked GM Actor packs).
   * @returns {ImportTargetDescriptor[]}
   */
  function listMonsterImportTargets() {
    /** @type {ImportTargetDescriptor[]} */
    const targets = [];
    const user = getUser();

    if (canCreateWorldActor()) {
      targets.push({
        id: "world",
        kind: "world",
        label: localize("NEPTUNIUM.Target.WorldActors"),
      });
    }

    if (user?.isGM) {
      const packs = /** @type {FoundryPackLike[]} */ (collectionValues(getPacks()));
      const unlockedPacks = packs
        .filter(pack => pack?.collection && pack.documentName === "Actor" && !pack.locked)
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
   * Select best matching `SpellIndexEntry` for a monster's spellcasting reference.
   * @param {MonsterSpellReference} ref
   * @param {readonly SpellIndexEntry[]} spellIndex
   * @param {RulesEdition} monsterEdition
   * @returns {SpellIndexEntry | null}
   */
  function selectMatchingSpellEntry(ref, spellIndex, monsterEdition) {
    const normName = normalizeKeyPart(ref.englishName);
    if (!normName) return null;
    const candidates = spellIndex.filter(entry => (
      normalizeKeyPart(entry.englishName) === normName
      || normalizeKeyPart(entry.chineseName) === normName
    ));
    if (candidates.length === 0) return null;

    if (ref.source) {
      const normSource = normalizeKeyPart(ref.source);
      const exactSource = candidates.find(e => normalizeKeyPart(e.source) === normSource);
      if (exactSource) return exactSource;
    }

    if (monsterEdition === "2014" || monsterEdition === "2024") {
      const sameEditionOfficial = candidates.find(e => e.rulesEdition === monsterEdition && e.library === "official");
      if (sameEditionOfficial) return sameEditionOfficial;
      const sameEdition = candidates.find(e => e.rulesEdition === monsterEdition);
      if (sameEdition) return sameEdition;
    }

    const officialFallback = candidates.find(e => e.library === "official");
    return officialFallback ?? candidates[0];
  }

  /**
   * Materialize converted NPC Actor data into World Actors or unlocked Actor Compendium,
   * lazily fetching and embedding referenced spells from the active snapshot.
   * @param {Dnd5eNpcDocumentData} documentData
   * @param {string} [targetId]
   * @param {readonly MonsterSpellReference[]} [spellReferences]
   * @param {Partial<MonsterConversionOptions>} [options]
   * @returns {Promise<unknown>}
   */
  async function importMonsterData(
    documentData,
    targetId = "world",
    spellReferences = [],
    options = {},
  ) {
    const finalDoc = structuredClone(documentData);

    if (Array.isArray(spellReferences) && spellReferences.length > 0) {
      const ctx = await resolveActiveContext();
      const effectiveSnapshotId = options.snapshotId ?? finalDoc.flags?.neptunium?.snapshotId ?? ctx.snapshotId;
      if (effectiveSnapshotId && ctx.storePath) {
        try {
          const spellIndex = await snapshotClient.fetchSpellIndex(ctx.storePath, effectiveSnapshotId);
          const monsterEdition = finalDoc.flags?.neptunium?.rulesEdition ?? "unknown";
          const monsterKey = finalDoc.flags?.neptunium?.key ?? finalDoc.name;

          for (const ref of spellReferences) {
            const matchedEntry = selectMatchingSpellEntry(ref, spellIndex, monsterEdition);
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
              finalDoc.items.push({
                _id: deterministicFoundryId(`${monsterKey}|spell|${ref.method}|${matchedEntry.key}`),
                name: spellDoc.name,
                type: "spell",
                img: spellDoc.img,
                system: /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (spellDoc.system)),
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

    const payload = /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (finalDoc));

    if (!targetId || targetId === "world") {
      if (!canCreateWorldActor()) {
        throw new Error("Current user does not have permission to create world Actors.");
      }
      return createActor(payload, { keepEmbeddedIds: true });
    }

    if (targetId.startsWith("pack:")) {
      if (!getUser()?.isGM) {
        throw new Error("Only GMs may import monsters into a compendium pack.");
      }
      const packId = targetId.slice("pack:".length);
      const packs = /** @type {FoundryPackLike[]} */ (collectionValues(getPacks()));
      const pack = packs.find(entry => entry?.collection === packId);
      if (!pack || pack.documentName !== "Actor" || pack.locked) {
        throw new Error(`Unlocked Actor compendium "${packId}" is unavailable.`);
      }
      return createActor(payload, { pack: packId, keepEmbeddedIds: true });
    }

    throw new Error(`Unsupported monster import target "${targetId}".`);
  }

  return {
    resolveActiveContext,
    findOfficialSrdSpell,
    loadRecordForKey,
    prepareSpellDocument,
    listImportTargets,
    importSpellData,
    findOfficialSrdMonster,
    loadMonsterRecordForKey,
    prepareMonsterDocument,
    listMonsterImportTargets,
    importMonsterData,
  };
}
