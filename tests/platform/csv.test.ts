import { describe, expect, it } from "vitest";
import { csvCell as report } from "../../src/app/(app)/laporan/_components/export";
import { csvCell as ledger } from "../../src/modules/accounting/subledgers/subledgers";
import { csvCell as audit } from "../../src/modules/vendor/console/audit.export";

describe("spreadsheet exports", () => {
  it.each(["\u000bCabang", "\u001fStaf", "\u007fKlinik"])("treats a leading control as text in every CSV: %j", (name) => {
    expect([report(name), ledger(name), audit(name)]).toEqual([`"'${name}"`, `'${name}`, `'${name}`]);
  });

  it("keeps signed rupiah numeric and audit fields textual, with each export's quoting", () => {
    expect([report("-5000"), ledger("-5000"), audit("-5000")]).toEqual(['"-5000"', "-5000", "'-5000"]);
    for (const cell of [report, ledger, audit]) {
      expect(cell('Rini, "A"')).toBe('"Rini, ""A"""');
      expect(cell("  +62").replaceAll('"', "")).toBe("'  +62");
    }
  });
});
