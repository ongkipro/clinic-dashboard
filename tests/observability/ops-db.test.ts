// GAP-04 on PostgreSQL (drizzle/0180_ops_probes.sql): ops_health_snapshot as clinic_app reports platform-wide counts and ages from two
// tenants' outbox rows without any tenant id or content; the heartbeat and backup record round-trip; grants (clinic_app beats and reads,
// clinic_vendor neither, nobody but the owner records a backup, no runtime role touches the tables); review W20 M1/M2/m3 cases; and /api/health/worker and
// /api/health/backup end to end through probeResponse: no token → only { status, check }; the configured token → details.
import { globSync, readFileSync } from "node:fs";
import type pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { VENDOR_GROUP_ROLE } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { createHarness, type Harness, testPool } from "../rls/harness";

vi.mock("server-only", () => ({}));
const { cachedOps, OPS_SQL, probeResponse, readOps, resetOpsCache } = await import("../../src/lib/observability/probe");

let h: Harness;
let app: pg.Pool;
let vendor: pg.Pool;
const tenants: string[] = [];
const SENTINEL = "PT Klinik Sentinel Ops";
const TOKEN = "p".repeat(48);

beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", ["clinic_app"])), max: 2 });
  vendor = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [VENDOR_GROUP_ROLE])), max: 1 }, VENDOR_GROUP_ROLE);
  for (const name of [SENTINEL, "PT Klinik Ops B"]) {
    const id = (await h.admin.query(`insert into tenants_registry default values returning id`)).rows[0].id as string;
    await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, $2, 'emkm')`, [id, name]);
    tenants.push(id);
  }
}, 300_000);

afterAll(async () => {
  await app?.end();
  await vendor?.end();
  await h?.close();
}, 300_000);

const snapshot = async (pool = app) => (await pool.query(`select ops_health_snapshot() s`)).rows[0].s as Record<string, Record<string, unknown>>;
const leaks = (text: string) => [...tenants, SENTINEL, "HealthProbe", "ops.probe"].filter((x) => text.includes(x));

describe("ops_health_snapshot", () => {
  it("empty platform: no worker, no outbox, no backup — nulls, never a fake age", async () => {
    const s = await snapshot();
    expect(s.worker).toMatchObject({ workers: 0, last_beat_at: null, beat_age_seconds: null });
    expect(s.outbox).toMatchObject({ pending: 0, oldest_pending_seconds: null, dead_letter: 0 });
    expect(s.backup).toMatchObject({ last_at: null, age_seconds: null });
  });

  it("aggregates both tenants' outbox (pending, oldest, dead letter) and the latest beat; no tenant id or content in the JSON", async () => {
    await h.admin.query(`insert into event_consumers (name, event_types, max_attempts) values ('ops.probe', '{HealthProbe}', 3)`);
    for (const [t, ago] of [[tenants[0], "20 minutes"], [tenants[1], "2 minutes"], [tenants[1], "3 days"]] as const) {
      await h.admin.query(`insert into domain_events (tenant_id, type, aggregate_kind, aggregate_id, occurred_at) values ($1, 'HealthProbe', 'probe', gen_random_uuid(), now() - $2::interval)`, [t, ago]);
    }
    await h.admin.query(`update event_receipts r set attempts = 3 from domain_events e where e.id = r.event_id and e.occurred_at < now() - interval '1 day'`);
    await app.query(`select ops_worker_beat('worker-a', 3, true, 0)`);
    await app.query(`select ops_worker_beat('worker-a', 4, false, 2)`);
    const s = await snapshot();
    expect(s.worker).toMatchObject({ workers: 1, ok: false, tick: 4, error_count: 2 });
    expect(s.worker.beat_age_seconds as number).toBeLessThan(5);
    expect(s.outbox.pending).toBe(2);
    expect(s.outbox.dead_letter).toBe(1);
    expect(s.outbox.oldest_pending_seconds as number).toBeGreaterThanOrEqual(20 * 60);
    expect(s.outbox.oldest_pending_seconds as number).toBeLessThan(21 * 60);
    expect(leaks(JSON.stringify(s))).toEqual([]);
    expect(JSON.stringify(s)).not.toContain("worker-a");
  });

  it("the backup job's record (owner) sets the age; a future time is refused", async () => {
    await h.admin.query(`select ops_record_backup('full', now() - interval '2 hours')`);
    const s = await snapshot();
    expect(s.backup.age_seconds as number).toBeGreaterThanOrEqual(7200);
    await expect(h.admin.query(`select ops_record_backup('full', now() + interval '1 hour')`)).rejects.toMatchObject({ code: "23514" });
    await expect(h.admin.query(`select ops_record_backup('nightly', now())`)).rejects.toMatchObject({ code: "23514" });
  });

  it("the probe's query adds the archiver's statistics reset, read as clinic_app; the rest is the snapshot", async () => {
    const s = (await app.query(OPS_SQL)).rows[0].s as Record<string, Record<string, unknown>>;
    const reset = (await h.admin.query(`select stats_reset from pg_stat_archiver`)).rows[0].stats_reset as Date;
    expect(new Date(s.backup.wal_stats_reset_at as string).getTime()).toBe(reset.getTime());
    delete s.backup.wal_stats_reset_at;
    expect(Object.keys(s.backup).sort()).toEqual(Object.keys((await snapshot()).backup).sort());
    expect(s.worker).toMatchObject({ workers: 1 });
  });

  it("grants: clinic_app beats and reads; clinic_vendor neither (it reads through the guarded vendor_console_health); only the owner records a backup; no table privilege", async () => {
    await expect(vendor.query(`select ops_health_snapshot()`)).rejects.toMatchObject({ code: "42501" });
    await expect(vendor.query(`select ops_worker_beat('v', 1, true, 0)`)).rejects.toMatchObject({ code: "42501" });
    for (const pool of [app, vendor]) {
      await expect(pool.query(`select ops_record_backup('full', now())`)).rejects.toMatchObject({ code: "42501" });
      await expect(pool.query(`select * from ops_worker_heartbeats`)).rejects.toMatchObject({ code: "42501" });
      await expect(pool.query(`select * from ops_backup_runs`)).rejects.toMatchObject({ code: "42501" });
    }
    await expect(app.query(`select ops_worker_beat('bad id with spaces', 1, true, 0)`)).rejects.toMatchObject({ code: "23514" });
  });

  it("review M2: a beat is refused (42501) while a tenant context is bound", async () => {
    const c = await app.connect();
    try {
      await c.query("begin");
      await c.query(`select set_config('app.tenant_id', $1, true)`, [tenants[0]]);
      await expect(c.query(`select ops_worker_beat('forged', 1, true, 0)`)).rejects.toMatchObject({ code: "42501" });
      await c.query("rollback");
    } finally {
      c.release();
    }
    expect((await h.admin.query(`select 1 from ops_worker_heartbeats where worker_id = 'forged'`)).rowCount).toBe(0);
  });

  it("review m3: failing_since starts at the first failed beat and clears on an ok one", async () => {
    await app.query(`select ops_worker_beat('worker-f', 1, false, 1)`);
    const first = (await h.admin.query(`select failing_since from ops_worker_heartbeats where worker_id = 'worker-f'`)).rows[0].failing_since;
    await app.query(`select ops_worker_beat('worker-f', 2, false, 1)`);
    expect((await h.admin.query(`select failing_since from ops_worker_heartbeats where worker_id = 'worker-f'`)).rows[0].failing_since).toEqual(first);
    await app.query(`select ops_worker_beat('worker-f', 3, true, 0)`);
    expect((await h.admin.query(`select failing_since from ops_worker_heartbeats where worker_id = 'worker-f'`)).rows[0].failing_since).toBeNull();
    await h.admin.query(`delete from ops_worker_heartbeats where worker_id = 'worker-f'`);
  });

  it("review M2: at most 50 distinct fresh worker ids; an existing id still beats at the cap", async () => {
    await h.admin.query(`insert into ops_worker_heartbeats (worker_id, beat_at, tick, ok, error_count) select 'cap-' || g, now(), 0, true, 0 from generate_series(1, 49) g`);
    await expect(app.query(`select ops_worker_beat('cap-overflow', 1, true, 0)`)).rejects.toMatchObject({ code: "54000" });
    await app.query(`select ops_worker_beat('cap-1', 2, true, 0)`);
    // stale ids (> 7 days) are pruned first and make room
    await h.admin.query(`update ops_worker_heartbeats set beat_at = now() - interval '8 days' where worker_id = 'cap-2'`);
    await app.query(`select ops_worker_beat('cap-overflow', 1, true, 0)`);
    await h.admin.query(`delete from ops_worker_heartbeats where worker_id like 'cap-%'`);
    await app.query(`select ops_worker_beat('worker-a', 4, false, 2)`); // the latest beat again for the probe cases below
  });

  it("review M2 (structural): only src/workers/runner.ts calls ops_worker_beat", () => {
    const callers = globSync("src/**/*.{ts,tsx}").filter((f) => readFileSync(f, "utf8").includes("ops_worker_beat"));
    expect(callers).toEqual(["src/workers/runner.ts"]);
  });
});

describe("/api/health/worker and /api/health/backup (probeResponse)", () => {
  const env = { ...process.env };
  const req = (auth?: string) => new Request("https://app.example.test/api/health/worker", { headers: auth ? { authorization: auth } : {} });
  const get = () => Promise.resolve(app);
  beforeAll(() => {
    process.env.APP_DATABASE_URL = "postgres://set-for-the-probe";
    process.env.HEALTH_PROBE_TOKEN = TOKEN;
    process.env.OPS_BACKUP_MAX_AGE_HOURS = "26";
    delete process.env.ALERT_WEBHOOK_URL;
  });
  afterAll(() => {
    process.env = env;
  });
  beforeEach(() => resetOpsCache());

  it("no token: only status and check (503 while degraded); a wrong token is the same", async () => {
    for (const auth of [undefined, "Bearer wrong-token-wrong-token-wrong-token-xx"]) {
      const r = await probeResponse("worker", req(auth), get);
      expect(r.status).toBe(503);
      expect(await r.json()).toEqual({ status: "degraded", check: "worker" });
      expect(r.headers.get("cache-control")).toBe("no-store");
    }
  });

  it("the configured token: reasons, counts and ages; still no tenant id or content", async () => {
    const r = await probeResponse("worker", req(`Bearer ${TOKEN}`), get);
    const text = await r.text();
    const body = JSON.parse(text);
    expect(body.status).toBe("degraded");
    // the worker's last cycle failed but only just now (failing_since fresh): not worker_job_errors yet (review m3)
    expect(body.reasons).toEqual(["outbox_backlog", "outbox_dead_letter"]);
    expect(body.outbox).toMatchObject({ pending: 2, deadLetter: 1 });
    expect(leaks(text)).toEqual([]);
  });

  it("backup probe: ok (200) inside the configured age, off without configuration", async () => {
    const r = await probeResponse("backup", req(), get);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ status: "ok", check: "backup" });
    delete process.env.OPS_BACKUP_MAX_AGE_HOURS;
    const off = await probeResponse("backup", req(`Bearer ${TOKEN}`), get);
    expect(off.status).toBe(200);
    expect(await off.json()).toMatchObject({ status: "off", check: "backup", reasons: [] });
  });

  it("review M1: 20 concurrent unauthenticated probes cause at most one snapshot query; later ones within the window none", async () => {
    let connects = 0;
    const counting = { connect: () => { connects++; return app.connect(); } } as unknown as pg.Pool;
    const rs = await Promise.all(Array.from({ length: 20 }, (_, i) => probeResponse(i % 2 ? "worker" : "backup", req(), () => Promise.resolve(counting))));
    expect(rs.every((r) => r.status === 503 || r.status === 200)).toBe(true);
    expect(connects).toBe(1);
    await probeResponse("worker", req(), () => Promise.resolve(counting));
    expect(connects).toBe(1);
    // a token caller refreshes early (single-flight as well)
    await Promise.all([probeResponse("worker", req(`Bearer ${TOKEN}`), () => Promise.resolve(counting)), probeResponse("worker", req(`Bearer ${TOKEN}`), () => Promise.resolve(counting))]);
    expect(connects).toBe(2);
  });

  it("review M1: a pool that never hands out a connection is cut at the deadline", async () => {
    const stuck = { connect: () => new Promise(() => {}) } as unknown as pg.Pool;
    const t0 = Date.now();
    expect(await readOps(stuck, 200)).toBeNull();
    expect(Date.now() - t0).toBeLessThan(1500);
    expect(await cachedOps(() => readOps(stuck, 200))).toBeNull();
  });

  it("an unreachable database is degraded (503) with no error text", async () => {
    const broken = testPool({ connectionString: "postgresql://nobody@127.0.0.1:1/none", connectionTimeoutMillis: 500 });
    try {
      expect(await readOps(broken)).toBeNull();
      const r = await probeResponse("worker", req(), () => Promise.resolve(broken));
      expect(r.status).toBe(503);
      expect(await r.json()).toEqual({ status: "degraded", check: "worker" });
    } finally {
      await broken.end();
    }
  });
});
