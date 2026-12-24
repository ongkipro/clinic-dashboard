// Outside review of the merge undo (P19): money that came back from a purchase paid with the other person's money goes to that person first; a session
// settled by one undo is not settled again by the next; what the owner put back stays with the person it was for; the money of a DP the clinic owes and
// its request stay together; a result is stale when the owner of a record changed. Synthetic data only.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { decideApproval } from "../../src/modules/approvals/approvals";
import { issueKasirInvoice, openKasirInvoice, receivePayment } from "../../src/modules/cashier/kasir/kasir";
import { cancelPackage, reserveSession, topUpBalance } from "../../src/modules/packages/packages";
import { mergePatients, mergeView, unmergeWithMoney, type Choice, type MergeView } from "../../src/modules/patients/merge/merge";
import { finishTreatment, startTreatment } from "../../src/modules/treatment/treatment";
import { key, type P, type PackageWorld, packageWorld, why } from "../packages/package-world";

let w: PackageWorld;
let RO: P;
let item: string;
const REASON = "Dua orang yang berbeda, salah digabung";
beforeAll(async () => {
  w = await packageWorld();
  RO = await w.person(w.A, "records_officer", w.A.b1);
  item = await w.packageItem("P19R", 3_000_000, [{ serviceItemId: w.facial, count: 5 }]);
}, 300_000);
afterAll(() => w?.close());

const people = (n: number) => Promise.all(Array.from({ length: n }, (_, i) => w.patient(w.A, w.A.b1, `Pasien Uji ${i + 1}`)));
const merge = async (kept: string, dup: string) => (await w.as(RO, (db) => mergePatients(db, key(), kept, dup, REASON))).mergeId;
const topUp = (pid: string, amount: number) => w.as(w.FO, (db) => topUpBalance(db, key(), pid, w.A.b1, { method: "cash", amount, cashTendered: amount } as never));
const view = (m: string, choices: Choice[] = []) => w.as(RO, (db) => mergeView(db, m, choices));
const undo = async (m: string, choices: Choice[] = []) => {
  const v = await view(m, choices);
  return (await w.as(RO, (db) => unmergeWithMoney(db, key(), m, REASON, choices, v.outcome!.stamp))).result!;
};
const asked = (v: MergeView, f: (r: NonNullable<MergeView["rows"]>[number]) => boolean): Choice[] => v.rows!.filter((r) => r.asked && f(r)).map(({ kind, id }) => ({ kind, id }));
const shortage = async (m: string) => (await w.h.admin.query(`select patient_id, amount::int amount, approval_id, state from patient_merge_shortages where merge_id = $1`, [m])).rows[0];
const approve = async (m: string) => { const s = await shortage(m); await w.as(w.OWN, (db) => decideApproval(db, s.approval_id, true)); };
async function buy(pid: string) { // a package paid whole from the balance
  const { invoiceId } = await w.as(w.FO, (db) => openKasirInvoice(db, key(), { patientId: pid }));
  await w.as(w.FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: item, quantity: 1 }]));
  await w.as(w.FO, (db) => receivePayment(db, key(), invoiceId, [{ method: "balance", amount: 3_000_000 }]));
  return { invoiceId, pkg: (await w.h.admin.query(`select id from packages where invoice_id = $1`, [invoiceId])).rows[0].id as string };
}
async function pay(pid: string, amount: number) { // a facial (Rp600.000) on a visit, `amount` of it from the balance
  const visitId = await w.visit(pid, w.A.b1);
  const { invoiceId } = await w.as(w.FO, (db) => openKasirInvoice(db, key(), { visitId, patientId: pid }));
  await w.as(w.FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: w.facial, quantity: 1 }]));
  await w.as(w.FO, (db) => receivePayment(db, key(), invoiceId, [{ method: "balance", amount }, ...(amount < 600_000 ? [{ method: "cash", amount: 600_000 - amount, cashTendered: 600_000 - amount }] : [])] as never));
  return visitId;
}

