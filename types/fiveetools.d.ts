export type RulesEdition = "2014" | "2024" | "unknown";

export type LibraryKind = "official" | "third-party" | "ours";

export type PairingStatus = "bilingual" | "en-only" | "zh-only";

export type UniOrigin =
  | "official"
  | "ua"
  | "partnered"
  | "stream"
  | "third-party"
  | "custom";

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

export interface SpellCanonicalIdentity {
  key: string;
  prop: "spell";
  source: string;
  rulesEdition: RulesEdition;
  englishName: string | null;
  chineseName: string | null;
  library: LibraryKind;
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

/** Rich-Text AST inline span produced by `5etools-uni/builder/ast_compiler.py`. */
export type UniAstInline =
  | string
  | { t: "b" | "i" | "u" | "s" | "code" | "sup" | "sub" | "note" | "tip"; c: UniAstInline[]; title?: string }
  | { t: "color"; color?: string | null; c: UniAstInline[] }
  | {
      t: "roll";
      kind: "damage" | "dice" | "d20" | "scaledamage" | "scaledice" | string;
      formula: string;
      range?: string;
      increment?: string;
      label?: string;
    }
  | { t: "hit"; bonus: number | string; label?: string }
  | { t: "dc"; value: number | string }
  | { t: "recharge"; min: number }
  | { t: "chance"; pct: number | string; label?: string }
  | { t: "atk"; codes: string[] }
  | { t: "hit-prefix" | "miss-prefix" | "hit-or-miss-prefix" }
  | { t: "act-save"; ability: string }
  | { t: "act-save-fail" | "act-save-success" | "act-save-either" | "act-trigger" }
  | { t: "act-save-fail-by"; amount: string }
  | { t: "act-response"; mode?: string | null }
  | { t: "vocab"; vocab: string; id?: string | null; label: string }
  | { t: "ref" | "ref-option"; domain?: string; kind?: string; targetId?: string | null; label: string; rawRef?: string }
  | { t: "link"; href: string; label: string }
  | { t: "filter"; page?: string | null; filters?: string[]; label: string }
  | { t: "quickref" | "5etools"; args?: string[]; label: string }
  | { t: "tag"; tag: string; args?: string[]; label?: string }
  | Record<string, unknown>;

export interface UniAstTableCellObject {
  t: "cell";
  roll?: { exact?: number; min?: number; max?: number; pad?: boolean } | null;
  width?: number | null;
  c?: UniAstInline[] | UniAstBlock[];
}

export type UniAstTableCell = UniAstInline[] | UniAstTableCellObject;

export type UniAstTableRow =
  | UniAstTableCell[]
  | { t: "row"; style?: string | null; cells: UniAstTableCell[] };

/** Rich-Text AST block produced by `5etools-uni/builder/ast_compiler.py`. */
export type UniAstBlock =
  | { t: "p"; c: UniAstInline[] }
  | { t: "group"; c: UniAstBlock[] }
  | { t: "section"; kind?: string; name?: UniAstInline[]; anchor?: string; page?: number; source?: string; c: UniAstBlock[] }
  | { t: "list"; style?: string; name?: UniAstInline[]; items: Array<{ t: "li"; kind?: string; name?: UniAstInline[]; c: UniAstBlock[] }> }
  | {
      t: "table";
      caption?: UniAstInline[];
      headers?: Array<UniAstInline[] | UniAstBlock | null>;
      rows?: UniAstTableRow[];
      colStyles?: string[];
      footnotes?: UniAstBlock[];
    }
  | { t: "inset"; kind?: string; name?: UniAstInline[]; by?: UniAstInline[]; from?: UniAstInline[]; c: UniAstBlock[] }
  | { t: "ability-formula"; kind: "dc" | "attack"; name?: string; abilities?: string[] }
  | { t: "ability-generic"; name?: string; text?: UniAstInline[]; abilities?: string[] }
  | { t: "image"; kind?: string | null; path?: string | null; title?: UniAstInline[]; credit?: string }
  | { t: "gallery"; images: UniAstBlock[] }
  | { t: "embed"; kind?: string; prop?: string; name?: string | null; source?: string | null; targetId?: string | null; data?: unknown }
  | { t: "hr" }
  | { t: "options"; count?: number; c: UniAstBlock[] }
  | { t: "ref-option"; domain?: string; kind?: string; targetId?: string | null; label: string; rawRef?: string }
  | { t: "ref-feature"; kind?: string; ref?: string }
  | { t: "block"; kind?: string; name?: UniAstInline[]; c?: UniAstBlock[]; props?: Record<string, unknown> }
  | Record<string, unknown>;

export interface UniMonsterFeatureBlock {
  name: UniAstInline[];
  entries: UniAstBlock[];
}

export interface UniMonsterSpellcastingText {
  name: UniAstInline[];
  headerEntries?: UniAstBlock[];
  footerEntries?: UniAstBlock[];
}

export interface UniClassTableGroup {
  title?: string | null;
  colLabels?: UniAstInline[][];
  rows?: unknown[][];
}

export interface UniLocalizedText {
  name: string;
  shortName?: string;
  aliases?: string[];
  translator?: string;
  entries?: UniAstBlock[];
  higherLevel?: UniAstBlock[];
  additionalEntries?: UniAstBlock[];
  headerEntries?: UniAstBlock[];
  footerEntries?: UniAstBlock[];
  sizeEntry?: UniAstBlock[];
  speedEntry?: UniAstBlock[];
  variants?: UniAstBlock[];
  footer?: UniAstBlock[];
  materialText?: UniAstInline[];
  namePrefix?: string;
  nameSuffix?: string;
  trait?: UniMonsterFeatureBlock[];
  action?: UniMonsterFeatureBlock[];
  bonus?: UniMonsterFeatureBlock[];
  reaction?: UniMonsterFeatureBlock[];
  legendary?: UniMonsterFeatureBlock[];
  mythic?: UniMonsterFeatureBlock[];
  actionHeader?: UniAstBlock[];
  bonusHeader?: UniAstBlock[];
  reactionHeader?: UniAstBlock[];
  legendaryHeader?: UniAstBlock[];
  mythicHeader?: UniAstBlock[];
  spellcasting?: UniMonsterSpellcastingText[];
  languagesText?: string[];
  lairActions?: UniAstBlock[];
  regionalEffects?: UniAstBlock[];
  mythicEncounter?: UniAstBlock[];
  caption?: UniAstInline[];
  table?: UniAstBlock[];
  tableGroups?: UniClassTableGroup[];
  fluff?: {
    entries?: UniAstBlock[];
    images?: UniAstBlock[];
  };
  [key: string]: unknown;
}

export interface UniOwnerRef {
  classSlug?: string;
  classSource?: string;
  subclassSlug?: string;
  subclassSource?: string;
  speciesSlug?: string;
  speciesSource?: string;
  parentId?: string;
}

export interface UniMeta {
  source: string;
  origin: UniOrigin | string;
  edition?: "2014" | "2024" | string | null;
  page?: number | null;
  languages: ("en" | "zh")[];
  status: PairingStatus;
  requiresSources?: string[];
  otherSources?: Array<{ source: string; page?: number }>;
  referenceSources?: string[];
  additionalSources?: Array<{ source: string; page?: number }>;
  srd?: boolean | string;
  srd52?: boolean | string;
  basicRules?: boolean;
  basicRules2024?: boolean;
  reprints?: string[];
  reprintedBy?: string[];
  oursSource?: string;
  zhSource?: string;
  legendaryGroupId?: string;
  owner?: UniOwnerRef;
  grantedBy?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface UniRecord<TStats extends Record<string, unknown> = Record<string, any>> {
  id: string;
  kind: string;
  meta: UniMeta;
  stats: TStats;
  text: {
    en?: UniLocalizedText | null;
    zh?: UniLocalizedText | null;
  };
  alternatives?: UniRecord[];
}

export interface UniCatalogSource {
  id: string;
  abbreviation?: string;
  title?: {
    en?: string | null;
    zh?: string | null;
  };
  kind?: string;
  origin?: UniOrigin | string;
  upstreamTrack?: string | null;
  edition?: string | null;
  published?: string | null;
  authors?: string[];
  translators?: string[];
  aliasedFrom?: string[];
}

export interface UniSourceAliasEntry {
  alias: string;
  canonical: string;
}

export interface UniVocabEntry {
  code?: string;
  en?: string;
  zh?: string;
  short_en?: string;
  short_zh?: string;
  [key: string]: unknown;
}

export interface UniVocabularies {
  spellSchools?: Record<string, UniVocabEntry>;
  abilities?: Record<string, UniVocabEntry>;
  skills?: Record<string, UniVocabEntry>;
  damageTypes?: Record<string, UniVocabEntry>;
  conditions?: Record<string, UniVocabEntry>;
  creatureTypes?: Record<string, UniVocabEntry>;
  sizes?: Record<string, UniVocabEntry>;
  senses?: Record<string, UniVocabEntry>;
  rarities?: Record<string, UniVocabEntry>;
  [key: string]: unknown;
}

export interface UniStandaloneSidecar {
  foundryProp: string;
  lang?: string;
  data: Record<string, unknown>;
}

export interface UniFoundryIntegrations {
  inlineByEntityId?: Record<string, Record<string, unknown>>;
  standaloneSidecars?: UniStandaloneSidecar[];
}

export interface Raw5etoolsSideDataSpell {
  name?: string;
  ENG_name?: string;
  source?: string;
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

export interface Raw5etoolsSideDataMonster {
  name?: string;
  ENG_name?: string;
  source?: string;
  system?: Record<string, unknown>;
  prototypeToken?: Record<string, unknown>;
  items?: unknown[];
  effects?: unknown[];
  flags?: Record<string, unknown>;
  img?: string;
  [key: string]: unknown;
}

export interface Raw5etoolsSideDataGeneric {
  name?: string;
  ENG_name?: string;
  source?: string;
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
