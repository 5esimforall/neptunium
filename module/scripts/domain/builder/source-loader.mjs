// @ts-check

import {
  ALL_ENTITY_TYPES,
  compareCodePoints,
  mapUniOriginToLibrary,
  normalizeKeyPart,
} from "../identity.mjs";
import { validateRecipeList } from "../recipes/validator.mjs";
import { extractInlineSideData, mergeSideDataDefinitions } from "../side-data.mjs";
import { sha256Hex } from "./hash-utils.mjs";
import { sourceWarning } from "./source-warning.mjs";

/** @typedef {import('../../../../types/fiveetools.d.ts').EntityType} EntityType */
/** @typedef {import('../../../../types/fiveetools.d.ts').LibraryKind} LibraryKind */
/** @typedef {import('../../../../types/fiveetools.d.ts').UniCatalogSource} UniCatalogSource */
/** @typedef {import('../../../../types/fiveetools.d.ts').UniFoundryIntegrations} UniFoundryIntegrations */
/** @typedef {import('../../../../types/fiveetools.d.ts').UniRecord} UniRecord */
/** @typedef {import('../../../../types/fiveetools.d.ts').UniSourceAliasEntry} UniSourceAliasEntry */
/** @typedef {import('../../../../types/fiveetools.d.ts').UniVocabularies} UniVocabularies */
/** @typedef {import('../../../../types/recipes.d.ts').RuleRecipe} RuleRecipe */
/** @typedef {import('../../../../types/snapshot.d.ts').LoadedUniCorpusDataset} LoadedUniCorpusDataset */
/** @typedef {import('../../../../types/snapshot.d.ts').LoadedUniEntityItem} LoadedUniEntityItem */
/** @typedef {import('../../../../types/snapshot.d.ts').SnapshotBuildProgress} SnapshotBuildProgress */
/** @typedef {import('../../../../types/snapshot.d.ts').SourceWarning} SourceWarning */
/** @typedef {import('../../../../types/snapshot.d.ts').VirtualSourceFS} VirtualSourceFS */

/** @type {readonly string[]} */
export const LOCAL_CORPUS_RECIPE_DIRS = Object.freeze(["custom/recipes"]);

/** @type {readonly string[]} */
export const LOCAL_CORPUS_RECIPE_FILES = Object.freeze(["custom/recipes.json"]);

/** @type {Readonly<Record<string, EntityType>>} */
const FOUNDRY_PROP_TO_ENTITY = Object.freeze({
  spell: "spell",
  foundrySpell: "spell",
  monster: "monster",
  foundryMonster: "monster",
  item: "item",
  foundryItem: "item",
  baseitem: "item",
  foundryBaseitem: "item",
  magicvariant: "item",
  foundryMagicvariant: "item",
  feat: "feat",
  foundryFeat: "feat",
  class: "class",
  foundryClass: "class",
  subclass: "subclass",
  foundrySubclass: "subclass",
  classFeature: "classFeature",
  foundryClassFeature: "classFeature",
  subclassFeature: "subclassFeature",
  foundrySubclassFeature: "subclassFeature",
  race: "race",
  foundryRace: "race",
  subrace: "race",
  foundrySubrace: "race",
  background: "background",
  foundryBackground: "background",
  optionalfeature: "optionalfeature",
  foundryOptionalfeature: "optionalfeature",
  action: "action",
  foundryAction: "action",
  condition: "condition",
  foundryCondition: "condition",
  disease: "condition",
  foundryDisease: "condition",
  status: "condition",
  foundryStatus: "condition",
  reward: "reward",
  foundryReward: "reward",
  object: "object",
  foundryObject: "object",
  vehicle: "vehicle",
  foundryVehicle: "vehicle",
  vehicleUpgrade: "vehicle",
  foundryVehicleUpgrade: "vehicle",
  facility: "bastion",
  foundryFacility: "bastion",
  bastion: "bastion",
  foundryBastion: "bastion",
  deck: "deck",
  foundryDeck: "deck",
  card: "deck",
  foundryCard: "deck",
  table: "table",
  foundryTable: "table",
});

