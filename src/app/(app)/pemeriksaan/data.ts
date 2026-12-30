// Pemeriksaan data (UX-8, 19:85–90, PR-10; T-052): the doctor's queue at the active branch and one visit's
// sheet. The clinical readers (doctor, facility head, records officer) only; the database decides.
import { madeChoice, type MadeChoice } from "../../../modules/pharmacy/choices";
import "server-only";
import { type Db, withTenantContext } from "../../../db/rls/context";
import { CommandError } from "../../../lib/command";
import { consentPage } from "../../../modules/clinical/consent/consent";
import { catalogOff, type EarlierList, examEarlier, examQueue, examSheet, type HandOverOptions, handOverOptions, type Queue, type Sheet, withOff } from "../../../modules/clinical/exam/exam";
import type { OffReason } from "../../../modules/clinical/exam/plan-state";
import { type Unsigned, unsignedExams } from "../../../modules/clinical/exam/unsigned";
import { type AllergyAnswer, allergyAnswers, cautionValues } from "../../../modules/clinical/intake/intake";
import { getRecord, type SignedRecord } from "../../../modules/clinical/records/records";
import { commercialCatalog } from "../../../modules/catalog/catalog";
import { type RenderedContext, renderedContext } from "../../../modules/org/context/context";
import { credentialValid } from "../../../modules/org/licences/licences";
import { type PackageLeft, type SessionsLeft, sessionsLeftOrNull } from "../../../modules/packages/sessions-left";
import { getPrescription, type Prescription } from "../../../modules/pharmacy/pharmacy";
import { type SentBack, sentBack } from "../../../modules/pharmacy/pickups";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { isNegated } from "./labels";
import { logFailure } from "../../../lib/log";

export const READERS = new Set(["doctor", "facility_head", "records_officer"]);

export type QueueData =
  | { kind: "redirect"; to: string }
  | { kind: "forbidden"; role?: string } // `role`: the acting role, for the way out on the refusal
  | { kind: "no-branch" }
  // `noAllergy`: the patients whose recorded allergy answers all only say "no" (labels.ts isNegated, as on the sheet); a patient whose answers could
  // not be read is not in it, so the badge stays red.
  // `allergyAnswers`: whether a patient without one was asked (empty when not read).
  // `packages`: sessions left per patient, the doctor only (null: not read). `signs`: the role has a "Belum Ditandatangani" list
  // (every reader since 0248), `unsigned` null when it could not be read. `now`: the database clock the waiting minutes count to.
  | { kind: "ok"; ctx: RenderedContext; queue: Queue; staffId: string; isDoctor: boolean; alsoDoctor: boolean; now: string; noAllergy: Set<string>; allergyAnswers: Map<string, AllergyAnswer>; packages: SessionsLeft | null; signs: boolean; unsigned: Unsigned | null };

