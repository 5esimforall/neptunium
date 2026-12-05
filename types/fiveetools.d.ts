export type RulesEdition = "2014" | "2024" | "unknown";

export type LibraryKind = "official" | "third-party" | "ours";

export type PairingStatus = "bilingual" | "en-only" | "zh-only";

export type EntityType =
  | "spell"
  | "monster"
  | "item"
  | "feat"
  | "class"
  | "subclass"
  | "classFeature"
  | "subclassFeature"
  | "race"
  | "background"
  | "optionalfeature"
  | "action"
  | "condition"
  | "reward"
  | "object"
  | "vehicle"
  | "bastion"
  | "deck"
  | "table";

export type GenericEntityType = Exclude<EntityType, "spell" | "monster">;

export interface EntityCanonicalIdentity {
  key: string;
  prop: EntityType;
  source: string;
  rulesEdition: RulesEdition;
  englishName: string | null;
  chineseName: string | null;
  library: LibraryKind;
  qualifier?: string | null;
  subprop?: string | null;
}

export interface LoadedEntityRecord<T = Record<string, unknown>> {
  raw: T;
  prop: EntityType;
  subprop?: string | null;
  library: LibraryKind | "english";
  sourceMeta?: Raw5etoolsSourceMeta | null;
}

export interface Raw5etoolsSpell {
  name: string;
  ENG_name?: string;
  source: string;
  page?: number;
  level?: number;
  school?: string;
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
  ENG_name?: string;
  source: string;
  system?: Record<string, unknown>;
  activities?: unknown[];
  effects?: unknown[];
  advancement?: unknown[];
  flags?: Record<string, unknown>;
  img?: string;
  ignoreSrdActivities?: boolean;
  ignoreSrdEffects?: boolean;
  migrationVersion?: number;
  [key: string]: unknown;
}

export interface Raw5etoolsSideDataGeneric {
  name: string;
  ENG_name?: string;
  source: string;
  identifier?: string;
  type?: string;
  img?: string;
  className?: string;
  classSource?: string;
  shortName?: string;
  subclassShortName?: string;
  subclassSource?: string;
  raceName?: string;
  raceSource?: string;
  level?: number;
  system?: Record<string, unknown>;
  activities?: unknown[];
  effects?: unknown[];
  advancement?: unknown[];
  advancementMode?: "merge" | "replace";
  flags?: Record<string, unknown>;
  ignoreSrdActivities?: boolean;
  ignoreSrdEffects?: boolean;
  migrationVersion?: number;
  [key: string]: unknown;
}

export interface Raw5etoolsBookMeta {
  source: string;
  id?: string;
  name?: string;
  ENG_name?: string;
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

export interface Raw5etoolsMonsterEntry {
  name?: string;
  ENG_name?: string;
  entries?: unknown[];
  type?: string;
  [key: string]: unknown;
}

export interface Raw5etoolsMonsterSpellcasting {
  name?: string;
  ENG_name?: string;
  type?: string;
  ability?: string;
  headerEntries?: unknown[];
  footerEntries?: unknown[];
  will?: unknown[];
  daily?: Record<string, unknown[]>;
  rest?: Record<string, unknown[]>;
  recharge?: Record<string, unknown[]>;
  spells?: Record<string, { slots?: number; lower?: number; spells?: string[]; [key: string]: unknown }>;
  ritual?: unknown[];
  charges?: Record<string, unknown[]>;
  chargesItem?: string;
  displayAs?: string;
  hidden?: string[];
  [key: string]: unknown;
}

export interface Raw5etoolsMonster {
  name: string;
  ENG_name?: string;
  source: string;
  page?: number;
  size?: string[];
  type?: string | { type: string | Record<string, unknown>; tags?: unknown[]; swarmSize?: string; [key: string]: unknown };
  alignment?: unknown[];
  alignmentPrefix?: string;
  ac?: unknown[];
  hp?: { average?: number; formula?: string; special?: string; [key: string]: unknown };
  speed?: Record<string, unknown>;
  str?: number | null;
  dex?: number | null;
  con?: number | null;
  int?: number | null;
  wis?: number | null;
  cha?: number | null;
  save?: Record<string, string>;
  skill?: Record<string, unknown>;
  senses?: string[];
  passive?: number | string | null;
  resist?: unknown[];
  immune?: unknown[];
  vulnerable?: unknown[];
  conditionImmune?: unknown[];
  languages?: string[];
  cr?: string | { cr?: string; lair?: string; coven?: string; xp?: number; xpLair?: number; [key: string]: unknown };
  trait?: Raw5etoolsMonsterEntry[];
  action?: Raw5etoolsMonsterEntry[];
  actionNote?: string;
  bonus?: Raw5etoolsMonsterEntry[];
  reaction?: Raw5etoolsMonsterEntry[];
  legendary?: Raw5etoolsMonsterEntry[];
  legendaryActions?: number;
  legendaryActionsLair?: number;
  legendaryHeader?: unknown[];
  mythic?: Raw5etoolsMonsterEntry[];
  mythicHeader?: unknown[];
  legendaryGroup?: { name: string; source: string };
  spellcasting?: Raw5etoolsMonsterSpellcasting[];
  variant?: unknown[];
  edition?: string;
  srd?: boolean | string;
  srd52?: boolean | string;
  basicRules?: boolean;
  basicRules2024?: boolean;
  reprintedAs?: unknown[];
  _copy?: {
    name: string;
    source: string;
    ENG_name?: string;
    _mod?: Record<string, unknown>;
    _templates?: Array<{ name: string; source: string }>;
    _preserve?: Record<string, boolean>;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

export interface Raw5etoolsMonsterTemplate {
  name: string;
  source: string;
  ENG_name?: string;
  page?: number;
  ref?: string;
  prerequisite?: unknown;
  apply?: {
    _root?: Record<string, unknown>;
    _mod?: Record<string, unknown>;
  };
  [key: string]: unknown;
}

export interface Raw5etoolsLegendaryGroup {
  name: string;
  ENG_name?: string;
  source: string;
  page?: number;
  lairActions?: unknown[];
  regionalEffects?: unknown[];
  mythicEncounter?: unknown[];
  [key: string]: unknown;
}

export interface Raw5etoolsSideDataMonster {
  name: string;
  ENG_name?: string;
  source: string;
  system?: Record<string, unknown>;
  prototypeToken?: Record<string, unknown>;
  items?: unknown[];
  effects?: unknown[];
  flags?: Record<string, unknown>;
  img?: string;
  [key: string]: unknown;
}

export interface MonsterCanonicalIdentity {
  key: string;
  prop: "monster";
  source: string;
  rulesEdition: RulesEdition;
  englishName: string | null;
  chineseName: string | null;
  library: LibraryKind;
}

export interface LoadedMonsterRecord {
  raw: Raw5etoolsMonster;
  library: LibraryKind | "english";
  sourceMeta?: Raw5etoolsSourceMeta | null;
}

