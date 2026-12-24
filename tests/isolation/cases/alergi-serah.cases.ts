// Allergy outside the intake and the hand-over of an unsigned examination (P20; 0218, 0219). Each run seeds in B a visit with an allergy its
// nurse reported and a draft of B's doctor, then acts as the caller's own nurse, doctors and facility head: every write on B's visit, allergy or
// examination is refused and nothing of the sheet is read. As B's staff (positive control) every move succeeds. Synthetic data (MIG-2).
import { withTenantContext } from "../../../src/db/rls/context";
import { CommandError } from "../../../src/lib/command";
import { addAllergy, closeUnfinished, decideAllergy, examSheet, handOverExam, openExam, saveAnswers, takeOverExam } from "../../../src/modules/clinical/exam/exam";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../../src/modules/org/identity";
import type { TenantFixture } from "../case";
import { defineCases, type IsolationEnv } from "../case";
import { stepUpForTests } from "../../support/step-up";

process.env.DEPLOY_ENV = "local";

type Who = "doctor" | "doctor2" | "facility_head" | "nurse";
type Member = { acc: string; staffId: string };
const members = new Map<string, Member>();
async function member(env: IsolationEnv, t: TenantFixture, who: Who): Promise<Member> {
  const k = `${t.tenantId}:${who}`;
  const known = members.get(k);
  if (known) return known;
  const role = who === "doctor2" ? "doctor" : who;
  const acc = (await env.owner.query(`insert into auth_user (name, email, two_factor_enabled) values ('Staf', $1, true) returning id`, [`${who}.p20.${t.tenantId}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(env.owner, { tenantId: t.tenantId, accountId: acc, displayName: `Staf P20 ${who}` });
  const c = await env.owner.connect();
  try {
    const rid = await assignRole(c, { tenantId: t.tenantId, staffId, role });
    await assignBranch(c, { tenantId: t.tenantId, staffRoleId: rid, branchId: t.branchId });
  } finally {
    c.release();
  }
  if (role === "doctor") {
    for (const [kind, branch, until] of [["str", null, null], ["sip", t.branchId, "2099-12-31"]] as const) {
      const id = (await env.owner.query(
        `insert into staff_credentials (tenant_id, staff_id, kind, number, issuer, profession, branch_id, valid_from, expires_on, recorded_by)
         values ($1, $2, $3, $4, 'Penerbit Sintetis', 'dokter', $5, '2024-01-01', $6, $2) returning id`, [t.tenantId, staffId, kind, `P20-${kind}-${who}`, branch, until])).rows[0].id as string;
      const by = (await member(env, t, "facility_head")).staffId;
      await env.owner.query(`update staff_credentials set state = 'verified', decided_by = $2, decided_at = now() where id = $1`, [id, by]);
    }
  }
  const m = { acc, staffId };
  members.set(k, m);
  return m;
}
async function as<T>(env: IsolationEnv, t: TenantFixture, who: Who, fn: (db: never) => Promise<T>): Promise<T> {
  await env.owner.query(`update tenants_registry set lifecycle_state = 'live' where id = $1 and lifecycle_state <> 'live'`, [t.tenantId]);
  const { acc } = await member(env, t, who);
  const ctx = await resolveContext(env.app, acc, { tenantId: t.tenantId, actingRole: who === "doctor2" ? "doctor" : who, activeBranchId: t.branchId });
  return withTenantContext(env.app, ctx, (db) => fn(db as never));
}
const k = () => crypto.randomUUID();
let runs = 0;
const names = new Map<string, string>();
async function victim(env: IsolationEnv) {
  const t = env.victim;
  const nurse = (await member(env, t, "nurse")).staffId;
  const name = `Pasien Rahasia Serah ${t.tenantId.slice(0, 8)} ${++runs}`;
  const patient = (await env.owner.query(
    `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, no_identity_reason, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
     values ($1, 'RM-' || (1000000000000 + floor(random() * 8999999999999))::bigint::text, $2, '1990-01-01', 'female', 'newborn_via_guardian', 'Fixture', 'islam', 'Karyawan', 's1', 'kawin', $3, $4, 'fo_cashier') returning id`,
    [t.tenantId, name, t.branchId, nurse])).rows[0].id as string;
  const visit = (await env.owner.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`, [t.tenantId, t.branchId, patient, nurse])).rows[0].id as string;
  await as(env, t, "nurse", (db) => addAllergy(db, k(), visit, `Alergi rahasia ${runs}`));
  const { examId: exam } = await as(env, t, "doctor", (db) => openExam(db, k(), visit));
  const caution = (await as(env, t, "doctor", (db) => examSheet(db, visit))).cautions[0];
  for (const s of [name, patient, visit, exam, caution.fact_id, caution.value]) env.victimSecret(s);
  names.set(t.tenantId, name);
  return { visit, exam, caution, d1: (await member(env, t, "doctor")).staffId, d2: (await member(env, t, "doctor2")).staffId };
}
const outcome = (p: Promise<unknown>) => p.then(() => "done", (e) => (e instanceof CommandError ? e.code : Promise.reject(e)));
const marker = (env: IsolationEnv) => names.get(env.victim.tenantId) ?? "";
const nameOnSheet = (env: IsolationEnv, visit: string) => as(env, env.actor, "doctor", (db) => examSheet(db, visit)).then((x) => x.patient.name, () => null);

export default defineCases(
  {
    kind: "action",
    id: "app/(app)/pemeriksaan/_alergi/actions",
    marker,
    async run(env) {
      const v = await victim(env);
      const attempts = {
        add: await outcome(as(env, env.actor, "nurse", (db) => addAllergy(db, k(), v.visit, "Penisilin"))),
        addDoctor: await outcome(as(env, env.actor, "doctor", (db) => addAllergy(db, k(), v.visit, "Sulfa"))),
        decide: await outcome(as(env, env.actor, "doctor2", (db) => decideAllergy(db, k(), v.visit, v.caution.fact_id, { decision: "cleared", reason: "Uji isolasi" }, v.caution.shown))),
      };
      return { attempts, body: { ...attempts, name: await nameOnSheet(env, v.visit) } };
    },
  },
  {
    kind: "action",
    id: "app/(app)/pemeriksaan/_serah/actions",
    marker,
    async run(env) {
      const v = await victim(env);
      const answers = await outcome(as(env, env.actor, "doctor", (db) => saveAnswers(db, k(), v.exam, { infection: { a: "no" } })));
      const give = await outcome(as(env, env.actor, "doctor", (db) => handOverExam(db, k(), v.exam, v.d1, v.d2, "Uji isolasi")));
      const take = await outcome(as(env, env.actor, "doctor", (db) => takeOverExam(db, k(), v.exam, v.d2, "Uji isolasi", "Uji isolasi")));
      const name = await nameOnSheet(env, v.visit);
      await env.owner.query(`update visits set closed_at = clock_timestamp(), closed_by = checked_in_by where id = $1`, [v.visit]);
      const end = await outcome(as(env, env.actor, "facility_head", (db) => closeUnfinished(db, k(), v.exam, v.d1, "Uji isolasi", stepUpForTests())));
      const attempts = { answers, give, take, end };
      return { attempts, body: { ...attempts, name } };
    },
  },
);
