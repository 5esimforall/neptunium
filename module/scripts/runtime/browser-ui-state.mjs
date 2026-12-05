// @ts-check

import {
  BROWSABLE_GENERIC_ENTITY_SET,
  isGenericEntitySortMode,
} from "../domain/entity-index.mjs";
import { isMonsterSortMode } from "../domain/monster-index.mjs";
import { isSpellSortMode } from "../domain/spell-index.mjs";
import { isSpellReviewSortMode } from "./spell-review.mjs";

/** @typedef {import('../../../types/fiveetools.d.ts').GenericEntityType} GenericEntityType */
/** @typedef {import('../../../types/fiveetools.d.ts').LibraryKind} LibraryKind */
/** @typedef {import('../../../types/fiveetools.d.ts').PairingStatus} PairingStatus */
/** @typedef {import('../../../types/fiveetools.d.ts').RulesEdition} RulesEdition */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').GenericEntitySortMode} GenericEntitySortMode */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').MonsterIndexFilter} MonsterIndexFilter */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').MonsterSortMode} MonsterSortMode */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellDescriptionLanguage} SpellDescriptionLanguage */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellDisplayNameMode} SpellDisplayNameMode */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellIndexFilter} SpellIndexFilter */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellSortMode} SpellSortMode */
/** @typedef {import('../domain/entity-index.mjs').GenericEntityIndexFilter} GenericEntityIndexFilter */
/** @typedef {import('./spell-review.mjs').SpellReviewOnlySortMode} SpellReviewOnlySortMode */

export const SETTING_BROWSER_UI_STATE_JSON = "browserUiStateJson";

/**
 * Browser header tabs in header order. `worldRefresh` is GM-only; the browser checks availability before
 * showing a stored or requested tab.
 * @typedef {"spells" | "monsters" | "compendium" | "snapshots" | "worldRefresh"} BrowserTopTab
 */

/** @type {readonly BrowserTopTab[]} */
export const BROWSER_TOP_TABS = Object.freeze(["spells", "monsters", "compendium", "snapshots", "worldRefresh"]);

/**
 * Tabs that manage the snapshot store and world documents rather than browse entries. The header keeps them behind
 * its More toggle so the browsing tabs form the everyday path.
 * @type {ReadonlySet<BrowserTopTab>}
 */
export const BROWSER_MANAGEMENT_TABS = new Set(["snapshots", "worldRefresh"]);
const ACTIVE_TABS = /** @type {ReadonlySet<string>} */ (new Set(BROWSER_TOP_TABS));
const NAME_MODES = new Set(["zh", "bilingual", "en"]);
const DESC_LANGS = new Set(["zh", "en", "bilingual"]);
/** Rules editions, libraries, and pairing states accepted for persisted filters and the shared filter facets. */
export const RULES_EDITIONS = /** @type {ReadonlySet<string>} */ (new Set(["2014", "2024", "unknown"]));
export const LIBRARY_KINDS = /** @type {ReadonlySet<string>} */ (new Set(["official", "third-party", "ours"]));
export const PAIRING_STATUSES = /** @type {ReadonlySet<string>} */ (new Set(["bilingual", "en-only", "zh-only"]));

/**
 * @typedef {{
 *   selectedKey: string | null,
 *   listRowCount: number,
 *   listScrollTop: number,
 *   detailScrollTop: number,
 *   moreFiltersOpen: boolean,
 * }} BrowserTabViewState
 */

/**
 * @typedef {BrowserTabViewState & {
 *   filters: SpellIndexFilter,
 *   sortMode: SpellSortMode,
 *   reviewSortMode: SpellReviewOnlySortMode | SpellSortMode,
 * }} BrowserSpellsTabState
 */

/**
 * @typedef {BrowserTabViewState & {
 *   filters: MonsterIndexFilter,
 *   sortMode: MonsterSortMode,
 * }} BrowserMonstersTabState
 */

/**
 * @typedef {BrowserTabViewState & {
 *   entityType: GenericEntityType,
 *   filters: GenericEntityIndexFilter,
 *   sortMode: GenericEntitySortMode,
 * }} BrowserCompendiumTabState
 */

