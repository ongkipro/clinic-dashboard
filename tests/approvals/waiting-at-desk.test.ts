// PIM-01 (0675): a request that keeps a patient or the cashier waiting rings who decides it, ends with the answer, stands first in Persetujuan, is named on the bill,
// and can be taken back by who asked. Every request goes through its real command. Synthetic data (MIG-2).
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cancelApproval, decideApproval, requestApproval } from "../../src/modules/approvals/approvals";
import { DESK_TYPES, waitingOnBill } from "../../src/modules/approvals/desk";
import { APPROVAL_TYPES, listInbox } from "../../src/modules/approvals/inbox";
import { cancelPayment, correctMethod } from "../../src/modules/cashier/corrections/corrections";
import { issueKasirInvoice, openKasirInvoice, receivePayment, requestVoid } from "../../src/modules/cashier/kasir/kasir";
import { requestRefund } from "../../src/modules/cashier/receivables/receivables";
import { openShift, submitShiftCount } from "../../src/modules/cashier/shifts/shifts";
import { changeSetting } from "../../src/modules/settings/settings";
import { code, key, type P, type PackageWorld, packageWorld } from "../packages/package-world";

let w: PackageWorld;
let FOB: P; // a colleague at the same desk
const PRICE = 600_000;
const sql = async (q: string, a: unknown[] = []) => (await w.h.admin.query(q, a)).rows;
const notices = (approval: string) => sql(`select recipient_role role, branch_id branch, settled_at is not null ended from notifications where type = 'approval_waiting_now' and subject_id = $1`, [approval]);
const rang = async (approval: string) => (await notices(approval)).map((x) => [x.role, x.branch]);
const bill = async (by: P, discount = 0) => {
  const pid = await w.patient(w.A, by.branch!);
  const { invoiceId } = await w.as(by, (db) => openKasirInvoice(db, key(), { patientId: pid }));
  const k = key();
  const issue = () => w.as(by, (db) => issueKasirInvoice(db, k, invoiceId, [{ itemId: w.facial, quantity: 1, ...(discount ? { discount, why: { reason: "hadiah" as const, note: "Hadiah rahasia" } } : {}) }]));
  await issue();
  const l = (await sql(`select id, discount_approval_id from invoice_lines where invoice_id = $1`, [invoiceId]))[0];
  return { invoiceId, line: l.id as string, approval: l.discount_approval_id as string, issue };
};
const paid = async (by: P, tender: object = { method: "cash", amount: PRICE, cashTendered: PRICE }) => {
  const b = await bill(by);
  await w.as(by, (db) => receivePayment(db, key(), b.invoiceId, [tender] as never));
  const r = (await sql(`select r.id, (select y.id from payments y where y.receipt_id = r.id limit 1) payment from receipts r where r.invoice_id = $1`, [b.invoiceId]))[0];
  return { ...b, receipt: r.id as string, payment: r.payment as string };
};
const voided = async (by: P) => { const b = await bill(by); return { ...b, approval: (await w.as(by, (db) => requestVoid(db, key(), b.invoiceId, "Salah pasien"))).approvalId }; };
const counted = async (by: P, off: number) => {
  const { shiftId } = await w.as(by, (db) => openShift(db, key(), { openingFloat: 200_000 }));
  const { countId } = await w.as(by, (db) => submitShiftCount(db, key(), shiftId, { countedCash: 200_000 - off, reason: "Kembalian salah hitung" })) as { countId: string };
  return (await sql(`select approval_id a from cash_shift_counts where id = $1`, [countId]))[0].a as string;
};
/** As the superuser with every trigger off: only to move a time back or to stand before the migration. */
const quietly = async (fn: () => Promise<void>, end = "commit") => {
  await sql("begin");
  try { await sql("set local session_replication_role = replica"); await fn(); await sql(end); } catch (e) { await sql("rollback"); throw e; }
};
const lineOf = async (line: string) => (await sql(`select discount::int d, line_total::int t from invoice_lines where id = $1`, [line]))[0];
const stateOf = async (approval: string) => (await sql(`select state from approvals where id = $1`, [approval]))[0].state;

beforeAll(async () => {
  w = await packageWorld();
  FOB = await w.person(w.A, "fo_cashier", w.A.b1);
}, 240_000);
afterAll(async () => { await w?.close(); });

