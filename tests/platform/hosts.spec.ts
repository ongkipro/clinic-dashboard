// T-005 HTTP negatives: the production (standalone) Next.js server running
// src/proxy.ts. The suite runs `next build` (`next dev` would rewrite tsconfig.json),
// then copies the standalone output to a temporary directory and serves it from there,
// so a concurrent build that rewrites .next cannot break the running server. Requests carry each host's Host header; refused
// requests must get the proxy's 404 (x-host-policy: refused) before any route renders.
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAuth } from "../../src/auth/server";
import { APP_GROUP_ROLE, AUTH_GROUP_ROLE, VENDOR_GROUP_ROLE } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { createHarness, type Harness } from "../rls/harness";

const ROOT = join(import.meta.dirname, "../..");
// HYG-011: a port the OS reports free (a random pick in 4000-5999 could collide with another
// project's server on this shared host), taken once before the server starts.
let PORT = 0;
async function freePort(): Promise<number> {
  const { createServer } = await import("node:net");
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.once("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address() as { port: number };
      s.close(() => resolve(port));
    });
  });
}
const HOSTS = { app: "app.test", booking: "booking.test", vendor: "vendor.test" };
const NO_CLINIC = "10.1.2.3"; // an address is never a clinic's own domain, so the database is not asked (this server has none)
const CLINICS = "klinik.test"; // the clinics' own hosts are <slug>.klinik.test (DOM-1)
// Verifikasi opens only for a sign-in that still owes its code (src/app/(auth)/step-guard.ts looks for this cookie).
const OWES_CODE = { cookie: "better-auth.two_factor=x; __Host-vendor.two_factor=x" };
let server: ChildProcess;
let serverStderr = "";

// Full response (headers and body) for the vendor-host header checks.
async function fetchRaw(
  host: string,
  path: string,
  init: { method?: string; headers?: Record<string, string>; body?: string; port?: number } = {},
): Promise<{ status: number; headers: import("node:http").IncomingHttpHeaders; body: string }> {
  const { request } = await import("node:http");
  return new Promise((resolve, reject) => {
    const req = request(
      { host: "127.0.0.1", port: init.port ?? PORT, path, method: init.method ?? "GET", headers: { host, ...init.headers } },
      (res) => {
        let body = "";
        res.setEncoding("utf8");
        res.on("data", (c) => (body += c));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
      },
    );
    req.on("error", reject);
    req.end(init.body);
  });
}

async function get(
  host: string,
  path: string,
): Promise<{ status: number; refused: boolean; location?: string }> {
  const { request } = await import("node:http");
  return new Promise((resolve, reject) => {
    const req = request(
      { host: "127.0.0.1", port: PORT, path, method: "GET", headers: { host }, insecureHTTPParser: false },
      (res) => {
        res.resume();
        const out = { status: res.statusCode ?? 0, refused: res.headers["x-host-policy"] === "refused" };
        resolve(res.headers.location ? { ...out, location: res.headers.location } : out);
      },
    );
    req.on("error", reject);
    req.end();
  });
}

const NEXT = join(ROOT, "node_modules/next/dist/bin/next");
const SERVE = mkdtempSync(join(tmpdir(), "hosts-spec-"));

