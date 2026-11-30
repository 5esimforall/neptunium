/**
 * Foundry V13 configuration augmentations for Neptunium.
 * Core Foundry globals and types are provided by `fvtt-types`.
 */

import type {
  NeptuniumModuleApi,
  SpellDescriptionLanguage,
  SpellDisplayNameMode,
} from "./foundry-dnd5e.d.ts";

declare module "fvtt-types/configuration" {
  interface ModuleConfig {
    neptunium: {
      api?: NeptuniumModuleApi;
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
  }

  namespace Hooks {
    interface HookConfig {
      neptuniumSnapshotChanged: (payload: { snapshotId: string | null; storePath: string }) => void;
      sidebarLayoutApplied: (resolved: unknown) => void;
    }
  }
}
