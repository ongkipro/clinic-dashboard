// Aktivitas Mencurigakan (rulebook 46, 0236): DEL-2 isolation case for /audit/internal/aktivitas, through the page's own loader. Clinic B has a
// shift counted far above what it should hold; clinic A's auditor sees neither its amount nor its cashier, and B's branch is not found.
import { loadActivityIn } from "../../../src/app/(app)/audit/internal/aktivitas/data";
import { withTenantContext } from "../../../src/db/rls/context";
import { CommandError } from "../../../src/lib/command";
import { openShift, submitShiftCount } from "../../../src/modules/cashier/shifts/shifts";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../../src/modules/org/identity";
import { defineCases, type IsolationEnv, type TenantFixture } from "../case";

process.env.DEPLOY_ENV = "local";
const day = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });
let n = 0;
let amount = 0;
async function as<T>(env: IsolationEnv, t: TenantFixture, role: "auditor" | "fo_cashier", fn: (db: never) => Promise<T>): Promise<T> {
  await env.owner.query(`update tenants_registry set lifecycle_state = 'live' where id = $1 and lifecycle_state <> 'live'`, [t.tenantId]);
  const acc = (await env.owner.query(`insert into auth_user (name, email, two_factor_enabled) values ('Staf', $1, true) returning id`, [`aktivitas${++n}.${t.tenantId}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(env.owner, { tenantId: t.tenantId, accountId: acc, displayName: `Kasir Aktivitas ${n}` });
  if (t === env.victim && role === "fo_cashier") env.victimSecret(`Kasir Aktivitas ${n}`);
  const c = await env.owner.connect();
  try {
    const rid = await assignRole(c, { tenantId: t.tenantId, staffId, role });
    if (role === "fo_cashier") await assignBranch(c, { tenantId: t.tenantId, staffRoleId: rid, branchId: t.branchId });
  } finally { c.release(); }
  const ctx = await resolveContext(env.app, acc, { tenantId: t.tenantId, actingRole: role, activeBranchId: role === "auditor" ? undefined : t.branchId });
  return withTenantContext(env.app, ctx, (db) => fn(db as never));
}

export default defineCases({
  kind: "route",
  id: "/audit/internal/aktivitas",
  expect: "not-found",
  marker: () => String(amount),
  async run(env) {
    amount = 7_130_000 + ++n * 17;
    env.victimSecret(String(amount));
    await as(env, env.victim, "fo_cashier", async (db) => {
      const { shiftId } = await openShift(db, crypto.randomUUID(), { openingFloat: 0 });
      await submitShiftCount(db, crypto.randomUUID(), shiftId, { countedCash: amount, reason: "Uji isolasi" });
    });
    const t = day();
    const at = (branchId: string | null) => as(env, env.actor, "auditor", (db) => loadActivityIn(db, { filters: { from: `${t.slice(0, 8)}01`, to: t, branchId }, kind: null, people: false }));
    const all = JSON.parse(JSON.stringify(await at(null)));
    // the refusal is caught after its transaction has ended
    return at(env.victim.branchId).then((x) => ({ status: 200, body: { all, byBranch: JSON.parse(JSON.stringify(x)) } }),
      (e) => { if (e instanceof CommandError && e.code === "ERR_NOT_FOUND") return { status: 404, body: { all, byBranch: null } }; throw e; });
  },
});
