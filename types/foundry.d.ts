/**
 * Foundry V13 configuration augmentations for Neptunium.
 * Core Foundry globals and types are provided by `fvtt-types`.
 */

import type { LocalMechanicsReuseMode } from "./correspondence.d.ts";
import type {
  MedkitProviderScope,
  NeptuniumGlobalSearchEntities,
  NeptuniumGlobalSearchLibraries,
  NeptuniumModuleApi,
  PreferExternalAutomationMode,
  SpellDescriptionLanguage,
  SpellDisplayNameMode,
} from "./foundry-dnd5e.d.ts";
import type {
  QuickInsertApiLike,
  TruesightCatalogApiLike,
  TruesightPublicationInputLike,
} from "./shared/bifrost.d.ts";

declare module "fvtt-types/configuration" {
  interface ModuleConfig {
    neptunium: {
      api?: NeptuniumModuleApi;
    };
    truesight: {
      api?: {
        apiVersion?: number;
        catalog?: TruesightCatalogApiLike & {
          sourceEnvironment?: () => Record<string, unknown>;
        };
        sources?: {
          DEFAULT_PUBLICATION_CATALOG?: {
            lookup(value: unknown, options?: { external?: boolean }): unknown[];
          };
          buildPublicationCatalog?: (env?: Record<string, unknown>) => {
            lookup(value: unknown, options?: { external?: boolean }): unknown[];
          };
        };
      };
    };
    "sidebar-layout": {
      api?: {
        registerAction?: (action: {
          id: string;
          label: string;
          icon: string;
          onClick: () => void;
          visible?: () => boolean;
        }) => boolean;
        refresh?: () => unknown;
      };
    };
    babele: {};
    "512-zh-fix": {};
    "chris-premades": {};
    "cold-fish": {
      api?: {
        getStatus?: () => Record<string, unknown>;
        getManifest?: (snapshotId?: string | null) => Promise<Record<string, unknown>>;
        searchCatalog?: (
          filter?: Record<string, unknown>,
          options?: Record<string, unknown>,
        ) => Promise<Record<string, unknown>>;
        getCatalogEntry?: (uuid: string, options?: Record<string, unknown>) => Promise<Record<string, unknown> | null>;
        openPreview?: (uuid: string, options?: Record<string, unknown>) => Promise<unknown>;
      };
    };
  }

  interface SettingConfig {
    "neptunium.activeSnapshotId": string;
    "neptunium.snapshotStorePath": string;
    "neptunium.defaultNameMode": SpellDisplayNameMode;
    "neptunium.defaultDescriptionLanguage": SpellDescriptionLanguage;
    "neptunium.localMechanicsReuseMode": LocalMechanicsReuseMode;
    "neptunium.reuseLocalVisuals": boolean;
    "neptunium.reuseSettingsMigratedV2": boolean;
    "neptunium.allowPlayerBrowse": boolean;
    "neptunium.globalSearchEntities": NeptuniumGlobalSearchEntities;
    "neptunium.globalSearchLibraries": NeptuniumGlobalSearchLibraries;
    "neptunium.customRecipesJson": string;
    "neptunium.preferExternalAutomationOnImport": PreferExternalAutomationMode;
    "neptunium.medkitProviderScope": MedkitProviderScope;
    "neptunium.medkitPriority": number;
    "neptunium.spellReviewRecordsJson": string;
    "neptunium.browserUiStateJson": string;
    /** `dnd5e` world rules version; the browser's search ranking prefers the matching edition. */
    "dnd5e.rulesVersion": "modern" | "legacy";
  }

  namespace Hooks {
    interface HookConfig {
      cprReady: () => void;
      neptuniumSnapshotChanged: (payload: { snapshotId: string | null; storePath: string }) => void;
      neptuniumRecipesChanged: (payload: {
        origin: "world" | "api";
        registeredIds?: string[];
        removedCount?: number;
        invalidCount?: number;
      }) => void;
      "QuickInsert:IndexCompleted": (qi: QuickInsertApiLike) => void;
      sidebarLayoutApplied: (resolved: unknown) => void;
      "babele.ready": () => void;
      "babele.dataLoaded": () => void;
      "babele.reinitialized": () => void;
      "dnd5e.advancementManagerComplete": (...args: unknown[]) => void;
    }
  }
}

export type { TruesightPublicationInputLike };

declare global {
  var QuickInsert: QuickInsertApiLike | undefined;
  var chrisPremades: Record<string, unknown> | undefined;
}
