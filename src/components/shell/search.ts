// The page search of the shell (NAV-2): a page is found by its name and by the other words staff use for it ("treatment", "booking",
// "gaji", "opname"). Words only: a page the role does not have is never offered, because the caller passes the role's own pages.
// Plain data without imports of React, so tests/ui/menu-search.test.ts reads it. Store words may stand here (somebody types them), never on a page.

const WORDS: Record<string, string> = {
  // Quick actions
  "pasien-datang": "walk in datang langsung check in checkin kedatangan tanpa janji antrean",
  "buat-janji": "booking reservasi appointment janji temu jadwal baru",
  "jual-cepat": "jual beli produk skincare krim retail kasir pos",
  "pasien-baru": "daftar registrasi pendaftaran member customer pelanggan",
  // Ringkasan
  "ringkasan-owner": "dashboard beranda home omzet pendapatan penjualan", "ringkasan-ap": "dashboard beranda home", "ringkasan-cabang": "dashboard beranda home outlet omzet pendapatan penjualan",
  "ringkasan-cs": "dashboard beranda home", "ringkasan-klinis": "dashboard beranda home", "ringkasan-marketing": "dashboard beranda home",
  "ringkasan-apotek": "dashboard beranda home farmasi", "ringkasan-pembelian": "dashboard beranda home", "ringkasan-audit": "dashboard beranda home",
  pasienku: "dashboard beranda home member customer", 
  persetujuan: "approval approve setujui acc izin",
  // Jadwal & Pasien
  "hari-ini": "kunjungan resepsionis front office daftar kedatangan check in check out", "papan-klinik": "board kunjungan status",
  "check-in": "checkin checkout datang pulang", kalender: "jadwal booking reservasi appointment janji temu agenda papan jam kosong bulan minggu siapa kosong",
  "daftar-reservasi": "booking appointment janji temu jadwal konfirmasi", "booking-online": "reservasi website web appointment janji",
  "jadwal-dokter": "jam praktik kapan cabang hari ini shift jaga siapa masuk bertugas staf petugas",
  "daftar-tunggu": "waiting list waitlist slot", "janji-terdampak": "reschedule ubah jadwal dokter cuti libur batal sakit mendadak berhalangan ganti petugas alat rusak ruang tutup", "permintaan-pasien": "halaman pasien minta pindah jadwal batal pertanyaan pasien request portal", "permintaan-kontrol": "kontrol ulang follow up",
  antrean: "antrian nomor panggil queue",
  "hasil-perawatan": "before after sebelum sesudah foto testimoni contoh publikasi portofolio", "daftar-pasien": "customer pelanggan member data kontak cari keluarga wali anak orang tua", pendaftaran: "pasien baru registrasi daftar member customer",
  "gabung-data": "duplikat merge dobel", "impor-pasien": "import upload excel csv pindah data",
  // Perawatan
  "antrean-dokter": "antrian periksa pemeriksaan konsultasi rekam medis rme resep obat", surat: "surat sakit rujukan keterangan dokter resume",
  "salinan-rm": "rekam medis rme fotokopi resume", pendampingan: "konsultasi konsul intake foto before after bc",
  ruang: "ruang saya dashboard beranda home tugas treatment perawatan tindakan kamar bed facial laser ceklis", "stok-ruang": "bahan kamar isi ulang refill hitung kemasan dibuka", "sisa-bahan": "bhp retur ampul vial",
  pelimpahan: "delegasi wewenang perawat", "aturan-persetujuan": "consent informed", "persetujuan-tindakan": "consent informed tanda tangan formulir",
  "permintaan-klinis": "tambahan treatment ubah rencana tukar sesi",
  // Keluhan & Logbook
  keluhan: "komplain complaint efek samping alergi iritasi", "telepon-pasien": "follow up aftercare hubungi call", "cek-online": "teledermatologi konsultasi jarak jauh foto wajah pasien halaman pasien tanda bahaya video", insiden: "kejadian kecelakaan keselamatan ktd",
  "kartu-alat": "mesin laser rusak servis garansi nomor seri teknisi izin edar lapor", logbook: "sterilisasi autoklaf kalibrasi limbah suhu kulkas alat servis",
  // Kasir
  kasir: "nota struk cetak bayar pembayaran tagihan invoice bill pos", "tagihan-terbuka": "invoice belum lunas belum bayar", "dp-pasien": "deposit uang muka booking fee hangus",
  "paket-saldo": "voucher sesi treatment deposit membership member sisa", piutang: "hutang belum lunas refund pengembalian uang cicilan utang pasien tempo",
  "tutup-kasir": "tutup kasir buka kasir closing shift setoran setor bank modal kas selisih",
  // Layanan & Stok
  "master-layanan": "treatment perawatan tindakan service durasi", "angka-awal": "jarak perawatan interval telepon kontrol hamil kit penawar filler hialuronidase", katalog: "price list pricelist harga produk treatment perawatan", "templat-paket": "bundling sesi treatment promo",
  "promo-berlaku": "diskon voucher kode bank ulang tahun", "daftar-harga": "price list pricelist biaya treatment perawatan produk", siapkan: "obat resep racik bahan bhp farmasi", "pengembalian-bahan": "sisa retur bhp",
  serahkan: "obat resep produk ambil farmasi", "serahkan-produk": "kosmetik skincare krim sabun ambil barang apotek", "resep-berlanjut": "ulang iter sisa obat", "kartu-stok": "mutasi barang inventory persediaan",
  "master-item": "barang produk obat skincare bahan inventory", batch: "expired kadaluarsa kedaluwarsa ed", penarikan: "recall bpom tarik",
  "peringatan-stok": "habis menipis minimum expired kadaluarsa", "nilai-alat": "harga beli mesin laser cicilan leasing kredit aset", "racik-persediaan": "racikan formula krim salep puyer meracik produksi repack kemas ulang compounding", "stok-lambat": "barang mati diam slow moving dead stock expired kadaluarsa menumpuk", "akan-habis": "cukup berapa hari pemakaian per minggu usulan batas minimum reorder restock", "permintaan-barang": "minta stok cabang lain pinjam kurang butuh", "nilai-stok": "hpp persediaan modal", "golongan-produk": "obat keras kosmetik bebas etiket biru",
  opname: "so stock opname hitung fisik", depot: "lokasi penyimpanan rak", pemusnahan: "buang rusak expired", sampel: "tester sachet gratis",
  po: "purchase order beli pesan barang order pembelian supplier terima", transfer: "pindah kirim barang outlet", retur: "kembali barang supplier", pemasok: "supplier vendor distributor pbf",
  "utang-pemasok": "hutang faktur tagihan supplier tempo",
  // Pesan & Marketing
  pesan: "wa whatsapp chat inbox balas", lead: "prospek calon pasien tanya instagram", "rekap-lead": "hubungi lagi kontak harian laporan kerja cs", survei: "google review rating kepuasan nps",
  "tindak-lanjut": "follow up hubungi fu kontrol", otomasi: "pengingat reminder ulang tahun aftercare otomatis", "templat-wa": "whatsapp format pesan teks",
  kampanye: "broadcast blast segmen promo", "kode-promo": "diskon voucher kupon potongan", "program-member": "membership deposit level gold silver diskon", "voucher-platform": "traveloka shopee tokopedia tiktok fave klook deal kupon marketplace", situs: "website web landing dokter foto",
  // Keuangan
  "ringkasan-keuangan": "dashboard omzet pendapatan kas uang", mutasi: "edc qris transfer kartu pembayaran", "nomor-akun": "coa kode akun pembukuan akuntan accurate jurnal", "mesin-pembayaran": "edc bca mandiri bri slip settlement mdr potongan cair stiker paylater", "tagihan-server": "langganan biaya sistem",
  kewajiban: "deposit paket belum dipakai utang layanan prabayar", rekonsiliasi: "cocokkan edc qris settlement", "saldo-bank": "rekening koran setor setoran",
  "biaya-rutin": "sewa internet listrik langganan bulanan jatuh tempo uang keluar", biaya: "pengeluaran operasional listrik sewa", "kas-kecil": "petty cash pengeluaran biaya", pajak: "ppn pph pkp coretax", "buku-besar": "akuntansi neraca laba rugi untung ledger",
  "tutup-bulan": "kunci periode", "ekspor-keuangan": "download unduh excel csv", "rekap-komisi": "bayar gaji insentif bonus fee slip dokter terapis bc", "aturan-komisi": "gaji insentif bonus fee persen", "rekap-bayaran": "gaji uang duduk bonus potongan slip upah honor dokter",
  "tanya-komisi": "komplain komisi salah hitung",
  "pelaksana-komisi": "salah petugas ganti dokter terapis",
  // Laporan & Audit
  laporan: "report rekap", "laporan-penjualan": "omzet pendapatan sales", "laba-cabang": "untung rugi laba margin profit cabang gaji sewa", "laporan-perawatan": "treatment terlaris tindakan", "laporan-pasien": "retensi baru lama member", "laporan-paket": "paket terjual sesi sisa tidur utang paket", "pasien-hilang": "churn tidak kembali lama tidak datang dormant retensi hubungi",
  "laporan-staf": "omzet pendapatan kinerja performa per dokter terapis", "laporan-operasional": "tidak datang no show kunjungan", "laporan-stok": "persediaan barang", "laporan-pemakaian": "bhp resep selisih terbuang boros bahan tindakan", "laporan-marketing": "iklan promo lead",
  "laporan-gratis": "free komplimen compliment", atribusi: "sumber pasien baru referral iklan ads kampanye hasil", "kamus-kpi": "arti rumus istilah", "laporan-terjadwal": "email otomatis",
  "audit-internal": "curang selisih void diskon", "log-audit": "riwayat aktivitas siapa ubah", privasi: "consent pdp data pribadi", "ekspor-data": "download unduh backup",
  "mutu-layanan": "indikator mutu inm cuci tangan apd identifikasi pasien kuesioner kepuasan ikm", "rekap-dinas": "laporan bulanan dinkes kunjungan icd diagnosis limbah b3 dlh semester",
  kepatuhan: "izin sip str dokumen legal", satusehat: "kemenkes sinkron",
  // Staf & Pengaturan
  "data-staf": "karyawan pegawai dokter terapis perawat hr", undangan: "invite tambah staf akun", kompetensi: "sertifikat str sip izin praktik", "target-staf": "kpi kinerja pencapaian",
  "pengguna-akses": "akun user password peran login hak", "jadwal-praktik": "jadwal staf shift cuti izin roster dokter", kehadiran: "absen absensi datang pulang terlambat hadir kode layar", "rekap-kehadiran": "absen absensi jam kerja terlambat bulan hadir gaji", pengaturan: "setting setelan konfigurasi",
  "jam-operasional": "buka tutup libur tanggal merah", "ruang-alat": "kamar bed mesin laser", whatsapp: "wa nomor", pembayaran: "qris payment gateway online", "matriks-persetujuan": "approval batas limit",
  // Saya
  "ganti-cabang": "pindah outlet", keamanan: "password kata sandi pin otp profil", "komisi-saya": "gaji slip insentif bonus fee", "target-saya": "kpi pencapaian", "jadwal-saya": "shift cuti libur izin", "bayaran-saya": "gaji slip uang duduk bonus potongan upah", "kehadiran-saya": "absen absensi datang pulang masuk kerja kode layar",
  "permintaan-saya": "pengajuan approval", notifikasi: "pemberitahuan", bantuan: "help panduan cara", tampilan: "huruf ukuran font",
};
/** No page: the search offers it as an action (shell.tsx). */
export const SIGN_OUT = { id: "keluar", label: "Keluar" };
WORDS[SIGN_OUT.id] = "logout log out sign out signout akun";
export const SEARCH_WORDS: Readonly<Record<string, string>> = WORDS;

