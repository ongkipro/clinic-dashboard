// Platform probe logic (GAP-04, OBS-2/OBS-3/OBS-4, DR-1), pure: no database, no Next.js (tests/observability/ops.test.ts).
// projectOps keeps an explicit allowlist of the keys ops_health_snapshot (drizzle/0180, `audit` since 0459) returns, plus the archiver's statistics
// reset both readers add (probe.ts OPS_SQL, src/app/vendor/kesehatan/data.ts: every role may read pg_stat_archiver), so a reader that returned
// more renders none of it. evaluate* turn a snapshot into ok/degraded plus reason codes against configured thresholds.
import { createHash, timingSafeEqual } from "node:crypto";

type Env = Partial<Record<string, string | undefined>>;

export type OpsSnapshot = {
  at: string;
  worker: { workers: number; lastBeatAt: string | null; beatAgeSeconds: number | null; ok: boolean | null; tick: number | null; errorCount: number | null; failingSeconds: number | null };
  outbox: { pending: number; oldestPendingSeconds: number | null; deadLetter: number };
  backup: { lastAt: string | null; ageSeconds: number | null; walReadable: boolean; walArchivedAt: string | null; walFailedAt: string | null; walStatsResetAt: string | null };
  // the audit log's daily check and copy: the oldest of all clinics; null before the first
  audit: { clinics: number; broken: number; checkedAt: string | null; checkAgeSeconds: number | null; copiedAt: string | null; copyAgeSeconds: number | null };
};

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const int = (v: unknown): number | null => (typeof v === "number" && Number.isSafeInteger(v) ? v : null);
const nat = (v: unknown): number | null => (int(v) !== null && (v as number) >= 0 ? (v as number) : null);
const iso = (v: unknown): string | null => (typeof v === "string" && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : null);

export function projectOps(raw: unknown): OpsSnapshot | null {
  const r = obj(raw);
  const at = iso(r.at);
  if (!at) return null;
  const w = obj(r.worker);
  const o = obj(r.outbox);
  const b = obj(r.backup);
  const a = obj(r.audit);
  const walReadable = b.wal_readable === true;
  return {
    at,
    worker: {
      workers: nat(w.workers) ?? 0,
      lastBeatAt: iso(w.last_beat_at),
      // a beat slightly in the future (clock skew) counts as fresh, never as a negative age
      beatAgeSeconds: int(w.beat_age_seconds) === null ? null : Math.max(0, w.beat_age_seconds as number),
      ok: typeof w.ok === "boolean" ? w.ok : null,
      tick: nat(w.tick),
      errorCount: nat(w.error_count),
      failingSeconds: nat(w.failing_seconds),
    },
    outbox: { pending: nat(o.pending) ?? 0, oldestPendingSeconds: nat(o.oldest_pending_seconds), deadLetter: nat(o.dead_letter) ?? 0 },
    backup: {
      lastAt: iso(b.last_at),
      ageSeconds: nat(b.age_seconds),
      walReadable,
      walArchivedAt: walReadable ? iso(b.wal_archived_at) : null,
      walFailedAt: walReadable ? iso(b.wal_failed_at) : null,
      walStatsResetAt: walReadable ? iso(b.wal_stats_reset_at) : null,
    },
    audit: {
      clinics: nat(a.clinics) ?? 0, broken: nat(a.broken) ?? 0, checkedAt: iso(a.checked_at), checkAgeSeconds: nat(a.check_age_seconds),
      copiedAt: iso(a.copied_at), copyAgeSeconds: nat(a.copy_age_seconds),
    },
  };
}

// ── thresholds (OBS-4 defaults; each one configurable) ────────────────────────────────────────────────────────────────────────
export type Thresholds = { workerStaleSeconds: number; workerFailingSeconds: number; outboxBacklogSeconds: number; backupMaxAgeSeconds: number | null };
const positive = (raw: string | undefined, fallback: number | null): number | null => {
  if (raw === undefined || raw.trim() === "") return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
};
export function thresholdsFrom(env: Env = process.env): Thresholds {
  const hours = positive(env.OPS_BACKUP_MAX_AGE_HOURS, null);
  return {
    workerStaleSeconds: positive(env.OPS_WORKER_STALE_SECONDS, 300)!, // OBS-4: heartbeat stale > 5 min
    // review W20 m3: one failed cycle (a transient provider error) is not an outage; failing cycles for longer than this are
    workerFailingSeconds: positive(env.OPS_WORKER_FAILING_SECONDS, 300)!,
    outboxBacklogSeconds: positive(env.OPS_OUTBOX_BACKLOG_SECONDS, 900)!, // OBS-4: backlog > 15 min
    // OBS-4 "backup missing > 26 h" is the production value (deploy/staging/README.md, OBSERVABILITY.md); unset = no backup job on this host, so not evaluated.
    backupMaxAgeSeconds: hours === null ? null : hours * 3600,
  };
}

