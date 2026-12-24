// DECIDED-q-clinical C5, C6, C8, C10, C11: the suggestions, the starting texts and the rule of the edar number, without a database.
import { describe, expect, it, vi } from "vitest";
import { outsideLimits } from "../../src/app/(app)/katalog/limits";
import { clearDraftMark, isDraftText } from "../../src/lib/draft-text";
import type { CatalogFields } from "../../src/modules/catalog/catalog";
import { aftercareStarter } from "../../src/modules/catalog/service/aftercare-starters";
import { CATEGORIES } from "../../src/modules/catalog/service/floor";
import { COSMETIC_NUMBER } from "../../src/modules/inventory/cosmetic-number";
import { adviceKind, conditionsOf, isotretinoinMatters, isotretinoinUntil, type Said, saidConditions } from "../../src/modules/treatment/advice";
import { REACTIONS } from "../../src/app/(app)/logbook/reactions";
import type { RoomNotes } from "../../src/modules/safety/delegation";

vi.mock("server-only", () => ({}));
const { adviceLines } = await import("../../src/app/(app)/ruang/room-notes");

const no = (x: string) => /^tidak/i.test(x);
const said = (pregnancy: string[], answers: Said["answers"] = {}): Said => ({ pregnancy, answers });

describe("pregnant, breast feeding, isotretinoin", () => {
  it("reads the words; ya without more is both, and what is denied is not said", () => {
    for (const [t, want] of [["Hamil 12 minggu", ["pregnant"]], ["sedang menyusui", ["nursing"]], ["Ya", ["pregnant", "nursing"]], ["tidak hamil, sedang menyusui", ["nursing"]], ["Hamil dan masih menyusui anak pertama", ["pregnant", "nursing"]]] as const) expect(conditionsOf(t), t).toEqual(want);
  });
  it("the doctor's own answer comes before the intake", () => {
    for (const t of ["tidak hamil, tidak menyusui", "tidak hamil atau menyusui", "Tidak sedang hamil. Tidak menyusui."]) expect(conditionsOf(t), t).toEqual([]);
    expect(conditionsOf("belum hamil")).toEqual(["nursing"]); expect(conditionsOf("ya, tidak menyusui")).toEqual(["pregnant"]);
    expect(saidConditions(said(["Hamil"]), no)).toEqual(["pregnant"]);
    expect(saidConditions(said(["Tidak"]), no)).toEqual([]);
    expect(saidConditions(said([]), no)).toEqual([]);
    expect(saidConditions(said(["Hamil"], { pregnancy: { a: "no" } }), no)).toEqual([]);
    expect(saidConditions(said(["Tidak"], { pregnancy: { a: "yes", note: "menyusui 3 bulan" } }), no)).toEqual(["nursing"]);
    expect(saidConditions(said(["Hamil"], { pregnancy: { a: "unknown" } }), no)).toEqual(["pregnant"]);
  });
  it("counts six months from the last isotretinoin, to the last day of a shorter month, and is silent once they passed", () => {
    expect(isotretinoinUntil({ a: "yes", last: "2026-08-31" }, "2026-12-24")).toEqual({ until: "2027-02-28" });
    expect(isotretinoinUntil({ a: "yes", last: "2026-06-24" }, "2026-12-24")).toBeNull();
    expect(isotretinoinUntil({ a: "yes" }, "2026-12-24")).toEqual({ until: null });
    for (const x of [undefined, { a: "no" as const }, { a: "unknown" as const }]) expect(isotretinoinUntil(x, "2026-12-24")).toBeNull();
  });
  it("goes by the category, or by the device for RF, HIFU and IPL", () => {
    expect(adviceKind("body_treatment", ["hifu"])).toBe("light");
    expect(adviceKind("facial", [])).toBe("facial");
    for (const c of ["consultation", "toString", null, undefined]) expect(adviceKind(c, [])).toBeNull();
    expect(["facial", "peel", "light", "needling", "aesthetic", "injection", "infusion"].filter((k) => isotretinoinMatters(k as never))).toEqual(["peel", "light", "needling"]);
  });
  it("the room reads nothing before the branch confirmed the values, and one line per condition after", () => {
    const n = (advice: Said | null) => ({ rescue: null, advice, hold: false, away: [], devices: [], items: [{ plan_item_id: "i", category: "microneedling", uses_device: false, confirmed: null, delegations: [], lines: [], previous: [] }] }) as RoomNotes;
    expect(adviceLines(n(null), "i", "2026-12-24")).toEqual([]);
    expect(adviceLines(null, "i", "2026-12-24")).toEqual([]);
    expect(adviceLines(n(said(["Tidak"])), "i", "2026-12-24")).toEqual([]);
    expect(adviceLines(n(said(["Hamil"])), "i", "2026-12-24").join(" ")).toContain("Tunda");
    expect(adviceLines(n(said([], { isotretinoin: { a: "yes", last: "2026-12-01" } })), "i", "2026-12-24").join(" ")).toMatch(/6 bulan|1 Jun 2027/);
    expect(adviceLines(n(said(["Hamil"])), "another", "2026-12-24")).toEqual([]);
  });
});

describe("starting texts", () => {
  const fields = (aftercare_text: string | null) => ({ name: "Filler", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 1, commission_scope: [], aftercare_text }) as unknown as CatalogFields;
  it("aftercare: a draft per category that cannot be saved until it was read", () => {
    for (const c of CATEGORIES) {
      const t = aftercareStarter(c);
      if (c === "consultation" || c === "body_treatment") { expect(t).toBeNull(); continue; } // nothing the sources say for every body treatment
      expect(isDraftText(t!), c).toBe(true);
      expect(t).not.toMatch(/undefined|—/);
      expect(outsideLimits(fields(t))?.fields, c).toHaveProperty("aftercare_text");
      expect(outsideLimits(fields(clearDraftMark(t!))), c).toBeNull();
    }
    for (const c of ["", "toString", "constructor"]) expect(aftercareStarter(c)).toBeNull();
  });
  it("the reaction card names adrenalin into the muscle, 119 and the hospital, in plain words", () => {
    const all = JSON.stringify(REACTIONS);
    for (const w of ["OTOT paha luar", "119", "0,5 mL", "20 menit", "rumah sakit rujukan"]) expect(all).toContain(w);
    expect(all).not.toMatch(/—|disetujui/);
  });
});

it("a cosmetic number is known however it is typed, a medicine or device number never is one", () => {
  for (const n of ["NA18240100001", "na 18240100001", " NE-18.24", "NC18", "BPOM NA18240100001", "POM RI NA 18240100001", "NA/18240100001"]) expect(COSMETIC_NUMBER.test(n), n).toBe(true);
  for (const n of ["DKL0000000001A1", "AKL 21501", "AKD123", "NARKOTIKA", "BPOM DKL0000000001A1", "SD123", ""]) expect(COSMETIC_NUMBER.test(n), n).toBe(false);
});
