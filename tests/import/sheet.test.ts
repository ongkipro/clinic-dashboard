// GAP-07 (HYG-AUDIT-63): the spreadsheet reader shared by the catalog/price and opening-stock imports, and the row checks of
// both files (no database). Synthetic data (MIG-2).
import { describe, expect, it } from "vitest";
import { readCatalogSheet } from "../../src/modules/import/catalog-import";
import { CATALOG_TEMPLATE, formatQtyId, IGNORED, nameHeadings, parseQtyId, qtyField, parseRupiah, parseSheet, parseWholeId, STOCK_TEMPLATE, strangeHeadings } from "../../src/modules/import/sheet";
import { readStockSheet } from "../../src/modules/import/stock-opening";

const HEAD = "jenis,kode,nama,kategori_pajak,dasar_pajak,harga_normal,kode_cabang,harga_cabang";
const codes = (r: { ok: boolean; issues?: { rowNo: number; code: string }[] }) => (r.ok ? [] : r.issues!.map((i) => `${i.rowNo}:${i.code}`));

describe("parseSheet", () => {
  it("reads comma, semicolon (Indonesian Excel) and tab (pasted cells) files with spreadsheet row numbers", () => {
    for (const d of [",", ";", "\t"]) {
      const r = parseSheet(`﻿Kode${d}Nama\r\nA-1${d}Satu\r\n\r\nB-2${d}Dua\r\n`, ["kode", "nama"]);
      expect(r).toEqual({ ok: true, rows: [{ rowNo: 2, cells: { kode: "A-1", nama: "Satu" } }, { rowNo: 4, cells: { kode: "B-2", nama: "Dua" } }] });
    }
  });
  it("keeps quoted delimiters, doubled quotes and line breaks inside a field", () => {
    const r = parseSheet(`kode,nama\nA,"Serum ""C"", 20 ml\nbaru"\n`, ["kode", "nama"]);
    expect(r).toEqual({ ok: true, rows: [{ rowNo: 2, cells: { kode: "A", nama: 'Serum "C", 20 ml\nbaru' } }] });
  });
  it("refuses a missing required column, an empty file and more than 2,000 rows", () => {
    expect(codes(parseSheet("kode\nA\n", ["kode", "nama"]))).toEqual(["1:missing_column"]);
    expect(codes(parseSheet("kode,nama\n,\n", ["kode", "nama"]))).toEqual(["0:file_empty"]);
    expect(codes(parseSheet(`kode\n${"A\n".repeat(2001)}`, ["kode"]))).toEqual(["0:too_many_rows"]);
  });
  it("review M1: one number rule for counts and money: digits or Indonesian thousands dots; comma, decimal, empty refused", () => {
    expect([parseWholeId("1.000", 1e9), parseWholeId("12.500", 1e9), parseWholeId("  1.000 ", 1e9), parseWholeId(" 24", 1e9), parseWholeId("1.250.000", 1e9)]).toEqual([1000, 12_500, 1000, 24, 1_250_000]);
    expect([parseWholeId("1,000", 1e9), parseWholeId("1,5", 1e9), parseWholeId("2.5", 1e9), parseWholeId("1.00", 1e9), parseWholeId("01.000", 1e9), parseWholeId("", 1e9), parseWholeId("   ", 1e9), parseWholeId("-1", 1e9)])
      .toEqual([null, null, null, null, null, null, null, null]);
    expect([parseRupiah("12.500"), parseWholeId("12.500", 1e9)]).toEqual([12_500, 12_500]); // the same rule for money and quantity
  });
  it("round 3: one Indonesian quantity rule (import and Terima Stok): '.' thousands, ',' decimal up to 4, mixed/invalid refused", () => {
    expect([parseQtyId("1.000"), parseQtyId("1,5"), parseQtyId("1.000,25"), parseQtyId(" 2,50 "), parseQtyId("0,0001"), parseQtyId("12.500")])
      .toEqual(["1000", "1.5", "1000.25", "2.5", "0.0001", "12500"]);
    expect([parseQtyId("1,23456"), parseQtyId("1.00"), parseQtyId("2.5"), parseQtyId("1,000.5"), parseQtyId("1.000.0"), parseQtyId(""), parseQtyId("-1"), parseQtyId("1,"), parseQtyId("1,000"), parseQtyId("25,000")])
      .toEqual([null, null, null, null, null, null, null, null, null, null]);
    expect(parseQtyId("1.000,125", 3)).toBe("1000.125");
    expect(parseQtyId("1,1234", 3)).toBeNull();
    expect(parseWholeId("1,5", 1e9)).toBeNull(); // a whole number refuses any decimal
  });
  it("round 4: formatQtyId writes a stored quantity the way it is typed, and parseQtyId reads it back unchanged", () => {
    expect([formatQtyId(5), formatQtyId("5.000"), formatQtyId(1000.25), formatQtyId("1000.2500"), formatQtyId(0.0001), formatQtyId(1_250_000), formatQtyId(12.5), formatQtyId(0)])
      .toEqual(["5", "5", "1.000,25", "1.000,25", "0,0001", "1.250.000", "12,5", "0"]);
    expect([formatQtyId(null), formatQtyId(undefined), formatQtyId(""), formatQtyId("abc")]).toEqual(["", "", "", ""]);
    // a stored "5.000" (numeric scale 3) shows as "5", never "5,000" (refused as an English group): re-saving it is accepted
    for (const v of [5, "5.000", 1000.25, 0.5, 1_000_000, 12.3456, 999.999, 100]) {
      expect(parseQtyId(formatQtyId(v)), String(v)).toBe(String(Number(v)));
    }
    expect([qtyField(""), qtyField(" 1.000 "), qtyField("2.5"), qtyField("1,000,5", 3)]).toEqual(["", "1000", "x", "x"]);
  });
  it("round 3: the import keeps its whole-number ceiling; a fractional quantity names manual Stok awal", () => {
    const r = readStockSheet("kode_item;no_batch;kedaluwarsa;jumlah;harga_pokok_satuan\nS-1;B1;2027-01-01;2,5;40\n");
    expect(codes(r)).toEqual(["2:fractional_quantity"]);
  });
  it("review m7: a file decoded with U+FFFD (not UTF-8) is refused", () => {
    expect(codes(parseSheet("kode,nama\nA,Cr\uFFFDme\n", ["kode", "nama"]))).toEqual(["0:bad_encoding"]);
  });
  it("whole rupiah only: digits or id-ID thousands, never a decimal", () => {
    expect([parseRupiah("350000"), parseRupiah("350.000"), parseRupiah("Rp 1.250.000"), parseRupiah("0")]).toEqual([350_000, 350_000, 1_250_000, 0]);
    expect([parseRupiah("12,5"), parseRupiah("12.50"), parseRupiah("-1"), parseRupiah(""), parseRupiah("2000000000", 1_000_000_000)]).toEqual([null, null, null, null, null]);
  });
});

