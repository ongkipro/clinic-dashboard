// P10 (migration commission_earned; RULEBOOK 49, 52-55, 57, 60, 62, 70): what a person earns. Both value forms for every type; an amount once the item is
// fully paid; a partly returned price keeps the performer's amount within the money kept; a cancelled package in proportion; a session of an imported
// package; new patients only when really new; a forgotten BC and a wrong performer through approval; the simulator equals the real result; bills from
// before the start keep their result. Wrong role, wrong branch, another clinic and a double click on every new command and reader. Synthetic data (MIG-2).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { decideApproval } from "../../src/modules/approvals/approvals";
import { type DiscountWhy, issueKasirInvoice, openKasirInvoice, receivePayment } from "../../src/modules/cashier/kasir/kasir";
import { requestRefund } from "../../src/modules/cashier/receivables/receivables";
import { publish } from "../../src/modules/catalog/catalog";
import {
  attributeSale, correctPerformer, createRule, decideRuleVersion, myCommission, openBatch, performerTasks, ruleCautions, type RuleValue, simulateRule, submitBatch,
} from "../../src/modules/commission/commission";
import { CAUTION, cautions } from "../../src/modules/commission/cautions";
import { cancelPackage } from "../../src/modules/packages/packages";
import { mergePatients, unmergePatients } from "../../src/modules/patients/merge/merge";
import { confirmSelection } from "../../src/modules/pharmacy/pharmacy";
import { finishTreatment, startTreatment } from "../../src/modules/treatment/treatment";
import { correctRecordPerformer, performerChoices } from "../../src/modules/treatment/performer";
import { visitRecord } from "../../src/modules/treatment/record";
import { shownSubject } from "../support/approval-subject";
import { stepUpForTests } from "../support/step-up";
import { code, key, type P, type PackageWorld, packageWorld, why } from "../packages/package-world";

let w: PackageWorld;
let G: P; let REG: P; let RO: P; let BC2: P; let DOC2: P; let NUR2: P; let BFO: P; let BDOC: P;
let million: { itemId: string; versionId: string };
const STEP = stepUpForTests();
const TRF = { bank: "BCA", reference: "TRF-10" };
type Type = "closing_bc" | "guiding_bc" | "new_patient" | "performer";

const rule = async (contributionType: Type, v: RuleValue, scope: { catalogItemId?: string; staffId?: string } = {}) => {
  const r = await w.as(w.FIN, (db) => createRule(db, key(), { ...v, contributionType, name: `Aturan ${contributionType}`, ...scope }));
  await w.as(w.OWN, (db) => decideRuleVersion(db, key(), r.versionId, "activate"));
};
const pct = (basisPoints: number): RuleValue => ({ kind: "percent", basisPoints });
const rp = (fixedAmount: number): RuleValue => ({ kind: "fixed", fixedAmount });

beforeAll(async () => {
  w = await packageWorld();
  G = await w.person(w.A, "bc", w.A.b1); BC2 = await w.person(w.A, "bc", w.A.b1); REG = await w.person(w.A, "fo_cashier", w.A.b1); RO = await w.person(w.A, "records_officer", w.A.b1);
  DOC2 = await w.person(w.A, "doctor", w.A.b1); NUR2 = await w.person(w.A, "nurse", w.A.b2);
  BFO = await w.person(w.B, "fo_cashier", w.B.b1); BDOC = await w.person(w.B, "doctor", w.B.b1);
  const v = await w.as(w.OWN, (db) => publish(db, { kind: "service", code: "ER-1JT" }, {
    name: "Perawatan Sejuta", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 1_000_000, category: "facial", prep_min: 10, treatment_min: 30, buffer_min: 10,
    indications: "Indikasi", consent_template: "Templat persetujuan.", delegation: "Dokter", aftercare_text: "Perawatan", eligibility: [{ role: "doctor", mode: "performs" }],
  } as never, "Layanan baru"));
  if (v.approvalId) await w.as(w.FH, (db) => decideApproval(db, v.approvalId!, true));
  million = v;
  // the default set, and the other form of each type on the laser (1.200.000)
  await rule("closing_bc", pct(500)); await rule("guiding_bc", pct(200)); await rule("new_patient", pct(100)); await rule("performer", rp(50_000));
  await rule("closing_bc", rp(25_000), { catalogItemId: w.laser }); await rule("guiding_bc", rp(10_000), { catalogItemId: w.laser });
  await rule("new_patient", rp(5_000), { catalogItemId: w.laser }); await rule("performer", pct(1_000), { catalogItemId: w.laser });
}, 300_000);
afterAll(() => w?.close());

