// P17 of RULES-BUILD (0253; rulebook STOCK-01 to 04, 06, 19 to 22): how long a prescription holds, its repeats and its parts, a batch that lasts, product groups
// and the clinic's own start date, compounded medicines. Wrong role, wrong branch, another clinic and a double click on every new command and reader.
// Synthetic data (MIG-2).
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { CommandError } from "../../src/lib/command";
import { setKekRingForTests } from "../../src/lib/keys/runtime";
import { ledgerPostingConsumer } from "../../src/modules/accounting/ledger/posting";
import { decideApproval } from "../../src/modules/approvals/approvals";
import { issueKasirInvoice, kasirCounterItems, kasirInvoice, openKasirInvoice, receivePayment, requestVoid, type KasirLine } from "../../src/modules/cashier/kasir/kasir";
import { requestRefund } from "../../src/modules/cashier/receivables/receivables";
import { publish } from "../../src/modules/catalog/catalog";
import { openExam } from "../../src/modules/clinical/exam/exam";
import type { StepUp } from "../../src/modules/clinical/records/records";
import { createDepot, transferBetweenDepots } from "../../src/modules/inventory/depots/depots";
import { getProfile, listProfiles, type ProfileInput, setPharmacyRules, setProfile } from "../../src/modules/inventory/groups";
import { mergePatients } from "../../src/modules/patients/merge/merge";
import { disposeBatch, saveItem } from "../../src/modules/inventory/stock";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { compound, compoundingOptions, type Ingredient } from "../../src/modules/pharmacy/compounding";
import { makeCopy, prescriptionCopy } from "../../src/modules/pharmacy/copy";
import { addPrescriptionItem, cancelDispensing, createPrescription, getDispensing, getPrescription, prepareDispensing, printLabel, signPrescription } from "../../src/modules/pharmacy/pharmacy";
import { handOver } from "../support/hand-over";
import { handOver as bareHandOver } from "../../src/modules/pharmacy/pharmacy";
import { declineProduct, releaseMedicine, releaseOptions } from "../../src/modules/pharmacy/product-bill";
import { originLabel } from "../../src/app/(app)/apotek/labels";
import { billPickups, cancelPickup, pickupGet, pickupList, requestPickup, setSupplyDays, sentBack, splitDispensing, waitingPickups } from "../../src/modules/pharmacy/pickups";
import { receiveFromSupplier, saveSupplier } from "../../src/modules/purchasing/suppliers/suppliers";
import { closeVisit } from "../../src/modules/visits/visits";
import { runOutboxBatch } from "../../src/workers/outbox";
import { createHarness, type Harness, testPool } from "../rls/harness";
import { stepUpForTests } from "../support/step-up";

process.env.DEPLOY_ENV = "local";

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
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Golongan Produk', 'emkm')`, [tenantId]);
  const br = async (c: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $2, 'Asia/Jakarta') returning id`, [tenantId, c])).rows[0].id as string;
  return { tenantId, b1: await br("PK1"), b2: await br("PK2") };
}
async function person(t: T, role: Role, ...branches: string[]): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('X', $1, true) returning id`, [`golongan${++n}@klinik-sintetis.test`])).rows[0].id as string;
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
const jkt = (n: number) => new Date(Date.now() + n * 86_400_000 + 7 * 3_600_000).toISOString().slice(0, 10);
const today = () => jkt(0);
const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

let A: T; let B: T;
let OWN: P; let FH: P; let DOC: P; let NUR: P; let FO: P; let FOB2: P; let MGR: P; let FIN: P; let AU: P; let PH: P; let PHB2: P; let BFO: P; let BPH: P;
type Prod = { item: string; version: string; stock: string; batch: string };
let serum: Prod; let cream: Prod; let tablet: Prod; let loose: Prod; let noPrice: Prod; let mix: Prod; let ampoule: Prod; let later: Prod;
let G1: string; let APT: string; let PUR: P; let SUP: string; let worker: pg.Pool;
let prod: (code: string, name: string, price: number, reg?: string, empty?: boolean) => Promise<Prod>;

