// DECIDED-q-ux UX-2 and UX-4: one height value for a low laptop, one title line there, and never two tracks of tabs one above the other.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { createElement as h, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SecondTrack } from "../../src/components/templates/own-tabs";
import { PageTitle } from "../../src/components/templates/templates";
import { LinkTabs } from "../../src/components/ui/link-tabs";

const html = (n: ReactNode) => renderToStaticMarkup(n as never);
const items = [{ label: "Semua", href: "/x", active: true }, { label: "Selesai", href: "/x?s=1", count: 3 }];
const files = (d: string): string[] => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? files(p) : [p]; });

describe("a low screen", () => {
  it("has one height value, in globals.css", () => {
    expect(readFileSync("src/app/globals.css", "utf8")).toContain("@custom-variant low (@media (min-width: 700px) and (max-height: 800px));");
    const own = files("src").filter((f) => /\.(tsx?|css)$/.test(f) && !f.endsWith("globals.css") && /max-height: ?8\d\dpx/.test(readFileSync(f, "utf8")));
    expect(own).toEqual([]);
  });
  it("gives title, tabs and buttons one line and drops the muted line", () => {
    const out = html(h(PageTitle, { title: "Biaya", subtitle: "Uang keluar klinik.", action: { label: "Catat", href: "/y" }, secondary: [{ label: "A", href: "/a" }, { label: "B", href: "/b" }] }));
    expect(out).toMatch(/data-slot="page-header"[^>]*data-line=""[^>]*low:flex/);
    expect(out).toMatch(/data-slot="title-line" class="[^"]*low:contents/);
    expect(out).toMatch(/data-slot="page-subtitle" class="[^"]*low:hidden/);
  });
  it("a person's head keeps its card", () => {
    const out = html(h(PageTitle, { title: "Bella", avatar: true }));
    expect(out).not.toContain('data-line=""');
    expect(out).toContain('data-slot="record-head"');
  });
});

describe("tabs that do not fit", () => {
  it("a track brings its menu, hidden until the track is folded; pills wrap and have none", () => {
    const out = html(h(LinkTabs, { label: "Status", items, ariaCurrent: "true" }));
    expect(out).toContain("data-folded:hidden");
    expect(out).toMatch(/data-slot="tab-fold" class="hidden[^"]*\[\[data-folded\]\+&amp;\]:inline-flex/);
    expect(out).toContain('aria-label="Status: Semua"');
    expect(html(h(LinkTabs, { label: "Status", items, variant: "pills" }))).not.toContain("tab-fold");
  });
  it("with fold={false} a track never folds and keeps all links and aria-current; a folded button without menu still names its subject", () => {
    const unfolded = html(h(LinkTabs, { label: "Bagian profil", items, fold: false }));
    expect(unfolded).not.toContain("tab-fold");
    expect(unfolded).not.toContain("data-folded:hidden");
    expect(unfolded).toContain('href="/x"');
    expect(unfolded).toContain('href="/x?s=1"');
    expect(unfolded).toContain('aria-current="page"');

    const folded = html(h(LinkTabs, { label: "Cabang", items: [{ label: "Kemang", href: "/c", active: true }, { label: "Senopati", href: "/c?b=2" }] }));
    expect(folded).toContain("tab-fold");
    expect(folded).toContain("Cabang: ");
    expect(folded).toContain("Kemang");
  });
  it("the four single-record section bars pass fold={false}", () => {
    for (const [rel, label] of [
      ["pasien/[id]/page.tsx", "Bagian profil"],
      ["staf/[id]/page.tsx", "Bagian data staf"],
      ["layanan/[id]/page.tsx", "Bagian layanan"],
      ["pengaturan/cabang/[id]/page.tsx", "Bagian cabang"],
    ]) {
      const src = readFileSync(join("src/app/(app)", rel), "utf8");
      const m = new RegExp(`<LinkTabs\\b[^>]*label="${label}"[^>]*>`).exec(src);
      expect(m, rel).not.toBeNull();
      expect(m![0], rel).toContain("fold={false}");
    }
  });
  it("a second choice under a title with tabs is a button that names what it filters", () => {
    const out = html(h(SecondTrack, { label: "Status shift", short: "Status", items }));
    expect(out).toContain("has(&gt;[data-slot=page-header]_.chip-track:not([data-folded]))]:hidden");
    expect(out).toContain('aria-label="Status: Semua"');
    expect(html(h(SecondTrack, { label: "x", items: [] }))).toBe("");
  });
  // A choice in the body of a page is SecondTrack, which looks at the title above it. The tabs of one record, a branch picker of a page without
  // sisters, and pills, which wrap, draw LinkTabs themselves: read this file's first lines before adding one here.
  it("no other page draws a track of its own", () => {
    const own = ["laporan/paket/page.tsx" /* pills */, "layanan/[id]/page.tsx", "lead/[id]/janji/page.tsx", "pasien/[id]/page.tsx", "pengaturan/cabang/[id]/page.tsx", "pengaturan/group-view.tsx", "pengguna-akses/page.tsx", "ringkasan/owner/view.tsx", "staf/[id]/page.tsx", "ruang/stok/page.tsx" /* the room, on a page without tabs above it */, "staf/[id]/pekerjaan/page.tsx"];
    const root = "src/app/(app)/";
    expect(files(root).filter((f) => /<LinkTabs\b/.test(readFileSync(f, "utf8"))).map((f) => f.slice(root.length)).filter((f) => !own.includes(f))).toEqual([]);
  });
});
