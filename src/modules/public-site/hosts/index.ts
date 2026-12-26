// Clinic addresses (DOM-1 to DOM-10, spec/08-DOMAIN-ROUTING.md): <slug>.CLINIC_SITE_DOMAIN, or the clinic's own domain once it is proven to work.
// The clinic is found from the request's Host header alone, against site_hostnames (0425 site_host_resolve): never from a path, a query, a body, a cookie
// or X-Forwarded-Host. src/proxy.ts and every public route handler ask here; every link to a clinic's site is built here (mainOrigin, siteUrl).
import { createHmac } from "node:crypto";
import type { NextRequest } from "next/server";
import type { Pool, PoolClient } from "pg";
import { hostConfigFromEnv, RESERVED_SEGMENTS } from "../../../lib/hosts";
import { isSameClinicOrigin } from "../../../lib/public-origin";

type Db = Pick<Pool, "query"> | Pick<PoolClient, "query">;
type Env = Partial<Record<string, string | undefined>>;

export const PROBE_PATH = "/.well-known/klinikmu-site";
export const SITE_DOMAIN_ADAPTERS = ["off", "manual", "mock", "cloudflare"] as const;
export type SiteDomainAdapter = (typeof SITE_DOMAIN_ADAPTERS)[number];

export type ClinicSiteConfig = {
  base: string; // CLINIC_SITE_DOMAIN without its port
  port: string; // ":3210" in local runs, "" where clinics are served on 443; own domains use the same one
  scheme: "https" | "http"; // http only for a base under .localhost
  cnameTarget: string | null;
  adapter: SiteDomainAdapter;
  probeSecret: string | null;
};

const HOST_PORT = /^([a-z0-9](?:[a-z0-9.-]*[a-z0-9])?)(:[0-9]{1,5})?$/;
const LABEL = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;
const nameOf = (host: string | undefined) => (host ?? "").split(":")[0];

// Throws on a value that cannot work, so src/instrumentation.ts stops the start. Only development, tests and a build run on this machine
// may leave CLINIC_SITE_DOMAIN out.
export function clinicSiteConfig(env: Env = process.env): ClinicSiteConfig {
  const local = env.NODE_ENV !== "production" || env.ALLOW_INSECURE_APP_URL === "1"; // the second: a production build run on this machine
  const port = env.APP_HOST?.split(":")[1] ?? env.PORT ?? "3000";
  const raw = env.CLINIC_SITE_DOMAIN?.trim() || (local ? `klinik.localhost:${port}` : "");
  const m = HOST_PORT.exec(raw);
  if (!m) throw new Error("CLINIC_SITE_DOMAIN must be a lower-case host[:port], for example klinikmu.id");
  const base = m[1];
  const under = (host: string | undefined) => nameOf(host) === base || nameOf(host).endsWith(`.${base}`);
  if (under(env.APP_HOST) || under(env.VENDOR_HOST)) throw new Error("APP_HOST and VENDOR_HOST must not lie under CLINIC_SITE_DOMAIN");
  for (const [key, host] of [["BOOKING_HOST", env.BOOKING_HOST], ["SITE_HOST", env.SITE_HOST]] as const) {
    if (host && under(host) && nameOf(host) !== base && !RESERVED_SEGMENTS.has(nameOf(host).slice(0, -base.length - 1).split(".").at(-1)!)) {
      throw new Error(`${key} under CLINIC_SITE_DOMAIN must be a reserved name`);
    }
  }
  const adapter = (env.SITE_DOMAIN_ADAPTER?.trim() || (local ? "mock" : "off")) as SiteDomainAdapter;
  if (!SITE_DOMAIN_ADAPTERS.includes(adapter)) throw new Error("SITE_DOMAIN_ADAPTER must be off, manual, mock or cloudflare");
  if (adapter === "mock" && !local) throw new Error("SITE_DOMAIN_ADAPTER=mock is refused in production");
  const cnameTarget = env.CLINIC_CNAME_TARGET?.trim() || null;
  if (cnameTarget && (!HOST_PORT.test(cnameTarget) || cnameTarget.includes(":"))) throw new Error("CLINIC_CNAME_TARGET must be a lower-case host name");
  const probeSecret = env.SITE_PROBE_SECRET?.trim() || null;
  if (probeSecret && probeSecret.length < 32) throw new Error("SITE_PROBE_SECRET must have at least 32 characters");
  if ((adapter === "manual" || adapter === "cloudflare") && !(cnameTarget && probeSecret)) {
    throw new Error(`SITE_DOMAIN_ADAPTER=${adapter} needs CLINIC_CNAME_TARGET and SITE_PROBE_SECRET`);
  }
  return { base, port: m[2] ?? "", scheme: base === "localhost" || base.endsWith(".localhost") ? "http" : "https", cnameTarget, adapter, probeSecret };
}

