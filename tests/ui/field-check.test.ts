// What a form says under a field before it is sent (ui/field-check.tsx): our words, in Indonesian, whatever language the browser has.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { fieldMessage } from "../../src/components/ui/field-check";

const empty = (label: string, type = "text") => fieldMessage({ type, validity: { valueMissing: true } }, label);

describe("the sentence under a refused field", () => {
  it("names an empty field by its label and keeps an abbreviation", () => {
    expect(empty("Nama item")).toBe("Isi nama item.");
    expect(empty("NIK")).toBe("Isi NIK.");
    expect(empty("  Nama\n  kontak * ")).toBe("Isi nama kontak.");
  });
  it("does not write a question or a long line after Isi", () => {
    for (const label of ["Sudah membaik menurut pasien?", "", "Yang harus dibawa pasien pada hari perawatan berikutnya"]) expect(empty(label)).toBe("Bagian ini belum diisi.");
  });
  it("says what to do for a box, a choice and a file", () => {
    expect(empty("Saya sudah menjelaskan", "checkbox")).toBe("Centang dulu untuk melanjutkan.");
    expect(empty("Ringan", "radio")).toBe("Pilih salah satu.");
    expect(empty("Foto", "file")).toBe("Pilih berkasnya dulu.");
  });
  it("explains a wrong value, and prefers the field's own words", () => {
    expect(fieldMessage({ type: "text", validity: { patternMismatch: true }, title: "Angka tidak boleh minus." }, "Jumlah")).toBe("Angka tidak boleh minus.");
    expect(fieldMessage({ type: "text", validity: { tooShort: true }, minLength: 6, digits: true }, "Kode")).toBe("Paling sedikit 6 angka.");
    expect(fieldMessage({ type: "textarea", validity: { tooShort: true }, minLength: 3 }, "Pertanyaan")).toBe("Paling sedikit 3 huruf.");
    expect(fieldMessage({ type: "text", validity: { tooShort: true }, minLength: 3 }, "Nomor referensi")).toBe("Paling sedikit 3 karakter.");
    expect(fieldMessage({ type: "password", validity: { tooShort: true }, minLength: 15 }, "Kata sandi baru")).toBe("Paling sedikit 15 karakter.");
    expect(fieldMessage({ type: "email", validity: { typeMismatch: true } }, "Email")).toContain("nama@contoh.id");
    expect(fieldMessage({ type: "number", validity: { rangeOverflow: true }, max: "20" }, "Jumlah")).toBe("Paling banyak 20.");
    expect(fieldMessage({ type: "text", validity: { customError: true }, validationMessage: "Sudah dipakai." }, "Kode")).toBe("Sudah dipakai.");
  });
  it("is mounted for staff, console and sign-in, and every picker with a guard of its own hears it", () => {
    for (const f of ["(app)", "vendor", "(auth)"]) expect(readFileSync(`src/app/${f}/layout.tsx`, "utf8"), f).toContain("<FieldCheck />");
    for (const f of ["form-select", "form-date", "form-segmented"]) expect(readFileSync(`src/components/ui/${f}.tsx`, "utf8"), f).toContain("addEventListener(CHECK_FIELDS");
  });
});
