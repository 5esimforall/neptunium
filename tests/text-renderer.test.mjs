import test from "node:test";
import assert from "node:assert/strict";

import {
  escapeHtml,
  renderEntries,
  renderInlineText,
  renderSpellDescription,
  stripTags,
} from "../module/scripts/domain/text-renderer.mjs";

test("escapeHtml escapes HTML meta-characters cleanly", () => {
  assert.equal(escapeHtml(`<script a="b" c='d'>&`), `&lt;script a=&quot;b&quot; c=&#39;d&#39;&gt;&amp;`);
});

test("renderInlineText renders all 5etools tag families and nested tags safely", () => {
  assert.equal(renderInlineText("{@b 加粗}与{@i 斜体}"), "<strong>加粗</strong>与<em>斜体</em>");
  assert.equal(renderInlineText("{@i outer {@b inner}}"), "<em>outer <strong>inner</strong></em>");
  assert.equal(renderInlineText("{@note 仅限一次}"), "<em>(仅限一次)</em>");

  assert.equal(renderInlineText("{@damage 8d6} 点火焰伤害"), "[[/r 8d6]] 点火焰伤害");
  assert.equal(renderInlineText("{@damage 1d4 + 1}"), "[[/r 1d4 + 1]]");
  assert.equal(renderInlineText("{@damage 1d6; 2d6}"), "1d6; 2d6");
  assert.equal(renderInlineText("{@dice 1d8|显示文本}"), "显示文本");
  assert.equal(renderInlineText("{@scaledamage 8d6|3-9|1d6}"), "[[/r 1d6]]");
  assert.equal(renderInlineText("{@scaledice 1d8|1-9|1d8|+1d8}"), "+1d8");

  assert.equal(renderInlineText("{@hit 5} / {@hit -1} / {@d20 3}"), "+5 / -1 / +3");
  assert.equal(renderInlineText("{@dc 15} / {@chance 25}"), "DC 15 / 25%");
  assert.equal(renderInlineText("{@chance 50|半数}"), "半数");

  assert.equal(renderInlineText("{@quickref Cover|PHB|2|Half|半掩蔽}"), "半掩蔽");
  assert.equal(renderInlineText("{@book 玩家手册|PHB|10}"), "玩家手册");
  assert.equal(renderInlineText("{@adventure 冒险|CoS}"), "冒险");
  assert.equal(renderInlineText("{@filter 法术列表|spells|level=1}"), "法术列表");
  assert.equal(renderInlineText("{@classFeature 法术书|Wizard|PHB|1||奥术恢复}"), "奥术恢复");

  assert.equal(renderInlineText("{@spell Magic Missile|XPHB}"), "<em>Magic Missile</em>");
  assert.equal(renderInlineText("{@condition 麻痹|XPHB}"), "<strong>麻痹</strong>");
  assert.equal(renderInlineText("{@status Concentrating}"), "<strong>Concentrating</strong>");
  assert.equal(renderInlineText("{@variantrule 球状 [效应区域]|XPHB|球状}"), "球状");
  assert.equal(renderInlineText("{@action 攻击|XPHB}"), "攻击");
  assert.equal(renderInlineText("{@unknownTag CustomDisplay|SRC|Alias}"), "Alias");

  // Unbalanced brace and raw HTML injection must stay escaped
  assert.equal(renderInlineText("{@b unclosed <b>xss</b>"), "{@b unclosed &lt;b&gt;xss&lt;/b&gt;");
  assert.doesNotMatch(renderInlineText("{@spell Magic Missile|XPHB}"), /@UUID|@Compendium/);
});

