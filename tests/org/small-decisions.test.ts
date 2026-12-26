// The small decisions of q-day on the database and in the texts (0337): one patient number shown from an own task (N1), which visit an intake notice is
// about (N2), the only owner and the shortage of an own undone merge (51), medicine handed over before payment in Aktivitas Mencurigakan (N4), a line
// break is no clinical change (N6), visits beside the two records of a merge (N7), the drawer a first payment takes over (N8) and the work a leaver
// left, for the manager's home (P28-3). Every refusal: role, branch, clinic, closed, someone else's. Synthetic data only (MIG-2).
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { withTakenFloat } from "../../src/modules/accounting/cash/cash";
import { decideApproval } from "../../src/modules/approvals/approvals";
import { inboxDetail } from "../../src/modules/approvals/inbox";
import { handOver } from "../../src/modules/accounting/cash/cash";
import { issueKasirInvoice, openKasirInvoice, receivePayment } from "../../src/modules/cashier/kasir/kasir";
import { openShift, submitShiftCount } from "../../src/modules/cashier/shifts/shifts";
import { publish } from "../../src/modules/catalog/catalog";
import { followupPhone } from "../../src/modules/crm/followups/followups";
import { branchLeftWork } from "../../src/modules/org/staff/leaving";
import { topUpBalance } from "../../src/modules/packages/packages";
import { mergePatients, mergeView, mergeVisits, unmergeWithMoney } from "../../src/modules/patients/merge/merge";
import { unusual } from "../../src/modules/reporting/review/review";
import { dayAt, key, type P, type PackageWorld, packageWorld, why } from "../packages/package-world";

vi.mock("server-only", () => ({}));
let w: PackageWorld;
let CS: P; let BC2: P; let BCB: P; let BCS: P; let RO: P; let BRO: P; let FOX: P; let BDOC: P;
const one = async (sql: string, a: unknown[] = []) => (await w.h.admin.query(sql, a)).rows[0];
// rows the writers stamp themselves: the guards of these tables are off for this statement only
async function raw<R>(tables: string[], fn: () => Promise<R>): Promise<R> {
  const off: [string, string][] = [];
  for (const t of tables) for (const r of (await w.h.admin.query(`select tgname from pg_trigger where tgrelid = $1::regclass and not tgisinternal and tgenabled <> 'D'`, [t])).rows) off.push([t, r.tgname]);
  for (const [t, g] of off) await w.h.admin.query(`alter table ${t} disable trigger ${g}`);
  try { return await fn(); } finally { for (const [t, g] of off) await w.h.admin.query(`alter table ${t} enable always trigger ${g}`); }
}
beforeAll(async () => {
  w = await packageWorld();
  CS = await w.person(w.A, "central_cs"); BC2 = await w.person(w.A, "bc", w.A.b1); BCB = await w.person(w.A, "bc", w.A.b2); BCS = await w.person(w.B, "central_cs");
  RO = await w.person(w.A, "records_officer", w.A.b1); BRO = await w.person(w.B, "records_officer", w.B.b1); FOX = await w.person(w.A, "fo_cashier", w.A.b1);
  BDOC = await w.person(w.B, "doctor", w.B.b1);
}, 300_000);
afterAll(() => w?.close());