const sql = async (q: string, a: unknown[] = []) => (await w.h.admin.query(q, a)).rows;
// Set up what a command cannot: rows of the past or of an import, with the guards of these tables off (they fire always).
const paused = async <R>(tables: string[], fn: () => Promise<R>) => {
  for (const t of tables) await sql(`alter table ${t} disable trigger user`);
  try { return await fn(); } finally { for (const t of tables) await sql(`alter table ${t} enable trigger user`); }
};
// Net commission of the lines of a bill, per type and staff.
const names = () => ({ [w.BC.staffId]: "C", [BC2.staffId]: "C2", [G.staffId]: "G", [REG.staffId]: "R", [w.DOC.staffId]: "P", [DOC2.staffId]: "P2", [w.NUR.staffId]: "N" }) as Record<string, string>;
const NET = `c.staff_id, c.contribution_type t, (select coalesce(sum(e.amount), 0) from commission_entitlements e where e.contribution_id = c.id)
  + (select coalesce(sum(a.amount), 0) from commission_adjustments a join commission_entitlements e on e.id = a.entitlement_id where e.contribution_id = c.id) net`;
const shape = (rows: { staff_id: string; t: string; net: string }[]) => Object.fromEntries(rows.map((r) => [`${r.t}:${names()[r.staff_id] ?? "?"}`, Number(r.net)]));
const earned = async (invoice: string) => shape((await sql(`select ${NET} from commission_contributions c join invoice_lines l on l.id = c.invoice_line_id where l.invoice_id = $1`, [invoice])) as never);
const ofExecution = async (e: string) => shape((await sql(`select ${NET} from commission_contributions c where c.source_id = $1`, [e])) as never);

const person = async (by: P = REG, name = "Pasien Komisi") => {
  const pid = await w.patient(w.A, w.A.b1, name);
  await paused(["patients"], () => sql(`update patients set created_by = $2 where id = $1`, [pid, by.staffId]));
  return pid;
};
type Line = { itemId: string; quantity: number; discount?: number; why?: DiscountWhy };
async function bill(o: { pid?: string; version?: string; item?: string; closing?: P | null; guiding?: P | null; more?: Line[]; discount?: number } = {}) {
  const pid = o.pid ?? await person();
  const { v, items } = await w.visitWith(pid, w.A.b1, [o.version ?? w.facialV]);
  const [closing, guiding] = [o.closing === undefined ? w.BC : o.closing, o.guiding === undefined ? G : o.guiding];
  await w.as(w.FO, (db) => confirmSelection(db, key(), v, { items: [{ planItemId: items[0] }], closingBcId: closing?.staffId ?? null, guidingBcId: guiding?.staffId ?? null }));
  const { invoiceId } = await w.as(w.FO, (db) => openKasirInvoice(db, key(), { patientId: pid, visitId: v }));
  await w.as(w.FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: o.item ?? w.facial, quantity: 1, ...(o.discount ? { discount: o.discount, why: { reason: "hadiah" } } : {}) }, ...(o.more ?? [])]));
  if (o.discount) for (const a of await sql(`select id from approvals where tenant_id = $1 and state = 'pending' and type = 'manual_discount'`, [w.A.tenantId])) await w.as(w.OWN, (db) => decideApproval(db, a.id, true));
  const lines = (await sql(`select id from invoice_lines where invoice_id = $1 order by line_total desc, id`, [invoiceId])).map((r) => r.id as string);
  return { pid, v, planItem: items[0], invoiceId, line: lines[0], lines };
}
type Bill = Awaited<ReturnType<typeof bill>>;
const pay = (invoice: string, amount: number) => w.as(w.FO, (db) => receivePayment(db, key(), invoice, [{ method: "transfer", amount, details: TRF }]));
const treat = async (s: Bill, by: P = w.DOC) => {
  const { executionId } = await w.as(by, (db) => startTreatment(db, key(), s.v, { planItemId: s.planItem, performerId: by.staffId, identityConfirmed: true }));
  await w.as(by, (db) => finishTreatment(db, key(), executionId, { outcome: "completed" }));
  return executionId;
};
const refund = (line: string, amount: number, returnedQuantity?: number) => w.as(w.OWN, (db) => requestRefund(db, key(), line, { amount, reason: "Sebagian dikembalikan", ...(returnedQuantity ? { returnedQuantity } : {}) }));

