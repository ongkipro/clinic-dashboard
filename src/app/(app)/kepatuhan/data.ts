// Server data for Kepatuhan & Pendapat Ahli (UX-58, PR-97). Server only.
import { type RenderedContext, renderedContext } from "../../../modules/org/context/context";
import "server-only";
import type { Role } from "../../../auth/policy";
import { withTenantContext } from "../../../db/rls/context";
import { agreementText, type AgreementText, type EvidenceDecision, type EvidenceFile, type EvidenceStatus, itemDetail, type Proposal, proposalOf, register, type RegisterRow } from "../../../modules/compliance/compliance";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { type PaperHead, paperHead } from "../privasi/head";
import { openChanges, listPapers } from "../../../modules/compliance/papers";
import { PAPER_READERS } from "./dokumen/data";
import { isPast } from "./dokumen/wording";
import { isDue } from "./wording";

// 07 "Compliance register": owner ●, facility head (clinical), finance (tax/accounting),
// Admin Pusat and auditor read.
export const READERS: readonly Role[] = ["owner", "admin_pusat", "auditor", "facility_head", "finance"];

export type RegisterPage =
  | { kind: "redirect"; to: string }
  | { kind: "forbidden"; role?: string }
  // filter: null = Perlu diurus, "semua" = the whole register, else one status. counts: of everything this role reads.
  | { kind: "ok"; rows: RegisterRow[]; filter: string | null; counts: Partial<Record<EvidenceStatus, number>>; due: number; missing: number; holding: number; total: number; papers: PapersDue | null }; // null: this role does not read Dokumen Cabang
export type PapersDue = { past: number; soon: number; report: number };

// What Dokumen Cabang shows in red and amber: a paper that ended or ends within 60 days, and a change of doctor not reported yet.
async function papersDue(db: Parameters<typeof register>[0], branches: ReadonlySet<string> | null): Promise<PapersDue> {
  const mine = <T extends { branchId: string }>(x: T) => !branches || branches.has(x.branchId);
  const left = (await listPapers(db)).filter((p) => mine(p) && !isPast(p) && p.daysLeft !== null && p.daysLeft <= 60).map((p) => p.daysLeft!);
  return { past: left.filter((n) => n < 0).length, soon: left.filter((n) => n >= 0).length, report: (await openChanges(db)).filter(mine).length };
}

const FILTERS = new Set(["semua", "missing", "submitted", "approved", "expired", "rejected", "revoked"]);

export async function loadRegister(status: string | undefined): Promise<RegisterPage> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return rc;
  if (rc.kind === "blocked") return { kind: "forbidden" };
  if (!READERS.includes(rc.active.context.actingRole)) return { kind: "forbidden", role: rc.active.context.actingRole };
  const c = rc.active.context;
  const { rows, papers } = await withTenantContext(await appPool(), c, async (db) => ({
    rows: await register(db),
    papers: PAPER_READERS.includes(c.actingRole) ? await papersDue(db, c.actingRole === "facility_head" ? new Set(rc.active.branches.map((b) => b.id)) : null) : null,
  }));
  const filter = status && FILTERS.has(status) ? status : null;
  const counts: Partial<Record<EvidenceStatus, number>> = {};
  for (const r of rows) counts[r.status] = (counts[r.status] ?? 0) + 1;
  // Who may act on items (Owner all, the facility head clinical, Finance tax) sees their own work first; Admin Pusat and the auditor act on none and see what is due for the clinic.
  const acts = rows.some((r) => r.mayAct);
  const due = rows.filter((r) => isDue(r) && (!acts || r.mayAct));
  const missingRows = rows.filter((r) => r.scope === "tenant" && r.status === "missing" && (!acts || r.mayAct));
  const holding = missingRows.filter((r) => r.gates.includes("clinical_go_live") || r.gates.includes("real_patient_go_live")).length;
  return { kind: "ok", rows: filter === null ? due : filter === "semua" ? rows : rows.filter((r) => r.status === filter), filter, counts, due: due.length, missing: missingRows.length, holding, total: rows.length, papers };
}

export type ItemPage =
  | { kind: "redirect"; to: string }
  | { kind: "forbidden"; role?: string }
  | { kind: "not-found" }
  | { kind: "ok"; row: RegisterRow; others: { key: string; label: string }[]; files: EvidenceFile[]; decisions: EvidenceDecision[]; proposal: Proposal | null; agreement: boolean; ctx: RenderedContext };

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
    return { kind: "ok" as const, row, others, ...detail, proposal, agreement: key === AGREEMENT_KEY && (await agreementText(db)) !== null, ctx: renderedContext(rc.active.context) };
  });
}

export const AGREEMENT_KEY = "processor_agreement_signed";

// The heading of a sample paper (samples.ts): for the readers of the register only.
export async function loadSampleHead(key: string): Promise<{ kind: "redirect"; to: string } | { kind: "forbidden"; role?: string } | { kind: "ok"; head: PaperHead; agreement: AgreementText | null }> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return rc;
  if (rc.kind === "blocked") return { kind: "forbidden" };
  const c = rc.active.context;
  if (!READERS.includes(c.actingRole)) return { kind: "forbidden", role: c.actingRole };
  return withTenantContext(await appPool(), c, async (db) => ({
    kind: "ok" as const, head: await paperHead(db, c.staffId), agreement: key === AGREEMENT_KEY ? await agreementText(db) : null,
  }));
}
