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
import { pointPatterns, removePattern, saveMarks, savePattern } from "../../../src/modules/clinical/exam/patterns";
import { signRecord } from "../../../src/modules/clinical/records/records";
import { createDepot, transferBetweenDepots } from "../../../src/modules/inventory/depots/depots";
import { closeRefill, countRoom, requestRefill, roomStock, setRoomLevel, useFromRoom } from "../../../src/modules/inventory/rooms";
import { receiveStock, saveItem } from "../../../src/modules/inventory/stock";
import { cancelRequest, requestMaterials } from "../../../src/modules/inventory/materials/materials";
import { correctPerformer, performerTasks } from "../../../src/modules/commission/commission";
import { assignBranch, assignRole, createMembership } from "../../../src/modules/org/identity";
import { competenceOverview, delegationOverview, recordCompetence, recordDelegation, recordDeviceCounts, recordDeviceLine, recordDeviceLines, revokeDelegation, roomNotes, setDelegationHold, setPracticePlaces } from "../../../src/modules/safety/delegation";
import { read as readOne } from "../../../src/modules/safety/safety";
import { askControl, closeControl, controlRequests, keepNote, lastSessions, notesDue, patientTreatments, recordObservation, followReaction, setVisitRoom, signNote, takeVisit, visitRecord } from "../../../src/modules/treatment/record";
import { marksFromSession, pointSessions, savePoints, treatmentPoints } from "../../../src/modules/treatment/points";
import { correctRecordPerformer, performerChoices } from "../../../src/modules/treatment/performer";
import { addEvaluation, patientProgress } from "../../../src/modules/clinical/progress/progress";
import { doctorBrief, givePlans, leftPlans, mainDoctor, setMainDoctor, toldPatient } from "../../../src/modules/clinical/doctors/doctors";
import { notesWaiting, runningNow, setAssistant, setTarget, setWait, signNotes } from "../../../src/modules/treatment/room-time";
import { addSpot, recordSpot, testSpots } from "../../../src/modules/treatment/test-spots";
import { roomsInUse } from "../../../src/modules/visits/walk-in/walk-in";
import { addMedia } from "../../../src/modules/clinical/media/media";
import { addResult, resultDown, resultPage, resultPicture, resultsShown, stopResult, takeResult } from "../../../src/modules/clinical/results/results";
import { currentText, grantConsent, publishConsentText } from "../../../src/modules/patients/consents/consents";
import { changeSetting } from "../../../src/modules/settings/settings";
import { jpeg } from "../../support/jpeg";
import { grantPhotoConsent } from "../../support/photo-consent";
import { advanceStage, finishTreatment, getTreatment, pauseTreatment, roomList, startTreatment, treatmentWaits } from "../../../src/modules/treatment/treatment";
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

// 0563: an agreed picture of B's patient, with the download open in both clinics so that only the clinic decides.
const results = new Map<string, string>();
async function agreed(env: IsolationEnv) {
  const [t, b, k] = [env.victim.tenantId, env.victim.branchId, () => crypto.randomUUID()];
  const f = await finished(env);
  await grantPhotoConsent(env.owner, t, f.patient);
  const shot = async (salt: number) => (await as(env, t, b, "doctor", (db) => addMedia(db, k(), { visitId: f.visit, kind: "photo", angle: "depan", fileName: "f.png", bytes: Buffer.concat([png(), Buffer.from(`${f.visit}${salt}`)]), area: "face" }))).mediaId;
  const [before, after] = [await shot(1), await shot(2)];
  const owner = <T>(fn: (db: never) => Promise<T>) => as(env, t, b, "owner", fn);
  const text = (await owner((db) => currentText(db, "publication"))) ?? (await owner((db) => publishConsentText(db, { purpose: "publication", body: "Teks publikasi iso" })));
  await as(env, t, b, "doctor", (db) => grantConsent(db, k(), { patientId: f.patient, purpose: "publication", textId: text.id, channel: "in_person" }));
  const itemId = (await env.owner.query(`select v.item_id from plan_items i join catalog_versions v on v.id = i.catalog_version_id where i.id = $1`, [f.item2])).rows[0].item_id as string;
  for (const x of [t, env.actor.tenantId]) await as(env, x, x === t ? b : env.actor.branchId, "owner", (db) => changeSetting(db, { key: "SET-53", branchId: null, value: { aktif: true } as never, reason: "Uji isolasi" })).catch(() => null);
  const input = { before, after, itemId, eyesCovered: true, places: ["social" as const], endsOn: day(30), agreed: true };
  const { resultId } = await as(env, t, b, "doctor", (db) => addResult(db, k(), f.patient, input, jpeg(800, 600)));
  const { useId } = await as(env, t, b, "doctor", (db) => takeResult(db, k(), resultId, "social", "Tempat rahasia"));
  for (const x of [before, after, resultId, useId]) env.victimSecret(x);
  results.set(t, resultId);
  return { ...f, input, resultId, useId };
}

