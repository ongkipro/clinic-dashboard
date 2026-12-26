// CF-4 "Ubah Pilihan" (0615) on the page: which buttons a chosen line has, what the added choice sends, and the words of a refusal.
// Rendered on the server; the rules themselves are in tests/pharmacy/choice-changed.test.ts.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const io = vi.hoisted(() => ({ calls: [] as unknown[][], fail: null as Error | null }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("../../src/modules/org/context/store", () => ({ appPool: async () => ({}), requestContext: async () => ({ kind: "ok", active: { context: {} } }) }));
vi.mock("../../src/modules/org/context/context", async (orig) => ({ ...(await orig<object>()), staleContext: () => false }));
vi.mock("../../src/db/rls/context", async (orig) => ({ ...(await orig<object>()), withTenantContext: async (_p: unknown, _c: unknown, fn: (db: unknown) => unknown) => fn({}) }));
vi.mock("../../src/modules/pharmacy/choices", async (orig) => {
  const to = (name: string) => async (...a: unknown[]) => { if (io.fail) throw io.fail; io.calls.push([name, ...a.slice(1)]); return {}; };
  return { ...(await orig<object>()), withdrawItem: to("withdraw"), chooseItemAgain: to("again") };
});
const { MadeChoices } = await import("../../src/app/(app)/pendampingan/made-choice");
const { SelectionForm } = await import("../../src/app/(app)/pendampingan/forms");
const { addable } = await import("../../src/app/(app)/pendampingan/data");
const { changeItemAction } = await import("../../src/app/(app)/pendampingan/choices-actions");
const { CommandError } = await import("../../src/lib/command");

const U = (n: number) => `00000000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const ctx = { tenantId: U(1), actingRole: "bc", branchId: U(2) } as never;
const item = (n: number, state: string, kind = "service") => ({ id: U(n), plan_item_id: U(100 + n), name: `Item ${n}`, kind, quantity: "1", price: 150_000, state });
const draw = (items: unknown[], fixed: string | null = null) => renderToStaticMarkup(createElement(MadeChoices, { ctx, visit: U(3), made: { fixed, items } as never }));
const count = (s: string, x: string) => s.split(x).length - 1;

describe("Pilihan Pasien", () => {
  it("a chosen treatment can be taken back, a withdrawn one taken again; a started one and a product have no button", () => {
    const out = draw([item(1, "chosen"), item(2, "withdrawn"), item(3, "started"), item(4, "chosen", "product")]);
    expect([count(out, "<form"), count(out, ">Tidak Jadi<"), count(out, ">Pilih Lagi<")]).toEqual([2, 1, 1]);
    expect(out).toContain("Sudah dimulai");
    expect(out).toContain("Rp150.000 / satuan");
  });
  it("once the bill is out nothing can be pressed", () => {
    expect(count(draw([item(1, "chosen"), item(2, "withdrawn")], "choice_billed"), "<form")).toBe(0);
  });
  it("Tambah Pilihan offers only what is not chosen yet, ticks nothing and says it is an addition", () => {
    const line = (n: number) => ({ id: U(100 + n), stage: 1, item_id: U(n), version_id: U(n), name: `Item ${n}`, kind: "service", qty: 1, unit_price: 150_000, line_total: 150_000 });
    const plans = [{ id: U(50), title: "Rencana", state: "active", created_at: "2026-12-01", items: [line(1), line(5)] }];
    const left = addable(plans as never, { fixed: null, items: [item(1, "withdrawn")] } as never);
    expect(left.flatMap((p) => p.items.map((i) => i.name))).toEqual(["Item 5"]);
    expect(addable(plans as never, { fixed: null, items: [item(1, "chosen"), item(5, "chosen")] } as never)).toEqual([]);
    const out = renderToStaticMarkup(createElement(SelectionForm, { ctx, visit: U(3), plans: left, more: true } as never));
    expect(out).toMatch(/<input[^>]*name="more"[^>]*value="1"/);
    expect(out).not.toContain('checked=""');
  });
});

describe("the answer of the press", () => {
  const press = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries({ key: U(9), visit: U(3), item: U(1), ...o })) f.append(k, v); return changeItemAction({}, f); };
  it("take says which way it goes", async () => {
    io.calls = []; io.fail = null;
    expect((await press({ take: "0" })).ok).toContain("tidak jadi");
    expect((await press({ take: "1" })).ok).toContain("Dipilih lagi");
    expect(io.calls.map((c) => [c[0], ...c.slice(2)])).toEqual([["withdraw", U(3), U(1)], ["again", U(3), U(1)]]);
  });
  it("every refusal has its own words, none shows a code", async () => {
    const seen = new Set<string>();
    for (const r of ["choice_billed", "choice_withdrawn", "choice_not_withdrawn", "choice_started", "choice_prepared", "choice_is_product", "item_held", "item_bought"]) {
      io.fail = new CommandError("ERR_VERSION_CONFLICT", r);
      const s = await press({ take: "0" });
      expect(s.ok, r).toBeUndefined();
      expect(s.error, r).toBeTruthy();
      expect(s.error, r).not.toContain("_");
      seen.add(s.error!);
    }
    expect(seen.size).toBe(8);
    io.fail = null;
  });
  it("a broken item id is refused before the database", async () => {
    io.calls = [];
    expect((await press({ item: "x" })).error).toBeTruthy();
    expect(io.calls).toEqual([]);
  });
});