const MONSTER_FEATURE_SIDECAR_PROPS = new Set([
  "foundryMonsterAction",
  "foundryMonsterTrait",
  "foundryMonsterBonus",
  "foundryMonsterReaction",
  "foundryMonsterLegendary",
  "foundryMonsterMythic",
  "monsterAction",
  "monsterTrait",
  "monsterBonus",
  "monsterReaction",
  "monsterLegendary",
  "monsterMythic",
]);

/**
 * Simple single-file domains under `entities/<domain>/records.json`.
 * @type {ReadonlyArray<{ prop: EntityType, domain: string, kindToSubprop: Readonly<Record<string, string | null | undefined>> }>}
 */
const SINGLE_DOMAIN_SPECS = Object.freeze([
  { prop: "feat", domain: "feats", kindToSubprop: { feat: null } },
  { prop: "race", domain: "species", kindToSubprop: { species: "race", subspecies: "subrace" } },
  { prop: "background", domain: "backgrounds", kindToSubprop: { background: null } },
  { prop: "optionalfeature", domain: "optional-features", kindToSubprop: { "optional-feature": null } },
  { prop: "action", domain: "actions", kindToSubprop: { action: null } },
  { prop: "condition", domain: "conditions", kindToSubprop: { condition: "condition", disease: "disease", status: "status" } },
  { prop: "reward", domain: "rewards", kindToSubprop: { reward: null, boon: "boon", cult: "cult" } },
  { prop: "object", domain: "objects", kindToSubprop: { object: null } },
  { prop: "vehicle", domain: "vehicles", kindToSubprop: { vehicle: "vehicle", "vehicle-upgrade": "vehicleUpgrade" } },
  { prop: "bastion", domain: "bastions", kindToSubprop: { facility: null } },
  { prop: "deck", domain: "decks", kindToSubprop: { deck: "deck", card: "card" } },
  { prop: "table", domain: "tables", kindToSubprop: { table: null } },
]);

/**
 * Resolve desired entity types Set cleanly from optional parameter.
 * @param {readonly EntityType[] | "all" | null | undefined} entityTypes
 * @returns {Set<EntityType>}
 */
export function resolveEntityTypeSet(entityTypes) {
  if (!entityTypes || entityTypes === "all") {
    return new Set(ALL_ENTITY_TYPES);
  }
  /** @type {Set<EntityType>} */
  const out = new Set();
  for (const item of entityTypes) {
    if (ALL_ENTITY_TYPES.includes(item)) {
      out.add(item);
    }
  }
  return out;
}

/**
 * Strip UTF-8 BOM and parse JSON.
 * @param {string} rawText
 * @returns {any}
 */
function parseJsonText(rawText) {
  return JSON.parse(rawText.replace(/^\uFEFF/, ""));
}

/**
 * Report progress safely.
 * @param {((p: SnapshotBuildProgress) => void) | undefined} onProgress
 * @param {string} stage
 * @param {number} current
 * @param {number} total
 * @param {string} [message]
 */
function reportProgress(onProgress, stage, current, total, message) {
  if (typeof onProgress === "function") {
    onProgress({ stage, current, total, ...(message ? { message } : {}) });
  }
}

/**
 * Normalize a standalone monster-feature sidecar (`foundryMonsterAction`, etc.)
 * into a monster-level `{ name, source, items: [...] }` sidecar.
 * @param {Record<string, unknown>} rawFeature
 * @returns {Record<string, unknown> | null}
 */
function normalizeMonsterFeatureSidecar(rawFeature) {
  const monsterSource = typeof rawFeature.monsterSource === "string" && rawFeature.monsterSource.trim()
    ? rawFeature.monsterSource.trim()
    : (typeof rawFeature.source === "string" ? rawFeature.source.trim() : "");
  const monsterZhName = typeof rawFeature.monsterName === "string" ? rawFeature.monsterName.trim() : "";
  const monsterEnName = typeof rawFeature.monsterENG_name === "string" ? rawFeature.monsterENG_name.trim() : "";
  const primaryMonsterName = monsterZhName || monsterEnName;
  if (!monsterSource || !primaryMonsterName) return null;

  const featureName = typeof rawFeature.ENG_name === "string" && rawFeature.ENG_name.trim()
    ? rawFeature.ENG_name.trim()
    : (typeof rawFeature.name === "string" ? rawFeature.name.trim() : "");
  if (!featureName) return null;

  const {
    monsterName: _dropMn,
    monsterENG_name: _dropMe,
    monsterSource: _dropMs,
    ...rest
  } = rawFeature;

  return {
    name: primaryMonsterName,
    ...(monsterEnName ? { ENG_name: monsterEnName } : {}),
    source: monsterSource,
    items: [{ ...rest, name: featureName }],
  };
}

