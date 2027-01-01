// T-078 Done-when: refunds go to the patient balance by default (PR-21) and in cash only as an approved exception (B-04, SET-11),
// the Admin Pusat boundary (PR-63), the owner write-off and the requested one (PR-37: maker-checker, mandatory reason, audit), the
// receivable conversion of a visit's delivered unpaid remainder (PR-15 module level), and money scenarios 9 (9b), 15 (15b) and the
// receivable half of 3 (3b). Plus the plan reviews: the shared moved_to_balance ceiling and the pending cash refund's reserved room,
// the returned product back to its batch at the moving average (DATA-61), an undelivered product's dispensing cancelled, the
// handover blocked while a refund is pending, collection by any tender incl. the balance, a void refused after conversion, the
// patient merge refused with an open receivable, readers per role, branch and tenant (the auditor masked), and two T-077 review
// carry-overs (a deposit refused with the VAT gate closed; a deposit after a patient merge). Synthetic data (MIG-2).
import pg from "pg";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { CommandError } from "../../src/lib/command";
import { setKekRingForTests } from "../../src/lib/keys/runtime";
import { decideEvidence, uploadEvidence } from "../../src/modules/compliance/compliance";
import { setTaxProfile } from "../../src/modules/tax/tax";
import { cancelApproval, decideApproval } from "../../src/modules/approvals/approvals";
import { ownRequests } from "../../src/modules/approvals/own-requests";
import { releaseAddition } from "../../src/modules/cashier/additions/additions";
import { issueKasirInvoice, kasirQueue, openKasirInvoice, receivePayment, requestVoid } from "../../src/modules/cashier/kasir/kasir";
import { publish } from "../../src/modules/catalog/catalog";
import { captureConsent, consentText } from "../../src/modules/clinical/consent/consent";
import { addPlanItem, createPlan, openExam } from "../../src/modules/clinical/exam/exam";
import { signRecord, type StepUp } from "../../src/modules/clinical/records/records";
import { createRequest, decideRequest } from "../../src/modules/clinical/requests/requests";
import { createDepot, transferBetweenDepots } from "../../src/modules/inventory/depots/depots";
import { receiveStock, saveItem } from "../../src/modules/inventory/stock";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { enableMockPort } from "../../src/modules/payments/payments";
import { addPrescriptionItem, confirmSelection, createPrescription, prepareDispensing, signPrescription, type SelectionItem } from "../../src/modules/pharmacy/pharmacy";
import { handOver } from "../support/hand-over";
import { correctionSheet, correctMethod } from "../../src/modules/cashier/corrections/corrections";
import { collectReceivable, convertToReceivable, payRefund, piutang, receivableSource, refundOptions, refundPicks, requestRefund, requestWriteOff, writeOffAsOwner } from "../../src/modules/cashier/receivables/receivables";
import { setInstalmentSchedule } from "../../src/modules/packages/schedules/schedules";
import { changeSetting } from "../../src/modules/settings/settings";
import { mergePatients } from "../../src/modules/patients/merge/merge";
import { blockersOf, finishTreatment, startTreatment } from "../../src/modules/treatment/treatment";
import { closeVisit } from "../../src/modules/visits/visits";
import { payState } from "../../src/app/(app)/kasir/labels";
import { unitLimit } from "../../src/app/(app)/piutang/refund-limit";
import { createHarness, type Harness, testPool } from "../rls/harness";
import { wibDay } from "../support/dates";
import { shownSubject } from "../support/approval-subject";
import { png } from "../support/png";
import { stepUpForTests } from "../support/step-up";
import { meet } from "../support/held";
import { before0634 } from "../support/before-0634";

process.env.DEPLOY_ENV = "local";
// The page of a receivable on the real database, as one signed-in person.
const io = vi.hoisted(() => ({ rc: null as unknown, pool: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined, set() {}, delete() {} }) })); // the page and the action of a debt read which drawer this browser shows
vi.mock("next/navigation", () => ({ unstable_rethrow: () => {}, useRouter: () => ({ push() {}, refresh() {} }), usePathname: () => "/", useSearchParams: () => new URLSearchParams(), redirect: (to: string) => { throw new Error(`redirect ${to}`); }, notFound: () => { throw new Error("not found"); } }));
vi.mock("@/components/ui/button", () => import("../../src/components/ui/button"));
vi.mock("../../src/modules/org/context/store", () => ({ requestContext: async () => io.rc, appPool: async () => io.pool }));

let h: Harness;
let app: pg.Pool;
let worker: pg.Pool;
let threads: string, threadsV: string;
let owner: pg.Pool;
let n = 0;
type T = { tenantId: string; b1: string; b2: string };
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string };
const TENANT_WIDE = ["owner", "finance", "admin_pusat", "purchasing", "marketing", "central_cs", "auditor"];
const STEP: StepUp = stepUpForTests();
const CHECKS = { identity: true, validity: true, dose: true, allergy: true, clarification: true, label: true, counselling: true };
const day = wibDay; // HYG-018: the Asia/Jakarta calendar date (the branch-local day the writers compare with)
const EDC = { card_type: "debit", bank: "BCA", trace: "123456", approval_code: "A1B2C3" };

async function tenant(): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Piutang Sintetis', 'emkm')`, [tenantId]);
  const br = async (c: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $2, 'Asia/Jakarta') returning id`, [tenantId, c])).rows[0].id as string;
  return { tenantId, b1: await br("PB1"), b2: await br("PB2") };
}
async function person(t: T, role: Role, ...branches: string[]): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('X', $1, true) returning id`, [`rcv${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: `Staf Piutang ${n}` });
  const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  if (!TENANT_WIDE.includes(role)) for (const b of branches.length ? branches : [t.b1]) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: b });
  return { acc, staffId, tenantId: t.tenantId, role, branch: TENANT_WIDE.includes(role) ? undefined : branches[0] ?? t.b1 };
}
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) =>
  withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch }), fn);
const key = () => crypto.randomUUID();
const why = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? `${e.code}:${(e as { reason?: string }).reason ?? ""}` : `raw:${e.code ?? e.message}`));
const code = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? e.code : `raw:${e.code ?? e.message}`));
async function credential(t: T, p: P, branch: string) {
  for (const [kind, b] of [["str", null], ["sip", branch]] as const) {
    const id = (await h.admin.query(
      `insert into staff_credentials (tenant_id, staff_id, kind, number, issuer, profession, branch_id, valid_from, expires_on, recorded_by)
       values ($1, $2, $3, $4, 'Konsil Kesehatan', 'dokter', $5, '2024-01-01', $6, $7) returning id`,
      [t.tenantId, p.staffId, kind, `NO-${++n}`, b, b ? "2099-12-31" : null, OWN.staffId])).rows[0].id as string;
    await h.admin.query(`update staff_credentials set state = 'verified', decided_by = $2, decided_at = now() where id = $1`, [id, FH.staffId]);
  }
}
async function patient(t: T, branch: string, name: string): Promise<string> {
  const id = crypto.randomUUID().replace(/-/g, "");
  return (await h.admin.query(
    `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, identity_enc, identity_bidx, religion, occupation, education,
                           marital_status, registered_branch_id, created_by, created_as)
     values ($1, 'RM-' || (1000000000000 + floor(random() * 8999999999999))::bigint::text, $5, '1990-01-01', 'female', 'nik', $3, $4, 'islam', 'Karyawan', 's1', 'kawin', $2,
             (select s.id from staff s where s.tenant_id = $1 limit 1), 'fo_cashier') returning id`,
    [t.tenantId, branch, `v1.1.${id}.${id}.${id}`, (id + id).slice(0, 43), name])).rows[0].id as string;
}
const consent = async (v: string, planId: string) => {
  const t = await as(DOC, (db) => consentText(db, v, planId));
  await as(DOC, (db) => captureConsent(db, key(), { visitId: v, planId, signer: "patient", expectedHash: t.content_hash, signature: png() }));
};
// A visit with a signed exam, a plan of one initial item (facial ×1), the consent, the selection confirmed and the
// initial bill issued and (optionally) paid in cash.
async function visitReady(o: { pay?: boolean; name?: string } = {}) {
  const pid = await patient(A, A.b1, o.name ?? "Pasien Tambahan");
  const v = (await h.admin.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`,
    [A.tenantId, A.b1, pid, FO.staffId])).rows[0].id as string;
  const { examId } = await as(DOC, (db) => openExam(db, key(), v));
  const { planId } = await as(DOC, (db) => createPlan(db, key(), examId, "Program Tambahan", "Kondisi rahasia pasien"));
  const { itemId } = await as(DOC, (db) => addPlanItem(db, key(), examId, planId, { stage: 1, catalog_version_id: facialV, qty: 1 }));
  await as(DOC, (db) => signRecord(db, key(), examId, STEP));
  await consent(v, planId);
  await as(BC, (db) => confirmSelection(db, key(), v, { items: [{ planItemId: itemId }] }));
  const { invoiceId } = await as(FO, (db) => openKasirInvoice(db, key(), { patientId: pid, visitId: v }));
  await as(FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: facial, quantity: 1 }]));
  if (o.pay !== false) await as(FO, (db) => receivePayment(db, key(), invoiceId, [{ method: "cash", amount: 500_000, cashTendered: 500_000 }]));
  return { pid, v, examId, planId, itemId, invoiceId };
}
type S = Awaited<ReturnType<typeof visitReady>>;
// The nurse proposes an addition in the room; the doctor approves; the patient agrees (a new consent covering it).
async function addition(s: S, o: { version?: string; qty?: number; agree?: boolean; approve?: boolean } = {}) {
  const { requestId } = await as(NUR, (db) => createRequest(db, key(), s.v, {
    kind: "addition", planId: s.planId, catalogVersionId: o.version ?? fillerV, stage: 1, qty: o.qty ?? 1, reason: "Lipatan nasolabial dalam",
  }));
  if (o.approve === false) return { requestId, itemId: "" };
  const d = await as(DOC, (db) => decideRequest(db, key(), requestId, true, null));
  const itemId = (d as { item_id: string }).item_id;
  if (o.agree !== false) await consent(s.v, s.planId);
  return { requestId, itemId };
}
const release = (who: P, itemId: string, collector = FO.staffId, k = key()) => as(who, (db) => releaseAddition(db, k, itemId, collector));
const start = (v: string, itemId: string, who = DOC) => as(who, (db) => startTreatment(db, key(), v, { planItemId: itemId, performerId: who.staffId, identityConfirmed: true }));
const finish = (eid: string, outcome: "completed" | "medical_stop" | "clinic_stop" | "patient_stop" = "completed", who = DOC) =>
  as(who, (db) => finishTreatment(db, key(), eid, outcome === "completed" ? { outcome } : { outcome, reason: "Alasan berhenti uji" }));
async function billAddition(s: S, itemId: string, item = filler, qty = 1) {
  const { invoiceId } = await as(FO, (db) => openKasirInvoice(db, key(), { patientId: s.pid, visitId: s.v }));
  await as(FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: item, quantity: qty, planItemId: itemId }]));
  return invoiceId;
}
const payment = async (v: string) => (await h.admin.query(`select payment from visits where id = $1`, [v])).rows[0].payment as string;
const close = (v: string, who = FO) => why(as(who, (db) => closeVisit(db, key(), v)));

let A: T; let B: T;
let AP: P; let MGR2: P; let RO: P; let serum: string; let serumItem: string;
let OWN: P; let FH: P; let DOC: P; let NUR: P; let BC: P; let FO: P; let FOB2: P; let MGR: P; let FIN: P; let AU: P; let PH: P; let BFO: P;
let facial: string; let facialV: string; let filler: string; let fillerV: string;

beforeAll(async () => {
  setKekRingForTests({ current: 1, keys: new Map([[1, Buffer.alloc(32, 7)]]) });
  h = await createHarness();
  const login = h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE]));
  app = await openAppPool({ connectionString: login, max: 6 });
  worker = await openAppPool({ connectionString: login, max: 2 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  A = await tenant();
  B = await tenant();
  OWN = await person(A, "owner"); FH = await person(A, "facility_head", A.b1); DOC = await person(A, "doctor", A.b1); NUR = await person(A, "nurse", A.b1);
  BC = await person(A, "bc", A.b1); FO = await person(A, "fo_cashier", A.b1); FOB2 = await person(A, "fo_cashier", A.b2);
  MGR = await person(A, "manager", A.b1); FIN = await person(A, "finance"); AU = await person(A, "auditor"); PH = await person(A, "pharmacist", A.b1);
  BFO = await person(B, "fo_cashier", B.b1);
  AP = await person(A, "admin_pusat"); MGR2 = await person(A, "manager", A.b1); RO = await person(A, "records_officer", A.b1);
  await credential(A, DOC, A.b1);
  const svc = async (c: string, name: string, price: number, category = "facial") => {
    const v = await as(OWN, (db) => publish(db, { kind: "service", code: c }, {
      name, tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: price, category, prep_min: 10, treatment_min: 30, buffer_min: 10,
      indications: "Indikasi", consent_template: `Templat persetujuan ${name}.`, delegation: "Dokter", aftercare_text: "Perawatan",
      eligibility: [{ role: "doctor", mode: "performs" }, ...(category === "threads" ? [] : [{ role: "nurse", mode: "performs" }])],
    } as never, "Layanan baru"));
    if (v.approvalId) await as(FH, (db) => db.query(`select approval_decide($1, true, null)`, [v.approvalId]));
    return v;
  };
  const f = await svc("TB-FAC", "Facial Dasar", 500_000); facial = f.itemId; facialV = f.versionId;
  const g = await svc("TB-FIL", "Filler Tambahan", 400_000); filler = g.itemId; fillerV = g.versionId;
  const th = await svc("TB-BNG", "Benang Uji", 500_000, "threads"); threads = th.itemId; threadsV = th.versionId; // sold by the amount: two go in at one visit (0641)
  await as(MGR, (db) => enableMockPort(db));
  // A product with stock in an apotek depot (scenario 15: serum 333,000).
  serum = (await as(OWN, (db) => publish(db, { kind: "product", code: "PB-SRM" }, { name: "Serum Refund", tax_category: "non_object", tax_basis: "Barang", normal_price: 333_000 } as never, "Produk"))).itemId;
  await as(PH, (db) => saveItem(db, key(), null, { catalogItemId: serum, unit: "pcs", storage: "ruang", highValue: false, active: true }));
  serumItem = (await h.admin.query(`select id from stock_items where catalog_item_id = $1`, [serum])).rows[0].id;
  const g1 = (await h.admin.query(`select id from depots where branch_id = $1 and is_default`, [A.b1])).rows[0].id;
  const apt = (await as(PH, (db) => createDepot(db, key(), { branchId: null, name: "Apotek Piutang", kind: "apotek" }))).depotId;
  const batch = (await as(PH, (db) => receiveStock(db, key(), null, { itemId: serumItem, batchNo: "PB-B1", expiry: day(200), quantity: "40", reason: "stok_awal" }))).batchId;
  await as(PH, (db) => transferBetweenDepots(db, key(), { fromDepotId: g1, toDepotId: apt, lines: [{ batchId: batch, quantity: "40" }] }));
}, 300_000);
afterAll(async () => {
  setKekRingForTests(undefined);
  await app?.end();
  await worker?.end();
  await owner?.end();
  await h?.close();
});

