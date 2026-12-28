// The words Pengaturan shows for the settings registry. The registry rows are spec rows ("…; …", "Horizon", "Prefiks", "void")
// and must stay equal to their seed (tests/settings), so plain titles, field names, notes and summaries live here, over it.
// `plain` changes words only: keys, option values and bounds stay the registry's (tests/settings/wording.test.ts).
import type { SettingDef } from "../../../modules/settings/registry";
import { type Spec, validate, type Value } from "../../../modules/settings/spec";

const TITLE: Record<string, string> = {
  "SET-1": "Nama tampil dan warna utama klinik",
  "SET-2": "Jam buka, hari libur dan tutup khusus",
  "SET-3": "Zona waktu cabang",
  "SET-46": "Data izin klinik per cabang",
  "SET-4": "Durasi bawaan persiapan, tindakan dan jeda",
  "SET-5": "Harga khusus cabang",
  "SET-8": "Masa berlaku paket",
  "SET-9": "DP minimum dan cicilan paket",
  "SET-10": "DP booking dan batas ubah jadwal",
  "SET-13": "Selisih kas yang perlu diteruskan ke Owner",
  "SET-14": "Metode bayar dan link bayar",
  "SET-43": "Batas persetujuan",
  "SET-39": "Status PKP dan NPWP",
  "SET-16": "Booking online",
  "SET-17": "Paling singkat slot ditahan saat menunggu DP",
  "SET-40": "Nomor antrean, panggilan suara dan layar TV",
  "SET-18": "Jam kirim pengingat janji",
  "SET-19": "Pesan otomatis ke pasien",
  "SET-20": "Batas waktu membalas lead",
  "SET-22": "Kunjungan kedua dan pasien tidak kembali",
  "SET-23": "Pengingat paket hampir berakhir",
  "SET-24": "Aturan dan nilai komisi",
  "SET-25": "Target BC dan periodenya",
  "SET-44": "Tanggal tutup komisi bulanan",
  "SET-26": "Stok minimum dan target",
  "SET-27": "Jadwal hitung stok dan peringatan kedaluwarsa",
  "SET-29": "Sudut foto klinis",
  "SET-30": "Pembagian tugas tindakan",
  "SET-31": "Batas waktu menangani keluhan klinis",
  "SET-31.layanan": "Batas waktu menangani keluhan layanan",
  "SET-48": "Masa berlaku resep",
  "SET-32": "Templat dokumen dan ukuran kertas struk",
  "SET-33": "Format nomor rekam medis, tagihan dan pembelian",
  "SET-34": "Peran staf per cabang",
  "SET-35": "Kunci otomatis perangkat",
  "SET-45": "Teks dan tujuan persetujuan pasien",
  "SET-36": "Bagian situs dan tampilan harga",
  "SET-37": "Ringkasan harian dan penerimanya",
};

