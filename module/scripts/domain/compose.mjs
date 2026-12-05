// @ts-check

import { applyAttackOtherActivityPolicy } from "./dnd5e/dnd5e-rules.mjs";
import { automationSourceForRole, isPackReuseAutomationSource, validateHotPackMechanismCandidate } from "./source-tier.mjs";
import {
  applyItemMechanics, computeReuseDocumentHash,
  getMonsterReuseArt, isGenericSystemSvgIcon, shouldAdoptReuseIcon,
} from "./srd-reuse.mjs";

/** @typedef {import('../../../types/compose.d.ts').ComposeBase} ComposeBase */
/** @typedef {import('../../../types/compose.d.ts').ComposeMember} ComposeMember */
/** @typedef {import('../../../types/compose.d.ts').ComposePreferences} ComposePreferences */
/** @typedef {import('../../../types/compose.d.ts').CompositionProvenance} CompositionProvenance */
/** @typedef {import('../../../types/compose.d.ts').MemberRejection} MemberRejection */
/** @typedef {Omit<CompositionProvenance["mechanics"], "rejected">} MechanicsCredit */
/** @typedef {Omit<CompositionProvenance["visual"], "rejected" | "assets">} VisualCredit */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').Dnd5eActivity} Dnd5eActivity */
/** @typedef {ComposeMember & { document: NonNullable<ComposeMember["document"]> }} LoadedMember */

/** @satisfies {Record<ComposeMember["role"], number>} */
const rank = { "official-book": 0, "official-srd": 1, "publisher-pack": 2, "community-pack": 3, world: 4 };

/** @param {ComposeMember} a @param {ComposeMember} b */
export function compareComposeMembers(a, b) {
  return rank[a.role] - rank[b.role] || (a.uuid < b.uuid ? -1 : a.uuid > b.uuid ? 1 : 0);
}

/** @param {ComposeBase["rulesEdition"]} base @param {ComposeMember["rulesEdition"]} candidate */
function editionRejection(base, candidate) {
  if ((base !== "2014" && base !== "2024") || (candidate !== "2014" && candidate !== "2024")) return "edition-unknown";
  return candidate !== base ? "edition-mismatch" : null;
}

/** @param {ComposeBase} base @param {readonly ComposeMember[]} members */
function eligibleMembers(base, members) {
  /** @type {LoadedMember[]} */
  const loaded = [];
  /** @type {MemberRejection[]} */
  const rejected = [];
  let existingWorldUuid = null;
  // A group's enumeration order (including pack registration order) is not a preference.
  const ordered = [...members].sort(compareComposeMembers);
  for (const member of ordered) {
    const reason = editionRejection(base.rulesEdition, member.rulesEdition);
    if (member.role === "world") {
      // A provenance-identified copy exists even if it lacks an edition stamp.
      if (member.existingCopyOnly || !reason) existingWorldUuid ??= member.uuid;
      if (member.existingCopyOnly) continue;
    }
    if (reason || !member.document) {
      rejected.push({ uuid: member.uuid, reason: reason ?? "missing-document" });
    } else {
      // toObject() payloads need not carry a uuid; the visible member is the identity authority.
      loaded.push({
        ...member, packId: member.packId?.trim(), packLabel: member.packLabel?.trim(),
        document: { ...member.document, uuid: member.uuid },
      });
    }
  }
  return { loaded, rejected, existingWorldUuid };
}

/** @param {ComposeMember} member */
function memberLocation({ uuid, packId, packLabel }) {
  return { uuid, ...(packId && { packId }), ...(packLabel && { packLabel }) };
}

/** @param {Exclude<ComposeMember["role"], "world">} role */
function packAutomationSource(role) {
  return automationSourceForRole(role === "publisher-pack" || role === "community-pack" ? "hot-pack" : role);
}

