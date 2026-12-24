// Bertugas hari ini for front office and Central CS (GAPS N02, 0229): who of the branch's roster staff works today, with roles and hours. The
// same people and hours as Jadwal Staf; who is away is said without the kind or the reason, which stay there.
import type pg from "pg";
import type { Role } from "../../../auth/policy";
import { CommandError, type ErrorCode } from "../../../lib/command";

export type OnDuty = { id: string; name: string; roles: Role[]; hours: { starts: string; ends: string }[]; away: boolean };

export async function dutyToday(db: pg.ClientBase, branchId: string): Promise<{ today: string; staff: OnDuty[] }> {
  try {
    return (await db.query(`select duty_today($1) as r`, [branchId])).rows[0].r;
  } catch (e) {
    const m = /^(ERR_FORBIDDEN|ERR_NOT_FOUND):/.exec((e as { message?: string }).message ?? "");
    throw m ? new CommandError(m[1] as ErrorCode) : e;
  }
}
