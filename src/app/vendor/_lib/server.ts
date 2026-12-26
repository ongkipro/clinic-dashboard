// Vendor console server side (SEC-21, PR-57, T-020 DEC-028). Configuration (ARCH-9):
//   VENDOR_URL            public origin of the vendor host, e.g. https://vendor.example.id
//                         (must match VENDOR_HOST)
//   AUTH_DATABASE_URL     login in clinic_auth (the shared account store)
//   VENDOR_DATABASE_URL   login in clinic_vendor only (EXECUTE on vendor_* functions)
//   OPERATOR_DATABASE_URL login in clinic_operator only (reads inside a support session); unset = no data page
//   BETTER_AUTH_SECRET    same secret as the clinic app (one account store)
//   TRUSTED_IP_HEADER     header the origin proxy sets to the client address (default
//                         x-real-ip); honoured only outside production and on staging
//                         (DEPLOY_ENV=staging): production always reads x-real-ip (ipHeader)
//
// Every database call names the caller by its vendor-surface session token only; the
// database resolves the account and the time the session last passed TOTP from
// auth_session (vendor_session, 0034). Neither this process nor the request names an actor.
// The client IP comes from ipHeader(), which the origin proxy (Traefik) must set and
// overwrite; the vendor host must not be reachable except through that proxy.
import "server-only";
import { headers } from "next/headers";
import type pg from "pg";
import { AUTH_GROUP_ROLE, OPERATOR_GROUP_ROLE, VENDOR_GROUP_ROLE } from "../../../db/rls/context";
import { openAppPool } from "../../../db/rls/pool";
import { type Auth, createAuth } from "../../../auth/server";
import { withAuthorityRecheck } from "../../../modules/vendor/authority";
import { type Around, readAround } from "../../../modules/vendor/home/home";
import { logVendorPasswordChange } from "../../../modules/vendor/staff/staff";
import { envOf } from "../../../modules/platform/residency";

let auth: Promise<Auth> | undefined;
let pool: Promise<pg.Pool> | undefined;

