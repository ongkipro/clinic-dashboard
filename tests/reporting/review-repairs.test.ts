// Repairs of the report details and the owner's list (migration 0245), each shown by the case that failed before it: a cash difference a recount hid,
// a refused difference read as approved, the kinds of Aktivitas Mencurigakan no test had made (count of stock, sample, promo code, treatment
// before payment), the age of a debt in Piutang beside K4, an import that was undone, a day at midnight in WIB and WITA, and two people at once.
// Real PostgreSQL, synthetic data; real commands wherever the setup allows them.
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ROLES, type Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { CommandError } from "../../src/lib/command";
import { setKekRingForTests } from "../../src/lib/keys/runtime";
import { decideApproval } from "../../src/modules/approvals/approvals";
import { visitAdditions } from "../../src/modules/cashier/additions/additions";
import { issueKasirInvoice, kasirQueue, kasirVisitLines, openKasirInvoice, receivePayment } from "../../src/modules/cashier/kasir/kasir";
import { piutang } from "../../src/modules/cashier/receivables/receivables";
import { openShift, submitShiftCount } from "../../src/modules/cashier/shifts/shifts";
import { publish } from "../../src/modules/catalog/catalog";
import { receiveCosted } from "../../src/modules/inventory/costing/costing";
import { takeSample } from "../../src/modules/inventory/samples";
import { getCount, recordCount, saveItem, startCount, submitCount } from "../../src/modules/inventory/stock";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { LEVEL3_ROLES } from "../../src/modules/org/schema";
import { createPromoCode } from "../../src/modules/promo/promo";
import { kpi } from "../../src/modules/reporting/dashboards/dashboards";
import { clinicCancellations, unusual, type UnusualKind } from "../../src/modules/reporting/review/review";
import { cancelByClinicShown } from "../../src/modules/scheduling/appointments/appointments";
import { explain } from "../inventory/explain";
import { createHarness, type Harness, testPool } from "../rls/harness";

process.env.DEPLOY_ENV = "local";
let h: Harness; let app: pg.Pool; let owner: pg.Pool; let n = 0;
type T = { tenantId: string; b1: string; b2: string };
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string; name: string };
const WIDE: string[] = ROLES.filter((r) => !(LEVEL3_ROLES as readonly string[]).includes(r));
const key = () => crypto.randomUUID();
const localDay = (plus = 0) => new Date(Date.now() + plus * 86_400_000).toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });
const PER = () => ({ from: localDay(-3), to: localDay(3), branchId: null as string | null });
const why = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? e.code : `raw:${e.code ?? e.message}`));

