// Indonesian UI labels for UX-1 / UX-41 Impor Data Awal (NFR-8, TEST-LOC-1; T-128).
export const BATCH_STATE_LABEL: Record<string, string> = {
  staged: "Tersimpan sementara",
  validated: "Menunggu persetujuan Owner",
  approved: "Disetujui Owner",
  applying: "Sedang diterapkan",
  applied: "Diterapkan",
  apply_failed: "Gagal diterapkan",
  rolled_back: "Dibatalkan",
  rejected: "Ditolak",
};

export const ISSUE_LABEL: Record<string, string> = {
  batch_empty: "Berkas tidak berisi baris data.",
  batch_too_large: "Jumlah baris melebihi batas maksimal 2.000 baris per batch.",
  invalid_cutover_date: "Isi tanggal peralihan yang benar.",
  missing_external_id: "Kolom kode wajib diisi: huruf, angka, titik atau tanda hubung.",
  duplicate_external_id_in_batch: "Kode ini sudah dipakai di baris lain.",
  duplicate_nik_in_batch: "NIK ini sudah dipakai pasien lain di berkas yang sama.",
  invalid_name: "Nama pasien harus 2 sampai 150 huruf.",
  invalid_birth_date: "Tanggal lahir tidak valid. Contoh: 1990-05-17 atau 17/05/1990.",
  invalid_sex: "Jenis kelamin harus perempuan atau laki-laki.",
  invalid_nik: "Format NIK harus 16 digit angka.",
  invalid_phone: "Nomor HP tidak valid. Contoh: 081234567890.",
  invalid_amount: "Jumlah harus rupiah bulat, lebih dari 0. Titik hanya pemisah ribuan (250.000).",
  amount_out_of_range: "Nominal rupiah berada di luar batas yang diizinkan.",
  invalid_branch_code: "Kode cabang tidak dikenal. Kode cabang klinik ini tertulis di atas pilihan berkas.",
  unknown_patient_ref: "Kode pasien ini tidak ada di berkas Pasien.",
  unknown_catalog_code: "Kode layanan tidak ditemukan pada katalog aktif.",
  invalid_session_counts: "Jumlah sesi terpakai dan total sesi tidak konsisten.",
  overcollected_package: "Nilai terpakai paket melebihi nilai terbayar.",
  invalid_expiry_date: "Tanggal kedaluwarsa paket tidak valid.",
  file_too_large: "Berkas terlalu besar (maksimal 2 MB).",
  bad_encoding: "Huruf di berkas rusak. Simpan ulang sebagai \"CSV UTF-8\", lalu pilih lagi.",
  missing_column: "Judul kolom tidak lengkap. Unduh templat dan pakai judul kolomnya.",
  file_empty: "Berkas tidak berisi baris data.",
  too_many_rows: "Lebih dari 2.000 baris. Bagi menjadi beberapa kali impor.",
  invalid_due_date: "Tanggal jatuh tempo piutang tidak valid.",
};

export const ENTITY_LABEL: Record<string, string> = {
  patients: "Pasien",
  packages: "Paket",
  balances: "Saldo pasien",
  receivables: "Piutang",
  booking_dps: "DP booking",
};

export const ROLLBACK_REASON_LABEL: Record<string, string> = {
  cutover_correction: "Koreksi angka peralihan",
  duplicate_batch: "Batch duplikat",
  mapping_error: "Kesalahan pemetaan cabang/layanan",
  owner_cancelled: "Dibatalkan oleh Owner",
};
