// @ts-check

/** @typedef {import('../../../types/foundry-dnd5e.d.ts').ConversionNotice} ConversionNotice */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').ConversionNoticeCode} ConversionNoticeCode */
/** @typedef {import('../../../types/foundry-dnd5e.d.ts').ConversionNoticeParams} ConversionNoticeParams */

/** i18n key prefix for localized conversion notice templates (`NEPTUNIUM.ConversionNotice.<code>`). */
export const CONVERSION_NOTICE_I18N_PREFIX = "NEPTUNIUM.ConversionNotice.";

/**
 * English templates for every conversion notice code. `{name}` placeholders are filled from `notice.params`.
 * Runtime UIs prefer the localized template; offline tools and missing translations use these.
 */
export const CONVERSION_NOTICE_TEMPLATES = Object.freeze(/** @satisfies {Record<ConversionNoticeCode, string>} */ ({
  "spell-level-missing": "No source level. Foundry may apply its document default; no cantrip scaling or slot cost was inferred.",
  "spell-school-missing": "No source school; left blank.",
  "spell-casting-time-missing": "Missing casting time; defaulted to special.",
  "spell-casting-time-unit-unknown": "Unrecognized casting time unit \"{unit}\"; defaulted to special.",
  "spell-range-missing": "Missing spell range; defaulted to special.",
  "spell-range-distance-unknown": "Unrecognized range distance type \"{distance}\"; mapped to special (\"{label}\").",
  "spell-range-type-unknown": "Unrecognized spell range type \"{type}\"; defaulted to special.",
  "spell-duration-missing": "Missing spell duration; defaulted to special.",
  "spell-duration-unit-unknown": "Unrecognized timed duration unit \"{unit}\"; defaulted to special.",
  "spell-duration-type-unknown": "Unrecognized duration type \"{type}\"; defaulted to special.",
  "epic-level-clamped": "Spell level {level} exceeds the dnd5e 5.3 maximum (9); clamped to 9.",
  "spell-school-unknown": "Unrecognized spell school code \"{school}\"; left blank.",
  "monster-feature-english-missing": "Entry \"{name}\" is missing an English counterpart; skipped prose rule extraction.",
  "monster-cr-invalid": "Invalid numeric challenge rating \"{cr}\"; defaulted to null.",
  "monster-cr-missing": "Monster is missing a numeric challenge rating; defaulted CR to null (PB 2).",
  "monster-cr-unstated": "Unstated challenge rating \"{cr}\"; defaulted CR to null (PB 2).",
  "monster-cr-unknown": "Unrecognized challenge rating \"{cr}\"; defaulted CR to null (PB 2).",
  "monster-ability-invalid": "Ability \"{ability}\" has invalid value \"{value}\"; defaulted to 10.",
  "monster-ac-missing": "Monster is missing numeric AC; defaulted AC to 10.",
  "monster-hp-special": "Monster HP uses special value \"{value}\"; defaulted HP max to 10.",
  "monster-hp-missing": "Monster is missing numeric average HP; defaulted HP max to 10.",
  "monster-size-normalized": "Invalid actor traits.size \"{size}\"; normalized to \"{normalized}\".",
  "recipe-invalid": "Ignored invalid {origin} recipe for \"{name}\": {issues}",
  "cast-activity-feature-downgraded": "Downgraded \"cast\" activity \"{activity}\" on class/subclass feature to \"utility\" (dnd5e 5.3.3 level-up safety, Rule 11).",
  "cast-activity-unresolved-downgraded": "Downgraded unresolved \"cast\" activity \"{activity}\" to \"utility\" (no resolved spell UUID).",
  "side-data-effect-unresolved": "Unresolved sideData effect foundryId \"{foundryId}\" in activity \"{activity}\".",
  "effect-change-mode-unknown": "Unrecognized ActiveEffect change mode \"{mode}\" on \"{effect}\"; defaulted to ADD (2).",
  "effect-sense-key-migrated": "Migrated legacy sense key \"{key}\" to \"{normalized}\".",
  "advancement-virtual-uuid-dropped": "Dropped virtual UUID \"{uuid}\" from advancement configuration.",
  "advancement-pseudo-uuid-dropped": "Dropped unresolved pseudo-UUID \"{uuid}\" from advancement configuration.",
  "scale-value-identifier-assigned": "ScaleValue \"{title}\" lacked an ASCII identifier; assigned \"{identifier}\" (Rule 53).",
  "size-advancement-token-dropped": "Dropped invalid Size advancement token \"{token}\" (Rule 50).",
  "formula-srd5e-rewritten": "Rewrote Plutonium-private \"@srd5e.*\" variable to native dnd5e path in {context}.",
  "formula-spelldc-rewritten": "Rewrote legacy \"@attributes.spelldc\" to \"@attributes.spell.dc\" in {context}.",
  "formula-double-level-rewritten": "Rewrote double-counting \"@details.level + @attributes.spell.level\" to \"{replacement}\" in {context}.",
  "formula-ability-save-rewritten": "Rewrote \"@abilities.<abl>.save\" object path to \".save.value\" in {context}.",
  "formula-function-dice-wrapped": "Wrapped bare function dice expression in parentheses in {context}.",
  "formula-item-level-replaced": "Replaced \"@item.level\" on non-spell item with \"{replacement}\" in {context}.",
  "formula-conditional-unsupported": "Formula \"{formula}\" uses unsupported Foundry conditional function (if/gte/lte/gt/lt/eq/ne) in {context}.",
  "consumption-pact-slot-rewritten": "Rewrote invalid spellSlots \"pact\" consumption to attribute \"spells.pact.value\".",
  "consumption-spell-slot-normalized": "Invalid spellSlots target \"{target}\"; normalized to \"{slot}\".",
  "consumption-cross-activity-cleared": "Cleared cross-activity target \"{target}\" on activityUses consumption (dnd5e 5.3.3 only deducts own uses).",
  "consumption-target-merged": "Merged duplicate consumption target ({type}:{target}) on activity \"{activity}\".",
  "attack-other-activity-reset": "Invalid otherActivityId \"{otherActivityId}\" on attack \"{attack}\"; reset to \"none\".",
  "icon-path-invalid": "Invalid or non-existent icon path \"{path}\" in {context}; fell back to \"{fallback}\".",
  "damage-types-dropped": "Dropped invalid damage type(s) {types} in {context}.",
  "healing-types-dropped": "Dropped invalid healing type(s) {types} in {context}.",
  "damage-formula-cleared": "Cleared non-dice formula \"{formula}\" with invalid damage types in {context}.",
}));