async function tenant(): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Perbaikan Sintetis', 'emkm')`, [tenantId]);
  const br = async (c: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $2, 'Asia/Jakarta') returning id`, [tenantId, c])).rows[0].id as string;
  return { tenantId, b1: await br("PB1"), b2: await br("PB2") };
}
async function person(t: T, role: Role, name: string, ...branches: string[]): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('X', $1, true) returning id`, [`pb${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: name });
  const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  if (!WIDE.includes(role)) for (const b of branches.length ? branches : [t.b1]) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: b });
  return { acc, staffId, tenantId: t.tenantId, role, branch: WIDE.includes(role) ? undefined : branches[0] ?? t.b1, name };
}
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) =>
  withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch }), fn);
async function patient(t: T): Promise<string> {
  const x = key().replace(/-/g, "");
  return (await h.admin.query(
    `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, identity_enc, identity_bidx, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
     values ($1, 'RM-' || (1000000000000 + floor(random() * 8999999999999))::bigint::text, 'Pasien Rahasia', '1990-01-01', 'female', 'nik', $3, $4, 'islam', 'Karyawan', 's1', 'kawin', $2,
             (select s.id from staff s where s.tenant_id = $1 limit 1), 'fo_cashier') returning id`, [t.tenantId, t.b1, `v1.1.${x}.${x}.${x}`, (x + x).slice(0, 43)])).rows[0].id as string;
}
// rows the writers stamp with the clock, written with their dates
async function seedRaw(tables: string[], fn: () => Promise<void>) {
  const off: [string, string][] = [];
  for (const tb of tables) for (const r of (await h.admin.query(`select tgname from pg_trigger where tgrelid = $1::regclass and not tgisinternal and tgenabled <> 'D'`, [tb])).rows) off.push([tb, r.tgname]);
  for (const [tb, tg] of off) await h.admin.query(`alter table ${tb} disable trigger ${tg}`);
  try { await fn(); } finally { for (const [tb, tg] of off) await h.admin.query(`alter table ${tb} enable always trigger ${tg}`); }
}

let A: T; let B: T;
let OWN: P; let AUD: P; let MGR: P; let MGR2: P; let DOC: P; let PH: P; let FO: P; let FO2: P; let MK: P; let BOWN: P; let BFO: P;
let facialV: string; let gel: string; let store: string; let batch: string;
const sql = async (text: string, args: unknown[]) => (await h.admin.query(text, args)).rows[0]?.id as string;
const list = async (kind: UnusualKind, p = OWN, w = PER()) => (await as(p, (db) => unusual(db, { ...w }))).rows.filter((r) => r.kind === kind);

beforeAll(async () => {
  setKekRingForTests({ current: 1, keys: new Map([[1, Buffer.alloc(32, 7)]]) });
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 6 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  A = await tenant(); B = await tenant();
  await h.admin.query(`update branches set timezone = 'Asia/Makassar' where id = $1`, [A.b2]); // WITA, one hour ahead
  OWN = await person(A, "owner", "Pemilik Satu"); AUD = await person(A, "auditor", "Auditor Dua"); MGR = await person(A, "manager", "Manajer Tiga"); MGR2 = await person(A, "manager", "Manajer Empat", A.b2);
  DOC = await person(A, "doctor", "Dokter Lima", A.b1, A.b2); PH = await person(A, "pharmacist", "Apoteker Enam"); FO = await person(A, "fo_cashier", "FO Tujuh"); FO2 = await person(A, "fo_cashier", "FO Delapan");
  MK = await person(A, "marketing", "Marketing Sembilan"); BOWN = await person(B, "owner", "Pemilik Klinik B"); BFO = await person(B, "fo_cashier", "FO Klinik B");
  const FH = await person(A, "facility_head", "Penanggung Sepuluh");
  const v = await as(OWN, (db) => publish(db, { kind: "service", code: "PB-FAC" }, {
    name: "Facial Dasar", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 500_000, category: "facial", prep_min: 10, treatment_min: 30, buffer_min: 10,
    indications: "Indikasi", consent_template: "Templat.", delegation: "Dokter", aftercare_text: "Perawatan", eligibility: [{ role: "doctor", mode: "performs" }],
  } as never, "Layanan baru"));
  if (v.approvalId) await as(FH, (db) => decideApproval(db, v.approvalId!, true));
  facialV = v.versionId;
  const cat = (await as(OWN, (db) => publish(db, { kind: "product", code: "PB-GEL" }, { name: "Gel", tax_category: "exempt_medical", tax_basis: "Obat", normal_price: 100_000 } as never, "Produk"))).itemId;
  gel = cat;
  const item = (await as(PH, (db) => saveItem(db, key(), null, { catalogItemId: cat, unit: "pcs", storage: "ruang", highValue: false, active: true }))).itemId as string;
  store = await sql(`select id from depots where branch_id = $1 and is_default`, [A.b1]);
  await as(PH, (db) => receiveCosted(db, key(), null, { itemId: item, batchNo: "PB-1", expiry: localDay(400), quantity: "10", reason: "stok_awal", unitCost: 10_000 }));
  batch = await sql(`select id from stock_batches where tenant_id = $1 and batch_no = 'PB-1'`, [A.tenantId]);
}, 300_000);
afterAll(async () => { setKekRingForTests(undefined); await owner?.end(); await app?.end(); await h?.close(); });

describe("a cash difference stays on the list", () => {
  // the difference a blind first count found, then a recount; the reviewer decides `ok`
  const shift = async (who: P, first: number, second: number, ok: boolean) => {
    const { shiftId } = await as(who, (db) => openShift(db, key(), { openingFloat: 500_000 }));
    await as(who, (db) => submitShiftCount(db, key(), shiftId, { countedCash: 500_000 + first, first: true }));
    await as(who, (db) => submitShiftCount(db, key(), shiftId, { countedCash: 500_000 + second, reason: "Dihitung ulang" }));
    const ap = await sql(`select id from approvals where tenant_id = $1 and type = 'cash_shift_variance' and state = 'pending'`, [A.tenantId]);
    expect(await list("cash_difference")).toEqual(expect.arrayContaining([expect.objectContaining({ subject_id: shiftId, ok: null })])); // not approved yet
    await as(OWN, (db) => decideApproval(db, ap, ok, ok ? undefined : "Belum jelas"));
    return shiftId;
  };
  it("a recount that fits does not hide the 300,000 the first count missed; a refused one is not shown as approved", async () => {
    const fits = await shift(FO, -300_000, 0, true);
    const refused = await shift(FO2, -300_000, -200_000, false);
    const rows = await list("cash_difference");
    expect(rows.find((r) => r.subject_id === fits)).toMatchObject({ amount: 300_000, marks: ["recounted"], by: { name: "FO Tujuh" }, ok: { name: "Pemilik Satu", role: "owner" } });
    expect(rows.find((r) => r.subject_id === refused)).toMatchObject({ amount: 300_000, marks: ["short", "recounted", "rejected"], ok: null });
    expect(rows).toHaveLength(2); // one row per shift
    const all = await as(OWN, (db) => unusual(db, PER()));
    expect(all.people.find((p) => p.side === "ok" && p.staff_id === OWN.staffId)).toMatchObject({ n: 1, amount: 300_000 });
  });
  it("a shift that fits at once is not listed", async () => {
    const { shiftId } = await as(FO, (db) => openShift(db, key(), { openingFloat: 500_000 }));
    await as(FO, (db) => submitShiftCount(db, key(), shiftId, { countedCash: 500_000, first: true }));
    expect((await list("cash_difference")).map((r) => r.subject_id)).not.toContain(shiftId);
  });
});

describe("the kinds made by the stock room, the counter and the treatment room", () => {
  it("a stock count that found less, with its value and its count", async () => {
    const item = await sql(`select item_id as id from stock_batches where id = $1`, [batch]);
    const { countId } = await as(PH, (db) => startCount(db, key(), false, [item]));
    for (const l of (await as(PH, (db) => getCount(db, countId))).lines) await as(PH, (db) => recordCount(db, key(), countId, l.id, String(Number(l.system_qty ?? 0) - 3)));
    await as(PH, (db) => explain(db, countId));
    const r = await as(PH, (db) => submitCount(db, key(), countId, "Hitung bulanan"));
    if (r.state === "pending_approval") await as(OWN, async (db) => decideApproval(db, await sql(`select approval_id as id from stock_counts where id = $1`, [countId]), true));
    expect(await list("stock_variance")).toEqual([expect.objectContaining({ amount: 30_000, marks: ["short"], by: { name: "Apoteker Enam", role: "pharmacist" }, reason: "Hitung bulanan", subject: "stock_count", subject_id: countId })]);
  });
  it("a tester from the shelf, once for a double click, at its cost", async () => {
    const k = key();
    const s = { batchId: batch, depotId: store, quantity: "2", usedBy: PH.staffId, note: "Tester meja depan" };
    await as(PH, (db) => takeSample(db, k, s)); await as(PH, (db) => takeSample(db, k, s));
    expect(await list("sample")).toEqual([expect.objectContaining({ amount: 20_000, by: { name: "Apoteker Enam", role: "pharmacist" }, reason: "Tester meja depan" })]);
    expect((await list("sample", AUD))[0].reason).toBeNull();
  });
  it("a promo code used on a paid bill, with its code for the auditor too; a bill not yet paid uses none", async () => {
    await as(MK, (db) => createPromoCode(db, key(), "PB-HEMAT", 10, { validFrom: localDay(-1), validTo: localDay(30), discountKind: "percent", discountValue: 10, itemIds: [gel] }));
    const { invoiceId } = await as(FO, async (db) => openKasirInvoice(db, key(), { patientId: await patient(A) }));
    await as(FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: gel, quantity: 1, promoCode: "PB-HEMAT" }]));
    expect(await list("promo")).toEqual([]);
    await as(FO, (db) => receivePayment(db, key(), invoiceId, [{ method: "cash", amount: 90_000, cashTendered: 90_000 }]));
    expect(await list("promo", AUD)).toEqual([expect.objectContaining({ amount: 10_000, by: { name: "FO Tujuh", role: "fo_cashier" }, reason: "Kode PB-HEMAT", subject: "invoice", subject_id: invoiceId })]);
  });
  it("a treatment started before payment leads to its visit, which the owner and the auditor can open", async () => {
    let visit = "";
    await seedRaw(["visits", "examinations", "care_plans", "plan_items", "addition_releases"], async () => {
      const pid = await patient(A);
      visit = await sql(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`, [A.tenantId, A.b1, pid, FO.staffId]);
      const ex = await sql(`insert into examinations (tenant_id, branch_id, visit_id, patient_id, author_id) values ($1, $2, $3, $4, $5) returning id`, [A.tenantId, A.b1, visit, pid, DOC.staffId]);
      const cp = await sql(`insert into care_plans (tenant_id, branch_id, patient_id, title, condition, created_exam_id, created_by) values ($1, $2, $3, 'Program', 'Kondisi rahasia', $4, $5) returning id`, [A.tenantId, A.b1, pid, ex, DOC.staffId]);
      const pi = await sql(`insert into plan_items (tenant_id, branch_id, plan_id, examination_id, stage, catalog_version_id, qty) values ($1, $2, $3, $4, 1, $5, 2) returning id`, [A.tenantId, A.b1, cp, ex, facialV]);
      await h.admin.query(`set session_replication_role = replica`);
      try {
        await sql(`insert into addition_releases (tenant_id, branch_id, visit_id, plan_item_id, request_id, authorized_by, consent_id, collector_staff_id, released_by, released_as, command_key)
          values ($1, $2, $3, $4, gen_random_uuid(), $5, gen_random_uuid(), $6, $6, 'fo_cashier', $7) returning id`, [A.tenantId, A.b1, visit, pi, DOC.staffId, FO.staffId, key()]);
      } finally { await h.admin.query(`set session_replication_role = origin`); }
    });
    expect(await list("released_unpaid")).toEqual([expect.objectContaining({ amount: 1_000_000, by: { name: "FO Tujuh", role: "fo_cashier" }, ok: { name: "Dokter Lima", role: null }, subject: "visit", subject_id: visit })]);
    // what the page behind the link reads (kasir/data.ts loadVisit)
    for (const p of [OWN, AUD]) {
      expect(await why(as(p, (db) => kasirVisitLines(db, visit)))).toBe("ok"); expect(await why(as(p, (db) => visitAdditions(db, visit)))).toBe("ok");
    }
    expect(await why(as(AUD, (db) => kasirQueue(db, A.b1)))).toBe("ok");
    expect(await why(as(BOWN, (db) => kasirVisitLines(db, visit)))).toBe("ERR_NOT_FOUND");
  });
});

