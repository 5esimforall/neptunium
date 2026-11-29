// @ts-check

import { normalizeKeyPart } from "../../module/scripts/domain/identity.mjs";

/** @typedef {import('../../types/fiveetools.d.ts').LibraryKind} LibraryKind */
/** @typedef {import('../../types/fiveetools.d.ts').LoadedMonsterRecord} LoadedMonsterRecord */
/** @typedef {import('../../types/fiveetools.d.ts').Raw5etoolsMonster} Raw5etoolsMonster */
/** @typedef {import('../../types/fiveetools.d.ts').Raw5etoolsMonsterTemplate} Raw5etoolsMonsterTemplate */
/** @typedef {import('../../types/snapshot.d.ts').PairingAuditRow} PairingAuditRow */

const NON_INHERITED_KEYS = new Set([
  "_copy",
  "_versions",
  "legendaryGroup",
  "variant",
  "soundClip",
  "dragonCastingColor",
  "dragonAge",
  "isNamedCreature",
  "isNpc",
  "hasToken",
  "hasFluff",
  "hasFluffImages",
  "reprintedAs",
  "srd",
  "srd52",
  "basicRules",
  "basicRules2024",
  "otherSources",
]);

const SIZE_ORDER = ["F", "D", "T", "S", "M", "L", "H", "G", "C"];

/** @type {Readonly<Record<string, "str" | "dex" | "con" | "int" | "wis" | "cha">>} */
const SKILL_ABILITY_MAP = Object.freeze({
  acrobatics: "dex",
  "animal handling": "wis",
  arcana: "int",
  athletics: "str",
  deception: "cha",
  history: "int",
  insight: "wis",
  intimidation: "cha",
  investigation: "int",
  medicine: "wis",
  nature: "int",
  perception: "wis",
  performance: "cha",
  persuasion: "cha",
  religion: "int",
  "sleight of hand": "dex",
  stealth: "dex",
  survival: "wis",
});

/**
 * Derive proficiency bonus from 5etools `cr` during `_mod.addSkills` expansion.
 * @param {unknown} rawCr
 * @returns {number}
 */
function computeCrProficiencyBonus(rawCr) {
  let val = rawCr;
  if (val && typeof val === "object" && !Array.isArray(val)) {
    val = /** @type {Record<string, unknown>} */ (val).cr;
  }
  let cr = NaN;
  if (typeof val === "number") {
    cr = val;
  } else if (typeof val === "string") {
    const trimmed = val.trim();
    const frac = /^(\d+)\s*\/\s*(\d+)$/.exec(trimmed);
    if (frac) {
      cr = Number(frac[1]) / Number(frac[2]);
    } else {
      cr = Number(trimmed);
    }
  }
  if (!Number.isFinite(cr) || cr < 1) return 2;
  return Math.max(2, Math.floor((cr - 1) / 4) + 2);
}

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
 * Resolve named element matching `targetName` across `name`, `ENG_name`, or plain string items.
 * @param {unknown} item
 * @param {string} targetNorm
 * @returns {boolean}
 */
function itemMatchesName(item, targetNorm) {
  if (typeof item === "string") {
    return normalizeKeyPart(item) === targetNorm;
  }
  if (item && typeof item === "object") {
    const obj = /** @type {Record<string, unknown>} */ (item);
    return normalizeKeyPart(obj.name) === targetNorm || normalizeKeyPart(obj.ENG_name) === targetNorm;
  }
  return false;
}

/**
 * Recursively transform string fields using `replaceFn`, skipping identity fields (`name`, `ENG_name`, `source`).
 * @param {unknown} node
 * @param {(text: string) => string} replaceFn
 * @param {string} [currentKey]
 * @returns {unknown}
 */
function mapStringsDeep(node, replaceFn, currentKey = "") {
  if (typeof node === "string") {
    if (currentKey === "name" || currentKey === "ENG_name" || currentKey === "source") {
      return node;
    }
    return replaceFn(node);
  }
  if (Array.isArray(node)) {
    return node.map(item => mapStringsDeep(item, replaceFn, currentKey));
  }
  if (node && typeof node === "object") {
    const out = /** @type {Record<string, unknown>} */ (node);
    for (const [k, v] of Object.entries(out)) {
      out[k] = mapStringsDeep(v, replaceFn, k);
    }
    return out;
  }
  return node;
}

