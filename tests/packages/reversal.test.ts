// P18 (RULEBOOK no. 37 REVERSAL; migration package_session_reversal): a package session counted on the wrong patient. Asked by the front office,
// answered in writing by the performer or the responsible doctor, decided by the owner; then the session (or its value on the balance), income,
// commission and unopened material are corrected together on the day of the decision. The journal and the sub-ledger stay equal, also for a
// restored package (part 1) and with the month locked.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ledgerPostingConsumer } from "../../src/modules/accounting/ledger/posting";
import { rollforward } from "../../src/modules/accounting/subledgers/subledgers";
import { publish } from "../../src/modules/catalog/catalog";
import { createRule, decideRuleVersion } from "../../src/modules/commission/commission";
import { createDepot } from "../../src/modules/inventory/depots/depots";
import { receiveCosted } from "../../src/modules/inventory/costing/costing";
import { saveItem } from "../../src/modules/inventory/stock";
import { runPackageExpiryScan } from "../../src/modules/packages/expiry";
import { packageExtension, restorePackage } from "../../src/modules/packages/extension";
import { cancelPackage, patientPackages, topUpBalance } from "../../src/modules/packages/packages";
import { answerReversal, decideReversal, requestReversal, reversalsForMe, sessionReversal } from "../../src/modules/packages/reversal";
import { runOutboxBatch } from "../../src/workers/outbox";
import { code, dayAt, key, type P, type PackageWorld, packageWorld, why } from "./package-world";

let w: PackageWorld;
let item: string; let serum: string; let main: string; let room: string;
beforeAll(async () => {
  w = await packageWorld();
  item = await w.packageItem("P18-R", 5_000_000, [{ serviceItemId: w.facial, count: 5 }]);
  const r = await w.as(w.FIN, (db) => createRule(db, key(), { contributionType: "performer", name: "Pelaksana", kind: "fixed", fixedAmount: 50_000 }));
  await w.as(w.OWN, (db) => decideRuleVersion(db, key(), r.versionId, "activate"));
  const cat = (await w.as(w.OWN, (db) => publish(db, { kind: "material", code: "P18-SRM" }, { name: "Serum Ampul", tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 1_000 } as never, "Bahan"))).itemId;
  serum = (await w.as(w.PH, (db) => saveItem(db, key(), null, { catalogItemId: cat, unit: "ampul", storage: "ruang", highValue: false, active: true } as never))).itemId;
  main = (await w.h.admin.query(`select id from depots where branch_id = $1 and is_default`, [w.A.b1])).rows[0].id;
  const roomId = (await w.h.admin.query(`insert into rooms (tenant_id, branch_id, name, kind) values ($1, $2, 'Ruang P18', 'treatment') returning id`, [w.A.tenantId, w.A.b1])).rows[0].id;
  room = (await w.as(w.PH, (db) => createDepot(db, key(), { branchId: null, name: "Depot P18", kind: "ruang", roomId }))).depotId;
  await w.as(w.PH, (db) => receiveCosted(db, key(), null, { itemId: serum, batchNo: "P18-1", expiry: dayAt(300), quantity: "100", reason: "stok_awal", unitCost: 1_000 }));
}, 300_000);
afterAll(() => w?.close());

const drain = async () => {
  for (let i = 0; i < 30; i++) {
    const [x] = await runOutboxBatch(w.worker, [ledgerPostingConsumer], { worker: "p18", limit: 200, leaseSeconds: 5 });
    if (x.done + x.skipped + x.failed === 0) break;
  }
};
const gl = async (account: string, branch?: string) =>
  Number((await w.h.admin.query(`select coalesce(sum(l.debit - l.credit), 0)::bigint b from journal_lines l join ledger_accounts a on a.id = l.account_id
     where l.tenant_id = $1 and a.key = $2 and ($3::uuid is null or l.branch_id = $3)`, [w.A.tenantId, account, branch ?? null])).rows[0].b);
const journal = async (postingKey: string) =>
  (await w.h.admin.query(`select a.key, l.branch_id, l.debit::int d, l.credit::int c from journal_entries e join journal_lines l on l.entry_id = e.id
     join ledger_accounts a on a.id = l.account_id where e.tenant_id = $1 and e.posting_key = $2 order by a.key, l.branch_id`, [w.A.tenantId, postingKey])).rows.map((x) => [x.key, x.branch_id, x.d, x.c]);
