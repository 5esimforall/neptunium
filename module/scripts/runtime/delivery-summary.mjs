// @ts-check

import { formatExternalSourceShortLabel } from "../domain/cpr-medkit.mjs";

/** @typedef {import('../../../types/correspondence.d.ts').DeliverySummary} DeliverySummary */
/** @typedef {import('../../../types/fiveetools.d.ts').PairingStatus} PairingStatus */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').ExternalAutomationProbeSummary} ExternalAutomationProbeSummary */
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

  if (
    (effectiveSource === "official-book" || effectiveSource === "srd-reuse" || effectiveSource === "installed-pack")
    && delivery?.mechanicsPackLabel
  ) {
    return tf("Delivery.BaseWithPack", { base, pack: delivery.mechanicsPackLabel });
  }

  if (effectiveSource === "recipe" && delivery?.recipeId) {
    return tf("Delivery.BaseWithRecipe", { base, recipeId: delivery.recipeId });
  }

  return base;
}

/**
 * Build the restrained two-line delivery & correspondence summary panel placed directly under objective pills.
 * @param {{
 *   el: (tag: string, text?: string | null, className?: string) => HTMLElement,
 *   t: (suffix: string) => string,
 *   tf: (suffix: string, data: Record<string, unknown>) => string,
 *   pairingLabel: (status: PairingStatus) => string,
 *   pairingStatus: PairingStatus,
 *   automationSource: SpellAutomationSource,
 *   delivery?: DeliverySummary | null,
 *   externalAutomation?: ExternalAutomationProbeSummary | null,
 *   preferExternalDefault?: boolean,
 *   isMonster?: boolean,
 *   openColdFishPreview?: ((uuid: string) => Promise<unknown>) | null,
 * }} params
 * @returns {HTMLElement}
 */
export function buildDeliverySummary({
  el,
  t,
  tf,
  pairingLabel,
  pairingStatus,
  automationSource,
  delivery = null,
  externalAutomation = null,
  preferExternalDefault = false,
  isMonster = false,
  openColdFishPreview = null,
}) {
  const box = el("aside", null, "np-delivery-summary");
  box.setAttribute("aria-label", t("Delivery.Label"));

  const effectiveExternal = externalAutomation ?? delivery?.externalAutomation ?? null;
  const baseLabel = formatDeliveryBaseLabel({ delivery, automationSource, t, tf });

  const mainRow = el("div", null, "np-delivery-main");
  if (!isMonster && effectiveExternal?.available && effectiveExternal.sources.length > 0) {
    const extLabels = effectiveExternal.sources.map(formatExternalSourceShortLabel).join(" / ");
    const preferredLabel = formatExternalSourceShortLabel(effectiveExternal.preferredSource) || extLabels;
    if (preferExternalDefault) {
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

  if (delivery?.visualSource && delivery.visualSource.kind !== "builtin") {
    const visKindLabel = t(`Delivery.Visual.${delivery.visualSource.kind}`);
    const visSourceLabel = delivery.visualSource.packLabel
      ? tf("Delivery.VisualWithPack", { label: visKindLabel, pack: delivery.visualSource.packLabel })
      : visKindLabel;
    metaRow.append(
      el("span", tf("Delivery.VisualPrefix", { source: visSourceLabel }), "np-delivery-item np-delivery-visual"),
    );
  }

  if (delivery?.hotPackRejectedReason) {
    const rejChip = el("span", t("Delivery.HotPackRejected"), "np-delivery-item np-delivery-rejected");
    rejChip.title = t(`Delivery.HotPackRejectedReason.${delivery.hotPackRejectedReason}`);
    metaRow.append(rejChip);
  }

  const isolated = effectiveExternal?.isolatedOtherEdition;
  if (!isMonster && !effectiveExternal?.available && isolated && isolated.sources.length > 0) {
    const isoSources = isolated.sources.map(formatExternalSourceShortLabel).join(" / ");
    metaRow.append(
      el(
        "span",
        tf("Delivery.IsolatedExternal", { edition: isolated.edition, sources: isoSources }),
        "np-delivery-item np-delivery-isolated",
      ),
    );
  }

  const coldMatch = delivery?.coldVaultMatch;
  if (coldMatch) {
    const coldWrap = el("span", null, "np-delivery-item np-delivery-cold");
    coldWrap.append(
      el("span", tf("Delivery.ColdVaultRef", { pack: coldMatch.packLabel || "Cold Fish" })),
    );
    if (typeof openColdFishPreview === "function" && coldMatch.uuid) {
      const previewBtn = /** @type {HTMLButtonElement} */ (
        el("button", t("Delivery.ColdVaultPreview"), "np-btn np-btn-inline np-delivery-cold-btn")
      );
      previewBtn.type = "button";
      previewBtn.title = coldMatch.uuid;
      previewBtn.onclick = () => {
        void openColdFishPreview(coldMatch.uuid);
      };
      coldWrap.append(previewBtn);
    }
    metaRow.append(coldWrap);
  }

  box.append(mainRow, metaRow);
  return box;
}
