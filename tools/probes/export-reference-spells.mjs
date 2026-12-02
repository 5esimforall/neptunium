// @ts-check

/**
 * Read-only Foundry V13 browser console helper to export spell documents from mounted official
 * compendium packs into a JSON file suitable for `node tools/audit-spells.mjs --reference-json <file>`.
 * Never modifies world or compendium documents.
 */

export const DEFAULT_OFFICIAL_SPELL_PACKS = Object.freeze([
  "dnd-players-handbook.spells",
  "dnd-heroes-faerun.options",
  "dnd-forge-artificer.options",
  "dnd-ravenloft-horrors-within.options",
  "dnd-arcana-unleashed.spells",
  "dnd5e.spells24",
  "dnd5e.spells",
  "dnd-tashas-cauldron.tcoe-character-options",
]);

const OFFICIAL_2014_PACKS = new Set([
  "dnd5e.spells",
  "dnd-tashas-cauldron.tcoe-character-options",
]);

const OFFICIAL_2024_PACKS = new Set([
  "dnd-players-handbook.spells",
  "dnd-heroes-faerun.options",
  "dnd-forge-artificer.options",
  "dnd-ravenloft-horrors-within.options",
  "dnd-arcana-unleashed.spells",
  "dnd5e.spells24",
]);

/**
 * Infer a concrete rules edition (`"2014"` | `"2024"` | `""`) from a spell object and its compendium ID.
 * @param {Record<string, any>} docObj
 * @param {string} packId
 * @returns {"2014" | "2024" | ""}
 */
function resolvePackSpellEdition(docObj, packId) {
  const sysRules = String(docObj?.system?.source?.rules ?? "").trim();
  if (sysRules === "2014" || sysRules === "2024") return sysRules;
  if (OFFICIAL_2014_PACKS.has(packId)) return "2014";
  if (OFFICIAL_2024_PACKS.has(packId)) return "2024";
  return "";
}

/**
 * Strip transient Foundry fields and serialize a plain spell snapshot for offline auditing.
 * @param {unknown} rawDoc
 * @param {string} packId
 * @returns {Record<string, unknown> | null}
 */
function serializeReferenceSpell(rawDoc, packId) {
  if (!rawDoc || typeof rawDoc !== "object") return null;
  const maybeModel = /** @type {{ toObject?: () => unknown }} */ (rawDoc);
  const plain = typeof maybeModel.toObject === "function" ? maybeModel.toObject() : rawDoc;
  if (!plain || typeof plain !== "object" || Array.isArray(plain)) return null;

  const cloned = structuredClone(/** @type {Record<string, any>} */ (plain));
  if (cloned.type !== "spell") return null;

  delete cloned._stats;
  delete cloned.ownership;
  delete cloned.folder;
  delete cloned.sort;

  return {
    ...cloned,
    _referencePack: packId,
    _referenceEdition: resolvePackSpellEdition(cloned, packId),
  };
}

/**
 * Export spell documents from mounted Foundry compendium packs (`game.packs`).
 * @param {{
 *   packIds?: readonly string[],
 *   onlyOfficial?: boolean,
 *   triggerDownload?: boolean,
 *   filename?: string,
 *   packs?: unknown,
 *   saveDataToFile?: (data: string, contentType: string, filename: string) => void,
 * }} [options]
 * @returns {Promise<{
 *   schemaVersion: 1,
 *   exportedAt: string,
 *   packs: string[],
 *   count: number,
 *   spells: Record<string, unknown>[],
 * }>}
 */
export async function exportReferenceSpellsFromPacks(options = {}) {
  const {
    packIds,
    onlyOfficial = true,
    triggerDownload = true,
    filename = "foundry-reference-spells.json",
    packs = typeof game !== "undefined" ? game.packs : undefined,
    saveDataToFile = typeof foundry !== "undefined" && typeof foundry.utils?.saveDataToFile === "function"
      ? (/** @type {string} */ data, /** @type {string} */ type, /** @type {string} */ file) =>
          foundry.utils.saveDataToFile(data, type, file)
      : undefined,
  } = options;

  if (!packs || typeof packs !== "object") {
    throw new Error("Foundry game.packs is not available in this context.");
  }

  const wantedPackIds = Array.isArray(packIds) && packIds.length > 0
    ? new Set(packIds)
    : (onlyOfficial ? new Set(DEFAULT_OFFICIAL_SPELL_PACKS) : null);

  /** @type {Array<{ collection?: string, documentName?: string, getDocuments?: () => Promise<unknown[]> }>} */
  const packList = [];
  if (Array.isArray(packs)) {
    packList.push(...packs);
  } else {
    const iterable = /** @type {{ [Symbol.iterator]?: () => Iterator<any> }} */ (packs);
    if (typeof iterable[Symbol.iterator] === "function") {
      packList.push(.../** @type {Iterable<any>} */ (packs));
    } else {
      packList.push(...Object.values(packs));
    }
  }

  /** @type {string[]} */
  const exportedPacks = [];
  /** @type {Record<string, unknown>[]} */
  const spells = [];

  for (const pack of packList) {
    const packId = String(pack?.collection ?? "").trim();
    if (!packId || pack?.documentName !== "Item") continue;
    if (wantedPackIds && !wantedPackIds.has(packId)) continue;
    if (typeof pack.getDocuments !== "function") continue;

    const docs = await pack.getDocuments();
    let packSpellCount = 0;
    for (const doc of docs) {
      const serialized = serializeReferenceSpell(doc, packId);
      if (serialized) {
        spells.push(serialized);
        packSpellCount += 1;
      }
    }
    if (packSpellCount > 0) {
      exportedPacks.push(packId);
    }
  }

  const payload = {
    schemaVersion: /** @type {const} */ (1),
    exportedAt: new Date().toISOString(),
    packs: exportedPacks,
    count: spells.length,
    spells,
  };

  if (triggerDownload && typeof saveDataToFile === "function") {
    saveDataToFile(JSON.stringify(payload, null, 2), "application/json", filename);
  }

  return payload;
}
