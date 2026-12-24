// The way back from a report to the list it was opened from.
export const BACK = { label: "Laporan", href: "/laporan" };

// One line per report on the Laporan list, by nav page id: what the report shows (its KPIs in the dictionary, reports/dictionary.ts REPORTS).
export const REPORT_NOTE: Record<string, string> = {
  "laporan-penjualan": "Uang masuk, layanan selesai dan penjualan",
  "laporan-perawatan": "Kontribusi perawatan setelah biaya bahan, produk dan komisi",
  "laporan-pasien": "Pasien baru, kunjungan kedua dan pasien teratas",
  "laporan-staf": "Jam terpakai, komisi, target BC dan aktivitas dokter",
  "laporan-operasional": "Janji tidak datang, rata-rata transaksi, penjualan per shift dan waktu tunggu apotek",
  "laporan-stok": "Stok di bawah minimum, hampir kedaluwarsa dan selisih hitung",
  "laporan-marketing": "Konversi dan respons lead, kode promo dan kepuasan",
  "laporan-audit": "Diskon manual, tagihan dibatalkan, refund, hapus buku dan selisih",
  "laporan-gratis": "Yang diberikan tanpa bayaran, alasan dan dokternya",
  atribusi: "Dari mana lead dan pasien datang",
  "laporan-terjadwal": "Jadwal dan penerima ringkasan harian",
  "kamus-kpi": "Arti dan cara hitung setiap angka",
};
