// @ts-check

/** @typedef {import('../../../types/snapshot.d.ts').SpellIndexEntry} SpellIndexEntry */

/** @typedef {"srd" | "external" | "recipe" | "synth"} SpellReviewGroup */
/** @typedef {"pass" | "fail" | "skip"} SpellReviewVerdict */
/** @typedef {"curated" | "pending-first" | "fail-first"} SpellReviewOnlySortMode */
/** @typedef {"default" | SpellReviewOnlySortMode} SpellReviewSortMode */

/** @type {readonly SpellReviewOnlySortMode[]} */
export const SPELL_REVIEW_SORT_MODES = Object.freeze(["curated", "pending-first", "fail-first"]);

/** @type {ReadonlySet<string>} */
const SPELL_REVIEW_SORT_MODE_SET = new Set(SPELL_REVIEW_SORT_MODES);

/**
 * Type guard verifying whether `value` is a review-specific sort mode (`curated`, `pending-first`, `fail-first`).
 * @param {unknown} value
 * @returns {value is SpellReviewOnlySortMode}
 */
export function isSpellReviewSortMode(value) {
  return typeof value === "string" && SPELL_REVIEW_SORT_MODE_SET.has(value);
}

/**
 * @typedef {{
 *   verdict?: SpellReviewVerdict,
 *   note?: string,
 *   updatedAt?: string,
 * }} SpellReviewRecord
 */

/** @typedef {Record<string, SpellReviewRecord>} SpellReviewRecordMap */

/**
 * @typedef {{
 *   key: string,
 *   order: number,
 *   group: SpellReviewGroup,
 *   shortTag: string,
 *   hintZh: string,
 *   hintEn: string,
 * }} SpellReviewPreset
 */

