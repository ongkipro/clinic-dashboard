// Words of the appointment pages (PLAN ranks 17 to 19). Pure: no database, no Next.js; tests/ui/janji-text.test.ts runs these.
// The DP results are decided by the database (deposit_on_patient_change, 0093; appointment_detail, 0201): this file only says them.
import type { AffectedCause, AppointmentDetail, DepositResult, ResourceDown } from "../../../modules/scheduling/appointments/appointments";
import { rupiah, ZONE } from "./labels";

export type DepositView = AppointmentDetail["deposit"];
/** "Kam, 24 Des 2026, 10.00 WIB" at the branch. */
export const moment = (d: Date, tz: string) =>
  `${new Intl.DateTimeFormat("id-ID", { weekday: "short", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: tz }).format(d)} ${ZONE[tz] ?? ""}`.trim();
const amount = (d: NonNullable<DepositView>) => (d.amount === null ? "DP" : `DP ${rupiah(d.amount)}`);

/** What a change on the patient's request does now: the value the forms post as `shown`. */
export const resultNow = (d: DepositView): DepositResult => d?.resultNow ?? "none";

/** The patient was treated on another visit that day (0262): the booking is closed as came and not served, or the manager decides. */
export const visitedText = (r: DepositResult | null): string | null =>
  r === "visited_here" ? "Pasien ini dilayani di cabang ini pada hari yang sama lewat kunjungan lain, jadi DP tidak hangus. Gabungkan janji ini bila layanannya dikerjakan, atau tutup sebagai Datang, Layanan Tidak Dilakukan."
    : r === "visited_elsewhere" ? "Pasien ini dilayani di cabang lain pada hari yang sama. Manajer cabang yang memutuskan DP-nya." : null;
/** The clinic's or the doctor's cause: never forfeited. It waits for the patient's choice, unless there is nothing to choose (paid from the balance). */
export const clinicResult = (d: DepositView, noChoice: boolean): DepositResult => (d?.state !== "held" ? "none" : noChoice ? "moved_to_balance" : "waiting");
export const noShowAsk = (name: string, d: DepositView): string | null =>
  d?.state !== "held" ? null : d.noShowNow === "moved_to_balance" ? `Tandai ${name} tidak datang? ${amount(d)} masuk saldo pasien.`
    : d.noShowNow === "waiting" ? `Tandai ${name} tidak datang? ${amount(d)} tidak hangus, karena petugas, ruang, atau alatnya tidak tersedia. Pasien memilih saldo atau uang kembali.` : null;

/** The DP result shown before Batalkan (patient's request) or Ubah Jadwal. Past the limit it is still safe for a new booking or a DP of the old system. */
export function depositBefore(d: DepositView, tz: string, act: "batal" | "ubah", now?: Date): string {
  if (!d || d.state !== "held") return "Tidak ada DP yang ditahan untuk janji ini.";
  const what = act === "batal" ? "Pembatalan" : "Perubahan jadwal";
  const limit = moment(d.cutoffAt, tz);
  const seen = visitedText(d.resultNow);
  if (seen) return seen;
  if (d.resultNow === "waiting") return `${amount(d)} tidak hangus. Klinik yang mengganti petugas, atau petugas, ruang, atau alatnya tidak tersedia, jadi pasien memilih saldo atau uang kembali.`;
  if (d.resultNow === "moved_to_balance" && now && now.getTime() > d.cutoffAt.getTime())
    return `${amount(d)} masuk saldo pasien. Batas perubahan sudah lewat, tetapi DP ini tidak hangus menurut syaratnya.`;
  return d.resultNow === "moved_to_balance"
    ? `${amount(d)} masuk saldo pasien. ${what} ini masih sebelum batas ${limit}.`
    : `${amount(d)} hangus, menjadi hak klinik. Batas perubahan sudah lewat: ${limit}.`;
}
/** The DP of the appointment as it stands (Rincian). `open`: the booking still stands, so there is nothing to choose yet (question 52). */
export function depositNow(d: NonNullable<DepositView>, tz: string, now?: Date, open = false): string {
  switch (d.state) {
    case "held": return open && d.resultNow === "waiting" ? `${amount(d)} sudah diterima dan ditahan. Klinik yang mengganti petugas, atau petugas, ruang, atau alatnya tidak tersedia, jadi DP tidak hangus bila janji diubah atau dibatalkan.`
      : d.resultNow === "waiting" ? `${amount(d)} ditahan. Pasien perlu memilih: masuk saldo atau uang kembali.`
      : visitedText(d.resultNow) ? `${amount(d)} sudah diterima dan ditahan. ${visitedText(d.resultNow)}` : d.resultNow === "forfeited"
      ? `${amount(d)} sudah diterima dan ditahan. Batas ubah atau batal sudah lewat (${moment(d.cutoffAt, tz)}), jadi DP hangus bila pasien mengubah atau membatalkan.`
      : now && now.getTime() > d.cutoffAt.getTime() ? `${amount(d)} sudah diterima dan ditahan. Bila pasien mengubah atau membatalkan sekarang, DP masuk saldo pasien, tidak hangus.`
      : `${amount(d)} sudah diterima dan ditahan. Bila pasien mengubah atau membatalkan paling lambat ${moment(d.cutoffAt, tz)}, DP masuk saldo pasien.`;
    case "applied": return `${amount(d)} sudah dipakai untuk membayar tagihan.`;
    case "moved_to_balance": return `${amount(d)} sudah masuk saldo pasien.`;
    case "forfeited": return `${amount(d)} hangus.`;
    case "refunded": return `${amount(d)} sudah dikembalikan ke pasien.`;
  }
}
/** What the change did to the DP of the appointment it replaced (shown on the new appointment). */
export const movedDeposit = (state: string | null): string | null =>
  state === "waiting" ? "DP janji lama ditahan sampai pasien memilih saldo atau uang kembali. Janji ini tidak perlu DP lagi." : state === "moved_to_balance" ? "DP janji lama masuk saldo pasien dan tidak ikut ke jadwal baru." : state === "forfeited" ? "DP janji lama hangus, karena batas perubahan sudah lewat." : null;