const sub = async (ledger: string, branch?: string) =>
  Number((await w.h.admin.query(`select coalesce(sum(amount), 0)::bigint s from subledger_movements($1, array[$2]) where $3::uuid is null or branch_id = $3`, [w.A.tenantId, ledger, branch ?? null])).rows[0].s);
// The journal and the sub-ledger tell the same story, per branch where money sits, and the live check finds no difference.
async function tied() {
  await drain();
  for (const b of [w.A.b1, w.A.b2]) {
    expect(await sub("package_liability", b)).toBe(0 - (await gl("liability_packages", b)));
    expect(await sub("inter_branch", b)).toBe(0 - (await gl("inter_branch_clearing", b)));
    expect(await sub("patient_balance", b)).toBe(0 - (await gl("liability_patient_balance", b)));
  }
  const r = await w.as(w.FIN, (db) => rollforward(db, { from: dayAt(-1), to: dayAt(0, "Asia/Jayapura"), branchId: null }));
  expect(r.checks.package_liability).toMatchObject({ mismatches: 0 });
}
const bought = async (fo = w.FO) => {
  const pid = await w.patient(w.A, w.A.b1);
  return { pid, ...(await w.sell(fo, pid, item, 5_000_000)) };
};
const ask = (p: P, session: string, k = key()) => w.as(p, (db) => requestReversal(db, k, session, "Sesi tercatat pada pasien yang salah"));
const answer = (p: P, id: string, yes = true, un: { lineId: string; quantity: number }[] = []) => w.as(p, (db) => answerReversal(db, key(), id, yes, "Saya tidak merawat pasien ini", un));
const decide = (p: P, id: string, yes = true, reason: string | null = null, k = key()) => w.as(p, (db) => decideReversal(db, k, id, yes, reason));
const commission = async (execution: string) => (await w.h.admin.query(
  `select coalesce(sum(e.amount), 0)::int + coalesce((select sum(a.amount) from commission_adjustments a join commission_entitlements x on x.id = a.entitlement_id
     join commission_contributions c2 on c2.id = x.contribution_id where c2.source_id = $1), 0)::int net
     from commission_entitlements e join commission_contributions c on c.id = e.contribution_id where c.source_id = $1`, [execution])).rows[0].net as number;
const k2 = async () => Number((await w.h.admin.query(`select coalesce(sum(amount), 0) s from kpi_k2_facts($1) where dim = 'session'`, [w.A.tenantId])).rows[0].s);

