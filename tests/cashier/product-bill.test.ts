// P03 of RULES-BUILD (0232, 0233; rulebook 26, 27 and part of 23): a visit product or medicine leaves the pharmacy only when its own bill line is paid; the visit's
// later bill holds products only, or a treatment whose money went back; the prescription reaches the cashier with name, quantity and price only; "tidak diambil";
// a medicine before payment for safety (then a debt) or free for a complaint; samples. Wrong role, wrong branch, another clinic and a double click on every new
// command and reader. Synthetic data (MIG-2).
import pg from "pg";
import { renderToReadableStream } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { firstRows } from "../../src/app/(app)/kasir/visit-lines";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { CommandError } from "../../src/lib/command";
import { setKekRingForTests } from "../../src/lib/keys/runtime";
import { ledgerPostingConsumer, postEvent } from "../../src/modules/accounting/ledger/posting";
import { handoverList, settleHandover } from "../../src/modules/accounting/ledger/ledger";
import { readRecon } from "../../src/modules/accounting/recon/report";
import { issueKasirInvoice, kasirQueue, kasirVisitLines, openKasirInvoice, receivePayment, requestVoid, type KasirLine } from "../../src/modules/cashier/kasir/kasir";
import { convertToReceivable, requestRefund } from "../../src/modules/cashier/receivables/receivables";
import { unbilledVisits } from "../../src/modules/cashier/shifts/shifts";
import { publish } from "../../src/modules/catalog/catalog";
import { flagComplaint } from "../../src/modules/clinical/complaints/complaints";
import { captureConsent, consentText } from "../../src/modules/clinical/consent/consent";
import { addPlanItem, createPlan, openExam } from "../../src/modules/clinical/exam/exam";
import { signRecord, type StepUp } from "../../src/modules/clinical/records/records";
import { sampleList, takeSample } from "../../src/modules/inventory/samples";
import { createDepot, transferBetweenDepots } from "../../src/modules/inventory/depots/depots";
import { saveItem } from "../../src/modules/inventory/stock";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { addPrescriptionItem, addSpecialItem, cancelDispensing, confirmSelection, createPrescription, getDispensing, prepareDispensing, prepList, signPrescription, type SelectionItem } from "../../src/modules/pharmacy/pharmacy";
import { handOver } from "../support/hand-over";
import { unusual } from "../../src/modules/reporting/review/review";
import { declineProduct, releaseMedicine, releaseOptions, settleDecline, withdrawDecline } from "../../src/modules/pharmacy/product-bill";
import { finishTreatment, startTreatment } from "../../src/modules/treatment/treatment";
import { receiveFromSupplier, saveSupplier } from "../../src/modules/purchasing/suppliers/suppliers";
import { closeVisit } from "../../src/modules/visits/visits";
import { runOutboxBatch } from "../../src/workers/outbox";
import { createHarness, type Harness, testPool } from "../rls/harness";
import { stepUpForTests } from "../support/step-up";
import { png } from "../support/png";

process.env.DEPLOY_ENV = "local";
// The pages of the bill and of Siapkan are read as the signed-in person `io.ctx`; the request layer is replaced.
const io = vi.hoisted(() => ({ pool: null as unknown, ctx: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined, set: () => undefined, delete: () => undefined }) })); // the remembered drawer (0677)
vi.mock("next/navigation", () => ({
  redirect: (to: string) => { throw new Error(`redirect ${to}`); }, notFound: () => { throw new Error("404"); },
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }), usePathname: () => "/apotek/siapkan", useSearchParams: () => new URLSearchParams(),
}));
vi.mock("../../src/modules/org/context/store", async (orig) => ({ ...(await orig<object>()), appPool: async () => io.pool, requestContext: async () => ({ kind: "ok", active: { context: io.ctx } }) }));
const signIn = async (p: P) => { io.pool = app; io.ctx = await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch }); };

let h: Harness;
let app: pg.Pool;
let owner: pg.Pool;
let n = 0;
type T = { tenantId: string; b1: string; b2: string };
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string };
const TENANT_WIDE = ["owner", "finance", "admin_pusat", "purchasing", "marketing", "central_cs", "auditor"];
const STEP: StepUp = stepUpForTests();

async function tenant(): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Tagihan Produk', 'emkm')`, [tenantId]);
  const br = async (c: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $2, 'Asia/Jakarta') returning id`, [tenantId, c])).rows[0].id as string;
  return { tenantId, b1: await br("PK1"), b2: await br("PK2") };
}
async function person(t: T, role: Role, ...branches: string[]): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('X', $1, true) returning id`, [`produk${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: `Staf Produk ${n}` });
  const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  if (!TENANT_WIDE.includes(role)) for (const b of branches.length ? branches : [t.b1]) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: b });
  return { acc, staffId, tenantId: t.tenantId, role, branch: TENANT_WIDE.includes(role) ? undefined : branches[0] ?? t.b1 };
}
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) =>
  withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch }), fn);
const key = () => crypto.randomUUID();
const why = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? `${e.code}:${(e as { reason?: string }).reason ?? ""}` : `raw:${e.code ?? ""}:${e.message}`));
const code = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? e.code : `raw:${e.code ?? e.message}`));
async function patient(t: T, branch: string, name = "Pasien Paket"): Promise<string> {
  const id = crypto.randomUUID().replace(/-/g, "");
  return (await h.admin.query(
    `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, identity_enc, identity_bidx, religion, occupation, education,
                           marital_status, registered_branch_id, created_by, created_as)
     values ($1, 'RM-' || (1000000000000 + floor(random() * 8999999999999))::bigint::text, $5, '1990-01-01', 'female', 'nik', $3, $4, 'islam', 'Karyawan', 's1', 'kawin', $2,
             (select s.id from staff s where s.tenant_id = $1 limit 1), 'fo_cashier') returning id`,
    [t.tenantId, branch, `v1.1.${id}.${id}.${id}`, (id + id).slice(0, 43), name])).rows[0].id as string;
}
async function credential(t: T, p: P, branch: string, fh: P, own: P) {
  for (const [kind, b] of [["str", null], ["sip", branch]] as const) {
    const id = (await h.admin.query(
      `insert into staff_credentials (tenant_id, staff_id, kind, number, issuer, profession, branch_id, valid_from, expires_on, recorded_by)
       values ($1, $2, $3, $4, 'Konsil Kesehatan', 'dokter', $5, '2024-01-01', $6, $7) returning id`,
      [t.tenantId, p.staffId, kind, `NO-${++n}`, b, b ? "2099-12-31" : null, own.staffId])).rows[0].id as string;
    await h.admin.query(`update staff_credentials set state = 'verified', decided_by = $2, decided_at = now() where id = $1`, [id, fh.staffId]);
  }
}

const ALL = { identity: true, validity: true, dose: true, allergy: true, clarification: true, label: true, counselling: true };
const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

let A: T; let B: T;
let OWN: P; let FH: P; let DOC: P; let NUR: P; let BC: P; let FO: P; let FOB2: P; let MGR: P; let FIN: P; let AU: P; let PH: P; let PHB2: P; let DOCB2: P; let BFO: P; let BPH: P;
type Prod = { item: string; version: string; stock: string; batch: string };
let facial: string; let facialV: string; let serum: Prod; let cream: Prod; let tablet: Prod; let loose: Prod; let noPrice: Prod;
let G1: string; let APT: string; let PUR: P; let SUP: string; let worker: pg.Pool;

async function visitOf(name = "Pasien Produk") {
  const pid = await patient(A, A.b1, name);
  const v = (await h.admin.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`,
    [A.tenantId, A.b1, pid, FO.staffId])).rows[0].id as string;
  return { pid, v };
}
// A visit seen by the doctor with a facial in the plan (or none), signed, with consent.
async function seen(facials = 0, name?: string) {
  const { pid, v } = await visitOf(name);
  const { examId } = await as(DOC, (db) => openExam(db, key(), v));
  const { planId } = await as(DOC, (db) => createPlan(db, key(), examId, "Program Produk", "Kondisi rahasia"));
  const items: string[] = [];
  for (let i = 0; i < facials; i++) items.push((await as(DOC, (db) => addPlanItem(db, key(), examId, planId, { stage: 1, catalog_version_id: facialV, qty: 1 }))).itemId);
  await as(DOC, (db) => signRecord(db, key(), examId, STEP));
  if (facials) {
    const t = await as(DOC, (db) => consentText(db, v, planId));
    await as(DOC, (db) => captureConsent(db, key(), { visitId: v, planId, signer: "patient", expectedHash: t.content_hash, signature: png() }));
  }
  return { pid, v, items };
}
const choose = (v: string, items: SelectionItem[]) => as(BC, (db) => confirmSelection(db, key(), v, { items }));
const take = (p: Prod, quantity: string): SelectionItem => ({ catalogVersionId: p.version, quantity });
async function prescribe(v: string, xs: [Prod, string][]) {
  const { prescriptionId } = await as(DOC, (db) => createPrescription(db, key(), v, {}));
  for (const [p, q] of xs) await as(DOC, (db) => addPrescriptionItem(db, key(), prescriptionId, { catalogVersionId: p.version, quantity: q, externalUse: false, signa: "Oles tipis malam, kondisi rahasia" }));
  await as(DOC, (db) => signPrescription(db, key(), prescriptionId, STEP));
}
const lines = (v: string, who = FO) => as(who, (db) => kasirVisitLines(db, v));
const waiting = async (v: string, p: Prod) => (await h.admin.query(`select id from dispensings where visit_id = $1 and stock_item_id = $2 order by queued_at, id`, [v, p.stock])).rows.map((r) => r.id as string);
const draft = async (pid: string, v: string) => (await as(FO, (db) => openKasirInvoice(db, key(), { patientId: pid, visitId: v }))).invoiceId;
async function bill(pid: string, v: string, ls: KasirLine[]) {
  const id = await draft(pid, v);
  return as(FO, (db) => issueKasirInvoice(db, key(), id, ls));
}
const pay = (invoiceId: string, amount: number) => as(FO, (db) => receivePayment(db, key(), invoiceId, [{ method: "cash", amount, cashTendered: amount }]));
const ready = (id: string) => as(PH, (db) => prepareDispensing(db, key(), id));
const give = (id: string) => as(PH, (db) => handOver(db, key(), id, { checks: ALL }));
const blocker = async (id: string) => (await as(PH, (db) => getDispensing(db, id))).blocker;
const queue = async (v: string) => {
  const q = await as(FO, (db) => kasirQueue(db));
  return { ready: q.ready.some((r) => r.visit_id === v), products: q.products.find((r) => r.visit_id === v) ?? null };
};
const state = async (id: string) => (await h.admin.query(`select state, quantity::float q, cancel_reason from dispensings where id = $1`, [id])).rows[0];
const lineOf = async (invoiceId: string, item: string) => (await h.admin.query(`select id from invoice_lines where invoice_id = $1 and item_id = $2`, [invoiceId, item])).rows[0].id as string;
const close = (v: string) => why(as(FO, (db) => closeVisit(db, key(), v)));

