// The eight weeks behind the demo clinics (HYG-DEMO-1): patients who come back, a team per branch, cash that is counted every evening,
// stock that is ordered and used. Everything goes through the application's own commands as the role that does it in the clinic, on the
// clock of clock.ts. All choices come from one seeded random series, so a run on the same day makes the same clinic.
import { randomUUID } from "node:crypto";
import type pg from "pg";
import type { Role } from "../../src/auth/policy.ts";
import type { StepUp } from "../../src/auth/server.ts";
import type { SessionBinding } from "../../src/db/rls/context.ts";
import { countPettyCash, handOver as divideCash, recordMove } from "../../src/modules/accounting/cash/cash.ts";
import { openShift, submitShiftCount } from "../../src/modules/cashier/shifts/shifts.ts";
import { issueKasirInvoice, type KasirLine, openKasirInvoice, receivePayment, type Tender } from "../../src/modules/cashier/kasir/kasir.ts";
import { captureConsent, consentText } from "../../src/modules/clinical/consent/consent.ts";
import { addPlanItem, closePlan, createPlan, decideAllergy, examSheet, type SafetyAnswers, saveAnswers, saveExam, startExam } from "../../src/modules/clinical/exam/exam.ts";
import { recordDeviceLines } from "../../src/modules/safety/delegation.ts";
import { type FactInput, NO_ALLERGY, openIntake, saveIntake, sendIntake, type SkinChip } from "../../src/modules/clinical/intake/intake.ts";
import { correctRecord, signRecord } from "../../src/modules/clinical/records/records.ts";
import { receiveDeposit } from "../../src/modules/cashier/deposits/deposits.ts";
import { createLetter, signLetter } from "../../src/modules/documents/documents.ts";
import { issueMaterials, requestMaterials } from "../../src/modules/inventory/materials/materials.ts";
import { releaseAddition } from "../../src/modules/cashier/additions/additions.ts";
import { collectReceivable, convertToReceivable } from "../../src/modules/cashier/receivables/receivables.ts";
import { createRequest, decideRequest } from "../../src/modules/clinical/requests/requests.ts";
import { assignGuidingBc, attributeSale } from "../../src/modules/commission/commission.ts";
import { recordSurvey, type SurveyScore } from "../../src/modules/crm/surveys/surveys.ts";
import { reserveSession, topUpBalance } from "../../src/modules/packages/packages.ts";
import { setInstalmentSchedule } from "../../src/modules/packages/schedules/schedules.ts";
import { addPrescriptionItem, CHECKS, confirmSelection, createPrescription, getDispensing, handOver, prepareDispensing, printLabel, setDispensingUse, type SelectionItem, signPrescription } from "../../src/modules/pharmacy/pharmacy.ts";
import { cancelAppointment, markNoShow } from "../../src/modules/scheduling/appointments/appointments.ts";
import { book, slots } from "../../src/modules/scheduling/booking/booking.ts";
import { bookTogether, together } from "../../src/modules/scheduling/together/together.ts";
import { askControl, keepNote, signNote } from "../../src/modules/treatment/record.ts";
import { finishTreatment, startTreatment } from "../../src/modules/treatment/treatment.ts";
import { callTicket, walkIn } from "../../src/modules/visits/queue/queue.ts";
import { checkIn, closeVisit } from "../../src/modules/visits/visits.ts";

import { desk } from "./desk.ts";
import { planHours } from "./hours.ts";
import { planEveryOffice } from "./every-office.ts";
import { planEveryState } from "./every-state.ts";
import { GONE, planGone } from "./gone.ts";
import { planMoreFront } from "./more-front.ts";
import { planMoreMoney } from "./more-money.ts";
import { planMoreOffice } from "./more-office.ts";
import { planMoved } from "./moved.ts";
import { planToday } from "./today.ts";

export type Actor = { role: Role; staffId: string; branch?: string; canSign?: boolean };
export type Sellable = { itemId: string; versionId: string; price: number };
export type Rooms = { consult: string; treat: string[] };
export type World = {
  as<R>(actor: Actor, fn: (db: pg.PoolClient) => Promise<R>, o?: { branchId?: string; session?: SessionBinding }): Promise<R>;
  stepUp(actor: Actor): Promise<{ binding: SessionBinding; stepUp: StepUp }>;
  signature: Buffer;
  /** Moves the clinic's clock (clock.ts). */
  to(at: number): Promise<void>;
  /** The day `n` days from the day of seeding, YYYY-MM-DD in Jakarta. */
  day(n: number): string;
  b1: string;
  b2: string;
  staff: Record<"OWN" | "MGR" | "FH" | "FIN" | "CS" | "MKT" | "PUR" | "PH" | "RO" | "AP", Actor>;
  /** Two teams that change branch at 15.00. */
  teams: [Team, Team];
  fo: Record<string, Actor>;
  rooms: Record<string, Rooms>;
  services: Map<string, Sellable>;
  products: Map<string, Sellable>;
  packages: { glow: Sellable; laser: Sellable; peel: Sellable };
  mainDepot: Record<string, string>;
  roomDepot: Record<string, string>;
  /** Stock item by product code. */
  stock: Map<string, string>;
  supplier: string;
  /** Purchase price by product or material code. */
  costs: Map<string, number>;
  /** The laser of Kemang, for its calibration. */
  laser: string;
  pdf(title: string): Buffer;
  /** The time outside the demo clock. */
  realNow(): number;
  /** Publishes a price change that waits for a decision. */
  newPrice(): Promise<void>;
  /** The letter the doctors write from (its version), once the desk has made it. */
  letter: string;
  /** Filled by the plan: people whose first visit came from a lead. */
  guests: { patient: number; branch: string; day: number; bookedBefore: number }[];
  /** Filled by the plan: who opens the patient page on the evening before today, in this order (desk.ts). */
  page: number[];
  /** Filled by the plan: whose appointment of today the desk itself confirms, cancels, moves or closes (today.ts). */
  steered: number[];
  /** Home branch and guardian of every patient of the list; `photos`: comes today for the photos of fill.ts. */
  patients: { home: string; guardian: string | null; photos: boolean }[];
  pool: pg.Pool;
  /** Only for reading what no role of the clinic may read as a list. */
  owner: pg.Pool;
  /** How many days lie behind the clinic. */
  days: number;
  /** Registers patient `i` of the list when the clinic sees the person for the first time. */
  patient(i: number): Promise<string>;
};
export type Team = { doc: Actor; nurse: Actor; therapist: Actor; bc: Actor };

export const key = () => randomUUID();
const MIN = 60_000;
export const wib = (day: string, hhmm: string) => Date.parse(`${day}T${hhmm}:00+07:00`);

