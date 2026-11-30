import test from "node:test";
import assert from "node:assert/strict";

import {
  assertSafeVerificationWorld,
  canonicalizeDocumentForDiff,
  patchAdvancementAutomaticApplication,
  runLiveVerificationSuite,
  verifyActivityEvaluation,
  verifyAdvancementLevelUp,
  verifyDataModelPreservation,
} from "../module/scripts/runtime/live-verification.mjs";

/**
 * Install a mock Foundry V13 + `dnd5e` `5.3.x` runtime environment for unit testing `live-verification.mjs`.
 */
function withMockFoundryEnv(fn, { worldId = "5r-test", isGM = true, stripOnServerPersist = false } = {}) {
  const prevKeys = ["game", "foundry", "Folder", "Item", "Actor", "CONFIG", "Roll", "Hooks", "dnd5e"];
  const saved = new Map(prevKeys.map(k => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));

  let nextIdNum = 1;
  const makeId = prefix => `${prefix}${String(nextIdNum++).padStart(12, "0")}`.slice(0, 16);

  const createdFolders = new Set();
  const worldItems = new Map();
  const worldActors = new Map();
  const hookListeners = new Map();

  class MockFolder {
    constructor(data) {
      this.id = makeId("Fld");
      this.name = data.name;
      this.type = data.type;
    }
    static async create(data) {
      const f = new MockFolder(data);
      createdFolders.add(f.id);
      return f;
    }
    async delete() {
      createdFolders.delete(this.id);
    }
  }

  class MockItem {
    constructor(data) {
      const cloned = structuredClone(data);
      this.id = cloned._id ?? makeId("Itm");
      cloned._id = this.id;
      this.uuid = `Item.${this.id}`;
      this.name = cloned.name;
      this.type = cloned.type;
      this.img = cloned.img ?? "icons/svg/item-bag.svg";
      this.system = cloned.system ?? {};
      this.identifier = this.system.identifier ?? "";
      this.effects = cloned.effects ?? [];
      this.flags = cloned.flags ?? {};
      this._raw = cloned;
    }

    toObject() {
      return structuredClone({
        _id: this.id,
        name: this.name,
        type: this.type,
        img: this.img,
        system: this.system,
        effects: this.effects,
        flags: this.flags,
        _stats: { coreVersion: "13.351" },
        ownership: { default: 0 },
      });
    }

    async update(patch) {
      for (const [k, v] of Object.entries(patch)) {
        if (k === "system.uses.spent" && this.system.uses) {
          this.system.uses.spent = Number(v);
        }
      }
      return this;
    }

    static async createDocuments(list) {
      return list.map(raw => {
        const cloned = structuredClone(raw);
        if (stripOnServerPersist && cloned.system?.activities) {
          cloned.system.activities = {};
        }
        const doc = new MockItem(cloned);
        // Server adds flags.dnd5e.riders default on save
        doc.flags.dnd5e = { ...(doc.flags.dnd5e ?? {}), riders: { activity: [], effect: [] } };
        worldItems.set(doc.id, doc);
        return doc;
      });
    }

    static async deleteDocuments(ids) {
      for (const id of ids) worldItems.delete(id);
    }
  }

  function hydrateLiveActivity(actRaw, ownerItem, ownerActor) {
    const act = structuredClone(actRaw);
    act.id = act._id;
    if (act.save?.dc) {
      act.save.dc.value = act.save.dc.formula === "0" ? 0 : 15;
    }
    if (act.check?.dc?.formula) {
      act.check.dc.value = act.check.dc.formula === "0" ? 0 : 14;
    }
    if (act.type === "attack") {
      act.labels = { toHit: act.attack?.bonus === "NaN" ? "+NaN" : "+7" };
    }
    if (act.uses && act.uses.max) {
      const maxN = Number(act.uses.max) || 1;
      act.uses.value = maxN - Number(act.uses.spent ?? 0);
    }
    act.getRollData = () => ({ mod: 3, prof: 2, scaling: 1 });
    act.getDamageConfig = () => {
      const parts = act.damage?.parts?.length ? act.damage.parts : (act.healing ? [act.healing] : []);
      return {
        rolls: parts.map(p => ({
          parts: [p.custom?.enabled ? p.custom.formula : `${p.number ?? 1}d${p.denomination ?? 6}${p.bonus ? ` + ${p.bonus}` : ""}`],
          data: act.getRollData(),
          options: {
            type: p.types?.[0],
            types: p.types ?? [],
          },
        })),
      };
    };
    act._prepareUsageConfig = () => ({});
    act._prepareUsageUpdates = async (_cfg, { returnErrors } = {}) => {
      const errs = [];
      if (act.consumption?.spellSlot) {
        const slotVal = ownerActor.system?.spells?.spell1?.value ?? 0;
        if (slotVal <= 0) errs.push({ message: "No spell slots available" });
      }
      for (const t of act.consumption?.targets ?? []) {
        if (t.type === "attribute" && t.target === "spells.pact.value") {
          if ((ownerActor.system?.spells?.pact?.value ?? 0) <= 0) errs.push({ message: "No pact slots" });
        }
        if (t.type === "itemUses") {
          const tgtItem = t.target
            ? [...ownerActor.items.values()].find(x => x.id === t.target || x.identifier === t.target)
            : ownerItem;
          const rem = Number(tgtItem?.system?.uses?.max ?? 0) - Number(tgtItem?.system?.uses?.spent ?? 0);
          if (!tgtItem || rem < Number(t.value ?? 1)) {
            errs.push({ message: `Insufficient itemUses on ${t.target || "self"}` });
          }
        }
      }
      return returnErrors ? errs : {};
    };
    act.consume = async () => {
      for (const t of act.consumption?.targets ?? []) {
        if (t.type === "itemUses") {
          const tgtItem = t.target
            ? [...ownerActor.items.values()].find(x => x.id === t.target || x.identifier === t.target)
            : ownerItem;
          if (!tgtItem) throw new Error(`Missing target item ${t.target}`);
          tgtItem.system.uses.spent = Number(tgtItem.system.uses.spent ?? 0) + Number(t.value ?? 1);
          tgtItem.system.uses.value = Number(tgtItem.system.uses.max ?? 0) - tgtItem.system.uses.spent;
        }
      }
      return true;
    };
    return act;
  }

  class MockActor {
    constructor(data) {
      const cloned = structuredClone(data);
      this.id = cloned._id ?? makeId("Act");
      this.name = cloned.name;
      this.type = cloned.type;
      this.system = cloned.system ?? {};
      this.system.spells = this.system.spells ?? {
        pact: { value: 0, override: null },
        spell1: { value: 0, override: null },
      };
      this.effects = cloned.effects ?? [];
      this.flags = cloned.flags ?? {};
      this._preparationWarnings = cloned._preparationWarnings ?? [];
      this._rawItems = cloned.items ?? [];
      this.items = new Map();
      this._rebuildOwnedItems();
    }

    _rebuildOwnedItems() {
      this.items.clear();
      for (const rawIt of this._rawItems) {
        const it = new MockItem(rawIt);
        if (it.system?.uses?.max) {
          it.system.uses.value = (Number(it.system.uses.max) || 5) - Number(it.system.uses.spent ?? 0);
        }
        const liveMap = new Map();
        for (const [aId, aRaw] of Object.entries(it.system?.activities ?? {})) {
          liveMap.set(aId, hydrateLiveActivity(aRaw, it, this));
        }
        it.system.activities = liveMap;
        const origUpdate = it.update.bind(it);
        it.update = async patch => {
          await origUpdate(patch);
          if (it.system?.uses?.max) {
            it.system.uses.value = (Number(it.system.uses.max) || 5) - Number(it.system.uses.spent ?? 0);
          }
          return it;
        };
        this.items.set(it.id, it);
      }
      Object.defineProperty(this.items, "contents", {
        get: () => [...this.items.values()],
        configurable: true,
      });
    }

    async createEmbeddedDocuments(_type, list) {
      const created = [];
      for (const raw of list) {
        const copy = structuredClone(raw);
        copy._id = copy._id ?? makeId("Emb");
        this._rawItems.push(copy);
        this._rebuildOwnedItems();
        created.push(this.items.get(copy._id));
      }
      return created;
    }

    async deleteEmbeddedDocuments(_type, ids) {
      const drop = new Set(ids);
      this._rawItems = this._rawItems.filter(i => !drop.has(i._id));
      this._rebuildOwnedItems();
    }

    async update(patch) {
      for (const [dotKey, val] of Object.entries(patch)) {
        const parts = dotKey.split(".");
        let cur = this;
        for (let i = 0; i < parts.length - 1; i += 1) {
          cur[parts[i]] = cur[parts[i]] ?? {};
          cur = cur[parts[i]];
        }
        cur[parts[parts.length - 1]] = val;
      }
      this._rebuildOwnedItems();
      return this;
    }

    toObject() {
      return structuredClone({
        _id: this.id,
        name: this.name,
        type: this.type,
        system: this.system,
        items: this._rawItems,
        effects: this.effects,
        flags: this.flags,
        _stats: { coreVersion: "13.351" },
        ownership: { default: 0 },
      });
    }

    async delete() {
      worldActors.delete(this.id);
    }

    static async create(data) {
      const a = new MockActor(data);
      worldActors.set(a.id, a);
      return a;
    }

    static async createDocuments(list) {
      return list.map(d => {
        const a = new MockActor(d);
        worldActors.set(a.id, a);
        return a;
      });
    }

    static async deleteDocuments(ids) {
      for (const id of ids) worldActors.delete(id);
    }
  }

  class MockRoll {
    constructor(formula) {
      this.formula = String(formula);
      this.total = /NaN|bad_formula/.test(this.formula) ? Number.NaN : 12;
    }
    async evaluate() {
      if (this.formula.includes("SYNTAX_ERR")) {
        throw new Error(`Invalid roll formula: ${this.formula}`);
      }
      return this;
    }
  }

  function makeAdvProto(initialFn) {
    const proto = {};
    if (initialFn) proto.automaticApplicationValue = initialFn;
    return { documentClass: { prototype: proto } };
  }

  const origTraitFn = async function () {
    return { chosen: ["ath"] };
  };

  const advTypes = {
    HitPoints: makeAdvProto(null),
    ItemGrant: makeAdvProto(null),
    ItemChoice: makeAdvProto(null),
    Subclass: makeAdvProto(null),
    AbilityScoreImprovement: makeAdvProto(null),
    Trait: makeAdvProto(origTraitFn),
    ScaleValue: makeAdvProto(null),
    Size: makeAdvProto(null),
  };

  globalThis.game = {
    world: { id: worldId },
    user: { isGM },
  };
  globalThis.foundry = {
    utils: {
      deepClone: v => structuredClone(v),
    },
  };
  globalThis.Folder = MockFolder;
  globalThis.Item = MockItem;
  globalThis.Actor = MockActor;
  globalThis.Roll = MockRoll;
  globalThis.CONFIG = {
    Dice: { DamageRoll: MockRoll },
    DND5E: { advancementTypes: advTypes },
  };
  globalThis.Hooks = {
    once(event, cb) {
      hookListeners.set(event, cb);
    },
    callAll(event, payload) {
      const cb = hookListeners.get(event);
      if (cb) {
        hookListeners.delete(event);
        cb(payload);
      }
    },
  };

  // Mock AdvancementManager simulating real level 1 -> 20 & level-down grant application
  globalThis.dnd5e = {
    applications: {
      advancement: {
        AdvancementManager: {
          forNewItem(actor, clsObj) {
            return {
              steps: [{ type: "forward" }],
              async render() {
                const copy = structuredClone(clsObj);
                copy.system = copy.system ?? {};
                copy.system.levels = 1;
                await actor.createEmbeddedDocuments("Item", [copy]);
                await applyLevelAdvancements(actor, copy, 1);
                globalThis.Hooks.callAll("dnd5e.advancementManagerComplete", {});
              },
            };
          },
          forLevelChange(actor, clsId, delta) {
            return {
              steps: [{ type: delta > 0 ? "forward" : "reverse" }],
              async render() {
                const rawCls = actor._rawItems.find(i => i._id === clsId);
                const prevLv = Number(rawCls.system.levels ?? 1);
                const nextLv = prevLv + delta;
                rawCls.system.levels = nextLv;
                if (delta > 0) {
                  await applyLevelAdvancements(actor, rawCls, nextLv);
                  const rawSub = actor._rawItems.find(i => i.type === "subclass");
                  if (rawSub) await applyLevelAdvancements(actor, rawSub, nextLv);
                } else {
                  // Reverse grants granted at `prevLv`
                  const toDrop = actor._rawItems
                    .filter(i => i.flags?.dnd5e?.grantedAtLevel === prevLv)
                    .map(i => i._id);
                  if (toDrop.length > 0) {
                    await actor.deleteEmbeddedDocuments("Item", toDrop);
                  }
                }
                actor._rebuildOwnedItems();
                globalThis.Hooks.callAll("dnd5e.advancementManagerComplete", {});
              },
            };
          },
        },
      },
    },
  };

  async function applyLevelAdvancements(actor, ownerDoc, level) {
    for (const adv of ownerDoc.system?.advancement ?? []) {
      if (adv.level !== level) continue;
      if (adv.type === "Subclass") {
        const subVal = await advTypes.Subclass.documentClass.prototype.automaticApplicationValue.call({ actor }, level);
        const subId = String(subVal?.uuid ?? "").replace(/^Item\./, "");
        const subWorldDoc = worldItems.get(subId);
        if (subWorldDoc) {
          const subObj = subWorldDoc.toObject();
          subObj.flags = { ...(subObj.flags ?? {}), dnd5e: { grantedAtLevel: level } };
          await actor.createEmbeddedDocuments("Item", [subObj]);
          await applyLevelAdvancements(actor, subObj, level);
        }
      } else if (adv.type === "ItemGrant") {
        const grantVal = await advTypes.ItemGrant.documentClass.prototype.automaticApplicationValue.call(
          { actor, configuration: adv.configuration },
          level,
        );
        for (const uuid of grantVal.selected ?? []) {
          const docId = String(uuid).replace(/^Item\./, "");
          const srcDoc = worldItems.get(docId);
          if (srcDoc) {
            const obj = srcDoc.toObject();
            obj.flags = { ...(obj.flags ?? {}), dnd5e: { grantedAtLevel: level } };
            await actor.createEmbeddedDocuments("Item", [obj]);
          }
        }
      }
    }
  }

  return Promise.resolve()
    .then(() => fn({ createdFolders, worldItems, worldActors, advTypes, origTraitFn }))
    .finally(() => {
      for (const [k, desc] of saved.entries()) {
        if (desc) Object.defineProperty(globalThis, k, desc);
        else delete globalThis[k];
      }
    });
}

