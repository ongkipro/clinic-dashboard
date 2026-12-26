// Background worker scheduler (DEL-4, OBS-3, T-122, T-126).
// DEL-2 auto-discovered `job` surface (`src/workers/**`).
// Runs ONLY internal database jobs on an unbound least-privilege `clinic_app` pool (TEN-2):
// - Fast loop (default 15 s): domain-event outbox (ledger posting) + queued PR-52 tenant exports. The WhatsApp queue goes out
//   through the Cloud API port only while whatsappSending() (src/lib/sending.ts): all five WHATSAPP_* set. Unset, nothing is claimed.
// - Maintenance loop (default 5 min): PR-52 24h export expiry/purge, HYG-AUDIT-78 orphan-object GC, PR-67 abandoned booking PII purge,
//   internal queue-only CRM reminder / automation scans (zero live provider calls) and the expiry of sealed NIKs; and, on a separate
//   clinic_executor pool (EXECUTOR_DATABASE_URL; skipped when unset), the PR-56 lifecycle executor that applies
//   approved suspension / reactivation / exit requests (HYG-AUDIT-4), the 7-day purge of imported rows, approved server-fee changes and
//   waivers, and the expiry of vendor support sessions (GAPS N14, migration 0208). Vendor invoices, Advice and reminders stay off (DEC-114).
// - Daily loop (default 1 h; SQL scans are idempotent per business day): credential expiry alerts,
//   safety logbook due scan, stock alerts, package expiry settlement, instalment reminders, and CRM follow-up scan.
// Never sends SATUSEHAT, AutoLaris or email requests, and WhatsApp only with the owner's WHATSAPP_* (AGENTS.md, deploy/whatsapp.md).
import { randomUUID } from "node:crypto";
import { renameSync, unlinkSync, writeFileSync } from "node:fs";
import pg from "pg";
import { LIMITS, openAppPool, withoutRows } from "../db/rls/pool";
import { kekRing } from "../lib/keys/runtime";
import { configuredObjects } from "../lib/object-store";
import { auditCopyBucket, parseObjectStoreConfig } from "../lib/object-store/config";
import { whatsappSending } from "../lib/sending";
import { ledgerPostingConsumer } from "../modules/accounting/ledger/posting";
import { runAutomationScan } from "../modules/crm/automation/automation";
import { runFollowupScan, runMemberScan, runReferralThanksScan, runRefillScan } from "../modules/crm/followups/scan";
import { runReminderScan } from "../modules/crm/reminders/reminders";
import { runLeadWaitingScan } from "../modules/crm/leads/scan";
import { runWaitlistScan } from "../modules/scheduling/waitlist/scan";
import { runStockAlertScan } from "../modules/inventory/alerts/alerts";
import { runExitScan } from "../modules/commission/commission";
import { runPaperReminders, runPracticeScan } from "../modules/compliance/papers";
import { runCredentialAlerts } from "../modules/org/licences/licences";
import { runPackageExpiryScan } from "../modules/packages/expiry";
import { purgeExpiredImportBatches } from "../modules/import/db";
import { assertExecutorRole } from "../modules/import/executor";
import { expirePractitionerLookups } from "../modules/integrations/satusehat/satusehat";
import { configuredInboxPort } from "../modules/messaging/cloud/cloud";
import { parseWhatsappConfig } from "../modules/messaging/cloud/config";
import { runOutboundDispatch } from "../modules/messaging/outbound/outbound";
import { runComplaintContactScan } from "../modules/clinical/complaints/followed";
import { runOnlineCheckScan } from "../modules/clinical/online/scan";
import { runRoomTimeScan } from "../modules/treatment/room-time-scan";
import { runNoticesEndScan } from "../modules/notifications/scan";
import { runPrivacyDeadlineScan } from "../modules/privacy/deadlines";
import { runInstalmentReminderScan } from "../modules/packages/schedules/scan";
import { runDueScan } from "../modules/safety/safety";
import { applyApprovedRequests, runBillingDaily } from "../modules/vendor/billing/billing";
import { clearDueDemoApplications } from "../modules/vendor/demo/demo";
import { runLifecycleExecutor } from "../modules/vendor/lifecycle/lifecycle";
import { expireSessions } from "../modules/vendor/support/support";
import { runAuditCheck } from "./audit";
import { clearShortLived } from "./clearing";
import { runExportExpireBatch, runExportWorkerOnce } from "./export";
import { runObjectGc } from "./object-gc";
import { runOutboxBatch } from "./outbox";
import { runPublicBookingPurge } from "./public-booking-purge";
import { runSiteDomains } from "./site-domains";