/**
 * Canonicalize a source code through `catalog/source-aliases.json`.
 * @param {unknown} rawSource
 * @param {ReadonlyMap<string, string>} aliasMap
 * @returns {string}
 */
function canonicalizeSource(rawSource, aliasMap) {
  const trimmed = typeof rawSource === "string" ? rawSource.trim() : "";
  if (!trimmed) return "";
  return aliasMap.get(normalizeKeyPart(trimmed)) ?? trimmed;
}

/**
 * Build a deterministic Foundry sideData lookup from `integrations/foundry.json`.
 * Supports both exact `inlineByEntityId[entity.id]` and matched `standaloneSidecars`.
 * @param {UniFoundryIntegrations | null} integrations
 * @param {ReadonlyMap<string, string>} aliasMap
 */
function createFoundrySideDataIndex(integrations, aliasMap) {
  const inlineByEntityId = integrations?.inlineByEntityId && typeof integrations.inlineByEntityId === "object"
    ? integrations.inlineByEntityId
    : {};

  /** @type {Map<string, Record<string, unknown>>} */
  const exactMap = new Map();
  /** @type {Map<string, Record<string, unknown>>} */
  const qualifiedMap = new Map();

  /**
   * @param {Map<string, Record<string, unknown>>} map
   * @param {string} key
   * @param {Record<string, unknown>} data
   */
  const putMerged = (map, key, data) => {
    map.set(key, mergeSideDataDefinitions(map.get(key), data) ?? data);
  };

  const sidecars = Array.isArray(integrations?.standaloneSidecars) ? integrations.standaloneSidecars : [];
  for (const entry of sidecars) {
    if (!entry || typeof entry !== "object") continue;
    const rawProp = typeof entry.foundryProp === "string" ? entry.foundryProp : "";
    const rawData = entry.data && typeof entry.data === "object" && !Array.isArray(entry.data)
      ? /** @type {Record<string, unknown>} */ (entry.data)
      : null;
    if (!rawProp || !rawData) continue;

    /** @type {EntityType | undefined} */
    let prop;
    /** @type {Record<string, unknown> | null} */
    let data = rawData;

    if (MONSTER_FEATURE_SIDECAR_PROPS.has(rawProp)) {
      prop = "monster";
      data = normalizeMonsterFeatureSidecar(rawData);
    } else {
      prop = FOUNDRY_PROP_TO_ENTITY[rawProp];
    }
    if (!prop || !data) continue;

    const source = canonicalizeSource(data.source, aliasMap);
    if (!source) continue;
    const srcNorm = normalizeKeyPart(source);
    const names = [data.name, data.ENG_name]
      .filter(v => typeof v === "string" && v.trim())
      .map(v => normalizeKeyPart(v));
    if (names.length === 0) continue;

    const classNorm = normalizeKeyPart(data.className);
    const subNorm = normalizeKeyPart(data.subclassShortName ?? data.shortName);
    const levelVal = typeof data.level === "number" && Number.isInteger(data.level) ? String(data.level) : "";

    for (const nm of new Set(names)) {
      if (classNorm) {
        const qKey = `${prop}|${srcNorm}|${classNorm}|${subNorm}|${levelVal}|${nm}`;
        putMerged(qualifiedMap, qKey, data);
      }
      putMerged(exactMap, `${prop}|${srcNorm}|${nm}`, data);
    }
  }

  return {
    /**
     * Resolve combined standalone + inline Foundry sideData for one `UniRecord`.
     * @param {{
     *   prop: EntityType,
     *   uni: UniRecord,
     *   className?: string | null,
     *   subclassShortName?: string | null,
     * }} params
     * @returns {Record<string, unknown> | null}
     */
    resolve({ prop, uni, className = null, subclassShortName = null }) {
      const srcNorm = normalizeKeyPart(uni.meta?.source);
      const enNorm = normalizeKeyPart(uni.text?.en?.name);
      const zhNorm = normalizeKeyPart(uni.text?.zh?.name);
      const levelVal = typeof uni.stats?.level === "number" && Number.isInteger(uni.stats.level)
        ? String(uni.stats.level)
        : "";
      const classNorm = normalizeKeyPart(className);
      const subNorm = normalizeKeyPart(subclassShortName);

      /** @type {Record<string, unknown> | null} */
      let external = null;
      const candidateNames = [...new Set([enNorm, zhNorm].filter(Boolean))];
      for (const nm of candidateNames) {
        if (classNorm) {
          const qExact = qualifiedMap.get(`${prop}|${srcNorm}|${classNorm}|${subNorm}|${levelVal}|${nm}`);
          if (qExact) external = mergeSideDataDefinitions(external, qExact);
          else if (subNorm) {
            const qNoSub = qualifiedMap.get(`${prop}|${srcNorm}|${classNorm}||${levelVal}|${nm}`);
            if (qNoSub) external = mergeSideDataDefinitions(external, qNoSub);
          }
        }
        if (!external) {
          const direct = exactMap.get(`${prop}|${srcNorm}|${nm}`);
          if (direct) external = mergeSideDataDefinitions(external, direct);
        }
      }

      const rawInline = inlineByEntityId[uni.id];
      const inline = rawInline && typeof rawInline === "object"
        ? extractInlineSideData(rawInline)
        : null;

      return mergeSideDataDefinitions(external, inline);
    },
  };
}

