// The pages outside the normal way, without a browser: what they say, and that they stand alone (tests/ui/edges.spec.ts opens them).
import { readFileSync } from "node:fs";
import { createElement as el } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import RootError from "../../src/app/error";
import GlobalError from "../../src/app/global-error";
import NotFound from "../../src/app/not-found";
import { EdgePage } from "../../src/components/edge-page";
import { notFoundBody, notFoundDocument } from "../../src/lib/not-found-page";

const failed = { error: new Error("rahasia"), retry: () => {} };

describe("edge pages", () => {
  it("Next's own not-found shows the same markup as the proxy", () => {
    expect(renderToStaticMarkup(el(NotFound))).toContain(notFoundBody("app"));
    expect(notFoundDocument("app", "n")).toContain(notFoundBody("app"));
  });
  it("a wrong path of a published clinic leads to its home page; an unknown clinic learns nothing and gets no link (S-site-2)", () => {
    expect(notFoundBody("clinic")).toMatch(/<a [^>]*href="\/"[^>]*>Ke Beranda/);
    expect(notFoundBody("booking")).not.toContain("<a ");
  });
  it("an error page claims nothing about a change (the line after a sent form is error-claims.test.ts), never shows the error, and offers the way on", () => {
    for (const html of [renderToStaticMarkup(el(RootError, failed)), renderToStaticMarkup(el(GlobalError, failed))]) {
      expect(html).toContain("Halaman ini belum dapat ditampilkan");
      expect(html).toContain("Coba Lagi");
      expect(html).not.toMatch(/rahasia|Tidak ada yang berubah|tersimpan/);
    }
  });
  it("the page for a failed root layout imports only the line after a sent form, which needs React alone, and names no product", () => {
    const imports = (f: string) => [...readFileSync(f, "utf8").matchAll(/^import .* from "([^"]+)";/gm)].map((m) => m[1]);
    expect(imports("src/app/global-error.tsx")).toEqual(["../components/ui/sent-note"]);
    expect(imports("src/components/ui/sent-note.tsx")).toEqual(["react", "./just-sent"]);
    expect(imports("src/components/ui/just-sent.ts")).toEqual([]);
    expect(renderToStaticMarkup(el(GlobalError, failed))).not.toMatch(/klinikmu/i);
  });
  it("a clinic's name is text, and only a real colour becomes its accent", () => {
    const html = renderToStaticMarkup(el(EdgePage, { title: "<b>Klinik</b>", accent: "red;x:url(//a)", children: "Teks" }));
    expect(html).toContain("&lt;b&gt;Klinik&lt;/b&gt;");
    expect(html).not.toContain("url(//a)");
    expect(renderToStaticMarkup(el(EdgePage, { title: "K", accent: "#112233", children: "T" }))).toContain("--m:#112233");
  });
  it("maintenance.html asks for nothing: no request, no script, no name of ours", () => {
    const html = readFileSync("deploy/production/maintenance/maintenance.html", "utf8");
    expect(html).not.toMatch(/<script|<link|src=|https?:|url\(|@import/);
    expect(html.replace(/<!--[\s\S]*?-->/g, "")).not.toMatch(/klinikmu/i);
  });
  it("app and site not-found pages inline app.svg verbatim; console, booking, busy and clinic pages do not", () => {
    const inner = readFileSync("src/lib/icons/app.svg", "utf8").trim().replace(/^<svg[^>]*>/, "").replace(/<\/svg>$/, "");
    expect(inner.length).toBeGreaterThan(20);
    for (const host of ["app", "site"] as const) expect(notFoundBody(host), host).toContain(inner);
    for (const host of ["vendor", "booking", "busy", "clinic"] as const) expect(notFoundBody(host), host).not.toContain(inner);
  });
});
