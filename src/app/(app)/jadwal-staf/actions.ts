"use server";
// Jadwal Staf actions (UX-33, PR-48, T-043): save the week, add or cancel leave, answer a leave asked by the staff (0384). Each refuses a form
// rendered in another context first (HYG-009 B2-1); the database decides authority and validation. The
// grid posts the staff it shows (staff=<id>, repeated) and one cell per staff and day:
// s_<staffId>_<date>_starts / _ends, optional _bstart / _bend, and _was, the cell as it was drawn.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { type Db, withTenantContext } from "../../../db/rls/context";
import { CommandError } from "../../../lib/command";
import { BRANCH_CLOSED, CLINIC_CLOSED } from "../../../lib/refusal-text";
import { str, UUID } from "../../../lib/form";
import { unsure } from "../../../lib/unsure";
import { STALE_CONTEXT, staleContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { type Conflict, conflictsOf, type Scope } from "../../../modules/scheduling/appointments/conflicts";
import { addLeave, cancelLeave, decideLeaveRequest, type LeaveKind, openLeaveRequests, otherBranches, returnFromLeave, type ShiftRow, setWeek, shiftsElsewhere, weekShifts } from "../../../modules/scheduling/rosters/rosters";
import { affectedHref, isDate } from "../jadwal/janji-text";
import { branchToday, plannedBranch } from "./data";
import { dayLabel, nf, SUDDEN } from "./labels";
import { MAX_CLASH, planRepeat, RepeatClash, type RepeatPlan, saveRepeat, shownPlan } from "./repeat";
import { addDays, boxText, cellError, mergeWeek, mondayOf, REPEAT_WEEKS, willFill } from "./week-copy";

// `conflicts`: on appointment_conflict, the live appointments of the staff and days in the form (UX-33 "list the affected appointments").
// `affected`: a leave recorded over them (0472), the address of Janji Terdampak where they are moved one by one.
export type { Conflict };
export type JadwalState = { error?: string; ok?: string; values?: Record<string, string>; n?: number; conflicts?: Conflict[]; affected?: string };

const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Peran Anda tidak dapat mengubah jadwal ini.",
  ERR_TENANT_SUSPENDED: CLINIC_CLOSED,
  ERR_NOT_FOUND: "Cabang atau data tidak ditemukan. Muat ulang halaman.",
  branch_closed: BRANCH_CLOSED,
  ERR_VERSION_CONFLICT: "Data sudah berubah. Muat ulang halaman.",
  ERR_INVALID_INPUT: "Periksa kembali isian.",
  appointment_conflict: "Jadwal bentrok dengan janji yang sudah dipesan. Pindahkan atau batalkan janji ini dulu:",
  leave_conflict: "Staf ini masih punya janji pasien pada hari itu. Pindahkan atau batalkan janji ini dulu:",
  sudden_conflict: "Staf ini masih punya janji pasien pada hari itu. Bila ia tetap tidak bisa masuk, tekan tombol Tetap di bawah, lalu pindahkan janjinya:",
  shift_overlap: "Staf ini sudah terjadwal di jam yang sama (di cabang ini atau cabang lain).",
  break_outside_shift: "Istirahat harus berada di dalam jam kerja hari itu.",
  break_overlap: "Jam istirahat saling bertumpuk.",
  staff_shifts_range_check: "Jam selesai harus setelah jam mulai.",
  shift_past: "Hari yang sudah lewat tidak dapat diubah.",
  outside_week: "Tanggal di luar minggu yang dibuka.",
  staff_not_at_branch: "Staf tidak ditugaskan di cabang ini.",
  staff_not_listed: "Data jadwal tidak cocok dengan daftar staf. Muat ulang halaman.",
  staff: "Daftar staf tidak terbaca. Muat ulang halaman.",
  rows: "Pilih jam mulai dan selesai, misalnya 09.00–17.00.",
  week: "Minggu tidak terbaca. Muat ulang halaman.",
  leave_past: "Cuti tidak boleh dimulai sebelum hari ini (zona waktu cabang).",
  leave_cancelled: "Cuti ini sudah dibatalkan.",
  leave_overlap: "Staf ini sudah tercatat tidak masuk pada hari itu. Lihat daftar Cuti & izin di minggu itu.",
  leave_not_running: "Cuti ini sudah selesai atau sudah dibatalkan. Muat ulang halaman.",
  leave_request_answered: "Pengajuan ini sudah dijawab orang lain atau dibatalkan stafnya. Muat ulang halaman.",
  own_leave_request: "Pengajuan Anda sendiri dijawab orang lain: manajer lain, Owner, atau Admin Pusat.",
  dates: "Tanggal selesai harus sama atau setelah tanggal mulai.",
  kind: "Pilih jenis ketidakhadiran.",
  reason: "Tulis alasan (minimal 3 huruf).",
};
const keep = (f: FormData) => Object.fromEntries([...f.entries()].filter(([k, v]) => typeof v === "string" && !k.startsWith("ctx_") && !k.startsWith("$"))) as Record<string, string>;
const done = (prev: JadwalState, s: JadwalState): JadwalState => ({ ...s, n: (prev.n ?? 0) + 1 });