describe("no. 37: asked, answered, decided", () => {
  let s: Awaited<ReturnType<typeof bought>>;
  let e: Awaited<ReturnType<PackageWorld["perform"]>>;
  beforeEach(async () => {
    s = await bought();
    e = await w.perform(s.pid, s.pkg);
  });

  it("approved on an open package: the session comes back, income and commission are taken off today, the count is right", async () => {
    const before = { k2: await k2(), rev: (await drain(), await gl("revenue_treatment")) };
    expect(await commission(e.executionId)).toBe(50_000);
    const { reversalId } = await ask(w.FO, e.sessionId);
    expect(await answer(w.DOC, reversalId)).toBe("confirmed");
    const k = key();
    expect(await decide(w.OWN, reversalId, true, null, k)).toEqual({ state: "approved", amount: 1_000_000, to: "package" });
    expect(await decide(w.OWN, reversalId, true, null, k)).toEqual({ state: "approved", amount: 1_000_000, to: "package" }); // double click
    expect((await w.sessions(s.pkg)).map((x) => [x.seq, x.state])).toEqual([[1, "reversed"], [2, "available"], [3, "available"], [4, "available"], [5, "available"], [6, "available"]]);
    const shown = (await w.as(w.FO, (db) => patientPackages(db, s.pid))).packages[0];
    expect(shown).toMatchObject({ redeemed: 0, unlocked_value: 5_000_000, paid: 5_000_000 });
    expect(shown.sessions[5]).toMatchObject({ replaces_seq: 1, value: 1_000_000 });
    expect(await commission(e.executionId)).toBe(0);
    expect(await k2()).toBe(before.k2 - 1_000_000);
    await tied();
    expect(await gl("revenue_treatment")).toBe(before.rev + 1_000_000); // a debit takes it off
    expect(await journal(`session_reversed:${reversalId}`)).toEqual([["liability_packages", w.A.b1, 0, 1_000_000], ["revenue_treatment", w.A.b1, 1_000_000, 0]]);
    // the replacement works, and the corrected treatment stays in the history
    expect((await w.perform(s.pid, s.pkg)).sessionId).toBeTruthy();
    expect((await w.h.admin.query(`select state from treatment_executions where id = $1`, [e.executionId])).rows[0].state).toBe("finished");
    await tied();
  });

  it("the room says it did happen: nothing changes, and a new request is possible; the owner can also refuse, with a reason", async () => {
    const a = await ask(w.FO, e.sessionId);
    expect(await why(ask(w.FO, e.sessionId))).toBe("ERR_VERSION_CONFLICT:reversal_open");
    expect(await answer(w.DOC, a.reversalId, false)).toBe("denied");
    expect(await why(decide(w.OWN, a.reversalId))).toBe("ERR_VERSION_CONFLICT:reversal_decided");
    const b = await ask(w.MGR, e.sessionId);
    expect(await why(decide(w.OWN, b.reversalId))).toBe("ERR_VERSION_CONFLICT:reversal_unanswered");
    await answer(w.FH, b.reversalId);
    expect(await why(decide(w.OWN, b.reversalId, false))).toBe("ERR_INVALID_INPUT:reason");
    expect(await decide(w.OWN, b.reversalId, false, "Bukti belum cukup")).toEqual({ state: "rejected" });
    expect((await w.sessions(s.pkg))[0].state).toBe("redeemed");
    expect(await commission(e.executionId)).toBe(50_000);
  });

  it("three different people; only the performer, the responsible doctor or the facility head answers; wrong role, branch and clinic refused", async () => {
    for (const p of [w.OWN, w.BC, w.DOC, w.NUR, w.FIN, w.AU]) expect(await code(ask(p, e.sessionId)), p.role).toBe("ERR_FORBIDDEN");
    expect(await code(ask(w.FO2, e.sessionId))).toBe("ERR_FORBIDDEN");
    expect(await code(ask(w.BMGR, e.sessionId))).toBe("ERR_NOT_FOUND");
    const { reversalId } = await ask(w.FO, e.sessionId);
    for (const p of [w.NUR, w.FO, w.MGR, w.OWN, w.BC, w.AU]) expect(await code(answer(p, reversalId)), p.role).toBe("ERR_FORBIDDEN");
    expect(await code(answer({ ...w.DOC, branch: w.A.b2 }, reversalId))).toBe("ERR_FORBIDDEN");
    await answer(w.DOC, reversalId);
    for (const p of [w.FO, w.MGR, w.DOC, w.FH, w.FIN, w.AU]) expect(await code(decide(p, reversalId)), p.role).toBe("ERR_FORBIDDEN");
    expect(await code(decide(w.BOWN, reversalId))).toBe("ERR_NOT_FOUND");
    for (const p of [w.NUR, w.BMGR, w.BOWN]) expect(await code(w.as(p, (db) => sessionReversal(db, e.sessionId))), p.role).toBe("ERR_NOT_FOUND");
    expect(await code(w.as(w.BC, (db) => sessionReversal(db, e.sessionId)))).toBe("ERR_FORBIDDEN");
    for (const p of [w.BC, w.FIN, w.AU]) expect(await code(w.as(p, (db) => reversalsForMe(db))), p.role).toBe("ERR_FORBIDDEN");
  });

  it("each person sees what waits for them; the auditor sees no name", async () => {
    const mine = async (p: P) => (await w.as(p, (db) => reversalsForMe(db))).map((x) => x.session_id).includes(e.sessionId);
    const { reversalId } = await ask(w.FO, e.sessionId);
    expect([await mine(w.DOC), await mine(w.FH), await mine(w.NUR), await mine(w.OWN), await mine(w.FO), await mine(w.FO2), await mine(w.BOWN)]).toEqual([true, true, false, false, true, false, false]);
    expect(await w.as(w.DOC, (db) => sessionReversal(db, e.sessionId))).toMatchObject({ can_answer: true, can_decide: false, can_request: false });
    await answer(w.DOC, reversalId);
    expect([await mine(w.DOC), await mine(w.OWN)]).toEqual([false, true]);
    expect(await w.as(w.OWN, (db) => sessionReversal(db, e.sessionId))).toMatchObject({ can_answer: false, can_decide: true });
    expect((await w.as(w.AU, (db) => sessionReversal(db, e.sessionId))).patient?.name).toBeNull();
  });

  it("nothing is deleted or rewritten: a counted session changes only through an approved reversal, once", async () => {
    await expect(w.h.admin.query(`update package_sessions set state = 'reversed', reversed_at = now(), version = version + 1 where id = $1`, [e.sessionId])).rejects.toMatchObject({ code: "42501" });
    const { reversalId } = await ask(w.FO, e.sessionId);
    await answer(w.DOC, reversalId);
    await decide(w.OWN, reversalId);
    await expect(w.h.admin.query(`update package_sessions set version = version + 1 where id = $1`, [e.sessionId])).rejects.toMatchObject({ code: "42501" });
    await expect(w.h.admin.query(`update package_session_reversals set amount = 1 where id = $1`, [reversalId])).rejects.toMatchObject({ code: "42501" });
    await expect(w.h.admin.query(`delete from package_session_reversals where id = $1`, [reversalId])).rejects.toMatchObject({ code: "42501" });
    expect(await why(ask(w.FO, e.sessionId))).toBe("ERR_VERSION_CONFLICT:not_counted");
  });
});

