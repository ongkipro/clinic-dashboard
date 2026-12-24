// Server data for Kepatuhan & Pendapat Ahli (UX-58, PR-97). Server only.
import { type RenderedContext, renderedContext } from "../../../modules/org/context/context";
import "server-only";
import type { Role } from "../../../auth/policy";
import { withTenantContext } from "../../../db/rls/context";
import { type EvidenceDecision, type EvidenceFile, type EvidenceStatus, itemDetail, type Proposal, proposalOf, register, type RegisterRow } from "../../../modules/compliance/compliance";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { type PaperHead, paperHead } from "../privasi/head";
import { PAPER_READERS } from "./dokumen/data";

// 07 "Compliance register": owner ●, facility head (clinical), finance (tax/accounting),
// Admin Pusat and auditor read.
export const READERS: readonly Role[] = ["owner", "admin_pusat", "auditor", "facility_head", "finance"];

export type RegisterPage =
  | { kind: "redirect"; to: string }
  | { kind: "forbidden"; role?: string }
  | { kind: "ok"; rows: RegisterRow[]; filter: string | null; counts: Partial<Record<EvidenceStatus, number>>; total: number; papers: boolean }; // papers: this role reads Dokumen Cabang

const FILTERS = new Set(["missing", "submitted", "approved", "expired", "rejected", "revoked"]);

export async function loadRegister(status: string | undefined): Promise<RegisterPage> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return rc;
  if (rc.kind === "blocked") return { kind: "forbidden" };
  if (!READERS.includes(rc.active.context.actingRole)) return { kind: "forbidden", role: rc.active.context.actingRole };
  const rows = await withTenantContext(await appPool(), rc.active.context, register);
  const filter = status && FILTERS.has(status) ? status : null;
  const counts: Partial<Record<EvidenceStatus, number>> = {};
  for (const r of rows) counts[r.status] = (counts[r.status] ?? 0) + 1;
  return { kind: "ok", rows: filter ? rows.filter((r) => r.status === filter) : rows, filter, counts, total: rows.length, papers: PAPER_READERS.includes(rc.active.context.actingRole) };
}

export type ItemPage =
  | { kind: "redirect"; to: string }
  | { kind: "forbidden"; role?: string }
  | { kind: "not-found" }
  | { kind: "ok"; row: RegisterRow; others: { key: string; label: string }[]; files: EvidenceFile[]; decisions: EvidenceDecision[]; proposal: Proposal | null; ctx: RenderedContext };

// One obligation by key: tenant items show files and decisions; vendor items status only.
export async function loadItem(key: string): Promise<ItemPage> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return rc;
  if (rc.kind === "blocked") return { kind: "forbidden" };
  if (!READERS.includes(rc.active.context.actingRole)) return { kind: "forbidden", role: rc.active.context.actingRole };
  return withTenantContext(await appPool(), rc.active.context, async (db) => {
    const rows = await register(db);
    const row = rows.find((r) => r.obligationKey === key);
    if (!row) return { kind: "not-found" as const };
    // A feature opens only when all its evidence is approved: what else the features of this item still wait for.
    const others = rows.filter((r) => r !== row && r.status !== "approved" && r.gates.some((g) => row.gates.includes(g))).map((r) => ({ key: r.obligationKey, label: r.label }));
    const detail = row.itemId && row.mayRead ? await itemDetail(db, row.itemId) : { files: [], decisions: [] };
    const proposal = row.scope === "tenant" && row.mayRead ? await proposalOf(db, key) : null;
    return { kind: "ok" as const, row, others, ...detail, proposal, ctx: renderedContext(rc.active.context) };
  });
}

// The heading of a sample paper (samples.ts): for the readers of the register only.
export async function loadSampleHead(): Promise<{ kind: "redirect"; to: string } | { kind: "forbidden"; role?: string } | { kind: "ok"; head: PaperHead }> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return rc;
  if (rc.kind === "blocked") return { kind: "forbidden" };
  const c = rc.active.context;
  if (!READERS.includes(c.actingRole)) return { kind: "forbidden", role: c.actingRole };
  return { kind: "ok", head: await withTenantContext(await appPool(), c, (db) => paperHead(db, c.staffId)) };
}
