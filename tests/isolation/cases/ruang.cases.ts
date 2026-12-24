// Ruang Tindakan (UX-9, PR-14, T-064): the room list (treatment_room_list), one visit (treatment_get) and the
// actions (start, timer, finish, Bahan Tambahan). Each run seeds in B a fresh patient with a visit, a signed
// examination and a plan with one item by B's doctor, and a started execution of a second item; then runs as a
// nurse of the caller's own branch: B's visit is absent from the list and not found; every write on B's visit or
// execution is refused. As B's staff (positive control) everything succeeds. HYG-AUDIT-22: each run also seeds an open
// room request by B's nurse on the first item, which A's nurse cannot cancel (Batalkan Permintaan Bahan). Synthetic data (MIG-2).
import { CommandError } from "../../../src/lib/command";
import { publish } from "../../../src/modules/catalog/catalog";
import { captureConsent, consentText } from "../../../src/modules/clinical/consent/consent";
import { addPlanItem, createPlan, openExam } from "../../../src/modules/clinical/exam/exam";
import { signRecord } from "../../../src/modules/clinical/records/records";
import { createDepot } from "../../../src/modules/inventory/depots/depots";
import { saveItem } from "../../../src/modules/inventory/stock";
import { cancelRequest, requestMaterials } from "../../../src/modules/inventory/materials/materials";
import { correctPerformer, performerTasks } from "../../../src/modules/commission/commission";
import { assignBranch, assignRole, createMembership } from "../../../src/modules/org/identity";
import { competenceOverview, delegationOverview, recordCompetence, recordDelegation, recordDeviceLine, revokeDelegation, roomNotes, setDelegationHold, setPracticePlaces } from "../../../src/modules/safety/delegation";
import { read as readOne } from "../../../src/modules/safety/safety";
import { askControl, closeControl, controlRequests, keepNote, notesDue, patientTreatments, setVisitRoom, signNote, visitRecord } from "../../../src/modules/treatment/record";
import { marksFromSession, pointSessions, savePoints, treatmentPoints } from "../../../src/modules/treatment/points";
import { correctRecordPerformer, performerChoices } from "../../../src/modules/treatment/performer";
import { finishTreatment, getTreatment, pauseTreatment, roomList, startTreatment, treatmentWaits } from "../../../src/modules/treatment/treatment";
import { defineCases, type IsolationEnv } from "../case";
import { billAndPay } from "../../support/bill";
import { stepUpForTests } from "../../support/step-up";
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
  const acc = (await env.owner.query(`insert into auth_user (name, email, two_factor_enabled) values ('Staf', $1, true) returning id`, [`${role}.rng64.${tenantId}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(env.owner, { tenantId, accountId: acc, displayName: `Staf Ruang ${role}` });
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
const asMine = <T>(env: IsolationEnv, fn: (db: never) => Promise<T>) => as(env, env.actor.tenantId, env.actor.branchId, "nurse", fn);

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

let runs = 0;
const setup = new Map<string, { version: string; depot: string; stock: string }>();
const latest = new Map<string, { name: string; visit: string; item: string; item2: string; execution: string; request: string }>();
async function victim(env: IsolationEnv) {
  const t = env.victim.tenantId;
  const b = env.victim.branchId;
  const doc = <T>(fn: (db: never) => Promise<T>) => as(env, t, b, "doctor", fn);
  await member(env, t, b, "doctor");
  const docStaff = staffOf.get(`${t}:doctor`)!;
  let s = setup.get(t);
  if (!s) {
    await member(env, t, b, "owner");
    const ownStaff = staffOf.get(`${t}:owner`)!;
    await member(env, t, b, "facility_head");
    await credential(env, t, b, docStaff, ownStaff, staffOf.get(`${t}:facility_head`)!);
    const version = (await as(env, t, b, "owner", (db) => publish(db, { kind: "product", code: `RG-${t.slice(0, 6).toUpperCase()}` },
      { name: "Produk Rahasia Ruang", tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 100_000 }, "Produk uji isolasi"))).versionId;
    const mat = (await as(env, t, b, "owner", (db) => publish(db, { kind: "material", code: `RGM-${t.slice(0, 6).toUpperCase()}` },
      { name: "Bahan Rahasia Ruang", tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 1_000 } as never, "Bahan uji isolasi"))).itemId;
    const stock = (await as(env, t, b, "pharmacist", (db) => saveItem(db, crypto.randomUUID(), null, { catalogItemId: mat, unit: "ml", storage: "ruang", highValue: false, active: true }))).itemId;
    const depot = (await as(env, t, b, "pharmacist", (db) => createDepot(db, crypto.randomUUID(), { branchId: null, name: "Depot Ruang Rahasia", kind: "ruang" }))).depotId;
    s = { version, depot, stock };
    setup.set(t, s);
  }
  const name = `Pasien Rahasia Ruang ${t.slice(0, 8)} ${++runs}`;
  const id = crypto.randomUUID().replace(/-/g, "");
  const patient = (await env.owner.query(
    `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, identity_enc, identity_bidx, religion, occupation, education, marital_status,
                           registered_branch_id, created_by, created_as)
     values ($1, 'RM-' || (1000000000000 + floor(random() * 8999999999999))::bigint::text, $2, '1990-01-01', 'female', 'nik', $5, $6, 'islam', 'Karyawan', 's1', 'kawin', $3, $4, 'fo_cashier') returning id`,
    [t, name, b, docStaff, `v1.1.${id}.${id}.${id}`, (id + id).slice(0, 43)])).rows[0].id as string;
  const visit = (await env.owner.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`, [t, b, patient, docStaff])).rows[0].id as string;
  const { examId } = await doc((db) => openExam(db, crypto.randomUUID(), visit));
  const { planId } = await doc((db) => createPlan(db, crypto.randomUUID(), examId, "Program Rahasia", "Kondisi rahasia"));
  const { itemId: item } = await doc((db) => addPlanItem(db, crypto.randomUUID(), examId, planId, { stage: 1, catalog_version_id: s!.version, qty: 1 }));
  const { itemId: item2 } = await doc((db) => addPlanItem(db, crypto.randomUUID(), examId, planId, { stage: 1, catalog_version_id: s!.version, qty: 2 }));
  await doc((db) => signRecord(db, crypto.randomUUID(), examId, stepUpForTests()));
  const text = await doc((db) => consentText(db, visit, planId));
  await doc((db) => captureConsent(db, crypto.randomUUID(), { visitId: visit, planId, signer: "patient", expectedHash: text.content_hash, signature: png() }));
  await billAndPay(env.owner, (fn) => as(env, t, b, "fo_cashier", fn as never), visit, [item, item2]);
  const { executionId: execution } = await doc((db) => startTreatment(db, crypto.randomUUID(), visit, { planItemId: item2, performerId: docStaff, identityConfirmed: true }));
  // on the first item, not the running item2: an open request would rightly block item2's finish (P1-1)
  const { requestId: request } = await as(env, t, b, "nurse", (db) => requestMaterials(db, crypto.randomUUID(), { visitId: visit, roomDepotId: s!.depot, planItemId: item, lines: [{ itemId: s!.stock, quantity: "1" }] }));
  for (const x of [name, patient, visit, item, item2, execution, request]) env.victimSecret(x);
  const r = { name, visit, item, item2, execution, request };
  latest.set(t, r);
  return r;
}
const outcome = (p: Promise<unknown>) => p.then(() => "done", (e) => (e instanceof CommandError ? e.code : Promise.reject(e)));
const notFound = (e: unknown) => (e instanceof CommandError && (e.code === "ERR_NOT_FOUND" || e.code === "ERR_FORBIDDEN") ? { status: 404, body: null } : Promise.reject(e));
const marker = (env: IsolationEnv) => latest.get(env.victim.tenantId)?.name ?? "";
const ok = (x: unknown) => ({ status: 200, body: JSON.parse(JSON.stringify(x)) });

