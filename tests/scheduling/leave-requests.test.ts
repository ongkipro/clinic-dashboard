// Need 7 of 24 December (PR-48, migration 0384): a leave the staff member asks for. Asked for oneself at a branch where one works; decided by the manager of the
// branch, Owner or Admin Pusat, never by the asker; approving is leave_add with its refusals; the answer reaches Permintaan Saya and Notifikasi; nothing crosses a tenant.
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { CommandError } from "../../src/lib/command";
import { ownRequests } from "../../src/modules/approvals/own-requests";
import { list as notifications } from "../../src/modules/notifications/notifications";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { addLeave, branchLeave, decideLeaveRequest, myWorkBranches, openLeaveRequests, sendLeaveRequest, withdrawLeaveRequest } from "../../src/modules/scheduling/rosters/rosters";
import { aboutOf, titleOf, waitsFor } from "../../src/app/(app)/saya/permintaan/labels";
import { createHarness, type Harness, testPool } from "../rls/harness";

let h: Harness; let app: pg.Pool; let owner: pg.Pool; let n = 0;
type T = { tenantId: string; b1: string; b2: string; b3: string };
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string };
const WIDE = ["owner", "finance", "admin_pusat", "purchasing", "marketing", "central_cs", "auditor"];
async function tenant(): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Pengajuan Sintetis', 'emkm')`, [tenantId]);
  const br = async (c: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $2, 'Asia/Jakarta') returning id`, [tenantId, c])).rows[0].id as string;
  return { tenantId, b1: await br("L1"), b2: await br("L2"), b3: await br("L3") };
}
async function person(t: T, role: Role, ...branches: string[]): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email) values ('X', $1) returning id`, [`lr${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: `Staf Pengajuan ${n}` });
  const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  const bs = WIDE.includes(role) ? [] : branches.length ? branches : [t.b1];
  for (const b of bs) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: b });
  return { acc, staffId, tenantId: t.tenantId, role, branch: bs[0] };
}
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) =>
  withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch }), fn);
const why = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? `${e.code}:${(e as { reason?: string }).reason ?? ""}` : `raw:${e.code ?? e.message}`));
const day = (k: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date(Date.now() + k * 86_400_000));
const ask = (p: P, branchId: string, from: number, to = from, note: string | null = null) => as(p, (db) => sendLeaveRequest(db, { branchId, kind: "leave", from: day(from), to: day(to), note }));
const told = async (id: string) => (await h.admin.query(`select type, recipient_role, recipient_staff_id from notifications where subject_id = $1 order by type, recipient_role`, [id])).rows
  .map((r) => [r.type, r.recipient_role ?? r.recipient_staff_id]);
// a booked appointment of this person (fixture rows, as the other suites)
async function booked(t: T, staffId: string, on: string) {
  const item = (await h.admin.query(`insert into catalog_items (tenant_id, kind, code, created_by) values ($1, 'service', $2, $3) returning id`, [t.tenantId, `LR-${++n}`, staffId])).rows[0].id;
  const version = (await h.admin.query(`insert into catalog_versions (tenant_id, item_id, version, state, name, tax_category, tax_basis, normal_price, reason, created_by, created_as)
    values ($1, $2, 1, 'active', 'Facial uji', 'exempt_medical', 'Jasa', 100000, 'Uji', $3, 'owner') returning id`, [t.tenantId, item, staffId])).rows[0].id;
  const pt = (await h.admin.query(`insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, no_identity_reason, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
    values ($1, $2, 'Pasien Pengajuan', '1990-01-01', 'female', 'newborn_via_guardian', 'Fixture sintetis', 'islam', 'Karyawan', 's1', 'kawin', $3, $4, 'fo_cashier') returning id`, [t.tenantId, `RM-9${String(n).padStart(5, "0")}`, t.b1, staffId])).rows[0].id;
  const id = (await h.admin.query(`insert into appointments (tenant_id, branch_id, patient_id, catalog_version_id, performer_staff_id, starts_at, ends_at, state, channel, created_by, created_as)
    values ($1, $2, $3, $4, $5, $6::timestamptz, $6::timestamptz + interval '30 minutes', 'booked', 'phone', $5, 'fo_cashier') returning id`, [t.tenantId, t.b1, pt, version, staffId, `${on}T10:00:00+07:00`])).rows[0].id as string;
  return id;
}

let A: T; let B: T; let OWN: P; let AP: P; let MGR: P; let MGR2: P; let DOC: P; let FO: P;
beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 6 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  A = await tenant(); B = await tenant();
  OWN = await person(A, "owner"); AP = await person(A, "admin_pusat");
  MGR = await person(A, "manager", A.b1); MGR2 = await person(A, "manager", A.b2);
  DOC = await person(A, "doctor", A.b1, A.b2); FO = await person(A, "fo_cashier", A.b1);
}, 300_000);
afterAll(async () => { await app?.end(); await owner?.end(); await h?.close(); });

describe("asking", () => {
  it("is for oneself, at a branch where one works; the manager is told; the jadwal does not change", async () => {
    expect((await as(DOC, myWorkBranches)).map((b) => b.name)).toEqual(["L1", "L2"]);
    expect(await as(OWN, myWorkBranches)).toEqual([]);
    const id = await ask(DOC, A.b1, 5, 6, "Acara keluarga");
    expect(await told(id)).toEqual([["leave_requested", "manager"]]);
    expect(await as(MGR, (db) => branchLeave(db, A.b1, day(5), day(6)))).toEqual([]);
    expect(await as(MGR, (db) => openLeaveRequests(db, A.b1))).toMatchObject([{ id, staffId: DOC.staffId, role: "doctor", kind: "leave", from: day(5), to: day(6), note: "Acara keluarga", appointments: 0, own: false, past: false }]);
    const [mine] = (await as(DOC, (db) => ownRequests(db, { ids: [id] }))).rows;
    expect(mine).toMatchObject({ source: "leave_request", state: "pending", requestedAs: "doctor", branchName: "L1", reason: "Acara keluarga", about: { leave_from: day(5), leave_to: day(6) } });
    expect([titleOf(mine), waitsFor(mine), aboutOf(mine)?.includes(" – ")]).toEqual(["Cuti", "Menunggu keputusan Manajer atau Owner atau Admin Pusat.", true]);
    for (const p of [OWN, FO]) expect(await why(ask(p, A.b2, 5))).toBe("ERR_NOT_FOUND:not_your_branch");
    await as(DOC, (db) => withdrawLeaveRequest(db, id));
    expect(await why(as(DOC, (db) => withdrawLeaveRequest(db, id)))).toBe("ERR_VERSION_CONFLICT:leave_request_answered");
    expect(await as(MGR, (db) => openLeaveRequests(db, A.b1))).toEqual([]);
    expect(await told(id)).toEqual([["leave_requested", "manager"]]); // taking it back tells nobody else
  });
  it("two presses at once make one request; the same days are refused until answered; wrong days and notes are named", async () => {
    const both = await Promise.all([why(ask(DOC, A.b1, 8, 9)), why(ask(DOC, A.b1, 8, 9))]);
    expect(both.sort()).toEqual(["ERR_VERSION_CONFLICT:leave_request_open", "ok"]);
    expect(await why(ask(DOC, A.b1, 9, 12))).toBe("ERR_VERSION_CONFLICT:leave_request_open");
    expect(await why(ask(DOC, A.b2, 9))).toBe("ok"); // another branch answers for itself
    expect(await why(ask(DOC, A.b1, -1))).toBe("ERR_INVALID_INPUT:leave_past");
    expect(await why(ask(DOC, A.b1, 14, 13))).toBe("ERR_INVALID_INPUT:dates");
    expect(await why(ask(DOC, A.b1, 13, 13, "x"))).toBe("ERR_INVALID_INPUT:note");
    expect(await why(as(DOC, (db) => sendLeaveRequest(db, { branchId: A.b1, kind: "holiday" as never, from: day(13), to: day(13) })))).toBe("ERR_INVALID_INPUT:kind");
    await as(MGR, (db) => addLeave(db, { branchId: A.b1, staffId: DOC.staffId, kind: "sick", from: day(20), to: day(21), reason: "Sakit" }));
    expect(await why(ask(DOC, A.b1, 21, 22))).toBe("ERR_VERSION_CONFLICT:leave_overlap");
  });
});

describe("deciding", () => {
  it("Setujui records the leave once; two managers at once: the second is told; the asker learns it", async () => {
    const id = await ask(FO, A.b1, 5, 6);
    const two = await Promise.all([MGR, AP].map((p) => why(as(p, (db) => decideLeaveRequest(db, id, true)))));
    expect(two.sort()).toEqual(["ERR_VERSION_CONFLICT:leave_request_answered", "ok"]);
    const leave = (await as(MGR, (db) => branchLeave(db, A.b1, day(5), day(6)))).filter((l) => l.staffId === FO.staffId);
    expect(leave.map((l) => [l.kind, l.from, l.to, l.reason])).toEqual([["leave", day(5), day(6), "Diajukan sendiri oleh staf"]]);
    const [r] = (await as(FO, (db) => ownRequests(db, { ids: [id] }))).rows;
    expect(r).toMatchObject({ state: "approved", decisionReason: null });
    expect((await as(FO, (db) => notifications(db, { limit: 50 }))).filter((x) => x.subjectId === id).map((x) => x.type)).toEqual(["request_approved"]);
    expect((await h.admin.query(`select reason_code from audit_events where object_id = $1 order by seq`, [id])).rows.map((x) => x.reason_code)).toEqual(["leave_requested", "leave_request_approved"]);
    expect(await why(as(FO, (db) => withdrawLeaveRequest(db, id)))).toBe("ERR_VERSION_CONFLICT:leave_request_answered");
  });
  it("Tolak needs a reason, which the asker reads", async () => {
    const id = await ask(FO, A.b1, 10);
    for (const x of [null, " a "]) expect(await why(as(MGR, (db) => decideLeaveRequest(db, id, false, x)))).toBe("ERR_INVALID_INPUT:reason");
    expect(await as(MGR, (db) => decideLeaveRequest(db, id, false, "Hari itu tidak ada pengganti"))).toBeNull();
    expect((await as(FO, (db) => ownRequests(db, { ids: [id] }))).rows[0]).toMatchObject({ state: "declined", decisionReason: "Hari itu tidak ada pengganti", decidedAs: "manager" });
    expect((await as(MGR, (db) => branchLeave(db, A.b1, day(10), day(10)))).filter((l) => l.staffId === FO.staffId)).toEqual([]);
  });
  it("booked appointments are counted and refuse the approval; the request stays open", async () => {
    const doc = await person(A, "doctor", A.b1);
    const appt = await booked(A, doc.staffId, day(30));
    const id = await ask(doc, A.b1, 29, 31);
    expect((await as(MGR, (db) => openLeaveRequests(db, A.b1))).find((r) => r.id === id)?.appointments).toBe(1);
    expect(await why(as(MGR, (db) => decideLeaveRequest(db, id, true)))).toBe("ERR_VERSION_CONFLICT:appointment_conflict");
    expect((await as(MGR, (db) => openLeaveRequests(db, A.b1))).some((r) => r.id === id)).toBe(true);
    expect((await h.admin.query(`select count(*)::int as n from staff_leave where staff_id = $1`, [doc.staffId])).rows[0].n).toBe(0);
    expect(appt).toBeTruthy();
  });
  it("nobody answers their own request; a lone manager's goes to Owner and Admin Pusat, one with a colleague to the managers", async () => {
    const own = await ask(MGR, A.b1, 5);
    expect(await told(own)).toEqual([["leave_requested", "admin_pusat"], ["leave_requested", "owner"]]);
    expect(await why(as(MGR, (db) => decideLeaveRequest(db, own, true)))).toBe("ERR_FORBIDDEN:own_leave_request");
    expect((await as(MGR, (db) => openLeaveRequests(db, A.b1))).find((r) => r.id === own)?.own).toBe(true);
    expect(await why(as(OWN, (db) => decideLeaveRequest(db, own, true)))).toBe("ok");
    const m1 = await person(A, "manager", A.b3); await person(A, "manager", A.b3);
    expect(await told(await ask(m1, A.b3, 5))).toEqual([["leave_requested", "manager"]]);
  });
  it("another branch's manager, other roles and another clinic learn and change nothing", async () => {
    const id = await ask(FO, A.b1, 40);
    const bOwn = await person(B, "owner"); const bDoc = await person(B, "doctor", B.b1);
    expect(await why(as(MGR2, (db) => decideLeaveRequest(db, id, true)))).toMatch(/^ERR_NOT_FOUND/);
    expect(await why(as(MGR2, (db) => openLeaveRequests(db, A.b1)))).toMatch(/^ERR_NOT_FOUND/);
    expect(await why(as(DOC, (db) => openLeaveRequests(db, A.b1)))).toMatch(/^ERR_FORBIDDEN/);
    expect(await why(as(DOC, (db) => decideLeaveRequest(db, id, true)))).toMatch(/^ERR_FORBIDDEN/);
    expect(await why(as(DOC, (db) => withdrawLeaveRequest(db, id)))).toMatch(/^ERR_NOT_FOUND/);
    expect(await why(as(bOwn, (db) => decideLeaveRequest(db, id, true)))).toMatch(/^ERR_NOT_FOUND/);
    expect(await why(as(bOwn, (db) => openLeaveRequests(db, A.b1)))).toMatch(/^ERR_NOT_FOUND/);
    expect(await why(ask(bDoc, A.b1, 41))).toBe("ERR_NOT_FOUND:not_your_branch");
    expect((await as(bDoc, (db) => ownRequests(db, { ids: [id] }))).rows).toEqual([]);
    expect(await why(as(OWN, (db) => db.query(`select 1 from leave_requests`)))).toBe("raw:42501");
    expect(await why(h.admin.query(`delete from leave_requests where id = $1`, [id]))).toBe("raw:42501");
    expect(await why(h.admin.query(`update leave_requests set note = 'lain' where id = $1`, [id]))).toBe("raw:42501");
  });
});
