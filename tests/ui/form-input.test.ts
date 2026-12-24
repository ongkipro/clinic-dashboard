import { describe, expect, it } from "vitest";
import { isAllowedLockKey, sanitizeLockedInput } from "../../src/components/ui/form-input";

describe("FormInput input-locking contract", () => {
  it("digits lock keeps only 0-9 and blocks e/E/+/-/letters/symbols", () => {
    expect(sanitizeLockedInput("Rp 250.000,-", "digits")).toBe("250000");
    for (const [pasted, amount] of [["1.000.000,00", "1000000"], ["Rp 75.000,5", "75000"], ["1,000,000", "1000000"]]) {
      expect(sanitizeLockedInput(pasted, "digits"), pasted).toBe(amount);
      expect(sanitizeLockedInput(pasted, "rupiah").replaceAll(".", ""), pasted).toBe(amount);
    }
    expect(sanitizeLockedInput("1e5+2-3abc", "digits")).toBe("1523");
    expect(sanitizeLockedInput("3171-0123-4567-0001", "digits")).toBe("3171012345670001");
    expect(isAllowedLockKey("5", "", 0, 0, "digits")).toBe(true);
    expect(isAllowedLockKey("e", "1", 1, 1, "digits")).toBe(false);
    expect(isAllowedLockKey("E", "1", 1, 1, "digits")).toBe(false);
    expect(isAllowedLockKey("+", "", 0, 0, "digits")).toBe(false);
    expect(isAllowedLockKey("-", "", 0, 0, "digits")).toBe(false);
    expect(isAllowedLockKey("Backspace", "123", 3, 3, "digits")).toBe(true);
    expect(sanitizeLockedInput("-500000abc", "signedDigits")).toBe("-500000");
    expect(sanitizeLockedInput("50-00", "signedDigits")).toBe("5000");
    expect(isAllowedLockKey("-", "", 0, 0, "signedDigits")).toBe(true);
    expect(isAllowedLockKey("-", "50", 2, 2, "signedDigits")).toBe(false);
    expect(isAllowedLockKey("a", "-50", 3, 3, "signedDigits")).toBe(false);
  });

  it("rupiah lock allows digits and thousand dots while stripping letters/symbols", () => {
    expect(sanitizeLockedInput("250.000abc", "rupiah")).toBe("250.000");
    expect(isAllowedLockKey(".", "250", 3, 3, "rupiah")).toBe(true);
    expect(isAllowedLockKey("a", "250", 3, 3, "rupiah")).toBe(false);
  });

  it("decimal lock allows digits and at most one dot or comma separator", () => {
    expect(sanitizeLockedInput("0,5ml", "decimal")).toBe("0,5");
    expect(sanitizeLockedInput("12.5.7", "decimal")).toBe("12.57");
    expect(sanitizeLockedInput("86.30,1", "decimal")).toBe("86.301");
    expect(isAllowedLockKey(",", "0", 1, 1, "decimal")).toBe(true);
    expect(isAllowedLockKey(".", "0,5", 3, 3, "decimal")).toBe(false);
    expect(isAllowedLockKey(",", "0,5", 1, 2, "decimal")).toBe(true); // replacing the existing separator
    expect(isAllowedLockKey("e", "0", 1, 1, "decimal")).toBe(false);
  });

  it("phone lock allows optional leading +, digits, spaces, and hyphens", () => {
    expect(sanitizeLockedInput("+62 812-3456-7890", "phone")).toBe("+62 812-3456-7890");
    expect(sanitizeLockedInput("abc0812+99xyz", "phone")).toBe("081299");
    expect(isAllowedLockKey("+", "", 0, 0, "phone")).toBe(true);
    expect(isAllowedLockKey("+", "0812", 4, 4, "phone")).toBe(false);
    expect(isAllowedLockKey("a", "0812", 4, 4, "phone")).toBe(false);
  });

  it("letters lock preserves Indonesian person names and titles while blocking digits and symbols", () => {
    expect(sanitizeLockedInput("dr. Ayu Lestari, Sp.DVE", "letters")).toBe("dr. Ayu Lestari, Sp.DVE");
    expect(sanitizeLockedInput("Ma'ruf Al-Farisi", "letters")).toBe("Ma'ruf Al-Farisi");
    expect(sanitizeLockedInput("Sinta123!@# Dewi45", "letters")).toBe("Sinta Dewi");
    expect(isAllowedLockKey("A", "", 0, 0, "letters")).toBe(true);
    expect(isAllowedLockKey("7", "Sinta", 5, 5, "letters")).toBe(false);
    expect(isAllowedLockKey("@", "Sinta", 5, 5, "letters")).toBe(false);
  });

  it("structured code, uppercaseCode, slug, hex, and sha256 locks sanitize cleanly", () => {
    expect(sanitizeLockedInput("member 10!", "uppercaseCode")).toBe("MEMBER10");
    expect(sanitizeLockedInput("FACIAL-ACNE", "uppercaseCode")).toBe("FACIAL-ACNE");
    expect(sanitizeLockedInput("Klinik Estetika!", "slug")).toBe("klinikestetika");
    expect(sanitizeLockedInput("facial-acne-2026", "slug")).toBe("facial-acne-2026");
    expect(sanitizeLockedInput("INV/FN/0091 #1", "code")).toBe("INV/FN/00911");
    expect(sanitizeLockedInput("#0A6E86zz", "hex")).toBe("#0A6E86");
    expect(sanitizeLockedInput("007AFF99", "hex")).toBe("007AFF");
    expect(sanitizeLockedInput("a1b2c3xyz", "sha256")).toBe("a1b2c3");
    expect(sanitizeLockedInput("a".repeat(80), "sha256")).toHaveLength(64);
  });

  it("none lock passes through mixed number + character strings unchanged", () => {
    expect(sanitizeLockedInput("Jl. Kemang Raya No. 12B / SPF 50+", "none")).toBe("Jl. Kemang Raya No. 12B / SPF 50+");
  });
});
