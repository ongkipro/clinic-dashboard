// AU-people-settings-7: somebody with two roles sees beside the other role how much waits there. The number is the bell of that role after the press, and the press opens that
// role's first page.
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Role } from "../../src/auth/policy";
import { landingFor } from "../../src/components/shell/nav";
import { roleCounts } from "../../src/components/shell/role-counts";
import { APP_GROUP_ROLE, type TenantContext, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { activeContext } from "../../src/modules/org/context/context";
import { assignBranch, assignRole, createMembership } from "../../src/modules/org/identity";
import { ack, openCount, raise } from "../../src/modules/notifications/notifications";
import { createHarness, type Harness, testPool } from "../rls/harness";

const io = vi.hoisted(() => ({ rc: null as unknown, app: null as unknown, stored: [] as string[] }));
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`redirect ${to}`); } }));
vi.mock("next/headers", () => ({ cookies: async () => ({ set: (_: string, v: string) => void io.stored.push(v), get: () => undefined }), headers: async () => new Headers() }));
vi.mock("../../src/modules/org/context/store", () => ({ CONTEXT_COOKIE: "clinic_context", requestContext: async () => io.rc, appPool: async () => io.app }));
const { switchAction } = await import("../../src/modules/org/context/actions");

let h: Harness, app: pg.Pool, owner: pg.Pool;
let t: { id: string; b1: string; b2: string }, u: typeof t, acc: string;

async function tenant() {
  const id = (await h.admin.query(`insert into tenants_registry default values returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Sintetis', 'emkm')`, [id]);
  const br = async (c: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $2, 'Asia/Jakarta') returning id`, [id, c])).rows[0].id as string;
  return { id, b1: await br("B1"), b2: await br("B2") };
}
async function member(tenantId: string, roles: [Role, string][]) {
  const { staffId } = await createMembership(owner, { tenantId, accountId: acc, displayName: "Dua Peran" });
  for (const [role, branchId] of roles) await assignBranch(h.admin, { tenantId, staffRoleId: await assignRole(h.admin, { tenantId, staffId, role }), branchId });
}
const tell = (c: typeof t, role: Role, branchId: string) =>
  withTenantContext(app, { tenantId: c.id, allowedBranchIds: "*", roles: [] } satisfies TenantContext, (db) => raise(db, { type: "test_alert", to: { role, branchId }, subjectKind: "visit", subjectId: crypto.randomUUID() }));
const now = async (role: Role) => (await activeContext(app, acc, { tenantId: t.id, role }))!;

beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 4 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  io.app = app;
  acc = (await h.admin.query(`insert into auth_user (name, email) values ('X', 'dua.peran@klinik-sintetis.test') returning id`)).rows[0].id as string;
  t = await tenant(); u = await tenant();
  await member(t.id, [["fo_cashier", t.b1], ["manager", t.b1]]);
  await member(u.id, [["manager", u.b1]]);
});
afterAll(async () => { await owner?.end(); await app?.end(); await h?.close(); });

describe("two roles in one clinic", () => {
  it("the number beside the other role is its bell: own branch and clinic only, gone when done, and none for the role in use", async () => {
    const fo = await now("fo_cashier"), mgr = await now("manager");
    expect(await roleCounts(app, acc, fo)).toEqual({ manager: 0 });
    const first = await tell(t, "manager", t.b1);
    await tell(t, "manager", t.b1);
    await tell(t, "manager", t.b2); // another branch
    await tell(u, "manager", u.b1); // another clinic
    await tell(t, "doctor", t.b1); // a role this person does not hold
    await tell(t, "fo_cashier", t.b1);
    const bell = await withTenantContext(app, mgr.context, openCount);
    expect(bell).toBe(2);
    expect(await roleCounts(app, acc, fo)).toEqual({ manager: bell });
    expect(await roleCounts(app, acc, mgr)).toEqual({ fo_cashier: 1 });
    await withTenantContext(app, mgr.context, (db) => ack(db, first));
    expect(await roleCounts(app, acc, fo)).toEqual({ manager: 1 });
  });

  it("one press each way opens the first page of that role; a second press does no harm; a role not held is refused", async () => {
    const press = async (from: Role, to: string) => {
      const a = await now(from);
      io.rc = { kind: "active", accountId: acc, selection: { tenantId: t.id, role: from }, active: a };
      const form = new FormData();
      for (const [k, v] of [["kind", "role"], ["value", to], ["ctx_t", a.context.tenantId], ["ctx_r", a.context.actingRole!], ["ctx_b", a.context.activeBranchId ?? ""]]) form.set(k, v);
      return switchAction({}, form).then((x) => x, (e: Error) => e.message);
    };
    expect(await press("fo_cashier", "manager")).toBe(`redirect ${landingFor("manager").href}`);
    expect(await press("manager", "fo_cashier")).toBe(`redirect ${landingFor("fo_cashier").href}`);
    expect(await press("manager", "fo_cashier")).toBe(`redirect ${landingFor("fo_cashier").href}`);
    const stored = io.stored.length;
    expect(await press("manager", "doctor")).toEqual({ error: "Pilihan ini tidak tersedia untuk akun Anda." });
    expect(io.stored.length, "nothing stored for a refused role").toBe(stored);
  });
});
