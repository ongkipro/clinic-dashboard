// The shared parts on any window: nothing on the way to work moves longer than .2 s, a layer is never higher than the room it has, a rupiah
// value of a year fits half a phone, and paper shows no buttons.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement as h } from "react";
import { describe, expect, it } from "vitest";
import { Button } from "../../src/components/ui/button";
import { type DataColumn, DataTable } from "../../src/components/templates/data-table";
import { AttentionStrip } from "../../src/components/dashboard/attention-strip";
import { KpiCard, KpiGrid } from "../../src/components/dashboard/kpi-card";
import { TitleTabsProvider } from "../../src/components/templates/title-tabs";
import { PermissionState } from "../../src/components/ui/states";

const src = (f: string) => readFileSync(join(__dirname, "../../src", f), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

describe("motion", () => {
  it("no time is longer than .2 s, save the receipt, the hold and the marks of work that runs", () => {
    const tokens = [...src("styles/tokens.css").matchAll(/(--t-[\w-]+): ([\d.]+)(m?s);/g)].map(([, n, v, u]) => [n, Number(v) * (u === "ms" ? 1 : 1000)] as const);
    expect(tokens.length).toBeGreaterThan(8);
    // --t-pose and --t-door belong to the decorative sign-in reception drawing; redirects never wait for them.
    expect(tokens.filter(([n, ms]) => ms > 200 && !["--t-wash", "--t-hold", "--t-pose", "--t-door"].includes(n))).toEqual([]);
    for (const f of ["styles/layer.css", "styles/art.css", "styles/figures.css", "app/globals.css", "components/shell/shell.module.css"]) {
      const long = src(f).split(/[;{}]/).filter((d) => /^\s*(animation|transition)/.test(d) && !/layer-(turn|line)/.test(d) && [...d.matchAll(/([\d.]+)(m?s)\b/g)].some(([, v, u]) => Number(v) * (u === "ms" ? 1 : 1000) > 200));
      expect(long, f).toEqual([]);
    }
  });
});

describe("layers on a low window", () => {
  it("popover, list and searched list end at the room beside their button and scroll by themselves", () => {
    expect(src("components/ui/popover.tsx")).toMatch(/max-h-\(--radix-popover-content-available-height\)[^"]*overflow-y-auto/);
    expect(src("components/ui/select.tsx")).toContain("max-h-[min(18rem,var(--radix-select-content-available-height))]");
    expect(src("components/ui/command.tsx")).toContain("--radix-popover-content-available-height");
  });
  it("a phone held sideways keeps the sheet of its pickers; an open keyboard does not change it", () => {
    const hook = src("components/ui/use-mobile.ts");
    expect(hook).toMatch(/useIsPhone[\s\S]*Math\.min\(window\.screen\.width, window\.screen\.height\) < 600/);
    expect(hook).not.toContain("innerHeight");
    for (const f of ["form-select", "form-date", "form-date-range", "form-month", "form-time"]) expect(src(`components/ui/${f}.tsx`)).toContain("useIsPhone()");
  });
});

describe("a long value", () => {
  const size = (value: string) => /data-kpi="value"[^>]*class="([^"]*)"|class="([^"]*)"[^>]*data-kpi="value"/.exec(renderToStaticMarkup(h(KpiCard, { id: "k1", label: "Uang masuk", value })))!.slice(1).join("");
  it("shrinks by its length: billions fit a card of half a phone", () => {
    for (const v of ["Rp1.234.567.890", "Rp12.345.678.901"]) {
      const [, min, cqi] = /clamp\(([\d.]+)rem,([\d.]+)cqi/.exec(size(v))!.map(Number);
      expect(Math.max(min * 16, (cqi / 100) * 135) * 0.6 * v.length, v).toBeLessThanOrEqual(135);
    }
    expect(size("24")).toContain("text-2xl");
  });
  it("the figures of one group have the size of the longest; words between spaces do not count as one", () => {
    const grid = renderToStaticMarkup(h(KpiGrid, { label: "Angka", cols: 3, children: ["Rp221.179.000", "Rp0", "Belum ada tagihan"].map((value, i) => h(KpiCard, { key: i, id: `x${i}`, label: "L", value })) }));
    expect([...grid.matchAll(/<p data-kpi="value" class="[^"]*"([^>]*)>/g)].map((m) => m[1].trim())).toEqual(['data-long="2"', "", ""]);
    for (const [n, cqi] of [["1", "15"], ["2", "11"], ["3", "9.5"]]) expect(grid.replaceAll("&quot;", '"')).toMatch(new RegExp(`has-data-\\[long="${n}"\\]:\\S*\\[&amp;_\\.figure-value\\]:text-\\[clamp\\([\\d.]+rem,${cqi}cqi,1\\.5rem`));
  });
});

describe("the line of a lost connection", () => {
  it("covers nothing: the page begins under it, and every part at the upper edge of the window counts its height", () => {
    const line = src("components/shell/connection.tsx");
    expect(line).toContain('className="h-[var(--notice,0px)] print:hidden"');
    expect(line).toMatch(/pointer-events-none fixed inset-x-0 top-0/);
    // the vendor console has the same frame and no sheet of its own (DEC-384)
    const frame = src("components/shell/shell.module.css");
    expect(frame.match(/(?:top|inset): var\(--notice, 0px\)/g)).toHaveLength(3);
    expect(frame).not.toMatch(/position: sticky;\s*top: 0;/);
    for (const f of ["components/ui/drawer.tsx", "components/ui/dialog.tsx", "components/ui/alert-dialog.tsx", "components/templates/data-table.tsx", "components/templates/tiers.ts", "app/vendor/_lib/shell.tsx"]) expect(src(f), f).toContain("var(--notice,0px)");
  });
});

describe("a refusal", () => {
  it("names the way out after the first page of the role, also when the page did not say which role it is", () => {
    const at = (role?: string) => renderToStaticMarkup(h(TitleTabsProvider, { bar: null, role, children: h(PermissionState, { object: "data staf", page: "/staf" }) }));
    expect(at("finance")).toMatch(/href="\/keuangan\/ringkasan"[^>]*>Buka Ringkasan Keuangan</);
    expect(at()).toMatch(/href="\/"[^>]*>Buka Halaman Utama</);
  });
});

describe("Perlu ditangani", () => {
  it("a figure nobody could read has a link to the page where it can be tried again", () => {
    expect(renderToStaticMarkup(h(AttentionStrip, { items: [{ key: "r", label: "Rekonsiliasi", unavailable: "gagal dibaca", href: "/keuangan/rekon" }] }))).toMatch(/Rekonsiliasi: Belum tersedia \(gagal dibaca\)\. <a[^>]*href="\/keuangan\/rekon"[^>]*>Buka Rekonsiliasi</);
  });
});

describe("paper", () => {
  const cls = (p: object) => renderToStaticMarkup(h(Button, p as never, "Simpan"));
  it("draws no button with a fill, an edge or only an icon; a quiet one may be a name and stays", () => {
    for (const variant of ["default", "secondary", "destructive", "outline"]) expect(cls({ variant }), variant).toContain("print:hidden");
    for (const variant of ["ghost", "link", "plain"]) expect(cls({ variant }), variant).not.toContain("print:hidden");
    expect(cls({ variant: "ghost", size: "icon-sm" })).toContain("print:hidden");
    expect(cls({ variant: "outline" })).toContain("not-[[aria-haspopup=menu]]:print:hidden"); // "Status: Semua" says what the list shows
  });
  it("any staff page: no menu, no top bar, a line that says whose it is, and tables that do not scroll", () => {
    const css = src("app/globals.css");
    const paper = css.slice(css.indexOf('@media print {\n  :is([data-slot="sidebar-container"]'), css.indexOf("@page struk"));
    for (const part of ['[data-slot="sidebar-container"]', '[data-slot="shell-header"] > :not([data-slot="paper-head"])', '[data-slot="table-container"]', "overflow: visible !important", "display: table-header-group"]) expect(paper).toContain(part);
    expect(src("components/shell/shell.tsx")).toMatch(/data-slot="paper-head">\s*\{props\.clinic\}/);
  });
});

describe("a table on a narrow width", () => {
  type R = { n: string; v: string };
  const cols = (more: DataColumn<R>[] = []): [DataColumn<R>, ...DataColumn<R>[]] => [{ id: "n", label: "Metode", cell: (r) => r.n, sort: { href: "?urut=n" } }, { id: "v", label: "Nilai", cell: (r) => r.v, numeric: true, sort: { href: "?urut=v" } }, ...more];
  const list = (n: number, more?: DataColumn<R>[]) => { const t = renderToStaticMarkup(h(DataTable<R>, { caption: "Uang masuk", columns: cols(more), rows: Array.from({ length: n }, (_, i) => ({ n: `Cara ${i}`, v: "Rp1.000" })) })); return t.slice(t.lastIndexOf("</table>")); };
  it("a name and one value stand on one line; the label is only read aloud", () => {
    expect(list(2)).toMatch(/Cara 0<\/p><p[^>]*><span class="sr-only">Nilai: <\/span>Rp1\.000<\/p>/);
    expect(list(2, [{ id: "x", label: "Cabang", cell: () => "Kemang" }])).toContain("<dt");
  });
  it("sort links say that they sort, and are left out for three rows or fewer", () => {
    expect(list(3)).not.toContain("?urut=");
    expect(list(4)).toMatch(/Urutkan<\/span>[\s\S]*\?urut=n/);
    expect(list(4)).not.toContain("border-dashed");
  });
});

describe("a field on a touch screen", () => {
  it("no search field is under 16 px on a tablet, or iPad Safari zooms the page into it", () => {
    const css = src("app/globals.css");
    const coarse = css.slice(css.indexOf("@media (pointer: coarse) {"));
    expect(coarse).toMatch(/^@media[\s\S]*?--control-text: 1rem;[\s\S]*?\n  :is\(input\[type="search"\], textarea\) \{\s*font-size: var\(--control-text\);/);
  });
});