beforeAll(async () => {
  setKekRingForTests({ current: 1, keys: new Map([[1, Buffer.alloc(32, 7)]]) });
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 6 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  A = await tenant(); B = await tenant();
  OWN = await person(A, "owner"); FH = await person(A, "facility_head"); DOC = await person(A, "doctor"); NUR = await person(A, "nurse"); BC = await person(A, "bc");
  FO = await person(A, "fo_cashier"); FOB2 = await person(A, "fo_cashier", A.b2); MGR = await person(A, "manager"); FIN = await person(A, "finance"); AU = await person(A, "auditor");
  PH = await person(A, "pharmacist"); PHB2 = await person(A, "pharmacist", A.b2); DOCB2 = await person(A, "doctor", A.b2); BFO = await person(B, "fo_cashier"); BPH = await person(B, "pharmacist");
  await credential(A, DOC, A.b1, FH, OWN);
  const f = await as(OWN, (db) => publish(db, { kind: "service", code: "TP-FAC" }, {
    name: "Facial Produk", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 500_000, category: "facial", prep_min: 10, treatment_min: 30, buffer_min: 10,
    indications: "Indikasi", consent_template: "Templat persetujuan.", delegation: "Dokter", aftercare_text: "Perawatan", eligibility: [{ role: "doctor", mode: "performs" }],
  } as never, "Layanan baru"));
  if (f.approvalId) await as(FH, (db) => db.query(`select approval_decide($1, true, null)`, [f.approvalId]));
  facial = f.itemId; facialV = f.versionId;
  G1 = (await h.admin.query(`select id from depots where branch_id = $1 and is_default`, [A.b1])).rows[0].id;
  APT = (await as(PH, (db) => createDepot(db, key(), { branchId: null, name: "Apotek Utama", kind: "apotek" }))).depotId;
  PUR = await person(A, "purchasing");
  SUP = (await as(PUR, (db) => saveSupplier(db, key(), null, { name: "PT Pemasok Produk" }))).supplierId;
  worker = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 2 });
  const prod = async (c: string, name: string, price: number, reg?: string): Promise<Prod> => {
    const v = await as(OWN, (db) => publish(db, { kind: "product", code: c }, { name, tax_category: "taxable_goods", tax_basis: "Barang", normal_price: price } as never, "Produk"));
    const stock = (await as(PH, (db) => saveItem(db, key(), null, { catalogItemId: v.itemId, unit: "btl", storage: "ruang", highValue: false, active: true, registrationNo: reg ?? null }))).itemId;
    const got = await as(PUR, (db) => receiveFromSupplier(db, key(), A.b1, { supplierId: SUP, itemId: stock, batchNo: `${c}-1`, expiry: day(300), quantity: "100", unitCost: 10_000, reason: "penerimaan" }));
    const batch = (await h.admin.query(`select batch_id from supplier_receipts where id = $1`, [got.receiptId])).rows[0].batch_id as string;
    await as(PH, (db) => transferBetweenDepots(db, key(), { fromDepotId: G1, toDepotId: APT, lines: [{ batchId: batch, quantity: "90" }] }));
    return { item: v.itemId, version: v.versionId, stock, batch };
  };
  serum = await prod("TP-SRM", "Serum Produk", 180_000);
  cream = await prod("TP-CRM", "Krim Resep", 95_000);
  tablet = await prod("TP-TAB", "Tablet Resep", 40_000);
  loose = await prod("TP-SUN", "Sunscreen Sachet", 25_000, "NA18210100001");
  noPrice = await prod("TP-OBT", "Obat Terdaftar", 30_000, "DKL1234567890A1");
}, 300_000);
afterAll(async () => {
  setKekRingForTests(undefined);
  await worker?.end();
  await app?.end();
  await owner?.end();
  await h?.close();
});