test("renderEntries renders lists, tables with cell rolls, quotes, insets, and statblocks", () => {
  const html = renderEntries([
    "第一段 {@damage 2d6} 伤害。",
    {
      type: "list",
      style: "list-decimal",
      items: [
        "纯文本列表项",
        { type: "item", name: "加粗项：", entry: "内容 {@dc 12}" },
      ],
    },
    {
      type: "table",
      caption: "困惑行为",
      colLabels: ["{@dice d10}", "行为"],
      rows: [
        [{ type: "cell", roll: { exact: 1 } }, "向随机方向移动"],
        [{ type: "cell", roll: { min: 2, max: 6 } }, "不移动"],
        [{ type: "cell", roll: { min: 1, max: 5, pad: true } }, "遇难"],
      ],
    },
    { type: "quote", entries: ["小心火焰。"], by: "某位法师" },
    { type: "insetReadaloud", name: "边栏", entries: ["补充说明"] },
    { type: "statblock", tag: "creature", name: "鹅灵", source: "Honkonomicon" },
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

test("renderSpellDescription handles zh, en, and bilingual modes plus clean fallback", () => {
  const bilingualRecord = {
    chinese: {
      name: "火球术",
      source: "PHB",
      level: 3,
      school: "V",
      entries: ["爆发烈焰造成 {@damage 8d6} 火焰伤害。"],
      entriesHigherLevel: [{ type: "entries", name: "升环施法", entries: ["伤害增加 {@scaledamage 8d6|3-9|1d6}。"] }],
    },
    english: {
      name: "Fireball",
      source: "PHB",
      level: 3,
      school: "V",
      entries: ["Deals {@damage 8d6} fire damage."],
      entriesHigherLevel: [{ type: "entries", name: "At Higher Levels", entries: ["Increases by {@scaledamage 8d6|3-9|1d6}."] }],
    },
  };

  const zhOnlyDesc = renderSpellDescription(bilingualRecord, { descriptionLanguage: "zh" });
  assert.equal(zhOnlyDesc.usedLanguage, "zh");
  assert.match(zhOnlyDesc.html, /<h4>升环施法<\/h4>/);
  assert.doesNotMatch(zhOnlyDesc.html, /At Higher Levels/);

  const enOnlyDesc = renderSpellDescription(bilingualRecord, { descriptionLanguage: "en" });
  assert.equal(enOnlyDesc.usedLanguage, "en");
  assert.match(enOnlyDesc.html, /<h4>At Higher Levels<\/h4>/);
  assert.doesNotMatch(enOnlyDesc.html, /升环施法/);

  const biDesc = renderSpellDescription(bilingualRecord, { descriptionLanguage: "bilingual" });
  assert.equal(biDesc.usedLanguage, "bilingual");
  assert.match(biDesc.html, /爆发烈焰/);
  assert.match(biDesc.html, /<hr><section class="neptunium-en-original">.*Deals \[\[\/r 8d6\]\]/s);

  const enFallback = renderSpellDescription({ english: bilingualRecord.english, chinese: null }, { descriptionLanguage: "zh" });
  assert.equal(enFallback.usedLanguage, "en");
  assert.match(enFallback.html, /Deals \[\[\/r 8d6\]\] fire damage/);
});

test("renderInlineText formats monster action tags in both EN and ZH modes", () => {
  assert.equal(
    renderInlineText("{@atk mw} {@hit 14}, {@h}19 ({@damage 2d10 + 8}) piercing", { lang: "en" }),
    "<em>Melee Weapon Attack:</em> +14, <em>Hit:</em> 19 ([[/r 2d10 + 8]]) piercing",
  );
  assert.equal(
    renderInlineText("{@atk mw} 命中{@hit 14}。{@h}19（{@damage 2d10 + 8}）", { lang: "zh" }),
    "<em>近战武器攻击：</em> 命中+14。<em>命中：</em>19（[[/r 2d10 + 8]]）",
  );
  assert.equal(
    renderInlineText("{@atkr m,r} {@hit 5} {@hom}Returns. Breath {@recharge 5}", { lang: "en" }),
    "<em>Melee or Ranged Attack Roll:</em> +5 <em>Hit or Miss:</em> Returns. Breath (Recharge 5–6)",
  );
  assert.equal(
    renderInlineText("吐息 {@recharge} {@actSave dex} {@dc 20} {@actSaveFail} 伤 {@actSaveFailBy 5} 毒 {@actSaveSuccess} 半伤 {@actSaveSuccessOrFail} 结局 {@actTrigger} 命中 {@actResponse d}", { lang: "zh" }),
    "吐息 (充能 6) <em>敏捷豁免：</em> DC 20 <em>失败：</em> 伤 <em>失败且差值达 5 或以上：</em> 毒 <em>成功：</em> 半伤 <em>失败或成功：</em> 结局 <em>触发：</em> 命中 <em>响应：</em>",
  );
  assert.equal(
    renderInlineText("{@bold Bold} {@italic Ital} {@footnote note|cite} {@hitYourSpellAttack} {@dcYourSpellSave} {@skillCheck stealth 12}", { lang: "en" }),
    "<strong>Bold</strong> <em>Ital</em> note your spell attack modifier your spell save DC Stealth (+12)",
  );
  assert.equal(
    stripTags("{@atk mw} {@hit 14} to hit. {@h}19 ({@damage 2d10 + 8}) piercing {@variantrule Bloodied|XPHB}"),
    "Melee Weapon Attack: +14 to hit. Hit: 19 (2d10 + 8) piercing Bloodied",
  );
});