/**
 * Build a string replacer matching 5etools `_mod.replaceTxt` semantics cleanly without throwing on regex edge cases.
 * @param {Record<string, unknown>} op
 * @returns {(input: string) => string}
 */
function makeTextReplacer(op) {
  const find = typeof op.replace === "string" ? op.replace : "";
  const replacement = typeof op.with === "string" ? op.with : "";
  if (!find) return str => str;
  const rawFlags = typeof op.flags === "string" ? op.flags : "g";
  const flags = rawFlags.includes("g") ? rawFlags : `${rawFlags}g`;
  try {
    const re = new RegExp(find, flags);
    return str => str.replace(re, replacement);
  } catch {
    return str => str.replaceAll(find, replacement);
  }
}

/**
 * Normalize an operation's `items` property into a cloned array.
 * @param {unknown} rawItems
 * @returns {unknown[]}
 */
function toItemsArray(rawItems) {
  if (rawItems === undefined) return [];
  const arr = Array.isArray(rawItems) ? rawItems : [rawItems];
  return structuredClone(arr);
}

/**
 * Shift `{@hit N}` or `{@dc N}` values inside spellcasting entries by numeric `delta`.
 * @param {unknown} node
 * @param {"hit" | "dc"} tag
 * @param {number} delta
 * @returns {unknown}
 */
function shiftSpellTag(node, tag, delta) {
  if (typeof node === "string") {
    const re = new RegExp(`\\{@${tag}\\s+([+-]?\\d+)([^}]*)\\}`, "g");
    return node.replace(re, (_, numStr, rest) => `{@${tag} ${Number(numStr) + delta}${rest}}`);
  }
  if (Array.isArray(node)) {
    return node.map(item => shiftSpellTag(item, tag, delta));
  }
  if (node && typeof node === "object") {
    const out = /** @type {Record<string, unknown>} */ (node);
    for (const [k, v] of Object.entries(out)) {
      out[k] = shiftSpellTag(v, tag, delta);
    }
    return out;
  }
  return node;
}

/**
 * Apply numeric scale or offset to a property (supporting `"*"` across nested object values).
 * @param {Record<string, unknown>} targetObj
 * @param {string} propName
 * @param {(val: unknown) => unknown} transform
 */
function applyPropTransform(targetObj, propName, transform) {
  if (propName === "*") {
    for (const [k, v] of Object.entries(targetObj)) {
      targetObj[k] = transform(v);
    }
    return;
  }
  if (Object.hasOwn(targetObj, propName)) {
    targetObj[propName] = transform(targetObj[propName]);
  }
}

/**
 * Add signed numeric delta to a string modifier (`"+6"` -> `"+4"`) or number.
 * @param {unknown} value
 * @param {number} delta
 * @returns {unknown}
 */
function addScalarToModifier(value, delta) {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value + delta;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (/^[+-]?\d+$/.test(trimmed)) {
      const next = Number(trimmed) + delta;
      return next >= 0 ? `+${next}` : String(next);
    }
  }
  return value;
}

/**
 * Apply a single 5etools `_mod` operation onto `target` monster object.
 * @param {Record<string, unknown>} target
 * @param {string} prop
 * @param {unknown} rawOp
 */
