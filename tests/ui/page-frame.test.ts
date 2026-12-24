// One frame for every staff page (ADAPTIVE.md section 14): the shell gives the width (--page-max), and no page, template or shared part names one.
// Refused: a max width of 38em and more (a column of the page), a rem/px one of the same size, the named ones from 2xl, and a grid whose
// tracks all have a fixed end. Free: a line of text (ch), a field, a picture, a menu.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { createElement as h } from "react";
import { renderToStaticMarkup as html } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { FormColumns, FormGuide, FormSection } from "../../src/components/templates/form-page";
import { LinkCards } from "../../src/components/templates/rows";
import { SettingsFrame } from "../../src/components/templates/settings-frame";
import { DetailPage, KpiRow, ListPage, PageTitle, Row, RowList } from "../../src/components/templates/templates";
import { LoadingList, PermissionState } from "../../src/components/ui/states";

vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => ({}), useSearchParams: () => new URLSearchParams(), useSelectedLayoutSegments: () => [] }));

const PAGES = "src/app/(app)";
const files = (dir: string): string[] => readdirSync(dir).flatMap((f) => (statSync(`${dir}/${f}`).isDirectory() ? files(`${dir}/${f}`) : /\.(tsx?|css)$/.test(f) ? [`${dir}/${f}`] : []));