const fold = (t: string) => t.toLocaleLowerCase("id").normalize("NFKD").replace(/[\u0300-\u036f]/g, "");
const wordsOf = (t: string) => fold(t).split(/[^a-z0-9]+/).filter(Boolean);

/** The pages that match, best first: the name begins with the text; every typed word is a whole word of the name, or of the name and the other
 *  words; a word of the name begins with it; the name holds it; another word begins with it. Every typed word must be found; equal matches keep the order of the menu. Nothing typed: every page. */
export function matchPages<T extends { id: string; label: string }>(pages: readonly T[], q: string): T[] {
  const text = fold(q.trim());
  if (!text) return [...pages];
  const typed = wordsOf(text);
  if (typed.length === 0) return [];
  // One or two letters are a whole word ("po", "wa", "ed"), not a piece of one ("Laporan", "Impor"). Only when no page has that word is it the
  // beginning of a name that is still being typed ("pa": Pasien).
  if (text.length <= 2) {
    const whole = pages.filter((p) => [...wordsOf(p.label), ...wordsOf(WORDS[p.id] ?? "")].includes(text));
    return [...(whole.length ? whole : pages.filter((p) => wordsOf(p.label).some((w) => w.startsWith(text))))].sort((a, b) => +wordsOf(b.label).includes(text) - +wordsOf(a.label).includes(text));
  }
  const score = (p: T): number => {
    const label = fold(p.label);
    if (label.startsWith(text)) return 6;
    const name = wordsOf(label);
    const other = [...name, ...wordsOf(WORDS[p.id] ?? "")];
    if (typed.every((t) => name.includes(t))) return 5;
    if (typed.every((t) => other.includes(t))) return 4;
    if (typed.every((t) => name.some((w) => w.startsWith(t)))) return 3;
    if (label.includes(text)) return 2;
    return typed.every((t) => other.some((w) => w.startsWith(t))) ? 1 : 0;
  };
  return pages.map((p) => ({ p, n: score(p) })).filter((x) => x.n > 0).sort((a, b) => b.n - a.n).map((x) => x.p);
}
