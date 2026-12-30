// Server data for Persetujuan (UX-26, PR-44). Server only.
import { type RenderedContext, renderedContext } from "../../../modules/org/context/context";
import "server-only";
import { cache } from "react";
import type { Role } from "../../../auth/policy";
import { type Db, withTenantContext } from "../../../db/rls/context";
import { reviewTarget, type ReviewTarget } from "../../../modules/catalog/catalog";
import { type ReviewBefore, reviewBefore } from "../../../modules/catalog/service/before-care";
import { CommandError } from "../../../lib/command";
import { getRecord } from "../../../modules/clinical/records/records";
import { APPROVAL_TYPES, type ApprovalSubject, approvalSubject, approvalSubjects, decidableTypes, INBOX_READERS, inboxCounts, inboxDetail, type InboxDetail, type InboxRow, type DecidedRow, listDecided, listInbox, nextInQueue, pendingLateCorrections } from "../../../modules/approvals/inbox";
import { getCount } from "../../../modules/inventory/stock";
import { refundDetail } from "../../../modules/cashier/refunds/refunds";
import { copyTasks } from "../../../modules/privacy/copy-tasks";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { correctionRows, type DeltaRow } from "./koreksi/delta";
import { waitsForNobody } from "./others";
import { subjectTitle, subjectView, type SubjectView } from "./subject-model";

const CATALOG_REVIEWS = new Set(["catalog_clinical_review", "catalog_materials_review"]);

export type InboxPage =
  | { kind: "redirect"; to: string }
  | { kind: "forbidden"; role?: Role }
  // `what`: what a row asks for (subjectTitle), null when only the type is known. `types`: the types with a waiting request, and the chosen one.
  | { kind: "ok"; rows: (InboxRow & { what: string | null })[]; more: boolean; type: string | null; types: { key: string; label: string; count: number }[]; lateCorrections: number;
      copies: number | null }; // patients waiting for a copy at the active branch: the records officer starts here and late corrections ended with 0169, so the page names the work that does come

// What each request asks for, in one line.
async function titles(db: Db, rows: InboxRow[]): Promise<(id: string) => string | null> {
  const subjects = await approvalSubjects(db, rows.filter((r) => !CATALOG_REVIEWS.has(r.type)).map((r) => r.id));
  const items = new Map((await db.query<{ id: string; name: string }>(`select x.id, r.name from unnest($1::uuid[]) as x(id) cross join lateral catalog_review_target(x.id) r`,
    [rows.filter((r) => CATALOG_REVIEWS.has(r.type)).map((r) => r.id)])).rows.map((r) => [r.id, r.name]));
  return (id) => { const s = subjects.get(id); return s ? subjectTitle(s) : items.get(id) ?? null; };
}

// Read once per request: the list and the kinds beside it stand in two parts of the page (layout.tsx).
export const loadInbox = cache(async (type: string | undefined): Promise<InboxPage> => {
  const rc = await requestContext();
  if (rc.kind === "redirect") return rc;
  if (rc.kind === "blocked") return { kind: "forbidden" };
  const role: Role = rc.active.context.actingRole;
  if (!INBOX_READERS.includes(role)) return { kind: "forbidden", role };
  // A type outside this role's types (or unknown) filters to an empty list.
  const t = type ? type.slice(0, 40) : null;
  return withTenantContext(await appPool(), rc.active.context, async (db) => {
    const { rows, more } = await listInbox(db, role, { type: t ?? undefined });
    const counts = await inboxCounts(db, role);
    const what = await titles(db, rows);
    return {
      kind: "ok" as const, more, type: t, lateCorrections: await pendingLateCorrections(db, role),
      copies: role === "records_officer" && rc.active.context.activeBranchId ? (await copyTasks(db)).filter((x) => !x.approved_at).length : null,
      rows: rows.map((r) => ({ ...r, what: what(r.id) })),
      types: decidableTypes(role).filter((key) => counts[key] || key === t).map((key) => ({ key, label: APPROVAL_TYPES[key].label, count: counts[key] ?? 0 })),
    };
  });
});

export type DecidedPage =
  | { kind: "redirect"; to: string }
  | { kind: "forbidden"; role?: Role }
  | { kind: "ok"; rows: (DecidedRow & { what: string | null })[]; more: boolean; month: string; now: string; type: string | null; types: { key: string; label: string }[] };