/** @param {ComposeBase} base @returns {MechanicsCredit} */
function nativeMechanics(base) {
  const { automationSource: source, recipeId, recipeOrigin } = base.document.flags.neptunium;
  if (isPackReuseAutomationSource(source)) throw new TypeError("Composition requires fresh converter output, not reused mechanics.");
  return source === "recipe"
    ? { source, ...(recipeId && { recipeId }), ...(recipeOrigin && { recipeOrigin }) }
    : { source };
}

/**
 * Select one actually applicable mechanism; a successful hot-pack gate alone does not mean
 * the Item accepted any activities, advancements or effects.
 * @param {ComposeBase} base
 * @param {LoadedMember[]} members
 * @param {ComposePreferences} preferences
 * @param {MemberRejection[]} rejected
 */
function selectMechanics(base, members, preferences, rejected) {
  let source = nativeMechanics(base);
  /** @type {ComposeBase["document"] | null} */
  let winner = null;
  for (const member of members) {
    const { role, uuid } = member;
    const hot = role === "publisher-pack" || role === "community-pack";
    if (base.documentName !== "Item" || role === "world") {
      rejected.push({ uuid, reason: base.documentName !== "Item" ? "base-mechanics-only" : "world-visual-only" });
      continue;
    }
    const policy = base.overrideSrd ? "override-srd"
      : preferences.localMechanicsReuseMode === "off" ? "reuse-off"
      : hot && preferences.localMechanicsReuseMode === "official-only" ? "official-only"
      : winner ? "lower-priority" : null;
    if (policy) {
      rejected.push({ uuid, reason: policy });
      continue;
    }
    if (hot) {
      const check = validateHotPackMechanismCandidate({
        candidateDoc: { ...member.document }, convertedDoc: { system: base.document.system },
        entityType: base.entityType,
      });
      if (!check.eligible) {
        rejected.push({ uuid, reason: check.reason ?? "empty-mechanics", gate: "hot-pack-5.3" });
        continue;
      }
    }
    const applied = applyItemMechanics(base.document, member.document, base.reuseExclusions, preferences.nameMode);
    if (!applied.reusedActivities && !applied.reusedAdvancement && !applied.reusedEffects) {
      rejected.push({ uuid, reason: "no-reusable-mechanics" });
      continue;
    }
    if (applied.reusedActivities) {
      applyAttackOtherActivityPolicy(/** @type {Record<string, Dnd5eActivity>} */ (applied.document.system.activities));
    }
    winner = applied.document;
    source = { source: role, ...memberLocation(member), ...(applied.reusedAdvancement && { reusedAdvancement: true }) };
  }
  return { document: winner ?? structuredClone(base.document), mechanics: { ...source, rejected } };
}

/** @param {ComposeBase} base @returns {VisualCredit} */
function baseArt(base) {
  const explicit = base.explicitIcon;
  if (!explicit || !("img" in base.document)) return { source: "base" };
  if (typeof explicit !== "object") return { source: "explicit" };
  return { source: "recipe", recipeId: explicit.recipeId, ...(explicit.recipeOrigin && { recipeOrigin: explicit.recipeOrigin }) };
}

/**
 * The portrait, a real token and each matched embedded icon each get first choice in rank order.
 * Only if *no* real token wins may the selected portrait fill a placeholder token.
 * @param {import('../../../types/foundry-dnd5e.d.ts').Dnd5eNpcDocumentData} doc Owned output clone.
 * @param {VisualCredit} baseCredit
 * @param {LoadedMember[]} members
 * @param {MemberRejection[]} rejected
 */
