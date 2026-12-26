// Audit service (SEC-5, DATA-60, PR-51). `record` appends through audit_append() inside
// the caller's bound tenant transaction, so attribution comes from the server-side
// context; `list` is the Log Audit read API (UX-31); `verifyChain` reports the first
// broken row; `dailyCopy` checks every clinic's chain and writes the new rows to write-once storage (src/workers/audit.ts runs it once a day).
import { createHash } from "node:crypto";
import type pg from "pg";
import { AUDIT_ACTIONS, AUDIT_OUTCOMES } from "./schema";

export type AuditAction = (typeof AUDIT_ACTIONS)[number];
export type AuditOutcome = (typeof AUDIT_OUTCOMES)[number];

export type AuditInput = {
  action: AuditAction;
  objectKind: string; // e.g. "medical_record", "setting", "approval"
  objectId?: string;
  outcome?: AuditOutcome;
  reasonCode?: string;
  reason?: string; // break_glass only (IAM-6: ≥ 15 characters); a procedural justification —
  // the break-glass form (clinical task) must say "tanpa data klinis" next to the field
  correlationId?: string;
};

// Runs inside withTenantContext. Fails (and so fails the caller's transaction) when the
// audit row cannot be written: an action that must be audited never succeeds unaudited
// (SEC-5: the pipeline failing blocks, it never silently skips).
export async function record(db: pg.ClientBase, e: AuditInput): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    `select audit_append($1, $2, $3, $4, $5, $6, $7) as id`,
    [e.action, e.objectKind, e.objectId ?? null, e.outcome ?? "success", e.reasonCode ?? null, e.reason ?? null, e.correlationId ?? null],
  );
  return rows[0].id;
}

export type AuditRow = {
  id: string;
  seq: number;
  at: string;
  staffId: string | null;
  actingRole: string | null;
  branchId: string | null;
  vendorSessionId: string | null;
  action: AuditAction;
  objectKind: string;
  objectId: string | null;
  outcome: AuditOutcome;
  reasonCode: string | null;
  reason: string | null;
};

