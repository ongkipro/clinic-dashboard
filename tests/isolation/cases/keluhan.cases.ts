// Keluhan (UX-28, PR-43, T-057): the complaint list (complaint_list), one task (complaint_get), the flag form's
// visits (complaint_flag_options), and the actions (flag, take, triage, note, resolve, reopen). Each run seeds in B
// a fresh patient with a visit and a klinis task flagged by B's doctor, then runs as a doctor of the caller's own
// branch: B's branch list, task and flag options are not found; every write on B's task, patient or visit is
// refused. As B's doctor (positive control) everything succeeds. Synthetic data on a local database (MIG-2).
import { withTenantContext } from "../../../src/db/rls/context";
import { CommandError } from "../../../src/lib/command";
import { setKekRingForTests } from "../../../src/lib/keys/runtime";
import {
  complaintVisits, flagComplaint, flagOptions, getComplaint, listComplaints, noteComplaint, reopenComplaint, resolveComplaint, takeComplaint, triageComplaint,
} from "../../../src/modules/clinical/complaints/complaints";
import { addComplaintContact, addComplaintPhoto, closeComplaint, complaintChatPhotos, complaintRecap, openComplaintPhoto, removeComplaintPhoto, setComplaintSubject } from "../../../src/modules/clinical/complaints/followed";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../../src/modules/org/identity";
import { incidentPatientOptions } from "../../../src/modules/safety/safety";
import { type IsolationCase, defineCases, type IsolationEnv } from "../case";
import { grantPhotoConsent } from "../../support/photo-consent";
import { png } from "../../support/png";

process.env.DEPLOY_ENV = "local";
setKekRingForTests({ current: 1, keys: new Map([[1, Buffer.alloc(32, 7)]]) });

