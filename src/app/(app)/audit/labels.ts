// Log Audit labels (UX-31, PR-51): Indonesian words for the codes an audit row carries. A plain module. Codes not
// listed fall back to the object ("Lead diubah") or the action label, never to the code, so a new writer never breaks the page.
import type { Role } from "../../../auth/policy";
import { ROLE_LABEL } from "../../../components/shell/nav";
import { INBOX_READERS } from "../../../modules/approvals/inbox";
import { PROFILE_READERS } from "../../../modules/patients/profile";
import { READERS as INVOICE_READERS } from "../kasir/labels";
// The register: the other roles open only their own incidents, so a row of Log Audit would lead them nowhere (0227).
const INCIDENT_READERS = ["owner", "facility_head", "auditor"];
import { FLAGGERS } from "../keluhan/labels";
import { READERS as REQUEST_READERS } from "../permintaan/labels";
import { LETTER_READERS } from "../templat/labels";

export const ACTION_LABEL: Record<string, string> = {
  clinical_read: "Membuka rekam medis",
  media_view: "Melihat foto klinis",
  media_download: "Mengunduh foto klinis",
  export: "Ekspor data",
  access_denied: "Akses ditolak",
  break_glass: "Akses darurat ke rekam medis",
  sign: "Menandatangani",
  approval: "Persetujuan",
  money_correction: "Koreksi uang",
  // Writers outside Pengaturan (reservasi, keluhan, stok …) log their changes under this action too.
  settings_change: "Perubahan data atau pengaturan",
  operator_session: "Sesi dukungan KlinikMu",
  context_selected: "Memilih peran dan cabang",
};

// object_kind → what the row is about.
export const OBJECT_LABEL: Record<string, string> = {
  staff: "Keanggotaan staf", staff_credential: "Izin staf (STR/SIP)", staff_leave: "Cuti dan izin staf", resource_outage: "Petugas, ruang, atau alat berhalangan", leave_request: "Pengajuan cuti atau izin", branch_roster: "Jadwal kerja staf", staff_attendance: "Kehadiran staf", attendance_screen: "Layar kode kehadiran",
  branch: "Cabang", room: "Ruang", branch_device: "Alat cabang", queue_ticket: "Nomor antrean", control_visit_request: "Permintaan kontrol",
  treatment_note: "Catatan tindakan", stock_sample: "Sampel stok", invoice_line: "Baris tagihan", deposit_legal_approval: "Syarat DP",
  pharmacy_rule_start: "Mulai aturan apotek",
  point_pattern: "Pola titik", rx_preset: "Paket resep", record_access_check: "Pemeriksaan akses rekam medis", medical_record: "Rekam medis", account: "Akun", account_recovery: "Pemulihan akses", addition_release: "Izin tindakan tambahan", appointment: "Reservasi", approval: "Persetujuan", gateway_settlement: "Setoran QRIS/EDC", automation_scenario_draft: "Draf otomasi",
  billing_read: "Tagihan server", branch_paper: "Dokumen cabang", credential_proof: "Berkas pemeriksaan izin", booking_deposit: "DP reservasi", branch_closure: "Hari tutup cabang", branch_price: "Harga cabang", breach: "Kebocoran data", breach_notice: "Pemberitahuan kebocoran",
  bank_account: "Rekening bank klinik", cash_move: "Perpindahan kas", petty_cash_count: "Hitungan kas kecil",
  clinical_values_adopted: "Angka awal klinis", filler_rescue_answer: "Penawar filler",
  care_plan: "Rencana perawatan", campaign: "Kampanye", campaign_segment: "Segmen kampanye", cash_shift: "Kas shift", catalog_item: "Item katalog",
  catalog_version: "Versi katalog", clinical_incident: "Insiden klinis", clinical_media: "Foto klinis", clinical_request: "Permintaan klinis",
  commission_attribution: "Atribusi komisi", commission_rule: "Aturan komisi", complaint_task: "Tugas keluhan", consent: "Persetujuan pasien",
  consent_text: "Teks persetujuan", consultation_control: "Kontrol konsultasi", consultation_fee: "Biaya konsultasi", conversation: "Percakapan", message: "Pesan WhatsApp",
  coretax: "Ekspor Coretax", data_subject_request: "Permintaan data pasien", depot: "Depot", depot_transfer: "Transfer depot",
  device_schedule: "Jadwal alat", dispensing: "Penyerahan obat", doctor_listing_consent: "Izin profil dokter di situs",
  document_template: "Templat dokumen", evidence_file: "Berkas bukti kepatuhan", evidence_item: "Bukti kepatuhan", examination: "Pemeriksaan",
  expense: "Biaya", routine_cost: "Biaya rutin", expense_category: "Kategori biaya", followup: "Tindak lanjut", followup_call: "Telepon tindak lanjut", goods_receipt: "Penerimaan barang", goods_receipt_draft: "Penerimaan yang disiapkan",
  purchasing_rule_start: "Aturan pembelian obat", receiving_delegation: "Pelimpahan penerimaan barang", supplier_invoice_paper: "Berkas faktur pemasok",
  guiding_bc_assignment: "BC Pembimbing", import_batch: "Impor data", instalment_schedule: "Jadwal cicilan", intake: "Intake",
  invoice: "Tagihan", journal: "Jurnal", journal_entry: "Entri jurnal", lead: "Lead", ledger_period: "Periode buku", ledger_opening: "Saldo awal buku", ledger_activation: "Buku resmi", tax_turnover_opening: "Omzet sebelum aplikasi", invoice_tax_document: "Faktur pajak tagihan", logbook_entry: "Logbook", emergency_kit_list: "Daftar isi kit darurat", treatment_delegation: "Pelimpahan tindakan", delegation_hold: "Aturan pelimpahan", competence_letter: "Surat kompetensi dokter", practice_places: "Tempat praktik dokter", temperature_place: "Tempat penyimpanan obat",
  meta_webhook: "Pesan masuk WhatsApp", payment_webhook: "Kabar pembayaran", report: "Laporan", stock_disposal: "Pemusnahan stok",
  material_request: "Permintaan bahan", material_return: "Retur bahan", material_waste: "Bahan terbuang", medical_letter: "Surat medis",
  membership_revocation: "Pencabutan akses staf", onboarding_draft: "Draf onboarding", onboarding_grant: "Akses onboarding",
  opened_vial: "Vial terbuka", cosmetic_handover_choice: "Penyerahan kosmetik", registration_end_choice: "Izin edar berakhir", stock_out: "Barang keluar", stock_wait: "Barang yang ditunggu pasien", room_level: "Batas isi ruang", room_refill: "Permintaan isi ruang", goods_request: "Permintaan barang", stock_promo_wish: "Usulan promo stok", outbound_message: "Pesan keluar", package: "Paket", package_session: "Sesi paket",
  package_substitution: "Penggantian isi paket", patient: "Pasien", patient_segment: "Segmen pasien", payment_charge: "Tagihan pembayaran",
  payment_port: "Gerbang pembayaran", payment_provider: "Data penyedia pembayaran", payout_batch: "Batch komisi", pay_sheet: "Rekap Bayaran", staff_employment: "Status kerja staf", pharmacy_recipe_item: "Resep bahan apotek",
  pharmacy_special_item: "Item khusus apotek", prescription: "Resep", procedure_consent: "Persetujuan tindakan", procedure_explanation: "Penjelasan dokter", consent_rule: "Aturan persetujuan", processor: "Pemroses data",
  promo_code: "Kode promo", public_site: "Situs klinik", site_domain: "Domain situs", public_api_key: "Kunci akses situs", public_web_field: "Isi situs klinik", purchase_order: "PO", receipt: "Kuitansi",
  receivable: "Piutang", record_copy_request: "Salinan rekam medis", record_copy_task: "Tugas salinan rekam medis", contact_clearing: "Permintaan calon pasien", refund: "Refund", role_request: "Pengajuan peran",
  satusehat_code_map: "Pemetaan kode SATUSEHAT", satusehat_credential: "Kredensial SATUSEHAT", satusehat_error: "Galat SATUSEHAT",
  satusehat_practitioner_link: "Nomor IHS tenaga kesehatan", satusehat_practitioner_lookup: "Pencarian IHS tenaga kesehatan",
  selection: "Pilihan perawatan", setting_version: "Pengaturan", staff_branch: "Cabang staf", staff_commission_receivable: "Piutang komisi staf",
  staff_duty: "Tugas staf", staff_invitation: "Undangan staf", staff_role: "Peran staf", staff_target: "Target staf", branch_target: "Target cabang", patient_voucher: "Voucher pasien", patient_referral: "Diajak oleh", patient_source: "Sumber pasien", stock_batch: "Batch stok",
  stock_count: "Hitung stok", stock_item: "Item stok", subledger: "Buku pembantu", supplier: "Pemasok", supplier_credit_note: "Nota kredit pemasok", handover_settlement: "Penyelesaian produk tanpa tagihan",
  supplier_invoice: "Tagihan pemasok", supplier_payment: "Pembayaran pemasok", supplier_receipt: "Penerimaan dari pemasok",
  supplier_return: "Retur pemasok", support_session: "Sesi dukungan KlinikMu", survey: "Survei", tax_profile: "Profil pajak",
  tenant_export: "Ekspor data klinik", treatment_execution: "Pelaksanaan tindakan", vat_input_credit: "Kredit pajak masukan",
  vat_payment: "Setoran PPN", vendor_payment_attempt: "Pembayaran ke KlinikMu", vendor_request: "Permintaan KlinikMu", visit: "Kunjungan",
  wa_number: "Nomor WhatsApp", wa_template: "Templat WhatsApp", waba_account: "Akun WhatsApp Business", waitlist_entry: "Daftar tunggu",
};
export const objectLabel = (kind: string) => OBJECT_LABEL[kind] ?? "Data lain";

