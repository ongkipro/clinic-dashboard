// Konsol Vendor › Kesehatan Platform data (UX-45, PR-62; T-118). One call: vendor_console_health(token, ip) as clinic_vendor (no table
// privilege), behind vendor_guard for platform_owner and support with the authority re-check (HYG-008b) — through the shared console
// `call`, which logs a re-check refusal in its own transaction. The reader returns aggregates only; the page projects them (model.ts).
import "server-only";
import { evaluateAudit, evaluateBackup, evaluateWorker, projectOps, thresholdsFrom } from "../../../lib/observability/ops";
import { call, type ConsoleCall, type Result } from "../../../modules/vendor/tenants/tenants";
import { vendorPool } from "../_lib/server";
import type { OpsInput } from "./model";

// The archiver's statistics reset is added to `ops` as /api/health/backup does (probe.ts OPS_SQL); a refusal has no `ops` and stays as it is.
const HEALTH_SQL = `select jsonb_set(h.r, '{ops,backup,wal_stats_reset_at}', coalesce(to_jsonb(a.stats_reset), 'null'::jsonb)) as r
  from (select vendor_console_health($1, $2) as r) h, pg_catalog.pg_stat_archiver a`;
export const readHealth = async (c: ConsoleCall): Promise<Result<Record<string, unknown>>> =>
  call<Record<string, unknown>>(await vendorPool(), HEALTH_SQL, [c.token, c.ip], { tenant: null });

// GAP-04: platform-wide worker heartbeat and backup figures arrive inside the guarded reader as `ops` (ops_health_snapshot, drizzle/0180;
// counts and instants only), projected by allowlist and evaluated with the thresholds of /api/health/*, except that here a
// backup is always expected: without OPS_BACKUP_MAX_AGE_HOURS the limit is the 26 hours of OBS-4, as in vendor_home_queue (0606, console-17).
export function opsView(raw: unknown): OpsInput {
  const snapshot = projectOps(raw);
  if (!snapshot) return null;
  const env = thresholdsFrom(process.env);
  const t = { ...env, backupMaxAgeSeconds: env.backupMaxAgeSeconds ?? 26 * 3600 };
  return { snapshot, worker: evaluateWorker(snapshot, t), backup: evaluateBackup(snapshot, t), audit: evaluateAudit(snapshot) };
}
