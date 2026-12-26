// Sesi Salah Tercatat (P18; RULEBOOK no. 37). The database decides who reads: the Kasir readers, and of the treatment room only the person who
// performed the session, the responsible doctor or the facility head of that branch.
import "server-only";
import { withTenantContext } from "../../../../../db/rls/context";
import { CommandError } from "../../../../../lib/command";
import { renderedContext } from "../../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../../modules/org/context/store";
import { reversalsForMe, type ReversalRow, sessionReversal } from "../../../../../modules/packages/reversal";
import { UUID } from "../data";
import { logFailure } from "../../../../../lib/log";

export const ROOM = new Set(["doctor", "nurse", "therapist", "facility_head"]);
export const CASHIER = new Set(["owner", "manager", "fo_cashier", "finance", "auditor"]);
const LISTED = new Set([...ROOM, "owner", "manager", "fo_cashier"]);
const NEED_BRANCH = new Set([...ROOM, "manager", "fo_cashier"]);

// side: the page it is opened from. Each role has one, so its way back leads to a page it may open.
export async function loadReversal(side: "kasir" | "ruang", session: string) {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect" as const, to: rc.to };
  const c = rc.kind === "ok" ? rc.active.context : null;
  if (!c || !(side === "ruang" ? ROOM : CASHIER).has(c.actingRole)) return { kind: "forbidden" as const, role: c?.actingRole };
  if (NEED_BRANCH.has(c.actingRole) && !c.activeBranchId) return { kind: "no-branch" as const };
  if (!UUID.test(session)) return { kind: "not-found" as const };
  try {
    return await withTenantContext(await appPool(), c, async (db) => ({ kind: "ok" as const, ctx: renderedContext(c), role: c.actingRole, x: await sessionReversal(db, session) }));
  } catch (e) {
    if (e instanceof CommandError && (e.code === "ERR_NOT_FOUND" || e.code === "ERR_FORBIDDEN")) return { kind: "not-found" as const };
    throw e;
  }
}
/** What waits for this person; nothing for a role or a moment (no branch chosen) without this work. */
export async function loadReversals(): Promise<{ role: string; rows: ReversalRow[] } | null> {
  const rc = await requestContext();
  const c = rc.kind === "ok" ? rc.active.context : null;
  if (!c || !LISTED.has(c.actingRole) || (NEED_BRANCH.has(c.actingRole) && !c.activeBranchId)) return null;
  try {
    return { role: c.actingRole, rows: await withTenantContext(await appPool(), c, (db) => reversalsForMe(db)) };
  } catch (e) {
    // a card beside another page's work: it stays away, it never takes that page down
    if (!(e instanceof CommandError)) logFailure("koreksi-sesi: list failed", e);
    return null;
  }
}