function applySingleModOp(target, prop, rawOp) {
  if (rawOp === "remove") {
    delete target[prop];
    return;
  }
  if (!rawOp || typeof rawOp !== "object" || Array.isArray(rawOp)) return;

  const op = /** @type {Record<string, unknown>} */ (rawOp);
  const mode = typeof op.mode === "string" ? op.mode : "";

  if (prop === "*" && mode === "replaceTxt") {
    const replacer = makeTextReplacer(op);
    mapStringsDeep(target, replacer);
    return;
  }

  switch (mode) {
    case "replaceTxt": {
      const replacer = makeTextReplacer(op);
      if (Object.hasOwn(target, prop)) {
        target[prop] = mapStringsDeep(target[prop], replacer, prop);
      }
      break;
    }
    case "replaceArr": {
      const arr = Array.isArray(target[prop]) ? /** @type {unknown[]} */ (target[prop]) : [];
      const needle = normalizeKeyPart(op.replace);
      const items = toItemsArray(op.items);
      const idx = arr.findIndex(item => itemMatchesName(item, needle));
      if (idx !== -1) {
        arr.splice(idx, 1, ...items);
      } else {
        arr.push(...items);
      }
      target[prop] = arr;
      break;
    }
    case "appendArr": {
      const arr = Array.isArray(target[prop]) ? /** @type {unknown[]} */ (target[prop]) : [];
      arr.push(...toItemsArray(op.items));
      target[prop] = arr;
      break;
    }
    case "prependArr": {
      const arr = Array.isArray(target[prop]) ? /** @type {unknown[]} */ (target[prop]) : [];
      arr.unshift(...toItemsArray(op.items));
      target[prop] = arr;
      break;
    }
    case "insertArr": {
      const arr = Array.isArray(target[prop]) ? /** @type {unknown[]} */ (target[prop]) : [];
      const index = typeof op.index === "number" && Number.isInteger(op.index)
        ? Math.max(0, Math.min(arr.length, op.index))
        : arr.length;
      arr.splice(index, 0, ...toItemsArray(op.items));
      target[prop] = arr;
      break;
    }
    case "appendIfNotExistsArr": {
      const arr = Array.isArray(target[prop]) ? /** @type {unknown[]} */ (target[prop]) : [];
      for (const item of toItemsArray(op.items)) {
        const serialized = JSON.stringify(item);
        const dup = arr.some(existing => {
          if (typeof existing === "string" && typeof item === "string") {
            return normalizeKeyPart(existing) === normalizeKeyPart(item);
          }
          if (existing && typeof existing === "object" && item && typeof item === "object") {
            const eName = normalizeKeyPart(/** @type {Record<string, unknown>} */ (existing).name);
            const iName = normalizeKeyPart(/** @type {Record<string, unknown>} */ (item).name);
            if (eName && iName && eName === iName) return true;
          }
          return JSON.stringify(existing) === serialized;
        });
        if (!dup) arr.push(item);
      }
      target[prop] = arr;
      break;
    }
    case "removeArr": {
      const arr = Array.isArray(target[prop]) ? /** @type {unknown[]} */ (target[prop]) : [];
      const rawNames = Array.isArray(op.names) ? op.names : [op.names];
      const targets = rawNames.map(n => normalizeKeyPart(n)).filter(Boolean);
      target[prop] = arr.filter(item => !targets.some(t => itemMatchesName(item, t)));
      break;
    }
    case "setProp": {
      const dotPath = typeof op.prop === "string" ? op.prop : "";
      if (!dotPath) break;
      const base = prop === "_" ? target : (
        target[prop] && typeof target[prop] === "object" && !Array.isArray(target[prop])
          ? /** @type {Record<string, unknown>} */ (target[prop])
          : (target[prop] = {})
      );
      const segments = dotPath.split(".").filter(Boolean);
      let cursor = /** @type {Record<string, unknown>} */ (base);
      for (let i = 0; i < segments.length - 1; i += 1) {
        const seg = segments[i];
        if (!cursor[seg] || typeof cursor[seg] !== "object" || Array.isArray(cursor[seg])) {
          cursor[seg] = {};
        }
        cursor = /** @type {Record<string, unknown>} */ (cursor[seg]);
      }
      const leaf = segments[segments.length - 1];
      if (op.value === null) {
        delete cursor[leaf];
      } else {
        cursor[leaf] = structuredClone(op.value);
      }
      break;
    }
    case "addSkills": {
      if (!target.skill || typeof target.skill !== "object" || Array.isArray(target.skill)) {
        target.skill = {};
      }
      const skillMap = /** @type {Record<string, unknown>} */ (target.skill);
      const rawSkills = op.skills && typeof op.skills === "object" ? /** @type {Record<string, unknown>} */ (op.skills) : {};
      const pb = computeCrProficiencyBonus(target.cr);
      for (const [sk, val] of Object.entries(rawSkills)) {
        if (typeof val === "number" && Number.isFinite(val)) {
          const ability = SKILL_ABILITY_MAP[sk.trim().toLowerCase()];
          const score = ability && typeof target[ability] === "number" ? target[ability] : 10;
          const mod = Math.floor((score - 10) / 2);
          const total = mod + Math.round(val * pb);
          skillMap[sk] = total >= 0 ? `+${total}` : String(total);
        } else if (val !== undefined) {
          skillMap[sk] = structuredClone(val);
        }
      }
      break;
    }
    case "addSenses": {
      const senses = Array.isArray(target.senses) ? /** @type {string[]} */ ([...target.senses]) : [];
      const toAdd = Array.isArray(op.senses) ? op.senses : [op.senses];
      for (const s of toAdd) {
        if (!s || typeof s !== "object") continue;
        const obj = /** @type {Record<string, unknown>} */ (s);
        const type = typeof obj.type === "string" ? obj.type.trim() : "";
        const range = typeof obj.range === "number" ? obj.range : null;
        if (type && range !== null) {
          senses.push(`${type} ${range} ft.`);
        }
      }
      target.senses = senses;
      break;
    }
    case "addSpells": {
      const list = Array.isArray(target.spellcasting) ? /** @type {Record<string, unknown>[]} */ (target.spellcasting) : [];
      if (!list.length) break;
      const sc = list[0];
      if (op.spells && typeof op.spells === "object") {
        if (!sc.spells || typeof sc.spells !== "object") sc.spells = {};
        const scSpells = /** @type {Record<string, Record<string, unknown>>} */ (sc.spells);
        for (const [lvl, block] of Object.entries(/** @type {Record<string, unknown>} */ (op.spells))) {
          if (!block || typeof block !== "object") continue;
          const b = /** @type {Record<string, unknown>} */ (block);
          const existing = scSpells[lvl] ?? { spells: [] };
          const curSpells = Array.isArray(existing.spells) ? [...existing.spells] : [];
          if (Array.isArray(b.spells)) curSpells.push(...structuredClone(b.spells));
          scSpells[lvl] = { ...existing, ...(typeof b.slots === "number" ? { slots: b.slots } : {}), spells: curSpells };
        }
      }
      if (Array.isArray(op.will)) {
        const curWill = Array.isArray(sc.will) ? [...sc.will] : [];
        curWill.push(...structuredClone(op.will));
        sc.will = curWill;
      }
      if (op.daily && typeof op.daily === "object") {
        if (!sc.daily || typeof sc.daily !== "object") sc.daily = {};
        const scDaily = /** @type {Record<string, unknown[]>} */ (sc.daily);
        for (const [freq, items] of Object.entries(/** @type {Record<string, unknown>} */ (op.daily))) {
          if (!Array.isArray(items)) continue;
          scDaily[freq] = [...(Array.isArray(scDaily[freq]) ? scDaily[freq] : []), ...structuredClone(items)];
        }
      }
      break;
    }
    case "replaceSpells": {
      const list = Array.isArray(target.spellcasting) ? /** @type {Record<string, unknown>[]} */ (target.spellcasting) : [];
      if (!list.length) break;
      const sc = list[0];
      if (op.spells && typeof op.spells === "object" && sc.spells && typeof sc.spells === "object") {
        const scSpells = /** @type {Record<string, { spells?: string[] }>} */ (sc.spells);
        for (const [lvl, rules] of Object.entries(/** @type {Record<string, unknown>} */ (op.spells))) {
          const entry = scSpells[lvl];
          if (!entry || !Array.isArray(entry.spells) || !Array.isArray(rules)) continue;
          for (const rule of rules) {
            if (!rule || typeof rule !== "object") continue;
            const rObj = /** @type {{ replace?: string, with?: string }} */ (rule);
            const idx = entry.spells.findIndex(sp => normalizeKeyPart(sp) === normalizeKeyPart(rObj.replace));
            if (idx !== -1 && typeof rObj.with === "string") {
              entry.spells[idx] = rObj.with;
            }
          }
        }
      }
      break;
    }
    case "removeSpells": {
      const list = Array.isArray(target.spellcasting) ? /** @type {Record<string, unknown>[]} */ (target.spellcasting) : [];
      if (!list.length) break;
      const sc = list[0];
      if (op.daily && typeof op.daily === "object" && sc.daily && typeof sc.daily === "object") {
        const scDaily = /** @type {Record<string, string[]>} */ (sc.daily);
        for (const [freq, removals] of Object.entries(/** @type {Record<string, unknown>} */ (op.daily))) {
          if (!Array.isArray(removals) || !Array.isArray(scDaily[freq])) continue;
          const dropSet = new Set(removals.map(r => normalizeKeyPart(r)));
          scDaily[freq] = scDaily[freq].filter(sp => !dropSet.has(normalizeKeyPart(sp)));
          if (scDaily[freq].length === 0) delete scDaily[freq];
        }
      }
      if (op.spells && typeof op.spells === "object" && sc.spells && typeof sc.spells === "object") {
        const scSpells = /** @type {Record<string, { spells?: string[] }>} */ (sc.spells);
        for (const [lvl, removals] of Object.entries(/** @type {Record<string, unknown>} */ (op.spells))) {
          if (!Array.isArray(removals) || !Array.isArray(scSpells[lvl]?.spells)) continue;
          const dropSet = new Set(removals.map(r => normalizeKeyPart(r)));
          scSpells[lvl].spells = scSpells[lvl].spells.filter(sp => !dropSet.has(normalizeKeyPart(sp)));
        }
      }
      break;
    }
    case "maxSize": {
      const maxIdx = SIZE_ORDER.indexOf(String(op.max ?? "").toUpperCase());
      if (maxIdx !== -1 && Array.isArray(target.size)) {
        target.size = target.size.map(sz => {
          const curIdx = SIZE_ORDER.indexOf(String(sz ?? "").toUpperCase());
          return curIdx > maxIdx ? SIZE_ORDER[maxIdx] : sz;
        });
      }
      break;
    }
    case "scalarMultXp": {
      const scalar = typeof op.scalar === "number" ? op.scalar : 1;
      const floor = op.floor !== false;
      if (target.cr && typeof target.cr === "object" && !Array.isArray(target.cr)) {
        const crObj = /** @type {Record<string, unknown>} */ (target.cr);
        if (typeof crObj.xp === "number") {
          const v = crObj.xp * scalar;
          crObj.xp = floor ? Math.floor(v) : v;
        }
      }
      break;
    }
    case "scalarMultProp": {
      const scalar = typeof op.scalar === "number" ? op.scalar : 1;
      const floor = op.floor !== false;
      const targetProp = typeof op.prop === "string" ? op.prop : "";
      const holder = prop === "_" ? target : target[prop];
      if (holder && typeof holder === "object" && !Array.isArray(holder) && targetProp) {
        applyPropTransform(/** @type {Record<string, unknown>} */ (holder), targetProp, v => {
          if (typeof v !== "number") return v;
          const scaled = v * scalar;
          return floor ? Math.floor(scaled) : scaled;
        });
      }
      break;
    }
    case "scalarAddProp": {
      const delta = typeof op.scalar === "number" ? op.scalar : 0;
      const targetProp = typeof op.prop === "string" ? op.prop : "*";
      const holder = prop === "_" ? target : target[prop];
      if (holder && typeof holder === "object" && !Array.isArray(holder)) {
        applyPropTransform(/** @type {Record<string, unknown>} */ (holder), targetProp, v => addScalarToModifier(v, delta));
      }
      break;
    }
    case "prefixSuffixStringProp": {
      const targetProp = typeof op.prop === "string" ? op.prop : "";
      const prefix = typeof op.prefix === "string" ? op.prefix : "";
      const suffix = typeof op.suffix === "string" ? op.suffix : "";
      const holder = prop === "_" ? target : target[prop];
      if (holder && typeof holder === "object" && !Array.isArray(holder) && targetProp) {
        const rec = /** @type {Record<string, unknown>} */ (holder);
        if (typeof rec[targetProp] === "string") {
          rec[targetProp] = `${prefix}${rec[targetProp]}${suffix}`;
        }
      }
      break;
    }
    case "scalarAddHit":
    case "scalarAddDc": {
      const delta = typeof op.scalar === "number" ? op.scalar : 0;
      const tag = mode === "scalarAddHit" ? "hit" : "dc";
      if (Object.hasOwn(target, prop)) {
        target[prop] = shiftSpellTag(target[prop], tag, delta);
      }
      break;
    }
    default:
      break;
  }
}

