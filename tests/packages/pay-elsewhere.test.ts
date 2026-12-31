// MW-11 (0483): an instalment of a package, or a debt, of branch PK1 is paid at branch PK2 in one press: the money, its receipt, drawer and method stand at
// PK2, the bill of PK1 is paid from the balance, and the journal books what PK2 owes PK1. Synthetic data (MIG-2).
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const io = vi.hoisted(() => ({ pool: null as unknown, ctx: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined, set: () => undefined, delete: () => undefined }) })); // the remembered drawer (0677)
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw Object.assign(new Error(`redirect ${to}`), { digest: "NEXT_REDIRECT" }); }, notFound: () => { throw new Error("404"); } }));
vi.mock("../../src/modules/org/context/store", () => ({ appPool: async () => io.pool, requestContext: async () => ({ kind: "ok", active: { context: io.ctx } }) }));
process.env.DEPLOY_ENV = "local";
const { ledgerPostingConsumer } = await import("../../src/modules/accounting/ledger/posting");
const { rollforward } = await import("../../src/modules/accounting/subledgers/subledgers");
const { kasirInvoice, getReceipt } = await import("../../src/modules/cashier/kasir/kasir");
const { patientBalance } = await import("../../src/modules/balance/balance");
const { cancelPackage, owedElsewhere, payElsewhere, topUpBalance } = await import("../../src/modules/packages/packages");
const { resolveContext } = await import("../../src/modules/org/identity");
const { changeSetting } = await import("../../src/modules/settings/settings");
const { runOutboxBatch } = await import("../../src/workers/outbox");
const { dayAt, key, packageWorld, why } = await import("./package-world");
const { elsewhereAction } = await import("../../src/app/(app)/kasir/paket-saldo/actions");
type P = import("./package-world").P;

let w: Awaited<ReturnType<typeof packageWorld>>;
let item: string;
const sql = async (q: string, a: unknown[] = []) => (await w.h.admin.query(q, a)).rows;
const owed = (pid: string, by = w.FO2, branch = w.A.b2) => w.as(by, (db) => owedElsewhere(db, pid, branch));
const pay = (by: P, kind: "package" | "receivable", id: string, seen: number, amount: number, k = key(), method: "cash" | "edc" = "cash", branch: string | null = null) =>
  w.as(by, (db) => payElsewhere(db, k, { kind, id, owed: seen }, branch, { method, amount, ...(method === "cash" ? { cashTendered: amount } : {}) }));
async function press(fields: Record<string, string>, by = w.FO2) {
  io.ctx = await resolveContext(w.app, by.acc, { tenantId: by.tenantId, actingRole: by.role, activeBranchId: by.branch } as never);
  const f = new FormData();
  for (const [k, v] of Object.entries({ ctx_t: by.tenantId, ctx_r: by.role, ctx_b: by.branch ?? "", key: key(), ...fields })) f.set(k, v);
  return elsewhereAction({}, f).catch((e: Error) => { if (/^redirect /.test(e.message)) return { go: e.message.slice(9) } as { go?: string; error?: string }; throw e; }) as Promise<{ go?: string; error?: string }>;
}
async function drain() {
  for (let i = 0; i < 20; i++) {
    const [r] = await runOutboxBatch(w.worker, [ledgerPostingConsumer], { worker: "mw11", limit: 200, leaseSeconds: 5 });
    expect(r.failed).toBe(0);
    if (r.done + r.skipped === 0) return;
  }
}
const account = async (k: string, branch: string) => Number((await sql(`select coalesce(sum(l.debit - l.credit), 0) s from journal_lines l join ledger_accounts a on a.tenant_id = l.tenant_id and a.id = l.account_id where a.tenant_id = $1 and a.key = $2 and l.branch_id = $3`, [w.A.tenantId, k, branch]))[0].s);
const cash = () => account("cash_shift", w.A.b2);

beforeAll(async () => {
  w = await packageWorld();
  io.pool = w.app;
  item = await w.packageItem("MW11", 3_000_000, [{ serviceItemId: w.facial, count: 6 }]);
}, 300_000);
afterAll(() => w?.close());

