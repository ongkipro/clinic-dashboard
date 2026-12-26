// RATE-5 (RULES-BUILD P24, ACCESS-29): at most 5 exports in 5 minutes for one staff member, over every bulk file. export_allowance (0214) counts
// the export rows of the audit log, which each download writes in its own transaction; a route asks first, in that same transaction.
// It counts by object kind (report, journal, subledger, coretax, payout_batch, tenant_export): a route that writes its own row writes "report".
import type pg from "pg";
import { CommandError } from "../../lib/command";

export async function exportAllowance(db: pg.ClientBase): Promise<void> {
  try {
    await db.query(`select export_allowance()`);
  } catch (e) {
    const m = /^(ERR_RATE_LIMITED|ERR_FORBIDDEN)\b/.exec((e as { message?: string }).message ?? "");
    if (m) throw new CommandError(m[1] as "ERR_RATE_LIMITED");
    throw e;
  }
}
