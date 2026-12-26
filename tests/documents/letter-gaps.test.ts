// What the draft page tells the doctor before signing (N12): the parts still to be written, and the lines the record had nothing for.
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { emptyLines, LetterGaps } from "../../src/app/(app)/templat/letter-gaps";

describe("LetterGaps", () => {
  it("names the lines that hold only a dash, once each, and not a sentence with a dash", () => {
    expect(emptyLines("Nama: Uji\nDiagnosis: -\nSIP:  - \nDiagnosis: -\nKode ICD-10: L70.0\nCatatan: - lihat hasil\n- : -")).toEqual(["Diagnosis", "SIP"]);
  });
  it("says what blocks the signature and what only needs a look; a complete letter shows nothing", () => {
    const out = renderToStaticMarkup(h(LetterGaps, { body: "Alasan rujukan: [isi: alasan rujukan]\nSIP: -" }));
    expect(out).toContain("Belum ditulis: alasan rujukan.");
    expect(out).toContain("Kosong di data: SIP.");
    expect(renderToStaticMarkup(h(LetterGaps, { body: "Nama: Uji" }))).toBe("");
  });
});