test("assertSafeVerificationWorld guards live campaigns and non-GM sessions", async () => {
  await withMockFoundryEnv(async () => {
    assert.equal(assertSafeVerificationWorld(), "5r-test");
  }, { worldId: "5r-test", isGM: true });

  await withMockFoundryEnv(async () => {
    assert.throws(() => assertSafeVerificationWorld(), /Refusing to run/);
    assert.equal(assertSafeVerificationWorld({ allowWorldId: "campaign-prod" }), "campaign-prod");
  }, { worldId: "campaign-prod", isGM: true });

  await withMockFoundryEnv(async () => {
    assert.throws(() => assertSafeVerificationWorld(), /GM permissions/);
  }, { worldId: "5r-test", isGM: false });
});

test("verifyDataModelPreservation passes clean documents, catches stripped fields, and cleans up temp folders", async () => {
  const sampleItem = {
    name: "火球术",
    type: "spell",
    img: "icons/magic/fire/projectile-fireball-smoke-strong-orange.webp",
    system: {
      identifier: "fireball",
      level: 3,
      activities: {
        ActFireball00001: {
          _id: "ActFireball00001",
          type: "save",
          name: "Save",
          activation: { type: "action", value: 1, condition: "", override: false },
          consumption: { scaling: { allowed: false, max: "" }, spellSlot: true, targets: [] },
          save: { ability: ["dex"], dc: { calculation: "spellcasting", formula: "" } },
          damage: { onSave: "half", parts: [{ number: 8, denomination: 6, bonus: "", types: ["fire"], custom: { enabled: false, formula: "" } }] },
        },
      },
    },
    effects: [{ _id: "EffFireball00001", name: "Burn" }],
    flags: { neptunium: { key: "spell|xphb|fireball", rulesEdition: "2024" } },
  };

  assert.deepEqual(
    canonicalizeDocumentForDiff([{ _id: "b", v: 2 }, { _id: "a", v: 1 }]),
    { a: { _id: "a", v: 1 }, b: { _id: "b", v: 2 } },
  );

  // Positive run
  await withMockFoundryEnv(async ({ createdFolders, worldItems, worldActors }) => {
    const res = await verifyDataModelPreservation({ items: [sampleItem], actors: [] });
    assert.equal(res.checkedItems, 1);
    assert.equal(res.mismatches.length, 0);
    assert.equal(createdFolders.size, 0, "Temp folders must be deleted");
    assert.equal(worldItems.size, 0, "Temp items must be deleted");
    assert.equal(worldActors.size, 0);
  });

  // Negative run: simulated DataModel field loss on persistence
  await withMockFoundryEnv(async ({ createdFolders, worldItems }) => {
    const res = await verifyDataModelPreservation({ items: [sampleItem] });
    assert.equal(res.mismatches.length, 1);
    assert.ok(res.mismatches[0].diffs.some(d => d.includes("activities")));
    assert.equal(createdFolders.size, 0);
    assert.equal(worldItems.size, 0);
  }, { stripOnServerPersist: true });
});

