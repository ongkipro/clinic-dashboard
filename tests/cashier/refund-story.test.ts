// AU-money-9 to 14, 22 (0573): a refund and a void say who did each step; the list of refunds has states, a search and pages of 50; what Batalkan Item moved to
// another item is not a refund; a payment that opens a shift says so; the paper the patient signs. Synthetic data (MIG-2).
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { decideApproval } from "../../src/modules/approvals/approvals";
import { withTakenFloat } from "../../src/modules/accounting/cash/cash";
import { issueKasirInvoice, kasirInvoice, openKasirInvoice, receivePayment, requestVoid } from "../../src/modules/cashier/kasir/kasir";
import { payRefund, refundPicks, requestRefund } from "../../src/modules/cashier/receivables/receivables";
import { refundDetail, refundList, refundsToPay, type RefundListState, takeOffLine, withdrawRefund } from "../../src/modules/cashier/refunds/refunds";
import { hasProof, refundProofLines } from "../../src/app/(app)/piutang/refund-proof";
import { refundState } from "../../src/app/(app)/piutang/refund-model";
import { receiptZone } from "../../src/app/(app)/kasir/data";
import { code, key, type P, type PackageWorld, packageWorld, why } from "../packages/package-world";

vi.mock("server-only", () => ({}));
let w: PackageWorld; let BFO: P; let AP: P; let ADA: string;
const rows = async (q: string, a: unknown[] = []) => (await w.h.admin.query(q, a)).rows;
/** Two treatments of one visit: Rp600.000 and Rp1.200.000. */
async function bill(pid: string, amount: number, items = [w.facial], by = w.FO) {
  const v = await w.visit(pid, by.branch!);
  const { invoiceId } = await w.as(by, (db) => openKasirInvoice(db, key(), { patientId: pid, visitId: v }));
  await w.as(by, (db) => issueKasirInvoice(db, key(), invoiceId, items.map((itemId) => ({ itemId, quantity: 1 }))));
  if (amount) await w.as(by, (db) => receivePayment(db, key(), invoiceId, [{ method: "cash", amount, cashTendered: amount }]));
  const line = Object.fromEntries((await rows(`select id, item_id from invoice_lines where invoice_id = $1`, [invoiceId])).map((l) => [l.item_id, l.id])) as Record<string, string>;
  return { invoiceId, line };
}
const ask = (line: string, amount = 600_000) => w.as(w.FO, (db) => requestRefund(db, key(), line, { amount, destination: "cash", reason: "Alat rusak", cause: "clinic" }));
const decide = (id: string | null, yes: boolean, reason: string) => w.as(w.OWN, (db) => decideApproval(db, id!, yes, reason));
const list = (by: P, o: Parameters<typeof refundList>[1] = {}) => w.as(by, (db) => refundList(db, o));
const name = async (p: P) => (await rows(`select display_name n from staff where id = $1`, [p.staffId]))[0].n as string;

beforeAll(async () => {
  w = await packageWorld();
  BFO = await w.person(w.B, "fo_cashier", w.B.b1); AP = await w.person(w.A, "admin_pusat");
  ADA = await w.patient(w.A, w.A.b1, "Ada Ceritawati");
}, 300_000);
afterAll(() => w?.close());

