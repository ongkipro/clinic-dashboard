// Jadwal (UX-5, PR-83, T-045): the page renders a branch's calendar (appointments_window) and the
// actions confirm, cancel, mark no-show and reschedule. Each case seeds in B a booked appointment for a
// secret patient, then runs as A's owner: none of B's rows appear; B's branch and appointment are not
// found; every write onto B's appointment is refused.
// T-099 (PR-81; no new surface — the waitlist goes with the Jadwal cases): B also has a waitlist entry for its service; A's waitlist list of
// B's branch is not found and A's add / remove on B's branch, patient or entry are refused (the outcome cross-tenant in waitlist.test.ts, on an offered entry); as B they succeed (a fresh entry
// per run: a removal consumes it).
// HYG-AUDIT-22 (DEC-146): "Kendala klinik" (cancelAppointmentByClinic, owner or manager) on a fresh booked B appointment per run is
// refused for A. The clinic-caused DP refund the Jadwal sheet also offers is the same command as Kasir's (refundDepositForClinic); its
// cross-tenant attempt, with a B deposit under SET-10, is kasir.cases.ts `depositRefund`.
import { withTenantContext } from "../../../src/db/rls/context";
import { CommandError } from "../../../src/lib/command";
import { cancelAppointmentByClinic } from "../../../src/modules/cashier/deposits/deposits";
import { decideApproval } from "../../../src/modules/approvals/approvals";
import { publish } from "../../../src/modules/catalog/catalog";
import { beforeCare } from "../../../src/modules/catalog/service/before-care";
import { setHours, setServices, upsertRoom } from "../../../src/modules/org/branches/branches";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../../src/modules/org/identity";
import {
  affectedAppointments, appointmentDetail, calendar, cancelAppointment, cancelAppointmentShown, cancelByClinicShown, confirmAttendance, markNoShow, noteUnanswered, permitsExpired, reschedule, rescheduleShown, resourcesDown,
} from "../../../src/modules/scheduling/appointments/appointments";
import { setWeek } from "../../../src/modules/scheduling/rosters/rosters";
import { addToWaitlist, removeFromWaitlist, waitlistList } from "../../../src/modules/scheduling/waitlist/waitlist";
import { defineCases, type IsolationEnv, type Json } from "../case";

process.env.DEPLOY_ENV = "local";