describe("N1: Tampilkan Nomor", () => {
  let nth = 0;
  async function task(o: { rule?: "receivable" | "control_due" | "dormant"; queue?: string; to?: P; state?: string; phone?: string | null } = {}) {
    const pid = await w.patient(w.A, w.A.b1, "Rahasia Nomor");
    if (o.phone !== null) await raw(["contact_points"], () => w.h.admin.query(`insert into contact_points (tenant_id, patient_id, kind, value, is_primary) values ($1, $2, 'phone', $3, true)`, [w.A.tenantId, pid, o.phone ?? `+62811000${String(++nth).padStart(4, "0")}`]));
    const rule = o.rule ?? "receivable";
    const kind = { receivable: "receivable", control_due: "consultation_control", dormant: "patient" }[rule];
    const id = (await raw(["followups"], () => w.h.admin.query(`insert into followups (tenant_id, branch_id, patient_id, rule_code, source_kind, source_id, step, role_queue, assignee_staff_id, assigned_at, original_due_on, due_on, state, outcome, closed_by, closed_as, closed_at)
      values ($1, $2, $3, $4, $5, $6, 'uji', $7, $8, case when $8::uuid is not null then now() end, current_date, current_date, $9, case when $9 <> 'open' then 'dihubungi' end, case when $9 <> 'open' then $10::uuid end, case when $9 <> 'open' then 'central_cs' end, case when $9 <> 'open' then now() end) returning id`,
      [w.A.tenantId, w.A.b1, pid, rule, kind, rule === "dormant" ? pid : crypto.randomUUID(), rule === "control_due" ? "bc" : "cs", o.to?.staffId ?? null, o.state ?? "open", CS.staffId]))).rows[0].id as string;
    return { id, pid };
  }
  const show = (p: P, id: string) => w.as(p, (db) => followupPhone(db, id));
  const logged = async (pid: string) => (await one(`select count(*)::int n from audit_events where tenant_id = $1 and reason_code = 'followup_phone_shown' and object_id = $2`, [w.A.tenantId, pid])).n as number;

  it("whoever holds the task, or may take it, sees that one number; each showing is in the audit log", async () => {
    const free = await task(); const mine = await task({ to: CS }); const ctl = await task({ rule: "control_due", to: w.BC });
    expect(await show(CS, free.id)).toMatch(/^\+62811/);
    expect(await show(CS, mine.id)).toMatch(/^\+62811/);
    expect(await show(w.BC, ctl.id)).toMatch(/^\+62811/);
    expect(await show(CS, free.id)).toMatch(/^\+62811/);
    expect(await logged(free.pid)).toBe(2);
    expect(await show(CS, (await task({ phone: null })).id)).toBeNull();
  });
  it("closed, someone else's, another branch, another clinic, another role: refused without a number and without a log line", async () => {
    const closed = await task({ state: "done" }); const other = await task({ rule: "control_due", to: BC2 }); const free = await task();
    expect(await why(show(CS, closed.id))).toBe("ERR_VERSION_CONFLICT:followup_closed");
    expect(await why(show(w.BC, other.id))).toMatch(/^ERR_(FORBIDDEN:followup_not_own|NOT_FOUND)/);
    for (const p of [BCB, BCS]) expect(await why(show(p, other.id)), p.role).toMatch(/^ERR_NOT_FOUND/);
    for (const p of [w.OWN, w.MGR, w.FO, w.DOC, w.NUR, w.FIN, w.AU]) expect(await why(show(p, free.id)), p.role).toMatch(/^ERR_FORBIDDEN/);
    for (const t of [closed, other, free]) expect(await logged(t.pid)).toBe(0);
  });
  it("a task that is promotion needs the consent for promotion", async () => {
    expect(await why(show(CS, (await task({ rule: "dormant" })).id))).toMatch(/^ERR_(FORBIDDEN:promo_blocked|NOT_FOUND)/);
  });
});