describe("a package of another branch", () => {
  it("is listed, paid once through the form, and both branches, the balance and the books agree", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    const { pkg, invoiceId } = await w.sell(w.FO, pid, item, 1_000_000);
    await w.as(w.FO, (db) => topUpBalance(db, key(), pid, null, { method: "cash", amount: 150_000, cashTendered: 150_000 })); // older balance
    expect(await owed(pid)).toMatchObject([{ kind: "package", id: pkg, branch: "PK1", owed: 2_000_000, least: 0 }]);
    expect(await owed(pid, w.FO, w.A.b1)).toEqual([]); // at its own branch the bill itself is paid
    await drain();
    const before = [await cash(), await account("inter_branch_clearing", w.A.b1), await account("inter_branch_clearing", w.A.b2)];
    const [k, fields] = [key(), { kind: "package", target: pkg, patient: pid, owed: "2000000", method: "cash", amount: "500.000", tendered: "600.000" }];
    const a = await press({ ...fields, key: k });
    expect(a.go).toMatch(new RegExp(`^/kasir/struk/.*pasien=${pid}`));
    expect((await press({ ...fields, key: k })).go).toBe(a.go); // a double press
    expect((await press(fields)).error).toContain("Sisanya baru saja berubah"); // another screen
    const receipt = a.go!.slice(13, 49);
    const r = (await w.as(w.FO2, (db) => getReceipt(db, receipt))) as unknown as { body: string };
    expect(r.body).toContain("Bayar paket Paket MW11\nDijual di PK1\nSisa yang belum dibayar Rp1.500.000");
    expect(r.body).toContain("PK2");
    expect((await w.as(w.FO2, (db) => patientBalance(db, pid))).balance).toBe(150_000); // the older balance is untouched
    expect((await owed(pid))[0].owed).toBe(1_500_000);
    const rows = await sql(`select y.method, y.amount::int, b.code, y.shift_id is not null as in_shift, y.change_given::int as change from payments y join receipts r on r.id = y.receipt_id join branches b on b.id = y.branch_id
                              where r.command_key in ($1, $1 || ':cabang') order by b.code`, [k]);
    expect(rows).toEqual([{ method: "balance", amount: 500_000, code: "PK1", in_shift: false, change: null }, { method: "cash", amount: 500_000, code: "PK2", in_shift: true, change: 100_000 }]);
    // nobody of PK2 has a shift to close at PK1
    expect(await sql(`select 1 from cash_shifts where branch_id = $1 and cashier_id = $2`, [w.A.b1, w.FO2.staffId])).toHaveLength(0);
    await drain();
    expect(await cash() - before[0]).toBe(500_000);
    const [a1, a2] = [await account("inter_branch_clearing", w.A.b1) - before[1], await account("inter_branch_clearing", w.A.b2) - before[2]];
    expect(a1).toBe(350_000); // PK1 gave 150.000 of its own older balance first (oldest first), PK2 owes the rest and keeps 150.000 of the patient
    expect(a1 + a2).toBe(0);
    const f = await w.as(w.FIN, (db) => rollforward(db, { from: dayAt(-1), to: dayAt() }));
    expect(f.checks.receipts.ledger_mismatch).toBe(false);
    expect(await why(w.as(w.FO2, (db) => kasirInvoice(db, invoiceId)))).toContain("ERR_NOT_FOUND"); // the bill of PK1 stays closed to PK2
  });
  it("the page of the patient opens at the other branch and offers it (it said 'not found' for every unpaid package of another branch)", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    const { pkg } = await w.sell(w.FO, pid, item, 1_000_000);
    const { loadPatient } = await import("../../src/app/(app)/kasir/paket-saldo/data");
    for (const by of [w.FO2, w.MGR2, w.FO, w.FIN]) {
      io.ctx = await resolveContext(w.app, by.acc, { tenantId: by.tenantId, actingRole: by.role, activeBranchId: by.branch } as never);
      const d = await loadPatient(pid);
      if (d.kind !== "ok") throw new Error(`${by.role} ${d.kind}`);
      expect(d.p.packages.map((x) => x.id)).toEqual([pkg]);
      expect(d.elsewhere.map((x) => x.id)).toEqual(by.branch === w.A.b2 ? [pkg] : []);
      expect(Object.keys(d.schedules)).toEqual(by.branch === w.A.b2 ? [] : [pkg]); // reminders are set where it was sold
    }
  });
  it("refuses more than owed, a first payment under the DP, its own branch, paylater and a closed package", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    const { pkg } = await w.sell(w.FO, pid, item);
    const [o] = await owed(pid);
    expect(o.owed).toBe(3_000_000);
    expect(o.least).toBeGreaterThan(0);
    expect(await why(pay(w.FO2, "package", pkg, 3_000_000, o.least - 1))).toContain("ERR_MIN_DP_NOT_MET");
    expect(await why(pay(w.FO2, "package", pkg, 3_000_000, 3_000_001))).toContain("overpayment");
    expect(await why(pay(w.FO, "package", pkg, 3_000_000, 3_000_000))).toContain("same_branch");
    expect(await why(w.as(w.FO2, (db) => payElsewhere(db, key(), { kind: "package", id: pkg, owed: 3_000_000 }, null, { method: "paylater", amount: 3_000_000, details: { provider: "Kredivo", reference: "KRD-1" } })))).toContain("elsewhere_method");
    await pay(w.FO2, "package", pkg, 3_000_000, 1_500_000, key(), "edc");
    await w.as(w.OWN, (db) => cancelPackage(db, key(), pkg, "Pasien pindah kota"));
    expect(await owed(pid)).toEqual([]);
    expect(await why(pay(w.FO2, "package", pkg, 1_500_000, 500_000))).toContain("package_closed");
    expect((await w.as(w.FO2, (db) => patientBalance(db, pid))).balance).toBe(1_500_000);
  });
  it("two people at once take the instalment one time; nothing is left on the balance by the loser", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    const { pkg } = await w.sell(w.FO, pid, item, 1_500_000);
    const both = await Promise.all([w.FO2, w.MGR2].map((by) => why(pay(by, "package", pkg, 1_500_000, 750_000))));
    expect(both.sort()).toEqual(["ERR_VERSION_CONFLICT:owed_changed", "ok"]);
    expect((await w.as(w.FO2, (db) => patientBalance(db, pid))).balance).toBe(0);
  });
  it("works with Saldo switched off as a way to pay, and not with a method that is off", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    const { pkg } = await w.sell(w.FO, pid, item, 1_500_000);
    await w.as(w.OWN, (db) => changeSetting(db, { key: "SET-14", branchId: null, value: { metode: ["tunai", "transfer"], provider: "mock", link_jam: 24 }, reason: "Uji" }));
    expect(await why(pay(w.FO2, "package", pkg, 1_500_000, 500_000, key(), "edc"))).toContain("method_disabled");
    await pay(w.FO2, "package", pkg, 1_500_000, 500_000);
    expect((await owed(pid))[0].owed).toBe(1_000_000);
    await w.as(w.OWN, (db) => changeSetting(db, { key: "SET-14", branchId: null, value: { metode: ["tunai", "qris", "edc", "transfer", "saldo"], provider: "mock", link_jam: 24 }, reason: "Uji" }));
  });
  it("a role without the cashier and another clinic get nothing; the owner names the branch", async () => {
    const pid = await w.patient(w.A, w.A.b1);
    const { pkg } = await w.sell(w.FO, pid, item, 1_500_000);
    expect(await why(owed(pid, w.BC, w.A.b1))).toContain("ERR_FORBIDDEN");
    expect(await why(owed(pid, w.BOWN, w.B.b1))).toContain("ERR_NOT_FOUND");
    expect(await why(pay(w.NUR, "package", pkg, 1_500_000, 500_000))).toContain("ERR_FORBIDDEN");
    expect(await why(pay(w.BMGR, "package", pkg, 1_500_000, 500_000))).toContain("ERR_NOT_FOUND");
    expect(await why(pay(w.OWN, "package", pkg, 1_500_000, 500_000))).toContain("ERR_INVALID_INPUT");
    await pay(w.OWN, "package", pkg, 1_500_000, 500_000, key(), "cash", w.A.b2);
  });
});

