// @ts-check

/** @typedef {import('../../../types/foundry-dnd5e.d.ts').LiveActivitySuiteReport} LiveActivitySuiteReport */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').LiveAdvancementBundleResult} LiveAdvancementBundleResult */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').LiveClassProgressionBundle} LiveClassProgressionBundle */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').LiveDataModelSuiteReport} LiveDataModelSuiteReport */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').LiveVerificationFixture} LiveVerificationFixture */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').LiveVerificationOptions} LiveVerificationOptions */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').LiveVerificationSummary} LiveVerificationSummary */

export const DEFAULT_LIVE_FIXTURE_URL = "/modules/neptunium/live-verify-fixture.json";

const DEFAULT_SAFE_TEST_WORLDS = new Set(["5r-test", "lordtob-harrowing"]);

const ADVANCEMENT_PATCH_KEYS = Object.freeze([
  "HitPoints",
  "ItemGrant",
  "ItemChoice",
  "Subclass",
  "AbilityScoreImprovement",
  "Trait",
  "ScaleValue",
  "Size",
]);

/**
 * Guard that live verification only runs inside an isolated test world (or explicitly approved `allowWorldId`) as GM.
 * @param {LiveVerificationOptions} [options]
 * @returns {string}
 */
export function assertSafeVerificationWorld(options = {}) {
  const worldId = typeof game !== "undefined" ? String(game.world?.id ?? "") : "";
  if (!worldId) {
    throw new Error("Foundry world is not ready.");
  }
  if (typeof game !== "undefined" && !game.user?.isGM) {
    throw new Error("Live verification requires GM permissions.");
  }
  const explicitAllow = typeof options.allowWorldId === "string" ? options.allowWorldId.trim() : "";
  if (explicitAllow && explicitAllow === worldId) {
    return worldId;
  }
  if (DEFAULT_SAFE_TEST_WORLDS.has(worldId)) {
    return worldId;
  }
  throw new Error(
    `Refusing to run destructive/temporary live verification in world "${worldId}". `
      + `Pass { allowWorldId: "${worldId}" } only inside an isolated fvtt-dev clone.`,
  );
}

/**
 * Normalize an HTML string via DOM parser when running in browser (or whitespace-normalize in headless tests).
 * @param {string} raw
 * @returns {string}
 */
function normalizeHtmlFragment(raw) {
  if (typeof document !== "undefined" && typeof document.createElement === "function") {
    const div = document.createElement("div");
    div.innerHTML = raw;
    return div.innerHTML.replace(/\s+/g, " ").trim();
  }
  return raw.replace(/\s+/g, " ").trim();
}

/**
 * Recursively canonicalize a document object for `DataModel` persistence diffing (`api_verify.js` pattern):
 * - Strips transient metadata (`_stats`, `folder`, `sort`, `ownership`)
 * - Converts `_id`-keyed embedded arrays (`items`, `effects`, `advancement`) into `{ [_id]: entry }` maps
 * - Normalizes HTML markup strings through DOM parsing
 * @param {unknown} value
 * @returns {unknown}
 */
export function canonicalizeDocumentForDiff(value) {
  if (Array.isArray(value)) {
    const arr = value.map(canonicalizeDocumentForDiff);
    if (
      arr.length > 0
      && arr.every(x => x && typeof x === "object" && !Array.isArray(x) && typeof (/** @type {Record<string, unknown>} */ (x))._id === "string")
    ) {
      return Object.fromEntries(
        arr.map(x => {
          const rec = /** @type {Record<string, unknown>} */ (x);
          return [String(rec._id), rec];
        }),
      );
    }
    return arr;
  }
  if (value && typeof value === "object") {
    /** @type {Record<string, unknown>} */
    const out = {};
    for (const key of Object.keys(value).sort()) {
      if (key === "_stats" || key === "folder" || key === "sort" || key === "ownership") continue;
      out[key] = canonicalizeDocumentForDiff(/** @type {Record<string, unknown>} */ (value)[key]);
    }
    return out;
  }
  if (typeof value === "string" && /<\/?[a-z][^>]*>/i.test(value)) {
    return normalizeHtmlFragment(value);
  }
  return value;
}

/**
 * Flatten a nested plain object using Foundry's `foundry.utils.flattenObject` (with pure fallback for unit tests).
 * @param {Record<string, unknown>} obj
 * @returns {Record<string, unknown>}
 */
function flattenRecord(obj) {
  if (typeof foundry !== "undefined" && typeof foundry.utils?.flattenObject === "function") {
    return /** @type {Record<string, unknown>} */ (foundry.utils.flattenObject(obj));
  }
  /** @type {Record<string, unknown>} */
  const flat = {};
  /**
   * @param {unknown} cur
   * @param {string} prefix
   */
  const walk = (cur, prefix) => {
    if (cur && typeof cur === "object" && !Array.isArray(cur)) {
      const keys = Object.keys(cur);
      if (keys.length === 0 && prefix) {
        flat[prefix] = {};
        return;
      }
      for (const k of keys) {
        walk(/** @type {Record<string, unknown>} */ (cur)[k], prefix ? `${prefix}.${k}` : k);
      }
      return;
    }
    if (prefix) flat[prefix] = cur;
  };
  walk(obj, "");
  return flat;
}

/**
 * Deep-clone a plain object using `foundry.utils.deepClone` or `structuredClone`.
 * @template T
 * @param {T} val
 * @returns {T}
 */
function cloneData(val) {
  if (typeof foundry !== "undefined" && typeof foundry.utils?.deepClone === "function") {
    return foundry.utils.deepClone(val);
  }
  return structuredClone(val);
}

/**
 * Iterate over an item's `system.activities` whether it is a `dnd5e` `ActivityCollection` (`Map`-like) or plain record.
 * @param {any} item
 * @returns {any[]}
 */