describe("N2: which visit an intake notice is about", () => {
  const read = async (p: P, ids: string[]) => w.as(p, async (db) => (await db.query(`select intake_notice_visits($1::uuid[]) r`, [ids])).rows[0].r as Record<string, { number: string | null; at: string; timezone: string }>);
  it("number and time of arrival for who examines there; nothing for a visit without a notice, another branch or another clinic; other roles refused", async () => {
    const [v, quiet] = [await w.visit(await w.patient(w.A, w.A.b1), w.A.b1), await w.visit(await w.patient(w.A, w.A.b1), w.A.b1)];
    await raw(["notifications"], () => w.h.admin.query(`insert into notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id) values ($1, 'intake_ready', 'doctor', $2, 'visit', $3)`, [w.A.tenantId, w.A.b1, v]));
    await raw(["queue_tickets"], () => w.h.admin.query(`insert into queue_tickets (tenant_id, branch_id, queue_date, seq, prefix, visit_id) values ($1, $2, current_date, 7, 'A', $3)`, [w.A.tenantId, w.A.b1, v]));
    const r = await read(w.DOC, [v, quiet]);
    expect(Object.keys(r)).toEqual([v]);
    expect(r[v]).toMatchObject({ number: "A-007", timezone: "Asia/Jakarta" });
    expect(JSON.stringify(r)).not.toContain("Pasien");
    expect(Object.keys(await read(w.FH, [v]))).toEqual([v]);
    expect(await read(await w.person(w.A, "doctor", w.A.b2), [v])).toEqual({}); // works at the other branch only
    expect(await read(BDOC, [v])).toEqual({});
    for (const p of [w.NUR, w.OWN, w.FO]) expect(await why(read(p, [v])), p.role).toMatch(/P0|42501|FORBIDDEN/);
  });
});

describe("51: the only owner undid the merge", () => {
  const REASON = "Dua orang yang berbeda, salah digabung";
  // The owner is a records officer too, and undoes a merge that leaves a shortage.
  async function short(by: P) {
    const kept = await w.patient(w.A, w.A.b1, "Rani Uji"), dup = await w.patient(w.A, w.A.b1, "Sari Uji");
    const { mergeId } = await w.as(by, (db) => mergePatients(db, key(), kept, dup, REASON));
    await w.as(w.FO, (db) => topUpBalance(db, key(), dup, w.A.b1, { method: "cash", amount: 400_000, cashTendered: 400_000 } as never));
    const visitId = await w.visit(kept, w.A.b1);
    const { invoiceId } = await w.as(w.FO, (db) => openKasirInvoice(db, key(), { visitId, patientId: kept }));
    await w.as(w.FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: w.facial, quantity: 1 }]));
    await w.as(w.FO, (db) => receivePayment(db, key(), invoiceId, [{ method: "balance", amount: 150_000 }, { method: "cash", amount: 450_000, cashTendered: 450_000 }] as never));
    const v = await w.as(by, (db) => mergeView(db, mergeId, []));
    const sari = v.rows!.filter((r) => r.asked && r.items.some((i) => i.amount === 400_000)).map(({ kind, id }) => ({ kind, id }));
    const x = await w.as(by, (db) => mergeView(db, mergeId, sari));
    await w.as(by, (db) => unmergeWithMoney(db, key(), mergeId, REASON, sari, x.outcome!.stamp));
    return (await one(`select approval_id a from patient_merge_shortages where merge_id = $1`, [mergeId])).a as string;
  }
  const own = async () => {
    const { assignBranch, assignRole } = await import("../../src/modules/org/identity");
    const rid = await assignRole(w.h.admin, { tenantId: w.A.tenantId, staffId: w.OWN.staffId, role: "records_officer" });
    await assignBranch(w.h.admin, { tenantId: w.A.tenantId, staffRoleId: rid, branchId: w.A.b1 });
    return { ...w.OWN, role: "records_officer", branch: w.A.b1 } as P;
  };
  it("a written reason and a mark; with a second owner that one decides; another clinic sees nothing", async () => {
    const me = await own();
    const id = await short(me);
    const detail = (p: P) => w.as(p, (db) => inboxDetail(db, { staffId: p.staffId, role: p.role }, id));
    expect(await detail(w.OWN)).toMatchObject({ blocked: null, alone: true });
    expect(await detail(w.BOWN)).toBeNull();
    for (const bad of [undefined, "", "pendek"]) expect(await why(w.as(w.OWN, (db) => decideApproval(db, id, true, bad)))).toBe("ERR_FORBIDDEN:alone_reason");
    const second = await w.person(w.A, "owner");
    expect(await detail(w.OWN)).toMatchObject({ blocked: "own-request", alone: false });
    expect(await why(w.as(w.OWN, (db) => decideApproval(db, id, true, "Sudah dicek dengan struk")))).toMatch(/^ERR_APPROVER_IS_REQUESTER/);
    await w.h.admin.query(`update memberships set effective_to = now() where id = (select membership_id from staff where id = $1)`, [second.staffId]);
    await w.as(w.OWN, (db) => decideApproval(db, id, true, "Sudah dicek dengan struk"));
    expect(await one(`select state, decided_by = requested_by self from approvals where id = $1`, [id])).toEqual({ state: "approved", self: true });
    expect(await why(w.as(w.OWN, (db) => decideApproval(db, id, true, "Sudah dicek dengan struk")))).toMatch(/^ERR_VERSION_CONFLICT/); // a second press
    const rows = (await w.as(w.AU, (db) => unusual(db, { from: dayAt(-1), to: dayAt(), branchId: null }))).rows.filter((r) => r.kind === "own_decision");
    expect(rows).toMatchObject([{ amount: 150_000, marks: ["merge"], by: { role: "records_officer" }, ok: { role: "owner" } }]);
    expect((await w.as(w.BOWN, (db) => unusual(db, { from: dayAt(-1), to: dayAt(), branchId: null }))).rows).toEqual([]);
  });
});

