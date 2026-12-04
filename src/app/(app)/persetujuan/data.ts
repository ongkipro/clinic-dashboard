// Server data for Persetujuan (UX-26, PR-44). Server only.
import { type RenderedContext, renderedContext } from "../../../modules/org/context/context";
import "server-only";
import type { Role } from "../../../auth/policy";
import { withTenantContext } from "../../../db/rls/context";
import { reviewTarget, type ReviewTarget } from "../../../modules/catalog/catalog";
import { CommandError } from "../../../lib/command";
import { getRecord } from "../../../modules/clinical/records/records";
import { APPROVAL_TYPES, decidableTypes, INBOX_READERS, inboxDetail, type InboxDetail, type InboxRow, listInbox, pendingLateCorrections } from "../../../modules/approvals/inbox";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { correctionRows, type DeltaRow } from "./koreksi/delta";

const CATALOG_REVIEWS = new Set(["catalog_clinical_review", "catalog_materials_review"]);

export type InboxPage =
  | { kind: "redirect"; to: string }
  | { kind: "forbidden" }
  | { kind: "ok"; rows: InboxRow[]; more: boolean; type: string | null; types: { key: string; label: string }[]; lateCorrections: number };

export async function loadInbox(type: string | undefined): Promise<InboxPage> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return rc;
  if (rc.kind === "blocked") return { kind: "forbidden" };
  const role: Role = rc.active.context.actingRole;
  if (!INBOX_READERS.includes(role)) return { kind: "forbidden" };
  // A type outside this role's types (or unknown) filters to an empty list.
  const t = type ? type.slice(0, 40) : null;
  const { rows, more, lateCorrections } = await withTenantContext(await appPool(), rc.active.context, async (db) => ({
    ...(await listInbox(db, role, { type: t ?? undefined })),
    lateCorrections: await pendingLateCorrections(db, role),
  }));
  return { kind: "ok", rows, more, type: t, types: decidableTypes(role).map((key) => ({ key, label: APPROVAL_TYPES[key].label })), lateCorrections };
}

export type DetailPage =
  | { kind: "redirect"; to: string }
  | { kind: "forbidden" }
  | { kind: "not-found" }
  | { kind: "ok"; detail: InboxDetail; ctx: RenderedContext; catalog: ReviewTarget | null; correction: CorrectionView | null };

// HYG-AUDIT-22: a late record correction (record_late_correction) shows what it changes. `rows` compare the version the
// correction was written against with the correction (an approved one: the version before it with the version it made).
// "unavailable": this reader may not read the record here (another branch, not a clinical reader, clinical reads
// suspended); the approver then decides nothing until they can see it.
export type CorrectionView =
  | { kind: "ok"; visitId: string; examVersion: number; rows: DeltaRow[]; applied: boolean }
  | { kind: "unavailable" };

type Db = Parameters<Parameters<typeof withTenantContext>[2]>[0];
// The examination through the correction's own row (record_corrections RLS: a clinical reader of its branch), then the
// record through record_get (one audited clinical read), under a savepoint: a refusal must not abort the page.
export async function lateCorrection(db: Db, approvalId: string): Promise<CorrectionView> {
  const exam = (await db.query<{ examination_id: string }>(`select examination_id from record_corrections where approval_id = $1`, [approvalId])).rows[0]?.examination_id;
  if (!exam) return { kind: "unavailable" };
  await db.query("savepoint approval_record");
  try {
    const r = await getRecord(db, exam);
    await db.query("release savepoint approval_record");
    const c = r.corrections.find((x) => x.approval_id === approvalId);
    if (!c) return { kind: "unavailable" };
    const made = r.versions.find((v) => v.approval_id === approvalId);
    if (made) {
      const prior = r.versions.find((v) => v.version === made.version - 1);
      return { kind: "ok", visitId: r.visit_id, examVersion: made.version, rows: correctionRows(prior?.content ?? {}, made.delta ?? c.delta), applied: true };
    }
    const current = r.versions.at(-1);
    return { kind: "ok", visitId: r.visit_id, examVersion: current?.version ?? 1, rows: correctionRows(r.current, c.delta), applied: false };
  } catch (e) {
    await db.query("rollback to savepoint approval_record");
    if (e instanceof CommandError) return { kind: "unavailable" };
    throw e;
  }
}

export async function loadDetail(id: string): Promise<DetailPage> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return rc;
  if (rc.kind === "blocked") return { kind: "forbidden" };
  const { staffId, actingRole: role } = rc.active.context;
  if (!INBOX_READERS.includes(role)) return { kind: "forbidden" };
  const r = await withTenantContext(await appPool(), rc.active.context, async (db) => {
    const detail = await inboxDetail(db, { staffId, role }, id);
    // T-033 review round 1 (P1), T-034: a catalog review shows what it decides.
    const catalog = detail && CATALOG_REVIEWS.has(detail.type) ? await reviewTarget(db, id) : null;
    const correction = detail?.type === "record_late_correction" ? await lateCorrection(db, id) : null;
    return { detail, catalog, correction };
  });
  return r.detail ? { kind: "ok", detail: r.detail, ctx: renderedContext(rc.active.context), catalog: r.catalog, correction: r.correction } : { kind: "not-found" };
}
