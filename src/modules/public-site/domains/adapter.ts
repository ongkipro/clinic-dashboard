// Cloudflare for SaaS custom hostnames behind one small seam (DOM-10). Nothing here is called unless SITE_DOMAIN_ADAPTER=cloudflare; `manual`
// leaves the Cloudflare steps to two people of KlinikMu, `mock` plays them without leaving the machine and is refused in production.
// API read 2026-12-25: developers.cloudflare.com/api/resources/custom_hostnames.
import { clinicSiteConfig } from "../hosts";
import type { DomainReason } from "./rules";

export type ProviderFacts = { id: string; status: "pending" | "active" | "blocked" | "moved" | "gone"; ssl: "pending" | "active" | "failed"; reason: DomainReason | null };
/** retry: later (429, 5xx, network). refused: our setting or token is wrong, or the zone has no room; a person must look. */
export class ProviderError extends Error {
  constructor(readonly kind: "retry" | "refused", readonly detail: string) {
    super(`provider_${kind}_${detail}`);
  }
}
/** Cloudflare gave up on it and waits for a word of ours. */
export const stopped = (f: ProviderFacts) => f.status === "blocked" || f.status === "moved" || f.ssl === "failed" && f.status !== "gone";
export interface DomainAdapter {
  create(name: string): Promise<ProviderFacts>;
  read(id: string): Promise<ProviderFacts>;
  /** Starts a validation again that Cloudflare gave up (moved, timed out, blocked): it never does so by itself. */
  refresh(id: string): Promise<ProviderFacts>;
  /** true when the name is gone at Cloudflare, also when it was gone before. */
  remove(id: string): Promise<boolean>;
}

type Env = Partial<Record<string, string | undefined>>;
/** The worker only: the token never reaches the app. null = no calls (off, manual). */
export function configuredAdapter(env: Env = process.env): DomainAdapter | null {
  const mode = clinicSiteConfig(env).adapter;
  if (mode === "mock") return mockAdapter();
  if (mode !== "cloudflare") return null;
  const zone = env.CF_SAAS_ZONE_ID?.trim() ?? "", token = env.CF_SAAS_TOKEN?.trim() ?? "";
  if (!/^[0-9a-f]{32}$/.test(zone) || token.length < 20) throw new Error("SITE_DOMAIN_ADAPTER=cloudflare needs CF_SAAS_ZONE_ID and CF_SAAS_TOKEN");
  return cloudflareAdapter({ zone, token });
}

type Hostname = { id?: unknown; status?: unknown; ssl?: { status?: unknown; validation_errors?: { message?: unknown }[] } | null; verification_errors?: unknown[] };
const SSL = { method: "http", type: "dv", settings: { min_tls_version: "1.2" } }; // the same on a restart: Cloudflare asks for the original method and type
const SSL_FAILED = new Set(["expired", "initializing_timed_out", "validation_timed_out", "issuance_timed_out", "deployment_timed_out", "inactive"]);
const GONE = new Set(["deleted", "pending_deletion"]);

export function factsOf(h: Hostname | null | undefined): ProviderFacts {
  if (typeof h?.id !== "string" || typeof h.status !== "string") throw new ProviderError("retry", "answer");
  const said = [...(h.ssl?.validation_errors ?? []).map((e) => String(e?.message ?? "")), ...(h.verification_errors ?? []).map(String)].join("\n");
  const status = h.status.includes("blocked") ? "blocked" : GONE.has(h.status) ? "gone" : h.status === "moved" ? "moved" : h.status === "active" || h.status === "active_redeploying" ? "active" : "pending";
  const sslStatus = String(h.ssl?.status ?? "");
  const ssl = sslStatus === "active" ? "active" : SSL_FAILED.has(sslStatus) ? "failed" : "pending";
  // "SERVFAIL looking up CAA" is a broken name server, not a CAA record that forbids.
  const reason: DomainReason | null = status === "blocked" ? "blocked" : /SERVFAIL|DNSSEC/i.test(said) ? "dns_error" : /\bCAA\b/.test(said) ? "caa"
    : status === "moved" || /CNAME|A or AAAA records/i.test(said) ? "cname_wrong" : ssl !== "active" ? "certificate" : null;
  return { id: h.id, status, ssl, reason };
}