describe("both forms for every type (49)", () => {
  it("percentages for the sale and an amount for the performer: 5 %, 2 %, 1 % and 50.000", async () => {
    const s = await bill();
    await pay(s.invoiceId, 600_000);
    await treat(s);
    expect(await earned(s.invoiceId)).toEqual({ "closing_bc:C": 30_000, "guiding_bc:G": 12_000, "new_patient:R": 6_000, "performer:P": 50_000 });
  });
  it("amounts for the sale count once the item is fully paid; the performer gets his percentage; the simulator says the same", async () => {
    const s = await bill({ version: w.laserV, item: w.laser });
    await pay(s.invoiceId, 700_000);
    expect(Object.values(await earned(s.invoiceId)).reduce((a, b) => a + b, 0)).toBe(0);
    await pay(s.invoiceId, 500_000);
    await treat(s);
    const real = await earned(s.invoiceId);
    expect(real).toEqual({ "closing_bc:C": 25_000, "guiding_bc:G": 10_000, "new_patient:R": 5_000, "performer:P": 120_000 });
    const sim = await w.as(w.FIN, (db) => simulateRule(db, { itemId: w.laser, price: 1_200_000, closingBcId: w.BC.staffId, guidingBcId: G.staffId, registrarId: REG.staffId, performerId: w.DOC.staffId }));
    expect(Object.fromEntries(sim.contributions.map((c) => [`${c.type}:${names()[c.staff_id!]}`, c.amount]))).toEqual(real);
    expect(sim).toMatchObject({ basis: 1_200_000, quantity: 1, over: false });
  });
  it("an amount is per unit, and never more than the net price; the simulator warns when the rules ask more than the price", async () => {
    const two = await w.as(w.FIN, (db) => simulateRule(db, { itemId: w.laser, price: 300_000, quantity: 2, closingBcId: w.BC.staffId }));
    expect(two.contributions[0]).toMatchObject({ amount: 50_000, pays: true });
    const cheap = await w.as(w.FIN, (db) => simulateRule(db, { itemId: w.laser, price: 20_000, closingBcId: w.BC.staffId, performerId: w.DOC.staffId }));
    expect(cheap.over).toBe(true);
    expect(cheap.contributions.map((c) => c.amount)).toEqual([20_000, 0]);
    expect(await code(w.as(w.FO, (db) => simulateRule(db, { itemId: w.laser, price: 1 })))).toBe("ERR_FORBIDDEN");
    expect(await code(w.as(w.BOWN, (db) => simulateRule(db, { itemId: w.laser, price: 1 })))).toBe("ERR_NOT_FOUND");
    expect(await code(w.as(w.FIN, (db) => simulateRule(db, { itemId: w.laser, price: 1, quantity: 0 })))).toBe("ok"); // 0 = not given
    expect(await code(w.as(w.FIN, (db) => simulateRule(db, { itemId: w.laser, price: 1, quantity: 10_001 })))).toBe("ERR_INVALID_INPUT");
  });
  it("a treatment billed at Rp0 with a small material charge pays its performer nothing (62)", async () => {
    const s = await bill({ discount: 600_000, more: [{ itemId: million.itemId, quantity: 1, discount: 975_000, why: { reason: "setia" } }] }).catch((e) => e as Error);
    if (s instanceof Error) throw s;
    await pay(s.invoiceId, 25_000);
    const e = await treat(s);
    expect(await ofExecution(e)).toEqual({});
  });
});

