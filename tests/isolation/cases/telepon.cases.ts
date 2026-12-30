// P21 (0258): Telepon Pasien (followup_call_list, _record, _decide), the interval page of a service (interval_rule_get, _set), the warning in Janji Baru
// (interval_booking_check), Kontrol Gratis (control_lines, control_schedule, control_move) and Kartu Filler (treatment_record). Each run seeds in B a filler
// treatment of a fresh patient with a call due today, then runs as the same role of the caller's own branch: nothing of B is listed or found, every write is
// refused. As B's staff (positive control) everything succeeds. Synthetic data (MIG-2).
import { CommandError } from "../../../src/lib/command";
import { controlLines, moveControl, scheduleControl } from "../../../src/modules/cashier/consultation/consultation";
import { publish } from "../../../src/modules/catalog/catalog";
import { captureConsent, consentText } from "../../../src/modules/clinical/consent/consent";
import { addPlanItem, createPlan, openExam } from "../../../src/modules/clinical/exam/exam";
import { signRecord } from "../../../src/modules/clinical/records/records";
import { assignBranch, assignRole, createMembership } from "../../../src/modules/org/identity";
import { QUESTIONS } from "../../../src/modules/treatment/call-questions";
import { decideCall, followUpCalls, recordCall } from "../../../src/modules/treatment/calls";
import { bookingEarly, intervalRule, setIntervalRule, visitIntervals } from "../../../src/modules/treatment/intervals";
import { visitRecord } from "../../../src/modules/treatment/record";
import { adoptValues, clinicalValues, setRescue } from "../../../src/modules/treatment/adopt-values";
import { patientAhead } from "../../../src/modules/scheduling/booking/ahead";
import { finishTreatment, startTreatment } from "../../../src/modules/treatment/treatment";
import { billAndPay } from "../../support/bill";
import { stepUpForTests } from "../../support/step-up";
import { defineCases, type IsolationEnv } from "../case";
import { png } from "../../support/png";
import { asStaff } from "../as-staff";

process.env.DEPLOY_ENV = "local";

