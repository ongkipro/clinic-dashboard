// The rows of Siapkan and Serahkan (S-apotek-11, S-care-16, S-care-17): the place in words instead of a field on every row, no button for what has too
// little there, and a counter sale that does not look like a person. Markup only.
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push() {}, refresh() {} }), usePathname: () => "/apotek/siapkan", useSearchParams: () => new URLSearchParams() }));
vi.mock("../../src/app/(app)/apotek/actions", () => new Proxy({}, { get: (_, k) => (k === "then" ? undefined : async () => ({})), has: () => true }));
const { PrepareForm } = await import("../../src/app/(app)/apotek/forms");
const { WhoCell } = await import("../../src/app/(app)/apotek/who");

const ctx = { t: "t", b: "b", r: "pharmacist", s: "s" } as never;
const depots = [{ id: "g", name: "Gudang", kind: "gudang" }, { id: "a", name: "Apotek", kind: "apotek" }, { id: "r", name: "Ruang 1", kind: "ruang" }];
const row = (x: object = {}) => renderToStaticMarkup(h(PrepareForm, { ctx, dispensing: "d", name: "Serum", depots, depot: "g", ...x }));

it("a row says where the goods come from and sends that place", () => {
  const html = row();
  expect(html).toContain("Dari Gudang");
  expect(html).toMatch(/<input type="hidden" name="depot" value="g"\/>/);
  expect(html).toContain(">Ganti</button>");
  expect(html).toMatch(/>Siapkan<\/button>/);
  expect(html).not.toContain("Ambil dari</label>");
});
it("one place leaves nothing to change; too little there: no Siapkan before another place is chosen; no known place: the field stands open", () => {
  expect(row({ depots: depots.slice(0, 1) })).not.toContain("Ganti");
  const short = row({ short: true });
  expect(short).toContain(">Ganti</button>");
  expect(short).not.toContain("Siapkan</button>");
  const open = row({ depot: null });
  expect(open).not.toContain("Dari ");
  expect(open).toContain("Siapkan</button>");
});
it("a counter sale has the bill's number under its name and no initials; a patient keeps both", () => {
  const sale = renderToStaticMarkup(h(WhoCell, { patient: { patient_id: null, name: "Penjualan langsung INV-KMG-202612-0108" }, detail: "Tanpa nama pasien" }));
  expect(sale).toContain("INV-KMG-202612-0108");
  expect(sale).not.toContain(">PI<");
  expect(renderToStaticMarkup(h(WhoCell, { patient: { patient_id: "p", name: "Bella Kusuma" }, detail: "RM-1" }))).toContain(">BK<");
});
