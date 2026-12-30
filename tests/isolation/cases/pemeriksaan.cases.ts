// Pemeriksaan (UX-8, PR-10, T-052): the doctor's queue of a branch (pemeriksaan_visits), one visit's sheet
// (exam_sheet), the plan projection (plan_options) and the actions (open, save, verify, mark, plan, item,
// close). Each run seeds in B a fresh patient with a visit, a sent intake, an examination and a plan by B's
// staff, then runs as a doctor of the caller's own branch: B's branch queue, B's sheet and B's plan
// projection are not found; every write on B's visit, examination or plan is refused. As B's doctor (positive
// control) everything succeeds. HYG-AUDIT-2 (D-01/D-03): each run also seeds a second visit whose examination B's
// doctor signed (TOTP step-up seam); the sheet route reads its signed record (record_get), and the actions add
// correcting that signed record, adding a signed addendum to it (HYG-AUDIT-55) and signing B's draft. HYG-AUDIT-8 / W4 fix A (Resep, D-06): B's doctor also drafts a prescription with
// one line on B's visit; the sheet route reads it (getPrescription, and the sheet's own prescriptions lookup), and the actions add
// creating a Resep on B's visit, adding to and removing from B's draft, and signing it. Synthetic data on a local database (MIG-2).
import { CommandError } from "../../../src/lib/command";
import {
  addPlanItem, closePlan, createPlan, examEarlier, examQueue, examSheet, openExam, planOptions, removeMark, removePlanItem, saveExam, setMark, startExam, verifyFact, visitCameFor,
} from "../../../src/modules/clinical/exam/exam";
import { setPlanDetails } from "../../../src/modules/clinical/plans/plans";
import { publish } from "../../../src/modules/catalog/catalog";
import { unsignedExams } from "../../../src/modules/clinical/exam/unsigned";
import { openIntake, saveIntake, sendIntake } from "../../../src/modules/clinical/intake/intake";
import { addRecordAddendum, correctRecord, getRecord, signRecord } from "../../../src/modules/clinical/records/records";
import { upsertRoom } from "../../../src/modules/org/branches/branches";
import { saveItem } from "../../../src/modules/inventory/stock";
import { changePreset, fillPrescription, rxPresets, savePreset } from "../../../src/modules/pharmacy/presets";
import { addPrescriptionItem, confirmSelection, createPrescription, getPrescription, removePrescriptionItem, setPrescriptionItemUse, signPrescription } from "../../../src/modules/pharmacy/pharmacy";
import { assignBranch, assignRole, createMembership } from "../../../src/modules/org/identity";
import { callToRoom, setVisitDoctor, visitDoctor } from "../../../src/modules/visits/doctor";
import { defineCases, type IsolationEnv } from "../case";
import { stepUpForTests } from "../../support/step-up";
import { asStaff } from "../as-staff";

process.env.DEPLOY_ENV = "local";

const staffOf = new Map<string, string>();
// A staff member of the tenant's case branch in a role (one per tenant and role).
type CaseRole = "doctor" | "bc" | "owner" | "pharmacist";
async function member(env: IsolationEnv, tenantId: string, branchId: string, role: CaseRole): Promise<string> {
  const k = `${tenantId}:${role}`;
  const known = staffOf.get(k);
  if (known) return known;
  const acc = (await env.owner.query(`insert into auth_user (name, email, two_factor_enabled) values ('Staf', $1, $2) returning id`, [`${role}.pmr52.${tenantId}@klinik-sintetis.test`, role === "doctor"])).rows[0].id as string;
  const { staffId } = await createMembership(env.owner, { tenantId, accountId: acc, displayName: role === "doctor" ? "Dokter Pemeriksa" : role === "bc" ? "BC Pemeriksaan" : role === "pharmacist" ? "Apoteker Pemeriksaan" : "Pemilik Klinik" });
  const c = await env.owner.connect();
  try {
    const rid = await assignRole(c, { tenantId, staffId, role });
    if (role !== "owner") await assignBranch(c, { tenantId, staffRoleId: rid, branchId });
  } finally {
    c.release();
  }
  staffOf.set(k, acc);
  return acc;
}
const as = asStaff(member);
const asDoctor = <T>(env: IsolationEnv, fn: (db: never) => Promise<T>) => as(env, env.actor.tenantId, env.actor.branchId, "doctor", fn);

