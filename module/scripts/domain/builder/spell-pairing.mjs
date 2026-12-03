// @ts-check

import { TIME_UNIT_MAP } from "../conversion-utils.mjs";
import {
  buildSpellCanonicalKey,
  normalizeKeyPart,
  resolveRulesEdition,
} from "../identity.mjs";
import { pickBestMatchingRecipe } from "../recipes/registry.mjs";
import { extractInlineRecipe } from "../side-data.mjs";
import { expandEntityCopies } from "./copy-expander.mjs";
import {
  buildBookLookupMap,
  buildLookupPairKey,
  createAuditCollector,
  createChineseLibraryBuckets,
  createPairKeySideDataResolver,
  finalizePairedDataset,
  hasPageMismatch,
  partitionByUniqueKey,
  partitionChineseRecordsWithDisambiguation,
} from "./pairing-core.mjs";

/** @typedef {import('../../../../types/fiveetools.d.ts').LibraryKind} LibraryKind */
/** @typedef {import('../../../../types/fiveetools.d.ts').LoadedSpellRecord} LoadedSpellRecord */
/** @typedef {import('../../../../types/fiveetools.d.ts').PairingStatus} PairingStatus */
/** @typedef {import('../../../../types/fiveetools.d.ts').Raw5etoolsBookMeta} Raw5etoolsBookMeta */
/** @typedef {import('../../../../types/fiveetools.d.ts').Raw5etoolsSideDataSpell} Raw5etoolsSideDataSpell */
/** @typedef {import('../../../../types/fiveetools.d.ts').Raw5etoolsSpell} Raw5etoolsSpell */
/** @typedef {import('../../../../types/recipes.d.ts').RuleRecipe} RuleRecipe */
/** @typedef {import('../../../../types/snapshot.d.ts').PairedSpellDataset} PairedSpellDataset */
/** @typedef {import('../../../../types/snapshot.d.ts').SpellIndexEntry} SpellIndexEntry */
/** @typedef {import('../../../../types/snapshot.d.ts').SpellShardRecord} SpellShardRecord */

/**
 * Detect concentration flag from 5etools spell `duration` array.
 * @param {Raw5etoolsSpell | null} raw
 * @returns {boolean}
 */
function hasConcentration(raw) {
  if (!Array.isArray(raw?.duration)) return false;
  return raw.duration.some(
    part => Boolean(part && typeof part === "object" && /** @type {Record<string, unknown>} */ (part).concentration === true),
  );
}

/**
 * Detect ritual flag from 5etools spell `meta` object.
 * @param {Raw5etoolsSpell | null} raw
 * @returns {boolean}
 */
function isRitual(raw) {
  const meta = raw?.meta;
  return Boolean(meta && typeof meta === "object" && /** @type {Record<string, unknown>} */ (meta).ritual === true);
}

/**
 * Strictly pair English 5etools spells with local Chinese spells and optional Foundry side-data.
 * Never guesses by fuzzy similarity; preserves bilingual / en-only / zh-only tri-state and
 * logs every skipped or conflicting entry into `audit`.
 * @param {{
 *   englishEntries: LoadedSpellRecord[],
 *   chineseEntries: LoadedSpellRecord[],
 *   sideDataEntries?: Raw5etoolsSideDataSpell[],
 *   recipes?: readonly RuleRecipe[],
 *   books?: Raw5etoolsBookMeta[],
 *   bucketCount?: number | "adaptive",
 * }} params
 * @returns {PairedSpellDataset}
 */
