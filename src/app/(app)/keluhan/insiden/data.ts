// Insiden data (UX-28 ▸ Insiden, PR-82; T-068). The database decides what each role sees: the facility head, owner and
// auditor the register; other reporters their own reports (state, not the investigation). A branch role reads its
// active branch; the owner and auditor pick one (?cabang=).
import "server-only";
import { withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { listBranches } from "../../../../modules/org/branches/branches";
import { type RenderedContext, renderedContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { type ComplaintIncident, complaintIncident, incidentPrefill, type IncidentPrefill, incidentPrint, type IncidentPrint } from "../../../../modules/safety/registers";
import { incidentGet, incidentList, incidentPatientOptions, type IncidentDetail, type IncidentList, type PatientOption } from "../../../../modules/safety/safety";
import { NAMES_PATIENT, PRINTERS, READERS, REPORTERS, WIDE } from "./labels";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type Base = { kind: "redirect"; to: string } | { kind: "forbidden"; role?: string } | { kind: "no-branch" } | { kind: "not-found" };
const notFound = (e: unknown) => e instanceof CommandError && (e.code === "ERR_NOT_FOUND" || e.code === "ERR_FORBIDDEN");

async function context() {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect" as const, to: rc.to };
  const c = rc.kind === "ok" ? rc.active.context : null;
  if (!c || !READERS.has(c.actingRole)) return { kind: "forbidden" as const, role: c?.actingRole };
  return { kind: "ok" as const, c };
}

export type ListData = Base | { kind: "ok"; ctx: RenderedContext; branch: { id: string; name: string }; branches: { id: string; name: string }[]; wide: boolean;
  list: IncidentList };
export async function loadIncidents(cabang: string | undefined): Promise<ListData> {
  const x = await context();
  if (x.kind !== "ok") return x;
  const wide = WIDE.has(x.c.actingRole);
  if (!wide && !x.c.activeBranchId) return { kind: "no-branch" };
  try {
    return await withTenantContext(await appPool(), x.c, async (db) => {
      const all = (await listBranches(db)).map((b) => ({ id: b.id, name: b.name }));
      const branches = wide ? all : all.filter((b) => b.id === x.c.activeBranchId);
      const branch = branches.find((b) => b.id === cabang) ?? branches[0];
      if (!branch) return { kind: "no-branch" as const };
      const list = await incidentList(db, branch.id);
      return { kind: "ok" as const, ctx: renderedContext(x.c), branch, branches, wide, list };
    });
  } catch (e) {
    if (notFound(e)) return { kind: "forbidden" };
    throw e;
  }
}

// Catat Insiden at the reporter's active branch; a clinic-wide role picks the branch (?cabang=). Roles without patients in their work are offered none (17:188).
// `from`: what a stopped treatment (?tindakan=) or a clinical complaint (?keluhan=) fills in; null when it could not be read, and the page says so. `now` is the clinic's time (the picker's WIB).
export type ReportData = Base | { kind: "ok"; ctx: RenderedContext; branch: { id: string; name: string }; patients: PatientOption[]; now: string;
  branches: { id: string; name: string }[]; from?: (IncidentPrefill & { source: { executionId: string } | { complaintId: string }; at: string }) | null };
export async function loadReport(q: { cabang?: string; tindakan?: string; keluhan?: string } = {}): Promise<ReportData> {
  const x = await context();
  if (x.kind !== "ok") return x;
  const { actingRole, activeBranchId } = x.c;
  if (!REPORTERS.has(actingRole)) return { kind: "forbidden", role: actingRole };
  const wide = WIDE.has(actingRole);
  if (!wide && !activeBranchId) return { kind: "no-branch" };
  try {
    return await withTenantContext(await appPool(), x.c, async (db) => {
      const all = (await listBranches(db)).map((b) => ({ id: b.id, name: b.name }));
      const branches = wide ? all : all.filter((b) => b.id === activeBranchId);
      const branch = branches.find((b) => b.id === q.cabang) ?? branches.find((b) => b.id === activeBranchId) ?? branches[0];
      if (!branch) return { kind: "no-branch" as const };
      const patients = NAMES_PATIENT.has(actingRole) ? await incidentPatientOptions(db, branch.id) : [];
      const now = (await db.query(`select to_char(clock_timestamp() at time zone 'Asia/Jakarta', 'YYYY-MM-DD"T"HH24:MI') as now`)).rows[0].now as string;
      const source = UUID.test(q.tindakan ?? "") ? { executionId: q.tindakan! } : UUID.test(q.keluhan ?? "") ? { complaintId: q.keluhan! } : null;
      return { kind: "ok" as const, ctx: renderedContext(x.c), branch, branches, patients, now, ...(source ? { from: await prefill(db, source) } : {}) };
    });
  } catch (e) {
    if (notFound(e)) return { kind: "forbidden" };
    throw e;
  }
}

const wib = (iso: string) => new Date(Date.parse(iso) + 7 * 3_600_000).toISOString().slice(0, 16);
async function prefill(db: Parameters<typeof incidentPrefill>[0], source: { executionId: string } | { complaintId: string }) {
  await db.query("savepoint incident_prefill");
  try {
    const f = await incidentPrefill(db, source);
    return { ...f, source, at: wib(f.at) };
  } catch (e) {
    await db.query("rollback to savepoint incident_prefill");
    if (notFound(e)) return null;
    throw e;
  }
}

// "Catat sebagai insiden?" on a complaint; null for a role or branch the question is not for.
export async function loadQuestion(taskId: string): Promise<{ ctx: RenderedContext; q: ComplaintIncident } | null> {
  const x = await context();
  if (x.kind !== "ok" || !UUID.test(taskId)) return null;
  try {
    return await withTenantContext(await appPool(), x.c, async (db) => ({ ctx: renderedContext(x.c), q: await complaintIncident(db, taskId) }));
  } catch (e) {
    // A second reader never closes the complaint page.
    if (!notFound(e)) console.error("keluhan: reader failed", { reader: "incident", error: e instanceof Error ? e.name : "unknown" });
    return null;
  }
}

// Cetak: the whole incident for the clinic's file, or the version for outside without names (incident_print writes the audit row).
export type PrintData = Base | { kind: "ok"; ctx: RenderedContext; doc: IncidentPrint };
export async function loadPrint(id: string, outside: boolean): Promise<PrintData> {
  const x = await context();
  if (x.kind !== "ok") return x;
  if (!PRINTERS.has(x.c.actingRole)) return { kind: "forbidden", role: x.c.actingRole };
  if (!UUID.test(id)) return { kind: "not-found" };
  try {
    return await withTenantContext(await appPool(), x.c, async (db) => ({ kind: "ok" as const, ctx: renderedContext(x.c), doc: await incidentPrint(db, id, outside) }));
  } catch (e) {
    if (notFound(e)) return { kind: "not-found" };
    throw e;
  }
}

export type DetailData = Base | { kind: "ok"; ctx: RenderedContext; incident: IncidentDetail };
export async function loadIncident(id: string): Promise<DetailData> {
  const x = await context();
  if (x.kind !== "ok") return x;
  if (!UUID.test(id)) return { kind: "not-found" };
  try {
    return await withTenantContext(await appPool(), x.c, async (db) => ({ kind: "ok" as const, ctx: renderedContext(x.c), incident: await incidentGet(db, id) }));
  } catch (e) {
    if (notFound(e)) return { kind: "not-found" };
    throw e;
  }
}