export type AuditFilter = {
  staffId?: string;
  actingRole?: string;
  action?: AuditAction;
  objectKind?: string;
  objectId?: string;
  vendorSessionId?: string;
  from?: Date;
  to?: Date;
  beforeSeq?: number; // keyset pagination, newest first
  limit?: number;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CODE = /^[a-z][a-z_]{1,40}$/;

// Log Audit read API (UX-31). RLS decides which rows the acting role sees; the internal
// auditor gets a masked projection (no free-text reason, no object id) per UX-31
// "auditor (masked)" and IAM-12.
export async function list(db: pg.ClientBase, actingRole: string, f: AuditFilter = {}): Promise<AuditRow[]> {
  const where: string[] = [];
  const args: unknown[] = [];
  const add = (sql: string, v: unknown) => {
    args.push(v);
    where.push(sql.replace("?", `$${args.length}`));
  };
  for (const [k, v] of [["staffId", f.staffId], ["objectId", f.objectId], ["vendorSessionId", f.vendorSessionId]] as const) {
    if (v !== undefined && !UUID.test(v)) throw new TypeError(`${k} is not a UUID`);
  }
  for (const [k, v] of [["actingRole", f.actingRole], ["action", f.action], ["objectKind", f.objectKind]] as const) {
    if (v !== undefined && !CODE.test(v)) throw new TypeError(`${k} is malformed`);
  }
  if (f.staffId) add("staff_id = ?", f.staffId);
  if (f.actingRole) add("acting_role = ?", f.actingRole);
  if (f.action) add("action = ?", f.action);
  if (f.objectKind) add("object_kind = ?", f.objectKind);
  if (f.objectId) add("object_id = ?", f.objectId);
  if (f.vendorSessionId) add("vendor_session_id = ?", f.vendorSessionId);
  for (const [k, v] of [["from", f.from], ["to", f.to]] as const) {
    if (v !== undefined && Number.isNaN(v.getTime())) throw new TypeError(`${k} is not a date`);
  }
  if (f.from) add("at >= ?", f.from);
  if (f.to) add("at < ?", f.to);
  if (f.beforeSeq !== undefined) {
    if (!Number.isSafeInteger(f.beforeSeq)) throw new TypeError("beforeSeq is not an integer");
    add("seq < ?", f.beforeSeq);
  }
  const limit = Number.isSafeInteger(f.limit) ? Math.min(Math.max(f.limit!, 1), 200) : 50;
  const { rows } = await db.query(
    `select id, seq, at, staff_id, acting_role, branch_id, vendor_session_id, action, object_kind,
            object_id, outcome, reason_code, reason
       from audit_events ${where.length ? `where ${where.join(" and ")}` : ""}
      order by seq desc limit ${limit}`,
    args,
  );
  const masked = actingRole === "auditor";
  return rows.map((r) => ({
    id: r.id,
    seq: Number(r.seq),
    at: new Date(r.at).toISOString(),
    staffId: r.staff_id,
    actingRole: r.acting_role,
    branchId: r.branch_id,
    vendorSessionId: r.vendor_session_id,
    action: r.action,
    objectKind: r.object_kind,
    objectId: masked ? null : r.object_id,
    outcome: r.outcome,
    reasonCode: r.reason_code,
    reason: masked ? null : r.reason,
  }));
}

// First broken seq for the bound tenant, or null when the chain is intact.
export async function verifyChain(db: pg.ClientBase, tenantId: string): Promise<number | null> {
  const { rows } = await db.query<{ broken: string | null }>(`select audit_verify($1) as broken`, [tenantId]);
  return rows[0].broken === null ? null : Number(rows[0].broken);
}

// Daily write-once copy (SEC-5). A job on the clinic_executor login (not the app's
// database role) copies, per tenant, every row after the last copied seq, by seq and never
// by time, so a row committed late is copied next run. Each run writes one object per
// tenant: canonical rows (exactly what was hashed) plus a manifest with the anchor
// (last seq, last hash; both also in the key). The store is create-only (If-None-Match: *) on a bucket with
// Object Lock (DEC-013), so neither the app nor a database administrator can rewrite a
// copy. A DBA who re-chains rows in the database is caught by the anchors: the
// row at an anchored seq no longer has the anchored hash.
export type WormStore = {
  // Must refuse to overwrite an existing key (create-only).
  put(key: string, body: Buffer, sha256: string): Promise<void>;
  // Anchors already copied for a tenant, newest last (read back from the store).
  anchors(tenantId: string): Promise<{ seq: number; hash: string; key: string }[]>;
};

export class AuditChainBrokenError extends Error {
  constructor(
    readonly broken: { tenantId: string; brokenSeq: number }[],
    readonly failedCopies: { tenantId: string; error: unknown }[] = [],
  ) {
    super(`audit chain broken for ${broken.length} tenant(s), copy failed for ${failedCopies.length}`);
  }
}

export type CopyResult = { tenantId: string; key: string; fromSeq: number; toSeq: number; sha256: string };

const COPY_ROWS = 50_000; // records in one object

// Checks every clinic's chain (audit_check, 0459: the chain itself, and the hashes the copies hold: they catch deletion, edits and a chain made anew by a
// DBA), keeps the outcome for Kesehatan Sistem and, with a store, copies what is new. A clinic's broken chain or failed copy does not stop the others;
// all are named in one AuditChainBrokenError at the end. `due`: only the clinics whose check or copy of today is not done (the worker's daily job).
export async function dailyCopy(db: Pick<pg.Pool | pg.ClientBase, "query">, store: WormStore | null, runId: string, due = false): Promise<CopyResult[]> {
  if (!/^[0-9]{8}T[0-9]{6}Z$/.test(runId)) throw new TypeError("runId must look like 20261103T000000Z");
  const tenants = (await (due
    ? db.query<{ tenant_id: string }>(`select tenant_id from audit_check_due($1)`, [store !== null])
    : db.query<{ tenant_id: string }>(`select id as tenant_id from tenants order by id`))).rows.map((r) => r.tenant_id);
  const out: CopyResult[] = [];
  const broken: { tenantId: string; brokenSeq: number }[] = [];
  const failed: { tenantId: string; error: unknown }[] = [];
  for (const tenantId of tenants) {
    let anchors: { seq: number; hash: string }[] = [];
    let readable = store !== null;
    try {
      if (store) anchors = await store.anchors(tenantId);
    } catch (e) {
      readable = false; // the chain itself is still checked; nothing is copied without knowing what was
      failed.push({ tenantId, error: e });
    }
    const r = await db.query<{ seq: string | null }>(`select audit_check($1, $2::jsonb) as seq`, [tenantId, JSON.stringify(anchors.map(({ seq, hash }) => ({ seq, hash })))]);
    const brokenSeq = r.rows[0].seq === null ? null : Number(r.rows[0].seq);
    if (brokenSeq !== null) broken.push({ tenantId, brokenSeq });
    if (!store || !readable) continue;
    try {
      let done = anchors.at(-1)?.seq ?? 0;
      for (;;) {
        const { rows } = await db.query<{ row: Record<string, string> }>(`select audit_copy_rows($1, $2, $3) as row`, [tenantId, done, COPY_ROWS]);
        if (!rows.length) break;
        const last = rows[rows.length - 1].row;
        const manifest = { tenantId, fromSeq: done + 1, toSeq: Number(last.seq), anchorHash: last.hash, chainBrokenAt: brokenSeq };
        const body = Buffer.from([JSON.stringify({ manifest }), ...rows.map((x) => JSON.stringify(x.row))].join("\n") + "\n", "utf8");
        const sha256 = createHash("sha256").update(body).digest("hex");
        const key = `audit/${tenantId}/${runId}-${manifest.fromSeq}-${manifest.toSeq}-${last.hash}.ndjson`;
        await store.put(key, body, sha256);
        out.push({ tenantId, key, fromSeq: manifest.fromSeq, toSeq: manifest.toSeq, sha256 });
        done = manifest.toSeq;
        if (rows.length < COPY_ROWS) break;
      }
      await db.query(`select audit_copy_done($1, $2)`, [tenantId, done]);
    } catch (e) {
      failed.push({ tenantId, error: e }); // keep copying the others
    }
  }
  if (broken.length || failed.length) throw new AuditChainBrokenError(broken, failed);
  return out;
}
