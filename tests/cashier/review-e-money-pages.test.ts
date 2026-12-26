// Outside review of the money pages (REVIEW-e-money.md of the working notes): what a page or an action said wrong, one test per finding. Synthetic data (MIG-2).
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { scheduleControl } from "../../src/modules/cashier/consultation/consultation";
import { issueKasirInvoice, openKasirInvoice, receivePayment } from "../../src/modules/cashier/kasir/kasir";
import { publish } from "../../src/modules/catalog/catalog";
import { openExam } from "../../src/modules/clinical/exam/exam";
import { signRecord } from "../../src/modules/clinical/records/records";
import { resolveContext } from "../../src/modules/org/identity";
import { changeSetting } from "../../src/modules/settings/settings";
import { closeVisit } from "../../src/modules/visits/visits";
import { dayAt, key, type P, type PackageWorld, packageWorld } from "../packages/package-world";
import { stepUpForTests } from "../support/step-up";

// The pages are read as the signed-in person `io.ctx`; the request layer is replaced.
const io = vi.hoisted(() => ({ pool: null as unknown, ctx: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`redirect ${to}`); }, notFound: () => { throw new Error("404"); }, unstable_rethrow: () => undefined }));
vi.mock("../../src/modules/org/context/store", async (orig) => ({ ...(await orig<object>()), appPool: async () => io.pool, requestContext: async () => ({ kind: "ok", active: { context: io.ctx } }) }));

let w: PackageWorld;
const signIn = async (p: P) => { io.pool = w.app; io.ctx = await resolveContext(w.app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch }); };
beforeAll(async () => { w = await packageWorld(); }, 300_000);
afterAll(() => w?.close());
type Said = { ok?: string; error?: string };
async function act(p: P, action: unknown, fields: Record<string, string>): Promise<Said> {
  await signIn(p);
  const f = new FormData();
  for (const [k, v] of Object.entries({ ctx_t: p.tenantId, ctx_r: p.role, ctx_b: p.branch ?? "", key: key(), ...fields })) f.set(k, v);
  return (action as (s: object, f: FormData) => Promise<Said>)({}, f);
}

describe("Kasir", () => {
  it("offers the free control of every visit that waits for its consultation fee, not of the first twenty only", async () => {
    await w.as(w.OWN, (db) => changeSetting(db, { key: "SET-6", branchId: null, value: 150_000, reason: "Biaya konsultasi" }));
    const s = await w.as(w.OWN, (db) => publish(db, { kind: "service", code: "EP-CTL" }, {
      name: "Facial Berkontrol", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 300_000, category: "facial", prep_min: 0, treatment_min: 30, buffer_min: 0,
      indications: "Indikasi", consent_template: "Templat", delegation: "Dokter", aftercare_text: "Perawatan", eligibility: [{ role: "doctor", mode: "performs" }], control_count: 1, control_validity_days: 14,
    } as never, "Layanan baru"));
    if (s.approvalId) await w.as(w.FH, (db) => db.query("select approval_decide($1, true, null)", [s.approvalId]));
    const pid = await w.patient(w.A, w.A.b1);
    const first = await w.visit(pid, w.A.b1);
    const { invoiceId } = await w.as(w.FO, (db) => openKasirInvoice(db, key(), { patientId: pid, visitId: first }));
    await w.as(w.FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: s.itemId, quantity: 1 }]));
    await w.as(w.FO, (db) => receivePayment(db, key(), invoiceId, [{ method: "cash", amount: 300_000, cashTendered: 300_000 }]));
    const line = (await w.h.admin.query(`select id from invoice_lines where invoice_id = $1`, [invoiceId])).rows[0].id as string;
    const c = await w.as(w.FO, (db) => scheduleControl(db, key(), line, dayAt(2)));
    const consult = async (p: string) => { const v = await w.visit(p, w.A.b1); await w.as(w.DOC, (db) => openExam(db, key(), v)); return v; };
    for (let i = 0; i < 20; i++) await consult(await w.patient(w.A, w.A.b1));
    const back = await consult(pid);
    const { loadQueue } = await import("../../src/app/(app)/kasir/data");
    await signIn(w.FO);
    const d = await loadQueue();
    if (d.kind !== "ok") throw new Error(d.kind);
    expect(d.q.consultation_due.length).toBeGreaterThan(20);
    expect(d.controls[back]?.map((x) => x.id)).toEqual([c.control_id]);
  });
});

