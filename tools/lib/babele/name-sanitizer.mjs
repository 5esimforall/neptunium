// @ts-check

/** @typedef {import('../../../types/babele.d.ts').BabeleEntryPayload} BabeleEntryPayload */

const WS_CLASS = "[ \\t\\r\\n\\u00a0\\u3000]";
const TRIM_RE = new RegExp(`^${WS_CLASS}+|${WS_CLASS}+$`, "g");
const GLUED_RE = /^(.*[\u3400-\u9fff）])([A-Za-z][A-Za-z' ,-]*)$/s;
const SPACED_RE = /^(.*[\u3400-\u9fff）]) ([a-z][A-Za-z0-9' ,\-()/]*)$/s;
const GLUED_FULL_RE = /^(.*[\u3400-\u9fff）])([A-Za-z][A-Za-z0-9' ,\-()/]*)$/s;
const JOINER_RE = /[和与及或、的]$/;
const SHIELD_TAIL_RE = /护盾术(?:shield)?(?=$|[ ]*\+[0-9])/i;
const FOUNDRY_ID_RE = /^[A-Za-z0-9]{16}$/;

/**
 * Trim ASCII and full-width CJK whitespace from both ends.
 * @param {string} str
 * @returns {string}
 */
function trimWs(str) {
  return str.replace(TRIM_RE, "");
}

/**
 * Extract Foundry armor/item subtype (`system.type.value`, falling back to legacy `system.armor.type`).
 * @param {Record<string, unknown> | null | undefined} doc
 * @returns {string | null}
 */
export function resolveItemArmorKind(doc) {
  if (!doc || typeof doc !== "object") return null;
  const sys = /** @type {Record<string, unknown> | undefined} */ (doc.system);
  if (!sys || typeof sys !== "object") return null;
  const typeObj = /** @type {Record<string, unknown> | undefined} */ (sys.type);
  if (typeof typeObj?.value === "string") return typeObj.value;
  const armorObj = /** @type {Record<string, unknown> | undefined} */ (sys.armor);
  return typeof armorObj?.type === "string" ? armorObj.type : null;
}

/**
 * Clean mechanical translation artifacts imported from `512-zh-fix/scripts/name-fixes.mjs`:
 * 1. Strip glued trailing English suffixes (`光亮术light`, `法术卷轴：防护能量伤害protection from energy`)
 *    and duplicate lowercase parenthesized/slashed suffixes while preserving valid bilingual tails (`中文 English`)
 *    and capitalized proper nouns (`古代语Hurrock`) or joiner-linked phrases (`和Light`).
 * 2. Rewrite mistranslated shield armor names ending in `护盾术` to `盾牌` ONLY when `itemSubType === "shield"`.
 * @param {string} zh
 * @param {string} en
 * @param {string | null} [itemSubType]
 * @returns {string}
 */
export function fixTranslatedName(zh, en, itemSubType = null) {
  if (typeof zh !== "string" || typeof en !== "string") return zh;
  const enN = trimWs(en);
  if (!enN || zh === enN) return zh;

  let head = zh;
  let tail = "";
  if (zh.endsWith(` ${enN}`) && zh.length > enN.length + 1) {
    head = zh.slice(0, -(enN.length + 1));
    tail = ` ${enN}`;
  }

  const enL = enN.toLowerCase();
  let match = head.match(GLUED_RE);
  if (match && !JOINER_RE.test(match[1])) {
    const suf = trimWs(match[2]);
    const sufL = suf.toLowerCase();
    const before = enL.slice(0, enL.length - sufL.length);
    const whole = sufL === enL;
    const wordEnd = /^[a-z]/.test(suf) && enL.endsWith(sufL) && (before === "" || /[^a-z]$/.test(before));
    if (whole || wordEnd) {
      head = trimWs(match[1]);
    }
  } else if ((match = head.match(GLUED_FULL_RE)) && !JOINER_RE.test(match[1]) && trimWs(match[2]).toLowerCase() === enL) {
    head = trimWs(match[1]);
  } else if ((match = head.match(SPACED_RE)) && !JOINER_RE.test(match[1]) && trimWs(match[2]).toLowerCase() === enL) {
    head = trimWs(match[1]);
  }

  if (itemSubType === "shield" && SHIELD_TAIL_RE.test(head)) {
    head = head.replace(SHIELD_TAIL_RE, "盾牌");
  }

  return head + tail;
}

/**
 * Sanitize a Babele translation entry non-destructively (returns a shallow-cloned copy).
 * @param {BabeleEntryPayload} entry
 * @param {{ name?: string | null, itemSubType?: string | null, embeddedItems?: readonly { name: string, subType?: string | null }[] }} [sourceInfo]
 * @param {string} [entryKey]
 * @returns {BabeleEntryPayload}
 */
export function sanitizeBabeleEntry(entry, sourceInfo = {}, entryKey = "") {
  if (!entry || typeof entry !== "object") return entry;
  /** @type {BabeleEntryPayload} */
  const out = { ...entry };
  const topEnglishName = typeof sourceInfo?.name === "string" && sourceInfo.name.trim()
    ? sourceInfo.name.trim()
    : (typeof entryKey === "string" && entryKey.trim() && !FOUNDRY_ID_RE.test(entryKey.trim()) ? entryKey.trim() : "");
  const topKind = sourceInfo?.itemSubType ?? null;

  if (typeof out.name === "string" && topEnglishName) {
    out.name = fixTranslatedName(out.name, topEnglishName, topKind);
  }
  if (typeof out.tokenName === "string" && topEnglishName) {
    out.tokenName = fixTranslatedName(out.tokenName, topEnglishName, topKind);
  }

  if (out.items && typeof out.items === "object" && !Array.isArray(out.items)) {
    /** @type {Map<string, string | null>} */
    const embeddedKinds = new Map();
    for (const ei of sourceInfo?.embeddedItems ?? []) {
      if (ei?.name) {
        embeddedKinds.set(ei.name.trim().toLowerCase(), ei.subType ?? null);
      }
    }

    /** @type {Record<string, { name?: string, description?: string, [k: string]: unknown }>} */
    const nextItems = {};
    for (const [itemKey, itemVal] of Object.entries(out.items)) {
      if (!itemVal || typeof itemVal !== "object" || Array.isArray(itemVal)) {
        nextItems[itemKey] = itemVal;
        continue;
      }
      const clonedItem = { ...itemVal };
      if (typeof clonedItem.name === "string" && !FOUNDRY_ID_RE.test(itemKey.trim())) {
        const subType = embeddedKinds.get(itemKey.trim().toLowerCase()) ?? null;
        clonedItem.name = fixTranslatedName(clonedItem.name, itemKey, subType);
      }
      nextItems[itemKey] = clonedItem;
    }
    out.items = nextItems;
  }

  return out;
}
