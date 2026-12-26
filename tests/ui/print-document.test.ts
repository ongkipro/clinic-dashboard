// The A4 print layout (GAPS N00): every line of it is in the document, and an optional part leaves nothing behind.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PrintDocument, type PrintDocumentProps } from "../../src/components/print/print-document";

const table = createElement("table", null, createElement("tbody", null, createElement("tr", null, createElement("td", null, "Serum Vitamin C"))));
const base: PrintDocumentProps = { clinic: "Klinik Contoh", branch: "Kemang", title: "Pemusnahan Stok", printedBy: "Sari Contoh (Apoteker)", printedAt: "23 Des 2026 10.00 WIB", children: table };
const text = (p: PrintDocumentProps) => renderToStaticMarkup(createElement(PrintDocument, p)).replace(/<[^>]+>/g, "|").replace(/\|+/g, "|");

describe("PrintDocument", () => {
  it("prints clinic, branch, address, title, table, reason, signatures, and by whom and when", () => {
    expect(text({ ...base, address: "Jl. Contoh No. 1", reason: "Kedaluwarsa", signatures: [{ role: "Apoteker", name: "Sari Contoh" }, { role: "Saksi" }] }))
      .toBe("|Klinik Contoh|Kemang|Jl. Contoh No. 1|Pemusnahan Stok|Serum Vitamin C|Alasan: |Kedaluwarsa|Apoteker|Sari Contoh|Saksi|Nama dan tanda tangan|Dicetak oleh Sari Contoh (Apoteker) pada 23 Des 2026 10.00 WIB|");
  });
  it("leaves out an address, a reason and signatures that are not given", () => {
    expect(text({ ...base, address: null, reason: "" })).toBe("|Klinik Contoh|Kemang|Pemusnahan Stok|Serum Vitamin C|Dicetak oleh Sari Contoh (Apoteker) pada 23 Des 2026 10.00 WIB|");
  });
  it("asks for the name of a signer whose name is empty", () => {
    expect(text({ ...base, signatures: [{ role: "Saksi", name: "" }] })).toContain("|Saksi|Nama dan tanda tangan|");
  });
});
