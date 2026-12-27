// What the look at the merged version of 27 Dec 2026 found (A13) and the shared parts now promise.
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { when } from "../../src/app/(app)/stok/labels";
import { Attention, Attentions } from "../../src/app/vendor/_lib/shell";

const count = (s: string, x: string) => s.split(x).length - 1;

describe("Perlu ditangani of the product console", () => {
  it("is one strip for every matter of a page (A13-05)", () => {
    const out = renderToStaticMarkup(h(Attentions, { items: [{ text: "Satu.", href: "/vendor/tim", goes: "Buka Tim" }, false, { text: "Dua.", href: "#riwayat" }, { text: "Tiga." }] }));
    expect(count(out, "Perlu ditangani")).toBe(1);
    expect(count(out, 'role="status"')).toBe(1);
    expect(out).toContain('href="/vendor/tim"');
    expect(out).toContain('href="#riwayat"');
    expect(out).toContain("<span>Tiga.</span>");
  });
  it("is not there without a matter, and one matter alone looks the same", () => {
    expect(renderToStaticMarkup(h(Attentions, { items: [false] }))).toBe("");
    expect(renderToStaticMarkup(h(Attention, null, "Satu."))).toBe(renderToStaticMarkup(h(Attentions, { items: [{ text: "Satu." }] })));
  });
});

it("a stock time is never parted from its zone (A13-06)", () => {
  expect(when("2026-12-27T03:30:00Z")).toMatch(/10[.:]30\u00a0WIB$/);
});
