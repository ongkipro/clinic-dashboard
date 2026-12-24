// P19 (RULEBOOK 33 BILLING-MERGE-UNDO; migration merge_undo_money): undoing a wrong merge gives the second person their money back: balance, packages,
// held DP, open bills, waiting refunds. Never blocked by money, never below zero. What the other person used is a shortage the owner decides; approved,
// the clinic puts the whole amount back. The officer says whose a visit or top-up made on the kept data is. Synthetic data only.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ledgerPostingConsumer } from "../../src/modules/accounting/ledger/posting";
import { rollforward } from "../../src/modules/accounting/subledgers/subledgers";
import { decideApproval } from "../../src/modules/approvals/approvals";
import { approvalSubject } from "../../src/modules/approvals/inbox";
import { issueKasirInvoice, openKasirInvoice, receivePayment } from "../../src/modules/cashier/kasir/kasir";
import { addAllergy, examSheet, openExam } from "../../src/modules/clinical/exam/exam";
import { requestRefund } from "../../src/modules/cashier/receivables/receivables";
import { payoutOptions, requestPayout } from "../../src/modules/cashier/refunds/refunds";
import { cancelPackage, patientPackages, reserveSession, topUpBalance } from "../../src/modules/packages/packages";
import { requestReversal } from "../../src/modules/packages/reversal";
import { mergeCheck, mergePatients, mergeView, unmergePatients, unmergeWithMoney, type Choice, type MergeView } from "../../src/modules/patients/merge/merge";
import { finishTreatment, startTreatment } from "../../src/modules/treatment/treatment";
import { runOutboxBatch } from "../../src/workers/outbox";
import { code, dayAt, key, type P, type PackageWorld, packageWorld, why } from "../packages/package-world";

let w: PackageWorld;
let RO: P; let RO2: P; let BRO: P;
let item: string;
const REASON = "Dua orang yang berbeda, salah digabung";
beforeAll(async () => {
  w = await packageWorld();
  RO = await w.person(w.A, "records_officer", w.A.b1);
  RO2 = await w.person(w.A, "records_officer", w.A.b2);
  BRO = await w.person(w.B, "records_officer", w.B.b1);
  item = await w.packageItem("P19", 3_000_000, [{ serviceItemId: w.facial, count: 5 }]);
}, 300_000);
afterAll(() => w?.close());

const two = async () => ({ kept: await w.patient(w.A, w.A.b1, "Rani Uji"), dup: await w.patient(w.A, w.A.b1, "Sari Uji") });
const merge = async (kept: string, dup: string) => (await w.as(RO, (db) => mergePatients(db, key(), kept, dup, REASON))).mergeId;
const topUp = (pid: string, amount: number, fo = w.FO) => w.as(fo, (db) => topUpBalance(db, key(), pid, fo.branch!, { method: "cash", amount, cashTendered: amount } as never));
// A facial (Rp600.000) on a visit: `saldo` from the balance, the rest cash.
async function treat(pid: string, saldo: number, fo = w.FO) {
  const visitId = await w.visit(pid, fo.branch!);
  const { invoiceId } = await w.as(fo, (db) => openKasirInvoice(db, key(), { visitId, patientId: pid }));
  await w.as(fo, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: w.facial, quantity: 1 }]));
  await w.as(fo, (db) => receivePayment(db, key(), invoiceId, [{ method: "balance", amount: saldo }, ...(saldo < 600_000 ? [{ method: "cash", amount: 600_000 - saldo, cashTendered: 600_000 - saldo }] : [])] as never));
  return visitId;
}
const view = (m: string, choices: Choice[] = [], p = RO) => w.as(p, (db) => mergeView(db, m, choices));
const undo = async (m: string, choices: Choice[] = [], p = RO, k = key()) => {
  const v = await view(m, choices);
  return (await w.as(p, (db) => unmergeWithMoney(db, k, m, REASON, choices, v.outcome!.stamp))).result!;
};
const asked = (v: MergeView, item: string, amount?: number): Choice[] =>
  v.rows!.filter((r) => r.asked && r.items.some((i) => i.item === item && (amount === undefined || i.amount === amount))).map(({ kind, id }) => ({ kind, id }));