/** mulberry32: a small repeatable random series. */
export function series(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { next, chance: (p: number) => next() < p, pick: <T>(xs: readonly T[]): T => xs[Math.floor(next() * xs.length)], int: (lo: number, hi: number) => lo + Math.floor(next() * (hi - lo + 1)) };
}

/** A script yields the minutes until its next step. */
type Steps = AsyncGenerator<number, void>;

/** Things that happen, in the order of the clock. */
export function timeline(to: World["to"]) {
  type Event = { at: number; n: number; run: () => Promise<void> };
  const events: Event[] = [];
  let n = 0;
  const plan = (at: number, run: () => Promise<void>) => {
    events.push({ at, n: n++, run });
  };
  /** `scale`: a morning pressed into the hours that today has had so far. */
  const script = (at: number, steps: Steps, scale = 1) => {
    const step = async (t: number) => {
      const r = await steps.next();
      if (r.done) return;
      const next = t + r.value * MIN * scale;
      plan(next, () => step(next));
    };
    plan(at, () => step(at));
  };
  const run = async () => {
    while (events.length) {
      let first = 0;
      for (let i = 1; i < events.length; i++) if (events[i].at < events[first].at || (events[i].at === events[first].at && events[i].n < events[first].n)) first = i;
      const [e] = events.splice(first, 1);
      await to(e.at);
      await e.run();
    }
  };
  return { plan, script, run };
}

type Complaint = { text: string; chips: SkinChip[]; subjective: string; objective: string; assessment: string };
const COMPLAINTS: readonly Complaint[] = [
  { text: "Kulit kusam dan terasa kering sejak dua minggu", chips: ["kering"], subjective: "Kulit terasa kering dan kusam, tidak nyeri.", objective: "Kulit kering ringan di kedua pipi, tanpa luka.", assessment: "Kulit kering dan kusam." },
  { text: "Jerawat di dagu menjelang haid", chips: ["jerawat_aktif", "berminyak"], subjective: "Jerawat berulang di dagu, kadang nyeri.", objective: "Beberapa papul di dagu, tanpa nodul.", assessment: "Jerawat ringan." },
  { text: "Flek di kedua pipi makin terlihat", chips: ["flek"], subjective: "Flek bertambah gelap bila sering terkena matahari.", objective: "Bercak kecokelatan berbatas tegas di kedua pipi.", assessment: "Flek akibat paparan matahari." },
  { text: "Bekas jerawat belum memudar", chips: ["bekas_jerawat", "kombinasi"], subjective: "Bekas jerawat menetap beberapa bulan.", objective: "Bercak bekas jerawat di pipi, tanpa jerawat aktif.", assessment: "Bekas jerawat." },
  { text: "Garis halus di sekitar mata", chips: ["garis_halus"], subjective: "Garis halus terlihat saat tersenyum.", objective: "Garis halus di sudut mata, elastisitas baik.", assessment: "Garis halus." },
  { text: "Pori-pori terlihat besar di hidung", chips: ["pori_besar", "berminyak"], subjective: "Kulit cepat berminyak di siang hari.", objective: "Pori melebar di hidung dan pipi dalam.", assessment: "Kulit berminyak dengan pori besar." },
];
const ALLERGIES = ["Alergi penisilin, ruam merah", "Alergi udang, gatal", "Alergi asam salisilat, perih"] as const;
const NOTES = [
  "Tindakan berjalan lancar. Kulit sedikit kemerahan, dikompres dingin 10 menit. Pasien nyaman saat pulang.",
  "Area wajah dibersihkan, tindakan sesuai rencana. Tidak ada keluhan selama tindakan.",
  "Tindakan selesai sesuai rencana. Pasien diberi penjelasan perawatan di rumah dan memakai tabir surya.",
] as const;
/** The checks a dispensing asks for: seven, four of a cosmetic (since its product group is recorded, more-office.ts). */
export const allChecks = (d: { checks_needed: readonly (typeof CHECKS)[number][] }) => Object.fromEntries(d.checks_needed.map((c) => [c, true])) as Partial<Record<(typeof CHECKS)[number], boolean>>;

const DOCTOR_ONLY = new Set(["SVC-LASER-PICO", "SVC-LASER-TONE", "SVC-INJ-BOOSTER", "SVC-INJ-FILLER", "SVC-INJ-TOXIN", "SVC-PEEL-BRIGHT", "SVC-PEEL-ACNE", "SVC-KONSUL"]);
/** What a treatment takes from the shelf: asked for by who gives it, issued by the pharmacy, used when the treatment ends. */
const MATERIALS: Record<string, readonly (readonly [string, string])[]> = {
  "SVC-FAC-GLOW": [["MAT-GAUZE", "3"], ["MAT-GEL", "15"]], "SVC-FAC-HYDRA": [["MAT-GAUZE", "3"]], "SVC-FAC-ACNE": [["MAT-GAUZE", "4"]],
  "SVC-PEEL-BRIGHT": [["MAT-GAUZE", "4"]], "SVC-PEEL-ACNE": [["MAT-GAUZE", "4"]], "SVC-RF-LIFT": [["MAT-GEL", "40"]],
  "SVC-LASER-PICO": [["MAT-GAUZE", "2"], ["MAT-GEL", "30"]], "SVC-LASER-TONE": [["MAT-GAUZE", "2"], ["MAT-GEL", "30"]],
  "SVC-INJ-BOOSTER": [["MAT-HA", "2"], ["MAT-GAUZE", "2"]], "SVC-INJ-FILLER": [["MAT-HA", "1"], ["MAT-GAUZE", "2"]], "SVC-INJ-TOXIN": [["MAT-TOXIN", "50"], ["MAT-GAUZE", "2"]],
};
const MINUTES: Record<string, number> = { "SVC-FAC-GLOW": 45, "SVC-FAC-HYDRA": 45, "SVC-FAC-ACNE": 40, "SVC-PEEL-BRIGHT": 30, "SVC-PEEL-ACNE": 25, "SVC-LASER-PICO": 30, "SVC-LASER-TONE": 30, "SVC-INJ-BOOSTER": 30, "SVC-INJ-FILLER": 35, "SVC-INJ-TOXIN": 25, "SVC-RF-LIFT": 40, "SVC-KONSUL": 20 };

export type VisitPlan = {
  patient: number;
  branch: string;
  team: Team;
  service: string;
  product?: string;
  /** Buys this package and uses the first session, or uses a session of the package bought before. */
  buys?: "glow" | "laser" | "peel";
  uses?: "glow" | "laser" | "peel";
  tender: "cash" | "edc" | "transfer" | "qris_manual";
  appointment?: () => string | null;
  room: number;
  promo?: string;
  /** A medicine the doctor prescribes after the treatment. */
  rx?: string;
  /** What the patient answers the doctor before the treatment (ENG-05). */
  told?: SafetyAnswers;
  /** An allergy the doctor corrected during the examination. */
  allergy?: { said: string; corrected: string };
  /** Who gives a treatment that several people may give; otherwise the patient number decides. */
  nurse?: boolean;
  therapist?: boolean;
  /** Stops with the visit still open: after the treatment, or when the product waits for the patient. */
  until?: "finished" | "ordered" | "prepared";
  quick?: boolean;
  /** After the treatment: a letter for the patient (signed, or left as a draft), a control visit asked for, the examination corrected. */
  letter?: "signed" | "draft";
  control?: boolean;
  corrected?: boolean;
};

