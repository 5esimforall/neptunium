// @ts-check

import { normalizeKeyPart } from "../identity.mjs";
import { applyModMap, ensureArray, normaliseMods } from "./copy-mod-ops.mjs";
import { extractCopyRecordSource, resolveCopyVariables } from "./copy-vars.mjs";

/** @typedef {import('../../../../types/fiveetools.d.ts').LibraryKind} LibraryKind */
/** @typedef {import('../../../../types/fiveetools.d.ts').LoadedMonsterRecord} LoadedMonsterRecord */
/** @typedef {import('../../../../types/fiveetools.d.ts').Raw5etoolsMonster} Raw5etoolsMonster */
/** @typedef {import('../../../../types/fiveetools.d.ts').Raw5etoolsMonsterTemplate} Raw5etoolsMonsterTemplate */
/** @typedef {import('../../../../types/snapshot.d.ts').PairingAuditRow} PairingAuditRow */

const MERGE_REQUIRES_PRESERVE_BASE = new Set([
  "page",
  "otherSources",
  "referenceSources",
  "srd",
  "srd52",
  "basicRules",
  "basicRules2024",
  "reprintedAs",
  "hasFluff",
  "hasFluffImages",
  "hasToken",
  "tokenCredit",
  "tokenCustom",
  "foundryTokenScale",
  "altArt",
  "_versions",
  "variant",
  "soundClip",
  "dragonCastingColor",
  "dragonAge",
  "isNamedCreature",
  "isNpc",
  "legendaryGroup",
  "environment",
  "familiar",
]);

/** @type {Readonly<Record<string, ReadonlySet<string>>>} */
const MERGE_REQUIRES_PRESERVE_BY_PROP = Object.freeze({
  item: new Set(["lootTables", "tier"]),
});

/**
 * Build lookup key `(norm(source), norm(name))`.
 * @param {string} source
 * @param {string} name
 * @returns {string}
 */
function pairKey(source, name) {
  return `${normalizeKeyPart(source)}|${normalizeKeyPart(name)}`;
}

/**
 * Format numeric `level` safely for composite `_copy` lookup keys.
 * @param {unknown} rawLevel
 * @returns {string}
 */
function normalizeCopyLevel(rawLevel) {
  if (rawLevel === 0 || (typeof rawLevel === "number" && Number.isFinite(rawLevel))) {
    return String(rawLevel);
  }
  if (typeof rawLevel === "string" && rawLevel.trim()) {
    return rawLevel.trim();
  }
  return "";
}

/**
 * Collect non-empty normalized name aliases (`ENG_name`, `name`, optional `shortName`) on a record or `_copy` block.
 * @param {Record<string, unknown>} obj
 * @param {boolean} [includeShortName]
 * @returns {string[]}
 */
function collectNameAliases(obj, includeShortName = false) {
  /** @type {string[]} */
  const out = [];
  const candidates = includeShortName
    ? [obj.ENG_name, obj.shortName, obj.name]
    : [obj.ENG_name, obj.name];
  for (const val of candidates) {
    const norm = normalizeKeyPart(val);
    if (norm && !out.includes(norm)) out.push(norm);
  }
  return out;
}

/**
 * Build all lookup index keys for a candidate parent record across composite and simple entity schemas.
 * @param {string} entityProp
 * @param {Record<string, unknown>} raw
 * @param {string | null | undefined} subprop
 * @returns {string[]}
 */