// ── helpers ──
const balance = async (pid: string) => Number((await h.admin.query(`select coalesce((select balance from balance_accounts where patient_id = $1), 0) b`, [pid])).rows[0].b);
const entries = async (pid: string) => (await h.admin.query(
  `select kind, amount::int a, source_kind from balance_entries where account_id = (select id from balance_accounts where patient_id = $1) order by seq`, [pid])).rows
  .map((r) => [r.kind, r.a, r.source_kind]);
const refundRow = async (id: string) => (await h.admin.query(`select * from refunds where id = $1`, [id])).rows[0];
const lineOf = async (invoiceId: string, item?: string) => (await h.admin.query(
  `select * from invoice_lines where invoice_id = $1 ${item ? "and item_id = $2" : ""} order by created_at limit 1`, item ? [invoiceId, item] : [invoiceId])).rows[0];
const events = async (kind: string, id: string) => (await h.admin.query(`select type from domain_events where aggregate_kind = $1 and aggregate_id = $2 order by occurred_at, id`, [kind, id])).rows.map((r) => r.type);
// A counter sale of serum ×q to a patient, paid in cash; handed over when `hand`.
async function counterSale(q = 1, hand = true, name = "Pasien Refund") {
  const pid = await patient(A, A.b1, name);
  // Jual Cepat to a named patient: a counter invoice with a patient (dispensings are made for counter sales).
  const { invoiceId } = await as(FO, (db) => openKasirInvoice(db, key(), { counter: true, patientId: pid }));
  await as(FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: serum, quantity: q }]));
  await as(FO, (db) => receivePayment(db, key(), invoiceId, [{ method: "cash", amount: 333_000 * q, cashTendered: 333_000 * q }]));
  const d = (await h.admin.query(`select d.id from dispensings d join invoice_lines l on l.id = d.invoice_line_id where l.invoice_id = $1`, [invoiceId])).rows[0]?.id as string;
  if (hand && d) {
    await as(PH, (db) => prepareDispensing(db, key(), d));
    await as(PH, (db) => handOver(db, key(), d, { checks: CHECKS }));
  }
  return { pid, invoiceId, dispensing: d, line: (await lineOf(invoiceId)).id as string };
}

describe("money scenario 15 and PR-21: a product refund", () => {
  it("15a: delivered serum refunded to balance by default: paid at once, moved_to_balance, from_refund, the unit back to its batch, ProductReturned", async () => {
    const s = await counterSale(1);
    const opts = await as(FO, (db) => refundOptions(db, s.invoiceId));
    expect(opts.lines.map((l) => [l.room, l.delivered, l.blocked])).toEqual([[333_000, true, null]]);
    const r = await as(FO, (db) => requestRefund(db, key(), s.line, { amount: 333_000, reason: "Pasien berubah pikiran", returnedQuantity: 1 }));
    expect([r.state, r.approval_id]).toEqual(["paid", null]);
    const row = await refundRow(r.refund_id);
    expect([row.destination, row.delivered, Number(row.vat_reversed), row.returned_quantity]).toEqual(["balance", true, 0, 1]);
    expect(await balance(s.pid)).toBe(333_000);
    expect(await entries(s.pid)).toEqual([["from_refund", 333_000, "refund"]]);
    expect(Number((await lineOf(s.invoiceId)).moved_to_balance)).toBe(333_000);
    const mv = (await h.admin.query(`select kind, leg, quantity::int q, source_kind from stock_movements where source_id = $1`, [r.refund_id])).rows;
    expect(mv).toEqual([{ kind: "return", leg: null, q: 1, source_kind: "refund" }]);
    // one transaction: the events share now() and uuid v7 does not order within a millisecond, so compare as a set
    expect((await events("refund", r.refund_id)).sort()).toEqual(["ProductReturned", "RefundPaid"]);
    // No cash left the drawer: no payment row for the refund; nothing more to refund on the line.
    expect(await code(as(FO, (db) => requestRefund(db, key(), s.line, { amount: 1, reason: "Lagi" })))).toBe("ERR_VERSION_CONFLICT");
  });

  it("0393: the bill to refund is found by number, name or No. RM, however old; another branch or clinic finds nothing", async () => {
    const s = await counterSale(1);
    const p = (await h.admin.query<{ mrn: string; name: string; number: string }>(
      `select p.mrn, p.full_name as name, i.number from invoices i join patients p on p.id = i.patient_id where i.id = $1`, [s.invoiceId])).rows[0];
    const find = async (who: P, q: string | null) => (await as(who, (db) => refundPicks(db, q))).map((x) => x.id);
    for (const q of [p.number.toLowerCase(), p.mrn, ` ${p.name.toUpperCase()} `, null]) expect(await find(FO, q)).toContain(s.invoiceId);
    expect(await find(FO, "%")).toEqual([]); // a sign is a sign, not a pattern
    for (const who of [FOB2, BFO]) expect(await find(who, p.number)).not.toContain(s.invoiceId);
    expect(await code(as(FO, (db) => refundPicks(db, "x".repeat(101))))).toBe("ERR_INVALID_INPUT");
  });

  it("15b: the cash exception: requested → approved by the owner (maker-checker) → paid at the drawer: from_refund then cash_refund", async () => {
    const s = await counterSale(1);
    const r = await as(FO, (db) => requestRefund(db, key(), s.line, { amount: 333_000, destination: "cash", reason: "Pasien minta tunai", returnedQuantity: 1 }));
    expect(r.state).toBe("requested");
    expect((await as(FO, (db) => ownRequests(db))).rows.find((x) => x.about?.invoice_id === s.invoiceId)).toMatchObject({ kind: "refund_exception", state: "pending", about: { invoice: expect.any(String) } }); // 0200: which bill
    // Nothing moves yet; the room is reserved.
    expect(await balance(s.pid)).toBe(0);
    expect((await as(FO, (db) => refundOptions(db, s.invoiceId))).lines[0].room).toBe(0);
    // The pending cash refund's room is not refunded twice (refund_reserved).
    expect(await why(as(FO, (db) => requestRefund(db, key(), s.line, { amount: 1, reason: "Dua kali" })))).toBe("ERR_VERSION_CONFLICT:refund_above_paid");
    expect(await code(as(FO, (db) => payRefund(db, key(), r.refund_id, "cash")))).toBe("ERR_VERSION_CONFLICT");
    // The manager under the default SET-11 (owner only) is refused; the requester cannot approve their own.
    expect(await code(as(MGR, (db) => decideApproval(db, r.approval_id!, true)))).toBe("ERR_FORBIDDEN");
    expect(await as(OWN, (db) => shownSubject(db, "owner", r.approval_id!))).toMatchObject({ changes: [{ label: "Uang pasien di item ini", after: "Rp0" }], impact: [expect.stringContaining("Rp333.000"), "Dibayar tunai, sesuai cara pasien membayar."], link: { href: `/piutang/refund/${r.refund_id}` } }); // 0196
    await as(OWN, (db) => decideApproval(db, r.approval_id!, true));
    expect((await refundRow(r.refund_id)).state).toBe("approved");
    const k = key();
    await as(FO, (db) => payRefund(db, k, r.refund_id, "cash"));
    const row = await refundRow(r.refund_id);
    expect([row.state, row.paid_method]).toEqual(["paid", "cash"]);
    expect(await entries(s.pid)).toEqual([["from_refund", 333_000, "refund"], ["cash_refund", -333_000, "refund"]]);
    expect(await balance(s.pid)).toBe(0);
    expect((await events("refund", r.refund_id)).sort()).toEqual(["ProductReturned", "RefundApproved", "RefundPaid"]);
    expect((await as(FO, (db) => payRefund(db, k, r.refund_id, "cash"))).replayed).toBe(true);
    // Another branch's FO does not see it; a refund is never deleted.
    expect(await code(as(FOB2, (db) => payRefund(db, key(), r.refund_id, "cash")))).toBe("ERR_NOT_FOUND");
    expect(await h.admin.query(`delete from refunds where id = $1`, [r.refund_id]).then(() => "ok", (e) => e.message as string)).toMatch(/never deleted/);
  });

  it("PR-37 maker-checker and SET-11: a manager requests, may not approve their own; with owner_manager another manager approves; rejected → failed, the room freed", async () => {
    const s = await counterSale(1);
    const r = await as(MGR, (db) => requestRefund(db, key(), s.line, { amount: 30_000, destination: "cash", reason: "Kemasan rusak" }));
    expect(await code(as(MGR, (db) => decideApproval(db, r.approval_id!, true)))).toBe("ERR_APPROVER_IS_REQUESTER");
    await as(OWN, (db) => changeSetting(db, { key: "SET-11", branchId: null, value: "owner_manager", reason: "Manajer boleh" }));
    try {
      await as(MGR2, (db) => decideApproval(db, r.approval_id!, true));
      expect((await refundRow(r.refund_id)).state).toBe("approved");
      expect(await why(as(FO, (db) => requestRefund(db, key(), s.line, { amount: 5_000, destination: "cash", reason: "Kemasan rusak lagi" })))).toBe("ERR_VERSION_CONFLICT:refund_first"); // 0634
      await as(FO, (db) => payRefund(db, key(), r.refund_id, "cash"));
      // 0249: what a manager approves counts together with what the line already gave away (SET-12: 10%)
      const more = await as(FO, (db) => requestRefund(db, key(), s.line, { amount: 5_000, destination: "cash", reason: "Kemasan rusak lagi" }));
      expect(await code(as(MGR2, (db) => decideApproval(db, more.approval_id!, true)))).toBe("ERR_FORBIDDEN");
      await as(FO, (db) => cancelApproval(db, more.approval_id!));
    } finally {
      await as(OWN, (db) => changeSetting(db, { key: "SET-11", branchId: null, restore: true, reason: "Kembali" }));
    }
    const r2 = await as(FO, (db) => requestRefund(db, key(), s.line, { amount: 100_000, destination: "cash", reason: "Kemasan rusak lagi" }));
    expect((await as(FO, (db) => refundOptions(db, s.invoiceId))).lines[0].room).toBe(203_000);
    await as(OWN, (db) => decideApproval(db, r2.approval_id!, false, "Tidak sesuai kebijakan"));
    expect([(await refundRow(r2.refund_id)).state, (await refundRow(r2.refund_id)).failure_code]).toEqual(["failed", "rejected"]);
    expect((await as(FO, (db) => refundOptions(db, s.invoiceId))).lines[0].room).toBe(303_000);
    // A requester may withdraw a pending request (cancelled → failed).
    const r3 = await as(FO, (db) => requestRefund(db, key(), s.line, { amount: 1_000, destination: "cash", reason: "Coba tarik" }));
    await as(FO, (db) => cancelApproval(db, r3.approval_id!));
    expect((await refundRow(r3.refund_id)).failure_code).toBe("cancelled");
  });

  it("the same refund from two open pages is recorded once: the page posts what it showed as refundable", async () => {
    const s = await counterSale(1);
    const ask = (k: string, seen: number) => as(OWN, (db) => requestRefund(db, k, s.line, { amount: 50_000, reason: "Potongan setelah layanan" }, { invoiceId: s.invoiceId, room: seen }));
    const k = key();
    await ask(k, 333_000);
    const two = await meet(h.admin, A.tenantId, () => [1, 2].map(() => why(ask(key(), 283_000))));
    expect(two.sort()).toEqual(["ERR_VERSION_CONFLICT:refund_moved", "ok"]);
    expect(await why(ask(k, 333_000))).toBe("ok"); // a resend of the first
    expect((await as(FO, (db) => refundOptions(db, s.invoiceId))).lines[0].room).toBe(233_000);
  });

  it("refusals: above paid, unpaid line, the owner's cash request, a counter sale without a patient, returned quantity above handed; roles and branches", async () => {
    const s = await counterSale(1);
    expect(await why(as(FO, (db) => requestRefund(db, key(), s.line, { amount: 333_001, reason: "Terlalu besar" })))).toBe("ERR_VERSION_CONFLICT:refund_above_paid");
    expect(await why(as(OWN, (db) => requestRefund(db, key(), s.line, { amount: 1_000, destination: "cash", reason: "Owner tunai" }))))
      .toBe("ERR_FORBIDDEN:an owner refunds to balance; a cash refund is requested by staff");
    expect(await code(as(FO, (db) => requestRefund(db, key(), s.line, { amount: 1_000, reason: "Lebih", returnedQuantity: 2 })))).toBe("ERR_INVALID_INPUT");
    const pid = await patient(A, A.b1, "Pasien Belum Bayar");
    const { invoiceId } = await as(FO, (db) => openKasirInvoice(db, key(), { counter: true, patientId: pid }));
    await as(FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: serum, quantity: 1 }]));
    const unpaidLine = (await lineOf(invoiceId)).id as string;
    expect(await why(as(FO, (db) => requestRefund(db, key(), unpaidLine, { amount: 1_000, reason: "Belum bayar" })))).toBe("ERR_VERSION_CONFLICT:line_unpaid");
    const { invoiceId: anon } = await as(FO, (db) => openKasirInvoice(db, key(), { counter: true }));
    await as(FO, (db) => issueKasirInvoice(db, key(), anon, [{ itemId: serum, quantity: 1 }]));
    await as(FO, (db) => receivePayment(db, key(), anon, [{ method: "cash", amount: 333_000, cashTendered: 333_000 }]));
    const anonLine = (await lineOf(anon)).id as string;
    expect(await why(as(FO, (db) => requestRefund(db, key(), anonLine, { amount: 1_000, reason: "Tanpa pasien" })))).toBe("ERR_VERSION_CONFLICT:invoice_without_patient");
    for (const p of [DOC, AU, PH]) expect(await code(as(p, (db) => requestRefund(db, key(), s.line, { amount: 1_000, reason: "Peran lain" }))), p.role).toBe("ERR_FORBIDDEN");
    expect(await code(as(FOB2, (db) => requestRefund(db, key(), s.line, { amount: 1_000, reason: "Cabang lain" })))).toBe("ERR_NOT_FOUND");
    expect(await code(as(BFO, (db) => requestRefund(db, key(), s.line, { amount: 1_000, reason: "Tenant lain" })))).toBe("ERR_NOT_FOUND");
  });

  it("PR-21: an undelivered product refunded to balance: its queued dispensing is cancelled; a pending cash refund blocks the handover", async () => {
    const s = await counterSale(1, false);
    const r = await as(FO, (db) => requestRefund(db, key(), s.line, { amount: 333_000, reason: "Belum diambil" }));
    expect((await refundRow(r.refund_id)).delivered).toBe(false);
    expect((await h.admin.query(`select state from dispensings where id = $1`, [s.dispensing])).rows[0].state).toBe("cancelled");
    expect(await balance(s.pid)).toBe(333_000);
    const t = await counterSale(1, false, "Pasien Tunggu Refund");
    await as(FO, (db) => requestRefund(db, key(), t.line, { amount: 333_000, destination: "cash", reason: "Minta tunai" }));
    expect(await code(as(PH, (db) => prepareDispensing(db, key(), t.dispensing)))).not.toBe("ok");
  });

  it("PR-63: Admin Pusat cannot request, pay, decide a refund, write off or read Piutang", async () => {
    const s = await counterSale(1);
    const r = await as(FO, (db) => requestRefund(db, key(), s.line, { amount: 10_000, destination: "cash", reason: "Uji Admin Pusat" }));
    expect(await code(as(AP, (db) => requestRefund(db, key(), s.line, { amount: 1_000, reason: "Admin" })))).toBe("ERR_FORBIDDEN");
    expect(await code(as(AP, (db) => decideApproval(db, r.approval_id!, true)))).not.toBe("ok");
    expect((await refundRow(r.refund_id)).state).toBe("requested");
    expect(await code(as(AP, (db) => payRefund(db, key(), r.refund_id, "cash")))).toBe("ERR_FORBIDDEN");
    expect(await code(as(AP, (db) => piutang(db, null)))).toBe("ERR_FORBIDDEN");
  });
});