type Words = { l?: string; unit?: string; off?: string; hint?: string; of?: Record<string, string> };
// "SET-n" for the value itself, "SET-n.field" for a field of it.
const FIELD: Record<string, Words> = {
  "SET-1.nama": { off: "Sama dengan nama PT" },
  "SET-1.aksen": { l: "Warna utama" },
  "SET-7.jumlah": { l: "Kontrol gratis untuk layanan baru" },
  "SET-7.hari": { l: "Masih berlaku setelah tanggal kontrol" },
  "SET-9.dp_minimum": { off: "Tidak ditentukan" },
  "SET-10.dp_booking": { l: "DP untuk booking" },
  "SET-10.batas_ubah": { l: "Ubah jadwal paling lambat", unit: "jam sebelum jadwal" },
  "SET-11": { of: { owner_manager: "Owner atau Manajer" } },
  "SET-14.link_jam": { l: "Link bayar berlaku" },
  "SET-43.void": { l: "Pembatalan tagihan disetujui oleh", of: { manajer_hari_sama: "Manajer di hari yang sama, setelah itu Owner", owner: "Selalu Owner" } },
  "SET-43.selisih_opname": { l: "Hitung stok perlu disetujui bila selisihnya lebih dari" },
  "SET-43.po_owner": { l: "Pembelian perlu disetujui Owner mulai" },
  "SET-43.musnah_kedua_kejadian": { l: "Pemusnahan stok perlu penyetuju kedua mulai (sekali pemusnahan)" },
  "SET-43.musnah_kedua_bulan": { l: "Pemusnahan stok perlu penyetuju kedua mulai (total sebulan)" },
  "SET-43.musnah_owner": { l: "Pemusnahan stok perlu disetujui Owner mulai" },
  "SET-16.horizon": { l: "Paling jauh", unit: "hari ke depan" },
  "SET-16.batas": { l: "Paling lambat", unit: "jam sebelum jadwal" },
  "SET-16.dp_pasien_baru": { l: "DP wajib untuk pasien baru" },
  "SET-40.prefiks_loket": { l: "Huruf nomor antrean loket", hint: "1–3 huruf besar" },
  "SET-40.orientasi": { l: "Posisi layar TV" },
  "SET-18.h1": { l: "Sehari sebelum jadwal, pukul" },
  "SET-18.sebelum": { l: "Di hari yang sama", unit: "jam sebelum jadwal" },
  "SET-19.aftercare": { l: "Pesan perawatan setelah tindakan", unit: "hari setelah kunjungan" },
  "SET-19.kepuasan": { l: "Survei kunjungan", unit: "hari setelah kunjungan" },
  "SET-19.rencana": { l: "Promo: rencana yang belum dipilih", unit: "hari setelah kunjungan" },
  "SET-19.belum_jadwal": { l: "Kontrol yang diminta dokter", unit: "hari setelah kunjungan" },
  "SET-19.pengingat": { l: "Pengingat janji", unit: "hari sebelum janji" },
  "SET-19.isi_ulang": { l: "Promo: isi ulang kosmetik", unit: "hari sebelum perkiraan habis" },
  "SET-19.batas_harian": { l: "Paling banyak per pasien", unit: "pesan per hari" },
  "SET-21": { unit: "% dari batas harian WhatsApp" },
  "SET-22.kunjungan_kedua": { l: "Rentang kunjungan kedua" },
  "SET-22.tidak_datang": { l: "Dianggap tidak kembali setelah" },
  "SET-25.metrik": { l: "Yang dihitung", of: { closing_rencana: "Nilai penjualan sebulan dan rencana perawatan yang diambil penuh" } },
  "SET-27.nilai_tinggi": { l: "Hitung barang bernilai tinggi" },
  "SET-27.lainnya": { l: "Hitung barang lain" },
  "SET-27.kedaluwarsa": { unit: "hari sebelumnya" },
  "SET-29": { of: { dekat: "Dekat pada area" } },
  "SET-48.masa": { l: "Masa berlaku resep" },
  "SET-37.penerima": { l: "Penerima ringkasan" },
};

function say(s: Spec, w: Words): Spec {
  switch (s.t) {
    case "int": return w.unit ? { ...s, unit: w.unit } : s;
    case "text": return w.hint ? { ...s, hint: w.hint } : s;
    case "enum": return { ...s, of: s.of.map((o) => ({ ...o, l: w.of?.[o.v] ?? o.l })) };
    case "opt": return { ...s, off: w.off ?? s.off, of: say(s.of, w) };
    case "list": return { ...s, of: say(s.of, w) };
    default: return s;
  }
}

/** The setting in plain words: same keys, option values and bounds. */
export function plain(def: SettingDef): SettingDef {
  const label = TITLE[def.key] ?? def.label;
  if (def.kind !== "value") return { ...def, label };
  const spec: Spec = def.spec.t === "obj"
    ? { ...def.spec, f: def.spec.f.map((f) => { const w = FIELD[`${def.key}.${f.k}`] ?? {}; return { ...f, l: w.l ?? f.l, s: say(f.s, w) }; }) }
    : say(def.spec, FIELD[def.key] ?? {});
  return { ...def, label, spec };
}