async function run<T>(prev: JadwalState, f: FormData, work: (db: Db) => Promise<T>, ok: string | ((r: T) => string), where?: Scope | (() => Scope | undefined), conflict?: string | (() => string)): Promise<JadwalState> {
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return done(prev, { error: COPY.ERR_FORBIDDEN, values: keep(f) });
  if (staleContext(f, rc.active.context)) return done(prev, { error: STALE_CONTEXT, values: keep(f) });
  let r: T;
  try {
    r = await withTenantContext(await appPool(), rc.active.context, work);
  } catch (e) {
    if (e instanceof CommandError) {
      const r = (e as { reason?: string }).reason ?? "";
      let conflicts: Conflict[] | undefined;
      const scope = typeof where === "function" ? where() : where;
      if (r === "appointment_conflict" && scope) {
        // a second, read-only transaction (the refused one rolled back); a failed read only leaves the list out
        conflicts = await withTenantContext(await appPool(), rc.active.context, (db) => conflictsOf(db, scope)).catch(() => undefined);
      }
      const word = r === "appointment_conflict" && conflict ? (typeof conflict === "function" ? conflict() : conflict) : r;
      return done(prev, { error: COPY[word] ?? COPY[e.code] ?? COPY.ERR_FORBIDDEN, values: keep(f), ...(conflicts ? { conflicts } : {}) });
    }
    if (e instanceof Clash || e instanceof Shown) throw e;
    return done(prev, { error: unsure("jadwal-staf save", e), values: keep(f) });
  }
  revalidatePath("/jadwal-staf");
  // Success: the page reloads from the database; no values are carried (the fields remount from data).
  return done(prev, { ok: typeof ok === "string" ? ok : ok(r) });
}

const CELL = /^s_([0-9a-f-]{36})_(\d{4}-\d{2}-\d{2})_(starts|ends|bstart|bend|was)$/i;
// The grid's boxes: the four times as posted, and `was`, what the box held when the page was drawn.
function weekBoxes(f: FormData) {
  const boxes = new Map<string, Record<string, string>>();
  for (const [k, v] of f.entries()) {
    const m = CELL.exec(k);
    if (!m || typeof v !== "string") continue;
    const key = `${m[1]}|${m[2]}`;
    boxes.set(key, { ...(boxes.get(key) ?? {}), [m[3]]: v.trim() });
  }
  return [...boxes].map(([key, c]) => ({ staffId: key.split("|")[0], date: key.split("|")[1], was: c.was ?? "|||", v: { starts: c.starts ?? "", ends: c.ends ?? "", bstart: c.bstart ?? "", bend: c.bend ?? "" } }));
}

