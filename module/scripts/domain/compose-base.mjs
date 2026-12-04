// @ts-check

import { sanitizeIconPath } from "./dnd5e/dnd5e-rules.mjs";
import { isNonSpecificReuseIcon } from "./srd-reuse.mjs";

/**
 * Pass only the converter's effective exclusions and the credit for its actual, sanitized icon
 * to composition. A discarded path or a recipe contributing mechanics alone cannot claim art.
 * @param {Partial<import('../../../types/recipes.d.ts').ResolvedAutomationResult>} automation
 * @param {string} img
 * @param {string | undefined} defaultImg
 * @returns {import('../../../types/compose.d.ts').ComposeHints}
 */
export function converterComposeHints(automation, img, defaultImg) {
  const sideIcon = sanitizeIconPath(automation.sideDataImg, "");
  const explicitIcon = sideIcon === img && !isNonSpecificReuseIcon(sideIcon)
    ? automation.iconRecipe ?? true
    : Boolean(defaultImg && sanitizeIconPath(defaultImg, "") === img);
  const sd = automation.sideData;
  return {
    overrideSrd: automation.overrideSrd,
    explicitIcon,
    reuseExclusions: {
      ignoreSrdActivities: sd?.ignoreSrdActivities === true,
      ignoreSrdEffects: sd?.ignoreSrdEffects === true,
      ignoreSrdAdvancement: sd?.ignoreSrdAdvancement === true,
    },
  };
}
