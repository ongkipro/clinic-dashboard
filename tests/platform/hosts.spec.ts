// T-005 HTTP negatives: the production (standalone) Next.js server running
// src/proxy.ts. The suite runs `next build` (`next dev` would rewrite tsconfig.json),
// then copies the standalone output to a temporary directory and serves it from there,
// so a concurrent build that rewrites .next cannot break the running server. Requests carry each host's Host header; refused
// requests must get the proxy's 404 (x-host-policy: refused) before any route renders.
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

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
let server: ChildProcess;
let serverStderr = "";

// Full response (headers and body) for the vendor-host header checks.
async function fetchRaw(
  host: string,
  path: string,
  init: { method?: string; headers?: Record<string, string>; body?: string } = {},
): Promise<{ status: number; headers: import("node:http").IncomingHttpHeaders; body: string }> {
  const { request } = await import("node:http");
  return new Promise((resolve, reject) => {
    const req = request(
      { host: "127.0.0.1", port: PORT, path, method: init.method ?? "GET", headers: { host, ...init.headers } },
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
      HOSTNAME: "127.0.0.1",
      APP_HOST: HOSTS.app,
      BOOKING_HOST: HOSTS.booking,
      VENDOR_HOST: HOSTS.vendor,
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
}, 180_000);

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

  it("vendor routes are refused on every non-vendor host", async () => {
    for (const host of [HOSTS.app, HOSTS.booking, "unknown.test"]) {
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
      const r = await fetchRaw(HOSTS.vendor, path);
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
      const r = await fetchRaw(HOSTS.app, path);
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
    for (const host of [HOSTS.booking, HOSTS.vendor, "unknown.test"]) {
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

  it("unknown hosts are refused for every path", async () => {
    for (const path of ["/", "/saya", "/klinik-a"]) {
      expect(await get("unknown.test", path), path).toEqual({ status: 404, refused: true });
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
