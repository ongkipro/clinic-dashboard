// GAP-14 / NFR-2: scripts/load-probe.mjs — the host guard, the ceilings, the percentile rule and one short real run against a
// loopback HTTP server (no database, no app build, no third party).
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkHost, LIMITS, parseArgs, percentile, run, summarize, UsageError } from "../../scripts/load-probe.mjs";

describe("load-probe guard", () => {
  it("accepts loopback hosts only, unless --allow-host names the exact hostname", () => {
    for (const b of ["http://localhost:3000", "http://127.0.0.1:1", "http://[::1]:8080", "http://booking.localhost:4000"]) expect(() => checkHost(b)).not.toThrow();
    for (const b of ["https://staging.example.test", "http://10.0.0.5", "http://localhost.example.test", "http://127.0.0.1.example.test"]) {
      expect(() => checkHost(b)).toThrow(UsageError);
    }
    expect(() => checkHost("https://staging.example.test", "staging.example.test")).not.toThrow();
    expect(() => checkHost("https://app.example.test", "staging.example.test")).toThrow(UsageError);
    expect(() => checkHost("ftp://localhost")).toThrow(UsageError);
  });
  it("defaults are safe and every ceiling is enforced", () => {
    const o = parseArgs(["--base", "http://localhost:3000"]);
    expect(o).toMatchObject({ paths: ["/api/health"], rate: 5, duration: 10, concurrency: 4, expect: [200] });
    expect(() => parseArgs(["--base", "http://localhost:3000", "--rate", String(LIMITS.rate + 1)])).toThrow(/ceiling/);
    expect(() => parseArgs(["--base", "http://localhost:3000", "--duration", String(LIMITS.duration + 1)])).toThrow(/ceiling/);
    expect(() => parseArgs(["--base", "http://localhost:3000", "--concurrency", "33"])).toThrow(/ceiling/);
    expect(() => parseArgs(["--base", "http://localhost:3000", "--path", "//evil.test/x"])).toThrow(/same-origin/);
    expect(() => parseArgs(["--base", "https://prod.example.test"])).toThrow(/refusing/);
    expect(() => parseArgs(["--base", "http://localhost:3000", "--rate", "0"])).toThrow(/positive/);
    expect(() => parseArgs([])).toThrow(/required/);
    expect(() => parseArgs(["--base", "http://localhost:3000", "--concurrency", "0.5"])).toThrow(/positive/); // floored first, never 0 workers
  });
  it("nearest-rank percentiles and the error rate", () => {
    const xs = Array.from({ length: 100 }, (_, i) => i + 1);
    expect([percentile(xs, 50), percentile(xs, 95), percentile(xs, 99), percentile([], 95)]).toEqual([50, 95, 99, null]);
    const s = summarize([{ ms: 10, status: 200, ok: true }, { ms: 30, status: 500, ok: false }, { ms: 20, status: 200, ok: true }, { ms: 40, status: 200, ok: true }]);
    expect(s).toMatchObject({ n: 4, errors: 1, error_rate: 0.25, p50_ms: 20, p95_ms: 40, statuses: { 200: 3, 500: 1 } });
  });
});

describe("load-probe run (loopback server)", () => {
  let server: Server;
  let base = "";
  const seen: { path: string; cookie?: string }[] = [];
  beforeAll(async () => {
    server = createServer((req, res) => {
      seen.push({ path: req.url ?? "", cookie: req.headers.cookie });
      if (req.url === "/fail") res.writeHead(500).end("x");
      else if (req.url === "/moved") res.writeHead(302, { location: "/masuk" }).end();
      else if (req.url === "/slow") setTimeout(() => res.writeHead(200).end("ok"), 200);
      else res.writeHead(200, { "content-type": "text/plain" }).end("ok");
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => new Promise<void>((r) => server.close(() => r())));

  it("paces the requests round-robin, counts a 5xx and an unfollowed 3xx as errors, sends the cookie", async () => {
    process.env.LOAD_PROBE_TEST_COOKIE = "s=synthetic";
    const rec = await run({ base, paths: ["/ok", "/fail", "/moved"], rate: 30, duration: 1, concurrency: 3, expect: [200], maxErrorRate: 0.01, cookieEnv: "LOAD_PROBE_TEST_COOKIE" });
    expect(rec.overall.n).toBe(30);
    expect(rec.paths["/ok"]).toMatchObject({ n: 10, errors: 0 });
    expect(rec.paths["/fail"]).toMatchObject({ n: 10, errors: 10, statuses: { 500: 10 } });
    expect(rec.paths["/moved"]).toMatchObject({ n: 10, errors: 10, statuses: { 302: 10 } });
    expect(rec.pass).toBe(false);
    expect(rec.authenticated).toBe(true);
    expect(JSON.stringify(rec)).not.toContain("synthetic"); // the cookie is never in the record
    expect(seen.every((s) => s.cookie === "s=synthetic")).toBe(true);
    expect(seen.filter((s) => s.path === "/masuk")).toHaveLength(0); // the redirect was not followed
    expect(rec.wall_s).toBeGreaterThanOrEqual(0.9); // paced over the duration, not a burst
  });
  it("passes within the error budget", async () => {
    const rec = await run({ base, paths: ["/ok"], rate: 20, duration: 0.5, concurrency: 2, expect: [200], maxErrorRate: 0.01 });
    expect(rec).toMatchObject({ pass: true, rate_ok: true, authenticated: false, overall: { n: 10, errors: 0, error_rate: 0 } });
  });
  it("counts queueing from the scheduled send time (no coordinated omission) and fails a run that cannot keep the rate", async () => {
    // 20 req/s with one slot against a 200 ms server: each request waits for the previous one, so the schedule-based latency
    // grows well past the 200 ms service time and only ~5 req/s go out.
    const rec = await run({ base, paths: ["/slow"], rate: 20, duration: 0.5, concurrency: 1, expect: [200], maxErrorRate: 0.01 });
    const o = rec.overall;
    expect(o).toMatchObject({ n: 10, errors: 0 });
    expect(o.service_p95_ms).toBeGreaterThanOrEqual(190);
    expect(o.service_p95_ms).toBeLessThan(600);
    expect(o.p95_ms).toBeGreaterThan(1500); // the last request was due at 450 ms and finished near 2 s
    expect(o.max_ms).toBeGreaterThan((o.service_p99_ms ?? Infinity) + 1000);
    expect(rec.rate_ok).toBe(false);
    expect(rec.pass).toBe(false); // error-free, yet the server did not keep up
  });
  it("refuses an empty cookie variable instead of probing signed out", async () => {
    delete process.env.LOAD_PROBE_TEST_EMPTY;
    await expect(run({ base, paths: ["/ok"], rate: 1, duration: 1, concurrency: 1, expect: [200], maxErrorRate: 0, cookieEnv: "LOAD_PROBE_TEST_EMPTY" })).rejects.toThrow(/empty/);
  });
});
