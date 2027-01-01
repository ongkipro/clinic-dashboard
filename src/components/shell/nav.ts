// Clinic app navigation (PR-86, 19 §2, NAV-1–NAV-8). One tree; each acting role sees only
// the pages its 07 permissions allow (pages it cannot use are absent, never disabled).
// Pages reached only from a record (Lembar Pemeriksaan, Resep, Surat, Profil Pasien, ...)
// are not menu entries; their entry points are. Routes are filled in by the tasks that
// build each page; until then a menu link leads to the not-found page.
import type { Role } from "../../auth/policy";
import type { Subject } from "../../styles/tokens";

export const ROLE_LABEL: Record<Role, string> = {
  owner: "Owner",
  admin_pusat: "Admin Pusat",
  manager: "Manajer",
  facility_head: "Penanggung Jawab Klinik",
  records_officer: "Perekam Medis",
  fo_cashier: "FO/Kasir",
  central_cs: "CS Pusat",
  bc: "BC",
  doctor: "Dokter",
  nurse: "Perawat",
  therapist: "Terapis",
  pharmacist: "Apoteker",
  finance: "Keuangan",
  marketing: "Marketing",
  purchasing: "Pembelian",
  auditor: "Auditor Internal",
};

const ABBR: Record<string, Role> = {
  O: "owner", AP: "admin_pusat", M: "manager", FH: "facility_head", RO: "records_officer",
  FO: "fo_cashier", CS: "central_cs", BC: "bc", D: "doctor", N: "nurse", T: "therapist",
  PH: "pharmacist", F: "finance", MK: "marketing", PU: "purchasing", AU: "auditor",
};

// `match`: other locations that are this page, for entries whose route redirects or shows a
// segment ("/lead?segmen=tindak-lanjut": the path, plus a query pair when one is given).
// `parent`: the page this one belongs to in the sidebar (the first listed one the role can open). It is then a tab of
// that page, or a row of a list page (LIST_PAGES). A role that cannot open the parent keeps the page as its own sidebar
// item, so grouping never takes a page away. NAV itself stays the full list: `roles` also guards pages.
export type NavPage = { id: string; label: string; href: string; roles: readonly Role[]; match?: readonly string[]; parent?: readonly string[] };
// `subject`: what the area is about. Its menu row, the head of its pages and its figures wear that one colour (DESIGN.md Subjects); it is
// look only and grants nothing.
export type NavGroup = { id: string; label: string; subject: Subject; pages: readonly NavPage[] };

type Row = [id: string, label: string, href: string, roles: string, parent?: string, match?: string[]];
const page = ([id, label, href, roles, parent, match]: Row): NavPage => ({
  id,
  label,
  href,
  roles: roles.split(" ").map((r) => {
    const role = ABBR[r];
    if (!role) throw new Error(`unknown role ${r} on ${id}`);
    return role;
  }),
  ...(match ? { match } : {}),
  ...(parent ? { parent: parent.split(" ") } : {}),
});
const group = (id: string, label: string, subject: Subject, rows: Row[]): NavGroup => ({ id, label, subject, pages: rows.map(page) });

