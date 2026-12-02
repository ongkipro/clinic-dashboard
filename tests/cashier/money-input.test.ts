// DEC-145 review K1: kasir money inputs accept whole rupiah only ("12.500", "Rp 1.250.000").
// "12.50" used to be read as 1250 by stripping every dot; it must be refused before the database.
import { describe, expect, it, vi } from "vitest";

const io = { poolCalls: 0 };
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`redirect ${to}`); } }));
vi.mock("next/headers", () => ({ cookies: async () => ({ set: () => {}, get: () => undefined }), headers: async () => new Headers() }));
vi.mock("../../src/modules/org/context/store", () => ({
  CONTEXT_COOKIE: "clinic_context",
  requestContext: async () => null,
  appPool: async () => {
    io.poolCalls++;
    throw new Error("reached the database");
  },
}));

const paket = await import("../../src/app/(app)/kasir/paket-saldo/actions");
const tutup = await import("../../src/app/(app)/kasir/tutup/actions");

const form = (o: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) f.set(k, v);
  return f;
};
const PATIENT = "00000000-0000-4000-8000-000000000001";

describe("kasir money inputs refuse a decimal before the database (K1)", () => {
  it.each(["12.50", "1,5", "12.5000", "Rp 12.50"])("Isi Saldo amount %s is refused", async (amount) => {
    const before = io.poolCalls;
    const r = await paket.topUpAction({} as never, form({ patient: PATIENT, method: "transfer", amount, key: "k" }));
    expect((r as { error?: string }).error).toBe("Isi jumlah dalam rupiah.");
    expect(io.poolCalls).toBe(before);
  });

  it("Isi Saldo cash tendered 12.50 is refused, not read as Rp1.250", async () => {
    const before = io.poolCalls;
    const r = await paket.topUpAction({} as never, form({ patient: PATIENT, method: "cash", amount: "1.000", tendered: "12.50", key: "k" }));
    expect((r as { error?: string }).error).toBe("Uang diterima kurang dari jumlah.");
    expect(io.poolCalls).toBe(before);
  });

  it.each(["12.50", "1,5"])("Buka Kasir opening float %s is refused", async (opening_float) => {
    const before = io.poolCalls;
    const r = await tutup.openAction({} as never, form({ opening_float, key: "k" }));
    expect((r as { error?: string }).error).toBe("Isi modal awal (Rp0 atau lebih).");
    expect(io.poolCalls).toBe(before);
  });

  it.each(["1.250.000", "Rp 1.250.000", "12500"])("whole rupiah %s passes the amount check", async (amount) => {
    const r = await paket.topUpAction({} as never, form({ patient: PATIENT, method: "transfer", amount, key: "k" })).catch(() => null);
    expect((r as { error?: string } | null)?.error).not.toBe("Isi jumlah dalam rupiah.");
  });
});