const accOf = new Map<string, string>();
type Who = "doctor" | "facility_head";
async function member(env: IsolationEnv, tenantId: string, branchId: string, role: Who = "doctor"): Promise<string> {
  const slot = role === "doctor" ? tenantId : `${tenantId}:${role}`;
  const known = accOf.get(slot);
  if (known) return known;
  const acc = (await env.owner.query(`insert into auth_user (name, email, two_factor_enabled) values ('Staf', $1, true) returning id`, [`${role}.klh57.${tenantId}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(env.owner, { tenantId, accountId: acc, displayName: "Dokter Keluhan" });
  const c = await env.owner.connect();
  try {
    const rid = await assignRole(c, { tenantId, staffId, role });
    await assignBranch(c, { tenantId, staffRoleId: rid, branchId });
  } finally {
    c.release();
  }
  accOf.set(slot, acc);
  return acc;
}
async function as<T>(env: IsolationEnv, tenantId: string, branchId: string, fn: (db: never) => Promise<T>, role: Who = "doctor"): Promise<T> {
  await env.owner.query(`update tenants_registry set lifecycle_state = 'live' where id = $1 and lifecycle_state <> 'live'`, [tenantId]);
  const acc = await member(env, tenantId, branchId, role);
  const ctx = await resolveContext(env.app, acc, { tenantId, actingRole: role, activeBranchId: branchId });
  return withTenantContext(env.app, ctx, (db) => fn(db as never));
}
const asDoctor = <T>(env: IsolationEnv, fn: (db: never) => Promise<T>) => as(env, env.actor.tenantId, env.actor.branchId, fn);

let runs = 0;
const latest = new Map<string, { name: string; patient: string; visit: string; task: string; resolved: string; followed: string; photo: string; handed: string }>();
async function victim(env: IsolationEnv) {
  const t = env.victim.tenantId;
  const b = env.victim.branchId;
  const doc = <T>(fn: (db: never) => Promise<T>) => as(env, t, b, fn);
  await member(env, t, b);
  const staff = (await env.owner.query(`select s.id from staff s join memberships m on m.id = s.membership_id where m.account_id = $1`, [accOf.get(t)])).rows[0].id as string;
  const name = `Pasien Rahasia Keluhan ${t.slice(0, 8)} ${++runs}`;
  const id = crypto.randomUUID().replace(/-/g, "");
  const patient = (await env.owner.query(
    `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, identity_enc, identity_bidx, religion, occupation, education, marital_status,
                           registered_branch_id, created_by, created_as)
     values ($1, 'RM-' || (1000000000000 + floor(random() * 8999999999999))::bigint::text, $2, '1990-01-01', 'female', 'nik', $5, $6, 'islam', 'Karyawan', 's1', 'kawin', $3, $4, 'fo_cashier') returning id`,
    [t, name, b, staff, `v1.1.${id}.${id}.${id}`, (id + id).slice(0, 43)],
  )).rows[0].id as string;
  const visit = (await env.owner.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`, [t, b, patient, staff])).rows[0].id as string;
  const { taskId: task } = await doc((db) => flagComplaint(db, crypto.randomUUID(), { patientId: patient, visitId: visit, kind: "klinis", source: "visit_note", summary: "Keluhan rahasia isolasi", triage: "kuning" }));
  const { taskId: resolved } = await doc((db) => flagComplaint(db, crypto.randomUUID(), { patientId: patient, kind: "klinis", triage: "kuning", source: "staff_flag", summary: "Keluhan rahasia selesai" }));
  await doc((db) => resolveComplaint(db, crypto.randomUUID(), resolved, "edukasi", "Penyelesaian rahasia"));
  // VF-2: a complaint of its own to follow, a photo on it, and a product the patient was handed.
  const { taskId: followed } = await doc((db) => flagComplaint(db, crypto.randomUUID(), { patientId: patient, kind: "klinis", triage: "hijau", source: "staff_flag", summary: "Keluhan rahasia diikuti" }));
  await grantPhotoConsent(env.owner, t, patient);
  const photo = await doc((db) => addComplaintPhoto(db, crypto.randomUUID(), followed, { bytes: png(), area: "face" }));
  const c = await env.owner.connect();
  let handed: string;
  try {
    await c.query("begin");
    await c.query("set local session_replication_role = replica");
    await c.query("alter table dispensings disable trigger dispensings_guard"); // the handover itself is tested in tests/pharmacy
    const item = (await c.query(`insert into catalog_items (tenant_id, code, kind, created_by) values ($1, 'KLH' || floor(random() * 1e9)::text, 'product', $2) returning id`, [t, staff])).rows[0].id;
    const si = (await c.query(`insert into stock_items (tenant_id, catalog_item_id, unit, created_by, updated_by) values ($1, $2, 'pcs', $3, $3) returning id`, [t, item, staff])).rows[0].id;
    handed = (await c.query(`insert into dispensings (tenant_id, branch_id, visit_id, patient_id, selection_item_id, stock_item_id, quantity, state, prepared_at, prepared_by, prepare_key, depot_id, handed_at, handed_by, hand_key, checks)
      values ($1, $2, $3, $4, gen_random_uuid(), $5, 1, 'handed', now(), $6, gen_random_uuid()::text, gen_random_uuid(), now(), $6, gen_random_uuid()::text, '{}') returning id`, [t, b, visit, patient, si, staff])).rows[0].id as string;
    await c.query("alter table dispensings enable always trigger dispensings_guard");
    await c.query("commit");
  } catch (e) {
    await c.query("rollback");
    throw e;
  } finally {
    c.release();
  }
  for (const s of [name, patient, visit, task, resolved, followed, photo]) env.victimSecret(s);
  const r = { name, patient, visit, task, resolved, followed, photo, handed };
  latest.set(t, r);
  return r;
}
const outcome = (p: Promise<unknown>) => p.then(() => "done", (e) => (e instanceof CommandError ? e.code : Promise.reject(e)));
const notFound = (e: unknown) => (e instanceof CommandError && (e.code === "ERR_NOT_FOUND" || e.code === "ERR_FORBIDDEN") ? { status: 404, body: null } : Promise.reject(e));
const marker = (env: IsolationEnv) => latest.get(env.victim.tenantId)?.name ?? "";
const ok = (x: unknown) => ({ status: 200, body: JSON.parse(JSON.stringify(x)) });

