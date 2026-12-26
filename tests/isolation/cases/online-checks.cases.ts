// Cek Kondisi Online (VF-4; 0518): B's patient sent one with a photo. A doctor of A finds neither the check, its photo nor the record, and can record or sign
// nothing; the form of the public side with a session of A's own does not reach B.
import { withTenantContext } from "../../../src/db/rls/context";
import { CommandError } from "../../../src/lib/command";
import { requireKekRing } from "../../../src/lib/keys/runtime";
import { sealObject } from "../../../src/lib/object-store/crypt";
import { answerCheck, checkHistory, onlineChecks, openCheck, openCheckPhoto, onlineState, recordCheckCall, sendCheck } from "../../../src/modules/clinical/online/checks";
import { hashOf, newToken } from "../../../src/modules/crm/aftercare/aftercare";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../../src/modules/org/identity";
import { stepUpForTests } from "../../support/step-up";
import { defineCases, type IsolationEnv } from "../case";

process.env.DEPLOY_ENV = "local";

type Db = Parameters<Parameters<typeof withTenantContext>[2]>[0];
const NAME = "Pasien Rahasia Cek";
const marker = () => NAME;
const accounts = new Map<string, { acc: string; staffId: string }>();
async function doctor(env: IsolationEnv, t: { tenantId: string; branchId: string }) {
  const known = accounts.get(t.tenantId);
  if (known) return known;
  await env.owner.query(`update tenants_registry set lifecycle_state = 'live' where id = $1 and lifecycle_state <> 'live'`, [t.tenantId]);
  const acc = (await env.owner.query(`insert into auth_user (name, email, two_factor_enabled) values ('X', $1, true) returning id`, [`dr.cek.${crypto.randomUUID()}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(env.owner, { tenantId: t.tenantId, accountId: acc, displayName: "Dokter Cek" });
  const c = await env.owner.connect();
  try {
    const rid = await assignRole(c, { tenantId: t.tenantId, staffId, role: "doctor" });
    await assignBranch(c, { tenantId: t.tenantId, staffRoleId: rid, branchId: t.branchId });
  } finally { c.release(); }
  accounts.set(t.tenantId, { acc, staffId });
  return accounts.get(t.tenantId)!;
}
const own = async <T>(env: IsolationEnv, fn: (db: Db) => Promise<T>) =>
  withTenantContext(env.app, await resolveContext(env.app, (await doctor(env, env.actor)).acc, { tenantId: env.actor.tenantId, actingRole: "doctor", activeBranchId: env.actor.branchId }), fn);
async function person(env: IsolationEnv, t: { tenantId: string; branchId: string }, name: string) {
  const { staffId } = await doctor(env, t);
  return (await env.owner.query(
    `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, no_identity_reason, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
     values ($1, 'RM-' || (1000000000000 + floor(random() * 8999999999999))::bigint::text, $2, '1990-01-01', 'female', 'newborn_via_guardian', 'Fixture', 'islam', 'Karyawan', 's1', 'kawin', $3, $4, 'doctor') returning id`,
    [t.tenantId, name, t.branchId, staffId])).rows[0].id as string;
}
/** An open Halaman Pasien of this patient with its session. */
async function page(env: IsolationEnv, tenantId: string, patientId: string) {
  const token = newToken(), session = newToken();
  await env.owner.query(`insert into patient_pages (tenant_id, branch_id, patient_id, origin, token_hash, expires_at, session_hash, session_expires_at, made_as, command_key)
    select tenant_id, registered_branch_id, id, 'booking', $3, now() + interval '30 days', $4, now() + interval '1 day', 'patient_online', $5 from patients where tenant_id = $1 and id = $2`, [tenantId, patientId, hashOf(token), hashOf(session), crypto.randomUUID()]);
  return { token, session };
}
async function seeded(env: IsolationEnv) {
  const v = env.victim;
  const patient = await person(env, v, NAME);
  const key = crypto.randomUUID();
  const check = (await env.owner.query(`insert into online_checks (tenant_id, branch_id, patient_id, answers, red, command_key, due_at)
    values ($1, $2, $3, $4, '{demam}', $5, now() + interval '15 minutes') returning id`, [v.tenantId, v.branchId, patient, JSON.stringify({ keluhan: `Merah, ${NAME}`, sejak: "kemarin", rasa: "sama" }), key])).rows[0].id as string;
  const photo = (await env.owner.query(`insert into online_check_photos (tenant_id, check_id, position, content_type, size_bytes, sealed) values ($1, $2, 1, 'image/png', 3, $3) returning id`, [v.tenantId, check, sealObject(requireKekRing(), `online-checks/${key}/1`, Buffer.from(NAME))])).rows[0].id as string;
  for (const x of [patient, check, photo, NAME]) env.victimSecret(x);
  return { patient, check, photo };
}
const outcome = (p: Promise<unknown>) => p.then(() => "done", (e) => (e instanceof CommandError ? e.code : Promise.reject(e)));

export default defineCases(
  {
    kind: "route", id: "/cek-online", expect: "filtered", marker,
    async run(env) { await seeded(env); return { status: 200, body: { open: await own(env, (db) => onlineChecks(db)), done: await own(env, (db) => onlineChecks(db, true)) } }; },
  },
  {
    kind: "route", id: "/cek-online/[id]", expect: "not-found", marker,
    async run(env) {
      const s = await seeded(env);
      return own(env, async (db) => ({ history: await checkHistory(db, s.patient), check: await openCheck(db, s.check) })).then((body) => ({ status: 200, body }), (e) => (e instanceof CommandError ? { status: 404, body: e.code } : Promise.reject(e)));
    },
  },
  {
    kind: "route", id: "/cek-online/foto/[id]#route", expect: "not-found", marker,
    async run(env) {
      const s = await seeded(env);
      return own(env, (db) => openCheckPhoto(db, s.photo)).then((f) => ({ status: 200, body: f.bytes.toString() }), (e) => (e instanceof CommandError ? { status: 404, body: e.code } : Promise.reject(e)));
    },
  },
  {
    kind: "action", id: "app/(app)/cek-online/actions", marker,
    async run(env) {
      const s = await seeded(env);
      const attempts = {
        call: await outcome(own(env, (db) => recordCheckCall(db, crypto.randomUUID(), s.check, true, "Coba lintas"))),
        answer: await outcome(own(env, (db) => answerCheck(db, crypto.randomUUID(), s.check, 0, { outcome: "lanjut", reply: "Coba lintas klinik" }, stepUpForTests()))),
      };
      const read = await own(env, (db) => onlineChecks(db, true)).then((d) => d.rows.map((r) => r.patient_name));
      return { attempts, body: { ...attempts, read } };
    },
  },
  {
    // The page and its form: each link opens with its own session only and shows the checks of its own patient.
    kind: "route", id: "/api/v1/public/aftercare/cek#route", expect: "filtered", marker,
    async run(env) {
      const s = await seeded(env), theirs = await page(env, env.victim.tenantId, s.patient);
      if (env.actor.tenantId === env.victim.tenantId) return { status: 200, body: await onlineState(env.app, theirs) };
      const mine = await page(env, env.actor.tenantId, await person(env, env.actor, "Pasien Klinik Sendiri"));
      const input = { keluhan: "Merah", sejak: "kemarin", rasa: "sama" as const, setuju: "ya" as const };
      const crossed = await outcome(sendCheck(env.app, { token: theirs.token, session: mine.session }, crypto.randomUUID(), input, ["demam"], []));
      if (crossed !== "ERR_FORBIDDEN" || (await onlineState(env.app, { token: theirs.token, session: mine.session })) !== null) throw new Error("a session of A opened the page of B");
      return { status: 200, body: await onlineState(env.app, mine) };
    },
  },
);
