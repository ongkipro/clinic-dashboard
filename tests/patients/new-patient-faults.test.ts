// The rules of Data pasien baru (faults): the browser asks them before it sends, the server asks them again. Every wrong field in one answer. Synthetic data.
import { describe, expect, it } from "vitest";
import { faults } from "../../src/app/(app)/pasien/baru/fields";

const GOOD = { full_name: "Sari Sintetis", birth_date: "1990-01-02", sex: "female", phone: "081234567890", identity_type: "nik", identity_number: "3171234567890123", religion: "islam", occupation: "Karyawan", education: "s1", marital_status: "single" };
const ask = (o: Record<string, string> = {}, opt = {}) => { const v: Record<string, string> = { ...GOOD, ...o }; return faults((n) => v[n] ?? "", opt); };
const wrong = (o: Record<string, string>, opt = {}) => Object.keys(ask(o, opt)?.fields ?? {});

describe("Data pasien baru", () => {
  it("a complete form has no fault; each wrong field is named alone", () => {
    expect(ask()).toBeNull();
    for (const [name, bad] of Object.entries({ full_name: "S", birth_date: "2-1-1990", sex: "", phone: "12", identity_type: "sim", identity_number: "317", religion: "", occupation: "K", education: "", marital_status: "" }))
      expect(wrong({ [name]: bad }), name).toEqual([name]);
  });
  it("says every fault at once, and for one fault its own words", () => {
    expect(ask({ full_name: "", religion: "", education: "" })).toMatchObject({ error: "Ada 3 isian yang perlu diperbaiki.", fields: { full_name: "Isi nama lengkap.", religion: "Pilih agama.", education: "Pilih pendidikan." } });
    expect(ask({ identity_number: "317" })!.error).toBe("NIK terdiri dari 16 angka. Periksa lagi.");
  });
  it("without a NIK a reason is needed; a newborn needs a guardian and no number; a sealed number is not asked again; a branch only where the form names one", () => {
    expect(wrong({ identity_type: "passport", identity_number: "A1234567" })).toEqual(["no_identity_reason"]);
    expect(wrong({ identity_type: "newborn_via_guardian", identity_number: "", no_identity_reason: "bayi baru lahir" })).toEqual(["g_name"]);
    expect(wrong({}, { guardian: true })).toEqual(["g_name"]);
    expect(wrong({ g_phone: "12" })).toEqual(["g_phone"]);
    expect(wrong({ identity_number: "" }, { sealed: true })).toEqual([]);
    expect([wrong({}, { branch: true }), wrong({ branch_id: "b" }, { branch: true })]).toEqual([["branch_id"], []]);
  });
});
