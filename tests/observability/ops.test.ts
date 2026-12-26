// GAP-04 pure checks: probe status logic (OBS-4 thresholds, configurable), the probe-token gate, the snapshot allowlist (nothing but
// counts, ages and instants survive projection), and the alert notifier's off / dedupe / recovery / rate limit / failure rules against a
// stub fetch and a local loopback HTTP stub (no external call).
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, it } from "vitest";
import { alertConfig, createNotifier } from "../../src/lib/observability/alert";
import { evaluateBackup, evaluateWorker, probeAuthorized, projectOps, thresholdsFrom } from "../../src/lib/observability/ops";

const TENANT = "0190a8c2-0000-7000-8000-00000000aaaa";
const raw = (over: Record<string, unknown> = {}) => ({
  at: "2026-12-05T03:00:00Z",
  worker: { workers: 1, last_beat_at: "2026-12-05T02:59:30Z", beat_age_seconds: 30, ok: true, tick: 12, error_count: 0, worker_id: "secret-host-name", tenant_id: TENANT },
  outbox: { pending: 2, oldest_pending_seconds: 60, dead_letter: 0, tenants: [TENANT], payload: "Pasien Budi" },
  backup: { last_at: "2026-12-04T20:00:00Z", age_seconds: 7 * 3600, wal_readable: true, wal_archived_at: "2026-12-05T02:58:00Z", wal_failed_at: null },
  audit: { clinics: 3, broken: 0, checked_at: "2026-12-05T01:00:00Z", check_age_seconds: 7200, copied_at: null, copy_age_seconds: null, tenants: [TENANT] },
  tenants: [{ id: TENANT }],
  ...over,
});
const snap = (over: Record<string, unknown> = {}) => projectOps(raw(over))!;
const T = thresholdsFrom({ OPS_BACKUP_MAX_AGE_HOURS: "26" });

describe("projectOps allowlist", () => {
  it("keeps only counts, ages and instants; tenant ids, worker names and payloads never survive", () => {
    const s = snap();
    expect(JSON.stringify(s)).not.toMatch(new RegExp(`${TENANT}|secret-host-name|Pasien|tenant`));
    expect(Object.keys(s).sort()).toEqual(["at", "audit", "backup", "outbox", "worker"]);
    expect(Object.keys(s.audit).sort()).toEqual(["broken", "checkAgeSeconds", "checkedAt", "clinics", "copiedAt", "copyAgeSeconds"]);
    expect(Object.keys(s.worker).sort()).toEqual(["beatAgeSeconds", "errorCount", "failingSeconds", "lastBeatAt", "ok", "tick", "workers"]);
  });
  it("an unreadable snapshot is null; a malformed number is null, never 0", () => {
    expect(projectOps(null)).toBeNull();
    expect(projectOps({ at: "nope" })).toBeNull();
    const s = snap({ worker: { beat_age_seconds: "30", ok: "yes" } });
    expect(s.worker.beatAgeSeconds).toBeNull();
    expect(s.worker.ok).toBeNull();
  });
  it("WAL instants are dropped while archive_mode is off", () => {
    expect(snap({ backup: { wal_readable: false, wal_archived_at: "2026-12-05T02:58:00Z" } }).backup.walArchivedAt).toBeNull();
  });
});

describe("thresholds (OBS-4 defaults, configurable)", () => {
  it("defaults: heartbeat 5 min, backlog 15 min, backup check off", () => {
    expect(thresholdsFrom({})).toEqual({ workerStaleSeconds: 300, workerFailingSeconds: 300, outboxBacklogSeconds: 900, backupMaxAgeSeconds: null });
  });
  it("reads configuration; garbage falls back", () => {
    expect(thresholdsFrom({ OPS_WORKER_STALE_SECONDS: "120", OPS_OUTBOX_BACKLOG_SECONDS: "60", OPS_BACKUP_MAX_AGE_HOURS: "26" }))
      .toEqual({ workerStaleSeconds: 120, workerFailingSeconds: 300, outboxBacklogSeconds: 60, backupMaxAgeSeconds: 26 * 3600 });
    expect(thresholdsFrom({ OPS_WORKER_STALE_SECONDS: "-1", OPS_BACKUP_MAX_AGE_HOURS: "x" }).workerStaleSeconds).toBe(300);
  });
});