// 19 §2.1 to §2.15 and §2.17, in menu order: the groups and parents of 19 §2.0. Role lists follow each row's Roles column
// and page names follow 19, which carries the DEC-138 (8) glossary ("Ringkasan", "Shift Kasir").
// The groups follow the patient (Jadwal & Pasien, Perawatan, Kasir), then what is kept beside it (Keluhan & Logbook), then goods and office.
// Group ids are stable: the shell keys its icons and the groups a user opened by them.
export const NAV: readonly NavGroup[] = [
  // The top of the menu: shown without a heading (sidebarFor).
  group("dashboard", "Ringkasan", "main", [
    ["ringkasan-owner", "Ringkasan Owner", "/ringkasan/owner", "O"],
    ["ringkasan-ap", "Ringkasan Admin Pusat", "/ringkasan/admin-pusat", "AP"],
    ["ringkasan-cabang", "Ringkasan Cabang", "/ringkasan/cabang", "M O AP", "ringkasan-owner ringkasan-ap"],
    ["ringkasan-cs", "Ringkasan CS", "/ringkasan/cs", "CS"],
    ["pasienku", "Pasienku", "/pasienku", "BC"],
    ["ringkasan-klinis", "Ringkasan Klinis", "/ringkasan/peran", "FH"],
    ["ringkasan-marketing", "Ringkasan Marketing", "/ringkasan/peran", "MK"],
    ["ringkasan-apotek", "Ringkasan Apotek", "/ringkasan/peran", "PH"],
    ["ringkasan-pembelian", "Ringkasan Pembelian", "/ringkasan/peran", "PU"],
    ["ringkasan-audit", "Ringkasan Audit", "/ringkasan/peran", "AU"],
    ["persetujuan", "Persetujuan", "/persetujuan", "O M FH RO PH"],
  ]),
  group("front-office", "Jadwal & Pasien", "care", [
    ["hari-ini", "Hari Ini", "/hari-ini", "FO M"],
    ["papan-klinik", "Papan Klinik", "/hari-ini/papan", "FO M", "hari-ini"],
    ["check-in", "Check-in / Check-out", "/hari-ini/check-in", "FO", "hari-ini"],
    ["kalender", "Kalender", "/jadwal", "O AP M FO CS BC D N T"],
    ["daftar-reservasi", "Daftar Reservasi", "/jadwal/daftar", "FO CS O AP M BC D N T", "kalender"],
    ["booking-online", "Booking Online Masuk", "/jadwal/online", "FO CS O AP M BC D N T", "kalender"],
    ["jadwal-dokter", "Jadwal Dokter", "/jadwal/dokter", "FO CS BC", "kalender"], // all branches, 14 days (q-market-1); for FO and CS also who works today
    ["daftar-tunggu", "Daftar Tunggu", "/jadwal/tunggu", "FO CS O AP M", "kalender"],
    ["janji-terdampak", "Janji Terdampak", "/jadwal/terdampak", "FO CS O AP M", "kalender"],
    ["permintaan-kontrol", "Permintaan Kontrol", "/jadwal/kontrol", "FO CS", "kalender"], // GAPS N04: asked by the treatment room
    ["permintaan-pasien", "Permintaan Pasien", "/jadwal/permintaan-pasien", "FO CS M", "kalender"], // VF-3: asked by patients on their own page
    ["antrean", "Antrean", "/antrean", "O AP M FO", "kalender"],
    ["daftar-pasien", "Daftar Pasien", "/pasien", "O AP M FH RO FO CS BC D N T PH F MK"],
    ["pendaftaran", "Pendaftaran Pasien", "/pasien/baru", "FO CS", "daftar-pasien"],
    ["gabung-data", "Gabung Data Ganda", "/pasien/gabung", "RO", "daftar-pasien"],
    ["impor-pasien", "Impor Pasien", "/pasien/impor", "O", "daftar-pasien"],
    ["hasil-perawatan", "Hasil Perawatan", "/pasien/hasil", "BC D", "daftar-pasien"], // CF-11 (0563): what patients agreed to show
  ]),
  group("klinis", "Perawatan", "care", [
    ["antrean-dokter", "Antrean Dokter", "/pemeriksaan", "D FH"],
    // The letters of the branch; only a doctor writes one (templat/labels.ts LETTER_READERS, DEC-067).
    ["surat", "Surat", "/templat/surat", "D FH RO", "antrean-dokter"],
    // CLINICAL-39: the copies patients asked for, made and checked at the branch.
    ["salinan-rm", "Salinan Rekam Medis", "/salinan-rekam-medis", "D FH RO", "antrean-dokter surat"],
    ["pendampingan", "Pendampingan", "/pendampingan", "BC"],
    ["ruang", "Ruang", "/ruang", "N T D"],
    ["stok-ruang", "Stok Ruang", "/ruang/stok", "N T D", "ruang"],
    ["sisa-bahan", "Sisa Bahan", "/ruang/sisa", "N T D", "ruang"],
    // The written delegation of a treatment to a nurse (CLINICAL-31, 0231); a tab of Ruang, an item of its own for the facility head.
    ["pelimpahan", "Pelimpahan Tindakan", "/pelimpahan", "D FH N", "ruang"],
    // From when the branch uses the new consent text, and body photos for BC (P23, 0271).
    ["aturan-persetujuan", "Aturan Persetujuan", "/persetujuan-tindakan/aturan", "FH", "pelimpahan"],
    // Doctor or nurse of the visit's branch (DEC-065).
    ["persetujuan-tindakan", "Persetujuan Tindakan", "/persetujuan-tindakan", "D N"],
    ["permintaan-klinis", "Permintaan Klinis", "/permintaan", "D N T FH"],
  ]),
  group("kasir", "Kasir", "care", [
    ["kasir", "Kasir", "/kasir", "FO M O F AU"],
    ["jual-cepat", "Jual Cepat", "/kasir/jual-cepat", "FO M O F", "kasir"],
    ["tagihan-terbuka", "Tagihan Terbuka", "/kasir/terbuka", "FO M O F AU", "kasir"],
    // P07 (0262): what becomes of a booking DP when the ordinary road ends.
    ["dp-pasien", "DP Perlu Diputuskan", "/kasir/dp", "FO M O F AU", "kasir"],
    // P3B (0328): paid cosmetics handed over by the front office or the doctor, once the branch switched it on in Golongan Produk.
    ["serahkan-produk", "Serahkan Produk", "/apotek/produk", "FO D", "kasir"],
    ["paket-saldo", "Paket & Saldo", "/kasir/paket-saldo", "FO M O"],
    ["piutang", "Piutang & Refund", "/piutang", "FO O F M AU"],
    ["tutup-kasir", "Shift Kasir", "/kasir/tutup", "FO M O F AU"],
    // MF-3: the day of a branch as one text; also from the closed shift and both summaries.
    ["rekap-harian", "Rekap Harian", "/kasir/rekap", "FO M O F AU", "tutup-kasir"],
  ]),
  // Not part of a visit: what is reported, called back and logged. Below the till, so the day's work stands above it.
  group("mutu", "Keluhan & Logbook", "care", [
    // No therapist: 07 "Complaint tasks" gives the therapist "–" (DEC-066, FLAGGERS). The owner reads the service complaints (owner question 24, 0257).
    ["keluhan", "Keluhan", "/keluhan", "D N PH FH M FO CS BC O"],
    // The calls after a treatment (rulebook 139, 0258): the nurse, else the front office; the doctor decides about a patient nobody reaches.
    ["telepon-pasien", "Telepon Pasien", "/keluhan/telepon", "N D FH FO", "keluhan"],
    ["cek-online", "Cek Kondisi Online", "/cek-online", "D N FH FO M", "keluhan"], // VF-4 (0518): sent by patients from their own page
    // Every staff member reports incidents, within 2x24 hours (rule CLINICAL-28), and reads only its own reports; the facility head keeps the register.
    ["insiden", "Insiden Keselamatan Pasien", "/keluhan/insiden", "FH D N T PH BC M FO CS RO O AP F MK PU", "keluhan"],
    // The pharmacist: emergency kit and storage temperatures (CLINICAL-30, STOCK-24).
    ["logbook", "Logbook Alat, Sterilisasi & Limbah", "/logbook", "N M FH D T PH O AP AU"],
    // 0367: the card, the schedules and the reported problems of each device.
    ["kartu-alat", "Kartu Alat", "/logbook/alat", "N M FH D T PH O AP AU", "logbook"],
  ]),
  group("apotek", "Layanan & Stok", "goods", [
    // The pharmacist's work of the day first; no other role has these rows.
    ["siapkan", "Siapkan", "/apotek/siapkan", "PH"],
    ["pengembalian-bahan", "Pengembalian Bahan", "/apotek/pengembalian", "PH", "siapkan"],
    ["serahkan", "Serahkan", "/apotek/serahkan", "PH"],
    // P17 (0253): the rest and the repeats of a prescription; the cashier bills them at Jual Cepat.
    ["resep-berlanjut", "Resep Berlanjut", "/apotek/resep", "PH", "serahkan"],
    ["master-layanan", "Master Layanan", "/layanan", "AP O M FH PH"],
    // 0344: the researched clinical numbers, switched on by the responsible doctor of the branch.
    ["angka-awal", "Angka Awal Klinis", "/layanan/angka-awal", "FH", "master-layanan"],
    // DEC-138 (6) / B-06: the catalogue and branch prices (UX-25); every member reads it, Owner/Admin Pusat/Manager publish.
    ["katalog", "Produk & Bahan", "/katalog", "O AP M FH PH", "master-layanan"],
    ["templat-paket", "Templat Paket", "/layanan/paket", "AP O", "master-layanan"],
    // B-06: the price list of the desk and of the chat, for the roles without the catalogue row.
    ["daftar-harga", "Daftar Harga", "/katalog/harga", "FO CS BC"],
    ["promo-berlaku", "Promo Berlaku", "/katalog/promo", "FO CS BC", "daftar-harga"], // the codes that run today (q-market-2)
    ["kartu-stok", "Kartu Stok", "/stok/kartu", "PH PU AU"],
    ["master-item", "Master Item", "/stok/item", "PH PU AP", "kartu-stok peringatan-stok"],
    ["batch", "Batch & Kedaluwarsa", "/stok/batch", "PH", "kartu-stok"],
    // GAPS N08: the facility head answers for a recall; the pharmacist holds on Batch & Kedaluwarsa and keeps the letter here (P14, 0330).
    ["penarikan", "Penarikan Batch", "/stok/penarikan", "FH PH", "kartu-stok"],
    ["peringatan-stok", "Peringatan Stok", "/stok/peringatan", "PH PU M O AP AU", "kartu-stok"],
    // GF-3 (0496): a branch asks another branch or Pembelian for goods
    ["akan-habis", "Akan Habis", "/stok/akan-habis", "PH PU M O AP AU", "kartu-stok peringatan-stok"], // GF-5
    ["stok-lambat", "Lambat & Hampir Kedaluwarsa", "/stok/lambat", "PH PU M O AP AU", "kartu-stok peringatan-stok"], // GF-8
    ["permintaan-barang", "Permintaan Barang", "/stok/permintaan", "PH M PU AP O", "kartu-stok peringatan-stok"],
    ["racik-persediaan", "Racik Persediaan", "/stok/racik", "PH O AP M AU", "kartu-stok peringatan-stok"], // GF-10 (0548), off until the owner switches it on
    ["nilai-stok", "Nilai Stok", "/stok/nilai", "O F PU M AP AU", "kartu-stok peringatan-stok"],
    // P17 (0253): the group of each product, and the date from which an incomplete one is not sold. P3B, P18 (0328): the facility head decides where no pharmacist works.
    ["golongan-produk", "Golongan Produk", "/stok/golongan", "PH O FH", "kartu-stok peringatan-stok penarikan"],
    ["opname", "Hitung Stok (Opname)", "/stok/opname", "PH M", "kartu-stok peringatan-stok"],
    ["depot", "Gudang & Depot", "/stok/depot", "PH PU", "kartu-stok"],
    ["pemusnahan", "Pemusnahan", "/stok/pemusnahan", "PH O", "kartu-stok peringatan-stok"],
    // P03 (rulebook 26): testers and sachets, who used them, per month.
    ["sampel", "Sampel", "/stok/sampel", "PH O M AU", "kartu-stok peringatan-stok"],
    // Penerimaan is the second half of this page (its own address, a segment inside it).
    ["po", "Order Pembelian (PO) & Penerimaan", "/pembelian/po", "PU PH M", undefined, ["/pembelian/penerimaan"]],
    // 0247: the manager of the sending branch or the owner decides what did not arrive.
    ["transfer", "Transfer Antar Cabang", "/pembelian/transfer", "PU PH M O", "po peringatan-stok"],
    ["retur", "Retur ke Pemasok", "/pembelian/retur", "PU PH", "po"],
    ["pemasok", "Pemasok", "/pembelian/pemasok", "PU PH", "po"],
    ["utang-pemasok", "Utang Pemasok", "/pembelian/utang", "PU F", "po"],
  ]),
  group("marketing", "Pesan & Marketing", "goods", [
    ["pesan", "Pesan", "/pesan", "CS FO BC M O"],
    ["lead", "Lead & Pipeline", "/lead", "CS BC MK M O"],
    ["rekap-lead", "Rekap Hari Ini", "/lead/rekap", "CS BC M O", "lead"], // 0366
    ["survei", "Survei Kepuasan & Ulasan", "/lead/survei", "M MK", "lead"],
    ["tindak-lanjut", "Tindak Lanjut", "/lead/tindak-lanjut", "CS BC M", undefined, ["/lead?segmen=tindak-lanjut"]],
    ["otomasi", "Otomasi, Pengingat & Aftercare", "/otomasi", "AP MK FH M CS O"],
    ["templat-wa", "Templat WhatsApp", "/pesan/templat", "AP MK", "otomasi"],
    // Admin Pusat has no Pesan: the pages beside its inbox stand here. The other roles find them as tabs of Pesan (pesan/labels.ts).
    ["balasan-cepat", "Balasan Cepat", "/pesan/balasan", "AP", "otomasi"],
    ["whatsapp", "WhatsApp", "/pesan/nomor", "AP", "otomasi"],
    ["kampanye", "Kampanye & Segmen", "/kampanye", "MK O AP"],
    ["kode-promo", "Kode Promo & Voucher", "/situs/promo", "MK AP O", "kampanye"],
    ["program-member", "Program Member", "/katalog/member", "O AP MK", "kampanye kode-promo"], // MF-5
    ["voucher-platform", "Voucher Platform", "/katalog/voucher-platform", "O AP MK", "kampanye kode-promo"], // MF-6
    // The facility head reviews the treatment copy of the site (07 "Public site & promos"), nothing else.
    ["situs", "Situs Klinik", "/situs", "MK AP O FH"],
  ]),
  group("keuangan", "Keuangan", "office", [
    ["ringkasan-keuangan", "Ringkasan Keuangan", "/keuangan/ringkasan", "F O"],
    ["mutasi", "Mutasi Pembayaran", "/keuangan/mutasi", "F", "ringkasan-keuangan"],
    ["mesin-pembayaran", "Mesin EDC & QRIS", "/keuangan/mesin", "F O M", "ringkasan-keuangan biaya"], // MF-7 (0538)
    ["kewajiban", "Piutang & Kewajiban Layanan", "/keuangan/kewajiban", "F O"],
    ["nilai-alat", "Harga & Cicilan Alat", "/keuangan/alat", "F O", "kewajiban"], // GF-6
    ["rekonsiliasi", "Rekonsiliasi", "/keuangan/rekon", "F"],
    ["saldo-bank", "Saldo Bank", "/keuangan/rekon/bank", "F O AU", "rekonsiliasi ringkasan-keuangan biaya"],
    ["biaya", "Biaya Operasional & Kas Kecil", "/keuangan/biaya", "F M O AU"],
    ["biaya-rutin", "Biaya Rutin", "/keuangan/biaya-rutin", "F M O AU", "biaya ringkasan-keuangan kas-kecil"],
    ["kas-kecil", "Kas Kecil", "/keuangan/kas-kecil", "F M O AU", "biaya ringkasan-keuangan"],
    ["pajak", "Pajak", "/keuangan/pajak", "F"],
    ["buku-besar", "Jurnal & Buku Besar", "/keuangan/buku-besar", "F O AU"],
    ["tutup-bulan", "Tutup Bulan", "/keuangan/tutup-bulan", "F O", "buku-besar"],
    ["ekspor-keuangan", "Ekspor", "/keuangan/ekspor", "F", "buku-besar"],
    ["nomor-akun", "Nomor Akun Akuntan", "/keuangan/ekspor/nomor-akun", "F O", "buku-besar ekspor-keuangan"], // MF-9 (0562)
    ["rekap-komisi", "Rekap Komisi", "/komisi", "O F"],
    ["rekap-bayaran", "Rekap Bayaran", "/staf/bayaran", "O F", "rekap-komisi"], // PF-2 (0500)
    ["aturan-komisi", "Aturan Komisi", "/komisi/aturan", "O F M", "rekap-komisi"],
    ["pelaksana-komisi", "Koreksi Pelaksana", "/komisi/pelaksana", "F M", "rekap-komisi aturan-komisi"],
    ["tanya-komisi", "Pertanyaan Komisi", "/komisi/pertanyaan", "O F M", "rekap-komisi aturan-komisi"], // MF-4 (0511)
  ]),
  group("laporan", "Laporan & Audit", "office", [
    // The list page: exactly the reports below that the role has.
    ["laporan", "Laporan", "/laporan", "O F M MK CS PH PU AU"],
    ["laporan-penjualan", "Laporan Penjualan & Uang", "/laporan/penjualan", "O F M", "laporan"],
    ["laba-cabang", "Laba per Cabang", "/laporan/laba-cabang", "O F AU", "laporan"], // PF-4
    ["laporan-perawatan", "Laporan Perawatan", "/laporan/perawatan", "O F M", "laporan"], // F: MF-9, sums only (no patient is in it)
    ["laporan-pasien", "Laporan Pasien", "/laporan/pasien", "O MK", "laporan"],
    ["pasien-hilang", "Pasien yang Hilang", "/laporan/pasien-hilang", "O M CS", "laporan laporan-pasien"], // PF-6
    ["laporan-paket", "Laporan Paket", "/laporan/paket", "O M", "laporan"], // PF-8
    ["laporan-staf", "Laporan Staf", "/laporan/staf", "O M", "laporan"],
    ["laporan-operasional", "Laporan Operasional", "/laporan/operasional", "O M", "laporan"],
    ["laporan-stok", "Laporan Stok", "/laporan/stok", "O F PH PU AU", "laporan"],
    ["laporan-pemakaian", "Pemakaian Bahan", "/laporan/stok/pemakaian", "O F M PH PU AU", "laporan"], // GF-4
    ["laporan-marketing", "Laporan Marketing", "/laporan/marketing", "O MK CS", "laporan"],
    ["laporan-audit", "Laporan Audit", "/laporan/audit", "AU O", "laporan"],
    ["laporan-gratis", "Tindakan & Produk Gratis", "/laporan/gratis", "O AU", "laporan"], // P06
    ["atribusi", "Atribusi & Sumber Rujukan", "/laporan/atribusi", "MK O", "laporan"],
    ["laporan-terjadwal", "Kirim Laporan Terjadwal", "/laporan/terjadwal", "O", "laporan"],
    ["kamus-kpi", "Kamus KPI", "/laporan/kamus-kpi", "O F M MK CS PH PU AU", "laporan"],
    ["audit-internal", "Audit Internal", "/audit/internal", "AU O"],
    ["log-audit", "Log Audit", "/audit", "O FH RO AU", "audit-internal"],
    // ACCESS-01: the monthly look of the facility head at who opened a record.
    ["pemeriksaan-akses", "Pemeriksaan Akses Rekam Medis", "/audit/pemeriksaan-akses", "FH", "log-audit", ["/audit/kebijakan-akses"]],
    ["privasi", "Privasi & Persetujuan", "/privasi", "O"],
    ["permintaan-data", "Permintaan Data", "/privasi/permintaan", "O", "privasi", ["/privasi/calon-pasien"]], // patients and people who are no patient in one list
    ["kebijakan-data", "Kebijakan Penyimpanan Data", "/privasi/kebijakan", "O", "privasi"],
    ["ekspor-data", "Ekspor Data Klinik", "/ekspor", "O", "privasi"],
    ["status-backup", "Status Backup", "/ekspor/backup", "O", "privasi"],
    ["kepatuhan", "Kepatuhan & Pendapat Ahli", "/kepatuhan", "O FH F AP AU"],
    ["dokumen-cabang", "Dokumen Cabang", "/kepatuhan/dokumen", "O FH AP AU", "kepatuhan"],
    // 0397: the four national quality indicators, and the totals a clinic copies into the forms of its offices. The manager has no Kepatuhan and finds them as items of the sidebar.
    ["mutu-layanan", "Mutu Layanan", "/kepatuhan/mutu", "FH M O AP AU", "kepatuhan"],
    ["rekap-dinas", "Rekap untuk Dinas", "/kepatuhan/rekap", "FH RO M O AP AU", "kepatuhan"],
    // The doctor gets her own row back (add D) on the day sending is on (lib/sending.ts): until then every line of it says "Antre". The page stays open to her; sending.test.ts holds the two together.
    ["satusehat", "SATUSEHAT", "/satusehat", "O AP M FH RO", "kepatuhan"], // manager and records officer have no Kepatuhan and find it as an item
    // 19 §2.15 "Email & Google Business" has no page yet (owner decision H vs S pending, t130): no menu row leads to a 404 (HYG-AUDIT-49).
  ]),
  // §2.17: one page per §5 group, for exactly the roles that change or draft a SET row in it:
  // the settings registry (owner on every row but SET-48; the pharmacist drafts SET-48). The
  // page gate (pengaturan/data.ts groupsFor) reads the registry; tests/ui/nav-sweep.spec.ts
  // fails when a row here differs from it. Kept as text so the shell bundle stays registry-free.
  group("staf", "Staf & Pengaturan", "office", [
    ["data-staf", "Data Staf", "/staf", "O AP FH M"],
    ["undangan", "Undangan", "/staf?segmen=undangan", "O AP", "data-staf", ["/staf?segmen=undangan"]],
    // Competence letters, practice places, one head at two branches (CLINICAL-32, 33; 0231).
    ["kompetensi", "Surat Kompetensi Dokter", "/staf/kompetensi", "O AP FH", "data-staf"],
    ["target-staf", "Target & Scorecard Staf", "/staf/target", "O M", "data-staf"],
    ["pengguna-akses", "Pengguna & Akses", "/pengguna-akses", "O AP", "data-staf"],
    ["jadwal-praktik", "Jadwal Praktik", "/jadwal-staf", "O AP M"],
    // PF-1 (0480): the day for who leads the branch; the month also for finance, whose own item it is.
    ["kehadiran", "Kehadiran", "/staf/kehadiran", "O AP M", "jadwal-praktik"],
    ["rekap-kehadiran", "Rekap Kehadiran", "/staf/kehadiran/rekap", "O AP M F", "jadwal-praktik"],
    // The list page: exactly the settings pages below that the role has.
    ["pengaturan", "Pengaturan", "/pengaturan", "O AP M FH PH"],
    ["set-klinik", "Klinik & Cabang", "/pengaturan/klinik", "O AP M", "pengaturan"],
    ["set-layanan", "Layanan & Harga", "/pengaturan/layanan", "O AP", "pengaturan"],
    ["set-uang", "Uang & Kasir", "/pengaturan/uang", "O AP", "pengaturan"],
    ["set-pajak", "Pajak", "/pengaturan/pajak", "O", "pengaturan"],
    ["set-jadwal", "Jadwal & Booking", "/pengaturan/jadwal", "O AP M", "pengaturan"],
    ["set-antrean", "Antrean", "/pengaturan/antrean", "O M", "pengaturan"],
    ["set-komunikasi", "Komunikasi & Otomasi", "/pengaturan/komunikasi", "O AP", "pengaturan"],
    ["set-crm", "CRM", "/pengaturan/crm", "O AP", "pengaturan"],
    ["set-komisi", "Komisi", "/pengaturan/komisi", "O AP", "pengaturan"],
    ["set-stok", "Stok", "/pengaturan/stok", "O M PH", "pengaturan"],
    ["set-klinis", "Klinis", "/pengaturan/klinis", "O FH PH", "pengaturan"],
    ["set-dokumen", "Dokumen", "/pengaturan/dokumen", "O AP FH", "pengaturan"],
    ["set-akses", "Pengguna & Akses", "/pengaturan/akses", "O AP", "pengaturan"],
    ["set-privasi", "Privasi", "/pengaturan/privasi", "O", "pengaturan"],
    ["set-situs", "Situs Klinik", "/pengaturan/situs", "O AP", "pengaturan"],
    ["set-laporan", "Laporan", "/pengaturan/laporan", "O", "pengaturan"],
    ["jam-operasional", "Jam Operasional & Libur", "/pengaturan/cabang/jam", "O AP M", "pengaturan"],
    ["ruang-alat", "Ruang, Bed & Alat", "/pengaturan/cabang/ruang", "O AP M", "pengaturan"],
    ["pembayaran", "Pembayaran", "/kasir/pengaturan-bayar", "O", "pengaturan"],
    ["matriks-persetujuan", "Matriks Persetujuan", "/persetujuan/matriks", "O AP", "pengaturan"],
    ["halaman-masuk", "Halaman Masuk", "/pengaturan/halaman-masuk", "O", "pengaturan"], // 0647
  ]),
];