describe("money that goes back (57)", () => {
  const after = async (back: number, order: "before" | "after") => {
    const s = await bill({ version: million.versionId, item: million.itemId, guiding: null, pid: await returning() });
    await pay(s.invoiceId, 1_000_000);
    if (order === "after") await treat(s);
    await refund(s.line, back);
    if (order === "before") await treat(s);
    return earned(s.invoiceId);
  };
  // not a new patient: an earlier visit
  const returning = async () => { const pid = await person(); await w.visit(pid, w.A.b1, "now() - interval '40 days'"); return pid; };
  it("100.000 of 1.000.000: the therapist keeps 50.000, closing loses 5.000", async () => {
    expect(await after(100_000, "after")).toEqual({ "closing_bc:C": 45_000, "performer:P": 50_000 });
  });
  it("950.000 of 1.000.000: closing 2.500 and the therapist 47.500, no more than what stayed; the same when the money went back first", async () => {
    expect(await after(950_000, "after")).toEqual({ "closing_bc:C": 2_500, "performer:P": 47_500 });
    // a treatment is only started on a paid line, so the return before it is smaller than the whole price
    expect(await after(100_000, "before").catch((e) => String(e))).toEqual({ "closing_bc:C": 45_000, "performer:P": 50_000 });
  });
  it("the whole price back takes everything back", async () => {
    expect(Object.values(await after(1_000_000, "after"))).toEqual([0, 0]);
  });
  it("a percentage for the performer goes down with the money", async () => {
    const s = await bill({ version: w.laserV, item: w.laser, pid: await returning() });
    await pay(s.invoiceId, 1_200_000);
    await treat(s);
    await refund(s.line, 600_000);
    expect(await earned(s.invoiceId)).toEqual({ "closing_bc:C": 12_500, "guiding_bc:G": 5_000, "performer:P": 60_000 });
  });
  it("a cancelled package: an amount in proportion to the money kept, a percentage of it, and the session's performer keeps his amount", async () => {
    const item = await w.packageItem("ER-P1", 6_000_000, [{ serviceItemId: w.facial, count: 2 }]);
    await rule("closing_bc", rp(300_000), { catalogItemId: item });
    const pid = await person();
    const s = await w.sell(w.FO, pid, item);
    await w.as(w.FO, (db) => attributeSale(db, key(), s.invoiceId, { closingBcId: w.BC.staffId, guidingBcId: G.staffId }));
    await w.as(w.FO, (db) => receivePayment(db, key(), s.invoiceId, [{ method: "cash", amount: 6_000_000, cashTendered: 6_000_000 }]));
    expect(await earned(s.invoiceId)).toEqual({ "closing_bc:C": 300_000, "guiding_bc:G": 120_000 });
    await w.perform(pid, s.pkg);
    expect((await earned(s.invoiceId))["performer:P"]).toBe(50_000);
    await w.as(w.MGR, (db) => cancelPackage(db, key(), s.pkg, "Pindah kota"));
    expect(await earned(s.invoiceId)).toEqual({ "closing_bc:C": 150_000, "guiding_bc:G": 60_000, "performer:P": 50_000 });
  });
  it("a package cancelled while half is unpaid: the unpaid part no longer counts, so the amount is earned on what stayed", async () => {
    const item = await w.packageItem("ER-P2", 6_000_000, [{ serviceItemId: w.facial, count: 2 }]);
    await rule("closing_bc", rp(300_000), { catalogItemId: item });
    const pid = await person();
    const s = await w.sell(w.FO, pid, item, 3_000_000);
    await w.as(w.FO, (db) => attributeSale(db, key(), s.invoiceId, { closingBcId: w.BC.staffId, reason: "Lupa diisi saat menjual" }));
    expect(await earned(s.invoiceId)).toEqual({ "closing_bc:C": 0 });
    await w.perform(pid, s.pkg);
    await w.as(w.MGR, (db) => cancelPackage(db, key(), s.pkg, "Pindah kota"));
    expect((await earned(s.invoiceId))["closing_bc:C"]).toBe(150_000);
  });
});