export type Check = { status: "ok" | "degraded" | "off"; reasons: string[] };

export function evaluateWorker(s: OpsSnapshot, t: Thresholds): Check {
  const reasons: string[] = [];
  const w = s.worker;
  if (w.beatAgeSeconds === null) reasons.push("worker_never_seen");
  else if (w.beatAgeSeconds > t.workerStaleSeconds) reasons.push("worker_stale");
  else if (w.ok === false && (w.failingSeconds === null || w.failingSeconds > t.workerFailingSeconds)) reasons.push("worker_job_errors");
  if (s.outbox.oldestPendingSeconds !== null && s.outbox.oldestPendingSeconds > t.outboxBacklogSeconds) reasons.push("outbox_backlog");
  if (s.outbox.deadLetter > 0) reasons.push("outbox_dead_letter");
  return { status: reasons.length ? "degraded" : "ok", reasons };
}

export function evaluateBackup(s: OpsSnapshot, t: Thresholds): Check {
  if (t.backupMaxAgeSeconds === null) return { status: "off", reasons: [] };
  const reasons: string[] = [];
  const b = s.backup;
  if (b.ageSeconds === null) reasons.push("backup_missing");
  else if (b.ageSeconds > t.backupMaxAgeSeconds) reasons.push("backup_stale");
  // RPO signal (DR-1): the archiver's last failure is newer than its last success.
  if (b.walFailedAt && (!b.walArchivedAt || Date.parse(b.walFailedAt) > Date.parse(b.walArchivedAt))) reasons.push("wal_archive_failing");
  // HYG-AUDIT-119: archiving recovered, but with archive-push-queue-max pgBackRest drops queued WAL and reports success, so the
  // off-server copy may have a gap that only a backup finished after the failure closes (deploy/object-storage.md). "Finished" is enough:
  // pgBackRest checks every WAL segment from a backup's start to its stop in the repository (archive-check, on by default), so a backup
  // that itself lost a segment fails and backup.sh never records it. Crash recovery empties pg_stat_archiver, a failure included, and
  // moves its stats_reset: a reset after the last backup counts as a failure too.
  // WAL dropped while the bucket is healthy (written faster than it is archived) is a failure here too: the archive command fails once for each
  // dropped file (ops/pgbackrest/pgbackrest-archive-push.sh).
  // lazy: pg_stat_archiver cannot tell a drop from a short outage, so any failure asks for a new backup.
  else if (b.lastAt && [b.walFailedAt, b.walStatsResetAt].some((t) => t && Date.parse(t) >= Date.parse(b.lastAt!))) reasons.push("wal_gap_possible");
  return { status: reasons.length ? "degraded" : "ok", reasons };
}

// The audit log (SEC-5): checked and, with a bucket, copied once a day (src/workers/audit.ts). "off" until the first check (a run without the
// executor login checks nothing). Two days leave room for one failed night.
const AUDIT_MAX_AGE_SECONDS = 48 * 3600;
export function evaluateAudit(s: OpsSnapshot): Check {
  const a = s.audit;
  if (a.checkAgeSeconds === null) return { status: "off", reasons: [] };
  const reasons: string[] = [];
  if (a.broken > 0) reasons.push("audit_chain_broken");
  if (a.checkAgeSeconds > AUDIT_MAX_AGE_SECONDS) reasons.push("audit_check_stale");
  if (a.copyAgeSeconds !== null && a.copyAgeSeconds > AUDIT_MAX_AGE_SECONDS) reasons.push("audit_copy_stale");
  return { status: reasons.length ? "degraded" : "ok", reasons };
}

// ── probe token: details only to a caller presenting HEALTH_PROBE_TOKEN as a Bearer token ────────────────────────────────────────
// Unset or shorter than 32 characters = details off for everyone. Both sides are hashed first so the comparison is constant time and
// length independent.
export const MIN_TOKEN_LENGTH = 32;
const digest = (s: string) => createHash("sha256").update(s, "utf8").digest();
export function probeAuthorized(authorization: string | null, env: Env = process.env): boolean {
  const want = env.HEALTH_PROBE_TOKEN?.trim() ?? "";
  if (want.length < MIN_TOKEN_LENGTH || !authorization) return false;
  const m = /^Bearer (\S+)$/.exec(authorization.trim());
  if (!m) return false;
  return timingSafeEqual(digest(m[1]), digest(want));
}
