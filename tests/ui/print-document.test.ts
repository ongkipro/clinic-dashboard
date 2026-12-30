// The A4 print layout (GAPS N00): every line of it is in the document, and an optional part leaves nothing behind.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ClinicLogoProvider } from "../../src/components/clinic-logo";
import { PrintDocument, type PrintDocumentProps } from "../../src/components/print/print-document";
import { ServerBill } from "../../src/components/print/server-bill";
import type { BillPaper } from "../../src/modules/vendor/billing/billing";

const table = createElement("table", null, createElement("tbody", null, createElement("tr", null, createElement("td", null, "Serum Vitamin C"))));
const base: PrintDocumentProps = { clinic: "Klinik Contoh", branch: "Kemang", title: "Pemusnahan Stok", printedBy: "Sari Contoh (Apoteker)", printedAt: "23 Des 2026 10.00 WIB", children: table };
const text = (p: PrintDocumentProps) => renderToStaticMarkup(createElement(PrintDocument, p)).replace(/<[^>]+>/g, "|").replace(/\|+/g, "|");
const bill: BillPaper = {
  id: "b1", number: "KM-2026-01", kind: "monthly", period: "2026-12", service_from: "2026-12-01", service_to: "2026-12-31", issue_date: "2026-12-01", due_date: "2026-12-15",
  fee_amount: 1000000, proration: { days: 31, days_in_month: 31 }, amount: 1000000, dpp: null, vat: 0, total: 1000000, vat_status: "non_pkp",
  state: "issued", outstanding: 1000000, payable: 1000000, paid: 0, credits: [], tax_invoice: null,
  seller: { name: "PT KlinikMu", npwp: null, email: "tagihan@klinikmu.test", phone: null }, buyer: { name: "PT Klinik Contoh", npwp: null, address: null }, bank_account: null,
};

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
  it("draws the clinic logo before the clinic name when provided, omits it without one, and ServerBill never draws it", () => {
    const withLogo = renderToStaticMarkup(createElement(ClinicLogoProvider, { src: "/masuk/klinik/k1/logo.png" }, createElement(PrintDocument, base)));
    const imgIdx = withLogo.indexOf('<img src="/masuk/klinik/k1/logo.png"');
    const nameIdx = withLogo.indexOf("Klinik Contoh");
    expect(imgIdx).toBeGreaterThan(-1);
    expect(imgIdx).toBeLessThan(nameIdx);

    const withoutLogo = renderToStaticMarkup(createElement(PrintDocument, base));
    expect(withoutLogo).not.toContain("<img");

    const serverHtml = renderToStaticMarkup(createElement(
      ClinicLogoProvider,
      { src: "/masuk/klinik/k1/logo.png" },
      createElement(ServerBill, { bill, printedBy: "Owner", printedAt: "23 Des 2026 10.00 WIB" }),
    ));
    expect(serverHtml).not.toContain("<img");
  });
});
