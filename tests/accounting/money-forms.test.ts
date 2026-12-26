// MW-6: eleven money forms no other test submits, each posted to its own action on the real database, twice with the same key: it answers in words, what it
// writes is written once, and another clinic's form is refused. The rules behind them are tested in the module suites. Synthetic data (MIG-2).
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const io = vi.hoisted(() => ({ pool: null as unknown, ctx: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("next/navigation", () => ({ unstable_rethrow: (e: { digest?: string }) => { if (e?.digest === "NEXT_REDIRECT") throw e; }, redirect: (to: string) => { throw Object.assign(new Error(`redirect ${to}`), { digest: "NEXT_REDIRECT" }); }, notFound: () => { throw new Error("404"); } }));
vi.mock("../../src/modules/org/context/store", () => ({ appPool: async () => io.pool, requestContext: async () => ({ kind: "ok", active: { context: io.ctx } }) }));
process.env.DEPLOY_ENV = "local";
const { issueKasirInvoice, openKasirInvoice, receivePayment } = await import("../../src/modules/cashier/kasir/kasir");
const { publish } = await import("../../src/modules/catalog/catalog");
const { saveExpenseCategory } = await import("../../src/modules/expenses/expenses");
const { resolveContext } = await import("../../src/modules/org/identity");
const { runPackageExpiryScan } = await import("../../src/modules/packages/expiry");
const { cancelPackage, setPackageContents } = await import("../../src/modules/packages/packages");
const { balanceVat } = await import("../../src/modules/tax/balance-vat");
const { setTaxProfile } = await import("../../src/modules/tax/tax");
const { correctRecordPerformer } = await import("../../src/modules/treatment/performer");
const { signGate } = await import("../support/gate");
const { stepUpForTests } = await import("../support/step-up");
const { dayAt, key, packageWorld } = await import("../packages/package-world");
const ext = await import("../../src/app/(app)/kasir/paket-saldo/extension-actions");
const session = await import("../../src/app/(app)/kasir/paket-saldo/koreksi-sesi/actions");
const method = await import("../../src/app/(app)/kasir/struk/[receiptId]/koreksi/actions");
const routine = await import("../../src/app/(app)/keuangan/biaya-rutin/actions");
const pajak = await import("../../src/app/(app)/keuangan/pajak/actions");
const komisi = await import("../../src/app/(app)/komisi/actions");
type P = import("../packages/package-world").P;
type Fields = Record<string, string>;
type Said = { ok?: string; error?: string; go?: string };

let w: Awaited<ReturnType<typeof packageWorld>>;
let DOC2: P; let BFIN: P; let BFO: P;
let package5: string;
const STEP = stepUpForTests();
const sql = async (q: string, a: unknown[] = []) => (await w.h.admin.query(q, a)).rows;
async function act(p: P, action: unknown, fields: Fields): Promise<Said> {
  io.ctx = await resolveContext(w.app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch } as never);
  const f = new FormData();
  for (const [k, v] of Object.entries({ ctx_t: p.tenantId, ctx_r: p.role, ctx_b: p.branch ?? "", key: key(), ...fields })) f.set(k, v);
  return (action as (s: object, f: FormData) => Promise<Said>)({}, f).catch((e: Error) => { if (/^redirect /.test(e.message)) return { go: e.message.slice(9) }; throw e; });
}
/** Refused for another clinic, then the same press twice: the same answer both times and `count` rows, no more. `again` where a second press cannot be a replay. */
async function twice(p: P, other: P, action: unknown, fields: Fields, ok: RegExp, count: () => Promise<number>, again?: RegExp) {
  const before = await count();
  const no = await act(other, action, fields);
  expect(no.ok ?? no.go, "another clinic").toBeUndefined();
  expect(no.error).toMatch(/\.$/);
  expect(await count(), "another clinic wrote").toBe(before);
  const f = { ...fields, key: key() };
  const one = await act(p, action, f);
  expect(one.ok ?? one.go ?? one.error).toMatch(ok);
  expect(one.error).toBeUndefined();
  expect(await count()).toBe(before + 1);
  const two = await act(p, action, f);
  expect(two.ok ?? two.go ?? two.error).toMatch(again ?? ok);
  expect(await count(), "a second press wrote again").toBe(before + 1);
}
const n = (q: string, ...a: unknown[]) => async () => Number((await sql(q, a))[0].n);

const cash = (amount: number) => ({ method: "cash", amount, cashTendered: amount });
async function bill(pid: string, item: string, pay: object[]) {
  const { invoiceId } = await w.as(w.FO, (db) => openKasirInvoice(db, key(), { patientId: pid }));
  await w.as(w.FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: item, quantity: 1 }]));
  await w.as(w.FO, (db) => receivePayment(db, key(), invoiceId, pay as never));
  return (await sql(`select id from packages where invoice_id = $1`, [invoiceId]))[0]?.id as string;
}