describe("the PKP variant (scenario 15 PKP / 19 pattern): VAT reversed in proportion on a refund", () => {
  it("a taxable line paid in full recognises its VAT; a partial refund to balance reverses the same share; the rest stays recognised", async () => {
    const C = await tenant();
    const cown = await person(C, "owner"); const cfo = await person(C, "fo_cashier", C.b1); const cfin = await person(C, "finance");
    const pdf = Buffer.from(`%PDF-1.7\nsaran pajak refund\n%%EOF\n`);
    const { fileId } = await as(cfin, (db) => uploadEvidence(db, { obligationKey: "tax_advice", fileName: "saran.pdf", content: pdf, expertName: "Konsultan Pajak Sintetis", documentDate: "2026-10-01" }));
    const it = (await h.admin.query(`select item_id from evidence_files where id = $1`, [fileId])).rows[0].item_id;
    await as(cown, (db) => decideEvidence(db, it, fileId, "approved"));
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date());
    await as(cown, (db) => setTaxProfile(db, key(), { isPkp: true, pkpEffectiveFrom: today, npwp: "012345678901234", reason: "PKP" }));
    const tx = (await as(cown, (db) => publish(db, { kind: "product", code: "PK-SRM" }, { name: "Serum Pajak", tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 333_000 } as never, "Produk"))).itemId;
    const pid = await patient(C, C.b1, "Pasien PKP Refund");
    const { invoiceId } = await as(cfo, (db) => openKasirInvoice(db, key(), { patientId: pid }));
    await as(cfo, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: tx, quantity: 1 }]));
    await as(cfo, (db) => receivePayment(db, key(), invoiceId, [{ method: "cash", amount: 333_000, cashTendered: 333_000 }]));
    let l = await lineOf(invoiceId);
    expect([Number(l.vat_base), Number(l.vat_amount), Number(l.vat_recognised_amount)]).toEqual([300_000, 33_000, 33_000]);
    const r = await as(cown, (db) => requestRefund(db, key(), l.id, { amount: 111_000, reason: "Sebagian dikembalikan" }));
    l = await lineOf(invoiceId);
    expect([Number((await refundRow(r.refund_id)).vat_reversed), Number(l.vat_reversed_amount), Number(l.moved_to_balance)]).toEqual([11_000, 11_000, 111_000]);
    await as(cown, (db) => requestRefund(db, key(), l.id, { amount: 222_000, reason: "Sisanya dikembalikan" }));
    l = await lineOf(invoiceId);
    expect([Number(l.vat_reversed_amount), Number(l.moved_to_balance), await balance(pid)]).toEqual([33_000, 333_000, 333_000]);
    // DATA-32: a PKP visit line delivered and unpaid, converted to a receivable, recognises its whole VAT now. The delivery is a
    // handed line-linked dispensing written as the owner (the visit path's selection and pharmacy chain are tested in their tasks).
    const pid2 = await patient(C, C.b1, "Pasien PKP Piutang");
    const v = (await h.admin.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`,
      [C.tenantId, C.b1, pid2, cfo.staffId])).rows[0].id as string;
    const { invoiceId: vinv } = await as(cfo, (db) => openKasirInvoice(db, key(), { patientId: pid2, visitId: v }));
    await as(cfo, (db) => issueKasirInvoice(db, key(), vinv, [{ itemId: tx, quantity: 1 }]));
    const vl = await lineOf(vinv);
    expect(Number(vl.vat_recognised_amount)).toBe(0);
    const cph = await person(C, "pharmacist", C.b1);
    await as(cph, (db) => saveItem(db, key(), null, { catalogItemId: tx, unit: "pcs", storage: "ruang", highValue: false, active: true }));
    const si = (await h.admin.query(`select id from stock_items where tenant_id = $1 and catalog_item_id = $2`, [C.tenantId, tx])).rows[0].id as string;
    const depot = (await h.admin.query(`select id from depots where tenant_id = $1 and branch_id = $2 and is_default`, [C.tenantId, C.b1])).rows[0].id as string;
    await h.admin.query(`alter table dispensings disable trigger dispensings_guard`);
    try {
      await h.admin.query(`insert into dispensings (tenant_id, branch_id, visit_id, patient_id, invoice_line_id, stock_item_id, quantity, state,
                             prepared_at, prepared_by, prepare_key, depot_id, handed_at, handed_by, hand_key, checks)
        values ($1, $2, null, $3, $4, $5, 1, 'handed', now(), $6, $7, $8, now(), $6, $9, '{}'::jsonb)`, [C.tenantId, C.b1, pid2, vl.id, si, cfo.staffId, `pk-${key()}`, depot, `hk-${key()}`]);
    } finally {
      await h.admin.query(`alter table dispensings enable always trigger dispensings_guard`);
    }
    const rc = await as(cfo, (db) => convertToReceivable(db, key(), v));
    expect([rc.amount, Number((await lineOf(vinv)).vat_recognised_amount)]).toEqual([333_000, 33_000]);
  });
});

describe("money scenario 9: a treatment not performed", () => {
  it("9: refunded to balance (undelivered); 9b: the cash exception approved and paid; VAT none (exempt)", async () => {
    const s = await visitReady({ name: "Pasien Batal Tindakan" });
    const line = (await lineOf(s.invoiceId)).id as string;
    const r = await as(OWN, (db) => requestRefund(db, key(), line, { amount: 200_000, reason: "Tindakan tidak jadi" }));
    expect([(await refundRow(r.refund_id)).delivered, await balance(s.pid)]).toEqual([false, 200_000]);
    const c = await as(FO, (db) => requestRefund(db, key(), line, { amount: 300_000, destination: "cash", reason: "Pasien minta tunai" }));
    await as(OWN, (db) => decideApproval(db, c.approval_id!, true));
    await as(MGR, (db) => payRefund(db, key(), c.refund_id, "transfer", { bank: "BCA", reference: "RF-9" }));
    expect(await balance(s.pid)).toBe(200_000);
    expect(Number((await lineOf(s.invoiceId)).moved_to_balance)).toBe(500_000);
    // The shared ceiling: an interrupted move finds nothing left on this line.
    expect((await refundRow(c.refund_id)).paid_details).toEqual({ bank: "BCA", reference: "RF-9" });
  });

  it("a service is delivered only by a finished counted execution: a clinic stop is not delivered, a completed one is", async () => {
    const s1 = await visitReady({ name: "Pasien Berhenti Klinik" });
    await finish((await start(s1.v, s1.itemId)).executionId, "clinic_stop");
    const l1 = (await lineOf(s1.invoiceId)).id as string;
    const r1 = await as(OWN, (db) => requestRefund(db, key(), l1, { amount: 100_000, reason: "Dihentikan klinik" }));
    const s2 = await visitReady({ name: "Pasien Selesai Tindakan" });
    await finish((await start(s2.v, s2.itemId)).executionId);
    const l2 = (await lineOf(s2.invoiceId)).id as string;
    const r2 = await as(OWN, (db) => requestRefund(db, key(), l2, { amount: 100_000, reason: "Komplain hasil" }));
    expect([(await refundRow(r1.refund_id)).delivered, (await refundRow(r2.refund_id)).delivered]).toEqual([false, true]);
  });
});

describe("money scenario 3b and PR-15: a performed addition unpaid becomes a receivable", () => {
  it("its page opens for every reader and names the bill of the visit, also when that was settled long ago and left the lists of Kasir", async () => {
    const s = await visitReady({ name: "Pasien Asal Tagihan" });
    const { itemId } = await addition(s);
    await release(FO, itemId, MGR.staffId);
    await finish((await start(s.v, itemId)).executionId);
    const inv = await billAddition(s, itemId);
    const rc = await as(FO, (db) => convertToReceivable(db, key(), s.v));
    const page = async (p: P, branch = p.branch) => {
      io.pool = app; io.rc = { kind: "ok", active: { context: await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: branch }), branches: [] } };
      const { default: Page } = await import("../../src/app/(app)/piutang/[receivableId]/page");
      const body = (Page({ params: Promise.resolve({ receivableId: rc.receivable_id }) } as never) as ReactElement<{ children: ReactElement<{ children: ReactElement }> }>).props.children.props.children;
      const html = renderToStaticMarkup(await (body.type as (x: unknown) => Promise<ReactElement>)(body.props));
      // the bills in the order they stand, and the part of the page each heading opens
      const part = (title: string) => (html.split(/(?=<section)/).find((x) => x.includes(`>${title}</h`)) ?? "");
      const bills = (x: string) => [...new Set([...x.matchAll(/href="\/kasir\/([0-9a-f-]{36})"/g)].map((m) => m[1]))];
      return { bills: bills(html), source: bills(part("Asal utang")), others: bills(part("Tagihan lain di kunjungan ini")), html };
    };
    const MGR12 = await person(A, "manager", A.b1, A.b2);
    const readers: [P, string?][] = [[OWN], [MGR], [FIN], [FO], [AU], [OWN, A.b2], [FIN, A.b2], [MGR12]];
    for (const [p, b] of readers) expect((await page(p, b)).bills, `${p.role} ${b ?? ""}`).toEqual([inv, s.invoiceId]);
    await h.admin.query("alter table invoices disable trigger invoices_guard"); // an issued bill is frozen
    try { await h.admin.query(`update invoices set issued_at = issued_at - interval '40 days' where visit_id = $1`, [s.v]); } finally { await h.admin.query("alter table invoices enable always trigger invoices_guard"); }
    expect((await as(FO, (db) => kasirQueue(db))).recent.some((x) => x.id === s.invoiceId)).toBe(false);
    for (const [p, b] of readers) expect(await page(p, b), `${p.role} ${b ?? ""}, old`).toMatchObject({ bills: [inv, s.invoiceId], source: [inv], others: [s.invoiceId] });
    // a manager who stands at another branch, and front office of that branch, do not open it
    for (const [p, b] of [[MGR12, A.b2], [FOB2, A.b2]] as [P, string][]) expect((await page(p, b)).html, p.role).not.toContain("Pasien Asal Tagihan");
  });
  it("0659: receivable_source names every bill the debt came from and no other of the visit; same readers and branch as the page; where the data does not say it, unknown", async () => {
    const s = await visitReady({ name: "Pasien Dua Asal" });
    const [one, two] = [await addition(s), await addition(s)];
    const bills: string[] = [];
    for (const x of [one, two]) { await release(FO, x.itemId, MGR.staffId); await finish((await start(s.v, x.itemId)).executionId); bills.push(await billAddition(s, x.itemId)); }
    const rc = (await as(FO, (db) => convertToReceivable(db, key(), s.v))).receivable_id;
    const source = (p: P, id = rc) => as(p, (db) => receivableSource(db, id));
    const numbers = (await h.admin.query(`select id, number from invoices where id = any($1::uuid[]) order by issued_at, id`, [bills])).rows;
    const MGR2B = await person(A, "manager", A.b2), BOWN = await person(B, "owner");
    for (const p of [OWN, MGR, FIN, FO, AU]) {
      const x = await source(p);
      expect([x.known, x.bills.map(({ id, number }) => ({ id, number }))], p.role).toEqual([true, numbers]); // the paid first bill of the visit is not among them
      expect(Object.keys(x.bills[0]).sort(), p.role).toEqual(["id", "issued_at", "number"]); // no patient, no amount
    }
    for (const p of [FOB2, MGR2B, BFO, BOWN]) expect(await code(source(p)), `${p.role} of ${p.branch}`).toBe("ERR_NOT_FOUND");
    for (const p of [DOC, NUR, BC, PH, AP, RO]) expect(await code(source(p)), p.role).toBe("ERR_FORBIDDEN");
    // written off or collected, it is still the same bill
    await as(OWN, (db) => writeOffAsOwner(db, key(), rc, "Tidak tertagih"));
    expect((await source(FO)).bills.map((b) => b.id)).toEqual(numbers.map((b) => b.id));
    // a debt without its lines (the shape of an imported one), and one whose lines do not add up to it
    const bare = async (visit: string | null, amount: number, copy: boolean) => {
      await h.admin.query("begin");
      try {
        await h.admin.query("set local session_replication_role = replica");
        for (const t of ["receivables", "receivable_lines"]) await h.admin.query(`alter table ${t} disable trigger user`);
        const id = (await h.admin.query(`insert into receivables (tenant_id, branch_id, patient_id, visit_id, amount, command_key, created_by, created_as, is_opening, opening_batch_id)
          values ($1, $2, $3, $4, $5, $6, $7, 'owner', $8, $9) returning id`, [A.tenantId, A.b1, s.pid, visit, amount, `bare:${key()}`, OWN.staffId, visit === null, visit === null ? key() : null])).rows[0].id as string;
        if (copy) await h.admin.query(`update receivable_lines set receivable_id = $1 where receivable_id = $2 and invoice_line_id in (select id from invoice_lines where invoice_id = $3)`, [id, rc, bills[0]]);
        for (const t of ["receivables", "receivable_lines"]) for (const r of (await h.admin.query(`select tgname from pg_trigger where tgrelid = $1::regclass and not tgisinternal`, [t])).rows) await h.admin.query(`alter table ${t} enable always trigger ${r.tgname}`);
        await h.admin.query("commit");
        return id;
      } catch (e) { await h.admin.query("rollback"); throw e; }
    };
    expect(await source(FO, await bare(null, 75_000, false))).toEqual({ known: false, bills: [] });
    expect(await source(FO, await bare(s.v, 75_000, true))).toEqual({ known: false, bills: [] });
  });
  it("converts the delivered unpaid remainder, the visit closes, the next visit collects it; a void after conversion is refused", async () => {
    const s = await visitReady({ name: "Pasien Piutang" });
    const { itemId } = await addition(s);
    await release(FO, itemId, MGR.staffId);
    const { executionId } = await start(s.v, itemId);
    await finish(executionId);
    expect(await why(as(FO, (db) => convertToReceivable(db, key(), s.v)))).toBe("ERR_VERSION_CONFLICT:unbilled_addition");
    const inv = await billAddition(s, itemId);
    expect(await close(s.v)).toMatch(/^ERR_/);
    const k = key();
    const rc = await as(FO, (db) => convertToReceivable(db, k, s.v));
    expect(rc.amount).toBe(400_000);
    expect(Number((await lineOf(inv)).receivable_amount)).toBe(400_000);
    expect(await payment(s.v)).toBe("done");
    expect(await close(s.v)).toBe("ok");
    // 0210: nothing is left at the cashier, and the lists can tell that nothing was received either; the first bill was paid.
    const { recent } = await as(FO, (db) => kasirQueue(db));
    const seen = (id: string) => { const x = recent.find((y) => y.id === id)!; return [x.total, x.outstanding, x.received]; };
    expect([seen(inv), seen(s.invoiceId)]).toEqual([[400_000, 0, 0], [500_000, 0, 500_000]]);
    expect(await events("receivable", rc.receivable_id)).toEqual(["ReceivableCreated"]);
    expect(await as(FO, (db) => convertToReceivable(db, k, s.v))).toEqual(rc);
    // The converted invoice cannot be voided; nothing is owed on it.
    expect(await why(as(MGR, (db) => requestVoid(db, key(), inv, "Salah input")))).toBe("ERR_VERSION_CONFLICT:invoice_paid");
    expect(await code(as(FO, (db) => receivePayment(db, key(), inv, [{ method: "cash", amount: 1, cashTendered: 1 }])))).toBe("ERR_INVALID_INPUT");
    // A converted line is not refunded (its remainder is owed on the receivable).
    const invLine = (await lineOf(inv)).id as string;
    // The converted remainder is set once (invoice_lines_guard).
    expect(await h.admin.query(`update invoice_lines set receivable_amount = 1 where id = $1`, [invLine]).then(() => "ok", (e) => e.message as string)).toMatch(/frozen/);
    expect(await why(as(FO, (db) => requestRefund(db, key(), invLine, { amount: 1_000, reason: "Sudah piutang" })))).toBe("ERR_VERSION_CONFLICT:line_on_receivable");
    // Piutang lists it with the collector; collected in two parts (EDC, then the balance).
    const invNumber = (await h.admin.query(`select number from invoices where id = $1`, [inv])).rows[0].number as string;
    const renderReceivable = async (p: P) => {
      io.pool = app; io.rc = { kind: "ok", active: { context: await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch }), branches: [] } };
      const { loadReceivable } = await import("../../src/app/(app)/piutang/data");
      const loaded = await loadReceivable(rc.receivable_id);
      const { default: Page } = await import("../../src/app/(app)/piutang/[receivableId]/page");
      const body = (Page({ params: Promise.resolve({ receivableId: rc.receivable_id }) } as never) as ReactElement<{ children: ReactElement<{ children: ReactElement }> }>).props.children.props.children;
      return { loaded, html: renderToStaticMarkup(await (body.type as (x: unknown) => Promise<ReactElement>)(body.props)) };
    };
    const foView = await renderReceivable(FO);
    expect(foView.loaded.kind === "ok" ? foView.loaded.reminder?.text : null).toContain("Rp400.000");
    expect(foView.loaded.kind === "ok" ? foView.loaded.reminder?.text : null).toContain(invNumber);
    expect(foView.html).toContain("Teks pengingat");
    expect(foView.html).toContain(invNumber);
    // the text calls the agreed date a part when the schedule covers less than the debt, and the date of the whole when it covers all
    const words = async () => { const v = await renderReceivable(FO); return v.loaded.kind === "ok" ? v.loaded.reminder?.text : null; };
    for (const [amount, said] of [[100_000, "Cicilan terdekat yang disepakati"], [400_000, "Tanggal bayar yang disepakati"]] as const) {
      const dueOn = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);
      await as(FO, (db) => setInstalmentSchedule(db, key(), { receivableId: rc.receivable_id }, [{ dueOn, amount }]));
      expect(await words(), said).toContain(said);
    }
    const dueOn = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);
    await as(FO, (db) => setInstalmentSchedule(db, key(), { receivableId: rc.receivable_id }, [{ dueOn, amount: 300_000 }]));
    for (const p of [FIN, AU]) {
      const v = await renderReceivable(p);
      expect(v.loaded.kind === "ok" ? v.loaded.reminder : "bad", p.role).toBeNull();
      expect(v.html, p.role).not.toContain("Teks pengingat");
    }
    const list = await as(FO, (db) => piutang(db, null));
    const row = list.receivables.find((x) => x.id === rc.receivable_id)!;
    expect([row.open, row.bucket, row.state, row.collector]).toEqual([400_000, "0-30", "open", expect.stringMatching(/^Staf Piutang/)]);
    // Asal tagihan for the FO, who may not read invoice lines or catalog versions directly (RLS): through the reader.
    expect(row.lines).toEqual([{ name: expect.any(String), amount: 400_000 }]);
    expect(await why(as(FO, (db) => collectReceivable(db, key(), rc.receivable_id, { method: "edc", amount: 400_001, details: EDC })))).toBe("ERR_INVALID_INPUT:overpayment");
    const c1 = await as(FO, (db) => collectReceivable(db, key(), rc.receivable_id, { method: "edc", amount: 150_000, details: EDC }));
    expect([c1.open, c1.number.startsWith("KW-")]).toEqual([250_000, true]);
    // Rp300.000 of Rp400.000 was agreed and Rp150.000 is paid: the date asks for Rp150.000 more, not for the whole Rp250.000
    expect(await words()).toContain("Cicilan terdekat yang disepakati");
    await h.admin.query(`select balance_post($1, $2, $3, 'from_refund', 250000, $4::jsonb, $5, $6, 'fo_cashier')`,
      [A.tenantId, s.pid, A.b1, JSON.stringify({ source_kind: "uji", source_id: key() }), `cr-${key()}`, FO.staffId]);
    const c2 = await as(FO, (db) => collectReceivable(db, key(), rc.receivable_id, { method: "balance", amount: 250_000 }));
    expect([c2.open, await balance(s.pid)]).toEqual([0, 0]); // the balance paid it
    const paidView = await renderReceivable(FO);
    expect(paidView.loaded.kind === "ok" ? paidView.loaded.reminder : "bad").toBeNull();
    expect(paidView.html).not.toContain("Teks pengingat");
    // A collected receivable is not written off.
    expect(await why(as(OWN, (db) => writeOffAsOwner(db, key(), rc.receivable_id, "Sudah lunas dibayar pasien")))).toBe("ERR_VERSION_CONFLICT:receivable_settled");
    expect((await h.admin.query(`select state, collected_amount::int c from receivables where id = $1`, [rc.receivable_id])).rows[0]).toEqual({ state: "collected", c: 400_000 });
    const al = (await h.admin.query(`select a.amount::int a, a.vat_portion::int v, p.invoice_id from payment_allocations a join payments p on p.id = a.payment_id where a.receivable_id = $1 order by a.created_at`, [rc.receivable_id])).rows;
    expect(al).toEqual([{ a: 150_000, v: 0, invoice_id: null }, { a: 250_000, v: 0, invoice_id: null }]);
    expect(await code(as(FO, (db) => collectReceivable(db, key(), rc.receivable_id, { method: "cash", amount: 1, cashTendered: 1 })))).toBe("ERR_VERSION_CONFLICT");
    expect(await events("receivable", rc.receivable_id)).toEqual(["ReceivableCreated", "ReceivableCollected", "ReceivableCollected"]);
  });

  it("0356: a piutang collected in cash that was really a transfer: the method is corrected, the piutang stays collected", async () => {
    const s = await visitReady({ name: "Pasien Piutang Koreksi" });
    const { itemId } = await addition(s);
    await release(FO, itemId, MGR.staffId);
    await finish((await start(s.v, itemId)).executionId);
    await billAddition(s, itemId);
    const rc = await as(FO, (db) => convertToReceivable(db, key(), s.v));
    const c = await as(FO, (db) => collectReceivable(db, key(), rc.receivable_id, { method: "cash", amount: 400_000, cashTendered: 400_000 }));
    const p = (await as(FO, (db) => correctionSheet(db, c.receipt_id))).payments[0];
    expect([p.method, p.mine, p.blocked]).toEqual(["cash", true, null]);
    const drawer = async () => Number((await h.admin.query(`select expected from cash_shift_expected($1, $2) where method = 'cash'`, [A.tenantId, p.shift_id])).rows[0].expected);
    const before = await drawer();
    const { correctionId } = await as(FO, (db) => correctMethod(db, key(), p.id, { method: "transfer", details: { reference: "TRF-PIU-1" }, reason: "Salah tekan metode" }));
    const approval = (await h.admin.query(`select approval_id from payment_method_corrections where id = $1`, [correctionId])).rows[0].approval_id as string;
    await as(MGR, (db) => decideApproval(db, approval, true));
    expect(await drawer()).toBe(before - 400_000);
    expect((await h.admin.query(`select state, collected_amount::int c from receivables where id = $1`, [rc.receivable_id])).rows[0]).toEqual({ state: "collected", c: 400_000 });
  });

  it("a bill of two released additions, one performed: that one becomes a receivable, the rest stays open with nothing received", async () => {
    const s = await visitReady({ name: "Pasien Sebagian Piutang" });
    const a = await addition(s);
    const b = await addition(s);
    for (const x of [a, b]) await release(FO, x.itemId, MGR.staffId);
    await finish((await start(s.v, a.itemId)).executionId);
    const { invoiceId } = await as(FO, (db) => openKasirInvoice(db, key(), { patientId: s.pid, visitId: s.v }));
    await as(FO, (db) => issueKasirInvoice(db, key(), invoiceId, [a, b].map((x) => ({ itemId: filler, quantity: 1, planItemId: x.itemId }))));
    expect((await as(FO, (db) => convertToReceivable(db, key(), s.v))).amount).toBe(400_000);
    const row = (await as(FO, (db) => kasirQueue(db))).open.find((x) => x.id === invoiceId)!;
    expect([row.total, row.outstanding, row.received, payState(row).label]).toEqual([800_000, 400_000, 0, "Belum dibayar"]);
  });

  it("nothing to convert; roles and branches; overpayment refused; the auditor reads masked", async () => {
    const s = await visitReady({ name: "Pasien Lunas" });
    expect(await why(as(FO, (db) => convertToReceivable(db, key(), s.v)))).toBe("ERR_VERSION_CONFLICT:nothing_to_convert");
    // An undelivered unpaid remainder stays owed: not converted.
    const u = await visitReady({ name: "Pasien Belum Tindakan", pay: false });
    expect(await why(as(FO, (db) => convertToReceivable(db, key(), u.v)))).toBe("ERR_VERSION_CONFLICT:nothing_to_convert");
    for (const p of [FIN, DOC, AU]) expect(await code(as(p, (db) => convertToReceivable(db, key(), s.v))), p.role).toBe("ERR_FORBIDDEN");
    expect(await code(as(FOB2, (db) => convertToReceivable(db, key(), s.v)))).toBe("ERR_NOT_FOUND");
    const list = await as(AU, (db) => piutang(db, null));
    expect(list.receivables.every((x) => x.patient.name === null)).toBe(true);
    expect(await code(as(BFO, (db) => piutang(db, null)))).toBe("ok");
    expect((await as(BFO, (db) => piutang(db, null))).receivables).toEqual([]);
  });
});

describe("PR-37: write-offs", () => {
  async function openReceivable(name: string) {
    const s = await visitReady({ name });
    const { itemId } = await addition(s);
    await release(FO, itemId, FO.staffId);
    const { executionId } = await start(s.v, itemId);
    await finish(executionId);
    await billAddition(s, itemId);
    return { s, rc: await as(FO, (db) => convertToReceivable(db, key(), s.v)) };
  }

  it("the owner writes off alone: reason ≥ 10, owner-self approval, the whole open amount, audit and event", async () => {
    const { rc } = await openReceivable("Pasien Hapus Owner");
    expect(await code(as(OWN, (db) => writeOffAsOwner(db, key(), rc.receivable_id, "Pendek")))).toBe("ERR_FORBIDDEN");
    const w = await as(OWN, (db) => writeOffAsOwner(db, key(), rc.receivable_id, "Pasien pindah kota, tidak dapat dihubungi"));
    const row = (await h.admin.query(`select amount::int a, owner_self, requested_by, approved_by, reason from write_offs where id = $1`, [w.write_off_id])).rows[0];
    expect(row).toEqual({ a: 400_000, owner_self: true, requested_by: OWN.staffId, approved_by: OWN.staffId, reason: "Pasien pindah kota, tidak dapat dihubungi" });
    const ap = (await h.admin.query(`select state, owner_self, requested_by, decided_by from approvals where id = $1`, [w.approval_id])).rows[0];
    expect(ap).toEqual({ state: "approved", owner_self: true, requested_by: OWN.staffId, decided_by: OWN.staffId });
    expect((await h.admin.query(`select state from receivables where id = $1`, [rc.receivable_id])).rows[0].state).toBe("written_off");
    expect(await events("receivable", rc.receivable_id)).toEqual(["ReceivableCreated", "ReceivableWrittenOff"]);
    expect((await h.admin.query(`select count(*)::int c from audit_events where object_id = $1 and reason_code = 'receivable_written_off'`, [rc.receivable_id])).rows[0].c).toBe(1);
  });

  it("requested by FO, decided by the owner; a manager may not request or decide; rejected clears the link; a pending request sends the owner to Persetujuan", async () => {
    const { rc } = await openReceivable("Pasien Hapus Ajuan");
    expect(await code(as(MGR, (db) => requestWriteOff(db, key(), rc.receivable_id, "Manajer ajukan")))).toBe("ERR_FORBIDDEN");
    // 07 "Write-off approval": request = FO/cashier and finance only (approval_rules write_off requesters, 0022); the owner writes off directly
    expect(await code(as(OWN, (db) => requestWriteOff(db, key(), rc.receivable_id, "Owner ajukan")))).toBe("ERR_FORBIDDEN");
    expect(await code(as(FO, (db) => requestWriteOff(db, key(), rc.receivable_id, "x")))).toBe("ERR_INVALID_INPUT");
    expect(await code(as(DOC, (db) => requestWriteOff(db, key(), rc.receivable_id, "Dokter ajukan")))).toBe("ERR_FORBIDDEN");
    const a1 = await as(FO, (db) => requestWriteOff(db, key(), rc.receivable_id, "Tidak tertagih"));
    expect(await code(as(FIN, (db) => requestWriteOff(db, key(), rc.receivable_id, "Ajukan lagi")))).toBe("ERR_IDEMPOTENCY_CONFLICT");
    expect(await code(as(OWN, (db) => writeOffAsOwner(db, key(), rc.receivable_id, "Owner langsung hapus saja")))).toBe("ERR_IDEMPOTENCY_CONFLICT");
    expect(await code(as(MGR, (db) => decideApproval(db, a1.approvalId, true)))).not.toBe("ok");
    expect(await as(OWN, (db) => shownSubject(db, "owner", a1.approvalId))).toMatchObject({ changes: [{ before: "Rp400.000", after: "Rp0" }], link: { href: `/piutang/${rc.receivable_id}` } }); // 0196
    await as(OWN, (db) => decideApproval(db, a1.approvalId, false, "Masih bisa ditagih"));
    expect((await as(FO, (db) => ownRequests(db, { ids: [a1.approvalId] }))).rows).toMatchObject([{ kind: "write_off", state: "declined", about: { receivable_id: rc.receivable_id, invoice: expect.any(String) } }]); // 0200: which bill
    expect((await h.admin.query(`select write_off_approval_id from receivables where id = $1`, [rc.receivable_id])).rows[0].write_off_approval_id).toBeNull();
    const a2 = await as(FIN, (db) => requestWriteOff(db, key(), rc.receivable_id, "Tidak tertagih setelah ditagih"));
    await as(OWN, (db) => decideApproval(db, a2.approvalId, true));
    const w = (await h.admin.query(`select amount::int a, owner_self, requested_by, approved_by from write_offs where receivable_id = $1`, [rc.receivable_id])).rows[0];
    expect(w).toEqual({ a: 400_000, owner_self: false, requested_by: FIN.staffId, approved_by: OWN.staffId });
    // Settled: no new request; the guard keeps a written-off receivable closed and never deleted.
    expect(await why(as(FO, (db) => requestWriteOff(db, key(), rc.receivable_id, "Sudah dihapus")))).toBe("ERR_VERSION_CONFLICT:write_off_pending_or_settled");
    const raw = (sql: string) => h.admin.query(sql, [rc.receivable_id]).then(() => "ok", (e) => e.message as string);
    expect(await raw(`update receivables set write_off_approval_id = null where id = $1`)).toMatch(/only collected or written off/);
    expect(await raw(`delete from receivables where id = $1`)).toMatch(/never deleted/);
  });
});

describe("the patient merge", () => {
  it("a patient with an open receivable is not merged away", async () => {
    const { s } = await (async () => {
      const s = await visitReady({ name: "Pasien Gabung Piutang" });
      const { itemId } = await addition(s);
      await release(FO, itemId, FO.staffId);
      const { executionId } = await start(s.v, itemId);
      await finish(executionId);
      await billAddition(s, itemId);
      await as(FO, (db) => convertToReceivable(db, key(), s.v));
      return { s };
    })();
    const survivor = await patient(A, A.b1, "Pasien Penerima Gabung");
    expect(await why(as(RO, (db) => mergePatients(db, key(), survivor, s.pid, "Rekam ganda pasien yang sama")))).toBe("ERR_VERSION_CONFLICT:patient_has_receivable");
  });


});

// ── HYG-AUDIT-114 (0188): the start gate, the hand-over, the close, the returns and the last collection follow the money ──
const gate = (v: string, itemId: string) => start(v, itemId).then(() => [] as string[], (e) => blockersOf(e));
const cashRefund = (line: string, amount: number) => as(FO, (db) => requestRefund(db, key(), line, { amount, destination: "cash", reason: "Pasien minta tunai" }));
// the owner gives it: part of a price, or work already done, is goodwill, and the front desk has no limit of its own (0249, SET-12)
const toBalance = (line: string, amount: number, returnedQuantity?: number) => as(OWN, (db) => requestRefund(db, key(), line, { amount, reason: "Dikembalikan ke pasien", returnedQuantity }));
// A new visit of the patient with its own signed exam; the earlier plan and its consent stay in force.
async function nextVisit(s: Pick<S, "pid" | "v">) {
  await h.admin.query(`update visits set closed_at = now(), closed_by = checked_in_by where id = $1 and closed_at is null`, [s.v]);
  const v = (await h.admin.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`,
    [A.tenantId, A.b1, s.pid, FO.staffId])).rows[0].id as string;
  const { examId } = await as(DOC, (db) => openExam(db, key(), v));
  await as(DOC, (db) => signRecord(db, key(), examId, STEP));
  return v;
}

