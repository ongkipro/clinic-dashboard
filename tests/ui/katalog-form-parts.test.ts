// The rupiah field of Katalog, Master Layanan and Harga Cabang: digits are grouped while typing and the cursor stays by the same digit.
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { groupedRupiah, regroup } = await import("../../src/app/(app)/katalog/form-parts");

describe("RupiahField", () => {
  it("groups a stored or refused amount; what the number rule refuses stays as typed", () => {
    expect(["1200000", "1.200.000", "0", "", "1.5", "12,5"].map(groupedRupiah)).toEqual(["1.200.000", "1.200.000", "0", "", "1.5", "12,5"]);
  });
  it("regroups at the end, in the middle and after an erased digit", () => {
    expect(regroup("1.2000", 6, false)).toEqual({ value: "12.000", caret: 6 }); // typed at the end
    expect(regroup("91.200", 1, false)).toEqual({ value: "91.200", caret: 1 }); // typed before the first digit
    expect(regroup("1.5200", 3, false)).toEqual({ value: "15.200", caret: 3 }); // typed in the middle
    expect(regroup("1.20", 4, true)).toEqual({ value: "120", caret: 3 }); // erased at the end
    expect(regroup("1.20.000", 4, true)).toEqual({ value: "120.000", caret: 3 }); // never left on a dot that would come back
    expect(regroup("", 0, true)).toEqual({ value: "", caret: 0 });
    expect(regroup("007", 3, false)).toEqual({ value: "7", caret: 1 });
  });
});
