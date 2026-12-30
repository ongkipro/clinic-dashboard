// Petunjuk sebelum tindakan: clinical text and days on the service version (reviewed, carried forward, never a draft in use), who reads it, the reviewer's
// view, and the words and dates the desk hands over. No provider is called and nothing is sent.
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Role } from "../../src/auth/policy";
import { outsideLimits } from "../../src/app/(app)/katalog/limits";
import { beforeMessage } from "../../src/app/(app)/jadwal/[id]/before";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { isDraftText } from "../../src/lib/draft-text";
import { decideApproval } from "../../src/modules/approvals/approvals";
import { type CatalogFields, itemVersions, publish } from "../../src/modules/catalog/catalog";
import { beforeCare, beforeFrom, MEDICINE_LINE, reviewBefore, shortNotice } from "../../src/modules/catalog/service/before-care";
import { BEFORE, beforeStarter } from "../../src/modules/catalog/service/before-starters";
import { CATEGORIES } from "../../src/modules/catalog/service/floor";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { createHarness, type Harness, testPool } from "../rls/harness";

let h: Harness; let app: pg.Pool; let owner: pg.Pool; let n = 0;
type P = { acc: string; tenantId: string; role: Role; branch?: string };
let OWN: P; let FH: P; let FO: P; let DOC: P; let FIN: P; let BFO: P;
const BASE: CatalogFields = { name: "Peeling Ringan", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 400_000, category: "peeling_chemical" };
const TEXT = "Hindari matahari langsung.";

