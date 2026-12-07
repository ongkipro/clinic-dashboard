// C-28 / C-29 (HYG-AUDIT-2, DEC-133, DEC-138 (4)): the Owner UI's executor path for opening-data import.
// - importHmacKey reads IMPORT_HMAC_SECRET only: no fallback to BETTER_AUTH_SECRET, short or missing fails closed.
// - assertExecutorRole refuses a clinic_app login and accepts a clinic_executor login.
// - stageForApproval → approveImportBatch (Owner, clinic_app) → applyApproved runs each step in its own executor
//   transaction; a second apply is refused (state-guarded), a non-owner actor is refused, another tenant's batch
//   cannot be applied through this tenant's owner.
// - HYG-AUDIT-5: a staging key is idempotent per tenant (same key → one batch, other key → new batch, another tenant's
//   identical key → its own batch); the same key with another file is refused; the action keeps the key after an
//   unknown outcome and rotates it after a known answer.
import { readFileSync } from "node:fs";
import { randomBytes, randomUUID } from "node:crypto";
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
    // HYG-AUDIT-77: a login that is also a member of another group is refused (membership of clinic_executor alone is not enough).
    const both = testPool({ connectionString: h.urlAs(await h.createLoginRole("", ["clinic_executor", APP_GROUP_ROLE])), max: 1 });
    try {
      await expect(assertExecutorRole(both)).rejects.toThrow(/ERR_FORBIDDEN.*member of unexpected role clinic_app/);
    } finally {
      await both.end();
    }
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

  it("HYG-AUDIT-5: the same staging key stages one batch; another key or another tenant stages a new one", async () => {
    const stage = (t: T, commandKey: string, suf = "K1") =>
      stageForApproval(exec, { tenantId: t.tenantId, actorStaffId: t.ownerStaff, tenantHmacKey: hmac, dek, dekVersion: 1, branchIdByCode: new Map([["jkt", t.branch]]), input: input(suf), commandKey, env });
    const batches = async (t: T) => (await h.admin.query<{ n: number }>(`select count(*)::int n from import_batches where tenant_id = $1`, [t.tenantId])).rows[0].n;
    const audits = async (t: T) =>
      (await h.admin.query<{ n: number }>(`select count(*)::int n from audit_events where tenant_id = $1 and reason_code = 'import_batch_staged'`, [t.tenantId])).rows[0].n;
    const key = randomUUID();
    const a0 = await batches(A);
    const au0 = await audits(A);

    // A double submit (two concurrent posts with one key) and a later retry all answer one batch.
    const [first, twin] = await Promise.all([stage(A, key), stage(A, key)]);
    const retry = await stage(A, key);
    expect(new Set([first.batchId, twin.batchId, retry.batchId]).size).toBe(1);
    expect([first.replayed, twin.replayed].filter(Boolean)).toHaveLength(1);
    expect(retry.replayed).toBe(true);
    expect(retry.validatedManifestSha256).toBe(first.replayed ? twin.validatedManifestSha256 : first.validatedManifestSha256);
    expect(await batches(A)).toBe(a0 + 1);
    expect(await audits(A)).toBe(au0 + 1); // a replay writes no second audit row

    // Another key is another intent: a new batch.
    const other = await stage(A, randomUUID());
    expect(other.batchId).not.toBe(retry.batchId);
    expect(other.replayed).toBeUndefined();
    expect(await batches(A)).toBe(a0 + 2);

    // Tenant B using tenant A's key does not collide and never sees A's batch.
    const b0 = await batches(B);
    const inB = await stage(B, key);
    expect(inB.replayed).toBeUndefined();
    expect(inB.batchId).not.toBe(retry.batchId);
    expect(await batches(B)).toBe(b0 + 1);
    expect(await batches(A)).toBe(a0 + 2);

    // The same key with another file (other cutover date) is refused, not answered with the old batch.
    const otherFile = { ...input("K2"), cutoverDate: "2026-11-24" };
    await expect(
      stageForApproval(exec, { tenantId: A.tenantId, actorStaffId: A.ownerStaff, tenantHmacKey: hmac, dek, dekVersion: 1, branchIdByCode: new Map([["jkt", A.branch]]), input: otherFile, commandKey: key, env }),
    ).rejects.toThrow(/^ERR_IDEMPOTENCY_CONFLICT/);
    // Review F1/F2: the same key, source, cutover date and row count but other content (a corrected name; another
    // patient) is refused, never answered with the old batch; the staged rows stay as they were and the corrected
    // file stages under a fresh key, so nothing is dropped.
    const rowsOf = async (batchId: string) =>
      (await h.admin.query<{ d: string }>(`select string_agg(canonical_payload_sha256 || apply_digest, '|' order by entity, row_no) d from import_rows where batch_id = $1`, [batchId])).rows[0].d;
    const before = await rowsOf(retry.batchId);
    const corrected = { ...input("K1"), patients: [{ ...input("K1").patients[0], fullName: "Pasien Sintetis Koreksi" }] };
    const stageWith = (data: ReturnType<typeof input>, commandKey: string) =>
      stageForApproval(exec, { tenantId: A.tenantId, actorStaffId: A.ownerStaff, tenantHmacKey: hmac, dek, dekVersion: 1, branchIdByCode: new Map([["jkt", A.branch]]), input: data, commandKey, env });
    await expect(stageWith(corrected, key)).rejects.toThrow(/^ERR_IDEMPOTENCY_CONFLICT/);
    await expect(stageWith(input("K3"), key)).rejects.toThrow(/^ERR_IDEMPOTENCY_CONFLICT/);
    expect(await rowsOf(retry.batchId)).toBe(before);
    expect(await batches(A)).toBe(a0 + 2);
    const fresh = await stageWith(corrected, randomUUID());
    expect(fresh.replayed).toBeUndefined();
    expect(await rowsOf(fresh.batchId)).not.toBe(before);
    expect(await batches(A)).toBe(a0 + 3);

    // A malformed key is refused before anything is written.
    await expect(stage(A, "not-a-uuid")).rejects.toThrow(/^ERR_INVALID_INPUT/);
    expect(await batches(A)).toBe(a0 + 3);
  });

  // The action's keep/rotate rule is tested by behaviour in stage-action-key.test.ts; this pins only the client wiring
  // (the hidden key input remounts on n and on edits), which needs browser evidence for a behavioural check.
  it("HYG-AUDIT-5: the Owner form's key input is keyed on the answer count and the edit count", () => {
    const view = readFileSync("src/app/(app)/pasien/impor/view.tsx", "utf8");
    expect(view).toMatch(/<StageKey key=\{`k\$\{stState\.n \?\? 0\}-\$\{edits\}`\} \/>/);
  });
});