async function visitOf(name = "Pasien Produk") {
  const pid = await patient(A, A.b1, name);
  const v = (await h.admin.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`,
    [A.tenantId, A.b1, pid, FO.staffId])).rows[0].id as string;
  await as(DOC, (db) => openExam(db, key(), v)); // only the examining doctor prescribes
  return { pid, v };
}
type Rx = { p: Prod; q: string; repeats?: number; days?: number; external?: boolean };
async function draftRx(v: string, xs: Rx[], acute = false) {
  const { prescriptionId } = await as(DOC, (db) => createPrescription(db, key(), v, { isAcute: acute }));
  const items: string[] = [];
  for (const x of xs)
    items.push((await as(DOC, (db) => addPrescriptionItem(db, key(), prescriptionId, { catalogVersionId: x.p.version, quantity: x.q, signa: "Oles tipis malam, kondisi rahasia", repeats: x.repeats, supplyDays: x.days, externalUse: x.external ?? false }))).itemId);
  return { rx: prescriptionId, items };
}
const sign = (rx: string) => as(DOC, (db) => signPrescription(db, key(), rx, STEP));
async function prescribe(v: string, xs: Rx[], acute = false) {
  const r = await draftRx(v, xs, acute);
  await sign(r.rx);
  return r;
}
const waiting = async (v: string, p: Prod) => (await h.admin.query(`select id from dispensings where visit_id = $1 and stock_item_id = $2 order by queued_at, id`, [v, p.stock])).rows.map((r) => r.id as string);
const draft = async (pid: string, v: string) => (await as(FO, (db) => openKasirInvoice(db, key(), { patientId: pid, visitId: v }))).invoiceId;
async function bill(pid: string, v: string, ls: KasirLine[]) {
  const id = await draft(pid, v);
  return as(FO, (db) => issueKasirInvoice(db, key(), id, ls));
}
const pay = (invoiceId: string, amount: number) => as(FO, (db) => receivePayment(db, key(), invoiceId, [{ method: "cash", amount, cashTendered: amount }]));
const ready = (id: string) => as(PH, (db) => prepareDispensing(db, key(), id));
const give = (id: string) => as(PH, (db) => handOver(db, key(), id, { checks: ALL }));
const row = (id: string) => as(PH, (db) => getDispensing(db, id));
const blocker = async (id: string) => (await row(id)).blocker;
const state = async (id: string) => (await h.admin.query(`select state, quantity::float q, supply_days d, part, cancel_reason from dispensings where id = $1`, [id])).rows[0];
const NO = { allergy: false, pregnancy: false, side_effects: false };
const come = (item: string, quantity: number, earlyReason?: string, changed = NO) => as(PH, (db) => requestPickup(db, key(), item, { quantity, changed, earlyReason }));
/** Pays the visit's own medicine and hands it over whole. */
async function first(pid: string, v: string, p: Prod, price: number, units: number) {
  const [d] = await waiting(v, p);
  const b = await bill(pid, v, [{ itemId: p.item, quantity: units, dispensingId: d }]);
  await pay(b.invoice_id, price * units);
  await ready(d); await give(d);
  return d;
}
/** The rest or a repeat: asked, billed, paid; the hand-over still waits. */
async function again(item: string, quantity: number, total: number, reason?: string) {
  const { id } = await come(item, quantity, reason);
  const b = await as(FO, (db) => billPickups(db, key(), [id]));
  expect(b.total).toBe(total);
  await pay(b.invoice_id, total);
  const d = (await h.admin.query(`select d.id from dispensings d join prescription_pickups k on k.invoice_line_id = d.invoice_line_id where k.id = $1`, [id])).rows[0].id as string;
  return { pickup: id, d, invoice: b.invoice_id };
}
/** Moves a hand-over into the past (the guard forbids it to everyone else). */
async function handedDaysAgo(d: string, days: number) {
  await h.admin.query(`alter table dispensings disable trigger dispensings_guard`);
  await h.admin.query(`update dispensings set handed_at = handed_at - make_interval(days => $2), prepared_at = prepared_at - make_interval(days => $2), queued_at = queued_at - make_interval(days => $2) where id = $1`, [d, days]);
  await h.admin.query(`alter table dispensings enable always trigger dispensings_guard`);
}
const validDays = async (rx: string) => Math.round(Number((await h.admin.query(`select extract(epoch from valid_until - signed_at) / 86400 d from prescriptions where id = $1`, [rx])).rows[0].d));
const mark = (p: { stock: string }, i: ProfileInput, who = PH) => as(who, (db) => setProfile(db, key(), p.stock, i));
async function sell(p: Prod, quantity: number, pid?: string) {
  const { invoiceId } = await as(FO, (db) => openKasirInvoice(db, key(), { patientId: pid ?? null, counter: true }));
  return as(FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: p.item, quantity }]));
}
const ofBill = async (invoice: string) => (await h.admin.query(`select d.id from dispensings d join invoice_lines l on l.id = d.invoice_line_id where l.invoice_id = $1 order by d.part`, [invoice])).rows.map((r) => r.id as string);
/** A second batch of a product in the pharmacy, ending in `days`. */
async function batchOf(p: { stock: string }, no: string, days: number, quantity = "20") {
  const got = await as(PUR, (db) => receiveFromSupplier(db, key(), A.b1, { supplierId: SUP, itemId: p.stock, batchNo: no, expiry: day(days), quantity, unitCost: 10_000, reason: "penerimaan" }));
  const id = (await h.admin.query(`select batch_id from supplier_receipts where id = $1`, [got.receiptId])).rows[0].batch_id as string;
  await as(PH, (db) => transferBetweenDepots(db, key(), { fromDepotId: G1, toDepotId: APT, lines: [{ batchId: id, quantity }] }));
  return id;
}
const drain = async () => {
  for (let i = 0; i < 30; i++) {
    const [r] = await runOutboxBatch(worker, [ledgerPostingConsumer], { worker: "p17", limit: 200, leaseSeconds: 5 });
    if (r.done + r.skipped + r.failed === 0) return;
    expect(r.failed).toBe(0);
  }
};
const journal = async (kind: string, id: string) => (await h.admin.query(`select a.key k, sum(l.debit)::int d, sum(l.credit)::int c from journal_entries e join journal_lines l on l.entry_id = e.id
    join ledger_accounts a on a.id = l.account_id where e.source_kind = $1 and e.source_id = $2 group by a.key order by a.key`, [kind, id])).rows.map((x) => [x.k, x.d, x.c]);

beforeAll(async () => {
  setKekRingForTests({ current: 1, keys: new Map([[1, Buffer.alloc(32, 7)]]) });
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 6 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  A = await tenant(); B = await tenant();
  OWN = await person(A, "owner"); FH = await person(A, "facility_head"); DOC = await person(A, "doctor"); NUR = await person(A, "nurse");
  FO = await person(A, "fo_cashier"); FOB2 = await person(A, "fo_cashier", A.b2); MGR = await person(A, "manager"); FIN = await person(A, "finance"); AU = await person(A, "auditor");
  PH = await person(A, "pharmacist"); PHB2 = await person(A, "pharmacist", A.b2); BFO = await person(B, "fo_cashier"); BPH = await person(B, "pharmacist");
  await credential(A, DOC, A.b1, FH, OWN);
  // P3 (0328): from the start date only a pharmacist with a SIPA of the branch hands over medicine
  const sipa = (await h.admin.query(`insert into staff_credentials (tenant_id, staff_id, kind, number, issuer, profession, branch_id, valid_from, expires_on, recorded_by)
    values ($1, $2, 'sipa', 'NO-SIPA', 'Dinas Kesehatan', 'apoteker', $3, '2024-01-01', '2099-12-31', $4) returning id`, [A.tenantId, PH.staffId, A.b1, OWN.staffId])).rows[0].id as string;
  await h.admin.query(`update staff_credentials set state = 'verified', decided_by = $2, decided_at = now() where id = $1`, [sipa, FH.staffId]);
  G1 = (await h.admin.query(`select id from depots where branch_id = $1 and is_default`, [A.b1])).rows[0].id;
  APT = (await as(PH, (db) => createDepot(db, key(), { branchId: null, name: "Apotek Utama", kind: "apotek" }))).depotId;
  PUR = await person(A, "purchasing");
  SUP = (await as(PUR, (db) => saveSupplier(db, key(), null, { name: "PT Pemasok Produk" }))).supplierId;
  worker = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 2 });
  prod = async (c, name, price, reg, empty = false) => {
    const v = await as(OWN, (db) => publish(db, { kind: "product", code: c }, { name, tax_category: "taxable_goods", tax_basis: "Barang", normal_price: price } as never, "Produk"));
    const stock = (await as(PH, (db) => saveItem(db, key(), null, { catalogItemId: v.itemId, unit: "btl", storage: "ruang", highValue: false, active: true, registrationNo: reg ?? null }))).itemId;
    if (empty) return { item: v.itemId, version: v.versionId, stock, batch: "" };
    const got = await as(PUR, (db) => receiveFromSupplier(db, key(), A.b1, { supplierId: SUP, itemId: stock, batchNo: `${c}-1`, expiry: day(300), quantity: "100", unitCost: 10_000, reason: "penerimaan" }));
    const batch = (await h.admin.query(`select batch_id from supplier_receipts where id = $1`, [got.receiptId])).rows[0].batch_id as string;
    await as(PH, (db) => transferBetweenDepots(db, key(), { fromDepotId: G1, toDepotId: APT, lines: [{ batchId: batch, quantity: "90" }] }));
    return { item: v.itemId, version: v.versionId, stock, batch };
  };
  serum = await prod("TP-SRM", "Serum Produk", 180_000);
  cream = await prod("TP-CRM", "Krim Resep", 95_000);
  tablet = await prod("TP-TAB", "Tablet Resep", 40_000);
  loose = await prod("TP-SUN", "Sunscreen Sachet", 25_000, "NA18210100001");
  noPrice = await prod("TP-OBT", "Obat Terdaftar", 30_000); // its number comes later: 0328 sells no obat keras at the counter, whatever its group
  mix = await prod("TP-RCK", "Krim Racikan", 120_000, undefined, true);
  ampoule = await prod("TP-AMP", "Ampul Suntik", 60_000);
  later = await prod("TP-LTR", "Krim Belakangan Racikan", 50_000, undefined, true);
}, 300_000);
afterAll(async () => {
  setKekRingForTests(undefined);
  await worker?.end();
  await app?.end();
  await owner?.end();
  await h?.close();
});

describe("how long a prescription holds (STOCK-01)", () => {
  it("the normal period, or all the days the doctor allowed when that is longer, never over 90; shown on the draft and fixed at signing", async () => {
    const { v } = await visitOf();
    const a = await draftRx(v, [{ p: cream, q: "1", repeats: 1, days: 7 }]);
    expect((await as(DOC, (db) => getPrescription(db, a.rx))).valid_days).toBe(30);
    await sign(a.rx);
    expect(await validDays(a.rx)).toBe(30); // 7 days, one repeat: 30, not 14
    const b = await prescribe(v, [{ p: tablet, q: "30", repeats: 2, days: 30 }]);
    expect(await validDays(b.rx)).toBe(90);
    const c = await draftRx(v, [{ p: cream, q: "1", repeats: 1, days: 10 }], true);
    expect((await as(DOC, (db) => getPrescription(db, c.rx))).valid_days).toBe(20); // acute: 7 days, but the repeat needs 20
    const old = await prescribe(v, [{ p: tablet, q: "10", days: 60 }]);
    expect(await validDays(old.rx)).toBe(30); // no repeat: the days do not lengthen it
    expect((await as(DOC, (db) => getPrescription(db, b.rx))).items[0]).toMatchObject({ repeats: 2, supply_days: 30, handed: 0, dispensing: { state: "queued" } });
  });
  it("a repeat needs its days, whole units and a last round that still starts in time; the line is fixed once written", async () => {
    const { v } = await visitOf();
    expect(await why(draftRx(v, [{ p: cream, q: "1", repeats: 1 }]))).toBe("ERR_INVALID_INPUT:repeats_need_days");
    expect(await why(draftRx(v, [{ p: cream, q: "1", repeats: 3, days: 30 }]))).toBe("ERR_INVALID_INPUT:repeats_too_long");
    expect(await why(draftRx(v, [{ p: cream, q: "1.5", repeats: 1, days: 30 }]))).toBe("ERR_INVALID_INPUT:repeats_whole_units");
    const r = await prescribe(v, [{ p: cream, q: "1" }]);
    expect((await h.admin.query(`select repeats from prescription_items where id = $1`, [r.items[0]])).rows[0].repeats).toBe(0);
    expect(await code(h.admin.query(`update prescription_items set repeats = 5, supply_days = 5 where id = $1`, [r.items[0]]))).toBe("raw:42501");
  });
});

describe("repeats (STOCK-02, STOCK-03)", () => {
  it("each repeat is asked, billed and handed over on its own; the third is refused when two are allowed", async () => {
    const { pid, v } = await visitOf("Pasien Ulang");
    const { rx, items: [item] } = await prescribe(v, [{ p: tablet, q: "10", repeats: 2, days: 10 }]);
    expect(await why(come(item, 10))).toBe("ERR_VERSION_CONFLICT:still_waiting");
    const d0 = await first(pid, v, tablet, 40_000, 10);
    expect(await state(d0)).toMatchObject({ state: "handed", d: 10, part: 1 });
    await as(FO, (db) => closeVisit(db, key(), v));
    // 10 days at 75%: normal from the 8th day; today is early
    const early = await as(PH, (db) => pickupGet(db, item));
    expect(early).toMatchObject({ kind: "repeat", left: 10, handed: 10, early: true, normal_from: jkt(8), blocker: null });
    expect(await why(come(item, 10))).toBe("ERR_INVALID_INPUT:early_reason");
    const one = await again(item, 10, 400_000, "Pasien akan bepergian");
    expect((await h.admin.query(`select early_from::text f, early_reason r, state from prescription_pickups where id = $1`, [one.pickup])).rows[0]).toEqual({ f: jkt(8), r: "Pasien akan bepergian", state: "billed" });
    const r1 = await row(one.d);
    expect(r1).toMatchObject({ source: "prescription", supply_days: 10, blocker: null, patient: { name: "Pasien Ulang" }, prescription: { id: rx, repeats: 2, handed: 10 } });
    expect(originLabel(r1)).toBe("Ulangan resep");
    expect(r1.checks_needed).toHaveLength(7);
    await ready(one.d); await give(one.d);
    for (const d of [d0, one.d]) await handedDaysAgo(d, 8);
    expect(await as(PH, (db) => pickupGet(db, item))).toMatchObject({ kind: "repeat", early: false });
    const two = await again(item, 10, 400_000); // the 8th day: no reason asked
    await ready(two.d); await give(two.d);
    expect(await why(come(item, 10, "Masih perlu"))).toBe("ERR_VERSION_CONFLICT:all_taken");
    const { rows } = await as(PH, (db) => pickupList(db, "Pasien Ulang"));
    expect(rows).toEqual([]);
    // revenue once per hand-over, and no commission on a medicine
    await drain();
    for (const d of [d0, one.d, two.d]) expect((await journal("dispensing", d)).find(([k]) => k === "revenue_product")).toEqual(["revenue_product", 0, 400_000]);
    expect(Number((await h.admin.query(`select count(*) c from commission_contributions where tenant_id = $1`, [A.tenantId])).rows[0].c)).toBe(0);
  });
  it("without days there is no warning; a prescription without repeats has none", async () => {
    const { pid, v } = await visitOf();
    const { items: [item] } = await prescribe(v, [{ p: cream, q: "1" }]);
    await first(pid, v, cream, 95_000, 1);
    expect(await why(come(item, 1))).toBe("ERR_VERSION_CONFLICT:all_taken");
  });
  it("something changed since the last time: nothing is billed and the patient goes back to the doctor", async () => {
    const { pid, v } = await visitOf("Pasien Berubah");
    const { items: [item] } = await prescribe(v, [{ p: cream, q: "1", repeats: 1, days: 20 }]);
    await first(pid, v, cream, 95_000, 1);
    const notices = () => h.admin.query(`select recipient_role, recipient_staff_id, branch_id, subject_kind from notifications where tenant_id = $1 and type = 'pickup_doctor' and subject_id = $2`, [A.tenantId, v]).then((r) => r.rows);
    const said = (p: P) => as(p, (db) => sentBack(db, [item]));
    expect(await said(DOC)).toEqual({});
    const twice = key();
    for (let i = 0; i < 2; i++) expect(await as(PH, (db) => requestPickup(db, twice, item, { quantity: 1, changed: { ...NO, pregnancy: true } }))).toMatchObject({ state: "doctor" });
    // 0354: the prescriber hears of it once, by the visit; what the patient said is read there, by who may read the prescription
    expect(await notices()).toEqual([{ recipient_role: null, recipient_staff_id: DOC.staffId, branch_id: A.b1, subject_kind: "visit" }]);
    expect((await said(DOC))[item].changed).toEqual({ ...NO, pregnancy: true });
    for (const p of [FO, PHB2, PUR, BPH]) expect(await said(p), p.role).toEqual({});
    expect(await why(come(item, 1, "Tetap mau"))).toBe("ERR_VERSION_CONFLICT:ask_doctor");
    expect((await as(FO, (db) => waitingPickups(db, null))).some((w) => w.patient === "Pasien Berubah")).toBe(false);
  });
  it("the cashier sees name, medicine, quantity and price only; a request can be taken back; an expired prescription is not billed", async () => {
    const { pid, v } = await visitOf("Pasien Batal");
    const { rx, items: [item] } = await prescribe(v, [{ p: cream, q: "1", repeats: 1, days: 1 }]);
    const d0 = await first(pid, v, cream, 95_000, 1);
    await handedDaysAgo(d0, 2);
    const a = await come(item, 1);
    const seen = (await as(FO, (db) => waitingPickups(db, null))).find((w) => w.id === a.id)!;
    expect(seen).toMatchObject({ patient: "Pasien Batal", name: "Krim Resep", quantity: 1, price: 95_000, kind: "repeat" });
    expect(JSON.stringify(seen)).not.toMatch(/rahasia|signa|allergy/);
    await as(FO, (db) => cancelPickup(db, key(), a.id, "Pasien tidak jadi"));
    expect(await why(as(FO, (db) => billPickups(db, key(), [a.id])))).toBe("ERR_VERSION_CONFLICT:pickup_closed");
    const b = await come(item, 1);
    await h.admin.query(`alter table prescriptions disable trigger prescriptions_guard`);
    await h.admin.query(`update prescriptions set signed_at = signed_at - interval '40 days', valid_until = clock_timestamp() - interval '1 minute' where id = $1`, [rx]);
    await h.admin.query(`alter table prescriptions enable always trigger prescriptions_guard`);
    expect(await why(as(FO, (db) => billPickups(db, key(), [b.id])))).toBe("ERR_VERSION_CONFLICT:prescription_expired");
  });
});

describe("a part at a time (STOCK-04)", () => {
  it("not billed yet: only the part is billed; the rest stays open on the prescription and is billed when it is taken", async () => {
    const { pid, v } = await visitOf("Pasien Sebagian");
    const { items: [item] } = await prescribe(v, [{ p: tablet, q: "10", days: 10 }]);
    const [d] = await waiting(v, tablet);
    await as(PH, (db) => splitDispensing(db, key(), d, 4));
    expect(await state(d)).toMatchObject({ q: 4, d: 4 });
    expect(await why(bill(pid, v, [{ itemId: tablet.item, quantity: 10, dispensingId: d }]))).toBe("ERR_INVALID_INPUT:product_item_or_quantity");
    await first(pid, v, tablet, 40_000, 4);
    await as(FO, (db) => closeVisit(db, key(), v));
    expect(await as(PH, (db) => pickupGet(db, item))).toMatchObject({ kind: "rest", left: 6, parts: 1, handed: 4, early: false });
    expect(await why(come(item, 7))).toBe("ERR_INVALID_INPUT:pickup_quantity");
    const rest = await again(item, 6, 240_000);
    expect(await state(rest.d)).toMatchObject({ q: 6, d: 6, part: 1 });
    expect(originLabel(await row(rest.d))).toBe("Sisa resep"); // Siapkan does not call the rest a repeat
    await ready(rest.d); await give(rest.d);
    expect(await why(come(item, 1))).toBe("ERR_VERSION_CONFLICT:all_taken");
  });
  it("already paid: the rest waits on the same bill line, money and revenue stay whole, and the visit can be closed", async () => {
    const { pid, v } = await visitOf("Pasien Lunas");
    const { items: [item] } = await prescribe(v, [{ p: tablet, q: "10", days: 10 }]);
    const [d] = await waiting(v, tablet);
    const b = await bill(pid, v, [{ itemId: tablet.item, quantity: 10, dispensingId: d }]);
    expect(await why(as(PH, (db) => splitDispensing(db, key(), d, 3)))).toBe("ERR_VERSION_CONFLICT:payment_unpaid");
    await pay(b.invoice_id, 400_000);
    const k = key();
    const s1 = await as(PH, (db) => splitDispensing(db, k, d, 3));
    expect(await as(PH, (db) => splitDispensing(db, k, d, 3))).toEqual({ splitId: s1.splitId, replayed: true });
    expect(await state(d)).toMatchObject({ q: 3, d: 3 });
    const [rest] = await ofBill(b.invoice_id);
    expect(await state(rest)).toMatchObject({ state: "queued", q: 7, d: 7, part: 2 });
    await ready(d); await give(d);
    await as(FO, (db) => closeVisit(db, key(), v));
    expect(await blocker(rest)).toBeNull();
    expect(await why(come(item, 1))).toBe("ERR_VERSION_CONFLICT:still_waiting");
    expect((await as(FO, (db) => kasirInvoice(db, b.invoice_id))).lines[0]).toMatchObject({ dispensing: { id: rest, state: "queued" } });
    // four hand-overs at most: 3 + 2 + 1, then all that is left
    await as(PH, (db) => splitDispensing(db, key(), rest, 2));
    await ready(rest); await give(rest);
    const third = (await ofBill(b.invoice_id))[1];
    await as(PH, (db) => splitDispensing(db, key(), third, 1));
    await ready(third); await give(third);
    const last = (await ofBill(b.invoice_id))[2];
    expect(await state(last)).toMatchObject({ q: 4, part: 4 });
    expect(await why(as(PH, (db) => splitDispensing(db, key(), last, 1)))).toBe("ERR_VERSION_CONFLICT:last_part");
    await ready(last); await give(last);
    await drain();
    const net = Number((await h.admin.query(`select line_total - vat_amount n from invoice_lines where invoice_id = $1`, [b.invoice_id])).rows[0].n);
    let revenue = 0; let cost = 0;
    for (const x of [d, rest, third, last]) for (const [a, dr, cr] of await journal("dispensing", x)) { if (a === "revenue_product") revenue += Number(cr); if (a === "cogs") cost += Number(dr); }
    expect([revenue, cost]).toEqual([net, 100_000]);
    // the dashboards read the same four hand-overs
    await h.admin.query(`begin`);
    await h.admin.query(`select set_config('app.tenant_id', $1, true)`, [A.tenantId]);
    const k2 = (await h.admin.query(`select source_id, -amount::int a from subledger_performance($1) where source_kind = 'dispensing' and source_id = any($2::uuid[])`, [A.tenantId, [d, rest, third, last]])).rows;
    await h.admin.query(`rollback`);
    expect([k2.length, k2.reduce((s, r) => s + r.a, 0)]).toEqual([4, net]);
  });
  it("whole units only, never zero or everything, and only of what still waits", async () => {
    const { v } = await visitOf();
    await prescribe(v, [{ p: tablet, q: "5" }]);
    const [d] = await waiting(v, tablet);
    for (const q of [0, 5, 6, 1.5]) expect(await why(as(PH, (db) => splitDispensing(db, key(), d, q)))).toBe("ERR_INVALID_INPUT:split_quantity");
    await as(PH, (db) => splitDispensing(db, key(), d, 2));
    expect((await state(d)).d).toBeNull(); // no days known, none invented
  });
  it("a sale without a prescription can be handed over in parts too", async () => {
    const b = await sell(serum, 3);
    await pay(b.invoice_id, 540_000);
    const [d] = await ofBill(b.invoice_id);
    await as(PH, (db) => splitDispensing(db, key(), d, 1));
    expect((await Promise.all((await ofBill(b.invoice_id)).map(state))).map((s) => [s.q, s.part])).toEqual([[1, 1], [2, 2]]);
  });
});

describe("the copy of a prescription (STOCK-04)", () => {
  it("a copy for the file closes nothing; a copy to buy elsewhere closes the rest, but not while something paid waits", async () => {
    const { pid, v } = await visitOf("Pasien Salinan");
    const { items: [item, other] } = await prescribe(v, [{ p: tablet, q: "10", repeats: 1, days: 10 }, { p: cream, q: "1" }]);
    const d = await first(pid, v, tablet, 40_000, 10);
    const [c] = await waiting(v, cream);
    await as(PH, (db) => makeCopy(db, key(), d, "arsip"));
    expect((await state(c)).state).toBe("queued");
    const b = await bill(pid, v, [{ itemId: cream.item, quantity: 1, dispensingId: c }]);
    expect(await why(as(PH, (db) => makeCopy(db, key(), d, "beli_lain")))).toBe("ERR_VERSION_CONFLICT:paid_waiting");
    await pay(b.invoice_id, 95_000);
    await ready(c); await give(c);
    const k = await come(item, 10, "Persiapan perjalanan");
    await as(PH, (db) => makeCopy(db, key(), d, "beli_lain"));
    expect((await h.admin.query(`select state from prescription_pickups where id = $1`, [k.id])).rows[0].state).toBe("cancelled");
    expect(await why(come(item, 10, "Lagi"))).toBe("ERR_VERSION_CONFLICT:copy_closed");
    const copy = await as(PH, (db) => prescriptionCopy(db, d));
    expect(copy.copies.map((x) => x.purpose)).toEqual(["beli_lain", "arsip"]);
    expect(copy.items.find((x) => x.id === item)).toMatchObject({ handed: true, handed_quantity: 10, repeats: 1 });
    expect(copy.items.find((x) => x.id === other)).toMatchObject({ handed_quantity: 1, repeats: 0 });
  });
  it("bought elsewhere before anything was billed: the waiting medicine is cancelled", async () => {
    const { v } = await visitOf();
    await prescribe(v, [{ p: cream, q: "1" }]);
    const [d] = await waiting(v, cream);
    await as(PH, (db) => makeCopy(db, key(), d, "beli_lain"));
    expect(await state(d)).toMatchObject({ state: "cancelled", cancel_reason: "Dibeli di tempat lain" });
  });
});

describe("a batch that lasts as long as the medicine (STOCK-06)", () => {
  it("the days choose the batch; a batch that ends sooner is refused even when the pharmacist picks it", async () => {
    const soon = await batchOf(serum, "TP-SRM-PENDEK", 20);
    const { pid, v } = await visitOf();
    await prescribe(v, [{ p: serum, q: "2" }]);
    const [d] = await waiting(v, serum);
    expect((await row(d)).suggestion!.map((b) => b.batch_id)).toEqual([soon]); // no days known: first expired first out
    await as(PH, (db) => setSupplyDays(db, key(), d, 30));
    expect((await row(d)).suggestion!.map((b) => b.batch_id)).toEqual([serum.batch]);
    await pay((await bill(pid, v, [{ itemId: serum.item, quantity: 2, dispensingId: d }])).invoice_id, 360_000);
    await ready(d);
    expect(await why(as(PH, (db) => handOver(db, key(), d, { checks: ALL, batches: [{ batchId: soon, quantity: "2" }] })))).toBe("ERR_STOCK_UNFIT:batch_too_short");
    await give(d);
    expect((await row(d)).batches.map((b) => b.batch_id)).toEqual([serum.batch]);
    const far = await visitOf();
    await prescribe(far.v, [{ p: serum, q: "1", days: 366 }]);
    const [x] = await waiting(far.v, serum);
    await pay((await bill(far.pid, far.v, [{ itemId: serum.item, quantity: 1, dispensingId: x }])).invoice_id, 180_000);
    expect(await blocker(x)).toBe("batch_too_short");
    expect(await why(ready(x))).toBe("ERR_STOCK_INSUFFICIENT:batch_too_short");
  });
});

describe("product groups (STOCK-19, STOCK-20, STOCK-22)", () => {
  it("the group must fit the number and the product; a cosmetic is never injected", async () => {
    expect(await as(PH, (db) => getProfile(db, loose.stock))).toMatchObject({ group: null, suggested: "cosmetic", incomplete: "group" });
    expect(await why(mark(loose, { group: "otc" }))).toBe("ERR_INVALID_INPUT:group_number_mismatch");
    expect(await why(mark(loose, { group: "cosmetic", injectable: true }))).toBe("ERR_INVALID_INPUT:cosmetic_injectable");
    expect(await why(mark(loose, { group: "cosmetic", noPackNumber: true }))).toBe("ERR_INVALID_INPUT:number_present");
    expect(await why(mark(serum, { group: "compounded" }))).toBe("ERR_VERSION_CONFLICT:compounded_has_stock");
    await mark(loose, { group: "cosmetic", maker: "PT Kosmetik Uji", form: "Krim", strength: "SPF 30", packContent: "50 ml" });
    expect(await as(AU, (db) => getProfile(db, loose.stock))).toMatchObject({ group: "cosmetic", incomplete: null, maker: "PT Kosmetik Uji", form: "Krim", strength: "SPF 30", pack_content: "50 ml" });
    expect(await code(h.admin.query(`update stock_item_profiles set product_group = 'otc'`))).toBe("raw:42501");
  });
  it("a cosmetic sold without a prescription asks four checks, everything else seven", async () => {
    const b = await sell(loose, 1);
    await pay(b.invoice_id, 25_000);
    const [d] = await ofBill(b.invoice_id);
    expect((await row(d)).checks_needed).toEqual(["identity", "allergy", "label", "counselling"]);
    await ready(d);
    expect(await why(give(d))).toBe("ERR_INVALID_INPUT:the seven checks");
    await as(PH, (db) => handOver(db, key(), d, { checks: { identity: true, allergy: true, label: true, counselling: true } }));
    expect((await state(d)).state).toBe("handed");
  });
  it("A4 F08 (0470): no group chosen yet, but a cosmetic number: four checks and no word about a prescription; a medicine number or none: all seven", async () => {
    const wash = await prod("TP-WSH", "Sabun Muka Uji", 40_000, "NA18261200123"), pill = await prod("TP-PIL", "Tablet Uji", 40_000, "DTL1234567890A1"), bare = await prod("TP-BAR", "Produk Tanpa Nomor", 40_000);
    for (const [x, n] of [[wash, 4], [pill, 7], [bare, 7]] as const) {
      const b = await sell(x, 1);
      await pay(b.invoice_id, 40_000);
      const [d] = await ofBill(b.invoice_id);
      expect((await row(d)).checks_needed).toHaveLength(n);
      if (x !== wash) continue;
      await ready(d);
      expect(await why(as(PH, (db) => handOver(db, key(), d, { checks: { identity: true, label: true, counselling: true } })))).toBe("ERR_INVALID_INPUT:the seven checks"); // the allergy is still asked
      await as(PH, (db) => handOver(db, key(), d, { checks: { identity: true, allergy: true, label: true, counselling: true } }));
      expect((await state(d)).state).toBe("handed");
    }
  });
  it("a prescription medicine is not sold at the counter; what was sold before the mark is still handed over", async () => {
    const before = await sell(noPrice, 1);
    await pay(before.invoice_id, 30_000);
    await mark(noPrice, { group: "prescription" });
    expect((await as(FO, (db) => kasirCounterItems(db, null))).some((i) => i.item_id === noPrice.item)).toBe(false);
    expect(await why(sell(noPrice, 1))).toBe("ERR_INVALID_INPUT:needs_prescription");
    const [d] = await ofBill(before.invoice_id);
    await ready(d); await give(d);
    await as(PH, (db) => saveItem(db, key(), noPrice.stock, { catalogItemId: noPrice.item, unit: "btl", storage: "ruang", highValue: false, active: true, registrationNo: "DKL1234567890A1" }));
    const { pid, v } = await visitOf();
    await prescribe(v, [{ p: noPrice, q: "1" }]);
    await first(pid, v, noPrice, 30_000, 1);
  });
  it("no number on the pack: held at once, and free again when the number is known", async () => {
    await mark(ampoule, { group: "device", injectable: true, noPackNumber: true });
    expect((await h.admin.query(`select stock_unfit_reason(b) r from stock_batches b where b.id = $1`, [ampoule.batch])).rows[0].r).toBe("quarantined");
    // STOCK-19: an injectable is thrown away only with a second approval, whatever it costs
    expect(await as(PH, (db) => disposeBatch(db, key(), { batchId: ampoule.batch, quantity: "1", witnessId: MGR.staffId, reason: "Tanpa nomor izin" }))).toMatchObject({ level: "second", state: "pending_approval" });
    await as(PH, (db) => saveItem(db, key(), ampoule.stock, { catalogItemId: ampoule.item, unit: "btl", storage: "ruang", highValue: false, active: true, registrationNo: "AKD20501900001" }));
    await mark(ampoule, { group: "device", injectable: true });
    expect((await h.admin.query(`select stock_unfit_reason(b) r from stock_batches b where b.id = $1`, [ampoule.batch])).rows[0].r).toBeNull();
  });
});

describe("compounded medicines (STOCK-21)", () => {
  const G = (q = "2"): Ingredient => ({ batchId: ampoule.batch, depotId: APT, quantity: q });
  const make = (d: string, useBy: string, ingredients: Ingredient[], who = PH, k = key()) => as(who, (db) => compound(db, k, d, { useBy, storage: "sejuk", form: "kering", ingredients }));
  let d: string;
  it("never bought, received or sold: only made for one paid prescription", async () => {
    await mark(mix, { group: "compounded" });
    expect(await why(as(PUR, (db) => receiveFromSupplier(db, key(), A.b1, { supplierId: SUP, itemId: mix.stock, batchNo: "RCK-1", expiry: day(60), quantity: "5", unitCost: 1, reason: "penerimaan" })))).toBe("ERR_INVALID_INPUT:compounded_only_here");
    expect(await why(sell(mix, 1))).toBe("ERR_INVALID_INPUT:needs_prescription");
    const { pid, v } = await visitOf("Pasien Racikan");
    await prescribe(v, [{ p: mix, q: "1", days: 14, external: true }]);
    [d] = await waiting(v, mix);
    expect(await why(make(d, day(30), [G()]))).toBe("ERR_VERSION_CONFLICT:not_billed");
    await pay((await bill(pid, v, [{ itemId: mix.item, quantity: 1, dispensingId: d }])).invoice_id, 120_000);
    expect(await blocker(d)).toBe("not_compounded");
    expect(await why(ready(d))).toBe("ERR_STOCK_INSUFFICIENT:not_compounded");
  });
  it("the record holds date, ingredients, quantity, use-by and maker; a double click makes one", async () => {
    const o = await as(PH, (db) => compoundingOptions(db, d));
    expect(o.wait_days).toBe(7);
    expect(o.batches.some((b) => b.batch_id === ampoule.batch)).toBe(true);
    expect(await why(make(d, day(5), [G()]))).toBe("ERR_INVALID_INPUT:use_by"); // shorter than the 14 days of use
    expect(await why(make(d, day(400), [G()]))).toBe("ERR_INVALID_INPUT:use_by_over_form");
    expect(await why(make(d, day(30), [G("500")]))).toMatch(/^ERR_STOCK_INSUFFICIENT/);
    const k = key(); const list = [G(), { name: "Aqua destilata", quantity: "10", unit: "ml" }];
    const a = await make(d, day(30), list, PH, k);
    expect(await make(d, day(30), list, PH, k)).toEqual({ ...a, replayed: true });
    expect(await why(make(d, day(30), [G()]))).toBe("ERR_VERSION_CONFLICT:already_made");
    const r = await row(d);
    expect(r).toMatchObject({ compounded: true, blocker: null, compounding: { use_by: day(30), storage: "sejuk", quantity: 1 } });
    expect(r.compounding!.ingredients.map((i) => [i.name, i.quantity, i.unit])).toEqual([["Ampul Suntik", 2, "btl"], ["Aqua destilata", 10, "ml"]]);
    expect(r.compounding!.batch_no).toMatch(/^RC\d{6}-[0-9A-F]{6}$/);
    await drain();
    expect(await journal("compounding", a.compoundingId)).toEqual([["inventory", 0, 20_000], ["materials_cost", 20_000, 0]]);
    expect(await why(as(PH, (db) => splitDispensing(db, key(), d, 1)))).toBe("ERR_INVALID_INPUT:split_quantity");
  });
  it("handed over with its label, within seven days", async () => {
    await ready(d);
    expect(await why(as(PH, (db) => bareHandOver(db, key(), d, { checks: ALL })))).toBe("ERR_VERSION_CONFLICT:label_not_printed");
    await as(PH, (db) => printLabel(db, key(), d));
    const shift = (n: number) => h.admin.query(`alter table medicine_compoundings disable trigger medicine_compoundings_immutable; update medicine_compoundings set at = at + interval '${n} days'; alter table medicine_compoundings enable always trigger medicine_compoundings_immutable`);
    await shift(-8);
    expect(await why(give(d))).toBe("ERR_VERSION_CONFLICT:compound_too_old");
    await shift(1);
    await give(d);
    expect((await row(d)).batches).toHaveLength(1);
    expect(Number((await h.admin.query(`select b.quantity q from stock_batches b join medicine_compoundings c on c.batch_id = b.id where c.dispensing_id = $1`, [d])).rows[0].q)).toBe(0);
  });
});

describe("the wrong role, another branch, another clinic", () => {
  it("every new command and reader refuses them", async () => {
    const { pid, v } = await visitOf("Pasien Gerbang");
    const { items: [item] } = await prescribe(v, [{ p: tablet, q: "10", repeats: 2, days: 5 }]);
    const [w] = await waiting(v, tablet);
    const cases: [string, P[], P[], (who: P) => Promise<unknown>][] = [
      ["split", [FO, DOC, NUR, MGR], [PHB2, BPH], (x) => as(x, (db) => splitDispensing(db, key(), w, 2))],
      ["days", [FO, DOC, OWN], [PHB2, BPH], (x) => as(x, (db) => setSupplyDays(db, key(), w, 9))],
      ["copy", [FO, DOC, AU], [PHB2, BPH], (x) => as(x, (db) => makeCopy(db, key(), w, "arsip"))],
      ["compound", [FO, DOC], [PHB2, BPH], (x) => as(x, (db) => compound(db, key(), w, { useBy: day(30), storage: "ruang", form: "kering", ingredients: [{ name: "Vaselin", quantity: "1", unit: "g" }] }))],
      ["options", [FO, DOC], [PHB2, BPH], (x) => as(x, (db) => compoundingOptions(db, w))],
      ["request", [FO, DOC, OWN], [PHB2, BPH], (x) => as(x, (db) => requestPickup(db, key(), item, { quantity: 10, changed: NO }))],
      ["get", [FO, DOC, AU], [PHB2, BPH], (x) => as(x, (db) => pickupGet(db, item))],
      ["profile set", [FO, PUR, OWN, MGR], [BPH], (x) => as(x, (db) => setProfile(db, key(), tablet.stock, { group: "otc" }))],
      ["profile get", [FO, DOC, NUR], [BPH], (x) => as(x, (db) => getProfile(db, tablet.stock))],
    ];
    for (const [name, roles, elsewhere, run] of cases) {
      for (const who of roles) expect(await code(run(who)), `${name} ${who.role}`).toBe("ERR_FORBIDDEN");
      for (const who of elsewhere) expect(await code(run(who)), `${name} elsewhere`).toBe("ERR_NOT_FOUND");
    }
    for (const who of [FO, DOC, OWN, AU]) expect(await code(as(who, (db) => pickupList(db)))).toBe("ERR_FORBIDDEN");
    for (const who of [FO, NUR, DOC]) expect(await code(as(who, (db) => listProfiles(db)))).toBe("ERR_FORBIDDEN");
    for (const who of [FO, PUR, MGR]) expect(await code(as(who, (db) => setPharmacyRules(db, key(), day(30))))).toBe("ERR_FORBIDDEN");
    for (const who of [PH, DOC, NUR]) expect(await code(as(who, (db) => waitingPickups(db, null)))).toBe("ERR_FORBIDDEN");
    expect(await code(as(AU, (db) => waitingPickups(db, A.b1)))).toBe("ERR_FORBIDDEN"); // the auditor reads the cashier masked
    const d0 = await first(pid, v, tablet, 40_000, 10);
    await handedDaysAgo(d0, 6);
    const k = key();
    const ask = () => as(PH, (db) => requestPickup(db, k, item, { quantity: 10, changed: NO }));
    const a = await ask();
    expect(await ask()).toEqual({ ...a, replayed: true });
    for (const who of [PH, DOC, AU]) expect(await code(as(who, (db) => billPickups(db, key(), [a.id])))).toBe("ERR_FORBIDDEN");
    for (const who of [FOB2, BFO]) expect(await code(as(who, (db) => billPickups(db, key(), [a.id])))).toBe("ERR_NOT_FOUND");
    for (const who of [FOB2, BFO, PHB2, BPH]) expect(await code(as(who, (db) => cancelPickup(db, key(), a.id, "Bukan milik kami")))).toBe("ERR_NOT_FOUND");
    for (const who of [DOC, AU, FIN]) expect(await code(as(who, (db) => cancelPickup(db, key(), a.id, "Bukan tugasnya")))).toBe("ERR_FORBIDDEN");
    for (const who of [FOB2, BFO]) expect((await as(who, (db) => waitingPickups(db, null))).length).toBe(0);
    for (const who of [PHB2, BPH]) expect((await as(who, (db) => pickupList(db))).total).toBe(0);
    expect((await as(BPH, (db) => listProfiles(db))).rows).toEqual([]);
    const kb = key();
    const b1 = await as(FO, (db) => billPickups(db, kb, [a.id]));
    expect(await as(FO, (db) => billPickups(db, kb, [a.id]))).toEqual({ ...b1, replayed: true });
    expect((await ofBill(b1.invoice_id)).length).toBe(1);
  });
  it("two pharmacists ask for the same repeat at once: one request; two cashiers bill it: one bill", async () => {
    const { pid, v } = await visitOf("Pasien Bersamaan");
    const { items: [item] } = await prescribe(v, [{ p: tablet, q: "2", repeats: 1, days: 1 }]);
    await handedDaysAgo(await first(pid, v, tablet, 40_000, 2), 3);
    const asked = await Promise.all([why(come(item, 2)), why(come(item, 2))]);
    expect(asked.sort()).toEqual(["ERR_VERSION_CONFLICT:still_waiting", "ok"]);
    const id = (await as(PH, (db) => pickupGet(db, item))).pickup!.id;
    const billed = await Promise.all([0, 1].map(() => why(as(FO, (db) => billPickups(db, key(), [id])))));
    expect(billed.sort()).toEqual(["ERR_VERSION_CONFLICT:pickup_closed", "ok"]);
  });
});

// ── Second pass (repairs of 0253) ─────────────────────────────────────────────────────────────────────────────────────
const performance = async (ids: string[]) => {
  await h.admin.query(`begin`);
  await h.admin.query(`select set_config('app.tenant_id', $1, true)`, [A.tenantId]);
  const r = (await h.admin.query(`select source_id, -amount::int a from subledger_performance($1) where source_kind = 'dispensing' and source_id = any($2::uuid[])`, [A.tenantId, ids])).rows;
  await h.admin.query(`rollback`);
  return r.map((x) => x.a as number);
};
const lineOf = async (invoice: string) => (await h.admin.query(`select id, line_total::int t from invoice_lines where invoice_id = $1`, [invoice])).rows[0] as { id: string; t: number };
const shiftMade = (d: string, days: number) => h.admin.query(`alter table medicine_compoundings disable trigger medicine_compoundings_immutable; update medicine_compoundings set at = at + interval '${days} days' where dispensing_id = '${d}'; alter table medicine_compoundings enable always trigger medicine_compoundings_immutable`);

describe("money of the parts", () => {
  it("a line that does not divide evenly: the parts add up to it, in the ledger and on the dashboards", async () => {
    const { invoiceId } = await as(OWN, (db) => openKasirInvoice(db, key(), { patientId: null, counter: true, branchId: A.b1 } as never));
    const b = await as(OWN, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: serum.item, quantity: 3, discount: 1_000, why: { reason: "lain", note: "Uji pembulatan" } } as never]));
    await pay(b.invoice_id, 539_000);
    const parts: string[] = [];
    let [d] = await ofBill(b.invoice_id);
    for (let i = 0; i < 3; i++) {
      if (i < 2) await as(PH, (db) => splitDispensing(db, key(), d, 1));
      await ready(d); await give(d);
      parts.push(d);
      d = (await ofBill(b.invoice_id)).find((x) => !parts.includes(x))!;
    }
    await drain();
    let revenue = 0;
    for (const x of parts) for (const [a, , cr] of await journal("dispensing", x)) if (a === "revenue_product") revenue += Number(cr);
    const seen = await performance(parts);
    expect([revenue, seen.length, seen.reduce((a, x) => a + x, 0)]).toEqual([539_000, 3, 539_000]);
  });
  it("the paid rest is given back: it no longer waits, and the prescription is open for it again", async () => {
    const { pid, v } = await visitOf("Pasien Refund Sisa");
    const { items: [item] } = await prescribe(v, [{ p: tablet, q: "10", days: 10 }]);
    const [d] = await waiting(v, tablet);
    const b = await bill(pid, v, [{ itemId: tablet.item, quantity: 10, dispensingId: d }]);
    await pay(b.invoice_id, 400_000);
    await as(PH, (db) => splitDispensing(db, key(), d, 4));
    await ready(d); await give(d);
    const [rest] = await ofBill(b.invoice_id);
    const l = await lineOf(b.invoice_id);
    await as(FO, (db) => requestRefund(db, key(), l.id, { amount: 80_000, reason: "Dua tidak jadi" }));
    expect(await state(rest)).toMatchObject({ state: "queued", q: 4 });
    await as(FO, (db) => requestRefund(db, key(), l.id, { amount: 160_000, reason: "Sisanya tidak jadi" }));
    expect(await state(rest)).toMatchObject({ state: "cancelled" });
    expect(await as(PH, (db) => pickupGet(db, item))).toMatchObject({ left: 6, blocker: null });
    await drain();
    expect((await journal("dispensing", d)).find(([k]) => k === "revenue_product")).toEqual(["revenue_product", 0, 160_000]);
  });
  it("a paid medicine the pharmacist cancelled is not billed a second time before its money went back", async () => {
    const { pid, v } = await visitOf("Pasien Bayar Dua");
    const { items: [item] } = await prescribe(v, [{ p: tablet, q: "10", repeats: 1, days: 10 }]);
    const [d] = await waiting(v, tablet);
    const b = await bill(pid, v, [{ itemId: tablet.item, quantity: 10, dispensingId: d }]);
    await pay(b.invoice_id, 400_000);
    await as(PH, (db) => cancelDispensing(db, key(), d, "Pasien pulang dulu"));
    expect(await as(PH, (db) => pickupGet(db, item))).toMatchObject({ blocker: "refund_first", held: { reason: "Pasien pulang dulu" } });
    expect((await as(PH, (db) => pickupList(db))).rows.find((x) => x.item_id === item)?.held?.reason).toBe("Pasien pulang dulu"); // the reason stays with the medicine
    expect(await why(come(item, 10))).toBe("ERR_VERSION_CONFLICT:refund_first");
    const line = (await lineOf(b.invoice_id)).id;
    await as(FO, (db) => requestRefund(db, key(), line, { amount: 400_000, reason: "Tidak jadi" }));
    expect((await as(PH, (db) => pickupGet(db, item))).blocker).toBeNull();
    // the same for the bill of a pick-up: voided while unpaid, it can be asked again
    const { id } = await come(item, 10);
    const b2 = await as(FO, (db) => billPickups(db, key(), [id]));
    expect(await why(come(item, 10))).toBe("ERR_VERSION_CONFLICT:still_waiting");
    const { approvalId } = await as(FO, (db) => requestVoid(db, key(), b2.invoice_id, "Salah tagih"));
    await as(OWN, (db) => decideApproval(db, approvalId, true, "Setuju"));
    expect((await as(PH, (db) => pickupGet(db, item))).blocker).toBeNull();
    expect((await as(PH, (db) => pickupGet(db, item))).held).toBeUndefined(); // the last end was the void of a bill, not the pharmacist
  });
  it("a line marked as not taken is not split; the bill and the copy at the same moment never both win", async () => {
    const { pid, v } = await visitOf("Pasien Bersilang");
    const { items: [item] } = await prescribe(v, [{ p: tablet, q: "4", repeats: 1, days: 1 }]);
    const [d] = await waiting(v, tablet);
    await as(FO, (db) => declineProduct(db, key(), d));
    expect(await why(as(PH, (db) => splitDispensing(db, key(), d, 2)))).toBe("ERR_VERSION_CONFLICT:not_taken");
    const two = await visitOf("Pasien Bersilang Dua");
    const rx = await prescribe(two.v, [{ p: tablet, q: "4", repeats: 1, days: 1 }]);
    const d0 = await first(two.pid, two.v, tablet, 40_000, 4);
    await handedDaysAgo(d0, 2);
    const { id } = await come(rx.items[0], 4);
    const out = await Promise.all([why(as(FO, (db) => billPickups(db, key(), [id]))), why(as(PH, (db) => makeCopy(db, key(), d0, "beli_lain")))]);
    expect(out.filter((x) => x === "ok")).toHaveLength(1);
    const open = Number((await h.admin.query(`select count(*) c from dispensings where prescription_item_id = $1 and state in ('queued','prepared')`, [rx.items[0]])).rows[0].c);
    expect(open).toBe(out[0] === "ok" ? 1 : 0);
    expect([pid, item].every(Boolean)).toBe(true);
  });
  it("more units than one pick-up holds is a refusal in words", async () => {
    const { v } = await visitOf("Pasien Banyak");
    const { items: [item] } = await prescribe(v, [{ p: tablet, q: "50000" }]);
    const [d] = await waiting(v, tablet);
    await as(PH, (db) => cancelDispensing(db, key(), d, "Terlalu banyak"));
    expect(await why(come(item, 20_000))).toBe("ERR_INVALID_INPUT:pickup_quantity");
  });
});

describe("what the pharmacist reads and may do", () => {
  it("a repeat hangs on no visit; whether anybody asked about allergies is said as it is; a merged patient keeps the repeat", async () => {
    const { pid, v } = await visitOf("Pasien Lama");
    const { items: [item] } = await prescribe(v, [{ p: tablet, q: "2", repeats: 1, days: 1 }]);
    const d0 = await first(pid, v, tablet, 40_000, 2);
    await handedDaysAgo(d0, 2);
    expect((await row(d0)).has_visit).toBe(true);
    expect((await as(PH, (db) => pickupGet(db, item))).allergy_history).toBe("never");
    const survivor = await patient(A, A.b1, "Pasien Digabung");
    const RO = await person(A, "records_officer");
    await as(RO, (db) => mergePatients(db, key(), survivor, pid, "Rekam ganda pasien yang sama"));
    expect((await as(PH, (db) => pickupList(db, "Pasien Digabung"))).rows.map((r) => r.item_id)).toEqual([item]);
    const a = await again(item, 2, 80_000);
    expect(await row(a.d)).toMatchObject({ has_visit: false, blocker: null, patient: { patient_id: survivor } });
    await ready(a.d); await give(a.d);
  });
  it("a cosmetic on a prescription: its days warn, they never stop the hand-over", async () => {
    const { pid, v } = await visitOf("Pasien Kosmetik");
    await prescribe(v, [{ p: loose, q: "1", days: 366 }]);
    const [d] = await waiting(v, loose);
    await pay((await bill(pid, v, [{ itemId: loose.item, quantity: 1, dispensingId: d }])).invoice_id, 25_000);
    expect(await blocker(d)).toBeNull();
    await ready(d);
    await as(PH, (db) => printLabel(db, key(), d)); // 0557: a cosmetic on a prescription is for external use, so its label comes first
    await give(d);
  });
  it("the number typed on the product frees it, without marking it again", async () => {
    const save = (no: string | null) => as(PH, (db) => saveItem(db, key(), ampoule.stock, { catalogItemId: ampoule.item, unit: "btl", storage: "ruang", highValue: false, active: true, registrationNo: no }));
    const held = async () => (await h.admin.query(`select stock_unfit_reason(b) r from stock_batches b where b.id = $1`, [ampoule.batch])).rows[0].r;
    await save(null);
    await mark(ampoule, { group: "device", injectable: true, noPackNumber: true });
    expect([await held(), (await as(PH, (db) => getProfile(db, ampoule.stock))).no_pack_number]).toEqual(["quarantined", true]);
    await save("AKD20501900001");
    expect([await held(), (await as(PH, (db) => getProfile(db, ampoule.stock))).no_pack_number]).toEqual([null, false]);
  });
});

describe("compounded medicines, second pass", () => {
  const make = (d: string, useBy: string, batch = ampoule.batch) => as(PH, (db) => compound(db, key(), d, { useBy, storage: "sejuk", form: "kering", ingredients: [{ batchId: batch, depotId: APT, quantity: "1" }] }));
  const paid = async (name: string, days = 14) => {
    const { pid, v } = await visitOf(name);
    await prescribe(v, [{ p: mix, q: "1", days, external: true }]);
    const [d] = await waiting(v, mix);
    const b = await bill(pid, v, [{ itemId: mix.item, quantity: 1, dispensingId: d }]);
    await pay(b.invoice_id, 120_000);
    return { d, invoice: b.invoice_id };
  };
  const label = (d: string) => as(PH, (db) => printLabel(db, key(), d));
  it("not good for longer than its ingredients", async () => {
    const short = await batchOf(ampoule, "TP-AMP-PENDEK", 25);
    const { d } = await paid("Pasien Bahan Pendek");
    expect(await why(make(d, day(40), short))).toBe("ERR_INVALID_INPUT:use_by");
    await make(d, day(20), short);
  });
  it("made too long ago: it is made again for the same paid hand-over, also when it was already prepared, with a new label", async () => {
    const { d } = await paid("Pasien Racik Ulang");
    await make(d, day(60));
    await label(d);
    await ready(d);
    await shiftMade(d, -8);
    expect(await row(d)).toMatchObject({ state: "prepared", blocker: "not_compounded", compounding: null, compounding_old: true });
    expect(await why(give(d))).toBe("ERR_VERSION_CONFLICT:compound_too_old");
    await make(d, day(60));
    expect(await why(make(d, day(60)))).toBe("ERR_VERSION_CONFLICT:already_made");
    expect(await why(give(d))).toBe("ERR_VERSION_CONFLICT:label_not_printed"); // the old label carries the old date
    await label(d);
    await give(d);
    expect((await row(d)).batches).toHaveLength(1);
  });
  it("it has to last all the days of use on the day it is handed over; else it is made again", async () => {
    const { d } = await paid("Pasien Racik Mepet");
    await make(d, day(15));
    expect(await blocker(d)).toBeNull();
    await as(PH, (db) => setSupplyDays(db, key(), d, 25)); // the days written wrong the first time
    expect(await blocker(d)).toBe("not_compounded");
    await make(d, day(30));
    expect(await blocker(d)).toBeNull();
  });
  it("brought back by the patient: the refund works and the goods are held; a product with a left-over preparation keeps its group", async () => {
    const { d, invoice } = await paid("Pasien Racik Kembali");
    await make(d, day(60));
    await label(d); await ready(d); await give(d);
    const l = await lineOf(invoice);
    expect(await as(FO, (db) => requestRefund(db, key(), l.id, { amount: 120_000, reason: "Salah kekuatan", returnedQuantity: 1 }))).toMatchObject({ refund_id: expect.any(String) });
    const back = (await h.admin.query(`select b.state from stock_batches b where b.returned_from = (select batch_id from medicine_compoundings where dispensing_id = $1)`, [d])).rows;
    expect(back.map((r) => r.state)).toEqual(["quarantined"]);
    expect(await why(mark(mix, { group: "cosmetic" }))).toBe("ERR_VERSION_CONFLICT:compounded_left");
  });
});

// Outside review of 24 Dec 2026 (r-clinical).
describe("found by the outside review", () => {
  it("a paid medicine billed without naming its hand-over, then cancelled, asks for its money back first too", async () => {
    const { pid, v } = await visitOf("Pasien Bayar Umum");
    const { items: [item] } = await prescribe(v, [{ p: tablet, q: "10", days: 10 }]);
    const [d] = await waiting(v, tablet);
    const b = await bill(pid, v, [{ itemId: tablet.item, quantity: 10 }]);
    await pay(b.invoice_id, 400_000);
    expect(await blocker(d)).toBeNull();
    await as(PH, (db) => cancelDispensing(db, key(), d, "Pasien pulang dulu"));
    expect(await as(PH, (db) => pickupGet(db, item))).toMatchObject({ blocker: "refund_first" });
    await as(FO, async (db) => requestRefund(db, key(), (await lineOf(b.invoice_id)).id, { amount: 400_000, reason: "Tidak jadi" }));
    expect(await as(PH, (db) => pickupGet(db, item))).toMatchObject({ left: 10, blocker: null });
  });
  it("a medicine released before payment, billed and paid, does not leave while its refund waits", async () => {
    const { pid, v } = await visitOf("Pasien Lepas Refund");
    await prescribe(v, [{ p: cream, q: "1" }]);
    const [d] = await waiting(v, cream);
    await as(DOC, (db) => releaseMedicine(db, key(), d, { kind: "safety", reason: "Dibutuhkan malam ini" }));
    expect(await blocker(d)).toBeNull();
    const b = await bill(pid, v, [{ itemId: cream.item, quantity: 1, dispensingId: d }]);
    await pay(b.invoice_id, 95_000);
    const l = (await h.admin.query(`select id from invoice_lines where invoice_id = $1`, [b.invoice_id])).rows[0].id as string;
    await as(FO, (db) => requestRefund(db, key(), l, { amount: 95_000, destination: "cash", reason: "Pasien minta tunai" }));
    expect(await blocker(d)).toBe("refund_pending");
  });
  it("the limit of parts counts the parts that still wait", async () => {
    const b = await sell(tablet, 10);
    await pay(b.invoice_id, 400_000);
    const [d] = await ofBill(b.invoice_id);
    for (const q of [9, 8, 7]) await as(PH, (db) => splitDispensing(db, key(), d, q));
    expect(await why(as(PH, (db) => splitDispensing(db, key(), d, 6)))).toBe("ERR_VERSION_CONFLICT:last_part");
    expect(await ofBill(b.invoice_id)).toHaveLength(4);
  });
  it("what was left out before the bill is a part to come too", async () => {
    const { pid, v } = await visitOf("Pasien Bagi Sebelum Bayar");
    await prescribe(v, [{ p: tablet, q: "10", days: 10 }]);
    const [d] = await waiting(v, tablet);
    await as(PH, (db) => splitDispensing(db, key(), d, 6)); // four stay on the prescription
    const b = await bill(pid, v, [{ itemId: tablet.item, quantity: 6, dispensingId: d }]);
    await pay(b.invoice_id, 240_000);
    for (const q of [5, 4]) await as(PH, (db) => splitDispensing(db, key(), d, q));
    expect(await why(as(PH, (db) => splitDispensing(db, key(), d, 3)))).toBe("ERR_VERSION_CONFLICT:last_part");
  });
  it("a paid unit asks for its money back first, also when another product of the bill is not taken", async () => {
    const { pid, v } = await visitOf("Pasien Tidak Ambil Satu");
    const { items: [item] } = await prescribe(v, [{ p: tablet, q: "2", days: 2 }, { p: tablet, q: "2", days: 2 }]);
    const [d, o] = await waiting(v, tablet);
    await as(FO, (db) => declineProduct(db, key(), o));
    await pay((await bill(pid, v, [{ itemId: tablet.item, quantity: 2 }])).invoice_id, 80_000);
    const mine = (await h.admin.query(`select prescription_item_id i from dispensings where id = $1`, [d])).rows[0].i as string;
    await as(PH, (db) => cancelDispensing(db, key(), d, "Pasien pulang dulu"));
    expect(await as(PH, (db) => pickupGet(db, mine))).toMatchObject({ blocker: "refund_first" });
    expect(item).toBeTruthy();
  });
  it("a part keeps the rules of the day the product was asked for", async () => {
    const b = await sell(loose, 3);
    await pay(b.invoice_id, 75_000);
    const [d] = await ofBill(b.invoice_id);
    await as(PH, (db) => splitDispensing(db, key(), d, 1));
    const q = (await h.admin.query(`select count(distinct queued_at)::int n from dispensings where invoice_line_id = (select invoice_line_id from dispensings where id = $1)`, [d])).rows[0].n;
    expect(q).toBe(1);
  });
  it("a compounded medicine of which a part was lost is made again", async () => {
    const { pid, v } = await visitOf("Pasien Racik Pecah");
    await mark(mix, { group: "compounded" });
    await prescribe(v, [{ p: mix, q: "2", days: 14 }]);
    const [d] = await waiting(v, mix);
    await pay((await bill(pid, v, [{ itemId: mix.item, quantity: 2, dispensingId: d }])).invoice_id, 240_000);
    const make = () => as(PH, (db) => compound(db, key(), d, { useBy: day(60), storage: "sejuk", form: "kering", ingredients: [{ batchId: ampoule.batch, depotId: APT, quantity: "1" }] }));
    await make();
    const batch = (await h.admin.query(`select batch_id from medicine_compoundings where dispensing_id = $1`, [d])).rows[0].batch_id as string;
// a count finds one of the two broken
    await h.admin.query(`select stock_move_depot($1, $2, $3, 'adjust', -1, 'Pecah saat dikemas', 'stock_count', gen_random_uuid(), $4, 'pharmacist', null)`, [A.tenantId, batch, APT, PH.staffId]);
    expect((await h.admin.query(`select quantity::int q from stock_batches where id = $1`, [batch])).rows[0].q).toBe(1);
    expect(await why(make())).toBe("ok");
  });
  it("what was made for one patient never goes to another who waited since before the product was compounded", async () => {
    const a = await visitOf("Pasien Lama"); const z = await visitOf("Pasien Racikan Baru");
    await prescribe(a.v, [{ p: later, q: "1" }]);
    const [old] = await waiting(a.v, later);
    await pay((await bill(a.pid, a.v, [{ itemId: later.item, quantity: 1, dispensingId: old }])).invoice_id, 50_000);
    await mark(later, { group: "compounded" });
    await prescribe(z.v, [{ p: later, q: "1", days: 14 }]);
    const [d] = await waiting(z.v, later);
    await pay((await bill(z.pid, z.v, [{ itemId: later.item, quantity: 1, dispensingId: d }])).invoice_id, 50_000);
    await as(PH, (db) => compound(db, key(), d, { useBy: day(60), storage: "sejuk", form: "kering", ingredients: [{ batchId: ampoule.batch, depotId: APT, quantity: "1" }] }));
    expect(await why(ready(old).then(() => give(old)))).not.toBe("ok");
    expect((await state(old)).state).not.toBe("handed");
  });
  it("a medicine of a pick-up or of a later part is not released before payment: its bill stands, and nothing would let it go", async () => {
    const { pid, v } = await visitOf("Pasien Ambil Lagi Lepas");
    const { items: [item] } = await prescribe(v, [{ p: tablet, q: "10", repeats: 1, days: 10 }]);
    const d0 = await first(pid, v, tablet, 40_000, 10);
    await handedDaysAgo(d0, 10);
    const { id } = await come(item, 10);
    const b = await as(FO, (db) => billPickups(db, key(), [id]));
    const [d] = await ofBill(b.invoice_id);
    expect(await blocker(d)).toBe("payment_unpaid");
    expect(await as(PH, (db) => releaseOptions(db, d))).toBeNull();
    expect(await why(as(PH, (db) => releaseMedicine(db, key(), d, { kind: "safety", reason: "Dibutuhkan malam ini" })))).toBe("ERR_VERSION_CONFLICT:release_visit_only");
    await pay(b.invoice_id, 400_000);
    expect(await blocker(d)).not.toBe("payment_unpaid"); // the synthetic stock may be used up
  });
});

describe("the clinic's own start date (STOCK-06, STOCK-20)", () => {
  it("off until somebody sets it; the pharmacist may bring it forward, only the owner may move it back or end it", async () => {
    expect((await as(PH, (db) => listProfiles(db))).start).toBeNull();
    expect(await code(as(PH, (db) => setPharmacyRules(db, key(), day(-2))))).toBe("ERR_INVALID_INPUT");
    await as(PH, (db) => setPharmacyRules(db, key(), day(30)));
    await pay((await sell(serum, 1)).invoice_id, 180_000); // not yet
    expect(await why(as(PH, (db) => setPharmacyRules(db, key(), day(60))))).toBe("ERR_VERSION_CONFLICT:rules_planned");
    expect(await code(as(PH, (db) => setPharmacyRules(db, key(), day(30), false)))).toBe("ERR_FORBIDDEN");
    expect((await as(OWN, (db) => listProfiles(db))).rows.find((r) => r.item_id === serum.stock)).toMatchObject({ incomplete: "group" });
  });
  it("from that day: no sale of an incomplete product, and no medicine without its days", async () => {
    const { v } = await visitOf();
    await prescribe(v, [{ p: noPrice, q: "1" }]);
    const [old] = await waiting(v, noPrice);
    await as(PH, (db) => setPharmacyRules(db, key(), today()));
    expect(await why(sell(serum, 1))).toBe("ERR_INVALID_INPUT:product_incomplete");
    const shown = (await as(FO, (db) => kasirCounterItems(db, null))).map((i) => i.item_id);
    expect([shown.includes(serum.item), shown.includes(loose.item)]).toEqual([false, true]);
    const next = await visitOf();
    await prescribe(next.v, [{ p: noPrice, q: "1" }, { p: serum, q: "1" }]);
    const [d] = await waiting(next.v, noPrice); const [s] = await waiting(next.v, serum);
    await pay((await bill(next.pid, next.v, [{ itemId: noPrice.item, quantity: 1, dispensingId: d }, { itemId: serum.item, quantity: 1, dispensingId: s }])).invoice_id, 210_000);
    expect(await blocker(s)).toBe("product_incomplete");
    expect(await row(d)).toMatchObject({ blocker: null, days_needed: true });
    await ready(d);
    expect(await why(give(d))).toBe("ERR_VERSION_CONFLICT:days_missing");
    await as(PH, (db) => setSupplyDays(db, key(), d, 10));
    await give(d);
    expect((await row(old)).days_needed).toBe(false); // asked for before the date was set: as it was
    await as(OWN, (db) => setPharmacyRules(db, key(), day(20)));
    await sell(serum, 1);
  });
});
