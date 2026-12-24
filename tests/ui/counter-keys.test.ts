// DECIDED-q-ux UX-6 and UX-9: the parts of the counter that need no database. The browser half (Enter in every field takes no payment, one
// press to the print window) is walked on the demo clinic.
import { renderToStaticMarkup } from "react-dom/server";
import { createElement as h } from "react";
import { describe, expect, it } from "vitest";
import { Found, isPatient } from "../../src/app/(app)/kasir/find-patient";
import { PrintSlip } from "../../src/app/(app)/kasir/print-slip";

describe("patient search of Siap Ditagih", () => {
  it.each([["sin", true], ["dewi", true], ["sinta d", true], ["dewi sinta", true], ["SÍNTA", true], ["000123", true], ["123", true], ["kmg-000123", true], ["kmg000123", true], ["inta", false], ["sinta x", false], ["999", false]])(
    "%s finds Sinta Dewi KMG-000123: %s", (q, yes) => expect(isPatient(q, "Sinta Dewi KMG-000123")).toBe(yes));
  it("draws every row while nothing is typed", () => {
    expect(renderToStaticMarkup(h(Found, { of: ["A 1", "B 2"], children: h("i") }))).toBe("<i></i>");
  });
});

describe("Cetak Struk", () => {
  it("opens the receipt with the print window asked for, as the main button when nothing is left to pay", () => {
    const main = renderToStaticMarkup(h(PrintSlip, { receipt: "r1", main: true }));
    const second = renderToStaticMarkup(h(PrintSlip, { receipt: "r1" }));
    for (const x of [main, second]) expect(x).toContain('href="/kasir/struk/r1?cetak=1"');
    expect(main).toContain("bg-primary");
    expect(second).not.toContain("bg-primary");
  });
});
