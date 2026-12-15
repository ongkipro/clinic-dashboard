// Konsol Vendor › Audit Vendor labels (UX-47). The vendor action log stores machine codes (vendor_actions.action / reason_code, closed
// vocabulary written by vendor_log in the migrations); the screen shows Indonesian. An unknown code shows as itself, so a new action is
// never hidden. The CSV export keeps the codes.
import { isDemoState, STATE_LABEL } from "../../../modules/vendor/demo/labels";
import { VENDOR_ROLE_LABEL } from "../_lib/shell";
import type { VendorRole } from "../_lib/server";

export const ACTION_LABEL: Record<string, string> = {
  tenant_create: "Tenant dibuat",
  tenant_onboarding: "Onboarding dimulai",
  tenant_live: "Tenant diaktifkan",
  tenant_advance: "Status tenant diubah",
  owner_invite_request: "Undangan Owner diajukan",
  owner_invite_approve: "Undangan Owner disetujui",
  owner_invite_cancel: "Undangan Owner dibatalkan",
  owner_invite_accepted: "Undangan Owner diterima",
  checklist_set: "Ceklis onboarding diperbarui",
  onboarding_invite: "Undangan staf klinik disiapkan",
  onboarding_read: "Data onboarding dibaca",
  onboarding_write: "Data onboarding diubah",
  vendor_bootstrap: "Konsol vendor disiapkan",
  vendor_staff_create: "Anggota Tim Vendor ditambahkan",
  vendor_staff_update: "Anggota Tim Vendor diubah",
  vendor_staff_role: "Peran Tim Vendor diubah",
  vendor_staff_invite: "Undangan Tim Vendor dibuat",
  vendor_staff_invite_cancel: "Undangan Tim Vendor dibatalkan",
  vendor_staff_invite_accept: "Undangan Tim Vendor diterima",
  password_changed: "Kata sandi akun diubah",
  vendor_ip_allowlist: "Daftar alamat jaringan diubah",
  vendor_template_save: "Templat global disimpan",
  vendor_actions_export: "Log audit diekspor",
  support_open: "Sesi dukungan diajukan",
  support_extend: "Sesi dukungan diperpanjang",
  support_end: "Sesi dukungan diakhiri",
  support_bind: "Data dibaca dalam sesi dukungan",
  support_scope_decide: "Lingkup sesi dukungan diputuskan",
  billing_read: "Tagihan server dibaca",
  billing_request: "Pengajuan tagihan dibuat",
  billing_decide: "Pengajuan tagihan diputuskan",
  billing_cancel: "Pengajuan tagihan dibatalkan",
  billing_issue: "Tagihan diterbitkan",
  billing_attempt_note: "Referensi dukungan pembayaran dicatat",
  vendor_invoice_issue: "Tagihan server terbit",
  vendor_invoice_settled: "Tagihan server lunas",
  vendor_bayar_finish: "Pembayaran tagihan selesai",
  vendor_advice_amount_mismatch: "Nominal rekonsiliasi berbeda",
  request_consume: "Pengajuan diterapkan sistem",
  request_decide: "Pengajuan diputuskan",
  request_cancel: "Pengajuan dibatalkan",
  request_unknown: "Pengajuan tidak dikenal",
  actions_read: "Log audit dibaca",
  profile_read: "Profil vendor dibaca",
  integrations_read: "Status integrasi dibaca",
  health_read: "Kesehatan platform dibaca",
  flags_read: "Fitur tender dibaca",
  templates_read: "Templat global dibaca",
  console_open: "Konsol dibuka",
  console_tenants: "Daftar tenant dibaca",
  console_tenant_detail: "Detail tenant dibaca",
  console_checklist: "Ceklis onboarding dibaca",
  console_support_list: "Daftar sesi dukungan dibaca",
  console_staff_list: "Daftar Tim Vendor dibaca",
  profile_save: "Profil vendor disimpan",
  vendor_ip_enforcement: "Pembatasan alamat jaringan diubah",
  residency_opinion_set: "Pendapat hukum lokasi data dicatat",
  evidence_submit: "Bukti kepatuhan vendor diajukan",
  evidence_approve: "Bukti kepatuhan vendor disetujui",
  evidence_reject: "Bukti kepatuhan vendor ditolak",
  evidence_revoke: "Bukti kepatuhan vendor dicabut",
  evidence_decide: "Bukti kepatuhan vendor diputuskan",
  lifecycle_request: "Perubahan status tenant diajukan",
  lifecycle_decide: "Perubahan status tenant diputuskan",
  lifecycle_cancel: "Perubahan status tenant dibatalkan",
  console_lifecycle_list: "Pengajuan status tenant dibaca",
  payment_webhook_drop: "Webhook pembayaran ditolak",
  meta_webhook_drop: "Webhook Meta ditolak",
  // HYG-AUDIT-94 Pengajuan Demo (0185)
  demo_applications_read: "Daftar pengajuan demo dibaca",
  demo_application_read: "Pengajuan demo dibaca",
  demo_application_update: "Pengajuan demo diperbarui",
};