describe("money that comes back from a purchase the other person's money paid", () => {
  it("the second person bought with the kept person's balance and cancelled: the kept person has it again, nobody is short", async () => {
    const [kept, dup] = await people(2);
    await topUp(kept, 3_000_000);
    const m = await merge(kept, dup);
    const { pkg, invoiceId } = await buy(kept);
    await w.as(w.MGR, (db) => cancelPackage(db, key(), pkg, "Batal uji"));
    expect(await undo(m, [{ kind: "invoice", id: invoiceId }])).toMatchObject({ moved: 0, short: 0 });
    expect([await w.balance(kept), await w.balance(dup)]).toEqual([3_000_000, 0]);
  });
  it("the other way round", async () => {
    const [kept, dup] = await people(2);
    const m = await merge(kept, dup);
    await topUp(kept, 3_000_000);
    const top = asked(await view(m), (r) => r.kind === "balance_top_up");
    const { pkg } = await buy(kept);
    await w.as(w.MGR, (db) => cancelPackage(db, key(), pkg, "Batal uji"));
    expect(await undo(m, top)).toMatchObject({ moved: 3_000_000, short: 0 });
    expect([await w.balance(kept), await w.balance(dup)]).toEqual([0, 3_000_000]);
  });
  it("only that purchase: her own later top-up stays hers, and what she used stays the owner's decision", async () => {
    const [kept, dup] = await people(2);
    await topUp(kept, 200_000);
    const m = await merge(kept, dup);
    const visit = await pay(kept, 200_000); // the second person, with the kept person's money
    await topUp(kept, 500_000);
    const hers = [{ kind: "visit", id: visit }, ...asked(await view(m), (r) => r.kind === "balance_top_up")];
    expect(await undo(m, hers)).toMatchObject({ moved: 500_000, short: 200_000 });
    expect((await shortage(m)).patient_id).toBe(kept);
  });
});

describe("one use, one settlement", () => {
  it("the same wrong merge twice: a session settled by the first undo is not short a second time", async () => {
    const [kept, dup] = await people(2);
    const had = await w.sell(w.FO, dup, item, 3_000_000);
    const m1 = await merge(kept, dup);
    const { v, items } = await w.visitWith(kept, w.A.b1, [w.facialV]);
    await w.as(w.FO, (db) => reserveSession(db, key(), had.pkg, v));
    const { executionId } = await w.as(w.DOC, (db) => startTreatment(db, key(), v, { planItemId: items[0], performerId: w.DOC.staffId, identityConfirmed: true }));
    expect(await undo(m1)).toMatchObject({ short: 600_000 });
    const m2 = await merge(kept, dup);
    await w.as(w.DOC, (db) => finishTreatment(db, key(), executionId, { outcome: "completed" }));
    expect(await undo(m2)).toMatchObject({ short: 0 });
  });
  it("two people in one record, one used the other's money: what the owner put back after the first undo pays the second", async () => {
    const [kept, b, c] = await people(3);
    const [mb, mc] = [await merge(kept, b), await merge(kept, c)];
    await topUp(kept, 600_000); // C's
    const cTop = asked(await view(mc), (r) => r.kind === "balance_top_up");
    const visit = await pay(kept, 600_000); // B's treatment
    expect(await undo(mb, [{ kind: "visit", id: visit }])).toMatchObject({ moved: 0, short: 600_000 });
    await approve(mb);
    expect(await undo(mc, cTop)).toMatchObject({ moved: 600_000, short: 0 });
    expect([await w.balance(kept), await w.balance(b), await w.balance(c)]).toEqual([0, 0, 600_000]);
  });
  it("approved while the wronged person is merged into a third record: it is hers again after that undo", async () => {
    const [kept, dup, third] = await people(3);
    const m1 = await merge(kept, dup);
    await topUp(kept, 600_000);
    const hers = asked(await view(m1), (r) => r.kind === "balance_top_up");
    await pay(kept, 600_000);
    expect(await undo(m1, hers)).toMatchObject({ moved: 0, short: 600_000 });
    const m2 = await merge(third, dup);
    await approve(m1);
    expect(await w.balance(third)).toBe(600_000);
    expect((await view(m2)).rows!.map((r) => [r.person, r.asked])).toEqual([["merged", false]]);
    expect(await undo(m2)).toMatchObject({ moved: 600_000, short: 0 });
    expect([await w.balance(third), await w.balance(dup)]).toEqual([0, 600_000]);
  });
});

