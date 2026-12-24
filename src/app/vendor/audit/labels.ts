// Konsol Vendor › Audit Vendor labels (UX-47). The vendor action log stores machine codes (vendor_actions.action / reason_code, closed
// vocabulary written by vendor_log in the migrations); the screen shows Indonesian. An unknown code keeps its row and points to the CSV,
// which holds every code as stored.
import { isDemoState, STATE_LABEL } from "../../../modules/vendor/demo/labels";
import { VENDOR_ROLE_LABEL } from "../_lib/shell";
import type { VendorRole } from "../_lib/server";

export const ACTION_LABEL: Record<string, string> = {
  tenant_create: "Klinik ditambahkan",
  tenant_onboarding: "Onboarding dimulai",
  tenant_live: "Klinik mulai beroperasi",
  tenant_advance: "Status klinik diubah",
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
  billing_settings_read: "Pajak dan rekening tagihan dibaca",
  billing_decision_request: "Nilai tagihan server diajukan",
  billing_decision_decide: "Nilai tagihan server diputuskan",
  billing_decision_cancel: "Pengajuan nilai tagihan dibatalkan",
  billing_transfer_record: "Transfer bank dicatat",
  billing_transfer_decide: "Transfer bank diputuskan",
  billing_tax_invoice: "Nomor faktur pajak dicatat",
  billing_slip_file: "Bukti potong PPh 23 dibuka",
  billing_slip_decide: "Bukti potong PPh 23 diputuskan",
  vendor_invoice_issue: "Tagihan server terbit",
  vendor_invoice_settled: "Tagihan server lunas",
  vendor_bayar_finish: "Pembayaran tagihan selesai",
  vendor_advice_amount_mismatch: "Nominal rekonsiliasi berbeda",
  request_consume: "Pengajuan diterapkan sistem",
  request_decide: "Pengajuan diputuskan",
  request_cancel: "Pengajuan dibatalkan",
  request_unknown: "Pengajuan tidak dikenal",
  request_server_fee_change: "Perubahan biaya server diajukan",
  request_invoice_waiver: "Pembebasan tagihan diajukan",
  request_suspension: "Penangguhan klinik diajukan",
  request_reactivation: "Pengaktifan kembali klinik diajukan",
  request_exit: "Klinik keluar diajukan",
  request_closure: "Penutupan klinik diajukan",
  request_dual_identity: "Identitas ganda diajukan",
  actions_read: "Log audit dibaca",
  profile_read: "Profil vendor dibaca",
  integrations_read: "Status integrasi dibaca",
  health_read: "Kesehatan platform dibaca",
  flags_read: "Fitur khusus klinik dibaca",
  templates_read: "Templat global dibaca",
  console_open: "Konsol dibuka",
  console_tenants: "Daftar klinik dibaca",
  console_tenant_detail: "Detail klinik dibaca",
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
  lifecycle_request: "Perubahan status klinik diajukan",
  lifecycle_decide: "Perubahan status klinik diputuskan",
  lifecycle_cancel: "Perubahan status klinik dibatalkan",
  console_lifecycle_list: "Pengajuan status klinik dibaca",
  payment_webhook_drop: "Webhook pembayaran ditolak",
  meta_webhook_drop: "Webhook Meta ditolak",
  // HYG-AUDIT-94 Pengajuan Demo (0185)
  demo_applications_read: "Daftar pengajuan demo dibaca",
  demo_application_read: "Pengajuan demo dibaca",
  demo_application_update: "Pengajuan demo diperbarui",
  demo_application_clear: "Data pengajuan demo dihapus",
  demo_application_told: "Pemohon demo dikabari soal penghapusan data",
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
  tenant_not_found: "Klinik tidak ditemukan",
  grant_not_active: "Izin onboarding tidak aktif",
  not_onboarding: "Klinik tidak dalam onboarding",
  rate_limited: "Batas permintaan tercapai",
  row_limit_exceeded: "Melebihi batas baris",
  invalid_range: "Rentang tanggal tidak valid",
  range_too_wide: "Rentang tanggal terlalu lebar",
  approver_is_requester: "Penyetuju sama dengan pengaju",
  approver_is_subject: "Penyetuju adalah orang yang diubah",
  last_platform_owner: "Pemilik Platform terakhir",
  self_change: "Mengubah akun sendiri",
  tax_status: "Status PKP",
  tax_treatment: "Cara menghitung PPN",
  income_tax: "PPh 23",
  bank_account: "Rekening transfer",
  fee_bearer: "Pembayaran QRIS dan VA",
  settlement_rule: "Status lunas AutoLaris",
  settlement_rule_first: "Status lunas AutoLaris belum disetujui",
  status_has_other_meaning: "Status sudah punya arti lain",
  key_reused: "Kiriman yang sama dengan isi berbeda",
  reference_used: "Nomor referensi sudah dipakai",
  bill_without_vat: "Tagihan tanpa PPN",
  number_used: "Nomor faktur pajak sudah dipakai",
  already_pending: "Sudah ada pengajuan menunggu",
  already_decided: "Sudah diputuskan",
  not_pending: "Tidak menunggu keputusan",
  enabled: "Diaktifkan",
  disabled: "Dinonaktifkan",
  added: "Ditambahkan",
  removed: "Dihapus",
  lockout: "Akun dikunci sementara",
  profile_missing: "Profil vendor belum diisi",
  note: "Catatan ditambahkan",
  stale_state: "Status sudah diubah orang lain",
  became_tenant: "Sudah bergabung",
  cleared: "Data pemohon dihapus",
  stale_roles: "Peran sudah diubah orang lain",
  stale: "Bukti sudah diganti",
  config_changed: "Lokasi data berubah sejak bukti diajukan",
  checksum_mismatch: "Berkas tidak sama dengan yang tercatat",
  not_approved: "Belum disetujui",
  expired: "Masa berlaku lewat",
  unchanged: "Tidak ada yang berubah",
  roles_changed: "Peran diubah",
  approved: "Disetujui",
  rejected: "Ditolak",
  approved_by_owner: "Disetujui Owner klinik",
  rejected_by_owner: "Ditolak Owner klinik",
  awaiting_owner: "Menunggu persetujuan Owner klinik",
  active: "Aktif",
  not_open: "Sudah tidak terbuka",
  not_active: "Sesi tidak aktif",
  not_opener: "Bukan pembuka sesi",
  already_extended: "Sesi sudah pernah diperpanjang",
  needs_owner_approval: "Perlu persetujuan Owner klinik",
  not_supportable: "Jenis data tidak boleh dibuka",
  not_in_grant: "Di luar izin onboarding",
  tenant_closed: "Klinik sudah ditutup",
  totp_required: "Autentikator belum dipasang",
  dual_identity_not_approved: "Akun juga terhubung ke klinik",
  already_vendor_staff: "Sudah terdaftar di Tim Vendor",
  already_member: "Sudah menjadi staf klinik",
  vendor_account: "Email milik Tim Vendor",
  role_not_assignable: "Peran tidak bisa diberikan",
  owner_exists: "Klinik sudah punya Owner",
  owner_or_invitation_exists: "Klinik sudah punya Owner atau undangan",
  invitation_open: "Undangan sebelumnya masih berlaku",
  draft_open: "Undangan sebelumnya masih disiapkan",
  already_present: "Rentang sudah terdaftar",
  own_range: "Rentang memuat alamat pelaku",
  requester_inactive: "Pengaju sudah tidak aktif",
  effective_month_passed: "Bulan berlaku sudah lewat",
  not_a_step: "Urutan status tidak sesuai",
  amount_mismatch: "Nominal berbeda",
  issued: "Tagihan terbit",
  issued_partly_held: "Sebagian tagihan tertahan",
  held_tax_status: "Tertahan, keputusan pajak belum lengkap",
  nothing_due: "Tidak ada tagihan baru",
  suspension: "Penangguhan",
  reactivation: "Pengaktifan kembali",
  exit: "Klinik keluar",
  positive: "Kesimpulan: positif",
  negative: "Kesimpulan: negatif",
  inconclusive: "Kesimpulan: tidak tegas",
  kebijakan_privasi: "Kebijakan Privasi",
  syarat_ketentuan: "Syarat & Ketentuan",
  kebijakan_pembatalan: "Kebijakan Pembatalan",
  vendor_pse: "Pendaftaran PSE",
  vendor_residency_opinion: "Pendapat hukum lokasi data",
  vendor_satusehat_registration: "Registrasi vendor SATUSEHAT",
  vendor_meta_business: "Verifikasi bisnis Meta",
  vendor_processor_agreement_template: "Templat perjanjian pengolahan data",
  rejected_signature: "Tanda tangan tidak cocok",
  dropped_unknown_route: "Tujuan tidak dikenal",
  unknown_route: "Tujuan tidak dikenal",
  refused_event: "Isi ditolak",
};
// onboarding_read / onboarding_write: kind_<the configuration that was opened> (onboarding_grant_kinds, 0044).
const ONBOARDING_KIND: Record<string, string> = {
  branches: "Cabang", catalog: "Katalog", staff_invitations: "Undangan staf", imports: "Impor data", branding: "Tampilan klinik", templates: "Templat",
};
const STAFF_STATE: Record<string, string> = { active: "Aktif", suspended: "Nonaktif", exited: "Keluar" };

