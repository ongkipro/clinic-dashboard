"use server";
// Janji Terdampak (FF-2, 0495): record that a person, room or device cannot be used, take it back, and work off the appointments it touches. Every write
// refuses a form rendered in another context and carries the form's idempotency key; the database decides authority, branch and what the DP becomes.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { type Db, withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { keep, str, UUID } from "../../../../lib/form";
import { BRANCH_CLOSED, CLINIC_CLOSED, SENT_BEFORE } from "../../../../lib/refusal-text";
import { unsure } from "../../../../lib/unsure";
import { STALE_CONTEXT, staleContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { known } from "../../../../modules/retry";
import { calendar, DEPOSIT_RESULTS, rescheduleShown } from "../../../../modules/scheduling/appointments/appointments";
import { changeOutage, endOutage, type HandedOver, noteChange, startOutage, swapPlace, takeOver } from "../../../../modules/scheduling/outages/outages";
import { addLeave, type LeaveKind } from "../../../../modules/scheduling/rosters/rosters";
import { affectedHref, isDate, parseCause } from "../janji-text";
import { LONGER } from "./model";

export type WorkState = { error?: string; ok?: string; fields?: Record<string, string>; values?: Record<string, string>; n?: number };
const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Peran Anda tidak dapat mengubah ini. Minta front office atau manajer cabang.",
  ERR_NOT_FOUND: "Data tidak ditemukan di cabang ini. Muat ulang halaman.",
  ERR_INVALID_INPUT: "Ada isian yang belum benar. Periksa lagi.",
  branch_closed: BRANCH_CLOSED,
  ERR_VERSION_CONFLICT: "Data sudah berubah. Muat ulang halaman.",
  ERR_TENANT_SUSPENDED: CLINIC_CLOSED,
  ERR_IDEMPOTENCY_CONFLICT: SENT_BEFORE,
  already_away: "Petugas ini sudah tercatat tidak masuk hari itu. Janjinya ada di daftar.",
  already_out: "Ini sudah tercatat tidak bisa dipakai pada jam itu. Ubah waktunya di daftar.",
  outage_over: "Catatan ini sudah selesai atau sudah dicabut di layar lain.",
  leave_overlap: "Petugas ini sudah tercatat tidak masuk pada hari itu.",
  leave_past: "Tanggal mulai sudah lewat.",
  staff_not_at_branch: "Petugas ini tidak ditugaskan di cabang ini.",
  slot_taken: "Jam itu baru saja terisi. Pilih jam lain.",
  patient_overlap: "Pasien sudah punya janji di jam yang sama.",
  not_scheduled: "Janji ini sudah dipindah, dibatalkan, atau dicatat datang di layar lain.",
  deposit_result_changed: "Hasil DP berubah sejak halaman ini dibuka. Buka lagi, baca hasilnya, lalu ulangi.",
  call_noted: "Panggilan ini baru saja dicatat di layar lain.",
  call_too_late: "Jam janji ini sudah lewat.",
  not_replaced: "Petugas janji ini sudah kembali seperti semula.",
};
const FIELD: Record<string, [string, string]> = {
  until: ["sampai_jam", "Waktu selesai harus sesudah waktu mulai."],
  until_day: ["sampai_jam", "Untuk petugas, waktu selesai harus di hari yang sama."],
  note: ["catatan", "Tulis minimal 3 huruf, atau kosongkan."],
  dates: ["sampai_tanggal", "Tanggal selesai harus sama atau setelah tanggal mulai."],
  reason: ["alasan", "Tulis alasan (minimal 3 huruf)."],
};
const done = (prev: WorkState, s: WorkState): WorkState => ({ ...s, n: (prev.n ?? 0) + 1 });
const stay = (prev: WorkState, s: WorkState): WorkState => ({ ...s, n: prev.n ?? 0 }); // a refusal before the database keeps the key

async function write(prev: WorkState, f: FormData, work: (db: Db, key: string) => Promise<string>): Promise<WorkState> {
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return stay(prev, { error: COPY.ERR_FORBIDDEN });
  if (staleContext(f, rc.active.context)) return stay(prev, { error: STALE_CONTEXT });
  const key = str(f, "key");
  if (!UUID.test(key)) return done(prev, { error: COPY.ERR_VERSION_CONFLICT, values: keep(f) });
  let ok: string;
  try {
    ok = await withTenantContext(await appPool(), rc.active.context, (db) => work(db, key));
  } catch (e) {
    const reason = (e as { reason?: string }).reason ?? "";
    const field = e instanceof CommandError ? FIELD[reason] : undefined;
    const s: WorkState = field ? { error: "Belum tersimpan.", fields: { [field[0]]: field[1] }, values: keep(f) }
      : { error: e instanceof CommandError ? COPY[reason] ?? COPY[e.code] ?? COPY.ERR_FORBIDDEN : unsure("jadwal terdampak", e), values: keep(f) };
    if (!known(e)) return stay(prev, s); // it may have been saved: the key stays, so a retry replays
    if (e instanceof CommandError && e.code === "ERR_VERSION_CONFLICT") revalidatePath("/jadwal/terdampak");
    return done(prev, s);
  }
  revalidatePath("/jadwal/terdampak");
  return done(prev, { ok });
}
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