beforeAll(async () => {
  w = await packageWorld();
  io.pool = w.app;
  DOC2 = await w.person(w.A, "doctor", w.A.b1); BFIN = await w.person(w.B, "finance"); BFO = await w.person(w.B, "fo_cashier", w.B.b1);
  package5 = await w.packageItem("MW6-5", 5_000_000, [{ serviceItemId: w.facial, count: 5 }]);
}, 300_000);
afterAll(() => w?.close());

describe("package forms", () => {
  it("restores an expired package", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    const { pkg } = await w.sell(w.FO, pid, package5, 5_000_000);
    await w.backdate(pkg, 60);
    await w.setEnd(pkg, `${dayAt(-1)} 12:00:00`);
    await runPackageExpiryScan(w.worker);
    await twice(w.MGR, w.BMGR, ext.restoreAction, { package: pkg, from: dayAt(-20), until: dayAt(-11), sessions: "5", value: "5000000", reason: "Cabang tutup karena renovasi" },
      /^5 sesi dipulihkan dari saldo Rp5\.000\.000\. Berlaku sampai /, n(`select count(*) n from packages where restored_from_id = $1`, pkg));
    expect(await w.balance(pid)).toBe(0);
  });
  it("asks, answers and decides the correction of a session", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    const { pkg } = await w.sell(w.FO, pid, package5, 5_000_000);
    const { sessionId } = await w.perform(pid, pkg);
    await twice(w.FO, BFO, session.requestReversalAction, { session: sessionId, reason: "Sesi tercatat pada pasien yang salah" },
      /^Permintaan terkirim\. Menunggu jawaban/, n(`select count(*) n from package_session_reversals where session_id = $1`, sessionId));
    const reversal = (await sql(`select id from package_session_reversals where session_id = $1`, [sessionId]))[0].id as string;
    const state = (s: string) => n(`select count(*) n from package_session_reversals where id = $1 and state = $2`, reversal, s);
    expect((await act(w.DOC, session.answerReversalAction, { reversal, answer: "yes", reason: "" })).error).toBe("Tulis alasan (3 sampai 500 huruf).");
    await twice(w.DOC, BFIN, session.answerReversalAction, { reversal, answer: "yes", reason: "Saya tidak merawat pasien ini" }, /^Jawaban tersimpan\. Menunggu keputusan Owner\.$/, state("confirmed"));
    await twice(w.OWN, w.BOWN, session.decideReversalAction, { reversal, decision: "approve", reason: "" }, /^Sesi dikoreksi\. Satu sesi pengganti kembali ke paket\.$/, state("approved"));
    expect((await w.sessions(pkg)).filter((s) => s.state === "available")).toHaveLength(5);
  });
});

describe("method correction", () => {
  it("is asked once and withdrawn once", async () => {
    const { itemId } = await w.as(w.OWN, (db) => publish(db, { kind: "service", code: "MW6-S" }, { name: "Layanan MW6", tax_category: "non_object", tax_basis: "Uji", normal_price: 100_000 } as never, "Layanan"));
    const pid = await w.patient(w.A, w.A.b1);
    await bill(pid, itemId, [cash(100_000)]);
    const payment = (await sql(`select y.id from payments y join invoices i on i.id = y.invoice_id where i.patient_id = $1`, [pid]))[0].id as string;
    const fields = { payment, method: "qris_manual", reference: `RRN${Date.now()}`, reason: "Pasien bayar lewat QRIS" };
    expect((await act(w.FO, method.correctMethodAction, { ...fields, reference: "12" })).error).toMatch(/^Isi nomor referensi QRIS/);
    expect((await act(w.FO, method.correctMethodAction, { ...fields, reference: "A".repeat(65) })).error).toMatch(/^Isi nomor referensi QRIS/); // refused, not cut to 60
    await twice(w.FO, BFO, method.correctMethodAction, fields, /^Koreksi diajukan\./, n(`select count(*) n from payment_method_corrections where payment_id = $1`, payment));
    const approval = (await sql(`select approval_id a from payment_method_corrections where payment_id = $1`, [payment]))[0].a as string;
    await twice(w.FO, BFO, method.withdrawCorrectionAction, { approval }, /^Pengajuan ditarik\./, n(`select count(*) n from approvals where id = $1 and state <> 'pending'`, approval), /\.$/);
    expect(await sql(`select method from payments_now where id = $1`, [payment])).toEqual([{ method: "cash" }]);
  });
});

