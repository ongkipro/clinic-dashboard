// What Persetujuan shows for one approval (approval_subject 0196 → subjectView), read as the acting staff member. Checks that no internal
// code, id or setting key is among the words and that the record can be opened (FLOW-01 "no internal code is visible").
import type pg from "pg";
import { expect } from "vitest";
import { type SubjectView, subjectView } from "../../src/app/(app)/persetujuan/subject-model";
import type { Role } from "../../src/auth/policy";
import { approvalSubject } from "../../src/modules/approvals/inbox";

const INTERNAL = /\b[a-z]+_[a-z_]+\b|\bSET-\d+|\bERR_|[0-9a-f]{8}-[0-9a-f]{4}|\bundefined\b|\bnull\b|\bNaN\b|\[object/;
export function noInternal(v: SubjectView): void {
  const { link, amount, ...rest } = v; // amount null: not shown
  expect(JSON.stringify({ ...rest, amount: amount ?? "", link: link?.label }, (_k, x) => x).replace(/"linesLabel"/g, "")).not.toMatch(INTERNAL);
}
export async function shownSubject(db: pg.ClientBase, role: Role, approvalId: string): Promise<SubjectView | null> {
  const s = await approvalSubject(db, approvalId);
  if (!s) return null;
  const a = (await db.query<{ state: "pending" | "approved" | "rejected" | "cancelled"; amount_rupiah: string | null; branch_id: string | null }>(`select state, amount_rupiah, branch_id from approvals where id = $1`, [approvalId])).rows[0];
  const v = subjectView(s, { role, state: a.state, amount: a.amount_rupiah === null ? null : Number(a.amount_rupiah), branchId: a.branch_id });
  if (v) noInternal(v);
  return v;
}