export type HostName = { kind: "sub" | "own"; name: string };

// The name a Host header asks for, or null when it can never be a clinic: no question to the database then. Our own fixed hosts, the base itself, the
// CNAME target and reserved labels are no clinics; so are IP addresses, names of one label and another port than ours.
export function clinicHostName(host: string | null | undefined, cfg: ClinicSiteConfig, env: Env = process.env): HostName | null {
  if (!host || host.length > 260) return null;
  const m = /^([a-z0-9-]+(?:\.[a-z0-9-]+)+)\.?(:[0-9]{1,5})?$/.exec(host.toLowerCase());
  if (!m || (m[2] ?? "") !== cfg.port) return null;
  const name = m[1];
  if (name.length > 253 || /\.[0-9]+$/.test(name)) return null;
  if (name === cfg.base || name === cfg.cnameTarget || [env.APP_HOST, env.BOOKING_HOST, env.VENDOR_HOST, env.SITE_HOST].some((h) => h && nameOf(h) === name)) return null;
  if (name.endsWith(`.${cfg.base}`)) {
    const label = name.slice(0, -cfg.base.length - 1);
    return LABEL.test(label) && !label.startsWith("xn--") && !RESERVED_SEGMENTS.has(label) ? { kind: "sub", name: label } : null;
  }
  return { kind: "own", name };
}

/** "klinik.id." is the same name but another origin to a browser (its own cookies and consent): it leads to the main address and never writes. */
export const finalDot = (host: string | null) => /\.(?::[0-9]+)?$/.test(host ?? "");

export type ClinicHost = {
  row: string;
  kind: "sub" | "own";
  name: string;
  hostState: "waiting" | "checking" | "active" | "failed";
  slug: string;
  serves: boolean; // active, and the clinic's site can be shown
  broken: boolean; // an own domain that worked and does not any more
  main: HostName;
  isMain: boolean;
  slot: number; // Turnstile widget
};

const TTL_MS = 5_000;
const MAX_NAMES = 2_000;
type Entry = { until: number; answer: Promise<ClinicHost | null> };
const caches = new WeakMap<object, Map<string, Entry>>();

// One question per name in 5 seconds, answers and refusals alike, so a flood on one name costs one query; at most 2,000 names, oldest out first.
// A name that leads to another address is asked each time: two memories of different age would send a visitor in a circle.
// A database error is thrown, never remembered and never turned into a clinic.
export function resolveHostName(at: HostName, db: Db, now = Date.now()): Promise<ClinicHost | null> {
  let cache = caches.get(db);
  if (!cache) caches.set(db, (cache = new Map()));
  const key = `${at.kind}:${at.name}`;
  const hit = cache.get(key);
  if (hit && hit.until > now) return hit.answer;
  cache.delete(key);
  if (cache.size >= MAX_NAMES) cache.delete(cache.keys().next().value!);
  const answer = ask(at, db);
  const entry = { until: now + TTL_MS, answer };
  cache.set(key, entry);
  const forget = () => { if (cache.get(key) === entry) cache.delete(key); };
  answer.then((c) => { if (c && !c.isMain) forget(); }, forget);
  return answer;
}

