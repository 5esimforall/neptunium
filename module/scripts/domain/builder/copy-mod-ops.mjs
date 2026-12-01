// @ts-check

import { normalizeKeyPart } from "../identity.mjs";
import {
  abilityModNumber,
  crToPb,
  crToXpApprox,
  deepEquals,
  deleteAtPath,
  getAtPath,
  getMonsterShortName,
  replaceOutsideOrInsideTags,
  safeEvalMath,
  setAtPath,
  walkStrings,
} from "./copy-vars.mjs";

const COPY_ENTRY_PROPS = [
  "entries",
  "additionalEntries",
  "entriesHigherLevel",
  "action",
  "bonus",
  "reaction",
  "trait",
  "legendary",
  "mythic",
  "variant",
  "spellcasting",
  "actionHeader",
  "bonusHeader",
  "reactionHeader",
  "legendaryHeader",
  "mythicHeader",
];

const SIZE_ORDER = ["F", "D", "T", "S", "M", "L", "H", "G", "C"];
const PROPS_TAIL = ["_", "*"];
const SPELLCASTING_LIST_PROPS = ["constant", "will", "ritual"];
const SPELLCASTING_FREQ_PROPS = [
  "recharge",
  "legendary",
  "charges",
  "rest",
  "restLong",
  "daily",
  "weekly",
  "monthly",
  "yearly",
];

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


const ABILITY_KEYS = /** @type {const} */ (["str", "dex", "con", "int", "wis", "cha"]);

/**
 * Normalize `{ prop: val | val[] }` onto array form in-place (`_normaliseMods`).
 * @param {Record<string, unknown>} holder
 */
export function normaliseMods(holder) {
  const mod = holder._mod;
  if (!mod || typeof mod !== "object" || Array.isArray(mod)) return;
  const modRec = /** @type {Record<string, unknown>} */ (mod);
  for (const [k, v] of Object.entries(modRec)) {
    if (!Array.isArray(v)) {
      modRec[k] = [v];
    }
  }
}

/**
 * Ensure `obj[prop]` is an array (wrapping single values without mutating caller objects unreasonably).
 * @param {unknown} rawVal
 * @returns {unknown[]}
 */
export function ensureArray(rawVal) {
  if (Array.isArray(rawVal)) return rawVal;
  if (rawVal === undefined) return [];
  return [rawVal];
}

/**
 * Match a named array element by exact `name`, `ENG_name`, or normalized name fallback.
 * @param {unknown} item
 * @param {string} targetName
 * @returns {boolean}
 */
function itemMatchesExactOrNormName(item, targetName) {
  if (typeof item === "string") {
    return item === targetName || normalizeKeyPart(item) === normalizeKeyPart(targetName);
  }
  if (item && typeof item === "object") {
    const obj = /** @type {Record<string, unknown>} */ (item);
    return obj.name === targetName
      || obj.ENG_name === targetName
      || normalizeKeyPart(obj.name) === normalizeKeyPart(targetName)
      || normalizeKeyPart(obj.ENG_name) === normalizeKeyPart(targetName);
  }
  return false;
}

/**
 * Execute one `_mod` operation entry onto `copyTo` following Plutonium `copyApplier` (`Bundle.js` lines 10179–10691).
 * @param {Record<string, unknown>} copyTo
 * @param {readonly string[] | null} propPath
 * @param {unknown} modInfo
 */
