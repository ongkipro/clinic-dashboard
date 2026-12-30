// HYG-AUDIT-22 /staf/[id] "Ubah Peran" for Admin Pusat (IAM-11): the sheet offers every role; the Level 3 roles are assigned
// directly and every other role is marked "Perlu persetujuan Owner". This test pins that marking to what role_assign does: as
// Admin Pusat, each role the sheet marks as a request becomes a pending role request for the Owner, each other role becomes active.
// The Owner's sheet never marks a request. Cross-tenant: Admin Pusat of tenant A cannot assign or request a role for B's staff.
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { assignRole as seedRole, assignBranch, createMembership, resolveContext } from "../../src/modules/org/identity";
import { assignRole } from "../../src/modules/org/roles/roles";
import { renderedContext } from "../../src/modules/org/context/context";
import { acceptInvite } from "../../src/modules/org/staff/staff";
import { createHarness, type Harness, testPool } from "../rls/harness";

const io = vi.hoisted(() => ({ ctx: null as unknown, pool: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("../../src/modules/org/context/store", () => ({
  requestContext: async () => ({ kind: "ok", active: { context: io.ctx, clinic: { name: "PT Klinik Sintetis" } } }),
  appPool: async () => io.pool,
}));
const { inviteAction } = await import("../../src/modules/org/staff/actions");
const { assignChoices, returnChoices, roleChoices, roleConflict } = await import("../../src/app/(app)/staf/roles");

let h: Harness;
let app: pg.Pool;
let owner: pg.Pool;
let n = 0;
type T = { tenantId: string; b1: string };
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string };
const LEVEL2 = ["owner", "admin_pusat", "finance", "purchasing", "marketing", "central_cs", "auditor"];

async function tenant(): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Pilihan Peran Sintetis', 'emkm')`, [tenantId]);
  const b1 = (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, 'R1', 'R1', 'Asia/Jakarta') returning id`, [tenantId])).rows[0].id as string;
  return { tenantId, b1 };
}
async function person(t: T, role: Role): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email) values ('X', $1) returning id`, [`rc${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: `Staf RC ${n}` });
  const rid = await seedRole(h.admin, { tenantId: t.tenantId, staffId, role });
  const branch = LEVEL2.includes(role) ? undefined : t.b1;
  if (branch) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: branch });
  return { acc, staffId, tenantId: t.tenantId, role, branch };
}
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) =>
  withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch }), fn);

let A: T; let B: T;
let AP: P; let BBC: P; let OW: P;

beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 4 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  A = await tenant();
  B = await tenant();
  AP = await person(A, "admin_pusat");
  BBC = await person(B, "bc");
  OW = await person(A, "owner");
  io.pool = app;
}, 300_000);
afterAll(async () => {
  await app?.end();
  await owner?.end();
  await h?.close();
});

describe("Ubah Peran choices follow IAM-11 and role_assign (HYG-AUDIT-22)", () => {
  it("Admin Pusat sees every role; exactly the non-Level 3 roles are requests; the Owner sees no request; Undang stays direct-only", () => {
    const ap = assignChoices(false);
    expect(ap).toHaveLength(16);
    expect(ap.filter((r) => !r.request).map((r) => r.value).sort()).toEqual(["bc", "doctor", "fo_cashier", "manager", "nurse", "pharmacist", "therapist"]);
    expect(ap.filter((r) => r.request).map((r) => r.value).sort())
      .toEqual(["admin_pusat", "auditor", "central_cs", "facility_head", "finance", "marketing", "owner", "purchasing", "records_officer"]);
    expect(assignChoices(true).some((r) => r.request)).toBe(false);
    expect(roleChoices(false).every((r) => !r.request)).toBe(true);
  });
  it("Undang and Terima Kembali offer the Owner every role and Admin Pusat the seven of a branch, branch roles first", () => {
    const seven = ["manager", "fo_cashier", "bc", "doctor", "nurse", "therapist", "pharmacist"];
    for (const offered of [roleChoices, (o: boolean) => returnChoices(o, [{ role: "auditor" }])]) {
      expect(offered(true).map((r) => r.value)).toEqual(["manager", "facility_head", "records_officer", "fo_cashier", "bc", "doctor", "nurse", "therapist", "pharmacist",
        "owner", "admin_pusat", "central_cs", "finance", "marketing", "purchasing", "auditor"]);
      expect(offered(false).map((r) => r.value)).toEqual(seven);
    }
  });

  it("as Admin Pusat, role_assign answers pending for every role marked request and active for every other", async () => {
    for (const c of assignChoices(false)) {
      const subject = await person(A, c.value === "nurse" ? "doctor" : "nurse"); // not a desk role: the records officer does not combine with one
      const r = await as(AP, (db) => assignRole(db, subject.staffId, c.value as Role));
      expect({ role: c.value, state: r.state }).toEqual({ role: c.value, state: c.request ? "pending" : "active" });
    }
  });

  it("ACCESS-01: the page marks the same pairs the database refuses", () => {
    const held = (...r: string[]) => r.map((role) => ({ role }));
    for (const desk of ["bc", "fo_cashier", "central_cs"]) {
      expect(roleConflict(held(desk), "records_officer")).toBe(desk);
      expect(roleConflict(held("doctor", "records_officer"), desk)).toBe("records_officer");
      expect(roleConflict(held("records_officer", desk))).toBe(desk);
    }
    expect([roleConflict(held("nurse"), "records_officer"), roleConflict(held("records_officer"), "doctor"), roleConflict(held("bc", "fo_cashier"))]).toEqual([undefined, undefined, undefined]);
  });

  it("cross-tenant: Admin Pusat of A neither assigns nor requests a role for B's staff", async () => {
    for (const role of ["nurse", "finance"] as Role[]) {
      const out = await as(AP, (db) => assignRole(db, BBC.staffId, role)).then(() => "ok", (e) => String(e.code ?? e.message));
      expect(out).not.toBe("ok");
    }
    expect((await h.admin.query(`select count(*) from role_requests where staff_id = $1`, [BBC.staffId])).rows[0].count).toBe("0");
  });
});

describe("Undang against the database: the four central roles that were missing", () => {
  const CENTRAL: Role[] = ["admin_pusat", "central_cs", "marketing", "auditor"];
  // the real action with the form as a browser, or somebody with a forged form, sends it
  async function send(p: P, roles: Role[], branches: string[] = []) {
    const c = await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch });
    io.ctx = c;
    const at = renderedContext(c as never);
    const email = `undang${++n}@klinik-sintetis.test`;
    const f = new FormData();
    for (const [k, v] of Object.entries({ ctx_t: at.t, ctx_r: at.r, ctx_b: at.b, name: "Staf Undangan", email })) f.set(k, v);
    for (const r of roles) f.append("roles", r);
    for (const b of branches) f.append("branches", b);
    const answer = await inviteAction({}, f);
    const rows = (await h.admin.query(`select tenant_id, roles, branch_ids from staff_invitations where email = $1`, [email])).rows;
    return { answer, rows, email };
  }

  it.each(CENTRAL)("the Owner invites %s without a branch", async (role) => {
    const { answer, rows } = await send(OW, [role]);
    expect(answer.error).toBeUndefined();
    expect(answer.link).toContain("/undangan#");
    expect(rows).toEqual([{ tenant_id: A.tenantId, roles: [role], branch_ids: [] }]);
  });
  it.each(CENTRAL)("Admin Pusat is refused for %s, also with a forged form", async (role) => {
    const { answer, rows } = await send(AP, [role]);
    expect(answer.error).toMatch(/tidak memiliki akses/);
    expect(rows).toEqual([]);
  });
  it("a clinic with one branch has it ticked beforehand: a central role alone is accepted with it and gets no branch", async () => {
    const { answer, email } = await send(OW, ["auditor"], [A.b1]);
    expect(answer.error).toBeUndefined();
    const acc = (await h.admin.query(`insert into auth_user (name, email) values ('X', $1) returning id`, [email])).rows[0].id as string;
    const { staffId } = await acceptInvite(app, answer.link!.split("#")[1], acc);
    expect((await h.admin.query(`select role from staff_roles where staff_id = $1`, [staffId])).rows).toEqual([{ role: "auditor" }]);
    expect((await h.admin.query(`select 1 from staff_branches where staff_id = $1`, [staffId])).rowCount).toBe(0);
  });
  it("a branch of another clinic is refused and no invitation stays", async () => {
    for (const roles of [["auditor"], ["nurse"]] as Role[][]) {
      const { answer, rows } = await send(OW, roles, [B.b1]);
      expect(answer.error).toBe("Data tidak ditemukan.");
      expect(rows).toEqual([]);
    }
  });
  it("a manager and the front desk invite nobody", async () => {
    for (const role of ["manager", "fo_cashier"] as Role[]) {
      const p = await person(A, role);
      for (const asked of ["auditor", "nurse"] as Role[]) {
        const { answer, rows } = await send(p, [asked], [A.b1]);
        expect(answer.error).toMatch(/tidak memiliki akses/);
        expect(rows).toEqual([]);
      }
    }
  });
  it("Perekam Medis together with CS Pusat: a sentence on the form says what to do", async () => {
    const { answer, rows } = await send(OW, ["records_officer", "central_cs"], [A.b1]);
    expect(answer.error).toMatch(/^Peran Perekam Medis tidak dapat digabung dengan BC, FO\/Kasir atau CS Pusat\. Pilih orang lain/);
    expect(rows).toEqual([]);
  });
});
