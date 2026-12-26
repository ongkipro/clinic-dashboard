// Daftar Cadangan (DR-3, 0448): the paper list with allergies and medicines of one branch on one day. B's patient has a visit today; a nurse of the caller's
// own branch asks for B's branch and gets not-found, never forbidden and never a name. As B's nurse (positive control) the list names her. Synthetic data (MIG-2).
import { CommandError } from "../../../src/lib/command";
import { assignBranch, assignRole, createMembership } from "../../../src/modules/org/identity";
import { dayList } from "../../../src/modules/visits/day-list";
import { asStaff } from "../as-staff";
import { defineCases, type IsolationEnv } from "../case";

const members = new Map<string, { acc: string; staffId: string }>();
async function nurse(env: IsolationEnv, tenantId: string, branchId: string): Promise<{ acc: string; staffId: string }> {
  const known = members.get(tenantId);
  if (known) return known;
  const acc = (await env.owner.query(`insert into auth_user (name, email) values ('Staf', $1) returning id`, [`nurse.cadangan.${tenantId}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(env.owner, { tenantId, accountId: acc, displayName: "Perawat Cadangan" });
  const c = await env.owner.connect();
  try {
    await assignBranch(c, { tenantId, staffRoleId: await assignRole(c, { tenantId, staffId, role: "nurse" }), branchId });
  } finally {
    c.release();
  }
  members.set(tenantId, { acc, staffId });
  return { acc, staffId };
}
const as = asStaff<"nurse">(async (env, tenantId, branchId) => (await nurse(env, tenantId, branchId)).acc);
let name = "";
let n = 0;

export default defineCases({
  kind: "route",
  id: "/daftar-cadangan",
  expect: "not-found",
  marker: () => name,
  async run(env) {
    const v = env.victim;
    name = `Pasien Rahasia Cadangan ${v.tenantId.slice(0, 8)} ${++n}`;
    const { staffId } = await nurse(env, v.tenantId, v.branchId);
    const patient = (await env.owner.query(
      `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, no_identity_reason, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
       values ($1, 'RM-' || (1000000000000 + floor(random() * 8999999999999))::bigint::text, $2, '1990-01-01', 'female', 'newborn_via_guardian', 'Fixture', 'islam', 'Karyawan', 's1', 'kawin', $3, $4, 'fo_cashier') returning id`,
      [v.tenantId, name, v.branchId, staffId])).rows[0].id as string;
    await env.owner.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4)`, [v.tenantId, v.branchId, patient, staffId]);
    env.victimSecret(name);
    const today = (await env.owner.query(`select (now() at time zone timezone)::date::text as d from branches where id = $1`, [v.branchId])).rows[0].d as string;
    return as(env, env.actor.tenantId, env.actor.branchId, "nurse", (db) => dayList(db, v.branchId, today)).then(
      (x) => ({ status: 200, body: JSON.parse(JSON.stringify(x)) }),
      (e) => {
        if (e instanceof CommandError && e.code === "ERR_NOT_FOUND") return { status: 404, body: { error: e.code } };
        throw e;
      });
  },
});
