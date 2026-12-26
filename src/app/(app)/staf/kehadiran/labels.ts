// Words of Kehadiran, for the pages, the forms and the export (WORDS.md). A plain module.
import type { StatusTone } from "../../../../components/ui/status-badge";
import type { AttendanceRow, Entry, Status } from "../../../../modules/attendance/days";
import { time } from "../../jadwal/labels";

export const READERS: ReadonlySet<string> = new Set(["owner", "admin_pusat", "manager", "finance"]); // attendance_list
export const WRITERS: ReadonlySet<string> = new Set(["owner", "admin_pusat", "manager"]); // attendance_correct, the screens, and the page of one day

export const STATUS: Record<Status, { label: string; tone: StatusTone }> = {
  missing: { label: "Belum datang", tone: "warning" },
  absent: { label: "Tidak hadir", tone: "danger" },
  late: { label: "Terlambat", tone: "warning" },
  present: { label: "Hadir", tone: "success" },
  upcoming: { label: "Belum mulai", tone: "neutral" },
  leave: { label: "Cuti atau izin", tone: "neutral" },
  extra: { label: "Di luar jadwal", tone: "neutral" },
};
/** The order of a day: what somebody must look at stands first. */
export const ORDER: readonly Status[] = ["missing", "absent", "late", "present", "extra", "upcoming", "leave"];
const LEAVE: Record<string, string> = { leave: "Cuti", sick: "Sakit", absent: "Izin" }; // finance reads "away": neither of them
export const statusText = (r: Pick<AttendanceRow, "status" | "late" | "leave">) =>
  r.status === "late" ? `Terlambat ${long(r.late)}` : r.status === "leave" ? LEAVE[r.leave ?? ""] ?? STATUS.leave.label : STATUS[r.status].label;

export const FORGOT = "Lupa Pulang";
/** "7 jam 56 menit"; "0 menit" for nothing. */
export const long = (minutes: number) => [minutes >= 60 && `${Math.floor(minutes / 60)} jam`, (minutes % 60 > 0 || minutes < 60) && `${minutes % 60} menit`].filter(Boolean).join(" ");
export const hours = (r: Pick<AttendanceRow, "starts" | "ends" | "timezone">) => (r.starts && r.ends ? `${time(r.starts, r.timezone)}–${time(r.ends, r.timezone)}` : null);
export const clock = (d: Date | null, tz: string) => (d ? time(d, tz) : null);

const dayTime = (d: Date, tz: string) => new Intl.DateTimeFormat("id-ID", { timeZone: tz, day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false }).format(d); // "21 Des, 18.10"
/** One line of the history of a stay: what it said, and who said it. */
export const entryText = (e: Entry, tz: string, role: (r: string) => string) => {
  const what = e.came ? `Datang ${time(e.came, tz)}${e.left ? `, pulang ${time(e.left, tz)}` : ", belum pulang"}` : "Tidak datang";
  return e.corrected ? `${what}. Dikoreksi ${e.by}${e.as ? ` (${role(e.as)})` : ""} ${dayTime(e.at, tz)}${e.reason ? `: ${e.reason}` : "."}` : `${what}. Dicatat sendiri dengan kode layar.`;
};

export const MONTH = /^20\d{2}-(0[1-9]|1[0-2])$/;
export const monthName = (m: string) => new Intl.DateTimeFormat("id-ID", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${m}-01T00:00:00Z`));
export const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
export const addMonths = (m: string, n: number) => { const d = new Date(`${m}-01T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString().slice(0, 7); };
/** First and last day of a month; the last one never after today, so the reader is asked for no future. */
export const monthDays = (m: string, today: string) => { const last = addDays(`${addMonths(m, 1)}-01`, -1); return { from: `${m}-01`, to: last > today && `${m}-01` <= today ? today : last }; };

/** The status filter of a day; "Hadir" holds the late ones too, as its figure does. */
export const FILTERS: readonly { id: string; label: string; has: (s: Status) => boolean }[] = [
  { id: "semua", label: "Semua", has: () => true },
  { id: "belum", label: "Belum datang", has: (s) => s === "missing" },
  { id: "terlambat", label: "Terlambat", has: (s) => s === "late" },
  { id: "tidak-hadir", label: "Tidak hadir", has: (s) => s === "absent" },
  { id: "hadir", label: "Hadir", has: (s) => s === "present" || s === "late" },
  { id: "luar", label: "Di luar jadwal", has: (s) => s === "extra" },
  { id: "cuti", label: "Cuti atau izin", has: (s) => s === "leave" },
];
