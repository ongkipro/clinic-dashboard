// Row A (0667): Batalkan Kedatangan — undo a check-in made on the wrong row or before the patient arrived.
// Synthetic data on a local database (MIG-2).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { decideApproval } from "../../src/modules/approvals/approvals";
import { receiveDeposit } from "../../src/modules/cashier/deposits/deposits";
import { issueKasirInvoice, openKasirInvoice, requestVoid } from "../../src/modules/cashier/kasir/kasir";
import { publish } from "../../src/modules/catalog/catalog";
import { openExam } from "../../src/modules/clinical/exam/exam";
import { openIntake } from "../../src/modules/clinical/intake/intake";
import { runAutomationScan } from "../../src/modules/crm/automation/automation";
import { RECORDED_TEMPLATES } from "../../src/modules/messaging/inbox/fixtures";
import { syncTemplates } from "../../src/modules/messaging/inbox/inbox";
import { mockInboxPort } from "../../src/modules/messaging/inbox/mock";
import { mockWabaGraphPort } from "../../src/modules/messaging/waba/mock";
import { addWaNumber, completeWabaSignup, startWabaSignup } from "../../src/modules/messaging/waba/waba";
import { setHours, setServices, upsertRoom } from "../../src/modules/org/branches/branches";
import { reserveSession } from "../../src/modules/packages/packages";
import { setWeek, type ShiftRow } from "../../src/modules/scheduling/rosters/rosters";
import { changeSetting } from "../../src/modules/settings/settings";
import { callTicket, displayFeed, pairDisplay, queueBoard, walkIn } from "../../src/modules/visits/queue/queue";
import { walkInBooked, walkInPlaces } from "../../src/modules/visits/walk-in/walk-in";
import { cancelArrival, checkIn, closeVisit, joinVisit, STEP_COLUMNS, today } from "../../src/modules/visits/visits";
import { forfeitTerms } from "../cashier/dp-forfeit";
import { code, dayAt, key, type P, packageWorld, type PackageWorld, why } from "../packages/package-world";

const TZ = "Asia/Jakarta";
const DP = 200_000;
const A6_FUNCTIONS = [
  "branch_day_recap", "campaign_members", "commission_accrue_line", "commission_new_patient_staff",
  "growth_counts", "dashboard_home", "dashboard_kpi", "followup_scan_tenant", "automation_scan_tenant",
  "lost_patient_rows", "lead_checked_in_visit", "lost_followups_create", "patient_is_new", "patient_source_now",
  "report_k21", "report_k28", "report_patient_return", "quality_year", "recap_activity",
  "report_lost_patients", "visits_today", "queue_board", "complaint_visits", "complaint_flag_options",
  "incident_patient_options", "pemeriksaan_visits", "pendampingan_visits", "export_snapshot_read",
  "letter_create", "letter_options", "patient_search",
] as const;

let w: PackageWorld;
let CS: P; let BFO: P; let NUR2: P; let WALK_NUR: P;
let dpServiceVersion = ""; let walkServiceVersion = ""; let walkServiceItem = "";
let consultRoom = ""; let tvToken = "";
let phoneSeq = 0;

const q = async (sql: string, args: unknown[] = []) => (await w.h.admin.query(sql, args)).rows;
const plus = (d: string, k: number) => { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + k); return x.toISOString().slice(0, 10); };
const monday = (d: string) => plus(d, -((new Date(`${d}T12:00:00Z`).getUTCDay() + 6) % 7));
const late = new Date(Date.now() + 7 * 3_600_000).getUTCHours() >= 21;

async function guardOff<T>(table: string, fn: () => Promise<T>): Promise<T> {
  await q(`alter table ${table} disable trigger ${table}_guard`);
  try { return await fn(); } finally { await q(`alter table ${table} enable always trigger ${table}_guard`); }
}

// An appointment of this minute (today), with active performer reservation and optional held DP.
async function appt(pid: string, o: { dp?: boolean; by?: P; version?: string; confirmed?: boolean } = {}) {
  const by = o.by ?? w.DOC;
  const at = new Date(Math.floor(Date.now() / 60_000) * 60_000);
  const id = await guardOff("appointments", async () => (await q(
    `insert into appointments (tenant_id, branch_id, patient_id, catalog_version_id, performer_staff_id, starts_at, ends_at, state, channel, created_by, created_as, created_at)
     values ($1, $2, $3, $4, $5, $6, $6::timestamptz + interval '1 minute', 'booked', 'phone', $7, 'fo_cashier', now() - interval '3 days') returning id`,
    [w.A.tenantId, w.A.b1, pid, o.version ?? dpServiceVersion, by.staffId, at, w.FO.staffId]))[0].id as string);
  await q(`update resource_reservations set active = false where resource_id = $1 and active`, [by.staffId]);
  await q(`insert into resource_reservations (tenant_id, branch_id, appointment_id, kind, resource_id, starts_at, ends_at) values ($1, $2, $3, 'staff', $4, $5, $5::timestamptz + interval '1 minute')`,
    [w.A.tenantId, w.A.b1, id, by.staffId, at]);
  if (o.confirmed) await w.as(w.FO, (db) => db.query(`select appointment_confirm($1)`, [id]));
  const d = o.dp ? (await w.as(w.FO, (db) => receiveDeposit(db, key(), id, { method: "cash", cashTendered: DP }))).deposit_id : "";
  return { id, d };
}

