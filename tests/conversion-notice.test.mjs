import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  CONVERSION_NOTICE_I18N_PREFIX,
  CONVERSION_NOTICE_TEMPLATES,
  conversionNotice,
  countConversionNoticeCodes,
  formatConversionNotice,
} from "../module/scripts/domain/conversion-notice.mjs";
import { convertSpellRecord } from "../module/scripts/domain/spell-converter.mjs";
import { buildConversionWarningBox } from "../module/scripts/runtime/entity-tab-shell.mjs";
import { auditSpellCorpus } from "../tools/lib/spell-auditor.mjs";
import { convertAndLintRecords } from "../tools/lint-corpus.mjs";
import { findAll, installDomStubs } from "./helpers/dom-stub.mjs";
import { astP, makeSpellShardRecord } from "./helpers/uni-fixture.mjs";

const EN = JSON.parse(readFileSync(new URL("../module/lang/en.json", import.meta.url), "utf8"));
const CN = JSON.parse(readFileSync(new URL("../module/lang/cn.json", import.meta.url), "utf8"));
const localizeCn = key => CN[key] ?? key;

/** @param {string} template */
const placeholders = template => [...template.matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort();

test("formatConversionNotice renders localized templates, English fallback, and raw unknown codes", () => {
  const notice = conversionNotice("spell-range-distance-unknown", { distance: "leagues", label: "3 leagues" });
  assert.deepEqual(notice, { code: "spell-range-distance-unknown", params: { distance: "leagues", label: "3 leagues" } });

  assert.equal(
    formatConversionNotice(notice, localizeCn),
    "无法识别的距离类型“leagues”；已映射为特殊（“3 leagues”）。",
  );
  assert.equal(
    formatConversionNotice(notice, key => key),
    "Unrecognized range distance type \"leagues\"; mapped to special (\"3 leagues\").",
    "untranslated codes fall back to the English template",
  );
  assert.equal(formatConversionNotice(notice), formatConversionNotice(notice, key => key), "localize is optional");
  assert.equal(formatConversionNotice(conversionNotice("monster-ac-missing"), localizeCn), "怪物缺少数值护甲等级；护甲等级已默认为 10。");

  assert.equal(
    formatConversionNotice({ code: "epic-level-clamped", params: {} }, key => key),
    "Spell level {level} exceeds the dnd5e 5.3 maximum (9); clamped to 9.",
    "missing params keep their placeholder",
  );
  assert.equal(formatConversionNotice({ code: "legacy-reason", params: { a: 1 } }, localizeCn), "legacy-reason {\"a\":1}");
  assert.equal(formatConversionNotice({ code: "legacy-reason" }, localizeCn), "legacy-reason");
  assert.equal(formatConversionNotice({ code: "" }), "unknown");
});

test("countConversionNoticeCodes tallies notices by code in sorted order", () => {
  assert.deepEqual(countConversionNoticeCodes([]), {});
  const counts = countConversionNoticeCodes([
    conversionNotice("monster-hp-missing"),
    conversionNotice("icon-path-invalid", { path: "a", context: "img", fallback: "b" }),
    conversionNotice("monster-hp-missing"),
  ]);
  assert.deepEqual(Object.entries(counts), [["icon-path-invalid", 1], ["monster-hp-missing", 2]]);
});

test("lang files mirror every conversion notice template with matching placeholders", () => {
  const codes = Object.keys(CONVERSION_NOTICE_TEMPLATES);
  const langCodes = lang => Object.keys(lang)
    .filter(key => key.startsWith(CONVERSION_NOTICE_I18N_PREFIX))
    .map(key => key.slice(CONVERSION_NOTICE_I18N_PREFIX.length))
    .sort();
  assert.deepEqual(langCodes(EN), [...codes].sort());
  assert.deepEqual(langCodes(CN), [...codes].sort());
  for (const [code, template] of Object.entries(CONVERSION_NOTICE_TEMPLATES)) {
    const key = `${CONVERSION_NOTICE_I18N_PREFIX}${code}`;
    assert.equal(EN[key], template, `en.json must match the English template for ${code}`);
    assert.deepEqual(placeholders(CN[key]), placeholders(template), `cn.json placeholders for ${code}`);
  }
});

function makeOddRangeRecord() {
  const rec = makeSpellShardRecord({
    id: "spell:brew:odd-range",
    source: "BREW",
    rulesEdition: "2014",
    library: "third-party",
    pairingStatus: "en-only",
    stats: {
      level: 1,
      school: "Q",
      castingTime: [{ number: 1, unit: "fortnight" }],
      range: { type: "point", distance: { type: "leagues", amount: 3 } },
      components: { vocal: true },
      duration: [{ type: "timed", duration: { type: "eon", amount: 1 } }],
    },
    en: { name: "Odd Range", entries: [astP("Odd.")] },
    zh: null,
  });
  rec.identity.chineseName = "怪异距离";
  return rec;
}

test("spell converter emits coded notices with display params", () => {
  const res = convertSpellRecord(makeOddRangeRecord(), { snapshotId: "snap-notice" });
  const byCode = Object.fromEntries(res.warnings.map(notice => [notice.code, notice.params]));
  assert.deepEqual(byCode["spell-school-unknown"], { school: "Q" });
  assert.deepEqual(byCode["spell-casting-time-unit-unknown"], { unit: "fortnight" });
  assert.deepEqual(byCode["spell-range-distance-unknown"], { distance: "leagues", label: "3 leagues" });
  assert.deepEqual(byCode["spell-duration-unit-unknown"], { unit: "eon" });
  for (const notice of res.warnings) {
    assert.ok(Object.hasOwn(CONVERSION_NOTICE_TEMPLATES, notice.code), `registered code ${notice.code}`);
  }
});

test("offline spell audit and corpus lint summarize conversion notices by code", () => {
  const record = makeOddRangeRecord();
  const res = convertSpellRecord(record, { snapshotId: "snap-notice" });
  const expected = countConversionNoticeCodes(res.warnings);
  assert.equal(expected["spell-range-distance-unknown"], 1);

  const audit = auditSpellCorpus([{ record, document: res.document, warnings: res.warnings, degraded: res.degraded }]);
  assert.deepEqual(audit.noticeCodeCounts, expected);
  const auditedSpell = audit.recordsWithFindings.find(rep => rep.key === record.identity.key);
  const rangeFinding = auditedSpell?.findings.find(f => f.code === "L1_RANGE_FALLBACK_SPEC");
  assert.match(rangeFinding?.detail ?? "", /Unrecognized range distance type "leagues"/);

  const lint = convertAndLintRecords({ snapshotId: "snap-notice", recordsByType: new Map([["spell", [record]]]) });
  assert.deepEqual(lint.noticeCodeCounts, expected);
});

test("conversion warning box renders notices and uncovered degradation reasons through the formatter", () => {
  const restore = installDomStubs();
  try {
    const el = (tag, text = null, cls = null) => {
      const node = document.createElement(tag);
      if (text !== null) node.textContent = text;
      if (cls) node.className = cls;
      return node;
    };
    const t = suffix => localizeCn(`NEPTUNIUM.${suffix}`);
    const formatNotice = notice => formatConversionNotice(notice, localizeCn);

    assert.equal(buildConversionWarningBox(el, t, formatNotice, { degraded: false, warnings: [] }), null);

    const box = buildConversionWarningBox(
      el,
      t,
      formatNotice,
      { degraded: true, warnings: [conversionNotice("epic-level-clamped", { level: 12 })] },
      ["epic-level-clamped", "legacy-reason"],
    );
    assert.equal(findAll(box, n => n.tagName === "STRONG")[0].textContent, "安全降级提示");
    assert.deepEqual(
      findAll(box, n => n.tagName === "LI").map(n => n.textContent),
      ["法术环阶 12 超出 dnd5e 5.3 上限（9）；已限定为 9。", "legacy-reason"],
      "reasons already explained by a notice are not repeated",
    );
  } finally {
    restore();
  }
});