describe("who did what", () => {
  it("a paid refund names the person and the role of every step; the auditor reads names without the words", async () => {
    const b = await bill(ADA, 600_000);
    const r = await ask(b.line[w.facial]);
    expect(await w.as(w.FO, (db) => refundDetail(db, r.refund_id))).toMatchObject({ state: "requested", requested_by: { name: await name(w.FO), role: "fo_cashier" }, decision: null, paid_by: null });
    await decide(r.approval_id, true, "Sesuai aturan");
    expect([await w.as(w.FO, (db) => refundsToPay(db, null)), await w.as(w.FO2, (db) => refundsToPay(db, null)), await w.as(w.OWN, (db) => refundsToPay(db, w.A.b1)), await w.as(w.OWN, (db) => refundsToPay(db, w.A.b2)), await w.as(BFO, (db) => refundsToPay(db, null))]).toEqual([1, 0, 1, 0, 0]);
    await w.as(w.FO, (db) => payRefund(db, key(), r.refund_id, "transfer", { bank: "BCA", reference: "TRF-77" }));
    expect(await w.as(w.FO, (db) => refundsToPay(db, null))).toBe(0);
    const f = await w.as(w.MGR, (db) => refundDetail(db, r.refund_id));
    expect(f).toMatchObject({ state: "paid", decision: { by: { name: await name(w.OWN), role: "owner" }, state: "approved", reason: "Sesuai aturan" }, paid_by: { name: await name(w.FO), role: "fo_cashier" }, paid_reference: "TRF-77", covered: 0 });
    expect(await w.as(w.AU, (db) => refundDetail(db, r.refund_id))).toMatchObject({ reason: null, decision: { by: { role: "owner" }, reason: null }, paid_reference: null, paid_by: { role: "fo_cashier" } });
    for (const by of [w.FO2, BFO]) expect(await code(w.as(by, (db) => refundDetail(db, r.refund_id)))).toBe("ERR_NOT_FOUND");
    // the paper: nothing about the treatment, room for the signature, only for money the clinic hands over
    expect(hasProof(f)).toBe(true);
    const paper = refundProofLines(f, { clinic: "Klinik Uji", branch: "PK1", when: () => "1 Jan 2027, 10.00 WIB", rp: (n) => `Rp${n}` }).join("\n");
    expect(paper).toMatch(/Klinik Uji\nPK1[\s\S]*Bukti Pengembalian Uang\nAda Ceritawati · RM-[\s\S]*Total dikembalikan {2}Rp600000\nCara: Transfer\nNo\. referensi: TRF-77\nDibayar oleh Staf \d+, FO\/Kasir[\s\S]*Nama dan tanda tangan$/);
    expect(paper).not.toContain("Facial");
    for (const paid_method of ["paylater", "voucher"] as const) expect(hasProof({ ...f, paid_method })).toBe(false);
    expect(hasProof({ ...f, destination: "balance" })).toBe(false);
  });
  it("a refused one keeps the reason, a withdrawn one the person; the same press twice changes nothing", async () => {
    const no = await ask((await bill(ADA, 600_000)).line[w.facial]);
    await decide(no.approval_id, false, "Barang masih dipakai");
    const f = await w.as(w.FO, (db) => refundDetail(db, no.refund_id));
    expect([f.decision?.reason, refundState(f).label]).toEqual(["Barang masih dipakai", "Ditolak"]);
    const back = await ask((await bill(ADA, 600_000)).line[w.facial]);
    await decide(back.approval_id, true, "Setuju");
    for (const by of [w.FO2, BFO]) expect(await code(w.as(by, (db) => withdrawRefund(db, key(), back.refund_id)))).toBe("ERR_NOT_FOUND");
    expect(await code(w.as(w.AU, (db) => withdrawRefund(db, key(), back.refund_id)))).toBe("ERR_FORBIDDEN");
    await w.as(w.MGR, (db) => withdrawRefund(db, key(), back.refund_id));
    const g = await w.as(w.FO, (db) => refundDetail(db, back.refund_id));
    expect(g).toMatchObject({ state: "failed", failure_code: "withdrawn", withdrawn_by: { name: await name(w.MGR), role: "manager" } });
    expect(refundState(g).label).toBe("Ditarik");
    await w.as(w.FO, (db) => withdrawRefund(db, key(), back.refund_id)); // a second press by somebody else
    expect(await w.as(w.FO, (db) => refundDetail(db, back.refund_id))).toMatchObject({ withdrawn_at: g.withdrawn_at, withdrawn_by: { role: "manager" } });
  });
  it("a refused void says who refused it and why", async () => {
    const b = await bill(ADA, 0);
    const { approvalId } = await w.as(w.FO, (db) => requestVoid(db, key(), b.invoiceId, "Salah pasien"));
    expect((await w.as(w.FO, (db) => kasirInvoice(db, b.invoiceId))).void).toMatchObject({ state: "pending", requested_by: { role: "fo_cashier" }, decided_by: null });
    await w.as(w.MGR, (db) => decideApproval(db, approvalId, false, "Tagihannya benar"));
    expect((await w.as(w.FO, (db) => kasirInvoice(db, b.invoiceId))).void).toMatchObject({ state: "rejected", reason: "Salah pasien", decided_by: { name: await name(w.MGR), role: "manager" }, decision_reason: "Tagihannya benar" });
    expect((await w.as(w.AU, (db) => kasirInvoice(db, b.invoiceId))).void).toMatchObject({ reason: null, decision_reason: null, decided_by: { role: "manager" } });
  });
});

