// P06 and P07 (0259, 0262): DP Perlu Diputuskan (deposit_desk) and its commands, Datang Layanan Tidak Dilakukan on an appointment (deposit_visited), the
// doctor's card (deposit_stop, deposit_stop_get, deposit_stop_withdraw), Tanpa Tagihan in the treatment room (free_care_mark, _withdraw, _get), Tindakan & Produk Gratis
// (free_work_list) and the touch-up list (touch_up_options). Each run seeds in B its own patients, DPs and visits, then runs as the same role of the
// caller's own branch: nothing of B is listed or found, every write is refused. As B's staff (positive control) everything succeeds. Synthetic data (MIG-2).
import { forfeitTerms } from "../../cashier/dp-forfeit";
import { withTenantContext } from "../../../src/db/rls/context";
import { CommandError } from "../../../src/lib/command";
import { attachOpeningDeposit, receiveDeposit } from "../../../src/modules/cashier/deposits/deposits";
import {
  chooseDeposit, closeVisited, correctForfeit, depositDesk, settleDeposit, stopOfVisit, stopVisit, undoCorrection, withdrawStop,
} from "../../../src/modules/cashier/deposits/outcomes";
import { freeWork, touchUpOptions } from "../../../src/modules/cashier/discounts/free-work";
import { publish } from "../../../src/modules/catalog/catalog";
import { flagComplaint } from "../../../src/modules/clinical/complaints/complaints";
import { addPlanItem, createPlan, openExam } from "../../../src/modules/clinical/exam/exam";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../../src/modules/org/identity";
import { markNoShow, rescheduleByClinic } from "../../../src/modules/scheduling/appointments/appointments";
import { changeSetting } from "../../../src/modules/settings/settings";
import { freeCare, markFreeCare, withdrawFreeCare } from "../../../src/modules/treatment/free-care";
import { checkIn, closeVisit } from "../../../src/modules/visits/visits";
import { defineCases, type IsolationEnv } from "../case";