/**
 * @typedef {{
 *   version: 1,
 *   activeTab: BrowserTopTab,
 *   reviewMode: boolean,
 *   nameMode: SpellDisplayNameMode | null,
 *   descLang: SpellDescriptionLanguage | null,
 *   spells: BrowserSpellsTabState,
 *   monsters: BrowserMonstersTabState,
 *   compendium: BrowserCompendiumTabState,
 * }} BrowserUiState
 */

/**
 * @param {unknown} val
 * @returns {Record<string, unknown> | null}
 */
function asPlainObject(val) {
  return val && typeof val === "object" && !Array.isArray(val)
    ? /** @type {Record<string, unknown>} */ (val)
    : null;
}

/**
 * @param {unknown} val
 * @returns {string}
 */
function normalizeTextString(val) {
  return typeof val === "string" ? val : "";
}

/**
 * @param {unknown} val
 * @returns {string | null}
 */
function normalizeNullableString(val) {
  if (typeof val !== "string") return null;
  const trimmed = val.trim();
  return trimmed || null;
}

/**
 * @param {unknown} val
 * @returns {number | null}
 */
function normalizeNullableInt(val) {
  return typeof val === "number" && Number.isInteger(val) && Number.isFinite(val)
    ? val
    : null;
}

/**
 * @param {unknown} val
 * @returns {number}
 */
function normalizeNonNegativeInt(val) {
  return typeof val === "number" && Number.isInteger(val) && val >= 0 ? val : 0;
}

/**
 * @param {unknown} val
 * @returns {number}
 */
function normalizeNonNegativeScroll(val) {
  return typeof val === "number" && Number.isFinite(val) && val >= 0 ? val : 0;
}

/**
 * @param {unknown} val
 * @returns {RulesEdition | null}
 */
function normalizeEdition(val) {
  return typeof val === "string" && RULES_EDITIONS.has(val)
    ? /** @type {RulesEdition} */ (val)
    : null;
}

/**
 * @param {unknown} val
 * @returns {LibraryKind | null}
 */
function normalizeLibrary(val) {
  return typeof val === "string" && LIBRARY_KINDS.has(val)
    ? /** @type {LibraryKind} */ (val)
    : null;
}

/**
 * @param {unknown} val
 * @returns {PairingStatus | null}
 */
function normalizePairingStatus(val) {
  return typeof val === "string" && PAIRING_STATUSES.has(val)
    ? /** @type {PairingStatus} */ (val)
    : null;
}

/**
 * Create a fresh default `BrowserUiState`.
 * @returns {BrowserUiState}
 */
export function createDefaultBrowserUiState() {
  return {
    version: 1,
    activeTab: "spells",
    reviewMode: false,
    nameMode: null,
    descLang: null,
    spells: {
      filters: {
        text: "",
        level: null,
        school: null,
        source: null,
        rulesEdition: null,
        library: null,
        pairingStatus: null,
      },
      sortMode: "default",
      reviewSortMode: "curated",
      selectedKey: null,
      listRowCount: 0,
      listScrollTop: 0,
      detailScrollTop: 0,
      moreFiltersOpen: false,
    },
    monsters: {
      filters: {
        text: "",
        cr: null,
        type: null,
        size: null,
        source: null,
        rulesEdition: null,
        library: null,
        pairingStatus: null,
        spellcasterOnly: false,
        legendaryOnly: false,
      },
      sortMode: "default",
      selectedKey: null,
      listRowCount: 0,
      listScrollTop: 0,
      detailScrollTop: 0,
      moreFiltersOpen: false,
    },
    compendium: {
      entityType: "item",
      filters: {
        text: "",
        rarity: null,
        itemType: null,
        className: null,
        subclassShortName: null,
        level: null,
        featureType: null,
        subprop: null,
        source: null,
        rulesEdition: null,
        library: null,
        pairingStatus: null,
      },
      sortMode: "default",
      selectedKey: null,
      listRowCount: 0,
      listScrollTop: 0,
      detailScrollTop: 0,
      moreFiltersOpen: false,
    },
  };
}

