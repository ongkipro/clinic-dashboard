// Pasien yang Hilang (PF-6, 0535): the page with the names and the action that makes tasks. Each run gives B one lost patient with B's own name; A never sees him and cannot make
// a task for him, while B's owner sees him.
import { assignRole, createMembership, resolveContext } from "../../../src/modules/org/identity";
import { withTenantContext } from "../../../src/db/rls/context";
import { CommandError } from "../../../src/lib/command";
import { lostPatients, makeLostFollowups } from "../../../src/modules/reporting/lost";
import { defineCases, type IsolationEnv } from "../case";

process.env.DEPLOY_ENV = "local";
const accOf = new Map<string, string>();
async function owner<T>(env: IsolationEnv, tenantId: string, fn: (db: never) => Promise<T>): Promise<T> {
  await env.owner.query(`update tenants_registry set lifecycle_state = 'live' where id = $1 and lifecycle_state <> 'live'`, [tenantId]);
  let acc = accOf.get(tenantId);
  if (!acc) {
    acc = (await env.owner.query(`insert into auth_user (name, email, two_factor_enabled) values ('Staf', $1, true) returning id`, [`owner.hilang.${tenantId}@klinik-sintetis.test`])).rows[0].id as string;
    const { staffId } = await createMembership(env.owner, { tenantId, accountId: acc, displayName: "Owner Hilang" });
    const c = await env.owner.connect();
    try { await assignRole(c, { tenantId, staffId, role: "owner" }); } finally { c.release(); }
    accOf.set(tenantId, acc);
  }
  return withTenantContext(env.app, await resolveContext(env.app, acc, { tenantId, actingRole: "owner" }), (db) => fn(db as never));
}
const marker = (env: IsolationEnv) => `Pasien Rahasia Hilang ${env.victim.tenantId}`;
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date());
async function lostOne(env: IsolationEnv) {
  const { tenantId: t, branchId: b } = env.victim;
  await owner(env, t, async () => null);
  const staff = (await env.owner.query(`select id from staff where tenant_id = $1 and display_name = 'Owner Hilang' limit 1`, [t])).rows[0].id as string;
  const pid = (await env.owner.query(`insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, no_identity_reason, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
    values ($1, 'RM-' || (1000000000000 + floor(random() * 8999999999999))::bigint::text, $2, '1990-01-01', 'female', 'newborn_via_guardian', 'Fixture sintetis', 'islam', 'Karyawan', 's1', 'kawin', $3, $4, 'fo_cashier') returning id`, [t, marker(env), b, staff])).rows[0].id as string;
  await env.owner.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by, checked_in_at) values ($1, $2, $3, 'walk_in', $4, now() - interval '120 days')`, [t, b, pid, staff]);
  await env.owner.query(`update visits set closed_at = now(), closed_by = checked_in_by where patient_id = $1 and closed_at is null`, [pid]);
  const own = await owner(env, t, (db) => lostPatients(db, today(), null));
  if (!own.rows.some((r) => r.patient_id === pid && r.name === marker(env))) throw new Error("the clinic itself does not see its lost patient");
  return pid;
}
async function names(env: IsolationEnv) {
  await lostOne(env);
  return { status: 200, body: JSON.parse(JSON.stringify(await owner(env, env.actor.tenantId, (db) => lostPatients(db, today(), null)))) };
}
async function task(env: IsolationEnv) {
  const pid = await lostOne(env);
  const make = await owner(env, env.actor.tenantId, (db) => makeLostFollowups(db, crypto.randomUUID(), [pid], false)).then(() => "done", (e) => (e instanceof CommandError ? e.code : Promise.reject(e)));
  const n = (await env.owner.query(`select count(*)::int n from followups where patient_id = $1`, [pid])).rows[0].n as number;
  if (make !== "done" && n !== 0) throw new Error("a task was made for the other clinic's patient");
  return { attempts: { make }, body: { make, patient: make === "done" ? marker(env) : null } };
}
export default defineCases(
  { kind: "route", id: "/laporan/pasien-hilang", expect: "filtered", marker, run: names as never },
  { kind: "action", id: "app/(app)/laporan/pasien-hilang/actions", marker, run: task },
);
