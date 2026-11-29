import type { LibraryKind, PairingStatus, RulesEdition } from "./fiveetools.d.ts";

export interface NeptuniumFlags {
  schemaVersion: 1;
  snapshotId: string;
  key: string;
  prop: "spell";
  source: string;
  rulesEdition: RulesEdition;
  library: LibraryKind;
  pairingStatus: PairingStatus;
  englishName: string | null;
  chineseName: string | null;
  conversionHash?: string;
}

export interface Dnd5eSpellDocumentData {
  name: string;
  type: "spell";
  img?: string;
  system: Record<string, unknown>;
  effects?: Record<string, unknown>[];
  flags: {
    neptunium: NeptuniumFlags;
    [moduleId: string]: unknown;
  };
}

export interface NeptuniumStatus {
  moduleId: "neptunium";
  version: string;
  ready: boolean;
  activeSnapshotId: string | null;
  snapshotStorePath: string;
}

export interface NeptuniumModuleApi {
  readonly apiVersion: 1;
  getStatus(): NeptuniumStatus;
}

declare global {
  var Hooks: {
    on(hook: string, fn: (...args: unknown[]) => unknown): number;
    once(hook: string, fn: (...args: unknown[]) => unknown): number;
    off(hook: string, idOrFn: number | ((...args: unknown[]) => unknown)): void;
    callAll(hook: string, ...args: unknown[]): boolean;
  };

  var game: {
    version?: string;
    system?: { id?: string; version?: string };
    modules?: {
      get(id: string): { id: string; version: string; active: boolean; api?: unknown } | undefined;
    };
    settings?: {
      register(namespace: string, key: string, data: Record<string, unknown>): void;
      get(namespace: string, key: string): unknown;
      set(namespace: string, key: string, value: unknown): Promise<unknown>;
    };
    i18n?: {
      lang?: string;
      localize(key: string): string;
      format(key: string, data?: Record<string, unknown>): string;
    };
  };
}