/**
 * Discover relative JSON file paths for a partitioned domain under `entities/<domain>/`.
 * Uses `entities/<domain>/index.json` when available, otherwise falls back to listing `entities/<domain>/<subdir>`.
 * @param {VirtualSourceFS} fs
 * @param {string} domain
 * @param {string} fallbackSubdir
 * @returns {Promise<string[]>}
 */
async function discoverPartitionFiles(fs, domain, fallbackSubdir) {
  const indexRel = `entities/${domain}/index.json`;
  if (await fs.hasFile(indexRel)) {
    try {
      const idx = parseJsonText(await fs.readText(indexRel));
      if (Array.isArray(idx)) {
        /** @type {Set<string>} */
        const files = new Set();
        for (const row of idx) {
          if (typeof row?.file === "string" && row.file.trim()) {
            const rel = row.file.startsWith("entities/")
              ? row.file
              : `entities/${domain}/${row.file.replace(/^\/+/, "")}`;
            files.add(rel);
          }
        }
        if (files.size > 0) {
          return [...files].sort(compareCodePoints);
        }
      }
    } catch {
      // Fall through to directory listing
    }
  }
  return (await fs.listJsonFiles(`entities/${domain}/${fallbackSubdir}`)).sort(compareCodePoints);
}

/**
 * Extract `UniRecord[]` from either a bare JSON array or `{ records: UniRecord[] }`.
 * @param {unknown} doc
 * @returns {UniRecord[]}
 */
function extractRecordsArray(doc) {
  if (Array.isArray(doc)) return /** @type {UniRecord[]} */ (doc);
  if (doc && typeof doc === "object" && Array.isArray((/** @type {Record<string, unknown>} */ (doc)).records)) {
    return /** @type {UniRecord[]} */ ((/** @type {Record<string, unknown>} */ (doc)).records);
  }
  return [];
}

/**
 * Load a unified `5etools-uni` corpus directory (`KuroNeko/local-5etools`) from any `VirtualSourceFS`
 * (Node disk directory or browser `FileList` / `FileSystemDirectoryHandle`).
 * @param {{
 *   fs: VirtualSourceFS,
 *   entityTypes?: readonly EntityType[] | "all",
 *   recipeDirs?: readonly string[],
 *   recipeFiles?: readonly string[],
 *   onProgress?: (progress: SnapshotBuildProgress) => void,
 * }} options
 * @returns {Promise<LoadedUniCorpusDataset>}
 */
