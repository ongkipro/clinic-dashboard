// AU-money-17 and 19: the sentence for a period the readers do not give, and the filters of Mutasi Pembayaran.
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { periodNotice } = await import("../../src/components/ui/period-notice");
const { narrowRows, parseNarrow } = await import("../../src/app/(app)/keuangan/mutasi/data");

const M = "11111111-1111-4111-8111-111111111111";
describe("the period", () => {
  const shown = { from: "2026-12-01", to: "2026-12-25" };
  it("over 366 days says so and what is shown instead", () => {
    const t = periodNotice({ from: "2025-10-01", to: "2026-12-20" }, shown);
    expect(t).toContain("Periode paling lama 366 hari.");
    expect(t).toMatch(/Yang tampil sekarang 1 Des\w* 2026 – 25 Des\w* 2026\./);
  });
  it("no period at all has another sentence; the period shown, or none asked, has none", () => {
    expect(periodNotice({ from: "2026-12-20", to: "2026-12-01" }, shown)).toContain("Periode itu tidak bisa dipakai.");
    expect(periodNotice({ from: "besok", to: "2026-12-01" }, shown)).toContain("Periode itu tidak bisa dipakai.");
    for (const asked of [{ from: null, to: null }, shown, { from: shown.from, to: null }]) expect(periodNotice(asked, shown)).toBeNull();
  });
});

describe("Mutasi Pembayaran", () => {
  const row = (o: object) => ({ day: "2026-12-20", branchId: "b", branchName: "Kemang", dim: "cash", amount: 1, sourceKind: "payment", sourceId: "x", sourceRef: "Struk KW-KMG-202612-0142", ...o });
  const rows = [row({}), row({ dim: "edc", machineId: M, sourceRef: "Struk KW-KMG-202612-0143" }), row({ dim: "edc", sourceRef: "Struk KW-KMG-202612-0144" }), row({ sourceKind: "refund", sourceRef: "KW0142" })] as never;
  const refs = (sp: Record<string, string>) => narrowRows(rows, parseNarrow(sp)).map((r) => r.sourceRef.slice(-4));
  it("one receipt number, one method, one machine", () => {
    expect(refs({ struk: " kw-kmg-202612-0142 " })).toEqual(["0142"]);
    expect(refs({ struk: "Struk KW-KMG-202612-0143" })).toEqual(["0143"]);
    expect(refs({ metode: "edc" })).toEqual(["0143", "0144"]);
    expect(refs({ mesin: M })).toEqual(["0143"]);
    expect(refs({ metode: "cash", mesin: M })).toEqual([]);
  });
  it("a word that is no method or machine is no filter", () => {
    expect(parseNarrow({ metode: "'; drop", mesin: "x", struk: "" })).toEqual({ method: null, machine: null, receipt: null });
    expect(refs({ mesin: "x" })).toHaveLength(4);
  });
});