async function ask(at: HostName, db: Db): Promise<ClinicHost | null> {
  type Row = { state: "not_found" } | ({ state: "found" } & Omit<ClinicHost, "name" | "isMain">);
  const { rows } = await db.query<{ r: Row }>(`SELECT public.site_host_resolve($1, $2) AS r`, [at.kind, at.name]);
  const r = rows[0]?.r;
  if (!r || r.state !== "found") return null;
  return {
    row: r.row, kind: r.kind, name: at.name, hostState: r.hostState, slug: r.slug, serves: r.serves, broken: r.broken, main: r.main,
    isMain: r.main.kind === at.kind && r.main.name === at.name, slot: r.slot,
  };
}

/** The main address of a clinic without a trailing slash: "https://klinik-estetika.klinikmu.id" or "https://www.klinikanda.co.id". */
export function mainOrigin(main: HostName, env: Env = process.env): string {
  const c = clinicSiteConfig(env);
  return `${c.scheme}://${main.kind === "sub" ? `${main.name}.${c.base}` : main.name}${c.port}`;
}

/** An address on the clinic's site; `path` starts with "/" and carries no slug. */
export const siteUrl = (main: HostName, path = "/", env: Env = process.env): string => mainOrigin(main, env) + (path === "/" ? "/" : path);

/** The main name of the clinic this connection is bound to; before the first publication the subdomain its draft would get, or null without a slug. */
export async function boundMainName(db: Db, draftSlug: string | null = null): Promise<HostName | null> {
  const { rows } = await db.query<{ m: HostName | null }>(`SELECT public.site_main_name() AS m`);
  return rows[0]?.m ?? (draftSlug ? { kind: "sub", name: draftSlug } : null);
}

/** The answer on PROBE_PATH: proves that this name reached this row, and tells an outsider nothing. The worker compares with the same function. */
export function probeAnswer(secret: string, nonce: string, name: string, rowId: string): string {
  return createHmac("sha256", secret).update(`${nonce}\n${name}\n${rowId}`, "utf8").digest("hex");
}
export const PROBE_NONCE = /^[A-Za-z0-9_-]{16,64}$/;

// Turnstile allows 10 names per widget: an own domain is registered on the widget of its slot. Slot 1 is TURNSTILE_SITE_KEY / TURNSTILE_SECRET_KEY, which
// also covers every subdomain; slot n is the same names with _n. A slot without keys gives none, and verifyTurnstile then refuses in production.
export function turnstileKeys(slot: number, env: Env = process.env): { siteKey: string | null; secret: string | null } {
  const s = slot === 1 ? "" : `_${slot}`;
  return { siteKey: env[`TURNSTILE_SITE_KEY${s}`]?.trim() || null, secret: env[`TURNSTILE_SECRET_KEY${s}`]?.trim() || null };
}

/** For src/instrumentation.ts: a configuration that cannot serve clinics stops the start. */
export function checkClinicSiteConfig(env: Env = process.env): void {
  if (env.APP_HOST) hostConfigFromEnv(env);
  clinicSiteConfig(env);
}

/** The clinic a public route handler answers for: that of the request's Host, or the status to refuse with. `write` first asks for that host's own
 *  origin (DOM-8), before any question to the database. A `slug` in the address is not read; one that names another clinic is refused. */
export async function requestClinic(request: NextRequest, db: Db, o: { write: boolean; env?: Env }): Promise<ClinicHost | 403 | 404 | 503> {
  const env = o.env ?? process.env;
  const cfg = clinicSiteConfig(env);
  const host = request.headers.get("host")?.toLowerCase() ?? "";
  if (o.write && !isSameClinicOrigin(request, `${cfg.scheme}://${host}`)) return 403;
  const at = clinicHostName(host, cfg, env);
  if (!at || finalDot(host)) return 404;
  let clinic: ClinicHost | null;
  try {
    clinic = await resolveHostName(at, db);
  } catch {
    return 503;
  }
  if (!clinic?.serves || !clinic.isMain) return 404;
  const claimed = request.nextUrl.searchParams.get("slug");
  return claimed !== null && claimed !== clinic.slug ? 404 : clinic;
}
