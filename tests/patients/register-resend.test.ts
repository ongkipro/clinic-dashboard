// Pasien Baru sent again after a lost answer (A10): the same form gives the patient it made and never a second record. A baby without a number is
// the case the identity check cannot catch, and "Buat Baru" is how it is registered beside the mother's phone number.
import { randomBytes, randomUUID } from "node:crypto";
import type pg from "pg";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { APP_GROUP_ROLE } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { setKekRingForTests } from "../../src/lib/keys/runtime";
import { createHarness, type Harness, testPool } from "../rls/harness";

const io = vi.hoisted(() => ({ ctx: null as unknown, pool: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ unstable_rethrow: () => {}, redirect: (to: string) => { throw new Error(`to ${to}`); } }));
vi.mock("../../src/modules/org/context/store", () => ({ requestContext: async () => ({ kind: "ok", active: { context: io.ctx } }), appPool: async () => io.pool }));
const { registerAction } = await import("../../src/app/(app)/pasien/baru/actions");
const { renderedContext } = await import("../../src/modules/org/context/context");
const { assignBranch, assignRole, createMembership, resolveContext } = await import("../../src/modules/org/identity");

process.env.DEPLOY_ENV = "local"; // synthetic data on a local database (MIG-2)
let h: Harness, app: pg.Pool, owner: pg.Pool, tenantId: string;

beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 4 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  setKekRingForTests({ current: 1, keys: new Map([[1, randomBytes(32)]]) });
  const id = async (sql: string, v: unknown[]) => (await h.admin.query(sql, v)).rows[0].id as string;
  tenantId = await id(`insert into tenants_registry (lifecycle_state) values ('live') returning id`, []);
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Kirim Ulang Sintetis', 'emkm')`, [tenantId]);
  const branch = await id(`insert into branches (tenant_id, code, name, timezone) values ($1, 'K1', 'K1', 'Asia/Jakarta') returning id`, [tenantId]);
  const acc = await id(`insert into auth_user (name, email) values ('X', 'kirim-ulang@klinik-sintetis.test') returning id`, []);
  const { staffId } = await createMembership(owner, { tenantId, accountId: acc, displayName: "Staf Uji" });
  await assignBranch(h.admin, { tenantId, staffRoleId: await assignRole(h.admin, { tenantId, staffId, role: "fo_cashier" }), branchId: branch });
  io.pool = app;
  io.ctx = await resolveContext(app, acc, { tenantId, actingRole: "fo_cashier", activeBranchId: branch });
});
afterAll(async () => {
  setKekRingForTests(undefined);
  await owner?.end();
  await app?.end();
  await h?.close();
});

const SOCIAL = { religion: "islam", occupation: "Belum bekerja", education: "tidak_sekolah", marital_status: "belum_kawin" };
const BABY = { ...SOCIAL, full_name: "Bayi Uji", birth_date: new Date(Date.now() - 86_400_000 * 3).toISOString().slice(0, 10), sex: "male", phone: "081299990077",
  identity_type: "newborn_via_guardian", no_identity_reason: "baru lahir", g_name: "Ibu Uji", g_relation: "ibu" };
const MOTHER = { ...SOCIAL, full_name: "Ibu Uji", birth_date: "1995-03-04", sex: "female", phone: "081299990077", identity_type: "nik", identity_number: "3171010101010077", source: "instagram" };
const press = (key: string, o: Record<string, string>) => {
  const c = renderedContext(io.ctx as never), f = new FormData();
  for (const [k, v] of Object.entries({ ctx_t: c.t, ctx_r: c.r, ctx_b: c.b, key, ...o })) f.append(k, v);
  return registerAction({}, f);
};
const patients = async () => Number((await h.admin.query(`select count(*) c from patients where tenant_id = $1`, [tenantId])).rows[0].c);

it("the same sending gives the same patient; another content or another form does not", async () => {
  const first = randomUUID();
  const mother = await press(first, MOTHER);
  expect(mother.done).toMatchObject({ name: "Ibu Uji", mrn: expect.stringMatching(/^RM-/) });
  expect((await press(first, MOTHER)).done).toEqual(mother.done);
  expect(await patients()).toBe(1);
  // corrected after a lost answer: nothing is written, and the person is sent to the patient who stands
  const changed = await press(first, { ...MOTHER, full_name: "Ibu Uji Baru" });
  expect(changed).toMatchObject({ sent: true, error: expect.stringContaining("sudah tersimpan tadi") });
  expect((await press(randomUUID(), MOTHER)).pause?.code).toBe("duplicate_identity");
  expect(await patients()).toBe(1);

  // the baby: the pause keeps nothing under the key, so Buat Baru goes on with it
  const second = randomUUID();
  expect((await press(second, BABY)).pause).toMatchObject({ code: "duplicate_decision_required", sealed: null });
  const baby = await press(second, { ...BABY, decision: "new" });
  expect(baby.done?.name).toBe("Bayi Uji");
  expect((await press(second, { ...BABY, decision: "new" })).done).toEqual(baby.done);
  expect((await press(second, BABY)).done).toEqual(baby.done); // the form after an unknown outcome has no decision in it
  expect(await patients()).toBe(2);

  // What is kept holds only ids, MRN and an opaque SHA-256 fingerprint — never NIK, phone or name.
  // Exact fields and long needles: four digits ("0812") also turn up inside a UUID or the 64-hex fingerprint.
  const rows = (await h.admin.query<{ key: string; fingerprint: string; status: string; error_code: string | null; result: unknown }>(
    `select * from idempotency_records where command = 'patient_register' and tenant_id = $1 order by created_at, id`,
    [tenantId],
  )).rows;
  expect(rows.map((r) => ({ key: r.key, status: r.status, error_code: r.error_code, result: r.result }))).toEqual([
    { key: first, status: "succeeded", error_code: null, result: { patientId: mother.done!.patientId, mrn: mother.done!.mrn } },
    { key: second, status: "succeeded", error_code: null, result: { patientId: baby.done!.patientId, mrn: baby.done!.mrn } },
  ]);
  for (const row of rows) expect(row.fingerprint).toMatch(/^[0-9a-f]{64}$/);
  expect(JSON.stringify(rows)).not.toMatch(/3171010101010077|Uji|8129999/); // every column, also one added later
});
