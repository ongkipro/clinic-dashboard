// The shared parts repaired after the screening of 25 Dec 2026 (S-kit, S-shared, S-front, S-care, S-money): what every page gets from them.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { createElement as h, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { type AttentionItem, AttentionStrip } from "../../src/components/dashboard/attention-strip";
import { NotOkState } from "../../src/app/(app)/stok/frame";
import { DataTable } from "../../src/components/templates/data-table";
import { PersonCell } from "../../src/components/templates/person";
import { SecondTrack } from "../../src/components/templates/own-tabs";
import { ListPage, PageTitle } from "../../src/components/templates/templates";
import { LinkTabs } from "../../src/components/ui/link-tabs";

const html = (n: ReactNode) => renderToStaticMarkup(n as never);
const files = (d: string): string[] => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? files(p) : [p]; });

describe("the head of a page by touch", () => {
  it("no button is pulled over the words above or under it", () => {
    const out = html(h(PageTitle, { title: "Biaya", subtitle: "Uang keluar klinik.", action: { label: "Catat", href: "/y" } }));
    expect(out).not.toMatch(/pointer-coarse:-my/);
    expect(out).toContain("min-[700px]:pointer-coarse:min-h-[44px]");
    expect(out).toContain("min-[700px]:max-[900px]:line-clamp-2");
  });
});

describe("a second track in a toolbar", () => {
  it("stands at the right end by itself: a box around it would make it wrap after it was measured", () => {
    const out = html(h(SecondTrack, { label: "Tampilan", end: true, items: [{ label: "Hari", href: "/a", active: true }] }));
    expect(out).toMatch(/data-slot="second-track" class="[^"]*min-\[700px\]:flex-\[1_1_10rem\] min-\[1180px\]:ml-auto/);
    expect(files("src/app").filter((f) => f.endsWith(".tsx") && /<div className="[^"]*ml-auto[^"]*">\s*<SecondTrack/.test(readFileSync(f, "utf8")))).toEqual([]);
  });
});

describe("tabs folded to a button", () => {
  const items = [{ label: "Kalender", href: "/a", active: true, count: 7 }, { label: "Kontrol", href: "/b", count: 3 }, { label: "Terdampak", href: "/c", count: 1 }];
  it("sibling pages: the area, the page, and what waits on the others", () => {
    const out = html(h(LinkTabs, { label: "Halaman terkait", menu: "Jadwal", items }));
    expect(out).toContain('aria-label="Jadwal: Kalender, 4 menunggu di tab lain"');
    expect(out).toContain(">4 di tab lain<"); // the number says what it counts (A10-06)
  });
  it("a filter counts nothing: its other choices are no work that waits", () => {
    expect(html(h(LinkTabs, { label: "Status", ariaCurrent: "true", items }))).toContain('aria-label="Status: Kalender"');
  });
});

describe("Perlu ditangani", () => {
  const item = (n: number): AttentionItem => ({ key: `k${n}`, count: String(n), label: "hal", href: "/kasir" });
  const strip = (n: number) => html(h(AttentionStrip, { items: Array.from({ length: n }, (_, i) => item(i + 1)) }));
  it("shows the first six in the caller's order and opens the rest in place", () => {
    const [first, rest] = strip(12).split("<details");
    expect([...first.matchAll(/data-attention="(k\d+)"/g)].map((m) => m[1])).toEqual(["k1", "k2", "k3", "k4", "k5", "k6"]);
    expect(rest).toContain("Tampilkan 6 lainnya");
    expect([...rest.matchAll(/data-attention=/g)]).toHaveLength(6);
  });
  it("hides no single one behind a button", () => { expect(strip(7)).not.toContain("<details"); });
});

describe("a table", () => {
  const out = html(h(DataTable<{ n: string }>, { caption: "Pasien", rows: [{ n: "Rosita Damayanti" }], columns: [{ id: "nama", label: "Pasien", cell: (r) => h(PersonCell, { name: r.n }) }, { id: "aksi", label: "Aksi", cell: () => h("button", null, "Buat Janji") }] }));
  it("keeps a name and the words of a button on one line", () => {
    expect(out).toContain("has-data-[slot=avatar]:min-w-[14rem]");
    expect(out).toContain("[&amp;_:is(button,a)]:whitespace-nowrap");
    // not a button that is sending or says its result: that one keeps the width it had (--held-w)
    expect(out).toContain("[&amp;_:is(button,a):not([aria-busy=true],[data-variant=said])]:max-w-none");
  });
  it("calls the column of buttons Aksi: Tindakan is a treatment", () => {
    expect(files("src/app").filter((f) => f.endsWith(".tsx") && /id: "aksi", label: "Tindakan"/.test(readFileSync(f, "utf8")))).toEqual([]);
  });
});

describe("a list behind its own search", () => {
  it("stands in the list card with its name and count", () => {
    const Rows: (p: { list?: { label: string; count?: number } }) => ReactNode = () => h("ul", null);
    const out = html(h(ListPage, { title: "Lead", noun: "lead", state: { kind: "rows" }, children: h(Rows, { list: { label: "Daftar lead", count: 3 } }) }));
    expect(out).toContain('data-slot="list-card"');
    expect(out).toContain("Menampilkan 3 lead");
  });
});

describe("a stock page of one branch under Semua Cabang", () => {
  it("asks for the branch and never answers with the first one (S-stok-1)", () => {
    const out = html(h(NotOkState, { d: { kind: "choose", branches: [{ id: "a", name: "Kemang" }, { id: "b", name: "Menteng" }] }, title: "Akan Habis", page: "/stok/akan-habis" }));
    expect(out).toContain("Cabang mana yang ingin dilihat?");
    expect([...out.matchAll(/href="(\/stok\/akan-habis\?cabang=\w)"/g)].map((m) => m[1])).toEqual(["/stok/akan-habis?cabang=a", "/stok/akan-habis?cabang=b"]);
    for (const f of ["stok/akan-habis", "stok/depot", "stok/sampel", "laporan/stok/pemakaian"]) {
      const src = readFileSync(`src/app/(app)/${f}/data.ts`, "utf8");
      expect(src.indexOf('kind: "choose" as const'), f).toBeGreaterThan(0);
      expect(src.indexOf('kind: "choose" as const'), f).toBeLessThan(src.search(/const branch = (own|cabang|stock)/));
    }
  });
});