// The two parents that open a list of their pages instead of a tab bar.
export const LIST_PAGES: ReadonlySet<string> = new Set(["laporan", "pengaturan"]);

// Entries whose address only sends the user on to the parent itself (one board, T-047 open point 4): found by name, never a tab, which
// would lead to the page it stands on.
const SAME_PAGE: ReadonlySet<string> = new Set(["papan-klinik", "check-in"]);

// Queues that stay a sidebar item of their own for the role that works them, although their parent is in its menu.
const OWN_ITEM: Record<string, readonly Role[]> = {
  "booking-online": ["fo_cashier", "central_cs"],
  antrean: ["fo_cashier", "manager"],
  "salinan-rm": ["records_officer"], // where the records officer starts
  "telepon-pasien": ["nurse"], // the calls after a treatment are the nurse's own work of the day (rulebook 139)
};

// Shorter names: `item` in the sidebar, `tab` in the tab bar of the parent. The page keeps its own name everywhere else.
const SHORT: Record<string, { item?: string; tab?: string }> = {
  "ringkasan-owner": { item: "Ringkasan", tab: "Ringkasan" },
  "ringkasan-ap": { item: "Ringkasan", tab: "Ringkasan" },
  "ringkasan-cabang": { item: "Ringkasan" },
  "ringkasan-cs": { item: "Ringkasan" },
  "ringkasan-klinis": { item: "Ringkasan" },
  "ringkasan-marketing": { item: "Ringkasan" },
  "ringkasan-apotek": { item: "Ringkasan" },
  "ringkasan-pembelian": { item: "Ringkasan" },
  "ringkasan-audit": { item: "Ringkasan" },
  kalender: { item: "Jadwal" },
  // nine tabs in one row from 1440 px on
  "daftar-reservasi": { tab: "Reservasi" },
  "booking-online": { tab: "Booking Online" },
  "jadwal-dokter": { tab: "Dokter" },
  "janji-terdampak": { tab: "Terdampak" },
  "permintaan-kontrol": { tab: "Kontrol" },
  "daftar-pasien": { item: "Pasien" },
  ruang: { item: "Ruang Tindakan" },
  keluhan: { item: "Keluhan & Insiden" },
  insiden: { item: "Insiden", tab: "Insiden" },
  logbook: { item: "Logbook Alat & Limbah" },
  pelimpahan: { tab: "Pelimpahan" },
  kompetensi: { tab: "Surat Kompetensi" },
  kasir: { tab: "Siap Ditagih" },
  "master-layanan": { item: "Layanan & Harga" },
  "daftar-harga": { item: "Harga & Promo" },
  siapkan: { item: "Siapkan Obat & Bahan", tab: "Siapkan" },
  serahkan: { item: "Serahkan Obat & Produk", tab: "Serahkan" },
  "kartu-stok": { item: "Stok" },
  "peringatan-stok": { item: "Stok" }, // the role without Kartu Stok finds its stock pages under the same name
  opname: { tab: "Hitung Stok" },
  po: { item: "Pembelian", tab: "PO & Penerimaan" },
  transfer: { tab: "Transfer" },
  retur: { tab: "Retur" },
  lead: { item: "Lead", tab: "Lead" },
  survei: { tab: "Survei & Ulasan" },
  otomasi: { item: "Pengingat & Aftercare", tab: "Pengingat & Aftercare" },
  whatsapp: { item: "Nomor WhatsApp", tab: "Nomor WhatsApp" },
  kampanye: { item: "Kampanye & Promo", tab: "Kampanye" },
  "ringkasan-keuangan": { tab: "Ringkasan" },
  kewajiban: { item: "Piutang & Kewajiban" },
  biaya: { item: "Biaya & Kas Kecil", tab: "Biaya Operasional" },
  "buku-besar": { item: "Buku Besar", tab: "Buku Besar" },
  "rekap-komisi": { item: "Komisi", tab: "Rekap" },
  "audit-internal": { item: "Audit" },
  "pemeriksaan-akses": { tab: "Pemeriksaan Akses" },
  privasi: { item: "Privasi & Data", tab: "Privasi" },
  kepatuhan: { item: "Kepatuhan" },
  "data-staf": { item: "Staf" },
  "target-staf": { tab: "Target & Scorecard" },
};
/** The name a page has in the sidebar: where somebody is told what to look for there. */
export const sidebarName = (p: Pick<NavPage, "id" | "label">) => SHORT[p.id]?.item ?? p.label;