export async function loadQueue(): Promise<QueueData> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect", to: rc.to };
  const c = rc.kind === "ok" ? rc.active.context : null;
  if (!c || !READERS.has(c.actingRole)) return { kind: "forbidden", role: c?.actingRole };
  if (!c.activeBranchId) return { kind: "no-branch" };
  return withTenantContext(await appPool(), c, async (db) => {
    const isDoctor = c.actingRole === "doctor";
    const signs = READERS.has(c.actingRole); // the records officer follows up on who still has to sign (0248)
    // The records officer follows up on unsigned records; the queue of today is for the doctor and the facility head (19, Antrean Dokter).
    const queue = c.actingRole === "records_officer" ? { today: "", branch_name: "", visits: [] } : await examQueue(db, c.activeBranchId!);
    const now = (await db.query<{ now: Date }>(`select clock_timestamp() as now`)).rows[0].now.toISOString();
    const noAllergy = await noAllergyOf(db, queue.visits.filter((v) => !v.closed && v.cautions > 0).map((v) => v.patient_id));
    const answers = await answersOf(db, queue.visits.filter((v) => !v.closed && v.cautions === 0).map((v) => v.patient_id));
    const open = queue.visits.filter((v) => !v.closed).map((v) => v.patient_id);
    const packages = !isDoctor ? null : open.length ? await sessionsLeftOrNull(db, open) : new Map<string, PackageLeft[]>();
    const unsigned = signs ? await unsignedOrNull(db, c.activeBranchId!) : null;
    return { kind: "ok" as const, ctx: renderedContext(c), queue, staffId: c.staffId, isDoctor, alsoDoctor: !isDoctor && rc.kind === "ok" && rc.active.roles.includes("doctor"), now, noAllergy, allergyAnswers: answers, packages, signs, unsigned };
  });
}
// The caution reader admits the doctor and the facility head; the records officer's refusal leaves every badge red.
async function noAllergyOf(db: Db, patientIds: string[]): Promise<Set<string>> {
  if (patientIds.length === 0) return new Set();
  await db.query("savepoint queue_cautions");
  try {
    const m = await cautionValues(db, patientIds);
    await db.query("release savepoint queue_cautions");
    return new Set([...m].filter(([, values]) => values.length > 0 && values.every(isNegated)).map(([id]) => id)); // an empty answer is not a "no"
  } catch (e) {
    await db.query("rollback to savepoint queue_cautions");
    if (!(e instanceof CommandError)) logFailure("pemeriksaan: cautions could not be read", e);
    return new Set();
  }
}
async function answersOf(db: Db, patientIds: string[]): Promise<Map<string, AllergyAnswer>> {
  if (!patientIds.length) return new Map();
  await db.query("savepoint queue_answers");
  try {
    const m = await allergyAnswers(db, patientIds);
    await db.query("release savepoint queue_answers");
    return m;
  } catch (e) {
    await db.query("rollback to savepoint queue_answers");
    if (!(e instanceof CommandError)) logFailure("pemeriksaan: allergy answers could not be read", e);
    return new Map();
  }
}
// Under a savepoint: the queue of today still shows when this second list cannot be read.
async function unsignedOrNull(db: Db, branchId: string): Promise<Unsigned | null> {
  await db.query("savepoint queue_unsigned");
  try {
    const r = await unsignedExams(db, branchId);
    await db.query("release savepoint queue_unsigned");
    return r;
  } catch (e) {
    await db.query("rollback to savepoint queue_unsigned");
    if (!(e instanceof CommandError)) logFailure("pemeriksaan: unsigned examinations could not be read", e);
    return null;
  }
}

export type CatalogOption = { versionId: string; name: string; kind: string; category?: string | null; off?: OffReason };
// The consent state per active plan (19:87 "status persetujuan"), from the Persetujuan Tindakan reader (doctor or
// nurse of the branch, audited). Null when the reader refuses or fails: the sheet then omits the line.
export type PlanConsents = Record<string, string> | null;
export type SheetData =
  | { kind: "redirect"; to: string }
  | { kind: "forbidden"; role?: string } // `role`: the acting role, for the way out on the refusal
  | { kind: "not-found" }
  | { kind: "ok"; ctx: RenderedContext; sheet: Sheet; earlier: EarlierList; plannedCategories: string[]; devices: string[]; // `devices`: the device types the planned treatments use
      staffId: string; isDoctor: boolean; alsoDoctor: boolean; catalog: CatalogOption[]; consents: PlanConsents; record: SignedRecord | null;
      prescriptions: SheetRx[] | null; selection: string | null; made: MadeChoice | null; late: boolean; packages: PackageLeft[] | null; role: string; handOver: HandOverOptions | null; unlicensed: boolean };
// The visit's prescriptions for the Resep panel (D-06): `mine` marks the prescriber's own (only they edit or sign).
// `released`: its medicines that may already go out before they are paid (P03), so the button is not offered twice.
export type SheetRx = Prescription & { mine: boolean; released: string[]; stopped: Record<string, string>; sentBack: Record<string, SentBack> }; // `stopped`: why the pharmacist did not hand a medicine over, by dispensing; `sentBack`: what the patient said at the rest or a repeat, by item