export type WorkerConfig = {
  workerId: string;
  fastIntervalMs: number;
  maintenanceIntervalMs: number;
  dailyIntervalMs: number;
  maxExportsPerTick: number;
  exportWaitMs: number;
  outboxLimit: number;
  outboxLeaseSeconds: number;
  bookingPurgeGraceMinutes: number;
  heartbeatFile: string | null;
  runOnce: boolean;
};

export type JobPhase = "fast" | "maintenance" | "daily";

export type JobErrorRecord = {
  phase: JobPhase;
  job: string;
  code: string;
};

export type CycleSummary = {
  at: string;
  tick: number;
  ok: boolean;
  fastOk: boolean;
  maintenanceOk: boolean;
  dailyOk: boolean;
  outboxDone: number;
  outboxFailed: number;
  exportsProcessed: number;
  maintenanceRan: boolean;
  dailyRan: boolean;
  errors: JobErrorRecord[];
};

export type HeartbeatPayload = {
  ok: boolean;
  worker: string;
  pid: number;
  at: string;
  tick: number;
  errors: string[];
};

function clampInt(raw: string | undefined, fallback: number, min: number, max: number): number {
  if (raw === undefined || raw.trim() === "") return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(n)));
}

export function parseWorkerConfig(env: Partial<Record<string, string | undefined>> = process.env): WorkerConfig {
  const runOnce = env.WORKER_ONCE === "1";
  const hb = env.WORKER_HEARTBEAT_FILE;
  // One-shot runs never touch the daemon's liveness heartbeat file (even when sharing container env via docker exec).
  const heartbeatFile = runOnce ? null : hb === undefined ? "/tmp/clinic-worker-heartbeat.json" : hb.trim() || null;
  return {
    workerId: (env.WORKER_ID ?? "").trim() || `clinic-worker-${process.pid}`,
    // Clamped to <= 60 s so daemon sleep stays safely inside the 180 s container healthcheck window.
    fastIntervalMs: clampInt(env.WORKER_FAST_INTERVAL_MS, 15_000, 1_000, 60_000),
    maintenanceIntervalMs: clampInt(env.WORKER_MAINTENANCE_INTERVAL_MS, 300_000, 5_000, 3_600_000),
    dailyIntervalMs: clampInt(env.WORKER_DAILY_INTERVAL_MS, 3_600_000, 60_000, 86_400_000),
    maxExportsPerTick: clampInt(env.WORKER_MAX_EXPORTS_PER_TICK, 5, 1, 50),
    exportWaitMs: 60_000, // well inside the 180 s health check
    outboxLimit: clampInt(env.WORKER_OUTBOX_LIMIT, 100, 1, 500),
    outboxLeaseSeconds: clampInt(env.WORKER_OUTBOX_LEASE_SECONDS, 60, 15, 600),
    bookingPurgeGraceMinutes: clampInt(env.WORKER_BOOKING_PURGE_GRACE_MINUTES, 15, 0, 1_440),
    heartbeatFile,
    runOnce,
  };
}

function errorCodeOf(err: unknown): string {
  const pgCode = (err as { code?: unknown })?.code;
  if (typeof pgCode === "string" && /^[A-Z0-9_]{2,32}$/i.test(pgCode)) return pgCode;
  if (err instanceof Error && /^[A-Za-z0-9_]{2,48}$/.test(err.name)) return err.name;
  return "worker_job_failed";
}

