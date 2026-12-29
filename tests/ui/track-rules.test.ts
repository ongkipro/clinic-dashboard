// The rules of the shared tracks and boxes repaired in wave 30 (NH-01, P2-01, NH-14, NH-17, NH-11, A15-29, NH-04). What they look like is for the browser specs.
import { createElement as h } from "react";
import { renderToStaticMarkup as html } from "react-dom/server";
import { readFileSync } from "node:fs";
import { Download } from "lucide-react";
import { expect, it } from "vitest";
import { DashboardHeader } from "../../src/components/dashboard/page";
import { JumpLinks } from "../../src/components/templates/templates";
import { TabRow } from "../../src/components/ui/tab-row";

const read = (f: string) => readFileSync(f, "utf8");

it("the chip of a tab track and of the menu slides only on the way to another item", () => {
  expect(html(h(TabRow, { track: true, current: "a" }))).toContain('data-glide="off"');
  expect(html(h(TabRow, { current: "a" }))).not.toContain("data-glide");
  expect(read("src/components/shell/shell.tsx")).toMatch(/chip-track`\} data-still="" data-glide="off"/);
  expect(read("src/styles/layer.css")).toMatch(/\.chip-track\[data-glide="off"\]:not\(:has\(\.chip-item\[data-pressed\]\)\)::before \{ transition: none; \}/);
});

it("the links to the parts of a page wrap, so none is hidden", () => {
  const out = html(h(JumpLinks, { items: [{ id: "a", label: "Paket" }, { id: "b", label: "Saldo" }] }));
  expect(out).toMatch(/^<nav aria-label="Bagian" class="[^"]*flex-wrap/);
  expect(out).not.toMatch(/overflow-x-auto|nowrap/);
});

it("a second track may shrink, so it folds instead of lying over the record beside its list", () => {
  expect(read("src/components/templates/own-tabs.tsx")).not.toMatch(/beside:flex-none(?!\w)[^\n]*cn|cn\([^\n]*beside:flex-none/);
  expect(read("src/components/templates/own-tabs.tsx")).toContain("beside:flex-initial");
});

it("the actions of a home keep their words at every width", () => {
  const out = html(h(DashboardHeader, { title: "Ringkasan", actions: [{ label: "Ekspor", href: "/ekspor", icon: Download }] }));
  expect(out).toContain("Ekspor");
  expect(out).not.toContain("sr-only");
});

it("the question about measuring sticks in the page and never hangs over it with large text; a sheet gives its body the room", () => {
  expect(read("src/app/(public)/_pixel-consent-banner.tsx")).toMatch(/sticky bottom-\[min\(0px,\(100dvh-36rem\)\*1000\)\]/);
  expect(read("src/components/ui/form-sheet.tsx")).not.toContain("max-h-[60vh]");
});