function listItemActivities(item) {
  const acts = item?.system?.activities;
  if (!acts) return [];
  if (typeof acts.values === "function") {
    return [...acts.values()];
  }
  if (Array.isArray(acts)) return acts;
  if (typeof acts === "object") return Object.values(acts);
  return [];
}

/**
 * Suite 1 (`api_verify.js`): Verify `DataModel` instantiation & server persistence preserve Neptunium fields without loss.
 * @param {{ items?: Record<string, unknown>[], actors?: Record<string, unknown>[] }} payload
 * @returns {Promise<LiveDataModelSuiteReport>}
 */
export async function verifyDataModelPreservation(payload) {
  const items = Array.isArray(payload.items) ? payload.items : [];
  const actors = Array.isArray(payload.actors) ? payload.actors : [];
  /** @type {LiveDataModelSuiteReport["mismatches"]} */
  const mismatches = [];

  /** @type {any} */
  const FolderCls = typeof Folder !== "undefined" ? Folder : null;
  /** @type {any} */
  const ItemCls = typeof Item !== "undefined" ? Item : null;
  /** @type {any} */
  const ActorCls = typeof Actor !== "undefined" ? Actor : null;
  if (!FolderCls || !ItemCls || !ActorCls) {
    throw new Error("Foundry Document classes (Folder, Item, Actor) are unavailable.");
  }

  /** @type {any} */
  let itemFolder = null;
  /** @type {any} */
  let actorFolder = null;
  /** @type {any[]} */
  let createdItems = [];
  /** @type {any[]} */
  let createdActors = [];

  try {
    if (items.length > 0) {
      itemFolder = await FolderCls.create({ name: "neptunium-verify-datamodel-items", type: "Item" });
      const prepared = items.map((src, idx) => {
        const c = cloneData(src);
        c._id = `NptVrfItm${String(idx).padStart(7, "0")}`;
        c.folder = itemFolder.id;
        return c;
      });
      try {
        createdItems = await ItemCls.createDocuments(prepared, { keepId: true, keepEmbeddedId: true });
      } catch {
        // Fallback to one-by-one creation so a single invalid Item is isolated and reported in `mismatches`
        createdItems = [];
        for (let i = 0; i < prepared.length; i += 1) {
          try {
            const [single] = await ItemCls.createDocuments([prepared[i]], { keepId: true, keepEmbeddedId: true });
            if (single) createdItems.push(single);
          } catch (singleErr) {
            mismatches.push({
              docType: "Item",
              name: String(items[i]?.name ?? `Item#${i}`),
              diffs: [`createDocuments failed: ${String(singleErr instanceof Error ? singleErr.message : singleErr).slice(0, 200)}`],
            });
          }
        }
      }

      const storedById = new Map(createdItems.filter(Boolean).map(d => [d.id, d]));
      for (let i = 0; i < prepared.length; i += 1) {
        const src = prepared[i];
        const expectedId = String(src._id);
        const stored = storedById.get(expectedId);
        const docName = String(src.name ?? stored?.name ?? `Item#${i}`);
        if (!stored) {
          if (!mismatches.some(m => m.docType === "Item" && m.name === docName)) {
            mismatches.push({ docType: "Item", name: docName, diffs: ["missing persisted Item document"] });
          }
          continue;
        }
        try {
          const localModel = new ItemCls(cloneData(src));
          const flatA = flattenRecord(/** @type {Record<string, unknown>} */ (canonicalizeDocumentForDiff(localModel.toObject())));
          const flatB = flattenRecord(/** @type {Record<string, unknown>} */ (canonicalizeDocumentForDiff(stored.toObject())));
          const diffKeys = [...new Set([...Object.keys(flatA), ...Object.keys(flatB)])].filter(
            k => !/(^|\.)flags\.dnd5e\.riders/.test(k) && JSON.stringify(flatA[k]) !== JSON.stringify(flatB[k]),
          );

          // Verify source activities & effects counts survived schema cleaning
          const srcActCount = src.system && typeof src.system === "object" && (/** @type {any} */ (src.system)).activities
            ? Object.keys((/** @type {any} */ (src.system)).activities).length
            : 0;
          const storedObj = stored.toObject();
          const storedActCount = storedObj.system?.activities ? Object.keys(storedObj.system.activities).length : 0;
          if (srcActCount !== storedActCount) {
            diffKeys.push(`system.activities.count(${srcActCount}!=${storedActCount})`);
          }
          if (diffKeys.length > 0) {
            mismatches.push({ docType: "Item", name: docName, diffs: diffKeys.slice(0, 8) });
          }
        } catch (err) {
          mismatches.push({
            docType: "Item",
            name: docName,
            diffs: [`DataModel validation threw: ${String(err instanceof Error ? err.message : err).slice(0, 200)}`],
          });
        }
      }
    }

    if (actors.length > 0) {
      actorFolder = await FolderCls.create({ name: "neptunium-verify-datamodel-actors", type: "Actor" });
      const preparedActors = actors.map((src, idx) => {
        const c = cloneData(src);
        c._id = `NptVrfAct${String(idx).padStart(7, "0")}`;
        c.folder = actorFolder.id;
        return c;
      });
      createdActors = await ActorCls.createDocuments(preparedActors, { keepId: true, keepEmbeddedId: true });
      const storedActorsById = new Map(createdActors.filter(Boolean).map(d => [d.id, d]));

      for (let i = 0; i < preparedActors.length; i += 1) {
        const src = preparedActors[i];
        const stored = storedActorsById.get(String(src._id));
        const docName = String(src.name ?? stored?.name ?? `Actor#${i}`);
        if (!stored) {
          mismatches.push({ docType: "Actor", name: docName, diffs: ["missing persisted Actor document"] });
          continue;
        }
        const localModel = new ActorCls(cloneData(src));
        const flatA = flattenRecord(/** @type {Record<string, unknown>} */ (canonicalizeDocumentForDiff(localModel.toObject())));
        const flatB = flattenRecord(/** @type {Record<string, unknown>} */ (canonicalizeDocumentForDiff(stored.toObject())));
        const diffKeys = [...new Set([...Object.keys(flatA), ...Object.keys(flatB)])].filter(
          k => !/(^|\.)flags\.dnd5e\.riders/.test(k) && JSON.stringify(flatA[k]) !== JSON.stringify(flatB[k]),
        );

        const srcItemCount = Array.isArray(src.items) ? src.items.length : 0;
        const storedItemCount = Array.isArray(stored.toObject().items) ? stored.toObject().items.length : 0;
        if (srcItemCount !== storedItemCount) {
          diffKeys.push(`items.length(${srcItemCount}!=${storedItemCount})`);
        }
        if (diffKeys.length > 0) {
          mismatches.push({ docType: "Actor", name: docName, diffs: diffKeys.slice(0, 8) });
        }
      }
    }
  } finally {
    if (createdItems.length > 0) {
      await ItemCls.deleteDocuments(createdItems.map(d => d.id).filter(Boolean));
    }
    if (createdActors.length > 0) {
      await ActorCls.deleteDocuments(createdActors.map(d => d.id).filter(Boolean));
    }
    if (itemFolder) await itemFolder.delete();
    if (actorFolder) await actorFolder.delete();
  }

  return {
    checkedItems: items.length,
    checkedActors: actors.length,
    mismatches,
  };
}