// §2.16 Saya: every role; commission/target only for roles with "Own commission &
// target" in 07; vendor access for Owner (Admin Pusat read). Ganti Peran, Ganti Cabang
// and Ganti Klinik appear only when there is something to switch to (17 Navigation;
// sayaFor's options); Keluar is a control, not a page (shell.tsx).
const ALL = Object.keys(ABBR).join(" ");
const OWN = "M FO CS BC D N T PH";
export const SAYA: readonly NavPage[] = (
  [
    ["ganti-peran", "Ganti Peran", "/saya/peran", ALL],
    ["ganti-cabang", "Ganti Cabang", "/saya/cabang", ALL],
    ["ganti-klinik", "Ganti Klinik", "/saya/klinik", ALL],
    ["keamanan", "Profil & Keamanan", "/saya/keamanan", ALL],
    ["komisi-saya", "Komisi Saya", "/saya/komisi", OWN],
    ["target-saya", "Target Saya", "/saya/target", OWN],
    ["jadwal-saya", "Jadwal Saya", "/saya/jadwal", ALL],
    ["kehadiran-saya", "Kehadiran Saya", "/saya/kehadiran", ALL],
    ["bayaran-saya", "Bayaran Saya", "/saya/bayaran", ALL],
    ["permintaan-saya", "Permintaan Saya", "/saya/permintaan", ALL],
    ["notifikasi", "Notifikasi", "/saya/notifikasi", ALL],
    ["tampilan", "Tampilan", "/saya/tampilan", ALL],
    ["akses-vendor", "Akses KlinikMu", "/saya/akses-vendor", "O AP AU"],
    // Once a month, and a notice opens it: beside the other page about the vendor, not in the daily menu (AU-people-settings-35).
    ["tagihan-server", "Tagihan Server", "/saya/tagihan-server", "O F AP AU"],
    ["bantuan", "Bantuan", "/saya/bantuan", ALL],
  ] as Row[]
).map(page);

