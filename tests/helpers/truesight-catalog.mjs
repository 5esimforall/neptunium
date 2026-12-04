import { buildVirtualCompendiumUuid } from "../../module/scripts/domain/ecosystem.mjs";

/** Explicit v1 projection fixture, not an identity matcher. Scoped reads expand groups, not entries. */
export function catalogFixture(groups, status = "ready") {
  const byUuid = new Map();
  const records = new Map();
  for (const [seed, rules, ...peers] of groups) {
    const uuid = seed.includes("|") ? buildVirtualCompendiumUuid(seed.split("|")[0], seed) : seed;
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
