// Why a clinic is not well, and how far its preparation is (drizzle/0402: vendor_tenant_health_reasons, vendor_clinic_stage), in words.
// Counts, codes and ages only: which clinic, what waits, since when. Pure: pages, the home and client parts import it.
import { blockerLabel, checklistPlace } from "../checklist/labels";
import type { StatusTone as Tone } from "../../../components/ui/status-badge";

export type HealthReason = { code: string; tone: "alert" | "warning" | "info"; count: number; oldest_seconds: number | null };
export type ClinicStage = {
  step: "invite_none" | "invite_approval" | "invite_sent" | "invite_expired" | "agreement" | "ready_to_start" | "preparing" | "ready_to_open";
  total: number | null; open: number; clinic_open: number; vendor_open: number; blockers: string[]; changed_at: string; still_days: number;
};
/** Preparation without any change for longer than this asks for a call. */
export const STILL_DAYS = 7;

const N = new Intl.NumberFormat("id-ID");
export function ageWords(seconds: number): string {
  const min = Math.max(1, Math.floor(seconds / 60));
  if (min < 60) return `${min} menit`;
  if (min < 1440) return `${Math.floor(min / 60)} jam`;
  return `${N.format(Math.floor(min / 1440))} hari`;
}
const since = (r: HealthReason) => (r.oldest_seconds === null ? "" : `, paling lama ${ageWords(r.oldest_seconds)}`);
const REASON: Record<string, (r: HealthReason) => string> = {
  events_waiting: (r) => `${N.format(r.count)} proses sistem tertunda${since(r)}`,
  events_failed: (r) => `${N.format(r.count)} proses sistem gagal dan berhenti dicoba`,
  whatsapp_waiting: (r) => `${N.format(r.count)} pesan WhatsApp belum terkirim${since(r)}`,
  whatsapp_failed: (r) => `${N.format(r.count)} pesan WhatsApp gagal dalam 24 jam`,
  satusehat_waiting: (r) => `${N.format(r.count)} data SATUSEHAT belum terkirim${since(r)}`,
  satusehat_failing: (r) => `${N.format(r.count)} kiriman SATUSEHAT gagal dalam 1 jam`,
  satusehat_failed: (r) => `${N.format(r.count)} kiriman SATUSEHAT gagal dalam 24 jam`,
  payment_rejected: (r) => `${N.format(r.count)} kabar pembayaran ditolak dalam 24 jam`,
  meta_rejected: (r) => `${N.format(r.count)} kabar dari WhatsApp ditolak dalam 24 jam`,
  whatsapp_not_connected: (r) => `WhatsApp belum dihubungkan, ${N.format(r.count)} pesan menunggu`,
  satusehat_not_connected: (r) => `SATUSEHAT belum dihubungkan, ${N.format(r.count)} data menunggu`,
};
export const reasonWords = (r: HealthReason): string => (Object.hasOwn(REASON, r.code) ? REASON[r.code](r) : "Ada hal lain yang perlu dicek");

/** What to do about it: the page that shows it, and who can act. */
export const reasonHelp = (code: string): string =>
  code.startsWith("satusehat_not") || code.startsWith("whatsapp_not") ? "Bukan gangguan. Terkirim sendiri setelah klinik menghubungkannya."
    : code.startsWith("events_") ? "Periksa proses sistem di Kesehatan Sistem."
      : code === "payment_rejected" || code === "meta_rejected" ? "Periksa kunci layanannya di Integrasi."
        : "Periksa antreannya di Kesehatan Sistem, lalu kabari klinik bila lama.";

export const HEALTH: Record<"ok" | "warning" | "alert", { word: string; tone: Tone }> = {
  ok: { word: "Normal", tone: "success" }, warning: { word: "Perlu dicek", tone: "warning" }, alert: { word: "Gangguan", tone: "blocked" },
};

/** "Menunggu Klinik" or "Menunggu KlinikMu": the first open point in the order the clinic works through them decides. */
export const orderedBlockers = (b: readonly string[]): string[] => [...b].sort((x, y) => checklistPlace(x) - checklistPlace(y) || x.localeCompare(y));
export const isOurs = (b: string) => b.startsWith("vendor:") || /^checklist:(payment_port|waba|satusehat|not_seeded)$/.test(b);

export type StageView = { word: string; tone: Tone; turn: "Klinik" | "KlinikMu"; next: string; done: number | null; total: number | null };
export function stageView(s: ClinicStage): StageView {
  const first = orderedBlockers(s.blockers);
  const clinicFirst = first.find((b) => !isOurs(b));
  const done = s.total === null ? null : Math.max(0, s.total - s.open);
  switch (s.step) {
    case "invite_none": return { word: "Belum diundang", tone: "warning", turn: "KlinikMu", next: "Undang Owner klinik", done, total: s.total };
    case "invite_approval": return { word: "Undangan diperiksa", tone: "warning", turn: "KlinikMu", next: "Pemilik Platform lain menyetujui undangan Owner", done, total: s.total };
    case "invite_expired": return { word: "Undangan kedaluwarsa", tone: "warning", turn: "KlinikMu", next: "Undang Owner lagi", done, total: s.total };
    case "invite_sent": return { word: "Menunggu Owner", tone: "neutral", turn: "Klinik", next: "Owner membuka tautan undangan dan membuat akun", done, total: s.total };
    case "agreement": return { word: "Menunggu perjanjian", tone: "neutral", turn: "Klinik", next: "Owner menyetujui Perjanjian Pengolahan Data", done, total: s.total };
    case "ready_to_start": return { word: "Siap disiapkan", tone: "warning", turn: "KlinikMu", next: "Mulai penyiapan klinik", done, total: s.total };
    case "ready_to_open": return { word: "Siap dibuka", tone: "success", turn: "KlinikMu", next: "Mulai beroperasi", done, total: s.total };
    default: return { word: "Sedang disiapkan", tone: "neutral", turn: clinicFirst ? "Klinik" : "KlinikMu", next: blockerLabel(clinicFirst ?? first[0] ?? ""), done, total: s.total };
  }
}