/** The commands of one visit, one function per step, used by the past weeks and by today's open visits. */
export function visitSteps(w: World, r: ReturnType<typeof series>) {
  const { as } = w;
  const bought = new Map<string, string>(); // `${patient}:${package}` → package id
  const facts = new Set<string>(); // patients whose allergy answer is on file
  const drawer = new Map<string, number>(); // cash taken by branch and day
  const drawerAdd = (branch: string, amount: number) => {
    const at = `${branch}:${new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10)}`;
    drawer.set(at, (drawer.get(at) ?? 0) + amount);
  };
  const cards = new Map<string, number>(); // money taken by card terminal and QRIS that the bank still has to pay out, by branch and method
  let trace = 200_000;
  const tenderOf = (kind: VisitPlan["tender"], amount: number, branch: string): Tender => {
    const no = String(++trace);
    if (kind === "cash") drawerAdd(branch, amount);
    if (kind === "edc" || kind === "qris_manual") cards.set(`${branch}:${kind}`, (cards.get(`${branch}:${kind}`) ?? 0) + amount);
    if (kind === "cash") return { method: "cash", amount, cashTendered: Math.ceil(amount / 50_000) * 50_000 };
    if (kind === "edc") return { method: "edc", amount, details: { card_type: r.pick(["debit", "kredit"]) === "debit" ? "debit" : "credit", bank: r.pick(["Bank Contoh A", "Bank Contoh B", "Bank Contoh C"]), trace: no, approval_code: `DM${no.slice(-4)}` } };
    if (kind === "transfer") return { method: "transfer", amount, details: { bank: r.pick(["Bank Contoh A", "Bank Contoh B", "Bank Contoh C"]), reference: `TRF-DEMO-${no}` } };
    return { method: "qris_manual", amount, details: { reference: `QRIS-DEMO-${no}` } };
  };
  const arrive = async (v: VisitPlan) => {
    const fo = w.fo[v.branch];
    const appointment = v.appointment?.() ?? null;
    if (appointment) return (await as(fo, (db) => checkIn(db, key(), appointment), { branchId: v.branch })).visitId;
    const pid = await w.patient(v.patient);
    return (await as(fo, (db) => walkIn(db, key(), pid, v.branch), { branchId: v.branch })).visitId;
  };
  const intake = async (v: VisitPlan, visitId: string, send = true) => {
    const c = COMPLAINTS[v.patient % COMPLAINTS.length];
    const pid = await w.patient(v.patient);
    const o = { branchId: v.branch };
    const { intakeId } = await as(v.team.bc, (db) => openIntake(db, key(), visitId), o);
    const answers: FactInput[] = facts.has(pid) ? [] : [{ kind: "allergy", value: v.allergy ? v.allergy.said : v.patient % 13 === 5 ? ALLERGIES[v.patient % ALLERGIES.length] : NO_ALLERGY }];
    facts.add(pid);
    const saved = await as(v.team.bc, (db) => saveIntake(db, key(), intakeId, { complaint: c.text, facts: answers, observation: { chips: c.chips, note: null } }), o);
    if (!saved.ok) throw new Error(`demo seed intake refused: ${saved.code}`);
    if (send) await as(v.team.bc, (db) => sendIntake(db, key(), intakeId), o);
    return intakeId;
  };
  const call = async (v: VisitPlan, visitId: string, roomId: string) => {
    const fo = w.fo[v.branch];
    const ticket = await as(fo, async (db) => (await db.query<{ id: string }>(`select id from queue_tickets where visit_id = $1`, [visitId])).rows[0]?.id, { branchId: v.branch });
    if (ticket) await as(fo, (db) => callTicket(db, key(), ticket, roomId), { branchId: v.branch });
  };
  const openVisitExam = async (v: VisitPlan, visitId: string) => (await as(v.team.doc, (db) => startExam(db, key(), visitId), { branchId: v.branch })).examId;
  const carePlan = new Map<number, string>(); // the plan of the patient's last examination: the doctor closes it at the next one
  const examine = async (v: VisitPlan, visitId: string, examId: string, versions: string[], sign = true) => {
    const c = COMPLAINTS[v.patient % COMPLAINTS.length];
    const o = { branchId: v.branch };
    const doc = v.team.doc;
    await as(doc, (db) => saveExam(db, key(), examId, { subjective: c.subjective, objective: c.objective, assessment: c.assessment, plan_note: "Perawatan bertahap, evaluasi pada kunjungan berikutnya." }), o);
    if (v.told) await as(doc, (db) => saveAnswers(db, key(), examId, v.told!), o);
    const before = carePlan.get(v.patient);
    if (before) await as(doc, (db) => closePlan(db, key(), examId, before, "completed"), o);
    const { planId } = await as(doc, (db) => createPlan(db, key(), examId, "Rencana Perawatan", c.assessment), o);
    carePlan.set(v.patient, planId);
    const items: string[] = [];
    for (const ver of versions) items.push((await as(doc, (db) => addPlanItem(db, key(), examId, planId, { stage: 1, catalog_version_id: ver, qty: 1 }), o)).itemId);
    if (sign) {
      const s = await w.stepUp(doc);
      await as(doc, (db) => signRecord(db, key(), examId, s.stepUp), { ...o, session: s.binding });
    }
    return { planId, items };
  };
  const consent = async (v: VisitPlan, visitId: string, planId: string, guardian: string | null) => {
    const o = { branchId: v.branch };
    const text = await as(v.team.doc, (db) => consentText(db, visitId, planId), o);
    await as(v.team.doc, (db) => captureConsent(db, key(), { visitId, planId, ...(guardian ? { signer: "guardian" as const, guardianName: guardian, guardianRelation: "ibu" as const } : { signer: "patient" as const }), expectedHash: text.content_hash, signature: w.signature }), o);
  };
  const select = async (v: VisitPlan, visitId: string, items: SelectionItem[], closing = true) => {
    const who = v.team.bc.staffId;
    return as(v.team.bc, (db) => confirmSelection(db, key(), visitId, { items, guidingBcId: closing ? who : null, closingBcId: closing ? who : null }), { branchId: v.branch });
  };
  const bill = async (v: VisitPlan, visitId: string | null, lines: KasirLine[]) => {
    const o = { branchId: v.branch };
    const pid = await w.patient(v.patient);
    const { invoiceId } = await as(w.fo[v.branch], (db) => openKasirInvoice(db, key(), { patientId: pid, ...(visitId ? { visitId } : {}) }), o);
    const issued = await as(w.fo[v.branch], (db) => issueKasirInvoice(db, key(), invoiceId, lines), o);
    return { invoiceId, total: issued.total };
  };
  const pay = (v: VisitPlan, invoiceId: string, amount: number) => as(w.fo[v.branch], (db) => receivePayment(db, key(), invoiceId, [tenderOf(v.tender, amount, v.branch)]), { branchId: v.branch });
  const attribute = (v: VisitPlan, invoiceId: string) =>
    as(w.fo[v.branch], (db) => attributeSale(db, key(), invoiceId, { closingBcId: v.team.bc.staffId, guidingBcId: v.team.bc.staffId, reason: "BC dipilih saat pembayaran" }), { branchId: v.branch });
  const performer = (v: VisitPlan) => (DOCTOR_ONLY.has(v.service) ? v.team.doc : v.nurse || (!v.therapist && v.patient % 2) ? v.team.nurse : v.team.therapist);
  let treated = 0;
  const start = async (v: VisitPlan, visitId: string, planItemId: string, service = v.service, by = performer(v)) => {
    const o = { branchId: v.branch };
    // Now and then a treatment takes twice the gauze: "Bahan di atas standar" on Aktivitas Mencurigakan (PF-9).
    const twice = MATERIALS[service] !== undefined && ++treated % 25 === 0;
    const lines = (MATERIALS[service] ?? []).map(([code, quantity]) => ({ itemId: w.stock.get(code)!, quantity: twice && code === "MAT-GAUZE" ? String(Number(quantity) * 2) : quantity }));
    let materialRequestId: string | null = null;
    if (lines.length) {
      const { requestId } = await as(by, (db) => requestMaterials(db, key(), { visitId, roomDepotId: w.roomDepot[v.branch], planItemId, lines }), o);
      await as(w.staff.PH, (db) => issueMaterials(db, key(), requestId, { fromDepotId: w.mainDepot[v.branch] }), o);
      materialRequestId = requestId;
    }
    return (await as(by, (db) => startTreatment(db, key(), visitId, { planItemId, performerId: by.staffId, ...(service === "SVC-INF-VIT" && by !== v.team.doc ? { supervisorId: v.team.doc.staffId } : {}), roomId: w.rooms[v.branch].treat[v.room], materialRequestId, identityConfirmed: true }), o)).executionId;
  };
  const finish = async (v: VisitPlan, executionId: string) => {
    // Alat dan setelan of every finished laser at Kemang, so the next session has a last one to compare with (ENG-03).
    if (v.branch === w.b1 && v.service.startsWith("SVC-LASER")) {
      const fields = { panjang_gelombang: "1064", energi: "1.6", spot: "7", frekuensi: "5", tembakan: String(1000 + (v.patient % 5) * 100) };
      await as(performer(v), (db) => recordDeviceLines(db, key(), executionId, w.laser, [{ area: "Seluruh wajah", fields }]), { branchId: v.branch });
    }
    return as(performer(v), (db) => finishTreatment(db, key(), executionId, { outcome: "completed" }), { branchId: v.branch });
  };
  const dispensing = (v: VisitPlan, visitId: string) =>
    as(w.staff.PH, async (db) => (await db.query<{ id: string }>(`select id from dispensings where visit_id = $1 and state in ('queued','prepared') order by queued_at, id`, [visitId])).rows.map((x) => x.id), { branchId: v.branch });
  const prepare = (v: VisitPlan, id: string) => as(w.staff.PH, (db) => prepareDispensing(db, key(), id, w.mainDepot[v.branch]), { branchId: v.branch });
  // As at the counter (0598): dioles atau diminum is answered and the label printed before the seven checks are ticked.
  const hand = (v: VisitPlan, id: string) => as(w.staff.PH, async (db) => {
    const d = await getDispensing(db, id);
    if (d.use_open) await setDispensingUse(db, key(), id, true);
    if (!d.label) await printLabel(db, key(), id);
    return handOver(db, key(), id, { checks: allChecks(d) });
  }, { branchId: v.branch });
  const close = (v: VisitPlan, visitId: string) => as(w.fo[v.branch], (db) => closeVisit(db, key(), visitId), { branchId: v.branch });
  const guide = (v: VisitPlan, planId: string) => as(v.team.bc, (db) => assignGuidingBc(db, key(), planId, v.team.bc.staffId, "BC pendamping utama"), { branchId: v.branch });

  const selectionRow = (v: VisitPlan, selectionId: string, versionId: string) =>
    as(w.staff.PH, async (db) => (await db.query<{ id: string }>(`select id from selection_items where selection_id = $1 and catalog_version_id = $2`, [selectionId, versionId])).rows[0].id, { branchId: v.branch });
  const prescribe = async (v: VisitPlan, visitId: string, code: string) => {
    const o = { branchId: v.branch };
    const { prescriptionId } = await as(v.team.doc, (db) => createPrescription(db, key(), visitId), o);
    await as(v.team.doc, (db) => addPrescriptionItem(db, key(), prescriptionId, { catalogVersionId: w.products.get(code)!.versionId, quantity: "1", signa: "Oles tipis malam hari", externalUse: true, supplyDays: 30 }), o);
    const s = await w.stepUp(v.team.doc);
    await as(v.team.doc, (db) => signPrescription(db, key(), prescriptionId, s.stepUp), { ...o, session: s.binding });
  };
  const noShow = (branch: string, appointmentId: string) => as(w.fo[branch], (db) => markNoShow(db, key(), appointmentId), { branchId: branch });

  /** A treatment is added during the visit and performed before it is billed: the bill becomes a debt of the patient, paid after `collectAfter` minutes or left open. */
  async function* withAddition(v: VisitPlan, extra: string, collectAfter: number | null): Steps {
    const o = { branchId: v.branch };
    const service = w.services.get(v.service)!;
    const added = w.services.get(extra)!;
    const fo = w.fo[v.branch];
    const visitId = await arrive(v);
    yield 5;
    await intake(v, visitId);
    yield 6;
    const examId = await openVisitExam(v, visitId);
    yield 8;
    const { planId, items } = await examine(v, visitId, examId, [service.versionId]);
    await consent(v, visitId, planId, null);
    await select(v, visitId, [{ planItemId: items[0] }]);
    yield 6;
    const first = await bill(v, visitId, [{ itemId: service.itemId, quantity: 1 }]);
    await pay(v, first.invoiceId, first.total);
    await attribute(v, first.invoiceId);
    yield 5;
    const execution = await start(v, visitId, items[0]);
    yield 40;
    await finish(v, execution);
    const { requestId } = await as(v.team.nurse, (db) => createRequest(db, key(), visitId, { kind: "addition", planId, catalogVersionId: added.versionId, stage: 1, qty: 1, reason: "Pasien meminta tambahan tindakan pada kunjungan ini" }), o);
    yield 4;
    const decided = await as(v.team.doc, (db) => decideRequest(db, key(), requestId, true, null), o);
    if (decided.state !== "approved") throw new Error("demo seed: the addition was not approved");
    await consent(v, visitId, planId, null);
    await as(fo, (db) => releaseAddition(db, key(), decided.item_id, fo.staffId), o);
    yield 4;
    const doc = v.team.doc;
    const executionId = await start(v, visitId, decided.item_id, extra, doc);
    yield 25;
    await as(doc, (db) => finishTreatment(db, key(), executionId, { outcome: "completed" }), o);
    yield 3;
    await bill(v, visitId, [{ itemId: added.itemId, quantity: 1, planItemId: decided.item_id }]);
    const debt = await as(fo, (db) => convertToReceivable(db, key(), visitId), o);
    yield 4;
    if (collectAfter === null) return void (await close(v, visitId));
    if (collectAfter > 60) await close(v, visitId);
    yield collectAfter;
    await as(fo, (db) => collectReceivable(db, key(), debt.receivable_id, { method: "cash", amount: added.price, cashTendered: added.price }), o);
    drawerAdd(v.branch, added.price);
    if (collectAfter <= 60) await close(v, visitId);
  }

  /** A whole visit from the door to the street. */
  async function* full(v: VisitPlan): Steps {
    const o = { branchId: v.branch };
    const visitId = await arrive(v);
    yield r.int(3, 9);
    await intake(v, visitId);
    yield r.int(4, 14);
    await call(v, visitId, w.rooms[v.branch].consult);
    yield 2;
    const examId = await openVisitExam(v, visitId);
    yield v.quick ? 3 : r.int(6, 12);
    if (v.allergy) {
      const caution = (await as(v.team.doc, (db) => examSheet(db, visitId), o)).cautions[0];
      await as(v.team.doc, (db) => decideAllergy(db, key(), visitId, caution.fact_id, { decision: "corrected", value: v.allergy!.corrected }, caution.shown), o);
    }
    const service = w.services.get(v.service)!;
    const { planId, items } = await examine(v, visitId, examId, [service.versionId]);
    await guide(v, planId);
    yield 3;
    await consent(v, visitId, planId, w.patients[v.patient].guardian);
    yield 4;
    const product = v.product ? w.products.get(v.product)! : null;
    const chosen: SelectionItem[] = [{ planItemId: items[0] }];
    if (product) chosen.push({ catalogVersionId: product.versionId, quantity: "1" });
    const { selectionId } = await select(v, visitId, chosen);
    yield 3;
    // A course can last longer than its package: the patient then buys the package again, as at the counter.
    const over = v.uses !== undefined && (await as(w.fo[v.branch], async (db) => (await db.query<{ over: boolean }>(`select validity_end <= $2::timestamptz as over from packages where id = $1`, [bought.get(`${v.patient}:${v.uses}`), new Date()])).rows[0]?.over ?? true, o));
    const buys = v.buys ?? (over ? v.uses : undefined);
    if (buys) {
      const p = w.packages[buys];
      const sale = await bill(v, null, [{ itemId: p.itemId, quantity: 1 }]);
      await pay(v, sale.invoiceId, sale.total);
      await attribute(v, sale.invoiceId);
      const pkg = await as(w.fo[v.branch], async (db) => (await db.query<{ id: string }>(`select id from packages where invoice_id = $1`, [sale.invoiceId])).rows[0].id, o);
      bought.set(`${v.patient}:${buys}`, pkg);
    }
    const session = v.buys ?? v.uses;
    const lines: KasirLine[] = [];
    if (session) {
      const pkg = bought.get(`${v.patient}:${session}`)!;
      await as(w.fo[v.branch], (db) => reserveSession(db, key(), pkg, visitId), o);
    } else lines.push({ itemId: service.itemId, quantity: 1, ...(v.promo ? { promoCode: v.promo } : {}) });
    if (product) {
      lines.push({ itemId: product.itemId, quantity: 1, selectionItemId: await selectionRow(v, selectionId, product.versionId) });
    }
    if (lines.length) {
      const b = await bill(v, visitId, lines);
      yield 2;
      await pay(v, b.invoiceId, b.total);
      await attribute(v, b.invoiceId);
    }
    yield r.int(4, 10);
    const execution = await start(v, visitId, items[0]);
    yield v.quick ? 20 : MINUTES[v.service];
    await finish(v, execution);
    if (v.until === "finished") return;
    yield 4;
    const by = performer(v);
    const text = r.pick(NOTES);
    // The nurse and the therapist of the credentials file have no second factor, so their notes stay written and unsigned.
    if (by.canSign) {
      const s = await w.stepUp(by);
      await as(by, (db) => signNote(db, key(), execution, text, s.stepUp), { ...o, session: s.binding });
    } else await as(by, (db) => keepNote(db, key(), execution, text), o);
    if (v.control) await as(by, (db) => askControl(db, key(), execution, new Date(Date.now() + (14 * 24 + 7) * 3_600_000).toISOString().slice(0, 10)), o);
    if (v.corrected) await as(v.team.doc, (db) => correctRecord(db, key(), examId, { plan_note: "Perawatan bertahap, evaluasi dua minggu lagi." }, "Jarak evaluasi belum tertulis"), o);
    if (v.letter) {
      const doc = v.team.doc;
      const { letterId } = await as(doc, (db) => createLetter(db, key(), visitId, w.letter), o);
      const s = v.letter === "signed" ? await w.stepUp(doc) : null;
      if (s) await as(doc, (db) => signLetter(db, key(), letterId, s.stepUp), { ...o, session: s.binding });
    }
    for (const id of await dispensing(v, visitId)) {
      await prepare(v, id);
      yield 4;
      await hand(v, id);
    }
    if (v.rx) {
      await prescribe(v, visitId, v.rx);
      const [id] = await dispensing(v, visitId);
      const b = await bill(v, visitId, [{ itemId: w.products.get(v.rx)!.itemId, quantity: 1, dispensingId: id }]);
      await pay(v, b.invoiceId, b.total);
      if (v.until === "ordered") return;
      await prepare(v, id);
      await as(w.staff.PH, (db) => printLabel(db, key(), id), o);
      if (v.until === "prepared") return;
      await hand(v, id);
    }
    yield 3;
    await close(v, visitId);
    if (r.chance(0.55)) {
      yield r.int(60, 300);
      const score = r.pick([5, 5, 5, 5, 4, 4, 4, 3, 5, 2] as const) as SurveyScore;
      await as(w.staff.CS, (db) => recordSurvey(db, key(), { visitId, score }));
    }
  }
  return { arrive, intake, call, openVisitExam, carePlan, examine, consent, select, bill, pay, attribute, start, finish, dispensing, prepare, hand, close, guide, performer, full, withAddition, selectionRow, noShow, bought, drawer, drawerAdd, cards };
}

