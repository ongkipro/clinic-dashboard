// The clinic's side of the Halaman Pasien (VF-3; 0507): B's patient has a link and has asked something. Central CS of A finds neither the link nor the request
// and can make, end or answer nothing; Central CS of B can. The patient's side: aftercare.cases.ts.
import { withTenantContext } from "../../../src/db/rls/context";
import { CommandError } from "../../../src/lib/command";
import { answerRequest, endPageLinks, makePageLink, pageRequests, pageStatus } from "../../../src/modules/crm/patient-page/links";
import { assignRole, createMembership, resolveContext } from "../../../src/modules/org/identity";
import { defineCases, type IsolationEnv } from "../case";

process.env.DEPLOY_ENV = "local";

type Db = Parameters<Parameters<typeof withTenantContext>[2]>[0];
const accounts = new Map<string, { acc: string; staffId: string }>();
async function cs(env: IsolationEnv, tenantId: string) {
  const known = accounts.get(tenantId);
  if (known) return known;
  await env.owner.query(`update tenants_registry set lifecycle_state = 'live' where id = $1 and lifecycle_state <> 'live'`, [tenantId]);
  const acc = (await env.owner.query(`insert into auth_user (name, email) values ('X', $1) returning id`, [`cs.hp.${crypto.randomUUID()}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(env.owner, { tenantId, accountId: acc, displayName: `CS Halaman ${tenantId}` });
  const c = await env.owner.connect();
  try { await assignRole(c, { tenantId, staffId, role: "central_cs" }); } finally { c.release(); }
  accounts.set(tenantId, { acc, staffId });
  return accounts.get(tenantId)!;
}
const as = async <T>(env: IsolationEnv, tenantId: string, fn: (db: Db) => Promise<T>) =>
  withTenantContext(env.app, await resolveContext(env.app, (await cs(env, tenantId)).acc, { tenantId, actingRole: "central_cs" }), fn);
const NAME = "Pasien Rahasia Halaman";
const marker = () => NAME;
async function seeded(env: IsolationEnv) {
  const v = env.victim, { staffId } = await cs(env, v.tenantId);
  const patient = (await env.owner.query(
    `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, no_identity_reason, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
     values ($1, 'RM-' || (1000000000000 + floor(random() * 8999999999999))::bigint::text, $2, '1990-01-01', 'female', 'newborn_via_guardian', 'Fixture', 'islam', 'Karyawan', 's1', 'kawin', $3, $4, 'fo_cashier') returning id`,
    [v.tenantId, NAME, v.branchId, staffId])).rows[0].id as string;
  await as(env, v.tenantId, (db) => makePageLink(db, crypto.randomUUID(), patient));
  const request = (await env.owner.query(`insert into patient_page_requests (tenant_id, branch_id, patient_id, kind, note, command_key)
    select tenant_id, branch_id, patient_id, 'tanya', 'Apakah boleh berenang?', $2 from patient_pages where patient_id = $1 returning id`, [patient, crypto.randomUUID()])).rows[0].id as string;
  for (const x of [patient, request, NAME]) env.victimSecret(x);
  return { patient, request };
}
const outcome = (p: Promise<unknown>) => p.then(() => "done", (e) => (e instanceof CommandError ? e.code : Promise.reject(e)));

export default defineCases(
  {
    kind: "route", id: "/jadwal/permintaan-pasien", expect: "filtered", marker,
    async run(env) { await seeded(env); return as(env, env.actor.tenantId, (db) => pageRequests(db)).then((body) => ({ status: 200, body })); },
  },
  {
    kind: "action", id: "app/(app)/jadwal/permintaan-pasien/actions", marker,
    async run(env) {
      const s = await seeded(env), own = <T>(fn: (db: Db) => Promise<T>) => as(env, env.actor.tenantId, fn);
      const read = await own((db) => pageRequests(db)).then((x) => x.map((r) => r.patient_name));
      const attempts = { answer: await outcome(own((db) => answerRequest(db, crypto.randomUUID(), s.request, "Coba lintas"))) };
      return { attempts, body: { ...attempts, read } };
    },
  },
  {
    kind: "action", id: "app/(app)/pasien/[id]/page-link-actions", marker: (env) => `CS Halaman ${env.victim.tenantId}`,
    async run(env) {
      const s = await seeded(env), own = <T>(fn: (db: Db) => Promise<T>) => as(env, env.actor.tenantId, fn);
      const by = await own((db) => pageStatus(db, s.patient)).then((x) => x.link?.by ?? null, () => null);
      const attempts = {
        make: await outcome(own((db) => makePageLink(db, crypto.randomUUID(), s.patient))), end: await outcome(own((db) => endPageLinks(db, crypto.randomUUID(), s.patient))),
      };
      return { attempts, body: { ...attempts, by } };
    },
  },
);