// §2.18 phone tabs (4 + Menu) and landing page per role; ids refer to NAV or SAYA.
const TABS: Record<Role, [label: string, id: string][]> = {
  owner: [["Ringkasan", "ringkasan-owner"], ["Cabang", "ringkasan-cabang"], ["Persetujuan", "persetujuan"], ["Keuangan", "ringkasan-keuangan"]],
  admin_pusat: [["Ringkasan", "ringkasan-ap"], ["Pengaturan", "pengaturan"], ["Layanan", "master-layanan"], ["Staf", "data-staf"]],
  manager: [["Ringkasan", "ringkasan-cabang"], ["Hari Ini", "hari-ini"], ["Jadwal", "kalender"], ["Persetujuan", "persetujuan"]],
  facility_head: [["Ringkasan", "ringkasan-klinis"], ["Persetujuan", "persetujuan"], ["Keluhan", "keluhan"], ["Audit", "log-audit"]],
  records_officer: [["Salinan", "salinan-rm"], ["Pasien", "daftar-pasien"], ["Audit", "log-audit"], ["SATUSEHAT", "satusehat"]],
  fo_cashier: [["Hari Ini", "hari-ini"], ["Jadwal", "kalender"], ["Kasir", "kasir"], ["Pesan", "pesan"]],
  central_cs: [["Pesan", "pesan"], ["Lead", "lead"], ["Jadwal", "kalender"], ["Tindak Lanjut", "tindak-lanjut"]],
  bc: [["Pasienku", "pasienku"], ["Pendampingan", "pendampingan"], ["Tindak Lanjut", "tindak-lanjut"], ["Pesan", "pesan"]],
  doctor: [["Antrean", "antrean-dokter"], ["Jadwal", "kalender"], ["Pasien", "daftar-pasien"], ["Permintaan", "permintaan-klinis"]],
  nurse: [["Ruang", "ruang"], ["Jadwal", "kalender"], ["Pasien", "daftar-pasien"], ["Permintaan", "permintaan-klinis"]],
  // The therapist has no complaint tasks (07 "–", DEC-066): its third tab is its own commission.
  therapist: [["Ruang", "ruang"], ["Permintaan", "permintaan-klinis"], ["Komisi", "komisi-saya"], ["Jadwal", "kalender"]],
  pharmacist: [["Ringkasan", "ringkasan-apotek"], ["Siapkan", "siapkan"], ["Serahkan", "serahkan"], ["Stok", "master-item"]],
  finance: [["Keuangan", "ringkasan-keuangan"], ["Komisi", "rekap-komisi"], ["Laporan", "laporan-penjualan"], ["Pajak", "pajak"]],
  marketing: [["Situs", "situs"], ["Lead", "lead"], ["Promo", "kode-promo"], ["Laporan", "laporan-marketing"]],
  purchasing: [["Stok", "master-item"], ["Pembelian", "po"], ["Transfer", "transfer"], ["Utang", "utang-pemasok"]],
  auditor: [["Audit", "audit-internal"], ["Laporan", "laporan-audit"], ["Log", "log-audit"], ["Stok", "kartu-stok"]],
};

