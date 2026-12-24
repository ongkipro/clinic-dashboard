// A job that is broken for good must not make the other jobs of its phase run at every tick, and the health page must keep saying it is broken
// while the phase waits for its next try.
import type pg from "pg";
import { afterEach, expect, it, vi } from "vitest";
import { type CycleSummary, parseWorkerConfig, runWorkerLoop } from "../../src/workers/runner";

afterEach(() => vi.useRealTimers());

it("tries again at the next tick, then after 2, 4, 8 ticks; the database beat stays not ok in between", async () => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.useFakeTimers({ now: new Date("2026-12-24T03:00:00Z") });
  const beats: boolean[] = [];
  const pool = {
    query: async (sql: string, args?: unknown[]) => {
      if (/ops_worker_beat/.test(sql)) beats.push(args![2] as boolean);
      if (/credential_alert_scan/.test(sql)) throw new Error("broken"); // no SQLSTATE: not one clinic's
      return { rows: /worker_scan_tenants/.test(sql) ? [{ tenant_id: "t" }] : [{ n: 0, r: { queued: 0, refused: 0 }, count: 0 }], rowCount: 0 };
    },
    connect: async () => ({ query: async () => ({ rows: [{ count: 0 }], rowCount: 0 }), release: () => undefined, on: () => undefined, removeListener: () => undefined }),
  } as unknown as pg.Pool;
  const ac = new AbortController();
  const ran: number[] = [];
  const cfg = { ...parseWorkerConfig({ WORKER_ID: "uji", WORKER_HEARTBEAT_FILE: `${process.env.TMPDIR ?? "/tmp"}/backoff-${process.pid}.json` }), fastIntervalMs: 15_000 };
  const loop = runWorkerLoop(pool, cfg, { signal: ac.signal, onCycle: (s: CycleSummary) => { if (s.dailyRan) ran.push(s.tick); if (s.tick === 18) ac.abort(); } });
  for (let i = 0; i < 18; i++) await vi.advanceTimersByTimeAsync(15_000);
  await loop;
  expect(ran).toEqual([1, 2, 4, 8, 16]);
  expect(beats.length).toBeGreaterThan(16);
  expect(beats.every((ok) => !ok)).toBe(true);
});