describe("a consultation fee that comes back with a refund", () => {
  let serum: string;
  beforeAll(async () => {
    await w.as(w.OWN, (db) => changeSetting(db, { key: "SET-6", branchId: null, value: 150_000, reason: "Biaya konsultasi" }));
    serum = (await w.as(w.OWN, (db) => publish(db, { kind: "product", code: "EP-SRM" }, { name: "Serum", tax_category: "non_object", tax_basis: "Barang", normal_price: 333_000 } as never, "Produk"))).itemId;
  });
  /** A visit whose only purchase, a serum, made the consultation free. */
  async function bought() {
    const pid = await w.patient(w.A, w.A.b1);
    const v = await w.visit(pid, w.A.b1);
    const { examId } = await w.as(w.DOC, (db) => openExam(db, key(), v));
    await w.as(w.DOC, (db) => signRecord(db, key(), examId, stepUpForTests()));
    const { invoiceId } = await w.as(w.FO, (db) => openKasirInvoice(db, key(), { patientId: pid, visitId: v }));
    await w.as(w.FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: serum, quantity: 1 }]));
    await w.as(w.FO, (db) => receivePayment(db, key(), invoiceId, [{ method: "cash", amount: 333_000, cashTendered: 333_000 }]));
    await w.as(w.FO, (db) => closeVisit(db, key(), v));
    return (await w.h.admin.query(`select id from invoice_lines where invoice_id = $1`, [invoiceId])).rows[0].id as string;
  }
  const back = async (line: string) => {
    const { refundAction } = await import("../../src/app/(app)/piutang/actions");
    return act(w.FO, refundAction, { line, amount: "333000", reason: "Tidak cocok", cause: "patient", destination: "balance", agreed: "on" });
  };
  it("a clinic without a consultation in its catalog reads that, not something about a payment method", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    const v = await w.visit(pid, w.A.b1);
    await w.as(w.DOC, (db) => openExam(db, key(), v));
    const { chargeConsultationAction } = await import("../../src/app/(app)/kasir/actions");
    expect((await act(w.FO, chargeConsultationAction, { visit: v })).error).toContain("Katalog");
    expect((await back(await bought())).error).toContain("Katalog");
  });
  it("a clinic that must take VAT before its rules are approved reads that, not that the outcome is unknown", async () => {
    const line = await bought();
    const c = await w.as(w.OWN, (db) => publish(db, { kind: "service", code: "EP-KON" }, {
      name: "Konsultasi", tax_category: "taxable_service", tax_basis: "Jasa", normal_price: 150_000, category: "consultation", prep_min: 0, treatment_min: 15, buffer_min: 0,
      eligibility: [{ role: "doctor", mode: "performs" }],
    } as never, "Layanan baru"));
    if (c.approvalId) await w.as(w.FH, (db) => db.query("select approval_decide($1, true, null)", [c.approvalId]));
    // the profile command itself needs the approved advice, so its guard is off for the seed
    await w.h.admin.query("alter table tax_profile_changes disable trigger tax_profile_changes_guard");
    try {
      await w.h.admin.query(`insert into tax_profile_changes (tenant_id, npwp, is_pkp, pkp_effective_from, reason, command_key, changed_by, changed_as) values ($1, '012345678901234', true, current_date - 30, 'Uji PKP', $2, $3, 'owner')`,
        [w.A.tenantId, key(), w.OWN.staffId]);
    } finally { await w.h.admin.query("alter table tax_profile_changes enable always trigger tax_profile_changes_guard"); }
    expect((await back(line)).error).toContain("PPN");
  });
});