function applySingleMod(copyTo, propPath, modInfo) {
  if (typeof modInfo === "string") {
    if (modInfo === "remove" && propPath) {
      deleteAtPath(copyTo, propPath);
    }
    return;
  }
  if (!modInfo || typeof modInfo !== "object" || Array.isArray(modInfo)) return;

  const op = /** @type {Record<string, unknown>} */ (modInfo);
  const mode = typeof op.mode === "string" ? op.mode : "";

  switch (mode) {
    case "appendStr": {
      if (!propPath) break;
      const existing = getAtPath(copyTo, propPath);
      const strVal = typeof op.str === "string" ? op.str : "";
      const joiner = typeof op.joiner === "string" ? op.joiner : "";
      setAtPath(copyTo, propPath, existing ? `${existing}${joiner}${strVal}` : strVal);
      break;
    }
    case "replaceName": {
      if (!propPath) break;
      const ents = getAtPath(copyTo, propPath);
      if (!Array.isArray(ents)) break;
      const replacePattern = typeof op.replace === "string" ? op.replace : "";
      if (!replacePattern) break;
      const flags = `g${typeof op.flags === "string" ? op.flags : ""}`;
      const re = new RegExp(replacePattern, flags);
      const withStr = typeof op.with === "string" ? op.with : "";
      const isTagInsensitive = Boolean(op.tagInsensitive);
      for (const ent of ents) {
        if (ent && typeof ent === "object" && typeof (/** @type {Record<string, unknown>} */ (ent)).name === "string") {
          const rec = /** @type {Record<string, unknown>} */ (ent);
          rec.name = replaceOutsideOrInsideTags(String(rec.name), re, withStr, isTagInsensitive);
        }
      }
      break;
    }
    case "replaceTxt": {
      if (!propPath) break;
      const ents = getAtPath(copyTo, propPath);
      if (!Array.isArray(ents)) break;
      const replacePattern = typeof op.replace === "string" ? op.replace : "";
      if (!replacePattern) break;
      const flags = `g${typeof op.flags === "string" ? op.flags : ""}`;
      const re = new RegExp(replacePattern, flags);
      const withStr = typeof op.with === "string" ? op.with : "";
      const isTagInsensitive = Boolean(op.tagInsensitive);
      const targetProps = Array.isArray(op.props) ? op.props : [null, "entries", "headerEntries", "footerEntries"];
      if (!targetProps.length) break;

      if (targetProps.includes(null)) {
        setAtPath(
          copyTo,
          propPath,
          ents.map(it => (typeof it === "string" ? replaceOutsideOrInsideTags(it, re, withStr, isTagInsensitive) : it)),
        );
      }
      const nextEnts = getAtPath(copyTo, propPath);
      if (!Array.isArray(nextEnts)) break;
      for (const ent of nextEnts) {
        if (!ent || typeof ent !== "object") continue;
        const rec = /** @type {Record<string, unknown>} */ (ent);
        for (const p of targetProps) {
          if (p == null || typeof p !== "string") continue;
          if (rec[p] !== undefined) {
            rec[p] = walkStrings(rec[p], s => replaceOutsideOrInsideTags(s, re, withStr, isTagInsensitive));
          }
        }
      }
      break;
    }
    case "prependArr": {
      if (!propPath) break;
      const items = structuredClone(ensureArray(op.items));
      const existing = getAtPath(copyTo, propPath);
      setAtPath(copyTo, propPath, Array.isArray(existing) ? [...items, ...existing] : items);
      break;
    }
    case "appendArr": {
      if (!propPath) break;
      const items = structuredClone(ensureArray(op.items));
      const existing = getAtPath(copyTo, propPath);
      setAtPath(copyTo, propPath, Array.isArray(existing) ? [...existing, ...items] : items);
      break;
    }
    case "appendIfNotExistsArr": {
      if (!propPath) break;
      const items = structuredClone(ensureArray(op.items));
      const existing = getAtPath(copyTo, propPath);
      if (!Array.isArray(existing)) {
        setAtPath(copyTo, propPath, items);
      } else {
        setAtPath(
          copyTo,
          propPath,
          existing.concat(items.filter(it => !existing.some(x => deepEquals(it, x)))),
        );
      }
      break;
    }
    case "replaceArr":
    case "replaceOrAppendArr": {
      if (!propPath) break;
      const items = structuredClone(ensureArray(op.items));
      const existing = getAtPath(copyTo, propPath);
      if (!Array.isArray(existing)) {
        if (mode === "replaceOrAppendArr") {
          setAtPath(copyTo, propPath, items);
        }
        break;
      }
      let ixOld = -1;
      if (op.replace && typeof op.replace === "object" && !Array.isArray(op.replace)) {
        const repObj = /** @type {Record<string, unknown>} */ (op.replace);
        if (typeof repObj.regex === "string") {
          const re = new RegExp(repObj.regex, typeof repObj.flags === "string" ? repObj.flags : "");
          ixOld = existing.findIndex(it => {
            if (typeof it === "string") return re.test(it);
            if (it && typeof it === "object") {
              const r = /** @type {Record<string, unknown>} */ (it);
              return (typeof r.name === "string" && re.test(r.name))
                || (typeof r.ENG_name === "string" && re.test(r.ENG_name));
            }
            return false;
          });
        } else if (typeof repObj.index === "number" && Number.isInteger(repObj.index)) {
          ixOld = repObj.index >= 0 && repObj.index < existing.length ? repObj.index : -1;
        }
      } else if (typeof op.replace === "string") {
        const replaceName = op.replace;
        ixOld = existing.findIndex(it => itemMatchesExactOrNormName(it, replaceName));
      }

      if (ixOld >= 0) {
        existing.splice(ixOld, 1, ...items);
      } else if (mode === "replaceOrAppendArr") {
        setAtPath(copyTo, propPath, [...existing, ...items]);
      }
      break;
    }
    case "insertArr": {
      if (!propPath) break;
      const existing = getAtPath(copyTo, propPath);
      if (!Array.isArray(existing)) break;
      const items = structuredClone(ensureArray(op.items));
      const idx = typeof op.index === "number" && op.index >= 0 ? Math.min(op.index, existing.length) : existing.length;
      existing.splice(idx, 0, ...items);
      break;
    }
    case "removeArr": {
      if (!propPath) break;
      const existing = getAtPath(copyTo, propPath);
      if (!Array.isArray(existing)) break;
      if (op.names !== undefined) {
        const namesToRemove = ensureArray(op.names).filter(x => typeof x === "string");
        for (const nameToRemove of namesToRemove) {
          const ix = existing.findIndex(it => itemMatchesExactOrNormName(it, String(nameToRemove)));
          if (ix >= 0) existing.splice(ix, 1);
        }
      } else if (op.items !== undefined) {
        const itemsToRemove = ensureArray(op.items);
        for (const itemToRemove of itemsToRemove) {
          const ix = existing.findIndex(it => deepEquals(it, itemToRemove));
          if (ix >= 0) existing.splice(ix, 1);
        }
      }
      break;
    }
    case "renameArr": {
      if (!propPath) break;
      const existing = getAtPath(copyTo, propPath);
      if (!Array.isArray(existing)) break;
      const renames = ensureArray(op.renames);
      for (const renameSpec of renames) {
        if (!renameSpec || typeof renameSpec !== "object") continue;
        const spec = /** @type {{ rename?: string, with?: string }} */ (renameSpec);
        if (typeof spec.rename !== "string" || typeof spec.with !== "string") continue;
        const hit = existing.find(ent => itemMatchesExactOrNormName(ent, spec.rename ?? ""));
        if (hit && typeof hit === "object") {
          (/** @type {Record<string, unknown>} */ (hit)).name = spec.with;
        }
      }
      break;
    }
    case "calculateProp": {
      if (typeof op.formula !== "string" || typeof op.prop !== "string") break;
      let holder = propPath ? getAtPath(copyTo, propPath) : copyTo;
      if (!holder || typeof holder !== "object" || Array.isArray(holder)) {
        if (!propPath) break;
        holder = {};
        setAtPath(copyTo, propPath, holder);
      }
      const substituted = op.formula.replace(/<\$([^$]+)\$>/g, (_m, varName) => {
        if (varName === "prof_bonus") return String(crToPb(copyTo.cr));
        if (varName.endsWith("_mod")) {
          const ab = varName.slice(0, -4).toLowerCase();
          return String(abilityModNumber(copyTo[ab]));
        }
        return "0";
      });
      const val = safeEvalMath(substituted);
      if (val !== null) {
        (/** @type {Record<string, unknown>} */ (holder))[op.prop] = val;
      }
      break;
    }
    case "scalarAddProp":
    case "scalarMultProp": {
      const scalar = typeof op.scalar === "number" ? op.scalar : (mode === "scalarMultProp" ? 1 : 0);
      const floor = Boolean(op.floor);
      const tgt = propPath ? getAtPath(copyTo, propPath) : copyTo;
      if (!tgt || typeof tgt !== "object" || Array.isArray(tgt)) break;
      const tgtObj = /** @type {Record<string, unknown>} */ (tgt);

      /** @param {string} key */
      const applyKey = key => {
        const cur = tgtObj[key];
        const num = Number(cur);
        if (!Number.isFinite(num)) return;
        let next = mode === "scalarAddProp" ? num + scalar : num * scalar;
        if (mode === "scalarMultProp" && floor) next = Math.floor(next);
        tgtObj[key] = typeof cur === "string" ? `${next >= 0 ? "+" : ""}${next}` : next;
      };

      if (op.prop === "*") {
        for (const k of Object.keys(tgtObj)) applyKey(k);
      } else if (typeof op.prop === "string" && op.prop) {
        applyKey(op.prop);
      }
      break;
    }
    case "addSenses": {
      const toAdd = ensureArray(op.senses);
      const senses = Array.isArray(copyTo.senses) ? [...copyTo.senses] : [];
      for (const s of toAdd) {
        if (!s || typeof s !== "object") continue;
        const senseObj = /** @type {{ type?: string, range?: number }} */ (s);
        const type = typeof senseObj.type === "string" ? senseObj.type.trim() : "";
        const range = typeof senseObj.range === "number" ? senseObj.range : null;
        if (!type || range === null) continue;
        let found = false;
        const re = new RegExp(`${type.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} (\\d+)`, "i");
        for (let i = 0; i < senses.length; i += 1) {
          if (typeof senses[i] !== "string") continue;
          const m = re.exec(senses[i]);
          if (m) {
            found = true;
            if (Number(m[1]) < range) {
              senses[i] = `${type} ${range} ft.`;
            }
            break;
          }
        }
        if (!found) senses.push(`${type} ${range} ft.`);
      }
      copyTo.senses = senses;
      break;
    }
    case "addSaves":
    case "addAllSaves": {
      const saveMap = copyTo.save && typeof copyTo.save === "object" && !Array.isArray(copyTo.save)
        ? /** @type {Record<string, unknown>} */ (copyTo.save)
        : {};
      const entries = mode === "addAllSaves"
        ? ABILITY_KEYS.map(ab => [ab, typeof op.saves === "number" ? op.saves : 1])
        : (op.saves && typeof op.saves === "object" ? Object.entries(/** @type {Record<string, unknown>} */ (op.saves)) : []);
      const pb = crToPb(copyTo.cr);
      for (const [saveKey, mult] of entries) {
        if (typeof mult !== "number" || !Number.isFinite(mult)) continue;
        const ab = String(saveKey).trim().toLowerCase();
        const total = Math.floor(mult * pb) + abilityModNumber(copyTo[ab]);
        const asText = total >= 0 ? `+${total}` : String(total);
        const existingNum = Number(saveMap[ab]);
        if (saveMap[ab] !== undefined && Number.isFinite(existingNum)) {
          if (existingNum < total) saveMap[ab] = asText;
        } else {
          saveMap[ab] = asText;
        }
      }
      copyTo.save = saveMap;
      break;
    }
    case "addSkills":
    case "addAllSkills": {
      const skillMap = copyTo.skill && typeof copyTo.skill === "object" && !Array.isArray(copyTo.skill)
        ? /** @type {Record<string, unknown>} */ (copyTo.skill)
        : {};
      const entries = mode === "addAllSkills"
        ? Object.keys(SKILL_ABILITY_MAP).map(sk => [sk, typeof op.skills === "number" ? op.skills : 1])
        : (op.skills && typeof op.skills === "object" ? Object.entries(/** @type {Record<string, unknown>} */ (op.skills)) : []);
      const pb = crToPb(copyTo.cr);
      for (const [skillKey, val] of entries) {
        const cleanSkill = String(skillKey).trim().toLowerCase();
        if (typeof val === "number" && Number.isFinite(val)) {
          const ab = SKILL_ABILITY_MAP[cleanSkill];
          const mod = ab ? abilityModNumber(copyTo[ab]) : 0;
          const total = Math.floor(val * pb) + mod;
          const asText = total >= 0 ? `+${total}` : String(total);
          const existingNum = Number(skillMap[skillKey]);
          if (skillMap[skillKey] !== undefined && Number.isFinite(existingNum)) {
            if (existingNum < total) skillMap[skillKey] = asText;
          } else {
            skillMap[skillKey] = asText;
          }
        } else if (val !== undefined) {
          skillMap[skillKey] = structuredClone(val);
        }
      }
      copyTo.skill = skillMap;
      break;
    }
    case "addSpells": {
      const list = Array.isArray(copyTo.spellcasting) ? /** @type {Record<string, unknown>[]} */ (copyTo.spellcasting) : [];
      if (!list.length) break;
      const sc = typeof op.name === "string"
        ? list.find(ent => ent && (ent.name === op.name || ent.ENG_name === op.name))
        : list[0];
      if (!sc) break;

      if (op.spells && typeof op.spells === "object" && !Array.isArray(op.spells)) {
        if (!sc.spells || typeof sc.spells !== "object") sc.spells = {};
        const scSpells = /** @type {Record<string, Record<string, unknown>>} */ (sc.spells);
        for (const [lvl, blockNu] of Object.entries(/** @type {Record<string, unknown>} */ (op.spells))) {
          if (!blockNu || typeof blockNu !== "object" || Array.isArray(blockNu)) continue;
          const nuRec = /** @type {Record<string, unknown>} */ (blockNu);
          if (!scSpells[lvl]) {
            scSpells[lvl] = structuredClone(nuRec);
          } else {
            const oldRec = scSpells[lvl];
            for (const [kk, vv] of Object.entries(nuRec)) {
              if (oldRec[kk] === undefined) {
                oldRec[kk] = structuredClone(vv);
              } else if (Array.isArray(oldRec[kk]) && Array.isArray(vv)) {
                oldRec[kk] = oldRec[kk].concat(structuredClone(vv))
                  .sort((a, b) => String(a).toLowerCase().localeCompare(String(b).toLowerCase()));
              } else {
                oldRec[kk] = structuredClone(vv);
              }
            }
          }
        }
      }
      for (const lp of SPELLCASTING_LIST_PROPS) {
        if (!Array.isArray(op[lp])) continue;
        const cur = Array.isArray(sc[lp]) ? [.../** @type {unknown[]} */ (sc[lp])] : [];
        cur.push(...structuredClone(op[lp]));
        sc[lp] = cur;
      }
      for (const fp of SPELLCASTING_FREQ_PROPS) {
        if (!op[fp] || typeof op[fp] !== "object" || Array.isArray(op[fp])) continue;
        if (!sc[fp] || typeof sc[fp] !== "object") sc[fp] = {};
        const mapObj = /** @type {Record<string, unknown[]>} */ (sc[fp]);
        for (const [fk, arr] of Object.entries(/** @type {Record<string, unknown>} */ (op[fp]))) {
          if (!Array.isArray(arr)) continue;
          mapObj[fk] = [...(Array.isArray(mapObj[fk]) ? mapObj[fk] : []), ...structuredClone(arr)];
        }
      }
      break;
    }
    case "replaceSpells": {
      const list = Array.isArray(copyTo.spellcasting) ? /** @type {Record<string, unknown>[]} */ (copyTo.spellcasting) : [];
      if (!list.length) break;
      const sc = list[0];

      /**
       * @param {Record<string, unknown>} holder
       * @param {{ replace?: string, with?: unknown }} replaceMeta
       * @param {string} key
       */
      const handleReplace = (holder, replaceMeta, key) => {
        const arr = holder[key];
        if (!Array.isArray(arr) || typeof replaceMeta.replace !== "string") return;
        const withArr = structuredClone(ensureArray(replaceMeta.with));
        const ix = arr.findIndex(sp => sp === replaceMeta.replace || normalizeKeyPart(sp) === normalizeKeyPart(replaceMeta.replace));
        if (ix >= 0) {
          arr.splice(ix, 1, ...withArr);
          arr.sort((a, b) => String(a).toLowerCase().localeCompare(String(b).toLowerCase()));
        }
      };

      if (op.spells && typeof op.spells === "object" && sc.spells && typeof sc.spells === "object") {
        const scSpells = /** @type {Record<string, Record<string, unknown>>} */ (sc.spells);
        for (const [lvl, metas] of Object.entries(/** @type {Record<string, unknown>} */ (op.spells))) {
          if (!scSpells[lvl] || !Array.isArray(metas)) continue;
          for (const meta of metas) {
            if (meta && typeof meta === "object") {
              handleReplace(scSpells[lvl], /** @type {{ replace?: string, with?: unknown }} */ (meta), "spells");
            }
          }
        }
      }
      for (const fp of SPELLCASTING_FREQ_PROPS) {
        if (!op[fp] || typeof op[fp] !== "object" || !sc[fp] || typeof sc[fp] !== "object") continue;
        const scMap = /** @type {Record<string, unknown>} */ (sc[fp]);
        for (const [fk, metas] of Object.entries(/** @type {Record<string, unknown>} */ (op[fp]))) {
          if (!Array.isArray(metas)) continue;
          for (const meta of metas) {
            if (meta && typeof meta === "object") {
              handleReplace(scMap, /** @type {{ replace?: string, with?: unknown }} */ (meta), fk);
            }
          }
        }
      }
      break;
    }
    case "removeSpells": {
      const list = Array.isArray(copyTo.spellcasting) ? /** @type {Record<string, unknown>[]} */ (copyTo.spellcasting) : [];
      if (!list.length) break;
      const sc = list[0];

      if (op.spells && typeof op.spells === "object" && sc.spells && typeof sc.spells === "object") {
        const scSpells = /** @type {Record<string, { spells?: string[] }>} */ (sc.spells);
        for (const [lvl, removals] of Object.entries(/** @type {Record<string, unknown>} */ (op.spells))) {
          if (!Array.isArray(removals) || !Array.isArray(scSpells[lvl]?.spells)) continue;
          const dropSet = new Set(removals.map(r => normalizeKeyPart(r)));
          scSpells[lvl].spells = scSpells[lvl].spells.filter(sp => !dropSet.has(normalizeKeyPart(sp)));
        }
      }
      for (const lp of SPELLCASTING_LIST_PROPS) {
        if (!Array.isArray(op[lp]) || !Array.isArray(sc[lp])) continue;
        const dropSet = new Set((/** @type {unknown[]} */ (op[lp])).map(r => normalizeKeyPart(r)));
        sc[lp] = (/** @type {unknown[]} */ (sc[lp])).filter(sp => !dropSet.has(normalizeKeyPart(sp)));
      }
      for (const fp of SPELLCASTING_FREQ_PROPS) {
        if (!op[fp] || typeof op[fp] !== "object" || !sc[fp] || typeof sc[fp] !== "object") continue;
        const scMap = /** @type {Record<string, unknown[]>} */ (sc[fp]);
        for (const [fk, removals] of Object.entries(/** @type {Record<string, unknown>} */ (op[fp]))) {
          if (!Array.isArray(removals) || !Array.isArray(scMap[fk])) continue;
          const dropSet = new Set(removals.map(r => normalizeKeyPart(r)));
          scMap[fk] = scMap[fk].filter(sp => !dropSet.has(normalizeKeyPart(sp)));
          if (scMap[fk].length === 0) delete scMap[fk];
        }
      }
      break;
    }
    case "maxSize": {
      const maxIdx = SIZE_ORDER.indexOf(String(op.max ?? "").toUpperCase());
      if (maxIdx === -1 || !Array.isArray(copyTo.size)) break;
      const sorted = [...copyTo.size].sort((a, b) => SIZE_ORDER.indexOf(String(a).toUpperCase()) - SIZE_ORDER.indexOf(String(b).toUpperCase()));
      const next = sorted.filter(sz => SIZE_ORDER.indexOf(String(sz).toUpperCase()) <= maxIdx);
      copyTo.size = next.length > 0 ? next : [SIZE_ORDER[maxIdx]];
      break;
    }
    case "scalarMultXp": {
      const scalar = typeof op.scalar === "number" ? op.scalar : 1;
      const floor = Boolean(op.floor);
      const scaleXp = (/** @type {number} */ v) => (floor ? Math.floor(v * scalar) : v * scalar);
      if (copyTo.cr && typeof copyTo.cr === "object" && !Array.isArray(copyTo.cr)) {
        const crObj = /** @type {Record<string, unknown>} */ (copyTo.cr);
        const curXp = typeof crObj.xp === "number" ? crObj.xp : crToXpApprox(crObj);
        crObj.xp = scaleXp(curXp);
      } else if (copyTo.cr !== undefined) {
        const curXp = crToXpApprox(copyTo.cr);
        copyTo.cr = { cr: copyTo.cr, xp: scaleXp(curXp) };
      }
      break;
    }
    case "setProp": {
      const propPathCombined = typeof op.prop === "string" && op.prop ? op.prop.split(".") : [];
      if (propPath && !(propPath.length === 1 && propPath[0] === "*")) {
        propPathCombined.unshift(...propPath);
      }
      setAtPath(copyTo, propPathCombined, structuredClone(op.value));
      break;
    }
    case "prefixSuffixStringProp": {
      const propPathCombined = typeof op.prop === "string" && op.prop ? op.prop.split(".") : [];
      if (propPath && !(propPath.length === 1 && propPath[0] === "*")) {
        propPathCombined.unshift(...propPath);
      }
      const cur = getAtPath(copyTo, propPathCombined);
      if (typeof cur === "string") {
        const prefix = typeof op.prefix === "string" ? op.prefix : "";
        const suffix = typeof op.suffix === "string" ? op.suffix : "";
        setAtPath(copyTo, propPathCombined, `${prefix}${cur}${suffix}`);
      }
      break;
    }
    case "scalarAddHit":
    case "scalarAddDc": {
      if (!propPath) break;
      const valExisting = getAtPath(copyTo, propPath);
      if (valExisting === undefined) break;
      const delta = typeof op.scalar === "number" ? op.scalar : 0;
      const tag = mode === "scalarAddHit" ? "hit" : "dc";
      const re = tag === "hit" ? /\{@hit ([-+]?\d+)\}/g : /\{@dc (\d+)(\|[^}]*)?\}/g;
      setAtPath(
        copyTo,
        propPath,
        walkStrings(valExisting, s => s.replace(re, (_m, n) => `{@${tag} ${Number(n) + delta}}`)),
      );
      break;
    }
    default:
      break;
  }
}

/**
 * Apply normalized `_mod` dictionary following Plutonium `_sortProps` order (`named props` -> `"_"` -> `"*"`).
 * @param {Record<string, unknown>} copyTo
 * @param {Record<string, unknown>} modObj
 */
export function applyModMap(copyTo, modObj) {
  const entries = Object.entries(modObj).sort(([propA], [propB]) => PROPS_TAIL.indexOf(propA) - PROPS_TAIL.indexOf(propB));
  for (const [prop, rawInfos] of entries) {
    const modInfos = ensureArray(rawInfos);
    const targetProps = prop === "*"
      ? COPY_ENTRY_PROPS
      : (prop === "_" ? [null] : [prop]);
    for (const targetProp of targetProps) {
      const propPath = targetProp ? targetProp.split(".") : null;
      for (const modInfo of modInfos) {
        applySingleMod(copyTo, propPath, modInfo);
      }
    }
  }
}
