// HYG-AUDIT-22 (/privasi "Terbitkan Versi Baru"): the form's key now reaches consent_text_publish through runCommand
// (src/app/(app)/privasi/publish.ts). A retry with the same key replays the first version instead of publishing a second
// one; the same key with another text is a conflict; a refusal (forbidden) leaves no record; another tenant's key is its own.
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { CommandError } from "../../src/lib/command";
import { assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { createHarness, type Harness, testPool } from "../rls/harness";

vi.mock("server-only", () => ({}));
const { publishConsentTextKeyed } = await import("../../src/app/(app)/privasi/publish");

process.env.DEPLOY_ENV = "local"; // synthetic data (MIG-2)

let h: Harness;
let app: pg.Pool;
let owner: pg.Pool;
let n = 0;
type P = { acc: string; tenantId: string; role: Role };

async function tenant(): Promise<string> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Persetujuan Sintetis', 'emkm')`, [tenantId]);
  return tenantId;
}
async function person(tenantId: string, role: Role): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email) values ('X', $1) returning id`, [`cpk${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId, accountId: acc, displayName: `Staf Persetujuan ${n}` });
  await assignRole(h.admin, { tenantId, staffId, role });
  return { acc, tenantId, role };
}
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) =>
  withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role }), fn);
const code = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? e.code : `raw:${e.code ?? e.message}`));
const versions = async (tenantId: string) =>
  Number((await h.admin.query(`select count(*) from consent_texts where tenant_id = $1 and purpose = 'marketing_wa'`, [tenantId])).rows[0].count);
const records = async (tenantId: string, key: string) =>
  (await h.admin.query(`select status from idempotency_records where tenant_id = $1 and command = 'consent_text_publish' and key = $2`, [tenantId, key])).rows;

let OWN: P; let AP: P; let BOWN: P;

beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 4 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  const A = await tenant();
  const B = await tenant();
  OWN = await person(A, "owner");
  AP = await person(A, "admin_pusat"); // no data-protection duty: refused
  BOWN = await person(B, "owner");
});

afterAll(async () => {
  await app?.end();
  await owner?.end();
  await h?.close();
});

describe("Terbitkan Versi Baru is keyed (HYG-AUDIT-22)", () => {
  it("replays the same key instead of publishing a second version; another text under that key conflicts", async () => {
    const key = crypto.randomUUID();
    const body = "Saya setuju menerima pesan WhatsApp promosi dari klinik.";
    const first = await as(OWN, (db) => publishConsentTextKeyed(db, key, { purpose: "marketing_wa", body }));
    expect(first).toMatchObject({ version: 1, replayed: false });
    const again = await as(OWN, (db) => publishConsentTextKeyed(db, key, { purpose: "marketing_wa", body }));
    expect(again).toEqual({ ...first, replayed: true });
    expect(await versions(OWN.tenantId)).toBe(1);

    expect(await code(as(OWN, (db) => publishConsentTextKeyed(db, key, { purpose: "marketing_wa", body: `${body} Diperbarui.` })))).toBe("ERR_IDEMPOTENCY_CONFLICT");
    expect(await versions(OWN.tenantId)).toBe(1);

    // A fresh key (the form after a known answer) publishes the next version.
    const next = await as(OWN, (db) => publishConsentTextKeyed(db, crypto.randomUUID(), { purpose: "marketing_wa", body: `${body} Diperbarui.` }));
    expect(next).toMatchObject({ version: 2, replayed: false });
  });

  it("a refusal leaves no record, so it is never replayed", async () => {
    const key = crypto.randomUUID();
    expect(await code(as(AP, (db) => publishConsentTextKeyed(db, key, { purpose: "marketing_wa", body: "Teks persetujuan yang ditolak." })))).toBe("ERR_FORBIDDEN");
    expect(await records(AP.tenantId, key)).toEqual([]);
  });

  it("cross-tenant: tenant B's owner with tenant A's key publishes B's own version and never sees A's", async () => {
    const key = crypto.randomUUID();
    const a = await as(OWN, (db) => publishConsentTextKeyed(db, key, { purpose: "publication", body: "Publikasi foto klinis tanpa wajah." }));
    const b = await as(BOWN, (db) => publishConsentTextKeyed(db, key, { purpose: "publication", body: "Publikasi foto klinis tanpa wajah." }));
    expect(b.replayed).toBe(false);
    expect(b.id).not.toBe(a.id);
    expect(b.version).toBe(1);
  });
});
