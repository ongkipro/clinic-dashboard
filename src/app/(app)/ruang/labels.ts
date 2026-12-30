// Ruang Tindakan copy (UX-9; T-064): stage, outcome and blocker words in Bahasa Indonesia; no clinical text.
import type { Outcome, Stage } from "../../../modules/treatment/treatment";

export const READERS = new Set(["doctor", "nurse", "therapist"]);
// The state of a page of one branch while the header names none (also Pendampingan and Permintaan Klinis).
export const NO_BRANCH = { kind: "empty", message: "Pilih cabang dulu untuk membuka halaman ini.", action: "Ganti Cabang", actionHref: "/saya/cabang" } as const;
export const STAGE_LABEL: Record<Stage, string> = { preparation: "Persiapan", anesthesia: "Anestesi Topikal", procedure: "Tindakan", recovery: "Pemulihan" };
export const OUTCOME_LABEL: Record<Outcome, string> = {
  completed: "Selesai sesuai rencana",
  medical_stop: "Dihentikan karena alasan medis",
  clinic_stop: "Dihentikan karena kendala klinik",
  patient_stop: "Dihentikan atas pilihan pasien",
};
// What each outcome means for the session (PR-14), shown under the option.
export const OUTCOME_NOTE: Record<Outcome, string> = {
  completed: "Sesi terpakai.",
  medical_stop: "Sesi tidak terpakai; jadwal ulang tanpa biaya.",
  clinic_stop: "Sesi tidak terpakai; front office menjadwalkan ulang atau memindahkan ke saldo.",
  patient_stop: "Sesi terpakai.",
};
// The additions of this visit could not be read (order.ts mayBeAdded): what is not paid may be one of them, or a treatment the patient left out.
export const ADDITIONS_UNREAD = "Tindakan tambahan belum bisa dibaca, jadi daftar ini bisa kurang tepat. Muat ulang halaman, atau tanyakan ke kasir sebelum pasien pulang.";
export const BLOCKER_LABEL: Record<string, string> = {
  payment_unpaid: "Pembayaran belum selesai",
  selection_missing: "Pilihan pasien belum dikirim ke Kasir", // record-text.ts withChoice
  not_chosen: "Tidak dipilih pasien", // record-text.ts withChoice
  refund_pending: "Refund tindakan ini belum selesai. Minta front office menyelesaikan atau menarik refundnya dulu",
  refunded: "Uang tindakan ini sudah dikembalikan ke pasien. Bila masih ada sisa uang pasien di tagihannya, front office mengembalikannya lewat Ajukan Refund",
  examination_unsigned: "Pemeriksaan belum ditandatangani dokter",
  credential_missing: "Izin atau sertifikat pelaksana belum ada",
  credential_expired: "Izin atau sertifikat pelaksana sudah habis",
  not_eligible: "Pelaksana tidak berwenang untuk tindakan ini",
  contraindication_unresolved: "Kontraindikasi belum dinyatakan aman oleh dokter",
  consent_missing: "Persetujuan tindakan belum ada",
  consent_mismatch: "Persetujuan tindakan tidak sesuai rencana",
  consent_refused: "Pasien menolak tindakan ini", // 0248
  not_in_room: "Ini bukan tindakan di ruang: paket, atau produk yang sudah diserahkan atau tidak diambil pasien", // 0242
  // 0231, only from the date the facility head set for the branch
  delegation_missing: "Surat pelimpahan dokter untuk pelaksana ini belum dicatat",
  delegation_expired: "Surat pelimpahan dokter untuk pelaksana ini sudah tidak berlaku",
  supervisor_away: "Dokter supervisi tidak masuk hari ini",
};
// Beside payment_unpaid when the patient has a package: a session pays only after the cashier set it aside for the visit, and it pays one time (0638).
/** How many of the plan line this visit gives (0641), for the person who starts it; nothing for one of one. */
export const timesToday = (i: { kind: string; qty: number; today?: number }) => (i.kind !== "service" || !i.today || Math.max(i.qty, i.today) <= 1 ? null
  : i.today >= i.qty ? `Di kunjungan ini: ${i.today} kali tindakan sekaligus.` : `Di kunjungan ini: ${i.today} dari ${i.qty} kali tindakan.`);
export const PACKAGE_UNUSED = "Bila memakai paket, minta kasir memesan satu sesi untuk kunjungan ini. Satu sesi hanya untuk pilihan 1 kali.";
export const STATE_LABEL = { started: "Berjalan", paused: "Dijeda", finished: "Selesai" } as const;
// Blockers the room staff can work on from another clinical page (the consent is captured by doctor or nurse).
export const CLINICAL_LINK: Record<string, true> = { consent_missing: true, consent_mismatch: true, consent_refused: true };
/** Whether the consent can be asked now: until the doctor signed the examination there is nothing to agree to. */
export const consentOpen = (blockers: readonly string[]) => !blockers.includes("examination_unsigned") && blockers.some((b) => CLINICAL_LINK[b]);
// Every button and link of the room keeps the 52 px clinical target (DESIGN.md "clinical-room controls … 52 px",
// UI-4) at every width; the shared Button sizes stop at 36–40 px from 768 px up.
export const CLINICAL_CONTROL = "min-h-[var(--target-clinical)] max-md:min-h-[var(--target-clinical)]";
// The same for the sheet buttons inside a section, which take no class of their own.
export const ROOM_BUTTONS = "[--target:var(--target-clinical)] [&_button]:min-h-[var(--target-clinical)]";
/** Seconds as mm:ss; from one hour on with the hours in front, so a treatment left open does not read "1531:06". */
export const clock = (s: number) => [...(s >= 3600 ? [Math.floor(s / 3600)] : []), Math.floor((s % 3600) / 60), s % 60].map((n) => String(n).padStart(2, "0")).join(":");
/** Past the minutes a person set: running seconds in the first hour, hours and minutes after it, so it never reads as a time of day. */
export const lateBy = (s: number, minutes: number) => `Lewat ${s < 3600 ? clock(s) : [`${Math.floor(s / 3600)} jam`, Math.floor((s % 3600) / 60) > 0 && `${Math.floor((s % 3600) / 60)} menit`].filter(Boolean).join(" ")} dari batas ${minutes} menit`;
