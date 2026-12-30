// Profil Pasien (UX-29, PR-49, T-040): the page loads B's patient by id (patient_get) with its consents;
// the actions grant and withdraw a consent on it. As A's FO: B's patient is not found; granting on B's
// patient and withdrawing B's consent are refused. As B's FO (positive control) both succeed; each run
// seeds a fresh patient so the attempts never consume earlier state. HYG-AUDIT-22: Ubah Data (patient_update) is one more
// attempt, and the Salinan Rekam Medis route (record_copy_request, records officer since DEC-147) must not find B's patient.
// HYG-AUDIT-28 (0172): Lengkapi NIK (patient_identity_correct completing B's newborn patient) is one more attempt; it calls the
// definer with a well-formed sealed pair (the tenant boundary is the database's; no key ring is needed for it). The fake enc
// is never opened: the definer stores it and nothing in this case decrypts it.
// Synthetic data (MIG-2).
import { randomBytes } from "node:crypto";
import { withTenantContext } from "../../../src/db/rls/context";
import { CommandError } from "../../../src/lib/command";
import { flagComplaint } from "../../../src/modules/clinical/complaints/complaints";
import { openComplaintHandler } from "../../../src/modules/clinical/complaints/followed";
import { requestRecordCopy } from "../../../src/modules/clinical/records/records";
import { updatePatient } from "../../../src/modules/patients/patients";
import { currentText, grantConsent, publishConsentText } from "../../../src/modules/patients/consents/consents";
import { loadProfile, withdrawFromProfile } from "../../../src/modules/patients/profile";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../../src/modules/org/identity";
import { bindResidencyContext } from "../../../src/modules/platform/residency";
import { patientProgress } from "../../../src/modules/clinical/progress/progress";
import { patientRoutine, saveRoutine, saveRoutineCheck } from "../../../src/modules/clinical/routine/routine";
import { defineCases, type IsolationEnv } from "../case";

process.env.DEPLOY_ENV = "local";

