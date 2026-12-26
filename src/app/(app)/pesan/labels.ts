// Pesan copy (UX-17, 17:56, 19:163/167/223; T-090): segments Percakapan · Balasan Cepat · Templat WhatsApp · Nomor WhatsApp per role, filters, states, in Bahasa Indonesia.
import type { Role } from "../../../auth/policy";
import { pageTabsFor } from "../../../components/shell/nav";
import type { StatusTone } from "../../../components/ui/status-badge";
import { formatPhone } from "../../../lib/phone";
import { momentAt } from "../branch-time";

type Seg = "percakapan" | "balasan" | "templat" | "nomor";
const SEGS: Record<Seg, { label: string; href: string; roles: string[] }> = {
  percakapan: { label: "Percakapan", href: "/pesan", roles: ["central_cs", "fo_cashier", "bc", "manager", "owner"] },
  balasan: { label: "Balasan Cepat", href: "/pesan/balasan", roles: ["central_cs", "fo_cashier", "bc", "manager", "owner", "admin_pusat"] },
  templat: { label: "Templat WhatsApp", href: "/pesan/templat", roles: ["owner", "admin_pusat", "marketing", "central_cs", "fo_cashier", "bc", "manager", "auditor"] },
  nomor: { label: "Nomor WhatsApp", href: "/pesan/nomor", roles: ["owner", "admin_pusat", "central_cs", "marketing", "manager", "fo_cashier", "bc", "auditor"] },
};
export const canSee = (role: string, s: Seg) => SEGS[s].roles.includes(role);
export const SEGMENTS = (role: string, active: Seg) =>
  (Object.keys(SEGS) as Seg[]).filter((s) => canSee(role, s)).map((s) => ({ label: SEGS[s].label, href: SEGS[s].href, active: s === active }));
// The sections as a page shows them: tabs under the title. A role whose menu already puts a tab bar over Templat WhatsApp (Admin Pusat, Marketing)
// gets a section that bar does not hold as a link beside the title instead of a second row of tabs.
export function sections(role: string, active: Seg) {
  const segs = SEGMENTS(role, active);
  if (segs.length < 2) return {};
  const bar = pageTabsFor(role as Role, "templat-wa").map((t) => t.href);
  if (bar.length === 0) return { tabs: segs, tabsLabel: "Bagian Pesan" };
  return { secondary: (Object.keys(SEGS) as Seg[]).filter((s) => s !== active && canSee(role, s) && !bar.includes(SEGS[s].href)).map((s) => ({ label: SEGS[s].label, href: SEGS[s].href })) };
}

/** A conversation label as people read it: stored as a key, `ubah_jadwal` (0105). */
export const labelText = (key: string) => key.replaceAll("_", " ");

