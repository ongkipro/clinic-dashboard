// Log Audit labels (UX-31, PR-51): Indonesian words for the codes an audit row carries. A plain module. Codes not
// listed fall back to the action label (titles) or the code itself (objects), so a new writer never breaks the page.
export const ACTION_LABEL: Record<string, string> = {
  clinical_read: "Membuka rekam medis",
  media_view: "Melihat foto klinis",
  media_download: "Mengunduh foto klinis",
  export: "Ekspor data",
  access_denied: "Akses ditolak",
  break_glass: "Akses darurat (break-glass)",
  sign: "Menandatangani",
  approval: "Persetujuan",
  money_correction: "Koreksi uang",
  // Writers outside Pengaturan (reservasi, keluhan, stok …) log their changes under this action too.
  settings_change: "Perubahan data atau pengaturan",
  operator_session: "Sesi dukungan vendor",
  context_selected: "Memilih peran dan cabang",
};

// object_kind → what the row is about.
export const OBJECT_LABEL: Record<string, string> = {
  account: "Akun", account_recovery: "Pemulihan akses", addition_release: "Izin tindakan tambahan", appointment: "Reservasi", approval: "Persetujuan", gateway_settlement: "Setoran QRIS/EDC", automation_scenario_draft: "Draf otomasi",
  booking_deposit: "DP reservasi", branch_price: "Harga cabang", breach: "Kebocoran data", breach_notice: "Pemberitahuan kebocoran",
  care_plan: "Rencana perawatan", campaign: "Kampanye", campaign_segment: "Segmen kampanye", cash_shift: "Kas shift", catalog_item: "Item katalog",
  catalog_version: "Versi katalog", clinical_incident: "Insiden klinis", clinical_media: "Foto klinis", clinical_request: "Permintaan klinis",
  commission_attribution: "Atribusi komisi", commission_rule: "Aturan komisi", complaint_task: "Tugas keluhan", consent: "Persetujuan pasien",
  consent_text: "Teks persetujuan", consultation_control: "Kontrol konsultasi", consultation_fee: "Biaya konsultasi", conversation: "Percakapan",
  coretax: "Ekspor Coretax", data_subject_request: "Permintaan data pasien", depot: "Depot", depot_transfer: "Transfer depot",
  device_schedule: "Jadwal alat", dispensing: "Penyerahan obat", doctor_listing_consent: "Izin profil dokter di situs",
  document_template: "Templat dokumen", evidence_file: "Berkas bukti kepatuhan", evidence_item: "Bukti kepatuhan", examination: "Pemeriksaan",
  expense: "Biaya", expense_category: "Kategori biaya", followup: "Tindak lanjut", goods_receipt: "Penerimaan barang",
  guiding_bc_assignment: "BC pendamping", import_batch: "Impor data", instalment_schedule: "Jadwal cicilan", intake: "Intake",
  invoice: "Tagihan", journal: "Jurnal", journal_entry: "Entri jurnal", lead: "Lead", ledger_period: "Periode buku", logbook_entry: "Logbook",
  material_request: "Permintaan bahan", material_return: "Retur bahan", material_waste: "Bahan terbuang", medical_letter: "Surat medis",
  membership_revocation: "Pencabutan akses staf", onboarding_draft: "Draf onboarding", onboarding_grant: "Akses onboarding",
  opened_vial: "Vial terbuka", outbound_message: "Pesan keluar", package: "Paket", package_session: "Sesi paket",
  package_substitution: "Penggantian isi paket", patient: "Pasien", patient_segment: "Segmen pasien", payment_charge: "Tagihan pembayaran",
  payment_port: "Gerbang pembayaran", payout_batch: "Batch komisi", pharmacy_recipe_item: "Resep bahan apotek",
  pharmacy_special_item: "Item khusus apotek", prescription: "Resep", procedure_consent: "Persetujuan tindakan", processor: "Pemroses data",
  promo_code: "Kode promo", public_site: "Situs klinik", public_web_field: "Isi situs klinik", purchase_order: "PO", receipt: "Kuitansi",
  receivable: "Piutang", record_copy_request: "Salinan rekam medis", refund: "Refund", role_request: "Pengajuan peran",
  satusehat_code_map: "Pemetaan kode SATUSEHAT", satusehat_credential: "Kredensial SATUSEHAT", satusehat_error: "Galat SATUSEHAT",
  satusehat_practitioner_link: "Nomor IHS tenaga kesehatan", satusehat_practitioner_lookup: "Pencarian IHS tenaga kesehatan",
  selection: "Pilihan perawatan", setting_version: "Pengaturan", staff_branch: "Cabang staf", staff_commission_receivable: "Piutang komisi staf",
  staff_duty: "Tugas staf", staff_invitation: "Undangan staf", staff_role: "Peran staf", staff_target: "Target staf", stock_batch: "Batch stok",
  stock_count: "Hitung stok", stock_item: "Item stok", subledger: "Buku pembantu", supplier: "Pemasok", supplier_credit_note: "Nota kredit pemasok",
  supplier_invoice: "Tagihan pemasok", supplier_payment: "Pembayaran pemasok", supplier_receipt: "Penerimaan dari pemasok",
  supplier_return: "Retur pemasok", support_session: "Sesi dukungan vendor", survey: "Survei", tax_profile: "Profil pajak",
  tenant_export: "Ekspor data klinik", treatment_execution: "Pelaksanaan tindakan", vat_input_credit: "Kredit pajak masukan",
  vat_payment: "Setoran PPN", vendor_payment_attempt: "Pembayaran ke vendor", vendor_request: "Permintaan vendor", visit: "Kunjungan",
  wa_number: "Nomor WhatsApp", wa_template: "Templat WhatsApp", waba_account: "Akun WhatsApp Business", waitlist_entry: "Daftar tunggu",
};
export const objectLabel = (kind: string) => OBJECT_LABEL[kind] ?? kind.replaceAll("_", " ");