test("verifyActivityEvaluation validates DC, toHit, DamageRoll, and pre-filled spell/resource consumption, catching bad items", async () => {
  await withMockFoundryEnv(async ({ createdFolders, worldActors }) => {
    const kiPool = {
      name: "武僧专注",
      type: "feat",
      system: {
        identifier: "monks-focus",
        source: { rules: "2024" },
        uses: { spent: 0, max: "5", recovery: [] },
        activities: {},
      },
    };
    const validSpell = {
      name: "火球术",
      type: "spell",
      system: {
        identifier: "fireball",
        source: { rules: "2024" },
        level: 3,
        activities: {
          Act1: {
            _id: "Act1",
            type: "save",
            name: "Cast",
            consumption: { spellSlot: true, targets: [] },
            save: { ability: ["dex"], dc: { calculation: "spellcasting", formula: "" } },
            damage: { parts: [{ number: 8, denomination: 6, bonus: "", types: ["fire"], custom: { enabled: false, formula: "" } }] },
          },
        },
      },
    };
    const validStunning = {
      name: "震慑拳",
      type: "feat",
      system: {
        identifier: "stunning-strike",
        source: { rules: "2024" },
        activities: {
          ActStun: {
            _id: "ActStun",
            type: "save",
            name: "Stun",
            consumption: {
              spellSlot: false,
              targets: [{ type: "itemUses", target: "monks-focus", value: "1" }],
            },
            save: { ability: ["con"], dc: { calculation: "wis", formula: "" } },
          },
        },
      },
    };

    const okReport = await verifyActivityEvaluation({
      items: [validSpell, validStunning],
      resourceItems: [kiPool],
      actors: [],
    });
    assert.equal(okReport.checkedItems, 2);
    assert.equal(okReport.checkedButtons, 2);
    assert.deepEqual(okReport.problems, []);
    assert.equal(createdFolders.size, 0);
    assert.equal(worldActors.size, 0);

    // Negative run: zero save DC, NaN toHit, untyped damage, missing resource target
    const brokenItem = {
      name: "损坏长剑",
      type: "weapon",
      system: {
        identifier: "broken-sword",
        source: { rules: "2024" },
        activities: {
          BadAtk: {
            _id: "BadAtk",
            type: "attack",
            name: "Slash",
            attack: { bonus: "NaN" },
            save: { ability: ["con"], dc: { calculation: "", formula: "0" } },
            damage: { parts: [{ number: 1, denomination: 8, bonus: "", types: [], custom: { enabled: false, formula: "" } }] },
            consumption: { spellSlot: false, targets: [{ type: "itemUses", target: "nonexistent-pool", value: "1" }] },
          },
        },
      },
    };
    const badReport = await verifyActivityEvaluation({ items: [brokenItem] });
    assert.ok(badReport.problems.length >= 4);
    assert.ok(badReport.problems.some(p => p.message.includes("save DC")));
    assert.ok(badReport.problems.some(p => p.message.includes("toHit")));
    assert.ok(badReport.problems.some(p => p.message.includes("missing type")));
    assert.ok(badReport.problems.some(p => p.message.includes("usage consumption rejected")));
  });
});

