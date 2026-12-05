// @ts-check

import { formatExternalSourceShortLabel } from "../domain/external-automation.mjs";

/** @typedef {import('../../../types/correspondence.d.ts').DeliverySummary} DeliverySummary */
/** @typedef {import('../../../types/fiveetools.d.ts').PairingStatus} PairingStatus */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').SpellAutomationSource} SpellAutomationSource */

/**
 * Format the human-readable base mechanics / structure label from `delivery` and `automationSource`.
 * @param {{
 *   delivery?: DeliverySummary | null,
 *   automationSource: SpellAutomationSource,
 *   t: (suffix: string) => string,
 *   tf: (suffix: string, data: Record<string, unknown>) => string,
 * }} params
 * @returns {string}
 */
export function formatDeliveryBaseLabel({ delivery, automationSource, t, tf }) {
  const effectiveSource = delivery?.mechanicsSource ?? automationSource;
  const base = t(`Automation.${effectiveSource}`);

  const pack = delivery?.mechanicsPackLabel || delivery?.mechanicsPackId || delivery?.mechanicsUuid;
  if (
    (effectiveSource === "official-book" || effectiveSource === "srd-reuse" || effectiveSource === "installed-pack")
    && pack
  ) {
    return tf("Delivery.BaseWithPack", { base, pack });
  }

  if (effectiveSource === "recipe" && delivery?.recipeId) {
    return tf("Delivery.BaseWithRecipe", { base, recipeId: delivery.recipeId });
  }

  return base;
}

/**
 * Render credited mechanics, artwork and deferred handover below the objective pills.
 * @param {{
 *   el: (tag: string, text?: string | null, className?: string) => HTMLElement,
 *   t: (suffix: string) => string,
 *   tf: (suffix: string, data: Record<string, unknown>) => string,
 *   pairingLabel: (status: PairingStatus) => string,
 *   pairingStatus: PairingStatus,
 *   missingSourceFields?: readonly string[],
 *   automationSource: SpellAutomationSource,
 *   delivery?: DeliverySummary | null,
 *   isMonster?: boolean,
 * }} params
 * @returns {HTMLElement}
 */
export function buildDeliverySummary({
  el,
  t,
  tf,
  pairingLabel,
  pairingStatus,
  missingSourceFields = [],
  automationSource,
  delivery = null,
  isMonster = false,
}) {
  const box = el("aside", null, "np-delivery-summary");
  box.setAttribute("aria-label", t("Delivery.Label"));

  const effectiveExternal = delivery?.externalAutomation;
  const baseLabel = formatDeliveryBaseLabel({ delivery, automationSource, t, tf });

  const mainRow = el("div", null, "np-delivery-main");
  if (delivery?.externalHandoverStatus === "applied") {
    mainRow.append(el("span", tf("WorldRefresh.AppliedBy", { source: formatExternalSourceShortLabel(delivery.appliedExternalSource) }), "np-delivery-primary"));
  } else if (delivery?.externalHandoverStatus === "legacy-source") {
    mainRow.append(el("span", t("WorldRefresh.LegacySource"), "np-delivery-primary"));
  } else if (!isMonster && effectiveExternal?.available && effectiveExternal.sources.length > 0) {
    const extLabels = effectiveExternal.sources.map(formatExternalSourceShortLabel).join(" / ");
    const preferredLabel = formatExternalSourceShortLabel(effectiveExternal.preferredSource) || extLabels;
    if (delivery?.externalHandoverStatus === "pending") {
      mainRow.append(
        el(
          "span",
          tf("Delivery.HandoverPrimary", { source: preferredLabel, base: baseLabel }),
          "np-delivery-primary np-delivery-external-handover",
        ),
      );
    } else {
      mainRow.append(
        el("span", tf("Delivery.MechanicsBase", { base: baseLabel }), "np-delivery-primary"),
        el("span", tf("Delivery.ExternalAvailable", { sources: extLabels }), "np-delivery-chip np-delivery-external-optin"),
      );
    }
  } else if (isMonster) {
    mainRow.append(el("span", tf("Delivery.MonsterBase", { base: baseLabel }), "np-delivery-primary"));
  } else {
    mainRow.append(el("span", tf("Delivery.MechanicsBase", { base: baseLabel }), "np-delivery-primary"));
  }

  if (delivery?.existingWorldUuid) {
    const worldChip = el("span", t("Delivery.InWorld"), "np-delivery-chip np-delivery-world");
    worldChip.title = delivery.existingWorldUuid;
    mainRow.append(worldChip);
  }

  const metaRow = el("div", null, "np-delivery-meta");
  metaRow.append(
    el("span", pairingLabel(pairingStatus), `np-delivery-item np-pairing-${pairingStatus}`),
  );

  if (missingSourceFields.length) {
    metaRow.append(el("span", tf("Delivery.SourceMissing", {
      fields: missingSourceFields.map(key => t(`SourceField.${key}`)).join(" / "),
    }), "np-delivery-item np-delivery-rejected"));
  }
  if (delivery?.rejectedReason) {
    const rejChip = el("span", t("Delivery.HotPackRejected"), "np-delivery-item np-delivery-rejected");
    rejChip.title = t(`Delivery.HotPackRejectedReason.${delivery.rejectedReason}`);
    metaRow.append(rejChip);
  }

  box.append(mainRow);
  if (delivery) {
    const labels = delivery.visualSources.map(credit => {
      if (credit.source === "base") return t("Delivery.VisualBase");
      if (credit.source === "world") return t("Delivery.VisualWorld");
      if (credit.source === "explicit") return t("Delivery.VisualExplicit");
      if (credit.source === "recipe") return tf("Delivery.BaseWithRecipe", { base: t("Automation.recipe"), recipeId: credit.recipeId });
      return credit.packLabel || credit.packId || credit.uuid;
    });
    const row = el("div", tf("Delivery.Artwork", { sources: [...new Set(labels)].join(" / ") }), "np-delivery-artwork");
    box.append(row);
  }
  box.append(metaRow);
  return box;
}