const entries = async (pid: string) => (await w.h.admin.query(
  `select b.kind, b.amount::int a, b.balance_after::int z from balance_entries b join balance_accounts x on x.id = b.account_id where x.patient_id = $1 order by b.seq`, [pid])).rows.map((r) => [r.kind, r.a, r.z]);
const shortage = async (m: string) => (await w.h.admin.query(`select s.*, s.amount::int amount, a.state approval from patient_merge_shortages s join approvals a on a.id = s.approval_id where s.merge_id = $1`, [m])).rows[0];
const owner = async (table: string, id: string) => (await w.h.admin.query(`select patient_id from ${table} where id = $1`, [id])).rows[0].patient_id;
const drain = async () => {
  for (let i = 0; i < 30; i++) {
    const [x] = await runOutboxBatch(w.worker, [ledgerPostingConsumer], { worker: "p19", limit: 200, leaseSeconds: 5 });
    if (x.done + x.skipped + x.failed === 0) break;
  }
};
const gl = async (account: string, branch?: string) => Number((await w.h.admin.query(
  `select coalesce(sum(l.debit - l.credit), 0)::bigint b from journal_lines l join ledger_accounts a on a.id = l.account_id where l.tenant_id = $1 and a.key = $2 and ($3::uuid is null or l.branch_id = $3)`,
  [w.A.tenantId, account, branch ?? null])).rows[0].b);
const sub = async (branch: string) => Number((await w.h.admin.query(`select coalesce(sum(amount), 0)::bigint s from subledger_movements($1, array['patient_balance']) where branch_id = $2`, [w.A.tenantId, branch])).rows[0].s);
// The journal and the balances tell the same story, per branch.
async function tied() {
  await drain();
  for (const b of [w.A.b1, w.A.b2]) expect(await sub(b)).toBe(0 - (await gl("liability_patient_balance", b)));
  const r = await w.as(w.FIN, (db) => rollforward(db, { from: dayAt(-1), to: dayAt(), branchId: null }));
  expect(r.checks.patient_balance).toMatchObject({ mismatches: 0 });
}

describe("the rulebook's examples", () => {
  it("Rp400.000 of Sari, Rp150.000 used by Rani: Rp250.000 back, a shortage of Rp150.000; the owner approves and Sari has it all", async () => {
    const { kept, dup } = await two();
    const m = await merge(kept, dup);
    await topUp(dup, 400_000);
    await treat(kept, 150_000);
    const v = await view(m);
    expect(v.rows!.map((r) => r.asked)).toEqual([true, true]);
    expect(v.outcome).toMatchObject({ moved: 0, left: 250_000, short: 0 }); // nobody named: it stays
    const sari = asked(v, "balance_entry", 400_000);
    expect((await view(m, sari)).outcome).toMatchObject({ moved: 250_000, left: 0, short: 150_000, short_person: "merged" });
    const k = key();
    const stamp = v.outcome!.stamp;
    const go = () => w.as(RO, (db) => unmergeWithMoney(db, k, m, REASON, sari, stamp));
    expect((await go()).result).toEqual({ merge_id: m, moved: 250_000, short: 150_000 });
    expect((await go()).replayed).toBe(true); // double click
    expect(await why(undo2(m, stamp))).toBe("ERR_VERSION_CONFLICT:already_undone");
    expect(await entries(kept)).toEqual([["top_up", 400_000, 400_000], ["use", -150_000, 250_000], ["merge_undo_out", -250_000, 0]]);
    expect(await entries(dup)).toEqual([["merge_undo_in", 250_000, 250_000]]);
    await tied();
    const cost = await gl("branch_expense");
    const s = await shortage(m);
    expect(s).toMatchObject({ amount: 150_000, state: "open", patient_id: dup, branch_id: w.A.b1, approval: "pending" });
    for (const p of [RO, w.MGR, w.FIN]) expect(await code(w.as(p, (db) => decideApproval(db, s.approval_id, true))), p.role).not.toBe("ok");
    expect(await w.as(w.OWN, (db) => approvalSubject(db, s.approval_id))).toMatchObject({ kind: "patient_merge_shortage", patient: "Sari Uji", used_by: "Rani Uji", amount: 150_000, moved: 250_000 });
    await w.as(w.OWN, (db) => decideApproval(db, s.approval_id, true));
    expect(await shortage(m)).toMatchObject({ state: "restored" });
    expect([await w.balance(dup), await w.balance(kept)]).toEqual([400_000, 0]);
    await tied();
    expect(await gl("branch_expense")).toBe(cost + 150_000);
    expect((await view(m)).shortage).toEqual({ person: "merged", amount: 150_000, state: "restored" });
  });
  const undo2 = (m: string, stamp: string) => w.as(RO, (db) => unmergeWithMoney(db, key(), m, REASON, [], stamp));

  it("Rani had Rp150.000 of her own: it counts as spent first, Sari gets the full Rp400.000, no shortage", async () => {
    const { kept, dup } = await two();
    await topUp(kept, 150_000);
    const m = await merge(kept, dup);
    await topUp(dup, 400_000);
    await treat(kept, 150_000);
    expect(await undo(m, asked(await view(m), "balance_entry", 400_000))).toMatchObject({ moved: 400_000, short: 0 });
    expect([await w.balance(dup), await w.balance(kept)]).toEqual([400_000, 0]);
    expect(await shortage(m)).toBeUndefined();
    await tied();
  });
});