/** @type {readonly SpellReviewPreset[]} */
export const CURATED_SPELL_REVIEW_LIST = Object.freeze([
  // Group A: Official SRD reuse (2014 & 2024)
  {
    key: "spell|phb|cure wounds",
    order: 0,
    group: "srd",
    shortTag: "SRD",
    hintZh: "2014 官方 SRD 复用：应显示「官方 SRD 复用」，无外部接管。",
    hintEn: "2014 official SRD reuse: native healing & scaling, no external takeover.",
  },
  {
    key: "spell|xphb|cure wounds",
    order: 1,
    group: "srd",
    shortTag: "SRD",
    hintZh: "2024 官方 SRD 复用：应复用 2024（XPHB）官方 SRD 动作与 2d8 基数。",
    hintEn: "2024 official SRD reuse: XPHB activities with 2d8 base healing.",
  },
  {
    key: "spell|phb|lightning bolt",
    order: 2,
    group: "srd",
    shortTag: "SRD",
    hintZh: "2014 官方 SRD 复用：线形范围模板、敏捷豁免与升环公式。",
    hintEn: "2014 official SRD reuse: line template, DEX save, and upcast scaling.",
  },
  {
    key: "spell|xphb|lightning bolt",
    order: 3,
    group: "srd",
    shortTag: "SRD",
    hintZh: "2024 官方 SRD 复用：应命中 2024（XPHB）官方 SRD 动作。",
    hintEn: "2024 official SRD reuse: matches 2024 (XPHB) official SRD activities.",
  },
  {
    key: "spell|xphb|mage armor",
    order: 4,
    group: "srd",
    shortTag: "SRD",
    hintZh: "2024 官方 SRD 复用：应复用 2024 SRD 动作与 AC 主动效果。",
    hintEn: "2024 official SRD reuse: reuses 2024 SRD utility & AC ActiveEffect.",
  },
  {
    key: "spell|xphb|ray of frost",
    order: 5,
    group: "srd",
    shortTag: "SRD",
    hintZh: "2024 官方 SRD 复用：戏法随角色等级自动升骰。",
    hintEn: "2024 official SRD reuse: cantrip scaling with character level.",
  },
  {
    key: "spell|xphb|starry wisp",
    order: 6,
    group: "srd",
    shortTag: "SRD",
    hintZh: "2024 独有 SRD 戏法：应命中 2024 官方 SRD 复用，无外部覆盖。",
    hintEn: "2024-exclusive SRD cantrip: reuses 2024 SRD without external override.",
  },
  {
    key: "spell|xphb|sorcerous burst",
    order: 7,
    group: "srd",
    shortTag: "SRD",
    hintZh: "2024 独有 SRD 戏法（爆发骰）：核对 SRD 复用动作与中文说明。",
    hintEn: "2024-exclusive SRD cantrip: verify SRD activity and description.",
  },

  // Group B: External automation handover (CPR / GPS / MISC), edition isolation, and Medkit switchback
  {
    key: "spell|phb|bless",
    order: 8,
    group: "external",
    shortTag: "CPR",
    hintZh: "CPR 2014 接管：导卡应移交 CPR（chris-premades），保留中文名/正文/出处。",
    hintEn: "CPR 2014 handover: applies CPR on actor import while preserving localized metadata.",
  },
  {
    key: "spell|xphb|bless",
    order: 9,
    group: "external",
    shortTag: "CPR",
    hintZh: "CPR 2024 接管：应匹配 2024 版 CPR 自动化，Medkit 状态完整。",
    hintEn: "CPR 2024 handover: matches 2024 CPR automation cleanly.",
  },
  {
    key: "spell|tce|summon fey",
    order: 10,
    group: "external",
    shortTag: "CPR",
    hintZh: "CPR 2014 召唤法术：应检测到 CPR 并随导卡完成自动化接管。",
    hintEn: "CPR 2014 summon spell: detects and applies CPR automation on import.",
  },
  {
    key: "spell|xphb|summon fey",
    order: 11,
    group: "external",
    shortTag: "CPR",
    hintZh: "CPR 2024 召唤法术：核对是否独立匹配 2024 版 CPR。",
    hintEn: "CPR 2024 summon spell: verify independent 2024 CPR match.",
  },
  {
    key: "spell|phb|shield",
    order: 12,
    group: "external",
    shortTag: "外",
    hintZh: "2014 外部自动化（CPR/MISC）：导入角色卡或世界物品时移交外部自动化。",
    hintEn: "2014 external automation (CPR/MISC): hands over on character or standalone import.",
  },
  {
    key: "spell|xphb|shield",
    order: 13,
    group: "external",
    shortTag: "隔离",
    hintZh: "规则代际隔离：2024 护盾术须隔离 2014-only CPR/MISC，干净回退 2024 SRD。",
    hintEn: "Edition isolation: 2024 Shield must isolate 2014-only CPR/MISC and reuse 2024 SRD.",
  },
  {
    key: "spell|phb|misty step",
    order: 14,
    group: "external",
    shortTag: "CPR",
    hintZh: "CPR 2014 接管：应探测到 CPR 并随导入移交。",
    hintEn: "CPR 2014 handover: detects CPR and hands over on import.",
  },
  {
    key: "spell|xphb|misty step",
    order: 15,
    group: "external",
    shortTag: "隔离",
    hintZh: "规则代际隔离：2024 迷踪步须隔离 2014-only CPR，干净回退 2024 SRD。",
    hintEn: "Edition isolation: 2024 Misty Step must isolate 2014-only CPR and reuse 2024 SRD.",
  },
  {
    key: "spell|scc|silvery barbs",
    order: 16,
    group: "external",
    shortTag: "GPS",
    hintZh: "GPS 2014 接管：应由 GPS（gambits-premades）接管反应，同时保留中文与出处。",
    hintEn: "GPS 2014 handover: applies GPS automation while preserving Chinese metadata.",
  },
  {
    key: "spell|phb|fireball",
    order: 17,
    group: "external",
    shortTag: "GPS",
    hintZh: "GPS 2014 接管：默认移交 GPS；勾选「保持 Neptunium」导入则保留原生 SRD。",
    hintEn: "GPS 2014 handover: uses GPS by default; \"Keep Neptunium\" preserves SRD.",
  },
  {
    key: "spell|xphb|fireball",
    order: 18,
    group: "external",
    shortTag: "隔离",
    hintZh: "规则代际隔离：2024 火球术须隔离 2014-only GPS，不误用旧版，回退 2024 SRD。",
    hintEn: "Edition isolation: 2024 Fireball must isolate 2014-only GPS and reuse 2024 SRD.",
  },
  {
    key: "spell|phb|counterspell",
    order: 19,
    group: "external",
    shortTag: "GPS",
    hintZh: "GPS 2014 接管：导卡应移交 GPS 法术反制反应自动化。",
    hintEn: "GPS 2014 handover: character import hands over to GPS Counterspell.",
  },
  {
    key: "spell|xphb|counterspell",
    order: 20,
    group: "external",
    shortTag: "隔离",
    hintZh: "规则代际隔离：2024 法术反制（改体质豁免）须隔离 2014-only GPS，回退 2024 SRD。",
    hintEn: "Edition isolation: 2024 Counterspell must isolate 2014-only GPS and reuse 2024 SRD.",
  },
  {
    key: "spell|tce|tasha's mind whip",
    order: 21,
    group: "external",
    shortTag: "MISC",
    hintZh: "MISC 2014 接管：应由 MISC（midi-item-showcase-community）接管并保留中文。",
    hintEn: "MISC 2014 handover: hands over to MISC while preserving localized text.",
  },
  {
    key: "spell|phb|hex",
    order: 22,
    group: "external",
    shortTag: "切回",
    hintZh: "CPR + 配方共存：默认走 CPR，物品 Medkit 内应可一键切回 Neptunium 规则配方。",
    hintEn: "CPR + Recipe coexistence: defaults to CPR; Medkit allows switching back to Neptunium.",
  },
  {
    key: "spell|phb|wrathful smite",
    order: 23,
    group: "external",
    shortTag: "切回",
    hintZh: "CPR + 配方共存：默认走 CPR，Medkit 内可切回 Neptunium（1d6 心灵 + 恐慌豁免）。",
    hintEn: "CPR + Recipe coexistence: defaults to CPR; Medkit can switch back to Neptunium recipe.",
  },
  {
    key: "spell|phb|hunger of hadar",
    order: 24,
    group: "external",
    shortTag: "切回",
    hintZh: "CPR + 配方共存：默认走 CPR，Medkit 内可切回 Neptunium 分段区域危害。",
    hintEn: "CPR + Recipe coexistence: defaults to CPR; Medkit can switch back to Neptunium recipe.",
  },

  // Group C1: Neptunium built-in recipes (no SRD & no external coverage)
  {
    key: "spell|xge|ceremony",
    order: 25,
    group: "recipe",
    shortTag: "配方",
    hintZh: "Neptunium 规则配方：应生成 6 个互斥仪式动作，Medkit 可亮黄灯升级。",
    hintEn: "Neptunium recipe: generates 6 exclusive ceremony activities and yellow Medkit status.",
  },
  {
    key: "spell|tce|tasha's otherworldly guise",
    order: 26,
    group: "recipe",
    shortTag: "配方",
    hintZh: "Neptunium 规则配方：应生成下层/上层位面双形态效果（免疫/飞行/+2 AC）。",
    hintEn: "Neptunium recipe: generates Lower/Upper Planes exclusive transformation modes.",
  },
  {
    key: "spell|phb|witch bolt",
    order: 27,
    group: "recipe",
    shortTag: "配方",
    hintZh: "Neptunium 2014 配方：首轮攻击 + 后续持续闪电动作（与 2024 版隔离）。",
    hintEn: "Neptunium 2014 recipe: initial cast attack + sustained lightning action.",
  },

  // Group C2: Neptunium pure structured synthesis
  {
    key: "spell|xphb|witch bolt",
    order: 28,
    group: "synth",
    shortTag: "合成",
    hintZh: "纯结构化合成（与 2014 配方隔离）：2024 版不误套 PHB 配方，由结构化合成生成。",
    hintEn: "Pure synthesis (recipe isolation): 2024 version must not match 2014 PHB recipe.",
  },
  {
    key: "spell|ftd|rime's binding ice",
    order: 29,
    group: "synth",
    shortTag: "合成",
    hintZh: "纯结构化合成：30 尺锥形模板 + 体质豁免半伤 + 减速冻结效果。",
    hintEn: "Pure synthesis: 30-ft cone + CON save half damage + movement restriction.",
  },
  {
    key: "spell|ftd|raulothim's psychic lance",
    order: 30,
    group: "synth",
    shortTag: "合成",
    hintZh: "纯结构化合成：智力豁免（半伤）+ 失能（incapacitated）状态效果。",
    hintEn: "Pure synthesis: INT save half damage + incapacitated effect.",
  },
  {
    key: "spell|xphb|fount of moonlight",
    order: 31,
    group: "synth",
    shortTag: "合成",
    hintZh: "纯结构化合成（2024）：核对攻击/豁免/光芒伤害与附带效果转换准确度。",
    hintEn: "Pure synthesis (2024): verify self aura / radiant rider / save fields.",
  },
  {
    key: "spell|xphb|jallarzi's storm of radiance",
    order: 32,
    group: "synth",
    shortTag: "合成",
    hintZh: "纯结构化合成（2024）：10 尺柱状模板 + 体质豁免 + 目盲/耳聋效果。",
    hintEn: "Pure synthesis (2024): 10-ft cylinder + CON save + blinded/deafened effects.",
  },
  {
    key: "spell|xphb|power word fortify",
    order: 33,
    group: "synth",
    shortTag: "合成",
    hintZh: "纯结构化合成（2024）：分配 120 临时生命值，核对治疗/辅助动作设置。",
    hintEn: "Pure synthesis (2024): distributes 120 temp HP; verify heal/utility setup.",
  },
]);