process.env.DEPLOY_ENV = "local";
type CaseRole = "doctor" | "owner" | "facility_head" | "fo_cashier" | "manager";
const accOf = new Map<string, string>();
const staffOf = new Map<string, string>();
async function member(env: IsolationEnv, tenantId: string, branchId: string, role: CaseRole): Promise<string> {
  const at = `${tenantId}:${role}`;
  const known = accOf.get(at);
  if (known) return known;
  const acc = (await env.owner.query(`insert into auth_user (name, email, two_factor_enabled) values ('Staf', $1, true) returning id`, [`${role}.dpg262.${tenantId}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(env.owner, { tenantId, accountId: acc, displayName: `Staf DP ${role}` });
  const c = await env.owner.connect();
  try {
    const rid = await assignRole(c, { tenantId, staffId, role });
    if (role !== "owner") await assignBranch(c, { tenantId, staffRoleId: rid, branchId });
  } finally {
    c.release();
  }
  accOf.set(at, acc);
  staffOf.set(at, staffId);
  return acc;
}
async function as<T>(env: IsolationEnv, tenantId: string, branchId: string, role: CaseRole, fn: (db: never) => Promise<T>): Promise<T> {
  await env.owner.query(`update tenants_registry set lifecycle_state = 'live' where id = $1 and lifecycle_state <> 'live'`, [tenantId]);
  const acc = await member(env, tenantId, branchId, role);
  const ctx = await resolveContext(env.app, acc, { tenantId, actingRole: role, activeBranchId: role === "owner" ? undefined : branchId });
  return withTenantContext(env.app, ctx, (db) => fn(db as never));
}
export const mine = <T>(env: IsolationEnv, role: CaseRole, fn: (db: never) => Promise<T>) => as(env, env.actor.tenantId, env.actor.branchId, role, fn);
export const k = () => crypto.randomUUID();
const versions = new Map<string, string>();
const names = new Map<string, string>();
let runs = 0;

export async function base(env: IsolationEnv) {
  const { tenantId: t, branchId: b } = env.victim;
  const of = <T>(role: CaseRole, fn: (db: never) => Promise<T>) => as(env, t, b, role, fn);
  for (const r of ["doctor", "owner", "facility_head", "fo_cashier", "manager"] as const) await member(env, t, b, r);
  const doctor = staffOf.get(`${t}:doctor`)!, fo = staffOf.get(`${t}:fo_cashier`)!;
  let version = versions.get(t);
  if (!version) {
    const p = await of("owner", (db) => publish(db, { kind: "service", code: `DPG-${t.slice(0, 6).toUpperCase()}` }, {
      name: "Layanan Rahasia DP", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 500_000, category: "consultation", prep_min: 0, treatment_min: 30, buffer_min: 0,
      indications: "Indikasi", contraindications: "Kontra", consent_template: "Templat", delegation: "Dokter", aftercare_text: "Perawatan", eligibility: [{ role: "doctor", mode: "performs" }],
      booking_dp_enabled: true, booking_dp_amount: 200_000,
    } as never, "Layanan uji isolasi"));
    if (p.approvalId) await of("facility_head", (db) => (db as never as { query: (q: string, v: unknown[]) => Promise<unknown> }).query(`select approval_decide($1, true, null)`, [p.approvalId]));
    versions.set(t, version = p.versionId);
  }
  const name = `Pasien Rahasia DP ${t.slice(0, 8)} ${++runs}`;
  names.set(t, name);
  env.victimSecret(name);
  const patient = async () => {
    const id = k().replace(/-/g, "");
    const pid = (await env.owner.query(
      `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, identity_enc, identity_bidx, religion, occupation, education, marital_status,
                             registered_branch_id, created_by, created_as)
       values ($1, 'RM-' || (1000000000000 + floor(random() * 8999999999999))::bigint::text, $2, '1990-01-01', 'female', 'nik', $5, $6, 'islam', 'Karyawan', 's1', 'kawin', $3, $4, 'fo_cashier') returning id`,
      [t, name, b, fo, `v1.1.${id}.${id}.${id}`, (id + id).slice(0, 43)])).rows[0].id as string;
    env.victimSecret(pid);
    return pid;
  };
  return { t, b, of, doctor, fo, version, patient };
}
export type Base = Awaited<ReturnType<typeof base>>;
export async function guardOff<T>(env: IsolationEnv, table: string, fn: () => Promise<T>): Promise<T> {
  await env.owner.query(`alter table ${table} disable trigger ${table}_guard`);
  try { return await fn(); } finally { await env.owner.query(`alter table ${table} enable always trigger ${table}_guard`); }
}
export const book = (env: IsolationEnv, s: Base, pid: string, at: Date) => guardOff(env, "appointments", async () => (await env.owner.query(
  `insert into appointments (tenant_id, branch_id, patient_id, catalog_version_id, performer_staff_id, starts_at, ends_at, state, channel, created_by, created_as, created_at)
   values ($1, $2, $3, $4, $5, $6, $6::timestamptz + interval '1 second', 'booked', 'phone', $7, 'fo_cashier', now() - interval '3 days') returning id`,
  [s.t, s.b, pid, s.version, s.doctor, at, s.fo])).rows[0].id as string);
const opening = (env: IsolationEnv, s: Base, pid: string) => guardOff(env, "booking_deposits", async () => (await env.owner.query(
  `insert into booking_deposits (tenant_id, branch_id, patient_id, is_opening, opening_batch_id, method, amount, tax_category, is_pkp_at_receipt, vat_base, vat_amount, cutoff_hours, command_key, received_by, received_as)
   values ($1, $2, $3, true, gen_random_uuid(), 'cash', 150000, 'exempt_medical', false, 150000, 0, 24, $4, $5, 'owner') returning id`, [s.t, s.b, pid, k(), s.fo])).rows[0].id as string);
const soon = () => new Date(Date.now() + 60_000);

// SET-10 (DP booking) is on in B only while a run seeds, so later case files book as before.
async function dps(env: IsolationEnv) {
  const s = await base(env);
  const dp = (on: boolean) => s.of("owner", (db) => changeSetting(db, on ? { key: "SET-10", branchId: null, value: { dp_booking: true, batas_ubah: 24 }, reason: "Uji isolasi DP" } : { key: "SET-10", branchId: null, restore: true, reason: "Kembali ke bawaan" }));
  await dp(true);
  await s.of("owner", forfeitTerms);
  try {
    const one = async (at = soon()) => {
      const pid = await s.patient();
      const apt = await book(env, s, pid, at);
      const { deposit_id } = await s.of("fo_cashier", (db) => receiveDeposit(db, k(), apt, { method: "cash", cashTendered: 200_000 }));
      env.victimSecret(deposit_id);
      return { pid, apt, d: deposit_id };
    };
    const come = async () => { const x = await one(); return { ...x, v: (await s.of("fo_cashier", (db) => checkIn(db, k(), x.apt))).visitId }; };
    const miss = async () => {
      const x = await one();
      await guardOff(env, "appointments", () => env.owner.query(`update appointments set starts_at = now() - interval '2 minutes', ends_at = now() - interval '1 minute' where id = $1`, [x.apt]));
      return x;
    };
    const arrived = await come(), noted = await come(), stopped = await come(), left = await come(), missed = await miss(), wrong = await miss(), move = await one(new Date(Date.now() + 3 * 3_600_000)), seen = await miss();
    await s.of("manager", (db) => stopVisit(db, k(), stopped.v, "clinic")); // waits for the patient's choice
    await s.of("fo_cashier", (db) => stopVisit(db, k(), noted.v, "doctor")); // waits for the doctor
    await s.of("fo_cashier", (db) => closeVisit(db, k(), left.v)); // stuck: nobody treated her
    for (const x of [missed, wrong]) await s.of("fo_cashier", (db) => markNoShow(db, k(), x.apt));
    const { correction_id: correction } = await s.of("manager", (db) => correctForfeit(db, k(), wrong.d, "emergency", "Darurat rahasia"));
    const visit = (await env.owner.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`, [s.t, s.b, seen.pid, s.fo])).rows[0].id as string;
    await s.of("doctor", (db) => openExam(db, k(), visit));
    const old = await s.patient();
    const imported = await opening(env, s, old), link = await opening(env, s, old);
    const oldApt = await book(env, s, old, new Date(Date.now() + 5 * 3_600_000));
    return { ...s, arrived, noted, stopped, left, missed, correction, seen, move, imported, link, oldApt };
  } finally {
    await dp(false);
  }
}
async function free(env: IsolationEnv, started = false) {
  const s = await base(env);
  const pid = await s.patient();
  const visit = (await env.owner.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`, [s.t, s.b, pid, s.fo])).rows[0].id as string;
  const { examId } = await s.of("doctor", (db) => openExam(db, k(), visit));
  const { planId } = await s.of("doctor", (db) => createPlan(db, k(), examId, "Program Rahasia", "Kondisi rahasia"));
  const { itemId: item } = await s.of("doctor", (db) => addPlanItem(db, k(), examId, planId, { stage: 1, catalog_version_id: s.version, qty: 1 }));
  const complaint = (await s.of("doctor", (db) => flagComplaint(db, k(), { patientId: pid, kind: "klinis", source: "staff_flag", triage: "kuning", summary: "Keluhan rahasia" }))).taskId;
  for (const x of [visit, item, complaint]) env.victimSecret(x);
  if (started) await s.of("doctor", (db) => markFreeCare(db, k(), visit, item, { complaintId: complaint }));
  return { ...s, pid, visit, item, complaint };
}
export const outcome = (p: Promise<unknown>) => p.then(() => "done", (e) => (e instanceof CommandError ? e.code : Promise.reject(e)));
export const ok = (x: unknown) => ({ status: 200, body: JSON.parse(JSON.stringify(x)) });
const marker = (env: IsolationEnv) => names.get(env.victim.tenantId) ?? "";
const today = (n = 0) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date(Date.now() + n * 86_400_000));
const desk = (env: IsolationEnv) => mine(env, "owner", (db) => depositDesk(db, null)).then((x) => x.deposits.map((d) => d.patient.name).concat(x.forfeited.map((d) => d.patient.name)));

export default defineCases(
  { kind: "route", id: "/kasir/dp", expect: "filtered", marker, async run(env) { await dps(env); return mine(env, "manager", (db) => depositDesk(db, null)).then(ok); } },
  { kind: "route", id: "/laporan/gratis", expect: "filtered", marker: (env) => `Staf DP doctor ${env.victim.tenantId}`, async run(env) {
    const f = await free(env, true);
    const label = `Staf DP doctor ${f.t}`;
    await env.owner.query(`update staff set display_name = $2 where id = $1`, [f.doctor, label]);
    env.victimSecret(label);
    // Linked care is listed once it was started, not when it was only marked.
    await env.owner.query(`insert into treatment_executions (tenant_id, branch_id, visit_id, plan_item_id, performer_staff_id, identity_confirmed, started_by, started_as, start_command_key)
      values ($1, $2, $3, $4, $5, true, $5, 'doctor', $6)`, [f.t, f.b, f.visit, f.item, f.doctor, k()]);
    return mine(env, "owner", (db) => freeWork(db, today(-1), today(1), null)).then(ok);
  } },
  { kind: "action", id: "app/(app)/kasir/dp/actions", marker, async run(env) {
    const x = await dps(env);
    const attempts = {
      stop: await outcome(mine(env, "fo_cashier", (db) => stopVisit(db, k(), x.arrived.v, "doctor"))),
      withdraw: await outcome(mine(env, "manager", (db) => withdrawStop(db, k(), x.noted.v))),
      settle: await outcome(mine(env, "fo_cashier", (db) => settleDeposit(db, k(), x.arrived.d, "balance"))),
      choose: await outcome(mine(env, "fo_cashier", (db) => chooseDeposit(db, k(), x.stopped.d, "money"))),
      forfeit: await outcome(mine(env, "manager", (db) => settleDeposit(db, k(), x.left.d, "forfeit", "Uji isolasi"))),
      imported: await outcome(mine(env, "manager", (db) => settleDeposit(db, k(), x.imported, "balance"))),
      attach: await outcome(mine(env, "manager", (db) => attachOpeningDeposit(db, k(), x.link, x.oldApt))),
      correct: await outcome(mine(env, "manager", (db) => correctForfeit(db, k(), x.missed.d, "mistake", "Uji isolasi"))),
      undo: await outcome(mine(env, "owner", (db) => undoCorrection(db, k(), x.correction, "Uji isolasi"))),
      deskBranch: await outcome(mine(env, "owner", (db) => depositDesk(db, x.b))),
      touchUp: await outcome(mine(env, "fo_cashier", (db) => touchUpOptions(db, x.stopped.pid))),
    };
    return { attempts, body: { ...attempts, names: await desk(env) } };
  } },
  { kind: "action", id: "app/(app)/jadwal/visited-actions", marker, async run(env) {
    const x = await dps(env);
    const attempts = {
      visited: await outcome(mine(env, "fo_cashier", (db) => closeVisited(db, k(), x.seen.apt, "balance"))),
      clinicMove: await outcome(mine(env, "manager", (db) => rescheduleByClinic(db, k(), x.move.apt, new Date(`${today(40)}T10:00:00+07:00`), x.doctor, "waiting", "Uji isolasi"))
        // B's branch offers no service and has no roster in this fixture: reaching either check proves the appointment was found; another clinic never gets that far
        .catch((e) => { if (e instanceof CommandError && ["slot_taken", "service_gone"].includes((e as { reason?: string }).reason ?? "")) return null; throw e; })),
    };
    return { attempts, body: { ...attempts, names: await desk(env) } };
  } },
  { kind: "action", id: "app/(app)/pemeriksaan/deposit-stop-action", marker, async run(env) {
    const x = await dps(env);
    const attempts = {
      read: await outcome(mine(env, "doctor", (db) => stopOfVisit(db, x.arrived.v))),
      stop: await outcome(mine(env, "doctor", (db) => stopVisit(db, k(), x.arrived.v, "declined"))),
      withdraw: await outcome(mine(env, "doctor", (db) => withdrawStop(db, k(), x.noted.v))),
    };
    return { attempts, body: { ...attempts, names: await desk(env) } };
  } },
  { kind: "action", id: "app/(app)/ruang/free-care-actions", marker, async run(env) {
    const f = await free(env);
    const attempts = {
      read: await outcome(mine(env, "doctor", (db) => freeCare(db, f.visit))),
      mark: await outcome(mine(env, "doctor", (db) => markFreeCare(db, k(), f.visit, f.item, { complaintId: f.complaint }))),
      withdraw: await outcome(mine(env, "doctor", (db) => withdrawFreeCare(db, k(), f.visit, f.item))),
    };
    const name = await mine(env, "doctor", (db) => (db as never as { query: (q: string, v: unknown[]) => Promise<{ rows: { full_name: string }[] }> }).query(`select full_name from patients where id = $1`, [f.pid])).then((r) => r.rows[0]?.full_name ?? null);
    return { attempts, body: { ...attempts, name } };
  } },
);
