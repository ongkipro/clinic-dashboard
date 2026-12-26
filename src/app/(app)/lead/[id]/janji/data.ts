// Buat Janji from a lead (PLAN 23): the lead, the patient step and what the branch offers, for the roles that work leads and may book (central CS
// and the branch manager; a BC hands the booking to them, 07). Read under the caller's RLS.
import "server-only";
import type pg from "pg";
import { withTenantContext } from "../../../../../db/rls/context";
import { CommandError } from "../../../../../lib/command";
import { commercialCatalog } from "../../../../../modules/catalog/catalog";
import { type LeadDetail, leadGet } from "../../../../../modules/crm/leads/leads";
import { listBranches, offeredServices } from "../../../../../modules/org/branches/branches";
import { type RenderedContext, renderedContext } from "../../../../../modules/org/context/context";
import type { ActingContext } from "../../../../../modules/org/identity";
import { appPool, requestContext } from "../../../../../modules/org/context/store";
import { getPatient } from "../../../../../modules/patients/patients";
import { calendar } from "../../../../../modules/scheduling/appointments/appointments";

export const LEAD_BOOKERS = ["central_cs", "manager"];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type Named = { id: string; name: string };
export type JanjiData =
  | { kind: "redirect"; to: string } | { kind: "forbidden"; role?: string } | { kind: "not-found" }
  | { kind: "ok"; ctx: RenderedContext; role: string; lead: LeadDetail; patient: (Named & { mrn: string }) | null; branches: Named[]; branch: Named & { timezone: string };
      today: string; services: { versionId: string; name: string }[]; /** the treatment the lead asks for, when this branch offers it */ wanted: string | null; performers: Named[] };

export async function loadJanji(id: string, q: { pasien?: string; cabang?: string }): Promise<JanjiData> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect", to: rc.to };
  if (rc.kind === "blocked") return { kind: "forbidden" };
  if (!LEAD_BOOKERS.includes(rc.active.context.actingRole)) return { kind: "forbidden", role: rc.active.context.actingRole };
  if (!UUID.test(id)) return { kind: "not-found" };
  const c = rc.active.context;
  try {
    return await withTenantContext(await appPool(), c, (db) => readJanji(db, c, id, q));
  } catch (e) {
    if (e instanceof CommandError && (e.code === "ERR_NOT_FOUND" || e.code === "ERR_FORBIDDEN" || e.code === "ERR_INVALID_INPUT")) return { kind: "not-found" };
    throw e;
  }
}
export async function readJanji(db: pg.ClientBase, c: ActingContext, id: string, q: { pasien?: string; cabang?: string }): Promise<JanjiData> {
  const v = await leadGet(db, id);
  if (!v.can_write) return { kind: "forbidden", role: c.actingRole };
  const lead = v.lead;
  // the lead's branch once it has one, else the active branch, else the one central CS picks (?cabang=)
  const all = await listBranches(db);
  const own = lead.branch_id ?? c.activeBranchId;
  const open = own ? all.filter((b) => b.id === own) : all.filter((b) => !b.closedAt);
  const branch = open.find((b) => b.id === q.cabang) ?? open[0];
  if (!branch) return { kind: "not-found" };
  const pick = lead.patient_id ?? (q.pasien && UUID.test(q.pasien) ? q.pasien : null);
  const p = pick ? await getPatient(db, pick) : null;
  const today = (await db.query(`select to_char(clock_timestamp() at time zone $1, 'YYYY-MM-DD') as d`, [branch.timezone])).rows[0].d as string;
  const offered = new Set(await offeredServices(db, branch.id));
  const services = (await commercialCatalog(db)).filter((r) => r.kind === "service" && offered.has(r.itemId));
  return {
    kind: "ok", ctx: renderedContext(c), role: c.actingRole, lead, patient: p ? { id: lead.patient_id ?? p.id, name: p.fullName, mrn: p.mrn } : null, // the lead's own id: bookLead takes no other, also after a merge
    branches: open.map((b) => ({ id: b.id, name: b.name })), branch: { id: branch.id, name: branch.name, timezone: branch.timezone }, today,
    services: services.map((r) => ({ versionId: r.versionId, name: r.name })), wanted: services.find((r) => r.itemId === lead.wanted_item_id)?.versionId ?? null,
    performers: (await calendar(db, branch.id, today, today)).performers.map((x) => ({ id: x.id, name: x.name })),
  };
}
