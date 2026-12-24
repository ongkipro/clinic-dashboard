// A list with its open record beside it (list-record.tsx, ADAPTIVE.md section 13), as markup for each address. What needs a layout engine or a
// router (two columns, focus, scroll, back) is in persetujuan.spec.ts.
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { HomeLists } from "../../src/components/dashboard/rows-card";
import { ChooseRecord } from "../../src/components/templates/choose-record";
import { ListRecord } from "../../src/components/templates/list-record";
import { PageError } from "../../src/components/templates/page-error";
import { DetailPage, ListPage, Row, RowList } from "../../src/components/templates/templates";

const at = vi.hoisted(() => ({ path: "/p", query: "", segments: [] as string[] }));
vi.mock("next/navigation", () => ({ usePathname: () => at.path, useRouter: () => ({}), useSearchParams: () => new URLSearchParams(at.query), useSelectedLayoutSegments: () => at.segments }));

const [A, B] = ["019a29fd-05d8-750e-875b-4de1fb18d1da", "019a29fd-05d8-750e-875b-4de1fb18d1db"];
const list = h(ListPage, { pane: true, as: "section", title: "Permintaan", state: { kind: "rows" }, children: h(RowList, { label: "Menunggu", children: [A, B].map((id) => h(Row, { key: id, href: `/p/${id}`, title: id })) }) });
const record = h(DetailPage, { as: "section", title: "Diskon", back: { label: "Permintaan", href: "/p" }, sections: [{ id: "a", label: "Isi", content: "ISI" }] });
const frame = (children: React.ReactNode, slot: React.ReactNode = list) => renderToStaticMarkup(h(ListRecord, { label: "Daftar permintaan", list: slot, children }));
const go = (...segments: string[]) => Object.assign(at, { path: ["/p", ...segments].join("/"), segments });
const count = (out: string, re: RegExp) => out.match(re)?.length ?? 0;

describe("ListRecord", () => {
  beforeEach(() => go());
  it("without a record: one main, the list's title is the heading, no row is current, and the empty place says what to choose", () => {
    const out = frame(h(ChooseRecord, { title: "Pilih permintaan", text: "Isinya di sini." }));
    expect([count(out, /<main/g), count(out, /<h1/g), count(out, /aria-current="page"/g)]).toEqual([1, 1, 0]);
    expect(out.indexOf("Menunggu")).toBeLessThan(out.indexOf("Pilih permintaan"));
    expect(out).not.toContain("Lewati daftar");
  });
  it("with a record: the record's title is the only h1, its row alone is current, and the keyboard can pass the list and come back", () => {
    go(B);
    const out = frame(record);
    expect([count(out, /<main/g), count(out, /<h1/g), count(out, /aria-current="page"/g)]).toEqual([1, 1, 1]);
    expect(out).toMatch(/<h1[^>]*>Diskon/);
    expect(/<a[^>]*aria-current="page"[^>]*>/.exec(out)![0]).toContain(`/p/${B}`);
    const order = ["Lewati daftar", "Menunggu", "Kembali ke daftar", "ISI"].map((x) => out.indexOf(x));
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(order).not.toContain(-1);
  });
  it("under t4 the open record stands alone: the list is not drawn, the back link is", () => {
    go(A);
    const out = frame(record);
    expect(out).toMatch(/data-slot="record-list" class="[^"]*@t4\/page:group-has-data-\[pane=list\]\/beside:contents hidden"/);
    expect(out).toContain("[--page-back:inline-flex]");
    expect(out).toContain("@t4/page:has-data-[pane=list]:[--page-back:none]");
  });
  it("other pages under the address stand alone, without the list or a second main", () => {
    for (const path of [["baru"], ["matriks"], [A, "ubah"]]) {
      go(...path);
      expect(frame(h("main", null, "LAIN"))).toBe("<main>LAIN</main>");
    }
  });
  it("a failure in the list and in the record's place keeps one main and says itself once with a title", () => {
    const failed = h(PageError, { title: "Permintaan", message: "Belum dapat ditampilkan.", onRetry: () => {} });
    const both = frame(failed, failed);
    expect([count(both, /<main/g), count(both, /<h1/g)]).toEqual([1, 1]);
    go("baru");
    expect(frame(failed)).toMatch(/^<main[^>]*data-slot="page-error"/);
  });
});

describe("a row outside a ListRecord", () => {
  it("is a plain link: no current row and no mark for the arrow keys", () => {
    go(A);
    const out = renderToStaticMarkup(h(RowList, { label: "X", children: h(Row, { href: `/p/${A}`, title: "Satu" }) }));
    expect(out).not.toMatch(/ aria-current="| data-record="/);
  });
});

describe("HomeLists", () => {
  const of = (n: number) => Array.from({ length: n }, (_, i) => ({ key: `${i}`, href: `/x/${i}`, title: `Baris ${i}`, subtitle: "" }));
  it("shows the first five rows of each list with the way to all of them, and leaves an empty list out", () => {
    const out = renderToStaticMarkup(h(HomeLists, { lists: [{ id: "a", title: "Siapkan", href: "/a", total: 9, rows: of(7) }, { id: "b", title: "Recall", href: "/b", rows: [] }] }));
    expect(count(out, /Baris \d/g)).toBe(5);
    expect(out).toContain("Siapkan (9)");
    expect(out).toContain('href="/a"');
    expect(out).not.toContain("Recall");
  });
});
