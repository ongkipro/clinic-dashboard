// HYG-AUDIT-118 (TEN-2), migration 0194: every worker scan runs per clinic in its own transaction. Two clinics: while the scan waits for the
// second clinic, the first one's work is committed and its staff_access lock is free; an error in one clinic leaves the other's rows; a failed
// clinic is reported without repeating the whole phase every fast tick; no scan writes for a clinic it was not called for. All of it fails on
// the one-statement scans. Synthetic data (MIG-2).
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { APP_GROUP_ROLE } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { TenantJobError } from "../../src/lib/each-tenant";
import { runAutomationScan } from "../../src/modules/crm/automation/automation";
import { runFollowupScan } from "../../src/modules/crm/followups/scan";
import { runReminderScan } from "../../src/modules/crm/reminders/reminders";
import { runCredentialAlerts } from "../../src/modules/org/licences/licences";
import { createMembership } from "../../src/modules/org/identity";
import { runExitScan } from "../../src/modules/commission/commission";
import { runPackageExpiryScan } from "../../src/modules/packages/expiry";
import { runInstalmentReminderScan } from "../../src/modules/packages/schedules/scan";
import { runDueScan } from "../../src/modules/safety/safety";
import { type CycleSummary, parseWorkerConfig, runWorkerCycle, runWorkerLoop } from "../../src/workers/runner";
import { createHarness, type Harness, testPool } from "../rls/harness";

process.env.DEPLOY_ENV = "local";
let h: Harness;
let worker: pg.Pool;
let owner: pg.Pool;
let A: T; let B: T; let OFF: T; // A before B in the scan order; OFF has left
let seq = 0;
type T = { tenantId: string; b1: string; b2: string };

async function tenant(name: string): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, $2, 'emkm')`, [tenantId, name]);
  const br = async (c: string, nm: string) =>
    (await h.admin.query(`insert into branches (tenant_id, code, name, timezone, address) values ($1, $2, $3, 'Asia/Jakarta', 'Jl. Uji') returning id`, [tenantId, c, nm])).rows[0].id as string;
  const t = { tenantId, b1: await br("RM1", "Kemang"), b2: await br("RM2", "Bintaro") };
  const acc = (await h.admin.query(`insert into auth_user (name, email) values ('X', $1) returning id`, [`ws${++seq}@klinik-sintetis.test`])).rows[0].id as string;
  await createMembership(owner, { tenantId, accountId: acc, displayName: `Staf WS ${seq}` });
  return t;
}
async function paused<R>(tables: string[], fn: () => Promise<R>) {
  for (const t of tables) await h.admin.query(`alter table ${t} disable trigger ${t}_guard`);
  try {
    return await fn();
  } finally {
    for (const t of tables) await h.admin.query(`alter table ${t} enable always trigger ${t}_guard`);
  }
}
async function patient(t: T, name: string, withPhone = true) {
  const id = (await h.admin.query(`insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, no_identity_reason, religion, occupation,
       education, marital_status, registered_branch_id, created_by, created_as)
     values ($1, 'RM-' || (1000000000000 + floor(random() * 8999999999999))::bigint::text, $2, '1990-01-01', 'female', 'newborn_via_guardian', 'Fixture sintetis',
       'islam', 'Karyawan', 's1', 'kawin', $3, (select id from staff where tenant_id = $1 limit 1), 'fo_cashier') returning id`, [t.tenantId, name, t.b1])).rows[0].id as string;
  const phone = `62857${String(10000000 + ++seq)}`;
  if (withPhone) await h.admin.query(`insert into contact_points (tenant_id, patient_id, kind, value) values ($1, $2, 'phone', $3)`, [t.tenantId, id, `+${phone}`]);
  return { id, phone };
}
// a patient whose last visit is far past the dormant threshold: the follow-up scan opens one task
async function dormant(t: T) {
  const p = await patient(t, "Pasien Lama Sintetis");
  await paused(["visits"], () => h.admin.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by, checked_in_at, closed_at, closed_by)
    select $1, $2, $3, 'walk_in', s.id, now() - interval '900 days', now() - interval '899 days', s.id from staff s where s.tenant_id = $1 limit 1`, [t.tenantId, t.b1, p.id]));
}
const tasks = async (t: T) => (await h.admin.query(`select count(*)::int c from followups where tenant_id = $1`, [t.tenantId])).rows[0].c as number;
const lockKey = `hashtextextended('staff_access:' || $1::text, 0)`;

