// Telepon Pasien (rulebook 139, 0258): who calls, the states in words, the message that says nothing about the treatment.
import type { CallState, CallView } from "../../../../modules/treatment/calls";
import { PATIENT_EDITORS } from "../../../../modules/patients/patients";

export const CALLERS = ["nurse", "doctor", "facility_head", "fo_cashier"] as const;
export const DECIDERS = new Set(["doctor", "facility_head"]);
export const VIEW: Record<CallView, string> = { due: "Hari ini", next: "Berikutnya", closed: "Selesai" };
export const STATE: Record<CallState, { tone: "neutral" | "warning" | "success" | "danger"; label: string }> = {
  open: { tone: "warning", label: "Perlu ditelepon" },
  waiting_doctor: { tone: "danger", label: "Menunggu dokter" },
  done: { tone: "success", label: "Terhubung" },
  unreached: { tone: "neutral", label: "Tidak terhubung" },
  stopped: { tone: "neutral", label: "Dihentikan dokter" },
};
/** A call that is not to be made yet is no work of today: it says so in grey, and its page only shows it. */
export const waits = (c: { state: CallState; missed: number; due_on: string; ahead: boolean }, today: string) => c.state === "open" && c.missed === 0 && c.due_on > today && !c.ahead;
export const callState = (c: Parameters<typeof waits>[0], today: string) => (waits(c, today) ? { tone: "neutral" as const, label: "Terjadwal" } : STATE[c.state]);
export const AHEAD = "Besok klinik tutup, telepon hari ini atau atur siapa yang menelepon.";
/** What the caller says first: no treatment before the patient is on the line. */
export const opening = (staff: string, clinic: string, patient: string, yesterday: boolean) =>
  `Selamat siang, saya ${staff} dari ${clinic}. Boleh saya bicara dengan ${patient}? Saya ingin menanyakan kabar setelah kunjungan ${yesterday ? "kemarin" : "terakhir"}.`;
/** The +62 number as people read it: +62 812-3456-7890. */
export const phoneText = (p: string) => p.replace(/^(\+62)(\d{3})(\d{4})(\d+)$/, "$1 $2-$3-$4");
// PROVISIONAL text (rulebook 139): no treatment, no reason. Staff send it by hand.
export const neutralMessage = (name: string, clinic: string) =>
  `Halo ${name}, kami dari ${clinic}. Kami mencoba menelepon untuk tindak lanjut kunjungan Anda. Mohon hubungi kami kembali. Bila ada keluhan yang berat, segera ke IGD terdekat. Terima kasih.`;
export const missingPhoneUnblock = (role: string) =>
  (PATIENT_EDITORS as readonly string[]).includes(role)
    ? "Lengkapi nomornya di Data Pasien, lalu telepon"
    : "Minta front office melengkapi nomornya di Data Pasien, lalu telepon";
