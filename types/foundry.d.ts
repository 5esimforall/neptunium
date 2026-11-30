/**
 * Foundry V13 configuration augmentations for Neptunium.
 * Core Foundry globals and types are provided by `fvtt-types`.
 */

import type {
  NeptuniumGlobalSearchEntities,
  NeptuniumGlobalSearchLibraries,
  NeptuniumModuleApi,
  SpellDescriptionLanguage,
  SpellDisplayNameMode,
} from "./foundry-dnd5e.d.ts";
import type {
  QuickInsertApiLike,
  TruesightCatalogApiLike,
  TruesightPublicationInputLike,
} from "./shared/virtual-bridge.d.ts";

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
  }

  interface SettingConfig {
    "neptunium.activeSnapshotId": string;
    "neptunium.snapshotStorePath": string;
    "neptunium.defaultNameMode": SpellDisplayNameMode;
    "neptunium.defaultDescriptionLanguage": SpellDescriptionLanguage;
    "neptunium.reuseOfficialSrd": boolean;
    "neptunium.allowPlayerBrowse": boolean;
    "neptunium.globalSearchEntities": NeptuniumGlobalSearchEntities;
    "neptunium.globalSearchLibraries": NeptuniumGlobalSearchLibraries;
  }

  namespace Hooks {
    interface HookConfig {
      neptuniumSnapshotChanged: (payload: { snapshotId: string | null; storePath: string }) => void;
      "QuickInsert:IndexCompleted": (qi: QuickInsertApiLike) => void;
      sidebarLayoutApplied: (resolved: unknown) => void;
    }
  }
}

export type { TruesightPublicationInputLike };

declare global {
  var QuickInsert: QuickInsertApiLike | undefined;
}