beforeAll(async () => {
  execFileSync(process.execPath, [NEXT, "build"], {
    cwd: ROOT,
    env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1" },
    stdio: ["ignore", "ignore", "inherit"],
  });
  // verbatimSymlinks keeps pnpm's relative links pointing inside the copy.
  cpSync(join(ROOT, ".next/standalone"), SERVE, { recursive: true, verbatimSymlinks: true });
  cpSync(join(ROOT, ".next/static"), join(SERVE, ".next/static"), { recursive: true, verbatimSymlinks: true });
  PORT = await freePort();
  server = spawn(process.execPath, [join(SERVE, "server.js")], {
    cwd: SERVE,
    env: {
      ...process.env,
      NEXT_TELEMETRY_DISABLED: "1",
      NODE_ENV: "production",
      PORT: String(PORT),
      HOSTNAME: "0.0.0.0",
      APP_HOST: HOSTS.app,
      BOOKING_HOST: HOSTS.booking,
      VENDOR_HOST: HOSTS.vendor,
      CLINIC_SITE_DOMAIN: CLINICS,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  // HYG-011: keep the server's output (last 8 KB) so a failed start says why (CI 42174727148
  // attempt 1 failed here with no output), and stop waiting as soon as the server exits.
  let output = "";
  const keep = (b: Buffer) => void (output = (output + b.toString()).slice(-8192));
  server.stdout!.on("data", keep);
  server.stderr!.on("data", (b: Buffer) => {
    keep(b);
    serverStderr = (serverStderr + b.toString()).slice(-32768);
  });
  const started = Date.now();
  for (let i = 0; i < 300; i++) {
    if (server.exitCode !== null || server.signalCode !== null) break;
    try {
      await get(HOSTS.app, "/");
      return;
    } catch {
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  const state = server.exitCode !== null || server.signalCode !== null ? `exited (code ${server.exitCode}, signal ${server.signalCode})` : "still running, not answering";
  throw new Error(`next start did not come up on 127.0.0.1:${PORT} after ${Date.now() - started} ms: ${state}\n--- server output ---\n${output}`);
}, 600_000); // a whole production build beside other tests: 163 s on one CI runner, over 180 s on another (runs 52005660550, 52006842434)

afterAll(async () => {
  if (server && server.exitCode === null) {
    const exited = new Promise((r) => server.once("exit", r));
    server.kill("SIGTERM");
    await exited;
  }
  rmSync(SERVE, { recursive: true, force: true });
});

describe("host isolation over HTTP (ARCH-3, SEC-21)", { timeout: 60_000 }, () => {
  it("/saya and /persetujuan are refused on the booking and vendor hosts", async () => {
    for (const host of [HOSTS.booking, HOSTS.vendor]) {
      for (const path of ["/saya", "/persetujuan", "/saya/akses-vendor"]) {
        expect(await get(host, path), `${host}${path}`).toEqual({ status: 404, refused: true });
      }
    }
  });

  it("/saya and /persetujuan pass the proxy on the app host", async () => {
    for (const path of ["/saya", "/persetujuan"]) {
      // No page exists yet, so Next answers 404 itself; the proxy must not refuse it.
      expect((await get(HOSTS.app, path)).refused, path).toBe(false);
    }
    expect(await get(HOSTS.app, "/")).toEqual({ status: 200, refused: false });
  });

  it("the auth API and sign-in screens are refused on the booking and vendor hosts", async () => {
    for (const host of [HOSTS.booking, HOSTS.vendor]) {
      for (const path of ["/api/auth/sign-in/email", "/api/auth/get-session", "/masuk", "/terkunci"]) {
        expect(await get(host, path), `${host}${path}`).toEqual({ status: 404, refused: true });
      }
    }
    expect((await get(HOSTS.app, "/masuk")).status).toBe(200);
  });

  it("public routes are refused on the app host", async () => {
    for (const path of ["/klinik-a", "/klinik-a/booking", "/aftercare/x", "/api/v1/public/otp"]) {
      expect(await get(HOSTS.app, path), path).toEqual({ status: 404, refused: true });
    }
  });

  it("a dotted or unknown root file is refused on the app host, never the /{slug} error page (HYG-AUDIT-97)", async () => {
    for (const path of ["/ads.txt", "/.env", "/wp_login", "/a.b/perawatan", "/favicon.ico"]) {
      const r = await fetchRaw(HOSTS.app, path);
      expect([r.status, r.headers["x-host-policy"]], path).toEqual([404, "refused"]);
    }
  });

  it("vendor routes are refused on every non-vendor host", async () => {
    for (const host of [HOSTS.app, HOSTS.booking, NO_CLINIC]) {
      for (const path of ["/vendor", "/vendor/tenant", "/api/v1/vendor/tenants"]) {
        expect(await get(host, path), `${host}${path}`).toEqual({ status: 404, refused: true });
      }
    }
  });

  it("encoded and non-canonical forms of vendor routes are refused on the app host", async () => {
    for (const path of ["/%76endor", "/api/v1/%76endor/x", "/Vendor", "/vendor%2Fx", "/kl%69nik-a"]) {
      expect(await get(HOSTS.app, path), path).toEqual({ status: 404, refused: true });
    }
    // Next.js collapses duplicate slashes with a redirect before the proxy runs; the
    // redirect target is then refused.
    const dup = await get(HOSTS.app, "//vendor");
    expect(dup.status).toBe(308);
    expect(await get(HOSTS.app, new URL(dup.location ?? "", "http://x").pathname)).toEqual({
      status: 404,
      refused: true,
    });
  });

  it("the component gallery is refused in production", async () => {
    expect(await get(HOSTS.app, "/dev/galeri"), "/dev/galeri").toEqual({ status: 404, refused: true });
  });

  it("vendor pages carry a strict CSP with a per-response nonce, and every script carries it (SEC-21)", async () => {
    const seen = new Set<string>();
    for (const path of ["/vendor/masuk", "/vendor/verifikasi", "/vendor/aktifkan-2fa", "/vendor/tidak-ada/sama-sekali"]) {
      const r = await fetchRaw(HOSTS.vendor, path, { headers: OWES_CODE });
      // An unknown vendor path renders the vendor not-found inside the request-rendered
      // layout (streaming has started, so Next keeps 200 and adds noindex; docs not-found).
      expect(r.status, path).toBe(200);
      if (path.includes("tidak-ada")) expect(r.body).toContain("Halaman tidak ditemukan");
      const csp = String(r.headers["content-security-policy"] ?? "");
      const nonce = /script-src 'self' 'nonce-([A-Za-z0-9+/=]+)'/.exec(csp)?.[1];
      expect(nonce, `${path}: ${csp}`).toBeTruthy();
      expect(csp).toContain("frame-ancestors 'none'");
      expect(csp).toContain("object-src 'none'");
      expect(csp).not.toMatch(/unsafe-inline|unsafe-eval/);
      expect(seen.has(nonce!), "nonce reused").toBe(false);
      seen.add(nonce!);
      // Every <script> (inline or not) carries this response's nonce: none is blocked.
      const scripts = [...r.body.matchAll(/<script\b([^>]*)>/g)].map((m) => m[1]);
      expect(scripts.length, path).toBeGreaterThan(0);
      for (const attrs of scripts) expect(attrs, `${path}: <script${attrs}>`).toContain(`nonce="${nonce}"`);
      // No inline style attribute (the CSP refuses them); styles come from stylesheets.
      expect(r.body, path).not.toMatch(/<[a-z][^>]*\sstyle="/);
      expect(r.headers["cache-control"]).toContain("no-store");
    }
  });

  it("no Server Action runs on the vendor host: a progressive-enhancement form POST with an action id is refused", async () => {
    const boundary = "----vendorspec";
    const body = `--${boundary}\r\nContent-Disposition: form-data; name="$ACTION_ID_${"0".repeat(42)}"\r\n\r\n\r\n--${boundary}--\r\n`;
    for (const path of ["/vendor/tenant", "/vendor/masuk"]) {
      const r = await fetchRaw(HOSTS.vendor, path, { method: "POST", headers: { "content-type": `multipart/form-data; boundary=${boundary}` }, body });
      expect([r.status, r.headers["x-host-policy"]], path).toEqual([404, "refused"]);
    }
    const u = await fetchRaw(HOSTS.vendor, "/vendor/tenant", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "a=1" });
    expect([u.status, u.headers["x-host-policy"]]).toEqual([404, "refused"]);
  });

  it("the clinic auth API is not served on the vendor host, nor the vendor auth API on the app host", async () => {
    expect(await get(HOSTS.vendor, "/api/auth/get-session")).toEqual({ status: 404, refused: true });
    expect(await get(HOSTS.app, "/vendor/api/auth/get-session")).toEqual({ status: 404, refused: true });
  });

  it("app-host pages carry a strict nonce CSP and security headers, and every script carries the nonce (SEC-4)", async () => {
    const seen = new Set<string>();
    for (const path of ["/", "/masuk", "/verifikasi", "/aktifkan-2fa", "/saya"]) {
      const r = await fetchRaw(HOSTS.app, path, { headers: OWES_CODE });
      expect(r.status, path).toBe(200);
      const csp = String(r.headers["content-security-policy"] ?? "");
      const nonce = /script-src 'self' 'nonce-([A-Za-z0-9+/=]+)'/.exec(csp)?.[1];
      expect(nonce, `${path}: ${csp}`).toBeTruthy();
      expect(csp).toContain("default-src 'self'");
      expect(csp).toContain("frame-ancestors 'none'");
      expect(csp).toContain("object-src 'none'");
      expect(csp).toContain("base-uri 'none'");
      expect(csp).toContain("form-action 'self'");
      expect(csp).not.toMatch(/unsafe-eval/);
      expect(csp).not.toMatch(/script-src[^;]*unsafe-inline/);
      expect(seen.has(nonce!), `nonce reused on ${path}`).toBe(false);
      seen.add(nonce!);
      const scripts = [...r.body.matchAll(/<script\b([^>]*)>/g)].map((m) => m[1]);
      expect(scripts.length, path).toBeGreaterThan(0);
      for (const attrs of scripts) expect(attrs, `${path}: <script${attrs}>`).toContain(`nonce="${nonce}"`);
      expect(r.headers["x-content-type-options"]).toBe("nosniff");
      expect(r.headers["referrer-policy"]).toBe("no-referrer");
      expect(String(r.headers["strict-transport-security"] ?? "")).toContain("max-age=");
      expect(String(r.headers["permissions-policy"] ?? "")).toContain("camera=()");
      expect(String(r.headers["cache-control"] ?? "")).toContain("no-store");
    }
    // Uploaded-file download/preview routes keep stricter sandboxed CSP rather than being downgraded to appCsp.
    for (const path of [
      "/keuangan/biaya/bukti/00000000-0000-0000-0000-000000000000",
      "/privasi/bukti/00000000-0000-0000-0000-000000000000",
      "/kepatuhan/berkas/00000000-0000-0000-0000-000000000000",
      "/pasien/foto/00000000-0000-0000-0000-000000000000",
    ]) {
      const r = await fetchRaw(HOSTS.app, path);
      expect(r.headers["content-security-policy"], path).toBe("default-src 'none'; sandbox");
    }
  });

  it("/api/health, /api/health/db, /api/health/worker and /api/health/backup serve APP_HOST only and fail closed without DB", async () => {
    for (const host of [HOSTS.booking, HOSTS.vendor, NO_CLINIC]) {
      for (const path of ["/api/health", "/api/health/db", "/api/health/worker", "/api/health/backup"]) {
        expect(await get(host, path), `${host}${path}`).toEqual({ status: 404, refused: true });
      }
    }
    const live = await fetchRaw(HOSTS.app, "/api/health");
    expect(live.status).toBe(200);
    expect(JSON.parse(live.body)).toEqual({ status: "ok" });
    expect(String(live.headers["cache-control"] ?? "")).toContain("no-store");

    const dbRes = await fetchRaw(HOSTS.app, "/api/health/db");
    expect(dbRes.status).toBe(503);
    expect(JSON.parse(dbRes.body)).toEqual({ status: "error", check: "db" });
    expect(String(dbRes.headers["cache-control"] ?? "")).toContain("no-store");
  });

  it("unknown hosts are refused for every path; a name that could be a clinic's own domain fails closed while the database does not answer", async () => {
    for (const path of ["/", "/saya", "/klinik-a"]) {
      expect(await get(NO_CLINIC, path), path).toEqual({ status: 404, refused: true });
    }
    for (const path of ["/", "/saya", "/vendor", "/api/v1/vendor/tenants", "/api/health", "/masuk"]) {
      expect((await get("unknown.test", path)).status, path).toBe(503);
    }
  });

  it("an address of two or more words that no page answers to: the proxy's 404 document, without a script (the CSP refuses one that has no nonce)", async () => {
    for (const [host, path] of [[HOSTS.app, "/saya/alamat-salah"], [HOSTS.app, "/pasien/a/b/c/d"], [HOSTS.app, "/api/v1/alamat-salah"]] as const) {
      const r = await fetchRaw(host, path, { headers: { accept: "text/html" } });
      expect(r.status, path).toBe(404);
      expect(r.body, path).toContain("Halaman tidak ditemukan");
      expect(r.body, path).not.toContain("<script");
      expect(r.body, path).not.toContain("alamat-salah");
      const csp = String(r.headers["content-security-policy"] ?? "");
      expect(csp, path).toMatch(/script-src 'self' 'nonce-/);
      expect(csp).not.toMatch(/script-src[^;]*unsafe-inline/);
      expect(String(r.headers["cache-control"])).toContain("no-store");
      const other = await fetchRaw(host, path, { headers: { accept: "application/json" } });
      expect([other.status, other.body], path).toEqual([404, ""]);
    }
  });

  it("dynamic date-filtered app routes do not throw cacheComponents prerender errors", async () => {
    const before = serverStderr.length;
    for (const path of [
      "/saya",
      "/saya/komisi",
      "/keuangan/kewajiban",
      "/keuangan/biaya",
      "/keuangan/buku-besar",
      "/keuangan/pajak",
      "/lead/survei",
    ]) {
      const res = await fetchRaw(HOSTS.app, path);
      expect(res.headers["x-host-policy"], path).toBeUndefined();
      expect(res.status, path).toBe(200);
      expect(res.body, path).not.toContain("NEXT_HTTP_ERROR_FALLBACK;404");
    }
    const delta = serverStderr.slice(before);
    expect(delta).not.toContain("unstable value `new Date()`");
    expect(delta).not.toContain("blocking-prerender-current-time");
  });
});

// HYG-AUDIT-93 (DEC-219): the site rewrite over HTTP with production's HOSTNAME (Dockerfile and both compose files: 0.0.0.0),
// and the startup refusal of a loopback IP, which Next would rename so every rewrite (site and clinic pages) left the server.
// Each case starts its own server from the same standalone copy; the suite's server above has no SITE_HOST.
// DEPLOY_ENV is removed, so robots.txt also proves that an unset DEPLOY_ENV keeps the site out of search engines.
describe("the site host over HTTP (HYG-AUDIT-93)", { timeout: 90_000 }, () => {
  const SITE = "site.test";
  async function startSite(hostname: string) {
    const port = await freePort();
    const env: NodeJS.ProcessEnv = {
      ...process.env, NEXT_TELEMETRY_DISABLED: "1", NODE_ENV: "production", PORT: String(port), HOSTNAME: hostname,
      APP_HOST: HOSTS.app, BOOKING_HOST: HOSTS.booking, VENDOR_HOST: HOSTS.vendor, SITE_HOST: SITE, CLINIC_SITE_DOMAIN: CLINICS,
    };
    delete env.DEPLOY_ENV;
    const proc = spawn(process.execPath, [join(SERVE, "server.js")], { cwd: SERVE, env, stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    const keep = (b: Buffer) => void (output = (output + b.toString()).slice(-8192));
    proc.stdout!.on("data", keep);
    proc.stderr!.on("data", keep);
    const exit = new Promise<number | null>((resolve) => proc.once("exit", (code) => resolve(code)));
    const stop = async () => {
      if (proc.exitCode === null && proc.signalCode === null) {
        proc.kill("SIGTERM");
        await exit;
      }
    };
    return { proc, port, exit, stop, output: () => output };
  }
  // The first answer to the site's Beranda once the server listens (undefined if it exits first).
  async function firstAnswer(s: Awaited<ReturnType<typeof startSite>>) {
    let home: Awaited<ReturnType<typeof fetchRaw>> | undefined;
    for (let i = 0; i < 300 && s.proc.exitCode === null && !home; i++) {
      home = await fetchRaw(SITE, "/", { port: s.port }).catch(async () => {
        await new Promise((r) => setTimeout(r, 100));
        return undefined;
      });
    }
    return home;
  }

  it("HOSTNAME=0.0.0.0: every site path renders through the internal rewrite, with the nonce CSP; /klinikmu stays refused", async () => {
    const s = await startSite("0.0.0.0");
    try {
      expect((await firstAnswer(s))?.status, s.output()).toBe(200);
      for (const path of ["/", "/keamanan", "/kebijakan-privasi", "/robots.txt", "/sitemap.xml"]) {
        const r = await fetchRaw(SITE, path, { port: s.port });
        expect(r.status, path).toBe(200);
        expect(r.headers["x-host-policy"], path).toBeUndefined();
        expect(r.headers["cache-control"], path).toBe("private, no-store");
      }
      const page = await fetchRaw(SITE, "/keamanan", { port: s.port });
      const nonce = /script-src 'self' 'nonce-([A-Za-z0-9+/=]+)'/.exec(String(page.headers["content-security-policy"] ?? ""))?.[1];
      expect(nonce, String(page.headers["content-security-policy"])).toBeTruthy();
      expect(page.body).toContain(`nonce="${nonce}"`);
      expect(page.body).toContain("Keamanan");
      expect((await fetchRaw(SITE, "/robots.txt", { port: s.port })).body).toBe("User-agent: *\nDisallow: /\n");
      for (const path of ["/klinikmu", "/klinikmu/keamanan", "/robots.txt", "/sitemap.xml"]) {
        const r = await fetchRaw(HOSTS.app, path, { port: s.port });
        expect([r.status, r.headers["x-host-policy"]], path).toEqual([404, "refused"]);
      }
      expect((await fetchRaw(SITE, "/favicon.ico", { port: s.port })).headers["x-host-policy"]).toBe("refused");
    } finally {
      await s.stop();
    }
  });

  // Next 16.4 does not end the process when register() throws: it logs the error and keeps its prepare promise rejected, so
  // every request on every host answers 500 and the health check never passes (first written expecting exit 1).
  it("HOSTNAME=127.0.0.1: the startup check fails, so every request answers 500, the health check included (src/instrumentation.ts)", async () => {
    const s = await startSite("127.0.0.1");
    try {
      expect((await firstAnswer(s))?.status, s.output()).toBe(500);
      for (const [host, path] of [[HOSTS.app, "/api/health"], [HOSTS.app, "/api/health/db"], [HOSTS.app, "/masuk"], [SITE, "/keamanan"]] as const) {
        expect((await fetchRaw(host, path, { port: s.port })).status, `${host}${path}`).toBe(500);
      }
      expect(s.output()).toContain("HOSTNAME=127.0.0.1: serve on 0.0.0.0 or localhost");
    } finally {
      await s.stop();
    }
  });
});

// Go-live: the server as deploy/production/compose.yaml starts it (DEPLOY_ENV=production, https addresses, a database, a key file). Complete values serve; one
// missing, demo or local value and nothing is served, the health check included, so Coolify never puts such a container in front of a clinic
// (src/lib/production-config.ts; the whole list of values in tests/platform/production-config.test.ts).
describe("the start in production mode", { timeout: 90_000 }, () => {
  const secret = () => randomBytes(48).toString("base64");
  const PASSWORD = "kuda-laut berenang 2026"; // synthetic
  let h: Harness;
  let env: Record<string, string>;
  beforeAll(async () => {
    h = await createHarness();
    const [app, auth, vendor] = [await h.createLoginRole("", [APP_GROUP_ROLE]), await h.createLoginRole("", [AUTH_GROUP_ROLE]), await h.createLoginRole("", [VENDOR_GROUP_ROLE])];
    const kek = join(SERVE, "kek-production-start");
    writeFileSync(kek, `1:${randomBytes(32).toString("base64")}\ncurrent=1\n`, { mode: 0o400 });
    env = {
      DEPLOY_ENV: "production", HOSTNAME: "0.0.0.0", APP_HOST: HOSTS.app, BOOKING_HOST: HOSTS.booking, VENDOR_HOST: HOSTS.vendor, CLINIC_SITE_DOMAIN: CLINICS, SITE_DOMAIN_ADAPTER: "off",
      APP_URL: `https://${HOSTS.app}`, VENDOR_URL: `https://${HOSTS.vendor}`, TRUSTED_IP_HEADER: "cf-connecting-ip", KEK_FILE: kek,
      APP_DATABASE_URL: h.urlAs(app), AUTH_DATABASE_URL: h.urlAs(auth), VENDOR_DATABASE_URL: h.urlAs(vendor),
      BETTER_AUTH_SECRET: secret(), AFTERCARE_OTP_SECRET: secret(), IMPORT_HMAC_SECRET: secret(), PIXEL_CONSENT_SECRET: secret(), PUBLIC_BOOKING_HMAC_SECRET: secret(), SITE_PROBE_SECRET: secret(),
    };
  });
  afterAll(() => h?.close());

  async function start(change: Record<string, string | undefined> = {}) {
    const port = await freePort();
    const all: NodeJS.ProcessEnv = { PATH: process.env.PATH, NODE_ENV: "production", NEXT_TELEMETRY_DISABLED: "1", PORT: String(port), ...env, ...change };
    for (const k of Object.keys(all)) if (all[k] === undefined) delete all[k];
    const proc = spawn(process.execPath, [join(SERVE, "server.js")], { cwd: SERVE, env: all, stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    const keep = (b: Buffer) => void (output = (output + b.toString()).slice(-8192));
    proc.stdout!.on("data", keep);
    proc.stderr!.on("data", keep);
    const exit = new Promise((r) => proc.once("exit", r));
    for (let i = 0; i < 300 && proc.exitCode === null; i++) {
      if (await fetchRaw(HOSTS.app, "/api/health", { port }).catch(() => undefined)) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    const stop = async () => { if (proc.exitCode === null && proc.signalCode === null) { proc.kill("SIGTERM"); await exit; } };
    return { port, stop, output: () => output };
  }

  it("complete values: the health routes answer without details, and a sign-in gives only Secure, HttpOnly cookies of its own host", async () => {
    const pool = await openAppPool({ connectionString: env.AUTH_DATABASE_URL, max: 1 }, AUTH_GROUP_ROLE);
    const accounts = createAuth({ pool, baseURL: env.APP_URL, secret: env.BETTER_AUTH_SECRET, roles: async () => [] });
    await accounts.createStaffAccount({ email: "mulai@klinik-sintetis.test", password: PASSWORD, name: "Staf Mulai" });
    await pool.end();
    const s = await start();
    try {
      for (const [path, status] of [["/api/health", 200], ["/api/health/db", 200]] as const) expect((await fetchRaw(HOSTS.app, path, { port: s.port })).status, `${path}\n${s.output()}`).toBe(status);
      for (const path of ["/api/health/worker", "/api/health/backup"]) {
        const r = await fetchRaw(HOSTS.app, path, { port: s.port });
        expect(Object.keys(JSON.parse(r.body)).sort(), path).toEqual(["check", "status"]); // no reasons or counts without HEALTH_PROBE_TOKEN
        expect(String(r.headers["cache-control"]), path).toContain("no-store");
      }
      const signIn = (host: string, path: string) => fetchRaw(host, path, { port: s.port, method: "POST", body: JSON.stringify({ email: "mulai@klinik-sintetis.test", password: PASSWORD }),
        headers: { "content-type": "application/json", origin: `https://${host}`, "x-real-ip": "203.0.113.10" } });
      const clinic = await signIn(HOSTS.app, "/api/auth/sign-in/email");
      expect(clinic.status, clinic.body).toBe(200);
      const cookies = clinic.headers["set-cookie"] ?? [];
      expect(cookies.some((c) => c.startsWith("__Secure-better-auth.session_token="))).toBe(true);
      const vendor = (await signIn(HOSTS.vendor, "/vendor/api/auth/sign-in/email")).headers["set-cookie"] ?? [];
      expect(vendor.length).toBeGreaterThan(0);
      for (const c of [...cookies, ...vendor]) {
        expect(c).toMatch(/; Secure/i);
        expect(c).toMatch(/; HttpOnly/i);
        expect(c).toMatch(/; SameSite=(Lax|Strict)/i);
        expect(c).not.toMatch(/; Domain=/i);
      }
      for (const c of vendor) expect(c).toMatch(/^__Host-vendor\..*SameSite=Strict/i);
    } finally {
      await s.stop();
    }
  });

  it.each([
    ["no booking secret", { PUBLIC_BOOKING_HMAC_SECRET: undefined }, "PUBLIC_BOOKING_HMAC_SECRET"],
    ["the booking secret of a local run", { PUBLIC_BOOKING_HMAC_SECRET: "synthetic-public-booking-hmac-key-nonprod" }, "PUBLIC_BOOKING_HMAC_SECRET"],
    ["the switch for insecure addresses", { ALLOW_INSECURE_APP_URL: "1" }, "ALLOW_INSECURE_APP_URL"],
    ["no sign-in secret", { BETTER_AUTH_SECRET: undefined }, "BETTER_AUTH_SECRET"],
  ] as const)("%s: nothing is served, and the log names the variable, never its value", async (_what, change, name) => {
    const s = await start(change);
    try {
      for (const [host, path] of [[HOSTS.app, "/api/health"], [HOSTS.app, "/api/health/db"], [HOSTS.app, "/masuk"], [HOSTS.vendor, "/vendor/masuk"]] as const) {
        expect((await fetchRaw(host, path, { port: s.port })).status, `${host}${path}`).toBe(500);
      }
      expect(s.output()).toContain(name);
      expect(s.output()).not.toContain("hmac-key-nonprod");
    } finally {
      await s.stop();
    }
  });
});
