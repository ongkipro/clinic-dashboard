// Gabungkan: two data with another birth date and another number are asked about once more before they become one (AU-front-14). The action itself; the request
// and the database are replaced, the rule (mergeStop) is tested in tests/ui/merge-undo.test.ts.
import { beforeEach, expect, it, vi } from "vitest";

const io = vi.hoisted(() => ({ people: {} as Record<string, object>, merge: vi.fn(), to: "" }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", async (orig) => ({ ...(await orig<object>()), redirect: (to: string) => { io.to = to; throw new Error("NEXT_REDIRECT"); } }));
vi.mock("../../src/modules/org/context/store", () => ({ requestContext: async () => ({ kind: "ok", active: { context: { tenantId: U(1), actingRole: "records_officer", activeBranchId: U(2), staffId: U(3) } } }), appPool: async () => ({}) }));
vi.mock("../../src/db/rls/context", async (orig) => ({ ...(await orig<object>()), withTenantContext: async (_p: unknown, _c: unknown, fn: (db: unknown) => unknown) => fn({}) }));
vi.mock("../../src/modules/patients/patients", async (orig) => ({ ...(await orig<object>()), getPatient: async (_db: unknown, id: string) => io.people[id] ?? null }));
vi.mock("../../src/modules/patients/merge/merge", async (orig) => ({ ...(await orig<object>()), mergeCheck: async () => ({ packages: 0, balance: false, receivable: false }), mergePatients: io.merge }));
const { mergeAction } = await import("../../src/app/(app)/pasien/gabung/actions");

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const send = (o: Record<string, string> = {}) => {
  const f = new FormData();
  for (const [k, v] of Object.entries({ ctx_t: U(1), ctx_r: "records_officer", ctx_b: U(2), pair_a: U(11), pair_b: U(12), survivor: U(11), reason: "Data ganda saat daftar", key: U(9), ...o })) f.set(k, v);
  return mergeAction({}, f).catch((e: Error) => { if (e.message !== "NEXT_REDIRECT") throw e; return null; });
};
const who = (birthDate: string, phone: string) => ({ fullName: "Sari Sintetis", birthDate, phone });
beforeEach(() => { io.merge.mockReset(); io.to = ""; });

it("two people by birth date and number: nothing is merged until the officer has looked at this very pair", async () => {
  io.people = { [U(11)]: who("1990-01-02", "+6281200000001"), [U(12)]: who("1985-05-06", "+6281200000002") };
  expect(await send()).toMatchObject({ error: expect.stringContaining("Tanggal lahir dan nomor HP keduanya berbeda."), look: { of: U(12), packages: false }, survivor: U(11), reason: "Data ganda saat daftar", n: 0 });
  await send({ seen: U(11) }); // the tick of another choice does not count
  expect(io.merge).not.toHaveBeenCalled();
  expect(await send({ seen: U(12) })).toBeNull();
  expect(io.merge).toHaveBeenCalledTimes(1);
  expect(io.to).toContain("ok=merged");
});
it("the same birth date, or the same number, is merged at once", async () => {
  io.people = { [U(11)]: who("1990-01-02", "+6281200000001"), [U(12)]: who("1990-01-02", "+6281200000002") };
  expect(await send()).toBeNull();
  expect(io.merge).toHaveBeenCalledTimes(1);
});