describe("money that went on to another item (AU-money-13, 22)", () => {
  it("is told as such, and the total to refund from leaves the item out", async () => {
    const pid = await w.patient(w.A, w.A.b1, "Bela Pindahan");
    const b = await bill(pid, 900_000, [w.facial, w.laser]); // 300.000 on the facial, 600.000 on the laser
    await w.as(w.FO, (db) => takeOffLine(db, key(), b.line[w.facial], { quantity: 1, cause: "patient", reason: "Pasien batal" }));
    const [r] = (await list(w.FO, { query: "pindahan" })).rows;
    expect(r).toMatchObject({ state: "paid", destination: "balance", amount: 300_000, covered: 300_000 });
    expect([refundState(r).label, (await w.as(w.FO, (db) => refundDetail(db, r.id))).covered]).toEqual(["Dipindah", 300_000]);
    const pick = (await w.as(w.FO, (db) => refundPicks(db, "pindahan")))[0];
    expect(pick.total).toBe(1_200_000); // not 1.800.000
  });
});

describe("the list of refunds (AU-money-14)", () => {
  it("60 rows: what waits first, then the newest, 50 a page; states and search count the same", async () => {
    const before = await list(w.OWN);
    const [src] = await rows(`select * from refunds where state = 'paid' and tenant_id = $1 and destination = 'cash' limit 1`, [w.A.tenantId]);
    const cols = Object.keys(src).filter((c) => !["id", "command_key", "requested_at", "pay_key", "approval_id"].includes(c)).map((c) => `"${c}"`).join(", ");
    const open = await ask((await bill(ADA, 600_000)).line[w.facial]);
    const c = w.h.admin;
    try { // copies of a finished refund: the list only reads them
      await c.query(`set session_replication_role = replica`);
      await c.query(`alter table refunds disable trigger refunds_guard`); // it is always on, and takes no copy of an approval
      await c.query(`insert into refunds (id, command_key, pay_key, approval_id, requested_at, ${cols}) select uuid_generate_v7(), 'salinan-' || g, 'salinan-bayar-' || g, uuid_generate_v7(), requested_at - make_interval(days => g), ${cols} from refunds, generate_series(1, 60) g where id = $1`, [src.id]);
    } finally { await c.query(`alter table refunds enable always trigger refunds_guard`); await c.query(`reset session_replication_role`); }
    const one = await list(w.OWN);
    expect([one.total, one.rows.length, one.rows[0].id, one.open_since.length]).toEqual([before.total + 61, 50, open.refund_id, 1]);
    const two = await list(w.OWN, { page: 2 });
    expect(two.rows).toHaveLength(before.total + 11);
    expect(new Set([...one.rows, ...two.rows].map((x) => x.id)).size).toBe(before.total + 61);
    const at = one.rows.slice(1).map((x) => x.requested_at);
    expect(at).toEqual([...at].sort((a, b) => Date.parse(b) - Date.parse(a)));
    const per = await Promise.all((["requested", "approved", "paid", "failed"] as RefundListState[]).map(async (state) => (await list(w.OWN, { state })).total));
    expect(per.reduce((a, b) => a + b, 0)).toBe(one.total);
    expect((await list(w.OWN, { state: "failed" })).rows.map((x) => refundState(x).label).sort()).toEqual(["Ditarik", "Ditolak"]);
    expect((await list(w.OWN, { query: "ceritawati" })).total).toBe(one.total - 1);
    expect((await list(w.OWN, { query: one.rows[0].invoice!.toLowerCase() })).rows.map((x) => x.id)).toEqual([open.refund_id]);
    expect((await list(w.OWN, { page: 9 })).rows).toEqual([]);
  });
  it("another branch and clinic read nothing; the auditor without names and by number only; wrong roles and words are refused", async () => {
    for (const by of [w.FO2, BFO]) expect(await list(by)).toMatchObject({ total: 0, rows: [], open_since: [], to_pay: 0 });
    expect(await code(list(w.FO, { branchId: w.A.b2 }))).not.toBe("ok");
    expect((await list(w.OWN, { branchId: w.A.b2 })).total).toBe(0);
    expect(await code(list(w.OWN, { branchId: w.B.b1 }))).toBe("ERR_NOT_FOUND");
    const seen = await list(w.AU);
    expect(seen.rows.every((x) => x.patient?.name === null)).toBe(true);
    expect([(await list(w.AU, { query: "ceritawati" })).total, (await list(w.AU, { query: seen.rows[0].invoice! })).total]).toEqual([0, 1]);
    for (const by of [w.DOC, w.PH, AP]) expect(await code(list(by))).toBe("ERR_FORBIDDEN");
    for (const o of [{ query: "a" }, { query: "x".repeat(81) }, { state: "lain" as RefundListState }]) expect(await why(list(w.FO, o))).toBe("ERR_INVALID_INPUT:refund_list");
  });
});

