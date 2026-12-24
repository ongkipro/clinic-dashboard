// Tenant lifecycle (PR-56, TEN-12, T-022). Transitions run in the database
// (tenant_lifecycle_transition); this module is the executing worker's side and the
// capability check later tasks call before an action.
//
// Maker-checker edges (suspension, reactivation, exit, closure) are applied by a worker on
// a clinic_executor login; the database consumes the request and writes the transition in
// one call. Onboarding steps are vendor console actions bound to the vendor session
// (vendor_console_tenant_advance; the console screens arrive with T-023 and T-024).
import type pg from "pg";
import { CommandError } from "../../../lib/command";
import { CONSUME_REFUSALS, recordConsumeRefusal, VendorStaffError } from "../staff/staff";
import { call, type ConsoleCall } from "../tenants/tenants";

export type LifecycleState = "provisioning" | "onboarding" | "live" | "suspended" | "exit" | "closed";

export type LifecycleRequestKind = "suspension" | "reactivation" | "exit" | "closure";

// Apply an approved suspension / reactivation / exit / closure request for a tenant, on a
// clinic_executor pool. The database consumes the request and applies its edge with the
// approved reason in one call (tenant_lifecycle_apply_request); a refused request is
// recorded after the rollback (T-020). `service` names the worker (audited, anchored to its
// login).
export async function applyLifecycleRequest(
  executor: pg.Pool, requestId: string, kind: LifecycleRequestKind, tenantId: string, service: string,
): Promise<LifecycleState> {
  const tx = await executor.connect();
  try {
    await tx.query("begin");
    try {
      const s = (await tx.query<{ s: LifecycleState }>(`select tenant_lifecycle_apply_request($1, $2, $3, $4) as s`, [requestId, kind, tenantId, service])).rows[0].s;
      await tx.query("commit");
      return s;
    } catch (e) {
      await tx.query("rollback");
      const m = /^ERR_VERSION_CONFLICT: .*\((\w+)\)$/.exec((e as { message?: string }).message ?? "");
      if (m && CONSUME_REFUSALS.has(m[1])) {
        await recordConsumeRefusal(tx, requestId, kind, tenantId, service, m[1]);
        throw new VendorStaffError("ERR_VERSION_CONFLICT", m[1]);
      }
      throw e;
    }
  } finally {
    tx.release();
  }
}

// The lifecycle executor job (HYG-AUDIT-4, G-04): applies every approved, unconsumed suspension / reactivation / exit request that
// vendor_lifecycle_due (0152, clinic_executor only) lists, through applyLifecycleRequest. The owner notice (19 §3) is written by
// tenant_lifecycle_transition in the same transaction (notification + TenantLifecycleChanged event, ids and states only). Two workers
// never apply one request: the per-request session lock is taken on a held connection and the request is re-listed under it, so the
// second worker sees it consumed and skips; vendor_request_consume (FOR UPDATE, consumed_at) is the final consume-once guard. A
// consumption refusal is recorded by applyLifecycleRequest and never retried (the reader skips a request with a recorded refusal).
export type LifecycleExecutorResult = { applied: number; refused: number; failed: number; skipped: number };
// The pool needs at least 2 connections (lock connection + apply transaction).
export async function runLifecycleExecutor(executor: pg.Pool, opts: { service?: string; limit?: number } = {}): Promise<LifecycleExecutorResult> {
  const service = opts.service ?? "lifecycle.worker";
  const out: LifecycleExecutorResult = { applied: 0, refused: 0, failed: 0, skipped: 0 };
  const due = (await executor.query<{ id: string; kind: LifecycleRequestKind; tenant_id: string }>(
    `select id, kind, tenant_id from vendor_lifecycle_due($1)`, [opts.limit ?? 20])).rows;
  for (const r of due) {
    const lock = await executor.connect();
    let broken: Error | undefined;
    try {
      const got = (await lock.query<{ ok: boolean }>(`select pg_try_advisory_lock(hashtextextended('lifecycle_apply:' || $1::text, 0)) as ok`, [r.id])).rows[0].ok;
      if (!got) {
        out.skipped++;
        continue;
      }
      try {
        if ((await lock.query(`select 1 from vendor_lifecycle_due(1, $1)`, [r.id])).rowCount === 0) {
          out.skipped++;
          continue;
        }
        await applyLifecycleRequest(executor, r.id, r.kind, r.tenant_id, service);
        out.applied++;
      } catch (e) {
        if (e instanceof VendorStaffError) out.refused++;
        else {
          out.failed++;
          // IDs and codes only (OBS-1).
          console.error("worker: lifecycle apply failed", { request: r.id, code: (e as { code?: string }).code ?? "unknown" });
        }
      } finally {
        await lock.query(`select pg_advisory_unlock(hashtextextended('lifecycle_apply:' || $1::text, 0))`, [r.id]).catch((e: Error) => {
          broken = e;
        });
      }
    } finally {
      lock.release(broken);
    }
  }
  return out;
}

