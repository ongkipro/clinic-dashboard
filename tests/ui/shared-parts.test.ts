// Small shared parts: Disclosure, StatusBadge, LinkTabs, the button sizes and the phone number.
import { createElement as h } from "react";
import { renderToStaticMarkup as html } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Button } from "../../src/components/ui/button";
import { Disclosure } from "../../src/components/ui/disclosure";
import { LinkTabs } from "../../src/components/ui/link-tabs";
import { StatusBadge } from "../../src/components/ui/status-badge";
import { Switch } from "../../src/components/ui/switch";
import { formatPhone } from "../../src/lib/phone";
import { DataTable } from "../../src/components/templates/data-table";
import { pageTabsFor } from "../../src/components/shell/nav";

describe("shared parts", () => {
  it("keyboard focus lands on the labelled horizontal scroller of a wide list", () => {
    const out = html(h(DataTable<string>, { caption: "Klinik", rows: ["A"], columns: [
      { id: "name", label: "Nama", cell: (n) => n }, { id: "link", label: "Tindakan", cell: () => h("a", { href: "/detail" }, "Lihat") },
    ] }));
    const scroller = out.match(/<div[^>]*overflow-x-auto[^>]*>/)?.[0];
    expect(scroller).toMatch(/tabindex="0"/i);
    expect(scroller).toContain('role="region" aria-label="Klinik"');
    expect(out.match(/tabindex="0"/gi)).toHaveLength(1);
  });
  it("the expense tabs distinguish operating expenses, recurring expenses and petty cash", () => {
    expect(pageTabsFor("owner", "biaya").map((t) => t.label)).toEqual(["Biaya Operasional", "Biaya Rutin", "Kas Kecil"]);
  });
  it("Disclosure: a native details with a chevron and its count in the summary", () => {
    const out = html(h(Disclosure, { summary: "Selesai", count: 0, tone: "heading", children: "ISI" }));
    expect(out).toMatch(/^<details[^>]*><summary[^>]*><svg[^>]*chevron-right.*Selesai<span[^>]*> \(0\)<\/span><\/span><\/summary>ISI<\/details>$/);
  });
  it("StatusBadge: only a draft carries the pencil", () => {
    const badge = (tone: "neutral" | "draft") => html(h(StatusBadge, { tone, children: "X" }));
    expect(badge("draft")).toContain("lucide-pencil-line");
    expect(badge("neutral")).not.toContain("pencil");
  });
  it("StatusBadge: a short label never wraps in a table cell, a sentence may", () => {
    const badge = (children: string) => html(h(StatusBadge, { tone: "neutral", children }));
    expect(badge("Belum ada kredensial")).toContain("whitespace-nowrap");
    expect(badge("Alergi: penisilin, lidokain dan lateks")).not.toContain("whitespace-nowrap");
    expect(badge("Belum ada kredensial")).toContain("shrink-0 [td"); // nor beside a long name
    expect(badge("Alergi: penisilin, lidokain dan lateks")).not.toContain("shrink-0 [td");
  });
  it("LinkTabs: a track is as wide as its tabs and one row that scrolls at every width; pills wrap from 700 px", () => {
    const row = (variant: "segmented" | "pills") => html(h(LinkTabs, { label: "X", variant, items: [{ label: "A", href: "/a" }, { label: "B", href: "/b" }] })).match(/class="([^"]*)"/)![1].split(" ");
    expect(row("segmented")).toEqual(expect.arrayContaining(["w-fit", "max-w-full", "flex-nowrap", "overflow-x-auto"]));
    expect(row("segmented")).not.toContain("flex-wrap");
    expect(row("pills")).toEqual(expect.arrayContaining(["flex-wrap", "max-[699px]:flex-nowrap", "max-[699px]:overflow-x-auto"]));
  });
  it("Button: its height is a minimum, so a wrapped label stays inside; icon buttons keep their square", () => {
    const cls = (size: "sm" | "default" | "lg" | "icon") => /class="([^"]*)"/.exec(html(h(Button, { size })))![1].split(" ");
    for (const [size, min] of [["sm", "min-h-8"], ["default", "min-h-9"], ["lg", "min-h-10"]] as const) {
      expect(cls(size)).toEqual(expect.arrayContaining(["h-fit", min, "max-md:min-h-[44px]"]));
      expect(cls(size).some((c) => /^h-\d/.test(c))).toBe(false);
    }
    expect(cls("icon")).toContain("size-9");
  });
  it("Switch: track and thumb grow together with larger text (a px track disappears under a rem thumb)", () => {
    expect(html(h(Switch, {}))).not.toMatch(/data-\[size=\w+\]:[hw]-\[[\d.]+px\]/);
  });
  it("formatPhone groups an Indonesian mobile number and leaves any other shape alone", () => {
    expect(formatPhone("+6281100000999")).toBe("+62 811-0000-0999");
    expect(formatPhone("081298765432")).toBe("0812-9876-5432"); // a supplier's number is kept as it was typed
    expect(formatPhone("+62811••••999")).toBe("+62811••••999");
    expect(formatPhone("+6581234567")).toBe("+6581234567");
    expect(formatPhone("+622155512345")).toBe("+622155512345"); // a Jakarta landline is not "215-5512-345"
  });
});