describe("each use belongs to the person who came that day", () => {
  it("Sari's own visit is hers: she spends her own money, nothing is short", async () => {
    const { kept, dup } = await two();
    const m = await merge(kept, dup);
    await topUp(dup, 400_000);
    await treat(kept, 150_000);
    expect(await undo(m, asked(await view(m), "balance_entry"))).toMatchObject({ moved: 250_000, short: 0 });
    expect([await w.balance(dup), await w.balance(kept)]).toEqual([250_000, 0]);
  });

  it("the other way round: Sari used Rani's money; Rani is the short one and is made whole", async () => {
    const { kept, dup } = await two();
    await topUp(kept, 300_000);
    const m = await merge(kept, dup);
    await treat(kept, 200_000);
    expect(await undo(m, asked(await view(m), "balance_entry"))).toMatchObject({ moved: 0, short: 200_000 });
    const s = await shortage(m);
    expect(s.patient_id).toBe(kept);
    await w.as(w.OWN, (db) => decideApproval(db, s.approval_id, true));
    expect([await w.balance(kept), await w.balance(dup)]).toEqual([300_000, 0]);
    await tied();
  });

  it("money received at two branches comes back per branch and the books do not move", async () => {
    const { kept, dup } = await two();
    const m = await merge(kept, dup);
    await topUp(dup, 100_000);
    await topUp(dup, 200_000, w.FO2);
    await tied();
    const before = [await gl("liability_patient_balance", w.A.b1), await gl("liability_patient_balance", w.A.b2)];
    await undo(m, asked(await view(m), "balance_entry"));
    expect((await entries(dup)).map((e) => e[1]).sort()).toEqual([100_000, 200_000]);
    await tied();
    expect([await gl("liability_patient_balance", w.A.b1), await gl("liability_patient_balance", w.A.b2)]).toEqual(before);
  });
});

