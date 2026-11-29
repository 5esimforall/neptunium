import type { LibraryKind, PairingStatus, RulesEdition } from "./fiveetools.d.ts";

export type SpellDisplayNameMode = "zh" | "bilingual" | "en";

export type SpellDescriptionLanguage = "zh" | "en" | "bilingual";

export type SpellAutomationSource = "side-data" | "english-structured" | "zh-degraded";

export interface Dnd5eDamageScaling {
  mode: "" | "whole" | "half";
  number: number | null;
  formula: string;
}

export interface Dnd5eDamagePart {
  number: number | null;
  denomination: number | null;
  bonus: string;
  types: string[];
  custom: {
    enabled: boolean;
    formula: string;
  };
  scaling: Dnd5eDamageScaling;
}

export interface Dnd5eActivityActivation {
  type: string;
  value: number | null;
  condition: string;
  override: boolean;
}

export interface Dnd5eActivityConsumption {
  scaling: {
    allowed: boolean;
    max: string;
  };
  spellSlot: boolean;
  targets: Record<string, unknown>[];
}

export interface Dnd5eActivityRange {
  value?: string;
  units?: string;
  special?: string;
  override: boolean;
}

export interface Dnd5eActivityDuration {
  value?: string;
  units: string;
  special?: string;
  concentration: boolean;
  override: boolean;
}

export interface Dnd5eActivityTarget {
  template: {
    count?: string;
    contiguous: boolean;
    type?: string;
    size?: string;
    width?: string;
    height?: string;
    units: string;
  };
  affects: {
    count?: string;
    type?: string;
    choice: boolean;
    special?: string;
  };
  override: boolean;
  prompt: boolean;
}

export interface Dnd5eActivityEffectRef {
  _id: string;
  onSave?: boolean;
  [key: string]: unknown;
}

export interface Dnd5eActivity {
  _id: string;
  type: string;
  sort: number;
  name: string;
  img: string;
  activation: Dnd5eActivityActivation;
  consumption: Dnd5eActivityConsumption;
  description: {
    chatFlavor: string;
  };
  duration: Dnd5eActivityDuration;
  effects: Dnd5eActivityEffectRef[];
  range: Dnd5eActivityRange;
  target: Dnd5eActivityTarget;
  uses: {
    spent: number;
    max: string;
    recovery: unknown[];
  };
  attack?: Record<string, unknown>;
  save?: {
    ability: string[];
    dc: {
      calculation: string;
      formula: string;
    };
  };
  damage?: {
    critical?: {
      allow?: boolean;
      bonus?: string;
    };
    includeBase?: boolean;
    onSave?: "none" | "half" | "full";
    parts: Dnd5eDamagePart[];
  };
  healing?: Dnd5eDamagePart;
  roll?: Record<string, unknown>;
  profiles?: Record<string, unknown>[];
  summon?: Record<string, unknown>;
  creatureTypes?: string[];
  transform?: Record<string, unknown>;
  settings?: Record<string, unknown>;
  match?: Record<string, unknown>;
  bonuses?: Record<string, unknown>;
  restrictions?: Record<string, unknown>;
  check?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface Dnd5eActiveEffectChange {
  key: string;
  mode: number;
  value: string;
  priority?: number | null;
}

export interface Dnd5eActiveEffectData {
  _id: string;
  name: string;
  img: string;
  type: string;
  origin: string | null;
  transfer: boolean;
  disabled: boolean;
  duration: {
    startTime: number | null;
    seconds: number | null;
    combat: string | null;
    rounds: number | null;
    turns: number | null;
    startRound: number | null;
    startTurn: number | null;
  };
  changes: Dnd5eActiveEffectChange[];
  statuses: string[];
  description: string;
  tint: string;
  sort: number;
  flags: Record<string, unknown>;
  system?: Record<string, unknown>;
}

export interface Dnd5eSpellSource {
  book: string;
  page: string;
  custom: string;
  license: string;
  rules: "2014" | "2024" | "";
  revision: number;
}

export interface Dnd5eSpellSystemData {
  identifier: string;
  description: {
    value: string;
    chat: string;
  };
  source: Dnd5eSpellSource;
  level: number;
  school: string;
  activation: {
    type: string;
    value: number | null;
    condition: string;
  };
  duration: {
    value: string;
    units: string;
    special: string;
  };
  range: {
    value: string;
    units: string;
    special: string;
  };
  target: {
    template: {
      count: string;
      contiguous: boolean;
      type: string;
      size: string;
      width: string;
      height: string;
      units: string;
    };
    affects: {
      count: string;
      type: string;
      choice: boolean;
      special: string;
    };
  };
  properties: string[];
  materials: {
    value: string;
    consumed: boolean;
    cost: number;
    supply: number;
  };
  method: string;
  prepared: number;
  ability: string;
  activities: Record<string, Dnd5eActivity>;
  uses: {
    spent: number;
    max: string;
    recovery: unknown[];
  };
  advancement: unknown[];
}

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
  conversionHash: string;
  textLanguage: SpellDescriptionLanguage;
  automationSource: SpellAutomationSource;
  degraded: boolean;
  degradationReasons: string[];
}

export interface Dnd5eSpellDocumentData {
  name: string;
  type: "spell";
  img: string;
  system: Dnd5eSpellSystemData;
  effects: Dnd5eActiveEffectData[];
  flags: {
    neptunium: NeptuniumFlags;
    [moduleId: string]: unknown;
  };
}

export interface SpellConversionOptions {
  snapshotId: string;
  nameMode?: SpellDisplayNameMode;
  descriptionLanguage?: SpellDescriptionLanguage;
  defaultImg?: string;
}

export interface SpellConversionResult {
  document: Dnd5eSpellDocumentData;
  warnings: string[];
  degraded: boolean;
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