it("a debt of another branch is paid here and closes there; a write-off that waited is withdrawn", async () => {
  const pid = await w.patient(w.A, w.A.b1);
  const v = await w.visit(pid, w.A.b1);
  const rv = (await sql(`insert into receivables (tenant_id, branch_id, patient_id, visit_id, amount, command_key, created_by, created_as) values ($1, $2, $3, $4, 400000, $5, $6, 'fo_cashier') returning id`,
    [w.A.tenantId, w.A.b1, pid, v, key(), w.FO.staffId]))[0].id as string;
  expect(await owed(pid)).toMatchObject([{ kind: "receivable", id: rv, owed: 400_000 }]);
  const { requestWriteOff } = await import("../../src/modules/cashier/receivables/receivables");
  await w.as(w.FO, (db) => requestWriteOff(db, key(), rv, "Pasien tidak bisa dihubungi"));
  await pay(w.FO2, "receivable", rv, 400_000, 400_000);
  expect((await sql(`select r.state, r.collected_amount::int c, b.code from receivables r join receivable_collections x on x.receivable_id = r.id join branches b on b.id = x.branch_id where r.id = $1`, [rv]))[0]).toEqual({ state: "collected", c: 400_000, code: "PK1" });
  expect((await sql(`select a.state from approvals a where a.subject_id = $1`, [rv]))[0].state).toBe("cancelled");
  expect((await w.as(w.FO2, (db) => patientBalance(db, pid))).balance).toBe(0);
  await drain();
  const f = await w.as(w.FIN, (db) => rollforward(db, { from: dayAt(-1), to: dayAt() }));
  expect(f.checks.receipts.ledger_mismatch).toBe(false);
});