// Refusal and detail codes (vendor_actions.reason_code). Role changes carry the role: role_added_<role> / role_removed_<role>.
const REASON_LABEL: Record<string, string> = {
  ip_not_allowed: "Alamat jaringan tidak diizinkan",
  role_not_held: "Peran tidak memiliki akses",
  totp_not_verified: "Verifikasi dua langkah kedaluwarsa",
  vendor_staff_inactive: "Akun vendor tidak aktif",
  not_vendor_staff: "Bukan anggota Tim Vendor",
  no_session: "Sesi tidak ada",
  invalid_input: "Isian tidak valid",
  not_found: "Data tidak ditemukan",
  tenant_not_found: "Tenant tidak ditemukan",
  grant_not_active: "Izin onboarding tidak aktif",
  not_onboarding: "Tenant tidak dalam onboarding",
  rate_limited: "Batas permintaan tercapai",
  row_limit_exceeded: "Melebihi batas baris",
  invalid_range: "Rentang tanggal tidak valid",
  range_too_wide: "Rentang tanggal terlalu lebar",
  approver_is_requester: "Penyetuju sama dengan pengaju",
  approver_is_subject: "Penyetuju adalah orang yang diubah",
  last_platform_owner: "Pemilik Platform terakhir",
  self_change: "Mengubah akun sendiri",
  already_pending: "Sudah ada pengajuan menunggu",
  already_decided: "Sudah diputuskan",
  not_pending: "Tidak menunggu keputusan",
  list: "Daftar",
  enabled: "Diaktifkan",
  disabled: "Dinonaktifkan",
  read: "Dibaca",
  exported: "Diekspor",
  added: "Ditambahkan",
  removed: "Dihapus",
  lockout: "Akun dikunci sementara",
  profile_missing: "Profil vendor belum diisi",
  note: "Catatan ditambahkan",
  stale_state: "Status sudah diubah orang lain",
};

export function actionLabel(code: string): string {
  return ACTION_LABEL[code] ?? code;
}

export function roleLabel(code: string | null): string {
  if (!code) return "—";
  return VENDOR_ROLE_LABEL[code as VendorRole] ?? code;
}

// support_session_end(…, p_reason) logs `ended_<reason>` (drizzle/0046_support_session_rules.sql).
const ENDED_BY: Record<string, string> = {
  operator: "Diakhiri oleh staf dukungan",
  owner: "Diakhiri oleh Owner klinik",
  expired: "Berakhir karena waktu habis",
  tenant_closed: "Berakhir karena klinik ditutup",
};

// The sub-line of a row: a role change names the role, a refusal says why. (A checklist row's item is not in the log — vendor_log
// stores the item row id, not its key — so it cannot be named here without a reader change.)
export function reasonLabel(code: string | null): string | null {
  if (!code) return null;
  const role = /^role_(added|removed)_(.+)$/.exec(code);
  if (role) return `${role[1] === "added" ? "Peran ditambahkan" : "Peran dicabut"}: ${roleLabel(role[2])}`;
  const ended = /^ended_(.+)$/.exec(code);
  if (ended) return ENDED_BY[ended[1]] ?? `Diakhiri: ${ended[1]}`;
  // A demo application's new state: state_<state> (vendor_console_demo_application_set, 0185).
  const state = /^state_(.+)$/.exec(code)?.[1];
  if (isDemoState(state)) return `Status: ${STATE_LABEL[state]}`;
  return REASON_LABEL[code] ?? code;
}