function env(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is required for the vendor console`);
  return v;
}

// The vendor host is DNS-only behind Coolify's Traefik (AGENTS.md; OD-I9 proxies staging only). Traefik's default entrypoints set no
// forwardedHeaders.trustedIPs, so it deletes a client-sent X-Real-Ip (and every X-Forwarded-*) and sets X-Real-Ip to the TCP peer;
// it passes every OTHER header through untouched. So in production the vendor reads x-real-ip whatever TRUSTED_IP_HEADER says (one
// process serves the Cloudflare-proxied booking host too, which may need cf-connecting-ip): a cf-connecting-ip or x-forwarded-for
// sent straight to the origin would otherwise choose the address the IP allowlist and the vendor log see (HYG-012 / GAP-27).
// Staging (DEPLOY_ENV=staging, every host behind Cloudflare, OD-I9) keeps its configured header; the origin's 443 must still be
// limited to Cloudflare ranges there (deploy/staging/README.md). A `demo` deployment reads x-real-ip too: behind Cloudflare that is
// the edge address, so an enforced allowlist there fails closed (enforcement is off by default, DEC-141).
export function ipHeader(): string {
  const e = process.env;
  if (e.NODE_ENV === "production" && envOf(e.DEPLOY_ENV) !== "staging") return "x-real-ip";
  const h = (e.TRUSTED_IP_HEADER ?? "x-real-ip").toLowerCase();
  if (!/^[a-z0-9-]{1,64}$/.test(h)) throw new Error("TRUSTED_IP_HEADER must be a header name");
  return h;
}

export function vendorOrigin(): string {
  const url = new URL(env("VENDOR_URL"));
  const e = process.env;
  const loopback = url.hostname === "localhost" || url.hostname.endsWith(".localhost") || url.hostname === "127.0.0.1";
  const insecureOk = loopback && (e.NODE_ENV !== "production" || e.ALLOW_INSECURE_APP_URL === "1");
  if (url.protocol !== "https:" && !insecureOk) throw new Error("VENDOR_URL must use https");
  if (url.origin !== env("VENDOR_URL").replace(/\/$/, "")) throw new Error("VENDOR_URL must be an origin only");
  if (e.VENDOR_HOST && e.VENDOR_HOST !== url.host) throw new Error("VENDOR_URL host must equal VENDOR_HOST");
  return url.origin;
}

export function vendorAuth(): Promise<Auth> {
  auth ??= (async () => {
    const authPool = await openAppPool({ connectionString: env("AUTH_DATABASE_URL"), max: 3 }, AUTH_GROUP_ROLE, "vendor-auth");
    return createAuth({
      pool: authPool,
      baseURL: vendorOrigin(),
      secret: env("BETTER_AUTH_SECRET"),
      surface: "vendor",
      // Vendor accounts hold no clinic roles here: TOTP is required for all (IAM-10).
      roles: async () => [],
      ipAddressHeaders: [ipHeader()],
      allowAddress: async (ip) =>
        (await (await vendorPool()).query<{ ok: boolean }>(`select public.vendor_console_ip_allowed($1) as ok`, [ip])).rows[0].ok,
      // SEC-16 (HYG-AUDIT-62): the account's own password change goes to the vendor log.
      onPasswordChanged: async ({ token, headers }) => {
        await logVendorPasswordChange(await vendorPool(), token, headers.get(ipHeader()) ?? "");
      },
    });
  })().catch((e) => {
    auth = undefined;
    throw e;
  });
  return auth;
}

export function vendorPool(): Promise<pg.Pool> {
  pool ??= openAppPool({ connectionString: env("VENDOR_DATABASE_URL"), max: 3 }, VENDOR_GROUP_ROLE, "vendor").catch((e) => {
    pool = undefined;
    throw e;
  });
  return pool;
}

let operator: Promise<pg.Pool> | undefined;
/** The read-only login of a running support session (OPERATOR_DATABASE_URL, in clinic_operator only); null where it is not configured. */
export function operatorPool(): Promise<pg.Pool> | null {
  const url = process.env.OPERATOR_DATABASE_URL;
  if (!url) return null;
  operator ??= openAppPool({ connectionString: url, max: 2 }, OPERATOR_GROUP_ROLE, "vendor-support").catch((e) => {
    operator = undefined;
    throw e;
  });
  return operator;
}

export type VendorRole = "platform_owner" | "onboarding" | "support" | "vendor_finance" | "vendor_auditor";
// `sessions`: the caller's own active support sessions, for the shell's --warning banner (UI-17, HYG-AUDIT-2 G-03).
export type ActiveSession = { id: string; tenantId: string; tenantName: string | null; endsAt: string | null };
// `session`: the id of this sign-in; every write of the page names it (_lib/step-up.ts).
// `around`: the bell, the menu counts and the clinics of the search; undefined when they could not be read (the shell says so, never 0).
export type ConsoleUser = { staffId: string; name: string; roles: VendorRole[]; session?: string; sessions?: ActiveSession[]; around?: Pick<Around, "todo" | "clinics"> };
export type Caller = { token: string; ip: string };

export type ConsoleGate =
  | { kind: "signed-out" }
  | { kind: "enrol-totp" }
  | { kind: "refused"; reason: string } // not vendor staff, inactive, IP, TOTP not verified
  | { kind: "ok"; caller: Caller; user: ConsoleUser };

// Every vendor page and action starts here: a vendor-surface session (a clinic session is
// never accepted, SEC-21), a verified TOTP, then vendor_guard in the database.
export async function consoleGate(): Promise<ConsoleGate> {
  const h = await headers();
  const s = await (await vendorAuth()).checkSession(h);
  if (s.gate === "anonymous") return { kind: "signed-out" };
  if (s.gate === "enrol_totp") return { kind: "enrol-totp" };
  if (s.gate !== "ok") return { kind: "signed-out" };
  const caller: Caller = { token: s.token, ip: h.get(ipHeader()) ?? "" };
  const r = await call<{ staff_id: string; name: string; roles: VendorRole[] }>("vendor_console_me", caller);
  if (!r.ok) return gateOf(r.reason);
  const a = await around(caller);
  // Access ended between the two reads: refused, not a console without its counts.
  if ("refusal" in a) return gateOf(a.refusal);
  return { kind: "ok", caller, user: { staffId: r.data.staff_id, name: r.data.name, roles: r.data.roles, session: s.sessionId, ...a } };
}

/** What a refusal of the database means for the page. */
export const gateOf = (reason: string | undefined): Extract<ConsoleGate, { kind: "signed-out" | "refused" }> =>
  reason === "no_session" ? { kind: "signed-out" } : { kind: "refused", reason: reason ?? "forbidden" };

// What the shell shows around every page (vendor_console_shell). A failed read leaves the banner, the counts and the clinics out; the page
// itself still loads.
async function around(caller: Caller): Promise<Pick<ConsoleUser, "sessions" | "around"> | { refusal: string | undefined }> {
  try {
    const r = await readAround(await vendorPool(), caller);
    if (!r.ok) return { refusal: r.reason };
    return { around: r.data, sessions: r.data.sessions.map((x) => ({ id: x.id, tenantId: x.tenant_id, tenantName: x.name, endsAt: x.ends_at })) };
  } catch (e) {
    console.error("vendor: shell read failed", (e as { code?: string }).code ?? "unknown");
    return {};
  }
}

type Result<T> = { ok: true; data: T } | { ok: false; code: string; reason?: string };

// One function call, committed on its own (a refusal's log row must survive).
export async function call<T>(fn: "vendor_console_me" | "vendor_console_tenants", c: Caller): Promise<Result<T>> {
  const db = await vendorPool();
  // HYG-008b: a refusal of the authority re-check is logged on its own and answered as usual.
  return withAuthorityRecheck(db, c, fn, { tenant: null }, async () => {
    const r = (await db.query<{ r: { ok: boolean; code?: string; reason?: string } & T }>(
      `select public.${fn}($1, $2) as r`,
      [c.token, c.ip],
    )).rows[0].r;
    if (!r.ok) return { ok: false, code: r.code ?? "ERR_FORBIDDEN", reason: r.reason } as const;
    return { ok: true, data: r } as const;
  });
}
