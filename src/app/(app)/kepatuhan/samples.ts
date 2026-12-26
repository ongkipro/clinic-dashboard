// Sample papers for the six documents a clinic needs before it opens (clinical_go_live, 0030; d-start). An owner without a legal or clinical
// background has nothing to start from. PROVISIONAL, a suggestion: no doctor, pharmacist or lawyer has read them, the sheet says so, and
// nothing is stored. Sized for a beauty clinic, not a hospital. A row of dots is what the clinic writes itself.
export type Sample = { title: string; intro: string; parts: { title: string; lines: string[] }[]; table?: { head: string[]; rows: string[][] }; signs: string[] };
const DOTS = "........................";

export const SAMPLES: Record<string, Sample> = {
  appointment_responsible_person: {
    title: "Surat Penunjukan Penanggung Jawab Klinik",
    intro: `Pemilik klinik menunjuk dr. ${DOTS}, nomor STR ${DOTS}, nomor SIP ${DOTS}, sebagai Penanggung Jawab Klinik.`,
    parts: [
      { title: "Tugas", lines: ["Memastikan setiap tindakan dikerjakan oleh staf yang berwenang dan izinnya masih berlaku.", "Memeriksa STR dan SIP staf klinis.", "Menyetujui prosedur kerja klinis dan isi klinis setiap layanan.", "Menindaklanjuti keluhan dan insiden pasien."] },
      { title: "Masa berlaku", lines: [`Berlaku sejak ${DOTS} sampai ada surat penggantinya.`] },
    ],
    signs: ["Pemilik klinik", "Penanggung Jawab Klinik"],
  },
  appointment_pharmacist: {
    title: "Surat Penunjukan Apoteker Penanggung Jawab",
    intro: `Pemilik klinik menunjuk apt. ${DOTS}, nomor STRA ${DOTS}, nomor SIPA ${DOTS}, sebagai apoteker penanggung jawab.`,
    parts: [
      { title: "Tugas", lines: ["Mengatur penerimaan, penyimpanan, dan penyerahan obat dan produk.", "Memeriksa resep sebelum obat diserahkan.", "Mengawasi suhu simpan dan tanggal kedaluwarsa.", "Menyetujui pemusnahan obat dan bahan."] },
      { title: "Masa berlaku", lines: [`Berlaku sejak ${DOTS} sampai ada surat penggantinya.`] },
    ],
    signs: ["Pemilik klinik", "Apoteker penanggung jawab"],
  },
  clinical_authority_matrix: {
    title: "Daftar Kewenangan Klinis",
    intro: "Daftar ini menulis siapa yang boleh mengerjakan apa di klinik. Beri tanda pada kolom yang sesuai, dan sesuaikan dengan izin serta pelatihan setiap orang.",
    parts: [{ title: "Aturan", lines: ["Tindakan yang tidak tertulis di sini tidak dikerjakan.", "Pelimpahan dari dokter ditulis dan ditandatangani dokter.", "Daftar diperiksa lagi bila ada layanan atau staf baru."] }],
    table: { head: ["Tindakan", "Dokter", "Perawat", "Terapis", "Syarat"], rows: [["Konsultasi dan resep", "", "", "", ""], ["Suntikan (filler, toksin)", "", "", "", ""], ["Laser dan alat energi", "", "", "", ""], ["Peeling", "", "", "", ""], ["Facial", "", "", "", ""], [DOTS, "", "", "", ""], [DOTS, "", "", "", ""]] },
    signs: ["Penanggung Jawab Klinik", "Pemilik klinik"],
  },
  sop_incident: {
    title: "SOP Insiden Keselamatan Pasien",
    intro: "Dipakai bila pasien cedera, hampir cedera, atau mengalami reaksi yang tidak diharapkan.",
    parts: [
      { title: "Langkah", lines: ["Hentikan tindakan dan tolong pasien lebih dulu.", "Panggil dokter yang bertugas.", `Bila darurat, hubungi 119 atau rujuk ke ${DOTS}.`, "Simpan alat, obat, dan kemasannya untuk diperiksa.", "Catat kejadiannya di aplikasi, menu Keluhan & Insiden, pada hari yang sama.", "Penanggung Jawab Klinik memeriksa sebabnya dan menulis perbaikannya."] },
      { title: "Yang dihubungi", lines: [`Penanggung Jawab Klinik: ${DOTS}`, `Rumah sakit rujukan: ${DOTS}`] },
    ],
    signs: ["Penanggung Jawab Klinik", "Pemilik klinik"],
  },
  sop_waste: {
    title: "SOP Limbah Medis",
    intro: "Dipakai untuk jarum, ampul, kasa bekas, sarung tangan, dan bahan lain yang terkena darah atau cairan tubuh.",
    parts: [
      { title: "Langkah", lines: ["Jarum dan benda tajam langsung masuk ke kotak khusus benda tajam. Jangan ditutup kembali.", "Ganti kotak saat sudah tiga perempat penuh.", "Limbah medis lain masuk ke kantong kuning, terpisah dari sampah biasa.", "Simpan di tempat tertutup yang terkunci.", "Serahkan ke pengangkut berizin dan simpan bukti serah terimanya.", "Bila tertusuk jarum: cuci dengan air mengalir, lapor ke dokter, catat sebagai insiden."] },
      { title: "Pengangkut", lines: [`Nama perusahaan: ${DOTS}`, `Nomor perjanjian dan masa berlakunya: ${DOTS}`, `Jadwal pengambilan: ${DOTS}`] },
    ],
    signs: ["Penanggung Jawab Klinik", "Petugas limbah"],
  },
  sop_downtime: {
    title: "SOP Saat Sistem Terganggu",
    intro: "Dipakai bila aplikasi, internet, atau listrik mati saat klinik sedang melayani pasien.",
    parts: [
      { title: "Langkah", lines: ["Beri tahu Manajer dan hubungi KlinikMu.", "Layanan yang sedang berjalan diselesaikan dan dicatat di formulir kertas.", "Tanyakan alergi dan obat yang dipakai kepada pasien, karena catatannya tidak bisa dibuka.", "Tunda tindakan yang memerlukan catatan lama pasien.", "Pembayaran ditulis di kuitansi kertas bernomor.", "Setelah aplikasi menyala, masukkan semua catatan kertas pada hari yang sama, lalu simpan kertasnya."] },
      { title: "Disiapkan di klinik", lines: ["Formulir pemeriksaan dan tindakan kosong", "Buku kuitansi bernomor", `Nomor yang dihubungi: ${DOTS}`] },
    ],
    signs: ["Penanggung Jawab Klinik", "Pemilik klinik"],
  },
};
export const hasSample = (key: string) => Object.hasOwn(SAMPLES, key);
