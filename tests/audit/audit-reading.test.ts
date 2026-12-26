// What a reader of the log sees (AU-people-settings-22, -23): the same reading within a quarter of an hour once, staff by name for every reader of the log (0595), and a period that still runs is called so.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { collapseReads } from "../../src/app/(app)/audit/collapse";
import { interim } from "../../src/app/(app)/kepatuhan/periods";
import type { AuditRow } from "../../src/modules/audit/audit";
import { packageWorld } from "../packages/package-world";

const row = (minute: number, x: Partial<AuditRow> = {}): AuditRow => ({ id: String(minute), seq: minute, at: new Date(Date.UTC(2026, 11, 25, 3, minute)).toISOString(), staffId: "s1", actingRole: "pharmacist",
  branchId: null, vendorSessionId: null, action: "clinical_read", objectKind: "patient_list", objectId: null, outcome: "success", reasonCode: "list", reason: null, ...x });

describe("the same reading once", () => {
  it("joins eight openings of one list, and keeps apart another person, another object, a change, a refusal, a reason and a longer pause", () => {
    const eight = Array.from({ length: 8 }, (_, i) => row(40 - i));
    expect(collapseReads(eight).map((c) => [c.times, c.since])).toEqual([[8, eight[7].at]]);
    for (const other of [{ staffId: "s2" }, { objectId: "p1" }, { action: "clinical_write" as AuditRow["action"] }, { outcome: "denied" as AuditRow["outcome"] }, { reason: "darurat" }, { vendorSessionId: "v" }]) {
      expect(collapseReads([row(40), row(39, other)]).length, JSON.stringify(other)).toBe(2);
    }
    expect(collapseReads([row(40), row(20)]).map((c) => c.times)).toEqual([1, 1]);
  });
});

describe("a running period", () => {
  it("is temporary until its last day is over, for a month and a half year", () => {
    expect(interim("2026-12", "2026-12-25")).toBe("Sementara, sampai 25 Des");
    expect(interim("2026-12", "2026-12-31")).toBe("Sementara, sampai 31 Des");
    expect(interim("2026-12", "2027-01-01")).toBeNull();
    expect(interim("2026-2", "2026-12-25")).toBe("Sementara, sampai 25 Des");
    expect(interim("2026-1", "2026-12-25")).toBeNull();
  });
});

describe("names in the log", () => {
  let w: Awaited<ReturnType<typeof packageWorld>>;
  beforeAll(async () => { w = await packageWorld(); }, 120_000);
  afterAll(async () => { await w?.close(); });
  const names = (p: typeof w.OWN) => w.as(p, async (db) => (await db.query<{ id: string; name: string }>(`select id, name from audit_staff_names()`)).rows);

  it("Owner and auditor read the names of the own clinic; a cashier reads none; another clinic is not in it", async () => {
    const own = await names(w.OWN);
    expect(own.map((n) => n.id)).toContain(w.FO.staffId);
    expect(own.map((n) => n.id)).not.toContain(w.BOWN.staffId);
    expect(await names(w.AU)).toEqual(own);
    expect((await names(w.BOWN)).map((n) => n.id)).not.toContain(w.OWN.staffId);
    await expect(names(w.FO)).rejects.toMatchObject({ code: "42501" });
  });
});
