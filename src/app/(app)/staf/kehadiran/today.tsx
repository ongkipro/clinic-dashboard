// Today's attendance on Ringkasan Cabang (PF-1): the counts that need somebody, each with the list that holds exactly those rows, and how each person of "Staf hari
// ini" stands. Undefined where the branch has no code screen: nobody can record there, so nothing is said to be missing.
import type pg from "pg";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { attendanceList } from "../../../../modules/attendance/attendance";
import type { AttendanceRow } from "../../../../modules/attendance/days";
import type { Listed } from "../../ringkasan/part";
import { addDays, clock, ORDER, STATUS, statusText } from "./labels";

export type AttendanceToday = { missing: Listed; absent: Listed; forgot: Listed; by: Record<string, Pick<AttendanceRow, "status" | "late" | "leave" | "timezone"> & { came: Date | null }>; href: string };

export async function attendanceAt(db: pg.ClientBase, branchId: string, today: string): Promise<AttendanceToday | undefined> {
  const list = await attendanceList(db, branchId, addDays(today, -7), today);
  if (list.screens.length === 0) return undefined;
  const now = list.rows.filter((r) => r.date === today);
  const page = (q: Record<string, string>) => `/staf/kehadiran?${new URLSearchParams({ cabang: branchId, ...q })}`;
  const by: AttendanceToday["by"] = {};
  // two shifts a day: the one that needs an answer speaks for the person
  for (const r of [...now].sort((a, b) => ORDER.indexOf(b.status) - ORDER.indexOf(a.status))) by[r.staffId] = { status: r.status, late: r.late, leave: r.leave, timezone: r.timezone, came: r.came };
  const count = (s: AttendanceRow["status"]) => now.filter((r) => r.status === s).length;
  return {
    missing: { n: count("missing"), href: page({ status: "belum" }) }, absent: { n: count("absent"), href: page({ status: "tidak-hadir" }) },
    forgot: { n: list.rows.filter((r) => r.forgot && r.date !== today).length, href: `${page({})}#lupa` }, by, href: page({}),
  };
}

/** Beside the hours of a person: a badge for an exception, the hour of Datang for everybody else, nothing before the shift. */
export function AttendanceMark({ of }: { of?: AttendanceToday["by"][string] }) {
  if (!of || of.status === "upcoming" || of.status === "leave") return null;
  return of.status === "present" || of.status === "extra" ? <span className="tabular text-xs text-muted-foreground">{`datang ${clock(of.came, of.timezone)}`}</span>
    : <StatusBadge tone={STATUS[of.status].tone}>{statusText(of)}</StatusBadge>;
}