describe("no. 37: money and stock around it", () => {
  const corrected = async (sessionId: string, by = w.DOC, fo = w.FO) => {
    const { reversalId } = await ask(fo, sessionId);
    await answer(by, reversalId);
    return { reversalId, r: await decide(w.OWN, reversalId) };
  };
  it("a closed package: the value goes to the patient balance", async () => {
    const s = await bought();
    const e = await w.perform(s.pid, s.pkg);
    await w.h.admin.query(`update visits set closed_at = now(), closed_by = checked_in_by, payment = 'done' where id = $1`, [e.visit]);
    await w.setEnd(s.pkg, `${dayAt(-1)} 12:00:00`);
    await runPackageExpiryScan(w.worker);
    expect(await w.balance(s.pid)).toBe(4_000_000);
    const { reversalId, r } = await corrected(e.sessionId);
    expect(r).toEqual({ state: "approved", amount: 1_000_000, to: "balance" });
    expect(await w.balance(s.pid)).toBe(5_000_000);
    expect(await w.sessions(s.pkg)).toHaveLength(5);
    await tied();
    expect(await journal(`session_reversed:${reversalId}`)).toEqual([["liability_patient_balance", w.A.b1, 0, 1_000_000], ["revenue_treatment", w.A.b1, 1_000_000, 0]]);
  });
  it("performed at another branch: income leaves that branch, the value goes back to the branch that sold it", async () => {
    const s = await bought();
    const e = await w.perform(s.pid, s.pkg, w.FO2);
    await drain();
    const c = [await gl("inter_branch_clearing", w.A.b1), await gl("inter_branch_clearing", w.A.b2)];
    await corrected(e.sessionId, { ...w.DOC, branch: w.A.b2 }, w.FO2);
    await tied();
    expect([await gl("inter_branch_clearing", w.A.b1), await gl("inter_branch_clearing", w.A.b2)]).toEqual([c[0] + 1_000_000, c[1] - 1_000_000]);
  });
  it("only what is still unopened goes back to the room's stock, with its cost", async () => {
    const s = await bought();
    const e = await w.perform(s.pid, s.pkg, w.FO, w.DOC, { itemId: serum, quantity: "5", roomDepotId: room, fromDepotId: main });
    const held = async () => Number((await w.h.admin.query(`select coalesce(sum(quantity), 0) q from batch_holdings where depot_id = $1 and item_id = $2`, [room, serum])).rows[0].q);
    expect(await held()).toBe(0);
    const { reversalId } = await ask(w.FO, e.sessionId);
    const d = await w.as(w.DOC, (db) => sessionReversal(db, e.sessionId));
    expect(d.materials).toMatchObject([{ name: "Serum Ampul", unit: "ampul", quantity: 5, unopened: 0 }]);
    const line = d.materials[0].line_id;
    for (const bad of [6, 1.5, 0, -1]) expect(await why(answer(w.DOC, reversalId, true, [{ lineId: line, quantity: bad }]))).toBe("ERR_INVALID_INPUT:unopened");
    expect(await why(answer(w.DOC, reversalId, true, [{ lineId: line, quantity: 2 }, { lineId: line, quantity: 2 }]))).toBe("ERR_INVALID_INPUT:unopened");
    await answer(w.DOC, reversalId, true, [{ lineId: line, quantity: 2 }]);
    await decide(w.OWN, reversalId);
    expect(await held()).toBe(2);
    expect((await w.h.admin.query(`select kind, quantity::int q from stock_movements where source_id = $1`, [reversalId])).rows).toEqual([{ kind: "adjust", q: 2 }]);
    await drain();
    expect(await journal(`session_reversed_stock:${reversalId}`)).toEqual([["inventory", w.A.b1, 2_000, 0], ["materials_cost", w.A.b1, 0, 2_000]]);
    await tied();
  });
  it("a month already locked keeps its numbers: the correction posts in the open one", async () => {
    const s = await bought();
    const e = await w.perform(s.pid, s.pkg);
    await drain();
    const m = dayAt().slice(0, 7);
    await w.h.admin.query(`insert into ledger_periods (tenant_id, period, locked_by, command_key) values ($1, $2, $3, $4)`, [w.A.tenantId, m, w.OWN.staffId, `lock-${key()}`]);
    const { reversalId } = await corrected(e.sessionId);
    await drain();
    const p = (await w.h.admin.query(`select period > $2 as later, original_period from journal_entries where posting_key = $1`, [`session_reversed:${reversalId}`, m])).rows;
    expect(p).toEqual([{ later: true, original_period: m }]);
  });
  it("a package restored with money paid in at another branch: that part crosses between the branches, in the journal and in the lists", async () => {
    const s = await bought();
    await w.as(w.FO2, (db) => topUpBalance(db, key(), s.pid, null, { method: "cash", amount: 2_000_000, cashTendered: 2_000_000 }));
    await w.backdate(s.pkg, 60);
    await w.setEnd(s.pkg, `${dayAt(-1)} 12:00:00`);
    await runPackageExpiryScan(w.worker);
    await drain();
    const c = [await gl("inter_branch_clearing", w.A.b1), await gl("inter_branch_clearing", w.A.b2)];
    const d = (await w.as(w.MGR, (db) => packageExtension(db, s.pkg))).restore;
    await w.as(w.MGR, (db) => restorePackage(db, key(), s.pkg, { from: dayAt(-9), until: dayAt(-5), reason: "Alat rusak", sessions: d.sessions, value: d.value }));
    await tied(); // the oldest money goes first: 2.000.000 of branch 2, then 3.000.000 of the 5.000.000 of branch 1
    expect([await gl("inter_branch_clearing", w.A.b1), await gl("inter_branch_clearing", w.A.b2)]).toEqual([c[0] + 2_000_000, c[1] - 2_000_000]);
  });
  it("a restored package posts balance to package liability, and its session pays the performer and can be corrected too", async () => {
    const s = await bought();
    await w.backdate(s.pkg, 60);
    await w.setEnd(s.pkg, `${dayAt(-1)} 12:00:00`);
    await runPackageExpiryScan(w.worker);
    const d = (await w.as(w.MGR, (db) => packageExtension(db, s.pkg))).restore;
    const r = await w.as(w.MGR, (db) => restorePackage(db, key(), s.pkg, { from: dayAt(-9), until: dayAt(-5), reason: "Alat rusak", sessions: d.sessions, value: d.value }));
    await tied();
    expect(await journal(`package_restored:${r.package_id}`)).toEqual([["liability_packages", w.A.b1, 0, 5_000_000], ["liability_patient_balance", w.A.b1, 5_000_000, 0]]);
    const e = await w.perform(s.pid, r.package_id);
    expect(await commission(e.executionId)).toBe(50_000);
    expect((await corrected(e.sessionId)).r).toMatchObject({ to: "package" });
    expect(await commission(e.executionId)).toBe(0);
    await tied();
    // cancelled later, its unused value goes back to the balance once
    const b = await w.balance(s.pid);
    await w.as(w.MGR, (db) => cancelPackage(db, key(), r.package_id, "Pasien pindah kota"));
    expect(await w.balance(s.pid)).toBe(b + 5_000_000);
    await tied();
  });
  it("the wrong patient's visit still open: the corrected treatment is never offered for her bill", async () => {
    const s = await bought();
    const e = await w.perform(s.pid, s.pkg);
    const cover = async () => (await w.h.admin.query(`select count(*)::int n from visit_session_cover($1, $2)`, [w.A.tenantId, e.visit])).rows[0].n;
    const before = await cover();
    await corrected(e.sessionId);
    expect([before, await cover()]).toEqual([before, before]);
  });
});
