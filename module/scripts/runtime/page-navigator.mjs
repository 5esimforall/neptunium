// @ts-check

/** Full-width digits that a Chinese input method may type into the page field. */
const FULL_WIDTH_DIGITS = /[０-９]/g;

/**
 * Read a typed page number as a zero-based page. ASCII or full-width digits with an optional sign are accepted
 * and clamped to the existing pages (below 1 goes to the first page, beyond the last to the last); anything
 * else (empty, decimals, words) is rejected with `null`.
 * @param {unknown} raw
 * @param {number} pageCount
 * @returns {number | null}
 */
export function parsePageJump(raw, pageCount) {
  if (typeof raw !== "string" || !Number.isInteger(pageCount) || pageCount < 1) return null;
  const text = raw
    .trim()
    .replace(FULL_WIDTH_DIGITS, digit => String.fromCharCode(digit.charCodeAt(0) - 0xFF10 + 0x30))
    .replace(/^＋/, "+")
    .replace(/^[－−]/, "-");
  if (!/^[+-]?\d+$/.test(text)) return null;
  const pageNumber = Number(text);
  return Math.max(1, Math.min(pageCount, pageNumber)) - 1;
}

/**
 * Pagination control shared by the entity lists and the audit table: Previous, a page-number field showing
 * "page / total", and Next. The field is a spin button: typing a page and pressing Enter (or leaving the field)
 * jumps there, Up / Down step the page number by one, and Escape restores the current page; rejected input
 * restores the current page as well. The field is an ordinary tab stop after the list, so the list keeps its
 * single roving tab stop.
 * @param {{
 *   el: (tag: string, text?: string | null, cls?: string | null) => HTMLElement,
 *   t: (suffix: string) => string,
 *   tf: (suffix: string, data: Record<string, unknown>) => string,
 *   className?: string,
 *   onPageChange: (page: number) => void,
 * }} options
 */
export function createPageNavigator({ el, t, tf, className = "", onPageChange }) {
  let page = 0;
  let pageCount = 1;

  const element = el("nav", null, `np-pagination${className ? ` ${className}` : ""}`);
  element.setAttribute("aria-label", t("Pagination.Label"));
  const prevBtn = /** @type {HTMLButtonElement} */ (el("button", t("Pagination.Prev"), "np-btn np-btn-secondary np-page-prev"));
  prevBtn.type = "button";
  const nextBtn = /** @type {HTMLButtonElement} */ (el("button", t("Pagination.Next"), "np-btn np-btn-secondary np-page-next"));
  nextBtn.type = "button";
  const jump = el("span", null, "np-page-jump");
  const input = /** @type {HTMLInputElement} */ (el("input", null, "np-page-input"));
  input.type = "text";
  input.setAttribute("role", "spinbutton");
  input.setAttribute("inputmode", "numeric");
  input.setAttribute("autocomplete", "off");
  input.setAttribute("aria-valuemin", "1");
  const total = el("span", "/ 1", "np-page-total");
  total.setAttribute("aria-hidden", "true");
  jump.append(input, total);
  element.append(prevBtn, jump, nextBtn);

  /** Show the current page in the field, dropping whatever was typed. */
  const showCurrentPage = () => {
    input.value = String(page + 1);
  };

  /**
   * Go to `target` (zero-based, already within range) when it differs from the current page.
   * @param {number} target
   */
  const goTo = target => {
    if (target !== page) onPageChange(target);
    showCurrentPage();
  };

  /** Jump to the typed page, or restore the current page when the text is not a page number. */
  const commit = () => {
    const target = parsePageJump(input.value, pageCount);
    if (target === null) showCurrentPage();
    else goTo(target);
  };

  prevBtn.onclick = () => {
    if (page > 0) goTo(page - 1);
  };
  nextBtn.onclick = () => {
    if (page + 1 < pageCount) goTo(page + 1);
  };
  input.onchange = commit;
  /**
   * Enter commits, Up / Down step the page number, and Escape restores the current page when something was typed.
   * Handled keys stop here so Foundry's keybindings do not also act on them; keys confirming an input method
   * candidate are left to the input method.
   * @param {KeyboardEvent} event
   */
  input.onkeydown = event => {
    if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
    /** @type {(() => void) | null} */
    let action = null;
    if (event.key === "Enter") action = commit;
    else if (event.key === "ArrowUp") action = () => goTo(Math.min(pageCount - 1, page + 1));
    else if (event.key === "ArrowDown") action = () => goTo(Math.max(0, page - 1));
    else if (event.key === "Escape" && input.value !== String(page + 1)) action = showCurrentPage;
    if (!action) return;
    event.preventDefault();
    event.stopPropagation();
    action();
  };

  return {
    element,
    /**
     * Show `nextPage` of `nextPageCount` pages and enable the buttons that can still move.
     * @param {number} nextPage
     * @param {number} nextPageCount
     */
    update(nextPage, nextPageCount) {
      pageCount = Math.max(1, Math.floor(nextPageCount));
      page = Math.max(0, Math.min(Math.floor(nextPage), pageCount - 1));
      showCurrentPage();
      total.textContent = `/ ${pageCount}`;
      input.setAttribute("aria-label", tf("Pagination.PageInputLabel", { total: pageCount }));
      input.setAttribute("aria-valuemax", String(pageCount));
      input.setAttribute("aria-valuenow", String(page + 1));
      input.disabled = pageCount <= 1;
      prevBtn.disabled = page <= 0;
      nextBtn.disabled = page + 1 >= pageCount;
    },
  };
}
