// Siapkan & Serahkan data (UX-10, PR-18; T-065). The database decides what the pharmacist reads: the active
// branch's prep list, handover list and one dispensing. Other roles get the permission state (the front office sees
// the dispensing step on VisitTrack only).
import "server-only";
import { withTenantContext } from "../../../db/rls/context";
import { CommandError } from "../../../lib/command";
import { issuedToday, type IssuedToday } from "../../../modules/inventory/materials/issued";
import { issueQueue, type MaterialRequest } from "../../../modules/inventory/materials/materials";
import { type RenderedContext, renderedContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { type PrescriptionCopy, prescriptionCopy } from "../../../modules/pharmacy/copy";
import { type DispensingDetail, type DispensingRow, getDispensing, handoverList, type HandoverList, prepList, type PrepList } from "../../../modules/pharmacy/pharmacy";
import { releaseOptions, type ReleaseOptions } from "../../../modules/pharmacy/product-bill";
import { READERS } from "./labels";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type Base = { kind: "redirect"; to: string } | { kind: "forbidden"; role?: string } | { kind: "no-branch" };

async function context(roles: ReadonlySet<string> = READERS) {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect" as const, to: rc.to };
  const c = rc.kind === "ok" ? rc.active.context : null;
  if (!c || !roles.has(c.actingRole)) return { kind: "forbidden" as const, role: c?.actingRole };
  if (!c.activeBranchId) return { kind: "no-branch" as const };
  return { kind: "ok" as const, c };
}

// HYG-AUDIT-22: the open material requests of the branch (Ruang "Bahan Tambahan" included) from the pharmacist's issue
// queue (material_issue_queue), so every request reaches the pharmacist.
export type PrepData = Base | { kind: "ok"; ctx: RenderedContext; list: PrepList; requests: MaterialRequest[]; issued: IssuedToday[] };
export async function loadPrep(): Promise<PrepData> {
  const x = await context();
  if (x.kind !== "ok") return x;
  return withTenantContext(await appPool(), x.c, async (db) => ({
    kind: "ok" as const, ctx: renderedContext(x.c), list: await prepList(db), requests: (await issueQueue(db)).to_issue, issued: await issuedToday(db),
  }));
}

export type HandoverData = Base | { kind: "ok"; ctx: RenderedContext; list: HandoverList };
export async function loadHandover(): Promise<HandoverData> {
  const x = await context();
  if (x.kind !== "ok") return x;
  return withTenantContext(await appPool(), x.c, async (db) => ({ kind: "ok" as const, ctx: renderedContext(x.c), list: await handoverList(db) }));
}

// The head of the printed label (etiket): the clinic, the branch with its address, and the pharmacist who prints it.
export type LabelHead = { clinic: string; branch: string; address: string | null; pharmacist: string };
// `others`: what else waits for the same patient, so one hand-over leads to the next. `depots`: only while it waits to be prepared, for Siapkan on the page itself.
export type DetailData = Base | { kind: "not-found" } | { kind: "ok"; ctx: RenderedContext; d: DispensingDetail; release: ReleaseOptions | null; depots: PrepList["depots"];
  others: DispensingRow[]; label: LabelHead };
export async function loadDispensing(id: string): Promise<DetailData> {
  const x = await context();
  if (x.kind !== "ok") return x;
  if (!UUID.test(id)) return { kind: "not-found" };
  try {
    return await withTenantContext(await appPool(), x.c, async (db) => {
      const d = await getDispensing(db, id);
      // P03: only a medicine that waits for its money can be let go before it is paid (the read is audited, so it is not made for the others).
      const waits = !!d.prescription && d.release === null && ["not_billed", "partly_billed", "payment_unpaid"].includes(d.blocker ?? "") && (d.state === "queued" || d.state === "prepared");
      const prep = await prepList(db);
      const ready = (await handoverList(db)).prepared;
      const label = (await db.query<LabelHead>(`select t.legal_name as clinic, b.name as branch, b.address, (select s.display_name from staff s where s.id = $2) as pharmacist
        from branches b join tenants t on t.id = b.tenant_id where b.id = $1`, [x.c.activeBranchId, x.c.staffId])).rows[0];
      return { kind: "ok" as const, ctx: renderedContext(x.c), d, release: waits ? await releaseOptions(db, id) : null, depots: d.state === "queued" ? prep.depots : [],
        others: [...ready, ...prep.products].filter((o) => o.id !== id && (d.patient.patient_id ? o.patient.patient_id === d.patient.patient_id : o.patient.visit_id === d.patient.visit_id)), label };
    });
  } catch (e) {
    if (e instanceof CommandError && (e.code === "ERR_NOT_FOUND" || e.code === "ERR_FORBIDDEN")) return { kind: "not-found" };
    throw e;
  }
}

// Salinan Resep (N08): every read is written to the audit log by the database, so only the page itself loads it, never a prefetch.
export type CopyData = Base | { kind: "not-found" } | { kind: "ok"; ctx: RenderedContext; copy: PrescriptionCopy };
/** `doctor`: the print of the doctor who wrote it (P18). */
export async function loadCopy(id: string, by: "pharmacist" | "doctor" = "pharmacist"): Promise<CopyData> {
  const x = await context(new Set([by]));
  if (x.kind !== "ok") return x;
  if (!UUID.test(id)) return { kind: "not-found" };
  try {
    return { kind: "ok", ctx: renderedContext(x.c), copy: await withTenantContext(await appPool(), x.c, (db) => prescriptionCopy(db, id)) };
  } catch (e) {
    if (e instanceof CommandError && (e.code === "ERR_NOT_FOUND" || e.code === "ERR_FORBIDDEN")) return { kind: "not-found" };
    throw e;
  }
}