describe("packages, bills and waiting refunds", () => {
  it("a package bought while merged goes to its buyer; a session the other one used is a shortage and is not reversed twice", async () => {
    const { kept, dup } = await two();
    const m = await merge(kept, dup);
    const bought = await w.sell(w.FO, kept, item, 3_000_000);
    await w.perform(kept, bought.pkg); // Rani came
    const v = await view(m);
    const mine = asked(v, "package");
    expect((await view(m, mine)).outcome).toMatchObject({ moved: 0, short: 600_000, short_person: "merged" });
    await undo(m, mine);
    expect(await owner("packages", bought.pkg)).toBe(dup);
    expect((await w.as(w.FO, (db) => patientPackages(db, dup))).packages.map((x) => x.id)).toEqual([bought.pkg]);
    expect((await w.as(w.FO, (db) => patientPackages(db, kept))).packages).toEqual([]);
    const used = (await w.sessions(bought.pkg)).find((x) => x.state === "redeemed")!;
    expect(await why(w.as(w.FO, (db) => requestReversal(db, key(), used.id, "Sesi tercatat pada pasien yang salah")))).toBe("ERR_NOT_AVAILABLE:merge_settled");
    // the rest of the package is hers to use, and the guard still refuses any other change of patient
    expect((await w.perform(dup, bought.pkg)).sessionId).toBeTruthy();
    await expect(w.h.admin.query(`update packages set patient_id = $2 where id = $1`, [bought.pkg, kept])).rejects.toThrow();
  });

  it("a package she had before the merge, used by the other: the package stays, the session's value is short", async () => {
    const { kept, dup } = await two();
    const had = await w.sell(w.FO, dup, item, 3_000_000);
    expect(await w.as(RO, (db) => mergeCheck(db, kept, dup))).toEqual({ packages: 1, balance: false, receivable: false }); // the warning before a merge
    const m = await merge(kept, dup);
    await w.perform(kept, had.pkg);
    expect(await undo(m)).toMatchObject({ moved: 0, short: 600_000 });
    expect((await shortage(m)).patient_id).toBe(dup);
  });

  it("an instalment package keeps its open bill and schedule together, and a waiting payout follows its person", async () => {
    const { kept, dup } = await two();
    const m = await merge(kept, dup);
    const bought = await w.sell(w.FO, kept, item, 1_000_000);
    await topUp(dup, 400_000);
    const { refund_id } = await w.as(w.FO, (db) => requestPayout(db, key(), kept, w.A.b1, { amount: 100_000, cause: "patient", reason: "Pasien minta uangnya kembali" }));
    const v = await view(m);
    await undo(m, v.rows!.filter((r) => r.asked).map(({ kind, id }) => ({ kind, id })));
    expect(await owner("packages", bought.pkg)).toBe(dup);
    expect(await owner("refunds", refund_id)).toBe(dup);
    expect(await w.balance(dup)).toBe(400_000);
    await tied();
  });
});

