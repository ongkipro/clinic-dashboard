// DP Perlu Diputuskan (P07): the desk of this role, and the DP of one visit for its bill pages.
import "server-only";
import { type DeskDeposit, depositDesk } from "../../../../modules/cashier/deposits/outcomes";
import { pageDeposits } from "../../../../modules/payments/payments";
import { frame, UUID } from "../data";

export const loadDesk = () => frame(async (db) => ({ desk: await depositDesk(db, null), paid: await pageDeposits(db) }));
/** The DP of the booking this visit came from: still to be decided, or already moved to the balance on this visit. */
export const loadVisitDeposit = async (visit: string) => {
  if (!UUID.test(visit)) return null;
  const d = await frame(async (db) => {
    const x = (await db.query(`select d.id, d.state, d.amount::float8 as amount, d.decision_code as code, v.branch_id from visits v join booking_deposits d on d.appointment_id = v.appointment_id where v.id = $1`, [visit])).rows[0] as
      { id: string; state: string; amount: number; code: string | null; branch_id: string } | undefined;
    const open = x && (x.state === "held" || x.state === "moved_to_balance") ? (await depositDesk(db, x.branch_id)).deposits.find((r) => r.id === x.id) : undefined;
    return { dp: x ? { state: x.state, amount: x.amount, code: x.code, open: (open ?? null) as DeskDeposit | null } : null };
  });
  return d.kind === "ok" && d.dp ? { ctx: d.ctx, role: d.role, ...d.dp } : null;
};