export const permitText = (name: string, date: string) =>
  `Izin praktik ${name} sudah lewat masa berlakunya pada ${date}. Janji tetap bisa dibuat, tetapi tindakan tidak bisa dimulai sampai izin barunya dicatat dan diverifikasi.`;

/** The permit does not hold for another reason than its end. One sentence for every reason: booking does not need to know which (question 33). */
export const permitInvalidText = (name: string) => `Izin praktik ${name} belum berlaku di cabang ini.`;

/** ?hasil= of the page after a saved command. */
export const DONE: Record<string, string> = {
  dibuat: "Janji tersimpan.", teman: "Teman pasien ikut di jam yang sama. Keduanya punya janji, nomor antrean, dan tagihan sendiri.", rangkaian: "Semua janji di rangkaian ini tersimpan. Beri tahu pasien tanggalnya.", "dibuat-kontrol": "Janji tersimpan. Permintaan kontrol dari ruang tindakan selesai.", diubah: "Jadwal diubah. Ini janji yang baru.", dibatalkan: "Janji dibatalkan.", dikonfirmasi: "Kedatangan dikonfirmasi.", "tidak-datang": "Ditandai tidak datang.",
  "dipesan-lagi": "Jam yang sama sudah dipesan lagi. Ini janji yang baru.", "tutup-saldo": "Janji ditutup dan DP masuk saldo pasien. Tawarkan hari lain.",
};

/** Ubah Jadwal of an appointment whose service is no longer offered at the branch: the database finds no slot for it (a newer version is no obstacle, 0279). */
export const NOT_MOVABLE = "Layanan janji ini tidak lagi ditawarkan di cabang ini, jadi jadwalnya tidak bisa diubah. Batalkan janji ini, lalu buat janji baru untuk layanan lain.";

/** What a move does to the price (rulebook DEPOSIT-13): she keeps the lower price of the booking day until she moves the date herself. Null: nothing changes. */
export function movePrice(now: number | null, kept: number | null, clinic: boolean): string | null {
  if (now === null || kept === null || kept >= now) return null;
  return clinic ? `Harga tetap ${rupiah(kept)} seperti saat pasien memesan, walau sekarang ${rupiah(now)}.`
    : `Harga layanan ini sekarang ${rupiah(now)}. Bila pasien yang memindahkan, harga ${rupiah(kept)} dari hari pemesanan tidak berlaku lagi. Sampaikan ini sebelum menyimpan.`;
}

// ── Janji terdampak ─────────────────────────────────────────────────────────────────────────────────────────────────────────
const CAUSE: Record<string, AffectedCause["kind"]> = { tenaga: "staff", ruang: "room", alat: "device" };
const WORD: Record<AffectedCause["kind"], string> = { staff: "tenaga", room: "ruang", device: "alat" };
/** A real calendar date in YYYY-MM-DD ("2026-02-30" is not one). */
export const isDate = (v: string | undefined): v is string => {
  const d = /^\d{4}-\d{2}-\d{2}$/.test(v ?? "") ? new Date(`${v}T00:00:00Z`) : null;
  return d !== null && !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** `sebab=tenaga:<id>` (one field: who or what cannot be used). */
export function parseCause(v: string | undefined): AffectedCause | null {
  const [k, id] = (v ?? "").split(":");
  return Object.hasOwn(CAUSE, k) && UUID.test(id ?? "") ? { kind: CAUSE[k], id } : null;
}
export const causeValue = (c: AffectedCause) => `${WORD[c.kind]}:${c.id}`;
export const affectedHref = (branchId: string, c: AffectedCause | null, from?: string, to?: string) =>
  `/jadwal/terdampak?${new URLSearchParams({ cabang: branchId, ...(c ? { sebab: causeValue(c) } : {}), ...(from ? { dari: from } : {}), ...(to ? { sampai: to } : {}) })}`;
/** `asal=` of an appointment opened from Janji Terdampak: which list to go back to after the change. A value that does not parse counts as none. */
export const affectedFrom = (c: AffectedCause, from: string, to: string) => `${causeValue(c)}~${from}~${to}`;
export function parseAffectedFrom(v: string | undefined): { cause: AffectedCause; from: string; to: string } | null {
  const [c, from, to] = (v ?? "").split("~");
  const cause = parseCause(c);
  return cause && isDate(from) && isDate(to) ? { cause, from, to } : null;
}
export const downText = (x: ResourceDown) =>
  x.cause === "out" ? (x.kind === "staff" ? "Tidak bisa bertugas" : "Tidak bisa dipakai") : x.cause === "left" ? "Tidak lagi bertugas di cabang ini pada jadwalnya" : x.cause === "away" ? "Tidak hadir pada hari janjinya" : x.cause === "inactive" ? `${x.kind === "room" ? "Ruang" : "Alat"} nonaktif` : "Alat rusak atau tidak bisa dipakai menurut logbook";
