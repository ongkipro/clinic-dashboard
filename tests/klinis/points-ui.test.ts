// Points and doses on screen (read-only view, totals) and the card "Petunjuk sebelum tindakan" of an appointment. Pure rendering, no database.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { BeforeCard } from "../../src/app/(app)/jadwal/[id]/before";
import { PointsView } from "../../src/app/(app)/pemeriksaan/point-map";
import type { Point } from "../../src/modules/treatment/point-sums";

vi.mock("server-only", () => ({}));
const text = (s: string) => s.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
const at = (x: Partial<Point>): Point => ({ template: "face_front", x: 400, y: 200, label: "Dahi kiri", dose_micro: 2_500_000, dose_unit: "unit", item_id: "i", name: "Produk A", ...x });

describe("PointsView", () => {
  it("numbers the points through every drawing and adds per product and unit", () => {
    const html = renderToStaticMarkup(createElement(PointsView, { label: "Titik rencana", points: [at({}), at({ x: 600, label: "Dahi kanan" }), at({ template: "face_left", label: "Pipi", item_id: undefined, name: undefined, dose_unit: "ml", dose_micro: 300_000 })] }));
    expect(html.match(/<svg/g)).toHaveLength(2);
    expect(html).toContain("Titik rencana, Wajah depan: 2 titik");
    expect(text(html)).toContain("Produk A: 5 unit di 2 titik");
    expect(text(html)).toContain("Tanpa nama produk: 0,3 ml di 1 titik");
    expect(html).not.toMatch(/<(input|button)/);
    expect(html.match(/Kanan pasien<\/text>/g)).toHaveLength(1); // the front view names the sides; a side view needs none
    expect(html.indexOf("Kanan pasien")).toBeLessThan(html.indexOf("Kiri pasien"));
  });
});

describe("Petunjuk sebelum tindakan on an appointment", () => {
  const card = (late: boolean, days: number | null = 7) => text(renderToStaticMarkup(createElement(BeforeCard, { id: "a1", day: "2027-01-05", late, b: { name: "Peeling Ringan", text: "Hindari matahari.", days, clinic: "Klinik Uji" } })));
  it("gives the first day, the text, the medicine line, Salin Teks and Cetak", () => {
    const t = card(false);
    for (const w of ["Mulai 29 Des 2026, 7 hari sebelum tindakan.", "Hindari matahari.", "Jangan menghentikan obat dari dokter", "Salin Teks", "Cetak"]) expect(t).toContain(w);
    expect(t).not.toContain("sudah lewat");
    expect(card(false, null)).not.toContain("Mulai ");
  });
  it("says so when the first day is past, and never blocks", () => expect(card(true)).toContain("Tanggal mulainya sudah lewat"));
});
