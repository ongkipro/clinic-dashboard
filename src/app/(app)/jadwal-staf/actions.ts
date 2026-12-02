"use server";
// Jadwal Staf actions (UX-33, PR-48, T-043): save the week, add or cancel leave. Each refuses a form
// rendered in another context first (HYG-009 B2-1); the database decides authority and validation. The
// grid posts the staff it shows (staff=<id>, repeated) and one cell per staff and day:
// s_<staffId>_<date>_starts / _ends and optional _bstart / _bend.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { withTenantContext } from "../../../db/rls/context";
import { CommandError } from "../../../lib/command";
import { STALE_CONTEXT, staleContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { calendar } from "../../../modules/scheduling/appointments/appointments";
import { addLeave, cancelLeave, type LeaveKind, type ShiftRow, setWeek } from "../../../modules/scheduling/rosters/rosters";

// `conflicts`: on appointment_conflict, the live appointments of the staff and days in the form (UX-33 "list the affected appointments").
export type Conflict = { id: string; day: string; time: string; patient: string; service: string; staff: string; href: string };
export type JadwalState = { error?: string; ok?: string; values?: Record<string, string>; n?: number; conflicts?: Conflict[] };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Peran Anda tidak dapat mengubah jadwal ini.",
  ERR_NOT_FOUND: "Cabang atau data tidak ditemukan. Muat ulang halaman.",
  ERR_VERSION_CONFLICT: "Data sudah berubah. Muat ulang halaman.",
  ERR_INVALID_INPUT: "Periksa kembali isian.",
  appointment_conflict: "Jadwal bentrok dengan janji temu yang sudah dipesan. Pindahkan atau batalkan janji ini dulu:",
  shift_overlap: "Staf ini sudah terjadwal di jam yang sama (di cabang ini atau cabang lain).",
  break_outside_shift: "Istirahat harus berada di dalam jam kerja hari itu.",
  break_overlap: "Jam istirahat saling bertumpuk.",
  staff_shifts_range_check: "Jam selesai harus setelah jam mulai.",
  shift_past: "Hari yang sudah lewat tidak dapat diubah.",
  outside_week: "Tanggal di luar minggu yang dibuka.",
  staff_not_at_branch: "Staf tidak ditugaskan di cabang ini.",
  staff_not_listed: "Data jadwal tidak cocok dengan daftar staf. Muat ulang halaman.",
  staff: "Daftar staf tidak valid. Muat ulang halaman.",
  rows: "Pilih jam mulai dan selesai, misalnya 09.00–17.00.",
  week: "Minggu tidak valid. Muat ulang halaman.",
  leave_past: "Cuti tidak boleh dimulai sebelum hari ini (zona waktu cabang).",
  leave_cancelled: "Cuti ini sudah dibatalkan.",
  dates: "Tanggal selesai harus sama atau setelah tanggal mulai.",
  kind: "Pilih jenis ketidakhadiran.",
  reason: "Tulis alasan (minimal 3 huruf).",
};
const str = (f: FormData, k: string) => (typeof f.get(k) === "string" ? (f.get(k) as string).trim() : "");
const keep = (f: FormData) => Object.fromEntries([...f.entries()].filter(([k, v]) => typeof v === "string" && !k.startsWith("ctx_") && !k.startsWith("$"))) as Record<string, string>;
const done = (prev: JadwalState, s: JadwalState): JadwalState => ({ ...s, n: (prev.n ?? 0) + 1 });

type Db = Parameters<Parameters<typeof withTenantContext>[2]>[0];
// The scope of a refused save: the branch, the staff and the days it touched (to name the appointments that clash).
type Scope = { branch: string; staff: string[]; from: string; to: string };
const ZONE: Record<string, string> = { "Asia/Jakarta": "WIB", "Asia/Makassar": "WITA", "Asia/Jayapura": "WIT" };
// The live appointments of those staff on those days, through the calendar reader the three roster writers may call (appointments_window).
async function conflictsOf(db: Db, s: Scope): Promise<Conflict[]> {
  const tz = ((await db.query(`select timezone from branches where id = $1`, [s.branch])).rows[0]?.timezone as string | undefined) ?? "Asia/Jakarta";
  const clock = new Intl.DateTimeFormat("id-ID", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: tz });
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: tz });
  const label = new Intl.DateTimeFormat("id-ID", { weekday: "short", day: "numeric", month: "short", timeZone: tz });
  return (await calendar(db, s.branch, s.from, s.to)).appointments
    .filter((a) => s.staff.includes(a.performerId) && ["held", "booked", "confirmed", "arrived"].includes(a.state))
    .slice(0, 20)
    .map((a) => ({ id: a.id, day: label.format(a.startsAt), time: `${clock.format(a.startsAt)}–${clock.format(a.endsAt)} ${ZONE[tz] ?? ""}`.trim(),
      patient: a.patientName, service: a.serviceName, staff: a.performerName,
      href: `/jadwal?${new URLSearchParams({ cabang: s.branch, tampilan: "hari", tanggal: day.format(a.startsAt) })}` }));
}

