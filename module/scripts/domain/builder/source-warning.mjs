// @ts-check

import { formatCodedNotice } from "../conversion-notice.mjs";

/** @typedef {import('../../../../types/snapshot.d.ts').SourceWarning} SourceWarning */
/** @typedef {import('../../../../types/snapshot.d.ts').SourceWarningCode} SourceWarningCode */

/** i18n key prefix for localized snapshot source warning templates (`NEPTUNIUM.SourceWarning.<code>`). */
export const SOURCE_WARNING_I18N_PREFIX = "NEPTUNIUM.SourceWarning.";

/**
 * English templates for the warnings a snapshot build reports about source files it skipped. `{path}` is the
 * file inside the source folder; `{error}` is the parser or validator message, which stays untranslated.
 */
export const SOURCE_WARNING_TEMPLATES = Object.freeze(/** @satisfies {Record<SourceWarningCode, string>} */ ({
  "brew-fragment-malformed": "Skipped malformed brew fragment \"{path}\": {error}",
  "ours-brew-malformed": "Skipped malformed ours/brew file \"{path}\": {error}",
  "side-data-malformed": "Skipped malformed Chinese sideData file \"{path}\": {error}",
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