/**
 * Apply a 5etools `_mod` block (`{ "*": ..., "_": ..., "<prop>": ... }`) onto a monster object.
 * @param {Record<string, unknown>} target
 * @param {Record<string, unknown> | null | undefined} modObj
 */
function applyModMap(target, modObj) {
  if (!modObj || typeof modObj !== "object" || Array.isArray(modObj)) return;

  /** @type {Array<[string, unknown]>} */
  const ordered = [];
  if (Object.hasOwn(modObj, "*")) ordered.push(["*", modObj["*"]]);
  for (const [k, v] of Object.entries(modObj)) {
    if (k !== "*" && k !== "_") ordered.push([k, v]);
  }
  if (Object.hasOwn(modObj, "_")) ordered.push(["_", modObj["_"]]);

  for (const [prop, ops] of ordered) {
    const list = Array.isArray(ops) ? ops : [ops];
    for (const op of list) {
      applySingleModOp(target, prop, op);
    }
  }
}

/**
 * Resolve `_copy` inheritance and `_mod` / `_templates` mutations across a loaded monster pool.
 * Detects cycles and missing parents cleanly without throwing, returning skipped rows for audit.
 * @param {readonly LoadedMonsterRecord[]} records
 * @param {readonly Raw5etoolsMonsterTemplate[]} [templates]
 * @returns {{ expanded: LoadedMonsterRecord[], skipped: PairingAuditRow[] }}
 */