/** Why a value was refused, in the words of the form (the registry's message names its own labels); null when it fits. */
export function refusal(def: SettingDef, v: Value): string | null {
  const p = plain(def);
  if (p.kind !== "value") return null;
  const bad = validate(p.spec, v, p.label);
  if (!bad) return null;
  if (def.key === "SET-1" && bad.path === "aksen") {
    return /^#[0-9A-F]{6}$/.test(String((v as Record<string, Value>).aksen))
      ? "Warna utama terlalu terang, tulisan putih di atasnya sulit dibaca. Pilih warna yang lebih gelap."
      : "Tulis warna utama sebagai kode warna, contoh #0A6E86.";
  }
  return bad.message;
}

// One sentence under the name, only where the name and the value do not say it.
const NOTE: Record<string, string> = {
  "SET-1": "Logo diunggah di Situs Klinik.",
  "SET-6": "Kapan biaya konsultasi dibebaskan sudah ditetapkan aplikasi.",
  "SET-7": "Jumlah ini dipakai untuk layanan baru. Layanan yang sudah ada diubah di Master Layanan. Masa berlaku dihitung dari tanggal kontrol yang dijadwalkan.",
  "SET-8": "Paket tertentu boleh memakai angka lain.",
  "SET-9": "Paket tertentu boleh memakai angka lain.",
  // 0093 deposit_on_patient_change: the limit decides what happens to the DP; it never blocks a change.
  "SET-10": "Pasien diminta memberi kabar paling lambat sekian jam sebelum janji. DP yang tidak terpakai masuk saldo pasien, kecuali klinik mengaktifkan DP hangus di Syarat DP. DP yang sudah diterima tetap memakai aturan saat itu.",
  "SET-12": "Persen dan rupiah dihitung, yang lebih kecil berlaku. Owner tanpa batas.",
  "SET-13": "Setiap selisih kas selalu perlu persetujuan manajer.",
  // 0090 kasir tenders: with the mock provider, QRIS / VA / payment links are simulated and never offered in production.
  "SET-14": "Pembayaran online belum aktif: QRIS otomatis dan link bayar hanya simulasi dan tidak tersedia di klinik yang sudah beroperasi. Pembayaran lewat stiker QRIS dicatat dengan nomor referensi dan mengikuti pilihan QRIS. Biaya dari bank atau penyedia ditanggung klinik.",
  "SET-43": "Pengaju tidak pernah menyetujui permintaannya sendiri.",
  "SET-15": "Setelah waktu ini staf boleh melepas ruang dan jam tenaga. Janji, DP dan sesi pasien tetap. Bila kosong: 15 menit.",
  "SET-17": "Slot booking online ditahan 24 jam, atau sampai 2 jam sebelum jadwal bila lebih dulu. Tidak pernah lebih singkat dari angka ini.",
  "SET-16": "Layanan yang bisa dibooking online, dan siapa yang membayar DP, ditandai di Master Layanan.",
  "SET-50": "Datang lebih lambat dari jam mulai jadwal ditambah waktu ini tercatat terlambat di Kehadiran. Hari yang sudah lewat tetap memakai angka saat itu.",
  "SET-40": "Layar antrean tidak pernah menampilkan nama pasien.",
  "SET-18": "Tidak ada pesan pukul 21.00 sampai 07.00 waktu cabang.",
  "SET-19": "Rencana, isi ulang dan ulang tahun adalah promo: hanya untuk pasien 18 tahun ke atas yang setuju menerima promo.",
  "SET-20": "Dihitung pada jam buka.",
  "SET-22": "Bila diubah, cara menghitung angka pasien kembali di laporan ikut berubah.",
  "SET-23": "Muncul di daftar tindak lanjut BC sebelum paket berakhir, selama masih ada sesi yang belum dipakai.",
  "SET-25": "Yang bisa diubah hanya periodenya.",
  "SET-44": "Cara hitung komisi dan siklus bulanannya tetap.",
  "SET-27": "Vial terbuka dan toksin selalu dihitung harian. Toksin dan barang bernilai tinggi ditandai di Master Item. Batch juga diingatkan lagi pada 90 dan 30 hari.",
  // media_compare (0072) warns when a compared photo's angle is not in this list; nothing else reads it.
  "SET-29": "Dipakai saat membandingkan foto. Foto dengan sudut lain diberi peringatan.",
  "SET-47": "Persetujuan harus diambil ulang bila tindakan, area atau jumlahnya berubah.",
  "SET-48": "Apoteker mengusulkan, Penanggung Jawab Klinik menyetujui.",
  "SET-52": "Setelah kunjungan pertama teman yang diajak selesai dan dibayar, Tindak Lanjut mengusulkan voucher ini untuk pengajaknya. Hanya bila teman itu setuju pengajaknya diberi tahu, dan sekali untuk tiap teman. Batas diskon manajer tetap berlaku.",
  "SET-53": "Beauty Consultant dan dokter mengunduh gambar sebelum dan sesudah untuk tempat yang diizinkan pasien. Setiap unduhan mencatat tempatnya. Menunjukkan gambar di klinik tidak memerlukan pengaturan ini. Aplikasi tidak memasang apa pun.",
  "SET-51": "Pasien yang pernah diperiksa mengirim keadaan kulit dan foto dari Halaman Pasien, dokter menjawab dan menandatangani. Tanda bahaya tidak menunggu dokter: cabang diminta menelepon dalam 15 menit. Buka hanya bila ada dokter yang menjawab setiap hari.",
  "SET-35": "Berlaku untuk staf selain front office dan kasir, yang layarnya selalu terkunci setelah 2 menit. Tanda tangan rekam medis selalu memakai kode autentikator.",
  // Links to another page: what is set there.
  "SET-2": "Jam buka setiap cabang dan hari liburnya.",
  "SET-3": "Mengikuti kota cabang: WIB, WITA atau WIT.",
  "SET-46": "Nomor izin, NIB dan penanggung jawab. Wajib lengkap sebelum layanan klinis berjalan.",
  "SET-5": "Harga harus lebih dari Rp0. Layanan gratis hanya lewat diskon atau pembebasan.",
  "SET-39": "Untuk menjadi PKP, tanda tangani usulan aturan PPN di Kepatuhan. Tarif PPN mengikuti aturan pemerintah.",
  "SET-24": "Nilai komisi diatur untuk setiap aturan.",
  "SET-26": "Jumlah minimum dan target setiap barang di setiap cabang.",
  "SET-28": "Disediakan aplikasi. Klinik belum dapat mengubahnya.",
  "SET-30": "Siapa yang boleh mengerjakan tindakan. Perlu Penanggung Jawab Klinik dan Owner, dua orang berbeda.",
  "SET-32": "Struk dan surat dokter. Lebar struk mengikuti kertas yang dipilih di printer, 58 atau 80 mm.",
  "SET-33": "Ditetapkan untuk setiap jenis dokumen dan tidak dapat diubah.",
  "SET-34": "Peran tingkat tinggi perlu persetujuan Owner. Tidak ada yang bisa mengubah perannya sendiri.",
  "SET-45": "Tujuan persetujuan dan masa simpan data sudah ditetapkan.",
  "SET-36": "Bagian yang tampil di situs dan apakah harga ditampilkan.",
};
export const noteOf = (key: string): string | null => NOTE[key] ?? null;
/** The same words over the row and its form: two sentences stand under the name, what is left is read where the value is changed. */
export function splitNote(key: string): { short: string | null; rest: string | null } {
  const all = NOTE[key]?.split(/(?<=\.)\s+/) ?? [];
  return { short: all.slice(0, 2).join(" ") || null, rest: all.slice(2).join(" ") || null };
}