describe("the request rings", () => {
  it("a discount: the manager of the branch within the limit, the owner above it", async () => {
    expect(await rang((await bill(w.FO, 50_000)).approval)).toEqual([["manager", w.A.b1]]);
    expect(await rang((await bill(w.FO, 300_000)).approval)).toEqual([["owner", w.A.b1]]);
  });
  it("a cancelled bill: the manager on the day itself, the owner afterwards", async () => {
    expect(await rang((await voided(w.FO)).approval)).toEqual([["manager", w.A.b1]]);
    const old = await bill(w.FO);
    await quietly(async () => {
      await sql(`alter table invoices disable trigger invoices_guard`);
      await sql(`update invoices set issued_at = issued_at - interval '2 days' where id = $1`, [old.invoiceId]);
      await sql(`alter table invoices enable always trigger invoices_guard`);
    });
    expect(await rang((await w.as(w.FO, (db) => requestVoid(db, key(), old.invoiceId, "Salah pasien"))).approvalId)).toEqual([["owner", w.A.b1]]);
  });
  it("a wrong method and a payment taken back: the manager", async () => {
    const a = await paid(w.FO, { method: "edc", amount: PRICE, details: { card_type: "Debit" } });
    const { correctionId } = await w.as(w.FO, (db) => correctMethod(db, key(), a.payment, { method: "transfer", reason: "Salah tekan" })) as { correctionId: string };
    expect(await rang((await sql(`select approval_id a from payment_method_corrections where id = $1`, [correctionId]))[0].a)).toEqual([["manager", w.A.b1]]);
    const b = await paid(w.FO);
    const { cancellationId } = await w.as(w.FO, (db) => cancelPayment(db, key(), b.receipt, "Masuk ke tagihan yang salah")) as { cancellationId: string };
    expect(await rang((await sql(`select approval_id a from payment_cancellations where id = $1`, [cancellationId]))[0].a)).toEqual([["manager", w.A.b1]]);
  });
  it("a refund in cash: the owner, or the manager where the clinic lets the manager decide", async () => {
    const ask = async () => { const b = await paid(w.FO); return (await w.as(w.FO, (db) => requestRefund(db, key(), b.line, { amount: PRICE, destination: "cash", reason: "Pasien batal" })) as { approval_id: string }).approval_id; };
    expect(await rang(await ask())).toEqual([["owner", w.A.b1]]);
    await w.as(w.OWN, (db) => changeSetting(db, { key: "SET-11", branchId: null, value: "owner_manager", reason: "Uji persetujuan" }));
    try { expect(await rang(await ask())).toEqual([["manager", w.A.b1]]); }
    finally { await w.as(w.OWN, (db) => changeSetting(db, { key: "SET-11", branchId: null, restore: true, reason: "Kembali ke bawaan" })); }
  });
  it("a cash difference: the manager up to the limit, the owner above it", async () => {
    expect(await rang(await counted(await w.person(w.A, "fo_cashier", w.A.b1), 10_000))).toEqual([["manager", w.A.b1]]);
    expect(await rang(await counted(await w.person(w.A, "fo_cashier", w.A.b1), 90_000))).toEqual([["owner", w.A.b1]]);
  });
  it("the only manager of the branch asked, or the branch has none: the owner; a second manager there: the manager", async () => {
    expect(await rang((await voided(w.MGR)).approval)).toEqual([["owner", w.A.b1]]); // MGR2 works at another branch
    expect(await rang((await voided(w.FO3)).approval)).toEqual([["owner", w.A.b3]]);
    const second = await w.person(w.A, "manager", w.A.b2);
    expect(await rang((await voided(w.MGR2)).approval)).toEqual([["manager", w.A.b2]]);
    await sql(`update memberships m set effective_to = now() from staff s where s.id = $1 and s.membership_id = m.id`, [second.staffId]);
    expect(await rang((await voided(w.MGR2)).approval)).toEqual([["owner", w.A.b2]]); // who left does not count
  });
  it("the same press again rings once; what is rolled back rings never", async () => {
    const b = await bill(w.FO, 50_000);
    await b.issue();
    expect(await rang(b.approval)).toHaveLength(1);
    const c = await bill(w.FO);
    let id = "";
    await expect(w.as(w.FO, async (db) => { id = (await requestVoid(db, key(), c.invoiceId, "Salah pasien")).approvalId; throw new Error("putus"); })).rejects.toThrow("putus");
    expect(id).not.toBe("");
    expect(await notices(id)).toEqual([]);
  });
  it("no other kind rings; without a bound clinic the owner is told", async () => {
    const all = (await sql(`select key from approval_types order by key`)).map((x) => x.key as string);
    expect(Object.keys(APPROVAL_TYPES).sort()).toEqual([...all].sort());
    const seen: string[] = [];
    for (const type of all) {
      const id = (await sql(`insert into approvals (tenant_id, type, subject_kind, subject_id, requested_by, requested_as, branch_id) values ($1, $2, 'uji', gen_random_uuid(), $3, 'fo_cashier', $4) returning id`, [w.A.tenantId, type, w.FO.staffId, w.A.b1]))[0].id;
      for (const x of await notices(id)) seen.push(`${type} ${x.role}`);
    }
    // the two a manager always decides need no bound clinic
    expect(seen.sort()).toEqual([...DESK_TYPES].map((t) => `${t} ${t === "payment_cancel" || t === "payment_method_correction" ? "manager" : "owner"}`).sort());
  });
  it("what waited today when the migration ran goes to the owner, older ones to nobody", async () => {
    const last = readFileSync("drizzle/0675_waiting_at_desk.sql", "utf8").split("--> statement-breakpoint").at(-1)!;
    await quietly(async () => { // as before the migration: nothing rings by itself
      const add = async (ago: string) => (await sql(`insert into approvals (tenant_id, type, subject_kind, subject_id, requested_by, requested_as, branch_id, requested_at) values ($1, 'invoice_void', 'uji', gen_random_uuid(), $2, 'fo_cashier', $3, now() - $4::interval) returning id`, [w.A.tenantId, w.FO.staffId, w.A.b1, ago]))[0].id;
      const [today, old] = [await add("0"), await add("2 days")];
      await sql(last);
      expect(await sql(`select subject_id id, recipient_role role from notifications where subject_id = any($1)`, [[today, old]])).toEqual([{ id: today, role: "owner" }]);
    }, "rollback");
  });
});

