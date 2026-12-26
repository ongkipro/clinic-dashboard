// GAP-07 round 4 (one quantity rule across the app): every quantity field a server action reads goes through parseQtyId ("." groups
// thousands, "," is the decimal separator), so "1.000" reaches the command as 1000 and "1,5" as 1.5, and an old dotted decimal
// ("2.5") is refused before any command. The request context, the transaction and each module command are stubbed; the
// database side of the parser is tests/stock/receive-supplier.test.ts (Terima Stok) and tests/import/stock-opening.test.ts.
import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const io = vi.hoisted(() => ({ role: "pharmacist", calls: [] as unknown[][] }));
const spy = (name: string) => async (...args: unknown[]) => {
  io.calls.push([name, ...args.slice(1)]);
  return { id: "00000000-0000-7000-8000-000000000001", returnId: "00000000-0000-7000-8000-000000000001", replayed: false, items: [] };
};
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("../../src/modules/org/context/store", () => ({
  requestContext: vi.fn(async () => ({
    kind: "ok",
    active: { context: { actingRole: io.role, tenantId: "00000000-0000-7000-8000-0000000000aa", staffId: "00000000-0000-7000-8000-0000000000bb", activeBranchId: "00000000-0000-7000-8000-0000000000cc" } },
  })),
  appPool: vi.fn(async () => ({})),
}));
vi.mock("../../src/modules/org/context/context", async (orig) => ({ ...(await orig<object>()), STALE_CONTEXT: "stale", staleContext: () => false }));
vi.mock("../../src/db/rls/context", () => ({ withTenantContext: vi.fn(async (_p: unknown, _c: unknown, fn: (db: unknown) => unknown) => fn({ query: async () => ({ rows: [] }) })) }));
vi.mock("../../src/modules/purchasing/suppliers/suppliers", async (orig) => ({ ...(await orig<object>()), returnToSupplier: spy("returnToSupplier") }));
vi.mock("../../src/modules/purchasing/payables/payables", async (orig) => ({ ...(await orig<object>()), savePurchaseOrder: spy("savePurchaseOrder") }));
vi.mock("../../src/modules/purchasing/rules/rules", async (orig) => ({ ...(await orig<object>()), submitReceipt: spy("submitReceipt") }));
vi.mock("../../src/modules/pharmacy/pharmacy", async (orig) => ({ ...(await orig<object>()), mapRecipe: spy("mapRecipe"), confirmSelection: spy("confirmSelection") }));
vi.mock("../../src/modules/inventory/materials/materials", async (orig) => ({ ...(await orig<object>()), requestMaterials: spy("requestMaterials") }));
vi.mock("../../src/modules/inventory/depots/depots", async (orig) => ({ ...(await orig<object>()), transferBetweenDepots: spy("transferBetweenDepots") }));
vi.mock("../../src/modules/catalog/catalog", async (orig) => ({ ...(await orig<object>()), publish: spy("publish") }));
vi.mock("../../src/modules/clinical/requests/requests", async (orig) => ({ ...(await orig<object>()), createRequest: spy("createRequest") }));

const U = () => randomUUID();
const form = (fields: Record<string, string>) => {
  const f = new FormData();
  f.set("key", U());
  for (const [k, v] of Object.entries(fields)) f.append(k, v);
  return f;
};
beforeEach(() => { io.calls = []; });
const last = () => io.calls.at(-1)!;

