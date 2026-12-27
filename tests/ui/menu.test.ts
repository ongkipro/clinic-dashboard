// The clinic menu (19 §2.0; PLAN section 2, approved by the owner): 121 pages grouped into at most 29 sidebar items per role.
// Grouping only moves a page: it keeps its address and every role that had it. The rows and the 2.4 table below are frozen copies of
// what was approved, so a change of the menu shows up here as a change of the plan. Pure: no database, no server.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Role } from "../../src/auth/policy";
import { AREA_ICON } from "../../src/components/art/icons";
import { FIGURE_SUBJECT } from "../../src/components/dashboard/kpi-icons";
import { areaAt, areaOf, areaOfGroup, BELOW, besideTabs, forTwoBranches, isAddressOf, isShortMenu, isSummary, landingFor, listedUnder, menuFor, NAV, pageTabsFor, placeOf, ROLE_LABEL, SAYA, sayaFor, sectionsOf, sidebarFor, subjectOf, tabsFor } from "../../src/components/shell/nav";
import { sidebarCookie, sidebarOpen, splitName } from "../../src/components/shell/sidebar";

const APP = join(import.meta.dirname, "../../src/app/(app)");
const ROLES = Object.keys(ROLE_LABEL) as Role[];
const SHORT: Record<string, Role> = {
  O: "owner", AP: "admin_pusat", M: "manager", FH: "facility_head", RO: "records_officer", FO: "fo_cashier", CS: "central_cs", BC: "bc",
  D: "doctor", N: "nurse", T: "therapist", PH: "pharmacist", F: "finance", MK: "marketing", PU: "purchasing", AU: "auditor",
};
const pages = NAV.flatMap((g) => g.pages);
const byId = new Map(pages.map((p) => [p.id, p]));
const rolesOf = (s: string) => s.split(" ").map((r) => SHORT[r]);

// id|address|roles before the regrouping (2d39287f).
const BEFORE = `
ringkasan-owner|/ringkasan/owner|O
ringkasan-ap|/ringkasan/admin-pusat|AP
ringkasan-cabang|/ringkasan/cabang|M O AP
ringkasan-cs|/ringkasan/cs|CS
pasienku|/pasienku|BC
ringkasan-klinis|/ringkasan/peran|FH
papan-klinik|/hari-ini/papan|FO M
ringkasan-marketing|/ringkasan/peran|MK
ringkasan-apotek|/ringkasan/peran|PH
ringkasan-pembelian|/ringkasan/peran|PU
ringkasan-audit|/ringkasan/peran|AU
ruang-saya|/ringkasan/peran|N T
hari-ini|/hari-ini|FO M
pendaftaran|/pasien/baru|FO CS
antrean|/antrean|O AP M FO
check-in|/hari-ini/check-in|FO
kalender|/jadwal|O AP M FO CS BC D N T
daftar-reservasi|/jadwal/daftar|FO CS O AP M
booking-online|/jadwal/online|FO CS O AP M
daftar-tunggu|/jadwal/tunggu|FO CS O AP M
jadwal-praktik|/jadwal-staf|O AP M
jam-operasional|/pengaturan/cabang/jam|O AP M
ruang-alat|/pengaturan/cabang/ruang|O AP M
daftar-pasien|/pasien|O AP M FH RO FO CS BC D N T PH F MK
gabung-data|/pasien/gabung|RO
keluarga|/pasien/keluarga|FO
impor-pasien|/pasien/impor|O
antrean-dokter|/pemeriksaan|D FH
pendampingan|/pendampingan|BC
persetujuan-tindakan|/persetujuan-tindakan|D
permintaan-klinis|/permintaan|D N T FH
keluhan|/keluhan|D N PH FH M FO CS BC
koreksi-rm|/persetujuan/koreksi|RO FH
insiden|/keluhan/insiden|FH D N PH BC M
ruang|/ruang|N T D
logbook|/logbook|N M D T O AP AU
kasir|/kasir|FO M O F AU
jual-cepat|/kasir/jual-cepat|FO M O F
tagihan-terbuka|/kasir/terbuka|FO M O F AU
paket-saldo|/kasir/paket-saldo|FO M O
piutang|/piutang|FO O F M AU
tutup-kasir|/kasir/tutup|FO M O F AU
master-layanan|/layanan|AP O M FH PH
katalog|/katalog|O AP M FH PH
templat-paket|/layanan/paket|AP O
kode-promo|/situs/promo|MK AP
siapkan|/apotek/siapkan|PH
serahkan|/apotek/serahkan|PH
master-item|/stok/item|PH PU AP
kartu-stok|/stok/kartu|PH PU AU
batch|/stok/batch|PH
opname|/stok/opname|PH M
depot|/stok/depot|PH PU
pemasok|/pembelian/pemasok|PU
utang-pemasok|/pembelian/utang|PU F
po|/pembelian/po|PU PH
transfer|/pembelian/transfer|PU PH
retur|/pembelian/retur|PU
pemusnahan|/stok/pemusnahan|PH O
data-staf|/staf|O AP FH M
undangan|/staf?segmen=undangan|O AP
aturan-komisi|/komisi/aturan|O F M
rekap-komisi|/komisi|O F
target-staf|/staf/target|O M
pesan|/pesan|CS FO BC M O
lead|/lead|CS BC MK M
tindak-lanjut|/lead/tindak-lanjut|CS BC M
otomasi|/otomasi|AP MK FH M CS O
templat-wa|/pesan/templat|AP MK
kampanye|/kampanye|MK O AP
survei|/lead/survei|M MK
atribusi|/laporan/atribusi|MK O
situs|/situs|MK AP O
ringkasan-keuangan|/keuangan/ringkasan|F O
mutasi|/keuangan/mutasi|F
kewajiban|/keuangan/kewajiban|F O
rekonsiliasi|/keuangan/rekon|F
pajak|/keuangan/pajak|F
biaya|/keuangan/biaya|F M
buku-besar|/keuangan/buku-besar|F
ekspor-keuangan|/keuangan/ekspor|F
tagihan-server|/saya/tagihan-server|O F AP AU
laporan-penjualan|/laporan/penjualan|O F M
laporan-perawatan|/laporan/perawatan|O F M
laporan-pasien|/laporan/pasien|O MK
laporan-staf|/laporan/staf|O M
laporan-operasional|/laporan/operasional|O M
laporan-stok|/laporan/stok|O F PH PU AU
laporan-marketing|/laporan/marketing|O MK CS
laporan-audit|/laporan/audit|AU O
laporan-terjadwal|/laporan/terjadwal|O
kamus-kpi|/laporan/kamus-kpi|O F M MK CS PH PU AU
persetujuan|/persetujuan|O M FH RO PH
matriks-persetujuan|/persetujuan/matriks|O AP
log-audit|/audit|O FH RO AU
audit-internal|/audit/internal|AU O
privasi|/privasi|O
permintaan-data|/privasi/permintaan|O
ekspor-data|/ekspor|O
pengguna-akses|/pengguna-akses|O AP
kepatuhan|/kepatuhan|O FH F AP AU
status-backup|/ekspor/backup|O
satusehat|/satusehat|O AP M FH RO
whatsapp|/pesan/nomor|AP
pembayaran|/kasir/pengaturan-bayar|O
set-klinik|/pengaturan/klinik|O AP M
set-layanan|/pengaturan/layanan|O AP
set-uang|/pengaturan/uang|O AP
set-pajak|/pengaturan/pajak|O
set-jadwal|/pengaturan/jadwal|O AP M
set-antrean|/pengaturan/antrean|O M
set-komunikasi|/pengaturan/komunikasi|O AP
set-crm|/pengaturan/crm|O AP
set-komisi|/pengaturan/komisi|O AP
set-stok|/pengaturan/stok|O M PH PU
set-klinis|/pengaturan/klinis|O FH PH
set-dokumen|/pengaturan/dokumen|O AP FH
set-akses|/pengaturan/akses|O AP
set-privasi|/pengaturan/privasi|O
set-situs|/pengaturan/situs|O AP MK
set-laporan|/pengaturan/laporan|O
`.trim().split("\n").map((l) => l.split("|"));