// The object's own page, where its id is the route parameter (UX-31 "→ object"), with the roles that page opens for. Those roles come from
// the page's own list; the page still decides. Nobody gets a link that can only be refused.
const OBJECT_PAGE: Record<string, { href: string; roles: Iterable<string> }> = {
  approval: { href: "/persetujuan/", roles: INBOX_READERS }, clinical_incident: { href: "/keluhan/insiden/", roles: INCIDENT_READERS },
  clinical_request: { href: "/permintaan/", roles: REQUEST_READERS }, complaint_task: { href: "/keluhan/", roles: FLAGGERS },
  data_subject_request: { href: "/privasi/permintaan/", roles: ["owner", "admin_pusat"] }, invoice: { href: "/kasir/", roles: INVOICE_READERS },
  medical_letter: { href: "/templat/surat/", roles: LETTER_READERS }, patient: { href: "/pasien/", roles: PROFILE_READERS },
  refund: { href: "/piutang/refund/", roles: INVOICE_READERS },
};
export function objectHref(kind: string, id: string | null, role: string): string | null {
  const page = Object.hasOwn(OBJECT_PAGE, kind) ? OBJECT_PAGE[kind] : undefined;
  return id && page && [...page.roles].includes(role) ? `${page.href}${id}` : null;
}