describe("recurring cost", () => {
  it("is added, confirmed for a month and marked without a cost for the next", async () => {
    const category = (await w.as(w.FIN, (db) => saveExpenseCategory(db, key(), null, { name: "Sewa MW6" }))).categoryId;
    const [y, m] = dayAt().split("-").map(Number);
    const month = (by: number) => new Date(Date.UTC(y, m - 1 + by, 1)).toISOString().slice(0, 7);
    await twice(w.FIN, BFIN, routine.saveAction, { pick_branch: "1", branch: w.A.b1, category, name: "Sewa ruko MW6", amount: "5000000", day: "1", first_month: month(-1), last_month: "" },
      /^Biaya rutin ditambahkan\.$/, n(`select count(*) n from routine_costs where name = 'Sewa ruko MW6'`));
    const cost = (await sql(`select id from routine_costs where name = 'Sewa ruko MW6'`))[0].id as string;
    await twice(w.FIN, BFIN, routine.confirmAction, { cost, month: month(-1), branch: w.A.b1, amount: "5100000", date: dayAt(), funding: "bank", description: "Sewa ruko" },
      /^Biaya dicatat\.$/, n(`select count(*) n from expenses where tenant_id = $1 and amount = 5100000`, w.A.tenantId));
    await twice(w.FIN, BFIN, routine.skipAction, { cost, month: month(0), branch: w.A.b1, reason: "Bulan ini gratis dari pemilik gedung" },
      /^Bulan ini ditandai tanpa biaya\.$/, n(`select count(*) n from routine_cost_months where cost_id = $1 and expense_id is null`, cost));
  });
});

describe("performer correction", () => {
  it("is asked once after the record was corrected", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    const { pkg } = await w.sell(w.FO, pid, package5, 5_000_000);
    const { executionId } = await w.perform(pid, pkg);
    await w.as(w.DOC, (db) => correctRecordPerformer(db, key(), executionId, DOC2.staffId, "Salah pilih nama", STEP));
    await twice(w.MGR, w.BMGR, komisi.correctPerformerAction, { execution: executionId, staff: DOC2.staffId, reason: "Sesuai rekam medis" },
      /^Diajukan\. Komisi pindah setelah disetujui di Persetujuan\.$/, n(`select count(*) n from commission_performer_corrections where execution_id = $1`, executionId));
  });
});

describe("VAT of a balance used for something exempt", () => {
  it("is decided once", async () => {
    const item = async (kind: string, code: string, price: number) => {
      const v = await w.as(w.OWN, (db) => publish(db, { kind: "package", code }, { name: `Paket ${code}`, tax_category: kind, tax_basis: "Dasar uji", normal_price: price } as never, "Paket"));
      await w.as(w.OWN, (db) => setPackageContents(db, key(), v.versionId, [{ serviceItemId: w.facial, count: 1 }]));
      return v.itemId;
    };
    const [taxed, exempt] = [await item("taxable_service", "MW6-TX", 1_110_000), await item("exempt_medical", "MW6-EX", 500_000)];
    await signGate(w.as, "tax_advice", w.FIN, w.OWN, "2026-12-01");
    const guards = [["tax_profile_changes", "tax_profile_changes_guard"], ["tenants", "tenants_tax_guard"]];
    for (const [t, g] of guards) await sql(`alter table ${t} disable trigger ${g}`);
    await w.as(w.OWN, (db) => setTaxProfile(db, key(), { isPkp: true, pkpEffectiveFrom: dayAt(1), npwp: "012345678901234", reason: "PKP" }));
    await sql(`update tax_profile_changes set pkp_effective_from = $2::date - 40, changed_at = now() - interval '45 days' where tenant_id = $1`, [w.A.tenantId, dayAt()]);
    await sql(`update tenants set pkp_effective_from = $2::date - 40 where id = $1`, [w.A.tenantId, dayAt()]);
    for (const [t, g] of guards) await sql(`alter table ${t} enable always trigger ${g}`);
    await signGate(w.as, "balance_vat_rule", w.FIN, w.OWN, "2026-12-24");
    const pid = await w.patient(w.A, w.A.b1);
    const pkg = await bill(pid, taxed, [cash(1_110_000)]);
    await w.as(w.MGR, (db) => cancelPackage(db, key(), pkg, "Pasien pindah kota"));
    await bill(pid, exempt, [{ method: "balance", amount: 500_000 }]);
    const id = (await w.as(w.FIN, balanceVat)).pending[0].id;
    expect((await act(w.FIN, pajak.balanceVatAction, { id, decision: "", reason: "Pembetulan SPT" })).error).toBe("Pilih salah satu keputusan.");
    await twice(w.FIN, BFIN, pajak.balanceVatAction, { id, decision: "lowered", reason: "Pembetulan SPT Desember" }, /^Dicatat\. PPN keluaran turun bulan ini/,
      n(`select count(*) n from balance_vat_moves where settles_id = $1`, id));
  });
});