const LANDING: Record<Role, string> = {
  owner: "ringkasan-owner",
  admin_pusat: "ringkasan-ap",
  manager: "ringkasan-cabang",
  facility_head: "ringkasan-klinis",
  records_officer: "salinan-rm", // the late corrections it once approved ended with 0169
  fo_cashier: "hari-ini",
  central_cs: "ringkasan-cs",
  bc: "pasienku",
  doctor: "antrean-dokter",
  nurse: "ruang",
  therapist: "ruang",
  pharmacist: "ringkasan-apotek",
  finance: "ringkasan-keuangan",
  marketing: "ringkasan-marketing",
  purchasing: "ringkasan-pembelian",
  auditor: "ringkasan-audit",
};

const BY_ID = new Map<string, NavPage>([...NAV.flatMap((g) => g.pages), ...SAYA].map((p) => [p.id, p]));

export type Tab = { id: string; label: string; href: string; group: string };

// Pages that compare branches or move goods between them. A clinic with one active branch does not see them as a tab, on the phone bar or in
// the search; the address stays, and a second branch brings them back (AU-goods-21).
const FOR_TWO: Record<string, readonly Role[]> = {
  "ringkasan-cabang": ["owner"], // Perbandingan Cabang; for the manager it is the home, for Admin Pusat the data of the branch
  transfer: ["purchasing", "pharmacist", "manager", "owner"],
};
export const forTwoBranches = (role: Role, id: string): boolean => FOR_TWO[id]?.includes(role) ?? false;
const INSTEAD: Record<string, [label: string, id: string]> = { "ringkasan-cabang": ["Laporan", "laporan"], transfer: ["Pemasok", "pemasok"] };

// The one current page for a location: the longest matching path among the role's pages
// (ties: first in menu order). A page's
// `match` entries count too; one with a query pair matches only when the location carries
// that pair, and then beats every path-only match ("/lead?segmen=tindak-lanjut" is Tindak
// Lanjut, not Lead & Pipeline). The href itself matches on its path.
export function currentPageId(path: string, pages: readonly NavPage[], query?: URLSearchParams): string | undefined {
  let best: { id: string; score: number } | undefined;
  for (const p of pages) {
    for (const [i, loc] of [p.href.split("?")[0], ...(p.match ?? [])].entries()) {
      const [base, q] = loc.split("?");
      if (path !== base && !path.startsWith(`${base}/`)) continue;
      const pair = i > 0 && q ? [...new URLSearchParams(q)] : [];
      if (!pair.every(([k, v]) => query?.get(k) === v)) continue;
      const score = (pair.length ? 10_000 : 0) + base.length;
      if (!best || score > best.score) best = { id: p.id, score };
    }
  }
  return best?.id;
}

// Entries whose route sends a role on to another page (ringkasan/cabang/load.ts ROUTE_FOR):
// for that role the entry stays the current page at the target (UI-11), so the Owner's "Cabang" tab stays lit
// where it lands. `tab` names what the role finds there. Admin Pusat lands on Data Cabang, a page of Pengaturan: it is marked there and is no tab of Ringkasan.
const ROUTED: Partial<Record<Role, Record<string, { to: string; tab: string }>>> = {
  owner: { "ringkasan-cabang": { to: "/ringkasan/owner/cabang", tab: "Perbandingan Cabang" } },
};

// The role's menu: groups with at least one page the role may use, pages filtered.
export function menuFor(role: Role): NavGroup[] {
  const routed = ROUTED[role] ?? {};
  return NAV.map((g) => ({
    ...g,
    pages: g.pages
      .filter((p) => p.roles.includes(role))
      .map((p) => (routed[p.id] ? { ...p, match: [...(p.match ?? []), routed[p.id].to] } : p)),
  })).filter((g) => g.pages.length > 0);
}

// The parent of a page among the pages a role has (a page and its parent are always in one group).
const parentIn = (pages: readonly NavPage[], p: NavPage) => p.parent?.find((id) => pages.some((x) => x.id === id));
const ownItem = (role: Role, id: string) => OWN_ITEM[id]?.includes(role) ?? false;

