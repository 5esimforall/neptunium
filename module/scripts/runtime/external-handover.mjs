// @ts-check

import { deterministicFoundryId } from "../domain/conversion-utils.mjs";
import {
  editionToCprRules, getAppliedAutomationSource, listExternalAutomationFlagModules,
  normalizePreferExternalMode, shouldHandoverOnImport, summarizeExternalAutomations,
} from "../domain/external-automation.mjs";

/** @typedef {import('../../../types/foundry-dnd5e.d.ts').PreferExternalAutomationMode} PreferExternalAutomationMode */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').CprAutomationCandidate} CprAutomationCandidate */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').ExternalHandoverResult} ExternalHandoverResult */

/** @typedef {{compendiumUtils?: {getAllAutomations?(item: unknown, options: object): Promise<CprAutomationCandidate[]>},
 * itemUtils?: {itemUpdate?(item: unknown): Promise<unknown>} }} CprHandoverUtils */

/**
 * One-way consumer of the installed CPR query and update APIs. Look them up at call time:
 * no cprReady registration, wrappers, synthetic provider documents or cache.
 * @param {{
 *   getSettings: () => { preferExternalAutomationOnImport?: PreferExternalAutomationMode },
 *   getCprGlobal?: () => Record<string, unknown> | null | undefined,
 *   isCprModuleActive?: () => boolean,
 *   getCurrentUserId?: () => string | null,
 *   logger?: Pick<Console, "warn">,
 * }} deps
 */
