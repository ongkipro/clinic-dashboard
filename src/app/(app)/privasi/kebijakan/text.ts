// Kebijakan Penyimpanan Data (ACCESS-15): the ten points of PP 33/2026 Pasal 75(2) and the record of processing of Pasal 74(2), filled in with
// what the system does today. Chats and leads of people who are no patient follow the clinic's own period (0334, Lewat Masa Simpan): contactKeep.
// Change a period here together with what the code does. A plain module: the page and its test read it.

const CONTACT = "{masa_kontak}";
/** Fills in the clinic's own period; without one the paper promises what the clinic's privacy page says (0333). */
export const contactKeep = (keep: string, months: number | null) =>
  keep.replace(CONTACT, months ? `${months} bulan sejak kontak terakhir` : "Sampai orangnya meminta dihapus. Lama simpan belum ditetapkan klinik");

export type Period = { data: string; who: string; keep: string; basis: string };
export const PERIODS: readonly Period[] = [
  { data: "Rekam medis, foto klinis, resep, dan persetujuan tindakan", who: "Pasien", keep: "Paling singkat 25 tahun sejak kunjungan terakhir", basis: "Permenkes 24/2022" },
  { data: "Catatan siapa yang membuka rekam medis", who: "Pasien dan staf", keep: "Paling singkat 25 tahun, mengikuti rekam medisnya", basis: "Permenkes 24/2022" },
  { data: "Tagihan, pembayaran, paket, saldo, dan pembukuan", who: "Pasien dan pemasok", keep: "Paling singkat 10 tahun setelah tahun buku berakhir. Untuk paket dan saldo, dihitung sejak terakhir dipakai atau berakhir", basis: "UU 8/1997 dan UU KUP" },
  { data: "Komisi staf", who: "Staf", keep: "Tidak ada batas akhir selama hak atas upah masih dapat dituntut", basis: "UU 27/2026 Pasal 152" },
  { data: "Data staf, jadwal, dan izin praktik", who: "Staf", keep: "Selama bekerja, lalu selama dibutuhkan pembukuan, paling singkat 10 tahun", basis: "Perjanjian kerja dan UU 8/1997" },
  { data: "Chat WhatsApp yang terhubung dengan pasien", who: "Pasien", keep: "Mengikuti rekam medis", basis: "Permenkes 24/2022" },
  { data: "Chat WhatsApp orang yang bukan pasien", who: "Calon pasien", keep: CONTACT, basis: "Kepentingan klinik menjawab pertanyaan" },
  { data: "Lead: nama, nomor, dan catatan", who: "Calon pasien", keep: CONTACT, basis: "Kepentingan klinik menjawab pertanyaan" },
  { data: "Foto yang dipublikasikan", who: "Pasien", keep: "Sampai persetujuannya ditarik", basis: "Persetujuan pasien" },
];

// Pasal 75(2) a to j, in its order. `periods` marks where the table above stands (b and j are its columns).
export const POLICY: readonly { title: string; text: readonly string[]; periods?: true }[] = [
  { title: "Arti masa simpan", text: ["Masa simpan adalah lamanya klinik menyimpan data pribadi untuk melayani, atau karena diwajibkan hukum. Lamanya ada di tabel."] },
  { title: "Masa simpan setiap jenis data", text: ["Kalau peraturan lain meminta lebih lama, klinik mengikuti yang lebih lama. Data yang dibutuhkan untuk keluhan atau sengketa disimpan sampai selesai."], periods: true },
  { title: "Orang yang datanya diatur", text: ["Pasien dan walinya, calon pasien, staf, dan pemasok."] },
  { title: "Data yang diatur", text: ["Identitas dan kontak, data kesehatan, foto klinis, transaksi, pesan, data kerja staf, dan catatan akses."] },
  { title: "Data untuk statistik", text: ["Laporan klinik memakai jumlah tanpa nama. Klinik tidak memakai data pasien untuk penelitian. Kalau suatu saat dipakai, identitasnya dihilangkan dulu."] },
  { title: "Cara menghapus", text: [
    "Data di sistem: nama, nomor, catatan, dan isi pesan dikosongkan dan tidak dapat dibuka lagi. Salinan cadangan habis menurut jadwalnya sendiri.",
    "Kertas: dihancurkan sampai tidak terbaca, dengan berita acara.",
    "Rekam medis dan pembukuan tidak dihapus otomatis, juga setelah masa simpannya lewat. Penghapusannya diputuskan orang yang berwenang.",
  ] },
  { title: "Pihak yang mengolah data untuk klinik", text: ["Semua pihak di register pemroses hanya mengolah data atas perintah klinik, mengikuti masa simpan ini, dan mengembalikan atau menghapus data saat kerja sama berakhir."] },
  { title: "Penanggung jawab", text: ["Pemilik klinik, atau petugas pelindungan data yang ditunjuk."] },
  { title: "Pencatatan dan pemberitahuan", text: [
    "Setiap penghapusan dicatat: jenis data, jumlah, waktu, alasan, dan siapa yang memutuskan.",
    "Bila data dihapus karena masa simpannya berakhir, orangnya dikabari paling lambat 3×24 jam sebelumnya.",
    "Sesudah data dihapus, orangnya dikabari lagi dalam 3×24 jam: data apa yang dihapus, alasannya, tanggalnya, dan kontak klinik.",
  ] },
  { title: "Dasar hukum", text: ["UU 27/2022 tentang Pelindungan Data Pribadi, PP 33/2026, dan peraturan yang disebut di tabel."] },
];

