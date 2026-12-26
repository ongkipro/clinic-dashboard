// Cek Kondisi Online (VF-4): who opens the list, who reads what is in it, and the states in words. 0518 decides again.
import type { CheckRow, OnlineCheck } from "../../../modules/clinical/online/words";

export const READERS: readonly string[] = ["doctor", "nurse", "facility_head", "fo_cashier", "manager"];
/** Who opens one with its answers and photos; the records officer comes from the patient's record. */
export const OPENERS: readonly string[] = ["doctor", "nurse", "facility_head", "records_officer"];
export const HREF = "/cek-online";
export const stamp = (iso: string, tz: string) => new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: tz }).format(new Date(iso));
type Status = { label: string; tone: "danger" | "warning" | "success" | "neutral" };
export const rowState = (r: Pick<CheckRow, "call" | "late" | "answered_at">): Status =>
  r.call ? { label: "Telepon sekarang", tone: "danger" } : r.answered_at ? { label: "Sudah dijawab", tone: "success" } : r.late ? { label: "Lewat batas", tone: "danger" } : { label: "Menunggu dokter", tone: "warning" };
export const checkState = (c: OnlineCheck) => rowState({ call: c.red.length > 0 && !c.called_at, late: c.late, answered_at: c.answered_at ?? undefined });
/** To send by hand from the clinic's own WhatsApp: nothing of what it is about. */
export const toldText = (name: string) => `Halo ${name}, dokter sudah menjawab Cek Kondisi Online Anda. Buka Halaman Pasien Anda untuk membacanya. Bila tautannya hilang, balas pesan ini.`;
