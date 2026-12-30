import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SearchInput } from "../../src/components/ui/search-input";

function walkTsx(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) walkTsx(p, out);
    else if (e.name.endsWith(".tsx")) out.push(p);
  }
  return out;
}

describe("vendor console layout on a phone", () => {
  it("every KpiGrid under src/app/vendor stands in a file with @container or DashboardPage", () => {
    const vendorFiles = walkTsx("src/app/vendor").filter((f) => readFileSync(f, "utf8").includes("<KpiGrid"));
    expect(vendorFiles.length).toBeGreaterThanOrEqual(4);
    const missing = vendorFiles.filter((f) => {
      const src = readFileSync(f, "utf8");
      return !src.includes("@container") && !src.includes("DashboardPage");
    });
    expect(missing).toEqual([]);
  });

  it("console drawer search wrapper has horizontal padding px-3", () => {
    const src = readFileSync("src/app/vendor/_lib/shell.tsx", "utf8");
    expect(src).toContain('mt-2 grid px-3 [&_button]:min-h-[44px]!');
  });
});

describe("Batal and Tutup buttons use outline variant", () => {
  it("no Batal or Tutup button in clinic app or shared components uses ghost variant", () => {
    const re = /variant(?:=|: ?)"ghost"[^<]*>\s*(?:<[A-Z][A-Za-z.]*[^>]*>\s*)?(?:Batal|Tutup)\s*</g;
    const files = [...walkTsx("src/app/(app)"), ...walkTsx("src/components")].sort();
    const hits: string[] = [];
    for (const f of files) {
      const txt = readFileSync(f, "utf8");
      let m: RegExpExecArray | null;
      while ((m = re.exec(txt)) !== null) {
        const line = txt.slice(0, m.index).split("\n").length;
        hits.push(`${f}:${line}`);
      }
    }
    expect(hits).toEqual([]);
  });
});

describe("one search field and Cari button", () => {
  it('type="search" in clinic app and shared components stands only in search-input.tsx and shell/shell.tsx', () => {
    const allowed = new Set(["src/components/ui/search-input.tsx", "src/components/shell/shell.tsx"]);
    const files = [...walkTsx("src/app/(app)"), ...walkTsx("src/components")].sort();
    const hits = files.filter((f) => !allowed.has(f) && readFileSync(f, "utf8").includes('type="search"'));
    expect(hits).toEqual([]);
  });

  it("no Cari button beside a search field carries a Search icon", () => {
    const re = /<Search\b[^>]*\/>\s*(?:\{" "\})?\s*(?:Cari\s*<|\{[^{}<]*"Cari"\})/g;
    const files = [...walkTsx("src/app/(app)"), ...walkTsx("src/components")].sort();
    const hits: string[] = [];
    for (const f of files) {
      const txt = readFileSync(f, "utf8");
      let m: RegExpExecArray | null;
      while ((m = re.exec(txt)) !== null) {
        hits.push(`${f}:${txt.slice(0, m.index).split("\n").length}`);
      }
    }
    expect(hits).toEqual([]);
  });

  it("SearchInput keeps pl-9 even with className='px-3' and passes id, name, and aria-label", () => {
    const html = renderToStaticMarkup(h(SearchInput, { id: "cari-1", name: "q", "aria-label": "Cari pasien", className: "px-3" }));
    expect(html).toContain('type="search"');
    expect(html).toContain('id="cari-1"');
    expect(html).toContain('name="q"');
    expect(html).toContain('aria-label="Cari pasien"');
    expect(html).toContain("pl-9");
    expect(html).toContain("lucide-search");
  });
});