export async function loadUniCorpusFromFS({
  fs,
  entityTypes = ALL_ENTITY_TYPES,
  recipeDirs = LOCAL_CORPUS_RECIPE_DIRS,
  recipeFiles = LOCAL_CORPUS_RECIPE_FILES,
  onProgress,
}) {
  const wantTypes = resolveEntityTypeSet(entityTypes);

  if (!(await fs.hasFile("catalog/sources.json"))) {
    throw new Error(`Missing 5etools-uni source catalog "catalog/sources.json" in "${fs.label}".`);
  }

  /** @type {Array<{ label: string, sha256: string }>} */
  const signatureParts = [];
  /** @type {SourceWarning[]} */
  const warnings = [];

  /**
   * Read and hash a UTF-8 JSON file from `fs`, returning `null` on missing or malformed JSON.
   * @param {string} relPath
   * @param {import('../../../../types/snapshot.d.ts').SourceWarningCode} [warningCode]
   * @returns {Promise<any | null>}
   */
  async function readHashedJson(relPath, warningCode = "corpus-file-malformed") {
    if (!(await fs.hasFile(relPath))) return null;
    const rawText = (await fs.readText(relPath)).replace(/^\uFEFF/, "");
    signatureParts.push({ label: relPath, sha256: await sha256Hex(rawText) });
    try {
      return JSON.parse(rawText);
    } catch (error) {
      warnings.push(sourceWarning(warningCode, relPath, error));
      return null;
    }
  }

  reportProgress(onProgress, "read-corpus-catalog", 0, 1, "Reading catalog & integrations");

  const [rawSources, rawAliases, rawVocab, rawAuditManifest, rawFoundry] = await Promise.all([
    readHashedJson("catalog/sources.json"),
    readHashedJson("catalog/source-aliases.json"),
    readHashedJson("catalog/vocabularies.json"),
    readHashedJson("audit/manifest.json"),
    readHashedJson("integrations/foundry.json", "foundry-integration-malformed"),
  ]);

  /** @type {UniCatalogSource[]} */
  const catalogSources = Array.isArray(rawSources) ? rawSources : [];
  /** @type {Map<string, UniCatalogSource>} */
  const sourceByNormId = new Map();
  for (const s of catalogSources) {
    const norm = normalizeKeyPart(s?.id);
    if (norm && !sourceByNormId.has(norm)) {
      sourceByNormId.set(norm, s);
    }
  }

  /** @type {UniSourceAliasEntry[]} */
  const sourceAliases = Array.isArray(rawAliases) ? rawAliases : [];
  /** @type {Map<string, string>} */
  const aliasMap = new Map();
  for (const item of sourceAliases) {
    const aliasNorm = normalizeKeyPart(item?.alias);
    const canonical = typeof item?.canonical === "string" ? item.canonical.trim() : "";
    if (aliasNorm && canonical) {
      aliasMap.set(aliasNorm, canonical);
    }
  }

  /** @type {UniVocabularies} */
  const vocabularies = rawVocab && typeof rawVocab === "object" && !Array.isArray(rawVocab) ? rawVocab : {};
  const sideDataIndex = createFoundrySideDataIndex(
    rawFoundry && typeof rawFoundry === "object" ? rawFoundry : null,
    aliasMap,
  );

  /** @type {Partial<Record<EntityType, LoadedUniEntityItem[]>>} */
  const recordsByType = {};
  for (const prop of wantTypes) {
    recordsByType[prop] = [];
  }

  /** @type {Set<string>} */
  const seenIds = new Set();

  /**
   * Push one `UniRecord` into `recordsByType[prop]`, resolving `library` and `sideData`.
   * @param {{
   *   prop: EntityType,
   *   subprop: string | null,
   *   uni: UniRecord,
   *   legendaryGroup?: UniRecord | null,
   *   featureOwner?: { className: string | null, subclassName?: string | null },
   *   parentSpeciesId?: string | null,
   *   className?: string,
   *   subclassShortName?: string,
   * }} item
   */
  function addRecord({
    prop,
    subprop,
    uni,
    legendaryGroup = null,
    featureOwner,
    parentSpeciesId = null,
    className,
    subclassShortName,
  }) {
    if (!uni || typeof uni !== "object" || typeof uni.id !== "string" || !uni.id.trim()) return;
    if (!uni.meta || typeof uni.meta.source !== "string" || !uni.meta.source.trim()) return;
    if (seenIds.has(uni.id)) return;
    seenIds.add(uni.id);

    const sourceEntry = sourceByNormId.get(normalizeKeyPart(uni.meta.source)) ?? null;
    const library = mapUniOriginToLibrary(uni.meta, sourceEntry);
    const sideData = sideDataIndex.resolve({
      prop,
      uni,
      className: className ?? featureOwner?.className ?? null,
      subclassShortName: subclassShortName ?? null,
    });

    const target = recordsByType[prop];
    if (!target) return;
    target.push({
      uni,
      prop,
      subprop,
      library,
      sideData,
      ...(prop === "monster" ? { legendaryGroup } : {}),
      ...(featureOwner ? { featureOwner } : {}),
      ...(parentSpeciesId ? { parentSpeciesId } : {}),
      ...(className ? { className } : {}),
      ...(subclassShortName ? { subclassShortName } : {}),
    });
  }

  const wantClassFamily = wantTypes.has("class")
    || wantTypes.has("subclass")
    || wantTypes.has("classFeature")
    || wantTypes.has("subclassFeature");

  const activeSingleDomains = SINGLE_DOMAIN_SPECS.filter(spec => wantTypes.has(spec.prop));
  const totalDomainSteps = (wantTypes.has("spell") ? 1 : 0)
    + (wantTypes.has("monster") ? 1 : 0)
    + (wantTypes.has("item") ? 1 : 0)
    + (wantClassFamily ? 1 : 0)
    + activeSingleDomains.length;
  let domainStep = 0;

  // 1. Spells (`entities/spells/by-level/*.json`)
  if (wantTypes.has("spell")) {
    const files = await discoverPartitionFiles(fs, "spells", "by-level");
    for (const relPath of files) {
      const doc = await readHashedJson(relPath);
      for (const rec of extractRecordsArray(doc)) {
        if (rec?.kind === "spell") {
          addRecord({ prop: "spell", subprop: null, uni: rec });
        }
      }
    }
    domainStep += 1;
    reportProgress(onProgress, "read-corpus-entities", domainStep, Math.max(1, totalDomainSteps), "spells");
  }

  // 2. Monsters (`entities/monsters/by-type/*.json` + `entities/legendary-groups/records.json`)
  if (wantTypes.has("monster")) {
    /** @type {Map<string, UniRecord>} */
    const legendaryGroupById = new Map();
    const lgDoc = await readHashedJson("entities/legendary-groups/records.json");
    for (const lg of extractRecordsArray(lgDoc)) {
      if (lg && typeof lg.id === "string" && lg.id.trim()) {
        legendaryGroupById.set(lg.id, lg);
      }
    }

    const files = await discoverPartitionFiles(fs, "monsters", "by-type");
    for (const relPath of files) {
      const doc = await readHashedJson(relPath);
      for (const rec of extractRecordsArray(doc)) {
        if (rec?.kind === "monster") {
          const lgId = typeof rec.meta?.legendaryGroupId === "string" ? rec.meta.legendaryGroupId : "";
          const legendaryGroup = lgId ? legendaryGroupById.get(lgId) ?? null : null;
          addRecord({ prop: "monster", subprop: null, uni: rec, legendaryGroup });
        }
      }
    }
    domainStep += 1;
    reportProgress(onProgress, "read-corpus-entities", domainStep, Math.max(1, totalDomainSteps), "monsters");
  }

  // 3. Items (`entities/items/by-kind/*.json`, preserving `magic-variant` as template entries without Cartesian expansion)
  if (wantTypes.has("item")) {
    /** @type {Readonly<Record<string, string>>} */
    const itemKindToSubprop = {
      item: "item",
      "base-item": "baseitem",
      "magic-variant": "magicvariant",
    };
    const files = await discoverPartitionFiles(fs, "items", "by-kind");
    for (const relPath of files) {
      const doc = await readHashedJson(relPath);
      for (const rec of extractRecordsArray(doc)) {
        const subprop = typeof rec?.kind === "string" ? itemKindToSubprop[rec.kind] : undefined;
        if (!subprop) continue; // Skip `item-group`
        addRecord({ prop: "item", subprop, uni: rec });
      }
    }
    domainStep += 1;
    reportProgress(onProgress, "read-corpus-entities", domainStep, Math.max(1, totalDomainSteps), "items");
  }

  // 4. Classes / Subclasses / Class Features / Subclass Features (`entities/classes/by-class/*.json`)
  if (wantClassFamily) {
    const files = await discoverPartitionFiles(fs, "classes", "by-class");
    /** @type {UniRecord[]} */
    const allClasses = [];
    /** @type {UniRecord[]} */
    const allSubclasses = [];
    /** @type {UniRecord[]} */
    const allClassFeatures = [];
    /** @type {UniRecord[]} */
    const allSubclassFeatures = [];

    for (const relPath of files) {
      const doc = await readHashedJson(relPath);
      if (!doc || typeof doc !== "object") continue;
      if (Array.isArray(doc.classes)) allClasses.push(...doc.classes);
      if (Array.isArray(doc.subclasses)) allSubclasses.push(...doc.subclasses);
      if (Array.isArray(doc.classFeatures)) allClassFeatures.push(...doc.classFeatures);
      if (Array.isArray(doc.subclassFeatures)) allSubclassFeatures.push(...doc.subclassFeatures);
    }

    /** @type {Map<string, UniRecord>} */
    const classById = new Map();
    /** @type {Map<string, UniRecord>} */
    const classBySlugSource = new Map();
    /** @type {Map<string, UniRecord>} */
    const classBySlug = new Map();
    for (const cls of allClasses) {
      if (!cls?.id) continue;
      classById.set(cls.id, cls);
      const parts = cls.id.split(":");
      const slug = parts[2] ?? "";
      const srcNorm = normalizeKeyPart(cls.meta?.source);
      if (slug && srcNorm) classBySlugSource.set(`${slug}|${srcNorm}`, cls);
      if (slug && !classBySlug.has(slug)) classBySlug.set(slug, cls);
    }

    /** @type {Map<string, UniRecord>} */
    const subclassById = new Map();
    for (const sub of allSubclasses) {
      if (sub?.id) subclassById.set(sub.id, sub);
    }

    /**
     * Resolve parent class record from `meta.owner`.
     * @param {import('../../../../types/fiveetools.d.ts').UniOwnerRef | undefined} owner
     * @returns {UniRecord | null}
     */
    const resolveParentClass = owner => {
      if (!owner) return null;
      if (owner.parentId && classById.has(owner.parentId)) {
        return classById.get(owner.parentId) ?? null;
      }
      const slug = typeof owner.classSlug === "string" ? owner.classSlug : "";
      const srcNorm = normalizeKeyPart(owner.classSource);
      if (slug && srcNorm && classBySlugSource.has(`${slug}|${srcNorm}`)) {
        return classBySlugSource.get(`${slug}|${srcNorm}`) ?? null;
      }
      if (slug && classBySlug.has(slug)) {
        return classBySlug.get(slug) ?? null;
      }
      return null;
    };

    if (wantTypes.has("class")) {
      for (const cls of allClasses) {
        addRecord({ prop: "class", subprop: null, uni: cls });
      }
    }

    if (wantTypes.has("subclass")) {
      for (const sub of allSubclasses) {
        const parentClass = resolveParentClass(sub.meta?.owner);
        const className = parentClass?.text?.en?.name
          || parentClass?.text?.zh?.name
          || sub.meta?.owner?.classSlug
          || undefined;
        const subclassShortName = sub.text?.en?.shortName
          || sub.text?.zh?.shortName
          || sub.text?.en?.name
          || sub.text?.zh?.name
          || undefined;
        addRecord({
          prop: "subclass",
          subprop: null,
          uni: sub,
          className,
          subclassShortName,
          featureOwner: {
            className: parentClass?.text?.en?.name ?? null,
          },
        });
      }
    }

    if (wantTypes.has("classFeature")) {
      for (const cf of allClassFeatures) {
        const parentClass = resolveParentClass(cf.meta?.owner);
        const className = parentClass?.text?.en?.name
          || parentClass?.text?.zh?.name
          || cf.meta?.owner?.classSlug
          || undefined;
        addRecord({
          prop: "classFeature",
          subprop: null,
          uni: cf,
          className,
          featureOwner: {
            className: parentClass?.text?.en?.name ?? null,
          },
        });
      }
    }

    if (wantTypes.has("subclassFeature")) {
      for (const sf of allSubclassFeatures) {
        const owner = sf.meta?.owner;
        const parentSub = owner?.parentId ? subclassById.get(owner.parentId) ?? null : null;
        const parentClass = resolveParentClass(parentSub?.meta?.owner ?? owner);
        const className = parentClass?.text?.en?.name
          || parentClass?.text?.zh?.name
          || owner?.classSlug
          || undefined;
        const subclassShortName = parentSub?.text?.en?.shortName
          || parentSub?.text?.zh?.shortName
          || parentSub?.text?.en?.name
          || parentSub?.text?.zh?.name
          || owner?.subclassSlug
          || undefined;
        addRecord({
          prop: "subclassFeature",
          subprop: null,
          uni: sf,
          className,
          subclassShortName,
          featureOwner: {
            className: parentClass?.text?.en?.name ?? null,
            subclassName: parentSub?.text?.en?.name ?? null,
          },
        });
      }
    }

    domainStep += 1;
    reportProgress(onProgress, "read-corpus-entities", domainStep, Math.max(1, totalDomainSteps), "classes");
  }

  // 5. All single-file domains (`entities/<domain>/records.json`)
  for (const spec of activeSingleDomains) {
    const relPath = `entities/${spec.domain}/records.json`;
    const doc = await readHashedJson(relPath);
    for (const rec of extractRecordsArray(doc)) {
      if (typeof rec?.kind !== "string") continue;
      if (!Object.prototype.hasOwnProperty.call(spec.kindToSubprop, rec.kind)) continue;
      const subprop = spec.kindToSubprop[rec.kind];
      const parentSpeciesId = spec.prop === "race" && subprop === "subrace"
        ? (typeof rec.meta?.owner?.parentId === "string" ? rec.meta.owner.parentId : null)
        : null;
      addRecord({
        prop: spec.prop,
        subprop: subprop ?? null,
        uni: rec,
        parentSpeciesId,
      });
    }
    domainStep += 1;
    reportProgress(onProgress, "read-corpus-entities", domainStep, Math.max(1, totalDomainSteps), spec.domain);
  }

  // 6. Optional local declarative `RuleRecipe[]` files under `custom/recipes(.json|/*.json)`
  /** @type {RuleRecipe[]} */
  const recipes = [];
  /** @type {Set<string>} */
  const recipePaths = new Set();
  for (const relFile of recipeFiles) {
    if (relFile && await fs.hasFile(relFile)) recipePaths.add(relFile);
  }
  for (const relDir of recipeDirs) {
    if (!relDir) continue;
    for (const relFile of await fs.listJsonFiles(relDir)) {
      recipePaths.add(relFile);
    }
  }
  for (const relPath of [...recipePaths].sort(compareCodePoints)) {
    const parsedDoc = await readHashedJson(relPath, "recipe-file-malformed");
    if (!parsedDoc) continue;
    const validation = validateRecipeList(parsedDoc, { requireBilingual: false });
    recipes.push(...validation.validRecipes);
    for (const err of validation.errors) {
      warnings.push(sourceWarning("recipe-invalid", relPath, err));
    }
  }

  signatureParts.sort((a, b) => compareCodePoints(a.label, b.label));
  const inputSignature = await sha256Hex(
    signatureParts.map(part => `${part.label}:${part.sha256}\n`).join(""),
  );

  return {
    recordsByType,
    catalogSources,
    sourceAliases,
    vocabularies,
    recipes,
    warnings,
    meta: {
      kind: "5etools-uni",
      dirPath: fs.label,
      inputSignature,
      ...(rawAuditManifest?.totals && typeof rawAuditManifest.totals === "object"
        ? { corpusTotals: rawAuditManifest.totals }
        : {}),
    },
  };
}