describe("readCatalogSheet", () => {
  it("the template reads clean: one item per code, repeated rows add branch prices", () => {
    const r = readCatalogSheet(CATALOG_TEMPLATE);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.items.map((i) => [i.code, i.kind, i.prices.length])).toEqual([["FCL-01", "service", 1], ["SRM-01", "product", 0], ["BHP-GEL", "material", 0]]);
  });
  it("names every bad row, never a cell value", () => {
    const r = readCatalogSheet([
      HEAD,
      "paket,P-1,Paket,jasa medis,Dasar,1000,,", // packages are not imported
      "layanan,F 1,Facial,jasa medis,Dasar,1000,,",
      "layanan,F-2,Facial,pajak aneh,Dasar,1000,,",
      "layanan,F-3,Facial,jasa medis,Dasar,12.5,,",
      "layanan,F-4,Facial,jasa medis,Dasar,1000,CAB01,",
      "layanan,F-5,Facial,jasa medis,Dasar,1000,,",
      "layanan,F-5,Facial Lain,jasa medis,Dasar,1000,CAB01,900",
      "produk,S-1,Serum,barang kena pajak,Barang,500,CAB01,450",
      "produk,S-1,Serum,barang kena pajak,Barang,500,CAB01,400",
    ].join("\n"));
    expect(codes(r)).toEqual(["2:invalid_kind", "3:invalid_code", "4:invalid_tax_category", "5:invalid_amount", "6:invalid_branch_price",
      "8:conflicting_item_rows", "10:duplicate_branch_price"]);
    expect(JSON.stringify(r)).not.toContain("Facial Lain");
  });
});

