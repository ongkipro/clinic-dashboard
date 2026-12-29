// Large screens (ADAPTIVE.md section 3): cards of one page stand in pairs, a list fills the page, and a bill has three parts.
import { readFileSync } from "node:fs";
import { createElement as h } from "react";
import { renderToStaticMarkup as html } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { FormSection } from "../../src/components/templates/form-page";
import { ListPage } from "../../src/components/templates/templates";
import { CARD_PAIRS, ROW } from "../../src/components/templates/tiers";
import { Split } from "../../src/app/(app)/kasir/split";

vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => ({}), useSearchParams: () => new URLSearchParams() }));

const page = (more: object) => html(h(ListPage, { title: "Stok", state: { kind: "rows" }, ...more } as never, h("section", null, "SATU"), h("section", null, "DUA")));

describe("ListPage on a large screen", () => {
  it("pair: the cards share a grid from t5 and keep their order; without it nothing is wrapped", () => {
    const out = page({ pair: true });
    expect(out).toMatch(/data-slot="card-pairs"[^>]*><section>SATU<\/section><section>DUA<\/section><\/div>/);
    expect(out).toContain("@t5/page:grid-cols-2");
    expect(page({})).not.toContain("card-pairs");
  });
  it("a lone card and what is not a card take the whole row", () => {
    expect(CARD_PAIRS).toContain("@t5/page:[&>:not(section)]:col-span-full");
    expect(CARD_PAIRS).toContain("@t5/page:[&>section:only-of-type]:col-span-full");
    expect(ROW).toBe("@t5/page:col-span-full");
  });
});

describe("a card of settings rows", () => {
  it("fills the column it stands in; its rows and its fields share the room by the card's own width (form-page.module.css)", () => {
    const card = (stacked: boolean) => html(h(FormSection, { title: "Pajak", stacked, children: "ISI" }));
    for (const out of [card(false), card(true)]) expect(out).not.toMatch(/max-w-\[\d+em\]/);
    expect(card(true)).toContain('data-slot="form-stack"');
    const css = readFileSync("src/components/templates/form-page.module.css", "utf8");
    for (const step of ["(min-width: 76em)", "(min-width: 44em)", "(min-width: 84em)"]) expect(css).toContain(step);
  });
});

describe("Split: a bill", () => {
  const bill = (more: object) => html(h(Split, { side: "BAYAR", rest: "LAIN", children: "ITEM", ...more } as never));
  it("the payment follows the items in reading order, at the right from t3", () => {
    const out = bill({});
    expect(["ITEM", "BAYAR", "LAIN"].map((x) => out.indexOf(x)).every((x, i, l) => x > (l[i - 1] ?? -1))).toBe(true);
    expect(out).toContain("@t3/page:grid-cols-[minmax(0,1fr)_22em] @t4/page:grid-cols-[minmax(0,1fr)_25em]");
  });
  it("from t5 the rest has a column of its own, only when it holds something", () => {
    expect(bill({})).toMatch(/@t5\/page:has-\[&gt;\[data-slot=rest\]:not\(:empty\)\]:grid-cols-\[minmax\(0,1\.6fr\)_minmax\(28em,1fr\)_minmax\(28em,1fr\)\]/);
    expect(bill({ rest: undefined })).not.toContain("28em");
  });
  it("wide: a rest with a table goes under the items, beside a side of any length, until there are three", () => {
    expect(bill({ wide: true })).toContain("@t3/page:grid-rows-[auto_1fr] @t5/page:grid-rows-1");
    expect(bill({ wide: true })).toContain("@t3/page:row-span-2 @t5/page:row-span-1");
    expect(bill({ wide: true })).toContain("empty:hidden @t3/page:col-start-1");
    expect(bill({ wide: true })).not.toContain("col-span-full");
    expect(bill({ wide: true })).toContain("@t5/page:grid-cols-[minmax(0,2fr)_minmax(0,3fr)_22em]");
  });
});
