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
  it("the value in force is stopped now and the planned values stay: also one that another planned value follows", async () => {
    const r = await make({ priority: 3 });
    await decide(w.OWN, r.versionId, "activate");
    const planned: string[] = [];
    for (const [days, basisPoints] of [[10, 300], [20, 200]]) {
      const v = await w.as(w.FIN, (db) => newRuleVersion(db, key(), r.ruleId, { kind: "percent", basisPoints, effectiveFrom: later(days) }));
      await decide(w.OWN, v.versionId, "activate");
      planned.push(v.versionId);
    }
    expect([await pays(), await pays(later(11)), await pays(later(21))]).toEqual([50_000, 30_000, 20_000]);
    await decide(w.OWN, r.versionId, "end");
    expect([await pays(), await pays(later(11)), await pays(later(21))]).toEqual([0, 30_000, 20_000]);
    // outside review 026: a planned value is stopped before its day, also with another one behind it, and only once
    await decide(w.OWN, planned[0], "end");
    expect([await pays(), await pays(later(11)), await pays(later(21))]).toEqual([0, 0, 20_000]);
    expect(await why(decide(w.OWN, planned[0], "end"))).toBe("ERR_VERSION_CONFLICT:not_active");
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
  it("one ended during the day and another one put in force from that day: a sale of the morning keeps the first, whichever was made first", async () => {
    const today = `${new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" })}T00:00:00+07:00`;
    for (const swap of [false, true]) {
      const priority = swap ? 12 : 11;
      const one = await make({ priority, effectiveFrom: today, ...(swap ? { basisPoints: 700 } : {}) }); const two = await make({ priority, effectiveFrom: today, ...(swap ? {} : { basisPoints: 700 }) });
      const [first, second] = swap ? [two, one] : [one, two];
      await decide(w.OWN, first.versionId, "activate");
      const morning = new Date().toISOString();
      await decide(w.OWN, first.versionId, "end");
      await decide(w.OWN, second.versionId, "activate");
      expect([await pays(morning), await pays()]).toEqual([50_000, 70_000]);
      await decide(w.OWN, second.versionId, "end");
    }
  });
});

describe("the start of a rule (MW-8, 0464)", () => {
  it("a day before today is refused for a new rule and for a new value; today, later and no date are accepted", async () => {
    const wib = (days: number) => `${new Date(Date.now() + days * 86_400_000).toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" })}T00:00:00+07:00`;
    const r = await make({ priority: 7 });
    const value = (effectiveFrom?: string) => why(w.as(w.FIN, (db) => newRuleVersion(db, key(), r.ruleId, { kind: "percent", basisPoints: 300, effectiveFrom })));
    expect(await why(make({ effectiveFrom: wib(-1) }))).toBe("ERR_INVALID_INPUT:start_past");
    expect(await value(wib(-1))).toBe("ERR_INVALID_INPUT:start_past");
    for (const d of [wib(0), wib(3), undefined]) {
      expect(await why(make({ effectiveFrom: d }))).toBe("ok");
      expect(await value(d)).toBe("ok");
    }
  });
  it("outside review 026: a draft that waited past its start begins on the day it is put in force, and sales of the days before keep the value they had", async () => {
    const back = async (version: string, days: number) => {
      await w.h.admin.query(`alter table commission_rule_versions disable trigger commission_rule_versions_guard`);
      try { await w.h.admin.query(`update commission_rule_versions set effective_from = effective_from - make_interval(days => $2) where id = $1`, [version, days]); }
      finally { await w.h.admin.query(`alter table commission_rule_versions enable always trigger commission_rule_versions_guard`); }
    };
    const start = async (version: string) => (await w.h.admin.query(`select (effective_from at time zone 'Asia/Jakarta')::text as at, (now() at time zone 'Asia/Jakarta')::date::text as today from commission_rule_versions where id = $1`, [version])).rows[0];
    const r = await make({ priority: 8 });
    await back(r.versionId, 3); // prepared three days ago, put in force today: nothing was in force on the days between
    await decide(w.OWN, r.versionId, "activate");
    expect([await pays(later(-2)), await pays()]).toEqual([0, 50_000]);
    await back(r.versionId, 5);
    const v = await w.as(w.FIN, (db) => newRuleVersion(db, key(), r.ruleId, { kind: "percent", basisPoints: 300 }));
    await back(v.versionId, 3);
    await decide(w.OWN, v.versionId, "activate");
    expect([await pays(later(-2)), await pays()]).toEqual([50_000, 30_000]);
    const at = await start(v.versionId);
    expect(at.at).toBe(`${at.today} 00:00:00`);
    // one of today keeps the moment it was prepared for
    const t = await w.as(w.FIN, (db) => newRuleVersion(db, key(), r.ruleId, { kind: "percent", basisPoints: 200 }));
    const was = await start(t.versionId);
    await decide(w.OWN, t.versionId, "activate");
    expect(await start(t.versionId)).toEqual(was);
  });
});