describe("N7: visits beside the two records", () => {
  it("counts over the whole clinic; the records officer only; another clinic gets nothing", async () => {
    const [a, b] = [await w.patient(w.A, w.A.b1), await w.patient(w.A, w.A.b2)];
    await w.visit(a, w.A.b1); await w.visit(a, w.A.b2);
    const r = await w.as(RO, (db) => mergeVisits(db, [a, b]));
    expect([r[a].n, r[b]]).toEqual([2, { n: 0, last: null }]);
    expect(await w.as(BRO, (db) => mergeVisits(db, [a, b]))).toEqual({});
    for (const p of [w.OWN, w.FO, w.DOC]) expect(await why(w.as(p, (db) => mergeVisits(db, [a]))), p.role).toMatch(/^ERR_FORBIDDEN/);
  });
  it("neither record is chosen for the person", async () => {
    const { MergeForm } = await import("../../src/app/(app)/pasien/gabung/forms");
    const html = renderToStaticMarkup(createElement(MergeForm, { ctx: { t: "t", r: "records_officer", b: "" } as never, a: { id: key(), label: "Rani", detail: "Kunjungan: 7" }, b: { id: key(), label: "Sari", detail: "Kunjungan: belum pernah" } }));
    expect(html).toContain("Kunjungan: 7");
    expect(html).not.toMatch(/type="radio"[^>]*checked/);
  });
});

describe("N8: the first payment takes over the drawer a colleague left", () => {
  const sell = async (p: P) => {
    const { invoiceId } = await w.as(p, async (db) => openKasirInvoice(db, key(), { patientId: await w.patient(w.A, w.A.b1) }));
    await w.as(p, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: w.facial, quantity: 1 }]));
    return w.as(p, (db) => withTakenFloat(db, () => receivePayment(db, key(), invoiceId, [{ method: "cash", amount: 600_000, cashTendered: 600_000 }] as never)));
  };
  it("the answer says whose drawer and how much, once; the next payment and an own drawer say nothing", async () => {
    const left = await w.person(w.A, "fo_cashier", w.A.b1);
    const { shiftId } = await w.as(left, (db) => openShift(db, key(), { openingFloat: 200_000 }));
    await w.as(left, (db) => submitShiftCount(db, key(), shiftId, { countedCash: 200_000, reason: null } as never));
    await w.as(left, (db) => handOver(db, key(), shiftId, { toBank: 0, toPetty: 0, receivedBy: null, note: null }));
    const first = await sell(FOX);
    expect(first.taken).toMatchObject({ amount: 200_000, from: expect.stringMatching(/^Staf/) });
    expect((await one(`select cashier_id c from cash_shifts where id = $1`, [first.taken!.shift])).c).toBe(FOX.staffId);
    expect((await sell(FOX)).taken).toBeNull();
  });
  it("two cashiers whose first payments come at the same moment: one of them is told that the drawer is hers", async () => {
    const [left, one1, two] = [await w.person(w.A, "fo_cashier", w.A.b1), await w.person(w.A, "fo_cashier", w.A.b1), await w.person(w.A, "fo_cashier", w.A.b1)];
    const { shiftId } = await w.as(left, (db) => openShift(db, key(), { openingFloat: 150_000 }));
    await w.as(left, (db) => submitShiftCount(db, key(), shiftId, { countedCash: 150_000, reason: null } as never));
    await w.as(left, (db) => handOver(db, key(), shiftId, { toBank: 0, toPetty: 0, receivedBy: null, note: null }));
    const taken = (await Promise.all([sell(one1), sell(two)])).map((x) => x.taken);
    expect(taken.filter((x) => x)).toMatchObject([{ amount: 150_000 }]);
  });
});