beforeAll(async () => {
  h = await createHarness();
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  worker = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 3 });
  const two = [await tenant("PT Klinik Pindai Satu"), await tenant("PT Klinik Pindai Dua")].sort((x, y) => (x.tenantId < y.tenantId ? -1 : 1));
  [A, B] = two;
  OFF = await tenant("PT Klinik Berhenti");
  await h.admin.query(`update tenants_registry set lifecycle_state = 'closed' where id = $1`, [OFF.tenantId]);
}, 300_000);
afterAll(async () => {
  await worker?.end();
  await owner?.end();
  await h?.close();
});
afterEach(() => vi.restoreAllMocks());

const SCANS: [string, string, (db: pg.Pool) => Promise<unknown>][] = [
  ["followup_scan", "date", (db) => runFollowupScan(db)], ["automation_scan", "timestamptz", (db) => runAutomationScan(db)],
  ["reminder_scan", "timestamptz", (db) => runReminderScan(db)], ["package_expiry_scan", "date", (db) => runPackageExpiryScan(db)],
  ["instalment_reminder_scan", "date", (db) => runInstalmentReminderScan(db)], ["credential_alert_scan", "date", (db) => runCredentialAlerts(db)],
  ["logbook_due_scan", "date", (db) => runDueScan(db)], ["commission_exit_scan", "date", (db) => runExitScan(db)],
];

describe("one clinic never blocks another", () => {
  it.each(SCANS.slice(0, 2))("%s: while it waits for B, A's work is committed and A's lock is free", async (name, _arg, run) => {
    if (name === "followup_scan") await dormant(A);
    const holder = await h.admin.query(`select pg_backend_pid() pid`).then(() => testPool({ connectionString: h.ownerUrl(), max: 1 }));
    const c = await holder.connect();
    let done: Promise<unknown> = Promise.resolve();
    try {
      await c.query("begin");
      await c.query(`select pg_advisory_xact_lock(${lockKey})`, [B.tenantId]); // B's front office is saving something
      done = run(worker);
      // the scan reached B: it waits for B's lock
      await vi.waitFor(async () => expect((await h.admin.query(`select count(*)::int c from pg_locks l join pg_database d on d.oid = l.database
        where d.datname = current_database() and l.locktype = 'advisory' and not l.granted`)).rows[0].c).toBe(1), { timeout: 10_000, interval: 20 });
      expect((await h.admin.query(`select pg_try_advisory_xact_lock(${lockKey}) ok`, [A.tenantId])).rows[0].ok).toBe(true);
      if (name === "followup_scan") expect(await tasks(A)).toBe(1);
    } finally {
      await c.query("rollback");
      c.release();
      await done;
      await holder.end();
    }
  });

  it("all eight scans call their function once per clinic, each call a statement of its own; expiry also for a clinic that left", async () => {
    for (const [name, , run] of SCANS) {
      const calls: [string, unknown[]][] = [];
      const spy = { query: (sql: string, args: unknown[]) => { calls.push([sql, args]); return worker.query(sql, args); } } as unknown as pg.Pool;
      await run(spy);
      const all = name === "package_expiry_scan";
      expect(calls[0], name).toEqual(["select tenant_id from worker_scan_tenants($1)", [all]]);
      expect(calls.slice(1).map(([sql, args]) => [sql.includes(`${name}_tenant($1, $2::`), args[0]]), name)
        .toEqual([A, B, ...(all ? [OFF] : [])].map((t) => t.tenantId).sort().map((id) => [true, id]));
    }
  });
});