describe("a held DP", () => {
  // The appointment (made before the merge) and the DP taken for it while merged, written past the triggers: only their shape matters here.
  async function deposit(apptOf: string, pid: string, state = "held") {
    const [a, d] = [crypto.randomUUID(), crypto.randomUUID()];
    const t = w.A.tenantId;
    await w.h.admin.query(`begin; set local session_replication_role = replica;
      alter table appointments disable trigger user; alter table booking_deposits disable trigger user;
      insert into appointments (id, tenant_id, branch_id, patient_id, catalog_version_id, performer_staff_id, starts_at, ends_at, state, channel, created_by, created_as, created_at)
        values ('${a}', '${t}', '${w.A.b1}', '${apptOf}', '${w.facialV}', '${w.DOC.staffId}', now() + interval '2 days', now() + interval '2 days 1 hour', 'booked', 'phone', '${w.FO.staffId}', 'fo_cashier', now() - interval '1 day');
      insert into booking_deposits (id, tenant_id, branch_id, appointment_id, patient_id, catalog_version_id, receipt_id, method, amount, tax_category, is_pkp_at_receipt, vat_base, vat_amount, cutoff_hours, state,
          applied_line_id, decision_code, decided_by, decided_as, decided_at, command_key, received_by, received_as)
        values ('${d}', '${t}', '${w.A.b1}', '${a}', '${pid}', '${w.facialV}', gen_random_uuid(), 'cash', 200000, 'exempt_medical', false, 200000, 0, 24, '${state}',
          ${state === "applied" ? `gen_random_uuid(), 'applied_uji', '${w.FO.staffId}', 'fo_cashier', now()` : "null, null, null, null, null"}, '${d}', '${w.FO.staffId}', 'fo_cashier');
      alter table booking_deposits enable trigger user; alter table appointments enable trigger user; commit`);
    // enable trigger user makes them origin triggers again; the clinic's own are ALWAYS
    for (const table of ["booking_deposits", "appointments"]) await w.h.admin.query(
      `do $$ declare r record; begin for r in select tgname from pg_trigger where tgrelid = '${table}'::regclass and not tgisinternal loop execute format('alter table ${table} enable always trigger %I', r.tgname); end loop; end $$`);
    return d;
  }
  it("goes back to the person whose appointment it was for, without a question; the other's and a used one stay", async () => {
    const { kept, dup } = await two();
    const m = await merge(kept, dup);
    const [hers, his, used] = [await deposit(dup, kept), await deposit(kept, kept), await deposit(dup, kept, "applied")];
    const v = await view(m);
    expect(v.rows!.map((r) => [r.person, r.asked]).sort()).toEqual([["merged", false], ["survivor", false]]);
    await undo(m);
    expect(await Promise.all([hers, his, used].map((d) => owner("booking_deposits", d)))).toEqual([dup, kept, kept]);
    expect((await view(m)).counts).toEqual({ booking_deposit: 1 });
  });
  it("taken for an appointment booked on the kept data: the officer says whose; the appointment is named for the front desk; decided later, it is Sari's money", async () => {
    const { kept, dup } = await two();
    const m = await merge(kept, dup);
    const d = await deposit(kept, kept);
    await w.h.admin.query(`alter table appointments disable trigger appointments_guard; update appointments set created_at = now() where id = (select appointment_id from booking_deposits where id = '${d}'); alter table appointments enable always trigger appointments_guard`);
    const v = await view(m);
    expect(v).toMatchObject({ appointments: 1, open_visits: 0 });
    expect(v.rows!.map((r) => [r.kind, r.asked])).toEqual([["appointment", true]]);
    await undo(m, v.rows!.map(({ kind, id }) => ({ kind, id })));
    expect(await owner("booking_deposits", d)).toBe(dup);
    expect((await view(m)).appointments).toBe(1); // until the front desk makes it again on her name
    await w.h.admin.query(`select deposit_decide(d, 'moved_to_balance', 'clinic_cancel', $2, 'fo_cashier', null, null) from booking_deposits d where d.id = $1`, [d, w.FO.staffId]);
    expect([await w.balance(dup), await w.balance(kept)]).toEqual([200_000, 0]);
  });
});

