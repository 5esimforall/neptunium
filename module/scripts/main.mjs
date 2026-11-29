// @ts-check

/** @typedef {import('../../types/foundry-dnd5e.d.ts').NeptuniumModuleApi} NeptuniumModuleApi */
/** @typedef {import('../../types/foundry-dnd5e.d.ts').NeptuniumStatus} NeptuniumStatus */

export const MODULE_ID = "neptunium";
export const SETTING_ACTIVE_SNAPSHOT_ID = "activeSnapshotId";
export const SETTING_SNAPSHOT_STORE_PATH = "snapshotStorePath";
export const DEFAULT_SNAPSHOT_STORE_PATH = "neptunium-snapshots";

let isReady = false;

/**
 * Read a world setting safely if settings have been registered.
 * @param {string} key
 * @param {string | null} fallback
 * @returns {string | null}
 */
function readStringSetting(key, fallback) {
  try {
    const value = game.settings?.get(MODULE_ID, key);
    if (typeof value === "string") {
      const trimmed = value.trim();
      return trimmed || fallback;
    }
    return fallback;
  } catch {
    return fallback;
  }
}

/**
 * Build the public read-only status snapshot of the module.
 * @returns {NeptuniumStatus}
 */
export function getStatus() {
  const mod = game.modules?.get(MODULE_ID);
  return {
    moduleId: MODULE_ID,
    version: mod?.version ?? "0.0.0",
    ready: isReady,
    activeSnapshotId: readStringSetting(SETTING_ACTIVE_SNAPSHOT_ID, null),
    snapshotStorePath: readStringSetting(SETTING_SNAPSHOT_STORE_PATH, DEFAULT_SNAPSHOT_STORE_PATH) ?? DEFAULT_SNAPSHOT_STORE_PATH,
  };
}

/** @type {NeptuniumModuleApi} */
export const api = {
  apiVersion: 1,
  getStatus,
};

Hooks.once("init", () => {
  game.settings?.register(MODULE_ID, SETTING_ACTIVE_SNAPSHOT_ID, {
    name: "NEPTUNIUM.Settings.ActiveSnapshot.Name",
    hint: "NEPTUNIUM.Settings.ActiveSnapshot.Hint",
    scope: "world",
    config: true,
    type: String,
    default: "",
  });

  game.settings?.register(MODULE_ID, SETTING_SNAPSHOT_STORE_PATH, {
    name: "NEPTUNIUM.Settings.SnapshotStorePath.Name",
    hint: "NEPTUNIUM.Settings.SnapshotStorePath.Hint",
    scope: "world",
    config: true,
    type: String,
    default: DEFAULT_SNAPSHOT_STORE_PATH,
  });

  const mod = game.modules?.get(MODULE_ID);
  if (mod) {
    mod.api = api;
  }
});

Hooks.once("ready", () => {
  isReady = true;
  console.info(`${MODULE_ID} | ${game.i18n?.localize("NEPTUNIUM.Status.Ready") ?? "Ready"}`);
});
