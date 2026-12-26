// Bertugas Hari Ini (GAPS N02, 0229; the address sends on to Jadwal Dokter, which reads this for its view of today): who works at a branch today, for front office and Central CS (duty_today). B has a doctor with a secret
// name on today's roster. As A's Central CS: B's branch is not found and nothing of B shows. As B's own (positive control) the name is there.
import { withTenantContext } from "../../../src/db/rls/context";
import { CommandError } from "../../../src/lib/command";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../../src/modules/org/identity";
import { dutyToday } from "../../../src/modules/scheduling/rosters/duty";
import { defineCases, type IsolationEnv } from "../case";

process.env.DEPLOY_ENV = "local";

async function person(env: IsolationEnv, tenantId: string, role: "central_cs" | "doctor", name: string, branchId?: string) {
  const acc = (await env.owner.query(`insert into auth_user (name, email) values ('X', $1) returning id`, [`${role}.${crypto.randomUUID()}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(env.owner, { tenantId, accountId: acc, displayName: name });
  const c = await env.owner.connect();
  try {
    const rid = await assignRole(c, { tenantId, staffId, role });
    if (branchId) await assignBranch(c, { tenantId, staffRoleId: rid, branchId });
  } finally {
    c.release();
  }
  return { acc, staffId };
}
const nameOf = (env: IsolationEnv) => `dr. Rahasia Bertugas ${env.victim.tenantId.slice(0, 8)}`;

export default defineCases({
  kind: "route",
  id: "/jadwal/bertugas",
  expect: "not-found",
  marker: nameOf,
  async run(env) {
    const t = env.victim.tenantId;
    const doc = await person(env, t, "doctor", nameOf(env), env.victim.branchId);
    await env.owner.query(
      `insert into staff_shifts (tenant_id, branch_id, staff_id, shift_date, starts, ends, kind, created_by)
       select $1, b.id, $3, (clock_timestamp() at time zone b.timezone)::date, '08:00', '16:00', 'work', $3 from branches b where b.id = $2`, [t, env.victim.branchId, doc.staffId]);
    for (const s of [nameOf(env), doc.staffId]) env.victimSecret(s);
    const cs = await person(env, env.actor.tenantId, "central_cs", "CS Iso");
    const ctx = await resolveContext(env.app, cs.acc, { tenantId: env.actor.tenantId, actingRole: "central_cs" });
    return withTenantContext(env.app, ctx, (db) => dutyToday(db, env.victim.branchId)).then(
      (x) => ({ status: 200, body: JSON.parse(JSON.stringify(x)) }),
      (e) => (e instanceof CommandError && e.code === "ERR_NOT_FOUND" ? { status: 404, body: null } : Promise.reject(e)),
    );
  },
});