type CaseRole = "doctor" | "nurse" | "owner" | "pharmacist" | "facility_head" | "fo_cashier" | "manager";
const accOf = new Map<string, string>();
const staffOf = new Map<string, string>();
async function member(env: IsolationEnv, tenantId: string, branchId: string, role: CaseRole): Promise<string> {
  const k = `${tenantId}:${role}`;
  const known = accOf.get(k);
  if (known) return known;
  const acc = (await env.owner.query(`insert into auth_user (name, email, two_factor_enabled) values ('Staf', $1, true) returning id`, [`${role}.tlp258.${tenantId}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(env.owner, { tenantId, accountId: acc, displayName: `Staf Telepon ${role}` });
  const c = await env.owner.connect();
  try {
    const rid = await assignRole(c, { tenantId, staffId, role });
    if (role !== "owner") await assignBranch(c, { tenantId, staffRoleId: rid, branchId });
  } finally {
    c.release();
  }
  accOf.set(k, acc);
  staffOf.set(k, staffId);
  return acc;
}
const as = asStaff(member);
const mine = <T>(env: IsolationEnv, role: CaseRole, fn: (db: never) => Promise<T>) => as(env, env.actor.tenantId, env.actor.branchId, role, fn);

// A verified STR + SIP for B's doctor so the start gate passes for the positive control.
async function credential(env: IsolationEnv, t: string, b: string, staff: string, by: string, verifier: string) {
  for (const [kind, br] of [["str", null], ["sip", b]] as const) {
    const id = (await env.owner.query(
      `insert into staff_credentials (tenant_id, staff_id, kind, number, issuer, profession, branch_id, valid_from, expires_on, recorded_by)
       values ($1, $2, $3, $4, 'Konsil Kesehatan', 'dokter', $5, '2024-01-01', $6, $7) returning id`,
      [t, staff, kind, `RG-${crypto.randomUUID().slice(0, 8)}`, br, br ? "2099-12-31" : null, by])).rows[0].id as string;
    await env.owner.query(`update staff_credentials set state = 'verified', decided_by = $2, decided_at = now() where id = $1`, [id, verifier]);
  }
}

const day = (n: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date(Date.now() + n * 86_400_000));
const k = () => crypto.randomUUID();
let runs = 0;
const setup = new Map<string, { version: string; item: string; source: string }>();
type V = { name: string; patient: string; visit: string; call: string; line: string; item: string; version: string; source: string };
const latest = new Map<string, V>();
async function victim(env: IsolationEnv): Promise<V> {
  const { tenantId: t, branchId: b } = env.victim;
  const of = <T>(role: CaseRole, fn: (db: never) => Promise<T>) => as(env, t, b, role, fn);
  for (const r of ["doctor", "owner", "facility_head", "nurse", "fo_cashier"] as const) await member(env, t, b, r);
  const doctor = staffOf.get(`${t}:doctor`)!;
  let s = setup.get(t);
  if (!s) {
    await credential(env, t, b, doctor, staffOf.get(`${t}:owner`)!, staffOf.get(`${t}:facility_head`)!);
    // who confirms numbers is a doctor with valid permits (0344): B's head, and the caller's own, so that only the clinic stands between them
    await credential(env, t, b, staffOf.get(`${t}:facility_head`)!, doctor, staffOf.get(`${t}:owner`)!);
    if (env.actor.tenantId !== t) {
      for (const r of ["doctor", "owner", "facility_head"] as const) await member(env, env.actor.tenantId, env.actor.branchId, r);
      const own = (r: string) => staffOf.get(`${env.actor.tenantId}:${r}`)!;
      await credential(env, env.actor.tenantId, env.actor.branchId, own("facility_head"), own("doctor"), own("owner"));
    }
    const p = await of("owner", (db) => publish(db, { kind: "service", code: `TL-${t.slice(0, 6).toUpperCase()}` }, {
      name: "Filler Rahasia Telepon", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 500_000, category: "filler", prep_min: 10, treatment_min: 30, buffer_min: 10,
      indications: "Indikasi", consent_template: "Templat persetujuan.", delegation: "Dokter", aftercare_text: "Perawatan", eligibility: [{ role: "doctor", mode: "performs" }],
    } as never, "Layanan uji isolasi"));
    if (p.approvalId) await of("facility_head", (db) => (db as never as { query: (q: string, v: unknown[]) => Promise<unknown> }).query(`select approval_decide($1, true, null)`, [p.approvalId]));
    const item = (await env.owner.query(`select item_id from catalog_versions where id = $1`, [p.versionId])).rows[0].item_id as string;
    await env.owner.query(`insert into branch_services (tenant_id, branch_id, item_id) select $1, $2, $3 where exists (select 1 from branch_services where tenant_id = $1 and branch_id = $2) on conflict do nothing`, [t, b, item]);
    const source = `Sumber Rahasia ${t.slice(0, 8)}`;
    await of("facility_head", (db) => setIntervalRule(db, k(), item, { minDays: 28, moments: [{ day: 1, by: "telepon" }, { day: 14, by: "kontrol" }], source, from: day(0), seen: null }));
    s = { version: p.versionId, item, source };
    setup.set(t, s);
  }
  const name = `Pasien Rahasia Telepon ${t.slice(0, 8)} ${++runs}`;
  const id = k().replace(/-/g, "");
  const patient = (await env.owner.query(
    `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, identity_enc, identity_bidx, religion, occupation, education, marital_status,
                           registered_branch_id, created_by, created_as)
     values ($1, 'RM-' || (1000000000000 + floor(random() * 8999999999999))::bigint::text, $2, '1990-01-01', 'female', 'nik', $5, $6, 'islam', 'Karyawan', 's1', 'kawin', $3, $4, 'fo_cashier') returning id`,
    [t, name, b, doctor, `v1.1.${id}.${id}.${id}`, (id + id).slice(0, 43)])).rows[0].id as string;
  const visit = (await env.owner.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`, [t, b, patient, doctor])).rows[0].id as string;
  const { examId } = await of("doctor", (db) => openExam(db, k(), visit));
  const { planId } = await of("doctor", (db) => createPlan(db, k(), examId, "Program Rahasia", "Kondisi rahasia"));
  const { itemId: planItem } = await of("doctor", (db) => addPlanItem(db, k(), examId, planId, { stage: 1, catalog_version_id: s!.version, qty: 1 }));
  await of("doctor", (db) => signRecord(db, k(), examId, stepUpForTests()));
  const text = await of("doctor", (db) => consentText(db, visit, planId));
  await of("doctor", (db) => captureConsent(db, k(), { visitId: visit, planId, signer: "patient", expectedHash: text.content_hash, signature: png() }));
  await billAndPay(env.owner, (fn) => of("fo_cashier", fn as never), visit, [planItem]);
  const { executionId } = await of("doctor", (db) => startTreatment(db, k(), visit, { planItemId: planItem, performerId: doctor, identityConfirmed: true }));
  await of("doctor", (db) => finishTreatment(db, k(), executionId, { outcome: "completed" }));
  const call = (await env.owner.query(`select id from followup_calls where visit_id = $1`, [visit])).rows[0].id as string;
  await env.owner.query(`alter table followup_calls disable trigger followup_calls_guard`);
  await env.owner.query(`update followup_calls set first_due_on = $2, due_on = $2 where id = $1`, [call, day(0)]);
  await env.owner.query(`alter table followup_calls enable always trigger followup_calls_guard`);
  const line = (await of("fo_cashier", (db) => controlLines(db, patient))).lines[0].line_id;
  for (const x of [name, patient, visit, call, line, s.item, s.version, s.source]) env.victimSecret(x);
  const r = { name, patient, visit, call, line, ...s };
  latest.set(t, r);
  return r;
}
const outcome = (p: Promise<unknown>) => p.then(() => "done", (e) => (e instanceof CommandError ? e.code : Promise.reject(e)));
const notFound = (e: unknown) => (e instanceof CommandError && (e.code === "ERR_NOT_FOUND" || e.code === "ERR_FORBIDDEN") ? { status: 404, body: null } : Promise.reject(e));
const ok = (x: unknown) => ({ status: 200, body: JSON.parse(JSON.stringify(x)) });
const marker = (env: IsolationEnv) => latest.get(env.victim.tenantId)?.name ?? "";
const source = (env: IsolationEnv) => latest.get(env.victim.tenantId)?.source ?? "";
const nothing = () => null;