// What the vendor's own team did to this clinic (vendor_log, 0032): the acting role is "vendor:<role>" and the object is the vendor's action.
// The vendor's own service (a paid or a sent server invoice, 0119) writes the same action without a role.
const VENDOR_ROLE: Record<string, string> = {
  platform_owner: "pemilik platform", onboarding: "onboarding", support: "dukungan", vendor_finance: "keuangan", vendor_auditor: "auditor",
};
const VENDOR_ACTION: Record<string, string> = {
  waba_connect: "WhatsApp klinik dihubungkan", waba_number: "Nomor WhatsApp klinik ditambahkan", waba_check: "Status WhatsApp klinik diperiksa", waba_end: "WhatsApp klinik diputuskan",
  clinic_contact_set: "Kontak klinik di KlinikMu disimpan", clinic_note_add: "Catatan KlinikMu tentang klinik ditulis", clinic_note_withdraw: "Catatan KlinikMu tentang klinik ditarik",
  onboarding_facts_read: "Data penyiapan klinik dibaca", demo_application_join: "Klinik dihubungkan ke pengajuan demo",
  tenant_create: "Klinik didaftarkan", tenant_onboarding: "Penyiapan klinik dimulai", tenant_live: "Klinik diaktifkan", tenant_advance: "Status klinik diubah",
  owner_invite_request: "Undangan Owner diajukan", owner_invite_approve: "Undangan Owner disetujui", owner_invite_copy: "Tautan undangan Owner diambil", owner_invite_cancel: "Undangan Owner dibatalkan", owner_invite_accepted: "Undangan Owner diterima",
  checklist_set: "Daftar penyiapan klinik diperbarui", onboarding_invite: "Undangan staf klinik disiapkan", onboarding_read: "Data onboarding dibaca", onboarding_write: "Data onboarding diubah",
  support_open: "Sesi dukungan diajukan", support_extend: "Sesi dukungan diperpanjang", support_end: "Sesi dukungan diakhiri", support_bind: "Data dibaca dalam sesi dukungan",
  support_scope_decide: "Cakupan sesi dukungan diputuskan", billing_read: "Tagihan server dibaca", billing_request: "Pengajuan tagihan dibuat", billing_decide: "Pengajuan tagihan diputuskan",
  billing_cancel: "Pengajuan tagihan dibatalkan", billing_issue: "Tagihan server diterbitkan", billing_transfer_record: "Transfer tagihan server dicatat", billing_transfer_decide: "Transfer tagihan server diputuskan",
  billing_tax_invoice: "Nomor faktur pajak tagihan server dicatat", billing_slip_file: "Bukti potong PPh 23 dibuka", billing_slip_decide: "Bukti potong PPh 23 diputuskan", vendor_invoice_issue: "Tagihan server diterbitkan", billing_attempt_note: "Catatan pembayaran tagihan server ditambahkan",
  billing_review_close: "Tinjauan tagihan server ditutup", billing_review_reopen: "Tinjauan tagihan server dibuka lagi",
  vendor_invoice_settled: "Tagihan server lunas", vendor_bayar_finish: "Pembayaran tagihan server selesai", vendor_advice_amount_mismatch: "Nominal pembayaran tagihan server berbeda",
  vendor_actions_export: "Catatan aktivitas KlinikMu diekspor", actions_read: "Catatan aktivitas KlinikMu dibaca", integrations_read: "Status integrasi dibaca",
  lifecycle_request: "Perubahan status klinik diajukan", lifecycle_decide: "Perubahan status klinik diputuskan", lifecycle_cancel: "Perubahan status klinik dibatalkan",
  clinic_name_change: "Nama badan usaha klinik diubah atau diajukan", clinic_name_decide: "Perubahan nama klinik diputuskan", clinic_name_cancel: "Perubahan nama klinik dibatalkan",
  request_decide: "Pengajuan KlinikMu diputuskan", request_cancel: "Pengajuan KlinikMu dibatalkan", request_consume: "Pengajuan KlinikMu diterapkan",
};
const isVendor = (role: string | null) => role?.startsWith("vendor:") ?? false;
type Said = { action: string; actingRole?: string | null; objectKind: string };
const vendorRow = (r: Said) => isVendor(r.actingRole ?? null) || (r.action === "approval" && !r.actingRole && Object.hasOwn(VENDOR_ACTION, r.objectKind));

// "Dokter"; "Tim vendor (dukungan)". Null for a service without a role.
export function actorRole(role: string | null): string | null {
  if (!role) return null;
  if (!isVendor(role)) return ROLE_LABEL[role as Role] ?? "Peran lain";
  const r = VENDOR_ROLE[role.slice(7)];
  return r ? `Tim KlinikMu (${r})` : "Tim KlinikMu";
}
export const rowObject = (r: Said) => (vendorRow(r) ? "Layanan KlinikMu" : objectLabel(r.objectKind));