describe("whose record it is", () => {
  it("while the owner still has the shortage of the first undo open, a second one for the same money waits", async () => {
    const [kept, b, c] = await people(3);
    const [mb, mc] = [await merge(kept, b), await merge(kept, c)];
    await topUp(kept, 600_000); // C's
    const cTop = asked(await view(mc), (r) => r.kind === "balance_top_up");
    const visit = await pay(kept, 600_000); // B's
    await undo(mb, [{ kind: "visit", id: visit }]);
    expect(await why(undo(mc, cTop))).toBe("ERR_VERSION_CONFLICT:shortage_waiting");
    expect((await view(mc)).undone_at).toBeNull();
    expect(await w.balance(kept)).toBe(0);
  });
  it("the other order: what the first undo said was C's is not taken for the kept person's money", async () => {
    const [kept, b, c] = await people(3);
    const [mb, mc] = [await merge(kept, b), await merge(kept, c)];
    await topUp(kept, 600_000); // C's
    const cTop = asked(await view(mc), (r) => r.kind === "balance_top_up");
    const visit = await pay(kept, 600_000); // B's
    expect(await undo(mc, cTop)).toMatchObject({ moved: 0, short: 600_000 });
    expect((await shortage(mc)).patient_id).toBe(c);
    expect(await undo(mb, [{ kind: "visit", id: visit }])).toMatchObject({ moved: 0, short: 0 });
  });
  it("a bill that went to another visit since the page was shown: the result shown is stale", async () => {
    const [kept, dup] = await people(2);
    const m = await merge(kept, dup);
    await topUp(kept, 600_000);
    const visit = await pay(kept, 600_000);
    const v = await view(m);
    await w.h.admin.query("begin");
    try {
      await w.h.admin.query("alter table visits disable trigger user");
      await w.h.admin.query("update visits set patient_id = $2 where id = $1", [visit, dup]);
      const now = (await w.h.admin.query("select patient_merge_outcome(x, '[]') ->> 'stamp' s from patient_merges x where id = $1", [m])).rows[0].s;
      expect(now).not.toBe(v.outcome!.stamp);
    } finally { await w.h.admin.query("rollback"); }
    expect((await view(m)).outcome!.stamp).toBe(v.outcome!.stamp);
  });
  it("the payout asked for a DP the clinic owes belongs to the booking of that DP, as its money does", async () => {
    const [pid] = await people(1);
    const [a, d, r] = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
    const t = w.A.tenantId;
    const db = w.h.admin;
    await db.query("begin");
    try {
      await db.query("set local session_replication_role = replica");
      for (const x of ["appointments", "booking_deposits", "deposit_claims", "refunds"]) await db.query(`alter table ${x} disable trigger user`);
      await db.query(`insert into appointments (id, tenant_id, branch_id, patient_id, catalog_version_id, performer_staff_id, starts_at, ends_at, state, channel, created_by, created_as)
        values ($1, $2, $3, $4, $5, $6, now() + interval '2 days', now() + interval '2 days 1 hour', 'booked', 'phone', $7, 'fo_cashier')`, [a, t, w.A.b1, pid, w.facialV, w.DOC.staffId, w.FO.staffId]);
      await db.query(`insert into booking_deposits (id, tenant_id, branch_id, appointment_id, patient_id, catalog_version_id, receipt_id, method, amount, tax_category, is_pkp_at_receipt, vat_base, vat_amount, cutoff_hours,
          state, decision_code, decided_by, decided_as, decided_at, command_key, received_by, received_as)
        values ($1, $2, $3, $4, $5, $6, gen_random_uuid(), 'cash', 200000, 'exempt_medical', false, 200000, 0, 24, 'moved_to_balance', 'clinic_cancel', $7, 'fo_cashier', now(), $8, $7, 'fo_cashier')`,
        [d, t, w.A.b1, a, pid, w.facialV, w.FO.staffId, `dep-${d}`]);
      await db.query(`insert into refunds (id, tenant_id, branch_id, patient_id, amount, destination, state, delivered, reason, approval_id, requested_by, requested_as, command_key, cause, kind)
        values ($1, $2, $3, $4, 200000, 'cash', 'requested', false, 'DP janji: kendala klinik', gen_random_uuid(), $5, 'fo_cashier', $6, 'clinic', 'balance')`, [r, t, w.A.b1, pid, w.FO.staffId, `ref-${r}`]);
      await db.query(`insert into deposit_claims (tenant_id, branch_id, deposit_id, refund_id, cause, state, opened_by, opened_as, confirmed_by, confirmed_as, confirmed_at)
        values ($1, $2, $3, $4, 'clinic', 'balance', $5, 'manager', $5, 'manager', now())`, [t, w.A.b1, d, r, w.MGR.staffId]);
      const root = async (kind: string, id: string) => (await db.query("select kind, id from patient_merge_root($1, $2, $3)", [t, kind, id])).rows[0];
      expect(await root("refund", r)).toEqual({ kind: "appointment", id: a });
      expect(await root("booking_deposit", d)).toEqual({ kind: "appointment", id: a });
    } finally { await db.query("rollback"); }
  });
});

