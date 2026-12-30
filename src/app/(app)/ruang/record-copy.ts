// Why a note, a room or a control visit was not saved (reason codes of 0238), in words. Shared by the room's actions.
export const STEP_UP = "Kode autentikator salah atau belum diisi. Bila akun Anda belum punya autentikator, pasang dulu di Profil & Keamanan. Catatan tetap ada di isian ini.";
export const NOTE_REASONS: Record<string, string> = {
  details: "Periksa isian tindakan, lalu simpan lagi.", product_text: "Tulis nama produk dan nomor batch dari kemasannya.",
  product_missing: "Produk belum dicatat, jadi catatan belum bisa ditandatangani. Minta bahannya lewat Bahan Tambahan sebelum tindakan selesai, atau pilih alasannya di \"Produk belum dicatat\".",
  observation: "Isi paling sedikit satu angka atau keluhan, dan periksa tekanan darahnya.", observation_signed: "Catatan tindakan sudah ditandatangani. Tulis pantauan berikutnya di Adendum.",
  observation_late: "Pantauan dicatat paling lama 24 jam setelah tindakan selesai.", observation_corrected: "Baris ini sudah dikoreksi. Muat ulang halaman.",
  infusion_started: "Infus sudah dicatat mulai. Muat ulang halaman.", infusion_not_started: "Catat Mulai Infus dulu.", infusion_ended: "Infus sudah dicatat selesai. Muat ulang halaman.",
  body: "Tulis catatan tindakan, 3 sampai 4000 huruf.", reason: "Tulis alasannya, 3 sampai 500 huruf.",
  step_up_required: STEP_UP, second_factor_required: "Pasang autentikator di Profil & Keamanan sebelum menandatangani.",
  performer_only: "Hanya pelaksana tindakan yang dapat menandatangani catatan ini.", not_your_treatment: "Catatan ditulis oleh pelaksana, asisten, atau yang menyelesaikan tindakan.",
  note_signed: "Catatan ini sudah ditandatangani. Muat ulang halaman, lalu pakai Koreksi atau Adendum.", not_signed: "Catatan pertama belum ditandatangani. Muat ulang halaman.",
  not_finished: "Selesaikan tindakan lebih dulu.", stale_version: "Catatan sudah berubah di layar lain. Muat ulang halaman.",
  note_changed: "Catatan ini baru saja diubah orang lain. Salin tulisan Anda, muat ulang halaman, lalu gabungkan.", no_change: "Isi koreksi sama dengan catatan sekarang.",
  correction_window_closed: "Batas koreksi sudah lewat. Muat ulang halaman, lalu tulis Adendum.",
  visit_closed: "Kunjungan sudah ditutup.", still_running: "Tindakan masih berjalan, jadi harus ada petugasnya. Pilih petugasnya, lalu simpan lagi.", taken: "Pasien ini baru saja diambil petugas lain. Muat ulang halaman untuk melihat siapa petugasnya, lalu ulangi bila masih perlu.", "room not found": "Ruang itu tidak aktif di cabang ini. Pilih ruang lain.", "staff not found": "Petugas itu tidak bertugas di cabang ini. Pilih petugas lain.",
  points: "Tambahkan paling sedikit satu titik.", point: "Periksa keterangan, dosis, dan satuan setiap titik.", product: "Produk pada salah satu titik tidak ada di rencana atau bahan tindakan ini. Pilih lagi.",
  points_same: "Titik dan dosisnya sama dengan yang sudah tersimpan.", points_changed: "Titik dan dosis berubah sejak halaman ini dibuka. Muat ulang halaman, lalu periksa lagi.",
  points_signed: "Catatan tindakan sudah ditandatangani. Muat ulang halaman, lalu pakai Koreksi Titik.", points_closed: "Batas koreksi sudah lewat. Tulis perubahannya di Adendum catatan tindakan.",
  wanted_on: "Pilih tanggal mulai besok, paling lama satu tahun.", control_open: "Permintaan kontrol untuk tindakan ini sudah dikirim.", control_closed: "Permintaan ini sudah selesai. Muat ulang halaman.",
};
