// Salin dari cabang (PF-7, 0541): what another branch of the clinic would add to this one, and the copy of the ticked parts. The database decides: owner and Admin Pusat,
// prices the owner alone; what the branch already has is never changed.
import type pg from "pg";
import { CommandError } from "../../../lib/command";
import { refusals } from "../../refusals";

export class BranchCopyError extends CommandError {}
const { call, command } = refusals(BranchCopyError, new Set(["ERR_FORBIDDEN", "ERR_NOT_FOUND", "ERR_VERSION_CONFLICT", "ERR_INVALID_INPUT", "ERR_TENANT_SUSPENDED", "ERR_IDEMPOTENCY_CONFLICT"]));

export const COPY_PART_IDS = ["hours", "rooms", "services", "prices", "stock"] as const;
export type CopyPart = (typeof COPY_PART_IDS)[number];
/** has: rows of the source; adds: those the branch does not have yet. A part the source has nothing of is absent. */
export type CopySource = { id: string; name: string; parts: Partial<Record<CopyPart, { has: number; adds: number }>> };
export const copyPreview = (db: pg.ClientBase, to: string) => call(async () => (await db.query(`select branch_copy_preview($1) as r`, [to])).rows[0].r as CopySource[]);
export type Copied = Partial<Record<CopyPart, number>>;
export const copyBranch = (db: pg.ClientBase, key: string, i: { to: string; from: string; parts: CopyPart[] }) => {
  const parts = COPY_PART_IDS.filter((p) => i.parts.includes(p));
  return command<Copied>(db, "branch_copy", key, { to: i.to, from: i.from, parts }, `select branch_copy($1, $2, $3::text[]) as r`, [i.to, i.from, parts]);
};