/**
 * Build a conversion notice with a stable code and display parameters.
 * @param {ConversionNoticeCode} code
 * @param {ConversionNoticeParams} [params]
 * @returns {ConversionNotice}
 */
export function conversionNotice(code, params = {}) {
  return { code, params };
}

/**
 * Fill `{name}` placeholders from `params`, leaving unknown placeholders intact.
 * @param {string} template
 * @param {ConversionNoticeParams} params
 * @returns {string}
 */
function interpolate(template, params) {
  return template.replace(/\{(\w+)\}/g, (match, name) => (
    Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : match
  ));
}

/**
 * Render a coded notice for display: the localized `<i18nPrefix><code>` template when the localizer knows it,
 * otherwise the English template from `templates`; codes without any template render as the raw code.
 * Conversion notices and snapshot source warnings share this rendering.
 * @param {{ code: string, params?: ConversionNoticeParams }} notice
 * @param {{ templates: Readonly<Record<string, string>>, i18nPrefix: string }} catalog
 * @param {(key: string) => string} [localize] Returns the key itself when no translation exists.
 * @returns {string}
 */
export function formatCodedNotice(notice, catalog, localize) {
  const code = typeof notice?.code === "string" ? notice.code : "";
  const params = notice?.params && typeof notice.params === "object" ? notice.params : {};
  const key = `${catalog.i18nPrefix}${code}`;
  const localized = typeof localize === "function" ? localize(key) : key;
  const template = typeof localized === "string" && localized && localized !== key
    ? localized
    : (Object.prototype.hasOwnProperty.call(catalog.templates, code) ? catalog.templates[code] : null);
  if (template !== null) return interpolate(template, params);
  const paramText = Object.keys(params).length > 0 ? ` ${JSON.stringify(params)}` : "";
  return `${code || "unknown"}${paramText}`;
}

/**
 * Render a conversion notice for display through `NEPTUNIUM.ConversionNotice.<code>`, falling back to the
 * English template and then to the raw code.
 * @param {{ code: string, params?: ConversionNoticeParams }} notice
 * @param {(key: string) => string} [localize] Returns the key itself when no translation exists.
 * @returns {string}
 */
export function formatConversionNotice(notice, localize) {
  return formatCodedNotice(
    notice,
    { templates: CONVERSION_NOTICE_TEMPLATES, i18nPrefix: CONVERSION_NOTICE_I18N_PREFIX },
    localize,
  );
}

/**
 * Count notices by code for offline audit and corpus summaries (sorted by code).
 * @param {Iterable<{ code: string }>} notices
 * @returns {Record<string, number>}
 */
export function countConversionNoticeCodes(notices) {
  /** @type {Map<string, number>} */
  const counts = new Map();
  for (const notice of notices) {
    counts.set(notice.code, (counts.get(notice.code) ?? 0) + 1);
  }
  return Object.fromEntries([...counts.entries()].sort((a, b) => a[0].localeCompare(b[0], "en")));
}