/** @type {ReadonlyMap<string, SpellReviewPreset>} */
const CURATED_PRESET_BY_KEY = new Map(CURATED_SPELL_REVIEW_LIST.map(item => [item.key, item]));

const VALID_VERDICTS = new Set(["pass", "fail", "skip"]);

/**
 * Look up a curated spell review preset by canonical key.
 * @param {string | null | undefined} key
 * @returns {SpellReviewPreset | null}
 */
export function getCuratedReviewPreset(key) {
  if (typeof key !== "string" || !key) return null;
  return CURATED_PRESET_BY_KEY.get(key) ?? null;
}

/**
 * Parse a persisted JSON string into a normalized map of spell review records.
 * @param {unknown} rawJson
 * @returns {SpellReviewRecordMap}
 */
export function parseSpellReviewRecords(rawJson) {
  if (typeof rawJson !== "string" || !rawJson.trim()) return {};
  try {
    const parsed = JSON.parse(rawJson);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    /** @type {SpellReviewRecordMap} */
    const out = {};
    for (const [key, rawVal] of Object.entries(parsed)) {
      if (!key || !rawVal || typeof rawVal !== "object" || Array.isArray(rawVal)) continue;
      const val = /** @type {Record<string, unknown>} */ (rawVal);
      /** @type {SpellReviewVerdict | undefined} */
      const verdict = typeof val.verdict === "string" && VALID_VERDICTS.has(val.verdict)
        ? /** @type {SpellReviewVerdict} */ (val.verdict)
        : undefined;
      const note = typeof val.note === "string" ? val.note.trim() : "";
      if (!verdict && !note) continue;
      /** @type {SpellReviewRecord} */
      const normalized = {};
      if (verdict) normalized.verdict = verdict;
      if (note) normalized.note = note;
      if (typeof val.updatedAt === "string" && val.updatedAt.trim()) {
        normalized.updatedAt = val.updatedAt.trim();
      }
      out[key] = normalized;
    }
    return out;
  } catch {
    return {};
  }
}

