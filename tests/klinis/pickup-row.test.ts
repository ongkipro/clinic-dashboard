// Resep Berlanjut: a prescription that went back to the doctor offers nothing to take, in the words of the row and of its button.
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { next, what } from "../../src/app/(app)/apotek/resep/row";
import type { PickupRow } from "../../src/modules/pharmacy/pickups";

const row = (x: Partial<PickupRow>) => ({ item_id: "i", patient: { name: "Pasien Uji" }, item: { name: "Krim Uji", unit: "tube" }, kind: "rest", round: 1, repeats: 0, handed: 0, left: 1, pickup: null, ...x }) as unknown as PickupRow;

describe("Resep Berlanjut row", () => {
  it("names what may be taken only while it may be taken", () => {
    expect(what(row({}))).toMatch(/1 tube/);
    const back = row({ pickup: { id: "p", kind: "rest", quantity: 1, state: "doctor", requested_at: "2026-12-24T01:00:00Z" } });
    expect(what(back)).toBe("Menunggu resep baru dari dokter");
    expect(renderToStaticMarkup(next(back))).toContain("Lihat");
    expect(renderToStaticMarkup(next(row({})))).toContain("Buka");
  });
});