describe("imported and new patients (53, 54, 55)", () => {
  const imported = (pid: string) => paused(["packages", "package_sessions"], async () => {
      const pkg = (await sql(`insert into packages (tenant_id, sold_branch_id, patient_id, is_opening, opening_batch_id, opening_historical_used_count, item_id, catalog_version_id, price, min_dp, validity_end, state, created_by, created_as)
        values ($1, $2, $3, true, gen_random_uuid(), 0, $4, $5, 1000000, 1, now() + interval '300 days', 'active', $6, 'owner') returning id`, [w.A.tenantId, w.A.b1, pid, w.facial, w.facialV, w.OWN.staffId]))[0].id as string;
      for (const seq of [1, 2]) await sql(`insert into package_sessions (tenant_id, package_id, seq, service_item_id, allocated_value, tax_category, tax_basis, vat_base, vat_amount, vat_recognised_amount, state)
        values ($1, $2, $3, $4, 500000, 'non_object', 'opening_import', 500000, 0, 0, 'available')`, [w.A.tenantId, pkg, seq, w.facial]);
      return pkg;
  });
  it("a session of an imported package pays the performer at the branch that did it, with the treatment's name on the statement; no sales commission", async () => {
    const pid = await person();
    const pkg = await imported(pid);
    const s = await w.perform(pid, pkg, w.FO2);
    expect(await ofExecution(s.executionId)).toEqual({ "performer:P": 50_000 });
    expect(await sql(`select invoice_line_id l, branch_id b from commission_contributions where source_id = $1`, [s.executionId])).toEqual([{ l: null, b: w.A.b2 }]);
    const month = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" }).slice(0, 7);
    const row = (await w.as(w.DOC, (db) => myCommission(db, month))).rows.find((r) => r.invoice === null)!;
    expect(row).toMatchObject({ type: "performer", amount: 50_000, item: "Facial Paket", invoice: null });
  });
  it("a patient who came with the import earns no new-patient commission; a really new one does", async () => {
    const pid = await person();
    await paused(["patients"], () => sql(`update patients set opening_batch_id = gen_random_uuid() where id = $1`, [pid]));
    const s = await bill({ pid, closing: null, guiding: null });
    await pay(s.invoiceId, 600_000);
    expect(await earned(s.invoiceId)).toEqual({});
  });
  it("a duplicate merged into an older record gives its new-patient commission back; the undo returns it; twice changes nothing", async () => {
    const old = await person(w.FO, "Pasien Lama");
    const dup = await person(REG, "Pasien Ganda");
    const s = await bill({ pid: dup, closing: null, guiding: null });
    await pay(s.invoiceId, 600_000);
    expect(await earned(s.invoiceId)).toEqual({ "new_patient:R": 6_000 });
    await w.visit(dup, w.A.b1).then((v) => sql(`update visits set closed_at = now(), closed_by = checked_in_by where id = $1`, [v]));
    const k = key();
    const { mergeId } = await w.as(RO, (db) => mergePatients(db, k, old, dup, "Orang yang sama"));
    expect(await earned(s.invoiceId)).toEqual({ "new_patient:R": 0 });
    await w.as(RO, (db) => mergePatients(db, k, old, dup, "Orang yang sama"));
    expect((await sql(`select cause, count(*)::int n from commission_adjustments a join commission_entitlements e on e.id = a.entitlement_id join commission_contributions c on c.id = e.contribution_id where c.invoice_line_id = $1 group by 1`, [s.line]))).toEqual([{ cause: "patient_merge", n: 1 }]);
    await w.as(RO, (db) => unmergePatients(db, key(), mergeId, "Ternyata dua orang"));
    expect(await earned(s.invoiceId)).toEqual({ "new_patient:R": 6_000 });
  });
});