test("verifyAdvancementLevelUp runs 1->20->3->20 parity, deducts level-20 feature uses, and restores prototypes in finally", async () => {
  await withMockFoundryEnv(async ({ createdFolders, worldItems, worldActors, advTypes, origTraitFn }) => {
    const bundle = {
      label: "monk-2024-open-hand",
      rulesEdition: "2024",
      classData: {
        name: "武僧",
        type: "class",
        system: {
          identifier: "monk",
          advancement: [
            { _id: "AdvSub0000000003", type: "Subclass", level: 3, configuration: {} },
          ],
        },
      },
      subclassData: {
        name: "散打武者",
        type: "subclass",
        system: {
          identifier: "open-hand",
          classIdentifier: "monk",
          advancement: [],
        },
      },
      features: [
        {
          key: "cf|focus",
          level: 2,
          owner: "class",
          document: {
            name: "武僧专注",
            type: "feat",
            system: {
              identifier: "monks-focus",
              uses: { spent: 0, max: "20", recovery: [] },
              activities: {},
            },
          },
        },
        {
          key: "sf|open-hand-technique",
          level: 3,
          owner: "subclass",
          document: {
            name: "散打技巧",
            type: "feat",
            system: {
              identifier: "open-hand-technique",
              activities: {},
            },
          },
        },
        {
          key: "cf|stunning-strike",
          level: 5,
          owner: "class",
          document: {
            name: "震慑拳",
            type: "feat",
            system: {
              identifier: "stunning-strike",
              activities: {
                ActStun20: {
                  _id: "ActStun20",
                  type: "save",
                  name: "震慑",
                  consumption: {
                    spellSlot: false,
                    targets: [{ type: "itemUses", target: "monks-focus", value: "1" }],
                  },
                  save: { ability: ["con"], dc: { calculation: "wis", formula: "" } },
                },
              },
            },
          },
        },
      ],
      downUp: true,
    };

    const summary = await runLiveVerificationSuite({
      schemaVersion: 1,
      generatedAt: "2026-11-30T00:00:00Z",
      items: [],
      resourceItems: [],
      actors: [],
      progressionBundles: [bundle],
    });

    assert.equal(summary.ok, true);
    assert.equal(summary.totalProblems, 0);
    assert.equal(summary.advancement?.length, 1);
    const r = summary.advancement[0];
    assert.equal(r.reachedLevel, 20);
    assert.equal(r.subclassAttached, "散打武者");
    assert.equal(r.grantedFeatureCount, 3);
    assert.equal(r.expectedFeatureCount, 3);
    assert.equal(r.downToLevel, 3);
    assert.equal(r.downUpSame, true);
    assert.deepEqual(r.clickProblems, []);

    // Verify prototypes and world state were completely restored
    assert.equal(
      Object.prototype.hasOwnProperty.call(advTypes.Subclass.documentClass.prototype, "automaticApplicationValue"),
      false,
    );
    assert.equal(advTypes.Trait.documentClass.prototype.automaticApplicationValue, origTraitFn);
    assert.equal(createdFolders.size, 0);
    assert.equal(worldItems.size, 0);
    assert.equal(worldActors.size, 0);

    // Direct prototype restore idempotency check
    const restore = patchAdvancementAutomaticApplication(() => "Item.test");
    assert.equal(typeof advTypes.Subclass.documentClass.prototype.automaticApplicationValue, "function");
    restore();
    restore();
    assert.equal(
      Object.prototype.hasOwnProperty.call(advTypes.Subclass.documentClass.prototype, "automaticApplicationValue"),
      false,
    );
  });
});
