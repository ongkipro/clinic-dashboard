// Why a clinic is not well, and how far its preparation is (drizzle/0402: vendor_tenant_health_reasons, vendor_clinic_stage), in words.
// Counts, codes and ages only: which clinic, what waits, since when. Pure: pages, the home and client parts import it.
import { blockerLabel, checklistPlace } from "../checklist/labels";
// Not imported from the badge (a .tsx file): the worker build reaches this file through demo.ts and compiles no JSX (tests/platform/worker-runner.test.ts).
type Tone = "success" | "warning" | "danger" | "neutral" | "blocked";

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
  audit_broken: () => "Log audit klinik ini tidak utuh",
  events_waiting: (r) => `${N.format(r.count)} proses sistem tertunda${since(r)}`,
  events_failed: (r) => `${N.format(r.count)} proses sistem gagal dan berhenti dicoba`,
  whatsapp_waiting: (r) => `${N.format(r.count)} pesan WhatsApp belum terkirim${since(r)}`,
  whatsapp_failed: (r) => `${N.format(r.count)} pesan WhatsApp gagal dalam 24 jam`,
  satusehat_waiting: (r) => `${N.format(r.count)} data SATUSEHAT belum terkirim${since(r)}`,
  satusehat_failing: (r) => `${N.format(r.count)} kiriman SATUSEHAT gagal dalam 1 jam`,
  satusehat_failed: (r) => `${N.format(r.count)} kiriman SATUSEHAT gagal dalam 24 jam`,
  payment_rejected: (r) => `${N.format(r.count)} kabar pembayaran ditolak dalam 24 jam`,
  meta_waiting: (r) => `${N.format(r.count)} kabar masuk dari WhatsApp belum diproses${since(r)}`,
  meta_rejected: (r) => `${N.format(r.count)} kabar dari WhatsApp ditolak dalam 24 jam`,
  export_failed: (r) => `Ekspor data klinik gagal${r.oldest_seconds === null ? "" : `, diminta ${ageWords(r.oldest_seconds)} lalu`}`,
  whatsapp_not_connected: (r) => `WhatsApp belum dihubungkan, ${N.format(r.count)} pesan menunggu`,
  satusehat_not_connected: (r) => `SATUSEHAT belum dihubungkan, ${N.format(r.count)} data menunggu`,
};
export const reasonWords = (r: HealthReason): string => (Object.hasOwn(REASON, r.code) ? REASON[r.code](r) : "Ada hal lain yang perlu dicek");

// What the clinic notices, what to check and who can repair it. No page has a button to run a failed process again: the person who runs the server does that
// with `pnpm events:retry` (0463).
const HELP: Record<string, string> = {
  audit_broken: "Ada catatan yang diubah atau hilang di luar aplikasi. Jangan ubah database; bandingkan dengan salinan dan cadangan.",
  export_failed: "Klinik belum menerima salinan datanya. Cari sebabnya di log dengan kode klinik, lalu minta Owner memulai ekspor baru.",
  events_waiting: "Pemberitahuan, angka, atau jurnal di klinik terlambat berubah. Lihat dulu tanda proses latar belakang. Bila proses itu berjalan, minta pengelola server membaca log dengan kode klinik.",
  events_failed: "Satu perubahan tidak diteruskan, misalnya pemberitahuan atau jurnal, dan tidak dicoba lagi. Minta pengelola server memperbaiki sebabnya, lalu menjalankan pnpm events:retry.",
  whatsapp_waiting: "Pasien belum menerima pengingat atau kabar. Lihat tanda proses latar belakang dan akun WhatsApp di halaman klinik. Kabari klinik bila lebih dari satu jam.",
  whatsapp_failed: "Pasien tidak menerima pesannya, klinik melihatnya di Pesan. Cocokkan kode gagalnya, lalu periksa mutu nomor dan batas kirim di halaman klinik.",
  satusehat_waiting: "Pelayanan klinik tetap berjalan, tetapi datanya belum sampai ke SATUSEHAT. Lihat tanda proses latar belakang, lalu kodenya bila ada.",
  satusehat_failing: "Pelayanan klinik tetap berjalan. Kode http berarti layanan SATUSEHAT menolak atau terganggu; kode lain berarti ada data klinik yang harus dilengkapi Admin Pusat di menu SATUSEHAT.",
  satusehat_failed: "Pelayanan klinik tetap berjalan. Kode http berarti layanan SATUSEHAT menolak atau terganggu; kode lain berarti ada data klinik yang harus dilengkapi Admin Pusat di menu SATUSEHAT.",
  payment_rejected: "Pembayaran QRIS atau VA pasien bisa masih tampak belum lunas di kasir. Minta kasir mencocokkan dengan mutasi sebelum menagih lagi, lalu periksa kunci pembayaran klinik.",
  meta_waiting: "Pesan pasien terlambat muncul di Pesan klinik. Lihat tanda proses latar belakang.",
  meta_rejected: "Pesan masuk atau status kirim klinik bisa tidak muncul. Tanda tangan dari Meta tidak cocok: periksa kunci aplikasi Meta milik KlinikMu.",
  whatsapp_not_connected: "Bukan gangguan. Terkirim sendiri setelah klinik menghubungkannya.",
  satusehat_not_connected: "Bukan gangguan. Terkirim sendiri setelah klinik menghubungkannya.",
};
export const reasonHelp = (code: string): string => (Object.hasOwn(HELP, code) ? HELP[code] : "Minta pengelola server membaca log dengan kode klinik.");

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
    case "invite_approval": return { word: "Undangan diperiksa", tone: "warning", turn: "KlinikMu", next: "Pemilik Platform menyetujui undangan Owner", done, total: s.total };
    case "invite_expired": return { word: "Undangan kedaluwarsa", tone: "warning", turn: "KlinikMu", next: "Undang Owner lagi", done, total: s.total };
    case "invite_sent": return { word: "Menunggu Owner", tone: "neutral", turn: "Klinik", next: "Owner membuka tautan undangan dan membuat akun", done, total: s.total };
    case "agreement": return { word: "Menunggu perjanjian", tone: "neutral", turn: "Klinik", next: "Owner menyetujui Perjanjian Pengolahan Data", done, total: s.total };
    case "ready_to_start": return { word: "Siap disiapkan", tone: "warning", turn: "KlinikMu", next: "Mulai penyiapan klinik", done, total: s.total };
    case "ready_to_open": return { word: "Siap dibuka", tone: "success", turn: "KlinikMu", next: "Mulai beroperasi", done, total: s.total };
    default: return { word: "Sedang disiapkan", tone: "neutral", turn: clinicFirst ? "Klinik" : "KlinikMu", next: blockerLabel(clinicFirst ?? first[0] ?? ""), done, total: s.total };
  }
}