describe("Siapkan", () => {
  it("one card per patient, what can be prepared above what waits, and a treatment without materials in one line only", async () => {
    const { pid, v, items } = await seen(1, "Pasien Kartu Siapkan");
    await choose(v, [{ planItemId: items[0] }, take(serum, "1"), take(loose, "1")]);
    const b = await bill(pid, v, [{ itemId: facial, quantity: 1 }, { itemId: loose.item, quantity: 1 }]);
    await pay(b.invoice_id, 525_000);
    await signIn(PH);
    const { default: Page } = await import("../../src/app/(app)/apotek/siapkan/page");
    const stream = await renderToReadableStream(Page(), { onError: (e) => { throw e; } });
    await stream.allReady;
    const text = (await new Response(stream).text()).replace(/<script[\s\S]*?<\/script>/g, "").replace(/<!--.*?-->/g, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
    const [cards, bare] = text.split("Tindakan tanpa daftar bahan");
    expect(cards.match(/Pasien Kartu Siapkan/g)?.length).toBeGreaterThan(0);
    const card = cards.slice(cards.indexOf("Pasien Kartu Siapkan"));
    expect(card.indexOf("Sunscreen Sachet")).toBeGreaterThan(0);
    expect(card.indexOf("Sunscreen Sachet")).toBeLessThan(card.indexOf("Serum Produk")); // paid first, then the one the cashier has not billed
    expect(cards).not.toContain("Facial Produk");
    expect(bare).toMatch(/Facial Produk\s+Pasien Kartu Siapkan/);
    expect(bare.match(/Facial Produk/g)).toHaveLength(1); // one line per treatment, its patients under it
    expect(text).not.toContain("Penjualan langsung atau");
  });
});

describe("the second product bill of a visit (rulebook 26)", () => {
  it("a product left off the paid first bill waits at the cashier, goes on a second bill, and only then leaves the pharmacy", async () => {
    const { pid, v, items } = await seen(1);
    await choose(v, [{ planItemId: items[0] }, take(serum, "2")]);
    expect(await queue(v)).toEqual({ ready: true, products: null }); // everything is on the first bill still to come
    const first = await bill(pid, v, [{ itemId: facial, quantity: 1 }]);
    await pay(first.invoice_id, 500_000);
    const [d] = await waiting(v, serum);
    expect(await queue(v)).toMatchObject({ ready: false, products: { handed: false } });
    expect(await blocker(d)).toBe("not_billed");
    expect(await why(ready(d))).toBe("ERR_VERSION_CONFLICT:not_billed");
    const seenLines = await lines(v);
    expect(seenLines.issued?.id).toBe(first.invoice_id);
    expect(seenLines.products).toMatchObject([{ dispensing_id: d, name: "Serum Produk", quantity: 2, open: 2, price: 180_000, state: "unbilled", source: "selection", handed: false }]);
    const second = await bill(pid, v, [{ itemId: serum.item, quantity: 2, selectionItemId: seenLines.products[0].selection_item_id! }]);
    expect(await blocker(d)).toBe("payment_unpaid");
    // the unpaid product bill does not hold the treatment that is paid
    const e = await as(DOC, (db) => startTreatment(db, key(), v, { planItemId: items[0], performerId: DOC.staffId, identityConfirmed: true }));
    await pay(second.invoice_id, 180_000); // one of the two
    expect(await why(ready(d))).toBe("ERR_VERSION_CONFLICT:payment_unpaid");
    await pay(second.invoice_id, 180_000);
    await ready(d); await give(d);
    await as(DOC, (db) => finishTreatment(db, key(), e.executionId, { outcome: "completed" }));
    expect((await lines(v)).later.map((x) => x.id)).toEqual([second.invoice_id]);
    expect(await queue(v)).toEqual({ ready: false, products: null });
    expect(await close(v)).toBe("ok");
  });

  it("two chosen and one billed: the hand-over of two is refused; the second is billed later or taken off", async () => {
    for (const way of ["bill", "decline"] as const) {
      const { pid, v } = await seen();
      await choose(v, [take(serum, "2")]);
      const [d] = await waiting(v, serum);
      const one = await bill(pid, v, [{ itemId: serum.item, quantity: 1 }]);
      await pay(one.invoice_id, 180_000);
      expect(await why(ready(d)), way).toBe("ERR_VERSION_CONFLICT:partly_billed");
      expect((await lines(v)).products).toMatchObject([{ quantity: 2, open: 1, state: "unbilled" }]);
      if (way === "bill") {
        expect(await why(bill(pid, v, [{ itemId: serum.item, quantity: 2 }]))).toBe("ERR_VERSION_CONFLICT:product_waiting"); // only one still waits
        await pay((await bill(pid, v, [{ itemId: serum.item, quantity: 1 }])).invoice_id, 180_000);
        await ready(d); await give(d);
        expect(await state(d)).toMatchObject({ state: "handed", q: 2 });
      } else {
        await as(FO, (db) => declineProduct(db, key(), d));
        expect(await blocker(d)).toBe("not_taken");
        await as(PH, (db) => settleDecline(db, key(), d, false));
        expect(await state(d)).toMatchObject({ state: "queued", q: 1 });
        await ready(d); await give(d);
      }
      expect(await close(v), way).toBe("ok");
    }
  });

  it("a later bill holds products only; a product nobody chose before opens its own hand-over; special items and items without stock are refused", async () => {
    const { pid, v, items } = await seen(1);
    await choose(v, [{ planItemId: items[0] }]);
    await pay((await bill(pid, v, [{ itemId: facial, quantity: 1 }])).invoice_id, 500_000);
    expect(await why(bill(pid, v, [{ itemId: facial, quantity: 1 }]))).toBe("ERR_VERSION_CONFLICT:visit_already_invoiced");
    expect(await why(bill(pid, v, [{ itemId: serum.item, quantity: 1 }, { itemId: facial, quantity: 1 }]))).toBe("ERR_VERSION_CONFLICT:visit_already_invoiced");
    const extra = await bill(pid, v, [{ itemId: serum.item, quantity: 1 }]);
    const d = (await h.admin.query(`select d.id, d.visit_id, d.patient_id from dispensings d join invoice_lines l on l.id = d.invoice_line_id where l.invoice_id = $1`, [extra.invoice_id])).rows;
    expect(d).toMatchObject([{ visit_id: null, patient_id: pid }]);
    expect(await blocker(d[0].id)).toBe("payment_unpaid");
    await pay(extra.invoice_id, 180_000);
    await ready(d[0].id); await give(d[0].id);
    // a third one, too: each has its own line, its own payment and its own hand-over
    const third = await bill(pid, v, [{ itemId: serum.item, quantity: 1 }]);
    expect((await h.admin.query(`select count(*)::int c from dispensings d join invoice_lines l on l.id = d.invoice_line_id where l.invoice_id = $1`, [third.invoice_id])).rows[0].c).toBe(1);
    const bare = await as(OWN, (db) => publish(db, { kind: "product", code: `TP-X${++n}` }, { name: "Tanpa Stok", tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 1_000 } as never, "Produk"));
    expect(await why(bill(pid, v, [{ itemId: bare.itemId, quantity: 1 }]))).toBe("ERR_INVALID_INPUT:product_without_stock_item");
  });

  it("MW-12: Tambah Produk finds what may be sold without a prescription and puts it on the bill of the visit, one payment, one receipt, one hand-over", async () => {
    const { findProductAction } = await import("../../src/app/(app)/kasir/product-add-action");
    const { pid, v, items } = await seen(1);
    await choose(v, [{ planItemId: items[0] }]);
    await signIn(FO);
    expect((await findProductAction(null, "s")).error).toContain("minimal 2 huruf");
    const hit = (await findProductAction(null, "serum prod")).hits!.find((x) => x.item_id === serum.item)!;
    expect(hit).toMatchObject({ name: "Serum Produk", price: 180_000 });
    await signIn(NUR);
    expect((await findProductAction(null, "serum")).error).toContain("tidak memiliki akses");
    const b = await bill(pid, v, [{ itemId: facial, quantity: 1 }, { itemId: serum.item, quantity: 1 }]);
    const r = await pay(b.invoice_id, 680_000);
    const body = (await h.admin.query(`select body from receipts where id = $1`, [r.receipt_id])).rows[0].body as string;
    expect(body).toContain("Facial Produk");
    expect(body).toContain("Serum Produk");
    expect((await h.admin.query(`select count(*)::int c from dispensings d join invoice_lines l on l.id = d.invoice_line_id where l.invoice_id = $1`, [b.invoice_id])).rows[0].c).toBe(1);
  });

  it("MF-1: a payment is cancelled while the product is still here, and the hand-over waits for the next payment; not after it was handed over", async () => {
    const { cancelPayment } = await import("../../src/modules/cashier/corrections/corrections");
    const { decideApproval } = await import("../../src/modules/approvals/approvals");
    const { pid, v } = await seen();
    await choose(v, [take(serum, "1")]);
    const [d] = await waiting(v, serum);
    const b = await bill(pid, v, [{ itemId: serum.item, quantity: 1 }]);
    const first = await pay(b.invoice_id, 180_000);
    expect(await blocker(d)).toBeNull();
    const c = await as(FO, (db) => cancelPayment(db, key(), first.receipt_id, "Masuk ke tagihan yang salah"));
    const approval = (await h.admin.query(`select approval_id a from payment_cancellations where id = $1`, [c.cancellationId])).rows[0].a as string;
    await as(MGR, (db) => decideApproval(db, approval, true));
    expect(await blocker(d)).toBe("payment_unpaid");
    expect(await why(ready(d))).toBe("ERR_VERSION_CONFLICT:payment_unpaid");
    const second = await pay(b.invoice_id, 180_000);
    await ready(d); await give(d);
    expect(await why(as(FO, (db) => cancelPayment(db, key(), second.receipt_id, "Masuk ke tagihan yang salah")))).toBe("ERR_VERSION_CONFLICT:goods_handed");
  });

  it("money back in full before the treatment: the same treatment is billed again on the visit, once, and can start", async () => {
    const { pid, v, items } = await seen(1);
    await choose(v, [{ planItemId: items[0] }]);
    const first = await bill(pid, v, [{ itemId: facial, quantity: 1 }]);
    await pay(first.invoice_id, 500_000);
    expect((await lines(v)).rebill).toEqual([]);
    const line = await lineOf(first.invoice_id, facial);
    await as(MGR, (db) => requestRefund(db, key(), line, { amount: 500_000, reason: "Pasien berubah pikiran" }));
    expect((await lines(v)).rebill).toMatchObject([{ item_id: facial, units: 1, price: 500_000, name: "Facial Produk" }]);
    expect(await why(bill(pid, v, [{ itemId: facial, quantity: 2 }]))).toBe("ERR_VERSION_CONFLICT:visit_already_invoiced");
    const again = await bill(pid, v, [{ itemId: facial, quantity: 1 }]);
    expect(await why(bill(pid, v, [{ itemId: facial, quantity: 1 }]))).toBe("ERR_VERSION_CONFLICT:visit_already_invoiced");
    const start = () => as(DOC, (db) => startTreatment(db, key(), v, { planItemId: items[0], performerId: DOC.staffId, identityConfirmed: true }));
    expect(await why(start())).toBe("ERR_START_BLOCKED:payment_unpaid");
    await pay(again.invoice_id, 500_000);
    expect(await why(start())).toBe("ok");
  });
});

describe("a prescription at the cashier (rulebook 27)", () => {
  it("name, quantity and price only; on the first bill with the choice, or on its own bill; never the reason or how it is used", async () => {
    const { pid, v, items } = await seen(1);
    await choose(v, [{ planItemId: items[0] }]);
    await prescribe(v, [[cream, "1"], [tablet, "2"]]);
    const l = await lines(v);
    expect(l.products.map((p) => [p.name, p.quantity, p.price, p.source, p.state])).toEqual([["Krim Resep", 1, 95_000, "prescription", "unbilled"], ["Tablet Resep", 2, 40_000, "prescription", "unbilled"]]);
    for (const x of [l, await as(FO, (db) => kasirQueue(db))]) expect(JSON.stringify(x)).not.toMatch(/rahasia|signa|Oles|diagnos/i);
    const [c] = await waiting(v, cream); const [t] = await waiting(v, tablet);
    const first = await bill(pid, v, [{ itemId: facial, quantity: 1 }, { itemId: cream.item, quantity: 1, dispensingId: c }]);
    await pay(first.invoice_id, 595_000);
    await ready(c); await give(c);
    expect(await blocker(t)).toBe("not_billed");
    // the item, all its units, once
    expect(await why(bill(pid, v, [{ itemId: tablet.item, quantity: 1, dispensingId: t }]))).toBe("ERR_INVALID_INPUT:product_item_or_quantity");
    expect(await why(bill(pid, v, [{ itemId: serum.item, quantity: 2, dispensingId: t }]))).toBe("ERR_INVALID_INPUT:product_item_or_quantity");
    expect(await why(bill(pid, v, [{ itemId: tablet.item, quantity: 2, dispensingId: t }, { itemId: tablet.item, quantity: 2, dispensingId: t }]))).toBe("ERR_INVALID_INPUT:selection_link_repeated");
    const second = await bill(pid, v, [{ itemId: tablet.item, quantity: 2, dispensingId: t }]);
    expect(await why(bill(pid, v, [{ itemId: tablet.item, quantity: 2, dispensingId: t }]))).toBe("ERR_VERSION_CONFLICT:product_already_invoiced");
    await pay(second.invoice_id, 80_000);
    await ready(t); await give(t);
    // the medicine earns its own revenue: the books and the report agree
    const ev = (await h.admin.query(`select id from domain_events where aggregate_id = $1 and type = 'MedicationDispensed'`, [t])).rows[0].id as string;
    expect(ev).toBeTruthy();
    // no commission line for a medicine
    expect((await h.admin.query(`select count(*)::int c from commission_contributions c join invoice_lines l on l.id = c.invoice_line_id where l.dispensing_id is not null and l.tenant_id = $1`, [A.tenantId])).rows[0].c).toBe(0);
  });

  it("a prescription bill first does not use up the bill of the choice", async () => {
    const { pid, v, items } = await seen(1);
    await prescribe(v, [[cream, "1"]]);
    expect(await queue(v)).toMatchObject({ ready: false, products: { handed: false } });
    const [c] = await waiting(v, cream);
    await pay((await bill(pid, v, [{ itemId: cream.item, quantity: 1, dispensingId: c }])).invoice_id, 95_000);
    await choose(v, [{ planItemId: items[0] }]);
    expect((await queue(v)).ready).toBe(true);
    expect((await lines(v)).issued).toBeNull();
    expect(await why(bill(pid, v, [{ itemId: facial, quantity: 1 }]))).toBe("ok");
    expect((await queue(v)).ready).toBe(false);
  });

  it("a broken quantity is billed and paid as the whole unit", async () => {
    const { pid, v } = await seen();
    await prescribe(v, [[cream, "1.5"]]);
    const [c] = await waiting(v, cream);
    expect((await lines(v)).products).toMatchObject([{ quantity: 2, open: 2 }]);
    const b = await bill(pid, v, [{ itemId: cream.item, quantity: 2, dispensingId: c }]);
    await pay(b.invoice_id, 190_000);
    await ready(c); await give(c);
    const net = (await h.admin.query(`select line_total - vat_amount as net from invoice_lines where invoice_id = $1`, [b.invoice_id])).rows[0].net;
    expect((await h.admin.query(`select amount from subledger_performance($1) where source_id = $2`, [A.tenantId, c])).rows).toEqual([{ amount: String(-Number(net)) }]);
    expect(await close(v)).toBe("ok");
  });

  it("the void of an unpaid medicine bill puts the medicine back on the cashier's list", async () => {
    const { pid, v } = await seen();
    await prescribe(v, [[cream, "1"]]);
    const [c] = await waiting(v, cream);
    const b = await bill(pid, v, [{ itemId: cream.item, quantity: 1, dispensingId: c }]);
    await as(MGR, (db) => requestVoid(db, key(), b.invoice_id, "Salah tagih"));
    const ap = (await h.admin.query(`select id, state from approvals where subject_id = $1`, [b.invoice_id])).rows[0];
    if (ap.state === "pending") await as(OWN, (db) => db.query(`select approval_decide($1, true, null)`, [ap.id]));
    expect(await state(c)).toMatchObject({ state: "queued" });
    expect((await lines(v)).products).toMatchObject([{ state: "unbilled" }]);
    expect(await why(bill(pid, v, [{ itemId: cream.item, quantity: 1, dispensingId: c }]))).toBe("ok");
  });

  it("paid and then stopped by the pharmacist: the cashier sees that the money goes back", async () => {
    const { pid, v } = await seen();
    await prescribe(v, [[cream, "1"]]);
    const [c] = await waiting(v, cream);
    const b = await bill(pid, v, [{ itemId: cream.item, quantity: 1, dispensingId: c }]);
    await pay(b.invoice_id, 95_000);
    const told = () => h.admin.query(`select recipient_role, branch_id, subject_id from notifications where tenant_id = $1 and type = 'medicine_stopped' and subject_id = $2`, [A.tenantId, b.invoice_id]).then((r) => r.rows);
    expect(await told()).toEqual([]);
    await as(PH, (db) => cancelDispensing(db, key(), c, "Resep tidak sesuai"));
    expect(await told()).toEqual([{ recipient_role: "fo_cashier", branch_id: A.b1, subject_id: b.invoice_id }]); // 0299: the cashiers of the branch are told, by the bill
    const line = await lineOf(b.invoice_id, cream.item);
    expect((await lines(v)).stopped).toEqual([{ invoice_id: b.invoice_id, line_id: line, name: "Krim Resep", paid: 95_000 }]);
    // the paid bill says what goes back, on which line, until the refund is asked for
    const { loadInvoice } = await import("../../src/app/(app)/kasir/data");
    const back = async () => { await signIn(FO); const r = await loadInvoice(b.invoice_id); return r.kind === "ok" ? r.back : r.kind; };
    expect(await back()).toEqual([{ id: line, name: "Krim Resep", room: 95_000 }]);
    await as(MGR, (db) => requestRefund(db, key(), line, { amount: 95_000, reason: "Obat tidak diserahkan" }));
    expect((await lines(v)).stopped).toEqual([]);
    expect(await back()).toEqual([]);
    // from here the bill names the refund and how far it is, until it is refused
    await signIn(FO);
    expect(await loadInvoice(b.invoice_id)).toMatchObject({ kind: "ok", care: false }); // goods only: no Jadwalkan Kontrol
    const asked = async (a = FO) => { await signIn(a); const r = await loadInvoice(b.invoice_id); return r.kind === "ok" ? r.refunds.map((x) => [x.state, x.amount]) : "not read"; };
    const rf = (await h.admin.query(`select id, state, approval_id from refunds where invoice_id = $1`, [b.invoice_id])).rows[0];
    expect(await asked()).toEqual([[rf.state, 95_000]]);
    expect(await asked(FOB2)).toBe("not read");
    expect(await asked(BFO)).toBe("not read");
    if (rf.state === "requested") {
      await as(OWN, (db) => db.query(`select approval_decide($1, false, 'Belum cocok')`, [rf.approval_id]));
      expect(await asked()).toEqual([]);
    }
  });

  it("two lines of one medicine, one handed over and one stopped: the paid bill names only the stopped one", async () => {
    const { pid, v } = await seen();
    await prescribe(v, [[cream, "1"]]);
    await prescribe(v, [[cream, "1"]]);
    const [c, d] = await waiting(v, cream);
    const b = await bill(pid, v, [{ itemId: cream.item, quantity: 1, dispensingId: c }, { itemId: cream.item, quantity: 1, dispensingId: d }]);
    await pay(b.invoice_id, 190_000);
    await ready(c); await give(c);
    await as(PH, (db) => cancelDispensing(db, key(), d, "Resep ganda"));
    const line = (await h.admin.query(`select id from invoice_lines where invoice_id = $1 and dispensing_id = $2`, [b.invoice_id, d])).rows[0].id;
    const { loadInvoice } = await import("../../src/app/(app)/kasir/data");
    await signIn(FO);
    const r = await loadInvoice(b.invoice_id);
    expect(r.kind === "ok" ? r.back : r.kind).toEqual([{ id: line, name: "Krim Resep", room: 95_000 }]);
  });

  it("the choice was not taken and a prescription waits: the page asks to bill it, and does not say that nothing is to be paid", async () => {
    const { v } = await seen(0, "Pasien Resep Saja");
    await choose(v, [take(serum, "1")]);
    await prescribe(v, [[cream, "1"]]);
    await as(FO, async (db) => declineProduct(db, key(), (await waiting(v, serum))[0]));
    await signIn(FO);
    const { default: Page } = await import("../../src/app/(app)/kasir/kunjungan/[visitId]/page");
    const stream = await renderToReadableStream(Page({ params: Promise.resolve({ visitId: v }) }), { onError: (e) => { throw e; } });
    await stream.allReady;
    const text = (await new Response(stream).text()).replace(/<script[\s\S]*?<\/script>/g, "").replace(/<!--.*?-->/g, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
    expect(text).toContain("Krim Resep");
    expect(text).not.toContain("Tidak ada yang perlu dibayar");
  });

  it("outside review: a medicine without a price waits, so the page does not say that nothing is to be paid", async () => {
    const { v } = await seen(0, "Pasien Obat Tanpa Harga");
    await choose(v, [take(serum, "1")]);
    await prescribe(v, [[tablet, "1"]]);
    await as(FO, async (db) => declineProduct(db, key(), (await waiting(v, serum))[0]));
    const priced = async (state: "active" | "superseded") => { // without a version in force there is no price
      await h.admin.query(`alter table catalog_versions disable trigger all`);
      try { await h.admin.query(`update catalog_versions set state = $2 where id = $1`, [tablet.version, state]); } finally { await h.admin.query(`alter table catalog_versions enable trigger all`); }
    };
    await priced("superseded");
    let text = "";
    try {
      await signIn(FO);
      const { default: Page } = await import("../../src/app/(app)/kasir/kunjungan/[visitId]/page");
      const stream = await renderToReadableStream(Page({ params: Promise.resolve({ visitId: v }) }), { onError: (e) => { throw e; } });
      await stream.allReady;
      text = (await new Response(stream).text()).replace(/<script[\s\S]*?<\/script>/g, "").replace(/<[^>]+>/g, " ");
    } finally { await priced("active"); }
    expect(text).toContain("Harga belum diisi");
    expect(text).not.toContain("Tidak ada yang perlu dibayar");
  });

  it("a direct sale not paid yet: what the pharmacist stopped is named, as on the bill of a visit", async () => {
    const pid = await patient(A, A.b1);
    const { invoiceId } = await as(FO, (db) => openKasirInvoice(db, key(), { patientId: pid, counter: true }));
    await as(FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: serum.item, quantity: 1 }]));
    const d = (await h.admin.query(`select d.id from dispensings d join invoice_lines l on l.id = d.invoice_line_id where l.invoice_id = $1`, [invoiceId])).rows[0].id;
    await as(PH, (db) => cancelDispensing(db, key(), d, "Botol pecah"));
    const { loadInvoice } = await import("../../src/app/(app)/kasir/data");
    await signIn(FO);
    const r = await loadInvoice(invoiceId);
    expect(r.kind === "ok" ? r.stopped.map((x) => x.name) : r.kind).toEqual(["Serum Produk"]);
  });

  it("outside review 032: paid on a line that does not name the medicine, then stopped: the cashier is told too, not while another waits for the units", async () => {
    const { pid, v } = await seen();
    await prescribe(v, [[cream, "1"]]);
    const [c] = await waiting(v, cream);
    const b = await bill(pid, v, [{ itemId: cream.item, quantity: 1 }]);
    await pay(b.invoice_id, 95_000);
    expect(await blocker(c)).toBeNull();
    await as(PH, (db) => cancelDispensing(db, key(), c, "Resep tidak sesuai"));
    expect((await h.admin.query(`select recipient_role, branch_id from notifications where type = 'medicine_stopped' and subject_id = $1`, [b.invoice_id])).rows).toEqual([{ recipient_role: "fo_cashier", branch_id: A.b1 }]);
  });

  it("the same, while another medicine still waits for the one paid unit: nobody is told, and the last one tells", async () => {
    const { pid, v } = await seen();
    const b = await bill(pid, v, [{ itemId: cream.item, quantity: 1 }]); // before the prescriptions; after them the line has to name one (0642)
    await prescribe(v, [[cream, "1"], [cream, "1"]]);
    const [c, d] = await waiting(v, cream);
    await pay(b.invoice_id, 95_000);
    const told = async () => (await h.admin.query(`select 1 from notifications where type = 'medicine_stopped' and subject_id = $1`, [b.invoice_id])).rowCount;
    await as(PH, (db) => cancelDispensing(db, key(), d, "Resep ganda"));
    expect(await told()).toBe(0);
    await as(PH, (db) => cancelDispensing(db, key(), c, "Resep tidak sesuai"));
    expect(await told()).toBe(1);
  });

  it("not paid and then stopped by the pharmacist: nobody is told to give money back", async () => {
    const { pid, v } = await seen();
    await prescribe(v, [[cream, "1"]]);
    const [c] = await waiting(v, cream);
    const b = await bill(pid, v, [{ itemId: cream.item, quantity: 1, dispensingId: c }]);
    expect(await code(as(BPH, (db) => cancelDispensing(db, key(), c, "Klinik lain")))).toBe("ERR_NOT_FOUND");
    expect(await code(as(PHB2, (db) => cancelDispensing(db, key(), c, "Cabang lain")))).toBe("ERR_NOT_FOUND");
    await as(PH, (db) => cancelDispensing(db, key(), c, "Resep tidak sesuai"));
    expect((await h.admin.query(`select 1 from notifications where type = 'medicine_stopped' and subject_id = $1`, [b.invoice_id])).rowCount).toBe(0);
  });

  it("a medicine billed again without naming it, after its first bill was given back in full, is handed over once paid (0403)", async () => {
    const { pid, v } = await seen();
    await prescribe(v, [[cream, "1"]]);
    const [c] = await waiting(v, cream);
    const b = await bill(pid, v, [{ itemId: cream.item, quantity: 1, dispensingId: c }]);
    await pay(b.invoice_id, 95_000);
    const line = await lineOf(b.invoice_id, cream.item);
    await as(MGR, (db) => requestRefund(db, key(), line, { amount: 95_000, reason: "Pasien tidak jadi" }));
    await as(FO, (db) => withdrawDecline(db, key(), c));
    const again = await bill(pid, v, [{ itemId: cream.item, quantity: 1 }]);
    expect(await blocker(c)).not.toBeNull();
    await pay(again.invoice_id, 95_000);
    expect([await blocker(c), await why(ready(c))]).toEqual([null, "ok"]);
    await give(c);
    expect(await close(v)).toBe("ok");
  });
  it("money back in full for a medicine: it waits as not taken, only the pharmacist takes it off, and it can be billed again before that", async () => {
    const { pid, v } = await seen();
    await prescribe(v, [[cream, "1"]]);
    const [c] = await waiting(v, cream);
    const b = await bill(pid, v, [{ itemId: cream.item, quantity: 1, dispensingId: c }]);
    await pay(b.invoice_id, 95_000);
    const line = await lineOf(b.invoice_id, cream.item);
    await as(MGR, (db) => requestRefund(db, key(), line, { amount: 95_000, reason: "Pasien tidak jadi" }));
    expect(await state(c)).toMatchObject({ state: "queued" });
    expect((await lines(v)).products).toMatchObject([{ state: "declined", cause: "refunded" }]);
    expect(await why(ready(c))).toBe("ERR_VERSION_CONFLICT:not_taken");
    expect(await why(bill(pid, v, [{ itemId: cream.item, quantity: 1, dispensingId: c }]))).toBe("ERR_VERSION_CONFLICT:product_declined");
    await as(FO, (db) => withdrawDecline(db, key(), c));
    expect(await blocker(c)).toBe("refunded");
    const again = await bill(pid, v, [{ itemId: cream.item, quantity: 1, dispensingId: c }]);
    await pay(again.invoice_id, 95_000);
    await ready(c); await give(c);
    expect((await h.admin.query(`select line_id from subledger_performance($1) where source_id = $2`, [A.tenantId, c])).rows).toEqual([{ line_id: await lineOf(again.invoice_id, cream.item) }]);
    expect(await close(v)).toBe("ok");
  });
});

