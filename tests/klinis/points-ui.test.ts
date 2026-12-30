// Points and doses on screen (read-only view, totals), draggable editor points (Row K7), and the card "Petunjuk sebelum tindakan" of an appointment. Pure rendering, no database.
import { createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { Point } from "../../src/modules/treatment/point-sums";

const h = vi.hoisted(() => ({ active: false, slots: [] as unknown[], at: 0, again: false, last: null as unknown }));
vi.mock("react", async (orig) => {
  const real = await orig<typeof import("react")>();
  const slot = (first: () => unknown) => { const i = h.at++; if (!(i in h.slots)) h.slots[i] = first(); return i; };
  return {
    ...real,
    useState: ((first: unknown) => {
      if (!h.active) return real.useState(first as never);
      const i = slot(() => (typeof first === "function" ? (first as () => unknown)() : first));
      return [h.slots[i], (v: unknown) => { h.slots[i] = typeof v === "function" ? (v as (o: unknown) => unknown)(h.slots[i]) : v; h.again = true; }];
    }) as typeof real.useState,
    useRef: ((first: unknown) => (h.active ? h.slots[slot(() => ({ current: first }))] : real.useRef(first))) as typeof real.useRef,
    useId: (() => (h.active ? "id" : real.useId())) as typeof real.useId,
  };
});
vi.mock("server-only", () => ({}));

const { BeforeCard } = await import("../../src/app/(app)/jadwal/[id]/before");
const { PointsView } = await import("../../src/app/(app)/pemeriksaan/point-map");
const { movedTo, PointsEditor } = await import("../../src/app/(app)/pemeriksaan/points-editor");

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

describe("Row K7: movedTo and dragging points in PointsEditor", () => {
  it("movedTo follows a proposed name, keeps a custom name, and clamps coordinates to 0..1000", () => {
    const proposed = { template: "face_front", x: 700, y: 200, label: "Dahi kiri", dose: "4", item: "p1", unit: "unit" };
    expect(movedTo(proposed, 300, 200)).toEqual({ ...proposed, x: 300, y: 200, label: "Dahi kanan" });
    const custom = { ...proposed, label: "Bekas luka dahi" };
    expect(movedTo(custom, 300, 200)).toEqual({ ...custom, x: 300, y: 200, label: "Bekas luka dahi" });
    expect(movedTo(proposed, -40, 1250)).toMatchObject({ x: 0, y: 1000 });
  });

  type El = ReactElement<Record<string, unknown> & { children?: ReactNode }>;
  const all = (n: unknown): El[] => Array.isArray(n) ? n.flatMap(all) : isValidElement(n) ? [n as El, ...Object.values((n as El).props).flatMap((v) => (typeof v === "object" ? all(v) : []))] : [];
  function open<P>(component: (p: P) => ReactNode, props: P) {
    h.slots = [];
    return () => {
      h.active = true;
      try {
        do { h.at = 0; h.again = false; h.last = component(props); } while (h.again);
        return all(h.last);
      } finally {
        h.active = false;
      }
    };
  }

  it("press on a point selects without adding a point; drag moves it and keeps the dose; tap beside it adds one", () => {
    const first: Point[] = [{ template: "face_front", x: 700, y: 200, label: "Dahi kiri", dose_micro: 4_000_000, dose_unit: "unit", item_id: "p1" }];
    const now = open(PointsEditor, { products: [{ id: "p1", name: "Toksin A" }], first });
    const rect = { left: 0, top: 0, width: 1000, height: 1000 };
    const svgEl = { getBoundingClientRect: () => rect };
    const pts = (els: El[]) => JSON.parse(String(els.find((e) => e.props.name === "points")!.props.value)) as { x: number; y: number; label: string; dose: string; item: string; unit: string }[];
    const svgOf = (els: El[]) => els.find((e) => e.type === "svg")!;
    const gripOf = (els: El[]) => els.find((e) => e.type === "g" && e.props["data-point"] === 0)!;

    const els0 = now();
    expect(els0.some((e) => typeof e.props.children === "string" && e.props.children.includes("Geser titik untuk memindahkannya."))).toBe(true);
    // Press on point 0 (< 12 units move) + trailing click on svg: selects only, no new point added, position unchanged
    const capture = vi.fn();
    const gTarget = { ownerSVGElement: svgEl, setPointerCapture: capture };
    (svgOf(els0).props.onPointerDownCapture as () => void)();
    (gripOf(els0).props.onPointerDown as (e: object) => void)({ pointerId: 1, clientX: 700, clientY: 200, currentTarget: gTarget, stopPropagation: () => {} });
    expect(capture).toHaveBeenCalledWith(1);
    const elsPicked = now();
    expect(elsPicked.some((e) => e.type === "circle" && e.props.r === "40" && e.props.fill === "transparent")).toBe(true);
    (gripOf(elsPicked).props.onPointerMove as (e: object) => void)({ pointerId: 1, clientX: 705, clientY: 204, currentTarget: gTarget });
    (gripOf(now()).props.onPointerUp as (e: object) => void)({ pointerId: 1, currentTarget: gTarget });
    (svgOf(now()).props.onClick as (e: object) => void)({ clientX: 705, clientY: 204, currentTarget: svgEl });
    expect(pts(now())).toHaveLength(1);
    expect(pts(now())[0]).toMatchObject({ x: 700, y: 200, label: "Dahi kiri", dose: "4", item: "p1", unit: "unit" });

    // Drag point 0 to the right side of the forehead (x=300, y=200): moves, updates proposed label, keeps dose/item/unit; trailing click adds nothing
    (svgOf(now()).props.onPointerDownCapture as () => void)();
    (gripOf(now()).props.onPointerDown as (e: object) => void)({ pointerId: 2, clientX: 700, clientY: 200, currentTarget: gTarget, stopPropagation: () => {} });
    (gripOf(now()).props.onPointerMove as (e: object) => void)({ pointerId: 2, clientX: 300, clientY: 200, currentTarget: gTarget });
    (gripOf(now()).props.onPointerUp as (e: object) => void)({ pointerId: 2, currentTarget: gTarget });
    (svgOf(now()).props.onClick as (e: object) => void)({ clientX: 300, clientY: 200, currentTarget: svgEl });
    expect(pts(now())).toHaveLength(1);
    expect(pts(now())[0]).toMatchObject({ x: 300, y: 200, label: "Dahi kanan", dose: "4", item: "p1", unit: "unit" });

    // Pressed beside its middle: it moves by the way of the finger and does not jump under it
    (svgOf(now()).props.onPointerDownCapture as () => void)();
    (gripOf(now()).props.onPointerDown as (e: object) => void)({ pointerId: 3, clientX: 330, clientY: 210, currentTarget: gTarget, stopPropagation: () => {} });
    (gripOf(now()).props.onPointerMove as (e: object) => void)({ pointerId: 3, clientX: 350, clientY: 210, currentTarget: gTarget });
    (gripOf(now()).props.onPointerUp as (e: object) => void)({ pointerId: 3, currentTarget: gTarget });
    expect(pts(now())).toHaveLength(1);
    expect(pts(now())[0]).toMatchObject({ x: 320, y: 200, dose: "4" });

    // Tap beside it adds a second point
    (svgOf(now()).props.onPointerDownCapture as () => void)();
    (svgOf(now()).props.onClick as (e: object) => void)({ clientX: 500, clientY: 850, currentTarget: svgEl });
    expect(pts(now())).toHaveLength(2);
    expect(pts(now())[1]).toMatchObject({ x: 500, y: 850, label: "Dagu", dose: "" });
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
