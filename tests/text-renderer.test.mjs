import test from "node:test";
import assert from "node:assert/strict";

import {
  escapeHtml,
  flattenAstBlocks,
  flattenAstInline,
  renderAstBlocks,
  renderAstInline,
  renderSpellDescription,
  stripTags,
} from "../module/scripts/domain/text-renderer.mjs";
import { astCond, astDc, astHit, astLi, astList, astP, astRecharge, astRoll, astSection, astTable, makeUniRecord } from "./helpers/uni-fixture.mjs";

test("escapeHtml escapes HTML meta-characters cleanly", () => {
  assert.equal(escapeHtml(`<script a="b" c='d'>&`), `&lt;script a=&quot;b&quot; c=&#39;d&#39;&gt;&amp;`);
});

test("renderAstInline renders all 5etools-uni inline node kinds and sanitizes stray tags safely", () => {
  assert.equal(
    renderAstInline([{ t: "b", c: ["加粗"] }, "与", { t: "i", c: ["斜体"] }]),
    "<strong>加粗</strong>与<em>斜体</em>",
  );
  assert.equal(
    renderAstInline([{ t: "i", c: ["outer ", { t: "b", c: ["inner"] }] }]),
    "<em>outer <strong>inner</strong></em>",
  );
  assert.equal(renderAstInline([{ t: "note", c: ["仅限一次"] }]), "<em>(仅限一次)</em>");

  assert.equal(renderAstInline([astRoll("8d6", "damage"), " 点火焰伤害"]), "[[/r 8d6]] 点火焰伤害");
  assert.equal(renderAstInline([astRoll("1d4 + 1", "damage")]), "[[/r 1d4 + 1]]");
  assert.equal(renderAstInline([astRoll("1d6; 2d6", "damage")]), "1d6; 2d6");
  assert.equal(renderAstInline([astRoll("1d8", "dice", "显示文本")]), "显示文本");
  assert.equal(
    renderAstInline([{ t: "roll", kind: "scaledamage", formula: "8d6", increment: "1d6" }]),
    "[[/r 1d6]]",
  );
  assert.equal(
    renderAstInline([{ t: "roll", kind: "scaledice", formula: "1d8", increment: "1d8", label: "+1d8" }]),
    "+1d8",
  );

  assert.equal(
    renderAstInline([astHit(5), " / ", astHit(-1), " / ", { t: "roll", kind: "d20", formula: "3" }]),
    "+5 / -1 / +3",
  );
  assert.equal(
    renderAstInline([astDc(15), " / ", { t: "chance", pct: 25 }]),
    "DC 15 / 25%",
  );
  assert.equal(renderAstInline([{ t: "chance", pct: 50, label: "半数" }]), "半数");

  assert.equal(renderAstInline([{ t: "ref", kind: "spell", label: "Magic Missile" }]), "<em>Magic Missile</em>");
  assert.equal(renderAstInline([{ t: "ref", kind: "condition", label: "麻痹" }]), "<strong>麻痹</strong>");
  assert.equal(renderAstInline([{ t: "ref", kind: "status", label: "Concentrating" }]), "<strong>Concentrating</strong>");
  assert.equal(renderAstInline([astCond("paralyzed", "麻痹")]), "麻痹");
  assert.equal(renderAstInline([{ t: "ref", kind: "action", label: "攻击" }]), "攻击");

  // Raw HTML injection stays escaped and stray bracket tags are sanitized
  assert.equal(renderAstInline(["<b>xss</b> @condition[prone]"]), "&lt;b&gt;xss&lt;/b&gt; prone");
  assert.doesNotMatch(renderAstInline([{ t: "ref", kind: "spell", label: "Magic Missile" }]), /@UUID|@Compendium/);
});

test("renderAstBlocks renders lists, tables with cell rolls, quotes, insets, and statblocks", () => {
  const html = renderAstBlocks([
    astP("第一段 ", astRoll("2d6", "damage"), " 伤害。"),
    astList(
      [
        astLi(null, [astP("纯文本列表项")]),
        astLi("加粗项：", [astP("内容 ", astDc(12))]),
      ],
      "list-decimal",
    ),
    astTable(
      [[astRoll("d10", "dice")], ["行为"]],
      [
        [{ t: "cell", roll: { exact: 1 } }, ["向随机方向移动"]],
        [{ t: "cell", roll: { min: 2, max: 6 } }, ["不移动"]],
        [{ t: "cell", roll: { min: 1, max: 5, pad: true } }, ["遇难"]],
      ],
      "困惑行为",
    ),
    { t: "inset", kind: "quote", by: ["某位法师"], c: [astP("小心火焰。")] },
    { t: "inset", kind: "readaloud", name: ["边栏"], c: [astP("补充说明")] },
    { t: "embed", kind: "statblock", name: "鹅灵", source: "Honkonomicon" },
  ]);

  assert.match(html, /<p>第一段 \[\[\/r 2d6\]\] 伤害。<\/p>/);
  assert.match(html, /<ol><li>纯文本列表项<\/li><li><strong>加粗项：<\/strong> 内容 DC 12<\/li><\/ol>/);
  assert.match(html, /<table><caption>困惑行为<\/caption><thead><tr><th>\[\[\/r d10\]\]<\/th><th>行为<\/th><\/tr><\/thead>/);
  assert.match(html, /<tr><td>1<\/td><td>向随机方向移动<\/td><\/tr>/);
  assert.match(html, /<tr><td>2–6<\/td><td>不移动<\/td><\/tr>/);
  assert.match(html, /<tr><td>01–05<\/td><td>遇难<\/td><\/tr>/);
  assert.match(html, /<blockquote><p>小心火焰。<\/p><footer>— <cite>某位法师<\/cite><\/footer><\/blockquote>/);
  assert.match(html, /<aside class="neptunium-inset"><h4>边栏<\/h4><p>补充说明<\/p><\/aside>/);
  assert.match(html, /<aside class="neptunium-statblock"><p><strong>鹅灵<\/strong> \(Honkonomicon\)<\/p><\/aside>/);
  assert.doesNotMatch(html, /@Compendium|@UUID/);
});

