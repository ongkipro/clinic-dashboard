// Pemeriksaan data (UX-8, 19:85–90, PR-10; T-052): the doctor's queue at the active branch and one visit's
// sheet. The clinical readers (doctor, facility head, records officer) only; the database decides.
import "server-only";
import { withTenantContext } from "../../../db/rls/context";
import { CommandError } from "../../../lib/command";
import { consentPage } from "../../../modules/clinical/consent/consent";
import { examQueue, examSheet, type Queue, type Sheet } from "../../../modules/clinical/exam/exam";
import { getRecord, type SignedRecord } from "../../../modules/clinical/records/records";
import { commercialCatalog } from "../../../modules/catalog/catalog";
import { type RenderedContext, renderedContext } from "../../../modules/org/context/context";
import { getPrescription, type Prescription } from "../../../modules/pharmacy/pharmacy";
import { appPool, requestContext } from "../../../modules/org/context/store";

const READERS = new Set(["doctor", "facility_head", "records_officer"]);

export type QueueData =
  | { kind: "redirect"; to: string }
  | { kind: "forbidden" }
  | { kind: "no-branch" }
  | { kind: "ok"; ctx: RenderedContext; queue: Queue; staffId: string; isDoctor: boolean };

export async function loadQueue(): Promise<QueueData> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect", to: rc.to };
  const c = rc.kind === "ok" ? rc.active.context : null;
  if (!c || !READERS.has(c.actingRole)) return { kind: "forbidden" };
  if (!c.activeBranchId) return { kind: "no-branch" };
  return withTenantContext(await appPool(), c, async (db) => ({
    kind: "ok" as const, ctx: renderedContext(c), queue: await examQueue(db, c.activeBranchId!), staffId: c.staffId, isDoctor: c.actingRole === "doctor",
  }));
}

export type CatalogOption = { versionId: string; name: string; kind: string };
// The consent state per active plan (19:87 "status persetujuan"), from the Persetujuan Tindakan reader (doctor or
// nurse of the branch, audited). Null when the reader refuses or fails: the sheet then omits the line.
export type PlanConsents = Record<string, string> | null;
export type SheetData =
  | { kind: "redirect"; to: string }
  | { kind: "forbidden" }
  | { kind: "not-found" }
  | { kind: "ok"; ctx: RenderedContext; sheet: Sheet; staffId: string; isDoctor: boolean; catalog: CatalogOption[]; consents: PlanConsents; record: SignedRecord | null;
      prescriptions: SheetRx[] | null; selection: string | null; late: boolean };
// The visit's prescriptions for the Resep panel (D-06): `mine` marks the prescriber's own (only they edit or sign).
export type SheetRx = Prescription & { mine: boolean };

// Under a savepoint, as other optional page reads do (`modules/org/staff/staff.ts`): a refusal must not abort the
// sheet's transaction.
type Db = Parameters<Parameters<typeof withTenantContext>[2]>[0];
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
    for (const r of rows) out.push({ ...(await getPrescription(db, r.id)), mine: r.prescriber_staff_id === staffId });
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
  if (!c || !READERS.has(c.actingRole)) return { kind: "forbidden" };
  if (!UUID.test(visitId)) return { kind: "not-found" };
  try {
    return await withTenantContext(await appPool(), c, async (db) => {
      const sheet = await examSheet(db, visitId);
      const isDoctor = c.actingRole === "doctor";
      // The plan and map pickers: active catalog versions (no clinical fields; the database checks the kind).
      const catalog = isDoctor
        ? (await commercialCatalog(db)).map((r) => ({ versionId: r.versionId, name: r.name, kind: r.kind }))
        : [];
      const consents = isDoctor && sheet.plans.length > 0 ? await planConsents(db, visitId) : null;
      const record = sheet.examination?.state === "signed" ? await signedRecord(db, sheet.examination.id) : null;
      // Pasal 30(6) (HYG-AUDIT-55, 0169): more than 2x24 h since signing, on the database clock record_correct judges by. Only
      // chooses Koreksi or Tambah Adendum on the sheet; the database decides again.
      const late = sheet.examination?.state === "signed"
        ? (await db.query<{ late: boolean }>(`select clock_timestamp() > $1::timestamptz + interval '48 hours' as late`, [sheet.examination.signed_at])).rows[0].late
        : false;
      const prescriptions = isDoctor && sheet.examination ? await visitPrescriptions(db, visitId, c.staffId) : null;
      // HYG-AUDIT-22: the visit's selection step (visits_read admits the doctor at the branch; no clinical field), so
      // the examining doctor's Kirim ke Kasir shows only while nothing is chosen yet (the BC's Diskusi Pilihan rule).
      const selection = isDoctor
        ? (await db.query<{ selection: string }>(`select selection from visits where id = $1`, [visitId])).rows[0]?.selection ?? null
        : null;
      return { kind: "ok" as const, ctx: renderedContext(c), sheet, staffId: c.staffId, isDoctor, catalog, consents, record, prescriptions, selection, late };
    });
  } catch (e) {
    if (e instanceof CommandError && (e.code === "ERR_NOT_FOUND" || e.code === "ERR_FORBIDDEN")) return { kind: "not-found" };
    throw e;
  }
}