let runs = 0;
const latest = new Map<string, { name: string; visit: string; exam: string; plan: string; fact: string; version: string; mark: string; item: string; signed: string; assessment: string; rx: string; rxLine: string; signa: string }>();
const versions = new Map<string, string>();
// A fresh secret patient in B: a visit, a sent intake with one fact, an examination with a mark, and a plan with
// an item by B's staff (a product version published once per tenant by its owner).
async function victim(env: IsolationEnv) {
  const t = env.victim.tenantId;
  const b = env.victim.branchId;
  const bc = (fn: (db: never) => Promise<unknown>) => as(env, t, b, "bc", fn);
  const doc = <T>(fn: (db: never) => Promise<T>) => as(env, t, b, "doctor", fn);
  const by = (await env.owner.query(`select s.id from staff s join memberships m on m.id = s.membership_id where m.account_id = $1 and s.tenant_id = $2`, [await member(env, t, b, "bc"), t])).rows[0].id as string;
  const name = `Pasien Rahasia Pemeriksaan ${t.slice(0, 8)} ${++runs}`;
  const patient = (await env.owner.query(
    `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, no_identity_reason, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
     values ($1, 'RM-' || (1000000000000 + floor(random() * 8999999999999))::bigint::text, $2, '1990-01-01', 'female', 'newborn_via_guardian', 'Fixture', 'islam', 'Karyawan', 's1', 'kawin', $3, $4, 'fo_cashier') returning id`,
    [t, name, b, by],
  )).rows[0].id as string;
  const visit = (await env.owner.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`, [t, b, patient, by])).rows[0].id as string;
  const { intakeId } = (await bc((db) => openIntake(db, crypto.randomUUID(), visit))) as { intakeId: string };
  await bc((db) => saveIntake(db, crypto.randomUUID(), intakeId, { complaint: "Keluhan rahasia", facts: [{ kind: "note", value: "Fakta rahasia" }] }));
  await bc((db) => sendIntake(db, crypto.randomUUID(), intakeId));
  const fact = (await env.owner.query(`select id from intake_facts where intake_id = $1`, [intakeId])).rows[0].id as string;
  const { examId: exam } = await doc((db) => openExam(db, crypto.randomUUID(), visit));
  const { planId: plan } = await doc((db) => createPlan(db, crypto.randomUUID(), exam, "Program Rahasia", "Kondisi rahasia"));
  let version = versions.get(t);
  if (!version) {
    const p = await as(env, t, b, "owner", (db) => publish(db, { kind: "product", code: `PMR-${t.slice(0, 6).toUpperCase()}` },
      { name: "Produk Rahasia", tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 100_000 }, "Produk uji isolasi"));
    version = p.versionId;
    // A prescribed product needs an active stock item (prescription_item_add), registered by the branch pharmacist.
    await as(env, t, b, "pharmacist", (db) => saveItem(db, crypto.randomUUID(), null, { catalogItemId: p.itemId, unit: "btl", storage: "ruang", highValue: false, active: true }));
    versions.set(t, version);
  }
  const { markId: mark } = await doc((db) => setMark(db, crypto.randomUUID(), exam, { template: "body", layer: "keluhan", x: 5, y: 5, label: "Titik rahasia" }));
  const { itemId: item } = await doc((db) => addPlanItem(db, crypto.randomUUID(), exam, plan, { stage: 1, catalog_version_id: version!, qty: 1 }));
  // Resep (HYG-AUDIT-8): B's examining doctor drafts a prescription with one line on B's visit.
  const signa = `Signa rahasia ${t.slice(0, 8)} ${runs}`;
  const { prescriptionId: rx } = await doc((db) => createPrescription(db, crypto.randomUUID(), visit));
  const { itemId: rxLine } = await doc((db) => addPrescriptionItem(db, crypto.randomUUID(), rx, { catalogVersionId: version!, quantity: "1", externalUse: false, signa }));
  // A second patient (one open visit per patient) whose examination B's doctor signed: the record the correction targets.
  const patient2 = (await env.owner.query(
    `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, no_identity_reason, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
     values ($1, 'RM-' || (1000000000000 + floor(random() * 8999999999999))::bigint::text, $2, '1990-01-01', 'female', 'newborn_via_guardian', 'Fixture', 'islam', 'Karyawan', 's1', 'kawin', $3, $4, 'fo_cashier') returning id`,
    [t, `${name} Rekam`, b, by],
  )).rows[0].id as string;
  const visit2 = (await env.owner.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`, [t, b, patient2, by])).rows[0].id as string;
  const { intakeId: intake2 } = (await bc((db) => openIntake(db, crypto.randomUUID(), visit2))) as { intakeId: string };
  await bc((db) => saveIntake(db, crypto.randomUUID(), intake2, { complaint: "Keluhan rahasia kedua" }));
  await bc((db) => sendIntake(db, crypto.randomUUID(), intake2));
  const { examId: signed } = await doc((db) => openExam(db, crypto.randomUUID(), visit2));
  const assessment = `Asesmen rahasia ${t.slice(0, 8)} ${runs}`;
  await doc((db) => saveExam(db, crypto.randomUUID(), signed, { assessment }));
  await doc((db) => signRecord(db, crypto.randomUUID(), signed, stepUpForTests()));
  for (const s of [name, patient, visit, intakeId, exam, plan, mark, item, patient2, visit2, intake2, signed, assessment, rx, rxLine, signa]) env.victimSecret(s);
  const r = { name, visit, exam, plan, fact, version, mark, item, signed, assessment, rx, rxLine, signa };
  latest.set(t, r);
  return r;
}
// HYG-AUDIT-22 Kirim ke Kasir: a fresh B visit with no BC intake, whose examination B's doctor signed with one plan item (the doctor
// path of selection_confirm, 0156); a confirmation consumes it.
async function kasirVisit(env: IsolationEnv): Promise<{ visit: string; item: string }> {
  const t = env.victim.tenantId;
  const b = env.victim.branchId;
  const doc = <T>(fn: (db: never) => Promise<T>) => as(env, t, b, "doctor", fn);
  const by = (await env.owner.query(`select s.id from staff s join memberships m on m.id = s.membership_id where m.account_id = $1 and s.tenant_id = $2`, [await member(env, t, b, "doctor"), t])).rows[0].id as string;
  const patient = (await env.owner.query(
    `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, no_identity_reason, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
     values ($1, 'RM-' || (1000000000000 + floor(random() * 8999999999999))::bigint::text, 'Pasien Rahasia Kasir', '1990-01-01', 'female', 'newborn_via_guardian', 'Fixture', 'islam', 'Karyawan', 's1', 'kawin', $2, $3, 'fo_cashier') returning id`,
    [t, b, by])).rows[0].id as string;
  const visit = (await env.owner.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`, [t, b, patient, by])).rows[0].id as string;
  const { examId } = await doc((db) => openExam(db, crypto.randomUUID(), visit));
  const { planId } = await doc((db) => createPlan(db, crypto.randomUUID(), examId, "Program Kasir", "Kondisi rahasia"));
  const { itemId: item } = await doc((db) => addPlanItem(db, crypto.randomUUID(), examId, planId, { stage: 1, catalog_version_id: versions.get(t)!, qty: 1 }));
  await doc((db) => signRecord(db, crypto.randomUUID(), examId, stepUpForTests()));
  for (const x of [patient, visit, examId, planId, item]) env.victimSecret(x);
  return { visit, item };
}
// 0673: a B patient booked for nobody, whom the desk gave to B's doctor, with today's number and a consultation room of B.
async function doctorVisit(env: IsolationEnv) {
  const t = env.victim.tenantId, b = env.victim.branchId;
  const doc = (await env.owner.query(`select s.id from staff s join memberships m on m.id = s.membership_id where m.account_id = $1 and s.tenant_id = $2`, [await member(env, t, b, "doctor"), t])).rows[0].id as string;
  const name = `Pasien Rahasia Dokter ${t.slice(0, 8)} ${++runs}`;
  const patient = (await env.owner.query(
    `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, no_identity_reason, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
     values ($1, 'RM-' || (1000000000000 + floor(random() * 8999999999999))::bigint::text, $2, '1990-01-01', 'female', 'newborn_via_guardian', 'Fixture', 'islam', 'Karyawan', 's1', 'kawin', $3, $4, 'fo_cashier') returning id`, [t, name, b, doc])).rows[0].id as string;
  const visit = (await env.owner.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`, [t, b, patient, doc])).rows[0].id as string;
  await env.owner.query(`insert into visit_doctors (tenant_id, branch_id, visit_id, doctor_id, how, set_by, set_as) values ($1, $2, $3, $4, 'desk', $4, 'fo_cashier')`, [t, b, visit, doc]);
  await env.owner.query(`insert into queue_tickets (tenant_id, branch_id, queue_date, seq, prefix, visit_id) values ($1, $2, stock_local_date($1, $2, now()), $3, 'P', $4)`, [t, b, 5000 + runs, visit]);
  await as(env, t, b, "owner", (db) => upsertRoom(db, b, { name: `Periksa ${runs}`, kind: "consultation" }));
  const room = (await env.owner.query(`select id from rooms where tenant_id = $1 and branch_id = $2 and name = $3`, [t, b, `Periksa ${runs}`])).rows[0].id as string;
  for (const x of [name, patient, visit, room]) env.victimSecret(x);
  latestDoctor.set(t, name);
  return { visit, doc, room };
}
const latestDoctor = new Map<string, string>();
const outcome = (p: Promise<unknown>) => p.then(() => "done", (e) => (e instanceof CommandError ? e.code : Promise.reject(e)));
const notFound = (e: unknown) => (e instanceof CommandError && (e.code === "ERR_NOT_FOUND" || e.code === "ERR_FORBIDDEN") ? { status: 404, body: null } : Promise.reject(e));
const marker = (env: IsolationEnv) => latest.get(env.victim.tenantId)?.name ?? "";
const ok = (x: unknown) => ({ status: 200, body: JSON.parse(JSON.stringify(x)) });

