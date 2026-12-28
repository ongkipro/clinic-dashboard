// Sisa Bahan, the form as it opens: nothing is chosen, so no amount is asked and nothing would be sent; "Semua bahan" stands only above more than one
// material. What the presses do is in the browser spec (sisa-peringatan.spec.ts), what the submit records in tests/inventory/leftovers.test.ts.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ redirect: vi.fn(), usePathname: () => "/", useRouter: () => ({}) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("../../src/modules/org/context/store", () => ({ appPool: async () => null, requestContext: async () => ({ kind: "blocked" }) }));
const { LeftoverForm } = await import("../../src/app/(app)/ruang/sisa/forms");
const { discardQuestion } = await import("../../src/app/(app)/ruang/sisa/labels");

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const line = (n: number, name: string) => ({ item: U(n), name, unit: "ml", left: 6, vial: null, batches: [{ id: U(n + 50), no: `B-${n}`, expiry: "2027-06-01", free: 6 }] });
const open = (...lines: ReturnType<typeof line>[]) => renderToStaticMarkup(createElement(LeftoverForm, { ctx: { t: U(1), r: "nurse", b: U(2) } as never, request: U(3), lines, done: null }));

it("opens with every material on Belum and no amount, condition or reason to fill in", () => {
  const out = open(line(10, "Serum"), line(11, "Gel"));
  for (const n of [10, 11]) expect(out).toMatch(new RegExp(`<input[^>]*name="t:${U(n)}"[^>]*value="later"`));
  expect(out).not.toMatch(/name="(?:q|c|b):|name="reason"/);
  expect(out).toContain('aria-label="Semua bahan diapakan"');
});
it("one material has only its own choice", () => {
  const out = open(line(10, "Serum"));
  expect(out).toContain('aria-label="Serum diapakan"');
  expect(out).not.toContain("Semua bahan");
});
it("asks before a discard only when every amount can be sent; item and amount are joined by a dot", () => {
  const tox = (typed: string) => ({ name: "Toksin Botulinum 100 U", unit: "U", typed });
  const back = { name: "Serum", unit: "ml", typed: "1,5", condition: "unopened" as const };
  expect(discardQuestion([tox(" 100 ")], [])).toBe("Buang Toksin Botulinum 100 U · 100 U? Stok berkurang dan tidak dapat dikembalikan.");
  expect(discardQuestion([tox("60")], [back])).toMatch(/Dikembalikan ke apoteker: Serum · 1,5 ml \(belum dibuka\)\.$/);
  for (const typed of ["", "0", "0,0", "0.0", "abc", "-1", "2.5", "1,00001"]) {
    expect(discardQuestion([tox(typed)], []), typed).toBeNull();
    expect(discardQuestion([tox("60")], [{ ...back, typed }]), typed).toBeNull();
  }
  expect(discardQuestion([tox("60")], [{ ...back, condition: undefined }])).toBeNull();
  expect(discardQuestion([tox("9.999")], [])).not.toBeNull(); // more than is left still asks
});