// Capabilities a tenant keeps or loses with its state (PR-56, TEN-12).
export const CAPABILITIES = [
  "new_booking", "public_site", "marketing_message",
  "existing_appointment", "cashier", "care_message", "clinical_read", "clinical_export", "purpose_read",
  "satusehat_outbox", "record_correction", "patient_copy", "data_request", "configuration",
] as const;
export type Capability = (typeof CAPABILITIES)[number];

// Inside withTenantContext: refuses with ERR_TENANT_SUSPENDED when the bound tenant's state
// does not allow the capability (unknown state or capability: refused).
export async function assertTenantCapability(db: pg.ClientBase, capability: Capability): Promise<void> {
  const ok = (await db.query<{ ok: boolean }>(`select tenant_capability($1) as ok`, [capability])).rows[0].ok;
  if (!ok) throw new CommandError("ERR_TENANT_SUSPENDED");
}

export async function tenantLifecycleStatus(db: pg.ClientBase): Promise<{ state: LifecycleState; since: Date | null; reason: string | null } | null> {
  const r = (await db.query<{ state: LifecycleState; since: Date | null; reason: string | null }>(`select * from tenant_lifecycle_status()`)).rows[0];
  return r ?? null;
}

// Konsol Vendor › Detail Tenant › Siklus Hidup (G-04; 19 §3, PR-56/57). Console entry points bound to the vendor session: the
// requester roles come from vendor_request_roles (suspension, exit: vendor finance or support; reactivation: platform owner); a
// different platform owner approves; approval never applies (applyLifecycleRequest above does, on clinic_executor).
export type ConsoleLifecycleKind = LifecycleRequestKind;
export type LifecycleRequestRow = {
  id: string; kind: ConsoleLifecycleKind; reason: string; state: "pending" | "approved" | "rejected" | "cancelled";
  requested_by: string | null; requested_at: string; decided_by: string | null; decided_at: string | null; decision_reason: string | null;
  consumed: boolean; mine: boolean;
  // 0152: when the executor applied it, and why an approved, unapplied request cannot be applied (null: the worker will apply it).
  applied_at: string | null; blocked: string | null;
  // 0404, a closure only: the export the clinic took, or why there is none and how and when it was told.
  handover: { export_on?: string; files?: number | null; no_export?: string; told_by?: string; told_on?: string } | null;
};
export const requestLifecycle = (db: pg.Pool, c: ConsoleCall, tenantId: string | null, kind: string, reason: string) =>
  call<{ id: string }>(db, `select vendor_console_lifecycle_request($1, $2, $3, $4, $5) as r`, [c.token, c.ip, tenantId, kind, reason], { tenant: tenantId });
// 0404: closing a clinic that left (exit to closed). Refused without an export taken since, unless the reason and the notice are written down.
export const requestClosure = (db: pg.Pool, c: ConsoleCall, tenantId: string | null, i: { reason: string; noExport: string; toldBy: string | null; toldOn: string | null }) =>
  call<{ id: string }>(db, `select vendor_console_closure_request($1, $2, $3, $4, $5, $6, $7) as r`, [c.token, c.ip, tenantId, i.reason, i.noExport, i.toldBy, i.toldOn], { tenant: tenantId });
export const decideLifecycle = (db: pg.Pool, c: ConsoleCall, requestId: string | null, approve: boolean, reason: string) =>
  call<{ state: "approved" | "rejected" }>(db, `select vendor_console_lifecycle_decide($1, $2, $3, $4, $5) as r`, [c.token, c.ip, requestId, approve, reason], { object: requestId });
export const cancelLifecycle = (db: pg.Pool, c: ConsoleCall, requestId: string | null) =>
  call<object>(db, `select vendor_console_lifecycle_cancel($1, $2, $3) as r`, [c.token, c.ip, requestId], { object: requestId });
export const listLifecycle = (db: pg.Pool, c: ConsoleCall, tenantId: string) =>
  call<{ rows: LifecycleRequestRow[] }>(db, `select vendor_console_lifecycle_list($1, $2, $3) as r`, [c.token, c.ip, tenantId], { tenant: tenantId });