// Under a savepoint, as other optional page reads do (`modules/org/staff/staff.ts`): a refusal must not abort the
// sheet's transaction.
async function planConsents(db: Db, visitId: string): Promise<PlanConsents> {
  await db.query("savepoint sheet_consents");
  try {
    const page = await consentPage(db, visitId);
    await db.query("release savepoint sheet_consents");
    return Object.fromEntries(page.plans.map((p) => [p.plan_id, p.consent]));
  } catch (e) {
    await db.query("rollback to savepoint sheet_consents");
    if (e instanceof CommandError) return null;
    throw e;
  }
}
// The signed record with every version and correction (PR-13 "riwayat versi"; audited clinical read), under its own
// savepoint: null when the reader refuses (a suspended tenant's clinical reads), and the sheet still renders.
async function signedRecord(db: Db, examId: string): Promise<SignedRecord | null> {
  await db.query("savepoint sheet_record");
  try {
    const r = await getRecord(db, examId);
    await db.query("release savepoint sheet_record");
    return r;
  } catch (e) {
    await db.query("rollback to savepoint sheet_record");
    if (e instanceof CommandError) return null;
    throw e;
  }
}

// The visit's prescriptions (D-06, doctor only), under their own savepoint: the ids from the table's RLS read
// (prescriptions_read: the clinical readers at their branch), each through prescription_get (one audited clinical
// read). Null when a reader refuses: the sheet then shows the panel as unavailable.
async function visitPrescriptions(db: Db, visitId: string, staffId: string): Promise<SheetRx[] | null> {
  await db.query("savepoint sheet_rx");
  try {
    const rows = (await db.query<{ id: string; prescriber_staff_id: string }>(
      `select id, prescriber_staff_id from prescriptions where visit_id = $1 order by created_at, id`, [visitId])).rows;
    const out: SheetRx[] = [];
    for (const r of rows) out.push({ ...(await getPrescription(db, r.id)), mine: r.prescriber_staff_id === staffId, released: [], stopped: {}, sentBack: {} });
    const waiting = out.flatMap((r) => r.items.flatMap((i) => (i.dispensing ? [i.dispensing.id] : [])));
    if (waiting.length > 0 && (await db.query<{ t: string | null }>(`select to_regclass('public.dispensing_releases') as t`)).rows[0].t) { // before 0232 there is none
      const freed = (await db.query<{ id: string }>(`select dispensing_id as id from dispensing_releases where dispensing_id = any($1::uuid[])`, [waiting])).rows.map((x) => x.id);
      for (const r of out) r.released = freed;
    }
    if (waiting.length > 0) {
      const why = Object.fromEntries((await db.query<{ id: string; why: string }>(`select id, cancel_reason as why from dispensings where id = any($1::uuid[]) and state = 'cancelled' and cancel_reason is not null`, [waiting])).rows.map((x) => [x.id, x.why]));
      for (const r of out) r.stopped = why;
    }
    const back = await sentBack(db, out.flatMap((r) => r.items.map((i) => i.id)));
    for (const r of out) r.sentBack = back;
    await db.query("release savepoint sheet_rx");
    return out;
  } catch (e) {
    await db.query("rollback to savepoint sheet_rx");
    if (e instanceof CommandError) return null;
    throw e;
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export async function loadSheet(visitId: string): Promise<SheetData> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect", to: rc.to };
  const c = rc.kind === "ok" ? rc.active.context : null;
  if (!c || !READERS.has(c.actingRole)) return { kind: "forbidden", role: c?.actingRole };
  if (!UUID.test(visitId)) return { kind: "not-found" };
  try {
    return await withTenantContext(await appPool(), c, async (db) => {
      const sheet = await examSheet(db, visitId);
      const earlier = await examEarlier(db, visitId);
      const isDoctor = c.actingRole === "doctor";
      const off = isDoctor ? await catalogOff(db) : null;
      if (off) sheet.plans = withOff(sheet.plans, off);
      // The plan and map pickers: active catalog versions (no clinical fields; the database checks the kind).
      const catalog = isDoctor
        ? (await commercialCatalog(db)).map((r) => ({ versionId: r.versionId, name: r.name, kind: r.kind, category: r.category, ...(off?.has(r.itemId) ? { off: off.get(r.itemId) } : {}) }))
        : [];
      const planned = sheet.plans.flatMap((p) => p.items.map((i) => i.version_id));
      // Safety follows the version in the plan even after a price change supersedes it in the picker.
      const risks = isDoctor && planned.length > 0
        ? (await db.query<{ category: string | null; code: string | null }>(
          `select distinct v.category, r.code from catalog_versions v
             left join service_resources r on r.tenant_id = v.tenant_id and r.version_id = v.id and r.kind = 'device'
            where v.tenant_id = $1 and v.id = any ($2::uuid[])`, [c.tenantId, planned])).rows : [];
      const plannedCategories = risks.flatMap((r) => r.category ? [r.category] : []);
      const devices = risks.flatMap((r) => r.code ? [r.code] : []);
      const consents = isDoctor && sheet.plans.length > 0 ? await planConsents(db, visitId) : null;
      const record = sheet.examination?.state === "signed" ? await signedRecord(db, sheet.examination.id) : null;
      // Rule 112 (0219): an examination signed after the day of its visit has no correction window at all.
      // Pasal 30(6) (HYG-AUDIT-55, 0169): more than 2x24 h since signing, on the database clock record_correct judges by. Only
      // chooses Koreksi or Tambah Adendum on the sheet; the database decides again.
      const late = sheet.examination?.state === "signed"
        ? sheet.examination.signed_late || (await db.query<{ late: boolean }>(`select clock_timestamp() > $1::timestamptz + interval '48 hours' as late`, [sheet.examination.signed_at])).rows[0].late
        : false;
      // Rule 110 (0219): who may receive the unsigned draft of an open visit; the author, another doctor and the facility head see it.
      const handOver = sheet.examination?.state === "draft" && !sheet.visit.closed && (isDoctor || c.actingRole === "facility_head")
        ? await handOverOptions(db, sheet.examination.id) : null;
      const prescriptions = isDoctor && sheet.examination ? await visitPrescriptions(db, visitId, c.staffId) : null;
      // HYG-AUDIT-22: the visit's selection step (visits_read admits the doctor at the branch; no clinical field), so
      // the examining doctor's Kirim ke Kasir shows only while nothing is chosen yet (the BC's Diskusi Pilihan rule).
      const selection = isDoctor
        ? (await db.query<{ selection: string }>(`select selection from visits where id = $1`, [visitId])).rows[0]?.selection ?? null
        : null;
      // Ubah Pilihan (0615): what this doctor sent, while no BC accompanies the visit (then the BC changes it).
      const made = selection === "done" && !sheet.visit.closed && !sheet.intake && sheet.examination?.author_id === c.staffId ? await madeChoice(db, visitId) : null;
      // The reader's own STR and SIP at this branch, while the examination is still to be made or signed. Only a warning: the room and a hand-over refuse, an examination does not.
      const unlicensed = isDoctor && !sheet.visit.closed && sheet.examination?.state !== "signed" && !!c.activeBranchId && !(await credentialValid(db, c.staffId, c.activeBranchId));
      // The sessions left of the patient's packages (rank 8), the doctor only; null when they could not be read.
      const packages = isDoctor ? await sessionsLeftOrNull(db, [sheet.patient.id]) : null;
      return { kind: "ok" as const, ctx: renderedContext(c), packages: packages && (packages.get(sheet.patient.id) ?? []), sheet, earlier, plannedCategories, devices, staffId: c.staffId, isDoctor, alsoDoctor: !isDoctor && rc.kind === "ok" && rc.active.roles.includes("doctor"), catalog, consents, record, prescriptions, selection, made, late, role: c.actingRole, handOver, unlicensed };
    });
  } catch (e) {
    if (e instanceof CommandError && (e.code === "ERR_NOT_FOUND" || e.code === "ERR_FORBIDDEN")) return { kind: "not-found" };
    throw e;
  }
}