/**
 * Evaluate all activities on an owned `Item` without opening Midi-QOL roll dialogs (`item_check.js` pattern).
 * @param {any} item
 * @param {Array<{ tag: string, message: string }>} problems
 * @returns {Promise<number>} Number of activities checked
 */
async function checkOwnedItemActivities(item, problems) {
  const activities = listItemActivities(item);
  let checkedButtons = 0;
  /** @type {any} */
  const DamageRollCls = typeof CONFIG !== "undefined" && (/** @type {any} */ (CONFIG.Dice))?.DamageRoll
    ? (/** @type {any} */ (CONFIG.Dice)).DamageRoll
    : (typeof Roll !== "undefined" ? Roll : null);
  /** @type {any} */
  const RollCls = typeof Roll !== "undefined" ? Roll : null;

  for (const act of activities) {
    checkedButtons += 1;
    const tag = `${item.name}/${act.name || act.type}`;
    try {
      if (act.save?.dc && !(Number(act.save.dc.value) > 0)) {
        problems.push({ tag, message: `save DC evaluated to ${String(act.save.dc.value)}` });
      }
      if (act.check?.dc?.formula && !(Number(act.check.dc.value) > 0)) {
        problems.push({ tag, message: `check DC evaluated to ${String(act.check.dc.value)}` });
      }
      if (act.type === "attack") {
        const toHit = act.labels?.toHit;
        if (toHit == null || /NaN|undefined/.test(String(toHit))) {
          problems.push({ tag, message: `invalid attack toHit label: ${String(toHit)}` });
        }
      }

      const hasDamageOrHeal = Boolean(
        (Array.isArray(act.damage?.parts) && act.damage.parts.length > 0)
        || (act.healing && (act.healing.number || act.healing.bonus || act.healing.custom?.formula)),
      );
      if (hasDamageOrHeal && typeof act.getDamageConfig === "function" && DamageRollCls) {
        const cfg = act.getDamageConfig({});
        for (const r of cfg.rolls ?? []) {
          if (!Array.isArray(r.parts) || r.parts.length === 0) continue;
          const formulaStr = r.parts.join(" + ");
          if (!formulaStr.trim()) continue;
          const rollData = r.data ?? (typeof act.getRollData === "function" ? act.getRollData() : {});
          const roll = await new DamageRollCls(formulaStr, rollData, r.options).evaluate();
          if (!Number.isFinite(roll.total)) {
            problems.push({ tag, message: `damage/healing formula evaluated non-finite: ${String(roll.formula)}` });
          }
          if (!r.options?.type && !(Array.isArray(r.options?.types) && r.options.types.length > 0)) {
            problems.push({ tag, message: `damage/healing roll missing type: ${String(roll.formula)}` });
          }
        }
      }

      if (act.roll?.formula && RollCls) {
        const rollData = typeof act.getRollData === "function" ? act.getRollData() : {};
        const roll = await new RollCls(act.roll.formula, rollData).evaluate();
        if (!Number.isFinite(roll.total)) {
          problems.push({ tag, message: `generic roll.formula evaluated non-finite: ${String(act.roll.formula)}` });
        }
      }

      if (typeof act._prepareUsageUpdates === "function" && typeof act._prepareUsageConfig === "function") {
        const usage = await act._prepareUsageUpdates(act._prepareUsageConfig({}), { returnErrors: true });
        if (Array.isArray(usage) && usage.length > 0) {
          problems.push({
            tag,
            message: `usage consumption rejected: ${usage.map((/** @type {any} */ e) => e?.message ?? String(e)).join("; ")}`,
          });
        }
      }
    } catch (err) {
      problems.push({
        tag,
        message: `threw error: ${String(err instanceof Error ? err.message : err).slice(0, 180)}`,
      });
    }
  }

  return checkedButtons;
}

/**
 * Suite 2 (`item_check.js`): Batch-verify item & NPC activity evaluation (save DC, check DC, toHit, DamageRoll, consumption).
 * @param {{
 *   items?: Record<string, unknown>[],
 *   resourceItems?: Record<string, unknown>[],
 *   actors?: Record<string, unknown>[],
 * }} payload
 * @param {{ batchSize?: number }} [options]
 * @returns {Promise<LiveActivitySuiteReport>}
 */