// 0231: a written delegation of B's doctor to B's nurse, a device of B and a competence letter of B's doctor. `secret`: the paper all three carry.
const papers = new Map<string, { delegation: string; device: string; nurse: string; doctor: string; secret: string }>();
const day = (n: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date(Date.now() + n * 86_400_000));
async function paper(env: IsolationEnv) {
  const t = env.victim.tenantId;
  const b = env.victim.branchId;
  if (!setup.has(t)) await victim(env);
  await member(env, t, b, "nurse");
  const [doctor, nurse] = [staffOf.get(`${t}:doctor`)!, staffOf.get(`${t}:nurse`)!];
  const secret = `Surat Rahasia ${t.slice(0, 8)} ${++runs}`;
  const { delegationId: delegation } = await as(env, t, b, "doctor", (db) => recordDelegation(db, crypto.randomUUID(), b, { staffId: nurse, category: "peeling_chemical", validFrom: day(0), validUntil: day(90), paperRef: secret }));
  await as(env, t, b, "owner", (db) => recordCompetence(db, crypto.randomUUID(), doctor, { number: secret, issuer: "Kolegium", expiresOn: day(300) }));
  const device = (await env.owner.query(`insert into branch_devices (tenant_id, branch_id, device_type, label) values ($1, $2, 'laser', $3) returning id`, [t, b, secret])).rows[0].id as string;
  for (const x of [secret, delegation, device]) env.victimSecret(x);
  const r = { delegation, device, nurse, doctor, secret };
  papers.set(t, r);
  return r;
}
const paperMarker = (env: IsolationEnv) => papers.get(env.victim.tenantId)?.secret ?? "";
const mineAs = <T>(env: IsolationEnv, role: CaseRole, fn: (db: never) => Promise<T>) => as(env, env.actor.tenantId, env.actor.branchId, role, fn);

