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
  duplicate_external_id_in_batch: "Kode ini sudah dipakai di baris lain. Paket dengan beberapa layanan memakai kode yang sama, satu baris per layanan.",
  duplicate_nik_in_batch: "NIK ini sudah dipakai pasien lain di berkas yang sama.",
  invalid_name: "Nama pasien harus 2 sampai 150 huruf.",
  invalid_birth_date: "Tanggal lahir belum benar. Contoh: 1990-05-17 atau 17/05/1990.",
  invalid_sex: "Jenis kelamin harus perempuan atau laki-laki.",
  invalid_nik: "NIK harus 16 angka.",
  invalid_phone: "Nomor HP belum benar. Contoh: 081234567890.",
  invalid_amount: "Jumlah harus rupiah bulat, lebih dari 0. Titik hanya pemisah ribuan (250.000).",
  amount_out_of_range: "Jumlah rupiahnya di luar batas yang diizinkan.",
  invalid_branch_code: "Kode cabang tidak dikenal. Kode cabang klinik ini tertulis di atas pilihan berkas.",
  unknown_patient_ref: "Kode pasien ini tidak ada di berkas Pasien dan belum pernah diimpor.",
  unknown_catalog_code: "Kode layanan tidak ada di Katalog atau sudah nonaktif.",
  invalid_session_counts: "Jumlah sesi terpakai tidak cocok dengan total sesinya.",
  overcollected_package: "Nilai paket yang terpakai melebihi yang sudah dibayar.",
  invalid_expiry_date: "Tanggal kedaluwarsa paket belum benar.",
  file_too_large: "Berkas terlalu besar (maksimal 2 MB).",
  bad_encoding: "Huruf di berkas rusak. Simpan ulang sebagai \"CSV UTF-8\", lalu pilih lagi.",
  duplicate_column: "Ada judul kolom yang sama. Pakai satu kolom untuk setiap judul.",
  unclosed_quote: "Tanda petik belum ditutup. Periksa baris ini lalu simpan ulang berkas.",
  extra_column: "Isian melebihi jumlah kolom. Periksa tanda pemisah atau simpan ulang sebagai CSV.",
  unknown_column: "Ada kolom yang belum dikenal. Pilih isinya di bawah nama berkas, atau pilih Abaikan kolom ini.",
  missing_column: "Judul kolom tidak lengkap. Unduh templat dan pakai judul kolomnya.",
  file_empty: "Berkas tidak berisi baris data.",
  too_many_rows: "Lebih dari 2.000 baris. Bagi menjadi beberapa kali impor.",
  invalid_due_date: "Tanggal jatuh tempo piutang belum benar.",
  invalid_last_visit: "Kunjungan terakhir belum benar, atau sesudah tanggal peralihan.",
  invalid_visit_count: "Jumlah kunjungan harus angka 0 sampai 9.999.",
  allergy_too_long: "Alergi paling panjang 500 huruf.",
  note_too_long: "Catatan paling panjang 500 huruf.",
  package_rows_differ: "Baris dengan kode paket yang sama harus memakai pasien, cabang, dan masa berlaku yang sama.",
  package_money_mixed: "Isi rupiah paket ini sekali di baris pertama, atau di setiap barisnya.",
  invalid_treatment_date: "Tanggal tindakan belum benar, atau sesudah tanggal peralihan.",
  invalid_treatment: "Nama tindakan harus 2 sampai 160 huruf.",
  invalid_performer: "Nama pelaksana paling panjang 120 huruf.",
  invalid_appointment_date: "Tanggal janji belum benar, atau sebelum tanggal peralihan.",
  invalid_appointment_time: "Jam janji harus tepat di menit 00, 15, 30, atau 45. Contoh: 10.30.",
  duplicate_appointment: "Janji ini sudah ada di baris lain.",
  unknown_deposit_ref: "Kode DP ini tidak ada di berkas DP Booking untuk pasien dan cabang yang sama.",
  deposit_used_twice: "Kode DP ini sudah dipakai janji lain di berkas yang sama.",
  // what the book answers about a row of Janji (import_book)
  day_passed: "Tanggalnya sudah lewat. Janji yang sudah terjadi masuk ke Riwayat Perawatan.",
  service_no_time: "Layanan ini belum aktif atau belum punya lama tindakan di Katalog.",
  service_not_here: "Layanan ini belum tersedia di cabang tersebut.",
  branch_closed: "Cabang tutup pada jam itu.",
  patient_overlap: "Pasien ini sudah punya janji lain pada jam yang sama.",
  performer_unknown: "Nama pelaksana tidak ada di Data Staf. Tulis sama persis, atau kosongkan.",
  performer_twice: "Ada dua staf aktif dengan nama ini. Kosongkan pelaksananya, lalu pilih orangnya di Jadwal.",
  nobody_free: "Tidak ada pelaksana, ruang, atau alat yang luang pada jam itu.",
  no_room: "Ruang atau alat untuk layanan ini penuh pada jam itu.",
};

// A clash of the sheet Janji names the person and, for a leave, its days.
const CLASH: Record<string, (d: { name?: string; from?: string; to?: string }) => string> = {
  performer_not_allowed: (d) => `${d.name} belum berwenang untuk layanan ini di cabang tersebut.`,
  performer_leave: (d) => `${d.name} cuti ${dateId(d.from)}${d.to !== d.from ? ` sampai ${dateId(d.to)}` : ""}.`,
  performer_busy: (d) => `${d.name} sudah punya janji lain pada jam itu.`,
  performer_no_shift: (d) => `${d.name} tidak punya shift pada jam itu.`,
};
const dateId = (iso = "") => new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(`${iso.slice(0, 10)}T00:00:00Z`));
export const issueText = (i: { code: string; detail?: { name?: string; from?: string; to?: string } | null }) =>
  i.detail && i.code in CLASH ? CLASH[i.code](i.detail) : ISSUE_LABEL[i.code] ?? i.code;

export const ENTITY_LABEL: Record<string, string> = {
  patients: "Pasien",
  packages: "Paket",
  balances: "Saldo pasien",
  receivables: "Piutang",
  booking_dps: "DP booking",
  treatments: "Riwayat perawatan",
  appointments: "Janji",
};

export const ROLLBACK_REASON_LABEL: Record<string, string> = {
  cutover_correction: "Koreksi angka peralihan",
  duplicate_batch: "Batch duplikat",
  mapping_error: "Kesalahan pemetaan cabang/layanan",
  owner_cancelled: "Dibatalkan oleh Owner",
};
