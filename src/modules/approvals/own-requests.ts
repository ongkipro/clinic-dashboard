// Permintaan Saya (PR-44, 19 §2.16): what the signed-in person asked for and how it ended, over the five places a request with a
// proposer and a decider lives (0200 own_requests, 0384): approvals, clinical requests, role requests, package session swaps, leave asked for oneself. Own rows only,
// in whatever role the person acts now. The proposer is told by the request_approved / request_declined notifications (same migration).
import type pg from "pg";
import { CommandError, type ErrorCode } from "../../lib/command";

export type OwnSource = "approval" | "clinical_request" | "role_request" | "package_substitution" | "leave_request";
export type OwnState = "pending" | "confirming" | "approved" | "declined" | "cancelled"; // confirming: an Owner grant waits for its recipient
export type OwnRequest = {
  id: string; source: OwnSource; kind: string; state: OwnState;
  requestedAt: Date; requestedAs: string; branchId: string | null; branchName: string | null;
  decidedAt: Date | null; decidedAs: string | null; deciderName: string | null; // null while open, and where the row cannot say who (0200)
  reason: string | null; decisionReason: string | null; // approvals and leave; of a clinical request only that its visit closed (0583): the other sources may hold clinical text
  amount: number | null; // rupiah; a swap's difference (> 0 the patient pays, < 0 it goes to the patient's balance)
  about: { setting?: string; item?: string; role?: string; person?: string; patient_id?: string; from?: string | null; to?: string | null;
    invoice?: string | null; invoice_id?: string; receivable_id?: string; leave_from?: string; leave_to?: string } | null; // the bill of a request about money
};
export const OWN_REQUEST_LIMIT = 100;

export async function ownRequests(db: pg.ClientBase, f: { state?: "pending" | "decided"; ids?: string[]; limit?: number } = {}): Promise<{ rows: OwnRequest[]; more: boolean }> {
  const limit = Math.min(f.limit ?? OWN_REQUEST_LIMIT, 200);
  let rows: Record<string, unknown>[];
  try {
    rows = (await db.query(`select * from own_requests($1, $2::uuid[], $3)`, [f.state ?? null, f.ids ?? null, limit + 1])).rows;
  } catch (e) {
    const m = /^(ERR_FORBIDDEN|ERR_INVALID_INPUT):/.exec((e as { message?: string }).message ?? "");
    if (m) throw new CommandError(m[1] as ErrorCode);
    throw e;
  }
  return {
    more: rows.length > limit,
    rows: rows.slice(0, limit).map((r) => ({
      id: r.id, source: r.source, kind: r.kind, state: r.state, requestedAt: r.requested_at, requestedAs: r.requested_as, branchId: r.branch_id, branchName: r.branch_name,
      decidedAt: r.decided_at, decidedAs: r.decided_as, deciderName: r.decider_name, reason: r.reason, decisionReason: r.decision_reason,
      amount: r.amount === null ? null : Number(r.amount), about: r.about,
    }) as OwnRequest),
  };
}
