// Ruang Tindakan data (UX-9, PR-14; T-064). The database decides what the room roles read: today's visits at the
// active branch (with what each start still waits for and the allergy notes) and one visit's treatment view (items, blockers, eligible staff,
// executions, materials).
import "server-only";
import { withTenantContext } from "../../../db/rls/context";
import { CommandError } from "../../../lib/command";
import { type Caution, cautionValues, patientCautions } from "../../../modules/clinical/intake/intake";
import { type VialNotice, vialNotice } from "../../../modules/inventory/vials/vials";
import { type RenderedContext, renderedContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { type PackageLeft, sessionsLeftOrNull } from "../../../modules/packages/sessions-left";
import { getTreatment, roomList, type RoomList, treatmentWaits, type TreatmentView, type Waits } from "../../../modules/treatment/treatment";
import { READERS } from "./labels";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type Base = { kind: "redirect"; to: string } | { kind: "forbidden"; role?: string } | { kind: "no-branch" };

async function context() {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect" as const, to: rc.to };
  const c = rc.kind === "ok" ? rc.active.context : null;
  if (!c || !READERS.has(c.actingRole)) return { kind: "forbidden" as const, role: c?.actingRole };
  if (!c.activeBranchId) return { kind: "no-branch" as const };
  return { kind: "ok" as const, c };
}

// A second reader of a page, under a savepoint: null when it refuses or fails, and the page still shows. The page says what is missing.
type Db = Parameters<Parameters<typeof withTenantContext>[2]>[0];
async function optional<T>(db: Db, reader: string, fn: () => Promise<T>): Promise<T | null> {
  await db.query("savepoint room_optional");
  try {
    const r = await fn();
    await db.query("release savepoint room_optional");
    return r;
  } catch (e) {
    await db.query("rollback to savepoint room_optional");
    if (!(e instanceof CommandError)) console.error("ruang: reader failed", { reader, error: e instanceof Error ? e.name : "unknown" });
    return null;
  }
}

// `waits`: what each start still waits for (null: nobody is called ready, arrival decides). `allergies`: the recorded allergy answers of each open
// visit's patient, by visit (null: not read, the page says so).
export type ListData = Base | { kind: "ok"; list: RoomList; waits: Waits | null; allergies: Map<string, string[]> | null };
export async function loadList(): Promise<ListData> {
  const x = await context();
  if (x.kind !== "ok") return x;
  return withTenantContext(await appPool(), x.c, async (db) => {
    const list = await roomList(db);
    const open = list.visits.filter((v) => !v.closed).map((v) => v.visit_id);
    if (open.length === 0) return { kind: "ok" as const, list, waits: null, allergies: null };
    return { kind: "ok" as const, list, waits: await optional(db, "waits", () => treatmentWaits(db)), allergies: await optional(db, "allergies", () => allergiesOf(db, open)) };
  });
}
// treatment_room_list names no patient id: the visits' own rows (RLS: the branch of the reader) give it to the caution reader.
async function allergiesOf(db: Db, visitIds: string[]): Promise<Map<string, string[]>> {
  const rows = (await db.query<{ id: string; patient_id: string }>(`select id, patient_id from visits where id = any($1::uuid[])`, [visitIds])).rows;
  const values = await cautionValues(db, rows.map((r) => r.patient_id));
  return new Map(rows.map((r) => [r.id, values.get(r.patient_id) ?? []]));
}

// `cautions`: the patient's allergy cautions for the identity check (CLIN-002: the caution reaches the nurse), from the clinical caution reader
// (doctor, nurse, therapist of the branch). Null: the page says the allergies could not be shown, never "none".
// `packages`: sessions left of the patient of an open visit, no price (ACCESS-05). Null: could not be read, and the page says so.
// `vials`: opened vials and tools issued for this visit that another patient already had (STOCK-07); Simpan Hasil refuses them again itself.
export type DetailData = Base | { kind: "not-found" } | { kind: "ok"; ctx: RenderedContext; role: string; staffId: string; view: TreatmentView; cautions: Caution[] | null; packages: PackageLeft[] | null; vials: VialNotice[] };
export async function loadDetail(visitId: string): Promise<DetailData> {
  const x = await context();
  if (x.kind !== "ok") return x;
  if (!UUID.test(visitId)) return { kind: "not-found" };
  try {
    return await withTenantContext(await appPool(), x.c, async (db) => {
      const view = await getTreatment(db, visitId);
      const vials = view.visit.closed ? [] : await optional(db, "vials", () => vialNotice(db, visitId)); // STOCK-07
      const left = view.visit.closed ? new Map<string, PackageLeft[]>() : await sessionsLeftOrNull(db, [view.patient.id]);
      return { kind: "ok" as const, ctx: renderedContext(x.c), role: x.c.actingRole, staffId: x.c.staffId, view, packages: left && (left.get(view.patient.id) ?? []), cautions: await optional(db, "cautions", () => patientCautions(db, view.patient.id)), vials: vials ?? [] };
    });
  } catch (e) {
    if (e instanceof CommandError && (e.code === "ERR_NOT_FOUND" || e.code === "ERR_FORBIDDEN")) return { kind: "not-found" };
    throw e;
  }
}
