// N11: the waiting work on Ringkasan Klinis and Ringkasan Apotek. Each figure is compared with the page it opens, read through that page's
// own loader for the same person. Real PostgreSQL, synthetic data.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Role } from "../../src/auth/policy";

const gate = vi.hoisted(() => ({ rc: null as unknown, pool: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("../../src/modules/org/context/store", () => ({ requestContext: async () => gate.rc, appPool: async () => gate.pool }));

import { loadPrep } from "../../src/app/(app)/apotek/data";
import { prepPatients } from "../../src/app/(app)/apotek/labels";
import { loadLogbook } from "../../src/app/(app)/logbook/data";
import { loadTransfers } from "../../src/app/(app)/pembelian/data";
import { RoleHomeView } from "../../src/app/(app)/ringkasan/peran/role-home-view";
import { klinisLists } from "../../src/app/(app)/ringkasan/peran/lists";
import { apotekWaiting, klinisWaiting, pembelianWaiting } from "../../src/app/(app)/ringkasan/peran/waiting";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { cancelApproval, requestApproval } from "../../src/modules/approvals/approvals";
import { recordAccessCheck } from "../../src/modules/audit/access-check";
import { publish } from "../../src/modules/catalog/catalog";
import { countDue } from "../../src/modules/inventory/counts/counts";
import { sendToBranch } from "../../src/modules/inventory/depots/depots";
import { receiveStock, saveItem } from "../../src/modules/inventory/stock";
import { activeContext } from "../../src/modules/org/context/context";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { completeSet, decideCredential, recordCredential } from "../../src/modules/org/licences/licences";
import { loadStaffPage, permitBranches } from "../../src/modules/org/staff/page-data";
import { roleHome } from "../../src/modules/reporting/dashboards/dashboards";
import { type Indicator, recordQuality } from "../../src/modules/safety/quality";
import { setSchedule } from "../../src/modules/safety/safety";
import { createHarness, type Harness, testPool } from "../rls/harness";

process.env.DEPLOY_ENV = "local";
let h: Harness; let app: pg.Pool; let owner: pg.Pool; let n = 0;
type T = { tenantId: string; b1: string; b2: string };
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string };
const WIDE: Role[] = ["owner", "admin_pusat", "purchasing"];
const key = () => crypto.randomUUID();
const day = (plus = 0) => new Date(Date.now() + plus * 86_400_000).toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });
async function tenant(): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Kerja Menunggu', 'emkm')`, [tenantId]);
  const br = async (c: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $2, 'Asia/Jakarta') returning id`, [tenantId, c])).rows[0].id as string;
  return { tenantId, b1: await br("KM1"), b2: await br("KM2") };
}
async function person(t: T, role: Role, name: string, branch = t.b1): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('X', $1, true) returning id`, [`tunggu${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: name });
  const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  if (!WIDE.includes(role)) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: branch });
  return { acc, staffId, tenantId: t.tenantId, role, branch: WIDE.includes(role) ? undefined : branch };
}
const ctx = (p: P) => resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch });
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) => withTenantContext(app, await ctx(p), fn);
async function page<R>(p: P, load: () => Promise<R>): Promise<Extract<R, { kind: "ok" }>> {
  gate.pool = app;
  gate.rc = { kind: "ok", accountId: p.acc, sessionId: "s", selection: {}, active: await activeContext(app, p.acc, { tenantId: p.tenantId, role: p.role, branchId: p.branch ?? null }) };
  const d = (await load()) as { kind: string };
  expect(d.kind).toBe("ok");
  return d as never;
}
const klinis = async (p: P) => { const c = await ctx(p); return withTenantContext(app, c, (db) => klinisWaiting(db, c)); };
const apotek = async (p: P) => { const c = await ctx(p); return withTenantContext(app, c, (db) => apotekWaiting(db, c)); };

let A: T; let B: T; let OWN: P; let MGR: P; let FH: P; let FH2: P; let DOC: P; let PH: P; let PH2: P; let BFH: P; let BPH: P;
beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 6 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  A = await tenant(); B = await tenant();
  OWN = await person(A, "owner", "Pemilik"); MGR = await person(A, "manager", "Manajer");
  FH = await person(A, "facility_head", "Penanggung Satu"); FH2 = await person(A, "facility_head", "Penanggung Dua", A.b2);
  DOC = await person(A, "doctor", "Dokter Ayu"); await person(A, "nurse", "Perawat Bima");
  PH = await person(A, "pharmacist", "Apoteker Satu"); PH2 = await person(A, "pharmacist", "Apoteker Dua", A.b2);
  BFH = await person(B, "facility_head", "Penanggung Lain"); BPH = await person(B, "pharmacist", "Apoteker Lain");
}, 120_000);
afterAll(async () => { await app?.end(); await owner?.end(); await h?.close?.(); });

describe("Ringkasan Klinis", () => {
  const permitsOf = async (p: P) => {
    const s = await page(p, loadStaffPage);
    return s.clinical.filter((x) => !completeSet(s.credentials.filter((c) => c.staffId === x.staffId), s.today, permitBranches(x, s.branches.map((b) => b.id)))).length;
  };
  it("staff without a complete permit in force = Kredensial with that filter; an STR alone is not enough", async () => {
    const before = (await klinis(FH)).permits!;
    expect(before.href).toBe("/staf?segmen=kredensial&status=tanpa");
    expect(before.n).toBe(await permitsOf(FH));
    const names = async (p: P) => (await klinis(p)).without!.map((x) => x.name);
    expect(await names(FH)).toHaveLength(before.n); // the rows are the staff counted, and nobody of another clinic
    expect(await names(FH)).toContain("Dokter Ayu");
    expect(await names(BFH)).not.toContain("Dokter Ayu");
    const give = async (kind: "str" | "sip") => {
      const { credentialId } = await as(OWN, (db) => recordCredential(db, key(), DOC.staffId, { kind, number: `${kind.toUpperCase()}.0001/2025`, issuer: "Konsil Kesehatan Indonesia", profession: "dokter", branchId: kind === "sip" ? A.b1 : null, validFrom: day(-10), expiresOn: kind === "sip" ? day(400) : null }));
      // waiting for this facility head to verify, also while an earlier permit still holds; nobody else is asked
      expect((await klinis(FH)).check).toEqual([{ id: DOC.staffId, name: "Dokter Ayu", n: 1 }]);
      expect([(await klinis(FH2)).check, (await klinis(BFH)).check]).toEqual([[], []]);
      await as(FH, (db) => decideCredential(db, key(), credentialId, true));
      expect((await klinis(FH)).check).toEqual([]);
    };
    await give("str");
    expect((await klinis(FH)).permits!.n).toBe(before.n);
    await give("sip");
    expect((await klinis(FH)).permits!.n).toBe(before.n - 1);
    expect(await names(FH)).not.toContain("Dokter Ayu");
    expect(await permitsOf(FH)).toBe(before.n - 1);
  });
  it("what waits for this facility head in Persetujuan stands on the home, as Persetujuan lists it; another clinic sees nothing", async () => {
    expect((await klinis(FH)).approvals).toEqual([]);
    const id = await as(OWN, (db) => requestApproval(db, { type: "catalog_clinical_review", subjectKind: "catalog_version", subjectId: crypto.randomUUID(), reason: "Kontraindikasi baru" }));
    expect((await klinis(FH)).approvals!.map((a) => a.id)).toEqual([id]);
    expect((await klinis(FH2)).approvals!.map((a) => a.id)).toEqual([id]); // the catalog is the clinic's: a facility head of each branch may review it
    expect((await klinis(BFH)).approvals).toEqual([]);
    const out = renderToStaticMarkup(createElement("div", null, klinisLists(await klinis(FH)).flatMap((l) => (l ? l.rows : []).map((r) => createElement("a", { key: r.key, href: r.href }, r.title)))));
    expect(out).toContain(`href="/persetujuan/${id}"`);
    await as(OWN, (db) => cancelApproval(db, id));
    expect((await klinis(FH)).approvals).toEqual([]);
  });
  it("examinations nobody signed: the drafts of earlier days of this branch, as Belum Ditandatangani counts them", async () => {
    expect((await klinis(FH)).unsigned).toEqual({ n: 0, href: "/pemeriksaan#belum-ditandatangani" });
    const pt = (await h.admin.query(`insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, identity_enc, identity_bidx, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
      values ($1, 'RM-7700001', 'Pasien Sintetis', '1990-01-01', 'female', 'nik', 'v1.1.aa.bb.cc', $2, 'islam', 'Karyawan', 's1', 'kawin', $3, $4, 'fo_cashier') returning id`, [A.tenantId, "u".repeat(43), A.b1, FH.staffId])).rows[0].id;
    const draft = async (daysAgo: number) => {
      const v = (await h.admin.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by, checked_in_at) values ($1, $2, $3, 'walk_in', $4, now() - make_interval(days => $5)) returning id`, [A.tenantId, A.b1, pt, FH.staffId, daysAgo])).rows[0].id;
      await h.admin.query(`insert into examinations (tenant_id, branch_id, visit_id, patient_id, author_id) values ($1, $2, $3, $4, $5)`, [A.tenantId, A.b1, v, pt, FH.staffId]);
    };
    await draft(2);
    expect((await klinis(FH)).unsigned!.n).toBe(1);
    expect([(await klinis(FH2)).unsigned!.n, (await klinis(BFH)).unsigned!.n]).toEqual([0, 0]); // other branch, other clinic
  });
  it("devices past their day = the overdue list of Logbook, of this branch and clinic only", async () => {
    const id = (await h.admin.query(`insert into branch_devices (tenant_id, branch_id, device_type, label) values ($1, $2, 'laser', 'Laser Satu') returning id`, [A.tenantId, A.b1])).rows[0].id as string;
    expect((await klinis(FH)).devices).toEqual({ n: 0, href: "/logbook?tab=calibration" });
    const { scheduleId } = await as(MGR, (db) => setSchedule(db, key(), A.b1, { deviceId: id, kind: "calibration", intervalDays: 180, nextDueOn: day(1) }));
    await h.admin.query(`update device_schedules set next_due_on = $2 where id = $1`, [scheduleId, day(-1)]);
    const list = await page(FH, () => loadLogbook(undefined, "calibration", 1));
    expect(list.ov.devices.flatMap((d) => d.schedules).filter((s) => s.overdue)).toHaveLength(1);
    expect((await klinis(FH)).devices!.n).toBe(1);
    expect((await klinis(FH)).overdue).toEqual([{ id: scheduleId, device: "Laser Satu", kind: "calibration", due: day(-1) }]);
    expect([(await klinis(FH2)).overdue, (await klinis(BFH)).overdue]).toEqual([[], []]);
    expect([(await klinis(FH2)).devices!.n, (await klinis(BFH)).devices!.n]).toEqual([0, 0]);
  });
  it("the two duties of the finished month stand as one line each until they are done, of this branch and clinic only (AU-money-8)", async () => {
    const month = (await h.admin.query(`select to_char(date_trunc('month', now() at time zone 'Asia/Jakarta') - interval '1 month', 'YYYY-MM') m`)).rows[0].m as string;
    const lines = async (p: P) => klinisLists(await klinis(p)).filter((l) => l && l.id === "rk-bulanan").flatMap((l) => (l ? l.rows.map((r) => r.href) : []));
    const access = `/audit/pemeriksaan-akses?bulan=${month}`, quality = `/kepatuhan/mutu?bulan=${month}`;
    expect(await lines(BFH)).toEqual([]); // no opening and no patient: nothing to do for that month
    // one opening by somebody else and one patient in the finished month
    const pt = (await h.admin.query(`insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, identity_enc, identity_bidx, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
      values ($1, 'RM-7700002', 'Pasien Bulan Lalu', '1990-01-01', 'female', 'nik', 'v1.1.aa.bb.cc', $2, 'islam', 'Karyawan', 's1', 'kawin', $3, $4, 'fo_cashier') returning id`, [A.tenantId, "w".repeat(43), A.b1, FH.staffId])).rows[0].id;
    await h.admin.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by, checked_in_at) values ($1, $2, $3, 'walk_in', $4, ($5::date + interval '9 days 5 hours') at time zone 'UTC')`, [A.tenantId, A.b1, pt, FH.staffId, `${month}-01`]);
    expect(await lines(FH)).toEqual([quality]); // nobody opened a record: that look is not asked for
    const last = month.endsWith("06") || month.endsWith("12") ? 4 : 3;
    expect((await klinis(FH)).monthly).toMatchObject({ month, access: false, quality: last });
    const save = (indicator: Indicator, period: string, more: object = {}) => as(FH, (db) => recordQuality(db, key(), A.b1, { indicator, period, observed: 200, met: 180, seen: 0, ...more }));
    await save("hand_hygiene", `${month}-01`);
    expect((await klinis(FH)).monthly!.quality).toBe(last - 1);
    await save("protective_equipment", `${month}-01`); await save("identification", `${month}-01`);
    if (last === 4) await save("satisfaction", month.endsWith("06") ? `${month.slice(0, 4)}-01-01` : `${month.slice(0, 4)}-07-01`, { observed: 90, met: 300, respondents: 10 });
    expect(await lines(FH)).toEqual([]);
    expect([await lines(FH2), await lines(BFH)]).toEqual([[], []]);
    // the look at who opened a record: its line comes with an opening by somebody else and goes with the check
    const v = (await h.admin.query(`select id from visits where patient_id = $1`, [pt])).rows[0].id;
    await as(DOC, (db) => db.query(`select audit_append('clinical_read', 'examination', $1, 'success', 'exam_viewed')`, [v]));
    await h.admin.query(`alter table audit_events disable trigger user`);
    await h.admin.query(`update audit_events set at = $2 where object_id = $1`, [v, `${month}-10T03:00:00Z`]);
    await h.admin.query(`alter table audit_events enable trigger user`);
    expect(await lines(FH)).toEqual([access]);
    expect([await lines(FH2), await lines(BFH)]).toEqual([[], []]);
    const k = key();
    await as(FH, (db) => recordAccessCheck(db, k, { month, note: "" }));
    await as(FH, (db) => recordAccessCheck(db, k, { month, note: "" })); // the same press again
    expect(await lines(FH)).toEqual([]);
  });
  it("both stand on the home as cards that open their list; without them the home keeps its five", async () => {
    const data = await as(FH, (db) => roleHome(db));
    const out = renderToStaticMarkup(createElement(RoleHomeView, { data, waiting: await klinis(FH) }));
    expect(out).toContain('href="/staf?segmen=kredensial&amp;status=tanpa"');
    expect(out).toContain('href="/logbook?tab=calibration"');
    expect(renderToStaticMarkup(createElement(RoleHomeView, { data }))).not.toContain("Jadwal alat terlewat");
  });
});

describe("Ringkasan Apotek", () => {
  it("transfers on their way to this branch = the incoming ones of Transfer Antar Cabang; the sender and another clinic count none", async () => {
    const { itemId: goods } = await as(OWN, (db) => publish(db, { kind: "product", code: "SERUM-UJI" }, { name: "Serum Uji", tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 1_000 } as never, "Barang baru"));
    const { itemId } = await as(PH, (db) => saveItem(db, key(), null, { catalogItemId: goods, unit: "pcs", storage: "ruang", highValue: true, active: true }));
    const { batchId } = await as(PH, (db) => receiveStock(db, key(), null, { itemId, batchNo: "S-1", expiry: day(300), quantity: "10", reason: "stok_awal" }));
    const depotId = (await h.admin.query(`select id from depots where branch_id = $1 and is_default`, [A.b1])).rows[0].id as string;
    expect((await apotek(PH2)).incoming).toEqual({ n: 0, href: "/pembelian/transfer" });
    await as(PH, (db) => sendToBranch(db, key(), { fromDepotId: depotId, toBranchId: A.b2, lines: [{ batchId, quantity: "2" }] }));
    const list = await page(PH2, () => loadTransfers());
    expect(list.transfers.filter((t) => t.kind === "inter" && t.state === "sent" && t.to_branch_id === A.b2)).toHaveLength(1);
    expect([(await apotek(PH2)).incoming!.n, (await apotek(PH)).incoming!.n, (await apotek(BPH)).incoming!.n]).toEqual([1, 0, 0]);
  });
  it("items due for a count = Perlu dihitung on Hitung Stok, of this branch only", async () => {
    const due = async (p: P) => (await as(p, (db) => countDue(db, p.branch!))).items.filter((i) => i.days_late >= 0).length;
    for (const p of [PH, PH2, BPH]) expect((await apotek(p)).counts).toEqual({ n: await due(p), href: "/stok/opname" });
    await h.admin.query(`alter table stock_batches disable trigger stock_batches_guard`);
    await h.admin.query(`update stock_batches set received_at = received_at - interval '8 days' where branch_id = $1`, [A.b1]); // a week without a count
    await h.admin.query(`alter table stock_batches enable always trigger stock_batches_guard`);
    expect(await due(PH)).toBe(1);
    expect([(await apotek(PH)).counts!.n, (await apotek(PH2)).counts!.n]).toEqual([1, 0]);
  });
  it("Siapkan counts what its page lists, a room's request for materials too; another branch and another clinic count none", async () => {
    const cards = async (p: P) => { const d = await page(p, loadPrep); return prepPatients(d.list) + d.requests.length; };
    for (const p of [PH, PH2, BPH]) expect((await apotek(p)).toPrepare).toBe(await cards(p));
  });
  it("a role the readers refuse gets the part left out, never a zero", async () => {
    const c = await ctx(DOC);
    expect((await withTenantContext(app, c, (db) => apotekWaiting(db, c))).incoming).toBeUndefined();
    expect((await withTenantContext(app, c, (db) => apotekWaiting(db, c))).toPrepare).toBeUndefined();
  });
});

describe("Ringkasan Pembelian", () => {
  it("the rows under the figures are the ones counted, per branch, of this clinic only; a role without purchasing gets none", async () => {
    const PU = await person(A, "purchasing", "Pembelian Satu"); const BPU = await person(B, "purchasing", "Pembelian Lain");
    const read = async (p: P) => { const c = await ctx(p); return withTenantContext(app, c, async (db) => ({ data: await roleHome(db), w: await pembelianWaiting(db, c) })); };
    const { itemId: goods } = await as(OWN, (db) => publish(db, { kind: "product", code: "MASKER-UJI" }, { name: "Masker Uji", tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 1_000 } as never, "Barang baru"));
    const { itemId } = await as(PH, (db) => saveItem(db, key(), null, { catalogItemId: goods, unit: "pcs", storage: "ruang", highValue: false, active: true }));
    await h.admin.query(`insert into stock_levels (tenant_id, branch_id, item_id, min_qty, target_qty, updated_by, updated_as) values ($1, $2, $3, 5, 10, $4, 'pharmacist')`, [A.tenantId, A.b1, itemId, PH.staffId]);
    const { data, w } = await read(PU);
    if (data.home !== "pembelian") throw new Error("wrong home");
    expect(w.low!.map((a) => [a.item_id, a.branch_id])).toEqual([[itemId, A.b1]]);
    expect([Object.values(data.below_min_by_branch).reduce((x, y) => x + y, 0), data.po_open, data.payables_due.count]).toEqual([1, w.pos!.length, w.invoices!.length]);
    expect((await read(BPU)).w.low).toEqual([]);
    const c = await ctx(DOC);
    expect(await withTenantContext(app, c, (db) => pembelianWaiting(db, c))).toEqual({});
  });
});
