// Where each role begins on its first day: three pages of its own menu, in the order of the work, each with what it is for. The Owner is not
// here: a new clinic has its own list on Ringkasan (Persiapan klinik). Names and addresses come from the menu (components/shell/nav.ts).
import type { Role } from "../../../../auth/policy";

export type FirstPage = readonly [id: string, what: string];
export const FIRST_PAGES: Record<Exclude<Role, "owner">, readonly FirstPage[]> = {
  admin_pusat: [["ringkasan-ap", "Lihat yang perlu dikerjakan di semua cabang."], ["data-staf", "Undang staf dan atur perannya."], ["master-layanan", "Periksa layanan dan harganya."]],
  manager: [["ringkasan-cabang", "Lihat keadaan cabang Anda hari ini."], ["hari-ini", "Ikuti pasien dari datang sampai pulang."], ["jadwal-praktik", "Atur siapa yang bertugas."]],
  facility_head: [["ringkasan-klinis", "Lihat yang menunggu keputusan klinis Anda."], ["persetujuan", "Setujui atau tolak permintaan."], ["pelimpahan", "Periksa siapa yang boleh mengerjakan tindakan."]],
  records_officer: [["salinan-rm", "Kerjakan permintaan salinan rekam medis."], ["daftar-pasien", "Cari data pasien."], ["log-audit", "Lihat siapa yang mengubah apa."]],
  fo_cashier: [["hari-ini", "Terima pasien datang dan ikuti kunjungannya."], ["kalender", "Buat dan pindahkan janji temu."], ["kasir", "Terima pembayaran."]],
  central_cs: [["pesan", "Balas pesan pasien."], ["lead", "Lanjutkan calon pasien yang bertanya."], ["kalender", "Buat janji temu untuk semua cabang."]],
  bc: [["pasienku", "Lihat pasien yang Anda dampingi."], ["pendampingan", "Dampingi pasien selama kunjungan."], ["tindak-lanjut", "Hubungi pasien yang waktunya dihubungi."]],
  doctor: [["antrean-dokter", "Periksa pasien yang menunggu Anda."], ["kalender", "Lihat jadwal Anda."], ["daftar-pasien", "Buka riwayat pasien."]],
  nurse: [["ruang", "Lihat pasien hari ini, kerjakan tindakannya, dan catat bahannya."], ["persetujuan-tindakan", "Minta tanda tangan pasien sebelum tindakan."], ["telepon-pasien", "Hubungi pasien setelah tindakan."]],
  therapist: [["ruang", "Lihat pasien hari ini, kerjakan tindakannya, dan catat bahannya."], ["kalender", "Lihat janji di cabang Anda."], ["komisi-saya", "Lihat komisi Anda sendiri."]],
  pharmacist: [["siapkan", "Siapkan obat dan bahan yang diminta."], ["serahkan", "Serahkan obat kepada pasien."], ["kartu-stok", "Periksa stok dan mutasinya."]],
  finance: [["ringkasan-keuangan", "Lihat uang masuk dan yang belum selesai."], ["rekonsiliasi", "Cocokkan pembayaran dengan rekening."], ["buku-besar", "Periksa jurnal dan buku besar."]],
  marketing: [["lead", "Lihat dari mana calon pasien datang."], ["kampanye", "Siapkan pesan untuk kelompok pasien."], ["situs", "Perbarui situs klinik."]],
  purchasing: [["kartu-stok", "Lihat barang yang hampir habis."], ["po", "Buat order pembelian dan catat penerimaan."], ["pemasok", "Kelola data pemasok."]],
  auditor: [["audit-internal", "Mulai pemeriksaan."], ["log-audit", "Lihat siapa yang mengubah apa."], ["laporan-audit", "Baca laporan audit."]],
};