// PLAN 2.3: rows added for a role whose page already admitted it (nav-sweep.spec.ts GUARDS compares the page guards).
const ADDED: Record<string, Role[]> = {
  keluhan: ["owner"], // owner question 24 (0257)
  "daftar-reservasi": ["bc", "doctor", "nurse", "therapist"], "booking-online": ["bc", "doctor", "nurse", "therapist"], // 07 "Booking & schedule" ◐: one bar on the calendar for everybody who has it
  transfer: ["manager", "owner"], // RULES-BUILD P15 (0247): they decide a difference; a tab, so no sidebar item more
  biaya: ["owner", "auditor"], // money-books-3: Biaya Rutin and Kas Kecil stood there already, the list between them did not
  "persetujuan-tindakan": ["nurse"], lead: ["owner"], situs: ["facility_head"], po: ["manager"], pemasok: ["pharmacist"], retur: ["pharmacist"],
  insiden: ["therapist", "fo_cashier", "central_cs", "records_officer", "owner", "admin_pusat", "finance", "marketing", "purchasing"], logbook: ["facility_head", "pharmacist"], "buku-besar": ["owner", "auditor"], "kode-promo": ["owner"], // GAPS N00: the duty to report, and the oversight of the facility head
};
// Pages that became a part of another one (the address sends on): Keluarga / Wali is the filter "Punya wali" of Daftar Pasien.
// satusehat above without D: the row returns to the doctor with the sender (tests/platform/sending.test.ts).
// Koreksi Rekam Medis asks nobody for anything since 0169 (AU-money-30); Tagihan Server stands under Saya (AU-people-settings-35).
const FOLDED = new Set(["ruang-saya", "keluarga", "koreksi-rm", "tagihan-server"]);
// Roles that lost a row they could not use: purchasing only read the settings of stock (AU-goods-22); for marketing it only named Situs Klinik.
const TAKEN: Record<string, Role[]> = { "set-stok": ["purchasing"], "set-situs": ["marketing"] };
const NEW: Record<string, [href: string, roles: string]> = {
  surat: ["/templat/surat", "D FH RO"],
  "janji-terdampak": ["/jadwal/terdampak", "FO CS O AP M"], // PLAN rank 18
  "permintaan-kontrol": ["/jadwal/kontrol", "FO CS"], // GAPS N04 (0238)
  "permintaan-pasien": ["/jadwal/permintaan-pasien", "FO CS M"], // VF-3 (0507)
  "telepon-pasien": ["/keluhan/telepon", "N D FH FO"], // RULES-BUILD P21 (0258)
  "cek-online": ["/cek-online", "D N FH FO M"], // VF-4 (0518)
  "hasil-perawatan": ["/pasien/hasil", "BC D"], // CF-11 (0563)
  "jadwal-dokter": ["/jadwal/dokter", "FO CS BC"], // q-market-1 (0323)
  "angka-awal": ["/layanan/angka-awal", "FH"], // DECIDED-q-clinical C1 (0344)
  "promo-berlaku": ["/katalog/promo", "FO CS BC"], // q-market-2 (0327)
  laporan: ["/laporan", "O F M MK CS PH PU AU"],
  "rekap-lead": ["/lead/rekap", "CS BC M O"], // FEATURES-20261224 Hubungi Lagi (0366)
  pengaturan: ["/pengaturan", "O AP M FH PH"],
  "balasan-cepat": ["/pesan/balasan", "AP"], // S-people-13: Admin Pusat has no Pesan, the other roles have it as a tab there
  "pelaksana-komisi": ["/komisi/pelaksana", "F M"], // RULES-BUILD P10 (0255)
  "program-member": ["/katalog/member", "O AP MK"], // MF-5 (0517)
  "halaman-masuk": ["/pengaturan/halaman-masuk", "O"], // 0647, DEC-368
  "voucher-platform": ["/katalog/voucher-platform", "O AP MK"], // MF-6 (0529)
  "mesin-pembayaran": ["/keuangan/mesin", "F O M"], // MF-7 (0538)
  "nomor-akun": ["/keuangan/ekspor/nomor-akun", "F O"], // MF-9 (0562)
  "tanya-komisi": ["/komisi/pertanyaan", "O F M"], // MF-4 (0511)
  "stok-ruang": ["/ruang/stok", "N T D"], // GF-2 (0493); pharmacist and manager open it from Peringatan Stok and Gudang & Depot
  "sisa-bahan": ["/ruang/sisa", "N T D"], // PLAN ranks 25 and 26 (0199)
  pelimpahan: ["/pelimpahan", "D FH N"], // RULES-BUILD P22 (0231)
  kompetensi: ["/staf/kompetensi", "O AP FH"], // RULES-BUILD P22 (0231)
  "aturan-persetujuan": ["/persetujuan-tindakan/aturan", "FH"], // RULES-BUILD P23 (0271)
  "pengembalian-bahan": ["/apotek/pengembalian", "PH"],
  penarikan: ["/stok/penarikan", "FH PH"], // GAPS N08; the pharmacist keeps the letter (P14, 0330)
  "resep-berlanjut": ["/apotek/resep", "PH"], // RULES-BUILD P17 (0253)
  "golongan-produk": ["/stok/golongan", "PH O FH"], // RULES-BUILD P17 (0253)
  "nilai-alat": ["/keuangan/alat", "F O"], // GF-6 (0515)
  "racik-persediaan": ["/stok/racik", "PH O AP M AU"], // GF-10 (0548)
  "stok-lambat": ["/stok/lambat", "PH PU M O AP AU"], // GF-8 (0522)
  "akan-habis": ["/stok/akan-habis", "PH PU M O AP AU"], // GF-5 (0503)
  "permintaan-barang": ["/stok/permintaan", "PH M PU AP O"], // GF-3 (0496)
  "peringatan-stok": ["/stok/peringatan", "PH PU M O AP AU"],
  "nilai-stok": ["/stok/nilai", "O F PU M AP AU"],
  sampel: ["/stok/sampel", "PH O M AU"], // RULES-BUILD P03 (0233)
  "daftar-harga": ["/katalog/harga", "FO CS BC"], // B-06
  "pemeriksaan-akses": ["/audit/pemeriksaan-akses", "FH"], // ACCESS-01
  "salinan-rm": ["/salinan-rekam-medis", "D FH RO"], // CLINICAL-39
  "kebijakan-data": ["/privasi/kebijakan", "O"], // ACCESS-15
  "pasien-hilang": ["/laporan/pasien-hilang", "O M CS"], // PF-6 (0535)
  "laporan-paket": ["/laporan/paket", "O M"], // PF-8 (0544)
  "laba-cabang": ["/laporan/laba-cabang", "O F AU"], // PF-4 (0526)
  "laporan-pemakaian": ["/laporan/stok/pemakaian", "O F M PH PU AU"], // GF-4
  "laporan-gratis": ["/laporan/gratis", "O AU"], // RULES-BUILD P06 (0259)
  "kartu-alat": ["/logbook/alat", "N M FH D T PH O AP AU"], // FEATURES-20261224 no. 5 (0367)
  "dokumen-cabang": ["/kepatuhan/dokumen", "O FH AP AU"], // AU-people-settings-26
  "mutu-layanan": ["/kepatuhan/mutu", "FH M O AP AU"], // NEEDS-20261224 (0397)
  kehadiran: ["/staf/kehadiran", "O AP M"], // PF-1 (0480)
  "rekap-kehadiran": ["/staf/kehadiran/rekap", "O AP M F"], // PF-1 (0480): finance reads the month for the pay
  "rekap-bayaran": ["/staf/bayaran", "O F"], // PF-2 (0500)
  "rekap-dinas": ["/kepatuhan/rekap", "FH RO M O AP AU"], // NEEDS-20261224 (0397)
  "biaya-rutin": ["/keuangan/biaya-rutin", "F M O AU"], // FEATURES-20261224 (0372)
  "kas-kecil": ["/keuangan/kas-kecil", "F M O AU"], // RULES-BUILD P13 (0273)
  "saldo-bank": ["/keuangan/rekon/bank", "F O AU"], // RULES-BUILD P13 (0273)
  "rekap-harian": ["/kasir/rekap", "FO M O F AU"], // MF-3 (0508)
  "tutup-bulan": ["/keuangan/tutup-bulan", "F O"], // GAPS N10 point 4 (0286)
  "dp-pasien": ["/kasir/dp", "O F M FO AU"], // RULES-BUILD P07 (0262)
  "serahkan-produk": ["/apotek/produk", "FO D"], // DECIDED-q-pharma P3B (0328)
};