/**
 * The tab target a UI state shows: the active category on the Compendium tab, otherwise the top tab itself.
 * @param {Pick<BrowserUiState, "activeTab" | "compendium">} state
 * @returns {BrowserTopTab | GenericEntityType}
 */
export function getBrowserUiStateTarget(state) {
  return state.activeTab === "compendium" ? state.compendium.entityType : state.activeTab;
}

/**
 * Validate and normalize arbitrary JSON input into a canonical `BrowserUiState`.
 * @param {unknown} raw
 * @returns {BrowserUiState}
 */
export function normalizeBrowserUiState(raw) {
  const defaults = createDefaultBrowserUiState();
  const obj = asPlainObject(raw);
  if (!obj) return defaults;

  const spellsRaw = asPlainObject(obj.spells);
  const spellsFilters = asPlainObject(spellsRaw?.filters);
  const monstersRaw = asPlainObject(obj.monsters);
  const monstersFilters = asPlainObject(monstersRaw?.filters);
  const compRaw = asPlainObject(obj.compendium);
  const compFilters = asPlainObject(compRaw?.filters);

  return {
    version: 1,
    activeTab: typeof obj.activeTab === "string" && ACTIVE_TABS.has(obj.activeTab)
      ? /** @type {BrowserUiState["activeTab"]} */ (obj.activeTab)
      : defaults.activeTab,
    reviewMode: obj.reviewMode === true,
    nameMode: typeof obj.nameMode === "string" && NAME_MODES.has(obj.nameMode)
      ? /** @type {SpellDisplayNameMode} */ (obj.nameMode)
      : null,
    descLang: typeof obj.descLang === "string" && DESC_LANGS.has(obj.descLang)
      ? /** @type {SpellDescriptionLanguage} */ (obj.descLang)
      : null,
    spells: {
      filters: {
        text: normalizeTextString(spellsFilters?.text),
        level: spellsFilters?.level === "unknown" ? "unknown" : normalizeNullableInt(spellsFilters?.level),
        school: normalizeNullableString(spellsFilters?.school),
        source: normalizeNullableString(spellsFilters?.source),
        rulesEdition: normalizeEdition(spellsFilters?.rulesEdition),
        library: normalizeLibrary(spellsFilters?.library),
        pairingStatus: normalizePairingStatus(spellsFilters?.pairingStatus),
      },
      sortMode: isSpellSortMode(spellsRaw?.sortMode) ? spellsRaw.sortMode : defaults.spells.sortMode,
      reviewSortMode: (
        isSpellReviewSortMode(spellsRaw?.reviewSortMode)
        || isSpellSortMode(spellsRaw?.reviewSortMode)
      )
        ? spellsRaw.reviewSortMode
        : defaults.spells.reviewSortMode,
      selectedKey: normalizeNullableString(spellsRaw?.selectedKey),
      listRowCount: normalizeNonNegativeInt(spellsRaw?.listRowCount),
      listScrollTop: normalizeNonNegativeScroll(spellsRaw?.listScrollTop),
      detailScrollTop: normalizeNonNegativeScroll(spellsRaw?.detailScrollTop),
      moreFiltersOpen: spellsRaw?.moreFiltersOpen === true,
    },
    monsters: {
      filters: {
        text: normalizeTextString(monstersFilters?.text),
        cr: normalizeNullableString(monstersFilters?.cr),
        type: normalizeNullableString(monstersFilters?.type),
        size: normalizeNullableString(monstersFilters?.size),
        source: normalizeNullableString(monstersFilters?.source),
        rulesEdition: normalizeEdition(monstersFilters?.rulesEdition),
        library: normalizeLibrary(monstersFilters?.library),
        pairingStatus: normalizePairingStatus(monstersFilters?.pairingStatus),
        spellcasterOnly: monstersFilters?.spellcasterOnly === true,
        legendaryOnly: monstersFilters?.legendaryOnly === true,
      },
      sortMode: isMonsterSortMode(monstersRaw?.sortMode) ? monstersRaw.sortMode : defaults.monsters.sortMode,
      selectedKey: normalizeNullableString(monstersRaw?.selectedKey),
      listRowCount: normalizeNonNegativeInt(monstersRaw?.listRowCount),
      listScrollTop: normalizeNonNegativeScroll(monstersRaw?.listScrollTop),
      detailScrollTop: normalizeNonNegativeScroll(monstersRaw?.detailScrollTop),
      moreFiltersOpen: monstersRaw?.moreFiltersOpen === true,
    },
    compendium: {
      entityType: typeof compRaw?.entityType === "string" && BROWSABLE_GENERIC_ENTITY_SET.has(compRaw.entityType)
        ? /** @type {GenericEntityType} */ (compRaw.entityType)
        : defaults.compendium.entityType,
      filters: {
        text: normalizeTextString(compFilters?.text),
        rarity: normalizeNullableString(compFilters?.rarity),
        itemType: normalizeNullableString(compFilters?.itemType),
        className: normalizeNullableString(compFilters?.className),
        subclassShortName: normalizeNullableString(compFilters?.subclassShortName),
        level: normalizeNullableInt(compFilters?.level),
        featureType: normalizeNullableString(compFilters?.featureType),
        subprop: normalizeNullableString(compFilters?.subprop),
        source: normalizeNullableString(compFilters?.source),
        rulesEdition: normalizeEdition(compFilters?.rulesEdition),
        library: normalizeLibrary(compFilters?.library),
        pairingStatus: normalizePairingStatus(compFilters?.pairingStatus),
      },
      sortMode: isGenericEntitySortMode(compRaw?.sortMode) ? compRaw.sortMode : defaults.compendium.sortMode,
      selectedKey: normalizeNullableString(compRaw?.selectedKey),
      listRowCount: normalizeNonNegativeInt(compRaw?.listRowCount),
      listScrollTop: normalizeNonNegativeScroll(compRaw?.listScrollTop),
      detailScrollTop: normalizeNonNegativeScroll(compRaw?.detailScrollTop),
      moreFiltersOpen: compRaw?.moreFiltersOpen === true,
    },
  };
}