// The object's own page, where its id is the route parameter (UX-31 "→ object"). The page decides access.
export const OBJECT_HREF: Record<string, string> = {
  approval: "/persetujuan/", clinical_incident: "/keluhan/insiden/", clinical_request: "/permintaan/", complaint_task: "/keluhan/",
  data_subject_request: "/privasi/permintaan/", invoice: "/kasir/", medical_letter: "/templat/surat/", patient: "/pasien/", refund: "/piutang/refund/",
};

// reason_code → the row title (the action alone says "Perubahan data atau pengaturan" for a booking).
const REASON_LABEL: Record<string, string> = {
  // Clinical reads
  exam_viewed: "Membuka lembar pemeriksaan", record_viewed: "Membuka rekam medis tertanda", intake_viewed: "Membuka intake",
  consent_viewed: "Membuka persetujuan tindakan", consent_text_viewed: "Membuka teks persetujuan", clinical_request_viewed: "Membuka permintaan klinis",
  dispensing_viewed: "Membuka penyerahan obat", letter_viewed: "Membuka surat medis", prescription_viewed: "Membuka resep",
  incident_read: "Membuka insiden klinis", media_listed: "Membuka daftar foto klinis", media_token_issued: "Membuka foto klinis",
  media_compared: "Membandingkan foto klinis", treatment_viewed: "Membuka ceklis tindakan", treatment_start_checked: "Memeriksa kesiapan tindakan",
  recall_traced: "Melacak penarikan batch", satusehat_error_body: "Membuka galat SATUSEHAT", consent_signature_viewed: "Melihat tanda tangan persetujuan",
  // Signing and clinical documents
  record_signed: "Menandatangani rekam medis", record_correction_requested: "Mengajukan koreksi rekam medis", record_corrected: "Koreksi rekam medis diterapkan", record_addendum_added: "Menambahkan adendum rekam medis",
  record_correction_rejected: "Koreksi rekam medis ditolak", record_correction_cancelled: "Koreksi rekam medis dibatalkan",
  letter_created: "Membuat surat medis", letter_saved: "Menyimpan draf surat medis", letter_signed: "Menandatangani surat medis",
  letter_correction_requested: "Mengajukan koreksi surat medis", letter_corrected: "Koreksi surat medis diterapkan",
  letter_correction_rejected: "Koreksi surat medis ditolak", letter_correction_cancelled: "Koreksi surat medis dibatalkan",
  prescription_drafted: "Membuat draf resep", prescription_signed: "Menandatangani resep", consent_recorded: "Mencatat persetujuan tindakan",
  consent_withdrawn: "Persetujuan ditarik", dispensing_handed: "Menyerahkan obat", treatment_started: "Memulai tindakan",
  treatment_completed: "Menyelesaikan tindakan", treatment_medical_stop: "Menghentikan tindakan (alasan medis)",
  treatment_clinic_stop: "Menghentikan tindakan (kendala klinik)", treatment_patient_stop: "Menghentikan tindakan (pilihan pasien)",
  contraindication_reviewed: "Meninjau kontraindikasi", record_copy_produced: "Membuat salinan rekam medis",
  record_copy_handoff_confirmed: "Menyerahkan salinan rekam medis",
  record_copy_rendered: "Mencetak salinan rekam medis",
  // Approvals
  approval_requested: "Mengajukan persetujuan", approval_approved: "Menyetujui pengajuan", approval_rejected: "Menolak pengajuan",
  approval_cancelled: "Membatalkan pengajuan", approval_owner_self: "Diputuskan langsung oleh Owner",
  clinical_request_approved: "Menyetujui permintaan klinis", clinical_request_declined: "Menolak permintaan klinis",
  evidence_approved: "Menyetujui bukti kepatuhan", evidence_rejected: "Menolak bukti kepatuhan", evidence_revoked: "Mencabut persetujuan bukti kepatuhan",
  role_grant_requested: "Mengajukan pemberian peran", role_grant_approved: "Menyetujui pemberian peran", role_grant_rejected: "Menolak pemberian peran",
  substitution_requested: "Mengajukan penggantian isi paket", substitution_approved: "Menyetujui penggantian isi paket",
  substitution_declined: "Menolak penggantian isi paket", support_scope_approved: "Menyetujui cakupan sesi vendor",
  support_scope_rejected: "Menolak cakupan sesi vendor", addition_released: "Mengizinkan tindakan tambahan sebelum bayar",
  ended_by_owner: "Sesi vendor diakhiri Owner",
  // Money
  payment_received: "Menerima pembayaran", refund_cash_requested: "Mengajukan refund tunai", refund_cash_paid: "Membayar refund tunai",
  refund_to_balance: "Refund ke saldo", refund_absorbed_by_fee: "Refund habis untuk biaya", receivable_created: "Mencatat piutang",
  receivable_collected: "Menerima pelunasan piutang", receivable_written_off: "Menghapus buku piutang", cash_shift_opened: "Membuka kas shift",
  cash_shift_counted: "Menghitung kas shift", booking_deposit_received: "Menerima DP reservasi", booking_deposit_applied: "Memakai DP reservasi",
  booking_deposit_refunded: "Mengembalikan DP reservasi", balance_topped_up: "Mengisi saldo", consultation_fee_charged: "Membebankan biaya konsultasi",
  consultation_fee_waived: "Membebaskan biaya konsultasi", consultation_fee_recharged: "Membebankan ulang biaya konsultasi",
  expense_recorded: "Mencatat biaya", expense_reversed: "Membatalkan biaya", commission_batch_paid: "Membayar batch komisi",
  manual_journal_posted: "Memposting jurnal manual", payment_charge_created: "Membuat tagihan pembayaran",
  payment_charge_cancelled: "Membatalkan tagihan pembayaran", payment_refunded: "Mengembalikan pembayaran", package_cancelled: "Membatalkan paket",
  interrupted_to_balance: "Tindakan terhenti, nilainya ke saldo",
  clinic_cause: "Membatalkan janji karena kendala klinik",
  // Exports
  journal_exported: "Mengekspor jurnal", evidence_downloaded: "Mengunduh bukti kepatuhan", breach_notice_downloaded: "Mengunduh bukti pemberitahuan kebocoran",
  export_requested: "Meminta ekspor data klinik", export_released: "Ekspor data klinik dirilis", expense_receipt_read: "Membuka bukti biaya",
  commission_export: "Mengekspor komisi",
  // Refusals
  role_forbidden: "Akses ditolak: peran tidak berwenang", patient_not_found: "Akses ditolak: pasien tidak ditemukan",
  // Data and settings changes
  gateway_settlement_recorded: "Mencatat setoran QRIS/EDC", special_item_added: "Menandai obat khusus", special_item_retired: "Mencabut tanda obat khusus",
  password_changed: "Mengubah kata sandi", setting_changed: "Mengubah pengaturan", setting_drafted: "Menyusun draf pengaturan", setting_draft_applied: "Draf pengaturan diterapkan",
  setting_draft_rejected: "Draf pengaturan ditolak", setting_draft_cancelled: "Draf pengaturan dibatalkan", setting_restored: "Memulihkan pengaturan",
  appointment_booked: "Reservasi dibuat", appointment_held: "Slot reservasi ditahan", appointment_confirmed: "Reservasi dikonfirmasi",
  patient_registered: "Pasien didaftarkan", patient_updated: "Data pasien diubah", patient_identity_corrected: "NIK pasien dikoreksi", patient_merged: "Data pasien digabung", patient_unmerged: "Gabungan data pasien dipisah",
  intake_opened: "Intake dibuka", intake_saved: "Intake disimpan", intake_sent: "Intake dikirim ke dokter", invoice_issued: "Tagihan diterbitkan",
  complaint_flagged: "Keluhan ditandai", clinical_request_created: "Permintaan klinis diajukan", clinical_request_cancelled: "Permintaan klinis dibatalkan",
  consent_granted: "Persetujuan pasien dicatat", consent_text_published: "Teks persetujuan diterbitkan", incident_reported: "Insiden klinis dilaporkan",
  role_assigned: "Peran diberikan", first_owner_joined: "Owner pertama bergabung", invitation_created: "Undangan staf dibuat",
  invitation_accepted: "Undangan staf diterima", invitation_cancelled: "Undangan staf dibatalkan", duty_assigned: "Tugas staf diberikan",
  duty_removed: "Tugas staf dicabut", branch_assigned: "Cabang staf ditetapkan", session_revoked: "Sesi masuk staf dicabut",
  membership_ended: "Akses staf diakhiri",
  account_recovery_issued: "Tautan pemulihan akses dibuat", account_recovery_used: "Akses dipulihkan",
  account_recovery_cancelled: "Tautan pemulihan akses dibatalkan", account_recovery_expired: "Tautan pemulihan akses kedaluwarsa",
  stock_received: "Stok diterima", stock_count_started: "Hitung stok dimulai",
  stock_count_submitted: "Hitung stok diajukan", stock_count_applied: "Hitung stok diterapkan", stock_vial_opened: "Vial dibuka",
  material_requested: "Bahan diminta", material_issued: "Bahan dikeluarkan", material_consumed: "Bahan dipakai",
  dispensing_prepared: "Obat disiapkan", dispensing_cancelled: "Penyerahan obat dibatalkan", period_locked: "Periode buku dikunci",
  tax_profile_changed: "Profil pajak diubah", catalog_version_published: "Versi katalog diterbitkan", evidence_uploaded: "Bukti kepatuhan diunggah",
  breach_recorded: "Kebocoran data dicatat", dsr_logged: "Permintaan data pasien dicatat", dsr_closed: "Permintaan data pasien ditutup",
  selection_confirmed: "Pilihan perawatan dikonfirmasi", session_reserved: "Sesi paket dipesan", session_released: "Sesi paket dilepas",
  template_saved: "Templat dokumen disimpan", processor_added: "Pemroses data ditambahkan", survey_recorded: "Survei dicatat",
  waitlist_added: "Masuk daftar tunggu", import_batch_applied: "Impor data diterapkan", public_site_published: "Situs klinik diterbitkan",
  media_uploaded: "Foto klinis diunggah", media_removed: "Foto klinis dihapus", control_scheduled: "Kontrol dijadwalkan",
  satusehat_room_set: "Ruang periksa SATUSEHAT diisi", satusehat_practitioner_set: "Nomor IHS tenaga kesehatan diisi",
  satusehat_code_map_set: "Kode ICD-9-CM dipetakan", satusehat_credential_set: "Kredensial SATUSEHAT disimpan",
  wa_template_saved: "Templat WhatsApp disimpan", campaign_saved: "Kampanye disimpan", campaign_scheduled: "Kampanye dijadwalkan",
  promo_code_created: "Kode promo dibuat", branch_price_set: "Harga cabang ditetapkan", po_created: "PO dibuat", goods_received: "Barang diterima",
  supplier_created: "Pemasok ditambahkan", staff_target_set: "Target staf ditetapkan", commission_rule_prepared: "Aturan komisi disiapkan",
  segment_saved: "Segmen pasien disimpan",
};

// The row title: what happened. Break-glass always reads as such; an unlisted settings_change is a data change unless
// it is a Pengaturan (SET-*) version.
export function rowTitle(r: { action: string; reasonCode: string | null; objectKind: string }): string {
  if (r.action === "break_glass") return ACTION_LABEL.break_glass;
  const byReason = r.reasonCode ? REASON_LABEL[r.reasonCode] : undefined;
  if (byReason) return byReason;
  if (r.action === "settings_change") return r.objectKind === "setting_version" ? "Perubahan pengaturan" : "Perubahan data";
  return ACTION_LABEL[r.action] ?? r.action;
}
