// The shared page header (system review L-UX4-D §3.2, UX4D-05 and UX4D-06): slots and their order, and the static rules that keep
// pages on it. Widths, positions and target sizes are measured in the browser (jadwal.spec.ts, menu.spec.ts).
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DashboardHeader } from "../../src/components/dashboard/page";
import { menuFor, pageTabsFor, ROLE_LABEL } from "../../src/components/shell/nav";
import { DataTable, Pager, pageNumbers } from "../../src/components/templates/data-table";
import { DetailPage, ListPage, PageTitle, RowList } from "../../src/components/templates/templates";
import { TitleTabsProvider } from "../../src/components/templates/title-tabs";

const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el);
const order = (out: string, parts: string[]) => parts.map((p) => out.indexOf(p));

describe("PageTitle", () => {
  it("reads back, title, status, subtitle, meta, secondary, primary, in that order", () => {
    const out = html(h(PageTitle, {
      title: "Rina", subtitle: "RM-1", back: { label: "Daftar Pasien", href: "/pasien" }, status: { tone: "success", label: "Aktif" },
      meta: "Terakhir dibuat 1 Des", secondary: [{ label: "Lihat Tagihan", href: "/kasir" }], action: { label: "Buat Janji", href: "/jadwal" },
    }));
    const at = order(out, ["Daftar Pasien", "<h1", "Aktif", "RM-1", "Terakhir dibuat", "Lihat Tagihan", "Buat Janji"]);
    expect(at).not.toContain(-1);
    expect(at).toEqual([...at].sort((a, b) => a - b));
    expect(out).toMatch(/<a [^>]*data-slot="page-back"[^>]*href="\/pasien"|<a [^>]*href="\/pasien"[^>]*data-slot="page-back"/);
    expect(out.match(/Buat Janji/g)).toHaveLength(1);
  });
  it("a title alone has no action group, so nothing reserves room for a phone action", () => {
    const out = html(h(PageTitle, { title: "Bantuan" }));
    expect(out).not.toContain("page-primary");
    expect(out).not.toContain("<a");
  });
  it("one secondary link stays a button; two or more add Lainnya, and only the first two show inline", () => {
    const links = ["Satu", "Dua", "Tiga"].map((label) => ({ label, href: `/${label}` }));
    expect(html(h(PageTitle, { title: "X", secondary: links.slice(0, 1) }))).not.toContain("Lainnya");
    const out = html(h(PageTitle, { title: "X", secondary: links }));
    expect(out).toContain("Lainnya");
    expect(out).toContain(">Dua</a>");
    expect(out).not.toContain(">Tiga</a>");
  });
  it("an export link is a plain link: the route names the file, and a refused export opens the page that says why", () => {
    const out = html(h(PageTitle, { title: "X", secondary: [{ label: "Ekspor", href: "/e", download: true }] }));
    expect(out).toMatch(/<a [^>]*href="\/e"[^>]*>Ekspor<\/a>/);
    expect(out).not.toContain("download=");
  });
  it("a client trigger takes the primary's place", () => {
    const out = html(h(PageTitle, { title: "Data Staf", actionSlot: h("button", null, "Undang") }));
    expect(out).toMatch(/data-slot="page-primary"[^>]*><button>Undang<\/button>/);
    expect(html(h(PageTitle, { title: "Data Staf", actionSlot: false }))).not.toContain("page-primary");
  });
  it("ListPage and DetailPage render the same header; a refused list keeps the way back but no action", () => {
    const slots = { title: "X", back: { label: "Induk", href: "/i" }, primaryAction: { label: "Ubah", href: "/u" } };
    for (const out of [html(h(ListPage, { ...slots, state: { kind: "rows" } })), html(h(DetailPage, { ...slots, sections: [] }))]) {
      expect(out.match(/data-slot="page-header"/g)).toHaveLength(1);
      expect(out.match(/<h1/g)).toHaveLength(1);
      expect(out).toContain('data-slot="page-primary"');
    }
    const refused = html(h(ListPage, { ...slots, state: { kind: "permission", object: "daftar", page: "/pasien" } }));
    expect(refused).toContain("Induk");
    expect(refused).not.toContain("Ubah");
  });
});

