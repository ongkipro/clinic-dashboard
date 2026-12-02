// Keluhan labels (UX-28, 19:93, PR-43; T-057): shared by the pages, the actions and the forms.
import { ROLE_LABEL } from "../../../components/shell/nav";

type Tone = "neutral" | "warning" | "success" | "danger";
export const KIND_LABEL: Record<string, string> = { klinis: "Klinis", layanan: "Layanan" };
export const TRIAGE: Record<string, { tone: Tone; label: string }> = {
  merah: { tone: "danger", label: "Merah" },
  kuning: { tone: "warning", label: "Kuning" },
  hijau: { tone: "success", label: "Hijau" },
};
// What each level means; the response time is the tenant's SET-31 value (`triageHint`), the target the task then runs on.
const TRIAGE_MEANS: Record<string, string> = { merah: "Dugaan komplikasi berat", kuning: "", hijau: "Keluhan ringan" };
export type TriageTargets = { merah: number; kuning: number; hijau: number };
// SET-31 units (registry): merah and kuning in minutes, hijau in working hours.
const minutes = (m: number) => (m % 60 === 0 ? `${m / 60} jam` : m > 60 ? `${Math.floor(m / 60)} jam ${m % 60} menit` : `${m} menit`);
export function triageHint(t: "merah" | "kuning" | "hijau", targets: TriageTargets): string {
  const within = `ditangani dalam ${t === "hijau" ? `${targets.hijau} jam kerja` : minutes(targets[t])}`;
  return TRIAGE_MEANS[t] ? `${TRIAGE_MEANS[t]}, ${within}.` : `${within[0].toUpperCase()}${within.slice(1)}.`;
}
export const CATEGORY_LABEL: Record<string, string> = { waktu_tunggu: "Waktu tunggu", tagihan: "Tagihan", sikap_staf: "Sikap staf", lainnya: "Lainnya" };
export const STATE: Record<string, { tone: Tone; label: string }> = {
  open: { tone: "warning", label: "Baru" },
  in_progress: { tone: "neutral", label: "Ditangani" },
  resolved: { tone: "success", label: "Selesai" },
};
export const SOURCE_LABEL: Record<string, string> = { visit_note: "Catatan kunjungan", staff_flag: "Laporan staf", pharmacist: "Laporan apoteker", message: "Pesan pasien" };
export const OUTCOME_LABEL: Record<string, string> = {
  kontrol_gratis: "Kontrol gratis", edukasi: "Edukasi pasien", resep_tambahan: "Resep tambahan", rujuk: "Dirujuk",
  penjelasan: "Penjelasan kepada pasien", jadwal_ulang: "Jadwal ulang", eskalasi_tagihan: "Diteruskan ke keuangan", pembinaan_staf: "Pembinaan staf", lainnya: "Lainnya",
};
export const KLINIS_OUTCOMES = ["kontrol_gratis", "edukasi", "resep_tambahan", "rujuk", "jadwal_ulang", "lainnya"] as const;
export const LAYANAN_OUTCOMES = ["penjelasan", "jadwal_ulang", "eskalasi_tagihan", "pembinaan_staf", "kontrol_gratis", "lainnya"] as const;
export const EVENT_LABEL: Record<string, string> = {
  flagged: "Dilaporkan", taken: "Mulai ditangani", triaged: "Triase diubah", note: "Catatan", resolved: "Diselesaikan", reopened: "Dibuka kembali", escalated: "Melewati target, diteruskan",
};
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
export function left(iso: string, now: number): string {
  const m = Math.round((new Date(iso).getTime() - now) / 60_000);
  const span = (x: number) => (x >= 1440 ? `${Math.floor(x / 1440)} hari` : x >= 60 ? `${Math.floor(x / 60)} jam${x % 60 ? ` ${x % 60} menit` : ""}` : `${x} menit`);
  return m >= 0 ? `${span(m)} lagi` : `lewat ${span(-m)}`;
}
// Who handles which kind (DEC-066); the database decides, the pages only choose segments and controls.
export const HANDLES: Record<string, readonly ("klinis" | "layanan")[]> = {
  doctor: ["klinis"], nurse: ["klinis"], pharmacist: ["klinis"], facility_head: ["klinis", "layanan"], manager: ["layanan"],
};
export const FLAGGERS = new Set(["fo_cashier", "central_cs", "bc", "doctor", "nurse", "pharmacist", "facility_head", "manager"]);