async function safeJob<T>(
  workerId: string,
  phase: JobPhase,
  job: string,
  errors: JobErrorRecord[],
  fn: () => Promise<T>,
): Promise<T | null> {
  try {
    return await fn();
  } catch (err) {
    const code = errorCodeOf(err);
    errors.push({ phase, job, code });
    // OBS-1 / SEC-2: IDs and error codes only — never payloads, messages, SQL params, or PII.
    console.error("worker: job failed", { worker: workerId, phase, job, code });
    return null;
  }
}

// A large clinic's export takes many minutes; ledger, reminders and the heartbeat of the others do not wait for it. Past `waitMs` the cycle goes on
// (null) and a later one takes the result. One export at a time per pool; `waitMs` null waits to the end (a one-shot run).
const building = new WeakMap<pg.Pool, ReturnType<typeof runExportWorkerOnce>>();
async function exportBeside(pool: pg.Pool, waitMs: number | null) {
  const run = building.get(pool) ?? runExportWorkerOnce(pool);
  building.set(pool, run);
  run.catch(() => {}); // heard by the cycle that takes the result
  let timer: NodeJS.Timeout | undefined;
  const patience = new Promise<null>((r) => { if (waitMs !== null) timer = setTimeout(() => r(null), waitMs); });
  let done = true;
  try {
    const res = await Promise.race([run, patience]);
    done = res !== null;
    return res;
  } finally {
    clearTimeout(timer);
    if (done) building.delete(pool);
  }
}