describe("the notice ends", () => {
  it("with the yes, the no and the withdrawal, in the same transaction", async () => {
    const [yes, no, back] = [await bill(w.FO, 50_000), await bill(w.FO, 50_000), await bill(w.FO, 50_000)];
    const inside = (by: P, id: string, fn: (db: never) => Promise<unknown>) => w.as(by, async (db) => {
      await fn(db as never);
      return (await db.query(`select count(*)::int n from notifications where subject_id = $1 and settled_at is null`, [id])).rows[0].n;
    });
    expect(await inside(w.MGR, yes.approval, (db) => decideApproval(db, yes.approval, true))).toBe(0);
    expect(await inside(w.MGR, no.approval, (db) => decideApproval(db, no.approval, false, "Tidak benar"))).toBe(0);
    await w.as(w.FO, (db) => cancelApproval(db, back.approval));
    for (const x of [yes, no, back]) expect((await notices(x.approval)).map((n) => n.ended)).toEqual([true]);
  });
  it("with the day, while the request itself goes on waiting", async () => {
    const [old, today] = [await bill(w.FO, 50_000), await bill(w.FO, 50_000)];
    await quietly(async () => { await sql(`update notifications set created_at = created_at - interval '1 day' where subject_id = $1`, [old.approval]); });
    await w.worker.query(`select notices_end_tenant($1)`, [w.A.tenantId]);
    expect((await notices(old.approval))[0].ended).toBe(true);
    expect(await stateOf(old.approval)).toBe("pending");
    expect((await notices(today.approval))[0].ended).toBe(false);
  });
  it("is seen by the manager of that branch only, and holds no amount, name or reason", async () => {
    const b = await bill(w.FO, 50_000);
    const sees = (p: P) => w.as(p, async (db) => (await db.query(`select 1 from notifications where subject_id = $1`, [b.approval])).rows.length);
    expect(await sees(w.MGR)).toBe(1);
    for (const p of [w.MGR2, w.FO, w.OWN, w.BMGR, w.BOWN]) expect(await sees(p), p.role).toBe(0);
    const row = JSON.stringify((await sql(`select * from notifications where subject_id = $1`, [b.approval]))[0]);
    expect(row).not.toMatch(/50000|Hadiah|Pasien|Staf /);
  });
});

describe("the list of Persetujuan", () => {
  it("puts who waits at the desk today before older work, also at the limit; a desk request of an earlier day takes its place by time", async () => {
    const stock = await w.as(w.PH, (db) => requestApproval(db, { type: "stock_adjustment", subjectKind: "stock_count", subjectId: crypto.randomUUID() }));
    const [old, now] = [await bill(w.FO, 50_000), await bill(w.FO, 50_000)];
    await quietly(async () => {
      await sql(`update approvals set requested_at = now() - interval '9 days' where id = $1`, [stock]);
      await sql(`update approvals set requested_at = now() - interval '8 days' where id = $1`, [old.approval]);
    });
    const { rows } = await w.as(w.MGR, (db) => listInbox(db, "manager"));
    const at = (id: string) => rows.findIndex((r) => r.id === id);
    expect(at(now.approval)).toBeGreaterThanOrEqual(0);
    expect(at(now.approval)).toBeLessThan(at(stock));
    expect(at(stock)).toBeLessThan(at(old.approval));
    expect(DESK_TYPES).toContain((await w.as(w.MGR, (db) => listInbox(db, "manager", { limit: 1 }))).rows[0].type);
  });
});

