// HYG-AUDIT-59 (2) (migration 0170, DEC-159): late clinical correction approvals created before 0169 never stay unseen or
// approvable. Persetujuan counts them for the records officer and the facility head (pendingLateCorrections) and offers Tolak;
// no late correction approval is ever approved, whatever its subject (a record correction, a letter correction, or none behind
// it); rejecting an old pending one closes it. Another tenant's are never counted or decided.
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { CommandError } from "../../src/lib/command";
import { decideApproval } from "../../src/modules/approvals/approvals";
import { inboxDetail, listInbox, pendingLateCorrections } from "../../src/modules/approvals/inbox";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { createHarness, type Harness, testPool } from "../rls/harness";

let h: Harness;
let app: pg.Pool;
let owner: pg.Pool;
let n = 0;
type T = { tenantId: string; b1: string };
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string };

async function tenant(): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Koreksi Lama Sintetis', 'emkm')`, [tenantId]);
  const b1 = (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, 'K1', 'Cabang K1', 'Asia/Jakarta') returning id`, [tenantId])).rows[0].id as string;
  return { tenantId, b1 };
}
async function person(t: T, role: Role): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email) values ('X', $1) returning id`, [`kl${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: `Staf Koreksi ${n}` });
  const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  const branch = role === "owner" ? undefined : t.b1;
  if (branch) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: branch });
  return { acc, staffId, tenantId: t.tenantId, role, branch };
}
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) =>
  withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch }), fn);
const why = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? `${e.code}:${(e as { reason?: string }).reason ?? ""}` : `raw:${e.code ?? e.message}`));
// A late correction approval as the code before 0169 left it, with no correction row behind it (the subject of an orphan, or a
// letter correction whose subject this reader cannot open).
const legacy = async (t: T, doc: P, subjectKind: "record_correction" | "letter_correction") =>
  (await h.admin.query(
    `insert into approvals (tenant_id, branch_id, type, subject_kind, subject_id, state, requested_by, requested_as, request_reason)
     values ($1, $2, 'record_late_correction', $3, gen_random_uuid(), 'pending', $4, 'doctor', 'Koreksi lama sebelum 0169') returning id`,
    [t.tenantId, t.b1, subjectKind, doc.staffId])).rows[0].id as string;
const state = async (id: string) => (await h.admin.query(`select state from approvals where id = $1`, [id])).rows[0].state as string;

let A: T;
let B: T;
let DOC: P; let RO: P; let FH: P; let MGR: P; let BRO: P; let BDOC: P;

beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 4 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  A = await tenant();
  B = await tenant();
  DOC = await person(A, "doctor"); RO = await person(A, "records_officer"); FH = await person(A, "facility_head"); MGR = await person(A, "manager");
  BRO = await person(B, "records_officer"); BDOC = await person(B, "doctor");
}, 300_000);

afterAll(async () => {
  await owner?.end();
  await app?.end();
  await h?.close();
});

describe("late correction approvals after 0169", () => {
  it("an old pending one is counted and listed for the records officer and the facility head, cannot be approved, and is closed by Tolak", async () => {
    const rec = await legacy(A, DOC, "record_correction");
    const let_ = await legacy(A, DOC, "letter_correction");
    expect(await as(RO, (db) => pendingLateCorrections(db, "records_officer"))).toBe(2);
    expect(await as(FH, (db) => pendingLateCorrections(db, "facility_head"))).toBe(2);
    expect(await as(MGR, (db) => pendingLateCorrections(db, "manager"))).toBe(0); // not a decider: no line
    expect((await as(RO, (db) => listInbox(db, "records_officer", { type: "record_late_correction" }))).rows.map((r) => r.id).sort()).toEqual([rec, let_].sort());
    expect((await as(RO, (db) => inboxDetail(db, { staffId: RO.staffId, role: "records_officer" }, rec)))!.blocked).toBeNull();

    // None can be approved, through the module or raw SQL, whatever the subject.
    for (const id of [rec, let_]) {
      expect(await why(as(RO, (db) => decideApproval(db, id, true)))).toMatch(/^ERR_VERSION_CONFLICT/);
      expect(await why(as(FH, (db) => db.query(`select approval_decide($1, true, null)`, [id])))).toBe("raw:55000");
      expect(await state(id)).toBe("pending");
    }
    // Tolak closes each; the count and the inbox empty.
    await as(RO, (db) => decideApproval(db, rec, false, "Lewat 2x24 jam, dokter menambahkan adendum"));
    await as(FH, (db) => decideApproval(db, let_, false, "Lewat 2x24 jam, dokter menambahkan adendum"));
    expect([await state(rec), await state(let_)]).toEqual(["rejected", "rejected"]);
    expect(await as(RO, (db) => pendingLateCorrections(db, "records_officer"))).toBe(0);
    expect((await as(RO, (db) => listInbox(db, "records_officer", { type: "record_late_correction" }))).rows).toEqual([]);
  });

  it("cross-tenant: another tenant's records officer neither counts nor decides tenant A's", async () => {
    const id = await legacy(A, DOC, "record_correction");
    await legacy(B, BDOC, "record_correction");
    expect(await as(BRO, (db) => pendingLateCorrections(db, "records_officer"))).toBe(1);
    expect(await as(BRO, (db) => inboxDetail(db, { staffId: BRO.staffId, role: "records_officer" }, id))).toBeNull();
    expect(await why(as(BRO, (db) => decideApproval(db, id, false, "Bukan milik tenant ini")))).toMatch(/^ERR_NOT_FOUND/);
    expect(await state(id)).toBe("pending");
    await as(RO, (db) => decideApproval(db, id, false, "Lewat 2x24 jam"));
  });
});