describe("tidak diambil (rulebook 27)", () => {
  it("front office marks it, only the pharmacist takes it off, the prescriber can be told, and the visit then closes", async () => {
    const { v } = await seen();
    await prescribe(v, [[tablet, "1"]]);
    const [t] = await waiting(v, tablet);
    for (const p of [FIN, AU, PH, DOC, NUR, BC]) expect(await code(as(p, (db) => declineProduct(db, key(), t))), p.role).toBe("ERR_FORBIDDEN");
    for (const p of [FOB2, BFO]) expect(await code(as(p, (db) => declineProduct(db, key(), t)))).toBe("ERR_NOT_FOUND");
    const k = key();
    const a1 = await as(FO, (db) => declineProduct(db, k, t));
    expect(await as(FO, (db) => declineProduct(db, k, t))).toEqual({ declineId: a1.declineId, replayed: true });
    expect(await why(as(FO, (db) => declineProduct(db, key(), t)))).toBe("ERR_VERSION_CONFLICT:product_declined");
    expect(await queue(v)).toEqual({ ready: false, products: null });
    expect(await state(t)).toMatchObject({ state: "queued" }); // still the pharmacist's to take off
    expect(await close(v)).toBe("ERR_VERSION_CONFLICT:pending_dispensing");
    for (const p of [FO, OWN, DOC, MGR]) expect(await code(as(p, (db) => settleDecline(db, key(), t, false))), p.role).toBe("ERR_FORBIDDEN");
    for (const p of [PHB2, BPH]) expect(await code(as(p, (db) => settleDecline(db, key(), t, false)))).toBe("ERR_NOT_FOUND");
    expect((await as(PH, prepList)).products.find((d) => d.id === t)?.declined).toEqual({ units: 1, cause: "not_taken" });
    const k2 = key();
    await as(PH, (db) => settleDecline(db, k2, t, true));
    expect((await as(PH, (db) => settleDecline(db, k2, t, true))).replayed).toBe(true);
    expect(await state(t)).toMatchObject({ state: "cancelled", cancel_reason: "Tidak diambil pasien" });
    expect((await h.admin.query(`select recipient_staff_id, subject_id from notifications where type = 'medicine_refused'`)).rows).toEqual([{ recipient_staff_id: DOC.staffId, subject_id: v }]);
    expect(await close(v)).toBe("ok");
  });

  it("a billed product is not marked; the mark is taken back by the same roles; no row is changed or deleted by hand", async () => {
    const { pid, v } = await seen();
    await prescribe(v, [[cream, "1"], [tablet, "1"]]);
    const [c] = await waiting(v, cream); const [t] = await waiting(v, tablet);
    await bill(pid, v, [{ itemId: cream.item, quantity: 1, dispensingId: c }]);
    expect(await why(as(FO, (db) => declineProduct(db, key(), c)))).toBe("ERR_VERSION_CONFLICT:product_already_invoiced");
    await as(MGR, (db) => declineProduct(db, key(), t));
    for (const p of [PH, AU, FIN]) expect(await code(as(p, (db) => withdrawDecline(db, key(), t)))).toBe("ERR_FORBIDDEN");
    for (const p of [FOB2, BFO]) expect(await code(as(p, (db) => withdrawDecline(db, key(), t)))).toBe("ERR_NOT_FOUND");
    const k = key();
    await as(FO, (db) => withdrawDecline(db, k, t));
    expect((await as(FO, (db) => withdrawDecline(db, k, t))).replayed).toBe(true);
    expect(await why(as(FO, (db) => withdrawDecline(db, key(), t)))).toBe("ERR_VERSION_CONFLICT:product_not_declined");
    expect(await why(as(PH, (db) => settleDecline(db, key(), t, false)))).toBe("ERR_VERSION_CONFLICT:product_not_declined");
    expect(await code(h.admin.query(`delete from product_declines where dispensing_id = $1`, [t]))).toBe("raw:42501");
    expect(await code(h.admin.query(`update product_declines set units = 9 where dispensing_id = $1`, [t]))).toBe("raw:42501");
  });
});