// ── The plan of the past weeks ──────────────────────────────────────────────────────────────────────────────────
// Months rise and fall: how many visits the clinic takes in a week, against an ordinary one.
const WEEKS = [0.6, 0.8, 0.95, 0.85, 1.1, 0.95, 1.15, 1.3];
const WEEKDAY = [10, 5, 6, 6, 7, 8, 12]; // Sunday .. Saturday
const TENDERS = ["cash", "cash", "edc", "edc", "edc", "transfer", "qris_manual", "qris_manual"] as const;
const EARLY = ["08:30", "10:10", "11:50"]; // the first team of the day at a branch
const LATE = ["15:10", "16:50", "18:20"];

type Habit = { every: number; visits: ((k: number) => Pick<VisitPlan, "service" | "product" | "buys" | "uses" | "rx">) };
const course = (pkg: "glow" | "laser" | "peel", service: string, sessions: number, product?: string) => (k: number) =>
  k % sessions === 0 ? { service, buys: pkg, ...(product ? { product } : {}) } : { service, uses: pkg };
const HABITS: readonly Habit[] = [
  { every: 8, visits: course("glow", "SVC-FAC-GLOW", 5, "PRD-SUN-50") },
  { every: 20, visits: course("peel", "SVC-PEEL-BRIGHT", 4) },
  { every: 17, visits: course("laser", "SVC-LASER-PICO", 3, "PRD-MASK-HYD") },
  { every: 10, visits: (k) => ({ service: "SVC-FAC-HYDRA", ...(k % 2 ? {} : { product: "PRD-MOIST-C" }) }) },
  { every: 16, visits: (k) => ({ service: k % 2 ? "SVC-INJ-BOOSTER" : "SVC-INJ-TOXIN" }) },
  { every: 9, visits: (k) => ({ service: "SVC-FAC-ACNE", ...(k % 2 ? { product: "PRD-WASH-G" } : { product: "PRD-ACNE-GEL" }), ...(k % 3 ? {} : { rx: "OBT-KLIN" }) }) },
  { every: 9, visits: course("glow", "SVC-FAC-GLOW", 5) },
  { every: 12, visits: (k) => ({ service: k === 0 ? "SVC-KONSUL" : "SVC-LASER-TONE", ...(k ? {} : { product: "PRD-NIACIN", rx: "OBT-TRET" }) }) },
  { every: 10, visits: (k) => ({ service: k % 2 ? "SVC-RF-LIFT" : "SVC-FAC-GLOW", ...(k % 3 ? {} : { product: "PRD-SERUM-C" }) }) },
  { every: 11, visits: (k) => ({ service: k % 2 ? "SVC-PEEL-ACNE" : "SVC-FAC-HYDRA", ...(k % 2 ? { rx: "OBT-KLIN" } : { product: "PRD-RET-NIGHT" }) }) },
];
const MINOR: Habit = { every: 19, visits: (k) => ({ service: "SVC-FAC-ACNE", ...(k ? {} : { product: "PRD-WASH-G" }) }) };