test("renderSpellDescription handles zh, en, and bilingual modes plus clean fallback on UniRecord", () => {
  const bilingualUni = makeUniRecord({
    kind: "spell",
    source: "PHB",
    stats: { level: 3, school: "evocation" },
    zh: {
      name: "火球术",
      entries: [astP("爆发烈焰造成 ", astRoll("8d6", "damage"), " 火焰伤害。")],
      higherLevel: [astSection("升环施法", [astP("伤害增加 ", { t: "roll", kind: "scaledamage", formula: "8d6", increment: "1d6" }, "。")])],
    },
    en: {
      name: "Fireball",
      entries: [astP("Deals ", astRoll("8d6", "damage"), " fire damage.")],
      higherLevel: [astSection("At Higher Levels", [astP("Increases by ", { t: "roll", kind: "scaledamage", formula: "8d6", increment: "1d6" }, ".")])],
    },
  });

  const zhOnlyDesc = renderSpellDescription({ uni: bilingualUni }, { descriptionLanguage: "zh" });
  assert.equal(zhOnlyDesc.usedLanguage, "zh");
  assert.match(zhOnlyDesc.html, /<h4>升环施法<\/h4>/);
  assert.doesNotMatch(zhOnlyDesc.html, /At Higher Levels/);

  const enOnlyDesc = renderSpellDescription({ uni: bilingualUni }, { descriptionLanguage: "en" });
  assert.equal(enOnlyDesc.usedLanguage, "en");
  assert.match(enOnlyDesc.html, /<h4>At Higher Levels<\/h4>/);
  assert.doesNotMatch(enOnlyDesc.html, /升环施法/);

  const biDesc = renderSpellDescription({ uni: bilingualUni }, { descriptionLanguage: "bilingual" });
  assert.equal(biDesc.usedLanguage, "bilingual");
  assert.match(biDesc.html, /爆发烈焰/);
  assert.match(biDesc.html, /<hr><section class="neptunium-en-original">.*Deals \[\[\/r 8d6\]\]/s);

  const enOnlyUni = makeUniRecord({
    kind: "spell",
    source: "PHB",
    en: bilingualUni.text.en,
    zh: null,
  });
  const enFallback = renderSpellDescription({ uni: enOnlyUni }, { descriptionLanguage: "zh" });
  assert.equal(enFallback.usedLanguage, "en");
  assert.match(enFallback.html, /Deals \[\[\/r 8d6\]\] fire damage/);
});

test("renderAstInline and flattenAstInline format monster action nodes in EN and ZH modes", () => {
  assert.equal(
    renderAstInline([{ t: "atk", codes: ["mw"] }, " ", astHit(14), ", ", { t: "hit-prefix" }, "19 (", astRoll("2d10 + 8", "damage"), ") piercing"], { lang: "en" }),
    "<em>Melee Weapon Attack:</em> +14, <em>Hit:</em> 19 ([[/r 2d10 + 8]]) piercing",
  );
  assert.equal(
    renderAstInline([{ t: "atk", codes: ["mw"] }, " 命中", astHit(14), "。", { t: "hit-prefix" }, "19（", astRoll("2d10 + 8", "damage"), "）"], { lang: "zh" }),
    "<em>近战武器攻击：</em> 命中+14。<em>命中：</em>19（[[/r 2d10 + 8]]）",
  );
  assert.equal(
    renderAstInline([{ t: "atk", codes: ["m", "r"] }, " ", astHit(5), " ", { t: "hit-or-miss-prefix" }, "Returns. Breath ", astRecharge(5)], { lang: "en" }),
    "<em>Melee or Ranged Attack:</em> +5 <em>Hit or Miss:</em> Returns. Breath (Recharge 5–6)",
  );
  assert.equal(
    renderAstInline([
      "吐息 ", astRecharge(6), " ", { t: "act-save", ability: "dex" }, " ", astDc(20), " ",
      { t: "act-save-fail" }, " 伤 ", { t: "act-save-fail-by", amount: "5" }, " 毒 ",
      { t: "act-save-success" }, " 半伤 ", { t: "act-save-either" }, " 结局 ",
      { t: "act-trigger" }, " 命中 ", { t: "act-response" }, " 反应",
    ], { lang: "zh" }),
    "吐息 (充能 6) <em>敏捷豁免：</em> DC 20 <em>失败：</em> 伤 <em>失败且差值达 5 或以上：</em> 毒 <em>成功：</em> 半伤 <em>失败或成功：</em> 结局 <em>触发：</em> 命中 <em>响应：</em> 反应",
  );
  assert.equal(
    flattenAstBlocks([astP({ t: "atk", codes: ["mw"] }, " ", astHit(14), " to hit. ", { t: "hit-prefix" }, "19 (", astRoll("2d10 + 8", "damage"), ") piercing")], { lang: "en" }),
    "Melee Weapon Attack: +14 to hit. Hit: 19 (2d10 + 8) piercing",
  );
  assert.equal(
    stripTags("{@b {@spell can'trip|SRC}}{@sup c} @condition[prone]"),
    "can'tripc prone",
  );
});
