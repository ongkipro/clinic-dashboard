// C-28 / C-29 (HYG-AUDIT-2, DEC-133, DEC-138 (4)): the Owner UI's executor path for opening-data import.
// - importHmacKey reads IMPORT_HMAC_SECRET only: no fallback to BETTER_AUTH_SECRET, short or missing fails closed.
// - assertExecutorRole refuses a clinic_app login and accepts a clinic_executor login.
// - stageForApproval → approveImportBatch (Owner, clinic_app) → applyApproved runs each step in its own executor
//   transaction; a second apply is refused (state-guarded), a non-owner actor is refused, another tenant's batch
//   cannot be applied through this tenant's owner.
import { readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import {
  applyApproved,
  approveImportBatch,
  assertExecutorRole,
  ImportKeyUnavailableError,
  importHmacKey,
  listImportBatches,
  stageForApproval,
} from "../../src/modules/import";
import { assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { createHarness, testPool } from "../rls/harness";

describe("import HMAC key (C-29)", () => {
  const tenant = "00000000-0000-7000-8000-0000000000aa";
  it("uses IMPORT_HMAC_SECRET only and fails closed without it", () => {
    expect(() => importHmacKey(tenant, { BETTER_AUTH_SECRET: "x".repeat(64) })).toThrow(ImportKeyUnavailableError);
    expect(() => importHmacKey(tenant, { IMPORT_HMAC_SECRET: "short", BETTER_AUTH_SECRET: "x".repeat(64) })).toThrow(ImportKeyUnavailableError);
    const a = importHmacKey(tenant, { IMPORT_HMAC_SECRET: "s".repeat(32) });
    expect(a).toHaveLength(32);
    expect(importHmacKey(tenant, { IMPORT_HMAC_SECRET: "s".repeat(32), BETTER_AUTH_SECRET: "other-secret-value" }).equals(a)).toBe(true);
    expect(importHmacKey("00000000-0000-7000-8000-0000000000bb", { IMPORT_HMAC_SECRET: "s".repeat(32) }).equals(a)).toBe(false);
  });
  it("the Impor actions never read the auth secret", () => {
    const src = readFileSync("src/app/(app)/pasien/impor/actions.ts", "utf8") + readFileSync("src/app/(app)/pasien/impor/executor.ts", "utf8");
    expect(src).not.toContain("BETTER_AUTH_SECRET");
  });
});

describe("import executor path (C-28)", () => {
  let h: Awaited<ReturnType<typeof createHarness>>;
  let app: pg.Pool;
  let exec: pg.Pool;
  let owner: pg.Pool;
  const dek = randomBytes(32);
  const hmac = randomBytes(32);
  const env = { ...process.env, DEPLOY_ENV: "local" };
  type T = { tenantId: string; branch: string; ownerAcc: string; ownerStaff: string; financeStaff: string };
  let A: T;
  let B: T;

  async function tenant(tag: string): Promise<T> {
    const tenantId = (await h.admin.query<{ id: string }>(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id;
    await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, $2, 'emkm')`, [tenantId, `PT Impor ${tag}`]);
    const branch = (await h.admin.query<{ id: string }>(`insert into branches (tenant_id, code, name, timezone) values ($1, 'jkt', 'Jakarta', 'Asia/Jakarta') returning id`, [tenantId])).rows[0].id;
    const acc = async (email: string) =>
      (await h.admin.query<{ id: string }>(`insert into auth_user (email, name, email_verified, two_factor_enabled) values ($1, $1, true, true) returning id`, [email])).rows[0].id;
    const ownerAcc = await acc(`owner.${tag}@exec.test`);
    const ownerStaff = (await createMembership(owner, { tenantId, accountId: ownerAcc, displayName: `Owner ${tag}` })).staffId;
    await assignRole(h.admin, { tenantId, staffId: ownerStaff, role: "owner" });
    const financeStaff = (await createMembership(owner, { tenantId, accountId: await acc(`fin.${tag}@exec.test`), displayName: `Fin ${tag}` })).staffId;
    await assignRole(h.admin, { tenantId, staffId: financeStaff, role: "finance" });
    return { tenantId, branch, ownerAcc, ownerStaff, financeStaff };
  }

  const input = (suf: string) => ({
    sourceSystem: "legacy_clinic_system",
    cutoverDate: "2026-11-25",
    patients: [{ externalId: `PAT-${suf}`, fullName: "Pasien Sintetis Jalur", phone: "+6281234567800", nik: "3171010101900009", birthDate: "1990-01-01", sex: "female", branchCode: "jkt" }],
    packages: [],
    balances: [],
    receivables: [],
    bookingDps: [],
  });

  beforeAll(async () => {
    h = await createHarness();
    app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 3 });
    exec = testPool({ connectionString: h.urlAs(await h.createLoginRole("", ["clinic_executor"])), max: 2 });
    owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
    A = await tenant("a");
    B = await tenant("b");
  });

  afterAll(async () => {
    await app?.end();
    await exec?.end();
    await owner?.end();
    await h?.close();
  });

  it("refuses a clinic_app pool as the executor and accepts a clinic_executor pool", async () => {
    await expect(assertExecutorRole(app)).rejects.toThrow(/ERR_FORBIDDEN/);
    await expect(assertExecutorRole(exec)).resolves.toBeUndefined();
  });

  it("stage → approve → apply once; a non-owner actor and a cross-tenant apply are refused", async () => {
    const stage = (t: T, actor: string) =>
      stageForApproval(exec, { tenantId: t.tenantId, actorStaffId: actor, tenantHmacKey: hmac, dek, dekVersion: 1, branchIdByCode: new Map([["jkt", t.branch]]), input: input("X1"), env });

    await expect(stage(A, A.financeStaff)).rejects.toThrow(/ERR_FORBIDDEN/);
    // An owner of another tenant cannot stage into tenant A.
    await expect(stage(A, B.ownerStaff)).rejects.toThrow(/ERR_FORBIDDEN/);

    const staged = await stage(A, A.ownerStaff);
    expect(staged.state).toBe("validated");
    expect(staged.rowCount).toBe(1);

    const ctxA = await resolveContext(app, A.ownerAcc, { tenantId: A.tenantId, actingRole: "owner" });
    // Apply before approval is refused.
    const applyReq = (t: T, actor: string) =>
      applyApproved(exec, { tenantId: t.tenantId, actorStaffId: actor, batchId: staged.batchId, validationRevision: staged.validationRevision, manifestSha256: staged.validatedManifestSha256, dek, env });
    await expect(applyReq(A, A.ownerStaff)).rejects.toThrow(/^ERR_/);

    await withTenantContext(app, ctxA, (db) => approveImportBatch(db, staged.batchId, staged.validationRevision, staged.validatedManifestSha256, env));
    // Tenant B's owner cannot apply tenant A's batch (its own tenant has no such batch).
    await expect(applyReq(B, B.ownerStaff)).rejects.toThrow(/^ERR_/);

    const applied = await applyReq(A, A.ownerStaff);
    expect(applied.state).toBe("applied");
    expect(applied.appliedCount).toBe(1);
    // State-guarded: the second click never applies twice.
    await expect(applyReq(A, A.ownerStaff)).rejects.toThrow(/^ERR_/);

    const list = await withTenantContext(app, ctxA, (db) => listImportBatches(db));
    expect(list.find((b) => b.batchId === staged.batchId)?.state).toBe("applied");
    const patients = await h.admin.query(`select count(*)::int n from patients where tenant_id = $1`, [A.tenantId]);
    expect(patients.rows[0].n).toBe(1);
  });
});
