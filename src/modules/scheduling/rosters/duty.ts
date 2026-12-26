// Bertugas hari ini for front office and Central CS (GAPS N02, 0229): who of the branch's roster staff works today, with roles and hours. The
// same people and hours as Jadwal Staf; who is away is said without the kind or the reason, which stay there.
import type pg from "pg";
import type { Role } from "../../../auth/policy";
import { CommandError, type ErrorCode } from "../../../lib/command";

export type OnDuty = { id: string; name: string; roles: Role[]; hours: { starts: string; ends: string }[]; away: boolean; out: { starts: string; ends: string }[] }; // out: cannot work then (0495)

/** Where a person's day stands at a clock time ("HH:MM", the branch's): two shifts of a day are not both on duty at once. `next`: the start still to come. */
export function dutyState(s: Pick<OnDuty, "hours" | "away"> & Partial<Pick<OnDuty, "out">>, now: string): { state: "away" | "out" | "on" | "later" | "over"; next?: string } {
  if (s.away) return { state: "away" };
  const out = s.out?.find((x) => x.starts <= now && now < x.ends);
  if (out) return { state: "out", ...(out.ends === "24:00" ? {} : { next: out.ends }) }; // next: when the person is back
  if (s.hours.some((h) => h.starts <= now && (now < h.ends || h.ends <= h.starts))) return { state: "on" }; // ends at or after midnight
  const next = s.hours.map((h) => h.starts).filter((x) => x > now).sort()[0];
  return next ? { state: "later", next } : { state: "over" };
}

export async function dutyToday(db: pg.ClientBase, branchId: string): Promise<{ today: string; staff: OnDuty[] }> {
  try {
    return (await db.query(`select duty_today($1) as r`, [branchId])).rows[0].r;
  } catch (e) {
    const m = /^(ERR_FORBIDDEN|ERR_NOT_FOUND):/.exec((e as { message?: string }).message ?? "");
    throw m ? new CommandError(m[1] as ErrorCode) : e;
  }
}
