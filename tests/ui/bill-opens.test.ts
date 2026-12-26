// A bill just issued opens at once, ready to pay, from every place that issues one: a visit, Jual Cepat and Jual Paket (until 24 Dec 2026 the last two
// answered with a link "Lanjut ke Pembayaran", one press more per sale). The context, the database and the invoice writers are fakes.
import { expect, it, vi } from "vitest";

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`redirect ${to}`); } }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("../../src/modules/org/context/store", () => ({ requestContext: async () => ({ kind: "ok", active: { context: { tenantId: U(1), actingRole: "fo_cashier", staffId: U(2), activeBranchId: U(3) }, branches: [] } }), appPool: async () => ({}) }));
vi.mock("../../src/db/rls/context", () => ({ withTenantContext: async (_p: unknown, _c: unknown, fn: (db: unknown) => unknown) => fn({}) }));
vi.mock("../../src/modules/cashier/kasir/kasir", async (orig) => ({
  ...(await orig<object>()), openKasirInvoice: async () => ({ invoiceId: U(9) }), issueKasirInvoice: async () => ({ invoice_id: U(9), number: "INV-1", discount_pending: true }),
}));
// GF-1 asks the free stock before the bill: all of it is there
vi.mock("../../src/modules/inventory/free", async (orig) => ({ ...(await orig<object>()), freeStock: async () => ({}), shortOf: () => [] }));
const { issueAction } = await import("../../src/app/(app)/kasir/actions");

it.each([
  ["a visit", { visit: U(4), patient: U(5) }], ["Jual Cepat", {}], ["Jual Paket", { sale: "package", patient: U(5) }],
] as [string, Record<string, string>][])("%s", async (_, over) => {
  const f = new FormData();
  for (const [k, v] of Object.entries({ ctx_t: U(1), ctx_r: "fo_cashier", ctx_b: U(3), key: U(8), "item:0": U(7), "qty:0": "1", ...over })) f.set(k, v);
  await expect(issueAction({}, f)).rejects.toThrow(`redirect /kasir/${U(9)}`);
});
