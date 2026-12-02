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
  | { kind: "ok"; ctx: RenderedContext; sheet: Sheet; staffId: string; isDoctor: boolean; catalog: CatalogOption[]; consents: PlanConsents; record: SignedRecord | null };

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
      return { kind: "ok" as const, ctx: renderedContext(c), sheet, staffId: c.staffId, isDoctor, catalog, consents, record };
    });
  } catch (e) {
    if (e instanceof CommandError && (e.code === "ERR_NOT_FOUND" || e.code === "ERR_FORBIDDEN")) return { kind: "not-found" };
    throw e;
  }
}