// The part Diputuskan: one month, this one until another is chosen.
export async function loadDecided(month: unknown, type: unknown): Promise<DecidedPage> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return rc;
  const role = rc.kind === "ok" ? rc.active.context.actingRole : undefined;
  if (rc.kind === "blocked" || !role || !INBOX_READERS.includes(role)) return { kind: "forbidden", role };
  const now = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" }).slice(0, 7);
  const m = typeof month === "string" && /^20\d\d-(0[1-9]|1[0-2])$/.test(month) && month <= now ? month : now;
  const types = decidableTypes(role);
  const t = typeof type === "string" && types.includes(type) ? type : null;
  return withTenantContext(await appPool(), rc.active.context, async (db) => {
    const { rows, more } = await listDecided(db, role, { month: m, type: t ?? undefined });
    const what = await titles(db, rows);
    return { kind: "ok" as const, rows: rows.map((r) => ({ ...r, what: what(r.id) })), more, month: m, now, type: t, types: types.map((key) => ({ key, label: APPROVAL_TYPES[key].label })) };
  });
}

/** A counted batch that differs and has no reason yet: whoever approves the count names it (AU-goods-14). */
export type CountLineOpen = { id: string; label: string };
export type DetailPage =
  | { kind: "redirect"; to: string }
  | { kind: "forbidden"; role?: Role }
  | { kind: "not-found" }
  | { kind: "ok"; detail: InboxDetail; ctx: RenderedContext; catalog: ReviewTarget | null; before: ReviewBefore | null; correction: CorrectionView | null; subject: SubjectView | null; counted: boolean; causes: CountLineOpen[]; queue: QueueView; nobody: boolean };

// The queue around the open request: how many others wait for this person, the next one, and the request decided just before (?selesai=).
export type QueueView = { waiting: number; next: string | null; done: { id: string; label: string; approved: boolean } | null };

// HYG-AUDIT-22: a late record correction (record_late_correction) shows what it changes. `rows` compare the version the
// correction was written against with the correction (an approved one: the version before it with the version it made).
// "unavailable": this reader may not read the record here (another branch, not a clinical reader, clinical reads
// suspended); the approver then decides nothing until they can see it.
export type CorrectionView =
  | { kind: "ok"; visitId: string; examVersion: number; rows: DeltaRow[]; applied: boolean }
  | { kind: "unavailable" };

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

export async function loadDetail(id: string, doneId?: string): Promise<DetailPage> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return rc;
  if (rc.kind === "blocked") return { kind: "forbidden" };
  const { staffId, actingRole: role } = rc.active.context;
  if (!INBOX_READERS.includes(role)) return { kind: "forbidden", role };
  const r = await withTenantContext(await appPool(), rc.active.context, async (db) => {
    const detail = await inboxDetail(db, { staffId, role }, id);
    if (!detail) return null;
    // T-033 review round 1 (P1), T-034: a catalog review shows what it decides.
    const catalog = CATALOG_REVIEWS.has(detail.type) ? await reviewTarget(db, id) : null;
    const before = catalog && detail.type === "catalog_clinical_review" ? await reviewBefore(db, id) : null;
    const correction = detail.type === "record_late_correction" ? await lateCorrection(db, id) : null;
    const s: ApprovalSubject | null = catalog || correction?.kind === "ok" ? null : await approvalSubject(db, id);
    // no cash in it: by transfer, or back through a paylater provider (q-market-4) or a voucher platform (MF-6)
    if (s?.kind === "refund" && s.refund_id && (s.cash === 0 || ["undelivered", "goodwill", "harm", "returned"].includes(s.type ?? "")) && ["owner", "manager"].includes(role)) ({ by_paylater: s.by_paylater, provider_method: s.provider_method, in_doubt: s.in_doubt, unused: s.unused } = await refundDetail(db, s.refund_id));
    const subject = s && subjectView(s, { role, state: detail.state, amount: detail.amountRupiah, branchId: detail.branchId });
    const counted = s?.kind === "stock_count" && s.counter; // whoever counted never decides the count (STOCK-13)
    const count = s?.kind === "stock_count" && !s.hidden && !counted && detail.blocked === null ? await getCount(db, s.count_id) : null;
    const causes = (count?.lines ?? []).filter((l) => l.difference && !l.note).map((l) => ({ id: l.id, label: `${l.name}, batch ${l.batch_no}${l.depot ? `, ${l.depot}` : ""}` }));
    const { rows } = await listInbox(db, role);
    const done = doneId && doneId !== id ? await inboxDetail(db, { staffId, role }, doneId) : null;
    const queue: QueueView = { waiting: rows.filter((r) => !r.own && r.id !== id).length, next: nextInQueue(rows, detail),
      done: done && (done.state === "approved" || done.state === "rejected") ? { id: done.id, label: done.typeLabel, approved: done.state === "approved" } : null };
    const nobody = detail.blocked === "own-request" || detail.blocked === "own-transfer"
      ? await waitsForNobody(db, detail, { staffId, role })
      : false;
    return { detail, catalog, before, correction, subject, counted, causes, queue, nobody };
  });
  return r ? { kind: "ok", ctx: renderedContext(rc.active.context), ...r } : { kind: "not-found" };
}
