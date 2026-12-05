// @ts-check

import {
  convertClassRecord,
  convertFeatureRecord,
  convertSubclassRecord,
  extractClassDependencyRefs,
} from "../domain/class-converter.mjs";
import { compareComposeMembers, composeDocument, provenanceToDeliverySummary } from "../domain/compose.mjs";
import { buildAsciiIdentifier, deterministicFoundryId } from "../domain/conversion-utils.mjs";
import { normalizePreferExternalMode, shouldHandoverOnImport } from "../domain/cpr-medkit.mjs";
import { sanitizeInnateSpellActivities } from "../domain/dnd5e/dnd5e-rules.mjs";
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
import {
  convertBackgroundRecord,
  convertRaceRecord,
  extractAdditionalSpellRefs,
  extractFeatGrantRefs,
} from "../domain/origin-converter.mjs";
import { convertSpellRecord } from "../domain/spell-converter.mjs";
import { normalizeLocalMechanicsReuseMode } from "../domain/source-tier.mjs";
import { convertJournalRecord, convertTableRecord } from "../domain/table-journal-converter.mjs";
import { createEntryCatalog } from "./entry-catalog.mjs";
import { collectionValues } from "./runtime-utils.mjs";

/** @typedef {import('../../../types/compose.d.ts').ComposeBase} ComposeBase */
/** @typedef {import('../../../types/compose.d.ts').ComposeInput} ComposeInput */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').ItemPreparationOptions} ItemPreparationOptions */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').ItemDeliveryOptions} ItemDeliveryOptions */
/** @typedef {import('../../../types/correspondence.d.ts').LocalMechanicsReuseMode} LocalMechanicsReuseMode */
/** @typedef {import('../../../types/correspondence.d.ts').ReadonlySourceAliasLookup} ReadonlySourceAliasLookup */
/** @typedef {import('../../../types/correspondence.d.ts').SnapshotCorrespondenceIndex} SnapshotCorrespondenceIndex */
/** @typedef {import('../../../types/fiveetools.d.ts').EntityType} EntityType */
/** @typedef {import('../../../types/fiveetools.d.ts').RulesEdition} RulesEdition */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eGenericItemDocumentData} Dnd5eGenericItemDocumentData */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eNpcDocumentData} Dnd5eNpcDocumentData */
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
/** @typedef {import('../../../types/snapshot.d.ts').GenericEntityIndexEntry} GenericEntityIndexEntry */
/** @typedef {import('../../../types/snapshot.d.ts').GenericEntityShardRecord} GenericEntityShardRecord */
/** @typedef {import('../../../types/snapshot.d.ts').MonsterIndexEntry} MonsterIndexEntry */
/** @typedef {import('../../../types/snapshot.d.ts').MonsterShardRecord} MonsterShardRecord */
/** @typedef {import('../../../types/snapshot.d.ts').SpellIndexEntry} SpellIndexEntry */
/** @typedef {import('../../../types/snapshot.d.ts').SpellShardRecord} SpellShardRecord */

const SPELL_TAG_RE = /@spell\[([^|\]]+)(?:\|([^\]]+))?\]/gi;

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

/** Record only what was delivered, never the candidate pool. The path lets refresh distinguish a
 * previous selection from a GM edit, even when both are non-placeholder images.
 * @param {ComposeBase["document"]} doc
 * @param {import('../../../types/compose.d.ts').CompositionProvenance["visual"]} visual
 */
function stampAppliedVisuals(doc, visual) {
  /** @param {string} path @param {import('../../../types/compose.d.ts').DimensionSource<import('../../../types/compose.d.ts').VisualSource>} credit */
  const asset = (path, { source, uuid, recipeId }) => ({ path, source, uuid: uuid ?? null, recipeId: recipeId ?? null });
  if (!("img" in doc)) return;
  const img = asset(doc.img, visual.assets?.portrait ?? visual);
  doc.flags.neptunium.appliedVisuals = { img };
  if ("prototypeToken" in doc && visual.assets) {
    doc.flags.neptunium.appliedVisuals.token = asset(doc.prototypeToken.texture.src, visual.assets.token);
    for (const item of doc.items) {
      if (item.flags?.neptunium) {
        item.flags.neptunium.appliedVisuals = { img: asset(item.img, visual.assets.itemIcons[item._id] ?? { source: "base" }) };
      }
    }
  }
}

