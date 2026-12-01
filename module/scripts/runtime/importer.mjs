// @ts-check

import {
  convertClassRecord,
  convertFeatureRecord,
  convertSubclassRecord,
  extractClassDependencyRefs,
  resolveParentClassIdentifier,
} from "../domain/class-converter.mjs";
import { buildAsciiIdentifier, deterministicFoundryId } from "../domain/conversion-utils.mjs";
import { applyAttackOtherActivityPolicy, sanitizeInnateSpellActivities } from "../domain/dnd5e/dnd5e-rules.mjs";
import { getEntityDocumentName } from "../domain/entity-index.mjs";
import { normalizeKeyPart, shardBucket } from "../domain/identity.mjs";
import { convertItemRecord, extractItemAttachedSpellRefs } from "../domain/item-converter.mjs";
import { convertMonsterRecord } from "../domain/monster-converter.mjs";
import { OFFICIAL_SOURCE_ENTRIES } from "../domain/official-sources.mjs";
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
  resolvePackEntryOriginalName,
  selectCandidateEntityPackIds,
  selectCandidateMonsterPackIds,
  selectCandidatePackIds,
} from "../domain/srd-reuse.mjs";
import { convertJournalRecord, convertTableRecord } from "../domain/table-journal-converter.mjs";
import { collectionValues } from "./runtime-utils.mjs";

/** @typedef {import('../../../types/fiveetools.d.ts').EntityType} EntityType */
/** @typedef {import('../../../types/fiveetools.d.ts').RulesEdition} RulesEdition */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eActivity} Dnd5eActivity */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eGenericItemDocumentData} Dnd5eGenericItemDocumentData */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eJournalDocumentData} Dnd5eJournalDocumentData */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eNpcDocumentData} Dnd5eNpcDocumentData */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eRollTableDocumentData} Dnd5eRollTableDocumentData */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eSpellDocumentData} Dnd5eSpellDocumentData */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').FoundryActorLike} FoundryActorLike */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').FoundryPackLike} FoundryPackLike */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').GenericEntityDocumentData} GenericEntityDocumentData */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').GenericEntityPreviewResult} GenericEntityPreviewResult */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').GenericItemConversionOptions} GenericItemConversionOptions */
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
/** @typedef {import('../../../types/snapshot.d.ts').GenericEntityIndexEntry} GenericEntityIndexEntry */
/** @typedef {import('../../../types/snapshot.d.ts').GenericEntityShardRecord} GenericEntityShardRecord */
/** @typedef {import('../../../types/snapshot.d.ts').MonsterIndexEntry} MonsterIndexEntry */
/** @typedef {import('../../../types/snapshot.d.ts').MonsterShardRecord} MonsterShardRecord */
/** @typedef {import('../../../types/snapshot.d.ts').SpellIndexEntry} SpellIndexEntry */
/** @typedef {import('../../../types/snapshot.d.ts').SpellShardRecord} SpellShardRecord */

const SPELL_TAG_RE = /@spell\[([^|\]]+)(?:\|([^\]]+))?\]/gi;
const OFFICIAL_SOURCE_SET = new Set(OFFICIAL_SOURCE_ENTRIES.map(e => normalizeKeyPart(e.source)));

/**
 * Check whether a 5etools source abbreviation belongs to the built-in official catalog.
 * @param {string | null | undefined} rawSource
 * @returns {boolean}
 */