describe("worker probe status", () => {
  it("ok when the beat is fresh, the last cycle ok and the backlog young", () => {
    expect(evaluateWorker(snap(), T)).toEqual({ status: "ok", reasons: [] });
  });
  it.each([
    [{ worker: { workers: 0, last_beat_at: null, beat_age_seconds: null } }, ["worker_never_seen"]],
    [{ worker: { last_beat_at: "2026-12-05T02:50:00Z", beat_age_seconds: 301, ok: true } }, ["worker_stale"]],
    [{ worker: { last_beat_at: "2026-12-05T02:59:30Z", beat_age_seconds: 30, ok: false, failing_seconds: 301 } }, ["worker_job_errors"]],
    [{ outbox: { pending: 5, oldest_pending_seconds: 901, dead_letter: 0 } }, ["outbox_backlog"]],
    [{ outbox: { pending: 0, oldest_pending_seconds: null, dead_letter: 1 } }, ["outbox_dead_letter"]],
  ])("degraded: %j", (over, reasons) => {
    expect(evaluateWorker(snap(over), T)).toEqual({ status: "degraded", reasons });
  });
  it("a run of failed cycles shorter than OPS_WORKER_FAILING_SECONDS is not an outage (no flapping on one transient error)", () => {
    expect(evaluateWorker(snap({ worker: { last_beat_at: "2026-12-05T02:59:30Z", beat_age_seconds: 30, ok: false, failing_seconds: 15 } }), T).status).toBe("ok");
  });
  it("the boundary itself is still ok (strictly older than the threshold degrades)", () => {
    expect(evaluateWorker(snap({ worker: { last_beat_at: "2026-12-05T02:55:00Z", beat_age_seconds: 300, ok: true }, outbox: { pending: 1, oldest_pending_seconds: 900, dead_letter: 0 } }), T).status).toBe("ok");
  });
});

describe("backup probe status", () => {
  it("off while OPS_BACKUP_MAX_AGE_HOURS is unset (no backup job on this host)", () => {
    expect(evaluateBackup(snap({ backup: {} }), thresholdsFrom({}))).toEqual({ status: "off", reasons: [] });
  });
  it("ok within the configured age; missing and stale degrade", () => {
    expect(evaluateBackup(snap(), T)).toEqual({ status: "ok", reasons: [] });
    expect(evaluateBackup(snap({ backup: { wal_readable: false } }), T)).toEqual({ status: "degraded", reasons: ["backup_missing"] });
    expect(evaluateBackup(snap({ backup: { last_at: "2026-12-03T00:00:00Z", age_seconds: 26 * 3600 + 1 } }), T)).toEqual({ status: "degraded", reasons: ["backup_stale"] });
  });
  const wal = (failed: string | null, lastAt: string | null = "2026-12-04T20:00:00Z") => ({
    backup: { last_at: lastAt, age_seconds: lastAt && 3600, wal_readable: true, wal_archived_at: "2026-12-05T02:00:00Z", wal_failed_at: failed },
  });
  it("a WAL archive failure newer than the last success degrades (RPO, DR-1); one older than the last backup does not", () => {
    expect(evaluateBackup(snap(wal("2026-12-05T02:30:00Z")), T).reasons).toEqual(["wal_archive_failing"]);
    expect(evaluateBackup(snap(wal("2026-12-04T19:30:00Z")), T)).toEqual({ status: "ok", reasons: [] });
  });
  // HYG-AUDIT-119: archive-push-queue-max drops queued WAL and reports success, so "archiving works again" does not close the gap.
  it("after archiving recovers it stays degraded until an off-server backup finishes later than the failure", () => {
    expect(evaluateBackup(snap(wal("2026-12-05T01:30:00Z")), T)).toEqual({ status: "degraded", reasons: ["wal_gap_possible"] });
    expect(evaluateBackup(snap(wal("2026-12-05T01:30:00Z", "2026-12-05T01:30:00Z")), T).reasons).toEqual(["wal_gap_possible"]); // same instant: not later
    expect(evaluateBackup(snap(wal("2026-12-05T01:30:00Z", "2026-12-05T01:45:00Z")), T)).toEqual({ status: "ok", reasons: [] });
    expect(evaluateBackup(snap(wal("2026-12-05T01:30:00Z", null)), T).reasons).toEqual(["backup_missing"]); // already says what to do
    expect(evaluateBackup(snap(wal(null)), T).status).toBe("ok");
  });
  // Crash recovery empties pg_stat_archiver and moves its stats_reset: an earlier failure is forgotten, so the reset itself asks for a backup.
  it("archiver statistics reset at or after the last backup degrade it: an unclean restart may hide a gap", () => {
    const reset = (at: string | null, over: object = {}) => ({ backup: { ...wal(null).backup, wal_stats_reset_at: at, ...over } });
    expect(evaluateBackup(snap(reset("2026-12-05T01:30:00Z")), T)).toEqual({ status: "degraded", reasons: ["wal_gap_possible"] });
    expect(evaluateBackup(snap(reset("2026-12-05T01:30:00Z", { wal_archived_at: null })), T).reasons).toEqual(["wal_gap_possible"]); // nothing archived since
    expect(evaluateBackup(snap(reset("2026-12-04T20:00:00Z")), T).reasons).toEqual(["wal_gap_possible"]); // same instant: not later
    expect(evaluateBackup(snap(reset("2026-12-04T19:59:00Z")), T)).toEqual({ status: "ok", reasons: [] });
    expect(evaluateBackup(snap(reset("2026-12-05T01:30:00Z", { wal_failed_at: "2026-12-05T02:30:00Z" })), T).reasons).toEqual(["wal_archive_failing"]);
    expect(evaluateBackup(snap(reset("2026-12-05T01:30:00Z", { wal_readable: false })), T).status).toBe("ok"); // archiving off: no WAL figures
    expect(evaluateBackup(snap(reset(null)), T).status).toBe("ok");
  });
});

