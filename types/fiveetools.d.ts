export type RulesEdition = "2014" | "2024" | "unknown";

export type LibraryKind = "official" | "third-party" | "ours";

export type PairingStatus = "bilingual" | "en-only" | "zh-only";

export interface Raw5etoolsSpell {
  name: string;
  ENG_name?: string;
  source: string;
  page?: number;
  level: number;
  school: string;
  time?: unknown[];
  range?: Record<string, unknown>;
  components?: Record<string, unknown>;
  duration?: unknown[];
  entries?: unknown[];
  entriesHigherLevel?: unknown[];
  scalingLevelDice?: unknown;
  damageInflict?: string[];
  savingThrow?: string[];
  spellAttack?: string[];
  conditionInflict?: string[];
  miscTags?: string[];
  areaTags?: string[];
  srd?: boolean | string;
  srd52?: boolean | string;
  basicRules?: boolean;
  basicRules2024?: boolean;
  edition?: string;
  reprintedAs?: unknown[];
  _copy?: Record<string, unknown>;
  _mod?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface Raw5etoolsSideDataSpell {
  name: string;
  source: string;
  system?: Record<string, unknown>;
  activities?: unknown[];
  effects?: unknown[];
  flags?: Record<string, unknown>;
  img?: string;
  ignoreSrdActivities?: boolean;
  ignoreSrdEffects?: boolean;
  migrationVersion?: number;
  [key: string]: unknown;
}

export interface Raw5etoolsBookMeta {
  source: string;
  id?: string;
  name?: string;
  published?: string;
  group?: string;
  edition?: string;
}

export interface Raw5etoolsSourceMeta {
  json?: string;
  full?: string;
  abbreviation?: string;
  edition?: string;
  [key: string]: unknown;
}

export interface SpellCanonicalIdentity {
  key: string;
  prop: "spell";
  source: string;
  rulesEdition: RulesEdition;
  englishName: string | null;
  chineseName: string | null;
  library: LibraryKind;
}

export interface LoadedSpellRecord {
  raw: Raw5etoolsSpell;
  library: LibraryKind | "english";
  sourceMeta?: Raw5etoolsSourceMeta | null;
}