export async function runWorkerCycle(
  pool: pg.Pool,
  cfg: WorkerConfig,
  state: {
    tick: number;
    lastMaintenanceAt: number;
    lastDailyAt: number;
    nowMs?: number;
    forceAll?: boolean;
    hold?: Partial<Record<JobPhase, number>>; // not before this time (a phase that keeps failing, runWorkerLoop)
  },
  // The clinic_executor pool (never the clinic_app pool), used by one job at a time; null skips the jobs that need it.
  executor: pg.Pool | null = null,
): Promise<CycleSummary> {
  const nowMs = state.nowMs ?? Date.now();
  const errors: JobErrorRecord[] = [];
  let outboxDone = 0;
  let outboxFailed = 0;
  let exportsProcessed = 0;

  // 1. Fast jobs (every tick): ledger posting outbox + queued tenant exports.
  const outboxRes = await safeJob(cfg.workerId, "fast", "outbox.ledger", errors, () =>
    runOutboxBatch(pool, [ledgerPostingConsumer], {
      worker: cfg.workerId,
      limit: cfg.outboxLimit,
      leaseSeconds: cfg.outboxLeaseSeconds,
    }),
  );
  if (outboxRes) {
    for (const r of outboxRes) {
      outboxDone += r.done;
      outboxFailed += r.failed;
    }
    if (outboxFailed > 0) {
      errors.push({ phase: "fast", job: "outbox.ledger", code: "consumer_failed" });
    }
  }

  await safeJob(cfg.workerId, "fast", "export.build", errors, async () => {
    for (let i = 0; i < cfg.maxExportsPerTick; i++) {
      const res = await exportBeside(pool, cfg.runOnce ? null : cfg.exportWaitMs);
      if (res === null || res.kind === "idle") break;
      exportsProcessed++;
      if (res.kind === "failed") errors.push({ phase: "fast", job: "export.build", code: res.errorCode }); // logged with its ids by the job
    }
  });

  // Queued WhatsApp messages, through the configured port only: the dispatch's default is the mock, which would mark messages sent that nobody
  // received. whatsappSending() is false without the configuration, so the port is there. A failing clinic reaches the heartbeat as tenant_failed.
  await safeJob(cfg.workerId, "fast", "outbound.dispatch", errors, async () => {
    if (whatsappSending()) await runOutboundDispatch(pool, { port: configuredInboxPort()! });
  });

  // The minutes set at Anestesi Topikal are over (0542): told at once, not at the next five minutes.
  await safeJob(cfg.workerId, "fast", "treatment.room_time", errors, () => runRoomTimeScan(pool));

  // 2. Maintenance jobs (default every 5 min): retention purges & internal queue scans.
  //    Timestamp advances ONLY when every maintenance job succeeds (one clinic's failure aside), so failures retry on the next tick.
  const due = (phase: JobPhase, last: number, every: number) =>
    state.forceAll === true || (nowMs >= (state.hold?.[phase] ?? 0) && (last === 0 || nowMs - last >= every));
  const runMaintenance = due("maintenance", state.lastMaintenanceAt, cfg.maintenanceIntervalMs);
  if (runMaintenance) {
    await safeJob(cfg.workerId, "maintenance", "export.expire", errors, () => runExportExpireBatch(pool, { limit: 50 }));
    // HYG-AUDIT-78: bounded orphan-object GC (no-op without OBJECT_STORE_*); it logs and backs off on failure and never throws.
    await safeJob(cfg.workerId, "maintenance", "objects.gc", errors, () => runObjectGc(pool));
    await safeJob(cfg.workerId, "maintenance", "public_booking.purge", errors, () =>
      runPublicBookingPurge(pool, { graceMinutes: cfg.bookingPurgeGraceMinutes }),
    );
    // DOM-4 to DOM-6 (0426): own domains of clinics; nothing with SITE_DOMAIN_ADAPTER=off, one name's failure is counted, not thrown.
    await safeJob(cfg.workerId, "maintenance", "site.domains", errors, () => runSiteDomains(pool));
    await safeJob(cfg.workerId, "maintenance", "crm.reminders", errors, () => runReminderScan(pool));
    await safeJob(cfg.workerId, "maintenance", "crm.lead_waiting", errors, () => runLeadWaitingScan(pool)); // a new lead waits longer than SET-20 (0577)
    await safeJob(cfg.workerId, "maintenance", "scheduling.waitlist", errors, () => runWaitlistScan(pool)); // a place nobody answered for goes to the next
    await safeJob(cfg.workerId, "maintenance", "clinical.online_checks", errors, () => runOnlineCheckScan(pool)); // a sign of danger is called within 15 minutes
    await safeJob(cfg.workerId, "maintenance", "privacy.deadlines", errors, () => runPrivacyDeadlineScan(pool)); // 72 hours for a data request and a breach (0553)
    await safeJob(cfg.workerId, "maintenance", "crm.automation", errors, () => runAutomationScan(pool));
    await safeJob(cfg.workerId, "maintenance", "satusehat.lookup_expiry", errors, () => expirePractitionerLookups(pool));
    if (executor) {
      await safeJob(cfg.workerId, "maintenance", "import.purge", errors, () => purgeExpiredImportBatches(executor));
      await safeJob(cfg.workerId, "maintenance", "vendor.support_expiry", errors, () => expireSessions(executor));
      await safeJob(cfg.workerId, "maintenance", "vendor.billing_apply", errors, () => applyApprovedRequests(executor));
      // A per-request failure is logged by the job (request id + code) and retried next maintenance cycle; it is not a phase error,
      // so one persistently failing request never makes the whole maintenance phase re-run every fast tick (review W4 F3).
      await safeJob(cfg.workerId, "maintenance", "vendor.lifecycle", errors, () => runLifecycleExecutor(executor));
    }
  }

  // 3. Daily idempotent scans (default every 1 h): credentials, safety logbooks, packages, instalments, follow-ups.
  //    Timestamp advances ONLY when every daily scan succeeds (one clinic's failure aside), so failures retry on the next tick.
  const runDaily = due("daily", state.lastDailyAt, cfg.dailyIntervalMs);
  if (runDaily) {
    await safeJob(cfg.workerId, "daily", "org.credentials", errors, () => runCredentialAlerts(pool));
    await safeJob(cfg.workerId, "daily", "compliance.papers", errors, () => runPaperReminders(pool));
    await safeJob(cfg.workerId, "daily", "compliance.practice", errors, () => runPracticeScan(pool));
    await safeJob(cfg.workerId, "daily", "safety.logbook", errors, () => runDueScan(pool));
    await safeJob(cfg.workerId, "daily", "inventory.stock_alerts", errors, () => runStockAlertScan(pool));
    await safeJob(cfg.workerId, "daily", "packages.expiry", errors, () => runPackageExpiryScan(pool));
    await safeJob(cfg.workerId, "daily", "packages.instalments", errors, () => runInstalmentReminderScan(pool));
    await safeJob(cfg.workerId, "daily", "crm.followups", errors, () => runFollowupScan(pool));
    await safeJob(cfg.workerId, "daily", "crm.refill", errors, () => runRefillScan(pool));
    await safeJob(cfg.workerId, "daily", "crm.members", errors, () => runMemberScan(pool));
    await safeJob(cfg.workerId, "daily", "crm.friends", errors, () => runReferralThanksScan(pool));
    await safeJob(cfg.workerId, "daily", "clinical.complaint_contacts", errors, () => runComplaintContactScan(pool));
    await safeJob(cfg.workerId, "daily", "notifications.end", errors, () => runNoticesEndScan(pool)); // after the scans that raise: what ended by the calendar (0578)
    await safeJob(cfg.workerId, "daily", "commission.exit", errors, () => runExitScan(pool));
    if (executor) await safeJob(cfg.workerId, "daily", "vendor.billing_daily", errors, () => runBillingDaily(executor)); // later server-fee bills, reminders, recovery (0331)
    if (executor) {
      // Both once a day whatever the interval: the check asks which clinics are due today, the clearing finds nothing the second time.
      await safeJob(cfg.workerId, "daily", "audit.check", errors, () => runAuditCheck(executor));
      await safeJob(cfg.workerId, "daily", "rows.clearing", errors, () => clearShortLived(executor));
    }
    await safeJob(cfg.workerId, "daily", "vendor.demo_clearing", errors, () => clearDueDemoApplications(pool)); // off until a rule is in force (0264)
  }

  const fastOk = !errors.some((e) => e.phase === "fast");
  // HYG-AUDIT-118: the scans run per clinic; a clinic whose scan failed (tenant_failed, logged with its id) keeps the cycle not ok, but the phase
  // is done for the others: it runs again at its normal interval, not every fast tick.
  const maintenanceOk = !errors.some((e) => e.phase === "maintenance" && e.code !== "tenant_failed");
  const dailyOk = !errors.some((e) => e.phase === "daily" && e.code !== "tenant_failed");
  if (runMaintenance && maintenanceOk) state.lastMaintenanceAt = nowMs;
  if (runDaily && dailyOk) state.lastDailyAt = nowMs;

  state.tick += 1;
  const ok = errors.length === 0;
  return {
    at: new Date(nowMs).toISOString(),
    tick: state.tick,
    ok,
    fastOk,
    maintenanceOk,
    dailyOk,
    outboxDone,
    outboxFailed,
    exportsProcessed,
    maintenanceRan: runMaintenance,
    dailyRan: runDaily,
    errors,
  };
}