const people = new Map<string, string>();
async function personOf(env: IsolationEnv, tenantId: string, role: "owner" | "doctor" | "facility_head", branchId?: string): Promise<{ acc: string; staffId: string }> {
  const k = `${tenantId}:${role}`;
  const known = people.get(k);
  if (known) return JSON.parse(known);
  const acc = (await env.owner.query(`insert into auth_user (name, email) values ('X', $1) returning id`, [`${role}.jdw45.${tenantId}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(env.owner, { tenantId, accountId: acc, displayName: `${role} jadwal` });
  const c = await env.owner.connect();
  try {
    const rid = await assignRole(c, { tenantId, staffId, role });
    if (branchId) await assignBranch(c, { tenantId, staffRoleId: rid, branchId });
  } finally {
    c.release();
  }
  people.set(k, JSON.stringify({ acc, staffId }));
  return { acc, staffId };
}
async function as<T>(env: IsolationEnv, tenantId: string, fn: (db: never) => Promise<T>, role: "owner" | "facility_head" = "owner", branchId?: string): Promise<T> {
  // Appointment writers need a live tenant (as pasien-baru.cases.ts, T-037).
  await env.owner.query(`update tenants_registry set lifecycle_state = 'live' where id = $1 and lifecycle_state <> 'live'`, [tenantId]);
  const p = await personOf(env, tenantId, role, branchId);
  const ctx = await resolveContext(env.app, p.acc, { tenantId, actingRole: role, activeBranchId: role === "owner" ? undefined : branchId });
  return withTenantContext(env.app, ctx, (db) => fn(db as never));
}
const day = (n: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date(Date.now() + n * 86_400_000));
const monday = (d: string) => {
  const x = new Date(`${d}T12:00:00Z`);
  x.setUTCDate(x.getUTCDate() - ((x.getUTCDay() + 6) % 7));
  return x.toISOString().slice(0, 10);
};
const at = (d: string, t: string) => new Date(`${d}T${t}:00+07:00`);

type Seeded = { appt: string; appts: string[]; name: string; d: string; item: string; pt: string; doc: string; version: string; room: string };
const seeded = new Map<string, Seeded>();
async function victim(env: IsolationEnv) {
  const t = env.victim.tenantId;
  const known = seeded.get(t);
  if (known) return known;
  const b = env.victim.branchId;
  const doc = await personOf(env, t, "doctor", b);
  await personOf(env, t, "facility_head", b);
  await as(env, t, (db) => setHours(db, b, [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, opens: "07:00", closes: "22:00" }))));
  await as(env, t, (db) => upsertRoom(db, b, { name: "Konsul Iso", kind: "consultation" }));
  const v = await as(env, t, (db) => publish(db, { kind: "service", code: "ISO-45" }, {
    name: "Konsultasi Iso", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 100_000, category: "consultation",
    prep_min: 0, treatment_min: 30, buffer_min: 0, indications: "I", contraindications: "K", consent_template: "T", delegation: "D",
    aftercare_text: "A", eligibility: [{ role: "doctor", mode: "performs" }], resources: [{ kind: "room", code: "consultation" }],
  } as never, "Layanan baru"));
  if (v.approvalId) await as(env, t, (db) => decideApproval(db, v.approvalId!, true), "facility_head", b);
  await as(env, t, (db) => setServices(db, b, [v.itemId]));
  const d = day(9);
  const days = [0, 1, 2, 3, 4, 5, 6].map((i) => { const x = new Date(`${monday(d)}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + i); return x.toISOString().slice(0, 10); });
  await as(env, t, (db) => setWeek(db, b, monday(d), [doc.staffId], days.map((x) => ({ staffId: doc.staffId, date: x, starts: "07:00", ends: "22:00", kind: "work" as const }))));
  const name = `Pasien Rahasia ${t.slice(0, 8)}`;
  const pt = (await env.owner.query(
    `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, no_identity_reason, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
     values ($1, 'RM-' || (1000000000000 + floor(random() * 8999999999999))::bigint::text, $2, '1990-01-01', 'female', 'newborn_via_guardian', 'Fixture', 'islam', 'Karyawan', 's1', 'kawin', $3, $4, 'fo_cashier') returning id`,
    [t, name, b, doc.staffId],
  )).rows[0].id as string;
  // The fixture appointment and its reservations are inserted directly (guards satisfied: booked,
  // active, the room and the performer), so the case does not depend on the booking engine.
  const room = (await env.owner.query(`select id from rooms where tenant_id = $1 and branch_id = $2 limit 1`, [t, b])).rows[0].id as string;
  // One appointment per attempt (confirm, reschedule, no-show, cancel), so each runs on a booked row in
  // the positive control; the no-show one started an hour ago.
  const appts: string[] = [];
  const past = new Date(Math.floor((Date.now() - 3_600_000) / 900_000) * 900_000);
  for (const [i, s0] of [at(d, "10:00"), at(d, "12:00"), past, at(d, "16:00")].entries()) {
    const e0 = new Date(s0.getTime() + 30 * 60_000);
    if (i === 2) await env.owner.query(`alter table appointments disable trigger appointments_guard`);
    try {
      const id = (await env.owner.query(
        `insert into appointments (tenant_id, branch_id, patient_id, catalog_version_id, performer_staff_id, starts_at, ends_at, state, channel, created_by, created_as)
         values ($1, $2, $3, $4, $5, $6, $7, 'booked', 'phone', $5, 'fo_cashier') returning id`,
        [t, b, pt, v.versionId, doc.staffId, s0, e0],
      )).rows[0].id as string;
      for (const [kind, rid] of [["staff", doc.staffId], ["room", room]]) {
        await env.owner.query(`insert into resource_reservations (tenant_id, branch_id, appointment_id, kind, resource_id, starts_at, ends_at) values ($1, $2, $3, $4, $5, $6, $7)`,
          [t, b, id, kind, rid, s0, e0]);
      }
      appts.push(id);
    } finally {
      if (i === 2) await env.owner.query(`alter table appointments enable always trigger appointments_guard`);
    }
  }
  const appt = appts[3];
  for (const s of [name, pt, ...appts]) env.victimSecret(s);
  const r = { appt, appts, name, d, item: v.itemId, pt, doc: doc.staffId, version: v.versionId, room };
  seeded.set(t, r);
  return r;
}
// HYG-AUDIT-22: a fresh booked B appointment (inserted like the fixture ones), each in its own half hour from 17:00 on the fixture day.
let slots = 0;
async function bookedB(env: IsolationEnv, v: Seeded): Promise<string> {
  const t = env.victim.tenantId;
  const b = env.victim.branchId;
  const s0 = new Date(at(v.d, "17:00").getTime() + slots++ * 30 * 60_000);
  const e0 = new Date(s0.getTime() + 30 * 60_000);
  const id = (await env.owner.query(
    `insert into appointments (tenant_id, branch_id, patient_id, catalog_version_id, performer_staff_id, starts_at, ends_at, state, channel, created_by, created_as)
     values ($1, $2, $3, $4, $5, $6, $7, 'booked', 'phone', $5, 'fo_cashier') returning id`, [t, b, v.pt, v.version, v.doc, s0, e0])).rows[0].id as string;
  for (const [kind, rid] of [["staff", v.doc], ["room", v.room]]) {
    await env.owner.query(`insert into resource_reservations (tenant_id, branch_id, appointment_id, kind, resource_id, starts_at, ends_at) values ($1, $2, $3, $4, $5, $6, $7)`,
      [t, b, id, kind, rid, s0, e0]);
  }
  env.victimSecret(id);
  return id;
}
const refused = (p: Promise<unknown>) => p.then(() => "done", (e) => (e instanceof CommandError ? e.code : Promise.reject(e)));