describe("a medicine before it is paid (rulebook 26, 23)", () => {
  it("safety: a reason lets it go at once, the visit does not close until it is billed, and the unpaid rest becomes a debt", async () => {
    const { pid, v } = await seen();
    await prescribe(v, [[cream, "1"]]);
    await choose(v, [take(serum, "1")]);
    const [c] = await waiting(v, cream); const [s] = await waiting(v, serum);
    expect(await why(as(PH, (db) => releaseMedicine(db, key(), c, { kind: "safety", reason: "x" })))).toBe("ERR_INVALID_INPUT:release");
    expect(await why(as(PH, (db) => releaseMedicine(db, key(), s, { kind: "safety", reason: "Pasien butuh sekarang" })))).toBe("ERR_INVALID_INPUT:release_medicine_only");
    for (const p of [FO, NUR, OWN, MGR, BC]) expect(await code(as(p, (db) => releaseMedicine(db, key(), c, { kind: "safety", reason: "Reaksi alergi" }))), p.role).toBe("ERR_FORBIDDEN");
    for (const p of [PHB2, DOCB2, BPH]) expect(await code(as(p, (db) => releaseMedicine(db, key(), c, { kind: "safety", reason: "Reaksi alergi" })))).toBe("ERR_NOT_FOUND");
    const k = key();
    await as(DOC, (db) => releaseMedicine(db, k, c, { kind: "safety", reason: "Reaksi alergi" }));
    expect((await as(DOC, (db) => releaseMedicine(db, k, c, { kind: "safety", reason: "Reaksi alergi" }))).replayed).toBe(true);
    expect(await why(as(PH, (db) => releaseMedicine(db, key(), c, { kind: "safety", reason: "Reaksi alergi" })))).toBe("ERR_VERSION_CONFLICT:already_released");
    // N4: the owner and the auditor see it in Aktivitas Mencurigakan with its price of today, never the reason; another clinic sees nothing.
    const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });
    const listed = async (p: P) => (await as(p, (db) => unusual(db, { from: today, to: today, branchId: null }))).rows.filter((r) => r.kind === "medicine_unpaid");
    for (const p of [OWN, AU]) expect(await listed(p), p.role).toMatchObject([{ marks: ["safety"], reason: null, amount: expect.any(Number), by: { role: "doctor" } }]);
    expect(await blocker(c)).toBeNull();
    await ready(c); await give(c);
    await as(FO, (db) => declineProduct(db, key(), s)); await as(PH, (db) => settleDecline(db, key(), s, false));
    expect(await queue(v)).toMatchObject({ ready: false, products: { handed: true } }); // the only chosen product was not taken: just the medicine is left to bill
    expect((await lines(v)).products).toMatchObject([{ dispensing_id: c, handed: true, state: "unbilled" }]);
    expect(JSON.stringify(await lines(v))).not.toContain("alergi");
    expect(await close(v)).toBe("ERR_VERSION_CONFLICT:unbilled_product");
    const b = await bill(pid, v, [{ itemId: cream.item, quantity: 1, dispensingId: c }]);
    expect(await close(v)).toBe("ERR_VERSION_CONFLICT:unpaid_bill");
    expect(await as(FO, (db) => convertToReceivable(db, key(), v))).toMatchObject({ amount: 95_000 });
    expect(b.total).toBe(95_000);
    expect(await close(v)).toBe("ok");
  });

  it("a complaint of the same patient: the medicine is free, is on no list of unpaid things, and its cost is booked as cost of care", async () => {
    const { pid, v } = await seen();
    await prescribe(v, [[cream, "1"]]);
    const [c] = await waiting(v, cream);
    const own = await as(DOC, (db) => flagComplaint(db, key(), { patientId: pid, kind: "klinis", source: "staff_flag", summary: "Kemerahan rahasia", triage: "kuning" }));
    const stranger = await as(DOC, async (db) => flagComplaint(db, key(), { patientId: (await visitOf()).pid, kind: "klinis", source: "staff_flag", summary: "Keluhan lain", triage: "hijau" }));
    for (const p of [PH, DOC]) {
      const o = await as(p, (db) => releaseOptions(db, c));
      expect(o).toMatchObject({ billed: false, complaints: [{ id: own.taskId, triage: "kuning" }], incidents: [] });
      expect(JSON.stringify(o)).not.toContain("rahasia");
    }
    for (const p of [FO, OWN, NUR]) expect(await code(as(p, (db) => releaseOptions(db, c))), p.role).toBe("ERR_FORBIDDEN");
    for (const p of [PHB2, BPH]) expect(await code(as(p, (db) => releaseOptions(db, c)))).toBe("ERR_NOT_FOUND");
    expect(await why(as(PH, (db) => releaseMedicine(db, key(), c, { kind: "complaint", complaintId: stranger.taskId })))).toBe("ERR_NOT_FOUND:complaint not found");
    await as(PH, (db) => releaseMedicine(db, key(), c, { kind: "complaint", complaintId: own.taskId }));
    expect(await as(PH, (db) => releaseOptions(db, c))).toBeNull();
    expect((await lines(v)).products).toMatchObject([{ state: "covered", open: 0 }]);
    expect(await queue(v)).toEqual({ ready: false, products: null });
    expect(await why(bill(pid, v, [{ itemId: cream.item, quantity: 1, dispensingId: c }]))).toBe("ERR_VERSION_CONFLICT:product_cancelled");
    await ready(c); await give(c);
    expect(await close(v)).toBe("ok");
    expect((await h.admin.query(`select count(*)::int c from subledger_performance($1) where source_id = $2`, [A.tenantId, c])).rows[0].c).toBe(0);
    expect(await code(h.admin.query(`delete from dispensing_releases where dispensing_id = $1`, [c]))).toBe("raw:42501");
  });

  it("a billed medicine is not made free", async () => {
    const { pid, v } = await seen();
    await prescribe(v, [[cream, "1"]]);
    const [c] = await waiting(v, cream);
    const own = await as(DOC, (db) => flagComplaint(db, key(), { patientId: pid, kind: "klinis", source: "staff_flag", summary: "Kemerahan", triage: "kuning" }));
    await bill(pid, v, [{ itemId: cream.item, quantity: 1, dispensingId: c }]);
    expect(await as(PH, (db) => releaseOptions(db, c))).toMatchObject({ billed: true });
    expect(await why(as(PH, (db) => releaseMedicine(db, key(), c, { kind: "complaint", complaintId: own.taskId })))).toBe("ERR_VERSION_CONFLICT:product_already_invoiced");
  });
});

