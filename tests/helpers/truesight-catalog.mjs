import { buildVirtualCompendiumUuid } from "../../module/scripts/domain/ecosystem.mjs";

const UNI_PREFIX_TO_PROP = {
  spell: "spell",
  monster: "monster",
  item: "item",
  "base-item": "item",
  "magic-variant": "item",
  feat: "feat",
  class: "class",
  subclass: "subclass",
  "class-feature": "classFeature",
  "subclass-feature": "subclassFeature",
  species: "race",
  subspecies: "race",
  background: "background",
  "optional-feature": "optionalfeature",
  optfeature: "optionalfeature",
  action: "action",
  condition: "condition",
  disease: "condition",
  status: "condition",
  reward: "reward",
  object: "object",
  vehicle: "vehicle",
  "vehicle-upgrade": "vehicle",
  facility: "bastion",
  deck: "deck",
  card: "deck",
  table: "table",
};

function seedToVirtualUuid(seed) {
  if (typeof seed !== "string") return seed;
  if (seed.startsWith("Compendium.") || seed.startsWith("Item.") || seed.startsWith("Actor.")) {
    return seed;
  }
  if (seed.includes("|")) {
    return buildVirtualCompendiumUuid(seed.split("|")[0], seed);
  }
  if (seed.includes(":")) {
    const prefix = seed.split(":")[0];
    const prop = UNI_PREFIX_TO_PROP[prefix] ?? prefix;
    return buildVirtualCompendiumUuid(prop, seed);
  }
  return seed;
}

/** Explicit projection fixture, not an identity matcher. Scoped reads expand groups, not entries. */
export function catalogFixture(groups, status = "ready") {
  const byUuid = new Map();
  const records = new Map();
  for (const [seed, rules, ...peers] of groups) {
    const uuid = seedToVirtualUuid(seed);
    const key = `group:${uuid}`;
    const members = [uuid, ...peers];
    records.set(key, { key, rules, members });
    for (const member of members) byUuid.set(member, { uuid: member, status: "member", key, rules });
  }
  const calls = [];
  return {
    calls,
    getStatus: () => ({ status }),
    getMember: uuid => byUuid.get(uuid) ?? { uuid, key: null, status: "not-indexed" },
    read(uuids) {
      calls.push([...uuids]);
      const entries = new Map(uuids.map(uuid => [uuid, this.getMember(uuid)]));
      const keys = new Set([...entries.values()].map(e => e.key).filter(Boolean));
      return { status, entries, groups: new Map([...keys].map(key => [key, records.get(key)])) };
    },
  };
}
