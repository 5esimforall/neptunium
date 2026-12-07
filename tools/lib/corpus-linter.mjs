// @ts-check

/**
 * Independent static verifier for converted Foundry V13 / `dnd5e` `5.3.3` documents.
 *
 * Architectural invariant (`转换常见错误.md` Rule 7):
 * This module MUST NOT import or share regex/AST parsers from `semantics/*`, `conversion-utils.mjs`,
 * `spell-converter.mjs`, `monster-converter.mjs`, `item-converter.mjs`, `class-converter.mjs`, or `dnd5e-rules.mjs`.
 * Only the ground-truth Foundry V13.351 file manifest (`core-icons.mjs`) is imported.
 */

import { getCoreIconsSet } from "./core-icons.mjs";

/**
 * @typedef {{
 *   rule: number,
 *   severity: "error" | "warning",
 *   field?: string,
 *   activityId?: string,
 *   effectId?: string,
 *   detail: string,
 * }} CorpusLintIssue
 */

/**
 * @typedef {{
 *   docName: string,
 *   docType: string,
 *   key?: string,
 *   actorName?: string,
 *   issues: CorpusLintIssue[],
 * }} CorpusLintDocumentReport
 */

const LINT_VALID_DAMAGE_AND_HEALING = new Set([
  "acid",
  "bludgeoning",
  "cold",
  "fire",
  "force",
  "lightning",
  "necrotic",
  "piercing",
  "poison",
  "psychic",
  "radiant",
  "slashing",
  "thunder",
  "healing",
  "temphp",
]);

const LINT_VALID_SIZES = new Set(["tiny", "sm", "med", "lg", "huge", "grg"]);

const LINT_CORE_SCALES = new Set([
  "arcane-trickster.max-prepared",
  "arcane-trickster.spelllevel",
  "artificer.infused",
  "barbarian.brutal-critical",
  "barbarian.brutal-strike",
  "barbarian.mastery",
  "barbarian.rage-damage",
  "barbarian.rages",
  "bard.cantrips",
  "bard.cantrips-known",
  "bard.inspiration",
  "bard.max-prepared",
  "bard.song-of-rest",
  "bard.spelllevel",
  "bard.spells-known",
  "battle-master.superiority",
  "channel-divinity-cleric.spark",
  "channel-divinity.spark",
  "cleric.cantrips",
  "cleric.cantrips-known",
  "cleric.channel-divinity",
  "cleric.destroy-undead",
  "cleric.max-prepared",
  "cleric.spelllevel",
  "divine-strike.damage",
  "dragonborn.breath",
  "dragonborn.breath-weapon",
  "dread-ambusher.damage",
  "dreadful-strikes.damage",
  "druid.cantrips",
  "druid.cantrips-known",
  "druid.max-prepared",
  "druid.spelllevel",
  "druid.wild-shape",
  "druid.wild-shape-cr",
  "druid.wild-shape-uses",
  "eldritch-knight.cantrips",
  "eldritch-knight.max-prepared",
  "eldritch-knight.spelllevel",
  "fey.dreadful-strike",
  "fighter.action-surge",
  "fighter.indomitable",
  "fighter.mastery",
  "fighter.second-wind",
  "foe-slayer.damage",
  "gloom.dreadful-strike",
  "land.lands-aid",
  "lands-aid.damage",
  "monk.die",
  "monk.focus",
  "monk.ki-points",
  "monk.martial-arts",
  "monk.unarmored-movement",
  "paladin.aura",
  "paladin.aura-radius",
  "paladin.channel-divinity",
  "paladin.max-prepared",
  "paladin.spelllevel",
  "primal-strike.damage",
  "psi-warrior.die",
  "psi-warrior.psionic-energy",
  "ranger.favored-enemy",
  "ranger.mark",
  "ranger.max-prepared",
  "ranger.spells-known",
  "rogue.sneak-attack",
  "sea.wrath-range",
  "sorcerer.cantrips",
  "sorcerer.cantrips-known",
  "sorcerer.max-prepared",
  "sorcerer.points",
  "sorcerer.sorcery-points",
  "sorcerer.spelllevel",
  "sorcerer.spells-known",
  "soulknife.die",
  "soulknife.psionic-energy",
  "starry-form.damage",
  "stars.die",
  "trickster.max-prepared",
  "warlock.cantrips",
  "warlock.cantrips-known",
  "warlock.invocations-known",
  "warlock.max-prepared",
  "warlock.spelllevel",
  "warlock.spells-known",
  "warrior-of-the-gods.pool",
  "wild-shape.known-forms",
  "wizard.cantrips",
  "wizard.cantrips-known",
  "wizard.max-prepared",
  "wizard.spelllevel",
  "wrath-of-the-sea.range",
]);

