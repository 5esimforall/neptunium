import type { DeliverySummary, HotPackSubRole, LocalMechanicsReuseMode } from "./correspondence.d.ts";
import type { EntityType, LibraryKind, RulesEdition } from "./fiveetools.d.ts";
import type {
  Dnd5eGenericItemDocumentData, Dnd5eJournalDocumentData, Dnd5eNpcDocumentData,
  Dnd5eRollTableDocumentData, Dnd5eSpellDocumentData, ExternalAutomationProbeSummary,
  SpellAutomationSource, SpellDescriptionLanguage, SpellDisplayNameMode, SrdSpellLike,
} from "./foundry-dnd5e.d.ts";
import type { RecipeOrigin } from "./recipes.d.ts";

export type ComposeMemberRole = "official-book" | "official-srd" | HotPackSubRole | "world";
type PackRole = Exclude<ComposeMemberRole, "world">;
type NativeMechanics = Exclude<SpellAutomationSource, "official-book" | "srd-reuse" | "installed-pack">;
export type MechanicsSource = NativeMechanics | PackRole;
export type VisualSource = "base" | "explicit" | "recipe" | ComposeMemberRole;

export interface ComposeHints {
  readonly overrideSrd?: boolean;
  /** A resolved entry/side-data override, or the identity of a recipe known to have supplied the icon. */
  readonly explicitIcon?: boolean | { readonly recipeId: string; readonly recipeOrigin?: RecipeOrigin };
  /** Effective side-data opt-outs, after the converter's upstream-side-data policy. */
  readonly reuseExclusions?: Partial<Record<"ignoreSrdActivities" | "ignoreSrdEffects" | "ignoreSrdAdvancement", boolean>>;
}

/** Fresh converter output; native automationSource, recipeId/origin and englishName live in its flags. */
export type ComposeBase = ComposeHints & {
  readonly rulesEdition: RulesEdition;
  readonly library: LibraryKind;
} & (
  | { readonly documentName: "Item"; readonly entityType: "spell"; readonly document: Dnd5eSpellDocumentData }
  | { readonly documentName: "Item"; readonly entityType: Exclude<EntityType, "spell" | "monster" | "action" | "condition" | "table">; readonly document: Dnd5eGenericItemDocumentData }
  | { readonly documentName: "Actor"; readonly entityType: "monster"; readonly document: Dnd5eNpcDocumentData }
  | { readonly documentName: "RollTable"; readonly entityType: "table"; readonly document: Dnd5eRollTableDocumentData }
  | { readonly documentName: "JournalEntry"; readonly entityType: "action" | "condition"; readonly document: Dnd5eJournalDocumentData }
);

/** A visible member already identified by the caller; document is plain loaded data, not a live Document. */
export interface ComposeMember {
  readonly uuid: string;
  readonly role: ComposeMemberRole;
  /** An own world copy outside the effective projection: report existence, keep the fresh base art. */
  readonly existingCopyOnly?: true;
  readonly rulesEdition: RulesEdition;
  readonly document: SrdSpellLike | null;
  readonly packId?: string | null;
  readonly packLabel?: string | null;
}

/** Stamp the probe with the edition it queried, not the edition the caller hopes to import. */
export type EditionAutomationProbe = ExternalAutomationProbeSummary & { rulesEdition: RulesEdition };
export interface ComposePreferences {
  readonly localMechanicsReuseMode: LocalMechanicsReuseMode;
  /** Effective intent for this target and import, after any preview override. */
  readonly preferExternalAutomation?: boolean;
  readonly externalAutomation?: "excluded" | EditionAutomationProbe | null;
  readonly nameMode?: SpellDisplayNameMode;
  /** Already applied by the base converter; composition does not re-render the description. */
  readonly descriptionLanguage?: SpellDescriptionLanguage;
}

export interface DimensionSource<S extends string> {
  source: S;
  uuid?: string;
  packId?: string;
  packLabel?: string;
  recipeId?: string;
  recipeOrigin?: RecipeOrigin;
}
export interface MemberRejection {
  uuid: string;
  reason: string;
  /** Only actual safety-gate failures belong in the legacy hot-pack rejection chip. */
  gate?: "hot-pack-5.3";
}
export type DimensionProvenance<S extends string> = DimensionSource<S> & { rejected: MemberRejection[] };

export interface CompositionProvenance {
  text: DimensionProvenance<"base"> & { englishName: string | null };
  /** The mechanism actually present in the returned document, even while handover is pending. */
  mechanics: DimensionProvenance<MechanicsSource> & { reusedAdvancement?: true };
  visual: DimensionProvenance<VisualSource> & {
    /** Actor art can be mixed. Unlisted embedded icons are unchanged from base. */
    assets?: {
      portrait: DimensionSource<VisualSource>;
      token: DimensionSource<VisualSource>;
      itemIcons: Record<string, DimensionSource<ComposeMemberRole>>;
    };
  };
  externalHandover: {
    status: "pending" | "available" | "unavailable" | "edition-mismatch" | "edition-unknown" | "not-applicable" | "applied" | "legacy-source";
    /** Current receipt on a scanned world document; never a preview candidate. */
    appliedSource?: string;
    probe: EditionAutomationProbe | null;
  };
  existingWorldUuid: string | null;
}

export interface ComposeInput<B extends ComposeBase = ComposeBase> {
  base: B;
  members: readonly ComposeMember[];
  preferences: ComposePreferences;
}
export interface ComposeResult<D extends ComposeBase["document"] = ComposeBase["document"]> {
  document: D;
  provenance: CompositionProvenance;
}

export type ComposeDocument = <B extends ComposeBase>(input: ComposeInput<B>) => ComposeResult<B["document"]>;
export type ProvenanceToAutomationSource = (provenance: CompositionProvenance) => SpellAutomationSource;
export type ProvenanceToDeliverySummary = (provenance: CompositionProvenance) => DeliverySummary;
