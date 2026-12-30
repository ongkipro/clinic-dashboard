// Shared handler of /api/health/worker and /api/health/backup (GAP-04, OBS-3). Reads ops_health_snapshot (drizzle/0180) on the given pool
// in a bounded read-only transaction. Response without the probe token: { status, check } with 200 (ok / off) or 503 (degraded or the
// snapshot unreadable) — nothing else. With `Authorization: Bearer $HEALTH_PROBE_TOKEN`: plus the reason codes and the counts/ages of
// that check. The snapshot comes from a short per-process cache (cachedOps). A degraded result is handed to the alert notifier (deduped, rate limited, off when unset).
import "server-only";
import type pg from "pg";
import { notify } from "./alert";
import { type Check, evaluateAudit, evaluateBackup, evaluateWorker, type OpsSnapshot, probeAuthorized, projectOps, thresholdsFrom } from "./ops";

const HEADERS = { "cache-control": "no-store", "x-content-type-options": "nosniff" } as const;

// The snapshot plus pg_stat_archiver.stats_reset (readable by every role), which 0180 does not return: a crash moves it (ops.ts evaluateBackup).
export const OPS_SQL = `SELECT jsonb_set(ops_health_snapshot(), '{backup,wal_stats_reset_at}', coalesce(to_jsonb(a.stats_reset), 'null'::jsonb)) AS s
  FROM pg_catalog.pg_stat_archiver a`;

// The connect is bounded like probeDatabase (src/app/api/health/db/check.ts): the shared app pool (20 connections unless
// APP_POOL_MAX says otherwise) lets a caller wait 8 s, longer than a probe may take. A connection that arrives after the deadline is released at once.
export async function readOps(pool: pg.Pool, timeoutMs = 2500): Promise<OpsSnapshot | null> {
  const limit = Math.max(100, Math.min(10_000, Math.floor(timeoutMs)));
  let timer: ReturnType<typeof setTimeout> | undefined;
  let timedOut = false;
  let client: pg.PoolClient | undefined;
  let broken: Error | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      timedOut = true;
      reject(new Error("ops_read_timeout"));
    }, limit);
  });
  try {
    const connecting = pool.connect().then((c) => {
      if (timedOut) {
        c.release(new Error("ops_read_timeout"));
        throw new Error("ops_read_timeout");
      }
      return (client = c);
    });
    connecting.catch(() => {});
    const c = await Promise.race([connecting, deadline]);
    const reading = (async () => {
      await c.query("BEGIN READ ONLY");
      await c.query(`SET LOCAL statement_timeout = ${limit}`);
      const r = await c.query<{ s: unknown }>(OPS_SQL);
      await c.query("COMMIT");
      return r.rows[0]?.s;
    })();
    reading.catch(() => {});
    return projectOps(await Promise.race([reading, deadline]));
  } catch (err) {
    broken = err instanceof Error ? err : new Error("ops_read_failed");
    console.error("health: ops snapshot unreadable", { code: (err as { code?: string })?.code ?? (timedOut ? "timeout" : "error") });
    return null;
  } finally {
    if (timer) clearTimeout(timer);
    // a failed or timed-out read discards its connection instead of awaiting a ROLLBACK on a possibly wedged socket
    client?.release(broken);
  }
}

// Review W20 M1: one snapshot per process per OPS_CACHE_MS, single-flight (concurrent callers share the in-flight read). Callers without
// the probe token are served from this cache only, so the public probe costs at most one query per window whatever the request rate; a
// token caller may refresh early (still single-flight). An unreadable result is cached too, so a dead database is not hammered.
export const OPS_CACHE_MS = 10_000;
let cache: { at: number; value: OpsSnapshot | null } | null = null;
let inflight: Promise<OpsSnapshot | null> | null = null;
export function resetOpsCache(): void {
  cache = null;
  inflight = null;
}
export function cachedOps(load: () => Promise<OpsSnapshot | null>, fresh = false, now = Date.now()): Promise<OpsSnapshot | null> {
  if (cache && !fresh && now - cache.at < OPS_CACHE_MS) return Promise.resolve(cache.value);
  inflight ??= load()
    .catch(() => null)
    .then((value) => {
      cache = { at: Date.now(), value };
      return value;
    })
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

export type ProbeKind = "worker" | "backup";

export function details(kind: ProbeKind, s: OpsSnapshot) {
  return kind === "worker"
    ? { worker: s.worker, outbox: s.outbox, audit: { ...s.audit, reasons: evaluateAudit(s).reasons } }
    : { backup: s.backup };
}

export async function probeResponse(kind: ProbeKind, req: Request, getPool: () => Promise<pg.Pool>): Promise<Response> {
  const env = process.env;
  const authorized = probeAuthorized(req.headers.get("authorization"), env);
  const snapshot = env.APP_DATABASE_URL ? await cachedOps(async () => readOps(await getPool()), authorized) : null;
  const t = thresholdsFrom(env);
  const check: Check = snapshot
    ? kind === "worker" ? evaluateWorker(snapshot, t) : evaluateBackup(snapshot, t)
    : { status: "degraded", reasons: ["snapshot_unreadable"] };
  // fire and forget: an alert never delays or fails the probe
  void notify(`health/${kind}`, check).catch(() => {});
  // The audit log's daily check has an alert of its own: a broken chain is no reason to call the worker down.
  if (kind === "worker" && snapshot) void notify("health/audit", evaluateAudit(snapshot)).catch(() => {});
  const body: Record<string, unknown> = { status: check.status, check: kind };
  if (authorized) {
    body.reasons = check.reasons;
    if (snapshot) Object.assign(body, { at: snapshot.at }, details(kind, snapshot));
  }
  return Response.json(body, { status: check.status === "degraded" ? 503 : 200, headers: HEADERS });
}
