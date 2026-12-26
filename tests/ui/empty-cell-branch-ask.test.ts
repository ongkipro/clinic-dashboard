// An empty cell is said in words, and the branch question keeps the filters of the page.
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ redirect: vi.fn(), usePathname: () => "/jadwal", useRouter: () => ({}), useSearchParams: () => new URLSearchParams() }));
const { DataTable } = await import("../../src/components/templates/data-table");
const { AskBranch } = await import("../../src/app/(app)/pembelian/frame");

it("a cell of only '-' reads Tidak ada in the table and in the rows; another value stays as it is", () => {
  type R = { id: string; a: string; b: string };
  const out = renderToStaticMarkup(h(DataTable<R>, { caption: "Uang", columns: [{ id: "id", label: "Nama", cell: (r) => r.id }, { id: "a", label: "A", cell: (r) => r.a }, { id: "b", label: "B", cell: (r) => r.b }], rows: [{ id: "x", a: "-", b: "-5" }] }));
  const table = out.slice(out.indexOf("<table"), out.indexOf("</table>"));
  expect(table.match(/Tidak ada/g)).toHaveLength(1);
  expect(out.slice(out.lastIndexOf("</table>")).match(/Tidak ada/g)).toHaveLength(1);
  expect(table).toContain("-5");
});

it("the branch question links to the same page with its filters", () => {
  const out = renderToStaticMarkup(h(AskBranch, { branches: [{ id: "b1", name: "Kemang" }, { id: "b2", name: "Senopati" }], path: "/jadwal", keep: { tanggal: "2026-12-25", cabang: "lama" } })).replaceAll("&amp;", "&");
  const hrefs = [...out.matchAll(/href="([^"]+)"/g)].map((m) => new URL(m[1], "http://x").searchParams);
  expect(hrefs.map((q) => [q.get("cabang"), q.get("tanggal")])).toEqual([["b1", "2026-12-25"], ["b2", "2026-12-25"]]);
});