const hours = (rows: readonly ShiftRow[]) => {
  const [w, b] = [rows.find((r) => r.kind === "work"), rows.find((r) => r.kind === "break")];
  return w ? `${w.starts}–${w.ends}${b ? `, istirahat ${b.starts}–${b.ends}` : ""}`.replaceAll(":", ".") : "tidak bekerja";
};
class Clash extends Error {}
/** Who is already on duty at another branch, on which day and when. A branch this person may not read stays unnamed: then the general sentence is shown. */
async function elsewhere(branch: string, rows: readonly ShiftRow[]): Promise<string | undefined> {
  const rc = await requestContext();
  if (rc.kind !== "ok") return undefined;
  const hit = (await withTenantContext(await appPool(), rc.active.context, (db) => shiftsElsewhere(db, branch, rows)).catch(() => []))[0];
  return hit && `${hit.staff}, ${dayLabel(hit.date)}: sudah bertugas di ${hit.branch} ${hit.starts}–${hit.ends}. Ubah dulu jadwalnya di cabang itu. Belum ada yang disimpan.`;
}
export async function saveWeekAction(prev: JadwalState, f: FormData): Promise<JadwalState> {
  const branch = str(f, "branch");
  const week = str(f, "week");
  if (!UUID.test(branch) || !/^\d{4}-\d{2}-\d{2}$/.test(week)) return done(prev, { error: COPY.week, values: keep(f) });
  // The staff the form showed (a role-filtered grid replaces only those; impl review r1 P1).
  const shown = f.getAll("staff").filter((x): x is string => typeof x === "string" && UUID.test(x));
  const boxes = weekBoxes(f).filter((b) => shown.includes(b.staffId));
  const typed = [...new Set(boxes.filter((b) => boxText(b.v) !== b.was).map((b) => b.staffId))];
  const end = new Date(`${week}T12:00:00Z`);
  end.setUTCDate(end.getUTCDate() + 6);
  let sent: ShiftRow[] = [];
  try {
    const saved = await run(prev, f, async (db) => {
      // Two managers saving one week follow each other, so the second reads what the first stored; taken before every other lock.
      await db.query(`select pg_advisory_xact_lock(hashtextextended('jadwal-staf:' || $1, 0))`, [branch]);
      const today = (await db.query<{ d: string }>(`select to_char(now() at time zone timezone, 'YYYY-MM-DD') as d from branches where id = $1`, [branch])).rows[0]?.d ?? week;
      const wrong = boxes.find((b) => boxText(b.v) !== b.was && b.date >= today && cellError(b.v));
      if (wrong) {
        const name = (await db.query<{ n: string }>(`select display_name as n from staff where id = $1`, [wrong.staffId])).rows[0]?.n ?? "Staf";
        throw new Clash(`${name}, ${dayLabel(wrong.date)}: ${cellError(wrong.v)} Belum ada yang disimpan.`);
      }
      const m = mergeWeek(boxes, await weekShifts(db, branch, week), today);
      if (m.clash.length > 0) {
        const c = m.clash[0];
        const name = (await db.query<{ n: string }>(`select display_name as n from staff where id = $1`, [c.staffId])).rows[0]?.n ?? "Staf";
        throw new Clash(`Jam kerja ${name}, ${dayLabel(c.date)}${m.clash.length > 1 ? ` dan ${m.clash.length - 1} kotak lain` : ""} baru saja diubah orang lain menjadi ${hours(c.now)}. Belum ada yang disimpan. Isian Anda masih ada: periksa, lalu tekan Simpan Jadwal lagi untuk memakainya.`);
      }
      sent = m.rows;
      if (m.staff.length > 0) await setWeek(db, branch, week, m.staff, m.rows);
      return m.staff.length;
    }, (n) => (n > 0 ? "Jadwal minggu ini tersimpan." : "Tidak ada jam yang berubah."), { branch, staff: typed, from: week, to: end.toISOString().slice(0, 10) });
    return saved.error === COPY.shift_overlap ? { ...saved, error: (await elsewhere(branch, sent)) ?? saved.error } : saved;
  } catch (e) {
    if (!(e instanceof Clash)) throw e;
    revalidatePath("/jadwal-staf"); // the grid shows the colleague's hours under this person's own
    return done(prev, { error: e.message, values: keep(f) });
  }
}

/** "Salin dari Minggu": the stored hours of another week of this branch, to fill the form with. Writes nothing. */
export async function readWeekAction(f: FormData): Promise<{ rows: ShiftRow[] } | { error: string }> {
  const [branch, week] = [str(f, "branch"), str(f, "dari")];
  if (!UUID.test(branch) || !isDate(week) || mondayOf(week) !== week) return { error: COPY.week };
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return { error: COPY.ERR_FORBIDDEN };
  if (staleContext(f, rc.active.context)) return { error: STALE_CONTEXT };
  return withTenantContext(await appPool(), rc.active.context, async (db) => ((await plannedBranch(db, rc.active, branch)) ? { rows: await weekShifts(db, branch, week) } : { error: COPY.ERR_NOT_FOUND }))
    .catch((e) => ({ error: unsure("jadwal-staf read week", e) }));
}

/** `of`: the inputs this answer is for (week, pattern, last day); the sheet shows it only beside those. */
export type RepeatState = JadwalState & { plan?: RepeatPlan; of?: string };
class Shown extends Error { constructor(readonly plan: RepeatPlan | undefined, message = "") { super(message); } }
/**
 * "Ulangi Sampai" (JDW-02). langkah=lihat answers what would happen, langkah=simpan does it: every week or none, in one transaction. Both read the roster, leave,
 * closures and last working days again; the browser sends the source week, the last day and the staff it showed, never hours. `seen` is the outcome the person
 * looked at: when it is another one by now, nothing is saved and the new one is shown. `lewati` (RepeatPlan.left) leaves the days empty that clash with another
 * branch, and only the ones that were shown.
 */
