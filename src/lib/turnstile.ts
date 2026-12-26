// Cloudflare Turnstile server check and the client address it is checked for (G-07, DEC-138 (5)), shared by the public booking
// OTP route and the site's Ajukan Demo endpoint (HYG-AUDIT-94). Moved unchanged from src/app/api/v1/public/booking/otp/route.ts.
// - verifyTurnstile: with no TURNSTILE_SECRET_KEY it passes only outside production (local runs and tests never call Cloudflare);
//   with a secret, a missing token, a network error, a non-2xx answer or anything but `success: true` fails closed. So does an answer
//   whose `hostname` (where the challenge was served) is not `host`, the request's Host: the booking host and the site share one site
//   key (HYG-AUDIT-100). Cloudflare's test secret keys always answer example.com, so they are refused too.
//   Several hosts: a clinic's own site that books through the public API may have more than one address (public-api/handler).
//   `secret`: that of the widget the page used, for a clinic's own domain on another widget than the first (public-site/hosts turnstileKeys).
// - publicClientIp: the address Turnstile's `remoteip` and the per-IP quotas key on. S4: in production both TRUSTED_IP_HEADER and a
//   non-empty value of that header are required (never a loopback fallback); elsewhere the configured header or x-real-ip.
// - ipQuotaKey (added by HYG-AUDIT-94's review): the part of that address a per-address quota counts. The site's Ajukan Demo quota
//   and the booking quota both use it (HYG-AUDIT-100).
import { isIPv4, isIPv6 } from "node:net";
import { envOf } from "../modules/platform/residency";

type Env = Partial<Record<string, string | undefined>>;

export const TURNSTILE_SITEVERIFY = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

export async function verifyTurnstile(token: string, remoteIp: string, host: string | readonly string[] | null, env: Env = process.env, secret: string | null = env.TURNSTILE_SECRET_KEY ?? null): Promise<boolean> {
  if (!secret) {
    return envOf(env.DEPLOY_ENV) !== "production";
  }
  const hosts = [host ?? []].flat().map((h) => h.replace(/:\d+$/, "").toLowerCase()).filter(Boolean);
  if (!token || hosts.length === 0) return false;
  try {
    const res = await fetch(TURNSTILE_SITEVERIFY, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ secret, response: token, remoteip: remoteIp }),
    });
    if (!res.ok) return false;
    const json = (await res.json()) as { success?: boolean; hostname?: unknown };
    return json.success === true && typeof json.hostname === "string" && hosts.includes(json.hostname.toLowerCase());
  } catch {
    return false;
  }
}

export function publicClientIp(headers: Headers, env: Env = process.env): string | null {
  const isProd = envOf(env.DEPLOY_ENV) === "production";
  const configured = (env.TRUSTED_IP_HEADER ?? "").trim();
  if (isProd) {
    if (!configured) return null;
    const raw = (headers.get(configured) ?? "").split(",")[0]?.trim();
    return raw || null;
  }
  const hdr = configured || "x-real-ip";
  return (headers.get(hdr) ?? "127.0.0.1").split(",")[0]?.trim() || "127.0.0.1";
}

// An IPv4 address counts whole. An IPv6 address counts by its /64, the block one subscriber is usually given, so rotating through it
// does not reset the count; its first four groups are written out in full ("::" expanded, lower case), so every notation of one /64
// gives one key. An IPv4-mapped address (::ffff:a.b.c.d, dotted or in hex) counts as its IPv4 address. A zone index is dropped. A value
// that is no address (never the case behind the trusted header) counts as given.
// lazy: a subscriber given a /56 or a /48 can still rotate through its /64s; the site-wide hourly limit bounds that. A wider prefix
// would put unrelated customers of one provider under one count; widen it only with evidence of such rotation.
export function ipQuotaKey(address: string): string {
  const a = address.trim();
  if (isIPv4(a)) return a;
  let s = a.replace(/%.*$/, "").toLowerCase();
  if (!isIPv6(s)) return a;
  const dotted = /(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(s);
  if (dotted) {
    const [p, q, r, t] = dotted.slice(1).map(Number);
    s = `${s.slice(0, dotted.index)}${((p << 8) | q).toString(16)}:${((r << 8) | t).toString(16)}`;
  }
  const parts = s.split("::").map((x) => (x ? x.split(":").map((h) => parseInt(h, 16)) : []));
  const g = parts.length === 1 ? parts[0] : [...parts[0], ...new Array<number>(8 - parts[0].length - parts[1].length).fill(0), ...parts[1]];
  if (g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff) return `${g[6] >> 8}.${g[6] & 255}.${g[7] >> 8}.${g[7] & 255}`;
  return `${g.slice(0, 4).map((x) => x.toString(16).padStart(4, "0")).join(":")}::/64`;
}
