// Two owners set one target (d-lead check): the second save from an older page says what the first one stored and writes nothing until it is pressed
// again; a lost answer is not somebody else; a value above the limit says so. Real PostgreSQL; only the request layer is replaced. Synthetic data.
import type pg from "pg";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import type { Role } from "../../src/auth/policy";

const io = vi.hoisted(() => ({ rc: null as unknown, pool: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`redirect ${to}`); } }));
vi.mock("../../src/modules/org/context/store", () => ({ requestContext: async () => io.rc, appPool: async () => io.pool }));

import { setBranchTargetAction, setTargetAction } from "../../src/app/(app)/staf/target/actions";
import { APP_GROUP_ROLE } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { activeContext, renderedContext } from "../../src/modules/org/context/context";
import { assignBranch, assignRole, createMembership } from "../../src/modules/org/identity";
import { createHarness, type Harness, testPool } from "../rls/harness";

process.env.DEPLOY_ENV = "local";
let h: Harness; let app: pg.Pool; let owner: pg.Pool; let tenantId: string; let branch: string;
let A: { acc: string; staffId: string }; let B: typeof A; let BC: typeof A;
const PERIOD = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date()).slice(0, 7);
let n = 0;
async function person(role: Role) {
  const acc = (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('X', $1, true) returning id`, [`two${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId, accountId: acc, displayName: `Staf ${n}` });
  const rid = await assignRole(h.admin, { tenantId, staffId, role });
  if (role !== "owner") await assignBranch(h.admin, { tenantId, staffRoleId: rid, branchId: branch });
  return { acc, staffId };
}
beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 4 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Target Sintetis', 'emkm')`, [tenantId]);
  branch = (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, 'TW1', 'TW1', 'Asia/Jakarta') returning id`, [tenantId])).rows[0].id;
  [A, B, BC] = [await person("owner"), await person("owner"), await person("bc")];
}, 240_000);
afterAll(async () => { await app?.end(); await owner?.end(); await h?.close(); });

async function send(who: typeof A, act: typeof setTargetAction, over: Record<string, string>) {
  const active = await activeContext(app, who.acc, { tenantId, role: "owner", branchId: null });
  io.pool = app;
  io.rc = { kind: "ok", accountId: who.acc, sessionId: "s", selection: {}, active };
  const c = renderedContext(active!.context);
  const f = new FormData();
  for (const [k, v] of Object.entries({ ctx_t: c.t, ctx_r: c.r, ctx_b: c.b ?? "", key: crypto.randomUUID(), period: PERIOD, ...over })) f.set(k, v);
  return act({}, f);
}

for (const [what, act, id, table, column] of [
  ["a branch target", setBranchTargetAction, () => ({ branch }), "branch_targets", "amount"],
  ["a BC target", setTargetAction, () => ({ staff: BC.staffId }), "staff_targets", "closing_value_target"],
] as const) {
  it(`${what}: the older page is refused once with the other owner's value, then replaces it knowingly`, async () => {
    const stored = async () => (await h.admin.query(`select ${column}::text as v from ${table} where tenant_id = $1 and state = 'active'`, [tenantId])).rows.map((r) => r.v);
    const key = crypto.randomUUID();
    const first = { ...id(), was: "none", closing: "150000000", key };
    expect((await send(A, act, first)).ok).toBeDefined();
    expect((await send(A, act, first)).ok).toBeDefined(); // the same press again after a lost answer
    const r = await send(B, act, { ...id(), was: "none", closing: "90000000" });
    expect(r.error).toContain("diubah orang lain menjadi Rp150.000.000");
    expect(r.values?.closing).toBe("90000000");
    expect(r.n).toBe(1); // a new key: with the old one, stored before the other owner's, the next press would replay and save nothing
    expect(await stored()).toEqual(["150000000"]);
    expect((await send(B, act, { ...id(), was: "150000000|", closing: "90000000" })).ok).toBeDefined();
    expect(await stored()).toEqual(["90000000"]);
    expect((await send(B, act, { ...id(), was: "90000000|", closing: "99999999999999999" })).error).toBe("Target paling besar Rp1.000.000.000.000.");
    expect(await stored()).toEqual(["90000000"]);
  });
}