describe("second look: what a stale page, a second person or a changed mind must not break", () => {
  const settle = (id: string) => as(PH, (db) => settleDecline(db, key(), id, false));
  it("a released medicine the patient refuses is not handed over, and the visit can still close", async () => {
    const { v } = await seen();
    await prescribe(v, [[cream, "1"]]);
    const [c] = await waiting(v, cream);
    await as(PH, (db) => releaseMedicine(db, key(), c, { kind: "safety", reason: "Reaksi alergi" }));
    await ready(c);
    await as(FO, (db) => declineProduct(db, key(), c));
    expect(await blocker(c)).toBe("not_taken");
    expect(await why(give(c))).toBe("ERR_VERSION_CONFLICT:not_taken");
    await settle(c);
    expect(await close(v)).toBe("ok");
  });

  it("a page opened before the mark: a declined or cancelled choice goes on no bill, by either link", async () => {
    const { pid, v } = await seen();
    await choose(v, [take(serum, "2"), take(loose, "1")]);
    const [d] = await waiting(v, serum); const [l] = await waiting(v, loose);
    const page = (await lines(v)).lines;
    const sel = (p: Prod) => page.find((x) => x.item_id === p.item)!.selection_item_id!;
    await as(FO, (db) => declineProduct(db, key(), d));
    const stale = () => why(bill(pid, v, [{ itemId: serum.item, quantity: 2, selectionItemId: sel(serum) }]));
    expect(await stale()).toBe("ERR_VERSION_CONFLICT:product_declined");
    expect((await lines(v)).lines.find((x) => x.item_id === serum.item)?.dropped).toBe(true);
    await settle(d);
    expect(await stale()).toBe("ERR_VERSION_CONFLICT:product_cancelled");
    expect((await lines(v)).lines.map((x) => [x.item_id === serum.item, x.dropped]).sort()).toEqual([[false, false], [true, true]]);
    expect((await queue(v)).ready).toBe(true); // the sunscreen is still to bill
    await as(PH, (db) => cancelDispensing(db, key(), l, "Kemasan rusak"));
    expect(await queue(v)).toEqual({ ready: false, products: null }); // nothing is left to bill, so no row leads to an empty bill
    const shift = (await h.admin.query(`select id from cash_shifts where tenant_id = $1 and cashier_id = $2 and state = 'open'`, [A.tenantId, FO.staffId])).rows[0]?.id as string;
    await h.admin.query(`update visits set doctor = 'done' where id = $1`, [v]);
    if (shift) expect((await as(FO, (db) => unbilledVisits(db, shift))).find((x) => x.visit_id === v)?.why).not.toBe("selection");
    expect(await close(v)).toBe("ok");
  });

  it("one product is never billed twice through its two links", async () => {
    const { pid, v } = await seen();
    await choose(v, [take(serum, "2")]);
    const [d] = await waiting(v, serum);
    const sel = (await lines(v)).lines[0].selection_item_id!;
    await bill(pid, v, [{ itemId: serum.item, quantity: 2, dispensingId: d }]);
    expect(await why(bill(pid, v, [{ itemId: serum.item, quantity: 2, selectionItemId: sel }]))).toBe("ERR_VERSION_CONFLICT:product_already_invoiced");
    expect(await why(bill(pid, v, [{ itemId: serum.item, quantity: 2, selectionItemId: sel.toUpperCase() }]))).toBe("ERR_VERSION_CONFLICT:product_already_invoiced");
  });

  it("the first bill holds no more units than the patient chose: money for a unit nobody hands over is refused", async () => {
    const { pid, v } = await seen();
    await choose(v, [take(serum, "2")]);
    expect(await why(bill(pid, v, [{ itemId: serum.item, quantity: 3 }]))).toBe("ERR_VERSION_CONFLICT:product_waiting");
    expect(await why(bill(pid, v, [{ itemId: serum.item, quantity: 2 }]))).toBe("ok");
  });

  it("part taken off, then the first bill is void: what is left is billed by the row the page offers", async () => {
    const { pid, v } = await seen();
    await choose(v, [take(serum, "2")]);
    const [d] = await waiting(v, serum);
    const one = await bill(pid, v, [{ itemId: serum.item, quantity: 1 }]);
    await as(FO, (db) => declineProduct(db, key(), d)); await settle(d);
    await as(MGR, (db) => requestVoid(db, key(), one.invoice_id, "Salah tagih"));
    const ap = (await h.admin.query(`select id, state from approvals where subject_id = $1`, [one.invoice_id])).rows[0];
    if (ap.state === "pending") await as(OWN, (db) => db.query(`select approval_decide($1, true, null)`, [ap.id]));
    const [row] = firstRows(await lines(v));
    expect(row).toMatchObject({ quantity: 1, dispensing_id: d });
    const { visitNext } = await import("../../src/app/(app)/kasir/visit-next");
    const step = async () => (await as(FO, (db) => visitNext(db, "fo_cashier", v, A.b1)))?.step;
    expect(await step()).toBe("choice");
    const rest = await bill(pid, v, [{ itemId: row.item_id, quantity: row.quantity, dispensingId: row.dispensing_id! }]);
    await pay(rest.invoice_id, rest.total);
    // outside review 020: all is billed and paid, so the page does not send the cashier back to bill the choice
    expect([await step(), (await queue(v)).ready]).toEqual(["blocked", false]);
    await ready(d); await give(d);
    expect(await step()).toBe("close");
  });

  it("money back for one of two billed units of a broken quantity leaves the whole unit that is still paid", async () => {
    const { pid, v } = await seen();
    await prescribe(v, [[cream, "1.5"]]);
    const [c] = await waiting(v, cream);
    const b = await bill(pid, v, [{ itemId: cream.item, quantity: 2, dispensingId: c }]);
    await pay(b.invoice_id, 190_000);
    const line = await lineOf(b.invoice_id, cream.item);
    await as(MGR, (db) => requestRefund(db, key(), line, { amount: 95_000, reason: "Pasien ambil satu" }));
    expect(await state(c)).toMatchObject({ state: "queued", q: 1 });
    await ready(c); await give(c);
    expect(await close(v)).toBe("ok");
  });

  it("a chosen product whose money went back in full can be billed again on the visit, once, and is then handed over", async () => {
    const { pid, v } = await seen();
    await choose(v, [take(serum, "2")]);
    const [d] = await waiting(v, serum);
    const first = await bill(pid, v, [{ itemId: serum.item, quantity: 2, selectionItemId: (await lines(v)).lines[0].selection_item_id! }]);
    await pay(first.invoice_id, 360_000);
    const line = await lineOf(first.invoice_id, serum.item);
    await as(MGR, (db) => requestRefund(db, key(), line, { amount: 360_000, reason: "Pasien berubah pikiran" }));
    expect(await state(d)).toMatchObject({ state: "cancelled" });
    expect((await lines(v)).rebill).toMatchObject([{ item_id: serum.item, units: 2, price: 180_000, name: "Serum Produk" }]);
    const again = await bill(pid, v, [{ itemId: serum.item, quantity: 2 }]);
    expect((await lines(v)).rebill).toEqual([]);
    await pay(again.invoice_id, 360_000);
    const d2 = (await h.admin.query(`select d.id from dispensings d join invoice_lines l on l.id = d.invoice_line_id where l.invoice_id = $1`, [again.invoice_id])).rows[0].id as string;
    await ready(d2); await give(d2);
    expect(await close(v)).toBe("ok");
  });

  it("medicine is never free by a discount, on a visit bill or in Jual Cepat; a cosmetic may be, after its approval", async () => {
    const { pid, v } = await seen();
    await prescribe(v, [[cream, "1"]]);
    const [c] = await waiting(v, cream);
    const rx = (discount: number, who: P) => why(draft(pid, v).then((id) => as(who, (db) => issueKasirInvoice(db, key(), id, [{ itemId: cream.item, quantity: 1, dispensingId: c, discount, why: { reason: "hadiah" } }]))));
    for (const p of [FO, OWN]) expect(await rx(95_000, p), p.role).toBe("ERR_INVALID_INPUT:medicine_free");
    const counter = async (p: Prod, discount: number) => {
      const { invoiceId } = await as(FO, (db) => openKasirInvoice(db, key(), { patientId: pid, counter: true }));
      return why(as(FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: p.item, quantity: 1, discount, why: { reason: "hadiah" } }])));
    };
    expect(await counter(noPrice, 30_000)).toBe("ERR_INVALID_INPUT:medicine_free");
    expect(await counter(loose, 25_000)).toBe("ok");
    expect(await rx(1_000, OWN)).toBe("ok");
  });

  it("an unpaid product bill does not hold the preparation of a paid treatment", async () => {
    const { pid, v, items } = await seen(1);
    await choose(v, [{ planItemId: items[0] }, take(serum, "1")]);
    const prep = async () => (await as(PH, prepList)).treatments.find((t) => t.patient?.visit_id === v)?.blocker;
    const first = await bill(pid, v, [{ itemId: facial, quantity: 1 }]);
    expect(await prep()).toBe("payment_unpaid");
    await pay(first.invoice_id, 500_000);
    expect(await prep()).toBe("no_recipe");
    await bill(pid, v, [{ itemId: serum.item, quantity: 1, selectionItemId: (await lines(v)).products[0].selection_item_id! }]);
    expect(await prep()).toBe("no_recipe");
  });

  it("two people at once: one bill, one mark, one release, one hand-over", async () => {
    const ok = (xs: string[]) => xs.filter((x) => x === "ok").length;
    const open = async () => {
      const { pid, v } = await seen();
      await prescribe(v, [[cream, "1"]]);
      return { pid, v, c: (await waiting(v, cream))[0] };
    };
    const a = await open();
    const [i1, i2] = [await draft(a.pid, a.v), await draft(a.pid, a.v)];
    const issue = (id: string, c: string) => why(as(FO, (db) => issueKasirInvoice(db, key(), id, [{ itemId: cream.item, quantity: 1, dispensingId: c }])));
    expect((await Promise.all([issue(i1, a.c), issue(i2, a.c)])).sort()).toEqual(["ERR_VERSION_CONFLICT:product_already_invoiced", "ok"]);

    const b = await open();
    const i3 = await draft(b.pid, b.v);
    expect(ok(await Promise.all([issue(i3, b.c), why(as(MGR, (db) => declineProduct(db, key(), b.c)))]))).toBe(1);

    const c = await open();
    const rel = (p: P) => why(as(p, (db) => releaseMedicine(db, key(), c.c, { kind: "safety", reason: "Reaksi alergi" })));
    expect((await Promise.all([rel(PH), rel(DOC)])).sort()).toEqual(["ERR_VERSION_CONFLICT:already_released", "ok"]);
    await ready(c.c);
    expect(ok(await Promise.all([why(give(c.c)), why(give(c.c))]))).toBe(1);
    expect((await h.admin.query(`select count(*)::int c from stock_movements where source_kind = 'dispensing' and source_id = $1`, [c.c])).rows[0].c).toBe(1);
  });
});