// reason_code → the row title (the action alone says "Perubahan data atau pengaturan" for a booking).
const REASON_LABEL: Record<string, string> = {
  // Supplier credits and hand-overs without a bill (0256)
  supplier_write_off_requested: "Minta hapus tagihan ke pemasok", credit_expectation_written_off: "Tagihan ke pemasok dihapus", supplier_credit_refunded: "Uang kembali dari pemasok dicatat",
  ledger_opening_saved: "Saldo awal buku disimpan", ledger_activated: "Buku resmi dimulai", tax_turnover_opening_recorded: "Omzet sebelum aplikasi dicatat",
  invoice_tax_document_recorded: "Faktur pajak tagihan dicatat", invoice_tax_document_removed: "Catatan faktur pajak dibatalkan",
  handover_settled: "Produk tanpa tagihan diselesaikan", handover_settlement_requested: "Minta persetujuan produk gratis atau hilang",
  // Clinical reads
  exam_viewed: "Membuka lembar pemeriksaan", earlier_visits_viewed: "Kunjungan sebelumnya dilihat", day_list_viewed: "Membuka daftar cadangan pasien (alergi dan obat)", followup_phone_shown: "Membuka nomor HP pasien dari Tindak Lanjut", record_viewed: "Membuka rekam medis yang sudah ditandatangani", intake_viewed: "Membuka intake",
  consent_viewed: "Membuka persetujuan tindakan", consent_text_viewed: "Membuka teks persetujuan", clinical_request_viewed: "Membuka permintaan klinis",
  dispensing_viewed: "Membuka penyerahan obat", letter_viewed: "Membuka surat medis", prescription_viewed: "Membuka resep", prescription_copied: "Membuat salinan resep",
  incident_read: "Membuka insiden klinis", incident_prefill: "Mengambil data untuk laporan insiden", incident_print: "Mencetak insiden", incident_print_outside: "Mencetak insiden untuk pihak luar", media_listed: "Membuka daftar foto klinis", media_token_issued: "Membuka foto klinis",
  message_photo_viewed: "Membuka foto dari WhatsApp",
  media_compared: "Membandingkan foto klinis", treatment_viewed: "Membuka ceklis tindakan", treatment_start_checked: "Memeriksa kesiapan tindakan",
  recall_traced: "Melacak penarikan batch", satusehat_error_body: "Membuka galat SATUSEHAT", consent_signature_viewed: "Melihat tanda tangan persetujuan", consent_document_viewed: "Membuka dokumen persetujuan",
  // Signing and clinical documents
  record_signed: "Menandatangani rekam medis", record_correction_requested: "Mengajukan koreksi rekam medis", record_corrected: "Koreksi rekam medis diterapkan", record_addendum_added: "Menambahkan adendum rekam medis",
  record_correction_rejected: "Koreksi rekam medis ditolak", record_correction_cancelled: "Koreksi rekam medis dibatalkan",
  letter_created: "Membuat surat medis", letter_saved: "Menyimpan draf surat medis", letter_signed: "Menandatangani surat medis",
  letter_correction_requested: "Mengajukan koreksi surat medis", letter_corrected: "Koreksi surat medis diterapkan",
  letter_correction_rejected: "Koreksi surat medis ditolak", letter_correction_cancelled: "Koreksi surat medis dibatalkan",
  prescription_drafted: "Membuat draf resep", prescription_signed: "Menandatangani resep", consent_recorded: "Mencatat persetujuan tindakan",
  // Apotek (0328, 0330)
  registration_end_on: "Menghentikan penjualan produk yang izin edarnya berakhir", registration_end_off: "Mengizinkan lagi penjualan produk yang izin edarnya berakhir",
  cosmetic_handover_on: "Mengaktifkan penyerahan kosmetik oleh front office", cosmetic_handover_off: "Mematikan penyerahan kosmetik oleh front office",
  stock_recall_letter: "Mencatat surat penarikan batch", stock_disposal_notice: "Mencatat laporan pemusnahan",
  consent_withdrawn: "Persetujuan ditarik", dispensing_handed: "Menyerahkan obat", treatment_started: "Memulai tindakan",
  treatment_completed: "Menyelesaikan tindakan", treatment_medical_stop: "Menghentikan tindakan (alasan medis)",
  treatment_clinic_stop: "Menghentikan tindakan (kendala klinik)", treatment_patient_stop: "Menghentikan tindakan (pilihan pasien)",
  contraindication_reviewed: "Meninjau kontraindikasi", record_copy_produced: "Membuat salinan rekam medis", record_copy_produced_all_branches: "Membuat salinan rekam medis semua cabang",
  consent_refused: "Mencatat penolakan tindakan", consent_refusal_ended: "Mengakhiri penolakan tindakan",
  record_copy_handoff_confirmed: "Menyerahkan salinan rekam medis",
  record_copy_rendered: "Mencetak salinan rekam medis",
  record_copy_task_sent: "Permintaan salinan diteruskan ke cabang", record_copy_task_moved: "Permintaan salinan dipindahkan ke cabang lain", record_copy_task_approved: "Salinan rekam medis diperiksa dan disetujui",
  contact_clearing_requested: "Permintaan hapus data calon pasien diteruskan", contact_question_sent: "Pertanyaan tentang data diteruskan",
  contact_expired: "Data calon pasien lewat masa simpan dihapus",
  contact_cleared: "Data calon pasien dihapus", contact_clearing_held: "Penghapusan data calon pasien ditunda",
  contact_clearing_declined: "Penghapusan data calon pasien ditolak", contact_question_answered: "Pertanyaan tentang data dijawab",
  breach_letter_printed: "Mencetak surat pemberitahuan kebocoran",
  // Approvals
  approval_requested: "Mengajukan persetujuan", approval_approved: "Menyetujui pengajuan", approval_rejected: "Menolak pengajuan",
  approval_cancelled: "Membatalkan pengajuan", approval_owner_self: "Diputuskan langsung oleh Owner",
  clinical_request_approved: "Menyetujui permintaan klinis", clinical_request_declined: "Menolak permintaan klinis",
  branch_paper_recorded: "Mencatat dokumen cabang", branch_paper_downloaded: "Mengunduh dokumen cabang",
  credential_recorded: "Izin staf dicatat", credential_verified: "Izin staf diverifikasi", credential_rejected: "Izin staf ditolak",
  credential_suspended: "Izin staf ditangguhkan", credential_revoked: "Izin staf dicabut",
  leave_added: "Cuti atau izin staf dicatat", leave_over_appointments: "Ketidakhadiran dicatat walau masih ada janji pasien", leave_requested: "Cuti atau izin diajukan", leave_request_withdrawn: "Pengajuan cuti dibatalkan", leave_request_approved: "Menyetujui pengajuan cuti", leave_request_declined: "Menolak pengajuan cuti", leave_cancelled: "Cuti atau izin staf dibatalkan", leave_returned: "Staf kembali bekerja sebelum cutinya selesai", roster_week_set: "Jadwal kerja staf disimpan", attendance_corrected: "Kehadiran staf dikoreksi", attendance_screen_paired: "Layar kode kehadiran dipasangkan", attendance_screen_revoked: "Layar kode kehadiran dicabut", attendance_code_refused: "Kode kehadiran salah", attendance_exported: "Rekap kehadiran diunduh",
  credential_verified_alone: "Memeriksa sendiri izin Penanggung Jawab Klinik", credential_proof_downloaded: "Mengunduh berkas pemeriksaan izin",
  credential_file_added: "Menambahkan berkas izin staf", credential_file_downloaded: "Membuka berkas izin staf", staff_phone_changed: "Nomor HP staf diubah", staff_name_changed: "Nama staf diperbaiki",
  staff_photo_set: "Foto staf disimpan", staff_photo_removed: "Foto staf dihapus", item_photo_set: "Foto produk disimpan", item_photo_removed: "Foto produk dihapus",
  sign_in_look_set: "Tampilan halaman masuk disimpan", sign_in_look_off: "Tampilan klinik di halaman masuk dimatikan", sign_in_link_renewed: "Tautan masuk klinik diganti",
  owner_grant_withdrawn: "Membatalkan permintaan menjadi Owner",
  evidence_approved: "Menyetujui bukti kepatuhan", evidence_rejected: "Menolak bukti kepatuhan", evidence_revoked: "Mencabut persetujuan bukti kepatuhan",
  role_grant_requested: "Mengajukan pemberian peran", role_grant_approved: "Menyetujui pemberian peran", role_grant_rejected: "Menolak pemberian peran",
  substitution_requested: "Mengajukan penggantian isi paket", substitution_approved: "Menyetujui penggantian isi paket",
  substitution_declined: "Menolak penggantian isi paket", support_scope_approved: "Menyetujui cakupan sesi KlinikMu",
  support_scope_rejected: "Menolak cakupan sesi KlinikMu", addition_released: "Mengizinkan tindakan tambahan sebelum bayar",
  ended_by_owner: "Sesi KlinikMu diakhiri Owner",
  // Money
  payment_received: "Menerima pembayaran", promo_taken_off: "Melepas kode promo dari tagihan", refund_cash_requested: "Mengajukan refund uang", refund_cash_paid: "Membayar refund",
  refund_requested: "Mengajukan refund ke saldo", refund_withdrawn: "Menarik refund", balance_payout_requested: "Mengajukan pencairan saldo", balance_paid_out: "Mencairkan saldo", invoice_line_taken_off: "Membatalkan item tagihan",
  refund_to_balance: "Refund ke saldo", refund_absorbed_by_fee: "Refund habis untuk biaya", receivable_created: "Mencatat piutang",
  receivable_collected: "Menerima pelunasan piutang", receivable_written_off: "Menghapus buku piutang", cash_shift_opened: "Membuka kas shift",
  cash_shift_handed_over: "Membagi uang shift kasir", cash_moved: "Mencatat perpindahan kas", cash_move_reversed: "Membatalkan perpindahan kas", cash_move_receipt_read: "Membuka slip bank",
  petty_cash_counted: "Menghitung kas kecil", bank_account_added: "Menambah rekening bank", bank_account_closed: "Menutup rekening bank", bank_balance_recorded: "Mengisi saldo bank",
  cash_shift_counted: "Menghitung kas shift", booking_deposit_received: "Menerima DP reservasi", booking_deposit_applied: "Memakai DP reservasi",
  deposit_stop_recorded: "Mencatat pasien tidak ditindak", deposit_stop_confirmed: "Memastikan pasien tidak ditindak", deposit_choice_balance: "Pasien memilih DP masuk saldo",
  deposit_choice_money: "Pasien meminta uang DP kembali", listed_price_charged: "Menagih harga lama di daftar", booking_late_money: "Mencatat uang DP yang datang terlambat", booking_deposit_waived: "Menerima janji tanpa DP", deposit_to_balance: "Memindahkan DP ke saldo pasien", deposit_forfeited_by_manager: "Menghanguskan DP dengan alasan",
  deposit_forfeit_corrected: "Mengoreksi DP hangus", deposit_correction_reversed: "Membatalkan koreksi DP hangus", no_show_corrected: "Mengoreksi tanda Tidak Datang", no_show_restored: "Mengembalikan tanda Tidak Datang",
  appointment_visited_not_served: "Menutup janji: pasien datang, layanan tidak dilakukan",
  appointment_joined_visit: "Menggabungkan janji ke kunjungan pasien hari itu",
  // Whose patient a visit is (0673), and a called number
  visit_doctor_desk: "Dokter kunjungan dipilih front office", visit_doctor_taken: "Pasien diambil dokter", visit_doctor_handed: "Pasien diserahkan ke dokter lain", visit_doctor_released: "Pasien dilepas dokter",
  queue_called: "Nomor antrean dipanggil",
  booking_deposit_refunded: "Mengembalikan DP reservasi", opening_deposit_refused: "Mencoba memasangkan DP awal, datanya tidak cocok", balance_topped_up: "Mengisi saldo", consultation_fee_charged: "Membebankan biaya konsultasi",
  consultation_fee_waived: "Membebaskan biaya konsultasi", consultation_fee_recharged: "Membebankan ulang biaya konsultasi",
  routine_cost_saved: "Biaya rutin disimpan", routine_cost_skipped: "Bulan tanpa biaya rutin", expense_recorded: "Mencatat biaya", expense_reversed: "Membatalkan biaya", commission_batch_paid: "Membayar batch komisi", pay_rate_set: "Mengatur uang duduk", pay_item_added: "Menambah bonus atau potongan", pay_item_removed: "Menghapus bonus atau potongan", pay_sheet_paid: "Membayar rekap bayaran", pay_sheet_exported: "Mengunduh rekap bayaran",
  manual_journal_posted: "Mencatat jurnal manual", manual_journal_reversed: "Membalik jurnal manual", payment_charge_created: "Membuat tagihan pembayaran",
  payment_charge_cancelled: "Membatalkan tagihan pembayaran", payment_refunded: "Mengembalikan pembayaran", package_cancelled: "Membatalkan paket",
  package_extended: "Memperpanjang paket", package_restored: "Memulihkan sesi paket", session_reversal_requested: "Meminta koreksi sesi paket",
  session_reversal_confirmed: "Membenarkan salah catat sesi", session_reversal_denied: "Menolak koreksi sesi: pasien benar", session_reversal_rejected: "Owner menolak koreksi sesi",
  session_reversed: "Mengoreksi sesi paket",
  package_chosen: "Mencatat paket yang dipilih pasien", package_choice_withdrawn: "Membatalkan pilihan paket",
  no_purchase_recorded: "Mencatat pasien tidak membeli", no_purchase_withdrawn: "Membatalkan catatan tidak membeli",
  interrupted_to_balance: "Tindakan terhenti, nilainya ke saldo",
  clinic_cause: "Membatalkan janji karena kendala klinik",
  // Exports
  journal_exported: "Mengekspor jurnal", stock_card_exported: "Mengekspor Kartu Stok", recall_recipients_exported: "Mengekspor penerima batch yang ditarik", evidence_downloaded: "Mengunduh bukti kepatuhan", breach_notice_downloaded: "Mengunduh bukti pemberitahuan kebocoran",
  export_requested: "Meminta ekspor data klinik", export_released: "Ekspor data klinik dirilis", expense_receipt_read: "Membuka bukti biaya",
  commission_export: "Mengekspor komisi", bill_print_opened: "Membuka cetak tagihan", bad_debt_list_exported: "Mengunduh daftar piutang tak tertagih", commission_tax_corrected: "Mengoreksi pajak komisi",
  staff_deduction_agreement_set: "Mencatat kesepakatan potongan utang staf",
  // Refusals
  role_forbidden: "Akses ditolak: peran tidak berwenang", patient_not_found: "Akses ditolak: pasien tidak ditemukan",
  // Data and settings changes
  gateway_settlement_recorded: "Mencatat setoran QRIS/EDC", gateway_settlement_reversed: "Membatalkan setoran QRIS/EDC", payment_cancel_asked: "Mengajukan pembatalan pembayaran", payment_cancelled: "Menyetujui pembatalan pembayaran", method_correction_asked: "Mengajukan koreksi metode pembayaran", method_corrected: "Menyetujui koreksi metode pembayaran", special_item_added: "Menandai obat khusus", special_item_retired: "Mencabut tanda obat khusus",
  password_changed: "Mengubah kata sandi", setting_changed: "Mengubah pengaturan", setting_drafted: "Menyusun draf pengaturan", setting_draft_applied: "Draf pengaturan diterapkan",
  setting_draft_rejected: "Draf pengaturan ditolak", setting_draft_cancelled: "Draf pengaturan dibatalkan", setting_restored: "Memulihkan pengaturan",
  appointment_booked: "Reservasi dibuat", appointment_held: "Slot reservasi ditahan", appointment_confirmed: "Reservasi dikonfirmasi",
  patient_registered: "Pasien didaftarkan", patient_wishes_set: "Catatan layanan pasien diubah", patient_registered_caller: "Pasien didaftarkan lewat telepon", patient_updated: "Data pasien diubah", patient_identity_corrected: "NIK pasien dikoreksi", patient_guardian_added: "Wali pasien ditambahkan", patient_guardian_corrected: "Data wali pasien diubah", patient_guardian_ended: "Wali pasien diakhiri", patient_merged: "Data pasien digabung", patient_unmerged: "Gabungan data pasien dipisah", patient_unmerge_money: "Uang dikembalikan saat data pasien dipisah",
  merge_shortage_restored: "Kekurangan saldo pasien diganti klinik", merge_shortage_refused: "Kekurangan saldo pasien tidak diganti",
  intake_opened: "Intake dibuka", intake_saved: "Intake disimpan", intake_sent: "Intake dikirim ke dokter", invoice_issued: "Tagihan diterbitkan",
  complaint_flagged: "Keluhan ditandai", clinical_request_created: "Permintaan klinis diajukan", clinical_request_cancelled: "Permintaan klinis dibatalkan", clinical_request_ended: "Permintaan klinis berakhir karena kunjungan ditutup",
  consent_granted: "Persetujuan pasien dicatat", consent_text_published: "Teks persetujuan diterbitkan", incident_reported: "Insiden klinis dilaporkan", incident_report_added: "Laporan insiden ke luar ditambahkan", incident_report_send: "Laporan insiden ke luar dikirim",
  incident_report_number: "Nomor laporan insiden dicatat", incident_report_withdraw: "Laporan insiden ke luar dibatalkan", complaint_not_incident: "Keluhan dijawab bukan insiden",
  emergency_kit_list_set: "Daftar isi kit darurat diubah", temperature_place_set: "Tempat penyimpanan obat diubah",
  delegation_recorded: "Pelimpahan tindakan dicatat", delegation_revoked: "Pelimpahan tindakan dicabut", delegation_hold_set: "Aturan pelimpahan diubah", delegated_treatments_listed: "Tindakan dengan supervisi dilihat", kit_patients_listed: "Catatan kit darurat dengan nama pasien dilihat",
  patient_plans_viewed: "Rencana pasien dilihat", plan_details_set: "Jadwal tahap dan hasil rencana disimpan", plan_choice_think: "Pasien pikir dulu dicatat", plan_choice_silent: "Item rencana tidak ditawarkan lagi", plan_choice_offer: "Item rencana boleh ditawarkan lagi",
  delegated_treatment_confirmed: "Tindakan dengan supervisi dikonfirmasi dokter", device_line_recorded: "Alat dan setelan tindakan dicatat",
  treatment_target_set: "Waktu di ruang ditetapkan", treatment_waits_doctor: "Pasien ditandai menunggu dokter", treatment_waits_nobody: "Tanda menunggu dokter dilepas", treatment_assistant_set: "Asisten ditetapkan saat tindakan berjalan",
  visit_room_taken: "Pasien diambil petugas ruang", visit_room_taken_over: "Pasien diambil alih petugas ruang", visit_room_released: "Pasien dilepas petugas ruang", visit_room_set: "Ruang dan petugas diatur",
  treatment_notes_waiting_viewed: "Catatan yang menunggu tanda tangan dilihat", test_spot_recorded: "Tes spot dicatat",
  result_pictures_viewed: "Gambar hasil pasien dilihat", result_picture_agreed: "Gambar hasil disimpan dengan izin pasien", result_list_viewed: "Daftar hasil perawatan dilihat",
  result_picture_viewed: "Gambar hasil dibuka", result_picture_taken: "Gambar hasil dicatat untuk dipasang", result_picture_downloaded: "Gambar hasil diunduh",
  result_picture_down: "Gambar hasil dicatat sudah diturunkan", result_picture_stopped: "Gambar hasil dihentikan", test_spots_viewed: "Tes spot dilihat", test_spot_read: "Hasil tes spot dicatat", test_spot_safe: "Tes spot dinilai aman",
  test_spot_other_settings: "Tes spot perlu diulang dengan setelan lain", test_spot_postponed: "Tes spot dinilai tunda", test_spot_void: "Tes spot ditandai salah catat",
  device_lines_viewed: "Alat dan setelan tindakan dilihat", last_sessions_viewed: "Sesi tindakan sebelumnya dilihat", treatment_observation_recorded: "Pantauan tindakan dicatat", treatment_reaction_doctor: "Dokter dipanggil ke ruang tindakan", treatment_reaction_call: "Telepon pasien diminta setelah reaksi berat",
  main_doctor_set: "Dokter utama pasien dipilih", main_doctor_cleared: "Dokter utama pasien dihapus", plan_doctor_changed: "Dokter rencana diganti", new_doctor_told: "Pasien dikabari dokter baru", doctor_brief_viewed: "Ringkasan untuk dokter baru dilihat",
  patient_progress_viewed: "Perkembangan pasien dilihat", plan_evaluated: "Hasil tahap rencana dinilai dokter",
  treatment_points_saved: "Titik dan dosis tindakan dicatat", treatment_points_corrected: "Titik dan dosis tindakan dikoreksi", treatment_points_viewed: "Titik dan dosis tindakan dilihat", marks_from_session: "Titik sesi lalu dipakai di pemeriksaan", marks_saved: "Titik tindakan rencana disimpan", last_prescription_viewed: "Resep terakhir pasien dilihat", prescription_from_preset: "Draf resep diisi dari paket", prescription_from_last: "Draf resep diisi dari resep lalu", rx_preset_saved: "Paket resep disimpan", rx_preset_shared: "Paket resep dibagikan", rx_preset_unshared: "Paket resep tidak dibagikan lagi", rx_preset_removed: "Paket resep dihapus", patient_routine_viewed: "Rutinitas pasien dilihat", patient_routine_saved: "Rutinitas pasien disimpan", routine_checked: "Pemakaian produk di rumah ditanyakan", point_pattern_saved: "Pola titik disimpan", point_pattern_removed: "Pola titik dihapus",
  competence_letter_recorded: "Surat kompetensi dokter dicatat", practice_places_stated: "Jumlah tempat praktik dicatat",
  role_assigned: "Peran diberikan", first_owner_joined: "Owner pertama bergabung", invitation_created: "Undangan staf dibuat",
  invitation_accepted: "Undangan staf diterima", invitation_cancelled: "Undangan staf dibatalkan", duty_assigned: "Tugas staf diberikan",
  duty_removed: "Tugas staf dicabut", branch_assigned: "Cabang staf ditetapkan", session_revoked: "Sesi masuk staf dicabut",
  membership_ended: "Akses staf diakhiri",
  // 0241: a last working day set ahead, taken back; the work the person left; another performer for a booked appointment
  membership_end_planned: "Hari kerja terakhir staf ditetapkan",
  membership_end_withdrawn: "Hari kerja terakhir staf dibatalkan",
  staff_work_released: "Pekerjaan staf yang keluar dilepas",
  appointment_staff_replaced: "Petugas janji temu diganti", appointment_place_replaced: "Ruang atau alat janji temu diganti", appointment_change_agreed: "Pasien setuju dengan perubahan janji",
  outage_started: "Petugas, ruang, atau alat dicatat tidak bisa dipakai", outage_changed: "Waktu berhalangan diubah", outage_ended: "Petugas, ruang, atau alat bisa dipakai lagi",
  account_recovery_issued: "Tautan pemulihan akses dibuat", account_recovery_used: "Akses dipulihkan", account_email_link_used: "Tautan ganti email masuk staf dipakai",
  account_recovery_cancelled: "Tautan pemulihan akses dibatalkan", account_recovery_expired: "Tautan pemulihan akses kedaluwarsa",
  platform_recovery_wanted: "Bantuan KlinikMu diminta untuk memulihkan akses", platform_recovery_used: "Akses dipulihkan lewat KlinikMu",
  goods_receipt_prepared: "Penerimaan disiapkan", goods_receipt_draft_closed: "Penerimaan yang disiapkan dikembalikan", goods_receipt_reversed: "Penerimaan barang dikoreksi",
  po_signed: "Surat pesanan ditandatangani Apoteker", supplier_licence_recorded: "Izin pemasok dicatat", purchasing_rules_started: "Aturan pembelian obat dimulai", purchasing_rules_ended: "Aturan pembelian obat dihentikan",
  receiving_delegation_recorded: "Pelimpahan penerimaan barang dicatat", receiving_delegation_revoked: "Pelimpahan penerimaan barang dicabut",
  // 0247
  stock_transfer_received_short: "Transfer diterima dengan selisih", stock_transfer_loss: "Barang transfer dinyatakan hilang atau rusak", stock_transfer_found: "Barang transfer ditemukan",
  stock_transfer_loss_asked: "Persetujuan kerugian transfer diminta", stock_transfer_loss_moved: "Beban kerugian transfer dipindahkan", stock_transfer_damage_disposed: "Barang rusak dari transfer dimusnahkan",
  stock_transfer_request_noted: "Permintaan tertulis transfer dicatat", stock_paper_downloaded: "Berkas stok diunduh",
  supplier_invoice_paper_added: "Berkas faktur ditambahkan", purchasing_paper_downloaded: "Berkas pembelian diunduh",
  device_problem_reported: "Alat bermasalah dilaporkan", device_repaired: "Alat bisa dipakai lagi", device_card_saved: "Kartu alat diubah", device_head_installed: "Kepala atau kartrid dipasang", device_head_removed: "Kepala atau kartrid dilepas", device_counter_read: "Penghitung alat dicocokkan", device_repair_noted: "Rincian perbaikan alat dicatat", device_price_set: "Harga atau cicilan alat diubah",
  stock_received: "Stok diterima", stock_count_started: "Hitung stok dimulai",
  stock_count_submitted: "Hitung stok diajukan", stock_count_applied: "Hitung stok diterapkan", stock_vial_opened: "Vial dibuka",
  stock_mark_removed: "Tanda barang dicabut", stock_count_reason: "Alasan selisih hitung stok dicatat", stock_count_found: "Barang temuan dicatat saat hitung stok",
  stock_disposal_papers: "Berkas pemusnahan dicatat", material_vial_reason: "Alasan memakai vial satu pasien dicatat",
  material_requested: "Bahan diminta", material_issued: "Bahan dikeluarkan", material_consumed: "Bahan dipakai",
  product_declined: "Produk atau obat ditandai tidak diambil", product_decline_withdrawn: "Tanda tidak diambil dicabut", product_decline_settled: "Produk atau obat dibatalkan karena tidak diambil",
  dispensing_released: "Obat diizinkan diserahkan sebelum dibayar", release_options_viewed: "Keluhan dan insiden untuk obat gratis dilihat", stock_batch_decided: "Stok lambat diputuskan", stock_making_on: "Racik persediaan dinyalakan", stock_making_off: "Racik persediaan dimatikan", stock_formula_saved: "Draf formula racikan disimpan", stock_formula_released: "Formula racikan dirilis", stock_formula_withdrawn: "Formula racikan ditarik", stock_made: "Racikan persediaan dibuat", medicine_from_making: "Resep diisi dari racikan persediaan", stock_tester_closed: "Tester diganti atau dibuang", stock_keep_open_set: "Tahan setelah dibuka diubah", stock_sampled: "Sampel dicatat", stock_taken_out: "Barang rusak atau dipakai klinik dicatat",
  dispensing_prepared: "Obat disiapkan", dispensing_cancelled: "Penyerahan obat dibatalkan", period_locked: "Periode buku dikunci",
  tax_profile_changed: "Profil pajak diubah", catalog_version_published: "Versi katalog diterbitkan", evidence_uploaded: "Bukti kepatuhan diunggah", evidence_proposal_signed: "Usulan aplikasi dibaca dan ditandatangani",
  package_sale_stopped: "Penjualan paket dihentikan", package_sale_resumed: "Paket dijual lagi",
  breach_recorded: "Kebocoran data dicatat", dsr_logged: "Permintaan data pasien dicatat", dsr_closed: "Permintaan data pasien ditutup",
  selection_confirmed: "Pilihan perawatan dikonfirmasi", choice_added: "Pilihan perawatan ditambah", choice_withdrawn: "Pilihan perawatan tidak jadi", choice_taken_again: "Pilihan perawatan diambil lagi", session_reserved: "Sesi paket dipesan", session_released: "Sesi paket dilepas",
  template_saved: "Templat dokumen disimpan", processor_added: "Pemroses data ditambahkan", survey_recorded: "Survei dicatat",
  waitlist_added: "Masuk daftar tunggu", waitlist_wishes_set: "Keinginan pasien di daftar tunggu diubah", import_batch_applied: "Impor data diterapkan", public_site_published: "Situs klinik diterbitkan", public_site_address_set: "Subdomain situs dipilih", site_domain_added: "Domain klinik ditambahkan", public_api_key_made: "Kunci akses API dibuat", public_api_key_withdrawn: "Kunci akses API dicabut",
  site_domain_check_asked: "Pemeriksaan domain diminta", site_domain_main_set: "Domain klinik dijadikan alamat utama", site_domain_main_sub: "Alamat utama kembali ke subdomain", site_domain_removed: "Domain klinik dilepas",
  media_marked: "Tanda foto klinis diubah", media_uploaded: "Foto klinis diunggah", media_removed: "Foto klinis dihapus", media_area_face: "Foto ditandai wajah", media_area_body: "Foto ditandai badan", media_area_intimate: "Foto ditandai area pribadi",
  consent_explained: "Dokter mengonfirmasi penjelasan tindakan", consent_withdrawal_recorded: "Penarikan persetujuan secara tertulis disimpan", consent_rule_set: "Aturan persetujuan diubah", control_scheduled: "Kontrol dijadwalkan", control_moved: "Tanggal kontrol diganti", service_interval_confirmed: "Jarak perawatan dikonfirmasi",
  clinical_values_adopted: "Angka awal klinis dikonfirmasi", filler_rescue_answered: "Jawaban penawar filler disimpan",
  treatment_earlier_than_advised: "Tindakan dimulai lebih awal dengan alasan", followup_call_reached: "Telepon pasien dicatat", followup_call_missed: "Telepon tidak terhubung",
  followup_call_message_sent: "Pesan netral dikirim", followup_call_call_again: "Dokter meminta telepon ulang", followup_call_stopped: "Dokter menghentikan telepon",
  satusehat_room_set: "Ruang periksa SATUSEHAT diisi", satusehat_practitioner_set: "Nomor IHS tenaga kesehatan diisi",
  satusehat_code_map_set: "Kode ICD-9-CM dipetakan", satusehat_credential_set: "Kredensial SATUSEHAT disimpan",
  inbox_match_nomor_baru: "Chat dicocokkan ke pasien, alasan: nomor baru", inbox_match_nomor_kedua: "Chat dicocokkan ke pasien, alasan: nomor kedua",
  inbox_match_nomor_keluarga: "Chat dicocokkan ke pasien, alasan: nomor keluarga atau wali", stock_refill_days_set: "Lama pakai produk diubah",
  stock_item_profile_set: "Golongan dan data kemasan produk diubah", pharmacy_rules_started: "Tanggal mulai aturan golongan produk ditetapkan", pharmacy_rules_ended: "Aturan golongan produk dihentikan",
  dispensing_days_set: "Hari pakai obat diisi", dispensing_use_external: "Cara pakai dicatat: dioles", dispensing_use_swallowed: "Cara pakai dicatat: diminum", dispensing_split: "Penyerahan dibagi", prescription_pickup_requested: "Sisa atau ulang resep diminta", prescription_pickup_doctor: "Pasien dikembalikan ke dokter sebelum resep ulang",
  prescription_pickup_cancelled: "Permintaan sisa atau ulang resep dibatalkan", prescription_copy_archive: "Salinan resep dibuat untuk arsip", prescription_copy_elsewhere: "Salinan resep dibuat untuk beli di tempat lain",
  medicine_compounded: "Obat racikan dibuat",
  wa_template_saved: "Templat WhatsApp disimpan", campaign_saved: "Kampanye disimpan", campaign_scheduled: "Kampanye dijadwalkan",
  promo_code_created: "Kode promo dibuat", branch_price_set: "Harga cabang ditetapkan", po_created: "PO dibuat", po_approval_requested: "Persetujuan PO diminta", po_approval_superseded: "Persetujuan PO gugur karena PO diubah", goods_received: "Barang diterima",
  supplier_account_proposed: "Rekening pemasok diajukan", supplier_account_approved: "Rekening pemasok disetujui", supplier_account_rejected: "Rekening pemasok ditolak", supplier_account_withdrawn: "Pengajuan rekening pemasok ditarik",
  supplier_created: "Pemasok ditambahkan", staff_target_set: "Target staf ditetapkan", branch_target_set: "Target cabang ditetapkan", lead_contact_recorded: "Kontak dengan calon pasien dicatat", patient_source_recorded: "Sumber pasien dicatat", patient_source_removed: "Sumber pasien dihapus", voucher_given: "Voucher diberikan ke pasien", voucher_withdrawn: "Voucher ditarik", referral_recorded: "Pengajak pasien dicatat", referral_removed: "Pengajak pasien dihapus", commission_rule_prepared: "Aturan komisi disiapkan",
  segment_saved: "Segmen pasien disimpan", record_access_checked: "Akses rekam medis bulanan diperiksa",
};

// The row title: what happened. Break-glass always reads as such; an unlisted settings_change names what changed ("Lead diubah").
export function rowTitle(r: { action: string; reasonCode: string | null; objectKind: string; actingRole?: string | null }): string {
  if (r.action === "break_glass") return ACTION_LABEL.break_glass;
  const byReason = r.reasonCode ? REASON_LABEL[r.reasonCode] : undefined;
  if (byReason) return byReason;
  if (vendorRow(r)) return VENDOR_ACTION[r.objectKind] ?? "Tindakan tim KlinikMu";
  if (r.action === "settings_change") return `${objectLabel(r.objectKind)} diubah`;
  return ACTION_LABEL[r.action] ?? "Kejadian lain";
}