function isOfficialSourceRef(rawSource) {
  return Boolean(rawSource && OFFICIAL_SOURCE_SET.has(normalizeKeyPart(rawSource)));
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
 * Determine the expected Foundry Item `type` for an entity category when filtering mixed official packs (`classes24`, `origins24`).
 * @param {EntityType} entityType
 * @returns {string | null}
 */
function expectedFoundryItemSubtype(entityType) {
  switch (entityType) {
    case "spell":
      return "spell";
    case "class":
      return "class";
    case "subclass":
      return "subclass";
    case "race":
      return "race";
    case "background":
      return "background";
    case "feat":
    case "optionalfeature":
    case "classFeature":
    case "subclassFeature":
      return "feat";
    default:
      return null;
  }
}

/**
 * Create an on-demand entity loader, SRD reuse resolver, M6 dependency materializer, and Foundry Document importer.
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
 *   getItems?: () => unknown,
 *   getFolders?: () => unknown,
 *   getUser?: () => { id?: string, isGM?: boolean } | null | undefined,
 *   canCreateWorldItem?: () => boolean,
 *   createItem?: (data: Record<string, unknown>, context?: Record<string, unknown>) => Promise<unknown>,
 *   canCreateWorldActor?: () => boolean,
 *   createActor?: (data: Record<string, unknown>, context?: Record<string, unknown>) => Promise<unknown>,
 *   canCreateWorldTable?: () => boolean,
 *   createTable?: (data: Record<string, unknown>, context?: Record<string, unknown>) => Promise<unknown>,
 *   canCreateWorldJournal?: () => boolean,
 *   createJournal?: (data: Record<string, unknown>, context?: Record<string, unknown>) => Promise<unknown>,
 *   createFolder?: (data: Record<string, unknown>) => Promise<unknown>,
 *   localize?: (key: string) => string,
 * }} deps
 */
export function createSpellImporter(deps) {
  const {
    snapshotClient,
    getSettings,
    getPacks = () => (typeof game !== "undefined" ? game.packs : undefined),
    getActors = () => (typeof game !== "undefined" ? game.actors : undefined),
    getItems = () => (typeof game !== "undefined" ? game.items : undefined),
    getFolders = () => (typeof game !== "undefined" ? game.folders : undefined),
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
        throw new Error("Foundry RollTable.create API is unavailable.");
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
        throw new Error("Foundry JournalEntry.create API is unavailable.");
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
    localize = key => (typeof game !== "undefined" ? game.i18n?.localize?.(key) : undefined) ?? key,
  } = deps;

  /**
   * @typedef {{
   *   id: string,
   *   uuid: string,
   *   originalNameNorm: string,
   *   type: string,
   *   identifier: string,
   *   classIdentifier: string,
   *   requirements: string,
   * }} CachedPackIndexRow
   */

  /** @type {Map<string, CachedPackIndexRow[]>} */
  const srdPackEntriesCache = new Map();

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
   * Build and cache normalized index rows for an official compendium pack.
   * @param {FoundryPackLike} pack
   * @returns {Promise<CachedPackIndexRow[]>}
   */
  async function getPackIndexRows(pack) {
    const existing = srdPackEntriesCache.get(pack.collection);
    if (existing) return existing;

    /** @type {CachedPackIndexRow[]} */
    const list = [];
    if (typeof pack.getIndex === "function") {
      const index = await pack.getIndex({
        fields: [
          "type",
          "flags.babele.originalName",
          "flags.neptunium.englishName",
          "system.identifier",
          "system.classIdentifier",
          "system.requirements",
        ],
      });
      const rows = index instanceof Map ? [...index.values()] : [...index.values()];
      for (const row of rows) {
        const originalNameNorm = normalizeKeyPart(resolvePackEntryOriginalName(row));
        if (!originalNameNorm || !row._id) continue;
        const sys = row.system && typeof row.system === "object" ? /** @type {Record<string, unknown>} */ (row.system) : {};
        list.push({
          id: row._id,
          uuid: typeof row.uuid === "string" && row.uuid.trim()
            ? row.uuid.trim()
            : `Compendium.${pack.collection}.${pack.documentName}.${row._id}`,
          originalNameNorm,
          type: typeof (/** @type {Record<string, unknown>} */ (/** @type {unknown} */ (row))).type === "string"
            ? String((/** @type {Record<string, unknown>} */ (/** @type {unknown} */ (row))).type)
            : "",
          identifier: typeof sys.identifier === "string" ? sys.identifier.trim().toLowerCase() : "",
          classIdentifier: typeof sys.classIdentifier === "string" ? sys.classIdentifier.trim().toLowerCase() : "",
          requirements: typeof sys.requirements === "string" ? sys.requirements.trim().toLowerCase() : "",
        });
      }
    }
    srdPackEntriesCache.set(pack.collection, list);
    return list;
  }

  /**
   * Find an edition-matching official compendium index hit without loading full documents.
   * @param {EntityType} entityType
   * @param {RulesEdition} rulesEdition
   * @param {string | null} rawEnglishName
   * @param {{
   *   expectedType?: string | null,
   *   classIdentifier?: string | null,
   *   selectFn?: (rulesEdition: RulesEdition, availablePackIds: Iterable<string>) => string[],
   * }} [options]
   * @returns {Promise<{ pack: FoundryPackLike, id: string, uuid: string } | null>}
   */
  async function findOfficialSrdIndexMatch(entityType, rulesEdition, rawEnglishName, options = {}) {
    const englishName = normalizeKeyPart(rawEnglishName);
    if (!englishName || rulesEdition === "unknown") {
      return null;
    }
    const documentName = getEntityDocumentName(entityType);
    const expectedType = options.expectedType !== undefined
      ? options.expectedType
      : expectedFoundryItemSubtype(entityType);
    const classIdent = options.classIdentifier ? buildAsciiIdentifier(options.classIdentifier) : "";
    const classIdentSpaced = classIdent ? classIdent.replace(/-/g, " ") : "";
    const escapeRe = (/** @type {string} */ s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const classWordRe = classIdentSpaced
      ? new RegExp(`(?:^|[^a-z0-9])${escapeRe(classIdentSpaced)}(?:$|[^a-z0-9])`, "i")
      : null;
    const classSlugRe = classIdent
      ? new RegExp(`(?:^|[^a-z0-9])${escapeRe(classIdent)}(?:$|[^a-z0-9])`, "i")
      : null;

    const packs = collectionValues(/** @type {unknown} */ (getPacks()));
    /** @type {Map<string, FoundryPackLike>} */
    const packMap = new Map();
    for (const pack of packs) {
      if (pack?.collection && pack.documentName === documentName) {
        packMap.set(pack.collection, /** @type {FoundryPackLike} */ (pack));
      }
    }

    const candidates = options.selectFn
      ? options.selectFn(rulesEdition, packMap.keys())
      : selectCandidateEntityPackIds(entityType, rulesEdition, packMap.keys());

    for (const packId of candidates) {
      const pack = packMap.get(packId);
      if (!pack) continue;
      const rows = await getPackIndexRows(pack);
      const matches = rows.filter(r =>
        r.originalNameNorm === englishName
        && (!expectedType || !r.type || r.type === expectedType),
      );
      if (matches.length === 0) continue;

      if (classIdent) {
        const classMatch = matches.find(r =>
          r.classIdentifier === classIdent
          || (r.requirements && (Boolean(classSlugRe?.test(r.requirements)) || Boolean(classWordRe?.test(r.requirements))))
          || (r.identifier && Boolean(classSlugRe?.test(r.identifier))),
        );
        if (!classMatch) continue;
        return { pack, id: classMatch.id, uuid: classMatch.uuid };
      }
      const chosen = matches[0];
      return { pack, id: chosen.id, uuid: chosen.uuid };
    }
    return null;
  }

  /**
   * Fetch an official SRD compendium document matching `entityType`, strict `rulesEdition`, and `englishName`.
   * @param {EntityType} entityType
   * @param {RulesEdition} rulesEdition
   * @param {string | null} rawEnglishName
   * @param {{ expectedType?: string | null, classIdentifier?: string | null }} [options]
   * @returns {Promise<SrdSpellLike | null>}
   */
  async function findOfficialSrdEntityDocument(entityType, rulesEdition, rawEnglishName, options = {}) {
    const hit = await findOfficialSrdIndexMatch(entityType, rulesEdition, rawEnglishName, options);
    if (!hit || typeof hit.pack.getDocument !== "function") return null;
    const doc = await hit.pack.getDocument(hit.id);
    if (!doc) return null;
    if (!doc.uuid) {
      return { ...doc, uuid: hit.uuid };
    }
    return doc;
  }

  /**
   * Find an official SRD compendium spell matching `record.identity.rulesEdition` and `englishName`.
   * @param {SpellShardRecord} record
   * @returns {Promise<SrdSpellLike | null>}
   */
  async function findOfficialSrdSpell(record) {
    const hit = await findOfficialSrdIndexMatch("spell", record.identity.rulesEdition, record.identity.englishName, {
      expectedType: "spell",
      selectFn: selectCandidatePackIds,
    });
    if (!hit || typeof hit.pack.getDocument !== "function") return null;
    return hit.pack.getDocument(hit.id);
  }

  /**
   * Find an official SRD compendium monster matching `record.identity.rulesEdition` and `englishName`.
   * @param {MonsterShardRecord} record
   * @returns {Promise<SrdSpellLike | null>}
   */
  async function findOfficialSrdMonster(record) {
    const hit = await findOfficialSrdIndexMatch("monster", record.identity.rulesEdition, record.identity.englishName, {
      expectedType: null,
      selectFn: selectCandidateMonsterPackIds,
    });
    if (!hit || typeof hit.pack.getDocument !== "function") return null;
    return hit.pack.getDocument(hit.id);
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
    if (reused.reusedActivities) {
      applyAttackOtherActivityPolicy(reused.document.system.activities);
    }

    return {
      document: reused.document,
      warnings: converted.warnings,
      degraded: converted.degraded,
      srdReused: reused.reusedActivities || reused.reusedIcon,
      srdSourceUuid: reused.srdSourceUuid,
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
   * Materialize converted Item document data into a World Item, owned Actor, or unlocked Compendium.
   * @param {Dnd5eSpellDocumentData | Dnd5eGenericItemDocumentData} documentData
   * @param {string} [targetId]
   * @returns {Promise<unknown>}
   */
  async function importSpellData(documentData, targetId = "world") {
    const payload = /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (structuredClone(documentData)));
    stripVirtualCompendiumSource(payload);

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
        throw new Error("Only GMs may import items into a compendium pack.");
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

  /**
   * Select best matching `SpellIndexEntry` for a spell reference.
   * @param {{ englishName: string, source?: string | null }} ref
   * @param {readonly SpellIndexEntry[]} spellIndex
   * @param {RulesEdition} edition
   * @returns {SpellIndexEntry | null}
   */
  function selectMatchingSpellEntry(ref, spellIndex, edition) {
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

    if (edition === "2014" || edition === "2024") {
      const sameEditionOfficial = candidates.find(e => e.rulesEdition === edition && e.library === "official");
      if (sameEditionOfficial) return sameEditionOfficial;
      const sameEdition = candidates.find(e => e.rulesEdition === edition);
      if (sameEdition) return sameEdition;
    }

    const officialFallback = candidates.find(e => e.library === "official");
    return officialFallback ?? candidates[0];
  }

  /**
   * Select best matching `GenericEntityIndexEntry` for a referenced `classFeature`, `subclassFeature`, or `feat`.
   * @param {{
   *   prop: "classFeature" | "subclassFeature" | "feat",
   *   name: string,
   *   source?: string | null,
   *   className?: string,
   *   subclassShortName?: string,
   *   level?: number,
   *   rulesEdition: RulesEdition,
   * }} ref
   * @param {readonly GenericEntityIndexEntry[]} entries
   * @returns {GenericEntityIndexEntry | null}
   */
  function selectMatchingFeatureEntry(ref, entries) {
    const normName = normalizeKeyPart(ref.name);
    if (!normName) return null;
    let candidates = entries.filter(e =>
      normalizeKeyPart(e.englishName) === normName
      || normalizeKeyPart(e.chineseName) === normName,
    );
    if (candidates.length === 0) return null;

    if (typeof ref.level === "number") {
      const lvMatches = candidates.filter(e => e.level === ref.level);
      if (lvMatches.length > 0) candidates = lvMatches;
    }
    if (ref.className) {
      const clsSlug = buildAsciiIdentifier(ref.className) || normalizeKeyPart(ref.className);
      const clsMatches = candidates.filter(e => {
        const eCls = buildAsciiIdentifier(e.className) || normalizeKeyPart(e.className);
        const qCls = e.qualifier ? buildAsciiIdentifier(e.qualifier.split(/[/:@]/)[0]) : "";
        return eCls === clsSlug || qCls === clsSlug;
      });
      if (clsMatches.length > 0) candidates = clsMatches;
    }
    if (ref.subclassShortName) {
      const subNorm = normalizeKeyPart(ref.subclassShortName);
      const subMatches = candidates.filter(e => normalizeKeyPart(e.subclassShortName) === subNorm);
      if (subMatches.length > 0) candidates = subMatches;
    }
    if (ref.source) {
      const srcNorm = normalizeKeyPart(ref.source);
      const exactSrc = candidates.find(e => normalizeKeyPart(e.source) === srcNorm);
      if (exactSrc) return exactSrc;
    }
    if (ref.rulesEdition === "2014" || ref.rulesEdition === "2024") {
      const sameEd = candidates.find(e => e.rulesEdition === ref.rulesEdition);
      if (sameEd) return sameEd;
    }
    return candidates[0];
  }

  /**
   * Locate an existing persisted World `Item` matching `flags.neptunium.key` and `prop`.
   * @param {EntityType} prop
   * @param {string} key
   * @returns {string | null}
   */
  function findExistingWorldItemUuid(prop, key) {
    const items = collectionValues(getItems());
    for (const raw of items) {
      if (!raw || typeof raw !== "object") continue;
      const item = /** @type {{ id?: string, _id?: string, uuid?: string, flags?: { neptunium?: { prop?: string, key?: string } } }} */ (raw);
      const np = item.flags?.neptunium;
      if (np?.key !== key || np?.prop !== prop) continue;
      if (typeof item.uuid === "string" && item.uuid.trim()) return item.uuid.trim();
      const id = String(item.id ?? item._id ?? "").trim();
      if (id) return `Item.${id}`;
    }
    return null;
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
   * 1. Edition-matching official SRD compendium UUID (`Compendium.<pkg>.<pack>.Item.<id>`) when `reuseOfficialSrd` is enabled;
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
   * }} ctx
   * @returns {Promise<{
   *   resolveFeatureUuid: NonNullable<GenericItemConversionOptions["resolveFeatureUuid"]>,
   *   resolveSpellUuid: NonNullable<GenericItemConversionOptions["resolveSpellUuid"]>,
   * }>}
   */
  async function resolveEntityDependencies(entityType, record, ctx) {
    const settings = getSettings();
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
    /** @type {Map<string, GenericEntityIndexEntry[]>} */
    const featureIndexCache = new Map();

    const makeFeatureLookupKey = (/** @type {{ prop: string, name: string, className?: string, subclassShortName?: string, level?: number }} */ r) =>
      `${r.prop}|${normalizeKeyPart(r.name)}|${buildAsciiIdentifier(r.className) || normalizeKeyPart(r.className)}|${normalizeKeyPart(r.subclassShortName)}|${r.level ?? ""}`;

    const makeSpellLookupKey = (/** @type {{ name: string, source?: string }} */ r) =>
      `${normalizeKeyPart(r.name)}|${normalizeKeyPart(r.source)}`;

    // 1. Resolve feature dependencies
    const parentIsOfficial = record.identity.library === "official";
    for (const fRef of featureRefs) {
      const fKey = makeFeatureLookupKey(fRef);
      if (featureUuidMap.has(fKey)) continue;

      let resolvedUuid = null;
      const clsIdent = fRef.className ? resolveParentClassIdentifier(fRef.className, null, fRef.className) : null;
      const allowFeatureSrd = fRef.prop === "feat"
        ? (parentIsOfficial || isOfficialSourceRef(fRef.source))
        : parentIsOfficial;

      if (settings.reuseOfficialSrd && allowFeatureSrd && fRef.rulesEdition !== "unknown") {
        const srdHit = await findOfficialSrdIndexMatch(fRef.prop, fRef.rulesEdition, fRef.name, {
          expectedType: "feat",
          classIdentifier: clsIdent,
        }) ?? (fRef.baseName && fRef.baseName !== fRef.name
          ? await findOfficialSrdIndexMatch(fRef.prop, fRef.rulesEdition, fRef.baseName, {
              expectedType: "feat",
              classIdentifier: clsIdent,
            })
          : null);
        if (srdHit) resolvedUuid = srdHit.uuid;
      }

      if (!resolvedUuid && typeof snapshotClient.fetchEntityIndex === "function") {
        let index = featureIndexCache.get(fRef.prop);
        if (!index) {
          try {
            index = await snapshotClient.fetchEntityIndex(ctx.storePath, ctx.snapshotId, fRef.prop);
          } catch {
            index = [];
          }
          featureIndexCache.set(fRef.prop, index);
        }
        const matched = selectMatchingFeatureEntry(fRef, index)
          ?? (fRef.baseName && fRef.baseName !== fRef.name
            ? selectMatchingFeatureEntry({ ...fRef, name: fRef.baseName }, index)
            : null);

        if (matched) {
          resolvedUuid = materializedByKey.get(`${fRef.prop}|${matched.key}`)
            ?? findExistingWorldItemUuid(fRef.prop, matched.key);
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
                await createItem(payload, { keepEmbeddedIds: true })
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
    /** @type {SpellIndexEntry[] | null} */
    let spellIndexCache = null;
    for (const sRef of spellRefs) {
      const sKey = makeSpellLookupKey(sRef);
      const nameOnlyKey = makeSpellLookupKey({ name: sRef.name, source: "" });
      if (spellUuidMap.has(sKey)) continue;

      let resolvedUuid = null;
      const allowSpellSrd = !sRef.source || isOfficialSourceRef(sRef.source);
      if (settings.reuseOfficialSrd && allowSpellSrd && sRef.rulesEdition !== "unknown") {
        const srdHit = await findOfficialSrdIndexMatch("spell", sRef.rulesEdition, sRef.name, {
          expectedType: "spell",
          selectFn: selectCandidatePackIds,
        });
        if (srdHit) resolvedUuid = srdHit.uuid;
      }

      if (!resolvedUuid) {
        if (!spellIndexCache) {
          try {
            spellIndexCache = await snapshotClient.fetchSpellIndex(ctx.storePath, ctx.snapshotId);
          } catch {
            spellIndexCache = [];
          }
        }
        const matched = selectMatchingSpellEntry({ englishName: sRef.name, source: sRef.source }, spellIndexCache, sRef.rulesEdition);
        if (matched) {
          resolvedUuid = materializedByKey.get(`spell|${matched.key}`)
            ?? findExistingWorldItemUuid("spell", matched.key);
          if (!resolvedUuid && ctx.materializeDependencies && canCreateWorldItem()) {
            try {
              const { record: spRecord } = await loadRecordForKey(matched.key, matched, { snapshotId: ctx.snapshotId });
              const spPrepared = await prepareSpellDocument(spRecord, {
                snapshotId: ctx.snapshotId,
                nameMode: ctx.nameMode,
                descriptionLanguage: ctx.descriptionLanguage,
              });
              const folderId = await ensureManagedDependencyFolder("spells");
              const payload = /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (structuredClone(spPrepared.document)));
              stripVirtualCompendiumSource(payload);
              if (folderId) payload.folder = folderId;
              const created = /** @type {{ id?: string, _id?: string, uuid?: string } | null} */ (
                await createItem(payload, { keepEmbeddedIds: true })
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
    const ctx = await resolveActiveContext();
    const snapshotId = typeof options?.snapshotId === "string" && options.snapshotId.trim()
      ? options.snapshotId.trim()
      : ctx.snapshotId;
    if (!snapshotId) {
      throw new Error("No active Neptunium snapshot is configured.");
    }
    if (typeof snapshotClient.fetchEntityRecord !== "function") {
      throw new Error("SnapshotClient does not support generic entity shard loading.");
    }
    const bucket = await resolveEntityBucket(entityType, ctx.storePath, snapshotId, key, indexEntry?.bucket);
    const record = await snapshotClient.fetchEntityRecord(ctx.storePath, snapshotId, entityType, key, bucket);
    if (!record) {
      throw new Error(`Entity "${entityType}" key "${key}" was not found in snapshot "${snapshotId}" (bucket ${bucket}).`);
    }
    return { record, snapshotId };
  }

  /**
   * Resolve parent base race record for a `subprop === "subrace"` record if available in the active snapshot.
   * @param {GenericEntityShardRecord} record
   * @param {string} storePath
   * @param {string} snapshotId
   * @returns {Promise<GenericEntityShardRecord | null>}
   */
  async function loadParentRaceIfNeeded(record, storePath, snapshotId) {
    if (record.subprop !== "subrace" && record.identity.subprop !== "subrace") return null;
    if (typeof snapshotClient.fetchEntityIndex !== "function" || typeof snapshotClient.fetchEntityRecord !== "function") {
      return null;
    }
    const raw = record.english ?? record.chinese;
    const raceName = normalizeKeyPart(raw?.raceName);
    if (!raceName) return null;
    const raceSource = normalizeKeyPart(raw?.raceSource ?? record.identity.source);
    try {
      const raceIndex = await snapshotClient.fetchEntityIndex(storePath, snapshotId, "race");
      const parentEntry = raceIndex.find(e =>
        e.subprop !== "subrace"
        && (normalizeKeyPart(e.englishName) === raceName || normalizeKeyPart(e.chineseName) === raceName)
        && (!raceSource || normalizeKeyPart(e.source) === raceSource),
      ) ?? raceIndex.find(e =>
        e.subprop !== "subrace"
        && (normalizeKeyPart(e.englishName) === raceName || normalizeKeyPart(e.chineseName) === raceName),
      );
      if (!parentEntry) return null;
      return snapshotClient.fetchEntityRecord(storePath, snapshotId, "race", parentEntry.key, parentEntry.bucket);
    } catch {
      return null;
    }
  }

  /**
   * Convert a generic M5/M6 entity shard record, resolving dependencies (SRD-first + idempotent World materialization
   * when `overrides.materializeDependencies === true`) and applying official SRD reuse when enabled.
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
      throw new Error("No active Neptunium snapshot is configured.");
    }
    const nameMode = overrides.nameMode ?? settings.defaultNameMode;
    const descriptionLanguage = overrides.descriptionLanguage ?? settings.defaultDescriptionLanguage;

    const allowOfficialSrdReuse = settings.reuseOfficialSrd && record.identity.library === "official";

    // 1. Table -> Foundry V13 RollTable
    if (entityType === "table") {
      const converted = convertTableRecord(record, { snapshotId, nameMode, descriptionLanguage, defaultImg: overrides.defaultImg });
      if (allowOfficialSrdReuse) {
        const srdDoc = await findOfficialSrdEntityDocument("table", record.identity.rulesEdition, record.identity.englishName);
        if (srdDoc) {
          const reused = applyTableSrdReuse(converted.document, srdDoc);
          return {
            prop: "table",
            documentName: "RollTable",
            document: reused.document,
            warnings: converted.warnings,
            degraded: converted.degraded,
            srdReused: reused.reusedIcon,
            srdSourceUuid: reused.srdSourceUuid,
          };
        }
      }
      return {
        prop: "table",
        documentName: "RollTable",
        document: converted.document,
        warnings: converted.warnings,
        degraded: converted.degraded,
        srdReused: false,
        srdSourceUuid: null,
      };
    }

    // 2. Action / Condition -> Foundry V13 JournalEntry (never fake Items)
    if (entityType === "action" || entityType === "condition") {
      const converted = convertJournalRecord(record, { snapshotId, nameMode, descriptionLanguage });
      return {
        prop: entityType,
        documentName: "JournalEntry",
        document: converted.document,
        warnings: converted.warnings,
        degraded: converted.degraded,
        srdReused: false,
        srdSourceUuid: null,
      };
    }

    // 3. Official SRD check first for official classes/subclasses/origins/items/feats so we can skip unnecessary World
    // materialization when an edition-matching official SRD document already provides valid Compendium Advancements.
    const srdDoc = allowOfficialSrdReuse
      ? await findOfficialSrdEntityDocument(entityType, record.identity.rulesEdition, record.identity.englishName, {
          expectedType: expectedFoundryItemSubtype(entityType),
          classIdentifier: entityType === "classFeature" || entityType === "subclassFeature" || entityType === "subclass"
            ? resolveParentClassIdentifier(
                (record.english ?? record.chinese)?.className,
                record.identity.qualifier,
                record.identity.key,
              )
            : null,
        })
      : null;

    const srdHasAdvancement = hasNonEmptyAdvancement(srdDoc?.system?.advancement);
    const needsDependencies = ["class", "subclass", "background", "race", "item"].includes(entityType);
    const shouldMaterialize = Boolean(overrides.materializeDependencies) && !(srdHasAdvancement && ["class", "subclass", "background", "race"].includes(entityType));

    const depResolvers = needsDependencies
      ? await resolveEntityDependencies(entityType, record, {
          snapshotId,
          storePath: ctx.storePath,
          materializeDependencies: shouldMaterialize,
          nameMode,
          descriptionLanguage,
        })
      : null;

    const parentRace = entityType === "race"
      ? (overrides.parentRace ?? await loadParentRaceIfNeeded(record, ctx.storePath, snapshotId))
      : null;

    /** @type {GenericItemConversionOptions} */
    const convOpts = {
      snapshotId,
      nameMode,
      descriptionLanguage,
      defaultImg: overrides.defaultImg,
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

    if (!srdDoc) {
      return {
        prop: entityType,
        documentName: "Item",
        document: converted.document,
        warnings: converted.warnings,
        degraded: converted.degraded,
        srdReused: false,
        srdSourceUuid: null,
      };
    }

    const reused = applyGenericSrdReuse(converted.document, srdDoc, {
      ignoreSrdActivities: record.sideData?.ignoreSrdActivities,
      ignoreSrdEffects: record.sideData?.ignoreSrdEffects,
    });
    if (reused.reusedActivities && reused.document.system.activities && typeof reused.document.system.activities === "object") {
      applyAttackOtherActivityPolicy(/** @type {Record<string, Dnd5eActivity>} */ (reused.document.system.activities));
    }

    return {
      prop: entityType,
      documentName: "Item",
      document: reused.document,
      warnings: converted.warnings,
      degraded: converted.degraded,
      srdReused: reused.reusedActivities || reused.reusedAdvancement || reused.reusedEffects || reused.reusedIcon,
      srdSourceUuid: reused.srdSourceUuid,
    };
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
   * @returns {Promise<unknown>}
   */
  async function importEntityData(entityType, documentData, targetId = "world") {
    const docName = getEntityDocumentName(entityType);
    if (docName === "Item") {
      return importSpellData(/** @type {Dnd5eGenericItemDocumentData} */ (documentData), targetId);
    }

    const payload = /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (structuredClone(documentData)));
    stripVirtualCompendiumSource(payload);

    if (docName === "RollTable") {
      if (!targetId || targetId === "world") {
        if (!canCreateWorldTable()) {
          throw new Error("Current user does not have permission to create world RollTables.");
        }
        return createTable(payload, { keepEmbeddedIds: true });
      }
      if (targetId.startsWith("pack:")) {
        if (!getUser()?.isGM) throw new Error("Only GMs may import roll tables into a compendium pack.");
        const packId = targetId.slice("pack:".length);
        const packs = /** @type {FoundryPackLike[]} */ (collectionValues(getPacks()));
        const pack = packs.find(entry => entry?.collection === packId);
        if (!pack || pack.documentName !== "RollTable" || pack.locked) {
          throw new Error(`Unlocked RollTable compendium "${packId}" is unavailable.`);
        }
        return createTable(payload, { pack: packId, keepEmbeddedIds: true });
      }
      throw new Error(`Unsupported RollTable import target "${targetId}".`);
    }

    if (docName === "JournalEntry") {
      if (!targetId || targetId === "world") {
        if (!canCreateWorldJournal()) {
          throw new Error("Current user does not have permission to create world JournalEntries.");
        }
        return createJournal(payload, { keepEmbeddedIds: true });
      }
      if (targetId.startsWith("pack:")) {
        if (!getUser()?.isGM) throw new Error("Only GMs may import journals into a compendium pack.");
        const packId = targetId.slice("pack:".length);
        const packs = /** @type {FoundryPackLike[]} */ (collectionValues(getPacks()));
        const pack = packs.find(entry => entry?.collection === packId);
        if (!pack || pack.documentName !== "JournalEntry" || pack.locked) {
          throw new Error(`Unlocked JournalEntry compendium "${packId}" is unavailable.`);
        }
        return createJournal(payload, { pack: packId, keepEmbeddedIds: true });
      }
      throw new Error(`Unsupported JournalEntry import target "${targetId}".`);
    }

    throw new Error(`Unsupported entity type "${entityType}" for importEntityData.`);
  }

  /**
   * Load, prepare with dependency materialization, and import a single M5/M6 entity by canonical key.
   * @param {EntityType} entityType
   * @param {string} key
   * @param {string} [targetId]
   * @param {Partial<GenericItemConversionOptions>} [overrides]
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
    return importEntityData(entityType, prepared.document, targetId);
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

    const payload = /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (finalDoc));
    stripVirtualCompendiumSource(payload);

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
    findOfficialSrdEntityDocument,
    loadRecordForKey,
    prepareSpellDocument,
    listImportTargets,
    importSpellData,
    findOfficialSrdMonster,
    loadMonsterRecordForKey,
    prepareMonsterDocument,
    listMonsterImportTargets,
    importMonsterData,
    loadEntityRecordForKey,
    prepareEntityDocument,
    listEntityImportTargets,
    importEntityData,
    importEntityByKey,
  };
}