const okOr404 = (p: Promise<unknown>): Promise<{ status: number; body: Json }> => p.then(
  (x) => ({ status: 200, body: JSON.parse(JSON.stringify(x ?? null)) as Json }),
  (e) => (e instanceof CommandError && e.code === "ERR_NOT_FOUND" ? { status: 404, body: null } : Promise.reject(e)));

export default defineCases(
  // PLAN ranks 17 to 19 (0201). Janji Baru reads the branch's calendar, its slots and the permits past their end; the appointment's page
  // one appointment; Janji Terdampak the appointments of a performer and the rooms and devices out of use. A on B's ids: not found.
  {
    kind: "route",
    id: "/jadwal/baru",
    expect: "not-found",
    marker: (env) => seeded.get(env.victim.tenantId)?.doc ?? "",
    async run(env) {
      const v = await victim(env);
      env.victimSecret(v.doc);
      const cal = await okOr404(as(env, env.actor.tenantId, (db) => calendar(db as never, env.victim.branchId, v.d, v.d)));
      const permits = await okOr404(as(env, env.actor.tenantId, (db) => permitsExpired(db as never, env.victim.branchId, v.d)));
      return cal.status === 404 && permits.status === 404 ? { status: 404, body: null } : { status: 200, body: { cal: cal.body, permits: permits.body } };
    },
  },
  {
    kind: "route",
    id: "/jadwal/[id]",
    expect: "not-found",
    marker: (env) => seeded.get(env.victim.tenantId)?.name ?? "",
    async run(env) {
      const v = await victim(env);
      return okOr404(as(env, env.actor.tenantId, (db) => appointmentDetail(db as never, v.appt)));
    },
  },
  // Cetak Petunjuk Sebelum Tindakan: the appointment and the text of its service, neither found from another clinic.
  {
    kind: "route",
    id: "/jadwal/[id]/sebelum",
    expect: "not-found",
    marker: (env) => seeded.get(env.victim.tenantId)?.name ?? "",
    async run(env) {
      const v = await victim(env);
      const page = await okOr404(as(env, env.actor.tenantId, (db) => appointmentDetail(db as never, v.appt)));
      const text = await as(env, env.actor.tenantId, (db) => beforeCare(db as never, v.version));
      return page.status === 404 && text === null ? page : { status: 200, body: { page: page.body, text } };
    },
  },
  {
    kind: "route",
    id: "/jadwal/terdampak",
    expect: "not-found",
    marker: (env) => seeded.get(env.victim.tenantId)?.name ?? "",
    async run(env) {
      const v = await victim(env);
      const rows = await okOr404(as(env, env.actor.tenantId, (db) => affectedAppointments(db as never, env.victim.branchId, { kind: "staff", id: v.doc }, v.d, v.d)));
      const down = await okOr404(as(env, env.actor.tenantId, (db) => resourcesDown(db as never, env.victim.branchId)));
      return rows.status === 404 && down.status === 404 ? { status: 404, body: null } : { status: 200, body: { rows: rows.body, down: down.body } };
    },
  },
  {
    kind: "route",
    id: "/jadwal",
    expect: "not-found",
    marker: (env) => seeded.get(env.victim.tenantId)?.name ?? "",
    async run(env) {
      const v = await victim(env);
      // The calendar of the victim branch, as the caller (B itself for the positive control; A must get
      // not-found and nothing of B).
      const out = await as(env, env.actor.tenantId, (db) => calendar(db as never, env.victim.branchId, v.d, v.d)).then(
        (c) => ({ status: 200, body: JSON.parse(JSON.stringify(c)) }),
        (e) => (e instanceof CommandError && e.code === "ERR_NOT_FOUND" ? { status: 404, body: null } : Promise.reject(e)),
      );
      // T-099: the waitlist of B's branch (A: not found; B: its entries, with the secret patient's name)
      await as(env, env.victim.tenantId, (db) => addToWaitlist(db, crypto.randomUUID(), { branchId: env.victim.branchId, patientId: v.pt, itemId: v.item })).catch(
        (e) => (e instanceof CommandError && e.code === "ERR_IDEMPOTENCY_CONFLICT" ? null : Promise.reject(e)));
      const wl = await as(env, env.actor.tenantId, (db) => waitlistList(db as never, env.victim.branchId)).then(
        (rows) => ({ status: 200, body: JSON.parse(JSON.stringify(rows)) }),
        (e) => (e instanceof CommandError && e.code === "ERR_NOT_FOUND" ? { status: 404, body: null } : Promise.reject(e)),
      );
      return out.status === 404 && wl.status === 404 ? { status: 404, body: null } : { status: 200, body: { calendar: out.body, waitlist: wl.body } };
    },
  },
  {
    kind: "action",
    id: "app/(app)/jadwal/actions",
    marker: (env) => seeded.get(env.victim.tenantId)?.appt ?? "",
    async run(env) {
      const v = await victim(env);
      const me = env.actor.tenantId;
      const [a1, a2, a3, a4] = v.appts;
      const fresh2 = await bookedB(env, v);
      const confirm = await refused(as(env, me, (db) => confirmAttendance(db, crypto.randomUUID(), a1)));
      const move = await refused(as(env, me, (db) => reschedule(db, crypto.randomUUID(), a2, at(v.d, "13:00"), null)));
      const noShow = await refused(as(env, me, (db) => markNoShow(db, crypto.randomUUID(), a3)));
      const cancel = await refused(as(env, me, (db) => cancelAppointment(db, crypto.randomUUID(), a4, "Uji isolasi")));
      // T-099: a fresh waitlist entry in B each run (the positive control removes it): add for B's branch and a not-yet-waiting patient, remove
      const freshPatient = async () => (await env.owner.query(`insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, no_identity_reason, religion,
          occupation, education, marital_status, registered_branch_id, created_by, created_as) select $1, 'RM-' || (1000000000000 + floor(random() * 8999999999999))::bigint::text,
          'Pasien Tunggu Iso', '1990-01-01', 'female', 'newborn_via_guardian', 'Fixture', 'islam', 'Karyawan', 's1', 'kawin', $2, (select id from staff where tenant_id = $1 limit 1),
          'fo_cashier' returning id`, [env.victim.tenantId, env.victim.branchId])).rows[0].id as string;
      const fresh = await freshPatient();
      const entry = (await as(env, env.victim.tenantId, (db) => addToWaitlist(db, crypto.randomUUID(), { branchId: env.victim.branchId, patientId: fresh, itemId: v.item }))).entryId;
      env.victimSecret(entry);
      const other = await freshPatient(); // a patient not yet waiting (the add as B itself must succeed)
      env.victimSecret(other);
      const wlAdd = await refused(as(env, me, (db) => addToWaitlist(db, crypto.randomUUID(), { branchId: env.victim.branchId, patientId: other, itemId: v.item })));
      const wlRemove = await refused(as(env, me, (db) => removeFromWaitlist(db, crypto.randomUUID(), entry)));
      const clinicCancel = await refused(as(env, me, (db) => cancelAppointmentByClinic(db, crypto.randomUUID(), fresh2, "Uji isolasi")));
      // 0201: Batalkan and Ubah Jadwal of the appointment's page (with the DP result shown), each on a fresh booked B appointment
      const [fresh3, fresh4, fresh5] = [await bookedB(env, v), await bookedB(env, v), await bookedB(env, v)];
      const cancelShown = await refused(as(env, me, (db) => cancelAppointmentShown(db, crypto.randomUUID(), fresh3, "Uji isolasi", "none")));
      const clinicShown = await refused(as(env, me, (db) => cancelByClinicShown(db, crypto.randomUUID(), fresh5, "Uji isolasi", "none")));
      const moveShown = await refused(as(env, me, (db) => rescheduleShown(db, crypto.randomUUID(), fresh4, at(v.d, "08:00"), null, "none")));
      const fresh6 = await bookedB(env, v); // 0385: Tidak Diangkat
      const unanswered = await refused(as(env, me, (db) => noteUnanswered(db, crypto.randomUUID(), fresh6, 0)));
      const attempts = { unanswered, confirm, move, noShow, cancel, wlAdd, wlRemove, clinicCancel, cancelShown, clinicShown, moveShown };
      return { attempts, body: { ...attempts, appt: cancel === "done" ? v.appt : null } };
    },
  },
);
