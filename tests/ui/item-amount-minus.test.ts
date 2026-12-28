// Two ways of writing (WORDS.md): an item and its amount stand apart by " · " ("Toksin Botulinum 100 U · 100 U"), and an amount below zero carries
// the minus U+2212 of the shared rupiah formatter (kasir/labels.ts), here the difference of the two VAT months on Pajak.
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ redirect: vi.fn(), usePathname: () => "/", useRouter: () => ({}) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("../../src/modules/org/context/store", () => ({ appPool: async () => null, requestContext: async () => ({ kind: "blocked" }) }));
const { MonthsPanel } = await import("../../src/app/(app)/keuangan/pajak/parts");

it("Pajak: a month with less billed than recorded shows its difference with the real minus", () => {
  const out = renderToStaticMarkup(createElement(MonthsPanel, { s: { period: "2026-12", basis: "recorded", months: { billed: 100_000, recorded: 350_000, difference: -250_000 } } as never }));
  expect(out).toContain("\u2212Rp250.000");
  expect(out).not.toContain("-Rp");
});
it("the room and the pharmacy never put an amount right behind the name of its item", () => {
  for (const f of ["ruang/sisa/labels.ts", "ruang/sisa/forms.tsx", "ruang/sisa/page.tsx", "ruang/stok/page.tsx", "apotek/siapkan/page.tsx", "apotek/actions.ts", "apotek/pengembalian/page.tsx"]) {
    expect(readFileSync(`src/app/(app)/${f}`, "utf8").match(/name\} \$\{.{0,40}/g) ?? [], f).toEqual([]);
  }
});