describe("readStockSheet", () => {
  it("the template reads clean (5.000 = 5000); DD/MM/YYYY expiry; a fractional quantity goes to manual Stok awal", () => {
    const t = readStockSheet(STOCK_TEMPLATE);
    expect(t.ok && t.rows.map((r) => [r.quantity, r.unitCost])).toEqual([["24", 92_000], ["5000", 40]]);
    const r = readStockSheet("kode_item;no_batch;kedaluwarsa;jumlah;harga_pokok_satuan\nsrm-01;B1;31/12/2027;1.000;92.000\nsrm-01;B2;31/12/2027;2,5;92.000\n");
    expect(codes(r)).toEqual(["3:fractional_quantity"]); // 2,5 is a fraction: manual Stok awal
    const ok = readStockSheet("kode_item;no_batch;kedaluwarsa;jumlah;harga_pokok_satuan\nsrm-01;B1;31/12/2027;1.000;92.000\n");
    expect(ok).toEqual({ ok: true, rows: [{ rowNo: 2, code: "SRM-01", batchNo: "B1", expiry: "2027-12-31", quantity: "1000", unitCost: 92_000, unit: null }] });
  });
  it("names every bad row", () => {
    const r = readStockSheet([
      "kode_item,no_batch,kedaluwarsa,jumlah,harga_pokok_satuan,satuan",
      "S-1,B 1,2027-01-01,1,100,",
      "S-1,B1,2027-02-30,1,100,",
      "S-1,B2,2027-01-01,0,100,",
      "S-1,B3,2027-01-01,1,10.5,",
      "S-1,B4,2027-01-01,1,100,1ml",
      "S-1,B5,2027-01-01,1,100,",
      "S-1,B5,2027-01-01,2,100,",
    ].join("\n"));
    expect(codes(r)).toEqual(["2:invalid_batch_no", "3:invalid_expiry", "4:invalid_quantity", "5:invalid_unit_cost", "6:invalid_unit", "8:duplicate_batch_row"]);
  });
});

