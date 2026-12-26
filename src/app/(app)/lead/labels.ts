// Lead copy (UX-18, 17:171, 19:164; T-092): stages, sources, lost reasons, segments, in Bahasa Indonesia.
import type { StatusTone } from "../../../components/ui/status-badge";

// Stage tones: only a new lead waits for someone (warning, clock); a lead under way is neutral, a paying one succeeded, a lost one ended
// (danger); never the pencil (draft) or the purple lock (signed record) tokens.
export const STAGE: Record<string, [string, StatusTone]> = {
  new: ["Baru", "warning"], contacted: ["Dihubungi", "neutral"], booked: ["Booking", "neutral"], arrived: ["Datang", "neutral"],
  converted: ["Bayar", "success"], lost: ["Hilang", "danger"],
};
export const NEXT: Record<string, { to: string; label: string } | undefined> = {
  new: { to: "contacted", label: "Tandai Dihubungi" }, contacted: { to: "booked", label: "Tandai Booking" },
  booked: { to: "arrived", label: "Tandai Datang" }, arrived: { to: "converted", label: "Tandai Bayar" },
};
export const SOURCE: Record<string, string> = {
  whatsapp: "WhatsApp", walk_in: "Datang langsung", phone: "Telepon", instagram: "Instagram", tiktok: "TikTok", website: "Situs web",
  referral: "Rujukan", ads: "Iklan", other: "Lainnya",
};
export const LOST: Record<string, string> = {
  harga: "Harga", jadwal: "Jadwal tidak cocok", lokasi: "Lokasi", tidak_merespons: "Tidak merespons", memilih_klinik_lain: "Memilih klinik lain",
  tidak_cocok: "Tidak cocok dengan layanan", duplikat: "Duplikat", lainnya: "Lainnya", minta_dihapus: "Minta datanya dihapus",
};
export const CHANNEL: Record<string, string> = {
  whatsapp: "WhatsApp", instagram: "Instagram", tiktok: "TikTok", website: "Situs web", referral: "Rujukan", ads: "Iklan", event: "Acara", other: "Lainnya",
};
export const STAGE_FILTERS = [["open", "Terbuka"], ["new", "Baru"], ["contacted", "Dihubungi"], ["booked", "Booking"], ["arrived", "Datang"],
  ["converted", "Bayar"], ["lost", "Hilang"], ["all", "Semua"]] as const;
// Hubungi Lagi (0366): two more views of the same list, by the day written in Catat Kontak.
// Nobody answered within the minutes of SET-20 (0577): the number of the homes of Central CS, the manager and the owner opens this view.
export const LATE = ["late", "Lewat Batas Balas"] as const;
export const CALL_FILTERS = [["call_today", "Hubungi Lagi Hari Ini"], ["call_late", "Hubungi Lagi Terlambat"]] as const;
export const CONTACT_RESULT: Record<string, string> = { dijawab: "Dijawab", tidak_merespons: "Tidak merespons", minta_dihubungi_lagi: "Minta dihubungi lagi" };
export const SCOPE_FILTERS = [["all", "Semua"], ["mine", "Milikku"], ["unassigned", "Belum Ditugaskan"]] as const;
// Tindak Lanjut (PR-30; T-093): the view chips map to followup_list filters; the done outcomes are FOLLOWUP_DONE_OUTCOMES.
export const FU_VIEWS = [["terbuka", "Semua terbuka", "open"], ["hari-ini", "Jatuh tempo hari ini", "due_today"], ["terlambat", "Terlambat", "overdue"], ["selesai", "Selesai", "closed"]] as const;
export const DONE_OUTCOME: Record<string, string> = {
  dihubungi: "Sudah dihubungi", jadwal_dibuat: "Janji dibuat", sudah_bayar: "Sudah bayar", tidak_tertarik: "Tidak tertarik",
  tidak_merespons: "Tidak merespons", lainnya: "Lainnya",
};
/** What came of a closed task; "dilewati" = passed over with a reason. */
export const outcomeOf = (x: { outcome: string | null }) => (x.outcome === "dilewati" ? "Dilewati" : DONE_OUTCOME[x.outcome ?? ""] ?? "Selesai");
export const FU_DONE: Record<string, string> = {
  "tl-done": "Tindak lanjut ditandai selesai.", "tl-dismiss": "Tindak lanjut dilewati.", "tl-snooze": "Tindak lanjut ditunda.", "tl-lagi": "Dicatat tidak merespons. Tugas muncul lagi pada tanggal yang dipilih.",
  "tl-assign": "Tindak lanjut diambil.", "tl-unassign": "Tindak lanjut dilepas.",
};
// A line of the history that moved no stage says what was done, not the stage it already had.
export const EVENT: Record<string, string> = { assigned: "Penanganan diubah", routed: "Diarahkan ke cabang", patient_matched: "Dicocokkan dengan pasien",
  contact_changed: "Nama atau nomor dibetulkan", wanted_changed: "Perawatan yang diminati diubah" };
const dayFmt = new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
// A calendar date (YYYY-MM-DD) as "1 Des 2026".
export const dayText = (d: string) => (/^\d{4}-\d{2}-\d{2}/.test(d) ? dayFmt.format(new Date(`${d.slice(0, 10)}T00:00:00Z`)) : d);
export const addDays = (d: string, n: number) => {
  const x = new Date(`${d.slice(0, 10)}T12:00:00Z`);
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
};

const speed = (m: number) => (m < 1 ? "< 1 menit" : m < 60 ? `${m} menit` : m < 1440 ? `${Math.floor(m / 60)} jam` : `${Math.floor(m / 1440)} hari`); // the steps of "Belum dibalas" (waited in pesan/labels.ts)
/** How fast the first answer came. A lead made from a chat that staff had already answered has an answer older than itself: no speed to name. */
export const answered = (x: { created_at: string; first_response_at: string | null; response_minutes: number | null }): string | null =>
  !x.first_response_at || x.response_minutes == null ? null
  : Date.parse(x.first_response_at) < Date.parse(x.created_at) ? "Sudah dibalas di Pesan sebelum menjadi lead"
  : `Dibalas dalam ${speed(x.response_minutes)}`;
