// Tenant export worker (PR-52, TEN-5, TEN-18; T-122).
// DEL-2 auto-discovered `job` surface (`src/workers/**`).
// Closes Findings #1, #2, #3, #5, #6, #7, #8, #9 of t122/PLAN-REVIEW-codex-panel3.md:
// - Runs on an unbound least-privilege clinic_app pool (never BYPASSRLS / harness superuser).
// - Claims one queued/expired-lease job with monotonic generation + DB wall-clock lease.
// - Reads all source families (export_snapshot_read, export_rows) in ONE staffless, roleless tenant-bound REPEATABLE READ transaction.
// - Writes files fenced by (export_id, generation) + unexpired lease through ExportStore.
// - Atomically publishes canonical manifest_json + manifest_sha256 for published_generation and reclaims abandoned generations.
// - Runs bounded expiry/purge batches (ready -> expired+purged; failed -> purged keeping failed+error_code) with missed-run detection.
import type pg from "pg";
import type { KekRing } from "../lib/keys/envelope";
import { kekRing } from "../lib/keys/runtime";
import {
  ExportRuleError,
  type ManifestEntry,
  manifestJsonString,
  manifestOf,
  MAX_FILE_BYTES,
  MAX_TOTAL_BYTES,
  ROW_FAMILY_NAMES,
  sha256,
} from "../modules/export/export";
import { configuredObjects, type ConfiguredObjects } from "../lib/object-store";
import { ObjectStoreError } from "../lib/object-store/client";
import { configuredExportStore, exportObjectKey, type ExportStore } from "../modules/export/store";
import { mediaBytes, tenantExportFiles, type TenantSnapshot } from "../modules/export/tenant.export";

export type ClaimedExport = {
  id: string;
  tenant_id: string;
  generation: number;
  attempts: number;
};

export type WorkerRunResult =
  | { kind: "idle" }
  | { kind: "ready"; exportId: string; tenantId: string; generation: number; fileCount: number; manifestSha256: string }
  | { kind: "failed"; exportId: string; tenantId: string; generation: number; errorCode: string };

export type ExpireBatchResult = {
  expiredReady: number;
  purgedFailed: number;
  purgedAbandonedFiles: number;
  oldestDueSeconds: number | null;
  deletedObjects: number; // object-store export files deleted from the bucket this run (0 when no object store is configured)
  failedObjectDeletes: number; // deletes that failed this run; each is retried on a later run (never fails the job)
  objectPurgeSkipped: boolean; // the delete pass was skipped: back-off after a transport failure (PURGE_BOUNDS.backoffMs)
};

function normalizeErrorCode(e: unknown): string {
  if (e instanceof ExportRuleError) {
    const clean = e.reason.replace(/[^a-z0-9_]/gi, "_").toLowerCase().slice(0, 48);
    if (/^[a-z][a-z0-9_]{1,48}$/.test(clean)) return clean;
  }
  const msg = (e as { message?: string })?.message ?? "";
  if (msg.includes("tenant_closed")) return "tenant_closed";
  if (msg.includes("lease_lost")) return "lease_lost";
  return "export_build_failed";
}