export async function verifyActivityEvaluation(payload, options = {}) {
  const allItems = (Array.isArray(payload.items) ? payload.items : []).filter(
    d => d && d.type !== "class" && d.type !== "subclass",
  );
  const resourceItems = Array.isArray(payload.resourceItems) ? payload.resourceItems : [];
  const npcActors = Array.isArray(payload.actors) ? payload.actors : [];
  const batchSize = Math.max(1, Math.min(30, options.batchSize ?? 25));

  /** @type {any} */
  const FolderCls = typeof Folder !== "undefined" ? Folder : null;
  /** @type {any} */
  const ActorCls = typeof Actor !== "undefined" ? Actor : null;
  if (!FolderCls || !ActorCls) {
    throw new Error("Foundry Document classes (Folder, Actor) are unavailable.");
  }

  /** @type {Array<{ tag: string, message: string }>} */
  const problems = [];
  let checkedItems = 0;
  let checkedActors = 0;
  let checkedButtons = 0;

  const folder = await FolderCls.create({ name: "neptunium-verify-activities", type: "Actor" });
  try {
    // Partition items by rulesEdition so edition-specific shared resources (`ki` vs `monks-focus`) never collide on one actor
    /** @type {Map<string, Record<string, unknown>[]>} */
    const byEdition = new Map();
    for (const doc of allItems) {
      const ed = String((/** @type {any} */ (doc.system))?.source?.rules || (/** @type {any} */ (doc.flags))?.neptunium?.rulesEdition || "2024");
      const list = byEdition.get(ed) ?? [];
      list.push(doc);
      byEdition.set(ed, list);
    }

    for (const [edition, editionDocs] of byEdition.entries()) {
      const matchingResources = resourceItems.filter(r => {
        const rEd = String((/** @type {any} */ (r.system))?.source?.rules || (/** @type {any} */ (r.flags))?.neptunium?.rulesEdition || "");
        return !rEd || rEd === edition;
      });

      for (let i = 0; i < editionDocs.length; i += batchSize) {
        const actor = await ActorCls.create({
          name: `neptunium-item-check-${edition}-${i}`,
          type: "character",
          folder: folder.id,
          system: {
            abilities: {
              str: { value: 16 },
              dex: { value: 16 },
              con: { value: 14 },
              int: { value: 14 },
              wis: { value: 16 },
              cha: { value: 16 },
            },
          },
        });
        try {
          const resGroup = matchingResources.map(d => {
            const c = cloneData(d);
            delete c._id;
            return c;
          });
          if (resGroup.length > 0) {
            await actor.createEmbeddedDocuments("Item", resGroup);
          }

          const group = editionDocs.slice(i, i + batchSize).map(d => {
            const c = cloneData(d);
            delete c._id;
            return c;
          });
          const created = await actor.createEmbeddedDocuments("Item", group);

          // Rule 40 & Rule 39: Pre-fill spell1..9 AND pact magic slots so slot consumption is never falsely rejected
          /** @type {Record<string, unknown>} */
          const slotUpdates = {
            "system.spells.pact.override": 2,
            "system.spells.pact.value": 2,
          };
          for (let lvl = 1; lvl <= 9; lvl += 1) {
            slotUpdates[`system.spells.spell${lvl}.override`] = 4;
            slotUpdates[`system.spells.spell${lvl}.value`] = 4;
          }
          await actor.update(slotUpdates);

          for (const ownedItem of created) {
            checkedItems += 1;
            checkedButtons += await checkOwnedItemActivities(ownedItem, problems);
          }

          for (const warn of actor._preparationWarnings ?? []) {
            problems.push({
              tag: `${actor.name}/_preparationWarnings`,
              message: String(warn?.message ?? warn),
            });
          }
        } finally {
          await actor.delete();
        }
      }
    }

    // Evaluate NPC embedded item activities directly on temporary NPC Actors
    for (let idx = 0; idx < npcActors.length; idx += 1) {
      const npcData = cloneData(npcActors[idx]);
      delete npcData._id;
      npcData.folder = folder.id;
      const npc = await ActorCls.create(npcData);
      try {
        checkedActors += 1;
        const ownedItems = npc.items?.contents ?? [...(npc.items ?? [])];
        for (const item of ownedItems) {
          checkedItems += 1;
          checkedButtons += await checkOwnedItemActivities(item, problems);
        }
        for (const warn of npc._preparationWarnings ?? []) {
          problems.push({
            tag: `${npc.name}/_preparationWarnings`,
            message: String(warn?.message ?? warn),
          });
        }
      } finally {
        await npc.delete();
      }
    }
  } finally {
    await folder.delete();
  }

  return {
    checkedItems,
    checkedActors,
    checkedButtons,
    problems,
  };
}

/**
 *Temporarily patch `CONFIG.DND5E.advancementTypes[*].documentClass.prototype.automaticApplicationValue`
 * (`lx03_levelup.js` pattern) and return an idempotent `restore()` function.
 * @param {() => string | null} getSubclassUuid
 * @returns {() => void}
 */