describe("the tabs of sibling pages stand under the title", () => {
  const bar = h("nav", { "data-slot": "page-tabs" }, "TAB");
  const inLayout = (page: Parameters<typeof html>[0]) => html(h(TitleTabsProvider, { bar, children: page }));
  it("once, inside the header after the title and its actions, whichever template the page uses", () => {
    const slots = { title: "JUDUL", primaryAction: { label: "AKSI", href: "/a" } };
    for (const page of [
      h(PageTitle, { title: "JUDUL", action: slots.primaryAction }),
      h(ListPage, { ...slots, state: { kind: "rows" }, children: h("p", null, "ISI") }),
      h(ListPage, { title: "JUDUL", state: { kind: "permission", object: "daftar", page: "/pasien" } }),
      h(DetailPage, { ...slots, sections: [] }),
    ]) {
      const out = inLayout(page);
      expect(out.match(/data-slot="page-tabs"/g)).toHaveLength(1);
      const at = order(out, ["<h1", ...(out.includes("AKSI") ? ["AKSI"] : []), "TAB", "</header>"]);
      expect(at).not.toContain(-1);
      expect(at).toEqual([...at].sort((a, b) => a - b));
    }
  });
  it("the plate of the page's area stands before every title, once; a record head shows its person instead, and without the layout there is none", () => {
    const mark = h("i", { "data-mark": "" });
    const page = (el: Parameters<typeof html>[0]) => html(h(TitleTabsProvider, { bar, mark, children: el }));
    for (const el of [h(PageTitle, { title: "JUDUL" }), h(DashboardHeader, { title: "JUDUL" })]) {
      expect(page(el).match(/data-mark/g)).toHaveLength(1);
      expect(page(el).indexOf("data-mark")).toBeLessThan(page(el).indexOf("<h1"));
      expect(html(el)).not.toContain("data-mark");
    }
    expect(page(h(PageTitle, { title: "Rina", avatar: true }))).not.toContain("data-mark");
  });
  it("without the clinic layout a title has no tabs", () => expect(html(h(PageTitle, { title: "X" }))).not.toContain("page-tabs"));

  // Every page of every tab bar, for every role: its route or a view it imports renders a header that holds the tabs. A page without one
  // would still get them at the top (TitleTabsProvider), but only after a moment.
  const HEADER = /<(PageTitle|ListPage|DetailPage|DashboardHeader)[\s>]/;
  const reads = (file: string, seen = new Set<string>()): boolean => {
    if (seen.has(file)) return false;
    seen.add(file);
    const text = readFileSync(file, "utf8");
    if (HEADER.test(text)) return true;
    return [...text.matchAll(/from "(\.{1,2}\/[^"]+)"/g)].some(([, to]) => {
      const next = join(dirname(file), to);
      return next.startsWith("src/app") && existsSync(`${next}.tsx`) && reads(`${next}.tsx`, seen);
    });
  };
  const roles = Object.keys(ROLE_LABEL) as (keyof typeof ROLE_LABEL)[];
  const tabs = new Set(roles.flatMap((r) => menuFor(r).flatMap((g) => g.pages).flatMap((p) => pageTabsFor(r, p.id))).map((t) => t.href.split("?")[0]));
  it("holds for every page of a tab group", () => {
    expect(tabs.size).toBeGreaterThan(30);
    const route = (href: string) => `src/app/(app)${href}/page.tsx`;
    expect([...tabs].filter((t) => !existsSync(route(t)))).toEqual([]);
    // A route without JSX only sends the reader on to another page.
    const list = (href: string) => `src/app/(app)${href}/@daftar/page.tsx`; // the list of a ListRecord is a slot beside the record
    expect([...tabs].filter((t) => !reads(existsSync(list(t)) ? list(t) : route(t)) && /<[A-Z]/.test(readFileSync(route(t), "utf8")))).toEqual([]);
  });
  it("each of the header parts places them itself, once", () => {
    expect(readFileSync("src/components/templates/own-tabs.tsx", "utf8").match(/<TitleTabs \/>/g)).toHaveLength(1);
    for (const f of ["src/components/templates/templates.tsx", "src/components/dashboard/page.tsx"]) expect(readFileSync(f, "utf8").match(/<TabsLine /g), f).toHaveLength(1);
  });
});