export async function runExportWorkerOnce(
  pool: pg.Pool,
  opts: { leaseSeconds?: number; store?: ExportStore; kekRing?: KekRing } = {},
): Promise<WorkerRunResult> {
  const leaseSeconds = opts.leaseSeconds ?? 300;
  const store = opts.store ?? configuredExportStore();

  // 1. Unbound claim (export_claim verifies all TEN-2 GUCs are empty).
  const claimClient = await pool.connect();
  let claimed: ClaimedExport | null = null;
  try {
    const res = await claimClient.query<{ r: ClaimedExport | null }>(
      `select public.export_claim($1) as r`,
      [leaseSeconds],
    );
    claimed = res.rows[0]?.r ?? null;
  } finally {
    claimClient.release();
  }
  if (!claimed) return { kind: "idle" };

  const { id: exportId, tenant_id: tenantId, generation } = claimed;

  try {
    // 2. Single consistent REPEATABLE READ READ ONLY snapshot on a staffless, roleless tenant-bound connection (Findings #1 & #2).
    const snapshot = await (async (): Promise<TenantSnapshot> => {
      const snapClient = await pool.connect();
      let broken: Error | undefined;
      const onError = (err: Error) => {
        broken ??= err;
      };
      snapClient.on("error", onError);
      try {
        try {
          await snapClient.query(`begin transaction isolation level repeatable read read only`);
          await snapClient.query(
            `select set_config('app.tenant_id', $1, true),
                    set_config('app.allowed_branch_ids', '*', true),
                    set_config('app.active_branch_id', '', true),
                    set_config('app.staff_id', '', true),
                    set_config('app.roles', '', true)`,
            [tenantId],
          );
          const r = await snapClient.query<{ s: TenantSnapshot }>(
            `select public.export_snapshot_read($1, $2) as s`,
            [exportId, generation],
          );
          const rows: TenantSnapshot["rows"] = {};
          for (const family of ROW_FAMILY_NAMES) { // 0452, in the same snapshot
            rows[family] = (await snapClient.query<{ r: Record<string, unknown> }>(`select r from public.export_rows($1, $2, $3) r`, [exportId, generation, family])).rows.map((x) => x.r);
          }
          await snapClient.query(`commit`);
          return { ...r.rows[0].s, rows };
        } catch (err) {
          await snapClient.query(`rollback`).catch((rb: Error) => {
            broken = rb;
          });
          throw err;
        }
      } finally {
        snapClient.removeListener("error", onError);
        snapClient.release(broken);
      }
    })();

    // 3. Build one file after the other OUTSIDE any DB lock (R3 P1-1 runtime key ring) and store it, fenced by (exportId, generation) + live
    //    lease on an unbound connection (Finding #2). Only names, sizes and hashes stay in memory.
    // lazy: one upload at a time, about 25 files a second to a near bucket; upgrade = a few at once, each on its own connection.
    const ring = opts.kekRing ?? kekRing() ?? undefined;
    const putClient = await pool.connect();
    try {
      const entries: ManifestEntry[] = [];
      let kept = Date.now();
      const keep = async (force = false) => {
        if (!force && Date.now() - kept < (leaseSeconds * 1000) / 4) return;
        await putClient.query(`select public.export_keep($1, $2, $3)`, [exportId, generation, leaseSeconds]);
        kept = Date.now();
      };
      await keep(true); // reading the snapshot took its share
      let total = 0;
      for (const f of tenantExportFiles(snapshot, { kekRing: ring, total: store.inDatabase ? MAX_TOTAL_BYTES : null })) {
        await keep();
        let bytes: Uint8Array;
        if ("bytes" in f) bytes = f.bytes;
        else if ("media" in f) bytes = await mediaBytes(tenantId, f.media.sha256);
        else {
          const png = (await putClient.query<{ b: Buffer | null }>(`select public.export_signature($1, $2, $3) as b`, [exportId, generation, f.signatureOf])).rows[0].b;
          if (!png || sha256(png) !== f.sha256) throw new ExportRuleError("ERR_VERSION_CONFLICT", "signature_integrity");
          bytes = png;
        }
        total += bytes.byteLength;
        if (bytes.byteLength > MAX_FILE_BYTES) throw new ExportRuleError("ERR_INVALID_INPUT", "export_file_too_large");
        if (store.inDatabase && total > MAX_TOTAL_BYTES) throw new ExportRuleError("ERR_INVALID_INPUT", "export_total_too_large");
        await store.put(putClient, { exportId, generation, path: f.path, kind: f.kind, bytes });
        entries.push({ path: f.path, kind: f.kind, sha256: sha256(bytes), size: bytes.byteLength });
      }
      await keep(true);

      // 4. Commit canonical manifest + published_generation atomically under tenant lock -> row lock (DB wall clock, R3 P2-3).
      const completedAt = (await putClient.query<{ now: Date }>(`select clock_timestamp() as now`)).rows[0].now;
      const manifest = manifestOf({ tenantId, exportId, generation, completedAt, entries });
      const manifestJson = manifestJsonString(manifest);
      const manifestSha = sha256(manifestJson);

      await putClient.query(`select public.export_finish($1, $2, $3, $4, $5)`, [
        exportId,
        generation,
        completedAt,
        manifestJson,
        manifestSha,
      ]);

      return {
        kind: "ready",
        exportId,
        tenantId,
        generation,
        fileCount: entries.length,
        manifestSha256: manifestSha,
      };
    } finally {
      putClient.release();
    }
  } catch (e) {
    const code = normalizeErrorCode(e);
    // The person sees "Gagal", the vendor's list of clinics too (vendor_tenant_health_reasons, 0452); here stands why. The SQLSTATE names what the code hides.
    console.error("export: build failed", { export: exportId, tenant: tenantId, attempt: claimed.attempts, code, sqlstate: (e as { code?: unknown } | null)?.code });
    const failClient = await pool.connect();
    try {
      await failClient.query(`select public.export_fail($1, $2, $3)`, [exportId, generation, code]);
    } catch {
      // If lease was already lost to a newer generation, export_fail cleanly refuses; do not mask.
    } finally {
      failClient.release();
    }
    return { kind: "failed", exportId, tenantId, generation, errorCode: code };
  }
}

