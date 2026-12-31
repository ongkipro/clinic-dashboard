// MW-2: Isi Saldo and the payment of a Piutang take QRIS and paylater as a bill does, through their forms: the reference is required and pays once, a
// double press pays once, and the drawer count, the payout, the method correction, the receipt, the journal and the way back follow. Synthetic data (MIG-2).
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const io = vi.hoisted(() => ({ pool: null as unknown, ctx: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined, set: () => undefined, delete: () => undefined }) })); // the remembered drawer (0677)
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw Object.assign(new Error(`redirect ${to}`), { digest: "NEXT_REDIRECT" }); }, notFound: () => { throw new Error("404"); } }));
vi.mock("../../src/modules/org/context/store", () => ({ appPool: async () => io.pool, requestContext: async () => ({ kind: "ok", active: { context: io.ctx } }) }));
process.env.DEPLOY_ENV = "local";
const { decideApproval } = await import("../../src/modules/approvals/approvals");
const { settlementDesk } = await import("../../src/modules/accounting/cash/bank");
const { ledgerPostingConsumer } = await import("../../src/modules/accounting/ledger/posting");
const { recordGatewaySettlement, rollforward } = await import("../../src/modules/accounting/subledgers/subledgers");
const { correctMethod } = await import("../../src/modules/cashier/corrections/corrections");
const { getReceipt, issueKasirInvoice, openKasirInvoice, receivePayment } = await import("../../src/modules/cashier/kasir/kasir");
const { payRefund } = await import("../../src/modules/cashier/receivables/receivables");
const { payoutOptions, requestPayout } = await import("../../src/modules/cashier/refunds/refunds");
const { patientBalance } = await import("../../src/modules/balance/balance");
const { publish } = await import("../../src/modules/catalog/catalog");
const { resolveContext } = await import("../../src/modules/org/identity");
const { changeSetting } = await import("../../src/modules/settings/settings");
const { runOutboxBatch } = await import("../../src/workers/outbox");
const { dayAt, key, packageWorld, why } = await import("../packages/package-world");
const { topUpAction } = await import("../../src/app/(app)/kasir/paket-saldo/actions");
const { collectAction } = await import("../../src/app/(app)/piutang/actions");
type P = import("../packages/package-world").P;
type State = { error?: string; ok?: string; receipt?: string; n?: number; fields?: Record<string, string> };