type Role = "bc" | "doctor" | "fo_cashier" | "owner" | "records_officer";
const accounts = new Map<string, string>();
async function accountOf(env: IsolationEnv, tenantId: string, role: Role): Promise<string> {
  const k = `${tenantId}:${role}`;
  const known = accounts.get(k);
  if (known) return known;
  // Consent grants are new business (tenant_capability): the fixture tenants are set live.
  await env.owner.query(`update tenants_registry set lifecycle_state = 'live' where id = $1 and lifecycle_state <> 'live'`, [tenantId]);
  const acc = (await env.owner.query(`insert into auth_user (name, email) values ('X', $1) returning id`, [`${role}.prf.${tenantId}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(env.owner, { tenantId, accountId: acc, displayName: `${role} profil` });
  const c = await env.owner.connect();
  try {
    const rid = await assignRole(c, { tenantId, staffId, role });
    if (role !== "owner") await assignBranch(c, { tenantId, staffRoleId: rid, branchId: env.victim.tenantId === tenantId ? env.victim.branchId : env.actor.branchId });
  } finally {
    c.release();
  }
  accounts.set(k, acc);
  return acc;
}
async function as<T>(env: IsolationEnv, tenantId: string, fn: (db: never) => Promise<T>, role: Role = "fo_cashier"): Promise<T> {
  const branch = role === "owner" ? undefined : env.victim.tenantId === tenantId ? env.victim.branchId : env.actor.branchId;
  const ctx = await resolveContext(env.app, await accountOf(env, tenantId, role), { tenantId, actingRole: role, activeBranchId: branch });
  return withTenantContext(env.app, ctx, (db) => fn(db as never));
}
// A fresh B patient with an active WhatsApp consent; the texts are published once per tenant.
const texts = new Map<string, { care: string; wa: string }>();
const latest = new Map<string, { id: string; consent: string; name: string }>();
async function victimPatient(env: IsolationEnv) {
  const t = env.victim.tenantId;
  let tx = texts.get(t);
  if (!tx) {
    const care = (await as(env, t, (db) => currentText(db, "care_notice"), "owner")) ?? (await as(env, t, (db) => publishConsentText(db, { purpose: "care_notice", body: "Teks layanan iso" }), "owner"));
    const wa = (await as(env, t, (db) => currentText(db, "marketing_wa"), "owner")) ?? (await as(env, t, (db) => publishConsentText(db, { purpose: "marketing_wa", body: "Teks WA iso" }), "owner"));
    tx = { care: care.id, wa: wa.id };
    texts.set(t, tx);
  }
  const name = `Pasien Rahasia Profil ${t.slice(0, 8)} ${latest.size}`;
  const id = (await env.owner.query(
    `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, no_identity_reason, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
     values ($1, 'RM-' || (1000000000000 + floor(random() * 8999999999999))::bigint::text, $2, '1990-01-01', 'female', 'newborn_via_guardian', 'Fixture', 'islam', 'Karyawan', 's1', 'kawin', $3,
             (select s.id from staff s where s.tenant_id = $1 limit 1), 'fo_cashier') returning id`,
    [t, name, env.victim.branchId],
  )).rows[0].id as string;
  // A visit at B's branch, so B's records officer may request a copy (record_copy_request needs one there).
  await env.owner.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', (select s.id from staff s where s.tenant_id = $1 limit 1))`, [t, env.victim.branchId, id]);
  const g = await as(env, t, (db) => grantConsent(db, crypto.randomUUID(), { patientId: id, purpose: "marketing_wa", textId: tx!.wa, channel: "in_person" }));
  if (!g.ok) throw new Error("victim consent not granted");
  env.victimSecret(name);
  env.victimSecret(id);
  env.victimSecret(g.consentId);
  const v = { id, consent: g.consentId, name, care: tx.care };
  latest.set(t, v);
  return v;
}
const outcome = (p: Promise<unknown>) => p.then((r) => ((r as { ok?: boolean })?.ok === false ? `refused:${(r as { code?: string }).code}` : "done"), (e) => (e instanceof CommandError ? e.code : Promise.reject(e)));

export default defineCases(
  {
    kind: "route",
    id: "/pasien/[id]/salinan#route",
    expect: "not-found",
    marker: (env) => latest.get(env.victim.tenantId)?.name ?? "",
    async run(env) {
      const v = await victimPatient(env);
      return as(env, env.actor.tenantId, (db) => requestRecordCopy(db, crypto.randomUUID(), v.id, "Uji isolasi"), "records_officer").then(
        (r) => ({ status: 200, body: { pdf: r.pdf.toString("latin1"), n: r.recordCount } }),
        (e) => {
          if (e instanceof CommandError) return { status: 404, body: null };
          throw e;
        },
      );
    },
  },
  {
    kind: "route",
    id: "/pasien/[id]/rencana", // CF-4: the plan sheet; patient_plans finds no patient of another clinic
    expect: "not-found",
    marker: (env) => latest.get(env.victim.tenantId)?.name ?? "",
    async run(env) {
      const v = await victimPatient(env);
      const { patientPlans } = await import("../../../src/modules/clinical/plans/plans");
      return as(env, env.actor.tenantId, (db) => patientPlans(db, v.id)).then((d) => ({ status: 200, body: { name: d.patient.name } }), () => ({ status: 404, body: null }));
    },
  },
  {
    kind: "route",
    id: "/pasien/[id]/rutinitas", // CF-7: patient_routine finds no patient of another clinic
    expect: "not-found",
    marker: (env) => latest.get(env.victim.tenantId)?.name ?? "",
    async run(env) {
      const v = await victimPatient(env);
      return as(env, env.actor.tenantId, (db) => patientRoutine(db, v.id), "doctor").then((d) => ({ status: 200, body: { name: d.patient.name } }), () => ({ status: 404, body: null }));
    },
  },
  {
    kind: "route",
    id: "/pasien/[id]/perkembangan", // CF-8: patient_progress finds no patient of another clinic
    expect: "not-found",
    marker: (env) => latest.get(env.victim.tenantId)?.name ?? "",
    async run(env) {
      const v = await victimPatient(env);
      return as(env, env.actor.tenantId, (db) => patientProgress(db, v.id), "doctor").then((d) => ({ status: 200, body: { name: d.patient.name } }), () => ({ status: 404, body: null }));
    },
  },
  {
    kind: "action",
    id: "app/(app)/pasien/[id]/rutinitas-actions",
    marker: (env) => latest.get(env.victim.tenantId)?.name ?? "",
    async run(env) {
      const v = await victimPatient(env);
      const line = { id: crypto.randomUUID(), name: "Pelembap iso", morning: true, evening: false, use: "Tipis", every: "daily" };
      const visit = (await env.owner.query(`select id from visits where patient_id = $1`, [v.id])).rows[0].id as string;
      // the routine asked about is B's own: as A nothing of it is found
      const save = await outcome(as(env, env.actor.tenantId, (db) => saveRoutine(db, crypto.randomUUID(), v.id, 0, [line]), "doctor"));
      if (save !== "done") await as(env, env.victim.tenantId, (db) => saveRoutine(db, crypto.randomUUID(), v.id, 0, [line]), "doctor");
      const check = await outcome(as(env, env.actor.tenantId, (db) => saveRoutineCheck(db, crypto.randomUUID(), visit, 1, { [line.id]: "yes" }), "bc"));
      const read = await as(env, env.actor.tenantId, (db) => patientRoutine(db, v.id), "doctor").then((d) => d.patient.name, () => null);
      return { attempts: { save, check }, body: { save, check, read } };
    },
  },
  {
    kind: "action",
    id: "app/(app)/pasien/[id]/hubungan-actions", // FF-6 (0545): Catatan Layanan and Catat Kontak on B's patient, and what the profile reads of them
    marker: (env) => latest.get(env.victim.tenantId)?.id ?? "",
    async run(env) {
      const v = await victimPatient(env), branch = env.actor.tenantId === env.victim.tenantId ? env.victim.branchId : env.actor.branchId;
      const c = await import("../../../src/modules/patients/contact/contact");
      const wish = { staffId: null, closedRoom: true, noCalls: false, reminder: "phone" as const, special: false, note: null };
      const wishes = await outcome(as(env, env.actor.tenantId, (db) => c.setPatientWishes(db, crypto.randomUUID(), v.id, branch, null, wish)));
      const contact = await outcome(as(env, env.actor.tenantId, (db) => c.addContact(db, crypto.randomUUID(), v.id, branch, { channel: "phone", result: "dijawab", nextOn: null, note: null })));
      const about = await as(env, env.actor.tenantId, (db) => c.aboutPatients(db, [v.id]));
      const history = await as(env, env.actor.tenantId, (db) => c.patientHistory(db, v.id)).then((r) => r.length, () => null);
      return { attempts: { wishes, contact }, body: { wishes, contact, about, history } };
    },
  },
  {
    kind: "route",
    id: "/pasien/[id]",
    expect: "not-found",
    marker: (env) => latest.get(env.victim.tenantId)?.name ?? "",
    async run(env) {
      const v = await victimPatient(env);
      const { taskId: complaintId } = await as(env, env.victim.tenantId, (db) =>
        flagComplaint(db, crypto.randomUUID(), { patientId: v.id, kind: "klinis", triage: "kuning", source: "staff_flag", summary: "Keluhan profil" }), "doctor");
      env.victimSecret(complaintId);
      const p = await as(env, env.actor.tenantId, (db) => loadProfile(db, "fo_cashier", v.id));
      // 0596: patient_open_complaint returns null for another clinic's patient and the complaint id for B's own doctor.
      const openComplaint = await as(env, env.actor.tenantId, (db) => openComplaintHandler(db, v.id), "doctor");
      if (!p && openComplaint !== null) throw new Error(`open complaint leaked: ${JSON.stringify(openComplaint)}`);
      if (p && openComplaint?.id !== complaintId) throw new Error(`open complaint missing in positive control: ${JSON.stringify(openComplaint)}`);
      // Riwayat Akses (0580): the owner of another clinic finds no patient
      const { patientAccessLog } = await import("../../../src/modules/audit/access-check");
      const log = await outcome(as(env, env.actor.tenantId, (db) => patientAccessLog(db, v.id), "owner"));
      if (!p && log !== "ERR_NOT_FOUND") throw new Error(`access log: ${log}`);
      return p ? { status: 200, body: { name: p.patient.fullName, log, openComplaint, consents: p.consents.map((c) => c.id) } } : { status: 404, body: null };
    },
  },
  {
    kind: "action",
    id: "app/(app)/pasien/[id]/actions",
    // The withdrawn consent's id comes back only from a successful withdrawal (the positive control).
    marker: (env) => latest.get(env.victim.tenantId)?.consent ?? "",
    async run(env) {
      const v = await victimPatient(env);
      const g = as(env, env.actor.tenantId, (db) => grantConsent(db, crypto.randomUUID(), { patientId: v.id, purpose: "care_notice", textId: v.care, channel: "in_person" }));
      const grant = await outcome(g);
      const w = as(env, env.actor.tenantId, (db) => withdrawFromProfile(db, crypto.randomUUID(), { patientId: v.id, consentId: v.consent, channel: "whatsapp", reason: "Uji isolasi" }));
      const withdraw = await outcome(w);
      const returned = await w.then((r) => (r.ok ? r.consentId : null), () => null);
      const snap = { full_name: v.name, birth_date: "1990-01-01", sex: "female", religion: "islam", occupation: "Karyawan", education: "s1", marital_status: "kawin", address: null, phone: null };
      const update = await outcome(as(env, env.actor.tenantId, (db) => updatePatient(db, crypto.randomUUID(), v.id, snap, { ...snap, occupation: "Guru Lintas", phone: "+6281200000001" }, "Uji isolasi", "change")));
      const complete = await as(env, env.actor.tenantId, async (db: import("pg").PoolClient) => {
        await bindResidencyContext(db);
        const bidx = randomBytes(32).toString("base64url"); // 43 chars, a fresh index every run
        return (await db.query(`select patient_identity_correct($1, 'v1.1.AAAA.BBBB.CCCC', $2, 'Uji isolasi', 'complete') as r`, [v.id, bidx])).rows[0].r;
      }).then(() => "done", (e) => (e?.code === "P0002" ? "ERR_NOT_FOUND" : Promise.reject(e)));
      const { notePlanChoice } = await import("../../../src/modules/clinical/plans/plans");
      const { createPlan, openExam } = await import("../../../src/modules/clinical/exam/exam");
      const visit = (await env.owner.query(`select id from visits where patient_id = $1`, [v.id])).rows[0].id as string;
      const { examId } = await as(env, env.victim.tenantId, (db) => openExam(db, crypto.randomUUID(), visit), "doctor");
      const { planId } = await as(env, env.victim.tenantId, (db) => createPlan(db, crypto.randomUUID(), examId, "Program Rahasia", "Kondisi rahasia"), "doctor");
      const until = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);
      const plan = await outcome(as(env, env.actor.tenantId, (db) => notePlanChoice(db, crypto.randomUUID(), v.id, planId, { kind: "think", until_on: until })));
      return { attempts: { grant, withdraw, update, complete, plan }, body: { grant, withdraw, update, complete, plan, returned } };
    },
  },
);