// Stok opens on what is left (Master Item) where the role has that page, not on the movements of one item (AU-goods-9).
// Privasi & Data opens on the requests that wait, not on the texts of the consents (AU-people-settings-32).
const OPENS: Record<string, string> = { "kartu-stok": "master-item", privasi: "permintaan-data" };

// One sidebar item: `pages` are the pages it stands for (itself first), so it is the current item on any of them.
export type MenuItem = { id: string; label: string; href: string; pages: readonly NavPage[] };
// `label` is null for a group without a heading: the top one, and a group with a single item for this role.
export type MenuGroup = { id: string; label: string | null; subject: Subject; items: readonly MenuItem[] };

// The sidebar of a role: every page of menuFor exactly once, as an item or under one (19 §2.0). The page a role starts on stands first:
// one that lives in a working group (Hari Ini, Antrean Dokter, Ringkasan Keuangan) is lifted out of it, with its tabs.
export function sidebarFor(role: Role): MenuGroup[] {
  const groups = groupsFor(role);
  const from = groups.find((g) => g.id !== "dashboard" && g.items.some((i) => i.id === LANDING[role]));
  if (!from) return groups;
  const home = from.items.find((i) => i.id === LANDING[role])!;
  const items = from.items.filter((i) => i !== home);
  const rest = groups.flatMap((g) => (g !== from ? [g] : items.length === 0 ? [] : [{ ...g, label: items.length === 1 ? null : g.label, items }]));
  return [{ id: "home", label: null, subject: from.subject, items: [home] }, ...rest];
}

function groupsFor(role: Role): MenuGroup[] {
  return menuFor(role).map((g) => {
    const under = (p: NavPage) => (ownItem(role, p.id) ? undefined : parentIn(g.pages, p));
    const items = g.pages
      .filter((p) => !under(p))
      .map((p) => {
        const pages = [p, ...g.pages.filter((c) => under(c) === p.id)];
        return { id: p.id, label: sidebarName(p), href: pages.find((x) => x.id === OPENS[p.id])?.href ?? p.href, pages };
      });
    return { id: g.id, label: g.id === "dashboard" || items.length === 1 ? null : g.label, subject: g.subject, items };
  });
}

// The label above a run of groups in the sidebar and the phone Menu: presentation only, it names no page and grants nothing. The order of NAV
// stays; a role sees the labels it has rows under.
const SECTION: Record<string, string> = {
  home: "Utama", dashboard: "Utama", "front-office": "Pelayanan", klinis: "Pelayanan", kasir: "Pelayanan", mutu: "Pelayanan", apotek: "Operasional", marketing: "Operasional",
  keuangan: "Pengelolaan", laporan: "Pengelolaan", staf: "Pengelolaan",
};
// A short menu shows all its pages at once, so nobody at the desk or in a room opens a group first; a long one opens the group it is in.
export const isShortMenu = (groups: readonly MenuGroup[]) => groups.reduce((n, g) => n + g.items.length, 0) <= 12;
export type MenuSection = { label: string; groups: MenuGroup[] };
export function sectionsOf(groups: readonly MenuGroup[]): MenuSection[] {
  const out: MenuSection[] = [];
  for (const g of groups) {
    const last = out.at(-1);
    if (last?.label === SECTION[g.id]) last.groups.push(g);
    else out.push({ label: SECTION[g.id], groups: [g] });
  }
  return out;
}

// Pages without a menu entry, each under the entry it belongs to. The breadcrumb, the lit sidebar item (placeOf) and mayOpen read this: it is
// no menu row and grants nothing.
export const BELOW: readonly NavPage[] = (
  [
    ["/ringkasan/owner/cabang", "Perbandingan Cabang", "ringkasan-cabang"],
    ["/jadwal/baru", "Janji Baru", "kalender"],
    ["/jadwal/kontrol/gratis", "Kontrol Gratis", "kalender"],
    ["/pengaturan/cabang", "Data Cabang", "pengaturan"],
    ["/stok", "Stok", "kartu-stok"],
    ["/stok/impor", "Impor Stok Awal", "master-item"],
    ["/pembelian", "Pembelian", "po"],
    ["/pesan/balasan", "Balasan Cepat", "pesan"],
    ["/templat", "Dokumen", "surat"],
    ["/templat/surat/baru", "Buat Surat", "surat"],
    ["/templat/dokumen", "Templat Dokumen", "set-dokumen"],
    ["/simulasi", "Simulasi Pembayaran", "kasir"],
    ["/daftar-cadangan", "Cetak Daftar Cadangan", "antrean-dokter", "ruang", "siapkan"], // 0448: exactly the roles that read allergies and medicines
    ["/kasir/paket-saldo/belum-dijadwalkan", "Belum Dijadwalkan", "paket-saldo", "tindak-lanjut"], // the BC and Central CS come from Tindak Lanjut
    ["/audit/kebijakan-akses", "Kebijakan Akses Rekam Medis", "pemeriksaan-akses"],
    ["/saya", "Saya", "saya"],
    ["/saya/mulai", "Mulai di Sini", "keamanan"], // the first minute after an invitation; for every role
    ["/saya/uji-kamera", "Uji Kamera", "keamanan"], // the camera test: "not found" outside staging and local runs (lib/camera-test.ts)
  ] as const
).map(([href, label, ...parent]) => ({ id: href, label, href, roles: [], parent }));

// Where a location is for a role: `current` is the menu entry to mark (the page, else the one it belongs to), `crumb` names the page as it
// is, also when the role has no menu entry for it (a refused page, a filtered Saya page). `saya` is the role's own Saya list (sayaFor).
export type Place = { current?: string; crumb: { group: string; page: string } | null };
export function placeOf(role: Role, path: string, saya: readonly NavPage[], query?: URLSearchParams): Place {
  const mine = [...menuFor(role).flatMap((g) => g.pages), ...saya];
  const every = [...BELOW, ...mine, ...NAV.flatMap((g) => g.pages), ...SAYA];
  const page = every.find((p) => p.id === currentPageId(path, every, query));
  const own = currentPageId(path, mine, query) ?? page?.parent?.find((id) => mine.some((p) => p.id === id));
  // Neither the page nor its parent is in the menu (the Owner on Kartu Stok or Master Item): the entry of the pages beside it is marked,
  // whose tabs the page shows. The breadcrumb keeps the name of the area.
  // Where one of them is an own item of the role (the records officer starts on Salinan Rekam Medis), it is that one.
  const near = own || !page ? [] : mine.filter((p) => p.parent?.some((id) => id === page.id || page.parent?.includes(id)));
  const beside = (near.find((p) => ownItem(role, p.id)) ?? near[0])?.id;
  const current = own ?? beside;
  if (!page) return { current, crumb: null };
  const item = sidebarFor(role).flatMap((g) => g.items).find((i) => i.pages.some((p) => p.id === own));
  const home = groupOf(BELOW.includes(page) ? page.parent![0] : page.id);
  const group = item?.label ?? NAV.find((g) => g.id === home)?.label ?? "Saya";
  return { current, crumb: { group: page.label.startsWith(group) ? "" : group, page: page.label } };
}