export default defineCases(
  {
    kind: "route", id: "/keluhan/telepon", expect: "filtered", marker,
    async run(env) { await victim(env); return mine(env, "nurse", (db) => followUpCalls(db, "due")).then(ok, notFound); },
  },
  {
    kind: "route", id: "/keluhan/telepon/[id]", expect: "not-found", marker,
    async run(env) {
      const v = await victim(env);
      const c = (await mine(env, "nurse", (db) => followUpCalls(db, "due"))).calls.find((x) => x.id === v.call);
      return c ? ok(c) : { status: 404, body: null };
    },
  },
  {
    kind: "route", id: "/jadwal/kontrol/gratis", expect: "not-found", marker,
    async run(env) { const v = await victim(env); return mine(env, "fo_cashier", (db) => controlLines(db, v.patient)).then(ok, notFound); },
  },
  {
    kind: "route", id: "/layanan/[id]/jarak", expect: "not-found", marker: source,
    async run(env) { const v = await victim(env); return mine(env, "facility_head", (db) => intervalRule(db, v.item)).then(ok, notFound); },
  },
  {
    kind: "route", id: "/layanan/angka-awal", expect: "filtered", marker: source,
    async run(env) { await victim(env); return mine(env, "facility_head", (db) => clinicalValues(db)).then(ok, notFound); },
  },
  {
    kind: "action", id: "app/(app)/layanan/angka-awal/actions", marker: source,
    async run(env) {
      const v = await victim(env);
      const seen = await mine(env, "facility_head", (db) => clinicalValues(db)).then((x) => x.seen);
      // the same numbers as the seed, so that the calls of the other cases stay
      const row = { item_id: v.item, sort: "filler" as const, min_days: 28, moments: [{ day: 1, by: "telepon" as const }, { day: 14, by: "kontrol" as const }], source: v.source };
      const attempts = {
        adopt: await outcome(mine(env, "facility_head", (db) => adoptValues(db, k(), env.victim.branchId, { seen, services: [row] }))),
        rescue: await outcome(mine(env, "facility_head", (db) => setRescue(db, k(), env.victim.branchId, { kind: "not_offered" }))),
      };
      const read = (await mine(env, "facility_head", (db) => clinicalValues(db))).services.map((x) => x.rule?.source ?? "");
      return { attempts, body: { read } };
    },
  },
  {
    kind: "route", id: "/ruang/[visitId]/kartu-filler", expect: "not-found", marker,
    async run(env) {
      const v = await victim(env);
      const items = await mine(env, "nurse", (db) => visitIntervals(db, v.visit)).then((x) => x.filler, () => []);
      const r = await mine(env, "nurse", (db) => visitRecord(db, v.visit)).then(ok, notFound);
      return r.status === 200 && items.length === 1 ? r : { status: 404, body: items };
    },
  },
  {
    kind: "action", id: "app/(app)/keluhan/telepon/actions", marker,
    async run(env) {
      const { call } = await victim(env);
      const answers = Object.fromEntries(QUESTIONS.map((q) => [q.code, false]));
      const nurse = (p: Parameters<typeof recordCall>[3]) => outcome(mine(env, "nurse", (db) => recordCall(db, k(), call, p)));
      const attempts = {
        missed: await nurse({ result: "missed", seen: 0 }), again: await nurse({ result: "missed", seen: 1 }), sent: await nurse({ result: "message_sent" }),
        decide: await outcome(mine(env, "doctor", (db) => decideCall(db, k(), call, { decision: "call_again", on: day(0) }))),
        reached: await nurse({ result: "reached", answers }),
      };
      const read = (await mine(env, "nurse", (db) => followUpCalls(db, "closed"))).calls.map((c) => c.patient_name);
      return { attempts, body: { read } };
    },
  },
  {
    kind: "action", id: "app/(app)/jadwal/kontrol/gratis/actions", marker,
    async run(env) {
      const v = await victim(env);
      const plan = await outcome(mine(env, "fo_cashier", (db) => scheduleControl(db, k(), v.line, day(3))));
      // the move needs a planned control of B: the one just planned, or B's own
      if (plan !== "done") await as(env, env.victim.tenantId, env.victim.branchId, "fo_cashier", (db) => scheduleControl(db, k(), v.line, day(3)));
      const control = (await env.owner.query(`select id from consultation_controls where invoice_line_id = $1 and state = 'scheduled'`, [v.line])).rows[0].id as string;
      env.victimSecret(control);
      const move = await outcome(mine(env, "fo_cashier", (db) => moveControl(db, k(), control, day(5))));
      const read = await mine(env, "fo_cashier", (db) => controlLines(db, v.patient)).then((x) => x.patient.name, nothing);
      return { attempts: { plan, move }, body: { read } };
    },
  },
  {
    kind: "action", id: "app/(app)/layanan/[id]/jarak/actions", marker: source,
    async run(env) {
      const v = await victim(env);
      const seen = (await as(env, env.victim.tenantId, env.victim.branchId, "facility_head", (db) => intervalRule(db, v.item))).rows[0].id;
      const set = await outcome(mine(env, "facility_head", (db) => setIntervalRule(db, k(), v.item, { minDays: 28, moments: [{ day: 1, by: "telepon" }, { day: 14, by: "kontrol" }], source: v.source, from: day(0), seen })));
      const read = await mine(env, "facility_head", (db) => intervalRule(db, v.item)).then((x) => x.now?.source ?? null, nothing);
      return { attempts: { set }, body: { read } };
    },
  },
  {
    kind: "action", id: "app/(app)/jadwal/baru/early-action", marker: (env) => day(28) + marker(env),
    async run(env) {
      const v = await victim(env);
      const early = await mine(env, "fo_cashier", (db) => bookingEarly(db, v.patient, v.version, day(7))).then((x) => x, nothing);
      const check = await outcome(mine(env, "fo_cashier", (db) => bookingEarly(db, v.patient, v.version, day(7))));
      return { attempts: { check }, body: early && { read: early.from + v.name } };
    },
  },
  {
    kind: "action", id: "app/(app)/jadwal/baru/ahead-action", marker,
    async run(env) {
      const v = await victim(env);
      const ahead = await mine(env, "fo_cashier", (db) => patientAhead(db, env.actor.branchId, v.patient)).then((x) => x, nothing);
      const check = await outcome(mine(env, "fo_cashier", (db) => patientAhead(db, env.actor.branchId, v.patient)));
      const foreignBranch = await outcome(mine(env, "fo_cashier", (db) => patientAhead(db, env.victim.branchId, v.patient)));
      return { attempts: { check, foreignBranch }, body: ahead && { read: v.name, visits: ahead.visits.length, packages: ahead.packages.length } };
    },
  },
);
