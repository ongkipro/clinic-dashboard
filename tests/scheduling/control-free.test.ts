// Permintaan Kontrol offers "Kontrol Gratis" only on the row of a patient whose bought service still gives a free control at this branch:
// the button on every row told front office that every control is free. The request, database and readers are replaced.
import { beforeEach, expect, it, vi } from "vitest";

const io = vi.hoisted(() => ({ role: "fo_cashier", asked: [] as string[], lines: {} as Record<string, object[]> }));
vi.mock("server-only", () => ({}));
vi.mock("../../src/modules/org/context/store", () => ({ requestContext: async () => ({ kind: "ok", active: { branches: [{ id: "b1" }], context: { actingRole: io.role, activeBranchId: "b1" } } }), appPool: async () => ({}) }));
vi.mock("../../src/modules/org/context/context", async (real) => ({ ...(await real<object>()), renderedContext: () => ({}) }));
vi.mock("../../src/db/rls/context", () => ({ withTenantContext: async (_p: unknown, _c: unknown, fn: (db: unknown) => unknown) => fn({}) }));
vi.mock("../../src/modules/org/branches/branches", async (real) => ({ ...(await real<object>()), listBranches: async () => [{ id: "b1", name: "Cabang Uji" }] }));
vi.mock("../../src/modules/treatment/record", async (real) => ({ ...(await real<object>()), controlRequests: async () => ({ today: "2026-12-24", requests: ["none", "free", "over", "elsewhere", "free"].map((patient_id, i) => ({ id: `r${i}`, patient_id })) }) }));
vi.mock("../../src/modules/cashier/consultation/consultation", async (real) => ({ ...(await real<object>()), controlLines: async (_db: unknown, id: string) => { io.asked.push(id); return { lines: io.lines[id] ?? [] }; } }));
const { loadKontrol } = await import("../../src/app/(app)/jadwal/kontrol/data");

beforeEach(() => {
  io.asked = [];
  io.lines = { free: [{ here: true, until: "2026-12-24" }], over: [{ here: true, until: "2026-12-23" }], elsewhere: [{ here: false, until: "2027-01-10" }] };
});
it("only a patient with a free control left here", async () => {
  io.role = "fo_cashier";
  expect(await loadKontrol({})).toMatchObject({ kind: "ok", free: ["free"] });
  expect(io.asked).toEqual(["none", "free", "over", "elsewhere"]); // once per patient
});
it("Central CS, who does not plan free controls, asks nothing", async () => {
  io.role = "central_cs";
  expect(await loadKontrol({})).toMatchObject({ kind: "ok", free: [] });
  expect(io.asked).toEqual([]);
});