export function createExternalHandover({
  getSettings,
  getCprGlobal = () => typeof chrisPremades !== "undefined" ? chrisPremades : null,
  isCprModuleActive = () => typeof game !== "undefined" && game.modules?.get("chris-premades")?.active === true,
  getCurrentUserId = () => typeof game !== "undefined" ? game.user?.id ?? null : null,
  logger = console,
}) {
  /** @type {Map<string, number>} */
  const suppressedCreateKeys = new Map();
  let directImportSuppressDepth = 0;

  function getUtils() {
    if (!isCprModuleActive()) return null;
    return /** @type {CprHandoverUtils | undefined} */ (getCprGlobal()?.utils);
  }

  /**
   * Wrap direct importer DB creation calls so `createItem` hook never duplicates explicit handover.
   * When `suppressKey` is given, suppresses only matching `flags.neptunium.key` without blocking concurrent items.
   * @template T
   * @param {() => Promise<T>} fn
   * @param {string | null} [suppressKey]
   * @returns {Promise<T>}
   */
  async function withSuppressedCreateHook(fn, suppressKey = null) {
    const cleanKey = typeof suppressKey === "string" && suppressKey.trim() ? suppressKey.trim() : null;
    if (cleanKey) {
      suppressedCreateKeys.set(cleanKey, (suppressedCreateKeys.get(cleanKey) ?? 0) + 1);
      try {
        return await fn();
      } finally {
        const next = (suppressedCreateKeys.get(cleanKey) ?? 1) - 1;
        if (next <= 0) suppressedCreateKeys.delete(cleanKey);
        else suppressedCreateKeys.set(cleanKey, next);
      }
    }
    directImportSuppressDepth += 1;
    try {
      return await fn();
    } finally {
      directImportSuppressDepth = Math.max(0, directImportSuppressDepth - 1);
    }
  }

  /** @param {unknown} docData */
  async function probeExternalAutomations(docData) {
    const utils = getUtils();
    if (!utils?.compendiumUtils?.getAllAutomations || !docData || typeof docData !== "object") return summarizeExternalAutomations([]);
    const item = structuredClone(/** @type {Record<string, any>} */ (docData));
    const rules = editionToCprRules(item.flags?.neptunium?.rulesEdition ?? item.system?.source?.rules);
    if (!rules) return summarizeExternalAutomations([]);
    item.documentName ??= "Item";
    item.uuid ??= `neptunium-probe:${deterministicFoundryId(JSON.stringify(item.flags?.neptunium ?? item.name ?? "probe"))}`;
    try {
      return summarizeExternalAutomations(await utils.compendiumUtils.getAllAutomations(item, { rules }));
    } catch {
      return summarizeExternalAutomations([]);
    }
  }

  /** @param {unknown} createdItem
   * @param {{targetKind?: "world" | "actor" | "pack" | "npc-embedded", actorType?: string | null,
   * hasClassItem?: boolean, preferExternalAutomation?: boolean}} [options]
   * @returns {Promise<ExternalHandoverResult>}
   */
  async function applyPreferredExternalAutomation(createdItem, options = {}) {
    if (!createdItem || typeof createdItem !== "object") return { applied: false, source: null, reason: "no-candidate" };
    const item = /** @type {Record<string, any>} */ (createdItem);
    const actor = item.parent ?? item.actor;
    if (!shouldHandoverOnImport({
      mode: normalizePreferExternalMode(getSettings().preferExternalAutomationOnImport),
      targetKind: options.targetKind ?? (actor ? "actor" : "world"),
      actorType: options.actorType ?? actor?.type,
      hasClassItem: options.hasClassItem ?? Boolean(actor?.items?.find?.(/** @param {{type?: string}} i */ i => i.type === "class")),
      itemType: item.type, explicitOverride: options.preferExternalAutomation,
    })) return { applied: false, source: null, reason: "disabled" };

    const utils = getUtils();
    if (!utils?.compendiumUtils?.getAllAutomations || !utils.itemUtils?.itemUpdate) {
      return { applied: false, source: null, reason: "cpr-unavailable" };
    }
    const source = getAppliedAutomationSource(item.flags);
    if (source || listExternalAutomationFlagModules(item.flags).length) return { applied: false, source, reason: "already-automated" };
    const rules = editionToCprRules(item.flags?.neptunium?.rulesEdition ?? item.system?.source?.rules ?? actor?.flags?.neptunium?.rulesEdition);
    if (!rules) return { applied: false, source: null, reason: "no-candidate" };
    try {
      const { preferredSource } = summarizeExternalAutomations(await utils.compendiumUtils.getAllAutomations(item, { rules }));
      if (!preferredSource) return { applied: false, source: null, reason: "no-candidate" };
      await utils.itemUtils.itemUpdate(item);
      return { applied: true, source: getAppliedAutomationSource(item.flags) ?? preferredSource, reason: "applied" };
    } catch (err) {
      logger.warn(`neptunium | External automation handover skipped for "${item.name}":`, err);
      return { applied: false, source: null, reason: "error", error: err instanceof Error ? err.message : String(err) };
    }
  }

  /**
   * Handle Foundry `createItem` for drag-and-drop / Quick Insert / Slow Insert drop materializations
   * by triggering optional CPR/GPS handover only for the creating user and skipping suppressed importer calls.
   * @param {unknown} item
   * @param {Record<string, unknown> | null | undefined} options
   * @param {string | null | undefined} userId
   * @returns {Promise<ExternalHandoverResult | null>}
   */
  async function handleCreateItemHook(item, options, userId) {
    if (!isCprModuleActive()) return null;
    const currentUid = getCurrentUserId();
    if (!userId || (currentUid && userId !== currentUid)) return null;
    if (directImportSuppressDepth > 0 || options?.neptuniumSkipExternalHandover === true) return null;
    if (!item || typeof item !== "object") return null;

    const itemObj = /** @type {Record<string, unknown>} */ (item);
    const flags = itemObj.flags;
    const np = flags && typeof flags === "object" ? (/** @type {Record<string, unknown>} */ (flags)).neptunium : null;
    if (!np || typeof np !== "object" || (/** @type {Record<string, unknown>} */ (np)).schemaVersion !== 1) {
      return null;
    }
    const npKey = typeof (/** @type {Record<string, unknown>} */ (np)).key === "string"
      ? String((/** @type {Record<string, unknown>} */ (np)).key).trim()
      : "";
    if (npKey && (suppressedCreateKeys.get(npKey) ?? 0) > 0) {
      return null;
    }

    const parent = /** @type {Record<string, unknown> | null | undefined} */ (itemObj.parent ?? itemObj.actor);
    const pack = itemObj.pack;
    if (typeof pack === "string" && pack.trim()) return null;

    const targetKind = parent ? "actor" : "world";
    const actorType = typeof parent?.type === "string" ? parent.type : null;
    return applyPreferredExternalAutomation(item, { targetKind, actorType });
  }

  return { probeExternalAutomations, applyPreferredExternalAutomation, handleCreateItemHook, withSuppressedCreateHook };
}
