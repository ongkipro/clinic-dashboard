// DP Perlu Diputuskan (P07): which button a role gets on a row. The database decides again (tests/cashier/deposit-outcomes.test.ts).
import { describe, expect, it } from "vitest";
import { causesFor, FORFEIT, GROUPS, mayDo } from "../../src/app/(app)/kasir/dp/model";

const ROLES = ["owner", "manager", "fo_cashier", "finance", "auditor"];
const who = (group: Parameters<typeof mayDo>[1]["group"], k: keyof ReturnType<typeof mayDo>, care: boolean | null = null) => ROLES.filter((r) => mayDo(r, { group, care })[k]);

describe("DP Perlu Diputuskan", () => {
  it("each button goes to who may press it", () => {
    expect(who("waiting", "toBalance")).toEqual(["owner", "manager", "fo_cashier", "finance"]);
    expect(who("waiting", "money")).toEqual(["manager", "fo_cashier", "finance"]); // two persons: the owner approves
    expect(who("waiting", "askOther")).toEqual(["owner"]);
    expect(who("stuck", "toBalance")).toEqual(["owner", "manager"]);
    expect(who("imported", "toBalance")).toEqual(["owner", "manager"]);
    expect(who("arrived", "stop")).toEqual(["owner", "manager", "fo_cashier"]);
    for (const g of ["asked", "unconfirmed"] as const) for (const k of ["toBalance", "money", "forfeit"] as const) expect(who(g, k), `${g} ${k}`).toEqual([]);
    // a stop the doctor has not confirmed always has a way out: taken back, or said to be the clinic's (0272)
    expect([who("unconfirmed", "withdraw"), who("unconfirmed", "stop"), causesFor("manager", "unconfirmed")]).toEqual([["owner", "manager", "fo_cashier"], ["owner", "manager"], ["clinic"]]);
    for (const g of ["waiting", "asked", "balance", "arrived", "stuck", "imported"] as const) expect(who(g, "withdraw"), g).toEqual([]);
    expect(who("asked", "stop")).toEqual([]);
  });
  it("only a closed visit without care may still be forfeited; never a DP of the old system", () => {
    expect([who("stuck", "forfeit", false), who("stuck", "forfeit", true), who("stuck", "forfeit", null), who("imported", "forfeit", false), who("arrived", "forfeit", false)]).toEqual([["owner", "manager"], [], [], [], []]);
  });
  it("a DP whose terms have no forfeit never gets that button (0283)", () => {
    for (const r of ROLES) expect(mayDo(r, { group: "stuck", care: false, forfeits: false }).forfeit, r).toBe(false);
    expect([mayDo("manager", { group: "stuck", care: false, forfeits: false }).toBalance, mayDo("manager", { group: "stuck", care: false, forfeits: true }).forfeit]).toEqual([true, true]);
  });
  it("front office does not record a clinic cause; every group has words without a code or an em dash", () => {
    expect([causesFor("fo_cashier"), causesFor("manager").includes("clinic")]).toEqual([["doctor", "declined"], true]);
    expect(new Set(GROUPS.map((g) => g.id)).size).toBe(8);
    for (const t of [...GROUPS.flatMap((g) => [g.title, g.note]), ...Object.values(FORFEIT)]) expect(t).not.toMatch(/[—_]/);
  });
});