describe("Tutup Kasir and older rows", () => {
  it("names a visit whose product waits without a bill", async () => {
    const { v } = await seen();
    await prescribe(v, [[cream, "1"]]);
    await h.admin.query(`update visits set doctor = 'done' where id = $1`, [v]);
    const shift = (await h.admin.query(`select id from cash_shifts where tenant_id = $1 and cashier_id = $2 and state = 'open'`, [A.tenantId, FO.staffId])).rows[0]?.id as string;
    expect((await as(FO, (db) => unbilledVisits(db, shift))).find((x) => x.visit_id === v)?.why).toBe("product");
  });

  it("what was queued before the start keeps the old rule and stands on no new list", async () => {
    const { v } = await seen();
    await prescribe(v, [[cream, "1"]]);
    const [c] = await waiting(v, cream);
    await h.admin.query(`alter table dispensings disable trigger user`);
    await h.admin.query(`update dispensings set queued_at = product_gate_from() - interval '1 hour' where id = $1`, [c]);
    await h.admin.query(`alter table dispensings enable trigger user`);
    await h.admin.query(`alter table dispensings enable always trigger dispensings_guard`);
    expect(await blocker(c)).toBeNull();
    expect((await lines(v)).products).toEqual([]);
    expect(await why(as(PH, (db) => releaseMedicine(db, key(), c, { kind: "safety", reason: "Reaksi alergi" })))).toBe("ERR_VERSION_CONFLICT:release_not_needed");
    await ready(c); await give(c);
    expect(await close(v)).toBe("ok");
  });
});

describe("Sampel (rulebook 26)", () => {
  it("a sachet leaves stock with item and staff, once per key, and stands in the month's list", async () => {
    const held = async () => Number((await h.admin.query(`select quantity from batch_holdings where batch_id = $1 and depot_id = $2`, [loose.batch, APT])).rows[0].quantity);
    const before = await held();
    const s = { batchId: loose.batch, depotId: APT, quantity: "2", usedBy: BC.staffId, note: "Tester meja depan" };
    for (const p of [OWN, MGR, FO, DOC, BC, AU, FIN]) expect(await code(as(p, (db) => takeSample(db, key(), s))), p.role).toBe("ERR_FORBIDDEN");
    for (const p of [PHB2, BPH]) expect(await code(as(p, (db) => takeSample(db, key(), s)))).toBe("ERR_NOT_FOUND");
    const k = key();
    const a1 = await as(PH, (db) => takeSample(db, k, s));
    expect(await as(PH, (db) => takeSample(db, k, s))).toEqual({ sampleId: a1.sampleId, replayed: true });
    expect(await held()).toBe(before - 2);
    expect(await code(as(PH, (db) => takeSample(db, key(), { ...s, usedBy: BPH.staffId })))).toBe("ERR_NOT_FOUND");
    expect(await code(as(PH, (db) => takeSample(db, key(), { ...s, quantity: "999" })))).toBe("ERR_STOCK_INSUFFICIENT");
    for (const p of [PH, MGR]) expect((await as(p, (db) => sampleList(db, null))).rows).toMatchObject([{ id: a1.sampleId, quantity: 2, batch_no: "TP-SUN-1", note: "Tester meja depan" }]);
    expect((await as(OWN, (db) => sampleList(db, A.b1))).options).toBeNull();
    expect((await as(OWN, (db) => sampleList(db, A.b2))).rows).toEqual([]);
    expect((await as(OWN, (db) => sampleList(db, A.b1, "2024-01-15"))).rows).toEqual([]);
    for (const p of [FO, BC, DOC, NUR]) expect(await code(as(p, (db) => sampleList(db, A.b1))), p.role).toBe("ERR_FORBIDDEN");
    for (const p of [PHB2, BPH]) expect(await code(as(p, (db) => sampleList(db, A.b1)))).toBe("ERR_NOT_FOUND");
    expect(await code(h.admin.query(`delete from stock_samples where id = $1`, [a1.sampleId]))).toBe("raw:42501");
  });

  it("refuses nothing, less than nothing, too much and too fine; two at once cannot take the same last units; a month ends at midnight of the branch", async () => {
    const s = { batchId: loose.batch, depotId: APT, quantity: "1", usedBy: PH.staffId };
    for (const quantity of ["0", "-1", "1001", "0.00001", "NaN"]) expect(await code(as(PH, (db) => takeSample(db, key(), { ...s, quantity }))), quantity).toBe("ERR_INVALID_INPUT");
    await as(PUR, (db) => receiveFromSupplier(db, key(), A.b1, { supplierId: SUP, itemId: loose.stock, batchNo: "TP-SUN-2", expiry: day(300), quantity: "5", unitCost: 1_000, reason: "penerimaan" }));
    const batch = (await h.admin.query(`select id from stock_batches where batch_no = 'TP-SUN-2' and tenant_id = $1`, [A.tenantId])).rows[0].id as string;
    const take1 = (quantity: string) => as(PH, (db) => takeSample(db, key(), { ...s, batchId: batch, depotId: G1, quantity }));
    const [last, first] = [await take1("1"), await take1("1")];
    expect((await Promise.all([code(take1("2")), code(take1("2"))])).sort()).toEqual(["ERR_STOCK_INSUFFICIENT", "ok"]);
    await take1("1");
    await h.admin.query(`alter table stock_samples disable trigger stock_samples_immutable`);
    for (const [id, at] of [[last.sampleId, "2026-10-31T16:59:59.999Z"], [first.sampleId, "2026-10-31T17:00:00Z"]]) await h.admin.query(`update stock_samples set recorded_at = $2 where id = $1`, [id, at]);
    await h.admin.query(`alter table stock_samples enable always trigger stock_samples_immutable`);
    const month = async (m: string) => (await as(PH, (db) => sampleList(db, null, m))).rows.map((r) => r.id);
    expect([await month("2026-10-15"), await month("2026-11-30")]).toEqual([[last.sampleId], [first.sampleId]]);
  });

  it("a medicine is never a sample: prescribed once, registered as one, or on the special list; a registered cosmetic stays one after a prescription", async () => {
    const rx = await seen();
    await prescribe(rx.v, [[loose, "1"]]);
    expect(await waiting(rx.v, loose)).toHaveLength(1);
    await as(PH, (db) => addSpecialItem(db, key(), serum.item, "Uji daftar khusus"));
    for (const p of [cream, noPrice, serum]) expect(await why(as(PH, (db) => takeSample(db, key(), { batchId: p.batch, depotId: APT, quantity: "1", usedBy: PH.staffId })))).toBe("ERR_INVALID_INPUT:sample_not_allowed");
    const o = (await as(PH, (db) => sampleList(db, null))).options!;
    expect(new Set(o.batches.map((b) => b.batch_id))).toEqual(new Set([loose.batch]));
  });
});