// Not a tab: the address only opens the item's own page.
const SAME_PAGE: Record<string, string> = { "papan-klinik": "/hari-ini", "check-in": "/hari-ini" };

// 19 §2.0: the sidebar per role, [headings, items]. Approved in PLAN 2.4, regrouped after the way of the patient on 24 December 2026 (lane f-nav).
const TARGET: Record<Role, [number, string]> = {
  owner: [8, "Ringkasan · Persetujuan · Jadwal · Pasien · Kasir · Paket & Saldo · Piutang & Refund · Shift Kasir · Keluhan & Insiden · Logbook Alat & Limbah · Layanan & Harga · Stok · Pesan · Lead · Pengingat & Aftercare · Kampanye & Promo · Situs Klinik · Ringkasan Keuangan · Piutang & Kewajiban · Biaya & Kas Kecil · Buku Besar · Komisi · Laporan · Audit · Privasi & Data · Kepatuhan · Staf · Jadwal Praktik · Pengaturan"],
  admin_pusat: [5, "Ringkasan · Jadwal · Pasien · Insiden · Logbook Alat & Limbah · Layanan & Harga · Stok · Pengingat & Aftercare · Kampanye & Promo · Situs Klinik · Kepatuhan · Staf · Jadwal Praktik · Pengaturan"],
  manager: [8, "Ringkasan · Persetujuan · Hari Ini · Jadwal · Antrean · Pasien · Kasir · Paket & Saldo · Piutang & Refund · Shift Kasir · Keluhan & Insiden · Logbook Alat & Limbah · Layanan & Harga · Stok · Pembelian · Pesan · Lead · Tindak Lanjut · Pengingat & Aftercare · Biaya & Kas Kecil · Aturan Komisi · Laporan · Mutu Layanan · Rekap untuk Dinas · SATUSEHAT · Staf · Jadwal Praktik · Pengaturan"],
  facility_head: [6, "Ringkasan · Persetujuan · Pasien · Antrean Dokter · Pelimpahan Tindakan · Permintaan Klinis · Keluhan & Insiden · Logbook Alat & Limbah · Layanan & Harga · Penarikan Batch · Pengingat & Aftercare · Situs Klinik · Log Audit · Kepatuhan · Staf · Pengaturan"],
  records_officer: [1, "Salinan Rekam Medis · Persetujuan · Pasien · Surat · Insiden · Log Audit · Rekap untuk Dinas · SATUSEHAT"],
  fo_cashier: [2, "Hari Ini · Jadwal · Booking Online Masuk · Antrean · Pasien · Kasir · Paket & Saldo · Piutang & Refund · Shift Kasir · Keluhan & Insiden · Harga & Promo · Pesan"],
  central_cs: [2, "Ringkasan · Jadwal · Booking Online Masuk · Pasien · Keluhan & Insiden · Harga & Promo · Pesan · Lead · Tindak Lanjut · Pengingat & Aftercare · Laporan"],
  bc: [2, "Pasienku · Jadwal · Pasien · Pendampingan · Keluhan & Insiden · Harga & Promo · Pesan · Lead · Tindak Lanjut"],
  doctor: [3, "Antrean Dokter · Jadwal · Pasien · Ruang Tindakan · Persetujuan Tindakan · Permintaan Klinis · Serahkan Produk · Keluhan & Insiden · Logbook Alat & Limbah"],
  nurse: [3, "Ruang Tindakan · Jadwal · Pasien · Persetujuan Tindakan · Permintaan Klinis · Keluhan & Insiden · Telepon Pasien · Logbook Alat & Limbah"],
  therapist: [2, "Ruang Tindakan · Jadwal · Pasien · Permintaan Klinis · Insiden · Logbook Alat & Limbah"],
  pharmacist: [2, "Ringkasan · Persetujuan · Pasien · Keluhan & Insiden · Logbook Alat & Limbah · Siapkan Obat & Bahan · Serahkan Obat & Produk · Layanan & Harga · Stok · Pembelian · Laporan · Pengaturan"],
  finance: [4, "Ringkasan Keuangan · Pasien · Kasir · Piutang & Refund · Shift Kasir · Insiden · Nilai Stok · Utang Pemasok · Piutang & Kewajiban · Rekonsiliasi · Biaya & Kas Kecil · Pajak · Buku Besar · Komisi · Laporan · Kepatuhan · Rekap Kehadiran"],
  marketing: [1, "Ringkasan · Pasien · Insiden · Lead · Pengingat & Aftercare · Kampanye & Promo · Situs Klinik · Laporan"],
  purchasing: [1, "Ringkasan · Insiden · Stok · Pembelian · Laporan"],
  auditor: [3, "Ringkasan · Kasir · Piutang & Refund · Shift Kasir · Logbook Alat & Limbah · Stok · Biaya & Kas Kecil · Buku Besar · Laporan · Audit · Kepatuhan"],
};