// Catat Berhalangan. `mulai`: sekarang | nanti (mulai_tanggal, mulai_jam); `sampai`: hari (the end of that day, a person), jam (sampai_jam on the day of
// the start), kabar (until taken back, a room or a device), tanggal (sampai_tanggal, sampai_jam: a room or a device), lama (several days: a leave).
export async function recordOutageAction(prev: WorkState, f: FormData): Promise<WorkState> {
  const branch = str(f, "cabang"), cause = parseCause(str(f, "sebab")), today = str(f, "hari_ini");
  const later = str(f, "mulai") === "nanti", until = str(f, "sampai");
  const day = later ? str(f, "mulai_tanggal") : today;
  const fields: Record<string, string> = {};
  if (!cause) fields.sebab = "Pilih petugas, ruang, atau alat.";
  if (later && !isDate(day)) fields.mulai_tanggal = "Pilih tanggal mulai.";
  if (later && until !== "lama" && !TIME.test(str(f, "mulai_jam"))) fields.mulai_jam = "Isi jam mulai.";
  if ((until === "tanggal" || until === "lama") && !isDate(str(f, "sampai_tanggal"))) fields.sampai_tanggal = "Pilih tanggal selesai.";
  if ((until === "jam" || until === "tanggal") && !TIME.test(str(f, "sampai_jam"))) fields.sampai_jam = "Isi jam selesai.";
  if (until === "lama" && str(f, "alasan").length < 3) fields.alasan = "Tulis alasan (minimal 3 huruf).";
  if (Object.keys(fields).length > 0) return stay(prev, { error: "Belum lengkap.", fields, values: keep(f) });
  if (!UUID.test(branch) || !isDate(today) || !["hari", "jam", "kabar", "tanggal", "lama"].includes(until)) return stay(prev, { error: COPY.ERR_NOT_FOUND, values: keep(f) });
  const c = cause!;
  let to = affectedHref(branch, c);
  const s = await write(prev, f, async (db, key) => {
    if (until === "lama") {
      if (c.kind !== "staff") throw new CommandError("ERR_INVALID_INPUT");
      const last = str(f, "sampai_tanggal");
      // the same days twice are refused (leave_overlap), so a second press makes no second leave
      await addLeave(db, { branchId: branch, staffId: c.id, kind: (LONGER.find((x) => x.value === str(f, "jenis")) ?? LONGER[0]).value as LeaveKind, from: day, to: last, reason: str(f, "alasan"), overAppointments: true });
      to = affectedHref(branch, c, day, last);
      return "Tercatat.";
    }
    await startOutage(db, key, {
      branchId: branch, kind: c.kind, resourceId: c.id, from: later ? `${day} ${str(f, "mulai_jam")}` : null,
      until: until === "jam" ? `${day} ${str(f, "sampai_jam")}` : until === "tanggal" ? `${str(f, "sampai_tanggal")} ${str(f, "sampai_jam")}` : null, note: str(f, "catatan") || null,
    });
    if (later) to = affectedHref(branch, c, day);
    return "Tercatat.";
  });
  if (s.ok) redirect(`${to}&hasil=dicatat`);
  return s;
}
export async function changeOutageAction(prev: WorkState, f: FormData): Promise<WorkState> {
  const id = str(f, "id"), branch = str(f, "cabang"), until = str(f, "sampai");
  const day = until === "jam" ? str(f, "hari") : str(f, "sampai_tanggal");
  const fields: Record<string, string> = {};
  if (until === "tanggal" && !isDate(day)) fields.sampai_tanggal = "Pilih tanggal selesai.";
  if ((until === "jam" || until === "tanggal") && !TIME.test(str(f, "sampai_jam"))) fields.sampai_jam = "Isi jam selesai.";
  if (Object.keys(fields).length > 0) return stay(prev, { error: "Belum lengkap.", fields, values: keep(f) });
  if (!UUID.test(id) || !UUID.test(branch) || (until === "jam" && !isDate(day))) return stay(prev, { error: COPY.ERR_NOT_FOUND, values: keep(f) });
  const s = await write(prev, f, async (db, key) => {
    await changeOutage(db, key, id, branch, until === "jam" || until === "tanggal" ? `${day} ${str(f, "sampai_jam")}` : null);
    return "Waktu diubah.";
  });
  if (s.ok) redirect(`${affectedHref(branch, parseCause(str(f, "sebab")))}&hasil=waktu`);
  return s;
}
export async function endOutageAction(prev: WorkState, f: FormData): Promise<WorkState> {
  const id = str(f, "id"), branch = str(f, "cabang");
  if (!UUID.test(id) || !UUID.test(branch)) return stay(prev, { error: COPY.ERR_NOT_FOUND });
  return write(prev, f, async (db, key) => {
    await endOutage(db, key, id, branch);
    return `${str(f, "nama").slice(0, 120)} bisa dipesan lagi mulai sekarang. Janji yang sudah dialihkan atau dipindah tidak berubah.`;
  });
}