async function finished(env: IsolationEnv) {
  const v = await victim(env);
  const doc = <T>(fn: (db: never) => Promise<T>) => as(env, env.victim.tenantId, env.victim.branchId, "doctor", fn);
  await doc((db) => finishTreatment(db, crypto.randomUUID(), v.execution, { outcome: "completed" }));
  await doc((db) => keepNote(db, crypto.randomUUID(), v.execution, `Catatan ${v.name}`));
  const { requestId: control } = await doc((db) => askControl(db, crypto.randomUUID(), v.execution, day(7)));
  env.victimSecret(control);
  const patient = (await env.owner.query(`select patient_id from visits where id = $1`, [v.visit])).rows[0].patient_id as string;
  const seen = (await doc((db) => visitRecord(db, v.visit))).items.find((x) => x.execution_id === v.execution)!.notes[0].written_at; // 0242: the draft this screen shows
  return { ...v, control, patient, seen };
}

export default defineCases(
  {
    kind: "route",
    id: "/ruang",
    expect: "filtered",
    marker,
    async run(env) {
      await victim(env);
      // Ruang Saya reads both: today's visits and who can start (0198).
      return asMine(env, async (db) => ok({ list: await roomList(db as never), waits: [...(await treatmentWaits(db as never))], due: await notesDue(db as never) }));
    },
  },
  {
    kind: "route",
    id: "/ruang/[visitId]",
    expect: "not-found",
    marker,
    async run(env) {
      const v = await victim(env);
      return asMine(env, (db) => getTreatment(db as never, v.visit).then(ok, notFound));
    },
  },
  {
    kind: "action",
    id: "app/(app)/ruang/actions",
    marker,
    async run(env) {
      const v = await victim(env);
      const s = setup.get(env.victim.tenantId)!;
      const me = env.actor.tenantId === env.victim.tenantId ? staffOf.get(`${env.victim.tenantId}:doctor`)! : (await member(env, env.actor.tenantId, env.actor.branchId, "nurse"), staffOf.get(`${env.actor.tenantId}:nurse`)!);
      const k = () => crypto.randomUUID();
      const attempts = {
        start: await outcome(as(env, env.actor.tenantId, env.actor.branchId, env.actor.tenantId === env.victim.tenantId ? "doctor" : "nurse",
          (db) => startTreatment(db as never, k(), v.visit, { planItemId: v.item, performerId: me, identityConfirmed: true }))),
        timer: await outcome(asMine(env, (db) => pauseTreatment(db as never, k(), v.execution))),
        // on the other item: an open request of the running item would rightly block its finish (P1-1)
        extra: await outcome(asMine(env, (db) => requestMaterials(db as never, k(), { visitId: v.visit, roomDepotId: s.depot, planItemId: v.item, lines: [{ itemId: s.stock, quantity: "1" }] }))),
        finish: await outcome(asMine(env, (db) => finishTreatment(db as never, k(), v.execution, { outcome: "medical_stop", reason: "Coba lintas" }))),
        cancelMaterial: await outcome(asMine(env, (db) => cancelRequest(db as never, k(), v.request))),
      };
      const read = await asMine(env, (db) => getTreatment(db as never, v.visit).then((x) => x.patient.name, () => null));
      return { attempts, body: { ...attempts, read } };
    },
  },
  {
    kind: "route", id: "/pelimpahan", expect: "filtered", marker: paperMarker,
    async run(env) { await paper(env); return mineAs(env, "facility_head", (db) => delegationOverview(db as never).then(ok)); },
  },
  {
    kind: "route", id: "/pelimpahan/penetapan", expect: "filtered", marker: paperMarker,
    async run(env) { await paper(env); return mineAs(env, "facility_head", (db) => delegationOverview(db as never).then(ok)); },
  },
  {
    kind: "route", id: "/staf/kompetensi", expect: "filtered", marker: paperMarker,
    async run(env) { await paper(env); return mineAs(env, "owner", (db) => competenceOverview(db as never).then(ok)); },
  },
  {
    kind: "action", id: "app/(app)/pelimpahan/actions", marker: paperMarker,
    async run(env) {
      const p = await paper(env);
      const k = () => crypto.randomUUID();
      const b = env.victim.branchId;
      // confirmAction needs a supervised treatment: its refusal at another clinic is in tests/treatment/delegation.test.ts.
      const attempts = {
        record: await outcome(mineAs(env, "facility_head", (db) => recordDelegation(db as never, k(), b, { staffId: p.nurse, category: "microneedling", validFrom: day(0), validUntil: day(30), paperRef: "Coba lintas", doctorId: p.doctor }))),
        revoke: await outcome(mineAs(env, "facility_head", (db) => revokeDelegation(db as never, k(), p.delegation, "Coba lintas"))),
        hold: await outcome(mineAs(env, "facility_head", (db) => setDelegationHold(db as never, k(), b, null, "Coba lintas"))),
      };
      const read = await mineAs(env, "facility_head", (db) => delegationOverview(db as never).then((x) => x.delegations.map((d) => d.paper_ref)));
      return { attempts, body: { ...attempts, read } };
    },
  },
  {
    kind: "action", id: "app/(app)/staf/kompetensi/actions", marker: paperMarker,
    async run(env) {
      const p = await paper(env);
      const k = () => crypto.randomUUID();
      const read = await mineAs(env, "owner", (db) => competenceOverview(db as never).then((x) => x.doctors.map((d) => d.letter?.number ?? null)));
      const attempts = {
        letter: await outcome(mineAs(env, "owner", (db) => recordCompetence(db as never, k(), p.doctor, { number: "Coba lintas", issuer: "Coba", expiresOn: day(30) }))),
        places: await outcome(mineAs(env, "owner", (db) => setPracticePlaces(db as never, k(), p.doctor, 1))),
      };
      return { attempts, body: { ...attempts, read } };
    },
  },
  {
    kind: "action", id: "app/(app)/ruang/device-actions", marker: paperMarker,
    async run(env) {
      const p = await paper(env);
      const v = await victim(env);
      const attempts = { line: await outcome(asMine(env, (db) => recordDeviceLine(db as never, crypto.randomUUID(), v.execution, { deviceId: p.device, area: "Coba", settings: "Coba lintas" }))) };
      const read = await asMine(env, (db) => roomNotes(db as never, v.visit).then((x) => x.devices.map((d) => d.label), () => null));
      return { attempts, body: { ...attempts, read } };
    },
  },
  // GAPS N04 (0238): a finished treatment of B with a note and a request for a control visit; the note, the room and the request cannot be written from A.
  {
    kind: "route", id: "/ruang/[visitId]/perawatan", expect: "not-found", marker,
    async run(env) { const f = await finished(env); return asMine(env, (db) => visitRecord(db as never, f.visit).then(ok, notFound)); },
  },
  {
    kind: "route", id: "/jadwal/kontrol", expect: "not-found", marker,
    async run(env) { await finished(env); return mineAs(env, "fo_cashier", (db) => controlRequests(db as never, env.victim.branchId).then(ok, notFound)); },
  },
  {
    kind: "action", id: "app/(app)/ruang/record-actions", marker,
    async run(env) {
      const f = await finished(env);
      const k = () => crypto.randomUUID();
      const own = <T>(fn: (db: never) => Promise<T>) => mineAs(env, "doctor", fn); // B's doctor gave the care
      const keep = await outcome(own((db) => keepNote(db as never, k(), f.execution, "Coba lintas", f.seen)));
      const seen = await own((db) => visitRecord(db as never, f.visit)).then((x) => x.items.find((i) => i.execution_id === f.execution)?.notes[0]?.written_at, () => f.seen);
      const attempts = {
        keep,
        control: await outcome(own((db) => closeControl(db as never, k(), f.control, "dropped"))),
        ask: await outcome(own((db) => askControl(db as never, k(), f.execution, day(20)))),
        sign: await outcome(own((db) => signNote(db as never, k(), f.execution, "Coba lintas", stepUpForTests(), undefined, seen))),
        room: await outcome(own((db) => setVisitRoom(db as never, k(), f.visit, null, null))),
      };
      const read = await own((db) => patientTreatments(db as never, f.patient).then((x) => x.flatMap((r) => r.notes.map((n) => n.body)), () => null));
      return { attempts, body: { ...attempts, read, name: await own((db) => visitRecord(db as never, f.visit).then((x) => x.patient, () => null)) } };
    },
  },
  // P10 (0255): the performer of B's treatment, corrected in the record by B's doctor, and the request to move the commission; no patient on that page, so
  // the treatment's own id is the marker.
  {
    kind: "route", id: "/komisi/pelaksana", expect: "filtered", marker: (env) => latest.get(env.victim.tenantId)?.execution ?? "",
    async run(env) {
      const f = await finished(env);
      await member(env, env.victim.tenantId, env.victim.branchId, "nurse");
      await as(env, env.victim.tenantId, env.victim.branchId, "doctor", (db) => correctRecordPerformer(db, crypto.randomUUID(), f.execution, staffOf.get(`${env.victim.tenantId}:nurse`)!, "Salah pilih nama", stepUpForTests()));
      return mineAs(env, "manager", (db) => performerTasks(db as never).then(ok));
    },
  },
  {
    kind: "action", id: "app/(app)/ruang/performer-actions", marker,
    async run(env) {
      const f = await finished(env);
      await member(env, env.victim.tenantId, env.victim.branchId, "nurse");
      const nurse = staffOf.get(`${env.victim.tenantId}:nurse`)!;
      const k = () => crypto.randomUUID();
      const attempts = {
        record: await outcome(mineAs(env, "doctor", (db) => correctRecordPerformer(db as never, k(), f.execution, nurse, "Coba lintas", stepUpForTests()))),
        commission: await outcome(mineAs(env, "manager", (db) => correctPerformer(db as never, k(), f.execution, nurse, "Coba lintas"))),
      };
      const read = await mineAs(env, "doctor", (db) => performerChoices(db as never, f.visit).then((x) => x.people.length, () => null));
      return { attempts, body: { ...attempts, read, name: await mineAs(env, "doctor", (db) => visitRecord(db as never, f.visit).then((x) => x.patient, () => null)) } };
    },
  },
  {
    kind: "action", id: "app/(app)/jadwal/kontrol/actions", marker,
    async run(env) {
      const f = await finished(env);
      const read = await mineAs(env, "fo_cashier", (db) => controlRequests(db as never, env.victim.branchId).then((x) => x.requests.map((r) => r.patient_name), () => null));
      const attempts = { close: await outcome(mineAs(env, "fo_cashier", (db) => closeControl(db as never, crypto.randomUUID(), f.control, "booked"))) };
      return { attempts, body: { ...attempts, read } };
    },
  },
  // Points and doses really given: read and saved by B's performer, not by anyone of A.
  {
    kind: "action", id: "app/(app)/ruang/points-actions", marker,
    async run(env) {
      const f = await finished(env);
      const own = <T>(fn: (db: never) => Promise<T>) => mineAs(env, "doctor", fn);
      const read = await own((db) => treatmentPoints(db as never, f.visit)).then((x) => x.items.map((i) => i.execution_id), () => null);
      const attempts = { save: await outcome(own((db) => savePoints(db as never, crypto.randomUUID(), f.execution, [{ template: "face_front", x: 1, y: 1, label: "Coba lintas", dose_micro: 1_000_000, dose_unit: "ml" }], 0))) };
      return { attempts, body: { ...attempts, read, name: read && (await own((db) => visitRecord(db as never, f.visit)).then((x) => x.patient, () => null)) } };
    },
  },
  // Sesi lalu into an open draft: B's earlier points and B's draft, for A's doctor neither is found.
  {
    kind: "action", id: "app/(app)/pemeriksaan/session-actions", marker,
    async run(env) {
      const f = await finished(env);
      const [t, b] = [env.victim.tenantId, env.victim.branchId];
      const doc = <T>(fn: (db: never) => Promise<T>) => as(env, t, b, "doctor", fn);
      await doc((db) => savePoints(db as never, crypto.randomUUID(), f.execution, [{ template: "face_front", x: 1, y: 1, label: "Titik rahasia", dose_micro: 1_000_000, dose_unit: "ml" }], 0));
      await env.owner.query(`update visits set closed_at = clock_timestamp(), closed_by = checked_in_by where id = $1`, [f.visit]);
      const visit = (await env.owner.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`, [t, b, f.patient, staffOf.get(`${t}:doctor`)!])).rows[0].id as string;
      const { examId } = await doc((db) => openExam(db, crypto.randomUUID(), visit));
      for (const x of [visit, examId]) env.victimSecret(x);
      const own = <T>(fn: (db: never) => Promise<T>) => mineAs(env, "doctor", fn);
      const read = await own((db) => pointSessions(db as never, visit)).then((x) => x.map((r) => r.execution_id), () => null);
      const attempts = { use: await outcome(own((db) => marksFromSession(db as never, crypto.randomUUID(), examId, f.execution))) };
      return { attempts, body: { ...attempts, read, name: read && (await own((db) => visitRecord(db as never, f.visit)).then((x) => x.patient, () => null)) } };
    },
  },
  // 0280: Janji Baru reads the open requests of one patient, and the saved appointment settles the ticked ones.
  {
    kind: "action", id: "app/(app)/jadwal/baru/control-action", marker,
    async run(env) {
      const f = await finished(env);
      await member(env, env.victim.tenantId, env.victim.branchId, "fo_cashier");
      const staff = (r: string) => staffOf.get(`${env.victim.tenantId}:${r}`)!;
      const appointment = (await env.owner.query(
        `insert into appointments (tenant_id, branch_id, patient_id, catalog_version_id, performer_staff_id, starts_at, ends_at, state, channel, created_by, created_as)
         select $1, $2, $3, t.catalog_version_id, $4, now() + interval '7 days', now() + interval '7 days 30 minutes', 'booked', 'phone', $5, 'fo_cashier'
           from treatment_executions e join plan_items t on t.id = e.plan_item_id where e.id = $6 returning id`,
        [env.victim.tenantId, env.victim.branchId, f.patient, staff("doctor"), staff("fo_cashier"), f.execution])).rows[0].id as string;
      env.victimSecret(appointment);
      const read = await mineAs(env, "fo_cashier", (db) => controlRequests(db as never, env.victim.branchId).then((x) => x.requests.filter((r) => r.patient_id === f.patient).map((r) => r.patient_name), () => null));
      const attempts = {
        read: await outcome(mineAs(env, "fo_cashier", (db) => controlRequests(db as never, env.victim.branchId))),
        settle: await outcome(mineAs(env, "fo_cashier", (db) => readOne(db as never, `select control_requests_booked($1::uuid[], $2) as r`, [[f.control], appointment]))),
      };
      return { attempts, body: { ...attempts, name: read } };
    },
  },
);