describe("one clinic never rolls back another", () => {
  it("B's error leaves A's rows, is reported with ids and codes only, and the runner tries again at the next interval, not every tick", async () => {
    await dormant(A);
    await dormant(B);
    const before = await tasks(A);
    await h.admin.query(`create function ws_fault() returns trigger language plpgsql as $f$ begin
      if new.tenant_id = '${B.tenantId}' then raise exception 'Pasien Lama Sintetis' using errcode = 'P0001'; end if; return new; end $f$`);
    await h.admin.query(`create trigger ws_fault before insert on followups for each row execute function ws_fault()`);
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const cfg = parseWorkerConfig({ WORKER_ID: "ws", WORKER_HEARTBEAT_FILE: "" });
    const t0 = Date.now();
    const state = { tick: 0, lastMaintenanceAt: 0, lastDailyAt: 0 };
    try {
      const e = await runFollowupScan(worker).then(() => null, (x) => x);
      expect(e).toBeInstanceOf(TenantJobError);
      expect(e.failed).toEqual([{ tenantId: B.tenantId, code: "P0001" }]);
      expect(await tasks(A)).toBe(before + 1);
      expect(await tasks(B)).toBe(0);
      expect(log.mock.calls).toEqual([["worker: scan failed for one clinic", { job: "crm.followups", tenant: B.tenantId, code: "P0001" }]]);

      const r1 = await runWorkerCycle(worker, cfg, { ...state, nowMs: t0 });
      expect(r1.errors).toEqual([{ phase: "daily", job: "crm.followups", code: "tenant_failed" }]);
      expect([r1.ok, r1.dailyOk, r1.maintenanceOk]).toEqual([false, true, true]);
      const next = { tick: 1, lastMaintenanceAt: t0, lastDailyAt: t0 };
      expect((await runWorkerCycle(worker, cfg, { ...next, nowMs: t0 + 15_000 })).dailyRan).toBe(false);
      expect(JSON.stringify(log.mock.calls)).not.toContain("Pasien");
    } finally {
      await h.admin.query(`drop trigger ws_fault on followups`);
      await h.admin.query(`drop function ws_fault()`);
    }
    const r3 = await runWorkerCycle(worker, cfg, { tick: 2, lastMaintenanceAt: t0, lastDailyAt: t0, nowMs: t0 + cfg.dailyIntervalMs });
    expect([r3.dailyRan, r3.ok, r3.errors]).toEqual([true, true, []]);
    expect(await tasks(B)).toBe(1);
  });

  it("a lost connection is not one clinic's error: it stops the scan as it is", async () => {
    const gone = Object.assign(new Error("terminated"), { code: "57P01" });
    let n = 0;
    const db = { query: async (sql: string, args: unknown[]) => { if (n++) throw gone; return worker.query(sql, args); } } as unknown as pg.Pool;
    await expect(runFollowupScan(db)).rejects.toBe(gone);
    expect(n).toBe(2);
  });
});

