// @ts-check

import { formatCodedNotice } from "../conversion-notice.mjs";

/** @typedef {import('../../../../types/snapshot.d.ts').SourceWarning} SourceWarning */
/** @typedef {import('../../../../types/snapshot.d.ts').SourceWarningCode} SourceWarningCode */

/** i18n key prefix for localized snapshot source warning templates (`NEPTUNIUM.SourceWarning.<code>`). */
export const SOURCE_WARNING_I18N_PREFIX = "NEPTUNIUM.SourceWarning.";

/**
 * English templates for the warnings a snapshot build reports about source files it skipped.
 */
export const SOURCE_WARNING_TEMPLATES = Object.freeze(/** @satisfies {Record<SourceWarningCode, string>} */ ({
  "corpus-file-malformed": "Skipped malformed 5etools-uni corpus file \"{path}\": {error}",
  "foundry-integration-malformed": "Skipped malformed Foundry integration file \"{path}\": {error}",
  "recipe-file-malformed": "Skipped malformed recipe file \"{path}\": {error}",
  "recipe-invalid": "Skipped invalid recipe in \"{path}\": {error}",
}));

/**
 * Build a source warning for a skipped file.
 * @param {SourceWarningCode} code
 * @param {string} path
 * @param {unknown} error
 * @returns {SourceWarning}
 */
export function sourceWarning(code, path, error) {
  return { code, params: { path, error: error instanceof Error ? error.message : String(error) } };
}

/**
 * Render a source warning through `NEPTUNIUM.SourceWarning.<code>`, falling back to the English template.
 * @param {{ code: string, params?: Readonly<Record<string, string | number>> }} warning
 * @param {(key: string) => string} [localize] Returns the key itself when no translation exists.
 * @returns {string}
 */
export function formatSourceWarning(warning, localize) {
  return formatCodedNotice(
    warning,
    { templates: SOURCE_WARNING_TEMPLATES, i18nPrefix: SOURCE_WARNING_I18N_PREFIX },
    localize,
  );
}
