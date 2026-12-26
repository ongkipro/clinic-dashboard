// What a refused Biaya form gives back: the browser drops a chosen receipt after every answer, so the refusal says to choose it again; a
// refused category keeps the typed name and the tick as they were. The request layer is replaced here; nothing reaches a database.
import { beforeEach, expect, it, vi } from "vitest";

const io = vi.hoisted(() => ({ fail: null as unknown, stale: false }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({ unstable_rethrow: () => {}, redirect: (to: string) => { throw new Error(`redirect ${to}`); } }));
vi.mock("../../src/modules/org/context/store", () => ({
  requestContext: async () => ({ kind: "ok", active: { context: { actingRole: "finance" } } }), appPool: async () => ({}),
}));
vi.mock("../../src/modules/org/context/context", async (orig) => ({ ...(await orig<object>()), staleContext: () => io.stale }));
vi.mock("../../src/db/rls/context", async (orig) => ({ ...(await orig<object>()), withTenantContext: async () => { throw io.fail; } }));

const { CommandError } = await import("../../src/lib/command");
const { recordAction, reverseAction, saveCategoryAction } = await import("../../src/app/(app)/keuangan/biaya/actions");
const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const form = (o: Record<string, string | File>, ...more: [string, string][]) => {
  const f = new FormData();
  for (const [k, v] of [...Object.entries({ key: U(1), ...o }), ...more]) f.append(k, v);
  return f;
};
const receipt = () => new File(["%PDF-1.4"], "nota.pdf", { type: "application/pdf" });
const expense = (o: Record<string, string | File> = {}) =>
  form({ branch: U(2), category: U(3), date: "2026-01-05", amount: "250000", funding: "bank", description: "Tagihan internet", ...o });
const AGAIN = "Pilih lagi berkas buktinya.";
beforeEach(() => { io.fail = new CommandError("ERR_NOT_FOUND"); });

it("a refusal says to choose the receipt again only when one was chosen; the field's own message stays short", async () => {
  const early = await recordAction({}, expense({ description: "ab", receipt: receipt() }));
  expect(early.error).toBe(`Tulis keterangan (3 sampai 200 huruf). ${AGAIN}`);
  expect(early.fields).toEqual({ description: "Tulis keterangan (3 sampai 200 huruf)." });
  expect((await recordAction({}, expense({ description: "ab" }))).error).not.toContain(AGAIN);
  expect((await recordAction({}, expense({ receipt: receipt() }))).error).toContain(AGAIN);
  expect((await recordAction({}, expense())).error).not.toContain(AGAIN);
});

it("a context switched in another tab keeps the key and what was typed (HYG-AUDIT-96)", async () => {
  io.stale = true;
  const r = await recordAction({ n: 4 }, expense());
  io.stale = false;
  expect(r).toMatchObject({ n: 4, values: { amount: "250000", description: "Tagihan internet" } });
});

it("an unknown outcome keeps the key and says to reload, not to choose the file again", async () => {
  io.fail = new Error("socket hang up");
  const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
  const r = await recordAction({ n: 4 }, expense({ receipt: receipt() }));
  quiet.mockRestore();
  expect(r.n).toBe(4);
  expect(r.error).toMatch(/Muat ulang/);
  expect(r.error).not.toContain(AGAIN);
});

it("a refused category or reversal gives back what was typed, the tick included", async () => {
  const ticked = form({ category: U(3), name: "Listrik", meaning: "rent" }, ["active", "1"], ["active", "0"]);
  const unticked = form({ category: U(3), name: "Listrik" }, ["active", "0"]);
  expect((await saveCategoryAction({}, ticked)).values).toEqual({ name: "Listrik", meaning: "rent", active: "1" });
  expect((await saveCategoryAction({}, unticked)).values).toEqual({ name: "Listrik", meaning: "", active: "0" });
  expect((await saveCategoryAction({}, form({ category: U(3), name: "L" }, ["active", "1"], ["active", "0"]))).values).toEqual({ name: "L", meaning: "", active: "1" });
  expect((await reverseAction({}, form({ expense: U(5), reason: "ab" }))).values?.reason).toBe("ab");
});