// GF-2 (0493): the room depot of B with goods in it and an open request for a refill.
async function roomGoods(env: IsolationEnv) {
  const t = env.victim.tenantId, b = env.victim.branchId;
  const v = await victim(env);
  const s = setup.get(t)!;
  const ph = <T>(fn: (db: never) => Promise<T>) => as(env, t, b, "pharmacist", fn);
  const { batchId } = await ph((db) => receiveStock(db, crypto.randomUUID(), null, { itemId: s.stock, batchNo: `RSG-${crypto.randomUUID().slice(0, 6)}`, expiry: day(300), quantity: "5", reason: "stok_awal" }));
  const store = (await env.owner.query(`select depot_id from batch_holdings where batch_id = $1`, [batchId])).rows[0].depot_id as string;
  await ph((db) => transferBetweenDepots(db, crypto.randomUUID(), { fromDepotId: store, toDepotId: s.depot, lines: [{ batchId, quantity: "5" }] } as never));
  const open = (await as(env, t, b, "nurse", (db) => openRefillOf(db, s.depot)));
  const refill = open ?? (await as(env, t, b, "nurse", (db) => requestRefill(db, crypto.randomUUID(), s.depot, { lines: [{ itemId: s.stock, quantity: "2" }] }))).refillId;
  for (const x of [s.depot, s.stock, batchId, refill]) env.victimSecret(x);
  return { ...v, depot: s.depot, stock: s.stock, batch: batchId, refill };
}
const openRefillOf = async (db: never, depot: string) => (await roomStock(db)).rooms.find((r) => r.id === depot)?.refill?.id;
const roomRoute = (id: string) => ({
  kind: "route" as const, id, expect: "filtered" as const, marker: () => "Depot Ruang Rahasia",
  async run(env: IsolationEnv) {
    await roomGoods(env);
    return asMine(env, async (db) => ok(await roomStock(db)));
  },
});