let w: Awaited<ReturnType<typeof packageWorld>>;
let n = 0;
const ref = () => `RRN${Date.now()}${++n}`;
const sql = async (q: string, a: unknown[] = []) => (await w.h.admin.query(q, a)).rows;
async function act(p: P, action: (s: never, f: FormData) => Promise<State>, fields: Record<string, string>): Promise<State & { go?: string }> {
  const context = await resolveContext(w.app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch } as never);
  io.ctx = context;
  const f = new FormData();
  for (const [k, v] of Object.entries({ ctx_t: p.tenantId, ctx_r: p.role, ctx_b: p.branch ?? "", key: key(), ...fields })) f.set(k, v);
  return action({} as never, f).catch((e: Error) => { if (/^redirect /.test(e.message)) return { go: e.message.slice(9) }; throw e; });
}
const topUp = (pid: string, fields: Record<string, string>, by = w.FO) => act(by, topUpAction as never, { patient: pid, ...fields });
const collect = (rv: string, fields: Record<string, string>, by = w.FO) => act(by, collectAction as never, { receivable: rv, ...fields });
/** A debt of the patient on a visit; the conversion itself is tested in tests/cashier/receivables.test.ts. */
async function debt(pid: string, amount: number): Promise<string> {
  const v = (await sql(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`, [w.A.tenantId, w.A.b1, pid, w.FO.staffId]))[0].id;
  return (await sql(`insert into receivables (tenant_id, branch_id, patient_id, visit_id, amount, command_key, created_by, created_as) values ($1, $2, $3, $4, $5, $6, $7, 'fo_cashier') returning id`,
    [w.A.tenantId, w.A.b1, pid, v, amount, key(), w.FO.staffId]))[0].id as string;
}
async function drain() {
  for (let i = 0; i < 20; i++) {
    const [r] = await runOutboxBatch(w.worker, [ledgerPostingConsumer], { worker: "mw2", limit: 200, leaseSeconds: 5 });
    expect(r.failed).toBe(0);
    if (r.done + r.skipped === 0) return;
  }
}
const account = async (k: string) => Number((await sql(`select coalesce(sum(l.debit - l.credit), 0) s from journal_lines l join ledger_accounts a on a.id = l.account_id where a.tenant_id = $1 and a.key = $2`, [w.A.tenantId, k]))[0].s);
/** What waits for its payout per method: the desk, the journal and the sub-ledger say the same. */
async function waiting(): Promise<Record<string, number>> {
  await drain();
  const desk = await w.as(w.FIN, (db) => settlementDesk(db, { from: dayAt(), to: dayAt(), branchId: null }));
  const r = await w.as(w.FIN, (db) => rollforward(db, { from: dayAt(-1), to: dayAt() }));
  expect(r.checks.receipts.ledger_mismatch).toBe(false);
  expect(r.ledgers.gateway_clearing.closing).toBe(await account("gateway_clearing"));
  const open = Object.fromEntries(desk.open.map((o) => [o.method, o.amount]));
  expect(Object.values(open).reduce((a, b) => a + b, 0)).toBe(r.ledgers.gateway_clearing.closing);
  return open;
}
const shift = async (receipt: string, method: string) => (await sql(`select e.payments, e.expected::int from payments y, cash_shift_expected(y.tenant_id, y.shift_id) e where y.receipt_id = $1 and e.method = $2`, [receipt, method]))[0];
const words = async (receipt: string) => ((await w.as(w.FO, (db) => getReceipt(db, receipt))) as unknown as { body: string }).body;

beforeAll(async () => {
  w = await packageWorld();
  io.pool = w.app;
}, 300_000);
afterAll(() => w?.close());

describe("Isi Saldo by QRIS", () => {
  it("needs the reference, pays once with it, and stands at the count, the payout, the receipt and the balance", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    const bad = await topUp(pid, { method: "qris_manual", amount: "500.000", reference: "12" });
    expect(bad.fields?.reference).toContain("Isi nomor referensi QRIS");
    const [r, k] = [ref(), key()];
    const a = await topUp(pid, { method: "qris_manual", amount: "500.000", reference: r, key: k });
    expect(a.ok).toContain("Saldo diisi");
    expect((await topUp(pid, { method: "qris_manual", amount: "500.000", reference: r, key: k })).receipt).toBe(a.receipt); // a double press
    expect((await w.as(w.FO, (db) => patientBalance(db, pid))).balance).toBe(500_000);
    expect((await topUp(pid, { method: "qris_manual", amount: "1.000", reference: r.toLowerCase() })).error).toContain("sudah tercatat untuk pembayaran lain");
    expect(await words(a.receipt!)).toContain(`QRIS (Ref ${r}) Rp500.000`);
    expect(await shift(a.receipt!, "qris_manual")).toEqual({ payments: 1, expected: 500_000 });
    expect((await waiting()).qris_manual).toBe(500_000);
    await w.as(w.FIN, (db) => recordGatewaySettlement(db, key(), { branchId: w.A.b1, method: "qris_manual", settledOn: dayAt(), gross: 500_000, received: 496_500, reference: ref() }));
    expect((await waiting()).qris_manual).toBeUndefined();
  });
  it("the reference of a bill, and of two top-ups at once, pays one time only", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    const { itemId } = await w.as(w.OWN, (db) => publish(db, { kind: "service", code: "MW2-F" }, { name: "Facial MW2", tax_category: "non_object", tax_basis: "Uji", normal_price: 100_000 } as never, "Layanan"));
    const { invoiceId } = await w.as(w.FO, (db) => openKasirInvoice(db, key(), { patientId: pid }));
    await w.as(w.FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId, quantity: 1 }]));
    const used = ref();
    await w.as(w.FO, (db) => receivePayment(db, key(), invoiceId, [{ method: "qris_manual", amount: 100_000, details: { reference: used } }]));
    expect((await topUp(pid, { method: "qris_manual", amount: "100.000", reference: used })).error).toContain("sudah tercatat");
    const same = ref();
    const { topUpBalance } = await import("../../src/modules/packages/packages");
    const both = await Promise.all([1, 2].map(() => why(w.as(w.FO, (db) => topUpBalance(db, key(), pid, null, { method: "qris_manual", amount: 50_000, details: { reference: same } })))));
    expect(both.filter((x) => x === "ok")).toHaveLength(1);
    expect(both.find((x) => x !== "ok")).toContain("qris_reference_used");
  });
  it("Koreksi Metode turns a QRIS top-up into cash; the payout list and the origin of the balance follow", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    const before = (await waiting()).qris_manual ?? 0;
    const a = await topUp(pid, { method: "qris_manual", amount: "200.000", reference: ref() });
    expect((await waiting()).qris_manual).toBe(before + 200_000);
    const pay = (await sql(`select id from payments where receipt_id = $1`, [a.receipt]))[0].id as string;
    const c = await w.as(w.FO, (db) => correctMethod(db, key(), pay, { method: "cash", reason: "Pasien bayar tunai" } as never));
    const ap = (await sql(`select approval_id from payment_method_corrections where id = $1`, [c.correctionId]))[0].approval_id as string;
    await w.as(w.OWN, (db) => decideApproval(db, ap, true));
    expect((await waiting()).qris_manual ?? 0).toBe(before);
    expect((await w.as(w.FO, (db) => payoutOptions(db, pid))).cash).toBe(200_000);
  });
  it("QRIS money goes back by transfer, never from the drawer", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    await topUp(pid, { method: "qris_manual", amount: "300.000", reference: ref() });
    const r = await w.as(w.FO, (db) => requestPayout(db, key(), pid, null, { amount: 300_000, cause: "patient", reason: "Pasien pindah kota", account: { bank: "BCA", holder: "Sari Uji", number: "1234567890" } } as never));
    await w.as(w.OWN, (db) => decideApproval(db, r.approval_id!, true));
    expect(await why(w.as(w.FO, (db) => payRefund(db, key(), r.refund_id, "cash")))).toContain("not_paid_in_cash");
    await w.as(w.FO, (db) => payRefund(db, key(), r.refund_id, "transfer", { reference: "TRF-MW2-1" }));
    expect((await w.as(w.FO, (db) => patientBalance(db, pid))).balance).toBe(0);
    await waiting();
  });
});

describe("paylater", () => {
  it("is refused while the clinic does not take it, and on the balance it goes back through its provider only", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    const later = { method: "paylater", amount: "400.000", provider: "Kredivo" };
    expect((await topUp(pid, { ...later, reference: ref() })).error).toBe("Metode ini dimatikan di Pengaturan › Uang & Kasir.");
    await w.as(w.OWN, (db) => changeSetting(db, { key: "SET-14", branchId: null, value: { metode: ["tunai", "qris", "edc", "transfer", "saldo", "paylater"], provider: "mock", link_jam: 24 }, reason: "Uji paylater" }));
    expect((await topUp(pid, { ...later, provider: "Lain", reference: ref() })).fields?.provider).toBe("Pilih penyedia paylater.");
    const r = ref();
    const a = await topUp(pid, { ...later, reference: r });
    expect(await words(a.receipt!)).toContain(`Paylater Kredivo (Ref ${r}) Rp400.000`);
    expect((await topUp(pid, { ...later, reference: r })).error).toContain("sudah tercatat");
    expect((await waiting()).paylater).toBe(400_000);
    await topUp(pid, { method: "cash", amount: "100.000" });
    const o = await w.as(w.FO, (db) => payoutOptions(db, pid));
    expect([o.paylater, o.cash]).toEqual([400_000, 100_000]);
    // what is used first is the other money; the paylater part is asked first and goes back through the provider
    expect(await why(w.as(w.FO, (db) => requestPayout(db, key(), pid, null, { amount: 500_000, cause: "patient", reason: "Pasien batal" } as never)))).toContain("paylater_saldo_first");
    const q = await w.as(w.FO, (db) => requestPayout(db, key(), pid, null, { amount: 400_000, cause: "patient", reason: "Pasien batal" } as never));
    await w.as(w.OWN, (db) => decideApproval(db, q.approval_id!, true));
    expect(await why(w.as(w.FO, (db) => payRefund(db, key(), q.refund_id, "cash")))).toContain("paylater_back");
    await w.as(w.FO, (db) => payRefund(db, key(), q.refund_id, "paylater", { reference: "KRD-BALIK-1" }));
    expect((await w.as(w.FO, (db) => payoutOptions(db, pid))).paylater ?? 0).toBe(0);
    expect((await waiting()).paylater).toBeUndefined();
  });
});

describe("Piutang by QRIS and paylater", () => {
  it("the reference is required and pays once; the debt, the count, the payout and the receipt follow", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    const rv = await debt(pid, 900_000);
    expect((await collect(rv, { method: "qris_manual", amount: "300.000", reference: "" })).fields?.reference).toContain("Isi nomor referensi QRIS");
    const before = await waiting();
    const [r, k] = [ref(), key()];
    const a = await collect(rv, { method: "qris_manual", amount: "300.000", reference: r, key: k });
    expect(a.ok).toContain("Pembayaran piutang diterima");
    expect((await collect(rv, { method: "qris_manual", amount: "300.000", reference: r, key: k })).receipt).toBe(a.receipt);
    expect((await collect(rv, { method: "qris_manual", amount: "300.000", reference: r })).error).toContain("sudah tercatat");
    expect(await words(a.receipt!)).toContain(`QRIS (Ref ${r}) Rp300.000`);
    expect((await sql(`select collected_amount::int c, state from receivables where id = $1`, [rv]))[0]).toEqual({ c: 300_000, state: "open" });
    const p = ref();
    const last = await collect(rv, { method: "paylater", amount: "600.000", provider: "Atome", reference: p });
    expect(last.go).toMatch(/^\/kasir\/struk\//);
    expect((await sql(`select state from receivables where id = $1`, [rv]))[0].state).toBe("collected");
    const now = await waiting();
    expect([now.qris_manual - (before.qris_manual ?? 0), now.paylater - (before.paylater ?? 0)]).toEqual([300_000, 600_000]);
  });
});