describe("Piutang and K4 give a debt one age (rulebook 102)", () => {
  it("a bill of 43 days that became a debt today is 43 days old in both; an undone import owes nothing and can still be read", async () => {
    let r = "";
    await seedRaw(["visits", "invoices", "invoice_lines", "receivables", "receivable_lines"], async () => {
      const old = `now() - interval '43 days'`;
      const pid = await patient(B);
      const item = await sql(`insert into catalog_items (tenant_id, kind, code, created_by) values ($1, 'service', 'PB-LAMA', $2) returning id`, [B.tenantId, BOWN.staffId]);
      const ver = await sql(`insert into catalog_versions (tenant_id, item_id, version, state, name, tax_category, tax_basis, normal_price, reason, created_by, created_as)
        values ($1, $2, 1, 'active', 'Layanan', 'exempt_medical', 'Jasa medis', 500000, 'Layanan baru', $3, 'owner') returning id`, [B.tenantId, item, BOWN.staffId]);
      const v = await sql(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by, checked_in_at, closed_at, closed_by) values ($1, $2, $3, 'walk_in', $4, ${old}, ${old}, $4) returning id`, [B.tenantId, B.b1, pid, BOWN.staffId]);
      const i = await sql(`insert into invoices (tenant_id, branch_id, sold_branch_id, patient_id, visit_id, number, state, is_pkp_at_issue, issued_at, issued_by, issued_as, command_key, created_by, created_as)
        values ($1, $2, $2, $3, $4, 'PB-K4', 'issued', false, ${old}, $5, 'fo_cashier', $6, $5, 'fo_cashier') returning id`, [B.tenantId, B.b1, pid, v, BOWN.staffId, key()]);
      const l = await sql(`insert into invoice_lines (tenant_id, branch_id, invoice_id, item_id, catalog_version_id, quantity, unit_price, line_total, receivable_amount, tax_category, tax_basis, vat_base, vat_amount)
        values ($1, $2, $3, $4, $5, 1, 500000, 500000, 500000, 'exempt_medical', 'Jasa medis', 500000, 0) returning id`, [B.tenantId, B.b1, i, item, ver]);
      r = await sql(`insert into receivables (tenant_id, branch_id, patient_id, visit_id, amount, command_key, created_by, created_as) values ($1, $2, $3, $4, 500000, $5, $6, 'fo_cashier') returning id`, [B.tenantId, B.b1, pid, v, key(), BOWN.staffId]);
      await h.admin.query(`insert into receivable_lines (tenant_id, branch_id, receivable_id, invoice_line_id, amount) values ($1, $2, $3, $4, 500000)`, [B.tenantId, B.b1, r, l]);
      // a debt of an import that was undone afterwards
      await h.admin.query(`set session_replication_role = replica`);
      try {
        await sql(`insert into receivables (tenant_id, branch_id, patient_id, amount, command_key, created_by, created_as, is_opening, opening_batch_id, state) values ($1, $2, $3, 900000, $4, $5, 'owner', true, gen_random_uuid(), 'opening_reversed') returning id`, [B.tenantId, B.b1, pid, key(), BOWN.staffId]);
      } finally { await h.admin.query(`set session_replication_role = origin`); }
    });
    for (const p of [BOWN, BFO]) {
      const rows = (await as(p, (db) => piutang(db, null))).receivables;
      expect(rows.find((x) => x.id === r)).toMatchObject({ age_days: 43, bucket: "31-60", billed_on: localDay(-43), state: "open" });
      expect(rows.map((x) => x.state).sort()).toEqual(["open", "opening_reversed"]);
    }
    const k4 = await as(BOWN, (db) => kpi(db, { kpi: "k4", from: localDay(20), to: localDay(20) })); // a day after the definition began, whatever today is
    expect([k4.total, k4.by_dim]).toEqual([500_000, { "61-90": 500_000 }]);
    expect((await as(OWN, (db) => piutang(db, null))).receivables).toEqual([]); // clinic A sees none of it
  });
});

describe("edges", () => {
  const appointment = async (branch: string, at: string) => {
    let id = "";
    await seedRaw(["appointments"], async () => {
      id = await sql(`insert into appointments (tenant_id, branch_id, patient_id, catalog_version_id, performer_staff_id, starts_at, ends_at, state, channel, created_by, created_as)
        values ($1, $2, $3, $4, $5, $6::timestamptz, $6::timestamptz + interval '30 minutes', 'booked', 'phone', $5, 'fo_cashier') returning id`, [A.tenantId, branch, await patient(A), facialV, DOC.staffId, at]);
    });
    return id;
  };
  it("an appointment at 23.30 WIB counts on that day in Jakarta and on the next one in a WITA branch", async () => {
    const day = localDay(5); const next = localDay(6);
    await as(MGR, async (db) => cancelByClinicShown(db, key(), await appointment(A.b1, `${day}T23:30:00+07:00`), "Listrik padam", "none"));
    await as(MGR2, async (db) => cancelByClinicShown(db, key(), await appointment(A.b2, `${day}T23:30:00+07:00`), "Listrik padam", "none"));
    await as(MGR, async (db) => cancelByClinicShown(db, key(), await appointment(A.b1, `${next}T00:00:00+07:00`), "Listrik padam", "none", "doctor"));
    const on = async (d: string) => (await as(OWN, (db) => clinicCancellations(db, { from: d, to: d }))).map((x) => [x.branch_id === A.b1 ? "WIB" : "WITA", x.cause, x.n]);
    expect(await on(day)).toEqual([["WIB", "clinic", 1]]);
    expect((await on(next)).sort()).toEqual([["WIB", "doctor", 1], ["WITA", "clinic", 1]]);
  });
  it("two people cancel one appointment at once: one cause is kept; a used key with another cause is refused", async () => {
    const id = await appointment(A.b1, `${localDay(7)}T10:00:00+07:00`);
    const racers = [
      { who: MGR, key: key(), reason: "Alat rusak", cause: "clinic" as const, other: "doctor" as const },
      { who: OWN, key: key(), reason: "Dokter menunda", cause: "doctor" as const, other: "clinic" as const },
    ];
    const r = await Promise.all(racers.map((x) => why(as(x.who, (db) => cancelByClinicShown(db, x.key, id, x.reason, "none", x.cause)))));
    expect([...r].sort()).toEqual(["ERR_VERSION_CONFLICT", "ok"]);
    const winner = racers[r.indexOf("ok")];
    const n1 = (await as(OWN, (db) => clinicCancellations(db, { from: localDay(7), to: localDay(7) })));
    expect(n1.map((x) => [x.cause, x.n])).toEqual([[winner.cause, 1]]);
    expect(await why(as(winner.who, (db) => cancelByClinicShown(db, winner.key, id, winner.reason, "none", winner.other)))).toBe("ERR_IDEMPOTENCY_CONFLICT");
  });
  it("a very large payout stays whole rupiah and first; a period of more than 366 days and one that ends before it starts are refused", async () => {
    await seedRaw(["balance_accounts", "balance_entries"], async () => {
      const acct = await sql(`insert into balance_accounts (tenant_id, patient_id) values ($1, $2) returning id`, [A.tenantId, await patient(A)]);
      await sql(`insert into balance_entries (tenant_id, account_id, branch_id, kind, amount, balance_after, source_kind, source_id, reason, command_key, created_by, created_as)
        values ($1, $2, $3, 'cash_refund', -999999999999, 0, 'balance_payout', $4, 'Uji nilai besar', $5, $6, 'owner') returning id`, [A.tenantId, acct, A.b1, key(), key(), OWN.staffId]);
    });
    expect((await as(OWN, (db) => unusual(db, PER()))).rows[0]).toMatchObject({ kind: "balance_payout", amount: 999_999_999_999 });
    expect(await why(as(OWN, (db) => unusual(db, { from: localDay(-400), to: localDay() })))).toBe("ERR_INVALID_INPUT");
    expect(await why(as(OWN, (db) => unusual(db, { from: localDay(1), to: localDay() })))).toBe("ERR_INVALID_INPUT");
  });
  it("a clinic without a single row gets an empty list, not an error", async () => {
    const C = await tenant(); const p = await person(C, "owner", "Pemilik Baru");
    expect(await as(p, (db) => unusual(db, PER()))).toMatchObject({ rows: [], counts: {}, people: [] });
  });
});