const EM = { em: 1, rem: 16 / 14, px: 1 / 14 } as const;
const wide = (n: string, unit: string) => Number(n) * EM[unit as keyof typeof EM] >= 38;
/** The page-level widths a source text names. */
export function pageWidths(source: string): string[] {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/.*$/gm, "$1").replace(/@(media|container)[^{]*/g, "");
  const found: string[] = [];
  for (const [all, value] of code.matchAll(/max-w-(\[[^\]\s]+\]|\w+)/g)) {
    if (/^([2-7]xl|screen)/.test(value)) found.push(all);
    else if (!/^\[(min|max|var)\(/.test(value) && [...value.matchAll(/([\d.]+)(em|rem|px)\b/g)].some(([, n, u]) => wide(n, u))) found.push(all);
  }
  for (const [all, n, u] of code.matchAll(/max-?[wW]idth: ?["']?([\d.]+)(em|rem|px)?\b/g)) if (wide(n, u ?? "px")) found.push(all);
  for (const [all, tracks] of code.matchAll(/grid-cols-\[([^\]\s]+)\]/g)) if (/\d(em|rem|px)/.test(tracks) && !/fr|auto|%/.test(tracks.replace(/minmax\(0,1fr\)$/, "fr")) && [...tracks.matchAll(/([\d.]+)(em|rem|px)/g)].some(([, x, y]) => wide(x, y))) found.push(all);
  if (/\bend=[{"][^}\n]*?"?form"/.test(code)) found.push('end="form"');
  return found;
}

// A layer with its own size, not a column of the page.
const OWN_SIZE: Record<string, string> = {
  "keuangan/biaya/forms.tsx": "the inside of a drawer",
  "keuangan/kewajiban/forms.tsx": "the inside of a drawer",
  "persetujuan-tindakan/forms.tsx": "the signature pad",
};
// Still to convert, with how many widths each may name today. Only ever shorter: an area agent takes its file out, nobody adds one.
const TO_CONVERT: Record<string, number> = {
};

describe("no page names a width", () => {
  const now = Object.fromEntries(files(PAGES).map((f) => [f.slice(PAGES.length + 1), pageWidths(readFileSync(f, "utf8"))] as const).filter(([, w]) => w.length > 0));
  it("the rule sees what it should", () => {
    for (const bad of ["max-w-[64em]", "@t5/page:max-w-[calc(106em+16px)]", "max-w-3xl", "max-w-[1200px]", "max-w-[44rem]", "maxWidth: 960", "grid-cols-[minmax(0,80em)_26em]"]) expect(pageWidths(`<div className="${bad}" />`), bad).toHaveLength(1);
    for (const good of ["max-w-[65ch]", "max-w-[32em]", "max-w-xl", "max-w-80", "max-w-[min(32rem,calc(100vw-2rem))]", "max-w-full", "grid-cols-[minmax(0,1fr)_26em]", "grid-cols-[13rem_minmax(0,1fr)]", "// max-w-[64em]"]) expect(pageWidths(good.startsWith("//") ? good : `<div className="${good}" />`), good).toEqual([]);
  });
  it("src/app/(app): only the pages on the list, and no more than there", () => {
    const over = Object.entries(now).filter(([f, w]) => !OWN_SIZE[f] && w.length > (TO_CONVERT[f] ?? 0)).map(([f, w]) => `${f}: ${w.join(", ")}`);
    expect(over).toEqual([]);
  });
  it("a converted page leaves the list", () => {
    const done = Object.entries(TO_CONVERT).filter(([f, n]) => (now[f]?.length ?? 0) < n).map(([f]) => `${f}: ${now[f]?.length ?? 0} left`);
    expect(done).toEqual([]);
    expect(Object.keys(OWN_SIZE).filter((f) => !now[f])).toEqual([]);
  });
  it("the shared parts name none either", () => {
    for (const dir of ["src/components/templates", "src/components/dashboard", "src/components/shell"]) for (const f of files(dir)) expect(pageWidths(readFileSync(f, "utf8")), f).toEqual([]);
  });
});

describe("the templates end where the frame ends", () => {
  const css = (f: string) => readFileSync(f, "utf8");
  it("one token gives the width, to the page and to the header line above it", () => {
    expect(css("src/styles/tokens.css").match(/--page-\w+: /g)).toEqual(["--page-max: "]);
    const shell = css("src/components/shell/shell.module.css");
    expect(shell.match(/var\(--page-max\)/g)).toHaveLength(1);
    expect(shell.match(/var\(--frame-end\)/g)).toHaveLength(2);
    expect(css(`${PAGES}/layout.tsx`)).not.toMatch(/max-w-/);
  });
  it("a form is filled by two columns, and its side has no field that would leave the view", () => {
    const out = html(h(FormColumns, { side: h(FormGuide, { title: "Setelah disimpan", items: ["Satu.", "Dua."] }), children: h(FormSection, { title: "Umum", stacked: true, children: "ISI" }) }));
    expect(out).toContain("@t3/page:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]");
    expect(["ISI", "Setelah disimpan", "Satu.", "Dua."].map((x) => out.indexOf(x)).every((x, i, l) => x > (l[i - 1] ?? -1))).toBe(true);
    expect(out).toMatch(/data-slot="form-side"/);
  });
  it("the first block starts at the same distance under a title with and without its muted line", () => {
    for (const out of [html(h(PageTitle, { title: "Stok" })), html(h(PageTitle, { title: "Stok", subtitle: "Barang klinik." })), html(h(PermissionState, { title: "Stok", object: "stok", roles: ["owner"], role: "nurse" }))]) {
      expect(out).toContain('data-slot="page-header"');
      expect(out).toContain("min-[700px]:min-h-[3.375rem]");
    }
    expect(html(h(LoadingList, {}))).toContain('data-slot="loading-head"');
  });
  it("an overview has never more columns than cards, so a role with few pages has no empty place at the right", () => {
    const across = (n: number) => html(h(LinkCards, { label: "Laporan", items: Array.from({ length: n }, (_, i) => ({ href: `/laporan/${i}`, title: `L${i}`, icon: h("svg") })) })).match(/grid-cols-\d/g)?.at(-1);
    expect([1, 2, 3, 4, 9].map(across)).toEqual([undefined, "grid-cols-2", "grid-cols-3", "grid-cols-4", "grid-cols-4"]);
  });
  it("record, settings, figures and lists name no width", () => {
    const outs = [
      html(h(DetailPage, { title: "X", sections: [{ id: "a", label: "A", content: "y" }] })),
      html(h(SettingsFrame, { label: "Bagian", items: [{ href: "/a", label: "A", icon: h("svg"), active: true }], children: "ISI" })),
      html(h(KpiRow, { items: [{ label: "a", value: "1", basis: "b" }] })),
      html(h(RowList, { label: "X", children: h(Row, { href: "/x", title: "Sinta" }) })),
      html(h(ListPage, { title: "Stok", state: { kind: "empty", message: "Kosong." } })),
    ];
    for (const out of outs) expect(pageWidths(out)).toEqual([]);
  });
});
