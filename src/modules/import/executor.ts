// Opening-data import: the trusted executor path the Owner UI uses (C-28, C-29; PR-85, MIG-3, DEC-133, DEC-138 (4)).
// stageValidatedImportBatch / applyApprovedImportBatch are granted only to clinic_executor; these helpers run each one
// in its own transaction on a clinic_executor pool (the stage/apply functions use SET LOCAL and the SQL authority
// check binds the tenant transaction-locally). Owner authority, tenant lifecycle and the real-patient gate are
// re-checked inside SQL (_import_executor_owner, real_patient_gate_assert); bindResidencyContext passes the deploy env.
import { createHash } from "node:crypto";
import type pg from "pg";
import { assertAppRole, EXECUTOR_GROUP_ROLE, UnsafeDatabaseRoleError } from "../../db/rls/context";
import { applyApprovedImportBatch, type ApplyBatchResult, stageValidatedImportBatch, type StagedBatchResult } from "./db";
import type { ImportBatchInput } from "./parser";

export class ImportKeyUnavailableError extends Error {
  constructor() {
    super("ERR_MISSING_SECRET: IMPORT_HMAC_SECRET is required");
  }
}

// C-29 / DEC-138 (4): the per-tenant source-key HMAC comes from IMPORT_HMAC_SECRET only (never the auth secret).
// Missing or short: fail closed. The derivation string is unchanged so existing source hashes stay comparable.
export function importHmacKey(tenantId: string, env: Partial<Record<string, string>> = process.env): Buffer {
  const secret = env.IMPORT_HMAC_SECRET;
  if (!secret || secret.length < 16) throw new ImportKeyUnavailableError();
  return createHash("sha256").update(`import-hmac-v1|${secret}|${tenantId}`, "utf8").digest();
}

// Refuses a pool whose login is not a clinic_executor-only login: the same startup rules as every other pool (assertAppRole:
// exactly itself and the group reachable, no superuser/BYPASSRLS, owns nothing, cannot create, no direct grants), with
// clinic_executor as the group (HYG-AUDIT-77: a login that is also a member of clinic_app or any other role is refused).
export async function assertExecutorRole(db: Pick<pg.Pool, "query">): Promise<void> {
  try {
    // One statement, so a pool's query runs it on a single connection as that login.
    await assertAppRole(db as unknown as pg.ClientBase, EXECUTOR_GROUP_ROLE);
  } catch (e) {
    if (e instanceof UnsafeDatabaseRoleError) throw new Error(`ERR_FORBIDDEN: executor pool is not a clinic_executor login (${e.message})`);
    throw e;
  }
}

async function inTx<T>(pool: pg.Pool, fn: (db: pg.PoolClient) => Promise<T>): Promise<T> {
  const db = await pool.connect();
  try {
    await db.query("begin");
    try {
      const r = await fn(db);
      await db.query("commit");
      return r;
    } catch (e) {
      await db.query("rollback");
      throw e;
    }
  } finally {
    db.release();
  }
}

export type StageRequest = {
  tenantId: string;
  actorStaffId: string;
  tenantHmacKey: Buffer;
  dek: Buffer;
  dekVersion: number;
  branchIdByCode: ReadonlyMap<string, string>;
  input: Omit<ImportBatchInput, "tenantHmacKey" | "knownBranchCodes" | "knownServiceCodes">;
  commandKey?: string; // HYG-AUDIT-5: a replayed key returns the batch already staged
  env?: NodeJS.ProcessEnv;
};

export function stageForApproval(executor: pg.Pool, p: StageRequest): Promise<StagedBatchResult> {
  return inTx(executor, (db) => stageValidatedImportBatch(db, p));
}

export type ApplyRequest = {
  tenantId: string;
  actorStaffId: string;
  batchId: string;
  validationRevision: number;
  manifestSha256: string;
  dek: Buffer;
  env?: NodeJS.ProcessEnv;
};

// State-guarded: import_apply refuses anything but an approved batch, so a second click is refused, never applied twice.
export function applyApproved(executor: pg.Pool, p: ApplyRequest): Promise<ApplyBatchResult> {
  return inTx(executor, (db) => applyApprovedImportBatch(db, p));
}