describe("a payment without a shift (AU-money-12)", () => {
  it("says once that it opened one in the name of who took the money", async () => {
    const pay = async (by: P) => {
      const b = await bill(ADA, 0, [w.facial], { ...w.FO });
      return w.as(by, (db) => withTakenFloat(db, () => receivePayment(db, key(), b.invoiceId, [{ method: "cash", amount: 600_000, cashTendered: 600_000 }])));
    };
    const first = await pay(w.MGR);
    expect(first).toMatchObject({ taken: null, opened: { amount: 0 } });
    expect((await rows(`select cashier_id, auto_opened from cash_shifts where id = $1`, [first.opened!.shift]))[0]).toEqual({ cashier_id: w.MGR.staffId, auto_opened: true });
    expect((await pay(w.MGR)).opened).toBeNull();
    expect((await pay(w.FO)).opened).toBeNull(); // the front office already has a drawer open
  });
});

describe("branches in different zones", () => {
  it("a refund and a receipt say the zone of their own branch, to the front office as to the Owner", async () => {
    const b = await bill(await w.patient(w.A, w.A.b1, "Citra Zona"), 600_000);
    const open = await ask(b.line[w.facial]);
    const [{ id: receipt }] = await rows(`select id from receipts where invoice_id = $1`, [b.invoiceId]);
    const [{ timezone: was }] = await rows(`select timezone from branches where id = $1`, [w.A.b1]);
    await rows(`update branches set timezone = 'Asia/Jayapura' where id = $1`, [w.A.b1]);
    try {
      for (const by of [w.FO, w.OWN, w.AU]) {
        expect((await list(by, { state: "requested" })).rows.find((x) => x.id === open.refund_id)?.timezone, by.role).toBe("Asia/Jayapura");
        expect(await w.as(by, (db) => receiptZone(db, receipt)), by.role).toBe("Asia/Jayapura");
      }
      expect(await w.as(BFO, (db) => receiptZone(db, receipt))).toBe("Asia/Jakarta"); // another clinic: nothing found
    } finally { await rows(`update branches set timezone = $2 where id = $1`, [w.A.b1, was]); }
  });
});