function stripClock(x: unknown): unknown {
  if (Array.isArray(x)) return x.map(stripClock);
  if (x && typeof x === "object") {
    return Object.fromEntries(
      Object.entries(x as Record<string, unknown>)
        .filter(([k]) => !["as_of", "read_at", "generated_at", "now"].includes(k))
        .map(([k, v]) => [k, stripClock(v)]),
    );
  }
  return x;
}

beforeAll(async () => {
  w = await packageWorld();
  CS = await w.person(w.A, "central_cs");
  BFO = await w.person(w.B, "fo_cashier", w.B.b1);
  NUR2 = await w.person(w.A, "nurse", w.A.b1);
  WALK_NUR = await w.person(w.A, "nurse", w.A.b1);

  const mkService = async (c: string, category: string, dp: boolean, roomKind: string, role: string) => {
    const v = await w.as(w.OWN, (db) => publish(db, { kind: "service", code: c }, {
      name: `Layanan ${c}`, tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 500_000, category,
      prep_min: 0, treatment_min: 30, buffer_min: 0, indications: "Indikasi", contraindications: "Kontra",
      consent_template: "Templat", delegation: "Dokter", aftercare_text: "Perawatan",
      eligibility: [{ role, mode: "performs" }], resources: [{ kind: "room", code: roomKind }],
      ...(dp ? { booking_dp_enabled: true, booking_dp_amount: DP } : {}),
    } as never, "Layanan baru"));
    if (v.approvalId) await w.as(w.FH, (db) => decideApproval(db, v.approvalId!, true));
    return v;
  };
  const dpSvc = await mkService("BATAL-DP", "consultation", true, "consultation", "doctor");
  const walkSvc = await mkService("BATAL-WALK", "facial", false, "treatment", "nurse");
  dpServiceVersion = dpSvc.versionId;
  walkServiceVersion = walkSvc.versionId;
  walkServiceItem = walkSvc.itemId;

  const all = [0, 1, 2, 3, 4, 5, 6];
  await w.as(w.OWN, (db) => setHours(db, w.A.b1, all.map((weekday) => ({ weekday, opens: "00:00", closes: "24:00" }))));
  await w.as(w.OWN, (db) => upsertRoom(db, w.A.b1, { name: "Konsul Batal", kind: "consultation" }));
  await w.as(w.OWN, (db) => upsertRoom(db, w.A.b1, { name: "Ruang Jalan", kind: "treatment" }));
  consultRoom = (await q(`select id from rooms where branch_id = $1 and name = 'Konsul Batal'`, [w.A.b1]))[0].id as string;
  // the facial too: a plan takes only a service that the branch offers (plan_items_offer, 0662)
  await w.as(w.OWN, (db) => setServices(db, w.A.b1, [dpSvc.itemId, walkSvc.itemId, w.facial]));
  await w.as(w.OWN, (db) => changeSetting(db, { key: "SET-10", branchId: null, value: { dp_booking: true, batas_ubah: 24 }, reason: "Uji DP" }));
  await w.as(w.OWN, forfeitTerms);

  const todayStr = dayAt(0, TZ);
  const t0 = monday(todayStr);
  for (const wk of [t0, plus(t0, 7)]) {
    await w.as(w.OWN, (db) => setWeek(db, w.A.b1, wk, [WALK_NUR.staffId],
      all.map((i) => plus(wk, i)).filter((d) => d >= todayStr).map((d): ShiftRow => ({ staffId: WALK_NUR.staffId, date: d, starts: "00:00", ends: "24:00", kind: "work" }))));
  }

  tvToken = (await w.as(w.MGR, (db) => pairDisplay(db, key(), null, "TV Batal"))).token!;

  // WABA + survei_kunjungan template so automation_scan_tenant really runs kepuasan.
  const g = mockWabaGraphPort();
  const { wabaId } = await w.as(w.OWN, (db) => startWabaSignup(db, key(), { onboardingChannel: "cloud_api" }));
  await w.as(w.OWN, (db) => completeWabaSignup(db, wabaId, "code-verified" as never, { port: g }));
  await w.as(w.OWN, (db) => addWaNumber(db, key(), wabaId, { branchId: w.A.b1, phoneNumber: "+6281299988001", phoneNumberId: "990000008001" }, { port: g }));
  await w.as(w.OWN, (db) => syncTemplates(db, {
    port: {
      ...mockInboxPort(),
      fetchTemplates: async () => [
        ...RECORDED_TEMPLATES,
        { name: "survei_kunjungan", language: "id", category: "utility", status: "approved", body: "Halo {{1}}, bagaimana kunjungan Anda di {{2}} pada {{3}}?", paramCount: 3 },
      ],
    },
  }));
}, 300_000);

