// Akhiri Aturan and two rules for the same sales (migration commission_rule_end, 0318): before it a rule in force could only be replaced, and two rules with
// the same scope and priority were both shown as in force. Synthetic data (MIG-2).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createRule, decideRuleVersion, listRules, newRuleVersion, sameScope, simulateRule } from "../../src/modules/commission/commission";
import { key, type P, type PackageWorld, packageWorld, why } from "../packages/package-world";

let w: PackageWorld;
beforeAll(async () => { w = await packageWorld(); }, 300_000);
afterAll(() => w?.close());

const make = (over: object = {}) => w.as(w.FIN, (db) => createRule(db, key(), { kind: "percent", basisPoints: 500, contributionType: "closing_bc", name: "Aturan uji", ...over }));
const decide = (p: P, version: string, action: "activate" | "cancel" | "end", k = key()) => w.as(p, (db) => decideRuleVersion(db, k, version, action));
const pays = async (at?: string) => (await w.as(w.FIN, (db) => simulateRule(db, { itemId: w.facial, price: 1_000_000, closingBcId: w.BC.staffId, at }))).contributions.find((c) => c.type === "closing_bc")!.amount;
const later = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();

describe("Akhiri Aturan", () => {
  it("the owner stops a rule in force: the next sale earns nothing, a past one keeps its value; nobody else, and only once", async () => {
    const r = await make();
    await decide(w.OWN, r.versionId, "activate");
    const before = new Date().toISOString();
    expect(await pays()).toBe(50_000);
    for (const p of [w.FIN, w.MGR, w.AU, w.BC]) expect(await why(decide(p, r.versionId, "end"))).toMatch(/^ERR_FORBIDDEN/);
    expect(await why(decide(w.BOWN, r.versionId, "end"))).toMatch(/^ERR_NOT_FOUND/); // another clinic
    expect(await pays()).toBe(50_000);
    const k = key();
    const twice = await Promise.all([why(decide(w.OWN, r.versionId, "end", k)), why(decide(w.OWN, r.versionId, "end", k))]);
    expect(twice).toEqual(["ok", "ok"]);
    expect(await why(decide(w.OWN, r.versionId, "end"))).toBe("ERR_VERSION_CONFLICT:not_active");
    expect(await pays()).toBe(0);
    expect(await pays(before)).toBe(50_000);
    // the rule itself lives on: a new value can be put in force
    const v = await w.as(w.FIN, (db) => newRuleVersion(db, key(), r.ruleId, { kind: "percent", basisPoints: 300 }));
    await decide(w.OWN, v.versionId, "activate");
    expect(await pays()).toBe(30_000);
    await decide(w.OWN, v.versionId, "end");
  });
  it("a scheduled rule that is stopped never starts; a draft is not ended", async () => {
    const r = await make({ effectiveFrom: later(5) });
    expect(await why(decide(w.OWN, r.versionId, "end"))).toBe("ERR_VERSION_CONFLICT:not_active");
    await decide(w.OWN, r.versionId, "activate");
    expect(await pays(later(6))).toBe(50_000);
    await decide(w.OWN, r.versionId, "end");
    expect(await pays(later(6))).toBe(0);
  });
});

describe("two rules for the same sales", () => {
  it("the second is not put in force while the first is; another priority, or the first one ended, is fine", async () => {
    const one = await make(); const two = await make({ basisPoints: 700 }); const high = await make({ basisPoints: 900, priority: 1 });
    const list = await w.as(w.FIN, (db) => listRules(db));
    expect(sameScope(list.rules, two.ruleId)?.id).toBe(one.ruleId);
    expect(sameScope(list.rules, high.ruleId)).toBeUndefined();
    await decide(w.OWN, one.versionId, "activate");
    expect(await why(decide(w.OWN, two.versionId, "activate"))).toBe("ERR_VERSION_CONFLICT:same_scope");
    expect(await pays()).toBe(50_000);
    await decide(w.OWN, high.versionId, "activate");
    expect(await pays()).toBe(90_000);
    await decide(w.OWN, one.versionId, "end");
    await decide(w.OWN, two.versionId, "activate");
    await decide(w.OWN, high.versionId, "end");
    expect(await pays()).toBe(70_000);
  });
});