export default defineCases(
  roomRoute("/ruang/stok"),
  roomRoute("/ruang/stok/hitung"),
  {
    kind: "action", id: "app/(app)/ruang/stok/actions", marker: () => "Depot Ruang Rahasia",
    async run(env) {
      const g = await roomGoods(env);
      const k = () => crypto.randomUUID();
      // each on B's own room, batch or request; as B itself every one of them is done
      const held = (await env.owner.query(`select batch_id, quantity from batch_holdings where depot_id = $1 and quantity > 0`, [g.depot])).rows as { batch_id: string; quantity: string }[];
      const attempts: Record<string, string> = {
        level: await outcome(mineAs(env, "pharmacist", (db) => setRoomLevel(db, k(), g.depot, g.stock, "4"))),
        count: await outcome(asMine(env, (db) => countRoom(db, k(), g.depot, { lines: held.map((h) => ({ batchId: h.batch_id, counted: h.quantity })) }))),
        use: await outcome(asMine(env, (db) => useFromRoom(db, k(), { visitId: g.visit, planItemId: null, depotId: g.depot, itemId: g.stock, quantity: "1" }))),
        close: await outcome(asMine(env, (db) => closeRefill(db, k(), g.refill, null))),
        ask: await outcome(asMine(env, (db) => requestRefill(db, k(), g.depot, { lines: [{ itemId: g.stock, quantity: "1" }] }))),
      };
      const read = await asMine(env, async (db) => (await roomStock(db)).rooms.map((r) => r.name));
      return { attempts, body: { ...attempts, read } };
    },
  },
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
      // CF-1 (0484): the last sessions stand on the same page; either one that answers shows its answer
      const last = await asMine(env, (db) => lastSessions(db as never, v.visit).then(ok, notFound));
      const page = await asMine(env, (db) => getTreatment(db as never, v.visit).then(ok, notFound));
      return last.status === page.status ? page : last.status === 404 ? { status: 500, body: "last sessions refused" } : last;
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
      // an area of B without its count, for Isi Tembakan
      const { lineId: uncounted } = await as(env, env.victim.tenantId, env.victim.branchId, "doctor", (db) => recordDeviceLine(db, crypto.randomUUID(), v.execution, { deviceId: p.device, area: "Dahi", fields: { energi: "5" } }));
      env.victimSecret(uncounted);
      const attempts = { line: await outcome(asMine(env, (db) => recordDeviceLine(db as never, crypto.randomUUID(), v.execution, { deviceId: p.device, area: "Coba", fields: { lain: "Coba lintas" } }))),
        lines: await outcome(asMine(env, (db) => recordDeviceLines(db as never, crypto.randomUUID(), v.execution, p.device, [{ area: "Coba satu", fields: { lain: "Coba lintas" } }, { area: "Coba dua", fields: { lain: "Coba lintas" } }]))),
        counts: await outcome(asMine(env, (db) => recordDeviceCounts(db as never, crypto.randomUUID(), v.execution, [{ line: uncounted, count: "10" }]))) };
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
        watch: await outcome(own((db) => recordObservation(db as never, k(), f.execution, { kind: "reading", pulse: 72 }))), // CF-3 (0492)
        call: await outcome(own((db) => followReaction(db as never, k(), f.execution, "call"))),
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
  // CF-11 (0563): the agreed picture of B's patient: the list, her page, the bytes and every step on it.
  {
    kind: "route", id: "/pasien/hasil", expect: "filtered", marker: (env) => results.get(env.victim.tenantId) ?? "",
    async run(env) { await agreed(env); return mineAs(env, "doctor", (db) => resultsShown(db as never).then(ok)); },
  },
  {
    kind: "route", id: "/pasien/[id]/hasil", expect: "not-found", marker,
    async run(env) { const r = await agreed(env); return mineAs(env, "doctor", (db) => resultPage(db as never, r.patient)).then(ok, notFound); },
  },
  {
    kind: "route", id: "/pasien/hasil/gambar/[id]#route", expect: "not-found", marker: (env) => results.get(env.victim.tenantId) ?? "",
    async run(env) { const r = await agreed(env); return mineAs(env, "doctor", (db) => resultPicture(db as never, r.resultId)).then((b) => ok({ id: r.resultId, size: b.length }), notFound); },
  },
  {
    kind: "action", id: "app/(app)/pasien/hasil/actions", marker,
    async run(env) {
      const r = await agreed(env);
      const own = <T>(fn: (db: never) => Promise<T>) => mineAs(env, "doctor", fn as never) as Promise<T>;
      const k = () => crypto.randomUUID();
      const attempts = {
        add: await outcome(own((db) => addResult(db, k(), r.patient, r.input, jpeg(800, 600)))),
        take: await outcome(own((db) => takeResult(db, k(), r.resultId, "social", "Coba lintas"))),
        down: await outcome(own((db) => resultDown(db, k(), r.useId))),
        stop: await outcome(own((db) => stopResult(db, k(), r.resultId, "Coba lintas"))),
      };
      return { attempts, body: { ...attempts, read: await own((db) => resultPage(db, r.patient)).then((x) => x.patient.name, () => null) } };
    },
  },
  // CF-10 (0542, 0543): the unsigned notes of B's doctor, the time and people of B's running treatment, and a test spot of B.
  {
    kind: "route", id: "/ruang/catatan", expect: "filtered", marker,
    async run(env) { await finished(env); return mineAs(env, "doctor", (db) => notesWaiting(db as never).then(ok)); },
  },
  {
    kind: "action", id: "app/(app)/ruang/room-time-actions", marker,
    async run(env) {
      const [t, b, k] = [env.victim.tenantId, env.victim.branchId, () => crypto.randomUUID()];
      const f = await finished(env); // a note to sign, of an earlier patient
      const v = await victim(env);
      await member(env, t, b, "nurse");
      await as(env, t, b, "doctor", (db) => advanceStage(db, k(), v.execution, "anesthesia"));
      const waiting = (await as(env, t, b, "doctor", (db) => notesWaiting(db))).find((n) => n.execution_id === f.execution)!;
      const own = <T>(fn: (db: never) => Promise<T>) => mineAs(env, "doctor", fn);
      const attempts = {
        target: await outcome(own((db) => setTarget(db as never, k(), v.execution, 30))),
        wait: await outcome(own((db) => setWait(db as never, k(), v.execution, true))),
        helper: await outcome(own((db) => setAssistant(db as never, k(), v.execution, staffOf.get(`${t}:nurse`)!))),
        sign: await own((db) => signNotes(db as never, k(), [{ execution: f.execution, seen: waiting.note!.written_at, points: waiting.points_version }], stepUpForTests())).then((r) => (r.signed.length ? "done" : r.left[0].reason === "gone" ? "not_seen" : r.left[0].reason)), // gone: not among the notes that wait for this person
      };
      return { attempts, body: { ...attempts, read: (await own((db) => runningNow(db as never))).running.map((r) => r.patient_name) } };
    },
  },
  // 0674: who has B's patient and where she is; the running treatment of the victim is held by B's doctor, who started it
  {
    kind: "action", id: "app/(app)/ruang/take-actions", marker,
    async run(env) {
      const [t, k] = [env.victim.tenantId, () => crypto.randomUUID()];
      const v = await victim(env);
      await member(env, t, env.victim.branchId, "nurse");
      const [doctor, nurse] = [staffOf.get(`${t}:doctor`)!, staffOf.get(`${t}:nurse`)!];
      const own = <T>(fn: (db: never) => Promise<T>) => asMine(env, fn);
      const room = (await env.owner.query(`insert into rooms (tenant_id, branch_id, name, kind) values ($1, $2, $3, 'treatment') returning id`, [t, env.victim.branchId, `Ruang ${k().slice(0, 8)}`])).rows[0].id as string;
      env.victimSecret(room);
      const attempts = {
        over: await outcome(own((db) => takeVisit(db as never, k(), v.visit, "over", doctor))),
        move: await outcome(own((db) => setVisitRoom(db as never, k(), v.visit, room, nurse, { seen: nurse }))),
        hand: await outcome(own((db) => setVisitRoom(db as never, k(), v.visit, undefined, doctor, { seen: nurse, note: "Pesan uji" }))),
        used: await outcome(own((db) => roomsInUse(db as never, v.visit, v.item))),
      };
      return { attempts, body: { ...attempts, read: (await own((db) => runningNow(db as never))).running.map((r) => `${r.patient_name} ${r.holder}`) } };
    },
  },
  {
    kind: "action", id: "app/(app)/ruang/test-spot-actions", marker,
    async run(env) {
      const [t, b, k] = [env.victim.tenantId, env.victim.branchId, () => crypto.randomUUID()];
      const p = await paper(env);
      const v = await victim(env);
      const code = `RGL-${k().slice(0, 6).toUpperCase()}`;
      const service = await as(env, t, b, "owner", (db) => publish(db, { kind: "service", code }, { name: "Laser Rahasia", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 500_000, category: "laser_non_ablative", prep_min: 10, treatment_min: 30, buffer_min: 10,
        indications: "Indikasi", consent_template: "Templat", delegation: "Dokter", aftercare_text: "Perawatan", eligibility: [{ role: "doctor", mode: "performs" }] } as never, "Layanan baru"));
      const spot = { versionId: service.versionId, deviceId: p.device, area: "Telinga", fields: { energi: "1.2" }, lookOn: day(7) };
      const { spotId } = await as(env, t, b, "doctor", (db) => addSpot(db, k(), v.visit, spot));
      env.victimSecret(spotId);
      const own = <T>(fn: (db: never) => Promise<T>) => mineAs(env, "doctor", fn);
      const attempts = {
        add: await outcome(own((db) => addSpot(db as never, k(), v.visit, { ...spot, area: "Coba lintas" }))),
        result: await outcome(own((db) => recordSpot(db as never, k(), spotId, { result: "safe" }))),
      };
      const read = await own((db) => testSpots(db as never, v.visit)).then((x) => x.spots.map((s) => s.id), () => null);
      return { attempts, body: { ...attempts, read, name: read && (await own((db) => getTreatment(db as never, v.visit)).then((x) => x.patient.name, () => null)) } };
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
  // Titik Tindakan of B's open draft in one save, and a pattern of B's doctor (0509).
  {
    kind: "action", id: "app/(app)/pemeriksaan/points-actions", marker,
    async run(env) {
      const f = await finished(env);
      const [t, b] = [env.victim.tenantId, env.victim.branchId];
      await env.owner.query(`update visits set closed_at = clock_timestamp(), closed_by = checked_in_by where id = $1`, [f.visit]);
      const visit = (await env.owner.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`, [t, b, f.patient, staffOf.get(`${t}:doctor`)!])).rows[0].id as string;
      const place = { template: "face_front" as const, x: 1, y: 1, label: "Titik rahasia" };
      const { examId } = await as(env, t, b, "doctor", (db) => openExam(db as never, crypto.randomUUID(), visit));
      const { patternId } = await as(env, t, b, "doctor", (db) => savePattern(db as never, crypto.randomUUID(), `Pola ${examId}`, [place]));
      for (const x of [visit, examId, patternId]) env.victimSecret(x);
      const own = <T>(fn: (db: never) => Promise<T>) => mineAs(env, "doctor", fn);
      const read = await own((db) => pointPatterns(db as never)).then((x) => x.map((r) => r.id), () => null);
      const attempts = {
        save: await outcome(own((db) => saveMarks(db as never, crypto.randomUUID(), examId, [], [{ ...place, dose_micro: 1_000_000, dose_unit: "ml" }]))),
        remove: await outcome(own((db) => removePattern(db as never, crypto.randomUUID(), patternId))),
      };
      return { attempts, body: { ...attempts, read, name: read && (await own((db) => visitRecord(db as never, f.visit)).then((x) => x.patient, () => null)) } };
    },
  },
  // Nilai Hasil Tahap on B's open draft, about a stage B gave (0521).
  {
    kind: "action", id: "app/(app)/pasien/[id]/perkembangan-actions", marker,
    async run(env) {
      const f = await finished(env);
      const [t, b] = [env.victim.tenantId, env.victim.branchId];
      await env.owner.query(`update visits set closed_at = clock_timestamp(), closed_by = checked_in_by where id = $1`, [f.visit]);
      const visit = (await env.owner.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`, [t, b, f.patient, staffOf.get(`${t}:doctor`)!])).rows[0].id as string;
      const { examId } = await as(env, t, b, "doctor", (db) => openExam(db as never, crypto.randomUUID(), visit));
      const plan = (await env.owner.query(`select plan_id from plan_items where id = $1`, [f.item2])).rows[0].plan_id as string;
      for (const x of [visit, examId, plan]) env.victimSecret(x);
      const own = <T>(fn: (db: never) => Promise<T>) => mineAs(env, "doctor", fn);
      const attempts = { evaluate: await outcome(own((db) => addEvaluation(db as never, crypto.randomUUID(), examId, { plan_id: plan, stage: 1, result: "same", next_step: "Coba lintas" }))) };
      const read = await own((db) => patientProgress(db as never, f.patient)).then((x) => x.patient.name, () => null);
      return { attempts, body: { ...attempts, read } };
    },
  },
  // CF-9 (0525): Ringkasan untuk Dokter Baru of B's open visit; Dokter utama of B's patient; the plans a doctor of B left behind.
  {
    kind: "route", id: "/pemeriksaan/[visitId]/ringkasan", expect: "not-found", marker,
    async run(env) {
      const v = await victim(env);
      return mineAs(env, "doctor", (db) => doctorBrief(db as never, v.visit)).then(ok, notFound);
    },
  },
  {
    kind: "action", id: "app/(app)/pasien/[id]/dokter-actions", marker,
    async run(env) {
      const f = await finished(env);
      const own = <T>(fn: (db: never) => Promise<T>) => mineAs(env, "doctor", fn);
      const doctor = staffOf.get(`${env.victim.tenantId}:doctor`)!;
      const attempts = { set: await outcome(own((db) => setMainDoctor(db as never, crypto.randomUUID(), f.patient, doctor, "wish", null))) };
      const read = await own((db) => mainDoctor(db as never, f.patient)).then((x) => x.now?.id ?? "", () => null);
      return { attempts, body: { ...attempts, read, name: read && (await own((db) => visitRecord(db as never, f.visit)).then((x) => x.patient, () => null)) } };
    },
  },
  {
    kind: "action", id: "app/(app)/staf/dokter-actions", marker,
    async run(env) {
      const f = await finished(env);
      const [t, b] = [env.victim.tenantId, env.victim.branchId];
      const plan = (await env.owner.query(`select plan_id from plan_items where id = $1`, [f.item2])).rows[0].plan_id as string;
      env.victimSecret(plan);
      const doctor = staffOf.get(`${t}:doctor`)!;
      // the plan was made by a doctor of B whose membership ended
      const acc = (await env.owner.query(`insert into auth_user (name, email) values ('X', $1) returning id`, [`left.${plan}@klinik-sintetis.test`])).rows[0].id as string;
      const { staffId: left } = await createMembership(env.owner, { tenantId: t, accountId: acc, displayName: "Dokter lama rahasia" });
      env.victimSecret(left);
      await env.owner.query(`alter table care_plans disable trigger user`);
      await env.owner.query(`update care_plans set created_by = $1 where id = $2`, [left, plan]);
      await env.owner.query(`alter table care_plans enable trigger user`);
      const own = <T>(fn: (db: never) => Promise<T>) => mineAs(env, "owner", fn);
      const read = await own((db) => leftPlans(db as never, left, b)).then((x) => x.plans.map((q) => q.patient_name), () => null);
      const attempts = {
        give: await outcome(own((db) => givePlans(db as never, crypto.randomUUID(), left, b, [plan], doctor))),
        told: await outcome(own((db) => toldPatient(db as never, crypto.randomUUID(), left, b, f.patient))),
      };
      return { attempts, body: { ...attempts, read } };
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
