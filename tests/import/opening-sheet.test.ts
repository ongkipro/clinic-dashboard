// Impor Pasien from CSV (owner question 20): the files become the batch the T-128 checker takes; the pasted JSON is gone. Synthetic data.
import { describe, expect, it } from "vitest";
import { OPENING_SHEETS, readOpeningSheets, templateOf } from "../../src/modules/import/opening-sheet";
import { dryRunValidateImport } from "../../src/modules/import/parser";
import { nameHeadings } from "../../src/modules/import/sheet";

const read = (x: Record<string, string>) => readOpeningSheets((f) => x[f] ?? "");
const check = (x: Record<string, string>, cutoverDate = "2026-10-31") => {
  const r = read(x);
  if (!r.ok) throw new Error(JSON.stringify(r.issues));
  const d = dryRunValidateImport({ ...r.rows, sourceSystem: "legacy_clinic_system", cutoverDate, tenantHmacKey: Buffer.alloc(32, 1), knownBranchCodes: new Set(["CAB01"]), knownServiceCodes: new Set(["FCL-01"]) });
  return d.ok ? d : { ...d, issues: d.issues.map((i) => `${i.entity}:${r.rowNoOf(i.entity, i.rowNo)}:${i.code}`) };
};
const HEAD = "kode_pasien;nama;tanggal_lahir;jenis_kelamin;nik;no_hp;kode_cabang";