export function patchAdvancementAutomaticApplication(getSubclassUuid) {
  const cfgAny = typeof CONFIG !== "undefined" ? /** @type {any} */ (CONFIG) : null;
  /** @type {Record<string, any>} */
  const advTypes = cfgAny?.DND5E?.advancementTypes ?? {};

  /** @type {Array<{ proto: Record<string, any>, hadOwn: boolean, original: unknown }>} */
  const saved = [];
  for (const key of ADVANCEMENT_PATCH_KEYS) {
    const entry = advTypes[key];
    const proto = entry?.documentClass?.prototype;
    if (!proto) continue;
    const hadOwn = Object.prototype.hasOwnProperty.call(proto, "automaticApplicationValue");
    saved.push({ proto, hadOwn, original: proto.automaticApplicationValue });
  }

  const traitOrig = advTypes.Trait?.documentClass?.prototype?.automaticApplicationValue;
  /** @type {Record<string, (this: any, level: number) => Promise<unknown>>} */
  const overrides = {
    HitPoints: async function (level) {
      return { [level]: level === 1 && this.item?.isOriginalClass ? "max" : "avg" };
    },
    ItemGrant: async function () {
      const items = Array.isArray(this.configuration?.items) ? this.configuration.items : [];
      const firstAbility = typeof this.configuration?.spell?.ability?.first === "function"
        ? this.configuration.spell.ability.first()
        : undefined;
      return {
        selected: items.map((/** @type {any} */ i) => (typeof i === "string" ? i : i.uuid)).filter(Boolean),
        ...(firstAbility ? { ability: firstAbility } : {}),
      };
    },
    ItemChoice: async function (level) {
      const cfg = this.configuration?.choices?.[level];
      const count = typeof cfg === "number" ? cfg : Number(cfg?.count ?? 0);
      if (!count || count <= 0) return { selected: [] };
      const ownedSources = new Set(
        (this.actor?.items ?? []).map(
          (/** @type {any} */ i) => i._stats?.compendiumSource ?? i.flags?.dnd5e?.sourceId,
        ).filter(Boolean),
      );
      /** @type {string[]} */
      const pick = [];
      for (const p of this.configuration?.pool ?? []) {
        if (pick.length >= count) break;
        const uuid = typeof p === "string" ? p : p?.uuid;
        if (!uuid || ownedSources.has(uuid)) continue;
        if (typeof fromUuid === "function") {
          const doc = await fromUuid(uuid);
          if (!doc) continue;
          const sys = /** @type {any} */ (doc).system;
          if (typeof sys?.validatePrerequisites === "function" && sys.validatePrerequisites(this.actor, { level }) !== true) {
            continue;
          }
        }
        pick.push(uuid);
      }
      return { selected: pick };
    },
    Subclass: async function () {
      return { uuid: getSubclassUuid() };
    },
    AbilityScoreImprovement: async function () {
      return { type: "asi", assignments: {} };
    },
    Size: async function () {
      const sizes = this.configuration?.sizes;
      const first = typeof sizes?.first === "function"
        ? sizes.first()
        : (Array.isArray(sizes) ? sizes[0] : "med");
      return { size: first || "med" };
    },
  };
  if (typeof traitOrig === "function") {
    overrides.Trait = async function (level) {
      return traitOrig.call(this, level, { initial: true });
    };
  }

  for (const [key, fn] of Object.entries(overrides)) {
    const proto = advTypes[key]?.documentClass?.prototype;
    if (proto) proto.automaticApplicationValue = fn;
  }

  let restored = false;
  return () => {
    if (restored) return;
    restored = true;
    for (const entry of saved) {
      if (entry.hadOwn) {
        entry.proto.automaticApplicationValue = entry.original;
      } else {
        delete entry.proto.automaticApplicationValue;
      }
    }
  };
}

/**
 * Run a single `AdvancementManager` flow to completion via `dnd5e.advancementManagerComplete` hook.
 * @param {any} manager
 * @param {number} [timeoutMs]
 * @returns {Promise<void>}
 */