// The pages a list page lists for a role, in menu order (/laporan, /pengaturan).
export function listedUnder(role: Role, parent: string): NavPage[] {
  return menuFor(role).flatMap((g) => g.pages.filter((p) => parentIn(g.pages, p) === parent));
}

// The tab bar of a page for a role: the parent and every page under it the role has, a queue with its own sidebar item
// included (one tap from the calendar on a phone). None for a page alone, and none for the pages of a list page.
// `branches`: the active branches of the clinic, where the caller knows them.
export function pageTabsFor(role: Role, id: string | undefined, branches = 2): { id: string; label: string; href: string }[] {
  const g = menuFor(role).find((x) => x.pages.some((p) => p.id === id));
  const page = g?.pages.find((p) => p.id === id);
  if (!g || !page) return [];
  const top = parentIn(g.pages, page) ?? page.id;
  if (LIST_PAGES.has(top)) return [];
  const pages = [...g.pages.filter((p) => p.id === top), ...g.pages.filter((p) => parentIn(g.pages, p) === top && !SAME_PAGE.has(p.id) && !(role === "admin_pusat" && p.id === "ringkasan-cabang") && !(branches < 2 && forTwoBranches(role, p.id)))];
  return pages.length < 2 ? [] : pages.map((p) => ({ id: p.id, label: ROUTED[role]?.[p.id]?.tab ?? SHORT[p.id]?.tab ?? p.label, href: p.href }));
}

// Whether a location is the page's own address (a tab bar belongs there, not on a record or a form below it).
export const isAddressOf = (p: NavPage, path: string) => [p.href, ...(p.match ?? [])].some((loc) => loc.split("?")[0] === path);

// A page's own segment bar next to the tab bar: without the segments that are other tabs of that bar, and empty when only
// the current one is left. A role that reaches the page outside its menu has no tab bar and keeps every segment.
export function besideTabs<T extends { href: string }>(role: string, id: string, segments: readonly T[]): T[] {
  const tabs = new Set(pageTabsFor(role as Role, id).map((t) => t.id).filter((t) => t !== id));
  const others = new Set(NAV.flatMap((g) => g.pages).filter((p) => tabs.has(p.id)).flatMap((p) => [p.href, ...(p.match ?? [])]));
  if (others.size === 0) return [...segments];
  const address = (href: string) => {
    const [path, q] = href.split("?");
    const rest = new URLSearchParams(q);
    rest.delete("cabang");
    return rest.size ? `${path}?${rest}` : path;
  };
  const left = segments.filter((s) => !others.has(address(s.href)));
  return left.length > 1 ? left : [];
}

export type SwitchOptions = { roles: boolean; branches: boolean; clinics: boolean };
const ALL_SWITCHES: SwitchOptions = { roles: true, branches: true, clinics: true };

export function sayaFor(role: Role, can: SwitchOptions = ALL_SWITCHES): NavPage[] {
  return SAYA.filter(
    (p) =>
      p.roles.includes(role) &&
      (p.id !== "ganti-peran" || can.roles) &&
      (p.id !== "ganti-cabang" || can.branches) &&
      (p.id !== "ganti-klinik" || can.clinics),
  );
}

const groupOf = (id: string) => NAV.find((g) => g.pages.some((p) => p.id === id))?.id ?? "saya";
// Pages whose own area icon (components/art/icons.tsx AREA_ICON) says more than their group's: on a phone tab (H-19: no icon twice in one
// tab bar) and on a sidebar item that stands without a heading.
const AREA: Record<string, string> = {
  kalender: "jadwal", "antrean-dokter": "periksa", "salinan-rm": "periksa", "ringkasan-keuangan": "dashboard", persetujuan: "persetujuan", ruang: "ruang", satusehat: "integrasi",
  "daftar-pasien": "pasien", pasienku: "pasien", pengaturan: "pengaturan",
};
export const areaOf = (id: string): string => AREA[id] ?? groupOf(id);
// The heading of Jadwal & Pasien wears the calendar; the desk bell is Hari Ini's own.
export const areaOfGroup = (id: string): string => (id === "front-office" ? "jadwal" : id);

// The subject of a location: of the group its page (or the entry a page without a menu row belongs to) stands in. Own pages and an unknown
// address are "main".
const EVERY: readonly NavPage[] = [...BELOW, ...NAV.flatMap((g) => g.pages), ...SAYA];
// `role`: its own entry when several share one address (the homes on /ringkasan/peran).
const entryAt = (path: string, role?: Role): string => {
  const at = path.split(/[?#]/)[0];
  const id = currentPageId(at, role ? [...menuFor(role).flatMap((g) => g.pages), ...EVERY] : EVERY);
  return BELOW.find((p) => p.id === id)?.parent![0] ?? id ?? "";
};
export function subjectOf(path: string): Subject {
  const home = groupOf(entryAt(path));
  return NAV.find((g) => g.id === home)?.subject ?? "main";
}
/** The area icon (AREA_ICON) of a location, by the same rule. A page under another one wears the icon of that one, so the icon stays while a
 *  person goes through the tabs. */
export const areaAt = (path: string, role?: Role): string => {
  const id = entryAt(path, role);
  return AREA[id] ?? AREA[BY_ID.get(id)?.parent?.[0] ?? ""] ?? groupOf(id);
};

// Homes and summaries: the pages whose head stands in the light of the shell (DESIGN.md Depth).
export const isSummary = (path: string) => /^\/(ringkasan(\/|$)|pasienku$|keuangan\/ringkasan$|hari-ini\/ringkasan$)/.test(path);

export function tabsFor(role: Role, branches = 2): Tab[] {
  return TABS[role].map((t) => (branches < 2 && forTwoBranches(role, t[1]) ? INSTEAD[t[1]] : t)).map(([label, id]) => {
    const p = BY_ID.get(id)!;
    return { id, label, href: p.href, group: areaOf(id) };
  });
}

export function landingFor(role: Role): NavPage {
  return BY_ID.get(LANDING[role])!;
}

// NAV-3 quick actions by role (the sheets themselves arrive with their pages).
export type QuickAction = { id: string; label: string; href: string };
const QUICK: QuickAction[] = [
  { id: "pasien-datang", label: "Pasien Datang", href: "/antrean?aksi=datang" },
  { id: "buat-janji", label: "Buat Janji", href: "/jadwal/baru" },
  { id: "jual-cepat", label: "Jual Cepat", href: "/kasir/jual-cepat" },
  { id: "pasien-baru", label: "Pasien Baru", href: "/pasien/baru" },
];
const QUICK_ROLES: Record<string, readonly Role[]> = {
  "pasien-datang": ["fo_cashier", "manager"],
  "buat-janji": ["fo_cashier", "central_cs", "manager"],
  "jual-cepat": ["fo_cashier"],
  "pasien-baru": ["fo_cashier", "central_cs"],
};
export function quickActionsFor(role: Role): QuickAction[] {
  return QUICK.filter((a) => QUICK_ROLES[a.id].includes(role));
}

// Roles that answer WhatsApp conversations see the inbox badge (NAV-3, 19 §2.11 Pesan).
export function hasInbox(role: Role): boolean {
  return BY_ID.get("pesan")!.roles.includes(role);
}