export function actionLabel(code: string): string {
  return Object.hasOwn(ACTION_LABEL, code) ? ACTION_LABEL[code] : "Aksi lain, kodenya ada di CSV";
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

// Detail codes that only repeat the action ("Log audit dibaca · Daftar"): no sub-line.
const REPEATS = new Set(["list", "read", "exported", "ticket_issued"]);

// The sub-line of a row: a role change names the role, a refusal says why. (A checklist row's item is not in the log — vendor_log
// stores the item row id, not its key — so it cannot be named here without a reader change.)
export function reasonLabel(code: string | null): string | null {
  if (!code || REPEATS.has(code)) return null;
  const role = /^role_(added|removed)_(.+)$/.exec(code);
  if (role) return `${role[1] === "added" ? "Peran ditambahkan" : "Peran dicabut"}: ${roleLabel(role[2])}`;
  const ended = /^ended_(.+)$/.exec(code);
  if (ended) return ENDED_BY[ended[1]] ?? "Sesi berakhir";
  if (code.startsWith("authority_")) return reasonLabel(code.slice(10)); // the caller's right ended during the action (0049)
  const kind = /^kind_(.+)$/.exec(code)?.[1];
  if (kind && Object.hasOwn(ONBOARDING_KIND, kind)) return ONBOARDING_KIND[kind];
  // A demo application's new state: state_<state> (vendor_console_demo_application_set, 0185).
  const state = /^state_(.+)$/.exec(code)?.[1];
  if (isDemoState(state)) return `Status: ${STATE_LABEL[state]}`;
  if (state && Object.hasOwn(STAFF_STATE, state)) return `Status: ${STAFF_STATE[state]}`; // vendor_staff_state_set (0032)
  if (Object.hasOwn(REASON_LABEL, code)) return REASON_LABEL[code];
  if (code.startsWith("invalid_")) return REASON_LABEL.invalid_input; // invalid_<field>
  if (code.startsWith("not_in_grant_")) return REASON_LABEL.not_in_grant;
  return "Rincian lain, kodenya ada di CSV";
}
