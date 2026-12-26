// Keluhan labels (UX-28, 19:93, PR-43; T-057): shared by the pages, the actions and the forms.
import { ROLE_LABEL } from "../../../components/shell/nav";

type Tone = "neutral" | "warning" | "success" | "danger";
export const KIND_LABEL: Record<string, string> = { klinis: "Klinis", layanan: "Layanan" };
export const TRIAGE: Record<string, { tone: Tone; label: string }> = {
  merah: { tone: "danger", label: "Merah" },
  kuning: { tone: "warning", label: "Kuning" },
  hijau: { tone: "success", label: "Hijau" },
};
// The signs of each level and what to do at once when it is MERAH (rulebook 113). PROVISIONAL until the responsible doctor confirms them; 119 is the national
// number for an ambulance (Permenkes 19/2016).
export const TRIAGE_SIGNS: Record<string, string> = {
  merah: "Sulit bernapas, menelan atau berbicara; wajah atau lidah bengkak; pingsan, kejang atau bingung; pandangan terganggu; lemah satu sisi atau sakit kepala hebat mendadak; kulit pucat, kebiruan, berpola jaring, menghitam, baal atau makin nyeri setelah filler; demam dengan kemerahan yang cepat meluas.",
  kuning: "Lepuh, nanah, atau nyeri dan bengkak yang memburuk.",
  hijau: "Kemerahan ringan, kulit kering, memar kecil, atau pertanyaan.",
};
export const EMERGENCY = [
  "Sulit bernapas, wajah atau lidah bengkak, pingsan, kejang, pandangan terganggu, atau lemah satu sisi: pasien ke IGD terdekat sekarang atau panggil ambulans 119. Telepon dokter pada saat yang sama.",
  "Kulit pucat, kebiruan, menghitam, baal atau makin nyeri setelah filler: hubungi dokter sekarang. Pasien datang ke klinik hanya bila dokter dan hyaluronidase ada di sana, bila tidak langsung ke rumah sakit.",
];
// For the patient's filler card (rulebook 118): when to go to a hospital at once. PROVISIONAL as above.
export const FILLER_SIGNS = [
  "Kulit pucat, kebiruan, berpola jaring atau menghitam",
  "Nyeri yang makin hebat, atau kulit menjadi baal",
  "Pandangan kabur, gelap atau hilang",
  "Sulit bernapas, wajah atau lidah bengkak, pingsan, bicara sulit atau lemah satu sisi",
] as const;
// The longest MERAH runs, whatever value was saved before the limit (0257 complaint_due_at).
const RED_MINUTES = 15;
// The response time is the tenant's SET-31 value, the target the task then runs on.
export type TriageTargets = { merah: number; kuning: number; hijau: number };
// SET-31 units (registry): merah and kuning in minutes, hijau in working hours.
const minutes = (m: number) => (m % 60 === 0 ? `${m / 60} jam` : m > 60 ? `${Math.floor(m / 60)} jam ${m % 60} menit` : `${m} menit`);
export function triageHint(t: "merah" | "kuning" | "hijau", targets: TriageTargets): string {
  return `Ditangani dalam ${t === "hijau" ? `${targets.hijau} jam kerja` : minutes(t === "merah" ? Math.min(targets.merah, RED_MINUTES) : targets[t])}.`;
}
export const CATEGORY_LABEL: Record<string, string> = { waktu_tunggu: "Waktu tunggu", tagihan: "Tagihan", sikap_staf: "Sikap staf", lainnya: "Lainnya" };
export const STATE: Record<string, { tone: Tone; label: string }> = {
  open: { tone: "warning", label: "Baru" },
  in_progress: { tone: "neutral", label: "Ditangani" },
  resolved: { tone: "success", label: "Selesai" },
};
export const SOURCE_LABEL: Record<string, string> = { visit_note: "Catatan kunjungan", staff_flag: "Laporan staf", pharmacist: "Laporan apoteker", message: "Pesan pasien", followup_call: "Telepon tindak lanjut" };
export const OUTCOME_LABEL: Record<string, string> = {
  kontrol_gratis: "Kontrol gratis", edukasi: "Edukasi pasien", resep_tambahan: "Resep tambahan", rujuk: "Dirujuk",
  penjelasan: "Penjelasan kepada pasien", jadwal_ulang: "Jadwal ulang", eskalasi_tagihan: "Diteruskan ke keuangan", pembinaan_staf: "Pembinaan staf", lainnya: "Lainnya",
};
export const KLINIS_OUTCOMES = ["kontrol_gratis", "edukasi", "resep_tambahan", "rujuk", "jadwal_ulang", "lainnya"] as const;
export const LAYANAN_OUTCOMES = ["penjelasan", "jadwal_ulang", "eskalasi_tagihan", "pembinaan_staf", "kontrol_gratis", "lainnya"] as const;
export const EVENT_LABEL: Record<string, string> = {
  flagged: "Dilaporkan", taken: "Mulai ditangani", triaged: "Triase diubah", note: "Catatan", resolved: "Diselesaikan", reopened: "Dibuka kembali", escalated: "Melewati target, diteruskan",
};
// The contact log (VF-2).
export const CHANNEL_LABEL: Record<string, string> = { telepon: "Telepon", whatsapp: "WhatsApp", datang: "Di klinik" };
export const RECAP_READERS = new Set(["owner", "facility_head", "manager"]);
/** Who may add a photo to a complaint they may see; who may open one is decided by the database (media_readable, 0072). */
export const PHOTO_TAKERS = new Set(["bc", "doctor", "nurse"]);
const fmtDay = new Intl.DateTimeFormat("id-ID", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
export const dayName = (iso: string) => fmtDay.format(new Date(`${iso}T00:00:00Z`));
export const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
/** "hari ini", "besok", "lewat 3 hari" for the day to call again; days = that day minus today. */
export const callDay = (days: number) => (days === 0 ? "hari ini" : days === 1 ? "besok" : days > 1 ? `${days} hari lagi` : `lewat ${-days} hari`);
// One role vocabulary for the app (nav.ts is canonical, D-36).
export const roleLabel = (role: string | null | undefined) => (role ? (ROLE_LABEL as Record<string, string>)[role] ?? role : "");
// Clock values for a row: "1 Des 2026, 13.15 WIB" and the time since a moment ("2 jam lalu"), from the request's clock.
const fmtAt = new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Jakarta" });
export const when = (iso: string) => `${fmtAt.format(new Date(iso))} WIB`;
export function since(iso: string, now: number): string {
  const m = Math.max(0, Math.floor((now - new Date(iso).getTime()) / 60_000));
  if (m < 1) return "baru saja";
  if (m < 60) return `${m} menit lalu`;
  if (m < 48 * 60) return `${Math.floor(m / 60)} jam lalu`;
  return `${Math.floor(m / 1440)} hari lalu`;
}
// Time left to (or past) a response target, in words: "1 jam 40 menit lagi" / "lewat 25 menit".
const span = (x: number) => (x >= 1440 ? `${Math.floor(x / 1440)} hari` : x >= 60 ? `${Math.floor(x / 60)} jam${x % 60 ? ` ${x % 60} menit` : ""}` : `${x} menit`);
const minutesTo = (iso: string, now: number) => Math.round((new Date(iso).getTime() - now) / 60_000);
export function left(iso: string, now: number): string {
  const m = minutesTo(iso, now);
  return m >= 0 ? `${span(m)} lagi` : `lewat ${span(-m)}`;
}
// The badge of a task the database calls overdue: how long, never "0 menit".
export const overdueBy = (iso: string, now: number) => `Lewat target ${span(Math.max(1, -minutesTo(iso, now)))}`;
// Who handles which kind (DEC-066); the database decides, the pages only choose segments and controls.
export const HANDLES: Record<string, readonly ("klinis" | "layanan")[]> = {
  doctor: ["klinis"], nurse: ["klinis"], pharmacist: ["klinis"], facility_head: ["klinis", "layanan"], manager: ["layanan"],
};
export const FLAGGERS = new Set(["fo_cashier", "central_cs", "bc", "doctor", "nurse", "pharmacist", "facility_head", "manager"]);
// Who opens Keluhan: who reports, and the owner, who reads the service complaints and changes nothing (0257, owner question 24).
export const READERS = new Set([...FLAGGERS, "owner"]);
export const TABS: Record<string, readonly ("klinis" | "layanan")[]> = { ...HANDLES, owner: ["layanan"] };
// The levels, least urgent first: only a doctor chooses a lower one, with a note (rulebook 114).
export const LEVELS = ["hijau", "kuning", "merah"] as const;
// Outcomes that need a new appointment, and the roles that ask for one in the room (Minta Jadwal Kontrol).
export const NEW_DATE = new Set(["kontrol_gratis", "jadwal_ulang"]);
export const ROOM_ROLES = new Set(["doctor", "nurse"]);
export const DOCTORS = new Set(["doctor", "facility_head"]);