describe("a forgotten BC (52)", () => {
  const paid = async () => { const s = await bill({ closing: null, guiding: null }); await pay(s.invoiceId, 600_000); return s; };
  const name = (s: { invoiceId: string }, by: P, bc: P, reason: string | null, k = key()) => w.as(by, (db) => attributeSale(db, k, s.invoiceId, { closingBcId: bc.staffId, reason }));
  it("somebody else, the same day, with a reason: at once; the same key twice stores one", async () => {
    const s = await paid();
    expect(await why(name(s, w.FO, w.BC, null))).toBe("ERR_INVALID_INPUT:fill_reason");
    const k = key();
    expect((await name(s, w.FO, w.BC, "Lupa dipilih saat bayar", k)).state).toBe("active");
    expect((await name(s, w.FO, w.BC, "Lupa dipilih saat bayar", k)).state).toBe("active");
    expect((await earned(s.invoiceId))["closing_bc:C"]).toBe(30_000);
    expect((await sql(`select count(*)::int n from commission_sale_attributions where invoice_id = $1 and closing_bc_staff_id is not null`, [s.invoiceId]))[0].n).toBe(1);
  });
  it("before any money the BC is simply named, without a reason", async () => {
    const s = await bill({ closing: null, guiding: null });
    expect((await name(s, w.FO, w.BC, null)).state).toBe("active");
  });
  it("naming herself waits for approval, or is refused to a role that cannot ask", async () => {
    const s = await paid();
    expect(await why(name(s, w.BC, w.BC, "Saya yang membantu"))).toBe("ERR_FORBIDDEN:attribution_request");
    // a cashier who is also a BC
    const rid = (await sql(`insert into staff_roles (tenant_id, staff_id, role) values ($1, $2, 'bc') returning id`, [w.A.tenantId, w.FO.staffId]))[0].id;
    void rid;
    const a = await name(s, w.FO, w.FO, "Saya yang membantu");
    expect(a.state).toBe("pending_approval");
    expect(await earned(s.invoiceId)).toEqual({ "new_patient:R": 6_000 });
    const ap = (await sql(`select approval_id from commission_sale_attributions where id = $1`, [a.attributionId]))[0].approval_id as string;
    await w.as(w.OWN, (db) => decideApproval(db, ap, true));
    expect(Object.keys(await earned(s.invoiceId)).length).toBe(2);
  });
  it("a later day, or a bill already in a submitted batch, waits for approval", async () => {
    const s = await paid();
    await paused(["invoices"], () => sql(`update invoices set issued_at = issued_at - interval '2 days' where id = $1`, [s.invoiceId]));
    expect((await name(s, w.FO, w.BC, "Baru ingat")).state).toBe("pending_approval");
    const b = await bill({ guiding: null });
    await pay(b.invoiceId, 600_000);
    await paused(["commission_entitlements"], () => sql(`update commission_entitlements set accrued_at = date_trunc('month', now() at time zone 'Asia/Jakarta') at time zone 'Asia/Jakarta' - interval '5 days' where contribution_id in (select id from commission_contributions where invoice_line_id = $1)`, [b.line]));
    const period = (await sql(`select to_char((now() at time zone 'Asia/Jakarta') - interval '1 month', 'YYYY-MM') p`))[0].p as string;
    const { batchId } = await w.as(w.FIN, (db) => openBatch(db, key(), period));
    await w.as(w.FIN, (db) => submitBatch(db, key(), batchId));
    expect((await w.as(w.FO, (db) => attributeSale(db, key(), b.invoiceId, { guidingBcId: G.staffId, reason: "Baru ingat" }))).state).toBe("pending_approval");
  });
  it("another branch and another clinic do not see the bill", async () => {
    const s = await paid();
    expect(await code(name(s, w.FO2, w.BC, "Coba"))).toBe("ERR_NOT_FOUND");
    expect(await code(name(s, BFO, w.BC, "Coba"))).toBe("ERR_NOT_FOUND");
  });
});