describe("round 4: 1.000 = 1000 and 1,5 = 1.5 in every quantity action; 2.5 refused before any command", () => {
  it("pembelian returnAction (retur ke pemasok)", async () => {
    const { returnAction } = await import("../../src/app/(app)/pembelian/actions");
    io.role = "purchasing";
    for (const [typed, want] of [["1.000", "1000"], ["1,5", "1.5"]]) {
      await returnAction({}, form({ supplier: U(), batch: U(), qty: typed, reason: Object.keys((await import("../../src/app/(app)/pembelian/labels")).RETURN_REASON)[0], note: "Rusak saat terima" }));
      expect((last()[3] as { quantity: string }).quantity, typed).toBe(want);
    }
    const before = io.calls.length;
    expect((await returnAction({}, form({ supplier: U(), batch: U(), qty: "2.5", reason: "damaged", note: "Rusak" }))).error).toMatch(/titik pemisah ribuan/);
    expect(io.calls.length).toBe(before);
  });

  // Round 5: the PO line and goods-receipt quantities; "1.00" (not a thousands group) is refused before any command.
  it("pembelian poSaveAction (PO line quantity)", async () => {
    const { poSaveAction } = await import("../../src/app/(app)/pembelian/actions");
    io.role = "purchasing";
    for (const [typed, want] of [["1.000", "1000"], ["1,5", "1.5"]]) {
      await poSaveAction({}, form({ supplier: U(), "item:0": U(), "qty:0": typed, "price:0": "12.500" }));
      expect((last()[3] as { lines: { quantity: string; unitPrice: number }[] }).lines[0], typed).toMatchObject({ quantity: want, unitPrice: 12_500 });
    }
    const before = io.calls.length;
    expect((await poSaveAction({}, form({ supplier: U(), "item:0": U(), "qty:0": "1.00", "price:0": "12500" }))).error).toMatch(/titik pemisah ribuan/);
    expect(io.calls.length).toBe(before);
  });

  // Buat PO and Ubah PO post every row: a row with a quantity or a price but no item is refused at its item, never left out of a saved PO.
  it("pembelian poSaveAction (a filled row without an item)", async () => {
    const { poSaveAction } = await import("../../src/app/(app)/pembelian/actions");
    io.role = "purchasing";
    const first = { supplier: U(), "item:0": U(), "qty:0": "1", "price:0": "12500" };
    for (const row of [{ "qty:1": "5", "price:1": "" }, { "qty:1": "", "price:1": "75000" }])
      expect(await poSaveAction({}, form({ ...first, "item:1": "", ...row }))).toMatchObject({ error: expect.stringMatching(/^Isi item/), fields: { "item:1": expect.any(String) } });
    expect(io.calls).toEqual([]);
    await poSaveAction({}, form({ ...first, "item:1": "", "qty:1": "", "price:1": "" })); // an empty row is not a line
    expect((last()[3] as { lines: unknown[] }).lines).toHaveLength(1);
  });

  it("pembelian receiveAction (goods receipt quantity)", async () => {
    const { receiveAction } = await import("../../src/app/(app)/pembelian/actions");
    io.role = "purchasing";
    const line = (qty: string) => ({ supplier: U(), "item:0": U(), "batch:0": "B-1", "expiry:0": "2030-01-01", "qty:0": qty, "cost:0": "1000" });
    for (const [typed, want] of [["1.000", "1000"], ["1,5", "1.5"]]) {
      await receiveAction({}, form(line(typed)));
      expect((last()[3] as { lines: { quantity: string }[] }).lines[0].quantity, typed).toBe(want);
    }
    const before = io.calls.length;
    expect((await receiveAction({}, form(line("1.00")))).error).toMatch(/^Jumlah diterima .*titik pemisah ribuan/);
    expect(io.calls.length).toBe(before);
  });

  it("apotek mapAction (pemetaan resep)", async () => {
    const { mapAction } = await import("../../src/app/(app)/apotek/actions");
    io.role = "pharmacist";
    for (const [typed, want] of [["1.000", "1000"], ["1,5", "1.5"]]) {
      await mapAction({}, form({ version: U(), row: "0", item: U(), qty: typed }));
      expect((last()[4] as { quantity: string }).quantity, typed).toBe(want);
    }
    expect((await mapAction({}, form({ version: U(), row: "0", item: U(), qty: "2.5" }))).error).toMatch(/titik pemisah ribuan/);
  });

  it("ruang extraMaterialAction (bahan tambahan)", async () => {
    const { extraMaterialAction } = await import("../../src/app/(app)/ruang/actions");
    io.role = "nurse";
    for (const [typed, want] of [["1.000", "1000"], ["1,5", "1.5"]]) {
      await extraMaterialAction({}, form({ visit: U(), item: U(), depot: U(), stock: U(), qty: typed }));
      expect((last()[2] as { lines: { quantity: string }[] }).lines[0].quantity, typed).toBe(want);
    }
    expect((await extraMaterialAction({}, form({ visit: U(), item: U(), depot: U(), stock: U(), qty: "2.5" }))).error).toMatch(/titik pemisah ribuan/);
  });

  it("Beli Lagi reaches the command only when the form says so (CW-2)", async () => {
    const { confirmAction } = await import("../../src/app/(app)/pendampingan/actions");
    const { sendToKasirAction } = await import("../../src/app/(app)/pemeriksaan/actions");
    for (const act of [confirmAction, sendToKasirAction]) {
      const id = U();
      await act({}, form({ visit: U(), item: id, [`qty_${id}`]: "1", [`again_${id}`]: "1" }));
      expect((last()[3] as { items: unknown[] }).items).toEqual([{ planItemId: id, quantity: "1", again: true }]);
      await act({}, form({ visit: U(), item: id, [`qty_${id}`]: "1" }));
      expect((last()[3] as { items: unknown[] }).items).toEqual([{ planItemId: id, quantity: "1" }]);
    }
  });

  it("pendampingan confirmAction (pilihan BC)", async () => {
    const { confirmAction } = await import("../../src/app/(app)/pendampingan/actions");
    io.role = "bc";
    const id = U();
    for (const [typed, want] of [["1.000", "1000"], ["1,5", "1.5"]]) {
      await confirmAction({}, form({ visit: U(), item: id, [`qty_${id}`]: typed }));
      expect((last()[3] as { items: { quantity: string }[] }).items[0].quantity, typed).toBe(want);
    }
    const before = io.calls.length;
    await confirmAction({}, form({ visit: U(), item: id, [`qty_${id}`]: "2.5" }));
    expect(io.calls.length).toBe(before);
  });

  it("stok/depot moveAction (pindah antar depot, 3 decimals)", async () => {
    const { moveAction } = await import("../../src/app/(app)/stok/depot/actions");
    io.role = "pharmacist";
    for (const [typed, want] of [["1.000", "1000"], ["1,5", "1.5"]]) {
      await moveAction({}, form({ from: U(), to: U(), batch: U(), quantity: typed }));
      expect((last()[2] as { lines: { quantity: string }[] }).lines[0].quantity, typed).toBe(want);
    }
    expect((await moveAction({}, form({ from: U(), to: U(), batch: U(), quantity: "2.5" }))).error).toMatch(/titik pemisah ribuan/);
  });

  it("permintaan createRequestAction (dose: 1.000 = 1000, 1,5 = 1.5 as micro-units; 2.5 refused)", async () => {
    const { createRequestAction } = await import("../../src/app/(app)/permintaan/actions");
    io.role = "nurse";
    for (const [typed, micro] of [["1.000", 1_000_000_000], ["1,5", 1_500_000]] as const) {
      await createRequestAction({}, form({ visit: U(), plan: U(), kind: "addition", version: U(), stage: "1", qty: "1", reason: "Butuh tambahan", dose: typed, dose_unit: "ml" }));
      expect(JSON.stringify(last()), typed).toContain(`"doseMicro":${micro}`);
    }
    expect((await createRequestAction({}, form({ visit: U(), plan: U(), kind: "addition", version: U(), stage: "1", qty: "1", reason: "Butuh tambahan", dose: "2.5", dose_unit: "ml" }))).error)
      .toMatch(/koma desimal/);
  });

  // Integrated review Minor-1/-3: the BHP recipe quantity (3 decimals) and the whole-number fields (minutes, days, rupiah) of
  // Master Layanan follow the same rule; "2.5" in a recipe row and "1.5" minutes are refused, never read as 25 or 15.
  it("layanan publishServiceAction (BHP recipe quantity and whole-number fields)", async () => {
    const { publishServiceAction } = await import("../../src/app/(app)/layanan/actions");
    io.role = "owner";
    const svc = (qty: string, minutes = "30") => form({ code: "FAC-1", reason: "Uji aturan angka", name: "Facial", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: "150.000", prep_min: "5", treatment_min: minutes, buffer_min: "5", bhp_material_0: U(), bhp_qty_0: qty, bhp_unit_0: "ml" });
    for (const [typed, want] of [["1.000", 1000], ["1,5", 1.5]] as const) {
      await publishServiceAction({}, svc(typed));
      const fields = last()[2] as { normal_price: number; material_formula: { qty: number }[] };
      expect(fields.material_formula[0].qty, typed).toBe(want);
      expect(fields.normal_price).toBe(150_000);
    }
    const before = io.calls.length;
    expect((await publishServiceAction({}, svc("2.5"))).error).toMatch(/titik pemisah ribuan/);
    expect((await publishServiceAction({}, svc("1", "1.5"))).error).toMatch(/pemisah ribuan/);
    expect(io.calls.length).toBe(before);
  });
});
