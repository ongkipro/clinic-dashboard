// VF-5 (0528): the thank-you for bringing a friend. Once the friend's first paid visit is over a task proposes the clinic's standard voucher; one press gives it. Once per
// friend, also after a merge; without the friend's yes neither a task nor a name; money given back takes an unused voucher back; double press, roles, the other clinic.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cancelPayment } from "../../src/modules/cashier/corrections/corrections";
import { decideApproval } from "../../src/modules/approvals/approvals";
import { issueKasirInvoice, openKasirInvoice, receivePayment } from "../../src/modules/cashier/kasir/kasir";
import { requestRefund } from "../../src/modules/cashier/receivables/receivables";
import { publish } from "../../src/modules/catalog/catalog";
import { followupList, updateFollowup } from "../../src/modules/crm/followups/followups";
import { runReferralThanksScan } from "../../src/modules/crm/followups/scan";
import { recordReferral } from "../../src/modules/crm/referrals/referrals";
import { saveItem } from "../../src/modules/inventory/stock";
import { mergePatients } from "../../src/modules/patients/merge/merge";
import { giveVoucher, patientVouchers, thankReferral, thanksText, withdrawVoucher } from "../../src/modules/promo/vouchers";
import { changeSetting } from "../../src/modules/settings/settings";
import { dayAt, key, type P, packageWorld, why } from "../packages/package-world";

let w: Awaited<ReturnType<typeof packageWorld>>;
let CS: P, RO: P, MK: P;
let serum: string;
const V = "ERR_VERSION_CONFLICT:";
const patient = () => w.patient(w.A, w.A.b1);
const refer = async (friend: string, inviter: string, mayKnow = true) => (await w.as(w.FO, (db) => recordReferral(db, key(), { patientId: friend }, { inviterId: inviter, mayKnow }))).referralId!;
const scan = () => runReferralThanksScan(w.worker);
const tasks = async (inviter: string) => (await w.h.admin.query(`select id, source_id, state, outcome, outcome_note, role_queue, branch_id from followups where rule_code = 'referral_thanks' and patient_id = $1 order by created_at, id`, [inviter])).rows;
const list = (by: P, inviter: string) => w.as(by, (db) => followupList(db, "open", "all", "referral_thanks")).then((d) => d.followups.filter((f) => f.patient_id === inviter));
const thank = (by: P, referral: string, k = key()) => w.as(by, (db) => thankReferral(db, k, referral));
const vouchers = (by: P, pid: string) => w.as(by, (db) => patientVouchers(db, pid)).then((d) => d!);
const over = (visit: string) => w.h.admin.query(`update visits set closed_at = clock_timestamp(), closed_by = $2 where id = $1`, [visit, w.FO.staffId]);
/** The friend came and paid; `done`: the visit is over. */
async function paidVisit(pid: string, done = true) {
  const visit = await w.visit(pid, w.A.b1);
  const { invoiceId } = await w.as(w.FO, (db) => openKasirInvoice(db, key(), { patientId: pid, visitId: visit }));
  await w.as(w.FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: serum, quantity: 1 }]));
  const paid = await w.as(w.FO, (db) => receivePayment(db, key(), invoiceId, [{ method: "cash", amount: 1_000_000, cashTendered: 1_000_000 }]));
  if (done) await over(visit);
  const line = (await w.h.admin.query(`select id from invoice_lines where invoice_id = $1`, [invoiceId])).rows[0].id as string;
  return { visit, invoiceId, line, receipt: paid.receipt_id };
}
/** Money given back to the balance: asked by the cashier, approved by the owner, and really paid out. */
async function back(line: string, amount: number) {
  await w.as(w.FO, (db) => requestRefund(db, key(), line, { amount, reason: "Pasien kecewa", destination: "balance" }));
  const r = async () => (await w.h.admin.query(`select state, approval_id from refunds where invoice_line_id = $1 order by requested_at desc limit 1`, [line])).rows[0] as { state: string; approval_id: string };
  if ((await r()).state === "requested") await w.as(w.OWN, async (db) => decideApproval(db, (await r()).approval_id, true));
  expect((await r()).state).toBe("paid");
}

beforeAll(async () => {
  w = await packageWorld();
  CS = await w.person(w.A, "central_cs");
  RO = await w.person(w.A, "records_officer", w.A.b1);
  MK = await w.person(w.A, "marketing");
  const v = await w.as(w.OWN, (db) => publish(db, { kind: "product", code: "TMN-SRM" }, { name: "Serum Teman", tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 1_000_000 } as never, "Produk"));
  serum = v.itemId;
  await w.as(w.PH, (db) => saveItem(db, key(), null, { catalogItemId: serum, unit: "pcs", storage: "ruang", highValue: false, active: true }));
}, 300_000);
afterAll(() => w?.close());