// The notice after a conversation action (the page shows it from ?ok=).
// Cocokkan Pasien when the chat's number is not on the patient (P27; the codes of inbox_conversation_update, kept in the activity log).
export const MATCH_REASON: Record<string, string> = { nomor_baru: "Nomor baru pasien ini", nomor_kedua: "Nomor kedua pasien ini", nomor_keluarga: "Nomor keluarga atau wali pasien" };
export const DONE: Record<string, string> = {
  assign: "Percakapan ditugaskan.", unassign: "Penugasan dilepas.", route: "Percakapan diarahkan ke cabang.",
  answered: "Dicatat sudah dibalas di WhatsApp.", close: "Percakapan ditandai selesai.", reopen: "Percakapan dibuka lagi.",
  match: "Percakapan dicocokkan dengan pasien.", // HYG-AUDIT-48: Cocokkan Pasien › Pilih
};
export const FILTERS = [
  ["all", "Semua"], ["unanswered", "Belum Dibalas"], ["unassigned", "Belum Ditugaskan"], ["mine", "Milikku"], ["closed", "Selesai"],
] as const;
// queued: a stored message WhatsApp did not answer for, or has not answered yet (sendInboxMessage): nobody can tell the two apart
export const STATUS: Record<string, [string, StatusTone]> = {
  received: ["Diterima", "neutral"], queued: ["Belum pasti terkirim", "warning"], sent: ["Terkirim", "neutral"], delivered: ["Sampai", "success"],
  read: ["Dibaca", "success"], failed: ["Gagal", "danger"],
};
export const outStatus = (m: { status: string }): [string, StatusTone] => STATUS[m.status] ?? STATUS.sent;
// The clinic's queued messages (reminders, aftercare, bills, promotions) WhatsApp did not answer for in the last 24 hours; null without any.
const PURPOSE: Record<string, string> = { care_reminder: "pengingat", aftercare: "aftercare", bill: "tagihan", promo: "promosi" };
export function unansweredText(rows: { purpose: string; count: number }[]): string | null {
  const by = new Map<string, number>();
  for (const r of rows) by.set(r.purpose, (by.get(r.purpose) ?? 0) + r.count);
  const total = [...by.values()].reduce((a, b) => a + b, 0);
  if (!total) return null;
  const parts = [...by].map(([k, c]) => `${c} ${PURPOSE[k] ?? "lainnya"}`).join(", ");
  return `${total} pesan belum pasti terkirim dalam 24 jam terakhir (${parts}). WhatsApp tidak menjawab dan pesan tidak dikirim ulang otomatis.`;
}
/** What a patient attached, in words; the technical type says nothing to the staff. */
export function mediaName(type: string | null) {
  const t = type ?? "";
  return t.startsWith("image/") ? "Foto" : t.startsWith("video/") ? "Video" : t.startsWith("audio/") ? "Pesan suara" : t ? "Dokumen" : "Lampiran";
}
export const TEMPLATE_STATUS: Record<string, [string, StatusTone]> = {
  draft: ["Draf", "draft"], pending: ["Ditinjau Meta", "warning"], approved: ["Disetujui", "success"], rejected: ["Ditolak", "danger"],
};
export const CATEGORY: Record<string, string> = { utility: "Utilitas", marketing: "Promosi", authentication: "Autentikasi" };
export const NUMBER_STATE: Record<string, [string, StatusTone]> = {
  number_pending_registration: ["Menunggu registrasi", "warning"], number_registered: ["Terdaftar", "neutral"],
  display_name_pending: ["Nama tampil ditinjau", "warning"], active: ["Aktif", "success"], quality_restricted: ["Kualitas dibatasi", "danger"],
  revoked: ["Dicabut", "locked"],
};
export const WABA_STATE: Record<string, string> = {
  not_connected: "Belum terhubung", signup_started: "Pendaftaran dimulai", token_exchanged: "Sedang dihubungkan", app_subscribed: "Sedang dihubungkan",
  number_pending_registration: "Nomor menunggu registrasi", number_registered: "Nomor terdaftar", display_name_pending: "Nama tampil ditinjau",
  active: "Aktif", verification_required: "Perlu verifikasi bisnis Meta", quality_restricted: "Kualitas dibatasi", revoked: "Dicabut",
};
// What Meta blocks for now (0451), in the reader's words; null = nothing.
export function restrictionText(w: { restriction: "start" | "all" | null; restricted_until: string | null }, tz: string): string | null {
  if (!w.restriction) return null;
  const end = w.restricted_until ? `sampai ${momentAt(w.restricted_until, tz)}` : "sampai Meta membukanya lagi";
  return w.restriction === "all" ? `Meta menghentikan WhatsApp klinik ${end}. Tidak ada pesan yang terkirim. Pesan dalam antrean menunggu, paling lama 3 hari.`
    : `Meta membatasi WhatsApp klinik ${end}. Pengingat, tagihan, dan promosi menunggu, paling lama 3 hari. Balasan ke pasien yang baru menulis tetap terkirim.`;
}
export const phone = (waId: string) => formatPhone(`+${waId}`);
// "sisa 3 jam 12 menit" until the 24 h window closes.
export function windowLeft(expires: string | null, now: string) {
  if (!expires) return null;
  const ms = new Date(expires).getTime() - new Date(now).getTime();
  if (ms <= 0) return null;
  const m = Math.floor(ms / 60000);
  return m >= 60 ? `${Math.floor(m / 60)} jam ${m % 60} menit` : `${m} menit`;
}
// Days and clocks of a chat in the zone of its branch (`tz`, from branchZones); the letters behind a clock come from clockAt (branch-time.ts).
const inZone = (iso: string, tz: string, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("id-ID", { ...o, timeZone: tz }).format(new Date(iso));
const dayOnly = (iso: string, tz: string) => inZone(iso, tz, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
const DAY = 86_400_000;
// The line between two days of a conversation: "Hari ini", "Kemarin" or the full date.
export function dayOf(iso: string, now: string, tz: string) {
  const day = dayOnly(iso, tz);
  if (day === dayOnly(now, tz)) return "Hari ini";
  return day === dayOnly(new Date(new Date(now).getTime() - DAY).toISOString(), tz) ? "Kemarin" : day;
}
// The time at the right of a conversation in the list: the clock today, else "Kemarin" or the date.
export function shortTime(iso: string, now: string, tz: string) {
  const day = dayOf(iso, now, tz);
  return day === "Hari ini" ? inZone(iso, tz, { timeStyle: "short" }) : day === "Kemarin" ? day : inZone(iso, tz, { day: "numeric", month: "short" });
}
// How long a message has waited for an answer: "5 menit", "3 jam", "2 hari".
export function waited(since: string | null, now: string) {
  if (!since) return "";
  const m = Math.max(1, Math.floor((new Date(now).getTime() - new Date(since).getTime()) / 60_000));
  return m < 60 ? `${m} menit` : m < 1440 ? `${Math.floor(m / 60)} jam` : `${Math.floor(m / 1440)} hari`;
}
