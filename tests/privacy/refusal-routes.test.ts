// Two file routes by behaviour, without a database (outside review 25 Dec, packet 058): the clinic that may not store real data yet reads why, and a summary for
// another branch than the reader's is refused before it counts as an export. The modules below the routes are replaced.
import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import { GoLiveBlockedError } from "../../src/modules/vendor/profile/profile";

const m = vi.hoisted(() => ({ copy: vi.fn(), record: vi.fn(), allowance: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("../../src/modules/org/context/store", () => ({
  requestContext: vi.fn(async () => ({ kind: "ok", active: { clinic: { name: "Klinik Uji" }, staffName: "Staf Uji", context: { tenantId: "t", actingRole: "facility_head", activeBranchId: "b1" } } })), appPool: vi.fn(async () => ({})),
}));
vi.mock("../../src/modules/org/context/context", async (o) => ({ ...(await o<object>()), staleContext: () => false }));
vi.mock("../../src/modules/org/branches/branches", async (o) => ({ ...(await o<object>()), listBranches: vi.fn(async () => [{ id: "b1", name: "Cabang Uji", address: null, timezone: "Asia/Jakarta" }]) }));
vi.mock("../../src/db/rls/context", async (o) => ({ ...(await o<object>()), withTenantContext: vi.fn(async (_p: unknown, _c: unknown, fn: (db: unknown) => unknown) => fn({})) }));
vi.mock("../../src/modules/clinical/records/records", async (o) => ({ ...(await o<object>()), requestRecordCopy: m.copy }));
vi.mock("../../src/modules/audit/audit", async (o) => ({ ...(await o<object>()), record: m.record }));
vi.mock("../../src/modules/export/allowance", () => ({ exportAllowance: m.allowance }));
vi.mock("../../src/modules/safety/recap", async (o) => ({ ...(await o<object>()), activityRecap: vi.fn(async () => ({})), wasteRecap: vi.fn(async () => ({ rows: [] })) }));
const { POST } = await import("../../src/app/(app)/pasien/[id]/salinan/route");
const { GET } = await import("../../src/app/(app)/kepatuhan/rekap/unduh/route");

it("Salinan Rekam Medis says that the clinic may not store real data yet, and that another site asked", async () => {
  m.copy.mockRejectedValue(Object.create(GoLiveBlockedError.prototype) as Error);
  const f = new FormData(); f.set("key", randomUUID()); f.set("reason", "berobat di tempat lain");
  const ask = (origin: string) => POST(new Request("http://klinik.test/x", { method: "POST", headers: { origin, host: "klinik.test" }, body: f }), { params: Promise.resolve({ id: randomUUID() }) } as never).then((r) => r.json());
  expect(await ask("http://klinik.test")).toMatchObject({ keep: false, message: expect.stringContaining("persyaratan dari KlinikMu") });
  expect((await ask("http://lain.test")).message).toBe("Permintaan lintas asal ditolak.");
});
it("Rekap untuk Dinas of another branch is refused without an export in the audit log", async () => {
  const get = (cabang: string) => GET(new Request(`http://klinik.test/kepatuhan/rekap/unduh?bagian=limbah&cabang=${cabang}`));
  expect((await get("b2")).status).toBe(404);
  expect([m.allowance.mock.calls.length, m.record.mock.calls.length]).toEqual([0, 0]);
  expect((await get("b1")).status).toBe(200);
  expect(m.record).toHaveBeenCalledTimes(1);
});
