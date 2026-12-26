// "Catat Datang" and "Catat Pulang" at the moment they are due (PF-1, 0480): one line above every page from an hour before the own shift until it is recorded, and
// after the shift until the Pulang is there. Only where a branch of the person has a code screen. Streams in after the page; a failed read shows nothing.
import { Clock } from "lucide-react";
import Link from "next/link";
import { withTenantContext } from "../../db/rls/context";
import { logFailure } from "../../lib/log";
import { type MyAttendance, myAttendance } from "../../modules/attendance/attendance";
import { appPool, requestContext } from "../../modules/org/context/store";
import { ReminderLine } from "./attendance-line";

const EARLY = 60 * 60_000;
const at = (d: Date, tz: string) => new Intl.DateTimeFormat("id-ID", { timeZone: tz, hour: "2-digit", minute: "2-digit", hour12: false }).format(d);

/** A day around the clock of every branch. */
const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

/** What is due now, or nothing. A Pulang stands before the next Datang: it is the older one. */
export function dueNow(m: Pick<MyAttendance, "now" | "screens" | "last" | "rows">): string | null {
  if (m.screens === 0) return null;
  const { last, now } = m;
  if (last && !last.left && last.ends && last.ends < now) return `Jam kerja Anda di ${last.branch} selesai pukul ${at(last.ends, last.timezone)}, dan Pulang belum tercatat.`;
  if (last && !last.left) return null;
  const next = m.rows.find((r) => r.starts && r.ends && (r.status === "upcoming" || r.status === "missing") && r.starts.getTime() - now.getTime() <= EARLY && now < r.ends);
  return next ? `Jam kerja Anda di ${next.branch} mulai pukul ${at(next.starts!, next.timezone)}, dan Datang belum tercatat.` : null;
}

export async function AttendanceReminder() {
  let line: string | null;
  try {
    const rc = await requestContext();
    if (rc.kind === "redirect" || rc.kind === "blocked") return null;
    line = dueNow(await withTenantContext(await appPool(), rc.active.context, (db) => myAttendance(db, day(-1), day(1))));
  } catch (e) {
    logFailure("shell: attendance reminder failed", e);
    return null;
  }
  return line === null ? null : (
    <ReminderLine>
      <Clock aria-hidden="true" className="size-4 shrink-0 text-warning" />
      <span className="min-w-0 flex-[1_1_14rem] [overflow-wrap:anywhere]">{line}</span>
      <Link href="/saya/kehadiran" className="inline-flex min-h-[var(--target)] shrink-0 items-center font-medium text-primary no-underline hover:underline">Catat Kehadiran</Link>
    </ReminderLine>
  );
}