describe("two people in one record at the same time", () => {
  const cancel = ({ pkg }: { pkg: string }) => w.as(w.MGR, (db) => cancelPackage(db, key(), pkg, "Pasien batal"));
  const top = (v: MergeView) => asked(v, (r) => r.kind === "balance_top_up");
  it("money of the first, put in before the second merge and used by the second: the clinic pays it once", async () => {
    const [kept, b, c] = await people(3);
    const mb = await merge(kept, b);
    await topUp(kept, 600_000); // B's
    const mc = await merge(kept, c);
    const visit = await pay(kept, 600_000); // C's treatment
    expect(await undo(mb, top(await view(mb)))).toMatchObject({ moved: 0, short: 600_000 });
    expect((await shortage(mb)).patient_id).toBe(b);
    await approve(mb);
    expect(await undo(mc, [{ kind: "visit", id: visit }])).toMatchObject({ moved: 0, short: 0 });
    expect([await w.balance(kept), await w.balance(b), await w.balance(c)]).toEqual([0, 600_000, 0]);
  });
  it("a purchase of the one with the money of the other, cancelled: nobody is short after both", async () => {
    const [kept, b, c] = await people(3);
    const [mb, mc] = [await merge(kept, b), await merge(kept, c)];
    await topUp(kept, 3_000_000); // C's
    const cTop = top(await view(mc));
    await cancel(await buy(kept)); // B's
    const bought = asked(await view(mb), (r) => r.kind !== "balance_top_up");
    expect(bought).toHaveLength(1);
    expect(await undo(mc, cTop)).toMatchObject({ moved: 3_000_000, short: 0 });
    expect(await undo(mb, bought)).toMatchObject({ moved: 0, short: 0 });
    expect([await w.balance(kept), await w.balance(b), await w.balance(c)]).toEqual([0, 0, 3_000_000]);
  });
  it("what the owner put back for the kept person does not pay her use of somebody else's session unasked", async () => {
    const [kept, b, c] = await people(3);
    await topUp(kept, 600_000);
    const { pkg } = await w.sell(w.FO, c, item, 3_000_000);
    const [mb, mc] = [await merge(kept, b), await merge(kept, c)];
    const visit = await pay(kept, 600_000); // B's, with the kept person's money
    expect(await undo(mb, [{ kind: "visit", id: visit }])).toMatchObject({ moved: 0, short: 600_000 });
    await approve(mb);
    await w.perform(kept, pkg); // the kept person, C's session
    expect(await undo(mc)).toMatchObject({ moved: 0, short: 600_000 });
    expect((await shortage(mc)).patient_id).toBe(c);
    expect(await w.balance(kept)).toBe(600_000);
  });
  it("another undo of the same record since the page was shown: the result shown is stale", async () => {
    const [kept, b, c] = await people(3);
    const [mb, mc] = [await merge(kept, b), await merge(kept, c)];
    const before = (await view(mc)).outcome!.stamp;
    await undo(mb);
    expect((await view(mc)).outcome!.stamp).not.toBe(before);
  });
});