export async function repeatAction(prev: RepeatState, f: FormData): Promise<RepeatState> {
  return { ...(await repeated(prev, f)), of: [str(f, "week"), str(f, "pola"), str(f, "sampai")].join("|") };
}
const TOO_MANY = `Lebih dari ${MAX_CLASH} hari bentrok dengan cabang lain. Belum ada yang disimpan. Pilih tanggal akhir yang lebih dekat, atau tampilkan satu peran saja.`;
async function repeated(prev: RepeatState, f: FormData): Promise<RepeatState> {
  const [branch, week, to] = [str(f, "branch"), str(f, "week"), str(f, "sampai")];
  if (!UUID.test(branch) || !isDate(week) || mondayOf(week) !== week) return done(prev, { error: COPY.week, values: keep(f) });
  if (!isDate(to) || to < addDays(week, 7) || to > addDays(week, 7 * REPEAT_WEEKS + 6)) return done(prev, { error: `Pilih tanggal akhir, paling jauh ${REPEAT_WEEKS} minggu setelah minggu yang diulang.`, values: keep(f) });
  const staff = f.getAll("staff").filter((x): x is string => typeof x === "string" && UUID.test(x));
  let scope: Scope | undefined;
  try {
    const rc = await requestContext();
    return await run(prev, f, async (db) => {
      const b = rc.kind === "ok" ? await plannedBranch(db, rc.active, branch) : undefined;
      if (!b) throw new CommandError("ERR_NOT_FOUND");
      const save = str(f, "langkah") === "simpan";
      if (save) await db.query(`select pg_advisory_xact_lock(hashtextextended('jadwal-staf:' || $1, 0))`, [branch]); // as saveWeekAction
      const p = await planRepeat(db, { branch: b, today: await branchToday(db, b.timezone), week, pair: str(f, "pola") === "2", to, staff });
      if (p.to < addDays(week, 7)) throw new Shown(undefined, `Hari terakhir buka cabang ini ${dayLabel(p.to)}, jadi tidak ada minggu yang bisa diisi.`);
      if (p.hits.length > MAX_CLASH) throw new Shown(undefined, TOO_MANY);
      const plan = shownPlan(p);
      if (!save) throw new Shown(plan);
      if (plan.total === 0) return { filled: 0, skipped: 0, to: p.to }; // also the second press of a save that went through
      if (str(f, "seen") !== plan.seen) throw new Shown(plan, "Jadwal baru saja berubah, jadi hasilnya lain dari yang Anda lihat. Belum ada yang disimpan. Periksa lagi daftar ini.");
      try {
        return await saveRepeat(db, branch, p, str(f, "lewati"), (w) => { scope = { branch, staff: w.staff, from: w.week, to: addDays(w.week, 6) }; });
      } catch (e) {
        if (!(e instanceof RepeatClash)) throw e;
        if (e.hits.length > MAX_CLASH) throw new Shown(undefined, TOO_MANY);
        const now = shownPlan(p, e.hits);
        if (willFill(now) === 0) throw new Shown(now, "Semua hari yang masih kosong bentrok dengan cabang lain, jadi tidak ada yang bisa diisi."); // no box to tick, nothing to save
        throw new Shown(now, str(f, "lewati") ? "Hari yang bentrok lain dari yang Anda lihat. Belum ada yang disimpan. Periksa lagi daftar ini, lalu centang kotaknya lagi." : "Ada staf yang sudah bertugas di cabang lain. Belum ada yang disimpan. Centang “Biarkan hari yang bentrok kosong, isi yang lain” di bawah, lalu simpan lagi.");
      }
    }, (r) => r.filled === 0 ? r.skipped > 0 ? `Tidak ada yang diisi: ${r.skipped} hari bentrok dengan cabang lain dan dibiarkan kosong.` : "Tidak ada hari kosong yang perlu diisi." : `${nf(r.filled)} hari kerja diisi sampai ${dayLabel(r.to)}.${r.skipped > 0 ? ` ${r.skipped} hari yang bentrok dibiarkan kosong.` : ""}`, () => scope);
  } catch (e) {
    if (!(e instanceof Shown)) throw e;
    return done(prev, { ...(e.message ? { error: e.message } : {}), plan: e.plan } as RepeatState);
  }
}