describe("the books (rulebook 23, 26): one entry per hand-over, on the medicine's own bill line", () => {
  const drain = async () => {
    for (let i = 0; i < 30; i++) {
      const [r] = await runOutboxBatch(worker, [ledgerPostingConsumer], { worker: "p3", limit: 200, leaseSeconds: 5 });
      if (r.done + r.skipped + r.failed === 0) return;
      expect(r.failed).toBe(0);
    }
  };
  const journal = async (kind: string, id: string) => (await h.admin.query(`select a.key k, sum(l.debit)::int d, sum(l.credit)::int c from journal_entries e join journal_lines l on l.entry_id = e.id
      join ledger_accounts a on a.id = l.account_id where e.source_kind = $1 and e.source_id = $2 group by a.key order by a.key`, [kind, id])).rows.map((x) => [x.k, x.d, x.c]);

  it("a paid medicine: revenue and cost once; billed after a safety release: the same, on the day it was handed over; free for a complaint: cost only", async () => {
    const paid = await seen();
    await prescribe(paid.v, [[cream, "2"]]);
    const [c] = await waiting(paid.v, cream);
    await pay((await bill(paid.pid, paid.v, [{ itemId: cream.item, quantity: 2, dispensingId: c }])).invoice_id, 190_000);
    await ready(c); await give(c);

    const urgent = await seen();
    await prescribe(urgent.v, [[cream, "1"]]);
    const [u] = await waiting(urgent.v, cream);
    await as(PH, (db) => releaseMedicine(db, key(), u, { kind: "safety", reason: "Reaksi alergi" }));
    await ready(u); await give(u);
    await drain();
    expect(await journal("dispensing", u)).toEqual([]); // no bill yet: nothing is posted, not half of it
    await bill(urgent.pid, urgent.v, [{ itemId: cream.item, quantity: 1, dispensingId: u }]);

    const free = await seen();
    await prescribe(free.v, [[cream, "1"]]);
    const [f] = await waiting(free.v, cream);
    const own = await as(DOC, (db) => flagComplaint(db, key(), { patientId: free.pid, kind: "klinis", source: "staff_flag", summary: "Kemerahan", triage: "kuning" }));
    await as(PH, (db) => releaseMedicine(db, key(), f, { kind: "complaint", complaintId: own.taskId }));
    await ready(f); await give(f);

    const { sampleId } = await as(PH, (db) => takeSample(db, key(), { batchId: loose.batch, depotId: APT, quantity: "1", usedBy: PH.staffId }));
    await drain();
    const net = async (d: string) => Number((await h.admin.query(`select line_total - vat_amount n from invoice_lines where dispensing_id = $1`, [d])).rows[0].n);
    for (const [d, units] of [[c, 2], [u, 1]] as const) {
      const j = await journal("dispensing", d);
      expect(j.filter(([k]) => k !== "vat_payable" && k !== "liability_paid_not_delivered")).toEqual([["cogs", units * 10_000, 0], ["inventory", 0, units * 10_000], ["revenue_product", 0, await net(d)]]);
      expect(j.reduce((s, [, x, y]) => s + (x as number) - (y as number), 0)).toBe(0);
    }
    expect(await journal("dispensing", f)).toEqual([["inventory", 0, 10_000], ["materials_cost", 10_000, 0]]);
    expect(await journal("stock_sample", sampleId)).toHaveLength(2);
    const n = async () => Number((await h.admin.query(`select count(*) c from journal_entries where tenant_id = $1`, [A.tenantId])).rows[0].c);
    const before = await n();
    for (const e of (await h.admin.query(`select id from domain_events where tenant_id = $1 and type in ('MedicationDispensed','ProductHandedOver','StockSampled','InvoiceIssued')`, [A.tenantId])).rows)
      expect(await as(OWN, (db) => postEvent(db, { id: e.id }))).toBeNull();
    expect(await n()).toBe(before);
  });
});

describe("a prescription medicine billed by hand, without its name (0642)", () => {
  const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });
  // K2 and the revenue of the journal of one hand-over
  const books = async (d: string) => {
    for (let i = 0; i < 20; i++) {
      const [x] = await runOutboxBatch(worker, [ledgerPostingConsumer], { worker: "pb-hand", limit: 200, leaseSeconds: 5 });
      if (x.done + x.skipped + x.failed === 0) break;
    }
    const n = async (sql: string) => (await h.admin.query(sql, [A.tenantId, d])).rows.map((x) => x.n as number);
    return [await n(`select amount::int n from kpi_k2_facts($1) where source_id = $2`),
      await n(`select l.credit::int - l.debit::int n from journal_entries e join journal_lines l on l.entry_id = e.id join ledger_accounts a on a.id = l.account_id where e.tenant_id = $1 and e.source_id = $2 and a.key = 'revenue_product'`)];
  };
  const hand = (quantity = 1): KasirLine => ({ itemId: cream.item, quantity });
  const named = async (invoiceId: string) => (await h.admin.query(`select dispensing_id d, selection_item_id s from invoice_lines where invoice_id = $1`, [invoiceId])).rows;

  it("one waiting: the line takes its name; paid and given, or given first for safety, the sale stands in both books; the same key answers the same", async () => {
    for (const first of [false, true]) {
      const { pid, v } = await seen();
      await prescribe(v, [[cream, "1"]]);
      const [c] = await waiting(v, cream);
      if (first) { await as(DOC, (db) => releaseMedicine(db, key(), c, { kind: "safety", reason: "Reaksi alergi" })); await ready(c); await give(c); }
      const [id, k] = [await draft(pid, v), key()];
      const b = await as(FO, (db) => issueKasirInvoice(db, k, id, [hand()]));
      expect(await as(FO, (db) => issueKasirInvoice(db, k, id, [hand()]))).toEqual({ ...b, replayed: true });
      expect(await named(id)).toEqual([{ d: c, s: null }]);
      await pay(id, 95_000);
      if (!first) { await ready(c); await give(c); }
      expect(await books(c), String(first)).toEqual([[95_000], [95_000]]);
    }
  });

  it("not clear which one, or not the prescribed quantity: refused, nothing is billed; named, it is", async () => {
    const twice = await seen();
    await prescribe(twice.v, [[cream, "1"], [cream, "1"]]);
    expect(await why(bill(twice.pid, twice.v, [hand()]))).toBe("ERR_VERSION_CONFLICT:medicine_unclear");
    expect(await why(bill(twice.pid, twice.v, [hand(2)]))).toBe("ERR_VERSION_CONFLICT:medicine_unclear");
    const [c, d] = await waiting(twice.v, cream);
    // the other one is named on the same bill: one is left, so it is clear again
    const b = await bill(twice.pid, twice.v, [{ ...hand(), dispensingId: c }, hand()]);
    expect((await named(b.invoice_id)).map((x) => x.d).sort()).toEqual([c, d].sort());

    const chosen = await seen();
    await prescribe(chosen.v, [[cream, "1"]]);
    await choose(chosen.v, [take(cream, "1")]);
    expect(await why(bill(chosen.pid, chosen.v, [hand()]))).toBe("ERR_VERSION_CONFLICT:medicine_unclear");

    const more = await seen();
    await prescribe(more.v, [[cream, "2"]]);
    expect(await why(bill(more.pid, more.v, [hand(1)]))).toBe("ERR_INVALID_INPUT:product_item_or_quantity");
    expect((await h.admin.query(`select 1 from invoices where visit_id = any($1) and state = 'issued'`, [[chosen.v, more.v]])).rowCount).toBe(0);
  });

  it("no prescription of it on the visit: sold as before, before the choice and after it, also beside another medicine", async () => {
    const early = await seen();
    expect(await named((await bill(early.pid, early.v, [hand()])).invoice_id)).toEqual([{ d: null, s: null }]);
    const late = await seen();
    await prescribe(late.v, [[tablet, "1"]]);
    await choose(late.v, [take(loose, "1")]);
    const b = await bill(late.pid, late.v, [hand()]);
    expect(await named(b.invoice_id)).toEqual([{ d: null, s: null }]);
    expect((await h.admin.query(`select d.visit_id, d.quantity::int q from dispensings d join invoice_lines l on l.id = d.invoice_line_id where l.invoice_id = $1`, [b.invoice_id])).rows).toEqual([{ visit_id: null, q: 1 }]);
  });

  it("billed before the prescription: finance finds it in Produk Belum Ditagih and names the line; sale and cost follow once", async () => {
    const { pid, v } = await seen();
    const b = await bill(pid, v, [hand()]);
    await pay(b.invoice_id, 95_000);
    await prescribe(v, [[cream, "1"]]);
    const [c] = await waiting(v, cream);
    await ready(c); await give(c);
    expect(await books(c)).toEqual([[95_000], []]);
    const page = () => as(FIN, (db) => handoverList(db, { from: today(), to: today() }));
    const line = await lineOf(b.invoice_id, cream.item);
    expect((await page()).open.find((x) => x.dispensing_id === c)).toMatchObject({ name: "Krim Resep", cost: 10_000, lines: [{ line_id: line }] });
    const counted = (await as(FIN, (db) => readRecon(db, { from: today(), to: today() }))).exceptions.reduce((x, e) => x + e.unlinked + e.fractional, 0);
    expect(counted, "Rekonsiliasi counts what the list holds").toBe((await page()).open.length);
    const inventory = async () => (await h.admin.query(`select journal::int j, detail::int d from ledger_opening_differences($1) where account = 'inventory'`, [A.tenantId])).rows;
    const before = await inventory();
    await as(FIN, (db) => settleHandover(db, key(), { dispensingId: c, cause: "billed_unlinked", note: "Diperiksa dari nota kasir", lineId: line }));
    expect(await books(c)).toEqual([[95_000], [95_000]]);
    expect((await inventory()).map((x) => x.d - x.j)).toEqual(before.map((x) => x.d - x.j));
    expect((await h.admin.query(`select sum(l.debit - l.credit)::int n from journal_entries e join journal_lines l on l.entry_id = e.id join ledger_accounts a on a.id = l.account_id where e.tenant_id = $1 and e.source_id = $2 and a.key = 'cogs'`, [A.tenantId, c])).rows).toEqual([{ n: 10_000 }]);
    expect((await page()).open.map((x) => x.dispensing_id)).not.toContain(c);
    expect(await why(as(FIN, (db) => settleHandover(db, key(), { dispensingId: c, cause: "billed_unlinked", note: "Diperiksa dari nota kasir", lineId: line })))).toBe("ERR_VERSION_CONFLICT:already_settled");
  });
});
