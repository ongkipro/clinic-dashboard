// Server loader for /audit/internal (auditor & owner only per 19 §2.14 & nav.ts).
import "server-only";
import { withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { loadAuditInternalIn, parseAuditFilters, type AuditInternalData } from "./data";

export const AUDIT_INTERNAL_ROLES = new Set(["auditor", "owner"]);

export type AuditInternalPageResult =
  | { kind: "redirect"; to: string }
  | { kind: "forbidden"; role?: string }
  | { kind: "not-found"; badPeriod?: boolean } // badPeriod: only the dates are unusable, so the page can say so
  | { kind: "ok"; data: AuditInternalData; header: string }; // header: the branch the header names, "" = Semua Cabang

export async function loadAuditInternalPage(
  sp: Record<string, string | string[] | undefined>,
): Promise<AuditInternalPageResult> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect", to: rc.to };
  const ctx = rc.kind === "ok" ? rc.active.context : null;
  if (!ctx || !AUDIT_INTERNAL_ROLES.has(ctx.actingRole)) return { kind: "forbidden", role: ctx?.actingRole };

  const parsed = parseAuditFilters(sp);
  if (!parsed.ok) return { kind: "not-found", badPeriod: parsed.reason === "bad-date" };

  try {
    const data = await withTenantContext(await appPool(), ctx, (db) =>
      loadAuditInternalIn(db, { ...parsed.filters, branchId: parsed.filters.branchId ?? ctx.activeBranchId ?? null }),
    );
    return { kind: "ok", data, header: ctx.activeBranchId ?? "" };
  } catch (e) {
    if (e instanceof CommandError && e.code === "ERR_FORBIDDEN") return { kind: "forbidden", role: ctx.actingRole };
    if (e instanceof CommandError && e.code === "ERR_NOT_FOUND") return { kind: "not-found" };
    if (e instanceof CommandError && e.code === "ERR_INVALID_INPUT") return { kind: "not-found" };
    throw e;
  }
}