const items = (role: Role) => sidebarFor(role).flatMap((g) => g.items);
const tabs = (role: Role, id: string) => pageTabsFor(role, id).map((t) => t.label);

describe("clinic menu", () => {
  it("keeps every page, its address and every role it had; only the approved rows were added", () => {
    const now = new Map(pages.map((p) => [p.id, [p.href, [...p.roles].sort()]]));
    const want = new Map([
      ...BEFORE.filter(([id]) => !FOLDED.has(id)).map(([id, href, r]) => [id, [href, [...rolesOf(r).filter((x) => !TAKEN[id]?.includes(x)), ...(ADDED[id] ?? [])].sort()]] as const),
      ...Object.entries(NEW).map(([id, [href, r]]) => [id, [href, rolesOf(r).sort()]] as const),
    ]);
    expect(now).toEqual(want);
    expect(BEFORE).toHaveLength(121);
    expect(new Set(pages.map((p) => p.id)).size).toBe(pages.length);
  });

  it("names parents that exist in the same group and are not tabs themselves", () => {
    for (const g of NAV) for (const p of g.pages) for (const id of p.parent ?? []) {
      expect(g.pages.map((x) => x.id), `${p.id} -> ${id}`).toContain(id);
    }
    // For a role, the parent a page has is an item itself, never a tab: Nilai Stok stands under Kartu Stok, or under Peringatan Stok for a role
    // without Kartu Stok (there Peringatan Stok is the item).
    for (const role of ROLES) for (const g of sidebarFor(role)) for (const i of g.items) for (const p of i.pages) {
      if (p.id !== i.id) expect(p.parent, `${role}: ${p.id} under ${i.id}`).toContain(i.id);
    }
  });

  it("has a page file behind every address", () => {
    const built = (href: string) => {
      const parts = href.split("?")[0].split("/").filter(Boolean);
      return existsSync(join(APP, ...parts, "page.tsx")) || (parts[0] === "pengaturan" && parts.length === 2 && existsSync(join(APP, "pengaturan/[grup]/page.tsx")));
    };
    expect(pages.filter((p) => !built(p.href)).map((p) => p.href)).toEqual([]);
  });

  it.each(ROLES)("shows %s the approved sidebar", (role) => {
    expect(items(role).map((i) => i.label).join(" · ")).toBe(TARGET[role][1]);
    expect(sidebarFor(role).filter((g) => g.label !== null)).toHaveLength(TARGET[role][0]);
  });

  it.each(ROLES)("reaches every page of %s exactly once: as an item, a tab or a row of a list page", (role) => {
    const mine = pages.filter((p) => p.roles.includes(role)).map((p) => p.id).sort();
    expect(menuFor(role).flatMap((g) => g.pages.map((p) => p.id)).sort()).toEqual(mine);
    expect(items(role).flatMap((i) => i.pages.map((p) => p.id)).sort()).toEqual(mine);
    for (const i of items(role)) for (const p of i.pages.slice(1)) {
      if (SAME_PAGE[p.id]) { expect(readFileSync(join(APP, `${p.href}/page.tsx`), "utf8")).toContain(`redirect("${SAME_PAGE[p.id]}`); continue; }
      const listed = listedUnder(role, i.id).some((x) => x.id === p.id);
      expect(listed ? [p.id] : pageTabsFor(role, i.id).map((t) => t.id), `${i.id} leads to ${p.id}`).toContain(p.id);
    }
    // The phone tabs and the landing page are pages of the menu or of Saya.
    const reach = new Set([...mine, ...SAYA.map((p) => p.id)]);
    for (const id of [...tabsFor(role).map((t) => t.id), landingFor(role).id]) expect(reach, id).toContain(id);
  });

  it("is the table of 19 §2.0", () => {
    const doc = readFileSync(join(import.meta.dirname, "../contracts/19-navigation-catalogue.md"), "utf8");
    const table = doc.slice(doc.indexOf("### 2.0"), doc.indexOf("### 2.1 "));
    const groups: string[][] = [];
    for (const [, g, , list] of table.matchAll(/^\| ([^|]*?) ?\| ([^|]+) \| ([^|]+) \|$/gm)) {
      if (g === "Group" || g.startsWith("---")) continue;
      if (g) groups.push([g.startsWith("(top") ? "Ringkasan" : g]);
      groups.at(-1)!.push(...list.split(" · "));
    }
    expect(groups).toEqual(NAV.map((g) => [g.label, ...g.pages.map((p) => p.label)]));
  });

  it.each(ROLES)("puts the page %s starts on first, and every page of a short menu at most two presses away", (role) => {
    const groups = sidebarFor(role);
    const landing = landingFor(role).id;
    expect(groups[0].items[0].pages.map((p) => p.id)).toContain(landing);
    expect(groups[0].label).toBeNull();
    // The day's roles see every row at once: a row is one press, a tab of it two (menu-search.test.ts holds the words for the rest).
    const day: Role[] = ["fo_cashier", "central_cs", "bc", "doctor", "nurse", "therapist", "pharmacist"];
    if (day.includes(role)) expect(isShortMenu(groups)).toBe(true);
    expect(isShortMenu(sidebarFor("owner"))).toBe(false);
  });

  it("keeps the way of the patient: schedule and patient, treatment, till, and only then complaints and logbooks", () => {
    expect(NAV.map((g) => g.id)).toEqual(["dashboard", "front-office", "klinis", "kasir", "mutu", "apotek", "marketing", "keuangan", "laporan", "staf"]);
  });

  it("opens the two list pages for exactly the roles that have a row on them", () => {
    for (const id of ["laporan", "pengaturan"]) {
      const under = pages.filter((p) => p.parent?.includes(id));
      expect([...byId.get(id)!.roles].sort(), id).toEqual([...new Set(under.flatMap((p) => p.roles))].sort());
      for (const role of ROLES) expect(pageTabsFor(role, id)).toEqual([]);
    }
    expect(listedUnder("owner", "laporan")).toHaveLength(16);
    expect(listedUnder("central_cs", "laporan").map((p) => p.id)).toEqual(["pasien-hilang", "laporan-marketing", "kamus-kpi"]);
    expect(listedUnder("owner", "pengaturan")).toHaveLength(21);
    expect(tabs("admin_pusat", "whatsapp")).toEqual(["Pengingat & Aftercare", "Templat WhatsApp", "Balasan Cepat", "Nomor WhatsApp"]);
    expect(listedUnder("doctor", "laporan")).toEqual([]);
  });

  it("gives related pages one tab bar, the same on each of them", () => {
    expect(tabs("fo_cashier", "kasir")).toEqual(["Siap Ditagih", "Jual Cepat", "Tagihan Terbuka", "DP Perlu Diputuskan", "Serahkan Produk"]);
    expect(tabs("auditor", "tagihan-terbuka")).toEqual(["Siap Ditagih", "Tagihan Terbuka", "DP Perlu Diputuskan"]);
    expect(tabs("owner", "ringkasan-cabang")).toEqual(["Ringkasan", "Perbandingan Cabang"]);
    expect(tabs("admin_pusat", "ringkasan-ap")).toEqual([]); // Data Cabang is a page of Pengaturan
    // A queue with its own sidebar item is still one tap from the calendar.
    expect(tabs("fo_cashier", "kalender")).toEqual(["Kalender", "Reservasi", "Booking Online", "Dokter", "Daftar Tunggu", "Terdampak", "Kontrol", "Permintaan Pasien", "Antrean"]);
    for (const role of ROLES) for (const p of pages.filter((x) => x.roles.includes(role))) {
      const bar = pageTabsFor(role, p.id);
      if (bar.length && !SAME_PAGE[p.id]) expect(bar.map((t) => t.id), `${role} ${p.id}`).toContain(p.id);
      if (!SAME_PAGE[p.id]) for (const t of bar) expect(pageTabsFor(role, t.id), `${role} ${t.id}`).toEqual(bar);
    }
    // A page alone, and one the role does not have.
    for (const r of ["doctor", "nurse", "therapist"] as const) expect(tabs(r, "kalender"), r).toEqual(["Kalender", "Reservasi", "Booking Online"]);
    expect(tabs("bc", "kalender")).toEqual(["Kalender", "Reservasi", "Booking Online", "Dokter"]);
    expect(tabs("finance", "utang-pemasok")).toEqual([]);
    expect(tabs("doctor", "kasir")).toEqual([]);
    expect(pageTabsFor("owner", undefined)).toEqual([]);
  });

  // AU-goods-21: nothing to compare and nowhere to move goods to. Only the ways are gone; the address and the right to open it stay.
  it("offers no page for two branches in a clinic with one, and brings them back with the second", () => {
    const bar = (role: Role, id: string, n?: number) => pageTabsFor(role, id, n).map((t) => t.id);
    expect(bar("owner", "ringkasan-owner", 1)).toEqual([]);
    expect(bar("owner", "ringkasan-owner", 2)).toEqual(["ringkasan-owner", "ringkasan-cabang"]);
    for (const role of ["purchasing", "pharmacist", "manager"] as const) {
      expect(bar(role, "po", 1), role).not.toContain("transfer");
      expect(bar(role, "po", 2), role).toContain("transfer");
      expect(menuFor(role).flatMap((g) => g.pages.map((p) => p.id)), role).toContain("transfer");
    }
    for (const role of ROLES) {
      const one = tabsFor(role, 1).map((t) => t.id);
      expect(one.filter((id) => forTwoBranches(role, id)), role).toEqual([]);
      expect(new Set(one).size, role).toBe(4);
      for (const id of one) expect([...menuFor(role).flatMap((g) => g.pages), ...SAYA].map((p) => p.id), `${role} ${id}`).toContain(id);
    }
  });

  it("keeps every role at 29 items or fewer, and opens Stok on what is left", () => {
    for (const role of ROLES) expect(items(role).length, role).toBeLessThanOrEqual(29);
    for (const [role, href] of [["pharmacist", "/stok/item"], ["purchasing", "/stok/item"], ["auditor", "/stok/kartu"]] as const) expect(items(role).find((i) => i.label === "Stok")!.href, role).toBe(href); // the auditor has no Master Item
  });

  it("names every page in the breadcrumb and marks the menu entry it belongs to, with or without an entry of its own", () => {
    const at = (role: Role, loc: string, can = { roles: false, branches: false, clinics: false }) => {
      const [path, q] = loc.split("?");
      const { current, crumb } = placeOf(role, path, sayaFor(role, can), new URLSearchParams(q));
      return [current, crumb && [crumb.group, crumb.page].filter(Boolean).join(" · ")];
    };
    // Entries of the menu: the item, then the page; one name when both say the same.
    expect(at("fo_cashier", "/jadwal/daftar")).toEqual(["daftar-reservasi", "Jadwal · Daftar Reservasi"]);
    expect(at("fo_cashier", "/kasir")).toEqual(["kasir", "Kasir"]);
    expect(at("owner", "/ringkasan/owner")).toEqual(["ringkasan-owner", "Ringkasan Owner"]);
    // No entry: named, and the page it belongs to is marked.
    expect(at("pharmacist", "/stok/impor")).toEqual(["master-item", "Stok · Impor Stok Awal"]);
    expect(at("facility_head", "/templat/dokumen/baru")).toEqual(["set-dokumen", "Pengaturan · Templat Dokumen"]);
    expect(at("doctor", "/templat/surat/baru")).toEqual(["surat", "Antrean Dokter · Buat Surat"]);
    expect(at("owner", "/pengaturan/cabang/123")).toEqual(["pengaturan", "Pengaturan · Data Cabang"]);
    expect(at("admin_pusat", "/pengaturan/cabang")).toEqual(["pengaturan", "Pengaturan · Data Cabang"]);
    expect(at("admin_pusat", "/pesan/balasan")[0]).toBe("balasan-cepat");
    // The records officer signs in Antrean Dokter, which is no row of hers: her own page is marked, not Surat, the first beside it.
    expect(at("records_officer", "/pemeriksaan")[0]).toBe("salinan-rm");
    expect(at("owner", "/pengaturan/cabang/jam")).toEqual(["jam-operasional", "Pengaturan · Jam Operasional & Libur"]);
    expect(at("owner", "/pengaturan")).toEqual(["pengaturan", "Pengaturan"]);
    // Neither the page nor its parent is in the menu, but pages beside it are: their entry is marked, the breadcrumb says its name.
    for (const loc of ["/stok/item", "/stok/kartu", "/stok/batch", "/stok/opname"]) expect(at("owner", loc)[0], loc).toBe("peringatan-stok");
    expect(at("owner", "/stok/item")[1]).toBe("Stok · Master Item");
    // A page the role does not have (refused): still named; its parent is marked when the role has that.
    expect(at("owner", "/keuangan/mutasi")).toEqual(["ringkasan-keuangan", "Ringkasan Keuangan · Mutasi Pembayaran"]);
    expect(at("nurse", "/kasir/tutup")).toEqual([undefined, "Kasir · Shift Kasir"]);
    // Saya, also the switches a user with one role or clinic does not see.
    expect(at("nurse", "/saya")).toEqual([undefined, "Saya"]);
    expect(at("nurse", "/saya/klinik")).toEqual([undefined, "Saya · Ganti Klinik"]);
    expect(at("nurse", "/saya/jadwal")).toEqual(["jadwal-saya", "Saya · Jadwal Saya"]);
    expect(at("nurse", "/tidak-ada")).toEqual([undefined, null]);
    // Every page with a file has a name.
    const files = readdirSync(APP, { recursive: true, encoding: "utf8" }).filter((f) => /(^|\/)page\.tsx$/.test(f)).map((f) => `/${f.replace(/\/?page\.tsx$/, "").replace(/\[[^\]]+\]/g, "x")}`);
    expect(files.length).toBeGreaterThan(150);
    expect(files.filter((f) => f !== "/apotek" && !placeOf("owner", f, sayaFor("owner")).crumb)).toEqual([]); // /apotek only forwards
  });

  it.each(ROLES)("gives the rows of %s that stand on the icon rail an icon each of their own", (role) => {
    const icons = sidebarFor(role).flatMap((g) => (g.label === null ? g.items.map((i) => areaOf(i.id)) : [areaOfGroup(g.id)]));
    expect(new Set([...icons, "saya"]).size, icons.join()).toBe(icons.length + 1);
    for (const i of icons) expect(Object.keys(AREA_ICON), i).toContain(i);
  });

  it.each(ROLES)("puts a label above every group of %s without moving, dropping or repeating one", (role) => {
    const sections = sectionsOf(sidebarFor(role));
    expect(sections.flatMap((x) => x.groups)).toEqual(sidebarFor(role));
    const labels = sections.map((x) => x.label);
    expect(new Set(labels).size).toBe(labels.length);
    expect(["Utama", "Pelayanan", "Operasional", "Pengelolaan"].filter((l) => labels.includes(l))).toEqual(labels);
  });

  it("keeps branchHref callable from a server page: its file is no client file", () => {
    expect(readFileSync(join(import.meta.dirname, "../../src/components/shell/branch-select.tsx"), "utf8")).not.toMatch(/^\s*["']use client["']/m);
  });

  it("shows the bar on the page itself, not on a record below it", () => {
    const po = byId.get("po")!;
    expect([isAddressOf(po, "/pembelian/po"), isAddressOf(po, "/pembelian/penerimaan"), isAddressOf(po, "/pembelian/po/123")]).toEqual([true, true, false]);
  });

  it("leaves a page's own segments only where the tab bar does not already say it", () => {
    const po = [{ href: "/pembelian/po?cabang=x" }, { href: "/pembelian/penerimaan?cabang=x" }, { href: "/pembelian/retur?cabang=x" }];
    expect(besideTabs("purchasing", "po", po)).toEqual(po.slice(0, 2));
    expect(besideTabs("purchasing", "retur", po)).toEqual([]);
    // Outside its menu a role keeps them all.
    expect(besideTabs("auditor", "retur", po)).toEqual(po);
    const staf = [{ href: "/staf?segmen=staf" }, { href: "/staf?segmen=undangan" }, { href: "/staf?segmen=kredensial" }];
    expect(besideTabs("owner", "data-staf", staf)).toEqual([staf[0], staf[2]]);
    expect(besideTabs("facility_head", "data-staf", staf)).toEqual(staf);
  });
});

// APPLE-LAYER 2.1: one colour per area, the same for its menu row, the head of its pages and its figures.
describe("the subject of an area", () => {
  const PLAN = { dashboard: "main", "front-office": "care", klinis: "care", kasir: "care", mutu: "care", apotek: "goods", marketing: "goods", keuangan: "office", laporan: "office", staf: "office" };

  it("every menu group has one, and the sidebar of every role carries it", () => {
    expect(Object.fromEntries(NAV.map((g) => [g.id, g.subject]))).toEqual(PLAN);
    for (const role of ROLES) for (const g of sidebarFor(role)) expect(g.subject, `${role} ${g.id}`).toBe(g.id === "home" ? subjectOf(g.items[0].href) : PLAN[g.id as keyof typeof PLAN]);
  });

  it("every page and every address below one has the subject of its group; own pages and unknown addresses are main", () => {
    const at = (href: string) => NAV.filter((g) => g.pages.some((p) => p.href.split("?")[0] === href.split("?")[0])).map((g) => g.subject);
    for (const p of pages) expect(at(p.href), p.href).toContain(subjectOf(p.href));
    expect([subjectOf("/kasir/8f1c?tab=bayar"), subjectOf("/keuangan/buku-besar#jurnal"), subjectOf("/stok/item/baru"), subjectOf("/jadwal/baru"), subjectOf("/pengaturan/cabang/3")]).toEqual(["care", "office", "goods", "care", "office"]);
    for (const own of ["/saya", "/saya/jadwal", "/persetujuan/12", "/tidak-ada", "/"]) expect(subjectOf(own), own).toBe("main");
  });
});

// The figure of an area wears the colour of that area (dashboard/kpi-icons.ts).
describe("the subject of a figure", () => {
  it("is that of the menu group it tells about", () => {
    const GROUP = { k1: "dashboard", uang: "dashboard", k2: "klinis", k4: "keuangan", k5: "apotek" }; // what is still owed in goods and services stands with them
    expect(FIGURE_SUBJECT).toEqual(Object.fromEntries(Object.entries(GROUP).map(([id, group]) => [id, NAV.find((g) => g.id === group)!.subject])));
  });
});

describe("the sidebar's own state and person", () => {
  it("reads back the choice it wrote, and takes anything else as no choice", () => {
    for (const open of [true, false]) expect(sidebarOpen(sidebarCookie(open).match(/^sidebar_state=([^;]*);/)?.[1])).toBe(open);
    expect([sidebarOpen(undefined), sidebarOpen(""), sidebarOpen("1")]).toEqual([undefined, undefined, undefined]);
  });

  it("is always the rail from 700 to 1179 px, whatever was chosen on a wider window, and the page there is the one container named page", () => {
    const css = readFileSync(join(import.meta.dirname, "../../src/components/shell/shell.module.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\s+/g, " ");
    expect(css).toContain("@media (min-width: 700px) and (max-width: 1179.98px) { .shell { --side: 48px;");
    expect(css).toContain("@media (min-width: 1180px) { .menuBeside { display: inline-grid; } .menuOver { display: none; } }");
    expect(css.match(/container: page \/ inline-size/g)).toHaveLength(1);
    const regular = css.slice(css.indexOf("@media (min-width: 700px) {"), css.indexOf("@media (min-width: 1180px) {"));
    expect(regular).toContain(".content { container: page / inline-size;"); // none on a phone: /page classes are off there
  });

  it("leaves out only a bracket that says the acting role again, and loses no letter of the name", () => {
    expect(splitName("Rina Oktaviani (FO/Kasir Kemang)", "FO/Kasir")).toEqual(["Rina Oktaviani", " (FO/Kasir Kemang)"]);
    expect(splitName("Rania Prameswari (Owner)", "Dokter")).toEqual(["Rania Prameswari (Owner)", ""]);
    expect(splitName("Siti (Ani) Rahma", "Dokter")).toEqual(["Siti (Ani) Rahma", ""]);
    expect(splitName("dr. Larasati Kusuma", "Dokter")).toEqual(["dr. Larasati Kusuma", ""]);
  });
});

describe("the shell answers the hand (DESIGN.md States, Motion)", () => {
  const read = (f: string) => readFileSync(join(import.meta.dirname, "../../src/components/shell", f), "utf8");
  const css = read("shell.module.css").replace(/\/\*[\s\S]*?\*\//g, "");

  it("the light stands behind homes and summaries only, all of them pages of the menu or below one", () => {
    const lit = [...pages, ...BELOW].map((p) => p.href.split("?")[0]).filter(isSummary);
    expect([...new Set(lit)].sort()).toEqual(["/keuangan/ringkasan", "/pasienku", "/ringkasan/admin-pusat", "/ringkasan/cabang", "/ringkasan/cs", "/ringkasan/owner", "/ringkasan/owner/cabang", "/ringkasan/peran"]);
    expect(isSummary("/hari-ini/ringkasan")).toBe(true); // the shift's, below Hari Ini
    for (const path of ["/hari-ini", "/pasien", "/pasienku/1", "/keuangan", "/pengaturan", "/saya"]) expect(isSummary(path), path).toBe(false);
  });

  it("the head of a page wears the icon of its row's area", () => {
    for (const p of pages) expect(AREA_ICON[areaAt(p.href) as keyof typeof AREA_ICON], p.href).toBeDefined();
    // sister pages wear one icon, also where the first parent has none of its own (S-money-11)
    for (const [a, b] of [["/keuangan/biaya", "/keuangan/biaya-rutin"], ["/keuangan/biaya", "/keuangan/kas-kecil"], ["/keuangan/rekon", "/keuangan/rekon/bank"]]) expect(areaAt(b), b).toBe(areaAt(a));
    // several roles share /ringkasan/peran: a pharmacist's is the summary
    expect(areaAt("/ringkasan/peran", "pharmacist")).toBe(areaOf("ringkasan-apotek"));
  });

  it("a hover colour stands inside (hover: hover), so it never sticks after a tap", () => {
    let rest = css.replace(/:not\([^)]*\)/g, "");
    for (let i = rest.indexOf("@media (hover: hover)"); i >= 0; i = rest.indexOf("@media (hover: hover)")) {
      let depth = 0, end = rest.indexOf("{", i);
      do { depth += rest[end] === "{" ? 1 : rest[end] === "}" ? -1 : 0; end++; } while (depth > 0);
      rest = rest.slice(0, i) + rest.slice(end);
    }
    expect(rest).not.toContain(":hover");
  });

  it("menu, phone bar and drawer search have one chip track each, which says where the reader is and leaves aria-current on the open page", () => {
    const tsx = read("shell.tsx");
    expect(tsx.match(/<\w+[^>]* className=\{`\$\{s\.\w+\}[^`]*chip-track`/g)).toHaveLength(3); // the third: the results of the drawer's own search
    expect(tsx).toContain("const here = going ? going.id : current;");
    expect(css).not.toMatch(/\[aria-current[^{]*\{[^}]*background: var\(--/); // the fill is the chip's (styles/layer.css)
  });
});