function applyActorArt(doc, baseCredit, members, rejected) {
  /** @type {NonNullable<CompositionProvenance["visual"]["assets"]>} */
  const assets = { portrait: baseCredit, token: doc.prototypeToken.texture.src === doc.img ? baseCredit : { source: "base" }, itemIcons: {} };
  const explicit = baseCredit.source !== "base";
  let portraitAsToken = null;
  let firstDonor = null;
  for (const member of members) {
    const art = getMonsterReuseArt(doc, member.document);
    const credit = { source: member.role, ...memberLocation(member) };
    let adopted = false;
    if (!explicit && art.portrait && !assets.portrait.uuid) {
      doc.img = art.portrait;
      assets.portrait = credit;
      portraitAsToken = art.portraitAsToken;
      adopted = true;
    }
    if (!explicit && art.token && !assets.token.uuid) {
      doc.prototypeToken.texture.src = art.token;
      assets.token = credit;
      adopted = true;
    }
    for (const { index, img } of art.itemIcons) {
      const item = doc.items[index];
      if (Object.hasOwn(assets.itemIcons, item._id)) continue;
      item.img = img;
      assets.itemIcons[item._id] = credit;
      adopted = true;
    }
    if (adopted) {
      firstDonor ??= credit;
    } else {
      const reason = explicit && (art.portrait || art.token) && !art.itemIcons.length ? "explicit-icon"
        : art.portrait || art.token || art.itemIcons.length ? "lower-priority" : "no-reusable-art";
      rejected.push({ uuid: member.uuid, reason });
    }
  }
  if (!assets.token.uuid && portraitAsToken) {
    doc.prototypeToken.texture.src = portraitAsToken;
    assets.token = assets.portrait;
  }
  const primary = assets.portrait.source !== "base" ? assets.portrait
    : assets.token.source !== "base" ? assets.token : firstDonor ?? baseCredit;
  return { visual: { ...primary, rejected, assets }, reused: firstDonor !== null };
}

/**
 * @param {ComposeBase["document"]} doc Owned output clone.
 * @param {VisualCredit} baseCredit
 * @param {LoadedMember[]} members
 * @param {MemberRejection[]} rejected
 */
function applyVisuals(doc, baseCredit, members, rejected) {
  if ("prototypeToken" in doc) return applyActorArt(doc, baseCredit, members, rejected);
  let source = baseCredit;
  // A system category SVG may fill a placeholder, but not ahead of a specific illustration.
  // Stable sorting retains role/UUID ordering among assets of the same specificity.
  const byArt = [...members].sort((a, b) =>
    Number(isGenericSystemSvgIcon(a.document.img)) - Number(isGenericSystemSvgIcon(b.document.img)));
  for (const member of byArt) {
    const { img } = member.document;
    if (!("img" in doc) || typeof img !== "string" || !shouldAdoptReuseIcon(img, doc.img)) {
      rejected.push({ uuid: member.uuid, reason: "no-reusable-art" });
    } else if (source.source !== "base") {
      rejected.push({ uuid: member.uuid, reason: source.uuid ? "lower-priority" : "explicit-icon" });
    } else {
      doc.img = img.trim();
      source = { source: member.role, ...memberLocation(member) };
    }
  }
  return { visual: { ...source, rejected }, reused: Boolean(source.uuid) };
}

/** @param {ComposeBase} base @param {ComposePreferences} prefs @returns {CompositionProvenance["externalHandover"]} */
function externalHandover(base, prefs) {
  if (base.documentName !== "Item" || prefs.externalAutomation === "excluded") return { status: "not-applicable", probe: null };
  const probe = structuredClone(prefs.externalAutomation ?? null);
  if (!probe) return { status: "unavailable", probe };
  const mismatch = editionRejection(base.rulesEdition, probe.rulesEdition);
  if (mismatch) return { status: mismatch, probe };
  const available = probe.available && probe.sources.length > 0;
  return { status: available ? (prefs.preferExternalAutomation ? "pending" : "available") : "unavailable", probe };
}

/**
 * Compose plain native data from an already identified, visible group. No lookup, rendering,
 * document creation, or Medkit call occurs here. Rejections are per dimension, not global vetoes.
 * @type {import('../../../types/compose.d.ts').ComposeDocument}
 */