/**
 * Serialize normalized spell review records (dropping empty records) to JSON, or `""` when empty.
 * @param {Readonly<SpellReviewRecordMap>} records
 * @returns {string}
 */
export function serializeSpellReviewRecords(records) {
  /** @type {SpellReviewRecordMap} */
  const cleaned = {};
  for (const [key, rec] of Object.entries(records ?? {})) {
    if (!key || !rec) continue;
    const verdict = rec.verdict && VALID_VERDICTS.has(rec.verdict) ? rec.verdict : undefined;
    const note = typeof rec.note === "string" ? rec.note.trim() : "";
    if (!verdict && !note) continue;
    /** @type {SpellReviewRecord} */
    const next = {};
    if (verdict) next.verdict = verdict;
    if (note) next.note = note;
    if (typeof rec.updatedAt === "string" && rec.updatedAt.trim()) {
      next.updatedAt = rec.updatedAt.trim();
    }
    cleaned[key] = next;
  }
  return Object.keys(cleaned).length > 0 ? JSON.stringify(cleaned) : "";
}

/**
 * Count pass/fail/skip/pending stats across curated items plus any extra reviewed entries.
 * @param {Readonly<SpellReviewRecordMap>} records
 * @returns {{ pass: number, fail: number, skip: number, pending: number, total: number }}
 */
export function summarizeSpellReviewCounts(records) {
  let pass = 0;
  let fail = 0;
  let skip = 0;
  let pending = 0;
  /** @type {Set<string>} */
  const seen = new Set();

  for (const preset of CURATED_SPELL_REVIEW_LIST) {
    seen.add(preset.key);
    const v = records?.[preset.key]?.verdict;
    if (v === "pass") pass += 1;
    else if (v === "fail") fail += 1;
    else if (v === "skip") skip += 1;
    else pending += 1;
  }

  for (const [key, rec] of Object.entries(records ?? {})) {
    if (seen.has(key) || !rec) continue;
    if (rec.verdict === "pass") pass += 1;
    else if (rec.verdict === "fail") fail += 1;
    else if (rec.verdict === "skip") skip += 1;
    else if (rec.note?.trim()) pending += 1;
  }

  return {
    pass,
    fail,
    skip,
    pending,
    total: pass + fail + skip + pending,
  };
}