describe("Terima kasih mengajak teman", () => {
  it("the task comes when the paid visit is over; one press gives the standard value and closes it; the same press gives one", async () => {
    const inviter = await patient(), friend = await patient();
    const r = await refer(friend, inviter);
    await scan();
    expect(await tasks(inviter)).toEqual([]); // nobody came yet
    const v = await paidVisit(friend, false);
    await scan();
    expect(await tasks(inviter)).toEqual([]); // still in the clinic
    await over(v.visit);
    await scan();
    await scan();
    expect(await tasks(inviter)).toEqual([expect.objectContaining({ source_id: r, state: "open", role_queue: "cs", branch_id: w.A.b1 })]);
    const row = (await list(w.MGR, inviter))[0];
    expect(row.thanks).toMatchObject({ amount: 100_000, days: 30, friend: expect.any(String) });
    expect((await list(CS, inviter))[0].thanks?.friend).toBe(row.thanks!.friend); // who may already read Diajak oleh
    const k = key();
    const [a, b] = [await thank(w.MGR, r, k), await thank(w.MGR, r, k)];
    expect(b.voucher_id).toBe(a.voucher_id);
    expect(await why(thank(w.OWN, r))).toBe(`${V}referral_thanked`);
    const d = await vouchers(w.MGR, inviter);
    expect(d.vouchers).toEqual([expect.objectContaining({ id: a.voucher_id, amount: 100_000, valid_to: dayAt(30), reason: "Mengajak teman", state: "active" })]);
    expect(await tasks(inviter)).toEqual([expect.objectContaining({ state: "done", outcome: "lainnya", outcome_note: `Voucher ${a.code} diberikan` })]);
    const text = thanksText("Klinik Contoh", d.vouchers[0]);
    expect(text).toContain(a.code);
    expect(text).not.toContain(row.thanks!.friend); // the friend is not named in a message
    await scan();
    expect(await tasks(inviter)).toHaveLength(1);
  });
  it("without the friend's yes: no task, no name, no voucher; the yes taken back closes the task", async () => {
    const inviter = await patient(), friend = await patient();
    const r = await refer(friend, inviter, false);
    await paidVisit(friend);
    await scan();
    expect(await tasks(inviter)).toEqual([]);
    expect((await vouchers(w.MGR, inviter)).friends).toEqual([]);
    expect(await why(thank(w.MGR, r))).toBe(`${V}referral_not_ready`);
    await refer(friend, inviter, true);
    await scan();
    expect(await tasks(inviter)).toEqual([expect.objectContaining({ state: "open" })]);
    await refer(friend, inviter, false);
    expect((await list(w.MGR, inviter))[0].thanks ?? null).toBeNull();
    await scan();
    expect(await tasks(inviter)).toEqual([expect.objectContaining({ state: "dismissed", outcome: "diganti" })]);
  });
  it("money of the visit given back: the unused voucher is taken back and who gave it is told; a part given back changes nothing", async () => {
    const inviter = await patient(), friend = await patient();
    const r = await refer(friend, inviter);
    const v = await paidVisit(friend);
    const g = await thank(w.MGR, r);
    await back(v.line, 400_000);
    expect((await vouchers(w.MGR, inviter)).vouchers[0].state).toBe("active");
    await back(v.line, 600_000);
    expect((await vouchers(w.MGR, inviter)).vouchers[0]).toMatchObject({ id: g.voucher_id, state: "withdrawn" });
    expect((await w.h.admin.query(`select type, recipient_role, branch_id from notifications where subject_id = $1`, [inviter])).rows).toEqual([{ type: "referral_voucher_back", recipient_role: "manager", branch_id: w.A.b1 }]);
    expect((await vouchers(w.MGR, inviter)).friends).toEqual([]);
    expect(await why(thank(w.OWN, r))).toBe(`${V}referral_not_ready`);
  });
  it("a used voucher stays when the money goes back; a cancelled payment takes the open task away", async () => {
    const inviter = await patient(), friend = await patient();
    const v = await (await refer(friend, inviter).then(async (r) => ({ r, v: await paidVisit(friend) })));
    const g = await thank(w.OWN, v.r);
    const { invoiceId } = await w.as(w.FO, (db) => openKasirInvoice(db, key(), { patientId: inviter }));
    await w.as(w.FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: serum, quantity: 1, promoCode: g.code }] as never));
    await back(v.v.line, 1_000_000);
    expect((await vouchers(w.OWN, inviter)).vouchers[0].state).toBe("used");

    const i2 = await patient(), f2 = await patient();
    await refer(f2, i2);
    const p = await paidVisit(f2);
    await scan();
    expect(await tasks(i2)).toEqual([expect.objectContaining({ state: "open" })]);
    const c = await w.as(w.FO, (db) => cancelPayment(db, key(), p.receipt, "Salah tagihan"));
    const ap = (await w.h.admin.query(`select approval_id from payment_cancellations where id = $1`, [c.cancellationId])).rows[0].approval_id as string;
    await w.as(w.MGR, (db) => decideApproval(db, ap, true));
    expect(await tasks(i2)).toEqual([expect.objectContaining({ state: "dismissed" })]);
  });
  it("a package sold at the counter without a visit counts once the friend comes; a product sold without a visit does not", async () => {
    const pkg = await w.packageItem("TMN-PKT", 2_000_000, [{ serviceItemId: w.facial, count: 4 }]);
    const [i1, f1, i2, f2, i3, f3] = [await patient(), await patient(), await patient(), await patient(), await patient(), await patient()];
    for (const [f, i] of [[f1, i1], [f2, i2], [f3, i3]]) await refer(f, i);
    // the same day: sold in Paket & Saldo while the friend is here
    await w.sell(w.FO, f1, pkg, 2_000_000);
    expect((await vouchers(w.MGR, i1)).friends).toEqual([]); // bought, nobody came
    const visit = await w.visit(f1, w.A.b1);
    expect((await vouchers(w.MGR, i1)).friends).toHaveLength(1);
    await scan();
    expect(await tasks(i1)).toEqual([]); // still in the clinic
    await over(visit);
    await scan();
    expect(await tasks(i1)).toEqual([expect.objectContaining({ state: "open" })]);
    expect(await why(refer(f1, i2))).toBe(`${V}referral_not_new`);
    // first visit on a later day: the package counts, a serum does not
    await w.sell(w.FO, f2, pkg, 2_000_000);
    const { invoiceId } = await w.as(w.FO, (db) => openKasirInvoice(db, key(), { patientId: f3 }));
    await w.as(w.FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: serum, quantity: 1 }]));
    await w.as(w.FO, (db) => receivePayment(db, key(), invoiceId, [{ method: "cash", amount: 1_000_000, cashTendered: 1_000_000 }]));
    for (const f of [f2, f3]) await w.visit(f, w.A.b1, "now() + interval '2 days'");
    expect((await vouchers(w.MGR, i2)).friends).toHaveLength(1);
    expect((await vouchers(w.MGR, i3)).friends).toEqual([]);
  });
  it("two records of one friend make one task and one voucher; inviter and friend made one person make none", async () => {
    const inviter = await patient(), friend = await patient(), twin = await patient();
    const ids = [await refer(friend, inviter), await refer(twin, inviter)];
    await w.as(RO, (db) => mergePatients(db, key(), friend, twin, "Dua catatan orang yang sama"));
    await paidVisit(friend);
    await scan();
    expect(await tasks(inviter)).toHaveLength(1);
    await thank(w.MGR, ids[1]); // the other record of the same friend
    expect(await why(thank(w.MGR, ids[0]))).toBe(`${V}referral_thanked`);
    expect(await tasks(inviter)).toEqual([expect.objectContaining({ state: "done" })]);

    const a = await patient(), b = await patient();
    const r = await refer(b, a);
    await paidVisit(b);
    await scan();
    expect(await tasks(a)).toHaveLength(1);
    await w.as(RO, (db) => mergePatients(db, key(), a, b, "Dua catatan orang yang sama"));
    await scan();
    expect(await tasks(a)).toEqual([expect.objectContaining({ state: "dismissed" })]);
    expect(await why(thank(w.OWN, r))).toMatch(/^ERR_NOT_FOUND/);
  });
  it("given or skipped by hand, the task does not come back", async () => {
    const [i1, f1, i2, f2] = [await patient(), await patient(), await patient(), await patient()];
    const r1 = await refer(f1, i1);
    await refer(f2, i2);
    await paidVisit(f1);
    await paidVisit(f2);
    await scan();
    const v = await w.as(w.OWN, (db) => giveVoucher(db, key(), i1, { amount: 250_000, reason: "ajak_teman", referralId: r1, validTo: dayAt(60) }));
    expect(await tasks(i1)).toEqual([expect.objectContaining({ state: "done" })]);
    await w.as(w.OWN, (db) => withdrawVoucher(db, v.voucher_id));
    await w.as(CS, async (db) => updateFollowup(db, key(), (await tasks(i2))[0].id, { action: "dismiss", note: "Sudah diberi hadiah lain" }));
    await scan();
    expect(await tasks(i1)).toHaveLength(1);
    expect(await tasks(i2)).toEqual([expect.objectContaining({ state: "dismissed", outcome: "dilewati" })]);
  });
  it("the standard value is the owner's; above the limit of a manager the owner gives; switched off nothing is proposed", async () => {
    const set = (value: object) => w.as(w.OWN, (db) => changeSetting(db, { key: "SET-52", branchId: null, value: value as never, reason: "Uji nilai" }));
    const inviter = await patient(), friend = await patient();
    const r = await refer(friend, inviter);
    await paidVisit(friend);
    await set({ aktif: true, rupiah: 600_000, hari: 14 });
    expect((await vouchers(w.MGR, inviter)).standard).toEqual({ rupiah: 600_000, hari: 14 });
    expect(await why(thank(w.MGR, r))).toBe("ERR_FORBIDDEN:voucher_limit");
    await set({ aktif: false, rupiah: 600_000, hari: 14 });
    await scan();
    expect(await tasks(inviter)).toEqual([]);
    expect((await vouchers(w.OWN, inviter)).standard).toBeNull();
    expect(await why(thank(w.OWN, r))).toBe(`${V}referral_thanks_off`);
    await set({ aktif: true, rupiah: 600_000, hari: 14 });
    await thank(w.OWN, r);
    expect((await vouchers(w.OWN, inviter)).vouchers[0]).toMatchObject({ amount: 600_000, valid_to: dayAt(14) });
  });
  it("who may not: other roles, the other clinic, a bound connection for the scan", async () => {
    const inviter = await patient(), friend = await patient();
    const r = await refer(friend, inviter);
    await paidVisit(friend);
    await scan();
    for (const p of [w.FO, CS, MK, w.FIN, w.DOC]) expect(await why(thank(p, r))).toMatch(/^ERR_FORBIDDEN/);
    expect(await why(thank(w.BOWN, r))).toMatch(/^ERR_NOT_FOUND/);
    expect(await list(w.BOWN, inviter)).toEqual([]);
    expect(await list(MK, inviter)).toEqual([]);
    expect(await why(w.as(w.OWN, (db) => db.query(`select referral_thanks_scan_tenant($1)`, [w.A.tenantId])))).toMatch(/42501|FORBIDDEN/);
  });
  it("the day of a bill without a visit is the day of its branch: half past midnight in Papua is not yesterday", async () => {
    const pid = await patient(), visit = await w.visit(pid, w.A.b1);
    const { invoiceId } = await w.as(w.FO, (db) => openKasirInvoice(db, key(), { patientId: pid })); // no visit named, like a bill of products only
    await w.as(w.FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: serum, quantity: 1 }]));
    const ask = async (tz: string, checkedIn: string, issued: string) => {
      const c = w.h.admin;
      try { // rolled back: the product cannot move these clocks
        await c.query(`begin; set local session_replication_role = replica; alter table visits disable trigger user; alter table invoices disable trigger user; alter table branches disable trigger user`);
        await c.query(`update branches set timezone = $2 where id = $1`, [w.A.b1, tz]);
        await c.query(`update visits set checked_in_at = $2::timestamp at time zone $3 where id = $1`, [visit, checkedIn, tz]);
        await c.query(`update invoices set visit_id = null, issued_at = $2::timestamp at time zone $3 where id = $1`, [invoiceId, issued, tz]);
        return (await c.query(`select invoice_visit(i) as v from invoices i where i.id = $1`, [invoiceId])).rows[0].v as string | null;
      } finally { await c.query("rollback"); }
    };
    for (const tz of ["Asia/Jakarta", "Asia/Makassar", "Asia/Jayapura"]) {
      expect(await ask(tz, "2026-11-10 00:30", "2026-11-10 10:00"), tz).toBe(visit);
      expect(await ask(tz, "2026-11-11 00:30", "2026-11-10 10:00"), tz).toBeNull();
    }
  });
});