const LEFT = "Janji pasiennya belum berubah. Pindahkan satu per satu di Janji Terdampak.";
/** The appointments the person saw before pressing Tetap Catat or Tetap Setujui; null without that press. */
const overList = (f: FormData): string[] | null => (str(f, "tetap") === "1" ? str(f, "shown").split(",") : null);
// Booked since the list was drawn: the leave is undone and the new list is shown first. True: patients are still booked on those days.
async function seenAll(db: Db, over: string[] | null, scope: Scope): Promise<boolean> {
  if (!over) return false;
  const now = await conflictsOf(db, scope);
  if (now.some((c) => !over.includes(c.id))) throw Object.assign(new CommandError("ERR_VERSION_CONFLICT"), { reason: "appointment_conflict" });
  return now.length > 0;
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
  // tetap=1: Sakit or Izin although patients are booked, answered under the list of them (0472)
  const over = overList(f);
  const scope = { branch, staff: [staff], from, to: until };
  let left = false;
  const s = await run(prev, f, async (db) => {
    await addLeave(db, { branchId: branch, staffId: staff, kind: str(f, "kind") as LeaveKind, from, to, reason: str(f, "reason"), overAppointments: over !== null });
    left = await seenAll(db, over, scope);
    return otherBranches(db, staff, branch);
  }, (others) => others.length === 0 ? "Ketidakhadiran dicatat." : `Ketidakhadiran dicatat untuk cabang ini saja. Staf ini juga bekerja di ${others.join(", ")}: catat juga di sana bila ia tidak masuk.`,
    scope, SUDDEN.includes(str(f, "kind")) ? "sudden_conflict" : "leave_conflict");
  if (!s.ok || !left) return s;
  return { ...s, ok: `${s.ok} ${LEFT}`, affected: affectedHref(branch, { kind: "staff", id: staff }, from, to) };
}

export async function cancelLeaveAction(prev: JadwalState, f: FormData): Promise<JadwalState> {
  const id = str(f, "id");
  if (!UUID.test(id)) return done(prev, { error: COPY.ERR_NOT_FOUND });
  return run(prev, f, (db) => cancelLeave(db, id, str(f, "reason")), "Ketidakhadiran dibatalkan.");
}

// Kembali Bekerja: the leave has begun, so it is not cancelled; it ends yesterday (0341).
export async function returnLeaveAction(prev: JadwalState, f: FormData): Promise<JadwalState> {
  const id = str(f, "id");
  if (!UUID.test(id)) return done(prev, { error: COPY.ERR_NOT_FOUND });
  return run(prev, f, (db) => returnFromLeave(db, id), "Staf ini bisa dijadwalkan lagi mulai hari ini.");
}

// Setujui or Tolak of a leave the staff member asked for (0384). Approving runs leave_add, so booked appointments refuse it and are listed here.
export async function decideRequestAction(prev: JadwalState, f: FormData): Promise<JadwalState> {
  const id = str(f, "id");
  const branch = str(f, "branch");
  const answer = str(f, "answer");
  if (!UUID.test(id) || !UUID.test(branch) || !["setuju", "tolak"].includes(answer)) return done(prev, { error: COPY.ERR_NOT_FOUND });
  const approve = answer === "setuju";
  const reason = str(f, "reason");
  if (!approve && (reason.length < 3 || reason.length > 500)) return done(prev, { error: "Tulis alasan menolak, 3 sampai 500 huruf. Staf membaca alasan ini.", values: keep(f) });
  let scope: Scope | undefined;
  let kind = "";
  let left = false;
  const over = overList(f);
  return run(prev, f, async (db) => {
    const q = (await openLeaveRequests(db, branch)).find((x) => x.id === id);
    if (q && approve) {
      kind = q.kind;
      const cap = new Date(`${q.from}T12:00:00Z`);
      cap.setUTCDate(cap.getUTCDate() + 62); // as addLeaveAction
      const last = cap.toISOString().slice(0, 10);
      scope = { branch, staff: [q.staffId], from: q.from, to: q.to < last ? q.to : last };
    }
    await decideLeaveRequest(db, id, approve, reason, approve && over !== null);
    if (scope) left = await seenAll(db, over, scope);
    return q && approve ? otherBranches(db, q.staffId, branch) : [];
  }, (others) => !approve ? "Pengajuan ditolak. Staf melihat alasannya di Permintaan Saya."
    : others.length === 0 ? `Pengajuan disetujui dan tercatat di jadwal.${left ? ` ${LEFT}` : ""}` : `Pengajuan disetujui untuk cabang ini. Staf ini juga bekerja di ${others.join(", ")}: di sana perlu dicatat tersendiri.`,
    () => scope, () => (SUDDEN.includes(kind) ? "sudden_conflict" : "leave_conflict"));
}