describe("HYG-AUDIT-114: a treatment starts only against money that is still there (BILL-1, BILL-3, BILL-14, DEC-090)", () => {
  it("refunded in full: blocked (refunded); a pending cash refund blocks until it is decided (refund_pending); a rejected one frees the start", async () => {
    const s = await visitReady({ name: "Pasien Refund Lalu Mulai" });
    await toBalance((await lineOf(s.invoiceId)).id, 500_000);
    expect(await gate(s.v, s.itemId)).toEqual(["refunded"]);
    const t = await visitReady({ name: "Pasien Refund Menunggu" });
    const c = await cashRefund((await lineOf(t.invoiceId)).id, 500_000);
    expect(await gate(t.v, t.itemId)).toEqual(["refund_pending"]);
    await as(OWN, (db) => decideApproval(db, c.approval_id!, false, "Tindakan tetap dilakukan"));
    expect(await gate(t.v, t.itemId)).toEqual([]);
  });

  // 0210: refund_line_options says what the line is, and the limit the refund form names is the gate's own (line_units_left), after
  // an earlier goodwill refund too.
  it("the limit the refund form names is where the start is blocked", async () => {
    const line = async (invoice: string) => (await as(FO, (db) => refundOptions(db, invoice))).lines[0];
    // the first visit is refunded a little below the limit, the second up to it (less than Rp100 is rounding)
    for (const [short, blockers] of [[100, []], [0, ["refund_pending"]]] as const) {
      const s = await visitReady({ name: "Pasien Batas Refund" });
      const l = await line(s.invoiceId);
      expect([l.kind, l.quantity, l.unit_price, unitLimit(l)]).toEqual(["service", 1, 500_000, { amount: 500_000, units: 1 }]);
      await toBalance(l.id, 100_000);
      const left = unitLimit(await line(s.invoiceId)).amount;
      expect(left).toBe(400_000);
      await cashRefund(l.id, left - short);
      expect(await gate(s.v, s.itemId)).toEqual(blockers);
    }
    const two = await planVisit({ items: [{ version: threadsV, qty: 2 }], lines: [[threads, 2]] });
    const l2 = await line(two.invoiceId);
    expect(unitLimit(l2)).toEqual({ amount: 500_000, units: 2 });
    await cashRefund(l2.id, 500_000);
    expect(await gate(two.v, two.itemId)).toEqual([]); // the unit that is not asked back is given (0641)
    const serumLine = await line((await counterSale(1, false, "Pasien Batas Serum")).invoiceId);
    expect([serumLine.kind, serumLine.quantity, serumLine.unit_price]).toEqual(["product", 1, 333_000]);
  });

  it("a refund smaller than the price (goodwill) does not block the start", async () => {
    const s = await visitReady({ name: "Pasien Potongan Sebagian" });
    await toBalance((await lineOf(s.invoiceId)).id, 100_000);
    await cashRefund((await lineOf(s.invoiceId)).id, 50_000);
    expect(await gate(s.v, s.itemId)).toEqual([]);
  });

  it("an addition paid and then refunded does not start; the paid initial treatment of the visit still does", async () => {
    const s = await visitReady({ name: "Pasien Tambahan Refund" });
    const { itemId } = await addition(s);
    const inv = await billAddition(s, itemId);
    await as(FO, (db) => receivePayment(db, key(), inv, [{ method: "cash", amount: 400_000, cashTendered: 400_000 }]));
    const c = await cashRefund((await lineOf(inv)).id, 400_000);
    expect(await gate(s.v, itemId)).toEqual(["refund_pending"]);
    await as(OWN, (db) => decideApproval(db, c.approval_id!, true));
    await as(FO, (db) => payRefund(db, key(), c.refund_id, "cash"));
    expect(await gate(s.v, itemId)).toEqual(["refunded"]);
    expect(await gate(s.v, s.itemId)).toEqual([]);
  });

  it("no selection and no bill: blocked; a paid bill of another item does not cover the treatment", async () => {
    const pid = await patient(A, A.b1, "Pasien Tanpa Pilihan");
    const v = (await h.admin.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`,
      [A.tenantId, A.b1, pid, FO.staffId])).rows[0].id as string;
    const { examId } = await as(DOC, (db) => openExam(db, key(), v));
    const { planId } = await as(DOC, (db) => createPlan(db, key(), examId, "Program Tanpa Pilihan", "Kondisi"));
    const { itemId } = await as(DOC, (db) => addPlanItem(db, key(), examId, planId, { stage: 1, catalog_version_id: facialV, qty: 1 }));
    await as(DOC, (db) => signRecord(db, key(), examId, STEP));
    await consent(v, planId);
    expect(await gate(v, itemId)).toEqual(["payment_unpaid"]);
    const { invoiceId } = await as(FO, (db) => openKasirInvoice(db, key(), { patientId: pid, visitId: v }));
    await as(FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: serum, quantity: 1 }]));
    await as(FO, (db) => receivePayment(db, key(), invoiceId, [{ method: "cash", amount: 333_000, cashTendered: 333_000 }]));
    expect(await gate(v, itemId)).toEqual(["payment_unpaid"]);
  });

  it("BILL-14: a medical stop is redone free on the next visit; not after its money went back; a paid treatment not started that day starts on the next visit, once", async () => {
    const s = await visitReady({ name: "Pasien Ulang Gratis" });
    await finish((await start(s.v, s.itemId)).executionId, "medical_stop");
    const v2 = await nextVisit(s);
    const { executionId } = await start(v2, s.itemId);
    await finish(executionId);
    expect(await close(v2)).toBe("ok");
    const v3 = await nextVisit({ ...s, v: v2 });
    expect(await gate(v3, s.itemId)).toEqual(["payment_unpaid"]); // performed once: no second free one
    const t = await visitReady({ name: "Pasien Berhenti Refund" });
    await finish((await start(t.v, t.itemId)).executionId, "clinic_stop");
    await toBalance((await lineOf(t.invoiceId)).id, 500_000);
    expect(await gate(await nextVisit(t), t.itemId)).toEqual(["payment_unpaid"]);
    const u = await visitReady({ name: "Pasien Tunda Tindakan" });
    const u2 = await nextVisit(u);
    expect(await gate(u2, u.itemId)).toEqual([]);
  });

  it("the visit does not close with a performed treatment nobody billed", async () => {
    const s = await visitReady({ name: "Pasien Lolos Tagihan" });
    await finish((await start(s.v, s.itemId)).executionId);
    // the state 0187 allowed: performed, no issued bill (written as the owner; the gate now prevents it)
    const off = async (on: boolean) => { for (const t of ["invoices"]) await h.admin.query(`alter table ${t} ${on ? "enable" : "disable"} trigger user`); };
    await off(false);
    try {
      await h.admin.query(`update invoices set visit_id = null where id = $1`, [s.invoiceId]);
    } finally {
      await off(true);
      for (const r of (await h.admin.query(`select tgname from pg_trigger where tgrelid = 'invoices'::regclass and not tgisinternal`)).rows) await h.admin.query(`alter table invoices enable always trigger ${r.tgname}`);
    }
    expect(await close(s.v)).toBe("ERR_VERSION_CONFLICT:unbilled_treatment");
  });

  it("a refund approved while the treatment ran is paid as delivered: the delivery is read when the money leaves", async () => {
    const s = await visitReady({ name: "Pasien Refund Saat Tindakan" });
    const { executionId } = await start(s.v, s.itemId);
    const ask = async () => cashRefund((await lineOf(s.invoiceId)).id, 500_000);
    expect(await why(ask())).toBe("ERR_VERSION_CONFLICT:refund_under_way");
    const c = await before0634(h.admin, ask);
    expect((await refundRow(c.refund_id)).delivered).toBe(false);
    await finish(executionId);
    await as(OWN, (db) => decideApproval(db, c.approval_id!, true));
    await as(FO, (db) => payRefund(db, key(), c.refund_id, "cash"));
    expect([(await refundRow(c.refund_id)).state, (await refundRow(c.refund_id)).delivered]).toEqual(["paid", true]);
    expect(await h.admin.query(`update refunds set delivered = false where id = $1`, [c.refund_id]).then(() => "ok", () => "refused")).toBe("refused");
  });
});

// ── HYG-AUDIT-114, second round: counted per unit, never per line ──
// A visit with a signed exam, a plan of `items` (facial unless named), consent, optionally the selection, and a paid bill of `lines` [item, quantity].
async function planVisit(o: { items: { version?: string; qty?: number }[]; lines?: [string, number][]; select?: boolean; pid?: string }) {
  const pid = o.pid ?? await patient(A, A.b1, "Pasien Hitung Unit");
  const v = (await h.admin.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`,
    [A.tenantId, A.b1, pid, FO.staffId])).rows[0].id as string;
  const { examId } = await as(DOC, (db) => openExam(db, key(), v));
  const { planId } = await as(DOC, (db) => createPlan(db, key(), examId, "Program Unit", "Kondisi"));
  const itemIds: string[] = [];
  for (const x of o.items) itemIds.push((await as(DOC, (db) => addPlanItem(db, key(), examId, planId, { stage: 1, catalog_version_id: x.version ?? facialV, qty: x.qty ?? 1 }))).itemId);
  await as(DOC, (db) => signRecord(db, key(), examId, STEP));
  await consent(v, planId);
  if (o.select !== false) await as(BC, (db) => confirmSelection(db, key(), v, { items: itemIds.map((planItemId) => ({ planItemId })) }));
  const invoiceId = o.lines ? await billAndPayLines(v, pid, o.lines) : "";
  const lines = (await h.admin.query(`select id, item_id, quantity::int q, line_total::int t from invoice_lines where invoice_id = nullif($1, '')::uuid order by created_at, id`, [invoiceId])).rows as { id: string; item_id: string; q: number; t: number }[];
  return { pid, v, examId, planId, itemIds, itemId: itemIds[0], invoiceId, lines };
}
async function billAndPayLines(v: string, pid: string, lines: [string, number][]) {
  const { invoiceId } = await as(FO, (db) => openKasirInvoice(db, key(), { patientId: pid, visitId: v }));
  await as(FO, (db) => issueKasirInvoice(db, key(), invoiceId, lines.map(([itemId, quantity]) => ({ itemId, quantity }))));
  const amount = Number((await h.admin.query(`select sum(line_total) t from invoice_lines where invoice_id = $1`, [invoiceId])).rows[0].t);
  await as(FO, (db) => receivePayment(db, key(), invoiceId, [{ method: "cash", amount, cashTendered: amount }]));
  return invoiceId;
}
const perform = async (v: string, itemId: string) => finish((await start(v, itemId)).executionId);
// What the sub-ledger recognised as performed on these lines (negative = out of the liability), and what is left of the liability.
const performed = async (lines: string[]) => (await h.admin.query(`select amount::int a from subledger_performance($1) where line_id = any($2) order by at`, [A.tenantId, lines])).rows.map((r) => 0 - r.a);
const delivered = async (r: { refund_id: string }) => (await refundRow(r.refund_id)).delivered as boolean;

describe("HYG-AUDIT-114: refunds are read per unit", () => {
  it("one of two units performed: refunding the other comes out of the liability, not out of revenue; the next refund is of the performed one", async () => {
    const s = await planVisit({ items: [{}, {}], lines: [[facial, 2]] });
    await perform(s.v, s.itemIds[0]);
    expect(await delivered(await toBalance(s.lines[0].id, 500_000))).toBe(false);
    expect(await gate(s.v, s.itemIds[1])).toEqual(["refunded"]);
    expect(await delivered(await toBalance(s.lines[0].id, 100_000))).toBe(true);
    expect(await performed([s.lines[0].id])).toEqual([500_000]);
    expect(await close(s.v)).toBe("ok");
  });

  it("two lines of one service: refunding the first leaves the second paid, performed at its own value, and nothing is recognised twice", async () => {
    const s = await planVisit({ items: [{}, {}], lines: [[facial, 1], [facial, 1]] });
    expect(await delivered(await toBalance(s.lines[0].id, 500_000))).toBe(false);
    await perform(s.v, s.itemIds[1]);
    expect(await performed(s.lines.map((l) => l.id))).toEqual([500_000]);
    expect(await gate(s.v, s.itemIds[0])).toEqual(["refunded"]);
    // the performed one refunded after a complaint: revenue, and the first stays refunded
    expect(await delivered(await toBalance(s.lines[1].id, 500_000))).toBe(true);
    expect(await close(s.v)).toBe("ok");
  });

  it("two units billed and only part of their money left: the deliveries together never recognise more than what stayed", async () => {
    const s = await planVisit({ items: [{}, {}], lines: [[facial, 2]] });
    for (const amount of [100_000, 150_000]) await toBalance(s.lines[0].id, amount); // goodwill in two parts: below one unit's price
    await perform(s.v, s.itemIds[0]);
    await perform(s.v, s.itemIds[1]);
    expect(await performed([s.lines[0].id])).toEqual([375_000, 375_000]);
    expect(await close(s.v)).toBe("ok");
  });

  it("money taken back while both treatments run: the first finished takes what stayed, the second nothing", async () => {
    const s = await planVisit({ items: [{}, {}], lines: [[facial, 2]] });
    const runs = [await start(s.v, s.itemIds[0]), await start(s.v, s.itemIds[1])];
    expect(await why(toBalance(s.lines[0].id, 550_000))).toBe("ERR_VERSION_CONFLICT:refund_under_way");
    expect(await delivered(await before0634(h.admin, () => toBalance(s.lines[0].id, 550_000)))).toBe(false);
    for (const r of runs) await finish(r.executionId);
    expect(await performed([s.lines[0].id])).toEqual([450_000, 0]);
  });

  it("goodwill in parts that reach a whole unit's price takes that unit; the other one is given", async () => {
    const s = await planVisit({ items: [{ version: threadsV, qty: 2 }], lines: [[threads, 2]] });
    await toBalance(s.lines[0].id, 300_000);
    expect(await gate(s.v, s.itemId)).toEqual([]); // both units still held
    const t = await planVisit({ items: [{ version: threadsV, qty: 2 }], lines: [[threads, 2]] });
    await toBalance(t.lines[0].id, 300_000);
    await toBalance(t.lines[0].id, 200_000);
    expect(await gate(t.v, t.itemId)).toEqual([]); // the unit that is left starts it (0641), of a course too
    const c = await planVisit({ items: [{ qty: 2 }], lines: [[facial, 2]] });
    await toBalance(c.lines[0].id, 500_000);
    expect(await gate(c.v, c.itemId)).toEqual([]);
  });

  it("an addition performed on its own line does not make the visit's other line of that service delivered", async () => {
    const s = await visitReady({ name: "Pasien Tambahan Sejenis" });
    const { itemId } = await addition(s, { version: facialV });
    const inv = await billAddition(s, itemId, facial);
    await as(FO, (db) => receivePayment(db, key(), inv, [{ method: "cash", amount: 500_000, cashTendered: 500_000 }]));
    await perform(s.v, itemId);
    const first = (await lineOf(s.invoiceId)).id as string;
    expect((await as(FO, (db) => refundOptions(db, s.invoiceId))).lines.map((l) => l.delivered)).toEqual([false]);
    expect(await delivered(await toBalance(first, 500_000))).toBe(false);
    expect(await gate(s.v, s.itemId)).toEqual(["refunded"]);
  });

});

describe("HYG-AUDIT-114: a paid unit serves once (BILL-1, BILL-14)", () => {
  it("two items of one service and one unit billed: the second is not started, whichever goes first", async () => {
    const s = await planVisit({ items: [{}, {}], lines: [[facial, 1]] });
    expect(await gate(s.v, s.itemIds[1])).toEqual([]);
    expect(await gate(s.v, s.itemIds[0])).toEqual(["payment_unpaid"]);
  });

  it("an uncounted stop keeps its unit: the other paid item still starts, and the stopped one is redone free on the next visit, once", async () => {
    const s = await planVisit({ items: [{}, {}], lines: [[facial, 2]] });
    await finish((await start(s.v, s.itemIds[0])).executionId, "medical_stop");
    await perform(s.v, s.itemIds[1]);
    expect(await close(s.v)).toBe("ok");
    const v2 = await nextVisit(s);
    await perform(v2, s.itemIds[0]);
    expect(await close(v2)).toBe("ok");
    // the unit is spent: another item of the first visit cannot use it again on a third
    const v3 = await nextVisit({ ...s, v: v2 });
    for (const i of s.itemIds) expect(await gate(v3, i)).toEqual(["payment_unpaid"]);
  });

  it("two stopped treatments and one of their two units refunded: one is still redone free", async () => {
    const s = await planVisit({ items: [{}, {}], lines: [[facial, 2]] });
    for (const i of s.itemIds) await finish((await start(s.v, i)).executionId, "clinic_stop");
    await toBalance(s.lines[0].id, 500_000);
    const v2 = await nextVisit(s);
    expect(await gate(v2, s.itemIds[0])).toEqual([]);
    expect(await gate(v2, s.itemIds[1])).toEqual(["payment_unpaid"]);
  });

  it("two items postponed with one unit paid: only one of them starts on the next visit", async () => {
    const s = await planVisit({ items: [{}, {}], lines: [[facial, 1]], select: false });
    const v2 = await nextVisit(s);
    expect(await gate(v2, s.itemIds[0])).toEqual([]); // billed and paid without a confirmed selection, then postponed
    expect(await gate(v2, s.itemIds[1])).toEqual(["payment_unpaid"]);
    // the unit runs on the second visit: a third cannot take it either
    const v3 = (await h.admin.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`,
      [A.tenantId, A.b2, s.pid, FOB2.staffId])).rows[0].id as string;
    expect(Number((await h.admin.query(`select treatment_units_left(v, $2, 'free') n from visits v where id = $1`, [v3, s.itemIds[1]])).rows[0].n)).toBe(0);
  });

  it("two starts of one paid unit at the same moment: one passes, one is refused", async () => {
    const s = await planVisit({ items: [{}, {}], lines: [[facial, 1]] });
    const r = await Promise.all(s.itemIds.map((i) => gate(s.v, i)));
    expect(r.filter((x) => x.length === 0)).toHaveLength(1);
    expect(r.filter((x) => x.length > 0)).toEqual([["payment_unpaid"]]);
  });

  it("a patient's own stop is counted: nothing is free on the next visit", async () => {
    const s = await visitReady({ name: "Pasien Berhenti Sendiri" });
    await finish((await start(s.v, s.itemId)).executionId, "patient_stop");
    expect(await close(s.v)).toBe("ok");
    expect(await gate(await nextVisit(s), s.itemId)).toEqual(["payment_unpaid"]);
  });

  it("a stopped treatment with a cash refund waiting is not redone until the refund is decided", async () => {
    const s = await visitReady({ name: "Pasien Berhenti Menunggu Refund" });
    await finish((await start(s.v, s.itemId)).executionId, "clinic_stop");
    const c = await cashRefund((await lineOf(s.invoiceId)).id, 500_000);
    const v2 = await nextVisit(s);
    expect(await gate(v2, s.itemId)).toEqual(["refund_pending"]);
    await as(OWN, (db) => decideApproval(db, c.approval_id!, false, "Diulang gratis"));
    expect(await gate(v2, s.itemId)).toEqual([]);
  });

  it("a paid addition stopped by the clinic is redone free although another line of that service was refunded", async () => {
    const s = await visitReady({ name: "Pasien Tambahan Diulang" });
    const { itemId } = await addition(s, { version: facialV });
    const inv = await billAddition(s, itemId, facial);
    await as(FO, (db) => receivePayment(db, key(), inv, [{ method: "cash", amount: 500_000, cashTendered: 500_000 }]));
    await finish((await start(s.v, itemId)).executionId, "medical_stop");
    await toBalance((await lineOf(s.invoiceId)).id, 500_000);
    const v2 = await nextVisit(s);
    expect(await gate(v2, itemId)).toEqual([]);
    expect(await gate(v2, s.itemId)).toEqual(["payment_unpaid"]);
  });

  it("a paid addition is redone free although another addition of that service is still unpaid", async () => {
    const s = await visitReady({ name: "Pasien Dua Tambahan" });
    const paid = await addition(s, { version: facialV });
    const inv = await billAddition(s, paid.itemId, facial);
    await as(FO, (db) => receivePayment(db, key(), inv, [{ method: "cash", amount: 500_000, cashTendered: 500_000 }]));
    const owing = await addition(s, { version: facialV });
    await release(FO, owing.itemId);
    await perform(s.v, owing.itemId);
    await billAddition(s, owing.itemId, facial);
    await finish((await start(s.v, paid.itemId)).executionId, "medical_stop");
    await as(FO, (db) => convertToReceivable(db, key(), s.v)); // the owed one becomes a receivable, so the visit closes
    expect(await close(s.v)).toBe("ok");
    expect(await gate(await nextVisit(s), paid.itemId)).toEqual([]);
  });

  it("the visit's bill is already issued: a treatment decided later, or wanted again after its refund, starts as a billed and paid addition", async () => {
    const s = await planVisit({ items: [{}], lines: [[facial, 1]] });
    await toBalance(s.lines[0].id, 500_000);
    expect(await gate(s.v, s.itemId)).toEqual(["refunded"]);
    const { itemId } = await addition(s as unknown as S, { version: facialV });
    const inv = await billAddition(s as unknown as S, itemId, facial);
    expect(await gate(s.v, itemId)).toEqual(["payment_unpaid"]);
    await as(FO, (db) => receivePayment(db, key(), inv, [{ method: "cash", amount: 500_000, cashTendered: 500_000 }]));
    await perform(s.v, itemId);
    expect(await close(s.v)).toBe("ok");
  });

  it("an addition released, then paid and refunded, does not start", async () => {
    const s = await visitReady({ name: "Pasien Tambahan Dilepas" });
    const { itemId } = await addition(s);
    await release(FO, itemId);
    const inv = await billAddition(s, itemId);
    await as(FO, (db) => receivePayment(db, key(), inv, [{ method: "cash", amount: 400_000, cashTendered: 400_000 }]));
    await toBalance((await lineOf(inv)).id, 400_000);
    expect(await gate(s.v, itemId)).toEqual(["refunded"]);
  });
});

describe("HYG-AUDIT-114: closing never waits for a bill nobody can make", () => {
  it("a free redo closes although the first visit's line was refunded meanwhile, and although the visit has a paid product bill", async () => {
    const s = await visitReady({ name: "Pasien Ulang Lalu Refund" });
    await finish((await start(s.v, s.itemId)).executionId, "medical_stop");
    const v2 = await nextVisit(s);
    const { executionId } = await start(v2, s.itemId);
    const back = async () => toBalance((await lineOf(s.invoiceId)).id, 500_000);
    expect(await why(back())).toBe("ERR_VERSION_CONFLICT:refund_under_way");
    await before0634(h.admin, back);
    await finish(executionId);
    expect(await close(v2)).toBe("ok");
    const t = await visitReady({ name: "Pasien Ulang dan Serum" });
    await finish((await start(t.v, t.itemId)).executionId, "medical_stop");
    const v3 = await nextVisit(t);
    await billAndPayLines(v3, t.pid, [[serum, 1]]);
    await perform(v3, t.itemId);
    expect(await close(v3)).toBe("ok");
  });

  it("a treatment performed without a bill before the migration: billed at the cashier when it still can be, else the visit closes", async () => {
    // the state 0187 allowed, written past the gate
    const unbilled = async (name: string) => {
      const s = await planVisit({ items: [{}], select: false });
      await h.admin.query(`insert into treatment_executions (tenant_id, branch_id, visit_id, plan_item_id, performer_staff_id, identity_confirmed, started_by, started_as, start_command_key)
        values ($1, $2, $3, $4, $5, true, $5, 'doctor', $6)`, [A.tenantId, A.b1, s.v, s.itemId, DOC.staffId, key()]);
      const e = (await h.admin.query(`select id from treatment_executions where visit_id = $1`, [s.v])).rows[0].id as string;
      await h.admin.query(`update visits set treatment = 'in_progress' where id = $1`, [s.v]);
      await finish(e);
      return { ...s, name };
    };
    const a = await unbilled("bisa ditagih");
    expect(await close(a.v)).toBe("ERR_VERSION_CONFLICT:unbilled_treatment");
    await billAndPayLines(a.v, a.pid, [[facial, 1]]);
    expect(await close(a.v)).toBe("ok");
    const b = await unbilled("sudah ada tagihan produk");
    const inv = await billAndPayLines(b.v, b.pid, [[serum, 1]]);
    expect(inv).not.toBe("");
    expect(await close(b.v)).toBe("ok");
  });
});

describe("HYG-AUDIT-114: visit products and returns", () => {
  // A visit with a confirmed selection of serum rows, billed (linked to the rows unless link is false) and paid.
  async function visitSale(quantities: number[], o: { link?: boolean; split?: boolean } = {}) { // split: one unlinked line per row
    const pid = await patient(A, A.b1, "Pasien Produk Kunjungan");
    const v = (await h.admin.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`,
      [A.tenantId, A.b1, pid, FO.staffId])).rows[0].id as string;
    const version = (await h.admin.query(`select id from catalog_versions where item_id = $1 and state = 'active'`, [serum])).rows[0].id as string;
    const items: SelectionItem[] = quantities.map((q) => ({ catalogVersionId: version, quantity: String(q) }));
    await as(BC, (db) => confirmSelection(db, key(), v, { items }));
    const rows = (await h.admin.query(`select si.id, si.quantity::int q, d.id d from selection_items si join dispensings d on d.selection_item_id = si.id where si.visit_id = $1 order by q`, [v])).rows as { id: string; q: number; d: string }[];
    const { invoiceId } = await as(FO, (db) => openKasirInvoice(db, key(), { patientId: pid, visitId: v }));
    const total = quantities.reduce((a, b) => a + b, 0);
    await as(FO, (db) => issueKasirInvoice(db, key(), invoiceId, o.split ? rows.map((r) => ({ itemId: serum, quantity: r.q })) : o.link === false ? [{ itemId: serum, quantity: total }] : rows.map((r) => ({ itemId: serum, quantity: r.q, selectionItemId: r.id }))));
    await as(FO, (db) => receivePayment(db, key(), invoiceId, [{ method: "cash", amount: 333_000 * total, cashTendered: 333_000 * total }]));
    const lines = (await h.admin.query(`select id, quantity::int q, selection_item_id s from invoice_lines where invoice_id = $1 order by q, created_at, id`, [invoiceId])).rows as { id: string; q: number; s: string | null }[];
    return { pid, v, rows, lines, invoiceId };
  }
  const state = async (d: string) => (await h.admin.query(`select state from dispensings where id = $1`, [d])).rows[0].state as string;
  const prep = (d: string) => why(as(PH, (db) => prepareDispensing(db, key(), d)));

  it.each([["linked", true], ["unlinked", false]] as const)("an undelivered visit product (%s line) refunded to balance: its dispensing is cancelled and never handed over", async (_n, link) => {
    const s = await visitSale([1], { link });
    await toBalance(s.lines[0].id, 333_000);
    expect(await state(s.rows[0].d)).toBe("cancelled");
    expect(await prep(s.rows[0].d)).not.toBe("ok");
    expect(await balance(s.pid)).toBe(333_000);
  });

  it("two rows of the same product: refunding one linked line cancels its own dispensing only; the other is handed over", async () => {
    const s = await visitSale([1, 2]);
    await toBalance(s.lines[0].id, 333_000);
    expect([await state(s.rows[0].d), await state(s.rows[1].d)]).toEqual(["cancelled", "queued"]);
    await as(PH, (db) => prepareDispensing(db, key(), s.rows[1].d));
    await as(PH, (db) => handOver(db, key(), s.rows[1].d, { checks: CHECKS }));
    // the handed row delivers its own line, not the refunded one
    const opts = await as(FO, (db) => refundOptions(db, s.invoiceId));
    expect(Object.fromEntries(opts.lines.map((l) => [l.id, l.delivered]))).toEqual({ [s.lines[0].id]: false, [s.lines[1].id]: true });
  });

  it("a pending cash refund of a visit product blocks its hand-over and is cancelled when it is paid", async () => {
    const s = await visitSale([1]);
    const c = await cashRefund(s.lines[0].id, 333_000);
    expect(await prep(s.rows[0].d)).toMatch(/refund_pending/);
    await as(OWN, (db) => decideApproval(db, c.approval_id!, true));
    await as(FO, (db) => payRefund(db, key(), c.refund_id, "cash"));
    expect(await state(s.rows[0].d)).toBe("cancelled");
  });

  it("two partial returns of a sale taken from two batches: each unit is held apart, tied to the batch it came from", async () => {
    const depot = (await h.admin.query(`select id from depots where branch_id = $1 and name = 'Apotek Piutang'`, [A.b1])).rows[0].id as string;
    const g1 = (await h.admin.query(`select id from depots where branch_id = $1 and is_default`, [A.b1])).rows[0].id as string;
    const early = (await as(PH, (db) => receiveStock(db, key(), null, { itemId: serumItem, batchNo: "PB-DULU", expiry: day(90), quantity: "1", reason: "stok_awal" }))).batchId;
    await as(PH, (db) => transferBetweenDepots(db, key(), { fromDepotId: g1, toDepotId: depot, lines: [{ batchId: early, quantity: "1" }] }));
    const s = await counterSale(2, true, "Pasien Dua Batch"); // 1 from the early batch, 1 from the other
    const taken = (await h.admin.query(`select batch_id b, quantity::int q from dispensing_lines where dispensing_id = $1 order by batch_id`, [s.dispensing])).rows;
    expect(taken.map((x) => x.q)).toEqual([1, 1]);
    const refunds = [await toBalance(s.line, 333_000, 1), await toBalance(s.line, 333_000, 1)].map((r) => r.refund_id);
    const back = (await h.admin.query(`select b.returned_from b, sum(m.quantity)::int q from stock_movements m join stock_batches b on b.id = m.batch_id and b.state = 'quarantined' where m.source_id = any($1) and m.kind = 'return' group by 1 order by 1`, [refunds])).rows;
    expect(back).toEqual(taken);
  });

  const qtyOf = async (d: string) => Number((await h.admin.query(`select quantity q from dispensings where id = $1`, [d])).rows[0].q);
  const hand = async (d: string) => { await as(PH, (db) => prepareDispensing(db, key(), d)); await as(PH, (db) => handOver(db, key(), d, { checks: CHECKS })); };
  const handWhy = (d: string) => why(as(PH, (db) => handOver(db, key(), d, { checks: CHECKS })));

  it("a goodwill refund keeps the product waiting; it is handed over and recognises only what the patient paid in the end", async () => {
    const s = await visitSale([1]);
    await toBalance(s.lines[0].id, 50_000);
    expect(await state(s.rows[0].d)).toBe("queued");
    await hand(s.rows[0].d);
    const got = (await h.admin.query(`select amount::int a from subledger_performance($1) where source_id = $2`, [A.tenantId, s.rows[0].d])).rows;
    expect(got).toEqual([{ a: -283_000 }]);
    const c = await counterSale(1, false, "Pasien Potongan Serum");
    await toBalance(c.line, 50_000);
    expect(await state(c.dispensing)).toBe("queued");
  });

  it("one of two units refunded: the waiting dispensing drops to one; the rest refunded: it is cancelled", async () => {
    for (const link of [true, false]) {
      const s = await visitSale([2], { link });
      await toBalance(s.lines[0].id, 333_000);
      expect([await state(s.rows[0].d), await qtyOf(s.rows[0].d)]).toEqual(["queued", 1]);
      await toBalance(s.lines[0].id, 333_000);
      expect(await state(s.rows[0].d)).toBe("cancelled");
    }
    // only a refund's decrease passes the guard: it never grows, and nothing else changes with it
    const t = await visitSale([2]);
    for (const set of ["quantity = 3", "quantity = 1, external_use = true", "quantity = 0"]) {
      expect(await h.admin.query(`update dispensings set ${set} where id = $1`, [t.rows[0].d]).then(() => "ok", () => "refused"), set).toBe("refused");
    }
  });

  it("two rows on one unlinked line: refunding one unit cancels one row, the other is handed over; the last unit refunded cancels the rest", async () => {
    const s = await visitSale([1, 1], { link: false });
    await toBalance(s.lines[0].id, 333_000);
    const waiting = [];
    for (const r of s.rows) if (await state(r.d) === "queued") waiting.push(r.d);
    expect(waiting).toHaveLength(1);
    await hand(waiting[0]);
    expect((await h.admin.query(`select sum(amount)::int a from subledger_performance($1) where line_id = $2`, [A.tenantId, s.lines[0].id])).rows).toEqual([{ a: -333_000 }]);
    const t = await visitSale([1, 1], { link: false });
    await hand(t.rows[0].d);
    expect(await delivered(await toBalance(t.lines[0].id, 333_000))).toBe(false); // the unit still in the apotek
    expect(await state(t.rows[1].d)).toBe("cancelled");
  });

  it("two unlinked lines of one product: the handed and returned one refunded leaves the other waiting; a line returns no more than it sold", async () => {
    const s = await visitSale([1, 1], { link: false, split: true });
    await hand(s.rows[0].d);
    expect(await code(as(FO, (db) => requestRefund(db, key(), s.lines[0].id, { amount: 333_000, reason: "Lebih dari terjual", returnedQuantity: 2 })))).toBe("ERR_INVALID_INPUT");
    await toBalance(s.lines[0].id, 333_000, 1);
    expect(await state(s.rows[1].d)).toBe("queued");
    await hand(s.rows[1].d);
    // both units handed, one returned: the second line may return its own one, never two
    expect(await code(as(FO, (db) => requestRefund(db, key(), s.lines[1].id, { amount: 1_000, reason: "Dua dari satu", returnedQuantity: 2 })))).toBe("ERR_INVALID_INPUT");
    await toBalance(s.lines[1].id, 333_000, 1);
    expect(await code(as(FO, (db) => requestRefund(db, key(), s.lines[0].id, { amount: 1_000, reason: "Sudah kembali", returnedQuantity: 1 })))).not.toBe("ok");
  });

  it("two unlinked lines taken from two batches: each return is held apart, tied to a batch still missing a unit", async () => {
    const depot = (await h.admin.query(`select id from depots where branch_id = $1 and name = 'Apotek Piutang'`, [A.b1])).rows[0].id as string;
    const g1 = (await h.admin.query(`select id from depots where branch_id = $1 and is_default`, [A.b1])).rows[0].id as string;
    const early = (await as(PH, (db) => receiveStock(db, key(), null, { itemId: serumItem, batchNo: "PB-DULU-2", expiry: day(80), quantity: "1", reason: "stok_awal" }))).batchId;
    await as(PH, (db) => transferBetweenDepots(db, key(), { fromDepotId: g1, toDepotId: depot, lines: [{ batchId: early, quantity: "1" }] }));
    const s = await visitSale([1, 1], { link: false, split: true });
    for (const r of s.rows) await hand(r.d);
    const taken = (await h.admin.query(`select batch_id b, sum(quantity)::int q from dispensing_lines where dispensing_id = any($1) group by 1 order by 1`, [s.rows.map((r) => r.d)])).rows;
    expect(taken).toHaveLength(2);
    const refunds = [await toBalance(s.lines[0].id, 333_000, 1), await toBalance(s.lines[1].id, 333_000, 1)].map((r) => r.refund_id);
    expect((await h.admin.query(`select b.returned_from b, sum(m.quantity)::int q from stock_movements m join stock_batches b on b.id = m.batch_id and b.state = 'quarantined' where m.source_id = any($1) and m.kind = 'return' group by 1 order by 1`, [refunds])).rows).toEqual(taken);
  });

  it("two linked rows of one product: a hand-over is recognised on its own line, also when the other line was refunded", async () => {
    const s = await visitSale([1, 2]);
    await toBalance(s.lines[0].id, 333_000);
    await hand(s.rows[1].d);
    expect((await h.admin.query(`select line_id, amount::int a from subledger_performance($1) where source_id = $2`, [A.tenantId, s.rows[1].d])).rows).toEqual([{ line_id: s.lines[1].id, a: -666_000 }]);
  });

  it.each([["linked", true], ["unlinked", false]] as const)("a product already prepared (%s line) is not handed over while its cash refund waits, nor after it is paid", async (_n, link) => {
    const s = await visitSale([1], { link });
    await as(PH, (db) => prepareDispensing(db, key(), s.rows[0].d));
    const c = await cashRefund(s.lines[0].id, 333_000);
    expect(await handWhy(s.rows[0].d)).toMatch(/refund_pending/);
    await as(OWN, (db) => decideApproval(db, c.approval_id!, true));
    expect(await handWhy(s.rows[0].d)).toMatch(/refund_pending/);
    await as(FO, (db) => payRefund(db, key(), c.refund_id, "cash"));
    expect(await state(s.rows[0].d)).toBe("cancelled");
    expect(await handWhy(s.rows[0].d)).not.toBe("ok");
    expect((await h.admin.query(`select count(*)::int c from dispensing_lines where dispensing_id = $1`, [s.rows[0].d])).rows[0].c).toBe(0);
  });

  it("a visit product returned in two cash refunds: both units back, both paid out", async () => {
    const s = await visitSale([2]);
    await hand(s.rows[0].d);
    const ids: string[] = [];
    for (let i = 0; i < 2; i++) {
      const c = await as(FO, (db) => requestRefund(db, key(), s.lines[0].id, { amount: 333_000, destination: "cash", reason: "Dikembalikan", returnedQuantity: 1 }));
      await as(OWN, (db) => decideApproval(db, c.approval_id!, true));
      await as(FO, (db) => payRefund(db, key(), c.refund_id, "cash"));
      ids.push(c.refund_id);
    }
    expect(await code(as(FO, (db) => requestRefund(db, key(), s.lines[0].id, { amount: 1, reason: "Tidak ada lagi", returnedQuantity: 1 })))).not.toBe("ok");
    expect((await h.admin.query(`select sum(quantity)::int q from stock_movements where source_id = any($1) and kind = 'return'`, [ids])).rows[0].q).toBe(2);
    expect(await balance(s.pid)).toBe(0);
  });

  it("a refunded unlinked line takes the prescription's product first; the chosen product nobody billed stays", async () => {
    const s = await visitSale([1], { link: false });
    // a prescription of the same product on the visit, written as its queued dispensing
    const { examId } = await as(DOC, (db) => openExam(db, key(), s.v));
    const version = (await h.admin.query(`select id from catalog_versions where item_id = $1 and state = 'active'`, [serum])).rows[0].id as string;
    const { prescriptionId } = await as(DOC, (db) => createPrescription(db, key(), s.v));
    await as(DOC, (db) => addPrescriptionItem(db, key(), prescriptionId, { catalogVersionId: version, quantity: "1", externalUse: false, signa: "Oles malam" }));
    await as(DOC, (db) => signRecord(db, key(), examId, STEP));
    await as(DOC, (db) => signPrescription(db, key(), prescriptionId, STEP));
    const rx = (await h.admin.query(`select id from dispensings where visit_id = $1 and prescription_item_id is not null`, [s.v])).rows[0].id as string;
    await toBalance(s.lines[0].id, 333_000);
    expect([await state(rx), await state(s.rows[0].d)]).toEqual(["cancelled", "queued"]);
  });
});

// Outside review of 24 Dec 2026 (r-clinical).
describe("found by the outside review: one paid unit, one start", () => {
  const closed = (v: string) => h.admin.query(`update visits set closed_at = now(), closed_by = checked_in_by where id = $1 and closed_at is null`, [v]);
  it("an addition whose own bill was refunded uses up the unit of the later visit that lets it start", async () => {
    const s = await visitReady({ name: "Pasien Tambahan Refund" });
    const a = await addition(s, { version: facialV });
    const inv = await billAddition(s, a.itemId, facial);
    await as(FO, (db) => receivePayment(db, key(), inv, [{ method: "cash", amount: 500_000, cashTendered: 500_000 }]));
    await toBalance((await lineOf(inv)).id, 500_000);
    await perform(s.v, s.itemId);
    await closed(s.v);
    const t = await planVisit({ items: [{}], lines: [[facial, 1]], pid: s.pid });
    expect(await gate(t.v, a.itemId)).toEqual([]); // bought again: the later bill holds one unit of the same treatment
    expect(await gate(t.v, t.itemId)).toEqual(["payment_unpaid"]);
  });
  it("an earlier visit that is still open does not use the unit that a later visit paid for itself (two files merged)", async () => {
    const s = await planVisit({ items: [{}, {}], lines: [[facial, 1]] });
    await perform(s.v, s.itemIds[0]);
    // the same person under a second file, with a later open visit and one paid, unused unit; then the files are merged
    const t = await planVisit({ items: [{}], lines: [[facial, 1]], pid: await patient(A, A.b1, "Pasien Dua Berkas") });
    const left = async (v: string, item: string) => Number((await h.admin.query(`select treatment_units_left(v, $2, 'free') n from visits v where id = $1`, [v, item])).rows[0].n);
    expect(await left(t.v, t.itemId)).toBe(1);
    await as(RO, (db) => mergePatients(db, key(), s.pid, t.pid, "Rekam ganda pasien yang sama"));
    expect(await left(s.v, s.itemIds[1])).toBeLessThan(1);
    expect(await left(t.v, t.itemId)).toBe(1);
  });
  it("a unit the earlier visit used is not lent again because that visit has another bill nobody paid yet", async () => {
    const s = await planVisit({ items: [{}, {}], lines: [[facial, 1], [facial, 1]] });
    await toBalance(s.lines[0].id, 500_000); // one goes back before it was given, then it is billed again and stays unpaid
    await perform(s.v, s.itemIds[0]);
    const { invoiceId } = await as(FO, (db) => openKasirInvoice(db, key(), { patientId: s.pid, visitId: s.v }));
    await as(FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: facial, quantity: 1 }]));
    // the bill keeps this visit open; the patient comes to the other branch
    const t = (await h.admin.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`,
      [A.tenantId, A.b2, s.pid, FOB2.staffId])).rows[0].id as string;
    const left = async () => Number((await h.admin.query(`select treatment_units_left(v, $2, 'free') n from visits v where id = $1`, [t, s.itemIds[1]])).rows[0].n);
    expect(await left()).toBe(0);
    await as(FO, (db) => receivePayment(db, key(), invoiceId, [{ method: "cash", amount: 500_000, cashTendered: 500_000 }]));
    expect(await left()).toBe(1);
  });
  it("an item given again on a later visit takes a unit of that visit, not a second time the unit of its own old bill", async () => {
    const s = await visitReady({ name: "Pasien Tambahan Diulang" });
    const a = await addition(s, { version: facialV });
    const inv = await billAddition(s, a.itemId, facial);
    await as(FO, (db) => receivePayment(db, key(), inv, [{ method: "cash", amount: 500_000, cashTendered: 500_000 }]));
    await perform(s.v, a.itemId);
    await perform(s.v, s.itemId);
    await closed(s.v);
    const t = await planVisit({ items: [{}], lines: [[facial, 1]], pid: s.pid });
    expect(await gate(t.v, a.itemId)).toEqual([]);
    expect(await gate(t.v, t.itemId)).toEqual(["payment_unpaid"]);
  });
  it("an item started while the refund of its own bill waits takes a unit of this visit", async () => {
    const s = await visitReady({ name: "Pasien Refund Menunggu" });
    const a = await addition(s, { version: facialV });
    const inv = await billAddition(s, a.itemId, facial);
    await as(FO, (db) => receivePayment(db, key(), inv, [{ method: "cash", amount: 500_000, cashTendered: 500_000 }]));
    await perform(s.v, s.itemId);
    const line = (await lineOf(inv)).id as string;
    const r = await as(FO, (db) => requestRefund(db, key(), line, { amount: 500_000, destination: "cash", reason: "Pasien minta tunai" }));
    await closed(s.v);
    const t = await planVisit({ items: [{}], lines: [[facial, 1]], pid: s.pid });
    expect(await gate(t.v, a.itemId)).toEqual([]);
    expect(await gate(t.v, t.itemId)).toEqual(["payment_unpaid"]);
    await as(OWN, (db) => decideApproval(db, r.approval_id!, true));
    await as(MGR, (db) => payRefund(db, key(), r.refund_id, "transfer", { bank: "BCA", reference: "RF-10" }));
    expect(await gate(t.v, t.itemId)).toEqual(["payment_unpaid"]);
  });
  it("a visit whose own bill was refunded borrows the earlier unit once", async () => {
    const s = await planVisit({ items: [{}, {}], lines: [[facial, 1]] });
    await closed(s.v);
    const t = await planVisit({ items: [{}], lines: [[facial, 1]], pid: s.pid });
    await toBalance(t.lines[0].id, 500_000);
    await perform(t.v, s.itemIds[0]);
    await closed(t.v);
    const u = await planVisit({ items: [{}], pid: s.pid });
    expect(await gate(u.v, s.itemIds[1])).not.toEqual([]);
  });
  it("a new treatment does not use the unit an earlier visit still holds for its own plan", async () => {
    const s = await planVisit({ items: [{}], lines: [[facial, 1]] });
    await closed(s.v);
    const t = await planVisit({ items: [{}, {}], lines: [[facial, 1]], pid: s.pid });
    await perform(t.v, t.itemIds[0]);
    expect(await gate(t.v, t.itemIds[1])).toEqual(["payment_unpaid"]);
    await closed(t.v);
    const u = await planVisit({ items: [{}], pid: s.pid });
    expect(await gate(u.v, s.itemId)).toEqual([]);
  });
});

describe("Piutang in two tabs", () => {
  async function delivered() {
    const s = await visitReady();
    const { itemId } = await addition(s);
    await release(FO, itemId, FO.staffId);
    await finish((await start(s.v, itemId)).executionId);
    const invoice = await billAddition(s, itemId);
    return { visit: s.v, invoice };
  }
  async function form(p: P, fields: Record<string, string>) {
    const context = await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch });
    io.pool = app;
    io.rc = { kind: "ok", active: { context, branches: [] } };
    const f = new FormData();
    for (const [k, v] of Object.entries({ ctx_t: p.tenantId, ctx_r: p.role, ctx_b: p.branch ?? "", key: key(), seen: "400000", ...fields })) f.set(k, v);
    return f;
  }
  it("does not convert a different remainder after a payment", async () => {
    const { convertAction } = await import("../../src/app/(app)/piutang/actions");
    const { visit, invoice } = await delivered();
    expect((await as(FO, (db) => piutang(db, null))).convertible).toContainEqual(expect.objectContaining({ visit_id: visit, amount: 400_000 }));
    await as(FO, (db) => receivePayment(db, key(), invoice, [{ method: "cash", amount: 150_000, cashTendered: 150_000 }]));
    expect((await convertAction({}, await form(FO, { visit }))).error).toContain("Sisa tagihan berubah");
    expect((await as(FO, (db) => piutang(db, null))).convertible).toContainEqual(expect.objectContaining({ visit_id: visit, amount: 250_000 }));
  });
  it("a line that waits for its discount is in the shown amount and not in the conversion: nothing moved, so it is not refused", async () => {
    const { convertAction } = await import("../../src/app/(app)/piutang/actions");
    const s = await visitReady({ name: "Pasien Diskon Menunggu" });
    const [a, b] = [await addition(s), await addition(s)];
    for (const x of [a, b]) await release(FO, x.itemId, FO.staffId);
    for (const x of [a, b]) await finish((await start(s.v, x.itemId)).executionId);
    const { invoiceId } = await as(FO, (db) => openKasirInvoice(db, key(), { patientId: s.pid, visitId: s.v }));
    const issued = await as(FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: filler, quantity: 1, planItemId: a.itemId }, { itemId: filler, quantity: 1, planItemId: b.itemId, discount: 200_000, why: { reason: "setia" } }]));
    expect(issued.discount_pending).toBe(1);
    expect((await as(FO, (db) => piutang(db, null))).convertible).toContainEqual(expect.objectContaining({ visit_id: s.v, amount: 800_000 }));
    await expect(convertAction({}, await form(FO, { visit: s.v, seen: "800000" }))).rejects.toThrow(/^redirect \/piutang\//);
    expect((await as(FO, (db) => piutang(db, null))).receivables.find((r) => r.visit_id === s.v)).toMatchObject({ open: 400_000 });
  });
  it("a discount decided while the page was open: approved is another sum and refused, rejected gives exactly the sum on the button", async () => {
    const { convertAction } = await import("../../src/app/(app)/piutang/actions");
    for (const yes of [true, false]) {
      const s = await visitReady({ name: `Pasien Diskon Diputuskan ${yes ? "Ya" : "Tidak"}` });
      const x = await addition(s);
      await release(FO, x.itemId, FO.staffId);
      await finish((await start(s.v, x.itemId)).executionId);
      const { invoiceId } = await as(FO, (db) => openKasirInvoice(db, key(), { patientId: s.pid, visitId: s.v }));
      await as(FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: filler, quantity: 1, planItemId: x.itemId, discount: 200_000, why: { reason: "setia" } }]));
      const line = (await h.admin.query(`select id, discount_approval_id from invoice_lines where invoice_id = $1`, [invoiceId])).rows[0];
      await as(OWN, (db) => decideApproval(db, line.discount_approval_id, yes, "Diputuskan"));
      const send = async () => convertAction({}, await form(FO, { visit: s.v, seen: "400000" }));
      if (yes) expect((await send()).error).toContain("Sisa tagihan berubah");
      else {
        await expect(send()).rejects.toThrow(/^redirect \/piutang\//);
        expect((await as(FO, (db) => piutang(db, null))).receivables.find((r) => r.visit_id === s.v)).toMatchObject({ open: 400_000 });
      }
      // an issued line never gets a new request: a discount is asked for only while the bill is made
      await expect(h.admin.query(`update invoice_lines set discount_approval_id = null where id = $1`, [line.id])).rejects.toThrow();
    }
  });
  it.each(["collectAction", "requestWriteOffAction", "writeOffAction"] as const)("refuses stale %s after a partial collection, but replays the first receipt", async (action) => {
    const actions = await import("../../src/app/(app)/piutang/actions");
    const { visit } = await delivered();
    const { receivable_id: receivable } = await as(FO, (db) => convertToReceivable(db, key(), visit));
    const fields = { receivable, method: "cash", amount: "150000", reason: "Pasien pindah kota" };
    const first = await form(FO, fields);
    const result = await actions.collectAction({}, first);
    expect(result.receipt).toBeTruthy();
    expect((await actions.collectAction({}, first)).receipt).toBe(result.receipt);
    const stale = await form(action === "writeOffAction" ? OWN : FO, fields);
    expect((await actions[action]({}, stale)).error).toContain("Sisa piutang berubah");
    expect((await as(FO, (db) => piutang(db, null))).receivables.find((r) => r.id === receivable)).toMatchObject({ open: 250_000, write_off_pending: false });
  });
});

describe("HYG-AUDIT-114: collecting a receivable whose write-off is waiting", () => {
  async function owed(name: string) {
    const s = await visitReady({ name });
    const { itemId } = await addition(s);
    await release(FO, itemId, FO.staffId);
    await finish((await start(s.v, itemId)).executionId);
    await billAddition(s, itemId);
    const rc = await as(FO, (db) => convertToReceivable(db, key(), s.v));
    const { approvalId } = await as(FO, (db) => requestWriteOff(db, key(), rc.receivable_id, "Tidak tertagih"));
    return { id: rc.receivable_id, approvalId };
  }
  const cash = (id: string, amount: number) => as(FO, (db) => collectReceivable(db, key(), id, { method: "cash", amount, cashTendered: amount }));

  it("paid in full: collected, and the waiting request is withdrawn with its audit and event", async () => {
    const r = await owed("Pasien Lunas Saat Diajukan");
    expect((await cash(r.id, 400_000)).open).toBe(0);
    expect((await h.admin.query(`select state, collected_amount::int c, write_off_approval_id w from receivables where id = $1`, [r.id])).rows[0]).toEqual({ state: "collected", c: 400_000, w: null });
    expect((await h.admin.query(`select state, decided_by from approvals where id = $1`, [r.approvalId])).rows[0]).toEqual({ state: "cancelled", decided_by: FO.staffId });
    expect((await h.admin.query(`select payload->>'outcome' o from domain_events where aggregate_id = $1 and type = 'ApprovalDecided'`, [r.approvalId])).rows).toEqual([{ o: "cancelled" }]);
    expect((await h.admin.query(`select outcome, staff_id from audit_events where object_id = $1 and reason_code = 'approval_cancelled'`, [r.approvalId])).rows).toEqual([{ outcome: "success", staff_id: FO.staffId }]);
    expect(await code(as(OWN, (db) => decideApproval(db, r.approvalId, true)))).not.toBe("ok");
    expect((await h.admin.query(`select count(*)::int c from write_offs where receivable_id = $1`, [r.id])).rows[0].c).toBe(0);
  });

  it("paid in part: the request is withdrawn too, because its amount is no longer right; whoever wants the rest written off asks again (0215)", async () => {
    const r = await owed("Pasien Bayar Sebagian Diajukan");
    expect((await cash(r.id, 150_000)).open).toBe(250_000);
    expect((await h.admin.query(`select state, collected_amount::int c, write_off_approval_id w from receivables where id = $1`, [r.id])).rows[0]).toEqual({ state: "open", c: 150_000, w: null });
    expect((await h.admin.query(`select state, decision_reason r from approvals where id = $1`, [r.approvalId])).rows[0]).toEqual({ state: "cancelled", r: expect.stringMatching(/^Sebagian piutang sudah dibayar/) });
    expect(await code(as(OWN, (db) => decideApproval(db, r.approvalId, true)))).not.toBe("ok");
    expect((await h.admin.query(`select count(*)::int c from write_offs where receivable_id = $1`, [r.id])).rows[0].c).toBe(0);
    const again = await as(FO, (db) => requestWriteOff(db, key(), r.id, "Sisa tidak tertagih"));
    await as(OWN, (db) => decideApproval(db, again.approvalId, true));
    expect((await h.admin.query(`select amount::int a from write_offs where receivable_id = $1`, [r.id])).rows).toEqual([{ a: 250_000 }]);
  });
});
