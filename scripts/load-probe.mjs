#!/usr/bin/env node
// GAP-14 / NFR-2: a dependency-free read-only load probe (Node fetch, paced requests, bounded concurrency).
// It sends GET requests round-robin over the given paths at a fixed total rate for a fixed duration and prints one JSON
// record: per path and overall n, errors, error_rate, p50/p95/p99/max latency (ms, nearest rank, from each request's scheduled
// send time, queueing included) with the service-only percentiles beside them, and the status counts.
//
//   node scripts/load-probe.mjs --base http://localhost:3000 [--path /api/health --path /masuk] [--rate 5] [--duration 10]
//        [--concurrency 4] [--cookie-env NAME] [--expect 200] [--max-error-rate 0.01] [--out file.json] [--allow-host HOST]
//
// Safe by default: GET only, redirects are not followed (a 3xx is an error unless --expect names it), 5 req/s for 10 s with
// 4 in flight. Ceilings: --rate ≤ 50, --duration ≤ 300 s, --concurrency ≤ 32. Only a loopback host (localhost, *.localhost,
// 127.0.0.0/8, ::1) is probed unless --allow-host names the exact hostname (the staging host, by the integrator after a
// deploy). A session cookie is read from the environment variable --cookie-env names, never from the command line, and is
// never printed. Exit 0 when the error rate is ≤ --max-error-rate and the achieved send rate is ≥ 95 % of --rate, 1 otherwise,
// 2 on a usage error.
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const LIMITS = { rate: 50, duration: 300, concurrency: 32 };
const DEFAULTS = { paths: ["/api/health"], rate: 5, duration: 10, concurrency: 4, expect: [200], maxErrorRate: 0.01 };

export class UsageError extends Error {}

// Loopback only, or the one hostname the operator named.
export function checkHost(base, allowHost) {
  let u;
  try {
    u = new URL(base);
  } catch {
    throw new UsageError(`--base is not a URL: ${base}`);
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new UsageError(`--base must be http(s): ${base}`);
  const h = u.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  const loopback = h === "localhost" || h.endsWith(".localhost") || h === "::1" || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h);
  if (loopback || (allowHost && h === allowHost.toLowerCase())) return u;
  throw new UsageError(`refusing ${h}: not a loopback host; pass --allow-host ${h} to probe it on purpose (never production without the owner)`);
}

export function parseArgs(argv) {
  const o = { ...DEFAULTS, paths: [], expect: [] };
  const num = (k, v, int = false) => {
    const n = int ? Math.floor(Number(v)) : Number(v); // floor first: --concurrency 0.5 is refused, not run with 0 workers
    if (!Number.isFinite(n) || n <= 0) throw new UsageError(`--${k} must be a positive number, got ${v}`);
    return n;
  };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    const v = argv[i + 1];
    if (!k.startsWith("--")) throw new UsageError(`unexpected argument: ${k}`);
    if (v === undefined) throw new UsageError(`${k} needs a value`);
    i++;
    switch (k) {
      case "--base": o.base = v; break;
      case "--path":
        if (!v.startsWith("/") || v.startsWith("//")) throw new UsageError(`--path must be a same-origin path starting with one '/': ${v}`);
        o.paths.push(v); break;
      case "--rate": o.rate = num("rate", v); break;
      case "--duration": o.duration = num("duration", v); break;
      case "--concurrency": o.concurrency = num("concurrency", v, true); break;
      case "--expect": o.expect.push(num("expect", v, true)); break;
      case "--max-error-rate": o.maxErrorRate = Number(v); break;
      case "--cookie-env": o.cookieEnv = v; break;
      case "--out": o.out = v; break;
      case "--allow-host": o.allowHost = v; break;
      default: throw new UsageError(`unknown option: ${k}`);
    }
  }
  if (!o.base) throw new UsageError("--base is required");
  if (o.paths.length === 0) o.paths = DEFAULTS.paths;
  if (o.expect.length === 0) o.expect = DEFAULTS.expect;
  for (const k of ["rate", "duration", "concurrency"]) if (o[k] > LIMITS[k]) throw new UsageError(`--${k} ${o[k]} is above the ceiling ${LIMITS[k]}`);
  if (!(o.maxErrorRate >= 0 && o.maxErrorRate <= 1)) throw new UsageError("--max-error-rate must be within 0..1");
  checkHost(o.base, o.allowHost);
  return o;
}

