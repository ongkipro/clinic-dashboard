// The page templates follow the tiers of the page (ADAPTIVE.md): columns that give way, the side column of a list and of a record, form and settings columns, limits. Markup only; the widths themselves are measured in the browser (adaptive.spec.ts).
import { readdirSync, readFileSync } from "node:fs";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { type DataColumn, DataTable, UntilTier } from "../../src/components/templates/data-table";
import { FormColumns, FormFoot } from "../../src/components/templates/form-page";
import { LinkCards, PaneList, TableOrRows, WorkRow } from "../../src/components/templates/rows";
import { SettingsFrame } from "../../src/components/templates/settings-frame";
import { DetailPage, type DetailPageProps, KpiRow, ListPage, RowList } from "../../src/components/templates/templates";

const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el);
type R = { name: string; kind: string; sum: string };
const rows: R[] = [{ name: "Serum", kind: "Produk", sum: "3" }];
const columns: [DataColumn<R>, ...DataColumn<R>[]] = [
  { id: "n", label: "Item", cell: (r) => h("span", null, r.name, h(UntilTier, { at: "t3", children: r.kind })) },
  { id: "k", label: "Jenis", at: "t3", cell: (r) => r.kind, total: "-" },
  { id: "s", label: "Jumlah", numeric: true, cell: (r) => r.sum, total: "3" },
];
const table = html(h(DataTable<R>, { caption: "Stok", columns, rows }));

describe("columns by priority (DataTable at)", () => {
  it("head, cell and total of the column wait for the same tier, and print shows them", () => {
    for (const tag of ["th", "td"]) expect(table.match(new RegExp(`<${tag}[^>]*class="[^"]*hidden @t3/page:table-cell print:table-cell`, "g")), tag).toHaveLength(tag === "th" ? 1 : 2);
  });
  it("until then its value stands in the first cell; the narrow list does not say it twice", () => {
    expect(table).toContain('block @t3/page:hidden print:hidden">Produk</span>');
    const list = table.slice(table.indexOf('<ul aria-label="Stok"'));
    expect(list).not.toContain(">Jenis<");
    expect(list).toContain(">Jumlah<");
  });
  it("a short value stays on one line, so a number is never parted from its unit; a longer one may break", () => {
    const cell = (v: string) => /<td[^>]*>/.exec(html(h(DataTable<R>, { caption: "X", columns: [columns[0], { id: "a", label: "A", cell: () => v }], rows })))![0];
    expect(cell("20 botol")).toContain("whitespace-nowrap");
    expect(cell("Gentle Amino Facial Wash")).not.toContain("whitespace-nowrap");
  });
  it("a table whose columns give way starts at 32em, in TableOrRows too; others by their number of columns", () => {
    const plain: typeof columns = [columns[0], columns[2]];
    const list = (c: typeof columns, more: object = {}) => html(h(TableOrRows<R>, { label: "X", columns: c, rows, rowKey: (r) => r.name, row: (r) => h("li", { key: r.name }), ...more }));
    expect(table).toContain("@min-[32em]:block");
    expect(html(h(DataTable<R>, { caption: "X", columns: plain, rows }))).toContain("@min-[40em]:block");
    expect(html(h(DataTable<R>, { caption: "X", columns: Array.from({ length: 6 }, (_, i) => ({ ...columns[2]!, id: `${i}` })) as never, rows }))).toContain("@min-[48em]:block");
    expect(list(columns)).not.toContain("@min-[40em]:block");
    expect(list(plain)).not.toContain("@min-[32em]:block");
    expect(list(plain, { wide: true }).match(/@min-\[64em\]:block/g)).toHaveLength(2); // the table inside waits for the same width
  });
  it("the words of a quiet button that begins a cell stand under the label of its column", () => {
    expect(wide(2)).toMatch(/<td[^>]*data-variant=ghost\]:first-child\]:-ms-4/);
  });
  const wide = (n: number, more: object = {}) => html(h(DataTable<object>, { caption: "X", rows: [{}], columns: Array.from({ length: n }, (_, i) => ({ id: `${i}`, label: "K", cell: () => "1", ...(i === 0 ? more : {}) })) as never }));
  it("a table fills its place; only two or three columns with a number outside the card of a list end with their content, at a least width", () => {
    const least = (n: number, more?: object) => /@t3\/page:not-in-data-\[slot=list-card\]:w-fit max-w-full @t3\/page:min-w-\[min\(100%,(\d+em)\)\]/.exec(wide(n, more))?.[1];
    expect([2, 3, 4, 7].map((n) => least(n, { numeric: true }))).toEqual(["56em", "84em", undefined, undefined]);
    expect([1, 2, 3].map((n) => least(n))).toEqual([undefined, undefined, undefined]);
    expect(wide(4)).not.toContain("w-fit");
  });
  it("fill: the column with the longest text takes the spare room from t4, once", () => {
    expect(wide(4, { fill: true }).match(/<th[^>]*@t4\/page:w-2\/5 @t5\/page:w-1\/2/g)).toHaveLength(1);
    expect(wide(4)).not.toContain("w-2/5");
  });
});

