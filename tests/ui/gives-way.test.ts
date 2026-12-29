// NH-06, NH-07: one accent button per view. The list beside an open record gives its own up; `beside` (app/globals.css) holds only while a record is open.
import { createElement as h } from "react";
import { renderToStaticMarkup as html } from "react-dom/server";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ListPage } from "../../src/components/templates/templates";
import { isSimulatedBody, receiptLines } from "../../src/app/(app)/kasir/struk/body";
import { simulatedLines } from "../../src/app/(app)/kasir/struk/correction";

const box = (out: string) => /data-slot="page-primary" class="([^"]*)"/.exec(out)![1];
const page = (more: object) => html(h(ListPage, { title: "Permintaan Klinis", primaryAction: { label: "Ajukan", href: "/permintaan/baru" }, state: { kind: "rows" }, children: null, ...more } as never));

describe("the main button of a list", () => {
  it("gives way with `pane`, and only under `beside`, so without an open record it stays the accent button", () => {
    const out = page({ pane: true });
    const extra = box(out).split(" ").filter((c) => !["grid", "min-w-0"].includes(c));
    expect(extra).toContain("beside:[&amp;_[data-variant=default]]:bg-background");
    expect(extra.every((c) => c.startsWith("beside:"))).toBe(true);
    expect(out).toMatch(/<a[^>]*data-variant="default"[^>]*class="[^"]*\bbg-primary\b/);
    expect(readFileSync("src/app/globals.css", "utf8")).toMatch(/@custom-variant beside \{[^}]*\[data-slot="list-record"\]\[data-open\]/);
  });
  it("a list without `pane`, and one with nothing to choose, keep it", () => {
    expect(box(page({}))).toBe("grid min-w-0");
    expect(box(page({ pane: true, state: { kind: "empty", message: "Belum ada permintaan." } }))).toBe("grid min-w-0");
  });
});

describe("the receipt on the patient's page", () => {
  const text = "KLINIK UJI\nTotal dibayar Rp10.000\nSimpan struk ini sebagai bukti pembayaran.";
  it("a simulated payment is known by the first line of the frozen text, and by that alone", () => {
    expect(isSimulatedBody(`SIMULASI\n${text}`)).toBe(true);
    expect(isSimulatedBody(text)).toBe(false);
    expect(isSimulatedBody(`KLINIK SIMULASI\n${text}`)).toBe(false);
  });
  it("says that no money came in, and no longer asks to be kept as proof", () => {
    const lines = [...receiptLines(`SIMULASI\n${text}`, true), ...simulatedLines({ is_simulated: true })].join("\n");
    expect(lines).toContain("Pembayaran simulasi. Uangnya belum diterima.\nStruk ini bukan bukti pembayaran.");
    expect(lines).not.toContain("Simpan struk ini");
    const src = readFileSync("src/app/(public)/aftercare/[token]/page.tsx", "utf8");
    expect(src).toContain("receiptLines(r.body, r.void || simulated), ...simulatedLines({ is_simulated: simulated })");
  });
});