/**
 * Create an on-demand entity loader, document assembler, M6 dependency materializer, and Foundry Document importer.
 * @param {{
 *   snapshotClient: SnapshotClient,
 *   entryCatalog?: ReturnType<typeof createEntryCatalog>,
 *   getSettings: () => {
 *     activeSnapshotId: string | null,
 *     snapshotStorePath: string,
 *     defaultNameMode: SpellDisplayNameMode,
 *     defaultDescriptionLanguage: SpellDescriptionLanguage,
 *     localMechanicsReuseMode?: LocalMechanicsReuseMode,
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
 *   lookupVirtualEntry?: (uuid: string) => { prop: EntityType, key: string } | null,
 *   getTruesightCatalog?: () => import('../../../types/correspondence.d.ts').TruesightCatalogReader | null | undefined,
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
    lookupVirtualEntry,
    getTruesightCatalog,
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
    getUser,
    lookupVirtualEntry,
    getTruesightCatalog,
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
   * Load the visible group and probe only the edition of this base. Keep this read-only
   * input around if real dependency UUIDs subsequently require another conversion.
   * @param {ComposeBase["document"]} document
   * @param {ItemPreparationOptions & { nameMode?: SpellDisplayNameMode, skipExternalProbe?: boolean }} options
   * @returns {Promise<Omit<ComposeInput, "base">>}
   */
  async function resolveDeliveryInputs(document, options) {
    const { prop, key, snapshotId, rulesEdition } = document.flags.neptunium;
    const settings = getSettings();
    const preferences = {
      localMechanicsReuseMode: normalizeLocalMechanicsReuseMode(settings.localMechanicsReuseMode),
      nameMode: options.nameMode ?? settings.defaultNameMode,
    };
    const members = await entryCatalog.resolveComposeMembers({ prop, key }, {
      snapshotId, expectedType: "type" in document ? document.type : undefined, excludeDocumentUuid: options.excludeDocumentUuid,
    });
    if (getEntityDocumentName(prop) !== "Item" || options.skipExternalProbe || options.targetId?.startsWith("pack:")) {
      return { members, preferences };
    }
    const probe = await getCprMedkitBridge()?.probeExternalAutomations?.(document).catch(() => null);
    if (!probe) return { members, preferences };
    const isActorTarget = options.targetId?.startsWith("actor:");
    const actor = isActorTarget ? /** @type {FoundryActorLike[]} */ (collectionValues(getActors()))
      .find(entry => entry?.id === options.targetId?.slice("actor:".length)) : null;
    return {
      members,
      preferences: {
        ...preferences,
        externalAutomation: { rulesEdition, ...probe },
        preferExternalAutomation: shouldHandoverOnImport({
          mode: normalizePreferExternalMode(settings.preferExternalAutomationOnImport),
          targetKind: isActorTarget ? "actor" : "world",
          actorType: actor?.type,
          hasClassItem: collectionValues(actor?.items).some(item => item?.type === "class"),
          itemType: "type" in document ? document.type : null,
          explicitOverride: options.preferExternalAutomation,
        }),
      },
    };
  }

  /**
   * Project one composition into the preview and the existing import API fields.
   * @template {ComposeBase} B
   * @param {B} base
   * @param {Omit<ComposeInput, "base">} inputs
   */
  function composeDelivery(base, inputs) {
    const { document, provenance } = composeDocument({ base, ...inputs });
    stampAppliedVisuals(document, provenance.visual);
    const delivery = provenanceToDeliverySummary(provenance);
    const srdSourceUuid = document.flags.neptunium.srdSourceUuid ?? null;
    return { document, provenance, delivery, srdSourceUuid, srdReused: Boolean(srdSourceUuid), externalAutomation: delivery.externalAutomation };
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
   * C8: remove this hint adapter with the legacy Medkit candidate lookup.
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
      const byKey = await entryCatalog.getSnapshotIndexLookup(ctx.storePath, targetSnapshotId, options.prop).catch(() => null);
      indexEntry = byKey?.get(options.key) ?? null;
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
   * Compose a spell preview without creating a document or applying external automation.
   * @param {SpellShardRecord} record
   * @param {Partial<SpellConversionOptions> & ItemPreparationOptions} [overrides]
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

    const inputs = await resolveDeliveryInputs(converted.document, overrides);
    return {
      ...composeDelivery({ ...record.identity, ...converted, entityType: "spell", documentName: "Item" }, inputs),
      warnings: converted.warnings,
      degraded: converted.degraded,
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
   * @param {ItemDeliveryOptions} [importOptions]
   * @returns {Promise<unknown>}
   */
  async function importSpellData(documentData, targetId = "world", importOptions = {}) {
    const payload = /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (structuredClone(documentData)));
    stripVirtualCompendiumSource(payload);
    const bridge = getCprMedkitBridge?.() ?? null;
    const status = importOptions.externalHandover?.status;
    const handover = (status === "pending" && importOptions.preferExternalAutomation !== false)
      || (status === "available" && importOptions.preferExternalAutomation === true);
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
      if (handover && bridge?.applyPreferredExternalAutomation && created) {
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
      if (handover && bridge?.applyPreferredExternalAutomation && itemDoc) {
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
   * @param {Partial<MonsterConversionOptions> & import('../../../types/foundry-dnd5e.d.ts').ComposeMemberScope} [overrides]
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

    const inputs = await resolveDeliveryInputs(converted.document, overrides);
    return {
      ...composeDelivery({ ...record.identity, ...converted, entityType: "monster", documentName: "Actor" }, inputs),
      spellReferences: converted.spellReferences,
      warnings: converted.warnings,
      degraded: converted.degraded,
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
   * 1. Same-edition official compendium UUID when the parent's source and mechanics setting allow it;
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
   *   missingDependencies: boolean,
   *   resolveFeatureUuid: NonNullable<GenericItemConversionOptions["resolveFeatureUuid"]>,
   *   resolveSpellUuid: NonNullable<GenericItemConversionOptions["resolveSpellUuid"]>,
   * }>}
   */
  async function resolveEntityDependencies(entityType, record, ctx) {
    const allowOfficialMechanics = normalizeLocalMechanicsReuseMode(getSettings().localMechanicsReuseMode) !== "off";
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

    /**
     * A reference identifies a snapshot entry first. Only a visible, same-edition official
     * member of that entry can supply a pack UUID; otherwise bind/materialize our own Item.
     * @param {"classFeature" | "subclassFeature" | "feat" | "spell"} prop
     * @param {GenericEntityIndexEntry | SpellIndexEntry} entry
     * @param {RulesEdition} refEdition
     */
    async function existingDependencyUuid(prop, entry, refEdition) {
      if (allowOfficialMechanics && refEdition !== "unknown" && entry.rulesEdition === refEdition) {
        const members = await entryCatalog.resolveComposeMembers({ prop, key: entry.key }, {
          snapshotId: ctx.snapshotId, expectedType: prop === "spell" ? "spell" : "feat",
        });
        const official = members.filter(m => m.document && m.rulesEdition === refEdition
          && (m.role === "official-book" || m.role === "official-srd")).sort(compareComposeMembers);
        if (official.length) return official[0].uuid;
      }
      return materializedByKey.get(`${prop}|${entry.key}`)
        ?? entryCatalog.findExistingWorldDocument(prop, entry.key, ctx.snapshotId)?.uuid ?? null;
    }

    // 1. Resolve feature dependencies
    let missingDependencies = false;
    for (const fRef of featureRefs) {
      const fKey = makeFeatureLookupKey(fRef);
      if (featureUuidMap.has(fKey)) continue;

      /** @type {string | null} */
      let resolvedUuid = null;
      if (typeof snapshotClient.fetchEntityIndex === "function") {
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
          resolvedUuid = await existingDependencyUuid(fRef.prop, matched, fRef.rulesEdition);
          if (!resolvedUuid) missingDependencies = true;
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
                skipExternalProbe: true,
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
        resolvedUuid = await existingDependencyUuid("spell", matched, sRef.rulesEdition);
        if (!resolvedUuid) missingDependencies = true;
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

      if (resolvedUuid && !resolvedUuid.startsWith("Compendium.neptunium.")) {
        spellUuidMap.set(sKey, resolvedUuid);
        if (!spellUuidMap.has(nameOnlyKey)) spellUuidMap.set(nameOnlyKey, resolvedUuid);
      }
    }

    return {
      missingDependencies,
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
   * Convert an M5/M6 record and bind dependencies to visible official group members or existing World Items.
   * Only materialize missing grants on request when composition actually keeps base advancement.
   * @param {EntityType} entityType
   * @param {GenericEntityShardRecord} record
   * @param {Partial<GenericItemConversionOptions> & ItemPreparationOptions & { materializeDependencies?: boolean }} [overrides]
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

    if (entityType === "action" || entityType === "condition" || entityType === "table") {
      const options = { snapshotId, nameMode, descriptionLanguage, defaultImg: overrides.defaultImg };
      const base = entityType === "table"
        ? { ...convertTableRecord(record, options), ...record.identity, entityType, documentName: /** @type {const} */ ("RollTable") }
        : { ...convertJournalRecord(record, options), ...record.identity, entityType, documentName: /** @type {const} */ ("JournalEntry") };
      const inputs = await resolveDeliveryInputs(base.document, overrides);
      return {
        prop: entityType, documentName: base.documentName,
        ...composeDelivery(base, inputs),
        warnings: base.warnings, degraded: base.degraded,
      };
    }
    if (entityType === "spell" || entityType === "monster") {
      throw new Error(localize("NEPTUNIUM.Error.UnsupportedEntityType", { type: entityType }));
    }

    const sourceAliasMap = await entryCatalog.getSnapshotSourceAliasMap(ctx.storePath, snapshotId);
    const parentRace = entityType === "race"
      ? (overrides.parentRace ?? await loadParentRaceIfNeeded(record, ctx.storePath, snapshotId, sourceAliasMap))
      : null;

    const converter = entityType === "item" ? convertItemRecord
      : entityType === "class" ? convertClassRecord
      : entityType === "subclass" ? convertSubclassRecord
      : entityType === "race" ? convertRaceRecord
      : entityType === "background" ? convertBackgroundRecord : convertFeatureRecord;
    const needsBindings = ["class", "subclass", "background", "race", "item"].includes(entityType);
    const bindingContext = { snapshotId, storePath: ctx.storePath, nameMode, descriptionLanguage, sourceAliasMap };
    const bindings = needsBindings ? await resolveEntityDependencies(entityType, record, {
      ...bindingContext, materializeDependencies: entityType === "item" && Boolean(overrides.materializeDependencies),
    }) : null;
    /** @param {typeof bindings} refs */
    const convert = refs => converter(record, {
      snapshotId, nameMode, descriptionLanguage, defaultImg: overrides.defaultImg, extraRecipes: overrides.extraRecipes,
      parentRace,
      resolveFeatureUuid: overrides.resolveFeatureUuid ?? refs?.resolveFeatureUuid,
      resolveSpellUuid: overrides.resolveSpellUuid ?? refs?.resolveSpellUuid,
    });
    let converted = convert(bindings);
    const inputs = await resolveDeliveryInputs(converted.document, overrides);
    const assemble = () => composeDelivery({ ...record.identity, ...converted, entityType, documentName: "Item" }, inputs);
    let result = assemble();
    if (overrides.materializeDependencies && entityType !== "item" && bindings?.missingDependencies
      && !result.provenance.mechanics.reusedAdvancement) {
      const bound = await resolveEntityDependencies(entityType, record, { ...bindingContext, materializeDependencies: true });
      converted = convert(bound);
      result = assemble();
    }
    return {
      prop: entityType, documentName: "Item", ...result,
      warnings: converted.warnings, degraded: converted.degraded,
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
   * @param {ItemDeliveryOptions} [importOptions]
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
      targetId,
    });
    return importEntityData(entityType, prepared.document, targetId, {
      externalHandover: prepared.provenance.externalHandover,
      preferExternalAutomation: overrides.preferExternalAutomation,
    });
  }

  /**
   * Lazily fetch and embed referenced spells onto a cloned NPC Actor document without creating a World Actor yet.
   * Shared by `importMonsterData` and the M7 World Refresh service so NPC spell lists stay consistent.
   * @param {Dnd5eNpcDocumentData} documentData
   * @param {readonly MonsterSpellReference[]} [spellReferences]
   * @param {Partial<MonsterConversionOptions> & import('../../../types/foundry-dnd5e.d.ts').ComposeMemberScope} [options]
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
                excludeDocumentUuid: options.excludeDocumentUuid,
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

  return {
    resolveActiveContext,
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
    resolveSnapshotEntryForDocument: entryCatalog.resolveSnapshotEntryForDocument,
    // Legacy Medkit matcher, 由 C8 移除。
    matchWorldDocumentToSnapshot: entryCatalog.matchWorldDocumentToSnapshot,
    inspectSnapshotRecipeHint,
    invalidateCache: entryCatalog.invalidateCache,
  };
}