describe("ListPage", () => {
  const page = (more: object = {}, state: object = { kind: "rows" }) => html(h(ListPage, { title: "Lead", state: state as never, ...more }, h(DataTable<R>, { caption: "Lead", columns, rows })));
  it("a list fills the page, with rows and with none; only a page of form sections ends early", () => {
    for (const out of [page(), page({}, { kind: "filtered-empty", message: "Kosong.", clearHref: "/x" }), page({ side: { content: "SAMPING" } })]) expect(out).toMatch(/^<main class="(?![^"]*max-w-)[^"]*"/);
    expect(page({ end: "form" })).toMatch(/^<main class="[^"]*@t3\/page:max-w-\[64em\]/);
  });
  it("pane: only a list with something to choose stands beside the record; its rows scroll under the toolbar", () => {
    const pane = (state?: object) => page({ pane: true }, state);
    expect(pane()).toMatch(/^<main data-pane="list" class="[^"]*@t4\/page:contents/);
    expect(pane()).toMatch(/data-slot="list-body"[\s\S]*data-slot="list-card"[\s\S]*data-slot="list-rows" class="[^"]*@t4\/page:overflow-y-auto/);
    expect(pane({ kind: "filtered-empty", message: "Kosong.", clearHref: "/x" })).toContain('data-pane="list"');
    expect(pane({ kind: "loading" })).toContain('data-pane="list"');
    for (const out of [page(), pane({ kind: "empty", message: "Kosong." }), pane({ kind: "error", message: "X", retryHref: "/x" }), pane({ kind: "permission", object: "x", page: "/x", role: "owner" })]) expect(out).not.toContain("data-pane");
  });
  it("the side stands after the list, from t5 by itself, from another tier or under the list when asked, and only beside rows", () => {
    const side = (more: object = {}) => page({ side: { content: "SAMPING", ...more } });
    expect(side()).toMatch(/@t5\/page:grid-cols-\[minmax\(0,1fr\)_24em\].*list-card.*data-slot="list-side" class="[^"]*hidden @t5\/page:grid">SAMPING/);
    expect(side({ from: "t4", below: true })).toMatch(/@t4\/page:grid-cols-\[minmax\(0,1fr\)_24em\]/);
    expect(side({ below: true })).not.toMatch(/data-slot="list-side" class="[^"]*hidden/);
    expect(page({ side: { content: "SAMPING" } }, { kind: "empty", message: "Kosong." })).not.toContain("SAMPING");
  });
});