export function cloudflareAdapter({ zone, token, fetch: send = fetch, base = "https://api.cloudflare.com/client/v4" }: { zone: string; token: string; fetch?: typeof fetch; base?: string }): DomainAdapter {
  const url = `${base}/zones/${zone}/custom_hostnames`;
  // The answer's text never goes into an error: it may repeat what was sent.
  async function call(method: string, path: string, body?: unknown): Promise<{ status: number; result: unknown; codes: number[] }> {
    let res: Response;
    try {
      res = await send(url + path, { method, redirect: "error", signal: AbortSignal.timeout(10_000), body: body === undefined ? undefined : JSON.stringify(body),
        headers: { authorization: `Bearer ${token}`, ...(body === undefined ? {} : { "content-type": "application/json" }) } });
    } catch {
      throw new ProviderError("retry", "network");
    }
    if (res.status === 429 || res.status >= 500) throw new ProviderError("retry", String(res.status));
    const j = (await res.json().catch(() => null)) as { result?: unknown; errors?: { code?: unknown }[] } | null;
    return { status: res.status, result: j?.result, codes: (j?.errors ?? []).map((e) => Number(e?.code)).filter(Number.isFinite) };
  }
  const refused = (r: { status: number; codes: number[] }) => new ProviderError("refused", `${r.status}${r.codes.length ? `_${r.codes[0]}` : ""}`);
  const answered = (id: string, r: Awaited<ReturnType<typeof call>>): ProviderFacts => {
    if (r.status === 404) return { id, status: "gone", ssl: "failed", reason: null };
    if (r.status >= 300) throw refused(r);
    return factsOf(r.result as Hostname | null);
  };
  return {
    async create(name) {
      const r = await call("POST", "", { hostname: name, ssl: SSL });
      if (r.status < 300) return factsOf(r.result as Hostname | null);
      // A crash between our call and our note leaves the name there: take it over instead of failing for ever.
      const found = await call("GET", `?hostname=${encodeURIComponent(name)}`);
      const own = Array.isArray(found.result) ? (found.result as (Hostname & { hostname?: unknown })[]).find((h) => h.hostname === name) : undefined;
      if (own) {
        const f = factsOf(own);
        return stopped(f) ? this.refresh(f.id) : f; // its last holder left it stopped
      }
      throw refused(r);
    },
    read: async (id) => answered(id, await call("GET", `/${encodeURIComponent(id)}`)),
    refresh: async (id) => answered(id, await call("PATCH", `/${encodeURIComponent(id)}`, { ssl: SSL })),
    async remove(id) {
      const r = await call("DELETE", `/${encodeURIComponent(id)}`);
      if (r.status < 300 || r.status === 404) return true;
      throw refused(r);
    },
  };
}

/** The first label or the domain tells the story: "tahan" is blocked, "caa" is refused by CAA, anything else is active on the second look. */
export function mockAdapter(): DomainAdapter {
  const facts = (id: string, ready: boolean): ProviderFacts => {
    const name = id.replace(/^mock:/, "");
    if (/tahan/.test(name)) return { id, status: "blocked", ssl: "pending", reason: "blocked" };
    if (/caa/.test(name)) return { id, status: "active", ssl: "pending", reason: "caa" };
    return ready ? { id, status: "active", ssl: "active", reason: null } : { id, status: "pending", ssl: "pending", reason: "certificate" };
  };
  return { create: async (name) => facts(`mock:${name}`, false), read: async (id) => facts(id, true), refresh: async (id) => facts(id, true), remove: async () => true };
}
