// Impor Pasien from CSV (owner question 20): the five files become the batch the T-128 checker takes; the pasted JSON is gone. Synthetic data.
import { describe, expect, it } from "vitest";
import { OPENING_SHEETS, readOpeningSheets, templateOf } from "../../src/modules/import/opening-sheet";
import { dryRunValidateImport } from "../../src/modules/import/parser";

const read = (x: Record<string, string>) => readOpeningSheets((f) => x[f] ?? "");
const check = (x: Record<string, string>, cutoverDate = "2026-10-31") => {
  const r = read(x);
  if (!r.ok) throw new Error(JSON.stringify(r.issues));
  const d = dryRunValidateImport({ ...r.rows, sourceSystem: "legacy_clinic_system", cutoverDate, tenantHmacKey: Buffer.alloc(32, 1), knownBranchCodes: new Set(["CAB01"]), knownServiceCodes: new Set(["FCL-01"]) });
  return d.ok ? d : { ...d, issues: d.issues.map((i) => `${i.entity}:${r.rowNoOf(i.entity, i.rowNo)}:${i.code}`) };
};
const HEAD = "kode_pasien;nama;tanggal_lahir;jenis_kelamin;nik;no_hp;kode_cabang";

describe("readOpeningSheets", () => {
  it("the five templates form one clean batch", () => {
    const d = check(Object.fromEntries(OPENING_SHEETS.map((s) => [s.field, templateOf(s)])));
    expect(d).toMatchObject({ ok: true, summary: { totalRows: 5, totalsIdr: { packagesPaidRemaining: "2100000", balances: "250000", receivables: "500000", bookingDps: "100000" } } });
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
});
