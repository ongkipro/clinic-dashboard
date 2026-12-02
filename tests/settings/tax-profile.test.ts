// DEC-138 (3) / SET-39: the Pengaturan › Pajak form runs setTaxProfile in the owner's context. Cross-tenant negative
// (review m6): another tenant's owner changes only its own tenant; Admin Pusat is refused; NPWP only is always allowed.
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { CommandError } from "../../src/lib/command";
import { assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { getTaxProfile, setTaxProfile } from "../../src/modules/tax/tax";
import { createHarness, type Harness, testPool } from "../rls/harness";

process.env.DEPLOY_ENV = "local";

let h: Harness;
let app: pg.Pool;
let owner: pg.Pool;
let n = 0;
type P = { acc: string; tenantId: string; role: Role };

async function tenant(): Promise<string> {
  const id = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Pajak Sintetis', 'emkm')`, [id]);
  await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, 'PJ1', 'PJ1', 'Asia/Jakarta')`, [id]);
  return id;
}
async function person(tenantId: string, role: Role): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email) values ('X', $1) returning id`, [`pjk${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId, accountId: acc, displayName: `Staf Pajak ${n}` });
  await assignRole(h.admin, { tenantId, staffId, role });
  return { acc, tenantId, role };
}
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) =>
  withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role }), fn);
const code = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? e.code : `raw:${e.code ?? e.message}`));
const npwpOf = async (t: string) => (await h.admin.query(`select npwp from tenants where id = $1`, [t])).rows[0].npwp as string | null;

let A: string; let B: string;
beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 4 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  A = await tenant();
  B = await tenant();
}, 120_000);
afterAll(async () => {
  await app?.end();
  await owner?.end();
  await h?.close();
});

describe("SET-39 Profil Pajak (DEC-138 (3))", () => {
  it("the owner sets NPWP for its own tenant only; another tenant's owner never touches it; Admin Pusat is refused", async () => {
    const ownA = await person(A, "owner");
    const ownB = await person(B, "owner");
    const apA = await person(A, "admin_pusat");
    await as(ownA, (db) => setTaxProfile(db, crypto.randomUUID(), { isPkp: false, npwp: "0123456789012345", reason: "NPWP klinik" }));
    expect(await npwpOf(A)).toBe("0123456789012345");
    await as(ownB, (db) => setTaxProfile(db, crypto.randomUUID(), { isPkp: false, npwp: "9999999999999999", reason: "NPWP klinik B" }));
    expect(await npwpOf(A)).toBe("0123456789012345");
    expect(await npwpOf(B)).toBe("9999999999999999");
    expect((await as(ownB, (db) => getTaxProfile(db))).npwp).toBe("9999999999999999");
    expect(await code(as(apA, (db) => setTaxProfile(db, crypto.randomUUID(), { isPkp: false, npwp: "1111111111111111", reason: "Coba" })))).toBe("ERR_FORBIDDEN");
    expect(await npwpOf(A)).toBe("0123456789012345");
  });
});
