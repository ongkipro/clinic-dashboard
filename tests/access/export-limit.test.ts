// ACCESS-29 (RATE-5) at the address itself: the sixth download in five minutes is refused. The three routes here wrote their audit row under a kind
// that export_allowance does not count, so names of patients could be taken without an end. A real database; only the content of the files is replaced.
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { createHarness, type Harness, testPool } from "../rls/harness";

const now = vi.hoisted(() => ({ rc: null as unknown, pool: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("../../src/modules/org/context/store", async (real) => ({ ...(await real<object>()), requestContext: async () => now.rc, appPool: async () => now.pool }));
vi.mock("../../src/modules/pharmacy/pharmacy", async (real) => ({ ...(await real<object>()), recallTrace: async () => ({ item: { name: "Serum", unit: "ml" }, batch_no: "B1", dispensed: [], room: [] }) }));

const debts = await import("../../src/app/(app)/keuangan/pajak/piutang/route");
const recap = await import("../../src/app/(app)/kepatuhan/rekap/unduh/route");
const recall = await import("../../src/app/(app)/stok/penarikan/[id]/ekspor/route");
process.env.DEPLOY_ENV = "local";

let h: Harness, app: pg.Pool, owner: pg.Pool, tenantId: string, branchId: string;
beforeAll(async () => {
  h = await createHarness();
  now.pool = app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 4 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Unduh Sintetis', 'emkm')`, [tenantId]);
  branchId = (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, 'UN1', 'Cabang Unduh', 'Asia/Jakarta') returning id`, [tenantId])).rows[0].id;
});
afterAll(async () => {
  await app?.end();
  await owner?.end();
  await h?.close();
});
async function signIn(role: Role) {
  const acc = (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('X', $1, true) returning id`, [`unduh.${crypto.randomUUID()}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId, accountId: acc, displayName: "Staf Unduh" });
  const staffRoleId = await assignRole(h.admin, { tenantId, staffId, role });
  const branch = role === "finance" ? undefined : branchId;
  if (branch) await assignBranch(h.admin, { tenantId, staffRoleId, branchId: branch });
  now.rc = { kind: "ok", active: { clinic: { tenantId, name: "Klinik Unduh" }, staffName: "Staf Unduh", context: await resolveContext(app, acc, { tenantId, actingRole: role, activeBranchId: branch }) } };
}
const at = (q: string) => new Request(`http://app.klinik.test/x?${q}`);
const batch = crypto.randomUUID();

describe("the sixth download in five minutes", () => {
  it.each([
    ["Piutang tak tertagih", "finance", () => debts.GET(at("tahun=2026"))],
    ["Rekap untuk Dinas", "facility_head", () => recap.GET(at("bagian=limbah"))],
    ["Penerima batch", "facility_head", () => recall.GET(at(""), { params: Promise.resolve({ id: batch }) })],
  ] as const)("%s is refused", async (_name, role, get) => {
    await signIn(role);
    const got: number[] = [];
    for (let i = 0; i < 6; i++) got.push((await get()).status);
    expect(got).toEqual([200, 200, 200, 200, 200, 429]);
  });
});
