import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { regroup } from "../../src/app/(app)/katalog/form-parts";
import { typedAmount } from "../../src/lib/form";
import { FormInput, isAllowedLockKey, numberFault, sanitizeLockedInput } from "../../src/components/ui/form-input";

describe("FormInput input-locking contract", () => {
  it("a pasted code keeps its six digits: the browser is given no maxlength that would cut the spaces first (AU-people-settings-18)", () => {
    const html = (lock: "digitCode" | "code") => renderToStaticMarkup(createElement(FormInput, { lock, name: "code", maxLength: 6 }));
    expect(html("digitCode")).not.toMatch(/maxlength/i);
    expect(html("code")).toMatch(/maxlength="6"/i);
    expect(["123 456", "123-456", " 123456 "].map((x) => sanitizeLockedInput(x, "digitCode"))).toEqual(["123456", "123456", "123456"]);
  });

  it("digits lock takes letters off around the number, keeps its marks as typed and blocks e/E/+/letters/symbols", () => {
    expect(["Rp 250.000,-", "12 pcs", "1 000"].map((x) => sanitizeLockedInput(x, "digits"))).toEqual(["250.000", "12", "1000"]);
    expect(sanitizeLockedInput("1/2", "digits")).toBe("1/2"); // refused in the field, not 12
    expect(sanitizeLockedInput("3171-0123-4567-0001", "digitCode")).toBe("3171012345670001");
    expect([".", ",", "e"].map((k) => isAllowedLockKey(k, "2", 1, 1, "digits"))).toEqual([true, true, false]); // a mark is seen, never swallowed
    expect([".", "-", "5"].map((k) => isAllowedLockKey(k, "2", 1, 1, "digitCode"))).toEqual([false, false, true]);
    expect(isAllowedLockKey("5", "", 0, 0, "digits")).toBe(true);
    expect(isAllowedLockKey("e", "1", 1, 1, "digits")).toBe(false);
    expect(isAllowedLockKey("E", "1", 1, 1, "digits")).toBe(false);
    expect(isAllowedLockKey("+", "", 0, 0, "digits")).toBe(false);
    expect(isAllowedLockKey("-", "5", 1, 1, "digits")).toBe(false);
    expect(isAllowedLockKey("Backspace", "123", 3, 3, "digits")).toBe(true);
    expect(sanitizeLockedInput("-500000abc", "signedDigits")).toBe("-500000");
    expect(numberFault(sanitizeLockedInput("50-00", "signedDigits"), "signedDigits")).not.toBeNull();
    expect(isAllowedLockKey("-", "", 0, 0, "signedDigits")).toBe(true);
    expect(isAllowedLockKey("-", "50", 2, 2, "signedDigits")).toBe(false);
    expect(isAllowedLockKey("a", "-50", 3, 3, "signedDigits")).toBe(false);
  });

  it("a minus never becomes a plus: it stays at the start, the browser refuses the form and no amount line stands under it (F02)", () => {
    for (const lock of ["digits", "rupiah", "decimal"] as const) {
      expect(isAllowedLockKey("-", "", 0, 0, lock)).toBe(true);
      expect(isAllowedLockKey("-", "-5", 0, 0, lock)).toBe(false);
      for (const raw of ["-50000", "\u221250000", "Rp -50000", " - 50000"]) expect(sanitizeLockedInput(raw, lock), raw).toBe("-50000");
      const input = renderToStaticMarkup(createElement(FormInput, { lock, name: "amount", preview: "rupiah", defaultValue: "-50000" }));
      expect(input).not.toContain("Rp50");
      const pattern = new RegExp(`^(?:${/pattern="([^"]+)"/.exec(input)![1]})$`, "v");
      expect(["-50000", "50.000", "2,5"].map((x) => pattern.test(x))).toEqual([false, true, lock === "decimal"]);
      expect(numberFault("-50000", lock)).toBe("Angka tidak boleh minus.");
    }
    expect(sanitizeLockedInput("250.000,-", "rupiah")).toBe("250.000");
    expect([typedAmount("-50.000"), typedAmount("50.000"), typedAmount("")]).toEqual([0, 50_000, 0]);
    expect(regroup("-50000", 6, false)).toEqual({ value: "-50.000", caret: 7 });
  });

  it("a batch number keeps the marks a box carries, in capitals", () => {
    expect(sanitizeLockedInput("pdn.26/01-a_b", "batch")).toBe("PDN.26/01-AB");
    expect(isAllowedLockKey("/", "PDN", 3, 3, "batch")).toBe(true);
    expect(isAllowedLockKey("_", "PDN", 3, 3, "batch")).toBe(false);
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