async function executeAdvancementManagerStep(manager, timeoutMs = 60_000) {
  if (!manager || (Array.isArray(manager.steps) && manager.steps.length === 0)) {
    return;
  }
  const donePromise = new Promise(resolve => {
    Hooks.once("dnd5e.advancementManagerComplete", resolve);
  });
  let timer = null;
  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => {
      const stepType = manager.step?.flow?.advancement?.type ?? manager.step?.type ?? "unknown";
      reject(new Error(`AdvancementManager timed out after ${timeoutMs}ms (steps=${manager.steps?.length ?? "?"}, current=${stepType})`));
    }, timeoutMs);
  });
  try {
    await manager.render({ force: true });
    await Promise.race([donePromise, timeoutPromise]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Wire materialized `Item.<id>` UUIDs into a class or subclass document's `ItemGrant` advancements by level.
 * @param {Record<string, unknown>} docData
 * @param {ReadonlyArray<{ level: number, uuid: string, isSpell?: boolean }>} grants
 * @returns {Record<string, unknown>}
 */
function wireBundleAdvancementGrants(docData, grants) {
  const cloned = cloneData(docData);
  const sys = cloned.system && typeof cloned.system === "object"
    ? /** @type {Record<string, unknown>} */ (cloned.system)
    : {};
  cloned.system = sys;
  const advList = Array.isArray(sys.advancement) ? [...sys.advancement] : [];

  /** @type {Map<number, string[]>} */
  const featureUuidsByLevel = new Map();
  /** @type {Map<number, string[]>} */
  const spellUuidsByLevel = new Map();
  for (const g of grants) {
    const targetMap = g.isSpell ? spellUuidsByLevel : featureUuidsByLevel;
    const arr = targetMap.get(g.level) ?? [];
    if (!arr.includes(g.uuid)) arr.push(g.uuid);
    targetMap.set(g.level, arr);
  }

  for (const [level, uuids] of featureUuidsByLevel.entries()) {
    const existing = /** @type {Record<string, any> | undefined} */ (
      advList.find(a => a && typeof a === "object" && a.type === "ItemGrant" && a.level === level && !a.configuration?.spell)
    );
    const itemsPayload = uuids.map(uuid => ({ uuid, optional: false }));
    if (existing) {
      existing.configuration = {
        ...(existing.configuration ?? {}),
        items: itemsPayload,
      };
    } else {
      advList.push({
        _id: `NptFtrGrantLv${String(level).padStart(2, "0")}0`.slice(0, 16),
        type: "ItemGrant",
        title: "Features",
        level,
        configuration: {
          items: itemsPayload,
          optional: false,
          spell: null,
        },
        value: {},
      });
    }
  }

  for (const [level, uuids] of spellUuidsByLevel.entries()) {
    const itemsPayload = uuids.map(uuid => ({ uuid, optional: false }));
    advList.push({
      _id: `NptSplGrantLv${String(level).padStart(2, "0")}0`.slice(0, 16),
      type: "ItemGrant",
      title: "Spells",
      level,
      configuration: {
        items: itemsPayload,
        optional: false,
        spell: {
          ability: [],
          method: "spell",
          prepared: 2,
          uses: { max: "", per: "", requireSlot: false },
        },
      },
      value: {},
    });
  }

  sys.advancement = advList;
  return cloned;
}

/**
 * Snapshot sorted `type:name` strings on an Actor for `downUp` parity verification (`lx03_levelup.js` pattern).
 * @param {any} actor
 * @returns {string[]}
 */
function snapshotActorItems(actor) {
  const list = actor.items?.contents ?? [...(actor.items ?? [])];
  return list.map((/** @type {any} */ i) => `${i.type}:${i.name}`).sort();
}

/**
 * Suite 3 (`lx03_levelup.js`): Verify 1 -> 20 (-> 3 -> 20) `AdvancementManager` progression, feature grants,
 * 20th-level feature activity consumption/damage rolls, and level-down/level-up snapshot parity.
 * @param {readonly LiveClassProgressionBundle[]} bundles
 * @param {{ downUp?: boolean }} [options]
 * @returns {Promise<LiveAdvancementBundleResult[]>}
 */
export async function verifyAdvancementLevelUp(bundles, options = {}) {
  if (!Array.isArray(bundles) || bundles.length === 0) return [];

  /** @type {any} */
  const dnd5eGlobal = typeof globalThis !== "undefined" ? (/** @type {any} */ (globalThis)).dnd5e : undefined;
  const AM = dnd5eGlobal?.applications?.advancement?.AdvancementManager;
  if (!AM) {
    throw new Error("dnd5e.applications.advancement.AdvancementManager is unavailable.");
  }

  /** @type {any} */
  const FolderCls = typeof Folder !== "undefined" ? Folder : null;
  /** @type {any} */
  const ItemCls = typeof Item !== "undefined" ? Item : null;
  /** @type {any} */
  const ActorCls = typeof Actor !== "undefined" ? Actor : null;
  /** @type {any} */
  const DamageRollCls = typeof CONFIG !== "undefined" && (/** @type {any} */ (CONFIG.Dice))?.DamageRoll
    ? (/** @type {any} */ (CONFIG.Dice)).DamageRoll
    : (typeof Roll !== "undefined" ? Roll : null);
  /** @type {any} */
  const RollCls = typeof Roll !== "undefined" ? Roll : null;

  /** @type {string | null} */
  let currentSubclassUuid = null;
  const restoreAdvancementPrototypes = patchAdvancementAutomaticApplication(() => currentSubclassUuid);

  const actorFolder = await FolderCls.create({ name: "neptunium-verify-levelup-actors", type: "Actor" });
  const itemFolder = await FolderCls.create({ name: "neptunium-verify-levelup-items", type: "Item" });
  /** @type {LiveAdvancementBundleResult[]} */
  const results = [];

  try {
    for (const bundle of bundles) {
      /** @type {string[]} */
      const tempItemIds = [];
      /** @type {any} */
      let actor = null;
      /** @type {LiveAdvancementBundleResult} */
      const report = {
        label: bundle.label,
        rulesEdition: bundle.rulesEdition,
        className: String(bundle.classData.name ?? ""),
        subclassName: String(bundle.subclassData.name ?? ""),
        reachedLevel: 0,
        subclassAttached: null,
        grantedFeatureCount: 0,
        expectedFeatureCount: 0,
        grantedSpellCount: 0,
        preparationWarnings: [],
        clickCount: 0,
        clickProblems: [],
        downToLevel: null,
        downUpSame: null,
        downUpDiff: { missing: [], extra: [] },
        error: null,
      };

      try {
        // 1. Materialize feature and spell world items first so they receive real `Item.<id>` UUIDs
        const featureInputs = (bundle.features ?? []).map((/** @type {LiveClassProgressionBundle["features"][number]} */ f) => {
          const d = cloneData(f.document);
          delete d._id;
          d.folder = itemFolder.id;
          return d;
        });
        const createdFeatures = featureInputs.length > 0 ? await ItemCls.createDocuments(featureInputs) : [];
        for (const doc of createdFeatures) tempItemIds.push(doc.id);

        const spellInputs = (bundle.spells ?? []).map((/** @type {NonNullable<LiveClassProgressionBundle["spells"]>[number]} */ s) => {
          const d = cloneData(s.document);
          delete d._id;
          d.folder = itemFolder.id;
          return d;
        });
        const createdSpells = spellInputs.length > 0 ? await ItemCls.createDocuments(spellInputs) : [];
        for (const doc of createdSpells) tempItemIds.push(doc.id);

        /** @type {Array<{ level: number, uuid: string, isSpell?: boolean }>} */
        const classGrants = [];
        /** @type {Array<{ level: number, uuid: string, isSpell?: boolean }>} */
        const subclassGrants = [];

        for (let i = 0; i < (bundle.features ?? []).length; i += 1) {
          const meta = bundle.features[i];
          const doc = createdFeatures[i];
          if (!doc) continue;
          const uuid = doc.uuid ?? `Item.${doc.id}`;
          const target = meta.owner === "subclass" ? subclassGrants : classGrants;
          target.push({ level: meta.level, uuid, isSpell: false });
        }
        for (let i = 0; i < (bundle.spells ?? []).length; i += 1) {
          const meta = (bundle.spells ?? [])[i];
          const doc = createdSpells[i];
          if (!doc) continue;
          const uuid = doc.uuid ?? `Item.${doc.id}`;
          const target = meta.owner === "subclass" ? subclassGrants : classGrants;
          target.push({ level: meta.level, uuid, isSpell: true });
        }

        const wiredClass = wireBundleAdvancementGrants(bundle.classData, classGrants);
        delete wiredClass._id;
        wiredClass.folder = itemFolder.id;
        const wiredSubclass = wireBundleAdvancementGrants(bundle.subclassData, subclassGrants);
        delete wiredSubclass._id;
        wiredSubclass.folder = itemFolder.id;

        const [clsDoc, subDoc] = await ItemCls.createDocuments([wiredClass, wiredSubclass]);
        tempItemIds.push(clsDoc.id, subDoc.id);
        currentSubclassUuid = subDoc.uuid ?? `Item.${subDoc.id}`;

        report.expectedFeatureCount = classGrants.filter(g => !g.isSpell && g.level <= 20).length
          + subclassGrants.filter(g => !g.isSpell && g.level <= 20).length;

        // 2. Create fresh character Actor and step 1 -> 20 via native AdvancementManager
        actor = await ActorCls.create({
          name: `neptunium-lv20-${bundle.label}`,
          type: "character",
          folder: actorFolder.id,
          system: {
            abilities: {
              str: { value: 16 },
              dex: { value: 16 },
              con: { value: 14 },
              int: { value: 14 },
              wis: { value: 16 },
              cha: { value: 14 },
            },
          },
        });

        await executeAdvancementManagerStep(AM.forNewItem(actor, clsDoc.toObject(), { automaticApplication: true }));
        for (let lv = 2; lv <= 20; lv += 1) {
          const ownedCls = (actor.items?.contents ?? [...actor.items]).find((/** @type {any} */ i) => i.type === "class");
          if (!ownedCls) throw new Error(`Class item disappeared before level ${lv}`);
          await executeAdvancementManagerStep(AM.forLevelChange(actor, ownedCls.id, 1, { automaticApplication: true }));
        }

        const actorItems = () => actor.items?.contents ?? [...(actor.items ?? [])];
        const ownedCls = actorItems().find((/** @type {any} */ i) => i.type === "class");
        const ownedSub = actorItems().find((/** @type {any} */ i) => i.type === "subclass");
        report.reachedLevel = Number(ownedCls?.system?.levels ?? 0);
        report.subclassAttached = ownedSub?.name ?? null;
        report.grantedFeatureCount = actorItems().filter((/** @type {any} */ i) => i.type === "feat").length;
        report.grantedSpellCount = actorItems().filter((/** @type {any} */ i) => i.type === "spell").length;
        report.preparationWarnings = (actor._preparationWarnings ?? []).map((/** @type {any} */ w) => String(w?.message ?? w));

        // 3. Test every granted feat's activities at level 20 (consumption + DamageRoll + Roll, resetting spent uses)
        for (const featItem of actorItems().filter((/** @type {any} */ i) => i.type === "feat")) {
          for (const act of listItemActivities(featItem)) {
            report.clickCount += 1;
            const actTag = `${featItem.name}/${act.name || act.type}`;
            const targets = Array.isArray(act.consumption?.targets) ? act.consumption.targets : [];

            const resolveTargetItem = (/** @type {any} */ t, /** @type {any} */ own) => {
              if (!t?.target) return own;
              return actor.items.get?.(t.target)
                ?? actorItems().find((/** @type {any} */ x) => (x.identifier ?? x.system?.identifier) === t.target);
            };
            const readRemaining = (/** @type {any} */ t, /** @type {any} */ own, /** @type {any} */ a) => {
              if (t.type === "itemUses") return resolveTargetItem(t, own)?.system?.uses?.value ?? null;
              if (t.type === "activityUses") return a?.uses?.value ?? null;
              return null;
            };

            const beforeUses = JSON.stringify(targets.map((/** @type {any} */ t) => readRemaining(t, featItem, act)));
            let consumeRes = null;
            let consumeErr = null;
            try {
              if (typeof act.consume === "function" && typeof act._prepareUsageConfig === "function") {
                consumeRes = await act.consume(act._prepareUsageConfig({}), {});
              }
            } catch (err) {
              consumeErr = String(err instanceof Error ? err.message : err).slice(0, 140);
            }

            const refreshedItem = actor.items.get?.(featItem.id) ?? featItem;
            const refreshedAct = refreshedItem?.system?.activities?.get?.(act.id)
              ?? refreshedItem?.system?.activities?.[act._id ?? act.id]
              ?? act;
            const afterUses = JSON.stringify(targets.map((/** @type {any} */ t) => readRemaining(t, refreshedItem, refreshedAct)));

            if (refreshedAct && ["damage", "heal", "save", "attack"].includes(act.type) && typeof refreshedAct.getDamageConfig === "function" && DamageRollCls) {
              try {
                const cfg = refreshedAct.getDamageConfig({});
                for (const r of cfg.rolls ?? []) {
                  if (!Array.isArray(r.parts) || !r.parts.length) continue;
                  const evaluated = await new DamageRollCls(
                    r.parts.join(" + "),
                    r.data ?? (typeof refreshedAct.getRollData === "function" ? refreshedAct.getRollData() : {}),
                    r.options,
                  ).evaluate();
                  if (!Number.isFinite(evaluated.total)) {
                    report.clickProblems.push(`${actTag}: non-finite damage total (${evaluated.formula})`);
                  }
                }
              } catch (err) {
                report.clickProblems.push(`${actTag}: damage roll failed (${String(err instanceof Error ? err.message : err).slice(0, 120)})`);
              }
            }

            if (act.roll?.formula && refreshedAct && RollCls) {
              try {
                const evaluated = await new RollCls(
                  act.roll.formula,
                  typeof refreshedAct.getRollData === "function" ? refreshedAct.getRollData() : {},
                ).evaluate();
                if (!Number.isFinite(evaluated.total)) {
                  report.clickProblems.push(`${actTag}: non-finite roll.formula`);
                }
              } catch (err) {
                report.clickProblems.push(`${actTag}: roll.formula failed (${String(err instanceof Error ? err.message : err).slice(0, 120)})`);
              }
            }

            const hasNegativeReplenish = targets.some((/** @type {any} */ t) => String(t?.value ?? "").startsWith("-"));
            if (consumeErr) {
              report.clickProblems.push(`${actTag}: consume threw ${consumeErr}`);
            } else if (
              targets.length > 0
              && !hasNegativeReplenish
              && consumeRes !== false
              && beforeUses === afterUses
              && !targets.every((/** @type {any} */ t) => ["hitDice", "spellSlots", "attribute"].includes(t.type))
            ) {
              report.clickProblems.push(`${actTag}: consumption did not deduct uses (${beforeUses})`);
            }

            // Reset spent uses so shared pool resources remain full for subsequent feature checks
            if (refreshedItem?.system?.uses?.max) {
              await refreshedItem.update({ "system.uses.spent": 0 });
            }
            for (const t of targets) {
              const targetItem = t?.target ? resolveTargetItem(t, refreshedItem) : null;
              if (targetItem?.system?.uses?.max) {
                await targetItem.update({ "system.uses.spent": 0 });
              }
            }
          }
        }

        // 4. Optional `downUp` round-trip: 20 -> 3 -> 20 snapshot parity
        const shouldDownUp = options.downUp ?? (bundle.downUp !== false);
        if (shouldDownUp) {
          const snapBefore = snapshotActorItems(actor);
          for (let step = 0; step < 17; step += 1) {
            const c = actorItems().find((/** @type {any} */ i) => i.type === "class");
            await executeAdvancementManagerStep(AM.forLevelChange(actor, c.id, -1, { automaticApplication: true }));
          }
          report.downToLevel = Number(actorItems().find((/** @type {any} */ i) => i.type === "class")?.system?.levels ?? 0);
          for (let step = 0; step < 17; step += 1) {
            const c = actorItems().find((/** @type {any} */ i) => i.type === "class");
            await executeAdvancementManagerStep(AM.forLevelChange(actor, c.id, 1, { automaticApplication: true }));
          }
          const snapAfter = snapshotActorItems(actor);
          report.downUpSame = JSON.stringify(snapBefore) === JSON.stringify(snapAfter);
          report.downUpDiff = {
            missing: snapBefore.filter(x => !snapAfter.includes(x)),
            extra: snapAfter.filter(x => !snapBefore.includes(x)),
          };
        }
      } catch (err) {
        report.error = String(err instanceof Error ? err.message : err).slice(0, 300);
      } finally {
        if (actor) await actor.delete();
        if (tempItemIds.length > 0) {
          await ItemCls.deleteDocuments(tempItemIds);
        }
      }

      results.push(report);
    }
  } finally {
    restoreAdvancementPrototypes();
    await actorFolder.delete();
    await itemFolder.delete();
  }

  return results;
}

/**
 * Run all requested Foundry V13 live verification suites (`DataModel`, `ActivityEvaluation`, `AdvancementLevelUp`)
 * against an in-memory `LiveVerificationFixture` or relative JSON URL, cleaning up all temporary documents afterwards.
 * @param {LiveVerificationFixture | string} [fixtureOrUrl]
 * @param {LiveVerificationOptions} [options]
 * @returns {Promise<LiveVerificationSummary>}
 */
export async function runLiveVerificationSuite(fixtureOrUrl = DEFAULT_LIVE_FIXTURE_URL, options = {}) {
  const worldId = assertSafeVerificationWorld(options);
  const startMs = Date.now();

  /** @type {LiveVerificationFixture} */
  let fixture;
  if (typeof fixtureOrUrl === "string") {
    const resp = await fetch(fixtureOrUrl, { cache: "no-store" });
    if (!resp.ok) {
      throw new Error(`Failed to load live verification fixture from "${fixtureOrUrl}" (HTTP ${resp.status}).`);
    }
    fixture = /** @type {LiveVerificationFixture} */ (await resp.json());
  } else if (fixtureOrUrl && typeof fixtureOrUrl === "object") {
    fixture = fixtureOrUrl;
  } else {
    throw new Error("Invalid live verification fixture.");
  }

  const wantedSuites = new Set(options.suites ?? ["dataModel", "activity", "advancement"]);

  const dataModel = wantedSuites.has("dataModel")
    ? await verifyDataModelPreservation({
        items: [...(fixture.resourceItems ?? []), ...(fixture.items ?? [])],
        actors: fixture.actors ?? [],
      })
    : null;

  const activity = wantedSuites.has("activity")
    ? await verifyActivityEvaluation(
        {
          items: fixture.items ?? [],
          resourceItems: fixture.resourceItems ?? [],
          actors: fixture.actors ?? [],
        },
        { batchSize: options.batchSize },
      )
    : null;

  const advancement = wantedSuites.has("advancement")
    ? await verifyAdvancementLevelUp(fixture.progressionBundles ?? [], { downUp: options.downUp })
    : null;

  let totalProblems = 0;
  if (dataModel) totalProblems += dataModel.mismatches.length;
  if (activity) totalProblems += activity.problems.length;
  if (advancement) {
    for (const b of advancement) {
      if (b.error) totalProblems += 1;
      if (b.reachedLevel !== 20) totalProblems += 1;
      if (!b.subclassAttached) totalProblems += 1;
      if (b.grantedFeatureCount !== b.expectedFeatureCount) totalProblems += 1;
      totalProblems += b.preparationWarnings.length;
      totalProblems += b.clickProblems.length;
      if (b.downUpSame === false) totalProblems += 1;
    }
  }

  return {
    ok: totalProblems === 0,
    worldId,
    durationMs: Date.now() - startMs,
    totalProblems,
    dataModel,
    activity,
    advancement,
  };
}