describe("ListPage: toolbar and list in one card", () => {
  const list = h(RowList, { label: "Surat", children: [h("li", { key: 1 }, "a"), h("li", { key: 2 }, "b")] });
  const page = (children: React.ReactNode, title = "Dokumen") => html(h(ListPage, { title, state: { kind: "rows" }, filters: [{ label: "Semua", href: "/x", active: true }], children }));
  it("a body that is one list gets the card, its name and how many rows show", () => {
    const out = page(list);
    const at = order(out, ["</header>", 'data-slot="list-card"', ">Surat</p>", "Menampilkan 2 baris", 'data-slot="list-toolbar"', "<ul"]);
    expect(at).not.toContain(-1);
    expect(at).toEqual([...at].sort((a, b) => a - b));
    expect(page(list, "Surat")).toContain(">Daftar Surat</p>");
    expect(page(h(RowList, { label: "Daftar pemasok", children: h("li", null, "a") }))).toContain("Menampilkan 1 pemasok");
    expect(html(h(ListPage, { title: "Dokumen", noun: "surat", state: { kind: "rows" }, children: list }))).toContain("Menampilkan 2 surat");
    expect(page(h(DataTable<{ a: string }>, { caption: "Tabel", rows: [{ a: "1" }], columns: [{ id: "a", label: "A", cell: (r) => r.a }] }))).toContain("Menampilkan 1 baris");
  });
  it("a filter that hides every row keeps the card and its toolbar, without a count", () => {
    const out = html(h(ListPage, { title: "Dokumen", state: { kind: "filtered-empty", message: "Tidak ada.", clearHref: "/x" }, filters: [{ label: "Semua", href: "/x" }], children: h(RowList, { label: "Surat", children: null }) }));
    expect(out.indexOf('data-slot="list-card"')).toBeLessThan(out.indexOf('data-slot="list-toolbar"'));
    expect(out).toContain("Tidak ada.");
    expect(out).not.toContain("Menampilkan");
  });
  it("more than ten rows end with the count again, as Volum's card ends with a foot", () => {
    const rows = (n: number) => page(h(RowList, { label: "Surat", children: Array.from({ length: n }, (_, i) => h("li", { key: i }, "x")) }));
    expect(rows(10)).not.toContain("list-foot");
    expect(rows(11).match(/Menampilkan 11 baris/g)).toHaveLength(2);
  });
  it("a Pager says the count itself; a body with sections or two lists keeps its own cards", () => {
    const paged = page([list, h(Pager, { key: "p", shown: 2, total: 9, noun: "surat" })]);
    expect(paged).toContain("list-card");
    expect(paged).not.toContain(" baris</p>");
    expect(page([list, h("section", { key: "s" })])).not.toContain('data-slot="list-card"');
    expect(page([h(RowList, { key: 1, label: "A", children: null }), h(RowList, { key: 2, label: "B", children: null })])).not.toContain('data-slot="list-card"');
  });
});

describe("Pager with pages", () => {
  it("shows the ends and the neighbours of the current page, never an ellipsis for one page", () => {
    expect(pageNumbers(1, 10)).toEqual([1, 2, "…", 10]);
    expect(pageNumbers(5, 10)).toEqual([1, "…", 4, 5, 6, "…", 10]);
    expect(pageNumbers(4, 5)).toEqual([1, 2, 3, 4, 5]);
  });
  it("marks the current page and has no step past an end; one page needs no pager", () => {
    const at = (current: number, count: number) => html(h(Pager, { pages: { current, count, href: (n) => `/p?halaman=${n}` } }));
    expect(at(1, 3)).toMatch(/aria-current="page"[^>]*>1</);
    expect(at(1, 3)).toContain("Halaman 1 dari 3");
    expect(at(1, 3)).not.toContain("Halaman sebelumnya");
    expect(at(3, 3)).not.toContain("Halaman berikutnya");
    expect(at(1, 1)).toBe("");
  });
});

describe("staff pages use it (UX4D-05)", () => {
  const root = "src/app/(app)";
  const files = (readdirSync(root, { recursive: true }) as string[]).filter((f) => f.endsWith(".tsx"));
  const hits = (re: RegExp) => files.flatMap((f) => readFileSync(join(root, f), "utf8").split("\n").filter((l) => re.test(l)).map((l) => `${f}: ${l.trim().slice(0, 90)}`));
  it("no hand-written h1", () => expect(hits(/<h1[\s>]/)).toEqual([]));
  // "‹ Sebelumnya" steps a period (Kalender, Daftar Reservasi); it is not a way back.
  it("no hand-made back link", () => expect(hits(/[‹←] (?!Sebelumnya)|>Kembali ke [^<{]*<\/Link>/)).toEqual([]));
  it("every record page, and every new or edit form under a list, names its parent", () => {
    const pages = files.filter((f) => /(^|\/)(\[[^/]+\]|baru|ubah)\/page\.tsx$/.test(f));
    // Menu pages of their own (nav.ts): Pendaftaran Pasien and the Pengaturan groups. The branch summary's header is in its view.
    const own = ["pasien/baru/page.tsx", "pengaturan/[grup]/page.tsx", "ringkasan/owner/cabang/[id]/page.tsx"];
    expect(pages.filter((f) => !own.includes(f) && !/\bback=\{/.test(readFileSync(join(root, f), "utf8")))).toEqual([]);
    expect(readFileSync(join(root, "ringkasan/owner/view.tsx"), "utf8")).toContain("back={back}");
  });
});
