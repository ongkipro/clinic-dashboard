// HYG-AUDIT-99: a browser run (scripts/ui-run.sh) reaches only the mock adapters. Every environment variable src reads is
// classified here as OUTSIDE (set, it points the app at an outside service) or INTERNAL. ui-run.sh must drop every OUTSIDE one
// before the build, the seed, the server and the spec start (its OUTSIDE_ENV pattern), start the server from an allow-list
// (env -i) that names none of them, and no nightly run (a spec header's VAR=value arguments) may pass one. A name src starts
// reading fails here until it is classified.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "../..");
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");
const walk = (d: string): string[] =>
  readdirSync(join(ROOT, d)).flatMap((f) => {
    const p = `${d}/${f}`;
    if (statSync(join(ROOT, p)).isDirectory()) return walk(p);
    return /\.(ts|tsx|mjs|js)$/.test(f) ? [p] : [];
  });

const OUTSIDE = [
  // The operations alert webhook (OBSERVABILITY.md).
  "ALERT_WEBHOOK_CHAT_ID", "ALERT_WEBHOOK_URL",
  // The S3-compatible object store (src/lib/object-store/config.ts OBJECT_STORE_VARS), and the bucket of the audit log copies at the same provider.
  "AUDIT_COPY_BUCKET",
  "OBJECT_STORE_ACCESS_KEY_ID", "OBJECT_STORE_BUCKET", "OBJECT_STORE_ENDPOINT", "OBJECT_STORE_PATH_STYLE", "OBJECT_STORE_REGION",
  "OBJECT_STORE_SECRET_ACCESS_KEY",
  // Cloudflare Turnstile: the server's siteverify call, and the widget script the browser loads.
  "TURNSTILE_SECRET_KEY", "TURNSTILE_SITE_KEY",
  // Cloudflare for SaaS: own domains of clinics (src/modules/public-site/domains/adapter.ts).
  "CF_SAAS_TOKEN", "CF_SAAS_ZONE_ID",
  // The Meta WhatsApp Cloud API (src/modules/messaging/cloud/config.ts WHATSAPP_VARS).
  "WHATSAPP_APP_SECRET", "WHATSAPP_GRAPH_VERSION", "WHATSAPP_OTP_ACCESS_TOKEN", "WHATSAPP_OTP_PHONE_NUMBER_ID", "WHATSAPP_VERIFY_TOKEN",
];
// Harness-set values, database URLs, deployment labels, limits and switches: none makes an outside call.
const INTERNAL = [
  "APP_POOL_MAX", "AFTERCARE_OTP_SECRET", "ALERT_DEDUPE_SECONDS", "ALERT_MAX_PER_HOUR", "ALERT_SOURCE", "ALLOW_INSECURE_APP_URL", "APP_DATABASE_URL",
  "APP_HOST", "APP_RELEASE_DIGEST", "APP_URL", "AUTH_DATABASE_URL", "BETTER_AUTH_SECRET", "BOOKING_HOST", "CLINIC_CNAME_TARGET", "CLINIC_SITE_DOMAIN", "DATABASE_URL", "DB_LOCAL",
  "DEPLOY_ENV", "EXECUTOR_DATABASE_URL", "HEALTH_PROBE_TOKEN", "HOSTNAME", "IMPORT_HMAC_SECRET", "KEK_FILE", "NEXT_RUNTIME", "NODE_ENV",
  "OPS_BACKUP_MAX_AGE_HOURS", "OPS_OUTBOX_BACKLOG_SECONDS", "OPS_WORKER_FAILING_SECONDS", "OPS_WORKER_STALE_SECONDS",
  "PIXEL_CONSENT_SECRET", "PIXEL_TEST_STUB_ORIGIN", "PORT", "PUBLIC_BOOKING_HMAC_SECRET", "SITE_DOMAIN_ADAPTER", "SITE_HOST", "SITE_PROBE_SECRET", "TRUSTED_IP_HEADER", "USER",
  "OPERATOR_DATABASE_URL", "VENDOR_DATABASE_URL", "VENDOR_HOST", "VENDOR_URL", "VITEST", "WORKER_BOOKING_PURGE_GRACE_MINUTES", "WORKER_DAILY_INTERVAL_MS",
  "WORKER_FAST_INTERVAL_MS", "WORKER_HEARTBEAT_FILE", "WORKER_ID", "WORKER_MAINTENANCE_INTERVAL_MS", "WORKER_MAX_EXPORTS_PER_TICK",
  "WORKER_ONCE", "WORKER_OUTBOX_LEASE_SECONDS", "WORKER_OUTBOX_LIMIT",
  // RESIDENCY_<KIND>_PROVIDER / _REGION / _COUNTRY (residency/config.ts envKey): labels the deployment declares.
  "RESIDENCY_*",
];
// The only reads by a computed name. Each one's names are taken from the list or template next to it.
const COMPUTED = new Set([
  "src/app/vendor/_lib/server.ts", // env(name), called with literals (read below)
  "src/lib/object-store/config.ts", "src/lib/production-config.ts", // OBJECT_STORE_VARS
  "src/modules/messaging/cloud/config.ts", // WHATSAPP_VARS
  "src/modules/public-site/hosts/index.ts", // turnstileKeys: TURNSTILE_SITE_KEY_<n>, TURNSTILE_SECRET_KEY_<n> (dropped by the TURNSTILE_ pattern)
  "src/modules/platform/residency/config.ts", // envKey: RESIDENCY_${kind}_${field}
]);