describe("strangeHeadings and nameHeadings", () => {
  const KNOWN = ["kode_pasien", "nama", "nik", "no_hp", "alergi", "catatan"] as const;

  it("proposes one fitting column by edit distance or whole parts; leaves ambiguous or already-claimed ones null", () => {
    const csv = "kode_pasien,Nama Pasien,HP,Allergi,Riwayat Alergi,Catatan Alergi,niks\nP1,Ani,0812,Udang,Debu,Penting,123\n";
    expect(strangeHeadings(csv, KNOWN)).toEqual([
      { at: 1, heading: "Nama Pasien", near: "nama" },
      { at: 2, heading: "HP", near: "no_hp" },
      { at: 3, heading: "Allergi", near: "alergi" },
      { at: 4, heading: "Riwayat Alergi", near: null }, // same proposal "alergi" already given to the first
      { at: 5, heading: "Catatan Alergi", near: null }, // fits both alergi and catatan
      { at: 6, heading: "niks", near: null }, // known "nik" is shorter than 4 letters
    ]);
    // Ambiguous when two known columns fit (catatan_alergi while both alergi and catatan are free).
    expect(strangeHeadings("kode_pasien,catatan_alergi\nP1,x\n", KNOWN)).toEqual([
      { at: 1, heading: "catatan_alergi", near: null },
    ]);
    // A column already used in the file is never proposed again.
    expect(strangeHeadings("kode_pasien,alergi,Allergi\nP1,Udang,Debu\n", KNOWN)).toEqual([
      { at: 2, heading: "Allergi", near: null },
    ]);
  });

  it("counts an unnamed column only when a cell below it is filled, and ignores abaikan columns", () => {
    expect(strangeHeadings("kode_pasien,nama,,\nP1,Ani,,\n", KNOWN)).toEqual([]);
    expect(strangeHeadings("kode_pasien,nama,,\nP1,Ani,isi,\n", KNOWN)).toEqual([{ at: 2, heading: "", near: null }]);
    expect(strangeHeadings("kode_pasien,nama,abaikan,abaikan_3,Abaikan 4\nP1,Ani,x,y,z\n", KNOWN)).toEqual([]);
    expect(IGNORED.test("abaikan")).toBe(true);
    expect(IGNORED.test("abaikan_5")).toBe(true);
    expect(IGNORED.test("abaikan_x")).toBe(false);
    // Unparseable file (unclosed quote) answers [].
    expect(strangeHeadings('kode_pasien,"nama\nP1,Ani\n', KNOWN)).toEqual([]);
  });

  it("nameHeadings handles semicolons, quoted headings with line breaks, keeps CRLF and BOM byte for byte, and quotes when needed", () => {
    const src = '\uFEFFkode_pasien;"Nama\nLengkap";Allergi\r\nP1;"Ani; Budi";Udang\r\n';
    expect(strangeHeadings(src, KNOWN)).toEqual([
      { at: 1, heading: "Nama\nLengkap", near: "nama" },
      { at: 2, heading: "Allergi", near: "alergi" },
    ]);
    const out = nameHeadings(src, { 1: "nama", 2: "alergi" });
    expect(out).toBe('\uFEFFkode_pasien;nama;alergi\r\nP1;"Ani; Budi";Udang\r\n');
    expect(nameHeadings("kode_pasien,Allergi\nP1,Udang\n", { 1: 'a"b,c' })).toBe('kode_pasien,"a""b,c"\nP1,Udang\n');
  });

  it("parseSheet with known refuses unknown columns with column numbers before missing_column and accepts two ignored columns", () => {
    const bad = parseSheet("kode_pasien,Allergi,Catatan_Extra\nP1,Udang,Halo\n", ["kode_pasien", "nama"], KNOWN);
    expect(bad).toEqual({
      ok: false,
      issues: [
        { rowNo: 1, code: "unknown_column", column: 2 },
        { rowNo: 1, code: "unknown_column", column: 3 },
      ],
    });
    expect(JSON.stringify(bad)).not.toMatch(/Allergi|Udang|Catatan_Extra/);
    const ok = parseSheet("kode_pasien,nama,abaikan_3,abaikan_4\nP1,Ani,x,y\n", ["kode_pasien", "nama"], KNOWN);
    expect(ok.ok).toBe(true);
    // The words on the screen say "ganti menjadi abaikan": two columns with that same heading are no double column; two real ones are.
    expect(parseSheet("kode_pasien,nama,abaikan,abaikan\nP1,Ani,x,y\n", ["kode_pasien", "nama"], KNOWN).ok).toBe(true);
    expect(codes(parseSheet("kode_pasien,nama,nama\nP1,Ani,Ani\n", ["kode_pasien", "nama"], KNOWN))).toEqual(["1:duplicate_column"]);
    // An empty first line is no column to choose: the refusal says that the headings are missing.
    expect(strangeHeadings("\nkode_pasien,nama\nP1,Ani\n", KNOWN)).toEqual([]);
    expect(codes(parseSheet("\nkode_pasien,nama\nP1,Ani\n", ["kode_pasien", "nama"], KNOWN))).toEqual(["1:missing_column"]);
    // Catalog and stock sheets also refuse unknown columns.
    expect(readCatalogSheet("jenis,kode,nama,harga_normal,extra\nlayanan,F-1,Facial,100000,x\n"))
      .toEqual({ ok: false, issues: [{ rowNo: 1, code: "unknown_column", column: 5 }] });
    expect(readStockSheet("kode_item,no_batch,kedaluwarsa,jumlah,harga_pokok_satuan,extra\nS-1,B1,2027-01-01,1,100,x\n"))
      .toEqual({ ok: false, issues: [{ rowNo: 1, code: "unknown_column", column: 6 }] });
  });
});