describe("readOpeningSheets", () => {
  it("does not overwrite an allergy with a second column of the same name", () => {
    expect(read({ sheet_patients: `${HEAD};alergi; Alergi \nA1;Contoh;1990-01-01;P;;;CAB01;Lidokain;` }))
      .toEqual({ ok: false, issues: [{ entity: "patients", rowNo: 1, code: "duplicate_column" }] });
  });
  it("rejects an open quote that would swallow the next patient into a note", () => {
    expect(read({ sheet_patients: `${HEAD};catatan\n\nA1;Contoh;1990-01-01;P;;;CAB01;"pagi\nA2;Kedua;1990-02-01;P;;;CAB01;siang` }))
      .toEqual({ ok: false, issues: [{ entity: "patients", rowNo: 3, code: "unclosed_quote" }] });
  });
  it("refuses extra cells instead of truncating an unquoted allergy list", () => {
    expect(read({ sheet_patients: `${HEAD};alergi\nA1;Contoh;1990-01-01;P;;;CAB01;Lidokain;Udang` }))
      .toEqual({ ok: false, issues: [{ entity: "patients", rowNo: 2, code: "extra_column" }] });
  });
  it("takes blank cells behind the last column, as a spreadsheet leaves them", () => {
    expect(read({ sheet_patients: `${HEAD}\nA1;Contoh;1990-01-01;P;;;CAB01;; ` }).ok).toBe(true);
  });
  it("takes a phone kept as text by an apostrophe", () => {
    const d = check({ sheet_patients: `${HEAD}\nA1;Contoh;1990-01-01;P;;'081200000001;CAB01\nA2;Kedua;1990-02-01;L;;0812\u20130000\u20130002;CAB01` });
    expect(d.ok ? [] : d.issues).toEqual([]);
  });
  it("a number of another country kept as text by an apostrophe keeps its country, and an apostrophe alone is an empty cell", () => {
    const rows = ["'+819012345678", "'+6591234567", "'+62 812-0000-0003", "'81200000004", "'"].map((p, i) => `A${i};Contoh;1990-01-01;P;;${p};CAB01`);
    const r = read({ sheet_patients: [HEAD, ...rows].join("\n") });
    expect(r.ok && r.rows.patients.map((p) => p.phone)).toEqual(["+819012345678", "+6591234567", "+6281200000003", "+6281200000004", null]);
  });
  it("text under a column without a heading is refused with its place, in the middle and at the end; an empty column is not", () => {
    const at = (csv: string) => { const r = read({ sheet_patients: csv }); return r.ok ? r.rows.patients[0] : r.issues.map((i) => `${i.rowNo}:${i.code}:${i.column}`); };
    expect(at("kode_pasien,nama,,tanggal_lahir,jenis_kelamin,kode_cabang\nA1,Ani,Alergi lidocaine,1990-01-01,P,CAB01\n")).toEqual(["1:unknown_column:3"]);
    expect(at("kode_pasien,nama,tanggal_lahir,jenis_kelamin,kode_cabang,,\nA1,Ani,1990-01-01,P,CAB01,,Alergi lidocaine\n")).toEqual(["1:unknown_column:7"]);
    expect(at("kode_pasien,nama,,tanggal_lahir,jenis_kelamin,kode_cabang,,\nA1,Ani, ,1990-01-01,P,CAB01,,\n")).toMatchObject({ externalId: "A1", fullName: "Ani", branchCode: "CAB01" });
  });
  it("never invents a phone from scientific notation; blank and formatted numbers are allowed", () => {
    const d = check({ sheet_patients: `${HEAD}\nA1;Contoh;1990-01-01;P;;8.12345E+11;CAB01\nA2;Kedua;1990-02-01;L;;;CAB01\nA3;Ketiga;1990-03-01;P;;+62 812-0000-0003;CAB01` });
    expect(d.ok ? [] : d.issues).toEqual(["patients:2:invalid_phone"]);
  });
  it("the seven templates form one clean batch", () => {
    const d = check(Object.fromEntries(OPENING_SHEETS.map((s) => [s.field, templateOf(s)])));
    expect(d).toMatchObject({ ok: true, summary: { totalRows: 7, totalsIdr: { packagesPaidRemaining: "2100000", balances: "250000", receivables: "500000", bookingDps: "100000" } } });
  });
  it("reads Indonesian spreadsheets: semicolons, day-first dates, P/L and local phone numbers", () => {
    const r = read({ sheet_patients: `${HEAD}\nA1;Satu Contoh;17/5/1990;P;;8120000001;CAB01\nA2;Dua Contoh;1991-01-02;Laki-laki;;081200000002;CAB01\n` });
    expect(r.ok && r.rows.patients.map((p) => [p.birthDate, p.sex, p.nik, p.phone])).toEqual([["1990-05-17", "female", null, "+628120000001"], ["1991-01-02", "male", null, "+6281200000002"]]);
  });
  it("a wrong cell is refused with the row of the file, blank rows counted, and never guessed", () => {
    const d = check({
      sheet_patients: `${HEAD}\n\nA1;Satu Contoh;5/17/1990;x;12;;CAB01\n`,
      sheet_balances: "kode;kode_pasien;kode_cabang;jumlah\nS1;A1;CAB01;250,000\nS2;A9;CAB01;1000\n",
    });
    expect(d.ok ? [] : d.issues).toEqual(["patients:3:invalid_birth_date", "patients:3:invalid_sex", "patients:3:invalid_nik", "balances:2:invalid_amount", "balances:3:unknown_patient_ref"]);
    expect(JSON.stringify(d)).not.toContain("Satu Contoh");
  });
  it("names the file whose heading or content cannot be read; nothing chosen is an empty batch", () => {
    expect(read({ sheet_patients: "nama\nSatu\n", sheet_receivables: "kode,kode_pasien,kode_cabang,jumlah,jatuh_tempo\n" }))
      .toEqual({ ok: false, issues: [{ entity: "patients", rowNo: 1, code: "missing_column" }, { entity: "receivables", rowNo: 0, code: "file_empty" }] });
    expect(check({}).ok ? [] : (check({}) as { issues: string[] }).issues).toEqual(["patients:0:batch_empty"]);
  });
  it("refuses an unknown heading such as allergi instead of dropping the allergy; renaming or ignoring resolves it", () => {
    const csv = `${HEAD};allergi\nA1;Contoh;1990-01-01;P;;;CAB01;Lidokain\n`;
    const refused = read({ sheet_patients: csv });
    expect(refused).toEqual({ ok: false, issues: [{ entity: "patients", rowNo: 1, code: "unknown_column", column: 8 }] });
    expect(JSON.stringify(refused)).not.toMatch(/allergi|Lidokain/);
    const renamed = read({ sheet_patients: nameHeadings(csv, { 7: "alergi" }) });
    expect(renamed.ok && renamed.rows.patients[0].allergy).toBe("Lidokain");
    const ignored = read({ sheet_patients: nameHeadings(csv, { 7: "abaikan_5" }) });
    expect(ignored.ok && ignored.rows.patients[0].allergy).toBeNull();
  });
});
