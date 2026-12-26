// The page search finds a page by the words staff use (19 §2.0, src/components/shell/search.ts). Pure: no database, no server.
import { describe, expect, it } from "vitest";
import type { Role } from "../../src/auth/policy";
import { menuFor, NAV, quickActionsFor, SAYA, sayaFor } from "../../src/components/shell/nav";
import { matchPages, SEARCH_WORDS, SIGN_OUT } from "../../src/components/shell/search";
import { visitLinks } from "../../src/components/templates/visit-links";

const find = (role: Role, q: string) => matchPages([...menuFor(role).flatMap((g) => g.pages), ...sayaFor(role)], q).map((p) => p.id);

describe("page search", () => {
  it.each<[Role, string, string]>([
    ["fo_cashier", "booking", "booking-online"], ["fo_cashier", "reservasi", "daftar-reservasi"], ["fo_cashier", "appointment", "kalender"],
    ["fo_cashier", "deposit", "dp-pasien"], ["fo_cashier", "refund", "piutang"], ["fo_cashier", "price list", "daftar-harga"],
    ["fo_cashier", "tutup kasir", "tutup-kasir"], ["fo_cashier", "wa", "pesan"], ["fo_cashier", "member", "daftar-pasien"],
    ["doctor", "rekam medis", "antrean-dokter"], ["doctor", "consent", "persetujuan-tindakan"], ["nurse", "treatment", "ruang"], ["therapist", "gaji", "komisi-saya"],
    ["pharmacist", "expired", "batch"], ["pharmacist", "stock opname", "opname"], ["pharmacist", "supplier", "pemasok"], ["pharmacist", "resep", "siapkan"],
    ["owner", "treatment", "master-layanan"], ["owner", "voucher", "kode-promo"], ["owner", "cuti", "jadwal-praktik"], ["owner", "laba rugi", "buku-besar"],
    ["owner", "karyawan", "data-staf"], ["marketing", "broadcast", "kampanye"], ["finance", "gaji", "rekap-komisi"],
  ])("%s types %s and finds %s", (role, q, id) => {
    expect(find(role, q)).toContain(id);
  });

  // DECIDED-q-ux UX-3, its table: every word opens the page for the roles that have it.
  it.each<[string, Role, string]>([
    ["omzet pendapatan penjualan", "owner", "ringkasan-owner"], ["omzet pendapatan", "finance", "ringkasan-keuangan"], ["omzet pendapatan", "owner", "laporan-penjualan"],
    ["tutup-kasir closing setoran shift", "fo_cashier", "tutup-kasir"], ["nota struk invoice tagihan cetak", "fo_cashier", "kasir"],
    ["hutang utang cicilan belum-lunas", "fo_cashier", "piutang"], ["hutang utang", "finance", "utang-pemasok"], ["deposit sisa-sesi voucher", "fo_cashier", "paket-saldo"],
    ["jual-produk beli-krim", "fo_cashier", "jual-cepat"], ["antrian nomor-antrian", "fo_cashier", "antrean"], ["treatment perawatan harga pricelist", "owner", "katalog"],
    ["treatment perawatan harga pricelist", "fo_cashier", "daftar-harga"], ["stok-opname opname-stok so", "pharmacist", "opname"], ["expired kadaluarsa ed", "pharmacist", "batch"],
    ["komplain", "nurse", "keluhan"], ["wa whatsapp chat", "central_cs", "pesan"], ["gaji fee bonus", "owner", "rekap-komisi"], ["gaji fee bonus", "doctor", "komisi-saya"],
    ["pengeluaran biaya", "finance", "biaya"], ["pengeluaran kas", "manager", "kas-kecil"], ["karyawan pegawai", "manager", "data-staf"], ["approval acc", "owner", "persetujuan"],
    ["laba rugi untung", "finance", "buku-besar"],
  ])("knows the everyday words %s (%s: %s)", (words, role, id) => {
    for (const w of words.split(" ")) expect(find(role, w.replace("-", " ")), w).toContain(id);
  });

  it("takes closing as the shift only, and the words in another order", () => {
    expect(find("finance", "closing")).toEqual(["tutup-kasir"]);
    expect(find("fo_cashier", "kasir tutup")).toEqual(["tutup-kasir"]);
    expect(matchPages(quickActionsFor("fo_cashier"), "datang langsung").map((a) => a.id)).toEqual(["pasien-datang"]);
  });

  it("puts the name before the other words, and keeps the order of the menu among equals", () => {
    expect(find("owner", "laporan")[0]).toBe("laporan");
    expect(find("fo_cashier", "kasir").slice(0, 2)).toEqual(["kasir", "tutup-kasir"]);
    expect(find("owner", "log audit")[0]).toBe("log-audit");
    expect(find("owner", "STOK").length).toBeGreaterThan(2);
  });

  // DECIDED-q-ux UX-3: a short word is the page of that name for staff, not every page with a longer word that begins like it.
  it.each<[Role, string, string]>([
    ["fo_cashier", "wa", "pesan"], ["owner", "wa", "pesan"], ["manager", "wa", "pesan"], ["pharmacist", "ed", "batch"], ["pharmacist", "so", "opname"], ["fo_cashier", "dp", "dp-pasien"],
  ])("%s types %s and %s stands first", (role, q, id) => expect(find(role, q)[0]).toBe(id));

  it("finds Kas Kecil by biaya, and no page that only begins like a short word before the page itself", () => {
    expect(find("owner", "biaya")).toContain("kas-kecil");
    expect(find("manager", "biaya")).toContain("kas-kecil");
  });

  it("offers nothing outside the role's own pages, nothing for nonsense, and everything for nothing", () => {
    expect(find("therapist", "refund")).toEqual([]);
    expect(find("owner", "zzz")).toEqual([]);
    expect(find("owner", "&")).toEqual([]);
    const all = menuFor("bc").flatMap((g) => g.pages);
    expect(matchPages(all, "  ")).toEqual(all);
  });

  // AU-people-settings-21: the words staff missed, one per page; one or two letters are a whole word and not a piece of one ("po": not Impor, Laporan).
  it.each<[Role, string, string]>([
    ["doctor", "resep", "antrean-dokter"], ["finance", "slip", "rekap-bayaran"], ["bc", "slip", "bayaran-saya"], ["finance", "bayar komisi", "rekap-komisi"],
    ["fo_cashier", "setor bank", "tutup-kasir"], ["finance", "setor", "saldo-bank"], ["owner", "omzet dokter", "laporan-staf"],
  ])("%s types %s and finds %s", (role, q, id) => expect(find(role, q)).toContain(id));
  it("takes one or two letters as a word, and as the beginning of a name only when no page has that word", () => {
    expect(find("purchasing", "po")).toEqual(["po"]);
    expect(find("owner", "po").filter((id) => ["impor-pasien", "laporan"].includes(id))).toEqual([]);
    expect(find("fo_cashier", "pa")).toContain("daftar-pasien");
  });
  it("offers Keluar for its words, and not for a page beside it", () => {
    for (const q of ["keluar", "logout", "log out", "sign out"]) expect(matchPages([SIGN_OUT], q), q).toHaveLength(1);
    for (const q of ["keluarga", "kasir"]) expect(matchPages([SIGN_OUT], q), q).toEqual([]);
  });

  it("finds the quick actions by the same words", () => {
    expect(matchPages(quickActionsFor("fo_cashier"), "walk in").map((a) => a.id)).toEqual(["pasien-datang"]);
    expect(matchPages(quickActionsFor("central_cs"), "booking").map((a) => a.id)).toEqual(["buat-janji"]);
  });

  it("has words for real pages only", () => {
    const ids = new Set([...NAV.flatMap((g) => g.pages), ...SAYA].map((p) => p.id).concat(quickActionsFor("fo_cashier").map((a) => a.id), SIGN_OUT.id));
    expect(Object.keys(SEARCH_WORDS).filter((id) => !ids.has(id))).toEqual([]);
  });
});

describe("the links between the pages of one visit", () => {
  const labels = (role: string, here: Parameters<typeof visitLinks>[3]) => visitLinks(role, "v1", "p1", here).map((l) => `${l.label} ${l.href}`);
  it("lead only where the role may go, and never to the page that is open", () => {
    expect(labels("doctor", "pemeriksaan")).toEqual(["Ruang Tindakan /ruang/v1", "Profil Pasien /pasien/p1"]);
    expect(labels("doctor", "ruang")).toEqual(["Lembar Pemeriksaan /pemeriksaan/v1", "Profil Pasien /pasien/p1"]);
    for (const role of ["nurse", "therapist"]) expect(labels(role, "ruang"), role).toEqual(["Profil Pasien /pasien/p1"]);
    expect(labels("facility_head", "pemeriksaan")).toEqual(["Profil Pasien /pasien/p1"]);
    expect(labels("bc", "pendampingan")).toEqual(["Profil Pasien /pasien/p1"]);
  });
});