/**
 * Sort filtered spell index entries according to the active review sort mode.
 * @param {readonly SpellIndexEntry[]} entries
 * @param {Readonly<SpellReviewRecordMap>} records
 * @param {SpellReviewSortMode} sortMode
 * @returns {SpellIndexEntry[]}
 */
export function sortSpellEntriesForReview(entries, records, sortMode) {
  if (!sortMode || sortMode === "default") return [...entries];

  /** @type {Array<{ entry: SpellIndexEntry, order: number }>} */
  const curatedPending = [];
  /** @type {Array<{ entry: SpellIndexEntry, order: number }>} */
  const curatedFail = [];
  /** @type {Array<{ entry: SpellIndexEntry, order: number }>} */
  const curatedDone = [];
  /** @type {Array<{ entry: SpellIndexEntry, order: number }>} */
  const curatedAll = [];
  /** @type {SpellIndexEntry[]} */
  const customFail = [];
  /** @type {SpellIndexEntry[]} */
  const customOther = [];
  /** @type {SpellIndexEntry[]} */
  const rest = [];

  for (const entry of entries) {
    const preset = CURATED_PRESET_BY_KEY.get(entry.key);
    const rec = records?.[entry.key];
    const verdict = rec?.verdict;
    const hasCustomRecord = Boolean(verdict || rec?.note?.trim());

    if (preset) {
      curatedAll.push({ entry, order: preset.order });
      if (!verdict) curatedPending.push({ entry, order: preset.order });
      else if (verdict === "fail") curatedFail.push({ entry, order: preset.order });
      else curatedDone.push({ entry, order: preset.order });
    } else if (verdict === "fail") {
      customFail.push(entry);
    } else if (hasCustomRecord) {
      customOther.push(entry);
    } else {
      rest.push(entry);
    }
  }

  /** @param {{ order: number }} a @param {{ order: number }} b */
  const byOrder = (a, b) => a.order - b.order;

  if (sortMode === "curated") {
    curatedAll.sort(byOrder);
    return [
      ...curatedAll.map(item => item.entry),
      ...customFail,
      ...customOther,
      ...rest,
    ];
  }

  if (sortMode === "pending-first") {
    curatedPending.sort(byOrder);
    curatedFail.sort(byOrder);
    curatedDone.sort(byOrder);
    return [
      ...curatedPending.map(item => item.entry),
      ...curatedFail.map(item => item.entry),
      ...curatedDone.map(item => item.entry),
      ...customFail,
      ...customOther,
      ...rest,
    ];
  }

  // "fail-first"
  curatedFail.sort(byOrder);
  curatedPending.sort(byOrder);
  curatedDone.sort(byOrder);
  return [
    ...curatedFail.map(item => item.entry),
    ...customFail,
    ...curatedPending.map(item => item.entry),
    ...curatedDone.map(item => item.entry),
    ...customOther,
    ...rest,
  ];
}

/**
 * @param {unknown} value
 * @returns {string}
 */
function escapeMdCell(value) {
  return String(value ?? "")
    .replace(/\|/g, "\\|")
    .replace(/\r?\n+/g, " ")
    .trim();
}

/**
 * Fallback name extraction from canonical key when an entry isn't in the active snapshot index.
 * @param {string} key
 * @returns {{ source: string, name: string }}
 */
function fallbackNameFromKey(key) {
  const parts = key.split("|");
  return {
    source: (parts[1] ?? "").toUpperCase() || "-",
    name: parts[parts.length - 1] ?? key,
  };
}

/**
 * Format all curated & additionally reviewed spells into a concise Markdown checklist report.
 * @param {{
 *   entries: readonly SpellIndexEntry[],
 *   records: Readonly<SpellReviewRecordMap>,
 *   snapshotId?: string | null,
 *   lang?: string,
 * }} options
 * @returns {string}
 */