export function clearHeartbeat(filePath: string | null): void {
  if (!filePath) return;
  try {
    unlinkSync(filePath);
  } catch (err) {
    if ((err as { code?: string })?.code !== "ENOENT") {
      console.error("worker: heartbeat clear failed", { code: errorCodeOf(err) });
    }
  }
}

export function writeHeartbeat(filePath: string, payload: HeartbeatPayload): void {
  const tmp = `${filePath}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(payload)}\n`, { encoding: "utf8", mode: 0o600 });
  renameSync(tmp, filePath);
}

export async function beatDatabase(pool: pg.Pool, workerId: string, summary: CycleSummary): Promise<boolean> {
  try {
    await pool.query("select ops_worker_beat($1, $2, $3, $4)", [workerId, summary.tick, summary.ok, summary.errors.length]);
    return true;
  } catch (err) {
    console.error("worker: database heartbeat failed", { worker: workerId, code: errorCodeOf(err) });
    return false;
  }
}

export async function runWorkerLoop(
  pool: pg.Pool,
  cfg: WorkerConfig,
  opts: { signal?: AbortSignal; onCycle?: (summary: CycleSummary) => void; executor?: pg.Pool | null } = {},
): Promise<CycleSummary | null> {
  // Invalidate any stale heartbeat persisted from an earlier container incarnation before the first cycle completes.
  clearHeartbeat(cfg.heartbeatFile);

  const state = { tick: 0, lastMaintenanceAt: 0, lastDailyAt: 0 };
  let failedJobs: JobErrorRecord[] = []; // the errors of each slow phase's last run (below)
  // A phase that failed runs again at the next tick, then after 2, 4, 8 … ticks, never later than its own interval: one broken job must not make
  // the other nine run every few seconds.
  const fails = { maintenance: 0, daily: 0 };
  const hold: Partial<Record<JobPhase, number>> = {};
  const settle = (phase: "maintenance" | "daily", ran: boolean, ok: boolean, every: number) => {
    if (!ran) return;
    fails[phase] = ok ? 0 : fails[phase] + 1;
    hold[phase] = fails[phase] < 2 ? 0 : Date.now() + Math.min(every, cfg.fastIntervalMs * 2 ** Math.min(fails[phase] - 1, 16));
  };
  let lastSummary: CycleSummary | null = null;
  const sleep = (ms: number) =>
    new Promise<void>((resolve) => {
      if (opts.signal?.aborted) return resolve();
      const onAbort = () => {
        clearTimeout(t);
        resolve();
      };
      const t = setTimeout(() => {
        opts.signal?.removeEventListener("abort", onAbort);
        resolve();
      }, ms);
      opts.signal?.addEventListener("abort", onAbort, { once: true });
    });

  while (!opts.signal?.aborted) {
    const summary = await runWorkerCycle(pool, cfg, { ...state, hold, forceAll: cfg.runOnce }, opts.executor ?? null);
    lastSummary = summary;
    state.tick = summary.tick;
    if (summary.maintenanceRan && summary.maintenanceOk) state.lastMaintenanceAt = Date.parse(summary.at);
    if (summary.dailyRan && summary.dailyOk) state.lastDailyAt = Date.parse(summary.at);
    settle("maintenance", summary.maintenanceRan, summary.maintenanceOk, cfg.maintenanceIntervalMs);
    settle("daily", summary.dailyRan, summary.dailyOk, cfg.dailyIntervalMs);

    // Liveness heartbeat is only for long-running daemon mode; one-shot runs report via exit code + stdout summary.
    // Use publication wall-clock time (after cycle completes) so a long successful cycle never publishes an expired timestamp.
    if (!cfg.runOnce && cfg.heartbeatFile) {
      try {
        writeHeartbeat(cfg.heartbeatFile, {
          ok: summary.ok,
          worker: cfg.workerId,
          pid: process.pid,
          at: new Date().toISOString(),
          tick: summary.tick,
          errors: summary.errors.map((e) => `${e.job}:${e.code}`),
        });
      } catch (err) {
        console.error("worker: heartbeat write failed", { worker: cfg.workerId, code: errorCodeOf(err) });
      }
      // GAP-04: the same beat in the database, so the app's /api/health/worker and the vendor health page can see it (the file above
      // lives in this container only). A failure is logged and never stops the loop.
      // A failed maintenance or daily job stands until that phase runs again: else the clean cycles in between would end failing_since
      // every time and the probe would never say worker_job_errors. The file above stays per cycle: one clinic never makes the container unhealthy
      // for good, which would also hold up a deployment.
      const ranNow = (e: JobErrorRecord) => (e.phase === "maintenance" ? summary.maintenanceRan : summary.dailyRan);
      const standing = failedJobs.filter((e) => !ranNow(e));
      failedJobs = [...standing, ...summary.errors.filter((e) => e.phase !== "fast")];
      await beatDatabase(pool, cfg.workerId, { ...summary, ok: summary.ok && !standing.length, errors: [...summary.errors, ...standing] });
    }

    opts.onCycle?.(summary);

    if (cfg.runOnce) {
      if (!summary.ok) {
        throw new Error("worker_once_failed");
      }
      return summary;
    }
    await sleep(cfg.fastIntervalMs);
  }
  return lastSummary;
}