describe("probe token gate", () => {
  const token = "t".repeat(40);
  it("no configured token, a short one, no header, a wrong scheme or a wrong token: no details", () => {
    expect(probeAuthorized(`Bearer ${token}`, {})).toBe(false);
    expect(probeAuthorized("Bearer short", { HEALTH_PROBE_TOKEN: "short" })).toBe(false);
    expect(probeAuthorized(null, { HEALTH_PROBE_TOKEN: token })).toBe(false);
    expect(probeAuthorized(token, { HEALTH_PROBE_TOKEN: token })).toBe(false);
    expect(probeAuthorized(`Basic ${token}`, { HEALTH_PROBE_TOKEN: token })).toBe(false);
    expect(probeAuthorized(`Bearer ${token}x`, { HEALTH_PROBE_TOKEN: token })).toBe(false);
  });
  it("the configured Bearer token: details", () => {
    expect(probeAuthorized(`Bearer ${token}`, { HEALTH_PROBE_TOKEN: token })).toBe(true);
  });
});

describe("alert notifier", () => {
  const degraded = { status: "degraded" as const, reasons: ["worker_stale"] };
  const ok = { status: "ok" as const, reasons: [] };
  const stub = () => {
    const calls: { url: string; body: Record<string, unknown> }[] = [];
    let fail = false;
    return {
      calls,
      setFail: (v: boolean) => { fail = v; },
      fetch: async (url: string, init: { body: string }) => {
        calls.push({ url, body: JSON.parse(init.body) });
        return { ok: !fail, status: fail ? 500 : 200 };
      },
    };
  };
  const env = { ALERT_WEBHOOK_URL: "https://alerts.example.test/hook", ALERT_DEDUPE_SECONDS: "600", ALERT_MAX_PER_HOUR: "3" };

  it("off when ALERT_WEBHOOK_URL is unset or not https", async () => {
    const s = stub();
    expect(await createNotifier({ env: {}, fetch: s.fetch })("health/worker", degraded)).toBe("off");
    expect(alertConfig({ ALERT_WEBHOOK_URL: "http://alerts.example.test/hook" }).url).toBeNull();
    expect(s.calls).toHaveLength(0);
  });

  it("dedupes the same degraded state, sends a changed one, sends one recovery, stays quiet on ok without an open alert", async () => {
    const s = stub();
    let t = 1_000_000;
    const n = createNotifier({ env, fetch: s.fetch, now: () => t });
    expect(await n("health/backup", ok)).toBe("quiet");
    expect(await n("health/worker", degraded)).toBe("sent");
    t += 60_000;
    expect(await n("health/worker", degraded)).toBe("deduped");
    expect(await n("health/worker", { status: "degraded", reasons: ["worker_stale", "outbox_backlog"] })).toBe("sent");
    t += 60_000;
    expect(await n("health/worker", ok)).toBe("sent");
    expect(await n("health/worker", ok)).toBe("quiet");
    expect(s.calls.map((c) => c.body.status)).toEqual(["degraded", "degraded", "ok"]);
    // the payload is probe, status, reason codes, time and a text: nothing else
    expect(Object.keys(s.calls[0].body).sort()).toEqual(["at", "probe", "reasons", "status", "text"]);
  });

  it("re-sends the same state after the dedupe window; rate limits per hour", async () => {
    const s = stub();
    let t = 0;
    const n = createNotifier({ env, fetch: s.fetch, now: () => t });
    expect(await n("health/worker", degraded)).toBe("sent");
    t += 601_000;
    expect(await n("health/worker", degraded)).toBe("sent");
    expect(await n("health/backup", { status: "degraded", reasons: ["backup_stale"] })).toBe("sent");
    expect(await n("health/x", degraded)).toBe("rate_limited");
    t += 3_600_000;
    expect(await n("health/x", degraded)).toBe("sent");
  });

  it("a failed send is retried on the next probe, not deduped", async () => {
    const s = stub();
    const n = createNotifier({ env, fetch: s.fetch, now: () => 5 });
    s.setFail(true);
    expect(await n("health/worker", degraded)).toBe("failed");
    s.setFail(false);
    expect(await n("health/worker", degraded)).toBe("sent");
  });

  it("delivers to a local loopback stub with the Telegram chat_id when configured (real fetch, no external host)", async () => {
    const got: string[] = [];
    const server = createServer((req, res) => {
      let b = "";
      req.on("data", (c) => (b += c));
      req.on("end", () => { got.push(b); res.end("{}"); });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    try {
      const port = (server.address() as AddressInfo).port;
      const n = createNotifier({ env: { ALERT_WEBHOOK_URL: `http://127.0.0.1:${port}/bot/sendMessage`, ALERT_WEBHOOK_CHAT_ID: "-100123", ALERT_SOURCE: "staging" } });
      expect(await n("health/worker", degraded)).toBe("sent");
      const body = JSON.parse(got[0]);
      expect(body.chat_id).toBe("-100123");
      expect(body.text).toBe("[staging] health/worker DEGRADED: worker_stale");
    } finally {
      server.close();
    }
  });
});
