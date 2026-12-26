// Pembelian by behaviour, without a database (outside review 25 Dec, packets 054 and 055): sums as PostgreSQL rounds them, stock plus what is on order in decimals,
// a prepared receipt never paired with another order, and a closed clinic told in words. The modules below the pages are replaced.
import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { CommandError } from "../../src/lib/command";
import { CLINIC_CLOSED } from "../../src/lib/refusal-text";

const m = vi.hoisted(() => ({ rules: vi.fn(), items: vi.fn(), open: vi.fn(), draft: vi.fn(), po: vi.fn(), reverse: vi.fn() }));
const BRANCH = { id: "b1", name: "Cabang Uji" };
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ unstable_rethrow: () => {}, redirect: vi.fn((to: string) => { throw new Error(`redirect ${to}`); }) }));
vi.mock("../../src/modules/org/context/store", () => ({ requestContext: vi.fn(async () => ({ kind: "ok", active: { context: { tenantId: "t", actingRole: "purchasing" } } })), appPool: vi.fn(async () => ({})) }));
vi.mock("../../src/modules/org/context/context", async (o) => ({ ...(await o<object>()), staleContext: () => false }));
vi.mock("../../src/db/rls/context", async (o) => ({ ...(await o<object>()), withTenantContext: vi.fn(async (_p: unknown, _c: unknown, fn: (db: unknown) => unknown) => fn({})) }));
vi.mock("../../src/modules/inventory/groups", async (o) => ({ ...(await o<object>()), setPharmacyRules: m.rules, cosmeticInjected: vi.fn(async () => []) }));
vi.mock("../../src/modules/inventory/registration", async (o) => ({ ...(await o<object>()), itemCodes: vi.fn(async () => ({})) }));
vi.mock("../../src/modules/inventory/pack", async (o) => ({ ...(await o<object>()), itemPacks: vi.fn(async () => []) }));
vi.mock("../../src/modules/inventory/stock", async (o) => ({ ...(await o<object>()), listItems: m.items }));
vi.mock("../../src/modules/inventory/alerts/alerts", async (o) => ({ ...(await o<object>()), onOrder: m.open }));
vi.mock("../../src/modules/purchasing/payables/payables", async (o) => ({ ...(await o<object>()), getPurchaseOrder: m.po, lastPrices: vi.fn(async () => ({})), reversePayable: m.reverse,
  purchasingContext: vi.fn(async () => ({ role: "purchasing", active_branch_id: "b1", branches: [BRANCH], can_po: true, money: true, items: [{ id: "i1" }], suppliers: [] })) }));
vi.mock("../../src/modules/purchasing/rules/rules", async (o) => ({ ...(await o<object>()), getReceiptDraft: m.draft, receivingFacts: vi.fn(async () => ({})), poFacts: vi.fn(async () => ({ own: true })) }));

const { linesTotal } = await import("../../src/app/(app)/pembelian/po/[id]/ubah/model");
const { loadPoForm, loadReceiveForm } = await import("../../src/app/(app)/pembelian/data");
const { reverseAction } = await import("../../src/app/(app)/pembelian/actions");
const { rulesAction } = await import("../../src/app/(app)/stok/golongan/actions");
const form = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };

describe("Buat PO", () => {
  it("rounds half a rupiah up, as the order itself", () => {
    expect(linesTotal([{ quantity: "1,005", price: "11.500" }, { quantity: "1,005", price: "100" }])).toBe(11_558 + 101);
  });
  it("a price below zero gives no total: one without that line would be wrong (A10-04)", () => {
    expect(linesTotal([{ quantity: "1", price: "5.000" }, { quantity: "1", price: " -10.000" }, { quantity: "1", price: "Rp -10.000" }])).toBeNull();
    expect(linesTotal([{ quantity: "1", price: "20.000", off: { kind: "rp", value: "-5.000" } }])).toBeNull();
    expect(linesTotal([{ quantity: "1", price: "9".repeat(400) }])).toBeNull();
  });
  it("does not order again what stock and an open order cover exactly", async () => {
    m.items.mockResolvedValue([{ id: "i1", name: "Serum", unit: "ml", low: true, fit_quantity: 0.7, min_qty: 0.8, target_qty: 1 }]);
    m.open.mockResolvedValue([{ item_id: "i1", state: "sent", open: 0.1 }]);
    expect(await loadPoForm("b1", true)).toMatchObject({ kind: "ok", low: { fill: [], known: [{ item: "i1", enough: true }] } });
  });
});
it("a prepared receipt without an order is not paired with the order of the address", async () => {
  m.draft.mockResolvedValue({ id: "d1", po_id: null, branch_id: "b1" });
  m.po.mockResolvedValue({ id: "p2", branch_id: "b2" });
  expect(await loadReceiveForm({ siap: randomUUID(), po: randomUUID() })).toMatchObject({ kind: "ok", po: null, own: false, at: BRANCH });
});
it("a closed clinic is told in words at Golongan Produk; a made-up kind reverses nothing", async () => {
  m.rules.mockRejectedValue(new CommandError("ERR_TENANT_SUSPENDED"));
  expect((await rulesAction({}, form({ key: randomUUID(), starts_on: "2026-12-25" }))).error).toBe(CLINIC_CLOSED);
  expect((await reverseAction({}, form({ key: randomUUID(), kind: "toString", id: randomUUID(), reason: "salah catat" }))).error).toBeTruthy();
  expect(m.reverse).not.toHaveBeenCalled();
});
