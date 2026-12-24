// Log Audit data (UX-31, PR-51): the module's page model (auditPageFor: log readers, the auditor's masked projection,
// the chain check) plus the staff names the reader may read under the existing staff RLS (owner and facility head read
// every name; records officer and auditor only their own), for the Staf column and filter.
import "server-only";
import { withTenantContext } from "../../../db/rls/context";
import type { AuditFilter, AuditRow } from "../../../modules/audit/audit";
import { auditPageFor } from "../../../modules/audit/log-view";
import { appPool, requestContext } from "../../../modules/org/context/store";

export type LogData =
  | { kind: "redirect"; to: string }
  | { kind: "forbidden"; role?: string }
  | { kind: "ok"; rows: AuditRow[]; chainBrokenAt: number | null; actingRole: string; staff: { id: string; name: string }[] };

export async function loadLog(filter: AuditFilter): Promise<LogData> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect", to: rc.to };
  if (rc.kind === "blocked") return { kind: "forbidden" };
  const c = rc.active.context;
  const pool = await appPool();
  // The auditor sees no object ids (masked projection), so it does not filter by one either.
  const f = c.actingRole === "auditor" ? { ...filter, objectId: undefined } : filter;
  const page = await auditPageFor(pool, rc.accountId, { tenantId: c.tenantId, role: c.actingRole, branchId: c.activeBranchId, filter: f });
  if (page.kind !== "ok") return { ...page, role: c.actingRole };
  const staff = await withTenantContext(pool, c, async (db) =>
    (await db.query<{ id: string; display_name: string | null }>(`select id, display_name from staff order by display_name, id`)).rows
      .filter((s) => s.display_name)
      .map((s) => ({ id: s.id, name: s.display_name! })),
  );
  return { ...page, staff };
}