describe("a wrong performer (60)", () => {
  const month = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" }).slice(0, 7);
  it("the medical record first, signed by who it names; then the request; then the commission moves with its own entry", async () => {
    const s = await bill({ closing: null, guiding: null });
    await pay(s.invoiceId, 600_000);
    const e = await treat(s);
    // the commission does not go before the record
    expect(await why(w.as(w.MGR, (db) => correctPerformer(db, key(), e, DOC2.staffId, "Salah pilih nama")))).toBe("ERR_VERSION_CONFLICT:record_differs");
    const fix = (by: P, to: P, reason = "Salah pilih nama", k = key()) => w.as(by, (db) => correctRecordPerformer(db, k, e, to.staffId, reason, STEP));
    expect(await why(fix(DOC2, DOC2))).toBe("ERR_FORBIDDEN:performer_only");
    expect(await code(fix(w.FO, DOC2))).toBe("ERR_FORBIDDEN");
    expect(await code(fix(BDOC, BDOC))).toBe("ERR_NOT_FOUND");
    expect(await why(fix(w.DOC, w.DOC))).toBe("ERR_INVALID_INPUT:same_performer");
    expect(await why(fix(w.DOC, NUR2))).toBe("ERR_INVALID_INPUT:performer"); // works at another branch only
    expect(await code(fix(w.DOC, w.FO))).toBe("ERR_INVALID_INPUT");
    expect(await code(fix(w.DOC, DOC2, "x"))).toBe("ERR_INVALID_INPUT");
    expect((await w.as(w.DOC, (db) => performerChoices(db, s.v))).treatments).toEqual({ [e]: w.DOC.staffId });
    expect((await w.as(DOC2, (db) => performerChoices(db, s.v)))).toEqual({ treatments: {}, assistants: {}, people: [] });
    expect(await code(w.as(w.FO, (db) => performerChoices(db, s.v)))).toBe("ERR_FORBIDDEN");
    expect(await code(w.as(BDOC, (db) => performerChoices(db, s.v)))).toBe("ERR_NOT_FOUND");
    const k = key();
    await fix(w.DOC, DOC2, "Salah pilih nama", k);
    await fix(w.DOC, DOC2, "Salah pilih nama", k);
    expect((await sql(`select count(*)::int n from treatment_performer_corrections where execution_id = $1`, [e]))[0].n).toBe(1);
    expect((await w.as(w.DOC, (db) => visitRecord(db, s.v))).items[0]).toMatchObject({ performer_change: { reason: "Salah pilih nama" } });
    expect(await ofExecution(e)).toEqual({ "performer:P": 50_000 }); // nothing moved yet

    const task = (await w.as(w.MGR, (db) => performerTasks(db))).find((x) => x.execution_id === e)!;
    expect(task).toMatchObject({ treatment: "Facial Paket", to_id: DOC2.staffId, pending: false });
    expect(JSON.stringify(task)).not.toContain("Pasien");
    for (const p of [w.DOC, w.BC, w.AU]) expect(await code(w.as(p, (db) => performerTasks(db)))).toBe("ERR_FORBIDDEN");
    expect((await w.as(w.MGR2, (db) => performerTasks(db))).length).toBe(0);
    expect((await w.as(BFO, (db) => performerTasks(db))).length).toBe(0);
    const ask = (by: P, to: P = DOC2, reason = "Rekam medis sudah dikoreksi", key1 = key()) => w.as(by, (db) => correctPerformer(db, key1, e, to.staffId, reason));
    expect(await code(ask(w.DOC))).toBe("ERR_FORBIDDEN");
    expect(await code(ask(w.OWN))).toBe("ERR_FORBIDDEN");
    expect(await code(ask(w.MGR2))).toBe("ERR_NOT_FOUND");
    expect(await code(ask(BFO))).toBe("ERR_NOT_FOUND");
    expect(await why(ask(w.MGR, w.DOC))).toBe("ERR_VERSION_CONFLICT:record_differs");
    expect(await why(ask(w.MGR, DOC2, ""))).toBe("ERR_INVALID_INPUT:reason");
    const k2 = key();
    const c = await ask(w.MGR, DOC2, "Rekam medis sudah dikoreksi", k2);
    expect(await ask(w.MGR, DOC2, "Rekam medis sudah dikoreksi", k2)).toMatchObject({ correctionId: c.correctionId, state: "pending_approval" });
    expect(await why(ask(w.MGR))).toBe("ERR_VERSION_CONFLICT:pending");
    expect(await ofExecution(e)).toEqual({ "performer:P": 50_000 });
    const ap = (await sql(`select approval_id from commission_performer_corrections where id = $1`, [c.correctionId]))[0].approval_id as string;
    expect(await code(w.as(w.MGR, (db) => decideApproval(db, ap, true)))).not.toBe("ok"); // not one's own request
    const shown = await w.as(w.OWN, (db) => shownSubject(db, "owner", ap));
    expect(JSON.stringify(shown)).toContain("Facial Paket");
    await w.as(w.OWN, (db) => decideApproval(db, ap, true));
    expect(await ofExecution(e)).toEqual({ "performer:P": 0, "performer:P2": 50_000 });
    expect((await w.as(w.MGR, (db) => performerTasks(db))).some((x) => x.execution_id === e)).toBe(false);
    expect((await w.as(DOC2, (db) => myCommission(db, month()))).rows.length).toBe(1);
    // nothing is rewritten and nothing can be
    expect((await sql(`select performer_staff_id p from treatment_executions where id = $1`, [e]))[0].p).toBe(w.DOC.staffId);
    expect(await code(sql(`update treatment_performer_corrections set reason = 'lain' where execution_id = $1`, [e]))).not.toBe("ok");
    expect(await code(sql(`delete from commission_performer_corrections where execution_id = $1`, [e]))).not.toBe("ok");
  });
  it("a package session moves in the same way; a refused request changes nothing", async () => {
    const item = await w.packageItem("ER-P3", 1_200_000, [{ serviceItemId: w.facial, count: 2 }]);
    const pid = await person();
    const s = await w.sell(w.FO, pid, item, 1_200_000);
    const { executionId: e } = await w.perform(pid, s.pkg);
    await w.as(w.DOC, (db) => correctRecordPerformer(db, key(), e, DOC2.staffId, "Salah pilih nama", STEP));
    const request = async () => {
      const { correctionId } = await w.as(w.FIN, (db) => correctPerformer(db, key(), e, DOC2.staffId, "Sesuai rekam medis"));
      return (await sql(`select approval_id from commission_performer_corrections where id = $1`, [correctionId]))[0].approval_id as string;
    };
    const no = await request();
    await w.as(w.OWN, (db) => decideApproval(db, no, false, "Belum jelas"));
    expect(await ofExecution(e)).toEqual({ "performer:P": 50_000 });
    const yes = await request();
    await w.as(w.OWN, (db) => decideApproval(db, yes, true));
    expect(await ofExecution(e)).toEqual({ "performer:P": 0, "performer:P2": 50_000 });
  });
});