afterAll(async () => { await w?.close(); });

describe("Batalkan Kedatangan (0667)", () => {
  it("1. booked appointment: returns to booked with active reservation & held DP, leaves queues/TV, can check in again with higher number", async () => {
    const pid = await w.patient(w.A, w.A.b1, "Pasien Batal Booked");
    const ap = await appt(pid, { dp: true });
    const first = await w.as(w.FO, (db) => checkIn(db, key(), ap.id));
    const ticket1 = (await q(`select id, seq, number from (select id, seq, prefix || '-' || lpad(seq::text, 3, '0') number from queue_tickets where visit_id = $1) x`, [first.visitId]))[0];
    await w.as(w.FO, (db) => callTicket(db, key(), ticket1.id, consultRoom));
    expect((await displayFeed(w.app, tvToken))!.current.map((x) => x.number)).toContain(ticket1.number);

    const apEventsBefore = Number((await q(`select count(*)::int n from domain_events where aggregate_id = $1`, [ap.id]))[0].n);
    await w.as(w.FO, (db) => cancelArrival(db, key(), first.visitId, "wrong_patient"));

    const apRow = (await q(`select state, state_changed_at, state_changed_by from appointments where id = $1`, [ap.id]))[0];
    expect(apRow).toEqual({ state: "booked", state_changed_at: null, state_changed_by: null });
    expect(Number((await q(`select count(*)::int n from resource_reservations where appointment_id = $1 and active`, [ap.id]))[0].n)).toBe(1);
    expect((await q(`select state from booking_deposits where id = $1`, [ap.d]))[0].state).toBe("held");

    const vRow = (await q(`select closed_at, closed_by, cancel_reason, cancelled_appointment_id, appointment_id, appointment_was, intake, doctor, selection, consent, payment, preparation, treatment, dispensing from visits where id = $1`, [first.visitId]))[0];
    expect(vRow.closed_at).not.toBeNull();
    expect(vRow.closed_by).toBe(w.FO.staffId);
    expect(vRow.cancel_reason).toBe("wrong_patient");
    expect(vRow.cancelled_appointment_id).toBe(ap.id);
    expect(vRow.appointment_id).toBeNull();
    expect(vRow.appointment_was).toBe("booked");
    for (const col of STEP_COLUMNS) expect(vRow[col]).toBe("not_needed");

    expect((await q(`select state from queue_tickets where id = $1`, [ticket1.id]))[0].state).toBe("done");

    const dayBoard = await w.as(w.FO, (db) => today(db, w.A.b1));
    expect(dayBoard.visits.map((v) => v.id)).not.toContain(first.visitId);
    expect(dayBoard.arrivals.map((a) => a.id)).toContain(ap.id);
    expect((await w.as(w.FO, (db) => queueBoard(db, w.A.b1))).tickets.map((t) => t.visitId)).not.toContain(first.visitId);
    expect((await displayFeed(w.app, tvToken))!.current.map((x) => x.number)).not.toContain(ticket1.number);

    // Audit rows and VisitArrivalCancelled domain event (with appointment_id), no new domain event on appointment.
    expect((await q(`select reason_code from audit_events where object_id = $1 order by seq`, [first.visitId])).map((r) => r.reason_code)).toContain("visit_arrival_cancelled");
    expect((await q(`select reason_code from audit_events where object_id = $1 order by seq`, [ap.id])).map((r) => r.reason_code)).toContain("appointment_arrival_cancelled");
    const ev = (await q(`select type, payload from domain_events where aggregate_id = $1 and type = 'VisitArrivalCancelled'`, [first.visitId]))[0];
    expect(ev.payload).toMatchObject({ visit_id: first.visitId, branch_id: w.A.b1, patient_id: pid, appointment_id: ap.id });
    expect(Number((await q(`select count(*)::int n from domain_events where aggregate_id = $1`, [ap.id]))[0].n)).toBe(apEventsBefore);

    // Check in again -> new visit, higher queue seq.
    const second = await w.as(w.FO, (db) => checkIn(db, key(), ap.id));
    expect(second.visitId).not.toBe(first.visitId);
    const ticket2 = (await q(`select seq from queue_tickets where visit_id = $1`, [second.visitId]))[0];
    expect(ticket2.seq).toBeGreaterThan(ticket1.seq);
    await w.as(w.FO, (db) => closeVisit(db, key(), second.visitId));
  });

  it("2. confirmed appointment returns to confirmed; old visit with appointment_was NULL returns to booked", async () => {
    const pConf = await w.patient(w.A, w.A.b1, "Pasien Batal Confirmed");
    const apConf = await appt(pConf, { confirmed: true });
    const vConf = await w.as(w.FO, (db) => checkIn(db, key(), apConf.id));
    await w.as(w.FO, (db) => cancelArrival(db, key(), vConf.visitId, "not_here"));
    const rowConf = (await q(`select state, state_changed_at, state_changed_by from appointments where id = $1`, [apConf.id]))[0];
    expect(rowConf.state).toBe("confirmed");
    expect(rowConf.state_changed_at).not.toBeNull();
    expect(rowConf.state_changed_by).toBe(w.FO.staffId);
    expect(Number((await q(`select count(*)::int n from resource_reservations where appointment_id = $1 and active`, [apConf.id]))[0].n)).toBe(1);

    const pOld = await w.patient(w.A, w.A.b1, "Pasien Batal Lama");
    const apOld = await appt(pOld, { confirmed: true });
    const vOld = await w.as(w.FO, (db) => checkIn(db, key(), apOld.id));
    await guardOff("visits", () => q(`update visits set appointment_was = null where id = $1`, [vOld.visitId]));
    await w.as(w.FO, (db) => cancelArrival(db, key(), vOld.visitId, "other"));
    const rowOld = (await q(`select state, state_changed_at, state_changed_by from appointments where id = $1`, [apOld.id]))[0];
    expect(rowOld).toEqual({ state: "booked", state_changed_at: null, state_changed_by: null });
  });

  it("3. walk-in without service closes only the visit; walk-in with service cancels the appointment with cause clinic and frees the slot", async () => {
    const pPlain = await w.patient(w.A, w.A.b1, "Pasien WalkIn Polos");
    const plain = await w.as(w.FO, (db) => walkIn(db, key(), pPlain, null));
    await w.as(w.FO, (db) => cancelArrival(db, key(), plain.visitId, "wrong_patient"));
    const vPlain = (await q(`select closed_at, cancel_reason, appointment_id, cancelled_appointment_id from visits where id = $1`, [plain.visitId]))[0];
    expect(vPlain.closed_at).not.toBeNull();
    expect(vPlain).toMatchObject({ cancel_reason: "wrong_patient", appointment_id: null, cancelled_appointment_id: null });
    expect((await w.as(w.FO, (db) => today(db, w.A.b1))).visits.map((v) => v.id)).not.toContain(plain.visitId);

    if (!late) {
      const before = await w.as(w.FO, (db) => walkInPlaces(db, w.A.b1, walkServiceVersion, TZ));
      expect(before.offers.length).toBeGreaterThan(0);
      const picked = before.offers[0];
      // what the owner reads as "Kendala klinik" (K12) and "Dibatalkan klinik": an arrival pressed by mistake is neither
      const cancelled = async () => stripClock(await w.as(w.OWN, async (db) => (await db.query(
        `select dashboard_kpi('k12', $1::date, $2::date, $3) k12, report_clinic_cancellations($1::date, $2::date, $3) clinic`, [dayAt(-1, TZ), dayAt(1, TZ), w.A.b1])).rows[0]));
      const counted = await cancelled();
      const pWalk = await w.patient(w.A, w.A.b1, "Pasien WalkIn Layanan");
      const booked = await w.as(w.FO, (db) => walkInBooked(db, key(), {
        patientId: pWalk, branchId: w.A.b1, versionId: walkServiceVersion, startsAt: picked.startsAt, staffId: picked.staffId,
      }));
      await w.as(w.FO, (db) => cancelArrival(db, key(), booked.visitId, "wrong_patient"));
      const apWalk = (await q(`select state, cancel_cause, state_reason from appointments where id = $1`, [booked.appointmentId]))[0];
      expect(apWalk).toEqual({ state: "cancelled", cancel_cause: "clinic", state_reason: "Kedatangan dibatalkan" });
      expect(await cancelled()).toEqual(counted);
      // "Tahu klinik dari mana?": her first real booking came by the link; the appointment undone with the mistaken arrival is not her first
      const from = async () => (await q(`select source, basis from patient_source_now($1, $2)`, [w.A.tenantId, pWalk]))[0];
      expect(await from()).toEqual({ source: null, basis: null });
      await guardOff("appointments", () => q(
        `insert into appointments (tenant_id, branch_id, patient_id, catalog_version_id, performer_staff_id, starts_at, ends_at, state, channel, source, created_by, created_as)
         values ($1, $2, $3, $4, $5, now() + interval '3 days', now() + interval '3 days 1 hour', 'booked', 'online', 'situs-instagram', null, 'patient_online')`,
        [w.A.tenantId, w.A.b1, pWalk, walkServiceVersion, WALK_NUR.staffId]));
      expect(await from()).toEqual({ source: "instagram", basis: "booking" });
      expect(Number((await q(`select count(*)::int n from resource_reservations where appointment_id = $1 and active`, [booked.appointmentId]))[0].n)).toBe(0);
      const after = await w.as(w.FO, (db) => walkInPlaces(db, w.A.b1, walkServiceVersion, TZ));
      expect(after.offers.some((o) => o.staffId === picked.staffId && o.startsAt.getTime() === picked.startsAt.getTime())).toBe(true);
    }
  });

  it("4. refusals: arrival_used (intake, exam, bill, void bill, allergy, visit_package_choices, reserved package session), arrival_joined, arrival_day, already_closed, arrival_cancelled, invalid reason, and idempotency", async () => {
    const assertStillOpen = async (visitId: string) => {
      const r = (await q(`select closed_at, cancel_reason from visits where id = $1`, [visitId]))[0];
      expect(r).toEqual({ closed_at: null, cancel_reason: null });
    };

    // (a) intake
    const pIntake = await w.patient(w.A, w.A.b1, "Pasien Sudah Intake");
    const vIntake = (await w.as(w.FO, (db) => walkIn(db, key(), pIntake, null))).visitId;
    await w.as(w.BC, (db) => openIntake(db, key(), vIntake));
    expect(await why(w.as(w.FO, (db) => cancelArrival(db, key(), vIntake, "wrong_patient")))).toBe("ERR_VERSION_CONFLICT:arrival_used");
    await assertStillOpen(vIntake);

    // (b) examination
    const pExam = await w.patient(w.A, w.A.b1, "Pasien Sudah Exam");
    const vExam = (await w.as(w.FO, (db) => walkIn(db, key(), pExam, null))).visitId;
    await w.as(w.DOC, (db) => openExam(db, key(), vExam));
    expect(await why(w.as(w.FO, (db) => cancelArrival(db, key(), vExam, "wrong_patient")))).toBe("ERR_VERSION_CONFLICT:arrival_used");
    await assertStillOpen(vExam);

    // (c) open bill AND voided bill (even when payment step is back to not_started/not_needed)
    const pBill = await w.patient(w.A, w.A.b1, "Pasien Sudah Tagihan");
    const vBill = (await w.as(w.FO, (db) => walkIn(db, key(), pBill, null))).visitId;
    const { invoiceId } = await w.as(w.FO, (db) => openKasirInvoice(db, key(), { patientId: pBill, visitId: vBill }));
    expect(await why(w.as(w.FO, (db) => cancelArrival(db, key(), vBill, "wrong_patient")))).toBe("ERR_VERSION_CONFLICT:arrival_used");
    await w.as(w.FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: walkServiceItem, quantity: 1 }]));
    const { approvalId } = await w.as(w.FO, (db) => requestVoid(db, key(), invoiceId, "Salah tagihan uji"));
    await w.as(w.OWN, (db) => decideApproval(db, approvalId, true));
    expect((await q(`select state from invoices where id = $1`, [invoiceId]))[0].state).toBe("void");
    expect(await why(w.as(w.FO, (db) => cancelArrival(db, key(), vBill, "wrong_patient")))).toBe("ERR_VERSION_CONFLICT:arrival_used");
    await assertStillOpen(vBill);

    // (d) allergy fact recorded at the desk with all 8 steps still not_started
    const pAllergy = await w.patient(w.A, w.A.b1, "Pasien Alergi Meja");
    const vAllergy = (await w.as(w.FO, (db) => walkIn(db, key(), pAllergy, null))).visitId;
    await q(`insert into intake_facts (tenant_id, branch_id, visit_id, patient_id, kind, value, provenance, author_id, author_role)
             values ($1, $2, $3, $4, 'allergy', 'Alergi uji', 'staff_reported', $5, 'fo_cashier')`,
      [w.A.tenantId, w.A.b1, vAllergy, pAllergy, w.FO.staffId]);
    expect(await why(w.as(w.FO, (db) => cancelArrival(db, key(), vAllergy, "wrong_patient")))).toBe("ERR_VERSION_CONFLICT:arrival_used");
    await assertStillOpen(vAllergy);

    // (e) visit_package_choices row (even withdrawn)
    const pChoice = await w.patient(w.A, w.A.b1, "Pasien Pilihan Paket");
    const pkgItem = await w.packageItem("CH-BATAL", 900_000, [{ serviceItemId: w.facial, count: 2 }]);
    const { v: prevVisit } = await w.visitWith(pChoice, w.A.b1, [w.facialV]);
    const planItemId = (await q(`select id from plan_items where examination_id in (select id from examinations where visit_id = $1) limit 1`, [prevVisit]))[0].id as string;
    await q(`update visits set closed_at = clock_timestamp(), closed_by = checked_in_by where id = $1`, [prevVisit]);
    const vChoice = (await w.as(w.FO, (db) => walkIn(db, key(), pChoice, null))).visitId;
    const choiceId = (await q(`insert into visit_package_choices (tenant_id, branch_id, visit_id, patient_id, plan_item_id, item_id, command_key, chosen_by, chosen_as)
             values ($1, $2, $3, $4, $5, $6, $7, $8, 'bc') returning id`,
      [w.A.tenantId, w.A.b1, vChoice, pChoice, planItemId, pkgItem, key(), w.BC.staffId]))[0].id as string;
    await q(`update visit_package_choices set withdrawn_by = $2, withdrawn_as = 'bc', withdrawn_at = clock_timestamp() where id = $1`, [choiceId, w.BC.staffId]);
    expect(await why(w.as(w.FO, (db) => cancelArrival(db, key(), vChoice, "wrong_patient")))).toBe("ERR_VERSION_CONFLICT:arrival_used");
    await assertStillOpen(vChoice);

    // (f) package session reserved for this visit (reserved_visit_id)
    const pPkg = await w.patient(w.A, w.A.b1, "Pasien Sesi Paket");
    const { pkg } = await w.sell(w.FO, pPkg, pkgItem, 900_000);
    const vPkg = (await w.as(w.FO, (db) => walkIn(db, key(), pPkg, null))).visitId;
    await w.as(w.FO, (db) => reserveSession(db, key(), pkg, vPkg));
    expect(await why(w.as(w.FO, (db) => cancelArrival(db, key(), vPkg, "wrong_patient")))).toBe("ERR_VERSION_CONFLICT:arrival_used");
    await assertStillOpen(vPkg);

    // (g) arrival_joined
    const pJoin = await w.patient(w.A, w.A.b1, "Pasien Gabung Janji");
    const a1 = await appt(pJoin);
    const a2 = await appt(pJoin, { by: NUR2 });
    const vJoin = (await w.as(w.FO, (db) => checkIn(db, key(), a1.id))).visitId;
    await w.as(w.FO, (db) => joinVisit(db, key(), vJoin, a2.id));
    expect(await why(w.as(w.FO, (db) => cancelArrival(db, key(), vJoin, "wrong_patient")))).toBe("ERR_VERSION_CONFLICT:arrival_joined");
    await assertStillOpen(vJoin);

    // (h) arrival_day (yesterday)
    const pOldDay = await w.patient(w.A, w.A.b1, "Pasien Kemarin");
    const vOldDay = (await w.as(w.FO, (db) => walkIn(db, key(), pOldDay, null))).visitId;
    await guardOff("visits", () => q(`update visits set checked_in_at = checked_in_at - interval '2 days' where id = $1`, [vOldDay]));
    expect(await why(w.as(w.FO, (db) => cancelArrival(db, key(), vOldDay, "wrong_patient")))).toBe("ERR_VERSION_CONFLICT:arrival_day");
    await assertStillOpen(vOldDay);

    // (i) already_closed
    const pClosed = await w.patient(w.A, w.A.b1, "Pasien Sudah Tutup");
    const vClosed = (await w.as(w.FO, (db) => walkIn(db, key(), pClosed, null))).visitId;
    await w.as(w.FO, (db) => closeVisit(db, key(), vClosed));
    expect(await why(w.as(w.FO, (db) => cancelArrival(db, key(), vClosed, "wrong_patient")))).toBe("ERR_VERSION_CONFLICT:already_closed");

    // (j) invalid reason, idempotency (same key twice -> 1 audit row), and arrival_cancelled for a second person
    const pIdem = await w.patient(w.A, w.A.b1, "Pasien Idempoten");
    const vIdem = (await w.as(w.FO, (db) => walkIn(db, key(), pIdem, null))).visitId;
    expect(await why(w.as(w.FO, (db) => cancelArrival(db, key(), vIdem, "ngawur" as never)))).toBe("ERR_INVALID_INPUT:arrival_reason");
    const k = key();
    await w.as(w.FO, (db) => cancelArrival(db, k, vIdem, "other"));
    await w.as(w.FO, (db) => cancelArrival(db, k, vIdem, "other"));
    expect(Number((await q(`select count(*)::int n from audit_events where object_id = $1 and reason_code = 'visit_arrival_cancelled'`, [vIdem]))[0].n)).toBe(1);
    expect(await why(w.as(w.MGR, (db) => cancelArrival(db, key(), vIdem, "other")))).toBe("ERR_VERSION_CONFLICT:arrival_cancelled");
    expect(await code(w.as(w.FO, (db) => cancelArrival(db, k, vIdem, "wrong_patient")))).toBe("ERR_IDEMPOTENCY_CONFLICT"); // the same key with other content

    // (k) two people press at the same moment: one arrival is cancelled once, and the appointment comes back once
    const pTwo = await w.patient(w.A, w.A.b1, "Pasien Dua Orang");
    const apTwo = await appt(pTwo);
    const vTwo = (await w.as(w.FO, (db) => checkIn(db, key(), apTwo.id))).visitId;
    const both = await Promise.all([w.FO, w.MGR].map((p) => why(w.as(p, (db) => cancelArrival(db, key(), vTwo, "other")))));
    expect(both.sort()).toEqual(["ERR_VERSION_CONFLICT:arrival_cancelled", "ok"]);
    expect(Number((await q(`select count(*)::int n from domain_events where aggregate_id = $1 and type = 'VisitArrivalCancelled'`, [vTwo]))[0].n)).toBe(1);
    expect((await q(`select state from appointments where id = $1`, [apTwo.id]))[0].state).toBe("booked");
  });

  it("5. roles, other branch, and other clinic", async () => {
    const pRole = await w.patient(w.A, w.A.b1, "Pasien Uji Peran");
    const v1 = (await w.as(w.FO, (db) => walkIn(db, key(), pRole, null))).visitId;
    for (const p of [w.DOC, w.NUR, w.BC, w.PH, w.FIN, w.AU, CS]) {
      expect(await code(w.as(p, (db) => cancelArrival(db, key(), v1, "other"))), p.role).toBe("ERR_FORBIDDEN");
    }
    for (const p of [w.FO2, w.MGR2, BFO, w.BMGR, w.BOWN]) {
      expect(await code(w.as(p, (db) => cancelArrival(db, key(), v1, "other"))), p.role).toBe("ERR_NOT_FOUND");
    }
    // manager succeeds
    await w.as(w.MGR, (db) => cancelArrival(db, key(), v1, "other"));
    expect((await q(`select cancel_reason from visits where id = $1`, [v1]))[0].cancel_reason).toBe("other");
    // owner succeeds
    const pOwn = await w.patient(w.A, w.A.b1, "Pasien Uji Owner");
    const v2 = (await w.as(w.FO, (db) => walkIn(db, key(), pOwn, null))).visitId;
    await w.as(w.OWN, (db) => cancelArrival(db, key(), v2, "wrong_patient"));
    expect((await q(`select cancel_reason from visits where id = $1`, [v2]))[0].cancel_reason).toBe("wrong_patient");
  });

  it("6. cancelled arrival counts nowhere in reports/KPIs, patient_is_new is true again, and automation_scan_tenant skips her", async () => {
    const todayStr = dayAt(0, TZ);
    const monthStart = `${todayStr.slice(0, 7)}-01`;
    const from = dayAt(-1, TZ);
    const to = dayAt(1, TZ);

    const readAll = async () => {
      const [growth, recap, home, k10, ret, activity, unserved] = await Promise.all([
        w.as(w.OWN, (db) => db.query(`select growth_counts($1::date, $2::date, $3) r`, [from, to, w.A.b1]).then((x) => x.rows[0].r)),
        w.as(w.OWN, (db) => db.query(`select branch_day_recap($1, $2::date) r`, [w.A.b1, todayStr]).then((x) => x.rows[0].r)),
        w.as(w.OWN, (db) => db.query(`select dashboard_home($1) r`, [w.A.b1]).then((x) => x.rows[0].r)),
        w.as(w.OWN, (db) => db.query(`select dashboard_kpi('k10', $1::date, $2::date, $3) r`, [from, to, w.A.b1]).then((x) => x.rows[0].r)),
        w.as(w.OWN, (db) => db.query(`select report_patient_return($1::date, $2, 'performer') r`, [todayStr, w.A.b1]).then((x) => x.rows[0].r)),
        w.as(w.OWN, (db) => db.query(`select recap_activity($1, $2::date) r`, [w.A.b1, monthStart]).then((x) => x.rows[0].r)),
        w.as(w.OWN, (db) => db.query(`select report_left_unserved($1::date, $2::date, $3) r`, [from, to, w.A.b1]).then((x) => x.rows[0].r)),
      ]);
      return stripClock({ growth, recap, home, k10, ret, activity, unserved });
    };

    const before = await readAll();

    const pNew = await w.patient(w.A, w.A.b1, "Pasien Baru Batal");
    await q(`insert into contact_points (tenant_id, patient_id, kind, value) values ($1, $2, 'phone', $3)`,
      [w.A.tenantId, pNew, `+62857${String(20000000 + ++phoneSeq)}`]);
    expect((await q(`select patient_is_new($1, $2) r`, [w.A.tenantId, pNew]))[0].r).toBe(true);

    const vNew = (await w.as(w.FO, (db) => walkIn(db, key(), pNew, null))).visitId;
    expect((await q(`select patient_is_new($1, $2) r`, [w.A.tenantId, pNew]))[0].r).toBe(false);
    await w.as(w.FO, (db) => cancelArrival(db, key(), vNew, "wrong_patient"));

    expect(await readAll()).toEqual(before);
    expect((await q(`select patient_is_new($1, $2) r`, [w.A.tenantId, pNew]))[0].r).toBe(true);

    // Positive control for automation_scan_tenant: a normally closed visit triggers kepuasan at H+7 10:00 WIB, cancelled arrival does not.
    const pCtrl = await w.patient(w.A, w.A.b1, "Pasien Kontrol Survei");
    await q(`insert into contact_points (tenant_id, patient_id, kind, value) values ($1, $2, 'phone', $3)`,
      [w.A.tenantId, pCtrl, `+62857${String(20000000 + ++phoneSeq)}`]);
    const vCtrl = (await w.as(w.FO, (db) => walkIn(db, key(), pCtrl, null))).visitId;
    await w.as(w.FO, (db) => closeVisit(db, key(), vCtrl));
    const closedDay = (await q(`select (closed_at at time zone 'Asia/Jakarta')::date::text d from visits where id = $1`, [vNew]))[0].d as string;
    const scanAt = new Date(`${plus(closedDay, 7)}T10:00:00+07:00`);
    await runAutomationScan(w.worker, scanAt);
    expect((await q(`select scenario from automation_occurrences where patient_id = $1`, [pCtrl])).map((r) => r.scenario)).toContain("kepuasan");
    expect(await q(`select scenario from automation_occurrences where patient_id = $1`, [pNew])).toEqual([]);
  });

  it("a package paid at the counter belongs to the visit that followed, not to a cancelled arrival", async () => {
    const pid = await w.patient(w.A, w.A.b1, "Pasien Paket Loket");
    const item = await w.packageItem("CH-LOKET", 900_000, [{ serviceItemId: w.facial, count: 2 }]);
    await w.sell(w.FO, pid, item, 900_000);
    const visitOfBill = async () => (await q(`select invoice_visit(i) v from invoices i where i.patient_id = $1 and i.state = 'issued'`, [pid]))[0].v;
    const wrong = (await w.as(w.FO, (db) => walkIn(db, key(), pid, null))).visitId;
    await w.as(w.FO, (db) => cancelArrival(db, key(), wrong, "wrong_patient"));
    expect(await visitOfBill()).toBeNull();
    const real = (await w.as(w.FO, (db) => walkIn(db, key(), pid, null))).visitId;
    expect(await visitOfBill()).toBe(real);
  });

  it("7. every A6 reader function in pg_proc.prosrc references cancel_reason", async () => {
    const rows = (await q(
      `select proname, bool_or(prosrc like '%cancel_reason%') as has_col from pg_proc where pronamespace = 'public'::regnamespace and proname = any($1) group by proname`,
      [A6_FUNCTIONS],
    )) as { proname: string; has_col: boolean }[];
    expect(rows.map((r) => r.proname).sort()).toEqual([...A6_FUNCTIONS].sort());
    expect(rows.filter((r) => !r.has_col).map((r) => r.proname)).toEqual([]);
  });

  it("8. direct SQL guards refuse tampering with cancel_reason or moving an appointment out of arrived without a cancelled visit", async () => {
    // Cannot set cancel_reason on a closed visit
    const p1 = await w.patient(w.A, w.A.b1, "Pasien Guard Tutup");
    const v1 = (await w.as(w.FO, (db) => walkIn(db, key(), p1, null))).visitId;
    await w.as(w.FO, (db) => closeVisit(db, key(), v1));
    await expect(q(`update visits set cancel_reason = 'other' where id = $1`, [v1])).rejects.toMatchObject({ code: "42501" });

    // Cannot change cancel_reason on an already-cancelled visit
    const p2 = await w.patient(w.A, w.A.b1, "Pasien Guard Batal");
    const v2 = (await w.as(w.FO, (db) => walkIn(db, key(), p2, null))).visitId;
    await w.as(w.FO, (db) => cancelArrival(db, key(), v2, "wrong_patient"));
    await expect(q(`update visits set cancel_reason = 'other' where id = $1`, [v2])).rejects.toMatchObject({ code: "42501" });

    // Cannot move an arrived appointment back to booked without a cancelled visit referencing it
    const p3 = await w.patient(w.A, w.A.b1, "Pasien Guard Janji");
    const ap3 = await appt(p3);
    await w.as(w.FO, (db) => checkIn(db, key(), ap3.id));
    await expect(q(`update appointments set state = 'booked', state_changed_at = null, state_changed_by = null where id = $1`, [ap3.id])).rejects.toMatchObject({ code: "42501" });
  });
});