async function clinic() {
  const tenantId = (await h.admin.query(`insert into tenants_registry default values returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Sebelum Sintetis', 'emkm')`, [tenantId]);
  const b = (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, 'S1', 'Cabang S1', 'Asia/Jakarta') returning id`, [tenantId])).rows[0].id as string;
  return async (role: Role): Promise<P> => {
    const acc = (await h.admin.query(`insert into auth_user (name, email) values ('X', $1) returning id`, [`sbl${++n}@klinik-sintetis.test`])).rows[0].id as string;
    const { staffId } = await createMembership(owner, { tenantId, accountId: acc, displayName: `Staf ${n}` });
    const rid = await assignRole(h.admin, { tenantId, staffId, role });
    const wide = ["owner", "finance"].includes(role);
    if (!wide) await assignBranch(h.admin, { tenantId, staffRoleId: rid, branchId: b });
    return { acc, tenantId, role, branch: wide ? undefined : b };
  };
}
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) => withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch }), fn);
const save = (itemId: string, x: Partial<CatalogFields>) => as(OWN, (db) => publish(db, { itemId }, { ...BASE, ...x }, "Perubahan"));

beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 4 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  const a = await clinic();
  [OWN, FH, FO, DOC, FIN] = [await a("owner"), await a("facility_head"), await a("fo_cashier"), await a("doctor"), await a("finance")];
  BFO = await (await clinic())("fo_cashier");
}, 300_000);
afterAll(async () => { await app?.end(); await owner?.end(); await h?.close(); });

describe("the text on the service version", () => {
  it("waits for the clinical review, is carried forward by another change, and only then reaches the desk", async () => {
    const v1 = await as(OWN, (db) => publish(db, { kind: "service", code: "SBL-1" }, BASE, "Layanan baru"));
    expect(v1.state).toBe("active");
    expect(await as(FO, (db) => beforeCare(db, v1.versionId))).toBeNull();
    const v2 = await save(v1.itemId, { before_text: TEXT, before_days: 7 });
    expect(v2.state).toBe("pending_review");
    expect(await as(FO, (db) => beforeCare(db, v1.versionId))).toBeNull(); // not before the decision
    expect(await as(FH, (db) => reviewBefore(db, v2.approvalId!))).toEqual({ text: TEXT, days: 7, active_text: null, active_days: null });
    expect(await as(BFO, (db) => reviewBefore(db, v2.approvalId!))).toBeNull();
    expect(await as(FO, (db) => reviewBefore(db, v2.approvalId!))).toBeNull();
    await as(FH, (db) => decideApproval(db, v2.approvalId!, true));
    const price = await save(v1.itemId, { normal_price: 450_000 }); // the text is not in this save: no review, still there
    expect(price.state).toBe("active");
    expect((await as(OWN, (db) => itemVersions(db, v1.itemId))).find((v) => v.state === "active")).toMatchObject({ beforeText: TEXT, beforeDays: 7, normalPrice: 450_000 });
    // A booking made on the first version reads the text in force now.
    for (const p of [FO, DOC]) expect(await as(p, (db) => beforeCare(db, v1.versionId))).toMatchObject({ name: "Peeling Ringan", text: TEXT, days: 7, clinic: "PT Sebelum Sintetis" });
    expect(await as(FIN, (db) => beforeCare(db, v1.versionId))).toBeNull();
    expect(await as(BFO, (db) => beforeCare(db, v1.versionId))).toBeNull(); // another clinic
    const days = await save(v1.itemId, { normal_price: 450_000, before_text: TEXT, before_days: 14 });
    expect(days.state).toBe("pending_review"); // the days alone are clinical too
  });
  it("a text on a first version, and one carried over from a refused version, waits for the review too", async () => {
    const first = await as(OWN, (db) => publish(db, { kind: "service", code: "SBL-2" }, { ...BASE, before_text: TEXT, before_days: 7 }, "Layanan baru"));
    expect(first.state).toBe("pending_review");
    await as(FH, (db) => decideApproval(db, first.approvalId!, false, "Teks belum tepat"));
    const again = await save(first.itemId, { normal_price: 450_000 }); // says nothing about the text that it carries over
    expect(again.state).toBe("pending_review");
    expect((await as(OWN, (db) => itemVersions(db, first.itemId))).filter((v) => v.state === "active")).toEqual([]);
  });
  it("the days need a text and stay between 1 and 90; a product has neither", async () => {
    const make = (x: Partial<CatalogFields>, kind = "service") => as(OWN, (db) => publish(db, { kind, code: `SBL-X${++n}` } as never, { ...BASE, ...x }, "Uji"));
    for (const bad of [{ before_days: 7 }, { before_text: TEXT, before_days: 0 }, { before_text: TEXT, before_days: 91 }, { before_text: "a".repeat(2001) }]) await expect(make(bad)).rejects.toThrow();
    await expect(make({ category: undefined, before_text: TEXT }, "product")).rejects.toThrow();
  });
});

describe("the form and the starting texts", () => {
  it("a starting text is a draft that cannot be saved unread, names no number of days and stands only on known categories", () => {
    for (const c of Object.keys(BEFORE)) {
      expect(CATEGORIES as readonly string[]).toContain(c);
      const s = beforeStarter(c)!;
      expect(isDraftText(s)).toBe(true);
      expect(outsideLimits({ ...BASE, before_text: s })?.fields).toHaveProperty("before_text");
      expect(s).not.toMatch(/\d/);
    }
    expect(beforeStarter("facial")).toBeNull();
    expect(beforeStarter("constructor")).toBeNull();
  });
  it("the refusals stand at their own field", () => {
    expect(outsideLimits({ ...BASE, category: null, before_text: TEXT })?.fields).toHaveProperty("category");
    expect(outsideLimits({ ...BASE, before_days: 7 })?.fields).toHaveProperty("before_text");
    expect(outsideLimits({ ...BASE, before_text: TEXT, before_days: 91 })?.fields).toHaveProperty("before_days");
    expect(outsideLimits({ ...BASE, before_text: TEXT, before_days: 7 })).toBeFalsy();
  });
});

describe("dates and words for the patient", () => {
  it("counts back over a month and a year, and speaks up only when the time is short", () => {
    expect(beforeFrom("2027-01-05", 7)).toBe("2026-12-29");
    expect(beforeFrom("2027-01-05", null)).toBeNull();
    expect(shortNotice("2027-01-05", "2026-12-29", 7)).toBeNull();
    expect(shortNotice("2027-01-05", "2026-12-30", 7)).toBe(6);
    expect(shortNotice("2027-01-05", "2027-01-05", 7)).toBe(0);
    expect(shortNotice("2027-01-05", "2027-01-05", null)).toBeNull();
    expect(shortNotice("2027-01-03", "2027-01-05", 7)).toBeNull(); // a day that is past is not "today"
  });
  it("the copied text always says not to stop prescribed medicine, and does not name the treatment", () => {
    const m = beforeMessage({ name: "Peeling Ringan", text: TEXT, days: 7, clinic: "Klinik Uji" }, "2027-01-05");
    expect(m).toContain(MEDICINE_LINE);
    expect(m).toContain("7 hari sebelum tindakan");
    expect(m).not.toContain("Peeling");
  });
});