export default defineCases(
  {
    kind: "route",
    id: "/pemeriksaan",
    expect: "not-found",
    marker,
    async run(env) {
      // The page's second list (0198): B's draft on a visit now closed, on the branch the caller asks for.
      const v = await victim(env);
      await env.owner.query(`update visits set closed_at = clock_timestamp(), closed_by = checked_in_by where id = $1`, [v.visit]);
      const unsigned = await asDoctor(env, (db) => unsignedExams(db as never, env.victim.branchId).then(ok, notFound));
      const queue = await asDoctor(env, (db) => examQueue(db as never, env.victim.branchId).then(ok, notFound));
      if (unsigned.status === 404 && queue.status === 404) return { status: 404, body: null };
      return { status: 200, body: { unsigned: unsigned.body, queue: queue.body } };
    },
  },
  {
    kind: "route",
    id: "/pemeriksaan/[visitId]",
    expect: "not-found",
    marker,
    async run(env) {
      const v = await victim(env);
      // The page also reads a signed examination's record (record_get) and the visit's Resep (the sheet's prescriptions lookup,
      // then prescription_get): every read is refused or empty as A, or the case fails.
      const sheet = await asDoctor(env, (db) => examSheet(db as never, v.visit).then(ok, notFound));
      const purpose = await asDoctor(env, (db) => visitCameFor(db, v.visit).then(ok, notFound));
      if (purpose.status !== sheet.status) throw new Error("visit purpose and examination access disagree");
      const record = await asDoctor(env, (db) => getRecord(db as never, v.signed).then(ok, notFound));
      const rx = await asDoctor(env, (db) => getPrescription(db as never, v.rx).then(ok, notFound));
      const rxIds = await asDoctor(env, (db) => (db as never as { query: (q: string, p: unknown[]) => Promise<{ rows: { id: string }[] }> })
        .query(`select id from prescriptions where visit_id = $1`, [v.visit]).then((x) => x.rows.map((r) => r.id)));
      if (sheet.status === 404 && record.status === 404 && rx.status === 404 && rxIds.length === 0) return { status: 404, body: null };
      return { status: 200, body: { sheet: sheet.body, purpose: purpose.body, record: record.body, rx: rx.body, rxIds } };
    },
  },
  {
    kind: "action",
    id: "app/(app)/pemeriksaan/actions",
    // The plan title reaches the body only through a successful projection or sheet read (positive control).
    marker: (env) => latest.get(env.victim.tenantId)?.name ?? "",
    async run(env) {
      const v = await victim(env);
      const kv = await kasirVisit(env);
      const k = () => crypto.randomUUID();
      const stored = async () => (await env.owner.query(`select to_jsonb(updated_at) #>> '{}' as at from examinations where id = $1`, [v.exam])).rows[0].at as string;
      const attempts = {
        // HYG-AUDIT-22 Kirim ke Kasir (sendToKasirAction): the examining doctor confirms the selection of B's signed visit
        sendToKasir: await outcome(asDoctor(env, (db) => confirmSelection(db as never, k(), kv.visit, { items: [{ planItemId: kv.item }] }))),
        open: await outcome(asDoctor(env, (db) => openExam(db as never, k(), v.visit))),
        save: await outcome(asDoctor(env, (db) => saveExam(db as never, k(), v.exam, { assessment: "Uji isolasi" }))),
        saveShown: await stored().then((at) => outcome(asDoctor(env, (db) => saveExam(db as never, k(), v.exam, { assessment: "Uji isolasi" }, at)))), // 0662: with B's true version, as saveAction
        verify: await outcome(asDoctor(env, (db) => verifyFact(db as never, k(), v.exam, v.fact, "confirmed"))),
        mark: await outcome(asDoctor(env, (db) => setMark(db as never, k(), v.exam, { template: "face_front", layer: "keluhan", x: 1, y: 1, label: "Uji" }))),
        unmark: await outcome(asDoctor(env, (db) => removeMark(db as never, k(), v.exam, v.mark))),
        plan: await outcome(asDoctor(env, (db) => createPlan(db as never, k(), v.exam, "Program Uji", "Kondisi uji"))),
        timing: await outcome(asDoctor(env, (db) => setPlanDetails(db, k(), v.exam, v.plan, { stage_weeks: { 1: 2 }, session_days: {} }))),
        item: await outcome(asDoctor(env, (db) => addPlanItem(db as never, k(), v.exam, v.plan, { stage: 2, catalog_version_id: v.version, qty: 1 }))),
        unitem: await outcome(asDoctor(env, (db) => removePlanItem(db as never, k(), v.exam, v.item))),
        close: await outcome(asDoctor(env, (db) => closePlan(db as never, k(), v.exam, v.plan, "stopped"))),
        correct: await outcome(asDoctor(env, (db) => correctRecord(db as never, k(), v.signed, { assessment: "Koreksi uji isolasi" }, "Uji isolasi"))),
        // HYG-AUDIT-55 (addendumAction, 0169): a signed addendum on B's signed record.
        addendum: await outcome(asDoctor(env, (db) => addRecordAddendum(db as never, k(), v.signed, "Adendum uji isolasi", "Uji isolasi", stepUpForTests()))),
        // Resep (createRxAction, addRxItemAction, removeRxItemAction, signRxAction): add a line, remove the seeded one, sign.
        rxCreate: await outcome(asDoctor(env, (db) => createPrescription(db as never, k(), v.visit))),
        rxAdd: await outcome(asDoctor(env, (db) => addPrescriptionItem(db as never, k(), v.rx, { catalogVersionId: v.version, quantity: "2", externalUse: false, signa: "Uji isolasi 1x sehari" }))),
        rxUse: await outcome(asDoctor(env, (db) => setPrescriptionItemUse(db as never, k(), v.rx, v.rxLine, true))),
        rxRemove: await outcome(asDoctor(env, (db) => removePrescriptionItem(db as never, k(), v.rx, v.rxLine))),
        rxSign: await outcome(asDoctor(env, (db) => signPrescription(db as never, k(), v.rx, stepUpForTests()))),
        // Last: signing locks the draft the attempts above write to.
        sign: await outcome(asDoctor(env, (db) => signRecord(db as never, k(), v.exam, stepUpForTests()))),
      };
      const read = await asDoctor(env, (db) => examSheet(db as never, v.visit).then((x) => x.patient.name, () => null));
      const options = await asDoctor(env, (db) => planOptions(db as never, v.visit).then((x) => x.plans.map((p) => p.title), () => null));
      const record = await asDoctor(env, (db) => getRecord(db as never, v.signed).then((x) => x.current.assessment, () => null));
      return { attempts, body: { ...attempts, read, options, record } };
    },
  },
  // Paket Resep (CW-9): B's draft filled from B's package, kept as one, and the package shared.
  {
    kind: "action", id: "app/(app)/pemeriksaan/doctor-actions",
    marker: (env) => latestDoctor.get(env.victim.tenantId) ?? "",
    async run(env) {
      const v = await doctorVisit(env);
      const k = () => crypto.randomUUID();
      const attempts = {
        who: await outcome(asDoctor(env, (db) => visitDoctor(db, v.visit))),
        call: await outcome(asDoctor(env, (db) => callToRoom(db, k(), v.visit, v.room, { at: null, room: null }))),
        release: await outcome(asDoctor(env, (db) => setVisitDoctor(db, k(), v.visit, null, v.doc))),
        start: await outcome(asDoctor(env, (db) => startExam(db, k(), v.visit))),
      };
      return { attempts, body: { ...attempts, name: await asDoctor(env, (db) => examSheet(db as never, v.visit).then((x) => x.patient.name, () => null)) } };
    },
  },
  {
    kind: "action", id: "app/(app)/pemeriksaan/preset-actions",
    marker: (env) => latest.get(env.victim.tenantId)?.name ?? "",
    async run(env) {
      const v = await victim(env);
      const k = () => crypto.randomUUID();
      const { presetId } = await as(env, env.victim.tenantId, env.victim.branchId, "doctor", (db) => savePreset(db, k(), v.rx, `Paket ${v.rx}`, true));
      env.victimSecret(presetId);
      const attempts = {
        fill: await outcome(asDoctor(env, (db) => fillPrescription(db as never, k(), v.rx, { preset: presetId }))),
        save: await outcome(asDoctor(env, (db) => savePreset(db as never, k(), v.rx, `Uji ${v.rx}`, false))),
        share: await outcome(asDoctor(env, (db) => changePreset(db as never, k(), presetId, "unshare"))),
      };
      const read = await asDoctor(env, (db) => rxPresets(db as never, v.visit).then((x) => x.presets.map((q) => q.name), () => null));
      return { attempts, body: { ...attempts, read, name: await asDoctor(env, (db) => examSheet(db as never, v.visit).then((x) => x.patient.name, () => null)) } };
    },
  },
  // Row 22 (0662): earlier-actions read-only readers (exam_earlier and exam_sheet).
  {
    kind: "action", id: "app/(app)/pemeriksaan/earlier-actions",
    marker: (env) => latest.get(env.victim.tenantId)?.name ?? "",
    async run(env) {
      const v = await victim(env);
      const attempts = {
        first: await outcome(asDoctor(env, (db) => examEarlier(db as never, v.visit))),
        older: await outcome(asDoctor(env, (db) => examEarlier(db as never, v.visit, v.visit))),
        visit: await outcome(asDoctor(env, (db) => examSheet(db as never, v.visit))),
      };
      return { attempts, body: { ...attempts, name: await asDoctor(env, (db) => examSheet(db as never, v.visit).then((x) => x.patient.name, () => null)) } };
    },
  },
);
