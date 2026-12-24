// Pesan copy (UX-17, 17:56, 19:163/167/223; T-090): segments Percakapan · Templat · Nomor per role, filters, states, in Bahasa Indonesia.
import type { Role } from "../../../auth/policy";
import { pageTabsFor } from "../../../components/shell/nav";
import type { StatusTone } from "../../../components/ui/status-badge";
import { formatPhone } from "../../../lib/phone";

type Seg = "percakapan" | "templat" | "nomor";
const SEGS: Record<Seg, { label: string; href: string; roles: string[] }> = {
  percakapan: { label: "Percakapan", href: "/pesan", roles: ["central_cs", "fo_cashier", "bc", "manager", "owner"] },
  templat: { label: "Templat", href: "/pesan/templat", roles: ["owner", "admin_pusat", "marketing", "central_cs", "fo_cashier", "bc", "manager", "auditor"] },
  nomor: { label: "Nomor", href: "/pesan/nomor", roles: ["owner", "admin_pusat", "central_cs", "marketing", "manager", "fo_cashier", "bc", "auditor"] },
};
export const canSee = (role: string, s: Seg) => SEGS[s].roles.includes(role);
export const SEGMENTS = (role: string, active: Seg) =>
  (Object.keys(SEGS) as Seg[]).filter((s) => canSee(role, s)).map((s) => ({ label: SEGS[s].label, href: SEGS[s].href, active: s === active }));
// The sections as a page shows them: tabs under the title. A role whose menu already puts a tab bar over Templat WhatsApp (Admin Pusat, Marketing:
// Otomasi | Templat WhatsApp) gets the other section as a link beside the title instead of a second row of tabs.
const FULL: Record<Seg, string> = { percakapan: "Percakapan", templat: "Templat WhatsApp", nomor: "Nomor WhatsApp" };
export function sections(role: string, active: Seg) {
  const segs = SEGMENTS(role, active);
  if (segs.length < 2) return {};
  if (pageTabsFor(role as Role, "templat-wa").length === 0) return { tabs: segs, tabsLabel: "Bagian Pesan" };
  return { secondary: (Object.keys(SEGS) as Seg[]).filter((s) => s !== active && canSee(role, s)).map((s) => ({ label: FULL[s], href: SEGS[s].href })) };
}

// The notice after a conversation action (the page shows it from ?ok=).
// Cocokkan Pasien when the chat's number is not on the patient (P27; the codes of inbox_conversation_update, kept in the activity log).
export const MATCH_REASON: Record<string, string> = { nomor_baru: "Nomor baru pasien ini", nomor_kedua: "Nomor kedua pasien ini", nomor_keluarga: "Nomor keluarga atau wali pasien" };
export const DONE: Record<string, string> = {
  assign: "Percakapan ditugaskan.", unassign: "Penugasan dilepas.", route: "Percakapan diarahkan ke cabang.",
  close: "Percakapan ditandai selesai.", reopen: "Percakapan dibuka lagi.",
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
const fmt = new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Jakarta" });
// lazy: conversations carry no branch zone; Jakarta clock labelled WIB (upgrade: the branch timezone in inbox_list / inbox_thread_get).
export const when = (iso: string | null) => (iso ? `${fmt.format(new Date(iso))} WIB` : "—");
export const phone = (waId: string) => formatPhone(`+${waId}`);
// "sisa 3 jam 12 menit" until the 24 h window closes.
export function windowLeft(expires: string | null, now: string) {
  if (!expires) return null;
  const ms = new Date(expires).getTime() - new Date(now).getTime();
  if (ms <= 0) return null;
  const m = Math.floor(ms / 60000);
  return m >= 60 ? `${Math.floor(m / 60)} jam ${m % 60} menit` : `${m} menit`;
}
const timeOnly = new Intl.DateTimeFormat("id-ID", { timeStyle: "short", timeZone: "Asia/Jakarta" });
const dayOnly = new Intl.DateTimeFormat("id-ID", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Jakarta" });
const dayShort = new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", timeZone: "Asia/Jakarta" });
const DAY = 86_400_000;
export const timeOf = (iso: string) => timeOnly.format(new Date(iso));
// The line between two days of a conversation: "Hari ini", "Kemarin" or the full date.
export function dayOf(iso: string, now: string) {
  const day = dayOnly.format(new Date(iso));
  if (day === dayOnly.format(new Date(now))) return "Hari ini";
  return day === dayOnly.format(new Date(new Date(now).getTime() - DAY)) ? "Kemarin" : day;
}
// The time at the right of a conversation in the list: the clock today, else "Kemarin" or the date.
export function shortTime(iso: string, now: string) {
  const day = dayOf(iso, now);
  return day === "Hari ini" ? timeOf(iso) : day === "Kemarin" ? day : dayShort.format(new Date(iso));
}
// How long a message has waited for an answer: "5 menit", "3 jam", "2 hari".
export function waited(since: string | null, now: string) {
  if (!since) return "";
  const m = Math.max(1, Math.floor((new Date(now).getTime() - new Date(since).getTime()) / 60_000));
  return m < 60 ? `${m} menit` : m < 1440 ? `${Math.floor(m / 60)} jam` : `${Math.floor(m / 1440)} hari`;
}