export type Planned = { day: number; time: string; plan: VisitPlan; bookedBefore: number };

/** Which patient comes when: a few new faces every week, the others when their habit says so, as far as the day has room. */
export function planPast(w: World, r: ReturnType<typeof series>, keep: number): Planned[] {
  const out: Planned[] = [];
  const known = w.patients.length - keep;
  const state = w.patients.slice(0, known).map((_, i) => ({ due: -w.days + Math.round((((i * 37) % known) / known) ** 1.7 * (w.days - 6)), seen: 0 }));
  for (let day = -w.days; day < 0; day++) {
    const weekday = new Date(`${w.day(day)}T00:00:00Z`).getUTCDay();
    const room = Math.max(1, Math.round(WEEKDAY[weekday] * WEEKS[Math.floor((day + w.days) / 7) % WEEKS.length] + r.next() - 0.5));
    const free = [w.b1, w.b2].flatMap((branch, b) => [...EARLY.map((time) => ({ branch, time, team: w.teams[b] })), ...LATE.map((time) => ({ branch, time, team: w.teams[1 - b] }))]);
    const waiting = state.map((x, i) => ({ ...x, i })).filter((x) => x.due <= day).sort((a, b) => a.due - b.due || a.i - b.i);
    for (const x of waiting.slice(0, room)) {
      const home = w.patients[x.i].home;
      const other = r.chance(0.08); // now and then at the other branch
      const slots = free.filter((f) => (f.branch === home) !== other);
      if (!slots.length) continue;
      const slot = r.pick(slots);
      free.splice(free.indexOf(slot), 1);
      const habit = w.patients[x.i].guardian ? MINOR : HABITS[x.i % HABITS.length];
      const visit = habit.visits(x.seen);
      const promo = x.seen === 0 && !visit.buys && ["SVC-FAC-GLOW", "SVC-FAC-HYDRA"].includes(visit.service) && r.chance(0.5);
      out.push({
        day, time: slot.time,
        bookedBefore: r.chance(0.6) ? Math.min(r.int(1, 6), day + w.days + 1) : 0,
        plan: { patient: x.i, branch: slot.branch, team: slot.team, room: r.int(0, 1), tender: r.pick(TENDERS), ...visit, ...(promo ? { promo: "GLOWDEMO10" } : {}), ...(day > -12 && visit.service.startsWith("SVC-LASER") ? { control: true } : {}) },
      });
      state[x.i].seen++;
      state[x.i].due = day + habit.every + r.int(-2, 4);
    }
  }
  return out;
}

