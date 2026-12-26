// HYG-AUDIT-22 Laporan › Unduh (DEC-138 (7), SEC-5): exportIn (src/app/(app)/laporan/_components/export.ts) behind
// GET /laporan/unduh/<report>. Owner and Finance get the CSV of the page's own loader (the numbers equal reportIn's metrics, money as
// integer rupiah); another role is refused before any read; another tenant's branch is not found; a cell that a spreadsheet would run
// as a formula is escaped; every download appends one content-free export audit row (and a refusal none). Synthetic data (MIG-2).
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Role } from "../../src/auth/policy";
import { exportPath, reportIn } from "../../src/app/(app)/laporan/_components/load";
import { csvCell, exportIn, reportCsv } from "../../src/app/(app)/laporan/_components/export";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { topUpBalance } from "../../src/modules/packages/packages";
import { createHarness, type Harness, testPool } from "../rls/harness";

let h: Harness;
let app: pg.Pool;
let owner: pg.Pool;
let n = 0;
type Who = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string };
const EVIL = '=HYPERLINK("http://x.test","klik")';

async function tenant(b1Name: string) {
  const t = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Unduh Laporan Sintetis', 'emkm')`, [t]);
  const br = async (c: string, name: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $3, 'Asia/Jakarta') returning id`, [t, c, name])).rows[0].id as string;
  return { t, b1: await br("UA", b1Name), b2: await br("UB", "Cabang Dua") };
}
async function person(t: string, role: Role, branch?: string): Promise<Who> {
  const acc = (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('X', $1, true) returning id`, [`unduh${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t, accountId: acc, displayName: `Staf Unduh ${n}` });
  const rid = await assignRole(h.admin, { tenantId: t, staffId, role });
  if (branch) await assignBranch(h.admin, { tenantId: t, staffRoleId: rid, branchId: branch });
  return { acc, staffId, tenantId: t, role, branch };
}
const as = async <R>(w: Who, fn: (db: pg.PoolClient) => Promise<R>) =>
  withTenantContext(app, await resolveContext(app, w.acc, { tenantId: w.tenantId, actingRole: w.role, activeBranchId: w.branch }), fn);
const patient = async (t: string, b: string, by: string) => (await h.admin.query(
  `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, no_identity_reason, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
   values ($1, 'RM-' || (1000000000000 + floor(random() * 8999999999999))::bigint::text, 'Pasien Unduh', '1990-01-01', 'female', 'newborn_via_guardian', 'Fixture sintetis', 'islam', 'Karyawan', 's1', 'kawin', $2, $3, 'fo_cashier') returning id`,
  [t, b, by])).rows[0].id as string;
const exports = async (t: string) =>
  (await h.admin.query(`select action, object_kind, object_id, outcome, reason_code, reason from audit_events where tenant_id = $1 and action = 'export' order by seq`, [t])).rows;

let A: Awaited<ReturnType<typeof tenant>>; let B: Awaited<ReturnType<typeof tenant>>;
let OWN: Who; let FIN: Who; let MGR: Who;

beforeAll(async () => {
  process.env.DEPLOY_ENV = "local"; // synthetic data only (MIG-2)
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 4 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  A = await tenant(EVIL);
  B = await tenant("Cabang Lain");
  OWN = await person(A.t, "owner");
  FIN = await person(A.t, "finance");
  MGR = await person(A.t, "manager", A.b1);
  const fo = await person(A.t, "fo_cashier", A.b1);
  const pid = await patient(A.t, A.b1, fo.staffId);
  await as(fo, (db) => topUpBalance(db, crypto.randomUUID(), pid, null, { method: "cash", amount: 350_007, cashTendered: 350_007 }));
}, 300_000);
afterAll(async () => {
  await app?.end();
  await owner?.end();
  await h?.close();
});

const csvRows = (body: string) => body.replace(/^﻿/, "").split("\r\n").filter(Boolean).map((l) => [...l.matchAll(/"((?:[^"]|"")*)"/g)].map((m) => m[1].replace(/""/g, '"')));

describe("Laporan › Unduh (HYG-AUDIT-22)", () => {
  it("Owner and Finance get the CSV; its KPI values equal the page loader's metrics, money as integer rupiah; one export audit row each", async () => {
    const before = (await exports(A.t)).length;
    for (const who of [OWN, FIN]) {
      const now = new Date();
      const page = await as(who, (db) => reportIn(db, "penjualan", who.role, {}, now));
      if (page.kind !== "ok") throw new Error("page not ok");
      expect(page.props.exportHref).toBe(exportPath("penjualan"));
      const r = await as(who, (db) => exportIn(db, "penjualan", who.role, {}, now));
      if (r.kind !== "csv") throw new Error(`export ${r.kind}`);
      expect(r.filename).toMatch(/^laporan-penjualan-\d{4}-\d{2}-\d{2}-\d{4}-\d{2}-\d{2}\.csv$/);
      const rows = csvRows(r.body);
      for (const k of page.props.kpis) {
        const row = rows.find((x) => x[0] === k.id)!;
        const want = k.metric.kind === "money" ? String(k.metric.rupiah) : k.metric.kind === "count" ? String(k.metric.value) : row[2];
        expect(row[2], k.id).toBe(want);
      }
      const k1 = rows.find((x) => x[0] === "K1")!;
      expect(k1.slice(2, 4)).toEqual(["350007", "rupiah"]); // integer rupiah, no "Rp", no thousands separator
      expect(r.body).not.toContain("Pasien Unduh"); // no patient identifiers in the sales report
    }
    const rows = (await exports(A.t)).slice(before);
    expect(rows).toEqual([
      { action: "export", object_kind: "report", object_id: null, outcome: "success", reason_code: "report_export_penjualan", reason: null },
      { action: "export", object_kind: "report", object_id: null, outcome: "success", reason_code: "report_export_penjualan", reason: null },
    ]);
  });

  it("escapes formula cells: the branch name '=HYPERLINK(…)' leaves the CSV with a leading apostrophe; a negative amount stays a number", async () => {
    const r = await as(OWN, (db) => exportIn(db, "penjualan", "owner", { cabang: A.b1 }));
    if (r.kind !== "csv") throw new Error(`export ${r.kind}`);
    expect(r.body).not.toMatch(/(^|,)"=HYPERLINK/m);
    expect(r.body).toContain(`"'=HYPERLINK(""http://x.test"",""klik"")"`);
    for (const [v, out] of [["=1+1", `"'=1+1"`], ["+62812", `"'+62812"`], ["-cmd|x", `"'-cmd|x"`], ["@SUM(A1)", `"'@SUM(A1)"`], ["-250003", `"-250003"`], ["Rp 1", `"Rp 1"`],
      ["\n=1", `"'\n=1"`], ["\r\n=1", `"'\r\n=1"`], ["\t=1", `"'\t=1"`], [" =1", `"' =1"`], ["  +62", `"'  +62"`], ["Klinik =A", `"Klinik =A"`]] as const) {
      expect(csvCell(v)).toBe(out);
    }
    expect(reportCsv({ title: "=X", period: { label: "p", from: "2026-10-01", to: "2026-10-31" }, filter: { path: "/", from: "2026-10-01", to: "2026-10-31", max: "2026-10-31", branchId: null }, kpis: [], clearHref: "/" })).toContain(`"Laporan","'=X"`);
  });

  it("another role is refused before any read and writes no audit row; a role outside the report's page is refused too", async () => {
    const before = (await exports(A.t)).length;
    expect(await as(MGR, (db) => exportIn(db, "penjualan", "manager", {}))).toEqual({ kind: "forbidden" });
    expect(await as(FIN, (db) => exportIn(db, "operasional", "finance", {}))).toEqual({ kind: "forbidden" }); // finance cannot open Laporan Operasional
    const mgrPage = await as(MGR, (db) => reportIn(db, "penjualan", "manager", {}));
    expect(mgrPage.kind === "ok" && mgrPage.props.exportHref).toBeFalsy();
    expect((await exports(A.t)).length).toBe(before);
  });

  it("HYG-AUDIT-30: Owner downloads Operasional, Stok and Marketing; Finance downloads Stok but not Operasional or Marketing; the page link matches", async () => {
    const before = (await exports(A.t)).length;
    for (const [who, report] of [[OWN, "operasional"], [OWN, "stok"], [OWN, "marketing"], [FIN, "stok"]] as const) {
      const page = await as(who, (db) => reportIn(db, report, who.role, {}));
      expect(page.kind === "ok" && page.props.exportHref, `${who.role} ${report}`).toBe(exportPath(report));
      expect((await as(who, (db) => exportIn(db, report, who.role, {}))).kind, `${who.role} ${report}`).toBe("csv");
    }
    for (const report of ["operasional", "marketing"] as const) {
      expect(await as(FIN, (db) => exportIn(db, report, "finance", {}))).toEqual({ kind: "forbidden" });
    }
    expect(await as(OWN, (db) => exportIn(db, "stok", "owner", { cabang: B.b1 }))).toEqual({ kind: "not-found" }); // another tenant's branch
    expect((await exports(A.t)).length).toBe(before + 4);
  });

  it("cross-tenant: A's owner asking for B's branch is not found and audited nothing; B's owner never sees A's numbers", async () => {
    const before = (await exports(A.t)).length;
    expect(await as(OWN, (db) => exportIn(db, "penjualan", "owner", { cabang: B.b1 }))).toEqual({ kind: "not-found" });
    expect((await exports(A.t)).length).toBe(before);
    const bOwn = await person(B.t, "owner");
    const r = await as(bOwn, (db) => exportIn(db, "penjualan", "owner", {}));
    if (r.kind !== "csv") throw new Error(`export ${r.kind}`);
    expect(csvRows(r.body).find((x) => x[0] === "K1")![2]).toBe("0");
    expect(r.body).not.toContain("HYPERLINK");
  });
});