const files = walk("src");
const text = new Map(files.map((f) => [f, read(f)]));
// process.env is also read under other names: an alias (`const e = process.env`, `opts.env ?? process.env`), a parameter default
// (`env: Env = process.env`), or the first parameter of the function it is passed to. A file's names are read like `env`; any
// other bare use (destructured, spread, enumerated, a later argument) cannot be followed and fails. One step only: a receiver
// passed on again (an alias of an alias, a callee whose own callee takes it) is not followed, so keep env reads at that step.
const receivers = new Map(files.map((f) => [f, new Set(["env"])]));
const unseen: string[] = [];
const callees = new Set<string>();
for (const [f, s] of text) {
  for (const m of s.matchAll(/process\.env\b(?!\s*(\.|\?\.|\[))/g)) {
    const before = s.slice(s.lastIndexOf("\n", m.index) + 1, m.index);
    const bound = /^.*\b(\w+)\s*:\s*[^=:{}]*=\s*$/.exec(before) ?? /\b(\w+)\s*=\s*(?:[\w.?]+\s*\?\?\s*)?$/.exec(before);
    const call = /(?:^|[^\w.])(\w+)\(\s*$/.exec(before); // a plain call; a method (Object.keys) is not followed
    if (bound) receivers.get(f)!.add(bound[1]);
    else if (call) callees.add(call[1]);
    else if (!/[!=]==?\s*$/.test(before)) unseen.push(`${f}: ${before.trim()} process.env`);
  }
}
for (const c of callees) {
  const decl = new RegExp(`(?:function\\s+${c}\\s*\\(|const\\s+${c}\\s*=\\s*(?:async\\s*)?\\()\\s*(\\w+)`);
  const at = [...text].flatMap(([f, s]) => { const m = decl.exec(s); return m ? [[f, m[1]] as const] : []; });
  if (at.length === 1) receivers.get(at[0][0])!.add(at[0][1]);
  else unseen.push(`${c}(process.env): ${at.length} declarations in src`);
}
const found = new Set<string>();
const computedIn = new Set<string>();
for (const [f, s] of text) {
  const names = [...receivers.get(f)!];
  for (const re of [
    /process\.env\.([A-Z][A-Z0-9_]*)/g,
    /process\.env\[\s*["']([A-Z][A-Z0-9_]*)["']\s*\]/g,
    /\benv\(\s*["']([A-Z][A-Z0-9_]*)["']\s*\)/g,
    ...names.flatMap((r) => [new RegExp(`\\b${r}\\??\\.([A-Z][A-Z0-9_]*)\\b`, "g"), new RegExp(`\\b${r}\\[\\s*["']([A-Z][A-Z0-9_]*)["']\\s*\\]`, "g")]),
  ]) for (const m of s.matchAll(re)) found.add(m[1]);
  for (const m of s.matchAll(/export const [A-Z][A-Z0-9_]*_VARS = \[([\s\S]*?)\] as const/g)) {
    for (const n of m[1].matchAll(/"([A-Z][A-Z0-9_]*)"/g)) found.add(n[1]);
  }
  if (/`RESIDENCY_\$\{/.test(s)) found.add("RESIDENCY_*");
  if (["process\\.env", ...names].some((r) => new RegExp(`\\b${r}\\[\\s*(?!["'])`).test(s))) computedIn.add(f);
}

const script = read("scripts/ui-run.sh");
const pattern = new RegExp(/^OUTSIDE_ENV='([^']+)'$/m.exec(script)?.[1] ?? "(?!)");
const server = /exec env -i ([\s\S]*?)node (?:--[\w=-]+ )*server\.js/.exec(script)?.[1] ?? ""; // node flags allowed
// The system variables the server keeps: SYS=(PATH="$PATH"); for v in LANG …; do … SYS+=(…)
const sys = /^SYS=\(([A-Z_]+)="\$[A-Z_]+"\); for v in ([A-Z_ ]+); do/m.exec(script);

describe("ui-run.sh keeps browser runs off outside services", () => {
  it("reads every environment name src uses, and each one is classified", () => {
    for (const anchor of ["OBJECT_STORE_ENDPOINT", "WHATSAPP_OTP_ACCESS_TOKEN", "ALERT_WEBHOOK_URL", "TURNSTILE_SECRET_KEY", "VENDOR_URL"]) {
      expect(found, `extraction lost ${anchor}`).toContain(anchor);
    }
    expect([...computedIn].sort(), "a read by a computed name: list its names here").toEqual([...COMPUTED].sort());
    expect(unseen, "process.env reached in a way this scan cannot follow: read names explicitly").toEqual([]);
    expect([...found].filter((n) => !OUTSIDE.includes(n) && !INTERNAL.includes(n)), "classify as OUTSIDE or INTERNAL").toEqual([]);
    expect([...OUTSIDE, ...INTERNAL].filter((n) => !found.has(n)), "no longer read by src: remove").toEqual([]);
  });

  it("drops every outside-service name, and only those, before anything starts", () => {
    expect(OUTSIDE.filter((n) => !pattern.test(n)), "OUTSIDE_ENV misses").toEqual([]);
    expect(INTERNAL.filter((n) => pattern.test(n.replace("*", "KIND_PROVIDER"))), "OUTSIDE_ENV drops a harness name").toEqual([]);
    const drop = script.indexOf("for v in $(compgen -e); do if [[ $v =~ $OUTSIDE_ENV ]]; then unset \"$v\"; fi; done");
    expect(drop).toBeGreaterThan(0);
    const dbs = script.indexOf("unset DATABASE_URL APP_DATABASE_URL AUTH_DATABASE_URL VENDOR_DATABASE_URL OPERATOR_DATABASE_URL EXECUTOR_DATABASE_URL\n");
    expect(dbs, "the caller's database URLs are dropped right after").toBeGreaterThan(drop);
    for (const later of ['pnpm run build > "$OUT/build.log"', 'pnpm exec vitest run --config tests/ui/seeds/vitest.config.ts "$SEED"', 'server.js > "$OUT/server.log"', '"$SPEC" "$OUT" >']) {
      expect(script.indexOf(later), later).toBeGreaterThan(dbs);
    }
    // The two lines themselves, run by bash: the outside names go, a harness name stays.
    const lines = script.split("\n").filter((l) => l.startsWith("OUTSIDE_ENV=") || l.startsWith("for v in $(compgen -e)")).join("\n");
    const left = execFileSync("bash", ["-c", `set -euo pipefail\n${lines}\ncompgen -e | grep -E '^(OBJECT_STORE_|WHATSAPP_|ALERT_WEBHOOK_|TURNSTILE_|APP_URL$)' || true`], {
      encoding: "utf8",
      env: { PATH: process.env.PATH, NODE_ENV: "test", OBJECT_STORE_ENDPOINT: "http://outside.invalid", WHATSAPP_OTP_ACCESS_TOKEN: "x", ALERT_WEBHOOK_URL: "x", TURNSTILE_SITE_KEY: "x", APP_URL: "http://localhost:1" },
    });
    expect(left.trim().split("\n")).toEqual(["APP_URL"]);
  });

  // Not about the environment, but about the same script: the lines that name the evidence folder, run by bash twice with the clock stopped.
  it("gives two runs of one spec in one second an evidence folder each", () => {
    const lines = script.split("\n").filter((l) => /^(RUNS|OUT)=/.test(l)).join("\n");
    const base = mkdtempSync(join(tmpdir(), "ui-run-out-"));
    try {
      const run = () => execFileSync("bash", ["-c", `set -euo pipefail\ndate() { echo 1; }\nROOT=/nonexistent NAME=kasir\n${lines}\necho "$OUT"`], {
        encoding: "utf8", env: { PATH: process.env.PATH, NODE_ENV: "test", UI_RUN_OUT: `${base}/runs` } }).trim();
      const dirs = [run(), run()];
      expect(new Set(dirs).size).toBe(2);
      for (const d of dirs) {
        expect(d.startsWith(`${base}/runs/kasir-1`)).toBe(true);
        expect(statSync(d).isDirectory()).toBe(true);
      }
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });

  it("starts the server from an allow-list that names no outside service", () => {
    expect(server).not.toBe("");
    expect(server.startsWith('"${SYS[@]}" '), "the system variables first").toBe(true);
    expect(sys, "the SYS allow-list line").not.toBeNull();
    const named = [sys![1], ...sys![2].trim().split(/\s+/), ...[...server.matchAll(/(?:^|\s)([A-Z][A-Z0-9_]*)=/g)].map((m) => m[1])];
    expect(named).toEqual(expect.arrayContaining(["PATH", "NODE_ENV", "APP_DATABASE_URL", "AUTH_DATABASE_URL", "BETTER_AUTH_SECRET", "KEK_FILE"]));
    expect(named.filter((n) => OUTSIDE.includes(n) || pattern.test(n))).toEqual([]);
    expect(named).not.toContain("DATABASE_URL");
    expect(named).not.toContain("TEST_DATABASE_URL");
  });

  it("passes no outside-service name in any nightly run", () => {
    const runs = execFileSync("bash", ["scripts/ui-nightly.sh"], { encoding: "utf8", env: { ...process.env, UI_NIGHTLY_PLAN: "1" } }).trim().split("\n");
    expect(runs.length).toBeGreaterThan(50);
    const passed = runs.flatMap((r) => r.split(" ").slice(1).map((a) => a.split("=")[0]));
    expect(passed.filter((n) => pattern.test(n))).toEqual([]);
  });
});