const WHY: Record<string, string> = {
  none_free: "tidak ada yang kosong lagi", slot_taken: "jamnya baru terisi", still_works_here: "petugasnya sudah bisa lagi", not_scheduled: "sudah diubah di layar lain", place_fine: "tempatnya sudah bisa dipakai lagi",
};
/** "1 janji tetap di daftar karena jamnya baru terisi." */
const left = (r: readonly HandedOver[]) => {
  const n: Record<string, number> = {};
  for (const x of r) if (x.why) n[x.why] = (n[x.why] ?? 0) + 1;
  return Object.entries(n).map(([k, c]) => ` ${c} janji tidak diubah: ${WHY[k] ?? "sudah berubah"}.`).join("");
};
const ticked = (f: FormData) => f.getAll("id").filter((x): x is string => typeof x === "string" && UUID.test(x));
export async function takeOverAction(prev: WorkState, f: FormData): Promise<WorkState> {
  const ids = ticked(f), branch = str(f, "cabang"), staff = str(f, "petugas"), today = str(f, "hari_ini");
  if (ids.length === 0) return stay(prev, { error: "Centang dulu janji yang dialihkan." });
  if (!UUID.test(branch) || (staff && !UUID.test(staff)) || !isDate(today)) return stay(prev, { error: COPY.ERR_NOT_FOUND });
  return write(prev, f, async (db, key) => {
    const r = await takeOver(db, key, branch, ids, staff || null);
    const names = new Map((await calendar(db, branch, today, today)).performers.map((p) => [p.id, p.name]));
    const per: Record<string, number> = {};
    for (const x of r) if (x.staff_id) per[x.staff_id] = (per[x.staff_id] ?? 0) + 1;
    const n = r.filter((x) => x.staff_id).length;
    const who = Object.entries(per).sort(([, a], [, b]) => b - a).map(([id, c]) => `${names.get(id) ?? "petugas lain"} ${c}`).join(", ");
    return `${n === 0 ? "Belum ada janji yang dialihkan." : `${n} janji dialihkan: ${who}. Sekarang kabari pasiennya.`}${left(r)}`;
  });
}
export async function swapPlaceAction(prev: WorkState, f: FormData): Promise<WorkState> {
  const ids = ticked(f), branch = str(f, "cabang");
  if (ids.length === 0) return stay(prev, { error: "Centang dulu janji yang dipindah tempatnya." });
  if (!UUID.test(branch)) return stay(prev, { error: COPY.ERR_NOT_FOUND });
  return write(prev, f, async (db, key) => {
    const r = await swapPlace(db, key, branch, ids);
    const n = r.filter((x) => !x.why).length;
    return `${n === 0 ? "Belum ada janji yang dipindah tempatnya." : `${n} janji pindah tempat. Jam dan petugasnya tetap, pasien tidak perlu dikabari.`}${left(r)}`;
  });
}
/** One of the offered times, after the patient agreed. `shown`: the DP result the question named. */
export async function moveAction(prev: WorkState, f: FormData): Promise<WorkState> {
  const id = str(f, "id"), staff = str(f, "petugas"), at = new Date(str(f, "mulai")), shown = DEPOSIT_RESULTS.find((x) => x === str(f, "shown"));
  if (!UUID.test(id) || !UUID.test(staff) || Number.isNaN(at.getTime()) || !shown) return stay(prev, { error: COPY.ERR_NOT_FOUND });
  return write(prev, f, async (db, key) => {
    await rescheduleShown(db, key, id, at, staff, shown);
    return `${str(f, "nama").slice(0, 120)} dipindah ke ${str(f, "kapan").slice(0, 60)}.`;
  });
}
export async function noteAction(prev: WorkState, f: FormData): Promise<WorkState> {
  const id = str(f, "id"), seen = str(f, "seen"), agreed = str(f, "hasil") === "agreed";
  if (!UUID.test(id) || !/^\d{1,4}$/.test(seen)) return stay(prev, { error: COPY.ERR_NOT_FOUND });
  return write(prev, f, async (db, key) => {
    await noteChange(db, key, id, agreed ? "agreed" : "unanswered", Number(seen));
    return `${str(f, "nama").slice(0, 120)}: ${agreed ? "setuju" : "tidak diangkat"}.`;
  });
}
