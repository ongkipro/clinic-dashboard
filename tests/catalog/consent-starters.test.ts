// N12: the starting texts of the consent explanation, the marks of a draft, and the save that refuses an unfinished one.
import { describe, expect, it } from "vitest";
import { outsideLimits } from "../../src/app/(app)/katalog/limits";
import { asDraft, blanksIn, clearDraftMark, DRAFT_LINE, isDraftText } from "../../src/lib/draft-text";
import type { CatalogFields } from "../../src/modules/catalog/catalog";
import { CONSENT_LINES, consentStarter, draftRefusal, missingLines, needsOwnText } from "../../src/modules/catalog/service/consent-starters";
import { CATEGORIES } from "../../src/modules/catalog/service/floor";

const fields = (consent_template: string | null): CatalogFields => ({ name: "Filler", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 1, commission_scope: [], consent_template } as unknown as CatalogFields);

describe("consent starting texts", () => {
  it("every category with a treatment has one, with each point of Permenkes 290/2008 Pasal 7(3)", () => {
    for (const c of CATEGORIES) {
      const t = consentStarter(c);
      if (c === "consultation") { expect(t).toBeNull(); continue; }
      expect(isDraftText(t!), c).toBe(true);
      expect(missingLines(t!), c).toEqual([]);
      for (const part of ["diagnosis", ...CONSENT_LINES, "Tujuan:", "Cara:", "Pilihan lain:", "Risiko", "Hasil tidak dijamin", "perkiraan biaya"]) expect(t, `${c} ${part}`).toContain(part);
      expect(t).not.toMatch(/undefined|—|\{|\}/);
    }
    expect(consentStarter("")).toBeNull();
    expect(consentStarter("toString")).toBeNull();
    expect(consentStarter("filler")).toContain("kebutaan");
    // Indikasi of the service fills the reason; a text of the clinic's own is told what it lacks (UU 17/2023 Pasal 293(3))
    expect(consentStarter("filler", " bibir tipis ")).toContain("Alasan tindakan: bibir tipis\n");
    expect(consentStarter("filler")).toContain("Alasan tindakan: [isi:");
    expect(missingLines("Teks lama")).toEqual([...CONSENT_LINES]);
    expect(missingLines("Teks lama. BILA TIDAK DILAKUKAN: tetap.", "jerawat")).toEqual(["Risiko pilihan lain"]);
  });
  it("a risky category without its own text is warned about; a facial and a consultation are not", () => {
    expect(CATEGORIES.filter((c) => needsOwnText(c)).sort()).toEqual(["filler", "infusion", "injection", "laser_ablative", "laser_non_ablative", "microneedling", "peeling_chemical", "threads", "toxin"]);
    for (const c of ["", "toString"]) expect(needsOwnText(c)).toBe(false);
  });
  it("cannot be saved while a part is unwritten or the draft line stands, on a service and on any other item", () => {
    const t = consentStarter("filler")!;
    expect(outsideLimits(fields(t))?.fields).toEqual({ consent_template: draftRefusal(t) });
    expect(draftRefusal(t)).toContain("nama produk filler, area yang disuntik");
    const written = t.replace(/\[isi: [^\]]*\]/g, "ditulis");
    expect(draftRefusal(written)).toContain("[DRAF");
    expect(outsideLimits(fields(clearDraftMark(written)))).toBeNull();
    expect(outsideLimits(fields(null))).toBeNull();
    expect(draftRefusal("Isi: krim [2 ml] dan draft [Draft 2].")).toBeNull();
  });
});

describe("draft marks", () => {
  it("only the marks go, wherever they stand and however they are broken; the text beside them stays", () => {
    expect(clearDraftMark(asDraft("Isi surat"))).toBe("Isi surat");
    expect(clearDraftMark(`Satu\n${DRAFT_LINE}\nDua`)).toBe("Satu\nDua");
    expect(clearDraftMark("[draf] Satu dua")).toBe("Satu dua");
    expect(clearDraftMark("[DRAF: tanpa penutup\nIsi surat yang panjang [catatan]")).toBe("Isi surat yang panjang [catatan]");
    expect(isDraftText("Satu [DRAF] dua")).toBe(true);
    expect(isDraftText("DRAF tanpa kurung, [DRAFT]")).toBe(false);
  });
  it("names what is still to be written", () => {
    expect(blanksIn("A [isi: alasan rujukan] B [ISI:] C [isian]")).toEqual(["alasan rujukan", "bagian kosong"]);
  });
});
