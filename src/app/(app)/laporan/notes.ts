// The way back from a report to the list it was opened from.
export const BACK = { label: "Laporan", href: "/laporan" };

// One line per report on the Laporan list, by nav page id: what the report shows (its KPIs in the dictionary, reports/dictionary.ts REPORTS).
export const REPORT_NOTE: Record<string, string> = {
  "laporan-penjualan": "Uang masuk, layanan selesai dan penjualan",
  "laba-cabang": "Pendapatan, biaya dan sisa setiap cabang, satu bulan atau 12 bulan",
  "laporan-perawatan": "Sisa nilai perawatan setelah biaya bahan, produk dan komisi",
  "laporan-pasien": "Pasien baru, kunjungan kedua dan pasien teratas",
  "pasien-hilang": "Nama pasien yang tidak datang lagi, dan siapa yang membuat pasien kembali",
  "laporan-paket": "Paket terjual, dipakai, lama tidak dipakai, dan yang masih terutang",
  "laporan-staf": "Jam kerja terisi, target BC, dan aktivitas dokter",
  "laporan-operasional": "Janji tidak datang, penjualan per shift, waktu tunggu dan pemakaian ruang",
  "laporan-stok": "Stok di bawah minimum, hampir kedaluwarsa dan selisih hitung",
  "laporan-pemakaian": "Bahan yang dipakai tindakan dibandingkan dengan resepnya",
  "laporan-marketing": "Konversi dan respons lead, kode promo dan kepuasan",
  "laporan-audit": "Diskon manual, tagihan dibatalkan, refund, hapus buku, selisih kas dan stok",
  "laporan-gratis": "Yang diberikan tanpa bayaran, alasan dan dokternya",
  atribusi: "Dari mana lead dan pasien datang",
  "laporan-terjadwal": "Jadwal dan penerima ringkasan harian",
  "kamus-kpi": "Arti dan cara hitung setiap angka",
};
