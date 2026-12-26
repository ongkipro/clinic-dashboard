// AU-money-18 and 26: the sums per category of Biaya, and the question before the same expense is recorded a second time.
import { beforeEach, expect, it, vi } from "vitest";

const io = vi.hoisted(() => ({ rows: [] as unknown[], fail: false, asked: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({ unstable_rethrow: () => {}, redirect: () => {} }));
vi.mock("../../src/modules/org/context/store", () => ({ requestContext: async () => ({ kind: "ok", active: { context: { actingRole: "finance" } } }), appPool: async () => ({}) }));
vi.mock("../../src/db/rls/context", async (orig) => ({ ...(await orig<object>()), withTenantContext: async (_p: unknown, _c: unknown, fn: (db: unknown) => unknown) => fn({}) }));
vi.mock("../../src/modules/expenses/expenses", async (orig) => ({ ...(await orig<object>()), listExpenses: async (_db: unknown, q: unknown) => { io.asked = q; if (io.fail) throw new Error("down"); return { rows: io.rows }; } }));

const { categorySums } = await import("../../src/app/(app)/keuangan/biaya/data");
const { sameExpense } = await import("../../src/app/(app)/keuangan/biaya/actions");
const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const row = (amount: number, category = "Listrik", state = "recorded") => ({ id: U(9), amount, state, category: { id: category, name: category }, description: "Token bulan ini", recorded_by: "Fajar", branch: { id: U(2), name: "Kemang" } });
const ask = { branch: U(2), category: U(3), date: "2026-12-05", amount: "250.000" };
beforeEach(() => { io.rows = []; io.fail = false; });

it("the sums per category add up to the total of what is not cancelled, the largest first", () => {
  const rows = [row(100_000), row(250_000, "Sewa"), row(50_000), row(900_000, "Sewa", "reversed")];
  const sums = categorySums(rows as never);
  expect(sums.map((s) => [s.name, s.amount])).toEqual([["Sewa", 250_000], ["Listrik", 150_000]]);
  expect(sums.reduce((t, s) => t + s.amount, 0)).toBe(400_000);
  expect(categorySums([])).toEqual([]);
});

it("asks when date, category and amount are equal to a recorded one, and names it", async () => {
  io.rows = [row(250_000)];
  const q = await sameExpense(ask);
  expect(q).toContain("Token bulan ini");
  expect(q).toContain("oleh Fajar");
  expect(q).toMatch(/Catat satu lagi\?$/);
  expect(io.asked).toMatchObject({ branchId: U(2), from: "2026-12-05", to: "2026-12-05", categoryId: U(3) });
});

it("asks nothing for another amount, a cancelled one, unfinished fields or a failed read: it never stops anybody", async () => {
  io.rows = [row(249_999), row(250_000, "Listrik", "reversed")];
  expect(await sameExpense(ask)).toBeNull();
  io.rows = [row(250_000)];
  for (const bad of [{ category: "" }, { date: "kemarin" }, { amount: "" }, { branch: "x" }]) expect(await sameExpense({ ...ask, ...bad })).toBeNull();
  io.fail = true;
  expect(await sameExpense(ask)).toBeNull();
});