function buildRecordCopyIndexKeys(entityProp, raw, subprop) {
  const src = normalizeKeyPart(extractCopyRecordSource(raw));
  if (!src) return [];

  const aliases = collectNameAliases(raw, entityProp === "subclass");
  if (aliases.length === 0) return [];

  /** @type {Set<string>} */
  const keys = new Set();
  for (const alias of aliases) {
    keys.add(`${src}|${alias}`);
    if (subprop) {
      keys.add(`${entityProp}:${subprop}|${src}|${alias}`);
    }
  }

  if (entityProp === "subclass") {
    const classSrc = normalizeKeyPart(raw.classSource);
    const className = normalizeKeyPart(raw.className);
    for (const alias of aliases) {
      keys.add(`subclass|${src}|${classSrc}|${className}|${alias}`);
      keys.add(`subclass|${src}|${classSrc}|*|${alias}`);
    }
  } else if (entityProp === "classFeature") {
    const classSrc = normalizeKeyPart(raw.classSource);
    const className = normalizeKeyPart(raw.className);
    const level = normalizeCopyLevel(raw.level);
    for (const alias of aliases) {
      keys.add(`classFeature|${src}|${classSrc}|${className}|${level}|${alias}`);
      keys.add(`classFeature|${src}|${classSrc}|*|${level}|${alias}`);
    }
  } else if (entityProp === "subclassFeature") {
    const classSrc = normalizeKeyPart(raw.classSource);
    const className = normalizeKeyPart(raw.className);
    const subSrc = normalizeKeyPart(raw.subclassSource);
    const subShort = normalizeKeyPart(raw.subclassShortName);
    const level = normalizeCopyLevel(raw.level);
    for (const alias of aliases) {
      keys.add(`subclassFeature|${src}|${classSrc}|${className}|${subSrc}|${subShort}|${level}|${alias}`);
      keys.add(`subclassFeature|${src}|${classSrc}|*|${subSrc}|*|${level}|${alias}`);
      keys.add(`subclassFeature|${src}|${classSrc}|*|${subSrc}|*|*|${alias}`);
    }
  } else if (entityProp === "race" && (subprop === "subrace" || raw.raceName || raw.raceSource)) {
    const raceSrc = normalizeKeyPart(raw.raceSource);
    const raceName = normalizeKeyPart(raw.raceName);
    for (const alias of aliases) {
      keys.add(`subrace|${src}|${raceSrc}|${raceName}|${alias}`);
      keys.add(`subrace|${src}|${raceSrc}|*|${alias}`);
    }
  } else if (entityProp === "deck" && (subprop === "card" || raw.set)) {
    const setNorm = normalizeKeyPart(raw.set);
    for (const alias of aliases) {
      keys.add(`card|${src}|${setNorm}|${alias}`);
    }
  }

  return [...keys];
}

/**
 * Build ordered parent lookup keys for a child `_copy` descriptor from most specific to safe fallback.
 * @param {string} entityProp
 * @param {Record<string, unknown>} copySpec
 * @param {string | null | undefined} childSubprop
 * @returns {string[]}
 */