export const composeDocument = ({ base, members, preferences }) => {
  const { loaded, rejected, existingWorldUuid } = eligibleMembers(base, members);
  const { document, mechanics } = selectMechanics(base, loaded, preferences, [...rejected]);
  const { visual, reused } = applyVisuals(document, baseArt(base), loaded, [...rejected]);
  if ("img" in document && (mechanics.uuid || reused)) {
    document.flags.neptunium.conversionHash = computeReuseDocumentHash(document);
  }
  /** @type {CompositionProvenance} */
  const provenance = {
    text: { source: "base", englishName: base.document.flags.neptunium.englishName, rejected: [] },
    mechanics, visual, externalHandover: externalHandover(base, preferences), existingWorldUuid,
  };
  const flags = document.flags.neptunium;
  flags.automationSource = provenanceToAutomationSource(provenance);
  if (mechanics.source === "recipe") {
    if (mechanics.recipeId) flags.recipeId = mechanics.recipeId;
    if (mechanics.recipeOrigin) flags.recipeOrigin = mechanics.recipeOrigin;
  } else {
    delete flags.recipeId;
    delete flags.recipeOrigin;
  }
  if (mechanics.uuid) {
    flags.srdSourceUuid = mechanics.uuid;
    if (mechanics.packId) flags.sourcePackId = mechanics.packId;
    if (mechanics.packLabel) flags.sourcePackLabel = mechanics.packLabel;
  } else if ("prototypeToken" in document || "results" in document) {
    // The public Actor/Table flag credits one actual compendium art donor, never a world UUID.
    const donor = visualCredits(visual).find(credit => credit.uuid && credit.source !== "world");
    if (donor) flags.srdSourceUuid = donor.uuid;
  }
  return { document, provenance };
};

/** Project the local mechanism, not the deferred handover, to the public flag enum.
 * @type {import('../../../types/compose.d.ts').ProvenanceToAutomationSource} */
export const provenanceToAutomationSource = ({ mechanics: { source } }) => {
  switch (source) {
    case "official-book":
    case "official-srd":
    case "publisher-pack":
    case "community-pack":
      return packAutomationSource(source);
    default: return source;
  }
};

/** Distinct sources actually used, in portrait / token / embedded order for Actors.
 * @param {CompositionProvenance["visual"]} visual @returns {VisualCredit[]} */
function visualCredits({ rejected, assets, ...primary }) {
  if (!assets) return [primary];
  const credits = [assets.portrait, assets.token, ...Object.values(assets.itemIcons)];
  return [...new Map(credits.map(credit => [credit.uuid ?? credit.source, { ...credit }])).values()];
}

/** Project credited sources, not the candidate pool, into the browser summary.
 * @type {import('../../../types/compose.d.ts').ProvenanceToDeliverySummary} */
export const provenanceToDeliverySummary = provenance => {
  const { mechanics, externalHandover: { status, probe }, existingWorldUuid } = provenance;
  const external = probe && (status === "pending" || status === "available" || status === "unavailable")
    ? { available: probe.available, preferredSource: probe.preferredSource, sources: [...probe.sources] } : null;
  return {
    mechanicsSource: provenanceToAutomationSource(provenance),
    mechanicsPackId: mechanics.packId ?? null,
    mechanicsPackLabel: mechanics.packLabel ?? null,
    mechanicsUuid: mechanics.uuid ?? null,
    recipeId: mechanics.recipeId ?? null,
    recipeOrigin: mechanics.recipeOrigin ?? null,
    visualSources: visualCredits(provenance.visual),
    externalHandoverStatus: status,
    ...(provenance.externalHandover.appliedSource ? { appliedExternalSource: provenance.externalHandover.appliedSource } : {}),
    externalAutomation: external,
    existingWorldUuid,
    rejectedReason: mechanics.rejected.find(member => member.gate === "hot-pack-5.3")?.reason ?? null,
  };
};
