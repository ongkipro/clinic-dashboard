// The money pages after the screening of 25 Dec (S-money-9, 12, 13): rupiah examples in one form, one word for one button, no card without a figure.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

const APP = join(__dirname, "../../src/app/(app)");
const pages = readdirSync(APP, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".tsx")).map((f) => [f, readFileSync(join(APP, f), "utf8")] as const);

it("an example amount in rupiah has its dots", () => {
  const bare = pages.flatMap(([f, s]) => s.split("\n").filter((l) => /\(Rp\)|preview="rupiah"|lock="rupiah"/.test(l) && /placeholder="Contoh: -?\d{4,}"/.test(l)).map((l) => `${f}: ${l.trim().slice(0, 80)}`));
  expect(bare).toEqual([]);
});

it("a period is applied with one word", () => {
  expect(pages.filter(([f, s]) => /^(keuangan|laporan|komisi|kasir|piutang)\//.test(f) && />Tampilkan<\/(button|Button)>/.test(s)).map(([f]) => f)).toEqual([]);
});

it("the way to the next step of a row is never the fill of something chosen", () => {
  expect(pages.filter(([f, s]) => /^(keuangan|laporan|komisi|kasir|piutang|persetujuan|ekspor)\//.test(f) && /buttonVariants\(\{ variant: "secondary"/.test(s)).map(([f]) => f)).toEqual([]);
});