describe("tenants (TEN-2)", () => {
  it("a call for A writes nothing for B; an unknown clinic, or one that left, does nothing", async () => {
    await dormant(A);
    await dormant(B);
    const [a, b] = [await tasks(A), await tasks(B)];
    expect((await worker.query(`select followup_scan_tenant($1) n`, [A.tenantId])).rows[0].n).toBe(1);
    expect([await tasks(A), await tasks(B)]).toEqual([a + 1, b]);
    for (const id of [crypto.randomUUID(), OFF.tenantId]) expect((await worker.query(`select followup_scan_tenant($1) n`, [id])).rows[0].n).toBe(0);
    expect((await worker.query(`select tenant_id from worker_scan_tenants()`)).rows.map((r) => r.tenant_id)).toEqual([A.tenantId, B.tenantId]);
    // the previous image's call still covers every clinic
    expect((await worker.query(`select followup_scan(null) n`)).rows[0].n).toBe(1);
    expect(await tasks(B)).toBe(b + 1);
  });

  it("every per-clinic function and the clinic list refuse a connection bound to a clinic", async () => {
    const c = await worker.connect();
    try {
      for (const q of [...SCANS.map(([n, arg]) => `select ${n}_tenant('${B.tenantId}', null::${arg})`), `select * from worker_scan_tenants()`]) {
        await c.query("begin");
        await c.query(`select set_config('app.tenant_id', $1, true)`, [A.tenantId]);
        expect(await c.query(q).then(() => "ok", (e) => e.code), q).toBe("42501");
        await c.query("rollback");
      }
    } finally {
      c.release();
    }
  });
});

// Review of core-jobs (N14): a maintenance or daily job runs once in many cycles. The clean cycles between two failing runs reported ok, so
// failing_since started again each time and /api/health/worker never reached worker_job_errors, however long one clinic's job kept failing.
describe("a clinic whose job keeps failing", () => {
  it("stays failing in the database beat between two runs of the job, until a run succeeds; the container's own heartbeat stays per cycle", async () => {
    await dormant(B);
    await h.admin.query(`create function ws_hold() returns trigger language plpgsql as $f$ begin
      if new.tenant_id = '${B.tenantId}' then raise exception 'x' using errcode = 'P0001'; end if; return new; end $f$`);
    await h.admin.query(`create trigger ws_hold before insert on followups for each row execute function ws_hold()`);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const dir = mkdtempSync(join(tmpdir(), "ws-hold-"));
    const file = join(dir, "hb.json");
    const real = parseWorkerConfig({ WORKER_ID: "ws-hold", WORKER_HEARTBEAT_FILE: file, WORKER_FAST_INTERVAL_MS: "1000" });
    const beat = async () => (await h.admin.query(`select ok, error_count, failing_since from ops_worker_heartbeats where worker_id = 'ws-hold'`)).rows[0];
    const ac = new AbortController();
    const seen: { s: CycleSummary; beat: Awaited<ReturnType<typeof beat>>; fileOk: boolean }[] = [];
    let chain = Promise.resolve();
    const loop = runWorkerLoop(worker, { ...real, dailyIntervalMs: 4_000 }, { signal: ac.signal, onCycle: (s) => {
      chain = chain.then(async () => { seen.push({ s, beat: await beat(), fileOk: JSON.parse(readFileSync(file, "utf8")).ok }); });
    } });
    let dropped = false;
    const heal = async () => { if (!dropped) { dropped = true; await h.admin.query(`drop trigger ws_hold on followups`); await h.admin.query(`drop function ws_hold()`); } };
    try {
      await vi.waitFor(() => expect(seen.length).toBeGreaterThanOrEqual(2), { timeout: 20_000, interval: 50 });
      await heal();
      expect(seen[0].s.errors).toEqual([{ phase: "daily", job: "crm.followups", code: "tenant_failed" }]);
      expect(seen[0]).toMatchObject({ beat: { ok: false, error_count: 1 }, fileOk: false });
      expect(seen[1].s).toMatchObject({ dailyRan: false, ok: true });
      expect(seen[1]).toMatchObject({ beat: { ok: false, error_count: 1, failing_since: seen[0].beat.failing_since }, fileOk: true });
      // the next run of the daily jobs succeeds: the warning ends
      await vi.waitFor(() => expect(seen.slice(1).some((x) => x.s.dailyRan)).toBe(true), { timeout: 20_000, interval: 50 });
      expect(seen.slice(1).find((x) => x.s.dailyRan)).toMatchObject({ s: { ok: true }, beat: { ok: true, error_count: 0, failing_since: null } });
    } finally {
      ac.abort();
      await loop;
      await chain;
      await heal();
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);
});
