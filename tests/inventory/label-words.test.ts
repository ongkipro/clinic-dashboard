// Words of the stock pages that a person reads about another person or a refused batch.
import { expect, it } from "vitest";
import { refusedText, ROLE_LABEL } from "../../src/app/(app)/stok/labels";

it("everybody who moves or counts stock has a role in words, and a batch kept too warm is refused with that reason named", () => {
  for (const r of ["nurse", "doctor", "therapist", "facility_head", "finance", "fo_cashier", "pharmacist"]) expect(ROLE_LABEL[r], r).toEqual(expect.any(String));
  expect(refusedText([{ name: "Toksin", batchNo: "T-1", unit: "U", available: 5, unfit: true }])).toContain("suhunya menyimpang");
});