function buildCopyParentCandidateKeys(entityProp, copySpec, childSubprop, fallbackSource = "") {
  const src = normalizeKeyPart(copySpec.source || fallbackSource);
  if (!src) return [];

  const aliases = collectNameAliases(copySpec, entityProp === "subclass");
  if (aliases.length === 0) return [];

  /** @type {string[]} */
  const candidates = [];
  /** @param {string} k */
  const pushUnique = k => {
    if (k && !candidates.includes(k)) candidates.push(k);
  };

  if (entityProp === "subclass") {
    const classSrc = normalizeKeyPart(copySpec.classSource);
    const className = normalizeKeyPart(copySpec.className);
    if (classSrc || className) {
      for (const alias of aliases) {
        if (className) pushUnique(`subclass|${src}|${classSrc}|${className}|${alias}`);
        pushUnique(`subclass|${src}|${classSrc}|*|${alias}`);
      }
      return candidates;
    }
  } else if (entityProp === "classFeature") {
    const classSrc = normalizeKeyPart(copySpec.classSource);
    const className = normalizeKeyPart(copySpec.className);
    const level = normalizeCopyLevel(copySpec.level);
    if (classSrc || className || level) {
      for (const alias of aliases) {
        if (className) pushUnique(`classFeature|${src}|${classSrc}|${className}|${level}|${alias}`);
        pushUnique(`classFeature|${src}|${classSrc}|*|${level}|${alias}`);
      }
      return candidates;
    }
  } else if (entityProp === "subclassFeature") {
    const classSrc = normalizeKeyPart(copySpec.classSource);
    const className = normalizeKeyPart(copySpec.className);
    const subSrc = normalizeKeyPart(copySpec.subclassSource);
    const subShort = normalizeKeyPart(copySpec.subclassShortName);
    const level = normalizeCopyLevel(copySpec.level);
    if (classSrc || className || subSrc || subShort || level) {
      for (const alias of aliases) {
        if (level) {
          pushUnique(`subclassFeature|${src}|${classSrc}|${className}|${subSrc}|${subShort}|${level}|${alias}`);
          pushUnique(`subclassFeature|${src}|${classSrc}|*|${subSrc}|*|${level}|${alias}`);
        } else {
          pushUnique(`subclassFeature|${src}|${classSrc}|*|${subSrc}|*|*|${alias}`);
        }
      }
      return candidates;
    }
  } else if (entityProp === "race") {
    const raceSrc = normalizeKeyPart(copySpec.raceSource);
    const raceName = normalizeKeyPart(copySpec.raceName);
    if (raceSrc || raceName) {
      for (const alias of aliases) {
        if (raceName) pushUnique(`subrace|${src}|${raceSrc}|${raceName}|${alias}`);
        pushUnique(`subrace|${src}|${raceSrc}|*|${alias}`);
      }
    }
  } else if (entityProp === "deck" && copySpec.set) {
    const setNorm = normalizeKeyPart(copySpec.set);
    for (const alias of aliases) {
      pushUnique(`card|${src}|${setNorm}|${alias}`);
    }
  }

  if (childSubprop) {
    for (const alias of aliases) {
      pushUnique(`${entityProp}:${childSubprop}|${src}|${alias}`);
      if (entityProp === "item" && childSubprop === "item") {
        pushUnique(`item:baseitem|${src}|${alias}`);
      }
    }
  }

  for (const alias of aliases) {
    pushUnique(`${src}|${alias}`);
  }
  return candidates;
}

/**
 * Apply top-level `_mod` block on an entity object in-place and delete `_mod`.
 * @param {Record<string, unknown>} target
 */
function applyTopLevelModInPlace(target) {
  if (!target._mod || typeof target._mod !== "object" || Array.isArray(target._mod)) {
    delete target._mod;
    return;
  }
  normaliseMods(target);
  const resolvedMod = /** @type {Record<string, unknown>} */ (resolveCopyVariables(target._mod, target));
  applyModMap(target, resolvedMod);
  delete target._mod;
}

/**
 * Apply Plutonium `DataUtil.generic.copyApplier.getCopy` onto one child entity from its resolved parent.
 * @param {Record<string, unknown>} copyFrom
 * @param {Record<string, unknown>} copyToInput
 * @param {Map<string, Raw5etoolsMonsterTemplate>} templateMap
 * @param {string} [entityProp]
 * @returns {Record<string, unknown>}
 */
