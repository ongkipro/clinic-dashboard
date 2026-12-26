// HYG-AUDIT-30 (DEC-138 (7)): Unduh appears exactly where the role can open the report. The exporters are Owner and Finance; the page
// roles are the nav rows. Owner opens every report (a single-clinic owner sees every number); Finance adds Laporan Stok (stock value is
// finance's number) and Laporan Perawatan (sums only, no patient; MF-9). The DB-backed half (the CSV itself, refusals, cross-tenant) is tests/reporting/report-export.test.ts.
import { describe, expect, it } from "vitest";
import { EXPORTERS, readersOf, REPORT_IDS } from "../../src/app/(app)/laporan/_components/load";

describe("Laporan › Unduh roles (HYG-AUDIT-30)", () => {
  it("every report admits the owner; the downloaders per report are exactly the exporters among the page roles", () => {
    const unduh = Object.fromEntries(REPORT_IDS.map((id) => [id, EXPORTERS.filter((r) => readersOf(id).includes(r))]));
    expect(unduh).toEqual({
      penjualan: ["owner", "finance"], perawatan: ["owner", "finance"], pasien: ["owner"], staf: ["owner"],
      operasional: ["owner"], stok: ["owner", "finance"], marketing: ["owner"],
    });
  });
});