describe("warnings for clinical roles and medicine (70)", () => {
  it("the lists follow who may read rules; the warnings name each case and block nothing", async () => {
    const c = await w.as(w.FIN, (db) => ruleCautions(db));
    expect(c.clinical_staff).toEqual(expect.arrayContaining([w.DOC.staffId, w.NUR.staffId, w.PH.staffId]));
    expect(c.clinical_staff).not.toContain(w.BC.staffId);
    expect(await code(w.as(w.FO, (db) => ruleCautions(db)))).toBe("ERR_FORBIDDEN");
    expect((await w.as(w.BOWN, (db) => ruleCautions(db))).clinical_staff).not.toContain(w.DOC.staffId);
    expect(cautions({ type: "closing_bc", kind: "percent", role: "doctor" }, c)).toEqual(["clinical_sales"]);
    expect(cautions({ type: "new_patient", kind: "fixed", staffId: w.NUR.staffId }, c)).toEqual(["clinical_sales"]);
    expect(cautions({ type: "performer", kind: "percent", role: "therapist" }, c)).toEqual(["percent_performer"]);
    expect(cautions({ type: "performer", kind: "fixed", role: "doctor" }, c)).toEqual([]);
    expect(cautions({ type: "closing_bc", kind: "percent", role: "bc", itemId: "m" }, { ...c, medicine_items: ["m"] })).toEqual(["medicine"]);
    expect(Object.values(CAUTION).every((t) => !/[—–]/.test(t))).toBe(true);
    await expect(rule("closing_bc", pct(100), { staffId: DOC2.staffId })).resolves.toBeUndefined();
  });
});

describe("bills from before the start", () => {
  it("keep yesterday's result: a part returned takes the performer's whole amount, a fixed sales value pays nothing", async () => {
    const old = async (o: Parameters<typeof bill>[0]) => {
      const s = await bill(o);
      await paused(["invoices"], () => sql(`update invoices set issued_at = commission_earned_from() - interval '1 hour' where id = $1`, [s.invoiceId]));
      return s;
    };
    // the rules must stand before that moment
    await paused(["commission_rule_versions"], () => sql(`update commission_rule_versions set effective_from = now() - interval '10 days'`));
    const a = await old({ guiding: null });
    await pay(a.invoiceId, 600_000);
    await treat(a);
    expect(await earned(a.invoiceId)).toEqual({ "closing_bc:C": 30_000, "new_patient:R": 6_000, "performer:P": 50_000 });
    await refund(a.line, 100_000);
    expect(await earned(a.invoiceId)).toEqual({ "closing_bc:C": 25_000, "new_patient:R": 5_000, "performer:P": 0 });
    const b = await old({ version: w.laserV, item: w.laser, guiding: null });
    await pay(b.invoiceId, 1_200_000);
    await treat(b);
    expect(Object.values(await earned(b.invoiceId)).reduce((x, y) => x + y, 0)).toBe(0);
  });
});