function applyCopyMerge(copyFrom, copyToInput, templateMap, entityProp = "entity") {
  const copyTo = structuredClone(copyToInput);
  const copyMeta = copyTo._copy && typeof copyTo._copy === "object"
    ? structuredClone(/** @type {Record<string, unknown>} */ (copyTo._copy))
    : {};
  normaliseMods(copyMeta);

  /** @type {Raw5etoolsMonsterTemplate[]} */
  const templatesToApply = [];
  if (Array.isArray(copyMeta._templates)) {
    for (const ref of copyMeta._templates) {
      if (!ref || typeof ref !== "object") continue;
      const tpl = templateMap.get(pairKey(String(ref.source ?? ""), String(ref.name ?? "")));
      if (!tpl) continue;
      const clonedTpl = structuredClone(tpl);
      templatesToApply.push(clonedTpl);

      if (clonedTpl.apply?._mod) {
        normaliseMods(clonedTpl.apply);
        if (!copyMeta._mod || typeof copyMeta._mod !== "object") {
          copyMeta._mod = clonedTpl.apply._mod;
        } else {
          const dstMod = /** @type {Record<string, unknown[]>} */ (copyMeta._mod);
          for (const [k, v] of Object.entries(clonedTpl.apply._mod)) {
            const arr = ensureArray(v);
            dstMod[k] = dstMod[k] ? dstMod[k].concat(arr) : arr;
          }
        }
      }
    }
    copyTo._copy_templates = copyMeta._templates.map(t => ({ name: t.name, source: t.source }));
    delete copyMeta._templates;
  }

  const copyToRootProps = new Set(Object.keys(copyTo));
  const preserve = copyMeta._preserve && typeof copyMeta._preserve === "object"
    ? /** @type {Record<string, boolean>} */ (copyMeta._preserve)
    : {};
  const extraPreserveSet = MERGE_REQUIRES_PRESERVE_BY_PROP[entityProp];

  for (const k of Object.keys(copyFrom)) {
    if (copyTo[k] === null) {
      delete copyTo[k];
      continue;
    }
    if (copyTo[k] == null) {
      if (k === "ENG_name") {
        const sameOrInheritedName = !copyToRootProps.has("name")
          || normalizeKeyPart(copyTo.name) === normalizeKeyPart(copyFrom.name);
        if (preserve["*"] || preserve.ENG_name || sameOrInheritedName) {
          copyTo[k] = structuredClone(copyFrom[k]);
        }
      } else if (MERGE_REQUIRES_PRESERVE_BASE.has(k) || extraPreserveSet?.has(k)) {
        if (preserve["*"] || preserve[k]) {
          copyTo[k] = structuredClone(copyFrom[k]);
        }
      } else {
        copyTo[k] = structuredClone(copyFrom[k]);
      }
    }
  }

  for (const tpl of templatesToApply) {
    if (!tpl.apply?._root || typeof tpl.apply._root !== "object") continue;
    for (const [k, v] of Object.entries(tpl.apply._root)) {
      if (!copyToRootProps.has(k)) {
        copyTo[k] = structuredClone(v);
      }
    }
  }

  if (copyMeta._mod && typeof copyMeta._mod === "object" && !Array.isArray(copyMeta._mod)) {
    const resolvedMod = /** @type {Record<string, unknown>} */ (resolveCopyVariables(copyMeta._mod, copyTo));
    applyModMap(copyTo, resolvedMod);
  }

  if (copyTo._mod !== undefined) {
    applyTopLevelModInPlace(copyTo);
  }

  copyTo._isCopy = true;
  delete copyTo._copy;
  return copyTo;
}

/**
 * Generic 5etools `_copy` / `_mod` / `_templates` expander usable for spells, monsters, items,
 * classes, subclasses, features, races, backgrounds, decks, and all other 5etools entities.
 * Resolves multi-level inheritance recursively, detects cycles and missing parents, and avoids mutating inputs.
 * @template {{ raw: Record<string, unknown> & { name?: string, ENG_name?: string, source?: string, _copy?: any, _mod?: any }, subprop?: string | null, library: "english" | LibraryKind, sourceMeta?: any }} T
 * @param {readonly T[]} records
 * @param {{ templates?: readonly Raw5etoolsMonsterTemplate[], prop?: string }} [options]
 * @returns {{ expanded: T[], skipped: PairingAuditRow[] }}
 */
