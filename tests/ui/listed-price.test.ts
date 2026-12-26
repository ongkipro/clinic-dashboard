// P08 and P09, second pass, without a database: the old price of a printed list on the bill form, the bank details of Isi Saldo, and the two answers of a held
// booking that are a page of their own.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ asked: 0, calls: [] as unknown[][], to: "" }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath() {} }));
vi.mock("next/navigation", () => ({ redirect(to: string) { state.to = to; throw new Error("REDIRECT"); }, useRouter: () => ({}), usePathname: () => "/kasir", useSearchParams: () => new URLSearchParams() }));
vi.mock("../../src/modules/org/context/store", () => ({ requestContext: async () => { state.asked++; return { kind: "blocked" }; }, appPool: async () => ({}) }));
import { issueAction } from "../../src/app/(app)/kasir/actions";
import { IssueForm } from "../../src/app/(app)/kasir/forms";
import { listable } from "../../src/app/(app)/kasir/listed-price-fields";
import { depositNow } from "../../src/app/(app)/jadwal/janji-text";
import { topUpAction } from "../../src/app/(app)/kasir/paket-saldo/actions";
import { TopUpForm } from "../../src/app/(app)/kasir/paket-saldo/forms";

const ID = "0197f0a0-0000-7000-8000-000000000001";
const ctx = { tenantId: ID } as never;
const form = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries({ key: ID, ...o })) f.set(k, v); return f; };
const former = { [ID]: [{ price: 350_000, until: "2026-12-20T03:00:00Z" }] };
beforeEach(() => { state.asked = 0; });

describe("old price of a printed list", () => {
  it("is offered only when it is lower than the price of the row", () => {
    expect([listable(former[ID], 400_000).length, listable(former[ID], 350_000).length, listable(former[ID], null).length, listable(undefined, 1).length]).toEqual([1, 0, 0, 0]);
    const bill = (f: typeof former | undefined) => renderToStaticMarkup(createElement(IssueForm, { tz: "Asia/Jakarta", ctx, branch: null, visit: ID, patient: ID, label: "Buat tagihan", former: f, initial: [{ item_id: ID, name: "Laser", price: 400_000, quantity: 1 }] }));
    expect(bill(former)).toContain("Tambah diskon, promo, atau harga lama");
    expect(bill(undefined)).toContain("Tambah diskon atau promo");
    expect(bill(undefined)).not.toContain("harga lama");
  });
  it("needs its note and stands alone; a refusal comes before the database", async () => {
    const line = { visit: ID, patient: ID, "item:0": ID, "qty:0": "1", "lp:0": "350000", "lnote:0": "Brosur di meja kasir" };
    for (const [over, says] of [[{ "lnote:0": " a " }, "tertulis"], [{ "lnote:0": "x".repeat(201) }, "tertulis"], [{ "disc:0": "10.000", "why:0": "setia" }, "digabung"], [{ "promo:0": "MEMBER10" }, "digabung"], [{ "lp:0": "-5" }, "Pilih item"], [{ "lp:0": "0" }, "Pilih item"]] as const) {
      expect((await issueAction({}, form({ ...line, ...over } as Record<string, string>))).error, JSON.stringify(over)).toContain(says);
    }
    expect(state.asked).toBe(0);
    await issueAction({}, form(line));
    expect(state.asked).toBe(2); // the free stock (GF-1), then the bill
  });
});

describe("Isi Saldo", () => {
  it("cash asks for no bank; a bank detail that is too long is refused before the database", async () => {
    const h = renderToStaticMarkup(createElement(TopUpForm, { ctx, patient: ID, branch: null, prominent: true } as never));
    expect(h).toContain("Uang diterima");
    expect(h).not.toContain("Nomor referensi");
    const f = { patient: ID, method: "transfer", amount: "200.000" };
    expect((await topUpAction({}, form({ ...f, reference: "x".repeat(61) }))).error).toContain("60 huruf");
    expect(state.asked).toBe(0);
    await topUpAction({}, form({ ...f, bank: "BCA", reference: "TRF-1" }));
    expect(state.asked).toBe(1);
  });
});

it("a DP whose deadline has passed and that is not lost says so", () => {
  const d = { state: "held", amount: 200_000, cutoffAt: new Date("2027-01-04T03:00:00Z"), resultNow: "moved_to_balance" } as never;
  expect(depositNow(d, "Asia/Jakarta", new Date("2027-01-04T04:00:00Z"))).toContain("sekarang, DP masuk saldo pasien, tidak hangus");
  expect(depositNow(d, "Asia/Jakarta", new Date("2027-01-04T02:00:00Z"))).not.toContain("sekarang");
});