// Nearest-rank percentile (the same rule as tests/milestones/m9/nfr-probes.mjs).
export function percentile(xs, p) {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1))];
}

// Latency percentiles are taken from each request's scheduled send time (`ms`: queueing for a free slot included, so a saturated
// server cannot hide behind coordinated omission); `service_*` is the time from the actual send to the full body.
export function summarize(samples) {
  const ms = samples.map((s) => s.ms);
  const service = samples.map((s) => s.serviceMs ?? s.ms);
  const errors = samples.filter((s) => !s.ok).length;
  const statuses = {};
  for (const s of samples) statuses[s.status] = (statuses[s.status] ?? 0) + 1;
  const r = (x) => (x === null ? null : Math.round(x * 10) / 10);
  return {
    n: samples.length, errors, error_rate: samples.length ? errors / samples.length : null,
    p50_ms: r(percentile(ms, 50)), p95_ms: r(percentile(ms, 95)), p99_ms: r(percentile(ms, 99)), max_ms: r(ms.length ? Math.max(...ms) : null),
    service_p50_ms: r(percentile(service, 50)), service_p95_ms: r(percentile(service, 95)), service_p99_ms: r(percentile(service, 99)),
    statuses,
  };
}

// Paced open schedule: request i is due at start + i / rate, round-robin over the paths; at most `concurrency` in flight. A due
// request that waits for a free slot is sent late, never in a burst; its latency still counts from the due time (the wait is
// part of it), and `pass` also needs the achieved rate within 5 % of the requested one.
export async function run(opts) {
  const base = checkHost(opts.base, opts.allowHost);
  const cookie = opts.cookie ?? (opts.cookieEnv ? process.env[opts.cookieEnv] : undefined);
  if (opts.cookieEnv && !cookie) throw new UsageError(`environment variable ${opts.cookieEnv} is empty`);
  const headers = { "user-agent": "clinic-dashboard-load-probe", ...(cookie ? { cookie } : {}) };
  const total = Math.max(1, Math.floor(opts.rate * opts.duration));
  const interval = 1000 / opts.rate;
  const samples = [];
  const t0 = performance.now();
  let next = 0;
  let lastStart = t0;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  async function worker() {
    for (;;) {
      const i = next++;
      if (i >= total) return;
      const due = t0 + i * interval;
      const wait = due - performance.now();
      if (wait > 0) await sleep(wait);
      const path = opts.paths[i % opts.paths.length];
      const start = performance.now();
      lastStart = Math.max(lastStart, start);
      let status = 0;
      try {
        const res = await fetch(new URL(path, base), { headers, redirect: "manual", signal: AbortSignal.timeout(30_000) });
        await res.arrayBuffer();
        status = res.status;
      } catch {
        status = 0; // network error or timeout
      }
      const end = performance.now();
      samples.push({ path, status, ms: end - Math.min(due, start), serviceMs: end - start, ok: opts.expect.includes(status) });
    }
  }
  await Promise.all(Array.from({ length: Math.min(opts.concurrency, total) }, worker));
  const wall = (performance.now() - t0) / 1000;
  const byPath = Object.fromEntries(opts.paths.map((p) => [p, summarize(samples.filter((s) => s.path === p))]));
  const overall = summarize(samples);
  // Send rate over the send window (first due → last actual send + one interval): below 95 % of the requested rate means the
  // requests queued for slots, i.e. the server did not keep up.
  const sendRps = samples.length / ((lastStart - t0 + interval) / 1000);
  const rateOk = sendRps >= 0.95 * opts.rate;
  return {
    at: new Date().toISOString(), base: base.origin, authenticated: Boolean(cookie),
    config: { rate: opts.rate, duration_s: opts.duration, concurrency: opts.concurrency, expect: opts.expect },
    wall_s: Math.round(wall * 10) / 10, achieved_rps: Math.round(sendRps * 10) / 10, rate_ok: rateOk,
    overall, paths: byPath, pass: rateOk && overall.error_rate !== null && overall.error_rate <= opts.maxErrorRate,
  };
}

async function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (e) {
    if (e instanceof UsageError) {
      console.error(`load-probe: ${e.message}`);
      process.exit(2);
    }
    throw e;
  }
  const rec = await run(opts);
  const text = `${JSON.stringify(rec, null, 1)}\n`;
  if (opts.out) writeFileSync(opts.out, text);
  process.stdout.write(text);
  process.exit(rec.pass ? 0 : 1);
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await main();