/**
 * Parse a persisted JSON string into a normalized `BrowserUiState`, or `null` when empty/invalid.
 * @param {unknown} rawJson
 * @returns {BrowserUiState | null}
 */
export function parseBrowserUiState(rawJson) {
  if (typeof rawJson !== "string" || !rawJson.trim()) return null;
  try {
    const parsed = JSON.parse(rawJson);
    if (!asPlainObject(parsed)) return null;
    return normalizeBrowserUiState(parsed);
  } catch {
    return null;
  }
}

/**
 * Serialize normalized browser UI state to compact deterministic JSON.
 * @param {unknown} state
 * @returns {string}
 */
export function serializeBrowserUiState(state) {
  return JSON.stringify(normalizeBrowserUiState(state));
}

/**
 * Read client-persisted browser UI state safely (returns `null` when Foundry settings are unavailable or empty).
 * @returns {BrowserUiState | null}
 */
export function readStoredBrowserUiState() {
  try {
    const raw = typeof game !== "undefined"
      ? game.settings?.get("neptunium", SETTING_BROWSER_UI_STATE_JSON)
      : undefined;
    return parseBrowserUiState(raw);
  } catch {
    return null;
  }
}

/**
 * Persist browser UI state to Foundry's client-scoped hidden setting fail-soft.
 * @param {BrowserUiState} state
 * @returns {string | null} Serialized payload when persisted synchronously/scheduled, or `null` when unavailable.
 */
export function writeStoredBrowserUiState(state) {
  try {
    if (typeof game !== "undefined" && typeof game.settings?.set === "function") {
      const serialized = serializeBrowserUiState(state);
      void Promise.resolve(game.settings.set("neptunium", SETTING_BROWSER_UI_STATE_JSON, serialized)).catch(err => {
        console.warn("neptunium | Failed to persist browser UI state", err);
      });
      return serialized;
    }
  } catch (err) {
    console.warn("neptunium | Failed to persist browser UI state", err);
  }
  return null;
}