export default defineCases(
  // The list is a slot of its own beside the open record (list-record.tsx): @daftar on the list's address, its default on a record's.
  ...["/keluhan", "/keluhan/@daftar", "/keluhan/@daftar#default"].map((id): IsolationCase => ({
    kind: "route",
    id,
    expect: "not-found",
    marker,
    async run(env) {
      await victim(env);
      return asDoctor(env, (db) => listComplaints(db as never, env.victim.branchId, null).then(ok, notFound));
    },
  })),
  {
    kind: "route",
    id: "/keluhan/[id]",
    expect: "not-found",
    marker,
    async run(env) {
      const v = await victim(env);
      return asDoctor(env, (db) => getComplaint(db as never, v.task).then(ok, notFound));
    },
  },
  {
    kind: "route",
    id: "/keluhan/baru",
    expect: "not-found",
    marker,
    async run(env) {
      await victim(env);
      return asDoctor(env, (db) => flagOptions(db as never, env.victim.branchId).then(ok, notFound));
    },
  },
  // Catat Insiden offers the patients of the branch's visits of the last days.
  {
    kind: "route",
    id: "/keluhan/insiden/baru",
    expect: "not-found",
    marker,
    async run(env) {
      await victim(env);
      return asDoctor(env, (db) => incidentPatientOptions(db as never, env.victim.branchId).then(ok, notFound));
    },
  },
  // VF-2: the photo of a complaint, and the count of a month with its CSV, for who reads it (the responsible doctor).
  {
    kind: "route",
    id: "/keluhan/foto/[id]#route",
    expect: "not-found",
    marker: (env) => latest.get(env.victim.tenantId)?.photo ?? "",
    async run(env) {
      const v = await victim(env);
      return asDoctor(env, (db) => openComplaintPhoto(db as never, v.photo).then((f) => ok({ photo: v.photo, size: f.bytes.length }), notFound));
    },
  },
  ...["/keluhan/rekap", "/keluhan/rekap/ekspor#route"].map((id): IsolationCase => ({
    kind: "route",
    id,
    expect: "not-found",
    marker: (env) => env.victim.branchId,
    async run(env) {
      await victim(env);
      const month = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 7);
      return as(env, env.actor.tenantId, env.actor.branchId, (db) => complaintRecap(db as never, month, env.victim.branchId).then((r) => ok({ ...r, branch: env.victim.branchId }), notFound), "facility_head");
    },
  })),
  {
    kind: "action",
    id: "app/(app)/keluhan/actions",
    marker,
    async run(env) {
      const v = await victim(env);
      const k = () => crypto.randomUUID();
      const attempts = {
        flag: await outcome(asDoctor(env, (db) => flagComplaint(db as never, k(), { patientId: v.patient, visitId: v.visit, kind: "klinis", triage: "kuning", source: "visit_note", summary: "Coba lintas" }))),
        take: await outcome(asDoctor(env, (db) => takeComplaint(db as never, k(), v.task))),
        triage: await outcome(asDoctor(env, (db) => triageComplaint(db as never, k(), v.task, "merah"))),
        visits: await outcome(asDoctor(env, (db) => complaintVisits(db as never, v.patient))),
        note: await outcome(asDoctor(env, (db) => noteComplaint(db as never, k(), v.task, "Catatan lintas"))),
        resolve: await outcome(asDoctor(env, (db) => resolveComplaint(db as never, k(), v.task, "edukasi", "Selesai lintas"))),
        reopen: await outcome(asDoctor(env, (db) => reopenComplaint(db as never, k(), v.resolved, "Buka lintas"))),
        subject: await outcome(asDoctor(env, (db) => setComplaintSubject(db as never, k(), v.followed, "produk", v.handed))),
        photo: await outcome(asDoctor(env, (db) => addComplaintPhoto(db as never, k(), v.followed, { bytes: png(), area: "body" }))),
        photo_remove: await outcome(asDoctor(env, (db) => removeComplaintPhoto(db as never, k(), v.photo, "Hapus lintas"))),
        chat_photos: await outcome(asDoctor(env, (db) => complaintChatPhotos(db as never, v.followed))),
        contact: await outcome(asDoctor(env, (db) => addComplaintContact(db as never, k(), v.followed, { channel: "telepon", reached: true, better: "ya" }))),
        close: await outcome(asDoctor(env, (db) => closeComplaint(db as never, k(), v.followed, { outcome: "edukasi", note: "Tutup lintas", better: "ya", channel: "telepon", seen: "hijau" }))),
      };
      const read = await asDoctor(env, (db) => getComplaint(db as never, v.task).then((x) => x.patient_name, () => null));
      return { attempts, body: { ...attempts, read } };
    },
  },
);