export function expandEntityCopies(records, options = {}) {
  const templates = options.templates ?? [];
  const entityProp = options.prop ?? "entity";

  /** @type {Map<string, Raw5etoolsMonsterTemplate>} */
  const templateMap = new Map();
  for (const tpl of templates) {
    if (!tpl?.source) continue;
    if (tpl.name) templateMap.set(pairKey(tpl.source, tpl.name), tpl);
    if (tpl.ENG_name) templateMap.set(pairKey(tpl.source, tpl.ENG_name), tpl);
  }

  /** @type {Map<string, number[]>} */
  const byLookupKey = new Map();
  for (let i = 0; i < records.length; i += 1) {
    const rec = records[i];
    const raw = rec?.raw;
    if (!raw || typeof raw !== "object") continue;
    const keys = buildRecordCopyIndexKeys(entityProp, raw, rec.subprop ?? null);
    for (const k of keys) {
      const list = byLookupKey.get(k);
      if (list) list.push(i);
      else byLookupKey.set(k, [i]);
    }
  }

  /** @type {Map<number, { ok: true, raw: Record<string, unknown> } | { ok: false, reason: string }>} */
  const resolved = new Map();
  const activeStack = new Set();

  /**
   * @param {number} index
   * @returns {{ ok: true, raw: Record<string, unknown> } | { ok: false, reason: string }}
   */
  function resolveAt(index) {
    const cached = resolved.get(index);
    if (cached) return cached;

    if (activeStack.has(index)) {
      return { ok: false, reason: "copy-cycle-detected" };
    }

    const rec = records[index];
    const raw = rec?.raw;
    if (!raw) {
      /** @type {{ ok: false, reason: string }} */
      const fail = { ok: false, reason: "missing-name-or-source" };
      resolved.set(index, fail);
      return fail;
    }

    if (!raw._copy) {
      const cloned = structuredClone(raw);
      if (cloned._mod !== undefined) {
        applyTopLevelModInPlace(cloned);
      }
      /** @type {{ ok: true, raw: Record<string, unknown> }} */
      const ok = { ok: true, raw: cloned };
      resolved.set(index, ok);
      return ok;
    }

    const copySpec = raw._copy && typeof raw._copy === "object"
      ? /** @type {Record<string, unknown>} */ (raw._copy)
      : {};
    const parentCandidates = buildCopyParentCandidateKeys(
      entityProp,
      copySpec,
      rec.subprop ?? null,
      extractCopyRecordSource(raw),
    );

    let parentIndex = -1;
    for (const pk of parentCandidates) {
      const matches = byLookupKey.get(pk);
      if (matches && matches.length > 0) {
        parentIndex = matches.find(mIdx => mIdx !== index) ?? matches[0];
        break;
      }
    }

    if (parentIndex === -1) {
      /** @type {{ ok: false, reason: string }} */
      const fail = { ok: false, reason: "copy-parent-not-found" };
      resolved.set(index, fail);
      return fail;
    }

    activeStack.add(index);
    const parentResult = resolveAt(parentIndex);
    activeStack.delete(index);

    if (!parentResult.ok) {
      resolved.set(index, parentResult);
      return parentResult;
    }

    const merged = applyCopyMerge(parentResult.raw, raw, templateMap, entityProp);
    /** @type {{ ok: true, raw: Record<string, unknown> }} */
    const ok = { ok: true, raw: merged };
    resolved.set(index, ok);
    return ok;
  }

  /** @type {T[]} */
  const expanded = [];
  /** @type {PairingAuditRow[]} */
  const skipped = [];

  for (let i = 0; i < records.length; i += 1) {
    const rec = records[i];
    const outcome = resolveAt(i);
    if (outcome.ok) {
      expanded.push({
        ...rec,
        raw: outcome.raw,
      });
    } else {
      const copyFallback = rec.raw?._copy && typeof rec.raw._copy === "object"
        ? /** @type {Record<string, unknown>} */ (rec.raw._copy)
        : null;
      skipped.push({
        library: rec.library,
        source: extractCopyRecordSource(rec.raw) || String(copyFallback?.source ?? ""),
        prop: entityProp,
        chineseName: rec.library === "english"
          ? ""
          : String(rec.raw?.name ?? copyFallback?.name ?? ""),
        englishName: rec.library === "english"
          ? String(rec.raw?.name ?? copyFallback?.name ?? "")
          : String(rec.raw?.ENG_name ?? copyFallback?.ENG_name ?? ""),
        status: "skipped",
        reason: outcome.reason,
      });
    }
  }

  return { expanded, skipped };
}

/**
 * Expand `_copy` / `_mod` / `_templates` chains across bestiary records without mutating input objects.
 * @param {readonly LoadedMonsterRecord[]} records
 * @param {readonly Raw5etoolsMonsterTemplate[]} [templates]
 * @returns {{ expanded: LoadedMonsterRecord[], skipped: PairingAuditRow[] }}
 */
export function expandMonsterCopies(records, templates = []) {
  const res = expandEntityCopies(
    /** @type {readonly LoadedMonsterRecord[]} */ (records),
    { templates, prop: "monster" },
  );
  return {
    expanded: /** @type {LoadedMonsterRecord[]} */ (res.expanded),
    skipped: res.skipped,
  };
}