// Startup checks, before any pool or job: KEK custody (ARCH-7) and the object store's all-or-nothing OBJECT_STORE_* rule, the same
// rule src/instrumentation.ts applies to the app (HYG-AUDIT-53). A partial set or a store without KEK_FILE stops the worker (the
// error names variables only, never values) instead of failing export.build / export.expire on every tick.
export function assertWorkerStartup(env: Partial<Record<string, string | undefined>> = process.env): void {
  kekRing();
  parseObjectStoreConfig(env);
  auditCopyBucket(env);
  parseWhatsappConfig(env); // a partial WHATSAPP_* set would stop the queue on every tick
  if (env === process.env) configuredObjects();
}

async function main(): Promise<void> {
  const cfg = parseWorkerConfig(process.env);
  // Clear any leftover heartbeat from a prior container restart BEFORE config/KEK/DB startup so
  // healthchecks never falsely treat a wedged restart as healthy.
  clearHeartbeat(cfg.heartbeatFile);

  const url = process.env.APP_DATABASE_URL;
  if (!url) {
    throw new Error("APP_DATABASE_URL is required for worker");
  }
  // Fail fast if KEK_FILE is configured with broken custody/permissions (ARCH-7) or OBJECT_STORE_* is partial (HYG-AUDIT-53).
  assertWorkerStartup();
  const pool = await openAppPool({ connectionString: url, max: 4 });
  // HYG-AUDIT-4, N14: the executor jobs run on a clinic_executor login (configuration, ARCH-9), checked before first use. Staging and
  // production compose always pass it (roles.sh creates the login, HYG-AUDIT-77); without EXECUTOR_DATABASE_URL (local runs) the jobs
  // are skipped (logged once); a misconfigured login is fatal, as a wrong APP_DATABASE_URL is.
  let executor: pg.Pool | null = null;
  const executorUrl = process.env.EXECUTOR_DATABASE_URL?.trim(); // whitespace-only counts as unset (final W4 review I1)
  if (executorUrl) {
    // lazy: runLifecycleExecutor holds 2 connections per request (the advisory-lock connection + the apply transaction); keep max >= 2
    // and do not share this pool with another concurrent job, or the apply waits forever on connect(). Upgrade: xact lock in one tx.
    executor = withoutRows(new pg.Pool({ ...LIMITS, connectionString: executorUrl, max: 2 }));
    executor.on("error", (e) => console.error("worker: executor idle client error", { code: errorCodeOf(e) }));
    try {
      await assertExecutorRole(executor);
    } catch (e) {
      await executor.end();
      await pool.end();
      throw e;
    }
  } else {
    console.log(JSON.stringify({ event: "worker_lifecycle_executor_disabled", worker: cfg.workerId, reason: "EXECUTOR_DATABASE_URL unset" }));
  }
  const ac = new AbortController();
  const stop = () => ac.abort();
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);

  console.log(
    JSON.stringify({
      event: "worker_started",
      worker: cfg.workerId,
      fastIntervalMs: cfg.fastIntervalMs,
      maintenanceIntervalMs: cfg.maintenanceIntervalMs,
      dailyIntervalMs: cfg.dailyIntervalMs,
      runOnce: cfg.runOnce,
    }),
  );

  try {
    await runWorkerLoop(pool, cfg, {
      signal: ac.signal,
      executor,
      onCycle: cfg.runOnce
        ? (summary) => {
            console.log(
              JSON.stringify({
                event: "worker_once_done",
                worker: cfg.workerId,
                tick: summary.tick,
                ok: summary.ok,
                outboxDone: summary.outboxDone,
                outboxFailed: summary.outboxFailed,
                exportsProcessed: summary.exportsProcessed,
                errors: summary.errors.map((e) => `${e.job}:${e.code}`),
              }),
            );
          }
        : undefined,
    });
  } finally {
    process.off("SIGTERM", stop);
    process.off("SIGINT", stop);
    clearHeartbeat(cfg.heartbeatFile);
    await pool.end();
    await executor?.end();
    console.log(JSON.stringify({ event: "worker_stopped", worker: cfg.workerId }));
  }
}

// Run when invoked directly via `node .../workers/runner.js` (CommonJS built target or direct CLI).
if (typeof require !== "undefined" && typeof module !== "undefined" && require.main === module) {
  main().catch((err) => {
    console.error("worker: fatal", { code: errorCodeOf(err) });
    process.exitCode = 1;
  });
}