describe("P28-3: work a leaver left, on the manager's home", () => {
  it("one row per person with the number of pieces; another branch, role and clinic read nothing", async () => {
    const x = await w.person(w.A, "bc", w.A.b1);
    await w.h.admin.query(`insert into leads (tenant_id, branch_id, source, stage, created_by, created_as, command_key, assignee_staff_id, assigned_at) values ($1, $2, 'whatsapp', 'new', $3, 'central_cs', $4, $5, now())`, [w.A.tenantId, w.A.b1, CS.staffId, key(), x.staffId]);
    expect(await w.as(w.MGR, (db) => branchLeftWork(db, w.A.b1))).toEqual([]);
    const { endMembership } = await import("../../src/modules/org/access/access");
    await w.as(w.OWN, (db) => endMembership(db, x.staffId)).catch(() => null);
    await w.h.admin.query(`update memberships set effective_to = now() where id = (select membership_id from staff where id = $1) and effective_to is null`, [x.staffId]);
    await raw(["notifications"], () => w.h.admin.query(`insert into notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id) select $1, 'staff_left', 'manager', $2, 'staff', $3 where not exists (select 1 from notifications where type = 'staff_left' and subject_id = $3)`, [w.A.tenantId, w.A.b1, x.staffId]));
    expect(await w.as(w.MGR, (db) => branchLeftWork(db, w.A.b1))).toMatchObject([{ staff_id: x.staffId, n: 1 }]);
    expect(await why(w.as(w.MGR2, (db) => branchLeftWork(db, w.A.b1)))).toMatch(/^ERR_/);
    expect(await why(w.as(w.BMGR, (db) => branchLeftWork(db, w.A.b1)))).toMatch(/^ERR_/);
    expect(await why(w.as(w.FO, (db) => branchLeftWork(db, w.A.b1)))).toMatch(/^ERR_FORBIDDEN/);
  });
});

describe("N6: a line break is no clinical change", () => {
  it("the same aftercare typed in a browser (CR LF) needs no new review; another word does", async () => {
    const f = (aftercare_text: string) => ({ name: "Layanan Baris", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 100_000, category: "facial", prep_min: 0, treatment_min: 30, buffer_min: 0,
      indications: "Indikasi", consent_template: "Templat.", delegation: "Dokter", aftercare_text, eligibility: [{ role: "doctor", mode: "performs" }] }) as never;
    const put = (t: string) => w.as(w.OWN, (db) => publish(db, item ? { itemId: item } : { kind: "service", code: "SD-BRS" }, f(t), "Uji baris"));
    let item = "";
    const v = await put("Baris satu\nBaris dua");
    item = v.itemId;
    if (v.approvalId) await w.as(w.FH, (db) => decideApproval(db, v.approvalId!, true));
    expect((await put("Baris satu\r\nBaris dua")).approvalId ?? null).toBeNull();
    expect((await put("Baris satu\nBaris tiga")).approvalId).toBeTruthy();
  });
});