const RAW_TAG_LEAK_RE = /\{@[a-zA-Z0-9_]+(?:\s+[^{}]*)?\}|@(?:spell|item|class|feat|monster|condition|variantrule|action|sense|skill)\[[^\]]*\]|@srd5e\.[a-zA-Z0-9_.]+/;
const VIRTUAL_UUID_LEAK_RE = /\bCompendium\.neptunium\./;
const EXTERNAL_OR_PLUTONIUM_URL_RE = /https?:\/\/|(?:^|\/|\b)modules\/plutonium(?:-cn)?\//i;
const COND_FN_RE = /(?<![A-Za-z_])(?:if|gte|lte|gt|lt|eq|ne)\s*\(/i;
const ABILITY_SAVE_OBJ_RE = /@abilities\.(?:str|dex|con|int|wis|cha)\.save(?![.\w])/i;
const LEGACY_SENSE_CHANGE_RE = /^(?:system\.)?attributes\.senses\.(?:blindsight|darkvision|tremorsense|truesight)$/i;
const VALID_ASCII_ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const FOUNDRY_UUID_CHECK_RE = /^(?:Compendium\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+(?:\.(?:Item|Actor))?\.[A-Za-z0-9]{16}|Item\.[A-Za-z0-9]{16})$/;
const SCALE_REF_RE = /@scale\.([A-Za-z0-9_-]+)(?:\.([A-Za-z0-9_-]+))?/g;
const DOUBLE_PREFIX_SCALE_RE = /@scale\.([a-z0-9]+)-\1-[a-z0-9-]+/i;

/**
 * Independently check whether a formula contains `fn(...)dN` without outer parentheses around `fn(...)` (Rule 45).
 * @param {string} text
 * @returns {boolean}
 */
function checkBareFunctionDice(text) {
  const rx = /(?<![A-Za-z_])(?:floor|ceil|round|min|max|abs|trunc|sign)\s*\(/gi;
  for (const m of text.matchAll(rx)) {
    const startParen = (m.index ?? 0) + m[0].length - 1;
    let depth = 0;
    let pos = startParen;
    while (pos < text.length) {
      if (text[pos] === "(") depth += 1;
      else if (text[pos] === ")") {
        depth -= 1;
        if (depth === 0) break;
      }
      pos += 1;
    }
    if (depth === 0 && /^\)[dD]\d/.test(text.slice(pos, pos + 4))) {
      return true;
    }
  }
  return false;
}

/**
 * Walk string leaves inside `node`, skipping provenance `flags.neptunium` metadata.
 * @param {unknown} node
 * @param {string[]} [path]
 * @returns {Array<{ path: string, value: string }>}
 */
function collectContentStrings(node, path = []) {
  /** @type {Array<{ path: string, value: string }>} */
  const acc = [];
  if (typeof node === "string") {
    acc.push({ path: path.join("."), value: node });
    return acc;
  }
  if (Array.isArray(node)) {
    for (let i = 0; i < node.length; i += 1) {
      acc.push(...collectContentStrings(node[i], [...path, String(i)]));
    }
    return acc;
  }
  if (node && typeof node === "object") {
    for (const [k, v] of Object.entries(node)) {
      if (path.length === 1 && path[0] === "flags" && k === "neptunium") continue;
      if (path.length === 0 && k === "items") continue;
      acc.push(...collectContentStrings(v, [...path, k]));
    }
  }
  return acc;
}

/**
 * Walk `img` and `src` fields under `icons/` or `systems/dnd5e/icons/`.
 * @param {unknown} node
 * @param {string[]} [path]
 * @returns {Array<{ path: string, value: string }>}
 */
function collectCoreIconFields(node, path = []) {
  /** @type {Array<{ path: string, value: string }>} */
  const out = [];
  if (Array.isArray(node)) {
    for (let i = 0; i < node.length; i += 1) {
      out.push(...collectCoreIconFields(node[i], [...path, String(i)]));
    }
    return out;
  }
  if (node && typeof node === "object") {
    for (const [k, v] of Object.entries(node)) {
      if (path.length === 0 && k === "items") continue;
      if ((k === "img" || k === "src") && typeof v === "string" && /^(?:icons|systems\/dnd5e\/icons)\//.test(v.trim())) {
        out.push({ path: [...path, k].join("."), value: v.trim() });
      } else if (v && typeof v === "object") {
        out.push(...collectCoreIconFields(v, [...path, k]));
      }
    }
  }
  return out;
}

/**
 * Flatten raw `5etools-uni` Rich-Text AST blocks/inlines (or legacy entry arrays) into a plain-text string
 * independently for source-vs-converted verification.
 * @param {unknown} raw
 * @returns {string}
 */
function extractRawPlainText(raw) {
  if (!raw) return "";
  if (typeof raw === "string") return raw;
  if (Array.isArray(raw)) {
    const isInlineArray = raw.every(item => typeof item === "string" || (item && typeof item === "object" && !Array.isArray(item) && !["p", "list", "li", "section", "group", "table", "inset", "quote", "hr", "image", "ref-feature"].includes(String((/** @type {Record<string, unknown>} */ (item)).t ?? ""))));
    return raw.map(extractRawPlainText).filter(Boolean).join(isInlineArray ? "" : "\n");
  }
  if (typeof raw === "object") {
    const obj = /** @type {Record<string, unknown>} */ (raw);
    const t = typeof obj.t === "string" ? obj.t : "";
    if (t === "recharge") {
      const min = typeof obj.min === "number" ? String(obj.min) : "";
      return `{@recharge${min ? ` ${min}` : ""}}`;
    }
    if (t === "roll") {
      return typeof obj.label === "string" && obj.label ? obj.label : String(obj.formula ?? "");
    }
    if (t === "hit") {
      const b = typeof obj.bonus === "number" ? (obj.bonus >= 0 ? `+${obj.bonus}` : String(obj.bonus)) : String(obj.bonus ?? "");
      return b;
    }
    if (t === "dc") {
      return `DC ${String(obj.value ?? "")}`;
    }
    if (t === "ref" || t === "vocab") {
      if (obj.label !== undefined) return extractRawPlainText(obj.label);
      return String(obj.id ?? obj.text ?? "");
    }
    const chunks = [];
    if (obj.name !== undefined) chunks.push(extractRawPlainText(obj.name));
    if (obj.title !== undefined) chunks.push(extractRawPlainText(obj.title));
    if (obj.label !== undefined) chunks.push(extractRawPlainText(obj.label));
    if (typeof obj.entry === "string") chunks.push(obj.entry);
    if (Array.isArray(obj.c)) chunks.push(extractRawPlainText(obj.c));
    if (Array.isArray(obj.headerEntries)) chunks.push(extractRawPlainText(obj.headerEntries));
    if (Array.isArray(obj.entries)) chunks.push(extractRawPlainText(obj.entries));
    if (Array.isArray(obj.footerEntries)) chunks.push(extractRawPlainText(obj.footerEntries));
    if (Array.isArray(obj.items)) chunks.push(extractRawPlainText(obj.items));
    if (Array.isArray(obj.rows)) chunks.push(extractRawPlainText(obj.rows));
    if (Array.isArray(obj.cells)) chunks.push(extractRawPlainText(obj.cells));
    return chunks.filter(Boolean).join("\n");
  }
  return "";
}

/**
 * Extract `stats` and primary localized `text` block from either a `5etools-uni` `UniRecord` or a plain test fixture.
 * @param {Record<string, unknown> | null | undefined} sourceRow
 * @returns {{ stats: Record<string, any> | null, text: Record<string, any> | null }}
 */
function unwrapSourceRow(sourceRow) {
  if (!sourceRow || typeof sourceRow !== "object") {
    return { stats: null, text: null };
  }
  const hasUniShape = Boolean(
    (sourceRow.stats && typeof sourceRow.stats === "object")
    || (sourceRow.text && typeof sourceRow.text === "object"),
  );
  if (!hasUniShape) {
    return {
      stats: /** @type {Record<string, any>} */ (sourceRow),
      text: /** @type {Record<string, any>} */ (sourceRow),
    };
  }
  const textBag = /** @type {{ en?: Record<string, any>, zh?: Record<string, any> } | undefined} */ (sourceRow.text);
  return {
    stats: sourceRow.stats && typeof sourceRow.stats === "object"
      ? /** @type {Record<string, any>} */ (sourceRow.stats)
      : null,
    text: textBag?.en ?? textBag?.zh ?? null,
  };
}

/**
 * Detect desired DAE specialDuration or round count from effect text (Rule 21).
 * @param {string} text
 * @returns {string | null}
 */
function detectExpectedTurnDeadline(text) {
  const zhMatch = /直到(你|你的|来源者|它|其|该生物|目标)的?下(?:一)?个?回合(开始|结束)/.exec(text);
  if (zhMatch) {
    const isSource = zhMatch[1] === "你" || zhMatch[1] === "你的" || zhMatch[1] === "来源者";
    const bound = zhMatch[2] === "开始" ? "turnStart" : "turnEnd";
    return isSource ? `${bound}Source` : bound;
  }
  const enMatch = /\buntil the (start|end) of (your|its|the target'?s) next turn\b/i.exec(text);
  if (enMatch) {
    const bound = enMatch[1].toLowerCase() === "start" ? "turnStart" : "turnEnd";
    const isSource = enMatch[2].toLowerCase() === "your";
    return isSource ? `${bound}Source` : bound;
  }
  return null;
}

/**
 * Independently verify a single standalone or embedded Foundry document against `dnd5e` `5.3.3` rules.
 * @param {Record<string, unknown>} doc
 * @param {{
 *   sourceRow?: Record<string, unknown> | null,
 *   parentActor?: Record<string, unknown> | null,
 *   scaleOwners?: ReadonlyMap<string, ReadonlySet<string>> | null,
 * }} [options]
 * @returns {CorpusLintIssue[]}
 */
export function lintSingleDocument(doc, options = {}) {
  const { sourceRow = null, parentActor = null, scaleOwners = null } = options;
  const { stats: sourceStats, text: sourceText } = unwrapSourceRow(sourceRow);
  /** @type {CorpusLintIssue[]} */
  const issues = [];
  const docType = typeof doc.type === "string" ? doc.type : "";
  const system = doc.system && typeof doc.system === "object"
    ? /** @type {Record<string, unknown>} */ (doc.system)
    : {};
  const npFlags = doc.flags && typeof doc.flags === "object" && (/** @type {Record<string, unknown>} */ (doc.flags)).neptunium
    ? /** @type {Record<string, unknown>} */ ((/** @type {Record<string, unknown>} */ (doc.flags)).neptunium)
    : {};
  const prop = typeof npFlags.prop === "string" ? npFlags.prop : "";
  const pairingStatus = typeof npFlags.pairingStatus === "string" ? npFlags.pairingStatus : "";
  const sourceRules = system.source && typeof system.source === "object"
    ? String((/** @type {Record<string, unknown>} */ (system.source)).rules ?? "")
    : "";

  const emit = (
    /** @type {number} */ rule,
    /** @type {string} */ detail,
    /** @type {{ severity?: "error" | "warning", field?: string, activityId?: string, effectId?: string }} */ extra = {},
  ) => {
    issues.push({
      rule,
      severity: extra.severity ?? "error",
      detail,
      ...(extra.field ? { field: extra.field } : {}),
      ...(extra.activityId ? { activityId: extra.activityId } : {}),
      ...(extra.effectId ? { effectId: extra.effectId } : {}),
    });
  };

  // Rule 50: Valid actor sizes & Size advancement sizes
  if (docType === "npc" || docType === "character") {
    const traits = system.traits && typeof system.traits === "object"
      ? /** @type {Record<string, unknown>} */ (system.traits)
      : {};
    if (traits.size !== undefined && (typeof traits.size !== "string" || !LINT_VALID_SIZES.has(traits.size))) {
      emit(50, `Invalid actor traits.size "${String(traits.size)}" (must be tiny/sm/med/lg/huge/grg).`, {
        field: "system.traits.size",
      });
    }

    // Rule 10: Scaling cantrip on actor with caster level 0 when source specifies caster level
    const embeddedItems = Array.isArray(doc.items) ? doc.items : [];
    const hasScalingCantrip = embeddedItems.some(it => {
      if (!it || typeof it !== "object" || (/** @type {Record<string, unknown>} */ (it)).type !== "spell") return false;
      const itSys = /** @type {Record<string, unknown>} */ ((/** @type {Record<string, unknown>} */ (it)).system ?? {});
      if (itSys.level !== 0) return false;
      const acts = itSys.activities && typeof itSys.activities === "object" ? Object.values(itSys.activities) : [];
      return acts.some(a =>
        Array.isArray(a?.damage?.parts) && a.damage.parts.some((/** @type {any} */ p) => Boolean(p?.scaling?.mode)),
      );
    });
    if (hasScalingCantrip) {
      const spellLv = (/** @type {any} */ (system.attributes))?.spell?.level;
      if (!spellLv || Number(spellLv) <= 0) {
        const scList = Array.isArray(sourceText?.spellcasting)
          ? sourceText.spellcasting
          : (Array.isArray(sourceRow?.spellcasting) ? sourceRow.spellcasting : []);
        const scHeaders = scList
          .map((/** @type {any} */ s) => extractRawPlainText(s?.headerEntries))
          .join(" ");
        const explicitCaster = /\d+\s*级施法者|\d+(?:st|nd|rd|th)-level spellcaster/i.test(scHeaders);
        emit(10, "Actor has scaling cantrip but attributes.spell.level is 0.", {
          severity: explicitCaster ? "error" : "warning",
          field: "system.attributes.spell.level",
        });
      }
    }
  }

  const advancements = Array.isArray(system.advancement) ? system.advancement : [];
  for (const adv of advancements) {
    if (!adv || typeof adv !== "object") continue;
    const advObj = /** @type {Record<string, unknown>} */ (adv);
    const cfg = advObj.configuration && typeof advObj.configuration === "object"
      ? /** @type {Record<string, unknown>} */ (advObj.configuration)
      : {};
    if (advObj.type === "Size" && Array.isArray(cfg.sizes)) {
      for (const sz of cfg.sizes) {
        if (typeof sz !== "string" || !LINT_VALID_SIZES.has(sz)) {
          emit(50, `Invalid Size advancement size "${String(sz)}".`, { field: "system.advancement" });
        }
      }
    }
    // Rule 53: ScaleValue identifier must be non-empty lowercase ASCII
    if (advObj.type === "ScaleValue") {
      const sIdent = typeof cfg.identifier === "string" ? cfg.identifier : "";
      if (!sIdent || !VALID_ASCII_ID_RE.test(sIdent)) {
        emit(53, `ScaleValue advancement has empty or invalid ASCII identifier "${sIdent}".`, {
          field: "system.advancement.configuration.identifier",
        });
      }
    }
  }

  const isRollTable = Array.isArray(doc.results) || prop === "table";
  const isJournalEntry = Array.isArray(doc.pages) || prop === "action" || prop === "condition";

  if (isRollTable) {
    if (typeof doc.formula !== "string" || !doc.formula.trim()) {
      emit(25, `RollTable "${String(doc.name ?? "")}" has empty roll formula.`, { field: "formula" });
    }
    const rows = Array.isArray(doc.results) ? doc.results : [];
    for (let i = 0; i < rows.length; i += 1) {
      const r = /** @type {Record<string, unknown>} */ (rows[i]);
      const rng = Array.isArray(r?.range) ? r.range : null;
      if (!rng || rng.length !== 2 || !Number.isInteger(rng[0]) || !Number.isInteger(rng[1]) || rng[0] > rng[1]) {
        emit(25, `RollTable "${String(doc.name ?? "")}" result[${i}] has invalid range ${JSON.stringify(rng)}.`, { field: `results.${i}.range` });
      }
    }
  }
  if (isJournalEntry) {
    if (docType) {
      emit(25, `Non-item rule entity "${String(doc.name ?? "")}" (${prop}) must be a JournalEntry, not typed document "${docType}".`, { field: "type" });
    }
    const pages = Array.isArray(doc.pages) ? doc.pages : [];
    if (pages.length === 0) {
      emit(25, `JournalEntry "${String(doc.name ?? "")}" has no pages.`, { field: "pages" });
    }
  }

  // Rule 53: Document system.identifier & subclass.classIdentifier
  if (!isRollTable && !isJournalEntry && docType !== "npc" && docType !== "character") {
    const sysIdent = typeof system.identifier === "string" ? system.identifier : "";
    const allowEmptyZhOnly = (docType === "spell" || Boolean(parentActor)) && pairingStatus === "zh-only" && !npFlags.englishName;
    if (!allowEmptyZhOnly) {
      if ((docType === "class" || docType === "subclass" || advancements.some((/** @type {any} */ a) => a?.type === "ScaleValue")) && !sysIdent) {
        emit(53, `Document "${String(doc.name ?? "")}" (${docType}) has empty system.identifier.`, {
          field: "system.identifier",
        });
      } else if (sysIdent && !VALID_ASCII_ID_RE.test(sysIdent)) {
        emit(53, `Document "${String(doc.name ?? "")}" has malformed system.identifier "${sysIdent}" (e.g. CJK residue or leading hyphen).`, {
          field: "system.identifier",
        });
      }
    }
    if (docType === "subclass") {
      const clsIdent = typeof system.classIdentifier === "string" ? system.classIdentifier : "";
      if (!clsIdent || !VALID_ASCII_ID_RE.test(clsIdent)) {
        emit(53, `Subclass "${String(doc.name ?? "")}" has empty or invalid system.classIdentifier "${clsIdent}".`, {
          field: "system.classIdentifier",
        });
      }
    }
  }

  // Rule 51: Core / system icon path authenticity
  const coreIcons = getCoreIconsSet();
  for (const { path, value } of collectCoreIconFields(doc)) {
    if (!coreIcons.has(value)) {
      emit(51, `Core/system icon path does not exist in Foundry V13 + dnd5e 5.3.3: "${value}".`, { field: path });
    }
  }

  // Rule 29: Missing or mystery-man icon on standalone physical items
  if (!parentActor && ["weapon", "equipment", "consumable", "tool", "container", "loot"].includes(docType)) {
    const img = typeof doc.img === "string" ? doc.img.trim() : "";
    if (!img || /(?:^|\/)(?:mystery-man|mystery-man-black|blank|placeholder)\.(?:svg|webp|png)$/i.test(img)) {
      emit(29, `Standalone ${docType} uses missing or placeholder icon "${img}".`, { field: "img" });
    }
  }

  // Rule 26: Raw JSON in system.requirements
  if (system.requirements !== undefined && system.requirements !== null && system.requirements !== "") {
    if (typeof system.requirements !== "string" || /^\s*(?:\[\s*[{"]|\{\s*")/.test(system.requirements)) {
      emit(26, `system.requirements contains raw unformatted JSON: "${String(system.requirements).slice(0, 60)}".`, {
        field: "system.requirements",
      });
    }
  }

  // Rule 32: Source item type A / AF must be consumable ammo with non-empty subtype
  const rawTypeCode = typeof sourceStats?.typeCode === "string"
    ? sourceStats.typeCode
    : (typeof sourceRow?.type === "string" ? sourceRow.type : "");
  if (rawTypeCode) {
    const rawTypePrefix = rawTypeCode.split("|")[0]?.trim().toUpperCase();
    if (rawTypePrefix === "A" || rawTypePrefix === "AF") {
      const sysType = system.type && typeof system.type === "object"
        ? /** @type {Record<string, unknown>} */ (system.type)
        : {};
      if (docType !== "consumable" || sysType.value !== "ammo" || !String(sysType.subtype ?? "").trim()) {
        emit(32, `Source item is ammunition (${rawTypePrefix}) but converted document lacks consumable ammo + subtype.`, {
          field: "system.type",
        });
      }
    }
  }

  // Walk all content strings for Rules 25, 30, 38, 41, 43, 44, 45, 46, 47, 56
  for (const { path, value } of collectContentStrings(doc)) {
    if (!value) continue;

    if (RAW_TAG_LEAK_RE.test(value)) {
      emit(25, `Unrendered 5etools/Plutonium tag leaked in "${path}": "${value.slice(0, 80)}".`, { field: path });
    }
    if (VIRTUAL_UUID_LEAK_RE.test(value)) {
      emit(25, `Private virtual UUID "Compendium.neptunium.*" leaked in "${path}": "${value.slice(0, 80)}".`, { field: path });
    }
    if (EXTERNAL_OR_PLUTONIUM_URL_RE.test(value)) {
      emit(30, `External URL or modules/plutonium path in "${path}": "${value.slice(0, 80)}".`, { field: path });
    }
    if (value.includes("@attributes.spelldc")) {
      emit(38, `Formula uses non-existent "@attributes.spelldc" (must be "@attributes.spell.dc") in "${path}".`, { field: path });
    }
    if (docType !== "spell" && /@item\.level\b/.test(value)) {
      emit(44, `Non-spell document uses "@item.level" in "${path}": "${value.slice(0, 60)}".`, { field: path });
    }
    if (/@details\.spellLevel\b/.test(value)) {
      emit(46, `Formula uses non-existent "@details.spellLevel" (summons use "@flags.dnd5e.summon.level") in "${path}".`, {
        field: path,
      });
    }
    if (COND_FN_RE.test(value) && /[@\d]/.test(value) && !/<[a-z]/i.test(value) && !path.includes("description")) {
      emit(41, `Formula uses unsupported Foundry conditional function in "${path}": "${value.slice(0, 60)}".`, { field: path });
    }
    if (ABILITY_SAVE_OBJ_RE.test(value)) {
      emit(47, `Formula uses object path "@abilities.<abl>.save" instead of ".save.value" in "${path}".`, { field: path });
    }
    if (checkBareFunctionDice(value)) {
      emit(45, `Function dice count missing outer parentheses (e.g. "(floor(...))d6") in "${path}": "${value.slice(0, 60)}".`, {
        field: path,
      });
    }
    if (DOUBLE_PREFIX_SCALE_RE.test(value)) {
      emit(56, `Double-prefixed @scale reference in "${path}": "${value.slice(0, 60)}".`, { field: path });
    }
    if (!path.includes("description") && value.includes("@scale.")) {
      SCALE_REF_RE.lastIndex = 0;
      for (const m of value.matchAll(SCALE_REF_RE)) {
        const ownerSlug = m[1];
        const scaleSlug = m[2];
        if (!scaleSlug) {
          emit(56, `Incomplete @scale reference "${m[0]}" missing scale identifier in "${path}".`, { field: path });
          continue;
        }
        if (scaleOwners) {
          const owners = scaleOwners.get(scaleSlug);
          if (owners && owners.size > 0 && !owners.has(ownerSlug) && !LINT_CORE_SCALES.has(`${ownerSlug}.${scaleSlug}`)) {
            emit(
              43,
              `Scale "${m[0]}" references wrong owner "${ownerSlug}"; defined on [${[...owners].sort().join(", ")}].`,
              {
                field: path,
                severity: npFlags.library === "third-party" ? "warning" : "error",
              },
            );
          }
        }
      }
    }
  }

  // ActiveEffect checks: Rules 21 & 23
  const effects = Array.isArray(doc.effects) ? doc.effects : [];
  for (const rawEff of effects) {
    if (!rawEff || typeof rawEff !== "object") continue;
    const eff = /** @type {Record<string, unknown>} */ (rawEff);
    const effId = typeof eff._id === "string" ? eff._id : "";
    const changes = Array.isArray(eff.changes) ? eff.changes : [];
    for (const ch of changes) {
      if (!ch || typeof ch !== "object") continue;
      const key = typeof (/** @type {Record<string, unknown>} */ (ch)).key === "string"
        ? String((/** @type {Record<string, unknown>} */ (ch)).key)
        : "";
      if (LEGACY_SENSE_CHANGE_RE.test(key)) {
        emit(23, `ActiveEffect uses legacy sense key "${key}" (must use "system.attributes.senses.ranges.<sense>").`, {
          effectId: effId,
          field: "effects.changes.key",
        });
      }
    }

    if (!eff.transfer) {
      const effText = `${String(eff.name ?? "")} ${String(eff.description ?? "")}`;
      const wantedTurn = detectExpectedTurnDeadline(effText);
      if (wantedTurn) {
        const special = /** @type {any} */ (eff.flags)?.dae?.specialDuration;
        const dur = eff.duration && typeof eff.duration === "object"
          ? /** @type {Record<string, unknown>} */ (eff.duration)
          : {};
        if (!Array.isArray(special) || !special.includes(wantedTurn)) {
          emit(21, `Effect "${String(eff.name ?? "")}" specifies turn boundary "${wantedTurn}" but lacks flags.dae.specialDuration.`, {
            effectId: effId,
          });
        } else if (dur.rounds !== null || dur.seconds !== null || dur.turns !== null) {
          emit(21, `Effect "${String(eff.name ?? "")}" sets DAE specialDuration alongside non-null rounds/seconds/turns.`, {
            effectId: effId,
          });
        }
      }
    }
  }

  // Spell concentration check (Rule 21) & innate/atwill scaling check (Rule 55)
  const activitiesObj = system.activities && typeof system.activities === "object" && !Array.isArray(system.activities)
    ? /** @type {Record<string, Record<string, unknown>>} */ (system.activities)
    : {};
  const activityList = Object.values(activitiesObj).filter(a => a && typeof a === "object");

  if (docType === "spell") {
    const rawDuration = Array.isArray(sourceStats?.duration) ? sourceStats.duration : sourceRow?.duration;
    if (Array.isArray(rawDuration) && rawDuration.some((/** @type {any} */ d) => d?.concentration === true)) {
      const props = Array.isArray(system.properties) ? system.properties : [];
      if (!props.includes("concentration")) {
        emit(21, "Source spell requires Concentration, but system.properties lacks 'concentration'.", {
          field: "system.properties",
        });
      }
    }

    const method = typeof system.method === "string" ? system.method : "spell";
    const spellLevel = typeof system.level === "number" ? system.level : 0;
    if (method === "innate" || method === "atwill") {
      for (const act of activityList) {
        const actId = typeof act._id === "string" ? act._id : "";
        const cons = /** @type {any} */ (act.consumption);
        if (cons?.scaling?.allowed === true) {
          emit(55, `${method} spell activity enables consumption.scaling.allowed (triggers getSpellSlotKey crash in dnd5e 5.3.3).`, {
            activityId: actId,
          });
        }
        if (cons?.spellSlot === true) {
          emit(55, `${method} spell activity leaves consumption.spellSlot = true.`, { activityId: actId });
        }
        if (method === "innate" || spellLevel > 0) {
          const dmgParts = /** @type {any[]} */ ((/** @type {any} */ (act.damage))?.parts ?? []);
          if (dmgParts.some(p => Boolean(p?.scaling?.mode))) {
            emit(55, `${method} spell retains upcast damage scaling.mode on activity "${actId}".`, { activityId: actId });
          }
        }
      }
    }
  }

  // Weapon base damage & range checks (Rules 3 & 16)
  if (docType === "weapon") {
    const baseDmg = /** @type {any} */ (system.damage)?.base;
    if (baseDmg && (baseDmg.number || baseDmg.custom?.formula)) {
      const bTypes = Array.isArray(baseDmg.types) ? baseDmg.types : [];
      if (bTypes.length === 0 || bTypes.some((/** @type {any} */ t) => !LINT_VALID_DAMAGE_AND_HEALING.has(t))) {
        emit(3, `Weapon base damage has missing or invalid damage types: ${JSON.stringify(bTypes)}.`, {
          field: "system.damage.base.types",
        });
      }
    }
    const rawWeaponRange = typeof sourceStats?.weapon?.range === "string"
      ? String(sourceStats.weapon.range)
      : (typeof sourceRow?.range === "string" ? sourceRow.range : "");
    if (rawWeaponRange && rawWeaponRange.includes("/")) {
      const [expShort, expLong] = rawWeaponRange.split("/").map((/** @type {string} */ s) => Number.parseInt(s.trim(), 10));
      const actualRange = /** @type {any} */ (system.range) ?? {};
      if (Number.isFinite(expShort) && actualRange.value !== expShort) {
        emit(16, `Weapon range.value (${actualRange.value}) disagrees with source range "${rawWeaponRange}".`, {
          field: "system.range.value",
        });
      }
      if (Number.isFinite(expLong) && actualRange.long !== expLong) {
        emit(16, `Weapon range.long (${actualRange.long}) disagrees with source range "${rawWeaponRange}".`, {
          field: "system.range.long",
        });
      }
    }
  }

  // Activity-level checks: Rules 3, 4, 6, 8, 9, 11, 18, 39, 49, 52, 54
  for (const act of activityList) {
    const actId = typeof act._id === "string" ? act._id : "";
    const actType = typeof act.type === "string" ? act.type : "";
    const actActivation = /** @type {any} */ (act.activation) ?? {};
    const cons = /** @type {any} */ (act.consumption) ?? {};
    const targets = Array.isArray(cons.targets) ? cons.targets : [];

    // Rule 3: Activity damage & healing types
    const dmgParts = Array.isArray((/** @type {any} */ (act.damage))?.parts)
      ? /** @type {any[]} */ ((/** @type {any} */ (act.damage)).parts)
      : [];
    for (const part of dmgParts) {
      if (!part) continue;
      const hasRoll = Boolean(part.number || part.bonus || part.custom?.formula);
      const types = Array.isArray(part.types) ? part.types : [];
      if (hasRoll && (types.length === 0 || types.some((/** @type {any} */ t) => !LINT_VALID_DAMAGE_AND_HEALING.has(t)))) {
        emit(3, `Activity damage part has missing or invalid damage types: ${JSON.stringify(types)}.`, {
          activityId: actId,
        });
      }
    }
    const healPart = /** @type {any} */ (act.healing);
    if (healPart && (healPart.number || healPart.bonus || healPart.custom?.formula)) {
      const hTypes = Array.isArray(healPart.types) ? healPart.types : [];
      if (hTypes.length === 0 || hTypes.some((/** @type {any} */ t) => t !== "healing" && t !== "temphp")) {
        emit(3, `Activity healing has missing or invalid healing types: ${JSON.stringify(hTypes)}.`, {
          activityId: actId,
        });
      }
    }

    // Rule 4: Explicit `otherActivityId` on all `attack` activities
    if (actType === "attack") {
      const otherId = act.otherActivityId;
      if (typeof otherId !== "string" || !otherId.trim()) {
        emit(4, `Attack activity lacks explicit otherActivityId (must be "none" or sibling activity _id).`, {
          activityId: actId,
        });
      } else if (otherId !== "none") {
        const linked = activitiesObj[otherId];
        if (!linked || !["save", "damage", "utility"].includes(String(linked.type ?? ""))) {
          emit(4, `Attack activity otherActivityId "${otherId}" does not reference a valid sibling save/damage/utility activity.`, {
            activityId: actId,
          });
        }
      }
    }

    // Rule 6: Secondary rider on leveled spell must not consume a spell slot
    if (docType === "spell" && (Number(system.level) || 0) > 0 && actActivation.type === "" && cons.spellSlot === true) {
      emit(6, "Secondary/rider activity on leveled spell has consumption.spellSlot = true.", { activityId: actId });
    }

    // Rule 11: `cast` activity prohibited on classFeature/subclassFeature & must have valid UUID
    if (actType === "cast") {
      if (prop === "classFeature" || prop === "subclassFeature") {
        emit(11, `Class/subclass feature carries a "cast" activity (freezes dnd5e 5.3.3 AdvancementManager on level-up).`, {
          activityId: actId,
        });
      }
      const castUuid = String((/** @type {any} */ (act.spell))?.uuid ?? "").trim();
      if (!FOUNDRY_UUID_CHECK_RE.test(castUuid)) {
        emit(11, `"cast" activity has missing or invalid spell.uuid "${castUuid}".`, { activityId: actId });
      }
    }

    // Rule 25: Summon/Transform `profiles[*].uuid` must be valid Foundry UUIDs (never `@creature[...]`)
    const profiles = Array.isArray((/** @type {any} */ (act)).profiles)
      ? /** @type {any[]} */ ((/** @type {any} */ (act)).profiles)
      : [];
    for (const prof of profiles) {
      if (!prof || typeof prof !== "object") continue;
      if (typeof prof.uuid === "string" && prof.uuid.trim() && !FOUNDRY_UUID_CHECK_RE.test(prof.uuid.trim())) {
        emit(25, `Activity profile carries invalid or Plutonium-private uuid "${prof.uuid}".`, {
          activityId: actId,
        });
      }
    }

    // Rule 18: Faction target filtering (`enemy` / `ally`) on manual target prompt
    const affType = (/** @type {any} */ (act.target))?.affects?.type;
    const tplType = (/** @type {any} */ (act.target))?.template?.type;
    const prompt = (/** @type {any} */ (act.target))?.prompt;
    const actRangeUnits = (/** @type {any} */ (act.range))?.units || (/** @type {any} */ (system.range))?.units;
    if ((affType === "enemy" || affType === "ally") && (prompt === true || !(tplType && actRangeUnits === "self"))) {
      emit(18, `Activity uses faction target filter "${affType}" with manual targeting (rejects neutral tokens in Midi-QOL).`, {
        activityId: actId,
        severity: "warning",
      });
    }

    // Consumption checks: Rules 8, 39, 49, 52, 54
    /** @type {Set<string>} */
    const seenConsumptionKeys = new Set();
    for (const t of targets) {
      if (!t || typeof t !== "object") continue;
      const cType = String(t.type ?? "");
      const cTarget = String(t.target ?? "").trim();

      if (cType === "spellSlots" && !/^[1-9]$/.test(cTarget)) {
        emit(39, `Invalid spellSlots consumption target "${cTarget}" (only 1..9 valid; pact uses attribute "spells.pact.value").`, {
          activityId: actId,
        });
      }
      if (cType === "activityUses" && cTarget && cTarget !== actId) {
        emit(52, `activityUses consumption specifies cross-activity target "${cTarget}" (dnd5e 5.3.3 only deducts own uses).`, {
          activityId: actId,
        });
      }
      if (cType === "itemUses" && !cTarget) {
        const itemMax = String((/** @type {any} */ (system.uses))?.max ?? "").trim();
        if (!itemMax || itemMax === "0") {
          emit(8, "Activity consumes own itemUses, but system.uses.max is empty or 0.", { activityId: actId });
        }
      }
      if (cType === "activityUses" && !cTarget) {
        const actMax = String((/** @type {any} */ (act.uses))?.max ?? "").trim();
        if (!actMax || actMax === "0") {
          emit(8, "Activity consumes own activityUses, but activity.uses.max is empty or 0.", { activityId: actId });
        }
      }
      if (cType === "itemUses") {
        if (sourceRules === "2024" && cTarget === "ki") {
          emit(54, '2024 rules item consumes legacy "ki" identifier instead of "monks-focus".', { activityId: actId });
        } else if (sourceRules === "2014" && cTarget === "monks-focus") {
          emit(54, '2014 rules item consumes 2024 "monks-focus" identifier instead of "ki".', { activityId: actId });
        }
        if (["focus-point", "focus-points", "ki-point", "ki-points", "sorcery-point", "sorcery-points", "superiority-die", "superiority-dice"].includes(cTarget)) {
          emit(13, `itemUses target "${cTarget}" uses unmapped Plutonium pointPool name instead of feature identifier.`, { activityId: actId });
        }
      }
      if (["itemUses", "activityUses", "attribute", "hitDice", "material"].includes(cType)) {
        const dupKey = `${cType}|${cTarget}`;
        if (seenConsumptionKeys.has(dupKey)) {
          emit(49, `Duplicate consumption target (${cType}:${cTarget || "self"}) on same activity; second overwrites first.`, {
            activityId: actId,
          });
        }
        seenConsumptionKeys.add(dupKey);
      }
    }
  }

  // Rule 9: NPC Legendary Resistance duplicate uses & Legendary Action multi-action cost
  if (parentActor) {
    const sourceNameText = extractRawPlainText(sourceText?.name ?? sourceRow?.name);
    const rawNameAndDisplay = `${sourceNameText} ${String(npFlags.rawEnglishName ?? "")} ${String(doc.name ?? "")}`;
    if (/传奇抗性|Legendary Resistance/i.test(rawNameAndDisplay)) {
      if (String((/** @type {any} */ (system.uses))?.max ?? "").trim()) {
        emit(9, "Legendary Resistance defines item uses.max alongside actor resources.legres.", {
          field: "system.uses.max",
        });
      }
    }
    const enCostHeader = String(npFlags.rawEnglishName || npFlags.englishName || "").trim();
    const authoritativeCostHeader = enCostHeader || rawNameAndDisplay;
    const legCostMatch = /(?:花费|消耗)\s*([23])\s*个?(?:传奇)?动作|Costs?\s*([23])\s*Actions?/i.exec(authoritativeCostHeader);
    if (legCostMatch) {
      const expectedCost = legCostMatch[1] ?? legCostMatch[2];
      for (const act of activityList) {
        if ((/** @type {any} */ (act.activation))?.type !== "legendary") continue;
        const ok = Array.isArray((/** @type {any} */ (act.consumption))?.targets)
          && (/** @type {any} */ (act.consumption)).targets.some(
            (/** @type {any} */ t) =>
              t?.type === "attribute"
              && (t.target === "resources.legact.value" || t.target === "resources.legact")
              && String(t.value) === expectedCost,
          );
        if (!ok) {
          emit(9, `Legendary Action specifies cost ${expectedCost}, but activity does not consume ${expectedCost} resources.legact.value.`, {
            activityId: typeof act._id === "string" ? act._id : "",
          });
        }
      }
    }
  }

  // Source-prose cross-checks for Rules 2 (half damage on save) & 8 (recharge/per-day missing consumption)
  if (sourceRow && activityList.length > 0) {
    const rawProse = extractRawPlainText(sourceText?.entries ?? sourceRow.entries);
    const saves = activityList.filter(a => a.type === "save");
    if (saves.length === 1 && rawProse) {
      const saveAct = saves[0];
      const saveDmg = /** @type {any} */ (saveAct.damage);
      const hasSaveParts = Array.isArray(saveDmg?.parts) && saveDmg.parts.length > 0;
      const proseHalf = /成功[^。；.]{0,16}(?:伤害(?:值)?减半|一半(?:的)?伤害|(?<!速度)减半)|on a successful save[^.]{0,35}(?:half as much damage|the damage is halved|takes? half (?:as much )?damage)/i.test(rawProse);
      const proseNoDmg = /成功[^。；.]{0,20}(?:无伤害|不受伤害)|on a successful save[^.]{0,30}no damage/i.test(rawProse);
      if (hasSaveParts && proseHalf && saveDmg.onSave !== "half") {
        emit(2, 'Source prose specifies half damage on a successful save, but save.damage.onSave is not "half".', {
          activityId: String(saveAct._id ?? ""),
        });
      } else if (hasSaveParts && proseNoDmg && !proseHalf && saveDmg.onSave === "half") {
        emit(2, 'Source prose specifies no damage on a successful save, but save.damage.onSave is "half".', {
          activityId: String(saveAct._id ?? ""),
        });
      }
    }

    const rawHeader = `${extractRawPlainText(sourceText?.name ?? sourceRow.name)} ${String(doc.name ?? "")}`;
    if (!/传奇抗性|Legendary Resistance/i.test(rawHeader)) {
      const hasRechargeOrDaily = /\{@recharge\b|（\d+\s*\/\s*(?:日|短休|长休)）|\(\d+\/(?:Day|Short Rest|Long Rest)\)/i.test(rawHeader);
      if (hasRechargeOrDaily) {
        const anyConsumesUses = activityList.some(a =>
          Array.isArray((/** @type {any} */ (a.consumption))?.targets)
          && (/** @type {any} */ (a.consumption)).targets.some((/** @type {any} */ t) => t?.type === "itemUses" || t?.type === "activityUses"),
        );
        if (!anyConsumesUses) {
          emit(8, `Header "${rawHeader.trim()}" specifies Recharge or X/Day limit, but no activity consumes uses.`);
        }
      }
    }
  }

  return issues;
}

/**
 * Build a corpus-wide `scaleIdentifier -> Set<ownerIdentifier>` index from converted documents (Rule 43).
 * @param {Iterable<Record<string, unknown>>} documents
 * @returns {Map<string, Set<string>>}
 */
export function buildCorpusScaleOwnerIndex(documents) {
  /** @type {Map<string, Set<string>>} */
  const index = new Map();
  for (const doc of documents) {
    if (!doc || typeof doc !== "object") continue;
    const sys = doc.system && typeof doc.system === "object"
      ? /** @type {Record<string, unknown>} */ (doc.system)
      : {};
    const ownerIdent = typeof sys.identifier === "string" ? sys.identifier.trim() : "";
    if (!ownerIdent) continue;
    const advs = Array.isArray(sys.advancement) ? sys.advancement : [];
    for (const adv of advs) {
      if (!adv || typeof adv !== "object" || (/** @type {any} */ (adv)).type !== "ScaleValue") continue;
      const scaleIdent = String((/** @type {any} */ (adv)).configuration?.identifier ?? "").trim();
      if (!scaleIdent) continue;
      let owners = index.get(scaleIdent);
      if (!owners) {
        owners = new Set();
        index.set(scaleIdent, owners);
      }
      owners.add(ownerIdent);
    }
  }
  return index;
}

/**
 * Lint a full batch/corpus of converted standalone documents (including embedded `items` on Actors).
 * @param {ReadonlyArray<{
 *   document: Record<string, unknown>,
 *   sourceRow?: Record<string, unknown> | null,
 *   embeddedSourceByItemId?: ReadonlyMap<string, Record<string, unknown>> | null,
 * }>} entries
 * @returns {{
 *   totalDocuments: number,
 *   totalEmbeddedItems: number,
 *   errorCount: number,
 *   warningCount: number,
 *   countsByRule: Record<string, { errors: number, warnings: number }>,
 *   reports: CorpusLintDocumentReport[],
 * }}
 */
export function lintConvertedCorpus(entries) {
  const scaleOwners = buildCorpusScaleOwnerIndex(entries.map(e => e.document));
  let totalDocuments = 0;
  let totalEmbeddedItems = 0;
  let errorCount = 0;
  let warningCount = 0;
  /** @type {Record<string, { errors: number, warnings: number }>} */
  const countsByRule = {};
  /** @type {CorpusLintDocumentReport[]} */
  const reports = [];

  const recordIssues = (
    /** @type {string} */ docName,
    /** @type {string} */ docType,
    /** @type {string | undefined} */ key,
    /** @type {string | undefined} */ actorName,
    /** @type {CorpusLintIssue[]} */ issues,
  ) => {
    if (!issues.length) return;
    for (const issue of issues) {
      const rk = String(issue.rule);
      if (!countsByRule[rk]) countsByRule[rk] = { errors: 0, warnings: 0 };
      if (issue.severity === "error") {
        errorCount += 1;
        countsByRule[rk].errors += 1;
      } else {
        warningCount += 1;
        countsByRule[rk].warnings += 1;
      }
    }
    reports.push({
      docName,
      docType,
      ...(key ? { key } : {}),
      ...(actorName ? { actorName } : {}),
      issues,
    });
  };

  for (const entry of entries) {
    const doc = entry.document;
    if (!doc || typeof doc !== "object") continue;
    totalDocuments += 1;
    const np = /** @type {any} */ (doc.flags)?.neptunium;
    const docKey = typeof np?.key === "string" ? np.key : undefined;
    const topIssues = lintSingleDocument(doc, {
      sourceRow: entry.sourceRow ?? null,
      parentActor: null,
      scaleOwners,
    });
    recordIssues(String(doc.name ?? ""), String(doc.type ?? ""), docKey, undefined, topIssues);

    if (Array.isArray(doc.items)) {
      for (const sub of doc.items) {
        if (!sub || typeof sub !== "object") continue;
        totalEmbeddedItems += 1;
        const subObj = /** @type {Record<string, unknown>} */ (sub);
        const subId = typeof subObj._id === "string" ? subObj._id : "";
        const subSource = entry.embeddedSourceByItemId?.get(subId) ?? null;
        const subIssues = lintSingleDocument(subObj, {
          sourceRow: subSource,
          parentActor: doc,
          scaleOwners,
        });
        recordIssues(
          String(subObj.name ?? ""),
          String(subObj.type ?? ""),
          docKey,
          String(doc.name ?? ""),
          subIssues,
        );
      }
    }
  }

  return {
    totalDocuments,
    totalEmbeddedItems,
    errorCount,
    warningCount,
    countsByRule,
    reports,
  };
}