export type Activity = { purpose: string; data: string; source: string; basis: string; access: string; keep: string };
export const ACTIVITIES: readonly Activity[] = [
  { purpose: "Pendaftaran dan janji pasien", data: "Nama, NIK, tanggal lahir, jenis kelamin, kontak, wali", source: "Pasien, booking online, telepon", basis: "Perjanjian layanan dan kewajiban hukum", access: "Front office, CS, staf klinis cabang", keep: "Mengikuti rekam medis" },
  { purpose: "Pemeriksaan dan tindakan", data: "Data kesehatan, alergi, foto klinis, resep, persetujuan tindakan", source: "Pasien dan tenaga kesehatan", basis: "Kewajiban hukum fasilitas kesehatan", access: "Dokter, Penanggung Jawab Klinik, Perekam Medis; perawat dan terapis untuk pasien yang dilayani", keep: "Paling singkat 25 tahun sejak kunjungan terakhir" },
  { purpose: "Kasir dan pembukuan", data: "Tagihan, pembayaran, paket, saldo", source: "Kasir", basis: "Perjanjian dan kewajiban hukum pajak", access: "Kasir, Manager, Keuangan, Owner, Auditor", keep: "Paling singkat 10 tahun setelah tahun buku" },
  { purpose: "Menjawab chat dan pertanyaan", data: "Nama, nomor WhatsApp, isi chat", source: "Orangnya sendiri", basis: "Kepentingan sah klinik", access: "CS, front office, BC, Manager, Owner", keep: `Untuk yang bukan pasien: ${CONTACT}` },
  { purpose: "Pengingat dan pesan promo", data: "Nama, nomor WhatsApp, persetujuan promo", source: "Pasien", basis: "Pengingat: perjanjian. Promo: persetujuan", access: "CS, Marketing, Admin Pusat", keep: "Promo sampai persetujuannya ditarik" },
  { purpose: "Kepegawaian dan komisi", data: "Identitas, izin praktik, jadwal, komisi", source: "Staf", basis: "Perjanjian kerja dan kewajiban hukum", access: "Owner, Admin Pusat, Manager, Keuangan", keep: "Selama bekerja, lalu paling singkat 10 tahun" },
  { purpose: "Pelaporan ke SATUSEHAT", data: "Identitas pasien dan ringkasan pelayanan", source: "Rekam medis", basis: "Kewajiban hukum", access: "Perekam Medis, Penanggung Jawab Klinik", keep: "Mengikuti rekam medis" },
];
// Pasal 74(2) i, j, l: the points that hold for every activity.
export const ACTIVITY_NOTES: readonly string[] = [
  "Permintaan orangnya untuk melihat, memperbaiki, atau menghapus data dijawab dalam 3×24 jam dan dicatat di Permintaan Data Pasien atau Permintaan Calon Pasien.",
  "Alur data: dari orangnya ke staf klinik, disimpan di sistem klinik, lalu hanya ke pihak di tabel penerima.",
  "Pengamanan: akses menurut peran dan cabang, data penting dienkripsi, setiap pembukaan rekam medis tercatat, dan ada cadangan data.",
];
