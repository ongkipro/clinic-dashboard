// LEDGER-21 (P01): where the tax category of a new service starts. Never exempt by itself; a PKP clinic chooses.
import { describe, expect, it } from "vitest";
import { NOT_REVIEWED, startTax } from "../../src/modules/tax/start";

describe("startTax", () => {
  it("non-PKP: taxable and marked as not reviewed; PKP: empty, so the form asks", () => {
    expect(startTax(false)).toEqual({ tax_category: "taxable_service", tax_basis: NOT_REVIEWED });
    expect(startTax(true)).toEqual({ tax_category: "", tax_basis: "" });
  });
});