// Bounded purge & missed-run detector (Finding #5): purges ready exports past expires_at (-> expired),
// failed exports past requested_at+24h (keeps failed+error_code, stamps purged_at), and abandoned bytes.
// With an object store configured (HYG-AUDIT-53, 0168) it then deletes the bucket objects of purged exports: each key is rebuilt
// from the file row's own tenant (exports/tenants/<tenant>/…), deleted (idempotent: a missing key succeeds), then marked. Only
// counts are returned and logged, never a key, path or tenant.
export async function runExportExpireBatch(
  pool: pg.Pool,
  opts: { limit?: number; objects?: ConfiguredObjects | null; purge?: Partial<PurgeBounds> } = {},
): Promise<ExpireBatchResult> {
  const objects = opts.objects === undefined ? configuredObjects() : opts.objects;
  const client = await pool.connect();
  try {
    const r = (
      await client.query<{
        r: {
          expired_ready: number;
          purged_failed: number;
          purged_abandoned_files: number;
          oldest_due_seconds: number | null;
        };
      }>(`select public.export_expire($1) as r`, [opts.limit ?? 50])
    ).rows[0].r;
    return {
      expiredReady: Number(r.expired_ready ?? 0),
      purgedFailed: Number(r.purged_failed ?? 0),
      purgedAbandonedFiles: Number(r.purged_abandoned_files ?? 0),
      oldestDueSeconds: r.oldest_due_seconds == null ? null : Number(r.oldest_due_seconds),
      ...(objects
        ? await deleteExpiredExportObjects(client, objects, { ...PURGE_BOUNDS, ...opts.purge }).then((d) => ({
            deletedObjects: d.deleted, failedObjectDeletes: d.failed, objectPurgeSkipped: d.skipped }))
        : { deletedObjects: 0, failedObjectDeletes: 0, objectPurgeSkipped: false }),
    };
  } finally {
    client.release();
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// Bounds of one delete pass, so a bucket outage can never hold the worker loop (REVIEW-W14-s3 R2-M1): at most `maxObjects` deletes,
// each one attempt with `callTimeoutMs`, inside a `budgetMs` wall clock (also enforced by a deadline race, so even a store that
// ignores its timeout cannot hang the pass). The first transport-level failure (network, timeout, 429, 5xx) ends the pass and starts
// a back-off of `backoffMs` during which later ticks skip the pass without waiting; the rest is left for later ticks.
export type PurgeBounds = { maxObjects: number; budgetMs: number; callTimeoutMs: number; backoffMs: number; now?: () => number };
export const PURGE_BOUNDS: PurgeBounds = { maxObjects: 100, budgetMs: 10_000, callTimeoutMs: 3_000, backoffMs: 10 * 60_000 };
let purgeBackoffUntil = 0;
// Tests only.
export function resetExportPurgeBackoffForTests(): void {
  purgeBackoffUntil = 0;
}

class DeadlineError extends Error {}
function withDeadline<T>(p: Promise<T>, ms: number): Promise<T> {
  let t: NodeJS.Timeout | undefined;
  return Promise.race([p, new Promise<T>((_, rej) => { t = setTimeout(() => rej(new DeadlineError()), Math.max(1, ms)); })]).finally(() => clearTimeout(t));
}
const transportFailure = (e: unknown) =>
  e instanceof DeadlineError || (e instanceof ObjectStoreError && (e.status === null || e.status === 429 || e.status >= 500));

// One bounded pass over the due rows. A per-key refusal (e.g. 403) is recorded (object_delete_failed_at moves the row behind every
// never-failed row) and the pass goes on; a transport failure is recorded and ends the pass. Neither fails the maintenance job.
// Logged: one line with counts and the first failure's code; never a key, path or tenant.
async function deleteExpiredExportObjects(client: pg.PoolClient, objects: ConfiguredObjects, b: PurgeBounds): Promise<{ deleted: number; failed: number; skipped: boolean }> {
  const now = b.now ?? Date.now;
  const start = now();
  if (start < purgeBackoffUntil) return { deleted: 0, failed: 0, skipped: true };
  const due = (
    await client.query<{ tenant_id: string; export_id: string; generation: number; path: string }>(
      `select tenant_id, export_id, generation, path from public.export_object_purge_due($1)`,
      [Math.max(1, Math.min(b.maxObjects, 1000))],
    )
  ).rows;
  let deleted = 0;
  let failed = 0;
  let code: string | null = null;
  let stop = false;
  for (const f of due) {
    const left = b.budgetMs - (now() - start);
    if (left <= 0) break; // budget spent: the rest waits for a later tick (no back-off; nothing failed)
    let ok = false;
    try {
      if (!UUID.test(f.tenant_id) || !UUID.test(f.export_id)) throw new Error("malformed_file_row");
      const timeoutMs = Math.min(b.callTimeoutMs, left);
      const key = exportObjectKey({ tenantId: f.tenant_id, exportId: f.export_id, generation: f.generation, path: f.path });
      await withDeadline(objects.os.delete(key, { timeoutMs, attempts: 1 }), timeoutMs + 250);
      ok = true;
    } catch (e) {
      code ??= e instanceof DeadlineError ? "object_store_timeout"
        : e instanceof ObjectStoreError ? `object_store_${e.status ?? "network"}`
        : e instanceof Error && e.message === "malformed_file_row" ? "malformed_file_row" : "object_delete_failed";
      stop = transportFailure(e);
    }
    await client.query(`select public.export_object_purged($1, $2, $3, $4, $5)`, [f.tenant_id, f.export_id, f.generation, f.path, ok]);
    if (ok) deleted++;
    else failed++;
    if (stop) {
      purgeBackoffUntil = now() + b.backoffMs;
      break;
    }
  }
  if (failed > 0) console.error("worker: export object delete failed", { job: "export.expire", failed, deleted, code, backoff: stop });
  return { deleted, failed, skipped: false };
}