export function pairSpellDataset({
  englishEntries,
  chineseEntries,
  sideDataEntries = [],
  recipes = [],
  books = [],
  bucketCount = 256,
}) {
  const bookMap = buildBookLookupMap(books);
  const { audit, pushAudit, getConflictCount } = createAuditCollector();
  const sideDataResolver = createPairKeySideDataResolver(sideDataEntries);
  const spellRecipes = Array.isArray(recipes) ? recipes.filter(r => r?.match?.prop === "spell") : [];

  const enExpandedRes = expandEntityCopies(englishEntries, { prop: "spell" });
  const cnExpandedRes = expandEntityCopies(chineseEntries, { prop: "spell" });
  for (const row of enExpandedRes.skipped) pushAudit(row);
  for (const row of cnExpandedRes.skipped) pushAudit(row);

  /** @type {LoadedSpellRecord[]} */
  const directEnglish = [];
  for (const rec of enExpandedRes.expanded) {
    const raw = rec.raw;
    if (!raw?.name || !raw?.source) {
      pushAudit({
        library: "english",
        source: String(raw?.source ?? ""),
        prop: "spell",
        chineseName: "",
        englishName: String(raw?.name ?? ""),
        status: "skipped",
        reason: "missing-name-or-source",
      });
      continue;
    }
    directEnglish.push(rec);
  }

  const { unique: englishUnique, duplicates: englishDuplicates } = partitionByUniqueKey(
    directEnglish,
    rec => buildLookupPairKey(rec.raw.source, rec.raw.name),
  );

  for (const dups of englishDuplicates.values()) {
    for (const rec of dups) {
      pushAudit({
        library: "english",
        source: rec.raw.source,
        prop: "spell",
        chineseName: "",
        englishName: rec.raw.name,
        status: "conflict",
        reason: "english-identity-not-unique",
      });
    }
  }

  const chineseByLib = /** @type {Map<LibraryKind, LoadedSpellRecord[]>} */ (createChineseLibraryBuckets());

  for (const rec of cnExpandedRes.expanded) {
    const raw = rec.raw;
    const lib = rec.library === "official" || rec.library === "third-party" || rec.library === "ours"
      ? rec.library
      : "third-party";
    if (!raw?.name || !raw?.source) {
      pushAudit({
        library: lib,
        source: String(raw?.source ?? ""),
        prop: "spell",
        chineseName: String(raw?.name ?? ""),
        englishName: String(raw?.ENG_name ?? ""),
        status: "skipped",
        reason: "missing-name-or-source",
      });
      continue;
    }
    chineseByLib.get(lib)?.push(rec);
  }

  /** @type {Map<string, { index: SpellIndexEntry, record: SpellShardRecord }>} */
  const emitted = new Map();
  /** @type {Set<string>} */
  const matchedEnglishKeys = new Set();
  /** @type {Map<string, string[]>} */
  const englishAuditNotes = new Map();

  /**
   * Store an emitted spell record, checking for cross-library canonical key collisions.
   * @param {{
   *   key: string,
   *   library: LibraryKind,
   *   pairingStatus: PairingStatus,
   *   english: Raw5etoolsSpell | null,
   *   chinese: Raw5etoolsSpell | null,
   *   sourceMeta: import('../../../../types/fiveetools.d.ts').Raw5etoolsSourceMeta | null,
   *   auditNotes?: string[],
   *   disambiguated?: boolean,
   * }} params
   */
  function emitSpell({
    key,
    library,
    pairingStatus,
    english,
    chinese,
    sourceMeta,
    auditNotes = [],
    disambiguated = false,
  }) {
    if (emitted.has(key)) {
      pushAudit({
        library,
        source: (chinese ?? english)?.source ?? "",
        prop: "spell",
        chineseName: chinese?.name ?? "",
        englishName: english?.name ?? chinese?.ENG_name ?? "",
        status: "conflict",
        reason: "duplicate-canonical-key",
      });
      return false;
    }

    const primary = english ?? chinese;
    if (!primary) return false;

    const source = primary.source;
    const bookMeta = bookMap.get(normalizeKeyPart(source)) ?? null;
    const rulesEdition = resolveRulesEdition({
      entry: english ?? chinese,
      sourceMeta,
      bookMeta,
    });
    const englishName = english?.name ?? (chinese?.ENG_name?.trim() || null);
    const chineseName = chinese?.name ?? null;
    const sideData = sideDataResolver.resolve({
      source,
      englishName,
      chineseName,
      englishRaw: english,
      chineseRaw: chinese,
      disambiguated,
    });
    const recipe = pickBestMatchingRecipe(spellRecipes, {
      prop: "spell",
      source,
      englishName,
      chineseName,
    });
    const hasRecipe = Boolean(recipe || extractInlineRecipe(english) || extractInlineRecipe(chinese));

    const bucket = "";
    const rawTime0 = Array.isArray(primary.time) && primary.time[0] && typeof primary.time[0] === "object"
      ? /** @type {Record<string, unknown>} */ (primary.time[0])
      : null;
    const rawUnit = typeof rawTime0?.unit === "string" ? rawTime0.unit.trim().toLowerCase() : "";
    const activationType = TIME_UNIT_MAP[rawUnit];

    /** @type {("vocal" | "somatic" | "material")[] | undefined} */
    let components;
    /** @type {number | undefined} */
    let materialCost;
    /** @type {boolean | undefined} */
    let materialConsumed;
    if (primary.components && typeof primary.components === "object" && !Array.isArray(primary.components)) {
      components = [];
      if (primary.components.v) components.push("vocal");
      if (primary.components.s) components.push("somatic");
      if (primary.components.m) components.push("material");
      const rawMat = primary.components.m;
      if (rawMat && typeof rawMat === "object" && !Array.isArray(rawMat)) {
        const matObj = /** @type {Record<string, unknown>} */ (rawMat);
        materialConsumed = Boolean(matObj.consume);
        materialCost = typeof matObj.cost === "number" && Number.isFinite(matObj.cost) && matObj.cost > 0
          ? Number((matObj.cost / 100).toFixed(2))
          : 0;
      } else {
        materialCost = 0;
        materialConsumed = false;
      }
    }

    /** @type {SpellIndexEntry} */
    const indexEntry = {
      key,
      bucket,
      source,
      rulesEdition,
      library,
      pairingStatus,
      englishName,
      chineseName,
      level: typeof primary.level === "number" ? primary.level : 0,
      school: typeof primary.school === "string" ? primary.school : "",
      ritual: isRitual(primary),
      concentration: hasConcentration(primary),
      hasSideData: sideData !== null,
      ...(hasRecipe ? { hasRecipe: true } : {}),
      ...(activationType ? { activationType } : {}),
      ...(components !== undefined ? { components } : {}),
      ...(materialCost !== undefined ? { materialCost } : {}),
      ...(materialConsumed !== undefined ? { materialConsumed } : {}),
    };

    /** @type {SpellShardRecord} */
    const shardRecord = {
      identity: {
        key,
        prop: "spell",
        source,
        rulesEdition,
        englishName,
        chineseName,
        library,
      },
      pairingStatus,
      english,
      chinese,
      sideData,
      ...(recipe ? { recipe } : {}),
      auditNotes,
    };

    emitted.set(key, { index: indexEntry, record: shardRecord });
    return true;
  }

  for (const lib of /** @type {const} */ (["official", "third-party", "ours"])) {
    const records = chineseByLib.get(lib) ?? [];
    const { resolved: cnResolved, conflicts: cnConflicts } = partitionChineseRecordsWithDisambiguation({
      records,
      library: lib,
      getPrimaryKey: rec => buildLookupPairKey(rec.raw.source, rec.raw.ENG_name || rec.raw.name),
      getChineseDisambiguationKey: rec => buildLookupPairKey(rec.raw.source, rec.raw.name),
      hasEnglishUpstreamMatch: pairKey => englishUnique.has(pairKey) || englishDuplicates.has(pairKey),
    });

    for (const rec of cnConflicts) {
      pushAudit({
        library: lib,
        source: rec.raw.source,
        prop: "spell",
        chineseName: rec.raw.name,
        englishName: String(rec.raw.ENG_name ?? ""),
        status: "conflict",
        reason: "chinese-identity-not-unique",
      });
    }

    for (const { primaryKey: pairKey, item: cnRec, disambiguated } of cnResolved) {
      const cn = cnRec.raw;
      const engNameCandidate = cn.ENG_name?.trim() || null;

      if (lib === "ours") {
        const key = buildSpellCanonicalKey({
          source: cn.source,
          englishName: engNameCandidate,
          chineseName: cn.name,
          disambiguateWithChinese: disambiguated,
        });
        const note = "local-homebrew-no-english-upstream";
        if (emitSpell({
          key,
          library: "ours",
          pairingStatus: "zh-only",
          english: null,
          chinese: cn,
          sourceMeta: cnRec.sourceMeta ?? null,
          auditNotes: [note],
          disambiguated,
        })) {
          pushAudit({
            library: "ours",
            source: cn.source,
            prop: "spell",
            chineseName: cn.name,
            englishName: engNameCandidate ?? "",
            status: "zh-only",
            reason: note,
          });
        }
        continue;
      }

      if (englishDuplicates.has(pairKey)) {
        pushAudit({
          library: lib,
          source: cn.source,
          prop: "spell",
          chineseName: cn.name,
          englishName: engNameCandidate ?? cn.name,
          status: "conflict",
          reason: "english-identity-not-unique",
        });
        continue;
      }

      const enRec = englishUnique.get(pairKey);
      if (!enRec) {
        const key = buildSpellCanonicalKey({
          source: cn.source,
          englishName: engNameCandidate,
          chineseName: cn.name,
          disambiguateWithChinese: disambiguated,
        });
        const reason = "no-english-upstream-match";
        if (emitSpell({
          key,
          library: lib,
          pairingStatus: "zh-only",
          english: null,
          chinese: cn,
          sourceMeta: cnRec.sourceMeta ?? null,
          auditNotes: [reason],
          disambiguated,
        })) {
          pushAudit({
            library: lib,
            source: cn.source,
            prop: "spell",
            chineseName: cn.name,
            englishName: engNameCandidate ?? "",
            status: "zh-only",
            reason,
          });
        }
        continue;
      }

      const en = enRec.raw;
      if (cn.level !== en.level) {
        const reason = "level-mismatch";
        pushAudit({
          library: lib,
          source: cn.source,
          prop: "spell",
          chineseName: cn.name,
          englishName: en.name,
          status: "conflict",
          reason,
        });
        const notes = englishAuditNotes.get(pairKey) ?? [];
        notes.push(`pairing-conflict:${reason}`);
        englishAuditNotes.set(pairKey, notes);
        continue;
      }

      if (lib === "official" && hasPageMismatch(cn, en)) {
        const reason = "page-mismatch";
        pushAudit({
          library: lib,
          source: cn.source,
          prop: "spell",
          chineseName: cn.name,
          englishName: en.name,
          status: "conflict",
          reason,
        });
        const notes = englishAuditNotes.get(pairKey) ?? [];
        notes.push(`pairing-conflict:${reason}`);
        englishAuditNotes.set(pairKey, notes);
        continue;
      }

      const key = buildSpellCanonicalKey({
        source: en.source,
        englishName: en.name,
        chineseName: cn.name,
      });

      if (emitSpell({
        key,
        library: lib,
        pairingStatus: "bilingual",
        english: en,
        chinese: cn,
        sourceMeta: cnRec.sourceMeta ?? enRec.sourceMeta ?? null,
      })) {
        matchedEnglishKeys.add(pairKey);
      }
    }
  }

  for (const [pairKey, enRec] of englishUnique.entries()) {
    if (matchedEnglishKeys.has(pairKey)) continue;
    const en = enRec.raw;
    const key = buildSpellCanonicalKey({
      source: en.source,
      englishName: en.name,
    });
    const notes = englishAuditNotes.get(pairKey) ?? [];
    const reason = "no-chinese-match";
    if (emitSpell({
      key,
      library: "official",
      pairingStatus: "en-only",
      english: en,
      chinese: null,
      sourceMeta: enRec.sourceMeta ?? null,
      auditNotes: notes.length ? notes : [reason],
    })) {
      pushAudit({
        library: "english",
        source: en.source,
        prop: "spell",
        chineseName: "",
        englishName: en.name,
        status: "en-only",
        reason,
      });
    }
  }

  return finalizePairedDataset({
    emitted,
    audit,
    conflictCount: getConflictCount(),
    bucketCount,
  });
}