/** The booked hour of an arrival: the next quarter of an hour at least five minutes later. */
const bookedHour = (arrival: number) => Math.ceil((arrival + 5 * MIN) / (15 * MIN)) * 15 * MIN;

export async function pastWeeks(w: World, more?: (t: ReturnType<typeof timeline>) => void) {
  const r = series(20260);
  const t = timeline(w.to);
  const steps = visitSteps(w, r);
  const planned = planPast(w, r, 3 + GONE);
  const seen = new Set<number>();
  for (const p of planned) {
    if (!seen.has(p.plan.patient) && p.bookedBefore && !p.plan.buys && p.day > -25 && w.guests.length < 4) w.guests.push({ patient: p.plan.patient, branch: p.plan.branch, day: p.day, bookedBefore: p.bookedBefore });
    seen.add(p.plan.patient);
  }
  const office = desk(w, t, steps, planned);
  const count = { visits: 0, appointments: 0, noShow: 0, walkedIn: 0 };

  // An allergy as the patient told it, corrected by the doctor at the first visit.
  const firstVisits = [...seen].map((i) => planned.filter((p) => p.plan.patient === i).reduce((a, p) => (p.day < a.day ? p : a)));
  const told = firstVisits.filter((p) => !w.guests.some((g) => g.patient === p.plan.patient)).sort((a, b) => b.day - a.day)[0];
  if (!told) throw new Error("demo seed: nobody left for the corrected allergy");
  told.plan.allergy = { said: "Alergi antibiotik, ruam", corrected: "Alergi amoksisilin, ruam merah di lengan" };

  // Papers the doctors wrote in the last two weeks.
  const own = planned.filter((p) => p.day > -14 && !w.patients[p.plan.patient].guardian && p.plan.service !== "SVC-KONSUL");
  if (own.length < 4) throw new Error("demo seed: too few visits in the last two weeks");
  own[1].plan.letter = "signed";
  own[2].plan.corrected = true;
  own.at(-1)!.plan.letter = "draft";

  // The cash drawer: opened with change in the morning, counted in the evening; what is above the change goes to the bank twice a week.
  const transit = new Map<string, number>();
  const short = new Set<string>();
  const slip = (title: string) => ({ fileName: "slip-setoran.pdf", content: w.pdf(title) });
  for (const branch of [w.b1, w.b2]) {
    const code = branch === w.b1 ? "KMG" : "MNT";
    const cash = <R>(fn: (db: pg.PoolClient) => Promise<R>) => w.as(w.staff.FIN, fn);
    t.plan(wib(w.day(-w.days), "07:40"), async () => {
      await cash((db) => countPettyCash(db, key(), branch, { counted: 0, start: true }));
      await cash((db) => recordMove(db, key(), branch, { kind: "fill", amount: 2_500_000, date: w.day(-w.days), reference: `KAS-KECIL-${code}-01`, note: "Isi awal kas kecil" }));
    });
    for (let d = -w.days + 28, n = 1; d <= -56; d += 28, n++) // the months before the eight weeks
      t.plan(wib(w.day(d), "10:40"), () => cash(async (db) => void (await recordMove(db, key(), branch, { kind: "fill", amount: 1_500_000, date: w.day(d), reference: `KAS-KECIL-${code}-L${n}`, note: "Tambahan kas kecil" }))));
    t.plan(wib(w.day(-1), "17:30"), async () => {
      const book = Number((await w.owner.query<{ n: string }>(`select petty_cash_book(tenant_id, id) as n from branches where id = $1`, [branch])).rows[0].n);
      await cash((db) => countPettyCash(db, key(), branch, { counted: book }));
    });
    for (let d = -w.days + 2; d < 0; d++) {
      if (![1, 4].includes(new Date(`${w.day(d)}T00:00:00Z`).getUTCDay())) continue;
      t.plan(wib(w.day(d), "10:50"), async () => {
        const amount = transit.get(branch) ?? 0;
        if (!amount) return;
        transit.set(branch, 0);
        await cash((db) => recordMove(db, key(), branch, { kind: "deposit", amount, date: w.day(d), reference: `SETOR-${code}-${w.day(d)}`, receipt: slip(`Bukti setoran ${code} ${w.day(d)}`) }));
      });
    }
  }
  for (let d = -w.days; d < 0; d++)
    for (const branch of [w.b1, w.b2]) {
      const fo = w.fo[branch];
      t.plan(wib(w.day(d), "07:55"), async () => {
        const { shiftId } = await w.as(fo, (db) => openShift(db, key(), { branchId: branch, openingFloat: 500_000 }), { branchId: branch });
        t.plan(wib(w.day(d), "20:50"), async () => {
          // The money in the drawer. Once in each clinic it does not match, on an evening with cash in it: the older one was found and approved,
          // the one of the last days still waits for the manager.
          const taken = steps.drawer.get(`${branch}:${w.day(d)}`) ?? 0;
          const cash = 500_000 + taken;
          const off = short.has(branch) || taken < 100_000 ? 0 : branch === w.b1 && d >= -20 ? 50_000 : branch === w.b2 && d >= -8 ? 20_000 : 0;
          if (off) short.add(branch);
          await w.as(fo, (db) => submitShiftCount(db, key(), shiftId, { countedCash: cash - off, ...(off ? { reason: "Uang kembalian salah hitung" } : { first: true }) }), { branchId: branch });
          if (off && branch === w.b1) await office.decide("cash_shift_variance", branch);
          // A difference is counted again by a second person before the money is divided.
          const toBank = cash - off - 500_000;
          await w.as(off ? w.staff.MGR : fo, (db) => divideCash(db, key(), shiftId, { toBank, toPetty: 0, receivedBy: toBank ? w.staff.FIN.staffId : null, note: null, ...(off ? { countedAgain: cash - off } : {}) }), { branchId: branch });
          transit.set(branch, (transit.get(branch) ?? 0) + toBank);
        });
      });
    }

  for (const p of planned) {
    const arrival = wib(w.day(p.day), p.time) + r.int(0, 6) * MIN;
    let appointment: string | null = null;
    if (p.bookedBefore) {
      t.plan(wib(w.day(p.day - p.bookedBefore), "13:00") + r.int(0, 300) * MIN, async () => {
        const patientId = await w.patient(p.plan.patient);
        const service = w.services.get(p.plan.service)!;
        try {
          const b = await w.as(w.fo[p.plan.branch], (db) =>
            book(db, key(), { branchId: p.plan.branch, patientId, versionId: service.versionId, startsAt: new Date(bookedHour(arrival)), staffId: steps.performer(p.plan).staffId, channel: r.pick(["whatsapp", "whatsapp", "phone", "staff"] as const) }), { branchId: p.plan.branch });
          appointment = b.appointmentId;
          count.appointments++;
        } catch (e) {
          if ((e as { reason?: string }).reason !== "slot_taken") throw e;
          count.walkedIn++; // the hour, the room or the laser was taken: the patient comes without an appointment
        }
      });
    }
    t.script(arrival, steps.full({ ...p.plan, appointment: () => appointment }));
    count.visits++;
  }
  // Hours that were booked and not used: one person a week stays away, another cancels in time.
  const regular = [...seen].filter((i) => !w.patients[i].guardian);
  const used = new Set<number>();
  /** Someone without another visit in the days around `d`, once: a second one would find the first still open or booked. */
  const idle = (d: number, branch: string | null, from = 0, not: ReadonlySet<number> = new Set()) => {
    const i = regular.map((_, k) => regular[(from + k) % regular.length]).find((x) => !used.has(x) && !not.has(x) && (!branch || w.patients[x].home === branch)
      && planned.some((p) => p.plan.patient === x && (branch === null || p.day < d)) && planned.every((p) => p.plan.patient !== x || Math.abs(p.day - d) > 3));
    if (i === undefined) throw new Error(`demo seed: no patient without a visit around day ${d}`);
    used.add(i);
    return i;
  };
  for (let week = 0; week < Math.floor(w.days / 7); week++)
    for (const [k, away] of [true, false].entries()) {
      const d = -w.days + 4 + week * 7 + k * 2;
      if (d >= 0) continue;
      const i = idle(d, null, week * 5 + k * 11 + 1);
      const branch = w.patients[i].home;
      const late = w.teams[branch === w.b1 ? 1 : 0];
      t.plan(wib(w.day(d - 2), "18:40"), async () => {
        const patientId = await w.patient(i);
        const fo = w.fo[branch];
        const versionId = w.services.get("SVC-FAC-HYDRA")!.versionId;
        const free = await w.as(fo, (db) => slots(db, { branchId: branch, versionId, date: w.day(d), staffId: (away ? late.nurse : late.therapist).staffId }), { branchId: branch });
        const s = free.filter((x) => x.startsAt.getTime() < wib(w.day(d), "19:31")).at(-1); // the evening is full: nobody books
        if (!s) return;
        const b = await w.as(fo, (db) => book(db, key(), { branchId: branch, patientId, versionId, startsAt: s.startsAt, staffId: s.staffId, channel: "phone" }), { branchId: branch });
        count.appointments++;
        if (away) t.plan(wib(w.day(d), "20:40"), async () => void (await steps.noShow(branch, b.appointmentId), count.noShow++));
        else t.plan(wib(w.day(d - 1), "11:10"), async () => void (await w.as(fo, (db) => cancelAppointment(db, key(), b.appointmentId, "Pasien ada acara keluarga"), { branchId: branch })));
      });
    }

  // Debts of patients: one old, one of last week, one paid after some days.
  for (const [d, branch, extra, after] of [[-38, w.b1, "SVC-PEEL-BRIGHT", null], [-6, w.b2, "SVC-INJ-TOXIN", null], [-16, w.b1, "SVC-INJ-FILLER", 4 * 24 * 60]] as const) {
    const i = idle(d, branch);
    t.script(wib(w.day(d), "09:20"), steps.withAddition({ patient: i, branch, team: w.teams[branch === w.b1 ? 0 : 1], service: "SVC-FAC-HYDRA", tender: "edc", room: 1 }, extra, after));
    count.visits++;
  }
  // Booked with a deposit, and nobody came: one is settled, one still waits for a decision.
  for (const [d, settled] of [[-9, true], [-1, false]] as const) {
    const i = idle(d, w.b1);
    t.plan(wib(w.day(d - 4), "15:30"), async () => {
      const patientId = await w.patient(i);
      const o = { branchId: w.b1 };
      const versionId = w.services.get("SVC-LASER-PICO")!.versionId;
      const s = (await w.as(w.fo[w.b1], (db) => slots(db, { branchId: w.b1, versionId, date: w.day(d), staffId: null }), o))[0];
      if (!s) throw new Error("demo seed: no hour for the visit with a deposit");
      const b = await w.as(w.fo[w.b1], (db) => book(db, key(), { branchId: w.b1, patientId, versionId, startsAt: s.startsAt, staffId: s.staffId, channel: "whatsapp", hold: true }), o);
      await w.as(w.fo[w.b1], (db) => receiveDeposit(db, key(), b.appointmentId, { method: "transfer", details: { bank: "Bank Contoh A", reference: `TRF-DP-DEMO-${-d}` } }), o);
      count.appointments++;
      if (settled) t.plan(wib(w.day(d), "20:35"), async () => void (await steps.noShow(w.b1, b.appointmentId), count.noShow++));
    });
  }
  // A package paid in parts, with an instalment that was due yesterday; and money put aside for later visits.
  const buyer = idle(-24, w.b1);
  t.plan(wib(w.day(-24), "14:20"), async () => {
    const v: VisitPlan = { patient: buyer, branch: w.b1, team: w.teams[0], service: "SVC-LASER-PICO", tender: "transfer", room: 1 };
    const sale = await steps.bill(v, null, [{ itemId: w.packages.laser.itemId, quantity: 1 }]);
    await steps.pay(v, sale.invoiceId, 1_800_000);
    await steps.attribute(v, sale.invoiceId);
    const packageId = (await w.owner.query<{ id: string }>(`select id from packages where invoice_id = $1`, [sale.invoiceId])).rows[0].id;
    await w.as(w.fo[w.b1], (db) => setInstalmentSchedule(db, key(), { packageId }, [{ dueOn: w.day(-1), amount: 1_500_000 }, { dueOn: w.day(29), amount: 1_500_000 }]), { branchId: w.b1 });
    const saver = await w.patient(regular[2]);
    await w.as(w.fo[w.b1], (db) => topUpBalance(db, key(), saver, null, { method: "transfer", amount: 1_000_000, details: { bank: "Bank Contoh A", reference: "TRF-TOPUP-DEMO-01" } }), { branchId: w.b1 });
  });

  const today = planToday(w, t, steps, office, r, planned);
  // "Facial dan laser sekali datang" (FF-3): two services one after another, two days from now.
  const both = idle(2, w.b1, 0, today.busy);
  t.plan(wib(w.day(-1), "16:20"), async () => {
    const patientId = await w.patient(both);
    const versions = ["SVC-FAC-HYDRA", "SVC-LASER-PICO"].map((x) => w.services.get(x)!.versionId);
    await w.as(w.fo[w.b1], async (db) => {
      const [f] = (await together(db, { branchId: w.b1, wishes: versions.map((versionId) => ({ versionId, staffId: null })), from: w.day(2), to: w.day(2) })).fits;
      if (!f) return; // a full day: nobody books
      await bookTogether(db, key(), { branchId: w.b1, patientId, items: f.parts.map((x) => ({ versionId: versions[x.i], startsAt: x.startsAt, staffId: x.staff[0] })), channel: "whatsapp" });
      count.appointments += 2;
    }, { branchId: w.b1 });
  });
  w.page.push(today.page[0], today.page[1], both, ...today.page.slice(2));
  planHours(w, t); // Datang and Pulang of every shift (PF-1)
  planMoved(w, t); // four patients of the old system (PF-3)
  planGone(w, t); // six who never came back (PF-6)
  planMoreFront(w, t);
  planMoreMoney(w, t);
  planMoreOffice(w, t);
  planEveryState(w, t);
  planEveryOffice(w, t);
  more?.(t); // the console of the KlinikMu team (more-console.ts), on the same clock
  await t.run();
  return { ...count, ...office.out, ...today.out };
}