async function run(prev: JadwalState, f: FormData, work: (db: Db) => Promise<unknown>, ok: string, scope?: Scope): Promise<JadwalState> {
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return done(prev, { error: COPY.ERR_FORBIDDEN, values: keep(f) });
  if (staleContext(f, rc.active.context)) return done(prev, { error: STALE_CONTEXT, values: keep(f) });
  try {
    await withTenantContext(await appPool(), rc.active.context, work);
  } catch (e) {
    if (e instanceof CommandError) {
      const r = (e as { reason?: string }).reason ?? "";
      let conflicts: Conflict[] | undefined;
      if (r === "appointment_conflict" && scope) {
        // a second, read-only transaction (the refused one rolled back); a failed read only leaves the list out
        conflicts = await withTenantContext(await appPool(), rc.active.context, (db) => conflictsOf(db, scope)).catch(() => undefined);
      }
      return done(prev, { error: COPY[r] ?? COPY[e.code] ?? COPY.ERR_FORBIDDEN, values: keep(f), ...(conflicts ? { conflicts } : {}) });
    }
    console.error("jadwal-staf: save failed", { error: e instanceof Error ? e.name : "unknown" });
    return done(prev, { error: "Perubahan belum pasti tersimpan. Muat ulang untuk melihat keadaannya.", values: keep(f) });
  }
  revalidatePath("/jadwal-staf");
  // Success: the page reloads from the database; no values are carried (the fields remount from data).
  return done(prev, { ok });
}

const CELL = /^s_([0-9a-f-]{36})_(\d{4}-\d{2}-\d{2})_(starts|ends|bstart|bend)$/i;
// The grid's cells as roster rows: a work shift when both times are set, a break when both break times are.
function weekRows(f: FormData): ShiftRow[] {
  const cells = new Map<string, Record<string, string>>();
  for (const [k, v] of f.entries()) {
    const m = CELL.exec(k);
    if (!m || typeof v !== "string" || !v.trim()) continue;
    const key = `${m[1]}|${m[2]}`;
    cells.set(key, { ...(cells.get(key) ?? {}), [m[3]]: v.trim() });
  }
  const rows: ShiftRow[] = [];
  for (const [key, c] of cells) {
    const [staffId, date] = key.split("|");
    if (c.starts || c.ends) rows.push({ staffId, date, starts: c.starts ?? "", ends: c.ends ?? "", kind: "work" });
    if (c.bstart || c.bend) rows.push({ staffId, date, starts: c.bstart ?? "", ends: c.bend ?? "", kind: "break" });
  }
  return rows;
}

export async function saveWeekAction(prev: JadwalState, f: FormData): Promise<JadwalState> {
  const branch = str(f, "branch");
  const week = str(f, "week");
  if (!UUID.test(branch) || !/^\d{4}-\d{2}-\d{2}$/.test(week)) return done(prev, { error: COPY.week, values: keep(f) });
  // The staff the form showed (a role-filtered grid replaces only those; impl review r1 P1).
  const staff = f.getAll("staff").filter((x): x is string => typeof x === "string" && UUID.test(x));
  const rows = weekRows(f);
  const end = new Date(`${week}T12:00:00Z`);
  end.setUTCDate(end.getUTCDate() + 6);
  return run(prev, f, (db) => setWeek(db, branch, week, staff, rows), "Jadwal minggu ini tersimpan.",
    { branch, staff, from: week, to: end.toISOString().slice(0, 10) });
}

export async function addLeaveAction(prev: JadwalState, f: FormData): Promise<JadwalState> {
  const branch = str(f, "branch");
  const staff = str(f, "staff");
  const from = str(f, "from");
  const to = str(f, "to") || from;
  if (!UUID.test(branch)) return done(prev, { error: COPY.week, values: keep(f) });
  if (!UUID.test(staff)) return done(prev, { error: "Pilih staf.", values: keep(f) });
  // Validated here: a blank date would fail the ::date cast before the function runs (impl review r1 P2).
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) return done(prev, { error: "Isi tanggal mulai (dan selesai, bila lebih dari sehari).", values: keep(f) });
  // appointments_window reads at most 62 days: a longer leave lists the clashes of its first 62 days
  const cap = new Date(`${from}T12:00:00Z`);
  cap.setUTCDate(cap.getUTCDate() + 62);
  const until = to < cap.toISOString().slice(0, 10) ? to : cap.toISOString().slice(0, 10);
  return run(prev, f, (db) => addLeave(db, { branchId: branch, staffId: staff, kind: str(f, "kind") as LeaveKind, from, to, reason: str(f, "reason") }), "Ketidakhadiran dicatat.",
    { branch, staff: [staff], from, to: until });
}

export async function cancelLeaveAction(prev: JadwalState, f: FormData): Promise<JadwalState> {
  const id = str(f, "id");
  if (!UUID.test(id)) return done(prev, { error: COPY.ERR_NOT_FOUND });
  return run(prev, f, (db) => cancelLeave(db, id, str(f, "reason")), "Ketidakhadiran dibatalkan.");
}