describe("DetailPage", () => {
  const main = { id: "a", label: "IDENTITAS", content: "x" }, aside = { id: "b", label: "KONTAK", side: true, content: "y" };
  const page = (more: Partial<DetailPageProps>) => html(h(DetailPage, { title: "X", sections: [main], ...more }));
  it("without side content there is one column and no empty one", () => {
    expect(page({})).not.toMatch(/<aside|<nav|page:grid-cols-\[/);
  });
  it("side sections and history are one column until t5, then one each; with only one of them there is no third column", () => {
    const both = page({ sections: [main, aside], timeline: [], auditHref: "/audit" });
    expect(both).toContain("@t5/page:grid-cols-[minmax(0,1fr)_25em_25em]");
    expect(both).toContain("@t5/page:col-span-2");
    const at = ["IDENTITAS", "<aside", "KONTAK", "Riwayat</h2>", "Lihat jejak audit"].map((x) => both.indexOf(x));
    expect(at).toEqual([...at].sort((a, b) => a - b));
    expect(at).not.toContain(-1);
    for (const one of [page({ sections: [main, aside] }), page({ timeline: [] }), page({ sections: [main, aside], auditHref: "/audit" })]) {
      expect(one).toContain("@t5/page:grid-cols-[minmax(0,1fr)_25em]");
      expect(one).not.toContain("_25em_25em");
    }
  });
});

describe("rows, cards, forms, settings", () => {
  it("PaneList marks the open record and loads none of them ahead", () => {
    const out = html(h(PaneList, { label: "Permintaan", items: [{ key: "1", href: "/p/1", title: "Diskon", note: "Rina", current: true }, { key: "2", href: "/p/2", title: "Refund" }] }));
    expect(out.match(/aria-current="page"/g)).toHaveLength(1);
    expect(out).toMatch(/aria-current="page"[^>]*href="\/p\/1"|href="\/p\/1"[^>]*aria-current="page"/);
    const source = readFileSync("src/components/templates/rows.tsx", "utf8");
    expect(source.slice(source.indexOf("function PaneList"), source.indexOf("function RowMenu"))).toContain("prefetch={false}");
  });
  it("a worklist row says whether it carries a track, which sets where its list ends outside a card", () => {
    const list = (track: boolean) => html(h(RowList, { label: "X", children: h(WorkRow, { name: "Sinta" }, track ? h("i") : undefined) }));
    expect(list(false)).toContain('data-work="line"');
    expect(list(true)).toContain('data-work="track"');
    expect(list(true)).toContain("max-w-[52em]");
  });
  it("link cards go to one, two, three and four across; one or two figures end early, more fill the row", () => {
    expect(html(h(LinkCards, { label: "X", items: [] }))).toContain("@t2/page:grid-cols-2 @t2/page:gap-4 @t3/page:grid-cols-3 @t5/page:grid-cols-4");
    const kpi = (n: number) => html(h(KpiRow, { items: Array.from({ length: n }, (_, i) => ({ label: `${i}`, value: "1", basis: "x" })) }));
    expect([1, 2, 4].map((n) => /<dl class="[^"]*?(?<![:\w])(max-w-\S+?)(?=[ "])/.exec(kpi(n))?.[1])).toEqual(["max-w-80", "max-w-[57em]", undefined]);
    expect([2, 3, 4].map((n) => kpi(n).includes("@t2/page:grid-cols-3"))).toEqual([false, true, false]); // three stand in one row on an upright tablet, never two and one
  });
  it("the form's side column follows the fields, and the foot after it ends the main column", () => {
    const out = html(h("form", null, h(FormColumns, { side: "SAMPING", children: "UTAMA" }), h(FormFoot, null, "SIMPAN")));
    expect(out).toContain("@t3/page:grid-cols-[minmax(0,2fr)_minmax(0,1fr)] @t5/page:grid-cols-[minmax(0,56em)_26em]");
    expect(["UTAMA", "SAMPING", "SIMPAN"].map((x) => out.indexOf(x)).every((x, i, l) => x > (l[i - 1] ?? -1))).toBe(true);
    expect(out).toContain('data-slot="form-columns"');
  });
  it("the actions of a record fill a wide page: the side cards take the rest in pairs, and the frame does not end the page early", () => {
    const out = html(h(FormColumns, { record: true, side: "SAMPING", children: "UTAMA" }));
    expect(out).toContain('data-fills=""');
    expect(out).toContain("@t5/page:grid-cols-[minmax(0,64em)_minmax(26em,1fr)]");
    expect(html(h(FormColumns, { side: "SAMPING", children: "UTAMA" }))).not.toContain("data-fills");
  });
  it("a record ends at the same edge with and without a side column", () => {
    const edge = (side: boolean) => /<main class="[^"]*?(@t\d\/page:max-w-\S+?)[" ]/.exec(html(h(DetailPage, { title: "X", sections: [{ id: "a", label: "A", content: "y", side }] })))![1];
    expect(edge(false)).toBe(edge(true));
  });
  it("the settings cards end at 64em and the section column never locks a low window", () => {
    const out = html(h(SettingsFrame, { label: "Bagian", items: [{ href: "/a", label: "A", icon: h("svg"), active: true }], children: "ISI" }));
    expect(out).toMatch(/max-w-\[64em\][^"]*">ISI/);
    expect(out).toContain("[@media(min-height:40rem)]:sticky");
    expect(out).not.toMatch(/(^|[ "])sticky/);
  });
});

describe("one set of steps", () => {
  it("no template arranges by the window or by an old step, and the frame ends at 160em", () => {
    const dir = "src/components/templates";
    for (const f of readdirSync(dir)) expect(readFileSync(`${dir}/${f}`, "utf8"), f).not.toMatch(/(min-\[(900|1024|1180)px\]|@min-\[(52rem|68em)\]|@\[60rem\]):grid-cols|orientation:|\border-(first|last|\d)/);
    const frame = readFileSync("src/app/(app)/layout.tsx", "utf8");
    expect(frame).toContain('"min-w-0 max-w-[160em] ');
    for (const slot of ["[data-slot=form-columns]:not([data-fills])", "[data-slot=settings-frame]:not([data-fills])"]) expect(frame).toContain(`[&>main:has(${slot})]:max-w-`); // the slots the parts carry, above
  });
});