describe("the same two people merged a second time", () => {
  const top = (v: MergeView) => asked(v, (r) => r.kind === "balance_top_up");
  const pays = async (pid: string, visitId: string, amount: number) => {
    const { invoiceId } = await w.as(w.FO, (db) => openKasirInvoice(db, key(), { visitId, patientId: pid }));
    await w.as(w.FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: w.facial, quantity: 1 }]));
    await w.as(w.FO, (db) => receivePayment(db, key(), invoiceId, [{ method: "balance", amount }] as never));
  };
  it("a visit the first undo gave to the second person is still hers: she paid it with her own money", async () => {
    const [kept, dup] = await people(2);
    const first = await merge(kept, dup);
    const visit = await w.visit(kept, w.A.b1);
    await topUp(kept, 100_000);
    await pays(kept, visit, 100_000);
    const hers = asked(await view(first), () => true);
    expect(await undo(first, hers)).toMatchObject({ moved: 0, short: 0 });
    const again = await merge(kept, dup);
    await topUp(kept, 500_000);
    const inv = (await w.h.admin.query(`select id from invoices where visit_id = $1`, [visit])).rows[0].id as string;
    await w.as(w.FO, (db) => receivePayment(db, key(), inv, [{ method: "balance", amount: 500_000 }] as never));
    expect(await undo(again, top(await view(again)))).toMatchObject({ moved: 0, short: 0 });
  });
  it("in the other direction too: her visit's money is not the kept person's", async () => {
    const [kept, dup] = await people(2);
    const first = await merge(kept, dup);
    const visit = await w.visit(kept, w.A.b1);
    await topUp(kept, 100_000);
    await pays(kept, visit, 100_000);
    await undo(first, asked(await view(first), () => true));
    const again = await merge(dup, kept);
    await topUp(dup, 500_000); // the second person's, who is the kept one now
    const inv = (await w.h.admin.query(`select id from invoices where visit_id = $1`, [visit])).rows[0].id as string;
    await w.as(w.FO, (db) => receivePayment(db, key(), inv, [{ method: "balance", amount: 500_000 }] as never));
    expect(await undo(again)).toMatchObject({ moved: 0, short: 0 });
  });
  it("with a third person there all the time: what the first undo took out is not counted as the kept person's", async () => {
    const [kept, b, c] = await people(3);
    const mc = await merge(kept, c);
    const mb = await merge(kept, b);
    await topUp(kept, 600_000); // C's
    const cTop = top(await view(mc));
    await topUp(kept, 600_000); // B's
    const bTop = top(await view(mb)).filter((x) => x.id !== cTop[0].id);
    expect(await undo(mb, bTop)).toMatchObject({ moved: 600_000, short: 0 });
    await pay(b, 600_000); // B spends her own
    const again = await merge(kept, b);
    const visit = await pay(kept, 600_000); // B's, with C's money
    expect(await undo(mc, cTop)).toMatchObject({ moved: 0, short: 600_000 });
    await approve(mc);
    expect(await undo(again, [{ kind: "visit", id: visit }])).toMatchObject({ moved: 0, short: 0 });
    expect([await w.balance(kept), await w.balance(b), await w.balance(c)]).toEqual([0, 0, 600_000]);
  });
});

describe("both used each other's money", () => {
  it("a purchase with the second person's money, cancelled: the split is as before that purchase", async () => {
    const [kept, dup] = await people(2);
    await topUp(kept, 3_000_000);
    const m = await merge(kept, dup);
    const first = await buy(kept); // the second person, with the kept person's money
    await topUp(kept, 3_000_000); // the second person's
    const hers = [{ kind: "invoice", id: first.invoiceId }, ...asked(await view(m), (r) => r.kind === "balance_top_up")];
    const before = (await view(m, hers)).outcome!;
    expect(before).toMatchObject({ moved: 3_000_000, short: 3_000_000 });
    const second = await buy(kept); // the kept person
    await w.as(w.MGR, (db) => cancelPackage(db, key(), second.pkg, "Batal uji"));
    expect((await view(m, hers)).outcome).toMatchObject({ moved: before.moved, left: before.left, short: before.short, short_person: before.short_person });
  });
});