// Second pass over P19 (migration merge_undo_repairs).
describe("what the undo must not leave behind", () => {
  const lineOf = async (visitId: string) => (await w.h.admin.query(`select l.id from invoice_lines l join invoices i on i.id = l.invoice_id where i.visit_id = $1`, [visitId])).rows[0].id as string;
  const all = (v: MergeView): Choice[] => v.rows!.filter((r) => r.asked).map(({ kind, id }) => ({ kind, id }));

  it("a refund of Sari's own older bill that landed in Rani's balance is hers without a question", async () => {
    const { kept, dup } = await two();
    const visitId = await w.visit(dup, w.A.b1);
    const { invoiceId } = await w.as(w.FO, (db) => openKasirInvoice(db, key(), { visitId, patientId: dup }));
    await w.as(w.FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: w.facial, quantity: 1 }]));
    await w.as(w.FO, (db) => receivePayment(db, key(), invoiceId, [{ method: "cash", amount: 600_000, cashTendered: 600_000 }] as never));
    const m = await merge(kept, dup);
    await w.as(w.FO, async (db) => requestRefund(db, key(), await lineOf(visitId), { amount: 600_000, reason: "Pasien batal tindakan", cause: "patient" }));
    expect(await w.balance(kept)).toBe(600_000);
    await treat(kept, 150_000);
    const v = await view(m);
    expect(v.rows!.map((r) => [r.person, r.asked]).sort()).toEqual([["merged", false], ["survivor", true]]);
    expect(await undo(m)).toMatchObject({ moved: 450_000, short: 150_000 });
    await tied();
  });

  it("the bill of a package goes with the package: Sari's next instalment takes her balance, never Rani's", async () => {
    const { kept, dup } = await two();
    const m = await merge(kept, dup);
    const bought = await w.sell(w.FO, kept, item, 1_000_000);
    await undo(m, all(await view(m)));
    expect(await owner("invoices", bought.invoiceId)).toBe(dup);
    await topUp(kept, 500_000);
    await topUp(dup, 500_000);
    await w.as(w.FO, (db) => receivePayment(db, key(), bought.invoiceId, [{ method: "balance", amount: 300_000 }] as never));
    expect([await w.balance(kept), await w.balance(dup)]).toEqual([500_000, 200_000]);
    await w.as(w.MGR, (db) => cancelPackage(db, key(), bought.pkg, "Pasien pindah kota"));
    expect([await w.balance(kept), await w.balance(dup)]).toEqual([500_000, 1_500_000]);
    await tied();
    // nothing else may change the patient of a bill, and Rani's package bill stays hers
    await expect(w.h.admin.query(`update invoices set patient_id = $2 where id = $1`, [bought.invoiceId, kept])).rejects.toThrow();
  });

  it("a package that stays with Rani keeps its bill with Rani", async () => {
    const { kept, dup } = await two();
    const m = await merge(kept, dup);
    const bought = await w.sell(w.FO, kept, item, 1_000_000);
    await undo(m);
    expect([await owner("packages", bought.pkg), await owner("invoices", bought.invoiceId)]).toEqual([kept, kept]);
  });

  it("a session settled against the other's balance, with nobody short, is not given back a second time", async () => {
    const { kept, dup } = await two();
    const had = await w.sell(w.FO, dup, item, 3_000_000);
    await topUp(kept, 600_000);
    const m = await merge(kept, dup);
    const { sessionId } = await w.perform(kept, had.pkg); // Rani used Sari's session (Rp600.000)
    await treat(kept, 600_000); // Sari used Rani's Rp600.000
    const sari = asked(await view(m), "balance_entry");
    expect(await undo(m, sari)).toMatchObject({ moved: 0, short: 0 });
    expect(await why(w.as(w.FO, (db) => requestReversal(db, key(), sessionId, "Sesi tercatat pada pasien yang salah")))).toBe("ERR_NOT_AVAILABLE:merge_settled");
  });

  it("a session still set aside for the other's visit goes back to its package; the page asks who came", async () => {
    const { kept, dup } = await two();
    const had = await w.sell(w.FO, dup, item, 3_000_000);
    const m = await merge(kept, dup);
    const v = await w.visit(kept, w.A.b1);
    const { sessionId } = await w.as(w.FO, (db) => reserveSession(db, key(), had.pkg, v));
    const before = await view(m);
    expect(before.rows!.map((r) => [r.kind, r.asked, r.items.map((i) => [i.item, i.kind])])).toEqual([["visit", true, [["package_session", "reserved"]]]]);
    expect(before.outcome).toMatchObject({ short: 0 });
    expect(before).toMatchObject({ visits: 1, open_visits: 1, appointments: 0 });
    expect(await undo(m)).toMatchObject({ short: 0 });
    expect((await w.sessions(had.pkg)).find((x) => x.id === sessionId)!.state).toBe("available");
  });

  it("a session whose treatment runs counts as used, once, also when it finishes after the undo; a result shown before it finished is stale", async () => {
    const { kept, dup } = await two();
    const had = await w.sell(w.FO, dup, item, 3_000_000);
    const m = await merge(kept, dup);
    const { v, items } = await w.visitWith(kept, w.A.b1, [w.facialV]);
    const { sessionId } = await w.as(w.FO, (db) => reserveSession(db, key(), had.pkg, v));
    const early = await view(m);
    const { executionId } = await w.as(w.DOC, (db) => startTreatment(db, key(), v, { planItemId: items[0], performerId: w.DOC.staffId, identityConfirmed: true }));
    expect(await why(w.as(RO, (db) => unmergeWithMoney(db, key(), m, REASON, [], early.outcome!.stamp)))).toBe("ERR_VERSION_CONFLICT:money_changed");
    expect(await undo(m)).toMatchObject({ short: 600_000 });
    await w.as(w.DOC, (db) => finishTreatment(db, key(), executionId, { outcome: "completed" }));
    expect((await w.sessions(had.pkg)).find((x) => x.id === sessionId)!.state).toBe("redeemed");
    expect(await why(w.as(w.FO, (db) => requestReversal(db, key(), sessionId, "Sesi tercatat pada pasien yang salah")))).toBe("ERR_NOT_AVAILABLE:merge_settled");
  });

  it("the same session, set aside for Sari herself, stays set aside", async () => {
    const { kept, dup } = await two();
    const had = await w.sell(w.FO, dup, item, 3_000_000);
    const m = await merge(kept, dup);
    const v = await w.visit(kept, w.A.b1);
    const { sessionId } = await w.as(w.FO, (db) => reserveSession(db, key(), had.pkg, v));
    await undo(m, all(await view(m)));
    expect((await w.sessions(had.pkg)).find((x) => x.id === sessionId)!.state).toBe("reserved");
  });

  it("two officers at the same moment: one undo, the money moves once", async () => {
    const { kept, dup } = await two();
    const m = await merge(kept, dup);
    await topUp(dup, 400_000);
    const v = await view(m);
    const mine = all(v);
    const go = (p: P) => why(w.as(p, (db) => unmergeWithMoney(db, key(), m, REASON, mine, v.outcome!.stamp)));
    expect((await Promise.all([go(RO), go(RO2)])).sort()).toEqual(["ERR_VERSION_CONFLICT:already_undone", "ok"]);
    expect([await w.balance(kept), await w.balance(dup)]).toEqual([0, 400_000]);
  });

  it("two people merged into one by mistake: each undo gives each her own, in either order; a very large amount too", async () => {
    for (const first of [0, 1]) {
      const { kept, dup } = await two();
      const third = await w.patient(w.A, w.A.b1, "Tuti Uji");
      const ms = [await merge(kept, dup), await merge(kept, third)];
      await topUp(dup, 100_000);
      await topUp(third, 900_000_000_000);
      const amount = [100_000, 900_000_000_000];
      for (const i of [first, 1 - first]) await undo(ms[i], asked(await view(ms[i]), "balance_entry", amount[i]));
      expect([await w.balance(kept), await w.balance(dup), await w.balance(third)]).toEqual([0, ...amount]);
      expect([await shortage(ms[0]), await shortage(ms[1])]).toEqual([undefined, undefined]);
    }
  });

  it("nothing happened while merged: nothing asked, nothing moved", async () => {
    const { kept, dup } = await two();
    const m = await merge(kept, dup);
    expect(await view(m)).toMatchObject({ rows: [], visits: 0, open_visits: 0, appointments: 0, outcome: { moved: 0, left: 0, short: 0 } });
    expect(await undo(m)).toMatchObject({ moved: 0, short: 0 });
    expect(await view(m)).toMatchObject({ moved: 0, counts: {}, shortage: null });
  });

  it("a payout waiting for Rani can still be read and withdrawn after her balance went back to Sari", async () => {
    const { kept, dup } = await two();
    const m = await merge(kept, dup);
    await topUp(dup, 400_000);
    await w.as(w.FO, (db) => requestPayout(db, key(), kept, w.A.b1, { amount: 100_000, cause: "patient", reason: "Pasien minta uangnya kembali" }));
    await undo(m, asked(await view(m), "balance_entry", 400_000));
    expect(await w.as(w.FO, (db) => payoutOptions(db, kept))).toMatchObject({ balance: 0, waiting: 100_000, room: 0 });
    expect(await w.as(w.FO, (db) => payoutOptions(db, dup))).toMatchObject({ balance: 400_000, waiting: 0, room: 400_000, cash: 0 }); // origin unknown: by transfer
  });
});