describe("on the bill", () => {
  const read = (p: P, invoice: string) => w.as(p, (db) => waitingOnBill(db, invoice));
  it("who asked reads id and time, a colleague only that it waits and who decides, the manager all; no other branch or clinic", async () => {
    const b = await bill(w.FO, 50_000);
    const time = expect.any(Date);
    expect(await read(w.FO, b.invoiceId)).toEqual([{ approvalId: b.approval, line: b.line, mine: true, requestedAt: time, managerDecides: true }]);
    expect(await read(FOB, b.invoiceId)).toEqual([{ approvalId: null, line: b.line, mine: false, requestedAt: null, managerDecides: true }]);
    expect(await read(w.MGR, b.invoiceId)).toEqual([{ approvalId: b.approval, line: b.line, mine: false, requestedAt: time, managerDecides: true }]);
    for (const p of [w.FIN, w.AU]) expect(await read(p, b.invoiceId), p.role).toEqual([{ approvalId: null, line: b.line, mine: false, requestedAt: null, managerDecides: true }]);
    for (const p of [w.FO2, w.MGR2, w.BMGR, w.BOWN]) await expect(read(p, b.invoiceId)).rejects.toThrow("ERR_NOT_FOUND");
    await expect(read(w.NUR, b.invoiceId)).rejects.toThrow("ERR_FORBIDDEN");
    const v = await voided(w.FO);
    expect(await read(FOB, v.invoiceId)).toEqual([{ approvalId: null, line: null, mine: false, requestedAt: null, managerDecides: true }]);
    expect((await read(w.FO, (await bill(w.FO, 300_000)).invoiceId))[0].managerDecides).toBe(false);
    expect(await read(w.FO, (await bill(w.FO)).invoiceId)).toEqual([]);
  });
  it("who asked takes it back: a state, the normal price, payable at once, written down", async () => {
    const b = await bill(w.FO, 50_000);
    const pay = () => w.as(w.FO, (db) => receivePayment(db, key(), b.invoiceId, [{ method: "cash", amount: PRICE, cashTendered: PRICE }]));
    expect(await code(pay())).not.toBe("ok");
    await w.as(w.FO, (db) => cancelApproval(db, b.approval));
    expect((await sql(`select state, decided_by, decided_at is not null at from approvals where id = $1`, [b.approval]))[0]).toEqual({ state: "cancelled", decided_by: w.FO.staffId, at: true });
    expect(await lineOf(b.line)).toEqual({ d: 0, t: PRICE });
    expect((await sql(`select 1 from audit_events e where e.tenant_id = $1 and e::text like '%approval_cancelled%' and e::text like $2`, [w.A.tenantId, `%${b.approval}%`]))).toHaveLength(1);
    expect(await read(w.FO, b.invoiceId)).toEqual([]);
    expect(await code(pay())).toBe("ok");
    const v = await voided(w.FO);
    await w.as(w.FO, (db) => cancelApproval(db, v.approval));
    expect((await sql(`select state from invoices where id = $1`, [v.invoiceId]))[0].state).toBe("issued");
  });
  it("nobody else takes it back, nor what was decided, nor a forged id", async () => {
    const b = await bill(w.FO, 50_000);
    for (const p of [FOB, w.MGR, w.FO2, w.OWN, w.BOWN, w.BMGR]) expect(await code(w.as(p, (db) => cancelApproval(db, b.approval))), p.role).toBe("ERR_NOT_FOUND");
    expect(await stateOf(b.approval)).toBe("pending");
    await w.as(w.MGR, (db) => decideApproval(db, b.approval, true));
    for (const id of [b.approval, crypto.randomUUID()]) expect(await code(w.as(w.FO, (db) => cancelApproval(db, id)))).toBe("ERR_NOT_FOUND");
    expect([await stateOf(b.approval), await lineOf(b.line)]).toEqual(["approved", { d: 50_000, t: 550_000 }]);
  });
  it("the answer and the withdrawal at the same time: one takes effect, and the price is the one that belongs to it", async () => {
    for (let n = 0; n < 6; n++) {
      const b = await bill(w.FO, 50_000);
      const back = () => code(w.as(w.FO, (db) => cancelApproval(db, b.approval))), yes = () => code(w.as(w.MGR, (db) => decideApproval(db, b.approval, true)));
      const done = n % 2 ? await Promise.all([back(), yes()]) : (await Promise.all([yes(), back()])).reverse();
      expect(done.filter((x) => x === "ok"), done.join()).toHaveLength(1);
      expect([await stateOf(b.approval), await lineOf(b.line)]).toEqual(done[0] === "ok" ? ["cancelled", { d: 0, t: PRICE }] : ["approved", { d: 50_000, t: 550_000 }]);
    }
  });
});