export function formatSpellReviewMarkdown({ entries, records, snapshotId = null, lang = "cn" }) {
  const isZh = lang === "cn" || lang.toLowerCase().startsWith("zh");
  const counts = summarizeSpellReviewCounts(records);
  const entryByKey = new Map(entries.map(entry => [entry.key, entry]));

  const groupNames = isZh
    ? { srd: "SRD", external: "外部(CPR/GPS/MISC)", recipe: "内置配方", synth: "结构化合成", custom: "附加审核" }
    : { srd: "SRD", external: "External", recipe: "Recipe", synth: "Synthesis", custom: "Custom" };
  const verdictNames = isZh
    ? { pass: "通过", fail: "异常", skip: "跳过", pending: "待审" }
    : { pass: "Pass", fail: "Fail", skip: "Skip", pending: "Pending" };

  /** @type {string[]} */
  const lines = [
    isZh
      ? `### Neptunium 法术自动化审核报告（快照：${snapshotId || "未激活"}）`
      : `### Neptunium Spell Automation Review (Snapshot: ${snapshotId || "none"})`,
    isZh
      ? `- 统计：通过 ${counts.pass} / 异常 ${counts.fail} / 跳过 ${counts.skip} / 待审 ${counts.pending}（共 ${counts.total} 条）`
      : `- Summary: Pass ${counts.pass} / Fail ${counts.fail} / Skip ${counts.skip} / Pending ${counts.pending} (Total ${counts.total})`,
    "",
    isZh
      ? "| 法术 | 来源 / 代际 | 分类 | 结果 | 备注 |"
      : "| Spell | Source / Ed | Group | Verdict | Note |",
    "| --- | --- | --- | --- | --- |",
  ];

  /** @type {Set<string>} */
  const emitted = new Set();

  /**
   * @param {string} key
   * @param {SpellReviewGroup | "custom"} group
   */
  const pushRow = (key, group) => {
    emitted.add(key);
    const entry = entryByKey.get(key);
    const rec = records?.[key];
    const fallback = fallbackNameFromKey(key);
    const displayName = entry
      ? (entry.chineseName && entry.englishName && entry.chineseName !== entry.englishName
        ? `${entry.chineseName} (${entry.englishName})`
        : entry.chineseName || entry.englishName || key)
      : `${fallback.name} (${isZh ? "当前快照缺失" : "missing"})`;
    const sourceEd = entry
      ? `${entry.source} / ${entry.rulesEdition}`
      : fallback.source;
    const verdict = rec?.verdict ? verdictNames[rec.verdict] : verdictNames.pending;
    const note = rec?.note?.trim() || "";
    lines.push(
      `| ${escapeMdCell(displayName)} | ${escapeMdCell(sourceEd)} | ${groupNames[group]} | ${verdict} | ${escapeMdCell(note) || "-"} |`,
    );
  };

  for (const preset of CURATED_SPELL_REVIEW_LIST) {
    pushRow(preset.key, preset.group);
  }

  for (const [key, rec] of Object.entries(records ?? {})) {
    if (emitted.has(key) || !rec || (!rec.verdict && !rec.note?.trim())) continue;
    pushRow(key, "custom");
  }

  return lines.join("\n");
}

/**
 * Copy Markdown report to clipboard cleanly, falling back to browser text download when clipboard is blocked.
 * @param {string} markdown
 * @param {string} filename
 * @returns {Promise<"clipboard" | "download" | "none">}
 */
export async function copyOrDownloadReviewReport(markdown, filename) {
  if (typeof navigator !== "undefined" && navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
    try {
      await navigator.clipboard.writeText(markdown);
      return "clipboard";
    } catch {
      // Fall through to execCommand / download
    }
  }

  if (typeof document !== "undefined" && document.body && typeof document.createElement === "function") {
    const textarea = /** @type {HTMLTextAreaElement} */ (document.createElement("textarea"));
    textarea.value = markdown;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    document.body.appendChild(textarea);
    let copied = false;
    try {
      textarea.select?.();
      if (typeof document.execCommand === "function") {
        copied = Boolean(document.execCommand("copy"));
      }
    } catch {
      copied = false;
    } finally {
      textarea.remove?.();
    }
    if (copied) return "clipboard";
  }

  if (
    typeof Blob !== "undefined"
    && typeof URL !== "undefined"
    && typeof URL.createObjectURL === "function"
    && typeof document !== "undefined"
    && typeof document.createElement === "function"
  ) {
    const blob = new Blob([markdown], { type: "text/markdown;charset=utf-8" });
    const objectUrl = URL.createObjectURL(blob);
    try {
      const link = /** @type {HTMLAnchorElement} */ (document.createElement("a"));
      link.href = objectUrl;
      link.download = filename;
      document.body?.appendChild?.(link);
      link.click?.();
      link.remove?.();
      return "download";
    } finally {
      setTimeout(() => URL.revokeObjectURL?.(objectUrl), 1000);
    }
  }

  return "none";
}