describe("the records and the people", () => {
  it("allergies recorded before the merge are separate again", async () => {
    const { kept, dup } = await two();
    const add = async (pid: string, value: string) => {
      const v = await w.visit(pid, w.A.b1);
      await w.as(w.FO, (db) => addAllergy(db, key(), v, value));
    };
    await add(kept, "Lateks"); await add(dup, "Penisilin");
    // what the next visit of each patient warns the front desk of
    const list = async (pid: string) => {
      const v = await w.visit(pid, w.A.b1);
      return (await w.as(w.DOC, (db) => openExam(db, key(), v)).then(({ examId }) => w.as(w.DOC, (db) => examSheet(db, v)).then((x) => ({ examId, x })))).x.cautions.map((c) => c.value).sort();
    };
    const m = await merge(kept, dup);
    expect(await list(kept)).toEqual(["Lateks", "Penisilin"]);
    await undo(m);
    expect([await list(kept), await list(dup)]).toEqual([["Lateks"], ["Penisilin"]]);
  });

  it("the plain undo still works and is never blocked by money: what nobody named stays", async () => {
    const { kept, dup } = await two();
    const m = await merge(kept, dup);
    await topUp(dup, 400_000);
    await w.as(RO, (db) => unmergePatients(db, key(), m, REASON));
    expect([await w.balance(kept), await w.balance(dup)]).toEqual([400_000, 0]);
  });

  it("money that moved after the page was opened refuses; a foreign or settled choice refuses", async () => {
    const { kept, dup } = await two();
    const m = await merge(kept, dup);
    await topUp(dup, 100_000);
    const v = await view(m);
    await topUp(dup, 50_000);
    expect(await why(w.as(RO, (db) => unmergeWithMoney(db, key(), m, REASON, [], v.outcome!.stamp)))).toBe("ERR_VERSION_CONFLICT:money_changed");
    expect(await why(undo(m, [{ kind: "visit", id: crypto.randomUUID() }]))).toBe("ERR_INVALID_INPUT:choices");
    expect(await why(w.as(RO, (db) => unmergeWithMoney(db, key(), m, "pendek", [], v.outcome!.stamp)))).toBe("ERR_INVALID_INPUT:reason");
  });

  it("the owner refuses: nothing is put back; the officer cannot withdraw the shortage", async () => {
    const { kept, dup } = await two();
    const m = await merge(kept, dup);
    await topUp(dup, 400_000);
    await treat(kept, 150_000);
    await undo(m, asked(await view(m), "balance_entry", 400_000));
    const s = await shortage(m);
    expect(await code(w.as(RO, (db) => db.query(`select approval_cancel($1)`, [s.approval_id])))).not.toBe("ok");
    await w.as(w.OWN, (db) => decideApproval(db, s.approval_id, false, "Sudah diselesaikan langsung"));
    expect(await shortage(m)).toMatchObject({ state: "refused", balance_entry_id: null });
    expect(await w.balance(dup)).toBe(250_000);
  });

  it("only a records officer of this clinic; no direct reads; the rows are never changed", async () => {
    const { kept, dup } = await two();
    const m = await merge(kept, dup);
    await topUp(dup, 100_000);
    const stamp = (await view(m)).outcome!.stamp;
    for (const p of [w.OWN, w.FIN, w.MGR, w.FO, w.DOC, w.AU]) {
      expect(await code(view(m, [], p)), p.role).toBe("ERR_FORBIDDEN");
      expect(await code(w.as(p, (db) => mergeCheck(db, kept, dup))), p.role).toBe("ERR_FORBIDDEN");
      expect(await code(w.as(p, (db) => unmergeWithMoney(db, key(), m, REASON, [], stamp))), p.role).toBe("ERR_FORBIDDEN");
    }
    expect(await code(view(m, [], BRO))).toBe("ERR_NOT_FOUND");
    expect(await code(w.as(BRO, (db) => mergeCheck(db, kept, dup)))).toBe("ERR_NOT_FOUND");
    expect(await code(w.as(BRO, (db) => unmergeWithMoney(db, key(), m, REASON, [], stamp)))).toBe("ERR_NOT_FOUND");
    for (const t of ["patient_merge_moves", "patient_merge_shortages"]) expect(await code(w.as(RO, (db) => db.query(`select 1 from ${t}`)))).toBe("raw:42501");
    // merges belong to the whole clinic: the officer of another branch may undo it too, and that branch bears a shortage
    await undo(m, asked(await view(m), "balance_entry"), RO2);
    for (const t of ["patient_merge_moves", "patient_merge_shortages"]) {
      await expect(w.h.admin.query(`delete from ${t}`), t).rejects.toThrow();
      await expect(w.h.admin.query(`truncate ${t} cascade`), t).rejects.toThrow();
    }
  });
});