export function expandMonsterCopies(records, templates = []) {
  /** @type {Map<string, Raw5etoolsMonsterTemplate>} */
  const templateMap = new Map();
  for (const tpl of templates) {
    if (!tpl?.source || !tpl?.name) continue;
    templateMap.set(pairKey(tpl.source, tpl.name), tpl);
    if (tpl.ENG_name) {
      templateMap.set(pairKey(tpl.source, tpl.ENG_name), tpl);
    }
  }

  /** @type {Map<string, number[]>} */
  const byLookupKey = new Map();
  for (let i = 0; i < records.length; i += 1) {
    const raw = records[i]?.raw;
    if (!raw?.source || !raw?.name) continue;
    const keys = [pairKey(raw.source, raw.name)];
    if (raw.ENG_name) keys.push(pairKey(raw.source, raw.ENG_name));
    for (const k of keys) {
      const list = byLookupKey.get(k) ?? [];
      list.push(i);
      byLookupKey.set(k, list);
    }
  }

  /** @type {Map<number, { ok: true, raw: Raw5etoolsMonster } | { ok: false, reason: string }>} */
  const resolved = new Map();
  /** @type {Set<number>} */
  const activeStack = new Set();

  /**
   * Recursively resolve record `index`.
   * @param {number} index
   * @returns {{ ok: true, raw: Raw5etoolsMonster } | { ok: false, reason: string }}
   */
  function resolveAt(index) {
    const cached = resolved.get(index);
    if (cached) return cached;

    if (activeStack.has(index)) {
      return { ok: false, reason: "copy-cycle-detected" };
    }

    const entry = records[index];
    const raw = entry?.raw;
    if (!raw) {
      const fail = { ok: false, reason: "missing-name-or-source" };
      resolved.set(index, /** @type {{ ok: false, reason: string }} */ (fail));
      return /** @type {{ ok: false, reason: string }} */ (fail);
    }

    if (!raw._copy) {
      /** @type {{ ok: true, raw: Raw5etoolsMonster }} */
      const ok = { ok: true, raw: structuredClone(raw) };
      resolved.set(index, ok);
      return ok;
    }

    const copySpec = raw._copy;
    const parentSource = typeof copySpec.source === "string" ? copySpec.source : "";
    const parentCandidates = [];
    if (typeof copySpec.ENG_name === "string" && copySpec.ENG_name.trim()) {
      parentCandidates.push(pairKey(parentSource, copySpec.ENG_name));
    }
    if (typeof copySpec.name === "string" && copySpec.name.trim()) {
      parentCandidates.push(pairKey(parentSource, copySpec.name));
    }

    let parentIndex = -1;
    for (const pk of parentCandidates) {
      const matches = byLookupKey.get(pk);
      if (matches && matches.length > 0) {
        parentIndex = matches.find(mIdx => mIdx !== index) ?? matches[0];
        break;
      }
    }

    if (parentIndex === -1) {
      const fail = { ok: false, reason: "copy-parent-not-found" };
      resolved.set(index, /** @type {{ ok: false, reason: string }} */ (fail));
      return /** @type {{ ok: false, reason: string }} */ (fail);
    }

    activeStack.add(index);
    const parentResult = resolveAt(parentIndex);
    activeStack.delete(index);

    if (!parentResult.ok) {
      resolved.set(index, parentResult);
      return parentResult;
    }

    const preserve = copySpec._preserve && typeof copySpec._preserve === "object"
      ? copySpec._preserve
      : {};
    const merged = /** @type {Record<string, unknown>} */ (structuredClone(parentResult.raw));
    for (const stripped of NON_INHERITED_KEYS) {
      if (!preserve[stripped]) {
        delete merged[stripped];
      }
    }

    if (Array.isArray(copySpec._templates)) {
      for (const ref of copySpec._templates) {
        if (!ref?.source || !ref?.name) continue;
        const tpl = templateMap.get(pairKey(ref.source, ref.name));
        if (!tpl?.apply) continue;
        if (tpl.apply._root && typeof tpl.apply._root === "object") {
          for (const [k, v] of Object.entries(tpl.apply._root)) {
            merged[k] = structuredClone(v);
          }
        }
        if (tpl.apply._mod) {
          applyModMap(merged, tpl.apply._mod);
        }
      }
    }

    if (copySpec._mod) {
      applyModMap(merged, copySpec._mod);
    }

    for (const [k, v] of Object.entries(raw)) {
      if (k === "_copy") continue;
      merged[k] = structuredClone(v);
    }
    delete merged._copy;

    /** @type {{ ok: true, raw: Raw5etoolsMonster }} */
    const ok = { ok: true, raw: /** @type {Raw5etoolsMonster} */ (merged) };
    resolved.set(index, ok);
    return ok;
  }

  /** @type {LoadedMonsterRecord[]} */
  const expanded = [];
  /** @type {PairingAuditRow[]} */
  const skipped = [];

  for (let i = 0; i < records.length; i += 1) {
    const rec = records[i];
    const outcome = resolveAt(i);
    if (outcome.ok) {
      expanded.push({
        raw: outcome.raw,
        library: rec.library,
        sourceMeta: rec.sourceMeta ?? null,
      });
    } else {
      const lib = rec.library;
      skipped.push({
        library: lib,
        source: String(rec.raw?.source ?? ""),
        prop: "monster",
        chineseName: lib === "english" ? "" : String(rec.raw?.name ?? ""),
        englishName: lib === "english" ? String(rec.raw?.name ?? "") : String(rec.raw?.ENG_name ?? ""),
        status: "skipped",
        reason: outcome.reason,
      });
    }
  }

  return { expanded, skipped };
}
